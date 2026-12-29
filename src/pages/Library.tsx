import { useEffect, useRef, useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import type { CollectionCard as CollType, Item } from "../lib/api";
import PosterCard from "../components/PosterCard";
import { useHoverCard } from "../components/HoverCard";
import SmartImg from "../components/SmartImg";
import { cardSized } from "../lib/img";
import LibraryHome from "./LibraryHome";
import { useLongPress } from "../components/ItemMenu";
import Dropdown from "../components/Dropdown";
import Img from "../components/Img";

import { useLibraries } from "../lib/libraries";

const MotionLink = motion.create(Link);
// Every browsable library — surfaced as a scrollable selector so all of them are reachable
// on mobile (the bottom tabs only hold the primary few).
const LIBRARIES = [
  { kind: "movies", title: "Movies", path: "/movies" },
  { kind: "comedy", title: "Comedy", path: "/comedy" },
  { kind: "documentaries", title: "Documentaries", path: "/documentaries" },
  { kind: "shows", title: "Shows", path: "/shows" },
  { kind: "anime", title: "Anime", path: "/anime" },
  { kind: "kids", title: "Kids", path: "/kids" },
  { kind: "kidstv", title: "Kids TV", path: "/kidstv" },
  { kind: "sports", title: "Sports", path: "/sports" },
];
const SORTS = [
  { id: "added", label: "Recently Added" },
  { id: "title", label: "A–Z" },
  { id: "year", label: "Year" },
  { id: "rating", label: "Top Rated" },
  { id: "random", label: "Shuffle" },
];

export default function Library({ kind, title }: { kind: string; title: string }) {
  // Tab lives in the URL so pressing Back from a collection returns to the tab you were on
  // (was component-local state, which reset to "titles" on remount → "bounced to Movies").
  const [params, setParams] = useSearchParams();
  const view: "home" | "all" = params.get("view") === "all" ? "all" : "home";
  // a library of the owner's own videos: no collections, and wide cards (a still is a wide picture)
  const videos = !!useLibraries().find((l) => l.kind === kind)?.videos;
  const tab: "titles" | "collections" = !videos && params.get("tab") === "collections" ? "collections" : "titles";
  const setTab = (t: "titles" | "collections") => setParams((prev) => {
    const p = new URLSearchParams(prev);
    if (t === "collections") p.set("tab", "collections"); else p.delete("tab");
    return p;
  }, { replace: true });
  // sort + genre can arrive in the URL (a Home row's "See all" opens the grid pre-filtered)
  const [sort, setSort] = useState(() => (SORTS.some((x) => x.id === params.get("sort")) ? params.get("sort")! : "title"));   // default = A–Z
  const [genre, setGenre] = useState(() => params.get("genre") || "");
  const [unwatched, setUnwatched] = useState(() => params.get("unwatched") === "1");
  // …and when the browse bar on the library landing changes them while this page is open
  useEffect(() => {
    const s = params.get("sort"), g = params.get("genre");
    if (s && SORTS.some((x) => x.id === s)) setSort(s);
    if (g !== null) setGenre(g);
    setUnwatched(params.get("unwatched") === "1");
  }, [params]);
  // One view toggle for the whole library — titles AND collections render as posters or cards.
  const [savedView, setViewMode] = useState<"poster" | "card">(() => {
    try { return (localStorage.getItem("mgx_lib_view") as "poster" | "card") || "poster"; } catch { return "poster"; }
  });
  const [videoView, setVideoView] = useState<"poster" | "card">("card");
  const viewMode = videos ? videoView : savedView;
  const pickView = (v: "poster" | "card") => { if (videos) { setVideoView(v); return; } setViewMode(v); try { localStorage.setItem("mgx_lib_view", v); } catch { /* */ } };
  // Opt-in: show logo art on title cards instead of the title text. Off by default (some
  // people prefer plain text); those who want auto logos can flip it on, per device.
  const [cardLogos, setCardLogos] = useState<boolean>(() => {
    // Logos ON by default — every card wears its title logo on the art; toggle off to hide.
    try { return localStorage.getItem("mgx_card_logos2") !== "0"; } catch { return true; }
  });
  const toggleCardLogos = () => setCardLogos((on) => { const v = !on; try { localStorage.setItem("mgx_card_logos2", v ? "1" : "0"); } catch { /* */ } return v; });
  const sentinel = useRef<HTMLDivElement>(null);

  const { data: genreData } = useQuery({ queryKey: ["genres", kind], queryFn: () => api.genres(kind) });
  const genreOpts = [{ id: "", label: "All Genres" }, ...(genreData?.genres ?? []).map((g) => ({ id: g, label: g }))];

  const { data, fetchNextPage, hasNextPage, isFetchingNextPage, isLoading } = useInfiniteQuery({
    queryKey: ["library", kind, sort, genre, unwatched],
    queryFn: ({ pageParam }) => api.library(kind, { sort, genre, unwatched, start: pageParam, size: 60 }),
    initialPageParam: 0,
    getNextPageParam: (last, all) => {
      const loaded = all.reduce((n, p) => n + p.items.length, 0);
      return loaded < last.total ? loaded : undefined;
    },
    enabled: view === "all" && tab === "titles",
  });
  const items = data?.pages.flatMap((p) => p.items) ?? [];
  const total = data?.pages[0]?.total ?? 0;

  const { data: colls, isLoading: collsLoading } = useQuery({
    queryKey: ["collections", kind], queryFn: () => api.collections(kind), enabled: view === "all" && tab === "collections",
  });

  useEffect(() => {
    const el = sentinel.current;
    if (!el || tab !== "titles") return;
    const io = new IntersectionObserver((e) => { if (e[0].isIntersecting && hasNextPage && !isFetchingNextPage) fetchNextPage(); }, { rootMargin: "800px" });
    io.observe(el);
    return () => io.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, tab]);

  // Default library view is the home-style landing (hero + rows). The A–Z grid is "See all".
  if (view !== "all") return <LibraryHome kind={kind} title={title} />;

  return (
    <div className="min-h-screen px-4 pb-[calc(env(safe-area-inset-bottom)+7rem)] pt-[calc(env(safe-area-inset-top)+6rem)] sm:px-8">
      <div className="page-wide">
        {/* header */}
        <div className="mb-5">
          <button onClick={() => setParams((p) => { const n = new URLSearchParams(p); n.delete("view"); return n; })}
            className="mb-2 flex w-fit items-center gap-1.5 text-[13px] font-bold transition hover:opacity-80" style={{ color: "var(--color-brand-soft)" }}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="m15 6-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" /></svg>
            {title} home
          </button>
          <LibraryTitle kind={kind} title={title} />
          <div className="mt-1 text-[13px]" style={{ color: "var(--color-fog-500)" }}>
            {tab === "titles" ? (total ? `${total.toLocaleString()} titles` : " ") : `${colls?.items.length ?? 0} collections`}
          </div>
        </div>

        {/* toolbar — one clean row: tab switch · genre/sort · view toggle */}
        <div className="mb-7 flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1 rounded-full p-1" style={{ background: "rgba(255,255,255,0.06)", display: videos ? "none" : undefined }}>
            {(["titles", "collections"] as const).map((t) => (
              <button key={t} onClick={() => setTab(t)} className="rounded-full px-4 py-1.5 text-[13px] font-semibold capitalize transition"
                style={tab === t ? { background: "rgba(255,255,255,0.92)", color: "#000" } : { color: "var(--color-fog-400,#9a9ab0)" }}>
                {t}
              </button>
            ))}
          </div>
          <div className="flex-1" />
          {tab === "titles" ? (
            <>
              <button onClick={() => setParams((p) => { const n = new URLSearchParams(p); if (unwatched) n.delete("unwatched"); else n.set("unwatched", "1"); return n; }, { replace: true })} aria-pressed={unwatched}
                className="rounded-full px-3.5 py-1.5 text-[13px] font-semibold transition"
                style={unwatched ? { background: "rgba(255,255,255,0.92)", color: "#000" } : { background: "rgba(255,255,255,0.06)", color: "var(--color-fog-300)" }}>
                Unwatched
              </button>
              <Dropdown label="Genre" value={genre} options={genreOpts} onSelect={setGenre} />
              <Dropdown label="Sort" value={sort} options={SORTS} onSelect={setSort} />
            </>
          ) : null}
          {/* Opt-in logo art on title cards — only relevant in card view */}
          {viewMode === "card" && tab === "titles" && !videos ? (
            <button onClick={toggleCardLogos} aria-pressed={cardLogos} title="Show logo art on cards"
              className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12.5px] font-semibold transition"
              style={cardLogos
                ? { background: "rgba(139,108,255,0.22)", color: "#c7b6ff", boxShadow: "inset 0 0 0 1px rgba(139,108,255,0.4)" }
                : { background: "rgba(255,255,255,0.06)", color: "var(--color-fog-400,#9a9ab0)" }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M4 7h16M4 12h10M4 17h7" strokeLinecap="round" /></svg>
              <span className="hidden sm:inline">{cardLogos ? "Logos on" : "Logos off"}</span>
            </button>
          ) : null}
          <div className="flex items-center gap-1 rounded-full p-1" style={{ background: "rgba(255,255,255,0.06)" }} title="View">
            {([["poster", "Posters"], ["card", "Cards"]] as const).map(([v, lbl]) => (
              <button key={v} onClick={() => pickView(v)} aria-label={lbl}
                className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12.5px] font-semibold transition"
                style={viewMode === v ? { background: "rgba(255,255,255,0.92)", color: "#000" } : { color: "var(--color-fog-400,#9a9ab0)" }}>
                {v === "poster"
                  ? <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><rect x="4" y="3" width="7" height="18" rx="1.5" /><rect x="13" y="3" width="7" height="18" rx="1.5" /></svg>
                  : <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><rect x="3" y="5" width="18" height="11" rx="2" /></svg>}
                <span className="hidden sm:inline">{lbl}</span>
              </button>
            ))}
          </div>
        </div>

        {/* content */}
        {tab === "titles" ? (
          isLoading ? (
            <Spinner />
          ) : items.length === 0 ? (
            <Empty />
          ) : viewMode === "card" ? (
            <div className="grid gap-5 sm:gap-6" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))" }}>
              {items.map((it) => <TitleCard key={it.id} it={it} logos={cardLogos} />)}
            </div>
          ) : (
            <div className="poster-grid">
              {items.map((it) => <PosterCard key={it.id} item={it} grid />)}
            </div>
          )
        ) : collsLoading ? (
          <Spinner />
        ) : viewMode === "card" ? (
          <div className="grid gap-5 sm:gap-6" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))" }}>
            {(colls?.items ?? []).map((c) => <CollCard key={c.id} c={c} />)}
          </div>
        ) : (
          <div className="poster-grid">
            {(colls?.items ?? []).map((c) => <CollPoster key={c.id} c={c} />)}
          </div>
        )}

        <div ref={sentinel} className="h-10" />
        {isFetchingNextPage ? <div className="grid place-items-center py-6"><div className="h-7 w-7 animate-spin rounded-full border-2 border-white/15 border-t-white/70" /></div> : null}
      </div>
    </div>
  );
}

