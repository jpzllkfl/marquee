"""Marquee Wrapped — one person's year, out of Marquee's own play log.

Everything here is counted from real rows in playlog.db; nothing is made up to fill a card.
When a figure has too little behind it, its key is simply left out of the answer and the
screen shows one card fewer. Three things about the log shape every number:

  * Plays imported from Plex history carry an ESTIMATED length (`measured = 0`); only plays
    Marquee timed itself are measured. So the hours say how much of them was observed, and
    are flagged `about` when most of it was not.
  * A play is not a title. Plays, distinct films and distinct shows are counted separately
    and never added together.
  * For an imported play the clock time is when Plex marked it watched — close to the END of
    the play, not the start. Hour-of-day figures inherit that, the same as Studio's heat map.

This module only READS. It opens its own read-only connections, so it can be run from a
throwaway process against the live databases without any risk of writing to them.
"""
import datetime
import json
import sqlite3
import threading
import time
from collections import Counter, defaultdict

import catalog
import playlog

CACHE_TTL = 3600                     # one hour per (person, year)
_CACHE = {}
_CACHE_LOCK = threading.Lock()

# How much is "enough" for each card. Below these the card is left out, not padded.
MIN_PLAYS = 10                       # a Wrapped at all
MIN_DAYS = 3
MIN_LIST = 2                         # a "top" list needs at least this many titles
MIN_GENRE_TITLES = 3
MIN_BINGE = 3                        # episodes of one show in one day
MIN_STREAK = 3                       # days in a row
MIN_CLOCK_PLAYS = 15                 # busiest weekday / hour
MIN_PERSONA_PLAYS = 20
FAV_EPISODES = 5                     # "new favourite": a show needs this many episodes...
FAV_FILM_PLAYS = 2                   # ...or a film this many plays
REWATCH_FILM = 2                     # a film played this many times
REWATCH_SHOW = 3                     # or a show with this many episode REPEATS
# The banner only announces a Wrapped at the turn of the year: December for the year that is
# ending, January for the one that just did. The page itself works all year round.
BANNER_MONTHS = (12, 1)

_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August",
           "September", "October", "November", "December"]
_DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]


# ── reading ───────────────────────────────────────────────────────────────────

def _ro(path):
    """A read-only connection. Falls back to an ordinary one pinned to query_only when the
    read-only open is refused (a WAL database whose side files can't be reached that way)."""
    try:
        c = sqlite3.connect("file:" + path.replace("\\", "/") + "?mode=ro", uri=True, timeout=10)
        c.execute("SELECT 1 FROM sqlite_master LIMIT 1").fetchone()
    except sqlite3.Error:
        c = sqlite3.connect(path, timeout=10)
        c.execute("PRAGMA query_only=ON")
    c.row_factory = sqlite3.Row
    return c


def _year_span(year):
    """The year in LOCAL time, as epoch seconds."""
    return (int(datetime.datetime(year, 1, 1).timestamp()),
            int(datetime.datetime(year + 1, 1, 1).timestamp()))


_ROW_COLS = ("id, started, user, rk, show_rk, title, ep_title, season, episode, kind, "
             "COALESCE(seconds,0) seconds, COALESCE(measured,0) measured")


def _rows(year, names=None):
    """Every play of the year, oldest first — one person's, or (names=None) the household's."""
    a, b = _year_span(year)
    sql = f"SELECT {_ROW_COLS} FROM plays WHERE started >= ? AND started < ?"
    args = [a, b]
    if names is not None:
        low = sorted({str(n).strip().lower() for n in names if n and str(n).strip()})
        if not low:
            return []
        sql += f" AND LOWER(COALESCE(user,'')) IN ({','.join('?' * len(low))})"
        args += low
    db = _ro(playlog.DB_PATH)
    try:
        rows = [dict(r) for r in db.execute(sql + " ORDER BY started, id", args).fetchall()]
    finally:
        db.close()
    for r in rows:
        r["dt"] = datetime.datetime.fromtimestamp(r["started"])
        r["day"] = r["dt"].date()
        r["key"] = _title_key(r)
    return rows


