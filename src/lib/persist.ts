import type { QueryClient, QueryKey } from "@tanstack/react-query";

/* The last answers, kept on the device.

   Opening the app used to mean: download the page shell, then ask the server who you are, then
   ask for Home, then paint. Over the tunnel or on a phone signal that is several round trips of
   black screen every single time, even though Home rarely changed since the last visit.

   Now each of those answers is also written to this device's storage. On the next open they are
   put straight back, so the app paints at once from what it knew, and every one of them is asked
   again in the background and swapped in when the fresh copy lands.

   Safety rules:
   - A copy belongs to ONE profile and ONE build of the app. A different profile, a sign-out or a
     new deploy throws all of it away before anything is shown.
   - Only read-only browse data is kept (the list below). Nothing from Studio, nothing with a
     secret in it, no playback state.
   - Storage can be full, blocked or wiped at any time: every access is guarded and the app works
     exactly as before without it. */

const IDX = "mgx_qc_idx";
const PRE = "mgx_qc:";
const BOOT = ["setup-status", "session", "me", "profiles"];
// Big pages: put back before first paint only when the URL being opened shows them.
const PAGES: [RegExp, string[]][] = [
  [/^\/$/, ["home"]],
  [/^\/tv\/?$/, ["tvhome"]],
  [/^\/(movies|comedy|documentaries|shows|anime|kids|kidstv|sports)\/?$/, ["libhome", "genres", "collections"]],
  [/^\/tv\/(lib\/|movies|shows)/, ["tvlibhome"]],
  [/^\/universes\/?$/, ["universes"]],
  [/^\/tv\/universes/, ["tvuniverses"]],
  [/^\/universe\//, ["universe"]],
  [/^\/tv\/universe\//, ["tvuniverse"]],
  [/^\/(tv\/)?title\//, ["item", "seasons"]],
  [/^\/mylist/, ["mylist"]],
  [/^\/audiobooks/, ["audiobooks"]],
  [/^\/ebooks/, ["ebooks"]],
];
const KEEP = new Set(["home", "tvhome", "libhome", "tvlibhome", "universes", "tvuniverses", "universe", "tvuniverse",
  "genres", "collections", "mylist", "audiobooks", "ebooks", "item", "seasons", ...BOOT]);
const MANY = new Set(["item", "seasons", "universe", "tvuniverse"]);   // one per title: keep the newest few
const MAX_MANY = 40;
const MAX_BYTES = 3_500_000;
const MAX_AGE = 14 * 86400_000;

type Entry = { k: QueryKey; at: number; n: number };
type Index = { build: string; profile: string; keys: Record<string, Entry> };

const build = (() => {
  try {
    const s = document.querySelector('script[type="module"][src*="/assets/"]') as HTMLScriptElement | null;
    return s?.src.split("/").pop() || "dev";
  } catch { return "dev"; }
})();

function readIndex(): Index | null {
  try {
    const raw = localStorage.getItem(IDX);
    if (!raw) return null;
    const i = JSON.parse(raw) as Index;
    return i && i.keys && typeof i.build === "string" ? i : null;
  } catch { return null; }
}

/** Throw every kept answer away (profile change, sign-out, new build). */
export function persistWipe() {
  try {
    const dead: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && (k === IDX || k.startsWith(PRE))) dead.push(k);
    }
    for (const k of dead) localStorage.removeItem(k);
  } catch { /* storage unavailable */ }
  idx = { build, profile: "", keys: {} };
}

let idx: Index = { build, profile: "", keys: {} };
let since = 0;                 // content fetched before this moment belongs to an earlier profile
let restoredProfile = "";

function put(qc: QueryClient, sk: string, e: Entry) {
  try {
    const st = qc.getQueryState(e.k);
    if (st && st.dataUpdatedAt >= e.at) return;          // already have something as new
    const raw = localStorage.getItem(PRE + sk);
    if (!raw) return;
    qc.setQueryData(e.k, JSON.parse(raw), { updatedAt: e.at });
  } catch { /* a bad entry is simply skipped */ }
}

/** Put the kept answers back. Returns true when the sign-in answers came back with them, which
 *  means the app can paint now and check them in the background. */
export function persistRestore(qc: QueryClient): boolean {
  const i = readIndex();
  // The server names whose session this is in a readable cookie, set on the page itself (see
  // serve_static in server/app.py). A kept copy is shown only if it was made for exactly that
  // person: a signed-out browser or a different profile never sees even a flash of it.
  let who = "";
  try { who = decodeURIComponent((document.cookie.match(/(?:^|;\s*)mgxu=([^;]*)/) || [])[1] || ""); } catch { /* no cookies */ }
  if (!i || i.build !== build || !who || who !== i.profile) { persistWipe(); return false; }
  idx = i;
  restoredProfile = i.profile;
  const path = window.location.pathname;
  const now = new Set<string>(BOOT);
  for (const [re, kinds] of PAGES) if (re.test(path)) for (const k of kinds) now.add(k);
  const later: [string, Entry][] = [];
  const cut = Date.now() - MAX_AGE;
  for (const [sk, e] of Object.entries(i.keys)) {
    if (!Array.isArray(e.k) || e.at < cut) continue;
    if (now.has(String(e.k[0]))) put(qc, sk, e);
    else later.push([sk, e]);
  }
  if (later.length) {
    const run = () => { for (const [sk, e] of later) put(qc, sk, e); };
    const w = window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void };
    if (w.requestIdleCallback) w.requestIdleCallback(run, { timeout: 1500 });
    else window.setTimeout(run, 400);
  }
  return BOOT.every((k) => qc.getQueryData([k]) !== undefined);
}

