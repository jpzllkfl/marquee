// Self-destroying service worker (kill switch).
//
// A previous build shipped a precaching worker that Cloudflare froze, trapping the app on
// stale code. This replacement worker exists only to REMOVE that one: when an old worker's
// update check picks this up, it takes control, deletes every cache, unregisters itself, and
// reloads open windows so the app runs from the network on the current build. The live app
// registers no worker at all, so nothing re-installs after this runs.
self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    try {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    } catch (_) { /* ignore */ }
    try { await self.registration.unregister(); } catch (_) { /* ignore */ }
    try {
      const clients = await self.clients.matchAll({ type: "window" });
      for (const c of clients) { try { c.navigate(c.url); } catch (_) { /* ignore */ } }
    } catch (_) { /* ignore */ }
  })());
});

// Never serve anything from cache — always hit the network.
self.addEventListener("fetch", () => { /* pass through to network */ });
