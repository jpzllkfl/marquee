// Auto-reload on new deploys — so the TV never needs a power cycle to pick up fresh code.
//
// The Marquee TV shell (tv-app/index.html) loads /tv exactly once; Tizen then *resumes*
// that already-loaded page on every reopen instead of reloading it, so a new deploy would
// stay invisible until the TV was fully powered off. This watcher fixes that: whenever the
// app comes back to the foreground (Tizen fires `visibilitychange` → visible on resume), it
// asks the server which main bundle it's serving now and, if that differs from the one this
// page is running, reloads to get the new code. It will NOT reload while a video is actually
// playing, so it can never interrupt a movie mid-stream. Works the same in any browser; it's
// just most useful on the TV. Once this build is running on a device, every future deploy is
// picked up automatically on the next reopen.

const BUNDLE_RE = /\/assets\/index-[\w-]+\.js/;

function currentBundle(): string | null {
  for (const s of Array.from(document.scripts)) {
    const m = s.src && s.src.match(BUNDLE_RE);
    if (m) return m[0];
  }
  return null;
}

export function installAutoReload() {
  const mine = currentBundle();
  if (!mine) return; // can't tell what we're running — bail rather than loop-reload

  let busy = false;
  let last = 0;

  async function check() {
    const now = Date.now();
    if (busy || now - last < 8000) return; // throttle rapid fire (focus+visibility both fire)
    // Never yank the page out from under an active stream.
    const v = document.querySelector("video");
    if (v && !v.paused && !v.ended && v.currentTime > 0) return;
    busy = true;
    last = now;
    try {
      const res = await fetch(location.pathname, { cache: "no-store" });
      const html = await res.text();
      const m = html.match(BUNDLE_RE);
      if (m && m[0] !== mine) { location.reload(); return; } // new build live → reload (busy stays set; page is going away)
    } catch {
      /* server unreachable (offline / tunnel blip) — try again on the next resume */
    }
    busy = false;
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") check();
  });
  window.addEventListener("focus", check);
  window.addEventListener("pageshow", check);
}
