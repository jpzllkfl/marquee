import { useRef } from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import type { Item } from "../lib/api";
import { cleanTitle } from "../lib/api";
import { sized } from "../lib/img";
import SmartImg from "./SmartImg";
import { warmTitle, warmCollection } from "../lib/prefetch";
import { useItemMenu } from "./ItemMenu";
import { useWant, WantBadge } from "../lib/want";
import { useHoverCard } from "./HoverCard";

/* `status` (Discover): every card says what you can do with it — play it (in your library),
   request it, or wait for it — instead of only flagging titles that aren't out yet. */
export default function PosterCard({ item, grid, big, status }: { item: Item; grid?: boolean; big?: boolean; status?: boolean }) {
  const { open } = useItemMenu();
  const isColl = !!item.isCollection;
  const to = isColl ? `/collection/${item.id}` : `/title/${item.id}`;
  const collLabel = isColl ? `${item.count ?? item.movieCount ?? ""} ${(item.movieCount ?? item.count ?? 0) === 1 ? "film" : "films"}`.trim() : "";
  const target = isColl
    ? { type: "collection" as const, id: item.id, title: item.title, poster: item.poster ?? null, count: item.count }
    : { type: "item" as const, id: item.id, title: item.title, poster: item.poster ?? null, year: item.year ?? null, kind: item.kind, progress: item.progress, missing: item.missing, tmdb: item.tmdb };
  const qc = useQueryClient();
  const want = useWant(item.tmdb, item.kind, !isColl && !!item.missing);
  const warmed = useRef(false);
  // The instant a card is hovered or touched, pull its detail data + the Title chunk
  // (or Collection) so tapping through paints immediately instead of showing a spinner.
  const prefetch = () => {
    if (warmed.current) return;
    warmed.current = true;
    if (isColl) {
      warmCollection();
      qc.prefetchQuery({ queryKey: ["collection", item.id], queryFn: () => api.collection(item.id), staleTime: 60_000 });
    } else {
      warmTitle();
      qc.prefetchQuery({ queryKey: ["item", item.id], queryFn: () => api.item(item.id), staleTime: 60_000 });
    }
  };
  // Rest the mouse on it: the wide card with the description, then the trailer (HoverCard.tsx).
  const hover = useHoverCard(item, !isColl);
  const lp = useRef({ timer: 0, fired: false, x: 0, y: 0 });
  const startLP = (e: React.TouchEvent) => {
    prefetch();
    const t = e.touches[0];
    lp.current.fired = false; lp.current.x = t.clientX; lp.current.y = t.clientY;
    lp.current.timer = window.setTimeout(() => {
      lp.current.fired = true;
      if (navigator.vibrate) try { navigator.vibrate(8); } catch { /* ignore */ }
      open(target, lp.current.x, lp.current.y);
    }, 480);
  };
  const cancelLP = () => { if (lp.current.timer) { clearTimeout(lp.current.timer); lp.current.timer = 0; } };
  const moveLP = (e: React.TouchEvent) => { const t = e.touches[0]; if (Math.abs(t.clientX - lp.current.x) > 10 || Math.abs(t.clientY - lp.current.y) > 10) cancelLP(); };
  return (
    <Link
      to={to}
      onClick={(e) => { if (lp.current.fired) { e.preventDefault(); lp.current.fired = false; } }}
      onContextMenu={(e) => { e.preventDefault(); open(target, e.clientX, e.clientY); }}
      onMouseEnter={prefetch}
      {...hover}
      onTouchStart={startLP}
      onTouchEnd={cancelLP}
      onTouchMove={moveLP}
      onTouchCancel={cancelLP}
      className={"poster-lift " + (grid ? "group relative block w-full text-left" : big ? "group relative block w-[180px] shrink-0 text-left sm:w-[214px]" : "group relative block w-[134px] shrink-0 text-left sm:w-[156px]")}
    >
      <div data-poster
        className="card-elev relative aspect-[2/3] overflow-hidden rounded-2xl ring-1 ring-inset ring-white/[0.07]"
        style={{ background: "var(--color-ink-800)" }}
      >
        {item.poster ? (
          <SmartImg
            src={sized(item.poster, grid ? 460 : 400)}
            alt={item.title}
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.06]"
          />
        ) : (
          <div className="grid h-full w-full place-items-center px-3 text-center text-[13px] font-semibold" style={{ color: "var(--color-fog-500)" }}>
            {item.title}
          </div>
        )}

        {/* collection badge — always visible so a stacked set reads as a collection */}
        {isColl ? (
          <div className="absolute left-2 top-2 flex items-center gap-1 rounded-full bg-black/65 px-2 py-0.5 text-[10.5px] font-bold text-white backdrop-blur">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M4 7h16M6 7v13a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7M9 4h6" strokeLinecap="round" strokeLinejoin="round" /></svg>
            {item.count ?? item.movieCount ?? ""}
          </div>
        ) : null}

        {/* already asked for (any way: Marquee, Jellyseerr, Studio, the arr apps) */}
        {want ? <WantBadge state={want} className="absolute left-2 top-2" /> : null}

        {/* availability badge — for trending/missing titles not out yet, so you know
            before tapping whether requesting will actually download */}
        {!want && !isColl && item.missing && item.release && (item.release.status === "theaters" || item.release.status === "upcoming") ? (
          <div
            className="absolute left-2 top-2 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide backdrop-blur"
            style={item.release.status === "theaters"
              ? { background: "rgba(245,166,35,0.9)", color: "#1a1205" }
              : { background: "rgba(123,140,255,0.9)", color: "#0b0e2a" }}
          >
            {item.release.status === "theaters" ? "In Theaters" : status && item.release.label ? `Coming ${item.release.label}` : "Soon"}
          </div>
        ) : null}
        {status && !isColl && !item.missing ? (
          <div className="absolute left-2 top-2 flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide backdrop-blur" style={{ background: "rgba(56,211,159,0.92)", color: "#04130d" }}>
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4"><path d="m5 12.5 4.5 4.5L19 7.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
            In library
          </div>
        ) : null}
        {!want && status && !isColl && item.missing && !(item.release && (item.release.status === "theaters" || item.release.status === "upcoming")) ? (
          <div className="absolute left-2 top-2 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white backdrop-blur" style={{ background: "rgba(10,10,14,0.72)", boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.28)" }}>
            Request
          </div>
        ) : null}

        {/* new-season flag — owned shows with a season on the way, visible at a glance */}
        {!status && !isColl && !item.missing && item.returningComing ? (
          <div className="absolute left-2 top-2 rounded-full px-2 py-0.5 text-[9.5px] font-bold uppercase tracking-wide text-white backdrop-blur" style={{ background: "rgba(139,108,255,0.92)" }}>
            New Season
          </div>
        ) : null}

        {/* rating chip — appears on hover */}
        {!isColl && item.rating ? (
          <div className="absolute right-2 top-2 flex items-center gap-1 rounded-full bg-black/65 px-2 py-0.5 text-[11px] font-bold text-white opacity-0 backdrop-blur transition-opacity duration-300 group-hover:opacity-100">
            <svg width="10" height="10" viewBox="0 0 24 24" fill="var(--color-gold)"><path d="m12 2 3.09 6.26L22 9.27l-5 4.87L18.18 21 12 17.27 5.82 21 7 14.14l-5-4.87 6.91-1.01z" /></svg>
            {item.rating.toFixed(1)}
          </div>
        ) : null}

        {/* hover scrim + play */}
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent opacity-0 transition-opacity duration-300 group-hover:opacity-100" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 translate-y-2 p-3 opacity-0 transition-all duration-300 group-hover:translate-y-0 group-hover:opacity-100">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/95 px-3 py-1 text-[12px] font-bold text-black">
            {isColl
              ? <><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="M4 7h16M6 7v13a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7M9 4h6" strokeLinecap="round" strokeLinejoin="round" /></svg>View</>
              : <><svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>{item.progress ? "Resume" : "Play"}</>}
          </span>
        </div>

        {/* continue-watching progress bar */}
        {item.progress ? (
          <div className="absolute inset-x-0 bottom-0">
            <div className="h-1 w-full bg-white/20">
              <div className="h-full" style={{ width: `${item.progress}%`, background: "var(--color-brand)" }} />
            </div>
          </div>
        ) : null}
      </div>

      <div className="mt-2.5 px-0.5">
        <div className="text-pretty break-words text-[12.5px] font-semibold leading-snug sm:text-[13px] tracking-[-0.01em]" style={{ color: "var(--color-fog-100)" }}>
          {cleanTitle(item.title)}
        </div>
        <div className="truncate text-[11.5px] font-medium" style={{ color: item.returningComing ? "var(--color-brand)" : "var(--color-fog-700)" }}>
          {isColl ? collLabel : (item.returningComing && (item.returningShort || item.returning) ? (item.returningShort || item.returning) : (item.sub || item.year || ""))}
        </div>
      </div>
    </Link>
  );
}
