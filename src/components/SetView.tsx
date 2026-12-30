import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { runtime, api, cleanTitle } from "../lib/api";
import type { SetDetail } from "../lib/api";
import { Ratings } from "./Ratings";
import { useQuery } from "@tanstack/react-query";
import { useLongPress, useItemMenu } from "./ItemMenu";
import { useHoverCard } from "./HoverCard";
import type { MenuTarget } from "./ItemMenu";
import SmartImg from "./SmartImg";
import Img from "./Img";
import { fit } from "../lib/img";
import { useWant, WANT_LABEL } from "../lib/want";
import { useThemeMusic } from "../lib/themeMusic";
import { noteSlot } from "../lib/warm";

const MotionLink = motion.create(Link);

function useIsPhone() {
  const [p, setP] = useState(() => (typeof window !== "undefined" ? window.innerWidth < 640 : false));
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 639px)");
    const on = () => setP(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return p;
}

export default function SetView({ data, eyebrow, ordered = false, posterHero = false, episodeMode = false, order, onOrder }: { data: SetDetail; eyebrow: string; ordered?: boolean; posterHero?: boolean; episodeMode?: boolean; order?: "release" | "chrono"; onOrder?: (o: "release" | "chrono") => void }) {
  const nav = useNavigate();
  const isPhone = useIsPhone();
  useThemeMusic(eyebrow === "Universe" ? "universe" : "collection", data.id);
  const accent = data.accent || "var(--color-brand)";
  const name = (data.name || data.title || "").replace(/ Collection$/, "");
  const items = data.items;
  const [view, setView] = useState<"timeline" | "collections">("timeline");
  const grid = data.grid || [];
  const hasCollections = ordered && grid.some((e) => e.type === "collection");
  const showColl = view === "collections" && hasCollections;
  const timeline = useMemo(() => buildTimeline(items, data.crossovers ?? [], data.eras ?? []), [items, data.crossovers, data.eras]);
  const upNextId = data.upNext?.id ?? null;
  // hero-treatment preview: ?t=A (poster wall) | B (duotone) | C (emblem)
  const [sp] = useSearchParams();
  const treatment = (sp.get("t") || "").toUpperCase();
  const wallPosters = useMemo(() => {
    const ps = items.map((i) => i.poster).filter(Boolean) as string[];
    return ps.length ? Array.from({ length: 32 }, (_, i) => ps[i % ps.length]) : [];
  }, [items]);
  // rotating hero: cycle MANY looks — several different backdrops × several treatments,
  // plus poster-wall variants — so it's always fresh and beautiful.
  const slides = useMemo(() => {
    const arts = (data.arts?.length ? data.arts : data.art ? [data.art] : []) as string[];
    // You chose a Detail BG → show ONLY that, cleanly, no rotation or poster-wall.
    if (data.artPinned && arts[0]) return [{ t: "art", src: arts[0], style: "cinematic" }];
    const artStyles = ["cinematic", "zoom", "pan", "duotone", "filmic", "spotlight"];
    const s: { t: string; src?: string; srcs?: string[]; style: string }[] = [];
    // real full backdrops of the universe lead — every era, each its own scene
    arts.forEach((src, i) => s.push({ t: "art", src, style: artStyles[i % artStyles.length] }));
    // then just a couple of "separated"/composite looks for spice
    if (wallPosters.length) s.push({ t: "posters", style: "blend" });
    if (arts.length >= 3) {
      const pick = (n: number) => Array.from(new Set(Array.from({ length: n }, (_, k) => arts[Math.round((k * (arts.length - 1)) / (n - 1))])));
      s.push({ t: "combo", style: "collage", srcs: pick(6) });
      s.push({ t: "combo", style: "triptych", srcs: pick(3) });
    }
    return s.length ? s : [{ t: "art", src: data.art || undefined, style: "cinematic" }];
  }, [data.arts, data.art, data.artPinned, wallPosters.length]);
  const [bgi, setBgi] = useState(() => (data.artChosen ? 0 : Math.floor(Math.random() * 100)));
  // A background the owner picked for a universe leads the rotation: the page opens on it, and
  // goes to it the moment it is picked.
  useEffect(() => { if (data.artChosen) setBgi(0); }, [data.artChosen, data.art]);
  // the logo's space on this page: the next collection or universe touched is fetched to fit it
  useEffect(() => { noteSlot("set-logo", data.logo); }, [data.logo]);
  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const id = setInterval(() => setBgi((i) => i + 1), 9000);
    return () => clearInterval(id);
  }, []);
  const forceSlide = sp.get("slide");
  const slide = (forceSlide && slides.find((x) => x.style === forceSlide)) || slides[bgi % slides.length];

  // Phones get a PORTRAIT hero (a landscape backdrop center-crops to nothing in a tall
  // frame). Collections use their poster; universes use a textless poster (artMobile).
  const mobileHeroSrc = posterHero ? data.poster || data.art : data.artMobile || data.art || data.poster;
  const mobilePortrait = posterHero || !!data.artMobile;

  const firstMovie = useMemo(() => items.find((i) => i.kind === "movie") || items[0], [items]);
  const go = (it?: import("../lib/api").Item) => { if (it) nav(episodeMode || it.kind === "movie" ? `/watch/${it.id}` : `/title/${it.id}`); };
  const play = () => go(episodeMode ? items[0] : firstMovie);

  // This page's own artwork: long-press (or right-click) the big picture, or the button top-right.
  // The editor opens on the tab for what is on screen here.
  const { data: me } = useQuery({ queryKey: ["me"], queryFn: api.me, staleTime: 300_000 });
  const artTarget: MenuTarget = {
    type: eyebrow === "Universe" ? "universe" : "collection", id: data.id, title: data.name || data.title || "",
    poster: data.poster ?? data.art ?? null, count: data.count,
    artKind: !isPhone ? "art" : posterHero ? "poster" : "artMobile",
  };
  // The owner's long-press (or right-click) on the big picture offers both: artwork and theme music.
  const heroLP = useLongPress({ ...artTarget, here: true }, { direct: !me?.studio, skipControls: true });
  const { open: openMenu } = useItemMenu();
  const up = data.upNext || null;
  const cont = () => up && go(up);
  // a film has no show and its sub is just "Film" — name it; an episode reads "Show · S1 · E2"
  const upLabel = up ? (up.isFilm || !up.show ? cleanTitle(up.title) : [cleanTitle(up.show), up.sub].filter(Boolean).join(" · ")) : "";
  const shuffle = () => {
    if (episodeMode) return go(items[Math.floor(Math.random() * items.length)]);
    const movies = items.filter((i) => i.kind === "movie");
    go((movies.length ? movies : items)[Math.floor(Math.random() * (movies.length || items.length))]);
  };

  const dot = <span style={{ color: "var(--color-fog-700)" }}>·</span>;
  const yearSpan = data.yearFrom ? (data.yearTo && data.yearTo !== data.yearFrom ? `${data.yearFrom}–${data.yearTo}` : `${data.yearFrom}`) : null;

  // ONE line of facts. The scores have their own row underneath, and "2 titles · 2 films" said the
  // same thing twice — so the plain count only appears when there is no films/series split to show.
  // Never print a zero count ("11 films · 0 series").
  const films = (episodeMode ? !!(data.saga && data.movieCount) : !!data.movieCount) ? `${data.movieCount} ${data.movieCount === 1 ? "film" : "films"}` : null;
  const series = data.showCount ? `${data.showCount} series` : null;
  const facts = [
    films || series ? null : `${data.count} ${episodeMode ? "episodes" : "titles"}`,
    films, series,
    data.totalRuntime ? runtime(data.totalRuntime) : null,
    yearSpan,
  ].filter(Boolean) as string[];
  const Stats = () => (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] font-semibold">
      {facts.map((f, i) => <span key={f} className="contents">{i ? dot : null}<span className="whitespace-nowrap" style={{ color: "var(--color-fog-300)" }}>{f}</span></span>)}
    </div>
  );

  const Buttons = () => (
    <div className="flex flex-col gap-2">
    <div className="flex items-center gap-3">
      <button onClick={up ? cont : play} className="inline-flex items-center gap-2 rounded-xl bg-white px-6 py-3 text-[15px] font-bold text-black transition hover:bg-white/90 active:scale-[0.98]">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>{up ? "Continue" : "Play from Start"}
      </button>
      <button onClick={shuffle} className="inline-flex items-center gap-2 rounded-xl px-5 py-3 text-[15px] font-bold transition active:scale-[0.98]" style={{ background: "rgba(255,255,255,0.12)", color: "#fff" }}>
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5" strokeLinecap="round" strokeLinejoin="round" /></svg>Shuffle
      </button>
    </div>
      {up ? <div className="text-[12.5px] font-semibold" style={{ color: "var(--color-fog-400,#9a9ab0)" }}>Up next · <span style={{ color: "var(--color-fog-200)" }}>{upLabel}</span></div> : null}
    </div>
  );

  const MobileButtons = () => (
    <div className="flex flex-col gap-2">
    <div className="flex items-center gap-2.5">
      <button onClick={up ? cont : play} className="flex flex-1 items-center justify-center gap-2 rounded-2xl bg-white py-3.5 text-[15px] font-bold text-black shadow-lg transition active:scale-[0.98]">
        <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>{up ? "Continue" : "Play from Start"}
      </button>
      <button onClick={shuffle} aria-label="Shuffle" className="grid h-[52px] w-[52px] shrink-0 place-items-center rounded-2xl text-white transition active:scale-[0.98]" style={{ background: "rgba(255,255,255,0.14)" }}>
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
    </div>
      {up ? <div className="text-center text-[12px] font-semibold" style={{ color: "var(--color-fog-400,#9a9ab0)" }}>Up next · <span style={{ color: "var(--color-fog-200)" }}>{upLabel}</span></div> : null}
    </div>
  );

  const Back = () => (
    <>
      <button onClick={() => (window.history.state?.idx > 0 ? nav(-1) : nav("/"))} style={{ top: "calc(env(safe-area-inset-top, 0px) + var(--under-bar, 72px))" }} className="absolute left-4 z-20 grid h-10 w-10 place-items-center rounded-full bg-black/50 backdrop-blur transition hover:bg-black/70 sm:left-8" aria-label="Back">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.4"><path d="m15 6-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      <button onClick={() => nav("/")} style={{ top: "calc(env(safe-area-inset-top, 0px) + var(--under-bar, 72px))" }} className="absolute left-[66px] z-20 grid h-10 w-10 place-items-center rounded-full bg-black/50 backdrop-blur transition active:scale-95 sm:hidden" aria-label="Home">
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.1"><path d="M3 11 12 3l9 8M5 10v10h14V10" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
    </>
  );
  const ArtButton = () => (me?.studio && !isPhone ? (
    <button onClick={(e) => openMenu({ ...artTarget, here: true }, e.clientX, e.clientY)} style={{ top: "calc(env(safe-area-inset-top, 0px) + 72px)" }} className="absolute right-4 z-20 grid h-10 w-10 place-items-center rounded-full bg-black/50 backdrop-blur transition hover:bg-black/70 sm:right-8" aria-label="Change artwork or theme music" title="Change artwork or theme music">
      <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="1.9"><rect x="3" y="3" width="18" height="18" rx="2.5" /><circle cx="8.5" cy="9" r="1.6" /><path d="m4 17 5-5 4 4 3-3 4 4" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </button>
  ) : null);

  // bottom-left hero content, shared across desktop treatments
  const HeroContent = ({ tagline = false }: { tagline?: boolean }) => (
    <motion.div initial={false} className="max-w-3xl">
      {data.logo ? (
        <Img src={data.logo} alt={name} className="max-h-[240px] w-auto max-w-[78%] object-contain object-left lg:max-h-[280px]" style={{ filter: (data.logoInvert ? "brightness(0) invert(1) " : "") + "drop-shadow(0 8px 30px rgba(0,0,0,0.8))" }} />
      ) : (
        <h1 className="font-display text-[72px] font-semibold leading-[0.98] tracking-[-0.01em]" style={{ textWrap: "balance" }}>{name}</h1>
      )}
      <div className="mt-5"><Stats /></div>
      {data.ratings?.length ? <div className="mt-4"><Ratings items={data.ratings} /></div> : null}
      {tagline && data.summary ? (
        <p className="font-display mt-4 max-w-2xl text-[19px] font-medium italic" style={{ color: "var(--color-fog-200)" }}>{data.summary.split(/\.\s/)[0]}.</p>
      ) : data.summary ? (
        <p className="clamp-2 mt-4 max-w-2xl text-[15.5px] leading-relaxed" style={{ color: "var(--color-fog-300)" }}>{data.summary}</p>
      ) : null}
      <div className="mt-7"><Buttons /></div>
    </motion.div>
  );

  // one rotating background "look" (no scrims — those are shared + static above it)
  const Wall = ({ op }: { op: number }) => (
    <div className="absolute inset-0 grid" style={{ gridTemplateColumns: "repeat(8, 1fr)", opacity: op }}>
      {wallPosters.map((s, i) => <Img key={i} src={s} alt="" className="h-full w-full object-cover" />)}
    </div>
  );
  const renderBg = (sl: { t: string; src?: string; srcs?: string[]; style: string }) => {
    if (sl.t === "combo") {
      const srcs = (sl.srcs || []).filter(Boolean);
      if (sl.style === "collage")
        return (
          <>
            <div className="absolute inset-0 grid" style={{ gridTemplateColumns: "repeat(3, 1fr)", gridTemplateRows: "repeat(2, 1fr)", gap: "2px" }}>
              {srcs.slice(0, 6).map((s, i) => <Img key={i} src={s} alt="" className="h-full w-full object-cover" />)}
            </div>
            <div className="absolute inset-0" style={{ background: `radial-gradient(150% 120% at 20% 45%, ${accent}18, transparent 60%)` }} />
          </>
        );
      if (sl.style === "double")
        return (
          <div className="absolute inset-0 flex">
            {srcs.slice(0, 2).map((s, i) => <div key={i} className="relative h-full flex-1 overflow-hidden"><Img src={s} alt="" className="h-full w-full object-cover" /><div className="absolute inset-y-0 right-0 w-24" style={{ background: i === 0 ? "linear-gradient(to right, transparent, rgba(0,0,0,0.6))" : "none" }} /></div>)}
          </div>
        );
      // triptych — 3 era panels
      return (
        <div className="absolute inset-0 flex">
          {srcs.slice(0, 3).map((s, i) => <div key={i} className="relative h-full flex-1 overflow-hidden" style={{ boxShadow: "inset -1px 0 0 rgba(0,0,0,0.55)" }}><Img src={s} alt="" className="h-full w-full object-cover" /></div>)}
        </div>
      );
    }
    if (sl.t === "posters") {
      if (sl.style === "blend")
        return (
          <>
            <Wall op={0.62} />
            <div className="absolute inset-0" style={{ background: accent, mixBlendMode: "color", opacity: 0.42 }} />
            <div className="absolute inset-0" style={{ background: `linear-gradient(120deg, ${accent}55, transparent 60%)`, mixBlendMode: "soft-light" }} />
          </>
        );
      return <Wall op={0.55} />;
    }
    const src = sl.src;
    if (!src) return <div className="absolute inset-0" style={{ background: `radial-gradient(120% 100% at 30% 0%, ${accent}22, #000)` }} />;
    const img = "absolute inset-0 h-full w-full object-cover object-center";
    switch (sl.style) {
      case "zoom":
        return <motion.img src={fit(src, window.innerWidth * 1.2)} alt="" className={img} initial={{ scale: 1.03 }} animate={{ scale: 1.19 }} transition={{ duration: 11, ease: "linear" }} />;
      case "pan":
        return <motion.img src={fit(src, window.innerWidth * 1.2)} alt="" className={img} style={{ scale: 1.18 }} initial={{ x: "-3%" }} animate={{ x: "3%" }} transition={{ duration: 11, ease: "linear" }} />;
      case "duotone":
        return (
          <>
            <Img src={src} alt="" className={img} style={{ filter: "grayscale(1) contrast(1.15) brightness(0.92)" }} />
            <div className="absolute inset-0" style={{ background: accent, mixBlendMode: "color", opacity: 0.9 }} />
            <div className="absolute inset-0" style={{ background: `linear-gradient(135deg, ${accent}55, transparent 55%)`, mixBlendMode: "screen" }} />
          </>
        );
      case "filmic":
        return (
          <>
            <Img src={src} alt="" className={img} style={{ filter: "contrast(1.18) saturate(1.25) brightness(0.95)" }} />
            <div className="absolute inset-0" style={{ background: "radial-gradient(125% 105% at 50% 42%, transparent 38%, rgba(0,0,0,0.72) 100%)" }} />
          </>
        );
      case "spotlight":
        return (
          <>
            <Img src={src} alt="" className={img} style={{ filter: "brightness(0.85)" }} />
            <div className="absolute inset-0" style={{ background: `radial-gradient(70% 95% at 26% 55%, ${accent}26, transparent 58%)` }} />
            <div className="absolute inset-0" style={{ background: "radial-gradient(130% 110% at 50% 45%, transparent 45%, rgba(0,0,0,0.55) 100%)" }} />
          </>
        );
      default:
        return <Img src={src} alt="" className={img} />;
    }
  };

  return (
    <div className="relative min-h-screen pb-[calc(env(safe-area-inset-bottom)+7rem)]" style={{ background: "#000" }}>
      {isPhone ? (
        /* ---- MOBILE: full-bleed artwork, content sunk into the lower third, the image
                dissolving to pure black so the details flow straight out of it. ---- */
        <div>
          <div className="relative w-full overflow-hidden" style={{ height: "84vh", minHeight: 540 }} {...heroLP.handlers}>
            {mobileHeroSrc ? (
              <Img src={mobileHeroSrc} alt="" fetchPriority="high" decoding="async" className="h-full w-full object-cover"
                style={{ objectPosition: `${posterHero ? 50 : data.artFocus ?? 50}% ${mobilePortrait ? "top" : "28%"}` }} />
            ) : (
              <div className="h-full w-full" style={{ background: `radial-gradient(120% 120% at 30% 0%, ${accent}44, #000)` }} />
            )}
            {/* top: emerge softly from the status bar */}
            <div className="pointer-events-none absolute inset-x-0 top-0 h-32" style={{ background: "linear-gradient(to bottom, rgba(0,0,0,0.72), transparent)" }} />
            {/* bottom: long, smooth dissolve to PURE BLACK — no seam, no flat band */}
            <div className="pointer-events-none absolute inset-0" style={{ background: "linear-gradient(to top, #000 0%, #000 6%, rgba(0,0,0,0.92) 20%, rgba(0,0,0,0.55) 42%, rgba(0,0,0,0.15) 64%, transparent 84%)" }} />
            {/* whisper of accent light rising from the black */}
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-64" style={{ background: `linear-gradient(to top, transparent, ${accent}20 45%, transparent)` }} />
            <Back /><ArtButton />
            <div className="absolute inset-x-0 bottom-0 flex flex-col items-center px-6 pb-10 text-center">
              {posterHero ? null : data.logo ? (
                <Img src={data.logo} alt={name} className="max-h-[128px] w-auto max-w-[88%] object-contain" style={{ filter: (data.logoInvert ? "brightness(0) invert(1) " : "") + "drop-shadow(0 10px 34px rgba(0,0,0,0.98))" }} />
              ) : (
                <h1 className="font-display text-[50px] font-semibold leading-[0.94] tracking-[-0.01em] text-white" style={{ textShadow: "0 4px 30px rgba(0,0,0,0.95)", textWrap: "balance" }}>{name}</h1>
              )}
              <div className="mt-4 flex justify-center"><Stats /></div>
              {data.ratings?.length ? <div className="mt-3.5"><Ratings items={data.ratings} center /></div> : null}
              <div className="mt-6 w-full"><MobileButtons /></div>
            </div>
          </div>
          {data.summary ? (
            <motion.p initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }}
              className="px-4 pt-5 text-[15px] leading-relaxed" style={{ color: "var(--color-fog-300)" }}>{data.summary}</motion.p>
          ) : null}
        </div>
      ) : treatment === "A" ? (
        /* ---- TREATMENT A · POSTER WALL ---- */
        <div className="relative w-full overflow-hidden" style={{ height: "84vh", minHeight: 560, background: "#000" }} {...heroLP.handlers}>
          <div aria-hidden className="absolute inset-0 grid" style={{ gridTemplateColumns: "repeat(8, 1fr)", opacity: 0.55 }}>
            {wallPosters.map((src, i) => <Img key={i} src={src} alt="" className="h-full w-full object-cover" />)}
          </div>
          <div className="absolute inset-0" style={{ background: `radial-gradient(150% 120% at 18% 40%, ${accent}26, transparent 60%)` }} />
          <div className="absolute inset-0" style={{ background: "linear-gradient(to top, #000 4%, rgba(0,0,0,0.5) 46%, rgba(0,0,0,0.3) 100%)" }} />
          <div className="absolute inset-0" style={{ background: "linear-gradient(to right, rgba(0,0,0,0.93) 0%, rgba(0,0,0,0.5) 46%, rgba(0,0,0,0.12) 78%)" }} />
          <Back /><ArtButton />
          <div className="absolute inset-x-0 bottom-0 page-wide px-10 pb-16"><HeroContent /></div>
        </div>
      ) : treatment === "D" ? (
        /* ---- BLEND · POSTER WALL washed in the franchise accent + tagline ---- */
        <div className="relative w-full overflow-hidden" style={{ height: "84vh", minHeight: 560, background: "#000" }} {...heroLP.handlers}>
          <div aria-hidden className="absolute inset-0 grid" style={{ gridTemplateColumns: "repeat(8, 1fr)", opacity: 0.62 }}>
            {wallPosters.map((src, i) => <Img key={i} src={src} alt="" className="h-full w-full object-cover" />)}
          </div>
          {/* accent wash to unify the wall into one branded surface */}
          <div className="absolute inset-0" style={{ background: accent, mixBlendMode: "color", opacity: 0.42 }} />
          <div className="absolute inset-0" style={{ background: `linear-gradient(120deg, ${accent}55, transparent 60%)`, mixBlendMode: "soft-light" }} />
          <div className="absolute inset-0" style={{ background: `radial-gradient(150% 120% at 18% 42%, ${accent}30, transparent 58%)` }} />
          <div className="absolute inset-0" style={{ background: "linear-gradient(to top, #000 4%, rgba(0,0,0,0.5) 46%, rgba(0,0,0,0.32) 100%)" }} />
          <div className="absolute inset-0" style={{ background: "linear-gradient(to right, rgba(0,0,0,0.93) 0%, rgba(0,0,0,0.48) 46%, rgba(0,0,0,0.1) 80%)" }} />
          <Back /><ArtButton />
          <div className="absolute inset-x-0 bottom-0 page-wide px-10 pb-16"><HeroContent tagline /></div>
        </div>
      ) : treatment === "B" ? (
        /* ---- TREATMENT B · DUOTONE SPOTLIGHT ---- */
        <div className="relative w-full overflow-hidden" style={{ height: "84vh", minHeight: 560, background: "#000" }} {...heroLP.handlers}>
          {data.art ? <Img src={data.art} alt="" fetchPriority="high" className="absolute inset-0 h-full w-full object-cover object-center" style={{ filter: "grayscale(1) contrast(1.15) brightness(0.92)" }} /> : null}
          <div className="absolute inset-0" style={{ background: accent, mixBlendMode: "color", opacity: 0.92 }} />
          <div className="absolute inset-0" style={{ background: `linear-gradient(135deg, ${accent}66, transparent 55%)`, mixBlendMode: "screen" }} />
          <div className="absolute inset-0" style={{ background: "linear-gradient(to top, #000 3%, rgba(0,0,0,0.3) 46%, transparent 82%)" }} />
          <div className="absolute inset-0" style={{ background: "linear-gradient(to right, rgba(0,0,0,0.86) 0%, transparent 62%)" }} />
          <Back /><ArtButton />
          <div className="absolute inset-x-0 bottom-0 page-wide px-10 pb-16"><HeroContent tagline /></div>
        </div>
      ) : treatment === "C" ? (
        /* ---- TREATMENT C · EMBLEM-FORWARD ---- */
        <div className="relative grid w-full place-items-center overflow-hidden" style={{ height: "84vh", minHeight: 560, background: "#000" }} {...heroLP.handlers}>
          {data.art ? <Img src={data.art} alt="" fetchPriority="high" className="absolute inset-0 h-full w-full object-cover object-center" style={{ filter: "blur(30px) brightness(0.45)", transform: "scale(1.18)" }} /> : null}
          <div className="absolute inset-0" style={{ background: `radial-gradient(58% 58% at 50% 44%, ${accent}3a, transparent 72%)` }} />
          <div className="absolute inset-0" style={{ background: "linear-gradient(to top, #000 6%, transparent 58%)" }} />
          <Back /><ArtButton />
          <div className="relative z-10 flex flex-col items-center px-8 text-center">
            {data.logo ? (
              <Img src={data.logo} alt={name} className="max-h-[240px] w-auto max-w-[72%] object-contain" style={{ filter: (data.logoInvert ? "brightness(0) invert(1) " : "") + "drop-shadow(0 12px 44px rgba(0,0,0,0.9))" }} />
            ) : (
              <h1 className="font-display text-[92px] font-semibold leading-[0.95] tracking-[-0.01em]">{name}</h1>
            )}
            <div className="mt-7"><Stats /></div>
            {data.ratings?.length ? <div className="mt-4 flex justify-center"><Ratings items={data.ratings} center /></div> : null}
            <div className="mt-8"><Buttons /></div>
          </div>
        </div>
      ) : (
        /* ---- DESKTOP: ROTATING hero — the look crossfades on a timer (cinematic /
                poster wall / duotone / blend / ken-burns), content stays put ---- */
        <div className="relative w-full overflow-hidden" style={{ height: "84vh", minHeight: 560, background: "#000" }} {...heroLP.handlers}>
          <AnimatePresence>
            <motion.div key={forceSlide || bgi} className="absolute inset-0" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 1.5, ease: "easeInOut" }}>
              {renderBg(slide)}
            </motion.div>
          </AnimatePresence>
          {/* shared, static scrims so any look stays legible + dissolves to pure black */}
          <div className="absolute inset-0" style={{ background: `radial-gradient(150% 120% at 18% 42%, ${accent}22, transparent 60%)` }} />
          <div className="absolute inset-0" style={{ background: "linear-gradient(to top, #000 0%, #000 5%, rgba(0,0,0,0.7) 22%, rgba(0,0,0,0.35) 48%, transparent 78%)" }} />
          <div className="absolute inset-0" style={{ background: "linear-gradient(to right, rgba(0,0,0,0.9) 0%, rgba(0,0,0,0.42) 44%, rgba(0,0,0,0.08) 74%)" }} />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-48" style={{ background: `linear-gradient(to top, ${accent}18, transparent)` }} />
          <Back /><ArtButton />
          <div className="absolute inset-x-0 bottom-0 page-wide px-10 pb-16"><HeroContent /></div>
        </div>
      )}

      {/* the detailed list — on pure black, flowing straight out of the hero.
          Universes with real sub-collections can flip between Timeline and Collection views. */}
      <div className="page-wide px-4 pt-10 sm:px-8">
        <div className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-2">
          <h2 className="font-display text-[26px] font-semibold tracking-[-0.005em]">
            {hasCollections ? (showColl ? "Collections" : "In Timeline Order") : episodeMode ? (order === "chrono" ? "In Chronological Order" : data.saga ? "In Release Order" : "In Broadcast Order") : ordered ? "In Timeline Order" : "Titles"}
          </h2>
          <span className="text-[13px]" style={{ color: "var(--color-fog-500)" }}>{showColl ? `${grid.length}` : items.length}</span>
          {data.missingCount && !showColl ? <span className="rounded-full px-2 py-0.5 text-[11.5px] font-bold" style={{ background: `${accent}22`, color: accent }}>{data.missingCount} missing</span> : null}
          {/* Dropdowns, not button rows — a universe can now have a story order AND sub-collections
              AND chapters, and three rows of pills would eat the whole header. */}
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {hasCollections ? (
              <Picker label="View" value={view} onChange={(v) => setView(v as "timeline" | "collections")}
                      options={[{ v: "timeline", t: "Timeline" }, { v: "collections", t: "Collections" }]} />
            ) : null}
            {onOrder ? (
              <Picker label="Order" value={order ?? "release"} onChange={(v) => onOrder(v as "release" | "chrono")}
                      options={[{ v: "release", t: "Release order" }, { v: "chrono", t: "Story order" }]} />
            ) : null}
            {!showColl && (data.eras?.length ?? 0) > 1 ? (
              <Picker label="Chapter" value="" placeholder="Jump to…"
                      onChange={(v) => document.getElementById("era-" + v)?.scrollIntoView({ behavior: "smooth", block: "start" })}
                      options={(data.eras ?? []).map((e, i) => ({ v: String(i), t: e.name }))} />
            ) : null}
          </div>
        </div>
        {/* What the chosen order actually means. Without this the switch is a mystery toggle. */}
        {!showColl && onOrder ? (
          <p className="mb-5 max-w-2xl text-[13px] leading-relaxed" style={{ color: "var(--color-fog-500)" }}>
            {order === "chrono"
              ? "The order it happens in the story. It gives away a few reveals."
              : "The order it came out. Best for a first watch."}
          </p>
        ) : null}

        {showColl ? (
          /* Collections view: each sub-collection as its own section with the films INSIDE it,
             then everything that isn't in one. The films travel with the collection in the
             payload, so opening a franchise shows its parts without another request. */
          <div className="flex flex-col gap-9">
            {grid.filter((c) => c.type === "collection").map((c) => (
              <CollectionSection key={"c" + c.id} c={c} accent={accent} />
            ))}
            {grid.some((c) => c.type === "title") ? (
              <section>
                <div className="mb-3.5 flex flex-wrap items-baseline gap-x-3">
                  <h3 className="font-display text-[19px] font-semibold">On their own</h3>
                  <span className="text-[12.5px] font-semibold" style={{ color: "var(--color-fog-500)" }}>
                    {grid.filter((c) => c.type === "title").length} not in a collection
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-x-3 gap-y-6 sm:grid-cols-4 sm:gap-x-4 sm:gap-y-7 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7">
                  {grid.filter((c) => c.type === "title").map((c) => <GridCard key={c.type + c.id} c={c} accent={accent} />)}
                </div>
              </section>
            ) : null}
          </div>
        ) : (
          /* ONE column. This used to be two on iPad and desktop, which put step 1 beside step 2
             and started step 3 on a new row — a sequence that reads both across and down isn't a
             sequence, and it was the main reason the order was impossible to follow. */
          <div className="max-w-5xl">
            {timeline.map((e, i) => e.k === "x"
              ? <CrossoverBlock key={`x-${e.ev.id}`} ev={e.ev} accent={accent} />
              : e.k === "era"
                ? <EraHead key={`e-${e.i}`} era={e.era} accent={accent} first={i === 0} i={e.i} />
                : <Row key={`${e.it.id}-${e.it.season ?? ""}`} it={e.it} accent={accent} ordered={ordered}
                       episodeMode={episodeMode} isNext={e.it.id === upNextId} last={i === timeline.length - 1} />)}
          </div>
        )}
      </div>
    </div>
  );
}

