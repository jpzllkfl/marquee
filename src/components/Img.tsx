import { forwardRef, useCallback, useEffect, useLayoutEffect, useReducer, useRef } from "react";
import type { ImgHTMLAttributes, SyntheticEvent } from "react";
import { askedWidth, density, fitUrl, sizable, unshaped } from "../lib/img";

/* <Img>: an <img> that asks for no more picture than its space can show, and never less.

   It measures the box it is drawn in, multiplies by the screen's pixel density, and asks for
   the next size up (lib/img.ts). Three checks keep it from ever showing a soft picture:
     · when the picture arrives, its real pixel size is compared with the box (a tall poster
       cropped into a wide box needs more than the box's width); if it falls short, the next
       size is fetched and swapped in once loaded;
     · when the box grows (rotation, a resized window), the same;
     · if a sized copy fails to load, the plain address is used.
   Sizes only ever go up for a given picture, and the answer is remembered, so a picture seen
   once is asked for at the same address again (straight from the browser's cache). */

const need = new Map<string, number>();          // picture address -> device pixels it has needed
const failed = new Set<string>();                // sized copies that would not load

const watchers = new WeakMap<Element, () => void>();
const ro = typeof ResizeObserver !== "undefined"
  ? new ResizeObserver((es) => { for (const e of es) watchers.get(e.target)?.(); })
  : null;

