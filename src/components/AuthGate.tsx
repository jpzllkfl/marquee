import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { LogoMark, Wordmark } from "./Logo";

const ACCENT = "#8b6cff";

const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "del", "0", "ok"];

function PinScreen({ onOk }: { onOk: () => void }) {
  const [pin, setPin] = useState("");
  const [err, setErr] = useState(false);
  const [busy, setBusy] = useState(false);
  const [focus, setFocus] = useState(4);   // which keypad button the TV D-pad is on ("5")
  const typed = useRef(false);             // the PIN is being typed on a keyboard, not picked with a remote

  async function submit(value: string) {
    if (busy || value.length < 3) return;
    setBusy(true);
    const res = await api.login(value).catch(() => ({ ok: false }));
    setBusy(false);
    if (res.ok) onOk();
    else { setErr(true); setPin(""); setTimeout(() => setErr(false), 600); }
  }

  function press(k: string) {
    if (busy) return;
    if (k === "del") return setPin((p) => p.slice(0, -1));
    if (k === "ok") return submit(pin);
    setPin((p) => (p.length >= 8 ? p : p + k));
  }

  useEffect(() => {
    // Works with a keyboard AND a Samsung TV remote. Tizen webviews don't always set e.key,
    // so we match BOTH e.key and e.keyCode: D-pad (37/38/39/40) moves a highlight around the
    // 3-col keypad, Enter/OK (13) presses the highlighted key, Back (10009)/Backspace deletes,
    // and number keys (if the remote has them) type directly.
    const move = (dir: "l" | "r" | "u" | "d") => { typed.current = false; setFocus((f) => {
      let col = f % 3, row = Math.floor(f / 3);
      if (dir === "r") col = Math.min(2, col + 1);
      else if (dir === "l") col = Math.max(0, col - 1);
      else if (dir === "d") row = Math.min(3, row + 1);
      else if (dir === "u") row = Math.max(0, row - 1);
      return row * 3 + col;
    }); };
    const onKey = (e: KeyboardEvent) => {
      const k = e.key || "";
      const c = e.keyCode || 0;
      if ((k >= "0" && k <= "9")) { typed.current = true; press(k); return; }
      if (c >= 48 && c <= 57) { typed.current = true; press(String(c - 48)); return; }   // keyboard 0–9
      if (c >= 96 && c <= 105) { typed.current = true; press(String(c - 96)); return; }  // numpad 0–9
      if (k === "Backspace" || c === 8 || c === 10009) { e.preventDefault(); press("del"); return; }
      // Enter after typing the digits means "done" (it used to press the highlighted key, a 5)
      if (k === "Enter" || c === 13) { e.preventDefault(); if (typed.current && pin.length >= 4) submit(pin); else press(keys[focus]); return; }
      if (k === "ArrowLeft" || c === 37) { e.preventDefault(); move("l"); return; }
      if (k === "ArrowUp" || c === 38) { e.preventDefault(); move("u"); return; }
      if (k === "ArrowRight" || c === 39) { e.preventDefault(); move("r"); return; }
      if (k === "ArrowDown" || c === 40) { e.preventDefault(); move("d"); return; }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="grid min-h-screen place-items-center px-6" style={{ background: "#07070c" }}>
      <div aria-hidden className="pointer-events-none fixed inset-x-0 top-0 h-[55vh]" style={{ background: `radial-gradient(120% 70% at 50% 0%, ${ACCENT}22, transparent 60%)` }} />
      <div className="relative w-full max-w-[320px] text-center">
        <div className="mb-8 flex flex-col items-center gap-3">
          <LogoMark size={62} />
          <Wordmark className="text-[22px] text-white" />
          <div className="text-[13px]" style={{ color: "#8a8aa0" }}>Enter your PIN to continue</div>
        </div>

        <div className={`mb-8 flex justify-center gap-3 ${err ? "shake" : ""}`}>
          {Array.from({ length: Math.max(4, pin.length) }).map((_, i) => (
            <span key={i} className="h-3.5 w-3.5 rounded-full transition" style={{ background: i < pin.length ? (err ? "#ff5d6c" : ACCENT) : "rgba(255,255,255,0.14)", boxShadow: i < pin.length && !err ? `0 0 12px ${ACCENT}` : "none" }} />
          ))}
        </div>

        <div className="mx-auto grid grid-cols-3 gap-3">
          {keys.map((k, i) => {
            const on = focus === i;
            return (
            <button key={k} onClick={() => { setFocus(i); press(k); }} onMouseEnter={() => setFocus(i)} disabled={busy}
              className="grid h-16 select-none place-items-center rounded-2xl text-[22px] font-semibold text-white transition disabled:opacity-50"
              style={{
                background: k === "ok" ? `linear-gradient(135deg, ${ACCENT}, #d16bff)` : on ? "rgba(255,255,255,0.16)" : "rgba(255,255,255,0.055)",
                boxShadow: on ? `0 0 0 3px ${ACCENT}, 0 10px 28px ${ACCENT}66` : k === "ok" ? `0 8px 24px ${ACCENT}55` : "none",
                transform: on ? "scale(1.06)" : "scale(1)",
                border: "1px solid rgba(255,255,255,0.06)",
              }}>
              {k === "del" ? <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9"><path d="M21 5H8L2 12l6 7h13a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1Z" strokeLinejoin="round" /><path d="m18 9-5 6M13 9l5 6" strokeLinecap="round" /></svg>
                : k === "ok" ? <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="m5 12 5 5 9-11" strokeLinecap="round" strokeLinejoin="round" /></svg>
                : k}
            </button>
            );
          })}
        </div>
        <div className="mt-5 h-4 text-[13px] font-semibold" style={{ color: "#ff5d6c" }}>{err ? "Wrong PIN — try again" : ""}</div>
      </div>
      <style>{`.shake{animation:sh .45s cubic-bezier(.36,.07,.19,.97)}@keyframes sh{10%,90%{transform:translateX(-1px)}20%,80%{transform:translateX(2px)}30%,50%,70%{transform:translateX(-5px)}40%,60%{transform:translateX(5px)}}`}</style>
    </div>
  );
}

export default function AuthGate({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ["session"], queryFn: api.session, retry: false, staleTime: Infinity });
  if (isLoading) return <div style={{ minHeight: "100vh", background: "#07070c" }} />;
  if (!data?.authed) return <PinScreen onOk={() => qc.setQueryData(["session"], { authed: true })} />;
  return <>{children}</>;
}
