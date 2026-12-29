"""What should we watch tonight?

Pick who is on the couch and how long you have; get three options from the
library that every one of them is allowed to see, has not already watched, and
that fit the time.

Everything here is read from what Marquee already knows:

  * catalog.db   every owned title (genres, runtime, rating, certificate, library)
  * playlog.db   who played what (Plex history that was imported + Marquee's own log)
  * profiles.json / shares.json   the household profiles and the PIN members,
                                  each with a maturity ceiling and allowed libraries

It deliberately does NOT read watchstate.json: Plex's On Deck is folded into every
profile's Continue Watching there, so it cannot say which PERSON started a title.

The module never imports app.py, so it can be run on its own
(`python tonight.py`) against the real data; it opens both databases read-only.
The one thing it writes is the skip memory (tonight_skips.json, 14 days).

PINs are never read into a person record, so they cannot leak from here.
"""
import os
import re
import json
import time
import math
import hashlib
import pathlib
import sqlite3
import datetime
import threading
from collections import Counter

import catalog
import playlog
import config

_HERE = os.path.dirname(os.path.abspath(__file__))
PROFILES_FILE = os.path.join(os.environ.get("MEGAPLEX_DATA") or _HERE, "profiles.json")           # same place app.py keeps it
SHARES_FILE = os.path.join(config.DATA_DIR, "shares.json")
SKIPS_FILE = os.path.join(config.DATA_DIR, "tonight_skips.json")
SKIP_DAYS = 14
GRACE = 1.10                                                    # a film may run 10% over
_lock = threading.Lock()

TIME_CHOICES = [(30, "30 minutes"), (60, "1 hour"), (90, "90 minutes"), (120, "2 hours"), (0, "no limit")]

# Mood -> (label, genres that make it that mood, genres that spoil it, one more test or None).
# The extra test gets (row, minutes, kind): minutes is a film's runtime or one episode.
def _yr(r):
    return r.get("year") or 0


MOODS = {
    "funny": ("Funny", {"Comedy"}, {"Horror", "War"}, None),
    "feelgood": ("Feel-good", {"Comedy", "Family", "Musical", "Music", "Romance", "Animation"},
                 {"Horror", "War", "Crime", "Thriller"}, lambda r, m, k: (r.get("rating") or 0) >= 6.5),
    "exciting": ("Exciting", {"Action", "Adventure", "Thriller", "Science Fiction"}, set(), None),
    "epic": ("Epic", {"Adventure", "Fantasy", "War", "History", "Science Fiction"}, {"Comedy"},
             lambda r, m, k: k == "show" or (m or 0) >= 125),
    "cosy": ("Cosy", {"Family", "Romance", "Animation", "Musical", "Music"}, {"Horror", "Thriller", "War", "Crime"}, None),
    "romantic": ("Romantic", {"Romance"}, {"Horror", "War"}, None),
    "scary": ("Scary", {"Horror", "Thriller", "Mystery", "Suspense"}, set(), None),
    "dark": ("Dark and gritty", {"Crime", "Thriller", "Mystery", "Film-Noir", "War"}, {"Family", "Animation", "Musical", "Children"}, None),
    "mindbending": ("Mind-bending", {"Science Fiction", "Mystery", "Thriller", "Fantasy"}, {"Family", "Children"},
                    lambda r, m, k: (r.get("rating") or 0) >= 7.0),
    "thoughtful": ("Thoughtful", {"Drama", "Documentary", "Biography", "History"}, {"Horror"}, None),
    "truestory": ("A true story", {"Biography", "History", "Documentary", "Sport"}, {"Fantasy", "Science Fiction", "Animation"}, None),
    "nostalgic": ("Nostalgic", None, set(), lambda r, m, k: 0 < _yr(r) < 2000),
    "family": ("Family night", {"Family", "Animation", "Children", "Kids", "Adventure", "Musical"}, {"Horror", "Crime", "War"},
               lambda r, m, k: (rating_rank(r.get("content_rating")) or 0) <= 2),
}

# The categories a person can say they like (or never want). Each is a set of the library's
# own genre names; a few also come from which library a title sits in, or who made it.
CATEGORIES = [
    ("action", "Action", "action", {"Action"}),
    ("adventure", "Adventure", "adventures", {"Adventure"}),
    ("animation", "Animation", "animation", {"Animation"}),
    ("anime", "Anime", "anime", {"Anime"}),
    ("comedy", "Comedy", "comedies", {"Comedy"}),
    ("crime", "Crime", "crime stories", {"Crime", "Film-Noir"}),
    ("documentary", "Documentaries", "documentaries", {"Documentary"}),
    ("drama", "Drama", "dramas", {"Drama"}),
    ("family", "Family", "family films", {"Family", "Children", "Kids"}),
    ("fantasy", "Fantasy", "fantasy", {"Fantasy"}),
    ("horror", "Horror", "horror", {"Horror"}),
    ("musical", "Musicals and music", "musicals", {"Musical", "Music"}),
    ("mystery", "Mystery", "mysteries", {"Mystery", "Suspense"}),
    ("romance", "Romance", "romances", {"Romance"}),
    ("scifi", "Sci-fi", "sci-fi", {"Science Fiction"}),
    ("sport", "Sports", "sports stories", {"Sport"}),
    ("superhero", "Superheroes", "superhero stories", set()),
    ("thriller", "Thrillers", "thrillers", {"Thriller"}),
    ("truestory", "True stories", "true stories", {"Biography", "History"}),
    ("war", "War", "war films", {"War"}),
    ("western", "Westerns", "westerns", {"Western"}),
    ("reality", "Reality and game shows", "reality shows", {"Reality", "Game Show"}),
]
CAT_IDS = [c[0] for c in CATEGORIES]
CAT_LABEL = {c[0]: c[1] for c in CATEGORIES}
CAT_NOUN = {c[0]: c[2] for c in CATEGORIES}
_GENRE_CAT = {g: c[0] for c in CATEGORIES for g in c[3]}
_LIB_CAT = {"anime": "anime", "documentaries": "documentary", "sports": "sport"}
_SUPER_STUDIO = re.compile(r"\bMarvel\b|^DC$|\bDC (Studios|Films|Entertainment|Comics)\b", re.I)
_SUPER_TITLE = re.compile(
    r"\b(Batman|Superman|Spider-Man|Avengers|X-Men|Iron Man|Wonder Woman|Justice League|Deadpool|Aquaman|"
    r"Captain America|Captain Marvel|Guardians of the Galaxy|Black Panther|Ant-Man|Doctor Strange|Shazam|Venom|"
    r"Green Lantern|Hulk|Fantastic Four|The Incredibles|Incredibles 2|Big Hero 6|Wolverine|Daredevil|Teen Titans|"
    r"Suicide Squad|Thor|Black Widow|Kick-Ass|Hellboy|Watchmen|Invincible|The Boys)\b", re.I)

ERAS = [("any", "Any year", 0, 9999), ("new", "The last two years", -2, 9999), ("2010s", "2010s on", 2010, 9999),
        ("2000s", "The 2000s", 2000, 2009), ("90s", "The '90s", 1990, 1999), ("80s", "The '80s", 1980, 1989),
        ("classic", "Before 1980", 1, 1979)]
RATINGS = [(0, "Any rating"), (6, "6 and up"), (7, "7 and up"), (8, "8 and up")]
SOURCES = [("new", "New to everyone"), ("any", "Rewatches welcome"), ("lists", "Only from our lists"),
           ("started", "Only things we have started"), ("again", "Only old favourites")]
TASTES_FILE = os.path.join(config.DATA_DIR, "tonight_tastes.json")
NEVER_FILE = os.path.join(config.DATA_DIR, "tonight_never.json")
OCCASIONS_FILE = os.path.join(config.DATA_DIR, "tonight_occasions.json")

