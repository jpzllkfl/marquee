import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import { api } from "../lib/api";
import type { TonightAsk, TonightPick, TonightResult, TonightSetup, TonightTry } from "../lib/api";
import Img from "../components/Img";
import { artOf, Banner, Face, Menu, metaOf, Panel, PlayLink, SCRIM, Sheet, SOFT, Stars, useArrowFocus } from "./tonight/kit";
import Choices, { PLAIN, summary, timeLabel } from "./tonight/Choices";
import type { Choice } from "./tonight/Choices";
import Tastes from "./tonight/Tastes";
import Decide from "./tonight/Decide";
import type { Game } from "./tonight/Decide";

/* "What should we watch tonight?" — say who is on the couch, how long you have and what you
   feel like; get three picks everyone there is allowed to see and has said they like, then
   rows of further choices, and three ways to settle it if nobody can decide. All of the
   choosing happens on the server (server/tonight.py); this page only asks and shows. */

/* The server gives every true thing about a pick; the card shows the two that are not already
   in the line above it (the rating and the running time are). */
const why = (reason: string) => {
  const bits = reason.split("; ").filter((b) => !/^rated |\bfit \(|^\d+h( \d+m)?$|^\d+m$/i.test(b)).slice(0, 2);
  const t = bits.join("; ");
  return t ? t.charAt(0).toUpperCase() + t.slice(1) + "." : "";
};
const newSeed = () => Math.random().toString(36).slice(2, 10);

type Kept = { sel: string[]; minutes: string; mood: string; kind: string; cats: string[]; era: string; minRating: string; source: string; seed?: string; occasion: string };
const KEY = "mgx_tonight";
function kept(): Partial<Kept> {
  try { return JSON.parse(sessionStorage.getItem(KEY) || "{}") as Partial<Kept>; } catch { return {}; }
}

function PickCard({ p, busy, inList, onSkip, onLook, onNever, onList }: {
  p: TonightPick; busy: boolean; inList: boolean; onSkip: () => void; onLook: () => void; onNever: () => void; onList: () => void;
}) {
  const art = artOf(p);
  return (
    <article className="flex h-full flex-col overflow-hidden rounded-[26px]"
      style={{ background: "var(--color-ink-800)", boxShadow: "0 22px 60px rgba(7,7,10,0.45), inset 0 0 0 1px rgba(255,255,255,0.08)" }}>
      <button onClick={onLook} tabIndex={-1} aria-label={`More about ${p.title}`} className="relative block aspect-[16/9] w-full overflow-hidden" style={{ background: "var(--color-ink-700)" }}>
        {art ? <Img src={art} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" /> : null}
        <div className="absolute inset-0" style={{ background: `linear-gradient(180deg, rgba(${SCRIM},0.10) 0%, rgba(${SCRIM},0) 38%, rgba(22,22,31,0.72) 82%, rgb(22,22,31) 100%)` }} />
        {p.label ? (
          <span className="absolute left-3.5 top-3.5 rounded-full px-3 py-1.5 text-[11.5px] font-extrabold uppercase tracking-[0.07em] text-white backdrop-blur-md"
            style={{ background: "rgba(22,22,31,0.62)", boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.18)" }}>{p.label}</span>
        ) : null}
        <span className="absolute right-3.5 top-3.5"><Stars rating={p.rating} /></span>
      </button>
      <div className="relative -mt-7 flex flex-1 flex-col px-4 pb-4 sm:px-5 sm:pb-5">
        <h3 className="font-display text-[22px] font-extrabold leading-[1.15] text-white sm:text-[24px]" style={{ overflowWrap: "anywhere" }}>{p.title}</h3>
        {metaOf(p) ? <p className="mt-1.5 text-[13px] font-semibold" style={{ color: "var(--color-fog-500)" }}>{metaOf(p)}</p> : null}
        <p className="mt-3 flex-1 text-[14.5px] font-medium leading-relaxed" style={{ color: "var(--color-fog-300)" }}>{why(p.reason)}</p>
        <div className="mt-4 flex gap-2.5">
          <PlayLink p={p} className="min-w-0 flex-1" />
          <button data-tn onClick={onSkip} disabled={busy}
            className="min-h-[50px] rounded-2xl px-4 text-[14.5px] font-bold transition active:scale-[0.97] disabled:opacity-50" style={SOFT}>
            {busy ? "Swapping…" : "Not tonight"}
          </button>
          <Menu small label={`More for ${p.title}`} align="right"
            icon={<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden><circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" /></svg>}
            items={[
              { id: "look", label: "What’s it about?", onPick: onLook },
              { id: "list", label: inList ? "Remove from My List" : "Save to My List", hint: inList ? undefined : "For another night", onPick: onList },
              { id: "never", label: "Never suggest this", hint: "Hides it from tonight’s couch for good", onPick: onNever },
            ]} />
        </div>
      </div>
    </article>
  );
}

function ShelfCard({ p, onLook }: { p: TonightPick; onLook: () => void }) {
  const art = artOf(p);
  return (
    <button data-tn onClick={onLook} className="group w-[210px] shrink-0 snap-start text-left sm:w-[264px]">
      <span className="relative block aspect-[16/9] w-full overflow-hidden rounded-[16px] transition group-hover:brightness-110 group-focus-visible:brightness-110"
        style={{ background: "var(--color-ink-700)", boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.08)" }}>
        {art ? <Img src={art} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" /> : null}
      </span>
      <span className="mt-2 block text-[14.5px] font-bold leading-snug text-white" style={{ overflowWrap: "anywhere" }}>{p.title}</span>
      <span className="mt-0.5 block text-[12.5px] font-semibold tabular-nums" style={{ color: "var(--color-fog-500)" }}>{[p.year, p.why].filter(Boolean).join(" · ")}</span>
    </button>
  );
}

/* A closer look at one title without leaving the page. */
function Look({ p, inList, onClose, onList, onNever }: { p: TonightPick; inList: boolean; onClose: () => void; onList: () => void; onNever: () => void }) {
  return (
    <Sheet title={p.title} onClose={onClose} bare>
      <Banner p={p} tall><span className="absolute right-16 top-4"><Stars rating={p.rating} /></span></Banner>
      <div className="relative -mt-9 px-5 sm:px-7">
        <h3 className="font-display text-[26px] font-extrabold leading-[1.12] text-white sm:text-[30px]" style={{ overflowWrap: "anywhere" }}>{p.title}</h3>
        <p className="mt-1.5 text-[13.5px] font-semibold" style={{ color: "var(--color-fog-500)" }}>{metaOf(p)}</p>
        {why(p.reason) ? <p className="mt-3 text-[14.5px] font-bold leading-relaxed text-white">{why(p.reason)}</p> : null}
        {p.tagline ? <p className="mt-3 text-[14.5px] italic" style={{ color: "var(--color-fog-300)" }}>{p.tagline}</p> : null}
        {p.summary ? <p className="mt-2 text-[14.5px] leading-relaxed" style={{ color: "var(--color-fog-300)" }}>{p.summary}{p.summary.length >= 360 ? "…" : ""}</p> : null}
        <div className="mt-5 flex flex-wrap gap-2.5">
          <PlayLink p={p} className="flex-1 sm:flex-none sm:px-9" />
          <button data-tn onClick={onList} className="min-h-[50px] rounded-2xl px-5 text-[14.5px] font-bold transition active:scale-[0.97]" style={SOFT}>{inList ? "On My List ✓" : "Save to My List"}</button>
          <Link data-tn to={`/title/${p.id}`} className="flex min-h-[50px] items-center rounded-2xl px-5 text-[14.5px] font-bold transition active:scale-[0.97]" style={SOFT}>Full details and trailer</Link>
          <button data-tn onClick={onNever} className="min-h-[50px] rounded-2xl px-5 text-[14.5px] font-bold transition active:scale-[0.97]" style={{ ...SOFT, color: "var(--color-fog-300)" }}>Never suggest this</button>
        </div>
      </div>
    </Sheet>
  );
}

export default function Tonight() {
  const root = useRef<HTMLDivElement>(null);
  const qc = useQueryClient();
  const setupQ = useQuery({ queryKey: ["tonight-people"], queryFn: api.tonightPeople, staleTime: 60_000 });
  const setup: TonightSetup | undefined = setupQ.data;
  const everyone = useMemo(() => setup?.people ?? [], [setup]);
  const household = everyone.filter((p) => !p.member), members = everyone.filter((p) => p.member);
  const listQ = useQuery({ queryKey: ["watchlist"], queryFn: api.watchlist, staleTime: 30_000 });
  const [listed, setListed] = useState<Record<string, boolean>>({});
  const inList = (id: string) => listed[id] ?? !!listQ.data?.items.some((i) => String(i.id) === id);

  const was = useMemo(kept, []);
  const [sel, setSel] = useState<string[] | null>(was.sel ?? null);          // null until the list arrives
  const [minutes, setMinutes] = useState(was.minutes ?? "120");
  const [mood, setMood] = useState(was.mood ?? "anything");
  const [kind, setKind] = useState(was.kind ?? "either");
  const [cats, setCats] = useState<string[]>(was.cats ?? []);
  const [era, setEra] = useState(was.era ?? "any");
  const [minRating, setMinRating] = useState(was.minRating ?? "0");
  const [source, setSource] = useState(was.source ?? "new");
  const [seed, setSeed] = useState<string | undefined>(was.seed);             // undefined = tonight's own seed
  const [occasion, setOccasion] = useState(was.occasion ?? "custom");
  const [again, setAgain] = useState(0);                                      // ask again (likes changed)

  const [showMembers, setShowMembers] = useState(false);
  const [res, setRes] = useState<TonightResult | null>(null);
  const [picks, setPicks] = useState<TonightPick[]>([]);
  const [gone, setGone] = useState<string[]>([]);                             // hidden from the rows this visit
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [swapping, setSwapping] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; undo?: () => void } | null>(null);
  const [look, setLook] = useState<TonightPick | null>(null);
  const [tastes, setTastes] = useState(false);
  const [game, setGame] = useState<Game | null>(null);
  const [choosing, setChoosing] = useState(false);                            // the one panel of choices is open
  const skipped = useRef<string[]>([]);
  useArrowFocus(root, !look && !tastes && !game && !choosing);

  // Start with whoever is holding the remote; drop anyone remembered who is no longer offered.
  useEffect(() => {
    if (!everyone.length) return;
    if (sel === null) {
      const me = everyone.find((p) => p.me);
      setSel(me ? [me.id] : everyone.length === 1 ? [everyone[0].id] : []);
    } else if (sel.some((id) => !everyone.some((p) => p.id === id))) setSel(sel.filter((id) => everyone.some((p) => p.id === id)));
  }, [everyone, sel]);

  const chosen = useMemo(() => sel ?? [], [sel]);
  const ask: TonightAsk = useMemo(
    () => ({ people: chosen, minutes: Number(minutes), mood, kind, seed, genres: cats, era, minRating: Number(minRating), source }),
    [chosen, minutes, mood, kind, seed, cats, era, minRating, source]);

  useEffect(() => {
    if (sel === null) return;
    try { sessionStorage.setItem(KEY, JSON.stringify({ sel, minutes, mood, kind, cats, era, minRating, source, seed, occasion } satisfies Kept)); } catch { /* private window */ }
  }, [sel, minutes, mood, kind, cats, era, minRating, source, seed, occasion]);

  // Ask again whenever the question changes (a beat after the last tap, so picking four
  // people is one request, not four).
  useEffect(() => {
    if (!ask.people.length) { setRes(null); setPicks([]); return; }
    let live = true;
    setLoading(true); setFailed(false); setNote(null);
    const t = window.setTimeout(() => {
      api.tonightPick(ask)
        .then((r) => { if (!live) return; if (!r || !Array.isArray(r.picks)) throw new Error("bad"); skipped.current = []; setGone([]); setRes(r); setPicks(r.picks); })
        .catch(() => { if (live) { setFailed(true); setRes(null); setPicks([]); } })
        .finally(() => { if (live) setLoading(false); });
    }, 320);
    return () => { live = false; window.clearTimeout(t); };
  }, [ask, again]);

  const toggle = (id: string) => { setSel((s) => { const c = s ?? []; return c.includes(id) ? c.filter((x) => x !== id) : [...c, id]; }); setOccasion("custom"); };
  const clearFine = () => { setCats([]); setEra("any"); setMinRating("0"); };
  const choice: Choice = { occasion, minutes, mood, kind, cats, era, minRating, source };
  const apply = (c: Choice) => {
    setOccasion(c.occasion); setMinutes(c.minutes); setMood(c.mood); setKind(c.kind); setCats(c.cats); setEra(c.era); setMinRating(c.minRating); setSource(c.source);
    if (c.people) { setSel(c.people.filter((id) => everyone.some((e) => e.id === id))); setSeed(undefined); }
  };
  const saveEvening = async (label: string, c: Choice): Promise<string | null> => {
    try {
      const r = await api.tonightOccasion({ people: c.people ?? chosen, minutes: Number(c.minutes), mood: c.mood, kind: c.kind, genres: c.cats, era: c.era, minRating: Number(c.minRating), source: c.source, label });
      if (!r.ok) return r.error || "Couldn’t save that.";
      await qc.invalidateQueries({ queryKey: ["tonight-people"] });
      apply({ ...c, occasion: r.id ?? "custom" });
      setNote({ text: `Saved “${label}”.` });
      return null;
    } catch { return "Couldn’t save that — try again."; }
  };
  const removeEvening = async (o: { id: string; label: string }) => {
    try { await api.tonightOccasion({ delete: o.id }); setOccasion("custom"); await qc.invalidateQueries({ queryKey: ["tonight-people"] }); setNote({ text: `Removed “${o.label}”.` }); }
    catch { setNote({ text: "Couldn’t remove that — try again." }); }
  };
  const isPlain = occasion === "custom" && summary({ ...choice, occasion: "custom" }) === summary({ occasion: "custom", ...PLAIN });

  const names = everyone.filter((p) => chosen.includes(p.id)).map((p) => p.name);
  const forWhom = names.length <= 1 ? names[0] ?? "" : names.slice(0, -1).join(", ") + " and " + names[names.length - 1];

  const skip = useCallback(async (p: TonightPick) => {
    if (swapping) return;
    setSwapping(p.id); setNote(null);
    try {
      const keep = picks.filter((x) => x.id !== p.id).map((x) => x.id);
      const r = await api.tonightSkip({ ...ask, seed: res?.seed ?? ask.seed, id: p.id, keep, exclude: skipped.current });
      skipped.current = [...skipped.current, p.id];
      if (r.pick) setPicks((cur) => cur.map((x) => (x.id === p.id ? r.pick! : x)));
      else { setPicks((cur) => cur.filter((x) => x.id !== p.id)); setNote({ text: "That was the last thing that fits — try a longer evening or a different mood." }); }
    } catch { setNote({ text: "Couldn’t swap that one — try again." }); }
    setSwapping(null);
  }, [ask, picks, res, swapping]);

  const never = useCallback(async (p: TonightPick) => {
    setLook(null); setNote(null);
    const main = picks.some((x) => x.id === p.id);
    try {
      const keep = picks.filter((x) => x.id !== p.id).map((x) => x.id);
      const r = await api.tonightNever({ ...ask, seed: res?.seed ?? ask.seed, id: p.id, title: p.title, keep, exclude: skipped.current, noReplace: !main });
      skipped.current = [...skipped.current, p.id];
      if (main) setPicks((cur) => (r.pick ? cur.map((x) => (x.id === p.id ? r.pick! : x)) : cur.filter((x) => x.id !== p.id)));
      else setGone((g) => [...g, p.id]);
      setNote({
        text: `${p.title} won’t be suggested to ${forWhom} again.`,
        undo: () => { api.tonightNever({ ...ask, id: p.id, undo: true }).then(() => { setGone((g) => g.filter((x) => x !== p.id)); setNote({ text: `${p.title} is back in the running.` }); }).catch(() => setNote({ text: "Couldn’t undo that — try again." })); },
      });
    } catch { setNote({ text: "Couldn’t hide that one — try again." }); }
  }, [ask, picks, res, forWhom]);

  const list = useCallback((p: TonightPick) => {
    const add = !inList(p.id);
    setListed((l) => ({ ...l, [p.id]: add }));
    api.watchlistSet(p.id, add).then(() => { qc.invalidateQueries({ queryKey: ["watchlist"] }); setNote({ text: add ? `${p.title} is on My List.` : `${p.title} is off My List.` }); })
      .catch(() => { setListed((l) => ({ ...l, [p.id]: !add })); setNote({ text: "Couldn’t change My List — try again." }); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listed, listQ.data, qc]);

  const applyTry = (t: TonightTry) => {
    if (t.clear) clearFine();
    if (t.minutes != null) setMinutes(String(t.minutes));
    if (t.mood) setMood(t.mood);
    if (t.kind) setKind(t.kind);
    if (t.source) setSource(t.source);
    setOccasion("custom");
  };
  const tryLabel = (t: TonightTry) =>
    t.clear && t.minutes == null ? "Clear the filters" : t.clear ? "Start over"
      : t.minutes != null ? `Try ${timeLabel(String(t.minutes)).toLowerCase()}`
        : t.source ? "Allow rewatches" : t.kind ? "Try films or series" : "Try anything";

  const shelves = (res?.shelves ?? []).map((s) => ({ ...s, items: s.items.filter((i) => !gone.includes(i.id) && !picks.some((p) => p.id === i.id)) })).filter((s) => s.items.length >= 2);
  return (
    <div ref={root} className="min-h-screen pb-[calc(env(safe-area-inset-bottom)+7rem)] pt-[calc(env(safe-area-inset-top)+5.5rem)]"
      style={{ background: "radial-gradient(1200px 520px at 50% -8%, color-mix(in srgb, var(--color-brand) 16%, transparent), transparent 70%)" }}>
      <div className="page-wide px-4 sm:px-8">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <div className="min-w-0">
            <h1 className="font-display text-[28px] font-extrabold leading-tight tracking-tight sm:text-4xl">What should we watch tonight?</h1>
          </div>
          {setup ? (
            <button data-tn onClick={() => setTastes(true)} className="flex min-h-[44px] items-center gap-2 rounded-full px-4 text-[13.5px] font-extrabold transition active:scale-[0.97]" style={SOFT}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden><path d="M12 20.5s-7.5-4.4-7.5-10A4.3 4.3 0 0 1 12 7.6a4.3 4.3 0 0 1 7.5 2.9c0 5.6-7.5 10-7.5 10z" strokeLinejoin="round" /></svg>
              What we like
            </button>
          ) : null}
        </div>

        {/* 1 — which evening, and who */}
        <section className="mt-7" aria-label="Who is watching">
          <h2 className="text-[12px] font-extrabold uppercase tracking-[0.1em]" style={{ color: "var(--color-fog-500)" }}>Who’s watching</h2>
          {setupQ.isLoading ? (
            <div className="mt-3 flex gap-3">{Array.from({ length: 4 }).map((_, i) => <div key={i} className="skeleton h-[72px] w-[72px] rounded-[22px] sm:h-[88px] sm:w-[88px]" />)}</div>
          ) : (
            <div className="mt-3 flex flex-wrap gap-x-1 gap-y-4 sm:gap-x-3" role="group">
              {household.map((p) => <Face key={p.id} p={p} on={chosen.includes(p.id)} toggle={() => toggle(p.id)} />)}
              {household.length && members.length ? (
                <button data-tn onClick={() => setShowMembers((v) => !v)} aria-expanded={showMembers}
                  className="flex w-[84px] shrink-0 flex-col items-center gap-2 rounded-2xl py-1 transition active:scale-[0.96] sm:w-[104px]">
                  <span className="grid h-[72px] w-[72px] place-items-center rounded-[22px] text-[22px] font-bold sm:h-[88px] sm:w-[88px]"
                    style={{ background: "rgba(255,255,255,0.06)", color: "var(--color-fog-300)", boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.1)" }}>{showMembers ? "–" : "+"}</span>
                  <span className="text-center text-[13.5px] font-bold leading-tight" style={{ color: "var(--color-fog-500)" }}>{showMembers ? "Fewer" : "Guests"}</span>
                </button>
              ) : null}
              {(showMembers || !household.length ? members : members.filter((m) => chosen.includes(m.id))).map((p) => <Face key={p.id} p={p} on={chosen.includes(p.id)} toggle={() => toggle(p.id)} />)}
            </div>
          )}
        </section>

        {/* 2 — every choice lives behind this one button */}
        <section className="mt-6" aria-label="Tonight’s choices">
          <button data-tn onClick={() => setChoosing(true)} disabled={!setup} aria-haspopup="dialog"
            className="flex min-h-[56px] w-full max-w-[460px] items-center justify-between gap-3 rounded-2xl px-4 py-2 text-left transition active:scale-[0.98] disabled:opacity-60"
            style={{
              background: isPlain ? "rgba(255,255,255,0.06)" : "color-mix(in srgb, var(--color-brand) 22%, rgba(255,255,255,0.05))",
              boxShadow: isPlain ? "inset 0 0 0 1px rgba(255,255,255,0.08)" : "inset 0 0 0 1px color-mix(in srgb, var(--color-brand-soft) 45%, transparent)",
            }}>
            <span className="min-w-0">
              <span className="block text-[10.5px] font-bold uppercase tracking-[0.08em]" style={{ color: "var(--color-fog-500)" }}>Tonight’s choices</span>
              <span className="block text-[15px] font-bold leading-snug text-white">{summary(choice, setup)}</span>
            </span>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--color-fog-300)" strokeWidth="2.2" className="shrink-0" aria-hidden><path d="M4 7h10M18 7h2M4 17h2M10 17h10" strokeLinecap="round" /><circle cx="16" cy="7" r="2" /><circle cx="8" cy="17" r="2" /></svg>
          </button>
        </section>

        {/* 3 — the three */}
        <section className="mt-8" aria-live="polite">
          {chosen.length ? (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <p className="min-w-0 text-[15px] font-bold text-white">
                {res?.family ? "Family-safe picks for " : "For "}{forWhom}
              </p>
              <div className="flex flex-wrap gap-2">
                <button data-tn onClick={() => setSeed(newSeed())} disabled={loading} className="flex min-h-[44px] items-center gap-2 rounded-full px-4 text-[13.5px] font-extrabold transition active:scale-[0.97] disabled:opacity-60" style={SOFT}>
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden><path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  Shuffle
                </button>
                {picks.length ? (
                  <Menu primary label="Can’t decide?" align="right" items={[
                    { id: "spin", label: "Pick for us", hint: "Marquee chooses one of the best eight", onPick: () => setGame("spin") },
                    { id: "vote", label: "Everyone votes", hint: "Pass the phone round; most ticks wins", onPick: () => setGame("vote"), off: chosen.length < 2 },
                    { id: "duel", label: "Head to head", hint: "Two at a time until one is left", onPick: () => setGame("duel") },
                  ]} />
                ) : null}
              </div>
            </div>
          ) : null}

          {!chosen.length && !setupQ.isLoading ? (
            <Panel>Tap who’s watching.</Panel>
          ) : loading && !picks.length ? (
            <div className="grid gap-4 lg:grid-cols-3 lg:gap-5">{Array.from({ length: 3 }).map((_, i) => <div key={i} className="skeleton h-[420px] rounded-[26px]" />)}</div>
          ) : failed ? (
            <Panel>Couldn’t reach the library just now. <button data-tn className="ml-1 font-extrabold text-white underline" onClick={() => setAgain((n) => n + 1)}>Try again</button></Panel>
          ) : picks.length ? (
            <div className={"grid gap-4 transition-opacity duration-200 lg:grid-cols-3 lg:gap-5 " + (loading ? "opacity-50" : "opacity-100")}>
              {picks.map((p, i) => (
                <div key={i} className="relative min-w-0">
                  <AnimatePresence mode="popLayout" initial={false}>
                    <motion.div key={p.id} className="h-full"
                      initial={{ opacity: 0, y: 26, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, x: 60, scale: 0.94 }}
                      transition={{ type: "spring", stiffness: 260, damping: 26 }}>
                      <PickCard p={p} busy={swapping === p.id} inList={inList(p.id)} onSkip={() => skip(p)} onLook={() => setLook(p)} onNever={() => never(p)} onList={() => list(p)} />
                    </motion.div>
                  </AnimatePresence>
                </div>
              ))}
            </div>
          ) : res?.empty ? (
            <Panel>
              <span className="block">{res.empty.message}{/[.!?]$/.test(res.empty.message) ? "" : "."}</span>
              {res.empty.try ? (
                <button data-tn onClick={() => applyTry(res.empty!.try!)} className="mt-4 min-h-[48px] rounded-full px-6 text-[14.5px] font-extrabold text-white transition active:scale-[0.97]" style={{ background: "var(--color-brand)" }}>
                  {tryLabel(res.empty.try)}
                </button>
              ) : null}
            </Panel>
          ) : null}
          {note ? (
            <p className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-[14px] font-semibold" style={{ color: "var(--color-fog-300)" }}>
              {note.text}
              {note.undo ? <button data-tn onClick={note.undo} className="font-extrabold text-white underline decoration-white/40 underline-offset-4">Undo</button> : null}
            </p>
          ) : null}
        </section>
      </div>

      {/* 4 — more to choose from */}
      {picks.length && shelves.length ? (
        <div className={"mt-10 transition-opacity duration-200 " + (loading ? "opacity-50" : "opacity-100")}>
          <div className="page-wide px-4 sm:px-8">
            <h2 className="font-display text-[22px] font-extrabold leading-tight text-white sm:text-[26px]">More to choose from</h2>
          </div>
          {shelves.map((s) => (
            <section key={s.id} className="mt-6" aria-label={s.title}>
              <div className="page-wide px-4 sm:px-8">
                <h3 className="text-[17px] font-extrabold leading-snug text-white">{s.title}</h3>
                {s.note ? <p className="mt-0.5 text-[13px] font-medium" style={{ color: "var(--color-fog-500)" }}>{s.note}</p> : null}
              </div>
              <div className="page-wide">
                <div className="rail mt-3 flex snap-x gap-3 overflow-x-auto scroll-px-4 px-4 pb-2 sm:scroll-px-8 sm:px-8">
                  {s.items.map((it) => <ShelfCard key={it.id} p={it} onLook={() => setLook(it)} />)}
                </div>
              </div>
            </section>
          ))}
        </div>
      ) : null}

      <AnimatePresence>
        {choosing && setup ? <Choices key="choices" setup={setup} value={choice} onApply={apply} onSave={saveEvening} onRemove={removeEvening} onClose={() => setChoosing(false)} /> : null}
        {look ? <Look key="look" p={look} inList={inList(look.id)} onClose={() => setLook(null)} onList={() => list(look)} onNever={() => never(look)} /> : null}
        {tastes && setup ? <Tastes key="tastes" setup={setup} start={chosen.length === 1 ? chosen[0] : undefined} onClose={() => setTastes(false)}
          onChanged={() => { qc.invalidateQueries({ queryKey: ["tonight-people"] }); setAgain((n) => n + 1); }} /> : null}
        {game ? <Decide key={"game-" + game} game={game} ask={{ ...ask, seed: res?.seed ?? ask.seed, exclude: skipped.current }} onClose={() => setGame(null)} /> : null}
      </AnimatePresence>
    </div>
  );
}
