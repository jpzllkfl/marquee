import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import type { BrowseCard } from "../lib/api";
import Img from "./Img";
import { useWant, WANT_LABEL } from "../lib/want";

/* The request page for a title Marquee doesn't have.

   Everything you need to decide lives on one sheet — the artwork, what it is, who's in it,
   where it streams, and for a series which seasons you're missing — so asking for something
   is one considered tap rather than a blind "+". A title you already own says so and offers
   the way in instead of offering it twice. */

type Season = { n: number; name: string; eps: number; year: string; owned?: boolean };

export default function RequestSheet({ card, onClose }: { card: BrowseCard; onClose: () => void }) {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ["discover-title", card.tmdb, card.type],
    queryFn: () => api.discoverTitle(card.tmdb, card.type),
    staleTime: 300_000,
  });
  const [picked, setPicked] = useState<number[]>([]);
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  useEffect(() => {                                   // Esc closes, like every other sheet
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k);
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", k); document.body.style.overflow = ""; };
  }, [onClose]);

  const d = data || {};
  const seasons: Season[] = (d.seasons || []) as Season[];
  const missing = seasons.filter((s) => !s.owned);
  const req = d.request as { status: string; by: string; ago?: string } | null | undefined;
  const owned = !!d.owned;
  // a film already wanted by Radarr, or a show Sonarr has, even if nobody asked in Marquee
  const want0 = useWant(card.tmdb, card.type, !owned);
  const want = want0 && !(card.type === "tv" && want0 === "have") ? want0 : undefined;

  async function send() {
    setSending(true);
    const r = await api.requestCreate(card.tmdb, card.type,
      card.type === "tv" ? (picked.length ? picked : missing.map((s) => s.n)) : undefined);
    setSending(false);
    setResult(r.ok ? (r.status === "available" ? "Already in your library."
      : r.status === "pending" ? "Asked for — waiting to be approved."
      : "On the way.") : (r.error || "Couldn't send that."));
    qc.invalidateQueries({ queryKey: ["requests"] });
    qc.invalidateQueries({ queryKey: ["studio-requests"] });
    qc.invalidateQueries({ queryKey: ["discover-title", card.tmdb, card.type] });
    qc.invalidateQueries({ queryKey: ["browse"] });
    qc.invalidateQueries({ queryKey: ["want"] });
  }

  const backdrop = d.backdrop || card.backdrop;
  return (
    <div className="fixed inset-0 z-[80] overflow-y-auto overscroll-contain" style={{ background: "rgba(4,4,8,0.82)", backdropFilter: "blur(14px)" }}
         onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="mx-auto w-full max-w-[920px] px-3 py-[max(env(safe-area-inset-top),1rem)] sm:px-6 sm:py-10">
        <div className="overflow-hidden rounded-[22px] ring-1 ring-white/10" style={{ background: "var(--glass-sheet)", backdropFilter: "var(--glass-blur)", WebkitBackdropFilter: "var(--glass-blur)" }}>
          {/* the hero: artwork, and nothing printed over the face of it twice */}
          <div className="relative aspect-[16/8] w-full overflow-hidden" style={{ background: "var(--color-ink-800,#15151f)" }}>
            {backdrop ? <Img src={backdrop} alt="" className="h-full w-full object-cover" /> : null}
            <div className="absolute inset-0" style={{ background: "linear-gradient(to top, var(--color-ink-900,#0b0b12) 4%, transparent 62%)" }} />
            <button onClick={onClose} aria-label="Close"
                    className="absolute right-3 top-3 grid h-10 w-10 place-items-center rounded-full ring-1 ring-white/15"
                    style={{ background: "rgba(8,8,14,0.72)" }}>
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" /></svg>
            </button>
          </div>

          {/* Only the poster climbs onto the artwork. The words start below it, so a long
              title grows downward instead of sliding up underneath the picture. */}
          <div className="relative z-10 -mt-14 px-4 pb-6 sm:px-7">
            <div className="flex items-start gap-4">
              <div className="aspect-[2/3] w-[88px] shrink-0 overflow-hidden rounded-xl ring-1 ring-white/10 sm:w-[118px]" style={{ background: "var(--color-ink-800,#15151f)" }}>
                {card.poster ? <Img src={card.poster} alt="" className="h-full w-full object-cover" /> : null}
              </div>
              <div className="min-w-0 flex-1 pt-[66px]">
                <div className="flex flex-wrap items-center gap-2 text-[11.5px] font-bold uppercase tracking-wide">
                  <span className="rounded px-1.5 py-px" style={{ background: "rgba(209,107,255,0.16)", color: "#d16bff" }}>
                    {card.type === "tv" ? "Series" : "Film"}
                  </span>
                  {card.year ? <span style={{ color: "var(--color-fog-500)" }}>{card.year}</span> : null}
                  {d.certification ? <span className="rounded border border-white/20 px-1.5 py-px" style={{ color: "var(--color-fog-500)" }}>{d.certification}</span> : null}
                  {card.rating ? <span style={{ color: "var(--color-gold,#f2c14e)" }}>★ {Number(card.rating).toFixed(1)}</span> : null}
                </div>
                <h2 className="mt-1 font-display text-[22px] font-extrabold leading-tight tracking-tight [overflow-wrap:anywhere] sm:text-[30px]">{card.title}</h2>
                {d.tagline ? <div className="mt-1 text-[13px] italic" style={{ color: "var(--color-fog-500)" }}>{d.tagline}</div> : null}
              </div>
            </div>

            {/* where this stands: owned, asked for already, or open to ask */}
            <div className="mt-5">
              {owned ? (
                <div className="flex flex-wrap items-center gap-3">
                  <Link to={`/title/${d.rk}`} onClick={onClose}
                        className="inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-[14px] font-bold" style={{ background: "#fff", color: "#000" }}>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
                    It's in your library
                  </Link>
                  {card.type === "tv" && missing.length ? (
                    <span className="text-[13px]" style={{ color: "var(--color-fog-500)" }}>
                      {missing.length} season{missing.length === 1 ? "" : "s"} missing — ask for them below.
                    </span>
                  ) : null}
                </div>
              ) : req && req.status !== "declined" ? (
                <div className="rounded-xl px-4 py-3 text-[13.5px] font-semibold ring-1 ring-white/10" style={{ background: "rgba(255,255,255,0.04)" }}>
                  <StatusWord s={req.status} /> <span style={{ color: "var(--color-fog-400,#9a9ab0)" }}>· asked for by {req.by} {req.ago}</span>
                </div>
              ) : want ? (
                <div className="rounded-xl px-4 py-3 text-[13.5px] font-semibold ring-1 ring-white/10" style={{ background: "rgba(255,255,255,0.04)", color: want === "pend" ? "#f2c14e" : "#38d39f" }}>
                  {WANT_LABEL[want]}
                </div>
              ) : null}
            </div>

            {/* seasons: only what you're missing, because asking for what you have is noise */}
            {card.type === "tv" && missing.length ? (
              <div className="mt-5">
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="text-[13px] font-bold uppercase tracking-wide" style={{ color: "var(--color-fog-400,#9a9ab0)" }}>Which seasons?</h3>
                  <button onClick={() => setPicked(picked.length === missing.length ? [] : missing.map((s) => s.n))}
                          className="text-[12.5px] font-bold" style={{ color: "#d16bff" }}>
                    {picked.length === missing.length ? "Clear" : "All of them"}
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {missing.map((s) => {
                    const on = picked.includes(s.n);
                    return (
                      <button key={s.n} onClick={() => setPicked(on ? picked.filter((x) => x !== s.n) : [...picked, s.n])}
                              className="rounded-xl px-3 py-2 text-left text-[12.5px] font-bold ring-1 transition"
                              style={on ? { background: "rgba(209,107,255,0.18)", color: "#fff", boxShadow: "inset 0 0 0 1px #d16bff" }
                                        : { background: "rgba(255,255,255,0.045)", color: "var(--color-fog-300)", boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.08)" }}>
                        <div>Season {s.n}</div>
                        <div className="text-[11px] font-semibold" style={{ color: "var(--color-fog-500)" }}>{s.eps} ep{s.eps === 1 ? "" : "s"}{s.year ? ` · ${s.year}` : ""}</div>
                      </button>
                    );
                  })}
                </div>
                {seasons.length > missing.length ? (
                  <div className="mt-2 text-[12px]" style={{ color: "var(--color-fog-600,#6a6a80)" }}>
                    You already have {seasons.length - missing.length} of {seasons.length} seasons.
                  </div>
                ) : null}
              </div>
            ) : null}

            {/* Is it even out? A film still in cinemas has no real release to find, and this
                house never takes a cam — so say that plainly before offering the button. */}
            {!owned && d.release && d.release.status !== "unknown" && d.release.status !== "available" ? (
              <div className="mt-5 flex items-start gap-2.5 rounded-xl px-4 py-3 text-[13.5px] ring-1 ring-white/10"
                   style={{ background: d.release.status === "theaters" ? "rgba(245,166,35,0.12)" : "rgba(123,140,255,0.12)" }}>
                <svg className="mt-0.5 shrink-0" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                     strokeLinecap="round" strokeLinejoin="round" style={{ color: d.release.status === "theaters" ? "#f5a623" : "#9db0ff" }}>
                  {d.release.status === "theaters"
                    ? <path d="M2 7h20M7 7v14M17 7v14M2 7l2-4h16l2 4M2 21h20" />
                    : <path d="M8 2v4M16 2v4M3 9h18M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z" />}
                </svg>
                <div>
                  <div className="font-bold" style={{ color: d.release.status === "theaters" ? "#f5a623" : "#9db0ff" }}>
                    {d.release.status === "theaters" ? (d.release.label || "In theaters now") : `Coming ${d.release.label || "soon"}`}
                  </div>
                  <div className="mt-0.5" style={{ color: "var(--color-fog-400,#9a9ab0)" }}>
                    There's no proper release to find yet. Ask for it anyway and it'll be grabbed the day there is one.
                  </div>
                </div>
              </div>
            ) : null}

            {/* the ask */}
            {(!owned && !want) || (owned && card.type === "tv" && missing.length) ? (
              <div className="mt-5 flex flex-wrap items-center gap-3">
                <button onClick={send} disabled={sending || (!!req && req.status === "pending")}
                        className="inline-flex items-center gap-2 rounded-full px-6 py-3 text-[14.5px] font-bold transition active:scale-95 disabled:opacity-55"
                        style={{ background: "#d16bff", color: "#120018" }}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="M12 5v14M5 12h14" strokeLinecap="round" /></svg>
                  {sending ? "Asking…" : req && req.status === "pending" ? "Already asked for"
                    : card.type === "tv" && picked.length ? `Request ${picked.length} season${picked.length === 1 ? "" : "s"}`
                    : !owned && d.release && (d.release.status === "theaters" || d.release.status === "upcoming")
                      ? "Request it for when it lands"
                    : "Request it"}
                </button>
                {result ? <span className="text-[13px] font-semibold" style={{ color: "var(--color-fog-300)" }}>{result}</span> : null}
              </div>
            ) : null}

            {d.overview ? (
              <p className="mt-6 max-w-[62ch] text-[14.5px] leading-relaxed" style={{ color: "var(--color-fog-300)" }}>{d.overview}</p>
            ) : null}

            <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-3 text-[13px] sm:grid-cols-4">
              <Fact k="Runtime" v={d.runtime ? `${d.runtime} min` : d.seasonCount ? `${d.seasonCount} seasons` : ""} />
              <Fact k={card.type === "tv" ? "Network" : "Studio"} v={d.network || (d.studios || []).join(", ")} />
              <Fact k="Language" v={d.language} />
              <Fact k="Status" v={d.status} />
            </dl>

            {(d.cast || []).length ? (
              <div className="mt-7">
                <h3 className="mb-3 text-[13px] font-bold uppercase tracking-wide" style={{ color: "var(--color-fog-400,#9a9ab0)" }}>Cast</h3>
                <div className="rail -mx-4 flex gap-3 overflow-x-auto px-4 pb-1 sm:-mx-7 sm:px-7">
                  {(d.cast || []).map((c: any) => (
                    <div key={c.name} className="w-[86px] shrink-0">
                      <div className="aspect-square w-full overflow-hidden rounded-full ring-1 ring-white/10" style={{ background: "var(--color-ink-800,#15151f)" }}>
                        {c.thumb ? <Img src={c.thumb} alt="" loading="lazy" className="h-full w-full object-cover" /> : null}
                      </div>
                      <div className="mt-1.5 line-clamp-2 text-center text-[11.5px] font-bold leading-tight">{c.name}</div>
                      <div className="line-clamp-1 text-center text-[11px]" style={{ color: "var(--color-fog-600,#6a6a80)" }}>{c.role}</div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {(d.similar || []).length ? (
              <div className="mt-7">
                <h3 className="mb-3 text-[13px] font-bold uppercase tracking-wide" style={{ color: "var(--color-fog-400,#9a9ab0)" }}>More like this</h3>
                <div className="rail -mx-4 flex gap-3 overflow-x-auto px-4 pb-1 sm:-mx-7 sm:px-7">
                  {(d.similar || []).map((c: BrowseCard) => (
                    <div key={`${c.type}-${c.tmdb}`} className="w-[104px] shrink-0">
                      <div className="aspect-[2/3] w-full overflow-hidden rounded-lg ring-1 ring-white/10" style={{ background: "var(--color-ink-800,#15151f)" }}>
                        {c.poster ? <Img src={c.poster} alt="" loading="lazy" className="h-full w-full object-cover" /> : null}
                      </div>
                      <div className="mt-1.5 text-[11.5px] font-bold leading-tight [overflow-wrap:anywhere]">{c.title}</div>
                      <div className="text-[11px]" style={{ color: c.owned ? "#38d39f" : "var(--color-fog-600,#6a6a80)" }}>{c.owned ? "In your library" : c.year}</div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {isLoading ? <div className="py-6 text-center text-[13px]" style={{ color: "var(--color-fog-600,#6a6a80)" }}>Loading the details…</div> : null}
          </div>
        </div>
      </div>
    </div>
  );
}

function Fact({ k, v }: { k: string; v?: string | null }) {
  if (!v) return null;
  return (
    <div>
      <dt className="text-[11px] font-bold uppercase tracking-wide" style={{ color: "var(--color-fog-600,#6a6a80)" }}>{k}</dt>
      <dd className="mt-0.5 font-semibold" style={{ color: "var(--color-fog-200)" }}>{v}</dd>
    </div>
  );
}

export function StatusWord({ s }: { s: string }) {
  const map: Record<string, [string, string]> = {
    pending: ["Waiting to be approved", "#f2c14e"],
    approved: ["Approved — downloading", "#d16bff"],
    available: ["Ready to watch", "#38d39f"],
    declined: ["Turned down", "#ff5d6c"],
    failed: ["Couldn't be sent", "#ff5d6c"],
  };
  const [word, colour] = map[s] || [s, "var(--color-fog-300)"];
  return <span style={{ color: colour }}>{word}</span>;
}
