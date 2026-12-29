import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import type { BrowseCard, RequestRow } from "../lib/api";
import PosterCard from "../components/PosterCard";
import Rail from "../components/Rail";
import RequestSheet, { StatusWord } from "../components/RequestSheet";
import { useHoverCard } from "../components/HoverCard";
import Img from "../components/Img";
import Gaps from "./discover/Gaps";
import { useWant } from "../lib/want";

/* Discover — the whole request app.

   Four ways in, because people arrive wanting different things: "show me something" (the
   curated rows), "let me dig" (Films and Series, with real filters over everything TMDB
   has), and "where's the thing I asked for" (My requests). Every card already knows whether
   you own it and whether anyone has asked for it, so the grid never offers the same title
   twice. */

type Tab = "foryou" | "movie" | "tv" | "gaps" | "mine";
const TABS: { id: Tab; label: string }[] = [
  { id: "foryou", label: "For you" },
  { id: "movie", label: "Films" },
  { id: "tv", label: "Series" },
  { id: "gaps", label: "Missing" },
  { id: "mine", label: "My requests" },
];

export default function Discover() {
  const [tab, setTab] = useState<Tab>("foryou");
  const [sheet, setSheet] = useState<BrowseCard | null>(null);
  const [search, setSearch] = useState("");

  return (
    <div className="mx-auto w-full max-w-[1600px] px-4 pt-[calc(env(safe-area-inset-top)+5.5rem)] sm:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl">Discover</h1>
          <p className="mt-2 text-[14px]" style={{ color: "var(--color-fog-500)" }}>
            Everything that exists, not just what you own. Play what's yours, ask for the rest.
          </p>
        </div>
        <SearchBox value={search} onChange={setSearch} />
      </div>

      {/* the four ways in */}
      <div className="mt-6 flex gap-1.5 overflow-x-auto pb-1">
        {TABS.map((t) => (
          <button key={t.id} onClick={() => setTab(t.id)}
                  className="shrink-0 rounded-full px-4 py-2 text-[13.5px] font-bold transition"
                  style={tab === t.id
                    ? { background: "#fff", color: "#000" }
                    : { background: "rgba(255,255,255,0.06)", color: "var(--color-fog-300)" }}>
            {t.label}
          </button>
        ))}
      </div>

      <div className="mt-6">
        {search.trim()
          ? <SearchResults q={search} onOpen={setSheet} />
          : tab === "foryou" ? <ForYou onOpen={setSheet} />
          : tab === "mine" ? <MyRequests />
          : tab === "gaps" ? <Gaps onOpen={setSheet} />
          : <Browse key={tab} media={tab} onOpen={setSheet} />}
      </div>

      {sheet ? <RequestSheet card={sheet} onClose={() => setSheet(null)} /> : null}
      <div className="pb-[calc(env(safe-area-inset-bottom)+7rem)]" />
    </div>
  );
}

/* ── search ──────────────────────────────────────────────────────────────── */

function SearchBox({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="relative w-full sm:w-[340px]">
      <svg className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ color: "var(--color-fog-600,#6a6a80)" }}>
        <circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" strokeLinecap="round" />
      </svg>
      <input value={value} onChange={(e) => onChange(e.target.value)}
             placeholder="Search everything…" aria-label="Search everything"
             className="w-full rounded-full py-2.5 pl-10 pr-9 text-[14px] font-semibold outline-none ring-1 ring-white/10 focus:ring-white/25"
             style={{ background: "rgba(255,255,255,0.05)", color: "var(--color-fog-100)" }} />
      {value ? (
        <button onClick={() => onChange("")} aria-label="Clear search"
                className="absolute right-3 top-1/2 -translate-y-1/2" style={{ color: "var(--color-fog-500)" }}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" /></svg>
        </button>
      ) : null}
    </div>
  );
}

function SearchResults({ q, onOpen }: { q: string; onOpen: (c: BrowseCard) => void }) {
  const [debounced, setDebounced] = useState(q);
  useEffect(() => { const t = setTimeout(() => setDebounced(q), 320); return () => clearTimeout(t); }, [q]);
  const { data, isFetching } = useQuery({
    queryKey: ["discover-search", debounced],
    queryFn: () => api.discoverSearch(debounced),
    enabled: debounced.trim().length > 1,
    staleTime: 120_000,
  });
  if (debounced.trim().length < 2) return <Hint>Keep typing…</Hint>;
  if (isFetching && !data) return <Spinner />;
  if (!data?.items.length) return <Hint>Nothing matched “{debounced}”.</Hint>;
  return (
    <>
      <RowHead>{data.total.toLocaleString()} result{data.total === 1 ? "" : "s"}</RowHead>
      <Grid cards={data.items} onOpen={onOpen} />
    </>
  );
}

