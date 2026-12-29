"""Watch together: rooms that keep several players on the same moment of a title.

Everything lives in memory. A room is one title, one shared play/pause/position ("a shared
remote": anyone in the room may use it), the people in it, and a short chat. Clients learn of
changes by long-polling `poll`, which returns at once when the room's `rev` is newer than the
one they hold and otherwise waits up to POLL_HOLD seconds.

Time: the server's clock is the room's clock. Every answer carries `now` (ms) so a client can
work out how far its own clock is off, and `state.at` is when `state.position` was true.

app.py calls `handle(path, data, profile, blocked)` and sends back the (status, body) it returns.
`blocked(rk)` is app.py's per-profile title check; it is called on the request's own thread.
"""
import math
import re
import secrets
import threading
import time
import unicodedata
from collections import deque

ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"   # no I L O 0 1: nothing to misread aloud
CODE_LEN = 6
ROOM_TTL = 6 * 3600        # a room goes 6 h after anything last happened in it
MEMBER_TTL = 45            # someone not heard from for this long has left
BUFFER_FRESH = 20          # a "buffering" report older than this no longer holds the room
BUFFER_MAX = 45            # and nobody holds the room longer than this in one go
SYNC_SLACK = 2.5           # seconds from the room's position that still counts as "in sync"
POLL_HOLD = 20.0
MAX_ROOMS = 100
MAX_MEMBERS = 12
MAX_POLLERS = 64           # held requests at once, across all rooms; past it, polls answer at once
LOG_KEEP = 50
TEXT_MAX = 200
SAY_GAP = 0.3              # seconds between one person's messages

_RK = re.compile(r"^[A-Za-z0-9_.:-]{1,64}$")
_cv = threading.Condition(threading.RLock())
_rooms = {}                # code -> room
_pollers = 0
_now = time.time           # replaced in tests


def _ms(t):
    return int(t * 1000)


def _num(v, default=0.0):
    try:
        f = float(v)
    except (TypeError, ValueError):
        return default
    return f if math.isfinite(f) else default


def clean_code(code):
    return re.sub(r"[^A-Z0-9]", "", str(code or "").upper())[:CODE_LEN]


def clean_text(text, limit=TEXT_MAX):
    """Chat text: no control or formatting characters (the emoji joiner is kept), one line."""
    out = []
    for ch in str(text or ""):
        if ch in "\r\n\t":
            ch = " "
        if ch != "‍" and unicodedata.category(ch).startswith("C"):
            continue
        out.append(ch)
    return re.sub(r" {2,}", " ", "".join(out)).strip()[:limit]


def _expected(room, now):
    s = room["state"]
    if s["playing"] and not room["hold"]:
        return s["position"] + max(0.0, now - s["at"])
    return s["position"]


def _bump(room):
    room["rev"] += 1
    _cv.notify_all()


def _log(room, kind, name, text, now):
    room["seq"] += 1
    room["log"].append({"id": room["seq"], "t": _ms(now), "kind": kind, "name": name, "text": text})


def _waiting(room, now):
    return [m for m in room["members"].values()
            if m["buffering"] and now - m["seen"] < BUFFER_FRESH and now - m["bufSince"] < BUFFER_MAX]


def _tidy(room, now):
    """Drop people who went quiet and work out whether the room is held for someone loading.
    Called with the lock held, on every call that touches the room."""
    changed = False
    for mid in [k for k, m in room["members"].items() if now - m["seen"] > MEMBER_TTL]:
        m = room["members"].pop(mid)
        _log(room, "sys", m["name"], "left", now)
        changed = True
    names = sorted(m["name"] for m in _waiting(room, now))
    hold = bool(names) and room["state"]["playing"]
    if hold and not room["hold"]:
        room["state"]["position"] = _expected(room, now)      # freeze where the room is
        room["state"]["at"] = now
        room["hold"] = True
        changed = True
    elif not hold and room["hold"]:
        room["state"]["at"] = now                             # carry on from the frozen spot
        room["hold"] = False
        changed = True
    names = names if hold else []
    if names != room["waiting"]:
        room["waiting"] = names
        changed = True
    if changed:
        _bump(room)


def _sweep(now):
    for code in [c for c, r in _rooms.items() if now - r["touched"] > ROOM_TTL]:
        del _rooms[code]
        _cv.notify_all()


