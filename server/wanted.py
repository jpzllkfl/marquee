"""Wanted — what Sonarr and Radarr are still looking for, in one list.

The Studio "Wanted" dashboard reads from here so the owner never has to open Sonarr or
Radarr. app.py hands in its own helpers once (see `configure`); nothing here reads keys,
and nothing here ever prints one.

Where the numbers come from (Sonarr's per-series file counts go stale, so they are never
used): Sonarr /wanted/missing and /wanted/cutoff, Radarr /movie filtered to
monitored-and-no-file, plus Radarr /wanted/cutoff. Each arr's download queue is
cross-checked so a row can say "already downloading".

HARD RULE — no cams. A film that is not out on digital or disc is reported as
"not_out_yet", and the search endpoint refuses it unless the caller passes force. Nothing
here grabs a release itself: it only asks the arr to run its own automatic search, which
goes through the arr's quality profiles (cams are disabled there).

There is no delete here, on purpose. "Stop looking" only sets monitored=false.
"""
import datetime, threading, time
from concurrent.futures import ThreadPoolExecutor

_D = {}                       # helpers handed in by app.py
_LOCK = threading.Lock()      # guards _SNAP
_BUILD = threading.Lock()     # one rebuild at a time
_SNAP = {"t": 0.0, "v": None}
TTL = 60                      # seconds a built snapshot is served for
PAGE = 40
EP_PAGE = 1000                # Sonarr wanted page size


def configure(arrs, key, get, post, put):
    """arrs: [(name, base, 'movie'|'tv', cfgkey)], key(cfgkey)->api key,
    get(url, headers, timeout), post(url, body, headers), put(url, body, headers)."""
    _D.update(arrs=list(arrs), key=key, get=get, post=post, put=put)


def invalidate():
    with _LOCK:
        _SNAP["t"] = 0.0


# ── small helpers ─────────────────────────────────────────────────────────────
def _inst(ckey):
    return "4k" if ckey.endswith("4k") else "main"


def _ckey(kind, instance):
    base = "radarr" if kind == "movie" else "sonarr"
    return base + ("4k" if str(instance or "main").lower() in ("4k", "uhd") else "")


def _arr(ckey):
    """(base url, headers) for one instance, or (None, None) when it isn't set up."""
    for _name, base, _kind, ck in _D.get("arrs", []):
        if ck == ckey:
            try:
                k = _D["key"](ck)
            except Exception:
                k = ""
            return (base, {"X-Api-Key": k}) if k else (None, None)
    return None, None


def _poster(images):
    url = None
    for im in images or []:
        if im.get("coverType") == "poster":
            url = im.get("remoteUrl") or None
            break
    if url and "image.tmdb.org/t/p/original/" in url:      # a thumbnail, not the 2000px original
        url = url.replace("/t/p/original/", "/t/p/w185/")
    return url


def _day(v):
    return (v or "")[:10] or None


def _err(e):
    return (str(e) or type(e).__name__)[:140]


def _ints(v):
    if v is None:
        return []
    if not isinstance(v, (list, tuple)):
        v = [v]
    out = []
    for x in v:
        try:
            out.append(int(x))
        except (TypeError, ValueError):
            pass
    return out


def film_release(m, today=None):
    """When a film is really out to own. Returns (out: bool, info: dict).

    Out means a digital or disc date has passed. With no home date at all we take Radarr's
    own 'released' status (it uses a long wait after cinemas). In cinemas or merely
    announced is never out — that is where cams come from."""
    today = today or datetime.date.today().isoformat()
    cin, dig, phy = _day(m.get("inCinemas")), _day(m.get("digitalRelease")), _day(m.get("physicalRelease"))
    home = sorted(d for d in (dig, phy) if d)
    first = home[0] if home else None
    if first:
        out = first <= today
    else:
        out = (m.get("status") == "released")
    if out:
        label = f"Out since {first}" if first else "Out"
    elif first:
        label = f"Not out yet — {first}"
    elif cin and cin <= today:
        label = "Not out yet — in cinemas, no home date"
    elif cin:
        label = f"Not out yet — in cinemas {cin}"
    else:
        label = "Not out yet — no date"
    return out, {"inCinemas": cin, "digital": dig, "physical": phy, "date": first, "label": label}


