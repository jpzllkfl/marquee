"""Builds the canned data the Apple TV build check runs against.

The check boots the app in the Apple TV simulator on a GitHub runner, which cannot reach a home
server. So this script (run on the Marquee box) takes real page responses from the local server
and rewrites every artwork link to the same picture on TMDB's public image host. No address,
PIN, key or cookie ends up in the output, and profile names are replaced with made-up ones.

    python make_fixtures.py        # writes ./data/*.json next to this file
"""
import concurrent.futures as cf
import json, os, re, sys, urllib.parse, urllib.request

sys.stdout.reconfigure(encoding="utf-8", errors="replace")
HERE = os.path.dirname(os.path.abspath(__file__))
SERVER = os.path.normpath(os.path.join(HERE, "..", "..", "server"))
OUT = os.path.join(HERE, "data")
URL = "http://127.0.0.1:3200"
AUTH = json.load(open(os.path.join(SERVER, "auth.json"), encoding="utf-8"))
TMDB = json.load(open(os.path.join(SERVER, "config.json"), encoding="utf-8"))["tmdb_key"]
IMG = "https://image.tmdb.org/t/p/"
ROW_ITEMS, MAX_ROWS = 10, 9


def local(path, profile=None):
    cookie = "mgx=" + AUTH["secret"] + ("; mgxp=" + profile if profile else "")
    with urllib.request.urlopen(urllib.request.Request(URL + path, headers={"Cookie": cookie}), timeout=120) as f:
        return json.loads(f.read().decode("utf-8"))


_tm = {}
def tmdb_art(tmdb, kind):
    """{poster, backdrop, logo} paths for one title, from TMDB."""
    key = (str(tmdb), "tv" if kind == "show" else "movie")
    if key in _tm:
        return _tm[key]
    out = {}
    try:
        q = urllib.parse.urlencode({"api_key": TMDB, "append_to_response": "images", "include_image_language": "en,null"})
        with urllib.request.urlopen("https://api.themoviedb.org/3/%s/%s?%s" % (key[1], key[0], q), timeout=30) as f:
            d = json.loads(f.read().decode("utf-8"))
        logos = [l for l in (d.get("images") or {}).get("logos", []) if l.get("iso_639_1") == "en" and l["file_path"].endswith(".png")]
        logos.sort(key=lambda l: -(l.get("vote_average") or 0))
        out = {"poster": d.get("poster_path"), "backdrop": d.get("backdrop_path"), "logo": logos[0]["file_path"] if logos else None}
    except Exception as e:
        print("  tmdb miss", key, str(e)[:60])
    _tm[key] = out
    return out


_show_tmdb = {}
def tmdb_of(it):
    if it.get("tmdb"):
        return it["tmdb"]
    rk = it.get("showRk") or it.get("id")
    if not rk or not str(rk).isdigit():
        return None
    if rk not in _show_tmdb:
        try:
            _show_tmdb[rk] = local("/api/item?id=%s" % rk).get("tmdb")
        except Exception:
            _show_tmdb[rk] = None
    return _show_tmdb[rk]


def public(it, hero=False):
    """Rewrite one item's artwork to public links, in place."""
    t = tmdb_of(it)
    art = tmdb_art(t, it.get("kind")) if t else {}
    def swap(field, path, size):
        v = it.get(field)
        if isinstance(v, str) and v.startswith("http"):
            return
        if v is None and field not in ("poster", "art", "logo"):
            return
        it[field] = (IMG + size + path) if path else None
    swap("poster", art.get("poster"), "w500")
    swap("art", art.get("backdrop"), "original" if hero else "w1280")
    swap("logo", art.get("logo"), "w500")
    swap("cardArt", art.get("backdrop"), "w1280")
    swap("still", art.get("backdrop"), "w780")
    for k in ("artMobile", "trailer", "cast", "ratings", "addedAt", "filter"):
        it.pop(k, None)
    return it


