"""Looking after the server's own data: backups, tidying the databases, and reading the log.

A backup is one zip holding every database and settings file Marquee keeps (library index,
play history, requests, profiles, members, artwork choices, settings). Media files are never
part of it. Backups hold the same private things the live files do (keys, PINs), so they
stay in the data folder beside them and are never sent anywhere."""
import glob
import os
import re
import sqlite3
import tempfile
import time
import zipfile

SKIP_JSON = {"speedcache.json", "package.json", "package-lock.json", "tsconfig.json"}
MAX_JSON = 60 * 1024 * 1024
_NAME = re.compile(r"^marquee-(\d{8}-\d{6})\.zip$")
_SECRET = re.compile(r"(?i)((?:st|token|x-plex-token|api_?key|apikey|secret|pin|password|pass|cookie|sid|proof)=)[^&\s\"']+")
_COOKIE = re.compile(r"(?i)(cookie:\s*)\S.*$")


def _dirs(data_dir, server_dir):
    out = [data_dir]
    if os.path.abspath(server_dir) != os.path.abspath(data_dir):
        out.append(server_dir)
    return out


def backup_dir(data_dir):
    d = os.path.join(data_dir, "backups")
    os.makedirs(d, exist_ok=True)
    return d


def list_backups(data_dir):
    out = []
    for p in glob.glob(os.path.join(backup_dir(data_dir), "marquee-*.zip")):
        m = _NAME.match(os.path.basename(p))
        if not m:
            continue
        try:
            st = os.stat(p)
        except OSError:
            continue
        out.append({"name": os.path.basename(p), "size": st.st_size, "at": int(st.st_mtime)})
    return sorted(out, key=lambda b: -b["at"])


def _snapshot_db(src, dst):
    """A consistent copy of a database that is in use."""
    a = sqlite3.connect(f"file:{src}?mode=ro", uri=True, timeout=20)
    try:
        b = sqlite3.connect(dst)
        try:
            a.backup(b)
        finally:
            b.close()
    finally:
        a.close()


def backup_now(data_dir, server_dir, keep=7):
    """Write one backup zip and drop the oldest beyond `keep`."""
    t0 = time.time()
    name = "marquee-" + time.strftime("%Y%m%d-%H%M%S") + ".zip"
    dest = os.path.join(backup_dir(data_dir), name)
    files, errors = 0, []
    tmp = tempfile.mkdtemp(prefix="mq-backup-")
    try:
        with zipfile.ZipFile(dest + ".part", "w", zipfile.ZIP_DEFLATED) as z:
            seen = set()
            for i, d in enumerate(_dirs(data_dir, server_dir)):
                tag = "data" if i == 0 else "server"
                for p in sorted(glob.glob(os.path.join(d, "*.db"))):
                    base = os.path.basename(p)
                    if base in seen:
                        continue
                    seen.add(base)
                    snap = os.path.join(tmp, base)
                    try:
                        _snapshot_db(p, snap)
                        z.write(snap, f"{tag}/{base}")
                        files += 1
                    except Exception as ex:
                        errors.append(f"{base}: {str(ex)[:80]}")
                    finally:
                        try:
                            os.remove(snap)
                        except OSError:
                            pass
                for p in sorted(glob.glob(os.path.join(d, "*.json"))):
                    base = os.path.basename(p)
                    if base in seen or base in SKIP_JSON or base.startswith("_") or ".bak" in base:
                        continue
                    try:
                        if os.path.getsize(p) > MAX_JSON:
                            continue
                        z.write(p, f"{tag}/{base}")
                        seen.add(base)
                        files += 1
                    except Exception as ex:
                        errors.append(f"{base}: {str(ex)[:80]}")
        os.replace(dest + ".part", dest)
    except Exception as ex:
        try:
            os.remove(dest + ".part")
        except OSError:
            pass
        return {"ok": False, "error": "The backup could not be written: " + str(ex)[:120]}
    finally:
        try:
            os.rmdir(tmp)
        except OSError:
            pass
    removed = 0
    for old in list_backups(data_dir)[max(1, int(keep or 7)):]:
        try:
            os.remove(os.path.join(backup_dir(data_dir), old["name"]))
            removed += 1
        except OSError:
            pass
    return {"ok": True, "name": name, "size": os.path.getsize(dest), "files": files, "skipped": errors,
            "removed": removed, "took": round(time.time() - t0, 1), "folder": backup_dir(data_dir)}


def delete_backup(data_dir, name):
    if not _NAME.match(str(name or "")):
        return {"ok": False, "error": "That is not a backup."}
    p = os.path.join(backup_dir(data_dir), name)
    if not os.path.isfile(p):
        return {"ok": False, "error": "That backup is no longer there."}
    try:
        os.remove(p)
    except OSError as ex:
        return {"ok": False, "error": str(ex)[:120]}
    return {"ok": True}


# ── Putting a backup back (Docker) ───────────────────────────────────────────
# The databases are open while the server runs, so a backup is not copied over them live.
# The owner's choice is written down, the server stops, and the very first thing the next
# start does (before any file is opened) is lay the backup's files over the data folder.
_RESTORE_MARK = "restore-pending.txt"
_RESTORE_DONE = "restore-done.txt"


