import { useEffect, useRef } from "react";
import { Outlet, useLocation, useNavigate, useNavigationType } from "react-router-dom";
import Nav from "./components/Nav";
import MobileTabs from "./components/MobileTabs";
import CommandPalette from "./components/CommandPalette";
import { ItemMenuProvider } from "./components/ItemMenu";
import { HoverCardProvider } from "./components/HoverCard";
import { useProfile } from "./lib/profile";
import { applyAccent } from "./lib/theme";

// Per-history-entry scroll memory (survives the whole SPA session).
const scrollPos = new Map<string, number>();
if (typeof window !== "undefined" && "scrollRestoration" in window.history) {
  window.history.scrollRestoration = "manual"; // we restore, not the browser
}

/** Restore the exact scroll on back/forward (POP); scroll to top on a new page (PUSH/REPLACE). */
function useScrollRestoration() {
  const location = useLocation();
  const navType = useNavigationType();
  const restoring = useRef(false);

  // Continuously remember where we are on the CURRENT entry. Persist to sessionStorage too
  // so the offset survives a full remount. We do NOT save on cleanup: by the time cleanup
  // runs, the shorter incoming page has already CLAMPED the scroll to ~0, which would wipe
  // the real position. Instead we ignore exactly that clamp — a jump to 0 while the page is
  // now too short to hold the last position — so the good value from the last real scroll stays.
  useEffect(() => {
    const key = location.key;
    const save = () => {
      if (restoring.current) return;
      const y = window.scrollY;
      const prev = scrollPos.get(key) ?? 0;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      if (y <= 1 && prev > 100 && max < prev) return;   // outgoing-page clamp — keep the real offset
      scrollPos.set(key, y);
      try { sessionStorage.setItem("mgx_sp:" + key, String(y)); } catch { /* private mode */ }
    };
    window.addEventListener("scroll", save, { passive: true });
    return () => window.removeEventListener("scroll", save);
  }, [location.key]);

  useEffect(() => {
    let y = scrollPos.get(location.key);
    if (y == null) { try { const s = sessionStorage.getItem("mgx_sp:" + location.key); if (s != null) y = parseInt(s, 10); } catch { /* */ } }

    if (navType === "POP" && y != null && y > 0) {
      const target = y;
      restoring.current = true;
      let raf = 0, armed = false;
      const apply = () => {
        const max = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
        window.scrollTo(0, Math.min(target, max));
      };
      const finish = () => {
        restoring.current = false;
        cancelAnimationFrame(raf);
        ro.disconnect();
        window.removeEventListener("wheel", interrupt);
        window.removeEventListener("keydown", interrupt);
        window.removeEventListener("touchstart", interrupt);
      };
      // Only a DELIBERATE, fresh scroll cancels the restore — and we don't even listen for
      // one until a grace period has passed. This is the key fix: an iOS back-SWIPE is a
      // touch gesture whose tail-end events used to cancel the restore immediately, dumping
      // you at the top. Now the swipe can't abort it; only a new scroll afterward does.
      const interrupt = () => { if (armed) finish(); };
      // Re-apply as the page grows (cached paged lists + images settle over several frames),
      // so we land EXACTLY where we were even though the page starts short.
      const ro = new ResizeObserver(() => { if (restoring.current) apply(); });
      ro.observe(document.documentElement);
      apply();
      const start = performance.now();
      const tick = () => {
        if (!restoring.current) return;
        apply();
        const elapsed = performance.now() - start;
        if (!armed && elapsed > 450) {        // grace period — the back-swipe is over by now
          armed = true;
          window.addEventListener("wheel", interrupt, { passive: true });
          window.addEventListener("keydown", interrupt);
          window.addEventListener("touchstart", interrupt, { passive: true });
        }
        const reachable = document.documentElement.scrollHeight - window.innerHeight >= target - 2;
        const landed = Math.abs(window.scrollY - target) <= 2;
        // keep correcting for up to 6s (covers a slow refetch / lazy images), then settle
        if (elapsed < 6000 && !(reachable && landed && elapsed > 500)) raf = requestAnimationFrame(tick);
        else setTimeout(finish, 120);
      };
      raf = requestAnimationFrame(tick);
      return finish;
    }
    if (navType !== "POP") window.scrollTo(0, 0);
  }, [location.key, navType]);
}

export default function App() {
  const { pathname } = useLocation();
  const { profile } = useProfile();
  const nav = useNavigate();
  useScrollRestoration();
  const kidBlocked = !!profile?.kid && (["/", "/movies", "/shows"].includes(pathname) || pathname.startsWith("/studio"));
  useEffect(() => { if (kidBlocked) nav("/kids", { replace: true }); }, [kidBlocked, nav]);
  // Studio and Settings belong to whoever runs the server. A member or a child who types the
  // address gets nothing from the server anyway, so they are sent Home instead of to empty screens.
  const manageBlocked = (!!profile?.guest && (pathname.startsWith("/studio") || pathname.startsWith("/settings")))
    || (!!profile?.kid && pathname.startsWith("/settings"));
  useEffect(() => { if (manageBlocked) nav(profile?.kid ? "/kids" : "/", { replace: true }); }, [manageBlocked, nav, profile?.kid]);
  // Re-theme the app to the active profile's accent color.
  useEffect(() => { applyAccent(profile?.color); }, [profile?.color]);
  // A title, a collection or a universe on a phone is just its picture and its page: the top bar
  // and the tab bar step away (index.css, .is-detail) and Back sits where the bar was.
  const detail = /^\/(title|collection|universe)\//.test(pathname);
  return (
    <ItemMenuProvider><HoverCardProvider>
      <div className={detail ? "is-detail min-h-screen" : "min-h-screen"}>
        <Nav />
        <main>
          <Outlet />
        </main>
        <div aria-hidden className="aurora-veil" />
        <div aria-hidden className="status-veil" />
        <MobileTabs />
        {!profile?.kid ? <CommandPalette /> : null}
      </div>
    </HoverCardProvider></ItemMenuProvider>
  );
}