def _record_start():
    db = _ro(playlog.DB_PATH)
    try:
        r = db.execute("SELECT MIN(started) a FROM plays").fetchone()
    finally:
        db.close()
    return r["a"] if r else None


def _title_key(r):
    """What counts as one title. An episode belongs to its series; a film is itself. Keyed on
    the name rather than the ratingKey so a film that was re-added (new key) stays one film."""
    t = (r.get("title") or "").strip().lower()
    if r["kind"] == "episode":
        return ("show", t or "rk:" + str(r.get("show_rk") or r.get("rk") or ""))
    return ("movie", t or "rk:" + str(r.get("rk") or ""))


def _catalog_rows(rks):
    """{rk: catalog row} for the titles still in the library. A title that has since been
    deleted simply has no artwork and no genres — it still counts as watched."""
    rks = sorted({str(k) for k in rks if k})
    out = {}
    if not rks:
        return out
    try:
        db = _ro(catalog.DB_PATH)
    except sqlite3.Error:
        return out
    try:
        for i in range(0, len(rks), 400):
            part = rks[i:i + 400]
            for r in db.execute(
                    "SELECT rk, kind, title, year, poster, art, has_logo, extra, content_rating "
                    f"FROM items WHERE rk IN ({','.join('?' * len(part))})", part).fetchall():
                d = dict(r)
                try:
                    d["extra"] = json.loads(d["extra"]) if d.get("extra") else {}
                except Exception:
                    d["extra"] = {}
                out[str(d["rk"])] = d
    except sqlite3.Error:
        pass
    finally:
        db.close()
    return out


def resolver(bust=None, poster_for=None, art_for=None):
    """How a catalog row becomes artwork URLs. app.py hands in its own helpers so a Wrapped card
    shows the art the household picked (served by Marquee's /img, never straight from Plex)."""
    bust = bust or (lambda u: u)

    def art(row):
        rk = row["rk"]
        p, a = bust(row.get("poster")), bust(row.get("art"))
        return {"poster": poster_for(rk, p) if poster_for else p,
                "art": art_for(rk, a) if art_for else a}
    return art


# ── small helpers ─────────────────────────────────────────────────────────────

def _hrs(sec):
    return round((sec or 0) / 3600.0, 1)


def _date_label(d):
    return f"{_MONTHS[d.month - 1]} {d.day}"


def _hour_label(h):
    return f"{(h % 12) or 12} {'AM' if h < 12 else 'PM'}"


class _Titles:
    """The year's plays gathered by title, with the catalog row (art, genres, year) for each."""

    def __init__(self, rows, art):
        self.by = defaultdict(list)
        for r in rows:
            self.by[r["key"]].append(r)
        want = set()
        for rs in self.by.values():
            for r in rs:
                want.add(r["show_rk"] if r["kind"] == "episode" else r["rk"])
        self.cat = _catalog_rows(want)
        self.art = art or resolver()

    def row(self, key):
        """The catalog row for a title: the newest play's key that the library still has."""
        for r in reversed(self.by.get(key, [])):
            c = self.cat.get(str((r["show_rk"] if r["kind"] == "episode" else r["rk"]) or ""))
            if c:
                return c
        return None

    def card(self, key, **more):
        rs = self.by.get(key, [])
        c = self.row(key)
        name = next((r["title"] for r in reversed(rs) if r.get("title")), "") or (c or {}).get("title") or ""
        out = {"title": name, "kind": key[0], "id": None, "year": None, "poster": None, "art": None}
        if c:
            out["id"] = str(c["rk"])
            out["year"] = c.get("year")
            try:
                out.update(self.art(c))
            except Exception:
                pass
        out.update(more)
        return out

    def genres(self, key):
        c = self.row(key)
        g = ((c or {}).get("extra") or {}).get("genres") or []
        return [str(x) for x in g if x]


