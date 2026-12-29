"""Storage autopilot — suggestions for what to clear when the drives are nearly full.

Studio's "Storage autopilot" page reads from here. app.py hands in its own helpers once
(see `configure`); nothing here reads a key, and nothing here ever prints one.

WHAT THIS MODULE MAY DO TO A FILE — the whole list:

  · "Move to holding": rename the file into  <same drive>\\_Marquee Holding\\<date>\\<its old
    path>.  A rename on one drive is instant, moves no data and is undone by renaming it
    back. Every move is written to a ledger first, so "Put it back" restores the exact
    original path. Moving to holding frees NO space by itself — that is the point.
  · "Put it back": the reverse rename.
  · "Empty holding": the only code here that removes anything, and only things already in
    a holding folder, only by ledger id, only with the typed phrase. It is a separate
    owner action; nothing else in this file calls it.

Nothing here writes to Plex. The only thing it ever tells Sonarr/Radarr is "stop
monitoring" (before a move, so the arr does not download the title again) and "monitor
again" (when it is put back).

The drives are USB and slow, so nothing here walks a folder inside a request. One
background thread does the scan, throttled, and saves the result under config.DATA_DIR.
Sizes, resolutions and audio languages come from Plex's own index (one cheap list call
per library); the folder walk is only for what Plex cannot see: zero-byte files, samples,
download leftovers, empty folders, and copies sitting outside every library.

On a server that runs without Plex the films AND the series come from Marquee's own catalog
(the items and episodes it indexed from the folders) and who watched what comes from its own
play log. The rules are the same ones. Two things are stricter there, never looser: a series
is left out altogether when any episode the catalog lists was not found on disk in this scan
(a drive that dropped off can make a folder look empty), and the audio language of a copy is
not known, so duplicates always say "check language" and the owner picks.
"""
import hashlib, json, os, re, shutil, sqlite3, stat, threading, time

import config

_D = {}                         # helpers handed in by app.py
_LOCK = threading.RLock()       # guards _ST, _SCAN, pins, ledger
_ST = {"running": False, "phase": "", "done": 0, "total": 0, "startedAt": 0, "finishedAt": 0,
       "error": "", "stop": False}
_SCAN = {"loaded": False, "v": None, "index": None}

HOLD_DIR = "_Marquee Holding"
PAGE = 30
THROTTLE = 0.003                # seconds slept per folder read during the walk
MAX_BATCH = 400                 # files per "move to holding" call
STALE_SCAN = 7 * 86400          # a scan older than this cannot be acted on
QUIET = 15 * 60                 # a file changed in the last 15 minutes is left alone
DAY = 86400
IDLE_DAYS, KIDS_IDLE_DAYS, NEW_DAYS, NEVER_DAYS = 365, 548, 183, 730
LOW_RATING = 6.0
EMPTY_PHRASE = "DELETE FOREVER"

VIDEO_EXT = {".mkv", ".mp4", ".avi", ".m4v", ".mov", ".wmv", ".ts", ".mpg", ".mpeg", ".webm", ".flv", ".m2ts",
             ".divx", ".vob", ".ogm", ".ogv", ".3gp", ".asf", ".iso"}
LEFTOVER_EXT = {".part", ".!qb"}
SKIP_DIRS = {HOLD_DIR.lower(), "$recycle.bin", "system volume information"}
EXTRA_DIRS = {"featurettes", "extras", "behind the scenes", "deleted scenes", "trailers", "interviews",
              "shorts", "other", "scenes", "sample", "samples", "subs", "subtitles"}
_SAMPLE_RX = re.compile(r"(^|[^a-z])sample([^a-z]|$)", re.I)
_SXE_RX = re.compile(r"[Ss](\d{1,2})[ ._-]?[Ee](\d{1,3})")
_YEAR_RX = re.compile(r"^(.*?)[\s(\[]*\b((?:19|20)\d{2})\b")
_AUTO_ROWS = re.compile(r"(^trending$|^coming soon$|roulette$)", re.I)
_RES_RANK = {"4k": 5, "2.7k": 4, "1080": 3, "720": 2, "576": 1, "480": 1, "sd": 0}
_ROMAN = {"ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x"}

CATS = [
    {"id": "duplicates", "label": "Exact duplicates", "confidence": "high", "action": True,
     "rule": "The same film or episode is on disk more than once. The copy to keep is chosen by a "
             "fixed rule: higher resolution first, then the higher bitrate, then the copy on the "
             "drive with more free space. If only one copy has English audio, or a copy's audio "
             "language is not known, nothing is chosen for you — it says \"check language\" and "
             "you pick. The same goes when the copies run to different lengths, because one may "
             "be a copy that was cut off. Hard links (one file under two names) are left out: "
             "clearing one frees nothing."},
    {"id": "watched", "label": "Watched and done", "confidence": "medium", "action": True,
     "rule": "Films that everyone in the household who watches films has finished, and series "
             "someone has watched all the way through, with no play by anyone in the last 12 "
             "months. Left out: anything on anyone's watchlist, favourites or lists, anything in a "
             "Universe or collection, and anything added in the last 6 months. Kids' titles get "
             "rewatched, so they only appear after 18 months with no play at all."},
    {"id": "never", "label": "Never played", "confidence": "low", "action": True,
     "rule": "Owned for 2 years or more, never played by anyone as far back as the play record "
             "goes, and rated below 6 out of 10. This is a weaker signal than the others — the "
             "play record may be younger than the file. Watchlists, lists, Universes and "
             "collections are left out."},
    {"id": "oversized", "label": "Oversized", "confidence": "info", "action": False,
     "rule": "Files more than four times bigger per hour than is typical in this library for the "
             "same resolution (a 60 GB remux of a comedy). Nothing can be moved from here: it "
             "only points you to the title so you can pick a smaller release, which replaces the "
             "big one."},
    {"id": "junk", "label": "Junk", "confidence": "high", "action": True,
     "rule": "Video files that are 0 bytes (failed copies), sample clips, download leftovers "
             "(.part and .!qB files untouched for a week) and title folders with nothing in them."},
]
_CAT = {c["id"]: c for c in CATS}


def configure(**deps):
    """plex(path, **params) -> ElementTree (GET only) · folders() -> [library folder] ·
    arrs [(name, base, 'movie'|'tv', cfgkey)] · key(cfgkey) -> api key · get(url, headers,
    timeout) · put(url, body, headers) · universes() -> [universe dict] · userdata() -> dict.
    Tests may also pass data_dir, catalog_db, playlog_db, extra_roots (bool), hold_root."""
    _D.update(deps)


# ── small helpers ─────────────────────────────────────────────────────────────
def _data(name):
    return os.path.join(_D.get("data_dir") or config.DATA_DIR, name)


def _np(p):
    return os.path.normcase(os.path.normpath(p or ""))


def _fid(path):
    return hashlib.sha1(_np(path).encode("utf-8", "replace")).hexdigest()[:16]


def _drive(path):
    return os.path.splitdrive(os.path.abspath(path))[0]


def _drive_root(path):
    if os.name != "nt":
        # No drive letters here: the "drive" is the disk the file is mounted from, so the holding
        # folder sits on the same disk and a move into it is a rename, not a copy across disks.
        p = os.path.realpath(path)
        while p != os.sep and not os.path.ismount(p):
            p = os.path.dirname(p)
        return p if p.endswith(os.sep) else p + os.sep
    return _drive(path) + os.sep


def _lp(path):
    """The long-path form Windows needs past ~250 characters."""
    if os.name != "nt" or len(path) < 240 or path.startswith("\\\\?\\"):
        return path
    return ("\\\\?\\UNC\\" + path[2:]) if path.startswith("\\\\") else ("\\\\?\\" + path)


def _err(e):
    return (str(e) or type(e).__name__)[:160]


def _ntitle(s):
    return re.sub(r"[^a-z0-9 ]", "", (s or "").lower()).strip()


def _member_match(p, nt):
    """Same test the Universes code uses: does title `nt` belong to franchise pattern `p`?"""
    if not p:
        return False
    if nt == p:
        return True
    if nt.startswith(p):
        rest = nt[len(p):]
        if not rest:
            return True
        if rest[0].isalnum():
            return False
        if " " in p:
            return True
        nxt = rest.strip().split(" ")[0] if rest.strip() else ""
        return nxt.isdigit() or nxt in _ROMAN
    return bool(" " in p and re.search(r"(?:^|\s)" + re.escape(p) + r"(?:\s|$)", nt))


def _load(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default


def _save(path, obj):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False)
    os.replace(tmp, path)


def _day(ts):
    return time.strftime("%Y-%m-%d", time.localtime(ts)) if ts else ""


def _nice(n):
    n = float(n or 0)
    if n >= 1e12:
        return f"{n / 1e12:.2f} TB"
    if n >= 1e9:
        return f"{n / 1e9:.1f} GB"
    if n >= 1e6:
        return f"{n / 1e6:.0f} MB"
    return f"{int(n)} bytes"


def _is_reparse(path):
    """A link or junction — never followed and never moved."""
    try:
        st = os.lstat(_lp(path))
    except OSError:
        return False
    return stat.S_ISLNK(st.st_mode) or bool(getattr(st, "st_file_attributes", 0) & 0x400)


def _drive_type(root):
    try:
        import ctypes
        return ctypes.windll.kernel32.GetDriveTypeW(ctypes.c_wchar_p(root))   # 4 = network
    except Exception:
        return 0


def _volume_label(root):
    try:
        import ctypes
        buf = ctypes.create_unicode_buffer(261)
        ctypes.windll.kernel32.GetVolumeInformationW(ctypes.c_wchar_p(root), buf, 261, None, None, None, None, 0)
        return (buf.value or "").strip()
    except Exception:
        return ""


def _int(v, d=0):
    try:
        return int(float(v))
    except (TypeError, ValueError):
        return d


# ── pins ("Keep forever") ─────────────────────────────────────────────────────
def _pins():
    return _load(_data("autopilot_pins.json"), {})


def pin(key, on=True, title=""):
    key = str(key or "")
    if not key:
        return {"ok": False, "error": "Nothing to keep."}
    with _LOCK:
        p = _pins()
        if on:
            p[key] = {"title": str(title or "")[:300], "at": int(time.time())}
        else:
            p.pop(key, None)
        _save(_data("autopilot_pins.json"), p)
    return {"ok": True, "pinned": bool(on), "count": len(p)}


