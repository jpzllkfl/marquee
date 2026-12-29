import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import type { LiveChannel, LiveProgram } from "../lib/api";
import Img from "../components/Img";

/* Megaplex Live on the web — a featured hero + the same EPG guide as the TV app,
   responsive down to the phone (sticky channel column, horizontal time-scroll).
   Shares /api/live/* and the player's live tune-in (?t/live/ch). */

const BACK_MIN = 20, FWD_MIN = 220;
const fmtClock = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
const fmtLeft = (min: number) => (min >= 60 ? `${Math.floor(min / 60)}h ${min % 60}m` : `${Math.max(1, min)}m`);

function liveOf(ch: LiveChannel, now: number): { prog?: LiveProgram; idx: number } {
  const ps = ch.programs ?? [];
  const idx = ps.findIndex((p) => p.start <= now && now < p.end);
  return { prog: ps[idx < 0 ? 0 : idx], idx: idx < 0 ? 0 : idx };
}

export default function Live() {
  const nav = useNavigate();
  const anchor = useMemo(() => Date.now(), []);
  const WSTART = anchor - BACK_MIN * 60000;
  const WEND = anchor + FWD_MIN * 60000;

  const [vw, setVw] = useState(typeof window !== "undefined" ? window.innerWidth : 1200);
  useEffect(() => { const on = () => setVw(window.innerWidth); window.addEventListener("resize", on); return () => window.removeEventListener("resize", on); }, []);
  const mobile = vw < 768;
  const LABEL_W = mobile ? 138 : 190;
  const PPM = mobile ? 5.5 : 7;
  const ROW_H = mobile ? 60 : 66;
  const ROW_GAP = mobile ? 8 : 10;
  const TIMELINE_W = (FWD_MIN + BACK_MIN) * PPM;

  const { data, isLoading } = useQuery({
    queryKey: ["liveguide-web", anchor],
    queryFn: () => api.liveGuide(WSTART, WEND),
    refetchInterval: 60000,
  });
  const channels: LiveChannel[] = data?.channels ?? [];

  const [now, setNow] = useState(Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 15000); return () => clearInterval(id); }, []);

  const [sel, setSel] = useState<{ ci: number; pi: number } | null>(null);
  const selCh = channels[sel?.ci ?? 0];
  const selProg = selCh?.programs?.[sel?.pi ?? liveOf(selCh ?? { programs: [] } as any, now).idx];
  const selIsLive = !!selProg && selProg.start <= now && now < selProg.end;
  const nextAfterSel = selCh?.programs?.[(sel?.pi ?? liveOf(selCh ?? { programs: [] } as any, now).idx) + 1];

  const watchLive = (ch?: LiveChannel) => {
    if (!ch?.programs) return;
    const t = Date.now();
    const lp = ch.programs.find((p) => p.start <= t && t < p.end) || ch.programs[0];
    if (!lp) return;
    const off = Math.max(0, Math.floor((t - lp.start) / 1000));
    nav(`/watch/${lp.rk}?t=${off}&live=1&ch=${ch.id}`);
  };
  const preview = (ci: number, pi: number) => { setSel({ ci, pi }); if (mobile) window.scrollTo({ top: 0, behavior: "smooth" }); };

  const nowX = LABEL_W + ((now - WSTART) / 60000) * PPM;
  const ticks: number[] = [];
  for (let t = Math.ceil(WSTART / (30 * 60000)) * 30 * 60000; t < WEND; t += 30 * 60000) ticks.push(t);

  if (isLoading) return (
    <div className="grid h-screen place-items-center"><div className="h-10 w-10 animate-spin rounded-full border-2 border-white/15 border-t-white/80" /></div>
  );

  const heroAccent = selCh?.accent || "#8b6cff";
  const heroImg = selProg?.art || selProg?.poster || "";

  return (
    <div className="pb-[calc(env(safe-area-inset-bottom)+7rem)] lg:pb-16">
      {/* ── hero: the selected channel's programme ─────────────────────────── */}
      <section className="relative min-h-[56vh] w-full overflow-hidden md:min-h-[54vh]">
        <div className="absolute inset-0">
          {heroImg ? <Img key={heroImg} src={heroImg} alt="" className="h-full w-full object-cover object-[center_26%]" /> : <div className="h-full w-full" style={{ background: `linear-gradient(135deg, ${heroAccent}, var(--color-ink-900))` }} />}
        </div>
        <div className="absolute inset-0" style={{ background: "linear-gradient(to top, var(--color-ink-900) 5%, rgba(11,11,16,0.5) 44%, rgba(11,11,16,0.3) 100%)" }} />
        <div className="absolute inset-0" style={{ background: "linear-gradient(100deg, rgba(11,11,16,0.92) 0%, rgba(11,11,16,0.5) 44%, transparent 80%)" }} />
        <div className="pointer-events-none absolute inset-0" style={{ background: `radial-gradient(60% 60% at 20% 20%, ${heroAccent}22, transparent 60%)` }} />

        <div className="relative z-10 mx-auto flex h-full max-w-[1600px] flex-col justify-end px-4 pb-7 pt-[calc(env(safe-area-inset-top)+6rem)] sm:px-8">
          {selCh && selProg ? (
            <>
              <div className="mb-3 flex items-center gap-2.5">
                <span className="inline-flex h-8 min-w-[44px] items-center justify-center rounded-lg px-2 text-[14px] font-black leading-none tabular-nums" style={{ background: selCh.accent, color: "#0b0b0f" }}>{selCh.num}</span>
                <span className="text-[15px] font-bold" style={{ color: "var(--color-fog-100)" }}>{selCh.name}</span>
                {selIsLive ? (
                  <span className="flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10.5px] font-black uppercase tracking-[0.14em]" style={{ background: "rgba(226,54,54,0.9)", color: "#fff" }}>
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />Live
                  </span>
                ) : (
                  <span className="rounded-full px-2.5 py-1 text-[10.5px] font-bold uppercase tracking-[0.14em]" style={{ background: "rgba(255,255,255,0.14)", color: "var(--color-fog-200)" }}>{fmtClock(selProg.start)}</span>
                )}
              </div>
              <h1 className="max-w-[16ch] font-display text-[34px] font-bold leading-[1.03] tracking-[-0.02em] sm:text-[52px]" style={{ textShadow: "0 6px 40px rgba(0,0,0,0.9)", textWrap: "balance" as const }}>{selProg.title}</h1>
              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[14px] font-semibold sm:text-[14.5px]" style={{ color: "var(--color-fog-300)" }}>
                {selProg.year ? <><span>{selProg.year}</span><span className="opacity-30">·</span></> : null}
                <span>{selIsLive ? `${fmtLeft(Math.round((selProg.end - now) / 60000))} left` : `${fmtClock(selProg.start)} – ${fmtClock(selProg.end)}`}</span>
                <span className="opacity-30">·</span>
                <span style={{ color: "var(--color-fog-500)" }}>{selCh.tagline}</span>
              </div>
              {selIsLive ? (
                <div className="mt-3 h-1.5 w-[min(340px,72vw)] overflow-hidden rounded-full" style={{ background: "rgba(255,255,255,0.18)" }}>
                  <div className="h-full rounded-full" style={{ width: `${Math.min(100, ((now - selProg.start) / (selProg.end - selProg.start)) * 100)}%`, background: selCh.accent }} />
                </div>
              ) : null}
              <div className="mt-5 flex flex-wrap items-center gap-3">
                <button onClick={() => watchLive(selCh)} className="inline-flex items-center gap-2.5 rounded-full px-7 py-3 text-[16px] font-bold text-black transition active:scale-95" style={{ background: "#fff", boxShadow: `0 14px 40px ${heroAccent}55` }}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>Watch Live
                </button>
                {nextAfterSel ? (
                  <span className="text-[13.5px] font-semibold" style={{ color: "var(--color-fog-500)" }}>Then {nextAfterSel.title} · {fmtClock(nextAfterSel.start)}</span>
                ) : null}
              </div>
            </>
          ) : null}
        </div>
      </section>

      <div className="mx-auto max-w-[1600px] px-4 sm:px-8">
        <div className="mb-4 mt-7 flex items-center gap-3">
          <h2 className="text-[21px] font-extrabold tracking-tight sm:text-[26px]">Live Guide</h2>
          <span className="rounded-full px-2.5 py-1 text-[11.5px] font-bold sm:text-[12px]" style={{ background: "rgba(255,255,255,0.06)", color: "var(--color-fog-500)" }}>{channels.length} channels · from your library</span>
        </div>

        {/* ── the guide: one responsive EPG grid ─────────────────────────────── */}
        <div className="overflow-x-auto overscroll-x-contain rounded-3xl p-2.5 sm:p-4" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.06)", WebkitOverflowScrolling: "touch" }}>
          <div className="relative" style={{ width: LABEL_W + TIMELINE_W }}>
            {/* ruler */}
            <div className="relative mb-2 h-5" style={{ marginLeft: LABEL_W }}>
              {ticks.map((t) => (
                <div key={t} className="absolute top-0 text-[11.5px] font-semibold tabular-nums sm:text-[12px]" style={{ left: ((t - WSTART) / 60000) * PPM, color: "var(--color-fog-700)" }}>{fmtClock(t)}</div>
              ))}
            </div>
            {/* now line */}
            <div className="pointer-events-none absolute z-20" style={{ left: nowX, top: 20, height: channels.length * (ROW_H + ROW_GAP) }}>
              <div className="h-2.5 w-2.5 -translate-x-1/2 rounded-full" style={{ background: "#ff3b3b", boxShadow: "0 0 10px rgba(255,59,59,0.9)" }} />
              <div className="h-full w-[2px] -translate-x-1/2" style={{ background: "linear-gradient(to bottom,#ff3b3b,rgba(255,59,59,0.12))" }} />
            </div>
            <div className="flex flex-col" style={{ gap: ROW_GAP }}>
              {channels.map((c, ci) => {
                const { idx: liveI } = liveOf(c, now);
                const active = (sel?.ci ?? 0) === ci;
                return (
                  <div key={c.id} className="flex items-stretch" style={{ height: ROW_H, gap: mobile ? 8 : 12 }}>
                    {/* sticky channel column */}
                    <button onClick={() => watchLive(c)} className="sticky left-0 z-30 flex shrink-0 flex-col justify-center gap-0.5 rounded-xl px-3 text-left backdrop-blur transition sm:rounded-2xl sm:px-4"
                      style={{ width: LABEL_W - (mobile ? 6 : 12), background: active ? `linear-gradient(135deg, ${c.accent}44, rgba(16,16,23,0.94))` : "rgba(16,16,23,0.94)", border: active ? `1px solid ${c.accent}` : "1px solid rgba(255,255,255,0.07)", boxShadow: "6px 0 16px rgba(0,0,0,0.5)" }}>
                      <div className="flex items-center gap-2">
                        <span className="inline-flex h-[24px] min-w-[34px] shrink-0 items-center justify-center rounded-lg px-1.5 text-[12px] font-black leading-none tabular-nums sm:h-[26px] sm:min-w-[38px] sm:text-[12.5px]" style={{ background: c.accent, color: "#0b0b0f" }}>{c.num}</span>
                        <span className="line-clamp-2 text-[11.5px] font-bold leading-[1.15] tracking-tight sm:line-clamp-1 sm:text-[15px]">{c.name}</span>
                      </div>
                      <span className="hidden truncate text-[11.5px] font-semibold sm:block" style={{ color: "var(--color-fog-700)" }}>{c.tagline}</span>
                    </button>
                    {/* timeline */}
                    <div className="relative overflow-hidden" style={{ width: TIMELINE_W }}>
                      {(c.programs ?? []).map((p, pi) => {
                        let left = ((p.start - WSTART) / 60000) * PPM;
                        let width = ((p.end - p.start) / 60000) * PPM - 4;
                        if (left < 0) { width += left; left = 0; }
                        if (width <= 1 || left > TIMELINE_W) return null;
                        const airing = pi === liveI;
                        const seld = active && (sel?.pi ?? liveI) === pi;
                        const pct = airing ? Math.min(100, ((now - p.start) / (p.end - p.start)) * 100) : 0;
                        return (
                          <button key={p.rk + pi} onClick={() => (airing ? watchLive(c) : preview(ci, pi))}
                            className="absolute top-0 flex h-full flex-col justify-center overflow-hidden rounded-lg px-2.5 text-left transition sm:rounded-xl sm:px-3.5"
                            style={{ left, width, background: airing ? `linear-gradient(120deg, ${c.accent}3a, ${c.accent}12)` : "rgba(255,255,255,0.05)", outline: seld ? "2px solid #fff" : airing ? `1px solid ${c.accent}80` : "1px solid rgba(255,255,255,0.05)", zIndex: seld ? 10 : 1 }}>
                            <div className="truncate text-[12.5px] font-bold sm:text-[14px]" style={{ color: airing || seld ? "#fff" : "var(--color-fog-300)" }}>{p.title}</div>
                            <div className="truncate text-[10.5px] font-semibold sm:text-[11px]" style={{ color: "var(--color-fog-700)" }}>{fmtClock(p.start)}{airing ? " · ▶" : ""}</div>
                            {airing ? <div className="absolute inset-x-0 bottom-0 h-1 bg-black/30"><div className="h-full" style={{ width: `${pct}%`, background: c.accent }} /></div> : null}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
        <div className="mt-3 text-center text-[12px] font-semibold md:hidden" style={{ color: "var(--color-fog-700)" }}>Swipe the guide sideways to see what's coming up →</div>
      </div>
    </div>
  );
}
