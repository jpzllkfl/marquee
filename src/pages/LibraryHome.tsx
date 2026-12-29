import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import Hero from "../components/Hero";
import RowRenderer from "../components/RowRenderer";
import EditRows from "../components/EditRows";
import { LibraryTitle } from "./Library";
import { useStaged } from "../lib/staged";
import { useLibraries } from "../lib/libraries";

// A home-style landing for a single library: a hero billboard + an interleaved mix of rows
// (Apple-TV rhythm). The plain A–Z grid is one tap away via "See all".
export default function LibraryHome({ kind, title }: { kind: string; title: string }) {
  const [, setParams] = useSearchParams();
  const [editing, setEditing] = useState(false);
  // a library of the owner's own videos has no collections and no scores to sort by
  const videos = !!useLibraries().find((l) => l.kind === kind)?.videos;
  // open the full grid, optionally pre-sorted / pre-filtered
  const browse = (q: Record<string, string> = {}) => setParams((p) => { const n = new URLSearchParams(p); n.set("view", "all"); ["sort", "genre", "tab", "unwatched"].forEach((k) => n.delete(k)); Object.entries(q).forEach(([k, v]) => n.set(k, v)); return n; });
  const { data: genreData } = useQuery({ queryKey: ["genres", kind], queryFn: () => api.genres(kind), staleTime: 600_000 });
  const genres = (genreData?.genres ?? []).slice(0, 10);
  const { data, isLoading } = useQuery({ queryKey: ["libhome", kind], queryFn: () => api.libraryHome(kind), staleTime: 60_000 });
  const hero = data?.hero ?? [];
  // A library's newest titles get the same wide cards as Home's "New in Your Library": the cards a
  // trailer fits in (stay on one for about five seconds).
  const rows = (data?.rows ?? []).map((r) => (r.id === "recent" ? { ...r, style: "cine" } : r));
  const all = useStaged("libhome:" + kind, !!data);   // first showing: the top of the page first

  if (isLoading) {
    return (
      <div className="pb-[calc(env(safe-area-inset-bottom)+7rem)]" style={{ background: "#000" }}>
        <div className="skeleton h-[70vh] min-h-[460px] w-full sm:h-[82vh] sm:min-h-[560px]" />
        <div className="home-wide mt-8 space-y-10 px-4 sm:px-8">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i}><div className="skeleton mb-4 h-6 w-48 rounded-lg" /><div className="flex gap-3 overflow-hidden">{Array.from({ length: 6 }).map((_, j) => <div key={j} className="skeleton aspect-[2/3] w-[134px] shrink-0 rounded-2xl sm:w-[156px]" />)}</div></div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="pb-[calc(env(safe-area-inset-bottom)+7rem)]" style={{ background: "#000" }}>
      {hero.length ? <Hero items={hero} /> : <div className="h-16" />}
      <div className="home-wide relative z-10 mt-5 sm:mt-1">
        {/* the library's name is the picker: tap it to switch library (the row of every
            library that used to sit here said the same thing as the Libraries menu up top) */}
        <div className="px-4 sm:px-8"><LibraryTitle kind={kind} title={title} /></div>
        {/* browse bar: the whole library, sorted or filtered, one tap away (the full grid used
            to be reachable only through a small "See all") */}
        <div className="rail rail-bleed mb-9 flex gap-2 overflow-x-auto" style={{ marginTop: 2 }} role="group" aria-label={`Browse ${title}`}>
          {([["All titles", {}], ["Unwatched", { unwatched: "1", sort: "added" }], ["Collections", { tab: "collections" }], ["Recently added", { sort: "added" }], ["Top rated", { sort: "rating" }], ["By year", { sort: "year" }]] as [string, Record<string, string>][]).filter(([label]) => !videos || (label !== "Collections" && label !== "Top rated")).map(([label, q]) => (
            <button key={label} onClick={() => browse(q)} className="shrink-0 rounded-full px-4 py-2 text-[13.5px] font-bold transition active:scale-[0.97]"
              style={label === "All titles" ? { background: "#fff", color: "var(--color-ink-900)" } : { background: "rgba(255,255,255,0.07)", color: "var(--color-fog-100)", boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.08)" }}>{label === "All titles" ? `All ${title}` : label}</button>
          ))}
          {genres.length ? <span aria-hidden className="mx-1 my-1.5 w-px shrink-0" style={{ background: "rgba(255,255,255,0.14)" }} /> : null}
          {genres.map((g) => (
            <button key={g} onClick={() => browse(videos ? { genre: g, sort: "added" } : { genre: g, sort: "rating" })} className="shrink-0 rounded-full px-4 py-2 text-[13px] font-semibold transition active:scale-[0.97]" style={{ color: "var(--color-fog-300)", boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.1)" }}>{g}</button>
          ))}
        </div>
        {(all ? rows : rows.slice(0, 2)).map((r) => <RowRenderer key={r.id} row={r} />)}
        {rows.length === 0 ? <div className="px-8 py-16 text-center text-[14px]" style={{ color: "var(--color-fog-500)" }}>Nothing here yet.</div> : null}
        <div className="mt-2 flex justify-center px-4 pb-2">
          <button onClick={() => setEditing(true)} className="inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-[13.5px] font-bold transition hover:text-white active:scale-[0.98]" style={{ color: "var(--color-fog-300)", boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.16)" }}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M4 7h10M18 7h2M4 17h2M10 17h10" strokeLinecap="round" /><circle cx="16" cy="7" r="2" /><circle cx="8" cy="17" r="2" /></svg>
            Customize {title}
          </button>
        </div>
      </div>
      {editing ? <EditRows scope={kind} rows={rows} onClose={() => setEditing(false)} /> : null}
    </div>
  );
}