type GridEntry = NonNullable<SetDetail["grid"]>[number];
// A card in the "Collections" sub-grid of a universe/set. Long-press / right-click edits
// its artwork (collections and titles alike).
function GridCard({ c, accent }: { c: GridEntry; accent: string }) {
  const isColl = c.type === "collection";
  const to = isColl ? `/collection/${c.id}` : `/title/${c.id}`;
  const label = c.title.replace(/ Collection$/, "");
  const lp = useLongPress(isColl
    ? { type: "collection", id: c.id, title: c.title, poster: c.poster ?? null, count: c.count }
    : { type: "item", id: c.id, title: c.title, poster: c.poster ?? null, year: c.year ?? null, kind: c.kind });
  const hc = useHoverCard({ id: c.id, title: c.title, poster: c.poster ?? null, art: c.art ?? null, year: c.year, kind: c.kind === "show" ? "show" : "movie", summary: "", duration: 0, logo: null, addedAt: 0 }, !isColl);
  return (
    <MotionLink {...hc} to={to} onClick={(e) => { if (lp.fired()) { e.preventDefault(); lp.clearFired(); } }} {...lp.handlers}
                whileHover={{ y: -6 }} transition={{ type: "spring", stiffness: 380, damping: 26 }} className="group block text-left">
      <div data-poster className="card-elev relative aspect-[2/3] overflow-hidden rounded-xl ring-1 ring-white/[0.06]" style={{ background: "var(--color-ink-800)" }}>
        {c.poster ? (
          <Img src={c.poster} alt={c.title} loading="lazy" className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.06]" />
        ) : (
          <div className="grid h-full w-full place-items-center px-3 text-center text-[13px] font-semibold" style={{ color: "var(--color-fog-500)" }}>{label}</div>
        )}
        <div className="pointer-events-none absolute inset-0" style={{ background: "linear-gradient(to top, rgba(0,0,0,0.55), transparent 42%)" }} />
        {isColl ? (
          <div className="absolute right-2 top-2 flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-bold text-white backdrop-blur" style={{ background: `${accent}cc` }}>
            <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="m12 3 9 5-9 5-9-5 9-5Z" strokeLinejoin="round" /></svg>{c.count}
          </div>
        ) : (
          <span className="absolute left-2 top-2 rounded bg-black/60 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-white backdrop-blur">{c.kind === "show" ? "Series" : "Film"}</span>
        )}
      </div>
      <div className="mt-2 px-0.5">
        <div className="truncate text-[13.5px] font-semibold" style={{ color: "var(--color-fog-100)" }}>{label}</div>
        <div className="truncate text-[12px]" style={{ color: "var(--color-fog-500)" }}>{isColl ? `${c.count} films` : c.kind === "show" ? "Series" : c.year || "Film"}</div>
      </div>
    </MotionLink>
  );
}

