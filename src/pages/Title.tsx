import { Fragment, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams, useNavigate, useSearchParams, Link } from "react-router-dom";
import { api, runtime, cleanTitle } from "../lib/api";
import { noteSlot } from "../lib/warm";
import type { Item } from "../lib/api";
import { Ratings } from "../components/Ratings";
import { warmWatch } from "../lib/prefetch";
import PosterCard from "../components/PosterCard";
import Rail from "../components/Rail";
import TrailerVideo, { SoundButton } from "../components/TrailerVideo";
import { useTrailer } from "../lib/trailer";
import { useThemeMusic } from "../lib/themeMusic";
import { ReleaseSearchModal, ShowManageModal } from "../components/ReleaseSearch";
import { useItemMenu, type MenuTarget } from "../components/ItemMenu";
import Img from "../components/Img";
import DownloadButton from "../components/DownloadButton";
import { useWant, useWantRefresh, WANT_LABEL } from "../lib/want";

export default function Title() {
  const { id } = useParams();
  const nav = useNavigate();
  const [isPhone, setIsPhone] = useState(() => (typeof window !== "undefined" ? window.innerWidth < 640 : false));
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 639px)");
    const on = () => setIsPhone(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  // A title this profile may not open (403) or that is gone (404) is not asked for again and again.
  const { data: it, isLoading, isError } = useQuery({ queryKey: ["item", id], queryFn: () => api.item(id!),
    retry: (n, e) => n < 2 && !/-> 40[34]$/.test(String((e as Error | null)?.message || "")) });
  // Get the title ready to play while its page is being read (for a series: the next episode).
  useEffect(() => {
    if (!it || it.missing || String(it.id).startsWith("tmdb-") || it.isCollection || it.isUniverse) return;
    api.ready(String(it.id), !!it.directPlay);
  }, [it]);
  // Which pictures sit in this page's logo and backdrop spaces: the next title touched is
  // fetched at the same sizes before its page opens (lib/warm.ts).
  useEffect(() => { noteSlot("title-logo", it?.logo); noteSlot("title-art", it?.art); }, [it?.logo, it?.art]);

  // The picture at the top is the artwork, and it stays the artwork: the one thing that starts by
  // itself on this page is the title's music. The Trailer button plays the trailer right here, in
  // the picture, with its sound; the same button, or the trailer's end, brings the artwork back.
  // (It is fetched as the page opens, so the button answers at once.)
  const found = useTrailer(it, !!it);
  const trailer = found ?? null;
  const [playing, setPlaying] = useState(false);      // Trailer was pressed
  const [film, setFilm] = useState(false);            // …and its picture is moving
  const [quiet, setQuiet] = useState(false);          // the viewer muted it
  const [run, setRun] = useState(0);
  const glow = useRef<HTMLCanvasElement>(null);
  const stopTrailer = () => { setPlaying(false); setFilm(false); setRun((n) => n + 1); };
  useEffect(() => { setPlaying(false); setFilm(false); }, [it?.id]);
  useEffect(() => { if (found === null) { setPlaying(false); setFilm(false); } }, [found]);
  const toggleTrailer = () => {
    if (playing) return stopTrailer();
    setQuiet(false); setPlaying(true);
    window.scrollTo({ top: 0, behavior: "smooth" });   // the picture is at the top of the page
  };

  // Warm the video player chunk + probe the file the moment Play is hovered/touched,
  // so pressing it starts the stream with no chunk-load or probe delay.
  const qc = useQueryClient();
  const warmPlay = (rk?: string) => {
    warmWatch();
    if (rk) qc.prefetchQuery({ queryKey: ["playinfo", rk], queryFn: () => api.playinfo(rk), staleTime: 60_000 });
  };
  const [reqState0, setReqState] = useState<"idle" | "sending" | "done" | "error">("idle");
  // What Radarr/Sonarr + the request book say, so "Requested" survives leaving the page
  const want = useWant(it?.tmdb, it?.kind, !!it?.missing);
  const refreshWant = useWantRefresh();
  const reqState = want && reqState0 !== "sending" ? "done" : reqState0;
  const doRequest = async () => {
    if (!it || reqState === "sending" || reqState === "done") return;
    setReqState("sending");
    const r = await api.studioRequest(it.tmdb || 0, it.kind === "show" ? "tv" : "movie", false, it.kind === "show" ? "all" : undefined).catch(() => ({ ok: false }));
    setReqState(r.ok ? "done" : "error");
    if (r.ok) refreshWant();
  };
  const reqLabel = want ? WANT_LABEL[want] : reqState === "done" ? "Requested" : reqState === "sending" ? "Requesting…" : reqState === "error" ? "Retry request" : "Request";
  const [wl, setWl] = useState<boolean | null>(null);
  // The title's own music starts with the page; it steps aside while a trailer has the sound.
  useThemeMusic("item", id, playing && !quiet);
  const { data: me } = useQuery({ queryKey: ["me"], queryFn: api.me, staleTime: 300_000 });
  const canManage = !!me?.studio;                 // owner or full-access member
  const [mgr, setMgr] = useState<null | "release" | "show">(null);
  const isShow = it?.kind === "show";
  const manageLabel = isShow ? "Manage episodes" : "Find a release";
  const openManage = () => setMgr(isShow ? "show" : "release");
  const inWl = wl ?? !!it?.inWatchlist;
  const toggleWl = async () => { if (!it) return; const next = !inWl; setWl(next); const r = await api.watchlistSet(it.id, next).catch(() => null); if (!r) setWl(!next); };
  const [fav, setFav] = useState<boolean | null>(null);
  const isFav = fav ?? !!it?.favorite;
  const toggleFav = async () => { if (!it) return; const next = !isFav; setFav(next); const r = await api.favoriteSet(it.id, next).catch(() => null); if (!r) setFav(!next); };
  const [rated, setRated] = useState<"up" | "down" | null | undefined>(undefined);
  const curRated = rated === undefined ? (it?.rated ?? null) : rated;
  const rate = async (v: "up" | "down") => { if (!it) return; const next = curRated === v ? null : v; setRated(next); api.rateSet(it.id, next).catch(() => {}); };
  // SHOWS: which episode Play should start. In-progress first, else the first unwatched after
  // the last one you watched, else S1 · E1 — so the button can say "Resume S1 · E9".
  const seasonsQ = useQuery({ queryKey: ["seasons", id], queryFn: () => api.seasons(id!), enabled: !!it && it.kind === "show" && !it.missing });
  const nextEp = (() => {
    if (it?.kind !== "show") return null;
    const eps = (seasonsQ.data?.seasons ?? []).filter((x) => x.season > 0).flatMap((x) => x.episodes.map((e) => ({ ...e, season: x.season })));
    if (!eps.length) return null;
    const cur = eps.find((e) => e.progress > 2 && e.progress < 98 && !e.watched);
    if (cur) return { ...cur, resume: true };
    let last = -1;
    eps.forEach((e, i) => { if (e.watched) last = i; });
    const nx = eps[last + 1] || (last >= 0 ? null : eps[0]);
    return nx ? { ...nx, resume: false } : null;
  })();
  const playTo = nextEp ? `/watch/${nextEp.id}` : `/watch/${it?.id}`;
  const playWarmId = nextEp ? nextEp.id : it?.id;
  const playLabel = nextEp
    ? `${nextEp.resume ? "Resume" : "Play"} S${nextEp.season} · E${nextEp.episode}`
    : it?.progress ? "Resume" : "Play";
  // Owner tools live in ONE menu (they used to be a headline button next to Play)
  const itemMenu = useItemMenu();
  const [manageOpen, setManageOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);   // the phone's More button: its menu opens upward when there is no room below
  const HeartIcon = ({ filled }: { filled: boolean }) => <svg width="20" height="20" viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2.1"><path d="M12 21s-7.5-4.6-10-9.3C.6 8.9 2 5.5 5.2 5.1 7 4.9 8.7 5.8 12 8.6c3.3-2.8 5-3.7 6.8-3.5C22 5.5 23.4 8.9 22 11.7 19.5 16.4 12 21 12 21z" strokeLinejoin="round" /></svg>;
  const ThumbIcon = ({ down }: { down?: boolean }) => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" style={down ? { transform: "rotate(180deg)" } : undefined}><path d="M7 11v9H4a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3zm0 0 4-7a2 2 0 0 1 2 2v3h5a2 2 0 0 1 2 2.3l-1.2 6A2 2 0 0 1 16.8 20H7" strokeLinecap="round" strokeLinejoin="round" /></svg>;
  const BookmarkIcon = ({ filled }: { filled: boolean }) => <svg width="20" height="20" viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2.2"><path d="M6 4h12a1 1 0 0 1 1 1v15l-7-4-7 4V5a1 1 0 0 1 1-1Z" strokeLinecap="round" strokeLinejoin="round" /></svg>;

  if (isError && !it)
    return (
      <div className="grid h-screen place-items-center px-6 text-center">
        <div>
          <div className="font-display text-[22px] font-bold text-white">This title isn't available</div>
          <div className="mt-2 text-[14px]" style={{ color: "var(--color-fog-500)" }}>It is outside what this profile can watch, or it is no longer in the library.</div>
          <Link to="/" className="mt-5 inline-block rounded-xl px-5 py-2.5 text-[13.5px] font-bold text-white" style={{ background: "var(--ai,linear-gradient(135deg,#8b6cff,#d16bff))" }}>Home</Link>
        </div>
      </div>
    );
  if (isLoading || !it)
    return (
      <div className="late-in grid h-screen place-items-center">
        <div className="h-10 w-10 animate-spin rounded-full border-2 border-white/15 border-t-white/80" />
      </div>
    );

  const Back = () => (
    <>
      <button onClick={() => (window.history.state?.idx > 0 ? nav(-1) : nav("/"))} style={{ top: "calc(env(safe-area-inset-top, 0px) + var(--under-bar, 72px))" }} className="absolute left-4 z-20 grid h-10 w-10 place-items-center rounded-full bg-black/50 backdrop-blur transition hover:bg-black/70 sm:left-8" aria-label="Back">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.4"><path d="m15 6-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      <button onClick={() => nav("/")} style={{ top: "calc(env(safe-area-inset-top, 0px) + var(--under-bar, 72px))" }} className="absolute left-[66px] z-20 grid h-10 w-10 place-items-center rounded-full bg-black/50 backdrop-blur transition active:scale-95 sm:hidden" aria-label="Home">
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.1"><path d="M3 11 12 3l9 8M5 10v10h14V10" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
    </>
  );

  // "Is a new season coming, and when?" — from the server's TMDB show status (shows only).
  const NextSeason = () => {
    const ss = (it as unknown as { showStatus?: { returning?: string | null; coming?: boolean } }).showStatus;
    if (it.kind !== "show" || !ss?.returning) return null;
    return (
      <div className="mt-4 inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-[13.5px] font-bold"
        style={ss.coming ? { background: "rgba(139,108,255,0.22)", color: "#fff", boxShadow: "inset 0 0 0 1px rgba(139,108,255,0.5)" } : { background: "rgba(255,255,255,0.08)", color: "var(--color-fog-300)" }}>
        {ss.coming ? "▸ " : ""}{ss.returning}
      </div>
    );
  };

  // Everything about the title in one place, two quiet lines under its name: the facts (year,
  // length, age rating, quality, genres) and the scores. The star score used to sit beside
  // TMDB's own (the same number twice) and the genres were a row of pills further down.
  const Meta = ({ center = false, genres = 3 }: { center?: boolean; genres?: number }) => {
    const chip = (t: string) => <span className="rounded-[5px] px-1.5 py-[1px] text-[11px] font-bold leading-[18px] ring-1 ring-inset ring-white/25">{t}</span>;
    const bits: React.ReactNode[] = [];
    if (it.rating && !it.ratings?.length) bits.push(
      <span className="flex items-center gap-1" style={{ color: "var(--color-gold)" }}>
        <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="m12 2 3.09 6.26L22 9.27l-5 4.87L18.18 21 12 17.27 5.82 21 7 14.14l-5-4.87 6.91-1.01z" /></svg>
        {it.rating.toFixed(1)}
      </span>);
    if (it.year) bits.push(<span>{it.year}</span>);
    if (it.duration) bits.push(<span>{runtime(it.duration)}</span>);
    const chips = [it.contentRating, it.resolution ? String(it.resolution).toUpperCase() : ""].filter(Boolean) as string[];
    if (chips.length) bits.push(<span className="flex items-center gap-1.5">{chips.map((c) => <Fragment key={c}>{chip(c)}</Fragment>)}</span>);
    const g = (it.genres ?? []).slice(0, genres);
    if (g.length) bits.push(<span>{g.join(", ")}</span>);
    return (
      <div className={`flex flex-col gap-2.5 ${center ? "items-center" : "items-start"}`}>
        {bits.length ? (
          <div className={`flex flex-wrap items-center gap-x-2 gap-y-1 text-[13.5px] font-semibold ${center ? "justify-center" : ""}`} style={{ color: "var(--color-fog-300)" }}>
            {bits.map((b, i) => <Fragment key={i}>{i ? <span aria-hidden style={{ color: "var(--color-fog-700)" }}>·</span> : null}{b}</Fragment>)}
          </div>
        ) : null}
        {it.ratings?.length ? <Ratings items={it.ratings} center={center} compact /> : null}
      </div>
    );
  };

  const Facts = () => {
    const people: [string, string[]][] = [];
    if (it.directors?.length) people.push([it.directors.length > 1 ? "Directors" : "Director", it.directors]);
    if (it.writers?.length) people.push([it.writers.length > 1 ? "Writers" : "Writer", it.writers]);
    const flat: [string, string][] = [];
    if (it.studio) flat.push(["Studio", it.studio]);
    const file = [it.resolution ? String(it.resolution).toUpperCase() : "", (it.videoCodec || "").toUpperCase(),
      (it.audioCodec || "").toUpperCase(), (it.container || "").toUpperCase()].filter(Boolean);
    if (file.length && !it.missing) flat.push(["File", file.join(" · ")]);
    if (!people.length && !flat.length) return null;
    return (
      <div className="flex flex-col divide-y divide-white/[0.06] overflow-hidden rounded-2xl" style={{ background: "rgba(255,255,255,0.03)" }}>
        {people.map(([l, names]) => (
          <div key={l} className="flex gap-4 px-4 py-3 text-[14px]">
            <span className="w-20 shrink-0 font-semibold" style={{ color: "var(--color-fog-500)" }}>{l}</span>
            <span className="flex-1" style={{ color: "var(--color-fog-200)" }}>
              {names.map((n, i) => (
                <span key={n}>{i ? ", " : ""}<Link to={`/person/${encodeURIComponent(n)}`} className="hover:underline" style={{ color: "var(--color-fog-100)" }}>{n}</Link></span>
              ))}
            </span>
          </div>
        ))}
        {flat.map(([l, v]) => (
          <div key={l} className="flex gap-4 px-4 py-3 text-[14px]">
            <span className="w-20 shrink-0 font-semibold" style={{ color: "var(--color-fog-500)" }}>{l}</span>
            <span className="flex-1" style={{ color: "var(--color-fog-200)" }}>{v}</span>
          </div>
        ))}
      </div>
    );
  };

  const Cast = () =>
    it.cast?.length ? (
      <div className="mt-10 w-full text-left">
        <h2 className="mb-4 text-[20px] font-bold tracking-[-0.01em]">Cast &amp; Crew</h2>
        <div className="rail-in"><Rail>
          {it.cast.map((c) => <CastAvatar key={c.name + c.role} c={c} />)}
        </Rail></div>
      </div>
    ) : null;

  // For a title you don't own: say whether it's actually out, so you never request
  // something still in theaters / unreleased expecting it to download.
  const ReleaseBadge = ({ center = false }: { center?: boolean }) => {
    const r = it.release;
    if (!it.missing || !r || r.status === "unknown") return null;
    const theme =
      r.status === "available" ? { bg: "rgba(56,211,159,0.14)", fg: "#38d39f", icon: "M20 6 9 17l-5-5" }
      : r.status === "theaters" ? { bg: "rgba(245,166,35,0.15)", fg: "#f5a623", icon: "M2 7h20M7 7v14M17 7v14M2 7l2-4h16l2 4M2 21h20" }
      : { bg: "rgba(123,140,255,0.16)", fg: "#9db0ff", icon: "M8 2v4M16 2v4M3 9h18M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z" };
    const text =
      r.status === "available" ? (r.label || "Available to request")
      : r.status === "theaters" ? (r.label || "In theaters now")
      : `Coming ${r.label || "soon"}`;
    return (
      <div className={`flex ${center ? "justify-center" : ""}`}>
        <span className="inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-[13px] font-bold" style={{ background: theme.bg, color: theme.fg }}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={theme.icon} /></svg>
          {text}
        </span>
      </div>
    );
  };

  const title = cleanTitle(it.title);
  const playBtn = (cls: string, ico: number) => it.missing ? (
    <button onClick={doRequest} disabled={reqState === "sending" || reqState === "done"} className={cls + " disabled:opacity-80"}
      style={reqState === "done" ? { background: "rgba(56,211,159,0.18)", color: "#38d39f" } : { background: "var(--ai,linear-gradient(135deg,#8b6cff,#d16bff))", color: "#fff", boxShadow: "0 12px 30px -10px rgba(139,108,255,0.8)" }}>
      <svg width={ico} height={ico} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d={reqState === "done" ? "M20 6 9 17l-5-5" : "M12 5v14M5 12h14"} strokeLinecap="round" strokeLinejoin="round" /></svg>
      {reqLabel}
    </button>
  ) : (
    <Link to={playTo} onMouseEnter={() => warmPlay(playWarmId)} onTouchStart={() => warmPlay(playWarmId)} className={cls + " bg-white text-black hover:bg-white/90"}>
      <svg width={ico} height={ico} viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
      {playLabel}
    </Link>
  );

  // Manage (owner / full-access only): release search or episode manager, plus artwork / match.
  // On a phone the same menu is "More" for everyone: Favorite and Not for me live in it, so the
  // row under Play is four round buttons at most. The owner's tools follow underneath.
  const menuRow = "flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[14px] font-semibold transition hover:bg-white/8";
  const ManageMenu = ({ up = false, more = false }: { up?: boolean; more?: boolean }) => manageOpen ? (
    <>
      <div className="fixed inset-0 z-[70]" onClick={() => setManageOpen(false)} />
      <div className={`absolute right-0 z-[71] w-[236px] overflow-hidden rounded-2xl p-1.5 ${up ? "bottom-full mb-2" : "top-full mt-2"}`} style={{ background: "var(--glass-sheet), rgba(15,14,25,0.9)", backdropFilter: "var(--glass-blur)", WebkitBackdropFilter: "var(--glass-blur)", border: "1px solid rgba(255,255,255,0.1)", boxShadow: "0 20px 60px rgba(0,0,0,0.6)" }}>
        {more ? (
          <>
            <button onClick={() => { setManageOpen(false); toggleFav(); }} aria-pressed={isFav} className={menuRow} style={{ color: "var(--color-fog-100)" }}>
              <HeartIcon filled={isFav} />{isFav ? "Remove from Favorites" : "Favorite"}
            </button>
            <button onClick={() => { setManageOpen(false); rate("down"); }} aria-pressed={curRated === "down"} className={menuRow} style={{ color: "var(--color-fog-100)" }}>
              <ThumbIcon down />{curRated === "down" ? "Undo Not for me" : "Not for me"}
            </button>
          </>
        ) : null}
        {!canManage ? null : <>
        {it.homeVideo ? null : <button onClick={() => { setManageOpen(false); openManage(); }} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[14px] font-semibold transition hover:bg-white/8" style={{ color: "var(--color-fog-100)" }}>
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" strokeLinecap="round" /></svg>
          {manageLabel}
        </button>}
        <button onClick={(e) => { setManageOpen(false); itemMenu.open({ type: "item", id: it.id, title: it.title, poster: it.poster ?? null, year: it.year ?? null, kind: it.kind, progress: it.progress, missing: it.missing, tmdb: it.tmdb }, e.clientX, e.clientY); }}
          className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[14px] font-semibold transition hover:bg-white/8" style={{ color: "var(--color-fog-100)" }}>
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="4" width="18" height="16" rx="2.5" /><path d="m3 16 5-5 4 4 3-3 6 6" strokeLinejoin="round" /></svg>
          Artwork, match &amp; more
        </button>
        </>}
      </div>
    </>
  ) : null;

  const modals = (
    <>
      {mgr === "release" && it.tmdb ? <ReleaseSearchModal tmdb={it.tmdb} type={it.kind === "show" ? "tv" : "movie"} title={it.title || "this title"} onClose={() => setMgr(null)} /> : null}
      {mgr === "show" && it.tmdb ? <ShowManageModal tmdb={it.tmdb} title={it.title || "this show"} onClose={() => setMgr(null)} /> : null}
    </>
  );

  const hasTrailer = !!found || (!!it.trailer && found !== null);
  const rolling = playing && film;
  const Film = trailer ? (
    <TrailerVideo key={`${trailer.key}:${run}`} trailer={trailer} play={playing} sound={!quiet} onBlocked={() => setQuiet(true)} glow={glow} focusY={0.4}
      onReady={() => setFilm(true)} onEnd={stopTrailer} />
  ) : null;
  const trailerIcon = (n: number) => playing
    ? <svg width={n} height={n} viewBox="0 0 24 24" fill="currentColor" aria-hidden><rect x="6" y="6" width="12" height="12" rx="2.5" /></svg>
    : <svg width={n} height={n} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="M10 9l5 3-5 3V9z" fill="currentColor" stroke="none" /></svg>;
  const sound = (size?: number, cls = "fade-in", style?: React.CSSProperties) => rolling ? <SoundButton size={size} className={cls} style={style} on={!quiet} onSet={(v) => setQuiet(!v)} /> : null;

  // ---------------------------------------------------------------- PHONE
  if (isPhone)
    return (
      <div className="relative min-h-screen pb-24" style={{ background: "#000" }}>
        {/* full-bleed backdrop dissolving to black — the details flow out of it. The trailer
            plays at its own wide shape across the top, never cropped to a sliver. */}
        <div className="relative w-full overflow-hidden" style={{ height: "68vh", minHeight: 500 }}>
          <div className="absolute inset-0 transition-opacity duration-[1100ms]" style={{ opacity: rolling ? 0 : 1 }}>
            {it.art ? (
              <Img src={it.art} alt="" fetchPriority="high" className="h-full w-full object-cover" style={{ objectPosition: `${it.artFocus ?? 50}% 28%` }} />
            ) : it.poster ? (
              <Img src={it.poster} alt="" className="h-full w-full object-cover object-top" />
            ) : null}
          </div>
          <canvas ref={glow} width={24} height={18} aria-hidden className="phone-glow" style={{ opacity: rolling ? 0.6 : 0 }} />
          {Film ? <div className="trailer-window transition-opacity duration-[1100ms]" style={{ opacity: rolling ? 1 : 0 }}>{Film}</div> : null}
          <div className="pointer-events-none absolute inset-x-0 top-0 h-32" style={{ background: "linear-gradient(to bottom, rgba(0,0,0,0.72), transparent)" }} />
          <div className="pointer-events-none absolute inset-0 transition-opacity duration-[1100ms]" style={{ opacity: rolling ? 0 : 1, background: "linear-gradient(to top, #000 0%, #000 6%, rgba(0,0,0,0.92) 22%, rgba(0,0,0,0.5) 46%, rgba(0,0,0,0.12) 68%, transparent 86%)" }} />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24" style={{ background: "linear-gradient(to top, #000, transparent)" }} />
          {sound(40, "fade-in absolute right-4 z-20", { top: "calc(env(safe-area-inset-top, 0px) + var(--under-bar, 72px))" })}
          <Back />
          <div className="absolute inset-x-0 bottom-0 flex flex-col items-center px-4 pb-9 text-center">
            {it.logo ? (
              <Img src={it.logo} alt={title} className="max-h-[150px] w-auto max-w-[90%] object-contain" style={{ filter: "drop-shadow(0 10px 32px rgba(0,0,0,0.98))" }} />
            ) : (
              <h1 className="font-display text-[46px] font-semibold leading-[0.96] tracking-[-0.01em]" style={{ textShadow: "0 4px 26px rgba(0,0,0,0.95)", textWrap: "balance" }}>{title}</h1>
            )}
            <div className="mt-4"><Meta center genres={2} /></div>
          </div>
        </div>

        <div className="hero-in px-4 pt-5">
          <div className="flex items-stretch gap-2.5">
            {playBtn("flex flex-1 items-center justify-center gap-2 rounded-2xl py-3.5 text-[16px] font-extrabold transition active:scale-[0.98]", 19)}
            {hasTrailer ? (
              <button onClick={toggleTrailer} aria-pressed={playing} className="flex shrink-0 items-center justify-center gap-2 rounded-2xl px-5 py-3.5 text-[15px] font-bold transition active:scale-[0.97]" style={{ background: "rgba(255,255,255,0.13)", color: "var(--color-fog-100)" }}>
                {trailerIcon(18)}
                {playing ? "Stop" : "Trailer"}
              </button>
            ) : null}
          </div>
          {!it.missing && (nextEp ? nextEp.resume : it.progress) ? (
            <div className="mt-3 h-1 w-full overflow-hidden rounded-full" style={{ background: "rgba(255,255,255,0.14)" }}>
              <div className="h-full rounded-full" style={{ width: `${nextEp ? nextEp.progress : it.progress}%`, background: "var(--color-brand)" }} />
            </div>
          ) : null}
          {it.missing ? (
            it.release && it.release.status !== "unknown"
              ? <div className="mt-3"><ReleaseBadge center /></div>
              : <div className="mt-2.5 text-center text-[12.5px] font-semibold" style={{ color: "var(--color-fog-500)" }}>Not in your library yet</div>
          ) : null}

          <div className="mt-5 flex items-start justify-around">
            <CircleAction label={inWl ? "In My List" : "My List"} onClick={toggleWl} active={inWl}><BookmarkIcon filled={inWl} /></CircleAction>
            <CircleAction label={curRated === "up" ? "Liked" : "Like"} onClick={() => rate("up")} active={curRated === "up"}><ThumbIcon /></CircleAction>
            {!it.missing && it.kind !== "show" ? <DownloadButton look="circle" meta={{ id: it.id, title, sub: it.year ? String(it.year) : "", poster: it.poster }} /> : null}
            <div className="relative" ref={moreRef}>
              <CircleAction label="More" onClick={() => setManageOpen((v) => !v)} active={manageOpen}><svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.9" /><circle cx="12" cy="12" r="1.9" /><circle cx="19" cy="12" r="1.9" /></svg></CircleAction>
              <ManageMenu more up={!!moreRef.current && moreRef.current.getBoundingClientRect().bottom + 230 > window.innerHeight} />
            </div>
          </div>

          {it.summary ? <p className="mt-6 text-[15px] leading-relaxed" style={{ color: "var(--color-fog-300)" }}>{it.summary}</p> : null}
          <div className="flex"><NextSeason /></div>
          {it.kind === "show" ? <Episodes id={id!} start={nextEp?.season} tmdb={canManage ? it.tmdb : null} manage={canManage} show={{ title, poster: it.poster }} /> : null}
          <div className="mt-6"><Facts /></div>
          <Cast />
          <MoreLikeThis it={it} />
        </div>
        {modals}
      </div>
    );

  // ---------------------------------------------------------------- DESKTOP
  // One big picture with the story and the buttons on it; the trailer takes it over and the
  // words step back. Episodes, cast, details and "More Like This" follow underneath.
  const pill = "inline-flex items-center gap-2 rounded-full px-5 py-3 text-[14.5px] font-bold transition active:scale-[0.98]";
  const ghost = (active?: boolean) => (active ? { background: "#fff", color: "#000" } : { background: "rgba(255,255,255,0.12)", color: "var(--color-fog-100)" });
  return (
    <div className="relative min-h-screen pb-24" style={{ background: "#000" }}>
      <canvas ref={glow} width={24} height={14} aria-hidden className="hero-glow title-glow" style={{ opacity: rolling && trailer ? 0.42 : 0 }} />
      <section className="title-hero relative w-full overflow-hidden">
        <div className="hero-melt absolute inset-0">
        <div className="absolute inset-0">{it.art && <Img src={it.art} alt="" fetchPriority="high" className={`h-full w-full object-cover ${rolling ? "" : "hero-drift"}`} style={{ objectPosition: "center 22%" }} />}</div>
        {Film ? <div className="pointer-events-none absolute inset-0 transition-opacity duration-[1200ms]" style={{ opacity: rolling ? 1 : 0 }}>{Film}</div> : null}
        <div className="pointer-events-none absolute inset-0" style={{ background: "var(--shade-up)" }} />
        <div className="pointer-events-none absolute inset-0 transition-opacity duration-[1200ms]" style={{ opacity: rolling ? 0.42 : 1, background: "linear-gradient(to right, rgba(7,7,10,0.9) 0%, rgba(7,7,10,0.5) 36%, transparent 68%)" }} />
        </div>
        <Back />
        <div className="home-wide relative z-10 flex min-h-[inherit] flex-col justify-end px-4 pb-10 pt-32 sm:px-8">
          <div className="min-w-0">
            <div className={`hero-mark w-fit ${rolling ? "is-small" : ""}`}>
              {it.logo ? (
                <Img src={it.logo} alt={title} className="max-h-[200px] w-auto max-w-[540px] object-contain object-left drop-shadow-2xl lg:max-h-[240px]" />
              ) : (
                <h1 className="font-display text-6xl font-extrabold tracking-tight" style={{ textWrap: "balance" }}>{title}</h1>
              )}
            </div>
            <div className="mt-5"><Meta /></div>
            <div className={`hero-words ${rolling ? "is-away" : ""}`}><div>
              {it.summary ? <p className="clamp-4 max-w-2xl pt-4 text-[16px] leading-relaxed" style={{ color: "var(--color-fog-300)" }}>{it.summary}</p> : null}
              <NextSeason />
            </div></div>
            <div className="mt-6 flex flex-wrap items-center gap-2.5">
              {playBtn("inline-flex items-center gap-2 rounded-full px-7 py-3 text-[15px] font-bold transition active:scale-[0.98]", 16)}
              {hasTrailer ? (
                <button onClick={toggleTrailer} aria-pressed={playing} className={pill} style={ghost(playing)}>
                  {trailerIcon(17)}{playing ? "Stop" : "Trailer"}
                </button>
              ) : null}
              <button onClick={toggleWl} aria-pressed={inWl} className={pill} style={ghost(inWl)}><BookmarkIcon filled={inWl} />{inWl ? "In My List" : "My List"}</button>
              <button onClick={toggleFav} aria-pressed={isFav} className={pill} style={ghost(isFav)}><HeartIcon filled={isFav} />{isFav ? "Favorited" : "Favorite"}</button>
              {!it.missing && it.kind !== "show" ? <DownloadButton look="pill" meta={{ id: it.id, title, sub: it.year ? String(it.year) : "", poster: it.poster }} /> : null}
              {/* one rating control instead of two separate unlabeled circles */}
              <div className="inline-flex items-center rounded-full p-1" style={{ background: "rgba(255,255,255,0.12)" }} role="group" aria-label="Rate this title">
                <button onClick={() => rate("up")} aria-pressed={curRated === "up"} aria-label="I like this" title="I like this" className="grid h-10 w-11 place-items-center rounded-full transition" style={curRated === "up" ? { background: "#fff", color: "#000" } : { color: "var(--color-fog-100)" }}><ThumbIcon /></button>
                <button onClick={() => rate("down")} aria-pressed={curRated === "down"} aria-label="Not for me" title="Not for me" className="grid h-10 w-11 place-items-center rounded-full transition" style={curRated === "down" ? { background: "#fff", color: "#000" } : { color: "var(--color-fog-100)" }}><ThumbIcon down /></button>
              </div>
              {canManage ? (
                <div className="relative">
                  <button onClick={() => setManageOpen((v) => !v)} aria-expanded={manageOpen} className={pill} style={ghost(manageOpen)}>
                    Manage<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6"><path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  </button>
                  <ManageMenu />
                </div>
              ) : null}
              {it.missing ? <ReleaseBadge /> : null}
            </div>
            {!it.missing && (nextEp ? nextEp.resume : it.progress) ? (
              <div className="mt-4 h-1 w-full max-w-md overflow-hidden rounded-full" style={{ background: "rgba(255,255,255,0.14)" }}>
                <div className="h-full rounded-full" style={{ width: `${nextEp ? nextEp.progress : it.progress}%`, background: "var(--color-brand)" }} />
              </div>
            ) : null}
          </div>
          <div className="absolute bottom-10 right-8 z-10 flex gap-3">
            {sound()}
          </div>
        </div>
      </section>
      <div className="home-wide relative z-10 px-4 pt-2 sm:px-8">
        {it.kind === "show" ? <Episodes id={id!} start={nextEp?.season} tmdb={canManage ? it.tmdb : null} manage={canManage} show={{ title, poster: it.poster }} /> : null}
        <Cast />
        <MoreLikeThis it={it} />
        <section className="mt-12 grid gap-x-14 gap-y-6 lg:grid-cols-[minmax(0,1fr)_420px]">
          <div>
            <h2 className="mb-3 text-[20px] font-bold tracking-[-0.01em]">About {title}</h2>
            {it.tagline ? <p className="mb-2 text-[15px] italic" style={{ color: "var(--color-fog-500)" }}>{it.tagline}</p> : null}
            {it.summary ? <p className="max-w-3xl text-[15.5px] leading-relaxed" style={{ color: "var(--color-fog-300)" }}>{it.summary}</p> : null}
          </div>
          <aside><Facts /></aside>
        </section>
      </div>
      {modals}
    </div>
  );
}

function CastAvatar({ c }: { c: { name: string; role: string; thumb: string | null } }) {
  const [err, setErr] = useState(false);
  const initials = c.name.split(" ").filter(Boolean).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  return (
    <Link to={`/person/${encodeURIComponent(c.name)}`} className="group block w-[88px] shrink-0 text-center">
      <div className="mx-auto h-[88px] w-[88px] overflow-hidden rounded-full ring-1 ring-white/10 transition group-hover:ring-2 group-hover:ring-white/40" style={{ background: "linear-gradient(140deg, #3a2f6b, #191826)" }}>
        {c.thumb && !err ? (
          <Img src={c.thumb} alt="" loading="lazy" onError={() => setErr(true)} className="h-full w-full object-cover transition group-hover:scale-105" />
        ) : (
          <div className="grid h-full w-full place-items-center text-[20px] font-bold" style={{ color: "rgba(255,255,255,0.88)" }}>{initials}</div>
        )}
      </div>
      <div className="mt-2 line-clamp-2 text-[12px] font-semibold leading-tight transition group-hover:underline" style={{ color: "var(--color-fog-100)" }}>{c.name}</div>
      <div className="line-clamp-1 text-[11px]" style={{ color: "var(--color-fog-500)" }}>{c.role}</div>
    </Link>
  );
}

function CircleAction({ children, label, onClick, active }: { children: React.ReactNode; label: string; onClick?: () => void; active?: boolean }) {
  return (
    <button onClick={onClick} className="flex flex-col items-center gap-1.5 text-white transition active:scale-95" aria-label={label}>
      <span className="grid h-12 w-12 place-items-center rounded-full" style={active ? { background: "#fff", color: "#000" } : { background: "rgba(255,255,255,0.12)" }}>{children}</span>
      <span className="text-[11.5px] font-semibold" style={{ color: "var(--color-fog-400,#9a9ab0)" }}>{label}</span>
    </button>
  );
}

function MoreLikeThis({ it }: { it: Item }) {
  const genre = it.genres?.[0];
  const kind = it.kind === "show" ? "shows" : "movies";
  const { data } = useQuery({ queryKey: ["morelike", kind, genre, it.id], queryFn: () => api.library(kind, { genre: genre || "", sort: "rating", size: 18 }), enabled: !!genre });
  const items = (data?.items ?? []).filter((x) => x.id !== it.id).slice(0, 14);
  if (!items.length) return null;
  return (
    <div className="mt-10 w-full text-left">
      <h2 className="mb-4 text-[20px] font-bold tracking-[-0.01em]">More Like This</h2>
      <div className="rail-in"><Rail>
        {items.map((x) => <PosterCard key={x.id} item={x} />)}
      </Rail></div>
    </div>
  );
}

function Episodes({ id, start, tmdb, show, manage }: { id: string; start?: number | null; tmdb?: number | null; manage?: boolean; show?: { title: string; poster?: string | null } }) {
  const [sp] = useSearchParams();
  // Right-click or press-and-hold a season or an episode of a show Marquee indexed itself: the
  // same menu the cards have (an episode: play, watched, its picture; a season: its poster).
  const partMenu = useItemMenu();
  const own = id.startsWith("fs-");
  const lp = useRef({ timer: 0, fired: false, x: 0, y: 0 });
  const held = (t: MenuTarget) => ({
    onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); partMenu.open(t, e.clientX, e.clientY); },
    onTouchStart: (e: React.TouchEvent) => {
      const p = e.touches[0]; lp.current.fired = false; lp.current.x = p.clientX; lp.current.y = p.clientY;
      clearTimeout(lp.current.timer);
      lp.current.timer = window.setTimeout(() => { lp.current.fired = true; partMenu.open(t, lp.current.x, lp.current.y); }, 480);
    },
    onTouchMove: (e: React.TouchEvent) => { const p = e.touches[0]; if (Math.abs(p.clientX - lp.current.x) > 10 || Math.abs(p.clientY - lp.current.y) > 10) clearTimeout(lp.current.timer); },
    onTouchEnd: () => clearTimeout(lp.current.timer),
    onTouchCancel: () => clearTimeout(lp.current.timer),
  });
  // the tap that ends a press-and-hold must not also play the episode or switch season
  const heldClick = (e: React.MouseEvent) => { if (lp.current.fired) { lp.current.fired = false; e.preventDefault(); e.stopPropagation(); return true; } return false; };
  const wantSeason = sp.get("s") != null && sp.get("s") !== "" ? Number(sp.get("s")) : null;
  const { data } = useQuery({ queryKey: ["seasons", id], queryFn: () => api.seasons(id) });
  const owned = data?.seasons ?? [];
  // Owner only: what Sonarr says the show has, so gaps can be downloaded from here.
  const [asked, setAsked] = useState<Set<string>>(new Set());
  const [note, setNote] = useState<string | null>(null);
  const gridQ = useQuery({ queryKey: ["show-grid", tmdb], queryFn: () => api.studioShowGrid(tmdb!), enabled: !!tmdb, refetchInterval: asked.size ? 15_000 : false });
  const grid = (gridQ.data?.seasons ?? []).filter((g) => g.season > 0 && (g.missing > 0 || g.upcoming > 0));
  const gridOf = (n: number) => grid.find((g) => g.season === n);
  // Seasons you own, plus seasons that exist but are not here yet.
  const seasons = [...owned, ...grid.filter((g) => !owned.some((s) => s.season === g.season)).map((g) => ({ season: g.season, episodes: [] as typeof owned[number]["episodes"] }))]
    .sort((a, b) => (a.season || 999) - (b.season || 999));
  const get = async (key: string, season?: number, episode?: number) => {
    if (!tmdb || asked.has(key)) return;
    setAsked((s) => new Set(s).add(key)); setNote(null);
    const r = await api.studioShowGet(tmdb, season, episode).catch(() => ({ ok: false } as { ok: boolean; error?: string }));
    if (!r.ok) { setAsked((s) => { const n = new Set(s); n.delete(key); return n; }); setNote(r.error || "Couldn't start the download."); }
    setTimeout(() => gridQ.refetch(), 4000);
  };
  const [sel, setSel] = useState<number | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (seasons.length && sel === null) {
      // opened from a universe "Episodes 8–10" run → jump straight to that season + scroll to it
      // …otherwise open on the season you're up to (the one Play will start), not always Season 1
      const target = wantSeason != null && seasons.some((s) => s.season === wantSeason) ? wantSeason
        : start != null && seasons.some((s) => s.season === start) ? start : seasons[0].season;
      setSel(target);
      if (wantSeason != null) setTimeout(() => ref.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 120);
    }
  }, [seasons.length, sel, wantSeason]);
  if (!seasons.length) return null;
  const cur = seasons.find((s) => s.season === sel) ?? seasons[0];
  const g = cur ? gridOf(cur.season) : undefined;
  const gaps = (g?.episodes ?? []).filter((e) => !e.hasFile && !cur.episodes.some((o) => o.episode === e.episode));
  const allMissing = gridQ.data?.missing ?? 0;
  const seasonAsked = !!cur && (asked.has("all") || asked.has(`s${cur.season}`));
  const rows = [...cur.episodes.map((ep) => ({ n: ep.episode, ep, gap: null as null | typeof gaps[number] })), ...gaps.map((gp) => ({ n: gp.episode, ep: null, gap: gp }))].sort((a, b) => a.n - b.n);
  const fmtAir = (a: string) => { const t = Date.parse(a + "T00:00:00"); return isNaN(t) ? "" : new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }); };
  return (
    <div className="mt-9" ref={ref}>
      <div className="mb-4 flex items-center gap-4">
        <h2 className="shrink-0 font-display text-[21px] font-bold">Episodes</h2>
        <div className="rail -mr-4 flex min-w-0 gap-1.5 overflow-x-auto pr-4 sm:-mr-8 sm:pr-8">
          {seasons.map((s) => (
            <button key={s.season} onClick={(e) => { if (!heldClick(e)) setSel(s.season); }} aria-pressed={cur?.season === s.season}
              {...(own && manage && s.episodes.length ? held({ type: "season", id: `fs-s:${id}:${s.season}`, title: s.season === 0 ? "Specials" : `Season ${s.season}`, sub: show?.title, poster: (s as { poster?: string }).poster || show?.poster }) : {})}
              ref={cur?.season === s.season ? (el) => { const row = el?.parentElement; if (el && row && (el.offsetLeft < row.scrollLeft || el.offsetLeft + el.offsetWidth > row.scrollLeft + row.clientWidth)) row.scrollLeft = el.offsetLeft - 16; } : undefined}
              className="shrink-0 rounded-full px-3.5 py-1.5 text-[13px] font-bold transition"
              style={cur?.season === s.season ? { background: "#fff", color: "#000" } : { background: "rgba(255,255,255,0.08)", color: "var(--color-fog-300)" }}>
              {s.season === 0 ? "Specials" : `Season ${s.season}`}
              {gridOf(s.season)?.missing ? <span className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full align-middle" style={{ background: "#f2c14e" }} aria-label="episodes missing" /> : null}
            </button>
          ))}
        </div>
      </div>
      {g && g.missing > 0 ? (
        <div className="glass mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-2xl px-4 py-3">
          <div className="min-w-0 text-[13.5px] font-semibold">
            {g.missing === g.total - g.upcoming && !cur.episodes.length ? "You don't have this season" : `${g.missing} episode${g.missing === 1 ? "" : "s"} missing`}
            {g.queued ? <span style={{ color: "var(--color-fog-500)" }}> · {g.queued} downloading</span> : null}
            {(() => { const n = (g.episodes ?? []).filter((e) => e.aired && !e.hasFile && !e.queued && e.monitored).length; return n ? <span style={{ color: "var(--color-fog-500)" }}> · {n} requested</span> : null; })()}
          </div>
          <div className="flex items-center gap-2">
            {allMissing > g.missing ? (
              <button onClick={() => get("all")} disabled={asked.has("all")} className="rounded-full px-3.5 py-2 text-[12.5px] font-bold ring-1 ring-white/15 transition disabled:opacity-60" style={{ color: "var(--color-fog-200)" }}>{asked.has("all") ? "Searching…" : `Download all ${allMissing}`}</button>
            ) : null}
            <button onClick={() => get(`s${cur.season}`, cur.season)} disabled={seasonAsked || g.queued >= g.missing} className="rounded-full px-4 py-2 text-[12.5px] font-bold text-black transition disabled:opacity-60" style={{ background: "#fff" }}>{g.queued >= g.missing ? "Downloading" : seasonAsked ? "Searching…" : "Download season"}</button>
          </div>
        </div>
      ) : null}
      {note ? <div className="mb-3 text-[12.5px] font-semibold" style={{ color: "#ff9a9a" }}>{note}</div> : null}
      <div className="flex flex-col gap-2.5">
        {rows.map(({ ep, gap }) => gap ? (
          <div key={`gap-${gap.episode}`} className="flex items-center gap-3.5 rounded-2xl p-2">
            <div className="relative grid aspect-video w-[128px] shrink-0 place-items-center overflow-hidden rounded-xl ring-1 ring-white/[0.08] sm:w-[178px]" style={{ background: "var(--glass-field)" }}>
              <span className="text-[11.5px] font-bold" style={{ color: gap.queued ? "#38d39f" : gap.monitored ? "#b9a6ff" : "var(--color-fog-500)" }}>{gap.queued ? "Downloading" : gap.aired ? (gap.monitored ? "Requested" : "Not here yet") : gap.monitored ? "Not out yet · Requested" : "Not out yet"}</span>
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-[12px] font-bold" style={{ color: "var(--color-fog-500)" }}>
                <span className="whitespace-nowrap">Episode {gap.episode}</span>
                {gap.airDate ? <span className="hidden whitespace-nowrap sm:inline">· {gap.aired ? fmtAir(gap.airDate) : `Airs ${fmtAir(gap.airDate)}`}</span> : null}
              </div>
              <h3 className="line-clamp-1 text-[14.5px] font-bold leading-snug sm:text-[16px]" style={{ color: "var(--color-fog-300)" }}>{gap.title || "To be announced"}</h3>
              {gap.airDate ? <div className="mt-0.5 text-[12px] font-semibold sm:hidden" style={{ color: "var(--color-fog-500)" }}>{gap.aired ? fmtAir(gap.airDate) : `Airs ${fmtAir(gap.airDate)}`}</div> : null}
            </div>
            {gap.aired && !gap.queued ? (() => { const k = `e${cur.season}x${gap.episode}`; const on = asked.has(k) || seasonAsked; return (
              <button onClick={() => get(k, cur.season, gap.episode)} disabled={on} className="shrink-0 rounded-full px-3.5 py-2 text-[12.5px] font-bold ring-1 ring-white/15 transition hover:bg-white/10 disabled:opacity-60" style={{ color: "var(--color-fog-100)" }}>{on ? "Searching…" : gap.monitored ? "Search again" : "Download"}</button>
            ); })() : null}
          </div>
        ) : ep ? (
          <Link key={ep.id} to={`/watch/${ep.id}`} onClick={heldClick} className="group flex items-center gap-3.5 rounded-2xl p-2 transition hover:bg-white/[0.05]"
            {...(ep.id.startsWith("fs-ep-") ? held({ type: "episode", id: ep.id, title: ep.title || `Episode ${ep.episode}`, sub: `${show?.title ? show.title + " · " : ""}S${cur.season} · E${ep.episode}`, poster: ep.still, progress: ep.progress > 2 && ep.progress < 98 ? ep.progress : 0 }) : {})}>
            <div className="card-elev relative aspect-video w-[128px] shrink-0 overflow-hidden rounded-xl ring-1 ring-white/[0.06] sm:w-[178px]" style={{ background: "var(--color-ink-800)" }}>
              {ep.still ? <Img src={ep.still} alt="" loading="lazy" className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105" /> : null}
              <div className="pointer-events-none absolute inset-0 grid place-items-center bg-black/25 opacity-0 transition-opacity group-hover:opacity-100">
                <div className="grid h-9 w-9 place-items-center rounded-full bg-white/95"><svg width="15" height="15" viewBox="0 0 24 24" fill="black"><path d="M8 5v14l11-7z" /></svg></div>
              </div>
              {ep.watched ? <span className="absolute right-1.5 top-1.5 grid h-5 w-5 place-items-center rounded-full bg-black/65 text-white"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"><path d="m5 12 5 5 9-11" strokeLinecap="round" strokeLinejoin="round" /></svg></span> : null}
              {ep.progress > 2 && ep.progress < 98 ? <div className="absolute inset-x-0 bottom-0 h-1 bg-white/25"><div className="h-full" style={{ width: `${ep.progress}%`, background: "var(--color-brand)" }} /></div> : null}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-[12px] font-bold" style={{ color: "var(--color-fog-400,#9a9ab0)" }}>
                <span>Episode {ep.episode}</span>
                {ep.duration ? <span style={{ color: "var(--color-fog-500)" }}>· {runtime(ep.duration)}</span> : null}
                {ep.air ? <span className="hidden sm:inline" style={{ color: "var(--color-fog-600,#6a6a80)" }}>· {fmtAir(ep.air)}</span> : null}
              </div>
              <h3 className="line-clamp-1 text-[14.5px] font-bold leading-snug sm:text-[16px]">{ep.title}</h3>
              {ep.summary ? <p className="line-clamp-2 mt-1 max-w-2xl text-[12.5px] leading-relaxed" style={{ color: "var(--color-fog-500)" }}>{ep.summary}</p> : null}
            </div>
            <DownloadButton look="icon" meta={{ id: ep.id, title: ep.title || `Episode ${ep.episode}`,
              sub: `${show?.title ? show.title + " · " : ""}S${cur.season} · E${ep.episode}`, poster: show?.poster }} />
          </Link>
        ) : null)}
      </div>
    </div>
  );
}

// silence unused import in some builds
export type { Item };
