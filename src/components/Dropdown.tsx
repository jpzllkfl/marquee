import { useEffect, useRef, useState } from "react";

export type Opt = { id: string; label: string };

export default function Dropdown({ label, value, options, onSelect }: {
  label: string;
  value: string;
  options: Opt[];
  onSelect: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);
  const cur = options.find((o) => o.id === value);
  return (
    <div ref={ref} className="relative">
      <button onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-2 rounded-full px-3.5 py-2 text-[13px] font-semibold transition"
        style={{ background: open ? "rgba(255,255,255,0.14)" : "rgba(255,255,255,0.07)" }}>
        <span style={{ color: "var(--color-fog-500)" }}>{label}</span>
        <span className="text-white">{cur?.label ?? value}</span>
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--color-fog-400,#9a9ab0)" strokeWidth="2.4" className={"transition-transform " + (open ? "rotate-180" : "")}><path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      {open ? (
        <div className="absolute right-0 z-40 mt-2 max-h-[340px] min-w-[190px] overflow-y-auto rounded-xl border border-white/10 bg-black/85 p-1.5 shadow-2xl backdrop-blur-xl">
          {options.map((o) => (
            <button key={o.id} onClick={() => { onSelect(o.id); setOpen(false); }}
              className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13.5px] transition hover:bg-white/10">
              <span className="grid h-4 w-4 place-items-center">
                {o.id === value ? <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="var(--color-brand-soft)" strokeWidth="2.6"><path d="M20 6 9 17l-5-5" strokeLinecap="round" strokeLinejoin="round" /></svg> : null}
              </span>
              <span className="flex-1 font-medium" style={{ color: o.id === value ? "#fff" : "var(--color-fog-300)" }}>{o.label}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
