/* Studio → Storage autopilot. The drives are nearly full; this page suggests what could go.

   Rules this screen keeps:
   · Nothing is deleted from a suggestion. "Move to holding" renames the file into a
     "_Marquee Holding" folder on the same drive, and "Put it back" renames it back.
   · Moving to holding frees no space by itself. Space only comes back from "Empty holding",
     which is its own action and needs a typed phrase.
   · Every move states the exact number of files and their size (asked from the server
     first), and only moves the ids the owner picked. */
import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { autopilot, bytes } from "../lib/autopilot";
import type { ApCatId, ApCategory, ApDrive, ApFile, ApHeld, ApHoldResult, ApItem, ApStatus } from "../lib/autopilot";
import Img from "../components/Img";

const ACCENT = "#d16bff", VIOLET = "#8b6cff", GREEN = "#38d39f", AMBER = "#f2c14e", RED = "#ff5d6c", BLUE = "#5bb4ff";
const MUTED = "var(--color-fog-500)", DIM = "var(--color-fog-700,#6a6a80)";
const SURFACE = { background: "linear-gradient(180deg, rgba(255,255,255,0.055), rgba(255,255,255,0.02))", boxShadow: "0 18px 48px -28px rgba(0,0,0,0.9)" };

type View = ApCatId | "holding" | "pins";
const plural = (n: number, one: string, many = one + "s") => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const when = (ts?: number) => (ts ? new Date(ts * 1000).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "");
const dayOf = (ts?: number) => (ts ? new Date(ts * 1000).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "");

const CONF: Record<string, { text: string; color: string }> = {
  high: { text: "Sure", color: GREEN },
  medium: { text: "Fairly sure", color: BLUE },
  low: { text: "A guess", color: AMBER },
  info: { text: "For information", color: MUTED },
  check: { text: "You choose", color: AMBER },
};
const ROLE: Record<string, { text: string; color: string }> = {
  keep: { text: "Keep", color: GREEN },
  move: { text: "Move", color: ACCENT },
  check: { text: "Check", color: AMBER },
  info: { text: "", color: MUTED },
};

// ── small pieces (same surfaces as the Studio dashboard) ──────────────────────
function Pick({ value, onChange, options, label }: { value: string; onChange: (v: string) => void; options: { v: string; label: string }[]; label: string }) {
  return (
    <label className="relative flex min-w-0 items-center">
      <span className="sr-only">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}
        className="h-11 w-full min-w-0 cursor-pointer appearance-none truncate rounded-xl pl-3 pr-8 text-[13px] font-bold outline-none ring-1 ring-white/10 transition hover:ring-white/25 focus-visible:ring-white/40"
        style={{ background: "rgba(255,255,255,0.06)", color: "var(--color-fog-100)" }}>
        {options.map((o) => <option key={o.v} value={o.v} style={{ background: "#15151f", color: "#f6f6fb" }}>{o.label}</option>)}
      </select>
      <svg className="pointer-events-none absolute right-2.5" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--color-fog-500)" strokeWidth="2.6"><path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </label>
  );
}

function Act({ children, onClick, tone = "plain", disabled }: { children: ReactNode; onClick: () => void; tone?: "main" | "plain" | "quiet" | "danger"; disabled?: boolean }) {
  const style = tone === "main" ? { background: `linear-gradient(135deg, ${VIOLET}, ${ACCENT})`, color: "#fff" }
    : tone === "danger" ? { background: "rgba(255,93,108,0.14)", color: "#ff9aa4" }
      : tone === "plain" ? { background: "rgba(255,255,255,0.06)", color: "var(--color-fog-100)" }
        : { background: "transparent", color: MUTED };
  return (
    <button type="button" onClick={onClick} disabled={disabled}
      className={`min-h-9 shrink-0 rounded-xl px-3 py-1.5 text-[12.5px] font-bold transition disabled:opacity-50 ${tone === "main" ? "" : "ring-1 ring-white/10 hover:ring-white/25"}`}
      style={style}>{children}</button>
  );
}

function Chip({ color, children }: { color: string; children: ReactNode }) {
  return <span className="inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[10.5px] font-bold uppercase tracking-[0.05em]" style={{ color, background: "rgba(255,255,255,0.06)", boxShadow: `inset 0 0 0 1px ${color}40` }}>{children}</span>;
}

function Poster({ src, title }: { src: string | null; title: string }) {
  const [bad, setBad] = useState(false);
  return (
    <div className="h-[84px] w-14 shrink-0 overflow-hidden rounded-lg ring-1 ring-white/10" style={{ background: "rgba(255,255,255,0.05)" }}>
      {src && !bad ? <Img src={src} alt="" loading="lazy" decoding="async" onError={() => setBad(true)} className="h-full w-full object-cover" />
        : <div className="grid h-full w-full place-items-center text-[16px] font-bold" style={{ color: DIM }}>{(title.trim()[0] || "?").toUpperCase()}</div>}
    </div>
  );
}

