import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

/* A subtle load-in: sections rise + fade once as they enter the viewport.
   Plain CSS + one IntersectionObserver (no animation library on the landing page).
   Content is never left invisible: no observer support, reduced motion, or already on
   screen at mount → shown immediately. */
export default function Reveal({ children, delay = 0 }: { children: ReactNode; delay?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") { setShown(true); return; }
    const io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) { setShown(true); io.disconnect(); }
    }, { rootMargin: "0px 0px 80px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <div ref={ref} className={"reveal" + (shown ? " is-in" : "")} style={delay ? { transitionDelay: `${delay}s` } : undefined}>
      {children}
    </div>
  );
}
