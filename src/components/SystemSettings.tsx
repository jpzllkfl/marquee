import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type MaintenanceResult, type ServiceSetting } from "../lib/api";

/* Settings panels for the server itself: how it is reached (Network) and how its own data
   is looked after (Maintenance: backups, tidy-up, logs). Every control here acts at once;
   none of them waits for the page's Save button. */

const grad = "var(--ai,linear-gradient(135deg,#8b6cff,#d16bff))";
const GREEN = "#5ad19a", AMBER = "#f2b84b", RED = "#ff7a7a";
const card = { background: "var(--glass-panel)", border: "1px solid var(--glass-line)", boxShadow: "var(--glass-shadow)" } as const;
const quiet = { background: "var(--glass-chip)", color: "var(--color-fog-100)", border: "1px solid rgba(255,255,255,0.12)" } as const;
const field = { background: "var(--glass-field)", border: "1px solid rgba(255,255,255,0.09)", color: "var(--color-fog-100)" } as const;
const btn = "inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl px-4 text-[13.5px] font-bold transition active:scale-[0.97] disabled:opacity-50";
const muted = { color: "var(--color-fog-500)" } as const;

function Card({ title, desc, children }: { title: string; desc?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl p-5 sm:p-6" style={card}>
      <h2 className="font-display text-[17px] font-bold tracking-tight">{title}</h2>
      {desc ? <p className="mt-1 max-w-[64ch] text-[13px] leading-relaxed" style={muted}>{desc}</p> : null}
      <div className="mt-5 flex flex-col gap-4">{children}</div>
    </section>
  );
}
function Note({ tone, children }: { tone: "bad" | "good"; children: React.ReactNode }) {
  const c = tone === "bad" ? RED : GREEN;
  return (
    <div role="status" className="fade-in flex items-start gap-2.5 rounded-xl px-3.5 py-2.5 text-[13px] font-semibold" style={{ background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.1)", color: c }}>
      <span className="mt-[5px] h-2 w-2 shrink-0 rounded-full" style={{ background: c }} /><span className="min-w-0 break-words">{children}</span>
    </div>
  );
}
function size(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)} GB`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)} MB`;
  if (n >= 1e3) return `${Math.round(n / 1e3)} KB`;
  return `${n} bytes`;
}
function when(at: number): string {
  return new Date(at * 1000).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/* ── Network ───────────────────────────────────────────────────────────────── */
export function NetworkPanel() {
  const q = useQuery({ queryKey: ["network"], queryFn: () => api.network() });
  const qc = useQueryClient();
  const [pub, setPub] = useState("");
  const [port, setPort] = useState("");
  const [msg, setMsg] = useState<{ tone: "bad" | "good"; text: string } | null>(null);
  const [copied, setCopied] = useState("");
  useEffect(() => { if (q.data) { setPub(q.data.publicUrl || ""); setPort(String(q.data.savedPort || q.data.port)); } }, [q.data]);
  const d = q.data;
  const say = (tone: "bad" | "good", text: string) => { setMsg({ tone, text }); window.setTimeout(() => setMsg(null), 7000); };
  const copy = (t: string) => { navigator.clipboard?.writeText(t).then(() => { setCopied(t); window.setTimeout(() => setCopied(""), 1600); }).catch(() => {}); };
  const save = async () => {
    const fixed = !!d?.portFixed;           // the port is set where Marquee is started (Docker): not ours to change
    const p = fixed ? d!.port : parseInt(port, 10);
    if (!(p >= 1024 && p <= 65535)) { say("bad", "The port must be a number from 1024 to 65535."); return; }
    const u = pub.trim().replace(/\/+$/, "");
    if (u && !/^https?:\/\/[^\s/]+/i.test(u)) { say("bad", "The outside address must start with http:// or https://"); return; }
    await api.saveSettings(fixed ? { public_url: u } : { public_url: u, port: p }).catch(() => null);
    await qc.invalidateQueries({ queryKey: ["network"] });
    say("good", d && p !== d.port ? `Saved. Marquee moves to port ${p} the next time it restarts; until then it stays on ${d.port}.` : "Saved.");
  };
  if (q.isLoading) return <div className="skeleton h-[260px] rounded-2xl" />;
  if (!d) return <Note tone="bad">Network details could not be loaded.</Note>;
  const here = typeof window !== "undefined" ? window.location.origin : "";
  return (
    <div className="flex flex-col gap-4">
      <Card title="How to reach this server" desc="Open any of these in a browser, or enter one in the Marquee app.">
        <div className="flex flex-col overflow-hidden rounded-xl" style={{ border: "1px solid rgba(255,255,255,0.07)" }}>
          {[...d.lan.map((a) => ({ a, k: "On your home network" })),
            ...(d.docker && here && !d.lan.includes(here) && here !== d.publicUrl ? [{ a: here, k: "The address you opened this page with" }] : []),
            ...(d.publicUrl ? [{ a: d.publicUrl, k: "From anywhere" }] : [])].map((r, i) => (
            <div key={r.a} className="flex min-h-[52px] flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2" style={{ background: i % 2 ? "rgba(255,255,255,0.015)" : "rgba(255,255,255,0.035)" }}>
              <div className="min-w-0 flex-1 basis-[200px]">
                <div className="break-all font-mono text-[13px] font-semibold">{r.a}</div>
                <div className="text-[11.5px]" style={muted}>{r.k}{r.a === here ? " · you are here" : ""}</div>
              </div>
              <button className="h-8 rounded-lg px-3 text-[12.5px] font-bold" style={quiet} onClick={() => copy(r.a)}>{copied === r.a ? "Copied" : "Copy"}</button>
            </div>
          ))}
          {!d.lan.length && !d.publicUrl && !d.docker ? <div className="px-3.5 py-4 text-[13px]" style={muted}>No home-network address was found for this computer.</div> : null}
        </div>
        {d.docker
          ? <div className="text-[12px] leading-relaxed" style={muted}>Marquee runs in Docker here, so it cannot see this computer's home-network address. Other devices at home use this computer's own address and the port you published, for example http://192.168.1.50:3200.</div>
          : <div className="text-[12px]" style={muted}>Computer name: {d.host}</div>}
      </Card>
      <Card title="Addresses and port" desc="Marquee does not open your router by itself. To watch away from home, or to invite someone who lives elsewhere, put it behind a tunnel or reverse proxy and enter that address here. Invite links are then made with it, and Marquee checks it stays reachable.">
        <div className={"grid gap-4 " + (d.portFixed ? "" : "sm:grid-cols-[1fr_150px]")}>
          <label className="block">
            <span className="mb-1.5 block text-[12px] font-semibold uppercase tracking-wide" style={muted}>Outside address</span>
            <input value={pub} onChange={(e) => setPub(e.target.value)} placeholder="https://media.example.com" spellCheck={false} autoCapitalize="off" autoCorrect="off"
              className="h-11 w-full rounded-xl px-3.5 text-[14px] font-medium outline-none transition focus:border-white/25" style={field} />
          </label>
          {d.portFixed ? null : (
            <label className="block">
              <span className="mb-1.5 block text-[12px] font-semibold uppercase tracking-wide" style={muted}>Port</span>
              <input value={port} onChange={(e) => setPort(e.target.value.replace(/\D/g, "").slice(0, 5))} inputMode="numeric"
                className="h-11 w-full rounded-xl px-3.5 text-[14px] font-medium tabular-nums outline-none transition focus:border-white/25" style={field} />
            </label>
          )}
        </div>
        {d.portFixed ? (
          <div className="text-[12.5px] leading-relaxed" style={muted}>
            Port: <b style={{ color: "var(--color-fog-100)" }}>{d.port}</b>, set where Marquee is started.{d.docker ? <> To use another port, change the first number where the port is published (the ports line of docker-compose.yml, or <span className="font-mono">-p</span> in your docker run command; for example <span className="font-mono">8080:3200</span>) and start the container again.</> : <> Change MEGAPLEX_PORT there to move it.</>}
          </div>
        ) : null}
        {!d.portFixed && d.savedPort !== d.port ? <Note tone="good">Port {d.savedPort} is saved and starts on the next restart. Running on {d.port} now.</Note> : null}
        {msg ? <Note tone={msg.tone}>{msg.text}</Note> : null}
        <div><button className={btn + " text-white"} style={{ background: grad, boxShadow: "0 10px 24px -8px rgba(139,108,255,0.7)" }} onClick={save}>Save network settings</button></div>
      </Card>
    </div>
  );
}

/* ── Maintenance ───────────────────────────────────────────────────────────── */
const LOGS = [{ id: "server", label: "Server" }, { id: "errors", label: "Errors" }, { id: "watchdog", label: "Watchdog" }];

export function MaintenancePanel() {
  const q = useQuery({ queryKey: ["maintenance"], queryFn: () => api.maintenance(), refetchInterval: 15000 });
  const qc = useQueryClient();
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState<{ tone: "bad" | "good"; text: string } | null>(null);
  const [gone, setGone] = useState<string | null>(null);
  const [back, setBack] = useState<string | null>(null);        // the backup waiting for a second tap on Restore
  const [restarting, setRestarting] = useState(false);
  const [which, setWhich] = useState("server");
  const [showLog, setShowLog] = useState(false);
  const log = useQuery({ queryKey: ["logs", which], queryFn: () => api.logs(which, 300), enabled: showLog, refetchInterval: showLog ? 5000 : false });
  const box = useRef<HTMLPreElement>(null);
  useEffect(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight; }, [log.data, showLog]);
  const d = q.data;
  const say = (tone: "bad" | "good", text: string) => { setMsg({ tone, text }); window.setTimeout(() => setMsg(null), 9000); };
  const run = async (what: "backup" | "optimize" | "cleartranscodes" | "deletebackup" | "restore", name?: string) => {
    setBusy(what + (name || "")); setGone(null); setBack(null);
    const r: MaintenanceResult = await api.maintenanceRun(what, name).catch(() => ({ ok: false, error: "The server did not answer." }));
    setBusy("");
    if (!r.ok && !r.databases) say("bad", r.error || "That did not work.");
    else if (what === "restore") {
      // The server stops, lays the backup in and starts again. Wait for it, then load the page afresh.
      setRestarting(true);
      let tries = 0;
      const iv = window.setInterval(async () => {
        tries++;
        const up = await api.health().then(() => true).catch(() => false);
        if (up && tries > 4) { window.clearInterval(iv); window.location.reload(); }
        if (tries > 200) window.clearInterval(iv);
      }, 1500);
      return;
    }
    else if (what === "backup") say("good", `Backup saved: ${r.name} (${size(r.size || 0)}, ${r.files} files).`);
    else if (what === "optimize") {
      const skipped = (r.databases || []).filter((x) => !x.ok).map((x) => x.name);
      const unwell = (r.databases || []).filter((x) => x.ok && x.healthy === false).map((x) => x.name);
      say(unwell.length ? "bad" : "good", `Tidied ${(r.databases || []).length - skipped.length} databases, ${size(r.saved || 0)} recovered.` +
        (skipped.length ? ` Skipped while busy: ${skipped.join(", ")}.` : "") + (unwell.length ? ` Damage found in: ${unwell.join(", ")}. Restore a backup.` : " All passed their health check."));
    } else if (what === "cleartranscodes") say("good", `Cleared ${size(r.freed || 0)}.`);
    else say("good", "Backup deleted.");
    qc.invalidateQueries({ queryKey: ["maintenance"] });
  };
  const set = async (patch: Record<string, unknown>) => { await api.saveSettings(patch).catch(() => null); qc.invalidateQueries({ queryKey: ["maintenance"] }); };

  if (q.isLoading) return <div className="flex flex-col gap-4"><div className="skeleton h-[220px] rounded-2xl" /><div className="skeleton h-[160px] rounded-2xl" /></div>;
  if (!d) return <Note tone="bad">Maintenance details could not be loaded.</Note>;
  return (
    <div className="flex flex-col gap-4">
      {msg ? <Note tone={msg.tone}>{msg.text}</Note> : null}
      {restarting ? <Note tone="good">Putting the backup back. Marquee is restarting and this page reloads when it is ready. If it has not come back after a minute, start {d.docker === false ? "Marquee" : "the container"} again.</Note> : null}
      {!restarting && d.restored ? <Note tone={d.restored.error ? "bad" : "good"}>{d.restored.error ? `The backup could not be put back completely (${d.restored.files} files were). Try another backup.` : `Marquee is back to how it was in the backup you chose (${d.restored.files} files). How it was just before is kept as the newest backup.`}</Note> : null}
      <Card title="Backups" desc="One file holding Marquee's own data: the library index, watch history, requests, profiles, members, artwork choices and settings. Your films and shows are not part of it.">
        <div className="flex flex-wrap items-center gap-3">
          <button className={btn + " text-white"} style={{ background: grad, boxShadow: "0 10px 24px -8px rgba(139,108,255,0.7)" }} disabled={!!busy} onClick={() => run("backup")}>
            {busy === "backup" ? "Backing up…" : "Back up now"}
          </button>
          <label className="flex cursor-pointer items-center gap-2.5 text-[13.5px] font-semibold">
            <button role="switch" aria-checked={d.daily} onClick={() => set({ backup_daily: !d.daily })} className="relative h-7 w-12 shrink-0 rounded-full transition"
              style={{ background: d.daily ? grad : "rgba(255,255,255,0.15)" }}>
              <span className="absolute top-1 h-5 w-5 rounded-full bg-white transition-all" style={{ left: d.daily ? 26 : 4, boxShadow: "0 2px 5px rgba(0,0,0,0.55)" }} />
            </button>
            Back up every night
          </label>
          <label className="flex items-center gap-2 text-[13.5px] font-semibold">
            Keep
            <select value={d.keep} onChange={(e) => set({ backup_keep: Number(e.target.value) })} className="h-10 rounded-xl px-3 text-[13.5px] font-semibold outline-none" style={field} aria-label="How many backups to keep">
              {[3, 7, 14, 30].map((n) => <option key={n} value={n}>{n} backups</option>)}
            </select>
          </label>
        </div>
        {d.backups.length ? (
          <ul className="flex flex-col overflow-hidden rounded-xl" style={{ border: "1px solid rgba(255,255,255,0.07)" }}>
            {d.backups.map((b, i) => (
              <li key={b.name} className="flex min-h-[48px] flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2" style={{ background: i % 2 ? "rgba(255,255,255,0.015)" : "rgba(255,255,255,0.035)" }}>
                <span className="min-w-0 flex-1 basis-[170px] text-[13.5px] font-semibold">{when(b.at)}{i === 0 ? <span className="ml-2 text-[11.5px] font-bold" style={{ color: GREEN }}>Newest</span> : null}</span>
                <span className="text-[12.5px] tabular-nums" style={muted}>{size(b.size)}</span>
                {gone === b.name ? (
                  <span className="flex items-center gap-2">
                    <button className="h-8 rounded-lg px-3 text-[12.5px] font-bold" style={{ background: "rgba(255,122,122,0.16)", color: RED }} onClick={() => run("deletebackup", b.name)}>Delete</button>
                    <button className="h-8 rounded-lg px-3 text-[12.5px] font-bold" style={quiet} onClick={() => setGone(null)}>Keep</button>
                  </span>
                ) : back === b.name ? (
                  <span className="flex w-full flex-wrap items-center justify-end gap-2">
                    <span className="min-w-0 flex-1 basis-[220px] text-[12px] leading-snug" style={muted}>Library index, watch history, profiles, members, settings and PIN go back to this moment. Marquee restarts, and you may have to sign in again.</span>
                    <button className="h-8 rounded-lg px-3 text-[12.5px] font-bold text-white" style={{ background: grad }} disabled={!!busy} onClick={() => run("restore", b.name)}>{busy === "restore" + b.name ? "Starting…" : "Restore it"}</button>
                    <button className="h-8 rounded-lg px-3 text-[12.5px] font-bold" style={quiet} onClick={() => setBack(null)}>Cancel</button>
                  </span>
                ) : (
                  <span className="flex items-center gap-1">
                    {d.canRestore ? <button className="h-8 rounded-lg px-3 text-[12.5px] font-bold" style={quiet} disabled={!!busy || restarting} onClick={() => { setGone(null); setBack(b.name); }}>Restore</button> : null}
                    <button className="h-8 rounded-lg px-3 text-[12.5px] font-bold transition hover:bg-white/10" style={muted} onClick={() => { setBack(null); setGone(b.name); }}>Delete</button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        ) : <div className="rounded-xl px-3.5 py-4 text-[13px]" style={{ border: "1.5px dashed rgba(255,255,255,0.14)", color: "var(--color-fog-300)" }}>No backups yet.</div>}
        <p className="text-[12px] leading-relaxed" style={muted}>
          Saved in <span className="break-all font-mono">{d.folder}</span>.{d.canRestore ? " Keep a copy somewhere else too: a backup on the same disk does not survive that disk." : " To put one back: stop Marquee, open the backup, copy the files inside its data folder over the ones in Marquee's data folder, and start it again."}
        </p>
      </Card>

      <Card title="Tidy up">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1 basis-[240px]">
            <div className="text-[14px] font-semibold">Tidy the databases</div>
            <div className="mt-0.5 text-[12.5px]" style={muted}>Compacts Marquee's databases and checks each one for damage. Safe to run any time.</div>
          </div>
          <button className={btn} style={quiet} disabled={!!busy} onClick={() => run("optimize")}>{busy === "optimize" ? "Tidying…" : "Tidy now"}</button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4" style={{ borderColor: "rgba(255,255,255,0.06)" }}>
          <div className="min-w-0 flex-1 basis-[240px]">
            <div className="text-[14px] font-semibold">Clear prepared video</div>
            <div className="mt-0.5 text-[12.5px]" style={muted}>Pieces of video made ready for streaming: {size(d.transcodeCache)}. They are remade when needed. Not possible while someone is watching.</div>
          </div>
          <button className={btn} style={quiet} disabled={!!busy || !d.transcodeCache} onClick={() => run("cleartranscodes")}>{busy === "cleartranscodes" ? "Clearing…" : "Clear"}</button>
        </div>
      </Card>

      <Card title="Logs" desc="What the server has been doing. Keys, tokens and sign-in details are blanked out.">
        <div className="flex flex-wrap items-center gap-3">
          <select value={which} onChange={(e) => setWhich(e.target.value)} className="h-10 rounded-xl px-3 text-[13.5px] font-semibold outline-none" style={field} aria-label="Which log">
            {LOGS.filter((l) => !d.logs || d.logs.includes(l.id)).map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
          </select>
          <button className={btn} style={quiet} onClick={() => setShowLog((s) => !s)}>{showLog ? "Hide" : "Show"}</button>
          {showLog && log.data?.ok ? (
            <button className={btn} style={quiet} onClick={() => navigator.clipboard?.writeText((log.data?.lines || []).join("\n")).then(() => say("good", "Log copied.")).catch(() => {})}>Copy</button>
          ) : null}
          {showLog && log.data?.at ? <span className="text-[12px]" style={muted}>Last written {when(log.data.at)}</span> : null}
        </div>
        {showLog ? (
          log.isLoading ? <div className="skeleton h-[260px] rounded-xl" />
            : !log.data?.ok ? <div className="text-[13px]" style={{ color: AMBER }}>{log.data?.error || "The log could not be read."}{(d.docker ?? d.canRestore) ? "" : " Logs are written when Marquee is started by its watchdog or as a service."}</div>
              : <pre ref={box} className="max-h-[380px] overflow-auto whitespace-pre-wrap break-all rounded-xl p-3.5 font-mono text-[11.5px] leading-relaxed" style={{ background: "var(--color-ink-900)", border: "1px solid rgba(255,255,255,0.07)", color: "var(--color-fog-300)" }}>{log.data.lines.join("\n") || "The log is empty."}</pre>
        ) : null}
      </Card>
    </div>
  );
}

/* ── Languages (used inside Playback; the page's Save button stores them) ──── */
export const LANGUAGES = [
  { v: "eng", label: "English" }, { v: "spa", label: "Spanish" }, { v: "fra", label: "French" }, { v: "deu", label: "German" },
  { v: "ita", label: "Italian" }, { v: "por", label: "Portuguese" }, { v: "jpn", label: "Japanese" }, { v: "kor", label: "Korean" },
  { v: "zho", label: "Chinese" }, { v: "nld", label: "Dutch" }, { v: "swe", label: "Swedish" }, { v: "nor", label: "Norwegian" },
  { v: "dan", label: "Danish" }, { v: "fin", label: "Finnish" }, { v: "pol", label: "Polish" }, { v: "rus", label: "Russian" },
  { v: "hin", label: "Hindi" }, { v: "ara", label: "Arabic" }, { v: "heb", label: "Hebrew" }, { v: "tur", label: "Turkish" },
];
export function LanguageSettings({ audio, sub, mode, onAudio, onSub, onMode }: {
  audio: string; sub: string; mode: string; onAudio: (v: string) => void; onSub: (v: string) => void; onMode: (v: string) => void;
}) {
  const sel = "h-11 w-full rounded-xl px-3.5 text-[14px] font-semibold outline-none transition focus:border-white/25";
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      <label className="block">
        <span className="mb-1.5 block text-[12px] font-semibold uppercase tracking-wide" style={muted}>Sound</span>
        <select className={sel} style={field} value={audio} onChange={(e) => onAudio(e.target.value)}>
          <option value="original">Whatever the file starts with</option>
          {LANGUAGES.map((l) => <option key={l.v} value={l.v}>{l.label}</option>)}
        </select>
      </label>
      <label className="block">
        <span className="mb-1.5 block text-[12px] font-semibold uppercase tracking-wide" style={muted}>Subtitles</span>
        <select className={sel} style={field} value={mode} onChange={(e) => onMode(e.target.value)}>
          <option value="off">Off unless I turn them on</option>
          <option value="foreign">When the sound is in another language</option>
          <option value="always">Always on</option>
        </select>
      </label>
      <label className="block">
        <span className="mb-1.5 block text-[12px] font-semibold uppercase tracking-wide" style={muted}>Subtitle language</span>
        <select className={sel} style={field} value={sub} onChange={(e) => onSub(e.target.value)} disabled={mode === "off"}>
          {LANGUAGES.map((l) => <option key={l.v} value={l.v}>{l.label}</option>)}
        </select>
      </label>
    </div>
  );
}

/* ── Download services ─────────────────────────────────────────────────────── */
function ServiceRow({ s, onSaved }: { s: ServiceSetting; onSaved: () => void }) {
  const [url, setUrl] = useState(s.url);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { setUrl(s.url); }, [s.url]);
  const dirty = url.trim() !== s.url || key.trim() !== "";
  const save = async () => {
    setBusy(true);
    const patch: Record<string, string> = { [s.id + "_url"]: url.trim() };
    if (key.trim()) patch[s.id + "_key"] = key.trim();
    await api.saveServices(patch).catch(() => null);
    setKey(""); setBusy(false); onSaved();
  };
  const state = !s.url ? { c: "var(--color-fog-500)", t: "Not used" } : s.ok ? { c: GREEN, t: s.detail || "Connected" } : { c: RED, t: "Not answering" };
  const keyHint = s.keySaved ? "Key saved. Type a new one to replace it" : s.keyFound ? "Found on this computer. Nothing to enter" : "API key";
  return (
    <div className="rounded-xl p-3.5" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)" }}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-[14.5px] font-bold">{s.name}</span>
        <span className="text-[12.5px]" style={muted}>{s.what}</span>
        <span className="ml-auto inline-flex items-center gap-1.5 text-[12.5px] font-semibold" style={{ color: state.c }}><span className="h-2 w-2 rounded-full" style={{ background: state.c }} />{state.t}</span>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <input id={"svc-url-" + s.id} aria-label={s.name + " address"} className="h-10 min-w-0 flex-[2] basis-[220px] rounded-xl px-3.5 font-mono text-[13px] outline-none" style={field} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="http://192.168.1.10:8989  (empty = not used)" spellCheck={false} autoCapitalize="off" />
        {s.needsKey ? <input id={"svc-key-" + s.id} aria-label={s.name + " API key"} type="password" autoComplete="off" className="h-10 min-w-0 flex-1 basis-[180px] rounded-xl px-3.5 text-[13px] outline-none" style={field} value={key} onChange={(e) => setKey(e.target.value)} placeholder={keyHint} /> : null}
        <button onClick={save} disabled={!dirty || busy} className={btn} style={dirty ? { background: grad, color: "#fff" } : quiet}>{busy ? "Saving…" : "Save"}</button>
      </div>
    </div>
  );
}
export function ServicesPanel() {
  const q = useQuery({ queryKey: ["service-settings"], queryFn: () => api.serviceSettings(), refetchInterval: 20_000 });
  const qc = useQueryClient();
  if (q.isLoading) return <div className="skeleton h-[420px] rounded-2xl" />;
  if (!q.data) return <Note tone="bad">The download services could not be loaded.</Note>;
  return (
    <Card title="Download services" desc="Optional. Point Marquee at the apps that find and download films and series, and it can show requests, downloads and what is missing. Leave an address empty for anything you do not use.">
      {q.data.items.map((s) => <ServiceRow key={s.id} s={s} onSaved={() => { qc.invalidateQueries({ queryKey: ["service-settings"] }); qc.invalidateQueries({ queryKey: ["studio-services"] }); }} />)}
    </Card>
  );
}

/* ── Sign out everywhere ───────────────────────────────────────────────────── */
export function SignOutEverywhere() {
  const [arm, setArm] = useState(false);
  const [msg, setMsg] = useState<{ tone: "bad" | "good"; text: string } | null>(null);
  const go = async () => {
    const r = await api.signOutEverywhere().catch(() => ({ ok: false, error: "The server did not answer." }));
    setArm(false);
    setMsg(r.ok ? { tone: "good", text: "Done. Every other device and member has to sign in again. This device stays signed in." } : { tone: "bad", text: r.error || "That did not work." });
  };
  return (
    <Card title="Sign out everywhere" desc="Ends every session on every other phone, TV, browser and app, including members. This device stays signed in. Use it after changing the PIN or losing a device. Everyone else signs back in with their PIN. Invite links sent earlier stop working, so send a new one from Sharing to anyone who needs it.">
      <div className="flex flex-wrap items-center gap-2.5">
        {arm ? (
          <>
            <button onClick={go} className={btn} style={{ background: RED, color: "#1a0606" }}>Yes, sign everyone out</button>
            <button onClick={() => setArm(false)} className={btn} style={quiet}>Cancel</button>
          </>
        ) : <button onClick={() => setArm(true)} className={btn} style={quiet}>Sign out everywhere</button>}
      </div>
      {msg ? <Note tone={msg.tone}>{msg.text}</Note> : null}
    </Card>
  );
}