# ── the ledger of what is in holding ──────────────────────────────────────────
def _ledger():
    return _load(_data("autopilot_holding.json"), [])


def _ledger_save(rows):
    _save(_data("autopilot_holding.json"), rows)


def _held_paths(rows=None):
    return {_np(r["src"]) for r in (rows if rows is not None else _ledger()) if r.get("state") == "held"}


# ── reading what we know (all read-only) ──────────────────────────────────────
def _ro(path):
    c = sqlite3.connect("file:" + path.replace("\\", "/") + "?mode=ro", uri=True, timeout=10)
    c.row_factory = sqlite3.Row
    return c


def _catalog_db():
    if "catalog_db" in _D:
        return _D["catalog_db"]
    import catalog
    return catalog.DB_PATH


def _playlog_db():
    if "playlog_db" in _D:
        return _D["playlog_db"]
    import playlog
    return playlog.DB_PATH


def _catalog_rows():
    """({rk: row}, [(collection title, [member rk])]) from Marquee's own catalog."""
    rows, colls = {}, []
    p = _catalog_db()
    if not p or not os.path.isfile(p):
        return rows, colls
    try:
        c = _ro(p)
        for r in c.execute("SELECT rk, section, kind, title, year, tmdb, tvdb, rating, content_rating, duration,"
                           " added_at, poster, file, video_codec, resolution FROM items"):
            rows[str(r["rk"])] = dict(r)
        for r in c.execute("SELECT title, members FROM collections"):
            try:
                colls.append((r["title"] or "", [str(x) for x in json.loads(r["members"] or "[]")]))
            except Exception:
                pass
        c.close()
    except Exception:
        pass
    return rows, colls


def _catalog_episodes():
    """{show rk: [episode row]} from Marquee's own catalog (the episodes it indexed itself)."""
    out = {}
    p = _catalog_db()
    if not p or not os.path.isfile(p):
        return out
    try:
        c = _ro(p)
        for r in c.execute("SELECT id, show_rk, season, episode, title, duration, file, size, added_at FROM episodes"):
            if r["file"] and r["show_rk"]:
                out.setdefault(str(r["show_rk"]), []).append(dict(r))
        c.close()
    except Exception:
        pass
    return out


def _own_libs():
    """The libraries of a server that runs without Plex, as app.py describes them:
    [{"kind": "movie"|"show", "name", "kids", "sections": [id], "folders": [path]}].
    Empty on a Plex-backed server, where Plex's own list is used."""
    if config.get("plex_token") or not _D.get("own_libs"):
        return []
    try:
        return [l for l in _D["own_libs"]() if isinstance(l, dict)]
    except Exception:
        return []


def _guid(el, scheme):
    for g in el.findall("Guid"):
        gid = g.get("id") or ""
        if gid.startswith(scheme + "://"):
            return gid.split("://", 1)[1]
    return ""


def _copies(video, section):
    """One entry per version Plex holds of this film or episode."""
    out = []
    for m in video.findall("Media"):
        files = [{"path": p.get("file"), "size": _int(p.get("size")), "part": p.get("id")}
                 for p in m.findall("Part") if p.get("file")]
        if not files:
            continue
        out.append({"files": files, "size": sum(f["size"] for f in files),
                    "res": (m.get("videoResolution") or "").lower(), "codec": m.get("videoCodec") or "",
                    "bitrate": _int(m.get("bitrate")), "dur": _int(m.get("duration") or video.get("duration")),
                    "rk": video.get("ratingKey"), "section": section, "inPlex": True, "langs": None})
    return out


def _new_title(key, kind, el, kids, cat):
    rk = el.get("ratingKey")
    row = cat.get(str(rk)) or {}
    rating = el.get("audienceRating") or el.get("rating") or row.get("rating")
    try:
        rating = float(rating) if rating not in (None, "") else None
    except (TypeError, ValueError):
        rating = None
    return {"key": key, "kind": kind, "title": el.get("title") or row.get("title") or "", "year": _int(el.get("year")) or None,
            "rks": [rk], "kids": kids, "rating": rating, "added": _int(el.get("addedAt")) or None,
            "addedMax": _int(el.get("addedAt")) or None, "views": _int(el.get("viewCount")),
            "lastViewed": _int(el.get("lastViewedAt")), "inprog": bool(_int(el.get("viewOffset"))),
            "copies": [], "eps": {}, "dur": _int(el.get("duration")), "section": ""}


def _merge(a, b):
    a["rks"] += [r for r in b["rks"] if r not in a["rks"]]
    a["kids"] = a["kids"] or b["kids"]
    a["rating"] = a["rating"] if a["rating"] is not None else b["rating"]
    a["added"] = min(x for x in (a["added"], b["added"]) if x) if (a["added"] or b["added"]) else None
    a["addedMax"] = max(a["addedMax"] or 0, b["addedMax"] or 0) or None
    a["views"] += b["views"]
    a["lastViewed"] = max(a["lastViewed"], b["lastViewed"])
    a["inprog"] = a["inprog"] or b["inprog"]
    a["copies"] += b["copies"]
    for ek, e in b["eps"].items():
        mine = a["eps"].setdefault(ek, {"rks": [], "copies": [], "title": e.get("title") or ""})
        mine["rks"] += e["rks"]
        mine["copies"] += e["copies"]


def _read_plex(cat, note):
    """{title key: title} for every film and series, with every version's path and size.
    Read-only list calls; no file is touched."""
    plex = _D.get("plex")
    titles, rk2key, roots = {}, {}, []
    if not plex:
        return titles, rk2key, roots
    if not config.get("plex_token"):                 # no Plex on this server: nothing was asked, nothing failed
        return titles, rk2key, roots                 # (films and series come from Marquee's own catalog)
    try:
        sections = [d for d in plex("/library/sections").findall("Directory")]
    except Exception as e:
        note(f"Plex did not answer ({_err(e)}), so only films the catalog knows were looked at; series were skipped.")
        return titles, rk2key, roots
    for d in sections:
        skey, stype, sname = d.get("key"), d.get("type"), d.get("title") or ""
        if stype not in ("movie", "show"):
            continue
        kids = bool(re.search(r"kid|famil", sname, re.I))
        for loc in d.findall("Location"):
            if loc.get("path"):
                roots.append({"path": loc.get("path"), "kind": stype, "section": sname, "kids": kids, "library": True})
        _progress(f"Reading {sname}")
        try:
            if stype == "movie":
                for v in plex(f"/library/sections/{skey}/all", type=1, includeGuids=1).findall("Video"):
                    tmdb = _guid(v, "tmdb") or (cat.get(v.get("ratingKey")) or {}).get("tmdb")
                    key = f"m:{tmdb}" if tmdb else f"m:rk{v.get('ratingKey')}"
                    t = _new_title(key, "movie", v, kids, cat)
                    t["copies"] = _copies(v, sname)
                    t["section"] = sname
                    rk2key[v.get("ratingKey")] = key
                    if key in titles:
                        _merge(titles[key], t)
                    else:
                        titles[key] = t
            else:
                show_of = {}
                for s in plex(f"/library/sections/{skey}/all", type=2, includeGuids=1).findall("Directory"):
                    tmdb, tvdb = _guid(s, "tmdb"), _guid(s, "tvdb")
                    tmdb = tmdb or (cat.get(s.get("ratingKey")) or {}).get("tmdb")
                    key = f"s:{tmdb}" if tmdb else (f"s:tv{tvdb}" if tvdb else f"s:rk{s.get('ratingKey')}")
                    t = _new_title(key, "show", s, kids, cat)
                    t["section"] = sname
                    t["views"] = _int(s.get("viewedLeafCount"))
                    rk2key[s.get("ratingKey")] = key
                    show_of[s.get("ratingKey")] = key
                    if key in titles:
                        _merge(titles[key], t)
                    else:
                        titles[key] = t
                start = 0
                while True:
                    page = plex(f"/library/sections/{skey}/all", type=4,
                                **{"X-Plex-Container-Start": start, "X-Plex-Container-Size": 4000}).findall("Video")
                    for v in page:
                        key = show_of.get(v.get("grandparentRatingKey"))
                        if not key:
                            continue
                        t = titles[key]
                        ek = f"{_int(v.get('parentIndex'))}x{_int(v.get('index'))}"
                        ep = t["eps"].setdefault(ek, {"rks": [], "copies": [], "title": v.get("title") or ""})
                        ep["rks"].append(v.get("ratingKey"))
                        ep["copies"] += _copies(v, sname)
                        rk2key[v.get("ratingKey")] = key
                        t["addedMax"] = max(t["addedMax"] or 0, _int(v.get("addedAt"))) or None
                        t["lastViewed"] = max(t["lastViewed"], _int(v.get("lastViewedAt")))
                        t["inprog"] = t["inprog"] or bool(_int(v.get("viewOffset")))
                    if len(page) < 4000:
                        break
                    start += 4000
        except Exception as e:
            note(f"Plex did not finish listing {sname} ({_err(e)}); that library is incomplete in this scan.")
    return titles, rk2key, roots


def _add_catalog_only(titles, rk2key, cat, have_plex, libs=()):
    """Titles Marquee indexed itself (fs-…), and — when Plex is down — every film the
    catalog knows a file for. `libs` (a server without Plex only) says which library a film
    is in, so a kids' library gets the longer wait."""
    lib_of = {str(s): l for l in libs for s in l.get("sections") or []}
    for rk, r in cat.items():
        if r.get("kind") != "movie" or not r.get("file") or rk in rk2key:
            continue
        if have_plex and not rk.startswith("fs-"):
            continue
        lib = lib_of.get(str(r.get("section"))) or {}
        own = bool(libs)
        key = f"m:{r['tmdb']}" if r.get("tmdb") else f"m:rk{rk}"
        t = {"key": key, "kind": "movie", "title": r.get("title") or "", "year": r.get("year"), "rks": [rk],
             "kids": bool(lib.get("kids")), "rating": r.get("rating"), "added": r.get("added_at"), "addedMax": r.get("added_at"),
             "views": 0, "lastViewed": 0, "inprog": False, "eps": {}, "dur": _int(r.get("duration")),
             "section": lib.get("name") or "",
             "copies": [{"files": [{"path": r["file"], "size": 0, "part": None}], "size": 0,
                         "res": (r.get("resolution") or "").lower(), "codec": r.get("video_codec") or "",
                         "bitrate": 0, "dur": _int(r.get("duration")), "rk": rk, "section": lib.get("name") or "",
                         "inPlex": False, "langs": None, **({"own": True} if own else {})}]}
        rk2key[rk] = key
        if key in titles:
            _merge(titles[key], t)
        else:
            titles[key] = t


