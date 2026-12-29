/* Studio → Wanted. Everything Sonarr and Radarr are still looking for, in one list, so
   nobody has to open either of them: search again, pick a release by hand, or stop looking.

   Two rules this screen keeps:
   · No cams. A film that isn't out on digital or disc says "Not out yet" with its date and
     offers no search at all — a search then could only turn up a cinema recording.
   · Nothing is deleted here. "Stop looking" only un-monitors. */
import StudioTile from "../components/StudioTile";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import type { WantedRow, WantedFilm, WantedShow, WantedEpisode, WantedResult } from "../lib/api";
import { ReleaseSearchModal, ShowManageModal } from "../components/ReleaseSearch";
import Img from "../components/Img";

const ACCENT = "#8b6cff", GREEN = "#38d39f", AMBER = "#f2c14e", RED = "#ff5d6c", PINK = "#d16bff", BLUE = "#5bb4ff";
const MUTED = "var(--color-fog-500)", DIM = "var(--color-fog-700,#6a6a80)";

const KINDS = [{ v: "all", label: "Everything" }, { v: "movie", label: "Films" }, { v: "tv", label: "Series" }];
const STATUSES = [
  { v: "all", label: "Any status" },
  { v: "missing", label: "Missing" },
  { v: "not_out_yet", label: "Not out yet" },
  { v: "upgrade_wanted", label: "Upgrade wanted" },
  { v: "in_queue", label: "Downloading" },
];
const SORTS = [
  { v: "recent", label: "Newest first" },
  { v: "oldest", label: "Oldest first" },
  { v: "title", label: "Title A–Z" },
  { v: "added", label: "Recently added" },
  { v: "most", label: "Most missing" },
];

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function day(iso?: string | null) {
  if (!iso) return "";
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return y && m && d ? `${d} ${MONTHS[m - 1]} ${y}` : "";
}
const today = () => new Date().toISOString().slice(0, 10);
const plural = (n: number, one: string, many = one + "s") => `${n.toLocaleString()} ${n === 1 ? one : many}`;

function notOutLabel(f: WantedFilm) {
  const r = f.release;
  if (r.date) return `Not out yet — ${day(r.date)}`;
  if (r.inCinemas && r.inCinemas > today()) return `Not out yet — in cinemas ${day(r.inCinemas)}`;
  if (r.inCinemas) return "Not out yet — in cinemas now, no home date";
  return "Not out yet — no date announced";
}

// ── small pieces (same surfaces as the dashboard) ─────────────────────────────
function Pick({ value, onChange, options, label }: { value: string; onChange: (v: string) => void; options: { v: string; label: string }[]; label: string }) {
  return (
    <label className="relative flex min-w-0 items-center">
      <span className="sr-only">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}
        className="h-10 w-full min-w-0 cursor-pointer appearance-none truncate rounded-xl pl-3 pr-7 text-[12.5px] font-bold outline-none ring-1 ring-white/10 transition hover:ring-white/25 focus-visible:ring-white/40"
        style={{ background: "rgba(255,255,255,0.06)", color: "var(--color-fog-100)" }}>
        {options.map((o) => <option key={o.v} value={o.v} style={{ background: "#15151f", color: "#f6f6fb" }}>{o.label}</option>)}
      </select>
      <svg className="pointer-events-none absolute right-2" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--color-fog-500)" strokeWidth="2.6"><path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </label>
  );
}

const SURFACE = { background: "linear-gradient(180deg, rgba(255,255,255,0.055), rgba(255,255,255,0.02))", boxShadow: "0 18px 48px -28px rgba(0,0,0,0.9)" };

const Num = StudioTile;

function Act({ children, onClick, tone = "plain", disabled }: { children: ReactNode; onClick: () => void; tone?: "main" | "plain" | "quiet"; disabled?: boolean }) {
  const style = tone === "main" ? { background: `linear-gradient(135deg, ${ACCENT}, ${PINK})`, color: "#fff" }
    : tone === "plain" ? { background: "rgba(255,255,255,0.06)", color: "var(--color-fog-100)" }
      : { background: "transparent", color: MUTED };
  return (
    <button type="button" onClick={onClick} disabled={disabled}
      className={`h-9 shrink-0 whitespace-nowrap rounded-xl px-3 text-[12.5px] font-bold transition disabled:opacity-50 ${tone === "main" ? "" : "ring-1 ring-white/10 hover:ring-white/25"}`}
      style={style}>{children}</button>
  );
}

