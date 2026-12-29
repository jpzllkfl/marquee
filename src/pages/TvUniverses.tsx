import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { LogoMark, Wordmark } from "../components/Logo";
import { AnimatePresence, motion } from "framer-motion";
import { api } from "../lib/api";
import type { UniverseCard } from "../lib/api";
import { NAV, NAV_DEST, GRAIN, useDominantColor, TvNav } from "./tvkit";
import Img from "../components/Img";

/* MEGAPLEX · TV — the Universes wall. Wide cinematic franchise banners, each
   wearing its own logo + art; the room recolours to the focused saga.
   ↑ ↓ ← → move · Enter enters the universe · Back returns. */

const COLS = 3;
const CW = 576, CH = 324;        // 3 cards span the full 1920 width (px-16 gutters, gap-8)
const ROW_STEP = CH + 30;
const VISIBLE = 2;

export default function TvUniverses() {
  const nav = useNavigate();
  const { data } = useQuery({ queryKey: ["tvuniverses"], queryFn: () => api.universes() });
  const items: UniverseCard[] = data?.items ?? [];

  const grid = useMemo(() => {
    const rows: UniverseCard[][] = [];
    for (let i = 0; i < items.length; i += COLS) rows.push(items.slice(i, i + COLS));
    return rows;
  }, [items]);

  const [focus, setFocus] = useState({ row: 1, col: 0 });
  const focusRef = useRef(focus);
  focusRef.current = focus;

  const gridRow = focus.row - 1;
  const focused = focus.row >= 1 ? grid[gridRow]?.[focus.col] : undefined;
  const hero = focused || items[0];
  const heroImg = hero?.art || hero?.poster || "";
  const [cr, cg, cb] = useDominantColor(heroImg);
  const accentSoft = `rgba(${cr},${cg},${cb},0.55)`;

  const rowLens = useMemo(() => [NAV.length, ...grid.map((r) => r.length)], [grid]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const keys = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Enter", "Backspace", "Escape"];
      if (!keys.includes(e.key)) return;
      e.preventDefault();
      const f = focusRef.current;
      if (e.key === "Backspace" || e.key === "Escape") { nav("/tv"); return; }
      if (e.key === "Enter") {
        if (f.row === 0) nav(NAV_DEST[f.col]);
        else { const u = grid[f.row - 1]?.[f.col]; if (u) nav(`/tv/universe/${u.id}`); }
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
  }, [grid, rowLens, nav]);

  const navFocused = focus.row === 0;
  const scrollRows = Math.max(0, Math.min(gridRow - 1, Math.max(0, grid.length - VISIBLE)));

  return (
    <div className="fixed inset-0 overflow-hidden tv-ground text-white" style={{ fontFamily: "var(--font-sans)" }}>
      <AnimatePresence>
        <motion.div key={"amb" + (hero?.id || "0")} className="absolute -inset-[15%]"
          initial={{ opacity: 0 }} animate={{ opacity: 0.5 }} exit={{ opacity: 0 }} transition={{ duration: 1.1 }}>
          {heroImg ? <Img loading="lazy" decoding="async" src={heroImg} alt="" className="h-full w-full object-cover" style={{ filter: "blur(44px) saturate(1.6)", transform: "scale(1.25)" }} /> : null}
        </motion.div>
      </AnimatePresence>
      <div className="pointer-events-none absolute inset-0 transition-colors duration-700" style={{ background: `radial-gradient(75% 60% at 50% 16%, ${accentSoft}, transparent 62%)`, opacity: 0.4 }} />
      <div className="absolute inset-0" style={{ background: "linear-gradient(to bottom, rgba(5,5,9,0.9) 0%, rgba(5,5,9,0.55) 26%, rgba(5,5,9,0.75) 60%, #050509 100%)" }} />
      <div className="absolute inset-0" style={{ boxShadow: "inset 0 0 460px 120px rgba(0,0,0,0.8)" }} />
      <div className="pointer-events-none absolute inset-0 opacity-[0.06] mix-blend-overlay" style={{ backgroundImage: GRAIN, backgroundSize: "180px" }} />

      {/* top bar */}
      <div className="absolute inset-x-0 top-0 z-30 flex items-center gap-10 px-20 pt-11">
        <div className="flex items-center gap-3.5">
          <LogoMark size={48} />
          <Wordmark className="text-[20px]" />
        </div>
        <TvNav focused={navFocused} col={focus.col} activeIdx={3} />
      </div>

      <div className="absolute left-20 top-[13%] z-20">
        <div className="font-display text-[46px] font-bold tracking-tight">Universes</div>
        <div className="mt-1 text-[18px] font-semibold" style={{ color: "rgba(255,255,255,0.5)" }}>{items.length} sagas, chronologically bound</div>
      </div>

      {/* the wall */}
      <div className="absolute inset-x-0 bottom-0 z-20 h-[66%] overflow-hidden [mask-image:linear-gradient(to_bottom,transparent,#000_8%,#000_93%,transparent)]">
        <div className="flex flex-col gap-[30px] px-16 pt-5 pb-10" style={{ transform: `translateY(${-scrollRows * ROW_STEP}px)`, transition: "transform 0.42s cubic-bezier(0.2,0.8,0.2,1)" }}>
          {grid.map((row, ri) => (
            <div key={ri} className="flex gap-8">
              {row.map((u, ci) => {
                const on = focus.row === ri + 1 && focus.col === ci;
                const art = u.art || u.poster || "";
                return (
                  <div key={u.id} className="relative shrink-0 overflow-hidden rounded-[22px]"
                    style={{
                      width: CW, height: CH,
                      transform: on ? "scale(1.05) translateY(-10px)" : "scale(1)",
                      transition: "transform 0.36s cubic-bezier(0.22,0.9,0.24,1), box-shadow 0.36s ease, filter 0.36s ease, opacity 0.36s ease",
                      boxShadow: on ? `0 40px 88px ${accentSoft}, 0 22px 50px rgba(0,0,0,0.6)` : "0 18px 40px rgba(0,0,0,0.5)",
                      filter: on ? "brightness(1.05) saturate(1.05)" : "none",
                      zIndex: on ? 10 : 1,
                    }}>
                    {art ? <Img loading="lazy" decoding="async" src={art} alt="" className="absolute inset-0 h-full w-full object-cover" style={{ transform: on ? "scale(1.08)" : "scale(1)", transition: "transform 6s ease" }} /> : <div className="absolute inset-0" style={{ background: `linear-gradient(135deg, ${u.accent || "#333"}, #14141c)` }} />}
                    <div className="absolute inset-0" style={{ background: "linear-gradient(to top, rgba(5,5,9,0.94) 6%, rgba(5,5,9,0.35) 46%, rgba(5,5,9,0.12) 100%)" }} />
                    <div className="absolute inset-x-0 bottom-0 flex flex-col gap-2.5 p-7">
                      {u.logo ? (
                        <Img loading="lazy" decoding="async" src={u.logo} alt={u.name} className="max-h-[78px] max-w-[72%] object-contain object-left" style={{ filter: u.logoInvert ? "invert(1) drop-shadow(0 4px 14px rgba(0,0,0,0.8))" : "drop-shadow(0 6px 20px rgba(0,0,0,0.9))" }} />
                      ) : (
                        <div className="font-display text-[30px] font-bold leading-[0.95] tracking-tight" style={{ textShadow: "0 4px 22px rgba(0,0,0,0.9)" }}>{u.name}</div>
                      )}
                      <div className="flex items-center gap-2.5 text-[14.5px] font-semibold" style={{ color: "rgba(255,255,255,0.72)" }}>
                        <span>{u.count} titles</span>
                        {u.movieCount ? <><span className="opacity-30">·</span><span>{u.movieCount} films</span></> : null}
                        {u.showCount ? <><span className="opacity-30">·</span><span>{u.showCount} series</span></> : null}
                        {u.avgRating ? <><span className="opacity-30">·</span><span className="flex items-center gap-1" style={{ color: "var(--color-gold)" }}><svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="m12 2 3.09 6.26L22 9.27l-5 4.87L18.18 21 12 17.27 5.82 21 7 14.14l-5-4.87 6.91-1.01z" /></svg>{u.avgRating.toFixed(1)}</span></> : null}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      <div className="absolute bottom-6 right-20 z-30 flex items-center gap-4 text-[15px] font-semibold" style={{ color: "rgba(255,255,255,0.38)" }}>
        <span>↑ ↓ ← →</span><span>·</span><span>Enter</span><span>·</span><span>Back</span>
      </div>
    </div>
  );
}
