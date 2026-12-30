// Data layer. Talks to our own backend (proxied through Vite in dev).
import { harvest } from "./seed";

export type MatchCandidate = { guid: string; name: string; year: string; score: number; summary: string; thumb: string };

export type PersonDetail = {
  found: boolean;
  id?: number;
  name: string;
  photo?: string | null;
  department?: string;
  bio?: string;
  birthday?: string | null;
  place?: string | null;
  owned: (Item & { role?: string })[];
  ownedCount?: number;
  more: (Item & { role?: string })[];
};

/** Display title: drops a trailing " (2021)" disambiguator — the year is shown on its own line. */
export const cleanTitle = (t?: string | null) => (t || "").replace(/\s+\((19|20)\d{2}\)$/, "");

export type Item = {
  id: string;
  title: string;
  sub?: string | null;
  epTitle?: string;
  show?: string;
  air?: string;
  still?: string;
  isSeason?: boolean;
  isRun?: boolean;
  // A season that hands episodes to a crossover is cut into stretches, and the SERVER writes
  // the words for each one ("Up to E18" / "Finish the season") so every client says the same.
  wholeSeason?: boolean;
  badge?: string;      // the pill beside the show name
  headline?: string;   // the row's heading, in place of "Season N"
  note?: string;       // one line saying where this stretch stops or resumes
  fromEp?: number;
  toEp?: number;
  seasonEps?: number;  // episodes in the whole season, crossover ones included
  isFilm?: boolean;
  showRk?: string;   // real show ratingKey for a synthetic-id season block
  crossover?: string;
  step?: number;     // place on the watch path — only playable rows get one
  era?: number;      // index into SetDetail.eras
  isEvent?: boolean; // a crossover event's own row, placed by the server
  event?: string;    // that event's id, to look up in SetDetail.crossovers
  unaired?: boolean; // dated after today: beside the path, not on it
  seen?: boolean;    // this profile has played it
  epCount?: number;
  season?: number;
  missing?: boolean;
  missingSeason?: boolean;
  partial?: boolean;
  haveEps?: number;
  totalEps?: number;
  missingEps?: number;
  partialMissing?: number;
  tmdb?: number;
  returning?: string | null;      // shows: "Season 3 premieres Jan 15, 2026" / "Series ended" …
  returningShort?: string | null; // tight for card subtitles: "Returns Jan 15"
  returningComing?: boolean;      // shows: a new season is on the way
  showStatus?: { status?: string | null; returning?: string | null; coming?: boolean; nextAir?: string | null; nextSeason?: number | null; seasons?: number | null } | null;
  year?: number;
  kind: "movie" | "show";
  homeVideo?: boolean;   // a video that is matched to nothing: no trailer, cast or match
  edited?: string[];     // details the owner typed in by hand
  summary: string;
  rating?: number | null;
  contentRating?: string;
  duration: number;
  genres?: string[];
  poster: string | null;
  art: string | null;
  artMobile?: string | null;
  /** Where the subject sits across the backdrop, 0 (left) to 100 (right). */
  artFocus?: number;
  logo: string | null;
  progress?: number | null;
  isCollection?: boolean;
  isUniverse?: boolean;
  logoInvert?: boolean;
  logoCurated?: boolean;
  cardArt?: string | null;
  count?: number;
  movieCount?: number;
  addedAt: number;
  // detail-only
  tagline?: string;
  studio?: string;
  directors?: string[];
  writers?: string[];
  cast?: { name: string; role: string; thumb: string | null }[];
  ratings?: { source: string; icon: string; value: string }[];
  container?: string;
  videoCodec?: string;
  audioCodec?: string;
  resolution?: string;
  stream?: string;
  hls?: string;
  directPlay?: boolean;
  inWatchlist?: boolean;
  favorite?: boolean;
  rated?: "up" | "down" | null;
  trailer?: string | null;   // YouTube key, detail-only
  release?: ReleaseStatus | null;  // availability of a title you don't own yet
};
export type ReleaseStatus = {
  status: "available" | "theaters" | "upcoming" | "unknown";
  label?: string | null;
  theatrical?: string | null;
  digital?: string | null;
  date?: string | null;
};
export type Notif = { id: string; rk?: string; title: string; sub?: string; kind?: string; year?: number; poster: string | null; at: number; type: string; read?: boolean };

export type Row = { id: string; title: string; kind?: string; style?: string; accent?: string; items: Item[]; listId?: string };
export type RowSpec = { id?: string; title: string; type: "list" | "genre" | "collection" | "universe" | "filter"; listId?: string; genre?: string; refId?: string; minYear?: number; minRating?: number; style?: string };
export type Episode = { id: string; season: number; episode: number; title: string; summary: string; air: string; duration: number; rating?: number | null; still?: string | null; progress: number; watched: boolean };
export type SeasonBlock = { season: number; count: number; watched: number; episodes: Episode[]; poster?: string };
export type Home = { hero: Item[]; rows: Row[]; emptyLibrary?: boolean };
export type LibraryResp = { items: Item[]; total: number; kind: string };
export type CollectionCard = { id: string; title: string; count: number; kind: string; poster?: string | null; art?: string | null; logo?: string | null; logoHidden?: boolean; yearFrom?: number | null; yearTo?: number | null; movieCount?: number; showCount?: number };
export type SetDetail = {
  id: string; title?: string; name?: string; summary: string; accent?: string; logo?: string | null; logoInvert?: boolean;
  count: number; movieCount?: number; showCount?: number;
  totalRuntime?: number; yearFrom?: number | null; yearTo?: number | null; avgRating?: number | null;
  art?: string | null; arts?: string[]; artPinned?: boolean; artChosen?: boolean; artMobile?: string | null; artFocus?: number; poster?: string | null;
  mode?: string; saga?: boolean; hasChrono?: boolean; order?: string; episodes?: Item[]; missingCount?: number; upNext?: Item | null;
  comingCount?: number; pathLength?: number;
  eras?: Era[];
  ratings?: { source: string; icon: string; value: string }[];
  grid?: GridEntry[];
  crossovers?: Crossover[];
  items: Item[];
};
export type Era = { name: string; sub?: string; at: number; count: number; films?: number; shows?: number };
export type GridEntry = {
  type: "collection" | "title"; id: string; title: string; count?: number;
  poster?: string | null; art?: string | null; year?: number; kind?: string;
  have?: number;                       // collections: how many of them are in this universe
  items?: { id: string; title: string; year?: number; poster?: string | null; kind?: string; rating?: number | null; duration?: number }[];
};
export type CrossoverPart = {
  id: string | null; show: string; showRk?: string; poster?: string | null;
  // a part is one episode, a whole season, or a film; films and seasons keep their own place
  // on the timeline and carry `step`, episodes are folded into the event
  kind?: "episode" | "season" | "film";
  title?: string; onPath?: boolean; step?: number; epCount?: number; year?: number;
  season: number; episode: number;
  sub: string; epTitle?: string; air?: string; duration?: number; still?: string | null; missing?: boolean;
};
export type Crossover = {
  id: string; name: string; parts: CrossoverPart[]; count: number; ownedCount: number;
  after?: string | null; note?: string | null; crossFranchise?: boolean;
  air?: string; year?: number | null; yearFrom?: number | null; yearTo?: number | null; duration?: number;
};
export type UniverseCard = { id: string; name: string; accent: string; count: number; movieCount: number; showCount: number; avgRating?: number | null; yearFrom?: number | null; yearTo?: number | null; art?: string | null; logo?: string | null; logoInvert?: boolean; poster?: string | null; lastWatched?: number };
export type LibraryQuery = { sort?: string; genre?: string; start?: number; size?: number; unwatched?: boolean };

export type AudioTrack = { index: number; label: string; lang: string; codec: string; default?: boolean };
export type SubTrack = { index: number; label: string; lang: string; codec: string; url: string; bitmap?: boolean };
export type Quality = { id: string; h: number; vk: number; label: string };
export type Chapter = { start: number; title: string };
export type Trickplay = { url: string; interval: number; cols: number; tw: number; th: number };
export type Marker = { start: number; end: number; final?: boolean };
export type Markers = { intro?: Marker; credits?: Marker };
export type PlayInfo = {
  duration: number;
  resume?: number;
  show?: string;
  season?: number | null;
  episode?: number | null;
  epTitle?: string;
  audio: AudioTrack[];
  audioDefault?: number; subDefault?: number | null;   // the first English track when the file leads with another language
  subs: SubTrack[];
  chapters: Chapter[];
  markers?: Markers;
  qualities: Quality[];
  trickplay: Trickplay;
};
export type NextEpisode = { id?: string; title?: string; episodeTitle?: string; sub?: string; art?: string; still?: string | null };

// index.html starts the first few requests itself, before this code has even downloaded (see the
// inline script there). Use that head start once, and only while it is fresh.
type Pre = Record<string, { at: number; p: Promise<Response> } | undefined>;
function early(path: string): Promise<Response> | null {
  const pre = (window as unknown as { __pre?: Pre }).__pre;
  const e = pre?.[path];
  if (!pre || !e) return null;
  delete pre[path];
  return Date.now() - e.at < 15_000 ? e.p : null;
}

