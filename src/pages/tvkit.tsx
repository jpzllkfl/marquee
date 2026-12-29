import { memo, useEffect, useState } from "react";
import type { Row as RowT, Item } from "../lib/api";
import { runtime } from "../lib/api";
import Img from "../components/Img";

/* ───────────────────────────────────────────────────────────────────────────
   MEGAPLEX · TV — shared 10-foot kit.
   One nav bar, one ambient-colour hook, and ONE style-aware rail renderer so the
   TV home and every library home carry the exact same rows the phone/iPad do:
   cinematic Continue Watching, numbered Top-10, big seasonal posters, landscape
   Collections, and the standard poster rail.
   ─────────────────────────────────────────────────────────────────────────── */

export const GRAIN =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='140' height='140'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='0.5'/%3E%3C/svg%3E\")";

// The top bar, matching the phone/desktop app: the 8 libraries live behind a
// "Libraries" menu (→ /tv/libraries), with Home / Live / Universes alongside and
// Search pushed to the right edge.
export type NavItem = { label: string; dest: string; icon?: "grid" | "search"; right?: boolean };
export const NAV: NavItem[] = [
  { label: "Libraries", dest: "/tv/libraries", icon: "grid" },
  { label: "Home", dest: "/tv" },
  { label: "Live", dest: "/tv/live" },
  { label: "Universes", dest: "/tv/universes" },
  { label: "Search", dest: "/tv/search", icon: "search", right: true },
];
export const NAV_DEST = NAV.map((n) => n.dest);
// Any library home highlights the Libraries chip (index 0); the TV Home highlights Home (1).
export const navIndexForKind = (kind?: string) => (kind ? 0 : 1);

// The 8 content libraries, in the app's drawer order — used by the Libraries picker.
export const TV_LIBS: { kind: string; label: string }[] = [
  { kind: "movies", label: "Movies" },
  { kind: "shows", label: "TV Shows" },
  { kind: "comedy", label: "Comedy" },
  { kind: "documentaries", label: "Documentaries" },
  { kind: "anime", label: "Anime" },
  { kind: "kids", label: "Kids" },
  { kind: "kidstv", label: "Kids TV" },
  { kind: "sports", label: "Sports" },
];

function NavIcon({ kind }: { kind: "grid" | "search" }) {
  if (kind === "grid") return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden><rect x="3" y="3" width="7.5" height="7.5" rx="1.6" /><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.6" /><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.6" /><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.6" /></svg>
  );
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.2-3.2" strokeLinecap="round" /></svg>
  );
}

// Centre an element inside its nearest horizontal `.rail` scroller WITHOUT ever
// scrolling the window (plain scrollIntoView bubbles up to the document and shifts
// the whole page when a far-right chip/card is centred).
export function centerX(el: HTMLElement | null) {
  if (!el) return;
  const sc = el.closest<HTMLElement>(".rail");
  if (!sc) return;
  const scR = sc.getBoundingClientRect();
  const elR = el.getBoundingClientRect();
  const delta = (elR.left - scR.left) - (sc.clientWidth - elR.width) / 2;
  // Instant, not smooth: the TV's GPU can't animate a scroll + a focus change per keypress
  // without stuttering, and a smooth scroll in flight makes the next press feel laggy.
  sc.scrollLeft = sc.scrollLeft + delta;
}

// The shared top bar, matching the app: Libraries · Home · Live · Universes on the
// left, Search pushed to the right edge. Focus = white pill; the active section is lit.
export function TvNav({ focused, col, activeIdx }: { focused: boolean; col: number; activeIdx: number }) {
  const chip = (n: NavItem, i: number) => {
    const on = focused && col === i;
    const cur = i === activeIdx;
    return (
      <span key={n.label} className="flex shrink-0 items-center gap-2 rounded-full px-5 py-2.5 text-[16px] font-bold transition-all duration-300"
        style={on ? { background: "#fff", color: "#000", transform: "scale(1.06)", boxShadow: "0 10px 34px rgba(255,255,255,0.28)" } : { color: cur ? "rgba(255,255,255,0.95)" : "rgba(255,255,255,0.46)" }}>
        {n.icon ? <NavIcon kind={n.icon} /> : null}
        {n.label}
        {n.icon === "grid" ? <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" aria-hidden><path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" /></svg> : null}
      </span>
    );
  };
  return (
    <div className="flex flex-1 items-center gap-2.5">
      {NAV.map((n, i) => (n.right ? null : chip(n, i)))}
      <div className="min-w-[24px] flex-1" />
      {NAV.map((n, i) => (n.right ? chip(n, i) : null))}
    </div>
  );
}

