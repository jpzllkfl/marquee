# Marquee — What's New

A quick, skimmable history of changes. Newest at the top.

---

## v1.6.1 — 2026-12-30

### 🎨 Artwork
- On a phone, the wide picture at the top of Home, a library, a collection or a universe is held on its subject instead of being cut from the middle
- A title's logo is there the moment its page opens: it is fetched when a card is touched and no longer fades in

### ⚙️ System
- The waiting ring on a title, collection or universe page shows only when a wait is long enough to notice

---

## v1.6.0 — 2026-12-29

### ⚙️ System
- Home videos: a new kind of library for your own recordings. Every video becomes a title named after its file, with a picture taken from the video; nothing is looked up online
- A server that reads its own folders notices new and removed files within about a minute, and a changed refresh timer applies at once
- Delete a film, a show, a season or an episode from its menu once the owner allows it in Settings. You see exactly which files would go before anything is removed
- Edit a title's name, year, description, genres and age rating by hand
- Studio can stop a stream Marquee is serving, with a message for the viewer
- In Docker an NVIDIA card now converts video (the earlier image could not use it), Intel and AMD cards are tried through /dev/dri, and the processor takes over whatever a card cannot do. Settings says in words what is converting video
- Copies for the phone app can be made on Docker and Linux servers
- A library you added yourself is no longer lost when Save is pressed in Settings
- A child's profile can no longer read Studio's answers, or the trailer, theme and previews of a title it may not watch
- Storage autopilot covers series on a server without Plex, and a backup can be put back on an install without Docker
- Theme music works on a brand-new install, and Filters says plainly when its extra packages are missing

### 🎨 Artwork
- Change a season's poster or an episode's picture
- Adding a fanart.tv key brings title logos in straight away, series included

### 🧭 Discovery
- Watch-together links use an address other people can open
- Sound and subtitle language settings now apply to series you have already started
- Set-up, Libraries and the artwork sheet fit a phone screen properly
- Apple TV: change theme music, libraries you added, and a clear message for a title a profile may not open

---

## v1.5.0 — 2026-12-29

### ⚙️ System
- A server with no Plex gains what a Plex-backed one already had: full details for shows, Continue Watching that moves to the next episode, a New Episodes row, watched state, play history and Year in Review, Skip Intro, and artwork you can change
- Set-up catches a wrong TMDB key, and folders a scan could not recognise are listed with a Match button
- Invite links use an address other people can open, and the Sharing page says how far a link reaches
- A limited profile or member no longer sees titles or collections it cannot open
- In Docker, in-app updates survive the container being re-made and undo themselves if the new version will not start; a backup can be put back from Settings
- In-app updates now work on Linux and macOS installs without Docker
- A show folder that turns up empty (a drive that dropped off) no longer drops its episodes

### 🎨 Artwork
- Change theme music on any title, collection or universe: another tune, a pasted link, your own sound file, where it starts, or no music
- Stand-alone films and shows get their logo automatically, and the artwork sheet has Reset

### 🧭 Discovery
- The TV screens play theme music too, and their Libraries screen lists only the libraries you have set up

---

## v1.4.0 — 2026-12-29

### ⚙️ System
- Marquee is now a complete media server by itself: its own libraries, drives and folders, backups, network and security settings. Plex is optional
- Films and episodes start much faster, at home and away. A file your device can play is sent as it is, and HDR plays with correct colour
- Each person can sign in with their own PIN; child profiles get rating limits, screen time and a family filter with three strengths
- Notifications on phones and computers: requests, new films and episodes, someone starting to watch
- Requests are filed into the right library, a failed request says why, and missing episodes download from the show page or the calendar
- Updates now bring every file a new version needs, and a fresh install has trailers and theme music working from the start

### 🧭 Discovery
- Redesigned on every screen, with a home page per library and cleaner title, collection and universe pages
- Trailers play inside Marquee, and every title, collection and universe has its theme music
- Tonight: three picks that suit everyone on the couch
- Discover: one row of filters, a Missing tab for the big titles you do not own, and a real request list
- Universes: one agreed watch order, chapters and proper crossovers
- Studio: a dashboard, one plain Downloads list, Wanted, a library manager, storage help and watch statistics

