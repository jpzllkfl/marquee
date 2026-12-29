"""Marquee's own record of what was watched, and for how long.

Plex keeps a history table, but it is thin and it is not ours: it holds about
1,800 rows going back a few months, it prunes, and a row carries no watched
duration at all — which is why Studio's watch-time was a guess from the media
type ("a film is about two hours"). It also says nothing about the device, the
app, or whether the server had to transcode.

So Marquee keeps its own. Two things fill it:

  * a one-time BACKFILL of everything Plex still remembers, so the record starts
    with the history that already exists rather than from today; and
  * a LOGGER that watches the live sessions and writes down what actually
    happened — real seconds watched, the device and platform, direct play
    against transcode, and when each play started and stopped, so overlapping
    plays can be counted as concurrent streams.

A backfilled row still has to report some watch time, so it carries an estimate
and is flagged `measured = 0`; anything the logger wrote is `measured = 1`. Every
figure the Studio shows can therefore say how much of it was actually observed,
instead of quietly presenting a guess as a measurement.

This module is only the storage layer, in the same shape as catalog.py: it never
talks to Plex. The polling lives in app.py, which owns the Plex client.
"""
import os
import time
import sqlite3
import threading

# Keep the record on the data volume (MEGAPLEX_DATA) so it survives a container
# rebuild; defaults to this folder for the original single-box install.
_DATA_DIR = os.environ.get("MEGAPLEX_DATA") or os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(_DATA_DIR, "playlog.db")
_lock = threading.Lock()
_conn = None

# A film with no known runtime is counted as this long, an episode as this long. Only ever
# applied to a backfilled row, which is flagged `measured = 0` so the guess stays visible.
EST_MOVIE = 1.95 * 3600
EST_EPISODE = 0.72 * 3600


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
            CREATE TABLE IF NOT EXISTS plays (
              id         INTEGER PRIMARY KEY AUTOINCREMENT,
              started    INTEGER NOT NULL,   -- epoch seconds
              ended      INTEGER,            -- NULL while the play is still open
              account    TEXT,               -- Plex accountID, when there is one
              user       TEXT,               -- display name, as shown in Studio
              rk         TEXT,               -- the episode's or film's ratingKey
              show_rk    TEXT,               -- the series, for an episode
              title      TEXT,               -- the film, or the series
              ep_title   TEXT,
              season     INTEGER,
              episode    INTEGER,
              kind       TEXT,               -- 'movie' | 'episode'
              lib        TEXT,
              seconds    INTEGER DEFAULT 0,  -- watch time: measured, or estimated
              measured   INTEGER DEFAULT 0,  -- 1 when the logger timed it
              duration   INTEGER,            -- the title's runtime, ms
              pos        INTEGER,            -- last view offset, ms
              device     TEXT,               -- "Sam's iPhone"
              platform   TEXT,               -- iOS, tvOS, Chrome, Roku...
              product    TEXT,               -- Plex for iOS, Marquee...
              address    TEXT,
              local      INTEGER,            -- 1 on the LAN
              decision   TEXT,               -- 'direct play' | 'direct stream' | 'transcode'
              quality    TEXT,               -- 4K, 1080p...
              source     TEXT,               -- 'plex-history' | 'session' | 'marquee'
              skey       TEXT                -- session key, while the play is open
            );
            CREATE INDEX IF NOT EXISTS ix_plays_started ON plays(started DESC);
            CREATE INDEX IF NOT EXISTS ix_plays_user    ON plays(user, started DESC);
            CREATE INDEX IF NOT EXISTS ix_plays_rk      ON plays(rk);
            CREATE INDEX IF NOT EXISTS ix_plays_open    ON plays(ended) WHERE ended IS NULL;
            -- One row per (where it came from, what, who, when). Re-running the backfill, or
            -- restarting mid-play, must not double-count a play that is already written down.
            CREATE UNIQUE INDEX IF NOT EXISTS ux_plays_once
              ON plays(source, rk, account, started);
            """
        )
        db.commit()


# ── writing ────────────────────────────────────────────────────────────────────

_FIELDS = ("started", "ended", "account", "user", "rk", "show_rk", "title", "ep_title",
           "season", "episode", "kind", "lib", "seconds", "measured", "duration", "pos",
           "device", "platform", "product", "address", "local", "decision", "quality",
           "source", "skey")


def add(row):
    """Write one play. Returns its id, or None when the row is already there (the unique
    index is what makes the backfill safe to run again and a restart harmless)."""
    vals = [row.get(k) for k in _FIELDS]
    with _lock:
        db = _db()
        try:
            cur = db.execute(
                f"INSERT INTO plays ({','.join(_FIELDS)}) VALUES ({','.join('?' * len(_FIELDS))})",
                vals)
            db.commit()
            return cur.lastrowid
        except sqlite3.IntegrityError:
            return None


def add_many(rows):
    """Bulk insert for the backfill. Returns how many were new."""
    n = 0
    with _lock:
        db = _db()
        for row in rows:
            try:
                db.execute(
                    f"INSERT INTO plays ({','.join(_FIELDS)}) VALUES ({','.join('?' * len(_FIELDS))})",
                    [row.get(k) for k in _FIELDS])
                n += 1
            except sqlite3.IntegrityError:
                pass
        db.commit()
    return n


def update(pid, **cols):
    """Update an open play as it goes along (seconds watched, position, decision)."""
    if not cols:
        return
    sets = ",".join(f"{k}=?" for k in cols)
    with _lock:
        db = _db()
        db.execute(f"UPDATE plays SET {sets} WHERE id=?", list(cols.values()) + [pid])
        db.commit()


def open_plays():
    """Plays with no end time — what the logger thinks is still running."""
    with _lock:
        return [dict(r) for r in _db().execute(
            "SELECT * FROM plays WHERE ended IS NULL ORDER BY started").fetchall()]


def close(pid, ended=None, **cols):
    update(pid, ended=int(ended or time.time()), skey=None, **cols)


def close_all_open(ended=None):
    """Shut any play left open by a crash or a restart, so it can't run forever and swallow
    the concurrency figures. Called once at startup, before the logger takes over."""
    t = int(ended or time.time())
    with _lock:
        db = _db()
        # An open row's last known position is the honest end: a play interrupted by a restart
        # is worth what was watched of it, not the minutes the server spent down.
        n = db.execute(
            "UPDATE plays SET ended = MAX(started + COALESCE(seconds,0), started), skey = NULL "
            "WHERE ended IS NULL AND started < ?", (t - 60,)).rowcount
        db.commit()
    return n


def counts():
    with _lock:
        db = _db()
        r = db.execute("SELECT COUNT(*) n, MIN(started) a, MAX(started) b, "
                       "SUM(measured) m FROM plays").fetchone()
        return {"plays": r["n"] or 0, "first": r["a"], "last": r["b"], "measured": r["m"] or 0}


def clear_source(source):
    """Drop every row from one source. Only used to re-run the Plex import after the way a
    row is built has changed — the logger's own rows are never touched by it."""
    with _lock:
        db = _db()
        n = db.execute("DELETE FROM plays WHERE source=?", (source,)).rowcount
        db.commit()
    return n