function Word({ color, children }: { color: string; children: ReactNode }) {
  return <span className="font-bold" style={{ color }}>{children}</span>;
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

function Confirm({ title, body, yes, danger, onYes, onNo }: { title: string; body: ReactNode; yes: string; danger?: boolean; onYes: () => void; onNo: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onNo(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onNo]);
  return (
    <div className="fixed inset-0 z-[96] flex items-end justify-center p-3 sm:items-center" onClick={onNo} style={{ background: "var(--glass-scrim)", backdropFilter: "blur(8px)" }}>
      <div role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()} className="w-full max-w-[440px] rounded-3xl p-5 ring-1 ring-white/12" style={{ background: "var(--glass-sheet)", backdropFilter: "var(--glass-blur)", WebkitBackdropFilter: "var(--glass-blur)", boxShadow: "0 30px 80px -30px rgba(0,0,0,0.9)" }}>
        <h3 className="font-display text-[17px] font-bold leading-snug">{title}</h3>
        <div className="mt-2 text-[13.5px] leading-relaxed" style={{ color: "var(--color-fog-300)" }}>{body}</div>
        <div className="mt-5 flex justify-end gap-2">
          <Act onClick={onNo}>Cancel</Act>
          <button type="button" autoFocus onClick={onYes} className="h-9 rounded-xl px-4 text-[12.5px] font-bold text-white"
            style={{ background: danger ? RED : `linear-gradient(135deg, ${ACCENT}, ${PINK})` }}>{yes}</button>
        </div>
      </div>
    </div>
  );
}

type Ask = { title: string; body: ReactNode; yes: string; danger?: boolean; run: () => Promise<WantedResult>; done: (r: WantedResult) => string; busy?: string };
type Hand = { kind: "film"; tmdb: number; title: string } | { kind: "show"; tmdb: number; title: string } | { kind: "episode"; tmdb: number; title: string; season: number; episode: number };

