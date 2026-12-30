import { StrictMode, Suspense } from "react";
import { lazyRoute, prefetchWhenIdle } from "./lib/lazyRoute";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// Self-heal: permanently kill any old service worker (a previous build shipped a
// precaching SW that Cloudflare froze, trapping the app on stale code) and wipe its
// caches. Once this build has run on a device, no worker controls it again, so every
// launch loads fresh from the network. Safe to run forever — it's a no-op with none.
// The one worker left alone is the notification worker (/push-sw.js): it only shows
// notifications, has no fetch handler and no cache, so it cannot serve an old app.
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.getRegistrations()
    .then((regs) => {
      for (const r of regs) {
        const url = (r.active || r.waiting || r.installing)?.scriptURL || "";
        if (!url.endsWith("/push-sw.js")) r.unregister();
      }
    })
    .catch(() => {});
  if ("caches" in window) {
    caches.keys().then((keys) => { for (const k of keys) caches.delete(k); }).catch(() => {});
  }
}
// Apply the saved UI/font scale before first paint so text is sized right immediately.
try { const s = localStorage.getItem("mgx_uiscale"); if (s) (document.documentElement.style as unknown as { zoom: string }).zoom = s; } catch { /* private mode */ }
// Pick up new deploys automatically on resume (no TV power cycle needed). See autoreload.ts.
import { installAutoReload } from "./lib/autoreload";
import { api } from "./lib/api";
import { pushBoot } from "./lib/push";
import { persistRestore, persistVerify, persistWatch } from "./lib/persist";
installAutoReload();
pushBoot();
import { BrowserRouter, Routes, Route } from "react-router-dom";
import "./index.css";
import App from "./App";
import AuthGate from "./components/AuthGate";
import { JoinGate } from "./components/Join";
import { SetupGate } from "./components/SetupWizard";
import ProfileGate from "./lib/profile";
import TizenRemote from "./components/TizenRemote";
import { formatReady } from "./lib/img";
import { startLookahead } from "./lib/lookahead";
import { watchDetailLinks } from "./lib/warm";
import { watchThemeLinks } from "./lib/themeMusic";
import Home from "./pages/Home";              // eager: the landing page, so no first-paint flash
// Everything else is a separate chunk, fetched only when its route is first visited.
// This keeps the cold-load bundle small — the big ones (the Watch player, the Studio
// dashboards, the whole /tv 10-foot UI) never ship to someone who just opens Home.
const Title = lazyRoute(() => import("./pages/Title"));
const Watch = lazyRoute(() => import("./pages/Watch"));
const Library = lazyRoute(() => import("./pages/Library"));
const CustomLibrary = lazyRoute(() => import("./pages/CustomLibrary"));
const Collection = lazyRoute(() => import("./pages/Collection"));
const Person = lazyRoute(() => import("./pages/Person"));
const Discover = lazyRoute(() => import("./pages/Discover"));
const MyList = lazyRoute(() => import("./pages/MyList"));
const Tonight = lazyRoute(() => import("./pages/Tonight"));
const Live = lazyRoute(() => import("./pages/Live"));
const Settings = lazyRoute(() => import("./pages/Settings"));
const Universes = lazyRoute(() => import("./pages/Universes"));
const Universe = lazyRoute(() => import("./pages/Universe"));
const Studio = lazyRoute(() => import("./pages/Studio"));
const Tv = lazyRoute(() => import("./pages/Tv"));
const TvTitle = lazyRoute(() => import("./pages/TvTitle"));
const TvLibrary = lazyRoute(() => import("./pages/TvLibrary"));
const TvLibraries = lazyRoute(() => import("./pages/TvLibraries"));
const TvBrowse = lazyRoute(() => import("./pages/TvBrowse"));
const TvUniverses = lazyRoute(() => import("./pages/TvUniverses"));
const TvUniverse = lazyRoute(() => import("./pages/TvUniverse"));
const TvSearch = lazyRoute(() => import("./pages/TvSearch"));
const TvLive = lazyRoute(() => import("./pages/TvLive"));
const RefHome = lazyRoute(() => import("./pages/RefHome"));
const YearReview = lazyRoute(() => import("./pages/YearReview"));
const Wrapped = lazyRoute(() => import("./pages/Wrapped"));
const Audiobooks = lazyRoute(() => import("./pages/Audiobooks"));
const AudiobookPlayer = lazyRoute(() => import("./pages/AudiobookPlayer"));
const AudiobookCollection = lazyRoute(() => import("./pages/AudiobookCollection"));
const Ebooks = lazyRoute(() => import("./pages/Ebooks"));
const EbookReader = lazyRoute(() => import("./pages/EbookReader"));
const EbookCollection = lazyRoute(() => import("./pages/EbookCollection"));

