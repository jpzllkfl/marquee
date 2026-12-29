"""Theme music for films, series, collections and universes.

Where a tune comes from:
  * films and collections: ThemerrDB, an open list that people keep by hand (TMDB id -> the video
    that carries that film's theme). A film with no entry of its own uses its franchise's theme.
  * series: the theme Plex already has for it, copied here once; otherwise ThemerrDB.
  * a collection: the theme people chose for the whole franchise, where the list has one.
  * a universe, or a collection the list has nothing for: the best-known tune among its titles,
    which is often not the first film's. "Best known" = most played on YouTube. A page can be
    pinned to one title's tune by hand: index.json, "pick": {"collection:51857": "movie:603"}.

Each tune is fetched once and cut to its best part (theme_cut.py): it comes in on the beat, at full
voice, where people replay it most. It is evened out so none is louder than another and kept in
server/themes as an ordinary mp3. Marquee plays that file itself. The same file is given to Plex as
the film's or collection's theme (never over one Plex has of its own).

The owner can change any page's tune (choose(), upload()): another tune from the list, a link, a
file of their own, where it starts, or no music at all. That choice is kept in index.json under
"own" and comes before everything found automatically, here and in what is given to Plex.
"""
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

import theme_cut

_HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(os.environ.get("MEGAPLEX_DATA") or _HERE, "themes")
_INDEX = os.path.join(ROOT, "index.json")
_RAW = "https://raw.githubusercontent.com/Themerr/ThemerrDB/database/"
_TREE = "https://api.github.com/repos/Themerr/ThemerrDB/git/trees/"
_SECONDS = 75
_CUT = 2                      # how the tunes are cut now; 1 = the best part of an older, shorter copy
_KEY = re.compile(r"^[A-Za-z0-9_-]{6,40}$")
_GONE = re.compile(rb"private video|been removed|not available|unavailable|terminated|copyright|confirm your age", re.I)
_BOT = re.compile(rb"not a bot|too many requests|HTTP Error 429", re.I)

# The tune that says the whole universe, where the first title or the billboard one is not it.
_UNIVERSE = {
    "star-wars": "movie:11", "mcu": "movie:24428", "dceu": "movie:297762", "wizarding-world": "movie:671",
    "middle-earth": "movie:120", "conjuring-universe": "movie:138843", "alien-predator": "movie:348",
    "star-trek": "movie:13475", "transformers": "movie:1858", "dc-animated": "show:2098", "x-men": "movie:36657",
    "monsterverse": "movie:124905", "arrowverse": "show:60735", "walking-dead": "show:1402",
    "stargate": "show:4629", "dexter": "show:1405", "pok-mon": "show:60572", "jurassic-park": "movie:329",
    "how-to-train-your-dragon": "movie:10191", "john-wick": "movie:245891", "the-boys": "show:76479",
    "yellowstone": "show:73586", "hannibal-lecter": "movie:274", "avatar-the-last-airbender": "show:246",
    "terminator": "movie:280", "rocky-creed": "movie:1366", "mission-impossible": "movie:954",
    "the-matrix": "movie:603", "resident-evil": "movie:1576", "men-in-black": "movie:607",
}

A = None                      # the server module: set by init()
_lock = threading.RLock()
_jobs = {}                    # key -> Event while it is being fetched
_slots = threading.Semaphore(2)
_ix = None                    # {"have": {...}, "yt": {"movie:603": [id, t]}, "fail": {key: until}, "plex": {rk: key}}
_paused = 0.0                 # YouTube asked us to slow down: leave it alone until then


def init(app):
    global A
    A = app


def _load():
    global _ix
    with _lock:
        if _ix is None:
            try:
                with open(_INDEX, encoding="utf-8") as f:
                    _ix = json.load(f)
            except (OSError, ValueError):
                _ix = {}
            if not isinstance(_ix, dict):             # a file that holds "null" (written by an older build) is an empty one
                _ix = {}
            for k in ("have", "yt", "fail", "plex", "coll", "cut", "res", "views", "pick", "own"):
                _ix.setdefault(k, {})
        return _ix


def _save():
    with _lock:
        _load()                                       # never write the file before it has been read: that stored "null"
        os.makedirs(ROOT, exist_ok=True)
        tmp = _INDEX + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(_ix, f, separators=(",", ":"))
        os.replace(tmp, _INDEX)


def _json(url, t=20):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=t) as r:
        return json.load(r)


def _have():
    """The TMDB ids the open list covers; asked for once a week."""
    ix = _load()
    h = ix["have"]
    if h.get("t", 0) > time.time() - 7 * 86400 or h.get("tried", 0) > time.time() - 3600:
        return h
    h["tried"] = time.time()
    try:
        new = {}
        for top in _json(_TREE + "database")["tree"]:
            if top["path"] in ("movies", "movie_collections", "tv_shows"):
                sub = next((x for x in _json(_TREE + top["sha"])["tree"] if x["path"] == "themoviedb"), None)
                if sub:
                    new[top["path"]] = [x["path"][:-5] for x in _json(_TREE + sub["sha"], 60)["tree"] if x["path"].endswith(".json")]
        if new.get("movies"):
            with _lock:
                ix["have"] = {**new, "t": time.time()}
                _save()
    except Exception as ex:
        A._speed_log(f"themes: list not read: {type(ex).__name__}: {str(ex)[:120]}")
    return ix["have"]


