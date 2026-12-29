// Push notifications on this device. The server keeps one sign-up per device, tied to the
// profile using it; this file is the device's half. Two kinds of device:
//   - a browser, or Marquee added to the Home Screen: Web Push, through the notification
//     worker (/push-sw.js);
//   - the Marquee iPhone/iPad app: Apple's own push service. The app asks iOS for permission
//     and hands back the device's address (see PushCenter.swift); everything else is the same.

export type PushCategory = { id: string; label: string; sub: string; on: boolean; studio: boolean };
export type PushStatus = {
  available: boolean; key: string | null; subscribed: boolean; studio: boolean; apns?: boolean;
  cats: Record<string, boolean>; categories: PushCategory[];
};
// Why this device cannot have notifications, when it cannot.
export type PushBlock = null | "old-app" | "ios-install" | "unsupported" | "denied" | "server" | "app-key" | "app-key-owner";

const WORKER = "/push-sw.js";
const post = <T,>(path: string, body: unknown) =>
  fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json() as Promise<T>);

const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isStandalone = () => (navigator as unknown as { standalone?: boolean }).standalone === true || window.matchMedia?.("(display-mode: standalone)").matches;

// ---- the iPhone/iPad app ----
type NativeWin = { webkit?: { messageHandlers?: { marqueeNative?: { postMessage: (m: unknown) => void } } }; __marqueeNative?: { push?: number } };
type NativeAnswer = { op: string; state: "authorized" | "denied" | "notDetermined"; token: string; env: string };
const nativeBridge = () => (window as unknown as NativeWin).webkit?.messageHandlers?.marqueeNative;
const inApp = () => !!nativeBridge();
/** True inside the iPhone/iPad app (as opposed to a browser or the Home Screen web app). */
export const pushInApp = inApp;
const appHasPush = () => inApp() && !!(window as unknown as NativeWin).__marqueeNative?.push;
let appDenied = false;
// Whether notifications were turned on in the app on this device (see pushBoot).
function appWanted(set?: boolean) {
  try {
    if (set === true) localStorage.setItem("mgx.push.app", "1");
    else if (set === false) localStorage.removeItem("mgx.push.app");
    return localStorage.getItem("mgx.push.app") === "1";
  } catch { return false; }
}

function askApp(op: "status" | "enable" | "disable", waitMs: number): Promise<NativeAnswer | null> {
  return new Promise((resolve) => {
    const done = (v: NativeAnswer | null) => { window.removeEventListener("marquee-native-push", on); window.clearTimeout(t); resolve(v); };
    const on = (e: Event) => { const d = (e as CustomEvent<NativeAnswer>).detail; if (d?.op === op) { appDenied = d.state === "denied"; done(d); } };
    const t = window.setTimeout(() => done(null), waitMs);
    window.addEventListener("marquee-native-push", on);
    try { nativeBridge()!.postMessage({ action: "push", op }); } catch { done(null); }
  });
}

export function pushBlock(): PushBlock {
  if (inApp()) return !appHasPush() ? "old-app" : appDenied ? "denied" : null;
  const has = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  if (!has) return isIOS() && !isStandalone() ? "ios-install" : "unsupported";   // Safari tab: iOS only allows it from the Home Screen
  if (Notification.permission === "denied") return "denied";
  return null;
}