# Same table as app.py's _RATING_RANK (kept in step by hand: this module must not import app).
_RATING_RANK = {
    "G": 0, "TV-Y": 0, "TV-G": 0, "APPROVED": 0, "U": 0,
    "TV-Y7": 1, "TV-Y7-FV": 1,
    "PG": 2, "TV-PG": 2, "GP": 2, "PG13": 3, "PG-13": 3, "TV-14": 3,
    "R": 4, "TV-MA": 4, "M": 4, "MA": 4, "MA-17": 4,
    "NC-17": 5, "NC17": 5, "X": 5, "XXX": 5, "AO": 5, "UR": 5, "NR": 5,
}
_CEILING = {"G": 0, "PG": 2, "PG-13": 3, "R": 4}
_KID_KINDS = ("kids", "kidstv", "kidsmovies")
FAMILY_CEILING = 2                                              # PG / TV-PG, whatever the profile says
FAMILY_BLOCK = {"horror"}

_GENRE_NOUN = {
    "Comedy": "comedies", "Drama": "dramas", "Action": "action", "Family": "family films",
    "Adventure": "adventures", "Animation": "animation", "Crime": "crime stories",
    "Thriller": "thrillers", "Romance": "romances", "Mystery": "mysteries", "Fantasy": "fantasy",
    "Science Fiction": "sci-fi", "Horror": "horror", "Biography": "true stories",
    "Documentary": "documentaries", "Musical": "musicals", "War": "war films", "History": "history",
    "Sport": "sports stories", "Western": "westerns", "Music": "music films", "Anime": "anime",
    "Children": "children's shows", "Reality": "reality shows",
}


def rating_rank(cr):
    if not cr:
        return None
    return _RATING_RANK.get(str(cr).upper().replace("RATED ", "").strip())


# ── people ────────────────────────────────────────────────────────────────────

def _read_json(path, key):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f).get(key, []) or []
    except Exception:
        return []


def _person(p, member=False):
    """A profile or a member as a person record. The PIN is never copied."""
    kid = bool(p.get("kid"))
    libs = [str(k) for k in (p.get("libs") or [])]
    mr = str(p.get("maxRating") or "").upper()
    if member and p.get("fullAccess"):
        libs, mr = [], ""
    name = str(p.get("name") or "").strip() or "Someone"
    return {
        "id": ("share-" + str(p.get("id"))) if member else str(p.get("id")),
        "name": name, "color": p.get("color") or "#4db5ff", "kid": kid, "member": member,
        "kinds": set(libs) if libs else (set(_KID_KINDS) if kid else None),      # None = every library
        "ceiling": _CEILING.get(mr) if mr else (FAMILY_CEILING if kid else None),  # None = no limit
        "block": {str(g).lower() for g in (p.get("blockGenres") or [])},
    }


def all_people():
    out = [_person(p) for p in _read_json(PROFILES_FILE, "profiles") if p.get("id")]
    out += [_person(s, member=True) for s in _read_json(SHARES_FILE, "shares")
            if s.get("id") and not s.get("revoked")]
    return out


def pickable(current=None, guest=False):
    """Who the person holding the remote may put on the couch.
    A member only ever sees themselves; a kid profile only sees kid profiles."""
    everyone = all_people()
    cur_id = str((current or {}).get("id") or "")
    if guest:
        return [p for p in everyone if p["id"] == cur_id]
    if current and current.get("kid"):
        return [p for p in everyone if p["kid"] and not p["member"]]
    return everyone


def people(current=None, guest=False, manage=False):
    """GET /api/tonight/people — who can be put on the couch (names, colours, the kid flag and
    what each has said they like), and every choice the page offers."""
    cur_id = str((current or {}).get("id") or "")
    who = pickable(current, guest)
    tastes = _load_tastes()
    return {
        "people": [{"id": p["id"], "name": p["name"], "color": p["color"], "kid": p["kid"],
                    "member": p["member"], "me": p["id"] == cur_id,
                    "likes": _taste_of(tastes, p["id"])["likes"], "never": _taste_of(tastes, p["id"])["never"],
                    "canEdit": bool(manage) or p["id"] == cur_id} for p in who],
        "times": [{"id": str(m), "label": l} for m, l in TIME_CHOICES],
        "moods": [{"id": "anything", "label": "Anything"}] + [{"id": k, "label": v[0]} for k, v in MOODS.items()],
        "categories": [{"id": c[0], "label": c[1]} for c in CATEGORIES],
        "eras": [{"id": e[0], "label": e[1]} for e in ERAS],
        "ratings": [{"id": str(r), "label": l} for r, l in RATINGS],
        "sources": [{"id": i, "label": l} for i, l in SOURCES],
        "occasions": _occasions(who, cur_id),
        "canManage": bool(manage),
    }


def _log_names(person):
    """The names this person may carry in the play log (config request_aliases)."""
    also = (config.get("request_aliases") or {}).get(person["name"]) or []
    return {person["name"].lower()} | {str(n).lower() for n in also if n}


# ── reading the library and the play log (read-only) ──────────────────────────

def _ro(path):
    con = sqlite3.connect(pathlib.Path(path).as_uri() + "?mode=ro", uri=True, timeout=5)
    con.row_factory = sqlite3.Row
    return con


def _load_catalog():
    con = _ro(catalog.DB_PATH)
    try:
        rows = [catalog._row(r) for r in con.execute("SELECT * FROM items")]
        franchise = {}
        for rk, title, count, members in con.execute("SELECT rk, title, count, members FROM collections"):
            low = (title or "").lower()
            if not (2 <= (count or 0) <= 40) or any(w in low for w in ("roulette", "trending", "coming soon")):
                continue                                         # a row, not a franchise
            try:
                for m in json.loads(members or "[]"):
                    franchise.setdefault(str(m), set()).add("c" + str(rk))
            except Exception:
                pass
        try:
            r = con.execute("SELECT value FROM meta WHERE key='movie_coll_map'").fetchone()
            tmdb_coll = {str(k): v for k, v in (json.loads(r[0]) if r else {}).items() if v}
        except Exception:
            tmdb_coll = {}
    finally:
        con.close()
    for r in rows:
        if r.get("kind") == "movie" and r.get("tmdb") and str(r["tmdb"]) in tmdb_coll:
            franchise.setdefault(str(r["rk"]), set()).add("t" + str(tmdb_coll[str(r["tmdb"])]))
    return rows, franchise


def _load_plays():
    try:
        con = _ro(playlog.DB_PATH)
    except Exception:
        return []
    try:
        return [dict(r) for r in con.execute(
            "SELECT user, rk, show_rk, kind, season, episode, seconds, duration, pos, source, started FROM plays")]
    except Exception:
        return []
    finally:
        con.close()


def _finished(p):
    """Did this play reach the end? A Plex history row is only written for a finished play;
    for a play Marquee timed itself, 70% of the runtime counts."""
    if p.get("source") == "plex-history":
        return True
    d = (p.get("duration") or 0) / 1000.0
    if not d:
        return False
    return max(p.get("seconds") or 0, (p.get("pos") or 0) / 1000.0) >= 0.7 * d


