import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import type { Row, RowSpec } from "../lib/api";

// Reorder / hide rows and add your own (a Genre or one of your Lists). Saved per profile
// per scope ("home" or a library kind). The home/library query is invalidated on save.
export default function EditRows({ scope, rows, onClose }: { scope: string; rows: Row[]; onClose: () => void }) {
  const qc = useQueryClient();
  const [order, setOrder] = useState<Row[]>(rows.filter((r) => r.id !== "continue"));
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [custom, setCustom] = useState<RowSpec[]>([]);
  const [adding, setAdding] = useState(false);
  const [genres, setGenres] = useState<string[]>([]);
  const [lists, setLists] = useState<{ id: string; name: string }[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.layoutGet(scope).then((l) => { if (l.custom) setCustom(l.custom); if (l.hidden) setHidden(new Set(l.hidden)); }).catch(() => {});
    api.genres(scope === "home" ? "movies" : scope).then((d) => setGenres(d.genres || [])).catch(() => {});
    api.lists().then((d) => setLists(d.lists)).catch(() => {});
  }, [scope]);

  const move = (i: number, dir: number) => {
    const j = i + dir; if (j < 0 || j >= order.length) return;
    const n = [...order]; [n[i], n[j]] = [n[j], n[i]]; setOrder(n);
  };
  const toggleHide = (id: string) => setHidden((h) => { const n = new Set(h); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const addGenre = (g: string) => { const spec: RowSpec = { id: `custom-genre-${g}`, title: g, type: "genre", genre: g }; setCustom((c) => [...c, spec]); setOrder((o) => [...o, { id: spec.id!, title: g, items: [] }]); setAdding(false); };
  const addList = (l: { id: string; name: string }) => { const spec: RowSpec = { id: `list-${l.id}`, title: l.name, type: "list", listId: l.id }; setCustom((c) => [...c, spec]); setOrder((o) => (o.some((x) => x.id === spec.id) ? o : [...o, { id: spec.id!, title: l.name, items: [] }])); setAdding(false); };

  const save = async () => {
    setBusy(true);
    const orderIds = order.filter((r) => !hidden.has(r.id)).map((r) => r.id);
    await api.layoutSave(scope, { order: orderIds, hidden: [...hidden], custom }).catch(() => {});
    qc.invalidateQueries({ queryKey: scope === "home" ? ["home"] : ["libhome", scope] });
    setBusy(false); onClose();
  };
  const reset = async () => { setBusy(true); await api.layoutSave(scope, { order: [], hidden: [], custom: [] }).catch(() => {}); qc.invalidateQueries({ queryKey: scope === "home" ? ["home"] : ["libhome", scope] }); setBusy(false); onClose(); };

  return createPortal(
    <div className="fixed inset-0 z-[120] flex items-end sm:items-center sm:justify-center" style={{ background: "var(--glass-scrim)", backdropFilter: "blur(12px)" }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="flex max-h-[88vh] w-full flex-col overflow-hidden rounded-t-3xl sm:max-w-[560px] sm:rounded-3xl" style={{ background: "var(--glass-sheet)", backdropFilter: "var(--glass-blur)", WebkitBackdropFilter: "var(--glass-blur)", border: "1px solid rgba(255,255,255,0.1)", paddingBottom: "env(safe-area-inset-bottom)" }}>
        <div className="flex items-center justify-between px-5 pb-3 pt-5">
          <div><div className="font-display text-[18px] font-bold">Edit rows</div><div className="text-[12.5px]" style={{ color: "var(--color-fog-500)" }}>Reorder, hide, or add your own</div></div>
          <button onClick={onClose} className="grid h-8 w-8 place-items-center rounded-full" style={{ background: "rgba(255,255,255,0.08)" }}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2"><path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" /></svg></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-2">
          {order.map((r, i) => {
            const hide = hidden.has(r.id);
            const isCustom = r.id.startsWith("custom-") || r.id.startsWith("list-");
            return (
              <div key={r.id} className="mb-2 flex items-center gap-3 rounded-xl px-3 py-2.5" style={{ background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.07)", opacity: hide ? 0.5 : 1 }}>
                <div className="flex flex-col">
                  <button onClick={() => move(i, -1)} className="text-fog-500 disabled:opacity-30" disabled={i === 0}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="m6 15 6-6 6 6" strokeLinecap="round" strokeLinejoin="round" /></svg></button>
                  <button onClick={() => move(i, 1)} className="text-fog-500 disabled:opacity-30" disabled={i === order.length - 1}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" /></svg></button>
                </div>
                <div className="min-w-0 flex-1 truncate text-[13.5px] font-bold">{r.title}{isCustom ? <span className="ml-2 rounded px-1.5 py-0.5 text-[9.5px] font-bold uppercase" style={{ background: "rgba(139,108,255,0.18)", color: "#b6a4ff" }}>{r.id.startsWith("list-") ? "List" : "Custom"}</span> : null}</div>
                <button onClick={() => toggleHide(r.id)} aria-label="Toggle" className="grid h-8 w-8 place-items-center rounded-lg" style={{ background: "rgba(255,255,255,0.05)", color: hide ? "var(--color-fog-600,#6a6a80)" : "var(--color-brand-soft)" }}>
                  {hide ? <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m3 3 18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.9 5.1A9 9 0 0 1 21 12a9.3 9.3 0 0 1-2.2 3M6.6 6.6A9.2 9.2 0 0 0 3 12a9 9 0 0 0 10.5 7.4" strokeLinecap="round" /></svg>
                    : <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" /><circle cx="12" cy="12" r="3" /></svg>}
                </button>
              </div>
            );
          })}
          {adding ? (
            <div className="mt-2 rounded-xl p-3" style={{ background: "rgba(139,108,255,0.08)", border: "1px solid rgba(139,108,255,0.3)" }}>
              <div className="mb-2 text-[12px] font-bold" style={{ color: "var(--color-fog-400,#9a9ab0)" }}>Add a row from…</div>
              {lists.length ? <><div className="mb-1 text-[11px] font-bold uppercase tracking-wide" style={{ color: "var(--color-fog-600,#6a6a80)" }}>Your lists</div><div className="mb-3 flex flex-wrap gap-2">{lists.map((l) => <button key={l.id} onClick={() => addList(l)} className="rounded-full px-3 py-1.5 text-[12px] font-bold" style={{ background: "var(--ai,linear-gradient(135deg,#8b6cff,#d16bff))", color: "#fff" }}>{l.name}</button>)}</div></> : null}
              <div className="mb-1 text-[11px] font-bold uppercase tracking-wide" style={{ color: "var(--color-fog-600,#6a6a80)" }}>Genre</div>
              <div className="flex flex-wrap gap-2">{genres.slice(0, 24).map((g) => <button key={g} onClick={() => addGenre(g)} className="rounded-full px-3 py-1.5 text-[12px] font-semibold" style={{ background: "rgba(255,255,255,0.06)", color: "var(--color-fog-300)" }}>{g}</button>)}</div>
            </div>
          ) : (
            <button onClick={() => setAdding(true)} className="mb-2 mt-1 w-full rounded-xl border border-dashed py-3 text-[13px] font-bold" style={{ borderColor: "rgba(139,108,255,0.4)", color: "var(--color-brand-soft)" }}>＋ Add a row</button>
          )}
        </div>
        <div className="flex items-center gap-3 border-t border-white/10 px-4 py-3">
          <button onClick={reset} disabled={busy} className="text-[13px] font-bold" style={{ color: "var(--color-fog-500)" }}>Reset</button>
          <div className="flex-1" />
          <button onClick={onClose} className="rounded-xl px-4 py-2.5 text-[13.5px] font-bold" style={{ background: "rgba(255,255,255,0.08)", color: "#fff" }}>Cancel</button>
          <button onClick={save} disabled={busy} className="rounded-xl px-5 py-2.5 text-[13.5px] font-bold text-white disabled:opacity-60" style={{ background: "var(--ai,linear-gradient(135deg,#8b6cff,#d16bff))" }}>{busy ? "Saving…" : "Save"}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
