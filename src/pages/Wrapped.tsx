/* Marquee Wrapped — one person's year, told as a story of cards.

   Two views of the same data: the STORY (full screen; tap, swipe or arrow through it, progress
   segments along the top) and SEE IT ALL (an ordinary scrolling page). Every card is drawn from
   what the server actually counted — a card whose figure had too little behind it never arrives,
   so there is nothing here to pad. Sizes inside a card are in `em`, so the same card renders big
   in the story and compact in the scrolling view just by changing the font size around it. */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { api } from "../lib/api";
import { cardSized } from "../lib/img";
import { useProfile } from "../lib/profile";
import SmartImg from "../components/SmartImg";
import Dropdown from "../components/Dropdown";
import { hoursPhrase, shareText, wNum, wTitle, wrappedApi } from "../lib/wrapped";
import type { WHousehold, WTitle, Wrapped as W } from "../lib/wrapped";
import Img from "../components/Img";

const INK = "linear-gradient(160deg, var(--color-ink-800) 0%, var(--color-ink-900) 55%, var(--color-ink-850) 100%)";
const TINTS = ["#8b6cff", "#ff5d8f", "#38d39f", "#f2c14e", "#4db5ff", "#d16bff", "#ff8a4c"];
const SEG_MS = 7000;
const EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

type Mode = { flat: boolean; reduced: boolean; accent: string };
const ModeCtx = createContext<Mode>({ flat: false, reduced: false, accent: TINTS[0] });

function useMedia(q: string) {
  const [on, setOn] = useState(() => typeof window !== "undefined" && window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const h = () => setOn(m.matches);
    h();
    m.addEventListener("change", h);
    return () => m.removeEventListener("change", h);
  }, [q]);
  return on;
}

/* ── small pieces ─────────────────────────────────────────────────────────── */

/** A number that counts up to its value. Still (the final value) in the scrolling view and for
    anyone who asked their device for less motion. */
function CountUp({ to, decimals = 0 }: { to: number; decimals?: number }) {
  const { flat, reduced } = useContext(ModeCtx);
  const still = flat || reduced;
  const [v, setV] = useState(still ? to : 0);
  useEffect(() => {
    if (still) { setV(to); return; }
    let raf = 0;
    const t0 = performance.now(), ms = 1300;
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / ms);
      setV(to * (1 - Math.pow(1 - k, 3)));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [to, still]);
  const shown = decimals ? v.toFixed(decimals) : Math.round(v).toLocaleString();
  return <span style={{ fontVariantNumeric: "tabular-nums" }}>{shown}</span>;
}

/** One line of a card, rising in after the one before it. */
function Rise({ children, i = 0, className }: { children: ReactNode; i?: number; className?: string }) {
  const { flat, reduced } = useContext(ModeCtx);
  if (flat) return <div className={className}>{children}</div>;
  return (
    <motion.div className={className}
      initial={reduced ? { opacity: 0 } : { opacity: 0, y: 22 }}
      animate={reduced ? { opacity: 1 } : { opacity: 1, y: 0 }}
      transition={{ duration: reduced ? 0.2 : 0.55, ease: EASE, delay: reduced ? 0 : 0.12 + i * 0.11 }}>
      {children}
    </motion.div>
  );
}

function Eyebrow({ children }: { children: ReactNode }) {
  const { accent } = useContext(ModeCtx);
  return <div className="text-[0.72em] font-black uppercase tracking-[0.26em]" style={{ color: accent }}>{children}</div>;
}

const Big = ({ children }: { children: ReactNode }) => (
  <div className="font-display font-black leading-[0.92] tracking-[-0.04em] text-white" style={{ fontSize: "5.4em" }}>{children}</div>
);
const Unit = ({ children, size = "2em" }: { children: ReactNode; size?: string }) => (
  <div className="font-display font-black tracking-[-0.02em] text-white" style={{ fontSize: size }}>{children}</div>
);
const Head = ({ children }: { children: ReactNode }) => (
  <div className="font-display font-black leading-[1.05] tracking-[-0.025em] text-white" style={{ fontSize: "2.1em", overflowWrap: "anywhere", textWrap: "balance" }}>{children}</div>
);
const Body = ({ children }: { children: ReactNode }) => (
  <div className="text-[1em] font-medium leading-snug" style={{ color: "var(--color-fog-300)", textWrap: "pretty" }}>{children}</div>
);
const Fine = ({ children }: { children: ReactNode }) => (
  <div className="text-[0.74em] font-medium leading-snug" style={{ color: "var(--color-fog-500)", textWrap: "pretty" }}>{children}</div>
);

/** A title's own poster. With no artwork (the title has left the library) it is a quiet tile
    carrying the name — never an empty box. */
