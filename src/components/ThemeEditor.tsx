import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import type { ArtTarget, ThemeSheet } from "../lib/api";
import { holdThemeMusic } from "../lib/themeMusic";

/* The owner's sheet for one page's theme music: what plays now (with a preview), one list of
   tunes to choose from, a link, a file of their own, where it starts, and Reset. Listeners get no
   switch of any kind: whatever is chosen here simply is the page's music, on every device. */

const ACCENT = "#8b6cff", GREEN = "#38d39f", RED = "#ff5d6c";
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
/** "1:12", "72" or "72.5" → seconds; null when it is not a time. */
function seconds(v: string): number | null {
  const m = /^\s*(?:(\d{1,3}):)?(\d{1,4}(?:\.\d+)?)\s*$/.exec(v);
  if (!m) return null;
  const s = (m[1] ? Number(m[1]) * 60 : 0) + Number(m[2]);
  return Number.isFinite(s) ? s : null;
}

const field = "w-full rounded-xl px-3 py-2.5 text-[14px] font-medium outline-none transition focus:border-white/25";
const fieldStyle = { background: "var(--color-ink-850, #101017)", border: "1px solid rgba(255,255,255,0.09)", color: "var(--color-fog-100)" } as const;
const btn = "shrink-0 rounded-xl px-4 py-2.5 text-[13px] font-bold text-white transition active:scale-[0.98] disabled:opacity-40";
const btnStyle = { background: `linear-gradient(135deg, ${ACCENT}, #d16bff)` } as const;
const ghost = "shrink-0 rounded-xl px-4 py-2.5 text-[13px] font-bold ring-1 ring-white/15 transition active:scale-[0.98] disabled:opacity-40";

