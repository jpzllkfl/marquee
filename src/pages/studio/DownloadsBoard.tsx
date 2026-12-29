import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../../lib/api";
import type { BoardItem, StudioDownloads } from "../../lib/api";
import Img from "../../components/Img";

/* Downloads — one list of everything on its way, most finished first.

   Every row says one plain thing about itself: moving, stuck, waiting its turn, paused,
   being filed, or needing a person. The four tiles up top are the same states counted, and
   tapping one narrows the list to it. Tap a row for pause, resume and remove. */

type State = BoardItem["state"];
const ACCENT = "#8b6cff", GREEN = "#38d39f", AMBER = "#f2c14e", RED = "#ff5d6c", FOG = "#8d8da6";
const LOOK: Record<State, { word: string; color: string }> = {
  downloading: { word: "Downloading", color: GREEN },
  stalled: { word: "Stalled", color: RED },
  importing: { word: "Filing", color: ACCENT },
  attention: { word: "Needs a look", color: AMBER },
  queued: { word: "Waiting", color: FOG },
  paused: { word: "Paused", color: FOG },
};
const TILES: State[] = ["downloading", "stalled", "queued", "attention"];
const ORDERS = [
  { v: "done", l: "Most done first" }, { v: "least", l: "Least done first" },
  { v: "soon", l: "Finishing soonest" }, { v: "big", l: "Largest first" },
];
const SORT: Record<string, (a: BoardItem, b: BoardItem) => number> = {
  done: (a, b) => b.pct - a.pct || a.title.localeCompare(b.title),
  least: (a, b) => a.pct - b.pct || a.title.localeCompare(b.title),
  soon: (a, b) => (a.eta || 9e12) - (b.eta || 9e12) || b.pct - a.pct,
  big: (a, b) => b.size - a.size,
};

const size = (b: number) => (b >= 1e12 ? `${(b / 1e12).toFixed(2)} TB` : b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.round(b / 1e6)} MB`);
const rate = (b: number) => (b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB/s` : `${Math.round(b / 1e3)} KB/s`);
const left = (s: number) => {
  if (!s) return "";
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? `${d}d ${h}h left` : h ? `${h}h ${m}m left` : m ? `${m}m left` : "under a minute left";
};

