"""Where the subject sits in a wide backdrop, so a tall phone crop can frame it.

A 16:9 backdrop shown in a portrait box only has room for about a third of its
width. Cropping the middle cuts off any subject placed to one side (most key art
puts the character right or left to leave room for a title). focus_x() returns the
CSS object-position X (0-100) that keeps the busiest, most distinct part in view.
"""
import hashlib
import json
import os
import threading

_PATH = os.path.join(os.environ.get("MEGAPLEX_DATA") or os.path.dirname(os.path.abspath(__file__)), "art_focus.json")
_LOCK = threading.Lock()
_CACHE = None
VISIBLE = 0.34          # share of the backdrop's width a phone hero can show


def _load():
    global _CACHE
    if _CACHE is None:
        try:
            with open(_PATH, encoding="utf-8") as f:
                _CACHE = json.load(f)
        except Exception:
            _CACHE = {}
    return _CACHE


def _save():
    tmp = _PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(_CACHE, f)
    os.replace(tmp, _PATH)


def _note(e):
    try:
        with open(_PATH + ".err", "w", encoding="utf-8") as f:
            f.write(repr(e))
    except Exception:
        pass


_DET = None
_DET_LOCK = threading.Lock()


def _faces(img):
    """[(centre x, area)] for the faces in a BGR image, or [] (also when the face
    model is not installed)."""
    global _DET
    try:
        import cv2
        model = os.path.join(os.path.dirname(os.path.abspath(__file__)), "models", "face_yunet.onnx")
        if not os.path.exists(model):
            return []
        h, w = img.shape[:2]
        with _DET_LOCK:
            if _DET is None:
                _DET = cv2.FaceDetectorYN.create(model, "", (w, h), 0.7, 0.3, 50)
            _DET.setInputSize((w, h))
            _, found = _DET.detect(img)
        out = []
        for f in (found if found is not None else []):
            x, y, fw, fh = [float(v) for v in f[:4]]
            if fw * fh >= (w * h) * 0.0025:          # ignore tiny background faces
                out.append((x + fw / 2.0, fw * fh))
        return out
    except Exception as e:
        _note(e)
        return []


def focus_x(data, visible=VISIBLE):
    """object-position X percent (0-100) for a portrait crop of this image, or None."""
    try:
        import cv2
        import numpy as np
    except Exception as e:
        _note(e)
        return None
    try:
        img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
        if img is None:
            return None
        h, w = img.shape[:2]
        if w < h * 1.2:                       # already tall or square: centre is right
            return 50
        sw = 480
        img = cv2.resize(img, (sw, max(1, int(h * sw / w))), interpolation=cv2.INTER_AREA)
        h, w = img.shape[:2]
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY).astype(np.float32)
        # 1) what stands out from the picture's overall pattern (spectral residual)
        small = cv2.resize(gray, (128, 72), interpolation=cv2.INTER_AREA)
        F = np.fft.fft2(small)
        la = np.log(np.abs(F) + 1e-6)
        sal = np.abs(np.fft.ifft2(np.exp((la - cv2.blur(la, (3, 3))) + 1j * np.angle(F)))) ** 2
        sal = cv2.resize(cv2.GaussianBlur(sal.astype(np.float32), (0, 0), 4), (w, h))
        # 2) where the fine detail is (faces, costumes, machinery beat sky and haze)
        gx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)
        gy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)
        detail = cv2.GaussianBlur(np.sqrt(gx * gx + gy * gy), (0, 0), 6)
        energy = sal / (sal.mean() + 1e-6) + 0.6 * detail / (detail.mean() + 1e-6)
        # the bottom of a phone hero is under the title and a dark fade: count it less
        rows = np.ones(h, np.float32)
        rows[int(h * 0.72):] = 0.35
        energy *= rows[:, None]
        faces = _faces(img)
        if faces:
            # frame the faces: the window holding the most face, centred on them
            win = w * visible
            best, best_c = -1.0, w / 2.0
            for (cx0, _a0) in faces:
                for lo in (cx0 - win / 2.0, cx0 - win * 0.3, cx0 - win * 0.7):
                    lo = min(max(lo, 0), w - win)
                    inside = [(cx, a) for (cx, a) in faces if lo + win * 0.12 <= cx <= lo + win * 0.88]
                    wt = sum(a for _, a in inside)
                    if wt > best and inside:
                        best = wt
                        best_c = sum(cx * a for cx, a in inside) / wt
            left = min(max(best_c - win / 2.0, 0), w - win)
            return int(round(100.0 * left / (w - win)))
        cols = energy.sum(axis=0)
        win = max(8, int(w * visible))
        sums = np.convolve(cols, np.ones(win, np.float32), mode="valid")
        centre_i = (w - win) // 2
        best_i = int(sums.argmax())
        # stay centred unless somewhere else is clearly better
        if sums[best_i] < sums[centre_i] * 1.12:
            return 50
        # centre the window on the weight inside it, so the subject is not at its edge
        seg = cols[best_i:best_i + win]
        cx = best_i + float((seg * np.arange(win)).sum() / (seg.sum() + 1e-6))
        left = min(max(cx - win / 2.0, 0), w - win)
        return int(round(100.0 * left / (w - win)))
    except Exception as e:
        _note(e)
        return None


def get(key, data_fn):
    """Cached focus for `key` (a title id). data_fn() -> image bytes or None; it is
    only called when the picture has not been measured yet or has changed."""
    with _LOCK:
        hit = _load().get(str(key))
    data = None
    try:
        data = data_fn()
    except Exception:
        data = None
    if not data:
        return hit["x"] if hit else None
    sig = hashlib.md5(data[:65536]).hexdigest()[:12] + str(len(data))
    if hit and hit.get("sig") == sig:
        return hit["x"]
    x = focus_x(data)
    if x is None:
        return hit["x"] if hit else None
    with _LOCK:
        _load()[str(key)] = {"x": x, "sig": sig}
        try:
            _save()
        except Exception:
            pass
    return x


def peek(key):
    """The focus already measured for `key`, or None. Never measures."""
    with _LOCK:
        hit = _load().get(str(key))
    return hit["x"] if hit else None


def put(key, data):
    """Measure these image bytes and remember the answer under `key`. A picture that cannot
    be measured is remembered as centred, so it is not fetched again and again."""
    x = focus_x(data)
    with _LOCK:
        _load()[str(key)] = {"x": 50 if x is None else x, "sig": "u" if x is not None else "none"}
        try:
            _save()
        except Exception:
            pass
    return x
