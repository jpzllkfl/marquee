# Marquee

Marquee is a media server you run yourself. It plays your films, series, audiobooks and
ebooks in a browser, on a phone or tablet, and on a TV, behind one household PIN.

It can read an existing **Plex** library, or work **on its own** from your media folders
with no Plex at all.

## What it does

- **Browse** – a home page per library, collections, franchise "universes" with a watch
  order, a wall of every title, search, and a page per actor or director.
- **Play** – its own player. Files a device can play are sent as they are; everything
  else is converted on the fly with ffmpeg, using the graphics card when there is one.
  Resume, skip intro, subtitles, audio tracks, watch together.
- **Artwork** – posters, backdrops and logos are stored on your disk and chosen by you.
- **Trailers and theme music** – fetched once, then played from your own server.
- **Profiles** – a profile per person, each with an optional PIN. Children's profiles
  have rating limits, screen time and a family filter.
- **Live** – round-the-clock channels built from your own library, with a guide.
- **Requests and downloads** (optional) – connects to Sonarr, Radarr, SABnzbd,
  qBittorrent and Jellyseerr if you use them.
- **Books** – an audiobook player and an ebook reader.
- **Apps** – works in any browser; installs to the home screen on iPhone, iPad and
  Android; a native Apple TV app; a remote-friendly page at `/tv` for TV browsers.

## What you need

- A computer that stays on (Windows, Linux, macOS or a NAS) with your media on it or
  reachable from it.
- A free [TMDB key](https://www.themoviedb.org/settings/api). Marquee uses it to
  recognise your files and fetch posters, descriptions and cast.
- Optional: a free [fanart.tv key](https://fanart.tv/get-an-api-key/) for title logos,
  and a Plex server if you want to bring an existing Plex library and watch history.

## Install

**Docker, ready-made image** (the quickest; nothing to build). Change the two folders
on the left of each `:` and run:

```bash
docker run -d --name marquee --restart unless-stopped \
  -p 3200:3200 \
  -v /path/to/marquee-data:/data \
  -v /path/to/your/media:/media:ro \
  ghcr.io/jpzllkfl/marquee-server:latest
```

**Docker Compose, from the source:**

```bash
git clone https://github.com/jpzllkfl/marquee.git
cd marquee
# edit docker-compose.yml: point the media line at your library
docker compose up -d --build
```

**Without Docker** (a Windows PC, or straight on Linux or macOS): see
[Install without Docker](DEPLOY.md#install-without-docker).

Then open `http://YOUR-SERVER:3200` and follow the set-up screens: choose a PIN, choose
your media folders (in Docker they are under `/media`) or your Plex server, paste your
TMDB key. Marquee reads the library and you are in.

## After set-up

| To do this | Go here | Guide |
|---|---|---|
| Add folders, new libraries, fix a wrong match | Settings → Libraries | [Add your media](DEPLOY.md#add-your-media) |
| Add family profiles, invite people with their own link and PIN | Settings → Profiles, Settings → Sharing | [Add people](DEPLOY.md#add-people) |
| Change posters, backgrounds and logos | A title's menu → Change artwork | [Change artwork](DEPLOY.md#change-artwork) |
| Change a page's theme music | A title's menu → Change theme music | [Change theme music](DEPLOY.md#change-theme-music) |
| Watch away from home, share links that work anywhere | Settings → Network | [Reaching it from outside your home](DEPLOY.md#reaching-it-from-outside-your-home) |
| Put it on phones, tablets and TVs | | [The apps](DEPLOY.md#the-apps) |
| Back up, tidy, read the logs | Settings → Maintenance | [Your data and backups](DEPLOY.md#your-data-and-backups) |

Coming from Plex? [This table](DEPLOY.md#settings-if-you-are-coming-from-plex) shows
where each Plex setting lives in Marquee, and what Marquee does not do yet.

## The full guide

**[DEPLOY.md](DEPLOY.md)** covers everything in order:

- [What you need](DEPLOY.md#what-you-need)
- [Install with Docker](DEPLOY.md#install-with-docker) · [Install without Docker](DEPLOY.md#install-without-docker)
- [First run](DEPLOY.md#first-run) · [Making it yours](DEPLOY.md#making-it-yours)
- [How to name your folders](DEPLOY.md#how-to-name-your-folders) · [Where your files must be visible](DEPLOY.md#where-your-files-must-be-visible)
- [Your data and backups](DEPLOY.md#your-data-and-backups) · [Graphics-card video conversion](DEPLOY.md#graphics-card-video-conversion)
- [Reaching it from outside your home](DEPLOY.md#reaching-it-from-outside-your-home) · [The apps](DEPLOY.md#the-apps)
- [Optional extras](DEPLOY.md#optional-extras) · [Updating](DEPLOY.md#updating)
- [Settings you can pass in](DEPLOY.md#settings-you-can-pass-in) · [When something is wrong](DEPLOY.md#when-something-is-wrong)

## Updating

- **In the app:** Settings → Updates shows when a newer version is out and installs it.
  This works in Docker and on a plain install.
- **Docker, ready-made image:** `docker pull ghcr.io/jpzllkfl/marquee-server:latest`, then
  start the container again (`docker compose pull && docker compose up -d` with Compose).
- **Docker, from the source:** `git pull && docker compose up -d --build`

What changed in each version is in [CHANGELOG.md](CHANGELOG.md) and on the
[Releases page](https://github.com/jpzllkfl/marquee/releases).

## Help

Start with [When something is wrong](DEPLOY.md#when-something-is-wrong). If that does
not solve it, [open an issue](https://github.com/jpzllkfl/marquee/issues) and say how you
installed Marquee, which version (Settings → Updates) and what you saw.

## For developers

```bash
pip install -r server/requirements.txt   # Python 3.10 or newer, ffmpeg on the PATH
python server/app.py                     # the server, on port 3200

npm ci                                   # Node 20 or newer
npm run dev                              # the web app with live reload, talking to :3200
npm run build                            # builds dist/, which the server serves
```

| Folder | What is in it |
|---|---|
| `server/` | the Python server (`app.py` and its modules) |
| `src/` | the web app (React, TypeScript, Tailwind) |
| `apple/` | the iPhone, iPad and Apple TV app (SwiftUI); see `apple/README.md` |

Nothing a running server writes (settings, keys, the library index, artwork, profiles)
is part of this repository. It lives in the data folder: `server/` on a plain install,
`/data` in Docker.

## Licence

[MIT](LICENSE). Marquee is not affiliated with Plex or TMDB. It does not come with any
films, shows or books; it plays the ones you already have.