function tonightPost<T>(what: string, body: unknown): Promise<T> {
  return fetch("/api/tonight/" + what, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    .then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json() as Promise<T>; });
}
const SEEDED = /^\/api\/(?:home|library|collections?|universes?|search|watchlist|mylist|list|item|trending|discover|person|recs|tonight)\b/;
async function get<T>(path: string): Promise<T> {
  const r = await (early(path) ?? fetch(path, { headers: { Accept: "application/json" } }));
  if (!r.ok) throw new Error(`${path} -> ${r.status}`);
  const j = await r.json();
  // lists say where each title's logo is: kept, so its page can show it at once (lib/seed.ts)
  if (SEEDED.test(path)) { try { harvest(j); } catch { /* never in the way of the answer */ } }
  return j as T;
}

export type StreamStopped = { ok?: boolean; stopped?: boolean; reason?: string };
export type StudioSession = { id: string; sessionId: string; title: string; sub: string; art: string; poster: string; logo: string | null; watcher: string; device: string; quality: string; transcode: boolean; pct: number; duration: number; marquee?: boolean; paused?: boolean };
export type DriveForecast = { trend: "filling" | "stable" | "freeing" | "gathering"; perDayGb: number; weeks: number | null };
export type LibFolder = { path: string; source: "plex" | "marquee"; online: boolean; titles: number | null };
export type LibScanResult = { at: number; ok: boolean; titles?: number; added?: number; removed?: number; took?: number; unmatched?: number; episodes?: number; error?: string };
export type LibScanState = { running: boolean; kind: string | null; phase: string; started: number };
// `reason`: left out for a plain reason ("too small to be a film: 12 MB"); there is nothing to match.
export type UnmatchedFolder = { id: string; name: string; title: string; year?: number | null; reason?: string };
// `videos`: a library of videos that are matched to nothing (family videos, recordings).
export type ManagedLibrary = { kind: string; name: string; type: "movie" | "show"; videos?: boolean; titles: number; folders: LibFolder[]; plex: string | null; custom?: boolean; lastScan?: LibScanResult | null; unmatched?: UnmatchedFolder[] };
export type LibraryOverview = { libraries: ManagedLibrary[]; plexConnected: boolean; ownLibrary?: boolean; scan: LibScanState; scannedEpisodes: number; sep: string; auto?: { every: number; next: number | null; watch: boolean } };
export type FsDrive = { path: string; letter: string; name: string; type: "fixed" | "removable" | "network" | "ram"; host?: string; total: number; used: number; free: number; online: boolean; libraries: string[] };
export type FsOwner = { kind: string; name: string; root: string; source: "plex" | "marquee"; exact: boolean };
export type FsFolder = { name: string; path: string; library: FsOwner | null; titles: number; contains?: string[] };
export type FsListing = { ok: boolean; error?: string; path?: string; parent?: string; crumbs?: { name: string; path: string }[]; folders?: FsFolder[]; videos?: number; files?: number; more?: boolean; library?: FsOwner | null; contains?: { kind: string; name: string; path: string }[] };
export type BackupFile = { name: string; size: number; at: number };
export type RestoreDone = { name: string; at: number; files: number; error?: string };
export type MaintenanceOverview = { backups: BackupFile[]; folder: string; daily: boolean; keep: number; busy: string | null; transcodeCache: number; canRestore?: boolean; docker?: boolean; restored?: RestoreDone | null; logs?: string[] };
export type MaintenanceResult = { ok: boolean; error?: string; restarting?: boolean; name?: string; size?: number; files?: number; took?: number; freed?: number; saved?: number; databases?: { name: string; before: number; after: number; ok: boolean; healthy?: boolean; error?: string }[] };
export type NetworkInfo = { port: number; savedPort: number; lan: string[]; publicUrl: string; host: string; hint?: string; portFixed?: boolean; docker?: boolean };
export type LogTail = { ok: boolean; error?: string; lines: string[]; size?: number; at?: number };
export type StudioDrive = { label: string; used: number; total: number; free: number; note: string; offline: boolean; forecast?: DriveForecast };
export type TmdbCard = { tmdb: number; type: "movie" | "tv"; title: string; year: string; poster: string | null; rating: number; owned?: boolean };
export type DiscoverSection = { label: string; items: TmdbCard[] };
// A request as Marquee's own book keeps it, and what the Discover grid needs to know about one.
export type ReqState = "pending" | "approved" | "declined" | "available" | "failed";
export type ReqMark = { id: number; status: ReqState; by: string; seasons?: number[]; ago?: string } | null;
export type BrowseCard = TmdbCard & { request?: ReqMark; overview?: string; backdrop?: string | null };
export type DiscoverMeta = {
  media: string;
  genres: { id: number; name: string }[];
  networks: { id: number; name: string }[];
  studios: { id: number; name: string }[];
  sorts: { id: string; name: string }[];
};
export type GapCard = BrowseCard & { votes: number; note: string };
export type GapList = { name: string; total: number; own: number; items: GapCard[] };
export type Gaps = { cats: GapList[]; missing: number };
export type BrowsePage = { items: BrowseCard[]; page: number; pages: number; total: number; error?: string };
export type RequestRow = {
  id: number; tmdb: number; kind: "movie" | "tv"; title: string; year: number | null;
  poster: string | null; backdrop: string | null; overview: string; seasons: number[];
  is4k: boolean; by: string; status: ReqState; note: string | null; arrStatus: string | null;
  rk: string | null; jellyseerr: number | null; created: number; ago: string;
  decidedBy: string | null; decided: number | null; pending: boolean;
};
export type RequestBook = { total: number; items: RequestRow[]; pending: number; counts: Record<string, number> };
export type RequestPerson = {
  user: string; total: number; pending: number; approved: number; declined: number;
  available: number; last: number;
};
export type Genre = { id: number; name: string };
export type TmdbDetail = { tmdb: number; type: string; title: string; year: string; overview: string; tagline: string; backdrop: string | null; poster: string | null; rating: number; genres: string[]; runtime: number; cast: { name: string; role: string; thumb: string | null }[]; seasons: { n: number; name: string; eps: number; year: string }[]; status: string; language: string; certification: string; studios: string[]; network: string; releases: { label: string; date: string }[]; budget: number; revenue: number; providers: { name: string; logo: string | null }[]; returning?: string | null; returningComing?: boolean };

