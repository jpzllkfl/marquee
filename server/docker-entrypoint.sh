#!/bin/sh
# Marquee container entrypoint.
#
# An update taken in the app (Settings → Updates) is a zip of the newer code. The app stages it
# on the /data volume and exits; the container restarts and this script lays the zip over /app
# before starting the server, so no image has to be pulled or built.
#
# The zip is KEPT on the volume. A container made again from the same, older image gets the
# update again instead of quietly going back to the old version; an image that is as new or
# newer wins and the zip is dropped. An updated build that fails to start three times in a row
# is rolled back to the image's own code.
#
# Everything runs inside main() so the shell has read the whole file before an update
# replaces it.
set -e

main() {
  APP=/app
  DATA="${MEGAPLEX_DATA:-/data}"
  PENDING="$DATA/app-pending.zip"
  KEPT="$DATA/app-update.zip"
  TRIES="$DATA/app-update.tries"

  if [ -f "$PENDING" ]; then
    mv -f "$PENDING" "$KEPT"
    rm -f "$TRIES"
  fi

  if [ -f "$KEPT" ]; then
    rc=0
    python - "$KEPT" "$APP" /app.image "$TRIES" <<'PY' || rc=$?
import os, re, shutil, sys, zipfile

kept, app, orig, tries = sys.argv[1:5]
say = lambda *a: print("[entrypoint]", *a, flush=True)


def ver(txt):
    m = re.search(r'VERSION\s*=\s*"([^"]+)"', txt or "")
    return tuple(int(x) for x in re.findall(r"\d+", m.group(1))[:3]) if m else (0,)


def starts():
    try:
        return int(open(tries).read().strip() or 0)
    except Exception:
        return 0


def drop():
    for p in (kept, tries):
        try:
            os.remove(p)
        except Exception:
            pass


try:
    z = zipfile.ZipFile(kept)
    new = ver(z.read("server/version.py").decode("utf-8", "ignore"))
except Exception as e:
    say("the saved update cannot be read, dropping it:", e)
    drop()
    sys.exit(0)
cur = ver(open(os.path.join(app, "server", "version.py"), encoding="utf-8").read())

if starts() >= 3:
    say("the updated build failed to start three times: going back to the image's own code")
    if os.path.isdir(orig):
        for d in ("dist", "server"):
            shutil.rmtree(os.path.join(app, d), ignore_errors=True)
            shutil.copytree(os.path.join(orig, d), os.path.join(app, d), symlinks=True)
    drop()
    sys.exit(0)
if new < cur:
    say("this image is newer than the saved update: dropping the update")
    drop()
    sys.exit(0)

applied = False
if new > cur:
    try:
        if not os.path.isdir(orig):                       # the image's own code, for a roll-back
            for d in ("dist", "server"):
                shutil.copytree(os.path.join(app, d), os.path.join(orig, d), symlinks=True)
        for m in z.infolist():                            # dist/… and server/… at the /app root
            if m.filename == "server/docker-entrypoint.sh":
                tmp = os.path.join(app, "server", ".entrypoint.new")   # never rewrite a running script in place
                with open(tmp, "wb") as f:
                    f.write(z.read(m))
                os.chmod(tmp, 0o755)
                os.replace(tmp, os.path.join(app, m.filename))
            else:
                z.extract(m, app)
        applied = True
        say("update applied:", ".".join(map(str, new)))
    except Exception as e:
        say("update FAILED, keeping the current build:", e)
        sys.exit(0)
n = starts() + 1                                        # the server clears this once it is up
try:
    with open(tries, "w") as f:
        f.write(str(n))
except Exception:
    pass
sys.exit(10 if applied else 0)
PY
    if [ "$rc" = "10" ]; then
      # a new build may need a package the image was not made with
      pip install --no-cache-dir --quiet --root-user-action=ignore -r "$APP/server/requirements.txt" \
        || echo "[entrypoint] could not install new packages (no internet?); starting anyway"
    fi
  fi

  exec python "$APP/server/app.py"
}

main "$@"
