import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { api } from "../../lib/api";
import type { TonightAsk, TonightPick, TonightPool } from "../../lib/api";
import Img from "../../components/Img";
import { artOf, Banner, Dot, metaOf, PlayLink, Sheet, SOFT, Stars } from "./kit";

/* Three ways to settle it when nobody can decide, all played on one screen:
     spin  — Marquee picks one of the best eight for you
     vote  — the phone goes round; each person ticks what they'd happily watch; most ticks wins
     duel  — two at a time, keep the one you'd rather watch, until one is left
   The eight come from the server (the best that fit tonight's choices, no two alike). */

export type Game = "spin" | "vote" | "duel";
type Who = TonightPool["people"][number];
const TITLE: Record<Game, string> = { spin: "Pick for us", vote: "Everyone votes", duel: "Head to head" };
const calm = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

function Mini({ p, on, onClick, big, badge }: { p: TonightPick; on?: boolean; onClick?: () => void; big?: boolean; badge?: React.ReactNode }) {
  const art = artOf(p);
  const body = (
    <>
      <span className="relative block aspect-[16/9] w-full overflow-hidden" style={{ background: "var(--color-ink-700)" }}>
        {art ? <Img src={art} alt="" decoding="async" className="h-full w-full object-cover" /> : null}
        {on ? (
          <span className="absolute inset-0 grid place-items-center" style={{ background: "color-mix(in srgb, var(--color-brand) 55%, transparent)" }}>
            <svg width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3" aria-hidden><path d="M20 6 9 17l-5-5" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </span>
        ) : null}
        {badge ? <span className="absolute left-2 top-2">{badge}</span> : null}
      </span>
      <span className="block px-3 pb-3 pt-2.5 text-left">
        <span className={"block font-display font-extrabold leading-tight text-white " + (big ? "text-[19px] sm:text-[22px]" : "text-[15px]")} style={{ overflowWrap: "anywhere" }}>{p.title}</span>
        <span className="mt-1 block text-[12.5px] font-semibold" style={{ color: "var(--color-fog-500)" }}>{[p.year, p.contentRating, p.runtime].filter(Boolean).join(" · ")}</span>
        {big && p.reason ? <span className="mt-2 hidden text-[13.5px] sm:block font-medium leading-snug" style={{ color: "var(--color-fog-300)" }}>{p.reason}.</span> : null}
      </span>
    </>
  );
  const cls = "block w-full overflow-hidden rounded-[20px] transition active:scale-[0.98]";
  const style = { background: "var(--color-ink-800)", boxShadow: on ? "0 0 0 3px var(--color-brand-soft)" : "inset 0 0 0 1px rgba(255,255,255,0.09)" };
  return onClick ? <button data-tn aria-pressed={on} onClick={onClick} className={cls} style={style}>{body}</button> : <div className={cls} style={style}>{body}</div>;
}

function Winner({ p, lead, sub, children, onClose }: { p: TonightPick; lead: string; sub?: string; children?: React.ReactNode; onClose: () => void }) {
  return (
    <motion.div initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} transition={{ type: "spring", stiffness: 240, damping: 24 }}>
      <Banner p={p} tall><span className="absolute right-16 top-4"><Stars rating={p.rating} /></span></Banner>
      <div className="relative -mt-10 px-5 sm:px-7">
        <p className="text-[12px] font-extrabold uppercase tracking-[0.1em]" style={{ color: "var(--color-brand-soft)" }}>{lead}</p>
        <h3 className="mt-1 font-display text-[28px] font-extrabold leading-[1.1] text-white sm:text-[34px]" style={{ overflowWrap: "anywhere" }}>{p.title}</h3>
        <p className="mt-1.5 text-[13.5px] font-semibold" style={{ color: "var(--color-fog-500)" }}>{metaOf(p)}</p>
        {sub ? <p className="mt-3 text-[15px] font-bold text-white">{sub}</p> : null}
        {p.reason ? <p className="mt-2 text-[14.5px] font-medium leading-relaxed" style={{ color: "var(--color-fog-300)" }}>{p.reason}.</p> : null}
        <div className="mt-5 flex flex-wrap gap-2.5">
          <PlayLink p={p} className="flex-1 sm:flex-none sm:px-9" />
          {children}
          <button data-tn onClick={onClose} className="min-h-[50px] rounded-2xl px-5 text-[14.5px] font-bold transition active:scale-[0.97]" style={SOFT}>Back to the picks</button>
        </div>
      </div>
    </motion.div>
  );
}

