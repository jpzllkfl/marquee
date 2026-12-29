"""Library manager — the last reasons anyone opened Sonarr or Radarr, in Studio.

Five desks, all four instances at once (Radarr, Radarr 4K, Sonarr, Sonarr 4K):
  health     what each arr is complaining about in plain words, which search sites are
             off or failing (and since when — Prowlarr knows that, the arrs don't), free
             space per library folder, versions and updates. "Test all" search sites.
  history    one merged feed: grabbed, imported, failed, deleted, upgraded.
  stuck      downloads that finished but won't import, with the arr's own reason, and
             two ways out: import anyway, or remove + block + look for another.
  blocklist  what has been blocked, and un-blocking one.
  titles     every film and series: quality profile, monitored, seasons, size, search.

app.py hands in its helpers once (see `configure`). Nothing here prints or returns a key:
history rows are rebuilt field by field because an arr's "grabbed" record carries the
indexer download link, key and all.

HARD RULES kept in this file
  · Quality profiles are read, never written. A title can only be moved to a profile that
    already exists on its own instance. No request this module can make touches
    /qualityprofile or /qualitydefinition (see _ALLOWED — every write goes through it).
  · No cams: a film that isn't out to own is never searched from here.
  · A download made of programs (.exe/.scr/.lnk …) instead of video is malware. It is
    flagged, and the only thing offered is remove-and-block; it can never be imported.
  · Nothing is deleted from the library: no title, no file, no folder. Indexers, download
    clients and root folders are not edited.

The arrs' /diskspace is never called: with an unreachable drive it hangs for minutes.
Free space comes from /rootfolder plus a local, time-boxed disk_usage for the total.
"""
import datetime, json, os, re, shutil, threading, time, urllib.error, urllib.parse, urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor

try:
    from wanted import film_release           # one definition of "out to own" (no cams)
except Exception:                             # pragma: no cover - wanted.py is always there
    film_release = None

_D = {}
_LOCK = threading.Lock()
_CACHE = {}                    # key tuple -> (time, value)
_POOL = ThreadPoolExecutor(max_workers=12)    # one job per instance
_SUB = ThreadPoolExecutor(max_workers=16)     # the small reads inside a job (never waits on _POOL)

TTL_HEALTH, TTL_HISTORY, TTL_QUEUE, TTL_BLOCK, TTL_TITLES, TTL_PROFILES = 45, 45, 30, 45, 60, 300
PAGE = 40
PROWLARR_URL = os.environ.get("MARQUEE_PROWLARR_URL", "http://127.0.0.1:9696")
PROWLARR_CFG = os.environ.get("MARQUEE_PROWLARR_CFG", r"C:\ProgramData\Prowlarr\config.xml")

VIDEO_EXT = {".mkv", ".mp4", ".m4v", ".avi", ".mov", ".wmv", ".ts", ".m2ts", ".mpg", ".mpeg",
             ".webm", ".flv", ".divx", ".ogm", ".iso", ".vob"}
# Things that run instead of play. Seen on this machine dressed up as TV episodes.
DANGER_EXT = {".exe", ".scr", ".lnk", ".bat", ".cmd", ".com", ".pif", ".msi", ".vbs", ".vbe",
              ".js", ".jse", ".wsf", ".ps1", ".hta", ".jar", ".cpl", ".dll", ".apk", ".reg"}


def configure(arrs, key, get, post, put, delete=None):
    """arrs: [(name, base, 'movie'|'tv', cfgkey)], key(cfgkey)->api key,
    get(url, headers, timeout), post(url, body, headers, timeout), put(url, body, headers).
    delete(url, body, headers) is optional — app.py has none, so one lives here."""
    _D.update(arrs=list(arrs), key=key, get=get, post=post, put=put, delete=delete or _http_delete)


# ── plumbing ──────────────────────────────────────────────────────────────────
def _http_delete(url, body=None, headers=None, timeout=30):
    h = dict(headers or {})
    data = None
    if body is not None:
        h["Content-Type"] = "application/json"
        data = json.dumps(body).encode()
    req = urllib.request.Request(url, data=data, headers=h, method="DELETE")
    with urllib.request.urlopen(req, timeout=timeout) as r:
        b = r.read()
        return json.loads(b) if b else {}


def _cached(key, ttl, fn, fresh=False):
    now = time.time()
    if not fresh:
        with _LOCK:
            c = _CACHE.get(key)
            if c and now - c[0] < ttl:
                return c[1]
    v = fn()
    with _LOCK:
        _CACHE[key] = (time.time(), v)
    return v


def invalidate(*prefixes):
    """Drop cached reads. No prefix = everything."""
    with _LOCK:
        if not prefixes:
            _CACHE.clear()
            return
        for k in [k for k in _CACHE if str(k[0]) in prefixes]:
            _CACHE.pop(k, None)


def _insts():
    """[{id, name, kind, base}] in the order app.py lists them."""
    return [{"id": ck, "name": name, "kind": kind, "base": base} for name, base, kind, ck in _D.get("arrs", [])]


def _inst(iid):
    for i in _insts():
        if i["id"] == iid:
            return i
    return None


def _hdr(iid):
    try:
        k = _D["key"](iid)
    except Exception:
        k = ""
    return {"X-Api-Key": k} if k else None


def _get(i, path, timeout=20):
    hdr = _hdr(i["id"])
    if not hdr:
        raise RuntimeError("not set up")
    return _D["get"](i["base"] + path, hdr, timeout)


# Every write this module can make, and nothing else. Quality profiles, indexers, download
# clients, root folders and title/file deletion are absent on purpose.
_ALLOWED = {
    "POST": (r"^/api/v3/command$", r"^/api/v3/indexer/testall$",
             r"^/api/v3/manualimport$"),          # "reprocess": re-reads files, changes nothing
    "PUT": (r"^/api/v3/movie/editor$", r"^/api/v3/series/editor$", r"^/api/v3/series/\d+$"),
    "DELETE": (r"^/api/v3/queue/\d+$", r"^/api/v3/queue/bulk$", r"^/api/v3/blocklist/\d+$"),
}
_COMMANDS = {"ManualImport", "EpisodeSearch", "SeasonSearch", "SeriesSearch", "MoviesSearch"}
_EDITOR_FIELDS = {"movieIds", "seriesIds", "monitored", "qualityProfileId"}


def _write(method, i, path, body=None, timeout=30):
    bare = path.split("?", 1)[0]
    if not any(re.match(p, bare) for p in _ALLOWED.get(method, ())):
        raise PermissionError(f"{method} {bare} is not something the library manager does")
    if bare == "/api/v3/command" and (body or {}).get("name") not in _COMMANDS:
        raise PermissionError("that command is not something the library manager does")
    if bare.endswith("/editor") and set(body or {}) - _EDITOR_FIELDS:
        raise PermissionError("the library manager only changes monitoring and the chosen profile")
    hdr = _hdr(i["id"])
    if not hdr:
        raise RuntimeError("not set up")
    url = i["base"] + path
    if method == "POST":
        return _D["post"](url, body, hdr, timeout)
    if method == "PUT":
        return _D["put"](url, body, hdr)
    return _D["delete"](url, body, hdr)


def _err(e):
    if isinstance(e, urllib.error.HTTPError):
        return f"it answered with an error ({e.code})"
    if isinstance(e, TimeoutError) or "timed out" in str(e).lower():
        return "it took too long to answer"
    if isinstance(e, (urllib.error.URLError, ConnectionError)):
        return "it isn't answering"
    return (str(e) or type(e).__name__)[:160]


def _int(v, d=0):
    try:
        return int(v)
    except (TypeError, ValueError):
        return d