def _themerr(part, tmdb):
    """The video id the open list gives for this title, or None."""
    tmdb = str(tmdb or "")
    if not tmdb.isdigit() or tmdb not in set(_have().get(part) or ()):
        return None
    ix, k = _load(), f"{part}:{tmdb}"
    c = ix["yt"].get(k)
    if c and c[1] > time.time() - 30 * 86400:
        return c[0] or None
    try:
        d = _json(f"{_RAW}{part}/themoviedb/{tmdb}.json")
    except Exception:
        return (c or [None])[0]
    m = re.search(r"(?:v=|youtu\.be/)([A-Za-z0-9_-]{11})", d.get("youtube_theme_url") or "")
    vid = m.group(1) if m else ""
    with _lock:
        ix["yt"][k] = [vid, time.time()]
    return vid or None


def _movie(tmdb):
    v = _themerr("movies", tmdb)
    if v:
        return [v]
    ix = _load()
    c = ix["coll"].get(str(tmdb))
    if c is None and str(tmdb).isdigit():
        try:
            d = A._tmdb_get(f"movie/{tmdb}")
            c = str((d.get("belongs_to_collection") or {}).get("id") or "")
            if d.get("id"):
                ix["coll"][str(tmdb)] = c
        except Exception:
            c = ""
    v = _themerr("movie_collections", c) if c else None
    return [v] if v else []


def _show(tmdb):
    out = []
    if str(tmdb).isdigit():
        if os.path.isfile(path(f"show-{tmdb}")):
            return [f"show-{tmdb}"]
        rk = next((r["rk"] for r in A.catalog.all_items() if r["kind"] == "show" and str(r.get("tmdb") or "") == str(tmdb)), None)
        if rk and A.TOKEN and str(rk).isdigit():
            try:
                e = next(iter(A.plex(f"/library/metadata/{rk}")), None)
                if e is not None and e.get("theme"):
                    _plex_from[f"show-{tmdb}"] = e.get("theme")
                    out.append(f"show-{tmdb}")
            except Exception:
                pass
    v = _themerr("tv_shows", tmdb)
    return out + ([v] if v else [])


_plex_from = {}               # "show-1399" -> the path Plex serves that theme from


def _title(kind, tmdb):
    return _show(tmdb) if kind == "show" else _movie(tmdb)


def _note_views(key, info_json):
    """Keep how often this tune's video has been played (it comes with every download)."""
    try:
        with open(info_json, encoding="utf-8") as f:
            n = int(json.load(f).get("view_count") or 0)
    except (OSError, ValueError, TypeError):
        return
    with _lock:
        _load()["views"][key] = [n, time.time()]


def _views(key, deep=False):
    """How many times this tune has been played on YouTube: how well known the music is.
    `deep` = ask YouTube when it is not known yet (the nightly pass only; a page never waits for it)."""
    global _paused
    v = _load()["views"].get(key)
    if v or not deep or not re.match(r"^[A-Za-z0-9_-]{11}$", key) or _paused > time.time():
        return v[0] if v else 0
    n, cmd = 0, A._ytdlp_cmd()
    if cmd:
        args = ["--no-playlist", "--no-warnings", "--quiet", "--skip-download", "--socket-timeout", "20", "--print", "%(view_count)s"]
        if A.shutil.which("node"):
            args = ["--js-runtimes", "node"] + args
        try:
            q = subprocess.run(cmd + args + ["--", "https://www.youtube.com/watch?v=" + key], capture_output=True, timeout=60, creationflags=_nowin())
            if _BOT.search(q.stderr or b""):
                _paused = time.time() + 3 * 3600
                return 0
            n = int((q.stdout or b"").strip() or 0)
        except Exception:
            n = 0
        time.sleep(1)
    with _lock:
        _load()["views"][key] = [n, time.time()]
    return n


def _best_known(items, deep=False, n=12):
    """These titles' tunes, the best known first. Where nothing is known yet, in the order given."""
    seen, out = set(), []
    for i, it in enumerate(items[:n]):
        if not it or not it.get("tmdb"):
            continue
        show = it.get("kind") == "show"
        got = _title("show" if show else "movie", it["tmdb"])
        if not got or got[0] in seen:
            continue
        seen.add(got[0])
        also = _themerr("tv_shows", it["tmdb"]) if show else None      # a series plays Plex's cut; this says how well known it is
        out.append((-max(_views(k, deep) for k in got + ([also] if also else [])), i, got[0]))
    return [k for _, _, k in sorted(out)]


def _collection(rk, deep=False):
    try:
        v = _themerr("movie_collections", A._collection_tmdb(rk))
    except Exception:
        v = None
    if v:
        return [v]
    row = A.catalog.get_collection(str(rk)) or {}
    items = [m for m in (A.catalog.get(str(x)) for x in row.get("members") or []) if m]
    items.sort(key=lambda m: m.get("year") or 9999)
    return _best_known(items, deep, 60 if deep else 12)


def _universe(uid, deep=False):
    u = next((x for x in A.load_universes() if x["id"] == uid), None)
    if not u:
        return []
    pick = u.get("theme") or _UNIVERSE.get(uid)
    if pick and ":" in pick:
        got = _title(*pick.split(":", 1))
        if got:
            return got
    idx = A.all_index()
    items = A.resolve_universe(u, idx)
    hero = A._hero_item(u, items, idx)
    return _best_known(([hero] if hero else []) + items, deep, 60 if deep else 12)


def _plain(kind, ident):
    """An item's own id, said as the film or series it is."""
    if kind != "item":
        return ("show" if kind == "tv" else kind), ident
    m = re.match(r"tmdb-(?:(movie|tv)-)?(\d+)", ident)
    if m:
        return ("show" if m.group(1) == "tv" else "movie"), m.group(2)
    row = A.catalog.get(ident) or {}
    return ("show" if row.get("kind") == "show" else "movie"), str(row.get("tmdb") or "")


