import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { LogoMark, Wordmark } from "../components/Logo";
import { api } from "../lib/api";
import type { Item } from "../lib/api";
import { NAV, NAV_DEST, GRAIN, useDominantColor, TvNav } from "./tvkit";
import Img from "../components/Img";

/* MEGAPLEX · TV — search. An on-screen keyboard drives an instant title search
   across the whole catalog; results fill the right pane and recolour the room.
   ← → move · at the right edge of the keyboard you cross into results · Enter
   types / opens · Back returns. Physical keyboards type directly too. */

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789".split("");
const KROWS: string[][] = [];
for (let i = 0; i < LETTERS.length; i += 6) KROWS.push(LETTERS.slice(i, i + 6));
const ACTIONS = ["space", "del", "clear"]; // final keyboard row
const KB_ROWS = KROWS.length + 1; // + action row
const RCOLS = 7;
const PW = 178, PH = 267;
const ROW_STEP = PH + 30 + 30;

export default function TvSearch() {
  const nav = useNavigate();
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  useEffect(() => { const t = setTimeout(() => setDebounced(q), 220); return () => clearTimeout(t); }, [q]);

  const { data } = useQuery({ queryKey: ["tvsearch", debounced], queryFn: () => api.search(debounced), enabled: debounced.trim().length > 0 });
  const results: Item[] = debounced.trim() ? (data?.items ?? []) : [];

  const grid = useMemo(() => {
    const rows: Item[][] = [];
    for (let i = 0; i < results.length; i += RCOLS) rows.push(results.slice(i, i + RCOLS));
    return rows;
  }, [results]);

  // focus zones: "nav" | "keys" | "results"
  const [focus, setFocus] = useState<{ zone: "nav" | "keys" | "results"; row: number; col: number }>({ zone: "keys", row: 0, col: 0 });
  const focusRef = useRef(focus);
  focusRef.current = focus;

  const focused = focus.zone === "results" ? grid[focus.row]?.[focus.col] : results[0];
  const heroImg = focused?.art || focused?.poster || "";
  const [cr, cg, cb] = useDominantColor(heroImg);
  const accent = `rgb(${cr},${cg},${cb})`;
  const accentSoft = `rgba(${cr},${cg},${cb},0.5)`;

  const keyLabel = (r: number, c: number) => (r < KROWS.length ? KROWS[r][c] : ACTIONS[c]);
  const keyRowLen = (r: number) => (r < KROWS.length ? KROWS[r].length : ACTIONS.length);

  const pressKey = (label?: string) => {
    if (!label) return;
    if (label === "space") setQ((s) => s + " ");
    else if (label === "del") setQ((s) => s.slice(0, -1));
    else if (label === "clear") setQ("");
    else setQ((s) => (s + label).slice(0, 40));
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // physical typing
      if (e.key.length === 1 && /[a-z0-9 ]/i.test(e.key)) { e.preventDefault(); setQ((s) => (s + e.key.toUpperCase()).slice(0, 40)); return; }
      if (e.key === "Backspace") { e.preventDefault(); setQ((s) => s.slice(0, -1)); return; }
      if (e.key === "Escape") { e.preventDefault(); nav("/tv"); return; }
      const keys = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Enter"];
      if (!keys.includes(e.key)) return;
      e.preventDefault();
      const f = focusRef.current;

      if (e.key === "Enter") {
        if (f.zone === "nav") nav(NAV_DEST[f.col]);
        else if (f.zone === "keys") pressKey(keyLabel(f.row, f.col));
        else { const it = grid[f.row]?.[f.col]; if (it) nav(`/tv/title/${it.id}`); }
        return;
      }

      setFocus((cur) => {
        let { zone, row, col } = cur;
        if (zone === "nav") {
          if (e.key === "ArrowLeft") col = Math.max(0, col - 1);
          else if (e.key === "ArrowRight") col = Math.min(NAV.length - 1, col + 1);
          else if (e.key === "ArrowDown") { zone = "keys"; row = 0; col = 0; }
          return { zone, row, col };
        }
        if (zone === "keys") {
          if (e.key === "ArrowUp") { if (row === 0) { return { zone: "nav", row: 0, col: 0 }; } row = row - 1; }
          else if (e.key === "ArrowDown") row = Math.min(KB_ROWS - 1, row + 1);
          else if (e.key === "ArrowLeft") col = col - 1;
          else if (e.key === "ArrowRight") col = col + 1;
          if (col > keyRowLen(row) - 1) { // cross into results
            if (grid.length) return { zone: "results", row: Math.min(row, grid.length - 1), col: 0 };
            col = keyRowLen(row) - 1;
          }
          col = Math.max(0, Math.min(col, keyRowLen(row) - 1));
          return { zone, row, col };
        }
        // results
        if (e.key === "ArrowUp") { if (row === 0) return { zone: "nav", row: 0, col: 0 }; row = row - 1; }
        else if (e.key === "ArrowDown") row = Math.min(grid.length - 1, row + 1);
        else if (e.key === "ArrowLeft") { if (col === 0) return { zone: "keys", row: Math.min(row, KB_ROWS - 1), col: keyRowLen(Math.min(row, KB_ROWS - 1)) - 1 }; col = col - 1; }
        else if (e.key === "ArrowRight") col = col + 1;
        col = Math.max(0, Math.min(col, (grid[row]?.length || 1) - 1));
        return { zone, row, col };
      });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [grid, nav]);

  const scrollRows = focus.zone === "results" ? Math.max(0, Math.min(focus.row - 1, Math.max(0, grid.length - 2))) : 0;

  return (
    <div className="fixed inset-0 overflow-hidden tv-ground text-white" style={{ fontFamily: "var(--font-sans)" }}>
      <div className="pointer-events-none absolute inset-0 transition-colors duration-700" style={{ background: `radial-gradient(60% 60% at 70% 30%, ${accentSoft}, transparent 62%)`, opacity: heroImg ? 0.5 : 0 }} />
      {heroImg ? <div className="absolute -inset-[15%]" style={{ opacity: 0.28 }}><Img loading="lazy" decoding="async" src={heroImg} alt="" className="h-full w-full object-cover" style={{ filter: "blur(44px) saturate(1.6)", transform: "scale(1.25)" }} /></div> : null}
      <div className="absolute inset-0" style={{ background: "linear-gradient(to right, rgba(5,5,9,0.96) 0%, rgba(5,5,9,0.8) 34%, rgba(5,5,9,0.55) 100%)" }} />
      <div className="absolute inset-0" style={{ boxShadow: "inset 0 0 460px 120px rgba(0,0,0,0.8)" }} />
      <div className="pointer-events-none absolute inset-0 opacity-[0.06] mix-blend-overlay" style={{ backgroundImage: GRAIN, backgroundSize: "180px" }} />

      {/* top bar */}
      <div className="absolute inset-x-0 top-0 z-30 flex items-center gap-10 px-16 pt-11">
        <div className="flex items-center gap-3.5">
          <LogoMark size={48} />
          <Wordmark className="text-[20px]" />
        </div>
        <TvNav focused={focus.zone === "nav"} col={focus.col} activeIdx={4} />
      </div>

      {/* left: query + keyboard */}
      <div className="absolute left-16 top-[17%] z-20 w-[360px]">
        <div className="mb-5 flex h-[64px] items-center gap-3 rounded-2xl px-5 text-[26px] font-semibold" style={{ background: "var(--glass-panel)", boxShadow: "inset 0 0 0 1px var(--glass-line), inset 0 1px 0 rgba(255,255,255,0.16)" }}>
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.5)" strokeWidth="2.2"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.2-3.2" strokeLinecap="round" /></svg>
          <span className="truncate">{q || <span style={{ color: "rgba(255,255,255,0.32)" }}>Search…</span>}</span>
          <span className="ml-auto h-7 w-[3px] animate-pulse rounded" style={{ background: accent }} />
        </div>
        <div className="flex flex-col gap-2.5">
          {KROWS.map((krow, ri) => (
            <div key={ri} className="flex gap-2.5">
              {krow.map((ch, ci) => {
                const on = focus.zone === "keys" && focus.row === ri && focus.col === ci;
                return (
                  <div key={ch} className="grid h-[52px] flex-1 place-items-center rounded-xl text-[21px] font-bold transition-all duration-150"
                    style={on ? { background: "#fff", color: "#000", transform: "scale(1.12)", boxShadow: `0 10px 28px ${accentSoft}` } : { background: "var(--glass-panel)", boxShadow: "inset 0 0 0 1px var(--glass-line), inset 0 1px 0 rgba(255,255,255,0.16)", color: "rgba(255,255,255,0.86)" }}>{ch}</div>
                );
              })}
            </div>
          ))}
          <div className="flex gap-2.5">
            {ACTIONS.map((a, ci) => {
              const on = focus.zone === "keys" && focus.row === KROWS.length && focus.col === ci;
              const label = a === "space" ? "Space" : a === "del" ? "⌫ Delete" : "Clear";
              return (
                <div key={a} className="grid h-[52px] flex-1 place-items-center rounded-xl text-[15px] font-bold transition-all duration-150"
                  style={on ? { background: "#fff", color: "#000", transform: "scale(1.08)", boxShadow: `0 10px 28px ${accentSoft}` } : { background: "var(--glass-panel)", boxShadow: "inset 0 0 0 1px var(--glass-line), inset 0 1px 0 rgba(255,255,255,0.16)", color: "rgba(255,255,255,0.78)" }}>{label}</div>
              );
            })}
          </div>
        </div>
      </div>

      {/* right: results */}
      <div className="absolute bottom-0 right-0 top-[15%] z-20 left-[440px] overflow-hidden [mask-image:linear-gradient(to_bottom,transparent,#000_5%,#000_93%,transparent)]">
        {!debounced.trim() ? (
          <div className="flex h-full flex-col items-center justify-center gap-4" style={{ color: "rgba(255,255,255,0.3)" }}>
            <svg width="72" height="72" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.2-3.2" strokeLinecap="round" /></svg>
            <div className="text-[22px] font-semibold">Search your whole library</div>
          </div>
        ) : results.length === 0 ? (
          <div className="flex h-full items-center justify-center text-[22px] font-semibold" style={{ color: "rgba(255,255,255,0.4)" }}>No titles match “{debounced}”.</div>
        ) : (
          <div className="flex flex-col gap-[30px] pr-16 pt-4 pb-10" style={{ transform: `translateY(${-scrollRows * ROW_STEP}px)`, transition: "transform 0.4s cubic-bezier(0.2,0.8,0.2,1)" }}>
            {grid.map((row, ri) => (
              <div key={ri} className="flex gap-6 pt-3.5">
                {row.map((it, ci) => {
                  const on = focus.zone === "results" && focus.row === ri && focus.col === ci;
                  return (
                    <div key={it.id} className="flex shrink-0 flex-col gap-2.5" style={{ width: PW }}>
                      <div className="relative overflow-hidden rounded-[18px]"
                        style={{
                          width: PW, height: PH,
                          transform: on ? "scale(1.12) translateY(-16px)" : "scale(1)",
                          transition: "transform 0.36s cubic-bezier(0.22,0.9,0.24,1), box-shadow 0.36s ease, filter 0.36s ease",
                          boxShadow: on ? `0 38px 82px ${accentSoft}, 0 20px 48px rgba(0,0,0,0.6)` : "0 16px 36px rgba(0,0,0,0.5)",
                          filter: on ? "brightness(1.07) saturate(1.06)" : "none",
                          zIndex: on ? 10 : 1,
                        }}>
                        {it.poster ? <Img loading="lazy" decoding="async" src={it.poster} alt="" className="h-full w-full object-cover" /> : it.art ? <Img loading="lazy" decoding="async" src={it.art} alt="" className="h-full w-full object-cover" /> : <div className="grid h-full w-full place-items-center px-3 text-center text-[13px] font-semibold" style={{ background: "#14141c", color: "rgba(255,255,255,0.5)" }}>{it.title}</div>}
                      </div>
                      <div className="h-[18px] truncate px-1 text-[13px] font-semibold transition-opacity duration-300" style={{ color: "#fff", opacity: on ? 1 : 0 }}>{it.title}</div>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="absolute bottom-6 right-16 z-30 flex items-center gap-4 text-[15px] font-semibold" style={{ color: "rgba(255,255,255,0.38)" }}>
        <span>↑ ↓ ← →</span><span>·</span><span>Enter</span><span>·</span><span>Back</span>
      </div>
    </div>
  );
}
