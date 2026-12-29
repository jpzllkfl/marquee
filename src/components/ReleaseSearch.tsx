import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import type { Release } from "../lib/api";

const ACCENT = "#8b6cff", GREEN = "#38d39f", AMBER = "#f2c14e";
const gb = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.round(b / 1e6)} MB`);
const age = (h: number | null) => (h == null ? "" : h < 24 ? `${Math.round(h)}h` : h < 720 ? `${Math.round(h / 24)}d` : `${Math.round(h / 720)}mo`);

function Shell({ title, sub, onClose, children }: { title: string; sub?: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-[95] flex items-end justify-center sm:items-center sm:p-4" onClick={onClose} style={{ background: "var(--glass-scrim)", backdropFilter: "blur(8px)" }}>
      <div onClick={(e) => e.stopPropagation()} className="flex max-h-[88vh] w-full flex-col overflow-hidden rounded-t-[26px] ring-1 ring-white/12 sm:max-h-[84vh] sm:max-w-[720px] sm:rounded-[26px]" style={{ background: "var(--glass-sheet)", backdropFilter: "var(--glass-blur)", WebkitBackdropFilter: "var(--glass-blur)", boxShadow: "0 -20px 70px -20px rgba(0,0,0,0.9)" }}>
        <div className="flex items-center justify-between gap-3 border-b border-white/[0.06] px-5 py-4">
          <div className="min-w-0">
            <h3 className="truncate font-display text-[17px] font-bold">{title}</h3>
            {sub ? <div className="mt-0.5 text-[12px]" style={{ color: "var(--color-fog-500)" }}>{sub}</div> : null}
          </div>
          <button onClick={onClose} aria-label="Close" className="grid h-9 w-9 shrink-0 place-items-center rounded-full ring-1 ring-white/10" style={{ background: "rgba(255,255,255,0.08)" }}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3"><path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" /></svg></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 pb-[calc(env(safe-area-inset-bottom)+16px)]">{children}</div>
      </div>
    </div>
  );
}

// ── Manual release picker (movie, or a show season/episode) ──────────────────
export function ReleaseSearchModal({ tmdb, type, title, season, episode, onClose }: { tmdb: number; type: "movie" | "tv"; title: string; season?: number; episode?: number; onClose: () => void }) {
  const { data, isFetching } = useQuery({ queryKey: ["releases", tmdb, type, season, episode], queryFn: () => api.studioReleases(tmdb, type, season, episode), staleTime: 60_000 });
  const [grabbing, setGrabbing] = useState<string | null>(null);
  const [grabbed, setGrabbed] = useState<Set<string>>(new Set());
  const [showRejected, setShowRejected] = useState(false);
  const grab = async (r: Release) => {
    setGrabbing(r.guid);
    const res = await api.studioReleaseGrab(type, r.guid, r.indexerId).catch(() => ({ ok: false }));
    if (res.ok) setGrabbed((s) => new Set(s).add(r.guid));
    setGrabbing(null);
  };
  const all = data?.releases ?? [];
  const list = (showRejected ? all : all.filter((r) => r.approved)).sort((a, b) => (b.score - a.score) || ((b.seeders ?? 0) - (a.seeders ?? 0))).slice(0, 80);
  const sub = season != null ? (episode != null ? `Season ${season} · Episode ${episode}` : `Season ${season}`) : undefined;
  const rejCount = all.length - all.filter((r) => r.approved).length;
  return (
    <Shell title={`Find a release · ${title}`} sub={sub} onClose={onClose}>
      {isFetching && !data ? (
        <div className="flex items-center justify-center gap-3 py-16" style={{ color: "var(--color-fog-500)" }}>
          <svg className="animate-spin" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={ACCENT} strokeWidth="2.6"><path d="M12 3a9 9 0 1 0 9 9" strokeLinecap="round" /></svg>
          Searching your indexers…
        </div>
      ) : !data?.ok ? (
        <div className="py-12 text-center text-[13.5px]" style={{ color: "#ff9a9a" }}>{data?.error || "Search failed."}</div>
      ) : (
        <>
          {rejCount > 0 ? (
            <button onClick={() => setShowRejected((x) => !x)} className="mb-2 text-[12px] font-semibold" style={{ color: "var(--color-fog-400,#9a9ab0)" }}>
              {showRejected ? "Hide" : "Show"} {rejCount} rejected (wrong quality, already have it, etc.)
            </button>
          ) : null}
          {list.length === 0 ? <div className="py-12 text-center text-[13.5px]" style={{ color: "var(--color-fog-500)" }}>No acceptable releases found.</div> : null}
          <div className="flex flex-col gap-2">
            {list.map((r) => {
              const done = grabbed.has(r.guid);
              return (
                <div key={r.guid} className="flex items-center gap-3 rounded-xl p-3 ring-1 ring-white/[0.07]" style={{ background: r.approved ? "rgba(255,255,255,0.03)" : "rgba(255,93,108,0.05)" }}>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-semibold" title={r.title}>{r.title}</div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11.5px]" style={{ color: "var(--color-fog-500)" }}>
                      {r.quality ? <span className="font-bold" style={{ color: AMBER }}>{r.quality}</span> : null}
                      <span>{gb(r.size)}</span>
                      {r.protocol === "torrent" ? <span style={{ color: (r.seeders ?? 0) > 5 ? GREEN : undefined }}>{r.seeders ?? 0} seed</span> : <span>usenet</span>}
                      {r.ageHours != null ? <span>{age(r.ageHours)}</span> : null}
                      <span className="truncate">{r.indexer}</span>
                      {!r.approved && r.rejected ? <span style={{ color: "#ff9a9a" }}>· {r.rejected}</span> : null}
                    </div>
                  </div>
                  <button onClick={() => grab(r)} disabled={!!grabbing || done} className="shrink-0 rounded-lg px-4 py-2 text-[12.5px] font-bold text-white transition disabled:opacity-60" style={{ background: done ? GREEN : `linear-gradient(135deg, ${ACCENT}, #d16bff)` }}>
                    {done ? "Grabbed ✓" : grabbing === r.guid ? "…" : "Grab"}
                  </button>
                </div>
              );
            })}
          </div>
        </>
      )}
    </Shell>
  );
}

