import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import type { TonightSetup, TonightTaste } from "../../lib/api";
import Img from "../../components/Img";
import { Select, Sheet, SOFT } from "./kit";

/* "What we like": for each person, the categories they like and the ones never to offer.
   Anyone can set their own; the grown-ups who run the house can set anyone's. Every tap is
   saved straight away. Underneath: what Marquee has noticed them finishing, and the titles
   they told it never to suggest (which can be put back). */

const Heart = ({ on }: { on: boolean }) => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill={on ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2.2" aria-hidden><path d="M12 20.5s-7.5-4.4-7.5-10A4.3 4.3 0 0 1 12 7.6a4.3 4.3 0 0 1 7.5 2.9c0 5.6-7.5 10-7.5 10z" strokeLinejoin="round" /></svg>
);
const Ban = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden><circle cx="12" cy="12" r="8.5" /><path d="m6 6 12 12" strokeLinecap="round" /></svg>
);

export default function Tastes({ setup, start, onClose, onChanged }: { setup: TonightSetup; start?: string; onClose: () => void; onChanged: () => void }) {
  const mine = setup.people.filter((p) => p.canEdit);
  const [pid, setPid] = useState(() => (start && mine.some((p) => p.id === start) ? start : mine.find((p) => p.me)?.id ?? mine[0]?.id ?? ""));
  const [data, setData] = useState<TonightTaste | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [saving, setSaving] = useState(false);
  const turn = useRef(0);

  useEffect(() => {
    if (!pid) return;
    const t = ++turn.current;
    setState("loading");
    api.tonightTaste(pid).then((d) => { if (t === turn.current) { setData(d); setState("ready"); } })
      .catch(() => { if (t === turn.current) setState("failed"); });
  }, [pid]);

  const save = (likes: string[], never: string[], restore?: string) => {
    if (!data) return;
    const t = ++turn.current;
    setData({ ...data, likes, never, hidden: restore ? data.hidden.filter((h) => h.id !== restore) : data.hidden });   // show it at once
    setSaving(true);
    api.tonightTastesSave({ person: pid, likes, never, restore })
      .then((d) => { if (t === turn.current) setData(d); onChanged(); })
      .catch(() => { if (t === turn.current) setState("failed"); })
      .finally(() => { if (t === turn.current) setSaving(false); });
  };
  const flip = (cat: string, what: "like" | "never") => {
    if (!data) return;
    const likes = data.likes.filter((c) => c !== cat), never = data.never.filter((c) => c !== cat);
    if (what === "like" && !data.likes.includes(cat)) likes.push(cat);
    if (what === "never" && !data.never.includes(cat)) never.push(cat);
    save(likes, never);
  };

  const who = data?.person.name ?? mine.find((p) => p.id === pid)?.name ?? "";

  return (
    <Sheet title="What we like" onClose={onClose} wide>
      {!mine.length ? (
        <p className="pb-6 text-[15px] font-semibold" style={{ color: "var(--color-fog-300)" }}>Sign in as yourself to say what you like.</p>
      ) : (
        <>
          <p className="text-[14.5px]" style={{ color: "var(--color-fog-300)" }}>Heart what {who || "they"} like{who ? "s" : ""}. Circle what to never offer.</p>
          <div className="mt-4 flex flex-wrap items-end gap-3">
            {mine.length > 1 ? (
              <div className="w-[220px] max-w-full">
                <Select label="Whose likes" value={pid} options={mine.map((p) => ({ id: p.id, label: p.name + (p.kid ? " (kid)" : "") }))} onSelect={setPid} align="left" />
              </div>
            ) : null}
            <p aria-live="polite" className="pb-2 text-[13px] font-semibold" style={{ color: "var(--color-fog-500)" }}>
              {state === "failed" ? "Couldn’t save that — check the connection and try again." : saving ? "Saving…" : data ? `${data.likes.length} liked · ${data.never.length} ruled out · saved` : ""}
            </p>
          </div>

          {state === "loading" && !data ? (
            <div className="mt-5 grid gap-2 sm:grid-cols-2">{Array.from({ length: 8 }).map((_, i) => <div key={i} className="skeleton h-[52px] rounded-2xl" />)}</div>
          ) : data ? (
            <>
              <div className="mt-5 grid gap-2 sm:grid-cols-2 sm:gap-x-4">
                {setup.categories.map((c) => {
                  const like = data.likes.includes(c.id), no = data.never.includes(c.id);
                  return (
                    <div key={c.id} className="flex min-h-[52px] items-center justify-between gap-2 rounded-2xl py-1 pl-4 pr-1.5"
                      style={{ background: like ? "color-mix(in srgb, var(--color-brand) 20%, rgba(255,255,255,0.04))" : "rgba(255,255,255,0.045)", boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.07)" }}>
                      <span className="min-w-0 text-[15px] font-bold" style={{ color: no ? "var(--color-fog-500)" : "#fff", textDecoration: no ? "line-through" : "none" }}>{c.label}</span>
                      <span className="flex shrink-0 gap-1.5">
                        <button data-tn role="switch" aria-checked={like} aria-label={`${who} likes ${c.label}`} onClick={() => flip(c.id, "like")}
                          className="grid h-11 w-11 place-items-center rounded-xl transition active:scale-[0.92]"
                          style={like ? { background: "var(--color-brand)", color: "#fff" } : { ...SOFT, color: "var(--color-fog-300)" }}><Heart on={like} /></button>
                        <button data-tn role="switch" aria-checked={no} aria-label={`Never offer ${who} ${c.label}`} onClick={() => flip(c.id, "never")}
                          className="grid h-11 w-11 place-items-center rounded-xl transition active:scale-[0.92]"
                          style={no ? { background: "rgba(255,255,255,0.9)", color: "var(--color-ink-900)" } : { ...SOFT, color: "var(--color-fog-500)" }}><Ban /></button>
                      </span>
                    </div>
                  );
                })}
              </div>

              <h3 className="mt-8 text-[12px] font-extrabold uppercase tracking-[0.1em]" style={{ color: "var(--color-fog-500)" }}>What Marquee has noticed</h3>
              {data.noticed.length ? (
                <ul className="mt-3 grid gap-2 sm:grid-cols-2 sm:gap-x-4">
                  {data.noticed.map((nz) => {
                    const has = data.likes.includes(nz.id);
                    return (
                      <li key={nz.id} className="flex min-h-[52px] items-center justify-between gap-3 rounded-2xl py-1 pl-4 pr-1.5" style={{ background: "rgba(255,255,255,0.045)", boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.07)" }}>
                        <span className="min-w-0">
                          <span className="block text-[15px] font-bold text-white">{nz.label}</span>
                          <span className="block text-[12.5px] font-medium tabular-nums" style={{ color: "var(--color-fog-500)" }}>{Math.round(nz.share * 100)}% of the {data.watched} titles {who} finished</span>
                        </span>
                        {has ? <span className="pr-3 text-[13px] font-bold" style={{ color: "var(--color-brand-soft)" }}>Liked</span> : (
                          <button data-tn onClick={() => flip(nz.id, "like")} className="min-h-[44px] rounded-xl px-4 text-[13.5px] font-extrabold transition active:scale-[0.96]" style={SOFT}>Add to likes</button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="mt-2 text-[14px]" style={{ color: "var(--color-fog-500)" }}>
                  {data.watched < 3 ? `${who} hasn’t finished enough here yet for a pattern to show.` : `Nothing stands out yet — ${who} watches a bit of everything.`}
                </p>
              )}

              {data.hidden.length ? (
                <>
                  <h3 className="mt-8 text-[12px] font-extrabold uppercase tracking-[0.1em]" style={{ color: "var(--color-fog-500)" }}>Never suggested to {who}</h3>
                  <ul className="mt-3 grid gap-2 sm:grid-cols-2 sm:gap-x-4">
                    {data.hidden.map((h) => (
                      <li key={h.id} className="flex min-h-[64px] items-center gap-3 rounded-2xl py-1.5 pl-1.5 pr-1.5" style={{ background: "rgba(255,255,255,0.045)", boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.07)" }}>
                        <span className="h-[52px] w-[36px] shrink-0 overflow-hidden rounded-lg" style={{ background: "var(--color-ink-700)" }}>
                          {h.poster ? <Img src={h.poster} alt="" loading="lazy" className="h-full w-full object-cover" /> : null}
                        </span>
                        <span className="min-w-0 flex-1 text-[14.5px] font-bold leading-snug text-white" style={{ overflowWrap: "anywhere" }}>{h.title}</span>
                        <button data-tn onClick={() => save(data.likes, data.never, h.id)} className="min-h-[44px] shrink-0 rounded-xl px-4 text-[13.5px] font-extrabold transition active:scale-[0.96]" style={SOFT}>Put back</button>
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}
            </>
          ) : (
            <p className="mt-6 text-[15px] font-semibold" style={{ color: "var(--color-fog-300)" }}>Couldn’t load that just now.</p>
          )}
          <div className="h-3" />
        </>
      )}
    </Sheet>
  );
}
