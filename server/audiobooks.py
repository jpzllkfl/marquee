"""Audiobook library — a light index over an <Author>/<Title>/<files> folder tree,
dressed up like a real bookshelf.

Separate from the movie/show catalog: audiobooks are audio, played by a simple
chapter player (a plain <audio> element + HTTP Range), not the HLS video engine.
No database — a cached filesystem scan. On top of that we:
  • parse a clean book title + series + volume number out of messy release folders,
  • fetch a real, modern portrait book cover (Open Library, then Google Books),
    falling back to embedded/folder art, then a generated spine,
  • group books into series Collections and per-author shelves.
"""
import os
import re
import json
import time
import hashlib
import threading
import subprocess
import tempfile
import shutil
import urllib.request
import urllib.parse

import config

AUDIO_EXT = (".m4b", ".mp3", ".m4a", ".flac", ".ogg", ".opus", ".aac")
IMG_EXT = (".jpg", ".jpeg", ".png", ".webp")
COVER_HINTS = ("cover", "folder", "front")
_CTYPE = {".m4b": "audio/mp4", ".m4a": "audio/mp4", ".mp3": "audio/mpeg",
          ".flac": "audio/flac", ".ogg": "audio/ogg", ".opus": "audio/ogg", ".aac": "audio/aac"}

# Release-name noise stripped from a folder name before parsing/searching.
_JUNK = re.compile(
    r"\[[^\]]*\]|\([^)]*\)|\{[^}]*\}|"
    r"-?\bWEB-?(SE|DL|RIP)?\b.*$|"
    r"\b(unabridged|unabr|abridged|audiobook|audio\s?book|m4b|mp3|flac|retail|remux|"
    r"\d{2,3}\s?kbps|\d{2,3}k|NMR|CRAV\w*|BonzoDog|PoF|iNT|read\s+by\s+.*|"
    r"narrated\s+by\s+.*|performed\s+by\s+.*|thanks\s+to\s+ops|dling\s+dying.*)\b", re.I)
# "Series NN - Title", "Bk 1 - Title", "01 - Title", "#3 Title", "Series 02-Title" …
_VOL = re.compile(
    r"^\s*(?P<series>.*?)\s*(?:\b(?:book|bk|vol|volume|part)\b\.?\s*|#)?0*(?P<num>\d{1,3})\s*[-–:.)]\s*(?P<title>.+)$",
    re.I)

_lock = threading.Lock()
_cache = {"books": [], "by_id": {}, "at": 0, "root": None}
_TTL = 600  # re-scan at most every 10 minutes

_ART_DIR = os.path.join(config.DATA_DIR, "ab_art")
_STATE_FILE = os.path.join(config.DATA_DIR, "ab_state.json")
_EMBED_DIR = os.path.join(tempfile.gettempdir(), "megaplex_ab_covers")
_UA = "Marquee/1.0 (self-hosted audiobook library)"

_state_lock = threading.Lock()
_state = None  # {bookId: {"src": remote|folder|embedded|none, "file": "<name>"|null}}


# ───────────────────────── helpers ─────────────────────────
def ctype_for(path):
    return _CTYPE.get(os.path.splitext(path)[1].lower(), "application/octet-stream")


def _natkey(s):
    return [int(t) if t.isdigit() else t.lower() for t in re.split(r"(\d+)", s)]


def _clean(s):
    s = _JUNK.sub(" ", s or "").replace("_", " ").replace(".", " ")
    return " ".join(s.split()).strip(" -–—:,") or (s or "").strip()


def _bid(path):
    return "ab-" + hashlib.md5(os.path.normpath(path).encode("utf-8", "ignore")).hexdigest()[:12]


def _parse(name):
    """(displayTitle, series|None, index|None) from a messy folder name."""
    cleaned = _clean(name)
    m = _VOL.match(cleaned)
    if m:
        series = (m.group("series") or "").strip(" -–—:,") or None
        idx = int(m.group("num"))
        title = m.group("title").strip(" -–—:,") or cleaned
        # a "series" that's really just the book title with a stray number → ignore
        if series and len(series) < 2:
            series = None
        return title, series, idx
    return cleaned, None, None


