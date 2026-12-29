"""Megaplex configuration.

Precedence (low → high): built-in DEFAULTS → data/config.json → environment.
DATA_DIR defaults to this folder (so the original single-box install is unchanged);
in Docker set MEGAPLEX_DATA=/data to keep config + catalog + artwork on a volume.
"""
import os
import json
import threading

_HERE = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.environ.get("MEGAPLEX_DATA") or _HERE
try:
    os.makedirs(DATA_DIR, exist_ok=True)
except Exception:
    pass
CONFIG_FILE = os.path.join(DATA_DIR, "config.json")
_lock = threading.Lock()

# What a brand-new install starts with. The setup wizard (which writes config.json) and
# environment variables override these; nothing here belongs to any one household.
DEFAULTS = {
    "server_name": "Marquee",
    "plex_url": "http://127.0.0.1:32400",
    "plex_token": "",
    "tmdb_key": "",
    "fanart_key": "",
    "port": 3200,
    "sync_art_to_plex": True,
    "ui_scale": 1.0,               # global font / UI size multiplier (0.85–1.3)
    "hw_transcode": "auto",        # "auto" = use GPU (NVENC/QSV/AMF) when it works, "off" = force x264
    "max_quality": "original",     # cap streamed quality: original | 1080 | 720 | 480
    "fs_scan": True,               # also scan the filesystem for titles Plex missed
    # Read a little from every library disk every 25 seconds, all day, so none is ever asleep
    # when someone presses Play (a sleeping USB disk costs 3-12 seconds). Off = only while
    # someone is using Marquee and for ten minutes after.
    "disks_always_awake": False,
    # Skip Intro / Skip Credits. Marquee finds them itself (server/markers.py). markers_prefer:
    # "own" = Marquee's marker when it is confident (markers_min_conf or better), else Plex's;
    # "plex" = Plex's when it has one, else Marquee's. markers_sweep = slowly work through the
    # whole library in the background (only while nobody is watching). Off by default: without
    # it a season is analysed the first time someone plays an episode of it.
    "markers_prefer": "own",
    "markers_min_conf": 0.7,
    "markers_sweep": False,
    "markers_sweep_films": True,
    # Notifications in the iPhone/iPad app go through Apple's push service. It needs the Apple
    # developer team and app id the app was built with, and a push key from that account: drop
    # the AuthKey_XXXXXXXXXX.p8 file next to config.json (the key id is read from its name).
    # Empty = the app cannot be notified; browsers and Home Screen web apps are unaffected.
    "apns_team_id": "",
    "apns_bundle_id": "",
    "apns_key_id": "",
    "apns_key_file": "",
    "scan_interval_min": 30,       # how often the background library sync runs
    # A server on its own folders (no Plex): look at the library folders every few seconds and
    # read a library as soon as something in it has changed, without waiting for the timer.
    "watch_files": True,
    # Let the owner delete a title's files from its menu. Off until the owner turns it on.
    "allow_delete": False,
    "collapse_collections": True,  # in a library grid, show ONE collection card instead of its member films
    # Smart (rule-based) collections — virtual, auto-updating rails computed from the
    # library. OFF by default: these never touch your real/curated collections, they
    # only appear as extra rows once you turn this on. Rules live in smart_collection_rules.
    "smart_collections": False,
    "smart_collection_rules": [
        {"id": "unwatched-4k", "name": "Unwatched in 4K", "resolution": "4k", "unwatched": True, "on": True},
        {"id": "90s-action", "name": "'90s Action", "genre": "Action", "yearFrom": 1990, "yearTo": 1999, "on": True},
        {"id": "acclaimed", "name": "Critically Acclaimed", "minRating": 8.0, "on": True},
        {"id": "hidden-gems", "name": "Hidden Gems", "minRating": 7.0, "yearTo": 2010, "on": True},
    ],
    # Standalone (no-Plex) media folders to index directly. Each is
    # {"path": "/media/movies", "kind": "movies"}; the scanner TMDB-matches every
    # title folder so it appears and plays without Plex. Empty on a Plex install.
    "media_roots": [],
    # The download stack (all optional). Addresses and keys are settings so any household can
    # point Marquee at its own; an empty address switches that service off, and a new install
    # starts with every one of them off. An empty key on the same machine is read from the
    # service's own config file when Marquee can find it.
    "radarr_url": "", "radarr_key": "",
    "radarr4k_url": "", "radarr4k_key": "",
    "sonarr_url": "", "sonarr_key": "",
    "sonarr4k_url": "", "sonarr4k_key": "",
    "sab_url": "", "sab_key": "",
    "qbit_url": "",
    "jellyseerr_url": "", "jellyseerr_key": "",
    # Where a service keeps its own config file, when it is not in the usual place:
    # {"jellyseerr": "/path/to/settings.json", "radarr": "/path/to/config.xml", ...}.
    "service_config_files": {},
    # New downloads: which Radarr/Sonarr root folder and quality profile to choose when a
    # library has no folder of its own saved (request_roots). arr_root_prefer is the start of
    # a path ("D:" or "/mnt/pool"), arr_profile_prefer a word in the profile's name. Empty =
    # the first root folder that is not a Kids one, and the first profile.
    "arr_root_prefer": "",
    "arr_profile_prefer": "",
    # The name requests are filed under when the owner's profile has none.
    "owner_name": "",
    # Windows: a name and a note for a drive on the Storage page, by drive letter, e.g.
    # {"D": ["Films", "movies"], "E": ["Old disk", "often drops off"]}. The first one listed
    # leads the page. Empty = the volume names Windows reports.
    "known_drives": {},
    # Audiobook library: an <Author>/<Title>/<audio files> folder tree, played by
    # the light chapter player (not the HLS video engine). Empty = no audiobooks.
    "audiobooks_root": "",
    # Ebook library: an <Author>/<Title>/<book>.epub folder tree, read in the
    # in-browser paginated e-reader. Empty = no ebooks.
    "ebooks_root": "",
    # Where a new download is filed, per library: {"movie": {"movies": "D:\\Movies", ...},
    # "tv": {...}}. Nothing saved for a library = that library's own first folder.
    "request_roots": {},
    # ThePosterDB (optional) — to auto-pull TPDb poster/background SETS by TMDB id in the art
    # browser. Either paste a session cookie, OR set tpdb_user/tpdb_pass and the server logs
    # in itself (more reliable). Without either, paste-a-set-link still works.
    "tpdb_cookie": "",
    "tpdb_user": "",
    "tpdb_pass": "",
    # In-app updates: each install checks this address for the latest published build and can
    # pull it in-app (Studio → Software Update). The default is the project's public releases;
    # empty = never check.
    "update_manifest_url": "https://github.com/jpzllkfl/marquee/releases/latest/download/latest.json",
    # True only on an install that cuts releases: shows the "Publish update" control.
    "update_publisher": False,
    # library kind -> [[plex_section_key, media_type], ...]
    "sections": {
        "movies": [["1", "movie"]],
        "comedy": [["5", "movie"]],
        "documentaries": [["6", "movie"]],
        "sports": [["8", "movie"]],
        "shows": [["2", "show"]],
        "anime": [["7", "show"]],
        "kids": [["3", "movie"], ["4", "show"]],
        "kidsmovies": [["3", "movie"]],
        "kidstv": [["4", "show"]],
    },
}

