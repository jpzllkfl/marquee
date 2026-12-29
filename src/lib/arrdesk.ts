/* Studio → Library manager. The calls and shapes behind src/pages/StudioArr.tsx
   (server/arrdesk.py). Kept out of api.ts so the two can change independently. */

export type ArrInst = "radarr" | "radarr4k" | "sonarr" | "sonarr4k";
export type ArrKind = "movie" | "tv";
export type ArrDown = { id: string; name: string; error: string };

// ── health ──
export type ArrMessage = { level: "error" | "warning"; text: string; detail: string; source: string };
export type ArrIndexer = { id: number; name: string; protocol: string; state: "ok" | "off" | "failing"; since: string | null; last: string | null; until: string | null; drift: boolean; note: string };
export type ArrRoot = { path: string; free: number | null; total: number | null; accessible: boolean; low: boolean };
export type ArrHealthInst = {
  id: ArrInst; name: string; kind: ArrKind; up: boolean; error: string | null; version: string | null;
  update: { version: string; date: string | null } | null; messages: ArrMessage[]; indexers: ArrIndexer[]; roots: ArrRoot[];
  alarm: string | null; indexerCounts: { total: number; on: number; off: number; failing: number; drift: number };
};
export type ProwlarrSite = { name: string; protocol: string; on: boolean; state: "ok" | "off" | "failing"; since: string | null; last: string | null; until: string | null };
export type ArrHealth = {
  ok: boolean; instances: ArrHealthInst[]; built: number;
  prowlarr: { up: boolean; error: string | null; version: string | null; indexers: ProwlarrSite[]; messages: ArrMessage[] } | null;
  counts: { problems: number; alarms: number; down: number; indexersOff: number; indexersFailing: number; lowDrives: number; updates: number };
};
export type ArrTestResult = { ok: boolean; error?: string; passed?: number; failed?: number; instances?: { id: ArrInst; name: string; error: string | null; passed: number; failed: number; results: { id: number; name: string; ok: boolean; error: string }[] }[] };

// ── history ──
export type ArrEvent = "grabbed" | "imported" | "failed" | "deleted" | "upgraded" | "renamed" | "ignored" | "other";
export type ArrHistoryRow = { key: string; inst: ArrInst; instName: string; kind: ArrKind; event: ArrEvent; title: string; year: number | null; poster: string | null; sub: string; release: string; quality: string | null; date: string | null; why: string; indexer: string | null; client: string | null; size: number | null };
export type ArrHistory = { ok: boolean; error?: string; items: ArrHistoryRow[]; page: number; size: number; more: boolean; deeper: boolean; total: number | null; down: ArrDown[] };

// ── stuck imports ──
export type ArrStuck = {
  key: string; inst: ArrInst; instName: string; kind: ArrKind; ref: string; title: string | null; year: number | null; poster: string | null; titleId: number | null;
  release: string; episodes: string[]; records: number; state: string; level: "error" | "warning"; reasons: string[]; raw: string[];
  folder: string; folderSeen: boolean; folderGone: boolean; videos: number; client: string | null; protocol: string | null; indexer: string | null;
  size: number | null; added: string | null; fake: boolean; fakeFiles: string[]; canTryImport: boolean;
};
export type ArrStuckList = { ok: boolean; error?: string; items: ArrStuck[]; total: number; fakes: number; down: ArrDown[] };
export type ArrStuckFile = { name: string; size: number; quality: string | null; matched: boolean; to: string; fake: boolean; video: boolean; notes: string[]; ok: boolean };
export type ArrStuckFiles = { ok: boolean; error?: string; fake?: boolean; files?: ArrStuckFile[]; importable?: number; total?: number; fakes?: number; unmatched?: number; known?: boolean };

