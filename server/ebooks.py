"""Ebook library — an <Author>/<Title>/<book>.epub folder tree, read in the
in-browser paginated e-reader (epub.js on the client).

Like the audiobook module but for a single .epub per book. Metadata and the
cover come from the epub itself (its OPF + embedded cover image); a clean title
+ series are parsed from the folder name, and a web cover is a fallback. No
database — a cached filesystem scan. Reuses the audiobook module's shared
parsing + web-cover helpers.
"""
import os
import time
import json
import hashlib
import threading
import zipfile
import urllib.parse
import xml.etree.ElementTree as ET

import config
import audiobooks as ab   # shared helpers: _clean, _parse, _natkey, web covers, _download

EBOOK_EXT = (".epub",)   # epub.js reads epub; azw3/mobi aren't browser-readable
_IMG_EXT = (".jpg", ".jpeg", ".png", ".webp", ".gif")

_lock = threading.Lock()
_cache = {"books": [], "by_id": {}, "at": 0, "root": None}
_TTL = 600

_ART_DIR = os.path.join(config.DATA_DIR, "ebook_art")
_STATE_FILE = os.path.join(config.DATA_DIR, "ebook_state.json")
_state_lock = threading.Lock()
_state = None


def _bid(path):
    return "eb-" + hashlib.md5(os.path.normpath(path).encode("utf-8", "ignore")).hexdigest()[:12]


# ───────────────────────── epub metadata + cover ─────────────────────────
def _opf_path(z):
    try:
        root = ET.fromstring(z.read("META-INF/container.xml"))
        rf = root.find(".//{urn:oasis:names:tc:opendocument:xmlns:container}rootfile")
        return rf.get("full-path") if rf is not None else None
    except Exception:
        return None


def _epub_meta(path):
    """(title, author, cover_zip_name) read from the epub's OPF. Any may be None."""
    title = author = cover_href = None
    try:
        with zipfile.ZipFile(path) as z:
            opf = _opf_path(z)
            if not opf:
                return None, None, None
            o = ET.fromstring(z.read(opf))
            dc = "{http://purl.org/dc/elements/1.1/}"
            opfns = "{http://www.idpf.org/2007/opf}"
            t = o.find(".//" + dc + "title")
            if t is not None and t.text:
                title = t.text.strip()
            a = o.find(".//" + dc + "creator")
            if a is not None and a.text:
                author = a.text.strip()
            # cover image: <meta name="cover" content="ID"> → manifest item href,
            # else a manifest item with properties="cover-image", else id/href ~ "cover".
            coverid = None
            for m in o.iter(opfns + "meta"):
                if m.get("name") == "cover":
                    coverid = m.get("content")
            items = list(o.iter(opfns + "item"))
            if coverid:
                for it in items:
                    if it.get("id") == coverid and (it.get("media-type") or "").startswith("image"):
                        cover_href = it.get("href")
            if not cover_href:
                for it in items:
                    if "cover-image" in (it.get("properties") or ""):
                        cover_href = it.get("href"); break
            if not cover_href:
                for it in items:
                    mt = it.get("media-type") or ""
                    href = it.get("href") or ""
                    if mt.startswith("image") and "cover" in (it.get("id", "") + href).lower():
                        cover_href = href; break
            if cover_href:
                cover_href = urllib.parse.unquote(cover_href)
                base = os.path.dirname(opf)
                cover_href = os.path.normpath(os.path.join(base, cover_href)).replace("\\", "/")
    except Exception:
        pass
    return title, author, cover_href


def _extract_cover(path, book_id):
    """Pull the embedded cover image out of the epub into ebook_art/. Returns the
    cached path, or None."""
    _, _, href = _epub_meta(path)
    try:
        os.makedirs(_ART_DIR, exist_ok=True)
        with zipfile.ZipFile(path) as z:
            name = None
            if href:
                names = z.namelist()
                if href in names:
                    name = href
                else:  # match by basename, case-insensitive
                    bn = os.path.basename(href).lower()
                    name = next((n for n in names if n.lower().endswith(bn)), None)
            if not name:  # last resort: the largest image in the zip
                imgs = [n for n in z.namelist() if n.lower().endswith(_IMG_EXT)]
                imgs.sort(key=lambda n: z.getinfo(n).file_size, reverse=True)
                name = imgs[0] if imgs else None
            if not name:
                return None
            data = z.read(name)
        if len(data) < 1000:
            return None
        ext = os.path.splitext(name)[1].lower()
        out = os.path.join(_ART_DIR, book_id + (".png" if ext == ".png" else ".jpg"))
        with open(out, "wb") as f:
            f.write(data)
        return out
    except Exception:
        return None


