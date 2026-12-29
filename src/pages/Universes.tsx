import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import type { UniverseCard } from "../lib/api";
import { useLongPress } from "../components/ItemMenu";
import { useDarkLogo, logoFilter } from "../lib/logoTone";
import { cardSized } from "../lib/img";
import Img from "../components/Img";

const SORTS = [
  { id: "curated", label: "Featured" },
  { id: "recent", label: "Recently watched" },
  { id: "size", label: "Biggest" },
  { id: "az", label: "A–Z" },
  { id: "new", label: "Newest" },
] as const;
type SortId = (typeof SORTS)[number]["id"];

export default function Universes() {
  const { data, isLoading } = useQuery({ queryKey: ["universes"], queryFn: () => api.universes() });
  const [sort, setSort] = useState<SortId>(() => {
    try { return (localStorage.getItem("mgx_univ_sort") as SortId) || "curated"; } catch { return "curated"; }
  });
  const pick = (s: SortId) => { setSort(s); try { localStorage.setItem("mgx_univ_sort", s); } catch { /* per-device nicety only */ } };
  const items = useMemo(() => {
    const src = data?.items ?? [];
    // the ones you've been watching first (newest play first); the rest keep the featured order
    if (sort === "recent") return [...src].sort((a, b) => (b.lastWatched || 0) - (a.lastWatched || 0));
    if (sort === "size") return [...src].sort((a, b) => b.count - a.count);
    if (sort === "az") return [...src].sort((a, b) => a.name.localeCompare(b.name));
    if (sort === "new") return [...src].sort((a, b) => (b.yearTo || 0) - (a.yearTo || 0));
    return src;
  }, [data, sort]);

  return (
    <div className="min-h-screen px-4 pb-[calc(env(safe-area-inset-bottom)+7rem)] pt-[calc(env(safe-area-inset-top)+5.5rem)] sm:px-8">
      <div className="page-wide">
        <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl">Universes</h1>
        <p className="mt-1.5 max-w-xl text-[14px]" style={{ color: "var(--color-fog-500)" }}>
          Whole franchises — every film and series — woven together in timeline order.
        </p>
        <div className="rail -mx-4 mb-6 mt-5 flex gap-2 overflow-x-auto px-4 sm:-mx-8 sm:px-8" role="group" aria-label="Sort universes">
          {SORTS.map((s) => {
            const on = s.id === sort;
            return (
              <button key={s.id} onClick={() => pick(s.id)} aria-pressed={on}
                className="shrink-0 rounded-full px-4 py-2 text-[13.5px] font-bold transition active:scale-[0.97]"
                style={on ? { background: "#fff", color: "#000" } : { background: "rgba(255,255,255,0.07)", color: "var(--color-fog-100)", boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.08)" }}>
                {s.label}
              </button>
            );
          })}
        </div>

        {isLoading ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(320px,1fr))] sm:gap-6">
            {Array.from({ length: 12 }).map((_, i) => <div key={i} className="skeleton aspect-[4/3] rounded-2xl sm:aspect-[16/10] sm:rounded-[28px]" />)}
          </div>
        ) : (
          /* Phones: TWO columns (31 full-width cards was 7,850px of scrolling). Desktop: auto-fill. */
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(320px,1fr))] sm:gap-6">
            {items.map((u) => <UnivCard key={u.id} u={u} />)}
          </div>
        )}
      </div>
    </div>
  );
}