def candidates(kind, ident, deep=False):
    """The tunes that would do for a page, best first; the answer is remembered for get()."""
    kind, ident = _plain(kind, str(ident or ""))
    got = _candidates(kind, ident, deep) if ident else []
    if got or _load()["have"].get("movies"):          # "none" only counts when the list was there to ask
        with _lock:
            _load()["res"][f"{kind}:{ident}"] = [got, time.time()]
    return got


def _candidates(kind, ident, deep=False):
    mine = _chosen(f"{kind}:{ident}")                 # what the owner chose for this page comes first
    if mine == "":
        return []
    rest = _auto(kind, ident, deep)
    if mine and (valid(mine) or not mine.startswith("own-")):
        return [mine] + [k for k in rest if k != mine]
    return rest


def _auto(kind, ident, deep=False):
    """The tunes found for a page with nobody choosing."""
    pick = _load()["pick"].get(f"{kind}:{ident}")     # pinned by hand
    if pick and ":" in pick:
        got = _title(*pick.split(":", 1))
        if got:
            return got
    if kind == "universe":
        return _universe(ident, deep)
    if kind == "collection":
        return _collection(ident, deep)
    return _title(kind, ident)


# ── The files ────────────────────────────────────────────────────────────────
def path(key):
    return os.path.join(ROOT, key + ".mp3")


def valid(key):
    return bool(_KEY.match(key or "")) and os.path.isfile(path(key))


def _nowin():
    return getattr(subprocess, "CREATE_NO_WINDOW", 0)


def _download(key, tmp):
    if key.startswith("show-") and key in _plex_from:
        url = f"{A.PLEX}{_plex_from[key]}?" + urllib.parse.urlencode({"X-Plex-Token": A.TOKEN})
        src = os.path.join(tmp, "in.mp3")
        with urllib.request.urlopen(url, timeout=30) as r, open(src, "wb") as f:
            f.write(r.read())
        return src
    return _ytdlp("https://www.youtube.com/watch?v=" + key, tmp)


def _ytdlp(url, tmp, anywhere=False):
    """The sound of one video or audio page, fetched into `tmp`. `anywhere` = a link the owner
    pasted: it may be from any site, and a plain audio file does not say how long it is."""
    cmd = A._ytdlp_cmd()
    if not cmd:
        raise RuntimeError("yt-dlp is not installed")
    args = ["--no-playlist", "--no-warnings", "--no-progress", "--quiet", "--socket-timeout", "20", "--retries", "2",
            "--match-filter", "duration <? 5400 & !is_live" if anywhere else "duration < 5400 & !is_live", "--max-filesize", "120M",
            "--write-info-json", "-f", "ba[acodec^=mp4a]/ba/b", "-o", os.path.join(tmp, "in.%(ext)s")]
    if A.shutil.which("node"):
        args = ["--js-runtimes", "node"] + args
    for again in (True, False):
        r = subprocess.run(cmd + args + ["--", url],
                           capture_output=True, timeout=180, creationflags=_nowin())
        if r.returncode == 0 or not again or _GONE.search(r.stderr or b"") or _BOT.search(r.stderr or b""):
            break
        time.sleep(2)                      # YouTube stumbles now and then; a second ask usually works
    got = [f for f in os.listdir(tmp) if f.startswith("in.") and not f.endswith((".part", ".json"))]
    if r.returncode != 0 or not got:
        # (all of what it said: YouTube's "not a bot" comes first in a long line, and the pause hangs on it)
        raise RuntimeError((r.stderr or b"nothing came").decode("utf-8", "replace").strip()[-900:])
    return os.path.join(tmp, got[0])


def _run(args, t=120):
    """ffmpeg, behind everything else this computer is doing."""
    low = getattr(subprocess, "BELOW_NORMAL_PRIORITY_CLASS", 0)
    return subprocess.run([A.FFMPEG, "-v", "info", "-nostats", "-hide_banner", "-y"] + args, capture_output=True, timeout=t, creationflags=_nowin() | low)


def _make(key, src, info, cut, at=None, work=None):
    """Cut `src` to its best part and put it in place as `key`'s tune. `at` = begin exactly there
    (the owner said so); `work` = the folder to make it in when it is not beside `src`."""
    start, end, why = theme_cut.ask(A.FFMPEG, src, info, _SECONDS, key.startswith("show-"), at)
    long = end - start
    if long < 6:
        raise RuntimeError("nothing to play in it")
    # one steady change of level (never a ride up and down), with a guard on the peaks
    part = ["-ss", f"{start:.3f}", "-t", f"{long:.3f}", "-i", src, "-vn"]
    r = _run(part + ["-af", "loudnorm=I=-20:TP=-2:LRA=20:print_format=json", "-f", "null", "-"])
    m = re.search(rb'"input_i"\s*:\s*"(-?[\d.]+)"', r.stderr or b"")
    gain = max(-24.0, min(24.0, -20.0 - float(m.group(1)))) if m else 0.0
    out = os.path.join(work or (os.path.dirname(src) if cut == _CUT else ROOT), f"{key}.new.mp3")
    fade = min(4.0, long / 6)
    af = f"volume={gain:.2f}dB,alimiter=limit=0.8:level=false,afade=t=in:d=0.03,afade=t=out:st={long - fade:.3f}:d={fade:.3f}"
    try:
        # no length header: a player that has only the first seconds then lines up with the whole file
        r = _run(part + ["-map_metadata", "-1", "-af", af, "-ar", "44100", "-ac", "2", "-b:a", "128k", "-write_xing", "0", "-id3v2_version", "0", out])
        if r.returncode != 0 or not os.path.isfile(out) or os.path.getsize(out) < 60_000:
            raise RuntimeError("could not be cut: " + (r.stderr or b"").decode("utf-8", "replace")[-200:])
        tmp = path(key) + ".part"
        A.shutil.copyfile(out, tmp)
        os.replace(tmp, path(key))
    finally:
        if os.path.dirname(out) == ROOT and os.path.isfile(out):
            os.remove(out)                 # our own working copy
    with _lock:
        _load()["cut"][key] = [cut, round(start, 2), round(long, 1), why]


