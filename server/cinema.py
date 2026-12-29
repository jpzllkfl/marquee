"""Cinema mode: the short pre-roll before a film.

When someone starts a film with Cinema mode on, the lights dim and one or two trailers play
for things that are coming to this library, then a "Feature presentation" card, then the film.
This module decides WHICH trailers. The order of preference:

  1. "On its way"          a title somebody asked for that has not landed yet (the request book)
  2. "Coming soon"         a film on the Radarr calendar in the next three months
  3. "New in your library" a title added in the last 14 days that this profile has not watched

inside each of those, the ones that share a genre with the film come first.

Rules that are never bent:
  * a trailer must suit the person watching: never above their profile's maturity limit, and
    a profile with a limit only ever gets trailers whose rating is KNOWN;
  * before a kids' or family film, and for a kids profile, only family trailers rated PG or
    milder;
  * a trailer is never rated above the film it plays before (PG is the floor of that rule);
  * never the film itself, and not a trailer this profile saw in a pre-roll in the last week;
  * nobody waits for a download: only trailers already on this server's disk are offered. The
    ones that are not are fetched in the background, for next time.

It talks to the rest of the server only through the app module handed to bind() (the trailer
fetcher, TMDB, the catalog, the request book, the calendar, the profile rules), so the choosing
can be run on its own against real data. It writes one small file, cinema.json, in the data
folder: who saw which trailer when, and what it has learned about titles (rating, genres).
"""
import os
import json
import time
import secrets
import datetime
import threading

_A = None                       # the app module (bind)
_STATE_FILE = None
_state = None                   # {"seen": {profile: {cid: ts}}, "meta": {cid: {...}}, "used": ts}
_state_lock = threading.RLock()

SEEN_DAYS = 7
NEW_DAYS = 14
CALENDAR_DAYS = 90
_POOL_TTL = 15 * 60             # the list of what is coming is gathered this often at most
_PLAN_TTL = 20 * 60             # one film's ranked list, for one profile
_META_TTL = 7 * 86400           # a title's rating and genres
_META_TTL_UNRATED = 86400       # ...looked up again sooner while it has no rating yet
_USED_WINDOW = 30 * 86400       # title pages only prepare a pre-roll if cinema mode is in use
_FETCH_AHEAD = 4                # trailers fetched in the background per film prepared
_MAX_REQUESTS = 40
_MAX_NEW = 40

_pool = {"t": 0.0, "v": None}
_pool_lock = threading.Lock()
_plans = {}                     # (rk, profile id) -> {"t", "done": Event, "cands": [...], "why": str}
_plans_lock = threading.Lock()
_tokens = {}                    # seen_key -> {"t", "pid", "cids": [...]}
_build_slots = threading.Semaphore(2)

_FAMILY_WORDS = {"family", "kids", "children", "children's"}
_GENRE_ALIAS = {"sci-fi": "science fiction", "scifi": "science fiction", "sci fi": "science fiction",
                "kids": "family", "children": "family", "children's": "family",
                "war & politics": "war", "suspense": "thriller"}
LABEL_REQUEST, LABEL_SOON, LABEL_NEW = "On its way", "Coming soon", "New in your library"


def bind(app, state_file=None):
    """Hand over the app module. state_file is only given by tests."""
    global _A, _STATE_FILE, _state
    _A = app
    _STATE_FILE = state_file or os.path.join(app.config.DATA_DIR, "cinema.json")
    _state = None


# ── the small file ───────────────────────────────────────────────────────────
def _load():
    global _state
    with _state_lock:
        if _state is None:
            try:
                with open(_STATE_FILE, encoding="utf-8") as f:
                    _state = json.load(f)
            except Exception:
                _state = {}
            for k in ("seen", "meta"):
                if not isinstance(_state.get(k), dict):
                    _state[k] = {}
        return _state