export default function ThemeEditor({ target, onClose }: { target: ArtTarget; onClose: () => void }) {
  const [sheet, setSheet] = useState<ThemeSheet | null>(null);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState("");
  const [at, setAt] = useState("");
  const [playing, setPlaying] = useState(false);
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const alive = useRef(true);
  const qc = useQueryClient();
  const flash = (msg: string, ok = true) => { setToast({ msg, ok }); window.setTimeout(() => setToast(null), ok ? 2200 : 5000); };

  // the page underneath goes quiet while this is open; the phone's Back closes it (as the artwork sheet does)
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    let popped = false;
    holdThemeMusic(true);
    window.history.pushState({ mgxModal: true }, "");
    const onPop = () => { popped = true; closeRef.current(); };
    window.addEventListener("popstate", onPop);
    return () => {
      alive.current = false;
      window.removeEventListener("popstate", onPop);
      audio.current?.pause();
      holdThemeMusic(false);
      if (!popped && (window.history.state as { mgxModal?: boolean } | null)?.mgxModal) window.history.back();
    };
  }, []);
  const close = () => { window.history.back(); };

  const stop = () => { audio.current?.pause(); setPlaying(false); };
  const play = (url: string) => {
    audio.current?.pause();
    const a = new Audio(url);
    audio.current = a;
    a.onended = () => { if (audio.current === a) setPlaying(false); };
    a.play().then(() => { if (audio.current === a) setPlaying(true); }).catch(() => setPlaying(false));
  };

  /** Take the server's answer: show it, keep asking while it is still being made ready, and let
      every page that knew the old tune ask again. */
  const take = async (first: ThemeSheet, was: string | undefined, said: string) => {
    let r = first;
    for (let i = 0; i < 80 && alive.current && (r.working || r.now?.state === "working"); i++) {
      setSheet(r);
      await new Promise((ok) => window.setTimeout(ok, 2500));
      r = await api.studioTheme(target.type, target.id).catch(() => r);
    }
    if (!alive.current) return;
    setSheet((old) => (r.options ? r : { ...(old || {}), ...r }));
    setBusy(false);
    if (r.error) { flash(r.error, false); return; }
    qc.invalidateQueries({ queryKey: ["theme"] });
    const key = r.now?.key ? `${r.now.key}.${r.now.v}` : "";
    if (said) flash(said);
    if (was !== undefined && key !== was) { if (r.now?.url) play(r.now.url); else stop(); }
  };
  const nowKey = sheet?.now?.key ? `${sheet.now.key}.${sheet.now.v}` : "";
  const run = (ask: Promise<ThemeSheet>, said: string) => {
    if (busy) return;
    setBusy(true);
    const was = nowKey;
    ask.then((r) => take(r, was, said)).catch(() => { if (alive.current) { setBusy(false); flash("That did not work. Try again.", false); } });
  };
  useEffect(() => {
    api.studioTheme(target.type, target.id).then((r) => { if (alive.current) { setSheet(r); if (r.working || r.now?.state === "working") { setBusy(true); void take(r, undefined, ""); } } })
      .catch(() => { if (alive.current) setSheet({ ok: false, error: "Could not load." }); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target.type, target.id]);
  useEffect(() => { setAt(sheet?.start != null ? clock(sheet.start) : ""); }, [sheet?.start, nowKey]);

  const choice = sheet?.choice ?? "auto";
  const set = (sel: { choice: string; url?: string; start?: number | null }, said: string) => run(api.studioThemeSet(target.type, target.id, sel), said);
  const useLink = () => { const v = link.trim(); if (!v) return; setLink(""); set({ choice: "link", url: v }, "Theme music changed"); };
  const upload = (f: File | null | undefined) => {
    if (!f) return;
    if (f.size > 60 * 1024 * 1024) { flash("That file is too large (60 MB at most).", false); return; }
    run(api.studioThemeUpload(target.type, target.id, f), "Theme music changed");
  };
  const setStart = () => {
    const s = seconds(at);
    if (s == null) { flash("Write a time like 1:12", false); return; }
    set({ choice, start: s }, `Starts at ${clock(s)}`);
  };
  const ready = sheet?.now?.state === "ready" && !!sheet.now.url;
  const nowLine = !sheet ? "" : busy ? "Getting it ready…" : ready ? (sheet.name || "Theme music") : choice === "none" ? "No music on this page" : "No tune found. Paste a link or upload a file.";
  const sub = target.type === "collection" ? `Collection${target.count ? ` · ${target.count} titles` : ""}` : target.type === "universe" ? "Universe" : (target.year || "");
  const label = "mb-1.5 block text-[10.5px] font-bold uppercase tracking-[0.16em]";

  return createPortal(
    <div className="fixed inset-0 z-[200] sm:grid sm:place-items-center sm:p-4" onClick={close} style={{ background: "var(--glass-scrim)", backdropFilter: "blur(10px)" }}>
      <div onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Change theme music" className="relative flex h-full w-full flex-col overflow-hidden sm:h-auto sm:max-h-[92vh] sm:max-w-[520px] sm:rounded-3xl sm:ring-1 sm:ring-white/12" style={{ background: "var(--glass-sheet)", backdropFilter: "var(--glass-blur)", WebkitBackdropFilter: "var(--glass-blur)" }}>
        <div className="shrink-0 border-b border-white/[0.07] px-4 pb-3 pt-[max(2.75rem,env(safe-area-inset-top))] sm:px-5 sm:pb-4 sm:pt-5">
          <div className="flex items-center gap-3">
            {target.poster ? <img src={target.poster} alt="" className="h-14 w-10 shrink-0 rounded-md object-cover ring-1 ring-white/10" /> : null}
            <div className="min-w-0 flex-1">
              <h2 className="font-display text-[18px] font-bold leading-tight">{target.title}</h2>
              <div className="text-[12.5px]" style={{ color: "var(--color-fog-500)" }}>{[sub, "Theme music"].filter(Boolean).join(" · ")}</div>
            </div>
            <button onClick={close} aria-label="Close" className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/10 text-white transition active:bg-white/25"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3"><path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" /></svg></button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
          {!sheet ? <div className="grid place-items-center py-16"><div className="h-8 w-8 animate-spin rounded-full border-2 border-white/15 border-t-white/70" /></div>
            : !sheet.options ? <div className="py-12 text-center text-[14px]" style={{ color: "var(--color-fog-500)" }}>{sheet.error || "Could not load."}</div>
            : (
              <div className="flex flex-col gap-4">
                {/* what plays now, with a preview */}
                <div className="flex items-center gap-3 rounded-2xl px-3 py-3" style={{ background: "var(--glass-field)", border: "1px solid rgba(255,255,255,0.06)" }}>
                  <button onClick={() => (playing ? stop() : ready && play(sheet.now!.url!))} disabled={!ready || busy} aria-label={playing ? "Stop" : "Play"}
                    className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white text-black transition active:scale-95 disabled:opacity-30">
                    {busy ? <div className="h-4 w-4 animate-spin rounded-full border-2 border-black/20 border-t-black/80" />
                      : playing ? <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="1.5" /></svg>
                      : <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>}
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="text-[10.5px] font-bold uppercase tracking-[0.16em]" style={{ color: "var(--color-fog-500)" }}>Now</div>
                    <div className="break-words text-[14px] font-semibold leading-snug" style={{ color: "var(--color-fog-100)", overflowWrap: "anywhere" }}>{nowLine}</div>
                  </div>
                </div>

                <label className="block">
                  <span className={label} style={{ color: "var(--color-fog-500)" }}>Tune</span>
                  <select aria-label="Tune" value={choice} disabled={busy} onChange={(e) => set({ choice: e.target.value }, "Theme music changed")} className={field} style={fieldStyle}>
                    {sheet.options.map((o) => <option key={o.v} value={o.v}>{o.t}</option>)}
                  </select>
                </label>

                <div>
                  <span className={label} style={{ color: "var(--color-fog-500)" }}>Or your own</span>
                  <div className="flex gap-2">
                    <input aria-label="Link" value={link} onChange={(e) => setLink(e.target.value)} onKeyDown={(e) => e.key === "Enter" && useLink()} disabled={busy}
                      placeholder="Paste a video or audio link" inputMode="url" className={field} style={fieldStyle} />
                    {link.trim() ? <button onClick={useLink} disabled={busy} className={btn} style={btnStyle}>Use</button> : null}
                    <input ref={fileRef} type="file" accept="audio/*,video/*,.mp3,.m4a,.flac,.ogg,.opus,.wav" className="hidden" onChange={(e) => { upload(e.target.files?.[0]); e.currentTarget.value = ""; }} />
                    <button onClick={() => fileRef.current?.click()} disabled={busy} className={ghost} style={{ color: "var(--color-fog-100)" }}>Upload</button>
                  </div>
                </div>

                {choice !== "none" && (ready || busy) ? (
                  <div>
                    <span className={label} style={{ color: "var(--color-fog-500)" }}>Starts at</span>
                    <div className="flex gap-2">
                      <input aria-label="Starts at" value={at} onChange={(e) => setAt(e.target.value)} onKeyDown={(e) => e.key === "Enter" && setStart()} disabled={busy}
                        placeholder="0:00" inputMode="decimal" className={field + " max-w-[120px] tabular-nums"} style={fieldStyle} />
                      <button onClick={setStart} disabled={busy || seconds(at) == null || (sheet.start != null && Math.abs((seconds(at) ?? -1) - sheet.start) < 0.5)} className={btn} style={btnStyle}>Set</button>
                      {sheet.startChosen ? <button onClick={() => set({ choice }, "Back to the best part")} disabled={busy} className={ghost} style={{ color: "var(--color-fog-100)" }}>Best part</button> : null}
                    </div>
                  </div>
                ) : null}

                {choice !== "auto" ? (
                  <div><button onClick={() => set({ choice: "auto" }, "Back to automatic")} disabled={busy} className={ghost} style={{ color: "var(--color-fog-100)" }}>Reset</button></div>
                ) : null}
              </div>
            )}
        </div>
        <div className="shrink-0 border-t border-white/[0.07] p-3 sm:hidden" style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}>
          <button onClick={close} className="w-full rounded-xl bg-white py-3 text-[15px] font-extrabold text-black transition active:bg-white/80">Done</button>
        </div>
        {toast ? (
          <div className="pointer-events-none absolute inset-x-0 bottom-5 flex justify-center px-4">
            <div className="rounded-2xl px-4 py-2 text-center text-[13px] font-bold text-white shadow-lg" style={{ background: toast.ok ? GREEN : RED }}>{toast.msg}</div>
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
