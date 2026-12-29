"""The update bundle: the zip an install pulls from Studio → Software Update, and its manifest.

One recipe, used two ways: the server's own "Publish update" button (app.publish_update) and
the release job on GitHub, which runs this file directly:

    python server/bundle.py --out out --url-base https://github.com/<owner>/<repo>/releases/download/v1.2.3

That writes out/marquee-<version>.zip, out/latest.json and out/notes.md. An install that polls
latest.json downloads the zip from the manifest's "url" and checks its sha256.

Nothing here imports the app, so it runs on a bare checkout with only Python.
"""
import os
import re
import sys
import json
import time
import hashlib
import zipfile

# Shipped next to the .py files: pages, fonts and models the server reads from its own folder,
# and the install list so a new build can bring a package it needs. Never an install's own data.
EXTRAS = ("tvlite.html", "requirements.txt", "requirements-ai.txt", "apns_send.mjs",
          "docker-entrypoint.sh", "fonts", "models")


def write_zip(mgx_dir, fpath):
    """dist/ + server/*.py (not the _scratch ones) + EXTRAS + CHANGELOG.md → fpath."""
    server_dir = os.path.join(mgx_dir, "server")
    dist = os.path.join(mgx_dir, "dist")
    if not os.path.isfile(os.path.join(dist, "index.html")):
        raise RuntimeError("dist/index.html is missing: build the web app first (npm run build)")
    with zipfile.ZipFile(fpath, "w", zipfile.ZIP_DEFLATED) as z:
        for root, _dirs, files in os.walk(dist):
            for fn in files:
                full = os.path.join(root, fn)
                z.write(full, os.path.relpath(full, mgx_dir))
        for fn in sorted(os.listdir(server_dir)):
            if fn.endswith(".py") and not fn.startswith("_"):
                z.write(os.path.join(server_dir, fn), os.path.join("server", fn))
        for rel in EXTRAS:
            full = os.path.join(server_dir, rel)
            if os.path.isfile(full):
                z.write(full, os.path.join("server", rel))
            for root, _dirs, files in os.walk(full) if os.path.isdir(full) else ():
                for fn in files:
                    p = os.path.join(root, fn)
                    z.write(p, os.path.join("server", os.path.relpath(p, server_dir)))
        clog = os.path.join(mgx_dir, "CHANGELOG.md")
        if os.path.isfile(clog):
            z.write(clog, "CHANGELOG.md")
    return fpath


def sha256(fpath):
    h = hashlib.sha256()
    with open(fpath, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def manifest(fpath, version, notes="", commit=None, url=None, shared_sets=None):
    m = {"version": version, "file": os.path.basename(fpath), "notes": notes, "at": int(time.time()),
         "sha256": sha256(fpath), "size": os.path.getsize(fpath), "sharedSets": shared_sets or [],
         "commit": commit}
    if url:
        m["url"] = url
    return m


def read_version(mgx_dir):
    txt = open(os.path.join(mgx_dir, "server", "version.py"), encoding="utf-8").read()
    return re.search(r'VERSION\s*=\s*"([^"]+)"', txt).group(1)


def changelog_notes(mgx_dir, version):
    """That version's section of CHANGELOG.md (between its heading and the next rule)."""
    try:
        lines = open(os.path.join(mgx_dir, "CHANGELOG.md"), encoding="utf-8").read().splitlines()
    except Exception:
        return ""
    out, on = [], False
    for ln in lines:
        if ln.startswith(f"## v{version} ") or ln.strip() == f"## v{version}":
            on = True
            continue
        if on and (ln.strip() == "---" or ln.startswith("## ")):
            break
        if on:
            out.append(ln)
    return "\n".join(out).strip()


def main(argv):
    import argparse
    ap = argparse.ArgumentParser(description="Build the Marquee update bundle and its manifest.")
    ap.add_argument("--out", default="out")
    ap.add_argument("--url-base", default="", help="where the zip will be downloadable from")
    ap.add_argument("--commit", default=os.environ.get("GITHUB_SHA", ""))
    a = ap.parse_args(argv)
    mgx_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    ver = read_version(mgx_dir)
    os.makedirs(a.out, exist_ok=True)
    fpath = write_zip(mgx_dir, os.path.join(a.out, f"marquee-{ver}.zip"))
    notes = changelog_notes(mgx_dir, ver) or "Maintenance and fixes."
    url = (a.url_base.rstrip("/") + "/" + os.path.basename(fpath)) if a.url_base else None
    m = manifest(fpath, ver, notes, a.commit or None, url)
    with open(os.path.join(a.out, "latest.json"), "w", encoding="utf-8") as f:
        json.dump(m, f, indent=2)
    with open(os.path.join(a.out, "notes.md"), "w", encoding="utf-8") as f:
        f.write(notes + "\n")
    print(f"marquee-{ver}.zip  {m['size']} bytes  sha256 {m['sha256'][:12]}…")


if __name__ == "__main__":
    main(sys.argv[1:])