export type DownloadItem = { client?: string; id?: string; instance?: string; title: string; pct: number; size: string; eta: string; cat: string; status: string; paused?: boolean; warn?: boolean; msg?: string };
export type BoardItem = {
  key: string; client: "sab" | "qbit" | "arr"; id: string; via: string; app: string;
  title: string; sub: string; poster: string | null; quality: string; kind: string;
  pct: number; size: number; left: number; speed: number; eta: number;
  state: "downloading" | "stalled" | "importing" | "attention" | "queued" | "paused";
  why: string; pos: number; raw: string;
};
export type DownloadBoard = { items: BoardItem[]; counts: Record<string, number>; total: number; speed: number; left: number };
export type ArrService = { name: string; up: boolean };
export type StudioDownloads = { sab: { speed: string; items: DownloadItem[]; paused: boolean; total: number }; qbit: { speed: string; items: DownloadItem[]; paused: boolean; total: number }; arr?: DownloadItem[]; services?: ArrService[]; arrDown?: string[]; activeCount: number; paused: boolean; board?: DownloadBoard };
export type RequestItem = { id?: number; pending?: boolean; title: string; poster: string | null; year: string; type: string; status: string; tone: string; is4k: boolean; by: string; created?: string | null; seasons?: number };
// The sentinel: every drive, service and the tunnel, whether each is up, and what happened lately.
export type SentinelThing = { id: string; name: string; kind: "drive" | "service" | "tunnel"; status: "up" | "down" | "unknown"; up: boolean; since: number | null; detail: string; everUp: boolean; download: boolean; lastOutage: { from: number; to: number; minutes: number } | null };
export type SentinelEvent = { at: number; type: "down" | "up" | "recovery"; text: string; id?: string; name?: string; kind?: string };
export type SentinelAction = { tool: string; ok: boolean; n?: number; text: string };
export type SentinelRecovery = { ok: boolean; summary?: string; error?: string; actions?: SentinelAction[] };
export type SentinelState = { ok: boolean; allUp: boolean; down: number; things: SentinelThing[]; events: SentinelEvent[]; checkedAt: number | null; running: boolean; recovering: boolean; recoveryPending: boolean; lastRecovery: (SentinelRecovery & { at: number; auto: boolean }) | null };
export type ServiceSetting = { id: string; name: string; what: string; url: string; needsKey: boolean; keySaved: boolean; keyFound: boolean; ok: boolean; detail: string };
export type ServiceItem = { name: string; ok: boolean; kind: string; version?: string; detail?: string; queue?: number; canRestart?: boolean };
export type StudioVitals = { cpu: number | null; ram: number | null; ram_used: number; ram_total: number; gpu: { util: number; mem_used: number; mem_total: number; mem_pct: number; enc_sessions: number } | null; net: { down: number; up: number }; encoder: string; hardware: boolean; ts: number };
export type ActivityItem = { title: string; event: string; tone: string; svc: string; at: string };
export type WatchRecent = { id: string; title: string; sub: string; type: "show" | "movie"; who: string; accountId: string; at: string; poster: string | null; art: string | null };
export type WatchViewer = { name: string; accountId: string; plays: number; minutes?: number };
export type WatchTitle = { title: string; plays: number; type: "show" | "movie"; who: string[]; poster: string | null };
export type WatchTrends = { byHour: number[]; byDow: number[]; peakHour: number | null; weekPlays: number; weekTop: { title: string; plays: number; type: "show" | "movie"; poster: string | null }[]; totalMinutes: number };
export type StudioHistory = { recent: WatchRecent[]; viewers: WatchViewer[]; watched: WatchTitle[]; total: number; windowSize: number; trends?: WatchTrends };
// One play, as Marquee's own log keeps it. `measured` is false for a play imported from
// Plex's history, which never recorded how long anyone actually watched.
export type PlayRow = {
  id: number; when: number; ago: string; ended: number | null; user: string; title: string;
  sub: string; kind: "movie" | "episode"; lib: string; rk: string; showRk: string | null;
  poster: string | null; minutes: number; measured: boolean; device: string; platform: string;
  product: string; decision: string; quality: string; pct: number | null;
};
export type PlayPage = { total: number; limit: number; offset: number; items: PlayRow[] };
export type WatcherRow = {
  name: string; plays: number; hours: number; films: number; shows: number;
  last: string; first: string;
};
export type StudioStats = {
  period: string; empty: boolean; plays: number; watchHours: number; activeUsers: number;
  measuredHours?: number; measuredPct?: number;
  // plays split by kind, and how many *different* titles those plays covered
  filmPlays?: number; episodePlays?: number; films?: number; shows?: number;
  byPlatform?: { name: string; plays: number; hours: number }[];
  byDecision?: { name: string; plays: number; hours: number }[];
  byDevice?: { name: string; plays: number; hours: number }[];
  peak?: { streams: number; at: string | null };
  record?: { plays: number; first: number | null; last: number | null; measured: number };
  // `full` is the bucket spelled out ("Sat, Dec 5"), for a tooltip; `label` is the short axis tick
  series: { label: string; full?: string; plays: number; hours?: number }[];
  // the same-length stretch just before this one (absent for "all time")
  prev?: { plays: number; watchHours: number } | null;
  // plays by weekday (Sunday first) and hour of day, local time: 7 rows of 24
  heat?: number[][];
  byLibrary: { name: string; plays: number }[];
  topUsers: { name: string; plays: number; hours: number; last: string }[];
  topTitles: { title: string; plays: number; hours?: number; users?: number; type: string; poster: string | null }[];
};
export type YearReview = { year: number; scope: string; empty: boolean; totalPlays: number; movies?: number; shows?: number; uniqueTitles?: number; byMonth?: number[]; peakMonth?: string; peakMonthPlays?: number; topTitles?: { title: string; plays: number; type: "show" | "movie"; poster: string | null }[]; topGenres?: { name: string; plays: number }[]; firstAt?: string; lastAt?: string };
export type StudioSettings = { services: { name: string; url: string; online: boolean; detail?: string }[]; roots: string[]; paths: Record<string, string>; host?: string };
export type HealthCheck = { id: string; label: string; ok: boolean; count: number; note: string; items: { name: string; rk?: string }[] };
export type StudioHealth = { movies: number; shows: number; kids: number; universes: number; checks?: HealthCheck[] };
export type CalendarItem = { title: string; poster: string | null; date: string; tag: string; tone: string; sub: string; kind: string; arr?: string; monitorId?: number; monitored?: boolean; seriesMonitored?: boolean; hasFile?: boolean; queued?: boolean; out?: boolean; tmdb?: number | null; rk?: string | null };
export type BuildLibItem = { rk: string; title: string; year: number | null; kind: string; poster: string | null };
export type RawUniverseCard = { id: string; name: string; accent: string; mode: string; members: number };
export type RawUniverse = { id: string; name: string; accent?: string; members?: string[]; mode?: string; order?: string; hero?: string; summary?: string };
export type ResolvedMember = { title: string; poster: string | null; kind: string; year: number | null; owned: boolean; rk?: string; tmdb?: number };
// part: a season ("fs-s:<show id>:<season>", its poster) or an episode (its own id, its picture)
// of a show Marquee indexed itself; `sub` is the line under the name in the picker.
export type ArtTarget = { type: "item" | "collection" | "universe"; id: string; title: string; year: number | null; poster: string | null; count?: number; part?: "season" | "episode"; sub?: string };
/** The owner's sheet for one page's theme music (see server/themes.py, describe()). */
export type ThemeSheet = {
  ok: boolean; error?: string; choice?: string; options?: { v: string; t: string }[];
  now?: { state: string; key?: string; v?: string; url?: string };
  name?: string; start?: number | null; startChosen?: boolean; length?: number | null; working?: boolean;
};
export type ArtOption = { key: string; thumb: string | null; selected: boolean; provider: string };

export type ContentFilter = { on: boolean; profanity: "off" | "light" | "standard" | "strict" | "custom"; wordCats?: Record<string, boolean>; customWords?: string[]; skip: Record<string, boolean>; sexualLevel?: "light" | "standard" | "strict" };
export type Profile = { id: string; name: string; color: string; kid: boolean; maxRating?: string; libs?: string[]; blockGenres?: string[]; filter?: ContentFilter; locked?: boolean; guest?: boolean };
export type FilterCut = { id?: string; start: number; end: number; action: "mute" | "skip"; category: string; auto?: boolean; severity?: number };
export type PlayFilter = { on: boolean; level: string; scanned: boolean; noSubs: boolean; cuts: FilterCut[]; counts: { profanity: number; scenes: number } };
export type FilterReport = { scanned: boolean; visionScanned: boolean; subsSource: "embedded" | "ai" | "none" | "pending"; duration: number; profanity: { total: number; byCategory: Record<string, number>; topWords: [string, number][] }; scenes: { total: number; byCategory: Record<string, number>; bySource: Record<string, number>; list: { start: number; end: number; category: string; source: string; action: string }[] } };
export type FilterProgress = {
  total: number; visionDone: number; pct: number;
  vision: { running: string | null; queued: number; bulk: boolean; available: boolean; enabled: boolean };
  subs: { running: string | null; queued: number; done: number; bulk: boolean; device: string; available: boolean; enabled: boolean };
};
export type Release = { guid: string; indexerId: number; title: string; quality: string | null; size: number; seeders: number | null; leechers: number | null; ageHours: number | null; indexer: string | null; protocol: string | null; approved: boolean; rejected: string; score: number };
// Studio "Wanted": everything Sonarr and Radarr are still looking for, as one list.
export type WantedStatus = "missing" | "not_out_yet" | "upgrade_wanted";
export type WantedEpisode = { id: number; season: number; episode: number; label: string; title: string; airDate: string | null; inQueue: boolean };
type WantedBase = { key: string; id: number; instance: "main" | "4k"; instanceName: string; title: string; year: number | null; tmdb: number | null; poster: string | null; status: WantedStatus; added: string | null };
export type WantedFilm = WantedBase & { kind: "movie"; inQueue: boolean; lastSearch: string | null; release: { inCinemas: string | null; digital: string | null; physical: string | null; date: string | null; label: string } };
export type WantedShow = WantedBase & { kind: "tv"; count: number; next: string[]; oldestAir: string | null; newestAir: string | null; inQueue: number; episodes: WantedEpisode[] };
export type WantedRow = WantedFilm | WantedShow;
export type WantedTotals = { filmsMissing: number; filmsNotOut: number; filmUpgrades: number; episodesMissing: number; showsMissing: number; episodeUpgrades: number; upgrades: number; inQueue: number };
export type WantedPage = { ok: boolean; items: WantedRow[]; page: number; pages: number; total: number; size: number; totals: WantedTotals; instances: { name: string; instance: string; kind: string; up: boolean; error?: string }[]; built: number };
export type WantedResult = { ok: boolean; error?: string; notOut?: boolean; started?: number; stopped?: number; films?: number; shows?: number; episodes?: number; skippedNotOut?: number; skipped?: { id: number; title?: string; why: string }[] };
export type ShowGrid = { ok: boolean; inArr: boolean; seriesId?: number; missing?: number; seasons: { season: number; owned: number; total: number; missing: number; queued: number; upcoming: number; episodes: { episode: number; title: string; airDate: string | null; hasFile: boolean; monitored: boolean; aired: boolean; queued: boolean }[] }[] };
export type RatingChoice = { id: string; label: string; rank: number | null };
// A title's details as the owner can edit them (a server on its own library).
export type TitleDetailValues = { title: string; year: number | null; summary: string; genres: string[]; contentRating: string | null };
export type TitleDetails = { ok: boolean; error?: string; id?: string; kind?: "movie" | "show"; homeVideo?: boolean; values?: TitleDetailValues; edited?: string[]; was?: Partial<TitleDetailValues>; ratings?: string[] };
export type Me = { profile: Profile | null; kid: boolean; guest: boolean; fullAccess?: boolean; allowedKinds: string[]; studio: boolean; ownLibrary?: boolean; canDelete?: boolean; ratings: RatingChoice[] };
// What deleting a title's files would remove (servers on their own library). `check` is handed
// back with the confirmation so exactly this list is what gets deleted.
export type DeletePlan = { ok: boolean; error?: string; id?: string; title?: string; scope?: "film" | "show" | "season" | "episode"; episodes?: number;
  files?: { path: string; size: number }[]; bytes?: number; folders?: string[]; folderNote?: string; blocked?: string; check?: string; what?: string;
  seasons?: { season: number; episodes: { id: string; episode: number; title: string }[] }[] };