function keyBytes(b64: string) {
  const s = atob(b64.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

function deviceName() {
  const ua = navigator.userAgent;
  const what = /iPhone/.test(ua) ? "iPhone" : isIOS() ? "iPad" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac/.test(ua) ? "Mac" : "Device";
  if (inApp()) return `${what} · app`;
  const how = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "";
  return how && !/iPhone|iPad/.test(what) ? `${what} · ${how}` : what;
}

// This device's sign-up, whichever kind it is. `endpoint` is how the server knows it.
type Device = { endpoint: string; web?: PushSubscription; app?: { token: string; env: string } };

async function registration() {
  return (await navigator.serviceWorker.getRegistration(WORKER)) ?? null;
}

async function current(): Promise<Device | null> {
  if (inApp()) {
    if (!appHasPush()) return null;
    const a = await askApp("status", 4000);
    return a && a.state === "authorized" && a.token ? { endpoint: "apns:" + a.token, app: { token: a.token, env: a.env } } : null;
  }
  const b = pushBlock();
  if (b && b !== "denied") return null;
  try {
    const sub = (await (await registration())?.pushManager.getSubscription()) ?? null;
    return sub ? { endpoint: sub.endpoint, web: sub } : null;
  } catch { return null; }
}

const signUp = (d: Device) => post<PushStatus & { ok: boolean; error?: string }>("/api/push/subscribe",
  d.app ? { app: d.app, device: deviceName() } : { subscription: d.web!.toJSON(), device: deviceName() });

export async function pushStatus(): Promise<PushStatus> {
  const d = await current();
  return post<PushStatus>("/api/push/status", { endpoint: d?.endpoint ?? "" });
}

// Must run from a tap: the permission question only appears in response to one.
export async function pushEnable(): Promise<{ ok: boolean; error?: string; status?: PushStatus }> {
  const block = pushBlock();
  if (block && !(inApp() && block === "denied")) return { ok: false, error: block };
  const st = await post<PushStatus>("/api/push/status", { endpoint: "" });
  if (inApp()) {
    if (!st.apns) return { ok: false, error: st.studio ? "app-key-owner" : "app-key" };
    const a = await askApp("enable", 120_000);
    if (!a) return { ok: false, error: "The app did not answer. Close Marquee, open it again and retry." };
    if (a.state !== "authorized") return { ok: false, error: a.state === "denied" ? "denied" : "dismissed" };
    if (!a.token) return { ok: false, error: "Apple did not give this device an address. Check the connection and try again." };
    const r = await signUp({ endpoint: "apns:" + a.token, app: { token: a.token, env: a.env } });
    if (r.ok) appWanted(true);
    return r.ok ? { ok: true, status: { ...st, ...r } } : { ok: false, error: r.error || "server" };
  }
  if (!st.available || !st.key) return { ok: false, error: "server" };
  const perm = await Notification.requestPermission();
  if (perm !== "granted") return { ok: false, error: perm === "denied" ? "denied" : "dismissed" };
  const reg = await navigator.serviceWorker.register(WORKER, { scope: "/", updateViaCache: "none" });
  await navigator.serviceWorker.ready;
  const opts = { userVisibleOnly: true, applicationServerKey: keyBytes(st.key) };
  let sub: PushSubscription;
  try {
    sub = await reg.pushManager.subscribe(opts);
  } catch {
    // an old sign-up made with a different server key: drop it and sign up again
    try { await (await reg.pushManager.getSubscription())?.unsubscribe(); } catch { /* ignore */ }
    sub = await reg.pushManager.subscribe(opts);
  }
  const r = await signUp({ endpoint: sub.endpoint, web: sub });
  if (!r.ok) { try { await sub.unsubscribe(); } catch { /* ignore */ } return { ok: false, error: r.error || "server" }; }
  return { ok: true, status: { ...st, ...r } };
}

export async function pushDisable(): Promise<void> {
  const d = await current();
  if (!d) return;
  await post("/api/push/unsubscribe", { endpoint: d.endpoint }).catch(() => {});
  if (d.app) { appWanted(false); return; }      // iOS keeps its own permission switch; the server simply stops sending
  try { await d.web!.unsubscribe(); } catch { /* ignore */ }
  try { await (await registration())?.unregister(); } catch { /* ignore */ }
}

export async function pushSetPrefs(cats: Record<string, boolean>) {
  const d = await current();
  if (!d) return null;
  return post<PushStatus & { ok: boolean }>("/api/push/prefs", { endpoint: d.endpoint, cats });
}

export async function pushTest() {
  const d = await current();
  if (!d) return { ok: false, error: "This device is not signed up." };
  return post<{ ok: boolean; error?: string }>("/api/push/test", { endpoint: d.endpoint });
}

// At start-up: a device that is signed up tells the server which profile is using it now (so a
// profile switch moves its notifications, and a changed device address is picked up), and a
// tapped notification can steer the open app.
export function pushBoot() {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.addEventListener("message", (e) => {
      const d = e.data as { type?: string; url?: string } | null;
      if (d?.type === "marquee-open" && d.url && d.url !== location.pathname + location.search) location.assign(d.url);
    });
  }
  const rebind = async () => {
    const d = await current();
    if (!d) return;
    // Only a device that is switched on: turning it off here must stay off. Apple now and then
    // gives the app a new address, which the server has never seen, so the app goes by its own
    // record that notifications were turned on; a browser goes by what the server has.
    if (d.app) { if (appWanted()) signUp(d).catch(() => {}); return; }
    const st = await post<PushStatus>("/api/push/status", { endpoint: d.endpoint }).catch(() => null);
    if (st?.subscribed) signUp(d).catch(() => {});
  };
  window.setTimeout(rebind, 4000);
  window.addEventListener("marquee-profile-changed", () => { window.setTimeout(rebind, 500); });
}
