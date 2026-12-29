/* Storage autopilot — the calls and shapes for Studio's "what could I clear?" page.
   Server side: server/autopilot.py. Every call here is owner-only on the server.
   Nothing here can delete: "hold" renames into a holding folder on the same drive and
   "restore" renames it back. Only `emptyHolding` removes anything, and it needs the typed phrase. */

export type ApCatId = "duplicates" | "watched" | "never" | "oversized" | "junk";
export type ApConfidence = "high" | "medium" | "low" | "info" | "check";
export type ApCategory = {
  id: ApCatId; label: string; rule: string; confidence: ApConfidence; action: boolean; count: number; bytes: number;
  checkCount?: number; checkBytes?: number; kinds?: Record<string, number>;
  waiting?: { count: number; bytes: number; first: number } | null;
};
export type ApDrive = { drive: string; label: string; total: number; used: number; free: number; offline: boolean; reclaim: number; holding: number };
export type ApScanState = { running: boolean; phase: string; done: number; total: number; startedAt: number; finishedAt: number; error: string };
export type ApStatus = {
  ok: boolean; scan: ApScanState; scanned: boolean; at: number; took?: number; stale?: boolean; totalBytes: number;
  categories: ApCategory[]; drives: ApDrive[]; holding: { count: number; bytes: number }; pinned?: number;
  notes?: string[]; unread?: string[]; plex?: boolean; holdDir: string; emptyPhrase: string;
  record?: { since: number; days: number; plays: number; household: string[] };
  stats?: Record<string, unknown>;
};
export type ApFile = { fid: string; hid: string; path: string; size: number; drive: string; role: "keep" | "move" | "check" | "info"; label: string; ek?: string; isDir?: boolean };
export type ApItem = {
  id: string; cat: ApCatId; pin: string; title: string; year: number | null; kind: string; rk: string | null; poster: string | null;
  sub: string; bytes: number; files: ApFile[]; verdict: string; evidence: string[]; confidence: ApConfidence; kids: boolean;
  section?: string; maybe?: number; fileCount?: number;
};
export type ApPage = { ok: boolean; error?: string; cat: ApCatId; label: string; rule: string; confidence: ApConfidence; action: boolean; page: number; pages: number; total: number; bytes: number; items: ApItem[]; at: number; scanned: boolean };
export type ApSkip = { id?: string; path?: string; why: string };
export type ApHoldResult = {
  ok: boolean; error?: string; preview?: boolean; files: number; bytes: number; skipped: ApSkip[];
  arr: { name: string; kind: "movie" | "episode" | "series"; count: number; titles: string[] }[]; arrErrors: string[];
  holdDir: string; date: string; moved?: number; movedBytes?: number;
};
export type ApHeld = { id: string; title: string; year: number | null; poster: string | null; cat: string; catLabel: string; src: string; dst: string; size: number; at: number; date: string; drive: string; isDir: boolean; arr: string[] };
export type ApHolding = { ok: boolean; items: ApHeld[]; count: number; bytes: number; pins: { key: string; title: string; at: number }[]; holdDir: string; emptyPhrase: string };

const BASE = "/api/studio/autopilot/";
async function get<T>(path: string): Promise<T> {
  const r = await fetch(BASE + path, { headers: { Accept: "application/json" } });
  if (!r.ok) throw new Error(`${path} -> ${r.status}`);
  return r.json() as Promise<T>;
}
async function post<T>(path: string, body: unknown): Promise<T> {
  const r = await fetch(BASE + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return r.json() as Promise<T>;
}

export const autopilot = {
  status: () => get<ApStatus>("scan"),
  startScan: () => post<{ ok: boolean }>("scan", {}),
  stopScan: () => post<{ ok: boolean }>("scan", { stop: true }),
  suggestions: (cat: ApCatId, page = 1, drive = "") => get<ApPage>("suggestions?" + new URLSearchParams({ cat, page: String(page), drive }).toString()),
  pin: (key: string, title: string, on = true) => post<{ ok: boolean; error?: string }>("pin", { key, title, on }),
  /** Ask the server exactly what would move. Changes nothing. */
  previewHold: (ids: string[]) => post<ApHoldResult>("hold", { ids, preview: true }),
  /** Move to holding. `expect` must repeat what the preview said, or the server refuses. */
  hold: (ids: string[], expect: { files: number; bytes: number }) => post<ApHoldResult>("hold", { ids, expect }),
  holding: () => get<ApHolding>("holding"),
  restore: (ids: string[]) => post<{ ok: boolean; error?: string; restored?: number; skipped?: ApSkip[]; notes?: string[] }>("restore", { ids }),
  /** PERMANENT. Only called from the typed-confirmation dialog. */
  emptyHolding: (ids: string[], confirm: string) => post<{ ok: boolean; error?: string; removed?: number; freedBytes?: number; skipped?: ApSkip[] }>("holding/empty", { ids, confirm }),
};

export function bytes(n: number | undefined | null): string {
  const v = n || 0;
  if (v >= 1e12) return `${(v / 1e12).toFixed(2)} TB`;
  if (v >= 1e9) return `${(v / 1e9).toFixed(v >= 1e11 ? 0 : 1)} GB`;
  if (v >= 1e6) return `${Math.round(v / 1e6)} MB`;
  if (v > 0) return `${Math.max(1, Math.round(v / 1e3))} KB`;
  return "0 GB";
}