def _version(key):
    return (_load()["cut"].get(key) or [0])[0]


def _fetch(key):
    global _paused
    err = ""
    try:
        with _slots, tempfile.TemporaryDirectory(prefix="mgx_theme_") as tmp:
            os.makedirs(ROOT, exist_ok=True)
            src = _download(key, tmp)
            _note_views(key, os.path.join(tmp, "in.info.json"))
            _make(key, src, os.path.join(tmp, "in.info.json"), _CUT)
    except Exception as ex:
        err = str(ex)[:900] or type(ex).__name__
        b = err.encode("utf-8", "replace")
        _errs[key] = err
        if _BOT.search(b):
            _paused = time.time() + 3 * 3600
        with _lock:
            _load()["fail"][key] = time.time() + (30 * 86400 if _GONE.search(b) and not _BOT.search(b) else 3 * 3600)
        A._speed_log(f"theme {key} failed: {err[:160]!r}")
    finally:
        with _lock:
            ev = _jobs.pop(key, None)
            if ev:
                ev.set()


def recut_old():
    """Tunes kept before the best part was looked for: improve them from the copy that is here, at
    once and without the internet. The sweep fetches the full piece again later."""
    def one(key):
        try:
            _make(key, path(key), None, 1)
            return 1
        except Exception as ex:
            with _lock:
                _load()["cut"][key] = [1, 0, 0, {"kind": "kept"}]
            A._speed_log(f"theme {key} kept as it was: {str(ex)[-120:]!r}")
            return 0
    todo = [f[:-4] for f in (os.listdir(ROOT) if os.path.isdir(ROOT) else []) if f.endswith(".mp3")]
    todo = [k for k in todo if valid(k) and not _version(k)]
    if todo:
        with ThreadPoolExecutor(3) as pool:
            n = sum(pool.map(one, todo))
        with _lock:
            _save()
        A._speed_log(f"themes: {n} of {len(todo)} moved to their best part")


def _want(key):
    """Start fetching `key` unless it is here, on its way, or known not to work."""
    with _lock:
        if key in _jobs:
            return _jobs[key]
        if _load()["fail"].get(key, 0) > time.time() or (_paused > time.time() and not key.startswith("show-")):
            return None
        ev = _jobs[key] = threading.Event()
    threading.Thread(target=_fetch, args=(key,), daemon=True, name="theme").start()
    return ev


def _ready(key):
    return {"state": "ready", "key": key, "v": f"{_version(key)}-{int(os.path.getmtime(path(key)))}"}


def get(kind, ident, wait=0.0, warm=False):
    """{"state": "ready" | "working" | "none", "key", "v"}: the tune for a page. `warm` = somebody is
    only looking at the card: a new one is fetched ahead, but never more than a couple at a time."""
    mine = _chosen(_page(kind, ident))
    if mine == "":                                    # the owner wants no music on this page
        return {"state": "none"}
    if mine and valid(mine):
        return _ready(mine)
    k = _plain(kind, str(ident or ""))
    if not k[1]:
        return {"state": "none"}
    # answered before: no questions to Plex, TMDB or the list, so the page hears back at once
    known = _load()["res"].get(f"{k[0]}:{k[1]}")
    if known and time.time() - known[1] < 21 * 86400:
        key = next((x for x in known[0] if valid(x)), None)
        if key:
            return _ready(key)
        if not known[0] and time.time() - known[1] < 86400:
            return {"state": "none"}
    end = time.time() + min(max(wait, 0), 25)
    for key in candidates(*k):
        if not valid(key):
            if warm and len(_jobs) >= 2:
                return {"state": "working"}
            ev = _want(key)
            if ev is None:
                continue
            ev.wait(max(0, end - time.time()))
            if not valid(key):
                if not ev.is_set():
                    return {"state": "working"}
                continue
        return _ready(key)
    return {"state": "none"}


# ── What the owner chose ─────────────────────────────────────────────────────
# index.json, "own": {"movie:603": {"mode": "tune" | "link" | "file" | "none", "ref": the tune, the
# link or the file's name, "start": seconds, or nothing for the best part found as usual, "key":
# the mp3 made for this page alone (a link, a file or a start of its own needs one)}}.
# The sound such a tune was cut from is kept in themes/own, so its start can be moved again
# without fetching anything.
_OWN = os.path.join(ROOT, "own")
UPLOAD_MAX = 60 * 1024 * 1024
_own_jobs = {}                # page -> {"on": being made ready, "err": why the last try failed, "done": Event}
_errs = {}                    # tune -> why it could not be fetched
_opts = {}                    # page -> (when, [(tune, whose it is)])
_YT = re.compile(r"^[A-Za-z0-9_-]{11}$")


def _page(kind, ident):
    """The name a page's choice is kept under: the film, series, collection or universe it is."""
    ident = str(ident or "")
    k, i = _plain(kind, ident)
    if i:
        return f"{k}:{i}"
    return f"rk:{ident}" if kind == "item" and ident else ""      # a title nobody has matched yet