/* A sub-collection inside a universe: its name and count, a link to its own page, and the films
   it holds as cards — so the Collections view answers both "what franchises are in here" and
   "what's actually in that franchise" without a round trip. */
function CollectionSection({ c, accent }: { c: GridEntry; accent: string }) {
  const label = c.title.replace(/ Collection$/, "");
  const films = c.items ?? [];
  const lp = useLongPress({ type: "collection", id: c.id, title: c.title, poster: c.poster ?? null, count: c.count });
  return (
    <section>
      <div className="mb-3.5 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <Link to={`/collection/${c.id}`} {...lp.handlers}
              onClick={(e) => { if (lp.fired()) { e.preventDefault(); lp.clearFired(); } }}
              className="font-display text-[19px] font-semibold hover:underline">{label}</Link>
        <span className="text-[12.5px] font-semibold" style={{ color: "var(--color-fog-500)" }}>
          {c.have && c.count && c.have < c.count ? `${c.have} of ${c.count} films` : `${films.length || c.count} ${(films.length || c.count) === 1 ? "film" : "films"}`}
        </span>
        <Link to={`/collection/${c.id}`} className="ml-auto text-[12.5px] font-bold" style={{ color: accent }}>Open collection →</Link>
      </div>
      <div className="grid grid-cols-3 gap-x-3 gap-y-6 sm:grid-cols-4 sm:gap-x-4 sm:gap-y-7 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7">
        {films.map((f) => (
          <GridCard key={"f" + f.id} accent={accent}
                    c={{ type: "title", id: f.id, title: f.title, poster: f.poster, year: f.year, kind: f.kind || "movie" }} />
        ))}
      </div>
    </section>
  );
}

