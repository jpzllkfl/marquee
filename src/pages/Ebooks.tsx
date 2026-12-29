import { useQuery } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import type { Ebook, EbCollectionCard } from "../lib/api";
import { BookArt } from "./Audiobooks";
import Img from "../components/Img";
import { fit } from "../lib/img";

const MotionLink = motion.create(Link);

export default function Ebooks() {
  const { data, isLoading } = useQuery({ queryKey: ["ebooks"], queryFn: () => api.ebooks() });

  if (isLoading)
    return <div className="grid h-screen place-items-center"><div className="h-10 w-10 animate-spin rounded-full border-2 border-white/15 border-t-white/80" /></div>;

  const books = data?.books ?? [];
  if (!books.length)
    return (
      <div className="min-h-screen px-5 pt-[calc(env(safe-area-inset-top)+6rem)] sm:px-8">
        <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">Books</h1>
        <div className="mt-8 rounded-3xl p-10 text-center" style={{ background: "rgba(255,255,255,0.03)", color: "var(--color-fog-500)" }}>
          No ebooks found. Point Marquee at your ebook folder in Settings.
        </div>
      </div>
    );

  const featured = data?.featured ?? null;
  const reading = (data?.reading ?? []).filter((b) => b.id !== featured?.id);
  const collections = data?.collections ?? [];
  const multi = (data?.shelves ?? []).filter((s) => s.count >= 2);
  const singles = (data?.shelves ?? []).filter((s) => s.count === 1).flatMap((s) => s.books);

  return (
    <div className="min-h-screen pb-[calc(env(safe-area-inset-bottom)+7rem)]" style={{ background: "#07070b" }}>
      {featured ? <Hero b={featured} /> : <div className="pt-20" />}
      <div className="mx-auto max-w-[1600px] px-5 sm:px-8">
        {reading.length > 0 ? <Shelf title="Continue Reading">{reading.map((b) => <Card key={b.id} b={b} />)}</Shelf> : null}
        {collections.length > 0 ? (
          <section className="mt-12">
            <h2 className="mb-4 text-[21px] font-bold tracking-[-0.01em]">Series &amp; Collections</h2>
            <div className="rail -mx-1 flex gap-5 overflow-x-auto px-1 pb-3">{collections.map((c) => <Coll key={c.id} c={c} />)}</div>
          </section>
        ) : null}
        {multi.map((s) => <Shelf key={s.author} title={s.author} sub={`${s.count} books`}>{s.books.map((b) => <Card key={b.id} b={b} />)}</Shelf>)}
        {singles.length > 0 ? (
          <section className="mt-12">
            <h2 className="mb-4 text-[21px] font-bold tracking-[-0.01em]">More in Your Library</h2>
            <div className="grid gap-x-5 gap-y-7" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(120px, 1fr))" }}>
              {singles.map((b) => <Card key={b.id} b={b} grid />)}
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}

function Hero({ b }: { b: Ebook }) {
  const pct = b.progress?.pct ?? 0;
  return (
    <div className="relative overflow-hidden">
      {b.cover ? <div className="absolute inset-0" style={{ backgroundImage: `url(${fit(b.cover, 48)})`, backgroundSize: "cover", backgroundPosition: "center", filter: "blur(60px) saturate(135%)", transform: "scale(1.25)", opacity: 0.6 }} /> : null}
      <div className="absolute inset-0" style={{ background: "linear-gradient(to bottom, rgba(7,7,11,0.55), rgba(7,7,11,0.8) 55%, #07070b)" }} />
      <div className="relative mx-auto flex max-w-[1600px] flex-col items-center gap-7 px-5 pb-10 pt-[calc(env(safe-area-inset-top)+6rem)] text-center sm:flex-row sm:items-end sm:gap-10 sm:px-8 sm:pb-12 sm:text-left">
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }} className="w-[180px] shrink-0 sm:w-[216px]">
          <BookArt b={b} badge="read" />
        </motion.div>
        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, delay: 0.08 }} className="min-w-0 flex-1 pb-1">
          <div className="mb-2 flex items-center justify-center gap-2 text-[12px] font-bold uppercase tracking-[0.14em] sm:justify-start" style={{ color: "var(--color-brand)" }}>
            {pct > 0 ? "Continue Reading" : "Featured"}
          </div>
          <h1 className="font-display text-3xl font-extrabold leading-[1.02] tracking-tight sm:text-5xl" style={{ textWrap: "balance" }}>{b.title}</h1>
          <p className="mt-2 text-[15px] font-semibold sm:text-[17px]" style={{ color: "var(--color-fog-300)" }}>{b.author}</p>
          {b.series ? <p className="mt-1 text-[13px]" style={{ color: "var(--color-fog-600)" }}>{b.series}{b.seriesIndex ? ` · Book ${b.seriesIndex}` : ""}</p> : null}
          <div className="mt-6 flex items-center justify-center gap-3 sm:justify-start">
            <Link to={`/ebook/${b.id}`} className="inline-flex items-center gap-2.5 rounded-full bg-white px-7 py-3 text-[15px] font-bold text-black shadow-lg transition hover:bg-white/90 active:scale-[0.98]">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M12 6.5C10.5 5 8 4.5 4 5v13c4-.5 6.5 0 8 1.5M12 6.5C13.5 5 16 4.5 20 5v13c-4-.5-6.5 0-8 1.5M12 6.5v13" strokeLinecap="round" strokeLinejoin="round" /></svg>
              {pct > 0 ? "Keep Reading" : "Read"}
            </Link>
            {pct > 0 ? <span className="text-[13px] font-semibold" style={{ color: "var(--color-fog-500)" }}>{pct}%</span> : null}
          </div>
        </motion.div>
      </div>
    </div>
  );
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

