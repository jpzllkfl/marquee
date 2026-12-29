import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { api, fmtTime } from "../lib/api";

/* Per-title content report — what the filters found (profanity + scenes), reviewable. */

const CAT_LABEL: Record<string, string> = {
  fword: "F-word", sexual: "Sexual", slur: "Slurs", shit: "S-word", bitch: "Bitch",
  ass: "Ass", damn: "Damn", crude: "Crude", hell: "Hell",
  violence: "Violence", gore: "Gore", drugs: "Drugs", scary: "Scary",
};
const SRC_LABEL: Record<string, string> = { vision: "AI vision", library: "Imported list", manual: "Hand-marked", import: "Imported" };
const SUBS_LABEL: Record<string, string> = { embedded: "Built-in subtitles", ai: "AI-generated subtitles", none: "No subtitles available", pending: "Not scanned yet" };

export default function ContentReport({ id, title, onClose }: { id: string; title: string; onClose: () => void }) {
  const { data, isLoading } = useQuery({ queryKey: ["filter-report", id], queryFn: () => api.filterReport(id) });
  const prof = data?.profanity;
  const scenes = data?.scenes;
  return createPortal(
    <div className="fixed inset-0 z-[180] flex items-center justify-center p-4" onClick={onClose} style={{ background: "var(--glass-scrim)", backdropFilter: "blur(6px)" }}>
      <div className="max-h-[85vh] w-full max-w-[540px] overflow-y-auto rounded-2xl ring-1 ring-white/12" onClick={(e) => e.stopPropagation()} style={{ background: "var(--glass-sheet)", backdropFilter: "var(--glass-blur)", WebkitBackdropFilter: "var(--glass-blur)", boxShadow: "0 30px 80px rgba(0,0,0,0.7)" }}>
        <div className="sticky top-0 flex items-center gap-3 border-b border-white/[0.07] px-5 py-4" style={{ background: "var(--glass-sheet)", backdropFilter: "var(--glass-blur)", WebkitBackdropFilter: "var(--glass-blur)" }}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--color-brand-soft)" strokeWidth="2"><path d="M12 3 4 6v6c0 5 3.5 7.5 8 9 4.5-1.5 8-4 8-9V6l-8-3z" strokeLinejoin="round" /></svg>
          <div className="min-w-0 flex-1"><div className="truncate text-[15px] font-bold">{title}</div><div className="text-[12px]" style={{ color: "var(--color-fog-500)" }}>Content report</div></div>
          <button onClick={onClose} className="grid h-8 w-8 place-items-center rounded-full hover:bg-white/10"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2"><path d="M6 6l12 12M18 6 6 18" strokeLinecap="round" /></svg></button>
        </div>
        <div className="p-5">
          {isLoading || !data ? (
            <div className="grid place-items-center py-14"><div className="h-8 w-8 animate-spin rounded-full border-2 border-white/20 border-t-white/80" /></div>
          ) : (
            <div className="flex flex-col gap-5">
              {/* summary tiles */}
              <div className="grid grid-cols-3 gap-2.5">
                {[{ k: "Language", v: prof?.total ?? 0, s: "words muted", c: "#8b6cff" },
                  { k: "Scenes", v: scenes?.total ?? 0, s: "flagged", c: "#ff5d6c" },
                  { k: "Subtitles", v: SUBS_LABEL[data.subsSource]?.split(" ")[0] ?? "—", s: data.subsSource === "ai" ? "generated" : data.subsSource === "embedded" ? "built-in" : "", c: "#38d39f", text: true }].map((t) => (
                  <div key={t.k} className="rounded-xl p-3 ring-1 ring-white/[0.07]" style={{ background: "rgba(255,255,255,0.03)" }}>
                    <div className="text-[11px] font-semibold" style={{ color: "var(--color-fog-500)" }}>{t.k}</div>
                    <div className={`mt-1 font-extrabold leading-none ${t.text ? "text-[15px]" : "text-[22px]"}`} style={{ color: t.c }}>{t.v}</div>
                    <div className="mt-0.5 text-[10.5px]" style={{ color: "var(--color-fog-600,#6a6a80)" }}>{t.s}</div>
                  </div>
                ))}
              </div>

              {/* profanity breakdown */}
              {prof && prof.total > 0 ? (
                <div>
                  <div className="mb-2 text-[12px] font-bold uppercase tracking-wide" style={{ color: "var(--color-fog-500)" }}>Language — by type</div>
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(prof.byCategory).sort((a, b) => b[1] - a[1]).map(([c, n]) => (
                      <span key={c} className="rounded-full px-2.5 py-1 text-[12px] font-bold" style={{ background: "rgba(139,108,255,0.16)", color: "#c7b6ff" }}>{CAT_LABEL[c] || c} · {n}</span>
                    ))}
                  </div>
                  {prof.topWords.length ? (
                    <div className="mt-2 text-[12px]" style={{ color: "var(--color-fog-500)" }}>Most frequent: {prof.topWords.map(([w, n]) => `${w} (${n})`).join(", ")}</div>
                  ) : null}
                </div>
              ) : null}

              {/* scenes list */}
              {scenes && scenes.total > 0 ? (
                <div>
                  <div className="mb-2 flex items-center gap-2 text-[12px] font-bold uppercase tracking-wide" style={{ color: "var(--color-fog-500)" }}>
                    Flagged scenes
                    <span className="normal-case" style={{ color: "var(--color-fog-600,#6a6a80)" }}>· {Object.entries(scenes.bySource).map(([s, n]) => `${n} ${SRC_LABEL[s] || s}`).join(", ")}</span>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    {scenes.list.map((s, i) => (
                      <div key={i} className="flex items-center gap-3 rounded-lg px-3 py-2 text-[13px]" style={{ background: "rgba(255,255,255,0.03)" }}>
                        <span className="font-mono tabular-nums" style={{ color: "var(--color-fog-300)" }}>{fmtTime(s.start)}–{fmtTime(s.end)}</span>
                        <span className="rounded-md px-1.5 py-0.5 text-[10.5px] font-bold" style={{ background: "rgba(255,93,108,0.16)", color: "#ff9aa4" }}>{CAT_LABEL[s.category] || s.category}</span>
                        <span className="ml-auto text-[11px]" style={{ color: "var(--color-fog-600,#6a6a80)" }}>{SRC_LABEL[s.source] || s.source}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {prof?.total === 0 && scenes?.total === 0 ? (
                <div className="rounded-xl px-4 py-5 text-center text-[13px]" style={{ background: "rgba(56,211,159,0.07)", color: "#8fe3c0" }}>
                  {data.scanned || data.visionScanned ? "Clean — nothing flagged." : "Not scanned yet — long-press the title and choose “Scan for filters.”"}
                </div>
              ) : null}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