def _replays(rs):
    """How many plays in this list were REPEATS of something already played. Two rows for the
    same item only count as a rewatch when the second began after the first could have ended —
    so one sitting written down twice (a restart, a resume) is not mistaken for a second viewing."""
    last, n = {}, 0
    for r in rs:
        k = str(r["rk"] or r["id"])
        prev = last.get(k)
        if prev is not None:
            gap = r["started"] - prev["started"]
            if gap >= max(1800, 0.5 * (prev["seconds"] or 0)):
                n += 1
                last[k] = r
        else:
            last[k] = r
    return n


# ── the cards ─────────────────────────────────────────────────────────────────

def _totals(rows):
    secs = sum(r["seconds"] for r in rows)
    msecs = sum(r["seconds"] for r in rows if r["measured"])
    films = {r["key"] for r in rows if r["kind"] != "episode"}
    shows = {r["key"] for r in rows if r["kind"] == "episode"}
    pct = round(100.0 * msecs / secs) if secs else 0
    return {
        "seconds": secs, "hours": _hrs(secs),
        "measuredHours": _hrs(msecs), "measuredPct": pct,
        # "about" whenever less than half of the time was actually timed by Marquee
        "about": pct < 50,
        "plays": len(rows),
        "filmPlays": sum(1 for r in rows if r["kind"] != "episode"),
        "episodePlays": sum(1 for r in rows if r["kind"] == "episode"),
        "films": len(films), "shows": len(shows),
        "days": len({r["day"] for r in rows}),
        **_overlap(rows, secs),
    }


def _overlap(rows, secs):
    """Time when this login was playing on two screens at once. One person can't do that, so a
    lot of it means the name is shared by several people — worth saying beside "your" hours."""
    over, busy_until = 0, 0
    for r in rows:                                   # oldest first
        end = r["started"] + r["seconds"]
        if r["started"] < busy_until:
            over += min(end, busy_until) - r["started"]
        busy_until = max(busy_until, end)
    return {"overlapHours": _hrs(over), "sharedLogin": bool(secs) and over / secs >= 0.10}


def _top(T, kind, limit=5):
    items = []
    for key, rs in T.by.items():
        if key[0] != kind:
            continue
        secs = sum(r["seconds"] for r in rs)
        items.append((key, rs, secs))
    if kind == "show":       # shows: by time spent
        items.sort(key=lambda x: (-x[2], -len(x[1]), x[1][0]["started"]))
    else:                    # films: by times played, then time (a long film is not a favourite)
        items.sort(key=lambda x: (-len(x[1]), -x[2], x[1][0]["started"]))
    out = []
    for key, rs, secs in items[:limit]:
        more = {"plays": len(rs), "hours": _hrs(secs)}
        if kind == "show":
            more["episodes"] = len({str(r["rk"]) for r in rs})
        out.append(T.card(key, **more))
    return out, len(items)


def _genres(T, limit=5):
    secs, titles, known = Counter(), 0, 0
    for key, rs in T.by.items():
        g = T.genres(key)
        if not g:
            continue
        titles += 1
        s = sum(r["seconds"] for r in rs)
        known += s
        for name in g:
            secs[name] += s
    if titles < MIN_GENRE_TITLES or len(secs) < 2 or not known:
        return None
    # A title in two genres counts toward both, so the shares are "of your time" and overlap.
    return [{"name": n, "hours": _hrs(s), "pct": round(100.0 * s / known)}
            for n, s in secs.most_common(limit)]


def _binge(T, rows):
    best = None
    days = defaultdict(list)
    for r in rows:
        if r["kind"] == "episode":
            days[(r["key"], r["day"])].append(r)
    for (key, day), rs in days.items():
        eps = len({str(r["rk"]) for r in rs})
        secs = sum(r["seconds"] for r in rs)
        cand = (eps, secs, -rs[0]["started"])
        if best is None or cand > best[0]:
            best = (cand, key, day, eps, secs)
    if not best or best[3] < MIN_BINGE:
        return None
    _, key, day, eps, secs = best
    return T.card(key, episodes=eps, hours=_hrs(secs), date=day.isoformat(),
                  dateLabel=_date_label(day), weekday=_DAYS[day.weekday()])