const BOXED = /(?:^|\s)(?:w-full|w-screen|w-\[\d|w-\d|size-|inset-0|inset-x-0|aspect-)/;
const BLUR_CLASS: Record<string, number> = { "blur-xl": 24, "blur-2xl": 40, "blur-3xl": 64 };

const shapes = new Map<string, number>();        // picture address -> its real width ÷ height, once seen

function ratioOf(url: string, hint: number, cw: number, ch: number): number {   // width ÷ height
  const seen = shapes.get(url);
  if (seen) return seen;
  if (hint) return hint;
  if (/[?&]t=(?:thumb|poster)(?:&|$)/.test(url) || /^\/ebook\/cover\?/.test(url)) return 2 / 3;
  if (/[?&]t=(?:art|artmed|still|epstill)(?:&|$)/.test(url)) return 16 / 9;
  if (/^\/ab\/cover\?/.test(url)) return 1;
  // Nothing says: guess from the space. A wide space almost always holds a 16:9 backdrop, a
  // tall one a 2:3 poster. A wrong guess costs one extra fetch, never sharpness.
  const box = cw / ch;
  return box >= 1.15 ? 16 / 9 : box <= 0.85 ? 2 / 3 : 1;
}

function blurOf(el: HTMLImageElement): number {
  const m = /blur\((\d+(?:\.\d+)?)px\)/.exec(el.style.filter || "");
  if (m) return Number(m[1]);
  for (const k in BLUR_CLASS) if (el.classList.contains(k)) return BLUR_CLASS[k];
  return 0;
}

/** Device pixels this element needs from `url` right now (0 = cannot tell: leave it alone). */
function measure(el: HTMLImageElement, url: string, hint: number): number {
  const r = el.getBoundingClientRect();
  const cls = el.getAttribute("class") || "";
  let cw = Math.max(el.clientWidth, r.width);
  const ch = Math.max(el.clientHeight, r.height);
  const boxed = BOXED.test(cls);
  if (boxed && cw < 1) return -1;                         // its space has no size yet (a hidden row): wait
  if (!boxed) {
    // Sized by the picture itself (logos: "as wide as it likes, up to…"). A smaller picture
    // would be DRAWN smaller, so only a stated maximum can be trusted: a width, or a height
    // (times the picture's shape — a wordmark is rarely more than six times wider than tall).
    const cs = getComputedStyle(el);
    const px = /^([\d.]+)px$/.exec(cs.maxWidth);
    const pc = /^([\d.]+)%$/.exec(cs.maxWidth);
    if (pc && el.parentElement && el.parentElement.clientWidth < 1) return -1;
    cw = px ? Number(px[1]) : pc && el.parentElement ? (el.parentElement.clientWidth * Number(pc[1])) / 100 : 0;
    const logo = /[?&]t=(?:logo|cardlogo)(?:&|$)/.test(url);
    const mh = /^([\d.]+)px$/.exec(cs.maxHeight) || (el.style.height || /(?:^|\s)h-\[?\d/.test(cls) ? /^([\d.]+)px$/.exec(cs.height) : null);
    if (mh && Number(mh[1]) >= 1) {
      const byH = Number(mh[1]) * (shapes.get(url) || hint || (logo ? 6 : 16 / 9));
      cw = cw < 1 ? byH : logo || shapes.has(url) ? Math.min(cw, byH) : cw;
    }
    if (cw >= 1) return cw * density();
    return logo ? 1400 : 0;                               // a logo with no stated size: the large ready copy
  }
  const contain = /(?:^|\s)object-contain/.test(cls);
  if (ch >= 1) {
    const ar = ratioOf(url, hint, cw, ch);
    cw = contain ? Math.min(cw, ch * ar) : Math.max(cw, ch * ar);
  }
  let px = cw * density();
  const blur = blurOf(el);
  if (blur >= 20) px = Math.max(160, px / (blur / 6));     // a heavy blur hides everything finer
  return px;
}

/** The address <Img> will use for `next` in the space where `like` is showing now, for fetching
    a picture ahead of time (the next hero slide) at exactly the size it will be shown at. */
export function fitLike(next: string, like: string): string {
  const [n] = unshaped(next);
  if (!sizable(n) || failed.has(n)) return n;
  let px = need.get(n);
  if (px === undefined) {
    px = need.get(unshaped(like)[0]);
    if (px === undefined) return n;
    need.set(n, px);
  }
  return px > 0 ? fitUrl(n, px) : n;
}

/** Device pixels `given` has needed so far (undefined = never shown or asked for). */
export function needOf(given?: string | null): number | undefined {
  return given ? need.get(unshaped(given)[0]) : undefined;
}

/** Say ahead of time that `given` will be wanted `px` device pixels wide, so that wherever it
    is shown first it is fetched once, at an address the larger space can use as well. */
export function reserve(given?: string | null, px?: number): void {
  if (!given || !px || !(px > 0)) return;
  const [src] = unshaped(given);
  if (!sizable(src)) return;
  const had = need.get(src);
  if (had === undefined || px > had) need.set(src, px);
}

const warmed = new Map<string, HTMLImageElement>();    // kept, so a fetch is not dropped half way

/** Start fetching `given` now, `px` device pixels wide (or as wide as it has already needed,
    if that is more), at the very address <Img> will then ask for. A sizable picture whose size
    is not known is left alone: the wrong copy would be fetched for nothing. */
export function preload(given?: string | null, px?: number): void {
  if (!given || typeof Image === "undefined") return;
  const [src] = unshaped(given);
  let url = src;
  if (sizable(src) && !failed.has(src)) {
    reserve(src, px);
    const want = need.get(src);
    if (!want || !(want > 0)) return;
    url = fitUrl(src, want);
  }
  if (warmed.has(url)) return;
  if (warmed.size > 80) warmed.clear();
  const im = new Image();
  im.decoding = "async";
  (im as HTMLImageElement & { fetchPriority?: string }).fetchPriority = "high";
  im.src = url;
  warmed.set(url, im);
}

type Props = ImgHTMLAttributes<HTMLImageElement>;

const Img = forwardRef<HTMLImageElement, Props>(function Img({ src: given, onLoad, onError, ...rest }, outer) {
  const [src, hint] = given ? unshaped(given) : [given, 0];
  const el = useRef<HTMLImageElement | null>(null);
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const auto = sizable(src);

  const setRef = useCallback((n: HTMLImageElement | null) => {
    el.current = n;
    // shimmer until the picture arrives (index.css); a picture still waiting for its address
    // counts as "complete" to the browser, so that case is checked too
    if (n && (!n.complete || !n.getAttribute("src"))) n.dataset.ph = "1";
    if (typeof outer === "function") outer(n);
    else if (outer) outer.current = n;
  }, [outer]);

  /** Record what `src` needs here; true if that is more than was known. */
  const learn = useCallback((px: number): boolean => {
    if (!src || !(px > 0)) return false;
    const had = need.get(src);
    if (had !== undefined && px <= had) return false;
    if (need.size > 6000) need.clear();
    need.set(src, px);
    return had === undefined || had === 0 || fitUrl(src, px) !== fitUrl(src, had);
  }, [src]);

  let url: string | undefined = src;
  if (auto && src && !failed.has(src)) {
    let px = need.get(src);
    if (px === undefined && el.current) {                 // same element, new picture: measure now
      px = measure(el.current, src, hint);
      if (px >= 0) need.set(src, px); else px = undefined;
    }
    url = px === undefined ? undefined : px > 0 ? fitUrl(src, px) : src;
  }
  // Drawn without an address (its size was not known yet). Another copy of the same picture on
  // the same screen may learn the size first; this one must then draw again or it stays blank
  // for good. (The Dark Knight in both Top 10 and Top-Rated Films: one of the two never showed.)
  const waiting = useRef(false);
  waiting.current = auto && !!src && url === undefined;

  useLayoutEffect(() => {                                  // first showing: measure before paint
    const n = el.current;
    if (!auto || !src || !n) return;
    const m = measure(n, src, hint);
    if (need.get(src) === undefined) { if (m >= 0) { need.set(src, m); bump(); } }
    else if (learn(m) || waiting.current) bump();
    if (m >= 0) return;
    // Still no space after two seconds: stop waiting and use the plain address (it is
    // swapped for a fitted one if the space turns up later).
    const t = window.setTimeout(() => {
      if (need.get(src) === undefined) need.set(src, 0);
      if (waiting.current) bump();
    }, 2000);
    return () => window.clearTimeout(t);
  }, [auto, src, hint, learn]);

  useEffect(() => {                                        // the box grew: ask for more
    const n = el.current;
    if (!auto || !src || !n || !ro) return;
    watchers.set(n, () => {
      const m = measure(n, src, hint);
      if (need.get(src) === undefined) { if (m >= 0) { need.set(src, m); bump(); } }
      else if (learn(m) || waiting.current) bump();
    });
    ro.observe(n);
    return () => { ro.unobserve(n); watchers.delete(n); };
  }, [auto, src, hint, learn]);

  const loaded = (e: SyntheticEvent<HTMLImageElement>) => {
    const n = e.currentTarget;
    if (auto && src && n.naturalWidth > 0 && n.naturalHeight > 0) {
      if (shapes.size > 6000) shapes.clear();
      shapes.set(src, n.naturalWidth / n.naturalHeight);
    }
    if (auto && src && url && url !== src && n.naturalWidth > 0) {
      const asked = askedWidth(url);
      if (asked && n.naturalWidth >= asked - 1) {          // not the original yet: there is more to get
        const cls = n.getAttribute("class") || "";
        if (BOXED.test(cls)) {
          const d = density();
          const sx = (n.clientWidth * d) / n.naturalWidth, sy = (n.clientHeight * d) / n.naturalHeight;
          let s = /(?:^|\s)object-contain/.test(cls) ? Math.min(sx, sy) : Math.max(sx, sy);
          const blur = blurOf(n);
          if (blur >= 20) s /= blur / 6;
          if (s > 1.03 && learn(n.naturalWidth * s)) bump();
        } else if (learn(measure(n, src, hint))) bump();   // its real shape is known now
      }
    }
    delete n.dataset.ph;
    if (n.style.visibility === "hidden") n.style.visibility = "";
    onLoad?.(e);
  };

  const errored = (e: SyntheticEvent<HTMLImageElement>) => {
    if (auto && src && url && url !== src && !failed.has(src)) {   // the sized copy failed: use the plain one
      failed.add(src);
      bump();
      return;
    }
    // Nothing to show: leave the box empty instead of the browser's broken-picture icon and alt text.
    delete e.currentTarget.dataset.ph;
    if (!onError) e.currentTarget.style.visibility = "hidden";
    onError?.(e);
  };

  return <img ref={setRef} src={url} onLoad={loaded} onError={errored} {...rest} />;
});

export default Img;