### 🎨 Artwork
- Posters never stay blank, and pictures are smaller files at full sharpness
- Phone title pages frame the subject of the picture instead of cropping the middle
- Change a collection's or a universe's artwork from inside its page

### 📺 Apps
- A native Apple TV app: Home, libraries, universes, search, Live, Studio, trailers, theme music and Top Shelf
- The iPhone and iPad app has its own player, downloads for watching offline, notifications and a CarPlay screen
- The player hides its controls on a tap, skips on a double-tap, and shows timeline preview pictures

---

## v1.3.6 — 2026-10-03

### 📚 Books
- Reader: nudge the menu button right and the bottom chrome down a touch more for better breathing room

---

## v1.3.5 — 2026-10-03

### 📚 Books
- Reader: shift the bottom menu button + pages-left down closer to the edge

---

## v1.3.4 — 2026-10-03

### 📚 Books
- Reader: shift the text block down for more top breathing room. Hero: bleed the phone hero up under the Dynamic Island (drop the top padding gap) so the rest of the app is full-bleed too

---

## v1.3.3 — 2026-10-03

### 📚 Books
- Ebook reader: drop orphans/widows rule so text fills the page (removes the dead space at the bottom)

---

## v1.3.2 — 2026-10-03

### 📚 Books
- Ebook reader: drop the bottom progress bar + bottom shadow for a clean, Apple-style footer (just the pages-left text)

---

## v1.3.1 — 2026-10-03

### ?? Reading
- Full-bleed under the Dynamic Island, fixed so the home header no longer shifts

---

## v1.3.0 — 2026-10-02

### ?? Reading
- Full-bleed: the app (and reader) now wrap edge-to-edge under the iPhone notch/status bar for a seamless, native look

---

## v1.2.9 — 2026-10-02

### 📚 Books
- Ebook reader: blend the iOS status-bar/home-indicator strips into the page (dark themes fade to black at top/bottom = seamless; light themes get a soft shadow)

---

## v1.2.8 — 2026-10-02

### 📚 Books
- Ebook reader: match iOS status bar + document background to the page colour so it bleeds edge-to-edge (no colour break at top/bottom)

---

## v1.2.7 — 2026-10-02

### 📚 Books
- Ebook reader: add Apple's 'New York' system serif as the default reading font (identical to Apple Books on iOS)

---

## v1.2.6 — 2026-10-02

### 📚 Books
- Ebook reader: Apple-Books-grade typography — working hyphenation, roomier leading (1.74), font smoothing, and images that blend into the page instead of sitting in a white box

---

## v1.2.5 — 2026-10-02

### 📚 Books
- Ebook reader: Apple-Books Themes & Settings — 6 themes (Original/Quiet/Paper/Sepia/Night/Bold), brightness slider with page dimming, refined sheet

---

## v1.2.4 — 2026-10-02

### ⚙️ System
- Fix: expose tmdb id on owned catalog items so the Trailer button (and release status / recs) work

---

## v1.2.3 — 2026-10-02

### 📚 Books
- Ebook reader: premium typography — Literata/Lora reading fonts, 'N pages left in this chapter', thin book-progress line, refined spacing

---

## v1.2.2 — 2026-10-02

### ?? Reading
- Reliable page turns (the curl no longer gets stuck) + touch/swipe fixes
- One full-screen page, edge to edge

---

## v1.2.1 — 2026-10-02

### 📚 Books
- Ebook reader: one full-screen page (edge-to-edge paper, roomy margins) instead of a boxed card

---

## v1.2.0 — 2026-10-02

### 📚 Books
- Ebook reader: real page-curl page-turn — the page rolls around a cylinder (text bends, soft shadow + crease) revealing the next page; swipe or tap to turn

---

## v1.1.9 — 2026-10-02

### 📚 Books
- Ebook reader: floating paper 'page' card (rounded, shadow, grain, vignette) + swipe-to-turn with a page-turn slide animation; richer paper themes

