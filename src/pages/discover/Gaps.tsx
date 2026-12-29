import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../lib/api";
import type { BrowseCard, GapCard, GapList } from "../../lib/api";
import Img from "../../components/Img";
import { useWant, useWantMap } from "../../lib/want";

/* Missing — the big titles this library does not have, six lists deep.

   Tap posters to pick them, then ask for the lot in one go. The bars up top say how much of
   each list is already on the shelf, and double as the way to jump to one. */

type Sent = "sending" | "done" | "error";
const ORDERS = [
  { v: "big", l: "Biggest first" }, { v: "best", l: "Highest rated" },
  { v: "new", l: "Newest" }, { v: "old", l: "Oldest" }, { v: "az", l: "A to Z" },
];
const SORT: Record<string, (a: GapCard, b: GapCard) => number> = {
  big: (a, b) => b.votes - a.votes,
  best: (a, b) => b.rating - a.rating || b.votes - a.votes,
  new: (a, b) => (b.year || "0").localeCompare(a.year || "0"),
  old: (a, b) => (a.year || "9").localeCompare(b.year || "9"),
  az: (a, b) => a.title.localeCompare(b.title),
};
const keyOf = (c: BrowseCard) => `${c.type}:${c.tmdb}`;
export default function Gaps({ onOpen }: { onOpen: (c: BrowseCard) => void }) {
  const qc = useQueryClient();
  // asked for already — by the request book OR because Radarr/Sonarr already has it wanted
  const { data: wantMap } = useWantMap();
  const asked = (c: GapCard) => c.request?.status === "pending" || c.request?.status === "approved"
    || !!(c.type === "tv" ? wantMap?.tv : wantMap?.movie)?.[String(c.tmdb)];
  const { data, isLoading } = useQuery({ queryKey: ["gaps"], queryFn: api.discoverGaps, staleTime: 300_000 });
  const [cat, setCat] = useState("");
  const [order, setOrder] = useState("big");
  const [picked, setPicked] = useState<Map<string, GapCard>>(new Map());
  const [sent, setSent] = useState<Record<string, Sent>>({});
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  const lists = useMemo(() => (data?.cats || []).filter((c) => !cat || c.name === cat), [data, cat]);

  function toggle(c: GapCard) {
    if (busy || asked(c) || sent[keyOf(c)] === "done") return;
    setNote("");
    setPicked((m) => { const n = new Map(m); const k = keyOf(c); n.has(k) ? n.delete(k) : n.set(k, c); return n; });
  }
  function pickAll(l: GapList) {
    setNote("");
    setPicked((m) => {
      const open = l.items.filter((c) => !asked(c) && sent[keyOf(c)] !== "done");
      const all = open.every((c) => m.has(keyOf(c)));
      const n = new Map(m);
      open.forEach((c) => (all ? n.delete(keyOf(c)) : n.set(keyOf(c), c)));
      return n;
    });
  }
  async function send() {
    if (busy || !picked.size) return;
    setBusy(true); setNote("");
    let ok = 0; const bad: string[] = [];
    for (const [k, c] of picked) {
      setSent((s) => ({ ...s, [k]: "sending" }));
      const r = await api.studioRequest(c.tmdb, c.type, false, c.type === "tv" ? "all" : undefined)
        .catch(() => ({ ok: false } as { ok: boolean; error?: string; message?: string }));
      if (r.ok) { ok++; setSent((s) => ({ ...s, [k]: "done" })); }
      else { bad.push(`${c.title}: ${r.error || r.message || "failed"}`); setSent((s) => ({ ...s, [k]: "error" })); }
    }
    setPicked((m) => { const n = new Map(m); for (const k of [...n.keys()]) if (!bad.some((b) => b.startsWith(n.get(k)!.title + ":"))) n.delete(k); return n; });
    setBusy(false);
    setNote(`${ok} requested${bad.length ? ` · ${bad.length} failed — ${bad.slice(0, 2).join("; ")}` : ""}`);
    qc.invalidateQueries({ queryKey: ["gaps"] });
    qc.invalidateQueries({ queryKey: ["want"] });
    qc.invalidateQueries({ queryKey: ["requests"] });
    qc.invalidateQueries({ queryKey: ["studio-requests"] });
  }

  if (isLoading) return <div className="grid place-items-center py-16"><div className="h-8 w-8 animate-spin rounded-full border-2 border-white/15 border-t-white/80" /></div>;
  if (!data?.cats.length) return <div className="py-20 text-center text-[14px]" style={{ color: "var(--color-fog-500)" }}>The lists could not be loaded. Try again in a minute.</div>;

  return (
    <div>
      {/* how much of each list is on the shelf — tap one to jump to it */}
      <div className="grid gap-x-8 gap-y-1 rounded-2xl p-4 ring-1 ring-white/[0.07] sm:grid-cols-2 sm:p-5 lg:grid-cols-3" style={{ background: "rgba(255,255,255,0.035)" }}>
        {data.cats.map((c) => (
          <button key={c.name} onClick={() => setCat(cat === c.name ? "" : c.name)}
                  className="grid grid-cols-[112px_1fr_auto] items-center gap-3 rounded-lg py-1.5 text-left text-[13.5px]">
            <span className="font-bold" style={{ color: cat === c.name ? "#d16bff" : undefined }}>{c.name}</span>
            <span className="h-2 overflow-hidden rounded-full" style={{ background: "rgba(255,255,255,0.08)" }}>
              <span className="block h-full rounded-full" style={{ width: `${(100 * c.own) / Math.max(1, c.total)}%`, background: "var(--color-gold,#f2c14e)" }} />
            </span>
            <span className="tabular-nums" style={{ color: "var(--color-fog-500)" }}><b className="text-white">{c.own}</b> of {c.total}</span>
          </button>
        ))}
      </div>

      <div className="mt-5 flex flex-wrap gap-2">
        <Pick label="Category" value={cat} onChange={setCat} first="Every category"
              options={data.cats.map((c) => ({ v: c.name, l: `${c.name} (${c.items.length})` }))} />
        <Pick label="Order" value={order} onChange={setOrder} options={ORDERS} />
      </div>

      {lists.map((l) => {
        const cards = [...l.items].sort(SORT[order]);
        const mixed = new Set(l.items.map((c) => c.type)).size > 1;
        const open = l.items.filter((c) => !asked(c) && sent[keyOf(c)] !== "done");
        const all = open.length > 0 && open.every((c) => picked.has(keyOf(c)));
        return (
          <section key={l.name} className="mt-8">
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <h2 className="font-display text-[19px] font-bold tracking-[-0.02em] sm:text-[22px]">
                {l.name} <span className="ml-1 text-[13.5px] font-semibold" style={{ color: "var(--color-fog-500)" }}>{l.items.length} missing</span>
              </h2>
              {open.length ? (
                <button onClick={() => pickAll(l)} className="text-[13px] font-bold" style={{ color: "#d16bff" }}>
                  {all ? "Clear these" : `Select all ${open.length}`}
                </button>
              ) : null}
            </div>
            {cards.length ? (
              <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-7 xl:grid-cols-8">
                {cards.map((c) => (
                  <Tile key={keyOf(c)} card={c} mixed={mixed} on={picked.has(keyOf(c))} sent={sent[keyOf(c)]}
                        onPick={() => toggle(c)} onInfo={() => onOpen(c)} />
                ))}
              </div>
            ) : <div className="py-6 text-[14px]" style={{ color: "var(--color-fog-500)" }}>You have every one of these.</div>}
          </section>
        );
      })}

      {(picked.size || note) ? (
        <div className="fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+5.25rem)] z-40 flex justify-center px-4 sm:bottom-6">
          <div className="flex max-w-full flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl px-4 py-3 shadow-2xl ring-1 ring-white/15"
               style={{ background: "rgba(24,22,34,0.97)" }}>
            <span className="text-[14px] font-bold [overflow-wrap:anywhere]">
              {busy ? `Requesting… ${Object.values(sent).filter((s) => s === "done").length} done`
                : picked.size ? `${picked.size} selected` : note}
            </span>
            {picked.size && !busy ? (
              <>
                <button onClick={() => { setPicked(new Map()); setNote(""); }} className="text-[13.5px] font-bold" style={{ color: "var(--color-fog-300)" }}>Clear</button>
                <button onClick={send} className="rounded-full bg-white px-5 py-2 text-[14px] font-bold text-black transition active:scale-[0.98]">
                  Request {picked.size}
                </button>
              </>
            ) : null}
            {!picked.size && note ? (
              <button onClick={() => setNote("")} className="text-[13.5px] font-bold" style={{ color: "var(--color-fog-300)" }}>Close</button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Tile({ card, mixed, on, sent, onPick, onInfo }: {
  card: GapCard; mixed: boolean; on: boolean; sent?: Sent; onPick: () => void; onInfo: () => void;
}) {
  const st = card.request?.status;
  const want = useWant(card.tmdb, card.type);
  const mark = want === "dl" ? { t: "Downloading", c: "#38d39f" }
    : sent === "done" || st === "approved" || want === "req" || want === "have" ? { t: "Requested", c: "#d16bff" }
    : st === "pending" || want === "pend" ? { t: "Waiting for approval", c: "#f2c14e" }
    : sent === "sending" ? { t: "Requesting…", c: "#fff" }
    : sent === "error" ? { t: "Failed", c: "#ff6b6b" } : null;
  const locked = sent === "done" || st === "approved" || st === "pending" || !!want;
  return (
    <div className="relative">
      <button onClick={onPick} aria-pressed={on} disabled={locked} className="block w-full text-left">
        <div className="relative aspect-[2/3] w-full overflow-hidden rounded-xl transition"
             style={{ background: "var(--color-ink-800,#15151f)", boxShadow: on ? "0 0 0 3px #d16bff" : "0 0 0 1px rgba(255,255,255,0.07)", opacity: locked ? 0.55 : 1 }}>
          <Img src={card.poster || ""} alt="" loading="lazy" className="h-full w-full object-cover" />
          {mark ? (
            <div className="absolute left-1.5 top-1.5 rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide"
                 style={{ background: "rgba(5,5,9,0.82)", color: mark.c }}>{mark.t}</div>
          ) : on ? (
            <div className="absolute left-1.5 top-1.5 grid h-6 w-6 place-items-center rounded-full" style={{ background: "#d16bff" }}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3.4"><path d="M5 12.5l4.5 4.5L19 7.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </div>
          ) : null}
          <div className="absolute bottom-1.5 right-1.5 rounded-md px-1.5 py-0.5 text-[10.5px] font-bold tabular-nums"
               style={{ background: "rgba(5,5,9,0.82)", color: "var(--color-gold,#f2c14e)" }}>★ {Number(card.rating).toFixed(1)}</div>
        </div>
        <div className="mt-1.5 text-[12.5px] font-bold leading-tight [overflow-wrap:anywhere]">{card.title}</div>
        <div className="text-[11.5px]" style={{ color: "var(--color-fog-600,#6a6a80)" }}>
          {card.year}{mixed ? (card.type === "tv" ? " · Series" : " · Film") : ""}
        </div>
        {card.note ? <div className="text-[11.5px] leading-tight" style={{ color: "var(--color-gold,#f2c14e)" }}>{card.note}</div> : null}
      </button>
      <button onClick={onInfo} aria-label={`About ${card.title}`}
              className="absolute right-1.5 top-1.5 grid h-6 w-6 place-items-center rounded-full text-[12px] font-bold"
              style={{ background: "rgba(5,5,9,0.82)", color: "#fff" }}>i</button>
    </div>
  );
}

function Pick({ label, value, onChange, options, first }: {
  label: string; value: string; onChange: (v: string) => void; options: { v: string; l: string }[]; first?: string;
}) {
  return (
    <label className="relative inline-flex min-w-0 items-center">
      <span className="sr-only">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}
              className="min-w-0 max-w-full appearance-none truncate rounded-full py-2 pl-3.5 pr-8 text-[12.5px] font-bold outline-none"
              style={{ background: "rgba(255,255,255,0.055)", color: "var(--color-fog-300)", boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.08)" }}>
        {first ? <option value="">{first}</option> : null}
        {options.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
      </select>
      <svg className="pointer-events-none absolute right-3" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" style={{ color: "var(--color-fog-600,#6a6a80)" }}>
        <path d="M6 9l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </label>
  );
}
