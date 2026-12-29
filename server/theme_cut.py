"""Finds the best part of a piece of music, and the exact moment to come in.

Three things say where the best part is:
  * what listeners go back to: YouTube's "most replayed" curve, when the video has one
  * the hook: the stretch the piece itself repeats (its harmony compared with itself)
  * strength: how full the sound is there, and whether it arrives (a lift out of something quieter)
The start is then moved onto the strongest attack close by, so the music begins on a beat and at
full voice, never halfway through a note or in a quiet lead-in.
"""
import json
import os
import subprocess
import sys

SR = 22050
HOP = 512                     # fine steps: 23 ms
STEP = 0.5                    # coarse steps, seconds
LOOK = 24                     # how much music a place is judged on
LISTEN = 600                  # nothing past ten minutes is considered


def _nowin():
    return getattr(subprocess, "CREATE_NO_WINDOW", 0)


def _rank(np, x):
    """0..1 by place in the order, so that measures of different kinds can be added."""
    if len(x) < 2 or float(np.ptp(x)) < 1e-9:
        return np.full(len(x), 0.5)
    return np.argsort(np.argsort(x, kind="stable"), kind="stable") / (len(x) - 1.0)


def _smooth(np, x, n):
    return np.convolve(np.pad(x, (n // 2, n - 1 - n // 2), mode="edge"), np.ones(n) / n, mode="valid")


def listen(ffmpeg, src):
    """What the picker needs to know about a file: loudness and attacks in fine steps, harmony in coarse ones."""
    import numpy as np
    r = subprocess.run([ffmpeg, "-v", "error", "-t", str(LISTEN), "-i", src, "-vn", "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"],
                       capture_output=True, timeout=120, creationflags=_nowin())
    y = np.frombuffer(r.stdout, dtype=np.float32)
    if len(y) < SR * 5:
        raise RuntimeError("too short to listen to")
    n = 2048
    y = np.pad(y, (0, n))
    frames = 1 + (len(y) - n) // HOP
    win = np.hanning(n).astype(np.float32)
    fr = np.fft.rfftfreq(n, 1 / SR)
    ear = np.where(fr < 120, 0.45, 1.0) * (fr > 40)               # the ear hears less of the deep bass
    pc = np.full(len(fr), -1)
    ok = (fr > 110) & (fr < 4200)
    pc[ok] = np.round(12 * np.log2(fr[ok] / 440.0)).astype(int) % 12
    fold = np.stack([(pc == i) for i in range(12)], 1).astype(np.float32)
    loud, flux, chroma, prev = np.empty(frames), np.zeros(frames), np.empty((frames, 12), np.float32), None
    for a in range(0, frames, 2000):                              # in pieces: a long track stays small in memory
        idx = np.arange(a, min(a + 2000, frames))
        m = np.abs(np.fft.rfft(np.stack([y[i * HOP:i * HOP + n] for i in idx]) * win, axis=1))
        loud[idx] = 10 * np.log10((np.square(m * ear)).sum(1) / n + 1e-7)
        chroma[idx] = np.square(m) @ fold
        lg = np.log1p(12 * m)
        d = np.diff(np.vstack([prev if prev is not None else lg[:1], lg]), axis=0)
        flux[idx] = np.maximum(d, 0).mean(1)
        prev = lg[-1:]
    return {"np": np, "loud": loud, "flux": flux, "chroma": chroma, "dur": frames * HOP / SR}


def _repeat(np, chroma):
    """For every coarse step: how well the next LOOK seconds come back somewhere else in the piece."""
    k = max(1, int(round(STEP * SR / HOP)))
    n = len(chroma) // k
    c = np.log1p(chroma[:n * k].reshape(n, k, 12).mean(1) * 5)
    c = c - c.mean(0)
    c = np.hstack([c[: n - 3], c[1: n - 2], c[2: n - 1], c[3: n]]) if n > 8 else c       # four steps at a time: a phrase, not a chord
    c /= np.linalg.norm(c, axis=1, keepdims=True) + 1e-9
    s, m = c @ c.T, len(c)
    w = min(int(LOOK / STEP), max(4, m // 3))
    best = np.zeros(m)
    for lag in range(max(int(10 / STEP), w // 2), m - w):
        d = np.concatenate([[0.0], np.cumsum(np.diagonal(s, lag))])
        run = (d[w:] - d[:-w]) / w                                # the match, averaged over the window
        best[: len(run)] = np.maximum(best[: len(run)], run)
        best[lag: lag + len(run)] = np.maximum(best[lag: lag + len(run)], run)
    return best


def pick(f, heat=None, length=75, whole=False):
    """(start, end, why) in seconds. `heat` = YouTube's curve; `whole` = the file is already a finished theme."""
    np, loud, flux, dur = f["np"], f["loud"], f["flux"], f["dur"]
    fps = SR / HOP
    level = _smooth(np, loud, int(fps * 0.8))
    full = float(np.percentile(level, 80))
    awake = np.nonzero(level > full - 32)[0]
    first, last = (awake[0] / fps, awake[-1] / fps) if len(awake) else (0.0, dur)

    if whole or last - first < 45:
        # a finished theme is best from its beginning: only a slow lead-in goes
        up = np.nonzero(level[int(first * fps):] > full - 9)[0]
        near = first + (up[0] / fps if len(up) else 0)
        near = min(near, first + 0.35 * (last - first))
        start = _attack(np, loud, level, flux, fps, near, 1.0, 1.5, first, last)
        return start, min(last + 0.4, start + max(length, 90)), {"kind": "whole"}

    step = int(round(STEP * fps))
    t = np.arange(0, len(level) - 1, step) / fps
    room = last - t
    lv = level[::step][: len(t)]
    w = int(LOOK / STEP)
    padded = np.concatenate([lv, np.full(w, lv.min())])
    ahead = np.array([padded[i:i + w].mean() for i in range(len(t))])
    head = np.array([padded[i:i + 8].mean() for i in range(len(t))])            # the first four seconds
    back = np.array([lv[max(0, i - 8):i].mean() if i else lv[0] for i in range(len(t))])
    rep = _repeat(np, f["chroma"])
    rep = np.concatenate([rep, np.zeros(max(0, len(t) - len(rep)))])[: len(t)]

    parts = {"full": (0.26, _rank(np, ahead)), "hook": (0.24, 0.5 * _rank(np, rep) + 0.5 * np.clip(rep, 0, 1)),
             "arrives": (0.12, _rank(np, np.clip(head - back, -3, 9)))}
    if heat and len(heat) > 10:
        x = np.array([(h["start_time"] + h["end_time"]) / 2 for h in heat])
        v = np.array([h["value"] for h in heat], dtype=float)
        v[:3] = np.minimum(v[:3], np.median(v[3:12]))                          # everybody passes the first seconds
        # a lone spike is a joke or a link somebody posted; a place people love is wider than that
        pv = np.pad(v, 2, mode="edge")
        v = np.array([np.median(pv[i:i + 5]) for i in range(len(v))])
        h = np.interp(t, x, v)
        hp = np.concatenate([h, np.zeros(w)])
        near = np.array([hp[i:i + 20].mean() for i in range(len(t))])           # the first ten seconds count most
        far = np.array([hp[i:i + w].mean() for i in range(len(t))])
        hot = 0.7 * near + 0.3 * far
        flat = float(np.ptp(v[3:-3])) < 0.12                                    # hardly anyone skipped about: it says little
        parts["replayed"] = (0.15 if flat else 0.42, 0.5 * _rank(np, hot) + 0.5 * (hot - hot.min()) / (np.ptp(hot) + 1e-9))
    total = sum(a for a, _ in parts.values())
    score = sum(a * v for a, v in parts.values()) / total
    # a piece that opens with its theme at full voice, and comes back to it, is best from there
    score += 0.12 * (t < first + 12) * (head > full - 5) * np.clip((rep - 0.4) / 0.4, 0, 1)
    score -= 0.5 * (head < full - 9)                                            # never begin in something quiet
    need = min(length, 0.45 * (last - first))
    score -= np.clip((need - room) / need, 0, 1) * 0.8                          # and never run out of music
    score[(t < first - 0.6) | (room < min(25, 0.3 * (last - first)))] = -9
    i = int(np.argmax(score))
    start = _attack(np, loud, level, flux, fps, float(t[i]), 2.5, 2.5, first, last)
    why = {"kind": "best", "at": round(float(t[i]), 1), "score": round(float(score[i]), 2),
           **{k: round(float(v[i]), 2) for k, (_, v) in parts.items()}}
    return start, _ending(np, level, fps, start, min(last + 0.4, start + length)), why


def pick_at(f, at, length=75):
    """(start, end, why) for a start somebody chose by hand: exactly there, with the usual gentle ending."""
    np, loud, dur = f["np"], f["loud"], f["dur"]
    fps = SR / HOP
    level = _smooth(np, loud, int(fps * 0.8))
    awake = np.nonzero(level > float(np.percentile(level, 80)) - 32)[0]
    last = awake[-1] / fps if len(awake) else dur
    start = max(0.0, min(float(at), last - 8))
    return start, _ending(np, level, fps, start, min(last + 0.4, start + length)), {"kind": "chosen", "dur": round(float(dur), 1)}


def _attack(np, loud, level, flux, fps, near, before, after, first, last):
    """The strongest attack around `near`: the start goes a hair in front of it."""
    a, b = int(max(first, near - before) * fps), int(min(last - 5, near + after) * fps)
    if b - a < 4:
        return max(0.0, near)
    full = float(np.percentile(level, 80))
    voice = _smooth(np, loud, 3)
    if near < first + 4 and before > 1:                           # an opening: from its very first note
        up = np.nonzero(voice[max(0, int((first - 0.8) * fps)):b] > full - 8)[0]
        if len(up):
            return max(0.0, (max(0, int((first - 0.8) * fps)) + int(up[0])) / fps - 0.02)
    # what is heard in the first half second must already be at full voice
    h = int(fps * 0.5)
    soft = np.array([max(0.0, full - float(loud[i + 2:i + 2 + h].mean())) for i in range(a, b)])
    k = int(fps * 1.2)
    lift = np.array([level[min(i + k, len(level) - 1)] - level[max(i - k, 0)] for i in range(a, b)])
    fl = flux[a:b] / (np.percentile(flux, 95) + 1e-9)
    peak = np.array([flux[i] >= flux[max(0, i - 3):i + 4].max() for i in range(a, b)])
    dist = np.abs(np.arange(a, b) / fps - near) / max(before, after)
    s = fl + 0.08 * np.clip(lift, 0, 12) - 0.16 * soft - 0.35 * dist - 5 * ~peak
    # a frame sees 93 ms ahead, so the attack lands near the end of the frame that first feels it
    return max(0.0, (a + int(np.argmax(s))) / fps + 0.02)


def _ending(np, level, fps, start, end):
    """Leave at the quietest breath in the last stretch rather than in full flight."""
    a, b = int((end - 9) * fps), int(end * fps)
    if a / fps < start + 30 or b > len(level):
        return end
    return (a + int(np.argmin(level[a:b]))) / fps + 1.0


def ask(ffmpeg, src, info_json, length, whole, at=None):
    """pick(), in a process of its own at low priority: the sums are heavy, and the server must never
    keep a page waiting for them. `at` = the start was chosen by hand: nothing is looked for."""
    low = getattr(subprocess, "BELOW_NORMAL_PRIORITY_CLASS", 0)
    r = subprocess.run([sys.executable, os.path.abspath(__file__), ffmpeg, src, info_json or "-", str(length), "1" if whole else "0"]
                       + ([f"{float(at):.3f}"] if at is not None else []),
                       capture_output=True, timeout=180, creationflags=_nowin() | low,
                       env={**os.environ, "OPENBLAS_NUM_THREADS": "2", "OMP_NUM_THREADS": "2", "MKL_NUM_THREADS": "2"})
    if r.returncode != 0:
        raise RuntimeError("not understood: " + (r.stderr or b"").decode("utf-8", "replace").strip()[-160:])
    return json.loads(r.stdout)


def heat_of(info_json):
    try:
        with open(info_json, encoding="utf-8") as fh:
            return json.load(fh).get("heatmap") or None
    except (OSError, ValueError):
        return None


if __name__ == "__main__":
    _ff, _src, _info, _len, _whole = sys.argv[1:6]
    if len(sys.argv) > 6:
        _s, _e, _why = pick_at(listen(_ff, _src), float(sys.argv[6]), int(_len))
    else:
        _s, _e, _why = pick(listen(_ff, _src), heat_of(_info), int(_len), _whole == "1")
    print(json.dumps([float(_s), float(_e), _why]))