function Card({ b, grid = false }: { b: Ebook; grid?: boolean }) {
  const pct = b.progress?.pct ?? 0;
  return (
    <MotionLink to={`/ebook/${b.id}`} whileHover={{ y: -5 }} transition={{ type: "spring", stiffness: 360, damping: 25 }}
                className={grid ? "group block w-full text-left" : "group block w-[132px] shrink-0 text-left sm:w-[148px]"}>
      <BookArt b={b} badge="read" />
      {pct > 0 ? <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-white/12"><div className="h-full rounded-full" style={{ width: `${pct}%`, background: "var(--color-brand)" }} /></div> : null}
      <div className={pct > 0 ? "mt-1.5 px-0.5" : "mt-2.5 px-0.5"}>
        <div className="truncate text-[13px] font-semibold" style={{ color: "var(--color-fog-100)" }}>{b.title}</div>
        <div className="truncate text-[11.5px]" style={{ color: "var(--color-fog-700)" }}>{b.series && b.seriesIndex ? `Book ${b.seriesIndex}` : b.author}</div>
      </div>
    </MotionLink>
  );
}

function Coll({ c }: { c: EbCollectionCard }) {
  const covers = c.covers.slice(0, 3);
  return (
    <MotionLink to={`/ebook-collection/${c.id}`} whileHover={{ y: -5 }} transition={{ type: "spring", stiffness: 340, damping: 24 }}
                className="group block w-[260px] shrink-0 text-left sm:w-[300px]">
      <div className="relative aspect-[16/10] overflow-hidden rounded-2xl ring-1 ring-inset ring-white/10" style={{ background: "linear-gradient(135deg,#17151f,#0b0a12)", boxShadow: "0 16px 40px rgba(0,0,0,0.5)" }}>
        {c.background ? (<>
          <div className="absolute inset-0" style={{ backgroundImage: `url(${fit(c.background, Math.min(480, window.innerWidth - 40))})`, backgroundSize: "cover", backgroundPosition: "center 30%", opacity: 0.45 }} />
          <div className="absolute inset-0" style={{ background: "linear-gradient(to top, rgba(8,7,13,0.92), rgba(8,7,13,0.55))" }} />
        </>) : null}
        <div className="absolute inset-0 grid place-items-center">
          <div className="relative flex h-[82%] items-end justify-center">
            {covers.map((src, i) => {
              const pos = i - (covers.length - 1) / 2;
              const isC = Math.abs(pos) < 0.5;
              return (
                <div key={i} className="absolute bottom-0 overflow-hidden rounded-md bg-[#0d0c15] shadow-[0_8px_22px_rgba(0,0,0,0.6)] ring-1 ring-white/10 transition-transform duration-300 group-hover:scale-[1.03]"
                     style={{ height: isC ? "100%" : "86%", aspectRatio: "2 / 3", transform: `translateX(${pos * 54}px) rotate(${pos * 11}deg)`, transformOrigin: "bottom center", zIndex: isC ? 5 : 3 - Math.abs(pos) }}>
                  <Img src={src} alt="" loading="lazy" className="h-full w-full object-cover" onError={(e) => { (e.currentTarget as HTMLImageElement).style.opacity = "0"; }} />
                </div>
              );
            })}
          </div>
        </div>
        <div className="absolute right-2.5 top-2.5"><span className="rounded-full bg-black/60 px-2.5 py-0.5 text-[11px] font-bold text-white backdrop-blur">{c.count} books</span></div>
      </div>
      <div className="mt-2.5 px-0.5">
        <div className="truncate text-[14px] font-bold" style={{ color: "var(--color-fog-100)" }}>{c.name}</div>
        <div className="truncate text-[12px]" style={{ color: "var(--color-fog-600)" }}>{c.author}</div>
      </div>
    </MotionLink>
  );
}
