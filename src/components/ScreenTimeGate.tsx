import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import Dropdown from "./Dropdown";
import { screenTimeApi, clockLabel, minutesLabel, grantLabel } from "../lib/screentime";
import type { ScreenTimeStatus } from "../lib/screentime";
import Img from "./Img";

// Screen time in the player. The server decides everything (server/screentime.py); this only
// keeps the child informed: a heads-up at five minutes and at one, then the video pauses and
// a calm goodnight screen takes over, with a way for a grown-up to give more time.
//
//   const screenTime = useScreenTime(id, videoRef);
//   <ScreenTimeGate st={screenTime} art={it?.art} />
//
// For a profile with no rules the hook makes one cached request and then does nothing.

type VideoRef = { current: HTMLVideoElement | null };
type Warn = { key: number; minutes: number; ends: "limit" | "bedtime" };

export type ScreenTime = {
  status: ScreenTimeStatus | null;
  blocked: boolean;
  warn: Warn | null;
  apply: (s: ScreenTimeStatus | null | undefined) => void;   // a newer status from the server
};

const BEAT_MS = 15_000;      // how often the player says "still playing"
const POLL_MS = 10_000;      // on the lock screen: has a grown-up given more time?

export function useScreenTime(id: string | undefined, videoRef: VideoRef): ScreenTime {
  const qc = useQueryClient();
  const first = useQuery({ queryKey: ["screentime"], queryFn: screenTimeApi.status, staleTime: 30_000, retry: false });
  const limited = !!first.data?.limited;
  const [status, setStatus] = useState<ScreenTimeStatus | null>(null);
  const [warn, setWarn] = useState<Warn | null>(null);
  const got = useRef<{ s: ScreenTimeStatus; at: number } | null>(null);   // the last status and when it came
  const warned = useRef({ five: false, one: false });
  const startedBlocked = useRef<boolean | null>(null);
  const blockedAt = useRef(0);
  const lastBeat = useRef(0);

  const apply = useCallback((s: ScreenTimeStatus | null | undefined) => {
    if (!s || !s.limited || got.current?.s === s) return;
    got.current = { s, at: Date.now() };
    if (startedBlocked.current === null) startedBlocked.current = !s.allowed;
    setStatus(s);
    qc.setQueryData(["screentime"], s);              // the next title opens knowing where things stand
  }, [qc]);

  useEffect(() => { if (first.data?.limited) apply(first.data); }, [first.data, apply]);

  const blocked = limited && !!status && !status.allowed;

  // Heartbeats: this is the clock the server counts.
  useEffect(() => {
    if (!limited || !id) return;
    const v = videoRef.current;
    let alive = true;
    const send = (state: "playing" | "paused" | "stopped", bye = false) => {
      lastBeat.current = Date.now();
      screenTimeApi.beat(id, state, bye).then((r) => { if (alive) apply(r.screentime); }).catch(() => {});
    };
    const playing = () => !!v && !v.paused && !v.ended;
    const onPlay = () => send("playing");
    const onPause = () => send("paused");
    const iv = window.setInterval(() => { if (playing()) send("playing"); }, BEAT_MS);
    v?.addEventListener("playing", onPlay);
    v?.addEventListener("pause", onPause);
    v?.addEventListener("ended", onPause);
    if (playing()) send("playing");
    return () => {
      alive = false;
      window.clearInterval(iv);
      v?.removeEventListener("playing", onPlay);
      v?.removeEventListener("pause", onPause);
      v?.removeEventListener("ended", onPause);
      screenTimeApi.beat(id, "stopped", true).catch(() => {});
    };
  }, [limited, id, videoRef, apply]);

  // Near the end, count down between heartbeats so the heads-ups land on time, and ask the
  // server the moment the count reaches zero.
  const near = limited && !!status?.allowed && status.remaining_sec != null && status.remaining_sec <= 420;
  useEffect(() => {
    if (!limited || !status?.allowed) return;
    if (status.remaining_sec == null || status.remaining_sec > 330) warned.current = { five: false, one: false };
    else if (status.remaining_sec > 90) warned.current.one = false;
  }, [limited, status]);
  useEffect(() => {
    if (!near || !id) return;
    const iv = window.setInterval(() => {
      const g = got.current;
      const v = videoRef.current;
      if (!g || g.s.remaining_sec == null) return;
      const running = g.s.ends === "bedtime" || (!!v && !v.paused && !v.ended);
      // paused: the daily allowance stands still (bedtime does not)
      const left = g.s.remaining_sec - (running ? (Date.now() - g.at) / 1000 : 0);
      const ends = g.s.ends === "bedtime" ? "bedtime" : "limit";
      if (left <= 60 && !warned.current.one) {
        warned.current = { five: true, one: true };
        setWarn({ key: Date.now(), minutes: 1, ends });
      } else if (left <= 300 && !warned.current.five) {
        warned.current.five = true;
        setWarn({ key: Date.now(), minutes: Math.max(2, Math.ceil(left / 60)), ends });
      }
      if (left <= 0 && Date.now() - lastBeat.current > 3000) {
        lastBeat.current = Date.now();
        screenTimeApi.beat(id, running && ends === "limit" ? "playing" : "paused").then((r) => apply(r.screentime)).catch(() => {});
      }
    }, 1000);
    return () => window.clearInterval(iv);
  }, [near, id, videoRef, apply]);
  useEffect(() => {
    if (!warn) return;
    const t = window.setTimeout(() => setWarn(null), 7000);
    return () => window.clearTimeout(t);
  }, [warn]);

  // Time is up: pause, keep it paused, and come out of any full-screen video so the goodnight
  // screen can be seen.
  useEffect(() => {
    if (!blocked) return;
    const v = videoRef.current;
    blockedAt.current = Date.now();
    setWarn(null);
    const stop = () => { if (v && !v.paused) v.pause(); };
    stop();
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (v as any)?.webkitExitFullscreen?.();
      if (document.pictureInPictureElement) void document.exitPictureInPicture();
    } catch { /* not in either */ }
    v?.addEventListener("play", stop);
    v?.addEventListener("playing", stop);
    const poll = window.setInterval(() => { screenTimeApi.status().then(apply).catch(() => {}); }, POLL_MS);
    return () => {
      v?.removeEventListener("play", stop);
      v?.removeEventListener("playing", stop);
      window.clearInterval(poll);
    };
  }, [blocked, videoRef, apply]);

  // Time came back (a grant here or from Studio, or morning): carry on. The server stopped
  // serving this stream a minute after time ran out, and never served it if the page opened
  // locked, so by then the player has nothing to carry on with: load the page afresh (the
  // player keeps its place, so it resumes where it stopped).
  const wasBlocked = useRef(false);
  useEffect(() => {
    if (wasBlocked.current && !blocked && limited) {
      const v = videoRef.current;
      const dead = !v || v.readyState === 0 || !!v.error;
      if (startedBlocked.current || dead || Date.now() - blockedAt.current > 45_000) window.location.reload();
      else v.play().catch(() => {});
    }
    wasBlocked.current = blocked;
  }, [blocked, limited, videoRef]);

  return { status: limited ? status : null, blocked, warn, apply };
}

