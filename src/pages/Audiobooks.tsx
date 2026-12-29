import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import type { Audiobook, AbCollectionCard, CoverBook } from "../lib/api";
import Img from "../components/Img";
import { fit } from "../lib/img";

const MotionLink = motion.create(Link);

export default function Audiobooks() {
  const { data, isLoading } = useQuery({ queryKey: ["audiobooks"], queryFn: () => api.audiobooks() });

  if (isLoading)
    return <div className="grid h-screen place-items-center"><div className="h-10 w-10 animate-spin rounded-full border-2 border-white/15 border-t-white/80" /></div>;

  const books = data?.books ?? [];
  if (!books.length)
    return (
      <div className="min-h-screen px-5 pt-[calc(env(safe-area-inset-top)+6rem)] sm:px-8">
        <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">Audiobooks</h1>
        <div className="mt-8 rounded-3xl p-10 text-center" style={{ background: "rgba(255,255,255,0.03)", color: "var(--color-fog-500)" }}>
          No audiobooks found. Point Marquee at your audiobook folder in Settings.
        </div>
      </div>
    );

  const featured = data?.featured ?? null;
  const listening = (data?.listening ?? []).filter((b) => b.id !== featured?.id);
  const collections = data?.collections ?? [];
  const multiShelves = (data?.shelves ?? []).filter((s) => s.count >= 2);
  const singles = (data?.shelves ?? []).filter((s) => s.count === 1).flatMap((s) => s.books);

  return (
    <div className="min-h-screen pb-[calc(env(safe-area-inset-bottom)+7rem)]" style={{ background: "#07070b" }}>
      {featured ? <Hero b={featured} /> : <div className="pt-20" />}

      <div className="mx-auto max-w-[1600px] px-5 sm:px-8">
        {listening.length > 0 ? (
          <Shelf title="Continue Listening">
            {listening.map((b) => <BookCard key={b.id} b={b} />)}
          </Shelf>
        ) : null}

        {collections.length > 0 ? (
          <section className="mt-12">
            <SectionHead title="Series &amp; Collections" />
            <div className="rail -mx-1 flex gap-5 overflow-x-auto px-1 pb-3">
              {collections.map((c) => <CollectionCard key={c.id} c={c} />)}
            </div>
          </section>
        ) : null}

        {multiShelves.map((s) => (
          <Shelf key={s.author} title={s.author === "Unknown" ? "More audiobooks" : s.author} sub={`${s.count} ${s.count === 1 ? "book" : "books"}`}>
            {s.books.map((b) => <BookCard key={b.id} b={b} />)}
          </Shelf>
        ))}

        {singles.length > 0 ? (
          <section className="mt-12">
            <SectionHead title="More in Your Library" />
            <div className="grid gap-x-5 gap-y-7" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(120px, 1fr))" }}>
              {singles.map((b) => <BookCard key={b.id} b={b} grid />)}
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}

// ───────────────────────── hero ─────────────────────────
function Hero({ b }: { b: Audiobook }) {
  const pct = b.progress?.pct ?? 0;
  return (
    <div className="relative overflow-hidden">
      {/* ambient blurred cover */}
      {b.cover ? (
        <div className="absolute inset-0" style={{ backgroundImage: `url(${fit(b.cover, 48)})`, backgroundSize: "cover", backgroundPosition: "center", filter: "blur(60px) saturate(135%)", transform: "scale(1.25)", opacity: 0.6 }} />
      ) : null}
      <div className="absolute inset-0" style={{ background: "linear-gradient(to bottom, rgba(7,7,11,0.55) 0%, rgba(7,7,11,0.8) 55%, #07070b 100%)" }} />
      <div className="relative mx-auto flex max-w-[1600px] flex-col items-center gap-7 px-5 pb-10 pt-[calc(env(safe-area-inset-top)+6rem)] text-center sm:flex-row sm:items-end sm:gap-10 sm:px-8 sm:pb-12 sm:text-left">
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }} className="w-[180px] shrink-0 sm:w-[216px]">
          <BookArt b={b} />
        </motion.div>
        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, delay: 0.08 }} className="min-w-0 flex-1 pb-1">
          <div className="mb-2 flex items-center justify-center gap-2 text-[12px] font-bold uppercase tracking-[0.14em] sm:justify-start" style={{ color: "var(--color-brand)" }}>
            <HeadphonesIcon s={13} />
            {pct > 0 ? "Continue Listening" : "Featured"}
          </div>
          <h1 className="font-display text-3xl font-extrabold leading-[1.02] tracking-tight sm:text-5xl" style={{ textWrap: "balance" }}>{b.title}</h1>
          <p className="mt-2 text-[15px] font-semibold sm:text-[17px]" style={{ color: "var(--color-fog-300)" }}>{b.author}</p>
          {b.series ? <p className="mt-1 text-[13px]" style={{ color: "var(--color-fog-600)" }}>{b.series}{b.seriesIndex ? ` · Book ${b.seriesIndex}` : ""}</p> : null}
          <div className="mt-6 flex items-center justify-center gap-3 sm:justify-start">
            <Link to={`/audiobook/${b.id}`} className="inline-flex items-center gap-2.5 rounded-full bg-white px-7 py-3 text-[15px] font-bold text-black shadow-lg transition hover:bg-white/90 active:scale-[0.98]">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
              {pct > 0 ? "Resume" : "Listen"}
            </Link>
            {b.trackCount > 1 ? <span className="text-[13px] font-semibold" style={{ color: "var(--color-fog-500)" }}>{b.trackCount} chapters</span> : null}
          </div>
          {pct > 0 ? (
            <div className="mx-auto mt-5 h-1 w-full max-w-[320px] overflow-hidden rounded-full bg-white/15 sm:mx-0">
              <div className="h-full rounded-full" style={{ width: `${pct}%`, background: "var(--color-brand)" }} />
            </div>
          ) : null}
        </motion.div>
      </div>
    </div>
  );
}