def _chosen(page):
    """What the owner chose for a page: None = nothing, "" = no music, otherwise the tune."""
    o = _load()["own"].get(page) if page else None
    if not o:
        return None
    if o.get("mode") == "none":
        return ""
    return o.get("key") or (o.get("ref") if o.get("mode") == "tune" else None) or None


def _label(row):
    t = str((row or {}).get("title") or "").strip()
    return f"{t} ({row['year']})" if t and row.get("year") else t


def options(kind, ident):
    """The tunes an owner can choose from for a page, [(tune, whose it is)]: its own first, then
    those of the titles it belongs with."""
    page = _page(kind, ident)
    had = _opts.get(page)
    if had and had[0] > time.time() - 300:
        return had[1]
    k, i = _plain(kind, str(ident or ""))
    asks = []                                                     # (whose it is, how to find it)

    def title(row):
        show = row.get("kind") == "show"
        asks.append((_label(row), lambda: _title("show" if show else "movie", row.get("tmdb"))))

    def whole(rk, name):
        asks.append((name, lambda: [_themerr("movie_collections", A._collection_tmdb(rk))]))

    def members(row):
        rows = [m for m in (A.catalog.get(str(x)) for x in row.get("members") or []) if m and m.get("tmdb")]
        for m in sorted(rows, key=lambda m: m.get("year") or 9999)[:40]:
            title(m)

    if not i:
        pass
    elif k == "universe":
        u = next((x for x in A.load_universes() if x["id"] == i), None)
        if u:
            pick = u.get("theme") or _UNIVERSE.get(i)
            if pick and ":" in pick:
                asks.append((str(u.get("name") or u.get("title") or "Universe"), lambda: _title(*pick.split(":", 1))))
            idx = A.all_index()
            items = A.resolve_universe(u, idx)
            hero = A._hero_item(u, items, idx)
            for it in (([hero] if hero else []) + items)[:40]:
                if it and it.get("tmdb"):
                    title(it)
    elif k == "collection":
        row = A.catalog.get_collection(i) or {}
        whole(i, str(row.get("title") or "Collection"))
        members(row)
    else:
        rows = [r for r in A.catalog.all_items() if str(r.get("tmdb") or "") == i and (r["kind"] == "show") == (k == "show")]
        asks.append((_label(rows[0]) if rows else "This title", lambda: _title(k, i)))
        mine = {str(r["rk"]) for r in rows}
        for c in A.catalog.all_collections():
            if mine & {str(x) for x in c.get("members") or []}:
                whole(c["rk"], str(c.get("title") or "Collection"))
                members(c)

    def one(ask):
        try:
            return [x for x in ask[1]() if x]
        except Exception:
            return []
    with ThreadPoolExecutor(6) as pool:
        found = list(pool.map(one, asks))
    out, seen = [], set()
    for (name, _), keys in zip(asks, found):
        for key in keys:
            if key not in seen:
                seen.add(key)
                out.append((key, (name or "Theme") + (" · short theme" if key.startswith("show-") and len(keys) > 1 else "")))
    _opts[page] = (time.time(), out)
    return out


def describe(kind, ident):
    """All the owner's sheet shows for a page: what plays now, what can be chosen, where it starts."""
    page = _page(kind, ident)
    if not page:
        return {"ok": False, "error": "Nothing is known about this title yet."}
    o = _load()["own"].get(page) or {}
    mode = o.get("mode")
    opts = options(kind, ident)
    names = dict(opts)
    choice = "auto" if not mode else ("tune:" + str(o.get("ref"))) if mode == "tune" else mode
    rows = [{"v": "auto", "t": "Automatic"}] + [{"v": "tune:" + k, "t": t} for k, t in opts]
    if mode == "tune" and o.get("ref") not in names:
        rows.append({"v": choice, "t": "Chosen tune"})
    if mode == "link":
        rows.append({"v": "link", "t": "Pasted link"})
    if mode == "file":
        rows.append({"v": "file", "t": "Uploaded file"})
    rows.append({"v": "none", "t": "No music"})
    now = get(kind, ident)
    key = now.get("key") or ""
    c = _load()["cut"].get(key) or []
    start = None
    if key.startswith("own-") or (len(c) > 1 and c[0] == _CUT and not key.startswith("show-")):
        start = c[1] if len(c) > 1 else None
    elif key.startswith("show-"):
        start = 0
    name = ""
    if now.get("state") == "ready":
        name = (o.get("name") or o.get("ref")) if mode in ("link", "file") else names.get(o.get("ref") if mode == "tune" else key) or ""
    job = _own_jobs.get(page) or {}
    if not job.get("on") and job.get("at", 0) < time.time() - 90:
        job = {}                                      # an old failure is not said again
    return {"ok": True, "choice": choice, "options": rows, "now": now, "name": str(name or ""),
            "start": start, "startChosen": o.get("start") is not None, "length": c[2] if len(c) > 2 else None,
            "working": bool(job.get("on")), "error": str(job.get("err") or "")}


def _called(info_json):
    """What a fetched link calls itself. A bare file has no title of its own (yt-dlp names it
    after the address, key and all), so that is not passed on as a name."""
    try:
        with open(info_json, encoding="utf-8") as f:
            name = str(json.load(f).get("title") or "").strip()[:160]
    except (OSError, ValueError):
        return ""
    return "" if re.match(r"(?i)https?://|[\w.-]+\?[\w=&~%-]+$", name) else name


