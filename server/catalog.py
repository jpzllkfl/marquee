"""Megaplex's own library catalog — a local SQLite index of everything you own.

Phase A1 of moving Megaplex off a live Plex dependency: a background job
(in app.py) snapshots the whole Plex library into this DB, INCLUDING the current
poster/backdrop/logo for each title, so every artwork choice is preserved. This
module is only the storage layer — it is additive and never touches Plex or any
existing endpoint. Reads get pointed here in phase A2.
"""
import os
import json
import time
import sqlite3
import threading

# Keep the index on the data volume (MEGAPLEX_DATA) so it persists across container
# rebuilds; defaults to this folder for the original single-box install.
_DATA_DIR = os.environ.get("MEGAPLEX_DATA") or os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(_DATA_DIR, "catalog.db")
_lock = threading.Lock()
_conn = None


def _db():
    global _conn
    if _conn is None:
        _conn = sqlite3.connect(DB_PATH, check_same_thread=False)
        _conn.row_factory = sqlite3.Row
        _conn.execute("PRAGMA journal_mode=WAL")
        _conn.execute("PRAGMA synchronous=NORMAL")
    return _conn


def init():
    with _lock:
        db = _db()
        db.executescript(
            """
            CREATE TABLE IF NOT EXISTS items (
              rk            TEXT PRIMARY KEY,
              section       TEXT,
              kind          TEXT,          -- 'movie' | 'show'
              title         TEXT,
              sort_title    TEXT,
              year          INTEGER,
              air           TEXT,          -- originallyAvailableAt (release/first-air date)
              tmdb          TEXT,
              imdb          TEXT,
              tvdb          TEXT,
              summary       TEXT,
              rating        REAL,
              content_rating TEXT,
              duration      INTEGER,
              added_at      INTEGER,
              poster        TEXT,          -- proxied art URL as the UI already uses it
              art           TEXT,
              has_logo      INTEGER DEFAULT 0,
              file          TEXT,          -- on-disk path (for direct playback / drive audit)
              drive         TEXT,          -- drive letter, for flaky-drive tracking
              container     TEXT,
              video_codec   TEXT,
              resolution    TEXT,
              extra         TEXT,          -- json blob for ratings[], genres[], etc.
              updated_at    INTEGER
            );
            CREATE INDEX IF NOT EXISTS idx_items_kind    ON items(kind);
            CREATE INDEX IF NOT EXISTS idx_items_tmdb    ON items(tmdb);
            CREATE INDEX IF NOT EXISTS idx_items_section ON items(section);
            CREATE INDEX IF NOT EXISTS idx_items_sort    ON items(sort_title);
            CREATE INDEX IF NOT EXISTS idx_items_year    ON items(year);
            CREATE INDEX IF NOT EXISTS idx_items_added   ON items(added_at);
            CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
            CREATE TABLE IF NOT EXISTS collections (
              rk         TEXT PRIMARY KEY,
              section    TEXT,
              kind       TEXT,          -- 'movie' | 'show' (of the collection's library)
              title      TEXT,
              count      INTEGER,
              poster     TEXT,
              art        TEXT,
              members    TEXT,          -- json array of member item rks, in Plex order
              updated_at INTEGER
            );
            CREATE INDEX IF NOT EXISTS idx_coll_section ON collections(section);
            CREATE TABLE IF NOT EXISTS episodes (
              id        TEXT PRIMARY KEY,   -- fs-ep-<hash of the path>
              show_rk   TEXT,               -- the show it belongs to (a Plex show or an fs-tv- one)
              season    INTEGER,
              episode   INTEGER,
              title     TEXT,
              summary   TEXT,
              air       TEXT,
              still     TEXT,
              duration  INTEGER,            -- milliseconds
              file      TEXT,
              size      INTEGER,
              added_at  INTEGER,
              updated_at INTEGER
            );
            CREATE INDEX IF NOT EXISTS idx_ep_show ON episodes(show_rk);
            """
        )
        db.commit()


