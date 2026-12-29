"""Markers — Marquee's own Skip Intro / Skip Credits detection.

Plex finds intros and credits by itself, but only for what Plex has analysed, and Marquee
should not depend on it. This module finds them from the files:

  intro    the theme tune is the same sound in every episode of a season. The first
           minutes of each episode's audio are turned into a compact fingerprint (32 bits
           every tenth of a second, from the differences between neighbouring frequency
           bands) and each episode is lined up against a few neighbours at every possible
           offset, so a cold open of any length does not matter. An intro is kept only
           when two or more pairings agree on where it starts and ends.
  credits  the same on the last minutes (the closing theme), and for films a look at the
           picture: a long run of near-black frames that lasts to the end of the file.

Everything is conservative. A wrong skip is far worse than no button, so anything
doubtful is stored with a low confidence and never served.

Two halves in one file:
  * the server half (no numpy, imported by app.py): the database, what to serve for a
    title, the queue, the library sweep and the Studio routes;
  * the worker half (`python markers.py --worker`, numpy): decodes and compares. The
    server starts ONE worker at a time as a separate below-normal-priority process, so
    the sums never slow a request and ffmpeg never competes with a stream.

Media is only ever read. ffmpeg is the server's own pinned binary.
"""
import json, os, sqlite3, subprocess, sys, threading, time, hashlib, shutil

_HERE = os.path.dirname(os.path.abspath(__file__))
try:
    import config
    DATA_DIR = config.DATA_DIR
except Exception:                                   # the worker can run without config
    config = None
    DATA_DIR = os.environ.get("MEGAPLEX_DATA") or _HERE
DB_FILE = os.environ.get("MEGAPLEX_MARKERS_DB") or os.path.join(DATA_DIR, "markers.db")
TMP_DIR = os.path.join(os.path.dirname(DB_FILE), "markers_tmp")   # fingerprints kept while a season is being worked on
YIELD_FILE = os.path.join(TMP_DIR, "yield.flag")    # the server touches this while someone is watching

# ── tunables ──────────────────────────────────────────────────────────────────
VERSION = 1               # bump to re-analyse everything
RATE = 8000               # Hz, mono
HOP = 800                 # a fingerprint every 0.1 s
WIN = 3200                # each from 0.4 s of sound
NFFT = 4096
FPS = RATE / HOP
HEAD_S = 600              # how much of the start is searched for an intro
TAIL_S = 480              # how much of the end is searched for credits
FILM_TAIL_S = 720
INTRO_MIN, INTRO_MAX = 15.0, 150.0
CRED_MIN, CRED_MAX = 15.0, 420.0
CRED_END_SLACK = 45.0     # the closing theme must run to within this of the end of the file
CRED_LATE = 1.0           # show the credits button a second late rather than a moment early
AGREE_S = 3.0             # two pairings agree when both edges are this close
HIGH_CONF = 0.7           # at or above this Marquee's own marker is served
KEEP_FP = False           # tests: keep the fingerprints between runs
BELOW_NORMAL = 0x00004000 if os.name == "nt" else 0
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def _ffbin(name):
    env = os.environ.get("MEGAPLEX_" + name.upper())
    local = os.path.join(_HERE, "bin", name + (".exe" if os.name == "nt" else ""))
    return env or (local if os.path.isfile(local) else (shutil.which(name) or name))


FFMPEG = _ffbin("ffmpeg")
FFPROBE = _ffbin("ffprobe")


# ══ database (both halves) ════════════════════════════════════════════════════
_dblocal = threading.local()


def _db():
    c = getattr(_dblocal, "c", None)
    if c is None:
        os.makedirs(DATA_DIR, exist_ok=True)
        c = sqlite3.connect(DB_FILE, timeout=30)
        c.row_factory = sqlite3.Row
        c.execute("PRAGMA journal_mode=WAL")
        c.executescript("""
            CREATE TABLE IF NOT EXISTS files (
                path TEXT PRIMARY KEY, size INTEGER, mtime INTEGER,
                rk TEXT, kind TEXT, season_key TEXT, show_rk TEXT, show TEXT,
                season INTEGER, episode INTEGER, title TEXT, dur REAL,
                intro_start REAL, intro_end REAL, intro_conf REAL,
                credits_start REAL, credits_conf REAL,
                method TEXT, detail TEXT,
                plex_intro_start REAL, plex_intro_end REAL, plex_credits_start REAL,
                took REAL, analysed_at INTEGER, ver INTEGER);
            CREATE INDEX IF NOT EXISTS files_rk ON files(rk);
            CREATE INDEX IF NOT EXISTS files_season ON files(season_key);
            CREATE TABLE IF NOT EXISTS seasons (
                season_key TEXT PRIMARY KEY, show_rk TEXT, show TEXT, season INTEGER,
                episodes INTEGER, intros INTEGER, credits INTEGER,
                status TEXT, error TEXT, sig TEXT, took REAL, analysed_at INTEGER, ver INTEGER);
            CREATE TABLE IF NOT EXISTS manual (
                path TEXT PRIMARY KEY, rk TEXT, season_key TEXT,
                intro TEXT, credits TEXT, set_at INTEGER);
            CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);
        """)
        _dblocal.c = c
    return c


def _stat_key(path):
    try:
        st = os.stat(path)
        return int(st.st_size), int(st.st_mtime)
    except Exception:
        return None


def _season_sig(episodes):
    h = hashlib.sha1()
    for e in sorted(episodes, key=lambda x: x.get("file") or ""):
        h.update((e.get("file") or "").encode("utf-8", "replace"))
        h.update(b"|")
    return h.hexdigest()[:16]


# ══ worker half: fingerprints and matching (numpy) ════════════════════════════
def _np():
    import numpy
    return numpy


def _yield_now(job):
    """True when a sweep job must step aside: the server says someone is watching, or
    another ffmpeg (a stream being transcoded, scrub pictures, ...) is running."""
    if not job.get("yield"):
        return False
    try:
        if time.time() - os.path.getmtime(YIELD_FILE) < 90:
            return True
    except Exception:
        pass
    return _foreign_ffmpeg()


def _foreign_ffmpeg():
    try:
        import psutil
        me = os.getpid()
        for p in psutil.process_iter(["name", "ppid"]):
            n = (p.info.get("name") or "").lower()
            if n.startswith("ffmpeg") and p.info.get("ppid") != me:
                return True
    except Exception:
        pass
    return False


class Yielded(Exception):
    pass


def _run_ff(cmd, timeout):
    p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                         stdin=subprocess.DEVNULL, creationflags=NO_WINDOW | BELOW_NORMAL)
    try:
        out, _ = p.communicate(timeout=timeout)
        return out
    except Exception:
        try:
            p.kill()
        except Exception:
            pass
        return b""


def probe_duration(path):
    try:
        out = subprocess.run([FFPROBE, "-v", "error", "-probesize", "20M", "-analyzeduration", "6000000",
                              "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", path],
                             capture_output=True, text=True, timeout=60,
                             creationflags=NO_WINDOW | BELOW_NORMAL).stdout
        return float((out or "0").strip().splitlines()[0])
    except Exception:
        return 0.0


