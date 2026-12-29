/* The Studio dashboard — one screen that answers "how is the house doing?" and lets you act on
   it. Every tile and card opens the section behind it; the charts answer to one period picker;
   and what's on the page is yours to choose (Customize), remembered on this device.

   Charts follow three rules: one measure per chart (a picker switches it, never two axes),
   magnitude is one hue from faint to full, and every mark can be read exactly by pointing at it. */
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { motion, useReducedMotion } from "framer-motion";
import { api } from "../lib/api";
import type { StudioDownloads, DownloadItem, RequestItem, ServiceItem, ActivityItem, StudioDrive, StudioStats } from "../lib/api";
import Img from "../components/Img";

const ACCENT = "#8b6cff", GREEN = "#38d39f", AMBER = "#f2c14e", RED = "#ff5d6c", PINK = "#d16bff", BLUE = "#5bb4ff";
const MUTED = "var(--color-fog-500)", DIM = "var(--color-fog-700,#6a6a80)";

const PERIODS = [
  { v: "24h", label: "Last 24 hours", prior: "the day before" },
  { v: "7d", label: "Last 7 days", prior: "the week before" },
  { v: "30d", label: "Last 30 days", prior: "the 30 days before" },
  { v: "90d", label: "Last 90 days", prior: "the 90 days before" },
  { v: "1y", label: "Last year", prior: "the year before" },
  { v: "all", label: "All time", prior: "" },
];
const WIDGETS = [
  { id: "tiles", label: "Headline numbers" },
  { id: "attention", label: "Needs attention" },
  { id: "viewing", label: "Viewing over time" },
  { id: "when", label: "When people watch" },
  { id: "people", label: "Top viewers" },
  { id: "titles", label: "Most watched" },
  { id: "libraries", label: "Libraries" },
  { id: "downloads", label: "Downloads" },
  { id: "requests", label: "Requests" },
  { id: "system", label: "System" },
  { id: "services", label: "Services" },
  { id: "storage", label: "Storage" },
  { id: "feed", label: "Library activity" },
];

// ── small pieces ──────────────────────────────────────────────────────────────
function useStored<T>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => {
    try { const raw = localStorage.getItem(key); return raw ? (JSON.parse(raw) as T) : initial; } catch { return initial; }
  });
  const set = (nv: T) => { setV(nv); try { localStorage.setItem(key, JSON.stringify(nv)); } catch { /* private window */ } };
  return [v, set];
}

function useWidth(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement | null>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el); setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

function useCountUp(target: number, ms = 700) {
  const [v, setV] = useState(target);
  const from = useRef(target);
  const calm = useReducedMotion();
  useEffect(() => {
    if (calm) { from.current = target; setV(target); return; }
    const a = from.current, d = target - a, t0 = performance.now();
    if (!d) return;
    let raf = 0;
    const step = (t: number) => {
      const p = Math.min(1, (t - t0) / ms), cur = a + d * (1 - Math.pow(1 - p, 3));
      from.current = cur; setV(cur);
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, ms, calm]);
  return v;
}

const Chevron = () => <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6"><path d="m9 6 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" /></svg>;

/* A dropdown, not a row of buttons. */
function Pick({ value, onChange, options, label }: { value: string; onChange: (v: string) => void; options: { v: string; label: string }[]; label: string }) {
  return (
    <label className="relative inline-flex items-center">
      <span className="sr-only">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}
        className="h-9 cursor-pointer appearance-none rounded-xl pl-3 pr-8 text-[12.5px] font-bold outline-none ring-1 ring-white/10 transition hover:ring-white/25"
        style={{ background: "rgba(255,255,255,0.06)", color: "var(--color-fog-100)" }}>
        {options.map((o) => <option key={o.v} value={o.v} style={{ background: "#15151f", color: "#f6f6fb" }}>{o.label}</option>)}
      </select>
      <svg className="pointer-events-none absolute right-2.5" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--color-fog-500)" strokeWidth="2.6"><path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </label>
  );
}

