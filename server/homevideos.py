"""A library of videos that are not matched to anything: family videos, recordings, courses.

Every video file in such a library is a title straight away. Its name is the file's name, its
date the file's date, its length what the file says, its picture a frame of the video. Nothing
is looked up anywhere.

This module only reads folders and decides; app.py stores what comes back. It never moves,
renames or deletes a media file.
"""
import os
import re
import json
import hashlib
import datetime
import subprocess

VIDEO_EXT = {".mkv", ".mp4", ".avi", ".m4v", ".mov", ".wmv", ".ts", ".mpg", ".mpeg", ".webm", ".flv",
             ".m2ts", ".mts", ".3gp"}
MIN_BYTES = 1_000_000           # a clip can be short, but under 1 MB it is a stub or a thumbnail file
_SKIP_DIRS = {"$recycle.bin", "system volume information", "lost+found", "@eadir", "#recycle", ".trash"}
_DATE = re.compile(r"(?<!\d)((?:19|20)\d\d)[-_. ]?(0[1-9]|1[0-2])[-_. ]?(0[1-9]|[12]\d|3[01])(?!\d)")
_YEAR = re.compile(r"(?<!\d)((?:19|20)\d\d)(?!\d)")


def is_section(sec):
    """A home-videos library keeps its titles under a section id of its own kind: V1, V2, ..."""
    s = str(sec or "")
    return s[:1] == "V" and s[1:].isdigit()


def is_id(rk):
    return str(rk or "").startswith("fs-v-")


def video_id(section, rel, salt=""):
    """A stable id for one file: its library and its path inside the library folder, so it
    survives a rescan and the folder being mounted somewhere else. Never looks like fs-<number>,
    fs-tv-... or fs-ep-..."""
    key = "%s|%s|%s" % (section, salt, rel.replace("\\", "/"))
    return "fs-v-" + hashlib.sha1(key.encode("utf-8", "replace")).hexdigest()[:14]


def clean_name(stem):
    """The title shown for a file name: as written, with underscores (and the dots of a name
    that has no spaces) turned into spaces."""
    t = (stem or "").replace("_", " ")
    if " " not in t.strip():
        t = t.replace(".", " ")
    return re.sub(r"\s{2,}", " ", t).strip() or (stem or "")


def date_of(name, mtime):
    """(year, 'YYYY-MM-DD') for a video: a date written in its name when there is one
    ("2019-07-04 Beach", "VID_20190704_1201"), else the file's own date."""
    m = _DATE.search(name or "")
    if m:
        try:
            d = datetime.date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
            if d <= datetime.date.today() + datetime.timedelta(days=1):
                return d.year, d.isoformat()
        except ValueError:
            pass
    try:
        d = datetime.date.fromtimestamp(int(mtime))
    except Exception:
        return None, ""
    y = _YEAR.search(name or "")
    if y and int(y.group(1)) <= d.year:
        return int(y.group(1)), ""
    return d.year, d.isoformat()


def mb(size):
    """A size the way the Libraries page says it: '12 MB', 'under 1 MB'."""
    n = int(size or 0)
    return "under 1 MB" if n < 1_000_000 else "%d MB" % round(n / 1e6)


def walk(root):
    """Every video under a folder. Returns (found, small): found is
    [(full path, path inside the folder, size, mtime)], small is [(path inside the folder, size)]
    for the video files that were left out as too small. Hidden files and folders are skipped."""
    found, small = [], []
    for dp, dn, fn in os.walk(root):
        dn[:] = sorted(d for d in dn if not d.startswith(".") and d.lower() not in _SKIP_DIRS)
        for f in sorted(fn):
            if f.startswith(".") or os.path.splitext(f)[1].lower() not in VIDEO_EXT:
                continue
            full = os.path.join(dp, f)
            try:
                st = os.stat(full)
            except OSError:
                continue
            rel = os.path.relpath(full, root)
            if st.st_size < MIN_BYTES:
                small.append((rel, st.st_size))
                continue
            found.append((full, rel, st.st_size, int(st.st_mtime)))
    return found, small


def _nowin():
    return getattr(subprocess, "CREATE_NO_WINDOW", 0)


def probe(ffprobe, path):
    """(length in milliseconds, picture height) of a video file; (0, None) when it cannot be read."""
    try:
        out = subprocess.run(
            [ffprobe, "-v", "error", "-print_format", "json", "-show_entries", "format=duration:stream=codec_type,height",
             path], capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=60,
            creationflags=_nowin()).stdout
        d = json.loads(out or "{}")
        dur = float((d.get("format") or {}).get("duration") or 0)
        h = next((s.get("height") for s in d.get("streams") or [] if s.get("codec_type") == "video" and s.get("height")), None)
        return int(dur * 1000), h
    except Exception:
        return 0, None


def resolution(height):
    if not height:
        return None
    return "4k" if height >= 1700 else "1080" if height >= 900 else "720" if height >= 600 else "sd"


def still(ffmpeg, path, dur_ms, out):
    """Write one frame of the video to `out` as a JPEG (a tenth of the way in, where the picture
    has usually settled; never the very first frame, which is often black). True when it worked."""
    at = min(max((dur_ms or 0) / 1000.0 * 0.1, 1.0 if (dur_ms or 0) > 3000 else 0.0), 120.0)
    tmp = out + ".tmp.jpg"
    for seek in (at, 0.0):
        try:
            subprocess.run(
                [ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-ss", "%.2f" % seek, "-i", path,
                 "-frames:v", "1", "-vf", "scale='min(1280,iw)':-2", "-q:v", "3", tmp],
                capture_output=True, timeout=90, creationflags=_nowin())
            if os.path.isfile(tmp) and os.path.getsize(tmp) > 500:
                os.replace(tmp, out)
                return True
        except Exception:
            pass
    try:
        os.remove(tmp)
    except OSError:
        pass
    return False
