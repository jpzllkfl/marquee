import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { api } from "../lib/api";
import { useProfile } from "../lib/profile";
import { applyAccent } from "../lib/theme";
import Img from "../components/Img";

const MONTHS = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"];
const MONTHS_FULL = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const PEAK_IDX = (full?: string) => MONTHS_FULL.findIndex((m) => m === full);

function Slide({ children, i = 0 }: { children: React.ReactNode; i?: number }) {
  return (
    <motion.section
      initial={{ opacity: 0, y: 26 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.4 }}
      transition={{ duration: 0.5, ease: "easeOut", delay: Math.min(i * 0.05, 0.2) }}
      className="mx-auto flex min-h-[72vh] w-full max-w-[640px] flex-col justify-center px-6 py-10"
    >
      {children}
    </motion.section>
  );
}

export default function YearReview() {
  const nav = useNavigate();
  const { profile } = useProfile();
  const accent = profile?.color || "#8b6cff";
  useEffect(() => { applyAccent(accent); }, [accent]);
  const { data, isLoading } = useQuery({ queryKey: ["yearreview"], queryFn: () => api.yearReview() });

  const eyebrow = "text-[12px] font-black uppercase tracking-[0.28em]";
  const big = "font-display font-black tracking-[-0.02em]";

  return (
    <div className="relative min-h-screen overflow-y-auto" style={{ background: "#07070c" }}>
      {/* ambient accent wash */}
      <div aria-hidden className="pointer-events-none fixed inset-0 z-0" style={{ background: `radial-gradient(130% 80% at 50% -10%, ${accent}2e, transparent 60%)` }} />
      <button onClick={() => nav(-1)} aria-label="Close"
        className="fixed right-5 top-5 z-20 grid h-10 w-10 place-items-center rounded-full backdrop-blur transition hover:bg-white/10"
        style={{ background: "rgba(0,0,0,0.4)", border: "1px solid rgba(255,255,255,0.14)" }}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2"><path d="M6 6l12 12M18 6 6 18" strokeLinecap="round" /></svg>
      </button>

      <div className="relative z-10">
        {isLoading ? (
          <div className="grid min-h-screen place-items-center"><div className="h-10 w-10 animate-spin rounded-full border-2 border-white/20 border-t-white/80" /></div>
        ) : !data || data.empty ? (
          <div className="grid min-h-screen place-items-center px-8 text-center">
            <div>
              <h1 className={`${big} text-[30px]`}>No year to review yet</h1>
              <p className="mt-2 text-[14px]" style={{ color: "var(--color-fog-500)" }}>Watch a few things and your {data?.year ?? new Date().getFullYear()} recap will appear here.</p>
              <button onClick={() => nav("/")} className="mt-6 rounded-xl px-6 py-3 text-[14px] font-bold text-white" style={{ background: "var(--ai, linear-gradient(135deg,#8b6cff,#d16bff))" }}>Back to Marquee</button>
            </div>
          </div>
        ) : (
          <>
            {/* COVER */}
            <Slide>
              <div className={eyebrow} style={{ color: accent }}>Marquee · {data.scope}</div>
              <h1 className={`${big} mt-3 text-[clamp(44px,12vw,92px)] leading-[0.92]`}>Your<br />Year in<br />Review</h1>
              <div className="mt-4 text-[20px] font-bold" style={{ color: "var(--color-fog-300)" }}>{data.year}</div>
              <div className="mt-8 flex items-center gap-2 text-[13px]" style={{ color: "var(--color-fog-500)" }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 5v14M5 12l7 7 7-7" strokeLinecap="round" strokeLinejoin="round" /></svg>
                Scroll
              </div>
            </Slide>

            {/* TOTAL PLAYS */}
            <Slide i={1}>
              <div className={eyebrow} style={{ color: "var(--color-fog-500)" }}>You pressed play</div>
              <div className={`${big} text-[clamp(72px,22vw,170px)] leading-none`} style={{ color: accent }}>{data.totalPlays}</div>
              <div className="mt-3 text-[22px] font-bold">times this year.</div>
              <p className="mt-3 max-w-[40ch] text-[14.5px] leading-relaxed" style={{ color: "var(--color-fog-400,#9a9ab0)" }}>
                Across {data.uniqueTitles} different titles — from {data.firstAt} to {data.lastAt}.
              </p>
            </Slide>

            {/* MOVIES VS SHOWS */}
            <Slide i={2}>
              <div className={eyebrow} style={{ color: "var(--color-fog-500)" }}>How you watched</div>
              <div className="mt-6 grid grid-cols-2 gap-4">
                {[{ k: "Movies", v: data.movies ?? 0, icon: "🎬" }, { k: "Episodes", v: data.shows ?? 0, icon: "📺" }].map((s) => (
                  <div key={s.k} className="rounded-3xl p-6 ring-1 ring-white/10" style={{ background: "linear-gradient(180deg, rgba(255,255,255,0.06), rgba(255,255,255,0.02))" }}>
                    <div className="text-[30px]">{s.icon}</div>
                    <div className={`${big} mt-2 text-[44px] leading-none`}>{s.v}</div>
                    <div className="mt-1 text-[14px] font-bold" style={{ color: "var(--color-fog-400,#9a9ab0)" }}>{s.k}</div>
                  </div>
                ))}
              </div>
              <p className="mt-5 text-[14.5px]" style={{ color: "var(--color-fog-400,#9a9ab0)" }}>
                {(data.shows ?? 0) > (data.movies ?? 0) ? "A series binger through and through." : "A true movie night household."}
              </p>
            </Slide>

            {/* #1 TITLE */}
            {data.topTitles?.length ? (
              <Slide i={3}>
                <div className={eyebrow} style={{ color: "var(--color-fog-500)" }}>Your #1 obsession</div>
                <div className="mt-5 flex items-end gap-5">
                  {data.topTitles[0].poster ? (
                    <Img src={data.topTitles[0].poster} alt="" className="h-[220px] w-[147px] shrink-0 rounded-2xl object-cover ring-1 ring-white/15" style={{ boxShadow: `0 24px 60px ${accent}44` }} />
                  ) : null}
                  <div className="min-w-0 pb-1">
                    <div className={`${big} text-[30px] leading-tight`}>{data.topTitles[0].title}</div>
                    <div className="mt-2 text-[17px] font-bold" style={{ color: accent }}>{data.topTitles[0].plays} plays</div>
                    <div className="mt-1 text-[13px]" style={{ color: "var(--color-fog-500)" }}>Nothing else came close.</div>
                  </div>
                </div>
              </Slide>
            ) : null}

            {/* TOP TITLES */}
            {data.topTitles && data.topTitles.length > 1 ? (
              <Slide i={4}>
                <div className={eyebrow} style={{ color: "var(--color-fog-500)" }}>Your top titles</div>
                <div className="mt-5 flex flex-col gap-3">
                  {data.topTitles.slice(0, 6).map((t, i) => {
                    const max = data.topTitles![0].plays || 1;
                    return (
                      <div key={t.title} className="flex items-center gap-3">
                        <span className={`${big} w-7 shrink-0 text-[20px]`} style={{ color: i === 0 ? accent : "var(--color-fog-600,#6a6a80)" }}>{i + 1}</span>
                        {t.poster ? <Img src={t.poster} alt="" className="h-12 w-8 shrink-0 rounded-md object-cover ring-1 ring-white/10" /> : <span className="h-12 w-8 shrink-0 rounded-md ring-1 ring-white/10" style={{ background: "rgba(255,255,255,0.05)" }} />}
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[14.5px] font-bold">{t.title}</div>
                          <div className="mt-1 h-1.5 overflow-hidden rounded-full" style={{ background: "rgba(255,255,255,0.08)" }}>
                            <div className="h-full rounded-full" style={{ width: `${(t.plays / max) * 100}%`, background: "var(--ai, linear-gradient(135deg,#8b6cff,#d16bff))" }} />
                          </div>
                        </div>
                        <span className="shrink-0 text-[13px] font-bold tabular-nums" style={{ color: "var(--color-fog-400,#9a9ab0)" }}>{t.plays}</span>
                      </div>
                    );
                  })}
                </div>
              </Slide>
            ) : null}

            {/* TOP GENRES */}
            {data.topGenres?.length ? (
              <Slide i={5}>
                <div className={eyebrow} style={{ color: "var(--color-fog-500)" }}>Your taste, by genre</div>
                <div className={`${big} mt-3 text-[30px]`}>You leaned <span style={{ color: accent }}>{data.topGenres[0].name}</span>.</div>
                <div className="mt-6 flex flex-col gap-3">
                  {data.topGenres.map((g) => {
                    const max = data.topGenres![0].plays || 1;
                    return (
                      <div key={g.name} className="flex items-center gap-3">
                        <span className="w-28 shrink-0 text-[14px] font-bold">{g.name}</span>
                        <div className="h-2.5 flex-1 overflow-hidden rounded-full" style={{ background: "rgba(255,255,255,0.08)" }}>
                          <div className="h-full rounded-full" style={{ width: `${(g.plays / max) * 100}%`, background: "var(--ai, linear-gradient(135deg,#8b6cff,#d16bff))" }} />
                        </div>
                        <span className="w-10 shrink-0 text-right text-[12.5px] font-bold tabular-nums" style={{ color: "var(--color-fog-500)" }}>{g.plays}</span>
                      </div>
                    );
                  })}
                </div>
              </Slide>
            ) : null}

            {/* BUSIEST MONTH */}
            {data.byMonth?.length ? (
              <Slide i={6}>
                <div className={eyebrow} style={{ color: "var(--color-fog-500)" }}>Your busiest month</div>
                <div className={`${big} mt-3 text-[clamp(34px,9vw,56px)]`} style={{ color: accent }}>{data.peakMonth}</div>
                <div className="mt-1 text-[16px] font-bold">{data.peakMonthPlays} plays in one month.</div>
                <div className="mt-7 flex h-[140px] items-end gap-1.5">
                  {data.byMonth.map((n, i) => {
                    const max = Math.max(1, ...(data.byMonth || []));
                    const isPeak = i === PEAK_IDX(data.peakMonth);
                    return (
                      <div key={i} className="flex flex-1 flex-col items-center gap-1.5">
                        <div className="w-full rounded-t-md transition-all" style={{ height: `${Math.max(3, (n / max) * 120)}px`, background: isPeak ? accent : "rgba(255,255,255,0.14)", boxShadow: isPeak ? `0 0 12px ${accent}66` : "none" }} />
                        <span className="text-[10px] font-bold" style={{ color: isPeak ? accent : "var(--color-fog-600,#6a6a80)" }}>{MONTHS[i]}</span>
                      </div>
                    );
                  })}
                </div>
              </Slide>
            ) : null}

            {/* WRAP */}
            <Slide i={7}>
              <div className={eyebrow} style={{ color: accent }}>That's a wrap on {data.year}</div>
              <div className={`${big} mt-3 text-[clamp(34px,9vw,58px)] leading-[1.02]`}>{data.totalPlays} plays.<br />{data.uniqueTitles} titles.<br />One great year.</div>
              <p className="mt-4 text-[14.5px]" style={{ color: "var(--color-fog-400,#9a9ab0)" }}>Here's to the next one.</p>
              <button onClick={() => nav("/")} className="mt-8 self-start rounded-xl px-7 py-3.5 text-[15px] font-bold text-white transition active:scale-95" style={{ background: "var(--ai, linear-gradient(135deg,#8b6cff,#d16bff))", boxShadow: `0 16px 40px ${accent}55` }}>Back to Marquee</button>
            </Slide>
            <div className="h-10" />
          </>
        )}
      </div>
    </div>
  );
}
