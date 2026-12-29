import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import type { PlexLib } from "../lib/api";
import { LogoMark, Wordmark } from "./Logo";
import { FolderPicker } from "./LibraryManager";

/* First-run onboarding. Shows when a fresh deploy has no config + empty catalog.
   Two paths: connect Plex, or scan local folders (no Plex). Then optional artwork
   keys, then watch the import land and enter the app. */

type Mode = "plex" | "fs";
const PLEX_TOKEN_HELP = "https://support.plex.tv/articles/204059436-finding-an-authentication-token-x-plex-token/";
const TMDB_HELP = "https://www.themoviedb.org/settings/api";
const FANART_HELP = "https://fanart.tv/get-an-api-key/";

// The libraries Marquee has. With Plex each is matched to a Plex library; without it each
// is given the folders it should read.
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
/* A first guess at the library from the folder's name; the person can change it. */
function guessKind(path: string): string {
  const n = (path.split(/[\\/]/).filter(Boolean).pop() || "").toLowerCase();
  const kid = /kid|child|family|cartoon/.test(n);
  const tv = /tv|show|series|episod/.test(n);
  if (/anime/.test(n)) return "anime";
  if (kid) return tv ? "kidstv" : "kidsmovies";
  if (/doc/.test(n)) return "documentaries";
  if (/comed|stand.?up/.test(n)) return "comedy";
  if (/sport/.test(n)) return "sports";
  return tv ? "shows" : "movies";
}

const input = "w-full rounded-xl px-3.5 py-2.5 text-[14.5px] font-medium outline-none focus:border-white/25";
const inputStyle = { background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.1)", color: "#fff" } as const;
const primary = "rounded-xl px-7 py-3 text-[14.5px] font-bold text-white disabled:opacity-40";
const primaryStyle = { background: "var(--ai,linear-gradient(135deg,#8b6cff,#d16bff))", boxShadow: "0 12px 32px rgba(139,108,255,0.4)" } as const;

export function SetupGate({ children }: { children: ReactNode }) {
  const { data, isLoading } = useQuery({ queryKey: ["setup-status"], queryFn: () => api.setupStatus(), retry: false });
  if (isLoading) return <div className="grid h-screen place-items-center" style={{ background: "var(--color-ink-900)" }}><div className="h-9 w-9 animate-spin rounded-full border-2 border-white/15 border-t-white/80" /></div>;
  if (data?.needs_setup) return <SetupWizard />;
  return <>{children}</>;
}