def stage_restore(data_dir, name):
    """Check a backup can be read and note it down for the next start."""
    if not _NAME.match(str(name or "")):
        return {"ok": False, "error": "That is not a backup."}
    p = os.path.join(backup_dir(data_dir), name)
    if not os.path.isfile(p):
        return {"ok": False, "error": "That backup is no longer there."}
    try:
        with zipfile.ZipFile(p) as z:
            if z.testzip() is not None:
                return {"ok": False, "error": "That backup is damaged, so it was left alone."}
            if not any(n.startswith("data/") for n in z.namelist()):
                return {"ok": False, "error": "That backup holds nothing to put back."}
    except Exception:
        return {"ok": False, "error": "That backup could not be read, so it was left alone."}
    try:
        with open(os.path.join(data_dir, _RESTORE_MARK), "w", encoding="utf-8") as f:
            f.write(name)
    except OSError as ex:
        return {"ok": False, "error": "The data folder could not be written: " + str(ex)[:100]}
    return {"ok": True, "name": name}


def cancel_restore(data_dir):
    """Forget a restore that was noted down but will not happen (the server could not restart)."""
    try:
        os.remove(os.path.join(data_dir, _RESTORE_MARK))
    except OSError:
        pass


def apply_pending_restore(data_dir):
    """Called once at start, before anything opens the data. Lays the chosen backup's own
    files (databases and settings) over the data folder. Anything not in the backup (artwork
    cache, other backups) is left as it is."""
    mark = os.path.join(data_dir, _RESTORE_MARK)
    try:
        with open(mark, encoding="utf-8") as f:
            name = f.read().strip()
    except OSError:
        return None
    done, err = 0, ""
    try:
        if not _NAME.match(name):
            raise ValueError("not a backup name")
        with zipfile.ZipFile(os.path.join(data_dir, "backups", name)) as z:
            for n in z.namelist():
                base = n[5:] if n.startswith("data/") else ""
                if not base or "/" in base or "\\" in base or not base.endswith((".db", ".json")):
                    continue
                dest = os.path.join(data_dir, base)
                with open(dest + ".restoring", "wb") as out:
                    out.write(z.read(n))
                for side in ("-wal", "-shm"):               # leftovers of the database being replaced
                    try:
                        os.remove(dest + side)
                    except OSError:
                        pass
                os.replace(dest + ".restoring", dest)
                done += 1
    except Exception as ex:
        err = str(ex)[:160]
    try:
        os.remove(mark)
    except OSError:
        pass
    try:
        with open(os.path.join(data_dir, _RESTORE_DONE), "w", encoding="utf-8") as f:
            f.write("%s|%d|%d|%s" % (name, int(time.time()), done, err))
    except OSError:
        pass
    print(f"[maintenance] backup {name} put back: {done} files" + (f" (stopped: {err})" if err else ""), flush=True)
    return {"name": name, "files": done, "error": err}


def last_restore(data_dir):
    """What the last restore did, for a short while after it, so the page can say it worked."""
    try:
        with open(os.path.join(data_dir, _RESTORE_DONE), encoding="utf-8") as f:
            name, at, files, err = (f.read().strip().split("|", 3) + ["", "", "", ""])[:4]
        if time.time() - int(at) > 900:
            return None
        return {"name": name, "at": int(at), "files": int(files or 0), "error": err}
    except Exception:
        return None


def optimize(data_dir, server_dir):
    """Compact every database. Safe while the server runs; a database that is busy this
    second is skipped and said so."""
    out, seen = [], set()
    for d in _dirs(data_dir, server_dir):
        for p in sorted(glob.glob(os.path.join(d, "*.db"))):
            base = os.path.basename(p)
            if base in seen:
                continue
            seen.add(base)
            before = os.path.getsize(p)
            row = {"name": base, "before": before, "after": before, "ok": True}
            try:
                c = sqlite3.connect(p, timeout=8)
                try:
                    c.execute("PRAGMA wal_checkpoint(TRUNCATE)")
                    c.execute("VACUUM")
                    c.execute("PRAGMA optimize")
                    bad = c.execute("PRAGMA quick_check").fetchone()
                    row["healthy"] = bool(bad and bad[0] == "ok")
                finally:
                    c.close()
                row["after"] = os.path.getsize(p)
            except Exception as ex:
                row.update(ok=False, error="Busy right now; try again in a moment." if "locked" in str(ex).lower() else str(ex)[:100])
            out.append(row)
    return {"ok": all(r["ok"] for r in out), "databases": out,
            "saved": sum(max(0, r["before"] - r["after"]) for r in out)}


def log_tail(path, lines=200):
    """The last lines of a log with anything secret-looking blanked out."""
    try:
        size = os.path.getsize(path)
        with open(path, "rb") as f:
            f.seek(max(0, size - 400_000))
            raw = f.read().decode("utf-8", "replace")
    except OSError:
        return {"ok": False, "error": "There is no log yet.", "lines": []}
    out = []
    for ln in raw.splitlines()[-max(10, min(int(lines or 200), 2000)):]:
        ln = _SECRET.sub(r"\1***", ln)
        ln = _COOKIE.sub(r"\1***", ln)
        out.append(ln[:600])
    return {"ok": True, "lines": out, "size": size, "at": int(os.path.getmtime(path))}