/* ── for you: the curated rows ───────────────────────────────────────────── */

function ForYou({ onOpen }: { onOpen: (c: BrowseCard) => void }) {
  const { data, isLoading } = useQuery({ queryKey: ["discover"], queryFn: api.discover, staleTime: 300_000 });
  const { data: tmdb } = useQuery({ queryKey: ["studio-discover"], queryFn: api.studioDiscover, staleTime: 600_000 });
  if (isLoading) return <Spinner />;
  const mine = data?.sections || [];
  const rows = tmdb?.sections || [];
  if (!mine.length && !rows.length) return <Hint>Nothing to discover yet.</Hint>;
  return (
    <>
      {mine.map((s) => (
        <section key={s.label} className="mb-9">
          <RowHead>{s.label}</RowHead>
          <div className="rail-in"><Rail gap="gap-3" label={s.label}>
            {s.items.map((it) => <PosterCard key={it.id} item={it} status />)}
          </Rail></div>
        </section>
      ))}
      {rows.map((s) => (
        <section key={s.label} className="mb-9">
          <RowHead>{s.label}</RowHead>
          <div className="rail-in"><Rail gap="gap-3" label={s.label}>
            {s.items.map((c) => (
              <div key={`${c.type}-${c.tmdb}`} className="w-[118px] shrink-0 sm:w-[138px]">
                <TmdbCardTile card={c as BrowseCard} onOpen={onOpen} />
              </div>
            ))}
          </Rail></div>
        </section>
      ))}
    </>
  );
}

/* ── browse: filters over everything TMDB has ────────────────────────────── */

type Filters = {
  sort: string; genre: string; network: string; company: string;
  from: string; to: string; rating: string; owned: string;
};
const EMPTY: Filters = { sort: "", genre: "", network: "", company: "", from: "", to: "", rating: "", owned: "" };