function Moon() {
  return (
    <svg width="76" height="76" viewBox="0 0 64 64" fill="none" aria-hidden>
      <circle cx="32" cy="32" r="30" fill="rgba(255,236,179,0.08)" />
      <path d="M41 39.5A15.5 15.5 0 0 1 25.6 18a15.5 15.5 0 1 0 19.9 19.9 15.4 15.4 0 0 1-4.5 1.6Z" fill="#ffe7a3" />
      <circle cx="45" cy="19" r="1.6" fill="#fff5d6" /><circle cx="50.5" cy="28" r="1.1" fill="#fff5d6" /><circle cx="39" cy="13.5" r="1" fill="#fff5d6" />
    </svg>
  );
}
function Sun() {
  return (
    <svg width="76" height="76" viewBox="0 0 64 64" fill="none" aria-hidden>
      <circle cx="32" cy="32" r="30" fill="rgba(255,205,140,0.09)" />
      <path d="M14 40a18 18 0 0 1 36 0Z" fill="#ffc98a" />
      <path d="M10 44h44M18 50h28" stroke="#ffe2bd" strokeWidth="2.6" strokeLinecap="round" />
      <path d="M32 12v5M16.5 19.5l3.4 3.4M47.5 19.5l-3.4 3.4" stroke="#ffe2bd" strokeWidth="2.6" strokeLinecap="round" />
    </svg>
  );
}

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "del"];

