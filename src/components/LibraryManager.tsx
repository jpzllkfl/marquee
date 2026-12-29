import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type FsDrive, type FsFolder, type LibraryOverview, type LibScanResult, type ManagedLibrary, type UnmatchedFolder } from "../lib/api";
import FixMatch from "./FixMatch";

/* The library manager: what each library reads, every drive this server can see, and the
   folders inside them. Two panels (Libraries, Drives & folders) and one folder picker share
   the same pieces so a folder looks and behaves the same wherever it shows. */

const grad = "var(--ai,linear-gradient(135deg,#8b6cff,#d16bff))";
const GREEN = "#5ad19a", AMBER = "#f2b84b", RED = "#ff7a7a";
const card = { background: "var(--glass-panel)", border: "1px solid var(--glass-line)", boxShadow: "var(--glass-shadow)" } as const;
const quiet = { background: "var(--glass-chip)", color: "var(--color-fog-100)", border: "1px solid rgba(255,255,255,0.12)" } as const;
const btn = "inline-flex h-10 items-center justify-center gap-2 rounded-xl px-4 text-[13.5px] font-bold transition active:scale-[0.97] disabled:opacity-50";
const muted = { color: "var(--color-fog-500)" } as const;

const I = {
  film: <path d="M4 5h16v14H4zM8 5v14M16 5v14M4 9.5h4M4 14.5h4M16 9.5h4M16 14.5h4" />,
  tv: <><rect x="3" y="5" width="18" height="12" rx="2" /><path d="M8 21h8M12 17v4" /></>,
  cam: <><rect x="2.5" y="6" width="13" height="12" rx="2.5" /><path d="m15.5 10.5 6-3.5v10l-6-3.5" /></>,
  folder: <path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4.6l2 2.2h8.4A1.5 1.5 0 0 1 21 9.7v8.8A1.5 1.5 0 0 1 19.5 20h-15A1.5 1.5 0 0 1 3 18.5z" />,
  drive: <><rect x="3" y="13" width="18" height="7" rx="2" /><path d="M5.5 13 7.4 5.6A2 2 0 0 1 9.3 4h5.4a2 2 0 0 1 1.9 1.6L18.5 13M7 16.5h.01M10.5 16.5h.01" /></>,
  net: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.6 2.6 2.6 15.4 0 18M12 3c-2.6 2.6-2.6 15.4 0 18" /></>,
  usb: <><path d="M12 3v14" /><path d="M9 6l3-3 3 3" /><circle cx="12" cy="19" r="2" /><path d="M7 9v3l5 3M17 8v4l-5 3" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  scan: <><path d="M20 12a8 8 0 1 1-2.3-5.6" /><path d="M20 4v5h-5" /></>,
  chev: <path d="m9 6 6 6-6 6" />,
  up: <path d="M12 19V6M6 11l6-6 6 6" />,
  x: <path d="M6 6l12 12M18 6 6 18" />,
  check: <path d="M20 6 9 17l-5-5" />,
};
function Ic({ d, size = 17, sw = 2 }: { d: React.ReactNode; size?: number; sw?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" className="shrink-0">{d}</svg>;
}

function bytes(n: number): string {
  if (!n) return "0";
  if (n >= 1e12) return `${(n / 1e12).toFixed(n >= 1e13 ? 0 : 1)} TB`;
  if (n >= 1e9) return `${Math.round(n / 1e9)} GB`;
  return `${Math.round(n / 1e6)} MB`;
}
function ago(at?: number): string {
  if (!at) return "";
  const s = Math.max(0, Date.now() / 1000 - at);
  if (s < 90) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}
const noun = (t: "movie" | "show" | "video", n: number) => (t === "video" ? (n === 1 ? "video" : "videos") : t === "movie" ? (n === 1 ? "film" : "films") : n === 1 ? "show" : "shows");
// what a library holds, in one word; its icon
const holds = (l: { type: "movie" | "show"; videos?: boolean }): "movie" | "show" | "video" => (l.videos ? "video" : l.type);
const libIcon = (l: { type: "movie" | "show"; videos?: boolean }) => (l.videos ? I.cam : l.type === "movie" ? I.film : I.tv);
function driveTitle(d: FsDrive): string {
  if (d.letter) return d.name ? `${d.name} (${d.letter}:)` : `Drive ${d.letter}:`;
  return d.host ? `${d.name} on ${d.host}` : d.name || d.path;
}
function scanLine(r?: LibScanResult | null, listed?: boolean, titles?: number): { text: string; color?: string } {
  if (!r) return { text: listed && titles ? "" : "Not scanned from here yet" };   // filled by the first import: nothing to say
  if (!r.ok) return { text: `Last scan stopped: ${r.error || "unknown problem"}`, color: RED };
  const bits = [`Scanned ${ago(r.at)}`];
  if (r.added) bits.push(`${r.added} added`);
  if (r.removed) bits.push(`${r.removed} removed`);
  if (!r.added && !r.removed) bits.push("nothing new");
  if (r.unmatched && !listed) bits.push(`${r.unmatched} not recognised`);
  return { text: bits.join(" · ") };
}
const PHASE: Record<string, string> = { starting: "Starting", plex: "Reading Plex", folders: "Reading folders" };

function useOverview() {
  const q = useQuery({ queryKey: ["libraries"], queryFn: () => api.libraries(), refetchInterval: (query) => ((query.state.data as LibraryOverview | undefined)?.scan?.running ? 1500 : 20000) });
  return q;
}

function Skeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-3">
      {Array.from({ length: rows }).map((_, i) => <div key={i} className="skeleton h-[112px] rounded-2xl" />)}
    </div>
  );
}
function Notice({ tone, children }: { tone: "bad" | "good" | "info"; children: React.ReactNode }) {
  const c = tone === "bad" ? RED : tone === "good" ? GREEN : "var(--color-brand-soft)";
  return (
    <div className="fade-in flex items-start gap-2.5 rounded-xl px-3.5 py-2.5 text-[13px] font-semibold" role="status"
      style={{ background: "rgba(255,255,255,0.04)", border: `1px solid ${tone === "bad" ? "rgba(255,122,122,0.35)" : "rgba(255,255,255,0.1)"}`, color: c }}>
      <span className="mt-[5px] h-2 w-2 shrink-0 rounded-full" style={{ background: c }} />
      <span className="min-w-0 break-words">{children}</span>
    </div>
  );
}

