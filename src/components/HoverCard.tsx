import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent as ME, PointerEvent as PE, ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link, useLocation } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, runtime, cleanTitle, fmtTime } from "../lib/api";
import type { Item } from "../lib/api";
import { warmTitle, warmWatch } from "../lib/prefetch";
import { useAutoTrailers, useTrailer } from "../lib/trailer";
import { useWant, WantBadge } from "../lib/want";
import { useItemMenu } from "./ItemMenu";
import Img from "./Img";
import TrailerVideo, { SoundButton } from "./TrailerVideo";

/* Rest the mouse on any poster and it opens into a wide card: the artwork, what it is and what
   it is about; then, once there has been time to read that, the artwork becomes the trailer.

   One card for the whole app, floating above the page, so no row ever jumps. The video sits in
   the card's wide picture, never in the tall poster (a house rule). Mouse only: a touch screen
   opens the title page, which does the same thing full size. */

const REST = 420;            // how long the mouse rests before a card opens
const NEXT = 160;            // …and when one was open a moment ago
const READ = 1700;           // the description has the card to itself for this long

type How = { play?: boolean; onOpen?: () => void };
type Open = How & { item: Item; rect: DOMRect; anchor: HTMLElement; n: number };
type Ctx = { enter: (item: Item, el: HTMLElement, how: How) => void; leave: () => void };
const C = createContext<Ctx>({ enter: () => {}, leave: () => {} });

const mouse = () => typeof window !== "undefined" && window.matchMedia("(hover: hover) and (pointer: fine)").matches && window.innerWidth >= 760;

/** What the card is about: an episode's card is about its show, whose page, story and trailer it has. */
const about = (item: Item) => String(item.showRk || item.id);

/** Spread onto a card: `<Link {...useHoverCard(item)}>`. Mark its picture with data-poster.
 *  `play`: a click on the card itself plays (Continue Watching), so the open card's picture does too.
 *  `onOpen`: a click on the card opens something other than the title's page (Discover's sheet). */
export function useHoverCard(item: Item, on = true, how: How = {}) {
  const { enter, leave } = useContext(C);
  return {
    onPointerEnter: (e: PE<HTMLElement>) => { if (on && e.pointerType === "mouse") enter(item, e.currentTarget.querySelector<HTMLElement>("[data-poster]") || e.currentTarget, how); },
    onPointerLeave: () => { if (on) leave(); },
  };
}