type Crossover = import("../lib/api").Crossover;
type Era = import("../lib/api").Era;
type TimelineEntry =
  | { k: "it"; it: import("../lib/api").Item }
  | { k: "x"; ev: Crossover }
  | { k: "era"; era: Era; i: number };

/* The server places the events, anchors the chapters and numbers the path now, so this walks
   the list it was given and only drops a chapter heading in where the era index changes. The
   Apple TV app consumes the identical order from the identical field — which is why the two can
   no longer disagree about where a crossover sits, as they used to when each inferred it. */
function buildTimeline(items: import("../lib/api").Item[], evs: Crossover[], eras: Era[]): TimelineEntry[] {
  const byId = new Map(evs.map((e) => [e.id, e]));
  const out: TimelineEntry[] = [];
  let era = -1;
  items.forEach((it) => {
    if (eras.length && it.era != null && it.era !== era) {
      era = it.era;
      if (eras[era]) out.push({ k: "era", era: eras[era], i: era });
    }
    if (it.isEvent) {
      const ev = it.event ? byId.get(it.event) : undefined;
      if (ev) out.push({ k: "x", ev });
      return;
    }
    out.push({ k: "it", it });
  });
  return out;
}

/* One labelled dropdown. Styled to match the app rather than the OS, but it IS a native select,
   so it gets the platform's own picker on a phone and keyboard support for free. */