def _streak(rows):
    days = sorted({r["day"] for r in rows})
    if not days:
        return None
    best = cur = (days[0], days[0])
    for d in days[1:]:
        cur = (cur[0], d) if (d - cur[1]).days == 1 else (d, d)
        if (cur[1] - cur[0]).days > (best[1] - best[0]).days:
            best = cur
    n = (best[1] - best[0]).days + 1
    if n < MIN_STREAK:
        return None
    return {"days": n, "from": best[0].isoformat(), "to": best[1].isoformat(),
            "fromLabel": _date_label(best[0]), "toLabel": _date_label(best[1])}


def _calendar(rows):
    """Months, weekdays and hours — and the busiest of each when there is enough to say so."""
    out = {}
    m_secs, m_plays = [0] * 12, [0] * 12
    d_secs, d_plays = [0] * 7, [0] * 7
    h_plays = [0] * 24
    for r in rows:
        m = r["dt"].month - 1
        m_secs[m] += r["seconds"]; m_plays[m] += 1
        w = r["dt"].weekday()
        d_secs[w] += r["seconds"]; d_plays[w] += 1
        h_plays[r["dt"].hour] += 1
    out["months"] = [{"name": _MONTHS[i], "hours": _hrs(m_secs[i]), "plays": m_plays[i]} for i in range(12)]
    if sum(1 for p in m_plays if p) >= 2:
        i = max(range(12), key=lambda k: (m_secs[k], m_plays[k]))
        out["busiestMonth"] = {"month": i + 1, "name": _MONTHS[i], "hours": _hrs(m_secs[i]),
                               "plays": m_plays[i]}
    if len(rows) >= MIN_CLOCK_PLAYS:
        out["weekdays"] = [{"name": _DAYS[i], "hours": _hrs(d_secs[i]), "plays": d_plays[i]} for i in range(7)]
        out["hours"] = h_plays
        i = max(range(7), key=lambda k: (d_secs[k], d_plays[k]))
        out["busiestDay"] = {"name": _DAYS[i], "hours": _hrs(d_secs[i]), "plays": d_plays[i]}
        h = max(range(24), key=lambda k: h_plays[k])
        out["busiestHour"] = {"hour": h, "label": _hour_label(h), "plays": h_plays[h]}
    return out


def _ep_label(r):
    if r["kind"] != "episode":
        return None
    bits = []
    if r.get("season") and r.get("episode"):
        bits.append(f"S{r['season']} · E{r['episode']}")
    if r.get("ep_title"):
        bits.append(r["ep_title"])
    return " — ".join(bits) or None


def _first(T, rows, year, record_start):
    r = rows[0]
    a, _b = _year_span(year)
    # If Marquee's record itself only begins partway through this year, this is the first play
    # ON RECORD, not necessarily the first of the year — and the card says so.
    on_record = bool(record_start and record_start > a + 7 * 86400)
    return T.card(r["key"], episode=_ep_label(r), date=r["day"].isoformat(),
                  dateLabel=_date_label(r["day"]), onRecord=on_record)


def _new_favourite(T):
    """The most recently STARTED title that then stuck: a show with 5+ different episodes, or a
    film played 2+ times, whose first play is the latest of all such titles."""
    best = None
    for key, rs in T.by.items():
        if key[0] == "show":
            n = len({str(r["rk"]) for r in rs})
            if n < FAV_EPISODES:
                continue
            more = {"episodes": n}
        else:
            n = 1 + _replays(rs)
            if n < FAV_FILM_PLAYS:
                continue
            more = {"plays": n}
        if best is None or rs[0]["started"] > best[1][0]["started"]:
            best = (key, rs, more)
    if not best:
        return None
    key, rs, more = best
    d = rs[0]["day"]
    return T.card(key, since=d.isoformat(), sinceLabel=_date_label(d),
                  hours=_hrs(sum(r["seconds"] for r in rs)),
                  rule=f"The most recent title you started and kept coming back to "
                       f"({FAV_EPISODES}+ episodes of a show, or a film played {FAV_FILM_PLAYS}+ times).",
                  **more)