function Browse({ media, onOpen }: { media: "movie" | "tv"; onOpen: (c: BrowseCard) => void }) {
  const [f, setF] = useState<Filters>(EMPTY);
  const { data: meta } = useQuery({ queryKey: ["discover-meta", media], queryFn: () => api.discoverMeta(media), staleTime: 3_600_000 });
  const set = (k: keyof Filters) => (v: string) => setF((p) => ({ ...p, [k]: v }));

  const params = useMemo(() => ({
    media, sort: f.sort || undefined, genre: f.genre || undefined,
    network: f.network || undefined, company: f.company || undefined,
    from: f.from || undefined, to: f.to || undefined,
    rating: f.rating || undefined, owned: f.owned || undefined,
  }), [media, f]);

  const qy = useInfiniteQuery({
    queryKey: ["browse", params],
    queryFn: ({ pageParam = 1 }) => api.discoverBrowse({ ...params, page: pageParam as number }),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page < last.pages ? last.page + 1 : undefined),
    staleTime: 120_000,
  });

  const cards = (qy.data?.pages || []).flatMap((p) => p.items);
  // Infinite scroll: a sentinel at the end of the grid pulls the next page into view.
  const sentinel = useRef<HTMLDivElement | null>(null);
  const onIntersect = useCallback(() => {
    if (qy.hasNextPage && !qy.isFetchingNextPage) qy.fetchNextPage();
  }, [qy]);
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((es) => { if (es[0].isIntersecting) onIntersect(); }, { rootMargin: "900px" });
    io.observe(el);
    return () => io.disconnect();
  }, [onIntersect]);

  // One "Released" choice stands in for the old From and To year pair.
  const eras = useMemo(() => {
    const y = new Date().getFullYear();
    return [
      { v: `${y}-${y}`, l: "This year" }, { v: `${y - 1}-${y - 1}`, l: "Last year" },
      { v: "2020-", l: "2020s" }, { v: "2010-2019", l: "2010s" }, { v: "2000-2009", l: "2000s" },
      { v: "1990-1999", l: "1990s" }, { v: "1980-1989", l: "1980s" }, { v: "-1979", l: "Before 1980" },
    ];
  }, []);
  const era = f.from || f.to ? `${f.from}-${f.to}` : "";
  const setEra = (v: string) => { const [from, to] = v ? v.split("-") : ["", ""]; setF((p) => ({ ...p, from, to })); };

  const [open, setOpen] = useState(false);
  const houses = media === "tv" ? (meta?.networks || []) : (meta?.studios || []);
  const houseKey: keyof Filters = media === "tv" ? "network" : "company";
  const houseWord = media === "tv" ? "Network" : "Studio";
  const libraryOpts = [{ v: "no", l: "Not in my library" }, { v: "yes", l: "Already mine" }];
  const ratingOpts = [7, 7.5, 8, 8.5, 9].map((r) => ({ v: String(r), l: `${r}+` }));
  // What is switched on inside the panel, so it stays readable while the panel is shut.
  const chips = [
    f[houseKey] ? { k: "house", l: houses.find((h) => String(h.id) === f[houseKey])?.name || houseWord, off: () => set(houseKey)("") } : null,
    era ? { k: "era", l: eras.find((e) => e.v === era)?.l || "Released", off: () => setEra("") } : null,
    f.rating ? { k: "rating", l: `★ ${f.rating}+`, off: () => set("rating")("") } : null,
    f.owned ? { k: "owned", l: libraryOpts.find((o) => o.v === f.owned)?.l || "", off: () => set("owned")("") } : null,
  ].filter(Boolean) as { k: string; l: string; off: () => void }[];
  const total = qy.data?.pages[0].total || 0;

  return (
    <>
      {/* Two dropdowns you reach for every time, and one Filters button for the rest:
          a single row on a phone instead of three. */}
      <div className="flex items-center gap-2">
        <Select label="Sort" value={f.sort} onChange={set("sort")}
                options={(meta?.sorts || []).map((s) => ({ v: s.id, l: s.name }))} placeholder="Most popular" />
        <Select label="Genre" value={f.genre} onChange={set("genre")}
                options={(meta?.genres || []).map((g) => ({ v: String(g.id), l: g.name }))} placeholder="Any genre" />
        <button onClick={() => setOpen(true)} aria-haspopup="dialog"
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-2 text-[12.5px] font-bold transition"
                style={chips.length
                  ? { background: "rgba(209,107,255,0.16)", color: "#fff", boxShadow: "inset 0 0 0 1px #d16bff" }
                  : { background: "rgba(255,255,255,0.055)", color: "var(--color-fog-300)", boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.08)" }}>
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M4 7h16M7 12h10M10 17h4" /></svg>
          Filters{chips.length ? <span className="tabular-nums" style={{ color: "#d16bff" }}>{chips.length}</span> : null}
        </button>
      </div>

      {chips.length ? (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {chips.map((c) => (
            <button key={c.k} onClick={c.off} aria-label={`Remove ${c.l}`}
                    className="inline-flex items-center gap-1.5 rounded-full py-1 pl-2.5 pr-2 text-[11.5px] font-bold"
                    style={{ background: "rgba(255,255,255,0.07)", color: "var(--color-fog-300)" }}>
              {c.l}
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          ))}
          <button onClick={() => setF((p) => ({ ...EMPTY, sort: p.sort, genre: p.genre }))}
                  className="px-1.5 py-1 text-[11.5px] font-bold" style={{ color: "#d16bff" }}>Clear</button>
        </div>
      ) : null}

      {open ? (
        <div className="fixed inset-0 z-[75] flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-label="Filters"
             style={{ background: "var(--glass-scrim)", backdropFilter: "blur(10px)" }}
             onClick={(e) => { if (e.target === e.currentTarget) setOpen(false); }}>
          <div className="w-full rounded-t-[24px] px-5 pt-3 ring-1 ring-white/10 sm:max-w-[420px] sm:rounded-[24px] sm:pt-5"
               style={{ background: "var(--glass-sheet)", backdropFilter: "var(--glass-blur)", WebkitBackdropFilter: "var(--glass-blur)", paddingBottom: "max(env(safe-area-inset-bottom), 1.25rem)" }}>
            <div className="mx-auto mb-3 h-1 w-10 rounded-full sm:hidden" style={{ background: "rgba(255,255,255,0.18)" }} />
            <div className="flex items-center justify-between">
              <h3 className="font-display text-[19px] font-extrabold tracking-tight">Filters</h3>
              {chips.length ? (
                <button onClick={() => setF((p) => ({ ...EMPTY, sort: p.sort, genre: p.genre }))}
                        className="text-[12.5px] font-bold" style={{ color: "#d16bff" }}>Clear all</button>
              ) : null}
            </div>
            <div className="mt-4 grid gap-3.5">
              <Select wide label={houseWord} value={f[houseKey]} onChange={set(houseKey)}
                      options={houses.map((n) => ({ v: String(n.id), l: n.name }))} placeholder={`Any ${houseWord.toLowerCase()}`} />
              <Select wide label="Released" value={era} onChange={setEra} options={eras} placeholder="Any time" />
              <Select wide label="Rating" value={f.rating} onChange={set("rating")} options={ratingOpts} placeholder="Any rating" />
              <Select wide label="Library" value={f.owned} onChange={set("owned")} options={libraryOpts} placeholder="Everything" />
            </div>
            <button onClick={() => setOpen(false)}
                    className="mt-5 w-full rounded-full py-3 text-[14px] font-extrabold text-white"
                    style={{ background: "linear-gradient(135deg,#d16bff,#8f5bff)" }}>
              {qy.isFetching && !qy.isFetchingNextPage ? "Looking…" : `Show ${total.toLocaleString()} title${total === 1 ? "" : "s"}`}
            </button>
          </div>
        </div>
      ) : null}

      {qy.isLoading ? <Spinner /> : !cards.length ? (
        <Hint>Nothing matches those filters.</Hint>
      ) : (
        <>
          <RowHead>{(qy.data?.pages[0].total || 0).toLocaleString()} title{qy.data?.pages[0].total === 1 ? "" : "s"}</RowHead>
          <Grid cards={cards} onOpen={onOpen} />
          <div ref={sentinel} className="h-10" />
          {qy.isFetchingNextPage ? <Spinner /> : null}
          {!qy.hasNextPage && cards.length > 20 ? (
            <div className="py-8 text-center text-[12.5px]" style={{ color: "var(--color-fog-600,#6a6a80)" }}>That's everything.</div>
          ) : null}
        </>
      )}
    </>
  );
}

