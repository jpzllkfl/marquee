"""Find TV episodes that are on disk but that Plex never listed, and work out which
show, season and episode each one is.

This module only reads folders and decides; it never moves, renames or deletes a file,
and it never talks to Plex or TMDB itself. app.py hands in what Plex already has and a
function that looks a season up, and stores what comes back.
"""
import os
import re
import hashlib

VIDEO_EXT = {".mkv", ".mp4", ".avi", ".m4v", ".mov", ".wmv", ".ts", ".mpg", ".mpeg", ".webm", ".flv", ".m2ts"}
MIN_BYTES = 20_000_000          # smaller than this is an empty placeholder or a sample

_EXTRA_DIR = re.compile(
    r"(?i)[\\/](featurettes?|feaaturettes|extras?|series extras|samples?|trailers?|behind[\s._-]*the[\s._-]*scenes"
    r"|deleted[\s._-]*scenes?|bonus[^\\/]*|interviews?|bdmv|stream|certificate|backup|playlist|clips?"
    r"|op&ed|nc|ncop|nced|creditless|_unpack|subs?)([\\/]|$)")
_SAMPLE = re.compile(r"(?i)(^|[\W_])(sample|trailer|preview)([\W_]|$)")
_SXE = re.compile(r"(?i)(?<![a-z0-9])S(\d{1,2})[\s._-]*E(\d{1,3})(?!\d)")
_NXN = re.compile(r"(?i)(?<![a-z0-9])(\d{1,2})x(\d{2,3})(?!\d)")
# "Pokémon - S15 - BW049": a season, then the episode's number counted across the whole series
_S_ABS = re.compile(r"(?i)(?<![a-z0-9])S(\d{1,2})\s*-\s*[a-z]{0,4}\s*(\d{2,4})(?!\d)")
_SEASON_DIR = re.compile(r"(?i)(?:^|[\\/])season[\s._-]*(\d{1,2})(?:[\\/]|$)")
_EP_WORD = re.compile(r"(?i)(?<![a-z])(?:episode|ep)[\s._-]*(\d{1,3})(?!\d)")


def episode_id(path):
    """A stable id for one file. Starts with fs- so the rest of the server treats it as
    a title Plex does not know."""
    return "fs-ep-" + hashlib.md5(path.lower().encode("utf-8")).hexdigest()[:12]


def is_extra(rel, fname):
    return bool(_EXTRA_DIR.search(rel) or _SAMPLE.search(fname))


def parse(rel, fname):
    """(season, number, exact) for a file, or None. exact=False means the number counts
    across the whole series and still has to be turned into a place in the season."""
    for rx in (_SXE, _NXN):
        m = rx.search(fname)
        if m:
            return int(m.group(1)), int(m.group(2)), True
    m = _S_ABS.search(fname)
    if m:
        return int(m.group(1)), int(m.group(2)), False
    sd = _SEASON_DIR.search(rel)
    ew = _EP_WORD.search(fname)
    if sd and ew:
        return int(sd.group(1)), int(ew.group(1)), True
    return None


def clean_show_name(folder_name):
    """The show's name from a folder such as
    'Pokémon - S15 BW Rival Destinies [1080p][AMZN]' or 'Lost (2004) Season 1 S01 + Extras'."""
    t = re.sub(r"(?i)^www\s*\.?\s*\S+\s*\.?\s*(org|com|net)\s*-*\s*", "", folder_name or "")
    t = re.sub(r"\[[^\]]*\]", " ", t)
    year = None
    my = re.search(r"[\s._(]((?:19|20)\d\d)(?!\d)(?![pi])", t)
    if my:
        year = int(my.group(1))
    cut = re.search(r"(?i)(\s-\s*S\d{1,2}\b|[\s._(]+(?:19|20)\d\d(?!\d)|[\s._]+season\b|[\s._]+S\d{1,2}(?:E\d+)?\b"
                    r"|[\s._]+complete\b|[\s._]+(?:1080p|2160p|720p|480p)\b)", t)
    if cut and cut.start() > 0:
        t = t[:cut.start()]
    t = re.sub(r"[._]", " ", t)
    return re.sub(r"\s{2,}", " ", t).strip(" -").rstrip("(").strip(), year


def norm_title(t):
    t = re.sub(r"\((?:19|20)\d\d\)", "", (t or "").lower()).replace("&", "and")
    return re.sub(r"[^a-z0-9]+", "", t)


def walk_root(root, known_files, small=None):
    """Every top-level folder under root, with the episode files Plex has not listed.
    Yields (folder, plex_sibling_file_or_None, [(season, number, exact, path, size, mtime)]).
    `small`: a list that is given (path, size) for each episode file left out as too small."""
    try:
        names = sorted(os.listdir(root))
    except OSError:
        return
    for name in names:
        tdir = os.path.join(root, name)
        if not os.path.isdir(tdir):
            continue
        sibling, found = None, []
        for dp, _dn, fn in os.walk(tdir):
            for f in fn:
                if os.path.splitext(f)[1].lower() not in VIDEO_EXT:
                    continue
                full = os.path.join(dp, f)
                if full.lower() in known_files:
                    sibling = sibling or full
                    continue
                rel = full[len(tdir):]
                if is_extra(rel, f):
                    continue
                p = parse(rel, f)
                if not p or p[0] <= 0:
                    continue
                try:
                    st = os.stat(full)
                except OSError:
                    continue
                if st.st_size < MIN_BYTES:
                    if small is not None:
                        small.append((full, st.st_size))
                    continue
                found.append((p[0], p[1], p[2], full, st.st_size, int(st.st_mtime)))
        if found:
            yield tdir, sibling, found


def place_in_season(found, season_numbers):
    """Turn each file into (season, episode, path, size, mtime), dropping what cannot be
    placed. season_numbers(season) -> the episode numbers that season really has, or [].

    Files numbered across the whole series (exact=False) are placed by counting from the
    lowest number in their folder, and only when the folder holds a run without gaps that
    covers nearly the whole season. Otherwise there is no telling where the season starts."""
    out, by_season = [], {}
    for s, n, exact, path, size, mt in found:
        if exact:
            if n not in season_numbers(s):
                continue                                   # the show has no such season or episode
            out.append((s, n, path, size, mt))
        else:
            by_season.setdefault((s, os.path.dirname(path)), []).append((n, path, size, mt))
    for (s, _d), rows in by_season.items():
        rows.sort()
        nums = season_numbers(s)
        absn = [r[0] for r in rows]
        if not nums or len(set(absn)) != len(absn):
            continue
        if absn[-1] - absn[0] + 1 != len(absn) or len(absn) > len(nums) or len(absn) < 0.85 * len(nums):
            continue                                       # not a whole season: its start is a guess
        ordered = sorted(nums)
        for n, path, size, mt in rows:
            out.append((s, ordered[n - absn[0]], path, size, mt))
    return out
