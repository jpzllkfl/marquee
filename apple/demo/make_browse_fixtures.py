"""Canned data for the browse screens (Apple TV build check): a library wall, its genres and
collections, the Universes wall, two universe pages and a collection page.

Same rules as make_fixtures.py: real responses from the local server, every picture swapped for
the same one on TMDB's public image host, and nothing private in the output (no address, PIN,
key, cookie or file path).

    python make_browse_fixtures.py     # adds files to ./data
"""
import json, os, re, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from make_fixtures import AUTH, IMG, OUT, TMDB, local, public, tmdb_art, tmdb_of

sys.stdout.reconfigure(encoding="utf-8", errors="replace")


def slug(path):
    """The file name the app looks for: the request path with every other character as '_'."""
    return re.sub(r"[^0-9A-Za-z]", "_", path).strip("_")


def ok_art(it):
    return str(it.get("poster") or "").startswith("http")


def public_art(d):
    """A public backdrop for a set, from what the server already knows about it."""
    pub = [x for x in [d.get("artMobile")] + list(d.get("arts") or []) if isinstance(x, str) and x.startswith(IMG)]
    return re.sub(r"/t/p/w\d+/", "/t/p/original/", pub[0]) if pub else None


def film_logo(d):
    """A stand-in logo for a universe whose own logo is a file on the server: its first film's."""
    for e in d.get("episodes") or []:
        if e.get("isFilm") and str(e.get("id", "")).isdigit():
            art = tmdb_art(tmdb_of(e), "movie") if tmdb_of(e) else {}
            if art.get("logo"):
                return IMG + "w500" + art["logo"]
    return None


def set_page(d, members_key):
    """Strip a universe or collection page down to what the TV app reads, with public pictures."""
    out = {k: d.get(k) for k in ("id", "name", "title", "accent", "summary", "mode", "saga", "hasChrono", "order",
                                 "count", "movieCount", "showCount", "missingCount", "yearFrom", "yearTo", "logoInvert")}
    out["logo"] = d.get("logo") if str(d.get("logo") or "").startswith("http") else film_logo(d)
    members = [public(dict(x)) for x in d.get(members_key) or []]
    members = [m for m in members if ok_art(m) or m.get("missing")]
    for m in members:
        if not ok_art(m):
            m["poster"] = None
        for k in ("summary", "ratings", "genres", "returning", "returningShort", "returningComing", "logoCurated", "logo", "cardArt", "still"):
            m.pop(k, None)
    out[members_key] = members
    out["art"] = public_art(d)
    if not out["art"]:
        first = next((m for m in members if m.get("art")), None)
        out["art"] = re.sub(r"/t/p/w\d+/", "/t/p/original/", first["art"]) if first else None
    events = []
    for c in d.get("crossovers") or []:
        parts = []
        for p in c.get("parts") or []:
            t = tmdb_of({"showRk": p.get("showRk")}) if p.get("showRk") else None
            art = tmdb_art(t, "show") if t else {}
            parts.append({"id": p.get("id"), "show": re.sub(r"\s*\(\d{4}\)$", "", p.get("show") or ""), "showRk": p.get("showRk"),
                          "poster": IMG + "w500" + art["poster"] if art.get("poster") else None,
                          "season": p.get("season"), "episode": p.get("episode"), "sub": p.get("sub"),
                          "epTitle": p.get("epTitle"), "missing": p.get("missing")})
        events.append({"name": c.get("name"), "year": c.get("year"), "air": c.get("air"), "parts": parts})
    out["crossovers"] = events
    return out


