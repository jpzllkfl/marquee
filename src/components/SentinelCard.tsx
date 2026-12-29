/* The sentinel card: is everything Marquee leans on still there? It lists what is down and since
   when, what happened lately, and offers to put the downloads back to work by hand.
   Same surface as the Studio dashboard cards (StudioDeck.tsx). */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import type { SentinelEvent, SentinelRecovery, SentinelThing } from "../lib/api";

const GREEN = "#38d39f", AMBER = "#f2c14e", RED = "#ff5d6c";
const TEXT = "var(--color-fog-100)", SOFT = "var(--color-fog-300)", MUTED = "var(--color-fog-500)", DIM = "var(--color-fog-700,#6a6a80)";
const KIND: Record<string, string> = { drive: "Drive", service: "Service", tunnel: "Outside access" };

function clock(ts: number) {
  const d = new Date(ts * 1000), today = new Date();
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (d.toDateString() === today.toDateString()) return time;
  return `${d.toLocaleDateString([], { month: "short", day: "numeric" })}, ${time}`;
}

function span(seconds: number) {
  const m = Math.max(1, Math.round(seconds / 60));
  if (m < 90) return `${m} min`;
  const h = m / 60;
  return h < 48 ? `${h.toFixed(1)} hours` : `${Math.floor(h / 24)} days`;
}

function DownRow({ t, now }: { t: SentinelThing; now: number }) {
  return (
    <div className="flex min-w-0 items-center gap-3 rounded-xl px-3 py-2.5" style={{ background: `${RED}14`, boxShadow: `inset 0 0 0 1px ${RED}55` }}>
      <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: RED, boxShadow: `0 0 8px ${RED}` }} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-bold" style={{ color: TEXT }}>{t.name}</span>
        <span className="block truncate text-[11.5px]" style={{ color: SOFT }} title={t.detail}>
          {KIND[t.kind] || t.kind}{t.detail ? ` · ${t.detail}` : ""}
        </span>
      </span>
      {t.since ? (
        <span className="shrink-0 text-right text-[11.5px] tabular-nums" style={{ color: SOFT }}>
          <span className="block font-bold" style={{ color: TEXT }}>{span(now - t.since)}</span>
          <span className="block">since {clock(t.since)}</span>
        </span>
      ) : null}
    </div>
  );
}

function EventRow({ e }: { e: SentinelEvent }) {
  const color = e.type === "down" ? RED : e.type === "up" ? GREEN : AMBER;
  return (
    <li className="grid grid-cols-[auto_1fr_auto] items-baseline gap-x-2.5 py-2 first:pt-0 last:pb-0">
      <span className="h-1.5 w-1.5 translate-y-[-1px] rounded-full" style={{ background: color }} />
      <span className="min-w-0 text-[12px] leading-snug" style={{ color: SOFT }}>{e.text}</span>
      <span className="shrink-0 text-[11px] tabular-nums" style={{ color: DIM }}>{clock(e.at)}</span>
    </li>
  );
}

