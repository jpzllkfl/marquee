import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { api } from "../lib/api";
import type { CinemaGate, PrerollItem } from "../lib/cinema";
import { LogoMark, Wordmark } from "./Logo";
import Img from "./Img";

/* Cinema mode, as the viewer sees it. Mounted inside the player, above everything in it.

   ident (1.5 s: the lights go down)  →  each trailer  →  "Feature presentation" (2 s)  →  film

   The film is not underneath: the player does not load it until gate.release() is called,
   which happens once, at the very end (or the moment the viewer skips there). So nothing of
   the film plays, buffers or is heard during the pre-roll, and its first seconds are intact.

   Skip leaves the current trailer; Skip all goes to the film. Enter/Space press the lit
   button, ←/→ move between the two, Escape/Back go to the film, and both buttons are always
   on screen for touch. No pure black anywhere: the room is a deep ink gradient. */

const INK = "radial-gradient(120% 90% at 50% 38%, #1a1a2b 0%, #0f0f1a 46%, #0a0a12 100%)";
const IDENT_MS = 1500;
const CARD_MS = 2000;
const STALL_MS = 8000;      // a trailer that has not begun by now is passed over

type Stage = { k: "ident" } | { k: "trailer"; i: number } | { k: "card" };

function when(label: string, date?: string) {
  if (!date) return label;
  const d = new Date(`${date.slice(0, 10)}T12:00:00`);
  if (isNaN(d.getTime())) return label;
  const opts: Intl.DateTimeFormatOptions = { month: "long", day: "numeric" };
  if (d.getFullYear() !== new Date().getFullYear()) opts.year = "numeric";
  return `${label} · ${d.toLocaleDateString(undefined, opts)}`;
}

export default function CinemaPreroll({ gate }: { gate: CinemaGate }) {
  return (
    <AnimatePresence>
      {gate.active ? <Sequence key={gate.id} gate={gate} /> : null}
    </AnimatePresence>
  );
}

