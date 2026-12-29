import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { api, runtime } from "../lib/api";
import type { Item, Crossover, CrossoverPart } from "../lib/api";
import { useDominantColor } from "./Tv";
import Img from "../components/Img";
import { useThemeMusic } from "../lib/themeMusic";

/* MEGAPLEX · TV — inside a universe. Cinematic saga hero + the member wall,
   in the same 10-foot language. ↑ ↓ ← → · Enter opens a title · Back returns.

   Universes with crossover EVENTS (Arrowverse, DC, Stargate…) get one row per event ABOVE the
   wall, its parts left→right in watch order, so the order is readable from the couch. Enter on a
   part plays that episode. */

const GRAIN =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='140' height='140'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='0.5'/%3E%3C/svg%3E\")";

const COLS = 9;
const PW = 178, PH = 267;          // wall poster
const XW = 178, XH = 267;          // crossover part: the SHOW's poster, same size as the wall (matches phone + desktop)
const LABEL_H = 52;
const GAP = 30;

type Row =
  | { kind: "xover"; label: string; ev: Crossover; parts: CrossoverPart[] }
  | { kind: "wall"; label: string; sub?: string; items: Item[] };

const rowHeight = (r: Row) =>
  (r.label ? LABEL_H : 0) + (r.kind === "xover" ? XH + 78 : PH + 36) + GAP;

