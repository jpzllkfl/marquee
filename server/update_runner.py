"""Standalone updater helper — run DETACHED by the server to apply a downloaded build.

It is intentionally self-contained (no app imports) because it overwrites the app's own
files. Flow: stop the running server → back up the current build → extract the new build
over it → relaunch → health-check; if the new build doesn't come up healthy, roll back.

On Windows the server is stopped first (its files are locked while it runs). Everywhere else
the new files are laid down first and the server is stopped afterwards, so a service manager
that restarts it at once (systemd with Restart=always) starts the NEW build; if nothing
restarts it within a few seconds, this helper does.

Usage: python update_runner.py <bundle.zip> <megaplex_dir> <server_dir> <port> [server_pid]

It also has a second, much smaller job: `python update_runner.py --restart <server_dir> <port>
[server_pid]` only brings the server back after it has stopped ITSELF (Settings → Maintenance →
Restore on an install without Docker: app.py lays the chosen backup in as it starts). In that
mode nothing is downloaded, no file is changed and nothing is stopped by this helper.
"""
import sys
import os
import time
import json
import shutil
import zipfile
import subprocess
import urllib.request


def _log(msg, logf):
    try:
        logf.write(f"[{time.strftime('%H:%M:%S')}] {msg}\n"); logf.flush()
    except Exception:
        pass


def _pythonw():
    exe = sys.executable or "python"
    cand = exe.replace("python.exe", "pythonw.exe")
    return cand if os.path.isfile(cand) else exe


def _kill_port(port, logf, pid=None):
    """Best-effort: terminate whatever holds the TCP port (the old server)."""
    if os.name != "nt":                      # no netstat/taskkill: stop the server by its process id
        if not pid:
            return
        import signal
        try:
            os.kill(pid, signal.SIGTERM)
            for _ in range(20):
                time.sleep(0.25)
                os.kill(pid, 0)              # raises once the process is gone
            os.kill(pid, signal.SIGKILL)
            _log(f"killed pid {pid}", logf)
        except ProcessLookupError:
            _log(f"stopped pid {pid}", logf)
        except Exception as e:
            _log(f"stop error: {e}", logf)
        return
    try:
        out = subprocess.run(["netstat", "-ano", "-p", "TCP"], capture_output=True, text=True, timeout=20).stdout
        pids = set()
        for line in out.splitlines():
            if f":{port} " in line and "LISTENING" in line:
                pids.add(line.split()[-1])
        for pid in pids:
            subprocess.run(["taskkill", "/F", "/PID", pid], capture_output=True, timeout=20)
            _log(f"killed pid {pid} on :{port}", logf)
    except Exception as e:
        _log(f"kill_port error: {e}", logf)


def _port_up(port):
    try:
        urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health", timeout=3).read()
        return True
    except Exception:
        return False