// Minimal, on-brand fallback while a route chunk loads — a black screen (the app's
// own background) so there's no white flash, with a soft pulsing mark.
function RouteFallback() {
  return (
    <div style={{ minHeight: "100vh", background: "radial-gradient(120% 90% at 50% 0%,#17142a 0%,#0b0b10 55%,#08080c 100%)", display: "grid", placeItems: "center" }}>
      <div style={{ width: 44, height: 44, borderRadius: 14, background: "linear-gradient(135deg,#8b6cff,#d16bff)", boxShadow: "0 0 60px #8b6cff66",
        opacity: 0.9, animation: "mgxpulse 1s ease-in-out infinite" }} />
      <style>{"@keyframes mgxpulse{0%,100%{opacity:.25;transform:scale(.9)}50%{opacity:.9;transform:scale(1)}}"}</style>
    </div>
  );
}

// gcTime: a page you have left stays in memory for a day (it was 5 minutes), so coming back to
// Home after a film shows it at once and refreshes behind, instead of starting from a spinner.
const qc = new QueryClient({
  defaultOptions: { queries: { staleTime: 60_000, gcTime: 24 * 3600_000, refetchOnWindowFocus: false } },
});
// Put back what this device knew last time (see lib/persist.ts), so the first paint does not
// wait on the network at all; everything is still asked again below and swapped in.
const restored = persistRestore(qc);
persistWatch(qc);

// COLD-LOAD FIX: the startup gates (setup → auth → profile → home) are nested, so each one
// blocked on its own round-trip before the next mounted — ~5 serial requests over the tunnel
// before Home even started fetching (the ~8s cold open). Kick every independent boot query off
// in PARALLEL right now so the gates read them straight from cache (≈1 round-trip, not 5).
try {
  // staleTime 0 when the answers came from the kept copy: they are on screen already, and are
  // checked against the server right now. Fresh install: exactly as before.
  const st = restored ? 0 : Infinity;
  const boot = [
    qc.prefetchQuery({ queryKey: ["setup-status"], queryFn: () => api.setupStatus(), retry: false, staleTime: restored ? 0 : undefined }),
    qc.prefetchQuery({ queryKey: ["session"], queryFn: api.session, retry: false, staleTime: st }),
    qc.prefetchQuery({ queryKey: ["me"], queryFn: api.me, retry: false, staleTime: st }),
    qc.prefetchQuery({ queryKey: ["profiles"], queryFn: api.profiles, retry: false, staleTime: st }),
  ];
  if (restored) Promise.all(boot).then(() => persistVerify(qc)).catch(() => {});
  // The DATA for the page being opened, fetched alongside the boot checks (one round-trip
  // saved over the tunnel). Home used to be prefetched on EVERY cold load — ~290 KB of JSON
  // competing for bandwidth even when you were opening a universe or a title.
  const path = window.location.pathname;
  const uni = path.match(/^\/(tv\/)?universe\/([^/]+)/);
  const lib = path.match(/^\/(movies|comedy|documentaries|shows|anime|kids|kidstv|sports)\/?$/);
  if (path === "/") qc.prefetchQuery({ queryKey: ["home"], queryFn: api.home });
  else if (path === "/tv" || path === "/tv/") qc.prefetchQuery({ queryKey: ["tvhome"], queryFn: api.home });
  else if (lib) qc.prefetchQuery({ queryKey: ["libhome", lib[1]], queryFn: () => api.libraryHome(lib[1]) });
  else if (path === "/universes") qc.prefetchQuery({ queryKey: ["universes"], queryFn: () => api.universes() });
  else if (uni) {
    const id = decodeURIComponent(uni[2]);
    if (uni[1]) qc.prefetchQuery({ queryKey: ["tvuniverse", id], queryFn: () => api.universe(id) });
    else qc.prefetchQuery({ queryKey: ["universe", id, "release"], queryFn: () => api.universe(id, "release") });
  }
} catch { /* prefetch is best-effort */ }

