import { useState } from "react";
import type { TonightOccasion, TonightSetup } from "../../lib/api";
import { Sheet, SOFT } from "./kit";
import type { Opt } from "./kit";

/* Every choice for tonight in ONE panel: tap what you want across all the groups, then
   "Show picks". Nothing changes on the page until then. A set of choices can be kept under
   a name ("Friday film night") and picked again from the top of this panel. */

export type Choice = { occasion: string; people?: string[]; minutes: string; mood: string; kind: string; cats: string[]; era: string; minRating: string; source: string };
export const PLAIN: Omit<Choice, "occasion" | "people"> = { minutes: "0", mood: "anything", kind: "either", cats: [], era: "any", minRating: "0", source: "new" };
export const KINDS: Opt[] = [{ id: "either", label: "Either" }, { id: "films", label: "Films" }, { id: "series", label: "Series" }];
const TIME_SHORT: Record<string, string> = { "30": "30 min", "60": "1 hour", "90": "90 min", "120": "2 hours", "0": "Any length" };
export const timeLabel = (id: string) => TIME_SHORT[id] ?? `${id} min`;

/** What is set, in a few words, for the one button on the page. */
export function summary(c: Choice, setup?: TonightSetup): string {
  const o = setup?.occasions.find((x) => x.id === c.occasion);
  if (o) return o.label;
  const bits: string[] = [];
  if (c.minutes !== "0") bits.push(timeLabel(c.minutes));
  if (c.mood !== "anything") bits.push(setup?.moods.find((m) => m.id === c.mood)?.label ?? c.mood);
  if (c.kind !== "either") bits.push(KINDS.find((k) => k.id === c.kind)?.label ?? c.kind);
  const more = c.cats.length + (c.era !== "any" ? 1 : 0) + (c.minRating !== "0" ? 1 : 0) + (c.source !== "new" ? 1 : 0);
  if (more) bits.push(bits.length ? `+${more}` : `${more} filter${more === 1 ? "" : "s"}`);
  return bits.length ? bits.join(" · ") : "Anything goes";
}

function Chip({ on, label, onClick }: { on: boolean; label: string; onClick: () => void }) {
  return (
    <button data-tn aria-pressed={on} onClick={onClick} className="min-h-[44px] rounded-full px-4 text-[14px] font-bold transition active:scale-[0.96]"
      style={on ? { background: "#fff", color: "var(--color-ink-900)" } : SOFT}>{label}</button>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-6 first:mt-1" aria-label={title}>
      <h3 className="text-[12px] font-extrabold uppercase tracking-[0.1em]" style={{ color: "var(--color-fog-500)" }}>{title}</h3>
      <div className="mt-2.5 flex flex-wrap gap-2">{children}</div>
    </section>
  );
}