def _save():
    with _state_lock:
        st = _load()
        cut = time.time() - SEEN_DAYS * 86400
        for pid in list(st["seen"]):
            st["seen"][pid] = {c: t for c, t in st["seen"][pid].items() if t >= cut}
            if not st["seen"][pid]:
                del st["seen"][pid]
        if len(st["meta"]) > 1500:                       # keep the newest
            keep = sorted(st["meta"].items(), key=lambda kv: -(kv[1].get("t") or 0))[:1000]
            st["meta"] = dict(keep)
        try:
            tmp = _STATE_FILE + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(st, f)
            os.replace(tmp, _STATE_FILE)
        except Exception:
            pass


def _pid(prof):
    return str((prof or {}).get("id") or "owner")


# ── genres and ratings ───────────────────────────────────────────────────────
def norm_genres(genres):
    out = set()
    for g in genres or []:
        for part in str(g).lower().replace(" and ", "&").split("&"):
            part = part.strip()
            if part:
                out.add(_GENRE_ALIAS.get(part, part))
    return out


def _rank(cert):
    return _A._rating_rank(cert) if cert else None


def _meta(kind, tmdb):
    """What TMDB knows that the choosing needs: US rating, genres, title, date. Kept on disk."""
    cid = f"{kind}:{tmdb}"
    st = _load()
    with _state_lock:
        m = st["meta"].get(cid)
    if m and time.time() - (m.get("t") or 0) < (_META_TTL if m.get("cert") else _META_TTL_UNRATED):
        return m
    typ = "tv" if kind == "show" else "movie"
    try:
        d = _A._tmdb_get(f"{typ}/{int(tmdb)}?append_to_response="
                         + ("content_ratings" if typ == "tv" else "release_dates")) or {}
    except Exception:
        return m or {}
    cert = ""
    if typ == "tv":
        us = next((r for r in (d.get("content_ratings") or {}).get("results", [])
                   if r.get("iso_3166_1") == "US"), None)
        cert = (us or {}).get("rating") or ""
    else:
        us = next((r for r in (d.get("release_dates") or {}).get("results", [])
                   if r.get("iso_3166_1") == "US"), None)
        for e in (us or {}).get("release_dates", []):
            if e.get("certification"):
                cert = e["certification"]
                break
    date = (d.get("release_date") or d.get("first_air_date") or "")[:10]
    m = {"t": time.time(), "cert": cert.strip().upper(),
         "genres": [g.get("name") for g in d.get("genres") or [] if g.get("name")],
         "title": d.get("title") or d.get("name") or "",
         "year": int(date[:4]) if date[:4].isdigit() else None,
         "date": date, "adult": bool(d.get("adult"))}
    with _state_lock:
        st["meta"][cid] = m
    return m


def _row_genres(row):
    ex = row.get("extra")
    if isinstance(ex, str):
        try:
            ex = json.loads(ex or "{}")
        except Exception:
            ex = {}
    return [str(g) for g in (ex or {}).get("genres") or []]


def feature_info(rk):
    """The film about to play, as the rules see it. None when it is not a film."""
    try:
        row = _A.catalog.get(str(rk))
    except Exception:
        row = None
    if not row or (row.get("kind") or "") != "movie":
        return None
    genres = _row_genres(row)
    cert = row.get("content_rating") or ""
    tmdb = str(row.get("tmdb") or "")
    if tmdb.isdigit() and (not genres or _rank(cert) is None):
        m = _meta("movie", tmdb)
        genres = genres or m.get("genres") or []
        if _rank(cert) is None:
            cert = m.get("cert") or ""
    try:
        lib = _A._section_kind_map().get(str(row.get("section")))
    except Exception:
        lib = None
    g = norm_genres(genres)
    family = lib in set(_A._KID_KINDS) or bool(g & {"family"})
    return {"rk": str(rk), "tmdb": tmdb, "title": row.get("title") or "", "cert": cert,
            "rank": _rank(cert), "genres": g, "lib": lib, "family": family}


