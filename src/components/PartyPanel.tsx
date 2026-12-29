// Watch together: the panel in the player (start or join a room, who is here, chat), plus the
// things that sit over the video while in a room: "Waiting for …", floating reactions, a line
// saying who pressed what, and the tap a browser needs before it will play sound.
import { useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { fmtTime } from "../lib/api";
import { partyLink } from "../lib/party";
import { roomReachNote } from "../lib/invite";
import type { Party, PartyState } from "../lib/party";

const QUICK = ["😂", "❤️", "😮", "😢", "👏", "🔥"];
const GLASS = { background: "rgba(22,22,31,0.84)", border: "1px solid rgba(255,255,255,0.12)" } as const;
const SOFT = { background: "rgba(255,255,255,0.07)" } as const;
const MUTED = "var(--color-fog-500,#9a9ab0)";

export function PartyIcon({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="9" cy="8" r="3.2" /><path d="M2.8 19.5a6.2 6.2 0 0 1 12.4 0" />
      <path d="M15.8 5.1a3.2 3.2 0 0 1 0 5.8M17.6 14.2a6.2 6.2 0 0 1 3.6 5.3" />
    </svg>
  );
}

function listNames(names: string[]) {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* older browsers, or no permission */ }
  try {
    const ta = document.createElement("textarea");
    ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch { return false; }
}

export default function PartyPanel({ party, open, onClose, title }: { party: Party; open: boolean; onClose: () => void; title: string }) {
  const { room } = party;
  const me = room?.members.find((m) => m.n === room.you);
  const [code, setCode] = useState("");
  const [text, setText] = useState("");
  const [copied, setCopied] = useState(false);
  const [floats, setFloats] = useState<{ id: number; emoji: string; name: string; x: number }[]>([]);
  const [toast, setToast] = useState<{ key: number; text: string } | null>(null);
  const [unread, setUnread] = useState(0);
  const seenLine = useRef(-1);
  const prevState = useRef<PartyState | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const link = room ? partyLink(room, party.address) : "";
  const reach = room ? roomReachNote(party.address) : null;
  const canShare = !!link && typeof navigator !== "undefined" && typeof navigator.share === "function";

  // new chat lines and reactions (nothing from before we arrived is replayed)
  useEffect(() => {
    if (!room) { seenLine.current = -1; setFloats([]); setUnread(0); return; }
    const top = room.log.length ? room.log[room.log.length - 1].id : 0;
    if (seenLine.current < 0) { seenLine.current = top; return; }
    const fresh = room.log.filter((l) => l.id > seenLine.current);
    seenLine.current = Math.max(seenLine.current, top);
    const reacts = fresh.filter((l) => l.kind === "react");
    if (reacts.length) {
      const add = reacts.map((l) => ({ id: l.id, emoji: l.text, name: l.name, x: 8 + Math.random() * 70 }));
      setFloats((f) => [...f, ...add].slice(-12));
      window.setTimeout(() => setFloats((f) => f.filter((x) => !add.some((a) => a.id === x.id))), 2800);
    }
    const chats = fresh.filter((l) => l.kind === "chat" && l.name !== me?.name).length;
    if (chats && !open) setUnread((u) => u + chats);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room?.log]);
  useEffect(() => { if (open) setUnread(0); }, [open]);
  useEffect(() => { const el = listRef.current; if (el) el.scrollTop = el.scrollHeight; }, [room?.log, open]);

  // "Leighken paused" — a line saying who used the shared remote
  useEffect(() => {
    const st = room?.state ?? null, was = prevState.current;
    prevState.current = st;
    if (!st || !was || st.at === was.at || st.hold !== was.hold || !st.by || st.by === me?.name) return;
    const what = st.playing !== was.playing ? (st.playing ? "pressed play" : "paused") : `jumped to ${fmtTime(st.position)}`;
    const key = Date.now();
    setToast({ key, text: `${st.by} ${what}` });
    window.setTimeout(() => setToast((t) => (t && t.key === key ? null : t)), 2600);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room?.state]);

  // a note from the hook ("The room has ended.") when the panel is shut
  useEffect(() => {
    if (!party.notice || open) return;
    const t = window.setTimeout(party.clearNotice, 5000);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [party.notice, open]);

  const lines = useMemo(() => room?.log ?? [], [room?.log]);
  const waiting = room?.state.hold ? room.waiting.filter((n) => n !== me?.name) : [];
  const selfWaiting = !!room?.state.hold && room.waiting.includes(me?.name ?? "\0");

  const send = () => {
    const t = text.trim();
    if (!t) return;
    party.say(t.slice(0, 200));
    setText("");
  };
  const share = async () => {
    try { await navigator.share({ title: `Watch ${title} together`, text: `Watch ${title} with me on Marquee. Room code ${room?.code}.`, url: link }); }
    catch { /* closed without sharing */ }
  };
  const copy = async () => {
    if (await copyText(link)) { setCopied(true); window.setTimeout(() => setCopied(false), 1800); }
  };
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  return (
    <>
      {/* ---- over the video ---- */}
      {room && room.state.hold && (waiting.length || selfWaiting) ? (
        <div className="pointer-events-none absolute inset-x-0 top-0 z-30 flex justify-center px-4" style={{ paddingTop: "max(4.5rem, calc(env(safe-area-inset-top) + 3.5rem))" }}>
          <div className="flex max-w-full items-center gap-2.5 rounded-full px-4 py-2 text-[13.5px] font-bold text-white backdrop-blur-xl" style={GLASS}>
            <span className="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-white/25 border-t-white" />
            <span className="break-words">{waiting.length ? `Waiting for ${listNames(waiting)}…` : "Everyone is waiting while this loads…"}</span>
          </div>
        </div>
      ) : null}

      {party.needsTap ? (
        <div className="absolute inset-0 z-40 grid place-items-center px-6" style={{ background: "rgba(11,11,16,0.55)" }} onClick={(e) => { e.stopPropagation(); party.tap(); }}>
          <button className="rounded-2xl px-7 py-4 text-[15px] font-bold text-white backdrop-blur-xl transition active:scale-[0.97]" style={GLASS}>
            Tap to join in
            <span className="mt-1 block text-[12.5px] font-semibold" style={{ color: MUTED }}>Your browser needs a tap before it plays sound.</span>
          </button>
        </div>
      ) : null}

      <div className="pointer-events-none absolute bottom-28 right-3 z-30 h-[55vh] w-[min(46vw,240px)] overflow-hidden">
        <AnimatePresence>
          {floats.map((f) => (
            <motion.div key={f.id} className="absolute bottom-0 flex flex-col items-center" style={{ left: `${f.x}%` }}
              initial={{ opacity: 0, y: 0, scale: 0.5 }} animate={{ opacity: [0, 1, 1, 0], y: -260, scale: 1 }} exit={{ opacity: 0 }}
              transition={{ duration: 2.6, ease: "easeOut" }}>
              <span className="text-[38px] leading-none drop-shadow-lg">{f.emoji}</span>
              <span className="mt-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-bold text-white backdrop-blur" style={GLASS}>{f.name}</span>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>

      {toast || (party.notice && !open) ? (
        <div className="pointer-events-none absolute inset-x-0 top-0 z-30 flex justify-center px-4" style={{ paddingTop: "max(7.5rem, calc(env(safe-area-inset-top) + 6.5rem))" }}>
          <div className="max-w-full break-words rounded-full px-4 py-2 text-[13px] font-bold text-white backdrop-blur-xl" style={GLASS}>{toast ? toast.text : party.notice}</div>
        </div>
      ) : null}

      {room && !open && unread > 0 ? (
        <div className="pointer-events-none absolute right-4 top-0 z-30" style={{ paddingTop: "max(4.5rem, calc(env(safe-area-inset-top) + 3.5rem))" }}>
          <div className="rounded-full px-3 py-1.5 text-[12px] font-bold text-white backdrop-blur-xl" style={{ ...GLASS, borderColor: "rgba(182,164,255,0.55)" }}>
            {unread} new message{unread === 1 ? "" : "s"}
          </div>
        </div>
      ) : null}

      {/* ---- the panel: a sheet on a phone, a side card on anything wider ---- */}
      {open ? (
        <div onClick={stop} onDoubleClick={stop} onTouchEnd={stop} onMouseMove={stop}
          className="absolute inset-x-2 bottom-2 z-40 flex max-h-[78vh] select-text flex-col overflow-hidden rounded-2xl text-white backdrop-blur-xl sm:inset-x-auto sm:bottom-[92px] sm:right-4 sm:top-20 sm:max-h-none sm:w-[360px]"
          style={{ ...GLASS, marginBottom: "env(safe-area-inset-bottom)", boxShadow: "0 24px 60px rgba(0,0,0,0.45)" }}>
          <div className="flex items-start gap-3 px-4 pb-3 pt-4">
            <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-full" style={{ background: "rgba(139,108,255,0.22)", color: "var(--color-brand-soft,#b6a4ff)" }}><PartyIcon size={19} /></span>
            <div className="min-w-0 flex-1">
              <div className="text-[15px] font-bold leading-tight">Watch together</div>
              <div className="mt-0.5 break-words text-[12.5px] font-semibold leading-snug" style={{ color: MUTED }}>{title}</div>
            </div>
            <button onClick={onClose} aria-label="Close" className="grid h-9 w-9 shrink-0 place-items-center rounded-full transition hover:bg-white/10">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="M6 6l12 12M18 6 6 18" strokeLinecap="round" /></svg>
            </button>
          </div>

          {!room ? (
            <div className="flex flex-col gap-3 overflow-y-auto px-4 pb-4">
              <p className="text-[13px] leading-relaxed" style={{ color: "var(--color-fog-300,#c7c7d6)" }}>
                Watch this with people in other houses. Everyone stays on the same moment, and anyone can play, pause or skip for the whole room.
              </p>
              <button onClick={party.start} disabled={party.busy} className="rounded-xl py-3 text-[14px] font-bold text-white transition active:scale-[0.98] disabled:opacity-60" style={{ background: "var(--color-brand,#8b6cff)" }}>
                {party.busy ? "One moment…" : "Start a room"}
              </button>
              <div className="flex items-center gap-3 text-[11.5px] font-bold uppercase tracking-wide" style={{ color: MUTED }}>
                <span className="h-px flex-1 bg-white/10" />or join with a code<span className="h-px flex-1 bg-white/10" />
              </div>
              <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); party.join(code); }}>
                <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6))}
                  placeholder="ABC234" aria-label="Room code" autoCapitalize="characters" autoCorrect="off" spellCheck={false} inputMode="text"
                  className="min-w-0 flex-1 rounded-xl px-3.5 py-3 text-center font-mono text-[17px] font-bold tracking-[0.28em] text-white outline-none placeholder:text-white/25 focus:ring-2 focus:ring-[var(--color-brand-soft,#b6a4ff)]" style={SOFT} />
                <button type="submit" disabled={party.busy || code.length < 6} className="rounded-xl px-5 py-3 text-[14px] font-bold text-white transition disabled:opacity-45" style={{ background: "rgba(255,255,255,0.14)" }}>Join</button>
              </form>
              {party.error || party.notice ? <div className="rounded-xl px-3.5 py-2.5 text-[12.5px] font-semibold leading-snug" style={{ background: "rgba(255,93,108,0.14)", color: "#ffb3ba" }}>{party.error || party.notice}</div> : null}
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="mx-4 rounded-xl p-3" style={SOFT}>
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-[11px] font-bold uppercase tracking-wide" style={{ color: MUTED }}>Room code</div>
                    <div className="font-mono text-[24px] font-bold leading-tight tracking-[0.22em]">{room.code}</div>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    {canShare ? <button onClick={share} className="rounded-xl px-3.5 py-2.5 text-[13px] font-bold text-white" style={{ background: "var(--color-brand,#8b6cff)" }}>Share</button> : null}
                    {link ? <button onClick={copy} className="rounded-xl px-3.5 py-2.5 text-[13px] font-bold text-white" style={{ background: "rgba(255,255,255,0.14)" }}>{copied ? "Copied" : "Copy link"}</button> : null}
                  </div>
                </div>
                {link ? <div className="mt-2 break-all text-[11.5px] leading-snug" style={{ color: MUTED }}>{link}</div> : null}
                {reach ? <div className="mt-2 text-[11.5px] font-semibold leading-snug" style={{ color: reach.tone === "bad" ? "#ffb3ba" : "#ffcf7a" }}>{reach.text}</div> : null}
              </div>

              <div className="mt-3 max-h-[26vh] shrink-0 overflow-y-auto px-4 sm:max-h-[30%]">
                <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wide" style={{ color: MUTED }}>Here now · {room.members.length}</div>
                <div className="flex flex-col gap-1.5">
                  {room.members.map((m) => {
                    const status = m.buffering ? { t: "Loading", c: "#ffcf7a", b: "rgba(255,190,90,0.16)" }
                      : m.insync ? { t: "In sync", c: "#8fe3b0", b: "rgba(90,220,150,0.14)" }
                      : { t: "Catching up", c: "var(--color-fog-300,#c7c7d6)", b: "rgba(255,255,255,0.09)" };
                    return (
                      <div key={m.n} className="flex items-start gap-2.5">
                        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-[12px] font-bold" style={{ background: m.n === room.you ? "var(--color-brand,#8b6cff)" : "rgba(255,255,255,0.14)" }}>{(m.name[0] || "?").toUpperCase()}</span>
                        <span className="min-w-0 flex-1 break-words pt-1 text-[13.5px] font-semibold leading-snug">
                          {m.name}{m.n === room.you ? <span style={{ color: MUTED }}> (you)</span> : null}{m.host ? <span style={{ color: MUTED }}> · started it</span> : null}
                        </span>
                        <span className="mt-0.5 shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold" style={{ color: status.c, background: status.b }}>{status.t}</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div ref={listRef} className="mt-3 min-h-[72px] flex-1 overflow-y-auto border-t border-white/[0.08] px-4 py-2.5">
                {lines.length === 0 ? <div className="py-3 text-center text-[12.5px]" style={{ color: MUTED }}>Say something, or send a reaction.</div> : null}
                {lines.map((l) => l.kind === "sys" ? (
                  <div key={l.id} className="break-words py-0.5 text-center text-[11.5px] font-semibold" style={{ color: MUTED }}>{l.name} {l.text}</div>
                ) : (
                  <div key={l.id} className="break-words py-1 text-[13.5px] leading-snug">
                    <span className="font-bold" style={{ color: l.name === me?.name ? "var(--color-brand-soft,#b6a4ff)" : "#fff" }}>{l.name}</span>{" "}
                    <span className={l.kind === "react" ? "text-[19px] leading-none" : ""} style={{ color: "var(--color-fog-100,#f6f6fb)" }}>{l.text}</span>
                  </div>
                ))}
              </div>

              <div className="border-t border-white/[0.08] px-4 pb-4 pt-2.5">
                <div className="mb-2 flex justify-between gap-1">
                  {QUICK.map((e) => (
                    <button key={e} onClick={() => party.say("", e)} aria-label={`React ${e}`} className="grid h-10 flex-1 place-items-center rounded-xl text-[20px] transition hover:bg-white/10 active:scale-90" style={SOFT}>{e}</button>
                  ))}
                </div>
                <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); send(); }}>
                  <input value={text} onChange={(e) => setText(e.target.value)} maxLength={200} placeholder="Message the room" aria-label="Message the room" enterKeyHint="send"
                    className="min-w-0 flex-1 rounded-xl px-3.5 py-2.5 text-[14px] text-white outline-none placeholder:text-white/35 focus:ring-2 focus:ring-[var(--color-brand-soft,#b6a4ff)]" style={SOFT} />
                  <button type="submit" disabled={!text.trim()} className="rounded-xl px-4 py-2.5 text-[13.5px] font-bold text-white transition disabled:opacity-45" style={{ background: "var(--color-brand,#8b6cff)" }}>Send</button>
                </form>
                <div className="mt-2.5 flex items-center justify-between gap-3">
                  <span className="text-[11.5px] leading-snug" style={{ color: MUTED }}>Rooms play at normal speed.</span>
                  <button onClick={party.leave} className="shrink-0 rounded-xl px-4 py-2 text-[13px] font-bold" style={{ background: "rgba(255,93,108,0.16)", color: "#ffb3ba" }}>Leave room</button>
                </div>
              </div>
            </div>
          )}
        </div>
      ) : null}
    </>
  );
}
