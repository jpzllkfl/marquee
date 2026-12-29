import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import type { TonightPerson, TonightPick } from "../../lib/api";
import { cardSized } from "../../lib/img";
import Img from "../../components/Img";

/* The shared pieces of "What should we watch tonight?": dropdowns, the sheet that slides up,
   the faces, and the remote/arrow-key focus that every control with `data-tn` takes part in. */

export type Opt = { id: string; label: string };
export const PANEL = "rgba(22,22,31,0.97)";   // ink-800: menus and cards sit on this, never on black
export const SCRIM = "11,11,16";              // ink-900, as r,g,b for fades
export const SOFT = { background: "rgba(255,255,255,0.07)", color: "var(--color-fog-100)", boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.09)" } as const;

const Chevron = ({ open }: { open: boolean }) => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--color-fog-500)" strokeWidth="2.6" className={"shrink-0 transition-transform " + (open ? "rotate-180" : "")} aria-hidden><path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" /></svg>
);
const Tick = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="var(--color-brand-soft)" strokeWidth="2.8" aria-hidden><path d="M20 6 9 17l-5-5" strokeLinecap="round" strokeLinejoin="round" /></svg>
);

function useMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); ref.current?.querySelector<HTMLElement>("button")?.focus(); } };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc, true);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc, true); };
  }, [open]);
  const close = () => { setOpen(false); ref.current?.querySelector<HTMLElement>("button")?.focus(); };
  return { open, setOpen, ref, close };
}

type Align = "left" | "center" | "right";
const sideOf = (a: Align) => (a === "left" ? { left: 0 } : a === "right" ? { right: 0 } : { left: "50%", transform: "translateX(-50%)" });
const MENU = "absolute z-40 mt-2 max-h-[min(62vh,440px)] min-w-[190px] max-w-[calc(100vw-2rem)] overflow-y-auto overscroll-contain rounded-2xl p-1.5 backdrop-blur-xl";
const MENU_STYLE = { background: PANEL, boxShadow: "0 24px 60px rgba(7,7,10,0.55), inset 0 0 0 1px rgba(255,255,255,0.1)" };
const ROW = "flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-[14.5px] font-semibold transition hover:bg-white/10 focus:bg-white/10";

function Field({ label, value, open, onClick, lit }: { label: string; value: string; open: boolean; onClick: () => void; lit?: boolean }) {
  return (
    <button data-tn aria-haspopup="listbox" aria-expanded={open} aria-label={`${label}: ${value}`} onClick={onClick}
      className="flex min-h-[56px] w-full items-center justify-between gap-1.5 rounded-2xl px-3 py-2 text-left transition active:scale-[0.98] sm:px-4"
      style={{
        background: open ? "rgba(255,255,255,0.12)" : lit ? "color-mix(in srgb, var(--color-brand) 22%, rgba(255,255,255,0.05))" : "rgba(255,255,255,0.06)",
        boxShadow: lit ? "inset 0 0 0 1px color-mix(in srgb, var(--color-brand-soft) 45%, transparent)" : "inset 0 0 0 1px rgba(255,255,255,0.08)",
      }}>
      <span className="min-w-0">
        <span className="block text-[10.5px] font-bold uppercase tracking-[0.08em]" style={{ color: "var(--color-fog-500)" }}>{label}</span>
        <span className="block text-[14px] font-bold leading-snug text-white sm:text-[15px]">{value}</span>
      </span>
      <Chevron open={open} />
    </button>
  );
}