def _add_own_series(titles, rk2key, cat, eps_by_show, libs):
    """A server without Plex: every series Marquee indexed itself, with each episode's file,
    in the same shape the Plex listing gives. Nothing is read from disk here."""
    lib_of = {str(s): l for l in libs for s in l.get("sections") or []}
    for rk, r in cat.items():
        rows = eps_by_show.get(rk)
        if r.get("kind") != "show" or not rows or rk in rk2key:
            continue
        lib = lib_of.get(str(r.get("section"))) or {}
        key = f"s:{r['tmdb']}" if r.get("tmdb") else f"s:rk{rk}"
        added = [_int(e.get("added_at")) for e in rows if _int(e.get("added_at"))]
        t = {"key": key, "kind": "show", "title": r.get("title") or "", "year": r.get("year"), "rks": [rk],
             "kids": bool(lib.get("kids")), "rating": r.get("rating"),
             "added": r.get("added_at") or (min(added) if added else None),
             "addedMax": max(added + [_int(r.get("added_at"))]) or None,
             "views": 0, "lastViewed": 0, "inprog": False, "copies": [], "eps": {}, "dur": 0,
             "section": lib.get("name") or "", "own": True}
        for e in rows:
            ek = f"{_int(e.get('season'))}x{_int(e.get('episode'))}"
            ep = t["eps"].setdefault(ek, {"rks": [], "copies": [], "title": e.get("title") or ""})
            ep["rks"].append(str(e["id"]))
            ep["copies"].append({"files": [{"path": e["file"], "size": 0, "part": None}], "size": 0, "res": "",
                                 "codec": "", "bitrate": 0, "dur": _int(e.get("duration")), "rk": str(e["id"]),
                                 "section": lib.get("name") or "", "inPlex": False, "langs": None, "own": True})
            rk2key[str(e["id"])] = key
        rk2key[rk] = key
        if key in titles:
            _merge(titles[key], t)
            titles[key]["own"] = True
        else:
            titles[key] = t


def _read_plays(rk2key, titles):
    """Who finished what, and when anything was last played. From Marquee's own play log,
    its saved resume positions, and what Plex remembers."""
    out = {"since": 0, "plays": 0, "by": {}, "users": {}}
    by = out["by"]          # key -> {"last": ts, "n": plays, "fin": {user: set(rk)}, "mid": bool}

    def rec(key):
        return by.setdefault(key, {"last": 0, "n": 0, "fin": {}, "mid": False})

    p = _playlog_db()
    if p and os.path.isfile(p):
        try:
            c = _ro(p)
            for r in c.execute("SELECT rk, show_rk, kind, user, started, seconds, duration FROM plays"):
                out["plays"] += 1
                st = r["started"] or 0
                if st and (not out["since"] or st < out["since"]):
                    out["since"] = st
                key = rk2key.get(str(r["rk"])) or rk2key.get(str(r["show_rk"] or ""))
                user = r["user"] or "Someone"
                if r["kind"] == "movie":
                    out["users"][user] = out["users"].get(user, 0) + 1
                if not key:
                    continue
                b = rec(key)
                b["n"] += 1
                b["last"] = max(b["last"], st)
                dur = (r["duration"] or 0) / 1000.0
                if not dur or (r["seconds"] or 0) >= 0.85 * dur:
                    b["fin"].setdefault(user, set()).add(str(r["rk"]))
            c.close()
        except Exception:
            pass
    ws = _load(_data("watchstate.json"), {})
    for _pid, items in (ws.items() if isinstance(ws, dict) else []):
        for rk, v in (items.items() if isinstance(items, dict) else []):
            key = rk2key.get(str(rk))
            if not key or not isinstance(v, dict):
                continue
            b = rec(key)
            b["last"] = max(b["last"], _int(v.get("u")))
            try:
                t, d = float(v.get("t") or 0), float(v.get("d") or 0)
            except (TypeError, ValueError):
                t, d = 0, 0
            if d and 0.03 < t / d < 0.9:
                b["mid"] = True
    for key, t in titles.items():
        if t["lastViewed"] or t["inprog"] or t["views"]:
            b = rec(key)
            b["last"] = max(b["last"], t["lastViewed"])
            b["mid"] = b["mid"] or t["inprog"]
    return out


def _protected(titles, rk2key, colls):
    """{title key: why it is never suggested} — watchlists, favourites, lists, Universes
    and collections."""
    out = {}
    try:
        ud = (_D["userdata"]() if _D.get("userdata") else _load(_data("userdata.json"), {})) or {}
    except Exception:
        ud = {}
    for _pid, u in (ud.items() if isinstance(ud, dict) else []):
        if not isinstance(u, dict):
            continue
        for rk in u.get("watchlist") or []:
            if rk2key.get(str(rk)):
                out.setdefault(rk2key[str(rk)], "on a watchlist")
        for rk in u.get("favorites") or []:
            if rk2key.get(str(rk)):
                out.setdefault(rk2key[str(rk)], "a favourite")
        for l in u.get("lists") or []:
            for rk in (l.get("items") or []) if isinstance(l, dict) else []:
                if rk2key.get(str(rk)):
                    out.setdefault(rk2key[str(rk)], f"on the list \"{l.get('name') or 'My List'}\"")
    for name, members in colls:
        if _AUTO_ROWS.search(name.strip()):
            continue
        for rk in members:
            if rk2key.get(rk):
                out.setdefault(rk2key[rk], f"in the collection \"{name}\"")
    try:
        univ = (_D["universes"]() if _D.get("universes") else _load(_data("universes.json"), [])) or []
    except Exception:
        univ = []
    pats = []
    for u in univ:
        only = u.get("kind")
        for m in u.get("members") or []:
            if isinstance(m, str) and _ntitle(m):
                pats.append((_ntitle(m), only, u.get("name") or u.get("id") or "a Universe"))
    if pats:
        for key, t in titles.items():
            if key in out:
                continue
            nt = _ntitle(t["title"])
            for p, only, name in pats:
                if (not only or only == t["kind"]) and _member_match(p, nt):
                    out[key] = f"in the {name} Universe"
                    break
    return out


# ── the folder walk (background only, throttled) ──────────────────────────────
def _progress(phase=None, done=None, total=None):
    with _LOCK:
        if phase is not None:
            _ST["phase"] = phase
        if done is not None:
            _ST["done"] = done
        if total is not None:
            _ST["total"] = total


def _stopping():
    with _LOCK:
        return _ST["stop"]


def _roots(plex_roots, note):
    """Library folders, plus same-named folders on other drives that are in no library."""
    seen, out = set(), []
    for r in plex_roots:
        k = _np(r["path"])
        if k not in seen:
            seen.add(k)
            out.append(dict(r))
    try:
        extra = list(_D["folders"]()) if _D.get("folders") else []
    except Exception:
        extra = []
    for p in extra:
        if p and _np(p) not in seen:
            seen.add(_np(p))
            out.append({"path": p, "kind": "movie", "section": "", "kids": False, "library": True})
    if _D.get("extra_roots", True) and os.name == "nt":
        names = {}
        for r in out:
            names.setdefault(os.path.basename(_np(r["path"])), r)
        told = set()
        try:
            import ctypes
            mask = ctypes.windll.kernel32.GetLogicalDrives()
            mounted = [chr(65 + i) + ":" for i in range(26) if mask & (1 << i)]
        except Exception:
            mounted = []
        for d in mounted:
            if d == "C:" or _drive_type(d + "\\") not in (2, 3):     # removable / fixed only
                continue
            try:
                with os.scandir(d + "\\") as it:
                    tops = [e.path for e in it if e.is_dir(follow_symlinks=False)]
            except OSError:
                continue
            for p in tops:
                like = names.get(os.path.basename(_np(p)))
                if like and _np(p) not in seen:
                    seen.add(_np(p))
                    out.append({"path": p, "kind": like["kind"], "section": like["section"], "kids": like["kids"],
                                "library": False})
                    if d not in told:
                        told.add(d)
                        note(f"{d} has media folders that are in no library ({p} …); they were checked for duplicates.")
    return out


def _walk(root, inv):
    """Every file under one library folder: (size, modified) from the folder listing itself,
    which costs no extra read per file on Windows. Returns False when the folder can't be read."""
    base = root["path"]
    if not os.path.isdir(base):
        return False
    stack = [(base, 0)]
    first = True
    while stack:
        if _stopping():
            return True
        d, depth = stack.pop()
        files, subs = 0, []
        try:
            with os.scandir(_lp(d)) as it:
                for e in it:
                    try:
                        name = e.name
                        st = e.stat(follow_symlinks=False)
                        if stat.S_ISLNK(st.st_mode) or getattr(st, "st_file_attributes", 0) & 0x400:
                            continue                     # links and junctions are never followed
                        full = os.path.join(d, name)
                        if stat.S_ISDIR(st.st_mode):
                            if name.lower() in SKIP_DIRS or name[:1] in ".@$_":
                                continue                 # tool and system folders, not titles
                            subs.append(full)
                            inv["dmt"][full] = int(st.st_mtime)
                        else:
                            files += 1
                            ext = os.path.splitext(name)[1].lower()
                            if ext in VIDEO_EXT or ext in LEFTOVER_EXT:
                                inv["files"][_np(full)] = (full, st.st_size, int(st.st_mtime), root["path"], depth)
                    except OSError:
                        continue
        except OSError:
            if first:
                return False
            continue
        first = False
        inv["dirs"][d] = (files, subs, depth, root["path"])
        inv["count"] += 1
        stack.extend((s, depth + 1) for s in subs)
        if inv["count"] % 50 == 0:
            _progress(done=inv["count"])
        time.sleep(THROTTLE)
    return True