def _history(person, plays, by_rk, skip_sections=()):
    """What one person has watched: films seen, how far into each series, and the genres
    they actually finish. `skip_sections` are left out of the TASTE only (a grown-up's
    account is often the one the children watch on; with no child on the couch, what was
    finished from the Kids libraries says nothing about tonight)."""
    names = _log_names(person)
    films, films_tmdb, shows = set(), set(), {}
    begun = set()                                                # films started, not yet half-way
    taste, taste_titles = Counter(), 0
    show_eps = {}
    for p in plays:
        if str(p.get("user") or "").lower() not in names:
            continue
        rk = str(p.get("rk") or "")
        if p.get("kind") == "movie":
            d = (p.get("duration") or 0) / 1000.0
            half = d and max(p.get("seconds") or 0, (p.get("pos") or 0) / 1000.0) >= 0.5 * d
            if not (_finished(p) or half) and max(p.get("seconds") or 0, (p.get("pos") or 0) / 1000.0) >= 180:
                begun.add(rk)
            if _finished(p) or half:
                films.add(rk)
                row = by_rk.get(rk)
                if row and row.get("tmdb"):
                    films_tmdb.add(str(row["tmdb"]))
            if _finished(p) and rk in by_rk and str(by_rk[rk].get("section")) not in skip_sections:
                taste_titles += 1
                for g in _genres(by_rk[rk]):
                    taste[g] += 1.0
        else:
            srk = str(p.get("show_rk") or "")
            if not srk:
                continue
            st = shows.setdefault(srk, {"at": (0, 0), "rk": None, "last": 0, "n": 0})
            se = (int(p.get("season") or 0), int(p.get("episode") or 0))
            st["n"] += 1
            st["last"] = max(st["last"], int(p.get("started") or 0))
            if se >= st["at"]:
                st["at"], st["rk"] = se, rk
            if _finished(p):
                show_eps[srk] = show_eps.get(srk, 0) + 1
    for srk, n in show_eps.items():                              # a series counts once, a little
        row = by_rk.get(srk)                                     # more the more of it they finished
        if not row or str(row.get("section")) in skip_sections:
            continue
        w = min(3.0, 1.0 + math.log2(n))
        taste_titles += w
        for g in _genres(row):
            taste[g] += w
    return {"films": films, "films_tmdb": films_tmdb, "shows": shows, "taste": taste, "begun": begun - films,
            "titles": taste_titles, "known": bool(films or shows)}


def _genres(row):
    return [str(g) for g in ((row.get("extra") or {}).get("genres") or []) if g]


# ── skip memory ───────────────────────────────────────────────────────────────

def _load_skips():
    cutoff = time.time() - SKIP_DAYS * 86400
    return [s for s in _read_json(SKIPS_FILE, "skips") if (s.get("at") or 0) >= cutoff and s.get("rk")]


def remember_skip(rk, profile_ids):
    """'Not tonight' — remembered for 14 days, against the people who were on the couch."""
    if not rk:
        return
    with _lock:
        skips = _load_skips()
        skips.append({"rk": str(rk), "at": int(time.time()), "who": sorted(str(i) for i in profile_ids or [])})
        tmp = SKIPS_FILE + ".tmp"
        try:
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump({"skips": skips[-2000:]}, f)
            os.replace(tmp, SKIPS_FILE)
        except Exception:
            pass


# ── what people have said they like ───────────────────────────────────────────

def _read_obj(path):
    try:
        with open(path, encoding="utf-8") as f:
            d = json.load(f)
            return d if isinstance(d, dict) else {}
    except Exception:
        return {}


def _write_obj(path, obj):
    tmp = path + ".tmp"
    try:
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(obj, f)
        os.replace(tmp, path)
        return True
    except Exception:
        return False


def _load_tastes():
    return _read_obj(TASTES_FILE).get("tastes") or {}


def _taste_of(tastes, pid):
    t = tastes.get(str(pid)) or {}
    return {"likes": [c for c in (t.get("likes") or []) if c in CAT_IDS],
            "never": [c for c in (t.get("never") or []) if c in CAT_IDS]}


def save_taste(pid, likes, never, by=""):
    """One person's categories: the ones they like and the ones they never want offered.
    A category cannot be both; "never" wins."""
    never = [c for c in dict.fromkeys(never or []) if c in CAT_IDS]
    likes = [c for c in dict.fromkeys(likes or []) if c in CAT_IDS and c not in never]
    with _lock:
        d = _read_obj(TASTES_FILE)
        t = d.setdefault("tastes", {})
        t[str(pid)] = {"likes": likes, "never": never, "at": int(time.time()), "by": str(by or "")}
        _write_obj(TASTES_FILE, d)
    return {"likes": likes, "never": never}


def _load_never():
    return [n for n in (_read_obj(NEVER_FILE).get("never") or []) if n.get("rk")]


def set_never(rk, profile_ids, on=True, title=""):
    """'Never suggest this' for the people on the couch (or, with on=False, put it back)."""
    rk, who = str(rk), sorted(str(i) for i in profile_ids or [])
    with _lock:
        items = _load_never()
        if on:
            items = [n for n in items if not (n["rk"] == rk and n.get("who") == who)]
            items.append({"rk": rk, "who": who, "at": int(time.time()), "title": str(title or "")[:120]})
        else:
            items = [n for n in items if not (n["rk"] == rk and set(n.get("who") or []) & set(who))]
        _write_obj(NEVER_FILE, {"never": items[-3000:]})
    return True


def _occasions(who, cur_id):
    """The ready-made evenings (worked out from who lives here) and the saved ones."""
    home = [p for p in who if not p["member"]]
    kids = [p["id"] for p in home if p["kid"] and p["name"].strip().lower() != "kids"] or [p["id"] for p in home if p["kid"]]
    adults = [p["id"] for p in home if not p["kid"]]
    out = []
    if kids and adults:
        out.append({"id": "family", "label": "Family movie night", "people": adults + kids, "minutes": 120,
                    "mood": "family", "kind": "films"})
    if len(adults) >= 2:
        out.append({"id": "date", "label": "Date night", "people": adults[:2], "minutes": 0, "mood": "anything", "kind": "films"})
    if kids:
        out.append({"id": "kids", "label": "Kids before bed", "people": kids, "minutes": 30, "mood": "cosy", "kind": "series"})
    if cur_id and any(p["id"] == cur_id for p in who):
        out.append({"id": "solo", "label": "Just me", "people": [cur_id], "minutes": 0, "mood": "anything", "kind": "either"})
        out.append({"id": "quick", "label": "Something quick", "people": [cur_id], "minutes": 30, "mood": "funny", "kind": "series"})
    ok = {p["id"] for p in who}
    for o in (_read_obj(OCCASIONS_FILE).get("occasions") or []):
        ppl = [i for i in (o.get("people") or []) if i in ok]
        if ppl and o.get("id") and o.get("label"):
            out.append({**o, "people": ppl, "saved": True})
    return out


def save_occasion(body, by=""):
    """Keep tonight's choices under a name ("Friday film night"), or delete a saved one."""
    with _lock:
        d = _read_obj(OCCASIONS_FILE)
        items = [o for o in (d.get("occasions") or []) if o.get("id")]
        if body.get("delete"):
            items = [o for o in items if o["id"] != str(body.get("delete"))]
            _write_obj(OCCASIONS_FILE, {"occasions": items})
            return {"ok": True}
        label = re.sub(r"\s+", " ", str(body.get("label") or "")).strip()[:40]
        if not label:
            return {"ok": False, "error": "Give it a name."}
        oid = "o" + hashlib.sha1(f"{label}:{time.time()}".encode("utf-8")).hexdigest()[:8]
        o = _opts(body)
        items = [x for x in items if x.get("label", "").lower() != label.lower()]
        items.append({"id": oid, "label": label, "people": [str(i) for i in (body.get("people") or [])][:24],
                      "minutes": max(0, int(body.get("minutes") or 0)), "mood": _norm_mood(body.get("mood")) or "anything",
                      "kind": {"movie": "films", "show": "series"}.get(_norm_kind(body.get("kind")), "either"),
                      "genres": sorted(o["cats"]), "era": o["era"] or "any", "minRating": int(o["min_rating"]),
                      "source": o["source"], "by": str(by or ""), "at": int(time.time())})
        _write_obj(OCCASIONS_FILE, {"occasions": items[-40:]})
        return {"ok": True, "id": oid}


