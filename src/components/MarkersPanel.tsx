/* Skip Intro and Skip Credits: what Marquee found by itself, what still comes from Plex, the
   background sweep, and a place to correct a season. Same surface as the Studio dashboard
   cards (StudioDeck.tsx). Server: server/markers.py. */
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { markersApi } from "../lib/markers";
import { usePlex } from "../lib/usePlex";
import type { MarkerEpisode, MarkerResult, MarkerSeason, MarkerStatus } from "../lib/markers";

const ACCENT = "#8b6cff", GREEN = "#38d39f", AMBER = "#f2c14e", RED = "#ff5d6c";
const TEXT = "var(--color-fog-100)", SOFT = "var(--color-fog-300)", MUTED = "var(--color-fog-500)", DIM = "var(--color-fog-700,#6a6a80)";
const SRC: Record<string, { label: string; color: string }> = {
  own: { label: "Marquee", color: ACCENT }, plex: { label: "Plex", color: AMBER }, manual: { label: "Yours", color: GREEN },
};

function mmss(s?: number | null) {
  if (s == null || !isFinite(s)) return "";
  const t = Math.max(0, s), m = Math.floor(t / 60), r = t - m * 60;
  return `${m}:${r < 10 ? "0" : ""}${Math.abs(r - Math.round(r)) < 0.05 ? Math.round(r).toFixed(0) : r.toFixed(1)}`;
}

/** "1:23", "1:23.5", "83" or "1:02:03" -> seconds; null when it is not a time. */
function parseTime(v: string): number | null {
  const parts = v.trim().split(":");
  if (!v.trim() || parts.length > 3 || parts.some((p) => p === "" || isNaN(Number(p)))) return null;
  return parts.reduce((acc, p) => acc * 60 + Number(p), 0);
}

function Pick({ value, onChange, options, label, disabled }: {
  value: string; onChange: (v: string) => void; options: { v: string; label: string }[]; label: string; disabled?: boolean;
}) {
  return (
    <label className="relative inline-flex min-w-0 items-center">
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} disabled={disabled}
        className="h-9 max-w-full cursor-pointer appearance-none truncate rounded-xl pl-3 pr-8 text-[12.5px] font-bold outline-none ring-1 ring-white/10 transition hover:ring-white/25 disabled:cursor-default disabled:opacity-50"
        style={{ background: "rgba(255,255,255,0.06)", color: TEXT }}>
        {options.map((o) => <option key={o.v} value={o.v} style={{ background: "#15151f", color: "#f6f6fb" }}>{o.label}</option>)}
      </select>
      <svg className="pointer-events-none absolute right-2.5" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--color-fog-500)" strokeWidth="2.6" aria-hidden><path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </label>
  );
}

function Tile({ n, label, hint, color }: { n: number; label: string; hint: string; color: string }) {
  return (
    <div className="min-w-0 rounded-xl px-3 py-2.5 ring-1 ring-white/[0.07]" style={{ background: "rgba(255,255,255,0.03)" }} title={hint}>
      <div className="flex items-center gap-2">
        <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: color }} />
        <span className="truncate text-[11px] font-bold uppercase tracking-[0.08em]" style={{ color: MUTED }}>{label}</span>
      </div>
      <div className="mt-1 font-display text-[22px] font-bold leading-none tabular-nums" style={{ color: TEXT }}>{n.toLocaleString()}</div>
      <div className="mt-1 truncate text-[11.5px]" style={{ color: DIM }}>{hint}</div>
    </div>
  );
}

function nowLine(st: MarkerStatus): ReactNode {
  const j = st.job;
  if (j) {
    const step = j.stage === "read" ? `reading episode ${j.i} of ${j.n}` : j.stage === "compare" ? `comparing ${j.i} of ${j.n}` : "starting";
    const why = j.why === "watch" ? "someone is watching it" : j.why === "sweep" ? "background sweep" : "asked for";
    return <>Working on <b style={{ color: TEXT }}>{j.label}</b> · {step} · {why}</>;
  }
  if (st.queued) return <>{st.queued} waiting{st.busy ? " · the sweep is paused while someone is watching" : ""}</>;
  if (st.last) {
    const l = st.last;
    const what = l.status === "failed" ? "could not be read" : l.status === "none" ? "has no intro or credits it could be sure of"
      : `${l.intros} ${l.intros === 1 ? "intro" : "intros"}, ${l.credits} credits`;
    return <>Last: <b style={{ color: TEXT }}>{l.label}</b> · {what}{l.took ? ` · ${Math.round(l.took)} s` : ""}</>;
  }
  return "Idle. A season is looked at the first time someone plays an episode of it.";
}

