import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, runtime, cleanTitle } from "../lib/api";
import { sized, shaped } from "../lib/img";
import { fitLike, reserve } from "./Img";
import { slotNeed } from "../lib/warm";
import type { Item } from "../lib/api";
import Img from "./Img";
import TrailerVideo, { SoundButton } from "./TrailerVideo";
import { useAutoTrailers, useTrailer, warmTrailer } from "../lib/trailer";

/* The billboard at the top of Home and every library.

   Built without the animation library on purpose: this is the first thing on the landing page,
   and pulling a 45 KB (compressed) dependency in before the first paint just to cross-fade two
   images cost more than it gave. The fade is two stacked <Img>s and a CSS transition.

   Each title gets its artwork and its description first; after READ ms the artwork becomes the
   trailer and the words step back. When the trailer ends the next title comes up. With no
   trailer (or with trailers turned off) a title simply stays for STILL ms.

   Only ONE slide's artwork loads with the page. The next slide's image is fetched a few seconds
   later, once the page has settled, so a rotating hero no longer means five full-size backdrops
   competing with everything else on first load. */

const READ = 5000;
const STILL = 9000;

// `fx`: where the subject sits across the picture (0-100), so a tall phone crop holds it in the middle
type Slide = { id: string; src: string; fx?: number };

function useIsPhone() {
  const [p, setP] = useState(() => (typeof window !== "undefined" ? window.innerWidth < 640 : false));
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 639px)");
    const on = () => setP(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return p;
}

/** Cross-fading backdrop: the incoming image fades in over the outgoing one once it has loaded. */
function Backdrop({ slide, className, style, alt }: { slide: Slide; className: string; style?: React.CSSProperties; alt: string }) {
  const [layers, setLayers] = useState<Slide[]>([slide]);
  const [ready, setReady] = useState<Record<string, boolean>>({});
  useEffect(() => {
    setLayers((ls) => (ls[ls.length - 1]?.id === slide.id ? ls : [...ls.slice(-1), slide]));
  }, [slide.id, slide.src]);            // eslint-disable-line react-hooks/exhaustive-deps
  const top = layers[layers.length - 1];
  const onLoad = (id: string) => {
    setReady((r) => ({ ...r, [id]: true }));
    // once the newest layer is showing, drop the one underneath (after the fade)
    if (id === top.id && layers.length > 1) window.setTimeout(() => setLayers((ls) => ls.slice(-1)), 700);
  };
  return (
    <>
      {layers.map((l, idx) => (
        <Img key={l.id} src={l.src} alt={idx === layers.length - 1 ? alt : ""} decoding="async"
          fetchPriority={idx === 0 && layers.length === 1 ? "high" : "auto"}
          onLoad={() => onLoad(l.id)} onError={() => onLoad(l.id)}
          className={className}
          style={{ ...style, ...(l.fx != null ? { objectPosition: `${l.fx}% top` } : null), opacity: ready[l.id] || (idx === 0 && layers.length > 1) ? 1 : 0, transition: "opacity 650ms ease-out" }} />
      ))}
    </>
  );
}