export default function DownloadsBoard({ dl }: { dl?: StudioDownloads }) {
  const qc = useQueryClient();
  const board = dl?.board;
  const [show, setShow] = useState<"" | State>("");
  const [order, setOrder] = useState("done");
  const [open, setOpen] = useState("");
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");

  const rows = useMemo(() => {
    const r = (board?.items || []).filter((i) => !show || i.state === show);
    return [...r].sort(SORT[order]);
  }, [board, show, order]);
  const refresh = () => setTimeout(() => qc.invalidateQueries({ queryKey: ["studio-downloads"] }), 900);

  async function resumeAll() {
    if (busy) return;
    setBusy("resume"); await api.studioResumeDownloads().catch(() => {}); refresh(); setTimeout(() => setBusy(""), 1200);
  }
  async function fixStalled() {
    if (busy) return;
    setBusy("fix"); setNote("");
    const r = (await api.studioRecoverDownloads().catch(() => null)) as unknown as { recovered?: number; reannounced?: number; stuck?: number } | null;
    setNote(r ? `${r.recovered || 0} replaced with a working release · ${r.reannounced || 0} nudged · ${r.stuck || 0} still stuck` : "Could not run the fix.");
    refresh(); setBusy("");
  }

  if (!dl) return <div className="grid place-items-center py-16"><div className="h-8 w-8 animate-spin rounded-full border-2 border-white/15 border-t-white/80" /></div>;
  const c = board?.counts || {};
  const down = dl.arrDown || [];
  const shown = all ? rows : rows.slice(0, 60);

  return (
    <div className="space-y-4">
      {/* the headline: how fast, how many, how much is left */}
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div>
          <div className="font-display text-[40px] font-extrabold leading-none tracking-tight tabular-nums">{rate(board?.speed || 0)}</div>
          <div className="mt-1.5 text-[13px]" style={{ color: "var(--color-fog-500)" }}>
            {board?.total || 0} download{board?.total === 1 ? "" : "s"}{board?.left ? ` · ${size(board.left)} to go` : ""}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Pick label="Show" value={show} onChange={(v) => { setShow(v as "" | State); setAll(false); }} first={`Everything (${board?.total || 0})`}
                options={(Object.keys(LOOK) as State[]).filter((s) => c[s]).map((s) => ({ v: s, l: `${LOOK[s].word} (${c[s]})` }))} />
          <Pick label="Order" value={order} onChange={setOrder} options={ORDERS} />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {TILES.map((s) => (
          <button key={s} onClick={() => { setShow(show === s ? "" : s); setAll(false); }} aria-pressed={show === s}
                  className="rounded-2xl p-3.5 text-left transition"
                  style={{ background: "linear-gradient(180deg, rgba(255,255,255,0.06), rgba(255,255,255,0.02))", boxShadow: show === s ? `inset 0 0 0 1.5px ${LOOK[s].color}` : "inset 0 0 0 1px rgba(255,255,255,0.08)" }}>
            <span className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.08em]" style={{ color: "var(--color-fog-500)" }}>
              <span className={`h-2 w-2 rounded-full ${s === "downloading" && c[s] ? "animate-pulse" : ""}`} style={{ background: LOOK[s].color }} />{LOOK[s].word}
            </span>
            <span className="mt-1.5 block font-display text-[26px] font-extrabold leading-none tabular-nums" style={{ color: c[s] && (s === "stalled" || s === "attention") ? LOOK[s].color : undefined }}>{c[s] || 0}</span>
          </button>
        ))}
      </div>

      {down.length ? (
        <Banner color={RED} title={`${down.join(" & ")} offline`} text="New requests won't download until it is running again." />
      ) : null}
      {dl.paused ? (
        <Banner color={AMBER} title="Downloads are paused" text="Nothing moves until they are resumed."
                action={busy === "resume" ? "Resuming…" : "Resume all"} onAction={resumeAll} />
      ) : null}
      {(c.stalled || 0) > 0 ? (
        <Banner color={RED} title={`${c.stalled} stalled`} text={note || "Dead torrents can be swapped for a release that works."}
                action={busy === "fix" ? "Working…" : "Fix stalled"} onAction={fixStalled} />
      ) : null}

      <div className="overflow-hidden rounded-3xl ring-1 ring-white/[0.08]" style={{ background: "rgba(255,255,255,0.03)" }}>
        {!rows.length ? (
          <div className="px-5 py-14 text-center">
            <div className="text-[14.5px] font-bold">{show ? `Nothing ${LOOK[show].word.toLowerCase()}` : "Nothing downloading"}</div>
            <div className="mt-1 text-[13px]" style={{ color: "var(--color-fog-500)" }}>{show ? "Choose Everything to see the rest." : "New grabs show up here as they start."}</div>
          </div>
        ) : shown.map((it, i) => (
          <Row key={it.key} it={it} first={i === 0} open={open === it.key} onToggle={() => setOpen(open === it.key ? "" : it.key)} onDone={refresh} />
        ))}
        {rows.length > shown.length ? (
          <button onClick={() => setAll(true)} className="block w-full border-t border-white/[0.06] py-3.5 text-[13.5px] font-bold" style={{ color: "#b6a4ff" }}>
            Show all {rows.length}
          </button>
        ) : null}
      </div>
    </div>
  );
}