// ── Show manager: owned/missing per season, search/grab from here ────────────
export function ShowManageModal({ tmdb, title, onClose }: { tmdb: number; title: string; onClose: () => void }) {
  const { data, isLoading, refetch } = useQuery({ queryKey: ["show-grid", tmdb], queryFn: () => api.studioShowGrid(tmdb) });
  const [pick, setPick] = useState<{ season?: number; episode?: number } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const autoSeason = async (season: number) => {
    setBusy(`s${season}`); setNote(null);
    const r = await api.studioAutoGrab(tmdb, "tv", season).catch(() => ({ ok: false }));
    setNote(r.ok ? `Grabbed ${(r as { grabbed?: string }).grabbed || "a release"} for Season ${season}.` : "No release found for that season.");
    setBusy(null); setTimeout(() => refetch(), 1500);
  };
  const seasons = (data?.seasons ?? []).filter((s) => s.season > 0);
  return (
    <Shell title={`Episodes · ${title}`} sub={data?.inArr ? "Owned vs missing — search any gap" : undefined} onClose={onClose}>
      {isLoading ? (
        <div className="py-16 text-center text-[13px]" style={{ color: "var(--color-fog-500)" }}>Loading…</div>
      ) : !data?.inArr ? (
        <div className="py-12 text-center text-[13.5px]" style={{ color: "var(--color-fog-500)" }}>This show isn't in Sonarr yet. Request it (or hit “Find a release”) and it'll be added — then you can manage episodes here.</div>
      ) : (
        <>
          {note ? <div className="mb-3 rounded-lg px-3 py-2 text-[12.5px] font-semibold" style={{ background: "rgba(56,211,159,0.12)", color: GREEN }}>{note}</div> : null}
          <div className="flex flex-col gap-3">
            {seasons.map((s) => {
              const missing = s.total - s.owned;
              return (
                <div key={s.season} className="rounded-xl p-3 ring-1 ring-white/[0.07]" style={{ background: "rgba(255,255,255,0.02)" }}>
                  <div className="mb-2 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <span className="font-display text-[15px] font-bold">Season {s.season}</span>
                      <span className="rounded-md px-1.5 py-0.5 text-[11px] font-bold" style={{ background: missing ? "rgba(242,193,78,0.16)" : "rgba(56,211,159,0.16)", color: missing ? AMBER : GREEN }}>{s.owned}/{s.total}{missing ? ` · ${missing} missing` : " · complete"}</span>
                    </div>
                    {missing ? (
                      <div className="flex gap-2">
                        <button onClick={() => autoSeason(s.season)} disabled={busy === `s${s.season}`} className="rounded-lg px-3 py-1.5 text-[12px] font-bold text-white disabled:opacity-60" style={{ background: `linear-gradient(135deg, ${ACCENT}, #d16bff)` }}>{busy === `s${s.season}` ? "Searching…" : "Auto-grab"}</button>
                        <button onClick={() => setPick({ season: s.season })} className="rounded-lg px-3 py-1.5 text-[12px] font-bold ring-1 ring-white/12" style={{ color: "var(--color-fog-200)" }}>Pick release</button>
                      </div>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {s.episodes.map((e) => (
                      <button key={e.episode} onClick={() => setPick({ season: s.season, episode: e.episode })} title={`E${e.episode} · ${e.title || ""}${e.hasFile ? " (owned)" : " (missing)"}`}
                        className="grid h-7 min-w-[30px] place-items-center rounded-md px-1.5 text-[11px] font-bold transition"
                        style={e.hasFile ? { background: "rgba(56,211,159,0.15)", color: GREEN } : { background: "rgba(255,255,255,0.06)", color: "var(--color-fog-400,#9a9ab0)", boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.08)" }}>
                        {e.episode}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
      {pick ? <ReleaseSearchModal tmdb={tmdb} type="tv" title={title} season={pick.season} episode={pick.episode} onClose={() => { setPick(null); setTimeout(() => refetch(), 1000); }} /> : null}
    </Shell>
  );
}
