import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { LogoMark, Wordmark } from "../components/Logo";
import { AnimatePresence, motion } from "framer-motion";
import { api } from "../lib/api";
import type { LiveChannel, LiveProgram } from "../lib/api";
import { NAV, NAV_DEST, GRAIN, useDominantColor, TvNav } from "./tvkit";
import Img from "../components/Img";

/* MEGAPLEX · LIVE — personal 24/7 channels from your own library, with a real
   EPG guide, a now-line and join-in-progress playback. No tuner, no ads.
   ↑ ↓ change channel · ← → scan the schedule · Enter watches live · Back returns. */

const LABEL_W = 214;
const PPM = 8;                 // px per minute
const BACK_MIN = 20, FWD_MIN = 190;
const ROW_H = 84;
const GAP = 12;                // vertical gap between channel rows
const VIS = 5;                 // channel rows visible before the guide scrolls
const VIEWPORT_H = VIS * ROW_H + (VIS - 1) * GAP;
const fmtClock = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
const fmtLeft = (min: number) => (min >= 60 ? `${Math.floor(min / 60)}h ${min % 60}m` : `${min}m`);

export default function TvLive() {
  const nav = useNavigate();
  const anchor = useMemo(() => Date.now(), []);
  const WSTART = anchor - BACK_MIN * 60000;
  const WEND = anchor + FWD_MIN * 60000;
  const TIMELINE_W = (FWD_MIN + BACK_MIN) * PPM;

  const { data } = useQuery({
    queryKey: ["liveguide", anchor],
    queryFn: () => api.liveGuide(WSTART, WEND),
    refetchInterval: 60000,
  });
  const channels: LiveChannel[] = data?.channels ?? [];

  const [now, setNow] = useState(Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 15000); return () => clearInterval(id); }, []);

  const liveIndex = (ch?: LiveChannel) => {
    const ps = ch?.programs ?? [];
    const i = ps.findIndex((p) => p.start <= now && now < p.end);
    return i < 0 ? 0 : i;
  };

  // focus: row -1 = top nav, row >=0 = channel; col = program index in that row
  const [focus, setFocus] = useState({ row: 0, col: 0 });
  const focusRef = useRef(focus);
  focusRef.current = focus;

  // keep col valid as channels load
  useEffect(() => { if (channels.length && focusRef.current.row >= 0) setFocus((f) => ({ row: Math.min(f.row, channels.length - 1), col: liveIndex(channels[Math.min(f.row, channels.length - 1)]) })); /* eslint-disable-next-line */ }, [channels.length]);

  const ch = focus.row >= 0 ? channels[focus.row] : undefined;
  const prog: LiveProgram | undefined = ch?.programs?.[focus.col];
  const isLiveProg = !!prog && prog.start <= now && now < prog.end;
  const heroImg = prog?.art || prog?.poster || "";
  const [cr, cg, cb] = useDominantColor(heroImg);
  const accentSoft = `rgba(${cr},${cg},${cb},0.5)`;
  const [logoOk, setLogoOk] = useState(true);
  useEffect(() => { setLogoOk(true); }, [prog?.rk]);

  const watchLive = (c?: LiveChannel) => {
    if (!c?.programs) return;
    const t = Date.now();
    const lp = c.programs.find((p) => p.start <= t && t < p.end) || c.programs[0];
    if (!lp) return;
    const off = Math.max(0, Math.floor((t - lp.start) / 1000));
    nav(`/watch/${lp.rk}?t=${off}&live=1&ch=${c.id}`);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const keys = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Enter", "Backspace", "Escape"];
      if (!keys.includes(e.key)) return;
      e.preventDefault();
      const f = focusRef.current;
      if (e.key === "Backspace" || e.key === "Escape") { nav("/tv"); return; }
      if (e.key === "Enter") {
        if (f.row < 0) nav(NAV_DEST[f.col]);
        else watchLive(channels[f.row]);
        return;
      }
      setFocus((cur) => {
        let { row, col } = cur;
        if (row < 0) {
          if (e.key === "ArrowLeft") col = Math.max(0, col - 1);
          else if (e.key === "ArrowRight") col = Math.min(NAV.length - 1, col + 1);
          else if (e.key === "ArrowDown") { row = 0; col = liveIndex(channels[0]); }
          return { row, col };
        }
        if (e.key === "ArrowUp") { if (row === 0) return { row: -1, col: 2 }; row = row - 1; col = liveIndex(channels[row]); }
        else if (e.key === "ArrowDown") { row = Math.min(channels.length - 1, row + 1); col = liveIndex(channels[row]); }
        else if (e.key === "ArrowLeft") col = Math.max(0, col - 1);
        else if (e.key === "ArrowRight") col = Math.min((channels[row]?.programs?.length || 1) - 1, col + 1);
        return { row, col };
      });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [channels, nav, now]);

  const nowX = LABEL_W + ((now - WSTART) / 60000) * PPM;
  const ticks: number[] = [];
  for (let t = Math.ceil(WSTART / (30 * 60000)) * 30 * 60000; t < WEND; t += 30 * 60000) ticks.push(t);

  const navFocused = focus.row < 0;
  // Keep the focused channel in view: scroll the guide vertically once focus passes
  // the middle of the visible window, clamped so we never over-scroll past the end.
  const vScroll = Math.max(0, Math.min(Math.max(0, focus.row - 2), Math.max(0, channels.length - VIS)));
  const progLeftMin = isLiveProg ? Math.round((now - (prog?.start ?? now)) / 60000) : 0;
  const progPct = prog ? Math.min(100, Math.max(0, ((now - prog.start) / (prog.end - prog.start)) * 100)) : 0;

  return (
    <div className="fixed inset-0 overflow-hidden tv-ground text-white" style={{ fontFamily: "var(--font-sans)" }}>
      {/* ambient */}
      <AnimatePresence>
        <motion.div key={"amb" + (prog?.rk || "0")} className="absolute -inset-[15%]"
          initial={{ opacity: 0 }} animate={{ opacity: 0.42 }} exit={{ opacity: 0 }} transition={{ duration: 1 }}>
          {heroImg ? <Img loading="lazy" decoding="async" src={heroImg} alt="" className="h-full w-full object-cover" style={{ filter: "blur(44px) saturate(1.6)", transform: "scale(1.25)" }} /> : null}
        </motion.div>
      </AnimatePresence>
      {/* sharp hero art on the right */}
      <div className="absolute inset-y-0 right-0 w-[54%]" style={{ maskImage: "linear-gradient(to left, #000 30%, transparent 100%)" }}>
        <AnimatePresence>
          <motion.div key={"h" + (prog?.rk || "0")} className="absolute inset-0"
            initial={{ opacity: 0, scale: 1.06 }} animate={{ opacity: 0.9, scale: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.7 }}>
            {heroImg ? <Img loading="lazy" decoding="async" src={heroImg} alt="" className="h-full w-full object-cover object-[center_28%]" /> : null}
          </motion.div>
        </AnimatePresence>
      </div>
      <div className="absolute inset-0" style={{ background: "linear-gradient(100deg, rgba(5,5,9,0.97) 0%, rgba(5,5,9,0.82) 34%, rgba(5,5,9,0.4) 56%, transparent 78%)" }} />
      <div className="absolute inset-0" style={{ background: "linear-gradient(to top, #050509 44%, rgba(5,5,9,0.5) 66%, transparent 82%)" }} />
      <div className="pointer-events-none absolute inset-0 transition-colors duration-700" style={{ background: `radial-gradient(60% 55% at 26% 30%, ${accentSoft}, transparent 66%)`, opacity: 0.4 }} />
      <div className="absolute inset-0" style={{ boxShadow: "inset 0 0 460px 120px rgba(0,0,0,0.8)" }} />
      <div className="pointer-events-none absolute inset-0 opacity-[0.06] mix-blend-overlay" style={{ backgroundImage: GRAIN, backgroundSize: "180px" }} />

      {/* top bar */}
      <div className="absolute inset-x-0 top-0 z-30 flex items-center gap-10 px-16 pt-10">
        <div className="flex shrink-0 items-center gap-3.5">
          <LogoMark size={48} />
          <Wordmark className="text-[20px]" />
        </div>
        <TvNav focused={navFocused} col={focus.col} activeIdx={2} />
      </div>

      {/* hero — the focused channel's programme */}
      {prog && ch ? (
        <AnimatePresence mode="wait">
          <motion.div key={"txt" + prog.rk + ch.id} className="absolute left-16 top-[15%] z-20 flex max-w-[45%] flex-col"
            initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} transition={{ duration: 0.45 }}>
            <div className="mb-4 flex items-center gap-3 text-[16px] font-bold">
              <span className="grid h-9 min-w-9 place-items-center rounded-lg px-2 text-[15px] tabular-nums" style={{ background: ch.accent, color: "#0b0b0f" }}>{ch.num}</span>
              <span className="tracking-tight" style={{ color: "rgba(255,255,255,0.92)" }}>{ch.name}</span>
              {isLiveProg ? (
                <span className="flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-black uppercase tracking-[0.14em]" style={{ background: "rgba(226,54,54,0.16)", color: "#ff5a5a" }}>
                  <span className="h-2 w-2 animate-pulse rounded-full" style={{ background: "#ff3b3b" }} />Live
                </span>
              ) : (
                <span className="rounded-full px-2.5 py-1 text-[11.5px] font-bold uppercase tracking-[0.14em]" style={{ background: "var(--glass-panel)", boxShadow: "inset 0 0 0 1px var(--glass-line), inset 0 1px 0 rgba(255,255,255,0.16)", color: "rgba(255,255,255,0.8)" }}>{fmtClock(prog.start)}</span>
              )}
            </div>
            {prog && logoOk ? (
              <Img loading="lazy" decoding="async" src={`/img?rk=${prog.rk}&t=logo`} alt={prog.title} onError={() => setLogoOk(false)} className="max-h-[132px] max-w-[520px] object-contain object-left" style={{ filter: "drop-shadow(0 12px 40px rgba(0,0,0,0.9))" }} />
            ) : (
              <h1 className="font-display text-[54px] font-bold leading-[0.98] tracking-[-0.02em]" style={{ textShadow: "0 6px 40px rgba(0,0,0,0.95)", textWrap: "balance" as const }}>{prog.title}</h1>
            )}
            <div className="mt-4 flex items-center gap-3 text-[16.5px] font-semibold" style={{ color: "rgba(255,255,255,0.82)" }}>
              {prog.year ? <span>{prog.year}</span> : null}
              {prog.year ? <span className="opacity-25">·</span> : null}
              <span>{isLiveProg ? `${fmtLeft(Math.max(1, Math.round((prog.end - now) / 60000)))} left` : `${fmtClock(prog.start)} – ${fmtClock(prog.end)}`}</span>
              <span className="opacity-25">·</span>
              <span style={{ color: "rgba(255,255,255,0.55)" }}>{ch.tagline}</span>
            </div>
            {isLiveProg ? (
              <div className="mt-4 flex items-center gap-3">
                <div className="h-1.5 w-[300px] overflow-hidden rounded-full" style={{ background: "rgba(255,255,255,0.18)" }}>
                  <div className="h-full rounded-full" style={{ width: `${progPct}%`, background: ch.accent }} />
                </div>
                <span className="text-[13.5px] font-semibold tabular-nums" style={{ color: "rgba(255,255,255,0.55)" }}>{fmtLeft(progLeftMin)} in</span>
              </div>
            ) : null}
            <div className="mt-7 flex items-center gap-3">
              <span className="inline-flex items-center gap-2.5 rounded-full px-8 py-3.5 text-[19px] font-bold" style={{ background: focus.row >= 0 ? "linear-gradient(135deg,#fff,#f2eeff)" : "#fff", color: "#000", boxShadow: `0 16px 50px ${accentSoft}` }}>
                <svg width="19" height="19" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>Watch Live
              </span>
              {ch.programs && ch.programs[focus.col + 1] ? (
                <span className="text-[15.5px] font-semibold" style={{ color: "rgba(255,255,255,0.5)" }}>Then {ch.programs[focus.col + 1].title} · {fmtClock(ch.programs[focus.col + 1].start)}</span>
              ) : null}
            </div>
          </motion.div>
        </AnimatePresence>
      ) : null}

      {/* the guide grid */}
      <div className="absolute inset-x-0 bottom-0 z-20 px-16 pb-9">
        {/* time ruler */}
        <div className="relative mb-2.5 h-6" style={{ marginLeft: LABEL_W }}>
          <div className="relative h-full" style={{ width: TIMELINE_W }}>
            {ticks.map((t) => (
              <div key={t} className="absolute top-0 text-[13px] font-semibold tabular-nums" style={{ left: ((t - WSTART) / 60000) * PPM, color: "rgba(255,255,255,0.4)" }}>{fmtClock(t)}</div>
            ))}
          </div>
        </div>

        <div className="relative overflow-hidden [mask-image:linear-gradient(to_bottom,transparent,#000_5%,#000_95%,transparent)]" style={{ height: VIEWPORT_H }}>
          <div style={{ transform: `translateY(${-vScroll * (ROW_H + GAP)}px)`, transition: "transform 0.4s cubic-bezier(0.2,0.8,0.2,1)" }}>
          {/* now line */}
          <div className="pointer-events-none absolute top-[-6px] z-30" style={{ left: nowX, height: channels.length * (ROW_H + GAP) }}>
            <div className="h-2.5 w-2.5 -translate-x-1/2 rounded-full" style={{ background: "#ff3b3b", boxShadow: "0 0 12px rgba(255,59,59,0.9)" }} />
            <div className="h-full w-[2px] -translate-x-1/2" style={{ background: "linear-gradient(to bottom, #ff3b3b, rgba(255,59,59,0.15))" }} />
          </div>

          <div className="flex flex-col" style={{ gap: GAP }}>
            {channels.map((c, ri) => {
              const rowFocused = focus.row === ri;
              const liveI = liveIndex(c);
              return (
                <div key={c.id} className="flex items-stretch gap-4" style={{ height: ROW_H }}>
                  {/* channel badge */}
                  <div className="flex shrink-0 flex-col justify-center gap-1 rounded-2xl px-4 transition-all duration-200"
                    style={{ width: LABEL_W - 16, background: rowFocused ? `linear-gradient(135deg, ${c.accent}30, rgba(255,255,255,0.04))` : "rgba(255,255,255,0.04)", border: rowFocused ? `1px solid ${c.accent}` : "1px solid rgba(255,255,255,0.06)" }}>
                    <div className="flex items-center gap-2">
                      <span className="grid h-7 min-w-7 place-items-center rounded-md px-1.5 text-[13px] font-black tabular-nums" style={{ background: c.accent, color: "#0b0b0f" }}>{c.num}</span>
                      <span className="truncate text-[16.5px] font-bold tracking-tight">{c.name}</span>
                    </div>
                    <div className="truncate text-[12.5px] font-semibold" style={{ color: "rgba(255,255,255,0.4)" }}>{c.tagline}</div>
                  </div>
                  {/* timeline */}
                  <div className="relative overflow-hidden" style={{ width: TIMELINE_W }}>
                    {(c.programs ?? []).map((p, pi) => {
                      let left = ((p.start - WSTART) / 60000) * PPM;
                      let width = ((p.end - p.start) / 60000) * PPM - 4;
                      if (left < 0) { width += left; left = 0; }
                      if (width <= 1 || left > TIMELINE_W) return null;
                      const airing = pi === liveI;
                      const sel = rowFocused && focus.col === pi;
                      const pct = airing ? Math.min(100, Math.max(0, ((now - p.start) / (p.end - p.start)) * 100)) : 0;
                      return (
                        <div key={p.rk + pi} className="absolute top-0 flex h-full flex-col justify-center overflow-hidden rounded-xl px-4 transition-all duration-200"
                          style={{
                            left, width,
                            background: sel ? `linear-gradient(120deg, ${c.accent}66, ${c.accent}2e)` : airing ? `linear-gradient(120deg, ${c.accent}38, ${c.accent}14)` : "rgba(255,255,255,0.06)",
                            outline: sel ? `2px solid ${c.accent}` : airing ? `1px solid ${c.accent}80` : "1px solid rgba(255,255,255,0.06)",
                            zIndex: sel ? 10 : 1,
                            transform: sel ? "scale(1.015)" : "scale(1)",
                            boxShadow: sel ? `0 18px 44px ${accentSoft}, 0 0 0 1px rgba(255,255,255,0.12)` : "none",
                          }}>
                          <div className="truncate text-[15px] font-bold" style={{ color: airing || sel ? "#fff" : "rgba(255,255,255,0.72)" }}>{p.title}</div>
                          <div className="truncate text-[12px] font-semibold" style={{ color: "rgba(255,255,255,0.42)" }}>{fmtClock(p.start)}</div>
                          {airing ? <div className="absolute inset-x-0 bottom-0 h-1" style={{ background: "rgba(0,0,0,0.3)" }}><div className="h-full" style={{ width: `${pct}%`, background: c.accent }} /></div> : null}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
          </div>
        </div>
      </div>

      <div className="absolute bottom-3 right-16 z-30 flex items-center gap-4 text-[14px] font-semibold" style={{ color: "rgba(255,255,255,0.34)" }}>
        <span>↑ ↓ channel</span><span>·</span><span>← → schedule</span><span>·</span><span>Enter watch</span>
      </div>
    </div>
  );
}