def _link_name(ref):
    """A short, safe name for a pasted link: its file name or its site, never the whole address."""
    try:
        u = urllib.parse.urlsplit(ref)
        last = urllib.parse.unquote(u.path.rstrip("/").rsplit("/", 1)[-1])
        return (last if "." in last else u.netloc) or "Your link"
    except Exception:
        return "Your link"


def _say(ex):
    """Why it did not work, in words for the owner."""
    b = str(ex).encode("utf-8", "replace")
    if "yt-dlp is not installed" in str(ex):
        return "This server has no yt-dlp, so it cannot fetch links. Upload a file instead."
    if _BOT.search(b):
        return "YouTube asked this server to slow down. Try again in a few hours, or upload a file."
    if _GONE.search(b):
        return "That video is not available."
    if "too short" in str(ex) or "nothing to play" in str(ex) or "could not be cut" in str(ex) or "not understood" in str(ex):
        return "There is no music in that we can play."
    if isinstance(ex, subprocess.TimeoutExpired):
        return "That took too long. Try again."
    return "That could not be fetched. Check the link, or upload a file."


def _need(key):
    """Have this tune here, fetching it now if it is not."""
    if valid(key):
        return
    with _lock:
        _load()["fail"].pop(key, None)                # the owner asked for it: try again now
    ev = _want(key)
    if ev is None:
        raise RuntimeError("HTTP Error 429")
    ev.wait(240)
    if not valid(key):
        raise RuntimeError(_errs.pop(key, "") or "nothing came")


def _begin(page, kind, ident, spec, fresh, wait):
    with _lock:
        busy = bool((_own_jobs.get(page) or {}).get("on"))
        if not busy:
            job = _own_jobs[page] = {"on": True, "err": "", "at": time.time(), "done": threading.Event()}
    if busy:
        return {**describe(kind, ident), "ok": False, "error": "Still working on the last change."}
    threading.Thread(target=_apply, args=(page, kind, ident, spec, fresh, job), daemon=True, name="theme-own").start()
    job["done"].wait(min(max(wait, 0), 25))
    out = describe(kind, ident)
    return {**out, "ok": not out.get("error")}


def choose(kind, ident, choice, url="", start=None, wait=20.0):
    """The owner changes a page's tune. `choice`: "auto" (back to what is found automatically),
    "none" (no music here), "tune:<one of options()>", "link" (with `url`) or "file" (the file
    uploaded before). `start` = seconds into the piece where it begins; nothing = its best part."""
    page = _page(kind, ident)
    if not page:
        return {"ok": False, "error": "Nothing is known about this title yet."}
    choice, old = str(choice or ""), _load()["own"].get(page) or {}
    if start is not None:
        try:
            start = round(float(start), 2)
        except (TypeError, ValueError):
            return {"ok": False, "error": "The start is a number of seconds."}
        if not 0 <= start <= 5400:
            return {"ok": False, "error": "The start is a number of seconds."}
    if choice == "auto" and start is None:
        spec = None
    elif choice == "auto":                            # the automatic tune, from another place in it
        k, i = _plain(kind, str(ident or ""))
        found = _auto(k, i) if i else []
        ref = next((x for x in found if valid(x)), found[0] if found else None)
        if not ref:
            return {"ok": False, "error": "There is no tune here to move. Choose one first."}
        spec = {"mode": "tune", "ref": ref, "start": start}
    elif choice == "none":
        spec = {"mode": "none"}
    elif choice.startswith("tune:"):
        ref = choice[5:]
        if not _KEY.match(ref) or ref.startswith("own-") or (ref not in dict(options(kind, ident)) and ref != old.get("ref")):
            return {"ok": False, "error": "That tune is not on the list."}
        spec = {"mode": "tune", "ref": ref, "start": start}
    elif choice == "link":
        link = str(url or (old.get("ref") if old.get("mode") == "link" else "") or "").strip()
        if not re.match(r"^https?://[^\s/]+\.[^\s]+$", link) or len(link) > 600:
            return {"ok": False, "error": "Paste the whole link, starting with https://"}
        spec = {"mode": "link", "ref": link, "start": start}
    elif choice == "file" and old.get("mode") == "file":
        spec = {"mode": "file", "ref": old.get("ref"), "start": start}
    else:
        return {"ok": False, "error": "Choose a tune, paste a link or upload a file."}
    return _begin(page, kind, ident, spec, None, wait)


def upload(kind, ident, raw, name="", wait=20.0):
    """The owner gives a sound file of their own for a page."""
    page = _page(kind, ident)
    if not page:
        return {"ok": False, "error": "Nothing is known about this title yet."}
    if not raw or len(raw) < 2000:
        return {"ok": False, "error": "No file came."}
    if len(raw) > UPLOAD_MAX:
        return {"ok": False, "error": "That file is too large (60 MB at most)."}
    if (_own_jobs.get(page) or {}).get("on"):
        return {**describe(kind, ident), "ok": False, "error": "Still working on the last change."}
    os.makedirs(_OWN, exist_ok=True)
    fresh = os.path.join(_OWN, hashlib.sha1(page.encode()).hexdigest()[:10] + ".up")
    with open(fresh, "wb") as f:
        f.write(raw)
    name = re.sub(r"[\x00-\x1f]", "", os.path.basename(str(name or "").replace("\\", "/"))).strip()[:120] or "Uploaded file"
    return _begin(page, kind, ident, {"mode": "file", "ref": name, "start": None}, fresh, wait)


