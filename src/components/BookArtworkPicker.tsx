import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";

type Kind = "cover" | "logo" | "background";
const TABS: { k: Kind; label: string }[] = [
  { k: "cover", label: "Cover" },
  { k: "logo", label: "Logo" },
  { k: "background", label: "Background" },
];

export default function BookArtworkPicker({ media, book, onClose, onDone }: {
  media: "audiobook" | "ebook";
  book: { id: string; title: string; author: string };
  onClose: () => void;
  onDone: () => void;
}) {
  const [kind, setKind] = useState<Kind>("cover");
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  const [saving, setSaving] = useState<string | null>(null);
  const { data, isFetching } = useQuery({
    queryKey: ["book-artwork", media, book.id, kind, term],
    queryFn: () => api.bookArtwork(media, book.id, kind, term || undefined),
  });
  const cands = data?.candidates ?? [];
  const isBg = kind === "background";
  const isLogo = kind === "logo";

  const pick = async (url: string) => {
    setSaving(url);
    const r = await api.bookArtworkSet(media, book.id, kind, url).catch(() => ({ ok: false }));
    setSaving(null);
    if (r.ok) onDone();
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center sm:items-center" onClick={onClose}>
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" />
      <div className="relative z-10 flex max-h-[86vh] w-full max-w-[640px] flex-col overflow-hidden rounded-t-3xl sm:rounded-3xl" style={{ background: "var(--glass-sheet)", backdropFilter: "var(--glass-blur)", WebkitBackdropFilter: "var(--glass-blur)", border: "1px solid rgba(255,255,255,0.08)" }} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-white/8 px-5 py-4">
          <div className="min-w-0">
            <h3 className="truncate text-[16px] font-bold">Artwork</h3>
            <div className="truncate text-[12px]" style={{ color: "var(--color-fog-600)" }}>{book.title}{data?.adaptation ? ` · from ${data.adaptation}` : ""}</div>
          </div>
          <button onClick={onClose} className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/8 text-white" aria-label="Close"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="M6 6l12 12M18 6 6 18" strokeLinecap="round" /></svg></button>
        </div>

        {/* tabs */}
        <div className="flex gap-1 px-5 pt-3">
          {TABS.map((t) => (
            <button key={t.k} onClick={() => setKind(t.k)} className="rounded-full px-3.5 py-1.5 text-[13px] font-bold transition"
              style={kind === t.k ? { background: "var(--color-brand)", color: "#fff" } : { background: "rgba(255,255,255,0.06)", color: "var(--color-fog-400)" }}>{t.label}</button>
          ))}
        </div>

        <form onSubmit={(e) => { e.preventDefault(); setTerm(q.trim()); }} className="flex gap-2 px-5 pt-3">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search title, or paste a ThePosterDB set link…"
            className="flex-1 rounded-xl bg-white/[0.06] px-3.5 py-2.5 text-[13px] text-white outline-none ring-1 ring-white/10 focus:ring-white/25" />
          <button type="submit" className="rounded-xl bg-white/10 px-4 py-2.5 text-[13px] font-bold text-white transition hover:bg-white/15">Go</button>
        </form>

        <div className="flex-1 overflow-y-auto p-5">
          {isFetching ? (
            <div className="grid place-items-center py-16"><div className="h-8 w-8 animate-spin rounded-full border-2 border-white/15 border-t-white/80" /></div>
          ) : (
            <div className="grid gap-3" style={{ gridTemplateColumns: isBg ? "repeat(auto-fill, minmax(180px, 1fr))" : "repeat(auto-fill, minmax(96px, 1fr))" }}>
              {(isLogo || isBg) ? (
                <button onClick={() => pick("__none__")} disabled={!!saving}
                  className="grid aspect-[2/3] place-items-center rounded-lg text-[12px] font-bold ring-1 ring-white/10 transition hover:ring-2 hover:ring-[var(--color-brand)]"
                  style={{ aspectRatio: isBg ? "16/9" : "2/3", background: "#1a1826", color: "var(--color-fog-400)" }}>None</button>
              ) : null}
              {cands.map((c) => (
                <button key={c.url} onClick={() => pick(c.url)} disabled={!!saving}
                  className="group relative overflow-hidden rounded-lg ring-1 ring-white/10 transition hover:ring-2 hover:ring-[var(--color-brand)] disabled:opacity-50"
                  style={{ aspectRatio: isBg ? "16/9" : "2/3", background: "#1a1826" }}>
                  <img src={c.thumb} alt="" loading="lazy" className={isLogo ? "h-full w-full object-contain p-2" : "h-full w-full object-cover"} onError={(e) => { (e.currentTarget as HTMLImageElement).style.opacity = "0"; }} />
                  {saving === c.url ? <div className="absolute inset-0 grid place-items-center bg-black/55"><div className="h-6 w-6 animate-spin rounded-full border-2 border-white/30 border-t-white" /></div> : null}
                </button>
              ))}
              {cands.length === 0 ? <div className="col-span-full py-12 text-center text-[13px]" style={{ color: "var(--color-fog-500)" }}>
                {kind === "cover" ? "No covers found — try a different search." : `No ${kind} art found. Paste a ThePosterDB set link above, or this title may have no screen adaptation.`}
              </div> : null}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