def _snapshot(room, me, now):
    s = room["state"]
    return {
        "code": room["code"], "rk": room["rk"], "rev": room["rev"], "host": room["hostName"],
        "state": {"playing": s["playing"], "position": round(s["position"], 3), "at": _ms(s["at"]),
                  "hold": room["hold"], "by": s["by"]},
        "waiting": list(room["waiting"]),
        "members": [{"n": m["n"], "name": m["name"], "host": m["host"], "position": round(m["position"], 1),
                     "buffering": m["buffering"], "insync": m["insync"]}
                    for m in sorted(room["members"].values(), key=lambda x: x["n"])],
        "log": list(room["log"]),
        "you": me["n"] if me else None,
    }


class PartyError(Exception):
    def __init__(self, status, error):
        super().__init__(error)
        self.status, self.error = status, error


def _room(code, now):
    _sweep(now)
    room = _rooms.get(clean_code(code))
    if not room:
        raise PartyError(404, "gone")            # no such room, or it has ended
    return room


def _member(room, member, who, now):
    m = room["members"].get(str(member or ""))
    if not m or m["pid"] != who["id"]:
        raise PartyError(410, "rejoin")          # dropped for going quiet: join again
    m["seen"] = now
    room["touched"] = now
    return m


def _admit(room, who, now, host=False):
    if len(room["members"]) >= MAX_MEMBERS:
        raise PartyError(409, "full")
    taken = {m["name"] for m in room["members"].values()}
    name, k = who["name"], 2
    while name in taken:
        name = f"{who['name']} ({k})"
        k += 1
    room["seq"] += 1
    mid = secrets.token_urlsafe(12)
    m = {"n": room["seq"], "pid": who["id"], "name": name, "host": host, "seen": now, "position": 0.0,
         "buffering": False, "bufSince": 0.0, "insync": True, "said": 0.0}
    room["members"][mid] = m
    return mid, m


# ── the calls ────────────────────────────────────────────────────────────────
def create(who, rk, position=0.0, playing=True):
    now = _now()
    rk = str(rk or "")
    if not _RK.match(rk):
        raise PartyError(400, "bad title")
    with _cv:
        _sweep(now)
        if len(_rooms) >= MAX_ROOMS:
            raise PartyError(503, "busy")
        while True:
            code = "".join(secrets.choice(ALPHABET) for _ in range(CODE_LEN))
            if code not in _rooms:
                break
        room = {"code": code, "rk": rk, "host": who["id"], "hostName": who["name"], "created": now,
                "touched": now, "rev": 1, "seq": 0, "hold": False, "waiting": [],
                "state": {"playing": bool(playing), "position": max(0.0, _num(position)), "at": now,
                          "by": who["name"]},
                "members": {}, "log": deque(maxlen=LOG_KEEP)}
        mid, m = _admit(room, who, now, host=True)
        m["position"] = room["state"]["position"]
        _rooms[code] = room
        return {"code": code, "member": mid, "room": _snapshot(room, m, now), "now": _ms(now)}


def join(who, code, member=None):
    now = _now()
    with _cv:
        room = _room(code, now)
        _tidy(room, now)
        m = room["members"].get(str(member or ""))
        if m and m["pid"] == who["id"]:
            mid = str(member)
            m["seen"] = now
        else:
            mid, m = _admit(room, who, now)
            _log(room, "sys", m["name"], "joined", now)
            _bump(room)
        room["touched"] = now
        return {"code": room["code"], "member": mid, "room": _snapshot(room, m, now), "now": _ms(now)}


def set_state(who, code, member, playing, position, rk=None, move=False):
    now = _now()
    with _cv:
        room = _room(code, now)
        m = _member(room, member, who, now)
        rk = str(rk or "")
        if move:
            if not _RK.match(rk):
                raise PartyError(400, "bad title")
            if rk != room["rk"]:                 # the whole room goes to another title
                room["rk"] = rk
                room["state"] = {"playing": True, "position": max(0.0, _num(position)), "at": now, "by": m["name"]}
                room["hold"] = False
                for x in room["members"].values():
                    x["position"], x["buffering"], x["insync"] = 0.0, False, True
                _log(room, "sys", m["name"], "started the next one", now)
                _bump(room)
            # someone else already moved the room there: nothing to do
        elif not rk or rk == room["rk"]:         # a remote press from an older title is ignored
            was = _expected(room, now)
            pos = max(0.0, _num(position, was))
            room["state"] = {"playing": bool(playing), "position": pos, "at": now, "by": m["name"]}
            m["position"] = pos
            _bump(room)
        _tidy(room, now)
        return {"room": _snapshot(room, m, now), "now": _ms(now)}