def loose_name(stem, folder_name):
    """A book file that sits straight in a folder: (title, author) from its own name. The part of
    "Title - Author" that repeats the folder's name is the author; a file named like its folder
    says nothing about who wrote it."""
    fold = _clean(folder_name)
    parts = [p.strip() for p in re.split(r"\s+[-–—]\s+", _clean(stem)) if p.strip()]
    rest = [p for p in parts if p.lower() != fold.lower()]
    if rest and len(rest) < len(parts):
        return " - ".join(rest), fold
    title = " - ".join(parts) or fold
    return title, (None if title.lower() == fold.lower() else fold)


_PLAIN = re.compile(r"^(?:track|part|pt|cd|disc|disk|chapter|ch|file|audio|book|e-?book|untitled)?\s*\d*$", re.I)


def plain_name(stem):
    """A file name that says nothing about the book ("01", "track 3", "book"): its folder names it."""
    return bool(_PLAIN.match(_clean(stem)))


_FFPROBE = None
_tags_seen = {}               # (path, size, mtime) -> {"title", "album", "artist"}


def _ffprobe():
    global _FFPROBE
    if _FFPROBE is None:
        local = os.path.join(os.path.dirname(os.path.abspath(__file__)), "bin", "ffprobe" + (".exe" if os.name == "nt" else ""))
        _FFPROBE = os.environ.get("MEGAPLEX_FFPROBE") or (local if os.path.isfile(local) else (shutil.which("ffprobe") or ""))
    return _FFPROBE


