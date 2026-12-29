import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { LogoMark, Wordmark } from "../components/Logo";
import { api, runtime } from "../lib/api";
import type { Item } from "../lib/api";
import { NAV, NAV_DEST, useDominantColor, cardDest, navIndexForKind, TvRail, TvNav, centerX } from "./tvkit";
import Img from "../components/Img";

/* MEGAPLEX · TV — a full library home. The SAME hero + styled rows the phone and
   iPad show (Continue Watching, Trending Top-10, big seasonal posters, Collections,
   curated genre rails), rebuilt for the 10-foot room, for every library.
   ↑ ↓ rows · ← → within a row · Enter opens · Back → Home. */

export default function TvLibrary({ home = false }: { home?: boolean }) {
  const nav = useNavigate();
  const loc = useLocation();
  const params = useParams();
  // kind comes from /tv/lib/:kind, or the trailing segment of /tv/movies etc.
  const kind = home ? "" : (params.kind || loc.pathname.split("/").filter(Boolean).pop() || "movies");
  const navIdx = home ? 1 : navIndexForKind(kind);

  const { data } = useQuery({ queryKey: home ? ["tvhome"] : ["tvlibhome", kind], queryFn: () => (home ? api.home() : api.libraryHome(kind)) });
  const hero0 = data?.hero?.[0];
  const rails = useMemo(() => (data?.rows ?? []).filter((r) => r.items?.length), [data]);

  const [focus, setFocus] = useState({ row: 1, col: 0 });
  const focusRef = useRef(focus); focusRef.current = focus;
  const cardRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const railWrapRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const stackRef = useRef<HTMLDivElement>(null);

  const rowLens = useMemo(() => [NAV.length, 2, ...rails.map((r) => Math.min(20, r.items.length))], [rails]);

  // The hero backdrop (full-screen image + 120px-class blur + dominant-colour canvas +
  // crossfade) is by far the most expensive thing on screen, so we DON'T swap it on every
  // arrow press — that thrashes a weak TV GPU and makes the remote feel frozen. Card focus
  // stays instant (cheap transform); the hero follows ~220ms after you stop moving.
  const [settled, setSettled] = useState({ row: 1, col: 0 });
  useEffect(() => {
    const t = setTimeout(() => setSettled(focus), 220);
    return () => clearTimeout(t);
  }, [focus.row, focus.col]);
  const focusedItem: Item | undefined = settled.row >= 2 ? rails[settled.row - 2]?.items[settled.col] : hero0;
  const hero = focusedItem || hero0;
  const heroImg = hero?.art || hero?.poster || "";
  const [cr, cg, cb] = useDominantColor(heroImg);
  const accent = `rgb(${cr},${cg},${cb})`;
  const accentSoft = `rgba(${cr},${cg},${cb},0.55)`;
  const [logoOk, setLogoOk] = useState(true);
  useEffect(() => { setLogoOk(true); }, [hero?.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const keys = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Enter", "Backspace", "Escape"];
      if (!keys.includes(e.key)) return;
      e.preventDefault();
      const f = focusRef.current;
      if (e.key === "Backspace" || e.key === "Escape") { if (!home) nav("/tv"); return; }
      if (e.key === "Enter") {
        if (f.row === 0) nav(NAV_DEST[f.col]);
        else if (f.row === 1) { if (hero0) nav(f.col === 0 ? `/watch/${hero0.id}` : `/tv/title/${hero0.id}`); }
        else { const it = rails[f.row - 2]?.items[f.col]; if (it) nav(cardDest(it, rails[f.row - 2]?.style, rails[f.row - 2]?.id)); }
        return;
      }
      setFocus((cur) => {
        let { row, col } = cur;
        if (e.key === "ArrowDown") row = Math.min(row + 1, rowLens.length - 1);
        else if (e.key === "ArrowUp") row = Math.max(row - 1, 0);
        else if (e.key === "ArrowRight") col = col + 1;
        else if (e.key === "ArrowLeft") col = col - 1;
        col = Math.max(0, Math.min(col, (rowLens[row] || 1) - 1));
        return { row, col };
      });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [rails, rowLens, nav, hero0, home]);

  // vertical: slide the stack so the focused rail lands just inside the top of the
  // shelf. Measured from live rendered positions (robust to mixed rail heights) and
  // applied as a delta on the current transform, so the CSS transition animates it.
  useEffect(() => {
    const stack = stackRef.current;
    const shelf = stack?.parentElement;
    if (!stack || !shelf) return;
    if (focus.row < 2) { stack.style.transform = "translateY(0px)"; return; }
    const wrap = railWrapRefs.current[focus.row];
    if (!wrap) return;
    const curY = new DOMMatrixReadOnly(getComputedStyle(stack).transform).m42 || 0;
    const delta = wrap.getBoundingClientRect().top - (shelf.getBoundingClientRect().top + 10);
    stack.style.transform = `translateY(${curY - delta}px)`;
  }, [focus.row, rails.length]);

  // horizontal: centre the focused card within its rail (never scrolls the window)
  useEffect(() => {
    if (focus.row >= 2) centerX(cardRefs.current[`${focus.row}:${focus.col}`]);
  }, [focus]);

  const navFocused = focus.row === 0;
  const actFocused = focus.row === 1;

  return (
    <div className="fixed inset-0 overflow-hidden tv-ground text-white" style={{ fontFamily: "var(--font-sans)" }}>
      {/* ambient colour — a cheap gradient tinted by the title's palette (NO full-screen
          blurred image: a blur(44px) on a scaled full-frame photo was the single most
          expensive thing for the TV GPU, re-rasterised on every hero change). */}
      <div className="pointer-events-none absolute inset-0 transition-colors duration-700" style={{ background: `radial-gradient(75% 60% at 22% 28%, ${accentSoft}, transparent 60%)`, opacity: 0.5 }} />

      {/* sharp hero — ken-burns drift, held to the top-right so the left column stays clean */}
      {/* plain <Img> (no framer-motion): TvLibrary re-renders on every keypress, and running
          AnimatePresence/motion here each time was a real cost. A CSS fade on mount (keyed by
          the title id, which only changes on settle) gives the soft swap for free. */}
      <div className="absolute inset-0" style={{ maskImage: "linear-gradient(to bottom, #000 84%, transparent 100%)", WebkitMaskImage: "linear-gradient(to bottom, #000 84%, transparent 100%)" }}>
        {heroImg ? <Img key={"hero" + (hero?.id || "0")} loading="eager" decoding="async" src={heroImg} alt="" className="tv-fade absolute inset-0 h-full w-full object-cover object-[center_24%]" style={{ transform: "scale(1.05)" }} /> : null}
      </div>

      {/* cinematic grade — layered scrims + a dark vignette that tames even white artwork */}
      <div className="absolute inset-0" style={{ background: "linear-gradient(103deg, #050509 0%, rgba(5,5,9,0.9) 22%, rgba(5,5,9,0.42) 44%, rgba(5,5,9,0.08) 64%, transparent 80%)" }} />
      <div className="absolute inset-0" style={{ background: "linear-gradient(to top, #050509 32%, rgba(5,5,9,0.5) 48%, transparent 68%)" }} />
      <div className="absolute inset-0" style={{ background: "linear-gradient(to bottom, rgba(5,5,9,0.72) 0%, rgba(5,5,9,0.1) 11%, transparent 18%)" }} />
      <div className="pointer-events-none absolute inset-0" style={{ background: "radial-gradient(120% 115% at 64% 30%, transparent 8%, rgba(5,5,9,0.46) 52%, rgba(5,5,9,0.8) 100%)" }} />
      <div className="pointer-events-none absolute inset-0" style={{ background: "rgba(5,5,9,0.22)" }} />
      <div className="absolute inset-0" style={{ boxShadow: "inset 0 0 300px 90px rgba(0,0,0,0.78)" }} />

      {/* top bar */}
      <div className="absolute inset-x-0 top-0 z-30 flex items-center gap-8 px-16 pt-10">
        <div className="flex shrink-0 items-center gap-3.5">
          <LogoMark size={46} />
          <Wordmark className="text-[19px]" />
        </div>
        <TvNav focused={navFocused} col={focus.col} activeIdx={navIdx} />
      </div>

      {/* hero content — plain div + CSS fade (no framer-motion in the per-keypress path) */}
      <div key={"txt" + (hero?.id || "0")} className="tv-fade absolute left-16 top-[14%] z-20 flex max-w-[44%] flex-col">
          {hero && logoOk && !(String(hero.id).startsWith("fs-v-") && !hero.logo) ? (
            <Img loading="lazy" decoding="async" src={`/img?rk=${hero.id}&t=logo`} alt={hero.title} onError={() => setLogoOk(false)} className="max-h-[150px] max-w-[560px] object-contain object-left" style={{ filter: "drop-shadow(0 12px 44px rgba(0,0,0,0.92))" }} />
          ) : (
            <h1 className="font-display text-[64px] font-bold leading-[0.98] tracking-[-0.02em]" style={{ textShadow: "0 6px 44px rgba(0,0,0,0.95)", textWrap: "balance" as const }}>{hero?.title}</h1>
          )}
          <div className="mt-5 flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-[17px] font-semibold" style={{ color: "rgba(255,255,255,0.82)" }}>
            <span className="rounded-md px-2.5 py-1 text-[12px] font-bold uppercase tracking-[0.18em]" style={{ background: "var(--glass-panel)", boxShadow: "inset 0 0 0 1px var(--glass-line), inset 0 1px 0 rgba(255,255,255,0.16)" }}>{hero?.kind === "show" ? "Series" : String(hero?.id).startsWith("fs-v-") ? "Video" : "Film"}</span>
            {hero?.rating ? <><span className="opacity-25">·</span><span className="flex items-center gap-1.5" style={{ color: "var(--color-gold)" }}><svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor"><path d="m12 2 3.09 6.26L22 9.27l-5 4.87L18.18 21 12 17.27 5.82 21 7 14.14l-5-4.87 6.91-1.01z" /></svg>{hero.rating.toFixed(1)}</span></> : null}
            {hero?.year ? <><span className="opacity-25">·</span><span>{hero.year}</span></> : null}
            {hero?.duration ? <><span className="opacity-25">·</span><span>{runtime(hero.duration)}</span></> : null}
          </div>
          {hero?.summary ? <p className="clamp-2 mt-4 max-w-[560px] text-[17px] leading-relaxed" style={{ color: "rgba(255,255,255,0.66)" }}>{hero.summary}</p> : null}
          <div className="mt-6 flex items-center gap-4">
            {[{ l: "Play", play: true }, { l: "More Info", play: false }].map((b, i) => {
              const on = actFocused && focus.col === i;
              return (
                <span key={b.l} className="inline-flex items-center gap-2.5 rounded-full px-8 py-3.5 text-[18px] font-bold transition-all duration-300"
                  style={b.play
                    ? (on ? { background: "linear-gradient(135deg,#fff,#f2eeff)", color: "#000", transform: "scale(1.07)", boxShadow: `0 16px 54px ${accentSoft}` } : { background: "#fff", color: "#000" })
                    : (on ? { background: "rgba(255,255,255,0.28)", color: "#fff", transform: "scale(1.07)" } : { background: "var(--glass-panel)", boxShadow: "inset 0 0 0 1px var(--glass-line), inset 0 1px 0 rgba(255,255,255,0.16)", color: "#fff" })}>
                  {b.play ? <svg width="19" height="19" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg> : <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><circle cx="12" cy="12" r="9.5" /><path d="M12 11v5" strokeLinecap="round" /><circle cx="12" cy="7.6" r="1.1" fill="currentColor" stroke="none" /></svg>}
                  {b.l}
                </span>
              );
            })}
          </div>
      </div>

      {/* the styled shelf */}
      <div className="absolute inset-x-0 bottom-0 z-20 h-[33%] overflow-hidden [mask-image:linear-gradient(to_bottom,transparent,#000_7%,#000_93%,transparent)]">
        <div ref={stackRef} className="relative flex flex-col gap-9 px-16 pb-12 pt-4" style={{ transition: "transform 0.45s cubic-bezier(0.2,0.8,0.2,1)" }}>
          {rails.map((rail, ri) => {
            // Windowing: only the rows near the focused one mount their cards; the rest draw
            // a title + spacer. A keypress then builds/reconciles a handful of rows, not ~18.
            const focusRail = Math.max(0, focus.row - 2);
            const render = ri >= focusRail - 2 && ri <= focusRail + 4;
            return (
              <div key={rail.id || rail.title} ref={(el) => { railWrapRefs.current[ri + 2] = el; }}>
                <TvRail rail={rail} rowIndex={ri + 2} activeCol={focus.row === ri + 2 ? focus.col : -1} cardRefs={cardRefs} accent={accent} accentSoft={accentSoft} render={render} />
              </div>
            );
          })}
        </div>
      </div>

      <div className="absolute bottom-5 right-16 z-30 flex items-center gap-4 text-[15px] font-semibold" style={{ color: "rgba(255,255,255,0.38)" }}>
        <span>↑ ↓ ← →</span><span>·</span><span>Enter</span><span>·</span><span>Back</span>
      </div>
    </div>
  );
}
