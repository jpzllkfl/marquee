import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "react-router-dom";
import { api } from "../lib/api";
import PosterCard from "./PosterCard";

type Facets = { kind: string; genre: string; minRating: number; resolution: string; yearFrom: string; yearTo: string; person: string };
const EMPTY: Facets = { kind: "", genre: "", minRating: 0, resolution: "", yearFrom: "", yearTo: "", person: "" };

// Library search for the web/mobile/iPad app — debounced title search PLUS facets
// (kind, genre, year range, rating, resolution, person). Facet-only searches work too.
export default function SearchOverlay({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [dq, setDq] = useState("");
  const [f, setF] = useState<Facets>(EMPTY);
  const [df, setDf] = useState<Facets>(EMPTY);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const loc = useLocation();

  const genresQ = useQuery({ queryKey: ["genres", "movies"], queryFn: () => api.genres("movies"), enabled: open, staleTime: Infinity });

  useEffect(() => {
    if (open) { const t = setTimeout(() => inputRef.current?.focus(), 60); return () => clearTimeout(t); }
    setQ(""); setDq(""); setF(EMPTY); setDf(EMPTY); setFiltersOpen(false);
  }, [open]);

  useEffect(() => { const t = setTimeout(() => setDq(q.trim()), 200); return () => clearTimeout(t); }, [q]);
  useEffect(() => { const t = setTimeout(() => setDf(f), 350); return () => clearTimeout(t); }, [f]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, [open, onClose]);

  const lastPath = useRef(loc.pathname);
  useEffect(() => { if (open && loc.pathname !== lastPath.current) onClose(); lastPath.current = loc.pathname; }, [loc.pathname, open, onClose]);

  const anyFacet = !!(df.kind || df.genre || df.minRating || df.resolution || df.yearFrom || df.yearTo || df.person);
  const facetCount = [f.kind, f.genre, f.minRating, f.resolution, f.yearFrom, f.yearTo, f.person].filter(Boolean).length;
  const facetArg = useMemo(() => ({
    kind: df.kind, genre: df.genre, resolution: df.resolution, person: df.person,
    minRating: df.minRating || undefined, yearFrom: df.yearFrom ? Number(df.yearFrom) : undefined, yearTo: df.yearTo ? Number(df.yearTo) : undefined,
  }), [df]);

  const { data, isFetching } = useQuery({
    queryKey: ["search", dq, JSON.stringify(facetArg)],
    queryFn: () => api.search(dq, facetArg),
    enabled: open && (dq.length >= 2 || anyFacet),
    staleTime: 60_000,
  });
  const items = data?.items ?? [];
  const show = dq.length >= 2 || anyFacet;
  const set = (patch: Partial<Facets>) => setF((p) => ({ ...p, ...patch }));

  if (!open) return null;
  const chip = (on: boolean) => on
    ? { background: "var(--ai,linear-gradient(135deg,#8b6cff,#d16bff))", color: "#fff" }
    : { background: "rgba(255,255,255,0.06)", color: "var(--color-fog-300)" };
  const Pill = ({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) => (
    <button onClick={onClick} className="rounded-full px-3 py-1.5 text-[12.5px] font-bold transition" style={chip(on)}>{children}</button>
  );

  return createPortal(
    <div className="fixed inset-0 z-[70]" style={{ background: "rgba(4,4,8,0.72)", backdropFilter: "blur(14px)", WebkitBackdropFilter: "blur(14px)" }} onClick={onClose}>
      <div className="page-wide flex h-full flex-col px-4 sm:px-8" style={{ paddingTop: "max(env(safe-area-inset-top), 18px)" }} onClick={(e) => e.stopPropagation()}>
        {/* search bar */}
        <div className="flex items-center gap-3 pb-3 pt-1">
          <div className="flex flex-1 items-center gap-3 rounded-2xl px-4 py-3 ring-1 ring-white/12" style={{ background: "rgba(255,255,255,0.06)" }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--color-fog-400,#9a9ab0)" strokeWidth="2.2"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.2-3.2" strokeLinecap="round" /></svg>
            <input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search movies, shows, collections…"
              className="w-full bg-transparent text-[16px] font-medium outline-none placeholder:text-fog-600" style={{ color: "var(--color-fog-100)" }}
              autoCapitalize="none" autoCorrect="off" spellCheck={false} />
            {q ? (
              <button onClick={() => { setQ(""); inputRef.current?.focus(); }} aria-label="Clear" className="shrink-0" style={{ color: "var(--color-fog-500)" }}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" /></svg>
              </button>
            ) : null}
          </div>
          <button onClick={() => setFiltersOpen((x) => !x)} className="relative shrink-0 rounded-xl px-3.5 py-2.5 text-[14px] font-bold transition" style={filtersOpen || facetCount ? chip(true) : { background: "rgba(255,255,255,0.08)", color: "#fff" }} aria-label="Filters">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M3 5h18M6 12h12M10 19h4" strokeLinecap="round" /></svg>
            {facetCount ? <span className="absolute -right-1 -top-1 grid h-4 min-w-[16px] place-items-center rounded-full px-1 text-[10px] font-bold text-white" style={{ background: "#ff5d6c" }}>{facetCount}</span> : null}
          </button>
          <button onClick={onClose} className="shrink-0 rounded-xl px-4 py-2.5 text-[14px] font-bold" style={{ background: "rgba(255,255,255,0.08)", color: "#fff" }}>Cancel</button>
        </div>

        {/* filter bar */}
        {filtersOpen ? (
          <div className="mb-4 flex flex-col gap-3 rounded-2xl p-4" style={{ background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.08)" }}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="w-[72px] text-[11.5px] font-bold uppercase tracking-wide" style={{ color: "var(--color-fog-500)" }}>Type</span>
              <Pill on={!f.kind} onClick={() => set({ kind: "" })}>All</Pill>
              <Pill on={f.kind === "movie"} onClick={() => set({ kind: f.kind === "movie" ? "" : "movie" })}>Movies</Pill>
              <Pill on={f.kind === "show"} onClick={() => set({ kind: f.kind === "show" ? "" : "show" })}>Shows</Pill>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="w-[72px] text-[11.5px] font-bold uppercase tracking-wide" style={{ color: "var(--color-fog-500)" }}>Rating</span>
              {[0, 6, 7, 8].map((r) => <Pill key={r} on={f.minRating === r} onClick={() => set({ minRating: r })}>{r ? `${r}+` : "Any"}</Pill>)}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="w-[72px] text-[11.5px] font-bold uppercase tracking-wide" style={{ color: "var(--color-fog-500)" }}>Quality</span>
              {[["", "Any"], ["4k", "4K"], ["1080", "1080p"], ["720", "720p"]].map(([v, l]) => <Pill key={v} on={f.resolution === v} onClick={() => set({ resolution: v })}>{l}</Pill>)}
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="w-[72px] text-[11.5px] font-bold uppercase tracking-wide" style={{ color: "var(--color-fog-500)" }}>Genre</span>
              <select value={f.genre} onChange={(e) => set({ genre: e.target.value })} className="rounded-xl px-3 py-2 text-[13px] outline-none" style={{ background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.1)", color: "#fff" }}>
                <option value="">Any genre</option>
                {(genresQ.data?.genres || []).map((g) => <option key={g} value={g}>{g}</option>)}
              </select>
              <input value={f.person} onChange={(e) => set({ person: e.target.value })} placeholder="Actor or director" className="rounded-xl px-3 py-2 text-[13px] outline-none" style={{ background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.1)", color: "#fff", width: 150 }} />
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="w-[72px] text-[11.5px] font-bold uppercase tracking-wide" style={{ color: "var(--color-fog-500)" }}>Years</span>
              <input value={f.yearFrom} onChange={(e) => set({ yearFrom: e.target.value.replace(/\D/g, "").slice(0, 4) })} inputMode="numeric" placeholder="From" className="w-20 rounded-xl px-3 py-2 text-[13px] outline-none" style={{ background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.1)", color: "#fff" }} />
              <span style={{ color: "var(--color-fog-500)" }}>–</span>
              <input value={f.yearTo} onChange={(e) => set({ yearTo: e.target.value.replace(/\D/g, "").slice(0, 4) })} inputMode="numeric" placeholder="To" className="w-20 rounded-xl px-3 py-2 text-[13px] outline-none" style={{ background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.1)", color: "#fff" }} />
              {facetCount ? <button onClick={() => setF(EMPTY)} className="ml-auto rounded-full px-3 py-1.5 text-[12.5px] font-bold" style={{ color: "var(--color-fog-400,#9a9ab0)" }}>Clear filters</button> : null}
            </div>
          </div>
        ) : null}

        {/* results */}
        <div className="min-h-0 flex-1 overflow-y-auto pb-24">
          {!show ? (
            <div className="grid place-items-center py-24 text-center">
              <div className="text-[15px] font-bold" style={{ color: "var(--color-fog-300)" }}>Search your library</div>
              <div className="mt-1 text-[13px]" style={{ color: "var(--color-fog-500)" }}>Find any movie or show — or filter by genre, year, rating, quality or cast.</div>
            </div>
          ) : items.length ? (
            <>
              <div className="mb-4 text-[12.5px] font-semibold" style={{ color: "var(--color-fog-500)" }}>{data?.total ?? items.length} result{(data?.total ?? items.length) === 1 ? "" : "s"}</div>
              <div className="poster-grid">
                {items.map((it) => <PosterCard key={it.id} item={it} grid />)}
              </div>
            </>
          ) : isFetching ? (
            <div className="grid place-items-center py-24"><div className="h-8 w-8 animate-spin rounded-full border-2 border-white/15 border-t-white/80" /></div>
          ) : (
            <div className="grid place-items-center py-24 text-center">
              <div className="text-[15px] font-bold" style={{ color: "var(--color-fog-300)" }}>No matches</div>
              <div className="mt-1 text-[13px]" style={{ color: "var(--color-fog-500)" }}>Try a different title or loosen the filters.</div>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