export type Share = { id: string; name: string; pin?: string; email?: string; maxRating: string; libs: string[]; fullAccess?: boolean; kid?: boolean; filter?: ContentFilter | null; created: number; lastSeen: number; url: string; token: string };

// Where invite links point, decided by the server: reach says who can open it.
export type LinkAddress = { url: string; reach: "anywhere" | "home" | "none"; using: string };

export type PlexLib = { key: string; title: string; type: string; count: number | null };
export type MegaSettings = {
  server_name: string; plex_url: string; plex_token: boolean; tmdb_key: boolean; fanart_key: boolean;
  port: number; sync_art_to_plex: boolean; ui_scale: number; sections: Record<string, [string, string][]>;
  hw_transcode: "auto" | "off"; max_quality: string; fs_scan: boolean; scan_interval_min: number; collapse_collections: boolean;
  disks_always_awake: boolean; audio_lang?: string; sub_lang?: string; sub_mode?: string;
  watch_files?: boolean; allow_delete?: boolean;
  smart_collections: boolean; smart_collection_rules: SmartRule[];
  is_setup: boolean; data_dir: string;
};
export type SmartRule = { id: string; name: string; on?: boolean; kind?: string; genre?: string; yearFrom?: number; yearTo?: number; minRating?: number; resolution?: string; unwatched?: boolean };

export type ServerStatus = {
  server_name: string; port: number; data_dir: string; plex_ok: boolean;
  plex_set?: boolean;   // false = this server runs without Plex (an older server does not say)
  catalog: { movies: number; shows: number; total: number; collections: number; size_mb: number; last_snapshot: number | null };
  imgcache: { files: number; size_mb: number; dir: string };
  encoder: string; hardware: boolean; profiles: number;
  encoder_name?: string;          // the encoder in words: "NVIDIA graphics card", "The processor"
  hw_setting?: "auto" | "off";    // the saved Hardware transcoding setting the encoder was chosen under
  import: { running: boolean; phase: string; items: number };
  warm: { running: boolean; done: number; total: number };
};

export type LiveProgram = { rk: string; title: string; art: string | null; poster: string | null; year?: number; dur: number; start: number; end: number; offset: number };
export type LiveCard = { id: string; name: string; num: number; accent: string; tagline: string };
export type LiveChannel = LiveCard & { now?: LiveProgram; next?: { title: string; start: number } | null; programs?: LiveProgram[] };
export type LiveNow = { channel: LiveCard; now: LiveProgram; next: LiveProgram[]; serverNow: number; error?: string };

// "What should we watch tonight?" (server/tonight.py)
export type TonightOpt = { id: string; label: string };
export type TonightPerson = { id: string; name: string; color: string; kid: boolean; member: boolean; me: boolean; likes: string[]; never: string[]; canEdit: boolean };
export type TonightOccasion = { id: string; label: string; people: string[]; minutes: number; mood: string; kind: string; genres?: string[]; era?: string; minRating?: number; source?: string; saved?: boolean };
export type TonightSetup = { people: TonightPerson[]; times: TonightOpt[]; moods: TonightOpt[]; categories: TonightOpt[]; eras: TonightOpt[]; ratings: TonightOpt[]; sources: TonightOpt[]; occasions: TonightOccasion[]; canManage: boolean };
export type TonightPick = { id: string; playId: string; title: string; year?: number | null; kind: "movie" | "show"; duration: number; runtime: string; contentRating: string; rating?: number | null; genres: string[]; art: string | null; poster: string | null; logo: string | null; label: string | null; reason: string; summary?: string; tagline?: string; why?: string; episodesFit?: number | null; resume?: { season: number; episode: number } | null; next?: string };
export type TonightAsk = { people: string[]; minutes: number; mood?: string; kind?: string; seed?: string; exclude?: string[]; genres?: string[]; era?: string; minRating?: number; source?: string };
export type TonightTry = { minutes?: number; mood?: string; kind?: string; source?: string; clear?: boolean };
export type TonightShelf = { id: string; title: string; note: string; items: TonightPick[] };
export type TonightResult = { picks: TonightPick[]; shelves: TonightShelf[]; seed: string; family: boolean; pool: number; people: string[]; ground: string; empty: { message: string; try: TonightTry | null } | null };
export type TonightTaste = { ok: boolean; person: { id: string; name: string; color: string; kid: boolean }; likes: string[]; never: string[]; noticed: { id: string; label: string; share: number }[]; watched: number; hidden: { id: string; title: string; poster: string | null }[] };
export type TonightPool = { items: TonightPick[]; people: { id: string; name: string; color: string; kid: boolean }[] };