/* Every card on the dashboard: the same surface, the same header, the same way out. */
function Card({ title, sub, action, onAction, right, children, className = "", id }: {
  title: string; sub?: ReactNode; action?: string; onAction?: () => void; right?: ReactNode; children: ReactNode; className?: string; id?: string;
}) {
  return (
    <section id={id} className={`relative flex min-w-0 flex-col overflow-hidden rounded-3xl p-4 ring-1 ring-white/[0.08] sm:p-5 ${className}`}
      style={{ background: "linear-gradient(180deg, rgba(255,255,255,0.055), rgba(255,255,255,0.02))", boxShadow: "0 18px 48px -28px rgba(0,0,0,0.9)" }}>
      <div aria-hidden className="pointer-events-none absolute inset-x-6 top-0 h-px" style={{ background: "linear-gradient(90deg,transparent,rgba(255,255,255,0.2),transparent)" }} />
      <header className="mb-3.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <h2 className="font-display text-[15.5px] font-bold leading-tight tracking-tight">{title}</h2>
          {sub ? <div className="mt-0.5 text-[12px]" style={{ color: MUTED }}>{sub}</div> : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {right}
          {action && onAction ? (
            <button onClick={onAction} className="inline-flex h-8 items-center gap-1 rounded-full pl-3 pr-2 text-[12px] font-bold ring-1 ring-white/10 transition hover:ring-white/30"
              style={{ background: "rgba(255,255,255,0.05)", color: "var(--color-brand-soft)" }}>{action}<Chevron /></button>
          ) : null}
        </div>
      </header>
      {children}
    </section>
  );
}

const Quiet = ({ children }: { children: ReactNode }) => (
  <div className="grid flex-1 place-items-center py-8 text-center text-[12.5px]" style={{ color: MUTED }}>{children}</div>
);

function Avatar({ name, size = 28 }: { name: string; size?: number }) {
  let h = 0; for (const c of name || "?") h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const pals = [["#8b6cff", "#d16bff"], ["#38d39f", "#2bb3d6"], ["#f2994a", "#f2c14e"], ["#ff5d6c", "#d16bff"], ["#5b8def", "#8b6cff"], ["#e26bd1", "#8b6cff"]];
  const [a, b] = pals[h % pals.length];
  return <span className="grid shrink-0 place-items-center rounded-full font-bold text-white" style={{ width: size, height: size, fontSize: size * 0.42, background: `linear-gradient(135deg, ${a}, ${b})` }}>{(name?.trim()?.[0] || "?").toUpperCase()}</span>;
}

// ── headline tiles ────────────────────────────────────────────────────────────
function Spark({ data, color }: { data: number[]; color: string }) {
  if (data.length < 2) return null;
  const W = 120, H = 34, max = Math.max(...data, 0.0001);
  const pts = data.map((v, i) => `${(i / (data.length - 1)) * W},${H - 2 - (v / max) * (H - 5)}`).join(" ");
  return (
    <svg aria-hidden viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-[34px] w-full">
      <polygon points={`0,${H} ${pts} ${W},${H}`} fill={color} opacity="0.16" />
      <polyline points={pts} fill="none" stroke={color} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

type Tile = { id: string; label: string; n: number; show?: (n: number) => string; unit?: string; sub: string; color: string; live?: boolean; spark?: number[]; delta?: number | null; prior?: string; meter?: number; foot?: string; parts?: { k: string; n: number; c: string }[]; to: string };

function TileCard({ t, go, i }: { t: Tile; go: (s: string) => void; i: number }) {
  const shown = useCountUp(t.n);
  const calm = useReducedMotion();
  const text = t.show ? t.show(shown) : Math.round(shown).toLocaleString();
  return (
    <motion.button type="button" onClick={() => go(t.to)}
      initial={calm ? false : { opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.04, duration: 0.3, ease: "easeOut" }}
      whileHover={calm ? undefined : { y: -3 }}
      className="group relative flex min-h-[128px] min-w-0 flex-col overflow-hidden rounded-3xl p-4 text-left ring-1 ring-white/[0.08] transition-[box-shadow] hover:ring-white/20"
      style={{ background: "linear-gradient(180deg, rgba(255,255,255,0.06), rgba(255,255,255,0.02))" }}>
      <span aria-hidden className="pointer-events-none absolute -right-8 -top-10 h-28 w-28 rounded-full transition-opacity group-hover:opacity-40" style={{ background: t.color, opacity: 0.2, filter: "blur(30px)" }} />
      <span className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.08em]" style={{ color: MUTED }}>
        <span className={`h-2 w-2 shrink-0 rounded-full ${t.live && t.n > 0 ? "animate-pulse" : ""}`} style={{ background: t.color, boxShadow: `0 0 8px ${t.color}` }} />
        <span className="truncate">{t.label}</span>
        <span className="ml-auto opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" style={{ color: "var(--color-fog-300)" }}><Chevron /></span>
      </span>
      <span className="mt-2 flex items-baseline gap-1.5">
        <span className="font-display text-[30px] font-extrabold leading-none tracking-tight tabular-nums">{text}</span>
        {t.unit ? <span className="text-[13px] font-bold" style={{ color: MUTED }}>{t.unit}</span> : null}
      </span>
      <span className="mt-1.5 truncate text-[12px]" style={{ color: MUTED }}>{t.sub}</span>
      <span className="mt-auto block pt-2">
        {t.delta != null ? (
          <span className="block truncate text-[11.5px] font-bold tabular-nums" style={{ color: "var(--color-fog-300)" }} title={`Compared with ${t.prior}`}>
            {t.delta > 0 ? "▲" : t.delta < 0 ? "▼" : "•"} {Math.abs(t.delta) >= 10 ? Math.round(Math.abs(t.delta)) : Math.abs(t.delta).toFixed(1)}%
            <span className="font-semibold" style={{ color: DIM }}> vs {t.prior}</span>
          </span>
        ) : null}
        {t.spark ? <Spark data={t.spark} color={t.color} /> : null}
        {t.foot ? <span className="mb-1.5 block truncate text-[11.5px] font-semibold" style={{ color: DIM }}>{t.foot}</span> : null}
        {t.parts ? (
          <span className="flex h-1.5 gap-[2px] overflow-hidden rounded-full">
            {t.parts.filter((x) => x.n > 0).map((x) => <span key={x.k} className="h-full rounded-[2px]" style={{ flexGrow: x.n, minWidth: 5, background: x.c }} />)}
          </span>
        ) : null}
        {t.meter != null ? (
          <span className="block h-1.5 overflow-hidden rounded-full" style={{ background: "rgba(255,255,255,0.1)" }}>
            <span className="block h-full rounded-full" style={{ width: `${Math.min(100, t.meter)}%`, background: t.color }} />
          </span>
        ) : null}
      </span>
    </motion.button>
  );
}

// ── viewing over time ─────────────────────────────────────────────────────────
function niceMax(v: number) {
  if (v <= 2) return 2;
  const p = Math.pow(10, Math.floor(Math.log10(v))), m = v / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 4 ? 4 : m <= 6 ? 6 : m <= 8 ? 8 : 10) * p;
}
const tickOf = (s: { label: string; full?: string }, period: string) =>
  !s.full ? s.label : period === "24h" ? s.full.split(" ").slice(1).join(" ") : s.full.includes(", ") ? s.full.split(", ")[1] : s.label;

function ViewingChart({ series, metric, period }: { series: StudioStats["series"]; metric: "plays" | "hours"; period: string }) {
  const [ref, w] = useWidth();
  const [raw, setAt] = useState<number | null>(null);
  const at = raw != null && raw < series.length ? raw : null;   // the period can change under the pointer
  const H = 232, L = 36, R = 14, T = 14, B = 28;
  const vals = series.map((s) => (metric === "hours" ? s.hours ?? 0 : s.plays));
  const n = vals.length, max = niceMax(Math.max(1, ...vals));
  const color = metric === "hours" ? BLUE : ACCENT;
  const unit = metric === "hours" ? "hrs" : "plays";
  const x = (i: number) => L + (n <= 1 ? 0 : (i / (n - 1)) * Math.max(1, w - L - R));
  const y = (v: number) => T + (1 - v / max) * (H - T - B);
  const line = vals.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const step = Math.max(1, Math.ceil(n / (w < 520 ? 4 : 8)));
  const monthly = period === "all" || period === "1y";
  const move = (cx: number) => {
    const el = ref.current; if (!el || n < 1) return;
    const px = cx - el.getBoundingClientRect().left;
    setAt(Math.max(0, Math.min(n - 1, Math.round(((px - L) / Math.max(1, w - L - R)) * (n - 1)))));
  };
  const cur = at != null ? series[at] : null;
  return (
    <div ref={ref} className="relative select-none rounded-xl" style={{ height: H, touchAction: "pan-y" }} tabIndex={0} role="img"
      aria-label={`${unit} per ${period === "24h" ? "hour" : monthly ? "month" : "day"}. Point at the chart, or use the arrow keys, to read a value.`}
      onPointerMove={(e) => move(e.clientX)} onPointerDown={(e) => move(e.clientX)} onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight") { e.preventDefault(); setAt((a) => Math.min(n - 1, (a ?? -1) + 1)); }
        if (e.key === "ArrowLeft") { e.preventDefault(); setAt((a) => Math.max(0, (a ?? n) - 1)); }
        if (e.key === "Escape") setAt(null);
      }}>
      {w > 0 && n > 0 ? (
        <svg width={w} height={H} className="block">
          <defs>
            <linearGradient id={`vg-${metric}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={color} stopOpacity="0.34" /><stop offset="1" stopColor={color} stopOpacity="0" /></linearGradient>
          </defs>
          {[0, 0.5, 1].map((f) => (
            <g key={f}>
              <line x1={L} x2={w - R} y1={y(max * f)} y2={y(max * f)} stroke="rgba(255,255,255,0.07)" strokeDasharray={f ? "3 5" : undefined} />
              <text x={L - 8} y={y(max * f) + 4} textAnchor="end" fontSize="10.5" fontWeight="600" fill="#6a6a80" style={{ fontVariantNumeric: "tabular-nums" }}>{Math.round(max * f).toLocaleString()}</text>
            </g>
          ))}
          {series.map((s, i) => {
            const last = i === n - 1;
            if (!last && (i % step !== 0 || x(i) > w - R - 70)) return null;
            return <text key={i} x={x(i)} y={H - 8} textAnchor={last ? "end" : i === 0 ? "start" : "middle"} fontSize="10.5" fontWeight="600" fill="#6a6a80">{last && !monthly ? "Now" : tickOf(s, period)}</text>;
          })}
          {n > 1 ? <polygon points={`${x(0)},${y(0)} ${line} ${x(n - 1)},${y(0)}`} fill={`url(#vg-${metric})`} /> : null}
          {n > 1 ? <polyline points={line} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" /> : null}
          {at != null ? (
            <g>
              <line x1={x(at)} x2={x(at)} y1={T} y2={y(0)} stroke="rgba(255,255,255,0.3)" />
              <circle cx={x(at)} cy={y(vals[at])} r="5" fill={color} stroke="#12121a" strokeWidth="2" />
            </g>
          ) : null}
        </svg>
      ) : null}
      {cur && at != null ? (
        <div className="pointer-events-none absolute top-0 z-10 w-max rounded-xl px-3 py-2 text-[12px] ring-1 ring-white/15"
          style={{ left: Math.max(84, Math.min(w - 84, x(at))), transform: "translateX(-50%)", background: "rgba(18,18,26,0.96)", boxShadow: "0 14px 34px rgba(0,0,0,0.6)" }}>
          <div className="font-bold" style={{ color: "var(--color-fog-100)" }}>{cur.full || cur.label}</div>
          <div className="mt-0.5 flex items-center gap-1.5 tabular-nums" style={{ color: "var(--color-fog-300)" }}>
            <span className="h-2 w-2 rounded-full" style={{ background: color }} />
            <b style={{ color: "var(--color-fog-100)" }}>{(metric === "hours" ? cur.hours ?? 0 : cur.plays).toLocaleString()}</b> {unit}
            <span style={{ color: MUTED }}>· {metric === "hours" ? `${cur.plays} plays` : `${cur.hours ?? 0} hrs`}</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}

// ── when people watch: weekday × hour ─────────────────────────────────────────
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const hourName = (h: number) => (h === 0 ? "12 AM" : h < 12 ? `${h} AM` : h === 12 ? "12 PM" : `${h - 12} PM`);

function HeatGrid({ heat }: { heat: number[][] }) {
  const [at, setAt] = useState<[number, number] | null>(null);
  const { max, peak } = useMemo(() => {
    let m = 0, pk: [number, number] = [0, 0];
    heat.forEach((row, d) => row.forEach((v, h) => { if (v > m) { m = v; pk = [d, h]; } }));
    return { max: m, peak: pk };
  }, [heat]);
  const shade = (f: number) => (f <= 0 ? "rgba(255,255,255,0.045)" : `rgba(139,108,255,${(0.16 + 0.84 * Math.min(1, f)).toFixed(3)})`);
  const [d, h] = at ?? peak;
  const count = heat[d]?.[h] ?? 0;
  return (
    <div className="flex flex-1 flex-col" onPointerLeave={() => setAt(null)}>
      <div className="mb-3 text-[12.5px]" aria-live="polite">
        <span style={{ color: MUTED }}>{at ? "" : "Busiest: "}</span>
        <b style={{ color: "var(--color-fog-100)" }}>{DAYS[d]}{at ? "" : "s"}, {hourName(h)}</b>
        <span className="tabular-nums" style={{ color: MUTED }}> · {count} {count === 1 ? "play" : "plays"}</span>
      </div>
      <div className="grid items-center gap-x-2 gap-y-[3px]" style={{ gridTemplateColumns: "auto 1fr" }}>
        {heat.map((row, di) => (
          <div key={di} className="contents">
            <span className="text-[10.5px] font-semibold" style={{ color: at?.[0] === di ? "var(--color-fog-100)" : DIM }}>{DAYS[di].slice(0, 3)}</span>
            <div className="grid gap-[3px]" style={{ gridTemplateColumns: "repeat(24, minmax(0, 1fr))" }}>
              {row.map((v, hi) => (
                <div key={hi} onPointerEnter={() => setAt([di, hi])} onPointerDown={() => setAt([di, hi])}
                  className="h-[22px] rounded-[4px] sm:h-[26px] xl:h-[24px]"
                  style={{ background: shade(max ? v / max : 0), outline: at?.[0] === di && at?.[1] === hi ? "2px solid #f6f6fb" : undefined, outlineOffset: 1 }} />
              ))}
            </div>
          </div>
        ))}
        <span />
        <div className="mt-1 grid text-[10px] font-semibold" style={{ gridTemplateColumns: "repeat(4, 1fr)", color: DIM }}>
          <span>12 AM</span><span>6 AM</span><span>12 PM</span><span>6 PM</span>
        </div>
      </div>
      <div className="mt-auto flex items-center justify-end gap-1.5 pt-3 text-[10.5px] font-semibold" style={{ color: DIM }}>
        Fewer{[0, 0.25, 0.5, 0.75, 1].map((f) => <span key={f} className="h-2.5 w-2.5 rounded-[3px]" style={{ background: shade(f) }} />)}More
      </div>
    </div>
  );
}

/* One service: is it answering, and (where the box can do it) a restart behind a second tap. */
function ServiceChip({ s }: { s: ServiceItem }) {
  const qc = useQueryClient();
  const [mode, setMode] = useState<"" | "ask" | "busy">("");
  const restart = async () => {
    setMode("busy");
    await api.studioServiceRestart(s.name).catch(() => {});
    window.setTimeout(() => { qc.invalidateQueries({ queryKey: ["studio-services"] }); setMode(""); }, 1500);
  };
  return (
    <div title={s.detail || s.name} className="flex min-h-[42px] min-w-0 items-center gap-2 rounded-xl px-2.5 py-1.5"
      style={{ background: s.ok ? "rgba(255,255,255,0.03)" : `${RED}14`, boxShadow: `inset 0 0 0 1px ${s.ok ? "rgba(255,255,255,0.07)" : RED + "55"}` }}>
      <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: s.ok ? GREEN : RED, boxShadow: `0 0 8px ${s.ok ? GREEN : RED}` }} />
      {mode === "ask" ? (
        <span className="flex min-w-0 flex-1 items-center gap-1.5 text-[11.5px] font-bold">
          <span className="truncate">Restart?</span>
          <button onClick={restart} className="ml-auto rounded-md px-2 py-1" style={{ background: AMBER, color: "#2a1f06" }}>Yes</button>
          <button onClick={() => setMode("")} className="rounded-md px-2 py-1" style={{ background: "rgba(255,255,255,0.1)" }}>No</button>
        </span>
      ) : (
        <>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[12.5px] font-bold">{s.name}</span>
            <span className="block truncate text-[10.5px]" style={{ color: s.ok ? DIM : "var(--color-fog-300)" }}>{mode === "busy" ? "Restarting…" : s.ok ? (s.queue ? `${s.queue} in queue` : s.version ? `v${s.version}` : "Online") : "Offline"}</span>
          </span>
          {s.canRestart && mode !== "busy" ? (
            <button onClick={() => setMode("ask")} aria-label={`Restart ${s.name}`} title={`Restart ${s.name}`} className="grid h-7 w-7 shrink-0 place-items-center rounded-lg transition hover:bg-white/10" style={{ color: MUTED }}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M21 12a9 9 0 1 1-2.6-6.4M21 3v6h-6" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
          ) : null}
        </>
      )}
    </div>
  );
}

function ago(iso: string) {
  const t = Date.parse(iso);
  if (isNaN(t)) return "";
  const s = Math.max(0, (Date.now() - t) / 1000);
  return s < 60 ? "now" : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ago` : `${Math.floor(s / 86400)}d ago`;
}

// ── the dashboard ─────────────────────────────────────────────────────────────
export type DeckProps = {
  streams: number;
  dl?: StudioDownloads;
  reqs?: { items: RequestItem[]; pending: number; counts?: Record<string, number> };
  stor?: { items: StudioDrive[] };
  svc?: { items: ServiceItem[]; up: number; total: number };
  act?: { items: ActivityItem[] };
  health?: { movies: number; shows: number; kids: number; universes: number };
  go: (section: string) => void;
  cleanName: (raw: string) => { title: string; tag: string };
  driveTrouble: (d: StudioDrive) => string | null;
  slots: { nowPlaying: ReactNode; attention: ReactNode; quick: ReactNode; vitals: ReactNode };
};

export default function StudioDeck({ streams, dl, reqs, stor, svc, act, health, go, cleanName, driveTrouble, slots }: DeckProps) {
  const [period, setPeriod] = useStored("studio.deck.period", "30d");
  const [metric, setMetric] = useStored<"plays" | "hours">("studio.deck.metric", "plays");
  const [hidden, setHidden] = useStored<string[]>("studio.deck.hidden", []);
  const [custom, setCustom] = useState(false);
  const [allFeed, setAllFeed] = useState(false);
  const on = (id: string) => !hidden.includes(id);
  const P = PERIODS.find((p) => p.v === period) || PERIODS[2];
  const { data: st } = useQuery({ queryKey: ["studio-stats", P.v, ""], queryFn: () => api.studioStats(P.v), refetchInterval: 60_000, placeholderData: (prev) => prev });

  // storage, across the whole array
  const drives = (stor?.items ?? []).filter((d) => d.total > 0 || d.offline);
  const online = drives.filter((d) => !d.offline && d.total > 0);
  const used = online.reduce((n, d) => n + d.used, 0), total = online.reduce((n, d) => n + d.total, 0);
  const free = Math.max(0, total - used), usedPct = total ? (used / total) * 100 : 0;

  // downloads: what needs a look first, then what is moving, then what is waiting
  const arr = dl?.arr ?? [];
  const queue: DownloadItem[] = arr.length ? arr : [...(dl?.sab?.items ?? []), ...(dl?.qbit?.items ?? [])];
  const rank = (x: DownloadItem) => (x.warn ? 0 : x.pct < 100 ? 1 : 2);
  const grouped: (DownloadItem & { count: number })[] = [];
  for (const it of queue) {
    const g = grouped.find((x) => x.title === it.title && !!x.warn === !!it.warn && (x.pct >= 100) === (it.pct >= 100));
    if (g) g.count += 1; else grouped.push({ ...it, count: 1 });
  }
  const sorted = grouped.sort((a, b) => rank(a) - rank(b) || b.pct - a.pct);
  const stuck = queue.filter((x) => x.warn).length;
  const dlActive = dl?.activeCount ?? 0;
  const speed = [dl?.sab?.speed, dl?.qbit?.speed].find((s) => s && !/^0(\.0+)?\s/.test(s)) || "";

  const series = st?.series ?? [];
  const pct = (cur?: number, prev?: number) => (st?.prev && prev ? (((cur ?? 0) - prev) / prev) * 100 : null);
  const counts = reqs?.counts ?? {};
  const hour = new Date().getHours();
  const hello = hour < 5 ? "Still up" : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const line = [
    streams ? `${streams} ${streams === 1 ? "stream is" : "streams are"} playing` : "Nothing is playing",
    dlActive ? `${dlActive} in the download queue` : "the download queue is empty",
    reqs?.pending ? `${reqs.pending} ${reqs.pending === 1 ? "request is" : "requests are"} waiting on you` : "no requests are waiting",
  ].join(", ") + ".";

  const segs = [
    { k: "Waiting", n: counts.pending ?? reqs?.pending ?? 0, c: AMBER },
    { k: "On the way", n: counts.approved ?? 0, c: PINK },
    { k: "Ready", n: counts.available ?? 0, c: GREEN },
  ];
  const tiles: Tile[] = [
    { id: "streams", label: "Playing now", n: streams, sub: st?.peak?.streams ? `Most at once: ${st.peak.streams}` : "Live streams", color: GREEN, live: true, meter: st?.peak?.streams ? (streams / st.peak.streams) * 100 : 0, to: "activity" },
    { id: "plays", label: "Plays", n: st?.plays ?? 0, sub: st ? `${(st.filmPlays ?? 0).toLocaleString()} films · ${(st.episodePlays ?? 0).toLocaleString()} episodes` : " ", color: ACCENT, spark: series.map((s) => s.plays), delta: pct(st?.plays, st?.prev?.plays), prior: P.prior, to: "activity" },
    { id: "hours", label: "Watch time", n: st?.watchHours ?? 0, unit: "hrs", sub: st ? `${st.activeUsers} ${st.activeUsers === 1 ? "person" : "people"} watching` : " ", color: BLUE, spark: series.map((s) => s.hours ?? 0), delta: pct(st?.watchHours, st?.prev?.watchHours), prior: P.prior, to: "activity" },
    { id: "dl", label: "Downloads", n: dlActive, sub: stuck ? `${stuck} need a look` : speed || (dlActive ? "In the queue" : "Queue is empty"), color: stuck ? RED : PINK, live: true, meter: queue.length ? (queue.filter((x) => x.pct >= 100).length / queue.length) * 100 : 0, foot: queue.length ? `${queue.filter((x) => x.pct >= 100).length} of ${queue.length} finished downloading` : undefined, to: "downloads" },
    { id: "req", label: "Requests waiting", n: reqs?.pending ?? 0, sub: counts.approved != null ? `${counts.approved} on the way · ${counts.available ?? 0} ready` : "To review", color: AMBER, parts: segs, to: "queue" },
    { id: "free", label: "Free space", n: free, show: (v) => (v >= 100 ? Math.round(v).toString() : v.toFixed(1)), unit: "TB", sub: total ? `${Math.round(usedPct)}% of ${Math.round(total)} TB used` : " ", color: usedPct > 92 ? RED : usedPct > 80 ? AMBER : GREEN, meter: usedPct, to: "storage" },
  ];

  const people = st?.topUsers ?? [], maxPeople = Math.max(1, ...people.map((u) => u.plays));
  const titles = st?.topTitles ?? [];
  const libs = st?.byLibrary ?? [], maxLib = Math.max(1, ...libs.map((l) => l.plays));
  const apps = (st?.byPlatform ?? []).filter((a) => a.name !== "Unknown"), maxApp = Math.max(1, ...apps.map((a) => a.plays));
  const sum = metric === "hours" ? st?.watchHours ?? 0 : st?.plays ?? 0;
  const best = series.reduce<StudioStats["series"][number] | null>((b, s) => (!b || (metric === "hours" ? (s.hours ?? 0) > (b.hours ?? 0) : s.plays > b.plays) ? s : b), null);
  const bucket = P.v === "24h" ? "hour" : P.v === "1y" || P.v === "all" ? "month" : "day";
  const feed = act?.items ?? [];
  const recentReqs = (reqs?.items ?? []).slice(0, 5);
  const segTotal = Math.max(1, segs.reduce((n, s) => n + s.n, 0));
  const strong = { color: "var(--color-fog-100)" } as const;

  return (
    <div className="flex flex-col gap-4">
      {/* what state the house is in, in a sentence — and the two controls that shape the page */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="font-display text-[19px] font-bold tracking-tight">{hello}.</div>
          <p className="mt-0.5 text-[13px]" style={{ color: MUTED }}>{line}</p>
        </div>
        <div className="relative flex items-center gap-2">
          <Pick label="Period" value={P.v} onChange={setPeriod} options={PERIODS} />
          <button onClick={() => setCustom((v) => !v)} aria-expanded={custom}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-[12.5px] font-bold ring-1 ring-white/10 transition hover:ring-white/25" style={{ background: custom ? `${ACCENT}33` : "rgba(255,255,255,0.06)" }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M4 6h9M19 6h1M4 12h3M13 12h7M4 18h11" strokeLinecap="round" /><circle cx="16" cy="6" r="2.2" /><circle cx="10" cy="12" r="2.2" /><circle cx="18" cy="18" r="2.2" /></svg>
            Customize
          </button>
          {custom ? (
            <>
              <button aria-label="Close" className="fixed inset-0 z-30 cursor-default" onClick={() => setCustom(false)} />
              <div className="absolute right-0 top-full z-40 mt-2 w-64 rounded-2xl p-2 ring-1 ring-white/10" style={{ background: "#14141d", boxShadow: "0 24px 60px rgba(0,0,0,0.7)" }}>
                <div className="px-2 pb-1.5 pt-1 text-[11px] font-bold uppercase tracking-[0.08em]" style={{ color: MUTED }}>On this dashboard</div>
                {WIDGETS.map((wd) => (
                  <label key={wd.id} className="flex cursor-pointer items-center gap-2.5 rounded-xl px-2 py-1.5 text-[13px] font-semibold transition hover:bg-white/[0.06]">
                    <input type="checkbox" checked={on(wd.id)} onChange={() => setHidden(on(wd.id) ? [...hidden, wd.id] : hidden.filter((x) => x !== wd.id))} className="h-4 w-4" style={{ accentColor: ACCENT }} />
                    {wd.label}
                  </label>
                ))}
                {hidden.length ? <button onClick={() => setHidden([])} className="mt-1 w-full rounded-xl px-2 py-1.5 text-left text-[12.5px] font-bold" style={{ color: "var(--color-brand-soft)" }}>Show everything</button> : null}
              </div>
            </>
          ) : null}
        </div>
      </div>

      {slots.nowPlaying}

      {on("tiles") ? (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6">
          {tiles.map((t, i) => <TileCard key={t.id} t={t} go={go} i={i} />)}
        </div>
      ) : null}

      {on("attention") ? slots.attention : null}

      {on("viewing") || on("when") ? (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
          {on("viewing") ? (
            <Card title="Viewing over time" className={on("when") ? "xl:col-span-2" : "xl:col-span-3"}
              sub={st && !st.empty ? <><b className="tabular-nums" style={strong}>{(metric === "hours" ? Math.round(sum) : sum).toLocaleString()}</b> {metric === "hours" ? "hours" : "plays"} · {P.label.toLowerCase()}</> : P.label}
              right={<Pick label="Measure" value={metric} onChange={(v) => setMetric(v as "plays" | "hours")} options={[{ v: "plays", label: "Plays" }, { v: "hours", label: "Hours watched" }]} />}
              action="Statistics" onAction={() => go("activity")}>
              {st && st.empty ? <Quiet>No plays in this period. Pick a longer one.</Quiet> : (
                <>
                  <ViewingChart series={series} metric={metric} period={P.v} />
                  <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-[12px]" style={{ color: MUTED }}>
                    <span>Average <b className="tabular-nums" style={strong}>{series.length ? (sum / series.length).toFixed(1) : "0"}</b> a {bucket}</span>
                    {best ? <span>Best {bucket} <b style={strong}>{best.full || best.label}</b> <span className="tabular-nums">({(metric === "hours" ? best.hours ?? 0 : best.plays).toLocaleString()})</span></span> : null}
                    {st?.measuredPct != null && metric === "hours" ? <span>{st.measuredPct}% timed by Marquee, the rest estimated</span> : null}
                  </div>
                </>
              )}
            </Card>
          ) : null}
          {on("when") ? (
            <Card title="When people watch" sub="By weekday and hour" className={on("viewing") ? "" : "xl:col-span-3"}>
              {st?.heat && !st.empty ? <HeatGrid heat={st.heat} /> : <Quiet>No plays in this period.</Quiet>}
            </Card>
          ) : null}
        </div>
      ) : null}

      {on("people") || on("titles") || on("libraries") ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
          {on("people") ? (
            <Card title="Top viewers" sub={P.label} action="Everyone" onAction={() => go("activity")}>
              {people.length ? (
                <div className="flex flex-col gap-1">
                  {people.slice(0, 7).map((u) => (
                    <button key={u.name} onClick={() => go("activity")} className="grid grid-cols-[auto_1fr_auto] items-center gap-3 rounded-xl px-1.5 py-2.5 text-left transition hover:bg-white/[0.05]">
                      <Avatar name={u.name} size={34} />
                      <span className="min-w-0">
                        <span className="flex items-baseline justify-between gap-2"><span className="truncate text-[13px] font-bold">{u.name}</span><span className="shrink-0 text-[11px]" style={{ color: DIM }}>{u.last}</span></span>
                        <span className="mt-1 block h-1.5 overflow-hidden rounded-full" style={{ background: "rgba(255,255,255,0.08)" }}><span className="block h-full rounded-full" style={{ width: `${(u.plays / maxPeople) * 100}%`, background: ACCENT }} /></span>
                      </span>
                      <span className="text-right"><span className="block text-[13px] font-bold tabular-nums">{u.plays.toLocaleString()}</span><span className="block text-[10.5px] tabular-nums" style={{ color: DIM }}>{Math.round(u.hours)} hrs</span></span>
                    </button>
                  ))}
                </div>
              ) : <Quiet>Nobody watched in this period.</Quiet>}
            </Card>
          ) : null}
          {on("titles") ? (
            <Card title="Most watched" sub={P.label} action="Statistics" onAction={() => go("activity")}>
              {titles.length ? (
                <div className="grid grid-cols-3 gap-3">
                  {titles.slice(0, 6).map((t, i) => (
                    <div key={t.title} className="group min-w-0" title={`${t.title} — ${t.plays} plays${t.hours ? `, ${t.hours} hrs` : ""}`}>
                      <div className="relative aspect-[2/3] overflow-hidden rounded-xl ring-1 ring-white/10" style={{ background: "#181822" }}>
                        {t.poster ? <Img src={t.poster} alt="" loading="lazy" className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.05]" onError={(e) => ((e.currentTarget as HTMLImageElement).style.visibility = "hidden")} /> : null}
                        <span className="absolute left-1.5 top-1.5 grid h-6 min-w-6 place-items-center rounded-lg px-1 text-[11.5px] font-extrabold tabular-nums" style={{ background: "rgba(10,10,16,0.82)", color: "#fff" }}>{i + 1}</span>
                      </div>
                      <div className="mt-1.5 truncate text-[12px] font-bold">{t.title}</div>
                      <div className="text-[11px] tabular-nums" style={{ color: MUTED }}>{t.plays.toLocaleString()} plays</div>
                    </div>
                  ))}
                </div>
              ) : <Quiet>Nothing watched in this period.</Quiet>}
            </Card>
          ) : null}
          {on("libraries") ? (
            <Card title="Libraries" sub="On the shelf, and what gets played" action="Health" onAction={() => go("library")} className="lg:col-span-2 xl:col-span-1">
              <div className="grid grid-cols-4 gap-2">
                {[{ k: "Films", n: health?.movies }, { k: "Series", n: health?.shows }, { k: "Kids", n: health?.kids }, { k: "Universes", n: health?.universes }].map((x) => (
                  <div key={x.k} className="min-w-0 rounded-xl px-1 py-2.5 text-center ring-1 ring-white/[0.07]" style={{ background: "rgba(255,255,255,0.03)" }}>
                    <div className="font-display text-[17px] font-extrabold tabular-nums">{x.n != null ? x.n.toLocaleString() : "—"}</div>
                    <div className="truncate text-[10.5px] font-semibold" style={{ color: MUTED }}>{x.k}</div>
                  </div>
                ))}
              </div>
              <div className="mb-2 mt-4 text-[11px] font-bold uppercase tracking-[0.08em]" style={{ color: MUTED }}>Plays by library</div>
              {libs.length ? (
                <div className="flex flex-col gap-2.5">
                  {libs.slice(0, 6).map((l) => (
                    <div key={l.name} className="grid grid-cols-[minmax(0,110px)_1fr_auto] items-center gap-2.5 text-[12.5px]">
                      <span className="truncate font-semibold" style={{ color: "var(--color-fog-300)" }}>{l.name}</span>
                      <span className="block h-2 overflow-hidden rounded-full" style={{ background: "rgba(255,255,255,0.08)" }}><span className="block h-full rounded-full" style={{ width: `${(l.plays / maxLib) * 100}%`, background: ACCENT }} /></span>
                      <span className="font-bold tabular-nums">{l.plays.toLocaleString()}</span>
                    </div>
                  ))}
                </div>
              ) : <div className="text-[12.5px]" style={{ color: MUTED }}>No plays in this period.</div>}
              {apps.length ? (
                <>
                  <div className="mb-2 mt-4 text-[11px] font-bold uppercase tracking-[0.08em]" style={{ color: MUTED }}>Plays by app</div>
                  <div className="flex flex-col gap-2.5">
                    {apps.slice(0, 6).map((l) => (
                      <div key={l.name} className="grid grid-cols-[minmax(0,110px)_1fr_auto] items-center gap-2.5 text-[12.5px]">
                        <span className="truncate font-semibold" style={{ color: "var(--color-fog-300)" }}>{l.name}</span>
                        <span className="block h-2 overflow-hidden rounded-full" style={{ background: "rgba(255,255,255,0.08)" }}><span className="block h-full rounded-full" style={{ width: `${(l.plays / maxApp) * 100}%`, background: BLUE }} /></span>
                        <span className="font-bold tabular-nums">{l.plays.toLocaleString()}</span>
                      </div>
                    ))}
                  </div>
                </>
              ) : null}
            </Card>
          ) : null}
        </div>
      ) : null}

      {on("downloads") || on("requests") ? (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
          {on("downloads") ? (
            <Card title="Downloads" className={on("requests") ? "xl:col-span-2" : "xl:col-span-3"}
              sub={queue.length ? <>{queue.length} in the queue{speed ? <> · <span className="tabular-nums">{speed}</span></> : null}{dl?.paused ? " · paused" : ""}</> : "Nothing in the queue"}
              action="All downloads" onAction={() => go("downloads")}>
              {sorted.length ? (
                <div className="flex flex-col divide-y divide-white/[0.06]">
                  {sorted.slice(0, 5).map((it, i) => {
                    const nm = cleanName(it.title);
                    const state = it.warn ? "Needs a look" : it.pct >= 100 ? "Waiting to import" : it.paused || it.status === "paused" ? "Paused" : "Downloading";
                    const c = it.warn ? RED : it.pct >= 100 ? GREEN : ACCENT;
                    return (
                      <button key={(it.id || it.title) + i} onClick={() => go("downloads")} className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1.5 py-2.5 text-left transition first:pt-0 hover:opacity-80">
                        <span className="min-w-0">
                          <span className="flex items-center gap-2"><span className="truncate text-[13px] font-bold">{nm.title}</span>{it.count > 1 ? <span className="shrink-0 rounded-full px-1.5 py-0.5 text-[10.5px] font-bold tabular-nums" style={{ background: "rgba(255,255,255,0.1)", color: "var(--color-fog-300)" }}>{it.count} items</span> : null}</span>
                          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11.5px]" style={{ color: MUTED }}>
                            <span className="inline-flex items-center gap-1.5 font-bold" style={{ color: "var(--color-fog-300)" }}><span className="h-1.5 w-1.5 rounded-full" style={{ background: c }} />{state}</span>
                            {it.instance ? <span>{it.instance}</span> : null}{nm.tag ? <span>{nm.tag}</span> : null}<span className="tabular-nums">{it.size}</span>
                          </span>
                        </span>
                        <span className="text-[13px] font-bold tabular-nums">{Math.round(it.pct)}%</span>
                        <span className="col-span-2 block h-1.5 overflow-hidden rounded-full" style={{ background: "rgba(255,255,255,0.08)" }}><span className="block h-full rounded-full" style={{ width: `${Math.min(100, it.pct)}%`, background: c }} /></span>
                      </button>
                    );
                  })}
                  {sorted.length > 5 ? <button onClick={() => go("downloads")} className="pt-2.5 text-left text-[12.5px] font-bold" style={{ color: "var(--color-brand-soft)" }}>{sorted.length - 5} more</button> : null}
                </div>
              ) : <Quiet>The queue is empty. New grabs show up here as they start.</Quiet>}
            </Card>
          ) : null}
          {on("requests") ? (
            <Card title="Requests" sub={`${segs.reduce((n, x) => n + x.n, 0).toLocaleString()} on the books`} action="Open" onAction={() => go("queue")} className={on("downloads") ? "" : "xl:col-span-3"}>
              <div className="flex h-2.5 gap-[2px] overflow-hidden rounded-full">
                {segs.filter((s) => s.n > 0).map((s) => <span key={s.k} title={`${s.k}: ${s.n}`} className="h-full rounded-[3px]" style={{ width: `${(s.n / segTotal) * 100}%`, minWidth: 6, background: s.c }} />)}
              </div>
              <div className="mt-2.5 grid grid-cols-3 gap-2">
                {segs.map((s) => (
                  <button key={s.k} onClick={() => go("queue")} className="min-w-0 rounded-xl px-2 py-2 text-left ring-1 ring-white/[0.07] transition hover:ring-white/20" style={{ background: "rgba(255,255,255,0.03)" }}>
                    <span className="flex items-center gap-1.5 text-[10.5px] font-bold" style={{ color: MUTED }}><span className="h-2 w-2 shrink-0 rounded-full" style={{ background: s.c }} /><span className="truncate">{s.k}</span></span>
                    <span className="mt-0.5 block font-display text-[19px] font-extrabold tabular-nums">{s.n}</span>
                  </button>
                ))}
              </div>
              <div className="mt-3 flex flex-col">
                {recentReqs.map((r, i) => (
                  <button key={String(r.id ?? r.title) + i} onClick={() => go("queue")} className="flex items-center gap-2.5 border-t border-white/[0.06] py-2 text-left transition hover:opacity-80">
                    <span className="h-10 w-7 shrink-0 overflow-hidden rounded-md" style={{ background: "#181822" }}>{r.poster ? <Img src={r.poster} alt="" loading="lazy" className="h-full w-full object-cover" /> : null}</span>
                    <span className="min-w-0 flex-1"><span className="block truncate text-[12.5px] font-bold">{r.title}</span><span className="block truncate text-[11px]" style={{ color: MUTED }}>{r.type === "tv" ? "Series" : "Film"} · {r.by}</span></span>
                    <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px] font-bold" style={{ color: "var(--color-fog-300)" }}>
                      <span className="h-1.5 w-1.5 rounded-full" style={{ background: r.tone === "amber" ? AMBER : r.tone === "green" ? GREEN : PINK }} />
                      {r.status === "Pending" ? "Waiting" : r.status === "Processing" ? "On the way" : r.status === "Available" ? "Ready" : r.status}
                    </span>
                  </button>
                ))}
              </div>
            </Card>
          ) : null}
        </div>
      ) : null}

      {on("system") || on("services") ? (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
          {on("system") ? <div className={`flex min-w-0 flex-col gap-3 ${on("services") ? "xl:col-span-2" : "xl:col-span-3"}`}>{slots.vitals}{slots.quick}</div> : null}
          {on("services") ? (
            <Card id="studio-services" title="Services" className={on("system") ? "" : "xl:col-span-3"}
              sub={svc ? (svc.up < svc.total ? `${svc.total - svc.up} offline` : svc.total ? "Everything is answering" : "None connected") : "Checking"}
              right={svc && svc.total ? <span className="rounded-full px-2.5 py-1 text-[11.5px] font-bold tabular-nums ring-1 ring-white/10" style={{ background: "rgba(255,255,255,0.05)" }}>{svc.up}/{svc.total} up</span> : null}>
              {/* a server with no download apps: say so, rather than "0/0 up" over an empty box */}
              {svc && !svc.total ? <div className="text-[12.5px]" style={{ color: MUTED }}>Marquee is running on its own. Radarr, Sonarr, SABnzbd, qBittorrent and Jellyseerr can be connected in Settings, under Downloads.</div> : null}
              <div className="grid grid-cols-2 gap-2">
                {(svc?.items ?? []).map((s) => <ServiceChip key={s.name} s={s} />)}
              </div>
            </Card>
          ) : null}
        </div>
      ) : null}

      {on("storage") || on("feed") ? (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
          {on("storage") ? (
            <Card title="Storage" className={on("feed") ? "xl:col-span-2" : "xl:col-span-3"}
              sub={<><b className="tabular-nums" style={strong}>{free >= 100 ? Math.round(free) : free.toFixed(1)} TB</b> free of {Math.round(total)} TB · {online.length} drives</>}
              action="All drives" onAction={() => go("storage")}>
              <div className="h-2.5 overflow-hidden rounded-full" style={{ background: "rgba(255,255,255,0.08)" }}><div className="h-full rounded-full" style={{ width: `${usedPct}%`, background: usedPct > 92 ? RED : usedPct > 80 ? AMBER : GREEN }} /></div>
              <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                {drives.map((d) => {
                  const dp = d.total ? (d.used / d.total) * 100 : 0, bad = driveTrouble(d);
                  const c = d.offline || dp >= 97 ? RED : bad ? AMBER : ACCENT;
                  return (
                    <button key={d.label} onClick={() => go("storage")} title={`${d.label} — ${d.used} of ${d.total} TB used${d.note ? ` · ${d.note}` : ""}`}
                      className="min-w-0 rounded-xl px-2.5 py-2 text-left ring-1 ring-white/[0.07] transition hover:ring-white/25" style={{ background: "rgba(255,255,255,0.03)" }}>
                      <span className="flex items-baseline justify-between gap-1.5"><span className="truncate text-[12px] font-bold">{d.label.replace(/\s*\(.*\)$/, "")}</span><span className="shrink-0 text-[10.5px] font-semibold tabular-nums" style={{ color: DIM }}>{d.label.match(/\((.*?)\)/)?.[1] || ""}</span></span>
                      <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full" style={{ background: "rgba(255,255,255,0.08)" }}><span className="block h-full rounded-full" style={{ width: `${d.offline ? 100 : dp}%`, background: c }} /></span>
                      <span className="mt-1 block truncate text-[10.5px] font-semibold tabular-nums" style={{ color: bad ? "var(--color-fog-100)" : MUTED }}>{bad ? bad.charAt(0).toUpperCase() + bad.slice(1) : `${d.free} TB free`}</span>
                    </button>
                  );
                })}
              </div>
            </Card>
          ) : null}
          {on("feed") ? (
            <Card title="Library activity" sub="Grabbed and imported" className={on("storage") ? "" : "xl:col-span-3"}>
              {feed.length ? (
                <div className="flex flex-col">
                  {(allFeed ? feed : feed.slice(0, 8)).map((a, i) => (
                    <div key={i} className="flex items-center gap-2.5 border-t border-white/[0.06] py-2 text-[12.5px] first:border-0 first:pt-0">
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: a.tone === "green" ? GREEN : a.tone === "red" ? RED : a.tone === "amber" ? AMBER : ACCENT }} />
                      <span className="w-[62px] shrink-0 font-bold" style={{ color: "var(--color-fog-300)" }}>{a.event}</span>
                      <span className="min-w-0 flex-1 truncate" title={a.title}>{cleanName(a.title).title}</span>
                      <span className="shrink-0 text-[11px] tabular-nums" style={{ color: DIM }}>{ago(a.at)}</span>
                    </div>
                  ))}
                  {feed.length > 8 ? <button onClick={() => setAllFeed((v) => !v)} className="pt-2.5 text-left text-[12.5px] font-bold" style={{ color: "var(--color-brand-soft)" }}>{allFeed ? "Show fewer" : `Show all ${feed.length}`}</button> : null}
                </div>
              ) : <Quiet>No recent events.</Quiet>}
            </Card>
          ) : null}
        </div>
      ) : null}

      {hidden.length === WIDGETS.length ? <Quiet>Everything is hidden. Use Customize to bring cards back.</Quiet> : null}
    </div>
  );
}