// The CODE for the page being opened, started now — in parallel with the boot checks above — so
// it's already loaded when the route first renders. See lib/lazyRoute.tsx for why that matters
// (it avoids React's ~300 ms Suspense reveal throttle on every cold open).
type Preloadable = { preload: () => Promise<unknown> };
const ROUTE_CODE: [RegExp, Preloadable][] = [
  [/^\/title\//, Title], [/^\/watch\//, Watch],
  [/^\/(movies|comedy|documentaries|shows|anime|kids|kidstv|sports)\/?$/, Library],
  [/^\/collection\//, Collection], [/^\/person\//, Person], [/^\/discover/, Discover], [/^\/mylist/, MyList],
  [/^\/live\/?$/, Live], [/^\/settings/, Settings], [/^\/studio/, Studio],
  [/^\/universes\/?$/, Universes], [/^\/universe\//, Universe],
  [/^\/tv\/?$/, Tv], [/^\/tv\/title\//, TvTitle], [/^\/tv\/(lib\/|movies|shows)/, TvLibrary],
  [/^\/tv\/libraries/, TvLibraries], [/^\/tv\/collection\//, TvBrowse],
  [/^\/tv\/universes/, TvUniverses], [/^\/tv\/universe\//, TvUniverse],
  [/^\/tv\/search/, TvSearch], [/^\/tv\/live/, TvLive],
  [/^\/ref/, RefHome], [/^\/yearreview/, YearReview],
  [/^\/wrapped/, Wrapped],
  [/^\/audiobooks/, Audiobooks], [/^\/audiobook\//, AudiobookPlayer], [/^\/audiobook-collection\//, AudiobookCollection],
  [/^\/ebooks/, Ebooks], [/^\/ebook\//, EbookReader], [/^\/ebook-collection\//, EbookCollection],
];
const here = window.location.pathname;
const routeCodeReady: Promise<unknown> =
  ROUTE_CODE.find(([re]) => re.test(here))?.[1].preload().catch(() => {}) ?? Promise.resolve();
{
  // …and the pages you're likely to go to next, once the browser is idle, so tapping into them
  // never waits on code. TV gets its own set; the video player and Studio stay on-demand.
  prefetchWhenIdle(here.startsWith("/tv")
    ? [TvUniverses, TvUniverse, TvTitle, TvLibrary, TvLibraries, TvSearch]
    : [Universes, Universe, Library, Title, Collection, Discover, Person, Live, MyList]);
}

// Mount only once the page's code is in hand, capped at 1.5 s. Mounting earlier means React
// shows the Suspense placeholder and then — by design — holds the real page back ~300 ms after
// it (measured on /tv/universe: placeholder 25 ms → page 327 ms, with the code long since
// loaded). Before mount the screen is already the app's black background, so this looks the
// same, just finishes sooner. The cap means a slow network can never leave it blank for long:
// past 1.5 s it mounts anyway and behaves exactly as before.
startLookahead();                          // posters start loading before they come into view
watchThemeLinks(qc);                       // …and a title's music before its page opens
watchDetailLinks(qc);                      // …and its logo, so the page opens with it showing
const mount = () => createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={qc}>
      <JoinGate>
      <SetupGate>
      <AuthGate>
      <ProfileGate>
      <BrowserRouter>
        <TizenRemote />
        <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route element={<App />}>
            <Route path="/" element={<Home />} />
            <Route path="/movies" element={<Library kind="movies" title="Movies" />} />
            <Route path="/comedy" element={<Library kind="comedy" title="Comedy" />} />
            <Route path="/documentaries" element={<Library kind="documentaries" title="Documentaries" />} />
            <Route path="/shows" element={<Library kind="shows" title="Shows" />} />
            <Route path="/anime" element={<Library kind="anime" title="Anime" />} />
            <Route path="/kids" element={<Library kind="kids" title="Kids" />} />
            <Route path="/kidstv" element={<Library kind="kidstv" title="Kids TV" />} />
            <Route path="/sports" element={<Library kind="sports" title="Sports" />} />
            <Route path="/collection/:id" element={<Collection />} />
            <Route path="/live" element={<Live />} />
            <Route path="/universes" element={<Universes />} />
            <Route path="/universe/:id" element={<Universe />} />
            <Route path="/title/:id" element={<Title />} />
            <Route path="/person/:name" element={<Person />} />
            <Route path="/discover" element={<Discover />} />
            <Route path="/tonight" element={<Tonight />} />
            <Route path="/mylist" element={<MyList />} />
            <Route path="/audiobooks" element={<Audiobooks />} />
            <Route path="/audiobook/:id" element={<AudiobookPlayer />} />
            <Route path="/audiobook-collection/:id" element={<AudiobookCollection />} />
            <Route path="/ebooks" element={<Ebooks />} />
            <Route path="/ebook-collection/:id" element={<EbookCollection />} />
            <Route path="/library/:kind" element={<CustomLibrary />} />
            <Route path="/studio" element={<Studio />} />
            <Route path="/settings" element={<Settings />} />
          </Route>
          <Route path="/watch/:id" element={<Watch />} />
          <Route path="/yearreview" element={<YearReview />} />
          <Route path="/wrapped" element={<Wrapped />} />
          <Route path="/ebook/:id" element={<EbookReader />} />
          <Route path="/ref" element={<RefHome />} />
          <Route path="/tv" element={<Tv />} />
          <Route path="/tv/title/:id" element={<TvTitle />} />
          <Route path="/tv/libraries" element={<TvLibraries />} />
          <Route path="/tv/lib/:kind" element={<TvLibrary />} />
          <Route path="/tv/movies" element={<TvLibrary />} />
          <Route path="/tv/shows" element={<TvLibrary />} />
          <Route path="/tv/collection/:id" element={<TvBrowse />} />
          <Route path="/tv/universes" element={<TvUniverses />} />
          <Route path="/tv/universe/:id" element={<TvUniverse />} />
          <Route path="/tv/search" element={<TvSearch />} />
          <Route path="/tv/live" element={<TvLive />} />
        </Routes>
        </Suspense>
      </BrowserRouter>
      </ProfileGate>
      </AuthGate>
      </SetupGate>
      </JoinGate>
    </QueryClientProvider>
  </StrictMode>
);
// formatReady: whether this device shows AVIF pictures. Known at once after the first visit;
// on a first visit it takes a few milliseconds and can never hold the app up (250 ms cap).
Promise.all([Promise.race([routeCodeReady, new Promise((r) => window.setTimeout(r, 1500))]).catch(() => undefined), formatReady()]).then(mount, mount);
