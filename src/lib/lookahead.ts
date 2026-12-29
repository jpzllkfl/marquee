/* Posters load before they come into view.

   Pictures are marked loading="lazy" so a long page does not fetch everything at once. The
   browser's own rule then starts a picture only when it is almost on screen, and inside a row
   that scrolls sideways (every shelf on Home) not until it is actually inside the row: Safari on
   an iPhone showed a blank tile for every poster a swipe uncovered. This takes over:
     · a picture within about a screen and a half above or below the view starts loading;
     · a row within that distance starts the posters it shows plus the next two widths of it,
       and keeps two widths ahead while it is swiped. */

const AHEAD_Y = "1200px";
const AHEAD_X = 2.2;                              // row widths ahead of what a row shows

let started = false;

function eager(img: HTMLImageElement) {
  if (img.loading !== "eager") img.loading = "eager";
}

function warmRow(row: HTMLElement) {
  const box = row.getBoundingClientRect();
  if (box.width < 1) return;
  const lo = box.left - box.width * 0.5, hi = box.right + box.width * AHEAD_X;
  for (const img of row.querySelectorAll<HTMLImageElement>('img[loading="lazy"]')) {
    const r = img.getBoundingClientRect();
    if (r.right >= lo && r.left <= hi) eager(img);
  }
}

const scrolling = new WeakMap<HTMLElement, () => void>();

function rowNear(row: HTMLElement, near: boolean) {
  const had = scrolling.get(row);
  if (near && !had) {
    let queued = false;
    const on = () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; warmRow(row); });
    };
    row.addEventListener("scroll", on, { passive: true });
    scrolling.set(row, on);
    warmRow(row);
  } else if (!near && had) {
    row.removeEventListener("scroll", had);
    scrolling.delete(row);
  }
}

export function startLookahead() {
  if (started || typeof window === "undefined" || typeof IntersectionObserver === "undefined") return;
  started = true;
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const el = e.target as HTMLElement;
      if (el.classList.contains("rail")) rowNear(el, e.isIntersecting);
      else if (e.isIntersecting) { eager(el as HTMLImageElement); io.unobserve(el); }
    }
  }, { rootMargin: `${AHEAD_Y} 0px` });

  const watched = new WeakSet<Element>();
  const add = (root: ParentNode) => {
    if (root instanceof HTMLElement && (root.classList.contains("rail") || (root instanceof HTMLImageElement && root.loading === "lazy"))) {
      if (!watched.has(root)) { watched.add(root); io.observe(root); }
    }
    for (const el of root.querySelectorAll?.('.rail, img[loading="lazy"]') ?? []) {
      if (!watched.has(el)) { watched.add(el); io.observe(el); }
    }
  };
  // A row that grows (more posters arrive) is looked at again.
  const grown = new Set<HTMLElement>();
  let flush = 0;
  new MutationObserver((muts) => {
    for (const m of muts) {
      for (const n of m.addedNodes) {
        if (n.nodeType !== 1) continue;
        add(n as Element as HTMLElement);
        const row = (n as Element).closest?.(".rail") as HTMLElement | null;
        if (row && scrolling.has(row)) grown.add(row);
      }
    }
    if (grown.size && !flush) {
      flush = requestAnimationFrame(() => { flush = 0; for (const r of grown) warmRow(r); grown.clear(); });
    }
  }).observe(document.body, { childList: true, subtree: true });
  add(document.body);
}
