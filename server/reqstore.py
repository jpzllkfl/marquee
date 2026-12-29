"""Marquee's own request book.

Until now a request was a Jellyseerr request: Marquee posted it to :5055 and read the queue
back. That works, but it means two user lists (Jellyseerr's and Marquee's PIN members), two
things to keep running, and nothing to show when Jellyseerr is down.

So Marquee keeps its own book. A request here belongs to a Marquee member, carries the
seasons they asked for, and knows what happened to it — waiting, approved, turned down, or
already on the shelf. Jellyseerr stays running alongside and the two are mirrored in both
directions (see app.py): anything raised here is echoed to Jellyseerr, and anything raised
there is imported so one queue shows everything.

Storage only, in the same shape as catalog.py and playlog.py: this module never talks to
Plex, Jellyseerr, Radarr or Sonarr.
"""
import os
import json
import time
import sqlite3
import threading

_DATA_DIR = os.environ.get("MEGAPLEX_DATA") or os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(_DATA_DIR, "requests.db")
_lock = threading.Lock()
_conn = None

PENDING, APPROVED, DECLINED, AVAILABLE, FAILED = (
    "pending", "approved", "declined", "available", "failed")
OPEN_STATES = (PENDING, APPROVED)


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
            CREATE TABLE IF NOT EXISTS requests (
              id        INTEGER PRIMARY KEY AUTOINCREMENT,
              created   INTEGER NOT NULL,
              updated   INTEGER,
              tmdb      INTEGER NOT NULL,
              kind      TEXT NOT NULL,        -- 'movie' | 'tv'
              title     TEXT,
              year      INTEGER,
              poster    TEXT,
              backdrop  TEXT,
              overview  TEXT,
              seasons   TEXT,                 -- JSON list of season numbers; empty = all of it
              is4k      INTEGER DEFAULT 0,
              profile   TEXT,                 -- the Marquee member's profile id
              user      TEXT,                 -- their name, as Studio shows it
              status    TEXT NOT NULL,        -- pending|approved|declined|available|failed
              note      TEXT,                 -- why it was turned down, or what went wrong
              decided   INTEGER,
              decided_by TEXT,
              arr_status TEXT,                -- what Radarr/Sonarr said when it was sent on
              rk        TEXT,                 -- Plex ratingKey once it lands
              jsr_id    INTEGER               -- the mirrored Jellyseerr request
            );
            CREATE INDEX IF NOT EXISTS ix_req_status  ON requests(status, created DESC);
            CREATE INDEX IF NOT EXISTS ix_req_user    ON requests(user, created DESC);
            CREATE INDEX IF NOT EXISTS ix_req_tmdb    ON requests(tmdb, kind);
            CREATE UNIQUE INDEX IF NOT EXISTS ux_req_jsr ON requests(jsr_id)
              WHERE jsr_id IS NOT NULL;
            -- The same title cannot be waiting twice. A declined or delivered one may be asked
            -- for again, which is why this only covers the states that are still live.
            CREATE UNIQUE INDEX IF NOT EXISTS ux_req_open ON requests(tmdb, kind, is4k)
              WHERE status IN ('pending','approved');
            """
        )
        db.commit()


_COLS = ("created", "updated", "tmdb", "kind", "title", "year", "poster", "backdrop", "overview",
         "seasons", "is4k", "profile", "user", "status", "note", "decided", "decided_by",
         "arr_status", "rk", "jsr_id")


def _out(r):
    if r is None:
        return None
    d = dict(r)
    try:
        d["seasons"] = json.loads(d.get("seasons") or "[]")
    except Exception:
        d["seasons"] = []
    d["is4k"] = bool(d.get("is4k"))
    return d


def create(**row):
    """Add a request. Returns (record, created?) — when the title is already waiting, the
    existing record comes back untouched rather than a second copy of it."""
    row.setdefault("created", int(time.time()))
    row["updated"] = int(time.time())
    row.setdefault("status", PENDING)
    if isinstance(row.get("seasons"), (list, tuple)):
        row["seasons"] = json.dumps(sorted(int(s) for s in row["seasons"]))
    vals = [row.get(k) for k in _COLS]
    with _lock:
        db = _db()
        try:
            cur = db.execute(
                f"INSERT INTO requests ({','.join(_COLS)}) VALUES ({','.join('?' * len(_COLS))})",
                vals)
            db.commit()
            rid = cur.lastrowid
        except sqlite3.IntegrityError:
            rid = None
    if rid is None:
        return open_for(row["tmdb"], row["kind"], row.get("is4k")), False
    return get(rid), True


def get(rid):
    with _lock:
        return _out(_db().execute("SELECT * FROM requests WHERE id=?", (rid,)).fetchone())


def by_jsr(jsr_id):
    with _lock:
        return _out(_db().execute("SELECT * FROM requests WHERE jsr_id=?", (jsr_id,)).fetchone())


def open_for(tmdb, kind, is4k=False):
    """The live request for this title, if there is one."""
    with _lock:
        return _out(_db().execute(
            "SELECT * FROM requests WHERE tmdb=? AND kind=? AND is4k=? AND status IN (?,?) "
            "ORDER BY created DESC LIMIT 1",
            (int(tmdb), kind, 1 if is4k else 0, PENDING, APPROVED)).fetchone())


def latest_for(tmdb, kind):
    """The most recent request for a title whatever its state — so a page can say
    "you asked for this, and it was turned down" instead of offering it again blankly."""
    with _lock:
        return _out(_db().execute(
            "SELECT * FROM requests WHERE tmdb=? AND kind=? ORDER BY created DESC LIMIT 1",
            (int(tmdb), kind)).fetchone())


def update(rid, **cols):
    if not cols:
        return get(rid)
    if isinstance(cols.get("seasons"), (list, tuple)):
        cols["seasons"] = json.dumps(sorted(int(s) for s in cols["seasons"]))
    cols["updated"] = int(time.time())
    sets = ",".join(f"{k}=?" for k in cols)
    with _lock:
        db = _db()
        db.execute(f"UPDATE requests SET {sets} WHERE id=?", list(cols.values()) + [rid])
        db.commit()
    return get(rid)


def delete(rid):
    with _lock:
        db = _db()
        db.execute("DELETE FROM requests WHERE id=?", (rid,))
        db.commit()


def listing(status=None, user=None, kind=None, q=None, limit=60, offset=0):
    w, p = ["1=1"], []
    if status:
        if status == "open":
            w.append("status IN (?,?)"); p += [PENDING, APPROVED]
        else:
            w.append("status = ?"); p.append(status)
    if user:                                    # one name, or a person's several names
        names = [user] if isinstance(user, str) else [n for n in user if n]
        w.append("user IN (%s)" % ",".join("?" * len(names))); p += names
    if kind:
        w.append("kind = ?"); p.append(kind)
    if q:
        w.append("title LIKE ?"); p.append(f"%{q}%")
    where = " AND ".join(w)
    with _lock:
        db = _db()
        total = db.execute(f"SELECT COUNT(*) n FROM requests WHERE {where}", p).fetchone()["n"]
        rows = db.execute(
            # waiting first, then newest: a request nobody has answered must never scroll away
            f"SELECT * FROM requests WHERE {where} "
            f"ORDER BY (status='pending') DESC, created DESC LIMIT ? OFFSET ?",
            p + [limit, offset]).fetchall()
    return {"total": total, "items": [_out(r) for r in rows]}


def counts():
    with _lock:
        rows = _db().execute(
            "SELECT status, COUNT(*) n FROM requests GROUP BY status").fetchall()
    d = {r["status"]: r["n"] for r in rows}
    d["pending"] = d.get(PENDING, 0)
    d["total"] = sum(v for k, v in d.items() if k != "total" and k != "pending") or 0
    return d


def by_user(since=None):
    """Per-member totals, for the Studio people view and for quota checks."""
    w, p = ("created >= ?", [int(since)]) if since else ("1=1", [])
    with _lock:
        rows = _db().execute(
            f"""SELECT COALESCE(NULLIF(user,''),'Someone') user, COUNT(*) total,
                       SUM(status='pending')   pending,
                       SUM(status='approved')  approved,
                       SUM(status='declined')  declined,
                       SUM(status='available') available,
                       MAX(created) last
                FROM requests WHERE {w} GROUP BY user ORDER BY total DESC""", p).fetchall()
    return [dict(r) for r in rows]


def count_since(user, since):
    with _lock:
        r = _db().execute(
            "SELECT COUNT(*) n FROM requests WHERE user=? AND created >= ? AND status <> ?",
            (user, int(since), DECLINED)).fetchone()
    return r["n"] or 0


def open_requests():
    """Everything still in flight — what the watcher re-checks for availability."""
    with _lock:
        rows = _db().execute(
            "SELECT * FROM requests WHERE status IN (?,?) ORDER BY created", OPEN_STATES).fetchall()
    return [_out(r) for r in rows]
