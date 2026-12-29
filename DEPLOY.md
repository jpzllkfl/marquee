# Running your own Marquee server

This guide takes you from nothing to a working server, then covers the things you will
want afterwards: remote access, the apps, backups and updates.

- [What you need](#what-you-need)
- [Install with Docker](#install-with-docker)
- [Install without Docker](#install-without-docker)
- [First run](#first-run)
- [Making it yours](#making-it-yours)
- [How to name your folders](#how-to-name-your-folders)
- [Where your files must be visible](#where-your-files-must-be-visible)
- [Your data and backups](#your-data-and-backups)
- [Graphics-card video conversion](#graphics-card-video-conversion)
- [Reaching it from outside your home](#reaching-it-from-outside-your-home)
- [The apps](#the-apps)
- [Optional extras](#optional-extras)
- [Updating](#updating)
- [Settings you can pass in](#settings-you-can-pass-in)
- [When something is wrong](#when-something-is-wrong)

---

## What you need

- A computer that stays on, with your media on it or reachable from it. Windows, Linux
  and macOS all work. 4 GB of memory is enough; a graphics card helps when several
  people watch at once.
- Your media files.
- A free **TMDB key** ([get one here](https://www.themoviedb.org/settings/api)). Marquee
  uses it to recognise titles and fetch posters, descriptions and cast. Without it a
  library made from folders cannot be matched.
- Optional: a free **fanart.tv key** ([get one here](https://fanart.tv/get-an-api-key/))
  for clean title logos.
- Optional: a **Plex** server and its token
  ([how to find it](https://support.plex.tv/articles/204059436-finding-an-authentication-token-x-plex-token/)),
  if you want Marquee to read your existing Plex library and watch history.

---

## Install with Docker

This is the easiest way on Linux, a NAS, or any machine that already runs Docker.

### The ready-made image

Each release is published as `ghcr.io/jpzllkfl/marquee-server` (tags `latest` and the
version number, for Intel/AMD and ARM). Nothing to download or build first.

With one command (change the two folders on the left of each `:`):

```bash
docker run -d --name marquee --restart unless-stopped \
  -p 3200:3200 \
  -v /path/to/marquee-data:/data \
  -v /path/to/your/media:/media:ro \
  ghcr.io/jpzllkfl/marquee-server:latest
```

Or as a `docker-compose.yml` of your own:

```yaml
services:
  marquee:
    image: ghcr.io/jpzllkfl/marquee-server:latest
    container_name: marquee
    restart: unless-stopped
    ports:
      - "3200:3200"
    volumes:
      - ./data:/data                    # Marquee's own files. Keep this.
      - /path/to/your/media:/media:ro   # <- your media, read-only
```

```bash
docker compose up -d
```

Keep `restart: unless-stopped` (or `--restart unless-stopped`): updating from inside
the app stops the container for a moment and relies on Docker to start it again.

Media in several places? Add one line per folder, each under `/media`
(`/mnt/disk2/shows:/media/shows:ro`). On the set-up screens you then choose
`/media/...` paths.

The ready-made image leaves out the large packages that write subtitles and find
scenes to skip by themselves (see [Optional extras](#optional-extras)).

### Building it from the source

```bash
git clone https://github.com/jpzllkfl/marquee.git
cd marquee
```

Open `docker-compose.yml` and change one line, the folder your media is in:

```yaml
    volumes:
      - ./data:/data                    # Marquee's own files. Keep this.
      - /path/to/your/media:/media:ro   # <- your media, read-only
```

Then start it:

```bash
docker compose up -d --build
```

The first build takes a few minutes.

Either way, when it is running open `http://YOUR-SERVER:3200`.

---

## Install without Docker

Use this on a Windows PC, or anywhere you would rather run it directly.

You need **Python 3.10 or newer**, **Node 20 or newer**, **git** and **ffmpeg**.

```bash
git clone https://github.com/jpzllkfl/marquee.git
cd marquee

pip install -r server/requirements.txt
npm ci
npm run build

python server/app.py
```

Then open `http://localhost:3200`.

**ffmpeg.** On Linux and macOS install it from your package manager (`apt install
ffmpeg`, `brew install ffmpeg`). On Windows either put `ffmpeg.exe` and `ffprobe.exe`
on the PATH, or drop them into `server/bin/` and Marquee will use those.

**Starting it with the computer.**

- *Windows:* create a Scheduled Task that runs `pythonw.exe app.py` in the `server`
  folder "At log on" (or "At startup"), set to restart on failure.
- *Linux:* a systemd unit:

  ```ini
  [Unit]
  Description=Marquee
  After=network-online.target

  [Service]
  WorkingDirectory=/opt/marquee/server
  ExecStart=/usr/bin/python3 app.py
  Restart=always
  User=marquee

  [Install]
  WantedBy=multi-user.target
  ```

---

## First run

Open the address in a browser. The set-up screens ask for:

1. **A PIN** of 4 to 8 digits. This is what everyone types to get in.
2. **Where your library comes from.**
   - **Use my folders** – choose each folder (or type its path) and say what is in it:
     Movies, TV Shows, Kids Movies, Kids TV, Anime, Comedy, Documentaries or Sports.
     The paths are the ones the *server* sees: under `/media` in Docker, `D:\Movies`
     on Windows.
   - **Bring my Plex library** – type the Plex address and token, press Test, and say
     which Plex library is which.
3. **Your TMDB key** (and fanart.tv key if you have one).

Marquee then reads the library. You can go in as soon as the list is ready; artwork
keeps arriving in the background.

Everything asked here can be changed later in **Settings**. More folders and whole new
libraries are added in **Settings → Libraries**.

---

## Making it yours

Everything below is done in the browser, signed in with the PIN you chose. You are the
owner; nobody else sees these controls.

### Add your media

**Settings → Libraries** lists every library and the folders behind it.

- **Add a folder** to a library with the folder picker, or type its path. Marquee reads
  it straight away and it appears on Home within seconds to minutes.
- **Create a library** of your own (for example "Stand-up" or "Home cinema"), rename
  any library, or remove a folder. Removing a folder only takes its titles out of
  Marquee; your files are never touched.
- **Scan** reads a library again now. Otherwise Marquee looks for new and removed files
  on a timer you choose under **Library options** (15 minutes to 3 hours).
- **Folders that were not recognised** are listed under their library with a **Match**
  button: search for the right film or show and pick it. Marquee remembers your choice.
  A wrong match on a title already in the library is fixed the same way, from the
  title's menu → **Fix Match**.
- **Audiobooks and Books** get their folders on the same page.

Good to know: a film must be on TMDB to be listed (home videos have no place yet),
films under 50 MB and episodes under 20 MB are treated as samples and skipped, and
Marquee has no "delete this file" button; remove files in your file manager and scan.

### Add people

There are two ways to let someone in, and you can mix them.

- **Profiles (your household)** – **Settings → Profiles**. Everyone at home shares the
  server PIN and picks their profile. Each profile has its own Continue Watching, lists
  and ratings. A profile can be a **Kids** profile, can have a maturity limit and
  blocked genres, and can be locked with its own PIN so children cannot open a
  grown-up's profile.
- **Invites (everyone else)** – **Settings → Sharing**, or **Studio → Members**. Give
  the person a name, choose which libraries they see and a maturity limit, and press
  **Create invite**. They get a private link and their own PIN; either one lets them
  in, and they never learn your PIN. **Remove** stops their link and PIN at once.

The Sharing page tells you how far a link reaches. A link made on your home address
only works on your Wi-Fi; for people elsewhere, set up an outside address first
([Reaching it from outside your home](#reaching-it-from-outside-your-home)) and save
it in **Settings → Network**. Links are then made with it automatically.

Limits are enforced by the server, not only hidden in the app: a limited person
cannot open or play a title outside their libraries or above their limit, even with a
direct link.

### Change artwork

Right-click any poster (press and hold on a phone), or open a title and choose
**Manage → Artwork, match & more → Change artwork**. Pick another poster, background
or logo from TMDB and fanart.tv, paste a link, or upload your own picture. **Reset**
goes back to the automatic choice. Collections and universes work the same way.
**Studio → Artwork** goes through a whole library at once.

### Change theme music

Title, collection and universe pages play a short theme. To change one, use the same
menu → **Change theme music**: choose another tune, paste a link, upload a sound
file, set where it starts, or choose **No music**. The change applies to everyone at
once.

### Settings, if you are coming from Plex

| In Plex | In Marquee |
|---|---|
| Libraries, add folders, scan | Settings → Libraries |
| Fix Match, Refresh, mark watched | The title's menu |
| Posters, backgrounds, theme music | The title's menu, or Studio → Artwork |
| Users, Home users, restrictions | Settings → Profiles and Settings → Sharing |
| Remote Access | Settings → Network (you bring the tunnel or proxy) |
| Transcoder, quality limits | Settings → Playback |
| Audio and subtitle language | Settings → Playback → Languages |
| Collections | Studio → Library, and Smart collections in Settings → Libraries |
| Activity, history, statistics | Studio |
| Backups, tidy the database, logs | Settings → Maintenance |
| Updates | Settings → Updates |
| Change the PIN, sign devices out | Settings → Security |

Not in Marquee today: editing a title's own details by hand, scanning the moment a
file changes (it is on a timer), music and photo libraries, tuner Live TV and DVR,
opening your router automatically, and separate quality limits for remote viewers.

---

## How to name your folders

Marquee recognises titles from their names. This layout always works:

```
Movies/
  The Matrix (1999)/
    The Matrix (1999).mkv
TV Shows/
  Severance/
    Season 01/
      Severance - S01E01.mkv
      Severance - S01E02.mkv
```

A year on a film's folder avoids mix-ups between films with the same name. Episodes
need `S01E02`-style numbering somewhere in the file name. Very small files (samples
and placeholders) are ignored. If a title is matched to the
wrong thing, open it and use **Fix Match**.

---

## Where your files must be visible

Marquee plays the real files, so it must be able to open them.

- **Using your folders:** mount the media anywhere in the container and give that path
  in the set-up screens.

  ```yaml
  volumes:
    - ./data:/data
    - /mnt/tank/movies:/media/movies:ro
    - /mnt/tank/tv:/media/tv:ro
  ```

- **Using Plex:** Marquee uses the file paths Plex reports, so each file must be at the
  **same path** inside the container as on the Plex server. If Plex says a film is at
  `/data/movies/Heat (1995)/heat.mkv`, mount it so that exact path exists:

  ```yaml
  volumes:
    - ./data:/data
    - /mnt/tank/media:/data/movies:ro
  ```

Read-only (`:ro`) is recommended: watching never needs to change your media.

---

## Your data and backups

Everything Marquee writes is in one folder: `./data` next to `docker-compose.yml`, or
the `server` folder on an install without Docker. It holds your settings and keys
(`config.json`), the PIN (`auth.json`), profiles, watch history, the library index
(`catalog.db`) and the downloaded artwork (`imgcache/`).

**Settings → Maintenance** makes a backup on demand and can make one every night. Keep
a copy somewhere else. The library index and artwork can always be rebuilt from your
media; your settings, profiles and history cannot.

This folder contains your keys. Do not share it or put it in a public place.

---

## Graphics-card video conversion

Marquee tries NVIDIA, Intel and AMD encoders in that order and falls back to the
processor if none works. Nothing to set on an install without Docker, as long as your
ffmpeg build supports your card.

In Docker, uncomment the matching block in `docker-compose.yml`:

- **NVIDIA:** install the
  [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html),
  then the `deploy:` block.
- **Intel (Quick Sync):** the `devices: - /dev/dri:/dev/dri` lines. This has not been
  tested in Docker; if the card is not picked up, Marquee uses the processor.
- **AMD on Linux** is not used yet; Marquee uses the processor.

To turn it off, set **Settings → Playback → Hardware transcoding** to Off.

---

## Reaching it from outside your home

Marquee listens on plain HTTP on port 3200. To use it away from home, put it behind
something that adds HTTPS. Any of these work:

- **Cloudflare Tunnel** – no ports to open; point a hostname at `http://localhost:3200`.
- **Tailscale** – nothing public at all; your devices reach it over your own network.
- **A reverse proxy** such as Caddy, Nginx Proxy Manager or Traefik, forwarding your
  hostname to port 3200. Allow long-lived connections and large uploads; do not buffer
  responses.

Then save that address in **Settings → Network** so shared links and notifications use
it.

HTTPS matters for more than privacy: phone browsers only allow "Add to Home Screen"
apps, notifications and AirPlay on a secure address.

---

## The apps

- **Any browser:** just open the address.
- **iPhone and iPad:** open the address in Safari → Share → **Add to Home Screen**.
- **Android:** open the address in Chrome → menu → **Install app**.
- **Apple TV, and a full iPhone/iPad app:** the source is in `apple/`. It asks for your
  server's address on first launch, so one build works with any server. Building it
  needs a paid Apple Developer account; `apple/README.md` explains the GitHub Actions
  set-up that builds it and sends it to TestFlight without a Mac.
- **Smart TVs and consoles with a browser:** open `http://YOUR-SERVER:3200/tv`, a
  version made for a remote control.

---

## Optional extras

- **Requests and downloads.** In **Settings → Downloads**, enter the addresses and API
  keys of Radarr, Sonarr, SABnzbd, qBittorrent and Jellyseerr. Leave an address empty
  for anything you do not use. In Docker, use the other containers' names or the host's
  address, not `127.0.0.1`.
- **Trailers and theme music.** These work out of the box (`yt-dlp` is installed with
  everything else). Each one is fetched once and then played from your own disk.
- **Audiobooks and ebooks.** Set the two folders in **Settings → Libraries**. The layout
  is `Author/Title/files`.
- **Subtitles written for you and automatic scene skipping.** These need large extra
  packages. In Docker, build with `docker compose build --build-arg WITH_AI=1`.
  Without Docker, `pip install -r server/requirements-ai.txt`. Without them the family
  filter still works from existing subtitles and scenes you mark by hand.
- **Notifications** to phones and browsers work once the server has an HTTPS address.

---

## Updating

Your data folder is never touched by an update.

- **In the app (the easy way):** **Settings → Updates** shows the installed version and
  whether a newer one is out, with what changed, and installs it with one button. This
  works in Docker, on Windows, and on Linux and macOS without Docker. New versions come
  from this project's Releases page.
  - A build that fails to start is rolled back by itself.
  - In Docker the update is kept in your data folder, so it is still there if the
    container is made again from the same older image. Pulling a newer image replaces it.
- **Docker, ready-made image:**

  ```bash
  docker compose pull && docker compose up -d
  ```

  If you started it with `docker run`: `docker pull ghcr.io/jpzllkfl/marquee-server:latest`,
  `docker rm -f marquee`, then the same `docker run` command again. Your data folder
  stays as it is.

- **Docker, built from source:**

  ```bash
  git pull
  docker compose up -d --build
  ```

- **Without Docker, by hand:**

  ```bash
  git pull
  pip install -r server/requirements.txt
  npm ci && npm run build
  ```

  then restart the server.

---

## Settings you can pass in

Everything can be set in the app. These environment variables are for people who prefer
to set things from outside (copy `.env.example` to `.env`). A value given here wins over
the one saved in the app.

| Variable | What it sets | Default |
|---|---|---|
| `MEGAPLEX_NAME` | the server's name in the app | Marquee |
| `MEGAPLEX_PORT` | the port it listens on | 3200 |
| `MEGAPLEX_DATA` | the data folder | `/data` in Docker, `server/` otherwise |
| `MEGAPLEX_TMDB_KEY` | TMDB key | – |
| `MEGAPLEX_FANART_KEY` | fanart.tv key | – |
| `MEGAPLEX_PLEX_URL` | Plex address | – |
| `MEGAPLEX_PLEX_TOKEN` | Plex token | – |
| `MEGAPLEX_HW_TRANSCODE` | `auto` or `off` | auto |
| `MEGAPLEX_MAX_QUALITY` | `original`, `1080`, `720` or `480` | original |
| `MEGAPLEX_FFMPEG`, `MEGAPLEX_FFPROBE` | full paths, if they are not on the PATH | – |
| `MEGAPLEX_SERVICES` | `off` ignores every download service, whatever is saved | – |

(The names start with `MEGAPLEX_` because that was the project's first name.)

---

## When something is wrong

- **Is it running?** `http://YOUR-SERVER:3200/api/health` answers
  `{"ok": true, ...}` with the version.
- **Logs.** `docker compose logs -f marquee`, or **Settings → Maintenance → Logs**.
- **Forgot the PIN.** It is in `auth.json` in the data folder. Change it there and
  restart.
- **A title will not play.** Check the server can open the file
  (see [Where your files must be visible](#where-your-files-must-be-visible)).
- **Titles are missing or wrong.** Check the folder names, then **Settings → Libraries →
  Scan**. Use **Fix Match** on a title that was recognised as something else.
- **No posters.** Check the TMDB key in **Settings → Artwork**.
- **Start again from nothing.** Stop the server, move the data folder away, start it.
  The set-up screens come back.