def _audio_tags(path):
    """The book's own details as written in the sound file: {"title", "album", "artist"}, any may
    be missing. Asked once per file; nothing at all when ffprobe is not there."""
    try:
        st = os.stat(path)
        key = (path, st.st_size, int(st.st_mtime))
    except Exception:
        return {}
    if key in _tags_seen:
        return _tags_seen[key]
    out = {}
    if _ffprobe():
        try:
            r = subprocess.run([_ffprobe(), "-v", "quiet", "-print_format", "json", "-show_entries", "format_tags", path],
                               capture_output=True, timeout=20, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            tags = (json.loads(r.stdout.decode("utf-8", "replace") or "{}").get("format") or {}).get("tags") or {}
            low = {str(k).lower(): " ".join(str(v).split()) for k, v in tags.items()}
            out = {"title": low.get("title") or "", "album": low.get("album") or "",
                   "artist": low.get("album_artist") or low.get("artist") or low.get("composer") or ""}
        except Exception:
            out = {}
    _tags_seen[key] = out
    return out


def _loose_book(folder_name, folder, names, f, alone):
    """One book that is a single sound file straight in a folder (Author/Book.m4b). Its title and
    author come from the file's own details, then from its name. `alone` = the only one in the
    folder, which keeps the id the folder had before."""
    path = os.path.join(folder, f)
    stem = os.path.splitext(f)[0]
    tags = _audio_tags(path)
    name_title, name_author = loose_name(stem, folder_name)
    ptitle, series, idx = _parse(name_title)
    title = tags.get("album") or tags.get("title") or ptitle
    author = tags.get("artist") or name_author
    try:
        sz = os.path.getsize(path)
    except Exception:
        sz = 0
    own = next((os.path.join(folder, n) for n in names if n.lower().endswith(IMG_EXT) and os.path.splitext(n)[0].lower() == stem.lower()), None)
    return {
        "id": _bid(folder if alone else path), "title": title, "author": _clean(author) if author else "Unknown",
        "series": series, "seriesIndex": idx, "searchTitle": title,
        "folder": folder, "cover_local": own or (_find_cover_local(folder, names) if alone else None),
        "tracks": [{"i": 0, "name": "Chapter 1", "file": f, "size": sz}], "trackCount": 1, "bytes": sz,
        "single": True, "summary": "",
    }


def _loose_books(folder_name, folder, names):
    """What the sound files straight in a top folder are. One file: that book. Several whole-book
    files (.m4b) that are clearly different books by the folder's author: one book each.
    Anything else is one book in chapters, named by its folder: None."""
    loose = sorted([f for f in names if f.lower().endswith(AUDIO_EXT)], key=_natkey)
    if len(loose) == 1:
        if plain_name(os.path.splitext(loose[0])[0]) and not _audio_tags(os.path.join(folder, loose[0])).get("album"):
            return None                              # "Book/01.mp3": the folder is the title, as before
        return [_loose_book(folder_name, folder, names, loose[0], True)]
    if loose and all(f.lower().endswith(".m4b") for f in loose):
        fold = _clean(folder_name).lower()
        albums = [(_audio_tags(os.path.join(folder, f)).get("album") or "").lower() for f in loose]
        named = [loose_name(os.path.splitext(f)[0], folder_name) for f in loose]
        by_tags = all(albums) and len(set(albums)) == len(albums)
        by_name = all(a and t.lower() != fold for t, a in named) and all(fold in _clean(os.path.splitext(f)[0]).lower() for f in loose)
        if by_tags or by_name:
            return [_loose_book(folder_name, folder, names, f, False) for f in loose]
    return None


def _find_cover_local(folder, names):
    imgs = [f for f in names if f.lower().endswith(IMG_EXT)]
    if not imgs:
        return None
    for hint in COVER_HINTS:
        for f in imgs:
            if hint in f.lower():
                return os.path.join(folder, f)
    try:
        imgs.sort(key=lambda f: os.path.getsize(os.path.join(folder, f)), reverse=True)
    except Exception:
        pass
    return os.path.join(folder, imgs[0])


def _audio_in(folder, names):
    direct = sorted([f for f in names if f.lower().endswith(AUDIO_EXT)], key=_natkey)
    if direct:
        return direct
    nested = []
    for d in sorted(names, key=_natkey):
        dp = os.path.join(folder, d)
        if os.path.isdir(dp):
            try:
                for f in sorted(os.listdir(dp), key=_natkey):
                    if f.lower().endswith(AUDIO_EXT):
                        nested.append(os.path.join(d, f))
            except Exception:
                pass
    return nested


def _make_book(author, folder_name, folder):
    try:
        names = os.listdir(folder)
    except Exception:
        return None
    audio = _audio_in(folder, names)
    if not audio:
        return None
    title, series, idx = _parse(folder_name)
    tracks = []
    total = 0
    for i, rel in enumerate(audio, 1):
        try:
            sz = os.path.getsize(os.path.join(folder, rel))
        except Exception:
            sz = 0
        total += sz
        tracks.append({"i": i - 1, "name": f"Chapter {i}", "file": rel, "size": sz})
    summary = ""
    for f in names:
        if f.lower().endswith((".nfo", ".txt")):
            try:
                if os.path.getsize(os.path.join(folder, f)) < 20000:
                    with open(os.path.join(folder, f), encoding="utf-8", errors="ignore") as fh:
                        txt = " ".join(fh.read().split())
                    if len(txt) > 40:
                        summary = txt[:600]
                        break
            except Exception:
                pass
    return {
        "id": _bid(folder), "title": title, "author": _clean(author) if author else "Unknown",
        "series": series, "seriesIndex": idx, "searchTitle": title,
        "folder": folder, "cover_local": _find_cover_local(folder, names),
        "tracks": tracks, "trackCount": len(tracks), "bytes": total,
        "single": len(tracks) == 1, "summary": summary,
    }


def _scan(root):
    books = []
    if not root or not os.path.isdir(root):
        return books
    try:
        authors = sorted(os.listdir(root), key=_natkey)
    except Exception:
        return books
    for author in authors:
        apath = os.path.join(root, author)
        if not os.path.isdir(apath):
            continue
        try:
            names = os.listdir(apath)
        except Exception:
            continue
        subdirs = [d for d in names if os.path.isdir(os.path.join(apath, d))]
        if any(f.lower().endswith(AUDIO_EXT) for f in names) and not subdirs:
            got = _loose_books(author, apath, names)       # Author/Book.m4b: the file is the book
            if got is not None:
                books.extend(got)
                continue
            b = _make_book(None, author, apath)
            if b:
                books.append(b)
            continue
        for title in sorted(subdirs, key=_natkey):
            b = _make_book(author, title, os.path.join(apath, title))
            if b:
                books.append(b)
    books.sort(key=lambda b: (b["author"].lower(), b["series"] or "", b["seriesIndex"] or 999, b["title"].lower()))
    return books


# ───────────────────────── cover state ─────────────────────────
def _load_state():
    global _state
    if _state is not None:
        return _state
    try:
        with open(_STATE_FILE, encoding="utf-8") as f:
            _state = json.load(f)
    except Exception:
        _state = {}
    return _state


def _save_state():
    try:
        os.makedirs(config.DATA_DIR, exist_ok=True)
        tmp = _STATE_FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(_state, f, indent=2)
        os.replace(tmp, _STATE_FILE)
    except Exception:
        pass


def _http_json(url, tries=2):
    """GET JSON with a light retry — Open Library 500s and Google Books 429s are
    common and usually clear on a second try a moment later."""
    last = None
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": _UA, "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=12) as r:
                return json.loads(r.read().decode("utf-8", "ignore"))
        except Exception as e:
            last = e
            if i + 1 < tries:
                time.sleep(1.5)
    raise last if last else RuntimeError("http failed")