def has_backfill():
    with _lock:
        r = _db().execute("SELECT 1 FROM plays WHERE source='plex-history' LIMIT 1").fetchone()
    return r is not None


# ── reading ────────────────────────────────────────────────────────────────────

def _where(since=None, until=None, user=None, kind=None, lib=None, q=None):
    w, p = ["1=1"], []
    if since:
        w.append("started >= ?"); p.append(int(since))
    if until:
        w.append("started < ?"); p.append(int(until))
    if user:
        w.append("user = ?"); p.append(user)
    if kind:
        w.append("kind = ?"); p.append(kind)
    if lib:
        w.append("lib = ?"); p.append(lib)
    if q:
        w.append("(title LIKE ? OR ep_title LIKE ?)"); p += [f"%{q}%", f"%{q}%"]
    return " AND ".join(w), p


def summary(since=None, until=None, user=None):
    w, p = _where(since, until, user)
    with _lock:
        r = _db().execute(
            f"""SELECT COUNT(*) plays, COUNT(DISTINCT user) users,
                       COALESCE(SUM(seconds),0) secs,
                       COALESCE(SUM(CASE WHEN measured=1 THEN seconds ELSE 0 END),0) measured_secs,
                       COALESCE(SUM(kind='movie'),0)    film_plays,
                       COALESCE(SUM(kind='episode'),0)  ep_plays,
                       -- and how much of the library got touched, not just how often
                       COUNT(DISTINCT CASE WHEN kind='movie' THEN rk END) films,
                       COUNT(DISTINCT show_rk) shows
                FROM plays WHERE {w}""", p).fetchone()
    return dict(r)