def decode_pcm(path, start, length, throttle=False):
    """Mono 8 kHz PCM of one stretch of the first audio track. Read-only."""
    np = _np()
    cmd = [FFMPEG, "-nostdin", "-hide_banner", "-loglevel", "error"]
    if throttle:                                   # someone is watching: read no faster than 15x
        cmd += ["-readrate", "15"]
    cmd += ["-ss", "%.3f" % max(0.0, start), "-t", "%.3f" % length, "-i", path,
            "-map", "0:a:0", "-vn", "-sn", "-dn", "-ac", "1", "-ar", str(RATE), "-f", "s16le", "-"]
    raw = _run_ff(cmd, 900)
    return np.frombuffer(raw[:len(raw) // 2 * 2], dtype=np.int16)


_edges = None


def _band_edges():
    global _edges
    if _edges is None:
        np = _np()
        f = np.geomspace(250.0, 3400.0, 34)        # 33 bands -> 32 bits
        _edges = np.unique(np.round(f * NFFT / RATE).astype(np.int64))
        assert len(_edges) == 34
    return _edges


def fingerprint(pcm):
    """-> (bits uint32[n], valid bool[n], rms float32[m]) or None when there is too little sound.
    bits[i] describes the 0.4 s of sound that starts at i * 0.1 s."""
    np = _np()
    if len(pcm) < WIN * 4:
        return None
    x = pcm.astype(np.float32) / 32768.0
    view = np.lib.stride_tricks.sliding_window_view(x, WIN)[::HOP]
    n = len(view)
    win = np.hanning(WIN).astype(np.float32)
    edges = _band_edges()
    E = np.empty((n, 33), np.float32)
    for c in range(0, n, 400):
        sp = np.fft.rfft(view[c:c + 400] * win, NFFT, axis=1)
        pw = (sp.real ** 2 + sp.imag ** 2).astype(np.float32)
        E[c:c + 400] = np.add.reduceat(pw, edges, axis=1)[:, :33]
    tot = E.sum(axis=1)
    d = E[:, :-1] - E[:, 1:]
    bits = (d[1:] - d[:-1]) > 0
    packed = np.packbits(bits, axis=1).view(">u4").ravel().astype(np.uint32)
    pos = tot[tot > 0]
    floor = (0.002 * np.percentile(pos, 90)) if len(pos) else 1.0
    ok = tot > max(floor, 1e-9)
    valid = ok[1:] & ok[:-1]
    m = len(x) // HOP
    rms = np.sqrt((x[:m * HOP].reshape(m, HOP) ** 2).mean(axis=1)).astype(np.float32)
    return packed, valid, rms


def _bitcount(a):
    np = _np()
    if hasattr(np, "bitwise_count"):
        return np.bitwise_count(a)
    lut = _bitcount.__dict__.get("lut")
    if lut is None:
        lut = np.array([bin(i).count("1") for i in range(65536)], np.uint8)
        _bitcount.lut = lut
    return lut[a & 0xFFFF] + lut[a >> 16]


W_COARSE = 40             # 4 s
THR_COARSE = 0.34         # mean bit error under this = the same sound (random sound is 0.5)
W_FINE = 20
THR_FINE = 0.36
W_EDGE = 6
THR_EDGE = 0.40
BRIDGE = 25               # frames; a short blip inside a theme does not split it


def _errs(fa, pa, fb, pb, d):
    """Bit errors per frame with episode B slid by d frames; silent frames count as random."""
    na, nb = len(fa), len(fb)
    i0, i1 = max(0, d), min(na, nb + d)
    if i1 - i0 < 10:
        return i0, None
    x = _bitcount(fa[i0:i1] ^ fb[i0 - d:i1 - d]).astype(_np().uint8)
    x = _np().maximum(x, pa[i0:i1])
    x = _np().maximum(x, pb[i0 - d:i1 - d])
    return i0, x


def match_pair(A, B, min_s, max_s):
    """Common stretches of sound between two fingerprints, at any offset.
    -> [(a_start, a_end, b_start, b_end, bit_error)] in seconds from the start of each
    fingerprint, longest first; only stretches between min_s and max_s long."""
    np = _np()
    fa, va, _ = A
    fb, vb, _ = B
    na, nb = len(fa), len(fb)
    minf = int(min_s * FPS)
    if na < minf + W_COARSE or nb < minf + W_COARSE:
        return []
    pa = np.where(va, 0, 16).astype(np.uint8)
    pb = np.where(vb, 0, 16).astype(np.uint8)
    lo, hi = -(nb - minf), na - minf
    scores = np.zeros(hi - lo + 1, np.int32)
    lim = int(THR_COARSE * 32 * W_COARSE)
    for d in range(lo, hi + 1):
        _, x = _errs(fa, pa, fb, pb, d)
        if x is None or len(x) <= W_COARSE:
            continue
        c = np.cumsum(x, dtype=np.int32)
        scores[d - lo] = np.count_nonzero((c[W_COARSE:] - c[:-W_COARSE]) < lim)
    out = []
    order = np.argsort(scores)[::-1]
    taken = []
    for k in order[:400]:
        if scores[k] < minf * 0.5:
            break
        d = int(k) + lo
        if any(abs(d - t) <= 8 for t in taken):
            continue
        taken.append(d)
        if len(taken) > 5:
            break
        best = None
        for dd in (d - 1, d, d + 1):               # the true offset may fall between frames
            for run in _runs_at(fa, pa, fb, pb, dd, minf):
                if best is None or (run[1] - run[0]) > (best[1] - best[0]):
                    best = run + (dd,)
        if best is None:
            continue
        s, e, ber, dd = best
        a0, a1 = s / FPS + 0.1, e / FPS + 0.0      # the last matching frame rings ~0.4 s past the cut
        if min_s <= (a1 - a0) <= max_s:
            out.append((a0, a1, a0 - dd / FPS, a1 - dd / FPS, ber))
    out.sort(key=lambda r: r[0] - r[1])
    return out


def _runs_at(fa, pa, fb, pb, d, minf):
    np = _np()
    i0, x = _errs(fa, pa, fb, pb, d)
    if x is None or len(x) < minf:
        return []
    xf = x.astype(np.float32) / 32.0
    sm = np.convolve(xf, np.ones(W_FINE, np.float32) / W_FINE, mode="same")
    good = sm < THR_FINE
    idx = np.flatnonzero(good)
    if not len(idx):
        return []
    runs = []
    s = p = int(idx[0])
    for i in idx[1:]:
        i = int(i)
        if i - p > BRIDGE:
            runs.append((s, p)); s = i
        p = i
    runs.append((s, p))
    out = []
    n = len(xf)
    c = np.concatenate(([0.0], np.cumsum(xf, dtype=np.float64)))

    def mean(a, b):
        a, b = max(0, a), min(n, b)
        return (c[b] - c[a]) / (b - a) if b > a else 1.0
    for s, e in runs:
        if e - s < minf * 0.7:
            continue
        while s > 0 and mean(s - W_EDGE, s) < THR_EDGE:          # grow outwards while it still matches
            s -= 1
        while s < e and mean(s, s + W_EDGE) >= THR_EDGE:         # and pull in past frames that do not
            s += 1
        while e < n - 1 and mean(e + 1, e + 1 + W_EDGE) < THR_EDGE:
            e += 1
        while e > s and mean(e - W_EDGE + 1, e + 1) >= THR_EDGE:
            e -= 1
        if e - s >= minf * 0.9:
            out.append((s + i0, e + i0, float(mean(s, e + 1))))
    return out


def consensus(cands, need=2):
    """cands: [(start, end, ber, other_episode)]. The biggest group of pairings (with
    different episodes) that agree on both edges -> (start, end, n, ber) or None."""
    best = None
    for c in cands:
        grp = {}
        for o in cands:
            if abs(o[0] - c[0]) <= AGREE_S and abs(o[1] - c[1]) <= AGREE_S:
                if o[3] not in grp or o[2] < grp[o[3]][2]:
                    grp[o[3]] = o
        g = list(grp.values())
        if len(g) < need:
            continue
        ber = sum(o[2] for o in g) / len(g)
        key = (len(g), -ber)
        if best is None or key > best[0]:
            ss = sorted(o[0] for o in g)
            ee = sorted(o[1] for o in g)
            best = (key, (ss[len(ss) // 2] if len(ss) % 2 else (ss[len(ss) // 2 - 1] + ss[len(ss) // 2]) / 2,
                          ee[len(ee) // 2] if len(ee) % 2 else (ee[len(ee) // 2 - 1] + ee[len(ee) // 2]) / 2,
                          len(g), ber))
    return best[1] if best else None


def _conf(n, ber):
    c = {2: 0.78, 3: 0.86}.get(n, 0.92)
    if ber > 0.27:
        c -= 0.12
    return round(c, 2)


def snap_silence(rms, t, reach=0.5):
    """Move an edge onto a moment of quiet within `reach` seconds, if there is one."""
    np = _np()
    if rms is None or not len(rms):
        return t
    i = int(round(t * FPS))
    a, b = max(0, int(i - reach * FPS)), min(len(rms), int(i + reach * FPS) + 1)
    if b <= a:
        return t
    seg = rms[a:b]
    ref = float(np.percentile(rms, 75)) or 1e-6
    quiet = np.flatnonzero(seg < max(0.004, 0.06 * ref))
    if not len(quiet):
        return t
    j = int(quiet[np.argmin(np.abs(quiet + a - i))]) + a
    return (j + 0.5) / FPS


# ── picture: a long near-black run to the end of the file (film credits) ──────
DW, DH = 160, 90


def dark_tail(path, start, length, throttle=False):
    """Seconds (from `start`) where the closing run of near-black frames begins, with how
    long it is and how solid, or None. Looks at key frames only, one a second."""
    np = _np()
    cmd = [FFMPEG, "-nostdin", "-hide_banner", "-loglevel", "error"]
    if throttle:
        cmd += ["-readrate", "15"]
    cmd += ["-skip_frame", "nokey", "-ss", "%.3f" % max(0.0, start), "-t", "%.3f" % length, "-i", path,
            "-map", "0:v:0", "-an", "-sn", "-dn",
            "-vf", f"fps=1:start_time=0,scale={DW}:{DH},format=gray", "-f", "rawvideo", "-"]
    raw = _run_ff(cmd, 1200)
    n = len(raw) // (DW * DH)
    if n < 30:
        return None
    fr = np.frombuffer(raw[:n * DW * DH], dtype=np.uint8).reshape(n, DW * DH)
    darkfrac = (fr < 40).mean(axis=1)
    dark = darkfrac >= 0.86
    # walk back from the end; a few bright seconds (a logo) do not end the run
    i = n - 1
    while i >= 0 and not dark[i] and (n - 1 - i) < 12:
        i -= 1
    if i < 0 or not dark[i]:
        return None
    end = i
    startf = i
    gap = 0
    while i >= 0:
        if dark[i]:
            startf = i; gap = 0
        else:
            gap += 1
            if gap > 6:
                break
        i -= 1
    run = end - startf + 1
    solid = float(dark[startf:end + 1].mean())
    return {"start": float(startf), "len": float(run), "solid": solid,
            "to_end": float(n - 1 - end), "frames": n, "at_window_start": startf <= 1}


# ── a season ──────────────────────────────────────────────────────────────────
def _fp_cache_path(path, key, part):
    h = hashlib.sha1(f"{path}|{key}|{part}|{VERSION}".encode("utf-8", "replace")).hexdigest()[:24]
    return os.path.join(TMP_DIR, h + ".npz")


def _load_fp(path, key, part, start, length, throttle):
    np = _np()
    cp = _fp_cache_path(path, key, part)
    try:
        if os.path.isfile(cp):
            z = np.load(cp)
            return (z["b"], z["v"], z["r"])
    except Exception:
        pass
    fp = fingerprint(decode_pcm(path, start, length, throttle))
    if fp is not None:
        try:
            os.makedirs(TMP_DIR, exist_ok=True)
            np.savez(cp, b=fp[0], v=fp[1], r=fp[2])
        except Exception:
            pass
    return fp


def _pairs(n):
    if n <= 4:
        return [(i, j) for i in range(n) for j in range(i + 1, n)]
    return [(i, j) for i in range(n) for j in (i + 1, i + 2) if j < n]


def analyse_season(job, say=lambda **k: None):
    """job: {season_key, show, show_rk, season, episodes:[{rk,file,episode,title,plex}],
    throttle, yield}. Writes the files + seasons tables. Raises Yielded to step aside."""
    t_job = time.time()
    eps = [dict(e) for e in job.get("episodes") or []]
    thr = bool(job.get("throttle"))
    sig = _season_sig(eps)
    live = []
    for n, e in enumerate(eps):
        if _yield_now(job):
            raise Yielded()
        t0 = time.time()
        e["key"] = _stat_key(e.get("file") or "")
        e["head"] = e["tail"] = None
        e["took"] = 0.0
        if not e["key"]:
            e["err"] = "file not found"
            continue
        e["dur"] = probe_duration(e["file"])
        if e["dur"] < 240:
            e["err"] = "too short"
            continue
        head_len = min(HEAD_S, e["dur"] * 0.6)
        e["tail_at"] = max(e["dur"] - TAIL_S, e["dur"] * 0.5)
        e["head"] = _load_fp(e["file"], e["key"], "head", 0.0, head_len, thr)
        if _yield_now(job):
            raise Yielded()
        e["tail"] = _load_fp(e["file"], e["key"], "tail", e["tail_at"], e["dur"] - e["tail_at"], thr)
        e["took"] = time.time() - t0
        if e["head"] is None and e["tail"] is None:
            e["err"] = "no sound could be read"
            continue
        live.append(e)
        say(stage="read", i=n + 1, n=len(eps))
    t_match = time.time()
    for e in live:
        e["ic"], e["cc"] = [], []
    done = set()

    def pair(i, j):
        if (i, j) in done or (j, i) in done or i == j:
            return
        done.add((i, j))
        a, b = live[i], live[j]
        if a["head"] is not None and b["head"] is not None:
            for (a0, a1, b0, b1, ber) in match_pair(a["head"], b["head"], INTRO_MIN, INTRO_MAX):
                a["ic"].append((a0, a1, ber, j)); b["ic"].append((b0, b1, ber, i))
        if a["tail"] is not None and b["tail"] is not None:
            for (a0, a1, b0, b1, ber) in match_pair(a["tail"], b["tail"], CRED_MIN, CRED_MAX):
                a["cc"].append((a0 + a["tail_at"], a1 + a["tail_at"], ber, j))
                b["cc"].append((b0 + b["tail_at"], b1 + b["tail_at"], ber, i))
    plist = _pairs(len(live))
    for k, (i, j) in enumerate(plist):
        pair(i, j)
        say(stage="compare", i=k + 1, n=len(plist))
    # an episode whose neighbours did not settle it gets up to three more partners, the
    # nearest episodes that did find an intro (its neighbours may simply lack the theme)
    have = [i for i, e in enumerate(live) if consensus(e["ic"])]
    if have:
        for i, e in enumerate(live):
            if consensus(e["ic"]):
                continue
            for j in sorted(have, key=lambda h: abs(h - i))[:3]:
                pair(i, j)
    match_took = time.time() - t_match
    intros = credits = 0
    now = int(time.time())
    db = _db()
    for e in eps:
        row = {"intro_start": None, "intro_end": None, "intro_conf": None,
               "credits_start": None, "credits_conf": None, "method": "", "detail": {}}
        if e in live:
            got = consensus(e["ic"])
            if got:
                s, en, n, ber = got
                rms = e["head"][2] if e["head"] is not None else None
                s2 = 0.0 if s < 1.5 else snap_silence(rms, s)
                e2 = snap_silence(rms, en)
                if INTRO_MIN <= (e2 - s2) <= INTRO_MAX + 5:
                    row.update(intro_start=round(s2, 2), intro_end=round(e2, 2), intro_conf=_conf(n, ber))
                    row["detail"]["intro"] = {"raw": [round(s, 2), round(en, 2)], "pairs": n, "ber": round(ber, 3)}
                    row["method"] = "audio"
                    intros += 1
            cands = [c for c in e["cc"] if (e["dur"] - c[1]) <= CRED_END_SLACK]
            got = consensus(cands)
            if got:
                s, en, n, ber = got
                tail_rms = e["tail"][2] if e["tail"] is not None else None
                s2 = snap_silence(tail_rms, s - e["tail_at"]) + e["tail_at"]
                if s2 > e["dur"] * 0.5 and (e["dur"] - s2) >= CRED_MIN:
                    row.update(credits_start=round(s2 + CRED_LATE, 2), credits_conf=_conf(n, ber))
                    row["detail"]["credits"] = {"raw": [round(s, 2), round(en, 2)], "pairs": n, "ber": round(ber, 3)}
                    row["method"] = (row["method"] + "+" if row["method"] else "") + "audio-credits"
                    credits += 1
        if e.get("err"):
            row["detail"]["error"] = e["err"]
        px = e.get("plex") or {}
        pi, pc = px.get("intro") or {}, px.get("credits") or {}
        key = e.get("key") or (0, 0)
        took = (e.get("took") or 0) + (match_took / max(1, len(live)) if e in live else 0)
        db.execute(
            "INSERT OR REPLACE INTO files (path,size,mtime,rk,kind,season_key,show_rk,show,season,episode,title,dur,"
            "intro_start,intro_end,intro_conf,credits_start,credits_conf,method,detail,"
            "plex_intro_start,plex_intro_end,plex_credits_start,took,analysed_at,ver) "
            "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (e.get("file") or f"missing:{e.get('rk')}", key[0], key[1], str(e.get("rk") or ""), "episode",
             str(job.get("season_key") or ""), str(job.get("show_rk") or ""), job.get("show") or "",
             job.get("season"), e.get("episode"), e.get("title") or "", e.get("dur") or 0,
             row["intro_start"], row["intro_end"], row["intro_conf"], row["credits_start"], row["credits_conf"],
             row["method"], json.dumps(row["detail"]), pi.get("start"), pi.get("end"), pc.get("start"),
             round(took, 2), now, VERSION))
    status = "failed" if not live else ("done" if (intros or credits) else "none")
    err = "" if live else "; ".join(sorted({e.get("err") or "" for e in eps}))[:200]
    db.execute("INSERT OR REPLACE INTO seasons (season_key,show_rk,show,season,episodes,intros,credits,status,error,"
               "sig,took,analysed_at,ver) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
               (str(job.get("season_key") or ""), str(job.get("show_rk") or ""), job.get("show") or "",
                job.get("season"), len(eps), intros, credits, status, err, sig,
                round(time.time() - t_job, 1), now, VERSION))
    db.commit()
    for e in eps:                                   # the fingerprints are no longer needed
        if e.get("key") and not KEEP_FP:
            for part in ("head", "tail"):
                try:
                    os.remove(_fp_cache_path(e["file"], e["key"], part))
                except Exception:
                    pass
    return {"status": status, "episodes": len(eps), "intros": intros, "credits": credits,
            "took": round(time.time() - t_job, 1)}


def analyse_film(job, say=lambda **k: None):
    """Credits only, from the picture, and only when it is clear-cut."""
    t0 = time.time()
    if _yield_now(job):
        raise Yielded()
    path = job.get("file") or ""
    key = _stat_key(path)
    dur = probe_duration(path) if key else 0.0
    row = {"credits_start": None, "credits_conf": None, "method": "", "detail": {}}
    status = "failed"
    if key and dur >= 1200:
        at = max(dur - FILM_TAIL_S, dur * 0.75)
        dt = dark_tail(path, at, dur - at, bool(job.get("throttle")))
        status = "none"
        if dt:
            row["detail"]["dark"] = dt
            start = at + dt["start"]
            if (dt["len"] >= 60 and dt["solid"] >= 0.9 and dt["to_end"] <= 12
                    and not dt["at_window_start"] and start >= dur * 0.75):
                row.update(credits_start=round(start + 1.0, 2), credits_conf=0.6, method="dark-tail")
                status = "done"
    elif key:
        row["detail"]["error"] = "too short"
    else:
        row["detail"]["error"] = "file not found"
    px = job.get("plex") or {}
    pi, pc = px.get("intro") or {}, px.get("credits") or {}
    db = _db()
    db.execute(
        "INSERT OR REPLACE INTO files (path,size,mtime,rk,kind,season_key,show_rk,show,season,episode,title,dur,"
        "intro_start,intro_end,intro_conf,credits_start,credits_conf,method,detail,"
        "plex_intro_start,plex_intro_end,plex_credits_start,took,analysed_at,ver) "
        "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (path or f"missing:{job.get('rk')}", (key or (0, 0))[0], (key or (0, 0))[1], str(job.get("rk") or ""),
         "movie", "", "", "", None, None, job.get("title") or "", dur, None, None, None,
         row["credits_start"], row["credits_conf"], row["method"], json.dumps(row["detail"]),
         pi.get("start"), pi.get("end"), pc.get("start"), round(time.time() - t0, 2), int(time.time()), VERSION))
    db.commit()
    return {"status": status, "credits": 1 if row["credits_start"] else 0, "took": round(time.time() - t0, 1)}


def _worker_main():
    """One job on stdin (JSON), progress lines on stdout, exit 0 done / 3 stepped aside."""
    try:
        if os.name == "nt":
            import ctypes
            ctypes.windll.kernel32.SetPriorityClass(ctypes.windll.kernel32.GetCurrentProcess(), BELOW_NORMAL)
    except Exception:
        pass
    job = json.loads(sys.stdin.buffer.read().decode("utf-8") or "{}")

    def say(**k):
        sys.stdout.write(json.dumps(k) + "\n"); sys.stdout.flush()
    try:
        res = analyse_film(job, say) if job.get("kind") == "movie" else analyse_season(job, say)
        say(result=res)
        return 0
    except Yielded:
        say(yielded=True)
        return 3
    except Exception as ex:
        say(error=str(ex)[:300])
        return 1


# ══ server half: what to serve, the queue, the sweep, the routes ══════════════
_D = {}                        # helpers handed in by app.py (see configure)
_LOCK = threading.RLock()
_Q = []                        # waiting jobs; "watch" and "manual" go ahead of "sweep"
_ST = {"job": None, "last": None, "started": False,
       "sweep": {"state": "off", "seasons_total": 0, "seasons_seen": 0, "films_total": 0, "films_seen": 0,
                 "done": 0, "found": 0, "none": 0, "failed": 0, "yielded": 0, "note": ""}}
_seen_play = {}
_cov = {"t": 0.0, "v": None}
_tot = {"t": 0.0, "v": None}


def _cfg(key, default=None):
    try:
        v = config.get(key, default) if config else default
        return default if v is None else v
    except Exception:
        return default


def _min_conf():
    try:
        return float(_cfg("markers_min_conf", HIGH_CONF))
    except Exception:
        return HIGH_CONF


def configure(plex=None, plex_markers=None, watching=None, transcodes=None, native=None, totals=None):
    """plex(path, **params) -> XML element; plex_markers(rk) -> Plex's own markers dict;
    watching() -> True while someone is streaming; transcodes -> app.py's live dict of
    transcoder processes. Starts the queue runner, and the sweep if it was left on."""
    _D.update(plex=plex, plex_markers=plex_markers, watching=watching, transcodes=transcodes, native=native, totals=totals)
    with _LOCK:
        if _ST["started"]:
            return
        _ST["started"] = True
    try:                                            # fingerprints left by a run that never finished
        for f in os.listdir(TMP_DIR):
            fp = os.path.join(TMP_DIR, f)
            if time.time() - os.path.getmtime(fp) > 2 * 86400:
                os.remove(fp)
    except Exception:
        pass
    threading.Thread(target=_runner, daemon=True, name="markers-runner").start()
    threading.Thread(target=_sweeper, daemon=True, name="markers-sweep").start()


def busy():
    """Someone is watching, or a stream is being transcoded right now."""
    try:
        if _D.get("watching") and _D["watching"]():
            return True
    except Exception:
        pass
    try:
        for v in list((_D.get("transcodes") or {}).values()):
            pr = v.get("proc") if isinstance(v, dict) else None
            if pr is not None and pr.poll() is None:
                return True
    except Exception:
        pass
    return False


# ── serving ───────────────────────────────────────────────────────────────────
def _own_row(path):
    r = _db().execute("SELECT * FROM files WHERE path=?", (path,)).fetchone()
    if not r or r["ver"] != VERSION:
        return None
    return r


def _manual_row(path):
    r = _db().execute("SELECT * FROM manual WHERE path=?", (path,)).fetchone()
    if not r:
        return {}
    out = {}
    for k in ("intro", "credits"):
        try:
            out[k] = json.loads(r[k]) if r[k] else None
        except Exception:
            out[k] = None
    return out


def resolve(own, manual, plex_mk, dur=0.0, fresh=True):
    """One title's markers after precedence: the owner's correction, then (by
    markers_prefer) Marquee's own when it is confident, then Plex's.
    own: a files row or None; manual: {"intro":..,"credits":..}; plex_mk: Plex's dict."""
    prefer = str(_cfg("markers_prefer", "own")).lower()
    thr = _min_conf()
    plex_mk = plex_mk or {}
    dur = dur or (own["dur"] if own else 0) or 0
    out = {}
    # intro
    oi = None
    if own and fresh and own["intro_start"] is not None and (own["intro_conf"] or 0) >= thr:
        oi = {"start": own["intro_start"], "end": own["intro_end"], "src": "own", "conf": own["intro_conf"]}
    pi = dict(plex_mk["intro"], src="plex") if plex_mk.get("intro") else None
    mi = (manual or {}).get("intro")
    if mi:
        if not mi.get("hide") and mi.get("end", 0) > mi.get("start", 0):
            out["intro"] = {"start": mi["start"], "end": mi["end"], "src": "manual"}
    else:
        pick = (pi or oi) if prefer == "plex" else (oi or pi)
        if pick:
            out["intro"] = pick
    # credits
    oc = None
    if own and fresh and own["credits_start"] is not None and (own["credits_conf"] or 0) >= thr and dur:
        oc = {"start": own["credits_start"], "end": round(dur, 2), "final": True, "src": "own",
              "conf": own["credits_conf"]}
    pc = dict(plex_mk["credits"], src="plex") if plex_mk.get("credits") else None
    mc = (manual or {}).get("credits")
    if mc:
        end = dur or (pc or {}).get("end") or 0
        if not mc.get("hide") and end > mc.get("start", 0) + 1:
            out["credits"] = {"start": mc["start"], "end": round(end, 2), "final": True, "src": "manual"}
    else:
        pick = (pc or oc) if prefer == "plex" else (oc or pc)
        if pick:
            out["credits"] = pick
    return out


def serve(rk, path, plex_mk=None, dur=0.0):
    """What the player gets as `markers` (same shape Plex's had, plus `src`). Never
    raises; on any trouble Plex's markers pass through untouched. Also the hook that gets
    a season analysed when someone starts watching it."""
    try:
        if not path:
            return plex_mk or {}
        own = _own_row(path)
        fresh = bool(own) and _stat_key(path) == (own["size"], own["mtime"])
        out = resolve(own, _manual_row(path), plex_mk, dur, fresh)
        if not fresh:
            note_play(rk)
        return out
    except Exception:
        return plex_mk or {}


def note_play(rk):
    """Someone opened this title to play it: queue its season (or the film), once."""
    rk = str(rk or "")
    if rk.startswith("fs-"):
        if not _D.get("native"):
            return
    elif not rk.isdigit() or not _D.get("plex"):
        return
    now = time.time()
    with _LOCK:
        if now - _seen_play.get(rk, 0) < 1800:
            return
        _seen_play[rk] = now
        if len(_seen_play) > 2000:
            for k in [k for k, t in _seen_play.items() if now - t > 3600]:
                _seen_play.pop(k, None)
    threading.Thread(target=lambda: _safe(plan, rk, "watch"), daemon=True).start()


def _safe(fn, *a, **k):
    try:
        return fn(*a, **k)
    except Exception as ex:
        print("[markers]", fn.__name__, "failed:", str(ex)[:160], flush=True)
        return None


# ── planning jobs from Plex ───────────────────────────────────────────────────
def _plex_mk(rk):
    try:
        return (_D["plex_markers"](rk) or {}) if _D.get("plex_markers") else {}
    except Exception:
        return {}


def _season_job(sk, why):
    if str(sk).startswith("fs-s:"):                 # a season Marquee indexed itself (no Plex)
        job = (_D["native"](str(sk)) or {}).get("season") if _D.get("native") else None
        job = dict(job or {"show": "", "show_rk": "", "season": None, "episodes": []})
        job.update(kind="season", why=why, season_key=str(sk))
        return job
    eps, show, show_rk, season = [], "", "", None
    for e in _D["plex"](f"/library/metadata/{sk}/children"):
        if e.tag != "Video":
            continue
        part = e.find(".//Part")
        if part is None or not part.get("file"):
            continue
        show = e.get("grandparentTitle") or show
        show_rk = e.get("grandparentRatingKey") or show_rk
        season = int(e.get("parentIndex")) if (e.get("parentIndex") or "").isdigit() else season
        eps.append({"rk": e.get("ratingKey"), "file": part.get("file"),
                    "episode": int(e.get("index")) if (e.get("index") or "").isdigit() else 0,
                    "title": e.get("title") or ""})
    eps.sort(key=lambda x: x["episode"])
    return {"kind": "season", "why": why, "season_key": str(sk), "show": show, "show_rk": str(show_rk),
            "season": season, "episodes": eps}


def _season_settled(sk, sig=None):
    r = _db().execute("SELECT * FROM seasons WHERE season_key=?", (str(sk),)).fetchone()
    if not r or r["ver"] != VERSION:
        return False
    if sig is not None and r["sig"] != sig:
        return False                                # episodes were added or replaced
    if r["status"] == "failed":
        return time.time() - (r["analysed_at"] or 0) < 7 * 86400     # try a failure again after a week
    return True


def plan(rk, why="manual", force=False):
    """Queue whatever rk is: an episode's season, a season, every season of a show, a film."""
    rk = str(rk)
    if rk.startswith("fs-"):                         # Marquee's own index says what this is
        info = (_D["native"](rk) or {}) if _D.get("native") else {}
        if info.get("season_keys"):
            return {"ok": True, "queued": sum(int(_queue_season(k, why, force)) for k in info["season_keys"])}
        if info.get("film"):
            if why == "watch":
                return {"ok": True, "queued": 0}
            return {"ok": True, "queued": int(_queue_film(rk, info["film"]["file"], info["film"].get("title") or "", why, force))}
        return {"ok": False, "error": "not found"}
    if not _D.get("plex"):
        return {"ok": False, "error": "not found"}
    root = _D["plex"](f"/library/metadata/{rk}")
    e = next(iter(root), None)
    if e is None:
        return {"ok": False, "error": "not found"}
    typ = e.get("type")
    if typ == "episode":
        return {"ok": True, "queued": int(_queue_season(e.get("parentRatingKey"), why, force))}
    if typ == "season":
        return {"ok": True, "queued": int(_queue_season(rk, why, force))}
    if typ == "show":
        n = 0
        for s in _D["plex"](f"/library/metadata/{rk}/children"):
            if s.get("type") == "season" and s.get("ratingKey"):
                n += int(_queue_season(s.get("ratingKey"), why, force))
        return {"ok": True, "queued": n}
    if typ == "movie":
        if why == "watch":                          # a film's ending is not read while it is being watched
            return {"ok": True, "queued": 0}
        part = e.find(".//Part")
        if part is None:
            return {"ok": False, "error": "no file"}
        return {"ok": True, "queued": int(_queue_film(rk, part.get("file"), e.get("title") or "", why, force))}
    return {"ok": False, "error": "not a film or a series"}


def _queue_season(sk, why, force=False):
    sk = str(sk or "")
    if not sk:
        return False
    with _LOCK:
        if any(j.get("season_key") == sk for j in _Q) or (_ST["job"] or {}).get("season_key") == sk:
            return False
    job = _season_job(sk, why)
    if len(job["episodes"]) < 1:
        return False
    if not force and _season_settled(sk, _season_sig(job["episodes"])):
        return False
    for ep in job["episodes"]:
        ep["plex"] = _plex_mk(ep["rk"])
    return _push(job, why)


def _queue_film(rk, path, title, why, force=False):
    if not path:
        return False
    with _LOCK:
        if any(j.get("rk") == rk for j in _Q) or (_ST["job"] or {}).get("rk") == rk:
            return False
    if not force:
        r = _own_row(path)
        if r and _stat_key(path) == (r["size"], r["mtime"]):
            return False
    return _push({"kind": "movie", "why": why, "rk": str(rk), "file": path, "title": title,
                  "plex": _plex_mk(rk)}, why)


def _push(job, why):
    # a season someone just started is read a minute after playback begins, not during start-up
    job["not_before"] = time.time() + (60 if why == "watch" else 0)
    with _LOCK:
        if why == "sweep":
            _Q.append(job)
        else:
            i = next((n for n, j in enumerate(_Q) if j.get("why") == "sweep"), len(_Q))
            _Q.insert(i, job)
    return True


# ── the runner: one worker process at a time ──────────────────────────────────
def _touch_yield():
    try:
        os.makedirs(TMP_DIR, exist_ok=True)
        with open(YIELD_FILE, "w") as f:
            f.write(str(int(time.time())))
    except Exception:
        pass


def _runner():
    while True:
        try:
            job = None
            now = time.time()
            with _LOCK:
                for n, j in enumerate(_Q):
                    if j.get("not_before", 0) > now:
                        continue
                    if j.get("why") == "sweep" and busy():
                        continue                    # the sweep waits for a quiet house
                    job = _Q.pop(n)
                    break
            if job is None:
                time.sleep(5)
                continue
            _run_job(job)
        except Exception as ex:
            print("[markers] runner:", str(ex)[:200], flush=True)
            time.sleep(10)


def _job_label(job):
    if job.get("kind") == "movie":
        return job.get("title") or "a film"
    return f"{job.get('show') or 'a series'} · season {job.get('season')}"


def _run_job(job):
    sweep = job.get("why") == "sweep"
    job["yield"] = sweep                             # only the sweep steps aside; a watched season is the point
    job["throttle"] = (not sweep) and busy()         # ...but it reads slowly while the stream is running
    with _LOCK:
        _ST["job"] = {"label": _job_label(job), "why": job.get("why"), "kind": job.get("kind"),
                      "season_key": job.get("season_key"), "rk": job.get("rk"),
                      "stage": "starting", "i": 0, "n": 0, "t": int(time.time())}
    py = sys.executable.replace("pythonw.exe", "python.exe")
    send = {k: v for k, v in job.items() if k != "not_before"}
    res, code = None, 1
    try:
        p = subprocess.Popen([py, os.path.abspath(__file__), "--worker"], stdin=subprocess.PIPE,
                             stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, cwd=_HERE,
                             creationflags=NO_WINDOW | BELOW_NORMAL)
        stop = threading.Event()

        def minder():                                # tell a sweep worker to step aside; end a stuck one
            t0 = time.time()
            while not stop.wait(15):
                if sweep and (busy() or not _sweep_on()):
                    _touch_yield()
                if time.time() - t0 > 3600:
                    try:
                        p.kill()
                    except Exception:
                        pass
        threading.Thread(target=minder, daemon=True).start()
        try:
            p.stdin.write(json.dumps(send).encode("utf-8"))
            p.stdin.close()
            for line in p.stdout:
                try:
                    m = json.loads(line.decode("utf-8", "replace"))
                except Exception:
                    continue
                if "result" in m:
                    res = m["result"]
                elif "error" in m:
                    res = {"status": "failed", "error": m["error"]}
                elif "stage" in m:
                    with _LOCK:
                        if _ST["job"]:
                            _ST["job"].update(stage=m.get("stage"), i=m.get("i", 0), n=m.get("n", 0))
            code = p.wait()
        finally:
            stop.set()
    except Exception as ex:
        res = {"status": "failed", "error": str(ex)[:200]}
    sw = _ST["sweep"]
    if code == 3:                                    # stepped aside for a stream: back of the line
        sw["yielded"] += 1
        with _LOCK:
            if _sweep_on():
                job["not_before"] = time.time() + 180
                _Q.append(job)
            _ST["job"] = None
        return
    status = (res or {}).get("status") or "failed"
    if status == "failed" and job.get("kind") == "season":
        try:                                         # remember it so it is not tried again every hour
            db = _db()
            db.execute("INSERT OR REPLACE INTO seasons (season_key,show_rk,show,season,episodes,intros,credits,"
                       "status,error,sig,took,analysed_at,ver) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                       (job["season_key"], job.get("show_rk") or "", job.get("show") or "", job.get("season"),
                        len(job.get("episodes") or []), 0, 0, "failed", ((res or {}).get("error") or "")[:200],
                        _season_sig(job.get("episodes") or []), 0, int(time.time()), VERSION))
            db.commit()
        except Exception:
            pass
    if sweep:
        sw["done"] += 1
        sw["found" if status == "done" else ("none" if status == "none" else "failed")] += 1
    with _LOCK:
        _ST["last"] = {"label": _job_label(job), "why": job.get("why"), "status": status,
                       "intros": (res or {}).get("intros", 0), "credits": (res or {}).get("credits", 0),
                       "took": (res or {}).get("took"), "t": int(time.time())}
        _ST["job"] = None
        _cov["t"] = 0.0
    time.sleep(20 if busy() else 3)


# ── the sweep: every season, then every film, slowly ──────────────────────────
def _sections(kind):
    out = []
    try:
        for pairs in (_cfg("sections", {}) or {}).values():
            for key, typ in pairs:
                if typ == kind and str(key) not in out:
                    out.append(str(key))
    except Exception:
        pass
    return out


def _sweep_on():
    return bool(_cfg("markers_sweep", False))


def _sweep_wait():
    """Hold until the queue has no sweep job left and the house is quiet. False = switched off."""
    while True:
        if not _sweep_on():
            return False
        with _LOCK:
            mine = (_ST["job"] or {}).get("why") == "sweep"
            waiting = mine or any(j.get("why") == "sweep" for j in _Q)
        quiet = not busy()
        if not waiting and quiet:
            return True
        _ST["sweep"]["state"] = "running" if (mine and quiet) else "waiting"
        time.sleep(10)


def _sweeper():
    time.sleep(120)                                  # let the server finish starting
    sw = _ST["sweep"]
    while True:
        if not _sweep_on() or not (_D.get("plex") or _D.get("native")):
            sw["state"] = "off"
            time.sleep(15)
            continue
        try:
            sw.update(state="running", note="", seasons_seen=0, films_seen=0)
            seasons = []
            own = {}
            if not _D.get("plex"):                   # no Plex: Marquee's own index lists the library
                own = (_D["native"]("fs-all:") or {}).get("all") or {}
                seasons = list(own.get("seasons") or [])
            for sec in (_sections("show") if _D.get("plex") else []):
                for s in _D["plex"](f"/library/sections/{sec}/all", type=3):
                    if s.get("ratingKey"):
                        seasons.append(s.get("ratingKey"))
            sw["seasons_total"] = len(seasons)
            for sk in seasons:
                sw["seasons_seen"] += 1
                if _season_settled(sk):
                    continue
                if not _sweep_wait():
                    break
                sw["state"] = "running"
                _safe(_queue_season, sk, "sweep")
                time.sleep(2)
            films = []
            if _sweep_on() and _cfg("markers_sweep_films", True):
                if not _D.get("plex"):
                    films = [tuple(f) for f in own.get("films") or []]
                for sec in (_sections("movie") if _D.get("plex") else []):
                    for m in _D["plex"](f"/library/sections/{sec}/all", type=1):
                        part = m.find(".//Part")
                        if part is not None and part.get("file"):
                            films.append((m.get("ratingKey"), part.get("file"), m.get("title") or ""))
            sw["films_total"] = len(films)
            for rk, path, title in films:
                sw["films_seen"] += 1
                r = _db().execute("SELECT ver FROM files WHERE path=?", (path,)).fetchone()
                if r and r["ver"] == VERSION:
                    continue
                if not _sweep_wait():
                    break
                sw["state"] = "running"
                _safe(_queue_film, rk, path, title, "sweep")
                time.sleep(2)
            if _sweep_on():
                _sweep_wait()
            if _sweep_on():
                sw.update(state="finished", note="Everything has been looked at. New seasons are picked up on the next pass.")
                for _ in range(6 * 360):             # look again in six hours
                    if not _sweep_on():
                        break
                    time.sleep(10)
        except Exception as ex:
            sw.update(state="error", note=str(ex)[:160])
            time.sleep(300)


def sweep_set(on):
    on = bool(on)
    try:
        config.update({"markers_sweep": on})
    except Exception as ex:
        return {"ok": False, "error": str(ex)[:120]}
    if not on:
        with _LOCK:
            _Q[:] = [j for j in _Q if j.get("why") != "sweep"]
        _touch_yield()                               # a sweep season being read right now stops at its next episode
    return {"ok": True, "on": _sweep_on()}


# ── numbers and lists for Studio ──────────────────────────────────────────────
def _library_totals():
    if _tot["v"] is not None and time.time() - _tot["t"] < 3600:
        return _tot["v"]
    eps = films = 0
    try:
        for sec in _sections("show"):
            r = _D["plex"](f"/library/sections/{sec}/all", type=4,
                           **{"X-Plex-Container-Start": 0, "X-Plex-Container-Size": 0})
            eps += int(r.get("totalSize") or r.get("size") or 0)
        for sec in _sections("movie"):
            r = _D["plex"](f"/library/sections/{sec}/all", type=1,
                           **{"X-Plex-Container-Start": 0, "X-Plex-Container-Size": 0})
            films += int(r.get("totalSize") or r.get("size") or 0)
    except Exception:
        eps = films = 0
    try:                                             # Marquee's own index knows of files Plex does not
        own = _D["totals"]() if _D.get("totals") else {}
        eps, films = max(eps, int(own.get("episodes") or 0)), max(films, int(own.get("films") or 0))
    except Exception:
        pass
    if eps or films:
        _tot.update(t=time.time(), v={"episodes": eps, "films": films})
    else:
        return _tot["v"] or {"episodes": 0, "films": 0}
    return _tot["v"]


def coverage():
    if _cov["v"] is not None and time.time() - _cov["t"] < 30:
        return _cov["v"]
    thr = _min_conf()
    db = _db()
    q = db.execute(
        "SELECT kind, COUNT(*) n,"
        " SUM(CASE WHEN intro_conf>=? AND intro_start IS NOT NULL THEN 1 ELSE 0 END) own_i,"
        " SUM(CASE WHEN plex_intro_start IS NOT NULL THEN 1 ELSE 0 END) plex_i,"
        " SUM(CASE WHEN intro_conf>=? AND intro_start IS NOT NULL AND plex_intro_start IS NOT NULL THEN 1 ELSE 0 END) both_i,"
        " SUM(CASE WHEN credits_conf>=? AND credits_start IS NOT NULL THEN 1 ELSE 0 END) own_c,"
        " SUM(CASE WHEN plex_credits_start IS NOT NULL THEN 1 ELSE 0 END) plex_c,"
        " SUM(CASE WHEN credits_conf>=? AND credits_start IS NOT NULL AND plex_credits_start IS NOT NULL THEN 1 ELSE 0 END) both_c"
        " FROM files WHERE ver=? GROUP BY kind", (thr, thr, thr, thr, VERSION)).fetchall()
    by = {r["kind"]: dict(r) for r in q}
    ep = by.get("episode") or {}
    fi = by.get("movie") or {}
    tot = _library_totals()

    def block(n, o, p, both):
        n, o, p, both = n or 0, o or 0, p or 0, both or 0
        return {"analysed": n, "own": o, "plex": p, "both": both, "ownOnly": o - both, "plexOnly": p - both,
                "none": n - o - p + both}
    sn = {r["status"]: r["n"] for r in db.execute("SELECT status, COUNT(*) n FROM seasons WHERE ver=? GROUP BY status",
                                                 (VERSION,))}
    man = db.execute("SELECT COUNT(*) FROM manual WHERE intro IS NOT NULL OR credits IS NOT NULL").fetchone()[0]
    v = {"episodesTotal": tot.get("episodes", 0), "filmsTotal": tot.get("films", 0),
         "intro": block(ep.get("n"), ep.get("own_i"), ep.get("plex_i"), ep.get("both_i")),
         "credits": block(ep.get("n"), ep.get("own_c"), ep.get("plex_c"), ep.get("both_c")),
         "filmCredits": block(fi.get("n"), fi.get("own_c"), fi.get("plex_c"), fi.get("both_c")),
         "seasons": {"found": sn.get("done", 0), "none": sn.get("none", 0), "failed": sn.get("failed", 0)},
         "manual": man}
    _cov.update(t=time.time(), v=v)
    return v


def status():
    with _LOCK:
        job = dict(_ST["job"]) if _ST["job"] else None
        last = dict(_ST["last"]) if _ST["last"] else None
        queued = len(_Q)
        qwatch = sum(1 for j in _Q if j.get("why") != "sweep")
    sw = dict(_ST["sweep"])
    sw["on"] = _sweep_on()
    if not sw["on"]:
        sw["state"] = "off"
    return {"ok": True, "coverage": coverage(), "job": job, "last": last, "queued": queued, "queuedAhead": qwatch,
            "sweep": sw, "busy": busy(), "prefer": str(_cfg("markers_prefer", "own")), "minConf": _min_conf(),
            "plex": bool(_D.get("plex"))}


def _plex_from_row(r):
    mk = {}
    if r["plex_intro_start"] is not None:
        mk["intro"] = {"start": r["plex_intro_start"], "end": r["plex_intro_end"]}
    if r["plex_credits_start"] is not None:
        mk["credits"] = {"start": r["plex_credits_start"], "end": r["dur"], "final": True}
    return mk


def listing(show=""):
    db = _db()
    if not show:
        rows = db.execute(
            "SELECT show_rk, show, COUNT(*) seasons, SUM(episodes) episodes, SUM(intros) intros, SUM(credits) credits,"
            " SUM(CASE WHEN status='failed' THEN 1 ELSE 0 END) failed FROM seasons WHERE ver=?"
            " GROUP BY show_rk ORDER BY show COLLATE NOCASE", (VERSION,)).fetchall()
        return {"ok": True, "shows": [dict(r) for r in rows]}
    seasons = []
    name = ""
    for s in db.execute("SELECT * FROM seasons WHERE (show_rk=? OR show=?) AND ver=? ORDER BY season",
                        (str(show), str(show), VERSION)).fetchall():
        name = s["show"] or name
        eps = []
        for r in db.execute("SELECT * FROM files WHERE season_key=? ORDER BY episode", (s["season_key"],)).fetchall():
            man = _manual_row(r["path"])
            eff = resolve(r, man, _plex_from_row(r), r["dur"], True)
            eps.append({
                "rk": r["rk"], "episode": r["episode"], "title": r["title"], "dur": r["dur"],
                "own": {"intro": None if r["intro_start"] is None else
                        {"start": r["intro_start"], "end": r["intro_end"], "conf": r["intro_conf"]},
                        "credits": None if r["credits_start"] is None else
                        {"start": r["credits_start"], "conf": r["credits_conf"]}},
                "plex": {"intro": None if r["plex_intro_start"] is None else
                         {"start": r["plex_intro_start"], "end": r["plex_intro_end"]},
                         "credits": None if r["plex_credits_start"] is None else {"start": r["plex_credits_start"]}},
                "manual": {"intro": man.get("intro"), "credits": man.get("credits")},
                "served": eff})
        seasons.append({"key": s["season_key"], "season": s["season"], "status": s["status"], "error": s["error"],
                        "episodes": s["episodes"], "intros": s["intros"], "credits": s["credits"],
                        "took": s["took"], "analysedAt": s["analysed_at"], "items": eps})
    return {"ok": True, "show": name, "seasons": seasons}


# ── the owner's corrections ───────────────────────────────────────────────────
def _targets(body):
    """Files a set/clear applies to: one title (rk) or a whole season. -> [files-like dict]"""
    db = _db()
    if body.get("season"):
        return [dict(r) for r in db.execute("SELECT * FROM files WHERE season_key=? ORDER BY episode",
                                            (str(body["season"]),)).fetchall()]
    rk = str(body.get("rk") or body.get("id") or "")
    if not rk:
        return []
    rows = [dict(r) for r in db.execute("SELECT * FROM files WHERE rk=?", (rk,)).fetchall()]
    if rows:
        return rows
    if not _D.get("plex"):                           # not analysed yet, and no Plex: Marquee's own index has the file
        try:
            info = (_D["native"](rk) or {}) if (rk.startswith("fs-") and _D.get("native")) else {}
            if info.get("film"):
                f = info["film"]["file"]
                return [{"path": f, "rk": rk, "season_key": "", "dur": probe_duration(f)}]
            for sk in (info.get("season_keys") or []) if rk.startswith("fs-ep-") else []:
                for ep in ((_D["native"](sk) or {}).get("season") or {}).get("episodes") or []:
                    if str(ep.get("rk")) == rk and ep.get("file"):
                        return [{"path": ep["file"], "rk": rk, "season_key": sk, "dur": probe_duration(ep["file"])}]
        except Exception:
            pass
        return []
    try:                                             # not analysed yet: find its file through Plex
        e = next(iter(_D["plex"](f"/library/metadata/{rk}")), None)
        part = e.find(".//Part") if e is not None else None
        if part is not None and part.get("file"):
            return [{"path": part.get("file"), "rk": rk, "season_key": e.get("parentRatingKey") or "",
                     "dur": (int(e.get("duration") or 0) / 1000.0)}]
    except Exception:
        pass
    return []


_KEEP = object()


def _put_manual(t, intro=_KEEP, credits=_KEEP):
    db = _db()
    cur = db.execute("SELECT intro, credits FROM manual WHERE path=?", (t["path"],)).fetchone()
    i = (cur["intro"] if cur else None) if intro is _KEEP else (json.dumps(intro) if intro else None)
    c = (cur["credits"] if cur else None) if credits is _KEEP else (json.dumps(credits) if credits else None)
    if i is None and c is None:
        db.execute("DELETE FROM manual WHERE path=?", (t["path"],))
    else:
        db.execute("INSERT OR REPLACE INTO manual (path,rk,season_key,intro,credits,set_at) VALUES (?,?,?,?,?,?)",
                   (t["path"], str(t.get("rk") or ""), str(t.get("season_key") or ""), i, c, int(time.time())))


def _num(v):
    try:
        return round(float(v), 2)
    except Exception:
        return None


def manual_set(body):
    """{rk, intro:{start,end}, credits:{start}}  set one title's times, or
    {season, nudge:{start:±s, end:±s}}          move every intro in a season by the same amount."""
    ts = _targets(body)
    if not ts:
        return {"ok": False, "error": "Nothing to change: that title was not found."}
    n = 0
    nudge = body.get("nudge")
    for t in ts:
        dur = t.get("dur") or 0
        if nudge:
            own = _own_row(t["path"])
            if not own:
                continue
            cur = resolve(own, _manual_row(t["path"]), _plex_from_row(own), dur, True).get("intro")
            if not cur:
                continue
            s = max(0.0, cur["start"] + (_num(nudge.get("start")) or 0))
            e = cur["end"] + (_num(nudge.get("end")) or 0)
            if e - s < 3 or (dur and e > dur):
                continue
            _put_manual(t, intro={"start": round(s, 2), "end": round(e, 2)})
            n += 1
            continue
        kw = {}
        if "intro" in body:
            i = body.get("intro") or {}
            s, e = _num(i.get("start")), _num(i.get("end"))
            if s is None or e is None or s < 0 or e - s < 3 or e - s > 900 or (dur and e > dur):
                return {"ok": False, "error": "An intro needs a start and a later end, inside the episode."}
            kw["intro"] = {"start": s, "end": e}
        if "credits" in body:
            s = _num((body.get("credits") or {}).get("start"))
            if s is None or s <= 0 or (dur and s >= dur - 1):
                return {"ok": False, "error": "Credits need a start time before the end of the file."}
            kw["credits"] = {"start": s}
        if kw:
            _put_manual(t, **kw)
            n += 1
    _db().commit()
    _cov["t"] = 0.0
    return {"ok": True, "changed": n}


def manual_clear(body):
    """{rk | season, what: "intro"|"credits"|"all", mode: "hide"|"auto"}
    hide = show no button there at all (not Marquee's, not Plex's);
    auto = forget the correction and go back to what was detected."""
    ts = _targets(body)
    if not ts:
        return {"ok": False, "error": "Nothing to change: that title was not found."}
    what = str(body.get("what") or "intro")
    val = {"hide": True} if str(body.get("mode") or "hide") == "hide" else None
    for t in ts:
        kw = {}
        if what in ("intro", "all"):
            kw["intro"] = val
        if what in ("credits", "all"):
            kw["credits"] = val
        _put_manual(t, **kw)
    _db().commit()
    _cov["t"] = 0.0
    return {"ok": True, "changed": len(ts)}


def handle(path, data):
    """Studio routes. GET data is the query as a flat dict, POST data is the JSON body.
    -> (http status, payload)"""
    try:
        if path == "/api/studio/markers/status":
            return 200, status()
        if path == "/api/studio/markers/list":
            return 200, listing(str(data.get("show") or ""))
        if path == "/api/studio/markers/analyse":
            rk = str(data.get("rk") or data.get("season") or data.get("show") or "")
            if rk.startswith("fs-"):                 # a title Marquee indexed itself
                if not _D.get("native"):
                    return 200, {"ok": False, "error": "That title is not in the library."}
            elif not rk.isdigit():
                return 200, {"ok": False, "error": "Say which title: rk, season or show."}
            elif not _D.get("plex"):
                return 200, {"ok": False, "error": "This needs the Plex library to find the episodes."}
            return 200, plan(rk, "manual", force=bool(data.get("force", True)))
        if path == "/api/studio/markers/sweep":
            return 200, sweep_set(data.get("on"))
        if path == "/api/studio/markers/set":
            return 200, manual_set(data)
        if path == "/api/studio/markers/clear":
            return 200, manual_clear(data)
        if path == "/api/studio/markers/prefer":
            v = str(data.get("prefer") or "")
            if v not in ("own", "plex"):
                return 200, {"ok": False, "error": "prefer is own or plex"}
            config.update({"markers_prefer": v})
            return 200, {"ok": True, "prefer": str(_cfg("markers_prefer", "own"))}
    except Exception as ex:
        return 200, {"ok": False, "error": str(ex)[:200]}
    return 404, {"error": "unknown markers route"}


if __name__ == "__main__" and "--worker" in sys.argv:
    sys.exit(_worker_main())
