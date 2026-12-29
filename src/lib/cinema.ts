// Cinema mode: a short pre-roll before a film — the lights dim, one or two trailers for things
// that are coming to the library, a "Feature presentation" card, then the film.
//
// This file holds the per-device setting and the GATE the player uses. The gate's one job is
// to keep the film from starting (not loading, not buffering, no sound) until the pre-roll is
// over: Watch.tsx does not start playback while `hold` is true, and <CinemaPreroll> calls
// `release()` exactly once when it is done. Everything the viewer sees lives in
// components/CinemaPreroll.tsx; the choosing of trailers is the server's (server/cinema.py).
import { useCallback, useEffect, useRef, useState } from "react";
import { useProfile } from "./profile";
import type { Item, PlayInfo } from "./api";

export type CinemaMode = "off" | "card" | "one" | "two";
export const CINEMA_MODES: { id: CinemaMode; label: string }[] = [
  { id: "off", label: "Off" },
  { id: "card", label: "Feature card only" },
  { id: "one", label: "One trailer" },
  { id: "two", label: "Two trailers" },
];
const KEY = "mgx.cinema";

export function getCinemaMode(): CinemaMode {
  try {
    const v = localStorage.getItem(KEY);
    return CINEMA_MODES.some((m) => m.id === v) ? (v as CinemaMode) : "off";
  } catch { return "off"; }
}
export function setCinemaMode(m: CinemaMode) {
  try { localStorage.setItem(KEY, m); } catch { /* private mode: the choice lasts for this page only */ }
}

export type PrerollItem = {
  tmdb: number; kind: "movie" | "show"; title: string; year?: number | null;
  label: "Coming soon" | "On its way" | "New in your library";
  date?: string; trailer: string; url: string; rk?: string;
};
export type Preroll = { items: PrerollItem[]; seen_key: string };

export type CinemaGate = {
  /** The film must not start while this is true. */
  hold: boolean;
  /** The pre-roll is on screen. */
  active: boolean;
  id?: string;
  item?: Item;
  mode: CinemaMode;
  /** null while the server is still being asked. */
  items: PrerollItem[] | null;
  seenKey: string;
  release: () => void;
};

// The player that was just left, and when. Arriving from another title's player moments later
// is next-up / autoplay (or a playlist stepping on), and that never gets a pre-roll.
let lastLeft: { id: string; at: number } | null = null;

const savedPos = (id: string) => { try { return Number(localStorage.getItem(`mgx.pos.${id}`) ?? 0) || 0; } catch { return 0; } };

async function fetchPreroll(rk: string, n: number): Promise<Preroll> {
  const ctl = new AbortController();
  const t = window.setTimeout(() => ctl.abort(), 2500);     // the server answers within ~1.5 s
  try {
    const r = await fetch(`/api/cinema/preroll?rk=${encodeURIComponent(rk)}&n=${n}`, { headers: { Accept: "application/json" }, signal: ctl.signal });
    if (!r.ok) return { items: [], seen_key: "" };
    const j = (await r.json()) as Preroll;
    return { items: (j.items || []).filter((x) => x && x.url).slice(0, n), seen_key: j.seen_key || "" };
  } catch { return { items: [], seen_key: "" }; }
  finally { window.clearTimeout(t); }
}

type St = { id?: string; phase: "pending" | "run" | "done"; items: PrerollItem[] | null; seenKey: string };

export function useCinemaGate(
  id: string | undefined, it: Item | undefined, info: PlayInfo | undefined,
  opts: { live?: boolean; party?: boolean },
): CinemaGate {
  const { profile } = useProfile();
  // Read once per title: flipping the setting mid-film must not start a pre-roll.
  const modeFor = useRef<{ id?: string; mode: CinemaMode; fromPlayer: boolean }>({ mode: "off", fromPlayer: false });
  if (modeFor.current.id !== id) {
    // either this same player just showed another title, or one was closed a moment ago
    const from = (!!modeFor.current.id && !!id) || (!!lastLeft && lastLeft.id !== id && Date.now() - lastLeft.at < 2500);
    modeFor.current = { id, mode: getCinemaMode(), fromPlayer: from };
  }
  useEffect(() => () => { if (id) lastLeft = { id, at: Date.now() }; }, [id]);

  const mode: CinemaMode = profile?.kid ? "off" : modeFor.current.mode;      // kids profiles: always off
  // Known at once, with no waiting: off, live TV, a watch-together room, next-up.
  const wanted = !!id && mode !== "off" && !opts.live && !opts.party && !modeFor.current.fromPlayer;

  const [st, setSt] = useState<St>({ id, phase: "pending", items: null, seenKey: "" });
  const cur: St = st.id === id ? st : { id, phase: "pending", items: null, seenKey: "" };

  // The player waits a moment for the resume point before it starts; so does this.
  const [late, setLate] = useState<string | null>(null);
  useEffect(() => {
    if (!wanted) return;
    const t = window.setTimeout(() => setLate(id ?? null), 700);
    return () => window.clearTimeout(t);
  }, [id, wanted]);

  useEffect(() => {
    if (!wanted || !id || cur.phase !== "pending" || !it) return;
    const done = () => setSt({ id, phase: "done", items: [], seenKey: "" });
    // films only: never an episode
    if (it.kind !== "movie" || it.show || info?.show || info?.season != null || info?.episode != null) return done();
    if (!info && late !== id) return;
    // not when picking a film back up: more than two minutes in means straight back to it
    const dur = info?.duration || 0;
    const local = savedPos(id);
    const server = info?.resume ?? 0;
    const at = Math.max(local > 15 && (!dur || local < dur - 30) ? local : 0, server > 15 && (!dur || server < dur - 30) ? server : 0);
    if (at > 120) return done();
    if (mode === "card") { setSt({ id, phase: "run", items: [], seenKey: "" }); return; }
    // The ident starts now; the trailers are asked for while it plays.
    setSt({ id, phase: "run", items: null, seenKey: "" });
    // (no cancelling here: this effect re-runs when the resume point arrives late, and the
    // answer must still land. A stale answer is dropped by the id check below.)
    fetchPreroll(id, mode === "one" ? 1 : 2).then((p) => {
      setSt((s) => (s.id !== id || s.phase !== "run" ? s
        : p.items.length ? { id, phase: "run", items: p.items, seenKey: p.seen_key }
        : { id, phase: "done", items: [], seenKey: "" }));          // nothing to show: straight to the film
    });
    // `cur.phase` is left out on purpose: this effect is what moves it on from "pending".
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, id, it, info, late, mode]);

  const release = useCallback(() => setSt({ id, phase: "done", items: [], seenKey: "" }), [id]);

  return {
    hold: wanted && cur.phase !== "done",
    active: wanted && cur.phase === "run",
    id, item: it, mode, items: cur.items, seenKey: cur.seenKey, release,
  };
}