# ───────────────────────── scan ─────────────────────────
def _pick_epub(folder):
    """The main .epub in a book folder (shallow, then one level down for Part dirs)."""
    try:
        names = os.listdir(folder)
    except Exception:
        return None
    epubs = sorted([f for f in names if f.lower().endswith(EBOOK_EXT)], key=ab._natkey)
    if epubs:
        return os.path.join(folder, epubs[0])
    for d in sorted(names, key=ab._natkey):
        dp = os.path.join(folder, d)
        if os.path.isdir(dp):
            sub = sorted([f for f in os.listdir(dp) if f.lower().endswith(EBOOK_EXT)], key=ab._natkey)
            if sub:
                return os.path.join(dp, sub[0])
    return None


def _make_book(author, folder_name, folder):
    epub = _pick_epub(folder)
    if not epub:
        return None
    # The folder name parses to a clean title + series + volume; the epub's own
    # dc:title is often a messy "Series N - Full Thing", so use it only for author
    # (dc:creator is reliable) and as a fallback when there's no folder author.
    title, series, idx = ab._parse(folder_name)
    _, ma, _ = _epub_meta(epub)
    author = ma or author
    return {
        "id": _bid(epub), "title": title, "author": ab._clean(author) if author else "Unknown",
        "series": series, "seriesIndex": idx, "searchTitle": title,
        "folder": folder, "epub": epub,
        "bytes": (os.path.getsize(epub) if os.path.isfile(epub) else 0),
    }


def _loose_book(folder_name, folder, f):
    """An .epub that sits straight in a top folder (Author/Book.epub). The title is the book's own
    (its details), then its file name; the folder is the author unless the book says otherwise."""
    epub = os.path.join(folder, f)
    name_title, name_author = ab.loose_name(os.path.splitext(f)[0], folder_name)
    ptitle, series, idx = ab._parse(name_title)
    mt, ma, _ = _epub_meta(epub)
    if not (mt or "").strip() and ab.plain_name(os.path.splitext(f)[0]):
        return _make_book(None, folder_name, folder)   # "Title/book.epub" with no details: the folder names it
    title = " ".join((mt or "").split()) or ptitle
    author = ma or name_author
    return {
        "id": _bid(epub), "title": title, "author": ab._clean(author) if author else "Unknown",
        "series": series, "seriesIndex": idx, "searchTitle": title,
        "folder": folder, "epub": epub,
        "bytes": (os.path.getsize(epub) if os.path.isfile(epub) else 0),
    }


def _scan(root):
    books = []
    if not root or not os.path.isdir(root):
        return books
    try:
        authors = sorted(os.listdir(root), key=ab._natkey)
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
        if any(f.lower().endswith(EBOOK_EXT) for f in names) and not subdirs:
            for f in sorted([f for f in names if f.lower().endswith(EBOOK_EXT)], key=ab._natkey):
                b = _loose_book(author, apath, f)          # each file is a book; the folder is not its title
                if b and b["id"] not in {x["id"] for x in books}:
                    books.append(b)
            continue
        for title in sorted(subdirs, key=ab._natkey):
            b = _make_book(author, title, os.path.join(apath, title))
            if b:
                books.append(b)
        for f in sorted([f for f in names if f.lower().endswith(EBOOK_EXT)], key=ab._natkey):
            b = _loose_book(author, apath, f)              # a book file beside the author's book folders
            if b and b["id"] not in {x["id"] for x in books}:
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


def _resolve(book, force=False):
    """Cover for a book: the epub's own embedded cover first (exact + offline), then a
    web retail cover, else none."""
    st = _load_state()
    if not force and book["id"] in st:
        return st[book["id"]]
    out = _extract_cover(book["epub"], book["id"])
    if out:
        entry = {"src": "epub", "file": os.path.basename(out)}
    else:
        url = (ab._itunes_cover(book["searchTitle"], book["author"], "ebook")
               or ab._google_cover(book["searchTitle"], book["author"])
               or ab._openlibrary_cover(book["searchTitle"], book["author"]))
        if url and ab._download(url, os.path.join(_ART_DIR, book["id"] + ".jpg")):
            entry = {"src": "remote", "file": book["id"] + ".jpg"}
        else:
            entry = {"src": "none", "file": None}
    with _state_lock:
        st[book["id"]] = entry
        _save_state()
    return entry


def _warm(books):
    def run():
        for b in books:
            if b["id"] in _load_state():
                continue
            try:
                _resolve(b)
            except Exception:
                pass
            time.sleep(0.05)   # local extraction is cheap; tiny pace for the rare web call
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