def _now():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _site(name):
    return re.sub(r"\s*\(Prowlarr\)\s*$", "", name or "")


def _poster(images):
    url = None
    for im in images or []:
        if im.get("coverType") == "poster":
            url = im.get("remoteUrl") or None
            break
    if url and "image.tmdb.org/t/p/original/" in url:
        url = url.replace("/t/p/original/", "/t/p/w185/")
    return url


def _ep_label(season, episode):
    return f"S{_int(season):02d}E{_int(episode):02d}"


def _ext(name):
    return os.path.splitext(str(name or "").strip().strip('"'))[1].lower()


def _each(fn, insts):
    """Run fn(instance) for every instance at once; a dead instance becomes its error."""
    def one(i):
        try:
            return i, fn(i), None
        except Exception as e:
            return i, None, _err(e)
    return list(_POOL.map(one, insts))


def _pick(iid, kind="all"):
    out = []
    for i in _insts():
        if iid not in (None, "", "all") and i["id"] != iid:
            continue
        if kind in ("movie", "tv") and i["kind"] != kind:
            continue
        out.append(i)
    return out


def _title_key(t):
    t = (t or "").lower()
    for art in ("the ", "a ", "an "):
        if t.startswith(art):
            return t[len(art):]
    return t


# ── 1. health ─────────────────────────────────────────────────────────────────
def _short_list(text, sep, keep=4):
    parts = [p.strip() for p in text.split(sep) if p.strip()]
    if len(parts) <= keep:
        return ", ".join(parts)
    return ", ".join(parts[:keep]) + f" and {len(parts) - keep} more"


def _plain_health(source, msg, kind):
    """(headline in plain words, the app's own wording when it adds something)."""
    app = {"movie": "Radarr", "tv": "Sonarr"}.get(kind, "Prowlarr")
    m = msg or ""
    after = m.split(":", 1)[1].strip() if ":" in m else ""
    s = source or ""
    if s == "RootFolderCheck":
        return (f"Library folders that can't be reached: {_short_list(after, '|')}. "
                "A drive is unplugged or the NAS is off — titles stored there can't be checked or upgraded."), ""
    if s == "MovieCollectionRootFolderCheck":
        # "…: <folder> (Collection A, Collection B) | <folder> (Collection C)"
        folders, n = [], 0
        for seg in after.split(" | "):
            folder, _, inside = seg.partition(" (")
            if folder.strip():
                folders.append(folder.strip())
            n += inside.count(", ") + 1 if inside else 0
        return (f"{n or 'Some'} film collections point at folders that can't be reached: {_short_list('|'.join(folders), '|')}. "
                "New films from those collections can't be added until that is fixed."), ""
    if s == "UpdateCheck":
        return f"A newer {app} is available ({after or 'new version'}).", ""
    if s in ("IndexerStatusCheck", "IndexerLongTermStatusCheck"):
        if "all indexers" in m.lower():
            return "Every search site is failing right now, so nothing new can be found.", m
        long = " for more than 6 hours" if "Long" in s else ""
        return f"Search sites failing{long}: {after or 'see below'}.", ""
    if s in ("IndexerRssCheck", "IndexerSearchCheck"):
        what = "new releases won't be picked up automatically" if s == "IndexerRssCheck" else "searches will find nothing"
        return f"No search site is switched on, so {what}.", m
    if s in ("DownloadClientCheck", "DownloadClientStatusCheck"):
        if "no download client" in m.lower():
            return "No download app is connected, so nothing can be downloaded.", m
        return f"A download app isn't answering: {after or m}.", m
    if s in ("DownloadClientRootFolderCheck", "DownloadClientSortingCheck", "DownloadClientRemovesCompletedDownloadsCheck"):
        return "A download app is set up in a way that can break imports.", m
    if s == "ImportMechanismCheck":
        return "Finished downloads aren't being imported automatically.", m
    if s == "RemotePathMappingCheck":
        return "The download app saves somewhere this app can't see, so imports fail.", m
    if s in ("RemovedSeriesCheck", "RemovedMovieCheck"):
        where = "TheTVDB" if kind == "tv" else "TMDB"
        head = re.split(r" (?:was|were) removed", m)[0]
        names = re.sub(r"\s*\((?:tvdbid|tmdbid) \d+\)", "", re.sub(r"^(Series|Movies?)\s+", "", head))
        return f"Removed from {where}, so no new information will arrive for: {names}.", ""
    if s in ("ImportListStatusCheck", "ImportListRootFolderCheck"):
        return "A list that adds titles automatically is failing.", m
    if s == "NotificationStatusCheck":
        return "A notification connection is failing.", m
    if s in ("ProxyCheck", "IndexerProxyStatusCheck"):
        return "A proxy used to reach search sites is failing.", m
    if s in ("ApplicationStatusCheck", "ApplicationLongTermStatusCheck"):
        return f"Prowlarr can't hand its search sites to: {after or 'an app'}.", m
    if s == "SystemTimeCheck":
        return "This computer's clock is off, which can break downloads.", m
    return m, ""


def _disk_total(path):
    """(total bytes, free bytes) for the drive a folder sits on, or (None, None).
    Time-boxed: a dropped USB drive must not hang the page."""
    drive = os.path.splitdrive(path or "")[0]
    if not drive or drive.startswith("\\\\"):
        return None, None

    def run():
        u = shutil.disk_usage(drive + os.sep)
        return u.total, u.free
    try:
        return _cached(("du", drive.upper()), 120, lambda: _SUB.submit(run).result(timeout=3))
    except Exception:
        return None, None


def _prowlarr():
    """Which search sites Prowlarr itself has parked for failing, and since when."""
    if not os.path.exists(PROWLARR_CFG):
        return None
    try:
        key = ET.parse(PROWLARR_CFG).getroot().findtext("ApiKey") or ""
    except Exception:
        key = ""
    if not key:
        return None
    hdr = {"X-Api-Key": key}
    get = _D["get"]
    try:
        ix = get(PROWLARR_URL + "/api/v1/indexer", hdr, 10) or []
        st = get(PROWLARR_URL + "/api/v1/indexerstatus", hdr, 10) or []
    except Exception as e:
        return {"up": False, "error": _err(e), "version": None, "indexers": [], "messages": []}
    now = _now()
    failing = {}
    for s in st:
        till = s.get("disabledTill")
        if till and till > now:
            failing[s.get("indexerId")] = {"since": s.get("initialFailure"), "last": s.get("mostRecentFailure"), "until": till}
    out = []
    for x in ix:
        f = failing.get(x.get("id")) if x.get("enable") else None
        out.append({"name": x.get("name") or "?", "protocol": x.get("protocol"), "on": bool(x.get("enable")),
                    "state": "failing" if f else ("ok" if x.get("enable") else "off"),
                    "since": (f or {}).get("since"), "last": (f or {}).get("last"), "until": (f or {}).get("until")})
    msgs, version = [], None
    try:
        version = (get(PROWLARR_URL + "/api/v1/system/status", hdr, 8) or {}).get("version")
        for h in get(PROWLARR_URL + "/api/v1/health", hdr, 8) or []:
            text, detail = _plain_health(h.get("source"), h.get("message"), "prowlarr")
            msgs.append({"level": "error" if h.get("type") == "error" else "warning", "text": text[:600],
                         "detail": (detail or "")[:600], "source": h.get("source")})
    except Exception:
        pass
    out.sort(key=lambda r: ({"failing": 0, "ok": 1, "off": 2}[r["state"]], r["name"].lower()))
    return {"up": True, "error": None, "version": version, "indexers": out, "messages": msgs}


