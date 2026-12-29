/* Studio → Library manager. The last things anyone opened Sonarr or Radarr for, in one place
   and across all four of them at once: what they are complaining about, what they did, which
   downloads are stuck, what they have blocked, and how every film and series is set up.

   Rules this screen keeps:
   · One dropdown chooses the view — no row of tabs.
   · Quality profiles are only ever chosen from the ones that already exist; none is made or edited.
   · A download that is a program dressed up as video is shown in red and can only be removed
     and blocked. It is never offered for import.
   · Nothing is deleted from the library here, and every action that changes something says
     exactly what it will do before it does it. */
import StudioTile from "../components/StudioTile";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { arrApi } from "../lib/arrdesk";
import type { ArrHealthInst, ArrInst, ArrMessage, ArrResult, ArrRoot, ArrStuck, ArrStuckFiles, ArrTestResult, ArrTitle, ArrEvent } from "../lib/arrdesk";
import Img from "../components/Img";

const ACCENT = "#8b6cff", GREEN = "#38d39f", AMBER = "#f2c14e", RED = "#ff5d6c", PINK = "#d16bff", BLUE = "#5bb4ff";
const MUTED = "var(--color-fog-500)", DIM = "var(--color-fog-700,#6a6a80)", TEXT = "var(--color-fog-100)", SOFT = "var(--color-fog-300)";
const SURFACE = { background: "linear-gradient(180deg, rgba(255,255,255,0.055), rgba(255,255,255,0.02))", boxShadow: "0 18px 48px -28px rgba(0,0,0,0.9)" };

export type ArrView = "health" | "history" | "stuck" | "blocklist" | "titles";
const INSTS: { v: ArrInst; label: string }[] = [
  { v: "radarr", label: "Radarr" }, { v: "radarr4k", label: "Radarr 4K" }, { v: "sonarr", label: "Sonarr" }, { v: "sonarr4k", label: "Sonarr 4K" },
];
const KINDS = [{ v: "all", label: "Everything" }, { v: "movie", label: "Films" }, { v: "tv", label: "Series" }];
const EVENTS = [
  { v: "all", label: "Any event" }, { v: "grabbed", label: "Grabbed" }, { v: "imported", label: "Imported" },
  { v: "failed", label: "Failed" }, { v: "upgraded", label: "Upgraded" }, { v: "deleted", label: "Deleted" },
  { v: "renamed", label: "Renamed" }, { v: "ignored", label: "Ignored" },
];
const EVENT_LOOK: Record<ArrEvent, { word: string; color: string }> = {
  grabbed: { word: "Grabbed", color: BLUE }, imported: { word: "Imported", color: GREEN }, failed: { word: "Failed", color: RED },
  upgraded: { word: "Upgraded", color: PINK }, deleted: { word: "Deleted", color: AMBER }, renamed: { word: "Renamed", color: MUTED },
  ignored: { word: "Ignored", color: MUTED }, other: { word: "Other", color: MUTED },
};