function Picker({ label, value, options, onChange, placeholder }:
  { label: string; value: string; options: { v: string; t: string }[]; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <label className="inline-flex items-center gap-2 rounded-xl px-3 py-1.5" style={{ background: "rgba(255,255,255,0.06)" }}>
      <span className="text-[10px] font-bold uppercase tracking-[0.16em]" style={{ color: "var(--color-fog-700)" }}>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}
              className="cursor-pointer appearance-none bg-transparent pr-5 text-[13px] font-bold text-white outline-none"
              style={{ backgroundImage: "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%239a9ab0' stroke-width='2.4'><path d='m6 9 6 6 6-6' stroke-linecap='round'/></svg>\")", backgroundRepeat: "no-repeat", backgroundPosition: "right center" }}>
        {placeholder ? <option value="" style={{ background: "#16161f" }}>{placeholder}</option> : null}
        {options.map((o) => <option key={o.v} value={o.v} style={{ background: "#16161f" }}>{o.t}</option>)}
      </select>
    </label>
  );
}

/* A chapter heading. Sticks to the top as you scroll its stretch of the timeline, so "which act
   am I in" is answerable at any scroll position — the thing 81 unbroken MCU rows couldn't do. */
function EraHead({ era, accent, first, i }: { era: Era; accent: string; first: boolean; i: number }) {
  const bits = [
    era.count === 1 ? "1 step" : `${era.count} steps`,
    era.films ? `${era.films} ${era.films === 1 ? "film" : "films"}` : null,
    era.shows ? `${era.shows} ${era.shows === 1 ? "season" : "seasons"}` : null,
  ].filter(Boolean);
  return (
    <div id={"era-" + i} className={`sticky z-10 -mx-2 flex flex-wrap items-baseline gap-x-4 gap-y-1 px-2 pb-3 ${first ? "pt-1" : "pt-8"}`}
         style={{ top: "calc(env(safe-area-inset-top, 0px) + var(--bar-h, 54px))", background: "linear-gradient(to bottom, #000 72%, rgba(0,0,0,0))" }}>
      <div className="min-w-0">
        <div className="text-[10.5px] font-bold uppercase tracking-[0.2em]" style={{ color: accent }}>{era.name}</div>
        {era.sub ? <div className="mt-0.5 font-display text-[18px] font-semibold leading-snug sm:text-[21px]">{era.sub}</div> : null}
      </div>
      <div className="ml-auto whitespace-nowrap text-[12px] font-bold tabular-nums" style={{ color: "var(--color-fog-700)" }}>
        {bits.join(" · ")}
      </div>
    </div>
  );
}

/* One crossover event, inset on the spine where the server placed it: what it is, WHERE it sits
   and why, then its parts left→right in watch order. A part that is a film or a whole season
   keeps its own numbered step on the timeline and is labelled with it here, so the event reads
   as "step 10, then these two episodes" instead of swallowing a tentpole film into a card. */
