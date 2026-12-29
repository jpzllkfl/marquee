// The Download control for a film or episode. Shown only inside the iPhone/iPad app (which does
// the downloading). One press asks how big; after that the same control shows where it is up to,
// and once the copy is on the phone a press plays it from the phone.
import { useEffect, useRef, useState } from "react";
import { canDownload, downloadTitle, openDownloads, playDownload, useDownloads } from "../lib/downloads";

type Meta = { id: string; title: string; sub?: string; poster?: string | null };

const Arrow = ({ size = 20 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 19.5h14" strokeLinecap="round" strokeLinejoin="round" /></svg>
);
const Done = ({ size = 20 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="m5 12.5 4.5 4.5L19 7.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
);
/** A ring that fills as the download goes. */
const Ring = ({ pct, size = 22 }: { pct: number; size?: number }) => {
  const r = 9, c = 2 * Math.PI * r;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" style={{ transform: "rotate(-90deg)" }}>
      <circle cx="12" cy="12" r={r} fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="2.6" />
      <circle cx="12" cy="12" r={r} fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"
        strokeDasharray={c} strokeDashoffset={c * (1 - Math.max(0.04, Math.min(1, pct / 100)))} style={{ transition: "stroke-dashoffset .4s" }} />
    </svg>
  );
};

export default function DownloadButton({ meta, look }: { meta: Meta; look: "circle" | "pill" | "icon" }) {
  const all = useDownloads();
  const [menu, setMenu] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const off = (e: Event) => { if (!box.current?.contains(e.target as Node)) setMenu(false); };
    document.addEventListener("pointerdown", off);
    return () => document.removeEventListener("pointerdown", off);
  }, [menu]);
  if (!canDownload()) return null;

  const d = all.find((x) => x.id === meta.id);
  const st = d?.state;
  const label = st === "done" ? "Downloaded" : st === "downloading" ? `${d!.pct}%` : st === "preparing" ? "Preparing"
    : st === "paused" ? "Paused" : st === "failed" ? "Try again" : "Download";
  const icon = (sz: number) => st === "done" ? <Done size={sz} /> : st === "downloading" || st === "preparing" || st === "paused"
    ? <Ring pct={st === "downloading" ? d!.pct : 0} size={sz + 2} /> : <Arrow size={sz} />;

  const press = (e: React.MouseEvent) => {
    e.preventDefault(); e.stopPropagation();          // an episode row is a link to play it
    if (st === "done") return playDownload(meta.id);
    if (st && st !== "failed") return openDownloads();
    setMenu((v) => !v);
  };
  const pick = (q: "720" | "1080") => (e: React.MouseEvent) => {
    e.preventDefault(); e.stopPropagation();
    setMenu(false);
    downloadTitle({ ...meta, q });
  };

  const sheet = menu ? (
    <div className={`absolute top-full z-40 mt-2 w-[250px] overflow-hidden rounded-2xl p-1.5 text-left ${look === "pill" ? "left-0" : "right-0"}`}
      style={{ background: "rgba(26,22,40,0.98)", border: "1px solid rgba(255,255,255,0.1)", boxShadow: "0 20px 60px rgba(0,0,0,0.6)" }}
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); }}>
      <button onClick={pick("1080")} className="flex w-full flex-col rounded-xl px-3 py-2.5 text-left transition hover:bg-white/10">
        <span className="text-[14px] font-bold text-white">High quality</span>
        <span className="text-[12px] font-semibold" style={{ color: "var(--color-fog-500)" }}>1080p · about 2 GB an hour</span>
      </button>
      <button onClick={pick("720")} className="flex w-full flex-col rounded-xl px-3 py-2.5 text-left transition hover:bg-white/10">
        <span className="text-[14px] font-bold text-white">Smaller</span>
        <span className="text-[12px] font-semibold" style={{ color: "var(--color-fog-500)" }}>720p · about 1 GB an hour</span>
      </button>
      {d?.state === "failed" && d.error ? <div className="px-3 pb-2 pt-1 text-[12px] font-semibold" style={{ color: "#ff9a9a" }}>{d.error}</div> : null}
    </div>
  ) : null;

  if (look === "icon")
    return (
      <div ref={box} className="relative shrink-0">
        <button onClick={press} aria-label={label} title={label}
          className="grid h-10 w-10 place-items-center rounded-full transition hover:bg-white/10 active:scale-95"
          style={{ color: st === "done" ? "#fff" : "var(--color-fog-300)" }}>{icon(19)}</button>
        {sheet}
      </div>
    );
  if (look === "circle")
    return (
      <div ref={box} className="relative">
        <button onClick={press} className="flex flex-col items-center gap-1.5 text-white transition active:scale-95" aria-label={label}>
          <span className="grid h-12 w-12 place-items-center rounded-full" style={st === "done" ? { background: "#fff", color: "#000" } : { background: "rgba(255,255,255,0.12)" }}>{icon(20)}</span>
          <span className="text-[11.5px] font-semibold tabular-nums" style={{ color: "var(--color-fog-400,#9a9ab0)" }}>{label}</span>
        </button>
        {sheet}
      </div>
    );
  return (
    <div ref={box} className="relative">
      <button onClick={press} className="inline-flex items-center gap-2 rounded-full px-5 py-3 text-[14.5px] font-bold tabular-nums transition active:scale-[0.98]"
        style={st === "done" ? { background: "#fff", color: "#000" } : { background: "rgba(255,255,255,0.12)", color: "var(--color-fog-100)" }}>
        {icon(17)}{label}
      </button>
      {sheet}
    </div>
  );
}
