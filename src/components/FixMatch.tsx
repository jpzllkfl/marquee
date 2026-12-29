import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import type { MatchCandidate } from "../lib/api";

// Fix Match — re-identify a title that Plex matched to the wrong movie/show (e.g. files
// labelled as the wrong series). Searches the agent's candidates and applies the chosen one.
export default function FixMatch({ target, onClose, onResult }: {
  target: { id: string; title: string; year?: number | null; poster?: string | null };
  onClose: () => void;
  onResult: (msg: string) => void;
}) {
  const [q, setQ] = useState(target.title);
  const [dq, setDq] = useState(target.title);
  const [applying, setApplying] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => { const t = setTimeout(() => setDq(q.trim()), 350); return () => clearTimeout(t); }, [q]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow; document.body.style.overflow = "hidden";
    const f = setTimeout(() => inputRef.current?.focus(), 60);
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = prev; clearTimeout(f); };
  }, [onClose]);

  const { data, isFetching } = useQuery({
    queryKey: ["match", target.id, dq],
    queryFn: () => api.matchSearch(target.id, dq),
    enabled: dq.length >= 2,
    staleTime: 60_000,
  });
  const items = data?.items ?? [];

  async function apply(c: MatchCandidate) {
    setApplying(c.guid);
    const r = await api.matchApply(target.id, c.guid, c.name).catch(() => ({ ok: false }));
    setApplying(null);
    if (r.ok) { onResult(`Re-matched to “${c.name}” — updating…`); onClose(); }
    else { onResult((r as { error?: string }).error || "Couldn’t apply that match"); }
  }

  return createPortal(
    <div className="fixed inset-0 z-[180]" style={{ background: "rgba(4,4,8,0.82)", backdropFilter: "blur(12px)", WebkitBackdropFilter: "blur(12px)" }} onClick={onClose}>
      <div className="mx-auto flex h-full max-w-[720px] flex-col px-4 sm:px-6" style={{ paddingTop: "max(env(safe-area-inset-top), 18px)" }} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-3 py-3">
          <div className="min-w-0 flex-1">
            <div className="text-[12px] font-bold uppercase tracking-[0.18em]" style={{ color: "var(--color-fog-500)" }}>Fix Match</div>
            <div className="truncate text-[18px] font-black">{target.title}{target.year ? ` (${target.year})` : ""}</div>
          </div>
          <button onClick={onClose} className="shrink-0 rounded-xl px-4 py-2.5 text-[14px] font-bold" style={{ background: "rgba(255,255,255,0.08)", color: "#fff" }}>Done</button>
        </div>

        <div className="flex items-center gap-3 rounded-2xl px-4 py-3 ring-1 ring-white/12" style={{ background: "rgba(255,255,255,0.06)" }}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--color-fog-400,#9a9ab0)" strokeWidth="2.2"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.2-3.2" strokeLinecap="round" /></svg>
          <input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search for the correct title…"
            className="w-full bg-transparent text-[16px] font-medium outline-none placeholder:text-fog-600" style={{ color: "var(--color-fog-100)" }} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
          {q ? <button onClick={() => { setQ(""); inputRef.current?.focus(); }} aria-label="Clear" style={{ color: "var(--color-fog-500)" }}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" /></svg></button> : null}
        </div>
        <div className="mb-3 mt-2 text-[12.5px]" style={{ color: "var(--color-fog-500)" }}>{target.id.startsWith("fs") ? "Pick the right film or show. Marquee remembers it for this folder and reads the folder again. Your files are not changed." : "Pick the correct movie or show — this re-identifies it in Plex and re-indexes your library."}</div>

        <div className="min-h-0 flex-1 overflow-y-auto pb-24">
          {isFetching && !items.length ? (
            <div className="grid place-items-center py-16"><div className="h-7 w-7 animate-spin rounded-full border-2 border-white/15 border-t-white/80" /></div>
          ) : items.length ? (
            <div className="flex flex-col gap-2">
              {items.map((c) => (
                <button key={c.guid} onClick={() => apply(c)} disabled={!!applying}
                  className="flex items-start gap-3 rounded-2xl p-3 text-left ring-1 ring-white/10 transition hover:bg-white/[0.06] disabled:opacity-50"
                  style={{ background: "rgba(255,255,255,0.03)" }}>
                  <div className="h-[84px] w-[56px] shrink-0 overflow-hidden rounded-lg" style={{ background: "rgba(255,255,255,0.06)" }}>
                    {c.thumb ? <img src={c.thumb} alt="" loading="lazy" className="h-full w-full object-cover" /> : null}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-[15px] font-bold">{c.name}</span>
                      {c.year ? <span className="shrink-0 text-[13px]" style={{ color: "var(--color-fog-500)" }}>{c.year}</span> : null}
                    </div>
                    {c.summary ? <p className="mt-1 line-clamp-2 text-[12.5px] leading-snug" style={{ color: "var(--color-fog-400)" }}>{c.summary}</p> : null}
                  </div>
                  <span className="shrink-0 self-center whitespace-nowrap rounded-full px-3 py-1.5 text-[12.5px] font-bold" style={{ background: applying === c.guid ? "rgba(255,255,255,0.12)" : "var(--ai,linear-gradient(135deg,#8b6cff,#d16bff))", color: "#fff" }}>
                    {applying === c.guid ? "Applying…" : "Use this"}
                  </span>
                </button>
              ))}
            </div>
          ) : dq.length >= 2 ? (
            <div className="grid place-items-center py-16 text-center">
              <div className="text-[14px] font-bold" style={{ color: "var(--color-fog-300)" }}>No matches found</div>
              <div className="mt-1 text-[12.5px]" style={{ color: "var(--color-fog-500)" }}>Try a different or more exact title.</div>
            </div>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}