def limits(feature, scope):
    """(the highest rating a trailer may carry | None for no limit, family trailers only?,
    must the rating be known?) for this film and this profile's scope."""
    kinds, ceil, kid = scope
    kid_libs_only = kinds is not None and set(kinds) <= set(_A._KID_KINDS)
    family = bool(kid or kid_libs_only or feature.get("family"))
    cap = ceil
    fr = feature.get("rank")
    if fr is not None:
        fcap = max(fr, 2)                                # PG trailers may run before any film
        cap = fcap if cap is None else min(cap, fcap)
    if family:
        cap = 2 if cap is None else min(cap, 2)
    known = family or ceil is not None
    return cap, family, known


def allowed(cand, cap, family, known, blocked=()):
    """May this trailer play? cand: {"cert", "genres" (normalized set), "adult", "lib"}."""
    if cand.get("adult"):
        return False
    r = _rank(cand.get("cert"))
    if r is None:
        if known or (cap is not None and cap < 4):
            return False
    elif cap is not None and r > cap:
        return False
    g = cand.get("genres") or set()
    if family and not (g & {"family"} or cand.get("lib") in set(_A._KID_KINDS)):
        return False
    if blocked and set(blocked) & g:
        return False
    return True


# ── what is coming ───────────────────────────────────────────────────────────
def _gather():
    """Everything that could be advertised, whoever is watching: requests on their way, films
    on the calendar, and what was added lately. Slow the first time (TMDB, Radarr), so it only
    ever runs in the background."""
    with _pool_lock:
        if _pool["v"] is not None and time.time() - _pool["t"] < _POOL_TTL:
            return _pool["v"]
    owned = {}
    try:
        owned = _A._tmdb_rk_map()
    except Exception:
        pass
    today = datetime.date.today()
    cands, by_cid = [], {}

    def add(c):
        if c["cid"] in by_cid:
            return by_cid[c["cid"]]
        by_cid[c["cid"]] = c
        cands.append(c)
        return c

    # 1. asked for, not here yet
    try:
        reqs = sorted(_A.reqstore.open_requests(), key=lambda r: -(r.get("created") or 0))
    except Exception:
        reqs = []
    for r in reqs[:_MAX_REQUESTS]:
        tmdb, kind = r.get("tmdb"), ("show" if r.get("kind") == "tv" else "movie")
        if not tmdb or owned.get(("tv" if kind == "show" else "movie", str(tmdb))):
            continue                                     # already on the shelf
        add({"cid": f"{kind}:{tmdb}", "tier": 0, "tmdb": int(tmdb), "kind": kind,
             "title": r.get("title") or "", "year": r.get("year"), "label": LABEL_REQUEST,
             "date": None, "order": -(r.get("created") or 0),
             "approved": r.get("status") == "approved"})
    # 2. films on the calendar
    try:
        cal = _A.studio_calendar(today.isoformat(),
                                 (today + datetime.timedelta(days=CALENDAR_DAYS)).isoformat())["items"]
    except Exception:
        cal = []
    for it in cal:
        if it.get("kind") != "movie" or not it.get("tmdb"):
            continue
        cid = f"movie:{it['tmdb']}"
        if cid in by_cid:                                # a request: now it has a date
            if not by_cid[cid].get("date"):
                by_cid[cid]["date"] = it.get("date")
            continue
        if it.get("rk") or not it.get("monitored"):
            continue
        add({"cid": cid, "tier": 1, "tmdb": int(it["tmdb"]), "kind": "movie",
             "title": it.get("title") or "", "year": None, "label": LABEL_SOON,
             "date": it.get("date"), "order": it.get("date") or "9"})
    # 3. new on the shelf
    cut = time.time() - NEW_DAYS * 86400
    try:
        rows = [r for r in _A.catalog.all_items() if (r.get("added_at") or 0) >= cut]
    except Exception:
        rows = []
    try:
        sec_kind = _A._section_kind_map()
    except Exception:
        sec_kind = {}
    for r in sorted(rows, key=lambda r: -(r.get("added_at") or 0))[:_MAX_NEW]:
        tmdb = str(r.get("tmdb") or "")
        if not tmdb.isdigit():
            continue
        kind = "show" if r.get("kind") == "show" else "movie"
        add({"cid": f"{kind}:{tmdb}", "tier": 2, "tmdb": int(tmdb), "kind": kind,
             "title": r.get("title") or "", "year": r.get("year"), "label": LABEL_NEW,
             "date": None, "order": -(r.get("added_at") or 0), "rk": str(r["rk"]),
             "lib": sec_kind.get(str(r.get("section"))),
             "cert": r.get("content_rating") or "", "genres": _row_genres(r)})
    # rating, genres and the trailer for each
    for c in cands:
        need = c["tier"] != 2 or not c.get("genres") or _rank(c.get("cert")) is None
        m = _meta(c["kind"], c["tmdb"]) if need else {}
        if _rank(c.get("cert")) is None:
            c["cert"] = m.get("cert") or ""
        c["genres"] = norm_genres(c.get("genres") or m.get("genres"))
        c["adult"] = bool(m.get("adult"))
        c["title"] = c["title"] or m.get("title") or ""
        c["year"] = c.get("year") or m.get("year")
        if c["tier"] != 2 and not c.get("date"):
            d = m.get("date") or ""
            if d > today.isoformat():
                c["date"] = d                            # not released anywhere yet
        try:
            c["trailer"] = _A._title_trailer(c["tmdb"], "tv" if c["kind"] == "show" else "movie")
        except Exception:
            c["trailer"] = None
    out = [c for c in cands if c.get("trailer")]
    _save()
    with _pool_lock:
        _pool.update(t=time.time(), v=out)
    return out


