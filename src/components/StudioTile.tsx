/* The one stat tile every Studio screen uses: a coloured dot and a label, the figure, then a
   quiet line under it. Kept in one place so Wanted, Library Manager and Storage read as one set. */
export default function StudioTile({ n, label, sub, color }: { n: number | string | undefined | null; label: string; sub?: string; color: string }) {
  const v = n == null ? "–" : typeof n === "number" ? n.toLocaleString() : n;
  return (
    <div className="relative min-w-0 overflow-hidden rounded-2xl p-3.5 ring-1 ring-white/[0.07] sm:p-4"
      style={{ background: "var(--glass-panel)" }}>
      <div aria-hidden className="pointer-events-none absolute inset-x-4 top-0 h-px" style={{ background: "linear-gradient(90deg,transparent,rgba(255,255,255,0.16),transparent)" }} />
      <span aria-hidden className="pointer-events-none absolute -right-8 -top-10 h-24 w-24 rounded-full" style={{ background: color, opacity: 0.14, filter: "blur(30px)" }} />
      <div className="flex min-h-[26px] items-start gap-2 text-[10.5px] font-bold uppercase leading-[13px] tracking-[0.06em] sm:min-h-0 sm:text-[11px]" style={{ color: "var(--color-fog-500)" }}>
        <span aria-hidden className="mt-[3px] h-2 w-2 shrink-0 rounded-full" style={{ background: color }} />
        <span className="min-w-0">{label}</span>
      </div>
      <div className="mt-2 font-display text-[24px] font-extrabold leading-none tracking-tight tabular-nums sm:text-[28px]">{v}</div>
      {sub ? <div className="mt-1.5 text-[11.5px] font-medium leading-snug" style={{ color: "var(--color-fog-500)" }}>{sub}</div> : null}
    </div>
  );
}
