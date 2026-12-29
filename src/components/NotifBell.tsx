import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import { sized } from "../lib/img";
import { createPortal } from "react-dom";
import PushSettings from "./PushSettings";
import Img from "./Img";

// Notification bell. Notes are persisted and STAY until you dismiss them (X / swipe)
// or Clear all. Opening the panel clears the unread badge but keeps the list.
export default function NotifBell() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [pushOpen, setPushOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const { data } = useQuery({ queryKey: ["notifications"], queryFn: api.notifications, refetchInterval: 120_000, staleTime: 30_000, retry: false });
  const items = data?.items ?? [];
  const count = data?.count ?? 0;
  const refresh = () => qc.invalidateQueries({ queryKey: ["notifications"] });

  useEffect(() => {
    const onDoc = (e: MouseEvent) => { if (open && ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const toggle = () => {
    const nx = !open; setOpen(nx);
    if (nx && count > 0) api.notificationsSeen().then(refresh).catch(() => {});
  };
  const dismiss = (id: string) => api.notificationsDismiss(id).then(refresh).catch(() => {});
  const clearAll = () => api.notificationsClear().then(refresh).catch(() => {});

  return (
    <div ref={ref} className="relative">
      <button onClick={toggle} aria-label="Notifications" className="relative grid h-9 w-9 place-items-center rounded-full transition hover:bg-white/10" style={{ color: "var(--color-fog-300)" }}>
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0" strokeLinecap="round" strokeLinejoin="round" /></svg>
        {count > 0 ? <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-[16px] place-items-center rounded-full px-1 text-[10px] font-bold text-white" style={{ background: "#ff5d6c" }}>{count > 9 ? "9+" : count}</span> : null}
      </button>
      {open ? (
        <div className="fixed z-[60] overflow-hidden rounded-2xl" style={{ top: "calc(env(safe-area-inset-top, 0px) + 54px)", right: "12px", width: "min(344px, calc(100vw - 24px))", background: "var(--glass-sheet)", backdropFilter: "var(--glass-blur)", WebkitBackdropFilter: "var(--glass-blur)", border: "1px solid rgba(255,255,255,0.1)", boxShadow: "0 20px 60px rgba(0,0,0,0.6)" }}>
          <div className="flex items-center justify-between px-4 py-3" style={{ borderBottom: "1px solid rgba(255,255,255,0.07)" }}>
            <span className="text-[14px] font-bold">Notifications</span>
            {items.length ? <button onClick={clearAll} className="text-[12px] font-bold" style={{ color: "var(--color-fog-500)" }}>Clear all</button> : null}
          </div>
          <div className="max-h-[440px] overflow-y-auto">
            {items.length ? items.map((n) => {
              const meta = n.type === "ready" ? { label: n.sub || "Ready to watch", color: "#38d39f" }
                : n.type === "episode" ? { label: n.sub || "New episode", color: "var(--color-brand-soft)" }
                : n.type === "requested" ? { label: n.sub || "New request", color: "#f2c14e" }
                : { label: n.sub || `Just added${n.year ? ` · ${n.year}` : ""}`, color: "var(--color-fog-500)" };
              return (
                <div key={n.id} className="group relative flex items-center gap-3 px-3 py-2.5 transition hover:bg-white/5" style={{ background: n.read === false ? "rgba(139,108,255,0.06)" : undefined }}>
                  <button onClick={() => { setOpen(false); nav(`/title/${n.rk || n.id}`); }} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                    <div className="relative h-14 w-10 shrink-0 overflow-hidden rounded-md" style={{ background: "#1a1a22" }}>
                      {n.poster ? <Img src={sized(n.poster, 120)} alt="" className="h-full w-full object-cover" /> : null}
                      {n.type === "ready" ? <span className="absolute inset-0 grid place-items-center" style={{ background: "rgba(0,0,0,0.3)" }}><svg width="16" height="16" viewBox="0 0 24 24" fill="#38d39f"><path d="M8 5v14l11-7z" /></svg></span> : null}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13.5px] font-bold">{n.title}</div>
                      <div className="truncate text-[11.5px] font-semibold" style={{ color: meta.color }}>{meta.label}</div>
                    </div>
                  </button>
                  <button onClick={(e) => { e.stopPropagation(); dismiss(n.id); }} aria-label="Dismiss" className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-fog-500 transition hover:bg-white/10 hover:text-white">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M6 6l12 12M18 6 6 18" strokeLinecap="round" /></svg>
                  </button>
                </div>
              );
            }) : <div className="px-4 py-10 text-center text-[13px]" style={{ color: "var(--color-fog-500)" }}>You're all caught up.</div>}
          </div>
          <button onClick={() => { setOpen(false); setPushOpen(true); }} className="flex w-full items-center justify-between px-4 py-3 text-left text-[13px] font-semibold transition hover:bg-white/[0.04]" style={{ borderTop: "1px solid rgba(255,255,255,0.07)", color: "var(--color-fog-300)" }}>
            Notifications on this device
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="m9 6 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
        </div>
      ) : null}
      {pushOpen ? createPortal(
        <div className="fixed inset-0 z-[170] grid place-items-center p-4" style={{ background: "rgba(0,0,0,0.7)" }} onClick={() => setPushOpen(false)}>
          <div className="w-full max-w-[440px] rounded-2xl p-5" style={{ background: "var(--glass-sheet)", backdropFilter: "var(--glass-blur)", WebkitBackdropFilter: "var(--glass-blur)", border: "1px solid rgba(255,255,255,0.09)", boxShadow: "0 30px 80px rgba(0,0,0,0.8)" }} onClick={(e) => e.stopPropagation()}>
            <div className="mb-1 flex items-center justify-between gap-3">
              <h2 className="font-display text-[17px] font-bold tracking-tight">Notifications on this device</h2>
              <button onClick={() => setPushOpen(false)} aria-label="Close" className="grid h-8 w-8 shrink-0 place-items-center rounded-full transition hover:bg-white/10">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M6 6l12 12M18 6 6 18" strokeLinecap="round" /></svg>
              </button>
            </div>
            <p className="mb-4 text-[12.5px] leading-relaxed" style={{ color: "var(--color-fog-500)" }}>Each phone, tablet or computer is switched on separately.</p>
            <PushSettings />
          </div>
        </div>,
        document.body,
      ) : null}
    </div>
  );
}