// ───────────────────────── sections ─────────────────────────
function SectionHead({ title }: { title: string }) {
  return <h2 className="mb-4 text-[21px] font-bold tracking-[-0.01em]" dangerouslySetInnerHTML={{ __html: title }} />;
}

function Shelf({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <section className="mt-12">
      <div className="mb-4 flex items-baseline gap-3">
        <h2 className="text-[21px] font-bold tracking-[-0.01em]">{title}</h2>
        {sub ? <span className="text-[13px] font-medium" style={{ color: "var(--color-fog-600)" }}>{sub}</span> : null}
      </div>
      <div className="rail -mx-1 flex gap-5 overflow-x-auto px-1 pb-3">{children}</div>
    </section>
  );
}

// ───────────────────────── book cover art ─────────────────────────
// A real portrait book cover (2:3) with a spine edge, drop shadow and a play badge.
export function BookArt({ b, className = "", badge = "play" }: { b: CoverBook; className?: string; badge?: "play" | "read" | "none" }) {
  const [ok, setOk] = useState(false);
  let h = 0;
  for (let i = 0; i < b.id.length; i++) h = (h * 31 + b.id.charCodeAt(i)) % 360;
  const grad = `linear-gradient(145deg, hsl(${h} 52% 32%), hsl(${(h + 45) % 360} 58% 15%))`;
  return (
    <div className={`group/ba relative aspect-[2/3] w-full overflow-hidden rounded-[10px] ${className}`}
         style={{ background: grad, boxShadow: "0 16px 40px rgba(0,0,0,0.55), 0 2px 6px rgba(0,0,0,0.4)" }}>
      {b.cover ? (
        <Img src={b.cover} alt={b.title} loading="lazy" decoding="async"
             className="h-full w-full object-cover" onLoad={() => setOk(true)}
             onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }} />
      ) : null}
      {!ok ? (
        <>
          {/* placeholder only: spine edge + title/author so a cover-less book still reads */}
          <div className="pointer-events-none absolute inset-y-0 left-0 w-[10px]" style={{ background: "linear-gradient(to right, rgba(0,0,0,0.38), rgba(0,0,0,0.08) 55%, transparent)" }} />
          <div className="pointer-events-none absolute inset-0 flex flex-col justify-end p-3" style={{ background: "linear-gradient(to top, rgba(0,0,0,0.5), transparent 60%)" }}>
            <div className="text-[13px] font-bold leading-tight text-white/95" style={{ textWrap: "balance" }}>{b.title}</div>
            <div className="mt-0.5 text-[11px] font-medium text-white/70">{b.author}</div>
          </div>
        </>
      ) : null}
      {/* media badge — play (audiobook) or reader glyph (ebook) */}
      {badge !== "none" ? (
        <div className="pointer-events-none absolute bottom-2 right-2 grid h-8 w-8 place-items-center rounded-full bg-black/55 text-white backdrop-blur transition group-hover/ba:bg-[var(--color-brand)]">
          {badge === "read"
            ? <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 6.5C10.5 5 8 4.5 4 5v13c4-.5 6.5 0 8 1.5M12 6.5C13.5 5 16 4.5 20 5v13c-4-.5-6.5 0-8 1.5M12 6.5v13" strokeLinecap="round" strokeLinejoin="round" /></svg>
            : <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>}
        </div>
      ) : null}
    </div>
  );
}