def _paged(base, hdr, path, extra=""):
    """Every record of one of the arr's paged lists."""
    get, out, page = _D["get"], [], 1
    while page <= 30:
        r = get(f"{base}{path}?page={page}&pageSize={EP_PAGE}&monitored=true{extra}", hdr, 45) or {}
        recs = r.get("records") or []
        out.extend(recs)
        if not recs or len(out) >= int(r.get("totalRecords") or 0):
            break
        page += 1
    return out


def _queue(base, hdr):
    r = _D["get"](f"{base}/api/v3/queue?page=1&pageSize=1000&includeUnknownSeriesItems=true"
                  "&includeUnknownMovieItems=true", hdr, 15) or {}
    return r.get("records") or []


# ── one instance at a time ────────────────────────────────────────────────────
def _films(name, base, hdr, ckey):
    get = _D["get"]
    today = datetime.date.today().isoformat()
    movies = get(f"{base}/api/v3/movie", hdr, 45) or []
    queued = {r.get("movieId") for r in _queue(base, hdr) if r.get("movieId")}
    try:
        cut = _paged(base, hdr, "/api/v3/wanted/cutoff")
    except Exception:
        cut = []
    upgrade_ids = {m.get("id") for m in cut}
    rows = []
    for m in movies:
        if not m.get("monitored"):
            continue
        has = bool(m.get("hasFile"))
        if has and m.get("id") not in upgrade_ids:
            continue
        out, rel = film_release(m, today)
        status = "upgrade_wanted" if has else ("missing" if out else "not_out_yet")
        rows.append({
            "key": f"movie:{ckey}:{m.get('id')}", "kind": "movie", "id": m.get("id"),
            "instance": _inst(ckey), "instanceName": name,
            "title": m.get("title") or "—", "year": m.get("year") or None,
            "tmdb": m.get("tmdbId") or None, "poster": _poster(m.get("images")),
            "status": status, "release": rel, "added": _day(m.get("added")),
            "lastSearch": _day(m.get("lastSearchTime")),
            "inQueue": m.get("id") in queued,
            "sortDate": (rel["date"] or _day(m.get("added")) or "") if out else "",
        })
    return rows


def _ep_label(e):
    return f"S{int(e.get('seasonNumber') or 0):02d}E{int(e.get('episodeNumber') or 0):02d}"


def _series_rows(name, base, hdr, ckey):
    get = _D["get"]
    series = {s.get("id"): s for s in (get(f"{base}/api/v3/series", hdr, 45) or [])}
    qeps = {r.get("episodeId") for r in _queue(base, hdr) if r.get("episodeId")}
    rows = []
    for status, path in (("missing", "/api/v3/wanted/missing"), ("upgrade_wanted", "/api/v3/wanted/cutoff")):
        try:
            eps = _paged(base, hdr, path)
        except Exception:
            if status == "missing":
                raise
            eps = []
        groups = {}
        for e in eps:
            groups.setdefault(e.get("seriesId"), []).append(e)
        for sid, lst in groups.items():
            s = series.get(sid) or {}
            lst.sort(key=lambda e: (e.get("seasonNumber") or 0, e.get("episodeNumber") or 0))
            dates = sorted(d for d in (_day(e.get("airDateUtc") or e.get("airDate")) for e in lst) if d)
            episodes = [{"id": e.get("id"), "season": e.get("seasonNumber"), "episode": e.get("episodeNumber"),
                         "label": _ep_label(e), "title": e.get("title") or "",
                         "airDate": _day(e.get("airDate") or e.get("airDateUtc")),
                         "inQueue": e.get("id") in qeps} for e in lst]
            rows.append({
                "key": f"tv:{ckey}:{sid}:{status}", "kind": "tv", "id": sid,
                "instance": _inst(ckey), "instanceName": name,
                "title": s.get("title") or "Unknown series", "year": s.get("year") or None,
                "tmdb": s.get("tmdbId") or None, "poster": _poster(s.get("images")),
                "status": status, "count": len(lst),
                "next": [x["label"] for x in episodes[:4]],
                "oldestAir": dates[0] if dates else None, "newestAir": dates[-1] if dates else None,
                "added": _day(s.get("added")),
                "inQueue": sum(1 for x in episodes if x["inQueue"]),
                "episodes": episodes,
                "sortDate": dates[-1] if dates else "",
            })
    return rows


def _one(arr):
    name, base, kind, ckey = arr
    b, hdr = _arr(ckey)
    if not b:
        return {"name": name, "instance": _inst(ckey), "kind": kind, "up": False, "error": "not set up"}, []
    try:
        rows = _films(name, b, hdr, ckey) if kind == "movie" else _series_rows(name, b, hdr, ckey)
        return {"name": name, "instance": _inst(ckey), "kind": kind, "up": True}, rows
    except Exception as e:
        return {"name": name, "instance": _inst(ckey), "kind": kind, "up": False, "error": _err(e)}, []