/* ── Libraries ─────────────────────────────────────────────────────────────── */
export function LibrariesPanel({ onBrowse }: { onBrowse?: (path: string) => void }) {
  const q = useOverview();
  const qc = useQueryClient();
  const [msg, setMsg] = useState<{ tone: "bad" | "good"; text: string } | null>(null);
  const [adding, setAdding] = useState<ManagedLibrary | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);   // "kind|path" awaiting a second tap
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [newName, setNewName] = useState("");
  const [newType, setNewType] = useState<"movie" | "show" | "video">("movie");
  const [renaming, setRenaming] = useState<{ kind: string; name: string } | null>(null);
  const [dropLib, setDropLib] = useState<string | null>(null);
  const [showUnm, setShowUnm] = useState<Record<string, boolean>>({});
  const [fixing, setFixing] = useState<UnmatchedFolder | null>(null);
  const data = q.data;
  const scan = data?.scan;
  const say = (tone: "bad" | "good", text: string) => { setMsg({ tone, text }); window.setTimeout(() => setMsg(null), 6000); };
  const refresh = () => { qc.invalidateQueries({ queryKey: ["libraries"] }); qc.invalidateQueries({ queryKey: ["fs"] }); qc.invalidateQueries({ queryKey: ["library-list"] }); };
  const createLib = async () => {
    const r = await api.libraryCreate(newName, newType).catch(() => ({ ok: false, error: "The server did not answer." } as { ok: boolean; error?: string; name?: string }));
    if (r.ok) { say("good", `${r.name} is ready. Add a folder to it below.`); setNewName(""); } else say("bad", r.error || "The library could not be made.");
    refresh();
  };
  const saveName = async () => {
    if (!renaming) return;
    const r = await api.libraryRename(renaming.kind, renaming.name).catch(() => ({ ok: false, error: "The server did not answer." }));
    if (!r.ok) say("bad", r.error || "The name could not be changed."); else setRenaming(null);
    refresh();
  };
  const removeLib = async (lib: ManagedLibrary) => {
    setDropLib(null);
    const r = await api.libraryDelete(lib.kind).catch(() => ({ ok: false, error: "The server did not answer." }));
    if (r.ok) say("good", `${lib.name} was removed. Your files were not touched.`); else say("bad", r.error || "The library could not be removed.");
    refresh();
  };

  const startScan = async (kind?: string) => {
    const r = await api.libraryScan(kind).catch(() => ({ ok: false, error: "The server did not answer." }));
    if (!r.ok) say("bad", r.error || "The scan could not start.");
    refresh();
  };
  const remove = async (lib: ManagedLibrary, path: string) => {
    setConfirm(null);
    const r = await api.libraryFolderRemove(lib.kind, path).catch(() => ({ ok: false, error: "The server did not answer." } as { ok: boolean; error?: string; removedTitles?: number }));
    if (r.ok) say("good", `${lib.name} no longer reads ${path}.${r.removedTitles ? ` ${r.removedTitles} titles left Marquee.` : ""} Your files were not touched.`);
    else say("bad", r.error || "That folder could not be removed.");
    refresh();
  };

  if (q.isLoading) return <Skeleton rows={4} />;
  if (!data) return <Notice tone="bad">Libraries could not be loaded. Check that the server is running, then reload.</Notice>;
  const total = data.libraries.reduce((a, l) => a + l.titles, 0);
  const offline = data.libraries.reduce((a, l) => a + l.folders.filter((f) => !f.online).length, 0);

  return (
    <div className="flex flex-col gap-4">
      <section className="rounded-2xl p-5 sm:p-6" style={card}>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          <div className="min-w-0 flex-1 basis-[260px]">
            <h2 className="font-display text-[17px] font-bold tracking-tight">Your libraries</h2>
            <p className="mt-1 text-[13px] leading-relaxed" style={muted}>
              {total.toLocaleString()} {total === 1 ? "title" : "titles"} in {data.libraries.filter((l) => l.folders.length).length} {data.libraries.filter((l) => l.folders.length).length === 1 ? "library" : "libraries"}.
              {offline ? <span style={{ color: AMBER }}> {offline} {offline === 1 ? "folder is" : "folders are"} not reachable right now.</span> : null}
              {" "}A library is a set of folders; Marquee reads them and keeps its own index.
            </p>
          </div>
          <button className={btn + " text-white"} style={{ background: grad, boxShadow: "0 10px 24px -8px rgba(139,108,255,0.7)" }}
            disabled={!!scan?.running} onClick={() => startScan()}>
            <span className={scan?.running ? "animate-spin" : ""}><Ic d={I.scan} /></span>
            {scan?.running ? "Scanning…" : "Scan all libraries"}
          </button>
        </div>
        {scan?.running ? (
          <div className="mt-4">
            <div className="h-1.5 overflow-hidden rounded-full" style={{ background: "rgba(255,255,255,0.08)" }}>
              <div className="skeleton h-full w-full rounded-full" style={{ background: "rgba(139,108,255,0.55)" }} />
            </div>
            <div className="mt-2 text-[12.5px] font-semibold" style={{ color: "var(--color-brand-soft)" }}>
              {PHASE[scan.phase] || "Working"}{scan.kind ? `: ${data.libraries.find((l) => l.kind === scan.kind)?.name || scan.kind}` : ""}
            </div>
          </div>
        ) : null}
        {msg ? <div className="mt-4"><Notice tone={msg.tone}>{msg.text}</Notice></div> : null}
        <div className="mt-5 flex flex-wrap items-center gap-2 border-t pt-4" style={{ borderColor: "rgba(255,255,255,0.07)" }}>
          <label htmlFor="newlib-name" className="w-full text-[11.5px] font-bold uppercase tracking-[0.12em] sm:w-auto sm:pr-1" style={muted}>New library</label>
          <input id="newlib-name" className="h-10 min-w-0 flex-1 basis-[180px] rounded-xl px-3.5 text-[14px] font-medium outline-none" style={{ background: "var(--glass-field)", border: "1px solid rgba(255,255,255,0.09)", color: "var(--color-fog-100)" }}
            value={newName} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && newName.trim().length > 1) createLib(); }} placeholder="Name, e.g. Home Videos" maxLength={40} />
          <select id="newlib-type" aria-label="What it holds" className="h-10 rounded-xl px-3 text-[13.5px] font-bold outline-none" style={quiet} value={newType} onChange={(e) => setNewType(e.target.value as "movie" | "show" | "video")}>
            <option value="movie">Films</option>
            <option value="show">Series</option>
            {data.ownLibrary ? <option value="video">Home videos</option> : null}
          </select>
          <button className={btn} style={quiet} disabled={newName.trim().length < 2} onClick={createLib}><Ic d={I.plus} size={16} sw={2.4} />Create</button>
        </div>
      </section>

      {data.libraries.map((lib) => {
        const busy = scan?.running && (scan.kind === lib.kind || !scan.kind);
        const unm = lib.unmatched || [];
        const toMatch = unm.filter((u) => !u.reason).length, leftOut = unm.length - toMatch;
        const sl = scanLine(lib.lastScan, !!lib.unmatched, lib.titles);
        const many = lib.folders.length > 4;
        const shown = many && !open[lib.kind] ? lib.folders.slice(0, 3) : lib.folders;
        const down = lib.folders.filter((f) => !f.online).length;
        return (
          <section key={lib.kind} className="rounded-2xl p-5 sm:p-6" style={card}>
            <div className="flex flex-wrap items-center gap-3">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[13px]" style={{ background: "rgba(139,108,255,0.16)", color: "var(--color-brand-soft)", border: "1px solid rgba(139,108,255,0.28)" }}>
                <Ic d={libIcon(lib)} size={20} />
              </span>
              <div className="min-w-0 flex-1 basis-[180px]">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  {renaming?.kind === lib.kind ? (
                    <span className="flex flex-wrap items-center gap-2">
                      <input id={"rename-" + lib.kind} aria-label="Library name" autoFocus className="h-9 w-[190px] rounded-lg px-3 text-[14px] font-bold outline-none" style={{ background: "var(--glass-field)", border: "1px solid rgba(255,255,255,0.14)", color: "var(--color-fog-100)" }}
                        value={renaming.name} maxLength={40} onChange={(e) => setRenaming({ kind: lib.kind, name: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") saveName(); if (e.key === "Escape") setRenaming(null); }} />
                      <button className="h-9 rounded-lg px-3 text-[12.5px] font-bold text-white" style={{ background: grad }} onClick={saveName}>Save</button>
                      <button className="h-9 rounded-lg px-3 text-[12.5px] font-bold" style={quiet} onClick={() => setRenaming(null)}>Cancel</button>
                    </span>
                  ) : (
                    <button className="group/name inline-flex items-center gap-1.5 text-left" title="Rename" onClick={() => setRenaming({ kind: lib.kind, name: lib.name })}>
                      <h3 className="font-display text-[16.5px] font-bold tracking-tight">{lib.name}</h3>
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="opacity-40 transition group-hover/name:opacity-100"><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></svg>
                    </button>
                  )}
                  {lib.plex ? <span className="rounded-full px-2 py-[3px] text-[10.5px] font-bold uppercase tracking-wide" style={{ background: "rgba(242,184,75,0.13)", color: AMBER }}>From Plex{lib.plex !== lib.name ? `: ${lib.plex}` : ""}</span> : null}
                </div>
                <div className="mt-0.5 text-[12.5px]" style={muted}>
                  {lib.folders.length ? <>{lib.titles.toLocaleString()} {noun(holds(lib), lib.titles)} · {lib.folders.length} {lib.folders.length === 1 ? "folder" : "folders"}{down ? <span style={{ color: AMBER }}> · {down} offline</span> : null}</> : "No folders yet"}
                </div>
              </div>
              <div className="flex shrink-0 gap-2">
                <button className={btn} style={quiet} disabled={!!scan?.running || !lib.folders.length} onClick={() => startScan(lib.kind)} title={`Read ${lib.name} again`}>
                  <span className={busy ? "animate-spin" : ""}><Ic d={I.scan} size={16} /></span>
                  {busy ? "Scanning…" : "Scan"}
                </button>
                <button className={btn} style={quiet} onClick={() => setAdding(lib)}><Ic d={I.plus} size={16} sw={2.4} />Add folder</button>
                {lib.custom ? (dropLib === lib.kind
                  ? <button className={btn} style={{ background: RED, color: "#1a0606" }} onClick={() => removeLib(lib)}>Remove library?</button>
                  : <button className={btn} style={quiet} onClick={() => { setDropLib(lib.kind); window.setTimeout(() => setDropLib((d) => (d === lib.kind ? null : d)), 5000); }} title="Remove this library. Files stay.">Remove</button>) : null}
              </div>
            </div>

            {lib.folders.length ? (
              <ul className="mt-4 flex flex-col overflow-hidden rounded-xl" style={{ border: "1px solid rgba(255,255,255,0.07)" }}>
                {shown.map((f, i) => {
                  const key = `${lib.kind}|${f.path}`;
                  return (
                    <li key={f.path} className="flex min-h-[46px] flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2" style={{ background: i % 2 ? "rgba(255,255,255,0.015)" : "rgba(255,255,255,0.035)" }}>
                      <span className="h-2 w-2 shrink-0 rounded-full" title={f.online ? "Reachable" : "Not reachable right now"} style={{ background: f.online ? GREEN : AMBER, boxShadow: f.online ? "0 0 8px rgba(90,209,154,0.6)" : undefined }} />
                      <button className="min-w-0 flex-1 basis-[150px] break-all text-left font-mono text-[12.5px] font-medium hover:underline" style={{ color: "var(--color-fog-100)" }}
                        onClick={() => onBrowse?.(f.path)} disabled={!onBrowse} title="Open in Drives & folders">{f.path}</button>
                      <span className="shrink-0 text-[12px] font-semibold tabular-nums" style={{ color: f.online ? "var(--color-fog-500)" : AMBER }}>
                        {!f.online ? "Offline" : f.titles != null ? `${f.titles.toLocaleString()} ${noun(lib.videos ? "video" : "movie", f.titles)}` : ""}
                      </span>
                      {f.source === "marquee" ? (
                        confirm === key ? (
                          <span className="flex w-full items-center justify-end gap-2 sm:w-auto">
                            <span className="text-[12px]" style={muted}>Stop reading it? Files stay.</span>
                            <button className="h-8 rounded-lg px-3 text-[12.5px] font-bold" style={{ background: "rgba(255,122,122,0.16)", color: RED }} onClick={() => remove(lib, f.path)}>Remove</button>
                            <button className="h-8 rounded-lg px-3 text-[12.5px] font-bold" style={quiet} onClick={() => setConfirm(null)}>Keep</button>
                          </span>
                        ) : (
                          <button aria-label={`Remove ${f.path}`} className="grid h-8 w-8 shrink-0 place-items-center rounded-lg transition hover:bg-white/10" style={muted} onClick={() => setConfirm(key)}><Ic d={I.x} size={15} sw={2.3} /></button>
                        )
                      ) : null}
                    </li>
                  );
                })}
                {many ? (
                  <li>
                    <button className="flex h-10 w-full items-center justify-center gap-1.5 text-[12.5px] font-bold transition hover:bg-white/5" style={{ color: "var(--color-brand-soft)" }}
                      onClick={() => setOpen((o) => ({ ...o, [lib.kind]: !o[lib.kind] }))}>
                      {open[lib.kind] ? "Show fewer" : `Show all ${lib.folders.length} folders`}
                    </button>
                  </li>
                ) : null}
              </ul>
            ) : (
              <button onClick={() => setAdding(lib)} className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl py-5 text-[13.5px] font-semibold transition hover:bg-white/5" style={{ border: "1.5px dashed rgba(255,255,255,0.14)", color: "var(--color-fog-300)" }}>
                <Ic d={I.folder} />Choose a folder for {lib.name}
              </button>
            )}
            {lib.folders.length && sl.text ? <div className="mt-3 text-[12px]" style={{ color: sl.color || "var(--color-fog-500)" }}>{sl.text}</div> : null}
            {unm.length ? (
              <div className="mt-3">
                <button className="inline-flex h-9 items-center gap-2 rounded-lg px-3 text-[12.5px] font-bold transition hover:bg-white/5" style={{ color: AMBER, border: "1px solid rgba(242,184,75,0.3)" }}
                  aria-expanded={!!showUnm[lib.kind]} onClick={() => setShowUnm((o) => ({ ...o, [lib.kind]: !o[lib.kind] }))}>
                  {[toMatch ? `${toMatch} ${toMatch === 1 ? "folder" : "folders"} not recognised` : "", leftOut ? `${leftOut} ${leftOut === 1 ? "file" : "files"} left out` : ""].filter(Boolean).join(" · ")}
                  <span className={"transition " + (showUnm[lib.kind] ? "rotate-90" : "")}><Ic d={I.chev} size={13} sw={2.4} /></span>
                </button>
                {showUnm[lib.kind] ? (
                  <>
                    {toMatch ? <p className="mt-2.5 text-[12.5px] leading-relaxed" style={muted}>
                      Marquee could not tell which {lib.type === "movie" ? "film" : "show"} these are from their names, so they are not in the library yet. Say which one each is, or rename the folder to {lib.type === "movie" ? "Title (Year)" : "the show's name"} and scan again.
                    </p> : null}
                    <ul className="mt-2.5 flex flex-col overflow-hidden rounded-xl" style={{ border: "1px solid rgba(255,255,255,0.07)" }}>
                      {unm.map((u, i) => (
                        <li key={u.id} className="flex min-h-[46px] flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2" style={{ background: i % 2 ? "rgba(255,255,255,0.015)" : "rgba(255,255,255,0.035)" }}>
                          <span className="min-w-0 flex-1 basis-[180px] break-words text-[13px] font-semibold" style={{ color: "var(--color-fog-100)" }}>{u.name}</span>
                          {u.reason
                            ? <span className="shrink-0 text-[12.5px]" style={muted}>{u.reason}</span>
                            : <button className="h-8 rounded-lg px-3 text-[12.5px] font-bold" style={quiet} onClick={() => setFixing(u)}>Match</button>}
                        </li>
                      ))}
                    </ul>
                  </>
                ) : null}
              </div>
            ) : null}
          </section>
        );
      })}

      {fixing ? (
        <FixMatch target={{ id: fixing.id, title: fixing.title, year: fixing.year ?? null }} onClose={() => setFixing(null)}
          onResult={(m) => { say(/^Re-matched/.test(m) ? "good" : "bad", m.replace(/^Re-matched to/, "Matched to").replace(" — updating…", ". Adding it to the library now.")); window.setTimeout(refresh, 3500); window.setTimeout(refresh, 9000); }} />
      ) : null}
      {adding ? (
        <FolderPicker title={`Add a folder to ${adding.name}`} confirmLabel={`Add to ${adding.name}`}
          hint={adding.videos ? "Pick the folder that holds your videos. Every video in it becomes a title, and each folder inside it a group." : adding.type === "movie" ? "Pick the folder that holds your film folders, for example Movies." : "Pick the folder that holds one folder per show, for example TV Shows."}
          onClose={() => setAdding(null)}
          onPick={async (path) => {
            const r = await api.libraryFolderAdd(adding.kind, path).catch(() => ({ ok: false, error: "The server did not answer." }));
            if (!r.ok) return r.error || "That folder could not be added.";
            say("good", `${adding.name} now reads ${path}. Scanning it now.`);
            setAdding(null); refresh();
            return null;
          }} />
      ) : null}
    </div>
  );
}

/* ── Drives ────────────────────────────────────────────────────────────────── */
function DriveCard({ d, on, onOpen }: { d: FsDrive; on?: boolean; onOpen: () => void }) {
  const pct = d.total ? Math.min(100, (d.used / d.total) * 100) : 0;
  const bar = pct > 94 ? RED : pct > 85 ? AMBER : "var(--color-brand)";
  return (
    <button onClick={onOpen} disabled={!d.online}
      className="group flex w-full flex-col gap-3 rounded-2xl p-4 text-left transition enabled:hover:-translate-y-0.5 enabled:active:scale-[0.99] disabled:opacity-60"
      style={{ ...card, border: on ? "1px solid rgba(139,108,255,0.6)" : card.border, boxShadow: on ? "0 0 0 3px rgba(139,108,255,0.16), 0 22px 46px -34px rgba(0,0,0,0.85)" : card.boxShadow }}>
      <div className="flex items-center gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl" style={{ background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.08)", color: d.online ? "var(--color-fog-100)" : "var(--color-fog-500)" }}>
          <Ic d={d.type === "network" ? I.net : d.type === "removable" ? I.usb : I.drive} size={19} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14.5px] font-bold tracking-[-0.01em]" title={driveTitle(d)}>{driveTitle(d)}</div>
          <div className="text-[12px]" style={{ color: d.online ? "var(--color-fog-500)" : AMBER }}>
            {d.online ? `${bytes(d.free)} free of ${bytes(d.total)}` : "Not answering"}
          </div>
        </div>
        <span className="shrink-0 opacity-50 transition group-enabled:group-hover:translate-x-0.5 group-enabled:group-hover:opacity-100"><Ic d={I.chev} size={16} sw={2.4} /></span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full" style={{ background: "rgba(255,255,255,0.08)" }}>
        <div className="h-full rounded-full transition-[width] duration-700" style={{ width: `${pct}%`, background: bar }} />
      </div>
      <div className="flex min-h-[22px] flex-wrap gap-1.5">
        {d.libraries.length ? d.libraries.map((n) => (
          <span key={n} className="rounded-full px-2 py-[3px] text-[11px] font-semibold" style={{ background: "rgba(139,108,255,0.14)", color: "var(--color-brand-soft)" }}>{n}</span>
        )) : <span className="text-[12px]" style={muted}>No library reads this drive</span>}
      </div>
    </button>
  );
}

function LibMenu({ libs, onPick, label = "Add to a library" }: { libs: ManagedLibrary[]; onPick: (l: ManagedLibrary) => void; label?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const [up, setUp] = useState(false);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", h); document.addEventListener("keydown", k);
    return () => { document.removeEventListener("mousedown", h); document.removeEventListener("keydown", k); };
  }, [open]);
  const toggle = () => {
    const r = ref.current?.getBoundingClientRect();
    if (r) setUp(window.innerHeight - r.bottom < 330 && r.top > 330);   // open upward near the bottom edge
    setOpen((o) => !o);
  };
  return (
    <div ref={ref} className="relative shrink-0">
      <button onClick={toggle} aria-haspopup="menu" aria-expanded={open} className="inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-[12.5px] font-bold transition active:scale-[0.97]" style={quiet}>
        <Ic d={I.plus} size={14} sw={2.5} />{label}
      </button>
      {open ? (
        <div role="menu" className={"fade-in absolute right-0 z-50 max-h-[320px] w-[220px] overflow-y-auto rounded-xl p-1.5 shadow-2xl backdrop-blur-xl " + (up ? "bottom-full mb-2" : "top-full mt-2")}
          style={{ background: "rgba(22,20,36,0.97)", border: "1px solid rgba(255,255,255,0.12)", animationDuration: "0.16s" }}>
          {libs.map((l) => (
            <button key={l.kind} role="menuitem" onClick={() => { setOpen(false); onPick(l); }} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-[13.5px] font-semibold transition hover:bg-white/10" style={{ color: "var(--color-fog-100)" }}>
              <span style={{ color: "var(--color-brand-soft)" }}><Ic d={libIcon(l)} size={16} /></span>
              <span className="flex-1">{l.name}</span>
              <span className="text-[11px]" style={muted}>{l.videos ? "Videos" : l.type === "movie" ? "Films" : "Shows"}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/* One folder listing with breadcrumb. `action` draws the control at the end of each row. */
function Browser({ path, setPath, action, footer }: {
  path: string; setPath: (p: string) => void;
  action?: (f: FsFolder) => React.ReactNode; footer?: (path: string, listing: NonNullable<ReturnType<typeof useListing>["data"]>) => React.ReactNode;
}) {
  const q = useListing(path);
  const [find, setFind] = useState("");
  useEffect(() => setFind(""), [path]);
  const d = q.data;
  const folders = useMemo(() => {
    const all = d?.folders || [];
    const f = find.trim().toLowerCase();
    return f ? all.filter((x) => x.name.toLowerCase().includes(f)) : all;
  }, [d, find]);
  const crumbs = d?.crumbs || [];
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-1.5 pb-3">
        <button onClick={() => setPath("")} className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] font-bold transition hover:bg-white/10" style={{ color: "var(--color-brand-soft)" }}>
          <Ic d={I.drive} size={15} />Drives
        </button>
        {crumbs.map((c, i) => (
          <span key={c.path} className="flex min-w-0 items-center gap-1.5">
            <span style={muted}><Ic d={I.chev} size={13} sw={2.4} /></span>
            <button onClick={() => setPath(c.path)} disabled={i === crumbs.length - 1}
              className="h-8 max-w-[220px] truncate rounded-lg px-2 text-[12.5px] font-bold transition enabled:hover:bg-white/10"
              style={{ color: i === crumbs.length - 1 ? "#fff" : "var(--color-fog-300)" }}>{c.name}</button>
          </span>
        ))}
      </div>
      {d?.library ? (
        <div className="mb-3 text-[12.5px]" style={muted}>
          {d.library.exact ? <>This folder is read by <b style={{ color: "var(--color-brand-soft)" }}>{d.library.name}</b>.</> : <>Inside <b style={{ color: "var(--color-brand-soft)" }}>{d.library.name}</b> ({d.library.root}).</>}
        </div>
      ) : null}
      {(d?.folders?.length || 0) > 12 ? (
        <input value={find} onChange={(e) => setFind(e.target.value)} placeholder={`Find in ${d?.folders?.length.toLocaleString()} folders`} aria-label="Find a folder"
          className="mb-3 h-10 w-full rounded-xl px-3.5 text-[14px] font-medium outline-none transition focus:border-white/25"
          style={{ background: "var(--glass-field)", border: "1px solid rgba(255,255,255,0.09)", color: "var(--color-fog-100)" }} />
      ) : null}
      <div className="min-h-[180px] flex-1 overflow-y-auto rounded-xl" style={{ border: "1px solid rgba(255,255,255,0.07)" }}>
        {q.isLoading ? (
          <div className="flex flex-col gap-px p-2">{Array.from({ length: 6 }).map((_, i) => <div key={i} className="skeleton h-11 rounded-lg" />)}</div>
        ) : !d || !d.ok ? (
          <div className="grid h-full min-h-[180px] place-items-center p-6 text-center">
            <div>
              <div className="text-[14px] font-bold" style={{ color: AMBER }}>{d?.error || "This folder could not be opened."}</div>
              <button className={btn + " mt-4"} style={quiet} onClick={() => q.refetch()}><Ic d={I.scan} size={15} />Try again</button>
            </div>
          </div>
        ) : !folders.length ? (
          <div className="grid h-full min-h-[180px] place-items-center p-6 text-center text-[13.5px]" style={muted}>
            {find ? "No folder here matches that." : d.videos ? `No folders inside. ${d.videos} video ${d.videos === 1 ? "file sits" : "files sit"} directly here.` : "This folder has no folders inside."}
          </div>
        ) : (
          <ul>
            {d.parent !== undefined ? (
              <li>
                <button onClick={() => setPath(d.parent || "")} className="flex h-11 w-full items-center gap-3 px-3.5 text-left text-[13px] font-semibold transition hover:bg-white/5" style={muted}>
                  <Ic d={I.up} size={16} />Up one level
                </button>
              </li>
            ) : null}
            {folders.slice(0, 600).map((f, i) => (
              <li key={f.path} className="flex min-h-[46px] items-center gap-2 pr-2.5" style={{ background: i % 2 ? "transparent" : "rgba(255,255,255,0.022)" }}>
                <button onClick={() => setPath(f.path)} className="flex min-w-0 flex-1 items-center gap-3 self-stretch px-3.5 py-2 text-left transition hover:bg-white/5">
                  <span style={{ color: f.library ? "var(--color-brand-soft)" : "var(--color-fog-500)" }}><Ic d={I.folder} /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-[13.5px] font-semibold leading-snug" style={{ color: "var(--color-fog-100)" }}>{f.name}</span>
                    {f.library?.exact || f.contains?.length || f.titles ? (
                      <span className="block text-[11.5px]" style={muted}>
                        {f.library?.exact ? `${f.library.name} library` : f.contains?.length ? `Holds ${f.contains.join(", ")}` : ""}
                        {f.titles ? `${f.library?.exact || f.contains?.length ? " · " : ""}${f.titles.toLocaleString()} in Marquee` : ""}
                      </span>
                    ) : null}
                  </span>
                </button>
                {action ? action(f) : null}
              </li>
            ))}
            {folders.length > 600 ? <li className="px-3.5 py-3 text-[12.5px]" style={muted}>Showing the first 600. Use the search box to narrow it down.</li> : null}
          </ul>
        )}
      </div>
      {d?.ok && footer ? footer(path, d) : null}
    </div>
  );
}
function useListing(path: string) {
  return useQuery({ queryKey: ["fs", "list", path], queryFn: () => api.fsList(path), enabled: !!path, staleTime: 15000 });
}

export function DrivesPanel({ start, onStartUsed }: { start?: string; onStartUsed?: () => void }) {
  const drives = useQuery({ queryKey: ["fs", "drives"], queryFn: () => api.fsDrives(), refetchInterval: 30000 });
  const ov = useOverview();
  const qc = useQueryClient();
  const [path, setPath] = useState("");
  const [msg, setMsg] = useState<{ tone: "bad" | "good"; text: string } | null>(null);
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => { if (start) { setPath(start); onStartUsed?.(); } }, [start, onStartUsed]);
  useEffect(() => { if (path) top.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [path]);
  const libs = ov.data?.libraries || [];
  const say = (tone: "bad" | "good", text: string) => { setMsg({ tone, text }); window.setTimeout(() => setMsg(null), 6000); };
  const add = async (lib: ManagedLibrary, p: string) => {
    const r = await api.libraryFolderAdd(lib.kind, p).catch(() => ({ ok: false, error: "The server did not answer." }));
    if (r.ok) say("good", `${lib.name} now reads ${p}. Scanning it now.`); else say("bad", r.error || "That folder could not be added.");
    qc.invalidateQueries({ queryKey: ["libraries"] }); qc.invalidateQueries({ queryKey: ["fs"] });
  };
  const list = drives.data?.drives || [];
  const inUse = list.filter((d) => d.libraries.length).length;

  return (
    <div className="flex flex-col gap-4">
      <section className="rounded-2xl p-5 sm:p-6" style={card}>
        <h2 className="font-display text-[17px] font-bold tracking-tight">Drives</h2>
        <p className="mt-1 text-[13px] leading-relaxed" style={muted}>
          {drives.data ? `${list.length} drives and shares; ${inUse} hold a library. ` : ""}Open one to see its folders and add any of them to a library.
        </p>
        <div className="mt-4">
          {drives.isLoading ? (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 6 }).map((_, i) => <div key={i} className="skeleton h-[124px] rounded-2xl" />)}</div>
          ) : !drives.data ? (
            <Notice tone="bad">Drives could not be listed. Reload to try again.</Notice>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {list.map((d) => <DriveCard key={d.path} d={d} on={!!path && path.toLowerCase().startsWith(d.path.toLowerCase())} onOpen={() => setPath(d.path)} />)}
            </div>
          )}
        </div>
      </section>

      {path ? (
        <section ref={top} className="fade-in flex scroll-mt-28 flex-col rounded-2xl p-5 sm:p-6" style={card}>
          <div className="mb-1 flex items-center gap-3">
            <h2 className="font-display min-w-0 flex-1 text-[17px] font-bold tracking-tight">Folders</h2>
            <button aria-label="Close folders" onClick={() => setPath("")} className="grid h-9 w-9 place-items-center rounded-full transition hover:bg-white/10" style={muted}><Ic d={I.x} size={16} sw={2.3} /></button>
          </div>
          {msg ? <div className="mb-3"><Notice tone={msg.tone}>{msg.text}</Notice></div> : null}
          <Browser path={path} setPath={setPath}
            action={(f) => f.library ? (
              f.library.exact ? <span className="shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold" style={{ background: "rgba(90,209,154,0.13)", color: GREEN }}>In {f.library.name}</span> : null
            ) : f.contains?.length ? null : <LibMenu libs={libs} onPick={(l) => add(l, f.path)} />}
            footer={(p, d) => !d.library && !d.contains?.length && libs.length ? (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                <span className="min-w-0 break-all text-[12.5px]" style={muted}>No library reads <span className="font-mono">{p}</span>.</span>
                <LibMenu libs={libs} onPick={(l) => add(l, p)} label="Add this folder to a library" />
              </div>
            ) : null} />
        </section>
      ) : null}
    </div>
  );
}

/* ── Where things are saved: one folder per library for new downloads, and the book folders ── */
type FolderRow = { key: string; name: string; path: string; online: boolean; note?: string; set: (path: string) => Promise<{ ok: boolean; error?: string }> };

function FolderLine({ r, onPick }: { r: FolderRow; onPick: () => void }) {
  const c = !r.path ? "var(--color-fog-500)" : r.online ? GREEN : RED;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl p-3.5" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)" }}>
      <div className="min-w-0 flex-1 basis-[240px]">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: c }} />
          <span className="text-[14.5px] font-bold">{r.name}</span>
        </div>
        <div className="mt-1 break-all font-mono text-[12.5px]" style={muted}>{r.path || "No folder chosen"}{r.path && !r.online ? " · not reachable right now" : ""}</div>
      </div>
      <button onClick={onPick} className={btn} style={quiet}>{r.path ? "Change" : "Choose folder"}</button>
    </div>
  );
}

