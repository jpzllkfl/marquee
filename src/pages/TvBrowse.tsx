import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { LogoMark, Wordmark } from "../components/Logo";
import { AnimatePresence, motion } from "framer-motion";
import { api, runtime } from "../lib/api";
import type { Item } from "../lib/api";
import { NAV, NAV_DEST, GRAIN, useDominantColor, TvNav } from "./tvkit";
import Img from "../components/Img";

/* MEGAPLEX · TV — a collection wall. The focused poster drives a living cinematic
   hero (same grade as the library rooms); the wall below scrolls under the remote.
   Reached by opening a Collection card from any library home.
   ↑ ↓ move a row · ← → move a poster · Enter opens · Back returns. */

const COLS = 8;
const PW = 206, PH = 309;
const ROW_STEP = PH + 30 + 30;
const VISIBLE = 2;

export default function TvBrowse() {
  const nav = useNavigate();
  const params = useParams();
  const id = params.id || "";

  const { data } = useQuery({ queryKey: ["tvcoll", id], queryFn: () => api.collection(id), enabled: !!id });
  const items: Item[] = useMemo(() => data?.items ?? [], [data]);
  const collTitle = data?.title || data?.name || "Collection";
  const collLogo = data?.logo;

  const grid = useMemo(() => {
    const rows: Item[][] = [];
    for (let i = 0; i < items.length; i += COLS) rows.push(items.slice(i, i + COLS));
    return rows;
  }, [items]);

  const [focus, setFocus] = useState({ row: 1, col: 0 });
  const focusRef = useRef(focus); focusRef.current = focus;

  const gridRow = focus.row - 1;
  const focused: Item | undefined = focus.row >= 1 ? grid[gridRow]?.[focus.col] : undefined;
  const hero = focused || items[0];
  const heroImg = hero?.art || hero?.poster || "";
  const [cr, cg, cb] = useDominantColor(heroImg);
  const accent = `rgb(${cr},${cg},${cb})`;
  const accentSoft = `rgba(${cr},${cg},${cb},0.55)`;

  const rowLens = useMemo(() => [NAV.length, ...grid.map((r) => r.length)], [grid]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const keys = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Enter", "Backspace", "Escape"];
      if (!keys.includes(e.key)) return;
      e.preventDefault();
      const f = focusRef.current;
      if (e.key === "Backspace" || e.key === "Escape") { nav(-1); return; }
      if (e.key === "Enter") {
        if (f.row === 0) nav(NAV_DEST[f.col]);
        else { const it = grid[f.row - 1]?.[f.col]; if (it) nav(`/tv/title/${it.id}`); }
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
          initial={{ opacity: 0 }} animate={{ opacity: 0.32 }} exit={{ opacity: 0 }} transition={{ duration: 1.1 }}>
          {heroImg ? <Img loading="lazy" decoding="async" src={heroImg} alt="" className="h-full w-full object-cover" style={{ filter: "blur(44px) saturate(1.45) brightness(0.62)", transform: "scale(1.3)" }} /> : null}
        </motion.div>
      </AnimatePresence>
      <div className="pointer-events-none absolute inset-0 transition-colors duration-700" style={{ background: `radial-gradient(70% 55% at 22% 30%, ${accentSoft}, transparent 58%)`, opacity: 0.42 }} />
      <div className="absolute inset-0" style={{ maskImage: "linear-gradient(to bottom, #000 44%, transparent 100%)", WebkitMaskImage: "linear-gradient(to bottom, #000 44%, transparent 100%)" }}>
        <AnimatePresence>
          <motion.div key={"hero" + (hero?.id || "0")} className="absolute inset-0"
            initial={{ opacity: 0, scale: 1.12, x: 10 }} animate={{ opacity: 1, scale: 1.055, x: -10 }} exit={{ opacity: 0 }}
            transition={{ opacity: { duration: 0.9 }, scale: { duration: 22, ease: "linear" }, x: { duration: 22, ease: "linear" } }}>
            {heroImg ? <Img loading="lazy" decoding="async" src={heroImg} alt="" className="h-full w-full object-cover object-[center_24%]" /> : null}
          </motion.div>
        </AnimatePresence>
      </div>
      <div className="absolute inset-0" style={{ background: "linear-gradient(103deg, #050509 0%, rgba(5,5,9,0.9) 22%, rgba(5,5,9,0.42) 44%, rgba(5,5,9,0.08) 64%, transparent 80%)" }} />
      <div className="absolute inset-0" style={{ background: "linear-gradient(to top, #050509 44%, rgba(5,5,9,0.5) 56%, transparent 72%)" }} />
      <div className="pointer-events-none absolute inset-0" style={{ background: "radial-gradient(120% 115% at 64% 28%, transparent 8%, rgba(5,5,9,0.46) 52%, rgba(5,5,9,0.8) 100%)" }} />
      <div className="pointer-events-none absolute inset-0" style={{ background: "rgba(5,5,9,0.22)" }} />
      <div className="absolute inset-0" style={{ boxShadow: "inset 0 0 520px 160px rgba(0,0,0,0.8)" }} />
      <div className="pointer-events-none absolute inset-0 opacity-[0.055] mix-blend-overlay" style={{ backgroundImage: GRAIN, backgroundSize: "180px" }} />

      {/* top bar */}
      <div className="absolute inset-x-0 top-0 z-30 flex items-center gap-8 px-16 pt-10">
        <div className="flex shrink-0 items-center gap-3.5">
          <LogoMark size={46} /><Wordmark className="text-[19px]" />
        </div>
        <TvNav focused={navFocused} col={focus.col} activeIdx={-1} />
      </div>

      {/* collection hero */}
      <AnimatePresence mode="wait">
        <motion.div key={"ch" + id} className="absolute left-16 top-[14%] z-20 flex max-w-[42%] flex-col"
          initial={{ opacity: 0, y: 22 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }}>
          {collLogo ? (
            <Img loading="lazy" decoding="async" src={collLogo} alt={collTitle} className="max-h-[128px] max-w-[460px] object-contain object-left" style={{ filter: "drop-shadow(0 12px 44px rgba(0,0,0,0.92))" }} />
          ) : (
            <h1 className="font-display text-[56px] font-bold leading-[0.98] tracking-[-0.02em]" style={{ textShadow: "0 6px 44px rgba(0,0,0,0.95)" }}>{collTitle}</h1>
          )}
          <div className="mt-5 flex items-center gap-x-3 text-[17px] font-semibold" style={{ color: "rgba(255,255,255,0.82)" }}>
            <span className="rounded-md px-2.5 py-1 text-[12px] font-bold uppercase tracking-[0.18em]" style={{ background: "var(--glass-panel)", boxShadow: "inset 0 0 0 1px var(--glass-line), inset 0 1px 0 rgba(255,255,255,0.16)" }}>Collection</span>
            <span className="opacity-25">·</span><span>{items.length} titles</span>
            {data?.totalRuntime ? <><span className="opacity-25">·</span><span>{runtime(data.totalRuntime)}</span></> : null}
          </div>
          {focused ? <div className="mt-4 text-[16px] font-semibold" style={{ color: "rgba(255,255,255,0.6)" }}>{focused.title}{focused.year ? ` · ${focused.year}` : ""}</div> : null}
        </motion.div>
      </AnimatePresence>

      {/* the wall */}
      <div className="absolute inset-x-0 bottom-0 z-20 h-[54%] overflow-hidden [mask-image:linear-gradient(to_bottom,transparent,#000_9%,#000_92%,transparent)]">
        <div className="flex flex-col gap-[30px] px-14 pt-4 pb-10" style={{ transform: `translateY(${-scrollRows * ROW_STEP}px)`, transition: "transform 0.42s cubic-bezier(0.2,0.8,0.2,1)" }}>
          {grid.map((row, ri) => (
            <div key={ri} className="flex gap-[22px] pt-3.5">
              {row.map((it, ci) => {
                const on = focus.row === ri + 1 && focus.col === ci;
                return (
                  <div key={it.id} className="flex shrink-0 flex-col gap-2.5" style={{ width: PW }}>
                    <div className="relative overflow-hidden rounded-[18px]" style={{
                      width: PW, height: PH,
                      transform: on ? "scale(1.12) translateY(-16px)" : "scale(1)",
                      transition: "transform 0.36s cubic-bezier(0.22,0.9,0.24,1), box-shadow 0.36s ease, filter 0.36s ease",
                      boxShadow: on ? `0 38px 82px ${accentSoft}, 0 20px 48px rgba(0,0,0,0.6)` : "0 16px 36px rgba(0,0,0,0.5)",
                      filter: on ? "brightness(1.06) saturate(1.05)" : "none",
                      zIndex: on ? 10 : 1,
                    }}>
                      {it.poster ? <Img loading="lazy" decoding="async" src={it.poster} alt="" className="h-full w-full object-cover" /> : it.art ? <Img loading="lazy" decoding="async" src={it.art} alt="" className="h-full w-full object-cover" /> : <div className="grid h-full w-full place-items-center px-3 text-center text-[13px] font-semibold" style={{ background: "#14141c", color: "rgba(255,255,255,0.5)" }}>{it.title}</div>}
                      {it.progress ? <div className="absolute inset-x-0 bottom-0 h-1.5 bg-black/40"><div className="h-full" style={{ width: `${it.progress}%`, background: accent }} /></div> : null}
                      {on ? <motion.div key={"sweep" + it.id} className="pointer-events-none absolute inset-0" initial={{ x: "-120%" }} animate={{ x: "120%" }} transition={{ duration: 0.9, ease: "easeInOut" }} style={{ background: "linear-gradient(105deg, transparent 35%, rgba(255,255,255,0.22) 50%, transparent 65%)" }} /> : null}
                    </div>
                    <div className="h-[18px] truncate px-1 text-[13px] font-semibold transition-opacity duration-300" style={{ color: "#fff", opacity: on ? 1 : 0 }}>{it.title}</div>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      <div className="absolute bottom-6 right-16 z-30 flex items-center gap-4 text-[15px] font-semibold" style={{ color: "rgba(255,255,255,0.38)" }}>
        <span>↑ ↓ ← →</span><span>·</span><span>Enter</span><span>·</span><span>Back</span>
      </div>
    </div>
  );
}