function Dialog({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[96] flex items-end justify-center p-3 sm:items-center" onClick={onClose} style={{ background: "var(--glass-scrim)", backdropFilter: "blur(8px)" }}>
      <div role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}
        className="max-h-[88vh] w-full max-w-[520px] overflow-y-auto rounded-3xl p-5 ring-1 ring-white/12"
        style={{ background: "var(--glass-sheet)", backdropFilter: "var(--glass-blur)", WebkitBackdropFilter: "var(--glass-blur)", boxShadow: "0 30px 80px -30px rgba(0,0,0,0.9)" }}>
        <h3 className="font-display text-[17px] font-bold leading-snug">{title}</h3>
        {children}
      </div>
    </div>
  );
}

function PathLine({ path }: { path: string }) {
  return <div className="break-all font-mono text-[11.5px] leading-snug" style={{ color: "var(--color-fog-300)" }}>{path}</div>;
}

// ── header pieces ─────────────────────────────────────────────────────────────
function DriveBar({ d }: { d: ApDrive }) {
  const total = d.total || 1;
  const reclaim = Math.min(d.reclaim, d.used);
  const usedPct = ((d.used - reclaim) / total) * 100, recPct = (reclaim / total) * 100;
  const full = !d.offline && d.free / total < 0.03;
  return (
    <div className="min-w-0 rounded-2xl p-3 ring-1 ring-white/[0.07]" style={{ background: "rgba(255,255,255,0.03)" }}>
      <div className="flex items-baseline justify-between gap-2">
        <div className="min-w-0 text-[13px] font-bold">{d.drive} <span className="font-semibold" style={{ color: MUTED }}>{d.label}</span></div>
        <div className="shrink-0 text-[12px] font-bold" style={{ color: d.offline ? RED : full ? RED : "var(--color-fog-300)" }}>
          {d.offline ? "Not connected" : full ? `Full · ${bytes(d.free)} free` : `${bytes(d.free)} free`}
        </div>
      </div>
      <div className="mt-2 flex h-2.5 w-full overflow-hidden rounded-full" style={{ background: "rgba(255,255,255,0.07)" }}
        role="img" aria-label={`${d.drive} ${bytes(d.used)} used of ${bytes(d.total)}, ${bytes(d.reclaim)} could be cleared`}>
        <div style={{ width: `${usedPct}%`, background: "rgba(182,164,255,0.5)" }} />
        <div style={{ width: `${recPct}%`, background: ACCENT }} />
      </div>
      <div className="mt-1.5 flex flex-wrap justify-between gap-x-3 text-[11.5px]" style={{ color: DIM }}>
        <span>{d.offline ? "–" : `${bytes(d.used)} used of ${bytes(d.total)}`}</span>
        <span style={{ color: d.reclaim ? ACCENT : DIM }}>{d.reclaim ? `could clear ${bytes(d.reclaim)}` : "nothing suggested"}{d.holding ? ` · ${bytes(d.holding)} in holding` : ""}</span>
      </div>
    </div>
  );
}

// ── one suggestion ────────────────────────────────────────────────────────────
function FileRow({ f, action }: { f: ApFile; action?: ReactNode }) {
  const role = ROLE[f.role];
  return (
    <div className="flex flex-col gap-1.5 rounded-xl p-2.5 ring-1 ring-white/[0.06] sm:flex-row sm:items-center sm:gap-3" style={{ background: "rgba(255,255,255,0.025)" }}>
      <div className="min-w-0 flex-1">
        <PathLine path={f.path} />
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px]" style={{ color: MUTED }}>
          {role.text ? <Chip color={role.color}>{role.text}</Chip> : null}
          <span className="font-bold" style={{ color: "var(--color-fog-100)" }}>{f.isDir ? "Folder" : bytes(f.size)}</span>
          {f.ek ? <span>S{f.ek.split("x")[0]} E{f.ek.split("x")[1]}</span> : null}
          <span>{f.label}</span>
        </div>
      </div>
      {action}
    </div>
  );
}