// Long-pressable universe card (long-press / right-click → Change artwork: background + logo).
function UnivCard({ u }: { u: UniverseCard }) {
  const lp = useLongPress({ type: "universe", id: u.id, title: u.name, poster: u.poster ?? u.art ?? null });
  const qc = useQueryClient();
  const darkLogo = useDarkLogo(u.logo);
  // Start fetching the universe the moment a cursor or finger lands on the card.
  const warm = () => { qc.prefetchQuery({ queryKey: ["universe", u.id, "release"], queryFn: () => api.universe(u.id, "release") }); };
  const years = u.yearFrom ? (u.yearTo && u.yearTo !== u.yearFrom ? `${u.yearFrom}–${u.yearTo}` : `${u.yearFrom}`) : "";
  // never print a zero ("11 films · 0 series")
  const split = [u.movieCount ? `${u.movieCount} ${u.movieCount === 1 ? "film" : "films"}` : "", u.showCount ? `${u.showCount} series` : ""].filter(Boolean).join(" · ");
  return (
    <Link to={`/universe/${u.id}`} onPointerEnter={warm} onFocus={warm}
      onClick={(e) => { if (lp.fired()) { e.preventDefault(); lp.clearFired(); } }} {...lp.handlers}
      className="poster-lift group relative block aspect-[4/3] overflow-hidden rounded-2xl ring-1 ring-white/10 transition-shadow duration-300 hover:ring-white/20 sm:aspect-[16/10] sm:rounded-[28px]"
      style={{ background: "var(--color-ink-800)", boxShadow: "0 18px 50px rgba(0,0,0,0.55)" }}>
      {u.art ? (
        <Img src={cardSized(u.art)} alt="" loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover transition-transform duration-700 group-hover:scale-[1.07]" />
      ) : (
        <div className="absolute inset-0" style={{ background: `radial-gradient(120% 100% at 30% 0%, ${u.accent}44, var(--color-ink-900))` }} />
      )}
      {/* a deeper floor under the logo: dark logos (Arrowverse, Terminator, Stargate…) used to
          sink into dark art */}
      <div className="absolute inset-0" style={{ background: "linear-gradient(to top, rgba(4,4,8,0.97) 0%, rgba(4,4,8,0.78) 30%, rgba(4,4,8,0.28) 58%, transparent 84%)" }} />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 opacity-60 transition-opacity duration-300 group-hover:opacity-100" style={{ background: `linear-gradient(to top, ${u.accent}30, transparent)` }} />
      {u.avgRating ? (
        <span className="absolute right-2.5 top-2.5 hidden items-center gap-1 rounded-full bg-black/45 px-2 py-1 text-[11px] font-bold backdrop-blur sm:right-4 sm:top-4 sm:flex" style={{ color: "var(--color-gold)" }}>
          <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><path d="m12 2 3.09 6.26L22 9.27l-5 4.87L18.18 21 12 17.27 5.82 21 7 14.14l-5-4.87 6.91-1.01z" /></svg>{u.avgRating.toFixed(1)}
        </span>
      ) : null}
      <div className="absolute inset-x-0 bottom-0 flex flex-col items-start p-3 sm:p-6">
        {u.logo ? (
          <Img src={u.logo} alt={u.name} loading="lazy" decoding="async" className="mb-1.5 h-auto max-h-[38px] w-auto max-w-[84%] object-contain object-left sm:mb-2.5 sm:max-h-[60px] sm:max-w-[72%]"
            style={{ filter: logoFilter(darkLogo, u.logoInvert) }} />
        ) : (
          <div className="font-display text-[15px] font-extrabold leading-tight tracking-[-0.01em] text-white drop-shadow sm:text-[20px]" style={{ textWrap: "balance" }}>{u.name}</div>
        )}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-semibold sm:mt-2 sm:text-[12px]">
          <span style={{ color: "rgba(255,255,255,0.82)" }}>{u.count} titles</span>
          {years ? <><span className="hidden sm:inline" style={{ color: "rgba(255,255,255,0.35)" }}>•</span><span className="hidden sm:inline" style={{ color: "rgba(255,255,255,0.82)" }}>{years}</span></> : null}
          {split ? <><span className="hidden sm:inline" style={{ color: "rgba(255,255,255,0.35)" }}>•</span><span className="hidden sm:inline" style={{ color: "rgba(255,255,255,0.55)" }}>{split}</span></> : null}
        </div>
      </div>
    </Link>
  );
}