function Sequence({ gate }: { gate: CinemaGate }) {
  const calm = !!useReducedMotion();
  const { items, mode, item: film, release } = gate;   // release is stable: timers below do not restart on a re-render
  const [stage, setStage] = useState<Stage>({ k: "ident" });
  const [identDone, setIdentDone] = useState(false);
  const [focus, setFocus] = useState(0);              // 0 = Skip, 1 = Skip all
  const [needTap, setNeedTap] = useState(false);      // the browser would not start sound unasked
  const [logoBad, setLogoBad] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const released = useRef(false);
  const marked = useRef<Set<number>>(new Set());
  const stageRef = useRef(stage);
  stageRef.current = stage;
  const tapRef = useRef(needTap);
  tapRef.current = needTap;

  // The one way out. Stops the trailer first so its sound cannot run on over the film.
  const finish = useCallback(() => {
    if (released.current) return;
    released.current = true;
    const v = videoRef.current;
    if (v) { try { v.pause(); v.removeAttribute("src"); v.load(); } catch { /* gone already */ } }
    release();
  }, [release]);

  const toCard = useCallback(() => {
    if (released.current) return;
    setNeedTap(false);
    setStage({ k: "card" });
    // the film's opening pieces are made while the card is up, so it starts the moment it may
    if (gate.id) api.ready(gate.id, !!film?.directPlay);
  }, [gate.id, film?.directPlay]);

  const nextTrailer = useCallback((from: number) => {
    if (released.current) return;
    const s = stageRef.current;
    if (s.k !== "trailer" || s.i !== from) return;      // a late event from one already left
    setNeedTap(false);
    setFocus(0);
    if (items && from + 1 < items.length) setStage({ k: "trailer", i: from + 1 });
    else toCard();
  }, [items, toCard]);

  // ident → first trailer (or the card), once the lights are down AND the server has answered
  useEffect(() => {
    const t = window.setTimeout(() => setIdentDone(true), IDENT_MS);
    return () => window.clearTimeout(t);
  }, []);
  useEffect(() => {
    if (stage.k !== "ident" || !identDone || items === null) return;
    if (items.length) setStage({ k: "trailer", i: 0 });
    else if (mode === "card") toCard();
    else finish();
  }, [stage.k, identDone, items, mode, toCard, finish]);

  // the card holds for two seconds, then the film
  useEffect(() => {
    if (stage.k !== "card") return;
    const t = window.setTimeout(finish, CARD_MS);
    return () => window.clearTimeout(t);
  }, [stage.k, finish]);

  // ---- the trailer on screen ------------------------------------------------
  const ti = stage.k === "trailer" ? stage.i : -1;
  const cur: PrerollItem | null = ti >= 0 && items ? items[ti] ?? null : null;
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !cur) return;
    // the player's own volume and mute, as they were last left
    try {
      const vol = Number(localStorage.getItem("mgx.vol") ?? 1);
      v.volume = isFinite(vol) ? Math.min(1, Math.max(0, vol)) : 1;
      v.muted = localStorage.getItem("mgx.muted") === "1";
    } catch { /* defaults */ }
    let begun = false;
    const onPlaying = () => {
      begun = true;
      setNeedTap(false);
      if (!marked.current.has(ti)) {                    // seen: not offered again for a week
        marked.current.add(ti);
        if (gate.seenKey) api.cinemaSeen(gate.seenKey, ti);
      }
    };
    v.addEventListener("playing", onPlaying);
    v.play().catch((e: unknown) => {
      if ((e as { name?: string })?.name === "NotAllowedError") setNeedTap(true);
    });
    // never stuck: one that will not load is passed over; if the browser is refusing sound
    // and nobody taps, the trailers are dropped and the film is next
    const stall = window.setTimeout(() => { if (begun) return; if (tapRef.current) toCard(); else nextTrailer(ti); }, STALL_MS);
    return () => { window.clearTimeout(stall); v.removeEventListener("playing", onPlaying); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ti, cur?.url]);

  // ---- controls ---------------------------------------------------------------
  const two = stage.k === "trailer";                   // Skip + Skip all; otherwise one button
  const skip = useCallback(() => {
    const s = stageRef.current;
    if (s.k === "trailer") nextTrailer(s.i); else finish();
  }, [nextTrailer, finish]);
  const press = useCallback((which: number) => { if (which === 1) finish(); else skip(); }, [finish, skip]);

  const focusRef = useRef(focus);
  focusRef.current = focus;
  useEffect(() => {
    // Capture phase on window: the player underneath listens on window too (space = play,
    // arrows = seek, Back = leave), and none of that may fire during the pre-roll.
    const onKey = (e: KeyboardEvent) => {
      const k = e.key;
      const back = k === "Escape" || k === "Backspace" || k === "BrowserBack" || k === "GoBack" || k === "XF86Back" || e.keyCode === 10009 || e.keyCode === 461;
      e.stopPropagation();
      if (back) { e.preventDefault(); finish(); return; }
      if (k === "Enter" || k === " " || k === "Spacebar") {
        e.preventDefault();
        if (e.repeat) return;
        // held back by the browser: the first press starts it, like a tap would
        if (stageRef.current.k === "trailer" && tapRef.current) { videoRef.current?.play().catch(() => {}); return; }
        press(stageRef.current.k === "trailer" ? focusRef.current : 0);
        return;
      }
      if (k === "ArrowLeft" || k === "ArrowRight") { e.preventDefault(); if (stageRef.current.k === "trailer") setFocus(k === "ArrowRight" ? 1 : 0); return; }
      if (k === "ArrowUp" || k === "ArrowDown" || k === "Tab") e.preventDefault();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [finish, press]);

  // a tap on the picture starts a trailer the browser held back; it never skips by accident
  const onSurface = (e: React.MouseEvent) => {
    e.stopPropagation();                               // the player's own click = play/pause
    const v = videoRef.current;
    if (stage.k === "trailer" && v && v.paused) v.play().catch(() => {});
  };

  const fade = calm ? 0.2 : 0.5;
  const btn = "pointer-events-auto rounded-full px-5 py-2.5 text-[14px] font-bold outline-none transition active:scale-[0.97] sm:px-6 sm:text-[15px]";
  const btnStyle = (on: boolean) => on
    ? { background: "#fff", color: "#0b0b12", boxShadow: "0 0 0 3px rgba(182,164,255,0.55)" }
    : { background: "rgba(22,22,34,0.72)", color: "var(--color-fog-100, #ececf4)", border: "1px solid rgba(255,255,255,0.16)", backdropFilter: "blur(10px)" };
  const filmLogo = film?.logo && !logoBad ? film.logo : null;

  return (
    <motion.div
      role="dialog" aria-label="Before the film" aria-live="polite"
      className="absolute inset-0 z-[300] overflow-hidden"
      style={{ background: INK, cursor: "default" }}
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, pointerEvents: "none" }}
      transition={{ duration: calm ? 0.15 : 0.3 }}
      onClick={onSurface} onDoubleClick={(e) => e.stopPropagation()} onMouseMove={(e) => e.stopPropagation()}
    >
      {/* the trailer */}
      {cur ? (
        <motion.video
          key={cur.url} ref={videoRef} src={cur.url} playsInline preload="auto"
          className="absolute inset-0 h-full w-full object-contain"
          style={{ background: "transparent" }}
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: fade }}
          onEnded={() => nextTrailer(ti)} onError={() => nextTrailer(ti)}
        />
      ) : null}

      {/* the lights going down: a vignette that closes in, and two soft curtains that part */}
      <AnimatePresence>
        {stage.k === "ident" ? (
          <motion.div key="ident" className="absolute inset-0 grid place-items-center" exit={{ opacity: 0 }} transition={{ duration: fade }}>
            {!calm ? (
              <>
                <motion.div aria-hidden className="absolute inset-y-0 left-0 w-1/2"
                  style={{ background: "linear-gradient(90deg, #12121e 0%, rgba(18,18,30,0.0) 100%)" }}
                  initial={{ x: "0%", opacity: 0.9 }} animate={{ x: "-38%", opacity: 0.35 }} transition={{ duration: 1.5, ease: [0.22, 0.8, 0.2, 1] }} />
                <motion.div aria-hidden className="absolute inset-y-0 right-0 w-1/2"
                  style={{ background: "linear-gradient(270deg, #12121e 0%, rgba(18,18,30,0.0) 100%)" }}
                  initial={{ x: "0%", opacity: 0.9 }} animate={{ x: "38%", opacity: 0.35 }} transition={{ duration: 1.5, ease: [0.22, 0.8, 0.2, 1] }} />
              </>
            ) : null}
            <motion.div aria-hidden className="absolute inset-0"
              style={{ background: "radial-gradient(70% 60% at 50% 45%, rgba(139,108,255,0.16) 0%, rgba(10,10,18,0) 62%)" }}
              initial={{ opacity: calm ? 0.6 : 1, scale: calm ? 1 : 1.5 }} animate={{ opacity: 0.6, scale: 1 }} transition={{ duration: calm ? 0 : 1.5, ease: "easeOut" }} />
            <motion.div className="relative flex flex-col items-center gap-5"
              initial={{ opacity: 0, scale: calm ? 1 : 0.94 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: calm ? 0.2 : 0.9, ease: "easeOut" }}>
              <LogoMark size={84} />
              <Wordmark className="text-[20px] text-white/90 sm:text-[24px]" spacing="0.32em" />
            </motion.div>
          </motion.div>
        ) : null}

        {stage.k === "card" ? (
          <motion.div key="card" className="absolute inset-0 grid place-items-center px-6"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: fade }}>
            <div aria-hidden className="absolute inset-0" style={{ background: "radial-gradient(70% 60% at 50% 50%, rgba(139,108,255,0.14) 0%, rgba(10,10,18,0) 64%)" }} />
            <motion.div className="relative flex max-w-[880px] flex-col items-center gap-6 text-center sm:gap-8"
              initial={{ y: calm ? 0 : 10 }} animate={{ y: 0 }} transition={{ duration: 0.8, ease: "easeOut" }}>
              <div className="text-[11.5px] font-semibold uppercase sm:text-[13px]" style={{ letterSpacing: "0.42em", color: "var(--color-brand-soft, #b6a4ff)" }}>Feature presentation</div>
              {filmLogo ? (
                <Img src={filmLogo} alt={film?.title || ""} onError={() => setLogoBad(true)} draggable={false}
                  className="max-h-[24vh] w-auto max-w-[78vw] object-contain sm:max-h-[30vh] sm:max-w-[640px]"
                  style={{ filter: (film?.logoInvert ? "brightness(0) invert(1) " : "") + "drop-shadow(0 6px 28px rgba(0,0,0,0.55))" }} />
              ) : (
                <h1 className="font-display text-[34px] font-extrabold leading-[1.05] tracking-tight text-white sm:text-6xl" style={{ textWrap: "balance" as const }}>{film?.title}</h1>
              )}
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>

      {/* what this trailer is, top-left */}
      {cur ? (
        <div className="pointer-events-none absolute left-0 right-0 top-0 p-4 pt-[max(1rem,env(safe-area-inset-top))] sm:p-7"
          style={{ background: "linear-gradient(180deg, rgba(10,10,18,0.72) 0%, rgba(10,10,18,0) 100%)" }}>
          <div className="inline-flex max-w-[78vw] flex-col gap-0.5">
            <span className="text-[11px] font-bold uppercase sm:text-[12.5px]" style={{ letterSpacing: "0.16em", color: "var(--color-brand-soft, #b6a4ff)" }}>{when(cur.label, cur.date)}</span>
            <span className="truncate text-[15px] font-semibold text-white/95 sm:text-[18px]">{cur.title}</span>
          </div>
        </div>
      ) : null}

      {needTap && cur ? (
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <div className="flex items-center gap-3 rounded-full px-6 py-3 text-[15px] font-bold text-white" style={{ background: "rgba(22,22,34,0.78)", border: "1px solid rgba(255,255,255,0.16)" }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M8 5v14l11-7z" /></svg>Tap to play the trailer
          </div>
        </div>
      ) : null}

      {/* always on screen: Skip (this one) and Skip all (to the film) */}
      <div className="pointer-events-none absolute bottom-0 left-0 right-0 flex items-end justify-end gap-2.5 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:gap-3 sm:p-8"
        style={{ background: cur ? "linear-gradient(0deg, rgba(10,10,18,0.6) 0%, rgba(10,10,18,0) 100%)" : undefined }}>
        {two && items && items.length > 1 ? (
          <span className="mr-auto self-center text-[12.5px] font-semibold text-white/60 sm:text-[13.5px]">{ti + 1} of {items.length}</span>
        ) : null}
        <button type="button" tabIndex={-1} className={btn} style={btnStyle(!two || focus === 0)}
          onMouseEnter={() => setFocus(0)} onClick={(e) => { e.stopPropagation(); press(0); }}>
          {stage.k === "trailer" ? "Skip" : "Skip to the film"}
        </button>
        {two ? (
          <button type="button" tabIndex={-1} className={btn} style={btnStyle(focus === 1)}
            onMouseEnter={() => setFocus(1)} onClick={(e) => { e.stopPropagation(); press(1); }}>
            Skip all
          </button>
        ) : null}
      </div>
    </motion.div>
  );
}
