/* A page's logo is on its way before the page opens.

   A touch (or a resting mouse, or keyboard focus) on a link to a title, a collection or a
   universe starts three things at once: the page's code, the page's answer, and its logo, at
   the exact address the page will ask for, so the page finds it already there. The logo's
   address comes from what the lists said (lib/seed.ts), so it does not wait for the answer.
   The backdrop of a title follows on the tap itself (not on a touch, which is as often the
   start of a swipe: a backdrop is a big picture to fetch for nothing).

   "The exact address" needs the size of the space the picture will be drawn in. Each detail
   page reports which picture is in each of its spaces (noteSlot); what that picture needed is
   what the next one will need. It is kept per device, so it is known from the first touch. */

import type { QueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { density } from "./img";
import { seedOf } from "./seed";
import { warmCollection, warmTitle } from "./prefetch";
import { needOf, preload } from "../components/Img";

export type Slot = "title-logo" | "title-art" | "set-logo";
type Kind = "title" | "collection" | "universe";

const shown: Partial<Record<Slot, string>> = {};
let kept: Partial<Record<Slot, [number, number]>> | null = null;      // slot -> [device pixels, screen width]

function keptSlots() {
  if (!kept) {
    try { kept = JSON.parse(localStorage.getItem("mgx_slots") || "{}") || {}; } catch { kept = {}; }
  }
  return kept!;
}

/** A detail page says which picture is showing in one of its spaces. */
export function noteSlot(slot: Slot, src?: string | null): void {
  if (src) shown[slot] = src;
}

/** Device pixels a picture needs in that space on this screen (undefined = not known yet). */
export function slotNeed(slot: Slot): number | undefined {
  if (typeof window === "undefined") return undefined;
  const vw = window.innerWidth, k = keptSlots();
  const live = needOf(shown[slot]);
  if (live && live > 0) {
    const had = k[slot];
    if (!had || had[0] !== live || had[1] !== vw) {
      k[slot] = [live, vw];
      try { localStorage.setItem("mgx_slots", JSON.stringify(k)); } catch { /* fine */ }
    }
    return live;
  }
  const had = k[slot];
  if (had && had[1] === vw && had[0] > 0) return had[0];
  // Never opened on this screen. On a phone the logo's space is a fixed share of the width.
  if (vw < 640 && slot !== "title-art") return vw * (slot === "title-logo" ? 0.9 : 0.88) * density();
  return undefined;
}

let client: QueryClient | null = null;
const asked = new Map<string, number>();
const tapped = new Set<string>();

type Pictures = { logo?: string | null; art?: string | null } | undefined;

function pictures(kind: Kind, p: Pictures, withArt: boolean) {
  if (!p) return;
  if (p.logo) preload(p.logo, slotNeed(kind === "title" ? "title-logo" : "set-logo"));
  if (withArt && kind === "title" && p.art) preload(p.art, slotNeed("title-art"));
}

export function warmDetail(kind: Kind, id: string, tap = false): void {
  const qc = client;
  if (!qc || !id) return;
  const k = kind + ":" + id;
  if (tap) { if (tapped.size > 400) tapped.clear(); tapped.add(k); }
  const key = kind === "title" ? ["item", id] : kind === "collection" ? ["collection", id] : ["universe", id, "release"];
  const seed = seedOf(id);
  pictures(kind, (qc.getQueryData(key) as Pictures) ?? (seed?.logo ? seed : undefined), tap);
  const now = Date.now();
  if (now - (asked.get(k) ?? 0) < 15_000) return;
  if (asked.size > 400) asked.clear();
  asked.set(k, now);
  (kind === "title" ? warmTitle() : kind === "collection" ? warmCollection() : import("../pages/Universe")).catch(() => {});
  const queryFn: () => Promise<unknown> = kind === "title" ? () => api.item(id) : kind === "collection" ? () => api.collection(id) : () => api.universe(id, "release");
  qc.prefetchQuery({ queryKey: key, queryFn, staleTime: 60_000 })
    .then(() => pictures(kind, qc.getQueryData(key) as Pictures, tapped.has(k)))
    .catch(() => {});
}

export function watchDetailLinks(qc: QueryClient): void {
  client = qc;
  let t = 0;
  const on = (e: Event, after: number, tap = false) => {
    if (!tap) window.clearTimeout(t);
    const a = (e.target as Element | null)?.closest?.("a[href]");
    const m = a && /^\/(title|collection|universe)\/([^/?#]+)/.exec(a.getAttribute("href") || "");
    if (!m) return;
    const go = () => warmDetail(m[1] as Kind, decodeURIComponent(m[2]), tap);
    if (after) t = window.setTimeout(go, after); else go();
  };
  document.addEventListener("pointerdown", (e) => on(e, 0), { passive: true, capture: true });
  document.addEventListener("pointerover", (e) => { if (e.pointerType === "mouse") on(e, 90); }, { passive: true, capture: true });
  document.addEventListener("focusin", (e) => on(e, 200), { passive: true, capture: true });
  document.addEventListener("click", (e) => on(e, 0, true), { passive: true, capture: true });
}
