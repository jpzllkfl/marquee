import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api, runtime } from "../lib/api";
import { useDominantColor } from "./Tv";
import Img from "../components/Img";
import { useThemeMusic } from "../lib/themeMusic";

/* MEGAPLEX · TV — the spotlight. Press Enter on any title and it blooms into a full-screen
   moment: its own backdrop and colour, the logo, the story, the faces. The showstopper. */

export default function TvTitle() {
  const { id } = useParams();
  const nav = useNavigate();
  const { data: it } = useQuery({ queryKey: ["item", id], queryFn: () => api.item(id!) });
  useThemeMusic("item", id);                                    // the title's tune, as on every other screen
  const cast = (it?.cast ?? []).filter((c) => c.thumb).slice(0, 8);

  // focus: 0 = Play, 1 = Trailer/Universe placeholder, 2.. = cast
  const actions = it?.kind === "show" ? ["Play", "Episodes"] : ["Play", "More"];
  const cols = actions.length + cast.length;
  const [col, setCol] = useState(0);
  const colRef = useRef(col); colRef.current = col;
  const [logoOk, setLogoOk] = useState(true);

  const [cr, cg, cb] = useDominantColor(it?.art || it?.poster || undefined);
  const accent = `rgb(${cr},${cg},${cb})`;
  const accentSoft = `rgba(${cr},${cg},${cb},0.55)`;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (["Backspace", "Escape"].includes(e.key)) { e.preventDefault(); nav(-1); return; }
      if (!["ArrowLeft", "ArrowRight", "Enter"].includes(e.key)) return;
      e.preventDefault();
      if (e.key === "Enter") {
        const c = colRef.current;
        if (c === 0 && it) nav(`/watch/${it.id}`);
        else if (c === 1 && it) nav(`/title/${it.id}`);
        return;
      }
      setCol((c) => Math.max(0, Math.min(c + (e.key === "ArrowRight" ? 1 : -1), cols - 1)));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [it, nav, cols]);

  if (!it) return <div className="fixed inset-0 grid place-items-center tv-ground"><div className="h-10 w-10 animate-spin rounded-full border-2 border-white/20 border-t-white/80" /></div>;

  return (
    <div className="fixed inset-0 overflow-hidden tv-ground text-white" style={{ fontFamily: "var(--font-sans)" }}>
      {/* sharp backdrop only — no full-screen blur layer, no 22s ken-burns, no grain blend
          (all GPU-killers on the TV). Ambient colour is the cheap radial tint below. */}
      <div className="absolute inset-0" style={{ maskImage: "linear-gradient(to bottom, #000 58%, transparent 100%)", WebkitMaskImage: "linear-gradient(to bottom, #000 58%, transparent 100%)" }}>
        {it.art ? <Img key={it.id} loading="eager" decoding="async" src={it.art} alt="" className="tv-fade h-full w-full object-cover object-[center_25%]" style={{ transform: "scale(1.04)" }} /> : null}
      </div>
      <div className="absolute inset-0" style={{ background: "linear-gradient(100deg, rgba(5,5,9,0.97) 0%, rgba(5,5,9,0.76) 30%, rgba(5,5,9,0.2) 56%, transparent 76%)" }} />
      <div className="absolute inset-0" style={{ background: "linear-gradient(to top, #050509 26%, rgba(5,5,9,0.5) 48%, transparent 70%)" }} />
      <div className="absolute inset-0" style={{ boxShadow: "inset 0 0 300px 90px rgba(0,0,0,0.8)" }} />
      <div className="pointer-events-none absolute" style={{ left: "-6%", top: "4%", width: "58%", height: "78%", background: `radial-gradient(58% 52% at 30% 40%, rgba(${cr},${cg},${cb},0.26), transparent 72%)` }} />

      {/* back chip */}
      <div className="absolute left-16 top-10 z-30 flex items-center gap-3 rounded-full tv-glass px-5 py-2.5 text-[16px] font-bold">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6"><path d="m15 6-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" /></svg>Back
      </div>

      <div className="tv-fade absolute left-16 top-[20%] z-20 max-w-[54%]">
        <div className="mb-4 flex items-center gap-4 text-[15px] font-bold uppercase tracking-[0.42em]" style={{ color: accent }}>
          <span className="h-px w-14" style={{ background: accent, boxShadow: `0 0 14px ${accent}` }} />{it.kind === "show" ? "Series" : it.homeVideo ? "Video" : "Feature"}
        </div>
        {logoOk && !(it.homeVideo && !it.logo) ? (
          <Img loading="lazy" decoding="async" src={`/img?rk=${it.id}&t=logo`} alt={it.title} onError={() => setLogoOk(false)} className="max-h-[184px] max-w-[660px] object-contain object-left" style={{ filter: "drop-shadow(0 10px 40px rgba(0,0,0,0.9))" }} />
        ) : (
          <h1 className="font-display text-[80px] font-bold leading-[0.97] tracking-[-0.02em]" style={{ textShadow: "0 6px 44px rgba(0,0,0,0.95)", textWrap: "balance" as const }}>{it.title}</h1>
        )}
        <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 text-[19px] font-semibold" style={{ color: "rgba(255,255,255,0.9)" }}>
          {it.rating ? <span className="flex items-center gap-2" style={{ color: "var(--color-gold)" }}><svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="m12 2 3.09 6.26L22 9.27l-5 4.87L18.18 21 12 17.27 5.82 21 7 14.14l-5-4.87 6.91-1.01z" /></svg>{it.rating.toFixed(1)}</span> : null}
          {it.year ? <span className="opacity-90">{it.year}</span> : null}
          {it.duration ? <span className="opacity-90">{runtime(it.duration)}</span> : null}
          {it.contentRating ? <span className="rounded-md border border-white/30 px-2.5 py-0.5 text-[15px]">{it.contentRating}</span> : null}
          {(it.genres ?? []).slice(0, 3).map((g) => <span key={g} className="rounded-full tv-glass px-3.5 py-1 text-[15px]">{g}</span>)}
        </div>
        {it.summary ? <p className="clamp-3 mt-6 max-w-[720px] text-[21px] leading-relaxed" style={{ color: "rgba(255,255,255,0.74)" }}>{it.summary}</p> : null}

        {/* actions */}
        <div className="mt-9 flex items-center gap-5">
          {actions.map((a, i) => {
            const on = col === i;
            const play = i === 0;
            return (
              <span key={a} className="inline-flex items-center gap-3 rounded-full px-9 py-4 text-[20px] font-bold transition-all duration-300"
                style={play
                  ? (on ? { background: "linear-gradient(135deg,#fff,#f2eeff)", color: "#000", transform: "scale(1.07)", boxShadow: `0 16px 54px ${accentSoft}` } : { background: "#fff", color: "#000" })
                  : (on ? { background: "rgba(255,255,255,0.28)", color: "#fff", transform: "scale(1.07)" } : { background: "var(--glass-panel)", boxShadow: "inset 0 0 0 1px var(--glass-line), inset 0 1px 0 rgba(255,255,255,0.16)", color: "#fff" })}>
                {play ? <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg> : null}{a}
              </span>
            );
          })}
        </div>

        {/* cast */}
        {cast.length ? (
          <div className="mt-11">
            <div className="mb-4 text-[16px] font-bold uppercase tracking-[0.2em]" style={{ color: "rgba(255,255,255,0.5)" }}>Cast</div>
            <div className="flex gap-7">
              {cast.map((c, i) => {
                const on = col === actions.length + i;
                return (
                  <div key={c.name + i} className="flex w-[104px] flex-col items-center text-center">
                    <div className="h-[104px] w-[104px] overflow-hidden rounded-full transition-all duration-300" style={{ outline: on ? "2px solid rgba(255,255,255,0.9)" : "2px solid rgba(255,255,255,0.1)", outlineOffset: on ? "3px" : "0px", transform: on ? "scale(1.1)" : "scale(1)", boxShadow: on ? `0 18px 44px ${accentSoft}` : "none", filter: on ? "brightness(1.05)" : "none" }}>
                      <Img loading="lazy" decoding="async" src={c.thumb!} alt={c.name} className="h-full w-full object-cover" />
                    </div>
                    <div className="mt-2.5 line-clamp-1 text-[14px] font-semibold" style={{ color: on ? "#fff" : "rgba(255,255,255,0.72)" }}>{c.name}</div>
                    <div className="line-clamp-1 text-[12.5px]" style={{ color: "rgba(255,255,255,0.42)" }}>{c.role}</div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}
      </div>

      <div className="absolute bottom-6 right-16 z-30 flex items-center gap-4 text-[15px] font-semibold" style={{ color: "rgba(255,255,255,0.38)" }}>
        <span>← →</span><span>· Enter</span><span>· Back to return</span>
      </div>
    </div>
  );
}