function CrossoverBlock({ ev, accent }: { ev: Crossover; accent: string }) {
  const span = ev.yearFrom && ev.yearTo && ev.yearFrom !== ev.yearTo ? `${ev.yearFrom}–${ev.yearTo}` : (ev.year ?? null);
  const gone = ev.count - ev.ownedCount;
  const firstPlayable = ev.parts.find((p) => p.id && !p.missing);
  return (
    <section className="grid grid-cols-[38px_1fr] gap-x-3 py-2 sm:grid-cols-[48px_1fr] sm:gap-x-4" aria-label={`Crossover event: ${ev.name}`}>
      <div className="relative flex justify-center">
        <div className="absolute inset-y-0 w-0.5" style={{ background: `color-mix(in srgb, ${accent} 60%, var(--color-ink-600))` }} />
        <div className="relative z-[1] mt-3 grid h-[30px] w-[30px] place-items-center rounded-[9px] text-white"
             style={{ background: accent, boxShadow: "0 0 0 5px #000" }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="M8 3v4M16 17v4M3 8h4M17 16h4M4 20 20 4" strokeLinecap="round" /></svg>
        </div>
      </div>
      <div className="min-w-0 rounded-2xl p-4 sm:p-5"
           style={{ border: `1px solid color-mix(in srgb, ${accent} 32%, var(--color-ink-700))`,
                    background: `linear-gradient(180deg, color-mix(in srgb, ${accent} 9%, var(--color-ink-850)), var(--color-ink-850))` }}>
        <div className="text-[10.5px] font-bold uppercase tracking-[0.2em]" style={{ color: accent }}>
          {ev.crossFranchise ? "Crossover · two franchises" : "Crossover event"} · {ev.count} {ev.count === 1 ? "part" : "parts"}
        </div>
        <h3 className="font-display mt-1.5 text-[19px] font-bold leading-snug text-white sm:text-[23px]">{ev.name}</h3>
        <div className="mt-1 text-[12.5px] font-semibold" style={{ color: "var(--color-fog-500)" }}>
          {[span, ev.duration ? runtime(ev.duration) : null,
            gone > 0 ? `${ev.ownedCount} of ${ev.count} in your library` : "all parts in your library"]
            .filter(Boolean).join(" · ")}
        </div>
        {(ev.note || ev.after) ? (
          <p className="mt-3 rounded-xl px-3 py-2.5 text-[12.5px] leading-relaxed" style={{ background: "rgba(0,0,0,0.3)", color: "var(--color-fog-300)" }}>
            {ev.after ? <><span className="font-bold text-white">Where this sits:</span>{" "}after {ev.after}. </> : null}
            {ev.note}
          </p>
        ) : null}
        <div className="rail -mr-4 mt-3.5 flex snap-x gap-3 overflow-x-auto pb-1 pr-4 sm:-mr-5 sm:pr-5">
          {ev.parts.map((p, i) => <CrossoverPartCard key={`${p.kind}-${p.show}-${p.season ?? ""}-${p.episode ?? ""}-${i}`} p={p} n={i + 1} accent={accent} />)}
        </div>
        {firstPlayable ? (
          <div className="mt-3.5">
            <Link to={`/watch/${firstPlayable.id}`} className="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-[13px] font-bold text-black transition active:scale-95">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
              Start the event
            </Link>
          </div>
        ) : null}
      </div>
    </section>
  );
}

function CrossoverPartCard({ p, n, accent }: { p: import("../lib/api").CrossoverPart; n: number; accent: string }) {
  const label = p.show || p.title || "";
  const poster = p.poster || (p.showRk ? `/img?rk=${p.showRk}&t=thumb` : null);
  const isFilm = p.kind === "film";
  const lp = useLongPress({ type: "item", id: p.showRk || p.id || "", title: label, poster, kind: isFilm ? "movie" : "show" }, { direct: true });
  const press = p.showRk || isFilm ? lp.handlers : {};
  const body = (
    <>
      <div className="relative aspect-[2/3] w-full overflow-hidden rounded-xl ring-1 ring-white/10" style={{ background: "var(--color-ink-800)" }}>
        {/* the title sits behind the image, so a missing poster still says what it is */}
        <div className="absolute inset-0 grid place-items-center p-3 text-center text-[11.5px] font-semibold" style={{ color: "var(--color-fog-500)" }}>{label}</div>
        {poster ? <SmartImg src={poster} alt={label} className="relative h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.05]" /> : null}
        {/* watch-order number within the event */}
        <span className="absolute left-2 top-2 grid h-7 w-7 place-items-center rounded-full text-[12.5px] font-bold tabular-nums text-white"
          style={{ background: "rgba(0,0,0,0.74)", boxShadow: `0 0 0 1.5px ${accent}` }}>{n}</span>
        {/* a film or season you'll also meet on the path says which step it is */}
        {p.step ? (
          <span className="absolute bottom-2 left-2 rounded px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-wide backdrop-blur"
                style={{ background: "rgba(0,0,0,0.7)", color: "#fff" }}>Step {p.step}</span>
        ) : null}
      </div>
      <div className="mt-2 text-[12px] font-bold tabular-nums" style={{ color: p.missing ? "var(--color-fog-700)" : accent }}>
        {p.sub}
      </div>
      <div className="line-clamp-2 text-[13px] font-semibold leading-snug" style={{ color: p.missing ? "var(--color-fog-700)" : "#fff" }}>
        {p.missing ? "Not in your library" : (p.kind === "film" ? (p.title || label) : p.epTitle || label)}
      </div>
    </>
  );
  const cls = "group block w-[118px] shrink-0 snap-start sm:w-[136px]";
  const to = isFilm && p.id ? `/title/${p.id}` : p.kind === "season" && p.showRk ? `/title/${p.showRk}?s=${p.season}` : p.id ? `/watch/${p.id}` : null;
  return p.missing || !to
    ? <div className={cls} style={{ opacity: 0.5 }} {...press}>{body}</div>
    : <Link to={to} className={cls} {...press} onClick={(e) => { if (lp.fired()) { e.preventDefault(); lp.clearFired(); } }} aria-label={`${label}: ${p.sub}`}>{body}</Link>;
}

function Row({ it, accent, ordered, episodeMode = false, isNext = false, last = false }: { it: import("../lib/api").Item; accent: string; ordered: boolean; episodeMode?: boolean; isNext?: boolean; last?: boolean }) {
  const [seGrab, setSeGrab] = useState<"idle" | "going" | "done" | "err">("idle");
  // Full-season blocks carry a synthetic id (showRk-sN) so the timeline keys stay unique;
  // link/thumbnail must use the real show ratingKey (it.showRk).
  // A full-season block or a multi-episode run opens the SHOW's episode browser (at the right
  // season), so you can see & play exactly those episodes — not auto-play a single one.
  const groupRow = it.isSeason || it.isRun;
  const linkId = groupRow ? (it.showRk || it.id) : it.id;
  const to = (it.isFilm || groupRow || !episodeMode)
    ? `/title/${linkId}${groupRow && it.season != null ? `?s=${it.season}` : ""}`
    : `/watch/${it.id}`;
  const posterSrc = it.poster || `/img?rk=${it.showRk || it.id}&t=poster`;
  // Long-press / right-click: a film or series gets the menu its card has everywhere else.
  // A season block or a single episode stands for its show, so it opens the show's artwork.
  const wholeTitle = !groupRow && (it.isFilm || !episodeMode);
  const lp = useLongPress(wholeTitle
    ? { type: "item", id: it.id, title: it.title, poster: posterSrc, year: it.year ?? null, kind: it.kind, progress: it.progress ?? null }
    : { type: "item", id: it.showRk || it.id, title: it.show || it.title, poster: posterSrc, kind: "show" },
    { direct: !wholeTitle, skipControls: false });
  if (it.missing) return <GapRow it={it} accent={accent} ordered={ordered} last={last} />;   // after the hooks: a row can turn from missing to owned
  async function grabSeason(e: import("react").MouseEvent) {
    e.preventDefault(); e.stopPropagation();
    if (!it.tmdb || seGrab !== "idle") return;
    setSeGrab("going");
    const r = await api.studioGrab(it.tmdb, "tv", false, it.season).catch(() => ({ ok: false }));
    setSeGrab(r.ok ? "done" : "err");
  }
  const airFmt = it.air ? (() => { const t = Date.parse(it.air + "T00:00:00"); return isNaN(t) ? null : new Date(t).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" }); })() : null;
  return (
    <Link to={to} {...lp.handlers} onClick={(e) => { if (lp.fired()) { e.preventDefault(); lp.clearFired(); } }}
          className="group grid grid-cols-[38px_76px_1fr] items-start gap-x-3 rounded-2xl p-2 transition hover:bg-white/[0.05] sm:grid-cols-[48px_96px_1fr] sm:gap-x-4 sm:p-3"
          style={isNext ? { background: `linear-gradient(90deg, color-mix(in srgb, ${accent} 13%, transparent), transparent 72%)` } : undefined}>
      {isNext ? (
        <div className="col-span-full mb-1 flex items-center gap-2 pl-[50px] text-[10.5px] font-bold uppercase tracking-[0.2em] sm:pl-[64px]" style={{ color: accent }}>
          Next up<span className="h-px flex-1" style={{ background: `color-mix(in srgb, ${accent} 40%, transparent)` }} />
        </div>
      ) : null}
      {/* The spine. The LINE is what the eye follows, so it changes with the path: lit behind
          you, plain ahead. The step number comes from the server, and only playable rows have
          one — so the count never includes something you can't press play on. */}
      <div className="relative flex justify-center self-stretch">
        <div className="absolute w-0.5 rounded-full" style={{ top: 0, bottom: last ? "50%" : "-8px", background: it.seen ? `color-mix(in srgb, ${accent} 62%, var(--color-ink-600))` : "var(--color-ink-600)" }} />
        <div className="relative z-[1] mt-1 grid h-[30px] w-[30px] shrink-0 place-items-center rounded-full font-display text-[12.5px] font-extrabold tabular-nums"
             style={isNext
               ? { background: "#fff", color: "#000", boxShadow: `0 0 0 2px #fff, 0 0 0 5px #000, 0 0 22px 2px color-mix(in srgb, ${accent} 60%, transparent)` }
               : it.seen
                 ? { background: accent, color: "#fff", boxShadow: `0 0 0 2px ${accent}, 0 0 0 5px #000` }
                 : { background: "var(--color-ink-800)", color: "var(--color-fog-300)", boxShadow: "0 0 0 2px var(--color-ink-600), 0 0 0 5px #000" }}>
          {it.seen && !isNext ? "✓" : (it.step ?? "·")}
        </div>
      </div>
      <div className="relative aspect-[2/3] w-full overflow-hidden rounded-xl ring-1 ring-white/[0.06]" style={{ background: "var(--color-ink-800)" }}>
        <Img src={posterSrc} alt="" loading="lazy" className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
          onError={(e) => { (e.currentTarget as HTMLImageElement).style.visibility = "hidden"; }} />
        <div className="pointer-events-none absolute inset-0 grid place-items-center bg-black/25 opacity-0 transition-opacity group-hover:opacity-100">
          <div className="grid h-10 w-10 place-items-center rounded-full bg-white/95"><svg width="16" height="16" viewBox="0 0 24 24" fill="black"><path d="M8 5v14l11-7z" /></svg></div>
        </div>
      </div>
      <div className="min-w-0 pt-0.5">
        {episodeMode && it.isFilm ? (
          <>
            <div className="flex items-center gap-2 text-[12px] font-bold sm:text-[12.5px]">
              <span className="rounded px-1.5 py-px text-[10px] uppercase tracking-wide" style={{ background: `${accent}22`, color: accent }}>Film</span>
              {it.year ? <span style={{ color: "var(--color-fog-500)" }}>{it.year}</span> : null}
            </div>
            <h3 className="line-clamp-2 text-[15px] font-bold leading-snug sm:text-[18px]">{it.title}</h3>
            {it.unaired ? <div className="mt-1 text-[12px] font-bold" style={{ color: "var(--color-gold)" }}>Not out yet</div> : null}
            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[12px] font-semibold sm:text-[12.5px]">
              {it.ratings?.length ? <Ratings items={it.ratings} compact limit={3} />
                : it.rating ? <span className="flex items-center gap-0.5" style={{ color: "var(--color-gold)" }}><svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><path d="m12 2 3.09 6.26L22 9.27l-5 4.87L18.18 21 12 17.27 5.82 21 7 14.14l-5-4.87 6.91-1.01z" /></svg>{it.rating.toFixed(1)}</span> : null}
              {it.duration ? <span style={{ color: "var(--color-fog-500)" }}>{runtime(it.duration)}</span> : null}
              {it.contentRating ? <span className="rounded border border-white/20 px-1.5 text-[10.5px]" style={{ color: "var(--color-fog-500)" }}>{it.contentRating}</span> : null}
            </div>
          </>
        ) : episodeMode && it.isSeason ? (
          <>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] font-bold sm:text-[12.5px]">
              <span style={{ color: accent }}>{it.show}</span>
              {/* The badge, the heading and the note all come from the server, so a season cut
                  by a crossover reads "Up to E18" here and "Finish Season 2" after the event
                  instead of both halves claiming to be the full season. */}
              <span className="shrink-0 whitespace-nowrap rounded px-1.5 py-px text-[10px] uppercase tracking-wide" style={{ background: `${accent}22`, color: accent }}>{it.badge || (it.partialMissing ? "Season" : "Full Season")}</span>
            </div>
            <h3 className="line-clamp-2 text-[14.5px] font-bold leading-snug sm:text-[17px]">{it.headline || `Season ${it.season}`}</h3>
            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[12px] font-semibold sm:text-[12.5px]">
              <span style={{ color: "var(--color-fog-300)" }}>{it.epCount}{it.partialMissing && it.totalEps ? ` of ${it.totalEps}` : ""} episodes</span>
              {it.year ? <span style={{ color: "var(--color-fog-500)" }}>· {it.year}</span> : null}
              {!it.partialMissing && it.wholeSeason !== false ? <span className="hidden sm:inline" style={{ color: "var(--color-fog-600,#6a6a80)" }}>· watch straight through</span> : null}
            </div>
            {it.note ? <div className="mt-1 text-[12px] font-semibold" style={{ color: "var(--color-fog-500)" }}>{it.note}</div> : null}
            {it.partialMissing ? (
              <div className="mt-1.5 flex items-center gap-2">
                <span className="rounded-full px-2 py-0.5 text-[11px] font-bold" style={{ background: "#f2c14e1e", color: "#f2c14e" }}>{it.partialMissing} episode{it.partialMissing === 1 ? "" : "s"} missing</span>
                <button onClick={grabSeason} disabled={seGrab !== "idle"} title={`Search Season ${it.season} in Sonarr`} className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11.5px] font-bold ring-1 ring-white/12 transition active:scale-95 disabled:opacity-60" style={seGrab === "done" ? { color: "#38d39f", background: "#38d39f18" } : seGrab === "err" ? { color: "#ff5d6c" } : { color: "var(--color-fog-200)" }}>
                  {seGrab === "going" ? "Grabbing…" : seGrab === "done" ? "✓ Searching" : seGrab === "err" ? "Retry" : (<><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 3v12M7 11l5 5 5-5M5 21h14" strokeLinecap="round" strokeLinejoin="round" /></svg>Grab {it.partialMissing} ep{it.partialMissing === 1 ? "" : "s"}</>)}
                </button>
              </div>
            ) : null}
          </>
        ) : episodeMode && it.isRun ? (
          <>
            <div className="flex items-center gap-2 text-[12px] font-bold sm:text-[12.5px]">
              <span style={{ color: accent }}>{it.show}</span>
              <span className="rounded px-1.5 py-px text-[10px] uppercase tracking-wide" style={{ background: `${accent}22`, color: accent }}>Episodes</span>
            </div>
            <h3 className="line-clamp-2 text-[14.5px] font-bold leading-snug sm:text-[17px]">Season {it.season} · {it.epTitle?.replace("Episodes ", "E")}</h3>
            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[12px] font-semibold sm:text-[12.5px]">
              <span style={{ color: "var(--color-fog-300)" }}>{it.epCount} episodes</span>
              {it.year ? <span style={{ color: "var(--color-fog-500)" }}>· {it.year}</span> : null}
              <span className="hidden sm:inline" style={{ color: "var(--color-fog-600,#6a6a80)" }}>· watch these before switching</span>
            </div>
          </>
        ) : episodeMode ? (
          <>
            <div className="flex items-center gap-2 text-[12px] font-bold sm:text-[12.5px]">
              <span style={{ color: accent }}>{it.show}</span>
              <span style={{ color: "var(--color-fog-500)" }}>{it.sub}</span>
              {it.crossover ? <span className="truncate rounded px-1.5 py-px text-[10px] uppercase tracking-wide" style={{ background: `${accent}26`, color: accent }}>{it.crossover}</span> : null}
            </div>
            <h3 className="line-clamp-2 text-[14.5px] font-bold leading-snug sm:text-[17px]">{it.epTitle || it.sub}</h3>
            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[12px] font-semibold sm:text-[12.5px]">
              {airFmt ? <span style={{ color: "var(--color-fog-400,#9a9ab0)" }}>{airFmt}</span> : null}
              {it.duration ? <span style={{ color: "var(--color-fog-500)" }}>{runtime(it.duration)}</span> : null}
              {it.rating ? <span className="flex items-center gap-0.5" style={{ color: "var(--color-gold)" }}><svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><path d="m12 2 3.09 6.26L22 9.27l-5 4.87L18.18 21 12 17.27 5.82 21 7 14.14l-5-4.87 6.91-1.01z" /></svg>{it.rating.toFixed(1)}</span> : null}
            </div>
          </>
        ) : (
          <>
            <h3 className="line-clamp-2 text-[14.5px] font-bold leading-snug sm:text-[17px]">{it.title}</h3>
            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[12px] font-semibold sm:text-[12.5px]">
              {it.year ? <span style={{ color: "var(--color-fog-400,#9a9ab0)" }}>{it.year}</span> : null}
              {it.ratings?.length ? (
                <Ratings items={it.ratings} compact limit={3} />
              ) : it.rating ? (
                <span className="flex items-center gap-0.5" style={{ color: "var(--color-gold)" }}><svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><path d="m12 2 3.09 6.26L22 9.27l-5 4.87L18.18 21 12 17.27 5.82 21 7 14.14l-5-4.87 6.91-1.01z" /></svg>{it.rating.toFixed(1)}</span>
              ) : null}
              {it.duration ? <span style={{ color: "var(--color-fog-500)" }}>{runtime(it.duration)}</span> : null}
              {it.contentRating ? <span className="rounded border border-white/20 px-1.5 text-[10.5px]" style={{ color: "var(--color-fog-500)" }}>{it.contentRating}</span> : null}
            </div>
            {it.summary ? <p className="line-clamp-2 mt-1.5 max-w-2xl text-[12.5px] leading-relaxed sm:text-[13px]" style={{ color: "var(--color-fog-500)" }}>{it.summary}</p> : null}
          </>
        )}
      </div>
    </Link>
  );
}

/* A gap: something the universe contains that your library doesn't. It sits BESIDE the path —
   indented, dashed rail, no step number — because the numbered sequence should only ever contain
   things you can press play on. On the Pokemon page, 27 of 52 numbered steps used to be these. */
function GapRow({ it, accent, ordered, last = false }: { it: import("../lib/api").Item; accent: string; ordered: boolean; last?: boolean }) {
  const [st, setSt] = useState<"idle" | "requesting" | "requested" | "grabbing" | "grabbed" | "error">("idle");
  const [msg, setMsg] = useState("");
  const isShow = it.kind === "show";
  // a whole missing title that is already on its way (Radarr/Sonarr or the request book)
  const whole = !it.partial && !it.missingSeason;
  const want0 = useWant(it.tmdb, it.kind, whole);
  const want = want0 && !(isShow && want0 === "have") ? want0 : undefined;
  const done = st === "requested" || st === "grabbed" || (!!want && st === "idle");
  async function request() {
    if (!it.tmdb || st !== "idle") return;
    setSt("requesting");
    const r = await api.studioRequest(it.tmdb, isShow ? "tv" : "movie", false, isShow ? "all" : undefined).catch(() => ({ ok: false } as { ok: boolean; error?: string; message?: string }));
    if (r.ok) setSt("requested"); else { setSt("error"); setMsg(r.error || r.message || "Request failed"); }
  }
  const arr = isShow ? "Sonarr" : "Radarr";
  async function grab() {
    if (!it.tmdb || st !== "idle") return;
    setSt("grabbing");
    const r = await api.studioGrab(it.tmdb, isShow ? "tv" : "movie", false, it.missingSeason ? it.season : undefined).catch(() => ({ ok: false, error: "Failed" }));
    if (r.ok) setSt("grabbed"); else { setSt("error"); setMsg((r as { error?: string }).error || "Grab failed"); }
  }
  return (
    <div className="grid grid-cols-[38px_68px_1fr] items-start gap-x-3 rounded-2xl p-2 sm:grid-cols-[48px_86px_1fr] sm:gap-x-4 sm:p-3" style={{ opacity: done ? 0.72 : 1 }}>
      <div className="relative flex justify-center self-stretch">
        {/* dashed: the path runs past this, it does not run through it */}
        <div className="absolute w-0.5" style={{ top: 0, bottom: last ? "50%" : "-8px", background: "repeating-linear-gradient(180deg, var(--color-ink-600) 0 5px, transparent 5px 11px)" }} />
        {ordered ? (
          <div className="relative z-[1] mt-1 grid h-[26px] w-[26px] shrink-0 place-items-center rounded-full text-[13px] font-bold"
               style={{ background: "#000", color: "var(--color-fog-700)", boxShadow: "0 0 0 1.5px var(--color-ink-600), 0 0 0 5px #000" }}>–</div>
        ) : null}
      </div>
      <div className={`relative aspect-[2/3] w-full overflow-hidden rounded-xl ring-1 ring-dashed ${it.partial ? "ring-amber-400/45" : "ring-white/15"}`} style={{ background: "#0d0d13" }}>
        {it.poster ? <Img src={it.poster} alt="" loading="lazy" className="h-full w-full object-cover opacity-45" /> : null}
        <span className="absolute left-1.5 top-1.5 rounded px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide backdrop-blur" style={it.partial ? { background: "#f2c14ee6", color: "#1a1206" } : { background: "rgba(0,0,0,0.6)", color: "#fff" }}>{it.partial ? "Partial" : "Not in library"}</span>
      </div>
      <div className="min-w-0 pt-0.5">
        <h3 className="line-clamp-2 text-[14.5px] font-bold leading-snug sm:text-[17px]" style={{ color: "var(--color-fog-200)" }}>{it.title}</h3>
        <div className="mt-1 text-[12px] font-semibold sm:text-[12.5px]" style={{ color: "var(--color-fog-500)" }}>
          {it.partial ? <>You have {it.haveEps} of {it.totalEps} · <span style={{ color: "#f2c14e" }}>{it.missingEps} episode{it.missingEps === 1 ? "" : "s"} missing</span></>
            : it.missingSeason ? `${it.totalEps || it.epCount ? `${it.totalEps || it.epCount} episodes` : "Season"}${it.year ? ` · ${it.year}` : ""} — not in your library`
            : `${it.year ? `${it.year} · ` : ""}Missing — get it into your library`}
        </div>
        <div className="mt-2 flex items-center gap-2">
          {st === "requested" ? <span className="text-[12.5px] font-bold" style={{ color: "#38d39f" }}>✓ Requested</span>
            : want && st === "idle" ? <span className="text-[12.5px] font-bold" style={{ color: want === "pend" ? "#f2c14e" : "#38d39f" }}>{want === "pend" ? "" : "✓ "}{WANT_LABEL[want]}</span>
            : st === "grabbing" ? <span className="text-[12.5px] font-bold" style={{ color: "#38d39f" }}>Sent to {arr}…</span>
            : st === "grabbed" ? <span className="text-[12.5px] font-bold" style={{ color: "#38d39f" }}>✓ {it.missingSeason ? `Searching Season ${it.season}` : `Grabbing in ${arr}`}</span>
            : st === "error" ? <span className="text-[12px] font-bold" style={{ color: "#ff5d6c" }}>{msg}</span>
            : (
              <>
                <button onClick={request} disabled={st !== "idle"} className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[12.5px] font-bold text-white transition active:scale-95 disabled:opacity-50" style={{ background: `linear-gradient(135deg, ${accent}, #d16bff)` }}>
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6"><path d="M12 5v14M5 12h14" strokeLinecap="round" /></svg>{st === "requesting" ? "Requesting…" : "Request"}
                </button>
                <button onClick={grab} disabled={st !== "idle"} title={it.missingSeason ? `Search Season ${it.season} in Sonarr` : isShow ? "Add to Sonarr + search" : "Add to Radarr + search"} className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12.5px] font-bold ring-1 ring-white/12 transition active:scale-95 disabled:opacity-50" style={{ color: "var(--color-fog-200)" }}>
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 3v12M7 11l5 5 5-5M5 21h14" strokeLinecap="round" strokeLinejoin="round" /></svg>{it.partial ? `Grab ${it.missingEps} ep${it.missingEps === 1 ? "" : "s"}` : it.missingSeason ? `Grab S${it.season}` : "Grab"}
                </button>
              </>
            )}
        </div>
      </div>
    </div>
  );
}