def _health_one(i, prow):
    kind = i["kind"]
    out = {"id": i["id"], "name": i["name"], "kind": kind, "up": True, "error": None, "version": None,
           "update": None, "messages": [], "indexers": [], "roots": [], "alarm": None}
    status = _get(i, "/api/v3/system/status", 8) or {}
    out["version"] = status.get("version")

    def part(path, timeout, default):
        try:
            return _get(i, path, timeout)
        except Exception:
            return default
    futs = [_SUB.submit(part, "/api/v3/health", 15, None),
            _SUB.submit(part, "/api/v3/indexer", 15, None),
            _SUB.submit(part, "/api/v3/indexerstatus", 8, []),     # 404 on today's arrs; harmless
            _SUB.submit(part, "/api/v3/rootfolder", 25, None),
            _SUB.submit(part, "/api/v3/update", 10, [])]
    health_, ix, ixs, roots, upd = (f.result() for f in futs)

    for h in health_ or []:
        if h.get("source") == "UpdateCheck":
            continue                                             # shown as the update line instead
        text, detail = _plain_health(h.get("source"), h.get("message"), kind)
        out["messages"].append({"level": "error" if h.get("type") == "error" else "warning",
                                "text": text[:600], "detail": (detail or "")[:600], "source": h.get("source")})
    out["messages"].sort(key=lambda m: 0 if m["level"] == "error" else 1)
    if health_ is None:
        out["messages"].append({"level": "warning", "text": "Couldn't read this app's own health check.", "detail": "", "source": "marquee"})

    upd = upd if isinstance(upd, list) else []
    newest = next((u for u in upd if u.get("latest")), None) or (upd[0] if upd else None)
    if newest and not newest.get("installed") and newest.get("installable") and newest.get("version") != out["version"]:
        out["update"] = {"version": newest.get("version"), "date": (newest.get("releaseDate") or "")[:10] or None}

    # search sites
    pstate = {}
    if prow and prow.get("up"):
        pstate = {x["name"].lower(): x for x in prow["indexers"]}
    own = {s.get("indexerId"): s for s in (ixs if isinstance(ixs, list) else []) if isinstance(s, dict)}
    now = _now()
    on = 0
    for x in ix or []:
        bare = _site(x.get("name")) or "?"
        rss, auto, hand = bool(x.get("enableRss")), bool(x.get("enableAutomaticSearch")), bool(x.get("enableInteractiveSearch"))
        enabled = rss or auto or hand
        p = pstate.get(bare.lower())
        o = own.get(x.get("id")) or {}
        failing = bool(enabled and ((p and p["state"] == "failing") or ((o.get("disabledTill") or "") > now)))
        state = "failing" if failing else ("ok" if enabled else "off")
        note = ""
        if state == "off":
            note = ("Switched off in Prowlarr too" if (p and not p["on"]) else
                    "Off here but on in Prowlarr — the hand-over between them may have broken" if p else "Switched off")
        elif not (rss and auto):
            note = "Only partly on: " + ", ".join(w for w, v in (("new releases", rss), ("automatic search", auto), ("search by hand", hand)) if v)
        if enabled:
            on += 1
        out["indexers"].append({
            "id": x.get("id"), "name": bare, "protocol": x.get("protocol"), "state": state,
            "since": ((p or {}).get("since") or o.get("initialFailure")) if failing else None,
            "last": ((p or {}).get("last") or o.get("mostRecentFailure")) if failing else None,
            "until": ((p or {}).get("until") or o.get("disabledTill")) if failing else None,
            "drift": bool(state == "off" and p and p["on"]), "note": note})
    out["indexers"].sort(key=lambda r: ({"failing": 0, "off": 1, "ok": 2}[r["state"]], r["name"].lower()))
    total = len(out["indexers"])
    out["indexerCounts"] = {"total": total, "on": on, "off": total - on,
                            "failing": sum(1 for r in out["indexers"] if r["state"] == "failing"),
                            "drift": sum(1 for r in out["indexers"] if r["drift"])}
    if ix is None:
        out["messages"].append({"level": "warning", "text": "Couldn't read this app's search sites.", "detail": "", "source": "marquee"})
    elif total == 0:
        out["alarm"] = f"{i['name']} has no search sites at all. It cannot find anything until Prowlarr hands them over again."
    elif on == 0:
        out["alarm"] = (f"Every search site in {i['name']} is switched off ({total} of {total}). It will find nothing — "
                        "no new episodes, no searches. This is the Prowlarr hand-over fault: it switches them all off without saying so.")

    seen = set()
    for r in roots or []:
        path = r.get("path") or ""
        if path in seen:
            continue
        seen.add(path)
        total_b, free_local = _disk_total(path)
        free = r.get("freeSpace")
        if free is None:
            free = free_local
        ok = r.get("accessible") is not False
        low = bool(ok and free is not None and (free < 20 * 2**30 or (total_b and free / total_b < 0.02)))
        out["roots"].append({"path": path, "free": free, "total": total_b, "accessible": ok, "low": low})
    out["roots"].sort(key=lambda r: r["path"].lower())
    if roots is None:
        out["messages"].append({"level": "warning", "text": "Couldn't read this app's library folders.", "detail": "", "source": "marquee"})
    return out


def health(fresh=False):
    def build():
        try:
            prow = _prowlarr()
        except Exception:
            prow = None
        res = []
        for i, v, err in _each(lambda inst: _health_one(inst, prow), _insts()):
            if v is None:
                v = {"id": i["id"], "name": i["name"], "kind": i["kind"], "up": False, "error": err, "version": None,
                     "update": None, "messages": [], "indexers": [], "roots": [], "alarm": None,
                     "indexerCounts": {"total": 0, "on": 0, "off": 0, "failing": 0, "drift": 0}}
            res.append(v)
        live = [r for r in res if r["error"] != "not set up"]
        problems = sum(len(r["messages"]) + (1 if r["alarm"] else 0) + (0 if r["up"] else 1) for r in live)
        return {"ok": True, "instances": res, "prowlarr": prow, "built": int(time.time()),
                "counts": {"problems": problems,
                           "alarms": sum(1 for r in live if r["alarm"]),
                           "down": sum(1 for r in live if not r["up"]),
                           "indexersOff": sum(r["indexerCounts"]["off"] for r in live),
                           "indexersFailing": sum(r["indexerCounts"]["failing"] for r in live),
                           "lowDrives": len({os.path.splitdrive(x["path"])[0].upper() for r in live for x in r["roots"] if x["low"]}),
                           "updates": sum(1 for r in live if r["update"])}}
    return _cached(("health",), TTL_HEALTH, build, fresh)


def test_indexers(iid="all"):
    """Ask each arr to test every search site it has. Changes nothing."""
    insts = [i for i in _pick(iid) if _hdr(i["id"])]
    if not insts:
        return {"ok": False, "error": "That Sonarr/Radarr isn't set up."}

    def run(i):
        names = {x.get("id"): _site(x.get("name")) or "?" for x in (_get(i, "/api/v3/indexer", 15) or [])}
        try:
            res = _write("POST", i, "/api/v3/indexer/testall", {}, 120)
        except urllib.error.HTTPError as e:                      # the arr answers 400 when any site fails
            try:
                res = json.loads(e.read() or b"[]")
            except Exception:
                raise e
        rows = []
        for r in res if isinstance(res, list) else []:
            fails = [f.get("errorMessage") or "" for f in (r.get("validationFailures") or [])]
            rows.append({"id": r.get("id"), "name": names.get(r.get("id"), f"#{r.get('id')}"),
                         "ok": bool(r.get("isValid")), "error": "; ".join(x for x in fails if x)[:300]})
        rows.sort(key=lambda r: (r["ok"], r["name"].lower()))
        return rows
    out = []
    for i, rows, err in _each(run, insts):
        out.append({"id": i["id"], "name": i["name"], "error": err, "results": rows or [],
                    "passed": sum(1 for r in rows or [] if r["ok"]), "failed": sum(1 for r in rows or [] if not r["ok"])})
    invalidate("health")
    return {"ok": True, "instances": out, "passed": sum(o["passed"] for o in out), "failed": sum(o["failed"] for o in out)}