// ── blocklist ──
export type ArrBlockRow = { key: string; id: number; inst: ArrInst; instName: string; kind: ArrKind; title: string; year: number | null; release: string; date: string | null; quality: string | null; protocol: string | null; indexer: string | null; why: string };
export type ArrBlocklist = { ok: boolean; error?: string; inst?: ArrInst; instName?: string; items?: ArrBlockRow[]; page?: number; pages?: number; total?: number; counts: { id: ArrInst; name: string; kind: ArrKind; total: number; error: string | null }[] };

// ── titles ──
export type ArrProfile = { id: number; name: string };
export type ArrSeason = { n: number; monitored: boolean; size: number; episodes: number };
export type ArrTitle = { key: string; inst: ArrInst; instName: string; kind: ArrKind; id: number; title: string; year: number | null; poster: string | null; profileId: number; profileName: string; monitored: boolean; root: string; size: number; hasFile: boolean; status: string; added: string | null; seasons: ArrSeason[] };
export type ArrTitles = { ok: boolean; error?: string; items: ArrTitle[]; page: number; pages: number; total: number; size: number; profiles: Partial<Record<ArrInst, ArrProfile[]>>; totals: { films: number; series: number; size: number; monitored: number }; down: ArrDown[] };

export type ArrSummary = { ok: boolean; problems: number | null; alarms: number; stuck: number | null; fakes: number };
/** What every write answers with. */
export type ArrResult = { ok: boolean; error?: string; fake?: boolean; notOut?: boolean; imported?: number; skipped?: number; removed?: number; searching?: number; note?: string; profileName?: string; monitored?: boolean; started?: number };

const BASE = "/api/studio/arr/";

async function get<T>(path: string, params: Record<string, string | number | boolean | undefined> = {}): Promise<T> {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "" && v !== false) qs.set(k, v === true ? "1" : String(v));
  const s = qs.toString();
  const r = await fetch(BASE + path + (s ? "?" + s : ""), { headers: { Accept: "application/json" } });
  if (!r.ok) throw new Error(`${path} -> ${r.status}`);
  return r.json() as Promise<T>;
}

async function post<T = ArrResult>(path: string, body: Record<string, unknown>): Promise<T> {
  const r = await fetch(BASE + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`${path} -> ${r.status}`);
  return r.json() as Promise<T>;
}

export const arrApi = {
  summary: () => get<ArrSummary>("summary"),
  health: (fresh = false) => get<ArrHealth>("health", { fresh }),
  testIndexers: (inst: ArrInst | "all" = "all") => post<ArrTestResult>("indexers/test", { inst }),
  history: (p: { kind?: string; event?: string; inst?: string; page?: number; fresh?: boolean }) => get<ArrHistory>("history", p),
  stuck: (fresh = false) => get<ArrStuckList>("stuck", { fresh }),
  stuckFiles: (inst: ArrInst, ref: string) => get<ArrStuckFiles>("stuck/files", { inst, ref }),
  stuckImport: (inst: ArrInst, ref: string) => post("stuck/import", { inst, ref }),
  stuckRemove: (inst: ArrInst, ref: string) => post("stuck/remove", { inst, ref, search: true }),
  blocklist: (p: { inst?: string; page?: number; fresh?: boolean }) => get<ArrBlocklist>("blocklist", p),
  blocklistRemove: (inst: ArrInst, id: number) => post("blocklist/remove", { inst, id }),
  titles: (p: { q?: string; kind?: string; inst?: string; show?: string; sort?: string; page?: number; fresh?: boolean }) => get<ArrTitles>("titles", p),
  titleProfile: (inst: ArrInst, id: number, profileId: number) => post("title/profile", { inst, id, profileId }),
  titleMonitor: (inst: ArrInst, id: number, monitored: boolean) => post("title/monitor", { inst, id, monitored }),
  titleSeason: (inst: ArrInst, id: number, season: number, monitored: boolean) => post("title/season", { inst, id, season, monitored }),
  titleSearch: (inst: ArrInst, id: number, season?: number) => post("title/search", season === undefined ? { inst, id } : { inst, id, season }),
};