export function HoverCardProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<Open | null>(null);
  const [out, setOut] = useState(false);
  const timer = useRef(0);
  const closing = useRef(0);
  const last = useRef(0);
  const n = useRef(0);
  const { pathname } = useLocation();
  const qc = useQueryClient();

  const close = useCallback((now = false) => {
    window.clearTimeout(timer.current);
    window.clearTimeout(closing.current);
    if (now) { setOpen(null); setOut(false); return; }
    setOut(true);
    closing.current = window.setTimeout(() => { setOpen((o) => { if (o) last.current = Date.now(); return null; }); setOut(false); }, 170);
  }, []);

  const ctx = useMemo<Ctx>(() => ({
    enter: (item, el, how) => {
      if (!mouse()) return;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        if (!el.isConnected || document.querySelector("[data-modal]")) return;
        const rect = el.getBoundingClientRect();
        if (rect.bottom < 90 || rect.top > window.innerHeight - 60) return;
        window.clearTimeout(closing.current);
        setOut(false);
        setOpen({ item, ...how, rect, anchor: el, n: ++n.current });
        warmTitle();
        if (!item.missing) warmWatch();
        qc.prefetchQuery({ queryKey: ["item", about(item)], queryFn: () => api.item(about(item)), staleTime: 60_000 });
      }, Date.now() - last.current < 500 ? NEXT : REST);
    },
    leave: () => window.clearTimeout(timer.current),
  }), [qc]);

  useEffect(() => { close(true); }, [pathname, close]);
  useEffect(() => {
    if (!open) return;
    const y0 = window.scrollY;
    const scroll = () => { if (Math.abs(window.scrollY - y0) > 6) close(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("scroll", scroll, { passive: true });
    window.addEventListener("keydown", key);
    window.addEventListener("blur", scroll);
    return () => { window.removeEventListener("scroll", scroll); window.removeEventListener("keydown", key); window.removeEventListener("blur", scroll); };
  }, [open, close]);
  useEffect(() => () => { window.clearTimeout(timer.current); window.clearTimeout(closing.current); }, []);

  return (
    <C.Provider value={ctx}>
      {children}
      {open ? createPortal(<Card key={open.n} {...open} out={out} close={close} />, document.body) : null}
    </C.Provider>
  );
}

function Card({ item, play, onOpen, rect, anchor, out, close }: Open & { out: boolean; close: (now?: boolean) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const glow = useRef<HTMLCanvasElement>(null);
  const { open: menu } = useItemMenu();
  const auto = useAutoTrailers();
  const id = about(item);
  const more = useQuery({ queryKey: ["item", id], queryFn: () => api.item(id), staleTime: 60_000 }).data;
  const it: Item = { ...item, rating: item.rating ?? more?.rating, summary: item.summary || more?.summary || "", logo: item.logo || more?.logo || null, art: item.art || more?.art || null,
    genres: item.genres?.length ? item.genres : more?.genres, duration: item.duration || more?.duration || 0, contentRating: item.contentRating || more?.contentRating };
  const tmdb = item.tmdb || more?.tmdb;
  const trailer = useTrailer({ tmdb, kind: item.showRk ? "show" : item.kind }, auto);
  const want = useWant(item.tmdb, item.kind, !!item.missing);
  const [read, setRead] = useState(false);
  const [on, setOn] = useState(false);
  const [over, setOver] = useState(false);
  const [badLogo, setBadLogo] = useState(false);
  useEffect(() => { const t = window.setTimeout(() => setRead(true), READ); return () => window.clearTimeout(t); }, []);

  // Grow out of the poster, stay on the screen.
  const vw = document.documentElement.clientWidth, vh = window.innerHeight;
  const W = Math.round(Math.min(Math.max(vw * 0.27, 380), 560));
  const pic = Math.round(W * 9 / 16);
  const [H, setH] = useState(pic + 212);
  useLayoutEffect(() => { if (ref.current) setH(ref.current.offsetHeight); }, [it.summary, it.genres, it.contentRating]);
  const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
  const x = Math.max(14, Math.min(vw - W - 14, cx - W / 2));
  const y = Math.max(74, Math.min(vh - H - 14, cy - H / 2));

  const title = cleanTitle(item.show || it.title);
  const owned = !item.missing && /^\d+$|^fs-/.test(String(item.id));
  const to = `/title/${id}`;
  const left = item.progress && item.duration ? Math.max(1, Math.round((item.duration * (100 - item.progress)) / 100 / 60000)) : 0;
  const togo = left ? (left < 60 ? `${left}m left` : `${fmtTime(left * 60)} left`) : "";
  // an episode's card names the episode; a film's says when it was made and how long it runs
  const bits = [item.showRk ? item.sub || "" : it.year ? String(it.year) : "", togo || (it.duration && !item.showRk ? runtime(it.duration) : ""), ...(it.genres || []).slice(0, 2)].filter(Boolean);
  const showing = on && !over;

  // My List
  const qc = useQueryClient();
  const wl = useQuery({ queryKey: ["watchlist"], queryFn: api.watchlist, staleTime: 60_000 });
  const [mine, setMine] = useState<boolean | null>(null);
  const listed = mine ?? !!wl.data?.items?.some((x2) => String(x2.id) === id);
  const toggle = async () => {
    const next = !listed; setMine(next);
    const r = await api.watchlistSet(id, next).catch(() => null);
    if (!r) setMine(!next);
    else { qc.invalidateQueries({ queryKey: ["watchlist"] }); qc.invalidateQueries({ queryKey: ["home"] }); }
  };
  const sheet = onOpen ? (e: ME) => { e.preventDefault(); close(true); onOpen(); } : undefined;
  const round = "grid h-10 w-10 shrink-0 place-items-center rounded-full transition hover:scale-105 hover:bg-white/20 active:scale-95";
  const ring = { background: "rgba(255,255,255,0.1)", boxShadow: "inset 0 0 0 1.5px rgba(255,255,255,0.26)" } as const;

  return (
    <div className="hc-hit" style={{ left: x - 16, top: y - 16, padding: 16 }}
      onPointerLeave={() => close()}
      onWheel={(e) => {                      // a sideways swipe still moves the row underneath
        if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
        anchor.closest(".rail")?.scrollBy({ left: e.deltaX * 3, behavior: "smooth" });
        close();
      }}
      onContextMenu={(e) => { e.preventDefault(); close(true); if (!onOpen) menu({ type: "item", id: item.id, title: item.title, poster: item.poster ?? null, year: item.year ?? null, kind: item.kind, progress: item.progress, missing: item.missing, tmdb: item.tmdb }, e.clientX, e.clientY); }}>
      <canvas ref={glow} width={24} height={16} aria-hidden className="hc-glow" style={{ opacity: showing && !out ? 0.75 : 0 }} />
      <div ref={ref} data-hovercard className={`hc ${out ? "is-out" : ""}`}
        style={{ width: W, transformOrigin: `${cx - x}px ${cy - y}px`, ["--from" as string]: String(Math.max(0.45, rect.width / W)) }}>
        <Link to={play && owned ? `/watch/${item.id}` : to} onClick={sheet} aria-label={title} className="relative block overflow-hidden" style={{ height: pic, background: "var(--color-ink-800)" }}>
          {it.art ? <Img src={it.art} alt="" className={`hc-art absolute inset-0 h-full w-full object-cover ${showing ? "is-off" : ""}`} />
            : it.poster ? <Img src={it.poster} alt="" className="absolute inset-0 h-full w-full object-cover blur-xl" /> : null}
          {trailer && !over ? (
            <TrailerVideo trailer={trailer} play={read && !out} glow={glow} onReady={() => setOn(true)} onEnd={() => setOver(true)}
              className="transition-opacity duration-[900ms]" style={{ opacity: showing ? 1 : 0 }} />
          ) : null}
          <div className="absolute inset-0 transition-opacity duration-700" style={{ background: "linear-gradient(to top, rgba(17,16,27,1) 0%, rgba(17,16,27,0.55) 22%, transparent 56%)", opacity: showing ? 0.62 : 1 }} />
          <div className={`hc-logo absolute bottom-3 left-5 right-16 ${showing ? "is-small" : ""}`}>
            {it.logo && !badLogo
              ? <Img src={it.logo} alt={title} onError={() => setBadLogo(true)} className="max-h-[84px] w-auto max-w-[68%] object-contain object-left" style={{ filter: (it.logoInvert ? "brightness(0) invert(1) " : "") + "drop-shadow(0 3px 14px rgba(0,0,0,0.85))" }} />
              : <div className="font-display text-[25px] font-extrabold leading-[1.08]" style={{ textShadow: "0 2px 16px rgba(0,0,0,0.9)", textWrap: "balance" }}>{title}</div>}
          </div>
          {want ? <WantBadge state={want} className="absolute left-4 top-4" /> : null}
        </Link>
        {showing ? <SoundButton size={38} className="fade-in absolute right-4 z-10" style={{ top: pic - 50 }} /> : null}
        <div className="px-5 pb-5 pt-3">
          <div className="flex items-center gap-2.5">
            {owned ? (
              <Link to={`/watch/${item.id}`} className="inline-flex h-10 items-center gap-2 rounded-full bg-white px-5 text-[14.5px] font-extrabold text-black transition hover:bg-white/90 active:scale-[0.97]">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M8 5v14l11-7z" /></svg>{item.progress ? "Resume" : "Play"}
              </Link>
            ) : (
              <Link to={to} onClick={sheet} className="inline-flex h-10 items-center rounded-full bg-white px-5 text-[14.5px] font-extrabold text-black transition hover:bg-white/90 active:scale-[0.97]">Details</Link>
            )}
            {owned ? (
              <button type="button" onClick={toggle} aria-pressed={listed} aria-label={listed ? "Remove from My List" : "Add to My List"} title={listed ? "In My List" : "My List"} className={round} style={listed ? { background: "#fff", color: "#000" } : ring}>
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={listed ? "m5 12.5 4.5 4.5L19 7.500" : "M12 5v14M5 12h14"} /></svg>
              </button>
            ) : null}
            {play && owned ? (
              <Link to={to} aria-label={`About ${title}`} title="Details" className={round} style={ring}>
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden><path d="M12 11v6M12 7h.01" /></svg>
              </Link>
            ) : null}
            <div className="flex-1" />
            {it.rating ? (
              <span className="flex items-center gap-1 text-[13.5px] font-bold" style={{ color: "var(--color-gold)" }}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="m12 2 3.090 6.260L22 9.270l-5 4.870L18.180 21 12 17.270 5.820 21 7 14.140l-5-4.870 6.910-1.010z" /></svg>{it.rating.toFixed(1)}
              </span>
            ) : null}
          </div>
          {item.progress ? (
            <div className="mt-3.5 h-1 w-full overflow-hidden rounded-full" style={{ background: "rgba(255,255,255,0.18)" }}>
              <div className="h-full rounded-full" style={{ width: `${item.progress}%`, background: "var(--color-brand)" }} />
            </div>
          ) : null}
          <div className="mt-3.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] font-semibold" style={{ color: "var(--color-fog-300)" }}>
            {it.contentRating ? <span className="rounded-[5px] px-1.5 text-[11px] font-bold leading-[18px] ring-1 ring-inset ring-white/30">{it.contentRating}</span> : null}
            {bits.map((b, i) => <span key={b}>{i ? <span aria-hidden className="mr-2 opacity-40">·</span> : null}{b}</span>)}
          </div>
          {it.summary ? <p className="clamp-3 mt-2 text-[13.5px] leading-[1.55]" style={{ color: "var(--color-fog-300)" }}>{it.summary}</p> : null}
        </div>
      </div>
    </div>
  );
}
