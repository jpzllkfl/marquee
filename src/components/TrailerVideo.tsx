import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Trailer } from "../lib/trailer";
import { useTheScreen, useTrailerSound } from "../lib/trailer";

/* A trailer as moving artwork: no controls, no bars, no branding.
     · fills its box with the PICTURE (black bars baked into the file are pushed out of view)
     · starts after the rating card, and leaves before the end screen
     · loads while `play` is false, so it can begin the moment it is wanted
     · sound fades in and out, and gives way to silence if the browser refuses it
     · stands still while off screen, in a hidden tab, or while another trailer has the floor */

const TAIL = 3.2;             // seconds of end card left out
const LOUD = 0.75;

export default function TrailerVideo({ trailer, play = true, sound: asked, onBlocked, onReady, onEnd, onProgress, focusY = 0.5, glow, className = "", style }: {
  trailer: Trailer;
  play?: boolean;
  /** With sound or without, whatever the viewer's usual choice is. Left out: their usual choice. */
  sound?: boolean;
  /** The browser would not play it with sound, so it is playing without. */
  onBlocked?: () => void;
  onReady?: () => void;
  onEnd?: () => void;
  onProgress?: (share: number) => void;
  /** Which part of the height to keep when the box is wider than the film: 0 top, 1 bottom. */
  focusY?: number;
  /** A small canvas that is painted with the trailer's colours, for the light around it. */
  glow?: React.RefObject<HTMLCanvasElement | null>;
  className?: string;
  style?: React.CSSProperties;
}) {
  const box = useRef<HTMLDivElement>(null);
  const vid = useRef<HTMLVideoElement>(null);
  const cb = useRef({ onReady, onEnd, onProgress, onBlocked });
  cb.current = { onReady, onEnd, onProgress, onBlocked };
  const [seen, setSeen] = useState(true);
  const [tab, setTab] = useState(() => !document.hidden);
  const [usual] = useTrailerSound();
  const sound = asked ?? usual;
  const floor = useTheScreen(play);
  const go = play && floor && seen && tab;
  const goRef = useRef(go);
  goRef.current = go;
  const done = useRef(false);

  // Size the film so the picture itself covers the box.
  useLayoutEffect(() => {
    const b = box.current, v = vid.current;
    if (!b || !v) return;
    const fit = () => {
      const cw = b.clientWidth, ch = b.clientHeight;
      const W = trailer.w || v.videoWidth || 1920, H = trailer.h || v.videoHeight || 1080;
      const [x, y, w, h] = trailer.crop || [0, 0, 1, 1];
      const s = Math.max(cw / (W * w), ch / (H * h)) * 1.004;
      const over = H * h * s - ch;                              // height that will not fit
      v.style.width = `${W * s}px`;
      v.style.height = `${H * s}px`;
      v.style.left = `${cw / 2 - W * (x + w / 2) * s}px`;
      v.style.top = `${-H * y * s - over * focusY}px`;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(b);
    return () => ro.disconnect();
  }, [trailer, focusY]);

  useEffect(() => {
    const io = new IntersectionObserver((es) => setSeen(es[es.length - 1].intersectionRatio > 0.3), { threshold: [0, 0.3, 0.6] });
    if (box.current) io.observe(box.current);
    const vis = () => setTab(!document.hidden);
    document.addEventListener("visibilitychange", vis);
    return () => { io.disconnect(); document.removeEventListener("visibilitychange", vis); };
  }, []);

  // Load at the first real frame.
  useEffect(() => {
    const v = vid.current;
    if (!v) return;
    done.current = false;
    let shown = false;
    const end = () => { if (!done.current) { done.current = true; cb.current.onEnd?.(); } };
    const time = () => {
      if (!shown && v.currentTime > (trailer.start || 0) + 0.12) { shown = true; cb.current.onReady?.(); }
      const d = v.duration;
      if (!d || !isFinite(d)) return;
      const stop = d > 25 ? d - TAIL : d;
      cb.current.onProgress?.(Math.min(1, v.currentTime / stop));
      if (v.currentTime >= stop) end();
    };
    const meta = () => { if (trailer.start) try { v.currentTime = trailer.start; } catch { /* from the top, then */ } };
    v.addEventListener("loadedmetadata", meta);
    v.addEventListener("timeupdate", time);
    v.addEventListener("ended", end);
    v.addEventListener("error", end);
    v.src = trailer.url;
    return () => {
      v.removeEventListener("loadedmetadata", meta);
      v.removeEventListener("timeupdate", time);
      v.removeEventListener("ended", end);
      v.removeEventListener("error", end);
      try { v.pause(); v.removeAttribute("src"); v.load(); } catch { /* gone already */ }
    };
  }, [trailer]);

  // Play / stand still, with the sound easing in and out.
  useEffect(() => {
    const v = vid.current;
    if (!v) return;
    let raf = 0;
    const ease = (to: number, then?: () => void) => {
      const from = v.volume, t0 = performance.now(), ms = to > from ? 900 : 260;
      const step = (t: number) => {
        const k = Math.min(1, (t - t0) / ms);
        try { v.volume = from + (to - from) * k; } catch { /* iOS sets its own volume */ }
        if (k < 1) raf = requestAnimationFrame(step); else then?.();
      };
      raf = requestAnimationFrame(step);
    };
    if (go) {
      if (sound) {
        if (v.muted) { try { v.volume = 0; } catch { /* iOS */ } }
        v.muted = false;
        v.play().then(() => ease(LOUD)).catch((e) => {
          if (e?.name !== "NotAllowedError") return;             // interrupted by a pause: fine
          v.muted = true; v.play().catch(() => { /* the artwork stays */ });
          cb.current.onBlocked?.();
        });
      } else { v.muted = true; v.play().catch(() => { /* the artwork stays */ }); }
    } else if (!v.paused) {
      if (v.muted) v.pause(); else ease(0, () => { if (!goRef.current) v.pause(); });
    }
    return () => cancelAnimationFrame(raf);
  }, [go, sound, trailer]);

  // The light it throws: a few pixels of the picture, painted slowly so the colour drifts.
  useEffect(() => {
    if (!go || !glow) return;
    const t = window.setInterval(() => {
      const c = glow.current, v = vid.current, g = c?.getContext("2d");
      if (!c || !g || !v || v.readyState < 2 || v.paused) return;
      const [x, y, w, h] = trailer.crop || [0, 0, 1, 1];
      g.globalAlpha = 0.16;
      try { g.drawImage(v, v.videoWidth * x, v.videoHeight * y, v.videoWidth * w, v.videoHeight * h, 0, 0, c.width, c.height); } catch { /* not decoded yet */ }
    }, 90);
    return () => window.clearInterval(t);
  }, [go, glow, trailer]);

  return (
    <div ref={box} className={`pointer-events-none absolute inset-0 overflow-hidden ${className}`} style={style}>
      <video ref={vid} muted playsInline preload="auto" tabIndex={-1} aria-hidden disablePictureInPicture
        className="absolute max-w-none" style={{ objectFit: "fill" }} />
    </div>
  );
}

export function SoundButton({ size = 44, className = "", style, on: given, onSet }: { size?: number; className?: string; style?: React.CSSProperties;
  /** For one trailer only (the Trailer button's). Left out: the viewer's usual choice. */
  on?: boolean; onSet?: (on: boolean) => void }) {
  const [usual, setUsual] = useTrailerSound();
  const on = given ?? usual, set = onSet ?? setUsual;
  return (
    <button type="button" aria-label={on ? "Mute the trailer" : "Play the trailer with sound"} title={on ? "Mute" : "Sound"}
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); set(!on); }}
      className={`grid shrink-0 place-items-center rounded-full text-white transition hover:scale-105 active:scale-95 ${className}`}
      style={{ width: size, height: size, background: "rgba(12,12,20,0.42)", boxShadow: "inset 0 0 0 1.5px rgba(255,255,255,0.4)", backdropFilter: "blur(12px)", WebkitBackdropFilter: "blur(12px)", ...style }}>
      <svg width={size * 0.45} height={size * 0.45} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M4 9.5v5h3.5L12 18.5v-13L7.500 9.500z" fill="currentColor" />
        {on ? <path d="M15.500 9a4.200 4.200 0 0 1 0 6M18.300 6.500a8 8 0 0 1 0 11" /> : <path d="m16 9.500 5 5M21 9.500l-5 5" />}
      </svg>
    </button>
  );
}
