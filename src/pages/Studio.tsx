import { useState, useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import ArtEditor from "../components/ArtEditor";
import { api } from "../lib/api";
import { inviteLink, reachNote, useShareableLibraries } from "../lib/invite";
import StudioDeck from "./StudioDeck";
import StudioWanted from "./StudioWanted";
import StudioArr from "./StudioArr";
import MarkersPanel from "../components/MarkersPanel";
import StudioStorage from "./StudioStorage";
import SentinelCard from "../components/SentinelCard";
import ScreenTimeToday from "../components/ScreenTimeToday";
import type { StudioSession, StudioHistory, WatchTrends, TmdbCard, TmdbDetail, StudioDownloads, RequestItem, RequestRow, ServiceItem, ActivityItem, StudioSettings, StudioHealth, StudioDrive, ArtTarget, ResolvedMember, Share, ContentFilter } from "../lib/api";
import Img from "../components/Img";
import DownloadsBoard from "./studio/DownloadsBoard";
import { useWant, useWantRefresh, WANT_LABEL } from "../lib/want";
import { usePlex } from "../lib/usePlex";

const MEMBER_MATURITY = [{ id: "", label: "No limit" }, { id: "G", label: "G / TV-Y" }, { id: "PG", label: "PG / TV-PG" }, { id: "PG-13", label: "PG-13 / TV-14" }, { id: "R", label: "R / TV-MA" }];
const MEMBER_FILTERS: { id: string; label: string; make: () => ContentFilter }[] = [
  { id: "off", label: "Off", make: () => ({ on: false, profanity: "off", skip: {} }) },
  { id: "language", label: "Language", make: () => ({ on: true, profanity: "standard", skip: {} }) },
  { id: "family", label: "Family", make: () => ({ on: true, profanity: "strict", skip: { violence: true, sexual: true, gore: true, drugs: true, scary: true }, sexualLevel: "strict" }) },
];
function filterIdOf(f?: ContentFilter | null): string {
  if (!f?.on) return "off";
  if (f.profanity === "strict" && f.skip?.sexual) return "family";
  return "language";
}

/* ─────────────────────────────────────────────────────────────────────────
   STUDIO — Backlot's management, in the Megaplex design language.
   Cinematic, artwork-forward. Real library art via the home feed; the ops
   numbers are representative until the arr/SAB/qBit/Jellyseerr APIs are wired.
   ───────────────────────────────────────────────────────────────────────── */

const ACCENT = "#8b6cff", GREEN = "#38d39f", AMBER = "#f2c14e", RED = "#ff5d6c";

const SECTIONS = [
  { id: "dashboard", label: "Dashboard", icon: "grid" },
  { id: "downloads", label: "Downloads", icon: "download" },
  { id: "queue", label: "Requests", icon: "inbox" },
  { id: "requests", label: "Find & Request", icon: "search" },
  { id: "calendar", label: "Calendar", icon: "calendar" },
  { id: "wanted", label: "Wanted", icon: "target" },
  { id: "arr", label: "Library Manager", icon: "sliders" },
  { id: "library", label: "Library Health", icon: "check" },
  { id: "build", label: "Build", icon: "layers" },
  { id: "artwork", label: "Artwork", icon: "image" },
  { id: "storage", label: "Storage", icon: "drive" },
  { id: "activity", label: "Activity", icon: "pulse" },
  { id: "members", label: "Members", icon: "users" },
  { id: "settings", label: "Services", icon: "gear" },
];

const Icon = ({ name, s = 18 }: { name: string; s?: number }) => {
  const p: Record<string, React.ReactNode> = {
    grid: <><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></>,
    download: <><path d="M12 3v12M7 11l5 5 5-5" strokeLinecap="round" strokeLinejoin="round" /><path d="M4 21h16" strokeLinecap="round" /></>,
    inbox: <><path d="M4 13h4l2 3h4l2-3h4" strokeLinejoin="round" /><path d="M4 13 6 5h12l2 8v6H4z" strokeLinejoin="round" /></>,
    check: <><circle cx="12" cy="12" r="9" /><path d="m8 12 3 3 5-6" strokeLinecap="round" strokeLinejoin="round" /></>,
    drive: <><rect x="3" y="5" width="18" height="6" rx="2" /><rect x="3" y="13" width="18" height="6" rx="2" /><circle cx="7" cy="8" r="1" fill="currentColor" /><circle cx="7" cy="16" r="1" fill="currentColor" /></>,
    pulse: <path d="M3 12h4l2-6 4 12 2-6h6" strokeLinecap="round" strokeLinejoin="round" />,
    gear: <><circle cx="12" cy="12" r="3.2" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2" strokeLinecap="round" /></>,
    calendar: <><rect x="3" y="4" width="18" height="17" rx="2" /><path d="M3 9h18M8 2v4M16 2v4" strokeLinecap="round" /></>,
    image: <><rect x="3" y="3" width="18" height="18" rx="2.5" /><circle cx="8.5" cy="9" r="1.6" /><path d="m4 17 5-5 4 4 3-3 4 4" strokeLinecap="round" strokeLinejoin="round" /></>,
    search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-3.2-3.2" strokeLinecap="round" /></>,
    plus: <path d="M12 5v14M5 12h14" strokeLinecap="round" />,
    layers: <><path d="m12 3 9 5-9 5-9-5 9-5Z" strokeLinejoin="round" /><path d="m3 13 9 5 9-5" strokeLinecap="round" strokeLinejoin="round" /></>,
    trash: <><path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6 7l1 13h10l1-13" strokeLinecap="round" strokeLinejoin="round" /></>,
    up: <path d="m6 15 6-6 6 6" strokeLinecap="round" strokeLinejoin="round" />,
    down: <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />,
    film: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4" strokeLinecap="round" /></>,
    tv: <><rect x="3" y="6" width="18" height="12" rx="2" /><path d="M8 21h8M12 6V3" strokeLinecap="round" /></>,
    target: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="4.5" /><circle cx="12" cy="12" r="1" fill="currentColor" /></>,
    sliders: <path d="M4 7h10M18 7h2M4 12h4M12 12h8M4 17h12M20 17h0M14 5v4M8 10v4M16 15v4" strokeLinecap="round" />,
    users: <><circle cx="9" cy="8" r="3.2" /><path d="M3.5 20c0-3 2.5-5 5.5-5s5.5 2 5.5 5" strokeLinecap="round" /><path d="M16 5.4a3 3 0 0 1 0 5.6M17.5 20c0-2.2-1-3.9-2.6-4.7" strokeLinecap="round" /></>,
  };
  return <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">{p[name]}</svg>;
};

const Dot = ({ color, pulse }: { color: string; pulse?: boolean }) => (
  <span className={`relative inline-block h-2 w-2 rounded-full ${pulse ? "animate-ping-once" : ""}`} style={{ background: color, boxShadow: `0 0 8px ${color}` }} />
);

// ── Members: people who sign in with their own PIN ────────────────────────────
function MemberEditor({ m, onClose }: { m: Share; onClose: () => void }) {
  const qc = useQueryClient();
  const [full, setFull] = useState(!!m.fullAccess);
  const [maxRating, setMaxRating] = useState(m.maxRating || "");
  const [libs, setLibs] = useState<string[]>(m.libs || []);
  const [filterId, setFilterId] = useState(filterIdOf(m.filter));
  const [busy, setBusy] = useState(false);
  const libChoices = useShareableLibraries(libs);
  const toggleLib = (k: string) => setLibs((x) => (x.includes(k) ? x.filter((v) => v !== k) : [...x, k]));
  const save = async () => {
    setBusy(true);
    const filter = MEMBER_FILTERS.find((f) => f.id === filterId)?.make() ?? null;
    await api.shareUpdate(m.id, { fullAccess: full, maxRating: full ? "" : maxRating, libs: full ? [] : libs, filter }).catch(() => null);
    setBusy(false);
    qc.invalidateQueries({ queryKey: ["shares"] });
    onClose();
  };
  const lbl = (t: string) => <div className="mb-1.5 mt-4 text-[12px] font-bold uppercase tracking-wide first:mt-0" style={{ color: "var(--color-fog-500)" }}>{t}</div>;
  return (
    <div className="mt-2 rounded-xl p-4 ring-1 ring-white/[0.08]" style={{ background: "rgba(255,255,255,0.03)" }}>
      {lbl("Access")}
      <div className="flex flex-wrap gap-2">
        {[{ v: false, l: "Standard (watch only)" }, { v: true, l: "Full access (everything + Studio)" }].map((o) => (
          <button key={String(o.v)} onClick={() => setFull(o.v)} className="rounded-lg px-3.5 py-2 text-[12.5px] font-bold transition" style={full === o.v ? { background: `linear-gradient(135deg, ${ACCENT}, #d16bff)`, color: "#fff" } : { background: "rgba(255,255,255,0.06)", color: "var(--color-fog-300)" }}>{o.l}</button>
        ))}
      </div>
      {full ? (
        <div className="mt-2 text-[12px] leading-relaxed" style={{ color: AMBER }}>Full access = Studio, downloads, requests, settings, long-press actions, member management — the whole platform, same as you. Only for people you completely trust.</div>
      ) : (
        <>
          {lbl("Maximum maturity")}
          <select value={maxRating} onChange={(e) => setMaxRating(e.target.value)} className="rounded-lg bg-white/[0.08] px-3 py-2 text-[14px] text-white outline-none">
            {MEMBER_MATURITY.map((r) => <option key={r.id} value={r.id} style={{ color: "#000" }}>{r.label}</option>)}
          </select>
          {lbl("Allowed libraries")}
          <div className="flex flex-wrap gap-2">
            {libChoices.map((k) => {
              const on = libs.includes(k.kind);
              return <button key={k.kind} onClick={() => toggleLib(k.kind)} className="rounded-lg px-3 py-1.5 text-[12.5px] font-bold transition" style={on ? { background: `${ACCENT}22`, color: ACCENT, boxShadow: `inset 0 0 0 1px ${ACCENT}` } : { background: "rgba(255,255,255,0.06)", color: "var(--color-fog-400,#9a9ab0)" }}>{k.label}</button>;
            })}
          </div>
          <div className="mt-1 text-[11.5px]" style={{ color: "var(--color-fog-600,#6a6a80)" }}>{libs.length ? "Only the selected libraries are visible to them." : "None selected = all libraries."}</div>
        </>
      )}
      {lbl("Content filter")}
      <div className="flex flex-wrap gap-2">
        {MEMBER_FILTERS.map((f) => (
          <button key={f.id} onClick={() => setFilterId(f.id)} className="rounded-lg px-3.5 py-2 text-[12.5px] font-bold transition" style={filterId === f.id ? { background: `linear-gradient(135deg, ${ACCENT}, #d16bff)`, color: "#fff" } : { background: "rgba(255,255,255,0.06)", color: "var(--color-fog-300)" }}>{f.label}</button>
        ))}
      </div>
      <div className="mt-4 flex gap-2">
        <button onClick={save} disabled={busy} className="rounded-lg px-5 py-2 text-[13px] font-bold text-white transition disabled:opacity-50" style={{ background: `linear-gradient(135deg, ${ACCENT}, #d16bff)` }}>{busy ? "Saving…" : "Save"}</button>
        <button onClick={onClose} className="rounded-lg px-4 py-2 text-[13px] font-bold transition" style={{ background: "rgba(255,255,255,0.08)", color: "var(--color-fog-200)" }}>Cancel</button>
      </div>
    </div>
  );
}

function MembersPanel() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ["shares"], queryFn: api.shares });
  const members = (data?.shares ?? []).filter((m) => !(m as { revoked?: boolean }).revoked);
  const hasPlex = data?.plex !== false;                    // a server without Plex has nobody to import
  const address = data?.address;
  const reach = reachNote(address);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["shares"] });

  const add = async () => {
    if (!name.trim()) return;
    setBusy(true);
    await api.shareCreate(name.trim(), "", [], email.trim()).catch(() => null);
    setName(""); setEmail(""); setBusy(false); setNote(null); refresh();
  };
  const importPlex = async () => {
    setBusy(true);
    const r = await api.sharesImport().catch(() => null);
    setBusy(false);
    setNote(r ? `Imported ${r.created?.length ?? 0} new member${(r.created?.length ?? 0) === 1 ? "" : "s"} from Plex.` : "Couldn't reach Plex.");
    refresh();
  };
  const revoke = async (id: string, nm: string) => {
    if (!window.confirm(`Remove ${nm}? Their PIN and invite link stop working at once.`)) return;
    await api.shareRevoke(id).catch(() => null); refresh();
  };
  const copyPin = (pin: string, id: string) => {
    navigator.clipboard?.writeText(pin).catch(() => {});
    setCopied(id); setTimeout(() => setCopied((c) => (c === id ? null : c)), 1200);
  };
  const copyLink = (m: Share) => {
    const link = inviteLink(address, m);
    if (!link) { setNote(null); return; }
    navigator.clipboard?.writeText(link).catch(() => {});
    setCopied("link-" + m.id); setTimeout(() => setCopied((c) => (c === "link-" + m.id ? null : c)), 1200);
  };
  const resetPin = async (id: string, nm: string) => {
    const entered = window.prompt(`New PIN for ${nm} — type 4–8 digits, or leave blank to generate a random one:`, "");
    if (entered === null) return;                         // cancelled
    const r = await api.sharePin(id, entered.trim() || undefined).catch(() => null);
    if (r?.ok) { setNote(`${nm}'s PIN is now ${r.pin}.`); refresh(); }
    else setNote(r?.error || "Couldn't update the PIN.");
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3 rounded-2xl p-4 ring-1 ring-white/[0.07]" style={{ background: "rgba(255,255,255,0.02)" }}>
        <div className="min-w-[200px] flex-1">
          <div className="text-[15px] font-bold">Members</div>
          <div className="text-[12px]" style={{ color: "var(--color-fog-500)" }}>
            Everyone signs in with their own PIN — their own Continue Watching, no access to Studio. {members.length} member{members.length === 1 ? "" : "s"}.
          </div>
          <div className="mt-1 text-[12px]" style={{ color: "var(--color-fog-500)" }}>
            {address?.url ? <>Give each person their PIN and this address: <span className="font-mono" style={{ color: "var(--color-fog-200)" }}>{address.url}</span>. Or copy their invite link, which signs them in by itself.</> : "Give each person their PIN and the address of this server."}
          </div>
        </div>
        {hasPlex ? <button onClick={importPlex} disabled={busy} className="rounded-xl px-4 py-2 text-[13px] font-bold text-white transition disabled:opacity-50" style={{ background: `linear-gradient(135deg, ${ACCENT}, #d16bff)` }}>Import from Plex</button> : null}
      </div>
      {reach ? (
        <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl px-4 py-3 text-[12.5px] font-semibold ring-1 ring-white/[0.08]" style={{ background: "rgba(255,255,255,0.03)", color: reach.tone === "bad" ? RED : AMBER }}>
          <span className="min-w-0 flex-1 basis-[260px]">{reach.text}</span>
          <Link to="/settings?tab=network" className="shrink-0 rounded-lg px-3 py-1.5 text-[12.5px] font-bold" style={{ background: "rgba(255,255,255,0.08)", color: "var(--color-fog-200)" }}>Open Network</Link>
        </div>
      ) : null}
      {note && <div className="text-[12.5px]" style={{ color: GREEN }}>{note}</div>}

      <div className="flex flex-wrap gap-2 rounded-2xl p-4 ring-1 ring-white/[0.07]" style={{ background: "rgba(255,255,255,0.02)" }}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" className="min-w-[140px] flex-1 rounded-lg bg-white/[0.06] px-3 py-2 text-[14px] text-white outline-none placeholder:text-white/40" />
        <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email (optional)" className="min-w-[180px] flex-1 rounded-lg bg-white/[0.06] px-3 py-2 text-[14px] text-white outline-none placeholder:text-white/40" />
        <button onClick={add} disabled={busy || !name.trim()} className="rounded-lg px-4 py-2 text-[13px] font-bold text-white transition disabled:opacity-40" style={{ background: "rgba(255,255,255,0.12)" }}>Add member</button>
      </div>

      {isLoading ? (
        <div className="py-10 text-center text-[13px]" style={{ color: "var(--color-fog-500)" }}>Loading…</div>
      ) : members.length === 0 ? (
        <div className="rounded-xl px-4 py-8 text-center text-[13px] ring-1 ring-white/[0.06]" style={{ color: "var(--color-fog-500)", background: "rgba(255,255,255,0.02)" }}>{hasPlex ? "No members yet — import from Plex or add one above." : "No members yet. Add someone above: they get their own PIN and invite link."}</div>
      ) : (
        <div className="flex flex-col gap-2">
          {members.map((m) => (
            <div key={m.id}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl p-3 ring-1 ring-white/[0.06]" style={{ background: "rgba(255,255,255,0.02)" }}>
                <div className="grid h-10 w-10 shrink-0 place-items-center rounded-full font-display text-[15px] font-black text-white" style={{ background: `linear-gradient(135deg, ${ACCENT}, #d16bff)` }}>{(m.name || "?").slice(0, 1).toUpperCase()}</div>
                <div className="min-w-[calc(100%-3.5rem)] flex-1 sm:min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-[14px] font-bold">{m.name}</span>
                    {m.fullAccess ? <span className="shrink-0 rounded-md px-1.5 py-0.5 text-[10.5px] font-bold" style={{ background: `${ACCENT}22`, color: ACCENT }}>FULL ACCESS</span>
                      : <span className="shrink-0 rounded-md px-1.5 py-0.5 text-[10.5px] font-bold" style={{ background: "rgba(255,255,255,0.08)", color: "var(--color-fog-400,#9a9ab0)" }}>{m.maxRating ? `≤ ${m.maxRating}` : (m.libs?.length ? `${m.libs.length} libs` : "Standard")}</span>}
                  </div>
                  <div className="truncate text-[12px]" style={{ color: "var(--color-fog-500)" }}>{m.email || "no email"}{m.lastSeen ? ` · last seen ${new Date(m.lastSeen * 1000).toLocaleDateString()}` : " · never signed in"}</div>
                </div>
                <button onClick={() => copyPin(m.pin || "", m.id)} title="Copy PIN" className="mr-auto rounded-lg px-3 py-1.5 font-mono sm:mr-0 text-[18px] font-bold tracking-[0.25em] transition hover:brightness-125" style={{ color: ACCENT, background: `${ACCENT}14` }}>{copied === m.id ? "copied" : (m.pin || "----")}</button>
                {address?.url ? (
                  <button onClick={() => copyLink(m)} aria-label="Copy invite link" title="Copy invite link" className="grid h-9 shrink-0 place-items-center rounded-lg px-2 text-[11.5px] font-bold transition hover:bg-white/10" style={{ color: copied === "link-" + m.id ? GREEN : "var(--color-fog-300)", minWidth: 36 }}>
                    {copied === "link-" + m.id ? "Copied" : <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.5 1.5" /><path d="M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.5-1.5" /></svg>}
                  </button>
                ) : null}
                <button onClick={() => setEditing((e) => (e === m.id ? null : m.id))} aria-label="Edit access" title="Access & settings" className="grid h-9 w-9 shrink-0 place-items-center rounded-lg transition hover:bg-white/10" style={{ color: editing === m.id ? ACCENT : "var(--color-fog-300)" }}>
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" /></svg>
                </button>
                <button onClick={() => resetPin(m.id, m.name)} aria-label="Set or reset PIN" title="Set / reset PIN" className="grid h-9 w-9 shrink-0 place-items-center rounded-lg transition hover:bg-white/10" style={{ color: "var(--color-fog-300)" }}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7L21 7" /><path d="M21 3v4h-4" /></svg>
                </button>
                <button onClick={() => revoke(m.id, m.name)} aria-label="Remove" className="grid h-9 w-9 shrink-0 place-items-center rounded-lg transition hover:bg-white/10" style={{ color: RED }}><Icon name="trash" s={16} /></button>
              </div>
              {editing === m.id ? <MemberEditor m={m} onClose={() => setEditing(null)} /> : null}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const Glass = ({ children, className = "" }: { children: React.ReactNode; className?: string }) => (
  <div className={`rounded-2xl p-4 ${className}`} style={{ background: "var(--glass-panel)", border: "1px solid var(--glass-line)", boxShadow: "var(--glass-shadow)", backdropFilter: "var(--glass-blur-soft)", WebkitBackdropFilter: "var(--glass-blur-soft)" }}>{children}</div>
);

const Bar = ({ pct, color = ACCENT, h = 8 }: { pct: number; color?: string; h?: number }) => (
  <div className="w-full overflow-hidden rounded-full" style={{ height: h, background: "rgba(255,255,255,0.12)" }}>
    <div className="h-full rounded-full" style={{ width: `${Math.min(100, pct)}%`, background: `linear-gradient(90deg, ${color}, ${color}cc)`, boxShadow: `0 0 12px ${color}88` }} />
  </div>
);

const fmt = (sec: number) => {
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.floor(sec % 60);
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
};

// One-tap maintenance actions, wired to the real server endpoints.
function QuickActions() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState("");
  const [toast, setToast] = useState<{ text: string; ok: boolean } | null>(null);
  const flash = (text: string, ok = true) => { setToast({ text, ok }); window.setTimeout(() => setToast(null), 3200); };
  const run = async (id: string, fn: () => Promise<unknown>, done: string) => {
    if (busy) return;
    setBusy(id);
    try { await fn(); flash(done); } catch { flash("Couldn't complete that", false); }
    setBusy("");
    qc.invalidateQueries({ queryKey: ["studio-downloads"] });
    qc.invalidateQueries({ queryKey: ["status"] });
  };
  const ACTIONS: { id: string; label: string; busyLabel: string; icon: string; color: string; fn: () => Promise<unknown>; done: string }[] = [
    { id: "rescan", label: "Refresh Library", busyLabel: "Refreshing…", icon: "grid", color: ACCENT, fn: api.rescan, done: "Library refresh started" },
    { id: "warm", label: "Warm Artwork", busyLabel: "Warming…", icon: "image", color: "#d16bff", fn: api.warmArtwork, done: "Artwork warming started" },
    { id: "recover", label: "Recover Downloads", busyLabel: "Recovering…", icon: "download", color: GREEN, fn: api.studioRecoverDownloads, done: "Checked downloads for stuck grabs" },
    { id: "scan", label: "Scan Files", busyLabel: "Scanning…", icon: "check", color: AMBER, fn: api.scanFilesystem, done: "Filesystem scan started" },
  ];
  return (
    <div className="mt-4">
      <div className="flex flex-wrap gap-2.5">
        {ACTIONS.map((a) => (
          <button key={a.id} onClick={() => run(a.id, a.fn, a.done)} disabled={!!busy}
            className="group inline-flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-[12.5px] font-bold ring-1 ring-white/10 transition hover:ring-white/25 disabled:opacity-50"
            style={{ background: "rgba(255,255,255,0.04)" }}>
            <span className="grid h-6 w-6 place-items-center rounded-lg transition group-hover:scale-110" style={{ background: `${a.color}22`, color: a.color }}>
              {busy === a.id ? <svg className="animate-spin" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6"><path d="M12 3a9 9 0 1 0 9 9" strokeLinecap="round" /></svg> : <Icon name={a.icon} s={14} />}
            </span>
            {busy === a.id ? a.busyLabel : a.label}
          </button>
        ))}
      </div>
      <AnimatePresence>
        {toast ? (
          <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }}
            className="mt-2.5 inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-[12px] font-bold"
            style={{ background: toast.ok ? `${GREEN}1c` : `${RED}1c`, color: toast.ok ? GREEN : RED }}>
            <Dot color={toast.ok ? GREEN : RED} /> {toast.text}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

// A radial gauge (donut) for a 0–100 metric.
function Ring({ pct, label, value, sub }: { pct: number; label: string; value: string; sub?: string }) {
  const p = Math.max(0, Math.min(100, pct));
  const col = p >= 88 ? RED : p >= 68 ? AMBER : GREEN;
  const R = 26, C = 2 * Math.PI * R;
  return (
    <div className="flex flex-col items-center gap-1.5">
      <div className="relative grid place-items-center">
        <svg width="72" height="72" viewBox="0 0 72 72" className="-rotate-90">
          <circle cx="36" cy="36" r={R} fill="none" stroke="rgba(255,255,255,0.09)" strokeWidth="7" />
          <circle cx="36" cy="36" r={R} fill="none" stroke={col} strokeWidth="7" strokeLinecap="round"
            strokeDasharray={C} strokeDashoffset={C * (1 - p / 100)} style={{ transition: "stroke-dashoffset 0.6s ease, stroke 0.4s", filter: `drop-shadow(0 0 6px ${col}66)` }} />
        </svg>
        <div className="absolute flex flex-col items-center leading-none">
          <span className="text-[15px] font-extrabold tabular-nums">{value}</span>
        </div>
      </div>
      <div className="text-center"><div className="text-[11.5px] font-bold">{label}</div>{sub ? <div className="text-[10px]" style={{ color: "var(--color-fog-500)" }}>{sub}</div> : null}</div>
    </div>
  );
}

// A tiny filled sparkline from a rolling array of values.
function Sparkline({ data, color, max }: { data: number[]; color: string; max?: number }) {
  const W = 220, H = 40, n = data.length;
  const peak = Math.max(max ?? 0, ...data, 0.1);
  const pts = data.map((v, i) => `${(i / Math.max(1, n - 1)) * W},${H - (v / peak) * (H - 4) - 2}`);
  const line = pts.join(" ");
  const area = n > 1 ? `0,${H} ${line} ${W},${H}` : "";
  return (
    <svg width="100%" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-10 w-full">
      {n > 1 ? <polygon points={area} fill={`${color}22`} /> : null}
      {n > 1 ? <polyline points={line} fill="none" stroke={color} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" /> : null}
    </svg>
  );
}

// Live system vitals: CPU / RAM / GPU gauges + a bandwidth sparkline.
function VitalsPanel() {
  const { data: v } = useQuery({ queryKey: ["studio-vitals"], queryFn: api.studioVitals, refetchInterval: 2500 });
  const [hist, setHist] = useState<number[]>([]);
  useEffect(() => {
    if (!v) return;
    setHist((h) => [...h, v.net.down].slice(-48));
  }, [v?.ts]);  // eslint-disable-line react-hooks/exhaustive-deps
  const gpuPct = v?.gpu ? v.gpu.util : null;
  return (
    <Glass className="mt-4">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="font-display text-[16px] font-bold">System</h2>
        <div className="flex items-center gap-1.5">
          <span className="rounded-md px-1.5 py-0.5 text-[10px] font-bold" style={{ background: v?.hardware ? `${GREEN}22` : "rgba(255,255,255,0.1)", color: v?.hardware ? GREEN : "var(--color-fog-300)" }}>{v?.hardware ? "GPU" : "CPU"}</span>
          <span className="text-[11px] font-mono" style={{ color: "var(--color-fog-500)" }}>{v?.encoder || "…"}</span>
          {v?.gpu?.enc_sessions ? <span className="rounded-md px-1.5 py-0.5 text-[10px] font-bold" style={{ background: `${ACCENT}22`, color: ACCENT }}>{v.gpu.enc_sessions} encoding</span> : null}
        </div>
      </div>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
        <div className="flex flex-1 justify-around gap-2">
          <Ring pct={v?.cpu ?? 0} label="CPU" value={v?.cpu != null ? `${v.cpu}%` : "—"} />
          <Ring pct={v?.ram ?? 0} label="RAM" value={v?.ram != null ? `${v.ram}%` : "—"} sub={v ? `${v.ram_used}/${v.ram_total} GB` : undefined} />
          <Ring pct={gpuPct ?? 0} label="GPU" value={gpuPct != null ? `${gpuPct}%` : "n/a"} sub={v?.gpu ? `VRAM ${v.gpu.mem_pct}%` : undefined} />
        </div>
        <div className="min-w-0 flex-1 rounded-xl p-3 ring-1 ring-white/[0.06]" style={{ background: "rgba(255,255,255,0.02)" }}>
          <div className="mb-1 flex items-center justify-between text-[11.5px]">
            <span className="font-bold" style={{ color: "var(--color-fog-400,#9a9ab0)" }}>Network ↓</span>
            <span className="font-bold tabular-nums" style={{ color: GREEN }}>{v ? `${v.net.down.toFixed(1)} MB/s` : "—"}</span>
          </div>
          <Sparkline data={hist} color={GREEN} />
          <div className="mt-1 flex justify-between text-[10.5px] tabular-nums" style={{ color: "var(--color-fog-500)" }}>
            <span>↑ {v ? `${v.net.up.toFixed(1)} MB/s` : "—"}</span>
            <span>last ~2 min</span>
          </div>
        </div>
      </div>
    </Glass>
  );
}

// a cinematic "now playing" card from a real Plex session
function StreamCard({ s }: { s: StudioSession }) {
  const qc = useQueryClient();
  const dur = (s.duration || 7_200_000) / 1000;
  const initial = s.watcher?.[0]?.toUpperCase() || "?";
  const [stopping, setStopping] = useState(false);
  // A stream Marquee itself is sending: the owner may say why, and the viewer's player shows it.
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  // Tick the progress smoothly between the 15s session polls so it feels live.
  const [livePct, setLivePct] = useState(s.pct);
  useEffect(() => { setLivePct(s.pct); }, [s.pct]);
  useEffect(() => {
    if (!dur) return;
    const iv = setInterval(() => setLivePct((p) => Math.min(100, p + 100 / dur)), 1000);
    return () => clearInterval(iv);
  }, [dur]);
  const stop = async () => {
    if (stopping) return;
    setStopping(true);
    setAsking(false);
    await api.studioStop(s.sessionId, s.marquee ? reason.trim() : undefined).catch(() => {});
    setReason("");
    setTimeout(() => { qc.invalidateQueries({ queryKey: ["studio-sessions"] }); setStopping(false); }, 700);
  };
  return (
    <div className="relative overflow-hidden rounded-3xl ring-1 ring-white/10" style={{ boxShadow: "0 20px 60px rgba(0,0,0,0.5)" }}>
      <button onClick={() => (s.marquee ? setAsking((a) => !a) : stop())} disabled={stopping || !s.sessionId} title="Stop playback"
        className="absolute right-3 top-3 z-10 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11.5px] font-bold backdrop-blur transition disabled:opacity-50"
        style={{ background: "rgba(0,0,0,0.5)", border: "1px solid rgba(255,90,90,0.5)", color: "#ff7a7a" }}>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2" /></svg>
        {stopping ? "Stopping…" : "Stop"}
      </button>
      {asking ? (
        <form onSubmit={(e) => { e.preventDefault(); void stop(); }}
          className="absolute right-3 top-12 z-20 flex w-[min(300px,calc(100%-24px))] flex-col gap-2 rounded-2xl p-3 ring-1 ring-white/15 backdrop-blur-xl"
          style={{ background: "rgba(16,16,24,0.92)", boxShadow: "0 16px 40px rgba(0,0,0,0.6)" }}>
          <input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} maxLength={140}
            onKeyDown={(e) => { if (e.key === "Escape") setAsking(false); }}
            placeholder="Why? (optional)" aria-label="A reason the viewer will see (optional)"
            className="w-full rounded-xl bg-white/[0.07] px-3 py-2 text-[13px] text-white outline-none ring-1 ring-white/10 placeholder:text-white/40 focus:ring-white/30" />
          <div className="flex items-center justify-end gap-2">
            <button type="button" onClick={() => setAsking(false)} className="rounded-full px-3 py-1.5 text-[12px] font-bold" style={{ color: "var(--color-fog-400,#9a9ab0)" }}>Cancel</button>
            <button type="submit" className="rounded-full px-3.5 py-1.5 text-[12px] font-bold text-white" style={{ background: "#d83a3a" }}>Stop stream</button>
          </div>
        </form>
      ) : null}
      {s.art ? <Img src={s.art} alt="" className="absolute inset-0 h-full w-full object-cover" onError={(e) => ((e.currentTarget as HTMLImageElement).style.display = "none")} /> : <div className="absolute inset-0" style={{ background: "#14141c" }} />}
      <div className="absolute inset-0" style={{ background: "linear-gradient(105deg, rgba(6,6,10,0.94) 30%, rgba(6,6,10,0.55) 70%, rgba(6,6,10,0.25))" }} />
      <div className="absolute inset-0" style={{ background: "linear-gradient(to top, rgba(6,6,10,0.9), transparent 60%)" }} />
      <div className="relative flex gap-3.5 p-4">
        <Img src={s.poster || undefined} alt="" onError={(e) => ((e.currentTarget as HTMLImageElement).style.visibility = "hidden")} className="h-[112px] w-[75px] shrink-0 rounded-lg object-cover ring-1 ring-white/15 sm:h-[142px] sm:w-[95px]" style={{ boxShadow: "0 12px 30px rgba(0,0,0,0.6)" }} />
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="mb-1.5 flex items-center gap-1.5 text-[9.5px] font-bold uppercase tracking-[0.26em]" style={{ color: GREEN }}>
            <Dot color={GREEN} pulse /> Now Playing
          </div>
          {s.logo ? (
            <Img src={s.logo} alt={s.title} onError={(e) => ((e.currentTarget as HTMLImageElement).outerHTML = `<h3 class="font-display text-[21px] font-bold leading-tight">${s.title}</h3>`)} className="mb-1 max-h-[44px] w-auto max-w-[78%] object-contain object-left" style={{ filter: "drop-shadow(0 4px 12px rgba(0,0,0,0.8))" }} />
          ) : (
            <h3 className="font-display text-[21px] font-bold leading-tight">{s.title}</h3>
          )}
          <div className="truncate text-[12px]" style={{ color: "var(--color-fog-400,#9a9ab0)" }}>{s.sub}</div>
          <div className="mt-auto pt-3">
            <div className="mb-1.5 flex items-center gap-2">
              <span className="grid h-6 w-6 place-items-center rounded-full text-[11px] font-bold" style={{ background: `linear-gradient(135deg, ${ACCENT}, #d16bff)` }}>{initial}</span>
              <span className="text-[12.5px] font-bold">{s.watcher}</span>
              {s.device && s.device !== "Marquee" ? <span className="truncate text-[11.5px]" style={{ color: "var(--color-fog-500)" }}>· {s.device}</span> : null}
              {s.device === "Marquee"
                ? <span className="ml-auto shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.06em]" style={{ background: `${ACCENT}26`, color: "var(--color-brand-soft)" }}>Marquee{s.quality ? ` · ${s.quality}` : ""}</span>
                : <span className="ml-auto shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold" style={{ background: s.transcode ? `${AMBER}22` : `${GREEN}22`, color: s.transcode ? AMBER : GREEN }}>{s.quality} · {s.transcode ? "Transcode" : "Direct"}</span>}
            </div>
            <Bar pct={livePct} h={6} />
            <div className="mt-1.5 flex justify-between text-[11px] tabular-nums" style={{ color: "var(--color-fog-500)" }}>
              <span>{fmt(dur * livePct / 100)}</span>
              <span className="hidden sm:inline">{s.device === "Marquee" ? "Marquee player" : s.transcode ? "NVENC · h264_nvenc" : "Direct Play"}</span>
              <span>-{fmt(dur * (100 - livePct) / 100)}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function toneColor(t: string) {
  return t === "green" ? GREEN : t === "amber" ? AMBER : t === "red" ? RED : t === "accent" ? ACCENT : "var(--color-fog-500)";
}

function relTime(iso: string) {
  const t = Date.parse(iso);
  if (isNaN(t)) return "";
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

// clean up scene-release names: "Dune.Part.Two.2024.2160p.WEB-DL" -> title + quality tag
function cleanName(raw: string): { title: string; tag: string } {
  const q = raw.match(/(2160p|1080p|720p|REMUX|WEB-?DL|BluRay)/i);
  const tag = q ? q[1].toUpperCase().replace("WEBDL", "WEB-DL") : "";
  const ep = raw.match(/S(\d{2})E(\d{2})/i);
  const yr = raw.match(/[.\s](\d{4})[.\s]/);
  let title = raw;
  if (ep && ep.index !== undefined) title = raw.slice(0, ep.index);
  else if (yr && yr.index !== undefined) title = raw.slice(0, yr.index);
  title = title.replace(/[._]/g, " ").trim();
  if (ep) title += `  ·  S${+ep[1]} E${+ep[2]}`;
  return { title, tag };
}

function PosterTile({ c, onOpen }: { c: TmdbCard; onOpen: (c: TmdbCard) => void }) {
  return (
    <button onClick={() => onOpen(c)} className="group relative block aspect-[2/3] overflow-hidden rounded-lg text-left ring-1 ring-white/[0.08]" style={{ background: "#14141c" }}>
      {c.poster ? <Img src={c.poster} alt="" loading="lazy" className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.06]" /> : null}
      <div className="absolute inset-0 opacity-0 transition-opacity duration-300 group-hover:opacity-100" style={{ background: "linear-gradient(to top, rgba(0,0,0,0.92), transparent 55%)" }} />
      {c.rating ? <span className="absolute left-1.5 top-1.5 flex items-center gap-0.5 rounded-md bg-black/60 px-1.5 py-0.5 text-[10px] font-bold backdrop-blur" style={{ color: AMBER }}><svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor"><path d="m12 2 3.09 6.26L22 9.27l-5 4.87L18.18 21 12 17.27 5.82 21 7 14.14l-5-4.87 6.91-1.01z" /></svg>{c.rating.toFixed(1)}</span> : null}
      <span className="absolute right-1.5 top-1.5 rounded px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide backdrop-blur" style={{ background: c.type === "tv" ? `${ACCENT}cc` : "rgba(0,0,0,0.55)", color: "#fff" }}>{c.type === "tv" ? "TV" : "Film"}</span>
      {c.owned ? <span className="absolute inset-x-1.5 bottom-1.5 flex items-center justify-center gap-1 rounded-md py-1 text-[10.5px] font-bold" style={{ background: `${GREEN}dd`, color: "#04120c" }}><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"><path d="m5 12 5 5 9-11" strokeLinecap="round" strokeLinejoin="round" /></svg>In Library</span>
        : <div className="absolute inset-x-1.5 bottom-1.5 flex items-center justify-center gap-1 rounded-md py-1 text-[10.5px] font-bold opacity-0 transition group-hover:opacity-100" style={{ background: `linear-gradient(135deg, ${ACCENT}, #d16bff)`, color: "#fff" }}><Icon name="plus" s={11} />Request</div>}
    </button>
  );
}

function DiscoverRail({ label, items, onOpen }: { label: string; items: TmdbCard[]; onOpen: (c: TmdbCard) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const nudge = (d: number) => ref.current?.scrollBy({ left: d * (ref.current.clientWidth * 0.85), behavior: "smooth" });
  if (!items.length) return null;
  return (
    <section className="group/row">
      <div className="mb-2.5 flex items-center justify-between">
        <h2 className="font-display text-[16px] font-bold sm:text-[17px]">{label}</h2>
        <div className="hidden gap-1.5 md:flex">
          <button onClick={() => nudge(-1)} aria-label="Scroll left" className="grid h-8 w-8 place-items-center rounded-full opacity-0 transition group-hover/row:opacity-100" style={{ background: "rgba(255,255,255,0.07)" }}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="m15 6-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" /></svg></button>
          <button onClick={() => nudge(1)} aria-label="Scroll right" className="grid h-8 w-8 place-items-center rounded-full opacity-0 transition group-hover/row:opacity-100" style={{ background: "rgba(255,255,255,0.07)" }}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="m9 6 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" /></svg></button>
        </div>
      </div>
      <div ref={ref} className="rail flex gap-2.5 overflow-x-auto pb-1">
        {items.map((c) => <div key={c.type + c.tmdb} className="w-[112px] shrink-0 sm:w-[124px]"><PosterTile c={c} onOpen={onOpen} /></div>)}
      </div>
    </section>
  );
}

function Discover({ query, setQuery, onOpen }: { query: string; setQuery: (v: string) => void; onOpen: (c: TmdbCard) => void }) {
  const [mode, setMode] = useState<"browse" | "genre">("browse");
  const [genreMedia, setGenreMedia] = useState<"movie" | "tv">("movie");
  const [genreId, setGenreId] = useState<number | null>(null);
  const searching = query.trim().length > 1;
  const { data: disc } = useQuery({ queryKey: ["studio-discover"], queryFn: api.studioDiscover, staleTime: 300_000 });
  const { data: res } = useQuery({ queryKey: ["studio-search", query], queryFn: () => api.studioSearch(query), enabled: searching });
  const { data: genres } = useQuery({ queryKey: ["studio-genres", genreMedia], queryFn: () => api.studioGenres(genreMedia), staleTime: 3_600_000, enabled: mode === "genre" });
  const { data: gitems } = useQuery({ queryKey: ["studio-genre", genreMedia, genreId], queryFn: () => api.studioDiscoverGenre(genreMedia, genreId!), enabled: mode === "genre" && genreId != null });

  return (
    <>
      <div className="mb-4 flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 ring-1 ring-white/[0.09]" style={{ background: "rgba(255,255,255,0.045)" }}>
        <span style={{ color: "var(--color-fog-400,#9a9ab0)" }}><Icon name="search" s={17} /></span>
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search any movie or show to request…" className="flex-1 bg-transparent text-[13.5px] font-medium outline-none" style={{ color: "var(--color-fog-100)" }} />
        {query ? <button onClick={() => setQuery("")} aria-label="Clear" style={{ color: "var(--color-fog-400,#9a9ab0)" }}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" /></svg></button> : <span className="rounded-full px-2 py-0.5 text-[10px] font-bold" style={{ background: `${ACCENT}22`, color: ACCENT }}>Jellyseerr</span>}
      </div>

      {searching ? (
        <>
          <div className="mb-3 text-[13px]" style={{ color: "var(--color-fog-500)" }}>Results for “{query}”</div>
          <div className="grid gap-2.5" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(98px, 1fr))" }}>
            {(res?.items ?? []).map((c) => <PosterTile key={c.type + c.tmdb} c={c} onOpen={onOpen} />)}
          </div>
          {(res?.items?.length ?? 0) === 0 ? <div className="py-16 text-center text-[14px]" style={{ color: "var(--color-fog-500)" }}>No matches — try another title.</div> : null}
        </>
      ) : (
        <>
          <div className="mb-4 flex items-center gap-1.5">
            {([["browse", "Discover"], ["genre", "By Genre"]] as [typeof mode, string][]).map(([id, label]) => (
              <button key={id} onClick={() => setMode(id)} className="rounded-full px-3.5 py-1.5 text-[12.5px] font-bold transition" style={mode === id ? { background: `linear-gradient(135deg, ${ACCENT}, #d16bff)`, color: "#fff" } : { background: "rgba(255,255,255,0.06)", color: "var(--color-fog-400,#9a9ab0)" }}>{label}</button>
            ))}
          </div>

          {mode === "browse" ? (
            !disc ? <div className="grid place-items-center py-24"><div className="h-8 w-8 animate-spin rounded-full border-2 border-white/15 border-t-white/80" /></div>
              : <div className="flex flex-col gap-7">{(disc.sections ?? []).map((s) => <DiscoverRail key={s.label} label={s.label} items={s.items} onOpen={onOpen} />)}</div>
          ) : (
            <>
              <div className="mb-3 flex items-center gap-1.5">
                {(["movie", "tv"] as const).map((m) => (
                  <button key={m} onClick={() => { setGenreMedia(m); setGenreId(null); }} className="rounded-full px-3 py-1 text-[12px] font-bold transition" style={genreMedia === m ? { background: "rgba(255,255,255,0.92)", color: "#000" } : { background: "rgba(255,255,255,0.06)", color: "var(--color-fog-400,#9a9ab0)" }}>{m === "movie" ? "Movies" : "Series"}</button>
                ))}
              </div>
              <div className="mb-5 flex flex-wrap gap-2">
                {(genres?.genres ?? []).map((g) => (
                  <button key={g.id} onClick={() => setGenreId(g.id)} className="rounded-full px-3 py-1.5 text-[12.5px] font-semibold transition" style={genreId === g.id ? { background: `linear-gradient(135deg, ${ACCENT}, #d16bff)`, color: "#fff" } : { background: "rgba(255,255,255,0.05)", color: "var(--color-fog-300)", border: "1px solid rgba(255,255,255,0.08)" }}>{g.name}</button>
                ))}
              </div>
              {genreId == null ? <div className="py-12 text-center text-[13.5px]" style={{ color: "var(--color-fog-500)" }}>Pick a genre to explore.</div>
                : !gitems ? <div className="grid place-items-center py-16"><div className="h-7 w-7 animate-spin rounded-full border-2 border-white/15 border-t-white/70" /></div>
                : <div className="grid gap-2.5" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(98px, 1fr))" }}>{gitems.items.map((c) => <PosterTile key={c.type + c.tmdb} c={c} onOpen={onOpen} />)}</div>}
            </>
          )}
        </>
      )}
    </>
  );
}

function RequestModal({ card, onClose }: { card: TmdbCard | null; onClose: () => void }) {
  const { data: d } = useQuery({ queryKey: ["studio-tmdb", card?.type, card?.tmdb], queryFn: () => api.studioTmdb(card!.tmdb, card!.type), enabled: !!card });
  const [is4k, setIs4k] = useState(false);
  const [reqState, setReqState] = useState<"idle" | "sending" | "done" | "error">("idle");
  const [reqMsg0, setReqMsg] = useState("");
  // Already on its way (Radarr/Sonarr or the request book)? Say so instead of offering it again.
  const want0 = useWant(card?.tmdb, card?.type, !!card);
  const want = want0 && want0 !== "have" && !is4k ? want0 : undefined;
  const refreshWant = useWantRefresh();
  const reqd = reqState === "done" || !!want;
  const reqMsg = want && reqState !== "done" ? WANT_LABEL[want] : reqMsg0;
  async function submitRequest() {
    if (!card || reqState === "sending" || reqd) return;
    setReqState("sending");
    const seasons = card.type === "tv" ? (d?.seasons?.map((s) => s.n) ?? "all") : undefined;
    const res = await api.studioRequest(card.tmdb, card.type, is4k, seasons).catch(() => ({ ok: false, status: "error", message: "Network error" }));
    if (res.ok) { setReqState("done"); refreshWant(); setReqMsg(res.status === "available" ? "Available" : res.status === "partial" ? "Partially available" : res.status === "exists" ? "Already requested" : ""); }
    else { setReqState("error"); setReqMsg((res as { error?: string }).error || res.message || "Request failed"); }
  }
  if (!card) return null;
  const info: Partial<TmdbDetail> = d ?? card;
  const fmtDate = (iso: string) => {
    const t = Date.parse(iso + "T00:00:00");
    return isNaN(t) ? iso : new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  };
  const money = (n: number) => (n >= 1e9 ? `$${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `$${Math.round(n / 1e6)}M` : `$${n.toLocaleString()}`);
  const facts: { k: string; v: string }[] = [];
  if (d?.status) facts.push({ k: "Status", v: d.status });
  if (d?.certification) facts.push({ k: "Rated", v: d.certification });
  if (d?.language) facts.push({ k: "Language", v: d.language });
  if (card.type === "tv" && d?.network) facts.push({ k: "Network", v: d.network });
  if (card.type === "movie" && d?.studios?.length) facts.push({ k: "Studio", v: d.studios.join(", ") });
  if (card.type === "movie" && d?.budget) facts.push({ k: "Budget", v: money(d.budget) });
  if (card.type === "movie" && d?.revenue) facts.push({ k: "Revenue", v: money(d.revenue) });
  const Section = ({ label, children }: { label: string; children: ReactNode }) => (
    <div className="mt-6">
      <div className="mb-2.5 text-[11.5px] font-bold uppercase tracking-[0.14em]" style={{ color: "var(--color-fog-500)" }}>{label}</div>
      {children}
    </div>
  );
  return (
    <div className="fixed inset-0 z-[100] sm:grid sm:place-items-center sm:p-4" onClick={onClose} style={{ background: "var(--glass-scrim)", backdropFilter: "blur(10px)" }}>
      <div onClick={(e) => e.stopPropagation()} className="relative flex h-full w-full flex-col overflow-hidden sm:h-auto sm:max-h-[92vh] sm:max-w-[760px] sm:rounded-[28px] sm:ring-1 sm:ring-white/12" style={{ background: "var(--glass-sheet)", backdropFilter: "var(--glass-blur)", WebkitBackdropFilter: "var(--glass-blur)" }}>
        {/* ambient wash — the film's own backdrop, blurred, with an accent glow */}
        <div className="pointer-events-none absolute inset-0 z-0">
          {(d?.backdrop || card.poster) ? <Img src={d?.backdrop || card.poster || undefined} alt="" className="h-full w-full scale-125 object-cover opacity-30 blur-2xl" /> : null}
          <div className="absolute inset-0" style={{ background: "radial-gradient(130% 55% at 50% 0%, rgba(139,108,255,0.28), transparent 58%), linear-gradient(180deg, rgba(8,8,13,0.15) 0%, #08080d 60%)" }} />
        </div>

        <div className="relative z-10 min-h-0 flex-1 overflow-y-auto">
          {/* hero */}
          <div className="relative h-52 sm:h-[248px]">
            {d?.backdrop ? <Img src={d.backdrop} alt="" className="absolute inset-0 h-full w-full object-cover" /> : card.poster ? <Img src={card.poster} alt="" className="absolute inset-0 h-full w-full object-cover opacity-50" /> : null}
            <div className="absolute inset-0" style={{ background: "linear-gradient(to top, #08080d 2%, rgba(8,8,13,0.55) 46%, rgba(8,8,13,0.05) 88%)" }} />
            <button onClick={onClose} aria-label="Close" className="absolute right-3.5 grid h-9 w-9 place-items-center rounded-full bg-black/45 text-white backdrop-blur-md transition hover:bg-black/70" style={{ top: "max(3rem, calc(env(safe-area-inset-top) + 0.25rem))" }}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3"><path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" /></svg></button>
          </div>

          {/* header — poster overlaps the hero, Overseerr-style */}
          <div className="relative -mt-24 px-5 sm:-mt-28 sm:px-7">
            <div className="flex items-end gap-4 sm:gap-5">
              <Img src={card.poster || undefined} alt="" className="h-40 w-[108px] shrink-0 rounded-xl object-cover ring-1 ring-white/15 sm:h-52 sm:w-[148px]" style={{ boxShadow: "0 20px 44px rgba(0,0,0,0.65)" }} />
              <div className="min-w-0 flex-1 pb-1.5">
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <span className="rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide" style={{ background: card.type === "tv" ? ACCENT : "rgba(255,255,255,0.16)", color: "#fff" }}>{card.type === "tv" ? "Series" : "Movie"}</span>
                  {d?.certification ? <span className="rounded-md px-1.5 py-0.5 text-[10.5px] font-bold ring-1 ring-white/25" style={{ color: "var(--color-fog-200)" }}>{d.certification}</span> : null}
                </div>
                <h2 className="font-display text-[25px] font-extrabold leading-[1.04] tracking-tight sm:text-[31px]" style={{ textWrap: "balance" }}>{info.title}</h2>
                {d?.tagline ? <p className="mt-1 line-clamp-1 text-[13px] italic" style={{ color: "var(--color-fog-400,#9a9ab0)" }}>{d.tagline}</p> : null}
                <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[13px] font-semibold" style={{ color: "var(--color-fog-300)" }}>
                  {info.rating ? <span style={{ color: AMBER }}>★ {info.rating.toFixed(1)}</span> : null}
                  {info.year ? <span>{info.year}</span> : null}
                  {d?.runtime ? <span>{d.runtime}m</span> : null}
                  {d?.genres?.length ? <span className="hidden sm:inline" style={{ color: "var(--color-fog-500)" }}>{d.genres.join(" · ")}</span> : null}
                </div>
                {d?.returning ? (
                  <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[12.5px] font-bold"
                    style={d.returningComing ? { background: `${ACCENT}33`, color: "#fff" } : { background: "rgba(255,255,255,0.08)", color: "var(--color-fog-300)" }}>
                    {d.returningComing ? "▸ " : ""}{d.returning}
                  </div>
                ) : null}
              </div>
            </div>

            {/* CTA — prominent, glowing */}
            <div className="mt-5 flex items-center gap-2.5">
              <button onClick={() => setIs4k((v) => !v)} className="flex shrink-0 items-center gap-2 rounded-xl px-3.5 py-3 text-[13px] font-bold ring-1 ring-white/12 transition" style={is4k ? { background: `${ACCENT}22`, color: ACCENT } : { color: "var(--color-fog-300)", background: "rgba(255,255,255,0.04)" }}>
                <span className="grid h-4 w-7 items-center rounded-full px-0.5" style={{ background: is4k ? ACCENT : "rgba(255,255,255,0.2)" }}><span className="h-3 w-3 rounded-full bg-white transition-transform" style={{ transform: is4k ? "translateX(12px)" : "none" }} /></span>4K
              </button>
              <button onClick={submitRequest} disabled={reqState === "sending" || reqd} className="flex flex-1 items-center justify-center gap-2 rounded-xl py-3 text-[14.5px] font-bold transition active:scale-[0.99] disabled:cursor-default" style={reqd ? { background: `${GREEN}1f`, color: GREEN } : reqState === "error" ? { background: `${RED}1f`, color: RED } : { background: `linear-gradient(135deg, ${ACCENT}, #d16bff)`, color: "#fff", boxShadow: `0 12px 32px ${ACCENT}55` }}>
                {reqState === "sending" ? <><svg className="animate-spin" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6"><path d="M12 3a9 9 0 1 0 9 9" strokeLinecap="round" /></svg>Sending…</>
                  : reqd ? <><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6"><path d="m5 12 5 5 9-11" strokeLinecap="round" strokeLinejoin="round" /></svg>{reqMsg || `Requested${is4k ? " · 4K" : ""}`}</>
                  : reqState === "error" ? <><Icon name="plus" s={16} />{reqMsg || "Retry"}</>
                  : <><Icon name="plus" s={16} />Request{is4k ? " in 4K" : ""}</>}
              </button>
            </div>
          </div>

          {/* body */}
          <div className="px-5 pb-8 pt-1 sm:px-7">
            {d?.overview ? <p className="mt-6 text-[14px] leading-relaxed" style={{ color: "var(--color-fog-300)" }}>{d.overview}</p> : <div className="mt-6 h-4 w-1/2 animate-pulse rounded bg-white/10" />}
            {d?.releases?.length ? (
              <div className="mt-4 flex flex-wrap gap-2">
                {d.releases.map((r) => (
                  <div key={r.label} className="flex items-center gap-2 rounded-xl px-3 py-2 ring-1 ring-white/[0.08]" style={{ background: `${ACCENT}12` }}>
                    <span className="text-[10.5px] font-bold uppercase tracking-wide" style={{ color: ACCENT }}>{r.label}</span>
                    <span className="text-[12.5px] font-semibold tabular-nums">{fmtDate(r.date)}</span>
                  </div>
                ))}
              </div>
            ) : null}
            {facts.length ? (
              <div className="mt-5 rounded-2xl p-4 ring-1 ring-white/[0.06]" style={{ background: "rgba(255,255,255,0.028)" }}>
                <dl className="grid grid-cols-2 gap-x-6 gap-y-3.5 sm:grid-cols-3">
                  {facts.map((f) => (
                    <div key={f.k}>
                      <dt className="text-[10.5px] font-bold uppercase tracking-wider" style={{ color: "var(--color-fog-500)" }}>{f.k}</dt>
                      <dd className="mt-0.5 text-[13px] font-semibold">{f.v}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            ) : null}
            {d?.providers?.length ? (
              <Section label="Streaming On">
                <div className="flex flex-wrap items-center gap-2.5">
                  {d.providers.map((p) => (
                    p.logo ? <Img key={p.name} src={p.logo} alt={p.name} title={p.name} className="h-10 w-10 rounded-xl object-cover ring-1 ring-white/10" />
                      : <span key={p.name} className="rounded-xl px-3 py-2 text-[12px] font-semibold ring-1 ring-white/10" style={{ background: "rgba(255,255,255,0.05)" }}>{p.name}</span>
                  ))}
                </div>
              </Section>
            ) : null}
            {d?.seasons?.length ? (
              <Section label={`${d.seasons.length} Seasons`}>
                <div className="flex flex-wrap gap-2">{d.seasons.map((s) => <span key={s.n} className="rounded-xl px-3 py-2 text-[12px] font-semibold ring-1 ring-white/10" style={{ background: "rgba(255,255,255,0.05)" }}>S{s.n} <span style={{ color: "var(--color-fog-500)" }}>· {s.eps} ep{s.year ? ` · ${s.year}` : ""}</span></span>)}</div>
              </Section>
            ) : null}
            {d?.cast?.length ? (
              <Section label="Cast">
                <div className="rail flex gap-3.5 overflow-x-auto pb-1">
                  {d.cast.map((c) => (
                    <div key={c.name + c.role} className="w-[74px] shrink-0 text-center">
                      <div className="mx-auto h-[74px] w-[74px] overflow-hidden rounded-full ring-1 ring-white/10" style={{ background: "linear-gradient(140deg,#3a2f6b,#191826)" }}>{c.thumb ? <Img src={c.thumb} alt="" className="h-full w-full object-cover" /> : <div className="grid h-full w-full place-items-center text-[18px] font-bold" style={{ color: "rgba(255,255,255,0.85)" }}>{c.name.split(" ").map((w) => w[0]).slice(0, 2).join("")}</div>}</div>
                      <div className="mt-1.5 line-clamp-2 text-[11px] font-semibold leading-tight">{c.name}</div>
                      {c.role ? <div className="line-clamp-1 text-[10px]" style={{ color: "var(--color-fog-500)" }}>{c.role}</div> : null}
                    </div>
                  ))}
                </div>
              </Section>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

type CalItem = import("../lib/api").CalendarItem;
const isoOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function ReleaseCalendar() {
  const nav = useNavigate();
  // On a phone the 7-col month grid can't show titles (only dots) and the tap-through day sheet
  // is cramped — so default mobile to the Agenda list, which shows WHAT's coming every day
  // (poster + title + monitor toggle) and scrolls as normal page content. Desktop keeps month.
  const [view, setView] = useState<"month" | "agenda">(
    typeof window !== "undefined" && window.innerWidth < 640 ? "agenda" : "month");
  const [cursor, setCursor] = useState(() => { const d = new Date(); d.setDate(1); d.setHours(0, 0, 0, 0); return d; });
  const [openDay, setOpenDay] = useState<string | null>(null);
  const [pending, setPending] = useState<number | null>(null);

  // the visible grid spans the Sunday on/before the 1st through 6 weeks (42 days)
  const gridStart = new Date(cursor); gridStart.setDate(1 - cursor.getDay());
  const gridEnd = new Date(gridStart); gridEnd.setDate(gridStart.getDate() + 41);
  // Agenda is a ROLLING "what's coming" feed from today ~4 months forward — not just this
  // month — so it keeps going instead of stopping at the month edge. Month view stays per-month.
  const _t0 = new Date(); _t0.setHours(0, 0, 0, 0);
  const agStart = new Date(_t0); agStart.setDate(_t0.getDate() - 3);
  const agEnd = new Date(_t0); agEnd.setDate(_t0.getDate() + 120);
  const rStart = view === "agenda" ? agStart : gridStart;
  const rEnd = view === "agenda" ? agEnd : gridEnd;
  const { data, refetch } = useQuery({
    queryKey: ["studio-calendar", isoOf(rStart), isoOf(rEnd)],
    queryFn: () => api.studioCalendar(isoOf(rStart), isoOf(rEnd)),
    refetchInterval: 300_000,   // auto-refresh every 5 min so new grabs/airings appear on their own
  });
  const items = data?.items ?? [];

  const [getting, setGetting] = useState<Set<string>>(new Set());
  async function download(r: CalItem) {
    if (r.monitorId == null || !r.arr) return;
    const k = `${r.arr}:${r.kind}:${r.monitorId}`;
    setGetting((s) => new Set(s).add(k));
    const res = await api.studioCalendarGet(r.arr, r.kind, r.monitorId).catch(() => ({ ok: false }));
    if (!res.ok) setGetting((s) => { const n = new Set(s); n.delete(k); return n; });
    setTimeout(() => refetch(), 5000);
  }
  async function toggleMonitor(r: CalItem) {
    if (r.monitorId == null || !r.arr) return;
    setPending(r.monitorId);
    await api.studioCalendarMonitor(r.arr, r.kind, r.monitorId, !r.monitored).catch(() => ({ ok: false }));
    await refetch(); setPending(null);
  }
  const byDay = new Map<string, CalItem[]>();
  for (const it of items) { const a = byDay.get(it.date) ?? []; a.push(it); byDay.set(it.date, a); }
  const todayIso = isoOf(new Date());
  const monthLabel = cursor.toLocaleDateString("en-US", { month: "long", year: "numeric" });
  const shiftMonth = (n: number) => { const d = new Date(cursor); d.setMonth(d.getMonth() + n); setCursor(d); setOpenDay(null); };
  const days = Array.from({ length: 42 }, (_, i) => { const d = new Date(gridStart); d.setDate(gridStart.getDate() + i); return d; });

  const Header = (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-2.5">
      {view === "agenda" ? (
        <h2 className="font-display flex-1 text-[18px] font-bold sm:text-[20px]">Upcoming</h2>
      ) : (
      <div className="flex flex-1 items-center gap-2">
        <button onClick={() => shiftMonth(-1)} aria-label="Previous month" className="grid h-9 w-9 shrink-0 place-items-center rounded-xl ring-1 ring-white/10" style={{ background: "rgba(255,255,255,0.05)" }}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="m15 6-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" /></svg></button>
        <h2 className="font-display flex-1 text-center text-[17px] font-bold sm:min-w-[168px] sm:flex-none sm:text-[20px]">{monthLabel}</h2>
        <button onClick={() => shiftMonth(1)} aria-label="Next month" className="grid h-9 w-9 shrink-0 place-items-center rounded-xl ring-1 ring-white/10" style={{ background: "rgba(255,255,255,0.05)" }}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="m9 6 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" /></svg></button>
        <button onClick={() => { const d = new Date(); d.setDate(1); d.setHours(0, 0, 0, 0); setCursor(d); setOpenDay(null); }} className="ml-1 shrink-0 rounded-xl px-3 py-2 text-[12.5px] font-bold ring-1 ring-white/10" style={{ background: "rgba(255,255,255,0.05)", color: "var(--color-fog-200)" }}>Today</button>
      </div>
      )}
      <div className="flex shrink-0 items-center gap-1 rounded-full p-1" style={{ background: "rgba(255,255,255,0.06)" }}>
        {(["month", "agenda"] as const).map((v) => (
          <button key={v} onClick={() => setView(v)} className="rounded-full px-3.5 py-1.5 text-[12px] font-bold capitalize transition" style={view === v ? { background: "linear-gradient(135deg,#8b6cff,#d16bff)", color: "#fff", boxShadow: "0 8px 18px -8px rgba(139,108,255,0.85)" } : { color: "var(--color-fog-400,#9a9ab0)" }}>{v}</button>
        ))}
      </div>
    </div>
  );

  if (view === "agenda") {
    const dated = [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b));
    return (
      <div>
        {Header}
        {dated.length === 0 ? <CalEmpty /> : (
          <div className="flex flex-col gap-6">
            {dated.map(([date, rows]) => (
              <div key={date}>
                <div className="mb-2.5 flex items-baseline gap-3">
                  <h3 className="font-display text-[15px] font-bold" style={{ color: ACCENT }}>{new Date(date + "T00:00:00").toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" })}</h3>
                  <span className="text-[12px]" style={{ color: "var(--color-fog-500)" }}>{rows.length} release{rows.length > 1 ? "s" : ""}</span>
                </div>
                <div className="flex flex-col gap-2.5">{rows.map((r, i) => <CalRow key={i} r={r} nav={nav} pending={pending} toggleMonitor={toggleMonitor} getting={getting} download={download} />)}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div>
      {Header}
      <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
          <div key={d} className="pb-1 text-center text-[11px] font-bold uppercase tracking-wide" style={{ color: "var(--color-fog-600,#6a6a80)" }}><span className="sm:hidden">{d[0]}</span><span className="hidden sm:inline">{d}</span></div>
        ))}
        {days.map((d) => {
          const iso = isoOf(d);
          const inMonth = d.getMonth() === cursor.getMonth();
          const isToday = iso === todayIso;
          const rows = byDay.get(iso) ?? [];
          return (
            <button key={iso} onClick={() => rows.length && setOpenDay(iso)} disabled={!rows.length}
              className="flex min-h-[64px] flex-col gap-1 rounded-xl p-1.5 text-left transition sm:min-h-[104px] sm:p-2"
              style={{ background: isToday ? "linear-gradient(180deg, rgba(139,108,255,0.28), rgba(139,108,255,0.08))" : inMonth ? "rgba(255,255,255,0.035)" : "rgba(255,255,255,0.012)", border: isToday ? `1px solid ${ACCENT}99` : "1px solid rgba(255,255,255,0.055)", boxShadow: isToday ? "0 10px 26px -12px rgba(139,108,255,0.8)" : undefined, cursor: rows.length ? "pointer" : "default" }}>
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-bold tabular-nums" style={{ color: isToday ? ACCENT : inMonth ? "var(--color-fog-200)" : "var(--color-fog-700)" }}>{d.getDate()}</span>
                {rows.length ? <span className="rounded-full px-1.5 text-[9.5px] font-bold" style={{ background: `${ACCENT}26`, color: ACCENT }}>{rows.length}</span> : null}
              </div>
              <div className="hidden min-h-0 flex-1 flex-col gap-1 overflow-hidden sm:flex">
                {rows.slice(0, 2).map((r, i) => (
                  <div key={i} className="flex items-center gap-1.5 rounded-md px-1 py-0.5" style={{ background: "rgba(0,0,0,0.35)" }}>
                    {r.poster ? <Img src={r.poster} alt="" className="h-6 w-4 shrink-0 rounded object-cover" /> : null}
                    <span className="min-w-0 flex-1 truncate text-[10.5px] font-semibold" style={{ color: "var(--color-fog-200)" }}>{r.title}</span>
                    {r.hasFile || (r.out && !r.hasFile) ? <span className="h-1.5 w-1.5 shrink-0 rounded-full" title={r.hasFile ? "In library" : r.queued ? "Downloading" : "Missing"} style={{ background: r.hasFile ? GREEN : r.queued ? ACCENT : AMBER }} /> : null}
                  </div>
                ))}
                {rows.length > 2 ? <span className="pl-1 text-[10px] font-bold" style={{ color: "var(--color-fog-500)" }}>+{rows.length - 2} more</span> : null}
              </div>
              {/* mobile: coloured dots */}
              <div className="mt-auto flex gap-0.5 sm:hidden">{rows.slice(0, 4).map((r, i) => <span key={i} className="h-1.5 w-1.5 rounded-full" style={{ background: toneColor(r.tone) }} />)}</div>
            </button>
          );
        })}
      </div>
      {!items.length ? <div className="mt-4"><CalEmpty /></div> : null}

      {openDay ? (() => {
        const dayRows = byDay.get(openDay) ?? [];
        // Portal to <body>: Studio's glass panels use backdrop-filter, which makes a nested
        // position:fixed resolve against the panel (not the viewport) on iOS — the sheet gets
        // clipped and won't scroll. Rendering at the body root fixes the scroll.
        return createPortal(
          <div className="fixed inset-0 z-[90] flex items-end justify-center sm:items-center sm:p-4" onClick={() => setOpenDay(null)} style={{ background: "var(--glass-scrim)", backdropFilter: "blur(8px)" }}>
            <div onClick={(e) => e.stopPropagation()} className="flex max-h-[84vh] w-full flex-col overflow-hidden rounded-t-[26px] ring-1 ring-white/12 sm:max-h-[80vh] sm:max-w-[580px] sm:rounded-[26px]"
              style={{ background: "var(--glass-sheet)", backdropFilter: "var(--glass-blur)", WebkitBackdropFilter: "var(--glass-blur)", boxShadow: "0 -20px 70px -20px rgba(0,0,0,0.9)" }}>
              <div className="pt-2.5 sm:hidden"><div className="mx-auto h-1 w-10 rounded-full" style={{ background: "rgba(255,255,255,0.22)" }} /></div>
              <div className="flex items-center justify-between gap-3 px-5 pb-3 pt-3.5">
                <div>
                  <h3 className="font-display text-[17px] font-bold leading-tight">{new Date(openDay + "T00:00:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}</h3>
                  <div className="mt-0.5 text-[12px] font-semibold" style={{ color: "var(--color-fog-500)" }}>{dayRows.length} release{dayRows.length === 1 ? "" : "s"}</div>
                </div>
                <button onClick={() => setOpenDay(null)} aria-label="Close" className="grid h-9 w-9 shrink-0 place-items-center rounded-full ring-1 ring-white/10" style={{ background: "rgba(255,255,255,0.08)" }}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3"><path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" /></svg></button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-[calc(env(safe-area-inset-bottom)+18px)]" style={{ WebkitOverflowScrolling: "touch" }}>
                <div className="flex flex-col gap-2.5">{dayRows.map((r, i) => <CalRow key={i} r={r} nav={nav} pending={pending} toggleMonitor={toggleMonitor} getting={getting} download={download} />)}</div>
              </div>
            </div>
          </div>,
          document.body
        );
      })() : null}
    </div>
  );
}

const CalEmpty = () => <div className="grid place-items-center rounded-2xl py-16 text-center ring-1 ring-white/[0.07]" style={{ background: "rgba(255,255,255,0.02)" }}><div className="text-[15px] font-bold">Nothing releasing here</div><div className="mt-1 text-[13px]" style={{ color: "var(--color-fog-500)" }}>Upcoming episodes and releases from Radarr + Sonarr show up on their dates.</div></div>;

function CalRow({ r, nav, pending, toggleMonitor, getting, download }: { r: CalItem; nav: ReturnType<typeof useNavigate>; pending: number | null; toggleMonitor: (r: CalItem) => void; getting: Set<string>; download: (r: CalItem) => void }) {
  const c = toneColor(r.tone);
  const asked = getting.has(`${r.arr}:${r.kind}:${r.monitorId}`);
  // Already out: say whether it is here, and offer the download when it is not.
  const state = r.hasFile ? "have" : r.queued ? "queued" : r.out ? "missing" : "soon";
  const clickable = !!r.rk;
  const mon = !!r.monitored;
  return (
    <div className="flex items-center gap-4 rounded-2xl p-3 ring-1 ring-white/[0.07]" style={{ background: "linear-gradient(180deg, rgba(255,255,255,0.045), rgba(255,255,255,0.02))" }}>
      <button onClick={() => clickable && nav(`/title/${r.rk}`)} disabled={!clickable} className={`flex min-w-0 flex-1 items-center gap-4 text-left ${clickable ? "cursor-pointer" : "cursor-default"}`}>
        {r.poster ? <Img src={r.poster} alt="" className="h-16 w-11 shrink-0 rounded-lg object-cover ring-1 ring-white/10" /> : <div className="h-16 w-11 shrink-0 rounded-lg ring-1 ring-white/10" style={{ background: "rgba(255,255,255,0.05)" }} />}
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14.5px] font-bold">{r.title}</div>
          <div className="truncate text-[12.5px]" style={{ color: "var(--color-fog-500)" }}>{r.sub}</div>
          <div className="mt-0.5 truncate text-[11px] font-semibold" style={{ color: clickable ? ACCENT : "var(--color-fog-700)" }}>{clickable ? "View details ›" : "Not in your library yet"}</div>
        </div>
      </button>
      <div className="flex shrink-0 flex-col items-end gap-1.5">
        <span className="rounded-full px-2.5 py-1 text-[11px] font-bold" style={{ background: `${c}1e`, color: c }}>{r.tag}</span>
        {state === "have" ? (
          <span className="mt-0.5 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold" style={{ background: `${GREEN}1e`, color: GREEN }}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"><path d="m5 12 5 5 9-11" strokeLinecap="round" strokeLinejoin="round" /></svg>In library
          </span>
        ) : state === "queued" ? (
          <span className="mt-0.5 rounded-full px-2.5 py-1 text-[11px] font-bold" style={{ background: `${ACCENT}26`, color: ACCENT }}>Downloading</span>
        ) : state === "missing" && r.monitorId != null ? (
          <button onClick={() => download(r)} disabled={asked} className="mt-0.5 inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-[11.5px] font-bold text-black transition active:scale-95 disabled:opacity-60" style={{ background: "#fff" }}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6"><path d="M12 4v11m0 0-4-4m4 4 4-4M5 20h14" strokeLinecap="round" strokeLinejoin="round" /></svg>
            {asked ? "Searching…" : "Download"}
          </button>
        ) : r.monitorId != null ? (
          <button onClick={() => toggleMonitor(r)} disabled={pending === r.monitorId}
            className={`mt-0.5 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold transition active:scale-95 disabled:opacity-50 ${mon ? "" : "ring-1 ring-white/15"}`}
            style={mon ? { background: `${GREEN}1e`, color: GREEN } : { color: "var(--color-fog-300)" }}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill={mon ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2"><path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1Z" strokeLinejoin="round" /></svg>
            {pending === r.monitorId ? "…" : mon ? "Monitored" : "Monitor"}
          </button>
        ) : null}
      </div>
    </div>
  );
}

function LibraryHealth({ h }: { h?: StudioHealth }) {
  const nav = useNavigate();
  const [open, setOpen] = useState<string | null>(null);
  const tiles = [
    { label: "Movies", value: h?.movies, color: ACCENT }, { label: "Series", value: h?.shows, color: "#d16bff" },
    { label: "Kids", value: h?.kids, color: GREEN }, { label: "Universes", value: h?.universes, color: AMBER },
  ];
  const checks = h?.checks;
  return (
    <>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {tiles.map((t) => (
          <Glass key={t.label} className="relative overflow-hidden">
            <div className="pointer-events-none absolute -right-6 -top-6 h-20 w-20 rounded-full" style={{ background: t.color, opacity: 0.18, filter: "blur(24px)" }} />
            <div className="text-[11.5px] font-semibold" style={{ color: "var(--color-fog-500)" }}>{t.label}</div>
            <div className="mt-1.5 text-[24px] font-extrabold leading-none tracking-tight">{t.value?.toLocaleString() ?? "—"}</div>
            <div className="mt-1.5 text-[11.5px]" style={{ color: "var(--color-fog-500)" }}>in library</div>
          </Glass>
        ))}
      </div>
      <Glass className="mt-4">
        <h2 className="mb-3 font-display text-[16px] font-bold">Health checks</h2>
        {!checks ? (
          <div className="flex flex-col gap-2">{[0, 1, 2, 3, 4].map((i) => <div key={i} className="skeleton h-11 rounded-xl" />)}</div>
        ) : (
          <div className="flex flex-col">
            {checks.map((c) => {
              const isOpen = open === c.id;
              return (
                <div key={c.id} className="border-t border-white/[0.05] first:border-0">
                  <button disabled={c.ok || !c.items.length} onClick={() => setOpen(isOpen ? null : c.id)} aria-expanded={isOpen}
                    className="flex w-full items-center gap-3 py-3 text-left">
                    <Dot color={c.ok ? GREEN : AMBER} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13.5px] font-bold">{c.label}</span>
                      <span className="mt-0.5 block text-[12.5px] leading-snug" style={{ color: "var(--color-fog-500)" }}>{c.note}</span>
                    </span>
                    {c.ok ? <span className="shrink-0 text-[11.5px] font-bold" style={{ color: GREEN }}>OK</span>
                      : c.items.length ? <span className="shrink-0 rounded-full px-2.5 py-1 text-[11.5px] font-bold" style={{ background: `${ACCENT}22`, color: ACCENT }}>{isOpen ? "Hide" : "Show"}</span> : null}
                  </button>
                  {isOpen ? (
                    <ul className="fade-in mb-3 max-h-[280px] overflow-y-auto rounded-xl" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.06)" }}>
                      {c.items.map((it, i) => (
                        <li key={i} className="border-t border-white/[0.04] first:border-0">
                          {it.rk ? (
                            <button onClick={() => nav(`/title/${it.rk}`)} className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left text-[13px] font-semibold transition hover:bg-white/5">
                              <span className="min-w-0 break-words">{it.name}</span>
                              <span className="shrink-0 text-[11.5px] font-bold" style={{ color: ACCENT }}>Open</span>
                            </button>
                          ) : <div className="break-all px-3.5 py-2.5 text-[13px] font-medium">{it.name}</div>}
                        </li>
                      ))}
                      {c.count > c.items.length ? <li className="px-3.5 py-2.5 text-[12px]" style={{ color: "var(--color-fog-500)" }}>and {c.count - c.items.length} more</li> : null}
                    </ul>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </Glass>
    </>
  );
}

/* "3 hr ago" for a request's timestamp. */
function sinceLabel(iso?: string | null): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const min = Math.max(0, Math.round((Date.now() - t) / 60_000));
  if (min < 2) return "just now";
  if (min < 60) return `${min} min ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr} hr ago`;
  const days = Math.round(hr / 24);
  if (days === 1) return "yesterday";
  if (days < 14) return `${days} days ago`;
  return new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

const pendingOf = (reqs?: { items: RequestItem[] }) => (reqs?.items ?? []).filter((r) => r.pending && r.id != null);

/* Answering a request, shared by every place one shows up. Approve sends it on to Radarr or
   Sonarr (through Jellyseerr when the request was mirrored there), retry sends a failed one
   again, and delete drops it from the book entirely. */
type ReqAction = "approve" | "decline" | "delete" | "retry";
function useRequestActions() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState<number | null>(null);
  const [done, setDone] = useState<Record<number, ReqAction>>({});
  const [failed, setFailed] = useState<number | null>(null);
  const [why, setWhy] = useState("");
  const act = async (id: number, action: ReqAction) => {
    if (busy != null) return;
    setBusy(id);
    setFailed(null);
    const r = await api.requestDecide(id, action).catch(() => ({ ok: false, error: "" }));
    setBusy(null);
    if (r.ok) {
      setDone((d) => ({ ...d, [id]: action }));
      setTimeout(() => {
        qc.invalidateQueries({ queryKey: ["studio-requests"] });
        qc.invalidateQueries({ queryKey: ["requests"] });
      }, 1200);
    } else {
      setFailed(id);
      setWhy((r as { error?: string }).error || "");
    }
  };
  return { busy, done, failed, why, act };
}
type RequestActions = ReturnType<typeof useRequestActions>;

const REQ_BTN = "inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl px-4 text-[13px] font-bold transition hover:brightness-110 disabled:opacity-40 @md:flex-none";
const REQ_QUIET = { background: "rgba(255,255,255,0.07)", color: "var(--color-fog-100)", boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.10)" } as const;
const Spin = () => <svg className="animate-spin" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6"><path d="M12 3a9 9 0 1 0 9 9" strokeLinecap="round" /></svg>;

/* One request waiting for a decision: what it is, who asked, and the two answers. The buttons sit
   beside the title when there is room and drop underneath, full width, on a phone. Decline asks
   once more, because the person who asked is told straight away. */
function PendingRequest({ r, ra }: { r: RequestItem; ra: RequestActions }) {
  const id = r.id!;
  const [confirm, setConfirm] = useState(false);
  const [sent, setSent] = useState<"approve" | "decline" | null>(null);
  const d = ra.done[id];
  const busy = ra.busy === id;
  const kind = r.type === "tv" ? (r.seasons ? `Series · ${r.seasons} ${r.seasons === 1 ? "season" : "seasons"}` : "Series") : "Movie";
  const when = sinceLabel(r.created);
  const send = (action: "approve" | "decline") => { setConfirm(false); setSent(action); ra.act(id, action); };
  return (
    <div className="@container">
      <div className="flex flex-col gap-3 @md:flex-row @md:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          {r.poster ? <Img src={r.poster} alt="" className="h-[66px] w-11 shrink-0 rounded-lg object-cover ring-1 ring-white/10" /> : <div className="h-[66px] w-11 shrink-0 rounded-lg ring-1 ring-white/10" style={{ background: "rgba(255,255,255,0.05)" }} />}
          <div className="min-w-0 flex-1">
            <div className="truncate text-[14px] font-bold" style={{ color: "var(--color-fog-100)" }}>{r.title} {r.year ? <span className="font-medium" style={{ color: "var(--color-fog-500)" }}>{r.year}</span> : null}</div>
            <div className="truncate text-[12.5px]" style={{ color: "var(--color-fog-500)" }}>{kind}{r.is4k ? " · 4K" : ""}</div>
            <div className="truncate text-[12.5px]" style={{ color: "var(--color-fog-500)" }}>Requested by {r.by}{when ? ` · ${when}` : ""}</div>
          </div>
        </div>
        {d ? (
          <div className="flex h-10 shrink-0 items-center text-[13px] font-bold" style={{ color: d === "approve" ? GREEN : "var(--color-fog-400,#9a9ab0)" }}>{d === "approve" ? "Approved. Looking for it now." : "Declined."}</div>
        ) : confirm ? (
          <div className="flex shrink-0 gap-2">
            <button onClick={() => setConfirm(false)} className={REQ_BTN} style={REQ_QUIET}>Keep it</button>
            <button onClick={() => send("decline")} disabled={ra.busy != null} className={REQ_BTN} style={{ background: RED, color: "#fff" }}>Decline request</button>
          </div>
        ) : (
          <div className="flex shrink-0 gap-2">
            <button onClick={() => setConfirm(true)} disabled={ra.busy != null} className={REQ_BTN} style={REQ_QUIET}>{busy && sent === "decline" ? <Spin /> : null}Decline</button>
            <button onClick={() => send("approve")} disabled={ra.busy != null} className={REQ_BTN} style={{ background: GREEN, color: "#06281c" }}>
              {busy && sent === "approve" ? <Spin /> : <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8"><path d="M20 6 9 17l-5-5" strokeLinecap="round" strokeLinejoin="round" /></svg>}
              Approve
            </button>
          </div>
        )}
      </div>
      {ra.failed === id ? <div className="mt-2 text-[12.5px] font-semibold" style={{ color: RED }}>That didn’t go through{ra.why ? `: ${ra.why}` : ""}. Try again, or check Radarr/Sonarr.</div> : null}
    </div>
  );
}

/* ── The requests console ──────────────────────────────────────────────────
   Everything anyone in the house has ever asked for, in one book: what state it's in, who
   asked, and the answers you can give it. The waiting ones come first and never scroll away.
   Requests raised here are mirrored to Jellyseerr and back, so this stays true even when
   someone asks over there instead. */

const REQ_STATES: { v: string; label: string; color: string }[] = [
  { v: "pending", label: "Waiting for you", color: AMBER },
  { v: "approved", label: "Approved — downloading", color: "#d16bff" },
  { v: "available", label: "Ready to watch", color: GREEN },
  { v: "declined", label: "Turned down", color: "var(--color-fog-500)" },
  { v: "failed", label: "Couldn’t be sent", color: RED },
];
const reqState = (s: string) => REQ_STATES.find((x) => x.v === s);

function ReqPill({ label, n, color, on, onClick }: { label: string; n: number; color: string; on: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} className="rounded-2xl p-3 text-left ring-1 transition"
            style={{ background: on ? `${color}1c` : "rgba(255,255,255,0.025)", boxShadow: `inset 0 0 0 1px ${on ? color : "rgba(255,255,255,0.07)"}` }}>
      <div className="font-display text-[22px] font-extrabold leading-none tabular-nums" style={{ color: n ? color : "var(--color-fog-500)" }}>{n}</div>
      <div className="mt-1 text-[11.5px] font-bold" style={{ color: "var(--color-fog-400,#9a9ab0)" }}>{label}</div>
    </button>
  );
}

/* One line of the book. Which answers are offered depends on where the request stands: a
   waiting one can be approved or turned down, a failed one can be sent again, and anything
   settled can be dropped from the book. */
function ReqRow({ r, ra }: { r: RequestRow; ra: RequestActions }) {
  const [confirm, setConfirm] = useState<"decline" | "delete" | null>(null);
  const st = reqState(r.status);
  const d = ra.done[r.id];
  const busy = ra.busy === r.id;
  const seasons = r.seasons.length
    ? r.seasons.length > 3 ? `${r.seasons.length} seasons` : `Season${r.seasons.length > 1 ? "s" : ""} ${r.seasons.join(", ")}`
    : r.kind === "tv" ? "Every season" : "";
  const Btn = ({ label, color, bg, onClick }: { label: string; color: string; bg: string; onClick: () => void }) => (
    <button onClick={onClick} disabled={ra.busy != null}
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl px-3.5 text-[12.5px] font-bold transition hover:brightness-110 disabled:opacity-40"
            style={{ background: bg, color }}>{busy ? <Spin /> : null}{label}</button>
  );
  return (
    <div className="flex flex-col gap-3 py-3 @md:flex-row @md:items-center">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        {r.poster
          ? <Img src={r.poster} alt="" loading="lazy" className="h-[66px] w-11 shrink-0 rounded-lg object-cover ring-1 ring-white/10" />
          : <div className="h-[66px] w-11 shrink-0 rounded-lg ring-1 ring-white/10" style={{ background: "rgba(255,255,255,0.05)" }} />}
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14px] font-bold">{r.title}{r.year ? <span className="font-medium" style={{ color: "var(--color-fog-500)" }}> {r.year}</span> : null}</div>
          <div className="truncate text-[12.5px]" style={{ color: "var(--color-fog-500)" }}>
            {r.kind === "tv" ? "Series" : "Film"}{r.is4k ? " · 4K" : ""}{seasons ? ` · ${seasons}` : ""} · {r.by} · {r.ago}
          </div>
          <div className="truncate text-[12.5px] font-semibold" style={{ color: st?.color || "var(--color-fog-500)" }}>
            {st?.label || r.status}
            {r.note ? <span className="font-normal" style={{ color: "var(--color-fog-500)" }}> — {r.note}</span> : null}
            {r.decidedBy && r.status !== "pending" ? <span className="font-normal" style={{ color: "var(--color-fog-600,#6a6a80)" }}> · by {r.decidedBy}</span> : null}
          </div>
        </div>
      </div>

      {d ? (
        <div className="flex h-9 shrink-0 items-center text-[12.5px] font-bold" style={{ color: d === "approve" || d === "retry" ? GREEN : "var(--color-fog-400,#9a9ab0)" }}>
          {d === "approve" ? "Approved. Looking for it now." : d === "retry" ? "Sent again." : d === "delete" ? "Removed." : "Turned down."}
        </div>
      ) : confirm ? (
        <div className="flex shrink-0 gap-2">
          <button onClick={() => setConfirm(null)} className="inline-flex h-9 items-center rounded-xl px-3.5 text-[12.5px] font-bold" style={REQ_QUIET}>Keep it</button>
          <Btn label={confirm === "decline" ? "Turn it down" : "Remove it"} color="#fff" bg={RED} onClick={() => { const a = confirm; setConfirm(null); ra.act(r.id, a); }} />
        </div>
      ) : (
        <div className="flex shrink-0 flex-wrap gap-2">
          {r.status === "pending" ? (
            <>
              <button onClick={() => setConfirm("decline")} disabled={ra.busy != null} className="inline-flex h-9 items-center rounded-xl px-3.5 text-[12.5px] font-bold disabled:opacity-40" style={REQ_QUIET}>Decline</button>
              <Btn label="Approve" color="#06281c" bg={GREEN} onClick={() => ra.act(r.id, "approve")} />
            </>
          ) : r.status === "failed" ? (
            <Btn label="Send it again" color="#fff" bg={ACCENT} onClick={() => ra.act(r.id, "retry")} />
          ) : r.status === "available" && r.rk ? (
            <Link to={`/title/${r.rk}`} className="inline-flex h-9 items-center rounded-xl px-3.5 text-[12.5px] font-bold" style={{ background: `${GREEN}1e`, color: GREEN }}>Watch it</Link>
          ) : null}
          {r.status !== "pending" ? (
            <button onClick={() => setConfirm("delete")} disabled={ra.busy != null} aria-label="Remove from the book"
                    className="grid h-9 w-9 place-items-center rounded-xl disabled:opacity-40" style={REQ_QUIET}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M4 7h16M9 7V5h6v2M7 7l1 13h8l1-13" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
          ) : null}
        </div>
      )}
      {ra.failed === r.id ? <div className="text-[12.5px] font-semibold" style={{ color: RED }}>Didn’t go through{ra.why ? `: ${ra.why}` : ""}.</div> : null}
    </div>
  );
}

function RequestsConsole() {
  const ra = useRequestActions();
  const [status, setStatus] = useState("");
  const [kind, setKind] = useState("");
  const [who, setWho] = useState("");
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(40);
  const { data, isLoading } = useQuery({
    queryKey: ["requests", "studio", status, kind, who, q, limit],
    queryFn: () => api.requests({ status: status || undefined, kind: kind || undefined, user: who || undefined, q: q || undefined, limit }),
    refetchInterval: 45_000,
  });
  const { data: people } = useQuery({ queryKey: ["requests-people"], queryFn: api.requestsPeople, staleTime: 120_000 });
  const counts = data?.counts || {};
  const items = data?.items || [];
  const sel = (v: string, on: (s: string) => void, opts: { v: string; l: string }[], ph: string) => (
    <select value={v} onChange={(e) => on(e.target.value)}
            className="rounded-xl px-3 py-2 text-[12.5px] font-bold outline-none"
            style={{ background: "rgba(255,255,255,0.06)", color: v ? "#fff" : "var(--color-fog-400,#9a9ab0)", boxShadow: `inset 0 0 0 1px ${v ? ACCENT : "rgba(255,255,255,0.09)"}` }}>
      <option value="">{ph}</option>
      {opts.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
    </select>
  );
  return (
    <div className="@container">
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
        {REQ_STATES.map((s) => (
          <ReqPill key={s.v} label={s.label} n={counts[s.v] || 0} color={s.color.startsWith("#") ? s.color : "#9a9ab0"}
                   on={status === s.v} onClick={() => setStatus(status === s.v ? "" : s.v)} />
        ))}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {sel(status, setStatus, REQ_STATES.map((s) => ({ v: s.v, l: s.label })).concat([{ v: "open", l: "Anything still live" }]), "Any state")}
        {sel(kind, setKind, [{ v: "movie", l: "Films" }, { v: "tv", l: "Series" }], "Films and series")}
        {sel(who, setWho, (people?.items || []).map((p) => ({ v: p.user, l: `${p.user} (${p.total})` })), "Everyone")}
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a title…" aria-label="Find a request"
               className="min-w-[160px] flex-1 rounded-xl px-3 py-2 text-[12.5px] font-semibold outline-none"
               style={{ background: "rgba(255,255,255,0.06)", color: "#fff", boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.09)" }} />
        {(status || kind || who || q) ? (
          <button onClick={() => { setStatus(""); setKind(""); setWho(""); setQ(""); }} className="rounded-xl px-3 py-2 text-[12.5px] font-bold" style={{ color: "#d16bff" }}>Clear</button>
        ) : null}
      </div>

      <Glass className="mt-4">
        {isLoading ? (
          <div className="py-12 text-center text-[13px]" style={{ color: "var(--color-fog-500)" }}>Reading the book…</div>
        ) : items.length ? (
          <>
            <div className="flex flex-col divide-y divide-white/[0.06]">
              {items.map((r) => <ReqRow key={r.id} r={r} ra={ra} />)}
            </div>
            {data && data.total > items.length ? (
              <button onClick={() => setLimit((n) => n + 40)} className="mt-3 w-full rounded-xl py-2.5 text-[12.5px] font-bold" style={REQ_QUIET}>
                Show more ({data.total - items.length} left)
              </button>
            ) : null}
          </>
        ) : (
          <div className="py-12 text-center">
            <div className="text-[14px] font-bold">Nothing here</div>
            <div className="mt-1 text-[12.5px]" style={{ color: "var(--color-fog-500)" }}>
              {status || kind || who || q ? "No request matches those filters." : "Nobody has asked for anything yet."}
            </div>
          </div>
        )}
      </Glass>

      {people?.items?.length ? (
        <Glass className="mt-4">
          <div className="mb-3 flex items-baseline justify-between">
            <h2 className="font-display text-[16px] font-bold">Who’s asking</h2>
            {people.limit ? <span className="text-[12px]" style={{ color: "var(--color-fog-500)" }}>{people.limit} a month each</span> : null}
          </div>
          <div className="flex flex-col">
            {people.items.map((p) => (
              <button key={p.user} onClick={() => setWho(who === p.user ? "" : p.user)}
                      className="flex items-center gap-3 border-t border-white/[0.06] py-2.5 text-left first:border-0">
                <WAvatar name={p.user} size={30} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13.5px] font-bold">{p.user}</div>
                  <div className="text-[11.5px]" style={{ color: "var(--color-fog-500)" }}>
                    {p.pending ? `${p.pending} waiting · ` : ""}{p.available} on the shelf{p.declined ? ` · ${p.declined} turned down` : ""}
                  </div>
                </div>
                <div className="font-display text-[15px] font-extrabold tabular-nums">{p.total}</div>
              </button>
            ))}
          </div>
        </Glass>
      ) : null}
    </div>
  );
}

// deterministic gradient avatar for a watcher (mirrors the mockup)
function WAvatar({ name, size = 26 }: { name: string; size?: number }) {
  const initial = (name?.trim()?.[0] || "?").toUpperCase();
  let h = 0; for (const c of name || "?") h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const pals = [["#8b6cff", "#d16bff"], ["#38d39f", "#2bb3d6"], ["#f2994a", "#f2c14e"], ["#ff5d6c", "#d16bff"], ["#5b8def", "#8b6cff"], ["#e26bd1", "#8b6cff"]];
  const [a, b] = pals[h % pals.length];
  return <span className="grid shrink-0 place-items-center rounded-full font-bold text-white" style={{ width: size, height: size, fontSize: size * 0.42, background: `linear-gradient(135deg, ${a}, ${b})` }}>{initial}</span>;
}

// Statistics — Tautulli-grade watch analytics (period tiles, daily-plays chart, by-library,
// top users, most-popular) computed from Plex history.
const STAT_PERIODS = [{ v: "24h", label: "24h" }, { v: "7d", label: "7d" }, { v: "30d", label: "30d" }, { v: "90d", label: "90d" }, { v: "1y", label: "1y" }, { v: "all", label: "All" }];
function StatCard({ k, v, sub, c }: { k: string; v: string; sub?: string; c: string }) {
  return (
    <div className="relative overflow-hidden rounded-2xl p-4 ring-1 ring-white/[0.07]" style={{ background: "var(--glass-panel)" }}>
      <div className="pointer-events-none absolute inset-x-4 top-0 h-px" style={{ background: "linear-gradient(90deg,transparent,rgba(255,255,255,0.16),transparent)" }} />
      <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.06em]" style={{ color: "var(--color-fog-500)" }}><span className="h-2 w-2 rounded-full" style={{ background: c }} />{k}</div>
      <div className="mt-1.5 font-display text-[26px] font-extrabold leading-none tracking-tight tabular-nums">{v}</div>
      {sub ? <div className="mt-1 text-[11.5px] font-semibold" style={{ color: "var(--color-fog-500)" }}>{sub}</div> : null}
    </div>
  );
}
/* A horizontal bar list — platforms, devices, how each stream was delivered. One scale across
   the whole list, so the bars are comparable and every row is labelled with its own number. */
function BarList({ title, rows, note, color }: {
  title: string; note?: string; color: string;
  rows?: { name: string; plays: number; hours: number }[];
}) {
  const items = (rows ?? []).slice(0, 8);
  const max = Math.max(1, ...items.map((r) => r.plays));
  return (
    <div className="rounded-2xl p-4 ring-1 ring-white/[0.07]" style={{ background: "rgba(255,255,255,0.025)" }}>
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <span className="text-[13px] font-bold">{title}</span>
        {note ? <span className="text-[11.5px]" style={{ color: "var(--color-fog-600,#6a6a80)" }}>{note}</span> : null}
      </div>
      {items.length ? (
        <div className="flex flex-col gap-2.5">
          {items.map((r) => (
            <div key={r.name} className="grid grid-cols-[96px_1fr_auto] items-center gap-2.5 text-[12.5px]">
              <span className="truncate font-semibold" title={r.name} style={{ color: "var(--color-fog-200)" }}>{r.name}</span>
              <div className="h-2.5 overflow-hidden rounded-full" style={{ background: "rgba(255,255,255,0.08)" }}>
                <div className="h-full rounded-full" style={{ width: `${(r.plays / max) * 100}%`, background: `linear-gradient(90deg,${color},#8b6cff)` }} />
              </div>
              <span className="text-right font-bold tabular-nums">{r.plays.toLocaleString()}</span>
            </div>
          ))}
        </div>
      ) : <div className="text-[12.5px]" style={{ color: "var(--color-fog-500)" }}>Nothing recorded yet.</div>}
    </div>
  );
}

/* The play record itself, newest first — who watched what, on what, and for how long. A play
   imported from Plex's own history never recorded a duration, so its time is an estimate and
   is marked as one rather than passed off as measured. */
function PlayHistory({ user, period }: { user?: string; period: string }) {
  const [page, setPage] = useState(0);
  const per = 25;
  useEffect(() => { setPage(0); }, [user, period]);
  const { data, isFetching } = useQuery({
    queryKey: ["studio-plays", user, period, page],
    queryFn: () => api.studioPlays({ user, period, limit: per, offset: page * per }),
    staleTime: 30_000,
  });
  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / per));
  return (
    <div className="mt-4 rounded-2xl p-4 ring-1 ring-white/[0.07]" style={{ background: "rgba(255,255,255,0.025)" }}>
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <span className="text-[13px] font-bold">Every play{user ? ` by ${user}` : ""}</span>
        <span className="text-[11.5px]" style={{ color: "var(--color-fog-600,#6a6a80)" }}>{total.toLocaleString()} on record</span>
      </div>
      {items.length ? (
        <>
          <div className="-mx-1 overflow-x-auto">
            <table className="w-full min-w-[620px] border-collapse text-left text-[12.5px]">
              <thead>
                <tr style={{ color: "var(--color-fog-600,#6a6a80)" }}>
                  {["Watched", "Who", "What", "Where", "How", "Time"].map((h) => (
                    <th key={h} className="px-1 pb-2 text-[11px] font-bold uppercase tracking-[0.06em]">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {items.map((p) => (
                  <tr key={p.id} className="border-t border-white/[0.06]">
                    <td className="px-1 py-2 whitespace-nowrap" style={{ color: "var(--color-fog-500)" }}>{p.ago}</td>
                    <td className="px-1 py-2"><div className="flex items-center gap-2"><WAvatar name={p.user} size={20} /><span className="truncate font-semibold">{p.user}</span></div></td>
                    <td className="max-w-[240px] px-1 py-2">
                      {p.rk ? <Link to={`/title/${p.rk}`} className="truncate font-semibold hover:underline">{p.title}</Link> : <span className="truncate font-semibold">{p.title}</span>}
                      {p.sub ? <div className="truncate text-[11.5px]" style={{ color: "var(--color-fog-500)" }}>{p.sub}</div> : null}
                    </td>
                    <td className="px-1 py-2" style={{ color: "var(--color-fog-500)" }}>
                      <div className="truncate">{p.platform || "—"}</div>
                      {p.device && p.device !== p.platform ? <div className="truncate text-[11px]" style={{ color: "var(--color-fog-600,#6a6a80)" }}>{p.device}</div> : null}
                    </td>
                    <td className="px-1 py-2 whitespace-nowrap">
                      {p.decision ? (
                        <span className="rounded-md px-1.5 py-0.5 text-[11px] font-bold"
                              style={p.decision === "directplay"
                                ? { background: `${GREEN}1e`, color: GREEN }
                                : { background: `${AMBER}1e`, color: AMBER }}>
                          {p.decision === "directplay" ? "Direct" : p.decision === "copy" ? "Remux" : "Transcode"}
                        </span>
                      ) : <span style={{ color: "var(--color-fog-600,#6a6a80)" }}>—</span>}
                      {p.quality ? <div className="truncate text-[11px]" style={{ color: "var(--color-fog-600,#6a6a80)" }}>{p.quality}</div> : null}
                    </td>
                    <td className="px-1 py-2 whitespace-nowrap tabular-nums">
                      {p.minutes ? `${p.minutes} min` : "—"}
                      {!p.measured ? <span className="ml-1 text-[10.5px]" style={{ color: "var(--color-fog-600,#6a6a80)" }} title="Imported from Plex, which never recorded how long this play ran">est.</span> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {pages > 1 ? (
            <div className="mt-3 flex items-center justify-between text-[12.5px]">
              <button onClick={() => setPage((n) => Math.max(0, n - 1))} disabled={page === 0 || isFetching}
                      className="rounded-xl px-3 py-1.5 font-bold disabled:opacity-35" style={REQ_QUIET}>Newer</button>
              <span style={{ color: "var(--color-fog-500)" }}>Page {page + 1} of {pages.toLocaleString()}</span>
              <button onClick={() => setPage((n) => Math.min(pages - 1, n + 1))} disabled={page >= pages - 1 || isFetching}
                      className="rounded-xl px-3 py-1.5 font-bold disabled:opacity-35" style={REQ_QUIET}>Older</button>
            </div>
          ) : null}
        </>
      ) : <div className="py-8 text-center text-[12.5px]" style={{ color: "var(--color-fog-500)" }}>No plays in this range.</div>}
    </div>
  );
}

function StatsPanel() {
  const plexSet = usePlex();
  const [period, setPeriod] = useState("30d");
  const [user, setUser] = useState("");          // drill into one person
  const [showAll, setShowAll] = useState(false); // the full play record
  const qc = useQueryClient();
  const [importing, setImporting] = useState(false);
  const { data } = useQuery({
    queryKey: ["studio-stats", period, user],
    queryFn: () => api.studioStats(period, user || undefined),
    refetchInterval: 60_000,
  });
  const { data: watchers } = useQuery({ queryKey: ["studio-watchers"], queryFn: () => api.studioWatchers("all"), staleTime: 120_000 });
  const series = data?.series ?? [];
  const maxS = Math.max(1, ...series.map((s) => s.plays));
  const libs = data?.byLibrary ?? [];
  const maxLib = Math.max(1, ...libs.map((l) => l.plays));
  const rec = data?.record;
  const measured = data?.measuredPct ?? 0;
  const { data: cfg } = useQuery({ queryKey: ["settings"], queryFn: () => api.settings(), staleTime: 300_000 });
  const hasPlex = !!cfg?.plex_token;                       // a server without Plex has no history to bring in

  const reimport = async () => {
    setImporting(true);
    await api.studioPlaysImport(true).catch(() => null);
    setImporting(false);
    qc.invalidateQueries({ queryKey: ["studio-stats"] });
    qc.invalidateQueries({ queryKey: ["studio-plays"] });
    qc.invalidateQueries({ queryKey: ["studio-watchers"] });
  };

  return (
    <section className="rounded-3xl p-4 ring-1 ring-white/[0.08] sm:p-5" style={{ background: "linear-gradient(180deg, rgba(255,255,255,0.03), rgba(255,255,255,0.01))" }}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-display text-[17px] font-bold tracking-tight sm:text-[19px]">
            Statistics{user ? <span style={{ color: ACCENT }}> · {user}</span> : null}
          </h3>
          <p className="text-[12px]" style={{ color: "var(--color-fog-500)" }}>
            {rec?.plays
              ? <>{rec.plays.toLocaleString()} plays on record{rec.first ? ` since ${new Date(rec.first * 1000).toLocaleDateString(undefined, { month: "short", year: "numeric" })}` : ""} · {measured}% measured by Marquee</>
              : plexSet === false ? "Marquee's own play log." : "Marquee's own play log, with your Plex history imported."}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {user ? (
            <button onClick={() => setUser("")} className="rounded-full px-3 py-1.5 text-[12px] font-bold" style={{ color: "#d16bff" }}>Everyone</button>
          ) : null}
          <div className="flex items-center gap-1 rounded-full p-1 ring-1 ring-white/10" style={{ background: "rgba(255,255,255,0.05)" }}>
            {STAT_PERIODS.map((p) => (
              <button key={p.v} onClick={() => setPeriod(p.v)} className="rounded-full px-3 py-1.5 text-[12px] font-bold transition"
                style={period === p.v ? { background: "linear-gradient(135deg,#8b6cff,#d16bff)", color: "#fff", boxShadow: "0 8px 18px -8px rgba(139,108,255,0.85)" } : { color: "var(--color-fog-400,#9a9ab0)" }}>{p.label}</button>
            ))}
          </div>
        </div>
      </div>

      {data?.empty ? (
        <div className="grid place-items-center rounded-2xl py-12 text-center ring-1 ring-white/[0.06]" style={{ background: "rgba(255,255,255,0.02)" }}>
          <div className="text-[14px] font-bold">No plays in this period</div>
          <div className="mt-1 text-[12.5px]" style={{ color: "var(--color-fog-500)" }}>Pick a longer range, or watch something.</div>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard k="Plays" v={(data?.plays ?? 0).toLocaleString()}
                      sub={data?.filmPlays != null ? `${data.filmPlays.toLocaleString()} films · ${(data.episodePlays ?? 0).toLocaleString()} episodes` : undefined} c={ACCENT} />
            <StatCard k="Watch time" v={`${Math.round(data?.watchHours ?? 0).toLocaleString()} hrs`}
                      sub={data ? `${(data.watchHours / 24).toFixed(1)} days` : ""} c="#5bb4ff" />
            <StatCard k={user ? "Watching since" : "People watching"}
                      v={user ? (watchers?.items.find((w) => w.name === user)?.first || "—") : String(data?.activeUsers ?? 0)}
                      sub={data?.films != null ? `${data.films.toLocaleString()} different films · ${(data.shows ?? 0).toLocaleString()} series` : undefined} c={GREEN} />
            <StatCard k="Busiest moment" v={data?.peak?.streams ? `${data.peak.streams} at once` : "—"}
                      sub={data?.peak?.at || undefined} c={AMBER} />
          </div>

          <div className="mt-4 rounded-2xl p-4 ring-1 ring-white/[0.07]" style={{ background: "rgba(255,255,255,0.025)" }}>
            <div className="mb-3 flex items-center justify-between text-[12.5px]"><span className="font-bold">Plays over time</span><span style={{ color: "var(--color-fog-500)" }}>{period === "24h" ? "last 24 hours" : period === "all" ? "by month" : `last ${period.replace("d", " days").replace("1y", "year")}`}</span></div>
            <div className="flex h-[132px] items-end gap-[3px]">
              {series.map((s, i) => (
                <div key={i} className="group relative flex-1" style={{ height: "100%", display: "flex", alignItems: "flex-end" }}>
                  <div className="w-full rounded-t" style={{ height: `${Math.max(3, (s.plays / maxS) * 100)}%`, background: i === series.length - 1 ? "linear-gradient(180deg,#e3a3ff,#d16bff)" : "linear-gradient(180deg,#a68bff,#7a5bff)", boxShadow: i === series.length - 1 ? "0 0 12px rgba(209,107,255,0.5)" : undefined }} title={`${s.label}: ${s.plays} plays${s.hours ? ` · ${s.hours} hrs` : ""}`} />
                </div>
              ))}
            </div>
            <div className="mt-2 flex justify-between text-[10px] font-semibold" style={{ color: "var(--color-fog-600,#6a6a80)" }}>
              <span>{series[0]?.label}</span><span>{series[Math.floor(series.length / 2)]?.label}</span><span>{series[series.length - 1]?.label}</span>
            </div>
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <div className="rounded-2xl p-4 ring-1 ring-white/[0.07]" style={{ background: "rgba(255,255,255,0.025)" }}>
              <div className="mb-3 text-[13px] font-bold">By library</div>
              <div className="flex flex-col gap-2.5">
                {libs.length ? libs.map((l) => (
                  <div key={l.name} className="grid grid-cols-[88px_1fr_auto] items-center gap-2.5 text-[12.5px]">
                    <span className="truncate font-semibold" style={{ color: "var(--color-fog-200)" }}>{l.name}</span>
                    <div className="h-2.5 overflow-hidden rounded-full" style={{ background: "rgba(255,255,255,0.08)" }}><div className="h-full rounded-full" style={{ width: `${(l.plays / maxLib) * 100}%`, background: "linear-gradient(90deg,#5bb4ff,#8b6cff)" }} /></div>
                    <span className="text-right font-bold tabular-nums">{l.plays.toLocaleString()}</span>
                  </div>
                )) : <div className="text-[12.5px]" style={{ color: "var(--color-fog-500)" }}>No data.</div>}
              </div>
            </div>
            <div className="rounded-2xl p-4 ring-1 ring-white/[0.07]" style={{ background: "rgba(255,255,255,0.025)" }}>
              <div className="mb-2 text-[13px] font-bold">Top users<span className="ml-2 font-normal" style={{ color: "var(--color-fog-600,#6a6a80)" }}>tap for their own page</span></div>
              <div>
                {(data?.topUsers ?? []).map((u) => (
                  <button key={u.name} onClick={() => setUser(u.name === user ? "" : u.name)}
                          className="flex w-full items-center gap-3 border-t border-white/[0.06] py-2 text-left transition first:border-0 hover:opacity-80">
                    <WAvatar name={u.name} size={32} />
                    <div className="min-w-0 flex-1"><div className="truncate text-[13.5px] font-bold">{u.name}</div><div className="text-[11px]" style={{ color: "var(--color-fog-500)" }}>{u.last}</div></div>
                    <div className="text-right"><div className="font-display text-[14px] font-extrabold tabular-nums">{u.plays.toLocaleString()}</div><div className="text-[10.5px]" style={{ color: "var(--color-fog-500)" }}>{u.hours} hrs</div></div>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* How it actually reached people. Transcoding is the number worth watching: every one
              of those plays cost the box a GPU session the direct ones didn't. */}
          <div className="mt-4 grid gap-4 lg:grid-cols-3">
            <BarList title="Apps" rows={data?.byPlatform} color="#5bb4ff" />
            <BarList title="Devices" rows={data?.byDevice} color="#38d39f" />
            <BarList title="How it was delivered" rows={data?.byDecision} note="direct vs transcoded" color="#d16bff" />
          </div>

          {data?.topTitles?.length ? (
            <div className="mt-4 rounded-2xl p-4 ring-1 ring-white/[0.07]" style={{ background: "rgba(255,255,255,0.025)" }}>
              <div className="mb-3 text-[13px] font-bold">Most popular</div>
              <div className="flex gap-3 overflow-x-auto pb-1">
                {data.topTitles.map((t, i) => (
                  <div key={i} className="w-[92px] shrink-0">
                    <div className="relative aspect-[2/3] overflow-hidden rounded-xl ring-1 ring-white/[0.08]" style={{ background: "#14141c" }}>
                      {t.poster ? <Img src={t.poster} alt="" loading="lazy" className="h-full w-full object-cover" /> : null}
                      <span className="absolute left-1.5 top-1.5 rounded-md px-1.5 py-0.5 text-[10px] font-extrabold text-white" style={{ background: "rgba(139,108,255,0.9)" }}>{t.plays}×</span>
                    </div>
                    <div className="mt-1.5 truncate text-[11.5px] font-semibold" title={t.title}>{t.title}</div>
                    {t.users ? <div className="truncate text-[10.5px]" style={{ color: "var(--color-fog-600,#6a6a80)" }}>{t.users} {t.users === 1 ? "person" : "people"}</div> : null}
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {showAll ? <PlayHistory user={user || undefined} period={period} /> : null}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button onClick={() => setShowAll((v) => !v)} className="rounded-xl px-3.5 py-2 text-[12.5px] font-bold" style={REQ_QUIET}>
              {showAll ? "Hide the play record" : "Open the play record"}
            </button>
            {hasPlex ? <button onClick={reimport} disabled={importing} className="rounded-xl px-3.5 py-2 text-[12.5px] font-bold disabled:opacity-50" style={REQ_QUIET}>
              {importing ? "Importing…" : "Re-import Plex history"}
            </button> : null}
            {rec && rec.measured < rec.plays ? (
              <span className="text-[11.5px]" style={{ color: "var(--color-fog-600,#6a6a80)" }}>
                {(rec.plays - rec.measured).toLocaleString()} imported plays carry an estimated watch time; everything played through Marquee is measured.
              </span>
            ) : null}
          </div>
        </>
      )}
    </section>
  );
}

// Viewing trends — busiest hours, day-of-week, and most-watched this week, drawn
// from the same Plex history window (read-only).
function TrendsPanel({ trends }: { trends?: WatchTrends }) {
  if (!trends) return null;
  const byHour = trends.byHour || [];
  const byDow = trends.byDow || [];
  const hMax = Math.max(1, ...byHour);
  const dMax = Math.max(1, ...byDow);
  const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const hourLabel = (h: number | null) => h == null ? "—" : h === 0 ? "12 AM" : h < 12 ? `${h} AM` : h === 12 ? "12 PM" : `${h - 12} PM`;
  const peakDow = byDow.length ? byDow.indexOf(Math.max(...byDow)) : -1;
  return (
    <Glass className="mt-4">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="font-display text-[16px] font-bold">Viewing Trends</h2>
        <div className="flex items-center gap-2 text-[11.5px] font-bold">
          <span className="rounded-full px-2.5 py-1" style={{ background: `${GREEN}18`, color: GREEN }}>{trends.weekPlays} plays this week</span>
          <span className="rounded-full px-2.5 py-1" style={{ background: `${ACCENT}1c`, color: ACCENT }}>Peak {hourLabel(trends.peakHour)}</span>
        </div>
      </div>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* busiest hours */}
        <div>
          <div className="mb-2 text-[11px] font-bold uppercase tracking-wider" style={{ color: "var(--color-fog-500)" }}>Busiest hours</div>
          <div className="flex h-[120px] items-end gap-[3px]">
            {byHour.map((n, h) => {
              const isPeak = h === trends.peakHour;
              return (
                <div key={h} className="group relative flex-1" title={`${hourLabel(h)} · ${n} plays`}>
                  <div className="w-full rounded-t-[3px] transition-all" style={{ height: `${Math.max(2, (n / hMax) * 112)}px`, background: isPeak ? `linear-gradient(180deg, ${ACCENT}, ${ACCENT}99)` : "rgba(255,255,255,0.14)", boxShadow: isPeak ? `0 0 10px ${ACCENT}66` : "none" }} />
                </div>
              );
            })}
          </div>
          <div className="mt-1.5 flex justify-between text-[10px] font-semibold" style={{ color: "var(--color-fog-600,#6a6a80)" }}>
            <span>12a</span><span>6a</span><span>12p</span><span>6p</span><span>11p</span>
          </div>
        </div>
        {/* day of week */}
        <div>
          <div className="mb-2 text-[11px] font-bold uppercase tracking-wider" style={{ color: "var(--color-fog-500)" }}>By day of week</div>
          <div className="flex h-[120px] items-end gap-2">
            {byDow.map((n, i) => (
              <div key={i} className="flex flex-1 flex-col items-center gap-1" title={`${DOW[i]} · ${n} plays`}>
                <span className="text-[10px] font-bold tabular-nums" style={{ color: "var(--color-fog-500)" }}>{n}</span>
                <div className="w-full rounded-t-md transition-all" style={{ height: `${Math.max(3, (n / dMax) * 88)}px`, background: i === peakDow ? `linear-gradient(180deg, ${GREEN}, ${GREEN}99)` : "rgba(255,255,255,0.14)" }} />
                <span className="text-[10.5px] font-bold" style={{ color: i === peakDow ? GREEN : "var(--color-fog-500)" }}>{DOW[i][0]}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
      {/* most-watched this week */}
      {trends.weekTop?.length ? (
        <div className="mt-5 border-t border-white/[0.06] pt-4">
          <div className="mb-2.5 text-[11px] font-bold uppercase tracking-wider" style={{ color: "var(--color-fog-500)" }}>Most-watched this week</div>
          <div className="flex flex-col gap-2">
            {trends.weekTop.map((w, i) => {
              const wMax = Math.max(1, ...trends.weekTop.map((x) => x.plays));
              return (
                <div key={i} className="flex items-center gap-3">
                  {w.poster ? <Img src={w.poster} alt="" className="h-9 w-6 shrink-0 rounded object-cover ring-1 ring-white/10" /> : <span className="h-9 w-6 shrink-0 rounded ring-1 ring-white/10" style={{ background: "rgba(255,255,255,0.05)" }} />}
                  <span className="w-36 shrink-0 truncate text-[13px] font-semibold">{w.title}</span>
                  <div className="h-2 flex-1 overflow-hidden rounded-full" style={{ background: "rgba(255,255,255,0.08)" }}>
                    <div className="h-full rounded-full" style={{ width: `${(w.plays / wMax) * 100}%`, background: `linear-gradient(90deg, ${ACCENT}, #d16bff)` }} />
                  </div>
                  <span className="w-12 shrink-0 text-right text-[12px] font-bold tabular-nums" style={{ color: "var(--color-fog-400,#9a9ab0)" }}>{w.plays}</span>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </Glass>
  );
}

function WatchActivity({ hist, streams }: { hist?: StudioHistory; streams: StudioSession[] }) {
  const recent = hist?.recent ?? [];
  const viewers = hist?.viewers ?? [];
  const watched = hist?.watched ?? [];
  const maxV = viewers[0]?.plays || 1;
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h2 className="font-display text-[18px] font-bold">Who's watching</h2>
        {streams.length
          ? <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold" style={{ color: GREEN, background: `${GREEN}1f` }}><Dot color={GREEN} pulse />{streams.length} watching now</span>
          : <span className="text-[12.5px]" style={{ color: "var(--color-fog-500)" }}>Nobody's watching right now</span>}
      </div>

      {streams.length ? (
        <div className="mb-4 grid grid-cols-1 gap-4 xl:grid-cols-2">{streams.map((s) => <StreamCard key={s.sessionId || s.id} s={s} />)}</div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Glass className="lg:col-span-2">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-display text-[15px] font-bold">Recently watched</h2>
            <span className="text-[11.5px] tabular-nums" style={{ color: "var(--color-fog-500)" }}>{hist?.total ?? 0} plays tracked</span>
          </div>
          {recent.length ? (
            <div className="flex flex-col">
              {recent.map((r, i) => (
                <div key={i} className="flex items-center gap-3 border-t border-white/[0.05] py-2.5 first:border-0 first:pt-0">
                  <Img src={r.poster || undefined} alt="" loading="lazy" onError={(e) => ((e.currentTarget as HTMLImageElement).style.visibility = "hidden")} className="h-[52px] w-[35px] shrink-0 rounded-md object-cover ring-1 ring-white/10" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13.5px] font-bold">{r.title}</div>
                    <div className="mt-0.5 flex items-center gap-1.5 truncate text-[11.5px]" style={{ color: "var(--color-fog-500)" }}>
                      <WAvatar name={r.who} size={16} /><span className="font-semibold" style={{ color: "var(--color-fog-300)" }}>{r.who}</span>
                      <span className="truncate">· {r.sub}</span>
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="text-[11px] tabular-nums" style={{ color: "var(--color-fog-600,#6a6a80)" }}>{relTime(r.at)}</div>
                    <span className="mt-1 inline-block rounded px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-wide" style={r.type === "show" ? { background: `${ACCENT}2a`, color: "#c7b6ff" } : { background: "rgba(255,255,255,0.08)", color: "var(--color-fog-500)" }}>{r.type === "show" ? "TV" : "Film"}</span>
                  </div>
                </div>
              ))}
            </div>
          ) : <div className="py-10 text-center text-[13px]" style={{ color: "var(--color-fog-500)" }}>No watch history yet.</div>}
        </Glass>

        <div className="flex flex-col gap-4">
          <Glass>
            <h2 className="mb-3 font-display text-[15px] font-bold">Top viewers</h2>
            <div className="flex flex-col gap-2.5">
              {viewers.map((v, i) => (
                <div key={v.accountId} className="flex items-center gap-2.5">
                  <span className="w-4 text-center font-display text-[12px] font-bold" style={{ color: "var(--color-fog-600,#6a6a80)" }}>{i + 1}</span>
                  <WAvatar name={v.name} size={30} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12.5px] font-bold">{v.name}</div>
                    <div className="mt-1"><Bar pct={Math.round((v.plays / maxV) * 100)} h={5} /></div>
                  </div>
                  <div className="shrink-0 text-right"><div className="text-[13px] font-extrabold tabular-nums">{v.plays}</div><div className="text-[9.5px]" style={{ color: "var(--color-fog-500)" }}>plays</div></div>
                </div>
              ))}
              {viewers.length ? null : <div className="py-6 text-center text-[12.5px]" style={{ color: "var(--color-fog-500)" }}>No viewers yet.</div>}
            </div>
          </Glass>
          <Glass>
            <h2 className="mb-3 font-display text-[15px] font-bold">Most watched</h2>
            <div className="flex flex-col gap-2.5">
              {watched.map((w, i) => (
                <div key={i} className="flex items-center gap-3">
                  <Img src={w.poster || undefined} alt="" loading="lazy" onError={(e) => ((e.currentTarget as HTMLImageElement).style.visibility = "hidden")} className="h-[48px] w-[32px] shrink-0 rounded-md object-cover ring-1 ring-white/10" />
                  <div className="min-w-0 flex-1"><div className="truncate text-[12.5px] font-bold">{w.title}</div><div className="truncate text-[11px]" style={{ color: "var(--color-fog-500)" }}>{w.who.join(", ") || (w.type === "show" ? "Series" : "Film")}</div></div>
                  <div className="shrink-0 text-[13px] font-extrabold tabular-nums" style={{ color: "#c7b6ff" }}>{w.plays}×</div>
                </div>
              ))}
              {watched.length ? null : <div className="py-6 text-center text-[12.5px]" style={{ color: "var(--color-fog-500)" }}>Nothing yet.</div>}
            </div>
          </Glass>
        </div>
      </div>
    </>
  );
}

function ActivityPanel({ act, className = "mt-4" }: { act?: { items: ActivityItem[] }; className?: string }) {
  const items = act?.items ?? [];
  return (
    <Glass className={className}>
      <h2 className="mb-4 font-display text-[16px] font-bold">Library activity</h2>
      {items.length ? (
        <div className="flex flex-col">
          {items.map((a, i) => (
            <div key={i} className="flex items-center gap-3 border-t border-white/[0.05] py-2.5 text-[13.5px] first:border-0 first:pt-0">
              <span className="w-9 shrink-0 tabular-nums text-[12px]" style={{ color: "var(--color-fog-600,#6a6a80)" }}>{relTime(a.at)}</span>
              <span className="shrink-0 font-bold" style={{ color: toneColor(a.tone) }}>{a.event}</span>
              <span className="truncate" style={{ color: "var(--color-fog-300)" }}>{cleanName(a.title).title}</span>
              <span className="ml-auto shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ background: "rgba(255,255,255,0.06)", color: "var(--color-fog-500)" }}>{a.svc}</span>
            </div>
          ))}
        </div>
      ) : <div className="py-10 text-center text-[13px]" style={{ color: "var(--color-fog-500)" }}>No recent events.</div>}
    </Glass>
  );
}

function forecastLabel(f?: { trend: string; perDayGb: number; weeks: number | null }): { text: string; color: string } | null {
  if (!f) return null;
  if (f.trend === "gathering") return { text: "Gathering fill-rate data…", color: "var(--color-fog-600,#6a6a80)" };
  if (f.trend === "stable") return { text: "Stable — no significant change", color: "var(--color-fog-500)" };
  if (f.trend === "freeing") return { text: `Freeing ~${Math.abs(f.perDayGb)} GB/day`, color: GREEN };
  const wk = f.weeks;
  const soon = wk != null && wk <= 6;
  const txt = wk == null ? `Filling ~${f.perDayGb} GB/day`
    : wk < 1 ? `⚠ Full in under a week (~${f.perDayGb} GB/day)`
    : `Full in ~${wk} week${wk >= 2 ? "s" : ""} · ~${f.perDayGb} GB/day`;
  return { text: txt, color: soon ? RED : AMBER };
}

/* What needs you, first. Everything on this list is something to act on (a stuck import, a
   drive about to fill, a request waiting, a service that's down) — each line opens the place
   to deal with it. When there's nothing, it says so in one quiet line. */
function driveTrouble(d: StudioDrive): string | null {
  if (!d.total && !d.offline) return null;                       // an empty placeholder volume
  if (d.offline) return "offline";
  const pct = d.total ? (d.used / d.total) * 100 : 0;
  if (pct >= 97) return "full";
  if (d.forecast?.trend === "filling" && d.forecast.weeks != null && d.forecast.weeks <= 6) return `full in ~${Math.max(1, Math.round(d.forecast.weeks))} wk`;
  if (pct >= 92) return "nearly full";
  return null;
}

function NeedsAttention({ dl, storD, reqs, svc, go }: { dl?: StudioDownloads; storD?: { items: StudioDrive[] }; reqs?: { items: RequestItem[]; pending: number }; svc?: { items: ServiceItem[]; up: number; total: number }; go: (section: string) => void }) {
  const stuck = (dl?.arr ?? []).filter((x) => x.warn);
  const badDrives = (storD?.items ?? []).filter((d) => driveTrouble(d));
  const down = (svc?.items ?? []).filter((x) => !x.ok);
  const rows: { tone: string; title: string; detail: string; to: string }[] = [];
  if (down.length) rows.push({ tone: RED, title: `${down.length} ${down.length === 1 ? "service is" : "services are"} offline`, detail: down.map((x) => x.name).slice(0, 4).join(", "), to: "dashboard-services" });
  if (stuck.length) rows.push({ tone: RED, title: `${stuck.length} ${stuck.length === 1 ? "download needs" : "downloads need"} a look`, detail: stuck.map((x) => cleanName(x.title).title).slice(0, 2).join(" · "), to: "downloads" });
  if (badDrives.length) rows.push({ tone: AMBER, title: `${badDrives.length} ${badDrives.length === 1 ? "drive needs" : "drives need"} attention`, detail: badDrives.slice(0, 3).map((d) => `${d.label.replace(/\s*\(.*\)$/, "")} ${driveTrouble(d)}`).join(" · "), to: "storage" });
  const ra = useRequestActions();
  const pend = pendingOf(reqs);
  if (!rows.length && !pend.length)
    return (
      <div className="mt-4 flex items-center gap-2.5 rounded-2xl px-4 py-3 text-[13.5px] font-semibold ring-1 ring-white/[0.07]" style={{ background: "rgba(56,211,159,0.06)", color: "var(--color-fog-200)" }}>
        <Dot color={GREEN} />All clear — nothing needs you right now.
      </div>
    );
  return (
    <Glass className="mt-4">
      <h2 className="mb-2 font-display text-[16px] font-bold">Needs attention</h2>
      <div className="flex flex-col divide-y divide-white/[0.06]">
        {rows.map((r) => (
          <button key={r.title} onClick={() => go(r.to)} className="flex items-center gap-3 py-2.5 text-left transition hover:opacity-80">
            <span className="h-8 w-1 shrink-0 rounded-full" style={{ background: r.tone }} />
            <span className="min-w-0 flex-1">
              <span className="block text-[14px] font-bold" style={{ color: "var(--color-fog-100)" }}>{r.title}</span>
              {r.detail ? <span className="block truncate text-[12.5px]" style={{ color: "var(--color-fog-500)" }}>{r.detail}</span> : null}
            </span>
            <svg className="shrink-0" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--color-fog-500)" strokeWidth="2.4"><path d="m9 6 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
        ))}
        {/* a waiting request is answered right here, not on another page */}
        {pend.slice(0, 3).map((r) => (
          <div key={"req" + r.id} className="flex gap-3 py-3">
            <span className="w-1 shrink-0 self-stretch rounded-full" style={{ background: "#d16bff" }} />
            <div className="min-w-0 flex-1"><PendingRequest r={r} ra={ra} /></div>
          </div>
        ))}
        {pend.length > 3 ? (
          <button onClick={() => go("queue")} className="flex items-center gap-3 py-2.5 text-left transition hover:opacity-80">
            <span className="h-8 w-1 shrink-0 rounded-full" style={{ background: "#d16bff" }} />
            <span className="min-w-0 flex-1 text-[14px] font-bold" style={{ color: "var(--color-fog-100)" }}>{pend.length - 3} more {pend.length - 3 === 1 ? "request is" : "requests are"} waiting</span>
            <svg className="shrink-0" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--color-fog-500)" strokeWidth="2.4"><path d="m9 6 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
        ) : null}
      </div>
    </Glass>
  );
}

function StorageView({ storD }: { storD?: { items: StudioDrive[] } }) {
  const drives = storD?.items ?? [];
  const online = drives.filter((d) => !d.offline);
  const cap = online.reduce((a, d) => a + d.total, 0);
  const used = online.reduce((a, d) => a + d.used, 0);
  const free = online.reduce((a, d) => a + d.free, 0);
  const sums = [
    { label: "Total capacity", value: cap, color: ACCENT }, { label: "Used", value: used, color: "#d16bff" }, { label: "Free", value: free, color: GREEN },
  ];
  return (
    <>
      <div className="grid grid-cols-3 gap-4">
        {sums.map((s) => (
          <Glass key={s.label} className="relative overflow-hidden">
            <div className="pointer-events-none absolute -right-6 -top-6 h-20 w-20 rounded-full" style={{ background: s.color, opacity: 0.18, filter: "blur(24px)" }} />
            <div className="text-[11.5px] font-semibold" style={{ color: "var(--color-fog-500)" }}>{s.label}</div>
            <div className="mt-1.5 flex items-baseline gap-1"><span className="text-[24px] font-extrabold leading-none tracking-tight">{s.value.toFixed(1)}</span><span className="text-[12.5px] font-bold" style={{ color: "var(--color-fog-400,#9a9ab0)" }}>TB</span></div>
          </Glass>
        ))}
      </div>
      <Glass className="mt-4">
        <h2 className="mb-4 font-display text-[16px] font-bold">Drives</h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {drives.map((d) => {
            const pct = d.total ? (d.used / d.total) * 100 : 0;
            const col = d.offline || pct > 90 ? RED : pct > 75 ? AMBER : GREEN;
            return (
              <div key={d.label}>
                <div className="mb-1.5 flex items-center justify-between text-[13px]"><span className="font-bold">{d.label}</span><span className="tabular-nums" style={{ color: "var(--color-fog-500)" }}>{d.offline ? "offline" : `${d.used} / ${d.total} TB · ${d.free} free`}</span></div>
                <Bar pct={d.offline ? 100 : pct} color={col} h={7} />
                <div className="mt-1 flex items-center justify-between gap-2">
                  <span className="text-[11.5px]" style={{ color: d.offline ? RED : "var(--color-fog-500)" }}>{d.note}</span>
                  {!d.offline && forecastLabel(d.forecast) ? (
                    <span className="shrink-0 text-[11px] font-bold" style={{ color: forecastLabel(d.forecast)!.color }}>{forecastLabel(d.forecast)!.text}</span>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      </Glass>
    </>
  );
}

function SettingsView({ st }: { st?: StudioSettings }) {
  const services = st?.services ?? [];
  const roots = st?.roots ?? [];
  const paths = Object.entries(st?.paths ?? {});
  return (
    <>
      <Glass>
        <h2 className="mb-4 font-display text-[16px] font-bold">Connected services</h2>
        {st && !services.length ? <div className="text-[13px]" style={{ color: "var(--color-fog-500)" }}>Nothing is connected. Marquee is running on its own library.</div> : null}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {services.map((s) => (
            <div key={s.name} className="flex items-center gap-2.5 rounded-xl px-3 py-2.5 ring-1 ring-white/[0.06]" style={{ background: "rgba(255,255,255,0.025)" }}>
              <Dot color={s.online ? GREEN : RED} />
              <span className="text-[13px] font-bold">{s.name}</span>
              <span className="ml-auto truncate text-[11.5px] tabular-nums" style={{ color: s.online ? "var(--color-fog-500)" : RED }}>{s.online ? (s.detail || s.url.replace(/^https?:\/\//, "")) : "Not answering"}</span>
            </div>
          ))}
        </div>
      </Glass>
      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Glass>
          <h2 className="mb-4 font-display text-[16px] font-bold">Download folders</h2>
          <div className="flex flex-col gap-2.5">
            {!paths.length ? <div className="text-[13px]" style={{ color: "var(--color-fog-500)" }}>{services.some((s) => s.name !== "Plex") ? "The download apps are not answering, so their folders cannot be read." : "No download app is connected. Add one in Settings, under Downloads."}</div> : null}
            {paths.map(([k, v]) => (
              <div key={k} className="flex items-center justify-between text-[13px]"><span className="font-semibold" style={{ color: "var(--color-fog-300)" }}>{k}</span><span className="tabular-nums font-bold">{v}</span></div>
            ))}
          </div>
        </Glass>
        <Glass>
          <div className="mb-4 flex items-center justify-between"><h2 className="font-display text-[16px] font-bold">Root Folders</h2><span className="rounded-full px-2 py-0.5 text-[11px] font-bold" style={{ background: "rgba(255,255,255,0.08)", color: "var(--color-fog-400,#9a9ab0)" }}>{roots.length}</span></div>
          <div className="flex flex-wrap gap-2">
            {roots.map((r) => <span key={r} className="rounded-lg px-2.5 py-1.5 text-[12px] font-semibold tabular-nums ring-1 ring-white/10" style={{ background: "rgba(255,255,255,0.04)" }}>{r}</span>)}
          </div>
        </Glass>
      </div>
    </>
  );
}

const ART_SCOPES = [
  { id: "movies", label: "Movies" }, { id: "comedy", label: "Comedy" }, { id: "documentaries", label: "Documentaries" },
  { id: "shows", label: "Shows" }, { id: "anime", label: "Anime" },
  { id: "kidsmovies", label: "Kids Movies" }, { id: "kidstv", label: "Kids TV" },
  { id: "collections", label: "Collections" }, { id: "universes", label: "Universes" },
];
// Collections are grouped by which library they belong to: the built-in ones in this order (the
// two kids libraries as one), then any library the owner added. See collLibs in ArtworkManager.
const COLL_LIBS = [
  { id: "", label: "All" }, { id: "movies", label: "Movies" }, { id: "kids", label: "Kids" },
  { id: "shows", label: "Shows" }, { id: "anime", label: "Anime" }, { id: "comedy", label: "Comedy" }, { id: "documentaries", label: "Documentaries" },
];


function TpdbSetsPanel() {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [kind, setKind] = useState<"poster" | "background">("poster");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const qc = useQueryClient();
  const { data, refetch } = useQuery({ queryKey: ["tpdb-sets"], queryFn: () => api.studioTpdbSets() });
  const sets = data?.sets ?? [];
  const doImport = async () => {
    const v = url.trim(); if (!v || busy) return;
    setBusy(true); setMsg(null);
    const r = await api.studioTpdbImport(v, kind).catch(() => null);
    setBusy(false);
    if (r?.ok) { setMsg(`Imported "${r.name}" — ${r.matched}/${r.saved} added to their titles' pickers`); setUrl(""); refetch(); qc.invalidateQueries(); qc.refetchQueries({ type: "active" }); }
    else setMsg(r?.error || "Couldn't import that set");
  };
  const remove = async (u: string) => { await api.studioTpdbRemove(u).catch(() => {}); refetch(); };
  return (
    <div className="mb-4 overflow-hidden rounded-xl ring-1 ring-white/[0.09]" style={{ background: "rgba(255,255,255,0.03)" }}>
      <button onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-2 px-4 py-2.5 text-left">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={ACCENT} strokeWidth="2.2"><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.6" /><path d="m21 15-5-5L5 21" strokeLinecap="round" strokeLinejoin="round" /></svg>
        <span className="text-[13px] font-bold">ThePosterDB Sets</span>
        {sets.length ? <span className="rounded-full px-2 py-0.5 text-[10px] font-bold" style={{ background: `${ACCENT}22`, color: "#c7b6ff" }}>{sets.length}</span> : null}
        <span className="ml-auto text-[12px]" style={{ color: "var(--color-fog-500)" }}>{open ? "▲" : "▼"}</span>
      </button>
      {open ? (
        <div className="border-t border-white/[0.07] p-4">
          <p className="mb-3 text-[12px]" style={{ color: "var(--color-fog-500)" }}>Paste a ThePosterDB <b>set</b> link. Marquee downloads every poster and drops each one into the matching movie/show/collection's <b>artwork picker</b> as an option — it never changes your art; you pick the ones you want.</p>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex overflow-hidden rounded-lg ring-1 ring-white/10">
              {(["poster", "background"] as const).map((k) => (
                <button key={k} onClick={() => setKind(k)} className="px-3 py-2 text-[12px] font-bold transition" style={kind === k ? { background: ACCENT, color: "#fff" } : { background: "rgba(255,255,255,0.05)", color: "var(--color-fog-400,#9a9ab0)" }}>{k === "poster" ? "Posters" : "Backgrounds"}</button>
              ))}
            </div>
            <input value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === "Enter" && doImport()} placeholder="https://theposterdb.com/set/…" className="min-w-0 flex-1 rounded-lg bg-white/[0.05] px-3 py-2 text-[13px] outline-none ring-1 ring-white/10 focus:ring-white/25" style={{ color: "var(--color-fog-100)" }} />
            <button onClick={doImport} disabled={busy} className="rounded-lg px-4 py-2 text-[12.5px] font-bold text-white transition disabled:opacity-50" style={{ background: `linear-gradient(135deg, ${ACCENT}, #d16bff)` }}>{busy ? "Importing…" : "Import"}</button>
          </div>
          {msg ? <div className="mt-2.5 text-[12.5px] font-semibold" style={{ color: msg.startsWith("Imported") ? GREEN : RED }}>{msg}</div> : null}
          {sets.length ? (
            <div className="mt-4 flex flex-col gap-1.5">
              {sets.map((s) => (
                <div key={s.url} className="flex items-center gap-3 rounded-lg px-3 py-2" style={{ background: "rgba(255,255,255,0.03)" }}>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12.5px] font-semibold" style={{ color: "var(--color-fog-200)" }}>{s.name}</div>
                    <div className="text-[11px]" style={{ color: "var(--color-fog-600)" }}>{s.kind === "background" ? "Backgrounds" : "Posters"} · {s.matched}/{s.count} in pickers</div>
                  </div>
                  <button onClick={() => remove(s.url)} className="shrink-0 rounded-md px-2 py-1 text-[11px] font-bold ring-1 ring-white/12 transition hover:ring-white/30" style={{ color: "var(--color-fog-400,#9a9ab0)" }}>Remove</button>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function ArtworkManager() {
  const [scope0, setScope] = useState(() => { try { return localStorage.getItem("mgx-art-scope") || "movies"; } catch { return "movies"; } });
  // A tab for each library this server really has (one with titles or a folder), and for any the
  // owner added. Until the list arrives, the usual tabs.
  const { data: libs } = useQuery({ queryKey: ["libraries"], queryFn: () => api.libraries(), staleTime: 60_000 });
  const real = (k: string) => { const l = libs?.libraries.find((x) => x.kind === k); return !libs || (!!l && (l.titles > 0 || l.folders.length > 0)); };
  const isSet = (id: string) => id === "collections" || id === "universes";
  // the owner's own name for a library, once the list has arrived
  const named = (id: string, label: string) => libs?.libraries.find((x) => x.kind === id)?.name || label;
  const scopes = [
    ...ART_SCOPES.filter((s) => !isSet(s.id) && real(s.id)).map((s) => ({ id: s.id, label: named(s.id, s.label) })),
    ...(libs?.libraries ?? []).filter((l) => !ART_SCOPES.some((s) => s.id === l.kind) && real(l.kind)).map((l) => ({ id: l.kind, label: l.name })),
    ...ART_SCOPES.filter((s) => isSet(s.id)),
  ];
  const collLibs = [
    ...COLL_LIBS.filter((l) => !l.id || (l.id === "kids" ? real("kidsmovies") || real("kidstv") : real(l.id))).map((l) => ({ id: l.id, label: named(l.id, l.label) })),
    ...(libs?.libraries ?? []).filter((l) => !ART_SCOPES.some((s) => s.id === l.kind) && real(l.kind)).map((l) => ({ id: l.kind, label: l.name })),
  ];
  const scope = scopes.some((s) => s.id === scope0) ? scope0 : scopes[0].id;
  const [collLib, setCollLib] = useState("");
  const [q, setQ] = useState("");
  const [dq, setDq] = useState("");
  const [start, setStart] = useState(0);
  const [acc, setAcc] = useState<ArtTarget[]>([]);
  const [editing, setEditing] = useState<ArtTarget | null>(null);
  const seen = useRef<Set<string>>(new Set());
  const reset = () => { seen.current = new Set(); setAcc([]); setStart(0); };
  const lib = scope === "collections" ? collLib : "";
  const { data, isFetching } = useQuery({ queryKey: ["art-browse", scope, lib, dq, start], queryFn: () => api.studioArtBrowse(scope, dq, start, 24, lib) });
  useEffect(() => {
    if (!data) return;
    const add = data.items.filter((i) => !seen.current.has(i.type + i.id));
    add.forEach((i) => seen.current.add(i.type + i.id));
    if (add.length) setAcc((prev) => [...prev, ...add]);
  }, [data]);
  // Only start over when the search text really changed. This also ran 350 ms after the page
  // opened, and emptied a list that had already arrived (a quick server answers sooner than that).
  useEffect(() => { const t = setTimeout(() => { if (q !== dq) { setDq(q); reset(); } }, 350); return () => clearTimeout(t); }, [q]);
  const switchScope = (id: string) => { reset(); setQ(""); setDq(""); setScope(id); try { localStorage.setItem("mgx-art-scope", id); } catch { /* ignore */ } };
  const switchLib = (id: string) => { reset(); setCollLib(id); };
  // Update just the edited card's poster in place so the grid doesn't reshuffle or reload.
  const applyToCard = (t: ArtTarget, kind: string, url: string) => {
    if (kind === "poster") setAcc((prev) => prev.map((x) => (x.type === t.type && x.id === t.id ? { ...x, poster: url } : x)));
  };
  const total = data?.total ?? 0;
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {scopes.map((s) => (
          <button key={s.id} onClick={() => switchScope(s.id)} className="rounded-full px-3.5 py-1.5 text-[12.5px] font-bold transition" style={scope === s.id ? { background: `linear-gradient(135deg, ${ACCENT}, #d16bff)`, color: "#fff" } : { background: "rgba(255,255,255,0.06)", color: "var(--color-fog-400,#9a9ab0)" }}>{s.label}</button>
        ))}
      </div>
      <TpdbSetsPanel />
      {scope === "collections" ? (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <span className="text-[11.5px] font-bold uppercase tracking-wider" style={{ color: "var(--color-fog-600,#6a6a80)" }}>Library</span>
          {collLibs.map((l) => (
            <button key={l.id} onClick={() => switchLib(l.id)} className="rounded-full px-3 py-1 text-[12px] font-bold transition" style={collLib === l.id ? { background: "rgba(255,255,255,0.9)", color: "#000" } : { background: "rgba(255,255,255,0.06)", color: "var(--color-fog-400,#9a9ab0)" }}>{l.label}</button>
          ))}
        </div>
      ) : null}
      <div className="mb-5 flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 ring-1 ring-white/[0.09]" style={{ background: "rgba(255,255,255,0.045)" }}>
        <span style={{ color: "var(--color-fog-400,#9a9ab0)" }}><Icon name="search" s={17} /></span>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search titles…" className="flex-1 bg-transparent text-[13.5px] font-medium outline-none" style={{ color: "var(--color-fog-100)" }} />
        <span className="text-[12px]" style={{ color: "var(--color-fog-600,#6a6a80)" }}>{total ? total.toLocaleString() : ""}</span>
      </div>
      <div className="grid gap-x-4 gap-y-6" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(120px, 1fr))" }}>
        {acc.map((t) => (
          <button key={t.type + t.id} onClick={() => setEditing(t)} className="group block text-left">
            <div className="relative aspect-[2/3] overflow-hidden rounded-xl ring-1 ring-white/[0.08] transition group-hover:ring-white/25" style={{ background: "#14141c" }}>
              {t.poster ? <Img src={t.poster} alt="" loading="lazy" className="h-full w-full object-cover" /> : <div className="grid h-full w-full place-items-center px-2 text-center text-[12px] font-semibold" style={{ color: "var(--color-fog-500)" }}>{t.title}</div>}
              <div className="absolute inset-0 grid place-items-center opacity-0 transition group-hover:opacity-100" style={{ background: "rgba(0,0,0,0.42)" }}>
                <span className="rounded-full px-3 py-1.5 text-[12px] font-bold text-white" style={{ background: `linear-gradient(135deg, ${ACCENT}, #d16bff)` }}>Edit art</span>
              </div>
            </div>
            <div className="mt-1.5 truncate text-[12.5px] font-semibold">{t.title}</div>
            <div className="truncate text-[11.5px]" style={{ color: "var(--color-fog-500)" }}>{t.type === "collection" ? `${t.count ?? ""} titles` : t.type === "universe" ? "Universe" : (t.year || "")}</div>
          </button>
        ))}
      </div>
      {acc.length === 0 && isFetching ? <div className="grid place-items-center py-20"><div className="h-8 w-8 animate-spin rounded-full border-2 border-white/15 border-t-white/70" /></div> : null}
      {acc.length === 0 && !isFetching ? <div className="py-16 text-center text-[14px]" style={{ color: "var(--color-fog-500)" }}>No results.</div> : null}
      <div className="mt-6 flex justify-center">
        {start + 24 < total ? <button onClick={() => setStart((s) => s + 24)} disabled={isFetching} className="rounded-xl px-6 py-2.5 text-[13px] font-bold ring-1 ring-white/10 disabled:opacity-50" style={{ background: "rgba(255,255,255,0.05)" }}>{isFetching ? "Loading…" : "Load more"}</button> : null}
      </div>
      {editing ? <ArtEditor target={editing} onClose={() => setEditing(null)} onApplied={(kind, url) => applyToCard(editing, kind, url)} /> : null}
    </>
  );
}

const COLORS = ["#8b6cff", "#38d39f", "#f2c14e", "#ff5d6c", "#4db5ff", "#d16bff"];

function UniverseBuilder() {
  const { data, isLoading, refetch } = useQuery({ queryKey: ["build-universes"], queryFn: api.universesRaw });
  const [editing, setEditing] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [creating, setCreating] = useState(false);
  const items = data?.items ?? [];

  async function createNew() {
    const name = newName.trim();
    if (!name || creating) return;
    setCreating(true);
    const u = await api.universeCreate(name, COLORS[0]).catch(() => null);
    setCreating(false);
    setNewName("");
    await refetch();
    if (u?.id) setEditing(u.id);
  }

  return (
    <>
      <div className="mb-5 flex flex-col gap-3 rounded-2xl p-4 ring-1 ring-white/[0.08]" style={{ background: "var(--glass-panel)" }}>
        <div className="flex items-start gap-2 text-[13px] leading-snug" style={{ color: "var(--color-fog-400,#9a9ab0)" }}>
          <span className="mt-0.5 shrink-0" style={{ color: ACCENT }}><Icon name="layers" s={16} /></span>
          Build a universe or franchise timeline — add the films and shows that belong, in watch order. Titles you don't own yet show up inline with <span className="font-semibold" style={{ color: "var(--color-fog-200)" }}>Request</span> + <span className="font-semibold" style={{ color: "var(--color-fog-200)" }}>Grab</span>.
        </div>
        <div className="flex items-center gap-2">
          <input value={newName} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && createNew()} placeholder="Name a new universe — “Middle-earth”, “Wizarding World”…" className="flex-1 rounded-xl px-3.5 py-2.5 text-[13.5px] font-medium outline-none ring-1 ring-white/10" style={{ background: "rgba(255,255,255,0.05)", color: "var(--color-fog-100)" }} />
          <button onClick={createNew} disabled={!newName.trim() || creating} className="flex shrink-0 items-center gap-1.5 rounded-xl px-4 py-2.5 text-[13px] font-bold text-white transition disabled:opacity-40" style={{ background: `linear-gradient(135deg, ${ACCENT}, #d16bff)` }}><Icon name="plus" s={15} />{creating ? "Creating…" : "Create"}</button>
        </div>
      </div>

      {isLoading ? <div className="grid place-items-center py-20"><div className="h-8 w-8 animate-spin rounded-full border-2 border-white/15 border-t-white/70" /></div>
        : items.length === 0 ? <div className="py-16 text-center text-[14px]" style={{ color: "var(--color-fog-500)" }}>No universes yet — name one above to start.</div>
        : <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(230px, 1fr))" }}>
            {items.map((u) => (
              <button key={u.id} onClick={() => setEditing(u.id)} className="group relative overflow-hidden rounded-2xl p-4 text-left ring-1 ring-white/[0.08] transition hover:ring-white/25" style={{ background: "var(--glass-panel)" }}>
                <div className="pointer-events-none absolute -right-8 -top-8 h-24 w-24 rounded-full" style={{ background: u.accent, opacity: 0.22, filter: "blur(28px)" }} />
                <div className="mb-2 flex items-center gap-2">
                  <span className="h-3 w-3 rounded-full" style={{ background: u.accent, boxShadow: `0 0 10px ${u.accent}` }} />
                  {u.mode === "episodes" ? <span className="rounded-full px-2 py-0.5 text-[9.5px] font-bold uppercase tracking-wide" style={{ background: `${ACCENT}22`, color: ACCENT }}>Timeline</span> : null}
                </div>
                <div className="font-display text-[16px] font-bold leading-tight">{u.name}</div>
                <div className="mt-1 text-[12px]" style={{ color: "var(--color-fog-500)" }}>{u.members} {u.members === 1 ? "member" : "members"}</div>
                <div className="mt-3 text-[12px] font-bold opacity-0 transition group-hover:opacity-100" style={{ color: ACCENT }}>Edit universe →</div>
              </button>
            ))}
          </div>}
      {editing !== null ? <UniverseEditor id={editing} onClose={() => { setEditing(null); refetch(); }} /> : null}
    </>
  );
}

function UniverseEditor({ id, onClose }: { id: string; onClose: () => void }) {
  const { data } = useQuery({ queryKey: ["build-universe", id], queryFn: () => api.universeRaw(id) });
  const { data: mem, isLoading } = useQuery({ queryKey: ["build-members", id], queryFn: () => api.universeMembers(id) });
  const [name, setName] = useState("");
  const [accent, setAccent] = useState(COLORS[0]);
  const [episodes, setEpisodes] = useState(false);
  const [members, setMembers] = useState<ResolvedMember[]>([]);
  const [q, setQ] = useState("");
  const [dq, setDq] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [grabbed, setGrabbed] = useState<Record<string, string>>({});
  const [confirmDel, setConfirmDel] = useState(false);
  const [wasSaga, setWasSaga] = useState(false);
  const metaLoaded = useRef(false);
  const memLoaded = useRef(false);

  useEffect(() => {
    if (data && !metaLoaded.current) {
      metaLoaded.current = true;
      setName(data.name || "");
      setAccent(data.accent || COLORS[0]);
      setWasSaga(data.mode === "saga");
      setEpisodes(data.mode === "episodes" || data.mode === "saga");
    }
  }, [data]);
  useEffect(() => { if (mem && !memLoaded.current) { memLoaded.current = true; setMembers(mem.members || []); } }, [mem]);
  useEffect(() => { const t = setTimeout(() => setDq(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  const { data: search, isFetching: searching } = useQuery({ queryKey: ["build-search", dq], queryFn: () => api.buildSearch(dq), enabled: dq.length > 1 });

  const have = new Set(members.map((m) => m.title.toLowerCase()));
  const addMember = (m: ResolvedMember) => { if (m.title && !have.has(m.title.toLowerCase())) { setMembers((x) => [...x, m]); setQ(""); setDq(""); } };
  const removeMember = (i: number) => setMembers((m) => m.filter((_, j) => j !== i));
  const move = (i: number, d: number) => setMembers((m) => { const j = i + d; if (j < 0 || j >= m.length) return m; const c = [...m]; [c[i], c[j]] = [c[j], c[i]]; return c; });

  async function grab(c: TmdbCard) {
    const key = c.type + c.tmdb;
    if (grabbed[key] === "sending" || grabbed[key] === "done") return;
    setGrabbed((g) => ({ ...g, [key]: "sending" }));
    const r = await api.studioGrab(c.tmdb, c.type === "tv" ? "tv" : "movie").catch(() => ({ ok: false }));
    setGrabbed((g) => ({ ...g, [key]: r.ok ? "done" : "error" }));
  }

  async function save() {
    if (busy) return;
    setBusy(true);
    const mode = episodes ? (wasSaga ? "saga" : "episodes") : "titles";
    await api.universeUpdate({ id, name: name.trim() || "Untitled", accent, members: members.map((m) => m.title), mode, ...(episodes ? { order: "airdate" } : {}) }).catch(() => null);
    setBusy(false);
    setSaved(true);
    setTimeout(() => setSaved(false), 1600);
  }
  async function del() {
    setBusy(true);
    await api.universeDelete(id).catch(() => null);
    setBusy(false);
    onClose();
  }

  const lib = search?.library ?? [];
  const tmdb = search?.tmdb ?? [];
  const searchingNow = dq.length > 1;
  const ownedCount = members.filter((m) => m.owned).length;

  return createPortal(
    <div className="fixed inset-0 z-[200] sm:grid sm:place-items-center sm:p-4" onClick={onClose} style={{ background: "var(--glass-scrim)", backdropFilter: "blur(10px)" }}>
      <div onClick={(e) => e.stopPropagation()} className="relative flex h-full w-full flex-col overflow-hidden sm:h-auto sm:max-h-[92vh] sm:max-w-[880px] sm:rounded-3xl sm:ring-1 sm:ring-white/12" style={{ background: "var(--glass-sheet)", backdropFilter: "var(--glass-blur)", WebkitBackdropFilter: "var(--glass-blur)" }}>
        {/* header */}
        <div className="flex shrink-0 items-center gap-3 border-b border-white/[0.07] px-4 pb-4 pt-[max(2.75rem,env(safe-area-inset-top))] sm:px-5 sm:pb-5 sm:pt-5">
          <span className="h-10 w-10 shrink-0 rounded-xl" style={{ background: `linear-gradient(135deg, ${accent}, ${accent}88)`, boxShadow: `0 0 18px ${accent}66` }} />
          <div className="min-w-0 flex-1">
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Universe name" className="w-full bg-transparent font-display text-[19px] font-bold leading-tight outline-none" style={{ color: "var(--color-fog-100)" }} />
            <div className="text-[11.5px]" style={{ color: "var(--color-fog-500)" }}>{members.length} {members.length === 1 ? "title" : "titles"} · {ownedCount} in library{members.length - ownedCount > 0 ? ` · ${members.length - ownedCount} to grab` : ""}</div>
          </div>
          <button onClick={onClose} aria-label="Close" className="ml-1 grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/10 text-white"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3"><path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" /></svg></button>
        </div>

        {isLoading ? <div className="grid flex-1 place-items-center py-20"><div className="h-8 w-8 animate-spin rounded-full border-2 border-white/15 border-t-white/70" /></div> : (
        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
          {/* accent + timeline toggle */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <span className="text-[11.5px] font-bold uppercase tracking-wider" style={{ color: "var(--color-fog-500)" }}>Accent</span>
              <div className="flex gap-1.5">
                {COLORS.map((c) => (
                  <button key={c} onClick={() => setAccent(c)} aria-label={c} className="h-7 w-7 rounded-full transition" style={{ background: c, boxShadow: accent === c ? `0 0 0 2px #0b0b12, 0 0 0 4px ${c}` : "none" }} />
                ))}
              </div>
            </div>
            <button onClick={() => setEpisodes((v) => !v)} className="flex items-center gap-2.5 rounded-xl px-3.5 py-2 text-[12.5px] font-bold ring-1 ring-white/12 transition" style={episodes ? { background: `${ACCENT}22`, color: ACCENT } : { color: "var(--color-fog-300)", background: "rgba(255,255,255,0.04)" }}>
              <span className="grid h-4 w-7 items-center rounded-full px-0.5" style={{ background: episodes ? ACCENT : "rgba(255,255,255,0.2)" }}><span className="h-3 w-3 rounded-full bg-white transition-transform" style={{ transform: episodes ? "translateX(12px)" : "none" }} /></span>
              Episode timeline
            </button>
          </div>
          {episodes ? <div className="mt-2 text-[11.5px]" style={{ color: "var(--color-fog-500)" }}>Seasons appear as full-season blocks in air-date order, with curated crossover episodes broken out.</div> : null}

          {/* add a title — pinned to the top of the body so it's always reachable */}
          <div className="sticky top-0 z-10 -mx-4 mt-4 px-4 pb-2 sm:-mx-5 sm:px-5" style={{ background: "var(--glass-sheet)", backdropFilter: "var(--glass-blur)", WebkitBackdropFilter: "var(--glass-blur)" }}>
            <div className="flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 ring-1 ring-white/10" style={{ background: "rgba(255,255,255,0.05)" }}>
              <span style={{ color: "var(--color-fog-400,#9a9ab0)" }}><Icon name="search" s={17} /></span>
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Add a film or show — search your library + TMDB" className="flex-1 bg-transparent text-[13.5px] font-medium outline-none" style={{ color: "var(--color-fog-100)" }} />
              {q ? <button onClick={() => { setQ(""); setDq(""); }} aria-label="Clear" style={{ color: "var(--color-fog-400,#9a9ab0)" }}><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" /></svg></button> : null}
            </div>
          </div>

          {searchingNow ? (
            <div className="mt-1 mb-5">
              {lib.length ? (
                <>
                  <div className="mb-2 text-[10.5px] font-bold uppercase tracking-wider" style={{ color: GREEN }}>In your library</div>
                  <div className="mb-4 flex flex-col gap-1.5">
                    {lib.map((it) => {
                      const added = have.has(it.title.toLowerCase());
                      return (
                        <div key={it.rk} className="flex items-center gap-3 rounded-xl px-2.5 py-2 ring-1 ring-white/[0.06]" style={{ background: "rgba(255,255,255,0.025)" }}>
                          {it.poster ? <Img src={it.poster} alt="" className="h-12 w-8 shrink-0 rounded-md object-cover ring-1 ring-white/10" /> : <div className="grid h-12 w-8 shrink-0 place-items-center rounded-md ring-1 ring-white/10" style={{ background: "rgba(255,255,255,0.05)", color: "var(--color-fog-500)" }}><Icon name={it.kind === "show" ? "tv" : "film"} s={13} /></div>}
                          <div className="min-w-0 flex-1"><div className="truncate text-[13px] font-semibold">{it.title}</div><div className="text-[11.5px]" style={{ color: "var(--color-fog-500)" }}>{it.kind === "show" ? "Series" : "Movie"}{it.year ? ` · ${it.year}` : ""}</div></div>
                          <button onClick={() => addMember({ title: it.title, poster: it.poster, kind: it.kind, year: it.year, owned: true, rk: it.rk })} disabled={added} className="shrink-0 rounded-lg px-3 py-1.5 text-[12px] font-bold transition disabled:opacity-50" style={added ? { color: GREEN, background: `${GREEN}18` } : { color: "#fff", background: `linear-gradient(135deg, ${ACCENT}, #d16bff)` }}>{added ? "Added" : "Add"}</button>
                        </div>
                      );
                    })}
                  </div>
                </>
              ) : null}
              {tmdb.length ? (
                <>
                  <div className="mb-2 text-[10.5px] font-bold uppercase tracking-wider" style={{ color: AMBER }}>Not in library — add & grab</div>
                  <div className="flex flex-col gap-1.5">
                    {tmdb.map((c) => {
                      const added = have.has((c.title || "").toLowerCase());
                      const gk = c.type + c.tmdb;
                      const gs = grabbed[gk];
                      return (
                        <div key={gk} className="flex items-center gap-3 rounded-xl px-2.5 py-2 ring-1 ring-white/[0.06]" style={{ background: "rgba(255,255,255,0.025)" }}>
                          {c.poster ? <Img src={c.poster} alt="" className="h-12 w-8 shrink-0 rounded-md object-cover ring-1 ring-white/10" /> : <div className="grid h-12 w-8 shrink-0 place-items-center rounded-md ring-1 ring-white/10" style={{ background: "rgba(255,255,255,0.05)", color: "var(--color-fog-500)" }}><Icon name={c.type === "tv" ? "tv" : "film"} s={13} /></div>}
                          <div className="min-w-0 flex-1"><div className="truncate text-[13px] font-semibold">{c.title}</div><div className="text-[11.5px]" style={{ color: "var(--color-fog-500)" }}>{c.type === "tv" ? "Series" : "Movie"}{c.year ? ` · ${c.year}` : ""} · not owned</div></div>
                          <button onClick={() => grab(c)} disabled={gs === "sending" || gs === "done"} className="shrink-0 rounded-lg px-2.5 py-1.5 text-[11.5px] font-bold ring-1 ring-white/12 transition disabled:cursor-default" title={c.type === "tv" ? "Send to Sonarr" : "Send to Radarr"} style={gs === "done" ? { color: GREEN, background: `${GREEN}18` } : gs === "error" ? { color: RED, background: `${RED}18` } : { color: "var(--color-fog-200)", background: "rgba(255,255,255,0.05)" }}>{gs === "sending" ? "Grabbing…" : gs === "done" ? "Grabbed" : gs === "error" ? "Retry" : "Grab"}</button>
                          <button onClick={() => addMember({ title: c.title, poster: c.poster, kind: c.type === "tv" ? "show" : "movie", year: c.year ? parseInt(c.year) : null, owned: false, tmdb: c.tmdb })} disabled={added} className="shrink-0 rounded-lg px-3 py-1.5 text-[12px] font-bold transition disabled:opacity-50" style={added ? { color: GREEN, background: `${GREEN}18` } : { color: "#fff", background: `linear-gradient(135deg, ${ACCENT}, #d16bff)` }}>{added ? "Added" : "Add"}</button>
                        </div>
                      );
                    })}
                  </div>
                </>
              ) : null}
              {!searching && !lib.length && !tmdb.length ? <div className="py-8 text-center text-[13px]" style={{ color: "var(--color-fog-500)" }}>No matches for “{dq}”.</div> : null}
            </div>
          ) : null}

          {/* the timeline / member list — poster-forward */}
          <div className="mb-2.5 flex items-center gap-2">
            <span className="text-[11.5px] font-bold uppercase tracking-wider" style={{ color: "var(--color-fog-500)" }}>{episodes ? "Timeline" : "Members"} · {members.length} {members.length === 1 ? "title" : "titles"}</span>
          </div>
          {members.length === 0 ? <div className="rounded-xl px-4 py-6 text-center text-[13px] ring-1 ring-white/[0.06]" style={{ color: "var(--color-fog-500)", background: "rgba(255,255,255,0.02)" }}>No titles yet — search above to add films and shows.</div> : (
            <div className="flex flex-col gap-2">
              {members.map((m, i) => (
                <div key={m.title + i} className="group flex items-center gap-3 rounded-2xl p-2 pr-2.5 ring-1 ring-white/[0.07] transition hover:ring-white/15" style={{ background: "rgba(255,255,255,0.03)" }}>
                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-[11px] font-extrabold tabular-nums" style={{ background: `${accent}22`, color: accent }}>{i + 1}</span>
                  <div className="relative h-[66px] w-[46px] shrink-0 overflow-hidden rounded-lg ring-1 ring-white/10" style={{ background: "#14141c" }}>
                    {m.poster ? <Img src={m.poster} alt="" loading="lazy" className="h-full w-full object-cover" /> : <div className="grid h-full w-full place-items-center" style={{ color: "var(--color-fog-600,#6a6a80)" }}><Icon name={m.kind === "show" ? "tv" : "film"} s={16} /></div>}
                    {!m.owned ? <span className="absolute inset-x-0 bottom-0 py-px text-center text-[8px] font-bold uppercase tracking-wide text-white" style={{ background: `${AMBER}dd` }}>Grab</span> : null}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[14px] font-bold leading-tight">{m.title}</div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[11.5px]" style={{ color: "var(--color-fog-500)" }}>
                      <span>{m.kind === "show" ? "Series" : "Movie"}{m.year ? ` · ${m.year}` : ""}</span>
                      {m.owned ? <span className="rounded-full px-1.5 py-px text-[9.5px] font-bold uppercase tracking-wide" style={{ background: `${GREEN}1e`, color: GREEN }}>In library</span>
                        : <span className="rounded-full px-1.5 py-px text-[9.5px] font-bold uppercase tracking-wide" style={{ background: `${AMBER}1e`, color: AMBER }}>Not owned</span>}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5" style={{ color: "var(--color-fog-400,#9a9ab0)" }}>
                    <button onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up" className="grid h-8 w-8 place-items-center rounded-lg transition hover:bg-white/10 disabled:opacity-25"><Icon name="up" s={16} /></button>
                    <button onClick={() => move(i, 1)} disabled={i === members.length - 1} aria-label="Move down" className="grid h-8 w-8 place-items-center rounded-lg transition hover:bg-white/10 disabled:opacity-25"><Icon name="down" s={16} /></button>
                    <button onClick={() => removeMember(i)} aria-label="Remove" className="grid h-8 w-8 place-items-center rounded-lg transition hover:bg-white/10" style={{ color: RED }}><Icon name="trash" s={16} /></button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
        )}

        {/* footer */}
        <div className="flex shrink-0 items-center gap-2.5 border-t border-white/[0.07] p-4 sm:p-5">
          {confirmDel ? (
            <>
              <span className="text-[12.5px] font-semibold" style={{ color: RED }}>Delete this universe?</span>
              <button onClick={del} disabled={busy} className="rounded-xl px-4 py-2.5 text-[13px] font-bold text-white" style={{ background: RED }}>Delete</button>
              <button onClick={() => setConfirmDel(false)} className="rounded-xl px-4 py-2.5 text-[13px] font-bold ring-1 ring-white/15" style={{ color: "var(--color-fog-200)" }}>Cancel</button>
            </>
          ) : (
            <button onClick={() => setConfirmDel(true)} className="flex items-center gap-1.5 rounded-xl px-3.5 py-2.5 text-[13px] font-bold ring-1 ring-white/12 transition" style={{ color: RED }}><Icon name="trash" s={15} />Delete</button>
          )}
          <button onClick={save} disabled={busy} className="ml-auto flex items-center gap-2 rounded-xl px-6 py-2.5 text-[14px] font-bold text-white transition active:scale-[0.99] disabled:opacity-60" style={saved ? { background: GREEN } : { background: `linear-gradient(135deg, ${ACCENT}, #d16bff)`, boxShadow: `0 10px 28px ${ACCENT}55` }}>
            {busy ? <><svg className="animate-spin" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6"><path d="M12 3a9 9 0 1 0 9 9" strokeLinecap="round" /></svg>Saving…</> : saved ? <><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6"><path d="m5 12 5 5 9-11" strokeLinecap="round" strokeLinejoin="round" /></svg>Saved</> : "Save universe"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

const TITLES: Record<string, string> = { dashboard: "Dashboard", queue: "Requests", requests: "Discover & Request", calendar: "Release Calendar", wanted: "Wanted", arr: "Library Manager", members: "Members", downloads: "Downloads", storage: "Storage", library: "Library Health", build: "Universe Builder", artwork: "Artwork", activity: "Activity", settings: "Settings" };

export default function Studio() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [sp, setSp] = useSearchParams();
  // The section lives in the address (?s=…), so Back, refresh and links all land on the same place.
  const wanted = sp.get("s") || "";
  const active = SECTIONS.some((x) => x.id === wanted) ? wanted : "dashboard";
  const setActive = (id: string) => { if (id !== active) { setSp((p) => { const n = new URLSearchParams(p); if (id === "dashboard") n.delete("s"); else n.set("s", id); return n; }); window.scrollTo(0, 0); } };
  const [searchOpen, setSearchOpen] = useState(false);
  const activeSection = SECTIONS.find((s) => s.id === active) || SECTIONS[0];
  const { data: sessD } = useQuery({ queryKey: ["studio-sessions"], queryFn: api.studioSessions, refetchInterval: 15_000 });
  const { data: storD } = useQuery({ queryKey: ["studio-storage"], queryFn: api.studioStorage, refetchInterval: 60_000 });
  const { data: healthD } = useQuery({ queryKey: ["studio-health"], queryFn: api.studioHealth });
  const { data: dlD } = useQuery({ queryKey: ["studio-downloads"], queryFn: api.studioDownloads, refetchInterval: 8_000 });
  const { data: reqD } = useQuery({ queryKey: ["studio-requests"], queryFn: api.studioRequests, refetchInterval: 30_000 });
  const { data: svcD } = useQuery({ queryKey: ["studio-services"], queryFn: api.studioServices, refetchInterval: 20_000 });
  const { data: actD } = useQuery({ queryKey: ["studio-activity"], queryFn: api.studioActivity, refetchInterval: 30_000 });
  const { data: histD } = useQuery({ queryKey: ["studio-history"], queryFn: api.studioHistory, refetchInterval: 30_000, enabled: active === "activity" });
  const { data: setD } = useQuery({ queryKey: ["studio-settings"], queryFn: api.studioSettings, enabled: active === "settings" });
  const { data: statusD } = useQuery({ queryKey: ["status"], queryFn: api.status, refetchInterval: 10_000 });
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const iv = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(iv); }, []);
  const [query, setQuery] = useState("");
  const [modal, setModal] = useState<TmdbCard | null>(null);

  // Deep-links from the ⌘K palette: ?s=<section> jumps, ?req=type:tmdb opens the request modal.
  useEffect(() => {
    const req = sp.get("req");
    if (req) {
      const [type, idStr] = req.split(":");
      const tmdb = Number(idStr);
      if (tmdb && (type === "movie" || type === "tv")) {
        setModal({ tmdb, type, title: sp.get("t") || `TMDB ${tmdb}`, year: "", poster: sp.get("p"), rating: 0 });
      }
    }
    if (req) { sp.delete("req"); sp.delete("t"); sp.delete("p"); setSp(sp, { replace: true }); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Real Now Playing only — actual Plex sessions. No streams → a clean empty state.
  const streams = sessD?.items ?? [];
  const dlActive = dlD?.activeCount ?? 0;
  const badgeFor = (id: string) => id === "downloads" ? (dlActive ? String(dlActive) : "") : id === "queue" ? (reqD?.pending ? String(reqD.pending) : "") : "";

  return (
    <div className="relative min-h-screen pt-[calc(env(safe-area-inset-top)+4.5rem)] sm:pt-16" style={{ background: "#07070c" }}>
      {/* ambient glow from what's playing — cohesive with the detail pages */}
      {streams[0]?.art ? (
        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 z-0 h-[70vh] overflow-hidden">
          <Img src={streams[0].art} alt="" className="h-full w-full object-cover" style={{ opacity: 0.22, filter: "blur(60px)", maskImage: "linear-gradient(to bottom, black, transparent)", WebkitMaskImage: "linear-gradient(to bottom, black, transparent)" }} />
        </div>
      ) : (
        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 z-0 h-[640px]" style={{ background: "radial-gradient(52% 60% at 22% 0%, rgba(139,108,255,0.20), transparent 70%), radial-gradient(40% 50% at 82% 4%, rgba(91,180,255,0.11), transparent 70%), radial-gradient(34% 40% at 58% 0%, rgba(209,107,255,0.09), transparent 70%)" }} />
      )}

      <div className="relative z-10 mx-auto flex max-w-[1600px] gap-6 px-4 pb-28 pt-6 sm:px-8 lg:pb-20">
        {/* sub-nav */}
        <aside className="sticky top-20 hidden h-max w-56 shrink-0 md:block">
          <div className="mb-3 flex items-center gap-2 px-2 text-[11px] font-bold uppercase tracking-[0.24em]" style={{ color: "var(--color-fog-500)" }}><span className="h-px w-4" style={{ background: ACCENT }} />Studio</div>
          <nav className="flex flex-col gap-1">
            {SECTIONS.map((s) => {
              const on = active === s.id;
              return (
                <button key={s.id} onClick={() => setActive(s.id)} className="relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[14px] font-semibold transition" style={{ color: on ? "#fff" : "var(--color-fog-400,#9a9ab0)" }}>
                  {on ? <motion.span layoutId="studio-nav-pill" className="absolute inset-0 rounded-xl ring-1" style={{ background: `${ACCENT}22`, boxShadow: `inset 0 0 0 1px ${ACCENT}44` }} transition={{ type: "spring", stiffness: 420, damping: 34 }} /> : null}
                  <span className="relative" style={{ color: on ? ACCENT : "inherit" }}><Icon name={s.icon} /></span>
                  <span className="relative flex-1">{s.label}</span>
                  {badgeFor(s.id) ? <span className="relative rounded-full px-1.5 py-0.5 text-[10px] font-bold" style={{ background: on ? ACCENT : "rgba(255,255,255,0.1)", color: on ? "#0a0a12" : "var(--color-fog-300)" }}>{badgeFor(s.id)}</span> : null}
                </button>
              );
            })}
          </nav>
          <Glass className="mt-5"><div className="flex items-center gap-2 text-[13px] font-bold"><Dot color={svcD && svcD.up < svcD.total ? AMBER : GREEN} /> {svcD && svcD.up < svcD.total ? `${svcD.total - svcD.up} service${svcD.total - svcD.up > 1 ? "s" : ""} down` : "All systems healthy"}</div><div className="mt-1 text-[12px]" style={{ color: "var(--color-fog-500)" }}>{svcD ? (svcD.total ? `${svcD.up} of ${svcD.total} services answering` : "No download apps connected") : "Checking services…"}</div></Glass>
        </aside>

        <main className="min-w-0 flex-1">
          <div className="mb-5 flex items-end justify-between">
            <div>
              <div className="mb-1 flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.3em]" style={{ color: ACCENT }}><span className="h-px w-5" style={{ background: ACCENT }} />Studio</div>
              <h1 className="font-display text-[27px] font-bold leading-none tracking-[-0.01em]">{TITLES[active] || "Studio"}</h1>
            </div>
            <div className="hidden items-center gap-2 sm:flex">
              {statusD ? (
                <div className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-bold ring-1 ring-white/10" style={{ background: "rgba(255,255,255,0.05)" }}>
                  <span className="rounded-md px-1.5 py-0.5 text-[10px] font-bold" style={{ background: statusD.hardware ? `${GREEN}26` : "rgba(255,255,255,0.1)", color: statusD.hardware ? GREEN : "var(--color-fog-300)" }}>{statusD.hardware ? "GPU" : "CPU"}</span>
                  <span style={{ color: "var(--color-fog-400,#9a9ab0)" }}>engine</span>
                </div>
              ) : null}
              <div className="inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-[12px] font-semibold ring-1 ring-white/10" style={{ background: "rgba(255,255,255,0.05)" }}><Dot color={svcD && svcD.up < svcD.total ? AMBER : GREEN} pulse /> {svcD ? (svcD.total ? `${svcD.up}/${svcD.total} up` : "no services") : "checking…"}</div>
              <div className="inline-flex items-center rounded-full px-3 py-1.5 text-[12px] font-bold tabular-nums ring-1 ring-white/10" style={{ background: "rgba(255,255,255,0.05)", color: "var(--color-fog-300)" }}>{now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</div>
            </div>
          </div>

          {/* mobile top: a single dropdown selector + a search icon (no clutter) */}
          <div className="relative z-20 mb-5 flex items-center gap-2 md:hidden">
            {searchOpen ? (
              <div className="flex flex-1 items-center gap-2 rounded-xl px-3.5 py-3 ring-1 ring-white/10" style={{ background: "rgba(255,255,255,0.06)" }}>
                <span style={{ color: "var(--color-fog-400,#9a9ab0)" }}><Icon name="search" s={19} /></span>
                <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search to request…" className="flex-1 bg-transparent text-[15px] font-medium outline-none" style={{ color: "var(--color-fog-100)" }} />
                <button onClick={() => { setSearchOpen(false); setQuery(""); }} aria-label="Close search" style={{ color: "var(--color-fog-400,#9a9ab0)" }}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" /></svg></button>
              </div>
            ) : (
              <>
                <button onClick={() => setMenuOpen((v) => !v)} className="flex flex-1 items-center gap-2.5 rounded-xl px-4 py-3 text-[15px] font-bold ring-1 ring-white/10" style={{ background: "rgba(255,255,255,0.06)" }}>
                  <span style={{ color: ACCENT }}><Icon name={activeSection.icon} s={17} /></span>
                  {activeSection.label}
                  {badgeFor(activeSection.id) ? <span className="rounded-full px-1.5 py-0.5 text-[10px] font-bold" style={{ background: `${ACCENT}22`, color: ACCENT }}>{badgeFor(activeSection.id)}</span> : null}
                  <svg className={`ml-auto transition-transform ${menuOpen ? "rotate-180" : ""}`} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--color-fog-400,#9a9ab0)" strokeWidth="2.2"><path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" /></svg>
                </button>
                <button onClick={() => { setActive("requests"); setSearchOpen(true); }} aria-label="Search" className="grid h-[50px] w-[50px] shrink-0 place-items-center rounded-xl ring-1 ring-white/10" style={{ background: "rgba(255,255,255,0.06)", color: "var(--color-fog-200)" }}><Icon name="search" s={20} /></button>
              </>
            )}
            {menuOpen ? (
              <div className="absolute inset-x-0 top-full z-30 mt-2 rounded-2xl p-1.5 ring-1 ring-white/10" style={{ background: "var(--glass-sheet)", backdropFilter: "var(--glass-blur)", WebkitBackdropFilter: "var(--glass-blur)", boxShadow: "0 24px 60px rgba(0,0,0,0.7)" }}>
                {SECTIONS.map((s) => {
                  const on = active === s.id;
                  return (
                    <button key={s.id} onClick={() => { setActive(s.id); setMenuOpen(false); }} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[14px] font-semibold" style={on ? { background: `${ACCENT}22`, color: "#fff" } : { color: "var(--color-fog-300)" }}>
                      <span style={{ color: on ? ACCENT : "var(--color-fog-500)" }}><Icon name={s.icon} s={16} /></span>{s.label}
                      {badgeFor(s.id) ? <span className="ml-auto rounded-full px-1.5 py-0.5 text-[10px] font-bold" style={{ background: "rgba(255,255,255,0.12)", color: "var(--color-fog-300)" }}>{badgeFor(s.id)}</span> : null}
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>

          <AnimatePresence mode="wait">
          <motion.div key={active} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.2, ease: "easeOut" }}>
          {active === "queue" ? (
            <RequestsConsole />
          ) : active === "requests" ? (
            <Discover query={query} setQuery={setQuery} onOpen={setModal} />
          ) : active === "calendar" ? (
            <ReleaseCalendar />
          ) : active === "wanted" ? (
            <StudioWanted />
          ) : active === "arr" ? (
            <StudioArr />
          ) : active === "library" ? (
            <div className="space-y-6"><LibraryHealth h={healthD} /><MarkersPanel /></div>
          ) : active === "build" ? (
            <UniverseBuilder />
          ) : active === "artwork" ? (
            <ArtworkManager />
          ) : active === "downloads" ? (
            <DownloadsBoard dl={dlD} />
          ) : active === "storage" ? (
            <div className="space-y-6"><StorageView storD={storD} /><StudioStorage /></div>
          ) : active === "activity" ? (
            <div className="space-y-4"><StatsPanel /><WatchActivity hist={histD} streams={streams} /><TrendsPanel trends={histD?.trends} /><ActivityPanel act={actD} className="" /></div>
          ) : active === "members" ? (
            <MembersPanel />
          ) : active === "settings" ? (
            <SettingsView st={setD} />
          ) : (
          <>
          <StudioDeck streams={streams.length} dl={dlD} reqs={reqD} stor={storD} svc={svcD} act={actD} health={healthD}
            cleanName={cleanName} driveTrouble={driveTrouble}
            go={(sec) => { if (sec === "dashboard-services") document.getElementById("studio-services")?.scrollIntoView({ behavior: "smooth", block: "center" }); else { setActive(sec); window.scrollTo({ top: 0 }); } }}
            slots={{
              nowPlaying: streams.length ? <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">{streams.map((s) => <StreamCard key={s.sessionId || s.id} s={s} />)}</div> : null,
              attention: <div className="[&>*]:!mt-0"><NeedsAttention dl={dlD} storD={storD} reqs={reqD} svc={svcD} go={(sec) => { if (sec === "dashboard-services") document.getElementById("studio-services")?.scrollIntoView({ behavior: "smooth", block: "center" }); else setActive(sec); }} /></div>,
              vitals: <div className="[&>*]:!mt-0"><VitalsPanel /></div>,
              quick: <div className="[&>*]:!mt-0"><QuickActions /></div>,
            }} />
          <div className="mt-4 grid grid-cols-1 items-start gap-4 xl:grid-cols-2"><SentinelCard /><ScreenTimeToday /></div>
          </>
          )}
          </motion.div>
          </AnimatePresence>
        </main>
      </div>
      <RequestModal card={modal} onClose={() => setModal(null)} />
    </div>
  );
}