def group(by, since=None, until=None, user=None, limit=12):
    """Plays and watch time grouped by one column — user, platform, decision, lib, device."""
    if by not in ("user", "platform", "decision", "lib", "device", "product", "kind"):
        return []
    w, p = _where(since, until, user)
    with _lock:
        rows = _db().execute(
            f"""SELECT COALESCE(NULLIF({by},''),'Unknown') k, COUNT(*) plays,
                       COALESCE(SUM(seconds),0) secs, MAX(started) last
                FROM plays WHERE {w} GROUP BY k ORDER BY plays DESC LIMIT ?""",
            p + [limit]).fetchall()
    return [dict(r) for r in rows]


def top_titles(since=None, until=None, user=None, limit=10):
    w, p = _where(since, until, user)
    with _lock:
        rows = _db().execute(
            f"""SELECT title, kind, COUNT(*) plays, COALESCE(SUM(seconds),0) secs,
                       MAX(started) last,
                       COALESCE(MAX(show_rk), MAX(rk)) rk,
                       COUNT(DISTINCT user) users
                FROM plays WHERE {w} AND title <> ''
                GROUP BY title, kind ORDER BY plays DESC, secs DESC LIMIT ?""",
            p + [limit]).fetchall()
    return [dict(r) for r in rows]


def series(since, bucket="day", until=None, user=None):
    """A time series of plays and hours. `bucket` is hour, day or month."""
    fmt = {"hour": "%Y-%m-%d %H", "day": "%Y-%m-%d", "month": "%Y-%m"}.get(bucket, "%Y-%m-%d")
    w, p = _where(since, until, user)
    with _lock:
        rows = _db().execute(
            f"""SELECT strftime('{fmt}', started, 'unixepoch', 'localtime') b,
                       COUNT(*) plays, COALESCE(SUM(seconds),0) secs
                FROM plays WHERE {w} GROUP BY b ORDER BY b""", p).fetchall()
    return {r["b"]: {"plays": r["plays"], "secs": r["secs"]} for r in rows}


def heat(since=None, until=None, user=None):
    """Plays by weekday and hour, local time: 7 rows (Sunday first) of 24 counts. Answers
    "when does this house actually watch" — which the two separate totals never could."""
    w, p = _where(since, until, user)
    grid = [[0] * 24 for _ in range(7)]
    with _lock:
        rows = _db().execute(
            f"""SELECT CAST(strftime('%w', started, 'unixepoch', 'localtime') AS INTEGER) d,
                       CAST(strftime('%H', started, 'unixepoch', 'localtime') AS INTEGER) h,
                       COUNT(*) n
                FROM plays WHERE {w} GROUP BY d, h""", p).fetchall()
    for r in rows:
        if r["d"] is not None and r["h"] is not None:
            grid[r["d"]][r["h"]] = r["n"]
    return grid


def history(limit=60, offset=0, since=None, until=None, user=None, kind=None, lib=None, q=None):
    w, p = _where(since, until, user, kind, lib, q)
    with _lock:
        db = _db()
        total = db.execute(f"SELECT COUNT(*) n FROM plays WHERE {w}", p).fetchone()["n"]
        rows = db.execute(
            f"SELECT * FROM plays WHERE {w} ORDER BY started DESC LIMIT ? OFFSET ?",
            p + [limit, offset]).fetchall()
    return {"total": total, "items": [dict(r) for r in rows]}


def peak_concurrent(since=None, until=None):
    """The most streams running at once, and when. Counted by walking the start and end of
    every play in time order — the one figure that needs both ends of a play, which is why
    Plex's history could never give it."""
    w, p = _where(since, until)
    with _lock:
        rows = _db().execute(
            f"SELECT started, COALESCE(ended, started + COALESCE(seconds,0)) e "
            f"FROM plays WHERE {w}", p).fetchall()
    marks = []
    for r in rows:
        a, b = r["started"], max(r["e"], r["started"] + 60)
        marks.append((a, 1)); marks.append((b, -1))
    marks.sort(key=lambda m: (m[0], -m[1]))
    cur = best = 0
    at = None
    for t, d in marks:
        cur += d
        if cur > best:
            best, at = cur, t
    return {"peak": best, "at": at}


def users(since=None, until=None):
    """Everyone who has watched anything, newest first — the index for the per-user pages."""
    w, p = _where(since, until)
    with _lock:
        rows = _db().execute(
            f"""SELECT COALESCE(NULLIF(user,''),'Unknown') user, COUNT(*) plays,
                       COALESCE(SUM(seconds),0) secs, MAX(started) last, MIN(started) first,
                       COUNT(DISTINCT CASE WHEN kind='movie' THEN rk END) films,
                       COUNT(DISTINCT show_rk) shows
                FROM plays WHERE {w} GROUP BY user ORDER BY secs DESC""", p).fetchall()
    return [dict(r) for r in rows]
