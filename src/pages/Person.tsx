import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams } from "react-router-dom";
import { api } from "../lib/api";
import PosterCard from "../components/PosterCard";
import NotFound from "../components/NotFound";
import Img from "../components/Img";
import { fit } from "../lib/img";

// A person's page: their bio + photo, everything of theirs you own (any library),
// and notable work you don't own yet (requestable). Reached by tapping a cast member.
export default function Person() {
  const { name = "" } = useParams();
  const decoded = decodeURIComponent(name);
  const { data, isLoading, isError } = useQuery({ queryKey: ["person", decoded], queryFn: () => api.person(decoded), retry: 1, staleTime: 300_000 });
  const [bioOpen, setBioOpen] = useState(false);
  const navigate = useNavigate();

  if (isError) return <NotFound label="Couldn’t load this person." />;
  if (isLoading || !data) {
    return <div className="grid h-screen place-items-center"><div className="h-9 w-9 animate-spin rounded-full border-2 border-white/15 border-t-white/80" /></div>;
  }
  if (!data.found) return <NotFound label={`No results for “${decoded}”.`} />;

  const ambient = data.owned.find((i) => i.art)?.art || null;
  const bio = data.bio || "";
  const long = bio.length > 340;
  const bioText = long && !bioOpen ? bio.slice(0, 340).trimEnd() + "…" : bio;
  const first = data.name.split(" ")[0];

  return (
    <div className="relative min-h-screen">
      {ambient ? (
        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[480px] overflow-hidden" style={{ maskImage: "linear-gradient(#000,transparent)", WebkitMaskImage: "linear-gradient(#000,transparent)" }}>
          <div className="h-full w-full bg-cover bg-center opacity-20 blur-2xl" style={{ backgroundImage: `url(${fit(ambient, 64)})` }} />
        </div>
      ) : null}

      <div className="relative mx-auto w-full max-w-[1400px] px-4 pt-[calc(env(safe-area-inset-top)+4.5rem)] sm:px-8 lg:pt-24">
        <button onClick={() => (window.history.length > 1 ? navigate(-1) : navigate("/"))} className="mb-5 inline-flex h-10 items-center gap-1.5 rounded-full pl-2.5 pr-4 text-[13.5px] font-bold ring-1 ring-white/12 transition hover:bg-white/10" style={{ background: "rgba(255,255,255,0.06)" }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="m15 6-6 6 6 6" /></svg>Back
        </button>
        {/* header */}
        <div className="flex flex-col gap-6 sm:flex-row sm:items-end">
          <div className="h-[168px] w-[168px] shrink-0 overflow-hidden rounded-3xl ring-1 ring-white/12 sm:h-[220px] sm:w-[220px]" style={{ background: "rgba(255,255,255,0.05)" }}>
            {data.photo ? (
              <Img src={data.photo} alt="" className="h-full w-full object-cover" />
            ) : (
              <div className="grid h-full w-full place-items-center text-[44px] font-black" style={{ color: "var(--color-fog-600)" }}>{(data.name[0] || "?").toUpperCase()}</div>
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[12px] font-bold uppercase tracking-[0.18em]" style={{ color: "var(--color-fog-500)" }}>{data.department || "Person"}</div>
            <h1 className="mt-1 text-[34px] font-black leading-[1.05] tracking-[-0.02em] sm:text-[44px]" style={{ textWrap: "balance" }}>{data.name}</h1>
            <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13.5px]" style={{ color: "var(--color-fog-400)" }}>
              {data.birthday ? <span>Born {fmtDate(data.birthday)}</span> : null}
              {data.place ? <span>· {data.place}</span> : null}
              <span>· {data.ownedCount ?? data.owned.length} in your library</span>
            </div>
            {bio ? (
              <p className="mt-3 max-w-[72ch] text-[14px] leading-relaxed" style={{ color: "var(--color-fog-300)" }}>
                {bioText}
                {long ? <button onClick={() => setBioOpen((v) => !v)} className="ml-1.5 font-semibold" style={{ color: "var(--color-fog-100)" }}>{bioOpen ? "less" : "more"}</button> : null}
              </p>
            ) : null}
          </div>
        </div>

        {/* in your library */}
        {data.owned.length ? (
          <section className="mt-10">
            <h2 className="mb-4 text-[20px] font-bold tracking-[-0.01em]">In your library <span style={{ color: "var(--color-fog-500)" }}>{data.owned.length}</span></h2>
            <div className="poster-grid">{data.owned.map((it) => <PosterCard key={it.id} item={it} grid />)}</div>
          </section>
        ) : (
          <div className="mt-10 rounded-2xl p-6 text-[14px]" style={{ background: "rgba(255,255,255,0.04)", color: "var(--color-fog-400)" }}>
            Nothing from {data.name} is in your library yet.
          </div>
        )}

        {/* more from — requestable */}
        {data.more?.length ? (
          <section className="mt-12 pb-[calc(env(safe-area-inset-bottom)+7rem)]">
            <h2 className="text-[20px] font-bold tracking-[-0.01em]">More from {first}</h2>
            <div className="mb-4 mt-1 text-[13px]" style={{ color: "var(--color-fog-500)" }}>Not in your library — tap to request.</div>
            <div className="poster-grid">{data.more.map((it) => <PosterCard key={it.id} item={it} grid />)}</div>
          </section>
        ) : <div className="pb-[calc(env(safe-area-inset-bottom)+7rem)]" />}
      </div>
    </div>
  );
}

function fmtDate(d: string) {
  const [y, m, day] = d.split("-").map(Number);
  if (!y) return d;
  const mo = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][(m || 1) - 1];
  return day ? `${mo} ${day}, ${y}` : `${mo} ${y}`;
}