function Span({ start, end, src, faint }: { start?: number; end?: number; src?: string; faint?: boolean }) {
  if (start == null) return <span style={{ color: DIM }}>none</span>;
  const s = src ? SRC[src] : null;
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap tabular-nums" style={{ color: faint ? MUTED : TEXT }}>
      {s ? <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: s.color }} title={s.label} /> : null}
      {mmss(start)}{end != null ? ` – ${mmss(end)}` : ""}
    </span>
  );
}

function TimeBox({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const bad = value.trim() !== "" && parseTime(value) == null;
  return (
    <input value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} placeholder="m:ss" inputMode="decimal"
      className="h-8 w-[68px] rounded-lg px-2 text-[12.5px] font-bold tabular-nums outline-none ring-1 transition focus:ring-white/40"
      style={{ background: "rgba(255,255,255,0.06)", color: TEXT, boxShadow: bad ? `inset 0 0 0 1px ${RED}` : undefined, ["--tw-ring-color" as string]: "rgba(255,255,255,0.12)" }} />
  );
}

function EpisodeRow({ e, busy, act }: { e: MarkerEpisode; busy: boolean; act: (p: Promise<MarkerResult>) => void }) {
  const [edit, setEdit] = useState(false);
  const [a, setA] = useState(""), [b, setB] = useState(""), [c, setC] = useState("");
  const si = e.served.intro, sc = e.served.credits;
  const hiddenI = !!e.manual.intro?.hide, hiddenC = !!e.manual.credits?.hide;
  const open = () => { setA(mmss(si?.start)); setB(mmss(si?.end)); setC(mmss(sc?.start)); setEdit(true); };
  const save = () => {
    const s = parseTime(a), en = parseTime(b), cr = parseTime(c);
    const v: { intro?: { start: number; end: number }; credits?: { start: number } } = {};
    if (s != null && en != null) v.intro = { start: s, end: en };
    if (cr != null) v.credits = { start: cr };
    if (!v.intro && !v.credits) return;
    act(markersApi.setEpisode(e.rk, v)); setEdit(false);
  };
  const choose = (v: string) => {
    if (v === "edit") open();
    else if (v === "hide-intro") act(markersApi.clear({ rk: e.rk }, "intro", "hide"));
    else if (v === "hide-credits") act(markersApi.clear({ rk: e.rk }, "credits", "hide"));
    else if (v === "auto") act(markersApi.clear({ rk: e.rk }, "all", "auto"));
  };
  return (
    <li className="grid grid-cols-[2.25rem_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 py-2.5 sm:grid-cols-[2.25rem_minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
      <span className="text-[12px] font-bold tabular-nums" style={{ color: MUTED }}>E{e.episode}</span>
      <span className="min-w-0 truncate text-[12.5px] font-bold" style={{ color: TEXT }} title={e.title}>{e.title || "Untitled"}</span>
      {edit ? (
        <span className="col-span-2 flex flex-wrap items-center gap-1.5 sm:col-span-3">
          <span className="text-[11.5px]" style={{ color: MUTED }}>Intro</span>
          <TimeBox value={a} onChange={setA} label="Intro start" /><TimeBox value={b} onChange={setB} label="Intro end" />
          <span className="ml-1 text-[11.5px]" style={{ color: MUTED }}>Credits at</span>
          <TimeBox value={c} onChange={setC} label="Credits start" />
          <button onClick={save} disabled={busy} className="h-8 rounded-lg px-3 text-[12px] font-bold disabled:opacity-50" style={{ background: ACCENT, color: "#fff" }}>Save</button>
          <button onClick={() => setEdit(false)} className="h-8 rounded-lg px-3 text-[12px] font-bold" style={{ background: "rgba(255,255,255,0.08)", color: SOFT }}>Cancel</button>
        </span>
      ) : (
        <>
          <span className="col-start-2 flex min-w-0 flex-col text-[12px] sm:col-start-auto">
            <span className="flex items-center gap-1.5"><span className="sm:hidden" style={{ color: DIM }}>Intro</span>
              {hiddenI ? <span style={{ color: DIM }}>hidden by you</span> : <Span start={si?.start} end={si?.end} src={si?.src} />}</span>
            {e.plex.intro && si?.src !== "plex" ? <span className="text-[11px]" style={{ color: DIM }}>Plex said {mmss(e.plex.intro.start)} – {mmss(e.plex.intro.end)}</span> : null}
            {e.own.intro && si?.src !== "own" ? <span className="text-[11px]" style={{ color: DIM }}>Marquee found {mmss(e.own.intro.start)} – {mmss(e.own.intro.end)}</span> : null}
          </span>
          <span className="col-start-2 flex min-w-0 flex-col text-[12px] sm:col-start-auto">
            <span className="flex items-center gap-1.5"><span className="sm:hidden" style={{ color: DIM }}>Credits</span>
              {hiddenC ? <span style={{ color: DIM }}>hidden by you</span> : <Span start={sc?.start} src={sc?.src} />}</span>
            {e.plex.credits && sc?.src !== "plex" ? <span className="text-[11px]" style={{ color: DIM }}>Plex said {mmss(e.plex.credits.start)}</span> : null}
          </span>
          <span className="col-start-2 sm:col-start-auto sm:justify-self-end">
            <Pick value="" onChange={choose} label={`Change episode ${e.episode}`} disabled={busy} options={[
              { v: "", label: "Change…" }, { v: "edit", label: "Set the times" }, { v: "hide-intro", label: "No intro button here" },
              { v: "hide-credits", label: "No credits button here" }, { v: "auto", label: "Back to automatic" },
            ]} />
          </span>
        </>
      )}
    </li>
  );
}

