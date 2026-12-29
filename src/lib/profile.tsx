import { createContext, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import type { Profile } from "./api";

const COLORS = ["#8b6cff", "#38d39f", "#f2c14e", "#ff5d6c", "#4db5ff", "#d16bff"];

type Ctx = { profile: Profile | null; switchProfile: () => void };
const ProfileCtx = createContext<Ctx>({ profile: null, switchProfile: () => {} });
export const useProfile = () => useContext(ProfileCtx);

function Avatar({ p, size = 96, onClick, onHover, focused }: { p: Profile; size?: number; onClick?: () => void; onHover?: () => void; focused?: boolean }) {
  return (
    <button onClick={onClick} onMouseEnter={onHover} className="group flex flex-col items-center gap-3" style={{ cursor: onClick ? "pointer" : "default" }}>
      <div className="relative grid place-items-center rounded-2xl font-display font-black text-white transition"
        style={{ width: size, height: size, fontSize: size * 0.4, background: `linear-gradient(135deg, ${p.color}, ${p.color}bb)`, boxShadow: focused ? `0 20px 55px ${p.color}77` : `0 14px 40px ${p.color}44`, outline: focused ? "3px solid #fff" : "none", outlineOffset: "3px", transform: focused ? "scale(1.08)" : "scale(1)" }}>
        {p.name.slice(0, 1).toUpperCase()}
        {p.kid ? <span className="absolute -bottom-2 rounded-full px-2 py-0.5 text-[10px] font-bold" style={{ background: "#0b0b12", color: p.color, border: `1px solid ${p.color}` }}>KIDS</span> : null}
        {p.locked ? <span className="absolute right-1.5 top-1.5 grid h-5 w-5 place-items-center rounded-full" style={{ background: "rgba(0,0,0,0.55)" }}><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.4"><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg></span> : null}
      </div>
      <span className="text-[15px] font-semibold" style={{ color: focused ? "#fff" : "#c9c9d6" }}>{p.name}</span>
    </button>
  );
}

function Picker({ profiles, onDone }: { profiles: Profile[]; onDone: () => void }) {
  const qc = useQueryClient();
  const [adding, setAdding] = useState(profiles.length === 0);
  const [name, setName] = useState("");
  const [color, setColor] = useState(COLORS[profiles.length % COLORS.length]);
  const [kid, setKid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lockFor, setLockFor] = useState<Profile | null>(null);
  const [pin, setPin] = useState("");
  const [pinErr, setPinErr] = useState(false);
  const [focus, setFocus] = useState(0);   // which tile the TV D-pad is on ("Who's watching?" grid)

  function openAdd() {
    setName(""); setColor(COLORS[profiles.length % COLORS.length]); setKid(false); setAdding(true);
  }

  // TV remote / keyboard nav for the "Who's watching?" grid. Items are the profiles followed by
  // the Add-profile tile; arrows move through them (wrapping), Enter activates the focused one.
  // Tizen webviews may omit e.key, so we also match e.keyCode (37/38/39/40 arrows, 13 Enter).
  useEffect(() => {
    if (adding || lockFor) return;   // the add form / lock modal handle their own keys
    const count = profiles.length + 1;
    const onKey = (e: KeyboardEvent) => {
      const k = e.key || "", c = e.keyCode || 0;
      if (k === "Enter" || c === 13) {
        e.preventDefault();
        if (focus < profiles.length) { if (!busy) pick(profiles[focus]); }
        else openAdd();
      } else if (k === "ArrowRight" || c === 39 || k === "ArrowDown" || c === 40) {
        e.preventDefault(); setFocus((f) => (f + 1) % count);
      } else if (k === "ArrowLeft" || c === 37 || k === "ArrowUp" || c === 38) {
        e.preventDefault(); setFocus((f) => (f - 1 + count) % count);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  async function pick(p: Profile, pinVal?: string) {
    if (p.locked && !pinVal) { setLockFor(p); setPin(""); setPinErr(false); return; }
    setBusy(true);
    const res = await api.selectProfile(p.id, pinVal).catch(() => ({ ok: false, locked: true }));
    if (!res.ok) { setBusy(false); if (res.locked) { setPinErr(true); setPin(""); } return; }   // a wrong PIN is wiped, so the next try starts clean
    await qc.invalidateQueries();
    onDone();
  }
  async function create() {
    if (busy) return;
    setBusy(true);
    const res = await api.createProfile(name.trim() || "Me", color, kid).catch(() => null);
    if (res?.ok) { await qc.invalidateQueries(); onDone(); }
    else setBusy(false);
  }

  return (
    <div className="grid min-h-screen place-items-center px-6" style={{ background: "#07070c" }}>
      <div aria-hidden className="pointer-events-none fixed inset-x-0 top-0 h-[55vh]" style={{ background: "radial-gradient(120% 70% at 50% 0%, #8b6cff22, transparent 60%)" }} />
      <div className="relative w-full max-w-[680px] text-center">
        <h1 className="font-display text-[30px] font-bold tracking-tight text-white sm:text-[38px]">{adding ? "Add a profile" : "Who's watching?"}</h1>

        {adding ? (
          <div className="mx-auto mt-10 max-w-[380px]">
            <div className="mx-auto mb-6 grid h-24 w-24 place-items-center rounded-2xl font-display text-[40px] font-black text-white" style={{ background: `linear-gradient(135deg, ${color}, ${color}bb)`, boxShadow: `0 14px 40px ${color}44` }}>{(name || "M").slice(0, 1).toUpperCase()}</div>
            <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && create()} placeholder="Name" maxLength={20}
              className="w-full rounded-xl px-4 py-3 text-center text-[16px] font-semibold text-white outline-none ring-1 ring-white/12" style={{ background: "rgba(255,255,255,0.05)" }} />
            <div className="mt-5 flex justify-center gap-2.5">
              {COLORS.map((c) => (
                <button key={c} onClick={() => setColor(c)} className="h-8 w-8 rounded-full transition" style={{ background: c, outline: color === c ? "2px solid #fff" : "none", outlineOffset: "2px" }} />
              ))}
            </div>
            <button onClick={() => setKid((v) => !v)} className="mt-5 flex w-full items-center justify-center gap-2 text-[14px] font-semibold" style={{ color: kid ? "#38d39f" : "#8a8aa0" }}>
              <span className="grid h-5 w-9 items-center rounded-full px-0.5" style={{ background: kid ? "#38d39f" : "rgba(255,255,255,0.15)" }}><span className="h-4 w-4 rounded-full bg-white transition-transform" style={{ transform: kid ? "translateX(16px)" : "none" }} /></span>
              Kids profile
            </button>
            <div className="mt-7 flex items-center justify-center gap-3">
              {profiles.length > 0 ? <button onClick={() => setAdding(false)} className="rounded-xl px-5 py-2.5 text-[14px] font-bold" style={{ background: "rgba(255,255,255,0.06)", color: "#c9c9d6" }}>Cancel</button> : null}
              <button onClick={create} disabled={busy} className="rounded-xl px-6 py-2.5 text-[14px] font-bold text-white disabled:opacity-60" style={{ background: `linear-gradient(135deg, ${color}, #d16bff)` }}>{busy ? "Creating…" : "Create profile"}</button>
            </div>
          </div>
        ) : (
          <div className="mt-12 flex flex-wrap items-start justify-center gap-8 sm:gap-10">
            {profiles.map((p, i) => <Avatar key={p.id} p={p} focused={focus === i} onHover={() => setFocus(i)} onClick={() => { setFocus(i); !busy && pick(p); }} />)}
            <button onClick={() => { setFocus(profiles.length); openAdd(); }} onMouseEnter={() => setFocus(profiles.length)} className="group flex flex-col items-center gap-3">
              <div className="grid h-24 w-24 place-items-center rounded-2xl transition" style={{ background: "rgba(255,255,255,0.03)", outline: focus === profiles.length ? "3px solid #fff" : "2px solid rgba(255,255,255,0.12)", outlineOffset: focus === profiles.length ? "3px" : "0px", transform: focus === profiles.length ? "scale(1.08)" : "scale(1)" }}>
                <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="#8a8aa0" strokeWidth="2"><path d="M12 5v14M5 12h14" strokeLinecap="round" /></svg>
              </div>
              <span className="text-[15px] font-semibold" style={{ color: focus === profiles.length ? "#fff" : "#8a8aa0" }}>Add profile</span>
            </button>
          </div>
        )}
      </div>

      {lockFor ? (
        <div className="fixed inset-0 z-50 grid place-items-center px-6" style={{ background: "var(--glass-scrim)", backdropFilter: "blur(10px)" }} onClick={() => setLockFor(null)}>
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-[340px] rounded-3xl p-6 text-center" style={{ background: "var(--glass-sheet)", backdropFilter: "var(--glass-blur)", WebkitBackdropFilter: "var(--glass-blur)", border: "1px solid rgba(255,255,255,0.1)" }}>
            <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl" style={{ background: `linear-gradient(135deg, ${lockFor.color}, ${lockFor.color}bb)` }}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2"><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>
            </div>
            <div className="text-[17px] font-bold text-white">Enter {lockFor.name}'s PIN</div>
            <input autoFocus inputMode="numeric" type="password" value={pin} maxLength={8}
              onChange={(e) => { setPin(e.target.value.replace(/\D/g, "").slice(0, 8)); setPinErr(false); }}
              onKeyDown={(e) => e.key === "Enter" && pick(lockFor, pin)}
              className="mt-4 w-full rounded-xl px-4 py-3 text-center text-[20px] font-bold tracking-[0.4em] text-white outline-none ring-1 ring-white/12" style={{ background: "rgba(255,255,255,0.05)" }} />
            {pinErr ? <div className="mt-2 text-[12.5px] font-semibold" style={{ color: "#ff7a7a" }}>Wrong PIN. Try again.</div> : null}
            <div className="mt-5 flex justify-center gap-3">
              <button onClick={() => setLockFor(null)} className="rounded-xl px-5 py-2.5 text-[14px] font-bold" style={{ background: "rgba(255,255,255,0.06)", color: "#c9c9d6" }}>Cancel</button>
              <button onClick={() => pick(lockFor, pin)} disabled={busy || pin.length < 4} className="rounded-xl px-6 py-2.5 text-[14px] font-bold text-white disabled:opacity-50" style={{ background: `linear-gradient(135deg, ${lockFor.color}, #d16bff)` }}>Unlock</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default function ProfileGate({ children }: { children: ReactNode }) {
  const meQ = useQuery({ queryKey: ["me"], queryFn: api.me, staleTime: Infinity, retry: false });
  const guest = !!meQ.data?.guest;
  const profQ = useQuery({ queryKey: ["profiles"], queryFn: api.profiles, staleTime: Infinity, retry: false, enabled: meQ.isSuccess && !guest });
  const [repick, setRepick] = useState(false);

  if (meQ.isLoading || (!guest && profQ.isLoading && meQ.isSuccess)) return <div style={{ minHeight: "100vh", background: "#07070c" }} />;
  // Guest (shared) session — pinned to their invite's scope; no profile picker.
  if (guest && meQ.data?.profile) {
    // A full-access member is still a member (no profile picker), but gets the whole app:
    // Studio and Settings are theirs to open, so they are not marked as a guest here.
    return <ProfileCtx.Provider value={{ profile: { ...meQ.data.profile, guest: !meQ.data.fullAccess }, switchProfile: () => {} }}>{children}</ProfileCtx.Provider>;
  }
  const data = profQ.data;
  const profiles = data?.profiles ?? [];
  const current = !repick && data?.current ? profiles.find((p) => p.id === data.current) ?? null : null;
  if (!current) return <Picker profiles={profiles} onDone={() => setRepick(false)} />;
  return <ProfileCtx.Provider value={{ profile: current, switchProfile: () => setRepick(true) }}>{children}</ProfileCtx.Provider>;
}
