import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { LogoMark, Wordmark } from "../components/Logo";
import { api } from "../lib/api";
import { NAV, NAV_DEST, GRAIN, useDominantColor, TvNav, TV_LIBS } from "./tvkit";
import { useLibraries } from "../lib/libraries";
import Img from "../components/Img";

/* MEGAPLEX · TV — the Libraries picker (the 10-foot version of the app's
   "Libraries" menu). A wall of library tiles; Enter opens that library's home.
   ↑ ↓ ← → move · Enter opens · Back → Home. */

const COLS = 4;
const CW = 430, CH = 242;          // 4 tiles span the full width (px-16, gap-6)

function LibTile({ kind, label, on, accentSoft }: { kind: string; label: string; on: boolean; accentSoft: string }) {
  const { data } = useQuery({ queryKey: ["tvlibtile", kind], queryFn: () => api.library(kind, { sort: "random", size: 1 }), staleTime: 300_000 });
  const it = data?.items?.[0];
  const art = it ? (it.art || `/img?rk=${it.id}&t=art`) : "";
  return (
    <div className="relative shrink-0 overflow-hidden rounded-[22px]" style={{
      width: CW, height: CH,
      transform: on ? "scale(1.05) translateY(-10px)" : "scale(1)",
      transition: "transform 0.36s cubic-bezier(0.22,0.9,0.24,1), box-shadow 0.36s ease, filter 0.36s ease",
      boxShadow: on ? `0 40px 88px ${accentSoft}, 0 22px 50px rgba(0,0,0,0.6)` : "0 18px 40px rgba(0,0,0,0.5)",
      filter: on ? "brightness(1.05) saturate(1.05)" : "none",
      zIndex: on ? 10 : 1, background: "linear-gradient(160deg,#1d1a30,#100f1a)",
    }}>
      {art ? <Img loading="lazy" decoding="async" src={art} alt="" className="absolute inset-0 h-full w-full object-cover" style={{ transform: on ? "scale(1.07)" : "scale(1)", transition: "transform 6s ease" }} /> : null}
      <div className="absolute inset-0" style={{ background: "linear-gradient(to top, rgba(5,5,9,0.92) 8%, rgba(5,5,9,0.3) 55%, rgba(5,5,9,0.1) 100%)" }} />
      <div className="absolute inset-x-0 bottom-0 p-6">
        <div className="font-display text-[30px] font-bold tracking-tight" style={{ textShadow: "0 4px 20px rgba(0,0,0,0.9)" }}>{label}</div>
      </div>
    </div>
  );
}

export default function TvLibraries() {
  const nav = useNavigate();
  // A server on its own library says which built-in libraries have no folder yet (those are
  // left out), and a library the owner added in Settings is listed after the built-in ones.
  const mine = useLibraries();
  const items = useMemo(() => {
    const empty = new Set(mine.filter((m) => m.empty).map((m) => m.kind));
    const built = TV_LIBS.filter((l) => !empty.has(l.kind === "kids" ? "kidsmovies" : l.kind));
    const added = mine.filter((m) => m.custom && !m.empty).map((m) => ({ kind: m.kind, label: m.name }));
    const all = [...built, ...added];
    return all.length ? all : TV_LIBS;
  }, [mine]);

  const grid = useMemo(() => {
    const rows: typeof items[] = [];
    for (let i = 0; i < items.length; i += COLS) rows.push(items.slice(i, i + COLS));
    return rows;
  }, [items]);

  const [focus, setFocus] = useState({ row: 1, col: 0 });
  const focusRef = useRef(focus); focusRef.current = focus;

  // hero art follows the focused library (one random backdrop from it)
  const focused = focus.row >= 1 ? grid[focus.row - 1]?.[focus.col] : undefined;
  const { data: heroData } = useQuery({ queryKey: ["tvlibtile", focused?.kind], queryFn: () => api.library(focused!.kind, { sort: "random", size: 1 }), enabled: !!focused, staleTime: 300_000 });
  const heroImg = heroData?.items?.[0]?.art || "";
  const [cr, cg, cb] = useDominantColor(heroImg);
  const accentSoft = `rgba(${cr},${cg},${cb},0.5)`;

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
        else { const l = grid[f.row - 1]?.[f.col]; if (l) nav(`/tv/lib/${l.kind}`); }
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

  return (
    <div className="fixed inset-0 overflow-hidden tv-ground text-white" style={{ fontFamily: "var(--font-sans)" }}>
      <div className="pointer-events-none absolute inset-0 transition-colors duration-700" style={{ background: `radial-gradient(75% 60% at 50% 16%, ${accentSoft}, transparent 62%)`, opacity: 0.4 }} />
      <div className="absolute inset-0" style={{ background: "linear-gradient(to bottom, rgba(5,5,9,0.92) 0%, rgba(5,5,9,0.72) 30%, #050509 100%)" }} />
      <div className="absolute inset-0" style={{ boxShadow: "inset 0 0 460px 120px rgba(0,0,0,0.8)" }} />
      <div className="pointer-events-none absolute inset-0 opacity-[0.06] mix-blend-overlay" style={{ backgroundImage: GRAIN, backgroundSize: "180px" }} />

      {/* top bar */}
      <div className="absolute inset-x-0 top-0 z-30 flex items-center gap-8 px-16 pt-10">
        <div className="flex shrink-0 items-center gap-3.5"><LogoMark size={46} /><Wordmark className="text-[19px]" /></div>
        <TvNav focused={navFocused} col={focus.col} activeIdx={0} />
      </div>

      <div className="absolute left-16 top-[13%] z-20">
        <div className="font-display text-[46px] font-bold tracking-tight">Libraries</div>
        <div className="mt-1 text-[18px] font-semibold" style={{ color: "rgba(255,255,255,0.5)" }}>Pick a library to browse</div>
      </div>

      <div className="absolute inset-x-0 bottom-0 z-20 h-[62%] overflow-hidden [mask-image:linear-gradient(to_bottom,transparent,#000_7%,#000_94%,transparent)]">
        <div className="flex flex-col gap-7 px-16 pt-5 pb-10">
          {grid.map((row, ri) => (
            <div key={ri} className="flex gap-6">
              {row.map((l, ci) => (
                <LibTile key={l.kind} kind={l.kind} label={l.label} on={focus.row === ri + 1 && focus.col === ci} accentSoft={accentSoft} />
              ))}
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