def _launch(server_dir, logf):
    try:
        if os.name == "nt":
            subprocess.Popen([_pythonw(), "app.py"], cwd=server_dir,
                             creationflags=0x00000008 | 0x00000200)  # DETACHED | NEW_GROUP
        else:
            subprocess.Popen([sys.executable or "python3", "app.py"], cwd=server_dir, start_new_session=True,
                             stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        _log("relaunched app", logf)
    except Exception as e:
        _log(f"launch error: {e}", logf)


def _alive(pid):
    """Is that process still there? (None = cannot tell.)"""
    if not pid:
        return None
    if os.name == "nt":
        try:
            out = subprocess.run(["tasklist", "/FI", f"PID eq {pid}", "/NH"], capture_output=True, text=True, timeout=20).stdout
            return str(pid) in out
        except Exception:
            return None
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except Exception:
        return None


def restart_only(server_dir, port, pid):
    """Wait for the server to stop by itself, then start it again unless something else has."""
    logp = os.path.join(server_dir, "data", "update.log") if os.path.isdir(os.path.join(server_dir, "data")) else os.path.join(server_dir, "update.log")
    try:
        logf = open(logp, "a", encoding="utf-8")
    except OSError:                          # a folder that cannot be written must not stop the restart
        logf = open(os.devnull, "w")
    _log(f"restart asked (pid {pid}, port {port})", logf)
    gone = False
    for _ in range(80):                      # up to 40 s for it to stop
        a = _alive(pid)
        if a is False or (a is None and not _port_up(port)):
            gone = True
            break
        time.sleep(0.5)
    if not gone:
        _log("the server did not stop, so it was left alone", logf)
        logf.close()
        return
    for _ in range(12 if os.name != "nt" else 4):   # a service manager may start it again by itself
        if _port_up(port):
            _log("something else started it again", logf)
            logf.close()
            return
        time.sleep(0.5)
    _launch(server_dir, logf)
    ok = False
    for _ in range(120):
        time.sleep(0.5)
        if _port_up(port):
            ok = True
            break
    _log("restart OK" if ok else "the server did not come back: start it by hand", logf)
    logf.close()


def main():
    if len(sys.argv) > 3 and sys.argv[1] == "--restart":
        return restart_only(sys.argv[2], int(sys.argv[3]),
                            int(sys.argv[4]) if len(sys.argv) > 4 and sys.argv[4].isdigit() else None)
    bundle, mgx_dir, server_dir, port = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4])
    logp = os.path.join(server_dir, "data", "update.log") if os.path.isdir(os.path.join(server_dir, "data")) else os.path.join(server_dir, "update.log")
    logf = open(logp, "a", encoding="utf-8")
    _log(f"apply start bundle={bundle}", logf)

    posix = os.name != "nt"
    pid = int(sys.argv[5]) if len(sys.argv) > 5 and sys.argv[5].isdigit() else None

    def stop():
        _kill_port(port, logf, pid)
        for _ in range(30):
            if not _port_up(port):
                break
            time.sleep(0.5)

    def start():
        """Bring the server up, unless something else (a service manager) already has."""
        if posix:
            for _ in range(16):
                if _port_up(port):
                    _log("the service manager restarted it", logf)
                    return
                time.sleep(0.5)
        _launch(server_dir, logf)

    # 1) Windows: stop the server so its files are free + the port opens
    if not posix:
        stop()

    # 2) back up the current dist + server .py so we can roll back
    backup = os.path.join(mgx_dir, ".update-backup")
    try:
        if os.path.isdir(backup):
            shutil.rmtree(backup, ignore_errors=True)
        os.makedirs(os.path.join(backup, "server"), exist_ok=True)
        if os.path.isdir(os.path.join(mgx_dir, "dist")):
            shutil.copytree(os.path.join(mgx_dir, "dist"), os.path.join(backup, "dist"))
        for f in os.listdir(server_dir):
            if f.endswith(".py"):
                shutil.copy2(os.path.join(server_dir, f), os.path.join(backup, "server", f))
        _log("backup done", logf)
    except Exception as e:
        _log(f"backup error: {e}", logf)

    # 3) extract the new build over the app
    try:
        with zipfile.ZipFile(bundle) as z:
            z.extractall(mgx_dir)
        _log("extracted new build", logf)
    except Exception as e:
        _log(f"extract FAILED: {e} — relaunching old build", logf)
        if not posix:                        # elsewhere the old server was never stopped
            _launch(server_dir, logf)
        return

    # a new build may need a package this machine does not have yet
    try:
        req = os.path.join(server_dir, "requirements.txt")
        if os.path.isfile(req):
            py = (sys.executable or "python").replace("pythonw.exe", "python.exe")
            r = subprocess.run([py, "-m", "pip", "install", "--quiet", "--disable-pip-version-check", "-r", req],
                               capture_output=True, text=True, timeout=600)
            _log("packages checked" if r.returncode == 0 else f"package install said: {(r.stderr or '')[-300:]}", logf)
    except Exception as e:
        _log(f"package install skipped: {e}", logf)

    # 4) relaunch + health check; roll back on failure
    if posix:
        stop()
    start()
    ok = False
    for _ in range(40):
        time.sleep(0.5)
        if _port_up(port):
            ok = True
            break
    if ok:
        _log("update OK — new build healthy", logf)
        try:
            with open(os.path.join(server_dir, "data", "update-result.json") if os.path.isdir(os.path.join(server_dir, "data")) else os.path.join(server_dir, "update-result.json"), "w") as f:
                json.dump({"ok": True, "at": int(time.time())}, f)
        except Exception:
            pass
    else:
        _log("new build DID NOT come up — rolling back", logf)
        _kill_port(port, logf)
        time.sleep(2)
        try:
            if os.path.isdir(os.path.join(backup, "dist")):
                shutil.rmtree(os.path.join(mgx_dir, "dist"), ignore_errors=True)
                shutil.copytree(os.path.join(backup, "dist"), os.path.join(mgx_dir, "dist"))
            for f in os.listdir(os.path.join(backup, "server")):
                shutil.copy2(os.path.join(backup, "server", f), os.path.join(server_dir, f))
            _log("rollback restored", logf)
        except Exception as e:
            _log(f"rollback error: {e}", logf)
        start()
    try:
        os.remove(bundle)
    except Exception:
        pass
    logf.close()


if __name__ == "__main__":
    main()
