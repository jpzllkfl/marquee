/* Trailers, played by Marquee's own player from Marquee's own server. No YouTube page, logo,
   pop-up or end screen ever reaches the screen.

   The server fetches a title's trailer once (about 3 seconds the first time, nothing after) and
   says where the picture sits inside the frame and where the film part begins, so the player
   can leave out black bars and rating cards. This file holds the asking, the two viewer choices
   (play by themselves? sound?) and the rule that only ONE trailer is ever playing. */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import type { Item } from "./api";

export type Trailer = {
  url: string; key: string; w: number; h: number; dur: number; start: number;
  /** Where the picture is, as shares of the frame: [left, top, width, height]. */
  crop: [number, number, number, number] | null;
};
type Answer = Partial<Trailer> & { state: "ready" | "working" | "failed" | "none" | "unavailable" | "idle" };

const STALE = 6 * 3600_000;                 // the link itself works for 12 hours

async function ask(tmdb: string, type: string): Promise<Trailer | null> {
  for (let i = 0; i < 3; i++) {
    const r = await fetch(`/api/trailer/play?tmdb=${tmdb}&type=${type}&wait=12`, { credentials: "same-origin" });
    if (!r.ok) throw new Error("trailer " + r.status);
    const j = (await r.json()) as Answer;
    if (j.state === "ready" && j.url) return j as Trailer;
    if (j.state !== "working") return null;
  }
  return null;
}

type Has = Pick<Item, "tmdb" | "kind"> & { isCollection?: boolean; isUniverse?: boolean };
const idOf = (it?: Has | null) => {
  const t = String(it?.tmdb ?? "");
  return it && !it.isCollection && !it.isUniverse && /^\d+$/.test(t) ? t : "";
};
const q = (it?: Has | null) => {
  const id = idOf(it), type = it?.kind === "show" ? "tv" : "movie";
  return { queryKey: ["trailer", type, id], queryFn: () => ask(id, type), staleTime: STALE, gcTime: STALE, retry: false as const };
};

/** `null` = there is none; `undefined` = still being fetched (or not asked for yet). */
export function useTrailer(it: Has | null | undefined, on = true): Trailer | null | undefined {
  const has = !!idOf(it);
  const { data, isError } = useQuery({ ...q(it), enabled: on && has });
  return !has || isError ? null : data;
}
export function warmTrailer(qc: QueryClient, it?: Has | null) {
  if (idOf(it)) qc.prefetchQuery(q(it));
}

// ---- the viewer's two choices ---------------------------------------------------------------
function store<T extends string>(key: string, first: T) {
  let v: T = first;
  try { v = (localStorage.getItem(key) as T) || first; } catch { /* private mode */ }
  const subs = new Set<() => void>();
  return {
    get: () => v,
    set: (n: T) => { v = n; try { localStorage.setItem(key, n); } catch { /* this visit only */ } subs.forEach((f) => f()); },
    sub: (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; },
  };
}
const auto = store<"on" | "off">("mgx.trailers", "on");
const sound = store<"on" | "off">("mgx.trailerSound", "off");

const calm = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const saver = () => !!(navigator as unknown as { connection?: { saveData?: boolean } }).connection?.saveData;

export const useAutoTrailers = () => useSyncExternalStore(auto.sub, auto.get) === "on" && !calm() && !saver();
export const useAutoTrailersChoice = () => [useSyncExternalStore(auto.sub, auto.get) === "on", (on: boolean) => auto.set(on ? "on" : "off")] as const;
export const useTrailerSound = () => [useSyncExternalStore(sound.sub, sound.get) === "on", (on: boolean) => sound.set(on ? "on" : "off")] as const;

// ---- one at a time ---------------------------------------------------------------------------
// The billboard plays; a hover card opens over it and the billboard waits; the card closes and
// the billboard goes on from where it was. The newest one that wants the screen has it.
let stack: symbol[] = [];
const watchers = new Set<() => void>();
const tell = () => watchers.forEach((f) => f());

/** True while this caller is the one allowed to play. */
export function useTheScreen(want: boolean): boolean {
  const me = useRef(Symbol("trailer"));
  const [mine, setMine] = useState(false);
  useEffect(() => {
    const id = me.current;
    const look = () => setMine(stack[stack.length - 1] === id);
    watchers.add(look);
    if (want) { stack = [...stack.filter((x) => x !== id), id]; tell(); }
    return () => { watchers.delete(look); stack = stack.filter((x) => x !== id); tell(); setMine(false); };
  }, [want]);
  return want && mine;
}