// Pull the dominant, vivid colour out of a title's art so the UI can dress itself in it.
export function useDominantColor(src?: string): [number, number, number] {
  const [rgb, setRgb] = useState<[number, number, number]>([110, 86, 190]);
  useEffect(() => {
    if (!src) return;
    let alive = true;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const c = document.createElement("canvas");
        const w = (c.width = 32), h = (c.height = 32);
        const ctx = c.getContext("2d");
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, w, h);
        const d = ctx.getImageData(0, 0, w, h).data;
        let r = 0, g = 0, b = 0, n = 0;
        for (let i = 0; i < d.length; i += 4) {
          const rr = d[i], gg = d[i + 1], bb = d[i + 2];
          const max = Math.max(rr, gg, bb), min = Math.min(rr, gg, bb);
          const sat = max === 0 ? 0 : (max - min) / max;
          const wgt = sat * sat * (max / 255);
          r += rr * wgt; g += gg * wgt; b += bb * wgt; n += wgt;
        }
        if (alive && n > 0) {
          let out: [number, number, number] = [r / n, g / n, b / n];
          const mx = Math.max(...out);
          if (mx < 120) out = out.map((v) => Math.min(255, v * (120 / (mx || 1)))) as [number, number, number];
          setRgb([Math.round(out[0]), Math.round(out[1]), Math.round(out[2])]);
        }
      } catch { /* tainted canvas — keep the last colour */ }
    };
    img.src = src;
    return () => { alive = false; };
  }, [src]);
  return rgb;
}

// Where a card goes when you press Enter on it.
// Only Continue Watching plays straight away; other wide-card rows (New in Your Library,
// New Episodes) open the title's page.
export function cardDest(it: Item, style?: string, rowId?: string): string {
  if (it.isUniverse) return `/tv/universe/${it.id}`;
  if (it.isCollection) return `/tv/collection/${it.id}`;
  if (rowId === "continue") return `/watch/${it.id}`;
  if (style === "cine") return `/tv/title/${it.showRk || it.id}`;
  return `/tv/title/${it.id}`;
}

// A title's logo (fanart/TMDB via /img), falling back to its name so a card is never bare.
function TvLogo({ rk, title, className, style }: { rk: string; title: string; className: string; style?: React.CSSProperties }) {
  const [ok, setOk] = useState(true);
  useEffect(() => { setOk(true); }, [rk]);
  if (ok && !rk.startsWith("fs-v-")) return <Img src={`/img?rk=${rk}&t=logo`} alt={title} loading="lazy" decoding="async" onError={() => setOk(false)} className={className} style={style} />;   // a home video has no logo to ask for
  return <div className="truncate font-display font-extrabold leading-tight" style={{ ...style, fontSize: 20 }}>{title}</div>;
}

// Apple-TV focus language. No hard border: the focused card lifts with a whisper of
// parallax, casts a soft shadow tinted by the title's own palette, brightens a touch,
// and its neighbours dim back — so the pick reads instantly without a white box.
function tvCardStyle(on: boolean, dim: boolean, accentSoft: string, scale = 1.12, lift = 16): React.CSSProperties {
  // NO resting shadow: a drop-shadow on every one of ~400 cards is re-rasterised by the
  // weak TV GPU on every focus move. Only the focused card gets a shadow + glow; neighbours
  // dim via opacity (cheap) rather than a brightness filter (a full-layer GPU pass each).
  return {
    transform: on ? `scale(${scale}) translateY(-${lift}px)` : "scale(1)",
    transition: "transform 0.26s cubic-bezier(0.22,0.9,0.24,1), box-shadow 0.26s ease, opacity 0.26s ease",
    boxShadow: on ? `0 34px 74px ${accentSoft}, 0 18px 42px rgba(0,0,0,0.6)` : "none",
    opacity: on ? 1 : dim ? 0.6 : 1,
    zIndex: on ? 10 : 1,
  };
}