export const api = {
  session: () => get<{ authed: boolean }>("/api/session"),
  profiles: () => get<{ profiles: Profile[]; current: string | null }>("/api/profiles"),
  createProfile: (name: string, color: string, kid: boolean, select = true) =>
    fetch("/api/profiles/create", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, color, kid, select }) }).then((r) => r.json() as Promise<{ ok: boolean; profile: Profile }>),
  selectProfile: (id: string, pin?: string) =>
    fetch("/api/profiles/select", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, pin }) }).then((r) => r.json() as Promise<{ ok: boolean; locked?: boolean }>)
      .then((d) => { if (d.ok) window.dispatchEvent(new Event("marquee-profile-changed")); return d; }),   // this device's notifications follow the profile
  switchProfile: () => fetch("/api/profiles/switch", { method: "POST" }).then((r) => r.json() as Promise<{ ok: boolean }>),
  deleteProfile: (id: string) =>
    fetch("/api/profiles/delete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) }).then((r) => r.json() as Promise<{ ok: boolean }>),
  updateProfile: (id: string, patch: { name?: string; color?: string; kid?: boolean; maxRating?: string; libs?: string[]; pin?: string; blockGenres?: string[]; filter?: ContentFilter }) =>
    fetch("/api/profiles/update", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, ...patch }) }).then((r) => r.json() as Promise<{ ok: boolean; profile: Profile }>),
  // Content filter (profanity mute + scene skips)
  playFilter: (id: string, lvl?: string) => get<PlayFilter>(`/api/filter?id=${encodeURIComponent(id)}${lvl ? `&lvl=${lvl}` : ""}`),
  filterDetail: (id: string) => get<{ scanned: boolean; noSubs: boolean; cuts: FilterCut[] }>(`/api/filter/detail?id=${encodeURIComponent(id)}`),
  filterScan: (id: string) => fetch("/api/filter/scan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) }).then((r) => r.json() as Promise<{ ok: boolean; muted: number }>),
  filterAddCut: (id: string, start: number, end: number, action: string, category: string) =>
    fetch("/api/filter/cut", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, start, end, action, category }) }).then((r) => r.json() as Promise<{ ok: boolean; cut: FilterCut }>),
  filterDelCut: (id: string, cutId: string) =>
    fetch("/api/filter/cut/delete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, cutId }) }).then((r) => r.json() as Promise<{ ok: boolean }>),
  filterImport: (id: string, opts: { text?: string; url?: string; offset?: number }) =>
    fetch("/api/filter/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, ...opts }) }).then((r) => r.json() as Promise<{ ok: boolean; added?: number; byCategory?: Record<string, number>; error?: string }>),
  // Filter LIBRARY — load lists once, auto-match every title
  filterLibrary: () => get<{ total: number; dir: string }>("/api/filter/library"),
  filterLibraryUpload: (files: { name: string; text: string }[]) =>
    fetch("/api/filter/library/upload", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ files }) }).then((r) => r.json() as Promise<{ ok: boolean; added: number; total: number }>),
  filterLibraryScan: (folder: string) =>
    fetch("/api/filter/library/scan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ folder }) }).then((r) => r.json() as Promise<{ ok: boolean; imported: number; total: number }>),
  filterLibraryClear: () =>
    fetch("/api/filter/library/clear", { method: "POST" }).then((r) => r.json() as Promise<{ ok: boolean }>),
  // AI subtitle generation — give every title subtitles so the filter always works
  subgenStatus: () => get<{ available: boolean; enabled: boolean; running: string | null; runningTitle: string; queued: number; done: number; model: string; bulk: { running: boolean; total: number; checked: number; queued: number } }>("/api/subgen/status"),
  subgenSet: (enabled: boolean) =>
    fetch("/api/subgen/set", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled }) }).then((r) => r.json() as Promise<{ ok: boolean; enabled: boolean }>),
  subgenBulk: () => fetch("/api/subgen/bulk", { method: "POST" }).then((r) => r.json() as Promise<{ ok: boolean; already?: boolean; error?: string }>),
  subgenBulkStop: () => fetch("/api/subgen/bulk/stop", { method: "POST" }).then((r) => r.json() as Promise<{ ok: boolean }>),
  // AI scene detection (nudity/sexual) — auto-flag scenes across the whole library
  visionStatus: () => get<{ available: boolean; enabled: boolean; running: string | null; runningTitle: string; queued: number; done: number; bulk: { running: boolean; total: number; checked: number; queued: number } }>("/api/vision/status"),
  visionSet: (enabled: boolean) =>
    fetch("/api/vision/set", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled }) }).then((r) => r.json() as Promise<{ ok: boolean; enabled: boolean }>),
  visionBulk: () => fetch("/api/vision/bulk", { method: "POST" }).then((r) => r.json() as Promise<{ ok: boolean; already?: boolean; error?: string }>),
  visionBulkStop: () => fetch("/api/vision/bulk/stop", { method: "POST" }).then((r) => r.json() as Promise<{ ok: boolean }>),
  filterProgress: () => get<FilterProgress>("/api/filter/progress"),
  filterPrepare: (id: string) => fetch("/api/filter/prepare", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) }).then((r) => r.json() as Promise<{ ok: boolean; subs: boolean; vision: boolean; read?: boolean; need?: boolean }>),
  filterReport: (id: string) => get<FilterReport>(`/api/filter/report?id=${encodeURIComponent(id)}`),
  me: () => get<Me>("/api/me"),
  shares: () => get<{ shares: Share[]; address?: LinkAddress; plex?: boolean }>("/api/shares"),
  shareCreate: (name: string, maxRating = "", libs: string[] = [], email = "") =>
    fetch("/api/shares/create", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, maxRating, libs, email }) }).then((r) => r.json() as Promise<{ ok: boolean; share: Share }>),
  sharesImport: () =>
    fetch("/api/shares/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ maxRating: "", libs: [] }) }).then((r) => r.json() as Promise<{ ok: boolean; created: Share[] }>),
  shareRevoke: (id: string) =>
    fetch("/api/shares/revoke", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) }).then((r) => r.json() as Promise<{ ok: boolean }>),
  sharePin: (id: string, pin?: string) =>
    fetch("/api/shares/pin", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, pin }) }).then((r) => r.json() as Promise<{ ok: boolean; pin?: string; error?: string }>),
  shareUpdate: (id: string, patch: Partial<Pick<Share, "name" | "email" | "maxRating" | "libs" | "fullAccess" | "kid" | "filter">>) =>
    fetch("/api/shares/update", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, patch }) }).then((r) => r.json() as Promise<{ ok: boolean; member?: Share; error?: string }>),
  join: (token: string) =>
    fetch("/api/join", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) }).then((r) => r.json() as Promise<{ ok: boolean; name?: string }>),
  status: () => get<ServerStatus>("/api/status"),
  rescan: () => fetch("/api/library/rescan", { method: "POST" }).then((r) => r.json() as Promise<{ running: boolean; phase: string }>),
  warmArtwork: () => get<{ running: boolean; total: number }>("/api/imgcache/warm"),
  clearArtwork: () => fetch("/api/imgcache/clear", { method: "POST" }).then((r) => r.json() as Promise<{ cleared: number }>),
  login: (pin: string) =>
    fetch("/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pin }) })
      .then((r) => r.json() as Promise<{ ok: boolean }>),
  home: () => get<Home>("/api/home"),
  studioSessions: () => get<{ items: StudioSession[] }>("/api/studio/sessions"),
  studioStorage: () => get<{ items: StudioDrive[] }>("/api/studio/storage"),
  maintenance: () => get<MaintenanceOverview>("/api/studio/maintenance"),
  maintenanceRun: (what: "backup" | "optimize" | "cleartranscodes" | "deletebackup" | "restore", name?: string) =>
    fetch("/api/studio/maintenance/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ what, name }) }).then((r) => r.json() as Promise<MaintenanceResult>),
  network: () => get<NetworkInfo>("/api/studio/network"),
  logs: (which: string, lines = 200) => get<LogTail>(`/api/studio/logs?which=${which}&lines=${lines}`),
  // Library manager: libraries, the folders they read, drives and scans
  libraries: () => get<LibraryOverview>("/api/studio/libraries"),
  fsDrives: () => get<{ drives: FsDrive[]; sep: string }>("/api/studio/fs/drives"),
  fsList: (path: string) => get<FsListing>(`/api/studio/fs/list?path=${encodeURIComponent(path)}`),
  libraryList: () => get<{ items: { kind: string; name: string; type: "movie" | "show"; path: string; custom: boolean; empty?: boolean; videos?: boolean }[]; books?: { audiobooks: boolean; ebooks: boolean } }>("/api/libraries"),
  libraryCreate: (name: string, type: "movie" | "show" | "video") =>
    fetch("/api/studio/libraries/create", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, type }) }).then((r) => r.json() as Promise<{ ok: boolean; error?: string; kind?: string; name?: string }>),
  libraryRename: (kind: string, name: string) =>
    fetch("/api/studio/libraries/rename", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, name }) }).then((r) => r.json() as Promise<{ ok: boolean; error?: string }>),
  libraryDelete: (kind: string) =>
    fetch("/api/studio/libraries/delete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind }) }).then((r) => r.json() as Promise<{ ok: boolean; error?: string }>),
  libraryScan: (kind?: string) =>
    fetch("/api/studio/libraries/scan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: kind || "" }) }).then((r) => r.json() as Promise<{ ok: boolean; error?: string; scan?: LibScanState }>),
  libraryFolderAdd: (kind: string, path: string) =>
    fetch("/api/studio/libraries/folder/add", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, path }) }).then((r) => r.json() as Promise<{ ok: boolean; error?: string }>),
  libraryFolderRemove: (kind: string, path: string) =>
    fetch("/api/studio/libraries/folder/remove", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, path }) }).then((r) => r.json() as Promise<{ ok: boolean; error?: string; removedTitles?: number; removedEpisodes?: number }>),
  studioStop: (sessionId: string, reason?: string) =>
    fetch("/api/studio/stop", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionId, reason }) }).then((r) => r.json() as Promise<{ ok: boolean; error?: string }>),
  studioDiscover: () => get<{ sections: DiscoverSection[]; items: TmdbCard[] }>("/api/studio/discover"),
  studioArtUpload: (file: Blob) => fetch("/api/art/upload", { method: "POST", headers: { "Content-Type": file.type || "application/octet-stream" }, body: file }).then((r) => r.json() as Promise<{ ok: boolean; url?: string; error?: string }>),
  studioGenres: (media: string) => get<{ genres: Genre[] }>(`/api/studio/genres?media=${media}`),
  studioDiscoverGenre: (media: string, genre: number) => get<{ items: TmdbCard[] }>(`/api/studio/discover/genre?media=${media}&genre=${genre}`),
  studioSearch: (q: string) => get<{ items: TmdbCard[] }>(`/api/studio/search?q=${encodeURIComponent(q)}`),
  studioTmdb: (id: number, type: string) => get<TmdbDetail>(`/api/studio/tmdb?id=${id}&type=${type}`),
  studioHealth: () => get<StudioHealth>("/api/studio/health"),
  studioDownloads: () => get<StudioDownloads>("/api/studio/downloads"),
  studioResumeDownloads: () =>
    fetch("/api/studio/downloads/resume", { method: "POST" }).then((r) => r.json() as Promise<{ ok: boolean; sab: boolean; qbit: boolean }>),
  studioDownloadAction: (client: string, id: string, action: "pause" | "resume" | "delete") =>
    fetch("/api/studio/download/action", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client, id, action }) }).then((r) => r.json() as Promise<{ ok: boolean; error?: string }>),
  studioRecoverDownloads: () =>
    fetch("/api/studio/downloads/recover", { method: "POST" }).then((r) => r.json() as Promise<{ ok?: boolean; fixed?: number; checked?: number }>),
  scanFilesystem: () => fetch("/api/catalog/scan", { method: "POST" }).then((r) => r.json() as Promise<{ ok?: boolean; added?: number; running?: boolean }>),
  studioRequests: () => get<{ items: RequestItem[]; pending: number; counts?: Record<string, number> }>("/api/studio/requests"),
  // Discover — browse anything TMDB has, and the request book behind it
  discoverMeta: (media: string) => get<DiscoverMeta>(`/api/discover/meta?media=${media}`),
  discoverGaps: () => get<Gaps>("/api/discover/gaps"),
  discoverBrowse: (p: Record<string, string | number | undefined>) =>
    get<BrowsePage>("/api/discover/browse?" + new URLSearchParams(
      Object.entries(p).filter(([, v]) => v !== undefined && v !== "" && v !== null)
        .map(([k, v]) => [k, String(v)])).toString()),
  discoverSearch: (q: string, page = 1) =>
    get<BrowsePage>(`/api/discover/search?q=${encodeURIComponent(q)}&page=${page}`),
  discoverTitle: (tmdb: number | string, type: string) =>
    get<any>(`/api/discover/title?tmdb=${tmdb}&type=${type}`),
  requests: (p: Record<string, string | number | undefined> = {}) =>
    get<RequestBook>("/api/requests?" + new URLSearchParams(
      Object.entries(p).filter(([, v]) => v !== undefined && v !== "")
        .map(([k, v]) => [k, String(v)])).toString()),
  requestsPeople: () => get<{ items: RequestPerson[]; limit: number }>("/api/requests/people"),
  requestCreate: (tmdb: number, type: string, seasons?: number[], is4k?: boolean) =>
    fetch("/api/request", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: tmdb, type, seasons, is4k }) })
      .then((r) => r.json() as Promise<{ ok: boolean; status?: string; id?: number; message?: string; error?: string }>),
  requestDecide: (id: number, action: "approve" | "decline" | "delete" | "retry") =>
    fetch("/api/request/decide", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, action }) })
      .then((r) => r.json() as Promise<{ ok: boolean; status?: string; detail?: string; error?: string }>),
  studioRequestAction: (id: number, action: "approve" | "decline") =>
    fetch("/api/studio/request/action", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, action }) }).then((r) => r.json() as Promise<{ ok: boolean; action?: string; error?: string }>),
  studioSentinel: () => get<SentinelState>("/api/studio/sentinel"),
  studioSentinelRecover: () => fetch("/api/studio/sentinel/recover", { method: "POST" }).then((r) => r.json() as Promise<SentinelRecovery>),
  studioServices: () => get<{ items: ServiceItem[]; up: number; total: number }>("/api/studio/services"),
  studioServiceRestart: (name: string) =>
    fetch("/api/studio/service/restart", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) }).then((r) => r.json() as Promise<{ ok: boolean; error?: string }>),
  studioVitals: () => get<StudioVitals>("/api/studio/vitals"),
  studioActivity: () => get<{ items: ActivityItem[] }>("/api/studio/activity"),
  studioHistory: () => get<StudioHistory>("/api/studio/history"),
  studioStats: (period: string, user?: string) =>
    get<StudioStats>(`/api/studio/stats?period=${encodeURIComponent(period)}` + (user ? `&user=${encodeURIComponent(user)}` : "")),
  studioWatchers: (period = "all") => get<{ period: string; items: WatcherRow[] }>(`/api/studio/users?period=${period}`),
  studioPlays: (p: Record<string, string | number | undefined> = {}) =>
    get<PlayPage>("/api/studio/plays?" + new URLSearchParams(
      Object.entries(p).filter(([, v]) => v !== undefined && v !== "")
        .map(([k, v]) => [k, String(v)])).toString()),
  // Re-reads Plex's own history into the play log. `force` throws away the previously
  // imported rows first, so a fixed import (better runtimes, say) replaces the old one.
  studioPlaysImport: (force = false) =>
    get<{ ok: boolean; imported?: number; plays?: number }>(`/api/studio/plays/import${force ? "?force=1" : ""}`),
  studioReleases: (tmdb: number, type: string, season?: number, episode?: number) =>
    get<{ ok: boolean; type?: string; error?: string; releases?: Release[] }>(
      `/api/studio/releases?tmdb=${tmdb}&type=${type}${season != null ? `&season=${season}` : ""}${episode != null ? `&episode=${episode}` : ""}`),
  studioReleaseGrab: (type: string, guid: string, indexerId: number) =>
    fetch("/api/studio/release/grab", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type, guid, indexerId }) }).then((r) => r.json() as Promise<{ ok: boolean; error?: string }>),
  studioAutoGrab: (tmdb: number, type: string, season?: number, episode?: number) =>
    fetch("/api/studio/autograb", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tmdb, type, season, episode }) }).then((r) => r.json() as Promise<{ ok: boolean; grabbed?: string; quality?: string; error?: string }>),
  studioWanted: (p: { kind?: string; status?: string; sort?: string; q?: string; page?: number; fresh?: boolean } = {}) =>
    get<WantedPage>("/api/studio/wanted?" + new URLSearchParams({ kind: p.kind || "all", status: p.status || "all", sort: p.sort || "recent", q: p.q || "", page: String(p.page || 1), ...(p.fresh ? { fresh: "1" } : {}) }).toString()),
  studioWantedSearch: (kind: "movie" | "episode" | "series" | "all_missing", ids: number[] = [], instance: string = "main", force = false) =>
    fetch("/api/studio/wanted/search", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, ids, instance, force }) }).then((r) => r.json() as Promise<WantedResult>),
  studioWantedUnmonitor: (kind: "movie" | "episode" | "series", ids: number[], instance: string = "main") =>
    fetch("/api/studio/wanted/unmonitor", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, ids, instance }) }).then((r) => r.json() as Promise<WantedResult>),
  studioShowGrid: (tmdb: number) => get<ShowGrid>(`/api/studio/show-grid?tmdb=${tmdb}`),
  yearReview: (year?: number) => get<YearReview>(`/api/yearreview${year ? `?year=${year}` : ""}`),
  studioSettings: () => get<StudioSettings>("/api/studio/settings"),
  studioCalendar: (start?: string, end?: string) => get<{ items: CalendarItem[] }>(`/api/studio/calendar${start && end ? `?start=${start}&end=${end}` : ""}`),
  studioShowGet: (tmdb: number, season?: number, episode?: number) =>
    fetch("/api/studio/show/get", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tmdb, season, episode }) }).then((r) => r.json() as Promise<{ ok: boolean; count?: number; upcoming?: number; message?: string; error?: string }>),
  studioCalendarGet: (arr: string, kind: string, id: number) =>
    fetch("/api/studio/calendar/get", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ arr, kind, id }) }).then((r) => r.json() as Promise<{ ok: boolean; error?: string }>),
  studioCalendarMonitor: (arr: string, kind: string, id: number, monitored: boolean) =>
    fetch("/api/studio/calendar/monitor", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ arr, kind, id, monitored }) }).then((r) => r.json() as Promise<{ ok: boolean; monitored?: boolean; error?: string }>),
  buildSearch: (q: string) => get<{ library: BuildLibItem[]; tmdb: TmdbCard[] }>(`/api/studio/build/search?q=${encodeURIComponent(q)}`),
  universesRaw: () => get<{ items: RawUniverseCard[] }>("/api/studio/universes/raw"),
  universeRaw: (id: string) => get<RawUniverse>(`/api/studio/universe/raw?id=${encodeURIComponent(id)}`),
  universeMembers: (id: string) => get<{ members: ResolvedMember[] }>(`/api/studio/universe/members?id=${encodeURIComponent(id)}`),
  universeCreate: (name: string, accent: string) =>
    fetch("/api/studio/universe/create", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, accent }) }).then((r) => r.json() as Promise<RawUniverse>),
  universeUpdate: (patch: Partial<RawUniverse> & { id: string }) =>
    fetch("/api/studio/universe/update", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) }).then((r) => r.json() as Promise<RawUniverse>),
  universeDelete: (id: string) =>
    fetch("/api/studio/universe/delete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) }).then((r) => r.json() as Promise<{ ok: boolean }>),
  studioArtBrowse: (scope: string, q: string, start: number, size = 24, lib = "") => get<{ items: ArtTarget[]; total: number }>(`/api/studio/art/browse?scope=${scope}&q=${encodeURIComponent(q)}&start=${start}&size=${size}&lib=${lib}`),
  studioTheme: (type: string, id: string) =>
    fetch(`/api/studio/theme?type=${type}&id=${encodeURIComponent(id)}`, { headers: { Accept: "application/json" } }).then((r) => r.json() as Promise<ThemeSheet>),
  studioThemeSet: (type: string, id: string, sel: { choice: string; url?: string; start?: number | null }) =>
    fetch("/api/studio/theme/set", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type, id, ...sel }) }).then((r) => r.json() as Promise<ThemeSheet>),
  studioThemeUpload: (type: string, id: string, file: File) =>
    fetch(`/api/studio/theme/upload?type=${type}&id=${encodeURIComponent(id)}&name=${encodeURIComponent(file.name)}`, { method: "POST", headers: { "Content-Type": file.type || "application/octet-stream" }, body: file }).then((r) => r.json() as Promise<ThemeSheet>),
  studioArtOptions: (type: string, id: string, kind: string) => get<{ items: ArtOption[]; override?: string | null; current?: string | null }>(`/api/studio/art/options?type=${type}&id=${encodeURIComponent(id)}&kind=${kind}`),
  studioArtSet: (type: string, id: string, kind: string, sel: { key?: string; url?: string; clear?: boolean }) =>
    fetch("/api/studio/art/set", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type, id, kind, ...sel }) }).then((r) => r.json() as Promise<{ ok: boolean; error?: string }>),
  studioTpdbImport: (url: string, kind: string) =>
    fetch("/api/studio/art/tpdb/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url, kind }) }).then((r) => r.json() as Promise<{ ok: boolean; name?: string; total?: number; saved?: number; matched?: number; error?: string }>),
  studioTpdbSets: () => get<{ sets: { url: string; name: string; at: number; kind: string; count: number; matched: number }[] }>("/api/studio/art/tpdb/sets"),
  studioTpdbRemove: (url: string) =>
    fetch("/api/studio/art/tpdb/remove", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url }) }).then((r) => r.json() as Promise<{ ok: boolean }>),
  updateStatus: () => get<{ version: string; latest: string | null; available: boolean; notes: string; publisher: boolean; docker: boolean; manifestUrl: string; sharedSets: number }>("/api/update/status"),
  updateApplySharedSets: () => fetch("/api/update/sharedsets", { method: "POST" }).then((r) => r.json() as Promise<{ ok: boolean; sets?: number; matched?: number; total?: number }>),
  changelog: () => get<{ changelog: string; version: string }>("/api/changelog"),
  updateApply: () => fetch("/api/update/apply", { method: "POST" }).then((r) => r.json() as Promise<{ ok: boolean; applying?: boolean; version?: string; error?: string }>),
  updatePublish: (notes: string, bump: "patch" | "minor" | "major") =>
    fetch("/api/update/publish", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ notes, bump }) }).then((r) => r.json() as Promise<{ ok: boolean; version?: string; error?: string }>),
  itemRefresh: (id: string) =>
    fetch("/api/item/refresh", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) }).then((r) => r.json() as Promise<{ ok: boolean; error?: string }>),
  itemDetails: (id: string) => get<TitleDetails>(`/api/item/details?id=${encodeURIComponent(id)}`),
  itemDetailsSave: (id: string, patch: Partial<TitleDetailValues> & { reset?: string[] | "all" }) =>
    fetch("/api/item/details", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, ...patch }) }).then((r) => r.json() as Promise<TitleDetails>),
  itemWatched: (id: string, watched: boolean) =>
    fetch("/api/item/watched", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, watched }) }).then((r) => r.json() as Promise<{ ok: boolean; error?: string }>),
  deletePlan: (id: string, season?: number, episode?: string) =>
    fetch("/api/item/delete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, season, episode }) }).then((r) => r.json() as Promise<DeletePlan>),
  deleteFiles: (id: string, check: string, season?: number, episode?: string) =>
    fetch("/api/item/delete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, season, episode, check, confirm: true }) }).then((r) => r.json() as Promise<{ ok: boolean; error?: string; removed?: number; freed?: number; gone?: boolean; changed?: boolean }>),
  clearProgress: (id: string) =>
    fetch("/api/progress/clear", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) }).then((r) => r.json() as Promise<{ ok: boolean }>),
  matchSearch: (rk: string, q: string) =>
    get<{ ok: boolean; items: MatchCandidate[]; error?: string }>(`/api/studio/match/search?rk=${encodeURIComponent(rk)}${q ? `&q=${encodeURIComponent(q)}` : ""}`),
  matchApply: (rk: string, guid: string, name: string) =>
    fetch("/api/studio/match/apply", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rk, guid, name }) }).then((r) => r.json() as Promise<{ ok: boolean; error?: string }>),
  studioGrab: (tmdb: number, type: "movie" | "tv" = "movie", is4k = false, season?: number) =>
    fetch("/api/studio/grab", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tmdb, type, is4k, season }) }).then((r) => r.json() as Promise<{ ok: boolean; status?: string; error?: string }>),
  studioRequest: (id: number, type: string, is4k: boolean, seasons?: number[] | "all") =>
    fetch("/api/studio/request", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, type, is4k, seasons }) })
      .then((r) => r.json() as Promise<{ ok: boolean; status: string; message?: string; error?: string; id?: number }>),
  item: (id: string) => get<Item>(`/api/item?id=${encodeURIComponent(id)}`),
  trailerKey: (tmdb: number, type: string) => get<{ key: string | null }>(`/api/trailer?tmdb=${tmdb}&type=${type}`),
  previewId: (id: string, kind?: string) => get<{ rk: string | null }>(`/api/preview?id=${encodeURIComponent(id)}${kind ? `&kind=${encodeURIComponent(kind)}` : ""}`),
  playinfo: (id: string) => get<PlayInfo>(`/api/playinfo?id=${encodeURIComponent(id)}`),
  // A title's page or the player opened: the server wakes the disk and makes the opening pieces
  // of video now, so Play starts at once. `direct` = this player reads the file as it is.
  ready: (id: string, direct = false) => { fetch(`/api/ready?id=${encodeURIComponent(id)}${direct ? "&direct=1" : ""}`).catch(() => {}); },
  // Cinema mode: pre-roll trailer number `i` began playing, so it is not offered again for a week.
  cinemaSeen: (key: string, i: number) => { fetch("/api/cinema/seen", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key, i }) }).catch(() => {}); },
  castToken: (id: string) => get<{ token: string; ttl: number }>(`/api/casttoken?id=${encodeURIComponent(id)}`),
  trickplay: (id: string) => get<{ status: string; count?: number; rows?: number }>(`/api/trickplay?id=${encodeURIComponent(id)}`),
  next: (id: string) => get<NextEpisode>(`/api/next?id=${encodeURIComponent(id)}`),
  seasons: (id: string) => get<{ seasons: SeasonBlock[] }>(`/api/seasons?id=${encodeURIComponent(id)}`),
  // The answer says when the owner has stopped this stream from Studio (and why).
  progress: (id: string, time: number, duration: number, state: "playing" | "paused" | "stopped"): Promise<StreamStopped | null> =>
    fetch("/api/progress", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, time, duration, state }), keepalive: true })
      .then((r) => (r.ok ? (r.json() as Promise<StreamStopped>) : null)).catch(() => null),
  // The stream failed: was it stopped by the owner? Notes nothing.
  stoppedCheck: (id: string): Promise<StreamStopped | null> =>
    fetch("/api/progress", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, check: true }) })
      .then((r) => (r.ok ? (r.json() as Promise<StreamStopped>) : null)).catch(() => null),
  libraryHome: (kind: string) => get<{ hero: Item[]; rows: Row[] }>(`/api/library/home?kind=${encodeURIComponent(kind)}`),
  lists: () => get<{ lists: { id: string; name: string; count: number }[] }>("/api/lists"),
  listItems: (id: string) => get<{ id: string; name: string; items: Item[] }>(`/api/list?id=${encodeURIComponent(id)}`),
  listCreate: (name: string, seed?: string) => fetch("/api/lists/create", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, seed }) }).then((r) => r.json() as Promise<{ id: string; name: string }>),
  listSet: (listId: string, itemId: string, add: boolean) => fetch("/api/lists/set", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ listId, itemId, add }) }).then((r) => r.json() as Promise<{ ok: boolean; count?: number }>),
  listDelete: (listId: string) => fetch("/api/lists/delete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ listId }) }).then((r) => r.json() as Promise<{ ok: boolean }>),
  layoutGet: (scope: string) => get<{ order?: string[]; hidden?: string[]; custom?: RowSpec[] }>(`/api/layout?scope=${encodeURIComponent(scope)}`),
  layoutSave: (scope: string, layout: { order?: string[]; hidden?: string[]; custom?: RowSpec[] }) => fetch("/api/layout/save", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ scope, ...layout }) }).then((r) => r.json() as Promise<{ ok: boolean }>),
  markWatched: (id: string, watched: boolean) => fetch("/api/watched", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, watched }) }).then((r) => r.json() as Promise<{ ok: boolean }>),
  tonightPeople: () => get<TonightSetup>("/api/tonight/people"),
  tonightPick: (ask: TonightAsk) => tonightPost<TonightResult>("pick", ask),
  tonightSkip: (ask: TonightAsk & { id: string; keep: string[] }) => tonightPost<{ ok: boolean; pick: TonightPick | null }>("skip", ask),
  tonightNever: (ask: TonightAsk & { id: string; keep?: string[]; title?: string; undo?: boolean; noReplace?: boolean }) => tonightPost<{ ok: boolean; pick: TonightPick | null }>("never", ask),
  tonightPool: (ask: TonightAsk & { n: number }) => tonightPost<TonightPool>("pool", ask),
  tonightTaste: (person: string) => tonightPost<TonightTaste>("taste", { person }),
  tonightTastesSave: (body: { person: string; likes: string[]; never: string[]; restore?: string }) => tonightPost<TonightTaste>("tastes", body),
  tonightOccasion: (body: Record<string, unknown>) => tonightPost<{ ok: boolean; id?: string; error?: string }>("occasion", body),
  watchlist: () => get<{ items: Item[] }>("/api/watchlist"),
  myList: () => get<{ watchlist: Item[]; favorites: Item[]; lists: { id: string; name: string; items: Item[] }[] }>("/api/mylist"),
  watchlistSet: (id: string, add: boolean) => fetch("/api/watchlist/set", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, add }) }).then((r) => r.json() as Promise<{ ok: boolean; count: number; in: boolean }>),
  hiddenSet: (id: string, add: boolean) => fetch("/api/hidden/set", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, add }) }).then((r) => r.json() as Promise<{ ok: boolean; hidden: boolean }>),
  favoriteSet: (id: string, add: boolean) => fetch("/api/favorite/set", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, add }) }).then((r) => r.json() as Promise<{ ok: boolean; favorite: boolean }>),
  rateSet: (id: string, rating: "up" | "down" | null) => fetch("/api/rate/set", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, rating }) }).then((r) => r.json() as Promise<{ ok: boolean; rating: "up" | "down" | null }>),
  notifications: () => get<{ items: Notif[]; count: number; seen: number }>("/api/notifications"),
  notificationsSeen: () => fetch("/api/notifications/seen", { method: "POST" }).then((r) => r.json() as Promise<{ ok: boolean }>),
  notificationsDismiss: (id: string) => fetch("/api/notifications/dismiss", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) }).then((r) => r.json() as Promise<{ ok: boolean; count: number }>),
  notificationsClear: () => fetch("/api/notifications/clear", { method: "POST" }).then((r) => r.json() as Promise<{ ok: boolean }>),
  collectionAdd: (collId: string, itemId: string) => fetch("/api/collection/add", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ collId, itemId }) }).then((r) => r.json() as Promise<{ ok: boolean; error?: string }>),
  library: (kind: string, q: LibraryQuery = {}) => {
    const p = new URLSearchParams({ kind, sort: q.sort ?? "added", genre: q.genre ?? "", start: String(q.start ?? 0), size: String(q.size ?? 60) });
    if (q.unwatched) p.set("unwatched", "1");
    return get<LibraryResp>(`/api/library?${p}`);
  },
  search: (q: string, facets?: { genre?: string; yearFrom?: number; yearTo?: number; minRating?: number; resolution?: string; kind?: string; person?: string }) => {
    const p = new URLSearchParams({ q });
    if (facets) for (const [k, v] of Object.entries(facets)) if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
    return get<{ items: Item[]; total: number }>(`/api/search?${p}`);
  },
  person: (name: string) => get<PersonDetail>(`/api/person?name=${encodeURIComponent(name)}`),
  discover: () => get<{ sections: { label: string; items: Item[] }[] }>("/api/discover"),
  trending: (kind: "movie" | "show" | "all" = "movie") => get<{ items: Item[] }>(`/api/trending?kind=${kind}`),
  want: () => get<{ movie: Record<string, "pend" | "req" | "have" | "dl">; tv: Record<string, "pend" | "req" | "have" | "dl"> }>("/api/want"),
  liveChannels: () => get<{ channels: LiveChannel[]; serverNow: number }>("/api/live/channels"),
  liveGuide: (from: number, to: number) => get<{ channels: LiveChannel[]; from: number; to: number; serverNow: number }>(`/api/live/guide?from=${from}&to=${to}`),
  liveNow: (channel: string) => get<LiveNow>(`/api/live/now?channel=${encodeURIComponent(channel)}`),
  setupStatus: () => get<{ needs_setup: boolean }>("/api/setup/status"),
  importStatus: () => get<{ running: boolean; phase: string; catalog: { movies: number; shows: number; total: number }; art_done: number; art_total: number; art_percent: number; unmatched?: number }>("/api/import/status"),
  settings: () => get<MegaSettings>("/api/settings"),
  saveSettings: (patch: Record<string, unknown>) =>
    fetch("/api/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) }).then((r) => r.json() as Promise<MegaSettings>),
  tmdbTest: (key: string) =>
    fetch("/api/settings/tmdb-test", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key }) }).then((r) => r.json() as Promise<{ ok: boolean; error?: string; unreachable?: boolean }>),
  plexTest: (url: string, token: string) =>
    fetch("/api/plex/test", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url, token }) }).then((r) => r.json() as Promise<{ ok: boolean; name?: string; libraries?: PlexLib[]; error?: string }>),
  serviceSettings: () => get<{ items: ServiceSetting[] }>("/api/studio/service-settings"),
  saveServices: (patch: Record<string, string>) =>
    fetch("/api/settings/services", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) }).then((r) => r.json() as Promise<{ items: ServiceSetting[] }>),
  signOutEverywhere: () =>
    fetch("/api/settings/signout-all", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).then((r) => r.json() as Promise<{ ok: boolean; error?: string }>),
  setPin: (pin: string, signout = false) =>
    fetch("/api/settings/pin", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pin, signout }) }).then((r) => r.json() as Promise<{ ok: boolean; error?: string; signedOut?: boolean }>),
  saveFolders: () => get<{ rows: SaveFolder[]; books: { id: string; name: string; path: string; online: boolean }[]; downloads?: boolean }>("/api/studio/save-folders"),
  saveFolderSet: (mt: string, lib: string, path: string) =>
    fetch("/api/settings/request-root", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mt, lib, path }) }).then((r) => r.json() as Promise<{ ok: boolean; error?: string }>),
  bookFolderSet: (id: string, path: string) =>
    fetch("/api/settings/book-root", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, path }) }).then((r) => r.json() as Promise<{ ok: boolean; error?: string }>),
  genres: (kind: string) => get<{ genres: string[] }>(`/api/genres?kind=${kind}`),
  collections: (kind?: string) => get<{ items: CollectionCard[] }>(`/api/collections${kind ? `?kind=${kind}` : ""}`),
  collection: (id: string) => get<SetDetail>(`/api/collection?id=${encodeURIComponent(id)}`),
  universes: () => get<{ items: UniverseCard[] }>("/api/universes"),
  universe: (id: string, order?: string) => get<SetDetail>(`/api/universe?id=${encodeURIComponent(id)}${order ? `&order=${order}` : ""}`),
  health: () => get<{ ok: boolean }>("/api/health"),
  audiobooks: () => get<AbShelf>("/api/audiobooks"),
  audiobook: (id: string) => get<AudiobookDetail>(`/api/audiobook?id=${encodeURIComponent(id)}`),
  audiobookCollection: (id: string) => get<AbCollection>(`/api/audiobook/collection?id=${encodeURIComponent(id)}`),
  audiobookProgress: (id: string, i: number, t: number) =>
    fetch("/api/audiobook/progress", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, i, t }) }).then((r) => r.json() as Promise<{ ok: boolean }>),
  audiobookCovers: (id: string, q?: string) => get<{ candidates: { url: string; thumb: string }[] }>(`/api/audiobook/covers?id=${encodeURIComponent(id)}${q ? `&q=${encodeURIComponent(q)}` : ""}`),
  audiobookSetCover: (id: string, url: string) =>
    fetch("/api/audiobook/cover", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, url }) }).then((r) => r.json() as Promise<{ ok: boolean; ver?: number }>),
  // Ebooks (e-reader)
  ebooks: () => get<EbShelf>("/api/ebooks"),
  ebook: (id: string) => get<EbookDetail>(`/api/ebook?id=${encodeURIComponent(id)}`),
  ebookCollection: (id: string) => get<EbCollection>(`/api/ebook/collection?id=${encodeURIComponent(id)}`),
  ebookProgress: (id: string, cfi: string, pct: number) =>
    fetch("/api/ebook/progress", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, cfi, pct }) }).then((r) => r.json() as Promise<{ ok: boolean }>),
  ebookCovers: (id: string, q?: string) => get<{ candidates: { url: string; thumb: string }[] }>(`/api/ebook/covers?id=${encodeURIComponent(id)}${q ? `&q=${encodeURIComponent(q)}` : ""}`),
  ebookSetCover: (id: string, url: string) =>
    fetch("/api/ebook/cover", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, url }) }).then((r) => r.json() as Promise<{ ok: boolean; ver?: number }>),
  // Unified book artwork selector (Cover / Logo / Background, incl. adaptation art)
  bookArtwork: (media: "audiobook" | "ebook", id: string, kind: "cover" | "logo" | "background", q?: string) =>
    get<{ candidates: { url: string; thumb: string }[]; adaptation: string | null }>(`/api/book/artwork?media=${media}&id=${encodeURIComponent(id)}&kind=${kind}${q ? `&q=${encodeURIComponent(q)}` : ""}`),
  bookArtworkSet: (media: "audiobook" | "ebook", id: string, kind: "cover" | "logo" | "background", url: string) =>
    fetch("/api/book/artwork", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ media, id, kind, url }) }).then((r) => r.json() as Promise<{ ok: boolean }>),
};