---

## v1.1.8 — 2026-10-02

### 📚 Books
- Ebook reader: Apple Books-style chrome — minimal title+close, one bottom-left menu button opening Contents/Themes/Artwork, themes bottom sheet with Aa preview cards

---

## v1.1.7 — 2026-10-02

### 🎨 Artwork
- Artwork: single movies get an independent Card BG (cardArt) separate from the detail background

---

## v1.1.6 — 2026-10-02

### ⚙️ System
- Artwork: cache-bust logo URLs so changing a title's logo actually shows (was cached 7 days)

---

## v1.1.5 — 2026-10-02

### 🎨 Artwork
- Library: single-title cards show the meta (kind/year/rating) as a top-left pill, like collections

---

## v1.1.4 — 2026-10-02

### 🎨 Artwork
- Library: a curated logo always shows on its card (toggle only governs auto logos)

---

## v1.1.3 — 2026-10-01

### 🧭 Discovery
- Perf: stale-while-revalidate home/library rails + boot warm (kill the recurring 2.8s cold rebuild)

---

## v1.1.2 — 2026-10-01

### 🎨 Artwork
- Library: make card-view logo art an opt-in toggle (default off, per-device)

---

## v1.1.1 — 2026-10-01

### 🎨 Artwork
- Library: revert card-view logo art (keep title text; logos are chosen elsewhere)

---

## v1.1.0 — 2026-10-01

### ⚙️ System
- Updates: emit each changelog section once (de-dupe System catch-all)
- Updates: prioritize system keywords in release-note categorization
- Updates: auto-generate categorized release notes from git on publish; cleaner Updates panel with always-on latest-release card

### 🎨 Artwork
- Hero + Library: show logo art (universe logoInvert fix; cards use logo with title fallback)

---

## v1.0.1 — 2026-10-01

Share curated poster sets: import the sets I curate straight into your library from Settings - Updates. Docker auto-update support.

---

## v1.0.0 — Big release: Books, Artwork & In‑App Updates

### 📚 Books & Audiobooks
- **Audiobooks library** — an Apple Books–style bookshelf: real portrait covers, series **Collections**, per‑author shelves, and a **Continue Listening** row.
- **Chapter player** — resume where you left off, playback speed (0.75–2×), skip ±30s, previous/next chapter, auto‑advance, and a "More in this series" rail.
- **Ebooks + built‑in e‑reader** — a paginated, paper‑like reader with **Paper / Sepia / Gray / Night** themes, font size & family, chapters (table of contents), progress, and resume. Covers are pulled straight from the books.
- **Real titled covers** for both — the actual retail covers (with the title on them), not textless art.

### 🎨 Artwork
- **ThePosterDB set import** — paste a set link and every poster downloads into Marquee and lands in the matching **movie / show / collection's artwork picker as an option**. It never changes your art — you pick what you want. Fully reversible.
- **Book artwork picker** — Cover / Logo / Background tabs, including art borrowed from a book's movie/TV adaptation.
- **More movie posters** — the artwork browser now surfaces every language/variant, so you get far more choices (international one‑sheets, alt art, etc.).
- **Series backdrops** — book & audiobook collections borrow a real landscape backdrop from their screen adaptation.

### 🧭 Discovery & Home
- **Smarter trending** — each library now has its own trending that fits it, and **Kids is family‑safe** (no adult titles). The all‑media "Trending This Week" lives on Home.
- **Collections in the hero** — the Home billboard now rotates in one of your collections (using the card art + logo you set).
- **Random collections** — the Movies library shows a shuffled set of collections instead of the same A–Z list.
- **Trailers** on detail pages, plus **release tags** — "In theaters", "Coming <date>", or "Available" — so you never request something that isn't out yet.

### ⚙️ System
- **In‑app updates** — Settings → **Updates**. One‑click **Update & Restart**; no more swapping zip files. Checksum‑verified with automatic rollback if a build fails. Works on both direct installs and Docker.

---
<!-- New releases are added above this line automatically when you Publish. -->
