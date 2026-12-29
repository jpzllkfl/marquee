/* Theme music: open a film, series, collection or universe and its tune is there at once, from its
   best part; leave, press play or turn on a trailer's sound and it fades away.

   At once: touching (or pointing at) a card already asks for its tune and the first six seconds of
   it, about 100 KB. Those start the moment the page opens, and the rest joins on behind them.

   It plays through Web Audio, not an <audio> tag: that is the only way an iPhone lets a page fade
   sound, it respects the phone's silent switch, and it never takes over the lock screen. Pages
   that share a tune (a collection and the film it opens) hand it over without a break. */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";

export type ThemeKind = "movie" | "show" | "collection" | "universe" | "item";     // item: by its own id
type Tune = { url: string; key: string };
type Level = "off" | "soft" | "normal";

const GAIN: Record<Level, number> = { off: 0, soft: 0.38, normal: 0.8 };
const KEY = "mgx.themeMusic";
let level: Level = "soft";
// There is no "off" to choose any more (the music is simply part of the page; the volume
// buttons are the mute). A device that had chosen it gets the soft level back.
try { const v = localStorage.getItem(KEY); if (v === "soft" || v === "normal") level = v; } catch { /* private mode */ }
const subs = new Set<() => void>();
const sub = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const useThemeMusicChoice = () => [useSyncExternalStore(sub, () => level), (n: Level) => {
  level = n;
  try { localStorage.setItem(KEY, n); } catch { /* this visit only */ }
  subs.forEach((f) => f());
  settle();
}] as const;

// ---- the player ------------------------------------------------------------------------------
let ctx: AudioContext | null = null;
let now: { key: string; srcs: AudioBufferSourceNode[]; gain: GainNode } | null = null;
let wants: { tune: Tune; quiet: boolean }[] = [];      // the newest page is last
let leaving = 0;
let held = false;                                                  // the owner's "Change theme music" sheet is open
const done = new Set<string>();                                    // tunes that have played out on this visit to a page
const heads = new Map<string, Promise<Head>>();
const fulls = new Map<string, Promise<AudioBuffer>>();
const HEAD = 98304;                                              // bytes: six seconds of the tune
type Head = { raw: ArrayBuffer; buf: AudioBuffer; whole: boolean };