export function SaveFoldersPanel() {
  const q = useQuery({ queryKey: ["save-folders"], queryFn: () => api.saveFolders() });
  const qc = useQueryClient();
  const [picking, setPicking] = useState<FolderRow | null>(null);
  if (q.isLoading) return <div className="skeleton mt-5 h-[320px] rounded-2xl" />;
  if (!q.data) return null;
  const dl: FolderRow[] = q.data.rows.map((r) => ({ key: r.mt + r.lib, name: r.name, path: r.path, online: r.online, set: (p) => api.saveFolderSet(r.mt, r.lib, p) }));
  const books: FolderRow[] = q.data.books.map((b) => ({ key: b.id, name: b.name, path: b.path, online: b.online, set: (p) => api.bookFolderSet(b.id, p) }));
  const block = (title: string, desc: string, rows: FolderRow[]) => (
    <section className="mt-5 rounded-2xl p-5 sm:p-6" style={card}>
      <h2 className="font-display text-[17px] font-bold tracking-tight">{title}</h2>
      <p className="mt-1 text-[13px] leading-relaxed" style={muted}>{desc}</p>
      <div className="mt-4 grid gap-2.5">{rows.map((r) => <FolderLine key={r.key} r={r} onPick={() => setPicking(r)} />)}</div>
    </section>
  );
  return (
    <>
      {q.data.downloads === false ? null : block("New downloads", "The folder a requested film or series is saved into, by the library it belongs to.", dl)}
      {block("Books", "The folders your audiobooks and ebooks are read from.", books)}
      {picking ? (
        <FolderPicker title={`${picking.name} folder`} confirmLabel="Use this folder" onClose={() => setPicking(null)}
          onPick={async (path) => {
            const r = await picking.set(path).catch(() => ({ ok: false, error: "The server did not answer." }));
            if (!r.ok) return r.error || "That folder could not be used.";
            setPicking(null); qc.invalidateQueries({ queryKey: ["save-folders"] });
            return null;
          }} />
      ) : null}
    </>
  );
}