# ── 2. history ────────────────────────────────────────────────────────────────
# our word -> the arr's numeric eventType filter
_EV_CODES = {
    "tv": {"grabbed": 1, "failed": 4, "deleted": 5, "upgraded": 5, "renamed": 6, "ignored": 7},
    "movie": {"grabbed": 1, "failed": 4, "deleted": 6, "upgraded": 6, "renamed": 9, "ignored": 7},
}
_EVENTS = ("grabbed", "imported", "failed", "deleted", "upgraded", "renamed", "ignored")
_DELETE_WHY = {"Manual": "Removed by hand", "MissingFromDisk": "The file vanished from the disk",
               "Upgrade": "Replaced by a better copy", "NoLinkedEpisodes": "No longer matched to an episode",
               "ManualOverride": "Replaced by hand"}


_FAIL_WHY = (
    ("aborted, cannot be completed", "Too much of it was missing on usenet to finish the download."),
    ("manually marked as failed", "Marked as failed by hand."),
    ("manually ignored", "Set aside by hand."),
    ("stalled", "The download stalled — nobody was sharing it."),
    ("unpacking failed", "It downloaded but couldn't be unpacked."),
    ("password", "It is locked with a password."),
    ("download wasn't grabbed by", "It was put in the download app by hand, not by this app."),
)


def _plain_fail(msg):
    low = (msg or "").lower()
    for needle, plain in _FAIL_WHY:
        if needle in low:
            return plain
    return (msg or "").strip()


def _event(rec):
    t = rec.get("eventType") or ""
    if t == "grabbed":
        return "grabbed"
    if t in ("downloadFolderImported", "seriesFolderImported", "movieFolderImported"):
        return "imported"
    if t == "downloadFailed":
        return "failed"
    if t in ("episodeFileDeleted", "movieFileDeleted"):
        return "upgraded" if (rec.get("data") or {}).get("reason") == "Upgrade" else "deleted"
    if t in ("episodeFileRenamed", "movieFileRenamed"):
        return "renamed"
    if t == "downloadIgnored":
        return "ignored"
    return "other"


def _history_row(i, rec):
    """Built field by field: rec['data'] can hold a download link with a key in it."""
    data = rec.get("data") or {}
    ev = _event(rec)
    kind = i["kind"]
    if kind == "movie":
        m = rec.get("movie") or {}
        title, year, poster, sub, tid = m.get("title") or "Unknown film", m.get("year"), _poster(m.get("images")), "", rec.get("movieId")
    else:
        s, e = rec.get("series") or {}, rec.get("episode") or {}
        title, year, poster, tid = s.get("title") or "Unknown series", s.get("year"), _poster(s.get("images")), rec.get("seriesId")
        sub = _ep_label(e.get("seasonNumber"), e.get("episodeNumber")) if e else ""
        if e.get("title"):
            sub += f" · {e['title']}"
    src = rec.get("sourceTitle") or ""
    if "\\" in src or "/" in src:
        src = re.split(r"[\\/]", src)[-1]                        # a file name, not a whole path
    why = ""
    if ev == "failed":
        why = _plain_fail(data.get("message"))
    elif ev in ("deleted", "upgraded"):
        why = _DELETE_WHY.get(data.get("reason") or "", data.get("reason") or "")
    elif ev == "ignored":
        why = _plain_fail(data.get("message"))
    return {
        "key": f"{i['id']}:{rec.get('id')}", "inst": i["id"], "instName": i["name"], "kind": kind,
        "event": ev, "title": title, "year": year or None, "poster": poster, "sub": sub, "titleId": tid,
        "release": src, "quality": ((rec.get("quality") or {}).get("quality") or {}).get("name"),
        "date": rec.get("date"), "why": str(why)[:300],
        "indexer": _site(data.get("indexer")) or None,
        "client": data.get("downloadClientName") or data.get("downloadClient") or None,
        "size": _int(data.get("size")) or None,
    }