function profileOf(qc: QueryClient): string {
  const me = qc.getQueryData(["me"]) as { guest?: boolean; profile?: { id?: string } } | undefined;
  if (me?.guest) return "g:" + (me.profile?.id || "");
  const p = qc.getQueryData(["profiles"]) as { current?: string | null } | undefined;
  return p?.current ? "p:" + p.current : "";
}

/** Called once the server has answered the sign-in questions for real: if this device is no longer
 *  signed in, or is on a different profile than the kept copy, drop the copy and what it put on screen. */
export function persistVerify(qc: QueryClient) {
  const sess = qc.getQueryData(["session"]) as { authed?: boolean } | undefined;
  const p = profileOf(qc);
  const out = !!sess && sess.authed === false;
  if (out || (restoredProfile && p !== restoredProfile)) {
    restoredProfile = "";
    persistWipe();
    // Signed out: the kept "who am I" answers are someone's from before, so they go too and are
    // asked fresh after the PIN. Different profile: only the pages go.
    const keep = out ? ["session", "setup-status"] : BOOT;
    qc.removeQueries({ predicate: (q) => !keep.includes(String(q.queryKey[0])) });
  }
}

/** Keep writing fresh answers down as they arrive. */
export function persistWatch(qc: QueryClient) {
  const dirty = new Set<string>();
  let timer: number | undefined;

  const flush = () => {
    timer = undefined;
    try {
      const p = profileOf(qc);
      if (!p) { dirty.clear(); return; }                 // nobody chosen yet: keep nothing
      if (p !== idx.profile) { persistWipe(); idx.profile = p; }
      for (const hash of dirty) {
        const q = qc.getQueryCache().getAll().find((x) => x.queryHash === hash);
        if (!q || q.state.status !== "success" || q.state.data === undefined) continue;
        const kind = String(q.queryKey[0]);
        if (!BOOT.includes(kind) && q.state.dataUpdatedAt < since) continue;
        const raw = JSON.stringify(q.state.data);
        if (raw.length > 1_500_000) continue;
        try { localStorage.setItem(PRE + hash, raw); } catch { trim(true); continue; }
        idx.keys[hash] = { k: q.queryKey, at: q.state.dataUpdatedAt, n: raw.length };
      }
      dirty.clear();
      trim(false);
      localStorage.setItem(IDX, JSON.stringify(idx));
    } catch { /* storage full or blocked: carry on without */ }
  };

  const trim = (hard: boolean) => {
    const all = Object.entries(idx.keys).sort((a, b) => b[1].at - a[1].at);
    let many = 0, bytes = 0;
    const cap = hard ? MAX_BYTES / 2 : MAX_BYTES;
    for (const [sk, e] of all) {
      const isMany = MANY.has(String(e.k[0]));
      if (isMany) many++;
      bytes += e.n;
      if ((isMany && many > MAX_MANY) || (bytes > cap && !BOOT.includes(String(e.k[0])))) {
        bytes -= e.n;
        delete idx.keys[sk];
        try { localStorage.removeItem(PRE + sk); } catch { /* ignore */ }
      }
    }
  };

  let seen = restoredProfile;
  qc.getQueryCache().subscribe((ev) => {
    if (ev.type !== "updated" || ev.action.type !== "success") return;
    const kind = String(ev.query.queryKey[0]);
    if (!KEEP.has(kind)) return;
    if (kind === "profiles" || kind === "me") {
      // The profile just changed: whatever is in memory from before this moment is the other
      // person's, and must never be written down under the new name.
      const p = profileOf(qc);
      if (seen && p !== seen) since = Date.now();
      seen = p;
    }
    dirty.add(ev.query.queryHash);
    if (timer === undefined) timer = window.setTimeout(flush, 1200);
  });
  window.addEventListener("pagehide", () => { if (timer !== undefined) { window.clearTimeout(timer); flush(); } });
}
