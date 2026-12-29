import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import { inviteLink, reachNote, useShareableLibraries } from "../lib/invite";
import PushSettings from "../components/PushSettings";
import CinemaSetting from "../components/CinemaSetting";
import TrailerSetting from "../components/TrailerSetting";
import ThemeMusicSetting from "../components/ThemeMusicSetting";
import ScreenTimeSettings from "../components/ScreenTimeSettings";
import type { ContentFilter, MegaSettings, PlexLib, Profile, ServerStatus, SmartRule } from "../lib/api";
import Img from "../components/Img";
import { DrivesPanel, LibrariesPanel, SaveFoldersPanel } from "../components/LibraryManager";
import { LanguageSettings, MaintenancePanel, NetworkPanel, ServicesPanel, SignOutEverywhere } from "../components/SystemSettings";

const BLOCKABLE_GENRES = ["Horror", "Thriller", "Crime", "War", "Romance", "Mystery", "Western", "Musical", "Documentary", "Science Fiction", "Fantasy", "Action"];
const PROFANITY_LEVELS: { v: ContentFilter["profanity"]; label: string; sub: string }[] = [
  { v: "off", label: "Off", sub: "No muting" },
  { v: "light", label: "Light", sub: "Strongest words only" },
  { v: "standard", label: "Standard", sub: "Moderate + strong" },
  { v: "strict", label: "Strict", sub: "All profanity muted" },
  { v: "custom", label: "Custom", sub: "Pick exactly which words" },
];
// Per-category toggles (order + labels mirror the server's _PROF_CAT_ORDER).
const PROFANITY_CATS: { k: string; label: string; eg: string }[] = [
  { k: "fword", label: "F-word", eg: "fuck, motherfucker" },
  { k: "sexual", label: "Sexual / anatomical", eg: "whore, dick, bastard" },
  { k: "slur", label: "Slurs", eg: "racial / homophobic" },
  { k: "shit", label: "S-word", eg: "shit, bullshit" },
  { k: "bitch", label: "Bitch", eg: "bitch, son of a…" },
  { k: "ass", label: "Ass / asshole", eg: "ass, jackass" },
  { k: "damn", label: "Damn", eg: "damn, goddamn" },
  { k: "crude", label: "Crude / misc", eg: "piss, crap, bloody" },
  { k: "hell", label: "Hell", eg: "hell" },
];
const SCENE_CATS: { k: string; label: string }[] = [
  { k: "violence", label: "Graphic violence" },
  { k: "sexual", label: "Sexual content / nudity" },
  { k: "gore", label: "Gore" },
  { k: "drugs", label: "Drug use" },
  { k: "scary", label: "Intense / scary" },
];
const SEXUAL_LEVELS: { v: "light" | "standard" | "strict"; label: string; sub: string }[] = [
  { v: "light", label: "Explicit only", sub: "Graphic nudity & sex (exposed genitals)" },
  { v: "standard", label: "Standard", sub: "Nudity — bare breasts, butt, clear sex scenes" },
  { v: "strict", label: "Strict (kids)", sub: "Also suggestive — bra/underwear, strip scenes, bed makeouts" },
];
const DEFAULT_FILTER: ContentFilter = { on: false, profanity: "off", skip: {}, sexualLevel: "standard" };

function smartRuleDesc(r: SmartRule): string {
  const bits: string[] = [];
  if (r.genre) bits.push(r.genre);
  if (r.resolution) bits.push(r.resolution.toUpperCase());
  if (r.yearFrom || r.yearTo) bits.push(`${r.yearFrom || "…"}–${r.yearTo || "now"}`);
  if (r.minRating) bits.push(`${r.minRating}+ rating`);
  if (r.unwatched) bits.push("unwatched");
  return bits.join(" · ") || "custom rule";
}

/* Settings — Marquee's full control panel, organized like a real server's settings:
   General, Plex connection, Libraries, Playback, Artwork, Profiles, Security, Status.
   Left-nav tabs on desktop; a scrollable chip row on mobile. Readable type throughout. */

const SCALES = [
  { v: 0.9, label: "Compact" },
  { v: 1.0, label: "Default" },
  { v: 1.1, label: "Comfortable" },
  { v: 1.2, label: "Large" },
];
const QUALITIES = [
  { v: "original", label: "Original" },
  { v: "1080", label: "1080p" },
  { v: "720", label: "720p" },
  { v: "480", label: "480p" },
];
const PROFILE_COLORS = ["#8b6cff", "#38d39f", "#f2c14e", "#ff5d6c", "#4db5ff", "#d16bff"];
const MAP_KINDS: { kind: string; label: string; type: "movie" | "show" }[] = [
  { kind: "movies", label: "Movies", type: "movie" },
  { kind: "shows", label: "TV Shows", type: "show" },
  { kind: "kidsmovies", label: "Kids Movies", type: "movie" },
  { kind: "kidstv", label: "Kids TV", type: "show" },
  { kind: "comedy", label: "Comedy", type: "movie" },
  { kind: "documentaries", label: "Documentaries", type: "movie" },
  { kind: "anime", label: "Anime", type: "show" },
  { kind: "sports", label: "Sports", type: "movie" },
];
const TABS = ["General", "Libraries", "Drives & folders", "Plex", "Playback", "Artwork", "Profiles", "Filters", "Sharing", "Downloads", "Network", "Security", "Maintenance", "Updates", "Status"] as const;
type Tab = (typeof TABS)[number];
const slug = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-");

const inputCls = "w-full rounded-xl px-3.5 py-2.5 text-[14.5px] font-medium outline-none transition focus:border-white/25";
const inputStyle = { background: "var(--glass-field)", border: "1px solid rgba(255,255,255,0.09)", color: "var(--color-fog-100)" } as const;
const grad = "var(--ai,linear-gradient(135deg,#8b6cff,#d16bff))";