def _rewatch(T):
    best = None
    for key, rs in T.by.items():
        rep = _replays(rs)
        if key[0] == "movie":
            if rep + 1 < REWATCH_FILM:
                continue
        elif rep < REWATCH_SHOW:
            continue
        cand = (rep, sum(r["seconds"] for r in rs))
        if best is None or cand > best[0]:
            best = (cand, key, rs, rep)
    if not best:
        return None
    _, key, rs, rep = best
    if key[0] == "movie":
        return T.card(key, times=rep + 1, repeats=rep)
    # a show: which single episode went round the most
    per = Counter(str(r["rk"]) for r in rs)
    top_rk, top_n = per.most_common(1)[0]
    ep = next((r for r in rs if str(r["rk"]) == top_rk), None)
    return T.card(key, repeats=rep, episodes=len(per),
                  topEpisode=_ep_label(ep) if ep and top_n > 1 else None,
                  topEpisodeTimes=top_n if top_n > 1 else None)


def _persona(rows, totals):
    """One label, picked by rule from this person's own numbers. Each candidate has a threshold;
    the one that clears its threshold by the widest margin wins, and its rule and the real
    figure are sent along so the card can show its working."""
    n = len(rows)
    if n < MIN_PERSONA_PLAYS:
        return None
    secs = totals["seconds"] or 1
    night = sum(1 for r in rows if r["dt"].hour >= 22 or r["dt"].hour < 5)
    early = sum(1 for r in rows if 5 <= r["dt"].hour < 9)
    wknd = sum(r["seconds"] for r in rows if r["dt"].weekday() >= 5)
    film = sum(r["seconds"] for r in rows if r["kind"] != "episode")
    eps = [r for r in rows if r["kind"] == "episode"]
    per_day = Counter((r["key"], r["day"]) for r in eps)
    binge_eps = sum(c for c in per_day.values() if c >= 4)
    cands = [
        ("night-owl", "Night Owl", 100.0 * night / n, 35,
         "35% or more of your plays were between 10 PM and 5 AM",
         "of your plays were between 10 PM and 5 AM"),
        ("early-bird", "Early Bird", 100.0 * early / n, 25,
         "25% or more of your plays were between 5 AM and 9 AM",
         "of your plays were between 5 AM and 9 AM"),
        ("weekend-warrior", "Weekend Warrior", 100.0 * wknd / secs, 45,
         "45% or more of your watch time fell on a Saturday or Sunday (two days in seven is 29%)",
         "of your watch time was on a weekend"),
        ("binge-watcher", "Binge Watcher", (100.0 * binge_eps / len(eps)) if eps else 0, 50,
         "half or more of your episodes were watched four-or-more-in-a-day of the same show",
         "of your episodes came in runs of 4+ a day"),
        ("film-buff", "Film Buff", 100.0 * film / secs, 60,
         "60% or more of your watch time was films",
         "of your watch time was films"),
    ]
    best = None
    for pid, name, val, thr, rule, line in cands:
        if val >= thr and (best is None or val / thr > best[0]):
            best = (val / thr, pid, name, val, thr, rule, line)
    if best:
        _, pid, name, val, thr, rule, line = best
        return {"id": pid, "name": name, "value": round(val), "threshold": thr,
                "rule": rule, "line": f"{round(val)}% {line}"}
    return {"id": "all-rounder", "name": "All-Rounder", "value": None, "threshold": None,
            "rule": "none of the other habits (late nights, early mornings, weekends, binges, films) "
                    "passed its mark",
            "line": "No single habit ran your year"}