const STEPS = [-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5];
const stepLabel = (what: string) => (n: number) => ({ v: String(n), label: n === 0 ? `${what}: as it is` : `${what}: ${Math.abs(n)} s ${n < 0 ? "earlier" : "later"}` });

function SeasonTools({ s, busy, act }: { s: MarkerSeason; busy: boolean; act: (p: Promise<MarkerResult>) => void }) {
  const [ds, setDs] = useState("0"), [de, setDe] = useState("0");
  const moved = ds !== "0" || de !== "0";
  const choose = (v: string) => {
    if (v === "again") act(markersApi.analyse(s.key));
    else if (v === "hide-intro") act(markersApi.clear({ season: s.key }, "intro", "hide"));
    else if (v === "hide-credits") act(markersApi.clear({ season: s.key }, "credits", "hide"));
    else if (v === "auto") act(markersApi.clear({ season: s.key }, "all", "auto"));
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Pick value={ds} onChange={setDs} label="Move every intro start" disabled={busy} options={STEPS.map(stepLabel("Starts"))} />
      <Pick value={de} onChange={setDe} label="Move every intro end" disabled={busy} options={STEPS.map(stepLabel("Ends"))} />
      {moved ? (
        <button disabled={busy} onClick={() => { act(markersApi.nudgeSeason(s.key, Number(ds), Number(de))); setDs("0"); setDe("0"); }}
          className="h-9 rounded-xl px-3.5 text-[12.5px] font-bold disabled:opacity-50" style={{ background: ACCENT, color: "#fff" }}>Move the whole season</button>
      ) : null}
      <Pick value="" onChange={choose} label="Season actions" disabled={busy} options={[
        { v: "", label: "Whole season…" }, { v: "again", label: "Look at it again" }, { v: "hide-intro", label: "No intro buttons this season" },
        { v: "hide-credits", label: "No credits buttons this season" }, { v: "auto", label: "Back to automatic" },
      ]} />
    </div>
  );
}