export default function TvUniverse() {
  const nav = useNavigate();
  const { id } = useParams();
  useThemeMusic("universe", id);                                // the universe's tune, as on every other screen
  const { data } = useQuery({ queryKey: ["tvuniverse", id], queryFn: () => api.universe(id!), enabled: !!id });
  // Sagas carry their members in `episodes` (chronological); plain sets use `items`.
  const items: Item[] = (data?.episodes?.length ? data.episodes : data?.items) ?? [];
  const events: Crossover[] = data?.crossovers ?? [];
  const titleCount = (data?.movieCount || 0) + (data?.showCount || 0) || data?.count || items.length;
  const bg = data?.artMobile || data?.art || data?.arts?.[0] || items[0]?.art || "";
  const [cr, cg, cb] = useDominantColor(bg);
  const accent = `rgb(${cr},${cg},${cb})`;
  const accentSoft = `rgba(${cr},${cg},${cb},0.55)`;
  const accentText = `rgb(${Math.round((cr + 255) / 2)},${Math.round((cg + 255) / 2)},${Math.round((cb + 255) / 2)})`;

  /* The wall is built from the order the SERVER decided: chapters become labelled row groups and
     each crossover event sits inline where it belongs, instead of every event being hoisted to
     the top and the rest dumped into anonymous rows of nine. Same payload the phone and the
     Apple TV read, so all three show one order. */
  const rows = useMemo<Row[]>(() => {
    const byId = new Map(events.map((e) => [e.id, e]));
    const eras = data?.eras ?? [];
    const out: Row[] = [];
    let buf: Item[] = [];
    let era = -1, label = "", sub = "";
    const flush = () => {
      while (buf.length) {
        out.push({ kind: "wall", label, sub, items: buf.slice(0, COLS) });
        buf = buf.slice(COLS);
        label = ""; sub = "";            // only a chapter's FIRST row carries its name
      }
    };
    items.forEach((it) => {
      if (eras.length && it.era != null && it.era !== era) {
        flush();
        era = it.era;
        label = eras[era]?.name ?? "";
        sub = eras[era]?.sub ?? "";
      }
      if (it.isEvent) {
        flush();
        const ev = it.event ? byId.get(it.event) : undefined;
        if (ev) out.push({ kind: "xover", label: ev.name, ev, parts: ev.parts });
        return;
      }
      buf.push(it);
    });
    flush();
    return out;
  }, [events, items, data?.eras]);

  const offsets = useMemo(() => {
    const o: number[] = [];
    let y = 0;
    for (const r of rows) { o.push(y); y += rowHeight(r); }
    return o;
  }, [rows]);

  const rowLen = (r?: Row) => (!r ? 0 : r.kind === "xover" ? r.parts.length : r.items.length);

  const [focus, setFocus] = useState({ row: 0, col: 0 });
  const focusRef = useRef(focus);
  focusRef.current = focus;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const keys = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Enter", "Backspace", "Escape"];
      if (!keys.includes(e.key)) return;
      e.preventDefault();
      const f = focusRef.current;
      if (e.key === "Backspace" || e.key === "Escape") { nav("/tv/universes"); return; }
      if (e.key === "Enter") {
        const r = rows[f.row];
        if (!r) return;
        if (r.kind === "xover") {
          const p = r.parts[f.col];
          if (!p || p.missing || !p.id) return;
          // a film or a whole season opens its title page; a single episode plays
          if (p.kind === "film") nav(`/tv/title/${p.id}`);
          else if (p.kind === "season") nav(`/tv/title/${p.showRk || p.id}`);
          else nav(`/watch/${p.id}`);
        } else {
          const it = r.items[f.col];
          if (it) nav(`/tv/title/${it.showRk || it.id}`);
        }
        return;
      }
      setFocus((cur) => {
        let { row, col } = cur;
        if (e.key === "ArrowDown") row = Math.min(row + 1, rows.length - 1);
        else if (e.key === "ArrowUp") row = Math.max(row - 1, 0);
        else if (e.key === "ArrowRight") col = col + 1;
        else if (e.key === "ArrowLeft") col = col - 1;
        col = Math.max(0, Math.min(col, (rowLen(rows[row]) || 1) - 1));
        return { row, col };
      });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [rows, nav]);

  const title = data?.name || data?.title || "";
  const focusedRow = rows[focus.row];
  const focusedEv = focusedRow?.kind === "xover" ? focusedRow.ev : null;
  const focusedPart = focusedRow?.kind === "xover" ? focusedRow.parts[focus.col] : null;

  return (
    <div className="fixed inset-0 overflow-hidden tv-ground text-white" style={{ fontFamily: "var(--font-sans)" }}>
      <div className="absolute inset-0">
        {bg ? <Img loading="lazy" decoding="async" src={bg} alt="" className="h-full w-full object-cover object-[center_22%]" /> : null}
      </div>
      <div className="pointer-events-none absolute inset-0 transition-colors duration-700" style={{ background: `radial-gradient(60% 55% at 24% 26%, ${accentSoft}, transparent 66%)`, opacity: 0.42 }} />
      <div className="absolute inset-0" style={{ background: "linear-gradient(100deg, rgba(5,5,9,0.95) 0%, rgba(5,5,9,0.7) 30%, rgba(5,5,9,0.28) 52%, transparent 74%)" }} />
      <div className="absolute inset-0" style={{ background: "linear-gradient(to top, #050509 30%, rgba(5,5,9,0.55) 52%, transparent 72%)" }} />
      <div className="absolute inset-0" style={{ boxShadow: "inset 0 0 460px 120px rgba(0,0,0,0.82)" }} />
      <div className="pointer-events-none absolute inset-0 opacity-[0.06] mix-blend-overlay" style={{ backgroundImage: GRAIN, backgroundSize: "180px" }} />

      {/* back chip */}
      <div className="absolute left-20 top-10 z-30 inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-[16px] font-bold" style={{ background: "var(--glass-panel)", boxShadow: "inset 0 0 0 1px var(--glass-line), inset 0 1px 0 rgba(255,255,255,0.16)" }}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="M15 18l-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" /></svg>Universes
      </div>

      {/* saga hero */}
      <div className="absolute left-20 top-[13%] z-20 flex max-w-[44%] flex-col">
        {data?.logo ? (
          <Img loading="lazy" decoding="async" src={data.logo} alt={title} className="max-h-[130px] max-w-[460px] object-contain object-left" style={{ filter: data.logoInvert ? "invert(1) drop-shadow(0 12px 40px rgba(0,0,0,0.85))" : "drop-shadow(0 12px 44px rgba(0,0,0,0.92))" }} />
        ) : (
          <h1 className="font-display text-[62px] font-bold leading-[0.98] tracking-[-0.02em]" style={{ textShadow: "0 6px 44px rgba(0,0,0,0.95)" }}>{title}</h1>
        )}
        <div className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[17px] font-semibold" style={{ color: "rgba(255,255,255,0.82)" }}>
          <span className="rounded-md px-2.5 py-1 text-[12px] font-bold uppercase tracking-[0.18em]" style={{ background: "var(--glass-panel)", boxShadow: "inset 0 0 0 1px var(--glass-line), inset 0 1px 0 rgba(255,255,255,0.16)" }}>Universe</span>
          <span className="opacity-25">·</span><span>{titleCount} titles</span>
          {data?.movieCount ? <><span className="opacity-25">·</span><span>{data.movieCount} films</span></> : null}
          {data?.showCount ? <><span className="opacity-25">·</span><span>{data.showCount} series</span></> : null}
          {events.length ? <><span className="opacity-25">·</span><span>{events.length} crossover events</span></> : null}
        </div>

        {focusedEv ? (
          /* On a crossover row the hero becomes the event: which story, and where you are in it. */
          <div className="mt-6 max-w-[520px]">
            <div className="text-[13px] font-bold uppercase tracking-[0.2em]" style={{ color: accentText }}>Crossover event</div>
            <div className="mt-1.5 text-[34px] font-bold leading-tight" style={{ textShadow: "0 4px 30px rgba(0,0,0,0.9)" }}>{focusedEv.name}</div>
            <div className="mt-1.5 text-[16px] font-semibold" style={{ color: "rgba(255,255,255,0.62)" }}>
              {[focusedEv.year, `${focusedEv.count} ${focusedEv.count === 1 ? "part" : "parts"}`, focusedEv.duration ? runtime(focusedEv.duration) : null].filter(Boolean).join("  ·  ")}
            </div>
            {focusedEv.note || focusedEv.after ? (
              <div className="mt-3 max-w-[500px] text-[16px] leading-snug" style={{ color: "rgba(255,255,255,0.72)" }}>
                {focusedEv.after ? <span style={{ color: "#fff", fontWeight: 700 }}>{"After " + focusedEv.after + ". "}</span> : null}
                {focusedEv.note}
              </div>
            ) : null}
            {focusedPart ? (
              <div className="mt-4 text-[18px] font-semibold leading-snug" style={{ color: "rgba(255,255,255,0.9)" }}>
                <span style={{ color: accentText }}>Part {focus.col + 1} of {focusedEv.count}</span>
                <span className="opacity-40">  ·  </span>{focusedPart.show} {focusedPart.sub}
                <div className="mt-0.5 text-[16px]" style={{ color: "rgba(255,255,255,0.62)" }}>{focusedPart.missing ? "Not in your library" : focusedPart.epTitle}</div>
              </div>
            ) : null}
          </div>
        ) : data?.summary ? (
          <p className="clamp-3 mt-4 max-w-[460px] text-[16.5px] leading-relaxed" style={{ color: "rgba(255,255,255,0.64)" }}>{data.summary}</p>
        ) : null}

        <div className="mt-6 inline-flex w-fit items-center gap-2.5 rounded-full px-5 py-2.5 text-[15px] font-bold" style={{ background: "var(--glass-panel)", boxShadow: "inset 0 0 0 1px var(--glass-line), inset 0 1px 0 rgba(255,255,255,0.16)", color: "rgba(255,255,255,0.9)" }}>
          <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
          {focusedRow?.kind === "xover" ? (focusedPart?.missing ? "This part isn’t in your library" : "Enter to play this part") : "Enter to open a title"}
        </div>
      </div>

      {/* crossover rows + member wall */}
      <div className="absolute inset-x-0 bottom-0 z-20 h-[48%] overflow-hidden [mask-image:linear-gradient(to_bottom,transparent,#000_7%,#000_92%,transparent)]">
        <div className="flex flex-col px-14 pt-4 pb-10" style={{ transform: `translateY(${-(offsets[focus.row] || 0)}px)`, transition: "transform 0.42s cubic-bezier(0.2,0.8,0.2,1)" }}>
          {rows.map((row, ri) => (
            <div key={ri} style={{ height: rowHeight(row) }}>
              {row.label ? (
                <div className="flex items-start gap-3 px-1" style={{ height: LABEL_H }}>
                  <span className="text-[22px] font-bold" style={{ color: focus.row === ri ? "#fff" : "rgba(255,255,255,0.72)" }}>{row.label}</span>
                  {row.kind === "xover" ? (
                    <span className="text-[15px] font-semibold" style={{ color: "rgba(255,255,255,0.45)" }}>
                      {[row.ev.crossFranchise ? "two franchises" : null, row.ev.year,
                        `${row.ev.count} ${row.ev.count === 1 ? "part" : "parts"}`].filter(Boolean).join("  ·  ")}
                    </span>
                  ) : row.sub ? (
                    <span className="text-[15px] font-semibold" style={{ color: "rgba(255,255,255,0.45)" }}>{row.sub}</span>
                  ) : null}
                </div>
              ) : null}

              {row.kind === "xover" ? (
                <div className="flex gap-[22px] pt-3">
                  {row.parts.map((p, ci) => {
                    const on = focus.row === ri && focus.col === ci;
                    return (
                      <div key={`${p.kind}-${p.show}-${p.season ?? ""}-${p.episode ?? ""}-${ci}`} className="flex shrink-0 flex-col gap-2" style={{ width: XW, opacity: p.missing ? 0.45 : 1 }}>
                        <div className="relative overflow-hidden rounded-[16px]"
                          style={{
                            width: XW, height: XH,
                            transform: on ? "scale(1.08) translateY(-8px)" : "scale(1)",
                            transition: "transform 0.36s cubic-bezier(0.22,0.9,0.24,1), box-shadow 0.36s ease",
                            boxShadow: on ? `0 30px 70px ${accentSoft}, 0 16px 40px rgba(0,0,0,0.6)` : "0 14px 32px rgba(0,0,0,0.5)",
                            zIndex: on ? 10 : 1,
                          }}>
                          <div className="absolute inset-0 grid place-items-center px-4 text-center text-[14px] font-semibold" style={{ background: "#14141c", color: "rgba(255,255,255,0.5)" }}>{p.show}</div>
                          {(p.poster || p.still) ? <Img loading="lazy" decoding="async" src={p.poster || p.still!} alt={p.show} className="relative h-full w-full object-cover" onError={(e) => ((e.currentTarget as HTMLImageElement).style.display = "none")} /> : null}
                          {/* watch-order number — the whole point of the row */}
                          <div className="absolute left-3 top-3 grid h-9 w-9 place-items-center rounded-full text-[17px] font-bold tabular-nums"
                            style={{ background: "rgba(5,5,9,0.78)", color: "#fff", boxShadow: `0 0 0 2px ${accentText}` }}>{ci + 1}</div>
                          {on ? <motion.div key={"sweep" + ri + ci} className="pointer-events-none absolute inset-0" initial={{ x: "-120%" }} animate={{ x: "120%" }} transition={{ duration: 0.9, ease: "easeInOut" }} style={{ background: "linear-gradient(105deg, transparent 35%, rgba(255,255,255,0.2) 50%, transparent 65%)" }} /> : null}
                        </div>
                        <div className="px-1">
                          <div className="truncate text-[14px] font-bold tabular-nums" style={{ color: accentText }}>{p.sub}</div>
                          <div className="line-clamp-2 text-[15px] font-semibold leading-snug" style={{ color: on ? "#fff" : "rgba(255,255,255,0.78)" }}>
                            {p.missing ? "Not in your library" : p.kind === "film" ? (p.title || p.show) : (p.epTitle || p.show)}
                            {p.step ? <span style={{ color: "rgba(255,255,255,0.45)" }}>{"  ·  step " + p.step}</span> : null}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="flex gap-[22px] pt-5">
                  {row.items.map((it, ci) => {
                    const on = focus.row === ri && focus.col === ci;
                    return (
                      <div key={`${it.id}-${it.season ?? ""}`} className="flex shrink-0 flex-col gap-2.5" style={{ width: PW, opacity: it.missing ? 0.45 : 1 }}>
                        <div className="relative overflow-hidden rounded-[18px]"
                          style={{
                            width: PW, height: PH,
                            transform: on ? "scale(1.12) translateY(-16px)" : "scale(1)",
                            transition: "transform 0.36s cubic-bezier(0.22,0.9,0.24,1), box-shadow 0.36s ease, filter 0.36s ease",
                            boxShadow: on ? `0 38px 82px ${accentSoft}, 0 20px 48px rgba(0,0,0,0.6)` : "0 16px 36px rgba(0,0,0,0.5)",
                            filter: on ? "brightness(1.07) saturate(1.06)" : "none",
                            zIndex: on ? 10 : 1,
                          }}>
                          <div className="absolute inset-0 grid place-items-center px-3 text-center text-[12.5px] font-semibold" style={{ background: "#14141c", color: "rgba(255,255,255,0.5)" }}>{it.title}</div>
                          <Img loading="lazy" decoding="async" src={it.poster || `/img?rk=${it.showRk || it.id}&t=poster`} alt="" className="relative h-full w-full object-cover" onError={(e) => ((e.currentTarget as HTMLImageElement).style.display = "none")} />
                          {it.step ? (
                            <div className="absolute left-3 top-3 grid h-9 w-9 place-items-center rounded-full text-[17px] font-bold tabular-nums"
                                 style={{ background: "rgba(5,5,9,0.78)", color: "#fff", boxShadow: `0 0 0 2px ${it.seen ? accentText : "rgba(255,255,255,0.3)"}` }}>{it.step}</div>
                          ) : it.missing ? (
                            <div className="absolute left-3 top-3 rounded-md px-2 py-1 text-[12px] font-bold uppercase tracking-wide" style={{ background: "rgba(5,5,9,0.8)" }}>Not in library</div>
                          ) : null}
                          {/* A season cut by a crossover appears twice on the wall, so each half
                              wears the server's label - otherwise two identical posters sit side
                              by side with nothing to tell "up to E18" from "finish the season". */}
                          {it.badge && it.wholeSeason === false ? (
                            <div className="absolute inset-x-2 bottom-2.5 truncate rounded-md px-2 py-1 text-center text-[12px] font-bold uppercase tracking-wide"
                                 style={{ background: "rgba(5,5,9,0.84)", color: accentText }}>{it.badge}</div>
                          ) : null}
                          {it.progress ? <div className="absolute inset-x-0 bottom-0 h-1.5 bg-black/40"><div className="h-full" style={{ width: `${it.progress}%`, background: accent }} /></div> : null}
                          {on ? <motion.div key={"sweep" + it.id} className="pointer-events-none absolute inset-0" initial={{ x: "-120%" }} animate={{ x: "120%" }} transition={{ duration: 0.9, ease: "easeInOut" }} style={{ background: "linear-gradient(105deg, transparent 35%, rgba(255,255,255,0.22) 50%, transparent 65%)" }} /> : null}
                        </div>
                        <div className="h-[18px] truncate px-1 text-[13px] font-semibold transition-opacity duration-300" style={{ color: "#fff", opacity: on ? 1 : 0 }}>{it.title}</div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="absolute bottom-6 right-20 z-30 flex items-center gap-4 text-[15px] font-semibold" style={{ color: "rgba(255,255,255,0.38)" }}>
        <span>↑ ↓ ← →</span><span>·</span><span>Enter</span><span>·</span><span>Back</span>
      </div>
    </div>
  );
}