def beat(who, code, member, position, buffering):
    now = _now()
    with _cv:
        room = _room(code, now)
        m = _member(room, member, who, now)
        m["position"] = max(0.0, _num(position))
        buffering = bool(buffering)
        changed = buffering != m["buffering"]
        if buffering and not m["buffering"]:
            m["bufSince"] = now
        m["buffering"] = buffering
        insync = (not buffering) and abs(m["position"] - _expected(room, now)) < SYNC_SLACK
        if insync != m["insync"]:
            m["insync"] = insync
            changed = True
        if changed:
            _bump(room)
        _tidy(room, now)
        return {"rev": room["rev"], "now": _ms(now)}


def say(who, code, member, text="", emoji=""):
    now = _now()
    with _cv:
        room = _room(code, now)
        m = _member(room, member, who, now)
        if now - m["said"] < SAY_GAP:
            raise PartyError(429, "slow")
        e = clean_text(emoji, 16)
        t = clean_text(text)
        if not e and not t:
            raise PartyError(400, "empty")
        m["said"] = now
        _log(room, "react" if e else "chat", m["name"], e or t, now)
        _bump(room)
        return {"rev": room["rev"], "now": _ms(now)}


def leave(who, code, member):
    now = _now()
    with _cv:
        room = _rooms.get(clean_code(code))
        if not room:
            return {"ok": True}
        m = room["members"].get(str(member or ""))
        if m and m["pid"] == who["id"]:
            del room["members"][str(member)]
            _log(room, "sys", m["name"], "left", now)
            _bump(room)
            _tidy(room, now)
        return {"ok": True}


def poll(who, code, member, rev, hold=POLL_HOLD):
    """The room, as soon as it is newer than `rev`; else {"changed": False} after `hold` seconds."""
    global _pollers
    rev = int(_num(rev, 0))
    deadline = time.monotonic() + max(0.0, hold)
    with _cv:
        crowded = _pollers >= MAX_POLLERS
        _pollers += 1
        try:
            while True:
                now = _now()
                room = _room(code, now)
                m = _member(room, member, who, now)
                _tidy(room, now)
                if room["rev"] != rev:
                    return {"changed": True, "room": _snapshot(room, m, now), "now": _ms(now)}
                left = deadline - time.monotonic()
                if left <= 0 or crowded:
                    out = {"changed": False, "rev": room["rev"], "now": _ms(now)}
                    if crowded:
                        out["retry"] = 1500       # too many held requests: ask again shortly instead
                    return out
                _cv.wait(min(left, 5.0))          # also wakes to notice time-based changes
        finally:
            _pollers -= 1


def drop(code, member):
    """Take someone out without a word (their profile may not see the room's title)."""
    with _cv:
        room = _rooms.get(clean_code(code))
        if room and room["members"].pop(str(member or ""), None):
            _bump(room)


# ── the door app.py knocks on ────────────────────────────────────────────────
def handle(path, data, profile, blocked, poll_hold=POLL_HOLD):
    """(status, body) for one /api/party/* request. `profile` is the signed-in profile (None for
    the owner before a profile is picked); `blocked(rk)` says a title is off limits to it."""
    who = {"id": str((profile or {}).get("id") or "owner"),
           "name": clean_text((profile or {}).get("name") or "Owner", 60) or "Owner"}
    d = data if isinstance(data, dict) else {}
    code, member = d.get("code"), d.get("member")
    op = path.rsplit("/", 1)[-1]
    try:
        if op == "create":
            if blocked(str(d.get("rk") or "")):
                return 403, {"error": "restricted"}
            out = create(who, d.get("rk"), d.get("position", 0), d.get("playing", True))
        elif op == "join":
            now = _now()
            with _cv:
                rk = _room(code, now)["rk"]
            if blocked(rk):                       # never tell a profile about a title it may not see
                return 403, {"error": "restricted"}
            out = join(who, code, member)
        elif op == "state":
            move = bool(d.get("move"))
            if move and blocked(str(d.get("rk") or "")):
                return 403, {"error": "restricted"}
            out = set_state(who, code, member, d.get("playing", True), d.get("position"), d.get("rk"), move)
        elif op == "beat":
            out = beat(who, code, member, d.get("position", 0), d.get("buffering", False))
        elif op == "say":
            out = say(who, code, member, d.get("text", ""), d.get("emoji", ""))
        elif op == "leave":
            out = leave(who, code, member)
        elif op == "poll":
            out = poll(who, code, member, d.get("rev", 0), poll_hold)
        else:
            return 404, {"error": "unknown"}
    except PartyError as e:
        return e.status, {"error": e.error, "now": _ms(_now())}
    room = out.get("room") if isinstance(out, dict) else None
    if room and op != "join" and blocked(room["rk"]):
        drop(code, member)                        # the room moved on to something this profile may not see
        return 403, {"error": "restricted"}
    return 200, out