def _totals(rows):
    t = {"filmsMissing": 0, "filmsNotOut": 0, "filmUpgrades": 0, "episodesMissing": 0,
         "showsMissing": 0, "episodeUpgrades": 0, "inQueue": 0}
    for r in rows:
        if r["kind"] == "movie":
            t[{"missing": "filmsMissing", "not_out_yet": "filmsNotOut", "upgrade_wanted": "filmUpgrades"}[r["status"]]] += 1
            t["inQueue"] += 1 if r["inQueue"] else 0
        else:
            if r["status"] == "missing":
                t["episodesMissing"] += r["count"]; t["showsMissing"] += 1
            else:
                t["episodeUpgrades"] += r["count"]
            t["inQueue"] += r["inQueue"]
    t["upgrades"] = t["filmUpgrades"] + t["episodeUpgrades"]
    return t


def snapshot(force=False):
    """Everything wanted across all four instances. Built at most once a minute."""
    with _LOCK:
        if not force and _SNAP["v"] is not None and time.time() - _SNAP["t"] < TTL:
            return _SNAP["v"]
    with _BUILD:
        with _LOCK:                                           # someone else just built it
            if not force and _SNAP["v"] is not None and time.time() - _SNAP["t"] < TTL:
                return _SNAP["v"]
        arrs = _D.get("arrs", [])
        with ThreadPoolExecutor(max_workers=max(1, len(arrs))) as ex:
            res = list(ex.map(_one, arrs))
        rows = [r for _i, rs in res for r in rs]
        v = {"rows": rows, "instances": [i for i, _rs in res], "totals": _totals(rows), "built": int(time.time())}
        with _LOCK:
            _SNAP.update(t=time.time(), v=v)
        return v


_SORTS = {
    "recent": lambda r: (0 if r["status"] == "not_out_yet" else 1, r.get("sortDate") or ""),
    "oldest": None,   # handled below (ascending, undated last)
    "title": None,
    "added": lambda r: r.get("added") or "",
    "most": lambda r: (r.get("count") or 1, r.get("sortDate") or ""),
}


def _title_key(r):
    t = (r.get("title") or "").lower()
    for art in ("the ", "a ", "an "):
        if t.startswith(art):
            t = t[len(art):]
            break
    return t