def _download(url, dest):
    try:
        req = urllib.request.Request(url, headers={"User-Agent": _UA})
        with urllib.request.urlopen(req, timeout=20) as r:
            data = r.read()
        if len(data) < 2500:          # a blank/placeholder, not a real cover
            return False
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        with open(dest, "wb") as f:
            f.write(data)
        return True
    except Exception:
        return False


def _tnorm(t):
    """Title for matching: lowercase, no '(A Hunger Games Novel)'-style suffix or subtitle."""
    t = re.sub(r"\s*[\(\[].*?[\)\]]", "", (t or "").lower())
    t = t.split(":")[0]
    return re.sub(r"[^a-z0-9]+", " ", t).strip()


def _best_title(results, title, key):
    """Prefer the result whose title IS the book — not merely one that mentions it. Searching
    "The Hunger Games" returned "Sunrise on the Reaping (A Hunger Games Novel)" first, so Book 1
    wore Book 5's cover. Exact match first; otherwise the original order."""
    want = _tnorm(title)
    exact = [r for r in results if _tnorm(key(r)) == want]
    return exact + [r for r in results if r not in exact]


def _itunes_cover(title, author, entity="ebook"):
    """Apple's iTunes Search — retail ebook covers have the TITLE printed on them
    (portrait), unlike the textless painting editions Open Library often returns.
    No key, generous limits. entity=ebook (portrait) preferred; audiobook is square."""
    try:
        term = (title + " " + (author or "")).strip()
        qs = urllib.parse.urlencode({"term": term, "entity": entity, "media": "ebook" if entity == "ebook" else "audiobook", "limit": 5, "country": "US"})
        d = _http_json(f"https://itunes.apple.com/search?{qs}")
        for r in _best_title(d.get("results", []), title, lambda r: r.get("trackName") or r.get("collectionName") or ""):
            art = r.get("artworkUrl100") or r.get("artworkUrl60")
            if art:
                return art.replace("100x100bb", "600x600bb").replace("100x100", "600x600")
    except Exception:
        pass
    return None


def _openlibrary_cover(title, author):
    try:
        qs = urllib.parse.urlencode({"title": title, "author": author or "", "limit": 3,
                                     "fields": "cover_i,title,author_name"})
        data = _http_json(f"https://openlibrary.org/search.json?{qs}")
        for doc in _best_title(data.get("docs", []), title, lambda d: d.get("title") or ""):
            cid = doc.get("cover_i")
            if cid:
                return f"https://covers.openlibrary.org/b/id/{cid}-L.jpg?default=false"
    except Exception:
        pass
    return None


def _google_cover(title, author):
    try:
        q = f'intitle:"{title}"' + (f' inauthor:"{author}"' if author and author != "Unknown" else "")
        qs = urllib.parse.urlencode({"q": q, "maxResults": 5, "country": "US", "printType": "books"})
        data = _http_json(f"https://www.googleapis.com/books/v1/volumes?{qs}")
        for it in _best_title(data.get("items", []), title, lambda i: (i.get("volumeInfo", {}) or {}).get("title") or ""):
            links = (it.get("volumeInfo", {}) or {}).get("imageLinks") or {}
            url = links.get("thumbnail") or links.get("smallThumbnail")
            if url:
                url = url.replace("http://", "https://").replace("&edge=curl", "")
                url = re.sub(r"zoom=\d", "zoom=2", url)
                return url
    except Exception:
        pass
    return None


