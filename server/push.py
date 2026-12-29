"""Push notifications to phones, tablets and computers (Web Push, RFC 8030 / 8291 / 8292).

A device that turns notifications on hands the server a subscription: an address at the
browser maker's push service (Apple, Google, Mozilla or Microsoft) plus two keys. To notify
that device the server encrypts a short message with those keys and posts it to the address;
the push service wakes the device and only the device can read the message.

Nothing here needs an account anywhere: the server makes its own signing key on first use.
Subscriptions and that key live in push.json in the data folder (never committed).

The iPhone/iPad app is the exception. An installed app can only be reached through Apple's own
push service, which wants a key from the app's Apple developer account (an AuthKey_XXXX.p8
file dropped in the data folder) and speaks only HTTP/2. See the "Apple" section below."""
import base64
import glob
import json
import os
import re
import shutil
import struct
import subprocess
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

import config

try:
    import jwt
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    from cryptography.hazmat.primitives.kdf.hkdf import HKDF
    AVAILABLE = True
except Exception:                        # the two libraries are missing: the feature reports itself off
    AVAILABLE = False

FILE = os.path.join(config.DATA_DIR, "push.json")
_lock = threading.RLock()
_pool = ThreadPoolExecutor(4)
_state = None
log = lambda msg: None                   # app.py points this at its log file

# What a device can ask for. `on` is the default for a new device; `studio` kinds are only
# offered to (and only ever sent to) whoever runs the server.
CATEGORIES = [
    {"id": "requests", "label": "Requests", "sub": "Someone asks for a movie or show", "on": True, "studio": True},
    {"id": "added", "label": "New movies and shows", "sub": "A title is added to the library", "on": True, "studio": False},
    {"id": "episodes", "label": "New episodes", "sub": "A new episode arrives", "on": True, "studio": False},
    {"id": "watching", "label": "Someone starts watching", "sub": "Who, what, and on which device", "on": True, "studio": True},
    {"id": "ready", "label": "Your requests", "sub": "Something you asked for is ready to watch", "on": True, "studio": False},
    {"id": "downloads", "label": "Download problems", "sub": "A download stalled or was rescued", "on": False, "studio": True},
    {"id": "outages", "label": "Outages", "sub": "A drive, a service or outside access goes down or comes back", "on": True, "studio": True},
]
_CAT = {c["id"]: c for c in CATEGORIES}

# The only places a subscription may point. A subscription arrives from a browser, so without
# this list anyone signed in could make the server post to an address of their choosing.
_PUSH_HOSTS = ("push.apple.com", "googleapis.com", "notify.windows.com", "push.services.mozilla.com")


def _b64(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def _unb64(s):
    s = str(s).strip().replace("+", "-").replace("/", "_")
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def _load():
    global _state
    if _state is None:
        try:
            with open(FILE, encoding="utf-8") as f:
                _state = json.load(f)
        except Exception:
            _state = {}
        _state.setdefault("subs", [])
        _state.setdefault("sent", {})
    return _state


def _save():
    tmp = FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(_state, f, indent=1)
    os.replace(tmp, FILE)


def _keys():
    """The server's own signing key pair, made on first use."""
    with _lock:
        s = _load()
        v = s.get("vapid")
        if not v:
            priv = ec.generate_private_key(ec.SECP256R1())
            v = {
                "private": priv.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                              serialization.NoEncryption()).decode(),
                "public": _b64(priv.public_key().public_bytes(serialization.Encoding.X962,
                                                              serialization.PublicFormat.UncompressedPoint)),
            }
            s["vapid"] = v
            _save()
        return v


def public_key():
    return _keys()["public"] if AVAILABLE else None


def allowed_endpoint(url):
    try:
        u = urllib.parse.urlparse(str(url))
    except Exception:
        return False
    host = (u.hostname or "").lower()
    return u.scheme == "https" and any(host == h or host.endswith("." + h) for h in _PUSH_HOSTS)


def _clean_cats(cats, studio):
    out = {}
    for c in CATEGORIES:
        if c["studio"] and not studio:
            continue
        v = (cats or {}).get(c["id"])
        out[c["id"]] = bool(c["on"] if v is None else v)
    return out


def _public(sub):
    return {"subscribed": True, "cats": _clean_cats(sub.get("cats"), sub.get("studio")), "studio": bool(sub.get("studio")),
            "categories": [c for c in CATEGORIES if sub.get("studio") or not c["studio"]]}