export default function MarkersPanel() {
  const qc = useQueryClient();
  const plex = usePlex();
  const { data: st, isLoading, isError } = useQuery({ queryKey: ["studio-markers"], queryFn: markersApi.status, refetchInterval: 6_000, retry: false });
  const { data: showList } = useQuery({ queryKey: ["studio-markers-shows"], queryFn: markersApi.shows, refetchInterval: 60_000, retry: false });
  const shows = showList?.shows ?? [];
  const [show, setShow] = useState("");
  const [seasonKey, setSeasonKey] = useState("");
  const { data: detail, isFetching: loadingShow } = useQuery({
    queryKey: ["studio-markers-show", show], queryFn: () => markersApi.show(show), enabled: !!show, retry: false,
  });
  const seasons = detail?.seasons ?? [];
  const season = seasons.find((s) => s.key === seasonKey) ?? seasons[0];
  useEffect(() => { setSeasonKey(""); }, [show]);

  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["studio-markers"] });
    qc.invalidateQueries({ queryKey: ["studio-markers-shows"] });
    qc.invalidateQueries({ queryKey: ["studio-markers-show"] });
  };
  const act = (p: Promise<MarkerResult>) => {
    setBusy(true); setNote(null);
    p.then((r) => {
      setNote(r.ok
        ? { ok: true, text: r.queued != null ? (r.queued ? "Queued. It is read one episode at a time." : "Already queued or up to date.") : r.changed != null ? `Changed ${r.changed} ${r.changed === 1 ? "episode" : "episodes"}.` : "Saved." }
        : { ok: false, text: r.error || "That did not work." });
    }).finally(() => { setBusy(false); refresh(); });
  };

  const cov = st?.coverage;
  const sw = st?.sweep;
  const notLooked = cov ? Math.max(0, cov.episodesTotal - cov.intro.analysed) : 0;
  const sweepPct = sw && sw.seasons_total ? Math.min(100, (sw.seasons_seen / sw.seasons_total) * 100) : 0;
  const sweepWord = !sw ? "" : sw.state === "waiting" ? "Paused while someone is watching" : sw.state === "finished" ? "Finished this pass"
    : sw.state === "error" ? "Hit a problem, trying again shortly" : sw.state === "running" ? "Working through the library" : "";

  return (
    <section className="relative flex min-w-0 flex-col overflow-hidden rounded-3xl p-4 ring-1 ring-white/[0.08] sm:p-5"
      style={{ background: "linear-gradient(180deg, rgba(255,255,255,0.055), rgba(255,255,255,0.02))", boxShadow: "0 18px 48px -28px rgba(0,0,0,0.9)" }}>
      <div aria-hidden className="pointer-events-none absolute inset-x-6 top-0 h-px" style={{ background: "linear-gradient(90deg,transparent,rgba(255,255,255,0.2),transparent)" }} />
      <header className="mb-3.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <h2 className="font-display text-[15.5px] font-bold leading-tight tracking-tight">Skip Intro and Credits</h2>
          <div className="mt-0.5 text-[12px] leading-snug" style={{ color: MUTED }}>
            {st ? nowLine(st) : isError ? "Not answering yet. It starts with the next server restart." : "Checking…"}
          </div>
        </div>
        {st ? (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {plex === false ? null : <Pick value={st.prefer} label="Which marker wins" disabled={busy}
              onChange={(v) => act(markersApi.prefer(v === "plex" ? "plex" : "own"))}
              options={[{ v: "own", label: "Use Marquee's first" }, { v: "plex", label: "Use Plex's first" }]} />}
            <Pick value={sw?.on ? "on" : "off"} label="Background sweep" disabled={busy}
              onChange={(v) => act(markersApi.sweep(v === "on"))}
              options={[{ v: "off", label: "Whole library: off" }, { v: "on", label: "Whole library: on" }]} />
          </div>
        ) : null}
      </header>

      {isLoading || !st || !cov ? (
        <div className="grid place-items-center py-8 text-center text-[12.5px]" style={{ color: MUTED }}>{isLoading ? "Checking…" : "Nothing to show yet."}</div>
      ) : (
        <div className="flex flex-col gap-4">
          <div>
            <div className={"grid gap-2 " + (plex === false ? "grid-cols-1 sm:grid-cols-3" : "grid-cols-2 lg:grid-cols-4")}>
              <Tile n={cov.intro.own} label="Found by Marquee" color={ACCENT} hint={plex !== false && cov.intro.ownOnly ? `${cov.intro.ownOnly.toLocaleString()} that Plex missed` : "Episodes with an intro"} />
              {plex === false ? null : <Tile n={cov.intro.plexOnly} label="Only from Plex" color={AMBER} hint="Plex has one, Marquee was not sure" />}
              <Tile n={cov.intro.none} label="No intro" color={DIM} hint="Looked at, nothing to skip" />
              <Tile n={notLooked} label="Not looked at yet" color="rgba(255,255,255,0.35)" hint={`of ${cov.episodesTotal.toLocaleString()} episodes`} />
            </div>
            <div className="mt-2 text-[11.5px] leading-snug" style={{ color: DIM }}>
              {plex === false ? `Credits found: ${cov.credits.own.toLocaleString()} episodes.` : `Credits: ${cov.credits.own.toLocaleString()} episodes from Marquee, ${cov.credits.plexOnly.toLocaleString()} only from Plex.`}
              {cov.filmCredits.analysed ? ` Films looked at: ${cov.filmCredits.analysed.toLocaleString()}.` : ""}
              {cov.manual ? ` Corrected by you: ${cov.manual.toLocaleString()}.` : ""}
              {cov.seasons.failed ? ` Seasons that could not be read: ${cov.seasons.failed.toLocaleString()}.` : ""}
            </div>
          </div>

          {sw?.on ? (
            <div className="rounded-xl px-3 py-2.5 ring-1 ring-white/[0.07]" style={{ background: "rgba(255,255,255,0.03)" }}>
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-[12px]">
                <span className="font-bold" style={{ color: TEXT }}>{sweepWord || "Starting"}</span>
                <span className="tabular-nums" style={{ color: SOFT }}>
                  {sw.seasons_seen.toLocaleString()} of {sw.seasons_total.toLocaleString()} seasons
                  {sw.films_total ? ` · ${sw.films_seen.toLocaleString()} of ${sw.films_total.toLocaleString()} films` : ""}
                </span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full" style={{ background: "rgba(255,255,255,0.08)" }}>
                <div className="h-full rounded-full transition-[width] duration-700" style={{ width: `${sweepPct}%`, background: ACCENT }} />
              </div>
              <div className="mt-2 text-[11.5px] tabular-nums" style={{ color: MUTED }}>
                Since the server started: {sw.done.toLocaleString()} done · {sw.found.toLocaleString()} with markers · {sw.none.toLocaleString()} with none · {sw.failed.toLocaleString()} failed
                {sw.yielded ? ` · stepped aside ${sw.yielded.toLocaleString()} times` : ""}{sw.note ? ` · ${sw.note}` : ""}
              </div>
            </div>
          ) : (
            <div className="text-[12px] leading-snug" style={{ color: MUTED }}>
              The whole-library sweep is off. Seasons are still looked at when someone plays one, so the next episodes have the button.
            </div>
          )}

          <div>
            <div className="mb-2.5 flex flex-wrap items-center gap-2">
              <h3 className="mr-1 text-[11px] font-bold uppercase tracking-[0.08em]" style={{ color: MUTED }}>Review</h3>
              <Pick value={show} onChange={setShow} label="Series"
                options={[{ v: "", label: shows.length ? "Pick a series…" : "Nothing looked at yet" }, ...shows.map((s) => ({ v: s.show_rk, label: `${s.show} (${s.intros}/${s.episodes})` }))]} />
              {seasons.length ? (
                <Pick value={season?.key ?? ""} onChange={setSeasonKey} label="Season"
                  options={seasons.map((s) => ({ v: s.key, label: `Season ${s.season} · ${s.intros}/${s.episodes} intros` }))} />
              ) : null}
            </div>
            {note ? (
              <div className="mb-2.5 rounded-xl px-3 py-2 text-[12px]" style={{ background: "rgba(255,255,255,0.03)", boxShadow: `inset 0 0 0 1px ${note.ok ? "rgba(255,255,255,0.07)" : AMBER + "55"}`, color: SOFT }}>{note.text}</div>
            ) : null}
            {!show ? (
              <div className="text-[12px]" style={{ color: DIM }}>Pick a series to see each episode's times, move a season's intro, or take a button away.</div>
            ) : !season ? (
              <div className="text-[12px]" style={{ color: MUTED }}>{loadingShow ? "Loading…" : "Nothing on record for this series."}</div>
            ) : (
              <>
                <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[12px]" style={{ color: season.status === "failed" ? AMBER : SOFT }}>
                    {season.status === "failed" ? `Could not be read${season.error ? `: ${season.error}` : ""}`
                      : season.status === "none" ? "No intro or credits Marquee could be sure of"
                      : `${season.intros} of ${season.episodes} intros · ${season.credits} credits`}
                  </span>
                  <SeasonTools s={season} busy={busy} act={act} />
                </div>
                <div className="hidden grid-cols-[2.25rem_minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_auto] gap-x-3 pb-1 pt-2 text-[11px] font-bold uppercase tracking-[0.08em] sm:grid" style={{ color: DIM }}>
                  <span /><span>Episode</span><span>Intro</span><span>Credits from</span><span className="w-[104px]" />
                </div>
                <ul className="flex max-h-[26rem] flex-col divide-y divide-white/[0.06] overflow-y-auto pr-1">
                  {season.items.map((e) => <EpisodeRow key={e.rk} e={e} busy={busy} act={act} />)}
                </ul>
                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px]" style={{ color: DIM }}>
                  {Object.entries(SRC).filter(([k]) => plex !== false || k !== "plex").map(([k, v]) => (
                    <span key={k} className="inline-flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full" style={{ background: v.color }} />{v.label}</span>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
