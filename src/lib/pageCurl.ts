// A real page-curl, drawn on a 2D canvas from a raster of the book page.
//
// epub lays an entire chapter out as one very wide strip of CSS columns inside the iframe, and
// shows one page by scrolling a 1-page-wide container over it. So we rasterize the WHOLE chapter
// once (cheap to reuse), then blit the exact visible page slice ourselves — html2canvas' own
// cropping doesn't line up with the columns, but our blit does.
//
// The page is sliced into thin vertical strips mapped onto a cylinder that sweeps across the
// sheet: the page lifts, bends and rolls away, revealing the live next/prev page beneath the
// (transparent) canvas. Front strips show the page, back strips show paper with a faint ghost of
// print, and soft shadow + a bright crease sell the fold. No WebGL, no per-frame rasterization.

export type CurlDir = "next" | "prev";

const N = 80;                 // strips
const R = 0.11;               // cylinder radius (fraction of page width)
const PI = Math.PI;

export interface CurlHandle {
  draw: (p: number) => void;
  animate: (ms: number) => Promise<void>;
  destroy: () => void;
}

export interface Chapter { canvas: HTMLCanvasElement; scale: number; contentW: number }

function hexToRgb(hex: string): [number, number, number] {
  const m = hex.replace("#", "");
  const v = m.length === 3 ? m.split("").map((c) => c + c).join("") : m;
  const n = parseInt(v, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function createCurl(opts: {
  host: HTMLElement;             // the paper card (position: relative)
  region: DOMRect;               // page area, relative to host
  chapter: Chapter;              // full-chapter raster
  sx: number;                    // scrollLeft of the current page (CSS px)
  pageW: number; pageH: number;  // visible page size (CSS px)
  dir: CurlDir;
  paper: string;
  dark: boolean;
}): CurlHandle {
  const { host, region, chapter, sx, pageW, pageH, dir, paper, dark } = opts;
  const dpr = Math.max(1, Math.min(2.5, window.devicePixelRatio || 1));
  const W = region.width, H = region.height;
  const BW = Math.round(W * dpr), BH = Math.round(H * dpr);
  const S = chapter.scale;
  const sliceX = sx * S, sliceW = pageW * S, sliceH = pageH * S;   // page rect inside the full raster

  const cv = document.createElement("canvas");
  cv.width = BW; cv.height = BH;
  cv.style.cssText = `position:absolute;left:${region.left}px;top:${region.top}px;width:${W}px;height:${H}px;z-index:5;pointer-events:none;`;
  host.appendChild(cv);
  const ctx = cv.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  const [pr, pg, pb] = hexToRgb(paper);

  function map(cx: number, L: number) {
    const d = cx - L;
    if (d <= 0) return { x: cx, z: 0, shade: 1, back: false, flat: true };
    const ang = d / R;
    if (ang <= PI) {
      const x = L + R * Math.sin(ang);
      const z = R * (1 - Math.cos(ang));
      return { x, z, shade: Math.max(0.1, 0.56 + 0.44 * Math.cos(ang)), back: ang > PI / 2, flat: false };
    }
    const over = ang - PI;
    return { x: L - R * over, z: 2 * R, shade: 0.42, back: true, flat: false };
  }

  function draw(p: number) {
    ctx.clearRect(0, 0, BW, BH);
    const L = 1 - p * 1.32;                 // curl line sweeps from the right edge off the left
    // Both directions roll the current page away the same (clean) way; only the page revealed
    // beneath differs (epub.next vs epub.prev). A mirrored prev-curl jumbled the columns.
    const flip = false;
    void dir;
    const srcStep = sliceW / N;
    const stepN = 1 / N;
    const px = (nx: number) => (flip ? (1 - nx) : nx) * BW;

    // contact shadow the lifted page casts on the revealed sheet, just behind the fold
    {
      const foldN = Math.max(0, Math.min(1, L));
      const fx = px(foldN);
      const sg = 0.18 * BW;
      const g = flip ? ctx.createLinearGradient(fx, 0, fx + sg, 0) : ctx.createLinearGradient(fx, 0, fx - sg, 0);
      g.addColorStop(0, `rgba(0,0,0,${dark ? 0.55 : 0.34})`);
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g;
      if (flip) ctx.fillRect(fx, 0, sg, BH); else ctx.fillRect(fx - sg, 0, sg, BH);
    }

    // strips, far edge first
    for (let k = N - 1; k >= 0; k--) {
      const cx0 = k * stepN;
      const a = map(cx0, L), b = map(cx0 + stepN, L);
      const destLeft = Math.min(a.x, b.x);
      let destW = Math.abs(b.x - a.x); if (destW < 0.0004) destW = 0.0004;
      const z = (a.z + b.z) / 2;
      const sh = 1 - z * 0.24;
      const dTop = ((1 - sh) / 2) * BH;
      const dH = sh * BH;
      const dW = destW * BW + 0.8;
      const dX = flip ? px(destLeft + destW) : px(destLeft);
      const drawX = flip ? dX - dW : dX;
      const si = flip ? (N - 1 - k) : k;
      const fx = sliceX + si * srcStep;

      if (a.back && b.back) {
        ctx.fillStyle = `rgb(${pr},${pg},${pb})`;
        ctx.fillRect(drawX, dTop, dW, dH);
        ctx.globalAlpha = dark ? 0.16 : 0.1;
        ctx.drawImage(chapter.canvas, fx, 0, srcStep, sliceH, drawX, dTop, dW, dH);
        ctx.globalAlpha = 1;
      } else {
        ctx.drawImage(chapter.canvas, fx, 0, srcStep, sliceH, drawX, dTop, dW, dH);
      }
      const shade = (a.shade + b.shade) / 2;
      if (shade < 1) { ctx.fillStyle = `rgba(0,0,0,${(1 - shade) * (dark ? 0.8 : 0.6)})`; ctx.fillRect(drawX, dTop, dW, dH); }
    }

    // bright crease along the lifted edge
    {
      const fx = px(Math.max(-0.2, Math.min(1.2, L)));
      const hw = 0.016 * BW + 2;
      const g = ctx.createLinearGradient(fx - hw, 0, fx + hw, 0);
      g.addColorStop(0, "rgba(255,255,255,0)");
      g.addColorStop(0.5, `rgba(255,255,255,${dark ? 0.12 : 0.45})`);
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g;
      ctx.fillRect(fx - hw, 0, hw * 2, BH);
    }
  }

  let raf = 0;
  function animate(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const t0 = performance.now();
      const tick = (now: number) => {
        const t = Math.min(1, (now - t0) / ms);
        const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;   // easeInOutCubic
        draw(e);
        if (t < 1) raf = requestAnimationFrame(tick); else resolve();
      };
      raf = requestAnimationFrame(tick);
    });
  }
  function destroy() { cancelAnimationFrame(raf); cv.remove(); }
  return { draw, animate, destroy };
}