// ── the five card shapes ───────────────────────────────────────────────────
function PosterCard({ it, on, dim, big, accent, accentSoft, setRef }: { it: Item; on: boolean; dim: boolean; big?: boolean; accent: string; accentSoft: string; setRef: (el: HTMLButtonElement | null) => void }) {
  const W = big ? 212 : 168, H = big ? 318 : 252;
  return (
    <div className="flex shrink-0 flex-col gap-2.5" style={{ width: W }}>
      <button ref={setRef} tabIndex={-1} className="relative overflow-hidden rounded-[18px]" style={{ width: W, height: H, ...tvCardStyle(on, dim, accentSoft) }}>
        {it.poster ? <Img src={it.poster} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" /> : it.art ? <Img src={it.art} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" /> : <div className="grid h-full w-full place-items-center px-3 text-center text-[13px] font-semibold" style={{ background: "#14141c", color: "rgba(255,255,255,0.5)" }}>{it.title}</div>}
        {it.progress ? <div className="absolute inset-x-0 bottom-0 h-1.5 bg-black/40"><div className="h-full" style={{ width: `${it.progress}%`, background: accent }} /></div> : null}
      </button>
      <div className="h-[18px] truncate px-1 text-[13px] font-semibold transition-opacity duration-300" style={{ color: "#fff", opacity: on ? 1 : 0 }}>{it.title}</div>
    </div>
  );
}

function RankCard({ it, n, on, dim, accentSoft, setRef }: { it: Item; n: number; on: boolean; dim: boolean; accentSoft: string; setRef: (el: HTMLButtonElement | null) => void }) {
  return (
    <div className="flex shrink-0 items-end" style={{ width: 150 + 96 }}>
      <span className="pointer-events-none mr-[-26px] select-none font-display font-black leading-[0.72]" style={{ fontSize: 168, color: "#07070b", WebkitTextStroke: `3px ${on ? "rgba(255,255,255,0.9)" : "rgba(255,255,255,0.28)"}`, transition: "all 0.36s ease", opacity: dim ? 0.7 : 1 }}>{n}</span>
      <button ref={setRef} tabIndex={-1} className="relative overflow-hidden rounded-[16px]" style={{ width: 164, height: 246, ...tvCardStyle(on, dim, accentSoft) }}>
        {it.poster ? <Img src={it.poster} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" /> : it.art ? <Img src={it.art} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" /> : null}
      </button>
    </div>
  );
}