export default function SentinelCard() {
  const qc = useQueryClient();
  const { data, isLoading, isError } = useQuery({ queryKey: ["studio-sentinel"], queryFn: api.studioSentinel, refetchInterval: 30_000 });
  const [mode, setMode] = useState<"" | "ask" | "busy">("");
  const [result, setResult] = useState<SentinelRecovery | null>(null);
  const [allEvents, setAllEvents] = useState(false);

  const run = async () => {
    setMode("busy"); setResult(null);
    const r = await api.studioSentinelRecover().catch((): SentinelRecovery => ({ ok: false, error: "Marquee did not answer." }));
    setResult(r); setMode("");
    qc.invalidateQueries({ queryKey: ["studio-sentinel"] });
  };

  const now = Date.now() / 1000;
  const things = data?.things ?? [];
  const down = things.filter((t) => !t.up && t.everUp);
  const never = things.filter((t) => !t.up && !t.everUp);
  const watched = things.length - never.length;
  const events = data?.events ?? [];
  const shown = allEvents ? events : events.slice(0, 5);
  const waiting = !!data && !data.checkedAt && !things.length;
  const tone = down.length ? RED : GREEN;
  const sub = !data ? (isError ? "Could not ask the server" : "Checking…")
    : waiting ? "The first check runs about a minute after the server starts"
    : <>Checked {data.checkedAt ? clock(data.checkedAt) : "a while ago"} · {watched} {watched === 1 ? "thing" : "things"} watched</>;

  return (
    <section className="relative flex min-w-0 flex-col overflow-hidden rounded-3xl p-4 ring-1 ring-white/[0.08] sm:p-5"
      style={{ background: "linear-gradient(180deg, rgba(255,255,255,0.055), rgba(255,255,255,0.02))", boxShadow: "0 18px 48px -28px rgba(0,0,0,0.9)" }}>
      <div aria-hidden className="pointer-events-none absolute inset-x-6 top-0 h-px" style={{ background: "linear-gradient(90deg,transparent,rgba(255,255,255,0.2),transparent)" }} />
      <header className="mb-3.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <h2 className="font-display text-[15.5px] font-bold leading-tight tracking-tight">Outages</h2>
          <div className="mt-0.5 text-[12px]" style={{ color: MUTED }}>{sub}</div>
        </div>
        <div className="flex h-8 shrink-0 items-center gap-2">
          {mode === "ask" ? (
            <span className="flex items-center gap-1.5 text-[12px] font-bold" style={{ color: TEXT }}>
              <span className="hidden sm:inline">Recheck and restart downloads?</span>
              <span className="sm:hidden">Run it?</span>
              <button onClick={run} className="h-8 rounded-full px-3" style={{ background: AMBER, color: "#2a1f06" }}>Yes</button>
              <button onClick={() => setMode("")} className="h-8 rounded-full px-3" style={{ background: "rgba(255,255,255,0.1)" }}>No</button>
            </span>
          ) : (
            <button onClick={() => setMode("ask")} disabled={mode === "busy" || !data || data.recovering}
              title="Recheck broken torrents, resume SABnzbd if it stopped itself, and have Sonarr and Radarr look at their downloads again. Nothing is deleted."
              className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[12px] font-bold ring-1 ring-white/10 transition hover:ring-white/30 disabled:opacity-50"
              style={{ background: "rgba(255,255,255,0.05)", color: "var(--color-brand-soft)" }}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden><path d="M21 12a9 9 0 1 1-2.6-6.4M21 3v6h-6" strokeLinecap="round" strokeLinejoin="round" /></svg>
              {mode === "busy" || data?.recovering ? "Running…" : "Run recovery"}
            </button>
          )}
        </div>
      </header>

      {isLoading || waiting ? (
        <div className="grid flex-1 place-items-center py-8 text-center text-[12.5px]" style={{ color: MUTED }}>{waiting ? "Nothing checked yet." : "Checking…"}</div>
      ) : !data ? (
        <div className="grid flex-1 place-items-center py-8 text-center text-[12.5px]" style={{ color: MUTED }}>The outage watch is not answering.</div>
      ) : (
        <div className="flex flex-col gap-3.5">
          {down.length ? (
            <div className="flex flex-col gap-2">
              {down.map((t) => <DownRow key={t.id} t={t} now={now} />)}
            </div>
          ) : (
            <div className="flex items-center gap-3 rounded-xl px-3 py-2.5" style={{ background: "rgba(255,255,255,0.03)", boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.07)" }}>
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: tone, boxShadow: `0 0 8px ${tone}` }} />
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-bold" style={{ color: TEXT }}>Everything is up</span>
                <span className="block truncate text-[11.5px]" style={{ color: MUTED }}>Drives, services and outside access all answered the last check</span>
              </span>
            </div>
          )}

          {data.recoveryPending && !down.some((t) => t.download) ? (
            <div className="text-[12px]" style={{ color: SOFT }}>The download drive just came back. Recovery runs by itself once it has answered twice.</div>
          ) : null}

          {result ? (
            <div className="rounded-xl px-3 py-2.5 text-[12px] leading-snug" style={{ background: "rgba(255,255,255,0.03)", boxShadow: `inset 0 0 0 1px ${result.ok ? "rgba(255,255,255,0.07)" : AMBER + "55"}`, color: SOFT }}>
              {result.error ? result.error : result.actions?.length ? (
                <ul className="flex flex-col gap-1">
                  {result.actions.map((a, i) => (
                    <li key={i} className="flex items-baseline gap-2">
                      <span className="h-1.5 w-1.5 shrink-0 translate-y-[-1px] rounded-full" style={{ background: a.ok ? GREEN : AMBER }} />
                      <span>{a.text}</span>
                    </li>
                  ))}
                </ul>
              ) : (result.summary || "Nothing to do.")}
            </div>
          ) : null}

          {never.length ? (
            <div className="text-[11.5px] leading-snug" style={{ color: DIM }}>
              Never reachable since the watch began, so not alerted on: {never.map((t) => t.name).join(", ")}
            </div>
          ) : null}

          <div className={shown.length ? "" : "hidden"}>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-[11px] font-bold uppercase tracking-[0.08em]" style={{ color: MUTED }}>Recent</h3>
              {events.length > 5 ? (
                <button onClick={() => setAllEvents(!allEvents)} className="text-[11.5px] font-bold" style={{ color: "var(--color-brand-soft)" }}>
                  {allEvents ? "Show fewer" : `Show all ${events.length}`}
                </button>
              ) : null}
            </div>
            {shown.length ? (
              <ul className={`flex flex-col divide-y divide-white/[0.06] ${allEvents ? "max-h-72 overflow-y-auto pr-1" : ""}`}>
                {shown.map((e, i) => <EventRow key={`${e.at}-${i}`} e={e} />)}
              </ul>
            ) : (
              <div className="text-[12px]" style={{ color: MUTED }}>No outages on record.</div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