def _apply(page, kind, ident, spec, fresh, job):
    """Make the owner's choice ready, and only then give it to the page: until that moment, and
    if it cannot be made, the tune that was there stays."""
    global _paused
    h = hashlib.sha1(page.encode()).hexdigest()[:10]
    src, note = os.path.join(_OWN, h + ".src"), os.path.join(_OWN, h + ".json")
    try:
        old = dict(_load()["own"].get(page) or {})
        new = spec
        if spec and spec["mode"] == "tune" and spec.get("start") is None:
            _need(spec["ref"])
            new = {"mode": "tune", "ref": spec["ref"]}
        elif spec and spec["mode"] != "none":
            ref = spec["ref"]
            same = not fresh and old.get("mode") == spec["mode"] and old.get("ref") == ref and os.path.isfile(src)
            ours = spec["mode"] == "tune" and not _YT.match(ref)      # a theme that is only here, as our own copy
            if ours:
                _need(ref)
            n = max(int(old.get("n") or 0), int(time.time())) + 1
            key = f"own-{h}-{n:x}"
            with _slots, tempfile.TemporaryDirectory(prefix="mgx_theme_") as tmp:
                os.makedirs(_OWN, exist_ok=True)
                info = os.path.join(tmp, "in.info.json")
                if fresh:
                    use = fresh
                elif same:
                    use, info = src, note
                elif ours:
                    use = path(ref)
                elif spec["mode"] == "link":
                    use = _ytdlp(ref, tmp, anywhere=True)
                elif _paused > time.time():
                    raise RuntimeError("HTTP Error 429")
                else:
                    use = _download(ref, tmp)
                _make(key, use, info if os.path.isfile(info) else None, _CUT, spec.get("start"), tmp)
                if use != src:                                       # keep what it was cut from
                    A.shutil.copyfile(use, src + ".new")
                    os.replace(src + ".new", src)
                    if os.path.isfile(info):
                        A.shutil.copyfile(info, note)
                    elif os.path.isfile(note):
                        os.remove(note)
            new = {"mode": spec["mode"], "ref": ref, "start": spec.get("start"), "key": key, "n": n}
            if spec["mode"] == "link":                               # what the page behind the link is called
                new["name"] = _called(note) or _link_name(ref)
        with _lock:
            ix = _load()
            if new:
                ix["own"][page] = {**new, "t": int(time.time())}
            else:
                ix["own"].pop(page, None)
            _save()
        _tidy(h, (new or {}).get("key"), old.get("key"))
        _opts.pop(page, None)
        A._speed_log(f"themes: {page} set by the owner: {(new or {}).get('mode') or 'automatic'}")
        try:
            candidates(kind, ident)                                  # what get() remembers for this page
            _own_to_plex(kind, ident, bool(new))
            with _lock:
                _save()
        except Exception as ex:
            A._speed_log(f"themes: {page} after the owner's change: {type(ex).__name__}: {str(ex)[:120]}")
    except Exception as ex:
        if spec and spec.get("mode") == "tune" and _BOT.search(str(ex).encode("utf-8", "replace")):
            _paused = time.time() + 3 * 3600
        job["err"] = _say(ex)
        A._speed_log(f"themes: {page} not changed: {type(ex).__name__}: {str(ex)[-200:]!r}")
    finally:
        if fresh and os.path.isfile(fresh):
            try:
                os.remove(fresh)
            except OSError:
                pass
        job["on"], job["at"] = False, time.time()
        job["done"].set()


def _tidy(h, keep, before):
    """Drop the tunes made for this page earlier. The one just replaced stays a while longer: a
    page that is open may still be reading it."""
    for f in os.listdir(ROOT) if os.path.isdir(ROOT) else []:
        k = f[:-4]
        if f.startswith(f"own-{h}-") and f.endswith(".mp3") and k not in (keep, before):
            try:
                os.remove(os.path.join(ROOT, f))
                with _lock:
                    _load()["cut"].pop(k, None)
            except OSError:
                pass
    if not keep:                                                     # nothing made for this page any more
        for f in (h + ".src", h + ".json"):
            try:
                os.remove(os.path.join(_OWN, f))
            except OSError:
                pass


def _own_to_plex(kind, ident, chosen):
    """On a server with Plex: Plex plays the same tune for this film or collection."""
    if not A.TOKEN:
        return
    k, i = _plain(kind, str(ident or ""))
    if k == "collection":
        rks = [i] if i.isdigit() else []
    elif k == "movie" and i:
        rks = [str(r["rk"]) for r in A.catalog.all_items() if r["kind"] == "movie" and str(r.get("tmdb") or "") == i and str(r["rk"]).isdigit()]
    else:
        rks = []                                                     # a series keeps the theme Plex has for it
    r = get(k, i) if rks else {}
    for rk in rks:
        if r.get("state") == "ready" and (chosen or str(rk) in _load()["plex"]):
            to_plex(rk, r["key"], chosen)


# ── Plex ─────────────────────────────────────────────────────────────────────
def to_plex(rk, key, chosen=False):
    """Give Plex this tune for one film or collection: one with no theme yet, or with ours.
    `chosen` = the owner picked this tune by hand, so it also replaces a theme Plex had."""
    e = next(iter(A.plex(f"/library/metadata/{rk}")), None)
    if e is None or (e.get("theme") and str(rk) not in _load()["plex"] and not chosen):
        return False
    with open(path(key), "rb") as f:
        data = f.read()
    url = f"{A.PLEX}/library/metadata/{rk}/themes?" + urllib.parse.urlencode({"X-Plex-Token": A.TOKEN})
    req = urllib.request.Request(url, data=data, method="POST", headers={"Content-Type": "audio/mpeg"})
    with urllib.request.urlopen(req, timeout=60) as r:
        r.read()
    e = next(iter(A.plex(f"/library/metadata/{rk}")), None)
    ok = e is not None and bool(e.get("theme"))
    if ok:
        with _lock:
            _load()["plex"][str(rk)] = f"{key}@{_version(key)}"
    return ok