def _coverage(rows, year, record_start):
    a, b = _year_span(year)
    first, last = rows[0]["day"], rows[-1]["day"]
    out = {"from": first.isoformat(), "to": last.isoformat(),
           "fromLabel": _date_label(first), "toLabel": _date_label(last),
           "partial": False, "recordStartLabel": None, "inProgress": time.time() < b}
    if record_start and record_start > a + 7 * 86400:
        rs = datetime.datetime.fromtimestamp(record_start).date()
        out["partial"] = True
        out["recordStartLabel"] = _date_label(rs)
    return out


# ── public ────────────────────────────────────────────────────────────────────

def names_for(profile_name, aliases=None):
    """Every name in the play log that is this person: the profile's own, plus any older login
    listed for it in config `request_aliases` {profile name: [other names]}."""
    if not profile_name:
        return []
    out = [str(profile_name)]
    for k, v in (aliases or {}).items():
        if str(k).strip().lower() == str(profile_name).strip().lower():
            out += [str(n) for n in (v or []) if n]
    seen, uniq = set(), []
    for n in out:
        if n.strip().lower() not in seen:
            seen.add(n.strip().lower()); uniq.append(n)
    return uniq


def _cached(key, make):
    now = time.time()
    with _CACHE_LOCK:
        c = _CACHE.get(key)
        if c and now - c[0] < CACHE_TTL:
            return c[1]
    val = make()
    with _CACHE_LOCK:
        _CACHE[key] = (now, val)
        if len(_CACHE) > 300:
            for k in sorted(_CACHE, key=lambda k: _CACHE[k][0])[:100]:
                _CACHE.pop(k, None)
    return val


def _year(year):
    try:
        y = int(year)
    except (TypeError, ValueError):
        y = 0
    return y if 2000 <= y <= 2100 else datetime.datetime.now().year


def build(user_names, year=None, name=None, art=None):
    """One person's Wrapped. `user_names` is every play-log name that is them."""
    year = _year(year)
    low = tuple(sorted({str(n).strip().lower() for n in (user_names or []) if n and str(n).strip()}))
    out = _cached(("p", low, year), lambda: _build(low, year, art))
    return {**out, "name": name or (user_names[0] if user_names else "")}


def _build(names, year, art):
    rows = _rows(year, names) if names else []
    out = {"year": year, "empty": not rows, "enough": False,
           "need": {"plays": MIN_PLAYS, "days": MIN_DAYS}}
    if not rows:
        return out
    totals = _totals(rows)
    out["totals"] = totals
    if totals["plays"] < MIN_PLAYS or totals["days"] < MIN_DAYS:
        return out
    out["enough"] = True
    record_start = _record_start()
    T = _Titles(rows, art)
    out["coverage"] = _coverage(rows, year, record_start)
    films, n_films = _top(T, "movie")
    shows, n_shows = _top(T, "show")
    if n_films >= MIN_LIST:
        out["topFilms"] = films
    if n_shows >= MIN_LIST:
        out["topShows"] = shows
    # the single biggest title of the year by time, for the cover and the summary card
    lead = max(T.by.items(), key=lambda kv: sum(r["seconds"] for r in kv[1]))
    out["lead"] = T.card(lead[0], hours=_hrs(sum(r["seconds"] for r in lead[1])), plays=len(lead[1]))
    for k, v in (("topGenres", _genres(T)), ("binge", _binge(T, rows)), ("streak", _streak(rows)),
                 ("first", _first(T, rows, year, record_start)), ("newFavourite", _new_favourite(T)),
                 ("rewatch", _rewatch(T)), ("persona", _persona(rows, totals))):
        if v:
            out[k] = v
    out.update(_calendar(rows))
    return out


def _display_map(aliases):
    """{play-log name (lower): the profile name it belongs to}."""
    m = {}
    for prof, also in (aliases or {}).items():
        for n in (also or []):
            if n:
                m[str(n).strip().lower()] = str(prof)
    return m