// Shared minimal shape for the portrait book-cover component (audiobook or ebook).
export type CoverBook = { id: string; title: string; author: string; cover: string | null };

export type Ebook = {
  id: string; title: string; author: string;
  series?: string | null; seriesIndex?: number | null;
  cover: string | null; logo?: string | null; artBackground?: string | null; bytes: number;
  progress?: { cfi: string; pct: number; u?: number } | null;
};
export type EbookDetail = Ebook & { file: string; seriesBooks?: Ebook[]; progress: { cfi: string; pct: number } | null };
export type EbCollectionCard = { id: string; name: string; author: string; count: number; covers: string[]; books: Ebook[]; background?: string | null };
export type EbCollection = EbCollectionCard;
export type EbAuthorShelf = { author: string; count: number; books: Ebook[] };
export type EbShelf = {
  count: number; featured: Ebook | null; reading: Ebook[];
  collections: EbCollectionCard[]; shelves: EbAuthorShelf[]; books: Ebook[];
};

export type Audiobook = {
  id: string;
  title: string;
  author: string;
  series?: string | null;
  seriesIndex?: number | null;
  cover: string | null;
  logo?: string | null;
  artBackground?: string | null;
  trackCount: number;
  single: boolean;
  bytes: number;
  summary?: string;
  progress?: { i: number; t: number; u?: number; pct?: number } | null;
};
export type AbTrack = { i: number; name: string; url: string };
export type AudiobookDetail = Audiobook & { tracks: AbTrack[]; progress: { i: number; t: number } | null; seriesBooks?: Audiobook[] };
export type AbCollectionCard = { id: string; name: string; author: string; count: number; covers: string[]; books: Audiobook[]; background?: string | null };
export type AbCollection = AbCollectionCard;
export type AbAuthorShelf = { author: string; count: number; books: Audiobook[] };
export type AbShelf = {
  count: number;
  featured: Audiobook | null;
  listening: Audiobook[];
  collections: AbCollectionCard[];
  shelves: AbAuthorShelf[];
  books: Audiobook[];
};

export function fmtTime(sec: number): string {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const s = Math.floor(sec % 60).toString().padStart(2, "0");
  const m = Math.floor((sec / 60) % 60);
  const h = Math.floor(sec / 3600);
  return h ? `${h}:${m.toString().padStart(2, "0")}:${s}` : `${m}:${s}`;
}

export function runtime(ms: number): string {
  if (!ms) return "";
  const m = Math.round(ms / 60000);
  const h = Math.floor(m / 60);
  return h ? `${h}h ${m % 60}m` : `${m}m`;
}

export type SaveFolder = { mt: string; lib: string; name: string; path: string; chosen: boolean; online: boolean };
