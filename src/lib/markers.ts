/* Skip Intro / Skip Credits: Marquee's own detection (server/markers.py).
   Everything Studio needs to show coverage, run the sweep and correct a season. */

export type MarkerBlock = { analysed: number; own: number; plex: number; both: number; ownOnly: number; plexOnly: number; none: number };
export type MarkerCoverage = {
  episodesTotal: number; filmsTotal: number;
  intro: MarkerBlock; credits: MarkerBlock; filmCredits: MarkerBlock;
  seasons: { found: number; none: number; failed: number };
  manual: number;
};
export type MarkerJob = { label: string; why: "watch" | "manual" | "sweep"; kind: "season" | "movie"; stage: string; i: number; n: number; t: number };
export type MarkerLast = { label: string; why: string; status: "done" | "none" | "failed"; intros: number; credits: number; took?: number; t: number };
export type MarkerSweep = {
  on: boolean; state: "off" | "running" | "waiting" | "finished" | "error"; note: string;
  seasons_total: number; seasons_seen: number; films_total: number; films_seen: number;
  done: number; found: number; none: number; failed: number; yielded: number;
};
export type MarkerStatus = {
  ok: boolean; coverage: MarkerCoverage; job: MarkerJob | null; last: MarkerLast | null;
  queued: number; queuedAhead: number; sweep: MarkerSweep; busy: boolean;
  prefer: "own" | "plex"; minConf: number; plex: boolean;
};
export type MarkerShow = { show_rk: string; show: string; seasons: number; episodes: number; intros: number; credits: number; failed: number };
export type MarkerSpan = { start: number; end: number; conf?: number };
export type MarkerPoint = { start: number; conf?: number };
export type MarkerManual = { start?: number; end?: number; hide?: boolean } | null;
export type MarkerServed = {
  intro?: { start: number; end: number; src: "own" | "plex" | "manual" };
  credits?: { start: number; end: number; src: "own" | "plex" | "manual" };
};
export type MarkerEpisode = {
  rk: string; episode: number; title: string; dur: number;
  own: { intro: MarkerSpan | null; credits: MarkerPoint | null };
  plex: { intro: MarkerSpan | null; credits: MarkerPoint | null };
  manual: { intro?: MarkerManual; credits?: MarkerManual };
  served: MarkerServed;
};
export type MarkerSeason = {
  key: string; season: number; status: "done" | "none" | "failed"; error: string;
  episodes: number; intros: number; credits: number; took: number; analysedAt: number; items: MarkerEpisode[];
};
export type MarkerResult = { ok: boolean; error?: string; changed?: number; queued?: number; on?: boolean; prefer?: string };

async function get<T>(path: string): Promise<T> {
  const r = await fetch(path, { headers: { Accept: "application/json" } });
  if (!r.ok) throw new Error(`${path} -> ${r.status}`);
  return r.json() as Promise<T>;
}

async function post(path: string, body: unknown): Promise<MarkerResult> {
  try {
    const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!r.ok) return { ok: false, error: r.status === 404 ? "The server has not been restarted since this was added." : `The server said ${r.status}.` };
    return (await r.json()) as MarkerResult;
  } catch {
    return { ok: false, error: "Marquee did not answer." };
  }
}

export const markersApi = {
  status: () => get<MarkerStatus>("/api/studio/markers/status"),
  shows: () => get<{ ok: boolean; shows: MarkerShow[] }>("/api/studio/markers/list"),
  show: (showRk: string) => get<{ ok: boolean; show: string; seasons: MarkerSeason[] }>(`/api/studio/markers/list?show=${encodeURIComponent(showRk)}`),
  /** rk may be an episode, a season, a whole show or a film. */
  analyse: (rk: string) => post("/api/studio/markers/analyse", { rk }),
  sweep: (on: boolean) => post("/api/studio/markers/sweep", { on }),
  prefer: (prefer: "own" | "plex") => post("/api/studio/markers/prefer", { prefer }),
  setEpisode: (rk: string, v: { intro?: { start: number; end: number }; credits?: { start: number } }) => post("/api/studio/markers/set", { rk, ...v }),
  nudgeSeason: (season: string, start: number, end: number) => post("/api/studio/markers/set", { season, nudge: { start, end } }),
  clear: (target: { rk: string } | { season: string }, what: "intro" | "credits" | "all", mode: "hide" | "auto") =>
    post("/api/studio/markers/clear", { ...target, what, mode }),
};