# Which env var overrides each scalar setting.
_ENV = {
    "plex_url": "MEGAPLEX_PLEX_URL",
    "plex_token": "MEGAPLEX_PLEX_TOKEN",
    "tmdb_key": "MEGAPLEX_TMDB_KEY",
    "fanart_key": "MEGAPLEX_FANART_KEY",
    "port": "MEGAPLEX_PORT",
    "server_name": "MEGAPLEX_NAME",
    "sync_art_to_plex": "MEGAPLEX_SYNC_ART",
    "ui_scale": "MEGAPLEX_UI_SCALE",
    "hw_transcode": "MEGAPLEX_HW_TRANSCODE",
    "max_quality": "MEGAPLEX_MAX_QUALITY",
    "fs_scan": "MEGAPLEX_FS_SCAN",
    "scan_interval_min": "MEGAPLEX_SCAN_INTERVAL",
}

# Keys a client is allowed to write through the settings API (never the API keys of
# other people's services by accident, etc. — an explicit allowlist).
WRITABLE = {"server_name", "plex_url", "plex_token", "tmdb_key", "fanart_key",
            "sync_art_to_plex", "ui_scale", "sections", "media_roots", "audiobooks_root", "ebooks_root",
            "tpdb_cookie", "tpdb_user", "tpdb_pass", "update_manifest_url", "update_publisher",
            "hw_transcode", "max_quality", "fs_scan", "scan_interval_min", "collapse_collections",
            "smart_collections", "smart_collection_rules", "disks_always_awake"}