def _tree_files(inv, d, cap=4000):
    """How many files a folder holds in total, from the walk. -1 = not known."""
    n, stack, seen = 0, [d], 0
    while stack:
        x = stack.pop()
        info = inv["dirs"].get(x)
        seen += 1
        if info is None or seen > cap:
            return -1                       # unknown: never call it empty
        n += info[0]
        stack.extend(info[1])
    return n


# ── choosing which duplicate to keep ──────────────────────────────────────────
def _lang_state(copy):
    """('unknown' | 'english' | 'other', codes)"""
    langs = copy.get("langs")
    if not langs:
        return "unknown", []
    known = [l for l in langs if l and l not in ("und", "unk", "zxx", "mis")]
    if not known or len(known) < len(langs):
        return "unknown", langs
    return ("english" if any(l.startswith("en") for l in known) else "other"), known


def _bitrate(c):
    """kbps from the size really on disk — Plex's own figure can describe a file that has
    since been cut short by a failed copy."""
    if c.get("dur") and c.get("size"):
        return int(c["size"] * 8 / (c["dur"] / 1000.0) / 1000)
    return c.get("bitrate") or 0


def _uneven(copies):
    """One copy runs much shorter than another: a copy that was cut off, or a different cut."""
    durs = [c["dur"] for c in copies if c.get("dur")]
    return len(durs) > 1 and min(durs) < 0.9 * max(durs)


def _pick(copies, free):
    """(index to keep | None, the reason in plain words). None means: you choose."""
    states = [_lang_state(c)[0] for c in copies]
    if any(c.get("alias") for c in copies):
        return None, "check by hand — these may be one file seen through two paths"
    if _uneven(copies):
        return None, "check by hand — the copies are different lengths, so one may be incomplete or a different cut"
    if all(c.get("own") for c in copies):
        return None, "check language — the audio language of these copies is not known"
    if any(not c.get("inPlex") for c in copies):
        return None, "check language — one copy is outside every library, so its audio language is not known"
    if "unknown" in states:
        return None, "check language — the audio language of at least one copy is not labelled"
    if states.count("english") == 1 and len(copies) > 1:
        return None, "check language — only one copy has English audio"

    def rank(i):
        c = copies[i]
        return (_RES_RANK.get(c.get("res") or "", 0), _bitrate(c), free.get(_drive(c["files"][0]["path"]).upper(), 0))
    order = sorted(range(len(copies)), key=rank, reverse=True)
    a, b = rank(order[0]), rank(order[1])
    if a[0] != b[0]:
        why = "kept the higher-resolution copy"
    elif abs(a[1] - b[1]) > 0.02 * max(a[1], 1):
        why = "same resolution, so kept the higher-bitrate copy"
    else:
        why = "same quality, so kept the copy on the drive with more free space"
    return order[0], why


def _res_label(res):
    return {"4k": "4K", "1080": "1080p", "720": "720p", "480": "480p", "576": "576p", "sd": "SD"}.get(res or "", (res or "").upper())


def _copy_label(c, audio=False):
    br = _bitrate(c)
    st, langs = _lang_state(c)
    bits = [x for x in (_res_label(c.get("res")), (c.get("codec") or "").upper(), f"{br / 1000:.1f} Mbps" if br else "") if x]
    if audio:
        bits.append("audio: " + ", ".join(sorted(set(langs))) if st != "unknown" else "audio language unknown")
    if not c.get("inPlex") and not c.get("own"):
        bits.append("not in any library")
    if audio and c.get("dur"):
        m = int(c["dur"] / 60000)
        bits.append(f"{m // 60}h {m % 60}m long" if m >= 60 else f"{m} min long")
    return " · ".join(bits)


def _file_rows(c, role, ek=None, audio=False):
    rows = []
    for f in c["files"]:
        rows.append({"fid": _fid(f["path"]), "path": f["path"], "size": f["size"], "mtime": f.get("mtime") or 0,
                     "drive": _drive(f["path"]).upper(), "role": role, "label": _copy_label(c, audio), **({"ek": ek} if ek else {})})
    return rows


def _poster(t):
    rk = next((r for r in t["rks"] if r), None)
    return f"/img?rk={rk}&t=thumb" if rk else None


def _item(cat, iid, t, bytes_, files, verdict, evidence, sub="", confidence=None, **more):
    for f in files:
        f["hid"] = iid + "::" + f["fid"]
    return {"id": iid, "cat": cat, "pin": "t:" + t["key"], "title": t["title"], "year": t.get("year"),
            "kind": t["kind"], "rk": next((r for r in t["rks"] if r), None), "poster": _poster(t), "sub": sub,
            "bytes": int(bytes_), "files": files, "verdict": verdict, "evidence": [e for e in evidence if e],
            "confidence": confidence or _CAT[cat]["confidence"], "kids": bool(t.get("kids")),
            "section": t.get("section") or "", **more}


def _cap(s):
    return s[:1].upper() + s[1:]