// ── the page ──────────────────────────────────────────────────────────────────
export default function StudioWanted() {
  const qc = useQueryClient();
  const [kind, setKind] = useState("all");
  const [status, setStatus] = useState("all");
  const [sort, setSort] = useState("recent");
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [ask, setAsk] = useState<Ask | null>(null);
  const [hand, setHand] = useState<Hand | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => { const t = setTimeout(() => { setQ(text.trim()); setPage(1); }, 300); return () => clearTimeout(t); }, [text]);
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(null), 7000); return () => clearTimeout(t); }, [note]);

  const { data, isLoading, isError, isFetching, refetch } = useQuery({
    queryKey: ["studio-wanted", kind, status, sort, q, page],
    queryFn: () => api.studioWanted({ kind, status, sort, q, page }),
    placeholderData: (prev) => prev,
    staleTime: 30_000,
  });
  const totals = data?.totals;
  const items = data?.items ?? [];
  const down = (data?.instances ?? []).filter((i) => !i.up && i.error !== "not set up");
  const reload = () => qc.invalidateQueries({ queryKey: ["studio-wanted"] });
  const pick = (set: (v: string) => void) => (v: string) => { set(v); setPage(1); };

  /* One action at a time per row; the list is re-read afterwards (the server drops its
     one-minute copy on every write, so what comes back is the truth). */
  const act = async (key: string, run: () => Promise<WantedResult>, done: (r: WantedResult) => string) => {
    setBusy((s) => new Set(s).add(key));
    try {
      const r = await run();
      setNote(r.ok ? { ok: true, text: done(r) } : { ok: false, text: r.error || "That didn't work." });
      if (r.ok) setTimeout(reload, 1200);
    } catch {
      setNote({ ok: false, text: "Couldn't reach the server." });
    } finally {
      setBusy((s) => { const n = new Set(s); n.delete(key); return n; });
    }
  };

  const searchRow = (r: WantedRow) => {
    if (r.kind === "movie") return act(r.key, () => api.studioWantedSearch("movie", [r.id], r.instance), () => `Searching for ${r.title}.`);
    if (r.status === "missing") return act(r.key, () => api.studioWantedSearch("series", [r.id], r.instance), () => `Searching for ${plural(r.count, "missing episode")} of ${r.title}.`);
    return act(r.key, () => api.studioWantedSearch("episode", r.episodes.map((e) => e.id), r.instance), () => `Looking for better copies of ${plural(r.count, "episode")} of ${r.title}.`);
  };
  const stopRow = (r: WantedRow) => {
    if (r.kind === "movie") {
      setAsk({ title: `Stop looking for ${r.title}?`, yes: "Stop looking", danger: true, busy: r.key,
        body: <>Radarr{r.instance === "4k" ? " 4K" : ""} will no longer search for this film. Nothing is deleted, and you can turn it back on from Calendar or Discover.</>,
        run: () => api.studioWantedUnmonitor("movie", [r.id], r.instance), done: () => `Stopped looking for ${r.title}.` });
    } else {
      const what = r.status === "missing" ? plural(r.count, "missing episode") : plural(r.count, "episode");
      setAsk({ title: `Stop looking for ${what} of ${r.title}?`, yes: "Stop looking", danger: true, busy: r.key,
        body: <>Only {r.count === 1 ? "this episode is" : "these episodes are"} switched off{r.status === "upgrade_wanted" ? " — the copies you have stay as they are" : ""}. New episodes of the show will still be picked up, and nothing is deleted.</>,
        run: () => api.studioWantedUnmonitor("episode", r.episodes.map((e) => e.id), r.instance), done: () => `Stopped looking for ${what} of ${r.title}.` });
    }
  };
  const searchEp = (r: WantedShow, e: WantedEpisode) => act(`${r.key}:${e.id}`, () => api.studioWantedSearch("episode", [e.id], r.instance), () => `Searching for ${r.title} ${e.label}.`);
  const stopEp = (r: WantedShow, e: WantedEpisode) => setAsk({ title: `Stop looking for ${r.title} ${e.label}?`, yes: "Stop looking", danger: true, busy: `${r.key}:${e.id}`,
    body: <>Just this episode is switched off. Nothing is deleted.</>,
    run: () => api.studioWantedUnmonitor("episode", [e.id], r.instance), done: () => `Stopped looking for ${r.title} ${e.label}.` });

  const allCount = (totals?.filmsMissing ?? 0) + (totals?.episodesMissing ?? 0);
  const searchAll = () => totals && setAsk({
    title: "Search for everything that's missing?", yes: `Search all ${allCount.toLocaleString()}`, busy: "all",
    body: (
      <>
        This starts a search for <b style={{ color: "var(--color-fog-100)" }}>{plural(totals.filmsMissing, "film")}</b> and <b style={{ color: "var(--color-fog-100)" }}>{plural(totals.episodesMissing, "episode")}</b> across {plural(totals.showsMissing, "show")}. It can take a while and keeps your indexers busy.
        {totals.filmsNotOut ? <> {plural(totals.filmsNotOut, "film")} not out yet {totals.filmsNotOut === 1 ? "is" : "are"} skipped.</> : null}
      </>
    ),
    run: () => api.studioWantedSearch("all_missing"),
    done: (r) => `Searching for ${plural(r.films ?? 0, "film")} and ${plural(r.episodes ?? 0, "episode")}.${r.skippedNotOut ? ` Skipped ${plural(r.skippedNotOut, "film")} not out yet.` : ""}`,
  });
  const runAsk = () => { if (!ask) return; const a = ask; setAsk(null); act(a.busy || "ask", a.run, a.done); };

  const canHand = (r: WantedRow) => r.instance === "main" && !!r.tmdb && r.status !== "not_out_yet";

  return (
    <div className="flex w-full flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="mt-1 text-[13px]" style={{ color: MUTED }}>What Sonarr and Radarr are still looking for.</p>
        </div>
        <div className="flex items-center gap-2">
          <Act onClick={() => { api.studioWanted({ kind, status, sort, q, page, fresh: true }).then(reload).catch(() => refetch()); }} disabled={isFetching}>{isFetching ? "Checking…" : "Refresh"}</Act>
          <Act tone="main" onClick={searchAll} disabled={!totals || allCount === 0 || busy.has("all")}>{busy.has("all") ? "Starting…" : "Search all missing"}</Act>
        </div>
      </header>

      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        <Num n={totals?.filmsMissing} label="Films missing" color={AMBER} sub={totals?.filmsNotOut ? `+ ${totals.filmsNotOut} not out yet` : undefined} />
        <Num n={totals?.episodesMissing} label="Episodes missing" color={PINK} sub={totals ? `across ${plural(totals.showsMissing, "show")}` : undefined} />
        <Num n={totals?.upgrades} label="Upgrades wanted" color={BLUE} sub={totals && totals.inQueue ? `${totals.inQueue} downloading now` : undefined} />
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="grid min-w-0 grid-cols-3 gap-2 sm:flex sm:shrink-0">
          <Pick label="Kind" value={kind} onChange={pick(setKind)} options={KINDS} />
          <Pick label="Status" value={status} onChange={pick(setStatus)} options={STATUSES} />
          <Pick label="Sort" value={sort} onChange={pick(setSort)} options={SORTS} />
        </div>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Find a title" aria-label="Find a title" type="search"
          className="h-11 min-h-[44px] w-full min-w-0 shrink-0 sm:w-auto sm:flex-1 sm:shrink rounded-xl px-3 text-[13px] outline-none ring-1 ring-white/10 transition placeholder:text-[color:var(--color-fog-700)] focus:ring-white/30"
          style={{ background: "rgba(255,255,255,0.06)", color: "var(--color-fog-100)" }} />
      </div>

      {note ? (
        <div role="status" className="rounded-2xl px-4 py-2.5 text-[13px] font-semibold ring-1 ring-white/[0.06]" style={note.ok ? { background: "rgba(56,211,159,0.1)", color: GREEN } : { background: "rgba(255,93,108,0.1)", color: "#ff9a9a" }}>{note.text}</div>
      ) : null}
      {down.length ? (
        <div className="rounded-2xl px-4 py-2.5 text-[13px] ring-1 ring-white/[0.06]" style={{ background: "rgba(242,193,78,0.1)", color: AMBER }}>
          {down.map((d) => d.name).join(" and ")} {down.length === 1 ? "isn't" : "aren't"} answering, so {down.length === 1 ? "its" : "their"} titles are left out of this list for now.
        </div>
      ) : null}

      <section className="relative overflow-hidden rounded-3xl ring-1 ring-white/[0.08]" style={SURFACE} aria-busy={isFetching}>
        <div aria-hidden className="pointer-events-none absolute inset-x-6 top-0 h-px" style={{ background: "linear-gradient(90deg,transparent,rgba(255,255,255,0.2),transparent)" }} />
        {isLoading ? (
          <div className="flex flex-col">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="flex animate-pulse items-center gap-3 border-b border-white/[0.05] p-3.5 last:border-0 sm:px-5">
                <div className="h-[72px] w-12 rounded-lg" style={{ background: "rgba(255,255,255,0.06)" }} />
                <div className="flex-1"><div className="h-3.5 w-1/2 rounded" style={{ background: "rgba(255,255,255,0.08)" }} /><div className="mt-2.5 h-3 w-1/3 rounded" style={{ background: "rgba(255,255,255,0.05)" }} /></div>
              </div>
            ))}
          </div>
        ) : isError || !data ? (
          <div className="flex flex-col items-center gap-3 px-6 py-14 text-center">
            <div className="text-[14px] font-bold">Couldn't load the wanted list</div>
            <div className="max-w-[360px] text-[13px]" style={{ color: MUTED }}>The server didn't answer. Sonarr or Radarr may be restarting.</div>
            <Act onClick={() => refetch()}>Try again</Act>
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
            <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke={GREEN} strokeWidth="2"><circle cx="12" cy="12" r="9" /><path d="m8 12.5 2.8 2.8L16 9.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
            <div className="font-display text-[16px] font-bold">Nothing missing</div>
            <div className="text-[13px]" style={{ color: MUTED }}>{q || kind !== "all" || status !== "all" ? "Nothing matches these filters." : "Everything you're tracking is already here."}</div>
          </div>
        ) : (
          <ul className="flex flex-col" style={{ opacity: isFetching && data.page !== page ? 0.6 : 1 }}>
            {items.map((r) => {
              const isBusy = busy.has(r.key);
              const isOpen = open.has(r.key);
              const toggle = () => setOpen((s) => { const n = new Set(s); if (n.has(r.key)) n.delete(r.key); else n.add(r.key); return n; });
              return (
                <li key={r.key} className="border-b border-white/[0.05] last:border-0">
                  <div className="flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center sm:px-5">
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <Poster src={r.poster} title={r.title} />
                      <div className="min-w-0 flex-1">
                        <div className="break-words text-[14.5px] font-bold leading-snug">
                          {r.title}{r.year ? <span className="font-semibold" style={{ color: MUTED }}> ({r.year})</span> : null}
                        </div>
                        <div className="mt-1 text-[12.5px] leading-snug" style={{ color: MUTED }}>
                          {r.kind === "movie" ? <FilmLine f={r} /> : <ShowLine s={r} />}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px]" style={{ color: DIM }}>
                          <span>{r.kind === "movie" ? "Film" : "Series"}{r.instance === "4k" ? " · 4K" : ""}</span>
                          {r.kind === "movie" && r.added ? <span>· added {day(r.added)}</span> : null}
                          {r.kind === "movie" && r.lastSearch && r.status !== "not_out_yet" ? <span>· last searched {day(r.lastSearch)}</span> : null}
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 sm:shrink-0 sm:justify-end">
                      {r.kind === "tv" ? (
                        <Act onClick={toggle}>{isOpen ? "Hide episodes" : `Episodes (${r.count})`}</Act>
                      ) : null}
                      {r.status !== "not_out_yet" ? <Act tone="main" onClick={() => searchRow(r)} disabled={isBusy}>{isBusy ? "Starting…" : "Search now"}</Act> : null}
                      {canHand(r) ? <Act onClick={() => setHand(r.kind === "movie" ? { kind: "film", tmdb: r.tmdb!, title: r.title } : { kind: "show", tmdb: r.tmdb!, title: r.title })}>Search by hand</Act> : null}
                      <Act tone="quiet" onClick={() => stopRow(r)} disabled={isBusy}>Stop looking</Act>
                    </div>
                  </div>
                  {r.kind === "tv" && isOpen ? <Episodes s={r} busy={busy} onSearch={(e) => searchEp(r, e)} onStop={(e) => stopEp(r, e)}
                    onHand={r.instance === "main" && r.tmdb ? (e) => setHand({ kind: "episode", tmdb: r.tmdb!, title: r.title, season: e.season, episode: e.episode }) : undefined} /> : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {data && data.pages > 1 ? (
        <nav className="flex items-center justify-between gap-3" aria-label="Pages">
          <Act onClick={() => { setPage((p) => Math.max(1, p - 1)); window.scrollTo({ top: 0 }); }} disabled={data.page <= 1}>Previous</Act>
          <span className="text-[12.5px]" style={{ color: MUTED }}>Page {data.page} of {data.pages} · {plural(data.total, "title")}</span>
          <Act onClick={() => { setPage((p) => Math.min(data.pages, p + 1)); window.scrollTo({ top: 0 }); }} disabled={data.page >= data.pages}>Next</Act>
        </nav>
      ) : null}

      {ask ? <Confirm title={ask.title} body={ask.body} yes={ask.yes} danger={ask.danger} onYes={runAsk} onNo={() => setAsk(null)} /> : null}
      {hand?.kind === "film" ? <ReleaseSearchModal tmdb={hand.tmdb} type="movie" title={hand.title} onClose={() => { setHand(null); setTimeout(reload, 1200); }} /> : null}
      {hand?.kind === "show" ? <ShowManageModal tmdb={hand.tmdb} title={hand.title} onClose={() => { setHand(null); setTimeout(reload, 1200); }} /> : null}
      {hand?.kind === "episode" ? <ReleaseSearchModal tmdb={hand.tmdb} type="tv" title={hand.title} season={hand.season} episode={hand.episode} onClose={() => { setHand(null); setTimeout(reload, 1200); }} /> : null}
    </div>
  );
}

function FilmLine({ f }: { f: WantedFilm }) {
  if (f.status === "not_out_yet") return <Word color={BLUE}>{notOutLabel(f)}</Word>;
  const since = f.release.date ? ` · out since ${day(f.release.date)}` : "";
  return (
    <>
      {f.status === "upgrade_wanted" ? <Word color={PINK}>Upgrade wanted</Word> : <Word color={AMBER}>Missing</Word>}
      {since}
      {f.inQueue ? <> · <Word color={GREEN}>Downloading</Word></> : null}
    </>
  );
}

function ShowLine({ s }: { s: WantedShow }) {
  const more = s.count - s.next.length;
  const span = s.oldestAir && s.newestAir && s.oldestAir !== s.newestAir ? `aired ${day(s.oldestAir)} – ${day(s.newestAir)}` : s.oldestAir ? `aired ${day(s.oldestAir)}` : "";
  return (
    <>
      {s.status === "upgrade_wanted" ? <Word color={PINK}>Upgrade wanted · {plural(s.count, "episode")}</Word> : <Word color={AMBER}>{plural(s.count, "episode")} missing</Word>}
      {" · "}{s.next.join(", ")}{more > 0 ? ` +${more} more` : ""}
      {span ? ` · ${span}` : ""}
      {s.inQueue ? <> · <Word color={GREEN}>{s.inQueue} downloading</Word></> : null}
    </>
  );
}

function Episodes({ s, busy, onSearch, onStop, onHand }: { s: WantedShow; busy: Set<string>; onSearch: (e: WantedEpisode) => void; onStop: (e: WantedEpisode) => void; onHand?: (e: WantedEpisode) => void }) {
  const [all, setAll] = useState(false);
  const list = all ? s.episodes : s.episodes.slice(0, 25);
  return (
    <div className="px-3.5 pb-3.5 sm:px-5 sm:pl-[84px]">
      <ul className="overflow-hidden rounded-2xl ring-1 ring-white/[0.06]" style={{ background: "rgba(255,255,255,0.03)" }}>
        {list.map((e) => {
          const b = busy.has(`${s.key}:${e.id}`);
          return (
            <li key={e.id} className="flex flex-col gap-2 border-b border-white/[0.05] px-3 py-2.5 last:border-0 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1 text-[13px] leading-snug">
                <span className="font-bold tabular-nums" style={{ color: "var(--color-fog-100)" }}>{e.label}</span>
                {e.title ? <span className="break-words" style={{ color: "var(--color-fog-300)" }}> · {e.title}</span> : null}
                <span className="text-[11.5px]" style={{ color: DIM }}>{e.airDate ? ` · ${day(e.airDate)}` : ""}</span>
                {e.inQueue ? <span className="text-[11.5px] font-bold" style={{ color: GREEN }}> · Downloading</span> : null}
              </div>
              <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
                <Act onClick={() => onSearch(e)} disabled={b}>{b ? "Starting…" : "Search now"}</Act>
                {onHand ? <Act onClick={() => onHand(e)}>Search by hand</Act> : null}
                <Act tone="quiet" onClick={() => onStop(e)} disabled={b}>Stop looking</Act>
              </div>
            </li>
          );
        })}
      </ul>
      {!all && s.episodes.length > list.length ? (
        <div className="mt-2"><Act onClick={() => setAll(true)}>Show all {s.episodes.length} episodes</Act></div>
      ) : null}
    </div>
  );
}
