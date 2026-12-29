"""Canned data for the title pages and the player (Apple TV build check).

Same rules as make_fixtures.py: real responses from the local server, every picture swapped for
the same one on TMDB's public image host, and nothing private in the output (no address, PIN,
key, cookie or file path). The player check plays Apple's public sample stream, so the play
info here is shaped to match that ten-minute clip.

    python make_title_fixtures.py     # adds files to ./data
"""
import json, os, re, sys, urllib.parse, urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from make_fixtures import AUTH, IMG, OUT, TMDB, local, public, tmdb_art

sys.stdout.reconfigure(encoding="utf-8", errors="replace")
KEEP = ("title", "year", "tmdb", "kind", "summary", "rating", "contentRating", "duration", "genres",
        "directors", "tagline", "progress", "inWatchlist", "favorite", "trailer")


def tmdb(path, **q):
    q["api_key"] = TMDB
    with urllib.request.urlopen("https://api.themoviedb.org/3/%s?%s" % (path, urllib.parse.urlencode(q)), timeout=30) as f:
        return json.loads(f.read().decode("utf-8"))


def slug(path):
    """The file name the app looks for: the request path with every other character as '_'."""
    return re.sub(r"[^0-9A-Za-z]", "_", path).strip("_")


def enc(s):
    return urllib.parse.quote(s, safe="-._~")


def title_item(rk, new_id):
    src = local("/api/item?id=%s" % rk)
    kind = "tv" if src.get("kind") == "show" else "movie"
    art = tmdb_art(src["tmdb"], src.get("kind"))
    it = {k: src.get(k) for k in KEEP}
    it.update(id=new_id, progress=0,
              poster=IMG + "w500" + art["poster"] if art.get("poster") else None,
              art=IMG + "original" + art["backdrop"] if art.get("backdrop") else None,
              logo=IMG + "w500" + art["logo"] if art.get("logo") else None)
    credits = tmdb("%s/%s/credits" % (kind, src["tmdb"])).get("cast", [])
    it["cast"] = [{"name": c["name"], "role": c.get("character") or "", "thumb": IMG + "w185" + c["profile_path"]}
                  for c in credits if c.get("profile_path")][:10]
    it["title"] = re.sub(r"\s*\(\d{4}\)$", "", it.get("title") or "")
    return it, src, art


def more_like(it, pages):
    genre = (it.get("genres") or [""])[0]
    kind = "shows" if it["kind"] == "show" else "movies"
    path = "/api/library?kind=%s&sort=rating&genre=%s&start=0&size=18" % (kind, enc(genre))
    items = [public(x) for x in local(path).get("items", [])[:12]]
    pages[slug(path)] = {"items": items, "total": len(items), "kind": kind}


QUALITIES = [{"id": "1080", "h": 1080, "label": "1080p"}, {"id": "720", "h": 720, "label": "720p"}, {"id": "480", "h": 480, "label": "480p"}]