export default function Hero({ items }: { items: Item[] }) {
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  // Some titles (esp. brand-new / unowned TMDB items) have no clearLogo, so the logo URL 404s.
  const [badLogos, setBadLogos] = useState<Set<string>>(new Set());
  const logoOk = (x: Item) => !!x.logo && !badLogos.has(String(x.id));
  const onLogoErr = (x: Item) => setBadLogos((s) => { const n = new Set(s); n.add(String(x.id)); return n; });
  const isPhone = useIsPhone();
  const sw = useRef({ x: 0, y: 0 });
  const heroRef = useRef<HTMLDivElement>(null);
  const go = (dir: number) => { if (items.length > 1) { setI((v) => (v + dir + items.length) % items.length); setPaused(true); } };

  // On a phone the wide backdrop is cropped into a tall space: say so, so the first fetch is the right size.
  const srcOf = (x: Item) => (isPhone ? (x.artMobile || (x.art ? shaped(x.art, 16 / 9)! : `/img?rk=${x.id}&t=poster`)) : x.art || "");

  const onTouchStart = (e: React.TouchEvent) => { sw.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; };
  const onTouchEnd = (e: React.TouchEvent) => {
    const dx = e.changedTouches[0].clientX - sw.current.x, dy = e.changedTouches[0].clientY - sw.current.y;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.4) go(dx < 0 ? 1 : -1);
  };
  // In a mobile browser a horizontal drag on the top-of-page hero is otherwise claimed by the
  // back/forward edge-swipe. Claim it with a non-passive touchmove preventDefault.
  useEffect(() => {
    const el = heroRef.current;
    if (!el || items.length < 2) return;
    const onMove = (e: TouchEvent) => {
      const dx = e.touches[0].clientX - sw.current.x, dy = e.touches[0].clientY - sw.current.y;
      if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) e.preventDefault();
    };
    el.addEventListener("touchmove", onMove, { passive: false });
    return () => el.removeEventListener("touchmove", onMove);
  }, [items.length, isPhone]);

  // ---- the trailer behind the words
  const auto = useAutoTrailers();
  const qc = useQueryClient();
  const cur = items.length ? items[Math.min(i, items.length - 1)] : undefined;
  const curId = cur ? String(cur.id) : "";
  const found = useTrailer(cur, auto && !!cur);
  // a postage-stamp upload would look worse than the artwork at this size
  const trailer = found && (!found.h || found.h >= 460) ? found : null;
  const [st, setSt] = useState({ id: "", read: false, on: false, over: false });
  const now = st.id === curId ? st : { id: curId, read: false, on: false, over: false };
  const mark = (id: string, m: Partial<typeof st>) => setSt((x) => (x.id === id ? { ...x, ...m } : { id, read: false, on: false, over: false, ...m }));
  useEffect(() => {
    if (!curId) return;
    setSt({ id: curId, read: false, on: false, over: false });
    const t = window.setTimeout(() => mark(curId, { read: true }), READ);
    return () => clearTimeout(t);
  }, [curId]);
  const live = !!trailer && now.on && !now.over;
  const bar = useRef<HTMLSpanElement>(null);
  const glow = useRef<HTMLCanvasElement>(null);
  const next = () => setI((v) => (v + 1) % items.length);
  useEffect(() => {
    if (items.length < 2 || paused || live) return;
    const t = window.setTimeout(() => { if (window.scrollY < window.innerHeight * 0.6 && !document.hidden) next(); }, now.over ? 1400 : STILL);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items.length, paused, live, now.over, curId]);
  // the next title's trailer is fetched while this one plays
  useEffect(() => {
    if (!auto || items.length < 2) return;
    const t = window.setTimeout(() => warmTrailer(qc, items[(i + 1) % items.length]), 5000);
    return () => clearTimeout(t);
  }, [i, items, auto, qc]);

  // Fetch the NEXT slide's artwork a few seconds in — after this page's own images — so the
  // cross-fade is instant without loading every slide up front.
  useEffect(() => {
    if (items.length < 2) return;
    const nx = items[(i + 1) % items.length];
    const t = window.setTimeout(() => { const src = srcOf(nx); if (src) { const im = new Image(); im.decoding = "async"; im.src = fitLike(src, srcOf(items[i])); } }, 3500);
    return () => clearTimeout(t);
  }, [i, items, isPhone]);              // eslint-disable-line react-hooks/exhaustive-deps

  // Keyboard arrows (desktop + iPad keyboard).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items.length]);

  // Two-finger / trackpad horizontal swipe, and click-and-drag with a mouse.
  const wheelLock = useRef(0);
  const onWheel = (e: React.WheelEvent) => {
    if (items.length < 2) return;
    if (Math.abs(e.deltaX) < 28 || Math.abs(e.deltaX) < Math.abs(e.deltaY)) return;
    const now = Date.now();
    if (now - wheelLock.current < 550) return;
    wheelLock.current = now;
    go(e.deltaX > 0 ? 1 : -1);
  };
  const md = useRef({ x: 0, down: false });
  const onMouseDown = (e: React.MouseEvent) => { md.current = { x: e.clientX, down: true }; };
  const onMouseUp = (e: React.MouseEvent) => {
    if (!md.current.down) return;
    md.current.down = false;
    const dx = e.clientX - md.current.x;
    if (Math.abs(dx) > 55) go(dx < 0 ? 1 : -1);
  };

  // My List — one tap from the billboard
  const wlQ = useQuery({ queryKey: ["watchlist"], queryFn: api.watchlist, staleTime: 60_000 });
  const [wlLocal, setWlLocal] = useState<Record<string, boolean>>({});

  if (!items.length) return <div className="h-[60vh]" />;
  const it = items[Math.min(i, items.length - 1)];
  const title = cleanTitle(it.title);
  const playable = !it.isCollection && !it.isUniverse;
  const owned = playable && /^\d+$|^fs-/.test(String(it.id));        // a library title (not a "coming soon" TMDB card)
  const inWl = wlLocal[it.id] ?? !!wlQ.data?.items?.some((x) => String(x.id) === String(it.id));
  const toggleWl = async (e: React.MouseEvent) => {
    e.preventDefault();
    const next = !inWl;
    setWlLocal((m) => ({ ...m, [it.id]: next }));
    const r = await api.watchlistSet(it.id, next).catch(() => null);
    if (!r) setWlLocal((m) => ({ ...m, [it.id]: !next }));
    else { qc.invalidateQueries({ queryKey: ["watchlist"] }); qc.invalidateQueries({ queryKey: ["home"] }); }
  };

  const kindLabel = it.isUniverse ? "Universe" : it.isCollection ? "Collection" : String(it.id).startsWith("fs-v-") ? "Video" : it.kind === "movie" ? "Film" : "Series";
  const metaBits = [
    (it.isCollection || it.isUniverse) && (it.count ?? it.movieCount) ? `${it.count ?? it.movieCount} titles` : null,
    !it.isCollection && !it.isUniverse && it.year ? String(it.year) : null,
    it.duration ? runtime(it.duration) : null,
    ...(isPhone ? (it.genres || []).slice(0, 1) : []),
  ].filter(Boolean) as string[];

  const Meta = ({ center = false }: { center?: boolean }) => (
    <div className={`flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] font-semibold sm:text-[13px] ${center ? "justify-center" : ""}`}>
      {it.rating ? (
        <span className="flex items-center gap-1" style={{ color: "var(--color-gold)" }}>
          <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="m12 2 3.09 6.26L22 9.27l-5 4.87L18.18 21 12 17.27 5.82 21 7 14.14l-5-4.87 6.91-1.01z" /></svg>
          {it.rating.toFixed(1)}
        </span>
      ) : null}
      <span className="uppercase tracking-[0.18em]" style={{ color: "var(--color-brand-soft)" }}>{kindLabel}</span>
      {metaBits.map((b) => <span key={b} style={{ color: "var(--color-fog-300)" }}>· {b}</span>)}
      {it.contentRating ? <span className="rounded border border-white/25 px-1.5 py-0.5 text-[11px]" style={{ color: "var(--color-fog-300)" }}>{it.contentRating}</span> : null}
    </div>
  );

  const Buttons = ({ compact = false }: { compact?: boolean }) => {
    const pad = compact ? "px-[18px] py-[9px] text-[13px]" : "px-[22px] py-2.5 text-[14px]";
    const ghost = { background: "rgba(255,255,255,0.16)", color: "var(--color-fog-100)", backdropFilter: "blur(10px)", WebkitBackdropFilter: "blur(10px)" } as const;
    const ico = compact ? 13 : 15;
    if (it.isUniverse || it.isCollection)
      return (
        <Link to={it.isUniverse ? `/universe/${it.id}` : `/collection/${it.id}`} className={`inline-flex items-center gap-2 rounded-full bg-white font-bold text-black transition hover:bg-white/90 active:scale-[0.98] ${pad}`}>
          {it.isUniverse ? "Explore Universe" : "View Collection"}
          <svg width={ico} height={ico} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6"><path d="m9 6 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </Link>
      );
    return (
      <div className={`flex items-center ${compact ? "gap-2" : "gap-3"}`}>
        <Link to={owned ? `/watch/${it.id}` : `/title/${it.id}`} className={`inline-flex items-center gap-2 rounded-full bg-white font-bold text-black transition hover:bg-white/90 active:scale-[0.98] ${pad}`}>
          {owned ? <><svg width={ico} height={ico} viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>Play</> : "Details"}
        </Link>
        {owned ? (
          <button onClick={toggleWl} aria-pressed={inWl} className={`inline-flex items-center gap-1.5 rounded-full font-bold transition active:scale-[0.98] ${pad}`} style={ghost}>
            <svg width={ico} height={ico} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6"><path d={inWl ? "m5 12.5 4.5 4.5L19 7.5" : "M12 5v14M5 12h14"} strokeLinecap="round" strokeLinejoin="round" /></svg>
            My List
          </button>
        ) : null}
        {owned ? (
        <Link to={`/title/${it.id}`} aria-label={`More about ${title}`} className={`inline-flex items-center gap-1.5 rounded-full font-bold transition active:scale-[0.98] ${compact ? "h-[38px] w-[38px] justify-center" : pad}`} style={ghost}>
          <svg width={ico + 2} height={ico + 2} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><circle cx="12" cy="12" r="9.5" /><path d="M12 11v5" strokeLinecap="round" /><circle cx="12" cy="7.6" r="1.1" fill="currentColor" stroke="none" /></svg>
          {compact ? null : "More Info"}
        </Link>
        ) : null}
      </div>
    );
  };

  const Dots = () =>
    items.length > 1 ? (
      <div className="flex items-center gap-1.5">
        {items.map((_, idx) => (
          <button key={idx} aria-label={`Feature ${idx + 1}`} onClick={() => { setI(idx); setPaused(true); }}
            className="group/dot flex h-4 items-center">
            <span className="relative block h-1 overflow-hidden rounded-full transition-all duration-500 group-hover/dot:bg-white/60"
              style={{ width: idx === i ? 34 : 10, background: "rgba(255,255,255,0.3)" }}>
              {idx === i ? <span ref={bar} className="absolute inset-y-0 left-0 rounded-full" style={{ width: live ? "0%" : "100%", background: "#fff", transition: "width 260ms linear" }} /> : null}
            </span>
          </button>
        ))}
      </div>
    ) : null;

  const film = trailer && !now.over ? (
    <TrailerVideo key={trailer.key} trailer={trailer} play={now.read} glow={glow} focusY={0.4}
      onReady={() => mark(curId, { on: true })} onEnd={() => mark(curId, { over: true })}
      onProgress={(k) => { if (bar.current) bar.current.style.width = `${k * 100}%`; }} />
  ) : null;

  const slide: Slide = { id: String(it.id), src: srcOf(it), fx: isPhone ? it.artFocus ?? 50 : undefined };
  // The logo is fetched once, large enough for this title's own page too: tapping through
  // finds it already there instead of asking for a slightly larger copy.
  if (it.logo) reserve(it.logo, slotNeed(it.isCollection || it.isUniverse ? "set-logo" : "title-logo"));
  const logoFilter = (it.logoInvert ? "brightness(0) invert(1) " : "") + "drop-shadow(0 4px 22px rgba(0,0,0,0.9))";

  const words = it.summary ? (
    <div className={`hero-words ${live ? "is-away" : ""}`}><div>
      <p className="hero-summary clamp-3 max-w-xl pt-4 text-[15px] leading-relaxed" style={{ color: "var(--color-fog-300)" }}>{it.summary}</p>
    </div></div>
  ) : null;

  // phone: the art runs full-bleed to the very top and fades out to black around the Dynamic
  // Island. The trailer plays at its own wide shape across the top, never cropped to a sliver.
  return isPhone ? (
    <section className="relative" style={{ background: "#000" }}>
      <div ref={heroRef} className="relative w-full overflow-hidden" style={{ height: "70vh", minHeight: 460, touchAction: "pan-y" }} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        <div className="phone-art absolute inset-0 transition-opacity duration-[1100ms]" style={{ opacity: live ? 0 : 1 }}>
          <Backdrop slide={slide} alt={title} className="absolute inset-0 h-full w-full object-cover"
            style={{ objectPosition: "center top", transform: "translateY(76px) scale(1.06)" }} />
        </div>
        <canvas ref={glow} width={24} height={18} aria-hidden className="phone-glow" style={{ opacity: live ? 0.6 : 0 }} />
        {film ? <div className="trailer-window transition-opacity duration-[1100ms]" style={{ opacity: live ? 1 : 0 }}>{film}</div> : null}
        <div className="pointer-events-none absolute inset-0 transition-opacity duration-[1100ms]" style={{ opacity: live ? 0 : 1, background: "linear-gradient(to bottom, transparent 34%, rgba(0,0,0,0.28) 54%, rgba(0,0,0,0.68) 70%, rgba(0,0,0,0.93) 86%, #000 100%)" }} />
        <div className="pointer-events-none absolute inset-x-0 top-0" style={{ height: "48%", opacity: live ? 0.4 : 1, transition: "opacity 1.1s", background: "linear-gradient(to bottom, #000 0%, rgba(0,0,0,0.6) 18%, rgba(0,0,0,0.24) 38%, transparent 80%)" }} />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24" style={{ background: "linear-gradient(to top, #000, transparent)" }} />
        <Link to={it.isUniverse ? `/universe/${it.id}` : it.isCollection ? `/collection/${it.id}` : `/title/${it.id}`} aria-label={title} className="absolute inset-x-0 top-24 bottom-44" tabIndex={-1} />
        {live ? <SoundButton size={38} className="fade-in absolute right-4 z-10" style={{ top: "calc(env(safe-area-inset-top, 0px) + 74px)" }} /> : null}
        <div key={it.id} className="hero-in absolute inset-x-0 bottom-0 flex flex-col items-center gap-2.5 px-4 pb-1 text-center">
          {logoOk(it) ? (
            <Img src={sized(it.logo!, 520)} alt={title} onError={() => onLogoErr(it)} className="max-h-[88px] w-auto max-w-[66%] object-contain" style={{ filter: logoFilter }} />
          ) : (
            <h1 className="font-display text-[31px] font-extrabold leading-[1.08] tracking-tight" style={{ textShadow: "0 2px 20px rgba(0,0,0,0.9)", textWrap: "balance" as const }}>{title}</h1>
          )}
          <Meta center />
          {it.summary ? (
            <div className={`hero-words -mt-2.5 ${live ? "is-away" : ""}`}><div>
              <p className="clamp-2 mx-auto max-w-[38ch] pt-2 text-[12.5px] leading-snug" style={{ color: "var(--color-fog-300)" }}>{it.summary}</p>
            </div></div>
          ) : null}
          <Buttons compact />
          <div className="pt-0.5"><Dots /></div>
        </div>
      </div>
    </section>
  ) : (
    <div className="relative">
      <canvas ref={glow} width={24} height={14} aria-hidden className="hero-glow" style={{ opacity: live ? 0.42 : 0 }} />
      <section className="hero-wide group/hero relative w-full overflow-hidden"
        onWheel={onWheel} onMouseDown={onMouseDown} onMouseUp={onMouseUp}
        onMouseLeave={() => { md.current.down = false; }}
        style={{ cursor: items.length > 1 ? "grab" : "default" }}>
        <div className="hero-melt absolute inset-0">
        <div className="absolute inset-0">{slide.src ? <Backdrop slide={slide} alt="" className={`absolute inset-0 h-full w-full object-cover ${live ? "" : "hero-drift"}`} style={{ objectPosition: "center 28%" }} /> : null}</div>
        {film ? <div className="absolute inset-0 transition-opacity duration-[1200ms]" style={{ opacity: live ? 1 : 0 }}>{film}</div> : null}
        {/* the shade the words need; most of it lifts while the trailer plays */}
        <div className="absolute inset-0" style={{ background: "var(--shade-up)" }} />
        <div className="absolute inset-0 transition-opacity duration-[1200ms]" style={{ opacity: live ? 0.42 : 1, background: "linear-gradient(to right, rgba(7,7,10,0.9) 0%, rgba(7,7,10,0.5) 34%, transparent 66%)" }} />
        </div>
        <div className="absolute inset-0 flex items-end">
          <div className="hero-content home-wide relative px-4 pb-7 sm:px-8">
            <div key={it.id} className="hero-in max-w-3xl">
              <Link to={it.isUniverse ? `/universe/${it.id}` : it.isCollection ? `/collection/${it.id}` : `/title/${it.id}`} draggable={false} className={`hero-mark block w-fit ${live ? "is-small" : ""}`}>
                {logoOk(it) ? (
                  <Img src={it.logo!} alt={title} onError={() => onLogoErr(it)} className="hero-logo max-h-[170px] w-auto max-w-[450px] object-contain object-left lg:max-h-[200px]" style={{ filter: logoFilter }} />
                ) : (
                  <h1 className="hero-logo font-display text-6xl font-extrabold leading-[1.02] tracking-tight" style={{ textWrap: "balance" as const }}>{title}</h1>
                )}
              </Link>
              <div className="mt-4"><Meta /></div>
              {words}
              <div className="mt-5"><Buttons /></div>
            </div>
            <div className="hero-dots mt-5"><Dots /></div>
            {live ? <SoundButton className="fade-in absolute bottom-7 right-8 z-10" /> : null}
          </div>
        </div>
        {items.length > 1 ? ([-1, 1] as const).map((d) => (
          <button key={d} type="button" aria-label={d < 0 ? "Previous title" : "Next title"} onClick={() => go(d)}
            className={`absolute top-1/2 z-10 grid h-16 w-12 -translate-y-1/2 place-items-center opacity-0 transition-opacity duration-300 focus-visible:opacity-100 group-hover/hero:opacity-70 hover:!opacity-100 ${d < 0 ? "left-3" : "right-3"}`}>
            <svg width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="1.9" style={{ filter: "drop-shadow(0 1px 6px rgba(0,0,0,0.7))" }}><path d={d < 0 ? "m15 5-7 7 7 7" : "m9 5 7 7-7 7"} strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
        )) : null}
      </section>
    </div>
  );
}
