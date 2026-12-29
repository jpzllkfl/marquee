"""One honest list of everything that is downloading.

SABnzbd, qBittorrent, Radarr and Sonarr each describe the same download in their own words.
This folds them into one row per download with one plain state, so Studio can say exactly
what is moving, what is stuck and what is waiting:

    downloading · stalled · queued · paused · importing · attention

A download client's row is joined to the Radarr/Sonarr record that asked for it (by download
id), which is where the real title, the episode, the poster and any import problem come from.
"""
import re

STATES = ("downloading", "stalled", "importing", "attention", "queued", "paused")

_JUNK = re.compile(
    r"\b(2160p|1080p|720p|480p|4k|uhd|hdr10\+?|hdr|dv|dovi|web[- .]?dl|webrip|web|bluray|blu[- .]?ray|bdrip|brrip|"
    r"remux|hdtv|dvdrip|x264|x265|h[ .]?264|h[ .]?265|hevc|avc|aac\d?[ .]?\d?|ddp?\d?[ .]?\d?|dts(-hd)?|truehd|atmos|"
    r"10bit|8bit|repack|proper|internal|multi|dual[- .]?audio|amzn|nf|dsnp|hmax|atvp|pcok|hulu|yts|yify|rarbg)\b.*$",
    re.I)


def clean(name):
    """A release name as a person would say it: 'The.Bear.S03E01.1080p.WEB.h264-ETHEL' → 'The Bear S03E01'."""
    s = re.sub(r"\.(mkv|mp4|avi|nzb|torrent)$", "", name or "", flags=re.I)
    s = re.sub(r"^\[[^\]]+\]\s*", "", s)
    s = re.sub(r"[._]+", " ", s)
    s = _JUNK.sub("", s)
    s = re.sub(r"[\[(][^\])]*$", "", s)
    s = re.sub(r"\b(Season \d+) S\d+\b", r"\1", s)
    return re.sub(r"\s{2,}", " ", s).strip(" -([") or (name or "—")


def _secs(hms):
    """SAB's '1:02:03:04' / '2:30:30' → seconds."""
    try:
        parts = [int(p) for p in str(hms).split(":")]
    except Exception:
        return 0
    mult = [1, 60, 3600, 86400]
    return sum(v * mult[i] for i, v in enumerate(reversed(parts[-4:])))


def _poster(rec):
    owner = rec.get("movie") or rec.get("series") or {}
    for im in owner.get("images") or []:
        if im.get("coverType") == "poster":
            return im.get("remoteUrl") or None
    return None


def _arr_face(recs):
    """Title, sub-line, poster and quality for the arr record(s) behind one download."""
    r = recs[0]
    quality = ((r.get("quality") or {}).get("quality") or {}).get("name") or ""
    if r.get("movie"):
        m = r["movie"]
        return m.get("title") or clean(r.get("title")), str(m.get("year") or ""), _poster(r), quality, "film"
    if r.get("series"):
        eps = [x.get("episode") for x in recs if x.get("episode")]
        sub = ""
        if len(eps) == 1:
            e = eps[0]
            sub = "S%02dE%02d" % (e.get("seasonNumber") or 0, e.get("episodeNumber") or 0)
            if e.get("title"):
                sub += " · " + e["title"]
        elif eps:
            seasons = sorted({e.get("seasonNumber") for e in eps})
            sub = ("Season %d" % seasons[0] if len(seasons) == 1 else "%d seasons" % len(seasons)) + " · %d episodes" % len(eps)
        return r["series"].get("title") or clean(r.get("title")), sub, _poster(r), quality, "series"
    return clean(r.get("title")), "", None, quality, ""


def _arr_problem(recs):
    """(state, reason) when Radarr/Sonarr says this download needs a person, else (None, '')."""
    for r in recs:
        tds = (r.get("trackedDownloadStatus") or "").lower()
        st = (r.get("trackedDownloadState") or "").lower()
        msgs = []
        for m in r.get("statusMessages") or []:
            msgs += [x for x in (m.get("messages") or []) if x] or ([m.get("title")] if m.get("title") else [])
        reason = (msgs[0] if msgs else (r.get("errorMessage") or ""))[:160]
        if st in ("importblocked", "failedpending", "failed") or (tds in ("warning", "error") and st in ("importpending", "importblocked")):
            return "attention", reason or "Radarr/Sonarr could not import this"
        if st in ("importpending", "importing"):
            return "importing", "Finished — being filed into the library"
    return None, ""