export default function ScreenTimeGate({ st, art }: { st: ScreenTime; art?: string | null }) {
  const { status, blocked, warn } = st;
  const [step, setStep] = useState<"rest" | "pin" | "choose">("rest");
  const [pin, setPin] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [choice, setChoice] = useState("15");
  const pinNow = useRef(pin);
  pinNow.current = pin;

  useEffect(() => { if (!blocked) { setStep("rest"); setPin(""); setMsg(""); } }, [blocked]);

  const check = useCallback(async () => {
    const p = pinNow.current;
    if (p.length < 4 || busy) return;
    setBusy(true);
    const r = await screenTimeApi.grant({ pin: p }).catch(() => null);
    setBusy(false);
    if (r?.ok) { setMsg(""); setStep("choose"); return; }
    setPin("");
    setMsg(r?.error === "locked"
      ? `Too many tries. Try again in ${Math.max(1, Math.ceil((r.retry_in || 60) / 60))} minutes.`
      : r?.error === "wrong_pin" ? "That's not the right PIN." : "Couldn't check that. Try again.");
  }, [busy]);

  const give = async () => {
    if (busy) return;
    setBusy(true);
    const r = await screenTimeApi.grant(choice === "tonight" ? { pin, tonight: true } : { pin, minutes: Number(choice) }).catch(() => null);
    setBusy(false);
    if (r?.ok && r.screentime) { setPin(""); st.apply(r.screentime); return; }
    setStep("pin"); setPin("");
    setMsg(r?.error === "locked" ? "Too many tries. Try again in a few minutes." : "Please enter the PIN again.");
  };

  // While the screen is up the player's own keys (space = play, arrows = seek…) do nothing;
  // digits go to the PIN pad.
  useEffect(() => {
    if (!blocked) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Tab" || e.metaKey || e.ctrlKey || e.altKey) return;
      const inField = (e.target as HTMLElement | null)?.closest?.("[data-screentime]");
      e.stopImmediatePropagation();
      if (step === "pin") {
        if (/^\d$/.test(e.key)) { e.preventDefault(); setPin((p) => (p + e.key).slice(0, 8)); }
        else if (e.key === "Backspace") { e.preventDefault(); setPin((p) => p.slice(0, -1)); }
        else if (e.key === "Enter") { e.preventDefault(); void check(); }
        else if (e.key === "Escape") { e.preventDefault(); setStep("rest"); setPin(""); setMsg(""); }
        return;
      }
      if (!inField) e.preventDefault();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [blocked, step, check]);

  if (!status) return null;

  if (!blocked) {
    if (!warn) return null;
    const word = warn.minutes === 1 ? "1 minute" : `${warn.minutes} minutes`;
    return (
      <div key={warn.key} role="status" aria-live="polite"
        className="pointer-events-none absolute left-1/2 top-6 z-40 flex -translate-x-1/2 items-center gap-3 rounded-full py-2.5 pl-3 pr-5 text-white backdrop-blur-xl"
        style={{ background: "rgba(38,33,74,0.86)", border: "1px solid rgba(255,255,255,0.16)", boxShadow: "0 18px 44px -18px rgba(20,16,60,0.9)", marginTop: "env(safe-area-inset-top)" }}>
        <span className="grid h-8 w-8 place-items-center rounded-full" style={{ background: "rgba(255,231,163,0.16)" }}>
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#ffe7a3" strokeWidth="2.2" strokeLinecap="round"><circle cx="12" cy="13" r="8" /><path d="M12 9v4l2.5 2M9 2h6" /></svg>
        </span>
        <span className="text-[14.5px] font-bold">
          {warn.ends === "bedtime" ? `Bedtime in ${word}` : `${word} left for today`}
          {warn.minutes === 1 ? <span className="font-medium" style={{ color: "#d9d4ff" }}> · time to finish up</span> : null}
        </span>
      </div>
    );
  }

  const bedtime = status.reason === "bedtime";
  const wake = clockLabel(status.wake_at, false);
  const options = [
    ...(status.grants || [15, 30, 60]).map((m) => ({ id: String(m), label: grantLabel(m) })),
    ...(status.bedtime_at ? [{ id: "tonight", label: "No bedtime tonight" }] : []),
  ];
  const card = { background: "rgba(255,255,255,0.07)", border: "1px solid rgba(255,255,255,0.12)" } as const;

  return (
    <div data-screentime className="absolute inset-0 z-50 overflow-y-auto text-white" role="dialog" aria-modal="true"
      aria-label={bedtime ? "It's bedtime" : "That's all for today"}
      onClick={(e) => e.stopPropagation()} onMouseMove={(e) => e.stopPropagation()}
      style={{ background: bedtime ? "linear-gradient(180deg,#171a3a 0%,#231f4d 55%,#34275a 100%)" : "linear-gradient(180deg,#1d1b3f 0%,#352a55 55%,#59395a 100%)" }}>
      {art ? (
        <Img src={art} alt="" aria-hidden className="pointer-events-none absolute inset-0 h-full w-full object-cover"
          style={{ opacity: 0.2, filter: "blur(28px) saturate(1.15)", transform: "scale(1.12)" }} />
      ) : null}
      <div className="pointer-events-none absolute inset-0" style={{ background: "radial-gradient(60% 50% at 50% 38%, rgba(255,231,163,0.10), transparent 70%)" }} />

      <div className="relative mx-auto flex min-h-full max-w-md flex-col items-center justify-center px-7 py-10 text-center">
        {bedtime ? <Moon /> : <Sun />}
        <h2 className="mt-5 font-display text-[30px] font-extrabold leading-tight sm:text-[36px]">
          {bedtime ? "It's bedtime" : "That's all for today"}
        </h2>
        <p className="mt-2.5 text-[16px] leading-relaxed" style={{ color: "#d9d4ff" }}>
          {bedtime
            ? (wake ? `Sleep tight — see you at ${wake}.` : "Sleep tight — see you in the morning.")
            : `You watched ${minutesLabel(status.used_min || 0)} today. More tomorrow!`}
        </p>

        {step === "rest" ? (
          <div className="mt-9 flex flex-col items-center gap-3">
            <button onClick={() => { setStep("pin"); setPin(""); setMsg(""); }}
              className="rounded-2xl px-7 py-3.5 text-[15px] font-bold text-white transition active:scale-[0.97]" style={card}>
              Ask a grown-up
            </button>
            <button onClick={() => window.history.back()} className="rounded-xl px-5 py-2.5 text-[14px] font-semibold" style={{ color: "#bdb6ee" }}>
              Go back
            </button>
          </div>
        ) : null}

        {step === "pin" ? (
          <div className="mt-7 w-full max-w-[290px]">
            <div className="text-[14px] font-semibold" style={{ color: "#d9d4ff" }}>Grown-up PIN</div>
            <div className="mt-3 flex h-5 items-center justify-center gap-2.5" aria-label={`${pin.length} digits entered`}>
              {Array.from({ length: Math.max(4, pin.length) }).map((_, i) => (
                <span key={i} className="h-3 w-3 rounded-full transition" style={{ background: i < pin.length ? "#ffe7a3" : "rgba(255,255,255,0.2)" }} />
              ))}
            </div>
            <div className="mt-2 min-h-[20px] text-[13px] font-semibold" style={{ color: "#ffc0c7" }} role="alert">{msg}</div>
            <div className="mt-2 grid grid-cols-3 gap-2.5">
              {KEYS.map((k, i) => k === "" ? <span key={i} /> : (
                <button key={i} aria-label={k === "del" ? "Delete" : k}
                  onClick={() => setPin((p) => (k === "del" ? p.slice(0, -1) : (p + k).slice(0, 8)))}
                  className="grid h-14 place-items-center rounded-2xl text-[21px] font-bold transition active:scale-[0.95]" style={card}>
                  {k === "del" ? <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 5H9l-6 7 6 7h12zM16 10l-4 4M12 10l4 4" /></svg> : k}
                </button>
              ))}
            </div>
            <div className="mt-4 flex gap-2.5">
              <button onClick={() => { setStep("rest"); setPin(""); setMsg(""); }} className="flex-1 rounded-2xl py-3 text-[14.5px] font-bold" style={card}>Cancel</button>
              <button onClick={() => void check()} disabled={pin.length < 4 || busy}
                className="flex-1 rounded-2xl py-3 text-[14.5px] font-bold transition disabled:opacity-40" style={{ background: "#ffe7a3", color: "#2a2350" }}>
                {busy ? "Checking…" : "OK"}
              </button>
            </div>
          </div>
        ) : null}

        {step === "choose" ? (
          <div className="mt-8 flex w-full max-w-[330px] flex-col items-center gap-4 rounded-3xl p-5" style={card}>
            <div className="text-[14px] font-semibold" style={{ color: "#d9d4ff" }}>How much more?</div>
            <Dropdown label="Give" value={choice} options={options} onSelect={setChoice} />
            <div className="flex w-full gap-2.5">
              <button onClick={() => { setStep("rest"); setPin(""); }} className="flex-1 rounded-2xl py-3 text-[14.5px] font-bold" style={card}>Cancel</button>
              <button onClick={() => void give()} disabled={busy}
                className="flex-1 rounded-2xl py-3 text-[14.5px] font-bold transition disabled:opacity-40" style={{ background: "#ffe7a3", color: "#2a2350" }}>
                {busy ? "One moment…" : "Give time"}
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