def _cover_url(book_id):
    entry = _load_state().get(book_id, {}) or {}
    ver = entry.get("ver", 0)
    if not ver and entry.get("file"):
        try:
            ver = int(os.path.getmtime(os.path.join(_ART_DIR, entry["file"])))
        except Exception:
            ver = 0
    return f"/ebook/cover?id={book_id}" + (f"&v={ver}" if ver else "")


def _public(b):
    e = _load_state().get(b["id"], {}) or {}
    lg, bg = e.get("logo"), e.get("background")
    return {
        "id": b["id"], "title": b["title"], "author": b["author"],
        "series": b["series"], "seriesIndex": b["seriesIndex"],
        "cover": _cover_url(b["id"]), "bytes": b["bytes"],
        "logo": (None if lg == "__none__" else lg), "artBackground": (None if bg == "__none__" else bg),
    }


def _collections(books):
    groups = {}
    for b in books:
        if not b["series"]:
            continue
        g = groups.setdefault((b["author"].lower(), b["series"].lower()),
                              {"name": b["series"], "author": b["author"], "books": []})
        g["books"].append(b)
    out = []
    for g in groups.values():
        if len(g["books"]) < 2:
            continue
        g["books"].sort(key=lambda b: (b["seriesIndex"] or 999, b["title"].lower()))
        cid = "ebc-" + hashlib.md5((g["author"] + "|" + g["name"]).encode("utf-8", "ignore")).hexdigest()[:10]
        out.append({"id": cid, "name": g["name"], "author": g["author"], "count": len(g["books"]), "books": g["books"]})
    out.sort(key=lambda c: -c["count"])
    return out


def _shelves(books):
    by = {}
    for b in books:
        by.setdefault(b["author"], []).append(b)
    shelves = [{"author": a, "count": len(bs),
                "books": sorted(bs, key=lambda b: (b["series"] or "", b["seriesIndex"] or 999, b["title"].lower()))}
               for a, bs in by.items()]
    shelves.sort(key=lambda s: (-s["count"], s["author"].lower()))
    return shelves


def listing(root):
    books = refresh(root)
    cols = _collections(books)
    featured = (cols[0]["books"][0] if cols else (books[0] if books else None))
    return {
        "count": len(books),
        "featured": _public(featured) if featured else None,
        "collections": [{"id": c["id"], "name": c["name"], "author": c["author"], "count": c["count"],
                         "covers": [_cover_url(b["id"]) for b in c["books"][:4]],
                         "books": [_public(b) for b in c["books"]]} for c in cols],
        "shelves": [{"author": s["author"], "count": s["count"], "books": [_public(b) for b in s["books"]]} for s in _shelves(books)],
        "books": [_public(b) for b in books],
    }


def collection(root, coll_id):
    for c in _collections(refresh(root)):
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
    d["file"] = f"/ebook/file?id={book_id}"
    if b["series"]:
        sibs = [x for x in _cache["by_id"].values()
                if x["series"] and x["series"].lower() == b["series"].lower() and x["author"].lower() == b["author"].lower()]
        sibs.sort(key=lambda x: (x["seriesIndex"] or 999, x["title"].lower()))
        d["seriesBooks"] = [_public(x) for x in sibs]
    return d


def epub_path(root, book_id):
    refresh(root)
    with _lock:
        b = _cache["by_id"].get(book_id)
    return b["epub"] if b else None


def cover_path(root, book_id):
    refresh(root)
    with _lock:
        b = _cache["by_id"].get(book_id)
    if not b:
        return None
    entry = _resolve(b)
    if entry.get("file"):
        p = os.path.join(_ART_DIR, entry["file"])
        if os.path.isfile(p):
            return p
    return None


def cover_candidates(book, query=None):
    return ab.cover_candidates(book, query)


def set_cover(book_id, url):
    refresh(_cache["root"])
    with _lock:
        b = _cache["by_id"].get(book_id)
    if not b:
        return {"ok": False, "error": "no such book"}
    st = _load_state()
    ver = (st.get(book_id, {}).get("ver", 0) or 0) + 1
    if url == "__epub__":
        out = _extract_cover(b["epub"], book_id)
        if not out:
            return {"ok": False, "error": "no embedded cover"}
        entry = {"src": "epub", "file": os.path.basename(out), "locked": True, "ver": ver}
    elif url.startswith("http") and ab._download(url, os.path.join(_ART_DIR, book_id + ".jpg")):
        entry = {"src": "remote", "file": book_id + ".jpg", "locked": True, "ver": ver}
    else:
        return {"ok": False, "error": "could not fetch image"}
    with _state_lock:
        st[book_id] = entry
        _save_state()
    return {"ok": True, "ver": ver}