_COLS = ("rk", "section", "kind", "title", "sort_title", "year", "air", "tmdb", "imdb",
         "tvdb", "summary", "rating", "content_rating", "duration", "added_at", "poster",
         "art", "has_logo", "file", "drive", "container", "video_codec", "resolution", "extra")


def upsert(rows):
    """Insert/replace a batch of item dicts (keys = subset of _COLS)."""
    if not rows:
        return 0
    now = int(time.time())
    payload = []
    for r in rows:
        rec = {k: r.get(k) for k in _COLS}
        if isinstance(rec.get("extra"), (dict, list)):
            rec["extra"] = json.dumps(rec["extra"], ensure_ascii=False)
        rec["updated_at"] = now
        payload.append(rec)
    cols = _COLS + ("updated_at",)
    sql = f"INSERT OR REPLACE INTO items ({','.join(cols)}) VALUES ({','.join('?' * len(cols))})"
    with _lock:
        db = _db()
        db.executemany(sql, [[p[c] for c in cols] for p in payload])
        db.commit()
    return len(payload)


def prune(keep_rks, section=None):
    """Drop rows whose rk is no longer present (removed titles), optionally scoped
    to one section so a partial/failed section snapshot never wipes the catalog."""
    keep = set(map(str, keep_rks))
    with _lock:
        db = _db()
        q = "SELECT rk FROM items" + (" WHERE section=?" if section else "")
        have = {row["rk"] for row in db.execute(q, (section,) if section else ())}
        # never prune filesystem-scanned items here — they aren't Plex-managed
        dead = [rk for rk in have if rk not in keep and not str(rk).startswith("fs-")]
        if dead:
            db.executemany("DELETE FROM items WHERE rk=?", [(rk,) for rk in dead])
            db.commit()
    return len(dead)


def delete(rk):
    with _lock:
        db = _db()
        db.execute("DELETE FROM items WHERE rk=?", (str(rk),))
        db.commit()


def delete_show(rk):
    """A scanned show and its episodes (index rows only; files are never touched)."""
    with _lock:
        db = _db()
        db.execute("DELETE FROM episodes WHERE show_rk=?", (str(rk),))
        db.execute("DELETE FROM items WHERE rk=?", (str(rk),))
        db.commit()


def get(rk):
    with _lock:
        row = _db().execute("SELECT * FROM items WHERE rk=?", (str(rk),)).fetchone()
    if row is None and str(rk).startswith("fs-ep-"):
        return episode_as_item(rk)
    return _row(row) if row else None


_EP_COLS = ("id", "show_rk", "season", "episode", "title", "summary", "air", "still",
            "duration", "file", "size", "added_at")


def replace_episodes(rows, scanned_roots):
    """Store the episodes a folder scan found. Anything stored earlier under a folder that
    was scanned this time and was not found again is dropped; episodes under a folder that
    was unreachable (a drive that fell off) are kept as they were."""
    now = int(time.time())
    roots = [r.rstrip("\\/").lower() + sep for r in scanned_roots for sep in ("\\", "/")]
    keep = {r["id"] for r in rows}
    with _lock:
        db = _db()
        dead = [e["id"] for e in db.execute("SELECT id, file FROM episodes")
                if e["id"] not in keep and any((e["file"] or "").lower().startswith(r) for r in roots)]
        if dead:
            db.executemany("DELETE FROM episodes WHERE id=?", [(i,) for i in dead])
        cols = _EP_COLS + ("updated_at",)
        db.executemany(
            f"INSERT OR REPLACE INTO episodes ({','.join(cols)}) VALUES ({','.join('?' * len(cols))})",
            [[r.get(c) for c in _EP_COLS] + [now] for r in rows])
        db.commit()
    return len(dead)


def delete_episodes(ids):
    """Forget these scanned episodes (index rows only)."""
    ids = [(str(i),) for i in ids]
    if not ids:
        return 0
    with _lock:
        db = _db()
        db.executemany("DELETE FROM episodes WHERE id=?", ids)
        db.commit()
    return len(ids)