/* One dropdown: a small caption over the chosen value. `lit` marks a choice that narrows things. */
export function Select({ label, value, options, onSelect, align, lit }: {
  label: string; value: string; options: Opt[]; onSelect: (id: string) => void; align: Align; lit?: boolean;
}) {
  const { open, setOpen, ref, close } = useMenu();
  const cur = options.find((o) => o.id === value);
  return (
    <div ref={ref} className="relative min-w-0">
      <Field label={label} value={cur?.label ?? ""} open={open} lit={lit} onClick={() => setOpen((o) => !o)} />
      {open ? (
        <div role="listbox" className={MENU} style={{ ...sideOf(align), ...MENU_STYLE }}>
          {options.map((o) => (
            <button key={o.id} data-tn role="option" aria-selected={o.id === value} autoFocus={o.id === value}
              onClick={() => { onSelect(o.id); close(); }} className={ROW}
              style={{ color: o.id === value ? "#fff" : "var(--color-fog-300)" }}>
              <span className="grid h-4 w-4 shrink-0 place-items-center">{o.id === value ? <Tick /> : null}</span>
              {o.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/* The same dropdown, but any number of its choices can be ticked. It stays open while you tick. */
export function MultiSelect({ label, values, options, onChange, align, none }: {
  label: string; values: string[]; options: Opt[]; onChange: (ids: string[]) => void; align: Align; none: string;
}) {
  const { open, setOpen, ref, close } = useMenu();
  const on = options.filter((o) => values.includes(o.id));
  const shown = !on.length ? none : on.length === 1 ? on[0].label : `${on[0].label} + ${on.length - 1} more`;
  return (
    <div ref={ref} className="relative min-w-0">
      <Field label={label} value={shown} open={open} lit={on.length > 0} onClick={() => setOpen((o) => !o)} />
      {open ? (
        <div role="listbox" aria-multiselectable className={MENU} style={{ ...sideOf(align), ...MENU_STYLE }}>
          <button data-tn role="option" aria-selected={!on.length} autoFocus onClick={() => { onChange([]); close(); }} className={ROW}
            style={{ color: !on.length ? "#fff" : "var(--color-fog-300)" }}>
            <span className="grid h-4 w-4 shrink-0 place-items-center">{!on.length ? <Tick /> : null}</span>{none}
          </button>
          {options.map((o) => {
            const sel = values.includes(o.id);
            return (
              <button key={o.id} data-tn role="option" aria-selected={sel} className={ROW}
                onClick={() => onChange(sel ? values.filter((v) => v !== o.id) : [...values, o.id])}
                style={{ color: sel ? "#fff" : "var(--color-fog-300)" }}>
                <span className="grid h-4 w-4 shrink-0 place-items-center">{sel ? <Tick /> : null}</span>{o.label}
              </button>
            );
          })}
          <button data-tn onClick={close} className="mt-1 flex min-h-[44px] w-full items-center justify-center rounded-xl text-[14px] font-extrabold text-white" style={{ background: "var(--color-brand)" }}>Done</button>
        </div>
      ) : null}
    </div>
  );
}

/* A button that opens a short list of things to do. */
export function Menu({ label, items, align, primary, icon, small }: {
  label: string; items: { id: string; label: string; hint?: string; onPick: () => void; off?: boolean }[]; align: Align; primary?: boolean; icon?: React.ReactNode; small?: boolean;
}) {
  const { open, setOpen, ref, close } = useMenu();
  return (
    <div ref={ref} className="relative">
      <button data-tn aria-haspopup="menu" aria-expanded={open} aria-label={label} onClick={() => setOpen((o) => !o)}
        className={(small ? "min-h-[50px] rounded-2xl px-3.5" : "min-h-[44px] rounded-full px-4") + " flex items-center gap-2 text-[13.5px] font-extrabold transition active:scale-[0.97]"}
        style={primary ? { background: "var(--color-brand)", color: "#fff" } : SOFT}>
        {icon}{small ? null : label}{small ? null : <Chevron open={open} />}
      </button>
      {open ? (
        <div role="listbox" className={MENU + " min-w-[236px]"} style={{ ...sideOf(align), ...MENU_STYLE }}>
          {items.filter((i) => !i.off).map((i, n) => (
            <button key={i.id} data-tn role="option" aria-selected={false} autoFocus={n === 0} onClick={() => { close(); i.onPick(); }} className={ROW + " py-2"} style={{ color: "#fff" }}>
              <span className="min-w-0">
                <span className="block">{i.label}</span>
                {i.hint ? <span className="block text-[12.5px] font-medium leading-snug" style={{ color: "var(--color-fog-500)" }}>{i.hint}</span> : null}
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function Face({ p, on, toggle, small }: { p: TonightPerson; on: boolean; toggle: () => void; small?: boolean }) {
  const box = small ? "h-[56px] w-[56px] rounded-[18px] text-[22px]" : "h-[72px] w-[72px] rounded-[22px] text-[28px] sm:h-[88px] sm:w-[88px] sm:text-[34px]";
  return (
    <button data-tn role="checkbox" aria-checked={on} aria-label={p.name} onClick={toggle}
      className={"group flex shrink-0 flex-col items-center gap-2 rounded-2xl py-1 transition active:scale-[0.96] " + (small ? "w-[72px]" : "w-[84px] sm:w-[104px]")}>
      <span className={"relative grid place-items-center font-display font-extrabold text-white transition-all duration-200 " + box}
        style={{
          background: `linear-gradient(135deg, ${p.color}, ${p.color}aa)`,
          opacity: on ? 1 : 0.42, transform: on ? "scale(1)" : "scale(0.94)",
          boxShadow: on ? `0 0 0 3px var(--color-ink-900), 0 0 0 6px ${p.color}, 0 16px 40px ${p.color}55` : "none",
        }}>
        {p.name.slice(0, 1).toUpperCase()}
        {on ? (
          <span className="absolute -right-1.5 -top-1.5 grid h-6 w-6 place-items-center rounded-full" style={{ background: "#fff" }}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--color-ink-900)" strokeWidth="3.4" aria-hidden><path d="M20 6 9 17l-5-5" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </span>
        ) : null}
        {p.kid ? <span className="absolute -bottom-2 rounded-full px-2 py-0.5 text-[9.5px] font-extrabold tracking-wide" style={{ background: "var(--color-ink-900)", color: p.color, boxShadow: `inset 0 0 0 1px ${p.color}` }}>KID</span> : null}
      </span>
      <span className="max-w-full break-words text-center text-[13.5px] font-bold leading-tight" style={{ color: on ? "#fff" : "var(--color-fog-500)" }}>{p.name}</span>
    </button>
  );
}

export function Dot({ color, name, size = 26 }: { color: string; name: string; size?: number }) {
  return (
    <span title={name} aria-label={name} className="grid shrink-0 place-items-center rounded-full font-display font-extrabold text-white"
      style={{ width: size, height: size, fontSize: size * 0.46, background: `linear-gradient(135deg, ${color}, ${color}aa)`, boxShadow: "0 0 0 2px var(--color-ink-850)" }}>
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

export function Panel({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid place-items-center rounded-[26px] px-6 py-14 text-center" style={{ background: "rgba(255,255,255,0.035)", boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.07)" }}>
      <div className="max-w-md text-[16px] font-semibold leading-relaxed" style={{ color: "var(--color-fog-300)" }}>{children}</div>
    </div>
  );
}

export const metaOf = (p: TonightPick) => [p.year, p.contentRating, p.runtime, p.genres.slice(0, 2).join(" · ")].filter(Boolean).join("  ·  ");
export const playLabel = (p: TonightPick) => (p.next ? `Play ${p.next}` : p.kind === "show" && !p.resume ? "Play S1 · E1" : "Play");
export const artOf = (p: TonightPick) => cardSized(p.art) || p.poster || undefined;

export function Stars({ rating }: { rating?: number | null }) {
  if (!rating) return null;
  return (
    <span className="flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[12px] font-extrabold tabular-nums backdrop-blur-md" style={{ background: "rgba(22,22,31,0.62)", color: "var(--color-gold)" }}>
      <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8-6.2-3.2L5.8 21 7 14.2l-5-4.9 6.9-1z" /></svg>
      {rating.toFixed(1)}
    </span>
  );
}

export function PlayLink({ p, className = "" }: { p: TonightPick; className?: string }) {
  return (
    <Link data-tn to={`/watch/${p.playId}`}
      className={"flex min-h-[50px] items-center justify-center gap-2 rounded-2xl px-5 text-[15px] font-extrabold transition active:scale-[0.97] " + className}
      style={{ background: "#fff", color: "var(--color-ink-900)" }}>
      <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M7 4.5v15l13-7.5z" /></svg>
      {playLabel(p)}
    </Link>
  );
}

/* The picture across the top of a sheet or a result, fading into the panel under it. */
export function Banner({ p, tall, children }: { p: TonightPick; tall?: boolean; children?: React.ReactNode }) {
  const art = artOf(p);
  return (
    <div className={"relative w-full shrink-0 overflow-hidden " + (tall ? "aspect-[16/9] max-h-[46vh]" : "aspect-[16/9]")} style={{ background: "var(--color-ink-700)" }}>
      {art ? <Img src={art} alt="" decoding="async" className="h-full w-full object-cover" /> : null}
      <div className="absolute inset-0" style={{ background: `linear-gradient(180deg, rgba(${SCRIM},0.10) 0%, rgba(${SCRIM},0) 38%, rgba(16,16,23,0.74) 82%, rgb(16,16,23) 100%)` }} />
      {children}
    </div>
  );
}

/* Arrow keys (a TV remote, a keyboard) move between everything tappable: the nearest control
   in the direction pressed. Up/Down fall through to scrolling at the edges. */
export function useArrowFocus(root: React.RefObject<HTMLElement | null>, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      const dir = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, number[]>)[e.key];
      if (!dir || e.altKey || e.ctrlKey || e.metaKey || !root.current) return;
      const act = document.activeElement as HTMLElement | null;
      if (act && (act.tagName === "INPUT" || act.tagName === "TEXTAREA") && dir[1] === 0) return;   // the caret moves instead
      if (act && !root.current.contains(act) && act !== document.body) return;                     // focus is somewhere else
      const all = Array.from(root.current.querySelectorAll<HTMLElement>("[data-tn]")).filter((el) => !(el as HTMLButtonElement).disabled && el.offsetParent !== null);
      if (!all.length) return;
      let next: HTMLElement | undefined;
      if (!act || act === document.body || !all.includes(act)) next = all[0];
      else {
        const menu = act.closest('[role="listbox"]');                  // an open menu keeps the arrows to itself
        const pool = menu ? all.filter((el) => menu.contains(el)) : all;
        const a = act.getBoundingClientRect();
        const ax = a.left + a.width / 2, ay = a.top + a.height / 2;
        let best = Infinity;
        for (const el of pool) {
          if (el === act) continue;
          const r = el.getBoundingClientRect();
          const dx = r.left + r.width / 2 - ax, dy = r.top + r.height / 2 - ay;
          const along = dx * dir[0] + dy * dir[1], across = Math.abs(dx * dir[1]) + Math.abs(dy * dir[0]);
          if (along < 6) continue;
          const cost = along + across * 2.4;
          if (cost < best) { best = cost; next = el; }
        }
      }
      if (!next) return;
      e.preventDefault();
      next.focus({ preventScroll: true });
      next.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [root, enabled]);
}

/* A sheet over the page: slides up from the bottom on a phone, sits in the middle on anything
   wider. Escape, the close button or a tap outside closes it. */
export function Sheet({ title, onClose, children, wide, bare }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean; bare?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useArrowFocus(ref);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", esc);
    const was = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    ref.current?.querySelector<HTMLElement>("[data-tn]")?.focus({ preventScroll: true });
    return () => { document.removeEventListener("keydown", esc); document.body.style.overflow = was; before?.focus?.({ preventScroll: true }); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return createPortal(
    <motion.div className="fixed inset-0 z-[90] flex items-end justify-center sm:items-center sm:p-6" style={{ background: `rgba(${SCRIM},0.8)`, backdropFilter: "blur(6px)" }}
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}
      onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <motion.div ref={ref} role="dialog" aria-modal aria-label={title}
        className={"relative flex max-h-[94dvh] w-full flex-col overflow-hidden rounded-t-[28px] sm:rounded-[28px] " + (wide ? "sm:max-w-[980px]" : "sm:max-w-[680px]")}
        style={{ background: "var(--glass-sheet)", boxShadow: "0 40px 120px rgba(7,7,10,0.6), inset 0 0 0 1px var(--glass-line), inset 0 1px 0 rgba(255,255,255,0.16)", backdropFilter: "var(--glass-blur)", WebkitBackdropFilter: "var(--glass-blur)" }}
        initial={{ y: 40, opacity: 0.6 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 40, opacity: 0 }} transition={{ type: "spring", stiffness: 320, damping: 32 }}>
        {bare ? null : (
          <div className="flex shrink-0 items-center justify-between gap-3 px-5 pb-3 pt-5 sm:px-6">
            <h2 className="min-w-0 font-display text-[21px] font-extrabold leading-tight text-white sm:text-[23px]">{title}</h2>
            <CloseButton onClose={onClose} />
          </div>
        )}
        {bare ? <div className="absolute right-3.5 top-3.5 z-10"><CloseButton onClose={onClose} glass /></div> : null}
        <div className={"min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[calc(env(safe-area-inset-bottom)+1.25rem)] " + (bare ? "" : "px-5 sm:px-6")}>{children}</div>
      </motion.div>
    </motion.div>,
    document.body,
  );
}

function CloseButton({ onClose, glass }: { onClose: () => void; glass?: boolean }) {
  return (
    <button data-tn aria-label="Close" onClick={onClose} className="grid h-11 w-11 shrink-0 place-items-center rounded-full transition active:scale-[0.94]"
      style={glass ? { background: "rgba(22,22,31,0.7)", color: "#fff", boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.18)", backdropFilter: "blur(10px)" } : SOFT}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" aria-hidden><path d="M6 6l12 12M18 6 6 18" strokeLinecap="round" /></svg>
    </button>
  );
}
