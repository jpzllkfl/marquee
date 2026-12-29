import { useEffect, useState } from "react";
import { pushBlock, pushDisable, pushEnable, pushInApp, pushSetPrefs, pushStatus, pushTest } from "../lib/push";
import type { PushStatus } from "../lib/push";

const grad = "linear-gradient(135deg,#8b6cff,#d16bff)";

// Notifications on THIS device: on/off, what to be told about, and a test. Used in Settings and
// from the bell. Each phone, tablet or computer is switched on separately.
export default function PushSettings() {
  const [st, setSt] = useState<PushStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [block, setBlock] = useState(() => pushBlock());

  useEffect(() => { pushStatus().then(setSt).catch(() => setSt(null)); }, []);

  const say = (text: string, ok = true) => { setMsg({ text, ok }); window.setTimeout(() => setMsg(null), 5000); };

  async function turnOn() {
    setBusy(true);
    const r = await pushEnable().catch(() => ({ ok: false, error: "failed" } as { ok: boolean; error?: string; status?: PushStatus }));
    setBusy(false);
    setBlock(pushBlock());
    if (r.ok && r.status) { setSt(r.status); say("Notifications are on for this device."); return; }
    if (r.error === "dismissed") say("The permission question was closed. Tap again to answer it.", false);
    else if (r.error === "server" || r.error === "app-key" || r.error === "app-key-owner") say(why[r.error], false);
    else if (r.error !== "denied") say(r.error && r.error.length > 12 ? r.error : "Couldn't turn notifications on. Try again.", false);
  }
  async function turnOff() {
    setBusy(true);
    await pushDisable().catch(() => {});
    setBusy(false);
    pushStatus().then(setSt).catch(() => {});
    say("Notifications are off for this device.");
  }
  async function setCat(id: string, on: boolean) {
    if (!st) return;
    setSt({ ...st, cats: { ...st.cats, [id]: on } });
    const r = await pushSetPrefs({ [id]: on }).catch(() => null);
    if (!r?.ok) { setSt(st); say("Couldn't save that. Try again.", false); }
  }
  async function test() {
    setBusy(true);
    const r = await pushTest().catch(() => ({ ok: false, error: "" }));
    setBusy(false);
    say(r.ok ? "Sent. It should appear in a few seconds." : (r.error || "The test could not be sent."), r.ok);
  }

  const host = typeof location !== "undefined" ? location.host : "";
  const why: Record<string, string> = {
    "old-app": `This version of the Marquee app can't receive notifications. Update Marquee in TestFlight, then come back here. (Until then: open ${host} in Safari, tap Share, choose Add to Home Screen, and turn them on from that icon.)`,
    "ios-install": "On iPhone and iPad, notifications only work from the Home Screen. Tap Share, choose Add to Home Screen, then open Marquee from that icon and turn them on here.",
    "unsupported": "This browser can't receive notifications.",
    "denied": "Notifications are blocked for Marquee in this device's settings. Allow them there, then come back here.",
    "server": "This server isn't set up to send notifications to this device yet.",
    // The iPhone/iPad app is reached through Apple, and the server has no Apple push key yet.
    "app-key-owner": "One step is left before this app can be notified: the server has no Apple push key yet. On developer.apple.com open Certificates, IDs & Profiles, then Keys, add a key with Apple Push Notifications service ticked, download the AuthKey file and put it in the Marquee server folder. Then come back here and turn notifications on.",
    "app-key": "Notifications for this app aren't ready yet. The person who runs this Marquee server has one setup step left.",
  };
  const blocked = block || (st && pushInApp() && !st.apns ? (st.studio ? "app-key-owner" : "app-key") : st && !st.available ? "server" : null);

  if (blocked && !(st?.subscribed)) {
    return <p className="text-[13.5px] leading-relaxed" style={{ color: "var(--color-fog-300)" }}>{why[blocked]}</p>;
  }
  if (!st) return <div className="h-10 animate-pulse rounded-xl" style={{ background: "rgba(255,255,255,0.05)" }} />;

  return (
    <div className="flex flex-col gap-4">
      {!st.subscribed ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-[13.5px]" style={{ color: "var(--color-fog-300)" }}>Off on this device.</span>
          <button onClick={turnOn} disabled={busy} className="rounded-xl px-4 py-2.5 text-[14px] font-bold text-white transition active:scale-[0.98] disabled:opacity-60" style={{ background: grad }}>
            {busy ? "Turning on…" : "Turn on notifications"}
          </button>
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-3.5">
            {st.categories.map((c) => {
              const on = !!st.cats[c.id];
              return (
                <label key={c.id} className="flex cursor-pointer items-center justify-between gap-4">
                  <span>
                    <span className="text-[14px] font-semibold">{c.label}</span>
                    <span className="mt-0.5 block text-[12.5px]" style={{ color: "var(--color-fog-500)" }}>{c.sub}</span>
                  </span>
                  <button onClick={() => setCat(c.id, !on)} role="switch" aria-checked={on} aria-label={c.label} className="relative h-7 w-12 shrink-0 rounded-full transition"
                    style={{ background: on ? grad : "rgba(255,255,255,0.15)", boxShadow: on ? "0 0 0 1px rgba(255,255,255,0.1) inset" : "0 0 0 1px rgba(255,255,255,0.13) inset" }}>
                    <span className="absolute top-1 h-5 w-5 rounded-full transition-all" style={{ left: on ? 26 : 4, background: "#fff", boxShadow: "0 2px 5px rgba(0,0,0,0.55)" }} />
                  </button>
                </label>
              );
            })}
          </div>
          <div className="flex flex-wrap gap-2.5 pt-1">
            <button onClick={test} disabled={busy} className="rounded-xl px-4 py-2.5 text-[13.5px] font-bold text-white transition active:scale-[0.98] disabled:opacity-60" style={{ background: "rgba(255,255,255,0.1)" }}>Send a test</button>
            <button onClick={turnOff} disabled={busy} className="rounded-xl px-4 py-2.5 text-[13.5px] font-bold transition active:scale-[0.98] disabled:opacity-60" style={{ background: "rgba(255,255,255,0.05)", color: "var(--color-fog-300)" }}>Turn off on this device</button>
          </div>
        </>
      )}
      {msg ? <div className="text-[13px] font-semibold" style={{ color: msg.ok ? "#38d39f" : "#ff8a94" }}>{msg.text}</div> : null}
    </div>
  );
}
