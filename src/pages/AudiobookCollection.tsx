import { useQuery } from "@tanstack/react-query";
import { useParams, useNavigate, Link } from "react-router-dom";
import { motion } from "framer-motion";
import { api } from "../lib/api";
import type { Audiobook } from "../lib/api";
import { BookArt } from "./Audiobooks";
import Img from "../components/Img";
import { fit } from "../lib/img";

const MotionLink = motion.create(Link);

export default function AudiobookCollection() {
  const { id } = useParams();
  const nav = useNavigate();
  const { data: c, isLoading } = useQuery({ queryKey: ["ab-collection", id], queryFn: () => api.audiobookCollection(id!) });

  if (isLoading)
    return <div className="grid h-screen place-items-center" style={{ background: "#07070b" }}><div className="h-10 w-10 animate-spin rounded-full border-2 border-white/15 border-t-white/80" /></div>;
  if (!c) return <div className="grid h-screen place-items-center" style={{ background: "#07070b", color: "var(--color-fog-500)" }}>Collection not found.</div>;

  const hero = c.covers[0] || c.books[0]?.cover || null;
  const bg = c.background || null;
  const next = c.books.find((b) => (b.progress?.pct ?? 0) > 0 && (b.progress?.pct ?? 0) < 98) || c.books[0];

  return (
    <div className="min-h-screen pb-[calc(env(safe-area-inset-bottom)+7rem)]" style={{ background: "#07070b" }}>
      <div className="relative overflow-hidden">
        {/* real landscape backdrop from the series' screen adaptation when we have one,
            else a blurred cover */}
        {bg ? (
          <div className="absolute inset-0" style={{ backgroundImage: `url(${fit(bg, window.innerWidth)})`, backgroundSize: "cover", backgroundPosition: "center 30%", opacity: 0.5 }} />
        ) : hero ? (
          <div className="absolute inset-0" style={{ backgroundImage: `url(${fit(hero, 48)})`, backgroundSize: "cover", backgroundPosition: "center", filter: "blur(70px) saturate(140%)", transform: "scale(1.3)", opacity: 0.55 }} />
        ) : null}
        <div className="absolute inset-0" style={{ background: "linear-gradient(to bottom, rgba(7,7,11,0.55), rgba(7,7,11,0.82) 60%, #07070b)" }} />

        <button onClick={() => nav(-1)} style={{ top: "calc(env(safe-area-inset-top, 0px) + 72px)" }} className="fixed left-4 z-30 grid h-10 w-10 place-items-center rounded-full bg-black/40 backdrop-blur transition hover:bg-black/60 sm:left-8" aria-label="Back">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.4"><path d="m15 6-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>

        <div className="relative mx-auto flex max-w-[1100px] flex-col items-center gap-7 px-5 pb-10 pt-28 text-center sm:flex-row sm:items-end sm:gap-10 sm:px-8 sm:text-left">
          {/* a clean row of upright covers */}
          <div className="flex h-[190px] shrink-0 items-end justify-center gap-3 sm:h-[210px]">
            {c.covers.slice(0, 3).map((src, i) => (
              <div key={i} className="h-full overflow-hidden rounded-[8px] bg-[#0d0c15] shadow-2xl ring-1 ring-white/10" style={{ aspectRatio: "2 / 3" }}>
                <Img src={src} alt="" className="h-full w-full object-cover" onError={(e) => { (e.currentTarget as HTMLImageElement).style.opacity = "0"; }} />
              </div>
            ))}
          </div>
          <div className="min-w-0 flex-1">
            <div className="mb-1.5 text-[12px] font-bold uppercase tracking-[0.14em]" style={{ color: "var(--color-brand)" }}>Series</div>
            <h1 className="font-display text-3xl font-extrabold leading-[1.03] tracking-tight sm:text-5xl" style={{ textWrap: "balance" }}>{c.name}</h1>
            <p className="mt-2 text-[15px] font-semibold sm:text-[17px]" style={{ color: "var(--color-fog-300)" }}>{c.author}</p>
            <p className="mt-1 text-[13px]" style={{ color: "var(--color-fog-600)" }}>{c.count} books</p>
            {next ? (
              <Link to={`/audiobook/${next.id}`} className="mt-6 inline-flex items-center gap-2.5 rounded-full bg-white px-7 py-3 text-[15px] font-bold text-black shadow-lg transition hover:bg-white/90 active:scale-[0.98]">
                <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
                {(next.progress?.pct ?? 0) > 0 ? `Resume Book ${next.seriesIndex ?? ""}`.trim() : "Start Listening"}
              </Link>
            ) : null}
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-[1100px] px-5 sm:px-8">
        <div className="flex flex-col gap-3">
          {c.books.map((b, i) => <BookRow key={b.id} b={b} n={i + 1} />)}
        </div>
      </div>
    </div>
  );
}

function BookRow({ b, n }: { b: Audiobook; n: number }) {
  const pct = b.progress?.pct ?? 0;
  return (
    <MotionLink to={`/audiobook/${b.id}`} whileHover={{ x: 3 }} transition={{ type: "spring", stiffness: 400, damping: 30 }}
                className="group flex items-center gap-4 rounded-2xl p-3 transition hover:bg-white/[0.04]">
      <div className="w-[58px] shrink-0"><BookArt b={b} /></div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px] font-black" style={{ background: "rgba(255,255,255,0.08)", color: "var(--color-fog-500)" }}>{b.seriesIndex ?? n}</span>
          <div className="truncate text-[15px] font-semibold" style={{ color: "var(--color-fog-100)" }}>{b.title}</div>
        </div>
        <div className="mt-0.5 truncate pl-7 text-[12.5px]" style={{ color: "var(--color-fog-600)" }}>
          {b.trackCount > 1 ? `${b.trackCount} chapters` : "1 file"}{pct > 0 ? ` · ${pct}% listened` : ""}
        </div>
        {pct > 0 ? (
          <div className="ml-7 mt-2 h-1 max-w-[320px] overflow-hidden rounded-full bg-white/12"><div className="h-full rounded-full" style={{ width: `${pct}%`, background: "var(--color-brand)" }} /></div>
        ) : null}
      </div>
      <div className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/8 text-white transition group-hover:bg-[var(--color-brand)]">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
      </div>
    </MotionLink>
  );
}
