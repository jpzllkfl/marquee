import { useEffect, useState } from "react";

/* First things first.

   Home builds ~4,000 elements. Built in one go that is a single 0.1-0.4 s burst (phone-dependent)
   during which nothing appears. The first time a page is shown in a session, `useStaged` lets it
   draw its top (the hero and the first couple of rows) and adds the rest one frame later, well
   before anyone can scroll to it.

   Only the FIRST showing is staged. Coming back to the page later draws everything at once, so
   the page is its full height immediately and the saved scroll position can be restored. */

const done = new Set<string>();

export function useStaged(name: string, ready: boolean): boolean {
  const [all, setAll] = useState(() => done.has(name));
  useEffect(() => {
    if (all || !ready) return;
    let t = 0;
    const raf = requestAnimationFrame(() => { t = window.setTimeout(() => { done.add(name); setAll(true); }, 0); });
    return () => { cancelAnimationFrame(raf); window.clearTimeout(t); };
  }, [all, ready, name]);
  return all || done.has(name);
}