// Rasterize the whole current chapter (one wide column strip). Reused for every page in it.
export async function captureChapter(card: HTMLElement): Promise<Chapter | null> {
  const h2c = (window as any).html2canvas;
  if (!h2c) return null;
  const iframe = card.querySelector("iframe") as HTMLIFrameElement | null;
  const container = card.querySelector(".epub-container") as HTMLElement | null;
  if (!iframe || !iframe.contentDocument || !container) return null;
  const idoc = iframe.contentDocument;
  const contentW = Math.max(idoc.documentElement.scrollWidth, idoc.body?.scrollWidth || 0);
  const contentH = container.clientHeight;
  if (contentW < 4 || contentW > 40000 || contentH < 4) return null;    // guard giant chapters
  // Keep the raster within iOS Safari's canvas limits (area + dimension) — cap the width at
  // ~8000px and the area well under 16M; for a long chapter this trades a little crispness
  // (only visible mid-turn) for not coming back blank on the phone.
  let scale = contentW > 7000 ? 1 : 1.5;
  const maxW = 8000, maxArea = 12_000_000;
  if (contentW * scale > maxW) scale = maxW / contentW;
  if (contentW * scale * contentH * scale > maxArea) scale = Math.sqrt(maxArea / (contentW * contentH));
  const cs = getComputedStyle(idoc.body);
  const colW = cs.columnWidth, colGap = cs.columnGap;
  try {
    const canvas: HTMLCanvasElement = await h2c(idoc.body, {
      backgroundColor: null, scale, logging: false,
      width: contentW, height: contentH, windowWidth: contentW, windowHeight: contentH,
      removeContainer: true, imageTimeout: 0,
      // html2canvas re-lays-out the clone and ignores the fixed-height CSS multi-column paging,
      // collapsing it to one narrow block. Re-impose the column layout on the clone so the raster
      // matches what the browser actually shows (one page == one column slice).
      onclone: (cdoc: Document) => {
        const b = cdoc.body;
        b.style.height = contentH + "px"; b.style.maxHeight = contentH + "px";
        b.style.width = contentW + "px"; b.style.overflow = "hidden";
        b.style.columnWidth = colW; b.style.columnGap = colGap; b.style.columnFill = "auto";
        cdoc.documentElement.style.height = contentH + "px";
      },
    });
    return { canvas, scale, contentW };
  } catch { return null; }
}

// Geometry of the current page within the card, for positioning the curl canvas.
export function pageGeometry(card: HTMLElement): { region: DOMRect; sx: number; pageW: number; pageH: number } | null {
  const container = card.querySelector(".epub-container") as HTMLElement | null;
  if (!container) return null;
  const cr = container.getBoundingClientRect(), hr = card.getBoundingClientRect();
  return {
    region: new DOMRect(cr.left - hr.left, cr.top - hr.top, cr.width, cr.height),
    sx: container.scrollLeft, pageW: container.clientWidth, pageH: container.clientHeight,
  };
}

export function loadHtml2Canvas(): Promise<void> {
  return new Promise((resolve) => {
    if ((window as any).html2canvas) return resolve();
    const s = document.createElement("script");
    s.src = "https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js";
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => resolve();
    document.head.appendChild(s);
  });
}
