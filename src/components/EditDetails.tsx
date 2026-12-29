import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import type { TitleDetails, TitleDetailValues } from "../lib/api";

// Edit details: the owner types a title's name, year, description, genres and age rating.
// What is typed here wins over what a scan brings until Reset. Only on a server that keeps
// its own library (with Plex, Plex owns these details), and it is the main way to describe a
// home video, which nothing was looked up for.
const field = { background: "var(--glass-field)", border: "1px solid rgba(255,255,255,0.1)", color: "var(--color-fog-100)" } as const;
const muted = { color: "var(--color-fog-500)" } as const;
type Form = { title: string; year: string; summary: string; genres: string; contentRating: string };
type Key = keyof Form;

const toForm = (v?: TitleDetailValues): Form => ({
  title: v?.title || "", year: v?.year ? String(v.year) : "", summary: v?.summary || "",
  genres: (v?.genres || []).join(", "), contentRating: v?.contentRating || "",
});

export default function EditDetails({ id, title, onClose, onSaved }: { id: string; title: string; onClose: () => void; onSaved?: (msg: string) => void }) {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ["item-details", id], queryFn: () => api.itemDetails(id), staleTime: 0, gcTime: 0 });
  const [d, setD] = useState<TitleDetails | null>(null);
  const [f, setF] = useState<Form>(toForm());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => { if (data) { setD(data); setF(toForm(data.values)); if (!data.ok) setErr(data.error || "These details could not be loaded."); } }, [data]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow; document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, [onClose]);

  const edited = new Set(d?.edited || []);
  const set = (k: Key, v: string) => setF((o) => ({ ...o, [k]: v }));
  // every list, page and search result is built again with the new words
  const refreshAll = () => { qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== "item-details" }); };

  async function save() {
    setBusy(true); setErr("");
    const r = await api.itemDetailsSave(id, {
      title: f.title, year: f.year.trim() ? Number(f.year) : null, summary: f.summary,
      genres: f.genres.split(",").map((g) => g.trim()).filter(Boolean), contentRating: f.contentRating || null,
    }).catch(() => ({ ok: false, error: "The server did not answer." } as TitleDetails));
    setBusy(false);
    if (!r.ok) { setErr(r.error || "The details could not be saved."); return; }
    refreshAll(); onSaved?.("Details saved"); onClose();
  }
  async function reset(what: Key[] | "all") {
    setBusy(true); setErr("");
    const r = await api.itemDetailsSave(id, { reset: what }).catch(() => ({ ok: false, error: "The server did not answer." } as TitleDetails));
    setBusy(false);
    if (!r.ok) { setErr(r.error || "That could not be reset."); return; }
    refreshAll();
    if (what === "all") { onSaved?.("Details reset"); onClose(); return; }
    setD(r);
    const back = toForm(r.values);
    setF((o) => { const n = { ...o }; for (const k of what) n[k] = back[k]; return n; });   // only that field: the rest keep what is being typed
  }

  const Label = ({ k, children }: { k: Key; children: React.ReactNode }) => (
    <div className="mb-1.5 flex items-center justify-between gap-3">
      <label htmlFor={"ed-" + k} className="text-[11.5px] font-bold uppercase tracking-[0.12em]" style={muted}>{children}</label>
      {edited.has(k) ? <button type="button" disabled={busy} onClick={() => reset([k])} className="text-[12px] font-bold transition hover:opacity-80 disabled:opacity-50" style={{ color: "var(--color-brand-soft)" }}>Reset</button> : null}
    </div>
  );
  const input = "w-full rounded-xl px-3.5 text-[15px] font-medium outline-none transition focus:border-white/25";

  return createPortal(
    <div className="fixed inset-0 z-[180] overflow-y-auto" style={{ background: "rgba(4,4,8,0.82)", backdropFilter: "blur(12px)", WebkitBackdropFilter: "blur(12px)" }} onClick={onClose}>
      <div className="mx-auto max-w-[640px] px-4 pb-16 sm:px-6" style={{ paddingTop: "max(env(safe-area-inset-top), 18px)" }} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-3 py-3">
          <div className="min-w-0 flex-1">
            <div className="text-[12px] font-bold uppercase tracking-[0.18em]" style={muted}>Edit details</div>
            <div className="break-words text-[18px] font-black leading-snug">{title}</div>
          </div>
          <button onClick={onClose} className="shrink-0 rounded-xl px-4 py-2.5 text-[14px] font-bold" style={{ background: "rgba(255,255,255,0.08)", color: "#fff" }}>Cancel</button>
        </div>

        {isLoading || !d ? (
          <div className="grid place-items-center py-16"><div className="h-7 w-7 animate-spin rounded-full border-2 border-white/15 border-t-white/80" /></div>
        ) : !d.ok ? (
          <div className="rounded-2xl px-4 py-6 text-center text-[14px] font-semibold" style={{ background: "rgba(255,255,255,0.05)", color: "var(--color-fog-300)" }}>{err}</div>
        ) : (
          <form className="flex flex-col gap-4 rounded-2xl p-4 sm:p-5" style={{ background: "var(--glass-sheet)", border: "1px solid var(--glass-line)" }} onSubmit={(e) => { e.preventDefault(); if (!busy) save(); }}>
            <p className="text-[12.5px] leading-relaxed" style={muted}>
              {d.homeVideo ? "Describe this video. What you type stays when the library is scanned again." : "What you type here stays when the library is scanned again. Reset puts back what the scan found."}
            </p>
            <div>
              <Label k="title">Title</Label>
              <input id="ed-title" className={input + " h-11"} style={field} value={f.title} maxLength={200} onChange={(e) => set("title", e.target.value)} />
            </div>
            <div className="flex flex-wrap gap-4">
              <div className="w-[120px]">
                <Label k="year">Year</Label>
                <input id="ed-year" className={input + " h-11"} style={field} value={f.year} inputMode="numeric" maxLength={4} onChange={(e) => set("year", e.target.value.replace(/\D/g, ""))} />
              </div>
              <div className="min-w-[160px] flex-1">
                <Label k="contentRating">Age rating</Label>
                <select id="ed-contentRating" className={input + " h-11"} style={field} value={f.contentRating} onChange={(e) => set("contentRating", e.target.value)}>
                  <option value="">None</option>
                  {(d.ratings || []).map((r) => <option key={r} value={r}>{r}</option>)}
                  {f.contentRating && !(d.ratings || []).includes(f.contentRating) ? <option value={f.contentRating}>{f.contentRating}</option> : null}
                </select>
              </div>
            </div>
            <div>
              <Label k="summary">Description</Label>
              <textarea id="ed-summary" className={input + " min-h-[132px] resize-y py-2.5 leading-relaxed"} style={field} value={f.summary} maxLength={4000} onChange={(e) => set("summary", e.target.value)} />
            </div>
            <div>
              <Label k="genres">Genres</Label>
              <input id="ed-genres" className={input + " h-11"} style={field} value={f.genres} placeholder="Separate with commas" onChange={(e) => set("genres", e.target.value)} />
            </div>
            {err ? <div className="rounded-xl px-3.5 py-2.5 text-[13px] font-semibold" role="alert" style={{ background: "rgba(255,122,122,0.1)", border: "1px solid rgba(255,122,122,0.35)", color: "#ff9a9a" }}>{err}</div> : null}
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button type="submit" disabled={busy || !f.title.trim()} className="h-11 rounded-xl px-6 text-[14.5px] font-bold text-white transition active:scale-[0.97] disabled:opacity-50" style={{ background: "var(--ai,linear-gradient(135deg,#8b6cff,#d16bff))" }}>{busy ? "Saving…" : "Save"}</button>
              {edited.size ? <button type="button" disabled={busy} onClick={() => reset("all")} className="h-11 rounded-xl px-4 text-[13.5px] font-bold transition active:scale-[0.97] disabled:opacity-50" style={{ background: "var(--glass-chip)", color: "var(--color-fog-100)", border: "1px solid rgba(255,255,255,0.12)" }}>Reset all</button> : null}
            </div>
          </form>
        )}
      </div>
    </div>,
    document.body,
  );
}
