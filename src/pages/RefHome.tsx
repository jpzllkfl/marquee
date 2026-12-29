import { useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { api, runtime, fmtTime } from "../lib/api";
import type { Item, Row as RowT } from "../lib/api";
import { LogoMark } from "../components/Logo";
import Img from "../components/Img";

/* REFERENCE ONLY — /ref. A Home built to the Apple TV bar: true black, big
   headers with chevrons + subtitles, cards labelled below, cinematic landscape
   "recently watched", art library tiles, a floating capsule tab bar. */

function Head({ title, sub, chev = true }: { title: string; sub?: string; chev?: boolean }) {
  return (
    <div className="mb-3.5 px-5 sm:px-10">
      <div className="flex items-center gap-1.5">
        <h2 className="text-[22px] font-bold tracking-[-0.02em] sm:text-[25px]">{title}</h2>
        {chev ? <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.55)" strokeWidth="2.6" className="mt-0.5"><path d="m9 6 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" /></svg> : null}
      </div>
      {sub ? <p className="mt-0.5 text-[13.5px]" style={{ color: "var(--color-fog-500)" }}>{sub}</p> : null}
    </div>
  );
}

function Rail({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  return <div ref={ref} className="rail flex gap-3.5 overflow-x-auto px-5 pb-1 sm:px-10">{children}</div>;
}

function RecentCard({ it }: { it: Item }) {
  const art = it.art || `/img?rk=${it.showRk || it.id}&t=art`;
  const left = it.progress && it.duration ? Math.round((it.duration * (100 - it.progress)) / 100 / 60000) : 0;
  return (
    <Link to={`/watch/${it.id}`} className="group relative block w-[290px] shrink-0 sm:w-[360px]">
      <div className="relative aspect-video overflow-hidden rounded-[14px]" style={{ background: "var(--color-ink-850)", boxShadow: "0 16px 40px rgba(0,0,0,0.55)" }}>
        <Img src={art} alt="" loading="lazy" className="h-full w-full object-cover" />
        <div className="pointer-events-none absolute inset-0" style={{ background: "linear-gradient(to top, rgba(0,0,0,0.9) 3%, transparent 46%)" }} />
        <button className="absolute right-2.5 top-2.5 grid h-7 w-7 place-items-center rounded-full opacity-0 transition group-hover:opacity-100" style={{ background: "rgba(0,0,0,0.5)", backdropFilter: "blur(6px)" }} onClick={(e) => e.preventDefault()}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="#fff"><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></svg>
        </button>
        <div className="absolute inset-x-0 bottom-0 flex items-end gap-2.5 p-3.5">
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" className="mb-[3px] shrink-0 opacity-90"><path d="M3 12a9 9 0 1 0 3-6.7" strokeLinecap="round" /><path d="M3 4v4h4" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <div className="min-w-0">
            <div className="truncate text-[15.5px] font-semibold tracking-[-0.01em]">{it.show || it.title}</div>
            <div className="truncate text-[12.5px]" style={{ color: "rgba(255,255,255,0.7)" }}>{it.sub || (it.year ? String(it.year) : "")}{left ? `  ·  ${left < 60 ? `${left}m` : fmtTime(left * 60)} left` : ""}</div>
          </div>
        </div>
        {it.progress ? <div className="absolute inset-x-0 bottom-0 h-[3px]" style={{ background: "rgba(255,255,255,0.25)" }}><div className="h-full" style={{ width: `${it.progress}%`, background: "#fff" }} /></div> : null}
      </div>
    </Link>
  );
}

function LibraryTile({ kind, to, label }: { kind: string; to: string; label: string }) {
  const { data } = useQuery({ queryKey: ["reflib", kind], queryFn: () => api.library(kind, { sort: "random", size: 1 }), staleTime: 300_000 });
  const it = data?.items?.[0];
  const art = it ? (it.art || `/img?rk=${it.id}&t=art`) : "";
  return (
    <Link to={to} className="group block w-[220px] shrink-0 sm:w-[248px]">
      <div className="relative aspect-[16/10] overflow-hidden rounded-[14px]" style={{ background: "var(--color-ink-850)", boxShadow: "0 14px 34px rgba(0,0,0,0.5)" }}>
        {art ? <Img src={art} alt="" className="h-full w-full object-cover transition-transform duration-[600ms] group-hover:scale-[1.06]" /> : null}
        <div className="absolute inset-0" style={{ background: "linear-gradient(to top, rgba(0,0,0,0.82), rgba(0,0,0,0.12) 55%, rgba(0,0,0,0.35))" }} />
        <div className="absolute inset-x-0 bottom-0 p-3.5">
          <div className="text-[17px] font-bold tracking-[-0.01em]" style={{ textShadow: "0 2px 10px rgba(0,0,0,0.6)" }}>{label}</div>
        </div>
      </div>
    </Link>
  );
}

function Poster({ it }: { it: Item }) {
  const genre = it.genres?.[0];
  return (
    <Link to={`/title/${it.id}`} className="group block w-[132px] shrink-0 sm:w-[158px]">
      <div className="relative aspect-[2/3] overflow-hidden rounded-[10px] ring-1 ring-inset ring-white/[0.07]" style={{ background: "var(--color-ink-800)", boxShadow: "0 8px 22px rgba(0,0,0,0.45)" }}>
        {it.poster ? <Img src={it.poster} alt="" loading="lazy" className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.05]" /> : <div className="grid h-full w-full place-items-center px-2 text-center text-[12px]" style={{ color: "var(--color-fog-500)" }}>{it.title}</div>}
      </div>
      <div className="mt-2 px-0.5">
        <div className="truncate text-[13px] font-semibold tracking-[-0.01em]">{it.title}</div>
        <div className="truncate text-[11.5px] font-medium" style={{ color: "var(--color-fog-600,#7a7a90)" }}>{genre || it.sub || (it.year ? String(it.year) : "")}</div>
      </div>
    </Link>
  );
}

function RankRow({ items }: { items: Item[] }) {
  return (
    <Rail>
      {items.slice(0, 10).map((it, i) => (
        <Link key={it.id} to={`/title/${it.id}`} className="group flex shrink-0 items-end">
          <span className="mr-[-16px] select-none font-display text-[96px] font-black leading-[0.8]" style={{ color: "#0a0a0e", WebkitTextStroke: "2.5px rgba(255,255,255,0.4)" }}>{i + 1}</span>
          <div className="w-[124px] sm:w-[146px]">
            <div className="relative aspect-[2/3] overflow-hidden rounded-[10px] ring-1 ring-inset ring-white/[0.07]" style={{ boxShadow: "0 8px 22px rgba(0,0,0,0.5)" }}>
              {it.poster ? <Img src={it.poster} alt="" loading="lazy" className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.05]" /> : null}
            </div>
            <div className="mt-2 truncate text-center text-[11.5px] font-medium" style={{ color: "var(--color-fog-500)" }}>{it.genres?.[0] || (it.kind === "movie" ? "Movie" : "Series")}</div>
          </div>
        </Link>
      ))}
    </Rail>
  );
}

function Spotlight({ it, badge }: { it: Item; badge?: string }) {
  return (
    <div className="px-5 sm:px-10">
      <Link to={`/title/${it.id}`} className="group relative block overflow-hidden rounded-[20px]" style={{ boxShadow: "0 22px 60px rgba(0,0,0,0.55)" }}>
        <div className="relative aspect-[5/6] w-full sm:aspect-[16/8]">
          <Img src={it.art || `/img?rk=${it.id}&t=art`} alt="" className="h-full w-full object-cover transition-transform duration-[700ms] group-hover:scale-[1.03]" style={{ objectPosition: "center 25%" }} />
          <div className="absolute inset-0" style={{ background: "linear-gradient(to top, rgba(0,0,0,0.88) 3%, rgba(0,0,0,0.1) 48%, transparent)" }} />
          <div className="absolute inset-x-0 bottom-0 p-5 sm:p-7">
            {badge ? <span className="mb-2.5 inline-block rounded-md bg-white/90 px-2.5 py-1 text-[11px] font-black uppercase tracking-wide text-black">{badge}</span> : null}
            {it.logo ? <Img src={it.logo} alt="" className="max-h-[64px] w-auto max-w-[74%] object-contain" style={{ filter: "drop-shadow(0 4px 16px rgba(0,0,0,0.8))" }} /> : <div className="font-display text-[34px] font-extrabold leading-none">{it.title}</div>}
            <div className="mt-2.5 flex items-center gap-2 text-[13.5px] font-semibold" style={{ color: "rgba(255,255,255,0.78)" }}>
              <LogoMark size={18} /><span>{it.kind === "movie" ? "Film" : "Series"}{it.genres?.[0] ? `  ·  ${it.genres[0]}` : ""}</span>
            </div>
          </div>
        </div>
      </Link>
    </div>
  );
}

const LIBS = [
  { kind: "movies", to: "/movies", label: "Movies" },
  { kind: "shows", to: "/shows", label: "TV Shows" },
  { kind: "kids", to: "/kids", label: "Kids" },
  { kind: "comedy", to: "/comedy", label: "Comedy" },
  { kind: "documentaries", to: "/documentaries", label: "Documentaries" },
  { kind: "anime", to: "/anime", label: "Anime" },
];

const TABS = [
  { to: "/", label: "Home", on: true, icon: <path d="M3 11 12 3l9 8M5 10v10h14V10" strokeLinecap="round" strokeLinejoin="round" /> },
  { to: "/live", label: "Live", icon: <><circle cx="12" cy="12" r="2" /><path d="M8.4 8.4a5 5 0 0 0 0 7.2M15.6 8.4a5 5 0 0 1 0 7.2M5.6 5.6a9 9 0 0 0 0 12.8M18.4 5.6a9 9 0 0 1 0 12.8" strokeLinecap="round" /></> },
  { to: "/universes", label: "Universes", icon: <><circle cx="12" cy="12" r="3" /><ellipse cx="12" cy="12" rx="10" ry="4.5" /><ellipse cx="12" cy="12" rx="10" ry="4.5" transform="rotate(60 12 12)" /></> },
  { to: "/studio", label: "Studio", icon: <><rect x="3" y="4" width="18" height="13" rx="2" /><path d="M8 21h8M12 17v4" strokeLinecap="round" /></> },
];

function FloatingTabs() {
  const nav = useNavigate();
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex justify-center pb-[calc(env(safe-area-inset-bottom,0px)+10px)]">
      <div className="pointer-events-auto flex items-center gap-1 rounded-full px-2 py-1.5" style={{ background: "rgba(28,28,34,0.72)", backdropFilter: "blur(24px) saturate(160%)", border: "1px solid rgba(255,255,255,0.1)", boxShadow: "0 12px 40px rgba(0,0,0,0.5)" }}>
        {TABS.map((t) => (
          <button key={t.to} onClick={() => nav(t.to)} className="flex flex-col items-center gap-0.5 rounded-full px-4 py-1.5">
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke={t.on ? "var(--color-brand-soft)" : "rgba(255,255,255,0.62)"} strokeWidth="2">{t.icon}</svg>
            <span className="text-[10px] font-semibold" style={{ color: t.on ? "#fff" : "rgba(255,255,255,0.62)" }}>{t.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export default function RefHome() {
  const { data } = useQuery({ queryKey: ["home"], queryFn: api.home });
  const top10Q = useQuery({ queryKey: ["ref-top10"], queryFn: () => api.library("movies", { sort: "rating", size: 10 }), staleTime: 300_000 });
  if (!data) return <div className="grid h-screen place-items-center bg-black"><div className="h-9 w-9 animate-spin rounded-full border-2 border-white/15 border-t-white/80" /></div>;
  const hero = data.hero?.[0];
  const feat = data.hero?.[1] || data.hero?.[0];
  const rows: RowT[] = data.rows ?? [];
  const cont = rows.find((r) => r.kind === "continue");
  const others = rows.filter((r) => r.kind !== "continue");
  const top10 = top10Q.data?.items ?? [];

  return (
    <div className="min-h-screen pb-28" style={{ background: "#000" }}>
      {/* immersive billboard hero */}
      {hero ? (
        <section className="relative w-full overflow-hidden" style={{ height: "62vh", minHeight: 440 }}>
          <Img src={hero.art || `/img?rk=${hero.id}&t=art`} alt="" className="absolute inset-0 h-full w-full object-cover" style={{ objectPosition: "center 22%" }} />
          <div className="absolute inset-0" style={{ background: "linear-gradient(to top, #000 3%, rgba(0,0,0,0.25) 45%, rgba(0,0,0,0.35) 100%)" }} />
          <div className="absolute left-5 right-5 top-0 z-10 flex items-center justify-between pt-[calc(env(safe-area-inset-top,0px)+14px)]">
            <div className="flex items-center gap-2"><LogoMark size={30} /><span className="font-wordmark text-[15px] font-semibold uppercase tracking-[0.2em]">Marquee</span></div>
            <div className="flex items-center gap-3.5" style={{ color: "rgba(255,255,255,0.85)" }}>
              <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.2-3.2" strokeLinecap="round" /></svg>
              <span className="grid h-8 w-8 place-items-center rounded-full text-[13px] font-black ring-2 ring-white/20" style={{ background: "var(--ai,linear-gradient(135deg,#8b6cff,#d16bff))" }}>J</span>
            </div>
          </div>
          <div className="absolute inset-x-0 bottom-0 flex flex-col items-center gap-3.5 px-6 pb-7 text-center">
            {hero.logo ? <Img src={hero.logo} alt="" className="max-h-[120px] w-auto max-w-[80%] object-contain" style={{ filter: "drop-shadow(0 4px 20px rgba(0,0,0,0.85))" }} /> : <h1 className="text-4xl font-extrabold">{hero.title}</h1>}
            <div className="flex items-center gap-2 text-[13px] font-semibold" style={{ color: "rgba(255,255,255,0.82)" }}>
              <span className="uppercase tracking-[0.16em]" style={{ color: "var(--color-brand-soft)" }}>{hero.kind === "movie" ? "Film" : "Series"}</span>
              {hero.year ? <span>· {hero.year}</span> : null}{hero.duration ? <span>· {runtime(hero.duration)}</span> : null}
            </div>
            <div className="mt-1 flex items-center gap-2.5">
              <Link to={`/watch/${hero.id}`} className="inline-flex items-center gap-2 rounded-full bg-white px-7 py-2.5 text-[15px] font-bold text-black"><svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>Play</Link>
              <Link to={`/title/${hero.id}`} className="inline-flex items-center gap-2 rounded-full px-6 py-2.5 text-[15px] font-bold" style={{ background: "rgba(255,255,255,0.18)", backdropFilter: "blur(10px)" }}>More Info</Link>
            </div>
          </div>
        </section>
      ) : null}

      <div className="relative z-10 -mt-6 space-y-10">
        {cont ? <section><Head title="Continue Watching" /><Rail>{cont.items.map((it) => <RecentCard key={it.id} it={it} />)}</Rail></section> : null}
        {feat ? <section><Head title="In the Spotlight" chev={false} /><Spotlight it={feat} badge="New" /></section> : null}
        <section><Head title="Browse Libraries" chev={false} /><Rail>{LIBS.map((l) => <LibraryTile key={l.kind} {...l} />)}</Rail></section>
        {top10.length ? <section><Head title="Top 10 Movies" sub="The highest-rated in your library." /><RankRow items={top10} /></section> : null}
        {others.map((r, i) => (
          <section key={r.id}><Head title={r.title} sub={i === 0 ? "Fresh from your library." : undefined} /><Rail>{r.items.map((it) => <Poster key={it.id} it={it} />)}</Rail></section>
        ))}
      </div>

      <FloatingTabs />
    </div>
  );
}