function wake() {
  if (!ctx) {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  if (ctx.state !== "running" && !document.hidden) ctx.resume().catch(() => { /* not touched yet */ });
  return ctx;
}
if (typeof window !== "undefined") {
  // Browsers only allow sound after a touch, a click or a key. The first one anywhere in the app
  // opens it, so the first title you tap already has its music.
  let opened = false;
  const go = () => {
    if (level === "off" || (opened && !wants.length)) return;
    const c = wake();
    if (c && !opened) { opened = true; window.setTimeout(doze, 15000); }
  };
  for (const e of ["pointerup", "touchend", "click", "keydown"]) window.addEventListener(e, go, { passive: true, capture: true });
  document.addEventListener("visibilitychange", () => {
    if (!ctx) return;
    if (document.hidden) ctx.suspend().catch(() => { /* already */ }); else if (now) wake();
  });
}
/** Nothing playing: let the phone's sound hardware rest. */
function doze() { if (ctx && !now && !wants.length && ctx.state === "running") ctx.suspend().catch(() => { /* already */ }); }

function keep<T>(m: Map<string, Promise<T>>, k: string, n: number, make: () => Promise<T>) {
  let b = m.get(k);
  if (!b) {
    b = make();
    b.catch(() => m.delete(k));
    m.set(k, b);
    if (m.size > n) m.delete(m.keys().next().value as string);
  }
  return b;
}
async function bytes(url: string, from: number, to?: number) {
  const r = await fetch(url, { credentials: "same-origin", headers: { Range: `bytes=${from}-${to ?? ""}` } });
  if (!r.ok) throw new Error("theme " + r.status);
  return { a: await r.arrayBuffer(), part: r.status === 206 };
}
/** The first seconds. (Decoding needs no permission to play, so this can be ready in advance.) */
const loadHead = (c: BaseAudioContext, t: Tune) => keep(heads, t.key, 12, async () => {
  const { a, part } = await bytes(t.url, 0, HEAD - 1);
  return { raw: a, buf: await c.decodeAudioData(a.slice(0)), whole: !part || a.byteLength < HEAD };
});
/** All of it: the same bytes with the rest behind them, so both line up exactly. */
const loadFull = (c: BaseAudioContext, t: Tune, h: Head) => keep(fulls, t.key, 2, async () => {    // about 26 MB each
  const { a } = await bytes(t.url, HEAD);
  const all = new Uint8Array(h.raw.byteLength + a.byteLength);
  all.set(new Uint8Array(h.raw)); all.set(new Uint8Array(a), h.raw.byteLength);
  return c.decodeAudioData(all.buffer);
});

/** Get a page's tune ready before the page is opened. */
export function warmTheme(qc: QueryClient, kind: ThemeKind, id: string) {
  if (level === "off" || !id) return;
  const known = qc.getQueryData<Tune | null>(["theme", kind, id]);
  (known !== undefined ? Promise.resolve(known) : ask(kind, id, true))
    .then((t) => { if (t && !known) qc.setQueryData(["theme", kind, id], t); return t; })
    .then((t) => { if (t) void loadHead(new OfflineAudioContext(2, 1, 44100), t).catch(() => { /* the page will ask again */ }); })
    .catch(() => { /* no music is fine */ });
}
/** Any link to a title, collection or universe, anywhere in the app: a touch or a resting mouse warms it. */
export function watchThemeLinks(qc: QueryClient) {
  let t = 0;
  const on = (e: Event, after: number) => {
    window.clearTimeout(t);
    const a = (e.target as Element | null)?.closest?.("a[href]");
    const m = a && /^\/(title|collection|universe)\/([^/?#]+)/.exec(a.getAttribute("href") || "");
    if (m) t = window.setTimeout(() => warmTheme(qc, m[1] === "title" ? "item" : (m[1] as ThemeKind), decodeURIComponent(m[2])), after);
  };
  document.addEventListener("pointerdown", (e) => on(e, 0), { passive: true, capture: true });
  document.addEventListener("pointerover", (e) => { if (e.pointerType === "mouse") on(e, 90); }, { passive: true, capture: true });
  document.addEventListener("focusin", (e) => on(e, 200), { passive: true, capture: true });
}

function ramp(g: GainNode, to: number, s: number) {
  const t = ctx!.currentTime;
  g.gain.cancelScheduledValues(t);
  g.gain.setValueAtTime(g.gain.value, t);
  g.gain.linearRampToValueAtTime(to, t + s);
}
function fadeOut(s: number) {
  if (!now) return;
  const n = now;
  now = null;
  ramp(n.gain, 0, s);
  window.setTimeout(() => { n.srcs.forEach((x) => { try { x.stop(); } catch { /* ended */ } }); n.gain.disconnect(); }, s * 1000 + 80);
  window.setTimeout(doze, 20000);
}

/** Make what is heard match what is wanted. */
function settle() {
  window.clearTimeout(leaving);
  const w = wants[wants.length - 1];
  if (level === "off" || !w) { fadeOut(0.7); return; }
  if (now && now.key !== w.tune.key) fadeOut(0.35);
  if (now) { ramp(now.gain, w.quiet || held ? 0 : GAIN[level], w.quiet || held ? 0.5 : 1); return; }
  if (w.quiet || held || done.has(w.tune.key)) return;
  const c = wake();
  if (!c) return;
  const t = w.tune;
  loadHead(c, t).then((h) => {
    const top = wants[wants.length - 1];
    if (now || held || level === "off" || !top || top.quiet || top.tune.key !== t.key || done.has(t.key)) return;
    const gain = c.createGain();
    gain.gain.value = 0;
    gain.connect(c.destination);
    const me = { key: t.key, srcs: [] as AudioBufferSourceNode[], gain };
    const over = () => { if (now === me) { now = null; done.add(me.key); window.setTimeout(doze, 20000); } };   // once through, then quiet
    const add = (buf: AudioBuffer, at: number, from: number, last: boolean) => {
      const src = c.createBufferSource(), g = c.createGain();
      src.buffer = buf;
      src.connect(g).connect(gain);
      src.start(at, from);
      if (last) src.onended = over;
      me.srcs.push(src);
      return g;
    };
    now = me;
    const t0 = c.currentTime + 0.01;
    const first = add(h.buf, t0, 0, h.whole);
    ramp(gain, GAIN[level], 0.12);                              // it comes in on its beat: no slow climb
    if (h.whole) return;
    const seam = h.buf.duration - 0.25;                         // the last moments of a part file are not sound
    first.gain.setValueAtTime(1, t0 + seam);
    first.gain.linearRampToValueAtTime(0, t0 + seam + 0.03);
    loadFull(c, t, h).then((buf) => {
      if (now !== me) return;
      const on = c.currentTime + 0.05 < t0 + seam;              // in time: the join is not heard
      const at = on ? t0 + seam : c.currentTime + 0.02;
      const g = add(buf, at, seam, true);
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(1, at + (on ? 0.03 : 0.4));
    }).catch(over);
  }).catch(() => { /* no music is fine */ });
}

const KEEP = 6 * 3600_000;
const FRESH = 10 * 60_000;      // a page opened later than this asks again (it still starts at once with what it knew): an owner may have changed the tune
async function ask(kind: ThemeKind, id: string, warm = false): Promise<Tune | null> {
  for (let i = 0; i < (warm ? 1 : 3); i++) {
    const r = await fetch(`/api/theme?type=${kind}&id=${encodeURIComponent(id)}&${warm ? "warm=1" : "wait=15"}`, { credentials: "same-origin" });
    if (!r.ok) return null;
    const j = await r.json();
    if (j.state === "ready" && j.url) return { url: j.url, key: `${j.key}.${j.v || ""}` };
    if (j.state !== "working") return null;
  }
  return null;
}

/** Play this page's tune while it is on screen. `quiet` = something else has the sound right now.
    Answers whether there is a tune here (so the page can show the button for it). */
export function useThemeMusic(kind: ThemeKind, id: string | number | null | undefined, quiet = false): boolean {
  const mine = useRef<{ tune: Tune; quiet: boolean } | null>(null);
  const [had, setHad] = useState("");
  const lvl = useSyncExternalStore(sub, () => level);
  const ident = id == null ? "" : String(id);
  const { data: tune } = useQuery({
    queryKey: ["theme", kind, ident], queryFn: () => ask(kind, ident), enabled: !!ident && lvl !== "off",
    staleTime: FRESH, gcTime: KEEP, retry: false,
  });
  const quietNow = useRef(quiet);
  quietNow.current = quiet;
  useEffect(() => {
    if (!tune) return;
    const me = { tune, quiet: quietNow.current };
    if (!wants.some((w) => w.tune.key === tune.key) && now?.key !== tune.key) done.delete(tune.key);
    wants = [...wants, me];
    mine.current = me;
    setHad(ident);
    settle();
    return () => {
      wants = wants.filter((w) => w !== me);
      window.clearTimeout(leaving);
      leaving = window.setTimeout(settle, 350);             // the next page may want the same tune
    };
  }, [tune, ident]);
  useEffect(() => {
    const me = mine.current;
    if (me && me.quiet !== quiet) { me.quiet = quiet; settle(); }
  }, [quiet]);
  return !!ident && had === ident;
}

/** The owner's sheet for changing a tune plays its own preview: the page underneath waits, and
    comes back (with the new tune, if it was changed) when the sheet closes. */
export function holdThemeMusic(on: boolean) { held = on; settle(); }

/** The player calls this: silence at once, whatever page is underneath. */
export function hushThemeMusic() { wants = []; window.clearTimeout(leaving); fadeOut(0.25); }