/* ── my requests ─────────────────────────────────────────────────────────── */

function MyRequests() {
  const { data, isLoading } = useQuery({ queryKey: ["requests", "mine"], queryFn: () => api.requests({ mine: 1, limit: 100 }), refetchInterval: 60_000 });
  if (isLoading) return <Spinner />;
  const items = data?.items || [];
  if (!items.length) return <Hint>You haven't asked for anything yet. Find something in Films or Series.</Hint>;
  return (
    <div className="space-y-2.5">
      {items.map((r) => <RequestLine key={r.id} r={r} />)}
    </div>
  );
}

function RequestLine({ r }: { r: RequestRow }) {
  const body = (
    <div className="flex items-center gap-3.5 rounded-2xl p-2.5 ring-1 ring-white/[0.07] transition hover:bg-white/[0.04]" style={{ background: "rgba(255,255,255,0.02)" }}>
      <div className="aspect-[2/3] w-[54px] shrink-0 overflow-hidden rounded-lg" style={{ background: "var(--color-ink-800,#15151f)" }}>
        {r.poster ? <Img src={r.poster} alt="" loading="lazy" className="h-full w-full object-cover" /> : null}
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-[15px] font-bold leading-snug [overflow-wrap:anywhere]">{r.title}{r.year ? <span className="font-semibold" style={{ color: "var(--color-fog-500)" }}> ({r.year})</span> : null}</div>
        <div className="mt-0.5 text-[12.5px] font-semibold"><StatusWord s={r.status} /></div>
        <div className="mt-0.5 text-[12px]" style={{ color: "var(--color-fog-600,#6a6a80)" }}>
          asked {r.ago}{r.seasons.length ? ` · ${r.seasons.length} season${r.seasons.length === 1 ? "" : "s"}` : ""}
          {r.note ? ` · ${r.note}` : ""}
        </div>
      </div>
      {r.status === "available" && r.rk ? (
        <span className="shrink-0 rounded-full px-3 py-1.5 text-[12px] font-bold" style={{ background: "#38d39f1e", color: "#38d39f" }}>Watch it</span>
      ) : null}
    </div>
  );
  return r.status === "available" && r.rk ? <Link to={`/title/${r.rk}`}>{body}</Link> : body;
}

/* ── shared bits ─────────────────────────────────────────────────────────── */

function Grid({ cards, onOpen }: { cards: BrowseCard[]; onOpen: (c: BrowseCard) => void }) {
  return (
    <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-7 xl:grid-cols-8">
      {cards.map((c, i) => <TmdbCardTile key={`${c.type}-${c.tmdb}-${i}`} card={c} onOpen={onOpen} />)}
    </div>
  );
}

