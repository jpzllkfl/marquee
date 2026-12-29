"""The sentinel: notices when something Marquee depends on goes away, says so once, and
puts the download pipeline back on its feet when the download drive returns.

Every minute it checks three kinds of thing:

  drive    each disk (or network share) that holds part of the library or the downloads:
           the root and the folders on it can be listed, and a folder that had files
           before is not suddenly empty (a USB disk that drops can keep its letter and
           list as empty).
  service  Plex, Sonarr, Radarr, their 4K twins, SABnzbd, qBittorrent, Jellyseerr: each
           answers a plain status request.
  tunnel   cloudflared is running and the public address answers /api/health.

A thing must fail twice in a row to count as down, and pass twice in a row to count as
back. Going down sends one alert; coming back sends one "back after N min" note. Nothing
else is sent in between. State lives in sentinel.json in the data folder, so a restart of
the server neither forgets an outage nor announces it a second time.

Recovery (automatic when the download drive returns, or by hand from Studio) only ever
restarts work: it rechecks and starts broken torrents, resumes SABnzbd if it was running
before, retries jobs that failed for the missing disk, and asks Sonarr and Radarr to look
at their downloads again. It never deletes, removes, or changes a setting.

app.py hands over what this needs to know (addresses, keys, the library folders, the
bell) through start(); nothing here reads a credentials file, and no key is ever logged."""
import json
import os
import re
import subprocess
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

import config
import push

FILE = os.path.join(config.DATA_DIR, "sentinel.json")
INTERVAL = 60            # seconds between rounds
NEED = 2                 # checks in a row before a thing changes state
FOLDER_MEMORY = 86400    # keep checking a library folder this long after it was last reported
KEEP_EVENTS = 60

log = lambda msg: None   # app.py points this at its log file
_ctx = {}
_lock = threading.RLock()
_state = None
_dirty = False
_pool = ThreadPoolExecutor(8)
_running = {}            # thing id -> its check still in flight (a hung disk read never returns)
_recover_lock = threading.Lock()
_last_round = 0

# A SABnzbd job that failed because the disk was not there, as opposed to a bad release.
_DISK_FAIL = re.compile(r"disk|space|write error|errno|winerror|permission|access is denied|cannot create|"
                        r"no such file|folder|directory|device|i/o", re.I)


# ── state ─────────────────────────────────────────────────────────────────────
def _load():
    global _state
    if _state is None:
        try:
            with open(FILE, encoding="utf-8") as f:
                _state = json.load(f)
            if not isinstance(_state, dict):
                _state = {}
        except Exception:
            _state = {}
        _state.setdefault("things", {})
        _state.setdefault("events", [])
        _state.setdefault("folders", {})      # library folder -> when it was last reported
        _state.setdefault("dl_paths", [])     # where the download clients write
        _state.setdefault("recover", {})      # {pending, since, outage, sab_paused_before, tries, drive}
    return _state


def _save():
    global _dirty
    try:
        tmp = FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(_state, f, indent=1)
        os.replace(tmp, FILE)
        _dirty = False
    except Exception as e:
        log(f"sentinel save: {type(e).__name__}: {str(e)[:120]}")


def _event(now, kind, text, thing=None):
    ev = {"at": int(now), "type": kind, "text": text}
    if thing:
        ev.update(id=thing.get("id"), name=thing.get("name"), kind=thing.get("kind"))
    s = _load()
    s["events"].insert(0, ev)
    del s["events"][KEEP_EVENTS:]


# ── plain HTTP ────────────────────────────────────────────────────────────────
def _get(url, headers=None, timeout=6):
    req = urllib.request.Request(url, headers=headers or {})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.status, r.read()


def _get_json(url, headers=None, timeout=6):
    return json.loads(_get(url, headers, timeout)[1])


