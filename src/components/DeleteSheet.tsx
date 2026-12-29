import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";

// Delete a title's files (servers on their own library, once the owner allowed it in Settings).
// This sheet is the confirmation: it lists exactly which files go and how much space they take,
// and nothing is removed until the red button is pressed. For a series one control chooses the
// whole show, a season or a single episode.
const size = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(b >= 1e10 ? 0 : 1)} GB` : b >= 1e6 ? `${Math.round(b / 1e6)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);
const field = { background: "var(--glass-field)", border: "1px solid rgba(255,255,255,0.1)", color: "var(--color-fog-100)" } as const;

export default function DeleteSheet({ target, onClose, onDone }: {
  target: { id: string; title: string; kind?: string };
  onClose: () => void;
  onDone: (msg: string, gone: boolean) => void;
}) {
  const isShow = target.kind === "show";
  const [season, setSeason] = useState("");     // "" = the whole show
  const [episode, setEpisode] = useState("");   // "" = the whole season
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ["delete-plan", target.id, season, episode],
    queryFn: () => api.deletePlan(target.id, season === "" ? undefined : Number(season), episode || undefined),
    staleTime: 0, gcTime: 0, retry: false,
  });
  const plan = q.data;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose(); };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow; document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, [onClose, busy]);

  const seasons = plan?.seasons ?? [];
  const curSeason = seasons.find((s) => String(s.season) === season);
  const files = plan?.files ?? [];
  const n = files.length;
  const eps = plan?.episodes ?? 0;
  const what = !plan?.ok ? "" : plan.scope === "film" ? "this film" : plan.scope === "show" ? `the whole show, ${eps} episode${eps === 1 ? "" : "s"}`
    : plan.scope === "season" ? `season ${season}, ${eps} episode${eps === 1 ? "" : "s"}` : "this episode";

  async function go() {
    if (!plan?.ok || busy) return;
    setBusy(true); setErr(null);
    const r = await api.deleteFiles(target.id, plan.check || "", season === "" ? undefined : Number(season), episode || undefined)
      .catch(() => ({ ok: false, error: "The server did not answer. Nothing was confirmed as deleted." } as { ok: boolean; error?: string; gone?: boolean; removed?: number; freed?: number; changed?: boolean }));
    setBusy(false);
    if (r.ok) { onDone(n ? `Deleted ${n} file${n === 1 ? "" : "s"}, ${size(r.freed || 0)} freed` : "Removed from the library", !!r.gone); onClose(); return; }
    setErr(r.error || "That could not be deleted.");
    q.refetch();
  }

  return createPortal(
    <div className="fixed inset-0 z-[180] grid place-items-center overflow-y-auto p-4" style={{ background: "rgba(4,4,8,0.82)", backdropFilter: "blur(12px)", WebkitBackdropFilter: "blur(12px)" }} onClick={() => { if (!busy) onClose(); }}>
      <div role="dialog" aria-label="Delete files" className="w-full max-w-[560px] rounded-3xl p-5 ring-1 ring-white/12 sm:p-6" style={{ background: "var(--glass-sheet), rgba(15,14,25,0.92)", boxShadow: "0 30px 80px rgba(0,0,0,0.7)" }} onClick={(e) => e.stopPropagation()}>
        <div className="text-[12px] font-bold uppercase tracking-[0.18em]" style={{ color: "#ff8a94" }}>Delete files</div>
        <div className="mt-1 text-[19px] font-black leading-snug">{target.title}</div>

        {isShow && seasons.length ? (
          <div className="mt-4 flex flex-wrap gap-2">
            <select aria-label="What to delete" value={season} onChange={(e) => { setSeason(e.target.value); setEpisode(""); setErr(null); }} className="min-w-0 flex-1 rounded-xl px-3 py-2.5 text-[14px] font-semibold outline-none" style={field}>
              <option value="">The whole show</option>
              {seasons.map((s) => <option key={s.season} value={String(s.season)}>{s.season === 0 ? "Specials" : `Season ${s.season}`} ({s.episodes.length} episode{s.episodes.length === 1 ? "" : "s"})</option>)}
            </select>
            {curSeason ? (
              <select aria-label="Which episode" value={episode} onChange={(e) => { setEpisode(e.target.value); setErr(null); }} className="min-w-0 flex-1 rounded-xl px-3 py-2.5 text-[14px] font-semibold outline-none" style={field}>
                <option value="">The whole season</option>
                {curSeason.episodes.map((e) => <option key={e.id} value={e.id}>Episode {e.episode}{e.title ? `: ${e.title}` : ""}</option>)}
              </select>
            ) : null}
          </div>
        ) : null}

        {q.isLoading ? (
          <div className="grid place-items-center py-10"><div className="h-7 w-7 animate-spin rounded-full border-2 border-white/15 border-t-white/80" /></div>
        ) : !plan?.ok ? (
          <p className="mt-4 text-[14px] leading-relaxed" style={{ color: "#ffb3ba" }}>{plan?.error || "This cannot be deleted from here."}</p>
        ) : (
          <>
            <p className="mt-4 text-[14px] leading-relaxed" style={{ color: "var(--color-fog-200,#d6d6e4)" }}>
              {n ? <>This deletes {what} from your disk: <b>{n} file{n === 1 ? "" : "s"}, {size(plan.bytes || 0)}</b>. It cannot be undone.</>
                : <>The file is already gone from your disk. This takes {what} out of the library.</>}
            </p>
            {n ? (
              <ul className="mt-3 max-h-[38vh] overflow-y-auto rounded-2xl p-2 text-[12.5px]" style={{ background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.07)" }}>
                {files.map((f) => (
                  <li key={f.path} className="flex items-start justify-between gap-3 rounded-lg px-2 py-1.5">
                    <span className="min-w-0 font-medium" style={{ color: "var(--color-fog-200,#d6d6e4)", overflowWrap: "anywhere" }}>{f.path}</span>
                    <span className="shrink-0 whitespace-nowrap font-semibold" style={{ color: "var(--color-fog-500)" }}>{size(f.size)}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            {plan.folderNote ? <p className="mt-2 text-[12.5px]" style={{ color: "var(--color-fog-500)" }}>{plan.folderNote}</p> : null}
            {plan.blocked ? <p className="mt-3 rounded-2xl px-3.5 py-3 text-[13.5px] leading-relaxed" style={{ background: "rgba(242,193,78,0.1)", color: "#f2c14e" }}>{plan.blocked}</p> : null}
          </>
        )}
        {err ? <p className="mt-3 rounded-2xl px-3.5 py-3 text-[13.5px] leading-relaxed" style={{ background: "rgba(255,93,108,0.1)", color: "#ff9aa3" }}>{err}</p> : null}

        <div className="mt-5 flex justify-end gap-2">
          <button onClick={onClose} disabled={busy} className="rounded-xl px-5 py-2.5 text-[14px] font-bold disabled:opacity-50" style={{ background: "rgba(255,255,255,0.08)", color: "#fff" }}>Cancel</button>
          {plan?.ok && !plan.blocked ? (
            <button onClick={go} disabled={busy || q.isFetching} className="rounded-xl px-5 py-2.5 text-[14px] font-bold text-white disabled:opacity-60" style={{ background: "#e5364a" }}>
              {busy ? "Deleting…" : n ? `Delete ${n} file${n === 1 ? "" : "s"}` : "Remove from library"}
            </button>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}
