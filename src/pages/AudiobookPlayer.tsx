import { useEffect, useRef, useState, useCallback } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, fmtTime } from "../lib/api";
import { BookArt } from "./Audiobooks";
import BookArtworkPicker from "../components/BookArtworkPicker";
import Img from "../components/Img";
import { fit } from "../lib/img";

const SPEEDS = [0.75, 1, 1.1, 1.25, 1.5, 1.75, 2];

export default function AudiobookPlayer() {
  const { id } = useParams();
  const nav = useNavigate();
  const { data: book, isLoading } = useQuery({ queryKey: ["audiobook", id], queryFn: () => api.audiobook(id!) });

  const qc = useQueryClient();
  const audioRef = useRef<HTMLAudioElement>(null);
  const [cur, setCur] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [t, setT] = useState(0);
  const [dur, setDur] = useState(0);
  const [rate, setRate] = useState(() => { try { return Number(localStorage.getItem("mgx_ab_rate")) || 1; } catch { return 1; } });
  const [showChapters, setShowChapters] = useState(false);
  const [showCover, setShowCover] = useState(false);
  const started = useRef(false);
  const resumeSeek = useRef<number | null>(null);

  const tracks = book?.tracks ?? [];
  const track = tracks[cur];

  useEffect(() => {
    if (!book || started.current) return;
    started.current = true;
    if (book.progress) {
      setCur(Math.min(book.progress.i, (book.tracks?.length ?? 1) - 1));
      resumeSeek.current = book.progress.t || 0;
    }
  }, [book]);

  const save = useCallback(() => {
    const a = audioRef.current;
    if (!book || !a) return;
    api.audiobookProgress(book.id, cur, a.currentTime || 0).catch(() => {});
  }, [book, cur]);

  useEffect(() => {
    const iv = window.setInterval(() => { if (playing) save(); }, 15000);
    const onHide = () => save();
    window.addEventListener("beforeunload", onHide);
    document.addEventListener("visibilitychange", onHide);
    return () => { window.clearInterval(iv); window.removeEventListener("beforeunload", onHide); document.removeEventListener("visibilitychange", onHide); save(); };
  }, [playing, save]);

  useEffect(() => { const a = audioRef.current; if (a) a.playbackRate = rate; try { localStorage.setItem("mgx_ab_rate", String(rate)); } catch { /* ignore */ } }, [rate, cur]);

  const playTrack = (i: number, autoplay = true) => {
    if (i < 0 || i >= tracks.length) return;
    save();
    setCur(i); setT(0); setDur(0);
    requestAnimationFrame(() => { const a = audioRef.current; if (a && autoplay) a.play().catch(() => {}); });
  };
  const toggle = () => { const a = audioRef.current; if (!a) return; if (a.paused) a.play().catch(() => {}); else a.pause(); };
  const skip = (sec: number) => { const a = audioRef.current; if (a) a.currentTime = Math.max(0, Math.min((a.duration || 1e9), a.currentTime + sec)); };
  const seek = (v: number) => { const a = audioRef.current; if (a && a.duration) a.currentTime = v; };

  if (isLoading || !book)
    return <div className="grid h-screen place-items-center" style={{ background: "#07070b" }}><div className="h-10 w-10 animate-spin rounded-full border-2 border-white/15 border-t-white/80" /></div>;

  const cover = book.cover;
  const pct = dur ? (t / dur) * 100 : 0;

  return (
    <div className="relative min-h-screen overflow-hidden" style={{ background: "#07070b" }}>
      {/* ambient backdrop — a chosen background sits crisp; a cover is blurred behind */}
      {book.artBackground ? (
        <div className="pointer-events-none absolute inset-x-0 top-0 h-[60vh]" style={{ backgroundImage: `url(${fit(book.artBackground, window.innerWidth)})`, backgroundSize: "cover", backgroundPosition: "center", opacity: 0.5, maskImage: "linear-gradient(to bottom, black, transparent)", WebkitMaskImage: "linear-gradient(to bottom, black, transparent)" }} />
      ) : cover ? (
        <div className="pointer-events-none absolute inset-0" style={{ backgroundImage: `url(${fit(cover, 48)})`, backgroundSize: "cover", backgroundPosition: "center", filter: "blur(80px) saturate(150%)", transform: "scale(1.3)", opacity: 0.55 }} />
      ) : null}
      <div className="pointer-events-none absolute inset-0" style={{ background: "radial-gradient(130% 90% at 50% 0%, rgba(7,7,11,0.35), rgba(7,7,11,0.9) 70%, #07070b)" }} />

      <audio
        ref={audioRef}
        src={track?.url}
        preload="metadata"
        onLoadedMetadata={(e) => { const a = e.currentTarget; a.playbackRate = rate; setDur(a.duration || 0); if (resumeSeek.current != null) { a.currentTime = resumeSeek.current; resumeSeek.current = null; } }}
        onTimeUpdate={(e) => setT(e.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => { setPlaying(false); save(); }}
        onEnded={() => { if (cur < tracks.length - 1) playTrack(cur + 1); else { setPlaying(false); save(); } }}
      />

      <button onClick={() => { save(); nav(-1); }} style={{ top: "calc(env(safe-area-inset-top, 0px) + 72px)" }} className="fixed left-4 z-30 grid h-10 w-10 place-items-center rounded-full bg-black/40 backdrop-blur transition hover:bg-black/60 sm:left-8" aria-label="Back">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.4"><path d="m15 6-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>

      <div className="relative z-10 mx-auto flex min-h-screen max-w-[560px] flex-col items-center px-6 pb-[calc(env(safe-area-inset-bottom)+7.5rem)] pt-24 lg:pb-12">
        {/* big cover + change-cover affordance */}
        <div className="group/cover relative w-[240px] max-w-[62vw] sm:w-[280px]">
          <BookArt b={book} />
          <button onClick={() => setShowCover(true)}
                  className="absolute right-2 top-2 flex items-center gap-1.5 rounded-full bg-black/55 px-2.5 py-1.5 text-[11px] font-bold text-white opacity-0 backdrop-blur transition group-hover/cover:opacity-100"
                  aria-label="Change cover">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" strokeLinecap="round" strokeLinejoin="round" /></svg>
            Cover
          </button>
        </div>

        <div className="mt-8 w-full text-center">
          {book.logo ? (
            <Img src={book.logo} alt={book.title} className="mx-auto max-h-[92px] w-auto max-w-[80%] object-contain" style={{ filter: "drop-shadow(0 6px 20px rgba(0,0,0,0.9))" }} />
          ) : (
            <h1 className="font-display text-[26px] font-extrabold leading-tight tracking-tight sm:text-[30px]" style={{ textWrap: "balance" }}>{book.title}</h1>
          )}
          <p className="mt-1.5 text-[15px] font-semibold" style={{ color: "var(--color-fog-300)" }}>{book.author}</p>
          {book.series ? <p className="mt-0.5 text-[13px]" style={{ color: "var(--color-fog-600)" }}>{book.series}{book.seriesIndex ? ` · Book ${book.seriesIndex}` : ""}</p> : null}
        </div>

        {/* seek */}
        <div className="mt-8 w-full">
          {tracks.length > 1 ? (
            <button onClick={() => setShowChapters(true)} className="mx-auto mb-2 block text-[13px] font-semibold transition hover:text-white" style={{ color: "var(--color-fog-400)" }}>
              Chapter {cur + 1} of {tracks.length} ▾
            </button>
          ) : null}
          <input type="range" min={0} max={dur || 0} step={1} value={t} onChange={(e) => seek(Number(e.target.value))} className="ab-range w-full" style={{ accentColor: "var(--color-brand)", backgroundSize: `${pct}% 100%` }} aria-label="Seek" />
          <div className="flex justify-between text-[12px] tabular-nums" style={{ color: "var(--color-fog-600)" }}>
            <span>{fmtTime(t)}</span><span>-{fmtTime(Math.max(0, (dur || 0) - t))}</span>
          </div>
        </div>

        {/* transport */}
        <div className="mt-7 flex items-center justify-center gap-6 sm:gap-8">
          <Transport onClick={() => playTrack(cur - 1)} disabled={cur <= 0} label="Previous chapter">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M6 6h2v12H6zM20 6 9 12l11 6z" /></svg>
          </Transport>
          <Transport onClick={() => skip(-30)} label="Back 30 seconds"><Rewind n={30} /></Transport>
          <button onClick={toggle} className="grid h-[76px] w-[76px] place-items-center rounded-full text-black shadow-xl transition active:scale-95" style={{ background: "linear-gradient(135deg,#fff,#dcdce6)" }} aria-label={playing ? "Pause" : "Play"}>
            {playing
              ? <svg width="32" height="32" viewBox="0 0 24 24" fill="currentColor"><path d="M7 5h4v14H7zM13 5h4v14h-4z" /></svg>
              : <svg width="32" height="32" viewBox="0 0 24 24" fill="currentColor" style={{ marginLeft: 3 }}><path d="M8 5v14l11-7z" /></svg>}
          </button>
          <Transport onClick={() => skip(30)} label="Forward 30 seconds"><Rewind n={30} fwd /></Transport>
          <Transport onClick={() => playTrack(cur + 1)} disabled={cur >= tracks.length - 1} label="Next chapter">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M16 6h2v12h-2zM4 6l11 6L4 18z" /></svg>
          </Transport>
        </div>

        {/* speed */}
        <div className="mt-8 flex flex-wrap items-center justify-center gap-2">
          <span className="text-[12px] font-semibold" style={{ color: "var(--color-fog-600)" }}>Speed</span>
          {SPEEDS.map((s) => (
            <button key={s} onClick={() => setRate(s)} className="rounded-full px-2.5 py-1 text-[12px] font-bold transition"
                    style={rate === s ? { background: "var(--color-brand)", color: "#fff" } : { background: "rgba(255,255,255,0.07)", color: "var(--color-fog-400)" }}>{s}×</button>
          ))}
        </div>

        {book.summary ? <p className="mt-10 max-w-[460px] text-center text-[14px] leading-relaxed" style={{ color: "var(--color-fog-500)" }}>{book.summary}</p> : null}

        {/* more in this series */}
        {book.seriesBooks && book.seriesBooks.length > 1 ? (
          <div className="mt-12 w-full">
            <h2 className="mb-4 text-[16px] font-bold" style={{ color: "var(--color-fog-200)" }}>More in {book.series}</h2>
            <div className="rail -mx-1 flex gap-4 overflow-x-auto px-1 pb-2">
              {book.seriesBooks.filter((x) => x.id !== book.id).map((x) => (
                <Link key={x.id} to={`/audiobook/${x.id}`} className="block w-[96px] shrink-0">
                  <BookArt b={x} />
                  <div className="mt-1.5 truncate text-[11.5px] font-semibold" style={{ color: "var(--color-fog-300)" }}>{x.seriesIndex ? `Book ${x.seriesIndex}` : x.title}</div>
                </Link>
              ))}
            </div>
          </div>
        ) : null}
      </div>

      {/* chapter sheet */}
      {showChapters ? (
        <div className="fixed inset-0 z-40 flex items-end justify-center sm:items-center" onClick={() => setShowChapters(false)}>
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />
          <div className="relative z-10 max-h-[72vh] w-full max-w-[520px] overflow-hidden rounded-t-3xl sm:rounded-3xl" style={{ background: "var(--glass-sheet)", backdropFilter: "var(--glass-blur)", WebkitBackdropFilter: "var(--glass-blur)", border: "1px solid rgba(255,255,255,0.08)" }} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-white/8 px-5 py-4">
              <h3 className="text-[16px] font-bold">Chapters</h3>
              <button onClick={() => setShowChapters(false)} className="grid h-8 w-8 place-items-center rounded-full bg-white/8 text-white" aria-label="Close"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="M6 6l12 12M18 6 6 18" strokeLinecap="round" /></svg></button>
            </div>
            <div className="max-h-[62vh] overflow-y-auto">
              {tracks.map((tr) => (
                <button key={tr.i} onClick={() => { playTrack(tr.i); setShowChapters(false); }}
                        className="flex w-full items-center gap-3 border-b border-white/[0.05] px-5 py-3 text-left transition last:border-0 hover:bg-white/[0.05]"
                        style={tr.i === cur ? { background: "rgba(139,108,255,0.12)" } : undefined}>
                  <span className="w-6 shrink-0 text-center text-[13px] font-bold tabular-nums" style={{ color: tr.i === cur ? "var(--color-brand)" : "var(--color-fog-600)" }}>{tr.i + 1}</span>
                  <span className="flex-1 text-[14px]" style={{ color: tr.i === cur ? "#fff" : "var(--color-fog-300)" }}>Chapter {tr.i + 1}</span>
                  {tr.i === cur && playing ? <PlayingBars /> : null}
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      {showCover ? (
        <BookArtworkPicker media="audiobook" book={book} onClose={() => setShowCover(false)} onDone={() => {
          qc.invalidateQueries({ queryKey: ["audiobook", id] });
          qc.invalidateQueries({ queryKey: ["audiobooks"] });
          qc.invalidateQueries({ queryKey: ["ab-collection"] });
        }} />
      ) : null}
    </div>
  );
}

function Transport({ children, onClick, disabled, label }: { children: React.ReactNode; onClick: () => void; disabled?: boolean; label: string }) {
  return <button onClick={onClick} disabled={disabled} aria-label={label} className="grid h-12 w-12 place-items-center rounded-full text-white transition hover:bg-white/10 disabled:opacity-30">{children}</button>;
}

function Rewind({ n, fwd = false }: { n: number; fwd?: boolean }) {
  return (
    <span className="relative grid place-items-center" style={{ transform: fwd ? "scaleX(-1)" : undefined }}>
      <svg width="27" height="27" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M11 4 7 8l4 4" strokeLinecap="round" strokeLinejoin="round" /><path d="M7 8h7a6 6 0 1 1-6 6" strokeLinecap="round" strokeLinejoin="round" /></svg>
      <span className="absolute text-[8px] font-black" style={{ transform: fwd ? "scaleX(-1)" : undefined, top: "54%" }}>{n}</span>
    </span>
  );
}

function PlayingBars() {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="var(--color-brand)"><rect x="4" y="4" width="5" height="16"><animate attributeName="height" values="16;6;16" dur="0.9s" repeatCount="indefinite" /></rect><rect x="14" y="4" width="5" height="16"><animate attributeName="height" values="6;16;6" dur="0.9s" repeatCount="indefinite" /></rect></svg>;
}
