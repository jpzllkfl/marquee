/* Which wide card the viewer has settled on.

   A touch screen has no mouse to rest on a card, so resting is: the page has stopped moving and
   this is the card in front of you. After ARM ms it is told to get its trailer ready, and after
   LINGER ms to play it, inside the card. Any scroll starts the wait again and stops what was
   playing. One card at a time. (With a mouse, resting on a card opens the hover card instead.) */
import { useEffect, useState } from "react";
import type { RefObject } from "react";

export type Linger = 0 | 1 | 2;             // not this one · get ready · play
const ARM = 1500;
const LINGER = 5000;

const cards = new Map<HTMLElement, (s: Linger) => void>();
let cur: HTMLElement | null = null;
let t1 = 0, t2 = 0, wired = false;

const touchy = () => typeof window !== "undefined" && !window.matchMedia("(hover: hover) and (pointer: fine)").matches;

/** The card in front of the viewer: wholly on screen, in the row nearest the middle, leftmost. */
function pick(): HTMLElement | null {
  const vh = window.innerHeight, vw = document.documentElement.clientWidth;
  let best: HTMLElement | null = null, bd = Infinity;
  for (const el of cards.keys()) {
    const r = el.getBoundingClientRect();
    if (r.width < 40 || r.top < 50 || r.bottom > vh - 80 || r.left < -6 || r.right > vw + 6) continue;
    const d = Math.abs((r.top + r.bottom) / 2 - vh * 0.45) + r.left * 0.2;
    if (d < bd) { bd = d; best = el; }
  }
  return best;
}

function settle() {
  window.clearTimeout(t1); window.clearTimeout(t2);
  if (cur) { cards.get(cur)?.(0); cur = null; }
  if (!cards.size || document.hidden) return;
  t1 = window.setTimeout(() => {
    if (document.querySelector("[data-modal]")) return;
    const el = pick();
    if (!el) return;
    cur = el;
    cards.get(el)?.(1);
    t2 = window.setTimeout(() => { if (cur === el) cards.get(el)?.(2); }, LINGER - ARM);
  }, ARM);
}

export function useLinger(ref: RefObject<HTMLElement | null>, on = true): Linger {
  const [s, setS] = useState<Linger>(0);
  useEffect(() => {
    const el = ref.current;
    if (!on || !el || !touchy()) return;
    if (!wired) {
      wired = true;
      document.addEventListener("scroll", settle, { passive: true, capture: true });     // the page and every row
      window.addEventListener("resize", settle, { passive: true });
      document.addEventListener("visibilitychange", settle);
    }
    cards.set(el, setS);
    settle();
    return () => { cards.delete(el); setS(0); settle(); };
  }, [ref, on]);
  return s;
}