def _opts(body):
    """The finer choices, tidied: categories (any of them), era, lowest rating, where from."""
    body = body or {}
    cats = {c for c in (body.get("genres") or []) if c in CAT_IDS}
    era = body.get("era") if body.get("era") in {e[0] for e in ERAS} and body.get("era") != "any" else None
    try:
        mr = int(float(body.get("minRating") or 0))
    except Exception:
        mr = 0
    src = body.get("source") if body.get("source") in {x[0] for x in SOURCES} else ("any" if body.get("rewatch") else "new")
    return {"cats": cats, "era": era, "min_rating": mr if mr in (6, 7, 8) else 0, "source": src}


def _cats(r, gl, sec_kind):
    """A title's categories, most important first."""
    out = []
    for g in gl:
        c = _GENRE_CAT.get(g)
        if c and c not in out:
            out.append(c)
    for k in sec_kind.get(str(r.get("section")), ()):
        c = _LIB_CAT.get(k)
        if c and c not in out:
            out.insert(0, c)
    if _SUPER_STUDIO.search(str((r.get("extra") or {}).get("studio") or "")) or _SUPER_TITLE.search(str(r.get("title") or "")):
        if "superhero" not in out:
            out.insert(min(1, len(out)), "superhero")
    return out


# ── the candidate pool ────────────────────────────────────────────────────────

def _fmt_min(m):
    m = int(round(m))
    return f"{m // 60}h {m % 60:02d}m" if m >= 60 else f"{m}m"


def _join(names):
    names = list(names)
    return names[0] if len(names) == 1 else ", ".join(names[:-1]) + " and " + names[-1]


def _jitter(seed, rk):
    h = hashlib.sha1(f"{seed}:{rk}".encode("utf-8")).hexdigest()
    return int(h[:8], 16) / 0xFFFFFFFF


def _norm_mood(mood):
    m = str(mood or "").strip().lower()
    return m if m in MOODS else None


def _norm_kind(kind):
    k = str(kind or "").strip().lower()
    if k in ("movie", "movies", "film", "films"):
        return "movie"
    if k in ("show", "shows", "series", "tv"):
        return "show"
    return None