def cover_candidates(book, query=None):
    """A list of candidate cover images (Open Library + Google Books) for the cover
    picker. {url: full-res to save, thumb: smaller for display}. `query` overrides the
    search terms when the parsed title is wrong."""
    title = (query or book["searchTitle"]).strip()
    author = "" if query else book["author"]
    out, seen = [], set()
    # iTunes — titled retail covers (ebook = portrait, audiobook = square), shown first
    for entity in ("ebook", "audiobook"):
        try:
            qs = urllib.parse.urlencode({"term": (title + " " + author).strip(), "entity": entity, "limit": 6, "country": "US"})
            d = _http_json(f"https://itunes.apple.com/search?{qs}")
            for r in d.get("results", []):
                art = r.get("artworkUrl100") or r.get("artworkUrl60")
                if art:
                    big = art.replace("100x100bb", "600x600bb").replace("100x100", "600x600")
                    if big not in seen:
                        seen.add(big)
                        out.append({"url": big, "thumb": art})
        except Exception:
            pass
    # Open Library — several editions, large covers
    try:
        qs = urllib.parse.urlencode({"title": title, "author": author or "", "limit": 8,
                                     "fields": "cover_i,title,author_name"})
        data = _http_json(f"https://openlibrary.org/search.json?{qs}")
        for doc in data.get("docs", []):
            cid = doc.get("cover_i")
            if cid and cid not in seen:
                seen.add(cid)
                out.append({"url": f"https://covers.openlibrary.org/b/id/{cid}-L.jpg",
                            "thumb": f"https://covers.openlibrary.org/b/id/{cid}-M.jpg"})
    except Exception:
        pass
    # Google Books — a few more
    try:
        q = f'intitle:"{title}"' + (f' inauthor:"{author}"' if author and author != "Unknown" else "")
        qs = urllib.parse.urlencode({"q": q, "maxResults": 8, "country": "US", "printType": "books"})
        data = _http_json(f"https://www.googleapis.com/books/v1/volumes?{qs}")
        for it in data.get("items", []):
            links = (it.get("volumeInfo", {}) or {}).get("imageLinks") or {}
            url = links.get("thumbnail") or links.get("smallThumbnail")
            if url:
                url = url.replace("http://", "https://").replace("&edge=curl", "")
                big = re.sub(r"zoom=\d", "zoom=2", url)
                if big not in seen:
                    seen.add(big)
                    out.append({"url": big, "thumb": url})
    except Exception:
        pass
    return out[:18]


def set_cover(book_id, url):
    """Pin a chosen cover for a book. Downloads a web image, or selects the local
    folder/embedded art. Locks it so the background warm won't overwrite it."""
    refresh(_cache["root"])
    with _lock:
        book = _cache["by_id"].get(book_id)
    if not book:
        return {"ok": False, "error": "no such book"}
    st = _load_state()
    prev = st.get(book_id, {})
    ver = (prev.get("ver", 0) or 0) + 1
    if url == "__folder__" and book["cover_local"]:
        entry = {"src": "folder", "file": None, "locked": True, "ver": ver}
    elif url == "__embedded__":
        entry = {"src": "embedded", "file": None, "locked": True, "ver": ver}
    elif url.startswith("http") and _download(url, os.path.join(_ART_DIR, book_id + ".jpg")):
        entry = {"src": "remote", "file": book_id + ".jpg", "locked": True, "ver": ver}
    else:
        return {"ok": False, "error": "could not fetch image"}
    with _state_lock:
        st[book_id] = entry
        _save_state()
    return {"ok": True, "ver": ver}