SECRET_KEYS = {"plex_token", "tmdb_key", "fanart_key", "tpdb_cookie", "tpdb_pass"}  # masked when read back
WRITABLE |= {"markers_prefer", "markers_min_conf", "markers_sweep", "markers_sweep_films"}
# switches the screens offer that were being dropped on save, and library display names
WRITABLE |= {"subgen", "vision_scan", "show_scan", "library_names", "request_roots"}
# playback languages, backups, and how the server is reached
WRITABLE |= {"audio_lang", "sub_lang", "sub_mode", "backup_daily", "backup_keep", "public_url", "port"}
# stand-alone servers: notice new files without waiting for the timer, and allow deleting files
WRITABLE |= {"watch_files", "allow_delete"}

SERVICE_KEYS = ("radarr", "radarr4k", "sonarr", "sonarr4k", "sab", "qbit", "jellyseerr")
WRITABLE |= {k + "_url" for k in SERVICE_KEYS} | {k + "_key" for k in SERVICE_KEYS if k != "qbit"}
SECRET_KEYS |= {k + "_key" for k in SERVICE_KEYS if k != "qbit"}

_cache = None


def _coerce(key, val):
    if key == "port":
        try:
            return int(val)
        except Exception:
            return None
    if key == "sync_art_to_plex":
        return str(val).strip().lower() in ("1", "true", "yes", "on")
    if key == "ui_scale":
        try:
            return float(val)
        except Exception:
            return None
    if key in ("fs_scan", "collapse_collections", "disks_always_awake", "watch_files", "allow_delete"):
        return str(val).strip().lower() in ("1", "true", "yes", "on")
    if key == "scan_interval_min":
        try:
            return max(5, int(val))
        except Exception:
            return None
    return val


def reload():
    global _cache
    cfg = json.loads(json.dumps(DEFAULTS))  # deep copy
    try:
        with open(CONFIG_FILE, encoding="utf-8") as f:
            disk = json.load(f)
            if isinstance(disk, dict):
                cfg.update(disk)
    except Exception:
        pass
    for key, env in _ENV.items():
        raw = os.environ.get(env)
        if raw is not None:
            cv = _coerce(key, raw)
            if cv is not None:
                cfg[key] = cv
    _cache = cfg
    return cfg


def values():
    return _cache if _cache is not None else reload()


def get(key, default=None):
    return values().get(key, default)


def update(patch):
    """Merge a patch into config.json (only WRITABLE keys) and reload."""
    clean = {k: v for k, v in patch.items() if k in WRITABLE}
    if "port" in clean:                              # a port must be a usable number, or it is left alone
        try:
            p = int(clean["port"])
            if not 1024 <= p <= 65535:
                raise ValueError
            clean["port"] = p
        except Exception:
            clean.pop("port")
    if "backup_keep" in clean:
        try:
            clean["backup_keep"] = max(1, min(60, int(clean["backup_keep"])))
        except Exception:
            clean.pop("backup_keep")
    if "sub_mode" in clean and clean["sub_mode"] not in ("off", "foreign", "always"):
        clean.pop("sub_mode")
    for k in list(clean):                            # addresses: trimmed, no trailing slash, http(s) only
        if k.endswith("_url") and k[:-4] in SERVICE_KEYS:
            v = str(clean[k] or "").strip().rstrip("/")
            if v and not v.lower().startswith(("http://", "https://")):
                v = "http://" + v
            clean[k] = v
        if k.endswith("_key") and k[:-4] in SERVICE_KEYS and not isinstance(clean[k], str):
            clean.pop(k)                             # a masked true/false read back is not a key
    with _lock:
        disk = {}
        try:
            with open(CONFIG_FILE, encoding="utf-8") as f:
                d = json.load(f)
                if isinstance(d, dict):
                    disk = d
        except Exception:
            pass
        disk.update(clean)
        try:
            with open(CONFIG_FILE, "w", encoding="utf-8") as f:
                json.dump(disk, f, indent=2)
        except Exception:
            pass
    return reload()


def kinds():
    """sections -> the KINDS shape app.py uses (tuples, not lists)."""
    return {k: [tuple(x) for x in v] for k, v in (get("sections") or {}).items()}


def is_setup():
    """True once a deployer has saved their own config (vs. shipping defaults)."""
    try:
        return os.path.exists(CONFIG_FILE)
    except Exception:
        return False


def public():
    """Config for the client — secrets masked to a set/unset flag."""
    out = dict(values())
    for k in SECRET_KEYS:
        out[k] = bool(out.get(k))  # never send the actual key to the browser
    out["is_setup"] = is_setup()
    out["data_dir"] = DATA_DIR
    return out