def _unwatched_fn(prof):
    """rk -> has this profile not finished it? Plex's record, and the profile's own."""
    try:
        wm = _A._plex_watched_map()
    except Exception:
        wm = {}
    try:
        mine = _A._WATCH.get((prof or {}).get("id") or "", {})
    except Exception:
        mine = {}
    return lambda rk: _A._is_unwatched({"id": rk}, wm, mine)


def rank(feature, prof, pool=None):
    """Every trailer that may play before this film for this profile, best first, with the
    reason each was kept. Pure choosing: nothing is fetched and nothing is marked as seen."""
    scope = _A.profile_scope(prof) if prof else (None, None, False)
    kinds = scope[0]
    cap, family, known = limits(feature, scope)
    blocked = norm_genres((prof or {}).get("blockGenres"))
    unwatched = None
    out = []
    for c in (pool if pool is not None else _gather()):
        if (feature.get("tmdb") and c["kind"] == "movie" and str(c["tmdb"]) == feature["tmdb"]) \
                or c.get("rk") == feature["rk"]:
            continue                                     # never the film itself
        if not allowed(c, cap, family, known, blocked):
            continue
        if c["tier"] == 2:
            if kinds is not None and c.get("lib") not in kinds:
                continue                                 # a library this profile cannot open
            if unwatched is None:
                unwatched = _unwatched_fn(prof)
            if not unwatched(c["rk"]):
                continue
        share = len(feature["genres"] & c["genres"])
        d = dict(c)
        d["share"] = share
        d["why"] = (f"{c['label']}; rated {c.get('cert') or 'unknown'}; "
                    f"{share} genre{'s' if share != 1 else ''} in common")
        out.append(d)
    out.sort(key=lambda c: (c["tier"], -c["share"], 0 if c.get("approved", True) else 1, c["order"]))
    return out


# ── preparing and serving ────────────────────────────────────────────────────
def _trailer_ready(key):
    """The link to play a trailer that is already on disk, or None. Starts nothing."""
    try:
        s = _A.trailer_status(key, start=False)
    except Exception:
        return None
    return s.get("url") if s.get("state") == "ready" else None