function ItemCard({ it, picked, onPick, onHold, onPin, busy }: { it: ApItem; picked: boolean; onPick: () => void; onHold: (ids: string[], what: string) => void; onPin: () => void; busy: boolean }) {
  const [open, setOpen] = useState(false);
  const conf = CONF[it.confidence] || CONF.info;
  const movable = it.files.filter((f) => f.role === "move");
  const canAct = it.cat !== "oversized";
  const shown = open ? it.files : it.files.slice(0, 4);
  const full = it.year ? `${it.title} (${it.year})` : it.title;
  return (
    <article className="flex flex-col gap-3 border-b border-white/[0.06] p-3.5 last:border-0 sm:p-5">
      <div className="flex gap-3">
        {canAct && movable.length ? (
          <input type="checkbox" checked={picked} onChange={onPick} aria-label={`Choose ${full}`}
            className="mt-1 h-5 w-5 shrink-0 cursor-pointer rounded" style={{ accentColor: ACCENT }} />
        ) : null}
        {it.cat !== "junk" ? <Poster src={it.poster} title={it.title} /> : null}
        <div className="min-w-0 flex-1">
          <h3 className="break-words font-display text-[15.5px] font-bold leading-snug">{full}</h3>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px]" style={{ color: MUTED }}>
            <Chip color={conf.color}>{conf.text}</Chip>
            {it.section ? <span>{it.section}</span> : null}
            {it.sub ? <span>{it.sub}</span> : null}
          </div>
          <div className="mt-2 text-[13px] font-semibold leading-snug" style={{ color: "var(--color-fog-100)" }}>{it.verdict}</div>
          <ul className="mt-1.5 flex flex-col gap-0.5 text-[12.5px] leading-snug" style={{ color: "var(--color-fog-300)" }}>
            {it.evidence.map((e, i) => <li key={i} className="break-words">{e}</li>)}
          </ul>
        </div>
        <div className="hidden shrink-0 text-right sm:block">
          <div className="font-display text-[20px] font-bold leading-none" style={{ color: it.bytes ? ACCENT : MUTED }}>{it.bytes ? bytes(it.bytes) : it.maybe ? `up to ${bytes(it.maybe)}` : "–"}</div>
          <div className="mt-1 text-[10.5px] font-bold uppercase tracking-[0.06em]" style={{ color: DIM }}>{it.cat === "oversized" ? "could save" : "would free"}</div>
        </div>
      </div>
      <div className="text-[12.5px] font-bold sm:hidden" style={{ color: it.bytes ? ACCENT : MUTED }}>
        {it.bytes ? `${it.cat === "oversized" ? "Could save" : "Would free"} ${bytes(it.bytes)}` : it.maybe ? `Would free up to ${bytes(it.maybe)}` : ""}
      </div>

      {it.files.length ? (
        <div className="flex flex-col gap-1.5">
          {shown.map((f) => (
            <FileRow key={f.hid} f={f} action={it.cat === "duplicates" && f.role !== "move" ? (
              <Act tone="quiet" disabled={busy} onClick={() => onHold([f.hid], `this copy of ${full}`)}>{f.role === "check" ? "Move this copy" : "Move this copy instead"}</Act>
            ) : undefined} />
          ))}
          {it.files.length > 4 ? (
            <button type="button" onClick={() => setOpen((o) => !o)} className="self-start rounded-lg px-2 py-1 text-[12px] font-bold" style={{ color: ACCENT }}>
              {open ? "Show fewer" : `Show all ${it.files.length} files`}
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap justify-end gap-2">
        <Act onClick={onPin} disabled={busy}>Keep forever</Act>
        {it.cat === "oversized" && it.rk ? (
          <Link to={`/title/${it.rk}`} className="grid min-h-9 place-items-center rounded-xl px-3 text-[12.5px] font-bold text-white" style={{ background: `linear-gradient(135deg, ${VIOLET}, ${ACCENT})` }}>Find a smaller version</Link>
        ) : null}
        {canAct && movable.length ? (
          <Act tone="main" disabled={busy} onClick={() => onHold(movable.map((f) => f.hid), full)}>
            Move to holding · {plural(movable.length, "file")}{it.bytes ? ` · ${bytes(it.bytes)}` : ""}
          </Act>
        ) : null}
      </div>
    </article>
  );
}

// ── the page ──────────────────────────────────────────────────────────────────
type Ask =
  | { kind: "hold"; what: string; plan: ApHoldResult; ids: string[] }
  | { kind: "restore"; rows: ApHeld[] }
  | { kind: "empty"; rows: ApHeld[] };

export default function StudioStorage() {
  const qc = useQueryClient();
  const [view, setView] = useState<View>("duplicates");
  const [drive, setDrive] = useState("");
  const [page, setPage] = useState(1);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [ask, setAsk] = useState<Ask | null>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  const st = useQuery({
    queryKey: ["autopilot", "status"], queryFn: autopilot.status,
    refetchInterval: (q) => ((q.state.data as ApStatus | undefined)?.scan.running ? 1500 : 60000),
  });
  const s = st.data;
  const running = !!s?.scan.running;
  const isCat = view !== "holding" && view !== "pins";
  const list = useQuery({
    queryKey: ["autopilot", "list", view, page, drive, s?.at],
    queryFn: () => autopilot.suggestions(view as ApCatId, page, drive),
    enabled: isCat && !!s?.scanned, placeholderData: (p) => p,
  });
  const held = useQuery({ queryKey: ["autopilot", "holding"], queryFn: autopilot.holding, enabled: !isCat });

  // A finished scan brings new lists.
  useEffect(() => { if (s?.at) { setPicked(new Set()); } }, [s?.at]);
  const reload = () => qc.invalidateQueries({ queryKey: ["autopilot"] });
  const go = (v: string) => { setView(v as View); setPage(1); setPicked(new Set()); setNote(null); };

  const cats: ApCategory[] = s?.categories ?? [];
  const cat = cats.find((c) => c.id === view);
  const options = useMemo(() => [
    ...cats.map((c) => ({ v: c.id, label: `${c.label} · ${c.count.toLocaleString()}${c.bytes ? ` · ${bytes(c.bytes)}` : ""}` })),
    { v: "holding", label: `In holding · ${(s?.holding.count ?? 0).toLocaleString()}${s?.holding.bytes ? ` · ${bytes(s.holding.bytes)}` : ""}` },
    { v: "pins", label: `Kept forever · ${(s?.pinned ?? 0).toLocaleString()}` },
  ], [cats, s?.holding.count, s?.holding.bytes, s?.pinned]);
  const driveOptions = useMemo(() => [{ v: "", label: "Every drive" }, ...(s?.drives ?? []).map((d) => ({ v: d.drive, label: `${d.drive} ${d.label}`.trim() }))], [s?.drives]);

  const items = list.data?.items ?? [];
  const pickedIds = items.filter((i) => picked.has(i.id)).flatMap((i) => i.files.filter((f) => f.role === "move").map((f) => f.hid));
  const pickable = items.filter((i) => i.cat !== "oversized" && i.files.some((f) => f.role === "move"));

  const startHold = async (ids: string[], what: string) => {
    if (!ids.length) return;
    setBusy(true); setNote(null);
    try {
      const plan = await autopilot.previewHold(ids);
      if (!plan.files) setNote({ ok: false, text: plan.error || plan.skipped?.[0]?.why || "Nothing here can be moved right now." });
      else setAsk({ kind: "hold", what, plan, ids });
    } catch { setNote({ ok: false, text: "The server didn't answer. Nothing was moved." }); }
    setBusy(false);
  };
  const confirm = async () => {
    if (!ask) return;
    const a = ask;
    setBusy(true);
    try {
      if (a.kind === "hold") {
        const r = await autopilot.hold(a.ids, { files: a.plan.files, bytes: a.plan.bytes });
        setNote(r.ok ? { ok: true, text: `Moved ${plural(r.moved ?? 0, "file")} (${bytes(r.movedBytes)}) to holding. Nothing was deleted; put them back from "In holding" at any time.${r.skipped?.length ? ` ${plural(r.skipped.length, "file")} left alone.` : ""}` }
          : { ok: false, text: r.error || "Nothing was moved." });
      } else if (a.kind === "restore") {
        const r = await autopilot.restore(a.rows.map((x) => x.id));
        setNote(r.ok ? { ok: true, text: `Put back ${plural(r.restored ?? 0, "file")}, exactly where ${r.restored === 1 ? "it was" : "they were"}.${r.notes?.length ? " " + r.notes.join(" ") : ""}` }
          : { ok: false, text: r.error || r.skipped?.[0]?.why || "Nothing was put back." });
      } else {
        const r = await autopilot.emptyHolding(a.rows.map((x) => x.id), typed);
        setNote(r.ok ? { ok: true, text: `Deleted ${plural(r.removed ?? 0, "file")} for good and freed ${bytes(r.freedBytes)}.` } : { ok: false, text: r.error || "Nothing was deleted." });
      }
    } catch { setNote({ ok: false, text: "The server didn't answer." }); }
    setAsk(null); setTyped(""); setPicked(new Set()); setBusy(false);
    reload();
  };
  const pin = async (it: ApItem) => {
    setBusy(true);
    const r = await autopilot.pin(it.pin, it.year ? `${it.title} (${it.year})` : it.title).catch(() => ({ ok: false }));
    setNote(r.ok ? { ok: true, text: `"${it.title}" is kept forever and won't be suggested again. Undo it under "Kept forever".` } : { ok: false, text: "Couldn't save that." });
    setBusy(false); reload();
  };
  const unpin = async (key: string, title: string) => { await autopilot.pin(key, title, false).catch(() => null); reload(); };

  const total = s?.totalBytes ?? 0;
  const dupes = cats.find((c) => c.id === "duplicates");
  const over = cats.find((c) => c.id === "oversized");
  const scanBtn = running
    ? <Act onClick={() => autopilot.stopScan().then(reload)}>Stop scan</Act>
    : <Act tone="main" onClick={() => autopilot.startScan().then(reload)}>{s?.scanned ? "Scan again" : "Scan now"}</Act>;

  /* Before the first scan there is nothing to filter or list, so the page is one calm card. */
  const fresh = !!s && !s.scanned && !running && !s.holding.count;

  return (
    <div className="flex w-full flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-display text-[19px] font-bold leading-tight tracking-tight sm:text-[21px]">Storage autopilot</h2>
          <p className="mt-1 text-[13px]" style={{ color: MUTED }}>
            Suggestions for what to clear. Nothing is ever deleted from here.
            {s?.at ? ` Last scan ${when(s.at)}.` : ""}
          </p>
        </div>
        {fresh ? null : <div className="flex items-center gap-2">{scanBtn}</div>}
      </header>

      {running ? (
        <div role="status" className="rounded-2xl px-4 py-3 text-[13px] ring-1 ring-white/[0.06]" style={{ background: "rgba(209,107,255,0.1)", color: "var(--color-fog-100)" }}>
          <div className="font-bold">Scanning… <span className="font-semibold" style={{ color: "var(--color-fog-300)" }}>{s?.scan.phase}</span></div>
          <div className="mt-0.5 text-[12px]" style={{ color: MUTED }}>
            {s?.scan.done ? `${s.scan.done.toLocaleString()}${s.scan.total ? ` of ${s.scan.total.toLocaleString()}` : " folders"} so far. ` : ""}
            It reads folder lists slowly so playback isn't disturbed, and changes nothing.
          </div>
        </div>
      ) : s?.scan.error ? (
        <div role="status" className="rounded-2xl px-4 py-2.5 text-[13px] font-semibold ring-1 ring-white/[0.06]" style={{ background: "rgba(255,93,108,0.1)", color: "#ff9a9a" }}>The last scan stopped: {s.scan.error}</div>
      ) : null}

      {fresh ? (
        <section className="relative overflow-hidden rounded-3xl px-5 py-9 text-center ring-1 ring-white/[0.08] sm:py-11" style={SURFACE}>
          <span aria-hidden className="pointer-events-none absolute left-1/2 top-0 h-40 w-72 -translate-x-1/2 -translate-y-1/2 rounded-full" style={{ background: ACCENT, opacity: 0.16, filter: "blur(56px)" }} />
          <div className="relative mx-auto max-w-[460px]">
            <div className="font-display text-[18px] font-bold leading-tight">See what could be cleared</div>
            <p className="mt-2 text-[13px] leading-relaxed" style={{ color: "var(--color-fog-300)" }}>
              A scan looks for duplicates, things nobody has played, and leftover junk. It takes a few minutes, only reads, and changes nothing.
            </p>
            <div className="mt-5 flex justify-center">{scanBtn}</div>
          </div>
        </section>
      ) : null}

      <section className={(fresh ? "hidden " : "") + "relative overflow-hidden rounded-3xl p-4 ring-1 ring-white/[0.08] sm:p-5"} style={SURFACE}>
        <span aria-hidden className="pointer-events-none absolute -right-10 -top-14 h-40 w-40 rounded-full" style={{ background: ACCENT, opacity: 0.16, filter: "blur(46px)" }} />
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:gap-6">
          <div className="min-w-0 lg:w-[300px] lg:shrink-0">
            <div className="text-[11px] font-bold uppercase tracking-[0.06em]" style={{ color: MUTED }}>You could clear</div>
            <div className="mt-1 font-display text-[40px] font-bold leading-none tracking-tight sm:text-[48px]">{s?.scanned ? bytes(total) : "–"}</div>
            <div className="mt-2 text-[12.5px] leading-relaxed" style={{ color: "var(--color-fog-300)" }}>
              {!s ? "Loading…" : !s.scanned ? "Nothing has been scanned yet. Press Scan now; it takes a few minutes and only reads." : (
                <>
                  Counted once per file, across duplicates, watched, never played and junk.
                  {dupes?.checkCount ? ` Up to ${bytes(dupes.checkBytes)} more in ${plural(dupes.checkCount, "duplicate")} that need your eye.` : ""}
                  {over?.count ? ` Replacing ${plural(over.count, "oversized title")} could save about ${bytes(over.bytes)} more.` : ""}
                </>
              )}
            </div>
            <div className="mt-2 text-[12px] leading-relaxed" style={{ color: MUTED }}>
              Moving to holding does not free space yet. It comes back when you empty holding.
              {s?.holding.count ? ` In holding now: ${plural(s.holding.count, "file")}, ${bytes(s.holding.bytes)}.` : ""}
            </div>
          </div>
          <div className="grid min-w-0 flex-1 grid-cols-1 gap-2 sm:grid-cols-2">
            {(s?.drives ?? []).map((d) => <DriveBar key={d.drive} d={d} />)}
            {s && s.scanned && !s.drives.length ? <div className="text-[13px]" style={{ color: MUTED }}>No drives were read.</div> : null}
          </div>
        </div>
        {s?.notes?.length ? (
          <ul className="mt-4 flex flex-col gap-1 border-t border-white/[0.06] pt-3 text-[12px] leading-snug" style={{ color: AMBER }}>
            {s.notes.map((n, i) => <li key={i} className="break-words">{n}</li>)}
          </ul>
        ) : null}
      </section>

      <div className={(fresh ? "hidden " : "") + "grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]"}>
        <Pick label="Show" value={view} onChange={go} options={options} />
        {isCat ? <Pick label="Drive" value={drive} onChange={(v) => { setDrive(v); setPage(1); setPicked(new Set()); }} options={driveOptions} /> : <span />}
      </div>

      {note ? (
        <div role="status" className="break-words rounded-2xl px-4 py-2.5 text-[13px] font-semibold ring-1 ring-white/[0.06]" style={note.ok ? { background: "rgba(56,211,159,0.1)", color: GREEN } : { background: "rgba(255,93,108,0.1)", color: "#ff9a9a" }}>{note.text}</div>
      ) : null}

      {!fresh && isCat && cat ? (
        <div className="rounded-2xl px-4 py-3 ring-1 ring-white/[0.06]" style={{ background: "rgba(255,255,255,0.03)" }}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-bold uppercase tracking-[0.06em]" style={{ color: MUTED }}>The rule</span>
            <Chip color={(CONF[cat.confidence] || CONF.info).color}>{(CONF[cat.confidence] || CONF.info).text}</Chip>
          </div>
          <p className="mt-1.5 text-[13px] leading-relaxed" style={{ color: "var(--color-fog-300)" }}>{cat.rule}</p>
          {cat.id === "watched" && s?.record ? (
            <p className="mt-1.5 text-[12.5px] leading-relaxed" style={{ color: AMBER }}>
              {s.record.since ? `The play record starts on ${dayOf(s.record.since)} (${s.record.days} days).` : "There is no play record yet."}
              {s.record.days < 365 ? " Nothing can have gone 12 months without a play until the record is that old, so this list stays short for now." : ""}
              {cat.waiting?.count ? ` ${plural(cat.waiting.count, "finished title")} (${bytes(cat.waiting.bytes)}) are waiting out the 12 months; the first is due ${dayOf(cat.waiting.first)}.` : ""}
              {s.record.household?.length ? ` Film watchers counted as the household: ${s.record.household.join(", ")}.` : ""}
            </p>
          ) : null}
          {cat.id === "never" && s?.record?.since ? (
            <p className="mt-1.5 text-[12.5px] leading-relaxed" style={{ color: AMBER }}>"Never" means no play since {dayOf(s.record.since)}, when the play record begins.</p>
          ) : null}
          {cat.id === "junk" && cat.kinds ? (
            <p className="mt-1.5 text-[12.5px]" style={{ color: MUTED }}>
              {[["zero", "0-byte file"], ["sample", "sample clip"], ["leftover", "download leftover"], ["emptyfolder", "empty folder"]]
                .filter(([k]) => cat.kinds?.[k]).map(([k, w]) => plural(cat.kinds![k], w)).join(" · ")}
            </p>
          ) : null}
        </div>
      ) : null}

      {fresh ? null : isCat ? (
        <section className="relative overflow-hidden rounded-3xl ring-1 ring-white/[0.08]" style={SURFACE} aria-busy={list.isFetching}>
          <div aria-hidden className="pointer-events-none absolute inset-x-6 top-0 h-px" style={{ background: "linear-gradient(90deg,transparent,rgba(255,255,255,0.2),transparent)" }} />
          {pickable.length ? (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] px-3.5 py-2.5 sm:px-5">
              <label className="flex cursor-pointer items-center gap-2 text-[12.5px] font-bold" style={{ color: "var(--color-fog-300)" }}>
                <input type="checkbox" className="h-5 w-5 rounded" style={{ accentColor: ACCENT }}
                  checked={pickable.every((i) => picked.has(i.id))}
                  onChange={(e) => setPicked(e.target.checked ? new Set(pickable.map((i) => i.id)) : new Set())} />
                Choose all {pickable.length} on this page
              </label>
              <Act tone="main" disabled={busy || !pickedIds.length} onClick={() => startHold(pickedIds, plural(picked.size, "chosen title"))}>
                Move chosen to holding{pickedIds.length ? ` · ${plural(pickedIds.length, "file")}` : ""}
              </Act>
            </div>
          ) : null}
          {!s?.scanned ? (
            <div className="px-6 py-14 text-center text-[13.5px]" style={{ color: MUTED }}>Scan first, and suggestions will appear here.</div>
          ) : list.isLoading ? (
            <div className="px-6 py-14 text-center text-[13.5px]" style={{ color: MUTED }}>Loading…</div>
          ) : list.isError ? (
            <div className="px-6 py-14 text-center text-[13.5px]" style={{ color: MUTED }}>The server didn't answer.</div>
          ) : !items.length ? (
            <div className="px-6 py-14 text-center">
              <div className="font-display text-[17px] font-bold">Nothing to suggest here</div>
              <div className="mx-auto mt-1 max-w-[420px] text-[13px]" style={{ color: MUTED }}>{drive ? `Nothing in this list is on ${drive}.` : "Nothing matches this rule right now."}</div>
            </div>
          ) : items.map((it) => (
            <ItemCard key={it.id} it={it} busy={busy} picked={picked.has(it.id)}
              onPick={() => setPicked((p) => { const n = new Set(p); if (n.has(it.id)) n.delete(it.id); else n.add(it.id); return n; })}
              onHold={startHold} onPin={() => pin(it)} />
          ))}
          {(list.data?.pages ?? 1) > 1 ? (
            <div className="flex items-center justify-between gap-2 border-t border-white/[0.06] px-3.5 py-3 sm:px-5">
              <Act disabled={page <= 1} onClick={() => { setPage(page - 1); setPicked(new Set()); }}>Previous</Act>
              <span className="text-[12.5px] font-bold" style={{ color: MUTED }}>Page {list.data?.page} of {list.data?.pages} · {(list.data?.total ?? 0).toLocaleString()} in all</span>
              <Act disabled={page >= (list.data?.pages ?? 1)} onClick={() => { setPage(page + 1); setPicked(new Set()); }}>Next</Act>
            </div>
          ) : null}
        </section>
      ) : view === "holding" ? (
        <section className="relative overflow-hidden rounded-3xl ring-1 ring-white/[0.08]" style={SURFACE}>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] px-3.5 py-3 sm:px-5">
            <div className="min-w-0 text-[13px] leading-snug" style={{ color: "var(--color-fog-300)" }}>
              <span className="font-bold" style={{ color: "var(--color-fog-100)" }}>{plural(held.data?.count ?? 0, "file")} in holding, {bytes(held.data?.bytes)}.</span>{" "}
              Each sits in a "{held.data?.holdDir ?? "_Marquee Holding"}" folder on its own drive and still takes up its space.
            </div>
            {held.data?.count ? <Act tone="danger" disabled={busy} onClick={() => { setTyped(""); setAsk({ kind: "empty", rows: held.data!.items }); }}>Empty holding…</Act> : null}
          </div>
          {!held.data?.items.length ? (
            <div className="px-6 py-14 text-center text-[13.5px]" style={{ color: MUTED }}>{held.isLoading ? "Loading…" : "Holding is empty."}</div>
          ) : held.data.items.map((r) => (
            <article key={r.id} className="flex flex-col gap-2 border-b border-white/[0.06] p-3.5 last:border-0 sm:flex-row sm:items-center sm:gap-4 sm:px-5">
              <div className="min-w-0 flex-1">
                <h3 className="break-words font-display text-[14.5px] font-bold leading-snug">{r.year ? `${r.title} (${r.year})` : r.title}</h3>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px]" style={{ color: MUTED }}>
                  <span className="font-bold" style={{ color: "var(--color-fog-100)" }}>{r.isDir ? "Folder" : bytes(r.size)}</span>
                  <span>{r.catLabel}</span><span>moved {when(r.at)}</span>
                </div>
                <div className="mt-1.5 text-[11px] font-bold uppercase tracking-[0.05em]" style={{ color: DIM }}>Goes back to</div>
                <PathLine path={r.src} />
                {r.arr.map((a, i) => <div key={i} className="mt-1 text-[12px]" style={{ color: AMBER }}>{a}; it will be told to monitor again.</div>)}
              </div>
              <div className="flex shrink-0 justify-end"><Act tone="main" disabled={busy} onClick={() => setAsk({ kind: "restore", rows: [r] })}>Put it back</Act></div>
            </article>
          ))}
        </section>
      ) : (
        <section className="relative overflow-hidden rounded-3xl ring-1 ring-white/[0.08]" style={SURFACE}>
          <div className="border-b border-white/[0.06] px-3.5 py-3 text-[13px] sm:px-5" style={{ color: "var(--color-fog-300)" }}>Titles marked "Keep forever" are never suggested.</div>
          {!held.data?.pins.length ? (
            <div className="px-6 py-14 text-center text-[13.5px]" style={{ color: MUTED }}>{held.isLoading ? "Loading…" : "Nothing is marked yet."}</div>
          ) : held.data.pins.map((p) => (
            <div key={p.key} className="flex items-center justify-between gap-3 border-b border-white/[0.06] px-3.5 py-3 last:border-0 sm:px-5">
              <div className="min-w-0 break-words text-[13.5px] font-bold">{p.title}</div>
              <Act onClick={() => unpin(p.key, p.title)}>Stop keeping</Act>
            </div>
          ))}
        </section>
      )}

      {ask?.kind === "hold" ? (
        <Dialog title={`Move ${plural(ask.plan.files, "file")} (${bytes(ask.plan.bytes)}) to holding?`} onClose={() => setAsk(null)}>
          <div className="mt-2 flex flex-col gap-2 text-[13.5px] leading-relaxed" style={{ color: "var(--color-fog-300)" }}>
            <p>This moves exactly <b style={{ color: "var(--color-fog-100)" }}>{plural(ask.plan.files, "file")}, {bytes(ask.plan.bytes)}</b>, for {ask.what}, into a "{ask.plan.holdDir}" folder (dated {ask.plan.date}) on the same drive.</p>
            <p><b style={{ color: GREEN }}>Nothing is deleted and it can be undone.</b> "Put it back" under "In holding" returns each file to exactly where it was. No space is freed until you empty holding.</p>
            {ask.plan.arr.length ? (
              <p style={{ color: AMBER }}>
                So they aren't downloaded again: {ask.plan.arr.map((a) => `${a.name} will stop monitoring ${plural(a.count, a.kind === "movie" ? "film" : a.kind === "series" ? "series" : "episode", a.kind === "series" ? "series" : undefined)}${a.titles.length ? ` (${a.titles.slice(0, 3).join(", ")}${a.titles.length > 3 ? "…" : ""})` : ""}`).join("; ")}. Putting them back turns that on again.
              </p>
            ) : null}
            {ask.plan.skipped.length ? (
              <div className="rounded-xl p-2.5 text-[12.5px] ring-1 ring-white/[0.06]" style={{ background: "rgba(255,255,255,0.03)" }}>
                <div className="font-bold" style={{ color: "var(--color-fog-100)" }}>{plural(ask.plan.skipped.length, "file")} will be left alone:</div>
                {ask.plan.skipped.slice(0, 4).map((k, i) => <div key={i} className="mt-1 break-all">{k.path ? `${k.path}: ` : ""}{k.why}</div>)}
              </div>
            ) : null}
          </div>
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Act onClick={() => setAsk(null)}>Cancel</Act>
            <Act tone="main" disabled={busy} onClick={confirm}>Move {plural(ask.plan.files, "file")} to holding</Act>
          </div>
        </Dialog>
      ) : null}

      {ask?.kind === "restore" ? (
        <Dialog title={`Put ${plural(ask.rows.length, "file")} back?`} onClose={() => setAsk(null)}>
          <div className="mt-2 flex flex-col gap-2 text-[13.5px] leading-relaxed" style={{ color: "var(--color-fog-300)" }}>
            <p>{plural(ask.rows.length, "file")}, {bytes(ask.rows.reduce((n, r) => n + r.size, 0))}, {ask.rows.length === 1 ? "goes" : "go"} back to exactly where {ask.rows.length === 1 ? "it was" : "they were"}:</p>
            {ask.rows.slice(0, 3).map((r) => <PathLine key={r.id} path={r.src} />)}
            <p>You can move {ask.rows.length === 1 ? "it" : "them"} to holding again later.</p>
          </div>
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Act onClick={() => setAsk(null)}>Cancel</Act>
            <Act tone="main" disabled={busy} onClick={confirm}>Put it back</Act>
          </div>
        </Dialog>
      ) : null}

      {ask?.kind === "empty" ? (
        <Dialog title={`Delete ${plural(ask.rows.length, "file")} for good?`} onClose={() => { setAsk(null); setTyped(""); }}>
          <div className="mt-2 flex flex-col gap-2 text-[13.5px] leading-relaxed" style={{ color: "var(--color-fog-300)" }}>
            <p>This deletes everything in holding: <b style={{ color: "var(--color-fog-100)" }}>{plural(ask.rows.length, "file")}, {bytes(ask.rows.reduce((n, r) => n + r.size, 0))}</b>.</p>
            <p><b style={{ color: RED }}>This is the one thing here that cannot be undone.</b> After it, "Put it back" no longer works for these files.</p>
            <label className="mt-1 flex flex-col gap-1.5 text-[12.5px] font-bold" style={{ color: "var(--color-fog-100)" }}>
              Type {s?.emptyPhrase ?? "DELETE FOREVER"} to go ahead
              <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false}
                className="h-11 rounded-xl px-3 font-mono text-[13px] outline-none ring-1 ring-white/15 focus:ring-white/35" style={{ background: "rgba(255,255,255,0.06)", color: "var(--color-fog-100)" }} />
            </label>
          </div>
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Act tone="main" onClick={() => { setAsk(null); setTyped(""); }}>Keep everything</Act>
            <Act tone="danger" disabled={busy || typed !== (s?.emptyPhrase ?? "DELETE FOREVER")} onClick={confirm}>Delete for good</Act>
          </div>
        </Dialog>
      ) : null}
    </div>
  );
}