// Drawer nav: the 11 tabs grouped like a real settings app, each with an icon.
const NAV_GROUPS: { head: string; tabs: Tab[] }[] = [
  { head: "", tabs: ["General"] },
  { head: "Library", tabs: ["Libraries", "Drives & folders", "Playback", "Artwork", "Plex"] },
  { head: "People & content", tabs: ["Profiles", "Filters", "Sharing"] },
  { head: "System", tabs: ["Downloads", "Network", "Security", "Maintenance", "Updates", "Status"] },
];
const ic = (d: React.ReactNode) => <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{d}</svg>;
const TAB_ICON: Record<Tab, React.ReactNode> = {
  General: ic(<><circle cx="12" cy="12" r="3.2" /><path d="M12 3v2.5M12 18.5V21M4.5 7.5l1.8 1M17.7 15.5l1.8 1M4.5 16.5l1.8-1M17.7 8.5l1.8-1" /></>),
  Plex: ic(<><path d="M8 4h3l5 8-5 8H8l5-8z" /></>),
  "Drives & folders": ic(<><rect x="3" y="13" width="18" height="7" rx="2" /><path d="M5.5 13 7.4 5.6A2 2 0 0 1 9.3 4h5.4a2 2 0 0 1 1.9 1.6L18.5 13M7 16.5h.01" /></>),
  Libraries: ic(<><rect x="3" y="4" width="7" height="16" rx="1.4" /><rect x="13" y="4" width="7" height="16" rx="1.4" /></>),
  Playback: ic(<><circle cx="12" cy="12" r="9" /><path d="M10 9l5 3-5 3z" fill="currentColor" stroke="none" /></>),
  Artwork: ic(<><rect x="3" y="4" width="18" height="16" rx="2.2" /><circle cx="9" cy="10" r="1.6" /><path d="M4 18l5-5 4 4 3-3 4 4" /></>),
  Profiles: ic(<><circle cx="9" cy="8" r="3" /><path d="M3 20c0-3.3 2.7-5 6-5s6 1.7 6 5" /><path d="M16 11a3 3 0 0 0 0-6M21 20c0-2.6-1.4-4.2-3.5-4.8" /></>),
  Filters: ic(<><path d="M3 5h18l-7 8v5l-4 2v-7z" /></>),
  Sharing: ic(<><circle cx="18" cy="5" r="2.6" /><circle cx="6" cy="12" r="2.6" /><circle cx="18" cy="19" r="2.6" /><path d="M8.3 10.8l7.4-4.3M8.3 13.2l7.4 4.3" /></>),
  Downloads: ic(<><path d="M12 3v12M7 11l5 5 5-5" /><path d="M4 21h16" /></>),
  Network: ic(<><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.6 2.6 2.6 15.4 0 18M12 3c-2.6 2.6-2.6 15.4 0 18" /></>),
  Maintenance: ic(<><path d="M14.5 6.5a4 4 0 0 0-5.2 5.2L4 17l3 3 5.3-5.3a4 4 0 0 0 5.2-5.2l-2.6 2.6-2.4-.6-.6-2.4z" /></>),
  Security: ic(<><rect x="4.5" y="10" width="15" height="10" rx="2.2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></>),
  Updates: ic(<><path d="M12 4v10M8 11l4 4 4-4" /><path d="M5 19h14" /></>),
  Status: ic(<><path d="M3 12h4l2 6 4-14 2 8h6" /></>),
};

function Section({ title, desc, children }: { title: string; desc?: string; children: React.ReactNode }) {
  return (
    <section className="relative overflow-hidden rounded-2xl p-5 sm:p-6"
      style={{ background: "var(--glass-panel)", border: "1px solid var(--glass-line)", boxShadow: "var(--glass-shadow)" }}>
      <div className="pointer-events-none absolute inset-x-5 top-0 h-px" style={{ background: "linear-gradient(90deg,transparent,rgba(255,255,255,0.16),transparent)" }} />
      <h2 className="font-display text-[16px] font-bold tracking-tight sm:text-[17px]">{title}</h2>
      {desc ? <p className="mt-1.5 max-w-[64ch] text-[12.5px] leading-relaxed sm:text-[13px]" style={{ color: "var(--color-fog-500)" }}>{desc}</p> : null}
      <div className="mt-5 flex flex-col gap-4">{children}</div>
    </section>
  );
}
function Label({ children }: { children: React.ReactNode }) {
  return <div className="mb-1.5 text-[12.5px] font-semibold uppercase tracking-wide" style={{ color: "var(--color-fog-500)" }}>{children}</div>;
}
function Toggle({ on, onClick }: { on: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} role="switch" aria-checked={on}
      className="relative h-7 w-12 shrink-0 rounded-full transition"
      style={{ background: on ? grad : "rgba(255,255,255,0.15)", boxShadow: on ? "0 8px 20px -6px rgba(139,108,255,0.65), 0 0 0 1px rgba(255,255,255,0.1) inset" : "0 0 0 1px rgba(255,255,255,0.13) inset" }}>
      <span className="absolute top-1 h-5 w-5 rounded-full transition-all"
        style={{ left: on ? 26 : 4, background: "#fff", boxShadow: "0 2px 5px rgba(0,0,0,0.55)" }} />
    </button>
  );
}
function Row({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-4">
      <span>
        <span className="text-[14px] font-semibold">{title}</span>
        {sub ? <span className="mt-0.5 block text-[12.5px]" style={{ color: "var(--color-fog-500)" }}>{sub}</span> : null}
      </span>
      {children}
    </label>
  );
}
function Pills<T extends string | number>({ value, options, onPick }: { value: T; options: { v: T; label: string }[]; onPick: (v: T) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => {
        const on = value === o.v;
        return (
          <button key={String(o.v)} onClick={() => onPick(o.v)} className="rounded-xl px-4 py-2 text-[13.5px] font-bold transition active:scale-[0.97]"
            style={on ? { background: grad, color: "#fff", boxShadow: "0 10px 24px -8px rgba(139,108,255,0.7)" } : { background: "var(--glass-field)", color: "var(--color-fog-300)", border: "1px solid rgba(255,255,255,0.08)" }}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
// When the timed refresh runs next. It shares the Libraries list's own request, so it moves as
// soon as a new interval is saved.
function NextRefresh() {
  const { data } = useQuery({ queryKey: ["libraries"], queryFn: () => api.libraries(), refetchInterval: 20000 });
  const a = data?.auto;
  if (!a) return null;
  const mins = a.next ? Math.max(0, Math.round((a.next * 1000 - Date.now()) / 60000)) : null;
  return (
    <div className="mt-2 text-[12.5px]" style={{ color: "var(--color-fog-500)" }}>
      {mins === null ? "A refresh is running now." : mins < 1 ? "Next refresh in under a minute." : `Next refresh in about ${mins} min.`}
    </div>
  );
}
const btnSecondary = "rounded-xl px-5 py-2.5 text-[13.5px] font-bold transition disabled:opacity-50";
const btnSecondaryStyle = { background: "var(--glass-chip)", color: "var(--color-fog-100)", border: "1px solid rgba(255,255,255,0.12)" } as const;

export default function Settings() {
  const { data, refetch } = useQuery({ queryKey: ["settings"], queryFn: () => api.settings() });
  const statusQ = useQuery({ queryKey: ["status"], queryFn: () => api.status(), refetchInterval: 5000 });
  const profQ = useQuery({ queryKey: ["profiles"], queryFn: () => api.profiles() });
  // The open section lives in the address (/settings?tab=libraries) so it can be linked,
  // reloaded and stepped back to.
  const [sp, setSp] = useSearchParams();
  const tab: Tab = TABS.find((t) => slug(t) === (sp.get("tab") || "")) || "General";
  const setTab = (t: Tab) => setSp(t === "General" ? {} : { tab: slug(t) });

  const [name, setName] = useState("");
  const [plexUrl, setPlexUrl] = useState("");
  const [token, setToken] = useState("");
  const [tmdb, setTmdb] = useState("");
  const [fanart, setFanart] = useState("");
  const [sync, setSync] = useState(true);
  const [scale, setScale] = useState(1);
  const [hw, setHw] = useState<"auto" | "off">("auto");
  const [maxQ, setMaxQ] = useState("original");
  const [fsScan, setFsScan] = useState(true);
  const [collapseColl, setCollapseColl] = useState(true);
  const [disksAwake, setDisksAwake] = useState(false);
  const [watchFiles, setWatchFiles] = useState(true);
  const [allowDelete, setAllowDelete] = useState(false);
  const qc = useQueryClient();
  const [interval, setIntervalM] = useState(30);
  const [map, setMap] = useState<Record<string, string>>({});
  const [libs, setLibs] = useState<PlexLib[]>([]);
  const [testMsg, setTestMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const [saved, setSaved] = useState(false);
  const [pin, setPin] = useState("");
  const [pinMsg, setPinMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState("");
  const [smartColl, setSmartColl] = useState(false);
  const [smartRules, setSmartRules] = useState<SmartRule[]>([]);
  // Phones land on the SECTION LIST (the drawer), not inside "General" with every other section
  // hidden behind a menu button.
  const [browseAt, setBrowseAt] = useState("");
  const [audioLang, setAudioLang] = useState("eng");
  const [subLang, setSubLang] = useState("eng");
  const [subMode, setSubMode] = useState("off");
  const [drawerOpen, setDrawerOpen] = useState(() => typeof window !== "undefined" && window.innerWidth < 768 && !new URLSearchParams(window.location.search).get("tab"));

  useEffect(() => {
    if (!data) return;
    setName(data.server_name || "");
    setPlexUrl(data.plex_url || "");
    setSync(!!data.sync_art_to_plex);
    setScale(data.ui_scale || 1);
    setHw((data.hw_transcode as "auto" | "off") || "auto");
    setMaxQ(data.max_quality || "original");
    setFsScan(data.fs_scan !== false);
    setCollapseColl(data.collapse_collections !== false);
    setDisksAwake(!!data.disks_always_awake);
    setWatchFiles(data.watch_files !== false);
    setAllowDelete(!!data.allow_delete);
    setSmartColl(!!data.smart_collections);
    setSmartRules(data.smart_collection_rules || []);
    setIntervalM(data.scan_interval_min || 30);
    setAudioLang(data.audio_lang || "eng"); setSubLang(data.sub_lang || "eng"); setSubMode(data.sub_mode || "off");
    const m: Record<string, string> = {};
    for (const [k, v] of Object.entries(data.sections || {})) m[k] = v?.[0]?.[0] || "";
    setMap(m);
  }, [data]);

  const applyScale = (v: number) => {
    setScale(v);
    try { localStorage.setItem("mgx_uiscale", String(v)); (document.documentElement.style as unknown as { zoom: string }).zoom = String(v); } catch { /* */ }
  };

  const testPlex = async () => {
    setTesting(true); setTestMsg(null);
    const r = await api.plexTest(plexUrl, token || "").catch(() => ({ ok: false, libraries: [] as PlexLib[], name: "", error: "Request failed" }));
    setTesting(false);
    if (r.ok) { setLibs(r.libraries || []); setTestMsg({ ok: true, text: `Connected${r.name ? ` to ${r.name}` : ""} — ${r.libraries?.length || 0} libraries found.` }); }
    else setTestMsg({ ok: false, text: r.error || "Could not connect. Check the URL and token." });
  };

  const optionsFor = (type: string) => {
    const fromTest = libs.filter((l) => l.type === type);
    if (fromTest.length) return fromTest.map((l) => ({ key: l.key!, title: `${l.title}${l.count ? ` (${l.count})` : ""}` }));
    const cur = new Set(Object.values(map).filter(Boolean));
    return [...cur].map((k) => ({ key: k, title: `Section ${k}` }));
  };

  const save = async () => {
    // libraries added in Settings, Libraries are not in the list below: carry them over untouched
    const sections: Record<string, [string, string][]> = { ...(data?.sections || {}) };
    for (const mk of MAP_KINDS) sections[mk.kind] = map[mk.kind] ? [[map[mk.kind], mk.type]] : [];
    sections.kids = [...(sections.kidsmovies || []), ...(sections.kidstv || [])];
    const patch: Record<string, unknown> = {
      server_name: name, plex_url: plexUrl, sync_art_to_plex: sync, ui_scale: scale, sections,
      hw_transcode: hw, max_quality: maxQ, fs_scan: fsScan, scan_interval_min: interval, collapse_collections: collapseColl,
      disks_always_awake: disksAwake,
      ...(data && !data.plex_token ? { watch_files: watchFiles, allow_delete: allowDelete } : {}),
      audio_lang: audioLang, sub_lang: subLang, sub_mode: subMode,
      smart_collections: smartColl, smart_collection_rules: smartRules,
    };
    if (token) patch.plex_token = token;
    if (tmdb) patch.tmdb_key = tmdb;
    if (fanart) patch.fanart_key = fanart;
    await api.saveSettings(patch);
    setToken(""); setTmdb(""); setFanart("");
    setSaved(true); setTimeout(() => setSaved(false), 2500);
    refetch();
    qc.invalidateQueries({ queryKey: ["libraries"] }); qc.invalidateQueries({ queryKey: ["me"] });
  };

  const [pinSignout, setPinSignout] = useState(true);
  const changePin = async () => {
    const r: { ok: boolean; error?: string; signedOut?: boolean } = await api.setPin(pin, pinSignout).catch(() => ({ ok: false, error: "Failed" }));
    if (r.ok) { setPin(""); setPinMsg({ ok: true, text: r.signedOut ? "PIN updated. Other devices signed out." : "PIN updated." }); }
    else setPinMsg({ ok: false, text: r.error || "Couldn't update PIN." });
    setTimeout(() => setPinMsg(null), 3000);
  };

  const doAction = async (kind: "rescan" | "warm" | "clear") => {
    setBusy(kind);
    try {
      if (kind === "rescan") await api.rescan();
      else if (kind === "warm") await api.warmArtwork();
      else if (kind === "clear") await api.clearArtwork();
    } catch { /* */ }
    setTimeout(() => { setBusy(""); statusQ.refetch(); }, 800);
  };

  const s: MegaSettings | undefined = data;
  const noPlex = !!s && !s.plex_token;       // this server runs on its own library: leave Plex wording out
  const st: ServerStatus | undefined = statusQ.data;
  const secret = (set: boolean) => (set ? "•••••••••• (set — leave blank to keep)" : "not set");
  const mapType = useMemo(() => Object.fromEntries(MAP_KINDS.map((m) => [m.kind, m.type])), []);
  const importing = st?.import?.running;
  const warming = st?.warm?.running;
  const fmtMB = (mb?: number) => (mb == null ? "—" : mb > 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${Math.round(mb)} MB`);
  const showSave = tab !== "Profiles" && tab !== "Filters" && tab !== "Status" && tab !== "Security" && tab !== "Sharing" && tab !== "Drives & folders" && tab !== "Network" && tab !== "Maintenance" && tab !== "Updates"
    && !(noPlex && tab === "Downloads");     // each download service there has its own Save

  const pick = (t: Tab) => { setTab(t); setDrawerOpen(false); };
  const navCard = (mobile: boolean) => (
    <div className={"flex h-full min-h-0 flex-col " + (mobile ? "rounded-r-[26px]" : "rounded-2xl")}
      style={{
        background: mobile ? "linear-gradient(170deg, rgba(24,21,42,0.97), rgba(10,10,18,0.98))" : "linear-gradient(180deg, rgba(255,255,255,0.05), rgba(255,255,255,0.015))",
        border: "1px solid rgba(255,255,255,0.08)",
        borderLeft: mobile ? "none" : undefined,
        backdropFilter: mobile ? "blur(26px) saturate(1.3)" : undefined,
        boxShadow: mobile ? "40px 0 90px -20px rgba(0,0,0,0.8)" : "0 1px 0 rgba(255,255,255,0.05) inset",
      }}>
      {/* brand */}
      <div className="flex items-center gap-3 px-4 pb-3.5" style={{ paddingTop: mobile ? "calc(env(safe-area-inset-top,0px) + 18px)" : "16px" }}>
        <span className="grid h-9 w-9 place-items-center rounded-xl" style={{ background: grad, boxShadow: "0 10px 24px -6px rgba(139,108,255,0.6), inset 0 1px 0 rgba(255,255,255,0.35)" }}>
          <svg width="19" height="19" viewBox="0 0 24 24" fill="#fff"><path d="M4 5h16v3l-5 3 5 3v3H4v-3l5-3-5-3z" /></svg>
        </span>
        <div className="min-w-0 leading-none">
          <div className="truncate font-display text-[16px] font-extrabold tracking-tight">{name || "Marquee"}</div>
          <div className="mt-1 text-[10px] font-bold uppercase tracking-[0.16em]" style={{ color: "var(--color-fog-500)" }}>Settings</div>
        </div>
        {mobile ? (
          <button onClick={() => setDrawerOpen(false)} aria-label="Close" className="ml-auto grid h-8 w-8 place-items-center rounded-full" style={{ background: "rgba(255,255,255,0.08)", color: "var(--color-fog-200)" }}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3"><path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" /></svg>
          </button>
        ) : null}
      </div>
      {/* nav */}
      <nav className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-3">
        {NAV_GROUPS.map((g) => (
          <div key={g.head || "top"}>
            {g.head ? <div className="px-3 pb-1.5 pt-3.5 text-[10px] font-bold uppercase tracking-[0.14em]" style={{ color: "var(--color-fog-600,#6a6a80)" }}>{g.head}</div> : <div className="pt-1" />}
            {g.tabs.map((t) => {
              const on = tab === t;
              // a server that runs without Plex has nothing to be "down": no dot at all
              const plexDot = t === "Plex" && st?.plex_set !== false ? (st?.plex_ok ? "#5ad19a" : "#ff7a7a") : null;
              return (
                <button key={t} onClick={() => pick(t)}
                  className="relative mb-0.5 flex w-full items-center gap-3 rounded-[14px] px-3 py-2.5 text-left transition"
                  style={on ? { background: "linear-gradient(100deg, rgba(139,108,255,0.24), rgba(209,107,255,0.07))", boxShadow: "inset 0 0 0 1px rgba(139,108,255,0.35)" } : undefined}>
                  {on ? <span className="absolute left-0 top-1/2 h-5 w-1 -translate-y-1/2 rounded-full" style={{ background: grad, boxShadow: "0 0 12px 1px rgba(139,108,255,0.85)" }} /> : null}
                  <span className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-[9px]"
                    style={on ? { background: grad, color: "#fff", boxShadow: "0 8px 18px -6px rgba(139,108,255,0.6)" } : { background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.07)", color: "var(--color-fog-300)" }}>
                    {TAB_ICON[t]}
                  </span>
                  <span className="flex-1 text-[14px] font-semibold tracking-[-0.01em]" style={{ color: on ? "#fff" : "var(--color-fog-200)" }}>{t}</span>
                  {plexDot ? <span className="h-2 w-2 rounded-full" style={{ background: plexDot }} /> : null}
                </button>
              );
            })}
          </div>
        ))}
      </nav>
      {/* footer */}
      <div className="flex items-center gap-3 px-4 py-3.5" style={{ borderTop: "1px solid rgba(255,255,255,0.07)" }}>
        <span className="grid h-8 w-8 place-items-center rounded-full text-[13px] font-extrabold text-white" style={{ background: grad }}>{(name || "M")[0].toUpperCase()}</span>
        <div className="leading-tight">
          <div className="text-[13px] font-bold">Owner</div>
          <div className="text-[11px]" style={{ color: "var(--color-fog-500)" }}>PIN protected</div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="relative mx-auto max-w-[1120px] px-4 pb-[calc(env(safe-area-inset-bottom)+7rem)] pt-[calc(env(safe-area-inset-top)+6rem)] sm:px-8 lg:pb-16">
      {/* premium backdrop — a lifted deep-ink wash with a soft accent glow so the glass cards
          read cleanly instead of smudging into pure black. */}
      <div aria-hidden className="pointer-events-none fixed inset-0" style={{ zIndex: 0, background: "radial-gradient(1100px 620px at 18% -6%, rgba(139,108,255,0.16), transparent 58%), radial-gradient(900px 520px at 104% 0%, rgba(209,107,255,0.10), transparent 55%), linear-gradient(180deg, #0c0b16 0%, #09090f 60%, #08080d 100%)" }} />
      <div className="relative z-10">
      {/* app bar */}
      <div className="mb-6 flex items-center gap-3">
        <button onClick={() => setDrawerOpen(true)} aria-label="Menu"
          className="grid h-10 w-10 shrink-0 place-items-center rounded-[13px] transition active:scale-95 md:hidden"
          style={{ background: "var(--glass-chip)", border: "1px solid rgba(255,255,255,0.09)", color: "var(--color-fog-100)" }}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3"><path d="M4 7h16M4 12h16M4 17h16" strokeLinecap="round" /></svg>
        </button>
        <div className="min-w-0 flex-1">
          <div className="text-[10.5px] font-bold uppercase tracking-[0.16em]" style={{ color: "var(--color-fog-500)" }}>Settings</div>
          <h1 className="font-display text-[24px] font-bold leading-tight tracking-tight sm:text-[29px]">{tab}</h1>
        </div>

      </div>

      <div className="flex flex-col gap-6 md:flex-row md:items-start">
        {/* desktop pinned drawer */}
        <aside className="hidden md:sticky md:top-24 md:block md:max-h-[calc(100vh-7rem)] md:w-[238px] md:shrink-0 md:overflow-y-auto md:rounded-2xl [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {navCard(false)}
        </aside>

        {/* content */}
        <div className="flex min-w-0 flex-1 flex-col gap-4">
          {tab === "General" && (
            <>
              <Section title="General" desc="Basic identity and interface preferences.">
                <div>
                  <Label>Server name</Label>
                  <input className={inputCls} style={inputStyle} value={name} onChange={(e) => setName(e.target.value)} placeholder="Marquee" />
                </div>
                <div>
                  <Label>Font &amp; UI size</Label>
                  <Pills value={SCALES.find((o) => Math.abs(scale - o.v) < 0.001)?.v ?? 1} options={SCALES.map((o) => ({ v: o.v, label: `${o.label} ${Math.round(o.v * 100)}%` }))} onPick={applyScale} />
                </div>
              </Section>
            </>
          )}

          {tab === "General" && (
            <Section title="Notifications on this device" desc="Get a notification on this phone, tablet or computer when someone requests something, a movie, show or episode is added, or someone starts watching. Each device is switched on separately.">
              <PushSettings />
            </Section>
          )}

          {tab === "Plex" && (
            <>
            <Section title="Plex connection" desc={noPlex ? "Optional. Marquee runs on its own library here. If you also run Plex, connect it to bring in its libraries, details, artwork and watch history; Plex itself is not changed." : "Marquee imports your library, metadata and artwork from Plex. Paste your server URL and token, then test."}>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <Label>Plex server URL</Label>
                  <input className={inputCls} style={inputStyle} value={plexUrl} onChange={(e) => setPlexUrl(e.target.value)} placeholder="http://127.0.0.1:32400" />
                </div>
                <div>
                  <Label>Plex token</Label>
                  <input className={inputCls} style={inputStyle} type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder={s ? secret(s.plex_token) : ""} />
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <button onClick={testPlex} disabled={testing} className={btnSecondary} style={btnSecondaryStyle}>{testing ? "Testing…" : "Test connection"}</button>
                {testMsg ? <span className="text-[13px] font-semibold" style={{ color: testMsg.ok ? "#5ad19a" : "#ff7a7a" }}>{testMsg.text}</span> : null}
                <span className="ml-auto flex items-center gap-2 text-[12.5px] font-semibold" style={{ color: st?.plex_ok ? "#5ad19a" : "var(--color-fog-500)" }}>
                  <span className="h-2 w-2 rounded-full" style={{ background: st?.plex_ok ? "#5ad19a" : st?.plex_set === false ? "rgba(255,255,255,0.28)" : "#ff7a7a" }} />
                  {st?.plex_ok ? "Connected" : st?.plex_set === false ? "Not set up" : "Not reachable"}
                </span>
              </div>
            </Section>
              {noPlex && !libs.length ? null : (
              <Section title="Library mapping" desc="Optional. If you use Plex, match each of its libraries to one of Marquee's. Test the connection to pick them by name.">
                <div className="grid gap-3 sm:grid-cols-2">
                  {MAP_KINDS.map((mk) => (
                    <div key={mk.kind} className="flex items-center gap-3">
                      <span className="w-32 shrink-0 text-[13.5px] font-semibold" style={{ color: "var(--color-fog-300)" }}>{mk.label}</span>
                      <select className="flex-1 rounded-xl px-3 py-2 text-[13.5px] font-medium outline-none" style={inputStyle}
                        value={map[mk.kind] || ""} onChange={(e) => setMap((m) => ({ ...m, [mk.kind]: e.target.value }))}>
                        <option value="">— none —</option>
                        {optionsFor(mapType[mk.kind]).map((o) => <option key={o.key} value={o.key}>{o.title}</option>)}
                      </select>
                    </div>
                  ))}
                </div>
              </Section>
              )}
            </>
          )}

          {tab === "Libraries" && (
            <>
              <LibrariesPanel onBrowse={(p) => { setBrowseAt(p); setTab("Drives & folders"); }} />
              <SaveFoldersPanel />
              <Section title="Library options" desc="How Marquee keeps its index up to date. Press Save after changing these.">
                <Row title="Group movies into collections" sub={noPlex ? "Show one collection card instead of every film inside it when browsing a library." : "Show one collection card instead of every film inside it when browsing a library (like Plex)."}>
                  <Toggle on={collapseColl} onClick={() => setCollapseColl((x) => !x)} />
                </Row>
                {noPlex ? null : (
                <Row title="Read library folders directly" sub="Find films and episodes that are in your folders even when Plex does not list them. Always on when Plex is not connected.">
                  <Toggle on={fsScan} onClick={() => setFsScan((x) => !x)} />
                </Row>
                )}
                <Row title="Keep library disks awake" sub="Read a little from every library disk all day so none is asleep when someone presses Play. Off: only while Marquee is in use.">
                  <Toggle on={disksAwake} onClick={() => setDisksAwake((x) => !x)} />
                </Row>
                {noPlex ? (
                <Row title="Notice new files right away" sub="Reads a library within about a minute of a file being added or removed. While nobody is using Marquee it waits for the timer below, unless the disks are kept awake.">
                  <Toggle on={watchFiles} onClick={() => setWatchFiles((x) => !x)} />
                </Row>
                ) : null}
                <div>
                  <Label>Auto-refresh every</Label>
                  <Pills value={interval} options={[{ v: 15, label: "15 min" }, { v: 30, label: "30 min" }, { v: 60, label: "1 hour" }, { v: 180, label: "3 hours" }]} onPick={setIntervalM} />
                  {noPlex ? <NextRefresh /> : null}
                </div>
                {noPlex ? (
                <Row title="Allow deleting files" sub="Adds Delete to a title's menu, for you and for members with full access. It removes the files from your disk for good.">
                  <Toggle on={allowDelete} onClick={() => setAllowDelete((x) => !x)} />
                </Row>
                ) : null}
              </Section>
              <Section title="Smart collections" desc="Virtual, auto-updating rails built from rules (e.g. Unwatched in 4K, '90s Action). They appear as extra rows on Home and in each library when turned on, and only when at least five titles match. Your own collections are never changed.">
                <Row title="Enable smart collections" sub="Off by default. Your existing collections are untouched either way.">
                  <Toggle on={smartColl} onClick={() => setSmartColl((x) => !x)} />
                </Row>
                {smartColl ? (
                  <div className="flex flex-col gap-2 border-t pt-4" style={{ borderColor: "rgba(255,255,255,0.06)" }}>
                    <div className="text-[12px] font-semibold uppercase tracking-wide" style={{ color: "var(--color-fog-500)" }}>Which rails show</div>
                    {smartRules.map((r, i) => (
                      <div key={r.id} className="flex items-center justify-between gap-3 rounded-xl px-3 py-2.5" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)" }}>
                        <div>
                          <div className="text-[13.5px] font-bold">{r.name}</div>
                          <div className="text-[11.5px]" style={{ color: "var(--color-fog-600,#6a6a80)" }}>{smartRuleDesc(r)}</div>
                        </div>
                        <Toggle on={r.on !== false} onClick={() => setSmartRules((rs) => rs.map((x, j) => j === i ? { ...x, on: x.on === false } : x))} />
                      </div>
                    ))}
                  </div>
                ) : null}
              </Section>
            </>
          )}

          {tab === "Downloads" && <ServicesPanel />}
          {tab === "Network" && <NetworkPanel />}
          {tab === "Maintenance" && <MaintenancePanel />}
          {tab === "Drives & folders" && <DrivesPanel start={browseAt} onStartUsed={() => setBrowseAt("")} />}

          {tab === "Playback" && (
            <Section title="Languages" desc="What a title starts with. Anyone can still switch sound or subtitles while watching, and a choice made during a series is remembered for that series.">
              <LanguageSettings audio={audioLang} sub={subLang} mode={subMode} onAudio={setAudioLang} onSub={setSubLang} onMode={setSubMode} />
            </Section>
          )}
          {tab === "Playback" && (
            <Section title="Playback & transcoding" desc={noPlex ? "Files that a device can play directly are sent as they are; everything else is converted while it plays." : "Marquee streams with its own built-in transcoder — it doesn't use Plex's. Files that a device can play directly are sent as-is; everything else is transcoded on the fly."}>
              <Row title="Hardware transcoding" sub="Use the GPU (NVIDIA/Intel/AMD) when available for fast, low-CPU transcoding. Turn off to force software (x264).">
                <Toggle on={hw === "auto"} onClick={() => setHw((x) => (x === "auto" ? "off" : "auto"))} />
              </Row>
              <TrailerSetting />
              <ThemeMusicSetting />
              <CinemaSetting />
              <div>
                <Label>Maximum streaming quality</Label>
                <Pills value={maxQ} options={QUALITIES} onPick={setMaxQ} />
                <p className="mt-2 text-[12.5px]" style={{ color: "var(--color-fog-500)" }}>Caps the quality offered to players. “Original” streams the source quality (direct play when possible).</p>
              </div>
              <div className="flex items-center justify-between gap-4 rounded-2xl px-4 py-3" style={{ background: "var(--glass-field)", border: "1px solid rgba(255,255,255,0.06)" }}>
                <span className="text-[13.5px] font-semibold" style={{ color: "var(--color-fog-300)" }}>Converting video now</span>
                <span className="flex flex-wrap items-center justify-end gap-2 text-right text-[13px] font-bold">
                  <span className="rounded-md px-2 py-0.5 text-[11px] font-bold" style={{ background: st?.hardware ? "rgba(56,211,159,0.15)" : "rgba(255,255,255,0.08)", color: st?.hardware ? "#5ad19a" : "var(--color-fog-300)" }}>{st?.hardware ? "GPU" : "CPU"}</span>
                  <span style={{ color: "var(--color-fog-200)" }}>{st ? st.encoder_name || st.encoder : "…"}</span>
                  {st?.hardware && st.encoder_name ? <span className="font-mono text-[11.5px] font-medium" style={{ color: "var(--color-fog-500)" }}>{st.encoder}</span> : null}
                </span>
              </div>
              {st && st.hw_setting && st.hw_setting !== hw ? (
                <p className="-mt-2 text-[12.5px]" style={{ color: "var(--color-fog-500)" }}>Save to apply the change above.</p>
              ) : st && hw === "auto" && !st.hardware ? (
                <p className="-mt-2 text-[12.5px]" style={{ color: "var(--color-fog-500)" }}>No graphics card that can convert video was found on this server, so the processor is doing it.</p>
              ) : null}
            </Section>
          )}

          {tab === "Artwork" && (
            <>
              <Section title="Artwork sources" desc="Marquee pulls clean posters, backgrounds and logos from TMDB and fanart.tv. Both keys are free; add them for the best logo art.">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <Label>TMDB API key</Label>
                    <input className={inputCls} style={inputStyle} type="password" value={tmdb} onChange={(e) => setTmdb(e.target.value)} placeholder={s ? secret(s.tmdb_key) : ""} />
                  </div>
                  <div>
                    <Label>fanart.tv API key</Label>
                    <input className={inputCls} style={inputStyle} type="password" value={fanart} onChange={(e) => setFanart(e.target.value)} placeholder={s ? secret(s.fanart_key) : ""} />
                  </div>
                </div>
                {noPlex ? null : (
                <Row title="Sync artwork changes back to Plex" sub="When you change art in Marquee, push it up so Plex apps see it too.">
                  <Toggle on={sync} onClick={() => setSync((x) => !x)} />
                </Row>
                )}
              </Section>
              <Section title="Artwork cache" desc={noPlex ? "Every poster and backdrop is stored on this server so the app is fast. It fills automatically as your library is scanned." : "Every poster and backdrop is stored on this server so the app is fast and works without Plex. It fills automatically as your library imports."}>
                <div className="flex items-center justify-between gap-4 rounded-2xl px-4 py-3" style={{ background: "var(--glass-field)", border: "1px solid rgba(255,255,255,0.06)" }}>
                  <span className="text-[13.5px] font-semibold" style={{ color: "var(--color-fog-300)" }}>Cached images</span>
                  <span className="text-[13px] font-bold" style={{ color: "var(--color-fog-200)" }}>
                    {st ? `${st.imgcache.files.toLocaleString()} · ${fmtMB(st.imgcache.size_mb)}` : "…"}
                    {warming ? <span className="ml-2" style={{ color: "#8b6cff" }}>warming {st?.warm?.total ? Math.round((100 * st.warm.done) / st.warm.total) : 0}%</span> : null}
                  </span>
                </div>
                <div className="flex flex-wrap gap-3">
                  <button onClick={() => doAction("warm")} disabled={!!warming || busy === "warm"} className={btnSecondary} style={btnSecondaryStyle}>{warming ? "Warming…" : "Download all artwork now"}</button>
                  <button onClick={() => doAction("clear")} disabled={busy === "clear"} className={btnSecondary} style={{ ...btnSecondaryStyle, color: "#ff9a9a" }}>Clear &amp; rebuild cache</button>
                </div>
              </Section>
            </>
          )}

          {tab === "Profiles" && <ProfilesPanel profQ={profQ} />}

          {tab === "Filters" && <><LibraryScanPanel /><SubtitlesPanel /><SceneDetectionPanel /><ScanTitlePanel /><FiltersPanel /></>}

          {tab === "Updates" && <UpdatePanel />}

          {tab === "Sharing" && <SharingPanel />}

          {tab === "Security" && (
            <>
              <Section title="Security" desc="The PIN gates access to your library. 4–8 digits.">
                <div className="flex flex-wrap items-end gap-3">
                  <div>
                    <Label>New PIN</Label>
                    <input className={inputCls + " w-40"} style={inputStyle} inputMode="numeric" type="password" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 8))} placeholder="••••" />
                  </div>
                  <button onClick={changePin} disabled={pin.length < 4} className={btnSecondary} style={btnSecondaryStyle}>Change PIN</button>
                  {pinMsg ? <span className="text-[13px] font-semibold" style={{ color: pinMsg.ok ? "#5ad19a" : "#ff7a7a" }}>{pinMsg.text}</span> : null}
                </div>
                <label className="mt-4 flex cursor-pointer items-center gap-2.5 text-[13.5px]" style={{ color: "var(--color-fog-200)" }}>
                  <input id="pin-signout" type="checkbox" className="h-4 w-4 accent-[#8b6cff]" checked={pinSignout} onChange={(e) => setPinSignout(e.target.checked)} />
                  Sign out devices that used the old PIN
                </label>
              </Section>
              <SignOutEverywhere />
            </>
          )}

          {tab === "Status" && (
            <Section title="Status" desc="A live look at your Marquee server.">
              <div className="grid gap-2.5 text-[13.5px]">
                <StatRow k="Plex connection" v={st?.plex_ok ? "Connected" : st?.plex_set === false ? "Not used (Marquee runs on its own library)" : "Not reachable"} good={st?.plex_ok} />
                <StatRow k="Movies" v={st ? st.catalog.movies.toLocaleString() : "—"} />
                <StatRow k="Shows" v={st ? st.catalog.shows.toLocaleString() : "—"} />
                <StatRow k="Collections" v={st ? String(st.catalog.collections) : "—"} />
                <StatRow k="Catalog database" v={st ? `${st.catalog.size_mb} MB` : "—"} />
                <StatRow k="Artwork cache" v={st ? `${st.imgcache.files.toLocaleString()} images · ${fmtMB(st.imgcache.size_mb)}` : "—"} />
                <StatRow k="Video encoder" v={st ? (st.encoder_name ? `${st.encoder_name}${st.hardware ? ` (${st.encoder})` : ""}` : `${st.encoder}${st.hardware ? " (GPU)" : " (CPU)"}`) : "—"} />
                <StatRow k="Profiles" v={st ? String(st.profiles) : "—"} />
                <StatRow k="Data directory" v={st?.data_dir || s?.data_dir || "—"} mono />
                {importing ? <StatRow k="Import" v={`running — ${st?.import?.phase}`} good /> : null}
              </div>
            </Section>
          )}

          {showSave && (
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button onClick={save} className="rounded-xl px-6 py-3 text-[14.5px] font-bold text-white transition active:scale-95" style={{ background: grad, boxShadow: "0 12px 32px rgba(139,108,255,0.45)" }}>Save changes</button>
              {saved ? <span className="text-[13.5px] font-semibold" style={{ color: "#5ad19a" }}>Saved. In effect now.</span> : null}
            </div>
          )}
        </div>
      </div>
      </div>

      {/* mobile slide-out drawer */}
      {drawerOpen ? (
        <div className="fixed inset-0 z-[80] md:hidden">
          <div onClick={() => setDrawerOpen(false)} className="absolute inset-0" style={{ background: "rgba(4,4,9,0.55)", backdropFilter: "blur(3px)", animation: "mgxfade .2s ease" }} />
          <div className="absolute inset-y-0 left-0 w-[82%] max-w-[320px]" style={{ animation: "mgxdrawer .24s cubic-bezier(0.22,1,0.36,1)" }}>
            {navCard(true)}
          </div>
          <style>{"@keyframes mgxdrawer{from{transform:translateX(-100%)}to{transform:translateX(0)}}@keyframes mgxfade{from{opacity:0}to{opacity:1}}"}</style>
        </div>
      ) : null}
    </div>
  );
}

/* A comma-separated word list. The text being typed is kept as typed (commas and spaces
   included); only the cleaned list is handed up, so typing "shut up, " no longer eats itself. */
function WordsInput({ words, onWords }: { words: string[]; onWords: (w: string[]) => void }) {
  const [text, setText] = useState(words.join(", "));
  return (
    <input className={inputCls + " !text-[13px]"} style={inputStyle} placeholder="Separate with commas, for example: idiot, stupid, shut up"
      value={text} autoCapitalize="off" autoCorrect="off" spellCheck={false}
      onChange={(e) => { setText(e.target.value); onWords(e.target.value.split(",").map((w) => w.trim().toLowerCase()).filter(Boolean)); }}
      onBlur={() => setText(text.split(",").map((w) => w.trim()).filter(Boolean).join(", "))} />
  );
}

function StatRow({ k, v, good, mono }: { k: string; v: string; good?: boolean; mono?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-4 border-b py-2 last:border-0" style={{ borderColor: "rgba(255,255,255,0.05)" }}>
      <span style={{ color: "var(--color-fog-500)" }}>{k}</span>
      <span className={`font-semibold ${mono ? "font-mono text-[12px]" : ""}`} style={{ color: good ? "#5ad19a" : "var(--color-fog-200)" }}>{v}</span>
    </div>
  );
}

function ProfilesPanel({ profQ }: { profQ: { data?: { profiles: Profile[]; current: string | null }; refetch: () => void } }) {
  const profiles = profQ.data?.profiles || [];
  const [adding, setAdding] = useState(false);
  const [nm, setNm] = useState("");
  const [color, setColor] = useState(PROFILE_COLORS[0]);
  const [kid, setKid] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);

  const add = async () => {
    if (!nm.trim()) return;
    await api.createProfile(nm.trim(), color, kid, false).catch(() => {});
    setNm(""); setKid(false); setColor(PROFILE_COLORS[0]); setAdding(false); profQ.refetch();
  };
  const del = async (id: string) => {
    await api.deleteProfile(id).catch(() => {});
    profQ.refetch();
  };
  const saveEdit = async (p: Profile, patch: { name?: string; kid?: boolean; color?: string; maxRating?: string; libs?: string[]; pin?: string; blockGenres?: string[]; filter?: ContentFilter }) => {
    await api.updateProfile(p.id, patch).catch(() => {});
    setEditing(null); profQ.refetch();
  };

  return (
    <Section title="Profiles" desc="Everyone who watches gets their own profile — separate Continue Watching and a Kids mode that only shows kid-safe libraries.">
      <div className="flex flex-col gap-2.5">
        {profiles.map((p) => (
          <div key={p.id} className="flex items-center gap-3 rounded-2xl p-3" style={{ background: "var(--glass-field)", border: "1px solid rgba(255,255,255,0.06)" }}>
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-[14px] font-bold text-white" style={{ background: p.color }}>{(p.name || "?")[0].toUpperCase()}</span>
            {editing === p.id ? (
              <EditProfile p={p} onSave={saveEdit} onCancel={() => setEditing(null)} />
            ) : (
              <>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-[14.5px] font-semibold">{p.name}</span>
                    {p.locked ? <span title="PIN locked" style={{ color: "var(--color-fog-500)" }}>🔒</span> : null}
                  </div>
                  <div className="mt-0.5 flex flex-wrap gap-1.5 text-[11.5px] font-semibold">
                    {p.kid ? <span className="rounded-md px-1.5 py-0.5" style={{ background: "rgba(56,211,159,0.15)", color: "#5ad19a" }}>Kids</span> : null}
                    {p.maxRating ? <span className="rounded-md px-1.5 py-0.5" style={{ background: "rgba(255,255,255,0.08)", color: "var(--color-fog-300)" }}>≤ {p.maxRating}</span> : null}
                    {p.filter?.on ? <span className="rounded-md px-1.5 py-0.5" style={{ background: "rgba(139,108,255,0.18)", color: "#c7b6ff" }}>Content filter</span> : null}
                    {p.blockGenres?.length ? <span className="rounded-md px-1.5 py-0.5" style={{ background: "rgba(255,93,108,0.15)", color: "#ff9aa4" }}>{p.blockGenres.length} genre{p.blockGenres.length === 1 ? "" : "s"} blocked</span> : null}
                    {!p.kid && !p.maxRating && !p.filter?.on && !p.blockGenres?.length ? <span style={{ color: "var(--color-fog-600,#6a6a80)" }}>Full access</span> : null}
                  </div>
                </div>
                <button onClick={() => setEditing(p.id)} className="rounded-lg px-3 py-1.5 text-[12.5px] font-bold" style={btnSecondaryStyle}>Edit</button>
                <button onClick={() => del(p.id)} className="rounded-lg px-3 py-1.5 text-[12.5px] font-bold" style={{ ...btnSecondaryStyle, color: "#ff9a9a" }}>Remove</button>
              </>
            )}
          </div>
        ))}
      </div>

      {adding ? (
        <div className="flex flex-col gap-3 rounded-2xl p-4" style={{ background: "var(--glass-field)", border: "1px solid rgba(255,255,255,0.08)" }}>
          <input className={inputCls} style={inputStyle} value={nm} onChange={(e) => setNm(e.target.value.slice(0, 20))} placeholder="Name" autoFocus />
          <div className="flex flex-wrap items-center gap-2">
            {PROFILE_COLORS.map((c) => (
              <button key={c} onClick={() => setColor(c)} className="h-7 w-7 rounded-full transition" style={{ background: c, outline: color === c ? "2px solid #fff" : "none", outlineOffset: 2 }} />
            ))}
          </div>
          <Row title="Kids profile" sub="Only kid-safe libraries; no Studio or grown-up sections."><Toggle on={kid} onClick={() => setKid((x) => !x)} /></Row>
          <div className="flex gap-2">
            <button onClick={add} disabled={!nm.trim()} className="rounded-xl px-5 py-2.5 text-[13.5px] font-bold text-white disabled:opacity-40" style={{ background: grad }}>Add profile</button>
            <button onClick={() => setAdding(false)} className={btnSecondary} style={btnSecondaryStyle}>Cancel</button>
          </div>
        </div>
      ) : (
        <button onClick={() => setAdding(true)} className="self-start rounded-xl px-5 py-2.5 text-[13.5px] font-bold" style={btnSecondaryStyle}>+ Add profile</button>
      )}
    </Section>
  );
}

function SubtitlesPanel() {
  const { data: st, refetch } = useQuery({ queryKey: ["subgen"], queryFn: () => api.subgenStatus(), refetchInterval: 4000 });
  const [busy, setBusy] = useState(false);
  const bulkRunning = !!st?.bulk.running;
  const toggle = async () => { if (!st) return; setBusy(true); await api.subgenSet(!st.enabled).catch(() => {}); refetch(); setBusy(false); };
  const bulk = async () => { setBusy(true); await (bulkRunning ? api.subgenBulkStop() : api.subgenBulk()).catch(() => {}); refetch(); setBusy(false); };
  return (
    <Section title="Subtitles" desc="The language filter reads a title's subtitles to find swear words — so every title needs them. Marquee generates subtitles locally (on your machine, no account, no cloud) for anything that ships without them.">
      {st && !st.available ? (
        <div className="rounded-xl px-4 py-3 text-[13px]" style={{ background: "rgba(245,180,80,0.08)", border: "1px solid rgba(245,180,80,0.22)", color: "#e8b65a" }}>
          Not installed here. Writing subtitles needs the extra packages described under Library content scan, above.
        </div>
      ) : (
        <>
          <Row title="Auto-generate subtitles" sub="When a title has no subtitles, transcribe its audio so the content filter works. On by default.">
            <Toggle on={!!st?.enabled} onClick={toggle} />
          </Row>
          <div className="flex flex-wrap items-center gap-3">
            <button onClick={bulk} disabled={busy || !st?.enabled} className="rounded-xl px-5 py-2.5 text-[13.5px] font-bold text-white disabled:opacity-50" style={{ background: bulkRunning ? "#ff5d6c" : grad }}>
              {bulkRunning ? "Stop" : "Generate for my whole library"}
            </button>
            <span className="text-[12.5px]" style={{ color: "var(--color-fog-500)" }}>Runs in the background (~a couple minutes per movie). Titles are also done automatically when played.</span>
          </div>
        </>
      )}
    </Section>
  );
}

function SceneDetectionPanel() {
  const { data: st, refetch } = useQuery({ queryKey: ["vision"], queryFn: () => api.visionStatus(), refetchInterval: 4000 });
  const [busy, setBusy] = useState(false);
  const bulkRunning = !!st?.bulk.running;
  const toggle = async () => { if (!st) return; setBusy(true); await api.visionSet(!st.enabled).catch(() => {}); refetch(); setBusy(false); };
  const bulk = async () => { setBusy(true); await (bulkRunning ? api.visionBulkStop() : api.visionBulk()).catch(() => {}); refetch(); setBusy(false); };
  if (st && !st.available) return null;
  return (
    <Section title="AI scene detection" desc="This is what ClearPlay/VidAngel pay people to do by hand — we do it automatically. An on-device vision model scans each movie's frames and flags nudity / sexual content into skip scenes (tagged 'Sexual content', so your profile toggles control it). Runs on CPU, in parallel with subtitle generation.">
      <Row title="Detect objectionable scenes" sub="Scan movies for nudity and auto-create skip scenes. Catches most, not perfect — hand-marking stays available as a backup.">
        <Toggle on={!!st?.enabled} onClick={toggle} />
      </Row>
      <div className="flex flex-wrap items-center gap-3">
        <button onClick={bulk} disabled={busy || !st?.enabled} className="rounded-xl px-5 py-2.5 text-[13.5px] font-bold text-white disabled:opacity-50" style={{ background: bulkRunning ? "#ff5d6c" : grad }}>
          {bulkRunning ? "Stop" : "Scan my whole movie library"}
        </button>
        <span className="text-[12.5px]" style={{ color: "var(--color-fog-500)" }}>Big job (several minutes per movie), runs in the background on CPU.</span>
      </div>
    </Section>
  );
}

function ScanTitlePanel() {
  const [q, setQ] = useState("");
  const [deb, setDeb] = useState("");
  const [done, setDone] = useState<Record<string, string>>({});
  useEffect(() => { const t = setTimeout(() => setDeb(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  const { data, isFetching } = useQuery({ queryKey: ["scan-search", deb], queryFn: () => api.search(deb), enabled: deb.length >= 2 });
  const scan = async (id: string) => {
    setDone((d) => ({ ...d, [id]: "…" }));
    const r: Awaited<ReturnType<typeof api.filterPrepare>> = await api.filterPrepare(id).catch(() => ({ ok: false, subs: false, vision: false }));
    const bits = [r.subs && "subtitles", r.vision && "scenes"].filter(Boolean).join(" + ");
    setDone((d) => ({ ...d, [id]: r.ok ? (bits ? "Scanning…" : r.read ? "Subtitles read ✓" : r.need ? "No subtitles in the file" : "Ready ✓") : "Failed" }));
  };
  const { data: eng } = useQuery({ queryKey: ["filter-progress"], queryFn: () => api.filterProgress(), staleTime: 3000 });
  const bare = !!eng && !eng.vision.available && !eng.subs.available;
  const items = (data?.items ?? []).slice(0, 8);
  return (
    <Section title="Scan a specific title" desc={bare ? "Read one film's or show's own subtitles for the language filter now, instead of when it is first played." : "Prepare one movie or show for filtering right now — generate its subtitles and scan it for scenes, without waiting for the library pass."}>
      <div className="relative">
        <input className={inputCls} style={inputStyle} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your library…" />
        {isFetching ? <svg className="animate-spin absolute right-3 top-1/2 -translate-y-1/2" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={ACCENT} strokeWidth="2.6"><path d="M12 3a9 9 0 1 0 9 9" strokeLinecap="round" /></svg> : null}
      </div>
      {deb.length >= 2 && items.length ? (
        <div className="flex flex-col gap-2">
          {items.map((it) => (
            <div key={it.id} className="flex items-center gap-3 rounded-xl p-2.5" style={{ background: "var(--glass-field)", border: "1px solid rgba(255,255,255,0.06)" }}>
              {it.poster ? <Img src={it.poster} alt="" className="h-12 w-8 shrink-0 rounded object-cover ring-1 ring-white/10" /> : <span className="h-12 w-8 shrink-0 rounded ring-1 ring-white/10" style={{ background: "rgba(255,255,255,0.05)" }} />}
              <div className="min-w-0 flex-1"><div className="truncate text-[13.5px] font-bold">{it.title}</div><div className="text-[12px]" style={{ color: "var(--color-fog-500)" }}>{it.kind === "show" ? "Series" : "Movie"}{it.year ? ` · ${it.year}` : ""}</div></div>
              {done[it.id] ? <span className="shrink-0 text-[12px] font-bold" style={{ color: done[it.id].includes("ail") ? "#ff8a8a" : done[it.id].startsWith("No ") ? "#e8b65a" : GREEN }}>{done[it.id]}</span>
                : <button onClick={() => scan(it.id)} className="shrink-0 rounded-lg px-3.5 py-2 text-[12.5px] font-bold text-white" style={{ background: grad }}>Scan</button>}
            </div>
          ))}
        </div>
      ) : deb.length >= 2 && !isFetching ? <div className="text-[13px]" style={{ color: "var(--color-fog-500)" }}>No matches.</div> : null}
    </Section>
  );
}

const Dot = ({ color }: { color: string }) => <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: color }} />;
const ACCENT = "#8b6cff", GREEN = "#38d39f";

function ScanLane({ label, running, queued, done, bulk, enabled, available }: { label: string; running: string | null; queued: number; done?: number; bulk: boolean; enabled: boolean; available: boolean }) {
  const busy = !!running;
  const sub = !available ? "Needs the extra packages" : !enabled ? "Turned off" : busy ? `${queued} queued${done != null ? ` · ${done} done this session` : ""}` : bulk ? "Starting…" : queued ? `${queued} queued` : "Idle";
  return (
    <div className="rounded-[15px] p-4" style={{ background: "rgba(255,255,255,0.045)", border: "1px solid rgba(255,255,255,0.09)", boxShadow: "0 1px 0 rgba(255,255,255,0.05) inset" }}>
      <div className="mb-1.5 flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-[0.06em]" style={{ color: "var(--color-fog-500)" }}>
        {busy ? <svg className="animate-spin shrink-0" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke={ACCENT} strokeWidth="3"><path d="M12 3a9 9 0 1 0 9 9" strokeLinecap="round" /></svg> : <Dot color={enabled && available ? ACCENT : "var(--color-fog-500)"} />}
        {label}
      </div>
      <div className="truncate text-[14px] font-extrabold" title={running || undefined}>{busy ? running : "—"}</div>
      <div className="text-[12px]" style={{ color: "var(--color-fog-500)" }}>{sub}</div>
    </div>
  );
}

function LibraryScanPanel() {
  const { data: p } = useQuery({ queryKey: ["filter-progress"], queryFn: () => api.filterProgress(), refetchInterval: 3000 });
  if (!p) return null;
  const active = !!(p.vision.bulk || p.subs.bulk || p.vision.running || p.subs.running);
  const pct = Math.max(0, Math.min(100, p.pct));
  // Neither engine is installed (the ready-made image leaves them out): nothing is being scanned,
  // so the page says what is missing and how to get it instead of a counter that never moves.
  if (!p.vision.available && !p.subs.available) return (
    <Section title="Library content scan" desc="Writing subtitles for titles that have none, and finding scenes to skip by itself, need two large extra packages. This install does not have them, so nothing is being scanned.">
      <ExtraPackages />
      <p className="text-[12.5px] leading-relaxed" style={{ color: "var(--color-fog-500)" }}>
        Everything else on this page works without them: the language filter reads the subtitles a file already has, filter lists can be loaded below, and scenes can be marked by hand while watching.
      </p>
    </Section>
  );
  return (
    <Section title="Library content scan" desc="Marquee is pre-scanning your whole library so filtered playback starts instantly — no waiting the first time someone presses play. This runs in the background on your server and picks up where it left off after a restart.">
      <style>{"@keyframes mxpulse{0%{box-shadow:0 0 0 0 rgba(52,217,160,.6)}70%{box-shadow:0 0 0 8px rgba(52,217,160,0)}100%{box-shadow:0 0 0 0 rgba(52,217,160,0)}}"}</style>
      <div className="relative overflow-hidden rounded-[20px] p-5"
        style={{ background: "radial-gradient(130% 130% at 100% 0%, rgba(209,107,255,0.16), transparent 55%), linear-gradient(180deg, rgba(139,108,255,0.13), rgba(255,255,255,0.015))", border: "1px solid rgba(139,108,255,0.3)", boxShadow: "0 30px 60px -34px rgba(139,108,255,0.5), 0 1px 0 rgba(255,255,255,0.08) inset" }}>
        {active ? (
          <div className="absolute right-4 top-4 flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wide" style={{ color: GREEN, background: "rgba(52,217,160,0.13)", border: "1px solid rgba(52,217,160,0.3)" }}>
            <span className="h-[7px] w-[7px] rounded-full" style={{ background: GREEN, animation: "mxpulse 1.8s infinite" }} /> Scanning
          </div>
        ) : null}
        <div className="text-[11px] font-bold uppercase tracking-[0.1em]" style={{ color: "var(--color-fog-400,#9a9ab0)" }}>Titles left to scan</div>
        <div className="mt-1 text-[48px] font-black leading-[0.95] tracking-tight tabular-nums" style={{ color: "#ffffff", textShadow: "0 2px 26px rgba(139,108,255,0.55)" }}>{Math.max(0, p.total - p.visionDone).toLocaleString()}</div>
        <div className="mt-1.5 text-[13px] font-semibold tabular-nums" style={{ color: "var(--color-fog-300)" }}>of {p.total.toLocaleString()} · {pct.toFixed(1)}% done</div>
        <div className="relative mt-4 h-2.5 w-full overflow-hidden rounded-full" style={{ background: "rgba(255,255,255,0.14)" }}>
          <div className="h-full rounded-full transition-[width] duration-700 ease-out" style={{ width: `${Math.max(pct, 2)}%`, background: grad, boxShadow: "0 0 16px 1px rgba(209,107,255,0.8)" }} />
        </div>
        <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
          <ScanLane label="Scene detection" running={p.vision.running} queued={p.vision.queued} bulk={p.vision.bulk} enabled={p.vision.enabled} available={p.vision.available} />
          <ScanLane label="Subtitles" running={p.subs.running} queued={p.subs.queued} done={p.subs.done} bulk={p.subs.bulk} enabled={p.subs.enabled} available={p.subs.available} />
        </div>
      </div>
      {!p.vision.available || !p.subs.available ? <ExtraPackages /> : null}
    </Section>
  );
}

/* How to add the large packages that write subtitles and find scenes (left out of the ready-made image). */
function ExtraPackages() {
  const { data: up } = useQuery({ queryKey: ["update-status"], queryFn: () => api.updateStatus(), staleTime: 600_000 });
  const code = "rounded-md px-1.5 py-0.5 font-mono text-[12px]";
  const codeStyle = { background: "rgba(255,255,255,0.08)", color: "var(--color-fog-100)" };
  return (
    <div className="rounded-xl px-4 py-3 text-[13px] leading-relaxed" style={{ background: "rgba(245,180,80,0.08)", border: "1px solid rgba(245,180,80,0.22)", color: "var(--color-fog-200)" }}>
      <div className="font-bold" style={{ color: "#e8b65a" }}>To add them</div>
      {up?.docker ? (
        <p className="mt-1">The ready-made image leaves them out. Build the image yourself from the source with <span className={code} style={codeStyle}>docker compose build --build-arg WITH_AI=1</span> and start it with <span className={code} style={codeStyle}>docker compose up -d</span>. Your data folder stays as it is.</p>
      ) : (
        <p className="mt-1">Run <span className={code} style={codeStyle}>pip install -r server/requirements-ai.txt</span> in the Marquee folder, then start Marquee again.</p>
      )}
    </div>
  );
}

function FiltersPanel() {
  const { data, refetch } = useQuery({ queryKey: ["filterlib"], queryFn: () => api.filterLibrary() });
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState("");
  const { data: up } = useQuery({ queryKey: ["update-status"], queryFn: () => api.updateStatus(), staleTime: 600_000 });
  const [folder, setFolder] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const flash = (ok: boolean, text: string) => { setMsg({ ok, text }); setTimeout(() => setMsg(null), 5000); };
  const total = data?.total ?? 0;

  const upload = async (files: FileList | null) => {
    if (!files || !files.length) return;
    setBusy("upload");
    try {
      const payload = await Promise.all(Array.from(files).map(async (f) => ({ name: f.name, text: await f.text() })));
      const r = await api.filterLibraryUpload(payload);
      flash(!!r.ok, r.ok ? `Added ${r.added} list${r.added === 1 ? "" : "s"} · ${r.total} total in your library.` : "Upload failed.");
      refetch();
    } catch { flash(false, "Couldn't read those files."); }
    setBusy("");
  };
  const scan = async () => {
    if (!folder.trim()) return;
    setBusy("scan");
    const r = await api.filterLibraryScan(folder.trim()).catch(() => null);
    if (r?.ok) { flash(true, `Imported ${r.imported} file${r.imported === 1 ? "" : "s"} from that folder · ${r.total} total.`); refetch(); }
    else flash(false, "Couldn't scan that folder — check the path exists on the server.");
    setBusy("");
  };
  const clear = async () => {
    if (!confirm("Remove all imported filter lists? Titles will stop auto-filtering (manual marks are kept).")) return;
    setBusy("clear");
    await api.filterLibraryClear().catch(() => {});
    flash(true, "Filter library cleared.");
    refetch(); setBusy("");
  };

  return (
    <>
      <Section title="Filter library" desc="Load content-filter lists once and Marquee auto-matches them to every movie and show as it plays — no importing per title. Lists map scene timings (nudity, violence, language…) to each profile's content-filter settings.">
        <div className="flex items-center gap-4 rounded-2xl p-5" style={{ background: "rgba(139,108,255,0.06)", border: "1px solid rgba(139,108,255,0.22)" }}>
          <div className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl" style={{ background: "var(--ai,linear-gradient(135deg,#8b6cff,#d16bff))" }}>
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2"><path d="M12 3 4 6v6c0 5 3.5 7.5 8 9 4.5-1.5 8-4 8-9V6l-8-3z" strokeLinejoin="round" /></svg>
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[26px] font-extrabold leading-none">{total.toLocaleString()}</div>
            <div className="mt-1 text-[13px] font-semibold" style={{ color: "var(--color-fog-400,#9a9ab0)" }}>filter list{total === 1 ? "" : "s"} loaded · auto-applied on play</div>
          </div>
        </div>

        <div>
          <Label>Upload filter files</Label>
          <input ref={fileRef} type="file" multiple accept=".vtt,.xml,.edl,.txt,.json,.csv" className="hidden"
            onChange={(e) => { upload(e.target.files); e.currentTarget.value = ""; }} />
          <div className="flex flex-wrap items-center gap-3">
            <button onClick={() => fileRef.current?.click()} disabled={!!busy} className="rounded-xl px-5 py-2.5 text-[13.5px] font-bold text-white disabled:opacity-50" style={{ background: grad }}>{busy === "upload" ? "Uploading…" : "Choose files…"}</button>
            <span className="text-[12.5px]" style={{ color: "var(--color-fog-500)" }}>Select many at once · .vtt .xml .edl .json</span>
          </div>
        </div>

        <div>
          <Label>Or import a whole folder on the server</Label>
          <div className="flex flex-wrap items-center gap-3">
            <input className={inputCls + " sm:max-w-sm"} style={inputStyle} value={folder} onChange={(e) => setFolder(e.target.value)} placeholder={up?.docker ? "/data/filters  (a folder of filter files)" : "C:\\filters  (a folder of filter files)"} />
            <button onClick={scan} disabled={!!busy || !folder.trim()} className={btnSecondary} style={btnSecondaryStyle}>{busy === "scan" ? "Scanning…" : "Scan folder"}</button>
          </div>
          <p className="mt-2 text-[12.5px]" style={{ color: "var(--color-fog-500)" }}>Drops every filter file in that folder into the library in one go.</p>
        </div>

        {msg ? <div className="text-[13px] font-semibold" style={{ color: msg.ok ? "#5ad19a" : "#ff8a8a" }}>{msg.text}</div> : null}

        {total > 0 ? (
          <div className="flex items-center justify-between gap-3 border-t pt-4" style={{ borderColor: "rgba(255,255,255,0.06)" }}>
            <span className="text-[12.5px]" style={{ color: "var(--color-fog-500)" }}>Clearing keeps your hand-marked scenes; it only removes the bulk-imported lists.</span>
            <button onClick={clear} disabled={!!busy} className={btnSecondary} style={{ ...btnSecondaryStyle, color: "#ff9a9a" }}>Clear library</button>
          </div>
        ) : null}
      </Section>

      <Section title="Where to get lists" desc="Marquee reads the common community formats. Each file just needs the movie/show's title and year (in the file or its filename) so it can be matched.">
        <div className="flex flex-col gap-2.5 text-[13.5px]" style={{ color: "var(--color-fog-300)" }}>
          <div className="flex gap-2.5"><span style={{ color: "var(--color-brand)" }}>•</span><span><b>MovieContentFilter.com</b> — search a title, export the <b>Universal</b> (keeps categories). Download a batch, drop them here.</span></div>
          <div className="flex gap-2.5"><span style={{ color: "var(--color-brand)" }}>•</span><span><b>EDL files</b> (Kodi) and <b>categorized WebVTT/XML</b> are supported too.</span></div>
          <div className="flex gap-2.5"><span style={{ color: "var(--color-brand)" }}>•</span><span>Name files like <span className="font-mono text-[12px]">Troy (2004).xml</span> or include an IMDb id (<span className="font-mono text-[12px]">tt0332452</span>) for the best matching.</span></div>
        </div>
      </Section>
    </>
  );
}

const MATURITY = [
  { id: "", label: "No limit (a kids profile stays at PG)" },
  { id: "G", label: "Little kids (G / TV-Y)" },
  { id: "PG", label: "Older kids (PG / TV-PG)" },
  { id: "PG-13", label: "Teens (PG-13 / TV-14)" },
  { id: "R", label: "Mature (R / TV-MA)" },
];

function EditProfile({ p, onSave, onCancel }: { p: Profile; onSave: (p: Profile, patch: { name?: string; kid?: boolean; color?: string; maxRating?: string; libs?: string[]; pin?: string; blockGenres?: string[]; filter?: ContentFilter }) => void; onCancel: () => void }) {
  const [nm, setNm] = useState(p.name);
  const [kid, setKid] = useState(p.kid);
  const [color, setColor] = useState(p.color);
  const [maxRating, setMaxRating] = useState((p.maxRating || "").toUpperCase());
  const [libs, setLibs] = useState<string[]>(p.libs || []);
  const [blockGenres, setBlockGenres] = useState<string[]>(p.blockGenres || []);
  const [filter, setFilter] = useState<ContentFilter>(p.filter ? { ...DEFAULT_FILTER, ...p.filter, skip: { ...p.filter.skip } } : { ...DEFAULT_FILTER });
  const [lockOn, setLockOn] = useState(!!p.locked);
  const [pin, setPin] = useState("");
  const libChoices = useShareableLibraries(libs);
  const toggleLib = (k: string) => setLibs((ls) => ls.includes(k) ? ls.filter((x) => x !== k) : [...ls, k]);
  const toggleGenre = (g: string) => setBlockGenres((gs) => gs.includes(g) ? gs.filter((x) => x !== g) : [...gs, g]);
  const toggleScene = (c: string) => setFilter((f) => ({ ...f, skip: { ...f.skip, [c]: !f.skip[c] } }));
  const save = () => {
    const patch: { name?: string; kid?: boolean; color?: string; maxRating?: string; libs?: string[]; pin?: string; blockGenres?: string[]; filter?: ContentFilter } = { name: nm, kid, color, maxRating, libs, blockGenres, filter };
    if (!lockOn) patch.pin = "";                       // lock off → clear any PIN
    else if (pin.length >= 4) patch.pin = pin;         // new PIN set; otherwise keep existing
    onSave(p, patch);
  };
  return (
    <div className="flex flex-1 flex-col gap-3">
      <input className={inputCls} style={inputStyle} value={nm} onChange={(e) => setNm(e.target.value.slice(0, 20))} />
      <div className="flex flex-wrap items-center gap-2">
        {PROFILE_COLORS.map((c) => (
          <button key={c} onClick={() => setColor(c)} className="h-6 w-6 rounded-full" style={{ background: c, outline: color === c ? "2px solid #fff" : "none", outlineOffset: 2 }} />
        ))}
      </div>
      <Row title="Kids profile" sub="Kid-safe libraries only; no Studio or settings."><Toggle on={kid} onClick={() => setKid((x) => !x)} /></Row>

      <div>
        <div className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide" style={{ color: "var(--color-fog-500)" }}>Maturity limit</div>
        <select className={inputCls} style={inputStyle} value={maxRating} onChange={(e) => setMaxRating(e.target.value)}>
          {MATURITY.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
        </select>
        <div className="mt-1 text-[11.5px]" style={{ color: "var(--color-fog-600,#6a6a80)" }}>Hides titles rated above this everywhere, including search and playback.</div>
      </div>

      <div>
        <div className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide" style={{ color: "var(--color-fog-500)" }}>Allowed libraries</div>
        <div className="flex flex-wrap gap-2">
          {libChoices.map((k) => {
            const on = libs.includes(k.kind);
            return <button key={k.kind} onClick={() => toggleLib(k.kind)} className="rounded-full px-3 py-1.5 text-[12px] font-bold transition" style={on ? { background: "var(--ai,linear-gradient(135deg,#8b6cff,#d16bff))", color: "#fff" } : { background: "rgba(255,255,255,0.06)", color: "var(--color-fog-300)" }}>{k.label}</button>;
          })}
        </div>
        <div className="mt-1 text-[11.5px]" style={{ color: "var(--color-fog-600,#6a6a80)" }}>{libs.length ? "Only the selected libraries are visible." : "None selected = all libraries (kids profiles default to kid libraries)."}</div>
      </div>

      <div>
        <div className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide" style={{ color: "var(--color-fog-500)" }}>Blocked genres</div>
        <div className="flex flex-wrap gap-2">
          {BLOCKABLE_GENRES.map((g) => {
            const on = blockGenres.includes(g);
            return <button key={g} onClick={() => toggleGenre(g)} className="rounded-full px-3 py-1.5 text-[12px] font-bold transition" style={on ? { background: "linear-gradient(135deg,#ff5d6c,#d16bff)", color: "#fff" } : { background: "rgba(255,255,255,0.06)", color: "var(--color-fog-300)" }}>{on ? "✕ " : ""}{g}</button>;
          })}
        </div>
        <div className="mt-1 text-[11.5px]" style={{ color: "var(--color-fog-600,#6a6a80)" }}>Titles in these genres are hidden from this profile everywhere — browse, search and direct links.</div>
      </div>

      {/* Content filter — profanity muting + scene skipping */}
      <div className="rounded-2xl p-3.5" style={{ background: "rgba(139,108,255,0.06)", border: "1px solid rgba(139,108,255,0.22)" }}>
        <Row title="Content filter" sub="Automatically mute profanity and skip objectionable scenes during playback for this profile.">
          <Toggle on={filter.on} onClick={() => setFilter((f) => ({ ...f, on: !f.on, profanity: !f.on && f.profanity === "off" ? "strict" : f.profanity }))} />
        </Row>
        {filter.on ? (
          <div className="mt-3 flex flex-col gap-3 border-t pt-3" style={{ borderColor: "rgba(255,255,255,0.08)" }}>
            <div>
              <div className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide" style={{ color: "var(--color-fog-500)" }}>Mute profanity</div>
              <div className="flex flex-wrap gap-2">
                {PROFANITY_LEVELS.map((lv) => {
                  const on = filter.profanity === lv.v;
                  return (
                    <button key={lv.v} onClick={() => setFilter((f) => ({ ...f, profanity: lv.v }))} title={lv.sub}
                      className="rounded-xl px-3.5 py-2 text-[12.5px] font-bold transition"
                      style={on ? { background: grad, color: "#fff" } : { background: "var(--glass-field)", color: "var(--color-fog-300)", border: "1px solid rgba(255,255,255,0.08)" }}>
                      {lv.label}
                    </button>
                  );
                })}
              </div>
              <div className="mt-1 text-[11.5px]" style={{ color: "var(--color-fog-600,#6a6a80)" }}>Reads the subtitles and silences the audio over swear words — automatic on any title with captions.</div>
              {filter.profanity === "custom" ? (
                <div className="mt-2.5 flex flex-col gap-1.5 rounded-xl p-2.5" style={{ background: "var(--glass-field)", border: "1px solid rgba(255,255,255,0.06)" }}>
                  <div className="mb-0.5 text-[11px] font-bold uppercase tracking-wide" style={{ color: "var(--color-fog-500)" }}>Mute these words</div>
                  {PROFANITY_CATS.map((c) => (
                    <label key={c.k} className="flex cursor-pointer items-center justify-between gap-3 py-0.5">
                      <span><span className="text-[13px] font-semibold">{c.label}</span> <span className="text-[11.5px]" style={{ color: "var(--color-fog-600,#6a6a80)" }}>· {c.eg}</span></span>
                      <Toggle on={!!(filter.wordCats || {})[c.k]} onClick={() => setFilter((f) => ({ ...f, wordCats: { ...(f.wordCats || {}), [c.k]: !(f.wordCats || {})[c.k] } }))} />
                    </label>
                  ))}
                  <div className="mt-1.5 border-t pt-2" style={{ borderColor: "rgba(255,255,255,0.08)" }}>
                    <div className="mb-1 text-[11px] font-bold uppercase tracking-wide" style={{ color: "var(--color-fog-500)" }}>Also mute (your own words)</div>
                    <WordsInput words={filter.customWords || []} onWords={(w) => setFilter((f) => ({ ...f, customWords: w }))} />
                  </div>
                </div>
              ) : null}
            </div>
            <div>
              <div className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide" style={{ color: "var(--color-fog-500)" }}>Skip scenes tagged as</div>
              <div className="flex flex-col gap-1.5">
                {SCENE_CATS.map((c) => (
                  <label key={c.k} className="flex cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-2" style={{ background: "var(--glass-field)", border: "1px solid rgba(255,255,255,0.06)" }}>
                    <span className="text-[13px] font-semibold">{c.label}</span>
                    <Toggle on={!!filter.skip[c.k]} onClick={() => toggleScene(c.k)} />
                  </label>
                ))}
              </div>
              {filter.skip.sexual ? (
                <div className="mt-2.5">
                  <div className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide" style={{ color: "var(--color-fog-500)" }}>How much sexual content to skip</div>
                  <div className="flex flex-col gap-1.5">
                    {SEXUAL_LEVELS.map((lv) => {
                      const on = (filter.sexualLevel ?? "standard") === lv.v;
                      return (
                        <button key={lv.v} onClick={() => setFilter((f) => ({ ...f, sexualLevel: lv.v }))} className="flex items-center justify-between gap-3 rounded-xl px-3 py-2 text-left transition" style={{ background: on ? "rgba(139,108,255,0.14)" : "var(--color-ink-800)", border: `1px solid ${on ? "rgba(139,108,255,0.5)" : "rgba(255,255,255,0.06)"}` }}>
                          <div><div className="text-[13px] font-semibold">{lv.label}</div><div className="text-[11.5px]" style={{ color: "var(--color-fog-500)" }}>{lv.sub}</div></div>
                          {on ? <Dot color="#8b6cff" /> : null}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
              <div className="mt-1 text-[11.5px]" style={{ color: "var(--color-fog-600,#6a6a80)" }}>Scene skips play from marked timestamps. Mark scenes right in the player (⚑ menu) — once marked they're skipped for everyone with that category on.</div>
            </div>
          </div>
        ) : null}
      </div>

      {kid ? <ScreenTimeSettings profile={p} /> : null}

      <Row title="Lock with a PIN" sub="Required to enter this profile."><Toggle on={lockOn} onClick={() => setLockOn((x) => !x)} /></Row>
      {lockOn ? (
        <input className={inputCls} style={inputStyle} inputMode="numeric" type="password" maxLength={8} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 8))} placeholder={p.locked ? "New PIN (leave blank to keep)" : "Set a 4–8 digit PIN"} />
      ) : null}

      <div className="flex gap-2">
        <button onClick={save} className="rounded-lg px-4 py-1.5 text-[12.5px] font-bold text-white" style={{ background: grad }}>Save</button>
        <button onClick={onCancel} className="rounded-lg px-4 py-1.5 text-[12.5px] font-bold" style={btnSecondaryStyle}>Cancel</button>
      </div>
    </div>
  );
}

// Pull the newest "## vX …" block out of the changelog so the panel can always show the
// current release's notes (and visibly change the moment a new build is published).
function latestEntry(md: string): { title: string; body: string } | null {
  const m = md.match(/^##\s+(.+)$/m);
  if (!m) return null;
  const start = m.index! + m[0].length;
  const rest = md.slice(start);
  const next = rest.search(/\n##\s+/);
  let body = (next >= 0 ? rest.slice(0, next) : rest).replace(/\n---\s*$/, "").trim();
  return { title: m[1].trim(), body };
}

function renderChangelog(md: string) {
  return md.split("\n").map((line, i) => {
    const b = (s: string) => s.split(/(\*\*[^*]+\*\*)/g).map((p, j) => (p.startsWith("**") ? <b key={j} style={{ color: "var(--color-fog-100)" }}>{p.slice(2, -2)}</b> : p));
    if (line.startsWith("## ")) return <div key={i} className="mt-4 text-[15px] font-extrabold" style={{ color: "var(--color-fog-100)" }}>{line.slice(3)}</div>;
    if (line.startsWith("### ")) return <div key={i} className="mt-3 text-[12.5px] font-bold uppercase tracking-wide" style={{ color: "var(--color-brand)" }}>{line.slice(4)}</div>;
    if (line.startsWith("- ")) return <div key={i} className="ml-1 mt-1 flex gap-2 text-[13px] leading-relaxed" style={{ color: "var(--color-fog-400)" }}><span style={{ color: "var(--color-brand)" }}>•</span><span>{b(line.slice(2))}</span></div>;
    if (line.trim() === "---" || line.trim().startsWith("<!--")) return null;
    if (line.startsWith("# ")) return null;
    if (!line.trim()) return null;
    return <div key={i} className="mt-1 text-[13px]" style={{ color: "var(--color-fog-500)" }}>{b(line)}</div>;
  });
}

function UpdatePanel() {
  const { data, refetch, isFetching } = useQuery({ queryKey: ["update-status"], queryFn: () => api.updateStatus() });
  const clogQ = useQuery({ queryKey: ["changelog"], queryFn: () => api.changelog() });
  const [showLog, setShowLog] = useState(false);
  const [setsBusy, setSetsBusy] = useState(false);
  const applySets = async () => {
    setSetsBusy(true); setMsg(null);
    const r = await api.updateApplySharedSets().catch(() => null);
    setSetsBusy(false);
    if (r?.ok) setMsg({ ok: true, text: `Imported ${r.sets} poster set${r.sets === 1 ? "" : "s"} — ${r.matched} posters added to your titles' pickers.` });
    else setMsg({ ok: false, text: "Couldn't import the shared sets." });
  };
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [notes, setNotes] = useState("");
  const [bump, setBump] = useState<"patch" | "minor" | "major">("patch");
  const apply = async () => {
    setBusy(true); setMsg(null);
    const r = await api.updateApply().catch(() => null);
    if (r?.ok) {
      setMsg({ ok: true, text: `Updating to ${r.version}… the app will restart. This page will reconnect in ~20s.` });
      // poll health until the new build is up, then reload
      let tries = 0;
      const iv = setInterval(async () => {
        tries++;
        const ok = await api.health().then(() => true).catch(() => false);
        if (ok && tries > 6) { clearInterval(iv); window.location.reload(); }
        if (tries > 90) clearInterval(iv);
      }, 1500);
    } else { setBusy(false); setMsg({ ok: false, text: r?.error || "Couldn't start the update" }); }
  };
  const publish = async () => {
    setBusy(true); setMsg(null);
    const r = await api.updatePublish(notes, bump).catch(() => null);
    setBusy(false);
    if (r?.ok) { setMsg({ ok: true, text: `Published v${r.version} — release notes added to the changelog. Every instance can now update.` }); setNotes(""); refetch(); clogQ.refetch(); }
    else setMsg({ ok: false, text: r?.error || "Couldn't publish" });
  };
  const latest = latestEntry(clogQ.data?.changelog || "");
  return (
    <Section title="Software Update" desc="Pull the latest Marquee build in-app — no new download needed.">
      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-4 rounded-2xl px-4 py-3.5" style={{ background: "var(--glass-field)", border: "1px solid rgba(255,255,255,0.06)" }}>
          <div className="min-w-0">
            <div className="text-[14px] font-bold">Marquee v{data?.version ?? "…"}</div>
            <div className="mt-0.5 text-[12.5px]" style={{ color: "var(--color-fog-500)" }}>
              {data?.available ? `Update available: v${data.latest}` : isFetching ? "Checking…" : "You're on the latest version."}
            </div>
          </div>
          {data?.available ? (
            <button onClick={apply} disabled={busy} className="shrink-0 rounded-xl px-5 py-2.5 text-[13.5px] font-bold text-white transition disabled:opacity-50" style={{ background: grad, boxShadow: "0 10px 26px rgba(139,108,255,0.4)" }}>{busy ? "Updating…" : "Update & Restart"}</button>
          ) : (
            <button onClick={() => refetch()} disabled={isFetching} className="shrink-0 rounded-xl px-4 py-2.5 text-[13px] font-bold transition" style={{ background: "rgba(255,255,255,0.08)", color: "var(--color-fog-200)" }}>Check</button>
          )}
        </div>
        {latest ? (
          <div className="rounded-2xl px-4 py-3.5" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.06)" }}>
            <div className="mb-2 flex items-center gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider" style={{ color: "var(--color-fog-600)" }}>Latest release</span>
              <span className="text-[12px] font-bold" style={{ color: "var(--color-fog-200)" }}>{latest.title}</span>
            </div>
            <div className="leading-relaxed">{renderChangelog(latest.body)}</div>
          </div>
        ) : null}
        {msg ? <div className="text-[13px] font-semibold" style={{ color: msg.ok ? "#5ad19a" : "#ff8a8a" }}>{msg.text}</div> : null}

        {data && data.sharedSets > 0 ? (
          <div className="flex items-center justify-between gap-4 rounded-2xl px-4 py-3.5" style={{ background: "rgba(139,108,255,0.06)", border: "1px solid rgba(139,108,255,0.18)" }}>
            <div className="min-w-0">
              <div className="text-[13.5px] font-bold">Curated poster sets <span className="rounded-full px-2 py-0.5 text-[11px] font-bold" style={{ background: "rgba(139,108,255,0.22)", color: "#c7b6ff" }}>{data.sharedSets}</span></div>
              <div className="mt-0.5 text-[12.5px]" style={{ color: "var(--color-fog-500)" }}>Import the author's ThePosterDB sets — each poster becomes an option in your matching titles' pickers. Your art isn't changed.</div>
            </div>
            <button onClick={applySets} disabled={setsBusy} className="shrink-0 rounded-xl px-5 py-2.5 text-[13px] font-bold text-white transition disabled:opacity-50" style={{ background: grad }}>{setsBusy ? "Importing…" : "Import sets"}</button>
          </div>
        ) : null}

        <div className="rounded-2xl" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.06)" }}>
          <button onClick={() => setShowLog((s) => !s)} className="flex w-full items-center justify-between px-4 py-3 text-left">
            <span className="text-[13.5px] font-bold">Full changelog</span>
            <span className="text-[12px]" style={{ color: "var(--color-fog-500)" }}>{showLog ? "▲" : "▼"}</span>
          </button>
          {showLog ? <div className="max-h-[52vh] overflow-y-auto border-t border-white/[0.06] px-4 py-3">{renderChangelog(clogQ.data?.changelog || "")}</div> : null}
        </div>

        {data?.publisher ? (
          <div className="mt-2 rounded-2xl p-4" style={{ background: "rgba(139,108,255,0.06)", border: "1px solid rgba(139,108,255,0.18)" }}>
            <div className="mb-2 text-[13px] font-bold">Publish a release <span className="font-medium" style={{ color: "var(--color-fog-500)" }}>(author)</span></div>
            <p className="mb-3 text-[12px]" style={{ color: "var(--color-fog-500)" }}>Cuts a new version from the current build and serves it to every instance. Build the frontend first. <span style={{ color: "var(--color-fog-400)" }}>Leave notes blank and they're auto-generated from your recent commits and categorized into the changelog.</span></p>
            <textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Release notes — or leave blank to auto-generate from recent changes…" rows={2} className="mb-2 w-full rounded-xl px-3 py-2 text-[13px] outline-none" style={{ background: "rgba(255,255,255,0.05)", color: "var(--color-fog-100)", border: "1px solid rgba(255,255,255,0.1)" }} />
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex overflow-hidden rounded-lg ring-1 ring-white/10">
                {(["patch", "minor", "major"] as const).map((b) => (
                  <button key={b} onClick={() => setBump(b)} className="px-3 py-1.5 text-[12px] font-bold transition" style={bump === b ? { background: "#8b6cff", color: "#fff" } : { background: "rgba(255,255,255,0.05)", color: "var(--color-fog-400)" }}>{b}</button>
                ))}
              </div>
              <button onClick={publish} disabled={busy} className="rounded-lg px-4 py-1.5 text-[12.5px] font-bold text-white transition disabled:opacity-50" style={{ background: grad }}>Publish</button>
            </div>
          </div>
        ) : null}
      </div>
    </Section>
  );
}

function SharingPanel() {
  const sharesQ = useQuery({ queryKey: ["shares"], queryFn: () => api.shares() });
  const shares = sharesQ.data?.shares || [];
  const address = sharesQ.data?.address;
  const note = reachNote(address);
  const [, setSp] = useSearchParams();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [maxRating, setMaxRating] = useState("");
  const [libs, setLibs] = useState<string[]>([]);
  const [copied, setCopied] = useState<string | null>(null);
  const libChoices = useShareableLibraries(libs);
  const libName = (k: string) => libChoices.find((l) => l.kind === k)?.label || k;
  const toggleLib = (k: string) => setLibs((ls) => ls.includes(k) ? ls.filter((x) => x !== k) : [...ls, k]);
  const create = async () => {
    await api.shareCreate(name.trim() || "Guest", maxRating, libs).catch(() => {});
    setAdding(false); setName(""); setMaxRating(""); setLibs([]); sharesQ.refetch();
  };
  const revoke = async (id: string, nm: string) => {
    if (!window.confirm(`Remove ${nm}? Their link and PIN stop working at once.`)) return;
    await api.shareRevoke(id).catch(() => {}); sharesQ.refetch();
  };
  const copy = (id: string, link: string) => { try { navigator.clipboard?.writeText(link); } catch { /* */ } setCopied(id); setTimeout(() => setCopied(null), 1500); };
  return (
    <Section title="Sharing" desc="Give someone their own way in: a private link, or the address of this server and their own PIN. They see only the libraries you choose, at the maturity you set, with their own Continue Watching, and no access to Studio, settings or anyone else's profile.">
      <div className="flex flex-col gap-3">
        {note ? (
          <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl px-4 py-3 text-[13px] font-semibold" style={{ background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.1)", color: note.tone === "bad" ? "#ff9a9a" : "#f2c14e" }}>
            <span className="min-w-0 flex-1 basis-[260px]">{note.text}</span>
            <button onClick={() => setSp({ tab: "network" })} className="shrink-0 rounded-lg px-3 py-1.5 text-[12.5px] font-bold" style={btnSecondaryStyle}>Open Network</button>
          </div>
        ) : null}
        {shares.map((s) => {
          const link = inviteLink(address, s);
          return (
            <div key={s.id} className="rounded-2xl p-4" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)" }}>
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[14px] font-bold">{s.name}</div>
                  <div className="text-[12px]" style={{ color: "var(--color-fog-500)" }}>{s.fullAccess ? "Full access" : `${s.libs.length ? s.libs.map(libName).join(", ") : "All libraries"}${s.maxRating ? ` · up to ${s.maxRating}` : ""}`}{s.lastSeen ? ` · last used ${new Date(s.lastSeen * 1000).toLocaleDateString()}` : " · never used"}</div>
                </div>
                <button onClick={() => revoke(s.id, s.name)} className="shrink-0 rounded-lg px-3 py-1.5 text-[12.5px] font-bold" style={{ ...btnSecondaryStyle, color: "#ff9a9a" }}>Remove</button>
              </div>
              {link ? (
                <div className="mt-3 flex items-center gap-2">
                  <input readOnly aria-label={`Invite link for ${s.name}`} value={link} onFocus={(e) => e.currentTarget.select()} className={inputCls + " flex-1 !text-[12px]"} style={inputStyle} />
                  <button onClick={() => copy(s.id, link)} className="shrink-0 rounded-lg px-4 py-2 text-[12.5px] font-bold text-white" style={{ background: grad }}>{copied === s.id ? "Copied!" : "Copy link"}</button>
                </div>
              ) : null}
              {s.pin ? <div className="mt-2 text-[12px]" style={{ color: "var(--color-fog-500)" }}>{address?.url ? <>Or they open <span className="font-mono">{address.url}</span> and enter PIN </> : "Their PIN is "}<span className="font-mono font-bold" style={{ color: "var(--color-fog-200)" }}>{s.pin}</span>{address?.url ? " (this is how they sign in to the apps)." : "."}</div> : null}
            </div>
          );
        })}
        {!shares.length && !adding ? <div className="text-[13px]" style={{ color: "var(--color-fog-500)" }}>Nobody has been invited yet.</div> : null}
        {adding ? (
          <div className="rounded-2xl p-4" style={{ background: "rgba(139,108,255,0.06)", border: "1px solid rgba(139,108,255,0.3)" }}>
            <input autoFocus className={inputCls} style={inputStyle} value={name} onChange={(e) => setName(e.target.value.slice(0, 24))} placeholder="Who's this for? (e.g. Grandma)" />
            <div className="mt-3"><Label>Maturity limit</Label>
              <select className={inputCls} style={inputStyle} value={maxRating} onChange={(e) => setMaxRating(e.target.value)}>{MATURITY.map((m) => <option key={m.id} value={m.id}>{m.id ? m.label : "No limit"}</option>)}</select>
            </div>
            <div className="mt-3"><Label>Libraries they can see</Label>
              <div className="flex flex-wrap gap-2">{libChoices.map((k) => { const on = libs.includes(k.kind); return <button key={k.kind} onClick={() => toggleLib(k.kind)} className="rounded-full px-3 py-1.5 text-[12px] font-bold" style={on ? { background: grad, color: "#fff" } : { background: "rgba(255,255,255,0.06)", color: "var(--color-fog-300)" }}>{k.label}</button>; })}</div>
              <div className="mt-1 text-[11.5px]" style={{ color: "var(--color-fog-600,#6a6a80)" }}>{libs.length ? "Only these libraries." : "None selected = your whole library."}</div>
            </div>
            <div className="mt-4 flex gap-2">
              <button onClick={create} className="rounded-xl px-5 py-2.5 text-[13.5px] font-bold text-white" style={{ background: grad }}>Create invite</button>
              <button onClick={() => setAdding(false)} className="rounded-xl px-5 py-2.5 text-[13.5px] font-bold" style={btnSecondaryStyle}>Cancel</button>
            </div>
          </div>
        ) : (
          <button onClick={() => setAdding(true)} className="self-start rounded-xl px-5 py-2.5 text-[13.5px] font-bold" style={btnSecondaryStyle}>+ Invite someone</button>
        )}
        <div className="text-[12px]" style={{ color: "var(--color-fog-500)" }}>To change someone's PIN, limits or content filter, open Studio › Members. People who live with you can share your sign-in and have a profile each instead (Profiles).</div>
      </div>
    </Section>
  );
}