def status(endpoint, studio=False):
    with _lock:
        for s in _load()["subs"]:
            if s["endpoint"] == endpoint:
                return {**_public(s), "apns": apns_ready()}
    return {"subscribed": False, "cats": _clean_cats(None, studio), "studio": bool(studio), "apns": apns_ready(),
            "categories": [c for c in CATEGORIES if studio or not c["studio"]]}


def subscribe_app(profile, token, env="production", cats=None, studio=False, device=""):
    """The iPhone/iPad app signs up with the address Apple gave that device."""
    token = str(token or "").lower()
    if not re.fullmatch(r"[0-9a-f]{64,200}", token):
        return {"ok": False, "error": "That device address is not valid."}
    if not apns_ready():
        return {"ok": False, "error": "This server is not set up to send to the app yet."}
    endpoint = "apns:" + token
    with _lock:
        s = _load()
        cur = next((x for x in s["subs"] if x["endpoint"] == endpoint), None)
        if cur is None:
            cur = {"endpoint": endpoint, "kind": "apns", "created": int(time.time()), "cats": _clean_cats(cats, studio)}
            s["subs"].append(cur)
        elif cats is not None or bool(cur.get("studio")) != bool(studio):
            cur["cats"] = _clean_cats(cats if cats is not None else cur.get("cats"), studio)
        cur.update({"profile": profile or "default", "token": token, "studio": bool(studio),
                    "env": "sandbox" if env == "sandbox" else "production",
                    "device": (device or cur.get("device") or "")[:60], "fails": 0})
        s["subs"] = s["subs"][-200:]
        _save()
        return {"ok": True, **_public(cur), "apns": True}


def subscribe(profile, subscription, cats=None, studio=False, origin="", device=""):
    """Add this device, or move it to the profile now using it. Returns its settings."""
    if not AVAILABLE:
        return {"ok": False, "error": "Push is not available on this server."}
    try:
        endpoint = str(subscription["endpoint"])
        p256dh, auth = str(subscription["keys"]["p256dh"]), str(subscription["keys"]["auth"])
        if len(_unb64(p256dh)) != 65 or len(_unb64(auth)) != 16:
            raise ValueError("keys")
    except Exception:
        return {"ok": False, "error": "That subscription is not valid."}
    if not allowed_endpoint(endpoint):
        return {"ok": False, "error": "That push service is not one Marquee sends to."}
    with _lock:
        s = _load()
        cur = next((x for x in s["subs"] if x["endpoint"] == endpoint), None)
        if cur is None:
            cur = {"endpoint": endpoint, "created": int(time.time()), "cats": _clean_cats(cats, studio)}
            s["subs"].append(cur)
        elif cats is not None or bool(cur.get("studio")) != bool(studio):
            cur["cats"] = _clean_cats(cats if cats is not None else cur.get("cats"), studio)
        cur.update({"profile": profile or "default", "p256dh": p256dh, "auth": auth, "studio": bool(studio),
                    "origin": origin or cur.get("origin") or "", "device": (device or cur.get("device") or "")[:60],
                    "fails": 0})
        s["subs"] = s["subs"][-200:]
        _save()
        return {"ok": True, **_public(cur)}


def unsubscribe(endpoint):
    with _lock:
        s = _load()
        n = len(s["subs"])
        s["subs"] = [x for x in s["subs"] if x["endpoint"] != endpoint]
        if len(s["subs"]) != n:
            _save()
    return {"ok": True, "subscribed": False}


def set_prefs(endpoint, cats):
    with _lock:
        for x in _load()["subs"]:
            if x["endpoint"] == endpoint:
                x["cats"] = _clean_cats({**x.get("cats", {}), **(cats or {})}, x.get("studio"))
                _save()
                return {"ok": True, **_public(x)}
    return {"ok": False, "error": "This device is not signed up for notifications."}


def devices(profile=None):
    with _lock:
        return [{"profile": x.get("profile"), "device": x.get("device"), "created": x.get("created"),
                 "lastOk": x.get("lastOk"), "studio": bool(x.get("studio"))}
                for x in _load()["subs"] if profile is None or x.get("profile") == profile]


def has_subscribers():
    with _lock:
        return bool(AVAILABLE and _load()["subs"])