def episode_files():
    """The file of every scanned episode, lower-cased: what a scan already knows."""
    with _lock:
        return {(r[0] or "").lower() for r in _db().execute("SELECT file FROM episodes")}


def delete_episodes_under(root):
    """Forget every scanned episode whose file sits under a folder. Files are not touched."""
    base = root.rstrip("\\/").lower()
    with _lock:
        db = _db()
        dead = [e["id"] for e in db.execute("SELECT id, file FROM episodes")
                if (e["file"] or "").lower().startswith((base + "\\", base + "/"))]
        if dead:
            db.executemany("DELETE FROM episodes WHERE id=?", [(i,) for i in dead])
            db.commit()
    return len(dead)


def show_episodes(show_rk):
    with _lock:
        rows = _db().execute("SELECT * FROM episodes WHERE show_rk=? ORDER BY season, episode",
                             (str(show_rk),)).fetchall()
    return [dict(r) for r in rows]


def episodes_added_since(ts):
    with _lock:
        rows = _db().execute("SELECT * FROM episodes WHERE added_at > ? ORDER BY added_at LIMIT 400", (int(ts),)).fetchall()
    return [dict(r) for r in rows]


def episodes_newest(limit=60):
    """The episodes added most recently, newest first."""
    with _lock:
        rows = _db().execute("SELECT * FROM episodes ORDER BY added_at DESC LIMIT ?", (int(limit),)).fetchall()
    return [dict(r) for r in rows]


def get_episode(ep_id):
    with _lock:
        row = _db().execute("SELECT * FROM episodes WHERE id=?", (str(ep_id),)).fetchone()
    return dict(row) if row else None


def episodes_count():
    with _lock:
        return _db().execute("SELECT COUNT(*) FROM episodes").fetchone()[0]


def episode_show_counts():
    with _lock:
        return {r[0]: r[1] for r in _db().execute("SELECT show_rk, COUNT(*) FROM episodes GROUP BY show_rk")}


def episode_as_item(ep_id):
    """One scanned episode in the shape of an item row, so code that asks for a
    filesystem title by id (the player, resume, Continue Watching) finds it."""
    e = get_episode(ep_id)
    if not e:
        return None
    with _lock:
        srow = _db().execute("SELECT * FROM items WHERE rk=?", (str(e["show_rk"]),)).fetchone()
    show = _row(srow) if srow else {}
    f = e.get("file") or ""
    return {"rk": e["id"], "kind": "episode", "section": show.get("section"),
            "title": e.get("title") or f"Episode {e['episode']}", "show_title": show.get("title"),
            "show_rk": e["show_rk"], "season": e["season"], "episode": e["episode"],
            "summary": e.get("summary") or "", "air": e.get("air") or "",
            "year": int(e["air"][:4]) if (e.get("air") or "")[:4].isdigit() else None,
            "duration": e.get("duration") or 0, "still": e.get("still"),
            "poster": show.get("poster"), "art": show.get("art"), "tmdb": show.get("tmdb"),
            "content_rating": show.get("content_rating"),
            "file": f, "drive": f[:2] if len(f) > 1 and f[1] == ":" else None,
            "added_at": e.get("added_at"), "extra": {"source": "fs"}}


def count(kind=None):
    with _lock:
        if kind:
            return _db().execute("SELECT COUNT(*) FROM items WHERE kind=?", (kind,)).fetchone()[0]
        return _db().execute("SELECT COUNT(*) FROM items").fetchone()[0]


def all_items(kind=None):
    with _lock:
        q = "SELECT * FROM items" + (" WHERE kind=?" if kind else "")
        rows = _db().execute(q, (kind,) if kind else ()).fetchall()
    return [_row(r) for r in rows]


def update_fields(rk, **fields):
    """Partial update of one item's columns (unlike upsert, which replaces the row)."""
    fields = {k: v for k, v in fields.items() if k in _COLS}
    if not fields:
        return
    fields["updated_at"] = int(time.time())
    sets = ",".join(f"{k}=?" for k in fields)
    with _lock:
        db = _db()
        db.execute(f"UPDATE items SET {sets} WHERE rk=?", list(fields.values()) + [str(rk)])
        db.commit()