function Poster({ t, className }: { t: WTitle; className?: string }) {
  return (
    <div className={"relative aspect-[2/3] shrink-0 overflow-hidden rounded-[0.7em] ring-1 ring-inset ring-white/10 " + (className || "")}
      style={{ background: "linear-gradient(150deg, var(--color-ink-600), var(--color-ink-800))", boxShadow: "0 0.9em 2.2em rgba(7,7,10,0.5)" }}>
      <div className="absolute inset-0 grid place-items-center p-[0.4em] text-center text-[0.6em] font-bold leading-tight" style={{ color: "var(--color-fog-500)", overflowWrap: "anywhere" }}>{wTitle(t.title)}</div>
      {t.poster ? <SmartImg src={t.poster} alt="" loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover" /> : null}
    </div>
  );
}

/** A title's name. In the scrolling view it opens the title; in the story a tap means "next". */
function Name({ t }: { t: WTitle }) {
  const { flat } = useContext(ModeCtx);
  const s = wTitle(t.title);
  return flat && t.id ? <Link to={`/title/${t.id}`} className="hover:underline">{s}</Link> : <>{s}</>;
}

const hrs = (h: number, about: boolean) => `${about ? "≈ " : ""}${h >= 10 ? wNum(h) : h} ${h === 1 ? "hour" : "hours"}`;
const plural = (n: number, one: string, many = one + "s") => `${wNum(n)} ${n === 1 ? one : many}`;

function Bars({ data, hot, labels, height = "7em" }: { data: number[]; hot: number; labels: (string | null)[]; height?: string }) {
  const { accent, flat, reduced } = useContext(ModeCtx);
  const max = Math.max(1, ...data);
  return (
    <div>
      <div className="flex items-end gap-[3%]" style={{ height }}>
        {data.map((v, i) => {
          const h = v ? Math.max(4, (v / max) * 100) : 1.5;
          const style = { background: i === hot ? accent : "rgba(246,246,251,0.22)", boxShadow: i === hot ? `0 0 1.4em ${accent}88` : undefined, borderRadius: "0.3em 0.3em 0.12em 0.12em" };
          return flat || reduced
            ? <div key={i} className="flex-1" style={{ ...style, height: `${h}%` }} />
            : <motion.div key={i} className="flex-1" style={style} initial={{ height: "1.5%" }} animate={{ height: `${h}%` }} transition={{ duration: 0.7, ease: EASE, delay: 0.25 + i * 0.03 }} />;
        })}
      </div>
      <div className="mt-[0.5em] flex gap-[3%]">
        {labels.map((l, i) => (
          <div key={i} className="flex-1 overflow-visible whitespace-nowrap text-center text-[0.6em] font-bold uppercase" style={{ color: i === hot ? "#fff" : "var(--color-fog-700)" }}>{l ?? " "}</div>
        ))}
      </div>
    </div>
  );
}

function Meter({ value, max, i }: { value: number; max: number; i: number }) {
  const { accent, flat, reduced } = useContext(ModeCtx);
  const wd = `${Math.max(3, (value / Math.max(1, max)) * 100)}%`;
  const style = { background: i === 0 ? accent : "rgba(246,246,251,0.3)", height: "0.5em", borderRadius: "0.25em" };
  return (
    <div className="mt-[0.3em] overflow-hidden rounded-full" style={{ background: "rgba(246,246,251,0.08)" }}>
      {flat || reduced ? <div style={{ ...style, width: wd }} />
        : <motion.div style={style} initial={{ width: "0%" }} animate={{ width: wd }} transition={{ duration: 0.8, ease: EASE, delay: 0.3 + i * 0.08 }} />}
    </div>
  );
}

function TopList({ items, about, show }: { items: WTitle[]; about: boolean; show: boolean }) {
  return (
    <div className="flex flex-col gap-[0.75em]">
      {items.map((t, i) => (
        <Rise key={t.title + i} i={i + 1} className="flex items-center gap-[0.9em]">
          <div className="w-[1.1em] shrink-0 text-center font-display font-black" style={{ fontSize: i === 0 ? "2em" : "1.4em", color: i === 0 ? "#fff" : "var(--color-fog-500)" }}>{i + 1}</div>
          <Poster t={t} className={i === 0 ? "w-[5.2em]" : "w-[2.9em]"} />
          <div className="min-w-0 flex-1">
            <div className="font-display font-extrabold leading-[1.1] tracking-[-0.02em] text-white" style={{ fontSize: i === 0 ? "1.5em" : "1.05em", overflowWrap: "anywhere" }}><Name t={t} /></div>
            <div className="mt-[0.25em] text-[0.78em] font-semibold" style={{ color: "var(--color-fog-500)" }}>
              {show
                ? `${plural(t.episodes ?? 0, "episode")} · ${hrs(t.hours ?? 0, about)}`
                : `${(t.plays ?? 1) > 1 ? `Played ${t.plays} times` : "Played once"}${t.year ? ` · ${t.year}` : ""}`}
            </div>
          </div>
        </Rise>
      ))}
    </div>
  );
}

function Feature({ t, children }: { t: WTitle; children: ReactNode }) {
  return (
    <div className="flex items-center gap-[1.3em]">
      <Rise i={1}><Poster t={t} className="w-[7.4em]" /></Rise>
      <div className="flex min-w-0 flex-1 flex-col gap-[0.4em]">{children}</div>
    </div>
  );
}

/* ── the cards ────────────────────────────────────────────────────────────── */

type Card = { id: string; label: string; bg?: WTitle; node: ReactNode };

function buildCards(w: W, hh: WHousehold | undefined): Card[] {
  const t = w.totals!;
  const about = t.about;
  const out: Card[] = [];
  // cards about a number rather than a title borrow the artwork of the year's top titles
  const pool = [...(w.topShows || []), ...(w.topFilms || [])].filter((x) => x.art || x.poster);
  const any = (i: number) => (pool.length ? pool[i % pool.length] : w.lead);

  out.push({ id: "hours", label: "Time watched", bg: w.lead, node: (
    <div className="flex flex-col gap-[0.9em]">
      <Rise><Eyebrow>You watched</Eyebrow></Rise>
      <Rise i={1}>
        {about ? <div className="mb-[0.1em] font-display text-[1.5em] font-extrabold" style={{ color: "var(--color-fog-300)" }}>about</div> : null}
        <Big><CountUp to={t.hours} decimals={t.hours < 10 ? 1 : 0} /></Big>
        <Unit>{t.hours === 1 ? "hour" : "hours"}</Unit>
      </Rise>
      <Rise i={2}><Body>
        {t.hours >= 48 ? <>That is {(t.hours / 24).toFixed(1)} whole days. </> : null}
        {plural(t.plays, "play")} across {plural(t.days, "day")}.
      </Body></Rise>
      {about ? <Rise i={3}><Fine>
        {t.measuredPct > 0
          ? `Marquee timed ${t.measuredPct}% of this itself. The rest is worked out from running times, because older history doesn't say how long you actually watched.`
          : "Worked out from running times: this history is from before Marquee started timing plays itself, so it can't say how long you actually watched."}
      </Fine></Rise> : null}
      {t.sharedLogin ? <Rise i={4}><Fine>This login was often playing on two screens at once ({hrs(t.overlapHours, false)} of overlap), so it is probably more than one person.</Fine></Rise> : null}
    </div>
  ) });

  out.push({ id: "counts", label: "Films and shows", bg: any(1), node: (
    <div className="flex flex-col gap-[1.1em]">
      <Rise><Eyebrow>How much of the library</Eyebrow></Rise>
      <div className="grid grid-cols-2 gap-[1.2em]">
        <Rise i={1}>
          <Big><CountUp to={t.films} /></Big>
          <Unit size="1.5em">{t.films === 1 ? "film" : "films"}</Unit>
          <Fine>{plural(t.filmPlays, "film play")}</Fine>
        </Rise>
        <Rise i={2}>
          <Big><CountUp to={t.shows} /></Big>
          <Unit size="1.5em">{t.shows === 1 ? "show" : "shows"}</Unit>
          <Fine>{plural(t.episodePlays, "episode play")}</Fine>
        </Rise>
      </div>
      <Rise i={3}><Body>Different titles, not plays: one film watched five times is still one film.</Body></Rise>
    </div>
  ) });

  if (w.topShows?.length) out.push({ id: "shows", label: "Top shows", bg: w.topShows[0], node: (
    <div className="flex flex-col gap-[1.1em]">
      <Rise><Eyebrow>{`Your top ${w.topShows.length} shows`}</Eyebrow><Fine>By time spent</Fine></Rise>
      <TopList items={w.topShows} about={about} show />
    </div>
  ) });

  if (w.topFilms?.length) out.push({ id: "films", label: "Top films", bg: w.topFilms[0], node: (
    <div className="flex flex-col gap-[1.1em]">
      <Rise><Eyebrow>{`Your top ${w.topFilms.length} films`}</Eyebrow><Fine>By times played</Fine></Rise>
      <TopList items={w.topFilms} about={about} show={false} />
    </div>
  ) });

  if (w.topGenres?.length) {
    const g0 = w.topGenres[0];
    out.push({ id: "genres", label: "Genres", bg: any(2), node: (
      <div className="flex flex-col gap-[1em]">
        <Rise><Eyebrow>Your genres</Eyebrow></Rise>
        <Rise i={1}><Head>{g0.name} led the year</Head></Rise>
        <div className="flex flex-col gap-[0.7em]">
          {w.topGenres.map((g, i) => (
            <Rise key={g.name} i={i + 2}>
              <div className="flex items-baseline justify-between gap-[1em] text-[0.95em] font-bold text-white"><span>{g.name}</span><span style={{ color: "var(--color-fog-500)" }}>{g.pct}%</span></div>
              <Meter value={g.pct} max={g0.pct} i={i} />
            </Rise>
          ))}
        </div>
        <Rise i={8}><Fine>Share of your watch time. A title in two genres counts toward both, so these add up to more than 100.</Fine></Rise>
      </div>
    ) });
  }

  if (w.binge) out.push({ id: "binge", label: "Biggest binge", bg: w.binge, node: (
    <div className="flex flex-col gap-[1em]">
      <Rise><Eyebrow>Biggest binge</Eyebrow></Rise>
      <Feature t={w.binge}>
        <Rise i={2}><Big><CountUp to={w.binge.episodes} /></Big></Rise>
        <Rise i={3}><Unit size="1.3em">episodes in one day</Unit></Rise>
      </Feature>
      <Rise i={4}><Head><Name t={w.binge} /></Head></Rise>
      <Rise i={5}><Body>{w.binge.weekday}, {w.binge.dateLabel} · {hrs(w.binge.hours, about)}</Body></Rise>
    </div>
  ) });

  if (w.streak) out.push({ id: "streak", label: "Longest streak", bg: any(3), node: (
    <div className="flex flex-col gap-[0.9em]">
      <Rise><Eyebrow>Longest streak</Eyebrow></Rise>
      <Rise i={1}><Big><CountUp to={w.streak.days} /></Big><Unit>days in a row</Unit></Rise>
      <Rise i={2}><Body>{w.streak.fromLabel} to {w.streak.toLabel}, without missing a day.</Body></Rise>
    </div>
  ) });

  if (w.busiestMonth && w.months) out.push({ id: "month", label: "Busiest month", bg: any(4), node: (
    <div className="flex flex-col gap-[1em]">
      <Rise><Eyebrow>Busiest month</Eyebrow></Rise>
      <Rise i={1}><Head>{w.busiestMonth.name}</Head></Rise>
      <Rise i={2}><Body>{hrs(w.busiestMonth.hours, about)} · {plural(w.busiestMonth.plays, "play")}</Body></Rise>
      <Rise i={3}><Bars data={w.months.map((m) => m.hours)} hot={w.busiestMonth.month - 1} labels={w.months.map((m) => m.name[0])} /></Rise>
      {w.coverage?.partial ? <Rise i={4}><Fine>Marquee's record begins {w.coverage.recordStartLabel}, so the months before it are empty rather than quiet.</Fine></Rise> : null}
    </div>
  ) });

  if (w.busiestDay && w.busiestHour && w.weekdays && w.hours) {
    const day = w.busiestDay;
    out.push({ id: "clock", label: "When you watch", bg: any(5), node: (
      <div className="flex flex-col gap-[1em]">
        <Rise><Eyebrow>When you watch</Eyebrow></Rise>
        <Rise i={1}><Head>{day.name}s, and around {w.busiestHour.label}</Head></Rise>
        <Rise i={2}><Bars height="5em" data={w.weekdays.map((d) => d.hours)} hot={w.weekdays.findIndex((d) => d.name === day.name)} labels={w.weekdays.map((d) => d.name.slice(0, 2))} /></Rise>
        <Rise i={3}><Bars height="5em" data={w.hours} hot={w.busiestHour.hour} labels={w.hours.map((_, h) => (h % 6 === 0 ? (h === 0 ? "12a" : h === 12 ? "12p" : h < 12 ? `${h}a` : `${h - 12}p`) : null))} /></Rise>
        <Rise i={4}><Fine>Days by time watched, hours of the day by number of plays.{about ? " For older history the clock time is when a play finished, not when it began." : ""}</Fine></Rise>
      </div>
    ) });
  }

  if (w.first) out.push({ id: "first", label: w.first.onRecord ? "First on record" : "First of the year", bg: w.first, node: (
    <div className="flex flex-col gap-[1em]">
      <Rise><Eyebrow>{w.first.onRecord ? "First on record" : "How the year began"}</Eyebrow></Rise>
      <Feature t={w.first}>
        <Rise i={2}><Body>{w.first.dateLabel}</Body></Rise>
        <Rise i={3}><Head><Name t={w.first} /></Head></Rise>
        {w.first.episode ? <Rise i={4}><Body>{w.first.episode}</Body></Rise> : null}
      </Feature>
      {w.first.onRecord ? <Rise i={5}><Fine>The first play Marquee has for {w.year}. Its record begins {w.coverage?.recordStartLabel}, so anything earlier in the year isn't in it.</Fine></Rise> : null}
    </div>
  ) });

  if (w.newFavourite) out.push({ id: "fav", label: "New favourite", bg: w.newFavourite, node: (
    <div className="flex flex-col gap-[1em]">
      <Rise><Eyebrow>Latest new favourite</Eyebrow></Rise>
      <Feature t={w.newFavourite}>
        <Rise i={2}><Head><Name t={w.newFavourite} /></Head></Rise>
        <Rise i={3}><Body>
          Since {w.newFavourite.sinceLabel}: {w.newFavourite.kind === "show" ? plural(w.newFavourite.episodes ?? 0, "episode") : `played ${w.newFavourite.plays} times`}
        </Body></Rise>
      </Feature>
      <Rise i={4}><Fine>{w.newFavourite.rule}</Fine></Rise>
    </div>
  ) });

  if (w.rewatch) out.push({ id: "rewatch", label: "Rewatch champion", bg: w.rewatch, node: (
    <div className="flex flex-col gap-[1em]">
      <Rise><Eyebrow>Rewatch champion</Eyebrow></Rise>
      <Feature t={w.rewatch}>
        <Rise i={2}><Big><CountUp to={w.rewatch.kind === "movie" ? (w.rewatch.times ?? 0) : w.rewatch.repeats} /></Big></Rise>
        <Rise i={3}><Unit size="1.3em">{w.rewatch.kind === "movie" ? "times this year" : "repeat episodes"}</Unit></Rise>
      </Feature>
      <Rise i={4}><Head><Name t={w.rewatch} /></Head></Rise>
      {w.rewatch.topEpisode && w.rewatch.topEpisodeTimes
        ? <Rise i={5}><Body>{w.rewatch.topEpisode} went round {w.rewatch.topEpisodeTimes} times.</Body></Rise> : null}
    </div>
  ) });

  if (w.persona) out.push({ id: "persona", label: "Watching style", bg: any(6), node: (
    <div className="flex flex-col gap-[1em]">
      <Rise><Eyebrow>Your watching style</Eyebrow></Rise>
      <Rise i={1}><div className="font-display font-black leading-[0.95] tracking-[-0.035em] text-white" style={{ fontSize: "3.6em", textWrap: "balance" }}>{w.persona.name}</div></Rise>
      <Rise i={2}><Body>{w.persona.line}.</Body></Rise>
      <Rise i={3}><Fine>The rule: {w.persona.rule}.</Fine></Rise>
    </div>
  ) });

  if (hh?.top && hh.totals) {
    const top = hh.top, ht = hh.totals;
    out.push({ id: "house", label: "The household", bg: hh.mostShared || hh.lead, node: (
      <div className="flex flex-col gap-[1em]">
        <Rise><Eyebrow>The household</Eyebrow></Rise>
        <Rise i={1}><Head>{top.name} watched the most</Head></Rise>
        <div className="flex flex-col gap-[0.6em]">
          {hh.people.slice(0, 5).map((p, i) => (
            <Rise key={p.name} i={i + 2}>
              <div className="flex items-baseline justify-between gap-[1em] text-[0.95em] font-bold text-white">
                <span style={{ overflowWrap: "anywhere" }}>{p.name}</span>
                <span className="shrink-0" style={{ color: "var(--color-fog-500)" }}>{hrs(p.hours, ht.about)}</span>
              </div>
              <Meter value={p.hours} max={top.hours} i={i} />
            </Rise>
          ))}
        </div>
        {hh.mostShared ? <Rise i={8}><Body>Most shared: <span className="font-bold text-white"><Name t={hh.mostShared} /></span>, watched by {hh.mostShared.people} people.</Body></Rise> : null}
        <Rise i={9}><Fine>{plural(ht.people, "person", "people")} · {hrs(ht.hours, ht.about)} · {plural(ht.plays, "play")}. Only the owner sees this card.</Fine></Rise>
      </div>
    ) });
  }

  return out;
}

/* ── the summary card + sharing ───────────────────────────────────────────── */

function Stat({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="rounded-[0.9em] px-[0.9em] py-[0.7em]" style={{ background: "rgba(246,246,251,0.07)", boxShadow: "inset 0 0 0 1px rgba(246,246,251,0.08)" }}>
      <div className="text-[0.58em] font-black uppercase tracking-[0.18em]" style={{ color: "var(--color-fog-500)" }}>{k}</div>
      <div className="mt-[0.15em] font-display text-[1.05em] font-extrabold leading-tight text-white" style={{ overflowWrap: "anywhere" }}>{v}</div>
    </div>
  );
}

/** The whole year on one card, laid out to be screenshotted on a phone. */
function SummaryCard({ w }: { w: W }) {
  const { accent } = useContext(ModeCtx);
  const t = w.totals!;
  const show = w.topShows?.[0], film = w.topFilms?.[0];
  const picks: [string, WTitle | undefined][] = [["Top show", show], ["Top film", film]];
  return (
    <div className="relative mx-auto w-full max-w-[25em] overflow-hidden rounded-[1.5em] p-[1.3em]"
      style={{ background: `linear-gradient(165deg, ${accent}40 0%, var(--color-ink-800) 42%, var(--color-ink-850) 100%)`, boxShadow: "inset 0 0 0 1px rgba(246,246,251,0.12), 0 1.6em 4em rgba(7,7,10,0.55)" }}>
      <div className="flex items-baseline justify-between gap-[1em]">
        <div className="font-wordmark text-[0.8em] uppercase tracking-[0.3em] text-white">Marquee</div>
        <div className="text-[0.66em] font-black uppercase tracking-[0.24em]" style={{ color: accent }}>Wrapped {w.year}</div>
      </div>
      {w.name ? <div className="mt-[0.9em] font-display text-[1.25em] font-extrabold text-white" style={{ overflowWrap: "anywhere" }}>{w.name}</div> : null}
      <div className="mt-[0.2em] flex flex-wrap items-baseline gap-x-[0.5em]">
        {t.about ? <span className="font-display text-[1em] font-bold" style={{ color: "var(--color-fog-300)" }}>about</span> : null}
        <span className="font-display font-black leading-none tracking-[-0.04em] text-white" style={{ fontSize: "3.6em" }}>{t.hours >= 10 ? wNum(t.hours) : t.hours}</span>
        <span className="font-display text-[1.2em] font-black text-white">{t.hours === 1 ? "hour" : "hours"}</span>
      </div>
      <div className="mt-[0.9em] grid grid-cols-2 gap-[0.6em]">
        <Stat k="Films" v={wNum(t.films)} />
        <Stat k="Shows" v={wNum(t.shows)} />
        {w.streak ? <Stat k="Longest streak" v={`${w.streak.days} days`} /> : null}
        {w.topGenres?.[0] ? <Stat k="Top genre" v={w.topGenres[0].name} /> : null}
        {w.busiestMonth ? <Stat k="Busiest month" v={w.busiestMonth.name} /> : null}
        {w.persona ? <Stat k="Style" v={w.persona.name} /> : null}
      </div>
      {show || film ? (
        <div className="mt-[0.9em] flex flex-col gap-[0.7em]">
          {picks.map(([k, x]) => x ? (
            <div key={k} className="flex items-center gap-[0.8em]">
              <Poster t={x} className="w-[3.3em]" />
              <div className="min-w-0 flex-1">
                <div className="text-[0.58em] font-black uppercase tracking-[0.18em]" style={{ color: "var(--color-fog-500)" }}>{k}</div>
                <div className="font-display text-[1.05em] font-extrabold leading-tight text-white" style={{ overflowWrap: "anywhere" }}>{wTitle(x.title)}</div>
              </div>
            </div>
          ) : null)}
        </div>
      ) : null}
    </div>
  );
}

function loadImg(url: string): Promise<HTMLImageElement | null> {
  return new Promise((res) => {
    const im = new Image();
    try { if (new URL(url, window.location.href).origin !== window.location.origin) im.crossOrigin = "anonymous"; } catch { /* relative */ }
    im.onload = () => res(im);
    im.onerror = () => res(null);
    im.src = url;
  });
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const lines: string[] = [];
  let cur = "";
  for (const word of text.split(/\s+/)) {
    const next = cur ? cur + " " + word : word;
    if (cur && ctx.measureText(next).width > maxW) { lines.push(cur); cur = word; } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines;
}

function rrect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** The summary as a 1080×1920 picture. A title wraps onto as many lines as it needs (and the
    type steps down for a very long one) — it is never cut short. Null if the browser won't
    allow it, and the caller falls back to sharing the words. */
async function renderShareImage(w: W, accent: string): Promise<Blob | null> {
  try {
    const t = w.totals!;
    const CW = 1080, CH = 1920, PAD = 84;
    const c = document.createElement("canvas");
    c.width = CW; c.height = CH;
    const ctx = c.getContext("2d");
    if (!ctx) return null;
    try { await document.fonts?.ready; } catch { /* older browsers */ }
    const css = getComputedStyle(document.documentElement);
    const ink = (n: string, fb: string) => css.getPropertyValue(n).trim() || fb;
    const display = (px: number, wt = 800) => `${wt} ${px}px Sora, Manrope, system-ui, sans-serif`;
    const g = ctx.createLinearGradient(0, 0, CW * 0.6, CH);
    g.addColorStop(0, ink("--color-ink-700", "#20202c")); g.addColorStop(1, ink("--color-ink-900", "#0b0b10"));
    ctx.fillStyle = g; ctx.fillRect(0, 0, CW, CH);
    const show = w.topShows?.[0], film = w.topFilms?.[0];
    const leadSrc = w.lead?.poster || show?.poster || film?.poster;
    const bg = leadSrc ? await loadImg(leadSrc) : null;
    if (bg) {
      const s = Math.max(CW / bg.width, CH / bg.height);
      ctx.globalAlpha = 0.3;
      ctx.drawImage(bg, (CW - bg.width * s) / 2, (CH - bg.height * s) / 2, bg.width * s, bg.height * s);
      ctx.globalAlpha = 1;
    }
    const sc = ctx.createLinearGradient(0, 0, 0, CH);
    sc.addColorStop(0, accent + "66"); sc.addColorStop(0.35, "rgba(16,16,23,0.72)"); sc.addColorStop(1, "rgba(11,11,16,0.94)");
    ctx.fillStyle = sc; ctx.fillRect(0, 0, CW, CH);

    ctx.textBaseline = "alphabetic";
    let y = 170;
    ctx.fillStyle = "#fff"; ctx.font = display(40, 700); ctx.fillText("M A R Q U E E", PAD, y);
    ctx.fillStyle = accent; ctx.font = display(34, 800);
    const tag = `WRAPPED ${w.year}`;
    ctx.fillText(tag, CW - PAD - ctx.measureText(tag).width, y);
    y += 130;
    if (w.name) {
      ctx.fillStyle = "#fff"; ctx.font = display(64, 800);
      for (const l of wrapLines(ctx, w.name, CW - PAD * 2)) { ctx.fillText(l, PAD, y); y += 76; }
    }
    y += 40;
    if (t.about) { ctx.fillStyle = "#c7c7d6"; ctx.font = display(50, 700); ctx.fillText("about", PAD, y); }
    y += 200;
    ctx.fillStyle = "#fff"; ctx.font = display(230, 800);
    const hstr = t.hours >= 10 ? wNum(t.hours) : String(t.hours);
    ctx.fillText(hstr, PAD - 8, y);
    const hw = ctx.measureText(hstr).width;
    ctx.font = display(64, 800); ctx.fillText(t.hours === 1 ? "hour" : "hours", PAD + hw + 20, y);
    y += 90;
    ctx.fillStyle = "#c7c7d6"; ctx.font = display(42, 600);
    ctx.fillText(`${plural(t.films, "film")}  ·  ${plural(t.shows, "show")}  ·  ${plural(t.days, "day")}`, PAD, y);
    y += 100;

    const row = async (label: string, x?: WTitle) => {
      if (!x) return;
      const pw = 190, ph = 285, tx = PAD + pw + 44, maxW = CW - tx - PAD;
      const im = x.poster ? await loadImg(x.poster) : null;
      ctx.save();
      rrect(ctx, PAD, y, pw, ph, 22); ctx.clip();
      ctx.fillStyle = ink("--color-ink-600", "#2c2c3a"); ctx.fillRect(PAD, y, pw, ph);
      if (im) { const s = Math.max(pw / im.width, ph / im.height); ctx.drawImage(im, PAD + (pw - im.width * s) / 2, y + (ph - im.height * s) / 2, im.width * s, im.height * s); }
      ctx.restore();
      ctx.fillStyle = accent; ctx.font = display(30, 800); ctx.fillText(label.toUpperCase(), tx, y + 62);
      let size = 60, lines: string[] = [];
      for (; size >= 34; size -= 6) { ctx.font = display(size, 800); lines = wrapLines(ctx, wTitle(x.title), maxW); if (lines.length * (size + 10) <= ph - 80) break; }
      ctx.fillStyle = "#fff";
      lines.forEach((l, i) => ctx.fillText(l, tx, y + 62 + (i + 1) * (size + 10) + 8));
      y += Math.max(ph, 80 + lines.length * (size + 10)) + 46;
    };
    await row("Top show", show);
    await row("Top film", film);

    const chips: [string, string][] = [];
    if (w.topGenres?.[0]) chips.push(["Top genre", w.topGenres[0].name]);
    if (w.streak) chips.push(["Longest streak", `${w.streak.days} days`]);
    if (w.busiestMonth) chips.push(["Busiest month", w.busiestMonth.name]);
    if (w.persona) chips.push(["Style", w.persona.name]);
    const cw = (CW - PAD * 2 - 30) / 2, ch = 150;
    chips.slice(0, 4).forEach(([k, v], i) => {
      const cx = PAD + (i % 2) * (cw + 30), cy = y + Math.floor(i / 2) * (ch + 30);
      if (cy + ch > CH - 60) return;                       // a chip that doesn't fit is left off whole
      ctx.fillStyle = "rgba(246,246,251,0.09)"; rrect(ctx, cx, cy, cw, ch, 28); ctx.fill();
      ctx.fillStyle = "#9a9ab0"; ctx.font = display(26, 800); ctx.fillText(k.toUpperCase(), cx + 30, cy + 54);
      ctx.fillStyle = "#fff";
      let size = 46; ctx.font = display(size, 800);
      while (size > 24 && ctx.measureText(v).width > cw - 60) { size -= 2; ctx.font = display(size, 800); }
      ctx.fillText(v, cx + 30, cy + 112);
    });
    return await new Promise<Blob | null>((res) => { try { c.toBlob((b) => res(b), "image/png"); } catch { res(null); } });
  } catch {
    return null;
  }
}

function ShareButtons({ w }: { w: W }) {
  const { accent } = useContext(ModeCtx);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const say = (s: string) => { setNote(s); window.setTimeout(() => setNote(""), 2600); };
  const fileName = `marquee-wrapped-${w.year}.png`;

  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); say("Copied to the clipboard"); } catch { say("Sharing isn't available here"); }
  };

  const share = async () => {
    if (busy) return;
    setBusy(true);
    const text = shareText(w);
    const title = `Marquee Wrapped ${w.year}`;
    try {
      const blob = await renderShareImage(w, accent);
      if (blob && typeof navigator.canShare === "function") {
        const file = new File([blob], fileName, { type: "image/png" });
        if (navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title, text }); return; }
      }
      if (typeof navigator.share === "function") { await navigator.share({ title, text }); return; }
      await copy(text);
    } catch (e) {
      if ((e as Error)?.name !== "AbortError") await copy(text);     // AbortError = they closed the sheet
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const blob = await renderShareImage(w, accent);
      if (!blob) { say("Couldn't make the picture here"); return; }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = fileName;
      document.body.appendChild(a); a.click(); a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    } finally {
      setBusy(false);
    }
  };

  const ghost = { background: "rgba(246,246,251,0.1)" };
  return (
    <div className="flex flex-col items-center gap-[0.5em]">
      <div className="flex flex-wrap justify-center gap-[0.6em]">
        <button onClick={share} disabled={busy} className="flex items-center gap-[0.5em] rounded-full px-[1.4em] py-[0.7em] text-[0.9em] font-bold text-white transition hover:brightness-110 disabled:opacity-60" style={{ background: accent }}>
          <svg width="1.1em" height="1.1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M12 3v12M7 8l5-5 5 5M5 14v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5" strokeLinecap="round" strokeLinejoin="round" /></svg>
          Share
        </button>
        <button onClick={save} disabled={busy} className="rounded-full px-[1.4em] py-[0.7em] text-[0.9em] font-bold text-white transition hover:bg-white/15 disabled:opacity-60" style={ghost}>Save picture</button>
      </div>
      <div aria-live="polite" className="min-h-[1.2em] text-[0.74em] font-semibold" style={{ color: "var(--color-fog-300)" }}>{note}</div>
    </div>
  );
}

