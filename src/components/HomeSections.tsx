import { useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import type { Item, Row } from "../lib/api";
import { sized } from "../lib/img";
import { useProfile } from "../lib/profile";
import { warmTitle } from "../lib/prefetch";
import { LIBS } from "./LibrariesMenu";
import { useDarkLogo, logoFilter } from "../lib/logoTone";
import Img from "./Img";
import Rail from "./Rail";
import { useHoverCard } from "./HoverCard";
import { useWant, WantBadge } from "../lib/want";

/* Home / library building blocks. ONE row heading for the whole app: a title, and — only when
   the row actually leads somewhere — a "See all" link. (The old heading drew a chevron on every
   row whether or not it went anywhere.) */

export function SectionHead({ title, sub, to, accent }: { title: string; sub?: string; to?: string; accent?: string; chev?: boolean }) {
  const h = <h2 className="font-display text-[18px] font-bold tracking-[-0.02em] sm:text-[21px]" style={{ color: accent || "var(--color-fog-100)" }}>{title}</h2>;
  return (
    <div className="mb-2.5 px-4 sm:px-8">
      <div className="flex items-baseline justify-between gap-4">
        {to ? <Link to={to} className="group/head inline-flex min-w-0 items-center gap-1.5">{h}
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.42)" strokeWidth="2.6" className="mt-[3px] shrink-0 transition-transform duration-300 ease-out group-hover/head:translate-x-1"><path d="m9 6 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </Link> : h}
        {to ? <Link to={to} className="shrink-0 text-[12.5px] font-bold transition hover:text-white" style={{ color: "var(--color-fog-500)" }}>See all</Link> : null}
      </div>
      {sub ? <p className="mt-1 text-[12.5px] font-medium" style={{ color: "var(--color-fog-500)" }}>{sub}</p> : null}
    </div>
  );
}

/** Where a row's "See all" goes — undefined when the row has no fuller view. */
export function rowLink(row: Row): string | undefined {
  const id = row.id || "";
  if (id === "watchlist" || id === "favorites") return "/mylist";
  if (id === "new-week" || id === "recent") return "/discover";
  if (id === "new") return "/movies?view=all&sort=year";
  if (id === "top-movies") return "/movies?view=all&sort=rating";
  if (id === "top-shows") return "/shows?view=all&sort=rating";
  if (id === "kids") return "/kids";
  if (id.startsWith("mg-")) return `/movies?view=all&genre=${encodeURIComponent(id.slice(3))}`;
  if (id.startsWith("sg-")) return `/shows?view=all&genre=${encodeURIComponent(id.slice(3))}`;
  if (row.listId) return "/mylist";
  return undefined;
}

/* Resolve a title's logo art through /img (fanart/TMDB), falling back to big text
   so a card never looks like a bare, untitled photo. */
export function LogoTitle({ rk, title, imgClass, textClass, style, plain }: { rk: string; title: string; imgClass: string; textClass: string; style?: React.CSSProperties; plain?: boolean }) {
  const [ok, setOk] = useState(true);
  if (ok && !plain) return <Img src={`/img?rk=${rk}&t=logo&w=640`} alt={title} loading="lazy" decoding="async" onError={() => setOk(false)} className={imgClass} style={style} />;
  return <div className={textClass}>{title}</div>;
}

/* Your libraries, one tap from the top of Home — a chip row right under the hero.
   (They used to be a row of big tiles halfway down the page.) */
