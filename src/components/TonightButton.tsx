import { Link } from "react-router-dom";

/* The way in to "What should we watch tonight?" from Home. `compact` is a pill for a button
   row; the default is a full-width banner to sit between two rows. */
export default function TonightButton({ compact, className = "" }: { compact?: boolean; className?: string }) {
  const sofa = (
    <svg width={compact ? 15 : 22} height={compact ? 15 : 22} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M5 11V8a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v3" />
      <path d="M3 13a2 2 0 0 1 4 0v2h10v-2a2 2 0 0 1 4 0v4a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z" />
      <path d="M6 18v2M18 18v2" />
    </svg>
  );
  if (compact) {
    return (
      <Link to="/tonight" aria-label="What should we watch tonight?"
        className={"inline-flex shrink-0 items-center gap-1.5 rounded-full px-4 py-2 text-[13.5px] font-bold text-white transition active:scale-[0.97] " + className}
        style={{ background: "color-mix(in srgb, var(--color-brand) 34%, rgba(255,255,255,0.06))", boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.12)" }}>
        {sofa}
        Tonight
      </Link>
    );
  }
  return (
    <Link to="/tonight"
      className={"group flex min-h-[72px] items-center gap-4 rounded-[22px] px-4 py-3 transition active:scale-[0.99] sm:px-5 " + className}
      style={{
        background: "linear-gradient(100deg, color-mix(in srgb, var(--color-brand) 30%, var(--color-ink-800)), var(--color-ink-800) 70%)",
        boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.09), 0 16px 40px rgba(7,7,10,0.35)",
      }}>
      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl text-white" style={{ background: "color-mix(in srgb, var(--color-brand) 60%, transparent)" }}>{sofa}</span>
      <span className="min-w-0 flex-1">
        <span className="block font-display text-[16.5px] font-extrabold leading-tight text-white sm:text-[18px]">What should we watch tonight?</span>
        <span className="mt-0.5 block text-[13px] font-medium" style={{ color: "var(--color-fog-300)" }}>Three picks that suit everyone on the couch.</span>
      </span>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--color-fog-300)" strokeWidth="2.6" className="shrink-0 transition-transform group-hover:translate-x-0.5" aria-hidden><path d="m9 6 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </Link>
  );
}
