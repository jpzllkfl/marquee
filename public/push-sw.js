// Notification worker. Its ONLY job: show a notification when the server sends one, and open
// Marquee at the right page when it is tapped.
//
// It deliberately has no "fetch" handler and keeps no cache, so it can never serve an old copy
// of the app (an earlier, different worker did exactly that and froze every update). The server
// sends this file with no-store, and the app's start-up clean-up leaves this one worker alone.
self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("push", (event) => {
  let m = {};
  try { m = event.data ? event.data.json() : {}; } catch (_) { m = { body: event.data ? event.data.text() : "" }; }
  event.waitUntil(self.registration.showNotification(m.title || "Marquee", {
    body: m.body || "",
    icon: "/marquee-192.png",
    badge: "/marquee-192.png",
    tag: m.tag || undefined,
    data: { url: m.url || "/" },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const path = (event.notification.data && event.notification.data.url) || "/";
  const url = new URL(path, self.location.origin).href;
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const w of wins) {
      if (new URL(w.url).origin !== self.location.origin) continue;
      try { await w.focus(); } catch (_) { /* some browsers only allow openWindow */ }
      w.postMessage({ type: "marquee-open", url: path });   // the open app goes to the page itself
      return;
    }
    await self.clients.openWindow(url);
  })());
});