export default function Choices({ setup, value, onApply, onSave, onRemove, onClose }: {
  setup: TonightSetup; value: Choice; onApply: (c: Choice) => void;
  onSave: (label: string, c: Choice) => Promise<string | null>;      // resolves to an error message, or null
  onRemove: (o: TonightOccasion) => void; onClose: () => void;
}) {
  const [d, setD] = useState<Choice>(value);
  const [naming, setNaming] = useState<string | null>(null);
  const [error, setError] = useState("");
  const set = (patch: Partial<Choice>) => setD((c) => ({ ...c, ...patch, occasion: "custom", people: undefined }));
  const evening = (o: TonightOccasion) => setD({
    occasion: o.id, people: o.people, minutes: String(o.minutes ?? 0), mood: o.mood || "anything", kind: o.kind || "either",
    cats: o.genres ?? [], era: o.era || "any", minRating: String(o.minRating ?? 0), source: o.source || "new",
  });
  const saved = setup.occasions.find((o) => o.id === d.occasion && o.saved);
  const one = (list: Opt[], cur: string, key: "mood" | "era" | "minRating" | "source" | "kind" | "minutes", label?: (o: Opt) => string) =>
    list.map((o) => <Chip key={o.id} on={cur === o.id} label={label ? label(o) : o.label} onClick={() => set({ [key]: o.id })} />);
  const save = async () => {
    const label = (naming ?? "").trim();
    if (!label) return;
    const err = await onSave(label, d);
    if (err) setError(err); else onClose();
  };

  return (
    <Sheet title="Tonight’s choices" onClose={onClose} wide>
      {setup.occasions.length ? (
        <Group title="Evenings">
          {setup.occasions.map((o) => <Chip key={o.id} on={d.occasion === o.id} label={o.label} onClick={() => evening(o)} />)}
        </Group>
      ) : null}
      <Group title="Time">{one(setup.times, d.minutes, "minutes", (o) => timeLabel(o.id))}</Group>
      <Group title="Mood">{one(setup.moods, d.mood, "mood")}</Group>
      <Group title="Films or series">{one(KINDS, d.kind, "kind")}</Group>
      <Group title="Categories">
        <Chip on={!d.cats.length} label="Any" onClick={() => set({ cats: [] })} />
        {setup.categories.map((c) => {
          const on = d.cats.includes(c.id);
          return <Chip key={c.id} on={on} label={c.label} onClick={() => set({ cats: on ? d.cats.filter((x) => x !== c.id) : [...d.cats, c.id] })} />;
        })}
      </Group>
      <Group title="From">{one(setup.eras, d.era, "era")}</Group>
      <Group title="Rated">{one(setup.ratings, d.minRating, "minRating")}</Group>
      <Group title="Include">{one(setup.sources, d.source, "source")}</Group>

      <div className="sticky bottom-0 -mx-5 mt-6 px-5 pb-1 pt-3 sm:-mx-6 sm:px-6" style={{ background: "var(--glass-sheet)", backdropFilter: "var(--glass-blur)", WebkitBackdropFilter: "var(--glass-blur)", boxShadow: "0 -1px 0 rgba(255,255,255,0.08), 0 -18px 24px -12px rgb(16,16,23)" }}>
        {naming !== null ? (
          <form className="flex items-stretch gap-2" onSubmit={(e) => { e.preventDefault(); save(); }}>
            <input id="tonight-evening-name" data-tn autoFocus value={naming} maxLength={40} onChange={(e) => { setNaming(e.target.value); setError(""); }} placeholder="Friday film night" aria-label="A name for this evening"
              className="min-h-[50px] min-w-0 flex-1 rounded-2xl px-4 text-[15px] font-semibold text-white outline-none placeholder:text-[color:var(--color-fog-700)]" style={{ background: "rgba(255,255,255,0.08)", boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.14)" }} />
            <button data-tn type="submit" disabled={!naming.trim()} className="min-h-[50px] rounded-2xl px-5 text-[14.5px] font-extrabold text-white disabled:opacity-50" style={{ background: "var(--color-brand)" }}>Save</button>
            <button data-tn type="button" onClick={() => setNaming(null)} className="min-h-[50px] rounded-2xl px-4 text-[14.5px] font-bold" style={SOFT}>Cancel</button>
          </form>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <button data-tn onClick={() => setD({ occasion: "custom", ...PLAIN })} className="min-h-[50px] rounded-2xl px-4 text-[14.5px] font-bold" style={{ ...SOFT, color: "var(--color-fog-300)" }}>Clear</button>
            {setup.canManage && saved ? <button data-tn onClick={() => { onRemove(saved); onClose(); }} className="min-h-[50px] rounded-2xl px-4 text-[14.5px] font-bold" style={{ ...SOFT, color: "var(--color-fog-300)" }}>Remove evening</button>
              : setup.canManage ? <button data-tn onClick={() => setNaming("")} className="min-h-[50px] rounded-2xl px-4 text-[14.5px] font-bold" style={{ ...SOFT, color: "var(--color-fog-300)" }}>Save as evening</button> : null}
            <button data-tn onClick={() => { onApply(d); onClose(); }} className="min-h-[50px] min-w-[150px] flex-1 rounded-2xl px-6 text-[15px] font-extrabold text-white transition active:scale-[0.97]" style={{ background: "var(--color-brand)" }}>Show picks</button>
          </div>
        )}
        {error ? <p className="mt-2 text-[13.5px] font-semibold" style={{ color: "var(--color-fog-300)" }}>{error}</p> : null}
      </div>
    </Sheet>
  );
}