def _build(key, rk, prof, plan):
    with _build_slots:
        try:
            feature = feature_info(rk)
            if not feature:
                plan["why"] = "not a film"
            else:
                plan["cands"] = rank(feature, prof)
                seen = _seen(prof)
                n = 0
                for c in plan["cands"]:                  # fetch the first few for next time
                    if n >= _FETCH_AHEAD:
                        break
                    if c["cid"] in seen:
                        continue
                    n += 1
                    if not _trailer_ready(c["trailer"]):
                        try:
                            _A.trailer_status(c["trailer"], start=True)
                        except Exception:
                            pass
        except Exception as ex:
            plan["why"] = str(ex)[:200]
        finally:
            plan["t"] = time.time()
            plan["done"].set()


def _plan(rk, prof, start=True):
    key = (str(rk), _pid(prof))
    now = time.time()
    with _plans_lock:
        for k in [k for k, p in _plans.items() if p["done"].is_set() and now - p["t"] > _PLAN_TTL]:
            del _plans[k]
        p = _plans.get(key)
        if p or not start:
            return p
        p = _plans[key] = {"t": now, "done": threading.Event(), "cands": [], "why": ""}
    threading.Thread(target=_build, args=(key, str(rk), prof, p), daemon=True).start()
    return p


def _seen(prof):
    cut = time.time() - SEEN_DAYS * 86400
    with _state_lock:
        return {c for c, t in _load()["seen"].get(_pid(prof), {}).items() if t >= cut}


def prepare(rk, prof):
    """A title's page was opened. If cinema mode is in use on this server, work out this film's
    pre-roll now and fetch its trailers, so pressing Play does not wait. Returns at once."""
    try:
        if time.time() - (_load().get("used") or 0) > _USED_WINDOW:
            return
        row = _A.catalog.get(str(rk))
        if row and (row.get("kind") or "") == "movie":
            _plan(rk, prof)
    except Exception:
        pass


def preroll(rk, prof, n=2, wait=1.5):
    """The pre-roll for this film and profile: at most n trailers that are ready to play right
    now. Never waits longer than `wait` seconds; with nothing ready it answers with none."""
    n = max(0, min(2, int(n or 0)))
    st = _load()
    with _state_lock:
        fresh = time.time() - (st.get("used") or 0) > 86400
        if fresh:
            st["used"] = time.time()
    if fresh:
        _save()
    if n == 0:
        return {"items": [], "seen_key": ""}
    p = _plan(rk, prof)
    if not p["done"].wait(max(0.0, wait)):
        return {"items": [], "seen_key": ""}
    seen = _seen(prof)
    items, cids, kicked = [], [], 0
    for c in p["cands"]:
        if c["cid"] in seen:
            continue
        url = _trailer_ready(c["trailer"])
        if not url:
            if kicked < 2:                               # not here yet: have it for next time
                kicked += 1
                try:
                    _A.trailer_status(c["trailer"], start=True)
                except Exception:
                    pass
            continue
        it = {"tmdb": c["tmdb"], "kind": c["kind"], "title": c["title"], "year": c.get("year"),
              "label": c["label"], "trailer": c["trailer"], "url": url}
        if c.get("date"):
            it["date"] = c["date"]
        if c.get("rk"):
            it["rk"] = c["rk"]
        items.append(it)
        cids.append(c["cid"])
        if len(items) >= n:
            break
    key = ""
    if items:
        key = secrets.token_urlsafe(9)
        now = time.time()
        with _plans_lock:
            for k in [k for k, v in _tokens.items() if now - v["t"] > 6 * 3600]:
                del _tokens[k]
            _tokens[key] = {"t": now, "pid": _pid(prof), "cids": cids}
    return {"items": items, "seen_key": key}


def mark_seen(seen_key, index, prof):
    """The player began showing trailer number `index` of a pre-roll it was given."""
    with _plans_lock:
        tok = _tokens.get(str(seen_key or ""))
    try:
        i = int(index)
    except Exception:
        i = -1
    if not tok or tok["pid"] != _pid(prof) or not (0 <= i < len(tok["cids"])):
        return {"ok": False}
    with _state_lock:
        _load()["seen"].setdefault(tok["pid"], {})[tok["cids"][i]] = time.time()
    _save()
    return {"ok": True}