def household(year=None, aliases=None, art=None):
    """The whole house, for the owner: who watched most, and what the most people watched."""
    year = _year(year)
    akey = json.dumps(aliases or {}, sort_keys=True)
    return _cached(("h", year, akey), lambda: _household(year, aliases, art))


def _household(year, aliases, art):
    rows = _rows(year)
    disp = _display_map(aliases)
    who = lambda r: disp.get((r["user"] or "").strip().lower()) or (r["user"] or "").strip() or "Unknown"
    people = defaultdict(lambda: {"secs": 0, "plays": 0, "msecs": 0, "days": set()})
    for r in rows:
        p = people[who(r)]
        p["secs"] += r["seconds"]; p["plays"] += 1; p["days"].add(r["day"])
        p["msecs"] += r["seconds"] if r["measured"] else 0
    total = sum(p["secs"] for p in people.values())
    ranked = sorted(people.items(), key=lambda kv: (-kv[1]["secs"], -kv[1]["plays"]))
    out = {"year": year, "people": [
        {"name": n, "hours": _hrs(p["secs"]), "plays": p["plays"], "days": len(p["days"]),
         "pct": round(100.0 * p["secs"] / total) if total else 0,
         "enough": p["plays"] >= MIN_PLAYS and len(p["days"]) >= MIN_DAYS}
        for n, p in ranked]}
    if len(ranked) < 2 or not rows:
        return out                       # one person is not a household: no cards
    msecs = sum(p["msecs"] for p in people.values())
    out["totals"] = {"hours": _hrs(total), "plays": len(rows), "people": len(ranked),
                     "about": (msecs / total < 0.5) if total else True}
    out["top"] = out["people"][0]
    T = _Titles(rows, art)
    best = None
    for key, rs in T.by.items():
        names = sorted({who(r) for r in rs})
        cand = (len(names), len(rs), sum(r["seconds"] for r in rs))
        if len(names) >= 2 and (best is None or cand > best[0]):
            best = (cand, key, names, rs)
    if best:
        _, key, names, rs = best
        out["mostShared"] = T.card(key, people=len(names), names=names, plays=len(rs),
                                   hours=_hrs(sum(r["seconds"] for r in rs)))
    lead = max(T.by.items(), key=lambda kv: sum(r["seconds"] for r in kv[1]))
    out["lead"] = T.card(lead[0], hours=_hrs(sum(r["seconds"] for r in lead[1])), plays=len(lead[1]),
                         people=len({who(r) for r in lead[1]}))
    return out


def years(user_names):
    """The years this person has a Wrapped for, newest first, and whether one is `ready` to be
    announced right now (see BANNER_MONTHS)."""
    low = tuple(sorted({str(n).strip().lower() for n in (user_names or []) if n and str(n).strip()}))
    return _cached(("y", low, datetime.date.today().isoformat()), lambda: _years(low))


def _years(low):
    out = {"years": [], "ready": None}
    if not low:
        return out
    db = _ro(playlog.DB_PATH)
    try:
        rows = db.execute(
            "SELECT CAST(strftime('%Y', started, 'unixepoch', 'localtime') AS INTEGER) y, "
            "COUNT(*) plays, COUNT(DISTINCT date(started, 'unixepoch', 'localtime')) days "
            f"FROM plays WHERE LOWER(COALESCE(user,'')) IN ({','.join('?' * len(low))}) "
            "GROUP BY y ORDER BY y DESC", list(low)).fetchall()
    finally:
        db.close()
    for r in rows:
        if r["y"]:
            out["years"].append({"year": r["y"], "plays": r["plays"], "days": r["days"],
                                 "enough": r["plays"] >= MIN_PLAYS and r["days"] >= MIN_DAYS})
    today = datetime.date.today()
    if today.month in BANNER_MONTHS:
        want = today.year if today.month == 12 else today.year - 1
        if any(y["year"] == want and y["enough"] for y in out["years"]):
            out["ready"] = want
    return out