// ── words and numbers ─────────────────────────────────────────────────────────
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function day(iso?: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "" : `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}
function ago(iso?: string | null) {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  if (isNaN(t)) return "";
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  if (m < 60 * 36) return `${Math.round(m / 60)} h ago`;
  const d = Math.round(m / 1440);
  return d < 45 ? `${d} days ago` : day(iso);
}
function clock(iso?: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "" : `${day(iso)}, ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
function bytes(n?: number | null) {
  if (n == null) return "";
  if (n >= 1024 ** 4) return `${(n / 1024 ** 4).toFixed(n >= 10 * 1024 ** 4 ? 1 : 2)} TB`;
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(n >= 100 * 1024 ** 3 ? 0 : 1)} GB`;
  if (n >= 1024 ** 2) return `${Math.round(n / 1024 ** 2)} MB`;
  return n > 0 ? "under 1 MB" : "0 MB";
}
const plural = (n: number, one: string, many = one + "s") => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const appOf = (kind: string) => (kind === "movie" ? "Radarr" : "Sonarr");

// ── small pieces (same surfaces as the dashboard and Wanted) ──────────────────
function Pick({ value, onChange, options, label, disabled }: { value: string; onChange: (v: string) => void; options: { v: string; label: string }[]; label: string; disabled?: boolean }) {
  return (
    <label className="relative flex min-w-0 items-center">
      <span className="sr-only">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} disabled={disabled}
        className="h-10 w-full min-w-0 cursor-pointer appearance-none truncate rounded-xl pl-3 pr-8 text-[12.5px] font-bold outline-none ring-1 ring-white/10 transition hover:ring-white/25 focus-visible:ring-white/40 disabled:cursor-default disabled:opacity-50"
        style={{ background: "rgba(255,255,255,0.06)", color: TEXT }}>
        {options.map((o) => <option key={o.v} value={o.v} style={{ background: "#15151f", color: "#f6f6fb" }}>{o.label}</option>)}
      </select>
      <svg className="pointer-events-none absolute right-2.5" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--color-fog-500)" strokeWidth="2.6"><path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </label>
  );
}

function Act({ children, onClick, tone = "plain", disabled }: { children: ReactNode; onClick: () => void; tone?: "main" | "plain" | "quiet" | "danger"; disabled?: boolean }) {
  const style = tone === "main" ? { background: `linear-gradient(135deg, ${ACCENT}, ${PINK})`, color: "#fff" }
    : tone === "danger" ? { background: "rgba(255,93,108,0.14)", color: "#ff9aa3" }
      : tone === "plain" ? { background: "rgba(255,255,255,0.06)", color: TEXT }
        : { background: "transparent", color: MUTED };
  return (
    <button type="button" onClick={onClick} disabled={disabled}
      className={`h-10 max-w-full rounded-xl px-3.5 text-[12.5px] font-bold leading-tight transition disabled:opacity-50 ${tone === "main" ? "" : tone === "danger" ? "ring-1 ring-[#ff5d6c]/30 hover:ring-[#ff5d6c]/60" : "ring-1 ring-white/10 hover:ring-white/25"}`}
      style={style}>{children}</button>
  );
}

function Switch({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}
      className="relative h-6 w-11 shrink-0 rounded-full ring-1 ring-white/10 transition disabled:opacity-50"
      style={{ background: on ? PINK : "rgba(255,255,255,0.1)" }}>
      <span className="absolute top-0.5 h-5 w-5 rounded-full transition-all" style={{ left: on ? 22 : 2, background: "#f6f6fb" }} />
    </button>
  );
}

function Poster({ src, title }: { src: string | null; title: string }) {
  const [bad, setBad] = useState(false);
  return (
    <div className="h-[72px] w-12 shrink-0 overflow-hidden rounded-lg ring-1 ring-white/10" style={{ background: "rgba(255,255,255,0.05)" }}>
      {src && !bad ? <Img src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setBad(true)} className="h-full w-full object-cover" />
        : <div className="grid h-full w-full place-items-center text-[15px] font-bold" style={{ color: DIM }}>{(title.trim()[0] || "?").toUpperCase()}</div>}
    </div>
  );
}

function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <section className={`relative min-w-0 overflow-hidden rounded-3xl ring-1 ring-white/[0.08] ${className}`} style={SURFACE}>
      <div aria-hidden className="pointer-events-none absolute inset-x-6 top-0 h-px" style={{ background: "linear-gradient(90deg,transparent,rgba(255,255,255,0.2),transparent)" }} />
      {children}
    </section>
  );
}

const Num = StudioTile;

function Banner({ tone, children }: { tone: "red" | "amber" | "green"; children: ReactNode }) {
  const look = tone === "red" ? { background: "rgba(255,93,108,0.12)", color: "#ffa5ad" } : tone === "amber" ? { background: "rgba(242,193,78,0.1)", color: AMBER } : { background: "rgba(56,211,159,0.1)", color: GREEN };
  return <div role={tone === "red" ? "alert" : "status"} className="rounded-2xl px-4 py-3 text-[13px] font-semibold leading-relaxed ring-1 ring-white/[0.06]" style={look}>{children}</div>;
}

function Skeleton({ rows = 5 }: { rows?: number }) {
  return (
    <Card>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex animate-pulse items-center gap-3 border-b border-white/[0.05] p-3.5 last:border-0 sm:px-5">
          <div className="h-[72px] w-12 rounded-lg" style={{ background: "rgba(255,255,255,0.06)" }} />
          <div className="flex-1"><div className="h-3.5 w-1/2 rounded" style={{ background: "rgba(255,255,255,0.08)" }} /><div className="mt-2.5 h-3 w-1/3 rounded" style={{ background: "rgba(255,255,255,0.05)" }} /></div>
        </div>
      ))}
    </Card>
  );
}

function Problem({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <Card>
      <div className="flex flex-col items-center gap-3 px-6 py-14 text-center">
        <div className="text-[14px] font-bold">Couldn't load {what}</div>
        <div className="max-w-[360px] text-[13px]" style={{ color: MUTED }}>The server didn't answer. Sonarr or Radarr may be restarting.</div>
        <Act onClick={onRetry}>Try again</Act>
      </div>
    </Card>
  );
}

function Empty({ title, sub }: { title: string; sub: string }) {
  return (
    <Card>
      <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
        <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke={GREEN} strokeWidth="2"><circle cx="12" cy="12" r="9" /><path d="m8 12.5 2.8 2.8L16 9.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
        <div className="font-display text-[16px] font-bold">{title}</div>
        <div className="max-w-[420px] text-[13px]" style={{ color: MUTED }}>{sub}</div>
      </div>
    </Card>
  );
}

function Down({ list }: { list: { name: string }[] }) {
  if (!list.length) return null;
  return <Banner tone="amber">{list.map((d) => d.name).join(" and ")} {list.length === 1 ? "isn't" : "aren't"} answering, so {list.length === 1 ? "it is" : "they are"} left out for now.</Banner>;
}

function Pager({ page, pages, more, label, go }: { page: number; pages?: number; more: boolean; label?: string; go: (p: number) => void }) {
  if (page <= 1 && !more) return null;
  const to = (p: number) => { go(p); window.scrollTo({ top: 0 }); };
  return (
    <nav className="flex items-center justify-between gap-3" aria-label="Pages">
      <Act onClick={() => to(page - 1)} disabled={page <= 1}>Previous</Act>
      <span className="min-w-0 text-center text-[12.5px]" style={{ color: MUTED }}>Page {page}{pages ? ` of ${pages}` : ""}{label ? ` · ${label}` : ""}</span>
      <Act onClick={() => to(page + 1)} disabled={!more}>Next</Act>
    </nav>
  );
}

function Confirm({ title, body, yes, danger, onYes, onNo }: { title: string; body: ReactNode; yes: string; danger?: boolean; onYes: () => void; onNo: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onNo(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onNo]);
  return (
    <div className="fixed inset-0 z-[96] flex items-end justify-center p-3 sm:items-center" onClick={onNo} style={{ background: "var(--glass-scrim)", backdropFilter: "blur(8px)" }}>
      <div role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()} className="max-h-[86vh] w-full max-w-[480px] overflow-y-auto rounded-3xl p-5 ring-1 ring-white/12" style={{ background: "var(--glass-sheet)", backdropFilter: "var(--glass-blur)", WebkitBackdropFilter: "var(--glass-blur)", boxShadow: "0 30px 80px -30px rgba(0,0,0,0.9)" }}>
        <h3 className="break-words font-display text-[17px] font-bold leading-snug">{title}</h3>
        <div className="mt-2 break-words text-[13.5px] leading-relaxed" style={{ color: SOFT }}>{body}</div>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Act onClick={onNo}>Cancel</Act>
          <button type="button" autoFocus onClick={onYes} className="h-10 rounded-xl px-4 text-[12.5px] font-bold text-white"
            style={{ background: danger ? RED : `linear-gradient(135deg, ${ACCENT}, ${PINK})` }}>{yes}</button>
        </div>
      </div>
    </div>
  );
}

type Ask = { key: string; title: string; body: ReactNode; yes: string; danger?: boolean; run: () => Promise<ArrResult>; done: (r: ArrResult) => string; refresh: string[] };
type Ui = { busy: Set<string>; ask: (a: Ask) => void; act: (a: Pick<Ask, "key" | "run" | "done" | "refresh">) => Promise<void>; say: (ok: boolean, text: string) => void };
const B = ({ children }: { children: ReactNode }) => <b style={{ color: TEXT }}>{children}</b>;

// ── the page ──────────────────────────────────────────────────────────────────
export default function StudioArr({ initial = "health" }: { initial?: ArrView }) {
  const qc = useQueryClient();
  const [view, setView] = useState<ArrView>(initial);
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [asking, setAsking] = useState<Ask | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(null), 9000); return () => clearTimeout(t); }, [note]);

  const sum = useQuery({ queryKey: ["arr", "summary"], queryFn: arrApi.summary, staleTime: 30_000, refetchInterval: 60_000 });
  const s = sum.data;
  const views = [
    { v: "health", label: `Health${s?.problems ? ` — ${s.problems} to look at` : ""}` },
    { v: "history", label: "History" },
    { v: "stuck", label: `Stuck imports${s?.stuck ? ` — ${s.stuck}${s.fakes ? `, ${s.fakes} fake` : ""}` : ""}` },
    { v: "blocklist", label: "Blocklist" },
    { v: "titles", label: "Titles" },
  ];

  /* One action at a time per thing. The server drops its short-lived copies on every write,
     so re-reading afterwards shows what is really there. */
  const act: Ui["act"] = async ({ key, run, done, refresh }) => {
    setBusy((b) => new Set(b).add(key));
    try {
      const r = await run();
      setNote(r.ok ? { ok: true, text: done(r) } : { ok: false, text: r.error || "That didn't work." });
      if (r.ok) setTimeout(() => { for (const k of [...refresh, "summary"]) qc.invalidateQueries({ queryKey: ["arr", k] }); }, 900);
    } catch {
      setNote({ ok: false, text: "Couldn't reach the server. Nothing was changed." });
    } finally {
      setBusy((b) => { const n = new Set(b); n.delete(key); return n; });
    }
  };
  const ui: Ui = { busy, ask: setAsking, act, say: (ok, text) => setNote({ ok, text }) };
  const runAsk = () => { if (!asking) return; const a = asking; setAsking(null); act(a); };

  return (
    <div className="flex w-full flex-col gap-4">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <p className="mt-1 text-[13px]" style={{ color: MUTED }}>Health, history, stuck downloads, blocked releases and every title's settings — for all four at once.</p>
        </div>
        <div className="w-full sm:w-[280px] sm:shrink-0">
          <Pick label="What to look at" value={view} onChange={(v) => { setView(v as ArrView); window.scrollTo({ top: 0 }); }} options={views} />
        </div>
      </header>

      {s && s.alarms > 0 && view !== "health" ? (
        <Banner tone="red">Search sites are switched off in {plural(s.alarms, "app")} — nothing new will be found. <button type="button" className="underline" onClick={() => setView("health")}>See Health</button></Banner>
      ) : null}
      {note ? <Banner tone={note.ok ? "green" : "red"}>{note.text}</Banner> : null}

      {view === "health" ? <HealthView ui={ui} /> : null}
      {view === "history" ? <HistoryView /> : null}
      {view === "stuck" ? <StuckView ui={ui} /> : null}
      {view === "blocklist" ? <BlockView ui={ui} /> : null}
      {view === "titles" ? <TitlesView ui={ui} /> : null}

      {asking ? <Confirm title={asking.title} body={asking.body} yes={asking.yes} danger={asking.danger} onYes={runAsk} onNo={() => setAsking(null)} /> : null}
    </div>
  );
}

// ── 1. health ─────────────────────────────────────────────────────────────────
function HealthView({ ui }: { ui: Ui }) {
  const qc = useQueryClient();
  const { data, isLoading, isError, isFetching, refetch } = useQuery({ queryKey: ["arr", "health"], queryFn: () => arrApi.health(), staleTime: 30_000 });
  const [test, setTest] = useState<ArrTestResult | null>(null);
  const [testing, setTesting] = useState(false);

  const fresh = () => arrApi.health(true).then((d) => qc.setQueryData(["arr", "health"], d)).catch(() => refetch());
  const runTest = async () => {
    setTesting(true); setTest(null);
    try {
      const r = await arrApi.testIndexers("all");
      setTest(r);
      ui.say(!!r.ok && !r.failed, r.ok ? (r.failed ? `${plural(r.failed, "search site")} failed the test, ${r.passed} passed. Details are under each app.` : `All ${r.passed} search sites answered.`) : (r.error || "The test didn't run."));
      fresh();
    } catch { ui.say(false, "Couldn't reach the server. The test didn't run."); }
    setTesting(false);
  };

  if (isLoading) return <Skeleton rows={4} />;
  if (isError || !data?.ok) return <Problem what="the health check" onRetry={() => refetch()} />;
  const c = data.counts;
  const alarms = data.instances.filter((i) => i.alarm);
  const live = data.instances.filter((i) => i.error !== "not set up");
  const allGood = c.problems === 0 && c.indexersFailing === 0 && c.lowDrives === 0;
  return (
    <>
      {alarms.map((i) => <Banner key={i.id} tone="red"><span className="text-[14px] font-bold">{i.alarm}</span><br />Fix: open Prowlarr's Settings → Apps and run "Sync app indexers", then press "Test all search sites" here.</Banner>)}

      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        <Num n={c.problems} label="Things to look at" color={c.problems ? RED : GREEN} sub={c.down ? `${plural(c.down, "app")} not answering` : c.updates ? `${plural(c.updates, "update")} available` : undefined} />
        <Num n={c.indexersFailing + c.indexersOff} label="Search sites off or failing" color={c.indexersFailing ? AMBER : BLUE} sub={`${c.indexersFailing} failing · ${c.indexersOff} switched off`} />
        <Num n={c.lowDrives} label="Drives nearly full" color={c.lowDrives ? AMBER : GREEN} />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-[12.5px]" style={{ color: MUTED }}>{allGood ? "Nothing needs you right now." : "Most serious first."} Checked {ago(new Date(data.built * 1000).toISOString())}.</div>
        <div className="flex flex-wrap gap-2">
          <Act onClick={fresh} disabled={isFetching}>{isFetching ? "Checking…" : "Check again"}</Act>
          <Act tone="main" onClick={runTest} disabled={testing}>{testing ? "Testing, up to a minute…" : "Test all search sites"}</Act>
        </div>
      </div>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        {live.map((i) => <InstanceCard key={i.id} i={i} test={test?.instances?.find((t) => t.id === i.id)} />)}
      </div>

      {data.prowlarr ? (
        <Card className="p-4 sm:p-5">
          <CardHead name="Prowlarr" sub="Hands the search sites to all four" version={data.prowlarr.version} up={data.prowlarr.up} />
          {!data.prowlarr.up ? <p className="mt-3 text-[13px]" style={{ color: "#ffa5ad" }}>Prowlarr isn't answering ({data.prowlarr.error}). When and why a site started failing can't be shown until it is back.</p> : (
            <>
              <Messages list={data.prowlarr.messages} />
              <Sub>Search sites</Sub>
              <SiteList sites={data.prowlarr.indexers.map((x) => ({ ...x, last: x.last }))} />
            </>
          )}
        </Card>
      ) : null}
    </>
  );
}

const Sub = ({ children }: { children: ReactNode }) => <div className="mt-4 text-[11px] font-bold uppercase tracking-[0.06em]" style={{ color: MUTED }}>{children}</div>;

/* Search sites, quietly. A site that is failing, was just tested, or is switched off here while
   Prowlarr has it on gets its own line with the reason. Everything that simply works is a row of
   small green-dotted names, and the ones switched off on purpose are one muted line. */
type Site = { id?: number | string; name: string; state: "ok" | "off" | "failing"; kind?: string; since?: string | null; until?: string | null; last?: string | null; note?: string | null; drift?: boolean; test?: { ok: boolean; error?: string | null } };
function SiteList({ sites }: { sites: Site[] }) {
  if (!sites.length) return <p className="mt-2 text-[13px]" style={{ color: "#ffa5ad" }}>None.</p>;
  const loud = sites.filter((x) => x.state === "failing" || x.drift || (x.test && !x.test.ok));
  const rest = sites.filter((x) => !loud.includes(x));
  const working = rest.filter((x) => x.state === "ok");
  const off = rest.filter((x) => x.state === "off");
  return (
    <div className="mt-2 flex flex-col gap-2.5">
      {loud.length ? (
        <ul className="flex flex-col gap-1.5">
          {loud.map((x) => (
            <li key={x.id ?? x.name} className="rounded-xl px-3 py-2 text-[13px] leading-snug ring-1 ring-white/[0.06]" style={{ background: x.state === "failing" || (x.test && !x.test.ok) ? "rgba(255,93,108,0.08)" : "rgba(242,193,78,0.07)" }}>
              <span className="font-bold">{x.name}</span> <StateWord state={x.state} />
              {x.test ? <span className="text-[12px] font-bold" style={{ color: x.test.ok ? GREEN : RED }}> · Test {x.test.ok ? "passed" : "failed"}</span> : null}
              {x.state === "failing" ? <div className="mt-0.5 text-[12px]" style={{ color: MUTED }}>Failing since {day(x.since ?? null)}{x.last ? `; last tried ${ago(x.last)}` : ""}{x.until ? `; next try ${clock(x.until)}` : ""}.</div> : null}
              {x.note ? <div className="mt-0.5 text-[12px]" style={{ color: x.drift ? AMBER : DIM }}>{x.note}</div> : null}
              {x.test && !x.test.ok && x.test.error ? <div className="mt-0.5 break-words text-[12px]" style={{ color: "#ffa5ad" }}>{x.test.error}</div> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {working.length ? (
        <ul className="flex flex-wrap gap-1.5" aria-label="Working">
          {working.map((x) => (
            <li key={x.id ?? x.name} title={x.kind ? `${x.kind} · working` : "Working"} className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-semibold ring-1 ring-white/[0.07]" style={{ background: "rgba(255,255,255,0.04)" }}>
              <span aria-hidden className="h-1.5 w-1.5 rounded-full" style={{ background: x.test ? (x.test.ok ? GREEN : RED) : GREEN }} />
              {x.name}{x.test?.ok ? <span className="sr-only"> — test passed</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {off.length ? <p className="text-[12px] leading-snug" style={{ color: DIM }}>Switched off on purpose: {off.map((x) => x.name).join(", ")}.</p> : null}
    </div>
  );
}

function StateWord({ state }: { state: "ok" | "off" | "failing" }) {
  const look = state === "ok" ? { c: GREEN, w: "Working" } : state === "failing" ? { c: RED, w: "Failing" } : { c: MUTED, w: "Switched off" };
  return <span className="text-[12px] font-bold" style={{ color: look.c }}>· {look.w}</span>;
}

function CardHead({ name, sub, version, up, update }: { name: string; sub: string; version: string | null; up: boolean; update?: { version: string } | null }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
      <div className="min-w-0">
        <h2 className="font-display text-[17px] font-bold leading-tight">{name}</h2>
        <div className="mt-0.5 text-[12px]" style={{ color: MUTED }}>{sub}</div>
      </div>
      <div className="text-right text-[12px] leading-snug" style={{ color: MUTED }}>
        <div><span className="mr-1.5 inline-block h-2 w-2 rounded-full align-middle" style={{ background: up ? GREEN : RED }} />{up ? "Running" : "Not answering"}{version ? ` · v${version}` : ""}</div>
        {update ? <div style={{ color: BLUE }}>Update available: v{update.version}</div> : up && version ? <div>Up to date</div> : null}
      </div>
    </div>
  );
}

function Messages({ list }: { list: ArrMessage[] }) {
  if (!list.length) return <p className="mt-3 text-[13px]" style={{ color: GREEN }}>No complaints.</p>;
  return (
    <ul className="mt-3 flex flex-col gap-2">
      {list.map((m, n) => (
        <li key={n} className="flex gap-2.5 rounded-2xl p-3 text-[13px] leading-relaxed ring-1 ring-white/[0.06]" style={{ background: m.level === "error" ? "rgba(255,93,108,0.08)" : "rgba(242,193,78,0.07)" }}>
          <span aria-hidden className="mt-[7px] h-2 w-2 shrink-0 rounded-full" style={{ background: m.level === "error" ? RED : AMBER }} />
          <div className="min-w-0 break-words">
            <span className="sr-only">{m.level === "error" ? "Problem: " : "Warning: "}</span>{m.text}
            {m.detail && m.detail !== m.text ? <div className="mt-1 text-[12px]" style={{ color: DIM }}>{m.detail}</div> : null}
          </div>
        </li>
      ))}
    </ul>
  );
}

function RootRow({ r }: { r: ArrRoot }) {
  const used = r.total && r.free != null ? Math.min(1, Math.max(0, 1 - r.free / r.total)) : null;
  const color = !r.accessible ? RED : r.low ? AMBER : GREEN;
  return (
    <li className="border-b border-white/[0.05] py-2 last:border-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-[13px]">
        <span className="min-w-0 break-all font-semibold">{r.path}</span>
        <span className="text-[12px]" style={{ color: r.accessible && !r.low ? MUTED : color }}>
          {!r.accessible ? "Can't be reached" : r.free == null ? "Free space unknown" : `${bytes(r.free)} free${r.total ? ` of ${bytes(r.total)}` : ""}${r.low ? " — nearly full" : ""}`}
        </span>
      </div>
      {used != null ? <div className="mt-1.5 h-1.5 overflow-hidden rounded-full" style={{ background: "rgba(255,255,255,0.08)" }} aria-hidden><div className="h-full rounded-full" style={{ width: `${Math.max(2, used * 100)}%`, background: color }} /></div> : null}
    </li>
  );
}

function InstanceCard({ i, test }: { i: ArrHealthInst; test?: NonNullable<ArrTestResult["instances"]>[number] }) {
  const [allRoots, setAllRoots] = useState(false);
  const roots = allRoots ? i.roots : [...i.roots].sort((a, b) => Number(b.low || !b.accessible) - Number(a.low || !a.accessible)).slice(0, 4);
  const tested = new Map((test?.results ?? []).map((r) => [r.id, r]));
  return (
    <Card className="p-4 sm:p-5">
      <CardHead name={i.name} sub={i.kind === "movie" ? "Films" : "Series"} version={i.version} up={i.up} update={i.update} />
      {!i.up ? <p className="mt-3 text-[13px] leading-relaxed" style={{ color: "#ffa5ad" }}>{i.name} isn't answering ({i.error}). It may be restarting; if this stays, the service has stopped on the server.</p> : (
        <>
          {i.alarm ? <div className="mt-3 rounded-2xl p-3 text-[13px] font-bold leading-relaxed" style={{ background: "rgba(255,93,108,0.14)", color: "#ffa5ad" }}>{i.alarm}</div> : null}
          <Messages list={i.messages} />

          <Sub>Search sites — {i.indexerCounts.on} of {i.indexerCounts.total} switched on{i.indexerCounts.failing ? `, ${i.indexerCounts.failing} failing` : ""}</Sub>
          {test?.error ? <p className="mt-2 text-[12.5px]" style={{ color: "#ffa5ad" }}>The test didn't run here: {test.error}.</p> : null}
          <SiteList sites={i.indexers.map((x) => ({ ...x, kind: x.protocol === "usenet" ? "usenet" : "torrents", test: tested.get(x.id) }))} />

          <Sub>Library folders</Sub>
          <ul className="mt-1">{roots.map((r) => <RootRow key={r.path} r={r} />)}</ul>
          {i.roots.length === 0 ? <p className="mt-1 text-[13px]" style={{ color: MUTED }}>None set up.</p> : null}
          {i.roots.length > roots.length ? <div className="mt-2"><Act onClick={() => setAllRoots(true)}>Show all {i.roots.length} folders</Act></div> : null}
        </>
      )}
    </Card>
  );
}

// ── 2. history ────────────────────────────────────────────────────────────────
function HistoryView() {
  const [kind, setKind] = useState("all");
  const [event, setEvent] = useState("all");
  const [inst, setInst] = useState("all");
  const [page, setPage] = useState(1);
  const pick = (set: (v: string) => void) => (v: string) => { set(v); setPage(1); };
  const { data, isLoading, isError, isFetching, refetch } = useQuery({
    queryKey: ["arr", "history", kind, event, inst, page],
    queryFn: () => arrApi.history({ kind, event, inst, page }),
    placeholderData: (prev) => prev, staleTime: 30_000,
  });
  const insts = [{ v: "all", label: "All four" }, ...INSTS.filter((i) => kind === "all" || (kind === "movie") === i.v.startsWith("radarr"))];
  return (
    <>
      <div className="grid grid-cols-1 gap-2 min-[380px]:grid-cols-3">
        <Pick label="Kind" value={kind} onChange={(v) => { setKind(v); setInst("all"); setPage(1); }} options={KINDS} />
        <Pick label="What happened" value={event} onChange={pick(setEvent)} options={EVENTS} />
        <Pick label="Which app" value={inst} onChange={pick(setInst)} options={insts} />
      </div>
      {data ? <Down list={data.down} /> : null}
      {isLoading ? <Skeleton /> : isError || !data?.ok ? <Problem what="the history" onRetry={() => refetch()} /> : data.items.length === 0 ? (
        <Empty title="Nothing here" sub={page > 1 ? "That's the end of what Sonarr and Radarr remember." : "Nothing matches these filters."} />
      ) : (
        <Card>
          <ul style={{ opacity: isFetching && data.page !== page ? 0.6 : 1 }} aria-busy={isFetching}>
            {data.items.map((r) => {
              const look = EVENT_LOOK[r.event] ?? EVENT_LOOK.other;
              const meta = [r.quality, r.size ? bytes(r.size) : "", r.indexer ? `from ${r.indexer}` : "", r.client ? `via ${r.client}` : ""].filter(Boolean).join(" · ");
              return (
                <li key={r.key} className="flex items-start gap-3 border-b border-white/[0.05] p-3.5 last:border-0 sm:px-5">
                  <Poster src={r.poster} title={r.title} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                      <div className="min-w-0 break-words text-[14.5px] font-bold leading-snug">{r.title}{r.sub ? <span className="font-semibold" style={{ color: SOFT }}> · {r.sub}</span> : null}</div>
                      <div className="shrink-0 text-[11.5px]" style={{ color: DIM }} title={clock(r.date)}>{ago(r.date)}</div>
                    </div>
                    <div className="mt-1 text-[12.5px] leading-snug" style={{ color: MUTED }}>
                      <span className="font-bold" style={{ color: look.color }}>{look.word}</span>{r.why ? <> — <span style={{ color: SOFT }}>{r.why}</span></> : null}
                    </div>
                    <div className="mt-1 break-all text-[12px] leading-snug" style={{ color: MUTED }}>{r.release}</div>
                    <div className="mt-0.5 text-[11.5px]" style={{ color: DIM }}>{r.instName}{meta ? ` · ${meta}` : ""}</div>
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
      {data?.ok ? <Pager page={data.page} more={data.more} go={setPage} label={data.total != null ? `${data.total.toLocaleString()} in all` : undefined} /> : null}
      {data?.ok && data.deeper ? <p className="text-center text-[12px]" style={{ color: DIM }}>That is as far back as this view reaches. Narrow it with the filters above to see older entries.</p> : null}
    </>
  );
}

// ── 3. stuck imports ──────────────────────────────────────────────────────────
function StuckView({ ui }: { ui: Ui }) {
  const qc = useQueryClient();
  const { data, isLoading, isError, isFetching, refetch } = useQuery({ queryKey: ["arr", "stuck"], queryFn: () => arrApi.stuck(), staleTime: 20_000, refetchInterval: 60_000 });
  const [looking, setLooking] = useState<string | null>(null);
  const fresh = () => arrApi.stuck(true).then((d) => qc.setQueryData(["arr", "stuck"], d)).catch(() => refetch());

  const what = (r: ArrStuck) => r.title ? `${r.title}${r.episodes.length ? ` ${r.episodes.length > 3 ? `${r.episodes[0]}–${r.episodes[r.episodes.length - 1]}` : r.episodes.join(", ")}` : ""}` : "this download";

  const remove = (r: ArrStuck) => {
    const app = `${appOf(r.kind)}${r.inst.endsWith("4k") ? " 4K" : ""}`;
    const again = r.titleId
      ? (r.kind === "movie" ? <>Then {app} searches for another copy of <B>{r.title}</B> (unless the film isn't out to own yet).</> : <>Then {app} searches for another copy of {r.episodes.length ? <B>{plural(r.episodes.length, "episode")}</B> : "it"}.</>)
      : <>{app} never worked out which {r.kind === "movie" ? "film" : "show"} this was, so no new search can be started.</>;
    ui.ask({
      key: r.key, danger: true, refresh: ["stuck", "blocklist", "history"],
      title: r.fake ? "Remove this fake file and block it?" : `Remove and block ${what(r)}?`,
      yes: r.titleId ? "Remove, block and search again" : "Remove and block",
      body: (
        <>
          <p className="break-all rounded-xl p-2.5 text-[12.5px]" style={{ background: "rgba(255,255,255,0.05)", color: TEXT }}>{r.release}</p>
          <p className="mt-3">This takes it out of the queue, <B>deletes the downloaded files</B> from {r.client || "the download app"}{r.folder ? <> (<span className="break-all">{r.folder}</span>)</> : null}, and blocks this exact release so it is never grabbed again.</p>
          <p className="mt-2">{again}</p>
          <p className="mt-2">Nothing in your library is touched.</p>
        </>
      ),
      run: () => arrApi.stuckRemove(r.inst, r.ref),
      done: (x) => `Removed and blocked.${x.searching ? ` Searching again for ${r.kind === "movie" ? "the film" : plural(x.searching, "episode")}.` : ""}${x.note ? ` ${x.note}` : ""}`,
    });
  };

  const importAnyway = async (r: ArrStuck) => {
    setLooking(r.key);
    let f: ArrStuckFiles;
    try { f = await arrApi.stuckFiles(r.inst, r.ref); } catch { ui.say(false, "Couldn't reach the server."); setLooking(null); return; }
    setLooking(null);
    if (!f.ok) { ui.say(false, f.error || "The files couldn't be listed."); return; }
    const files = f.files ?? [];
    const good = files.filter((x) => x.ok);
    if (!good.length) {
      ui.say(false, files.length === 0 ? "There are no files left in this download to import. Remove and block it to look for another."
        : f.known ? `${appOf(r.kind)} couldn't match any of the ${plural(files.length, "file")} to ${r.kind === "movie" ? "the film" : "an episode"}. Remove and block it to look for another.`
          : `${appOf(r.kind)} doesn't know which ${r.kind === "movie" ? "film" : "show"} this is, so it can't be imported. If the ${r.kind === "movie" ? "film" : "show"} isn't in your library yet, add it in Discover and this will import by itself; otherwise remove and block it.`);
      return;
    }
    const skipped = files.length - good.length;
    ui.ask({
      key: r.key, refresh: ["stuck", "history", "titles"],
      title: `Import ${plural(good.length, "file")} anyway?`, yes: `Import ${plural(good.length, "file")}`,
      body: (
        <>
          <p>{appOf(r.kind)} held this back: {r.reasons[0]} Importing anyway moves {good.length === 1 ? "this file" : "these files"} into your library{good.some((x) => x.notes.length) ? <>, <B>replacing the copy you have</B> where there is one</> : null}.</p>
          <ul className="mt-3 flex flex-col gap-1.5">
            {good.slice(0, 12).map((x) => (
              <li key={x.name} className="rounded-xl p-2.5 text-[12.5px] leading-snug" style={{ background: "rgba(255,255,255,0.05)" }}>
                <div style={{ color: TEXT }}><B>{x.to}</B>{x.quality ? ` · ${x.quality}` : ""} · {bytes(x.size)}</div>
                <div className="break-all" style={{ color: MUTED }}>{x.name}</div>
                {x.notes.map((n) => <div key={n} style={{ color: AMBER }}>{n}</div>)}
              </li>
            ))}
          </ul>
          {good.length > 12 ? <p className="mt-2">…and {good.length - 12} more.</p> : null}
          {skipped ? <p className="mt-2">{plural(skipped, "other file")} will be left alone{f.fakes ? <> — <span style={{ color: "#ffa5ad" }}>{plural(f.fakes, "is a program", "are programs")}, not video</span></> : " (not matched to anything)"}.</p> : null}
        </>
      ),
      run: () => arrApi.stuckImport(r.inst, r.ref),
      done: (x) => `Importing ${plural(x.imported ?? good.length, "file")}. It can take a minute to show up.`,
    });
  };

  if (isLoading) return <Skeleton rows={3} />;
  if (isError || !data?.ok) return <Problem what="the stuck downloads" onRetry={() => refetch()} />;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-[12.5px]" style={{ color: MUTED }}>{data.total ? `${plural(data.total, "download")} finished but didn't make it into the library.` : "Downloads that finish but won't import show up here."}</div>
        <Act onClick={fresh} disabled={isFetching}>{isFetching ? "Checking…" : "Check again"}</Act>
      </div>
      <Down list={data.down} />
      {data.fakes ? <Banner tone="red">{plural(data.fakes, "download is a fake", "downloads are fakes")} — a program dressed up as video. Don't open {data.fakes === 1 ? "it" : "them"}. Remove and block {data.fakes === 1 ? "it" : "them"} below.</Banner> : null}
      {data.items.length === 0 ? <Empty title="Nothing is stuck" sub="Every finished download has been imported." /> : (
        <div className="flex flex-col gap-3">
          {data.items.map((r) => {
            const b = ui.busy.has(r.key) || looking === r.key;
            return (
              <Card key={r.key} className="p-4 sm:p-5">
                <div className="flex items-start gap-3">
                  <Poster src={r.poster} title={r.title || r.release} />
                  <div className="min-w-0 flex-1">
                    <div className="break-words text-[15px] font-bold leading-snug">
                      {r.title ? <>{r.title}{r.year ? <span className="font-semibold" style={{ color: MUTED }}> ({r.year})</span> : null}</> : <span style={{ color: AMBER }}>{r.kind === "movie" ? "Unknown film" : "Unknown show"}</span>}
                      {r.episodes.length ? <span className="font-semibold" style={{ color: SOFT }}> · {r.episodes.length > 4 ? `${r.episodes[0]} – ${r.episodes[r.episodes.length - 1]} (${r.episodes.length} episodes)` : r.episodes.join(", ")}</span> : null}
                    </div>
                    <div className="mt-1 break-all text-[12.5px] leading-snug" style={{ color: MUTED }}>{r.release}</div>
                    <div className="mt-1 text-[11.5px]" style={{ color: DIM }}>
                      {[r.instName, r.client, r.indexer ? `from ${r.indexer}` : "", r.size ? bytes(r.size) : "", r.added ? `grabbed ${ago(r.added)}` : ""].filter(Boolean).join(" · ")}
                    </div>
                  </div>
                </div>

                {r.fake ? (
                  <div className="mt-3 rounded-2xl p-3 ring-1 ring-[#ff5d6c]/40" style={{ background: "rgba(255,93,108,0.14)" }}>
                    <div className="text-[14px] font-bold" style={{ color: "#ff8c96" }}>Fake file — not video</div>
                    <div className="mt-1 text-[12.5px] leading-relaxed" style={{ color: "#ffb9bf" }}>This download is a program pretending to be {r.kind === "movie" ? "a film" : "an episode"}. It will not be imported. Don't open it.</div>
                    {r.fakeFiles.map((f) => <div key={f} className="mt-1 break-all text-[12px] font-semibold" style={{ color: "#ff8c96" }}>{f}</div>)}
                  </div>
                ) : (
                  <ul className="mt-3 flex flex-col gap-1.5">
                    {r.reasons.map((x) => (
                      <li key={x} className="flex gap-2.5 text-[13px] leading-relaxed">
                        <span aria-hidden className="mt-[7px] h-2 w-2 shrink-0 rounded-full" style={{ background: r.level === "error" ? RED : AMBER }} />
                        <span className="min-w-0 break-words" style={{ color: SOFT }}>{x}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {!r.fake && !r.titleId ? <p className="mt-2 text-[12.5px] leading-relaxed" style={{ color: MUTED }}>If this {r.kind === "movie" ? "film" : "show"} isn't in your library yet, add it in Discover and the download will import by itself.</p> : null}

                <div className="mt-4 flex flex-wrap gap-2">
                  {r.canTryImport ? <Act tone="main" onClick={() => importAnyway(r)} disabled={b}>{looking === r.key ? "Checking the files…" : "Import anyway"}</Act> : null}
                  <Act tone="danger" onClick={() => remove(r)} disabled={b}>{ui.busy.has(r.key) ? "Working…" : r.titleId ? "Remove and block, find another" : "Remove and block"}</Act>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}

// ── 4. blocklist ──────────────────────────────────────────────────────────────
function BlockView({ ui }: { ui: Ui }) {
  const [inst, setInst] = useState("");
  const [page, setPage] = useState(1);
  const { data, isLoading, isError, isFetching, refetch } = useQuery({
    queryKey: ["arr", "blocklist", inst, page], queryFn: () => arrApi.blocklist({ inst, page }),
    placeholderData: (prev) => prev, staleTime: 30_000,
  });
  if (isLoading) return <Skeleton />;
  if (isError || !data) return <Problem what="the blocklist" onRetry={() => refetch()} />;
  const options = data.counts.map((c) => ({ v: c.id as string, label: c.error ? `${c.name} — not answering` : `${c.name} — ${c.total.toLocaleString()} blocked` }));
  const items = data.items ?? [];
  return (
    <>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="w-full sm:w-[280px]"><Pick label="Which app" value={data.inst ?? inst} onChange={(v) => { setInst(v); setPage(1); }} options={options} /></div>
        <div className="text-[12.5px]" style={{ color: MUTED }}>A blocked release is never grabbed again. Un-block one to give it another chance.</div>
      </div>
      {!data.ok ? <Banner tone="red">{data.error}</Banner> : items.length === 0 ? <Empty title="Nothing blocked" sub={`${data.instName} hasn't blocked any release.`} /> : (
        <Card>
          <ul style={{ opacity: isFetching && data.page !== page ? 0.6 : 1 }} aria-busy={isFetching}>
            {items.map((r) => (
              <li key={r.key} className="flex flex-col gap-3 border-b border-white/[0.05] p-3.5 last:border-0 sm:flex-row sm:items-center sm:px-5">
                <div className="min-w-0 flex-1">
                  <div className="break-words text-[14.5px] font-bold leading-snug">{r.title}{r.year ? <span className="font-semibold" style={{ color: MUTED }}> ({r.year})</span> : null}</div>
                  <div className="mt-1 break-all text-[12.5px] leading-snug" style={{ color: MUTED }}>{r.release}</div>
                  {r.why ? <div className="mt-1 break-words text-[12.5px] leading-snug" style={{ color: SOFT }}>{r.why}</div> : null}
                  <div className="mt-1 text-[11.5px]" style={{ color: DIM }}>{[`blocked ${ago(r.date)}`, r.quality, r.indexer ? `from ${r.indexer}` : "", r.protocol === "usenet" ? "usenet" : r.protocol === "torrent" ? "torrent" : ""].filter(Boolean).join(" · ")}</div>
                </div>
                <div className="sm:shrink-0">
                  <Act disabled={ui.busy.has(r.key)} onClick={() => ui.ask({
                    key: r.key, refresh: ["blocklist"], title: `Un-block this release of ${r.title}?`, yes: "Un-block",
                    body: <><p className="break-all rounded-xl p-2.5 text-[12.5px]" style={{ background: "rgba(255,255,255,0.05)", color: TEXT }}>{r.release}</p><p className="mt-3">{r.instName} will be allowed to grab it again the next time it searches. Nothing is downloaded right now.</p></>,
                    run: () => arrApi.blocklistRemove(r.inst, r.id), done: () => `Un-blocked. ${r.instName} can grab that release again.`,
                  })}>{ui.busy.has(r.key) ? "Working…" : "Un-block"}</Act>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {data.ok ? <Pager page={data.page ?? 1} pages={data.pages} more={(data.page ?? 1) < (data.pages ?? 1)} go={setPage} label={`${(data.total ?? 0).toLocaleString()} blocked`} /> : null}
    </>
  );
}

// ── 5. titles ─────────────────────────────────────────────────────────────────
const SHOWS = [{ v: "all", label: "All titles" }, { v: "monitored", label: "Being watched for" }, { v: "unmonitored", label: "Not watched for" }, { v: "nofile", label: "Nothing on disk" }];
const SORTS = [{ v: "title", label: "Title A–Z" }, { v: "size", label: "Largest first" }, { v: "added", label: "Recently added" }];

function TitlesView({ ui }: { ui: Ui }) {
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("all");
  const [show, setShow] = useState("all");
  const [sort, setSort] = useState("title");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<Set<string>>(new Set());
  useEffect(() => { const t = setTimeout(() => { setQ(text.trim()); setPage(1); }, 300); return () => clearTimeout(t); }, [text]);
  const pick = (set: (v: string) => void) => (v: string) => { set(v); setPage(1); };
  const { data, isLoading, isError, isFetching, refetch } = useQuery({
    queryKey: ["arr", "titles", q, kind, show, sort, page], queryFn: () => arrApi.titles({ q, kind, show, sort, page }),
    placeholderData: (prev) => prev, staleTime: 30_000,
  });
  const app = (r: ArrTitle) => r.instName;

  const setProfile = (r: ArrTitle, pid: number) => {
    const to = (data?.profiles[r.inst] ?? []).find((p) => p.id === pid);
    if (!to || pid === r.profileId) return;
    ui.ask({
      key: r.key, refresh: ["titles"], title: `Change the quality profile of ${r.title}?`, yes: `Change to ${to.name}`,
      body: <><p>From <B>{r.profileName}</B> to <B>{to.name}</B>, in {app(r)}.</p><p className="mt-2">Nothing is downloaded or deleted now. From here on {app(r)} judges new releases of this {r.kind === "movie" ? "film" : "series"} by {to.name}{r.monitored ? ", and may replace the copy you have if a release fits it better" : ""}. The profile itself is not changed.</p></>,
      run: () => arrApi.titleProfile(r.inst, r.id, pid), done: () => `${r.title} now uses ${to.name}.`,
    });
  };
  const setMonitored = (r: ArrTitle, on: boolean) => {
    const go = { key: r.key, refresh: ["titles"], run: () => arrApi.titleMonitor(r.inst, r.id, on), done: () => (on ? `${app(r)} is watching for ${r.title} again.` : `${app(r)} stopped watching for ${r.title}.`) };
    if (on) { ui.act(go); return; }
    ui.ask({ ...go, title: `Stop watching for ${r.title}?`, yes: "Stop watching", danger: true,
      body: <>{app(r)} will no longer look for {r.kind === "movie" ? "this film or better copies of it" : "new or missing episodes of this series"}. Nothing is deleted, and you can switch it back on here.</> });
  };
  const setSeason = (r: ArrTitle, n: number, on: boolean) => {
    const name = n === 0 ? "the specials" : `season ${n}`;
    const key = `${r.key}:s${n}`;
    const go = { key, refresh: ["titles"], run: () => arrApi.titleSeason(r.inst, r.id, n, on), done: () => (on ? `Watching for ${name} of ${r.title}.` : `Stopped watching for ${name} of ${r.title}.`) };
    if (on) { ui.act(go); return; }
    ui.ask({ ...go, title: `Stop watching for ${name} of ${r.title}?`, yes: "Stop watching", danger: true,
      body: <>{app(r)} will no longer look for episodes of {name}. The episodes you have stay where they are.</> });
  };
  const search = (r: ArrTitle, n?: number) => {
    const key = n === undefined ? `${r.key}:search` : `${r.key}:search${n}`;
    const go = { key, refresh: [] as string[], run: () => arrApi.titleSearch(r.inst, r.id, n) };
    if (r.kind === "movie") { ui.act({ ...go, done: () => `Searching for ${r.title}.` }); return; }
    if (n !== undefined) { ui.act({ ...go, done: () => `Searching for ${n === 0 ? "the specials" : `season ${n}`} of ${r.title}.` }); return; }
    ui.ask({ ...go, title: `Search for all of ${r.title}?`, yes: "Search the whole series",
      body: <>{app(r)} will search for every missing episode it is watching for, across {plural(r.seasons.filter((x) => x.n > 0).length, "season")}, and for better copies where the profile wants them. For a long series this keeps the search sites busy for a while. To search one season, open Seasons.</>,
      done: () => `Searching for ${r.title}.` });
  };

  const t = data?.totals;
  return (
    <>
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        <Num n={t?.films} label="Films" color={BLUE} />
        <Num n={t?.series} label="Series" color={PINK} />
        <Num n={t?.monitored} label="Being watched for" color={GREEN} sub={t ? `${bytes(t.size)} on disk` : undefined} />
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Find a film or series" aria-label="Find a film or series" type="search"
          className="h-10 min-w-0 flex-1 rounded-xl px-3 text-[13px] outline-none ring-1 ring-white/10 transition placeholder:text-[color:var(--color-fog-700)] focus:ring-white/30"
          style={{ background: "rgba(255,255,255,0.06)", color: TEXT }} />
        <div className="grid min-w-0 grid-cols-1 gap-2 min-[380px]:grid-cols-3 sm:flex sm:shrink-0">
          <Pick label="Kind" value={kind} onChange={pick(setKind)} options={KINDS} />
          <Pick label="Show" value={show} onChange={pick(setShow)} options={SHOWS} />
          <Pick label="Sort" value={sort} onChange={pick(setSort)} options={SORTS} />
        </div>
      </div>
      {data ? <Down list={data.down} /> : null}
      {isLoading ? <Skeleton /> : isError || !data?.ok ? <Problem what="the titles" onRetry={() => refetch()} /> : data.items.length === 0 ? (
        <Card><div className="px-6 py-16 text-center"><div className="font-display text-[16px] font-bold">No titles found</div><div className="mt-1 text-[13px]" style={{ color: MUTED }}>{q ? `Nothing in Sonarr or Radarr matches "${q}".` : "Nothing matches these filters."}</div></div></Card>
      ) : (
        <Card>
          <ul style={{ opacity: isFetching && data.page !== page ? 0.6 : 1 }} aria-busy={isFetching}>
            {data.items.map((r) => {
              const b = ui.busy.has(r.key);
              const profiles = data.profiles[r.inst] ?? [];
              const opts = profiles.some((p) => p.id === r.profileId) ? profiles : [{ id: r.profileId, name: r.profileName }, ...profiles];
              const isOpen = open.has(r.key);
              return (
                <li key={r.key} className="border-b border-white/[0.05] last:border-0">
                  <div className="flex flex-col gap-3 p-3.5 sm:px-5 lg:flex-row lg:items-center">
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <Poster src={r.poster} title={r.title} />
                      <div className="min-w-0 flex-1">
                        <div className="break-words text-[14.5px] font-bold leading-snug">{r.title}{r.year ? <span className="font-semibold" style={{ color: MUTED }}> ({r.year})</span> : null}</div>
                        <div className="mt-1 text-[12.5px] leading-snug" style={{ color: MUTED }}>
                          {r.kind === "movie" ? "Film" : "Series"} · {r.instName} · {r.size ? `${bytes(r.size)} on disk` : <span style={{ color: AMBER }}>nothing on disk</span>}
                        </div>
                        <div className="mt-0.5 break-all text-[11.5px]" style={{ color: DIM }}>Stored in {r.root || "an unknown folder"}</div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 lg:shrink-0 lg:justify-end">
                      <div className="w-full min-[420px]:w-[210px]">
                        <Pick label={`Quality profile for ${r.title}`} value={String(r.profileId)} disabled={b} onChange={(v) => setProfile(r, Number(v))} options={opts.map((p) => ({ v: String(p.id), label: p.name }))} />
                      </div>
                      <label className="flex h-10 items-center gap-2 text-[12.5px] font-bold" style={{ color: r.monitored ? TEXT : MUTED }}>
                        <Switch on={r.monitored} disabled={b} onChange={(v) => setMonitored(r, v)} label={`Watch for ${r.title}`} />
                        {r.monitored ? "Watching" : "Not watching"}
                      </label>
                      {r.kind === "tv" && r.seasons.length ? <Act onClick={() => setOpen((s) => { const n = new Set(s); if (n.has(r.key)) n.delete(r.key); else n.add(r.key); return n; })}>{isOpen ? "Hide seasons" : `Seasons (${r.seasons.length})`}</Act> : null}
                      <Act tone="main" onClick={() => search(r)} disabled={ui.busy.has(`${r.key}:search`)}>{ui.busy.has(`${r.key}:search`) ? "Starting…" : "Search now"}</Act>
                    </div>
                  </div>
                  {isOpen ? (
                    <div className="px-3.5 pb-3.5 sm:px-5 sm:pl-[84px]">
                      <ul className="overflow-hidden rounded-2xl ring-1 ring-white/[0.06]" style={{ background: "rgba(255,255,255,0.03)" }}>
                        {r.seasons.map((x) => {
                          const sb = ui.busy.has(`${r.key}:s${x.n}`);
                          return (
                            <li key={x.n} className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-white/[0.05] px-3 py-2 last:border-0">
                              <div className="w-full min-w-0 text-[13px] leading-snug min-[520px]:w-auto min-[520px]:flex-1">
                                <span className="font-bold">{x.n === 0 ? "Specials" : `Season ${x.n}`}</span>
                                <span className="text-[12px]" style={{ color: DIM }}> · {plural(x.episodes, "episode")}{x.size ? ` · ${bytes(x.size)}` : ""}</span>
                              </div>
                              <label className="flex h-10 items-center gap-2 text-[12.5px] font-bold" style={{ color: x.monitored ? TEXT : MUTED }}>
                                <Switch on={x.monitored} disabled={sb} onChange={(v) => setSeason(r, x.n, v)} label={`Watch for ${x.n === 0 ? "specials" : `season ${x.n}`} of ${r.title}`} />
                                {x.monitored ? "Watching" : "Not watching"}
                              </label>
                              <Act onClick={() => search(r, x.n)} disabled={ui.busy.has(`${r.key}:search${x.n}`)}>{ui.busy.has(`${r.key}:search${x.n}`) ? "Starting…" : "Search"}</Act>
                            </li>
                          );
                        })}
                      </ul>
                      {!r.monitored ? <p className="mt-2 text-[12px]" style={{ color: DIM }}>The series itself is not being watched for, so these switches have no effect until it is.</p> : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </Card>
      )}
      {data?.ok ? <Pager page={data.page} pages={data.pages} more={data.page < data.pages} go={setPage} label={plural(data.total, "title")} /> : null}
    </>
  );
}