function BookCard({ b, grid = false }: { b: Audiobook; grid?: boolean }) {
  const pct = b.progress?.pct ?? 0;
  return (
    <MotionLink to={`/audiobook/${b.id}`} whileHover={{ y: -5 }} transition={{ type: "spring", stiffness: 360, damping: 25 }}
                className={grid ? "group block w-full text-left" : "group block w-[132px] shrink-0 text-left sm:w-[148px]"}>
      <BookArt b={b} />
      {pct > 0 ? (
        <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-white/12">
          <div className="h-full rounded-full" style={{ width: `${pct}%`, background: "var(--color-brand)" }} />
        </div>
      ) : null}
      <div className={pct > 0 ? "mt-1.5 px-0.5" : "mt-2.5 px-0.5"}>
        <div className="truncate text-[13px] font-semibold" style={{ color: "var(--color-fog-100)" }}>{b.title}</div>
        <div className="truncate text-[11.5px]" style={{ color: "var(--color-fog-700)" }}>
          {b.series && b.seriesIndex ? `Book ${b.seriesIndex}` : b.author}
        </div>
      </div>
    </MotionLink>
  );
}

// ───────────────────────── collection (series) card ─────────────────────────
function CollectionCard({ c }: { c: AbCollectionCard }) {
  const covers = c.covers.slice(0, 3);
  return (
    <MotionLink to={`/audiobook-collection/${c.id}`} whileHover={{ y: -5 }} transition={{ type: "spring", stiffness: 340, damping: 24 }}
                className="group block w-[260px] shrink-0 text-left sm:w-[300px]">
      <div className="relative aspect-[16/10] overflow-hidden rounded-2xl ring-1 ring-inset ring-white/10"
           style={{ background: "linear-gradient(135deg,#17151f,#0b0a12)", boxShadow: "0 16px 40px rgba(0,0,0,0.5)" }}>
        {/* real series backdrop (from its adaptation), softly behind the covers */}
        {c.background ? (
          <>
            <div className="absolute inset-0" style={{ backgroundImage: `url(${fit(c.background, Math.min(480, window.innerWidth - 40))})`, backgroundSize: "cover", backgroundPosition: "center 30%", opacity: 0.45 }} />
            <div className="absolute inset-0" style={{ background: "linear-gradient(to top, rgba(8,7,13,0.92), rgba(8,7,13,0.55))" }} />
          </>
        ) : null}
        {/* fanned covers (like a hand of cards) — spread from the bottom so each
            cover stays visible, with the front one upright and centered */}
        <div className="absolute inset-0 grid place-items-center">
          <div className="relative flex h-[82%] items-end justify-center">
            {covers.map((src, i) => {
              const pos = i - (covers.length - 1) / 2;         // …-1, 0, 1…
              const isC = Math.abs(pos) < 0.5;
              return (
                <div key={i} className="absolute bottom-0 overflow-hidden rounded-md bg-[#0d0c15] shadow-[0_8px_22px_rgba(0,0,0,0.6)] ring-1 ring-white/10 transition-transform duration-300 group-hover:scale-[1.03]"
                     style={{ height: isC ? "100%" : "86%", aspectRatio: "2 / 3",
                              transform: `translateX(${pos * 54}px) rotate(${pos * 11}deg)`,
                              transformOrigin: "bottom center", zIndex: isC ? 5 : 3 - Math.abs(pos) }}>
                  <Img src={src} alt="" loading="lazy" className="h-full w-full object-cover" onError={(e) => { (e.currentTarget as HTMLImageElement).style.opacity = "0"; }} />
                </div>
              );
            })}
          </div>
        </div>
        <div className="absolute right-2.5 top-2.5">
          <span className="rounded-full bg-black/60 px-2.5 py-0.5 text-[11px] font-bold text-white backdrop-blur">{c.count} books</span>
        </div>
      </div>
      <div className="mt-2.5 px-0.5">
        <div className="truncate text-[14px] font-bold" style={{ color: "var(--color-fog-100)" }}>{c.name}</div>
        <div className="truncate text-[12px]" style={{ color: "var(--color-fog-600)" }}>{c.author}</div>
      </div>
    </MotionLink>
  );
}

function HeadphonesIcon({ s = 14 }: { s?: number }) {
  return <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M3 18V9a9 9 0 0 1 18 0v9M3 18a2 2 0 0 0 2 2h1a1 1 0 0 0 1-1v-4a1 1 0 0 0-1-1H3m18 0h-3a1 1 0 0 0-1 1v4a1 1 0 0 0 1 1h1a2 2 0 0 0 2-2" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}