function Row({ it, first, open, onToggle, onDone }: { it: BoardItem; first: boolean; open: boolean; onToggle: () => void; onDone: () => void }) {
  const look = LOOK[it.state];
  const [busy, setBusy] = useState("");
  const [sure, setSure] = useState(false);
  const can = it.client !== "arr" && !!it.id;
  const detail = it.state === "downloading" ? [rate(it.speed), left(it.eta)].filter(Boolean).join(" · ")
    : it.state === "queued" && it.pos ? `${it.why} · #${it.pos} in line` : it.why;
  async function run(a: "pause" | "resume" | "delete") {
    if (busy) return;
    setBusy(a); await api.studioDownloadAction(it.client, it.id, a).catch(() => {}); onDone();
    setTimeout(() => { setBusy(""); setSure(false); }, 1000);
  }
  return (
    <div className={first ? "" : "border-t border-white/[0.06]"}>
      <button onClick={onToggle} aria-expanded={open} className="flex w-full items-start gap-3.5 px-4 py-3.5 text-left sm:px-5">
        <div className="h-[66px] w-[44px] shrink-0 overflow-hidden rounded-md ring-1 ring-white/10" style={{ background: "rgba(255,255,255,0.05)" }}>
          {it.poster ? <Img src={it.poster} alt="" loading="lazy" className="h-full w-full object-cover" /> : null}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[14.5px] font-bold leading-snug [overflow-wrap:anywhere]">{it.title}</div>
              {it.sub ? <div className="mt-0.5 text-[12.5px] leading-snug [overflow-wrap:anywhere]" style={{ color: "var(--color-fog-400,#9a9ab0)" }}>{it.sub}</div> : null}
            </div>
            <div className="shrink-0 text-right">
              <div className="font-display text-[20px] font-extrabold leading-none tabular-nums" style={{ color: it.state === "downloading" ? "#fff" : "var(--color-fog-300)" }}>{it.pct}%</div>
              <div className="mt-1 text-[11.5px] tabular-nums" style={{ color: "var(--color-fog-500)" }}>{size(it.size)}</div>
            </div>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full" style={{ background: "rgba(255,255,255,0.08)" }}>
            <div className="h-full rounded-full transition-[width] duration-700" style={{ width: `${Math.max(it.pct, 1.5)}%`, background: look.color }} />
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12.5px]">
            <span className="inline-flex items-center gap-1.5 font-bold" style={{ color: look.color }}>
              <span className={`h-1.5 w-1.5 rounded-full ${it.state === "downloading" ? "animate-pulse" : ""}`} style={{ background: look.color }} />{look.word}
            </span>
            {detail ? <span className="[overflow-wrap:anywhere]" style={{ color: "var(--color-fog-400,#9a9ab0)" }}>{detail}</span> : null}
          </div>
        </div>
      </button>
      {open ? (
        <div className="px-4 pb-4 sm:px-5 sm:pl-[78px]">
          <div className="text-[12px] leading-relaxed [overflow-wrap:anywhere]" style={{ color: "var(--color-fog-500)" }}>
            {[it.via, it.app, it.quality].filter(Boolean).join(" · ")}<br />{it.raw}
          </div>
          {can ? (
            <div className="mt-3 flex flex-wrap gap-2">
              {sure ? (
                <>
                  <Act onClick={() => run("delete")} color={RED}>{busy === "delete" ? "Removing…" : "Yes, remove it"}</Act>
                  <Act onClick={() => setSure(false)}>Keep it</Act>
                </>
              ) : (
                <>
                  {it.state === "paused"
                    ? <Act onClick={() => run("resume")} color={GREEN}>{busy === "resume" ? "Resuming…" : "Resume"}</Act>
                    : <Act onClick={() => run("pause")}>{busy === "pause" ? "Pausing…" : "Pause"}</Act>}
                  <Act onClick={() => setSure(true)} color={RED}>Remove</Act>
                </>
              )}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function Act({ children, onClick, color }: { children: React.ReactNode; onClick: () => void; color?: string }) {
  return (
    <button onClick={onClick} className="h-9 rounded-full px-4 text-[13px] font-bold transition active:scale-[0.98]"
            style={{ background: color ? `${color}1f` : "rgba(255,255,255,0.07)", color: color || "var(--color-fog-100)", boxShadow: `inset 0 0 0 1px ${color ? `${color}55` : "rgba(255,255,255,0.1)"}` }}>
      {children}
    </button>
  );
}

function Banner({ color, title, text, action, onAction }: { color: string; title: string; text: string; action?: string; onAction?: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl px-4 py-3" style={{ background: `${color}12`, boxShadow: `inset 0 0 0 1px ${color}44` }}>
      <div className="min-w-0 flex-1">
        <div className="text-[13.5px] font-bold" style={{ color }}>{title}</div>
        <div className="text-[12.5px] [overflow-wrap:anywhere]" style={{ color: "var(--color-fog-400,#9a9ab0)" }}>{text}</div>
      </div>
      {action ? <Act onClick={onAction!} color={color}>{action}</Act> : null}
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
              className="h-9 min-w-0 max-w-full appearance-none truncate rounded-full pl-3.5 pr-8 text-[12.5px] font-bold outline-none"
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
