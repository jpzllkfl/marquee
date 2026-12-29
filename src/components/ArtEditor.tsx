import { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import type { ArtTarget, ArtOption } from "../lib/api";

const ACCENT = "#8b6cff", GREEN = "#38d39f", RED = "#ff5d6c";
const NONE = "__none__";   // explicit "no logo" sentinel

export function kindsFor(type: string, part?: "season" | "episode"): { id: string; label: string; aspect: string }[] {
  if (part === "season") return [{ id: "poster", label: "Poster", aspect: "2 / 3" }];
  if (part === "episode") return [{ id: "still", label: "Picture", aspect: "16 / 9" }];
  if (type === "collection") return [
    { id: "cardArt", label: "Card", aspect: "16 / 10" },
    { id: "cardLogo", label: "Card Logo", aspect: "16 / 9" },
    { id: "art", label: "Detail BG", aspect: "16 / 9" },
    { id: "artMobile", label: "Mobile Hero", aspect: "2 / 3" },
    { id: "logo", label: "Detail Logo", aspect: "16 / 9" },
    { id: "poster", label: "Poster", aspect: "2 / 3" },
  ];
  if (type === "universe") return [
    { id: "cardArt", label: "Card", aspect: "16 / 10" },
    { id: "cardLogo", label: "Card Logo", aspect: "16 / 9" },
    { id: "art", label: "Detail BG", aspect: "16 / 9" },
    { id: "artMobile", label: "Hero", aspect: "2 / 3" },
    { id: "logo", label: "Detail Logo", aspect: "16 / 9" },
  ];
  return [
    { id: "poster", label: "Poster", aspect: "2 / 3" },
    { id: "art", label: "Detail BG", aspect: "16 / 9" },
    { id: "cardArt", label: "Card BG", aspect: "16 / 10" },
    { id: "logo", label: "Logo", aspect: "16 / 9" },
  ];
}

export default function ArtEditor({ target, onClose, onApplied, initialKind }: { target: ArtTarget; onClose: () => void; onApplied?: (kind: string, url: string) => void; initialKind?: string }) {
  const kinds = kindsFor(target.type, target.part);
  const [kind, setKind] = useState(kinds.find((k) => k.id === initialKind)?.id ?? kinds[0].id);
  const aspect = kinds.find((k) => k.id === kind)!.aspect;
  const isLogo = kind === "logo" || kind === "cardLogo";   // both logo pickers show the FULL logo (contain), never cropped
  const wide = isLogo || aspect.startsWith("16");
  const { data, isFetching, refetch } = useQuery({ queryKey: ["art-opts", target.type, target.id, kind], queryFn: () => api.studioArtOptions(target.type, target.id, kind) });
  const [chosen, setChosen] = useState<string | null>(null);
  const [urlInput, setUrlInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null);
  const kindLabel = kinds.find((k) => k.id === kind)!.label;
  const flash = (msg: string, ok = true) => { setToast({ msg, ok }); window.setTimeout(() => setToast(null), 2200); };
  const baseRef = useRef<Record<string, string | null>>({});
  const items: ArtOption[] = data?.items ?? [];
  useEffect(() => { setChosen(null); }, [kind]);
  useEffect(() => { if (data && !(kind in baseRef.current)) baseRef.current[kind] = data.override ?? items.find((i) => i.selected)?.key ?? null; }, [data, kind, items]);
  // Guaranteed escape hatch: the phone's back-swipe / back-button closes the modal,
  // so the user is never trapped even if the header close ever slips under the notch.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const poppedRef = useRef(false);
  useEffect(() => {
    window.history.pushState({ mgxModal: true }, "");
    const onPop = () => { poppedRef.current = true; closeRef.current(); };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      // If we were closed some other way (route change, unmount) without the back-entry
      // being consumed, pop it now so it can't silently swallow the user's next Back press.
      if (!poppedRef.current && (window.history.state as { mgxModal?: boolean } | null)?.mgxModal) {
        window.history.back();
      }
    };
  }, []);
  const close = () => { window.history.back(); };
  // After any successful art change, refetch every view so the new (cache-busted) poster
  // URL is pulled instead of the stale one still sitting in React Query's cache.
  const qc = useQueryClient();
  const bustAll = () => { qc.invalidateQueries(); qc.refetchQueries({ type: "active" }); };
  const base = kind in baseRef.current ? baseRef.current[kind] : null;
  const selectedKey = chosen ?? data?.override ?? items.find((i) => i.selected)?.key ?? null;
  const changed = chosen !== null && chosen !== base;
  const currentThumb = (() => {
    if (selectedKey === NONE) return null;
    if (selectedKey) { const c = items.find((i) => i.key === selectedKey); if (c?.thumb) return c.thumb; if (selectedKey.startsWith("http")) return selectedKey; }
    return data?.current ?? null;
  })();
  async function pick(key: string) { setChosen(key); setBusy(true); const r = await api.studioArtSet(target.type, target.id, kind, { key }); setBusy(false); if (r.ok) { flash(`${kindLabel} applied`); onApplied?.(kind, key); bustAll(); } else { flash(r.error || "Couldn't apply", false); refetch(); } }
  async function noLogo() { setChosen(NONE); setBusy(true); const r = await api.studioArtSet(target.type, target.id, kind, { key: NONE }); setBusy(false); if (r.ok) { flash("Logo hidden"); onApplied?.(kind, ""); bustAll(); } else flash(r.error || "Couldn't apply", false); }
  async function applyUrl() {
    const v = urlInput.trim(); if (!v || busy) return;
    // A ThePosterDB *set/user page* link → import the whole set library-wide (download every
    // poster, auto-match each to its movie/show/collection, keep it). A direct image URL just
    // applies here.
    const isTpdbSet = /theposterdb\.com\/(set|user|poster)\//i.test(v) && !/images\.theposterdb\.com/i.test(v);
    if (isTpdbSet) {
      setBusy(true);
      const artKind = (kind === "art" || kind === "cardArt" || kind === "artMobile") ? "background" : "poster";
      const r = await api.studioTpdbImport(v, artKind).catch(() => null);
      setUrlInput(""); setBusy(false);
      if (r?.ok) { flash(`Imported "${r.name}" · ${r.matched}/${r.saved} added to pickers`); bustAll(); setTimeout(() => refetch(), 600); }
      else flash(r?.error || "Couldn't import that set", false);
      return;
    }
    setBusy(true); setChosen(v); const r = await api.studioArtSet(target.type, target.id, kind, { url: v }); setUrlInput(""); setBusy(false);
    if (r.ok) { flash(`${kindLabel} applied`); onApplied?.(kind, v); bustAll(); setTimeout(() => refetch(), 800); } else flash(r.error || "Couldn't apply that URL", false);
  }
  async function uploadFile(file: File | null | undefined) {
    if (!file || busy) return;
    if (!file.type.startsWith("image/")) { flash("That file isn't an image", false); return; }
    setBusy(true);
    const up = await api.studioArtUpload(file).catch(() => ({ ok: false, url: undefined as string | undefined, error: "Upload failed" }));
    if (!up.ok || !up.url) { setBusy(false); flash(up.error || "Upload failed", false); return; }
    setChosen(up.url);
    const r = await api.studioArtSet(target.type, target.id, kind, { url: up.url });
    setBusy(false);
    if (r.ok) { flash(`${kindLabel} uploaded`); onApplied?.(kind, up.url); bustAll(); setTimeout(() => refetch(), 800); }
    else flash(r.error || "Couldn't apply", false);
  }
  async function revert() {
    setBusy(true);
    const r = base != null ? await api.studioArtSet(target.type, target.id, kind, { key: base }) : await api.studioArtSet(target.type, target.id, kind, { clear: true });
    setChosen(base != null ? base : null);
    setBusy(false); if (r.ok) { flash("Reverted"); bustAll(); } else flash(r.error || "Couldn't revert", false); setTimeout(() => refetch(), 500);
  }
  // Back to the picture Marquee would choose by itself. (Revert only undoes what was changed
  // since the sheet was opened; this is for a choice made any time before.)
  async function reset() {
    setBusy(true);
    const r = await api.studioArtSet(target.type, target.id, kind, { clear: true });
    setChosen(null); baseRef.current[kind] = null;
    setBusy(false);
    if (r.ok) { flash("Back to automatic"); bustAll(); } else flash(r.error || "Couldn't reset", false);
    setTimeout(() => refetch(), 500);
  }
  return createPortal(
    <div className="fixed inset-0 z-[200] sm:grid sm:place-items-center sm:p-4" onClick={close} style={{ background: "var(--glass-scrim)", backdropFilter: "blur(10px)" }}>
      <div onClick={(e) => e.stopPropagation()} className="relative flex h-full w-full flex-col overflow-hidden sm:h-auto sm:max-h-[92vh] sm:max-w-[900px] sm:rounded-3xl sm:ring-1 sm:ring-white/12" style={{ background: "var(--glass-sheet)", backdropFilter: "var(--glass-blur)", WebkitBackdropFilter: "var(--glass-blur)" }}>
        {/* Hard top clearance (2.75rem min) so the close ✕ always sits below the status bar, even if env(safe-area) resolves to 0 on the portalled full-screen modal. */}
        <div className="shrink-0 border-b border-white/[0.07] px-4 pb-3 pt-[max(2.75rem,env(safe-area-inset-top))] sm:px-5 sm:pb-4 sm:pt-5">
          <div className="flex items-center gap-3">
            {target.poster ? <img src={target.poster} alt="" className={`${target.part === "episode" ? "h-10 w-[72px]" : "h-14 w-10"} shrink-0 rounded-md object-cover ring-1 ring-white/10`} /> : null}
            <div className="min-w-0 flex-1">
              <h2 className="truncate font-display text-[18px] font-bold leading-tight">{target.title}</h2>
              <div className="text-[12.5px]" style={{ color: "var(--color-fog-500)" }}>{target.part ? (target.sub || "") : target.type === "collection" ? `Collection${target.count ? ` · ${target.count} titles` : ""}` : target.type === "universe" ? "Universe" : (target.year || "")}</div>
            </div>
            {changed ? <button onClick={revert} disabled={busy} className="shrink-0 rounded-full px-3 py-1.5 text-[12px] font-bold ring-1 ring-white/15 transition disabled:opacity-50" style={{ color: "var(--color-fog-200)" }}>↩ Revert</button>
              : data?.override ? <button onClick={reset} disabled={busy} className="shrink-0 rounded-full px-3 py-1.5 text-[12px] font-bold ring-1 ring-white/15 transition disabled:opacity-50" style={{ color: "var(--color-fog-200)" }}>Reset</button> : null}
            <button onClick={close} aria-label="Close" className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/10 text-white transition active:bg-white/25"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3"><path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" /></svg></button>
          </div>
          <div className={kinds.length > 1 ? "mt-3 flex flex-wrap gap-1.5" : "hidden"}>
            {kinds.map((k) => (
              <button key={k.id} onClick={() => setKind(k.id)} className="rounded-full px-3 py-1.5 text-[12px] font-bold transition" style={kind === k.id ? { background: `linear-gradient(135deg, ${ACCENT}, #d16bff)`, color: "#fff" } : { background: "rgba(255,255,255,0.06)", color: "var(--color-fog-400,#9a9ab0)" }}>{k.label}</button>
            ))}
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5"
          onDragOver={(e) => { e.preventDefault(); if (!drag) setDrag(true); }}
          onDragLeave={(e) => { if (e.currentTarget === e.target) setDrag(false); }}
          onDrop={(e) => { e.preventDefault(); setDrag(false); uploadFile(e.dataTransfer.files?.[0]); }}>
          <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => { uploadFile(e.target.files?.[0]); e.currentTarget.value = ""; }} />
          <div className="mb-4 flex items-center gap-2 rounded-xl px-2.5 py-2 ring-1 transition" style={{ background: drag ? `${ACCENT}1e` : "rgba(255,255,255,0.04)", borderColor: "transparent", boxShadow: drag ? `0 0 0 1px ${ACCENT}` : undefined }}>
            <button onClick={() => fileRef.current?.click()} disabled={busy} title="Upload from your device" className="flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-bold text-white transition disabled:opacity-50" style={{ background: `linear-gradient(135deg, ${ACCENT}, #d16bff)` }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3"><path d="M12 16V4m0 0-5 5m5-5 5 5M5 20h14" strokeLinecap="round" strokeLinejoin="round" /></svg>Upload
            </button>
            <input value={urlInput} onChange={(e) => setUrlInput(e.target.value)} onKeyDown={(e) => e.key === "Enter" && applyUrl()} placeholder={typeof window !== "undefined" && window.innerWidth < 640 ? "…or paste an image link" : target.part ? "…drop an image or paste an image link" : "…drop an image, paste an image URL, or paste a ThePosterDB set link"} className="min-w-0 flex-1 bg-transparent text-[13px] outline-none" style={{ color: "var(--color-fog-100)" }} />
            {urlInput.trim() ? <button onClick={applyUrl} disabled={busy} className="shrink-0 rounded-lg px-4 py-1.5 text-[12px] font-bold text-white transition disabled:opacity-40" style={{ background: `linear-gradient(135deg, ${ACCENT}, #d16bff)` }}>{/theposterdb\.com\/(set|user|poster)\//i.test(urlInput) && !/images\./i.test(urlInput) ? "Import set" : "Use"}</button> : null}
          </div>
          {isFetching && !items.length ? <div className="grid place-items-center py-16"><div className="h-8 w-8 animate-spin rounded-full border-2 border-white/15 border-t-white/70" /></div>
            : items.length === 0 ? <div className="py-16 text-center text-[14px]" style={{ color: "var(--color-fog-500)" }}>{isLogo ? "No logo art found for this title." : "No candidates found."}</div>
            : <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${wide ? (typeof window !== "undefined" && window.innerWidth < 640 ? 150 : 200) : 120}px, 1fr))` }}>
                <div className="relative overflow-hidden rounded-lg ring-1" style={{ aspectRatio: aspect, background: isLogo ? "linear-gradient(135deg,#1c1c26,#0f0f16)" : "#14141c", boxShadow: `0 0 0 2px ${ACCENT}` }}>
                  {currentThumb ? <ArtThumb src={currentThumb} logo={isLogo} wide={wide} eager /> : <div className="grid h-full w-full place-items-center text-[11px] font-semibold" style={{ color: "var(--color-fog-500)" }}>{selectedKey === NONE ? "none" : "default"}</div>}
                  <span className="absolute inset-x-0 bottom-0 py-1 text-center text-[10px] font-bold uppercase tracking-wide text-white" style={{ background: `linear-gradient(to top, ${ACCENT}dd, transparent)` }}>Current</span>
                </div>
                {isLogo ? (
                  <button onClick={noLogo} className="group relative grid place-items-center overflow-hidden rounded-lg ring-1 ring-white/[0.08] transition hover:ring-white/25" style={{ aspectRatio: aspect, background: "linear-gradient(135deg,#1c1c26,#0f0f16)", boxShadow: selectedKey === NONE ? `0 0 0 2px ${ACCENT}` : undefined }}>
                    <div className="flex flex-col items-center gap-1.5 text-[12px] font-bold" style={{ color: selectedKey === NONE ? "#fff" : "var(--color-fog-400,#9a9ab0)" }}>
                      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="9" /><path d="m5.6 5.6 12.8 12.8" strokeLinecap="round" /></svg>
                      No logo
                    </div>
                    {selectedKey === NONE ? <span className="absolute right-1.5 top-1.5 grid h-6 w-6 place-items-center rounded-full text-white" style={{ background: ACCENT, boxShadow: `0 2px 10px ${ACCENT}` }}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"><path d="m5 12 5 5 9-11" strokeLinecap="round" strokeLinejoin="round" /></svg></span> : null}
                  </button>
                ) : null}
                {items.map((o, i) => {
                  const sel = selectedKey === o.key;
                  return (
                    <button key={o.key + i} onClick={() => pick(o.key)} className="group relative block overflow-hidden rounded-lg ring-1 ring-white/[0.08] transition hover:ring-white/25" style={{ aspectRatio: aspect, background: isLogo ? "linear-gradient(135deg,#1c1c26,#0f0f16)" : "#14141c", boxShadow: sel ? `0 0 0 2px ${ACCENT}` : undefined }}>
                      {o.thumb ? <ArtThumb src={o.thumb} logo={isLogo} wide={wide} eager={i < 12} /> : null}
                      {sel ? <span className="absolute right-1.5 top-1.5 grid h-6 w-6 place-items-center rounded-full text-white" style={{ background: ACCENT, boxShadow: `0 2px 10px ${ACCENT}` }}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"><path d="m5 12 5 5 9-11" strokeLinecap="round" strokeLinejoin="round" /></svg></span> : null}
                    </button>
                  );
                })}
              </div>}
        </div>
        {/* Always-visible escape on phones — impossible to miss even if the top ever gets crowded. */}
        <div className="shrink-0 border-t border-white/[0.07] p-3 sm:hidden" style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}>
          <button onClick={close} className="w-full rounded-xl bg-white py-3 text-[15px] font-extrabold text-black transition active:bg-white/80">Done</button>
        </div>
        {toast ? (
          <div className="pointer-events-none absolute inset-x-0 bottom-5 flex justify-center">
            <div className="flex items-center gap-2 rounded-full px-4 py-2 text-[13px] font-bold text-white shadow-lg" style={{ background: toast.ok ? GREEN : RED }}>
              {toast.ok ? <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"><path d="m5 12 5 5 9-11" strokeLinecap="round" strokeLinejoin="round" /></svg> : <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6"><path d="M12 8v5M12 16.5v.5" strokeLinecap="round" /><circle cx="12" cy="12" r="9" /></svg>}
              {toast.msg}
            </div>
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}

/* One picker tile. fanart.tv's own originals are about 1 MB each and a title can offer a
   hundred or more, so the grid took a long time to fill. A tile now shows fanart.tv's 13 KB
   preview at once, then a sharp copy sized for the tile (made once by Marquee and kept),
   faded in over it. TMDB's backgrounds come at 780px instead of 342px, so they are not soft. */
const FANART = /^https:\/\/assets\.fanart\.tv\/fanart\/(.+)$/;

function ArtThumb({ src, logo, wide, eager }: { src: string; logo: boolean; wide: boolean; eager?: boolean }) {
  const [sharpOk, setSharpOk] = useState(false);
  const [sharpBad, setSharpBad] = useState(false);
  const fx = FANART.exec(src);
  const preview = fx ? `https://assets.fanart.tv/preview/${fx[1]}` : null;
  const w = logo ? 640 : wide ? 800 : 400;
  const sharp = fx
    ? `/img?fx=${encodeURIComponent(fx[1])}&w=${w}&wait=1`
    : wide && !logo ? src.replace("/t/p/w342/", "/t/p/w780/") : src;
  useEffect(() => { setSharpOk(false); setSharpBad(false); }, [src]);
  const fit = logo ? "object-contain p-3" : "object-cover";
  return (
    <>
      {preview && !sharpOk ? <img src={preview} alt="" loading={eager ? "eager" : "lazy"} decoding="async" className={`absolute inset-0 h-full w-full ${fit}`} /> : null}
      <img
        src={sharpBad ? src : sharp}
        alt=""
        loading={eager ? "eager" : "lazy"}
        decoding="async"
        onLoad={() => setSharpOk(true)}
        onError={() => { if (!sharpBad) setSharpBad(true); }}
        className={`absolute inset-0 h-full w-full ${fit} transition-opacity duration-300`}
        style={{ opacity: sharpOk || !preview ? 1 : 0 }}
      />
    </>
  );
}