/* ── Folder picker (modal) ─────────────────────────────────────────────────── */
export function FolderPicker({ title, hint, confirmLabel, onPick, onClose }: {
  title: string; hint?: string; confirmLabel: string;
  onPick: (path: string) => Promise<string | null>;   // resolves to an error message, or null when done
  onClose: () => void;
}) {
  const drives = useQuery({ queryKey: ["fs", "drives"], queryFn: () => api.fsDrives() });
  const [path, setPath] = useState("");
  const [typed, setTyped] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { setTyped(path); setErr(""); }, [path]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", k);
    const prev = document.body.style.overflow; document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", k); document.body.style.overflow = prev; };
  }, [onClose]);
  const go = async () => {
    const p = (typed || path).trim();
    if (!p) return;
    setBusy(true); setErr("");
    const e = await onPick(p);
    setBusy(false);
    if (e) setErr(e);
  };
  return createPortal(
    <div className="fixed inset-0 z-[90] flex items-end justify-center sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-label={title}>
      <div className="fade-in absolute inset-0" style={{ background: "var(--glass-scrim)", backdropFilter: "blur(10px)", animationDuration: "0.2s" }} onClick={onClose} />
      <div className="hero-in relative flex max-h-[92dvh] w-full flex-col rounded-t-[26px] p-5 sm:max-w-[640px] sm:rounded-[26px] sm:p-6"
        style={{ background: "var(--glass-sheet)", backdropFilter: "var(--glass-blur)", WebkitBackdropFilter: "var(--glass-blur)", border: "1px solid rgba(255,255,255,0.1)", boxShadow: "0 40px 120px -20px rgba(0,0,0,0.9)", paddingBottom: "calc(env(safe-area-inset-bottom,0px) + 20px)", animationDuration: "0.28s" }}>
        <div className="mb-1 flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-[19px] font-bold tracking-tight">{title}</h2>
            {hint ? <p className="mt-1 text-[13px] leading-relaxed" style={muted}>{hint}</p> : null}
          </div>
          <button aria-label="Close" onClick={onClose} className="grid h-9 w-9 shrink-0 place-items-center rounded-full" style={{ background: "rgba(255,255,255,0.08)", color: "var(--color-fog-100)" }}><Ic d={I.x} size={16} sw={2.3} /></button>
        </div>
        <div className="mt-4 flex min-h-0 flex-1 flex-col">
          {!path ? (
            <div className="min-h-[220px] flex-1 overflow-y-auto">
              {drives.isLoading ? <div className="grid gap-3 sm:grid-cols-2">{Array.from({ length: 4 }).map((_, i) => <div key={i} className="skeleton h-[124px] rounded-2xl" />)}</div>
                : <div className="grid gap-3 sm:grid-cols-2">{(drives.data?.drives || []).map((d) => <DriveCard key={d.path} d={d} onOpen={() => setPath(d.path)} />)}</div>}
            </div>
          ) : <Browser path={path} setPath={setPath} />}
        </div>
        <div className="mt-4">
          <label className="mb-1.5 block text-[12px] font-semibold uppercase tracking-wide" style={muted} htmlFor="lm-path">Folder</label>
          <input id="lm-path" value={typed} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") go(); }}
            placeholder={drives.data?.sep === "/" ? "Pick above, or type a path such as /media/Movies" : "Pick above, or type a path such as \\\\server\\share\\Movies"} spellCheck={false} autoCapitalize="off" autoCorrect="off"
            className="h-11 w-full rounded-xl px-3.5 font-mono text-[13px] outline-none transition focus:border-white/25"
            style={{ background: "var(--glass-field)", border: "1px solid rgba(255,255,255,0.09)", color: "var(--color-fog-100)" }} />
          {err ? <div className="mt-3"><Notice tone="bad">{err}</Notice></div> : null}
          <div className="mt-4 flex gap-3">
            <button className={btn + " flex-1"} style={quiet} onClick={onClose}>Cancel</button>
            <button className={btn + " flex-[2] text-white"} style={{ background: grad, boxShadow: "0 10px 24px -8px rgba(139,108,255,0.7)" }} disabled={busy || !(typed || path).trim()} onClick={go}>
              {busy ? "Adding…" : confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
