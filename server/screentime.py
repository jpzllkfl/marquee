"""Screen time for child profiles: a daily allowance and a bedtime.

Settings live WITH the profile (profiles.json, key "screentime"):
    limit_weekday_min, limit_weekend_min   minutes a day, 0 = no limit (weekend = Sat + Sun)
    bedtime, wake                          "HH:MM" local time, "" = none

What was actually watched lives in a small JSON ledger beside the other state
(config.DATA_DIR/screentime.json): seconds played per profile per local day, plus any extra
time a grown-up handed out. A profile without settings never reaches the ledger at all:
`limited(profile)` is one dict lookup and everything else returns early on it.

The clock is evidence that something is playing: the player's progress heartbeats, its own
`/api/screentime/beat`, and each HLS segment it fetches. Every piece of evidence says "this
title was playing just now"; the time between two pieces no further apart than MAX_GAP is
credited, once, against a per-profile watermark. So duplicate heartbeats, two reports of the
same ten seconds, or two devices on one profile can never count a second twice, and a pause
(or a closed tab) stops the clock because the evidence stops.

Enforcement: a new stream is refused the moment time is up; one already playing is served for
GRACE more seconds (so the player can say goodnight properly) and then refused too.

app.py calls setup() once, gate() on every GET, beat() from the progress route and
handle(path, data, profile, can_studio) for the four routes. PINs are compared here and never
stored, logged or sent back.
"""
import atexit
import datetime
import hmac
import json
import math
import os
import re
import threading
import time

try:
    import config
    _DATA_DIR = config.DATA_DIR
except Exception:                      # a test process without the app's settings
    _DATA_DIR = os.path.dirname(os.path.abspath(__file__))

LEDGER_FILE = os.path.join(_DATA_DIR, "screentime.json")
MAX_GAP = 45            # two pieces of evidence further apart than this are two separate sittings
GRACE = 60              # seconds a stream already playing is still served after time is up
RECENT = 120            # "already playing" = evidence within this many seconds
SAVE_EVERY = 15         # the ledger is written at most this often while playing
KEEP_DAYS = 14
DEFAULT_WAKE = "06:00"  # a bedtime with no wake time ends here
GRANT_MINUTES = (15, 30, 60)
PIN_TRIES = 5           # wrong PINs before the pad locks
PIN_LOCK = 300          # ... for this many seconds
CAST_TTL = 12 * 3600    # as long as a stream token lives

_clock = time.time      # tests replace this
_lock = threading.RLock()
_state = None           # {"p": {pid: {"days": {day: {"used", "extra", "over_at"}}, "bed_off": ts}}, "cast": {rk: [pid, ts]}}
_dirty = False
_last_save = 0.0
_streams = {}           # pid -> {rk: when it was last seen playing}
_paused = {}            # pid -> {rk, ...} the player said it paused
_mark = {}              # pid -> wall time everything before which is already counted
_seen = {}              # (pid, rk) -> last evidence of any kind (playing or paused)
_tries = {}             # who -> [wrong tries, locked until]

_profiles = lambda: []          # set by setup()
_save_profiles = lambda profs: None
_parent_pins = lambda: []
_HHMM = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
_SEG = re.compile(r"/seg\d{5}\.ts$")


def setup(profiles, save_profiles, parent_pins):
    """profiles() -> list of profile dicts; save_profiles(list); parent_pins() -> the PINs a
    grown-up may type on a child's lock screen."""
    global _profiles, _save_profiles, _parent_pins
    _profiles, _save_profiles, _parent_pins = profiles, save_profiles, parent_pins
    with _lock:
        _load()                                      # token streams must be recognised from the first request
    atexit.register(lambda: save(force=False))


# ── settings ────────────────────────────────────────────────────────────────
def settings(prof):
    c = (prof or {}).get("screentime") or {}

    def mins(k):
        try:
            return max(0, min(int(c.get(k) or 0), 1440))
        except (TypeError, ValueError):
            return 0

    def hhmm(k):
        v = str(c.get(k) or "")
        return v if _HHMM.match(v) else ""
    return {"limit_weekday_min": mins("limit_weekday_min"), "limit_weekend_min": mins("limit_weekend_min"),
            "bedtime": hhmm("bedtime"), "wake": hhmm("wake")}


def limited(prof):
    """Does this profile have any screen-time rule? The only cost an unrestricted profile pays."""
    c = prof.get("screentime") if prof else None
    if not c:
        return False
    return bool(c.get("limit_weekday_min") or c.get("limit_weekend_min") or c.get("bedtime"))


def set_settings(pid, data):
    """Write a profile's rules into profiles.json. Returns the saved settings or None."""
    profs = _profiles()
    for p in profs:
        if str(p.get("id")) == str(pid):
            cur = settings(p)
            raw = {k: data[k] for k in cur if k in (data or {})}
            new = settings({"screentime": {**cur, **raw}})
            p["screentime"] = new
            _save_profiles(profs)
            return new
    return None


