"""Drives and folders: what the library manager shows when someone picks where their
media lives. Read-only: it lists drives and the folders inside them, never file contents,
and never changes anything on disk."""
import os
import shutil
import sys
import threading

VIDEO_EXT = {".mkv", ".mp4", ".m4v", ".avi", ".mov", ".wmv", ".ts", ".m2ts", ".mpg", ".mpeg", ".webm", ".flv"}
_SKIP = {"$recycle.bin", "system volume information", "recovery", "config.msi", "lost+found",
         "$windows.~bt", "$windows.~ws", "$sysreset", "documents and settings", "msocache"}
_PSEUDO_FS = {"proc", "sysfs", "devtmpfs", "devpts", "tmpfs", "cgroup", "cgroup2", "overlay", "squashfs",
              "mqueue", "debugfs", "tracefs", "securityfs", "pstore", "bpf", "autofs", "fusectl",
              "configfs", "hugetlbfs", "nsfs", "ramfs", "binfmt_misc", "efivarfs", "rpc_pipefs"}
_WIN = sys.platform.startswith("win")
MAX_ENTRIES = 3000


def norm(path):
    """One spelling per folder, so the same place always compares equal."""
    p = str(path or "").strip().strip('"')
    if not p:
        return ""
    if _WIN:
        p = p.replace("/", "\\")
        if len(p) == 2 and p[1] == ":":
            return p.upper() + "\\"
        if p.startswith("\\\\"):
            return "\\\\" + p[2:].rstrip("\\")
        if len(p) >= 3 and p[1] == ":":
            p = p[0].upper() + p[1:]
            return p if len(p) == 3 else p.rstrip("\\")
        return p.rstrip("\\")
    return p if p == "/" else p.rstrip("/")


def key(path):
    """Comparison key: Windows paths ignore letter case."""
    n = norm(path)
    return n.lower() if _WIN else n


def is_within(path, root):
    """True when path is root itself or somewhere inside it."""
    a, b = key(path), key(root)
    if not a or not b:
        return False
    if a == b:
        return True
    sep = "\\" if _WIN else "/"
    return a.startswith(b if b.endswith(sep) else b + sep)


def parent(path):
    n = norm(path)
    if not n:
        return ""
    if _WIN:
        if len(n) <= 3 and n[1:2] == ":":
            return ""                                    # a drive: its parent is the drive list
        if n.startswith("\\\\"):
            parts = n[2:].split("\\")
            if len(parts) <= 2:
                return ""                                # \\server\share is a root
            return "\\\\" + "\\".join(parts[:-1])
        return norm(os.path.dirname(n))
    return "" if n == "/" else norm(os.path.dirname(n) or "/")


def crumbs(path):
    """The folder and each folder above it, outermost first: [{name, path}]."""
    out, p = [], norm(path)
    while p:
        up = parent(p)
        if up:
            name = os.path.basename(p)
        elif _WIN and p.startswith("\\\\"):
            name = p
        else:
            name = p.rstrip("\\") if _WIN else p
        out.append({"name": name, "path": p})
        p = up
    return list(reversed(out))


def timed(fn, seconds, fallback=None):
    """Run fn, but give up waiting after `seconds`. A drive that has dropped off the bus,
    or a network share whose server is away, can block a read for minutes; the caller
    must never wait that long. The stuck read is left to finish on its own thread."""
    box = {}

    def run():
        try:
            box["v"] = fn()
        except Exception as ex:
            box["e"] = ex

    t = threading.Thread(target=run, daemon=True)
    t.start()
    t.join(seconds)
    if "v" in box:
        return box["v"]
    return fallback


def _usage(root):
    u = timed(lambda: shutil.disk_usage(root), 3.0)
    if u is None:
        return {"total": 0, "used": 0, "free": 0, "online": False}
    return {"total": u.total, "used": u.used, "free": u.free, "online": True}


def _many(roots):
    """Usage for several roots at once, so one slow drive costs 3 s, not 3 s each."""
    out = {}
    ts = []
    for r in roots:
        t = threading.Thread(target=lambda r=r: out.__setitem__(r, _usage(r)), daemon=True)
        t.start()
        ts.append(t)
    for t in ts:
        t.join(4.0)
    return {r: out.get(r) or {"total": 0, "used": 0, "free": 0, "online": False} for r in roots}