export function LibraryChips({ active, lead }: { active?: string; lead?: ReactNode }) {
  const { profile } = useProfile();
  const libs = profile?.kid ? LIBS.filter((l) => l.kid) : LIBS;
  return (
    <nav aria-label="Libraries" className="rail flex items-center gap-2 overflow-x-auto px-4 sm:px-8">
      {lead}
      {libs.map((l) => {
        const on = active === l.to;
        return (
          <Link key={l.to} to={l.to} aria-current={on ? "page" : undefined}
            className="shrink-0 rounded-full px-4 py-2 text-[13.5px] font-bold transition active:scale-[0.97]"
            style={on ? { background: "#fff", color: "#000" } : { background: "rgba(255,255,255,0.07)", color: "var(--color-fog-100)", boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.08)" }}>
            {l.label}
          </Link>
        );
      })}
    </nav>
  );
}

/* One universe, featured. Rotates daily through the wall so every franchise gets its turn.
   Replaces the second full-screen "Trending" billboard that used to sit under Continue Watching. */
export function UniverseSpotlight() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["universes"], queryFn: () => api.universes(), staleTime: 300_000 });
  const pool = (data?.items ?? []).filter((u) => u.art);
  const day = Math.floor(Date.now() / 86_400_000);
  const u = pool.length ? pool[day % pool.length] : null;
  const darkLogo = useDarkLogo(u?.logo);
  if (!u) return null;
  const years = u.yearFrom ? (u.yearTo && u.yearTo !== u.yearFrom ? `${u.yearFrom}–${u.yearTo}` : `${u.yearFrom}`) : "";
  const warm = () => { qc.prefetchQuery({ queryKey: ["universe", u.id, "release"], queryFn: () => api.universe(u.id, "release") }); };
  return (
    <section className="mb-11 px-4 sm:px-8">
      <Link to={`/universe/${u.id}`} onPointerEnter={warm} onTouchStart={warm} onFocus={warm}
        className="card-elev group relative block overflow-hidden rounded-2xl ring-1 ring-inset ring-white/[0.08]"
        style={{ height: "clamp(172px, 22vw, 300px)", background: "var(--color-ink-800)" }}>
        <Img src={u.art!} alt="" loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover transition-transform duration-[900ms] group-hover:scale-[1.04]" />
        <div className="absolute inset-0" style={{ background: "linear-gradient(to right, rgba(4,4,8,0.9) 0%, rgba(4,4,8,0.5) 42%, transparent 78%)" }} />
        <div className="absolute inset-0" style={{ background: `linear-gradient(to top, ${u.accent}26, transparent 55%)` }} />
        <div className="absolute inset-0 flex flex-col justify-end gap-2 p-5 sm:p-8">
          <div className="text-[10.5px] font-bold uppercase tracking-[0.2em]" style={{ color: "var(--color-brand-soft)" }}>Universe spotlight</div>
          {u.logo
            ? <Img src={u.logo} alt={u.name} loading="lazy" decoding="async" className="h-auto max-h-[58px] w-auto max-w-[min(58%,300px)] object-contain object-left sm:max-h-[92px]" style={{ filter: logoFilter(darkLogo, u.logoInvert) }} />
            : <div className="font-display text-[26px] font-extrabold leading-tight sm:text-[38px]">{u.name}</div>}
          <div className="flex flex-wrap items-center gap-x-2 text-[12.5px] font-semibold sm:text-[14px]" style={{ color: "rgba(255,255,255,0.82)" }}>
            <span>{u.count} titles</span>{years ? <><span className="opacity-40">·</span><span>{years}</span></> : null}
            <span className="opacity-40">·</span><span>Every film and series in story order</span>
          </div>
        </div>
      </Link>
    </section>
  );
}

/* Ranked row — big numerals standing behind each poster. */
function RankWant({ it }: { it: Item }) {
  const w = useWant(it.tmdb, it.kind);
  return w ? <WantBadge state={w} className="absolute left-1.5 top-1.5" /> : null;
}

function RankCard({ it, n }: { it: Item; n: number }) {
  const qc = useQueryClient();
  const warm = () => { warmTitle(); qc.prefetchQuery({ queryKey: ["item", it.id], queryFn: () => api.item(it.id), staleTime: 60_000 }); };
  const hover = useHoverCard(it);
  return (
    <Link to={`/title/${it.id}`} {...hover} onMouseEnter={warm} onTouchStart={warm} className="poster-lift group flex shrink-0 items-end">
      <span aria-hidden className={`rank-num mr-[-20px] select-none font-display font-black ${n > 9 ? "tracking-[-0.12em]" : ""}`}>{n}</span>
      <div className="w-[116px] sm:w-[146px]">
        <div data-poster className="card-elev relative aspect-[2/3] overflow-hidden rounded-2xl ring-1 ring-inset ring-white/[0.07]" style={{ background: "var(--color-ink-800)" }}>
          {it.poster ? <Img src={sized(it.poster, 400)} alt={it.title} loading="lazy" decoding="async" className="h-full w-full object-cover" /> : null}
          {it.missing ? <RankWant it={it} /> : null}
        </div>
      </div>
    </Link>
  );
}

export function RankRow({ items }: { items: Item[] }) {
  return <Rail gap="gap-4 sm:gap-6">{items.slice(0, 10).map((it, i) => <RankCard key={it.id} it={it} n={i + 1} />)}</Rail>;
}