def main():
    profs = local("/api/profiles")["profiles"]
    adult = next(p for p in profs if not p.get("kid"))["id"]
    pages = {}

    # ── the Movies wall ──
    path = "/api/library?kind=movies&sort=added&genre=&unwatched=0&start=0&size=60"
    lib = local(path, adult)
    items = [public(x) for x in lib["items"] if not x.get("isCollection")]
    pages[slug(path)] = {"items": [x for x in items if ok_art(x)][:30], "total": lib.get("total"), "kind": "movies"}
    pages[slug("/api/genres?kind=movies")] = local("/api/genres?kind=movies", adult)

    # ── its collections (poster = the first film's) ──
    colls, picked = [], None
    for c in local("/api/collections?kind=movies", adult)["items"]:
        if len(colls) >= 18:
            break
        if (c.get("count") or 0) < 3:
            continue
        d = local("/api/collection?id=%s" % c["id"], adult)
        first = next((public(dict(x)) for x in d.get("items") or []), None)
        if not first or not ok_art(first):
            continue
        colls.append({"id": str(c["id"]), "title": c.get("title"), "count": c.get("count"), "kind": "collection",
                      "poster": first["poster"], "yearFrom": c.get("yearFrom"), "yearTo": c.get("yearTo")})
        if picked is None and (c.get("count") or 0) >= 5:
            picked = (colls[-1], d)
    pages[slug("/api/collections?kind=movies")] = {"items": colls}

    # ── one collection page ──
    card, d = picked
    card["id"] = "c1"
    page = set_page(d, "items")
    page["id"] = "c1"
    pages["api_collection_id_c1"] = page

    # ── the Universes wall ──
    unis = []
    for u in local("/api/universes", adult)["items"]:
        if len(unis) >= 12:
            break
        d = local("/api/universe?id=%s" % u["id"], adult)
        u["art"] = public_art(d)
        if not u["art"]:
            continue
        if not str(u.get("logo") or "").startswith("http"):
            u["logo"] = film_logo(d)
        u["poster"] = None
        u.pop("lastWatched", None)
        u["crossovers"] = len(d.get("crossovers") or [])
        unis.append(u)
    pages["api_universes"] = {"items": unis}

    # ── a universe with crossover events, and one with a story order ──
    arrow = set_page(local("/api/universe?id=arrowverse", adult), "episodes")
    arrow["upNext"] = {"id": "ep7", "showRk": "show1", "kind": "show", "title": "Arrow", "show": "Arrow",
                       "sub": "S4 · E7", "resume": True, "progress": 40}
    pages["api_universe_id_arrowverse_order_release"] = arrow
    pages["api_universe_id_star_wars_order_release"] = set_page(local("/api/universe?id=star-wars", adult), "episodes")

    # ── Search: one query, and what is popular when the box is empty ──
    for path in ("/api/search?q=the", "/api/trending?kind=movie", "/api/trending?kind=show"):
        r = local(path, adult)
        items = [public(x) for x in r.get("items", []) if not x.get("isCollection")]
        items = [x for x in items if ok_art(x)]
        if "search" in path:          # a few of each kind, so every group of results shows
            films = [x for x in items if x.get("kind") == "movie" and not x.get("missing")][:6]
            series = [x for x in items if x.get("kind") == "show" and not x.get("missing")][:5]
            items = films + series + [x for x in items if x.get("missing")][:4]
        pages[slug(path)] = {"items": items[:15], "total": r.get("total")}

    # ── Live: the guide as it stands right now (the app treats it as one frozen moment) ──
    import time
    now = int(time.time() * 1000)
    guide = local("/api/live/guide?from=%d&to=%d" % (now - 1800000, now + 3 * 3600000), adult)
    for ch in guide.get("channels", []):
        progs = []
        for pr in ch.get("programs", []):
            art = {}
            try:
                it = local("/api/item?id=%s" % pr.get("rk"), adult)
                art = tmdb_art(it.get("tmdb"), it.get("kind")) if it.get("tmdb") else {}
            except Exception:
                pass
            progs.append({"rk": str(pr.get("rk")), "title": pr.get("title"), "year": pr.get("year"),
                          "start": pr.get("start"), "end": pr.get("end"), "offset": pr.get("offset"),
                          "art": IMG + "original" + art["backdrop"] if art.get("backdrop") else None,
                          "poster": IMG + "w500" + art["poster"] if art.get("poster") else None})
        ch["programs"] = progs
    pages["api_live_guide"] = guide

    # Studio's canned data is made by make_studio_fixtures.py (run it after this one).

    leaks = 0
    for fname, page in pages.items():
        text = json.dumps(page, ensure_ascii=False, separators=(",", ":"))
        for bad in (AUTH["secret"], TMDB, "/img?", "/thumb?", "/bg/", "/logos/", "/uploads/", "192.168.", "my-own-site", ":\\\\", "plex.tv"):
            if bad and bad in text:
                leaks += 1
                print("  !! %s still contains %r" % (fname, bad[:8]))
        open(os.path.join(OUT, fname + ".json"), "w", encoding="utf-8", newline="\n").write(text)
        print("%-70s %6.1f KB" % (fname, len(text) / 1024))
    print("done" if not leaks else "LEAKS: %d" % leaks)


if __name__ == "__main__":
    main()