function TmdbCardTile({ card, onOpen }: { card: BrowseCard; onOpen: (c: BrowseCard) => void }) {
  const req = card.request;
  // what Radarr/Sonarr say too, so a title asked for anywhere else still reads as asked for
  const want = useWant(card.tmdb, card.type, !card.owned);
  // The corner mark is the whole point of the grid: own it, asked for it, or free to ask.
  const mark = card.owned ? { t: "In library", c: "#38d39f" }
    : want === "dl" ? { t: "Downloading", c: "#38d39f" }
    : want === "have" ? { t: "Arriving", c: "#38d39f" }
    : want === "req" ? { t: "Requested", c: "#d16bff" }
    : req?.status === "pending" || want === "pend" ? { t: "Asked for", c: "#f2c14e" }
    : req?.status === "approved" ? { t: "On the way", c: "#d16bff" }
    : req?.status === "available" ? { t: "Ready", c: "#38d39f" }
    : null;
  const kind = card.type === "tv" ? "show" : "movie";
  const hc = useHoverCard({ id: `tmdb-${card.type}-${card.tmdb}`, tmdb: card.tmdb, kind, title: card.title, year: Number(card.year) || undefined, rating: card.rating || null,
    poster: card.poster, art: card.backdrop || null, summary: card.overview || "", duration: 0, logo: null, addedAt: 0, missing: !card.owned }, true, { onOpen: () => onOpen(card) });
  return (
    <button {...hc} onClick={() => onOpen(card)} className="group block w-full text-left">
      <div data-poster className="relative aspect-[2/3] w-full overflow-hidden rounded-xl ring-1 ring-white/[0.07]" style={{ background: "var(--color-ink-800,#15151f)" }}>
        {card.poster
          ? <Img src={card.poster} alt="" loading="lazy" className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105" />
          : <div className="grid h-full place-items-center px-2 text-center text-[11.5px] font-semibold" style={{ color: "var(--color-fog-600,#6a6a80)" }}>{card.title}</div>}
        {mark ? (
          <div className="absolute left-1.5 top-1.5 rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide"
               style={{ background: "rgba(5,5,9,0.82)", color: mark.c }}>{mark.t}</div>
        ) : null}
        {card.rating ? (
          <div className="absolute bottom-1.5 right-1.5 rounded-md px-1.5 py-0.5 text-[10.5px] font-bold tabular-nums"
               style={{ background: "rgba(5,5,9,0.82)", color: "var(--color-gold,#f2c14e)" }}>★ {Number(card.rating).toFixed(1)}</div>
        ) : null}
      </div>
      <div className="mt-1.5 text-[12.5px] font-bold leading-tight [overflow-wrap:anywhere]">{card.title}</div>
      <div className="text-[11.5px]" style={{ color: "var(--color-fog-600,#6a6a80)" }}>
        {card.year}{card.type === "tv" ? " · Series" : ""}
      </div>
    </button>
  );
}

function Select({ label, value, onChange, options, placeholder, wide }: {
  label: string; value: string; onChange: (v: string) => void;
  options: { v: string; l: string }[]; placeholder: string; wide?: boolean;
}) {
  const on = !!value;
  return (
    <label className={wide ? "block" : "relative inline-flex min-w-0 items-center"}>
      <span className={wide ? "mb-1.5 block text-[11.5px] font-bold uppercase tracking-wide" : "sr-only"}
            style={wide ? { color: "var(--color-fog-500)" } : undefined}>{label}</span>
      <span className={wide ? "relative flex items-center" : "contents"}>
        <select value={value} onChange={(e) => onChange(e.target.value)}
                className={`appearance-none truncate outline-none transition font-bold ${wide ? "w-full rounded-2xl py-3 pl-4 pr-10 text-[14px]" : "min-w-0 max-w-full rounded-full py-2 pl-3.5 pr-8 text-[12.5px]"}`}
                style={on
                  ? { background: "rgba(209,107,255,0.16)", color: "#fff", boxShadow: "inset 0 0 0 1px #d16bff" }
                  : { background: "rgba(255,255,255,0.055)", color: "var(--color-fog-300)", boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.08)" }}>
          <option value="">{placeholder}</option>
          {options.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
        </select>
        <svg className={`pointer-events-none absolute ${wide ? "right-4" : "right-3"}`} width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" style={{ color: on ? "#d16bff" : "var(--color-fog-600,#6a6a80)" }}>
          <path d="M6 9l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
    </label>
  );
}

function RowHead({ children }: { children: React.ReactNode }) {
  return <h2 className="mb-3 mt-1 font-display text-[19px] font-bold tracking-[-0.02em] sm:text-[22px]">{children}</h2>;
}
function Hint({ children }: { children: React.ReactNode }) {
  return <div className="grid place-items-center py-20 text-center text-[14px]" style={{ color: "var(--color-fog-500)" }}>{children}</div>;
}
function Spinner() {
  return <div className="grid place-items-center py-16"><div className="h-8 w-8 animate-spin rounded-full border-2 border-white/15 border-t-white/80" /></div>;
}