def _post_form(url, data, timeout=10):
    req = urllib.request.Request(url, data=urllib.parse.urlencode(data).encode(), method="POST",
                                 headers={"Content-Type": "application/x-www-form-urlencoded"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        r.read()
        return r.status


def _post_json(url, body, headers=None, timeout=10):
    req = urllib.request.Request(url, data=json.dumps(body).encode(), method="POST",
                                 headers={"Content-Type": "application/json", **(headers or {})})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        r.read()
        return r.status


def _why(e):
    """A short reason with nothing secret in it (never the URL, which can carry a key)."""
    if isinstance(e, urllib.error.HTTPError):
        return f"answered {e.code}"
    if isinstance(e, (TimeoutError, urllib.error.URLError, ConnectionError, OSError)):
        return "not answering"
    return type(e).__name__


def _hook(name, default=None):
    f = _ctx.get(name)
    try:
        return f() if callable(f) else (f if f is not None else default)
    except Exception:
        return default


# ── drives ────────────────────────────────────────────────────────────────────
def _root_of(path):
    """The disk or share a folder lives on: 'P:\\', '\\\\host\\share\\', or the folder itself."""
    drive, _rest = os.path.splitdrive(str(path))
    return (drive + os.sep) if drive else str(path)


def _has_entries(path):
    with os.scandir(path) as it:
        return next(it, None) is not None


def check_drive(root, lib_folders, dl_folders, populated):
    """(ok, detail, folders seen populated now). `populated`: folders that held files before."""
    seen = []
    try:
        root_full = _has_entries(root)
    except Exception:
        return False, "cannot be read", seen
    if not root_full and (lib_folders or dl_folders or root in populated):
        return False, "lists as empty", seen
    if root_full:
        seen.append(root)
    for f in dl_folders:                       # a download folder may be empty, but must be there
        if not os.path.isdir(f):
            return False, f"{f} is missing", seen
    for f in lib_folders:
        try:
            full = _has_entries(f)
        except Exception:
            if f in populated:
                return False, f"{f} cannot be read", seen
            continue                           # never seen working: not counted against the drive
        if full:
            seen.append(f)
        elif f in populated:
            return False, f"{f} lists as empty", seen
    return True, "readable", seen


def _download_paths():
    """Where qBittorrent and SABnzbd write, asked of the tools themselves and remembered
    (a tool that is down cannot say, and that is exactly when the answer matters)."""
    global _dirty
    found = []
    qb = _hook("qbit")
    if qb:
        try:
            p = _get_json(f"{qb}/api/v2/app/preferences", timeout=5)
            found.append(p.get("save_path"))
            if p.get("temp_path_enabled"):
                found.append(p.get("temp_path"))
        except Exception:
            pass
    sab = _hook("sab")
    if sab and sab[1]:
        try:
            m = _get_json(f"{sab[0]}/api?mode=get_config&section=misc&output=json&apikey={sab[1]}",
                          timeout=5).get("config", {}).get("misc", {})
            found += [m.get("complete_dir"), m.get("download_dir")]
        except Exception:
            pass
    found = {os.path.normpath(p) for p in found if p and os.path.isabs(p)}
    with _lock:
        s = _load()
        if found:
            # a tool that did not answer this time keeps the paths it gave before
            merged = sorted(found | set(s["dl_paths"])) if len(found) < len(s["dl_paths"]) else sorted(found)
            if merged != s["dl_paths"]:
                s["dl_paths"] = merged
                _dirty = True
        return list(s["dl_paths"])


def _library_paths(now):
    global _dirty
    reported = _hook("folders", []) or []
    with _lock:
        mem = _load()["folders"]
        for f in reported:
            if f:
                f = os.path.normpath(str(f))
                if now - mem.get(f, 0) > 3600:     # an hourly stamp is plenty
                    mem[f] = int(now)
                    _dirty = True
        for f in [f for f, t in mem.items() if now - t > FOLDER_MEMORY]:
            mem.pop(f, None)
            _dirty = True
        return sorted(mem)


def _drive_targets(now):
    """[(id, name, root, library folders, download folders)]"""
    roots = {}
    for f in _library_paths(now):
        roots.setdefault(_root_of(f), ([], []))[0].append(f)
    for f in _download_paths():
        roots.setdefault(_root_of(f), ([], []))[1].append(f)
    out = []
    for root, (lib, dl) in sorted(roots.items()):
        short = root.rstrip("\\/") or root
        name = (f"Download drive ({short})" if dl
                else f"Network share {short}" if root.startswith("\\\\")
                else f"Library drive ({short})")
        out.append((f"drive:{short.lower()}", name, root, lib, dl))
    return out


# ── services ──────────────────────────────────────────────────────────────────
def _check_arr(base, key):
    try:
        v = _get_json(f"{base}/api/v3/system/status", {"X-Api-Key": key}).get("version") or ""
        return True, f"v{v.split('-')[0]}" if v else "answering", None
    except Exception as e:
        return False, _why(e), None


def _check_sab(base, key):
    try:
        q = _get_json(f"{base}/api?mode=queue&limit=0&output=json&apikey={key}").get("queue")
        if not isinstance(q, dict):
            return False, "gave an unexpected answer", None
        return True, "paused" if q.get("paused") else "answering", {"sab_paused": bool(q.get("paused"))}
    except Exception as e:
        return False, _why(e), None


def _check_url(url, headers=None):
    try:
        st, _b = _get(url, headers)
        return st < 400, "answering" if st < 400 else f"answered {st}", None
    except Exception as e:
        return False, _why(e), None


def cloudflared_running():
    """True / False, or None when this box cannot tell."""
    try:
        import psutil
        return any("cloudflared" in (p.info.get("name") or "").lower() for p in psutil.process_iter(["name"]))
    except Exception:
        pass
    try:
        if os.name == "nt":
            out = subprocess.run(["tasklist", "/FI", "IMAGENAME eq cloudflared.exe", "/FO", "CSV", "/NH"],
                                 capture_output=True, text=True, timeout=10,
                                 creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)).stdout
        else:
            out = subprocess.run(["pgrep", "-l", "cloudflared"], capture_output=True, text=True, timeout=10).stdout
        return "cloudflared" in out.lower()
    except Exception:
        return None                              # cannot tell: let the public check decide


def public_health_url():
    """The address people outside the house use. Set `public_url` in config.json; the box that
    publishes updates is known to live at the address in its update manifest."""
    u = str(config.get("public_url") or "").strip()
    if not u and config.get("update_publisher"):
        u = str(config.get("update_manifest_url") or "")
    try:
        p = urllib.parse.urlparse(u)
        if p.scheme in ("http", "https") and p.hostname:
            return f"{p.scheme}://{p.netloc}/api/health"
    except Exception:
        pass
    return ""


def _check_tunnel(url):
    if cloudflared_running() is False:
        return False, "cloudflared is not running", None
    try:
        # A bare GET: no cookies, nothing that says who is asking.
        st, body = _get(url, {"User-Agent": "Mozilla/5.0", "Accept": "application/json"}, timeout=12)
        if st == 200 and b'"ok"' in body[:400]:
            return True, "reachable from outside", None
        return False, f"the public address answered {st}", None
    except Exception as e:
        return False, f"the public address is {_why(e)}", None


# ── one round ─────────────────────────────────────────────────────────────────
def _targets(now):
    """[(id, name, kind, check)] where check() -> (ok, detail, extra)."""
    out = []
    drives = _drive_targets(now)
    with _lock:
        known = {tid: set((_load()["things"].get(tid) or {}).get("populated") or []) for tid, *_ in drives}
    for tid, name, root, lib, dl in drives:
        def chk(root=root, lib=lib, dl=dl, pop=known[tid]):
            ok, detail, seen = check_drive(root, lib, dl, pop)
            return ok, detail, {"populated": seen, "download": bool(dl)}
        out.append((tid, name, "drive", chk))
    plex = _hook("plex")
    if plex:
        out.append(("svc:plex", "Plex", "service", lambda: _check_url(f"{str(plex).rstrip('/')}/identity")))
    for name, base, key in _hook("arrs", []) or []:
        if key:                                  # no key = not set up on this box
            out.append((f"svc:{name.lower().replace(' ', '')}", name, "service",
                        lambda b=base, k=key: _check_arr(b, k)))
    sab = _hook("sab")
    if sab and sab[1]:
        out.append(("svc:sabnzbd", "SABnzbd", "service", lambda: _check_sab(sab[0], sab[1])))
    qb = _hook("qbit")
    if qb:
        out.append(("svc:qbittorrent", "qBittorrent", "service", lambda: _check_url(f"{qb}/api/v2/app/version")))
    js = _hook("jellyseerr")
    if js and js[1]:
        out.append(("svc:jellyseerr", "Jellyseerr", "service", lambda: _check_url(f"{js[0]}/api/v1/status")))
    pub = public_health_url()
    if pub:
        out.append(("tunnel", "Outside access", "tunnel", lambda: _check_tunnel(pub)))
    return out


def _gather(now):
    """Run every check side by side. A check still stuck from an earlier round counts as failed."""
    futs = []
    for tid, name, kind, chk in _targets(now):
        old = _running.get(tid)
        if old is not None and not old.done():
            futs.append((tid, name, kind, None))
            continue
        f = _pool.submit(chk)
        _running[tid] = f
        futs.append((tid, name, kind, f))
    deadline = time.time() + 25
    out = []
    for tid, name, kind, f in futs:
        if f is None:
            out.append((tid, name, kind, False, "not answering", None))
            continue
        try:
            ok, detail, extra = f.result(timeout=max(0.1, deadline - time.time()))
        except Exception as e:
            ok, detail, extra = False, ("not answering" if not f.done() else type(e).__name__), None
        out.append((tid, name, kind, bool(ok), detail, extra))
    return out


def _apply(t, ok, now):
    """The debounce. Returns "down", "up" or None."""
    if ok:
        t["oks"] = t.get("oks", 0) + 1
        t["fails"] = 0
        t["everUp"] = True
        if t.get("status") != "up" and (t["oks"] >= NEED or t.get("status") in (None, "unknown")):
            was = t.get("status")
            t["status"] = "up"
            if was == "down":
                t["lastOutage"] = {"from": t.get("since") or int(now), "to": int(now)}
                t["since"] = int(now)
                return "up"
            t["since"] = int(now)
        return None
    if not t.get("fails"):
        t["failAt"] = int(now)
    t["fails"] = t.get("fails", 0) + 1
    t["oks"] = 0
    if t.get("status") != "down" and t["fails"] >= NEED:
        t["status"] = "down"
        t["since"] = t.get("failAt") or int(now)
        return "down"
    return None


def _mins(seconds):
    m = max(1, int(round(seconds / 60)))
    if m < 90:
        return f"{m} min"
    h = m / 60
    return f"{h:.1f} hours" if h < 48 else f"{int(h // 24)} days"


def _clock(ts):
    return time.strftime("%I:%M %p", time.localtime(ts)).lstrip("0")


def _down_line(t):
    d = t.get("detail") or ""
    if t["kind"] == "drive":
        return f"{t['name']} went offline at {_clock(t['since'])}" + (f" ({d})" if d else "")
    if t["kind"] == "tunnel":
        return f"Marquee cannot be reached from outside the house since {_clock(t['since'])}" + (f": {d}" if d else "")
    return f"{t['name']} stopped answering at {_clock(t['since'])}"


def _tell(title, body, key, urgent=False):
    """One bell note for the people who run the server, and one push to their devices."""
    try:
        bell = _ctx.get("bell")
        if bell:
            bell(title, body, key)
    except Exception as e:
        log(f"sentinel bell: {type(e).__name__}: {str(e)[:120]}")
    try:
        push.notify("outages", {"title": title, "body": body, "url": "/studio", "tag": str(key)[:60]},
                    studio_only=True, key=key, urgent=urgent)
    except Exception as e:
        log(f"sentinel push: {type(e).__name__}: {str(e)[:120]}")


def digest(results, now=None):
    """Feed one round of results [(id, name, kind, ok, detail, extra)] through the state
    machine and alert on changes. Returns {"down": [ids], "up": [ids], "recover": bool}."""
    global _dirty, _last_round
    now = now or time.time()
    downs, ups, want_recover = [], [], False
    with _lock:
        s = _load()
        things, rec = s["things"], s["recover"]
        seen = set()
        for tid, name, kind, ok, detail, extra in results:
            seen.add(tid)
            t = things.setdefault(tid, {"id": tid, "status": "unknown", "since": int(now)})
            before = (t.get("status"), t.get("fails", 0), min(t.get("oks", 0), NEED), t.get("detail"))
            t.update(id=tid, name=name, kind=kind, detail=detail)
            extra = extra or {}
            if kind == "drive":
                if "download" in extra:
                    t["download"] = bool(extra["download"])
                if ok and extra.get("populated"):
                    pop = sorted(set(t.get("populated") or []) | set(extra["populated"]))
                    if pop != t.get("populated"):
                        t["populated"] = pop
                        _dirty = True
            change = _apply(t, ok, now)
            if kind == "drive" and t.get("download"):
                if not ok and not rec.get("pending"):
                    # the first failed read: remember how things stood, to put them back that way
                    rec.update(pending=True, since=int(now), tries=0, outage=False,
                               sab_paused_before=s.get("sab_paused"), drive=tid)
                    _dirty = True
                elif ok and rec.get("pending") and t.get("oks", 0) >= NEED and rec.get("drive", tid) == tid:
                    want_recover = True
                if change == "down" and rec.get("pending"):
                    rec["outage"] = True
            if "sab_paused" in extra and not rec.get("pending") and s.get("sab_paused") != extra["sab_paused"]:
                s["sab_paused"] = extra["sab_paused"]
                _dirty = True
            if change == "down" and t.get("everUp"):     # a thing never seen working is listed, not announced
                t["alerted"] = True
                downs.append(dict(t))
                _event(now, "down", _down_line(t), t)
            elif change == "up" and t.pop("alerted", False):
                lo = t["lastOutage"]
                ups.append(dict(t))
                _event(now, "up", f"{t['name']} is back after {_mins(lo['to'] - lo['from'])}", t)
            if change or before != (t.get("status"), t.get("fails", 0), min(t.get("oks", 0), NEED), t.get("detail")):
                _dirty = True
        for tid in [k for k in things if k not in seen]:     # no longer something we watch
            things.pop(tid, None)
            _dirty = True
        if rec.get("pending") and rec.get("drive") not in things:
            rec.clear()
            _dirty = True
        _last_round = int(now)
        if _dirty:
            _save()
    # Alerts go out after the state is on disk, so a crash here cannot repeat them.
    if downs:
        key = "sentinel:down:" + "+".join(sorted(f"{t['id']}@{t['since']}" for t in downs))
        if len(downs) == 1:
            t = downs[0]
            title = (f"{t['name']} is offline" if t["kind"] == "drive"
                     else "Marquee is unreachable from outside" if t["kind"] == "tunnel"
                     else f"{t['name']} is down")
            body = _down_line(t) + (". Downloads are on hold until it returns." if t.get("download") else ".")
        else:
            title = f"{len(downs)} things are down"
            body = ", ".join(t["name"] for t in downs) + f" stopped answering around {_clock(now)}."
        _tell(title, body, key[:160], urgent=True)
    if ups:
        key = "sentinel:up:" + "+".join(sorted(f"{t['id']}@{t['lastOutage']['to']}" for t in ups))
        if len(ups) == 1:
            lo = ups[0]["lastOutage"]
            title, body = f"{ups[0]['name']} is back", f"Back after {_mins(lo['to'] - lo['from'])}."
        else:
            title = f"{len(ups)} things are back"
            body = ", ".join(f"{t['name']} (after {_mins(t['lastOutage']['to'] - t['lastOutage']['from'])})" for t in ups) + "."
        _tell(title, body, key[:160])
    return {"down": [t["id"] for t in downs], "up": [t["id"] for t in ups], "recover": want_recover}


def tick():
    now = time.time()
    r = digest(_gather(now), now)
    if r["recover"]:
        recover(auto=True)
    return r


# ── recovery ──────────────────────────────────────────────────────────────────
def _writable(folder):
    try:
        if not os.path.isdir(folder):
            return False
        tf = os.path.join(folder, ".__mgx_wtest")
        with open(tf, "w") as f:
            f.write("x")
        os.remove(tf)
        return True
    except Exception:
        return False


def _recover_qbit(acts):
    qb = _hook("qbit")
    if not qb:
        return
    try:
        tors = _get_json(f"{qb}/api/v2/torrents/info?filter=all", timeout=10) or []
    except Exception as e:
        acts.append({"tool": "qBittorrent", "ok": False, "n": 0, "text": f"qBittorrent is {_why(e)}, so nothing was done there"})
        return
    bad = [t["hash"] for t in tors if t.get("hash") and (t.get("state") or "") in ("error", "missingFiles")]
    if not bad:
        acts.append({"tool": "qBittorrent", "ok": True, "n": 0, "text": "qBittorrent had no broken torrents"})
        return
    hashes = "|".join(bad)
    try:
        _post_form(f"{qb}/api/v2/torrents/recheck", {"hashes": hashes})
        try:
            _post_form(f"{qb}/api/v2/torrents/start", {"hashes": hashes})       # qBittorrent 5
        except urllib.error.HTTPError as e:
            if e.code != 404:
                raise
            _post_form(f"{qb}/api/v2/torrents/resume", {"hashes": hashes})      # qBittorrent 4
        acts.append({"tool": "qBittorrent", "ok": True, "n": len(bad),
                     "text": f"qBittorrent: rechecked and restarted {len(bad)} broken torrent{'s' if len(bad) != 1 else ''}"})
    except Exception as e:
        acts.append({"tool": "qBittorrent", "ok": False, "n": 0, "text": f"qBittorrent would not recheck ({_why(e)})"})


def _recover_sab(acts, since, paused_before):
    sab = _hook("sab")
    if not sab or not sab[1]:
        return
    base, key = sab
    api = lambda q, t=10: _get_json(f"{base}/api?{q}&output=json&apikey={key}", timeout=t)
    try:
        paused = bool(api("mode=queue&limit=0").get("queue", {}).get("paused"))
    except Exception as e:
        acts.append({"tool": "SABnzbd", "ok": False, "n": 0, "text": f"SABnzbd is {_why(e)}, so nothing was done there"})
        return
    said = False
    if paused and paused_before is False:
        try:
            api("mode=resume")
            acts.append({"tool": "SABnzbd", "ok": True, "n": 1, "text": "SABnzbd: resumed (it paused itself while the drive was gone)"})
        except Exception as e:
            acts.append({"tool": "SABnzbd", "ok": False, "n": 0, "text": f"SABnzbd would not resume ({_why(e)})"})
        said = True
    elif paused:
        acts.append({"tool": "SABnzbd", "ok": True, "n": 0,
                     "text": "SABnzbd is paused and was not seen running before the drive dropped, so it was left paused"})
        said = True
    again = []
    if since:
        try:
            slots = api("mode=history&failed_only=1&limit=60", 15).get("history", {}).get("slots", []) or []
        except Exception as e:
            acts.append({"tool": "SABnzbd", "ok": False, "n": 0, "text": f"SABnzbd would not list its failed jobs ({_why(e)})"})
            return
        again = [x for x in slots if x.get("status") == "Failed" and x.get("retry") and x.get("nzo_id")
                 and (x.get("completed") or 0) >= since - 120 and _DISK_FAIL.search(x.get("fail_message") or "")][:20]
    done = 0
    for x in again:
        try:
            api("mode=retry&value=" + urllib.parse.quote(str(x["nzo_id"])))
            done += 1
        except Exception:
            pass
    if again:
        acts.append({"tool": "SABnzbd", "ok": done == len(again), "n": done,
                     "text": f"SABnzbd: retried {done} of {len(again)} job{'s' if len(again) != 1 else ''} that failed for the missing disk"})
    elif not said:
        acts.append({"tool": "SABnzbd", "ok": True, "n": 0, "text": "SABnzbd had nothing to resume or retry"})


def _recover_arrs(acts):
    for name, base, key in _hook("arrs", []) or []:
        if not key:
            continue
        ok = 0
        for cmd in ("CheckHealth", "RefreshMonitoredDownloads"):
            try:
                _post_json(f"{base}/api/v3/command", {"name": cmd}, {"X-Api-Key": key})
                ok += 1
            except Exception:
                pass
        acts.append({"tool": name, "ok": ok == 2, "n": ok,
                     "text": f"{name}: asked to re-check its health and its downloads" if ok == 2
                     else f"{name} did not take the request" if not ok else f"{name}: took one of two requests"})


def recover(auto=False):
    """Put the download pipeline back to work. Safe to run at any time: it only rechecks,
    starts, resumes and retries. Returns {ok, summary, actions} or {ok: False, error}."""
    if not _recover_lock.acquire(blocking=False):
        return {"ok": False, "error": "Recovery is already running.", "actions": []}
    try:
        now = time.time()
        paths = _download_paths()
        with _lock:
            s = _load()
            rec = dict(s["recover"])
            # which outage are we cleaning up after? this one, or (by hand) the last within a day
            since, paused_before = rec.get("since"), rec.get("sab_paused_before")
            if not rec.get("pending"):
                since, paused_before = None, None
                for t in s["things"].values():
                    lo = t.get("lastOutage")
                    if t.get("kind") == "drive" and t.get("download") and lo and now - lo["to"] < 86400:
                        since = lo["from"]
        if not paths or [p for p in paths if not _writable(p)]:
            with _lock:
                if auto and s["recover"].get("pending"):
                    s["recover"]["tries"] = s["recover"].get("tries", 0) + 1
                    if s["recover"]["tries"] >= 10:           # readable but never writable: stop trying
                        s["recover"].clear()
                        _event(now, "recovery", "Recovery given up: the download folders are still not writable")
                    _save()
            return {"ok": False, "actions": [],
                    "error": "The download folders are not writable right now, so nothing was touched."
                    if paths else "No download folders are known yet, so nothing was touched."}
        acts = []
        _recover_qbit(acts)
        _recover_sab(acts, since, paused_before)
        _recover_arrs(acts)
        did = [a for a in acts if a.get("n") and a["tool"] in ("qBittorrent", "SABnzbd")]
        failed = [a for a in acts if not a["ok"]]
        summary = ". ".join(a["text"] for a in acts) + "." if acts else "Nothing to do."
        with _lock:
            s["recover"].clear()
            s["lastRecovery"] = {"at": int(now), "auto": bool(auto), "ok": not failed, "summary": summary, "actions": acts}
            _event(now, "recovery", ("Recovery ran by itself. " if auto else "Recovery run by hand. ") + summary)
            _save()
        # One summary note. A blip too short to count as an outage only speaks up if it changed something.
        if not auto or rec.get("outage") or did or failed:
            _tell("Downloads put back to work" if not failed else "Download recovery needs a look",
                  summary, f"sentinel:recover:{int(now)}")
        return {"ok": not failed, "summary": summary, "actions": acts}
    except Exception as e:
        log(f"sentinel recover: {type(e).__name__}: {str(e)[:140]}")
        return {"ok": False, "error": "Recovery stopped on an unexpected error.", "actions": []}
    finally:
        _recover_lock.release()


# ── what Studio sees ──────────────────────────────────────────────────────────
def status():
    order = {"drive": 0, "service": 1, "tunnel": 2}
    with _lock:
        s = _load()
        things = []
        for t in s["things"].values():
            lo = t.get("lastOutage")
            things.append({
                "id": t["id"], "name": t.get("name") or t["id"], "kind": t.get("kind") or "service",
                "status": t.get("status") or "unknown", "up": t.get("status") != "down",
                "since": t.get("since"), "detail": t.get("detail") or "", "everUp": bool(t.get("everUp")),
                "download": bool(t.get("download")),
                "lastOutage": {"from": lo["from"], "to": lo["to"],
                               "minutes": max(1, round((lo["to"] - lo["from"]) / 60))} if lo else None,
            })
        things.sort(key=lambda x: (order.get(x["kind"], 9), x["name"]))
        down = [x for x in things if not x["up"] and x["everUp"]]
        return {"ok": True, "allUp": not down, "down": len(down), "things": things,
                "events": s["events"][:30], "checkedAt": _last_round or None,
                "running": bool(_ctx.get("started")), "recovering": _recover_lock.locked(),
                "recoveryPending": bool(s["recover"].get("pending")), "lastRecovery": s.get("lastRecovery")}


# ── the loop ──────────────────────────────────────────────────────────────────
def _loop():
    time.sleep(75)                                # let the server and its neighbours settle first
    while True:
        try:
            tick()
        except Exception as e:
            log(f"sentinel: {type(e).__name__}: {str(e)[:160]}")
        time.sleep(INTERVAL)


def start(hooks):
    """hooks: plex (url) · arrs [(name, base, key)] · sab (base, key) · qbit (base) ·
    jellyseerr (base, key) · folders [paths] · bell(title, body, key). Values may be callables."""
    if _ctx.get("started"):
        return
    _ctx.update(hooks or {})
    _ctx["started"] = True
    threading.Thread(target=_loop, daemon=True, name="sentinel").start()