# ── the ledger ──────────────────────────────────────────────────────────────
def _load():
    global _state
    if _state is None:
        try:
            with open(LEDGER_FILE, encoding="utf-8") as f:
                _state = json.load(f)
        except Exception:
            _state = {}
        _state.setdefault("p", {})
        _state.setdefault("cast", {})
    return _state


def save(force=True):
    """Write the ledger (atomically). Called on a timer while playing, at once for grants."""
    global _dirty, _last_save
    with _lock:
        if _state is None or not (_dirty or force):
            return
        cutoff = _day(_clock() - KEEP_DAYS * 86400)
        for rec in _state["p"].values():
            for d in [d for d in rec.get("days", {}) if d < cutoff]:
                rec["days"].pop(d, None)
        now = _clock()
        for rk in [rk for rk, v in _state["cast"].items() if now - v[1] > CAST_TTL]:
            _state["cast"].pop(rk, None)
        try:
            tmp = LEDGER_FILE + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(_state, f)
            os.replace(tmp, LEDGER_FILE)
            _dirty = False
            _last_save = time.time()
        except Exception:
            pass


def _touch(now_save=False):
    global _dirty
    _dirty = True
    if now_save or time.time() - _last_save >= SAVE_EVERY:
        save()


def _day(ts):
    return datetime.datetime.fromtimestamp(ts).strftime("%Y-%m-%d")


def _rec(pid):
    return _load()["p"].setdefault(str(pid), {"days": {}})


def _today(pid, now):
    return _rec(pid).setdefault("days", {}).setdefault(_day(now), {"used": 0.0, "extra": 0})


def used_seconds(pid, now=None):
    with _lock:
        return float(_today(pid, _clock() if now is None else now).get("used") or 0)


# ── the clock ───────────────────────────────────────────────────────────────
def _credit(pid, since, now):
    a = max(since, _mark.get(pid, 0))
    if now > a:
        _today(pid, now)["used"] = round(float(_today(pid, now).get("used") or 0) + (now - a), 2)
        _touch()
    if now > _mark.get(pid, 0):
        _mark[pid] = now


def tick(pid, rk, state="playing", now=None):
    """One piece of evidence about one title on one profile. state: "playing", "paused",
    "stopped", or "seg" (a video segment was fetched: counts as playing unless the player has
    said it is paused, because a paused player still fills its buffer)."""
    pid, rk = str(pid), str(rk)
    now = _clock() if now is None else now
    with _lock:
        s = _streams.setdefault(pid, {})
        ps = _paused.setdefault(pid, set())
        if state == "seg" and rk in ps:
            return
        last = s.get(rk)
        if last is not None and 0 < now - last <= MAX_GAP:
            _credit(pid, last, now)
        _seen[(pid, rk)] = now
        if state in ("playing", "seg"):
            s[rk] = now
            ps.discard(rk)
        else:
            s.pop(rk, None)
            ps.add(rk)


# ── bedtime ─────────────────────────────────────────────────────────────────
def _mins(hhmm):
    return int(hhmm[:2]) * 60 + int(hhmm[3:])


def _window(cfg, now):
    """(start, end) epoch seconds of the bedtime window now is in, or else the next one."""
    if not cfg["bedtime"]:
        return None
    bt, wk = _mins(cfg["bedtime"]), _mins(cfg["wake"] or DEFAULT_WAKE)
    length = (wk - bt) % 1440
    if not length:
        return None
    midnight = datetime.datetime.fromtimestamp(now).replace(hour=0, minute=0, second=0, microsecond=0)
    for off in (-1, 0, 1):
        start = midnight + datetime.timedelta(days=off, minutes=bt)
        end = start + datetime.timedelta(minutes=length)
        if end.timestamp() > now:
            return (start.timestamp(), end.timestamp())
    return None


def _bed_block(pid, cfg, now):
    """When bedtime starts (or started) blocking this profile, allowing for "not tonight".
    None = no bedtime in play."""
    w = _window(cfg, now)
    if not w:
        return None, None
    off = float(_rec(pid).get("bed_off") or 0)
    if off >= w[1]:                                  # tonight is waived altogether
        return None, w
    return max(w[0], off), w