def _build(chosen, minutes, mood, kind, seed, opts, exclude, lists=None):
    """Every title that fits these people, this much time, this mood and the finer choices
    (`opts`, from _opts) — scored, best first. `lists(person_id)` gives the titles on that
    person's own lists (watchlist and favourites), when the caller can supply it."""
    if not isinstance(opts, dict):                               # the old call: rewatch True/False
        opts = _opts({"rewatch": bool(opts)})
    source = opts["source"]
    rewatch = source != "new"
    rows, franchise = _load_catalog()
    by_rk = {str(r["rk"]): r for r in rows}
    plays = _load_plays()
    family = any(p["kid"] for p in chosen)

    # Libraries: only those EVERY person may open.
    sec_kind = {}
    for k, secs in (config.kinds() or {}).items():
        for key, _mt in secs:
            sec_kind.setdefault(str(key), set()).add(k)
    kid_secs = {s for s, ks in sec_kind.items() if ks & set(_KID_KINDS)}
    grown_ups = not family                                       # nobody under the ceiling tonight
    hist = {p["id"]: _history(p, plays, by_rk, kid_secs if grown_ups else ()) for p in chosen}
    allowed = None
    for p in chosen:
        if p["kinds"] is not None:
            secs = {s for s, ks in sec_kind.items() if ks & p["kinds"]}
            allowed = secs if allowed is None else (allowed & secs)
    # Maturity: the strictest ceiling wins; with a kid on the couch it is never above PG.
    ceils = [p["ceiling"] for p in chosen if p["ceiling"] is not None]
    ceiling = min(ceils) if ceils else None
    if family:
        ceiling = min(ceiling if ceiling is not None else FAMILY_CEILING, FAMILY_CEILING)
    blocked = set().union(*[p["block"] for p in chosen]) if chosen else set()
    if family:
        blocked |= FAMILY_BLOCK

    # What each person has SAID: categories they like, and ones they never want offered.
    tastes = _load_tastes()
    said = {p["id"]: _taste_of(tastes, p["id"]) for p in chosen}
    likes = {pid: set(t["likes"]) for pid, t in said.items()}
    nevers = {pid: set(t["never"]) for pid, t in said.items()}

    # What each person DOES: for each with a history, the share of what they finish.
    aff = {}
    for p in chosen:
        h = hist[p["id"]]
        if h["titles"] >= 3:
            aff[p["id"]] = {g: n / h["titles"] for g, n in h["taste"].items()}
    group_top = [g for g, _ in Counter(
        {g: sum(a.get(g, 0) for a in aff.values()) for g in set().union(*[set(a) for a in aff.values()])}
    ).most_common(3)] if aff else []

    now = time.time()
    skips = {}
    ids = {p["id"] for p in chosen}
    for s in _load_skips():
        if ids & set(s.get("who") or []):
            skips[s["rk"]] = max(skips.get(s["rk"], 0), s["at"])
    gone = {n["rk"] for n in _load_never() if ids & set(n.get("who") or [])}
    exclude = {str(x) for x in (exclude or [])} | gone
    _label, want, anti, extra = MOODS.get(mood, (None, None, set(), None))
    limit = float(minutes) if minutes else None
    era = next((e for e in ERAS if e[0] == opts["era"]), None)
    this_year = datetime.date.today().year
    listed = {}                                                  # rk -> names of who has it on a list
    if lists is not None:
        for p in chosen:
            try:
                for rk in lists(p["id"]) or ():
                    listed.setdefault(str(rk), []).append(p["name"])
            except Exception:
                pass

    out, seen_keys = [], set()
    for r in rows:
        rk, k = str(r["rk"]), r.get("kind")
        if rk in exclude or k not in ("movie", "show") or (kind and k != kind):
            continue
        if allowed is not None and str(r.get("section")) not in allowed:
            continue
        rank = rating_rank(r.get("content_rating"))
        if family and rank is None:
            continue                                             # unknown certificate: not with a kid
        if ceiling is not None and rank is not None and rank > ceiling:
            continue
        gl = _genres(r)
        if blocked and blocked & {g.lower() for g in gl}:
            continue
        dur = (r.get("duration") or 0) / 60000.0                 # a film's runtime / one episode
        if mood in MOODS:
            if want is not None and not (want & set(gl)):
                continue
            if anti & set(gl):
                continue
            if extra is not None and not extra(r, dur, k):
                continue
        cats = _cats(r, gl, sec_kind)
        if opts["cats"] and not (opts["cats"] & set(cats)):
            continue
        if era:
            y = r.get("year") or 0
            lo = this_year + era[2] if era[2] < 0 else era[2]
            if not (lo <= y <= era[3]):
                continue
        rating = r.get("rating")
        if opts["min_rating"] and (not rating or float(rating) < opts["min_rating"]):
            continue
        # "Never" for someone here: out when it is what the title mainly is, marked down otherwise.
        never_pen = 0.0
        if any(nv & set(cats[:2]) for nv in nevers.values()):
            continue
        if any(nv & set(cats) for nv in nevers.values()):
            never_pen = 0.18
        if source == "lists" and rk not in listed:
            continue
        key = (k, str(r.get("tmdb") or rk))
        if key in seen_keys:                                     # the same title in two libraries
            continue

        c = {"rk": rk, "row": r, "kind": k, "genres": gl, "cats": cats, "min": dur, "fit": None, "resume": None,
             "state": "new", "seen_by": [], "franchise": franchise.get(rk, set()),
             "kidlib": str(r.get("section")) in kid_secs, "listed": listed.get(rk, []), "begun": []}

        if k == "movie":
            if limit and (not dur or dur > limit * GRACE):
                continue
            seen_by = [p["name"] for p in chosen
                       if rk in hist[p["id"]]["films"] or str(r.get("tmdb") or "-") in hist[p["id"]]["films_tmdb"]]
            c["begun"] = [p["name"] for p in chosen if rk in hist[p["id"]]["begun"]]
            if seen_by and not rewatch:
                continue
            if source == "again" and not seen_by:
                continue
            if source == "started" and not c["begun"]:
                continue
            c["seen_by"] = seen_by
        else:
            if limit and (not dur or dur > limit * GRACE):
                continue
            c["fit"] = max(1, int(limit * GRACE // dur)) if (limit and dur) else None
            started = [p for p in chosen if rk in hist[p["id"]]["shows"]]
            if not started:
                if source in ("again", "started"):
                    continue
                c["state"] = "new"
            elif len(started) == len(chosen) and len({hist[p["id"]]["shows"][rk]["at"] for p in chosen}) == 1:
                st = hist[chosen[0]["id"]]["shows"][rk]
                c["state"] = "together"
                c["resume"] = {"season": st["at"][0], "episode": st["at"][1], "lastRk": st["rk"],
                               "days": (now - max(hist[p["id"]]["shows"][rk]["last"] for p in chosen)) / 86400.0}
            elif rewatch:
                c["state"] = "some"
                c["seen_by"] = [p["name"] for p in started]
            else:
                continue                                         # some are ahead of the others
        seen_keys.add(key)

        rating_n = min(1.0, max(0.0, (float(rating) - 5.0) / 4.0)) if rating else 0.35
        # How much each person is expected to want this: the better of what they do and what they said.
        each, liked_by = [], {}
        for p in chosen:
            pid = p["id"]
            sig = None
            if pid in aff:
                top = sorted((aff[pid].get(g, 0.0) for g in gl), reverse=True)[:2]
                sig = min(1.0, 1.6 * (sum(top) / 2.0 if top else 0.0))
            if likes[pid]:
                hit = [x for x in cats[:3] if x in likes[pid]]
                for x in hit:
                    liked_by.setdefault(x, []).append(p)
                stated = 0.0 if not hit else (0.55 if len(hit) == 1 else 0.75) + (0.10 if cats and cats[0] in likes[pid] else 0.0)
                sig = max(sig or 0.0, min(1.0, stated))
            if sig is not None:
                each.append(sig)
        taste_n = sum(each) / len(each) if each else 0.0
        fair_n = min(each) if (len(each) == len(chosen) and len(chosen) >= 2) else 0.0
        age = (now - r["added_at"]) / 86400.0 if r.get("added_at") else None
        fresh_n = max(0.0, 1.0 - age / 45.0) if age is not None else 0.0
        pen = never_pen
        if rk in skips:
            pen += 0.35 * max(0.0, 1.0 - (now - skips[rk]) / (SKIP_DAYS * 86400.0))
        score = (0.40 * rating_n + 0.33 * taste_n + 0.08 * fair_n + 0.10 * fresh_n + 0.20 * _jitter(seed, rk)
                 - pen)
        if c["state"] == "together":                             # mid-way through it together:
            score += 0.20 if c["resume"]["days"] <= 60 else 0.06  # worth more while it is still warm
        if c["listed"]:
            score += 0.10                                        # somebody here saved it for later
        if grown_ups and c["kidlib"]:
            score -= 0.22                                        # the Kids shelves, with no kid here
        if want is not None and gl and gl[0] in want:
            score += 0.12                                        # the mood is the title's main genre
        c.update(score=score, rating=rating, taste=taste_n, age=age, skipped=rk in skips, liked_by=liked_by)
        out.append(c)
    out.sort(key=lambda c: (-c["score"], c["rk"]))
    return {"cands": out, "hist": hist, "aff": aff, "likes": likes, "group_top": group_top, "family": family,
            "chosen": chosen, "limit": limit, "rewatch": rewatch, "grown_ups": grown_ups, "said": set(),
            "opts": opts}


# ── choosing three different ones ─────────────────────────────────────────────

def _primary(c):
    return c["genres"][0] if c["genres"] else ""


def _clash(c, others):
    """Same franchise as something already picked?"""
    return any(c["franchise"] & o["franchise"] for o in others)


def _is_short(c, ctx):
    if not c["min"]:
        return False
    if c["kind"] == "show":
        return c["min"] <= 32
    lim = ctx["limit"]
    return c["min"] <= 95 and (not lim or c["min"] <= 0.8 * lim or lim <= 60)


def _different(c, ctx, others):
    """A different main genre from the other cards, and nothing this group usually finishes."""
    if not _primary(c) or any(_primary(c) == _primary(o) for o in others):
        return False
    return not any(a.get(g, 0) >= 0.2 for a in ctx["aff"].values() for g in c["genres"])


def _label_for(c, ctx, others, used):
    """A label that is TRUE of this title (and not already on another card)."""
    opts = []
    if c["state"] == "together":
        opts.append("Pick up where you left off")
    if others and _different(c, ctx, others):
        opts.append("Something different")
    if _is_short(c, ctx):
        opts.append("Short and sweet")
    if c["age"] is not None and c["age"] <= 30:
        opts.append("Fresh arrival")
    if (c["rating"] or 0) >= 8.0:
        opts.append("Highly rated")
    if (c["rating"] or 0) >= 7.0 and (c["taste"] >= 0.25 or not (ctx["aff"] or any(ctx["likes"].values()))):
        opts.append("Crowd-pleaser")
    if c.get("listed"):
        opts.append("On your list")
    if (c["row"].get("year") or 9999) < 1995:
        opts.append("A classic")
    opts.append("Wild card")
    return next((o for o in opts if o not in used), opts[0])


def _choose(ctx, resolve=None):
    """Three picks, each a different franchise and (where the pool allows) a different main
    genre. `resolve(c)` may veto a pick (a series with no next episode to play)."""
    cands = ctx["cands"]
    picks, labels = [], []

    def ok(c, strict):
        if c in picks or _clash(c, picks):
            return False
        if strict and c["state"] == "together" and any(p["state"] == "together" for p in picks):
            return False                                         # one "carry on with it" card is enough
        return resolve is None or resolve(c)

    def take(pred, label):
        for strict in (True, False):
            for c in cands:
                if pred(c) and ok(c, strict):
                    picks.append(c)
                    labels.append(label if label else _label_for(c, ctx, picks[:-1], labels))
                    return True
        return False

    # 1 — the safe bet: well rated and (when we know their taste) in it.
    take(lambda c: c["state"] == "together", "Pick up where you left off") if cands and cands[0]["state"] == "together" else None
    if not picks:
        take(lambda c: (c["rating"] or 0) >= 7.0 and (c["taste"] >= 0.25 or not (ctx["aff"] or any(ctx["likes"].values()))), "Crowd-pleaser") \
            or take(lambda c: True, None)
    if not picks:
        return []
    a = picks[0]
    # 2 — a different main genre from the first, and outside what this group usually finishes.
    take(lambda c: _different(c, ctx, [a]) and not (set(c["genres"]) & set(a["genres"])), "Something different") \
        or take(lambda c: _different(c, ctx, [a]), "Something different") \
        or take(lambda c: _primary(c) != _primary(a), None) \
        or take(lambda c: True, None)
    # 3 — the short one, again a different main genre where the pool allows.
    taken = {_primary(p) for p in picks}
    take(lambda c: _is_short(c, ctx) and _primary(c) not in taken, "Short and sweet") \
        or take(lambda c: _primary(c) not in taken, None) \
        or take(lambda c: _is_short(c, ctx), "Short and sweet") \
        or take(lambda c: True, None)
    # No two cards may wear the same label.
    for i, lab in enumerate(labels):
        if lab in labels[:i]:
            labels[i] = _label_for(picks[i], ctx, picks[:i], set(labels[:i]) | set(labels[i + 1:]))
    return list(zip(picks, labels))


# ── the honest one-liner ──────────────────────────────────────────────────────

def _reason(c, ctx):
    chosen, n = ctx["chosen"], len(ctx["chosen"])
    parts = []
    # what people here have SAID they like (their own choice, so it is always true)
    stated = None
    for cat, fans in (c.get("liked_by") or {}).items():
        if ("cat:" + cat) in ctx["said"]:
            continue
        if stated is None or len(fans) > len(stated[1]):
            stated = (cat, fans)
    if stated:
        cat, fans = stated
        ctx["said"].add("cat:" + cat)
        names = _join(p["name"] for p in fans)
        noun = CAT_NOUN.get(cat, cat)
        parts.append(f"{names} likes {noun}" if len(fans) == 1 else
                     (f"{names} both like {noun}" if len(fans) == 2 else f"{names} all like {noun}"))
    # taste: a genre of this title that people here demonstrably finish
    best = None
    for g in ([] if stated else c["genres"]):
        if g in ctx["said"]:
            continue                                             # already said on another card
        fans = [p for p in chosen
                if ctx["aff"].get(p["id"], {}).get(g, 0) >= 0.2 and ctx["hist"][p["id"]]["taste"].get(g, 0) >= 3]
        if fans:
            key = (len(fans), sum(ctx["aff"][p["id"]][g] for p in fans))
            if best is None or key > best[0]:
                best = (key, g, fans)
    if best:
        _, g, fans = best
        ctx["said"].add(g)
        noun = _GENRE_NOUN.get(g, g.lower())
        names = _join(p["name"] for p in fans)
        if len(fans) == 1:
            parts.append(f"{names} finishes a lot of {noun}")
        elif len(fans) == 2:
            parts.append(f"{names} both finish {noun}")
        else:
            parts.append(f"{names} all finish {noun}")
    # what the play log says about this title
    who = chosen[0]["name"] if n == 1 else None
    if c["kind"] == "movie":
        if c["seen_by"]:
            parts.append(f"{_join(c['seen_by'])} {'has' if len(c['seen_by']) == 1 else 'have'} seen it before")
        elif c.get("begun"):
            parts.append(f"{_join(c['begun'])} started it and didn't finish")
        else:
            parts.append(f"{who} hasn't played it" if n == 1 else
                         ("neither of you has played it" if n == 2 else "none of you has played it"))
    else:
        if c["state"] == "together":
            se = f"S{c['resume']['season']} E{c['resume']['episode']}"
            parts.append(f"{who} is up to {se}" if n == 1 else
                         (f"you're both up to {se}" if n == 2 else f"you're all up to {se}"))
        elif c["state"] == "some":
            parts.append(f"{_join(c['seen_by'])} {'has' if len(c['seen_by']) == 1 else 'have'} started it")
        else:
            parts.append(f"{who} hasn't started it" if n == 1 else
                         ("neither of you has started it" if n == 2 else "none of you has started it"))
    if c.get("listed"):
        parts.append(f"on {_join(c['listed'])}'s list" if len(c["listed"]) == 1 else f"on {_join(c['listed'])}'s lists")
    if c["age"] is not None and c["age"] <= 30:
        d = int(c["age"])
        parts.append("added today" if d == 0 else f"added {d} day{'s' if d != 1 else ''} ago")
    elif (c["rating"] or 0) >= 7.5 or (not best and not stated and c["rating"]):
        parts.append(f"rated {float(c['rating']):.1f}")
    # the time
    if c["kind"] == "movie":
        if c["min"]:
            parts.append(_fmt_min(c["min"]))
    elif c["min"]:
        each = _fmt_min(c["min"])
        if c["fit"]:
            parts.append(f"{c['fit']} episodes fit ({each} each)" if c["fit"] != 1 else f"one {each} episode fits")
        else:
            parts.append(f"{each} episodes")
    s = "; ".join(parts)
    return s[:1].upper() + s[1:]


def _public(c, label, ctx, decorate=None):
    r = c["row"]
    out = {
        "id": c["rk"], "playId": c["rk"], "year": r.get("year"),
        "title": re.sub(r"\s+\((19|20)\d{2}\)$", "", r.get("title") or ""),
        "kind": c["kind"], "duration": r.get("duration") or 0,
        "runtime": (_fmt_min(c["min"]) if c["kind"] == "movie" else f"{_fmt_min(c['min'])} episodes") if c["min"] else "",
        "contentRating": r.get("content_rating") or "", "rating": r.get("rating"),
        "genres": c["genres"][:3], "art": r.get("art"), "poster": r.get("poster"), "logo": None,
        "label": label, "reason": _reason(c, ctx) if label is not None else "",
        "summary": (r.get("summary") or "")[:360],
        "tagline": ((r.get("extra") or {}).get("tagline") or "")[:160],
        "episodesFit": c["fit"],
        "resume": ({"season": c["resume"]["season"], "episode": c["resume"]["episode"]} if c["resume"] else None),
    }
    if c.get("next"):                                            # the episode after the last one played
        out["playId"] = str(c["next"].get("id") or c["rk"])
        out["next"] = c["next"].get("sub")
    if decorate:                                                 # app.py's card shape: curated art, tidy title
        try:
            d = decorate(r) or {}
            for k in ("title", "art", "poster", "logo"):
                if d.get(k):
                    out[k] = d[k]
        except Exception:
            pass
    return out


_NEXT = {}                                                      # last episode played -> (when asked, the one after it)


def _resolver(next_episode):
    """A series the group is mid-way through is only offered when there IS a next episode."""
    if next_episode is None:
        return None

    def resolve(c):
        if c["state"] != "together":
            return True
        if "next" not in c:
            key = str(c["resume"]["lastRk"])
            hit = _NEXT.get(key)                                 # asking the library is slow: keep the answer ten minutes
            if hit and time.time() - hit[0] < 600:
                c["next"] = hit[1]
            else:
                try:
                    c["next"] = next_episode(key)
                except Exception:
                    c["next"] = None
                if len(_NEXT) > 2000:
                    _NEXT.clear()
                _NEXT[key] = (time.time(), c["next"])
        return bool(c["next"])
    return resolve


def _resolve_people(profile_ids, allowed=None):
    pool = {p["id"]: p for p in (allowed if allowed is not None else all_people())}
    chosen, seen = [], set()
    for i in profile_ids or []:
        i = str(i)
        if i in pool and i not in seen:
            seen.add(i)
            chosen.append(pool[i])
    return chosen


def _default_seed(chosen):
    return f"{datetime.date.today().isoformat()}:{'+'.join(sorted(p['id'] for p in chosen))}"


def _time_words(minutes):
    return next((l for m, l in TIME_CHOICES if m == int(minutes or 0)), f"{int(minutes)} minutes")


def _empty(chosen, minutes, mood, kind, seed, opts, lists=None):
    """Nothing fits — say so, and say what would."""
    whom = "everyone" if len(chosen) > 1 else chosen[0]["name"]
    mw = MOODS[mood][0].lower() if mood in MOODS else ""
    what = {"movie": f"No {mw + ' ' if mw else ''}film", "show": f"No {mw + ' ' if mw else ''}series"}.get(
        kind, f"Nothing {mw}" if mw else "Nothing")
    msg = f"{what} fits {_time_words(minutes)} for {whom}" if minutes else f"{what} left for {whom}"
    plain = _opts({"source": opts["source"]})
    fine = bool(opts["cats"] or opts["era"] or opts["min_rating"])
    if fine and _build(chosen, minutes, mood, kind, seed, plain, None, lists)["cands"]:
        return {"message": f"{msg} with those filters — try without them", "try": {"clear": True}}
    for m, label in TIME_CHOICES:
        if minutes and (m == 0 or m > minutes):
            if _build(chosen, m, mood, kind, seed, opts, None, lists)["cands"]:
                return {"message": f"{msg} — try {label}", "try": {"minutes": m}}
    if mood and _build(chosen, minutes, None, kind, seed, opts, None, lists)["cands"]:
        return {"message": f"{msg} — try Anything", "try": {"mood": "anything"}}
    if kind and _build(chosen, minutes, None, None, seed, opts, None, lists)["cands"]:
        return {"message": f"{msg} — try Either", "try": {"kind": "either", "mood": "anything"}}
    if opts["source"] != "any" and _build(chosen, minutes, mood, kind, seed, {**opts, "source": "any"}, None, lists)["cands"]:
        return {"message": f"{msg} that way — try allowing rewatches", "try": {"source": "any"}}
    if _build(chosen, 0, None, None, seed, _opts({"source": "any"}), None, lists)["cands"]:
        return {"message": f"{msg} — try starting over", "try": {"clear": True, "minutes": 0, "mood": "anything", "kind": "either", "source": "any"}}
    return {"message": msg + ".", "try": None}


# ── more to choose from: shelves under the three ──────────────────────────────

def _card(c, ctx, decorate, label=None):
    """A small card: the picture, the title and one short true thing about it."""
    out = _public(c, label, ctx, decorate)
    bits = []
    if c["rating"]:
        bits.append(f"{float(c['rating']):.1f}")
    if out.get("runtime"):
        bits.append(out["runtime"])
    out["why"] = " · ".join(bits)
    return out


def _spread(cands, n, taken=(), ok=None):
    """The best `n`, no two from one franchise and no category crowding the row. `ok` is the
    slow last check (is there really an episode to play?) — asked only of a title about to
    be taken, never of the whole pool."""
    out, per = [], Counter()
    cap = max(2, n // 3)
    for strict in (True, False):
        for c in cands:
            if len(out) >= n:
                return out
            if c in out or c["rk"] in taken or _clash(c, out):
                continue
            first = c["cats"][0] if c["cats"] else ""
            if strict and per[first] >= cap:
                continue
            if ok is not None and not ok(c):
                continue
            per[first] += 1
            out.append(c)
    return out


def _shelves(ctx, featured, decorate, resolve=None, size=10):
    """Rows of further choices, each one true of every title in it. A title appears once."""
    cands = ctx["cands"]
    chosen, n = ctx["chosen"], len(ctx["chosen"])
    used = {c["rk"] for c in featured}
    you = chosen[0]["name"] if n == 1 else None
    shelves = []

    def add(sid, title, pool, note=""):
        pool = [c for c in pool if c["rk"] not in used]
        got = _spread(pool, size, ok=resolve)
        if len(got) >= 3:
            used.update(c["rk"] for c in got)
            shelves.append({"id": sid, "title": title, "note": note, "items": [_card(c, ctx, decorate) for c in got]})

    add("carry", "Carry on" if n == 1 else "Carry on together",
        [c for c in cands if c["state"] == "together" or c.get("begun")])
    add("lists", f"On {you}'s list" if n == 1 else "On your lists", [c for c in cands if c.get("listed")])
    # what everyone here said they like, then one row for each person
    likes = ctx["likes"]
    if n >= 2:
        shared = [cat for cat in CAT_IDS if all(cat in likes[p["id"]] for p in chosen)]
        for cat in shared[:2]:
            add("all-" + cat, ("You both like " if n == 2 else "You all like ") + CAT_NOUN[cat],
                [c for c in cands if cat in c["cats"][:2]])
        for p in chosen[:6]:
            mine = likes[p["id"]]
            if mine:
                add("for-" + p["id"], f"One for {p['name']}",
                    [c for c in cands if c["cats"] and c["cats"][0] in mine],
                    "What " + p["name"] + " likes: " + ", ".join(CAT_LABEL[x].lower() for x in CAT_IDS if x in mine)[:80])
    else:
        mine = likes[chosen[0]["id"]]
        for cat in [x for x in CAT_IDS if x in mine][:3]:
            add("like-" + cat, f"Because {you} likes {CAT_NOUN[cat]}", [c for c in cands if cat in c["cats"][:2]])
    if not any(likes.values()) and ctx["group_top"]:
        g = ctx["group_top"][0]
        add("usual", ("You finish a lot of " if n > 1 else f"{you} finishes a lot of ") + _GENRE_NOUN.get(g, g.lower()),
            [c for c in cands if g in c["genres"][:2]])
    add("short", "Short and sweet", [c for c in cands if _is_short(c, ctx)])
    add("top", "The highest rated", sorted([c for c in cands if (c["rating"] or 0) >= 7.8], key=lambda c: -(c["rating"] or 0)))
    add("fresh", "Just arrived", [c for c in cands if c["age"] is not None and c["age"] <= 45])
    add("vault", "From the vault", [c for c in cands if 0 < (c["row"].get("year") or 0) < 1995])
    add("wild", "Wild cards", [c for c in cands if c["taste"] < 0.12 and (c["rating"] or 0) >= 6.5])
    add("more", "More that fit", cands)
    return shelves


def _ground(ctx):
    """One line on what the people on the couch have in common."""
    chosen, n = ctx["chosen"], len(ctx["chosen"])
    likes = ctx["likes"]
    if n >= 2:
        shared = [CAT_LABEL[c].lower() for c in CAT_IDS if all(c in likes[p["id"]] for p in chosen)]
        if shared:
            return ("You both like " if n == 2 else "You all like ") + _join(shared[:4])
        if all(likes[p["id"]] for p in chosen):
            return "No category everyone here likes, so each of you gets a row of your own"
    quiet = [p["name"] for p in chosen if not likes[p["id"]]]
    if quiet and len(quiet) < n:
        return f"{_join(quiet)} {'has' if len(quiet) == 1 else 'have'} not said what they like yet"
    return ""


def pick(profile_ids, minutes, mood=None, kind=None, seed=None, rewatch=False, exclude=None,
         allowed=None, decorate=None, next_episode=None, opts=None, lists=None, shelves=True):
    """Three things to watch tonight, and rows of further choices under them.

    profile_ids  who is on the couch (profile ids; a member is "share-<id>")
    minutes      how long they have; 0/None = no limit
    mood         anything | one of MOODS
    kind         films | series | either
    seed         the same seed gives the same picks; Shuffle sends a new one
    opts         the finer choices from _opts(): categories, era, lowest rating, where from
    allowed      the people the caller may pick from (the route passes `pickable(...)`)
    decorate     row -> card dict (app.py's _cat_item), for curated art and tidy titles
    next_episode episode rk -> next episode dict or None (app.py's next_episode)
    lists        person id -> the titles on that person's own lists
    """
    chosen = _resolve_people(profile_ids, allowed)
    minutes = max(0, int(minutes or 0))
    mood, kind = _norm_mood(mood), _norm_kind(kind)
    opts = opts if isinstance(opts, dict) else _opts({"rewatch": bool(rewatch)})
    if not chosen:
        return {"picks": [], "shelves": [], "seed": seed, "family": False, "pool": 0, "people": [], "ground": "",
                "empty": {"message": "Pick who is watching first.", "try": None}}
    seed = str(seed) if seed not in (None, "") else _default_seed(chosen)
    ctx = _build(chosen, minutes, mood, kind, seed, opts, exclude, lists)
    resolve = _resolver(next_episode)
    chosen3 = _choose(ctx, resolve)
    out = {"picks": [_public(c, lab, ctx, decorate) for c, lab in chosen3], "seed": seed,
           "family": ctx["family"], "pool": len(ctx["cands"]), "people": [p["name"] for p in chosen],
           "ground": _ground(ctx), "shelves": [], "empty": None}
    if chosen3 and shelves:
        out["shelves"] = _shelves(ctx, [c for c, _ in chosen3], decorate, resolve)
    if not chosen3:
        out["empty"] = _empty(chosen, minutes, mood, kind, seed, opts, lists)
    return out


def replace(profile_ids, minutes, skipped, keep, mood=None, kind=None, seed=None, rewatch=False,
            exclude=None, allowed=None, decorate=None, next_episode=None, opts=None, lists=None):
    """One new card for the one that was waved away: not the skipped title, not anything
    already skipped this session (`exclude`), and not the franchise of the two still showing."""
    chosen = _resolve_people(profile_ids, allowed)
    if not chosen:
        return {"pick": None}
    minutes = max(0, int(minutes or 0))
    opts = opts if isinstance(opts, dict) else _opts({"rewatch": bool(rewatch)})
    seed = str(seed) if seed not in (None, "") else _default_seed(chosen)
    gone = {str(skipped)} | {str(x) for x in (exclude or [])}
    ctx = _build(chosen, minutes, _norm_mood(mood), _norm_kind(kind), seed, opts, gone, lists)
    keep = [str(k) for k in (keep or [])]
    kept = [c for c in ctx["cands"] if c["rk"] in keep]
    resolve = _resolver(next_episode)
    taken = {_primary(k) for k in kept}
    pool = [c for c in ctx["cands"] if c["rk"] not in keep and not _clash(c, kept)]
    for pred in (lambda c: _primary(c) not in taken, lambda c: True):
        for c in pool:
            if pred(c) and (resolve is None or resolve(c)):
                label = _label_for(c, ctx, kept, set())
                return {"pick": _public(c, label, ctx, decorate)}
    return {"pick": None}


def pool(profile_ids, minutes, n=8, mood=None, kind=None, seed=None, exclude=None, allowed=None,
         decorate=None, next_episode=None, opts=None, lists=None):
    """`n` well-spread candidates for the deciding games (everyone votes, head to head, pick
    for us): the best that fit, no two from one franchise, no category crowding the set."""
    chosen = _resolve_people(profile_ids, allowed)
    if not chosen:
        return {"items": [], "people": []}
    n = max(2, min(int(n or 8), 16))
    opts = opts if isinstance(opts, dict) else _opts({})
    seed = str(seed) if seed not in (None, "") else _default_seed(chosen)
    ctx = _build(chosen, max(0, int(minutes or 0)), _norm_mood(mood), _norm_kind(kind), seed, opts, exclude, lists)
    resolve = _resolver(next_episode)
    got = _spread(ctx["cands"][:240], n, ok=resolve)
    return {"items": [_card(c, ctx, decorate, label="") for c in got],
            "people": [{"id": p["id"], "name": p["name"], "color": p["color"], "kid": p["kid"]} for p in chosen]}


def taste(person_id, allowed):
    """What one person has said, what Marquee has noticed them finishing, and what they hid."""
    p = next((x for x in allowed if x["id"] == str(person_id)), None)
    if not p:
        return None
    rows, _fr = _load_catalog()
    by_rk = {str(r["rk"]): r for r in rows}
    h = _history(p, _load_plays(), by_rk)
    seen = Counter()
    for g, v in h["taste"].items():
        c = _GENRE_CAT.get(g)
        if c:
            seen[c] += v
    total = h["titles"] or 0
    noticed = [{"id": c, "label": CAT_LABEL[c], "share": round(v / total, 2)} for c, v in seen.most_common(6)
               if total >= 3 and v / total >= 0.15]
    hidden = []
    for nv in _load_never():
        if p["id"] in (nv.get("who") or []):
            row = by_rk.get(nv["rk"])
            hidden.append({"id": nv["rk"], "title": (row or {}).get("title") or nv.get("title") or "A title",
                           "poster": (row or {}).get("poster")})
    return {"person": {"id": p["id"], "name": p["name"], "color": p["color"], "kid": p["kid"]},
            **_taste_of(_load_tastes(), p["id"]), "noticed": noticed, "watched": int(total), "hidden": hidden[-60:]}


def handle(path, body, current=None, guest=False, decorate=None, next_episode=None, manage=False, lists=None):
    """The POST routes. Returns (http status, json body).
    The people asked for must all be people this profile may pick — a kid profile cannot
    put an adult on the couch to widen what it is shown. `manage` is True for the grown-ups
    who run the household (the same people who see Studio): they may set anyone's likes."""
    body = body or {}
    allowed = pickable(current, guest)
    ok_ids = {p["id"] for p in allowed}
    cur_id = str((current or {}).get("id") or "")

    if path in ("/api/tonight/taste", "/api/tonight/tastes"):
        pid = str(body.get("person") or cur_id)
        if pid not in ok_ids or not (manage or pid == cur_id):
            return 403, {"error": "not allowed"}
        if path == "/api/tonight/tastes":
            save_taste(pid, body.get("likes"), body.get("never"), by=cur_id)
            if body.get("restore"):                              # put a hidden title back
                set_never(str(body.get("restore")), [pid], on=False)
        t = taste(pid, allowed)
        return (200, {"ok": True, **t}) if t else (404, {"error": "no such person"})
    if path == "/api/tonight/occasion":
        if not manage:
            return 403, {"error": "not allowed"}
        if not body.get("delete") and any(str(i) not in ok_ids for i in (body.get("people") or [])):
            return 403, {"error": "not allowed"}
        return 200, save_occasion(body, by=cur_id)

    ids = [str(i) for i in (body.get("people") or [])][:24]
    if not ids or any(i not in ok_ids for i in ids):
        return 403, {"error": "not allowed"}
    args = dict(mood=body.get("mood"), kind=body.get("kind"), seed=body.get("seed"), allowed=allowed,
                decorate=decorate, next_episode=next_episode, opts=_opts(body), lists=lists)
    try:
        minutes = int(body.get("minutes") or 0)
    except Exception:
        minutes = 0
    if path == "/api/tonight/pick":
        return 200, pick(ids, minutes, exclude=body.get("exclude"), **args)
    if path == "/api/tonight/pool":
        return 200, pool(ids, minutes, n=body.get("n") or 8, exclude=body.get("exclude"), **args)
    if path in ("/api/tonight/skip", "/api/tonight/never"):
        rk = str(body.get("id") or "")
        if not rk:
            return 400, {"error": "id required"}
        if path == "/api/tonight/never":
            if body.get("undo"):
                set_never(rk, ids, on=False)
                return 200, {"ok": True, "pick": None}
            set_never(rk, ids, on=True, title=str(body.get("title") or ""))
        else:
            remember_skip(rk, ids)
        if body.get("noReplace"):
            return 200, {"ok": True, "pick": None}
        return 200, {"ok": True, **replace(ids, minutes, rk, body.get("keep"), exclude=body.get("exclude"), **args)}
    return 404, {"error": "not found"}


# ── run it by hand against the real library (read-only; writes nothing) ───────

if __name__ == "__main__":
    import sys
    ppl = all_people()
    by_name = {p["name"].lower(): p for p in ppl if not p["member"]}
    argv = sys.argv[1:]
    names = [a for a in argv if not a.isdigit()] or [p["name"] for p in ppl if not p["member"]][:2]
    mins = next((int(a) for a in argv if a.isdigit()), 120)
    res = pick([by_name[n.lower()]["id"] for n in names if n.lower() in by_name], mins)
    print(f"{_join(res['people'])} · {_time_words(mins)} · pool {res['pool']} · family-safe {res['family']}")
    for p in res["picks"]:
        print(f"  [{p['label']}] {p['title']} ({p['year']}) {p['contentRating']} — {p['reason']}")
    if res["empty"]:
        print("  " + res["empty"]["message"])
