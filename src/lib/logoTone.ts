import { useEffect, useState } from "react";
import { fit } from "./img";

/* Is this logo DARK? Some franchise logos (Arrowverse, Terminator, Mission: Impossible…) are
   dark red or gunmetal — on dark artwork they vanish. We sample the logo's own pixels once
   (tiny canvas, opaque pixels only) and, when it's dark, the card gives it a light rim so the
   letterforms separate from the background. The logo's colors are left alone.
   Cross-origin logos can't be sampled (the canvas is tainted) — they're simply left as they are. */
const cache = new Map<string, boolean>();

export function useDarkLogo(src?: string | null): boolean {
  const [dark, setDark] = useState(() => (src ? cache.get(src) ?? false : false));
  useEffect(() => {
    if (!src) return;
    if (cache.has(src)) { setDark(cache.get(src)!); return; }
    let alive = true;
    const im = new Image();
    im.decoding = "async";
    im.onload = () => {
      let res = false;
      try {
        const w = 48, h = Math.max(1, Math.round((48 * im.naturalHeight) / Math.max(1, im.naturalWidth)));
        const c = document.createElement("canvas");
        c.width = w; c.height = h;
        const g = c.getContext("2d", { willReadFrequently: true });
        if (g) {
          g.drawImage(im, 0, 0, w, h);
          const d = g.getImageData(0, 0, w, h).data;
          let sum = 0, n = 0;
          for (let i = 0; i < d.length; i += 4) {
            if (d[i + 3] < 60) continue;                       // skip transparent pixels
            sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
            n++;
          }
          res = n > 20 && sum / n < 150;                       // mean luminance out of 255
        }
      } catch { res = false; }
      cache.set(src, res);
      if (alive) setDark(res);
    };
    im.src = fit(src, 64) || src;                 // a small copy is plenty to judge light or dark
    return () => { alive = false; };
  }, [src]);
  return dark;
}

/** The CSS filter for a logo sitting on artwork. */
export function logoFilter(dark: boolean, invert?: boolean): string {
  if (invert) return "brightness(0) invert(1) drop-shadow(0 3px 14px rgba(0,0,0,0.9))";
  return dark
    ? "drop-shadow(0 0 1.5px rgba(255,255,255,0.95)) drop-shadow(0 0 7px rgba(255,255,255,0.4)) drop-shadow(0 3px 14px rgba(0,0,0,0.9))"
    : "drop-shadow(0 3px 14px rgba(0,0,0,0.9))";
}