function Spin({ items, onClose }: { items: TonightPick[]; onClose: () => void }) {
  const [i, setI] = useState(0);
  const [done, setDone] = useState(false);
  const [go, setGo] = useState(0);
  const last = useRef(-1);
  useEffect(() => {
    let target = Math.floor(Math.random() * items.length);
    if (target === last.current && items.length > 1) target = (target + 1) % items.length;
    last.current = target;
    setDone(false);
    if (calm()) { setI(target); setDone(true); return; }
    const steps = items.length * 2 + target;                 // twice round, then on to the one
    let n = 0, t = 0;
    const tick = () => {
      n += 1; setI(n % items.length);
      if (n >= steps) { t = window.setTimeout(() => setDone(true), 420); return; }
      t = window.setTimeout(tick, 70 + 330 * Math.pow(n / steps, 3));
    };
    t = window.setTimeout(tick, 120);
    return () => window.clearTimeout(t);
  }, [go, items]);
  const p = items[i];
  if (done) {
    return (
      <Winner p={p} lead="Tonight it’s" onClose={onClose}>
        <button data-tn onClick={() => setGo((g) => g + 1)} className="min-h-[50px] rounded-2xl px-5 text-[14.5px] font-bold transition active:scale-[0.97]" style={SOFT}>Spin again</button>
      </Winner>
    );
  }
  return (
    <div className="px-5 pb-4 pt-16 sm:px-7" aria-live="off">
      <p className="text-center text-[12px] font-extrabold uppercase tracking-[0.1em]" style={{ color: "var(--color-brand-soft)" }}>Picking from the best {items.length}…</p>
      <div className="mx-auto mt-4 max-w-[560px]"><Mini p={p} big /></div>
      <div className="mt-4 flex justify-center gap-1.5">{items.map((x, n) => <span key={x.id} className="h-1.5 w-6 rounded-full transition-colors" style={{ background: n === i ? "var(--color-brand-soft)" : "rgba(255,255,255,0.14)" }} />)}</div>
    </div>
  );
}

