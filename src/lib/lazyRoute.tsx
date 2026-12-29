import { lazy, type ComponentType } from "react";

/* React.lazy with a preload() and a synchronous fast path.

   Why: with plain lazy(), a cold open of any page except Home renders the Suspense fallback
   first. React 19 then THROTTLES the reveal — it holds the real page back ~300 ms after a fallback
   commits, to avoid flicker — even when the page's code arrived 20 ms later. Measured on
   /universe/arrowverse: fallback at 27 ms, page released at exactly 328 ms, data on screen 26 ms
   after that. The whole wait was the throttle.

   Fix: main.tsx calls preload() for the current URL's page at startup, in parallel with the
   login/profile checks. If the code has landed by the time the route renders (it almost always
   has — the checks take longer), the component is rendered DIRECTLY: nothing suspends, no
   fallback is committed, so there is nothing for React to throttle. If it hasn't, this falls back
   to normal lazy() behaviour — never worse than before. */

type Loader<P> = () => Promise<{ default: ComponentType<P> }>;
export type LazyRoute<P> = ComponentType<P> & { preload: () => Promise<unknown> };

export function lazyRoute<P extends object>(factory: Loader<P>): LazyRoute<P> {
  let Loaded: ComponentType<P> | null = null;
  let pending: Promise<unknown> | null = null;
  const preload = () =>
    (pending ??= factory().then(
      (m) => { Loaded = m.default; return m; },
      // don't cache a failure (e.g. a chunk from a previous deploy): let the next visit retry
      (e) => { pending = null; throw e; },
    ));
  const Lazy = lazy(() => preload().then(() => ({ default: Loaded as ComponentType<P> })));
  function Route(props: P) {
    const C = Loaded;
    return C ? <C {...props} /> : <Lazy {...props} />;
  }
  return Object.assign(Route, { preload });
}

/** Warm a set of page chunks when the browser is idle, so in-app navigation never waits on
 *  code. Kept to light pages: the video player (hls.js, ~560 KB) and Studio are left to load on
 *  demand so a phone on cellular isn't made to download them just for opening Home. */
export function prefetchWhenIdle(routes: { preload: () => Promise<unknown> }[]) {
  const run = () => { for (const r of routes) r.preload().catch(() => {}); };
  const w = window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void };
  if (w.requestIdleCallback) w.requestIdleCallback(run, { timeout: 4000 });
  else window.setTimeout(run, 2500);
}