def _resolve(book, force=False):
    """Decide this book's best cover and cache it. Prefers a real downloaded book
    cover (modern portrait art), then local folder art, then embedded art."""
    st = _load_state()
    if not force and book["id"] in st:
        return st[book["id"]]
    # 1) real book cover from the web — prefer sources that print the TITLE on the
    # cover (iTunes ebook, Google) over Open Library's often-textless art editions.
    title = book["searchTitle"]
    author = book["author"]
    url = (_itunes_cover(title, author, "ebook") or _google_cover(title, author)
           or _openlibrary_cover(title, author) or _itunes_cover(title, author, "audiobook"))
    if url and _download(url, os.path.join(_ART_DIR, book["id"] + ".jpg")):
        entry = {"src": "remote", "file": book["id"] + ".jpg"}
    elif book["cover_local"]:
        entry = {"src": "folder", "file": None}
    elif _embedded_cover(book):
        entry = {"src": "embedded", "file": None}
    else:
        entry = {"src": "none", "file": None}
    with _state_lock:
        st[book["id"]] = entry
        _save_state()
    return entry


# ───────────────────────── embedded art ─────────────────────────
_FFMPEG = None


def _ffmpeg():
    global _FFMPEG
    if _FFMPEG is None:
        _FFMPEG = shutil.which("ffmpeg") or ""
    return _FFMPEG


def _embedded_cover(book):
    if not book["tracks"] or not _ffmpeg():
        return None
    try:
        os.makedirs(_EMBED_DIR, exist_ok=True)
    except Exception:
        return None
    out = os.path.join(_EMBED_DIR, book["id"] + ".jpg")
    if os.path.isfile(out):
        return out if os.path.getsize(out) > 0 else None
    src = os.path.join(book["folder"], book["tracks"][0]["file"])
    for args in (["-an", "-vcodec", "copy"], ["-an", "-frames:v", "1"]):
        try:
            subprocess.run([_ffmpeg(), "-y", "-i", src, *args, out],
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=25)
        except Exception:
            pass
        if os.path.isfile(out) and os.path.getsize(out) > 0:
            return out
    try:
        open(out, "wb").close()   # mark "tried, none"
    except Exception:
        pass
    return None


# ───────────────────────── scan cache + warm ─────────────────────────
def _warm(books):
    def run():
        for b in books:
            # Only fetch for books we haven't resolved yet, and pace the requests so
            # Google Books / Open Library don't rate-limit (429) us.
            if b["id"] in _load_state():
                continue
            try:
                _resolve(b)
            except Exception:
                pass
            time.sleep(1.2)
    threading.Thread(target=run, daemon=True).start()


_rescan_busy = {"on": False}


def refresh(root, force=False):
    """The shelf. A scan walks a network share (3-5 s), and it used to run in front of whoever
    opened the page after the 10-minute mark. Now an old shelf is shown as it is and re-scanned
    behind; only the very first scan (or a forced one) waits."""
    with _lock:
        have = _cache["root"] == root and _cache["books"]
        if not force and have:
            if time.time() - _cache["at"] >= _TTL and not _rescan_busy["on"]:
                _rescan_busy["on"] = True

                def bg():
                    try:
                        _rescan(root)
                    except Exception:
                        pass
                    finally:
                        _rescan_busy["on"] = False
                threading.Thread(target=bg, daemon=True).start()
            return _cache["books"]
    return _rescan(root)


def _rescan(root):
    books = _scan(root)
    with _lock:
        _cache["books"] = books
        _cache["by_id"] = {b["id"]: b for b in books}
        _cache["at"] = time.time()
        _cache["root"] = root
    _warm(books)
    return books


# ───────────────────────── public shapes ─────────────────────────
def _cover_url(book_id):
    """Cover URL versioned by the downloaded file's mtime (or a user pick's ver) so a
    re-fetched/overridden cover always busts browser + CDN caches."""
    entry = _load_state().get(book_id, {}) or {}
    ver = entry.get("ver", 0)
    if not ver and entry.get("src") == "remote" and entry.get("file"):
        try:
            ver = int(os.path.getmtime(os.path.join(_ART_DIR, entry["file"])))
        except Exception:
            ver = 0
    return f"/ab/cover?id={book_id}" + (f"&v={ver}" if ver else "")