def _win_drives():
    import ctypes
    k32 = ctypes.windll.kernel32
    kinds = {2: "removable", 3: "fixed", 4: "network", 6: "ram"}
    out = []
    mask = k32.GetLogicalDrives()
    for i in range(26):
        if not mask & (1 << i):
            continue
        root = chr(65 + i) + ":\\"
        t = k32.GetDriveTypeW(ctypes.c_wchar_p(root))
        if t not in kinds:                               # no optical drives or unknown devices
            continue
        out.append({"path": root, "letter": chr(65 + i), "name": "", "type": kinds[t]})

    def label(root):
        buf = ctypes.create_unicode_buffer(261)
        k32.GetVolumeInformationW(ctypes.c_wchar_p(root), buf, 261, None, None, None, None, 0)
        return (buf.value or "").strip()

    use = _many([d["path"] for d in out])
    for d in out:
        d.update(use[d["path"]])
        if d["online"]:
            d["name"] = timed(lambda r=d["path"]: label(r), 2.0, "") or ""
    return out


def _posix_drives():
    out, seen = [], set()
    try:
        import psutil
        parts = psutil.disk_partitions(all=True)
    except Exception:
        parts = []
    for p in parts:
        mp = p.mountpoint
        if p.fstype.lower() in _PSEUDO_FS or mp in seen:
            continue
        if mp.startswith(("/proc", "/sys", "/dev", "/run", "/snap", "/boot", "/etc", "/var/lib/docker")):
            continue
        seen.add(mp)
        net = p.fstype.lower() in ("nfs", "nfs4", "cifs", "smbfs", "smb3", "fuse.sshfs")
        out.append({"path": mp, "letter": "", "name": os.path.basename(mp) or "System", "type": "network" if net else "fixed"})
    if "/" not in seen:
        out.insert(0, {"path": "/", "letter": "", "name": "System", "type": "fixed"})
    use = _many([d["path"] for d in out])
    for d in out:
        d.update(use[d["path"]])
    return out


def drives(extra_roots=()):
    """Every drive this server can read, plus network shares already in use
    (a share has no drive letter, so it is only known once a library points at it)."""
    out = _win_drives() if _WIN else _posix_drives()
    have = {key(d["path"]) for d in out}
    shares = []
    for r in extra_roots:
        n = norm(r)
        if not (_WIN and n.startswith("\\\\")):
            continue
        parts = n[2:].split("\\")
        if len(parts) < 2:
            continue
        share = "\\\\" + parts[0] + "\\" + parts[1]
        if key(share) in have:
            continue
        have.add(key(share))
        shares.append({"path": share, "letter": "", "name": parts[1], "type": "network", "host": parts[0]})
    use = _many([d["path"] for d in shares])
    for d in shares:
        d.update(use[d["path"]])
    return out + shares


def _list_dir(path):
    """The folders inside one folder. Returns {ok, path, parent, crumbs, folders, videos}
    where folders is [{name, path}] sorted by name and videos counts the video files that
    sit directly in this folder."""
    p = norm(path)
    if not p or not os.path.isabs(p):
        return {"ok": False, "error": "That is not a full folder path."}
    if not os.path.isdir(p):
        return {"ok": False, "error": "That folder cannot be reached right now.", "path": p,
                "parent": parent(p), "crumbs": crumbs(p)}
    folders, videos, files, more = [], 0, 0, False
    try:
        with os.scandir(p) as it:
            for e in it:
                name = e.name
                if name.startswith(".") or name.lower() in _SKIP:
                    continue
                try:
                    isdir = e.is_dir()
                except OSError:
                    continue
                if isdir:
                    if len(folders) >= MAX_ENTRIES:
                        more = True
                        continue
                    folders.append({"name": name, "path": norm(os.path.join(p, name))})
                else:
                    files += 1
                    if os.path.splitext(name)[1].lower() in VIDEO_EXT:
                        videos += 1
    except PermissionError:
        return {"ok": False, "error": "Marquee is not allowed to open that folder.", "path": p,
                "parent": parent(p), "crumbs": crumbs(p)}
    except OSError as ex:
        return {"ok": False, "error": "That folder could not be read (%s)." % (ex.strerror or "error"),
                "path": p, "parent": parent(p), "crumbs": crumbs(p)}
    folders.sort(key=lambda f: f["name"].lower())
    return {"ok": True, "path": p, "parent": parent(p), "crumbs": crumbs(p),
            "folders": folders, "videos": videos, "files": files, "more": more}


def overlap(path, others):
    """The first folder in `others` that contains `path`, is contained by it, or is it."""
    for o in others:
        if is_within(path, o) or is_within(o, path):
            return norm(o)
    return None


def list_dir(path, seconds=12.0):
    """_list_dir, but never waits on a drive that has stopped answering."""
    p = norm(path)
    r = timed(lambda: _list_dir(p), seconds)
    if r is None:
        return {"ok": False, "error": "That drive is not answering. It may be asleep or unplugged; try again in a moment.",
                "path": p, "parent": parent(p), "crumbs": crumbs(p)}
    return r