function Vote({ items, people, onClose }: { items: TonightPick[]; people: Who[]; onClose: () => void }) {
  const [turn, setTurn] = useState(0);
  const [ready, setReady] = useState(false);              // the phone has been handed over
  const [votes, setVotes] = useState<Record<string, string[]>>({});
  const [mine, setMine] = useState<string[]>([]);
  const p = people[turn];
  const finished = turn >= people.length;

  const tally = useMemo(() => items
    .map((it, order) => ({ it, order, by: people.filter((w) => (votes[w.id] ?? []).includes(it.id)) }))
    .sort((a, b) => b.by.length - a.by.length || a.order - b.order), [items, people, votes]);

  if (finished) {
    const top = tally[0];
    if (!top.by.length) {
      return (
        <div className="px-5 pb-4 pt-16 text-center sm:px-7">
          <h3 className="font-display text-[24px] font-extrabold text-white">Nobody ticked anything</h3>
          <p className="mt-2 text-[15px]" style={{ color: "var(--color-fog-300)" }}>Tough crowd. Change the mood or the time and try another eight.</p>
          <button data-tn onClick={onClose} className="mt-6 min-h-[50px] rounded-2xl px-6 text-[14.5px] font-bold" style={SOFT}>Back to the picks</button>
        </div>
      );
    }
    const all = top.by.length === people.length;
    const rest = tally.slice(1).filter((t) => t.by.length > 0).slice(0, 4);
    return (
      <div>
        <Winner p={top.it} lead={all ? "Everyone said yes" : "The most votes"} onClose={onClose}
          sub={all ? `All ${people.length} of you ticked this one.` : `${top.by.length} of ${people.length} ticked this one.`} />
        {rest.length ? (
          <div className="px-5 pt-7 sm:px-7">
            <h4 className="text-[12px] font-extrabold uppercase tracking-[0.1em]" style={{ color: "var(--color-fog-500)" }}>The runners-up</h4>
            <ul className="mt-3 grid gap-2">
              {rest.map(({ it, by }) => (
                <li key={it.id} className="flex min-h-[58px] items-center gap-3 rounded-2xl px-3.5 py-2" style={{ background: "rgba(255,255,255,0.045)", boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.07)" }}>
                  <span className="min-w-0 flex-1 text-[14.5px] font-bold leading-snug text-white" style={{ overflowWrap: "anywhere" }}>{it.title}</span>
                  <span className="flex shrink-0 -space-x-1.5">{by.map((w) => <Dot key={w.id} color={w.color} name={w.name} />)}</span>
                  <span className="w-12 shrink-0 text-right text-[13px] font-bold tabular-nums" style={{ color: "var(--color-fog-300)" }}>{by.length} of {people.length}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    );
  }

  if (!ready) {
    return (
      <div className="grid place-items-center px-5 pb-6 pt-16 text-center sm:px-7">
        <Dot color={p.color} name={p.name} size={84} />
        <p className="mt-5 text-[12px] font-extrabold uppercase tracking-[0.1em]" style={{ color: "var(--color-brand-soft)" }}>Voter {turn + 1} of {people.length}</p>
        <h3 className="mt-1 font-display text-[28px] font-extrabold leading-tight text-white">{turn === 0 ? `${p.name} goes first` : `Pass it to ${p.name}`}</h3>
        <p className="mt-2 max-w-[38ch] text-[15px] leading-relaxed" style={{ color: "var(--color-fog-300)" }}>Tick everything you’d happily watch tonight. Nobody sees your ticks until the end.</p>
        <button data-tn onClick={() => { setMine([]); setReady(true); }} className="mt-6 min-h-[52px] rounded-2xl px-8 text-[15px] font-extrabold text-white transition active:scale-[0.97]" style={{ background: "var(--color-brand)" }}>I’m {p.name} — show me</button>
      </div>
    );
  }
  const done = () => { setVotes((v) => ({ ...v, [p.id]: mine })); setReady(false); setTurn((t) => t + 1); };
  return (
    <div className="px-5 pt-5 sm:px-7">
      <div className="flex items-center gap-3 pr-12">
        <Dot color={p.color} name={p.name} size={36} />
        <h3 className="font-display text-[20px] font-extrabold leading-tight text-white">{p.name}, what would you watch?</h3>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {items.map((it) => <Mini key={it.id} p={it} on={mine.includes(it.id)} onClick={() => setMine((m) => (m.includes(it.id) ? m.filter((x) => x !== it.id) : [...m, it.id]))} />)}
      </div>
      <div className="sticky bottom-0 -mx-5 mt-4 flex items-center justify-between gap-3 px-5 py-3 sm:-mx-7 sm:px-7" style={{ background: "linear-gradient(180deg, rgba(16,16,23,0), rgb(16,16,23) 34%)" }}>
        <span className="text-[13.5px] font-bold tabular-nums" style={{ color: "var(--color-fog-300)" }}>{mine.length} ticked</span>
        <button data-tn onClick={done} className="min-h-[50px] rounded-2xl px-7 text-[15px] font-extrabold text-white transition active:scale-[0.97]" style={{ background: "var(--color-brand)" }}>
          {turn + 1 < people.length ? `Done — pass to ${people[turn + 1].name}` : "Done — show the winner"}
        </button>
      </div>
    </div>
  );
}

function Duel({ items, people, onClose }: { items: TonightPick[]; people: Who[]; onClose: () => void }) {
  // Best against least-best first, so the two strongest can only meet at the end.
  const first = useMemo(() => {
    const n = items.length >= 8 ? 8 : items.length >= 4 ? 4 : 2;
    const top = items.slice(0, n), out: TonightPick[] = [];
    for (let i = 0; i < n / 2; i++) out.push(top[i], top[n - 1 - i]);
    return out;
  }, [items]);
  const [field, setField] = useState(first);
  const [won, setWon] = useState<TonightPick[]>([]);
  const [match, setMatch] = useState(0);
  const [count, setCount] = useState(0);                  // matches played, for whose turn it is
  const [beaten, setBeaten] = useState<TonightPick | null>(null);
  const rounds = Math.log2(first.length), round = rounds - Math.log2(field.length) + 1;

  if (field.length === 1) {
    return <Winner p={field[0]} lead="Last one standing" sub={beaten ? `It beat ${beaten.title} in the final.` : undefined} onClose={onClose} />;
  }
  const a = field[match * 2], b = field[match * 2 + 1];
  const chooser = people.length > 1 ? people[count % people.length] : null;
  const choose = (w: TonightPick, l: TonightPick) => {
    const next = [...won, w];
    setCount((c) => c + 1);
    if (next.length === field.length / 2) { setBeaten(l); setField(next); setWon([]); setMatch(0); }
    else { setWon(next); setMatch((m) => m + 1); }
  };
  return (
    <div className="px-5 pb-2 pt-5 sm:px-7">
      <div className="pr-12">
        <p className="text-[12px] font-extrabold uppercase tracking-[0.1em]" style={{ color: "var(--color-brand-soft)" }}>
          {field.length === 2 ? "The final" : `Round ${round} of ${rounds} · match ${match + 1} of ${field.length / 2}`}
        </p>
        <h3 className="mt-1 flex flex-wrap items-center gap-2.5 font-display text-[22px] font-extrabold leading-tight text-white">
          {chooser ? <><Dot color={chooser.color} name={chooser.name} size={30} />{chooser.name} chooses</> : "Which would you rather watch?"}
        </h3>
      </div>
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={a.id + b.id} className="mt-4 grid items-start gap-3 sm:grid-cols-[1fr_auto_1fr] sm:gap-4"
          initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} transition={{ duration: calm() ? 0 : 0.2 }}>
          <Mini p={a} big onClick={() => choose(a, b)} />
          <span className="self-center text-center font-display text-[15px] font-extrabold" style={{ color: "var(--color-fog-500)" }}>or</span>
          <Mini p={b} big onClick={() => choose(b, a)} />
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

export default function Decide({ game, ask, onClose }: { game: Game; ask: TonightAsk; onClose: () => void }) {
  const [pool, setPool] = useState<TonightPool | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    api.tonightPool({ ...ask, n: 8 }).then((r) => { if (live) setPool(r); }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const items = pool?.items ?? [];
  return (
    <Sheet title={TITLE[game]} onClose={onClose} wide bare>
      {failed ? (
        <p className="px-6 pb-8 pt-16 text-center text-[15px] font-semibold" style={{ color: "var(--color-fog-300)" }}>Couldn’t reach the library just now.</p>
      ) : !pool ? (
        <div className="px-5 pb-6 pt-16 sm:px-7"><div className="skeleton mx-auto aspect-[16/9] w-full max-w-[560px] rounded-[20px]" /></div>
      ) : items.length < 2 ? (
        <div className="px-6 pb-8 pt-16 text-center">
          <h3 className="font-display text-[22px] font-extrabold text-white">Not enough to choose between</h3>
          <p className="mt-2 text-[15px]" style={{ color: "var(--color-fog-300)" }}>Only {items.length === 1 ? "one thing fits" : "nothing fits"} tonight’s choices. Loosen the time, the mood or the filters and try again.</p>
        </div>
      ) : game === "spin" ? <Spin items={items} onClose={onClose} />
        : game === "vote" ? <Vote items={items} people={pool.people} onClose={onClose} />
        : <Duel items={items} people={pool.people} onClose={onClose} />}
    </Sheet>
  );
}