# ---- the message itself ---------------------------------------------------------------
def encrypt(payload, p256dh, auth):
    """RFC 8291 (aes128gcm): returns the request body for one device."""
    ua_pub_raw = _unb64(p256dh)
    ua_pub = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), ua_pub_raw)
    eph = ec.generate_private_key(ec.SECP256R1())
    eph_pub = eph.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    shared = eph.exchange(ec.ECDH(), ua_pub)
    ikm = HKDF(hashes.SHA256(), 32, _unb64(auth), b"WebPush: info\x00" + ua_pub_raw + eph_pub).derive(shared)
    salt = os.urandom(16)
    key = HKDF(hashes.SHA256(), 16, salt, b"Content-Encoding: aes128gcm\x00").derive(ikm)
    nonce = HKDF(hashes.SHA256(), 12, salt, b"Content-Encoding: nonce\x00").derive(ikm)
    sealed = AESGCM(key).encrypt(nonce, payload + b"\x02", None)      # 0x02 = the last (only) record
    return salt + struct.pack("!IB", 4096, len(eph_pub)) + eph_pub + sealed


def _authorization(endpoint, origin):
    """RFC 8292: a short-lived signed note saying which server is sending."""
    u = urllib.parse.urlparse(endpoint)
    contact = config.get("push_contact") or (origin if str(origin).startswith("https://") else "https://marquee.invalid")
    v = _keys()
    token = jwt.encode({"aud": f"{u.scheme}://{u.netloc}", "exp": int(time.time()) + 12 * 3600, "sub": contact},
                       v["private"], algorithm="ES256")
    return f"vapid t={token}, k={v['public']}"


def send(sub, message, urgent=False):
    """Post one message to one device. Returns (ok, http status, detail)."""
    if sub.get("kind") == "apns":
        return _apns_send(sub, message, urgent)
    body = encrypt(json.dumps(message, ensure_ascii=False).encode("utf-8"), sub["p256dh"], sub["auth"])
    req = urllib.request.Request(sub["endpoint"], data=body, method="POST", headers={
        "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", "TTL": str(24 * 3600),
        "Urgency": "high" if urgent else "normal", "Authorization": _authorization(sub["endpoint"], sub.get("origin")),
    })
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            return True, r.status, ""
    except urllib.error.HTTPError as e:
        detail = ""
        try:
            detail = e.read(300).decode("utf-8", "replace")
        except Exception:
            pass
        return False, e.code, detail
    except Exception as e:
        return False, 0, f"{type(e).__name__}: {str(e)[:120]}"


# ---- Apple: the iPhone/iPad app -------------------------------------------------------
_apns = {"token": None, "at": 0.0, "key": None}
_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)       # the server has no console: do not flash one


def _apns_conf():
    """(key text, key id, team id, app id) when everything Apple needs is here, else None."""
    team, app_id = config.get("apns_team_id") or "", config.get("apns_bundle_id") or ""
    path = config.get("apns_key_file") or ""
    if not path:
        found = sorted(glob.glob(os.path.join(config.DATA_DIR, "AuthKey_*.p8")), key=os.path.getmtime)
        path = found[-1] if found else ""
    if not (team and app_id and path and os.path.isfile(path)):
        return None
    m = re.search(r"AuthKey_([A-Za-z0-9]+)\.p8$", os.path.basename(path))
    kid = config.get("apns_key_id") or (m.group(1) if m else "")
    if not kid:
        return None
    try:
        with open(path, encoding="utf-8") as f:
            return f.read(), kid, team, app_id
    except Exception:
        return None


def _node():
    return config.get("node_path") or shutil.which("node")


def apns_ready():
    return bool(AVAILABLE and _apns_conf() and _node())


def _apns_token(conf):
    """Apple wants the same signed token reused for a while (20-60 minutes), not a new one per message."""
    key, kid, team, _ = conf
    with _lock:
        if _apns["token"] and _apns["key"] == kid and time.time() - _apns["at"] < 40 * 60:
            return _apns["token"]
        _apns.update(token=jwt.encode({"iss": team, "iat": int(time.time())}, key, algorithm="ES256", headers={"kid": kid}),
                     at=time.time(), key=kid)
        return _apns["token"]