def by_sections(sections):
    if not sections:
        return []
    qs = ",".join("?" * len(sections))
    with _lock:
        rows = _db().execute(f"SELECT * FROM items WHERE section IN ({qs})",
                             tuple(str(s) for s in sections)).fetchall()
    return [_row(r) for r in rows]


def set_meta(key, value):
    with _lock:
        db = _db()
        db.execute("INSERT OR REPLACE INTO meta (key,value) VALUES (?,?)", (key, json.dumps(value)))
        db.commit()


def get_meta(key, default=None):
    with _lock:
        row = _db().execute("SELECT value FROM meta WHERE key=?", (key,)).fetchone()
    return json.loads(row["value"]) if row else default


_COLL_COLS = ("rk", "section", "kind", "title", "count", "poster", "art", "members")


def upsert_collections(rows):
    if not rows:
        return 0
    now = int(time.time())
    payload = []
    for r in rows:
        rec = {k: r.get(k) for k in _COLL_COLS}
        if isinstance(rec.get("members"), (list, dict)):
            rec["members"] = json.dumps(rec["members"])
        rec["updated_at"] = now
        payload.append(rec)
    cols = _COLL_COLS + ("updated_at",)
    sql = f"INSERT OR REPLACE INTO collections ({','.join(cols)}) VALUES ({','.join('?' * len(cols))})"
    with _lock:
        db = _db()
        db.executemany(sql, [[p[c] for c in cols] for p in payload])
        db.commit()
    return len(payload)


def prune_collections(keep_rks, section=None):
    keep = set(map(str, keep_rks))
    with _lock:
        db = _db()
        q = "SELECT rk FROM collections" + (" WHERE section=?" if section else "")
        have = {row["rk"] for row in db.execute(q, (section,) if section else ())}
        # never prune Marquee-native auto-collections here — they aren't Plex-managed
        dead = [rk for rk in have if rk not in keep and not str(rk).startswith(("auto-", "mc-"))]
        if dead:
            db.executemany("DELETE FROM collections WHERE rk=?", [(rk,) for rk in dead])
            db.commit()
    return len(dead)


def delete_collections_prefix(prefix):
    """Remove all collections whose rk starts with `prefix` (e.g. 'auto-'), so an
    auto-collection rebuild starts clean."""
    with _lock:
        db = _db()
        db.execute("DELETE FROM collections WHERE rk LIKE ?", (prefix + "%",))
        db.commit()


def delete_collection(rk):
    with _lock:
        db = _db()
        db.execute("DELETE FROM collections WHERE rk=?", (str(rk),))
        db.commit()


def all_collections(section=None):
    with _lock:
        q = "SELECT * FROM collections" + (" WHERE section=?" if section else "")
        rows = _db().execute(q, (section,) if section else ()).fetchall()
    return [_coll_row(r) for r in rows]


def get_collection(rk):
    with _lock:
        row = _db().execute("SELECT * FROM collections WHERE rk=?", (str(rk),)).fetchone()
    return _coll_row(row) if row else None


def collections_count():
    with _lock:
        return _db().execute("SELECT COUNT(*) FROM collections").fetchone()[0]


def _coll_row(r):
    if not r:
        return None
    d = dict(r)
    try:
        d["members"] = json.loads(d["members"]) if d.get("members") else []
    except Exception:
        d["members"] = []
    return d


def stats():
    return {"movies": count("movie"), "shows": count("show"), "total": count(),
            "collections": collections_count(),
            "last_snapshot": get_meta("last_snapshot"), "db": DB_PATH,
            "size_mb": round(os.path.getsize(DB_PATH) / 1e6, 2) if os.path.exists(DB_PATH) else 0}


def _row(r):
    d = dict(r)
    if d.get("extra"):
        try:
            d["extra"] = json.loads(d["extra"])
        except Exception:
            d["extra"] = None
    return d