export default function SetupWizard() {
  const [mode, setMode] = useState<Mode | null>(null);
  const [idx, setIdx] = useState(0);
  const [pin, setPin] = useState(""); const [pin2, setPin2] = useState("");
  const [name, setName] = useState("Marquee");
  // Plex
  const [url, setUrl] = useState("http://"); const [token, setToken] = useState("");
  const [libs, setLibs] = useState<PlexLib[]>([]);
  const [map, setMap] = useState<Record<string, string>>({});
  const [testing, setTesting] = useState(false);
  const [testMsg, setTestMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // Standalone folders
  const [folders, setFolders] = useState<{ path: string; kind: string }[]>([]);
  const [picking, setPicking] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  // Artwork keys
  const [tmdbKey, setTmdbKey] = useState(""); const [fanartKey, setFanartKey] = useState("");
  // flow
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [imp, setImp] = useState<{ running: boolean; phase: string; catalog: { movies: number; shows: number; total: number }; art_percent: number; unmatched?: number } | null>(null);

  const STEPS: { id: string; label: string }[] = mode === null
    ? [{ id: "pin", label: "PIN" }, { id: "choose", label: "Source" }, { id: "lib", label: "Library" }, { id: "art", label: "Artwork" }, { id: "import", label: "Import" }]
    : mode === "fs"
    ? [{ id: "pin", label: "PIN" }, { id: "choose", label: "Source" }, { id: "folders", label: "Folders" }, { id: "art", label: "Artwork" }, { id: "import", label: "Import" }]
    : [{ id: "pin", label: "PIN" }, { id: "choose", label: "Source" }, { id: "plex", label: "Plex" }, { id: "map", label: "Libraries" }, { id: "art", label: "Artwork" }, { id: "import", label: "Import" }];
  const cur = STEPS[idx]?.id ?? "pin";
  const importIdx = STEPS.findIndex((s) => s.id === "import");

  // Poll the import once we reach that step so the user watches their library land.
  useEffect(() => {
    if (cur !== "import") return;
    let alive = true;
    const tick = async () => { const s = await api.importStatus().catch(() => null); if (alive && s) setImp(s); };
    tick();
    const iv = setInterval(tick, 1500);
    return () => { alive = false; clearInterval(iv); };
  }, [cur]);

  // auto-guess the Plex library mapping the first time libraries arrive.
  useEffect(() => {
    if (!libs.length) return;
    const taken = new Set<string>();
    const pick = (type: string, hint?: RegExp) => {
      const found = libs.find((l) => l.type === type && !taken.has(l.key!) && (!hint || hint.test(l.title || "")));
      if (found) { taken.add(found.key!); return found.key!; }
      return "";
    };
    setMap({
      kidsmovies: pick("movie", /kid|family|child/i), kidstv: pick("show", /kid|family|child|cartoon/i),
      comedy: pick("movie", /comed/i), documentaries: pick("movie", /doc/i),
      anime: pick("show", /anime/i), sports: pick("movie", /sport/i),
      movies: pick("movie"), shows: pick("show"),
    });
  }, [libs]);

  const testPlex = async () => {
    setTesting(true); setTestMsg(null);
    const r = await api.plexTest(url, token).catch(() => ({ ok: false, libraries: [] as PlexLib[], name: "", error: "Request failed" }));
    setTesting(false);
    if (r.ok) { setLibs(r.libraries || []); setTestMsg({ ok: true, text: `Connected${r.name ? ` to ${r.name}` : ""} — ${r.libraries?.length || 0} libraries found.` }); }
    else setTestMsg({ ok: false, text: r.error || "Couldn't connect. Check the URL and token." });
  };

  // The PIN is saved and signed in with as soon as it is chosen, so every later step
  // (browsing this server's drives included) runs as the owner, not as an open page.
  const savePin = async () => {
    setBusy(true); setErr("");
    try {
      const rp = await api.setPin(pin).catch(() => ({ ok: false, error: "" }));
      const li = await api.login(pin).catch(() => ({ ok: false }));
      // A PIN was already chosen in an earlier visit: the right PIN signs back in and setup goes on.
      if (!rp.ok && !li.ok) { setErr(rp.error && !/auth/i.test(rp.error) ? rp.error : "A PIN was already chosen for this server. Enter that PIN to continue."); setBusy(false); return; }
      setSignedIn(true); setBusy(false);
      setIdx((i) => i + 1);
    } catch { setErr("The server did not answer. Check that Marquee is running."); setBusy(false); }
  };

  const finish = async () => {
    setBusy(true); setErr("");
    try {
      if (!signedIn) {
        const rp = await api.setPin(pin);
        if (!rp.ok) { setErr(rp.error || "That PIN could not be saved."); setBusy(false); return; }
        await api.login(pin);
      }
      if (tmdbKey.trim()) {
        // A key TMDB refuses would make the scan find nothing: say so here, where it can be fixed.
        const t = await api.tmdbTest(tmdbKey.trim()).catch(() => null);
        if (t && !t.ok && (mode === "fs" || !t.unreachable)) { setErr(t.error || "TMDB did not accept that key."); setBusy(false); return; }
      }
      const patch: Record<string, unknown> = { server_name: name || "Marquee" };
      if (tmdbKey.trim()) patch.tmdb_key = tmdbKey.trim();
      if (fanartKey.trim()) patch.fanart_key = fanartKey.trim();
      if (mode === "plex") {
        const sections: Record<string, [string, string][]> = {};
        for (const mk of MAP_KINDS) sections[mk.kind] = map[mk.kind] ? [[map[mk.kind], mk.type]] : [];
        sections.kids = [...(sections.kidsmovies || []), ...(sections.kidstv || [])];
        patch.plex_url = url; patch.plex_token = token; patch.sections = sections;
      } else {
        patch.media_roots = folders.filter((f) => f.path.trim()).map((f) => ({ path: f.path.trim(), kind: f.kind }));
      }
      await api.saveSettings(patch);
      setBusy(false);
      setIdx(importIdx);          // watch the import land
    } catch (e) { setErr(String(e)); setBusy(false); }
  };

  const canPin = pin.length >= 4 && pin === pin2;
  const canPlex = !!libs.length;
  const canFolders = folders.length > 0;
  const needKey = mode === "fs" && !tmdbKey.trim();
  const options = (type: string) => libs.filter((l) => l.type === type).map((l) => ({ key: l.key!, title: `${l.title}${l.count ? ` (${l.count})` : ""}` }));
  const mapType = Object.fromEntries(MAP_KINDS.map((m) => [m.kind, m.type]));
  const next = () => setIdx((i) => Math.min(STEPS.length - 1, i + 1));
  const back = () => setIdx((i) => Math.max(0, i - 1));

  return (
    <div className="min-h-screen px-5 py-10" style={{ background: "radial-gradient(1000px 520px at 70% -10%, rgba(139,108,255,0.16), transparent 60%), linear-gradient(180deg, #0c0b16 0%, #09090f 60%, #08080d 100%)" }}>
      <div className="mx-auto max-w-[540px]">
        <div className="mb-8 flex flex-col items-center gap-3 text-center">
          <LogoMark size={60} />
          <Wordmark className="text-[22px] text-white" />
          <div className="text-[13.5px]" style={{ color: "var(--color-fog-500)" }}>Let's get your cinema set up.</div>
        </div>

        {/* progress */}
        <div className="mb-7 flex flex-wrap items-center justify-center gap-y-2">
          {STEPS.map((s, i) => (
            <div key={s.id} className="flex items-center gap-2">
              <span className="grid h-6 w-6 place-items-center rounded-full text-[11px] font-bold" style={i <= idx ? { background: "var(--ai,linear-gradient(135deg,#8b6cff,#d16bff))", color: "#fff" } : { background: "rgba(255,255,255,0.08)", color: "var(--color-fog-500)" }}>{i + 1}</span>
              <span className={"text-[12.5px] font-semibold" + (i === idx ? "" : " hidden sm:inline")} style={{ color: i === idx ? "#fff" : "var(--color-fog-600,#6a6a80)" }}>{s.label}</span>
              {i < STEPS.length - 1 ? <span className="mx-1.5 h-px w-4" style={{ background: "rgba(255,255,255,0.12)" }} /> : null}
            </div>
          ))}
        </div>

        <div className="rounded-3xl p-6" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)" }}>
          {cur === "pin" ? (
            <div className="flex flex-col gap-4">
              <h2 className="text-[18px] font-bold">Choose a PIN</h2>
              <p className="-mt-2 text-[13px]" style={{ color: "var(--color-fog-500)" }}>This gates access to your library. 4–8 digits.</p>
              <input className={input} style={inputStyle} inputMode="numeric" type="password" placeholder="PIN" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 8))} />
              <input className={input} style={inputStyle} inputMode="numeric" type="password" placeholder="Confirm PIN" value={pin2} onChange={(e) => setPin2(e.target.value.replace(/\D/g, "").slice(0, 8))} />
              {pin && pin2 && pin !== pin2 ? <span className="text-[12.5px] font-semibold" style={{ color: "#ff7a7a" }}>PINs don't match.</span> : null}
              {err ? <span className="text-[12.5px] font-semibold" style={{ color: "#ff7a7a" }}>{err}</span> : null}
            </div>
          ) : cur === "choose" ? (
            <div className="flex flex-col gap-4">
              <h2 className="text-[18px] font-bold">Where's your library?</h2>
              <p className="-mt-2 text-[13px]" style={{ color: "var(--color-fog-500)" }}>Pick how Marquee finds your movies and shows. You can add the other later.</p>
              <div className="grid gap-3">
                <button onClick={() => { setMode("fs"); setIdx(2); }} className="group flex items-start gap-3.5 rounded-2xl p-4 text-left transition" style={{ background: mode === "fs" ? "rgba(139,108,255,0.12)" : "rgba(255,255,255,0.04)", border: `1px solid ${mode === "fs" ? "rgba(139,108,255,0.5)" : "rgba(255,255,255,0.1)"}` }}>
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl" style={{ background: "var(--ai,linear-gradient(135deg,#8b6cff,#d16bff))" }}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" strokeLinejoin="round" /></svg></span>
                  <div className="flex-1"><div className="text-[15px] font-bold">Use my folders</div><div className="mt-0.5 text-[12.5px]" style={{ color: "var(--color-fog-500)" }}>No other software needed. Point Marquee at the folders your films and shows are in and it builds the library itself.</div></div>
                </button>
                <button onClick={() => { setMode("plex"); setIdx(2); }} className="group flex items-start gap-3.5 rounded-2xl p-4 text-left transition" style={{ background: mode === "plex" ? "rgba(139,108,255,0.12)" : "rgba(255,255,255,0.04)", border: `1px solid ${mode === "plex" ? "rgba(139,108,255,0.5)" : "rgba(255,255,255,0.1)"}` }}>
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl" style={{ background: "linear-gradient(135deg,#e5a00d,#f0c23a)" }}><svg width="20" height="20" viewBox="0 0 24 24" fill="#1a1205"><path d="M12 2 4 6v6c0 5 3.4 8.7 8 10 4.6-1.3 8-5 8-10V6l-8-4Z" /></svg></span>
                  <div className="flex-1"><div className="text-[15px] font-bold">Bring my Plex library</div><div className="mt-0.5 text-[12.5px]" style={{ color: "var(--color-fog-500)" }}>Already run Plex? Marquee copies its libraries, details, artwork and watch history. Plex is not changed.</div></div>
                </button>
              </div>
            </div>
          ) : cur === "plex" ? (
            <div className="flex flex-col gap-4">
              <h2 className="text-[18px] font-bold">Connect Plex</h2>
              <p className="-mt-2 text-[13px]" style={{ color: "var(--color-fog-500)" }}>Paste your server's URL and token. Marquee imports a copy — it won't change anything in Plex.</p>
              <div><div className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide" style={{ color: "var(--color-fog-500)" }}>Server URL</div><input className={input} style={inputStyle} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="http://127.0.0.1:32400" /></div>
              <div>
                <div className="mb-1.5 flex items-center justify-between"><span className="text-[12px] font-semibold uppercase tracking-wide" style={{ color: "var(--color-fog-500)" }}>Plex token</span><a href={PLEX_TOKEN_HELP} target="_blank" rel="noreferrer" className="text-[12px] font-semibold" style={{ color: "var(--color-brand-soft)" }}>Where do I find this?</a></div>
                <input className={input} style={inputStyle} type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="X-Plex-Token" />
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <button onClick={testPlex} disabled={testing || !url || !token} className="rounded-xl px-5 py-2.5 text-[13.5px] font-bold disabled:opacity-50" style={{ background: "var(--color-ink-700,#20202c)", border: "1px solid rgba(255,255,255,0.12)" }}>{testing ? "Testing…" : "Test connection"}</button>
                {testMsg ? <span className="text-[12.5px] font-semibold" style={{ color: testMsg.ok ? "#5ad19a" : "#ff7a7a" }}>{testMsg.text}</span> : null}
              </div>
            </div>
          ) : cur === "folders" ? (
            <div className="flex flex-col gap-4">
              <h2 className="text-[18px] font-bold">Where are your films and shows?</h2>
              <p className="-mt-2 text-[13px]" style={{ color: "var(--color-fog-500)" }}>Add each folder and say which library it belongs to. Films work best as one folder per film, named Title (Year). Shows work best as one folder per show with season folders inside.</p>
              {folders.length ? (
                <div className="flex flex-col gap-2.5">
                  {folders.map((f, i) => (
                    <div key={f.path} className="flex flex-wrap items-center gap-2 rounded-xl p-2.5" style={{ background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.08)" }}>
                      <span className="min-w-0 flex-1 basis-[180px] break-all px-1 font-mono text-[12.5px]" style={{ color: "var(--color-fog-100)" }}>{f.path}</span>
                      <select aria-label="Library" className="h-10 rounded-xl px-3 text-[13px] font-semibold outline-none" style={inputStyle} value={f.kind} onChange={(e) => setFolders((fs) => fs.map((x, j) => j === i ? { ...x, kind: e.target.value } : x))}>
                        {MAP_KINDS.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
                      </select>
                      <button onClick={() => setFolders((fs) => fs.filter((_, j) => j !== i))} aria-label={`Remove ${f.path}`} className="grid h-10 w-10 shrink-0 place-items-center rounded-xl" style={{ background: "rgba(255,255,255,0.05)", color: "var(--color-fog-500)" }}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M6 6l12 12M18 6 6 18" strokeLinecap="round" /></svg></button>
                    </div>
                  ))}
                </div>
              ) : null}
              <button onClick={() => setPicking(true)} className="flex items-center justify-center gap-2 rounded-xl border border-dashed py-4 text-[13.5px] font-bold" style={{ borderColor: "rgba(139,108,255,0.45)", color: "var(--color-brand-soft)" }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
                {folders.length ? "Add another folder" : "Choose a folder"}
              </button>
              <p className="text-[12px]" style={{ color: "var(--color-fog-600,#6a6a80)" }}>You can add, remove and rescan folders any time in Settings, Libraries.</p>
              {picking ? (
                <FolderPicker title="Choose a folder" confirmLabel="Choose this folder" hint="Pick the folder that holds your film folders or your show folders. In Docker, this is where you mounted your media, for example /media."
                  onClose={() => setPicking(false)}
                  onPick={async (path) => {
                    const p = path.trim();
                    if (folders.some((f) => f.path.toLowerCase() === p.toLowerCase())) return "That folder is already on the list.";
                    const chk = await api.fsList(p).catch(() => null);
                    if (!chk || !chk.ok) return chk?.error || "That folder cannot be reached from this server.";
                    setFolders((fs) => [...fs, { path: chk.path || p, kind: guessKind(chk.path || p) }]);
                    setPicking(false);
                    return null;
                  }} />
              ) : null}
            </div>
          ) : cur === "map" ? (
            <div className="flex flex-col gap-4">
              <h2 className="text-[18px] font-bold">Map your libraries</h2>
              <p className="-mt-2 text-[13px]" style={{ color: "var(--color-fog-500)" }}>We guessed these from your Plex — adjust if needed.</p>
              <div className="grid gap-2.5">
                {MAP_KINDS.map((mk) => (
                  <div key={mk.kind} className="flex items-center gap-3">
                    <span className="w-28 shrink-0 text-[13px] font-semibold" style={{ color: "var(--color-fog-300)" }}>{mk.label}</span>
                    <select className="flex-1 rounded-xl px-3 py-2 text-[13px] outline-none" style={inputStyle} value={map[mk.kind] || ""} onChange={(e) => setMap((m) => ({ ...m, [mk.kind]: e.target.value }))}>
                      <option value="">— none —</option>
                      {options(mapType[mk.kind]).map((o) => <option key={o.key} value={o.key}>{o.title}</option>)}
                    </select>
                  </div>
                ))}
              </div>
              <div><div className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide" style={{ color: "var(--color-fog-500)" }}>Server name</div><input className={input} style={inputStyle} value={name} onChange={(e) => setName(e.target.value)} placeholder="Marquee" /></div>
            </div>
          ) : cur === "art" ? (
            <div className="flex flex-col gap-4">
              <h2 className="text-[18px] font-bold">Artwork &amp; discovery</h2>
              <p className="-mt-2 text-[13px]" style={{ color: "var(--color-fog-500)" }}>Marquee uses <b>TMDB</b> (free) for posters, metadata, recommendations and requests, and <b>fanart.tv</b> (free) for clean franchise logos. Both take a minute to set up — paste the keys here, or skip and add them later in Settings.</p>
              <div>
                <div className="mb-1.5 flex items-center justify-between"><span className="text-[12px] font-semibold uppercase tracking-wide" style={{ color: "var(--color-fog-500)" }}>TMDB API key <span style={{ color: "var(--color-brand-soft)" }}>· {mode === "fs" ? "needed" : "recommended"}</span></span><a href={TMDB_HELP} target="_blank" rel="noreferrer" className="text-[12px] font-semibold" style={{ color: "var(--color-brand-soft)" }}>Get a free key</a></div>
                <input className={input} style={inputStyle} type="password" value={tmdbKey} onChange={(e) => setTmdbKey(e.target.value)} placeholder="TMDB v3 API key" />
              </div>
              <div>
                <div className="mb-1.5 flex items-center justify-between"><span className="text-[12px] font-semibold uppercase tracking-wide" style={{ color: "var(--color-fog-500)" }}>fanart.tv key <span style={{ color: "var(--color-fog-600,#6a6a80)" }}>· optional</span></span><a href={FANART_HELP} target="_blank" rel="noreferrer" className="text-[12px] font-semibold" style={{ color: "var(--color-brand-soft)" }}>Get a free key</a></div>
                <input className={input} style={inputStyle} type="password" value={fanartKey} onChange={(e) => setFanartKey(e.target.value)} placeholder="fanart.tv API key" />
              </div>
              {mode === "fs" ? <div><div className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide" style={{ color: "var(--color-fog-500)" }}>Server name</div><input className={input} style={inputStyle} value={name} onChange={(e) => setName(e.target.value)} placeholder="Marquee" /></div> : null}
              {!tmdbKey.trim() ? <p className="rounded-xl px-3.5 py-2.5 text-[12px]" style={{ background: "rgba(245,180,80,0.08)", color: "#e8b65a" }}>{mode === "fs" ? "Marquee uses TMDB to recognise each film and show from its folder name, so this key is needed to build your library. It is free." : "Without a TMDB key, artwork and discovery will be limited. You can add one any time."}</p> : null}
              {err ? <span className="text-[12.5px] font-semibold" style={{ color: "#ff7a7a" }}>{err}</span> : null}
            </div>
          ) : (
            <div className="flex flex-col gap-5">
              <h2 className="text-[18px] font-bold">{mode === "fs" ? "Scanning your folders" : "Importing your library"}</h2>
              <p className="-mt-3 text-[13px]" style={{ color: "var(--color-fog-500)" }}>
                {mode === "fs"
                  ? "Marquee is matching each title to TMDB and pulling posters & backdrops onto this server."
                  : "Marquee is pulling your titles, metadata and artwork onto this server so they live here — not read live from Plex."}
              </p>
              {(() => {
                const total = imp?.catalog?.total || 0;
                const artPct = imp?.art_percent || 0;
                const catDone = total > 0;
                const artDone = !imp?.running && catDone;
                const empty = !!imp && !imp.running && !catDone && !/catalog|scan|collections/.test(imp.phase || "");
                const Row = ({ label, done, active, detail }: { label: string; done: boolean; active: boolean; detail: string }) => (
                  <div className="flex items-center gap-3">
                    <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-[11px]" style={{ background: done ? "linear-gradient(135deg,#5ad19a,#3aa876)" : active ? "var(--ai,linear-gradient(135deg,#8b6cff,#d16bff))" : "rgba(255,255,255,0.08)", color: "#fff" }}>
                      {done ? "✓" : active ? <span className="h-3 w-3 animate-spin rounded-full border-2 border-white/30 border-t-white" /> : ""}
                    </span>
                    <div className="flex-1">
                      <div className="text-[13.5px] font-semibold" style={{ color: done || active ? "#fff" : "var(--color-fog-500)" }}>{label}</div>
                      <div className="text-[12px]" style={{ color: "var(--color-fog-500)" }}>{detail}</div>
                    </div>
                  </div>
                );
                return (
                  <div className="flex flex-col gap-4">
                    <Row label={mode === "fs" ? "Matching titles to TMDB" : "Indexing titles & metadata"} done={catDone} active={!catDone && !empty} detail={catDone ? `${imp?.catalog?.movies || 0} movies · ${imp?.catalog?.shows || 0} shows` : empty ? "Finished: nothing found" : (mode === "fs" ? "Scanning your folders…" : "Reading your Plex library…")} />
                    <div>
                      <Row label="Importing artwork" done={artDone} active={catDone && !artDone} detail={catDone ? (artDone ? "All posters & backdrops stored locally" : `${artPct}% — posters & backdrops`) : empty ? "Nothing to fetch yet" : "Waiting for the index…"} />
                      {catDone && !artDone ? (
                        <div className="mt-2.5 ml-9 h-1.5 overflow-hidden rounded-full" style={{ background: "rgba(255,255,255,0.1)" }}>
                          <div className="h-full rounded-full transition-all" style={{ width: `${Math.max(4, artPct)}%`, background: "linear-gradient(90deg,#8b6cff,#d16bff)" }} />
                        </div>
                      ) : null}
                    </div>
                    {empty ? (
                      <div className="rounded-xl px-3.5 py-3 text-[12.5px] leading-relaxed" style={{ background: "rgba(245,180,80,0.08)", color: "#e8b65a" }}>
                        Nothing was recognised. {mode === "fs" ? "Check that the folders you chose hold your films and shows, and that each film has its own folder named Title (Year)." : "Check that Plex is running and the libraries were matched."} You can enter now and fix this in Settings, Libraries.
                      </div>
                    ) : (
                      <p className="text-[12px]" style={{ color: "var(--color-fog-600,#6a6a80)" }}>
                        {catDone ? "You can enter now. Artwork keeps importing in the background." : "This takes a moment on a large library."}
                        {catDone && mode === "fs" && imp?.unmatched ? ` ${imp.unmatched} ${imp.unmatched === 1 ? "folder was" : "folders were"} not recognised from the name; you can say what ${imp.unmatched === 1 ? "it is" : "they are"} in Settings, Libraries.` : ""}
                      </p>
                    )}
                  </div>
                );
              })()}
            </div>
          )}
        </div>

        <div className="mt-5 flex items-center justify-between gap-3">
          <button onClick={back} className="rounded-xl px-5 py-2.5 text-[13.5px] font-bold disabled:opacity-0" style={{ color: "var(--color-fog-300)" }} disabled={idx === 0 || cur === "import" || (signedIn && idx === 1)}>Back</button>
          {cur === "pin" ? (
            <button onClick={savePin} disabled={!canPin || busy} className={primary} style={primaryStyle}>{busy ? "Saving…" : "Continue"}</button>
          ) : cur === "choose" ? (
            <span className="text-[12.5px]" style={{ color: "var(--color-fog-600,#6a6a80)" }}>Pick a source to continue</span>
          ) : cur === "plex" ? (
            <button onClick={next} disabled={!canPlex} className={primary} style={primaryStyle}>Continue</button>
          ) : cur === "folders" ? (
            <button onClick={next} disabled={!canFolders} className={primary} style={primaryStyle}>Continue</button>
          ) : cur === "map" ? (
            <button onClick={next} className={primary} style={primaryStyle}>Continue</button>
          ) : cur === "art" ? (
            <button onClick={finish} disabled={busy || needKey} className={primary} style={{ ...primaryStyle, opacity: busy ? 0.6 : 1 }}>{busy ? "Checking…" : (mode === "fs" ? "Finish & scan" : "Finish & import")}</button>
          ) : (
            <button onClick={() => window.location.reload()} disabled={!imp || (imp.running && !imp.catalog?.total)} className={primary} style={primaryStyle}>Enter Marquee</button>
          )}
        </div>
      </div>
    </div>
  );
}