def _public(b):
    e = _load_state().get(b["id"], {}) or {}
    lg, bg = e.get("logo"), e.get("background")
    return {
        "id": b["id"], "title": b["title"], "author": b["author"],
        "series": b["series"], "seriesIndex": b["seriesIndex"],
        "cover": _cover_url(b["id"]),
        "logo": (None if lg == "__none__" else lg), "artBackground": (None if bg == "__none__" else bg),
        "trackCount": b["trackCount"], "single": b["single"], "bytes": b["bytes"],
        "summary": b.get("summary", ""),
    }


def _collections(books):
    groups = {}
    for b in books:
        if not b["series"]:
            continue
        key = (b["author"].lower(), b["series"].lower())
        g = groups.setdefault(key, {"name": b["series"], "author": b["author"], "books": []})
        g["books"].append(b)
    out = []
    for g in groups.values():
        if len(g["books"]) < 2:
            continue
        g["books"].sort(key=lambda b: (b["seriesIndex"] or 999, b["title"].lower()))
        cid = "abc-" + hashlib.md5((g["author"] + "|" + g["name"]).encode("utf-8", "ignore")).hexdigest()[:10]
        out.append({"id": cid, "name": g["name"], "author": g["author"],
                    "count": len(g["books"]), "books": g["books"]})
    out.sort(key=lambda c: -c["count"])
    return out


def _shelves(books):
    by = {}
    for b in books:
        by.setdefault(b["author"], []).append(b)
    shelves = []
    for author, bks in by.items():
        bks = sorted(bks, key=lambda b: (b["series"] or "", b["seriesIndex"] or 999, b["title"].lower()))
        shelves.append({"author": author, "count": len(bks), "books": bks})
    shelves.sort(key=lambda s: (-s["count"], s["author"].lower()))
    return shelves


def listing(root):
    """Rich bookshelf payload: a featured book, collections (series), author shelves."""
    books = refresh(root)
    collections = _collections(books)
    shelves = _shelves(books)
    featured = None
    if collections:
        featured = collections[0]["books"][0]
    elif books:
        featured = books[0]
    return {
        "count": len(books),
        "featured": _public(featured) if featured else None,
        "collections": [{"id": c["id"], "name": c["name"], "author": c["author"], "count": c["count"],
                         "covers": [_cover_url(b["id"]) for b in c["books"][:4]],
                         "books": [_public(b) for b in c["books"]]} for c in collections],
        "shelves": [{"author": s["author"], "count": s["count"],
                     "books": [_public(b) for b in s["books"]]} for s in shelves],
        "books": [_public(b) for b in books],
    }


def collection(root, coll_id):
    books = refresh(root)
    for c in _collections(books):
        if c["id"] == coll_id:
            return {"id": c["id"], "name": c["name"], "author": c["author"], "count": c["count"],
                    "covers": [_cover_url(b["id"]) for b in c["books"][:5]],
                    "books": [_public(b) for b in c["books"]]}
    return None


def get(root, book_id):
    refresh(root)
    with _lock:
        b = _cache["by_id"].get(book_id)
    if not b:
        return None
    d = _public(b)
    d["tracks"] = [{"i": t["i"], "name": t["name"],
                    "url": f"/ab/stream?id={book_id}&i={t['i']}"} for t in b["tracks"]]
    # sibling books in the same series, for "up next in the series"
    if b["series"]:
        sibs = [x for x in _cache["by_id"].values()
                if x["series"] and x["series"].lower() == b["series"].lower()
                and x["author"].lower() == b["author"].lower()]
        sibs.sort(key=lambda x: (x["seriesIndex"] or 999, x["title"].lower()))
        d["seriesBooks"] = [_public(x) for x in sibs]
    return d


def track_path(root, book_id, i):
    refresh(root)
    with _lock:
        b = _cache["by_id"].get(book_id)
    if not b or i < 0 or i >= len(b["tracks"]):
        return None
    return os.path.join(b["folder"], b["tracks"][i]["file"])


def cover_path(root, book_id):
    refresh(root)
    with _lock:
        b = _cache["by_id"].get(book_id)
    if not b:
        return None
    entry = _resolve(b)
    if entry["src"] == "remote" and entry["file"]:
        p = os.path.join(_ART_DIR, entry["file"])
        if os.path.isfile(p):
            return p
    if b["cover_local"] and os.path.isfile(b["cover_local"]):
        return b["cover_local"]
    return _embedded_cover(b)
