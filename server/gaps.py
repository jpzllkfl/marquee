"""The big titles this library does not have.

Six lists of the most-rated films and series on TMDB (Movies, TV Shows, Kids Movies, Kids TV,
Documentaries, Anime), each checked against what is on the shelf. The lists themselves change
slowly, so they are fetched once a day and kept on disk; what is owned and what has been asked
for is worked out fresh on every call, so a request shows up at once.
"""
import json
import os
import re
import threading
import time
import unicodedata
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

_HERE = os.path.dirname(os.path.abspath(__file__))
_FILE = os.path.join(os.environ.get("MEGAPLEX_DATA") or _HERE, "gaps_lists.json")
_TTL = 24 * 3600
_lock = threading.Lock()
_mem = {"t": 0, "v": None}

_V = "vote_count.desc"
_NOTV = "16,99,10762,10763,10764,10767,10766"      # not: animation, docs, kids, news, reality, talk, soap


def _norm(s):
    s = unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode().lower()
    s = re.sub(r"^(the|a|an) ", "", s)
    return re.sub(r"[^a-z0-9]+", "", s)


def _get(key, path, **p):
    p.update({"api_key": key, "include_adult": "false", "language": "en-US"})
    url = "https://api.themoviedb.org/3/" + path + "?" + urllib.parse.urlencode(p)
    for _ in range(3):
        try:
            return json.loads(urllib.request.urlopen(url, timeout=15).read())
        except Exception:
            time.sleep(1)
    return {"results": []}


def _disc(key, kind, pages, **p):
    with ThreadPoolExecutor(max_workers=8) as ex:
        got = list(ex.map(lambda pg: _get(key, "discover/" + kind, page=pg, **p).get("results", []),
                          range(1, pages + 1)))
    out, seen = [], set()
    for page in got:
        for x in page:
            if x["id"] not in seen and x.get("poster_path"):
                seen.add(x["id"])
                out.append(x)
    return out


def _merge(*lists):
    out, seen = [], set()
    for x in sorted([y for l in lists for y in l], key=lambda x: -(x.get("vote_count") or 0)):
        if x["id"] not in seen:
            seen.add(x["id"])
            out.append(x)
    return out


def _pack(kind, xs, n):
    return [{"tmdb": x["id"], "type": kind, "title": x.get("title") or x.get("name"),
             "orig": x.get("original_title") or x.get("original_name") or "",
             "year": (x.get("release_date") or x.get("first_air_date") or "")[:4],
             "poster": "https://image.tmdb.org/t/p/w342" + x["poster_path"],
             "rating": round(x.get("vote_average") or 0, 1), "votes": x.get("vote_count") or 0}
            for x in xs[:n]]


def _fetch(key):
    d = lambda kind, pages, **p: _disc(key, kind, pages, sort_by=_V, **p)
    cats = []
    cats.append(("Movies", _pack("movie", d("movie", 30, without_genres="16,99,10751",
                                            **{"vote_average.gte": 6}), 450)))
    tv = _merge(d("tv", 14, without_genres=_NOTV, with_original_language="en", **{"vote_average.gte": 7}),
                d("tv", 1, without_genres=_NOTV, without_original_language="en", **{"vote_average.gte": 7.8}))
    cats.append(("TV Shows", _pack("tv", tv, 250)))
    cats.append(("Kids Movies", _pack("movie", d("movie", 12, with_genres="10751", **{
        "vote_average.gte": 6, "certification_country": "US", "certification.lte": "PG"}), 180)))
    kt = _merge(d("tv", 7, with_genres="10762", with_original_language="en"),
                d("tv", 4, with_genres="16,10751", with_original_language="en"))
    cats.append(("Kids TV", _pack("tv", kt, 130)))
    docs = _pack("movie", d("movie", 5, with_genres="99", without_genres="35", **{"vote_average.gte": 6.8}), 70) \
        + _pack("tv", d("tv", 4, with_genres="99", without_genres="10764,10767", **{"vote_average.gte": 7.5}), 50)
    cats.append(("Documentaries", docs))
    anime = _pack("tv", d("tv", 6, with_genres="16", with_origin_country="JP", with_original_language="ja"), 90) \
        + _pack("movie", d("movie", 4, with_genres="16", with_original_language="ja"), 50)
    cats.append(("Anime", anime))
    return [{"name": n, "items": xs} for n, xs in cats]


def _lists(key):
    """The six lists, at most a day old. A failed refresh keeps serving the old ones."""
    with _lock:
        if _mem["v"] and time.time() - _mem["t"] < _TTL:
            return _mem["v"]
        if not _mem["v"]:
            try:
                saved = json.load(open(_FILE, encoding="utf-8"))
                _mem.update(t=saved["t"], v=saved["cats"])
                if time.time() - saved["t"] < _TTL:
                    return _mem["v"]
            except Exception:
                pass
        try:
            cats = _fetch(key)
            if sum(len(c["items"]) for c in cats) > 600:        # a half-answer is not a refresh
                _mem.update(t=time.time(), v=cats)
                tmp = _FILE + ".tmp"
                json.dump({"t": _mem["t"], "cats": cats}, open(tmp, "w", encoding="utf-8"))
                os.replace(tmp, _FILE)
        except Exception:
            pass
        return _mem["v"] or []


def build(key, owned_m, owned_s, catalog_items, latest_for):
    """Every list with its owned count and the cards that are missing, biggest first.

    owned_m / owned_s are sets of TMDB ids as strings. catalog_items is the shelf, used to
    catch a title that is owned but matched without a TMDB id, and to say "not the 2019 one
    you own" when only a remake or the film of a series is on the shelf."""
    names = {"movie": {}, "tv": {}}
    for r in catalog_items:
        k = "tv" if (r.get("kind") or "movie") in ("show", "tv") else "movie"
        names[k].setdefault(_norm(r.get("title")), set()).add(int(r.get("year") or 0))
    out = []
    for cat in _lists(key):
        own, missing = 0, []
        for x in cat["items"]:
            k = x["type"]
            y = int(x["year"] or 0)
            have = str(x["tmdb"]) in (owned_s if k == "tv" else owned_m)
            keys = {_norm(x["title"]), _norm(x["orig"])} - {""}
            if not have:
                have = any(abs(yy - y) <= 1 for n in keys for yy in names[k].get(n, ()))
            if have:
                own += 1
                continue
            other = sorted({yy for n in keys for kk in ("movie", "tv") for yy in names[kk].get(n, ()) if yy})
            rec = latest_for(x["tmdb"], k)
            missing.append({
                "tmdb": x["tmdb"], "type": k, "title": x["title"], "year": x["year"],
                "poster": x["poster"], "rating": x["rating"], "votes": x["votes"], "owned": False,
                "request": {"status": rec["status"], "by": rec["user"], "id": rec["id"]} if rec else None,
                "note": ("Not the %s one you own" % " or ".join(str(v) for v in other)) if other else "",
            })
        missing.sort(key=lambda m: -m["votes"])
        out.append({"name": cat["name"], "total": len(cat["items"]), "own": own, "items": missing})
    return {"cats": out, "missing": sum(len(c["items"]) for c in out)}