/* ── the story ────────────────────────────────────────────────────────────── */

function Ambient({ t, tint }: { t?: WTitle; tint: string }) {
  const { reduced } = useContext(ModeCtx);
  const portrait = useMedia("(max-aspect-ratio: 1/1)");
  // A phone is tall, so its backdrop is the title's poster; a wide screen gets the landscape art.
  const src = t ? (portrait ? (t.poster || cardSized(t.art)) : (cardSized(t.art) || t.poster)) : undefined;
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden" style={{ background: INK }}>
      <AnimatePresence>
        {src ? (
          <motion.img key={src} src={src} alt="" decoding="async"
            onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }}
            className="absolute inset-0 h-full w-full object-cover"
            style={{ filter: "blur(12px) saturate(1.2)", scale: 1.08 }}
            initial={{ opacity: 0 }} animate={{ opacity: 0.85 }} exit={{ opacity: 0 }}
            transition={{ duration: reduced ? 0.2 : 0.9 }} />
        ) : null}
      </AnimatePresence>
      <div className="absolute inset-0" style={{ background: `radial-gradient(120% 70% at 20% 0%, ${tint}55, transparent 62%), linear-gradient(180deg, rgba(16,16,23,0.3) 0%, rgba(11,11,16,0.66) 50%, rgba(11,11,16,0.9) 100%)` }} />
    </div>
  );
}