def _apns_send(sub, message, urgent=False):
    conf = _apns_conf()
    node = _node()
    if not conf or not node:
        return False, 0, "not set up for the app"
    alert = {"title": str(message.get("title") or "Marquee"), "body": str(message.get("body") or "")}
    payload = {"aps": {"alert": alert, "sound": "default"}, "url": message.get("url") or "/"}
    headers = {"authorization": "bearer " + _apns_token(conf), "apns-topic": conf[3], "apns-push-type": "alert",
               "apns-priority": "10", "apns-expiration": str(int(time.time()) + 24 * 3600),
               "content-type": "application/json"}
    tag = re.sub(r"[^A-Za-z0-9:._-]", "-", str(message.get("tag") or ""))[:60]
    if tag:
        headers["apns-collapse-id"] = tag                 # a newer notice about the same thing replaces the older
    job = {"host": "api.sandbox.push.apple.com" if sub.get("env") == "sandbox" else "api.push.apple.com",
           "items": [{"path": "/3/device/" + sub["token"], "headers": headers,
                      "body": json.dumps(payload, ensure_ascii=False)}]}
    try:
        r = subprocess.run([node, os.path.join(os.path.dirname(os.path.abspath(__file__)), "apns_send.mjs")],
                           input=json.dumps(job).encode("utf-8"), capture_output=True, timeout=30,
                           creationflags=_NO_WINDOW)
        out = json.loads(r.stdout.decode("utf-8", "replace").strip().splitlines()[-1])
    except Exception as e:
        return False, 0, f"{type(e).__name__}: {str(e)[:120]}"
    if out.get("error"):
        return False, 0, str(out["error"])[:160]
    res = (out.get("results") or [{}])[0]
    code, detail = int(res.get("status") or 0), str(res.get("body") or "")
    if code == 200:
        return True, 200, ""
    if code == 410 or (code == 400 and ("BadDeviceToken" in detail or "DeviceTokenNotForTopic" in detail)):
        return False, 410, detail                         # the app was removed, or this address is stale
    if code == 403:
        with _lock:
            _apns.update(token=None)                      # a rejected token is not reused
    return False, code, detail


def _deliver(sub, message, urgent):
    ok, code, detail = send(sub, message, urgent)
    with _lock:
        s = _load()
        cur = next((x for x in s["subs"] if x["endpoint"] == sub["endpoint"]), None)
        if cur is None:
            return ok
        if ok:
            cur["lastOk"] = int(time.time())
            cur["fails"] = 0
        elif code in (404, 410):                      # the device turned notifications off, or was wiped
            s["subs"] = [x for x in s["subs"] if x["endpoint"] != sub["endpoint"]]
            log(f"push: a device for profile {sub.get('profile')} is gone ({code}); removed")
        else:
            cur["fails"] = int(cur.get("fails") or 0) + 1
            log(f"push: send failed for profile {sub.get('profile')}: {code} {detail[:120]}")
            if cur["fails"] >= 30:                    # weeks of nothing but errors
                s["subs"] = [x for x in s["subs"] if x["endpoint"] != sub["endpoint"]]
        _save()
    return ok


def _fresh(key):
    """True the first time a key is seen (kept two weeks), so the same event is not sent twice."""
    now = time.time()
    sent = _load()["sent"]
    if key in sent:
        return False
    sent[key] = int(now)
    if len(sent) > 4000:
        for k in sorted(sent, key=sent.get)[:1000]:
            sent.pop(k, None)
    for k in [k for k, t in sent.items() if now - t > 14 * 86400]:
        sent.pop(k, None)
    return True


def notify(category, message, profile=None, studio_only=False, key=None, urgent=False, skip_studio=False):
    """Send `message` ({title, body, url, tag}) to every device that asked for `category`.
    profile: only that profile's devices. studio_only: only devices of whoever runs the server.
    skip_studio: leave those devices out (they get this event by a faster route).
    key: an id for the event; a device's profile is sent a given key once."""
    if not AVAILABLE or category not in _CAT:
        return 0
    targets = []
    with _lock:
        s = _load()
        for sub in s["subs"]:
            if profile is not None and sub.get("profile") != (profile or "default"):
                continue
            if (studio_only or _CAT[category]["studio"]) and not sub.get("studio"):
                continue
            if skip_studio and sub.get("studio"):
                continue
            if not sub.get("cats", {}).get(category, _CAT[category]["on"]):   # a kind added since sign-up: its default
                continue
            if key and not _fresh(f"{sub['endpoint'][-24:]}|{key}"):
                continue
            targets.append(dict(sub))
        if targets and key:
            _save()
    for sub in targets:
        _pool.submit(_deliver, sub, message, urgent)
    return len(targets)


def test(endpoint):
    with _lock:
        sub = next((dict(x) for x in _load()["subs"] if x["endpoint"] == endpoint), None)
    if not sub:
        return {"ok": False, "error": "This device is not signed up for notifications."}
    ok, code, detail = send(sub, {"title": "Marquee", "body": "Notifications are working on this device.",
                                  "url": "/", "tag": "test"}, urgent=True)
    if not ok and code in (404, 410):
        unsubscribe(endpoint)
        return {"ok": False, "error": "This device's sign-up has expired. Turn notifications off and on again."}
    return {"ok": ok, "status": code, "error": "" if ok else (detail[:160] or f"The push service answered {code}.")}