# ── status ──────────────────────────────────────────────────────────────────
def status(prof, now=None):
    """Where a profile stands right now. For a profile with no rules: {"limited": False,
    "allowed": True} and nothing else is touched."""
    if not limited(prof):
        return {"limited": False, "allowed": True, "reason": None}
    now = _clock() if now is None else now
    pid = str(prof.get("id"))
    cfg = settings(prof)
    with _lock:
        day = _today(pid, now)
        used = float(day.get("used") or 0)
        extra = int(day.get("extra") or 0)
        weekend = datetime.datetime.fromtimestamp(now).weekday() >= 5
        base = (cfg["limit_weekend_min"] if weekend else cfg["limit_weekday_min"]) * 60
        left = (base + extra - used) if base else None
        over = left is not None and left <= 0
        if over and not day.get("over_at"):
            day["over_at"] = now
            _touch()
        elif not over and day.get("over_at"):
            day.pop("over_at", None)
            _touch()
        bed_at, win = _bed_block(pid, cfg, now)
        to_bed = (bed_at - now) if bed_at is not None else None
        in_bed = to_bed is not None and to_bed <= 0
        since = []                                   # when each rule in force began
        if in_bed:
            since.append(bed_at)
        if over:
            since.append(float(day.get("over_at") or now))
    reason = "bedtime" if in_bed else "limit" if over else None
    ahead = [(x, n) for x, n in ((left, "limit"), (to_bed, "bedtime")) if x is not None]
    rem, ends = min(ahead) if ahead else (None, None)
    rem = None if rem is None else max(0, rem)
    wake = cfg["wake"] or (DEFAULT_WAKE if cfg["bedtime"] else "")
    return {
        "limited": True, "allowed": reason is None, "reason": reason,
        "used_min": int(used // 60), "used_sec": int(used),
        "limit_min": int((base + extra) // 60) if base else 0,
        "base_limit_min": int(base // 60), "extra_min": int(extra // 60),
        "remaining_sec": None if rem is None else int(rem),
        "remaining_min": None if rem is None else int(math.ceil(rem / 60.0)),
        "ends": ends,                                # which rule runs out first
        "bedtime_at": cfg["bedtime"] or None, "wake_at": wake or None,
        "bedtime_waived": bool(win) and bed_at is None,
        "weekend": weekend, "day": _day(now),
        # a stream already playing is served until here (None while allowed)
        "hard_at": (min(since) + GRACE) if since else None,
        "grants": list(GRANT_MINUTES),
    }


# ── extra time ──────────────────────────────────────────────────────────────
def grant(prof, minutes=0, tonight=False, now=None):
    """A grown-up gives more time. minutes: that much more watching from now (it lifts the
    daily limit, and holds bedtime off for that long if it is bedtime). tonight: bedtime is
    ignored until the next wake time. Returns the new status."""
    now = _clock() if now is None else now
    if not limited(prof):
        return status(prof, now)
    pid = str(prof.get("id"))
    cfg = settings(prof)
    try:
        minutes = max(0, min(int(minutes or 0), 240))
    except (TypeError, ValueError):
        minutes = 0
    with _lock:
        st = status(prof, now)
        rec = _rec(pid)
        day = _today(pid, now)
        if minutes:
            if st["base_limit_min"]:
                base = st["base_limit_min"] * 60
                used = float(day.get("used") or 0)
                # past the limit already: the new minutes start from now, not from where it ran out
                day["extra"] = int(max(int(day.get("extra") or 0), math.ceil(used) - base) + minutes * 60)
                day.pop("over_at", None)
            if st["reason"] == "bedtime":                # "fifteen more minutes" at bedtime
                rec["bed_off"] = max(float(rec.get("bed_off") or 0), now) + minutes * 60
        if tonight:
            w = _window(cfg, now)
            if w:
                rec["bed_off"] = w[1]
        _touch(now_save=True)
    return status(prof, now)


def check_pin(pin, who="?", now=None):
    """(ok, error, retry_in). Wrong PINs are counted per profile; PIN_TRIES in a row lock the
    pad for PIN_LOCK seconds, so four digits cannot simply be tried one after another."""
    now = _clock() if now is None else now
    pin = str(pin or "")
    with _lock:
        t = _tries.setdefault(str(who), [0, 0.0])
        if t[1] > now:
            return False, "locked", int(t[1] - now) + 1
        good = False
        for p in _parent_pins() or []:
            if p and hmac.compare_digest(pin.encode(), str(p).encode()):
                good = True
        if good:
            _tries.pop(str(who), None)
            return True, None, 0
        t[0] += 1
        if t[0] >= PIN_TRIES:
            t[0], t[1] = 0, now + PIN_LOCK
            return False, "locked", PIN_LOCK
        return False, "wrong_pin", 0


# ── enforcement ─────────────────────────────────────────────────────────────
def _profile(pid):
    return next((p for p in _profiles() if str(p.get("id")) == str(pid)), None)


def _refusal(st):
    if st["reason"] == "bedtime":
        msg = "It's bedtime." + (f" See you at {st['wake_at']}." if st.get("wake_at") else "")
    else:
        msg = "That's all the screen time for today."
    return {"error": "screentime", "reason": st["reason"], "message": msg, "screentime": st}


def gate(path, q, prof, now=None):
    """Called for every GET. None = carry on; otherwise the JSON to refuse with (HTTP 403).
    Guards the title's play info, stream tokens, every /hls/ file and /stream. Counts each
    video segment served to a limited profile as evidence of playing."""
    if path.startswith("/hls/"):
        rk = path[5:].split("/")[0]
        kind = "seg" if _SEG.search(path) else "hls"
    elif path in ("/stream", "/api/playinfo", "/api/casttoken"):
        rk = (q.get("id") or [""])[0]
        kind = "file" if path == "/stream" else "token" if path.endswith("token") else "start"
    else:
        return None
    if not limited(prof):
        cast = _load()["cast"]
        if not cast:
            return None
        if kind == "token":
            # A stream token carries no profile. An unrestricted profile asking for one takes
            # the title over from any child who asked before.
            with _lock:
                if cast.pop(rk, None):
                    _touch(now_save=True)
            return None
        if prof is not None or kind == "start" or not q.get("st"):
            return None
        ent = cast.get(rk)                           # a token stream: whose token was it?
        prof = _profile(ent[0]) if ent else None
        if not limited(prof):
            return None
    now = _clock() if now is None else now
    pid = str(prof.get("id"))
    st = status(prof, now)
    if st["allowed"]:
        if kind == "seg":
            tick(pid, rk, "seg", now)
        elif kind == "token":
            with _lock:
                _load()["cast"][rk] = [pid, now]
                _touch(now_save=True)
        return None
    if kind in ("seg", "hls", "file"):
        # already playing: served for GRACE seconds past the moment time ran out
        playing = now - _seen.get((pid, rk), 0) <= RECENT
        if playing and st["hard_at"] and now < st["hard_at"]:
            if kind == "seg":
                tick(pid, rk, "seg", now)
            return None
    return _refusal(st)


def beat(prof, rk, state="playing", now=None):
    """A heartbeat from the player. Returns the status to send back with it (None for a
    profile with no rules)."""
    if not limited(prof):
        return None
    now = _clock() if now is None else now
    st = status(prof, now)
    if rk and (st["allowed"] or (st["hard_at"] and now < st["hard_at"])):
        tick(prof.get("id"), rk, state if state in ("playing", "paused", "stopped") else "playing", now)
        st = status(prof, now)
    elif rk:
        with _lock:                                  # past the grace: nothing more is counted
            _streams.get(str(prof.get("id")), {}).pop(str(rk), None)
    return st


# ── routes ──────────────────────────────────────────────────────────────────
def children(now=None):
    """Every kid profile and every profile with rules, with today's numbers."""
    out = []
    for p in _profiles():
        if not (p.get("kid") or p.get("screentime")):
            continue
        out.append({"id": p.get("id"), "name": p.get("name"), "color": p.get("color"), "kid": bool(p.get("kid")),
                    "settings": settings(p), "status": status(p, now)})
    return out


def handle(path, data, prof, can_studio):
    """(status code, body) for the screen-time routes. can_studio: app.py's "is this the owner
    or a full-access grown-up" answer; a profile that has rules of its own never counts."""
    data = data or {}
    boss = bool(can_studio) and not limited(prof)
    if path == "/api/screentime":
        return 200, status(prof)
    if path == "/api/screentime/beat":
        return 200, {"ok": True, "screentime": beat(prof, str(data.get("id") or ""), data.get("state", "playing"))}
    if path == "/api/studio/screentime":
        if not boss:
            return 403, {"ok": False, "error": "Not allowed."}
        return 200, {"children": children(), "grants": list(GRANT_MINUTES)}
    if path == "/api/studio/screentime/set":
        if not boss:
            return 403, {"ok": False, "error": "Not allowed."}
        new = set_settings(str(data.get("id") or ""), data)
        if new is None:
            return 200, {"ok": False, "error": "Profile not found."}
        p = _profile(data.get("id"))
        return 200, {"ok": True, "settings": new, "status": status(p)}
    if path == "/api/screentime/grant":
        target = _profile(data.get("id")) if (data.get("id") and boss) else prof
        if not target or not limited(target):
            return 200, {"ok": False, "error": "No screen-time rules on this profile."}
        if not boss:                                 # on the child's own screen: a grown-up's PIN
            ok, err, wait = check_pin(data.get("pin"), (prof or {}).get("id") or "?")
            if not ok:
                return 200, {"ok": False, "error": err, "retry_in": wait}
        minutes = data.get("minutes") or 0
        tonight = bool(data.get("tonight"))
        if not tonight and minutes not in GRANT_MINUTES:
            # a PIN check with nothing granted yet ("is this PIN right?") lands here too
            return 200, {"ok": True, "verified": True, "screentime": status(target)}
        return 200, {"ok": True, "screentime": grant(target, minutes, tonight)}
    return 404, {"error": "not found"}