def listing(kind="all", page=1, q="", status="all", sort="recent", size=PAGE, fresh=False):
    snap = snapshot(force=bool(fresh))
    kind = {"movies": "movie", "film": "movie", "films": "movie", "series": "tv", "show": "tv"}.get(kind, kind)
    rows = snap["rows"]
    if kind in ("movie", "tv"):
        rows = [r for r in rows if r["kind"] == kind]
    if status in ("missing", "not_out_yet", "upgrade_wanted"):
        rows = [r for r in rows if r["status"] == status]
    elif status == "in_queue":
        rows = [r for r in rows if r["inQueue"]]
    needle = (q or "").strip().lower()
    if needle:
        rows = [r for r in rows if needle in (r.get("title") or "").lower()]
    if sort == "title":
        rows = sorted(rows, key=_title_key)
    elif sort == "oldest":
        rows = sorted(rows, key=lambda r: (0 if (r.get("oldestAir") or r.get("sortDate")) else 1,
                                           r.get("oldestAir") or r.get("sortDate") or ""))
    else:
        rows = sorted(rows, key=_title_key)
        rows = sorted(rows, key=_SORTS.get(sort) or _SORTS["recent"], reverse=True)
    try:
        size = max(5, min(int(size or PAGE), 200))
        page = max(1, int(page or 1))
    except (TypeError, ValueError):
        size, page = PAGE, 1
    total = len(rows)
    pages = max(1, -(-total // size))
    page = min(page, pages)
    return {"ok": True, "items": rows[(page - 1) * size: page * size], "page": page, "pages": pages,
            "total": total, "size": size, "totals": snap["totals"], "instances": snap["instances"],
            "built": snap["built"]}


# ── actions ───────────────────────────────────────────────────────────────────
def _command(base, hdr, body):
    return _D["post"](f"{base}/api/v3/command", body, hdr)


def search(kind, ids=None, instance="main", force=False):
    """Ask the arr to run ITS OWN automatic search for exactly these ids.
    kind: movie (film ids) · episode (episode ids) · series (one series id, whole show) ·
    all_missing (every missing episode + every film that is out; never a not-out-yet film)."""
    kind = {"film": "movie", "tv": "series", "show": "series"}.get(kind, kind)
    if kind == "all_missing":
        return _search_all()
    ids = _ints(ids)
    if kind not in ("movie", "episode", "series") or not ids:
        return {"ok": False, "error": "Nothing to search for."}
    base, hdr = _arr(_ckey("movie" if kind == "movie" else "tv", instance))
    if not base:
        return {"ok": False, "error": "That Sonarr/Radarr isn't set up."}
    try:
        if kind == "movie":
            skipped = []
            if not force:
                today = datetime.date.today().isoformat()
                ok_ids = []
                for mid in ids:
                    m = _D["get"](f"{base}/api/v3/movie/{mid}", hdr, 15) or {}
                    out, rel = film_release(m, today)
                    if out:
                        ok_ids.append(mid)
                    else:
                        skipped.append({"id": mid, "title": m.get("title"), "why": rel["label"]})
                if not ok_ids:
                    why = skipped[0]["why"] if skipped else "Not out yet"
                    return {"ok": False, "notOut": True, "skipped": skipped,
                            "error": f"{why}. Searching now could only find a cinema recording."}
                ids = ok_ids
            _command(base, hdr, {"name": "MoviesSearch", "movieIds": ids})
            invalidate()
            return {"ok": True, "started": len(ids), "skipped": skipped}
        if kind == "episode":
            for i in range(0, len(ids), 200):
                _command(base, hdr, {"name": "EpisodeSearch", "episodeIds": ids[i:i + 200]})
            invalidate()
            return {"ok": True, "started": len(ids)}
        for sid in ids:
            _command(base, hdr, {"name": "SeriesSearch", "seriesId": sid})
        invalidate()
        return {"ok": True, "started": len(ids)}
    except Exception as e:
        return {"ok": False, "error": _err(e)}


def _search_all():
    snap = snapshot()
    films, shows, episodes, skipped, errors = 0, 0, 0, 0, []
    by_inst = {}
    for r in snap["rows"]:
        if r["kind"] == "movie":
            if r["status"] == "not_out_yet":
                skipped += 1
            elif r["status"] == "missing" and not r["inQueue"]:
                by_inst.setdefault(("movie", r["instance"]), []).append(r["id"])
        elif r["status"] == "missing":
            by_inst.setdefault(("tv", r["instance"]), []).append(r)
    for (kind, inst), lst in by_inst.items():
        base, hdr = _arr(_ckey(kind, inst))
        if not base:
            continue
        try:
            if kind == "movie":
                _command(base, hdr, {"name": "MoviesSearch", "movieIds": lst})
                films += len(lst)
            else:
                # Sonarr's own "search all missing": monitored, aired, no file.
                _command(base, hdr, {"name": "MissingEpisodeSearch", "monitored": True})
                shows += len(lst); episodes += sum(r["count"] for r in lst)
        except Exception as e:
            errors.append(_err(e))
    invalidate()
    if errors and not (films or episodes):
        return {"ok": False, "error": errors[0]}
    return {"ok": True, "films": films, "shows": shows, "episodes": episodes,
            "skippedNotOut": skipped, "errors": errors}


def unmonitor(kind, ids=None, instance="main"):
    """Stop looking. Sets monitored=false on the arr; no file and no entry is deleted."""
    kind = {"film": "movie", "tv": "series", "show": "series"}.get(kind, kind)
    ids = _ints(ids)
    if kind not in ("movie", "episode", "series") or not ids:
        return {"ok": False, "error": "Nothing chosen."}
    base, hdr = _arr(_ckey("movie" if kind == "movie" else "tv", instance))
    if not base:
        return {"ok": False, "error": "That Sonarr/Radarr isn't set up."}
    try:
        if kind == "movie":
            _D["put"](f"{base}/api/v3/movie/editor", {"movieIds": ids, "monitored": False}, hdr)
        elif kind == "episode":
            _D["put"](f"{base}/api/v3/episode/monitor", {"episodeIds": ids, "monitored": False}, hdr)
        else:
            _D["put"](f"{base}/api/v3/series/editor", {"seriesIds": ids, "monitored": False}, hdr)
        invalidate()
        return {"ok": True, "stopped": len(ids)}
    except Exception as e:
        return {"ok": False, "error": _err(e)}