def all_items(pages):
    for p in pages:
        if isinstance(p, dict):
            for k in ("hero", "items", "watchlist", "favorites"):
                for it in p.get(k) or []:
                    yield it, k == "hero"
            for k in ("rows", "sections", "lists"):
                for sub in p.get(k) or []:
                    for it in sub.get("items") or []:
                        yield it, False


def trim(page):
    for k in ("rows", "sections"):
        if k in page:
            page[k] = [r for r in page[k] if r.get("items")][:MAX_ROWS]
            for r in page[k]:
                r["items"] = r["items"][:ROW_ITEMS]
    if "hero" in page:
        page["hero"] = page["hero"][:3]
    return page


def main():
    os.makedirs(OUT, exist_ok=True)
    profs = local("/api/profiles")["profiles"]
    adult = next(p for p in profs if not p.get("kid"))["id"]
    pages = {
        "api_home": trim(local("/api/home", adult)),
        "api_library_home_kind_movies": trim(local("/api/library/home?kind=movies", adult)),
        "api_library_home_kind_kids": trim(local("/api/library/home?kind=kids", adult)),
        "api_discover": trim(local("/api/discover", adult)),
        "api_mylist": local("/api/mylist", adult),
    }
    for k in ("watchlist", "favorites"):
        pages["api_mylist"][k] = pages["api_mylist"].get(k, [])[:18]
    pages["api_mylist"]["lists"] = []

    # universes: keep a handful, with a public backdrop from one of their films
    unis = local("/api/universes", adult)["items"][:6]
    for u in unis:
        try:
            d = local("/api/universe?id=%s" % u["id"], adult)
            pub = [x for x in [d.get("artMobile")] + list(d.get("arts") or []) if isinstance(x, str) and x.startswith(IMG)]
            u["art"] = re.sub(r"/t/p/w\d+/", "/t/p/original/", pub[0]) if pub else None
        except Exception:
            u["art"] = None
        if not str(u.get("logo") or "").startswith("http"):
            u["logo"] = None
        u["poster"] = None
        u.pop("lastWatched", None)
    pages["api_universes"] = {"items": [u for u in unis if u["art"]]}

    work = list(all_items(pages.values()))
    with cf.ThreadPoolExecutor(8) as ex:               # warm the TMDB lookups in parallel
        list(ex.map(lambda w: tmdb_of(w[0]) and tmdb_art(tmdb_of(w[0]), w[0].get("kind")), work))
    for it, hero in work:
        public(it, hero)

    # made-up viewers: same shapes and colours as real ones, no real names
    names = ["Alex", "Kids", "Sam", "Mia", "Leo", "Zoe"]
    demo = [{"id": "p%d" % i, "name": names[i % len(names)], "color": p.get("color") or "#8b6cff",
             "kid": bool(p.get("kid")), "locked": i == 2, "maxRating": "", "libs": [], "blockGenres": []}
            for i, p in enumerate(profs[:6])]
    pages["api_profiles"] = {"profiles": demo, "current": None}
    pages["api_me"] = {"profile": demo[0], "kid": False, "guest": False, "fullAccess": False, "allowedKinds": [], "studio": True}
    pages["api_session"] = {"authed": True}

    leaks = 0
    for name, page in pages.items():
        text = json.dumps(page, ensure_ascii=False, separators=(",", ":"))
        for bad in (AUTH["secret"], str(AUTH.get("pin")), TMDB, "/img?", "192.168.", "my-own-site"):
            if bad and bad in text and not (bad == str(AUTH.get("pin")) and len(bad) < 6):
                leaks += 1
                print("  !! %s still contains %r" % (name, bad[:6]))
        open(os.path.join(OUT, name + ".json"), "w", encoding="utf-8", newline="\n").write(text)
        print("%-34s %6.1f KB" % (name, len(text) / 1024))
    print("done" if not leaks else "LEAKS: %d" % leaks)


if __name__ == "__main__":
    main()