function Story({ w, hh, onClose, onAll }: { w: W; hh?: WHousehold; onClose: () => void; onAll: () => void }) {
  const { reduced } = useContext(ModeCtx);
  const cards = useMemo(() => buildCards(w, hh), [w, hh]);
  const total = cards.length + 2;                       // cover + cards + summary
  const last = total - 1;
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const fill = useRef<HTMLDivElement | null>(null);
  const go = useCallback((d: number) => { setI((x) => Math.max(0, Math.min(last, x + d))); }, [last]);

  // the page behind must not scroll while the story is up
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, []);

  // The running segment. Its width is written straight to the element each frame, so a
  // seven-second card doesn't re-render the whole story 400 times. Pausing is read through a
  // ref for the same reason: flipping it must not restart the card's clock.
  useEffect(() => {
    if (reduced || i === last) return;                  // less motion: you turn the cards yourself
    let raf = 0, prev = performance.now(), elapsed = 0;
    const tick = (now: number) => {
      if (!pausedRef.current && document.visibilityState === "visible") elapsed += Math.min(now - prev, 100);
      prev = now;
      const k = Math.min(1, elapsed / SEG_MS);
      if (fill.current) fill.current.style.width = `${k * 100}%`;
      if (k >= 1) { go(1); return; }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [i, reduced, last, go]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = e.key || "", c = e.keyCode || 0;
      const onControl = !!(document.activeElement as HTMLElement | null)?.closest?.("button, a, input, select");
      if (k === "ArrowRight" || c === 39) { e.preventDefault(); go(1); }
      else if (k === "ArrowLeft" || c === 37) { e.preventDefault(); go(-1); }
      else if ((k === "Enter" || c === 13) && !onControl) { e.preventDefault(); go(1); }
      else if ((k === " " || c === 32) && !onControl) { e.preventDefault(); setPaused((p) => !p); }
      else if (k === "Escape") { e.preventDefault(); onClose(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, onClose]);

  // tap the left third to go back, anywhere else to go on; swipe either way; hold to pause
  const press = useRef({ x: 0, y: 0, held: false, timer: 0, on: false });
  const onDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest("button, a")) return;
    const p = press.current;
    p.x = e.clientX; p.y = e.clientY; p.held = false; p.on = true;
    p.timer = window.setTimeout(() => { p.held = true; setPaused(true); }, 260);
  };
  const onUp = (e: React.PointerEvent) => {
    const p = press.current;
    if (!p.on) return;
    p.on = false;
    window.clearTimeout(p.timer);
    if (p.held) { setPaused(false); return; }
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.3) { go(dx < 0 ? 1 : -1); return; }
    if (Math.abs(dx) > 12 || Math.abs(dy) > 12) return;              // a scroll inside a tall card
    go(e.clientX < window.innerWidth / 3 ? -1 : 1);
  };
  const onCancel = () => { const p = press.current; p.on = false; window.clearTimeout(p.timer); if (p.held) setPaused(false); };

  const card = i > 0 && i < last ? cards[i - 1] : undefined;
  const bg = i === 0 || i === last ? w.lead : card?.bg;
  const tint = TINTS[i % TINTS.length];
  const t = w.totals!;
  const ghost = { background: "rgba(246,246,251,0.1)" };

  return (
    <div className="fixed inset-0 z-50 select-none overflow-hidden text-left" style={{ background: INK, touchAction: "pan-y" }}>
      <Ambient t={bg} tint={tint} />

      <div className="absolute inset-x-0 top-0 z-20 px-3 sm:px-6" style={{ paddingTop: "max(10px, env(safe-area-inset-top))" }}>
        <div className="mx-auto flex max-w-[1100px] gap-1" role="progressbar" aria-valuemin={1} aria-valuemax={total} aria-valuenow={i + 1} aria-label="Story progress">
          {Array.from({ length: total }).map((_, k) => {
            const state = k < i ? "done" : k > i ? "todo" : (reduced || i === last) ? "done" : "live";
            return (
              <div key={k} className="h-[3px] flex-1 overflow-hidden rounded-full" style={{ background: "rgba(246,246,251,0.24)" }}>
                {/* keyed on its state, so a segment whose width was driven by hand starts clean */}
                <div key={state} ref={state === "live" ? fill : undefined} className="h-full rounded-full bg-white" style={{ width: state === "done" ? "100%" : "0%" }} />
              </div>
            );
          })}
        </div>
        <div className="mx-auto mt-3 flex max-w-[1100px] items-center gap-2">
          <div className="min-w-0 flex-1 text-[13px] font-bold text-white" style={{ overflowWrap: "anywhere" }}>
            {w.name ? `${w.name} · ` : ""}{w.year} Wrapped
          </div>
          {!reduced && i !== last ? (
            <button onClick={() => setPaused((p) => !p)} aria-label={paused ? "Play" : "Pause"} className="grid h-9 w-9 place-items-center rounded-full transition hover:bg-white/15" style={ghost}>
              {paused
                ? <svg width="14" height="14" viewBox="0 0 24 24" fill="#fff"><path d="M8 5v14l11-7z" /></svg>
                : <svg width="14" height="14" viewBox="0 0 24 24" fill="#fff"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" /></svg>}
            </button>
          ) : null}
          <button onClick={onAll} className="rounded-full px-3.5 py-2 text-[12.5px] font-bold text-white transition hover:bg-white/15" style={ghost}>See it all</button>
          <button onClick={onClose} aria-label="Close" className="grid h-9 w-9 place-items-center rounded-full transition hover:bg-white/15" style={ghost}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.4"><path d="M6 6l12 12M18 6 6 18" strokeLinecap="round" /></svg>
          </button>
        </div>
      </div>

      <div className="absolute inset-0 z-10 flex items-center justify-center px-1 pb-8 pt-[92px] sm:px-5"
        onPointerDown={onDown} onPointerUp={onUp} onPointerCancel={onCancel} onPointerLeave={onCancel}>
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={i}
            className="max-h-full w-full max-w-[28.6em] overflow-y-auto px-[1.3em] py-[1.3em] lg:max-w-[32.6em]"
            style={{ fontSize: "clamp(15px, 1.5vmin + 9.5px, 30px)", scrollbarWidth: "none" }}
            initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.965, y: 14 }}
            animate={reduced ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 1.02, y: -10 }}
            transition={{ duration: reduced ? 0.15 : 0.38, ease: EASE }}>
            {i === 0 ? (
              <div className="flex flex-col gap-[1em]">
                <Rise><Eyebrow>Marquee Wrapped</Eyebrow></Rise>
                <Rise i={1}><Big>{w.year}</Big></Rise>
                <Rise i={2}><Head>{w.name ? `${w.name}, here is your year` : "Here is your year"}</Head></Rise>
                <Rise i={3}><Body>{hoursPhrase(t).replace(/^a/, "A")}, {plural(t.films, "film")} and {plural(t.shows, "show")}. Tap to begin.</Body></Rise>
                {w.coverage?.partial ? <Rise i={4}><Fine>Counted from {w.coverage.recordStartLabel}, when Marquee began keeping its own record{w.coverage.inProgress ? ", up to today" : ""}.</Fine></Rise>
                  : w.coverage?.inProgress ? <Rise i={4}><Fine>The year isn't over: this is up to today.</Fine></Rise> : null}
              </div>
            ) : i === last ? (
              <div className="flex flex-col gap-[0.9em]">
                <SummaryCard w={w} />
                <ShareButtons w={w} />
                <div className="flex justify-center gap-[0.6em]">
                  <button onClick={() => setI(0)} className="rounded-full px-[1.2em] py-[0.6em] text-[0.8em] font-bold text-white transition hover:bg-white/15" style={ghost}>Watch again</button>
                  <button onClick={onAll} className="rounded-full px-[1.2em] py-[0.6em] text-[0.8em] font-bold text-white transition hover:bg-white/15" style={ghost}>See it all</button>
                </div>
              </div>
            ) : card?.node}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}