// The library title doubles as a dropdown to switch libraries — clean, no pills row.
export function LibraryTitle({ kind, title }: { kind: string; title: string }) {
  const nav = useNavigate();
  const extraLibs = useLibraries().filter((l) => l.custom).map((l) => ({ kind: l.kind, title: l.name, path: l.path }));
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);
  return (
    <div ref={ref} className="relative inline-block">
      <button onClick={() => setOpen((o) => !o)} className="flex items-center gap-2.5 active:opacity-80">
        <h1 className="font-display text-[28px] font-bold tracking-tight sm:text-[34px]">{title}</h1>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--color-fog-400,#9a9ab0)" strokeWidth="2.6" className={"mt-1 transition-transform " + (open ? "rotate-180" : "")}><path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      {open ? (
        <div className="absolute left-0 z-40 mt-2 min-w-[230px] overflow-hidden rounded-2xl border border-white/10 bg-black/90 p-1.5 shadow-2xl backdrop-blur-xl">
          {[...LIBRARIES, ...extraLibs].map((l) => (
            <button key={l.kind} onClick={() => { setOpen(false); if (l.kind !== kind) nav(l.path); }}
              className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left transition hover:bg-white/10">
              <span className="grid h-4 w-4 place-items-center">
                {l.kind === kind ? <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--color-brand-soft)" strokeWidth="2.6"><path d="M20 6 9 17l-5-5" strokeLinecap="round" strokeLinejoin="round" /></svg> : null}
              </span>
              <span className="flex-1 text-[15px] font-semibold" style={{ color: l.kind === kind ? "#fff" : "var(--color-fog-300)" }}>{l.title}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

// Collection card — the cinematic Universe-card treatment (landscape art + logo/name +
// COLLECTION badge + year range · titles · films). Long-press → Change artwork.
function CollCard({ c }: { c: CollType }) {
  const lp = useLongPress({ type: "collection", id: c.id, title: c.title, poster: c.poster ?? c.art ?? null, count: c.count });
  const label = c.title.replace(/ Collection$/, "");
  const years = c.yearFrom ? (c.yearTo && c.yearTo !== c.yearFrom ? `${c.yearFrom}–${c.yearTo}` : `${c.yearFrom}`) : null;
  const mv = c.movieCount ?? 0, sh = c.showCount ?? 0;
  const breakdown = sh > 0 ? `${mv} films · ${sh} series` : `${mv || c.count} films`;
  return (
    <MotionLink
      to={`/collection/${c.id}`}
      onClick={(e) => { if (lp.fired()) { e.preventDefault(); lp.clearFired(); } }}
      {...lp.handlers}
      whileHover={{ y: -6 }} transition={{ type: "spring", stiffness: 340, damping: 24 }}
      className="group relative block aspect-[16/10] overflow-hidden rounded-[28px] ring-1 ring-white/10 transition-shadow duration-300 hover:ring-white/20"
      style={{ background: "var(--color-ink-800)", boxShadow: "0 18px 50px rgba(0,0,0,0.55)" }}
    >
      {c.art || c.poster ? (
        <SmartImg src={cardSized(c.art || c.poster!)!} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover transition-transform duration-700 group-hover:scale-[1.07]" />
      ) : (
        <div className="absolute inset-0" style={{ background: "radial-gradient(120% 100% at 30% 0%, rgba(139,108,255,0.28), var(--color-ink-900))" }} />
      )}
      <div className="absolute inset-0" style={{ background: "linear-gradient(to top, rgba(4,4,8,0.95) 2%, rgba(4,4,8,0.4) 50%, transparent 84%)" }} />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 opacity-60 transition-opacity duration-300 group-hover:opacity-100" style={{ background: "linear-gradient(to top, rgba(139,108,255,0.19), transparent)" }} />
      <div className="absolute inset-x-5 top-4 flex items-center gap-2">
        <span className="rounded-full px-2.5 py-1 text-[9.5px] font-bold uppercase tracking-[0.18em] backdrop-blur" style={{ background: "rgba(0,0,0,0.4)", color: "#c9b8ff" }}>Collection</span>
      </div>
      <div className="absolute inset-x-0 bottom-0 flex flex-col items-start p-6">
        {c.logo ? (
          <Img src={c.logo} alt={label} loading="lazy" decoding="async" className="mb-2.5 h-auto max-h-[58px] w-auto max-w-[72%] object-contain" style={{ filter: "drop-shadow(0 3px 14px rgba(0,0,0,0.85))" }} />
        ) : c.logoHidden ? null : (
          <div className="text-[20px] font-extrabold leading-tight tracking-[-0.01em] text-white drop-shadow" style={{ textWrap: "balance" }}>{label}</div>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] font-semibold">
          {years ? <><span style={{ color: "rgba(255,255,255,0.82)" }}>{years}</span><span style={{ color: "rgba(255,255,255,0.35)" }}>•</span></> : null}
          <span style={{ color: "rgba(255,255,255,0.82)" }}>{c.count} titles</span>
          <span style={{ color: "rgba(255,255,255,0.35)" }}>•</span>
          <span style={{ color: "rgba(255,255,255,0.55)" }}>{breakdown}</span>
        </div>
      </div>
    </MotionLink>
  );
}

// Poster-style collection card — shows the collection's own (often hand-crafted) poster
// art at full quality. For people who put real work into their collection posters.
function CollPoster({ c }: { c: CollType }) {
  const lp = useLongPress({ type: "collection", id: c.id, title: c.title, poster: c.poster ?? null, count: c.count });
  const label = c.title.replace(/ Collection$/, "");
  return (
    <MotionLink to={`/collection/${c.id}`}
      onClick={(e) => { if (lp.fired()) { e.preventDefault(); lp.clearFired(); } }} {...lp.handlers}
      whileHover={{ y: -6 }} transition={{ type: "spring", stiffness: 380, damping: 26 }} className="group block text-left">
      <div className="relative aspect-[2/3] overflow-hidden rounded-xl ring-1 ring-white/[0.06]" style={{ background: "var(--color-ink-800)", boxShadow: "0 10px 30px rgba(0,0,0,0.45)" }}>
        {c.poster ? (
          <SmartImg src={c.poster} alt={c.title} loading="lazy" className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.06]" />
        ) : (
          <div className="grid h-full w-full place-items-center px-3 text-center text-[13px] font-semibold" style={{ color: "var(--color-fog-500)" }}>{label}</div>
        )}
        <div className="absolute right-2 top-2 flex items-center gap-1 rounded-md bg-black/60 px-1.5 py-0.5 text-[10px] font-bold text-white backdrop-blur">
          <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="m12 3 9 5-9 5-9-5 9-5Z" strokeLinejoin="round" /></svg>{c.count}
        </div>
      </div>
      <div className="mt-2 px-0.5">
        <div className="truncate text-[13.5px] font-semibold" style={{ color: "var(--color-fog-100)" }}>{label}</div>
        <div className="truncate text-[12px]" style={{ color: "var(--color-fog-500)" }}>{c.count} titles</div>
      </div>
    </MotionLink>
  );
}

// Landscape "card" view for a single title — backdrop art + the title (and meta), the same
// cinematic treatment as the collection cards. Long-press → quick menu, like the poster.
// Title on a card: logo art when the viewer opted in (and one exists), with the title text
// as a graceful fallback (no logo, or the image fails to load).
function CardTitle({ it, isColl, logos }: { it: Item; isColl: boolean; logos: boolean }) {
  const [logoOk, setLogoOk] = useState(true);
  const text = isColl ? it.title.replace(/ Collection$/, "") : it.title;
  // A logo you explicitly set (curated) always shows; the toggle only governs auto/Plex logos.
  if ((logos || it.logoCurated) && it.logo && logoOk)
    return (
      <Img
        src={it.logo}
        alt={text}
        loading="lazy"
        onError={() => setLogoOk(false)}
        className="max-h-[52px] w-auto max-w-[76%] object-contain object-left"
        style={{ filter: (it.logoInvert ? "brightness(0) invert(1) " : "") + "drop-shadow(0 3px 14px rgba(0,0,0,0.85))" }}
      />
    );
  return (
    <div className="text-[16.5px] font-extrabold leading-tight tracking-[-0.01em] text-white drop-shadow" style={{ textWrap: "balance" }}>{text}</div>
  );
}

function TitleCard({ it, logos = false }: { it: Item; logos?: boolean }) {
  const isColl = !!it.isCollection;
  const lp = useLongPress(isColl
    ? { type: "collection", id: it.id, title: it.title, poster: it.poster ?? it.art ?? null, count: it.count }
    : { type: "item", id: it.id, title: it.title, poster: it.poster ?? null, year: it.year ?? null, kind: it.kind, progress: it.progress, missing: it.missing, tmdb: it.tmdb });
  const hc = useHoverCard(it, !isColl);
  return (
    <MotionLink {...hc} to={isColl ? `/collection/${it.id}` : `/title/${it.id}`}
      onClick={(e) => { if (lp.fired()) { e.preventDefault(); lp.clearFired(); } }} {...lp.handlers}
      whileHover={{ y: -5 }} transition={{ type: "spring", stiffness: 360, damping: 25 }}
      className="group relative block aspect-[16/10] overflow-hidden rounded-2xl ring-1 ring-white/[0.07]"
      style={{ background: "var(--color-ink-800)", boxShadow: "0 12px 34px rgba(0,0,0,0.5)" }}>
      {(it.cardArt || it.art) ? (
        <SmartImg src={cardSized(it.cardArt || it.art!)!} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.06]" />
      ) : (
        <div className="absolute inset-0" style={{ background: "radial-gradient(120% 100% at 30% 0%, rgba(139,108,255,0.22), var(--color-ink-900))" }} />
      )}
      <div className="absolute inset-0" style={{ background: "linear-gradient(to top, rgba(4,4,8,0.93) 4%, rgba(4,4,8,0.35) 48%, transparent 82%)" }} />
      {/* Single titles: meta pill at the top-left, matching the collection badge placement */}
      {!isColl ? (
        <div className="absolute left-4 top-3 flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.1em] backdrop-blur" style={{ background: "rgba(0,0,0,0.42)" }}>
          <span style={{ color: "var(--color-brand-soft)" }}>{String(it.id).startsWith("fs-v-") ? "Video" : it.kind === "movie" ? "Film" : "Series"}</span>
          {it.year ? <><span style={{ opacity: 0.4, color: "#fff" }}>·</span><span style={{ color: "rgba(255,255,255,0.85)" }}>{it.year}</span></> : null}
          {it.contentRating ? <><span style={{ opacity: 0.4, color: "#fff" }}>·</span><span style={{ color: "rgba(255,255,255,0.85)" }}>{it.contentRating}</span></> : null}
        </div>
      ) : null}
      {it.rating ? (
        <div className="absolute right-2.5 top-2.5 flex items-center gap-1 rounded-full bg-black/55 px-2 py-0.5 text-[11px] font-bold text-white backdrop-blur">
          <svg width="10" height="10" viewBox="0 0 24 24" fill="var(--color-gold)"><path d="m12 2 3.09 6.26L22 9.27l-5 4.87L18.18 21 12 17.27 5.82 21 7 14.14l-5-4.87 6.91-1.01z" /></svg>{it.rating.toFixed(1)}
        </div>
      ) : null}
      <div className="absolute inset-x-0 bottom-0 p-4">
        <CardTitle it={it} isColl={isColl} logos={logos} />
        {isColl ? (
        <div className="mt-1 flex items-center gap-2 text-[12px] font-semibold" style={{ color: "rgba(255,255,255,0.7)" }}>
          <span className="uppercase tracking-wide" style={{ color: "var(--color-brand-soft)" }}>Collection</span>
          <span style={{ opacity: 0.4 }}>•</span><span>{(it.count ?? it.movieCount) ?? 0} titles</span>
        </div>
        ) : null}
      </div>
      {!isColl && it.progress ? <div className="absolute inset-x-0 bottom-0"><div className="h-1 w-full bg-white/20"><div className="h-full" style={{ width: `${it.progress}%`, background: "var(--color-brand)" }} /></div></div> : null}
    </MotionLink>
  );
}

const Spinner = () => <div className="grid place-items-center py-32"><div className="h-9 w-9 animate-spin rounded-full border-2 border-white/15 border-t-white/80" /></div>;
const Empty = () => <div className="py-32 text-center text-[15px]" style={{ color: "var(--color-fog-500)" }}>Nothing here yet.</div>;