def main():
    pages = {}

    # ── a film ──
    hit = next(x for x in local("/api/search?q=Interstellar")["items"]
               if x.get("kind") == "movie" and str(x.get("id", "")).isdigit() and x.get("title", "").startswith("Interstellar"))
    movie, _, _ = title_item(hit["id"], "movie1")
    pages["api_item_id_movie1"] = movie
    pages["api_playinfo_id_movie1"] = {"duration": (movie.get("duration") or 0) / 1000, "resume": 0,
                                       "audio": [{"index": 0, "label": "ENG 5.1", "lang": "eng", "codec": "aac"}],
                                       "subs": [], "chapters": [], "markers": {}, "qualities": QUALITIES}
    more_like(movie, pages)

    # ── a series ──
    hit = next(x for x in local("/api/search?q=The%20Flash")["items"]
               if x.get("kind") == "show" and str(x.get("id", "")).isdigit() and x.get("year") == 2014)
    show, src, art = title_item(hit["id"], "show1")
    pages["api_item_id_show1"] = show
    more_like(show, pages)

    seasons = []
    stills = {}
    for sb in local("/api/seasons?id=%s" % hit["id"])["seasons"]:
        n = sb["season"]
        if n < 1 or n > 3:
            continue
        for e in tmdb("tv/%s/season/%d" % (src["tmdb"], n)).get("episodes", []):
            if e.get("still_path"):
                stills[(n, e["episode_number"])] = IMG + "original" + e["still_path"]
        eps = []
        for e in sb["episodes"][:12]:
            k = e["episode"]
            watched = n == 1 or (n == 2 and k < 7)
            eps.append({"id": "ep%d" % k if n == 2 and k in (7, 8) else "s%de%d" % (n, k),
                        "season": n, "episode": k, "title": e["title"], "summary": e.get("summary") or "",
                        "air": e.get("air") or "", "duration": e.get("duration") or 0, "rating": e.get("rating"),
                        "still": stills.get((n, k)), "progress": 0, "watched": watched,
                        "crossover": e.get("crossover")})
        seasons.append({"season": n, "count": len(eps), "watched": sum(1 for e in eps if e["watched"]), "episodes": eps})
    pages["api_seasons_id_show1"] = {"seasons": seasons}

    # ── the player, shaped to Apple's ten-minute sample stream ──
    backdrop = IMG + "w1280" + art["backdrop"]
    ep7 = next(e for s in seasons if s["season"] == 2 for e in s["episodes"] if e["episode"] == 7)
    ep8 = next(e for s in seasons if s["season"] == 2 for e in s["episodes"] if e["episode"] == 8)
    pages["api_item_id_ep7"] = {"id": "ep7", "title": ep7["title"], "kind": "show", "art": IMG + "original" + art["backdrop"]}
    pages["api_playinfo_id_ep7"] = {
        "duration": 600, "resume": 0, "show": show["title"], "season": 2, "episode": 7, "epTitle": ep7["title"], "showRk": "show1",
        "audio": [{"index": 0, "label": "ENG 5.1", "lang": "eng", "codec": "aac"}, {"index": 1, "label": "SPA 2.0", "lang": "spa", "codec": "aac"}],
        "subs": [{"index": 0, "label": "English", "lang": "eng", "bitmap": False, "url": "/hls/ep7/sub0.vtt"},
                 {"index": 1, "label": "Spanish", "lang": "spa", "bitmap": False, "url": "/hls/ep7/sub1.vtt"}],
        "chapters": [], "markers": {"intro": {"start": 5, "end": 85}, "credits": {"start": 540, "end": 600, "final": True}},
        "qualities": QUALITIES,
        "trickplay": {"url": backdrop, "interval": 10, "cols": 1, "tw": 1280, "th": 720},
    }
    pages["api_next_id_ep7"] = {"id": "ep8", "title": show["title"], "episodeTitle": ep8["title"], "sub": "S2 · E8", "still": ep8["still"]}

    # ── a person ──
    name = (movie.get("cast") or [{}])[0].get("name") or "Matthew McConaughey"
    p = local("/api/person?name=%s" % enc(name))
    pages[slug("/api/person?name=%s" % enc(name))] = {
        "found": True, "name": p.get("name"), "photo": p.get("photo"), "department": p.get("department"), "bio": p.get("bio"),
        "owned": [public(x) for x in (p.get("owned") or [])[:12]],
        "more": [{k: x.get(k) for k in ("id", "tmdb", "missing", "kind", "title", "year", "poster", "rating")} for x in (p.get("more") or [])[:10]],
    }
    print("person scene: person:%s" % name.replace(" ", "_"))

    leaks = 0
    for fname, page in pages.items():
        text = json.dumps(page, ensure_ascii=False, separators=(",", ":"))
        for bad in (AUTH["secret"], TMDB, "/img?", "/thumb?", "192.168.", "my-own-site", ":\\\\", "plex.tv"):
            if bad and bad in text:
                leaks += 1
                print("  !! %s still contains %r" % (fname, bad[:8]))
        open(os.path.join(OUT, fname + ".json"), "w", encoding="utf-8", newline="\n").write(text)
        print("%-66s %6.1f KB" % (fname, len(text) / 1024))
    # a subtitle file for the caption check (stored beside the JSON; the app reads it as text)
    vtt = "WEBVTT\n\n00:00:00.000 --> 00:10:00.000\nGrodd is back.\nAnd this time he wants Caitlin.\n"
    open(os.path.join(OUT, slug("/hls/ep7/sub0.vtt") + ".json"), "w", encoding="utf-8", newline="\n").write(vtt)
    print("done" if not leaks else "LEAKS: %d" % leaks)


if __name__ == "__main__":
    main()