def history(kind="all", event="all", iid="all", page=1, size=PAGE, fresh=False):
    kind = {"movies": "movie", "films": "movie", "film": "movie", "series": "tv", "show": "tv"}.get(kind, kind)
    event = event if event in _EVENTS else "all"
    size = max(10, min(_int(size, PAGE), 100))
    page = max(1, _int(page, 1))
    insts = _pick(iid, kind)
    # "imported" is two arr events and "deleted"/"upgraded" share one, so those are split
    # here from a deeper read; the rest are filtered by the arr itself.
    local = event in ("imported", "deleted", "upgraded")
    need = (page * size + 1) * (3 if local else 1)
    depth = min(1000, -(-need // 250) * 250)

    def fetch(i):
        code = _EV_CODES[i["kind"]].get(event) if event != "all" else None
        codes = f"&eventType={code}" if code else ""
        inc = "&includeMovie=true" if i["kind"] == "movie" else "&includeSeries=true&includeEpisode=true"

        def run():
            r = _get(i, f"/api/v3/history?page=1&pageSize={depth}&sortKey=date&sortDirection=descending{inc}{codes}", 40) or {}
            return {"total": _int(r.get("totalRecords")), "rows": [_history_row(i, x) for x in (r.get("records") or [])]}
        return _cached(("history", i["id"], codes, depth), TTL_HISTORY, run, fresh)

    rows, down, total, capped = [], [], 0, False
    for i, v, err in _each(fetch, insts):
        if v is None:
            if err != "not set up":
                down.append({"id": i["id"], "name": i["name"], "error": err})
            continue
        got = v["rows"]
        if event != "all":
            got = [r for r in got if r["event"] == event]
        rows.extend(got)
        total += v["total"]
        capped = capped or v["total"] > len(v["rows"])
    rows.sort(key=lambda r: r.get("date") or "", reverse=True)
    start = (page - 1) * size
    return {"ok": True, "items": rows[start:start + size], "page": page, "size": size,
            "more": len(rows) > start + size, "deeper": bool(capped and depth >= 1000 and len(rows) <= start + size),
            "total": None if local else total, "down": down}


# ── 3. stuck imports ──────────────────────────────────────────────────────────
_STUCK_STATES = {"importPending", "importBlocked", "failedPending", "failed"}
_REASONS = (
    ("no files found are eligible", "Nothing in the download can be imported — there is no usable video file in it."),
    ("series title mismatch", "The release name doesn't match the show closely enough, so it won't import on its own."),
    ("movie title mismatch", "The release name doesn't match the film closely enough, so it won't import on its own."),
    ("unknown series", "It can't tell which show this is."),
    ("unknown movie", "It can't tell which film this is."),
    ("not a custom format upgrade", "You already have a copy that scores as well or better."),
    ("not an upgrade", "You already have a copy that is as good or better."),
    ("sample", "This looks like a short sample clip, not the full video."),
    ("unable to parse", "It can't work out which episode or film this file is."),
    ("invalid season or episode", "It can't work out which episode this file is."),
    ("was not found in the grabbed release", "The files inside aren't the episodes that were asked for."),
    ("unexpected", "The files inside aren't what was asked for."),
    ("archive", "It is still packed in an archive (rar/zip) and has to be unpacked first."),
    ("executable", "It contains a program, not a video."),
    ("dangerous", "It contains a program, not a video."),
    ("same filesize", "It is the same size as the copy you already have."),
    ("already imported", "This was already imported."),
    ("not accessible", "The download folder can't be reached — a drive may be unplugged."),
    ("does not exist", "The download folder can't be found — a drive may be unplugged, or it was already moved."),
    ("locked", "The file is still in use by another program."),
    ("free space", "There isn't enough free space where it would be stored."),
    ("has a runtime", "The video is far shorter than it should be."),
    ("tba title", "The episode doesn't have its real title yet; it will import by itself within a day."),
    ("release was not grabbed", "It can't tell which episodes this download was meant for."),
    ("one or more episodes expected", "Some of the episodes this download promised are missing from it."),
    ("existing file", "A copy is already in the library."),
)


def _plain_reason(msg):
    low = (msg or "").lower()
    for needle, plain in _REASONS:
        if needle in low:
            return plain
    return (msg or "").strip()


def _scan_folder(path):
    """(dangerous file names, video count, looked) — looked is True, False (couldn't look)
    or "gone" (no such folder). Local, read-only, time-boxed."""
    def run():
        bad, vids, n = [], 0, 0
        if os.path.isfile(path):
            e = _ext(path)
            return ([os.path.basename(path)] if e in DANGER_EXT else []), (1 if e in VIDEO_EXT else 0), True
        if not os.path.isdir(path):
            # only call it gone when the drive itself is there
            drive = os.path.splitdrive(path)[0]
            return [], 0, ("gone" if drive and os.path.isdir(drive + os.sep) else False)
        for _root, _dirs, files in os.walk(path):
            for f in files:
                n += 1
                e = _ext(f)
                if e in DANGER_EXT:
                    bad.append(f)
                elif e in VIDEO_EXT:
                    vids += 1
                if n > 3000:
                    return bad, vids, True
        return bad, vids, True
    try:
        return _SUB.submit(run).result(timeout=4)
    except Exception:
        return [], 0, False


def _queue_raw(i, fresh=False):
    inc = "&includeMovie=true" if i["kind"] == "movie" else "&includeSeries=true&includeEpisode=true"
    return _cached(("queue", i["id"]), TTL_QUEUE, lambda: (_get(
        i, "/api/v3/queue?page=1&pageSize=2000&includeUnknownSeriesItems=true&includeUnknownMovieItems=true" + inc, 20) or {}).get("records") or [], fresh)


def _is_stuck(r):
    return (r.get("trackedDownloadStatus") in ("warning", "error")
            or r.get("trackedDownloadState") in _STUCK_STATES
            or r.get("status") in ("warning", "failed"))


def _groups(i, fresh=False):
    """Stuck queue records, one group per download (a season pack is many records)."""
    groups = {}
    for r in _queue_raw(i, fresh):
        if not _is_stuck(r):
            continue
        gid = str(r.get("downloadId") or f"q{r.get('id')}")
        g = groups.setdefault(gid, {"records": [], "downloadId": r.get("downloadId") or None})
        g["records"].append(r)
    return groups


def _group_row(i, gid, g):
    recs = g["records"]
    first = recs[0]
    kind = i["kind"]
    raw, names = [], [first.get("title") or "", first.get("outputPath") or ""]
    for r in recs:
        for sm in r.get("statusMessages") or []:
            if sm.get("title"):
                names.append(sm["title"])
            for m in sm.get("messages") or []:
                if m and m not in raw:
                    raw.append(m)
        if r.get("errorMessage") and r["errorMessage"] not in raw:
            raw.append(r["errorMessage"])
    out_path = first.get("outputPath") or ""
    bad_files, vids, looked = _scan_folder(out_path) if out_path else ([], 0, False)
    named_bad = [n for n in names if _ext(n) in DANGER_EXT]
    said_bad = any(("executable" in m.lower() or "dangerous" in m.lower()) for m in raw)
    fake = bool(named_bad or said_bad or (bad_files and vids == 0))
    fake_files = sorted({re.split(r"[\\/]", n)[-1] for n in named_bad} | set(bad_files))[:8]
    reasons = []
    for m in raw:
        p = _plain_reason(m)
        if p and p not in reasons:
            reasons.append(p)
    if bad_files and not fake:
        reasons.append(f"It also contains a program file ({bad_files[0]}). That file is never imported.")
    gone = looked == "gone"
    looked = looked is True
    if gone:
        reasons.append("The download folder is gone from the disk, so there is nothing left to import.")
    elif looked and vids == 0 and not fake and not any("no usable video" in x for x in reasons):
        reasons.append("The download folder holds no video file.")
    if not reasons:
        reasons.append({"importBlocked": "The import is blocked and needs a decision.",
                        "importPending": "The download finished but hasn't been imported.",
                        "failedPending": "The download failed.", "failed": "The download failed."}.get(
                            first.get("trackedDownloadState"), "The download needs attention."))
    if kind == "movie":
        m = first.get("movie") or {}
        title, year, poster, eps = m.get("title"), m.get("year"), _poster(m.get("images")), []
        title_id = first.get("movieId")
    else:
        s = first.get("series") or {}
        title, year, poster, title_id = s.get("title"), s.get("year"), _poster(s.get("images")), first.get("seriesId")
        eps = sorted({(_int((r.get("episode") or {}).get("seasonNumber", r.get("seasonNumber"))),
                       _int((r.get("episode") or {}).get("episodeNumber"))) for r in recs if r.get("episodeId")})
    added = min((r.get("added") for r in recs if r.get("added")), default=None)
    return {
        "key": f"{i['id']}:{gid}", "inst": i["id"], "instName": i["name"], "kind": kind, "ref": gid,
        "title": title or None, "year": year or None, "poster": poster, "titleId": title_id or None,
        "release": first.get("title") or "",
        "episodes": [_ep_label(s, e) for s, e in eps], "records": len(recs),
        "state": first.get("trackedDownloadState") or first.get("status") or "",
        "level": "error" if any(r.get("trackedDownloadStatus") == "error" for r in recs) else "warning",
        "reasons": reasons, "raw": raw[:6], "folder": out_path, "folderSeen": looked, "folderGone": gone, "videos": vids,
        "client": first.get("downloadClient"), "protocol": first.get("protocol"),
        "indexer": _site(first.get("indexer")) or None,
        "size": first.get("size") or None, "added": added,
        "fake": fake, "fakeFiles": fake_files,
        "canTryImport": bool(not fake and g["downloadId"] and not gone and not (looked and vids == 0)),
    }


def stuck(fresh=False):
    rows, down = [], []
    for i, groups, err in _each(lambda inst: _groups(inst, fresh), _insts()):
        if groups is None:
            if err != "not set up":
                down.append({"id": i["id"], "name": i["name"], "error": err})
            continue
        for gid, g in groups.items():
            rows.append(_group_row(i, gid, g))
    rows.sort(key=lambda r: (0 if r["fake"] else 1, r.get("added") or ""))
    return {"ok": True, "items": rows, "total": len(rows), "fakes": sum(1 for r in rows if r["fake"]), "down": down}


def _find_group(iid, ref):
    i = _inst(iid)
    if not i or not _hdr(iid):
        return None, None, "That Sonarr/Radarr isn't set up."
    try:
        g = _groups(i, fresh=True).get(str(ref))
    except Exception as e:
        return i, None, f"{i['name']}: {_err(e)}"
    if not g:
        return i, None, "That download is no longer in the queue."
    return i, g, None


def _candidates(i, download_id, known_id=None, known_title=""):
    """The arr's own view of what could be imported from one download (manual import).

    Never add seriesId/movieId to this GET: with one, the arr ignores the download and
    lists the title's LIBRARY folder instead.

    When the queue already knows which film/series the download was grabbed for but the
    file names alone didn't match, the files are handed back to the arr's "reprocess" with
    that title filled in — the same thing its own manual-import screen does. Reprocess
    changes nothing; if it fails the files simply stay unmatched."""
    q = f"/api/v3/manualimport?downloadId={urllib.parse.quote(str(download_id))}&filterExistingFiles=false"
    cands = _get(i, q, 90) or []
    movie = i["kind"] == "movie"
    kid = _int(known_id)
    loose = [c for c in cands if _ext(c.get("path")) in VIDEO_EXT
             and not ((c.get("movie") or {}).get("id") if movie else ((c.get("series") or {}).get("id") and c.get("episodes")))]
    if kid > 0 and loose:
        try:
            body = []
            for c in loose:
                item = {"id": c.get("id"), "path": c.get("path"), "quality": c.get("quality"),
                        "languages": c.get("languages") or [], "releaseGroup": c.get("releaseGroup"),
                        "downloadId": download_id, "indexerFlags": c.get("indexerFlags") or 0}
                if movie:
                    item["movieId"] = kid
                else:
                    item.update(seriesId=kid, seasonNumber=c.get("seasonNumber"), episodeIds=[],
                                releaseType=c.get("releaseType") or "unknown")
                body.append(item)
            res = _write("POST", i, "/api/v3/manualimport", body, 90)
            back = {r.get("id"): r for r in res if isinstance(r, dict)} if isinstance(res, list) else {}
            for c in loose:
                r = back.get(c.get("id"))
                if not r:
                    continue
                if movie:
                    c["movie"] = r.get("movie") or {"id": kid, "title": known_title, "year": None}
                    c["rejections"] = r.get("rejections") or []
                elif r.get("episodes"):
                    c["series"] = {"id": kid, "title": known_title}
                    c["episodes"] = r["episodes"]
                    c["rejections"] = r.get("rejections") or []
        except Exception:
            pass
    return cands


def _cand_view(i, c):
    name = c.get("relativePath") or os.path.basename(c.get("path") or "") or c.get("name") or ""
    ext = _ext(c.get("path") or name)
    danger, video = ext in DANGER_EXT, ext in VIDEO_EXT
    if i["kind"] == "movie":
        m = c.get("movie") or {}
        matched = bool(m.get("id"))
        to = (f"{m.get('title')}" + (f" ({m['year']})" if m.get("year") else "")) if matched else ""
    else:
        s, eps = c.get("series") or {}, c.get("episodes") or []
        matched = bool(s.get("id") and eps)
        to = (f"{s.get('title')} " + ", ".join(_ep_label(e.get("seasonNumber"), e.get("episodeNumber")) for e in eps[:6])
              + (f" +{len(eps) - 6}" if len(eps) > 6 else "")) if matched else (s.get("title") or "")
    notes = []
    for r in c.get("rejections") or []:
        p = _plain_reason(r.get("reason") or "")
        if p and p not in notes:
            notes.append(p)
    return {"name": name, "size": c.get("size") or 0, "quality": ((c.get("quality") or {}).get("quality") or {}).get("name"),
            "matched": matched, "to": to, "fake": danger, "video": video, "notes": notes,
            "ok": bool(matched and video and not danger)}


def stuck_files(iid, ref):
    i, g, err = _find_group(iid, ref)
    if err:
        return {"ok": False, "error": err}
    row = _group_row(i, str(ref), g)
    if row["fake"]:
        return {"ok": False, "fake": True, "error": "Fake file — not video. This can only be removed and blocked."}
    if not g["downloadId"]:
        return {"ok": False, "error": "This download has no id the import can use. Remove and block it instead."}
    try:
        cands = _candidates(i, g["downloadId"], row["titleId"], row["title"] or "")
    except Exception as e:
        return {"ok": False, "error": f"{i['name']} couldn't list the files: {_err(e)}."}
    files = [_cand_view(i, c) for c in cands]
    files.sort(key=lambda f: f["name"].lower())
    return {"ok": True, "files": files, "importable": sum(1 for f in files if f["ok"]), "total": len(files),
            "fakes": sum(1 for f in files if f["fake"]),
            "unmatched": sum(1 for f in files if f["video"] and not f["fake"] and not f["matched"]),
            "known": bool(row["titleId"]), "title": row["title"], "release": row["release"]}


def stuck_import(iid, ref):
    """Import anyway: hand the arr the files it matched, through its own manual import.
    Programs dressed as video are refused here no matter what the caller sends."""
    i, g, err = _find_group(iid, ref)
    if err:
        return {"ok": False, "error": err}
    row = _group_row(i, str(ref), g)
    if row["fake"]:
        return {"ok": False, "fake": True, "error": "Fake file — not video. It will not be imported; remove and block it."}
    if not g["downloadId"]:
        return {"ok": False, "error": "This download has no id the import can use."}
    try:
        cands = _candidates(i, g["downloadId"], row["titleId"], row["title"] or "")
    except Exception as e:
        return {"ok": False, "error": f"{i['name']} couldn't list the files: {_err(e)}."}
    files, skipped = [], 0
    for c in cands:
        if not _cand_view(i, c)["ok"]:
            skipped += 1
            continue
        f = {"path": c.get("path"), "folderName": c.get("folderName") or "", "quality": c.get("quality"),
             "languages": c.get("languages") or [], "releaseGroup": c.get("releaseGroup") or "",
             "indexerFlags": c.get("indexerFlags") or 0, "downloadId": g["downloadId"]}
        if i["kind"] == "movie":
            f["movieId"] = c["movie"]["id"]
        else:
            f["seriesId"] = c["series"]["id"]
            f["episodeIds"] = [e["id"] for e in c.get("episodes") or [] if e.get("id")]
            f["releaseType"] = c.get("releaseType") or "unknown"
        files.append(f)
    if not files:
        return {"ok": False, "error": "Nothing in this download could be matched to a title, so there is nothing to import."}
    try:
        _write("POST", i, "/api/v3/command", {"name": "ManualImport", "importMode": "auto", "files": files})
    except Exception as e:
        return {"ok": False, "error": f"{i['name']} refused the import: {_err(e)}."}
    invalidate("queue", "history", "titles")
    return {"ok": True, "imported": len(files), "skipped": skipped}


def stuck_remove(iid, ref, search=True):
    """Remove from the queue AND the download app, block that release, then look for another.
    The arr's own automatic re-download is skipped so exactly one search runs — ours."""
    i, g, err = _find_group(iid, ref)
    if err:
        return {"ok": False, "error": err}
    recs = g["records"]
    ids = [r["id"] for r in recs if r.get("id") is not None]
    if not ids:
        return {"ok": False, "error": "That download is no longer in the queue."}
    qs = "?removeFromClient=true&blocklist=true&skipRedownload=true"
    try:
        if len(ids) == 1:
            _write("DELETE", i, f"/api/v3/queue/{ids[0]}{qs}")
        else:
            _write("DELETE", i, f"/api/v3/queue/bulk{qs}", {"ids": ids})
    except Exception as e:
        return {"ok": False, "error": f"{i['name']} couldn't remove it: {_err(e)}."}
    invalidate("queue", "blocklist", "history")
    out = {"ok": True, "removed": len(ids), "blocked": True, "searching": 0, "note": ""}
    if not search:
        return out
    try:
        if i["kind"] == "movie":
            mids = sorted({r["movieId"] for r in recs if r.get("movieId")})
            ok_ids = []
            for mid in mids:
                why = _film_not_out(i, mid)
                if why:
                    out["note"] = f"No new search was started: {why}."
                else:
                    ok_ids.append(mid)
            if ok_ids:
                _write("POST", i, "/api/v3/command", {"name": "MoviesSearch", "movieIds": ok_ids})
                out["searching"] = len(ok_ids)
            elif not mids:
                out["note"] = "No new search was started — Radarr never knew which film this was."
        else:
            eids = sorted({r["episodeId"] for r in recs if r.get("episodeId")})
            if eids:
                for n in range(0, len(eids), 200):
                    _write("POST", i, "/api/v3/command", {"name": "EpisodeSearch", "episodeIds": eids[n:n + 200]})
                out["searching"] = len(eids)
            else:
                out["note"] = "No new search was started — Sonarr never knew which show this was."
    except Exception as e:
        out["note"] = f"Removed and blocked, but the new search didn't start: {_err(e)}."
    return out


def _film_not_out(i, movie_id):
    """Why a film must not be searched (not out to own yet), or '' when it is fine."""
    if not film_release:
        return ""
    try:
        m = _get(i, f"/api/v3/movie/{_int(movie_id)}", 15) or {}
    except Exception:
        return ""
    out, rel = film_release(m)
    return "" if out else (rel.get("label") or "Not out yet")


# ── 4. blocklist ──────────────────────────────────────────────────────────────
def _block_row(i, r):
    t = (r.get("movie") if i["kind"] == "movie" else r.get("series")) or {}
    return {"key": f"{i['id']}:{r.get('id')}", "id": r.get("id"), "inst": i["id"], "instName": i["name"], "kind": i["kind"],
            "title": t.get("title") or ("Unknown film" if i["kind"] == "movie" else "Unknown series"), "year": t.get("year") or None,
            "release": r.get("sourceTitle") or "", "date": r.get("date"),
            "quality": ((r.get("quality") or {}).get("quality") or {}).get("name"),
            "protocol": r.get("protocol"), "indexer": _site(r.get("indexer")) or None,
            "why": _plain_fail(r.get("message"))[:300]}


def blocklist(iid="", page=1, size=PAGE, fresh=False):
    """One instance at a time (the arr pages it for us). counts covers all four."""
    size = max(10, min(_int(size, PAGE), 100))
    page = max(1, _int(page, 1))

    def count(i):
        return _cached(("blocklist", i["id"], "count"), TTL_BLOCK,
                       lambda: _int((_get(i, "/api/v3/blocklist?page=1&pageSize=1", 15) or {}).get("totalRecords")), fresh)
    counts, first = [], None
    for i, n, err in _each(count, _insts()):
        if err == "not set up":
            continue
        counts.append({"id": i["id"], "name": i["name"], "kind": i["kind"], "total": n or 0, "error": err})
        if first is None and n:
            first = i["id"]
    i = _inst(iid) or _inst(first or (counts[0]["id"] if counts else ""))
    if not i:
        return {"ok": False, "error": "Sonarr and Radarr aren't set up.", "counts": counts}

    def run():
        r = _get(i, f"/api/v3/blocklist?page={page}&pageSize={size}&sortKey=date&sortDirection=descending", 25) or {}
        return {"total": _int(r.get("totalRecords")), "rows": [_block_row(i, x) for x in (r.get("records") or [])]}
    try:
        v = _cached(("blocklist", i["id"], page, size), TTL_BLOCK, run, fresh)
    except Exception as e:
        return {"ok": False, "error": f"{i['name']}: {_err(e)}", "counts": counts, "inst": i["id"]}
    pages = max(1, -(-v["total"] // size))
    return {"ok": True, "inst": i["id"], "instName": i["name"], "items": v["rows"], "page": min(page, pages), "pages": pages,
            "total": v["total"], "counts": counts}


def blocklist_remove(iid, bid):
    i = _inst(iid)
    bid = _int(bid, -1)
    if not i or not _hdr(iid) or bid < 0:
        return {"ok": False, "error": "Nothing chosen."}
    try:
        _write("DELETE", i, f"/api/v3/blocklist/{bid}")
    except Exception as e:
        return {"ok": False, "error": f"{i['name']} couldn't un-block it: {_err(e)}."}
    invalidate("blocklist")
    return {"ok": True, "removed": 1}


# ── 5. titles ─────────────────────────────────────────────────────────────────
def _profiles(i, fresh=False):
    """This instance's existing quality profiles: id + name only. Read, never written."""
    return _cached(("profiles", i["id"]), TTL_PROFILES, lambda: sorted(
        ({"id": p.get("id"), "name": p.get("name") or f"Profile {p.get('id')}"} for p in (_get(i, "/api/v3/qualityprofile", 15) or [])),
        key=lambda p: p["name"].lower()), fresh)


def _root_of(t):
    return t.get("rootFolderPath") or os.path.dirname((t.get("path") or "").rstrip("\\/"))


def _titles_one(i, fresh=False):
    def run():
        rows = []
        if i["kind"] == "movie":
            for m in _get(i, "/api/v3/movie", 60) or []:
                rows.append({"key": f"{i['id']}:{m.get('id')}", "inst": i["id"], "instName": i["name"], "kind": "movie",
                             "id": m.get("id"), "title": m.get("title") or "—", "year": m.get("year") or None,
                             "poster": _poster(m.get("images")), "profileId": m.get("qualityProfileId"),
                             "monitored": bool(m.get("monitored")), "root": _root_of(m),
                             "size": _int(m.get("sizeOnDisk") or (m.get("statistics") or {}).get("sizeOnDisk")),
                             "hasFile": bool(m.get("hasFile")), "status": m.get("status") or "",
                             "added": (m.get("added") or "")[:10] or None, "seasons": []})
        else:
            for s in _get(i, "/api/v3/series", 60) or []:
                seasons = [{"n": _int(x.get("seasonNumber")), "monitored": bool(x.get("monitored")),
                            "size": _int((x.get("statistics") or {}).get("sizeOnDisk")),
                            "episodes": _int((x.get("statistics") or {}).get("totalEpisodeCount"))}
                           for x in (s.get("seasons") or [])]
                seasons.sort(key=lambda x: (x["n"] == 0, x["n"]))
                size = _int((s.get("statistics") or {}).get("sizeOnDisk"))
                rows.append({"key": f"{i['id']}:{s.get('id')}", "inst": i["id"], "instName": i["name"], "kind": "tv",
                             "id": s.get("id"), "title": s.get("title") or "—", "year": s.get("year") or None,
                             "poster": _poster(s.get("images")), "profileId": s.get("qualityProfileId"),
                             "monitored": bool(s.get("monitored")), "root": _root_of(s),
                             "size": size, "hasFile": size > 0, "status": s.get("status") or "",
                             "added": (s.get("added") or "")[:10] or None, "seasons": seasons})
        return rows
    return _cached(("titles", i["id"]), TTL_TITLES, run, fresh)


def titles(q="", kind="all", iid="all", show="all", sort="title", page=1, size=PAGE, fresh=False):
    kind = {"movies": "movie", "films": "movie", "film": "movie", "series": "tv", "show": "tv"}.get(kind, kind)
    size = max(5, min(_int(size, PAGE), 100))
    page = max(1, _int(page, 1))
    insts = _pick(iid, kind)
    rows, down, profiles = [], [], {}
    for i, v, err in _each(lambda inst: (_titles_one(inst, fresh), _profiles(inst)), insts):
        if v is None:
            if err != "not set up":
                down.append({"id": i["id"], "name": i["name"], "error": err})
            continue
        rows.extend(v[0])
        profiles[i["id"]] = v[1]
    totals = {"films": sum(1 for r in rows if r["kind"] == "movie"), "series": sum(1 for r in rows if r["kind"] == "tv"),
              "size": sum(r["size"] for r in rows), "monitored": sum(1 for r in rows if r["monitored"])}
    words = (q or "").strip().lower().split()
    if words:
        rows = [r for r in rows if all(w in f"{r['title']} {r['year'] or ''}".lower() for w in words)]
    if show == "monitored":
        rows = [r for r in rows if r["monitored"]]
    elif show == "unmonitored":
        rows = [r for r in rows if not r["monitored"]]
    elif show == "nofile":
        rows = [r for r in rows if not r["hasFile"]]
    rows = sorted(rows, key=lambda r: _title_key(r["title"]))
    if sort == "size":
        rows = sorted(rows, key=lambda r: r["size"], reverse=True)
    elif sort == "added":
        rows = sorted(rows, key=lambda r: r["added"] or "", reverse=True)
    total = len(rows)
    pages = max(1, -(-total // size))
    page = min(page, pages)
    names = {k: {p["id"]: p["name"] for p in ps} for k, ps in profiles.items()}
    items = [dict(r, profileName=names.get(r["inst"], {}).get(r["profileId"]) or "Unknown profile")
             for r in rows[(page - 1) * size: page * size]]
    return {"ok": True, "items": items, "page": page, "pages": pages, "total": total, "size": size,
            "profiles": profiles, "totals": totals, "down": down}


def _title_target(iid, tid):
    i = _inst(iid)
    tid = _int(tid, -1)
    if not i or not _hdr(iid):
        return None, None, {"ok": False, "error": "That Sonarr/Radarr isn't set up."}
    if tid < 0:
        return None, None, {"ok": False, "error": "Nothing chosen."}
    return i, tid, None


def _editor(i, tid, change):
    if i["kind"] == "movie":
        return _write("PUT", i, "/api/v3/movie/editor", dict({"movieIds": [tid]}, **change))
    return _write("PUT", i, "/api/v3/series/editor", dict({"seriesIds": [tid]}, **change))


def title_profile(iid, tid, profile_id):
    """Move one title to another EXISTING profile of its own instance. Profiles themselves
    are never created or edited from here."""
    i, tid, bad = _title_target(iid, tid)
    if bad:
        return bad
    pid = _int(profile_id, -1)
    try:
        allowed = {p["id"]: p["name"] for p in _profiles(i, fresh=True)}
    except Exception as e:
        return {"ok": False, "error": f"{i['name']}: {_err(e)}"}
    if pid not in allowed:
        return {"ok": False, "error": f"{i['name']} has no such quality profile."}
    try:
        _editor(i, tid, {"qualityProfileId": pid})
    except Exception as e:
        return {"ok": False, "error": f"{i['name']} didn't take the change: {_err(e)}."}
    invalidate("titles")
    return {"ok": True, "profileId": pid, "profileName": allowed[pid]}


def title_monitor(iid, tid, monitored):
    i, tid, bad = _title_target(iid, tid)
    if bad:
        return bad
    try:
        _editor(i, tid, {"monitored": bool(monitored)})
    except Exception as e:
        return {"ok": False, "error": f"{i['name']} didn't take the change: {_err(e)}."}
    invalidate("titles")
    return {"ok": True, "monitored": bool(monitored)}


def season_monitor(iid, tid, season, monitored):
    """Per-season monitoring. Sonarr only accepts the whole series back, so it is read,
    one flag is changed, and it is sent back as it came. Nothing else is touched."""
    i, tid, bad = _title_target(iid, tid)
    if bad:
        return bad
    if i["kind"] != "tv":
        return {"ok": False, "error": "Films don't have seasons."}
    n = _int(season, -1)
    try:
        s = _get(i, f"/api/v3/series/{tid}", 20) or {}
        hit = [x for x in (s.get("seasons") or []) if _int(x.get("seasonNumber"), -2) == n]
        if not hit:
            return {"ok": False, "error": "That season isn't in Sonarr."}
        for x in hit:
            x["monitored"] = bool(monitored)
        _write("PUT", i, f"/api/v3/series/{tid}", s)
    except Exception as e:
        return {"ok": False, "error": f"{i['name']} didn't take the change: {_err(e)}."}
    invalidate("titles")
    return {"ok": True, "season": n, "monitored": bool(monitored)}


def title_search(iid, tid, season=None):
    """The arr's own automatic search for one film, one series or one season."""
    i, tid, bad = _title_target(iid, tid)
    if bad:
        return bad
    try:
        if i["kind"] == "movie":
            why = _film_not_out(i, tid)
            if why:
                return {"ok": False, "notOut": True, "error": f"{why}. Searching now could only find a cinema recording."}
            _write("POST", i, "/api/v3/command", {"name": "MoviesSearch", "movieIds": [tid]})
        elif season in (None, ""):
            _write("POST", i, "/api/v3/command", {"name": "SeriesSearch", "seriesId": tid})
        else:
            _write("POST", i, "/api/v3/command", {"name": "SeasonSearch", "seriesId": tid, "seasonNumber": _int(season)})
    except Exception as e:
        return {"ok": False, "error": f"{i['name']} didn't start the search: {_err(e)}."}
    return {"ok": True, "started": 1}


# ── one glance (tab badges) ───────────────────────────────────────────────────
def summary():
    out = {"ok": True, "problems": None, "alarms": 0, "stuck": None, "fakes": 0}
    try:
        h = health()
        out["problems"], out["alarms"] = h["counts"]["problems"], h["counts"]["alarms"]
    except Exception:
        pass
    try:
        s = stuck()
        out["stuck"], out["fakes"] = s["total"], s["fakes"]
    except Exception:
        pass
    return out


# ── routing: app.py forwards everything under /api/studio/arr/ here ───────────
def get(path, q):
    """q is parse_qs output ({name: [values]})."""
    g = lambda k, d="": ((q.get(k) or [d])[0] or d)
    fresh = g("fresh") == "1"
    tail = path[len("/api/studio/arr/"):].strip("/")
    try:
        if tail == "summary":
            return summary()
        if tail == "health":
            return health(fresh)
        if tail == "history":
            return history(g("kind", "all"), g("event", "all"), g("inst", "all"), g("page", "1"), g("size", str(PAGE)), fresh)
        if tail == "stuck":
            return stuck(fresh)
        if tail == "stuck/files":
            return stuck_files(g("inst"), g("ref"))
        if tail == "blocklist":
            return blocklist(g("inst"), g("page", "1"), g("size", str(PAGE)), fresh)
        if tail == "titles":
            return titles(g("q"), g("kind", "all"), g("inst", "all"), g("show", "all"), g("sort", "title"),
                          g("page", "1"), g("size", str(PAGE)), fresh)
    except Exception as e:
        return {"ok": False, "error": _err(e)}
    return {"ok": False, "error": "unknown"}


def post(path, body):
    b = body if isinstance(body, dict) else {}
    tail = path[len("/api/studio/arr/"):].strip("/")
    try:
        if tail == "indexers/test":
            return test_indexers(b.get("inst") or "all")
        if tail == "stuck/import":
            return stuck_import(b.get("inst"), b.get("ref"))
        if tail == "stuck/remove":
            return stuck_remove(b.get("inst"), b.get("ref"), b.get("search") is not False)
        if tail == "blocklist/remove":
            return blocklist_remove(b.get("inst"), b.get("id"))
        if tail == "title/profile":
            return title_profile(b.get("inst"), b.get("id"), b.get("profileId"))
        if tail == "title/monitor":
            return title_monitor(b.get("inst"), b.get("id"), b.get("monitored") is True)
        if tail == "title/season":
            return season_monitor(b.get("inst"), b.get("id"), b.get("season"), b.get("monitored") is True)
        if tail == "title/search":
            return title_search(b.get("inst"), b.get("id"), b.get("season"))
    except Exception as e:
        return {"ok": False, "error": _err(e)}
    return {"ok": False, "error": "unknown"}