def build(sab_queue, torrents, arr_records):
    """sab_queue: SAB's raw queue dict. torrents: qBittorrent's unfinished torrents.
    arr_records: [(instance name, raw queue record), ...]."""
    by_id = {}
    for inst, r in arr_records:
        did = str(r.get("downloadId") or "").lower()
        by_id.setdefault(did or "arr-%s-%s" % (inst, r.get("id")), []).append(dict(r, _inst=inst))
    used = set()
    items = []

    def face(did, raw_title):
        recs = by_id.get(did)
        if not recs:
            return clean(raw_title), "", None, "", "", "", None, ""
        used.add(did)
        title, sub, poster, quality, kind = _arr_face(recs)
        pstate, reason = _arr_problem(recs)
        return title, sub, poster, quality, kind, recs[0]["_inst"], pstate, reason

    # ── usenet ───────────────────────────────────────────────────────────────
    q = sab_queue or {}
    all_paused = bool(q.get("paused")) or str(q.get("status", "")).lower() == "paused"
    kbps = float(q.get("kbpersec") or 0)
    slots = q.get("slots") or []
    # SAB calls every unpaused slot "Downloading", but it works through the queue from the top:
    # only the first one is really moving. The rest are waiting their turn.
    active = [s for s in slots if str(s.get("status", "")).lower() in ("downloading", "fetching")][:1]
    for pos, s in enumerate(slots):
        did = str(s.get("nzo_id") or "").lower()
        title, sub, poster, quality, kind, inst, pstate, reason = face(did, s.get("filename"))
        st = str(s.get("status") or "").lower()
        mb, left = float(s.get("mb") or 0), float(s.get("mbleft") or 0)
        speed = (kbps * 1024 / max(1, len(active))) if s in active and not all_paused else 0
        if all_paused or st == "paused":
            state, why = "paused", "Paused"
        elif s in active:
            state, why = ("downloading", "") if speed > 0 else ("stalled", "No data coming in")
        elif st in ("verifying", "repairing", "extracting", "moving", "running"):
            state, why = "importing", st.capitalize()
        else:
            state, why = "queued", "Waiting its turn"
        if pstate and state not in ("downloading",):
            state, why = pstate, reason
        items.append({
            "key": "sab:" + did, "client": "sab", "id": s.get("nzo_id") or "", "via": "Usenet", "app": inst,
            "title": title, "sub": sub, "poster": poster, "quality": quality, "kind": kind,
            "pct": round(float(s.get("percentage") or 0)), "size": mb * 1e6, "left": left * 1e6,
            "speed": speed, "eta": _secs(s.get("timeleft")) if state == "downloading" else 0,
            "state": state, "why": why, "pos": pos + 1, "raw": s.get("filename") or "",
        })

    # ── torrents ─────────────────────────────────────────────────────────────
    for t in torrents or []:
        did = str(t.get("hash") or "").lower()
        title, sub, poster, quality, kind, inst, pstate, reason = face(did, t.get("name"))
        st = str(t.get("state") or "").lower()
        speed = float(t.get("dlspeed") or 0)
        seeds = int(t.get("num_seeds") or 0)
        known = int(t.get("num_complete") or 0)
        if "paused" in st or "stopped" in st:
            state, why = "paused", "Paused"
        elif st in ("queueddl",):
            state, why = "queued", "Waiting its turn"
        elif st.startswith("checking") or st in ("allocating", "moving"):
            state, why = "importing", "Checking files"
        elif st in ("error", "missingfiles"):
            state, why = "attention", "qBittorrent reports an error with this torrent"
        elif speed > 0:
            state, why = "downloading", ""
        else:
            state = "stalled"
            why = ("Finding the torrent's details" if st == "metadl" else
                   "No seeders" if seeds == 0 and known <= 0 else
                   "Connected to %d seeder%s but nothing is coming" % (seeds, "" if seeds == 1 else "s") if seeds else
                   "No seeders connected")
        if pstate and state != "downloading":
            state, why = pstate, reason
        size = float(t.get("size") or 0)
        eta = int(t.get("eta") or 0)
        items.append({
            "key": "qbit:" + did, "client": "qbit", "id": t.get("hash") or "", "via": "Torrent", "app": inst,
            "title": title, "sub": sub, "poster": poster, "quality": quality, "kind": kind,
            "pct": round(float(t.get("progress") or 0) * 100), "size": size,
            "left": float(t.get("amount_left") or 0), "speed": speed,
            "eta": eta if state == "downloading" and 0 < eta < 8640000 else 0,
            "state": state, "why": why, "pos": 0, "raw": t.get("name") or "",
        })

    # ── things only Radarr/Sonarr still know about (finished, waiting to be filed) ──
    for did, recs in by_id.items():
        if did in used:
            continue
        r = recs[0]
        title, sub, poster, quality, kind = _arr_face(recs)
        pstate, reason = _arr_problem(recs)
        size = float(r.get("size") or 0)
        left = float(r.get("sizeleft") or 0)
        pct = round((1 - left / size) * 100) if size else (100 if r.get("status") == "completed" else 0)
        raw_state = (r.get("status") or "").lower()
        if pstate:
            state, why = pstate, reason
        elif raw_state in ("paused",):
            state, why = "paused", "Paused"
        elif raw_state in ("queued", "delay"):
            state, why = "queued", "Waiting its turn"
        elif raw_state == "completed" or pct >= 100:
            state, why = "importing", "Finished — being filed into the library"
        elif raw_state in ("warning", "failed"):
            state, why = "attention", reason or "The download client reported a problem"
        else:
            state, why = "queued", "Waiting its turn"
        items.append({
            "key": "arr:" + did, "client": "arr", "id": str(r.get("id") or ""), "app": r["_inst"],
            "via": "Usenet" if (r.get("protocol") or "") == "usenet" else "Torrent",
            "title": title, "sub": sub, "poster": poster, "quality": quality, "kind": kind,
            "pct": max(0, min(100, pct)), "size": size, "left": left, "speed": 0, "eta": 0,
            "state": state, "why": why, "pos": 0, "raw": r.get("title") or "",
        })

    items.sort(key=lambda i: (-i["pct"], i["title"].lower()))
    counts = {s: sum(1 for i in items if i["state"] == s) for s in STATES}
    return {"items": items, "counts": counts, "total": len(items),
            "speed": sum(i["speed"] for i in items),
            "left": sum(i["left"] for i in items if i["state"] in ("downloading", "queued", "stalled"))}
