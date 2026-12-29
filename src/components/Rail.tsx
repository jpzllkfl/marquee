import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

/* One sideways row for the whole app. Cards line up with the page's column but run on to the
   very edges of the screen (index.css .rail-bleed), and an arrow shows only when there is
   something that way. */
export default function Rail({ children, gap = "gap-3.5", label }: { children: ReactNode; gap?: string; label?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState<[boolean, boolean]>([false, false]);
  const look = useCallback(() => {
    const e = ref.current;
    if (!e) return;
    const l = e.scrollLeft > 8, r = e.scrollLeft + e.clientWidth < e.scrollWidth - 8;
    setMore((m) => (m[0] === l && m[1] === r ? m : [l, r]));
  }, []);
  useEffect(() => {
    const e = ref.current;
    if (!e) return;
    look();
    e.addEventListener("scroll", look, { passive: true });
    const ro = new ResizeObserver(look);
    ro.observe(e);
    return () => { e.removeEventListener("scroll", look); ro.disconnect(); };
  }, [look, children]);
  const nudge = (dir: number) => ref.current?.scrollBy({ left: dir * ref.current.clientWidth * 0.8, behavior: "smooth" });
  const Arrow = ({ dir }: { dir: -1 | 1 }) => (
    <button type="button" tabIndex={-1} aria-label={dir < 0 ? "Scroll left" : "Scroll right"} onClick={() => nudge(dir)}
      className={`rail-arrow ${dir < 0 ? "rail-arrow-l" : "rail-arrow-r"} hidden md:grid ${more[dir < 0 ? 0 : 1] ? "" : "is-off"}`}>
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.4"><path d={dir < 0 ? "m15 6-6 6 6 6" : "m9 6 6 6-6 6"} strokeLinecap="round" strokeLinejoin="round" /></svg>
    </button>
  );
  return (
    <div className="rail-wrap relative">
      <Arrow dir={-1} />
      <Arrow dir={1} />
      <div ref={ref} aria-label={label} className={`rail rail-bleed flex overflow-x-auto pb-2 ${gap}`}>{children}</div>
    </div>
  );
}
