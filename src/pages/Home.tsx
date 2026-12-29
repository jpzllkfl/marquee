import { Fragment, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import Hero from "../components/Hero";
import RowRenderer from "../components/RowRenderer";
import ContinueRow from "../components/ContinueRow";
import Reveal from "../components/Reveal";
import EditRows from "../components/EditRows";
import { UniverseSpotlight } from "../components/HomeSections";
import WrappedBanner from "../components/WrappedBanner";
import { useStaged } from "../lib/staged";

/* Home, in the order people use it:
     hero → the Tonight banner → Continue Watching → Top 10 → New in your library →
     picked for you → your list → a universe spotlight → themed rows → Customize Home.
   The row order itself comes from the server (_build_home_body); this page only adds the
   chip row, the spotlight and the customize control. */

// Skeleton blocks are the SAME size as what replaces them (hero, chips, landscape row, poster
// rows), so nothing on the page moves when the real content arrives.
function HomeSkeleton() {
  return (
    <div className="pb-[calc(env(safe-area-inset-bottom)+7rem)]" style={{ background: "#000" }}>
      <div className="skeleton h-[70vh] min-h-[460px] w-full sm:h-[82vh] sm:min-h-[560px]" />
      <div className="home-wide mt-3 sm:mt-6">
        <div className="mt-8 px-4 sm:px-8">
          <div className="skeleton mb-3 h-7 w-52 rounded-lg" />
          <div className="flex gap-3.5 overflow-hidden">
            {Array.from({ length: 4 }).map((_, j) => <div key={j} className="skeleton aspect-video w-[272px] shrink-0 rounded-2xl sm:w-[352px]" />)}
          </div>
        </div>
        {[0, 1].map((i) => (
          <div key={i} className="mt-11 px-4 sm:px-8">
            <div className="skeleton mb-3 h-7 w-44 rounded-lg" />
            <div className="flex gap-3 overflow-hidden">
              {Array.from({ length: 8 }).map((_, j) => <div key={j} className="skeleton aspect-[2/3] w-[134px] shrink-0 rounded-2xl sm:w-[156px]" />)}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* A library with nothing in it yet (a new server, a scan still running, or folders that could
   not be read): say so and point at the place to fix it, instead of an empty page. */
function EmptyLibrary() {
  const me = useQuery({ queryKey: ["me"], queryFn: () => api.me(), staleTime: 60_000 });
  const owner = !!me.data?.studio;
  const scan = useQuery({ queryKey: ["import-status"], queryFn: () => api.importStatus(), enabled: owner, refetchInterval: 4000 });
  const busy = !!scan.data?.running;
  return (
    <div className="grid min-h-screen place-items-center px-6 pb-24 pt-28 text-center" style={{ background: "radial-gradient(900px 480px at 50% 0%, rgba(139,108,255,0.16), transparent 60%), linear-gradient(180deg, #0c0b16 0%, #09090f 60%, #08080d 100%)" }}>
      <div className="max-w-[440px]">
        <h1 className="font-display text-[24px] font-bold tracking-tight">{busy ? "Reading your folders" : "Nothing here yet"}</h1>
        <p className="mt-2.5 text-[14px] leading-relaxed" style={{ color: "var(--color-fog-500)" }}>
          {busy ? "Marquee is going through your folders now. Films and shows appear here as they are found."
            : owner ? "Marquee has not found any films or shows. Check which folders each library reads, then scan them."
              : "No films or shows have been added to this server yet."}
        </p>
        {owner ? (
          <Link to="/settings?tab=libraries" className="mt-6 inline-flex h-11 items-center rounded-xl px-6 text-[14px] font-bold text-white" style={{ background: "var(--ai,linear-gradient(135deg,#8b6cff,#d16bff))", boxShadow: "0 12px 32px rgba(139,108,255,0.4)" }}>Open Libraries</Link>
        ) : null}
      </div>
    </div>
  );
}

export default function Home() {
  const [editing, setEditing] = useState(false);
  // An empty Home asks again every few seconds, so the first titles show as soon as a scan finds them.
  const { data, isLoading, isError, error } = useQuery({ queryKey: ["home"], queryFn: api.home,
    refetchInterval: (query) => { const d = query.state.data; return d && (d.emptyLibrary || (!d.rows?.length && !d.hero?.length)) ? 8000 : false; } });
  const all = useStaged("home", !!data);   // first showing: the top of the page first

  if (isLoading) return <HomeSkeleton />;

  if (isError)
    return (
      <div className="grid h-screen place-items-center px-6 text-center" style={{ background: "#000" }}>
        <div>
          <p className="text-lg font-bold">Couldn’t reach the library</p>
          <p className="mt-2 text-[14px]" style={{ color: "var(--color-fog-500)" }}>{(error as Error)?.message}. Is the backend running on :3200?</p>
        </div>
      </div>
    );

  const rows = data!.rows ?? [];
  if (data!.emptyLibrary || (!rows.length && !(data!.hero ?? []).length)) return <EmptyLibrary />;
  const cont = rows.find((r) => r.kind === "continue");
  const others = rows.filter((r) => r.kind !== "continue");
  // the spotlight sits after the "top of Home" block (Top 10 · New · For you · Watchlist)
  const spotAt = Math.min(3, others.length - 1);

  return (
    <div className="pb-[calc(env(safe-area-inset-bottom)+7rem)]" style={{ background: "#000" }}>
      <Hero items={data!.hero} />
      <div className="home-wide relative z-10 mt-3 sm:-mt-2">
        <WrappedBanner className="px-4 sm:px-8" />
        <div className="mt-7 sm:mt-7">
          {cont ? <ContinueRow row={cont} /> : null}
          {(all ? others : others.slice(0, 2)).map((r, idx) => (
            <Fragment key={r.id}>
              <Reveal><RowRenderer row={r} /></Reveal>
              {idx === spotAt ? <Reveal><UniverseSpotlight /></Reveal> : null}
            </Fragment>
          ))}
          {others.length === 0 ? <UniverseSpotlight /> : null}
        </div>
        <div className="mt-2 flex justify-center px-4 pb-2">
          <button onClick={() => setEditing(true)} className="inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-[13.5px] font-bold transition hover:text-white active:scale-[0.98]" style={{ color: "var(--color-fog-300)", boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.16)" }}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M4 7h10M18 7h2M4 17h2M10 17h10" strokeLinecap="round" /><circle cx="16" cy="7" r="2" /><circle cx="8" cy="17" r="2" /></svg>
            Customize Home
          </button>
        </div>
      </div>
      {editing ? <EditRows scope="home" rows={others} onClose={() => setEditing(false)} /> : null}
    </div>
  );
}
