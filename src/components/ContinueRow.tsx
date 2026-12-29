import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { Row as RowT, Item } from "../lib/api";
import { api, fmtTime, cleanTitle } from "../lib/api";
import { cardSized } from "../lib/img";
import { SectionHead, LogoTitle } from "./HomeSections";
import Rail from "./Rail";
import { useLongPress } from "./ItemMenu";
import Img from "./Img";
import { useHoverCard } from "./HoverCard";
import TrailerVideo from "./TrailerVideo";
import { useAutoTrailers, useTrailer } from "../lib/trailer";
import { useLinger } from "../lib/linger";

/* Continue Watching — cinematic 16:9 cards (backdrop + show logo + progress),
   the premium treatment for "pick up where you left off" instead of portraits.
   The same wide card is used by New in Your Library and New Episodes. Only Continue Watching
   starts playing on a tap; every other row opens the title's page (the show's page for an
   episode), where Play is one more tap.

   Stay on one of those cards for about five seconds and its trailer plays right in the card,
   silently, once. (Phone and iPad; with a mouse, resting on the card opens the hover card, which
   plays it.) Continue Watching stays still: those are titles you are already in the middle of. */

function ContinueCard({ it, play }: { it: Item; play: boolean }) {
  const art = it.art || `/img?rk=${it.showRk || it.id}&t=art`;
  const left = it.progress && it.duration ? Math.max(0, Math.round((it.duration * (100 - it.progress)) / 100 / 60000)) : 0;
  // long-press / right-click → menu (Remove from Continue Watching, mark watched, …)
  const lp = useLongPress({ type: "item", id: it.id, title: it.show || it.title, poster: it.art ?? null, year: it.year ?? null, kind: it.kind, progress: it.progress, missing: it.missing, tmdb: it.tmdb });
  const hc = useHoverCard(it, true, { play });
  // the trailer, in the card
  const box = useRef<HTMLDivElement>(null);
  const auto = useAutoTrailers();
  const rest = useLinger(box, auto && !play);
  const [on, setOn] = useState(false);
  const [over, setOver] = useState(false);
  const about = String(it.showRk || it.id);
  const more = useQuery({ queryKey: ["item", about], queryFn: () => api.item(about), staleTime: 60_000, enabled: rest > 0 && !it.tmdb }).data;
  const trailer = useTrailer({ tmdb: it.tmdb || more?.tmdb, kind: it.showRk ? "show" : it.kind }, rest > 0 && !over);
  useEffect(() => { if (!rest) setOn(false); }, [rest]);
  const showing = rest === 2 && on && !over;
  return (
    <Link to={play ? `/watch/${it.id}` : `/title/${it.showRk || it.id}`} {...lp.handlers} {...hc} onClick={(e) => { if (lp.fired()) { e.preventDefault(); lp.clearFired(); } }} className="group relative block w-[272px] shrink-0 sm:w-[352px]">
      <div ref={box} data-poster className="card-elev relative aspect-video overflow-hidden rounded-2xl ring-1 ring-inset ring-white/[0.08]" style={{ background: "var(--color-ink-800)" }}>
        <Img src={cardSized(art)} alt="" loading="lazy" decoding="async" onError={(e) => ((e.currentTarget as HTMLImageElement).style.opacity = "0")} className="h-full w-full object-cover transition-transform duration-[600ms] group-hover:scale-[1.05]" />
        {trailer && rest > 0 && !over ? (
          <TrailerVideo trailer={trailer} play={rest === 2} sound={false} onReady={() => setOn(true)} onEnd={() => setOver(true)}
            className="transition-opacity duration-[900ms]" style={{ opacity: showing ? 1 : 0 }} />
        ) : null}
        <div className="pointer-events-none absolute inset-0 transition-opacity duration-700" style={{ opacity: showing ? 0.7 : 1, background: "linear-gradient(to top, rgba(6,6,10,0.94) 4%, rgba(6,6,10,0.15) 52%, transparent 80%)" }} />

        {/* play affordance on hover (only where a tap plays) */}
        {play ? (
          <div className="pointer-events-none absolute inset-0 grid place-items-center opacity-0 transition-opacity duration-300 group-hover:opacity-100">
            <span className="grid h-12 w-12 place-items-center rounded-full bg-white/95 shadow-lg backdrop-blur">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="#000"><path d="M8 5v14l11-7z" /></svg>
            </span>
          </div>
        ) : null}

        <div className="absolute inset-x-0 bottom-0 p-3.5">
          <LogoTitle rk={it.showRk || it.id} plain={String(it.id).startsWith("fs-v-") && !it.logo} title={String(it.id).startsWith("fs-v-") ? it.title : cleanTitle(it.show || it.title)} imgClass="mb-2 max-h-[54px] w-auto max-w-[80%] object-contain object-left sm:max-h-[62px]" textClass="mb-1.5 truncate text-[16.5px] font-bold tracking-[-0.01em]" style={{ filter: "drop-shadow(0 3px 12px rgba(0,0,0,0.85))" }} />
          <div className="flex items-center gap-2 text-[11px] font-semibold" style={{ color: "var(--color-fog-400,#9a9ab0)" }}>
            <span>{it.sub || (it.year ? String(it.year) : "")}</span>
            {left ? <><span className="opacity-40">·</span><span>{left < 60 ? `${left}m left` : `${fmtTime(left * 60)} left`}</span></> : null}
          </div>
          {it.progress ? (
            <div className="mt-2.5 h-1 w-full overflow-hidden rounded-full" style={{ background: "rgba(255,255,255,0.2)" }}>
              <div className="h-full rounded-full" style={{ width: `${it.progress}%`, background: "var(--color-brand)" }} />
            </div>
          ) : null}
        </div>
      </div>
    </Link>
  );
}

export default function ContinueRow({ row }: { row: RowT }) {
  if (!row.items.length) return null;
  return (
    <section className="group/row mb-10">
      <SectionHead title={row.title} />
      <Rail label={row.title}>
        {row.items.map((it) => <ContinueCard key={it.id} it={it} play={row.id === "continue"} />)}
      </Rail>
    </section>
  );
}