# ── the scan ──────────────────────────────────────────────────────────────────
def _build():
    notes = []
    note = notes.append
    now = time.time()
    cat, colls = _catalog_rows()
    _progress("Reading the library index", 0, 0)
    titles, rk2key, plex_roots = _read_plex(cat, note)
    have_plex = bool(titles)
    libs = _own_libs()                                # a server without Plex: its own libraries
    _add_catalog_only(titles, rk2key, cat, have_plex, libs)
    if libs:
        _add_own_series(titles, rk2key, cat, _catalog_episodes(), libs)
        plex_roots = [{"path": p, "kind": l.get("kind") or "movie", "section": l.get("name") or "",
                       "kids": bool(l.get("kids")), "library": True}
                      for l in libs for p in l.get("folders") or [] if p]
    plays = _read_plays(rk2key, titles)
    protected = _protected(titles, rk2key, colls)

    # ---- walk the library folders
    roots = _roots(plex_roots, note)
    inv = {"files": {}, "dirs": {}, "dmt": {}, "count": 0}
    walked, unread = [], []
    for i, r in enumerate(roots):
        if _stopping():
            break
        _progress(f"Looking through {r['path']}  ({i + 1} of {len(roots)})")
        (walked if _walk(r, inv) else unread).append(r)
    if unread:
        note("Could not read: " + ", ".join(r["path"] for r in unread) + ". Nothing in those folders is suggested.")
    walked_np = [_np(r["path"]) + os.sep for r in walked]
    root_of = {_np(r["path"]): r for r in roots}

    def on_walked(p):
        n = _np(p)
        return any(n.startswith(w) for w in walked_np)

    # ---- which of the indexed files are really on disk (True / False / None = folder not read)
    indexed = set()
    all_copies = [c for t in titles.values() for c in t["copies"]] + \
                 [c for t in titles.values() for e in t["eps"].values() for c in e["copies"]]
    for c in all_copies:
        state = True
        for f in c["files"]:
            n = _np(f["path"])
            indexed.add(n)
            hit = inv["files"].get(n)
            if hit:
                f["size"], f["mtime"] = hit[1], hit[2]
            elif on_walked(f["path"]):
                state = False
            elif state:
                state = None
        c["onDisk"] = state
        c["size"] = sum(f["size"] for f in c["files"])
    # A series from Marquee's own catalog with an episode that was not found on disk just now
    # is left out of the title lists: a drive that dropped off can make a folder look empty,
    # and "everything that is here was watched" must never be judged from half a series.
    partial = 0
    for t in titles.values():
        if t.get("own") and t["kind"] == "show" and any(c.get("onDisk") is not True for e in t["eps"].values() for c in e["copies"]):
            t["partial"] = True
            partial += 1
    if partial:
        note(f"{partial} series {'has' if partial == 1 else 'have'} episodes that were not found on disk in this scan, "
             "so nothing is suggested for " + ("it" if partial == 1 else "them") + ". Check that every drive is connected, then scan again.")

    # ---- copies no library knows about, matched by name
    m_index, s_index = {}, {}
    for key, t in titles.items():
        nt = _ntitle(t["title"])
        if t["kind"] == "movie" and t.get("year"):
            m_index.setdefault((nt, t["year"]), []).append(key)
        elif t["kind"] == "show":
            s_index.setdefault(nt, []).append(key)
    loose = {}
    for n, (full, size, mtime, rootp, depth) in inv["files"].items():
        if n in indexed or os.path.splitext(n)[1] not in VIDEO_EXT or size < 200e6:
            continue
        rel = os.path.relpath(full, rootp).split(os.sep)
        if any(part.lower() in EXTRA_DIRS for part in rel[:-1]) or _SAMPLE_RX.search(os.path.splitext(rel[-1])[0]):
            continue
        r = root_of.get(_np(rootp)) or {}
        top = rel[0] if len(rel) > 1 else os.path.splitext(rel[0])[0]
        if r.get("kind") == "show":
            m = _SXE_RX.search(rel[-1])
            keys = s_index.get(_ntitle(re.sub(r"\(\d{4}\)", "", top))) or []
            if m and len(keys) == 1:
                loose.setdefault((keys[0], f"{int(m.group(1))}x{int(m.group(2))}", n), []).append((full, size, mtime))
        else:
            m = _YEAR_RX.match(re.sub(r"[._]", " ", top))
            keys = m_index.get((_ntitle(m.group(1)), int(m.group(2)))) if m else None
            if keys and len(keys) == 1:
                loose.setdefault((keys[0], None, _np(os.path.join(rootp, rel[0]))), []).append((full, size, mtime))
    unlisted = 0
    for k, found in loose.items():
        t = titles[k[0]]
        full, size, mtime = max(found, key=lambda x: x[1])
        c = {"files": [{"path": full, "size": size, "mtime": mtime, "part": None}], "size": size, "res": "", "codec": "",
             "bitrate": 0, "dur": 0, "rk": None, "section": "", "inPlex": False, "langs": None, "onDisk": True,
             "byName": True}
        if k[1] is None:
            t["copies"].append(c)
            unlisted += 1
        elif k[1] in t["eps"]:
            t["eps"][k[1]]["copies"].append(c)
            unlisted += 1

    # ---- free space, per drive
    drives, free = [], {}
    for letter in sorted({_drive(r["path"]).upper() for r in roots if _drive(r["path"])}):
        try:
            u = shutil.disk_usage(letter + os.sep)
            free[letter] = u.free
            drives.append({"drive": letter, "label": _volume_label(letter + os.sep), "total": u.total, "used": u.used,
                           "free": u.free, "offline": False})
        except OSError:
            drives.append({"drive": letter, "label": "", "total": 0, "used": 0, "free": 0, "offline": True})

    # ---- audio languages for the duplicate candidates (Plex, in batches; read-only)
    _progress("Checking audio languages of duplicates", 0, 0)
    dup_sets = []
    for t in titles.values():
        groups = [(None, t["copies"])] if t["kind"] == "movie" else [(ek, e["copies"]) for ek, e in t["eps"].items()]
        for ek, cs in groups:
            live, seen_p = [], set()
            for c in cs:
                n = _np(c["files"][0]["path"])
                if c.get("onDisk") and c["size"] > 0 and n not in seen_p:
                    seen_p.add(n)
                    live.append(c)
            if len(live) > 1:
                dup_sets.append((t, ek, live))
    want = sorted({c["rk"] for _t, _e, cs in dup_sets for c in cs if c.get("rk") and c.get("inPlex")})
    part_langs = {}
    plex = _D.get("plex")
    lang_fail = False
    for i in range(0, len(want), 40):
        if _stopping():
            break
        try:
            for v in plex("/library/metadata/" + ",".join(want[i:i + 40])).findall("Video"):
                for p in v.iter("Part"):
                    part_langs[p.get("id")] = [(s.get("languageTag") or s.get("languageCode") or "und").lower()
                                               for s in p.findall("Stream") if s.get("streamType") == "2"]
        except Exception as e:
            if not lang_fail:
                note(f"Plex did not give audio languages for some duplicates ({_err(e)}); those say \"check language\".")
            lang_fail = True
        _progress(done=min(i + 40, len(want)), total=len(want))
    hardlinks = 0
    for _t, _e, cs in dup_sets:
        ids = {}
        for c in cs:
            if c.get("inPlex"):
                got = [part_langs.get(f.get("part")) for f in c["files"]]
                c["langs"] = got[0] if got and all(g is not None for g in got) else None
            try:                                              # the same file seen through two paths?
                s = os.stat(_lp(c["files"][0]["path"]))
                fidn = (s.st_dev, s.st_ino) if s.st_ino else None
            except OSError:
                fidn = None
            if fidn and fidn in ids:
                c["_same"] = True                            # a hard link: one file under two names
                hardlinks += 1
            elif fidn:
                ids[fidn] = c
            elif _drive_type(_drive_root(c["files"][0]["path"])) == 4:
                c["alias"] = True                            # a network path we cannot identify
        cs[:] = [c for c in cs if not c.get("_same")]        # clearing one name of a hard link frees nothing

    # ---- 1. exact duplicates
    _progress("Working out suggestions", 0, 0)
    out = {c["id"]: [] for c in CATS}
    by_show = {}
    for t, ek, cs in dup_sets:
        if len(cs) < 2:
            continue
        keep, why = _pick(cs, free)
        if t["kind"] == "movie":
            files, save = [], 0
            for i, c in enumerate(cs):
                role = "check" if keep is None else ("keep" if i == keep else "move")
                files += _file_rows(c, role, audio=True)
                save += c["size"] if role == "move" else 0
            maybe = sum(c["size"] for c in cs) - max(c["size"] for c in cs) if keep is None else 0
            out["duplicates"].append(_item(
                "duplicates", "dup:" + t["key"], t, save, files,
                ("Keep one, move the other: " + why) if keep is not None else _cap(why),
                [f"{len(cs)} copies on disk, {_nice(sum(c['size'] for c in cs))} in total.",
                 ("One copy was matched by its folder name; it is not in the library." if any(c.get("own") for c in cs)
                  else "One copy was matched by its folder name, not by Plex.") if any(c.get("byName") for c in cs) else "",
                 "The copies are exactly the same size, to the byte, so they are very likely the same file."
                 if len({c["size"] for c in cs}) == 1 else ""],
                sub=f"{len(cs)} copies", confidence="high" if keep is not None else "check", maybe=int(maybe)))
        else:
            season = ek.split("x")[0]
            g = by_show.setdefault((t["key"], season), {"t": t, "files": [], "save": 0, "maybe": 0, "eps": 0,
                                                        "check": 0, "why": set(), "whyCheck": set()})
            g["eps"] += 1
            for i, c in enumerate(cs):
                role = "check" if keep is None else ("keep" if i == keep else "move")
                g["files"] += _file_rows(c, role, ek, audio=True)
                g["save"] += c["size"] if role == "move" else 0
            if keep is None:
                g["check"] += 1
                g["maybe"] += sum(c["size"] for c in cs) - max(c["size"] for c in cs)
                g["whyCheck"].add(why)
            else:
                g["why"].add(why)
    for (key, season), g in by_show.items():
        t = g["t"]
        g["files"].sort(key=lambda f: ([int(x) for x in f["ek"].split("x")], f["role"]))
        if g["check"] and g["check"] < g["eps"]:
            verdict = f"{g['check']} of {g['eps']} episodes: " + sorted(g["whyCheck"])[0]
        elif g["check"]:
            verdict = _cap(sorted(g["whyCheck"])[0])
        else:
            verdict = "Keep one copy of each episode: " + "; ".join(sorted(g["why"]))
        n = g["eps"]
        out["duplicates"].append(_item(
            "duplicates", f"dup:{key}:S{season}", t, g["save"], g["files"], verdict,
            [f"{n} episode{'s' if n != 1 else ''} of season {season} {'are' if n != 1 else 'is'} on disk more than once."],
            sub=f"Season {season} · {n} duplicated episode{'s' if n != 1 else ''}",
            confidence="check" if g["check"] else "high", maybe=int(g["maybe"])))

    # ---- shared facts for the title-level categories
    since = plays["since"]
    record_days = int((now - since) / DAY) if since else 0
    users = plays["users"]
    household = [str(x) for x in (config.get("autopilot_household") or [])]
    if not household:
        total_film_plays = sum(users.values())
        household = sorted(u for u, n in users.items() if total_film_plays and n >= 0.10 * total_film_plays)

    def live_files(t):
        cs = t["copies"] if t["kind"] == "movie" else [c for e in t["eps"].values() for c in e["copies"]]
        seen_p, rows = set(), []
        for c in cs:
            if c.get("onDisk") and _np(c["files"][0]["path"]) not in seen_p:
                seen_p.add(_np(c["files"][0]["path"]))
                rows += _file_rows(c, "move")
        return rows

    def owned_since(t, files):
        dates = [f["mtime"] for f in files if f.get("mtime")] + ([t["added"]] if t.get("added") else [])
        return min(dates) if dates else 0

    waiting = {"count": 0, "bytes": 0, "first": 0}
    funnel = {"finishedBySomeone": 0, "finishedByHousehold": 0, "protected": 0, "addedRecently": 0, "midway": 0,
              "eligibleButRecentlyPlayed": 0, "eligibleBytesIgnoringIdle": 0}
    sizes_m, sizes_e = {}, {}
    for key, t in titles.items():
        files = live_files(t)
        size = sum(f["size"] for f in files)
        if not files or size <= 0 or t.get("partial"):
            continue
        b = plays["by"].get(key) or {"last": 0, "n": 0, "fin": {}, "mid": False}
        owned = owned_since(t, files)
        newest = t.get("addedMax") or t.get("added") or 0
        recent = bool(newest and now - newest < NEW_DAYS * DAY)
        nfiles = f"{len(files)} file{'s' if len(files) != 1 else ''}"

        # ---- 2. watched and done
        if t["kind"] == "movie":
            finishers = sorted(b["fin"])
            done = bool(finishers) and all(h in b["fin"] for h in household)
        else:
            ep_rks = [set(e["rks"]) for e in t["eps"].values() if any(c.get("onDisk") for c in e["copies"])]
            finishers = sorted(u for u, got in b["fin"].items() if ep_rks and all(got & rks for rks in ep_rks))
            done = bool(finishers)
        idle_days = KIDS_IDLE_DAYS if t["kids"] else IDLE_DAYS
        if b["fin"]:
            funnel["finishedBySomeone"] += 1
        if done:
            funnel["finishedByHousehold"] += 1
            if key in protected:
                funnel["protected"] += 1
            elif recent:
                funnel["addedRecently"] += 1
            elif b["mid"]:
                funnel["midway"] += 1
            else:
                funnel["eligibleBytesIgnoringIdle"] += size
        if done and not b["mid"] and key not in protected and not recent:
            if b["last"] and now - b["last"] >= idle_days * DAY:
                out["watched"].append(_item(
                    "watched", "watched:" + key, t, size, files,
                    "Finished, and not played since " + _day(b["last"]),
                    [("Finished by " if t["kind"] == "movie" else "Watched all the way through by ") + ", ".join(finishers) + ".",
                     f"Last played {_day(b['last'])}, {int((now - b['last']) / DAY / 30.4)} months ago.",
                     f"{b['n']} play{'s' if b['n'] != 1 else ''} on record.",
                     f"In the library since {_day(owned)}." if owned else "",
                     "Kids' title: held back until 18 months with no play." if t["kids"] else ""],
                    sub=nfiles))
            elif b["last"]:
                waiting["count"] += 1
                funnel["eligibleButRecentlyPlayed"] += 1
                waiting["bytes"] += size
                due = b["last"] + idle_days * DAY
                waiting["first"] = due if not waiting["first"] else min(waiting["first"], due)

        # ---- 3. never played
        never_ok = (not b["n"] and not b["last"] and not b["mid"] and not b["fin"] and not t["views"]
                    and key not in protected and not recent
                    and owned and now - owned >= NEVER_DAYS * DAY
                    and t["rating"] is not None and 0 < t["rating"] < LOW_RATING
                    and (not t["kids"] or record_days >= KIDS_IDLE_DAYS))
        if never_ok:
            out["never"].append(_item(
                "never", "never:" + key, t, size, files,
                "Never played, and rated low",
                [f"On disk since {_day(owned)}, {int((now - owned) / DAY / 365.25)} years.",
                 f"No play by anyone since the play record began on {_day(since)} ({record_days} days of history)."
                 if since else "There is no play record yet, so this is a guess.",
                 f"Rated {t['rating']:.1f} out of 10.",
                 "Lower confidence: someone may have watched it before the record began."],
                sub=nfiles))

        # ---- gather sizes for 4. oversized
        if t["kind"] == "movie":
            for c in t["copies"]:
                if c.get("onDisk") and c["size"] and c.get("dur", 0) > 600000 and c.get("res"):
                    sizes_m.setdefault(c["res"], []).append(c["size"] / (c["dur"] / 3.6e6))
        else:
            for e in t["eps"].values():
                for c in e["copies"]:
                    if c.get("onDisk") and c["size"] and c.get("dur", 0) > 300000 and c.get("res"):
                        sizes_e.setdefault(c["res"], []).append(c["size"] / (c["dur"] / 3.6e6))

    # ---- 4. oversized (informational)
    def median(v):
        v = sorted(v)
        return v[len(v) // 2] if v else 0
    med_m = {r: median(v) for r, v in sizes_m.items() if len(v) >= 15}
    med_e = {r: median(v) for r, v in sizes_e.items() if len(v) >= 40}
    for key, t in titles.items():
        if t["kind"] == "movie":
            for c in t["copies"]:
                med = med_m.get(c.get("res") or "")
                if not (med and c.get("onDisk") and c["size"] and c.get("dur", 0) > 600000):
                    continue
                hours = c["dur"] / 3.6e6
                rate = c["size"] / hours
                save = c["size"] - 2 * med * hours
                if rate > 4 * med and save >= 8e9:
                    out["oversized"].append(_item(
                        "oversized", f"big:{key}:{_fid(c['files'][0]['path'])}", t, save, _file_rows(c, "info"),
                        "Replace with a smaller version",
                        [f"{_nice(c['size'])} for {hours:.1f} hours: {rate / 1e9:.1f} GB per hour.",
                         f"A typical {_res_label(c.get('res'))} film here is {med / 1e9:.1f} GB per hour.",
                         f"A release at twice the typical size would save about {_nice(save)}."],
                        sub=_copy_label(c).split(" · audio")[0]))
        else:
            tot, typical, hours, count, res_n = 0, 0, 0.0, 0, {}
            for e in t["eps"].values():
                for c in e["copies"][:1]:
                    med = med_e.get(c.get("res") or "")
                    if med and c.get("onDisk") and c["size"] and c.get("dur", 0) > 300000:
                        h = c["dur"] / 3.6e6
                        tot += c["size"]
                        typical += med * h
                        hours += h
                        count += 1
                        res_n[c["res"]] = res_n.get(c["res"], 0) + 1
            save = tot - 2 * typical
            if typical and tot > 4 * typical and save >= 20e9:
                res = max(res_n, key=res_n.get)
                out["oversized"].append(_item(
                    "oversized", f"big:{key}", t, save, [],
                    "Replace with smaller versions",
                    [f"{_nice(tot)} for {count} episodes ({hours:.0f} hours): {tot / hours / 1e9:.1f} GB per hour.",
                     f"A typical {_res_label(res)} episode here is {med_e[res] / 1e9:.1f} GB per hour.",
                     f"Releases at twice the typical size would save about {_nice(save)}."],
                    sub=f"{count} episodes · mostly {_res_label(res)}", fileCount=count))

    # ---- 5. junk
    def junk(kind, verdict, full, size, mtime, evidence, is_dir=False):
        iid = "junk:" + _fid(full)
        out["junk"].append({
            "id": iid, "cat": "junk", "pin": "p:" + _fid(full), "title": os.path.basename(full),
            "year": None, "kind": kind, "rk": None, "poster": None, "sub": verdict, "bytes": int(size),
            "files": [{"fid": _fid(full), "hid": iid + "::" + _fid(full), "path": full, "size": int(size), "mtime": mtime,
                       "drive": _drive(full).upper(), "role": "move", "label": verdict,
                       **({"isDir": True} if is_dir else {})}],
            "verdict": verdict, "evidence": evidence + [f"In {os.path.dirname(full)}"], "confidence": "high",
            "kids": False, "section": ""})
    for n, (full, size, mtime, rootp, depth) in inv["files"].items():
        ext = os.path.splitext(n)[1]
        stem = os.path.splitext(os.path.basename(full))[0]
        parent = os.path.basename(os.path.dirname(full)).lower()
        if ext in LEFTOVER_EXT:
            if now - mtime >= 7 * DAY:
                junk("leftover", "Download leftover", full, size, mtime,
                     [f"A {ext} file left behind by a download, untouched since {_day(mtime)}."])
        elif size == 0:
            if now - mtime >= DAY:
                junk("zero", "0-byte file", full, 0, mtime,
                     ["A video file with nothing in it: a copy that failed.", f"Dated {_day(mtime)}."])
        elif size < 400e6 and (_SAMPLE_RX.search(stem) or parent in ("sample", "samples")) and n not in indexed:
            junk("sample", "Sample clip", full, size, mtime, [f"A {_nice(size)} sample clip, not the film or episode."])
    empty = 0
    for d, (nfiles_, subs, depth, rootp) in inv["dirs"].items():
        if depth != 1 or nfiles_ or now - inv["dmt"].get(d, now) < 7 * DAY:
            continue
        if _tree_files(inv, d) == 0:
            empty += 1
            junk("emptyfolder", "Empty title folder", d, 0, 0,
                 [f"A title folder with no files in it at all, untouched since {_day(inv['dmt'].get(d))}."], is_dir=True)

    for cid in out:
        out[cid].sort(key=lambda x: (-x["bytes"], x["title"].lower()))
    stats = {"titles": len(titles), "films": sum(1 for t in titles.values() if t["kind"] == "movie"),
             "series": sum(1 for t in titles.values() if t["kind"] == "show"),
             "episodes": sum(len(t["eps"]) for t in titles.values()),
             "folders": inv["count"], "filesSeen": len(inv["files"]), "roots": len(walked),
             "unlistedCopies": unlisted, "emptyFolders": empty, "protected": len(protected),
             "missingOnDisk": sum(1 for c in all_copies if c.get("onDisk") is False),
             "hardLinks": hardlinks, "watchedFunnel": funnel,
             "libraryBytes": sum(c["size"] for c in all_copies if c.get("onDisk"))}
    return {"at": int(now), "took": round(time.time() - now, 1), "notes": notes, "stats": stats, "drives": drives,
            "roots": [r["path"] for r in walked], "unread": [r["path"] for r in unread],
            "record": {"since": since, "days": record_days, "plays": plays["plays"], "household": household},
            "waiting": waiting, "plex": have_plex, "cats": out}


def _run():
    try:
        v = _build()
        stopped = _stopping()
        if not stopped:
            _save(_data("autopilot_scan.json"), v)
            with _LOCK:
                _SCAN.update(loaded=True, v=v, index=None)
        with _LOCK:
            _ST.update(error="Stopped." if stopped else "")
    except Exception as e:
        with _LOCK:
            _ST.update(error=_err(e))
    finally:
        with _LOCK:
            _ST.update(running=False, finishedAt=int(time.time()), phase="", stop=False)


def scan_start():
    """Start the background scan (one at a time). Read-only."""
    with _LOCK:
        if _ST["running"]:
            return {"ok": True, "already": True}
        _ST.update(running=True, phase="Starting", done=0, total=0, startedAt=int(time.time()), error="", stop=False)
    threading.Thread(target=_run, name="autopilot-scan", daemon=True).start()
    return {"ok": True, "started": True}


def scan_stop():
    with _LOCK:
        if _ST["running"]:
            _ST["stop"] = True
    return {"ok": True}


def _scan():
    with _LOCK:
        if not _SCAN["loaded"]:
            _SCAN.update(loaded=True, v=_load(_data("autopilot_scan.json"), None), index=None)
        return _SCAN["v"]


def _visible(scan, cid, pins=None, held=None):
    """A category's items with pinned ones and anything already in holding taken out."""
    pins = _pins() if pins is None else pins
    held = _held_paths() if held is None else held
    out = []
    for it in (scan or {}).get("cats", {}).get(cid, []):
        if it["pin"] in pins:
            continue
        if held and it["files"] and any(_np(f["path"]) in held for f in it["files"]):
            left = [f for f in it["files"] if _np(f["path"]) not in held]
            if cid == "duplicates":                 # an episode with one copy left is no longer a duplicate
                eks = {}
                for f in left:
                    eks.setdefault(f.get("ek"), []).append(f)
                left = [f for fs in eks.values() if len(fs) > 1 for f in fs]
            if not left:
                continue
            it = {**it, "files": left,
                  "bytes": sum(f["size"] for f in left if f["role"] == "move")}
        out.append(it)
    return out


def status():
    """Scan progress + the header: reclaimable total, per category and per drive."""
    with _LOCK:
        st = {k: _ST[k] for k in ("running", "phase", "done", "total", "startedAt", "finishedAt", "error")}
    scan = _scan()
    out = {"ok": True, "scan": st, "scanned": bool(scan), "holdDir": HOLD_DIR, "emptyPhrase": EMPTY_PHRASE,
           "categories": [], "drives": [], "totalBytes": 0, "at": 0}
    rows = _ledger()
    held_rows = [r for r in rows if r.get("state") == "held"]
    out["holding"] = {"count": len(held_rows), "bytes": sum(r.get("size") or 0 for r in held_rows)}
    if not scan:
        out["categories"] = [{**c, "count": 0, "bytes": 0} for c in CATS]
        return out
    pins, held = _pins(), _held_paths(rows)
    movable, per_drive = {}, {}
    for c in CATS:
        items = _visible(scan, c["id"], pins, held)
        row = {**c, "count": len(items), "bytes": sum(i["bytes"] for i in items)}
        if c["id"] == "duplicates":
            row["checkCount"] = sum(1 for i in items if i.get("confidence") == "check")
            row["checkBytes"] = sum(i.get("maybe") or 0 for i in items)
        if c["id"] == "junk":
            kinds = {}
            for i in items:
                kinds[i["kind"]] = kinds.get(i["kind"], 0) + 1
            row["kinds"] = kinds
        if c["id"] == "watched":
            row["waiting"] = scan.get("waiting")
        out["categories"].append(row)
        if c["action"]:
            for i in items:
                for f in i["files"]:
                    if f["role"] == "move":
                        movable[_np(f["path"])] = (f["size"], f["drive"])
    for size, d in movable.values():
        per_drive[d] = per_drive.get(d, 0) + size
    out["totalBytes"] = sum(s for s, _d in movable.values())
    in_hold = {}
    for r in held_rows:
        d = _drive(r["src"]).upper()
        in_hold[d] = in_hold.get(d, 0) + (r.get("size") or 0)
    for d in scan.get("drives", []):
        live = dict(d)
        try:
            u = shutil.disk_usage(d["drive"] + os.sep)       # one cheap call per drive, no folder read
            live.update(total=u.total, used=u.used, free=u.free, offline=False)
        except OSError:
            live.update(offline=True)
        live["reclaim"] = per_drive.get(d["drive"], 0)
        live["holding"] = in_hold.get(d["drive"], 0)
        out["drives"].append(live)
    out.update(at=scan["at"], took=scan.get("took"), notes=scan.get("notes", []), stats=scan.get("stats", {}),
               record=scan.get("record", {}), unread=scan.get("unread", []), plex=scan.get("plex"),
               stale=time.time() - scan["at"] > STALE_SCAN, pinned=len(pins))
    return out


def suggestions(cat="duplicates", page=1, size=PAGE, drive=""):
    c = _CAT.get(cat)
    if not c:
        return {"ok": False, "error": "No such category."}
    scan = _scan()
    items = _visible(scan, cat) if scan else []
    drive = (drive or "").upper()
    if drive:
        items = [i for i in items if any(f["drive"] == drive for f in i["files"])]
    size = max(5, min(_int(size, PAGE), 100))
    pages = max(1, -(-len(items) // size))
    page = max(1, min(_int(page, 1), pages))
    return {"ok": True, "cat": cat, "label": c["label"], "rule": c["rule"], "confidence": c["confidence"],
            "action": c["action"], "page": page, "pages": pages, "total": len(items),
            "bytes": sum(i["bytes"] for i in items), "items": items[(page - 1) * size: page * size],
            "at": (scan or {}).get("at", 0), "scanned": bool(scan)}


# ── telling the arrs to stop (and start) monitoring ───────────────────────────
def _arr_plan(paths):
    """READ-ONLY. What each arr tracks among these paths, as a list of things to un-monitor.
    Returns (actions, errors). Any error means: do not move anything."""
    want = {_np(p) for p in paths}
    acts, errs = [], []
    get = _D.get("get")
    for name, base, kind, ck in _D.get("arrs") or []:
        try:
            k = _D["key"](ck)
        except Exception:
            k = ""
        if not k or not get:
            continue
        hdr = {"X-Api-Key": k}
        try:
            if kind == "movie":
                ids, names, hit = [], [], []
                for m in get(f"{base}/api/v3/movie", hdr, 45) or []:
                    mf = m.get("movieFile") or {}
                    p = mf.get("path") or (os.path.join(m.get("path") or "", mf.get("relativePath"))
                                           if mf.get("relativePath") else "")
                    if p and _np(p) in want and m.get("monitored"):
                        ids.append(m["id"])
                        names.append(m.get("title") or "")
                        hit.append(_np(p))
                if ids:
                    acts.append({"ckey": ck, "name": name, "kind": "movie", "ids": ids, "titles": names, "paths": hit})
            else:
                for s in get(f"{base}/api/v3/series", hdr, 45) or []:
                    sp = _np(s.get("path") or "")
                    if not sp or sp == "." or not any(w.startswith(sp + os.sep) for w in want):
                        continue
                    files = get(f"{base}/api/v3/episodefile?seriesId={s['id']}", hdr, 45) or []
                    moved = {f["id"]: _np(f.get("path") or "") for f in files if _np(f.get("path") or "") in want}
                    if not moved:
                        continue
                    eps = get(f"{base}/api/v3/episode?seriesId={s['id']}", hdr, 45) or []
                    eids = [e["id"] for e in eps if e.get("episodeFileId") in moved and e.get("monitored")]
                    if eids:
                        acts.append({"ckey": ck, "name": name, "kind": "episode", "ids": eids,
                                     "titles": [s.get("title") or ""], "paths": sorted(moved.values())})
                    if len(moved) == len(files) and s.get("monitored"):
                        acts.append({"ckey": ck, "name": name, "kind": "series", "ids": [s["id"]],
                                     "titles": [s.get("title") or ""], "paths": sorted(moved.values())})
        except Exception as e:
            errs.append(f"{name} did not answer ({_err(e)})")
    return acts, errs


def _arr_set(act, monitored):
    """The only write this module ever sends to an arr: monitored true/false for these ids."""
    base = next((b for _n, b, _k, ck in _D.get("arrs") or [] if ck == act["ckey"]), None)
    if not base:
        raise RuntimeError("that arr is not set up")
    hdr = {"X-Api-Key": _D["key"](act["ckey"])}
    if act["kind"] == "movie":
        _D["put"](f"{base}/api/v3/movie/editor", {"movieIds": act["ids"], "monitored": bool(monitored)}, hdr)
    elif act["kind"] == "episode":
        _D["put"](f"{base}/api/v3/episode/monitor", {"episodeIds": act["ids"], "monitored": bool(monitored)}, hdr)
    else:
        _D["put"](f"{base}/api/v3/series/editor", {"seriesIds": act["ids"], "monitored": bool(monitored)}, hdr)


# ── move to holding / put it back ─────────────────────────────────────────────
def _index(scan):
    with _LOCK:
        if _SCAN["index"] is None or _SCAN["index"][0] != scan["at"]:
            idx = {}
            for cid, items in scan["cats"].items():
                for it in items:
                    for f in it["files"]:
                        idx[f["hid"]] = (cid, it, f)
            _SCAN["index"] = (scan["at"], idx)
        return _SCAN["index"][1]


def _vol_root(path):
    """Where a drive's holding folder lives: the root of the drive the file is on.
    (Tests pass hold_root so their holding folder stays inside their own temp tree.)"""
    t = _D.get("hold_root")
    if t and _np(path).startswith(_np(t) + os.sep):
        return os.path.normpath(t) + os.sep
    return _drive_root(path)


def _hold_dest(src, date):
    root = _vol_root(src)
    return os.path.join(root, HOLD_DIR, date, os.path.relpath(src, root))


def _readable(path):
    try:
        with open(_lp(path), "rb") as f:
            return len(f.read(65536)) > 0
    except OSError:
        return False


def _check_one(cid, it, f, scan, picked, held, pins, now):
    """Every reason not to move this one file. Returns '' when it is safe."""
    src = f["path"]
    if not _CAT[cid]["action"] or f["role"] == "info":
        return "This list is for information only; nothing in it can be moved."
    if it["pin"] in pins:
        return "Marked \"Keep forever\"."
    if not os.path.isabs(src) or _np(src) != _np(os.path.abspath(src)) or ".." in src.replace("/", os.sep).split(os.sep):
        return "Not a full, plain path."
    n = _np(src)
    if (os.sep + _np(HOLD_DIR) + os.sep) in n + os.sep:
        return "Already inside a holding folder."
    roots = [_np(r) for r in scan.get("roots", [])]
    root = next((r for r in roots if n.startswith(r.rstrip(os.sep) + os.sep)), None)
    if not root:
        return "Not inside a library folder that was scanned."
    if root.rstrip(os.sep) == _np(_drive_root(src)).rstrip(os.sep):
        return "The library folder is a whole drive; refusing."
    if n in held:
        return "Already in holding."
    if not os.path.lexists(_lp(src)):
        return "No longer there. Scan again."
    if _is_reparse(src):
        return "It is a link, not a real file."
    try:
        st = os.lstat(_lp(src))
    except OSError as e:
        return "Could not be read: " + _err(e)
    if f.get("isDir"):
        if not stat.S_ISDIR(st.st_mode):
            return "Was a folder when scanned, is not now."
        for _b, _dirs, names in os.walk(_lp(src)):
            if names:
                return "The folder is not empty any more."
    else:
        if not stat.S_ISREG(st.st_mode):
            return "Not a plain file."
        if st.st_size != f["size"] or (f.get("mtime") and abs(int(st.st_mtime) - f["mtime"]) > 2):
            return "Changed since the scan. Scan again."
        if now - st.st_mtime < QUIET:
            return "Changed in the last 15 minutes; left alone."
    if cid == "duplicates":
        others = [o for o in it["files"] if o.get("ek") == f.get("ek") and o["fid"] != f["fid"]
                  and o["fid"] not in picked and _np(o["path"]) not in held]
        good = False
        for o in others:
            try:
                so = os.stat(_lp(o["path"]))
                if so.st_size <= 0 or not stat.S_ISREG(so.st_mode):
                    continue
                if so.st_ino and os.path.samestat(so, os.stat(_lp(src))):
                    return "The other copy is this same file under another path."
                if _readable(o["path"]):
                    good = True
                    break
            except OSError:
                continue
        if not good:
            return "No other readable copy would be left."
    dst = _hold_dest(src, _day(now))
    if _drive(dst).upper() != _drive(src).upper():
        return "Holding would be on another drive."
    if os.path.lexists(_lp(dst)):
        return "Something with this name is already in today's holding folder."
    return ""


def hold(ids, expect=None, preview=False):
    """Move these suggestion files into holding. `ids` are the files' ids from the last scan
    — a path is never taken from the caller. With preview=True nothing changes: the answer
    says exactly what would move and what each arr would be told."""
    ids = [str(x) for x in (ids if isinstance(ids, (list, tuple)) else [])]
    ids = list(dict.fromkeys(ids))
    if not ids:
        return {"ok": False, "error": "Nothing was chosen."}
    if len(ids) > MAX_BATCH:
        return {"ok": False, "error": f"At most {MAX_BATCH} files at a time."}
    with _LOCK:
        if _ST["running"]:
            return {"ok": False, "error": "A scan is running. Wait for it to finish."}
    scan = _scan()
    if not scan:
        return {"ok": False, "error": "Scan first."}
    now = time.time()
    if now - scan["at"] > STALE_SCAN:
        return {"ok": False, "error": "The last scan is more than a week old. Scan again first."}
    idx = _index(scan)
    with _LOCK:
        rows = _ledger()
        held, pins = _held_paths(rows), _pins()
        picked = {i.rsplit("::", 1)[-1] for i in ids}
        todo, skipped, seen = [], [], set()
        for hid in ids:
            hit = idx.get(hid)
            if not hit:
                skipped.append({"id": hid, "why": "Not in the last scan."})
                continue
            cid, it, f = hit
            if f["fid"] in seen:
                continue
            why = _check_one(cid, it, f, scan, picked, held, pins, now)
            if why:
                skipped.append({"id": hid, "path": f["path"], "why": why})
            else:
                seen.add(f["fid"])
                todo.append((cid, it, f))
        files, size = len(todo), sum(f["size"] for _c, _i, f in todo)
        acts, errs = _arr_plan([f["path"] for _c, _i, f in todo if not f.get("isDir")]) if todo else ([], [])
        plan = [{"name": a["name"], "kind": a["kind"], "count": len(a["ids"]), "titles": a["titles"][:20]} for a in acts]
        base = {"files": files, "bytes": size, "skipped": skipped, "arr": plan, "arrErrors": errs,
                "holdDir": HOLD_DIR, "date": _day(now)}
        if preview:
            return {"ok": not errs and files > 0, "preview": True, **base,
                    **({"error": "; ".join(errs) + ". Nothing can be moved until it answers, because it "
                                 "could download these again."} if errs else {})}
        if errs:
            return {"ok": False, "error": "; ".join(errs) + ". Nothing was moved, because it could download "
                                                             "these again.", **base, "moved": 0}
        if not todo:
            return {"ok": False, "error": "Nothing could be moved.", **base, "moved": 0}
        if not isinstance(expect, dict) or _int(expect.get("files"), -1) != files or _int(expect.get("bytes"), -1) != size:
            return {"ok": False, "error": "What would move no longer matches what you confirmed. Nothing was moved.",
                    **base, "moved": 0}
        # 1. write the ledger first, so a move can never happen without a record of it
        batch = hashlib.sha1(f"{now}{ids[0]}".encode()).hexdigest()[:10]
        entries = []
        for cid, it, f in todo:
            src = f["path"]
            entries.append({"id": f"{batch}-{f['fid']}", "batch": batch, "at": int(now), "date": _day(now), "cat": cid,
                            "item": it["id"], "title": it["title"], "year": it.get("year"), "poster": it.get("poster"),
                            "src": src, "dst": _hold_dest(src, _day(now)), "size": f["size"],
                            "isDir": bool(f.get("isDir")), "state": "moving", "arr": []})
        rows += entries
        _ledger_save(rows)
        # 2. the arrs stop monitoring — before any file moves
        told = []
        try:
            for a in acts:
                _arr_set(a, False)
                told.append(a)
        except Exception as e:
            for a in told:                                   # put back what we changed
                try:
                    _arr_set(a, True)
                except Exception:
                    pass
            for en in entries:
                en["state"] = "failed"
                en["error"] = "an arr refused"
            _ledger_save(rows)
            return {"ok": False, "error": f"Could not tell an arr to stop monitoring ({_err(e)}). Nothing was moved.",
                    **base, "moved": 0}
        # 3. the renames — same drive, never over an existing name
        moved, failed = [], []
        for en in entries:
            src, dst = en["src"], en["dst"]
            try:
                if _drive(src).upper() != _drive(dst).upper() or os.path.lexists(_lp(dst)):
                    raise OSError("destination not safe")
                os.makedirs(_lp(os.path.dirname(dst)), exist_ok=True)
                os.rename(_lp(src), _lp(dst))                # a rename cannot cross drives or copy data
                en["state"] = "held"
                en["arr"] = [{"ckey": a["ckey"], "kind": a["kind"], "ids": a["ids"], "name": a["name"]}
                             for a in acts if _np(src) in a["paths"]]
                moved.append(en)
                try:                                         # a note on the drive itself, in case the ledger is lost
                    with open(_lp(os.path.join(_vol_root(dst), HOLD_DIR, en["date"], "_where-these-came-from.txt")),
                              "a", encoding="utf-8") as m:
                        m.write(json.dumps({"from": src, "to": dst, "size": en["size"], "at": en["at"]},
                                           ensure_ascii=False) + "\n")
                except OSError:
                    pass
            except OSError as e:
                en["state"] = "failed"
                en["error"] = _err(e)
                failed.append({"path": src, "why": "Could not be moved (in use?): " + _err(e)})
        # 4. an arr that was told to stop for files that did not move is told to carry on
        moved_np = {_np(en["src"]) for en in moved}
        for a in acts:
            if not any(p in moved_np for p in a["paths"]):
                try:
                    _arr_set(a, True)
                except Exception:
                    pass
        _ledger_save(rows)
    return {"ok": bool(moved), **base, "moved": len(moved), "movedBytes": sum(en["size"] for en in moved),
            "failed": failed, "skipped": skipped + failed}


def restore(ids):
    """Put these back exactly where they were."""
    ids = [str(x) for x in (ids if isinstance(ids, (list, tuple)) else [])]
    if not ids:
        return {"ok": False, "error": "Nothing was chosen."}
    back, skipped, arr_notes = 0, [], []
    with _LOCK:
        rows = _ledger()
        by = {r["id"]: r for r in rows}
        for i in ids:
            r = by.get(i)
            if not r or r.get("state") != "held":
                skipped.append({"id": i, "why": "Not in holding."})
                continue
            src, dst = r["src"], r["dst"]
            try:
                if not os.path.lexists(_lp(dst)):
                    raise OSError("it is no longer in the holding folder")
                if os.path.lexists(_lp(src)):
                    raise OSError("something is already at its old place")
                if _drive(src).upper() != _drive(dst).upper():
                    raise OSError("not on the same drive")
                os.makedirs(_lp(os.path.dirname(src)), exist_ok=True)
                os.rename(_lp(dst), _lp(src))
                r["state"] = "restored"
                r["restoredAt"] = int(time.time())
                back += 1
            except OSError as e:
                skipped.append({"id": i, "path": src, "why": "Could not be put back: " + _err(e)})
                continue
            for a in r.get("arr") or []:
                try:
                    _arr_set(a, True)
                except Exception as e:
                    arr_notes.append(f"{a.get('name') or a['ckey']} was not told to monitor it again ({_err(e)}).")
        _ledger_save(rows)
    return {"ok": back > 0, "restored": back, "skipped": skipped, "notes": arr_notes}


def holding():
    """What is in holding, newest first, and what is marked Keep forever."""
    rows = [r for r in _ledger() if r.get("state") == "held"]
    rows.sort(key=lambda r: (-r.get("at", 0), r.get("src", "")))
    items = [{"id": r["id"], "title": r.get("title") or os.path.basename(r["src"]), "year": r.get("year"),
              "poster": r.get("poster"), "cat": r.get("cat"), "catLabel": (_CAT.get(r.get("cat")) or {}).get("label", ""),
              "src": r["src"], "dst": r["dst"], "size": r.get("size") or 0, "at": r.get("at"), "date": r.get("date"),
              "drive": _drive(r["src"]).upper(), "isDir": bool(r.get("isDir")),
              "arr": [f"{a.get('name') or a['ckey']} stopped monitoring it" for a in r.get("arr") or []]} for r in rows]
    pins = [{"key": k, "title": v.get("title") or k, "at": v.get("at")} for k, v in _pins().items()]
    pins.sort(key=lambda p: -(p["at"] or 0))
    return {"ok": True, "items": items, "count": len(items), "bytes": sum(i["size"] for i in items),
            "pins": pins, "holdDir": HOLD_DIR, "emptyPhrase": EMPTY_PHRASE}


def empty_holding(ids, confirm=""):
    """PERMANENT. Removes these ledger entries' files from their holding folder — the only
    thing in this module that frees space, and the only thing that cannot be undone.
    Needs the exact ids and the typed phrase. Only ever reached from its own endpoint."""
    if confirm != EMPTY_PHRASE:
        return {"ok": False, "error": f"Type {EMPTY_PHRASE} to confirm."}
    ids = [str(x) for x in (ids if isinstance(ids, (list, tuple)) else [])]
    if not ids:
        return {"ok": False, "error": "Nothing was chosen."}
    gone, freed, skipped = 0, 0, []
    with _LOCK:
        rows = _ledger()
        by = {r["id"]: r for r in rows}
        for i in ids:
            r = by.get(i)
            if not r or r.get("state") != "held":
                skipped.append({"id": i, "why": "Not in holding."})
                continue
            dst = r["dst"]
            inside = _np(os.path.join(_vol_root(dst), HOLD_DIR)) + os.sep
            try:
                if not _np(dst).startswith(inside) or _is_reparse(dst):
                    raise OSError("not inside a holding folder")
                if r.get("isDir"):
                    os.rmdir(_lp(dst))                       # only ever an empty folder
                else:
                    if not os.path.isfile(_lp(dst)):
                        raise OSError("not a file")
                    os.remove(_lp(dst))
                r["state"] = "emptied"
                r["emptiedAt"] = int(time.time())
                gone += 1
                freed += r.get("size") or 0
            except OSError as e:
                skipped.append({"id": i, "path": dst, "why": _err(e)})
        _ledger_save(rows)
    return {"ok": gone > 0, "removed": gone, "freedBytes": freed, "skipped": skipped}


# ── one door for app.py ───────────────────────────────────────────────────────
def route(method, path, q=None, body=None):
    """Everything under /api/studio/autopilot/. app.py checks the owner before calling."""
    q, body = q or {}, body or {}
    name = path.rsplit("/api/studio/autopilot/", 1)[-1].strip("/")
    if method == "GET":
        if name == "scan":
            return status()
        if name == "suggestions":
            return suggestions(q.get("cat") or "duplicates", q.get("page") or 1, q.get("size") or PAGE, q.get("drive") or "")
        if name == "holding":
            return holding()
    else:
        if name == "scan":
            return scan_stop() if body.get("stop") else scan_start()
        if name == "pin":
            return pin(body.get("key"), body.get("on", True) is not False, body.get("title") or "")
        if name == "hold":
            return hold(body.get("ids"), body.get("expect"), preview=body.get("preview") is True)
        if name == "restore":
            return restore(body.get("ids"))
        if name == "holding/empty":
            return empty_holding(body.get("ids"), str(body.get("confirm") or ""))
    return {"ok": False, "error": "No such autopilot action."}