function CineCard({ it, on, dim, accent, accentSoft, setRef }: { it: Item; on: boolean; dim: boolean; accent: string; accentSoft: string; setRef: (el: HTMLButtonElement | null) => void }) {
  // A 348px card needs a 640px still, not a 2560px hero backdrop — 16× fewer pixels to
  // download + decode on the TV. (Only the full-screen hero uses t=art.)
  const art = `/img?rk=${it.showRk || it.id}&t=still`;
  const left = it.progress && it.duration ? Math.max(0, Math.round((it.duration * (100 - it.progress)) / 100 / 60000)) : 0;
  return (
    <button ref={setRef} tabIndex={-1} className="relative shrink-0 overflow-hidden rounded-[18px] text-left" style={{ width: 348, height: 196, ...tvCardStyle(on, dim, accentSoft, 1.07, 12) }}>
      <Img src={art} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" onError={(e) => ((e.currentTarget as HTMLImageElement).style.opacity = "0")} />
      <div className="pointer-events-none absolute inset-0" style={{ background: "linear-gradient(to top, rgba(6,6,10,0.95) 6%, rgba(6,6,10,0.15) 54%, transparent 82%)" }} />
      <div className="absolute inset-x-0 bottom-0 p-4">
        <TvLogo rk={it.showRk || it.id} title={it.show || it.title} className="mb-2 max-h-[52px] max-w-[78%] object-contain object-left" style={{ filter: "drop-shadow(0 3px 12px rgba(0,0,0,0.85))" }} />
        <div className="flex items-center gap-2 text-[13px] font-semibold" style={{ color: "rgba(255,255,255,0.72)" }}>
          <span>{it.sub || (it.year ? String(it.year) : "")}</span>
          {left ? <><span className="opacity-40">·</span><span>{left < 60 ? `${left}m left` : `${runtime(left * 60000)} left`}</span></> : null}
        </div>
        {it.progress ? <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full" style={{ background: "rgba(255,255,255,0.22)" }}><div className="h-full rounded-full" style={{ width: `${it.progress}%`, background: accent }} /></div> : null}
      </div>
    </button>
  );
}

function LandCard({ it, on, dim, accentSoft, setRef, w = 372, h = 209 }: { it: Item; on: boolean; dim: boolean; accentSoft: string; setRef: (el: HTMLButtonElement | null) => void; w?: number; h?: number }) {
  const art = `/img?rk=${it.id}&t=still`;   // 640px landscape, not a 2560px hero backdrop
  return (
    <button ref={setRef} tabIndex={-1} className="relative shrink-0 overflow-hidden rounded-[20px]" style={{ width: w, height: h, ...tvCardStyle(on, dim, accentSoft, w > 600 ? 1.03 : 1.06, 12) }}>
      {art ? <Img src={art} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" /> : null}
      <div className="pointer-events-none absolute inset-0" style={{ background: "linear-gradient(to top, rgba(0,0,0,0.85), rgba(0,0,0,0.1) 58%, rgba(0,0,0,0.28))" }} />
      <div className="absolute inset-0 grid place-items-center p-5">
        {it.logo !== null || it.logoCurated ? (
          <TvLogo rk={it.id} title={it.title} className="max-h-[86px] max-w-[82%] object-contain" style={{ filter: "drop-shadow(0 4px 16px rgba(0,0,0,0.9))" }} />
        ) : <div className="text-center font-display text-[26px] font-extrabold leading-tight" style={{ textShadow: "0 2px 12px rgba(0,0,0,0.9)" }}>{it.title}</div>}
      </div>
      {it.count ? <div className="absolute bottom-3 right-3.5 text-[13px] font-bold" style={{ color: "rgba(255,255,255,0.72)" }}>{it.count} titles</div> : null}
    </button>
  );
}

// Approximate height of a rail's card strip, for the placeholder we show instead of the
// cards when a rail is off-screen (keeps the vertical layout + scroll maths stable without
// mounting hundreds of off-screen card components).
function railCardsHeight(style: string): number {
  if (style === "big") return 360;
  if (style === "top10") return 262;
  if (style === "cine") return 212;
  if (style === "land") return 224;
  return 296; // poster
}

// ── one rail, rendered to its style ─────────────────────────────────────────
// memo + `activeCol` (not the whole focus object) so a keypress only re-renders the row(s)
// whose focus actually changed — not all ~18 rows. `render=false` draws just the title + a
// spacer, so off-screen rows cost almost nothing (windowed by TvLibrary).
export const TvRail = memo(function TvRail({ rail, rowIndex, activeCol, cardRefs, accent, accentSoft, render = true }: {
  rail: RowT; rowIndex: number; activeCol: number;
  cardRefs: React.MutableRefObject<Record<string, HTMLButtonElement | null>>;
  accent: string; accentSoft: string; render?: boolean;
}) {
  const active = activeCol >= 0;
  const style = rail.style || (rail.kind === "continue" ? "cine" : rail.kind === "collections" ? "land" : "poster");
  const setRef = (ci: number) => (el: HTMLButtonElement | null) => { cardRefs.current[`${rowIndex}:${ci}`] = el; };
  const items = rail.items.slice(0, 20);
  const gap = style === "top10" ? "gap-8" : "gap-6";
  return (
    <div>
      <div className="mb-5 text-[22px] font-bold tracking-tight transition-all duration-300" style={{ color: active ? "rgba(255,255,255,0.96)" : "rgba(255,255,255,0.44)", letterSpacing: "-0.01em" }}>{rail.title}</div>
      {render ? (
        <div className={`rail flex items-end overflow-x-auto ${gap} pt-3.5 pr-[40vw]`}>
          {items.map((it, ci) => {
            const on = active && ci === activeCol;
            const dim = active && !on;   // spotlight the pick; dim its neighbours
            if (style === "top10") return <RankCard key={it.id} it={it} n={ci + 1} on={on} dim={dim} accentSoft={accentSoft} setRef={setRef(ci)} />;
            if (style === "cine") return <CineCard key={it.id} it={it} on={on} dim={dim} accent={accent} accentSoft={accentSoft} setRef={setRef(ci)} />;
            if (style === "land") return <LandCard key={it.id} it={it} on={on} dim={dim} accentSoft={accentSoft} setRef={setRef(ci)} />;
            return <PosterCard key={it.id} it={it} on={on} dim={dim} big={style === "big"} accent={accent} accentSoft={accentSoft} setRef={setRef(ci)} />;
          })}
        </div>
      ) : (
        <div style={{ height: railCardsHeight(style) }} />
      )}
    </div>
  );
});