def _plex_better():
    """Swap the tunes we gave Plex for their better cut."""
    n = 0
    for rk, was in list(_load()["plex"].items()):
        key, _, v = was.partition("@")
        if valid(key) and _version(key) > int(v or 0):
            _yield()
            try:
                n += to_plex(rk, key)
            except Exception as ex:
                A._speed_log(f"themes: Plex {rk}: {type(ex).__name__}: {str(ex)[:100]}")
            time.sleep(0.3)
    if n:
        with _lock:
            _save()
        A._speed_log(f"themes: {n} improved in Plex")


def _plex_bare():
    """Every film and collection in Plex that has no theme: [(kind, rk, tmdb)]."""
    cols, films = [], []
    if not A.TOKEN:
        return cols, films
    for s in A.plex("/library/sections"):
        if s.get("type") not in ("movie", "show") or (s.get("agent") or "").endswith(".none"):
            continue
        for c in A.plex(f"/library/sections/{s.get('key')}/collections"):
            if not c.get("theme"):
                cols.append(("collection", c.get("ratingKey"), None))
        if s.get("type") == "movie":
            for m in A.plex(f"/library/sections/{s.get('key')}/all", sort="addedAt:desc"):
                row = A.catalog.get(str(m.get("ratingKey"))) or {}
                if not m.get("theme") and row.get("tmdb"):
                    films.append(("movie", m.get("ratingKey"), str(row["tmdb"])))
    return cols, films


def _yield():
    """Stand aside while anyone is watching. (One small download at a time is nothing to a page.)"""
    while A._someone_watching():
        time.sleep(15)


def sweep():
    """Fetch what is missing or only roughly cut, and hand it to Plex: one at a time, never while
    somebody is watching something."""
    got = sent = none = 0
    cols, films = _plex_bare()
    todo = [("universe", None, u["id"]) for u in A.load_universes()] + cols + films
    seen = {str(rk) for _, rk, _ in cols + films}
    todo += [("collection", None, c["rk"]) for c in A.catalog.all_collections() if str(c["rk"]) not in seen]
    todo += [("show" if r["kind"] == "show" else "movie", None, str(r["tmdb"])) for r in A.catalog.all_items()
             if r.get("tmdb") and str(r["rk"]) not in seen]
    A._speed_log(f"themes: looking at {len(todo)}")
    for n, (kind, rk, ident) in enumerate(todo):
        if n % 25 == 0:
            with _lock:
                _save()
        while _paused > time.time():
            time.sleep(60)
        _yield()
        try:
            cand = candidates(kind, ident or rk)
            fresh = not any(valid(k) for k in cand)
            if not fresh:
                old = next(k for k in cand if valid(k))
                if _version(old) < _CUT and old in cand:
                    ev = _want(old)                    # the whole piece again, for its real best part
                    if ev:
                        ev.wait(200)
                        time.sleep(2)
            r = get(kind, ident or rk, wait=25) if cand else {"state": "none"}
            if r["state"] != "ready":
                none += 1
                continue
            got += fresh
            if rk and to_plex(rk, r["key"]):
                sent += 1
                time.sleep(0.3)
            if fresh:
                time.sleep(2)
        except Exception as ex:
            A._speed_log(f"themes: {kind} {ident or rk}: {type(ex).__name__}: {str(ex)[:120]}")
            time.sleep(5)
    with _lock:
        _save()
    A._speed_log(f"themes: {got} fetched, {sent} given to Plex, {none} have none")
    _best_for_sets()


def _best_for_sets():
    """With the tunes here, and how well known each one is: every collection and universe gets the
    best-known tune among its titles, in Marquee and (collections) in Plex."""
    changed = 0
    sets = [("universe", u["id"]) for u in A.load_universes()] + [("collection", str(c["rk"])) for c in A.catalog.all_collections()]
    for kind, ident in sets:
        while _paused > time.time():
            time.sleep(60)
        _yield()
        try:
            was = (_load()["res"].get(f"{kind}:{ident}") or [[]])[0][:1]
            cand = candidates(kind, ident, deep=True)
            if not cand:
                continue
            if not valid(cand[0]):
                ev = _want(cand[0])
                if ev:
                    ev.wait(200)
                    time.sleep(2)
            if not valid(cand[0]):
                continue
            changed += was != cand[:1]
            ours = _load()["plex"].get(ident)
            if kind == "collection" and ours and ours != f"{cand[0]}@{_version(cand[0])}":
                to_plex(ident, cand[0])
                time.sleep(0.3)
        except Exception as ex:
            A._speed_log(f"themes: {kind} {ident}: {type(ex).__name__}: {str(ex)[:120]}")
            time.sleep(5)
    with _lock:
        _save()
    A._speed_log(f"themes: {len(sets)} collections and universes checked, {changed} moved to a better-known tune")


def loop():
    time.sleep(20)
    try:
        recut_old()
    except Exception as ex:
        A._speed_log(f"themes: recut stopped: {type(ex).__name__}: {str(ex)[:160]}")
    time.sleep(100)
    while True:
        try:
            sweep()
            _plex_better()
        except Exception as ex:
            A._speed_log(f"themes stopped: {type(ex).__name__}: {str(ex)[:160]}")
        time.sleep(6 * 3600)