/* ── see it all ───────────────────────────────────────────────────────────── */

function All({ w, hh, head }: { w: W; hh?: WHousehold; head: ReactNode }) {
  const cards = useMemo(() => buildCards(w, hh), [w, hh]);
  return (
    <div className="relative min-h-screen" style={{ background: INK }}>
      <div className="relative mx-auto w-full max-w-[1500px] px-4 pb-24 pt-5 sm:px-8">
        {head}
        <div className="mt-6 grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:gap-6">
          <div className="lg:sticky lg:top-6" style={{ fontSize: "clamp(15px, 0.5vw + 11px, 19px)" }}>
            <SummaryCard w={w} />
            <div className="mt-4"><ShareButtons w={w} /></div>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3" style={{ fontSize: "clamp(13.5px, 0.35vw + 10.5px, 17px)" }}>
            {cards.map((c) => (
              <section key={c.id} aria-label={c.label} className="relative overflow-hidden rounded-3xl p-5 sm:p-6"
                style={{ background: "linear-gradient(160deg, rgba(246,246,251,0.07), rgba(246,246,251,0.025))", boxShadow: "inset 0 0 0 1px rgba(246,246,251,0.09)" }}>
                {c.bg?.art || c.bg?.poster ? (
                  <Img aria-hidden alt="" loading="lazy" decoding="async" src={cardSized(c.bg.art) || c.bg.poster || undefined}
                    onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }}
                    className="pointer-events-none absolute inset-0 h-full w-full object-cover" style={{ opacity: 0.16, filter: "blur(14px)", transform: "scale(1.1)" }} />
                ) : null}
                <div className="relative">{c.node}</div>
              </section>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ── the page ─────────────────────────────────────────────────────────────── */

function Shell({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  return (
    <div className="grid min-h-screen place-items-center px-8 text-center" style={{ background: INK }}>
      <div className="max-w-[440px]">
        {children}
        <button onClick={onClose} className="mt-6 rounded-full px-6 py-3 text-[14px] font-bold text-white" style={{ background: "var(--color-brand)" }}>Back to Marquee</button>
      </div>
    </div>
  );
}

export default function Wrapped() {
  const nav = useNavigate();
  const { profile } = useProfile();
  const reduced = !!useReducedMotion();
  const [sp, setSp] = useSearchParams();
  const yearQ = parseInt(sp.get("year") || "", 10) || undefined;
  const user = sp.get("user") || "";
  const all = sp.get("view") === "all";
  const accent = profile?.color || TINTS[0];

  const { data: me, isLoading: meLoading } = useQuery({ queryKey: ["me"], queryFn: api.me, staleTime: Infinity, retry: false });
  const owner = !!me?.studio;
  const yearsQ = useQuery({ queryKey: ["wrapped-years", profile?.id ?? ""], queryFn: wrappedApi.years, staleTime: 600_000, retry: false });
  const mineQ = useQuery({ queryKey: ["wrapped", profile?.id ?? "", yearQ ?? 0], queryFn: () => wrappedApi.mine(yearQ), enabled: !user, staleTime: 600_000 });
  // the owner's extra: the household card, and anyone else's Wrapped by name
  const studioQ = useQuery({ queryKey: ["wrapped-studio", profile?.id ?? "", yearQ ?? 0, user], queryFn: () => wrappedApi.studio(yearQ, user || undefined), enabled: owner, staleTime: 600_000, retry: false });

  const w = user ? studioQ.data?.person : mineQ.data;
  const hh = owner ? studioQ.data?.household : undefined;
  const loading = user ? (meLoading || (owner && studioQ.isLoading)) : mineQ.isLoading;

  const close = useCallback(() => { if (window.history.length > 1) nav(-1); else nav("/"); }, [nav]);
  const patch = useCallback((kv: Record<string, string | null>) => {
    const n = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(kv)) { if (v) n.set(k, v); else n.delete(k); }
    setSp(n, { replace: true });
  }, [sp, setSp]);

  const mode = useMemo<Mode>(() => ({ flat: all, reduced, accent }), [all, reduced, accent]);

  if (loading) {
    return <div className="grid min-h-screen place-items-center" style={{ background: INK }}><div className="h-10 w-10 animate-spin rounded-full border-2 border-white/20 border-t-white/80" /></div>;
  }
  if (!w) {
    return <Shell onClose={close}><h1 className="font-display text-[28px] font-black text-white">Wrapped couldn't be opened</h1><p className="mt-2 text-[14px]" style={{ color: "var(--color-fog-500)" }}>Try again in a moment.</p></Shell>;
  }

  const years = (yearsQ.data?.years || []).filter((y) => y.enough);
  const people = (hh?.people || []).filter((p) => p.enough);
  const pickers = (
    <>
      {!user && years.length > 1 ? <Dropdown label="Year" value={String(w.year)} options={years.map((y) => ({ id: String(y.year), label: String(y.year) }))} onSelect={(id) => patch({ year: id })} /> : null}
      {owner && people.length ? <Dropdown label="Whose" value={user} options={[{ id: "", label: "Mine" }, ...people.map((p) => ({ id: p.name, label: p.name }))]} onSelect={(id) => patch({ user: id || null })} /> : null}
    </>
  );

  if (!w.enough || !w.totals) {
    const t = w.totals;
    return (
      <Shell onClose={close}>
        <h1 className="font-display text-[28px] font-black text-white" style={{ overflowWrap: "anywhere" }}>{user ? `${user}'s` : "Your"} {w.year} Wrapped isn't ready yet</h1>
        <p className="mt-2 text-[14px] leading-relaxed" style={{ color: "var(--color-fog-500)" }}>
          It needs at least {w.need.plays} plays over {w.need.days} different days to have something true to say.
          {t ? ` So far: ${plural(t.plays, "play")} over ${plural(t.days, "day")}.` : " Nothing has been watched under this name yet."}
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">{pickers}</div>
      </Shell>
    );
  }

  return (
    <ModeCtx.Provider value={mode}>
      {all ? (
        <All w={w} hh={hh} head={
          <div className="flex flex-wrap items-center gap-3">
            <button onClick={close} aria-label="Back" className="grid h-10 w-10 place-items-center rounded-full transition hover:bg-white/15" style={{ background: "rgba(246,246,251,0.08)" }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.4"><path d="m15 5-7 7 7 7" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-black uppercase tracking-[0.26em]" style={{ color: accent }}>Marquee Wrapped</div>
              <h1 className="font-display text-[26px] font-black leading-tight tracking-[-0.02em] text-white sm:text-[34px]" style={{ overflowWrap: "anywhere" }}>{w.name ? `${w.name}'s ${w.year}` : w.year}</h1>
            </div>
            <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
              {pickers}
              <button onClick={() => patch({ view: null })} className="flex items-center gap-2 rounded-full px-4 py-2 text-[13px] font-bold text-white transition hover:brightness-110" style={{ background: accent }}>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>Play the story
              </button>
            </div>
          </div>
        } />
      ) : (
        <Story key={`${w.year}|${user}`} w={w} hh={hh} onClose={close} onAll={() => patch({ view: "all" })} />
      )}
    </ModeCtx.Provider>
  );
}
