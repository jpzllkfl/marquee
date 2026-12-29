import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import Hls from "hls.js";
import { api, fmtTime } from "../lib/api";
import type { PlayInfo, NextEpisode, FilterCut, StreamStopped } from "../lib/api";
import ScreenTimeGate, { useScreenTime } from "../components/ScreenTimeGate";
import { useParty } from "../lib/party";
import PartyPanel, { PartyIcon } from "../components/PartyPanel";
import CinemaPreroll from "../components/CinemaPreroll";
import { useCinemaGate } from "../lib/cinema";
import { hushThemeMusic } from "../lib/themeMusic";
import Img from "../components/Img";

type Menu = null | "settings" | "quality" | "audio" | "subs" | "substyle" | "speed" | "chapters" | "help" | "sleep" | "filter";
type FilterLvl = "" | "off" | "language" | "family";   // "" = use the profile's own filter
const FILTER_LEVELS: { v: FilterLvl; label: string; sub: string }[] = [
  { v: "", label: "Use profile setting", sub: "Follow this profile's content filter" },
  { v: "off", label: "Off", sub: "Nothing filtered" },
  { v: "language", label: "Mute language", sub: "Silence profanity only" },
  { v: "family", label: "Family (language + scenes)", sub: "Mute profanity + skip flagged scenes" },
];
const SCENE_PICK: { k: string; label: string }[] = [
  { k: "violence", label: "Violence" }, { k: "sexual", label: "Sexual / nudity" },
  { k: "gore", label: "Gore" }, { k: "drugs", label: "Drug use" }, { k: "scary", label: "Scary / intense" },
];
type SubStyle = { size: number; color: string; bg: number };
const SUB_STYLE_DEFAULT: SubStyle = { size: 100, color: "#ffffff", bg: 0.4 };
const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
const SLEEPS = [15, 30, 45, 60];
const LS = { vol: "mgx.vol", muted: "mgx.muted", rate: "mgx.rate", pos: (id: string) => `mgx.pos.${id}`,
  substyle: "mgx.substyle", track: (show: string) => `mgx.track.${show}`, familyFilter: "mgx.familyfilter" };
const loadSubStyle = (): SubStyle => { try { return { ...SUB_STYLE_DEFAULT, ...JSON.parse(localStorage.getItem(LS.substyle) || "{}") }; } catch { return SUB_STYLE_DEFAULT; } };

// Consecutive auto-advanced episodes with no user input -> "Still watching?" prompt.
// Kept in sessionStorage so it survives the per-episode page navigations.
const SW_KEY = "mgx.autoplayStreak";
const SW_LIMIT = 3;
const getStreak = () => { try { return Number(sessionStorage.getItem(SW_KEY) || 0); } catch { return 0; } };
const setStreak = (n: number) => { try { sessionStorage.setItem(SW_KEY, String(n)); } catch { /* ignore */ } };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const W = window as any;

// The sound track to start on: the language picked last time for this series, else English
// when the file leads with another language.
function startAudio(info: PlayInfo, pick: { audio?: number; lang?: string } | null): number {
  if (pick?.lang) {
    const m = info.audio.find((a) => (a.lang || "").toLowerCase() === pick.lang);
    if (m) return m.index;
  } else if (pick && typeof pick.audio === "number" && pick.audio > 0 && info.audio.some((a) => a.index === pick.audio)) {
    return pick.audio;
  }
  return info.audioDefault ?? 0;
}

export default function Watch() {
  const { id } = useParams();
  useEffect(hushThemeMusic, []);                          // the page's theme music stops for the film
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const liveCh = sp.get("live") === "1" ? (sp.get("ch") || "") : "";
  const isLive = !!liveCh;
  const liveStart = Number(sp.get("t") || 0);
  const [liveInfo, setLiveInfo] = useState<{ name: string; accent: string; nextTitle?: string } | null>(null);
  const [chList, setChList] = useState<{ id: string; name: string; num: number; accent: string }[]>([]);
  const [chBar, setChBar] = useState<{ num: number; name: string; accent: string; title: string; next?: string } | null>(null);
  const chBarTimer = useRef<number | undefined>(undefined);
  const prevChRef = useRef<string>("");
  const wrapRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const noOrig = useRef(false);          // the file's own picture failed here: re-encoded from now on
  useEffect(() => { noOrig.current = false; }, [id]);
  const hideTimer = useRef<number | undefined>(undefined);

  const { data: it } = useQuery({ queryKey: ["item", id], queryFn: () => api.item(id!) });
  const screenTime = useScreenTime(id, videoRef);   // a child's daily limit + bedtime (nothing for anyone else)
  const { data: info } = useQuery<PlayInfo>({ queryKey: ["playinfo", id], queryFn: () => api.playinfo(id!) });
  const infoNow = useRef(info);
  infoNow.current = info;
  const cinema = useCinemaGate(id, it, info, { live: isLive, party: !!sp.get("party") });   // cinema mode: the film does not start while cinema.hold

  const [ready, setReady] = useState(false);
  const [prep, setPrep] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [err, setErr] = useState(false);
  // The owner pressed Stop on this stream in Studio: the server sends no more of it and says
  // so on the next progress report. The player lets go of the video and shows why.
  const [ownerStop, setOwnerStop] = useState<{ reason: string } | null>(null);
  const stopAsked = useRef(0);
  useEffect(() => { setOwnerStop(null); }, [id]);
  const stoppedByOwner = useCallback((r: StreamStopped | null | void) => {
    if (!r || !r.stopped) return;
    const v = videoRef.current;
    if (hlsRef.current) { hlsRef.current.destroy(); hlsRef.current = null; }
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (v as any)?.webkitExitFullscreen?.();
      if (document.pictureInPictureElement) void document.exitPictureInPicture();
    } catch { /* not in either */ }
    if (v) { v.pause(); v.removeAttribute("src"); v.load(); }
    setOwnerStop({ reason: (r.reason || "").trim() });
  }, []);
  const [playing, setPlaying] = useState(false);
  const [t, setT] = useState(0);
  const [dur, setDur] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [vol, setVol] = useState(() => Number(localStorage.getItem(LS.vol) ?? 1));
  const [muted, setMuted] = useState(() => localStorage.getItem(LS.muted) === "1");
  const [rate, setRate] = useState(() => Number(localStorage.getItem(LS.rate) ?? 1));
  const [fs, setFs] = useState(false);
  const [pip, setPip] = useState(false);
  const [menu, setMenu] = useState<Menu>(null);
  const [showUI, setShowUI] = useState(true);
  const [quality, setQuality] = useState("auto");
  const [audio, setAudio] = useState(0);
  const autoSubRef = useRef<string | null>(null);     // the title whose starting subtitles were already chosen
  const autoAudioRef = useRef<string | null>(null);   // the title whose starting sound track was already chosen
  const pickedRef = useRef<{ audio?: boolean; sub?: boolean }>({});   // what was switched by hand in this title (only that is remembered for the series)
  useEffect(() => { pickedRef.current = {}; }, [id]);
  const [sub, setSub] = useState(-1);           // native (text) subtitle track, -1 = off
  const [burnSub, setBurnSub] = useState<number | null>(null); // bitmap sub burned into video
  const [extSubs, setExtSubs] = useState<{ label: string; url: string }[]>([]); // user-loaded .srt/.vtt
  const subFileRef = useRef<HTMLInputElement>(null);
  const [subStyle, setSubStyle] = useState<SubStyle>(loadSubStyle);
  const [subOffset, setSubOffset] = useState(0);        // seconds; +ve shows subs later
  const [night, setNight] = useState(() => localStorage.getItem("mgx.night") === "1"); // loudness leveling
  // ---- content filter (profanity mute + scene skip) ----
  const [filterLvl, setFilterLvl] = useState<FilterLvl>(() => (localStorage.getItem(LS.familyFilter) as FilterLvl) ?? "");
  const [filterData, setFilterData] = useState<{ on: boolean; scanned: boolean; noSubs: boolean; counts: { profanity: number; scenes: number } } | null>(null);
  const cutsRef = useRef<FilterCut[]>([]);
  const skippedRef = useRef<Set<string>>(new Set());
  const filterMutedRef = useRef(false);
  const mutedRef = useRef(muted);
  const [filtMuting, setFiltMuting] = useState(false);
  const [filtToast, setFiltToast] = useState<{ label: string; key: number } | null>(null);
  const [markStart, setMarkStart] = useState<number | null>(null);
  const [markCat, setMarkCat] = useState("violence");
  useEffect(() => { mutedRef.current = muted; }, [muted]);
  // Watch together: a room keeps this player on the same moment as the others (lib/party.ts)
  const party = useParty(videoRef, id, { enabled: !isLive, cuts: () => cutsRef.current });
  const [partyOpen, setPartyOpen] = useState(false);
  const [seekPreview, setSeekPreview] = useState<{ x: number; time: number } | null>(null);
  const [flash, setFlash] = useState<{ side: "l" | "r"; key: number } | null>(null);
  const [resumeAt, setResumeAt] = useState(0);
  // extras
  const [castAvail, setCastAvail] = useState(false);
  const [casting, setCasting] = useState(false);
  const [airplayAvail, setAirplayAvail] = useState(false);
  const [tpReady, setTpReady] = useState(false);
  const [stats, setStats] = useState(false);
  const [sleepMin, setSleepMin] = useState(0);   // 0 = off, -1 = end of video
  const sleepAt = useRef<number>(0);
  const [nextEp, setNextEp] = useState<NextEpisode | null>(null);
  const [nextCd, setNextCd] = useState(0);
  const [nextDismissed, setNextDismissed] = useState(false);
  const [stillWatching, setStillWatching] = useState(false);

  // Any real user input means they're awake — reset the autoplay streak.
  useEffect(() => {
    const reset = () => setStreak(0);
    window.addEventListener("pointerdown", reset);
    window.addEventListener("keydown", reset);
    return () => { window.removeEventListener("pointerdown", reset); window.removeEventListener("keydown", reset); };
  }, []);

  const duration = dur || info?.duration || 0;
  const chapters = info?.chapters ?? [];
  const tp = info?.trickplay;
  const directBase = it?.directPlay && quality === "auto" && audio === 0 && burnSub === null;

  // ---- media loading -------------------------------------------------------
  const load = useCallback((seekTo = 0) => {
    const video = videoRef.current;
    if (!video || !it) return;
    if (hlsRef.current) { hlsRef.current.destroy(); hlsRef.current = null; }
    setErr(false);
    const useDirect = it.directPlay && quality === "auto" && audio === 0 && burnSub === null && !night;
    if (useDirect) {
      setPrep(false);
      video.src = `/stream?id=${id}`;
      video.currentTime = seekTo;
      video.play().catch(() => {});
      return;
    }
    // "auto" → the multi-rung master so hls.js adapts bitrate to bandwidth; an explicit
    // pick → that single rung. Burned-in subs can't ABR, so they stay single-variant.
    const useMaster = quality === "auto" && burnSub === null && !night;
    const qy = quality === "auto" ? "1080" : quality;
    const src = useMaster
      ? `/hls/${id}/master_a${audio}.m3u8${noOrig.current ? "?o=0" : ""}`
      : `/hls/${id}/q${qy}_a${audio}${burnSub !== null ? `_s${burnSub}` : ""}${night ? "_n1" : ""}/index.m3u8`;
    setPrep(true);
    // Apple's browsers (Safari, iPhone, iPad, the iPhone app) play this kind of stream themselves,
    // and well: AirPlay and picture-in-picture come with it. Chrome and Edge have since gained a
    // built-in player for it too, but that one begins on the lowest quality and, on one cold
    // start in three here, stopped with a decoder error. So everywhere else Marquee's own
    // player (hls.js) is used whenever the browser can run it.
    const appleBrowser = /Apple/.test(navigator.vendor || "") || "webkitShowPlaybackTargetPicker" in video;
    if (video.canPlayType("application/vnd.apple.mpegurl") && (appleBrowser || !Hls.isSupported())) {
      video.src = seekTo > 0 ? `${src}#t=${Math.floor(seekTo)}` : src;   // start there, where the browser honours it
      const onMeta = () => { setPrep(false); if (seekTo) video.currentTime = seekTo; video.play().catch(() => {}); };
      video.addEventListener("loadedmetadata", onMeta, { once: true });
      // The file's own picture is new on Apple's players: should one refuse it, play the
      // re-encoded stream instead of stopping on an error.
      if (useMaster && !noOrig.current) {
        const onErr = () => { noOrig.current = true; load(video.currentTime || seekTo); };
        video.addEventListener("error", onErr, { once: true });
        video.addEventListener("playing", () => video.removeEventListener("error", onErr), { once: true });
      }
      return;
    }
    if (Hls.isSupported()) {
      // Loading waits for the playlist, then begins on the best quality the stream offers, at
      // the resume point. Left to itself the player fetched a low-quality first piece to judge
      // the connection, but every piece is made on demand, so it was timing the making, not the
      // sending: it began on 480p, switched up a piece later, and one cold start in three then
      // stopped with a decoder error. (A connection that really is slow still steps down: the
      // player gives up on a piece that is arriving too slowly.) The server has the first
      // pieces of this same quality ready, so beginning there is also the quickest.
      const hls = new Hls({
        maxBufferLength: 30,
        maxMaxBufferLength: 60,
        startFragPrefetch: true,      // fetch the first fragment while the media attaches → faster start
        maxBufferHole: 0.5,
        autoStartLoad: false,
      });
      hlsRef.current = hls;
      hls.loadSource(src);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, (_e, data) => {
        // levels run from lowest to highest. At home: begin on the best. Away from home: one
        // step down, so the opening pieces are half the weight; the player climbs by itself.
        const atHome = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(location.hostname) || location.hostname.endsWith(".local");
        const top = data.levels.length - 1;
        // The file's own picture ("Original", cut but not re-encoded) is the best and the quickest
        // to make: begin there at home, and away when it is light enough.
        const orig = data.levels.findIndex((l) => String((l as { url?: unknown }).url ?? "").includes("qsrc_"));
        hls.startLevel = orig >= 0 && (atHome || data.levels[orig].bitrate <= 19_500_000)
          ? orig
          : Math.max(!atHome && top > 0 && (data.levels[top]?.height ?? 0) >= 1080 ? top - 1 : top, 0);
        hls.startLoad(seekTo > 0 ? seekTo : -1);
        setPrep(false);
        if (seekTo) video.currentTime = seekTo;
        video.play().catch(() => {});
      });
      hls.on(Hls.Events.ERROR, (_e, data) => {
        // a piece was refused: ask at once whether the owner stopped the stream, so the reason
        // shows now and not at the next progress report
        if (data.response?.code === 403 && id && Date.now() - stopAsked.current > 3000) {
          stopAsked.current = Date.now();
          void api.stoppedCheck(id).then(stoppedByOwner);
        }
        if (!data.fatal) return;
        if (useMaster && !noOrig.current && String(data.frag?.url ?? data.url ?? "").includes("qsrc_")) {
          noOrig.current = true;                 // the original would not play here: re-encoded instead
          load(video.currentTime || seekTo);
          return;
        }
        setErr(true);
        if (id) void api.stoppedCheck(id).then(stoppedByOwner);   // refused because the owner stopped it?
      });
    } else setErr(true);
  }, [it, id, quality, audio, burnSub, night, stoppedByOwner]);

  // Playback starts once per title, when the title is known and the server has said where it
  // was left and which tracks it has. (It used to start at once from the beginning, then jump
  // to the resume point, then often load again for a saved sound track: three cold starts.)
  // If that answer is slow, playback starts without it after a moment.
  const [lateFor, setLateFor] = useState<string | null>(null);
  useEffect(() => {
    const t = window.setTimeout(() => setLateFor(id ?? null), 600);
    return () => window.clearTimeout(t);
  }, [id]);
  const startedFor = useRef<string | null>(null);
  const startRef = useRef(0);
  useEffect(() => () => { startedFor.current = null; if (hlsRef.current) { hlsRef.current.destroy(); hlsRef.current = null; } }, [id]);
  useEffect(() => {
    if (!it || !id || startedFor.current === id || cinema.hold) return;
    if (!isLive && !info && lateFor !== id) return;
    startedFor.current = id;
    const saved = Number(localStorage.getItem(LS.pos(id)) ?? 0);
    let start = isLive ? liveStart : (saved > 15 && (!info || saved < info.duration - 30) ? saved : 0);
    // a resume point from another device, when it is further on than this one's
    const server = info?.resume ?? 0;
    if (!isLive && info && server > 15 && server < info.duration - 30 && server > start + 5) {
      start = server;
      serverResumeRef.current = true;
    }
    setResumeAt(isLive ? 0 : start);
    startRef.current = start;
    // the sound track saved for this series: use it for the first load, not a second one
    let wantAudio = audio;
    if (info && autoAudioRef.current !== id) {       // once per title, so a later manual switch sticks
      autoAudioRef.current = id;
      let pick: { audio?: number; lang?: string } | null = null;
      if (info.show) { try { pick = JSON.parse(localStorage.getItem(LS.track(info.show)) || "null"); } catch { /* ignore */ } }
      wantAudio = startAudio(info, pick);
    }
    api.ready(id, !!it.directPlay && quality === "auto" && wantAudio === 0 && burnSub === null && !night);
    if (wantAudio !== audio) { setAudio(wantAudio); return; }   // the track effect below loads it, from startRef
    load(start);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [it, id, info, lateFor, cinema.hold]);

  // Auto Picture-in-Picture: when you swipe out / background the app mid-playback,
  // Safari (iOS/iPadOS/macOS) drops the video into a floating, resizable PiP window
  // instead of pausing. Set on the element; harmless where unsupported.
  useEffect(() => {
    const v = videoRef.current as (HTMLVideoElement & { autoPictureInPicture?: boolean; disablePictureInPicture?: boolean }) | null;
    if (!v) return;
    try { v.autoPictureInPicture = true; v.disablePictureInPicture = false; } catch { /* unsupported */ }
    // Best-effort fallback: if we get hidden while playing and aren't already in PiP, ask for it.
    const onHidden = () => {
      if (document.visibilityState !== "hidden") return;
      const vid = videoRef.current;
      if (vid && !vid.paused && !document.pictureInPictureElement && document.pictureInPictureEnabled) {
        vid.requestPictureInPicture?.().catch(() => {});
      }
    };
    document.addEventListener("visibilitychange", onHidden);
    return () => document.removeEventListener("visibilitychange", onHidden);
  }, [it]);

  // cross-device resume: when Plex's saved offset arrives, jump to it if we
  // haven't really started here yet (localStorage is empty on a fresh device)
  const serverResumeRef = useRef(false);
  useEffect(() => {
    const v = videoRef.current;
    const server = info?.resume ?? 0;
    if (isLive || serverResumeRef.current || !v || server <= 15) return;
    if (info && server >= info.duration - 30) { serverResumeRef.current = true; return; }
    if (v.currentTime <= Math.max(resumeAt, 5) + 3 && server > v.currentTime + 5) {
      serverResumeRef.current = true;
      v.currentTime = server;
      setResumeAt(server);
    }
  }, [info, resumeAt]);

  const firstQA = useRef(true);
  useEffect(() => {
    if (firstQA.current) { firstQA.current = false; return; }
    if (startedFor.current !== id) return;         // not started yet: the start above will load it
    load(videoRef.current?.currentTime || startRef.current);
    try { localStorage.setItem("mgx.night", night ? "1" : "0"); } catch { /* ignore */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quality, audio, burnSub, night]);

  // ---- content filter: fetch active cuts, then enforce mute/skip on playback ----
  const toastFilt = useCallback((label: string) => {
    const key = Date.now();
    setFiltToast({ label, key });
    window.setTimeout(() => setFiltToast((t) => (t && t.key === key ? null : t)), 1800);
  }, []);
  const refetchFilter = useCallback(async () => {
    if (!id || isLive) { cutsRef.current = []; setFilterData(null); return; }
    try {
      const r = await api.playFilter(id, filterLvl || undefined);
      cutsRef.current = r.cuts || [];
      skippedRef.current = new Set();
      setFilterData({ on: r.on, scanned: r.scanned, noSubs: r.noSubs, counts: r.counts });
    } catch { cutsRef.current = []; setFilterData(null); }
  }, [id, filterLvl, isLive]);
  useEffect(() => {
    refetchFilter();
    try { localStorage.setItem(LS.familyFilter, filterLvl); } catch { /* ignore */ }
  }, [refetchFilter, filterLvl]);
  useEffect(() => {
    const v = videoRef.current; if (!v) return;
    let raf = 0;
    // Per-frame enforcement (not `timeupdate`, which browsers fire only ~4x/sec and throttle):
    // the mute engages the instant playback enters a cut window, so no word leaks at the edge.
    const check = () => {
      const cuts = cutsRef.current;
      if (cuts.length) {
        const now = v.currentTime;
        let inMute = false;
        for (const c of cuts) {
          // small look-ahead so the mute is already engaged as the word begins
          if (now >= c.start - 0.12 && now < c.end) {
            if (c.action === "skip") {
              const key = `${c.start}-${c.end}`;
              if (now >= c.start) {
                v.currentTime = c.end + 0.05;
                if (!skippedRef.current.has(key)) { skippedRef.current.add(key); toastFilt("Scene skipped"); }
                raf = requestAnimationFrame(check);
                return;
              }
            } else {
              inMute = true;
            }
          }
        }
        if (inMute && !filterMutedRef.current) { filterMutedRef.current = true; v.muted = true; setFiltMuting(true); }
        else if (!inMute && filterMutedRef.current) { filterMutedRef.current = false; v.muted = mutedRef.current; setFiltMuting(false); }
      } else if (filterMutedRef.current) {
        filterMutedRef.current = false; v.muted = mutedRef.current; setFiltMuting(false);
      }
      raf = requestAnimationFrame(check);
    };
    raf = requestAnimationFrame(check);
    return () => cancelAnimationFrame(raf);
  }, [ready, toastFilt]);

  const addSceneCut = async () => {
    if (markStart == null || !id) return;
    const v = videoRef.current; const end = v?.currentTime ?? markStart;
    if (end <= markStart) { toastFilt("End must be after start"); return; }
    await api.filterAddCut(id, markStart, end, "skip", markCat).catch(() => {});
    setMarkStart(null);
    await refetchFilter();
    toastFilt("Scene filter saved");
  };

  const filterFileRef = useRef<HTMLInputElement>(null);
  const importFilterFile = async (file: File | undefined) => {
    if (!file || !id) return;
    try {
      const text = await file.text();
      const r = await api.filterImport(id, { text });
      if (r.ok) {
        await refetchFilter();
        const bits = Object.entries(r.byCategory || {}).map(([k, n]) => `${n} ${k}`).join(", ");
        toastFilt(`Imported ${r.added} filter${r.added === 1 ? "" : "s"}${bits ? ` · ${bits}` : ""}`);
      } else toastFilt(r.error || "Couldn't read that file");
    } catch { toastFilt("Couldn't read that file"); }
  };

  const filterActive = !!filterData?.on;

  // ---- video events --------------------------------------------------------
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    let lastReport = 0;
    // push progress to the backend -> Plex, so resume + Continue Watching sync across devices
    const report = (state: "playing" | "paused" | "stopped") => {
      if (isLive) return; // live tune-ins never scrobble or set a resume point
      if (id && v.currentTime > 3) void api.progress(id, v.currentTime, v.duration || 0, state).then(stoppedByOwner);
    };
    // a stream the browser plays by itself (the file as it is, or Apple's own player) failing
    const onVidErr = () => { if (id && v.currentSrc) void api.stoppedCheck(id).then(stoppedByOwner); };
    const onTime = () => {
      setT(v.currentTime);
      if (v.buffered.length) setBuffered(v.buffered.end(v.buffered.length - 1));
      if (!isLive && v.currentTime > 5) {
        localStorage.setItem(LS.pos(id!), String(v.currentTime));
        if (v.currentTime - lastReport >= 10) { lastReport = v.currentTime; report("playing"); }
      }
    };
    const onDur = () => setDur(v.duration || 0);
    const onPlay = () => setPlaying(true);
    const onPause = () => { setPlaying(false); report("paused"); };
    const onEnded = () => {
      report("stopped");
      if (isLive) {
        // roll straight into whatever the channel is airing next (join at its live edge)
        api.liveNow(liveCh).then((r) => {
          if (r && r.now && !r.error) {
            const off = Math.max(0, Math.floor((Date.now() - r.now.start) / 1000));
            nav(`/watch/${r.now.rk}?t=${off}&live=1&ch=${liveCh}`, { replace: true });
          } else nav("/tv/live");
        }).catch(() => nav("/tv/live"));
        return;
      }
      localStorage.removeItem(LS.pos(id!));
      if (nextEp?.id) {
        const streak = getStreak() + 1;
        if (streak >= SW_LIMIT) {        // too many untouched in a row → ask before continuing
          setStreak(0);
          videoRef.current?.pause();
          setStillWatching(true);
          return;
        }
        setStreak(streak);
        nav(`/watch/${nextEp.id}`);
      }
    };
    const onHide = () => { if (document.visibilityState === "hidden") report("paused"); };
    v.addEventListener("timeupdate", onTime);
    v.addEventListener("durationchange", onDur);
    v.addEventListener("play", onPlay);
    v.addEventListener("pause", onPause);
    v.addEventListener("waiting", () => setBuffering(true));
    v.addEventListener("playing", () => { setBuffering(false); setReady(true); });
    v.addEventListener("canplay", () => setReady(true));
    v.addEventListener("ended", onEnded);
    v.addEventListener("error", onVidErr);
    v.addEventListener("enterpictureinpicture", () => setPip(true));
    v.addEventListener("leavepictureinpicture", () => setPip(false));
    window.addEventListener("pagehide", onPause);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      v.removeEventListener("timeupdate", onTime); v.removeEventListener("durationchange", onDur);
      v.removeEventListener("play", onPlay); v.removeEventListener("pause", onPause); v.removeEventListener("ended", onEnded);
      v.removeEventListener("error", onVidErr);
      window.removeEventListener("pagehide", onPause); document.removeEventListener("visibilitychange", onHide);
    };
  }, [id, nextEp, nav, isLive, liveCh, stoppedByOwner]);

  useEffect(() => { const v = videoRef.current; if (v) { v.volume = vol; localStorage.setItem(LS.vol, String(vol)); } }, [vol]);
  useEffect(() => { const v = videoRef.current; if (v) { v.muted = muted; localStorage.setItem(LS.muted, muted ? "1" : "0"); } }, [muted]);
  useEffect(() => { const v = videoRef.current; if (v) { v.playbackRate = rate; localStorage.setItem(LS.rate, String(rate)); } }, [rate, ready]);
  useEffect(() => {
    const v = videoRef.current; if (!v) return;
    for (let i = 0; i < v.textTracks.length; i++) v.textTracks[i].mode = i === sub ? "showing" : "disabled";
  }, [sub, ready, info]);
  useEffect(() => {
    const onFs = () => setFs(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  // ---- trickplay: generate + poll until the sprite is ready ----------------
  useEffect(() => {
    if (!id) return;
    let alive = true;
    const poll = async () => {
      try {
        const s = await api.trickplay(id);
        if (!alive) return;
        if (s.status === "ready") setTpReady(true);
        else if (s.status === "pending") setTimeout(poll, 3000);
      } catch { /* ignore */ }
    };
    poll();
    return () => { alive = false; };
  }, [id]);

  // ---- next episode --------------------------------------------------------
  const qc = useQueryClient();
  const nextWarmed = useRef("");
  useEffect(() => {
    if (!id) return;
    api.next(id).then((n) => { if (n && n.id) setNextEp(n); }).catch(() => {});
    setNextDismissed(false);
  }, [id]);

  // Preload the next episode near the end: prime its metadata + probe, and ask the
  // server to start building its HLS stream, so auto-advance (or "Next") plays instantly.
  useEffect(() => {
    if (isLive || !nextEp?.id || !duration) return;
    if (t < duration * 0.85) return;                 // only in the last ~15%
    if (nextWarmed.current === nextEp.id) return;
    nextWarmed.current = nextEp.id;
    const nid = nextEp.id;
    qc.prefetchQuery({ queryKey: ["item", nid], queryFn: () => api.item(nid), staleTime: 60_000 });
    qc.prefetchQuery({ queryKey: ["playinfo", nid], queryFn: () => api.playinfo(nid), staleTime: 60_000 });
    // warm the transcoder: fetching the manifest kicks off first-segment generation
    fetch(`/hls/${nid}/q1080_a0/index.m3u8`, { credentials: "same-origin" }).catch(() => {});
  }, [t, duration, nextEp, isLive, qc]);

  // ---- live channel bug ----------------------------------------------------
  useEffect(() => {
    if (!isLive) { setLiveInfo(null); return; }
    api.liveNow(liveCh).then((r) => {
      if (r && !r.error && r.channel) setLiveInfo({ name: r.channel.name, accent: r.channel.accent, nextTitle: r.next?.[0]?.title });
    }).catch(() => {});
  }, [isLive, liveCh, id]);

  // ---- channel surfing (live) ----------------------------------------------
  useEffect(() => {
    if (!isLive) { setChList([]); return; }
    api.liveChannels().then((d) => setChList((d.channels || []).map((c) => ({ id: c.id, name: c.name, num: c.num, accent: c.accent })))).catch(() => {});
  }, [isLive]);

  const showChBar = useCallback((info: { num: number; name: string; accent: string; title: string; next?: string }) => {
    setChBar(info);
    window.clearTimeout(chBarTimer.current);
    chBarTimer.current = window.setTimeout(() => setChBar(null), 3800);
  }, []);

  const tuneChannel = useCallback((chId: string) => {
    if (!chId) return;
    prevChRef.current = liveCh;
    api.liveNow(chId).then((r) => {
      if (r && r.now && !r.error) {
        const off = Math.max(0, Math.floor((Date.now() - r.now.start) / 1000));
        showChBar({ num: r.channel.num, name: r.channel.name, accent: r.channel.accent, title: r.now.title, next: r.next?.[0]?.title });
        nav(`/watch/${r.now.rk}?t=${off}&live=1&ch=${chId}`, { replace: true });
      }
    }).catch(() => {});
  }, [liveCh, nav, showChBar]);

  const surf = useCallback((dir: number) => {
    if (!chList.length) return;
    let idx = chList.findIndex((c) => c.id === liveCh);
    if (idx < 0) idx = 0;
    tuneChannel(chList[(idx + dir + chList.length) % chList.length].id);
  }, [chList, liveCh, tuneChannel]);
  const showNext = !!nextEp?.id && !nextDismissed && duration > 0 && t > duration - 25 && playing;
  // Skip Intro / Skip Credits — driven by Plex's intro/credit markers (playinfo.markers).
  const mk = info?.markers;
  const inIntro = !!mk?.intro && t >= mk.intro.start && t < mk.intro.end - 1 && !isLive;
  const credEnd = mk?.credits?.end ?? 0;
  const inCredits = !!mk?.credits && t >= mk.credits.start && t < credEnd - 1 && !isLive && !showNext;
  const skipCredits = () => { if (nextEp?.id) nav(`/watch/${nextEp.id}`); else seekTo(credEnd); };
  useEffect(() => {
    if (!showNext) { setNextCd(0); return; }
    setNextCd(Math.max(0, Math.ceil(duration - t)));
  }, [showNext, duration, t]);

  // ---- sleep timer ---------------------------------------------------------
  useEffect(() => {
    if (sleepMin <= 0) return;
    sleepAt.current = Date.now() + sleepMin * 60000;
    const iv = setInterval(() => {
      if (Date.now() >= sleepAt.current) { videoRef.current?.pause(); setSleepMin(0); clearInterval(iv); }
    }, 1000);
    return () => clearInterval(iv);
  }, [sleepMin]);

  // ---- Chromecast (Google Cast SDK) ---------------------------------------
  useEffect(() => {
    const setup = () => {
      const cast = W.cast, chrome = W.chrome;
      if (!cast?.framework || !chrome?.cast) return;
      const ctx = cast.framework.CastContext.getInstance();
      ctx.setOptions({ receiverApplicationId: chrome.cast.media.DEFAULT_MEDIA_RECEIVER_APP_ID, autoJoinPolicy: chrome.cast.AutoJoinPolicy.ORIGIN_SCOPED });
      const CS = cast.framework.CastState;
      const sync = () => { const s = ctx.getCastState(); setCastAvail(s !== CS.NO_DEVICES_AVAILABLE); setCasting(s === CS.CONNECTED); };
      ctx.addEventListener(cast.framework.CastContextEventType.CAST_STATE_CHANGED, sync);
      sync();
    };
    if (W.cast?.framework) { setup(); return; }
    W.__onGCastApiAvailable = (ok: boolean) => { if (ok) setup(); };
    if (!document.getElementById("cast-sdk")) {
      const s = document.createElement("script");
      s.id = "cast-sdk";
      s.src = "https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1";
      document.head.appendChild(s);
    }
  }, []);
  const castNow = useCallback(async () => {
    try {
      const cast = W.cast, chrome = W.chrome;
      const ctx = cast.framework.CastContext.getInstance();
      await ctx.requestSession();
      const session = ctx.getCurrentSession();
      const qy = quality === "auto" ? "1080" : quality;
      // The receiver fetches the stream directly (no PIN cookie), so mint a signed,
      // title-scoped stream token and carry it on the URL.
      const tk = await api.castToken(id!).catch(() => null);
      const st = tk?.token ? `?st=${tk.token}` : "";
      const url = `${location.origin}/hls/${id}/q${qy}_a${audio}/index.m3u8${st}`;
      const media = new chrome.cast.media.MediaInfo(url, "application/x-mpegURL");
      media.metadata = new chrome.cast.media.GenericMediaMetadata();
      media.metadata.title = it?.title ?? "Megaplex";
      const req = new chrome.cast.media.LoadRequest(media);
      req.currentTime = videoRef.current?.currentTime ?? 0;
      await session.loadMedia(req);
    } catch { /* user cancelled / unavailable */ }
  }, [id, it, quality, audio]);

  // ---- AirPlay (Safari) ----------------------------------------------------
  useEffect(() => {
    const v = videoRef.current as HTMLVideoElement & { webkitShowPlaybackTargetPicker?: () => void };
    if (!v || !("webkitShowPlaybackTargetPicker" in v)) return;
    const onAvail = (e: Event & { availability?: string }) => setAirplayAvail(e.availability === "available");
    v.addEventListener("webkitplaybacktargetavailabilitychanged", onAvail as EventListener);
    return () => v.removeEventListener("webkitplaybacktargetavailabilitychanged", onAvail as EventListener);
  }, []);
  const airplayNow = () => (videoRef.current as HTMLVideoElement & { webkitShowPlaybackTargetPicker?: () => void })?.webkitShowPlaybackTargetPicker?.();

  // ---- the iPhone app's own player (car screens) ---------------------------
  // A car's screen (CarPlay) takes a picture from Apple's player only, never from a video in a
  // web page. Inside the iPhone app this button hands the title to that player, which has
  // AirPlay and the car built in; when it closes, the page picks up where it stopped.
  type NativeBridge = { postMessage: (m: unknown) => void };
  const nativePlayer = (window as unknown as { webkit?: { messageHandlers?: { marqueeNative?: NativeBridge } } }).webkit?.messageHandlers?.marqueeNative;
  // Not for live channels, and never while the family filter is on: its muting and scene
  // skipping happen in this page's player, so a filtered title stays here.
  const nativeOK = !!nativePlayer && !isLive && filterData !== null && !filterData.on;
  const playNative = () => {
    const v = videoRef.current;
    if (!nativePlayer || !nativeOK || !it) return;
    const time = v?.currentTime ?? 0;
    v?.pause();
    nativePlayer.postMessage({ action: "play", id: String(id), time, audio, title: it.title ?? "", poster: it.poster ?? "" });
  };
  useEffect(() => {
    if (!nativePlayer) return;
    const onClosed = (e: Event) => {
      const d = (e as CustomEvent<{ id?: string; time?: number; ok?: boolean }>).detail;
      const v = videoRef.current;
      if (!v || !d || !d.ok || String(d.id) !== String(id) || !d.time) return;
      v.currentTime = d.time;
    };
    window.addEventListener("marquee-native-closed", onClosed);
    return () => window.removeEventListener("marquee-native-closed", onClosed);
  }, [nativePlayer, id]);

  // ---- actions -------------------------------------------------------------
  const togglePlay = useCallback(() => { const v = videoRef.current; if (!v) return; if (v.paused) v.play().catch(() => {}); else v.pause(); }, []);
  const seekTo = useCallback((time: number) => { const v = videoRef.current; if (!v) return; v.currentTime = Math.max(0, Math.min(duration || v.duration || time, time)); party.seek(v.currentTime); }, [duration, party.seek]);
  const skip = useCallback((d: number) => { const v = videoRef.current; if (!v) return; seekTo(v.currentTime + d); setFlash({ side: d < 0 ? "l" : "r", key: Date.now() }); }, [seekTo]);
  const toggleFs = useCallback(() => { if (document.fullscreenElement) document.exitFullscreen(); else wrapRef.current?.requestFullscreen?.(); }, []);
  const togglePip = useCallback(async () => { const v = videoRef.current; if (!v) return; try { if (document.pictureInPictureElement) await document.exitPictureInPicture(); else await v.requestPictureInPicture(); } catch { /* */ } }, []);
  const chooseSub = (s: { index: number; bitmap?: boolean } | null) => {
    if (!s) { setSub(-1); setBurnSub(null); return; }
    if (s.bitmap) { setBurnSub(s.index); setSub(-1); } else { setSub(s.index); setBurnSub(null); }
  };
  // external subtitle tracks appended after the embedded (text) ones
  const embSubCount = (info?.subs ?? []).filter((s) => !s.bitmap).length;
  const chooseExtSub = (k: number) => { setSub(embSubCount + k); setBurnSub(null); };
  const loadSubFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const raw = (await file.text()).replace(/\r+/g, "");
      const isVtt = /\.vtt$/i.test(file.name) || raw.trimStart().startsWith("WEBVTT");
      // SRT → VTT: commas become dots in timestamps; prepend the WEBVTT header
      const vtt = raw.trimStart().startsWith("WEBVTT")
        ? raw
        : "WEBVTT\n\n" + (isVtt ? raw : raw.replace(/(\d\d:\d\d:\d\d),(\d\d\d)/g, "$1.$2"));
      const url = URL.createObjectURL(new Blob([vtt], { type: "text/vtt" }));
      const label = (file.name.replace(/\.(srt|vtt|ass|ssa)$/i, "").slice(0, 40)) || "External";
      setExtSubs((p) => [...p, { label, url }]);   // an effect selects the newest one
      setMenu(null);
    } catch { /* ignore unreadable file */ }
  };
  // whenever a subtitle file is added, turn it on
  useEffect(() => {
    if (extSubs.length) { setSub(embSubCount + extSubs.length - 1); setBurnSub(null); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [extSubs.length]);
  // persist + inject caption styling (::cue) for the player
  useEffect(() => {
    try { localStorage.setItem(LS.substyle, JSON.stringify(subStyle)); } catch { /* ignore */ }
    const el = (document.getElementById("mgx-cue") as HTMLStyleElement) || Object.assign(document.createElement("style"), { id: "mgx-cue" });
    if (!el.parentNode) document.head.appendChild(el);
    const bg = subStyle.bg <= 0 ? "transparent" : `rgba(0,0,0,${subStyle.bg})`;
    el.textContent = `video::cue{font-size:${subStyle.size}%;color:${subStyle.color};background-color:${bg};text-shadow:0 2px 7px rgba(0,0,0,.75)}`;
  }, [subStyle]);
  // remember audio + subtitle choice per show, restore it on the next episode
  useEffect(() => {
    if (!info || !id || autoSubRef.current === id) return;
    autoSubRef.current = id;                     // once per title, so switching them off sticks
    let saved: { sub?: number } | null = null;
    if (info.show) { try { saved = JSON.parse(localStorage.getItem(LS.track(info.show)) || "null"); } catch { /* ignore */ } }
    if (saved && typeof saved.sub === "number") { if (saved.sub >= 0) setSub(saved.sub); return; }
    // nothing chosen for this series yet (or a film): start with what Settings, Playback asks for
    const want = info.subDefault == null ? null : info.subs.find((x) => x.index === info.subDefault) || null;
    if (want) chooseSub(want);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, info]);
  // Only a switch made by hand is kept. (Storing the automatic start as well made every series
  // that had been watched once ignore a later change of Settings, Playback, Languages.)
  useEffect(() => {
    const by = pickedRef.current;
    if (!info?.show || autoAudioRef.current !== id || (!by.audio && !by.sub)) return;
    let was: { audio?: number; lang?: string; sub?: number } = {};
    try { was = JSON.parse(localStorage.getItem(LS.track(info.show)) || "{}") || {}; } catch { /* ignore */ }
    if (by.audio) { was.audio = audio; was.lang = (info.audio.find((a) => a.index === audio)?.lang || "").toLowerCase(); }
    if (by.sub) was.sub = sub;
    try { localStorage.setItem(LS.track(info.show), JSON.stringify(was)); } catch { /* ignore */ }
  }, [audio, sub, info?.show]);

  // subtitle sync: shift the showing track's cue times by a delta (seconds)
  const nudgeSub = (delta: number) => {
    const v = videoRef.current; if (!v) return;
    for (let i = 0; i < v.textTracks.length; i++) {
      const tt = v.textTracks[i];
      if (tt.mode === "showing" && tt.cues) {
        for (let j = 0; j < tt.cues.length; j++) {
          const c = tt.cues[j]; c.startTime = Math.max(0, c.startTime + delta); c.endTime = Math.max(0, c.endTime + delta);
        }
      }
    }
    setSubOffset((o) => Math.round((o + delta) * 10) / 10);
  };

  const poke = useCallback(() => {
    setShowUI(true);
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => { if (videoRef.current && !videoRef.current.paused && !menu) setShowUI(false); }, 3000);
  }, [menu]);
  useEffect(() => { poke(); }, [playing, menu, poke]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT") return;
      poke();
      switch (e.key) {
        case " ": case "k": e.preventDefault(); togglePlay(); break;
        case "ArrowLeft": case "j": skip(-10); break;
        case "ArrowRight": case "l": skip(10); break;
        case "ArrowUp": e.preventDefault(); if (isLive) surf(-1); else { setVol((x) => Math.min(1, +(x + 0.05).toFixed(2))); setMuted(false); } break;
        case "ArrowDown": e.preventDefault(); if (isLive) surf(1); else setVol((x) => Math.max(0, +(x - 0.05).toFixed(2))); break;
        case "PageUp": if (isLive) { e.preventDefault(); surf(-1); } break;
        case "PageDown": if (isLive) { e.preventDefault(); surf(1); } break;
        case "m": setMuted((x) => !x); break;
        case "f": toggleFs(); break;
        case "p": togglePip(); break;
        case "i": setStats((s) => !s); break;
        case "c": pickedRef.current.sub = true; setSub((s) => (info?.subs.length ? (s === -1 ? 0 : -1) : -1)); break;
        case ">": case ".": setRate((r) => SPEEDS[Math.min(SPEEDS.length - 1, SPEEDS.indexOf(r) + 1)] ?? r); break;
        case "<": case ",": setRate((r) => SPEEDS[Math.max(0, SPEEDS.indexOf(r) - 1)] ?? r); break;
        case "?": setMenu((m) => (m === "help" ? null : "help")); break;
        case "Escape": setMenu(null); break;
        default: if (e.key >= "0" && e.key <= "9") seekTo((duration * Number(e.key)) / 10);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [togglePlay, skip, toggleFs, togglePip, seekTo, duration, info, poke, isLive, surf]);

  // ---- scrubber ------------------------------------------------------------
  const barRef = useRef<HTMLDivElement>(null);
  const pct = duration ? (t / duration) * 100 : 0;
  const bufPct = duration ? (buffered / duration) * 100 : 0;
  const onScrub = (clientX: number, commit: boolean) => {
    const bar = barRef.current; if (!bar || !duration) return;
    const r = bar.getBoundingClientRect();
    const p = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
    if (commit) seekTo(p * duration);
    else setSeekPreview({ x: p * r.width, time: p * duration });
  };
  // Touch taps on the picture (dblclick doesn't fire on phones). A side tap waits a moment in
  // case a second tap follows (that skips 10s); a lone tap shows the controls, or hides them.
  const lastTap = useRef<{ t: number; side: string }>({ t: 0, side: "" });
  const tapTimer = useRef<number | undefined>(undefined);
  const touchAt = useRef(0);
  const downAt = useRef<{ x: number; y: number } | null>(null);
  const showRef = useRef(showUI);
  showRef.current = showUI;
  const toggleUI = () => {
    if (showRef.current) { window.clearTimeout(hideTimer.current); setShowUI(false); setMenu(null); }
    else poke();
  };
  const onTouchTap = (side: "l" | "m" | "r") => {
    const now = Date.now();
    if (side !== "m" && now - lastTap.current.t < 300 && lastTap.current.side === side) {
      window.clearTimeout(tapTimer.current);
      lastTap.current = { t: 0, side: "" };
      skip(side === "l" ? -10 : 10);
      return;
    }
    lastTap.current = { t: now, side };
    window.clearTimeout(tapTimer.current);
    if (side === "m") toggleUI();
    else tapTimer.current = window.setTimeout(toggleUI, 260);
  };
  const tpStyle = useMemo(() => {
    if (!tp || !tpReady || !seekPreview) return null;
    const idx = Math.floor(seekPreview.time / tp.interval);
    const col = idx % tp.cols, row = Math.floor(idx / tp.cols);
    return { width: tp.tw, height: tp.th, backgroundImage: `url(${tp.url})`, backgroundPosition: `-${col * tp.tw}px -${row * tp.th}px` };
  }, [tp, tpReady, seekPreview]);

  const curChapter = useMemo(() => {
    // Named only once a chapter has actually begun, and only when the file has real chapters.
    let c: string | undefined;
    if (chapters.length < 2) return c;
    for (const ch of chapters) if (t >= ch.start) c = ch.title;
    return c;
  }, [chapters, t]);

  const droppedRef = useRef<{ dropped: number; total: number }>({ dropped: 0, total: 0 });
  if (videoRef.current && "getVideoPlaybackQuality" in videoRef.current) {
    const q = videoRef.current.getVideoPlaybackQuality();
    droppedRef.current = { dropped: q.droppedVideoFrames, total: q.totalVideoFrames };
  }

  // ---- render helpers ------------------------------------------------------
  const panel = "absolute bottom-[92px] right-4 w-[280px] overflow-hidden rounded-2xl glass-pop p-1.5";
  const menuBtn = (m: Menu, label: string, value: string, icon: React.ReactNode) => (
    <button onClick={() => setMenu(m)} className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[14px] transition hover:bg-white/10">
      <span className="grid h-5 w-5 place-items-center opacity-80">{icon}</span>
      <span className="flex-1 font-semibold">{label}</span>
      <span className="text-[13px]" style={{ color: "var(--color-fog-500)" }}>{value}</span>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="opacity-60"><path d="m9 6 6 6-6 6" strokeLinecap="round" /></svg>
    </button>
  );
  const rowBtn = (active: boolean, onClick: () => void, label: string, right?: string) => (
    <button key={label} onClick={onClick} className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[14px] transition hover:bg-white/10">
      <span className="grid h-4 w-4 place-items-center">{active ? <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--color-brand-soft)" strokeWidth="2.5"><path d="M20 6 9 17l-5-5" strokeLinecap="round" strokeLinejoin="round" /></svg> : null}</span>
      <span className="flex-1 font-semibold">{label}</span>
      {right ? <span className="text-[12px]" style={{ color: "var(--color-fog-500)" }}>{right}</span> : null}
    </button>
  );
  const backHdr = (label: string) => (
    <button onClick={() => setMenu("settings")} className="mb-1 flex w-full items-center gap-2 rounded-lg px-2 py-2 text-[13px] font-bold uppercase tracking-wide" style={{ color: "var(--color-fog-400,#9a9ab0)" }}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="m15 6-6 6 6 6" strokeLinecap="round" /></svg>{label}
    </button>
  );

  return (
    <div ref={wrapRef} className="fixed inset-0 z-[100] select-none bg-black" onMouseMove={(e) => { if (!touchAt.current || Date.now() - touchAt.current > 800) poke(); void e; }}>
      {/* The picture takes no touches itself: on an iPhone a press on a video lifted it out as a
          file to drag somewhere, and after that taps went nowhere. The layer below takes them. */}
      <video ref={videoRef} className="pointer-events-none h-full w-full bg-black" playsInline autoPlay draggable={false}
        style={{ WebkitUserSelect: "none", WebkitTouchCallout: "none" } as React.CSSProperties}
        onContextMenu={(e) => e.preventDefault()}
        // @ts-ignore non-standard AirPlay attribute
        x-webkit-airplay="allow"
        onError={() => { if (!prep && directBase) setErr(true); }}>
        {info?.subs.filter((s) => !s.bitmap).map((s) => (
          <track key={s.index} kind="subtitles" src={s.url} srcLang={s.lang || "und"} label={s.label} />
        ))}
        {extSubs.map((s, k) => (
          <track key={`ext${k}`} kind="subtitles" src={s.url} srcLang="en" label={s.label} default={false} />
        ))}
      </video>
      <input ref={subFileRef} type="file" accept=".srt,.vtt,.ass,.ssa,text/vtt,text/plain" className="hidden"
        onChange={(e) => { loadSubFile(e.target.files?.[0]); e.currentTarget.value = ""; }} />
      <input ref={filterFileRef} type="file" accept=".vtt,.xml,.edl,.txt,.json,.csv" className="hidden"
        onChange={(e) => { importFilterFile(e.target.files?.[0]); e.currentTarget.value = ""; }} />

      {/* Taps on the picture. Touch: one tap shows the controls, the next hides them; two quick
          taps on the left or right third skip 10 seconds. Mouse: click plays or pauses, double
          click on a side skips. (Before, a tap on either side could only show the controls.) */}
      <div className="absolute inset-0" style={{ touchAction: "manipulation" }}
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={(e) => { downAt.current = { x: e.clientX, y: e.clientY }; }}
        onPointerUp={(e) => {
          const d = downAt.current; downAt.current = null;
          if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 14) return;   // a swipe, not a tap
          const w = e.currentTarget.clientWidth || 1;
          const side: "l" | "m" | "r" = e.clientX < w / 3 ? "l" : e.clientX > (2 * w) / 3 ? "r" : "m";
          if (e.pointerType === "mouse") return;            // the click below handles the mouse
          touchAt.current = Date.now();
          onTouchTap(side);
        }}
        onClick={(e) => {
          if (touchAt.current && Date.now() - touchAt.current < 800) return;
          if (showUI) togglePlay(); else poke();
          void e;
        }}
        onDoubleClick={(e) => {
          if (touchAt.current && Date.now() - touchAt.current < 800) return;
          const w = e.currentTarget.clientWidth || 1;
          if (e.clientX < w / 3) skip(-10); else if (e.clientX > (2 * w) / 3) skip(10); else toggleFs();
        }} />

      {isLive ? (
        <div className={`pointer-events-none absolute right-6 top-6 z-30 flex items-center gap-2.5 rounded-full py-2 pl-2.5 pr-4 backdrop-blur transition-opacity duration-300 ${showUI || !playing ? "opacity-100" : "opacity-70"}`} style={{ background: "rgba(0,0,0,0.5)", border: "1px solid rgba(255,255,255,0.12)" }}>
          <span className="flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-black uppercase tracking-[0.14em]" style={{ background: "rgba(226,54,54,0.9)", color: "#fff" }}>
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />Live
          </span>
          <span className="text-[14px] font-bold text-white">{liveInfo?.name || "Megaplex Live"}</span>
        </div>
      ) : null}

      {/* channel surfer — flip channels without leaving the couch */}
      {isLive ? (
        <div className={`absolute right-6 top-1/2 z-30 flex -translate-y-1/2 flex-col items-center gap-2 transition-opacity duration-300 ${showUI || !playing ? "opacity-100" : "pointer-events-none opacity-0"}`}>
          <button onClick={() => surf(-1)} aria-label="Channel up" className="grid h-12 w-12 place-items-center rounded-full text-white backdrop-blur transition hover:scale-110" style={{ background: "rgba(0,0,0,0.5)", border: "1px solid rgba(255,255,255,0.14)" }}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="m6 15 6-6 6 6" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
          <span className="rounded-full px-2.5 py-1 text-[11px] font-black uppercase tracking-[0.12em] text-white/70">CH</span>
          <button onClick={() => surf(1)} aria-label="Channel down" className="grid h-12 w-12 place-items-center rounded-full text-white backdrop-blur transition hover:scale-110" style={{ background: "rgba(0,0,0,0.5)", border: "1px solid rgba(255,255,255,0.14)" }}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
          {prevChRef.current ? (
            <button onClick={() => tuneChannel(prevChRef.current)} aria-label="Last channel" className="mt-1 grid h-10 w-10 place-items-center rounded-full text-white backdrop-blur transition hover:scale-110" style={{ background: "rgba(0,0,0,0.4)", border: "1px solid rgba(255,255,255,0.1)" }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M9 14 4 9l5-5" strokeLinecap="round" strokeLinejoin="round" /><path d="M4 9h11a5 5 0 0 1 5 5v2" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
          ) : null}
        </div>
      ) : null}

      {/* channel-change card */}
      {isLive && chBar ? (
        <div className="pointer-events-none absolute bottom-28 left-6 z-30 flex max-w-[380px] items-center gap-3 rounded-2xl p-3 pr-5 backdrop-blur" style={{ background: "rgba(8,8,12,0.72)", border: `1px solid ${chBar.accent}` }}>
          <span className="grid h-11 min-w-11 place-items-center rounded-xl text-[18px] font-black tabular-nums" style={{ background: chBar.accent, color: "#0b0b0f" }}>{chBar.num}</span>
          <div className="min-w-0">
            <div className="text-[15px] font-bold text-white">{chBar.name}</div>
            <div className="truncate text-[13px] font-semibold text-white/70">Now · {chBar.title}{chBar.next ? ` · Next · ${chBar.next}` : ""}</div>
          </div>
        </div>
      ) : null}

      {flash ? (
        <div key={flash.key} className={`pointer-events-none absolute top-1/2 ${flash.side === "l" ? "left-[16%]" : "right-[16%]"} -translate-y-1/2`}>
          <div className="animate-ping-once grid h-16 w-16 place-items-center rounded-full bg-white/15 text-[13px] font-bold text-white backdrop-blur">{flash.side === "l" ? "−10s" : "+10s"}</div>
        </div>
      ) : null}

      {(prep || buffering) && !err ? (
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <div className="flex flex-col items-center gap-3">
            <div className="h-11 w-11 animate-spin rounded-full border-2 border-white/20 border-t-white/90" />
            {prep ? <div className="text-[13px] font-semibold text-white/80">Preparing stream…</div> : null}
          </div>
        </div>
      ) : null}

      {casting ? (
        <div className="absolute inset-0 grid place-items-center bg-black/70">
          <div className="flex flex-col items-center gap-3 text-center">
            <svg width="46" height="46" viewBox="0 0 24 24" fill="none" stroke="var(--color-brand-soft)" strokeWidth="1.8"><path d="M2 16a6 6 0 0 1 6 6M2 12a10 10 0 0 1 10 10M2 20a2 2 0 0 1 2 2" strokeLinecap="round" /><rect x="2" y="3" width="20" height="14" rx="2" /></svg>
            <div className="text-[15px] font-bold text-white">Casting to your TV</div>
            <div className="text-[13px]" style={{ color: "var(--color-fog-400,#9a9ab0)" }}>{it?.title}</div>
          </div>
        </div>
      ) : null}

      {/* center transport — big, touch-friendly, Apple-style */}
      {ready && !err && !prep && !buffering && !casting && (showUI || !playing) ? (
        <div className="pointer-events-none absolute left-1/2 top-1/2 z-20 flex -translate-x-1/2 -translate-y-1/2 items-center gap-9 sm:gap-12">
          <button onClick={(e) => { e.stopPropagation(); skip(-10); }} aria-label="Back 10 seconds" className="pointer-events-auto grid h-14 w-14 place-items-center rounded-full text-white transition hover:bg-white/10 active:scale-90">
            <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M11 4 3 12l8 8M3 12h13a5 5 0 0 1 0 10h-2" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
          <button onClick={(e) => { e.stopPropagation(); togglePlay(); }} aria-label={playing ? "Pause" : "Play"} className="pointer-events-auto grid h-[76px] w-[76px] place-items-center rounded-full bg-white text-black shadow-2xl transition hover:scale-105 active:scale-95">
            {playing ? <svg width="34" height="34" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1.2" /><rect x="14" y="5" width="4" height="14" rx="1.2" /></svg>
              : <svg width="34" height="34" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>}
          </button>
          <button onClick={(e) => { e.stopPropagation(); skip(10); }} aria-label="Forward 10 seconds" className="pointer-events-auto grid h-14 w-14 place-items-center rounded-full text-white transition hover:bg-white/10 active:scale-90">
            <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m13 4 8 8-8 8M21 12H8a5 5 0 0 0 0 10h2" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
        </div>
      ) : null}

      {/* stats overlay */}
      {stats ? (
        <div className="absolute left-4 top-20 rounded-xl glass-pop px-4 py-3 font-mono text-[11.5px] leading-relaxed text-white/90 backdrop-blur">
          <div className="mb-1 font-sans text-[12px] font-bold text-white">Stats for nerds</div>
          <div>resolution: {videoRef.current?.videoWidth}×{videoRef.current?.videoHeight}</div>
          <div>source: {it?.videoCodec?.toUpperCase()} / {it?.container?.toUpperCase()}</div>
          <div>playback: {directBase ? "Direct play" : (quality === "src" ? "Original picture (not re-encoded)" : quality === "auto" ? `Adaptive (${hlsRef.current?.levels?.[hlsRef.current.currentLevel]?.height ?? "?"}p)` : `Transcode → H.264 (${quality}p)`)}</div>
          <div>audio track: {info?.audio[audio]?.label ?? "—"}</div>
          <div>buffer: {Math.max(0, buffered - t).toFixed(1)}s</div>
          <div>dropped frames: {droppedRef.current.dropped} / {droppedRef.current.total}</div>
          <div>speed: {rate}× · volume: {Math.round((muted ? 0 : vol) * 100)}%</div>
        </div>
      ) : null}

      {/* ---------- CONTROLS ---------- */}
      <div className={`pointer-events-none absolute inset-0 flex flex-col justify-between transition-opacity duration-300 ${showUI || !playing ? "opacity-100" : "opacity-0"}`}
        style={{ paddingLeft: "env(safe-area-inset-left)", paddingRight: "env(safe-area-inset-right)" }}>
        {/* only the bars take touches: the empty middle passes them to the picture, so a tap there hides the controls */}
        <div className={`flex items-start gap-3 bg-gradient-to-b from-black/75 to-transparent p-4 pb-10 ${showUI || !playing ? "pointer-events-auto" : ""}`} style={{ paddingTop: "max(1rem, env(safe-area-inset-top))" }}>
          <button onClick={() => nav(-1)} className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-black/40 backdrop-blur transition hover:bg-black/70" aria-label="Back">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.4"><path d="m15 6-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[16px] font-bold text-white drop-shadow">{info?.show || it?.title}</div>
            {info?.show ? (
              <div className="truncate text-[12.5px]" style={{ color: "rgba(255,255,255,0.74)" }}>
                {[info.season != null ? `S${info.season}` : null, info.episode != null ? `E${info.episode}` : null].filter(Boolean).join(" · ")}
                {info.epTitle ? `${(info.season != null || info.episode != null) ? "  ·  " : ""}${info.epTitle}` : ""}
              </div>
            ) : curChapter ? (
              <div className="truncate text-[12.5px]" style={{ color: "rgba(255,255,255,0.65)" }}>{curChapter}</div>
            ) : null}
          </div>
          {sleepMin > 0 ? <div className="rounded-full bg-white/10 px-2.5 py-1 text-[12px] font-semibold text-white">💤 {sleepMin}m</div> : null}
          {filterActive ? (
            <button onClick={() => setMenu(menu === "filter" ? null : "filter")} title="Family Filter on"
              className="flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[12px] font-bold text-white backdrop-blur transition hover:brightness-110"
              style={{ background: filtMuting ? "rgba(139,108,255,0.9)" : "rgba(139,108,255,0.32)", border: "1px solid rgba(199,182,255,0.5)" }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M12 3 4 6v6c0 5 3.5 7.5 8 9 4.5-1.5 8-4 8-9V6l-8-3z" strokeLinejoin="round" /></svg>
              {filtMuting ? "Muted" : "Filter"}
            </button>
          ) : null}
          {castAvail ? <button onClick={castNow} className="grid h-10 w-10 place-items-center rounded-full bg-black/40 backdrop-blur transition hover:bg-black/70" style={{ color: casting ? "var(--color-brand-soft)" : "#fff" }} aria-label="Cast">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M2 16a6 6 0 0 1 6 6M2 12a10 10 0 0 1 10 10M2 20a2 2 0 0 1 2 2" strokeLinecap="round" /><rect x="2" y="3" width="20" height="14" rx="2" /></svg>
          </button> : null}
          {nativeOK || airplayAvail ? <button onClick={nativeOK ? playNative : airplayNow} className="grid h-10 w-10 place-items-center rounded-full bg-black/40 backdrop-blur transition hover:bg-black/70" aria-label={nativeOK ? "Play on a TV or car screen" : "AirPlay"}>
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M6 17h12l-6-14z" fill="currentColor" stroke="none" transform="translate(0 1)" /><path d="M5 15H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-1" strokeLinecap="round" /></svg>
          </button> : null}
        </div>

        <div className={`bg-gradient-to-t from-black/80 via-black/40 to-transparent px-4 pt-16 ${showUI || !playing ? "pointer-events-auto" : ""}`} style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}>
          <div className="group relative mb-2 flex items-center">
            <div ref={barRef} className="relative h-1.5 w-full cursor-pointer touch-none rounded-full bg-white/20 transition-[height] duration-200 ease-out group-hover:h-[10px]"
              onMouseMove={(e) => onScrub(e.clientX, false)} onMouseLeave={() => setSeekPreview(null)}
              onClick={(e) => { e.stopPropagation(); onScrub(e.clientX, true); }}
              onTouchStart={(e) => { e.stopPropagation(); onScrub(e.touches[0].clientX, false); }}
              onTouchMove={(e) => { e.stopPropagation(); onScrub(e.touches[0].clientX, false); }}
              onTouchEnd={(e) => { e.stopPropagation(); onScrub(e.changedTouches[0].clientX, true); setSeekPreview(null); }}>
              <div className="absolute inset-y-0 left-0 rounded-full bg-white/25" style={{ width: `${bufPct}%` }} />
              <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${pct}%`, background: "var(--color-brand)" }} />
              {chapters.map((c, i) => <div key={i} className="absolute top-1/2 h-2.5 w-0.5 -translate-y-1/2 rounded bg-black/50" style={{ left: `${(c.start / (duration || 1)) * 100}%` }} />)}
              <div className="absolute top-1/2 h-3.5 w-3.5 -translate-y-1/2 rounded-full bg-white opacity-0 shadow transition-opacity group-hover:opacity-100" style={{ left: `calc(${pct}% - 7px)` }} />
              {seekPreview ? (
                <div className="pointer-events-none absolute -translate-x-1/2" style={{ left: seekPreview.x, bottom: tpStyle ? 24 : 20 }}>
                  {tpStyle ? <div className="mb-1 overflow-hidden rounded-md border border-white/20 shadow-xl" style={{ ...tpStyle, backgroundRepeat: "no-repeat" }} /> : null}
                  <div className="rounded-md bg-black/85 px-2 py-0.5 text-center text-[12px] font-semibold text-white">{fmtTime(seekPreview.time)}</div>
                </div>
              ) : null}
            </div>
          </div>

          <div className="flex items-center gap-1.5 text-white">
            <div className="text-[13.5px] font-semibold tabular-nums" style={{ color: "rgba(255,255,255,0.92)" }}>
              {fmtTime(t)} <span style={{ color: "rgba(255,255,255,0.42)" }}>/ {fmtTime(duration)}</span>
            </div>

            <div className="flex-1" />

            <div className="group/vol hidden items-center sm:flex">
              <Ctrl onClick={() => setMuted((x) => !x)} label={muted ? "Unmute" : "Mute"}>
                {muted || vol === 0 ? <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M11 5 6 9H2v6h4l5 4V5z" strokeLinejoin="round" /><path d="m23 9-6 6M17 9l6 6" strokeLinecap="round" /></svg>
                  : <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M11 5 6 9H2v6h4l5 4V5z" strokeLinejoin="round" /><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" strokeLinecap="round" /></svg>}
              </Ctrl>
              <input type="range" min={0} max={1} step={0.02} value={muted ? 0 : vol} onChange={(e) => { setVol(Number(e.target.value)); setMuted(false); }}
                className="mgx-range w-0 opacity-0 transition-all duration-200 group-hover/vol:w-20 group-hover/vol:opacity-100" />
            </div>

            {chapters.length > 0 ? <Ctrl onClick={() => setMenu(menu === "chapters" ? null : "chapters")} label="Chapters"><svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 6h16M4 12h16M4 18h10" strokeLinecap="round" /></svg></Ctrl> : null}
            {info ? <Ctrl onClick={() => setMenu(menu === "subs" ? null : "subs")} label="Subtitles" active={sub >= 0 || burnSub !== null}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="2" y="5" width="20" height="14" rx="2" /><path d="M6 12h4M6 15h8M14 12h4" strokeLinecap="round" /></svg></Ctrl> : null}
            {party.enabled ? <Ctrl onClick={() => { setMenu(null); setPartyOpen((o) => !o); }} label="Watch together" active={party.on || partyOpen}><PartyIcon /></Ctrl> : null}
            <Ctrl onClick={() => setMenu(menu === "settings" ? null : "settings")} label="Settings" active={!!menu && !["help", "chapters"].includes(menu)}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-2.9 1.09V22a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 6.9 20.3l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 8.6l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 2.4 1.51l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 2.4z" /></svg>
            </Ctrl>
            {"pictureInPictureEnabled" in document ? <Ctrl onClick={togglePip} label="Picture-in-Picture" active={pip}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="2" y="4" width="20" height="16" rx="2" /><rect x="12" y="12" width="8" height="6" rx="1" fill="currentColor" stroke="none" /></svg></Ctrl> : null}
            <Ctrl onClick={toggleFs} label="Fullscreen">
              {fs ? <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M8 3v3a2 2 0 0 1-2 2H3M21 8h-3a2 2 0 0 1-2-2V3M3 16h3a2 2 0 0 1 2 2v3M16 21v-3a2 2 0 0 1 2-2h3" strokeLinecap="round" /></svg>
                : <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 8V5a2 2 0 0 1 2-2h3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M21 16v3a2 2 0 0 1-2 2h-3" strokeLinecap="round" /></svg>}
            </Ctrl>
          </div>
        </div>
      </div>

      {/* ---------- MENUS ---------- */}
      {menu === "settings" ? (
        <div className={panel} onClick={(e) => e.stopPropagation()}>
          {menuBtn("speed", "Playback speed", rate === 1 ? "Normal" : `${rate}×`, <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="13" r="8" /><path d="M12 9v4l2 2" strokeLinecap="round" /></svg>)}
          {menuBtn("quality", "Quality", quality === "auto" ? (directBase ? "Direct" : "Auto") : quality === "src" ? "Original" : `${quality}p`, <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 7h18M3 12h18M3 17h18" strokeLinecap="round" /></svg>)}
          {info && info.audio.length > 0 ? menuBtn("audio", "Audio", info.audio[audio]?.label ?? "—", <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 10v4M7 6v12M11 3v18M15 8v8M19 5v14" strokeLinecap="round" /></svg>) : null}
          {info ? menuBtn("subs", "Subtitles", sub === -1 && burnSub === null ? "Off" : "On", <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M7 12h3M7 15h7M13 12h4" strokeLinecap="round" /></svg>) : null}
          {menuBtn("sleep", "Sleep timer", sleepMin > 0 ? `${sleepMin}m` : "Off", <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 3a9 9 0 1 0 9 9M15 3h6v6" strokeLinecap="round" strokeLinejoin="round" /></svg>)}
          <button onClick={() => setNight((n) => !n)} className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[14px] transition hover:bg-white/10">
            <span className="grid h-5 w-5 place-items-center" style={{ color: night ? "var(--color-brand-soft)" : "rgba(255,255,255,0.8)" }}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" strokeLinecap="round" strokeLinejoin="round" /></svg></span>
            <span className="flex-1 font-semibold">Night mode</span>
            <span className="text-[13px]" style={{ color: night ? "var(--color-brand-soft)" : "var(--color-fog-500)" }}>{night ? "On" : "Off"}</span>
          </button>
          {!isLive ? menuBtn("filter", "Family Filter",
            filterLvl === "" ? (filterActive ? "Profile" : "Off") : filterLvl === "off" ? "Off" : filterLvl === "language" ? "Language" : "Family",
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={filterActive ? "var(--color-brand-soft)" : "currentColor"} strokeWidth="2"><path d="M12 3 4 6v6c0 5 3.5 7.5 8 9 4.5-1.5 8-4 8-9V6l-8-3z" strokeLinejoin="round" /></svg>) : null}
        </div>
      ) : null}

      {menu === "filter" ? (
        <div className={panel + " w-[300px]"} onClick={(e) => e.stopPropagation()}>
          {backHdr("Family Filter")}
          {FILTER_LEVELS.map((lv) => rowBtn(filterLvl === lv.v, () => setFilterLvl(lv.v), lv.label))}
          <div className="mx-2 my-1.5 rounded-lg px-2.5 py-2 text-[12px] leading-relaxed" style={{ background: "rgba(255,255,255,0.05)", color: "var(--color-fog-400,#9a9ab0)" }}>
            {filterActive ? (
              <>
                <span style={{ color: "var(--color-brand-soft)" }}>●</span>{" "}
                {filterData?.scanned
                  ? `${filterData.counts.profanity} word${filterData.counts.profanity === 1 ? "" : "s"} muted · ${filterData.counts.scenes} scene${filterData.counts.scenes === 1 ? "" : "s"} skipped`
                  : "Scanning captions for profanity…"}
                {filterData?.noSubs ? " · no captions on this title (language filter needs captions)" : ""}
              </>
            ) : "Filtering is off for this title."}
          </div>
          <div className="my-1 border-t border-white/[0.08]" />
          {markStart == null ? (
            <button onClick={() => setMarkStart(videoRef.current?.currentTime ?? t)} className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[14px] font-semibold transition hover:bg-white/10">
              <span className="grid h-4 w-4 place-items-center" style={{ color: "#ff8a8a" }}><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M5 3v18l6-4 8 4V7a2 2 0 0 0-2-2z" strokeLinejoin="round" /></svg></span>
              <span className="flex-1">Mark a scene to skip…</span>
            </button>
          ) : (
            <div className="px-2.5 py-1.5">
              <div className="mb-1.5 text-[12px] font-bold" style={{ color: "var(--color-fog-300)" }}>From {fmtTime(markStart)} → {fmtTime(t)} <span style={{ color: "var(--color-fog-500)" }}>({Math.max(0, Math.round(t - markStart))}s)</span></div>
              <div className="mb-2 flex flex-wrap gap-1.5">
                {SCENE_PICK.map((c) => (
                  <button key={c.k} onClick={() => setMarkCat(c.k)} className="rounded-full px-2.5 py-1 text-[11.5px] font-bold transition"
                    style={markCat === c.k ? { background: "var(--ai,linear-gradient(135deg,#8b6cff,#d16bff))", color: "#fff" } : { background: "rgba(255,255,255,0.08)", color: "var(--color-fog-300)" }}>{c.label}</button>
                ))}
              </div>
              <div className="text-[11px]" style={{ color: "var(--color-fog-500)" }}>Scrub to where the scene ends, then save.</div>
              <div className="mt-2 flex gap-1.5">
                <button onClick={addSceneCut} className="flex-1 rounded-lg py-1.5 text-[12.5px] font-bold text-white" style={{ background: "var(--ai,linear-gradient(135deg,#8b6cff,#d16bff))" }}>Save skip</button>
                <button onClick={() => setMarkStart(null)} className="rounded-lg px-3 py-1.5 text-[12.5px] font-bold" style={{ background: "rgba(255,255,255,0.08)", color: "var(--color-fog-300)" }}>Cancel</button>
              </div>
            </div>
          )}
          <button onClick={() => filterFileRef.current?.click()} className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[14px] font-semibold transition hover:bg-white/10">
            <span className="grid h-4 w-4 place-items-center" style={{ color: "var(--color-brand-soft)" }}><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1"><path d="M12 15V3M8 7l4-4 4 4" strokeLinecap="round" strokeLinejoin="round" /><path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4" strokeLinecap="round" /></svg></span>
            <span className="flex-1">Import filter list…</span>
            <span className="text-[10px]" style={{ color: "var(--color-fog-500)" }}>.vtt .xml .edl</span>
          </button>
          <div className="mx-2 mb-1 text-[10.5px] leading-relaxed" style={{ color: "var(--color-fog-600,#6a6a80)" }}>
            Pre-made scene lists (e.g. from MovieContentFilter.com) come with exact nudity / violence / language timings, so popular titles filter without marking them yourself.
          </div>
        </div>
      ) : null}

      {menu === "speed" ? <div className={panel} onClick={(e) => e.stopPropagation()}>{backHdr("Playback speed")}{SPEEDS.map((s) => rowBtn(rate === s, () => setRate(s), s === 1 ? "Normal" : `${s}×`))}</div> : null}

      {menu === "quality" ? (
        <div className={panel} onClick={(e) => e.stopPropagation()}>
          {backHdr("Quality")}
          {rowBtn(quality === "auto", () => setQuality("auto"), "Auto", it?.directPlay ? "Direct play" : "Best for the connection")}
          {(info?.qualities ?? []).map((q) => rowBtn(quality === q.id, () => setQuality(q.id), q.label, q.id === "src" ? `As the file is${q.vk ? ` · ${(q.vk / 1000).toFixed(1)} Mbps` : ""}` : `${q.vk / 1000} Mbps`))}
        </div>
      ) : null}

      {menu === "audio" && info ? <div className={panel} onClick={(e) => e.stopPropagation()}>{backHdr("Audio")}{info.audio.map((a) => rowBtn(audio === a.index, () => { pickedRef.current.audio = true; setAudio(a.index); }, a.label, a.lang?.toUpperCase()))}</div> : null}

      {menu === "subs" && info ? (
        <div className={panel} onClick={(e) => e.stopPropagation()}>
          {backHdr("Subtitles")}
          {rowBtn(sub === -1 && burnSub === null, () => { pickedRef.current.sub = true; chooseSub(null); }, "Off")}
          {info.subs.map((s) => rowBtn(sub === s.index || burnSub === s.index, () => { pickedRef.current.sub = true; chooseSub(s); }, s.label, s.bitmap ? "IMG" : s.lang?.toUpperCase()))}
          {extSubs.map((s, k) => rowBtn(sub === embSubCount + k, () => chooseExtSub(k), s.label, "FILE"))}
          <div className="my-1 border-t border-white/[0.08]" />
          <button onClick={() => subFileRef.current?.click()} className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[14px] font-semibold transition hover:bg-white/10">
            <span className="grid h-4 w-4 place-items-center"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3"><path d="M12 5v14M5 12h14" strokeLinecap="round" /></svg></span>
            <span className="flex-1">Load subtitle file…</span>
            <span className="text-[11px]" style={{ color: "var(--color-fog-500)" }}>.srt .vtt</span>
          </button>
          <button onClick={() => setMenu("substyle")} className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[14px] font-semibold transition hover:bg-white/10">
            <span className="grid h-4 w-4 place-items-center"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 7V5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v2M9 20h6M12 4v16" strokeLinecap="round" strokeLinejoin="round" /></svg></span>
            <span className="flex-1">Caption style &amp; sync…</span>
          </button>
        </div>
      ) : null}

      {menu === "substyle" ? (
        <div className={panel} onClick={(e) => e.stopPropagation()}>
          {backHdr("Caption style")}
          {([["Size", ([["S", 80], ["M", 100], ["L", 135], ["XL", 185]] as [string, number][]).map(([l, s]) => ({ l, on: subStyle.size === s, set: () => setSubStyle((p) => ({ ...p, size: s })) }))],
            ["Text", ([["White", "#ffffff"], ["Yellow", "#ffe24a"], ["Soft", "#dcdce4"]] as [string, string][]).map(([l, c]) => ({ l, on: subStyle.color === c, set: () => setSubStyle((p) => ({ ...p, color: c })) }))],
            ["Background", ([["Off", 0], ["Dim", 0.4], ["Solid", 0.78]] as [string, number][]).map(([l, b]) => ({ l, on: subStyle.bg === b, set: () => setSubStyle((p) => ({ ...p, bg: b })) }))],
          ] as [string, { l: string; on: boolean; set: () => void }[]][]).map(([label, opts]) => (
            <div key={label} className="px-2 py-1.5">
              <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wide" style={{ color: "var(--color-fog-500)" }}>{label}</div>
              <div className="flex gap-1.5">
                {opts.map((o) => (
                  <button key={o.l} onClick={o.set} className="flex-1 rounded-lg py-1.5 text-[12.5px] font-bold transition"
                    style={o.on ? { background: "var(--ai,linear-gradient(135deg,#8b6cff,#d16bff))", color: "#fff" } : { background: "rgba(255,255,255,0.06)", color: "var(--color-fog-300)" }}>{o.l}</button>
                ))}
              </div>
            </div>
          ))}
          <div className="px-2 py-1.5">
            <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wide" style={{ color: "var(--color-fog-500)" }}>Sync{subOffset ? ` · ${subOffset > 0 ? "+" : ""}${subOffset.toFixed(1)}s` : ""}</div>
            <div className="flex items-center gap-1.5">
              <button onClick={() => nudgeSub(-0.1)} className="rounded-lg px-3 py-1.5 text-[12.5px] font-bold text-white" style={{ background: "rgba(255,255,255,0.08)" }}>−0.1s</button>
              <button onClick={() => nudgeSub(-subOffset)} className="flex-1 rounded-lg py-1.5 text-[12.5px] font-semibold" style={{ background: "rgba(255,255,255,0.05)", color: "var(--color-fog-300)" }}>Reset</button>
              <button onClick={() => nudgeSub(0.1)} className="rounded-lg px-3 py-1.5 text-[12.5px] font-bold text-white" style={{ background: "rgba(255,255,255,0.08)" }}>+0.1s</button>
            </div>
          </div>
        </div>
      ) : null}

      {menu === "sleep" ? (
        <div className={panel} onClick={(e) => e.stopPropagation()}>
          {backHdr("Sleep timer")}
          {rowBtn(sleepMin === 0, () => setSleepMin(0), "Off")}
          {SLEEPS.map((s) => rowBtn(sleepMin === s, () => setSleepMin(s), `${s} minutes`))}
        </div>
      ) : null}

      {menu === "chapters" && chapters.length > 0 ? (
        <div className="absolute bottom-[92px] right-4 max-h-[60vh] w-[320px] overflow-y-auto rounded-2xl glass-pop p-1.5" onClick={(e) => e.stopPropagation()}>
          <div className="px-3 py-2 text-[13px] font-bold uppercase tracking-wide" style={{ color: "var(--color-fog-400,#9a9ab0)" }}>Chapters</div>
          {chapters.map((c, i) => {
            const active = t >= c.start && (i === chapters.length - 1 || t < chapters[i + 1].start);
            return (
              <button key={i} onClick={() => { seekTo(c.start); setMenu(null); }} className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition hover:bg-white/10">
                <span className="text-[12px] tabular-nums" style={{ color: "var(--color-fog-500)" }}>{fmtTime(c.start)}</span>
                <span className={`flex-1 truncate text-[14px] ${active ? "font-bold" : "font-medium"}`} style={{ color: active ? "var(--color-brand-soft)" : "#fff" }}>{c.title}</span>
              </button>
            );
          })}
        </div>
      ) : null}

      {menu === "help" ? (
        <div className="absolute inset-0 grid place-items-center bg-black/60 p-6" onClick={() => setMenu(null)}>
          <div className="w-full max-w-md rounded-2xl glass-pop p-6" onClick={(e) => e.stopPropagation()}>
            <div className="mb-4 text-[17px] font-bold text-white">Keyboard shortcuts</div>
            <div className="grid grid-cols-2 gap-x-8 gap-y-2 text-[13.5px]" style={{ color: "var(--color-fog-300)" }}>
              {[["Space / K", "Play / pause"], ["← / →", "Skip 10s"], ["J / L", "Skip 10s"], ["↑ / ↓", "Volume"], ["M", "Mute"], ["F", "Fullscreen"], ["P", "Picture-in-Picture"], ["C", "Captions"], ["I", "Stats"], ["< / >", "Speed"], ["0–9", "Jump to %"], ["?", "This menu"]].map(([k, d]) => (
                <div key={k} className="flex items-center justify-between gap-3"><kbd className="rounded bg-white/10 px-2 py-0.5 font-mono text-[12px] text-white">{k}</kbd><span className="flex-1 text-right">{d}</span></div>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      {party.enabled ? <PartyPanel party={party} open={partyOpen && !menu} onClose={() => setPartyOpen(false)}
        title={[info?.show, info?.epTitle].filter(Boolean).join(" · ") || it?.title || ""} /> : null}

      {/* Skip Intro / Skip Credits — from Plex markers */}
      {inIntro && mk?.intro ? (
        <button onClick={(e) => { e.stopPropagation(); seekTo(mk.intro?.end ?? 0); }}
          className="absolute bottom-28 right-6 z-20 inline-flex items-center gap-2 rounded-lg px-5 py-3 text-[14.5px] font-bold text-white backdrop-blur transition active:scale-[0.97]"
          style={{ background: "rgba(20,20,26,0.82)", border: "1px solid rgba(255,255,255,0.35)" }}>
          Skip Intro
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M5 5v14l9-7zM16 5h2v14h-2z" /></svg>
        </button>
      ) : inCredits ? (
        <button onClick={(e) => { e.stopPropagation(); skipCredits(); }}
          className="absolute bottom-28 right-6 z-20 inline-flex items-center gap-2 rounded-lg px-5 py-3 text-[14.5px] font-bold text-white backdrop-blur transition active:scale-[0.97]"
          style={{ background: "rgba(20,20,26,0.82)", border: "1px solid rgba(255,255,255,0.35)" }}>
          {nextEp?.id ? "Next Episode" : "Skip Credits"}
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M5 5v14l9-7zM16 5h2v14h-2z" /></svg>
        </button>
      ) : null}

      {/* Next episode card */}
      {showNext && nextEp ? (
        <div className="absolute bottom-24 right-4 w-[340px] overflow-hidden rounded-2xl glass-pop" onClick={(e) => e.stopPropagation()}>
          <div className="flex gap-3 p-3">
            {nextEp.still ? <Img src={nextEp.still} alt="" className="h-[68px] w-[120px] shrink-0 rounded-lg object-cover" /> : null}
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-bold uppercase tracking-wide" style={{ color: "var(--color-brand-soft)" }}>Up next · in {nextCd}s</div>
              <div className="truncate text-[14px] font-bold text-white">{nextEp.sub}</div>
              <div className="truncate text-[13px]" style={{ color: "var(--color-fog-300)" }}>{nextEp.episodeTitle}</div>
            </div>
          </div>
          <div className="flex gap-2 px-3 pb-3">
            <button onClick={() => nav(`/watch/${nextEp.id}`)} className="flex-1 rounded-lg bg-white py-2 text-[13px] font-bold text-black">Play now</button>
            <button onClick={() => setNextDismissed(true)} className="rounded-lg px-4 py-2 text-[13px] font-bold text-white" style={{ background: "rgba(255,255,255,0.12)" }}>Dismiss</button>
          </div>
        </div>
      ) : null}

      {resumeAt > 15 && t < resumeAt + 2 && playing ? (
        <div className="absolute bottom-28 left-4 rounded-xl glass-pop px-4 py-2.5 text-[13px] font-semibold text-white">Resumed from {fmtTime(resumeAt)}</div>
      ) : null}

      {filtToast ? (
        <div key={filtToast.key} className="pointer-events-none absolute bottom-28 left-4 z-30 flex items-center gap-2 rounded-xl px-4 py-2.5 text-[13px] font-bold text-white backdrop-blur" style={{ background: "rgba(139,108,255,0.85)" }}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M12 3 4 6v6c0 5 3.5 7.5 8 9 4.5-1.5 8-4 8-9V6l-8-3z" strokeLinejoin="round" /></svg>
          {filtToast.label}
        </div>
      ) : null}

      {stillWatching ? (
        <div className="absolute inset-0 z-30 grid place-items-center bg-black/85 px-8 text-center backdrop-blur-sm" onClick={(e) => e.stopPropagation()}>
          <div className="max-w-md">
            <h2 className="font-display text-[26px] font-extrabold text-white sm:text-[30px]">Still watching?</h2>
            <p className="mt-2 text-[14px]" style={{ color: "var(--color-fog-400,#9a9ab0)" }}>
              {nextEp?.sub ? `Up next · ${nextEp.sub}` : "You've been watching for a while."}
            </p>
            <div className="mt-7 flex justify-center gap-3">
              <button onClick={() => { setStreak(0); setStillWatching(false); if (nextEp?.id) nav(`/watch/${nextEp.id}`); }} className="rounded-xl bg-white px-7 py-3 text-[14.5px] font-bold text-black">Continue watching</button>
              <button onClick={() => nav(-1)} className="rounded-xl px-6 py-3 text-[14.5px] font-bold text-white" style={{ background: "rgba(255,255,255,0.12)" }}>Exit</button>
            </div>
          </div>
        </div>
      ) : null}

      {ownerStop ? (
        <div className="absolute inset-0 z-40 grid place-items-center overflow-hidden px-8 text-center" style={{ background: "#0b0b12" }} onClick={(e) => e.stopPropagation()}>
          {it?.art || it?.poster ? <Img src={(it.art || it.poster)!} alt="" className="absolute inset-0 h-full w-full scale-110 object-cover opacity-40 blur-2xl" /> : null}
          <div className="absolute inset-0" style={{ background: "rgba(8,8,14,0.72)" }} />
          <div className="relative max-w-md">
            <h2 className="font-display text-[24px] font-extrabold text-white sm:text-[28px]">The owner stopped this stream</h2>
            {ownerStop.reason ? <p className="mt-3 text-[15.5px] leading-snug text-white/85">{ownerStop.reason}</p> : null}
            <div className="mt-7 flex justify-center">
              <button autoFocus onClick={() => nav(-1)} className="rounded-xl bg-white px-8 py-3 text-[14.5px] font-bold text-black">Back</button>
            </div>
          </div>
        </div>
      ) : null}

      {err && !ownerStop ? (
        <div className="absolute inset-0 grid place-items-center bg-black/80 px-8 text-center">
          <div className="max-w-md">
            <h2 className="text-xl font-bold text-white">Couldn’t play this title</h2>
            <p className="mt-2 text-[14px]" style={{ color: "var(--color-fog-400,#9a9ab0)" }}>{it?.videoCodec?.toUpperCase()} / {it?.container?.toUpperCase()} failed to stream. The transcoder may still be warming up.</p>
            <div className="mt-6 flex justify-center gap-3">
              <button onClick={() => { setErr(false); load(videoRef.current?.currentTime ?? 0); }} className="rounded-xl bg-white px-6 py-2.5 text-[14px] font-bold text-black">Retry</button>
              <button onClick={() => nav(-1)} className="rounded-xl px-6 py-2.5 text-[14px] font-bold text-white" style={{ background: "rgba(255,255,255,0.12)" }}>Back</button>
            </div>
          </div>
        </div>
      ) : null}
      <CinemaPreroll gate={cinema} />
      <ScreenTimeGate st={screenTime} art={it?.art || it?.poster} />
    </div>
  );
}

function Ctrl({ children, onClick, label, active }: { children: React.ReactNode; onClick: () => void; label: string; active?: boolean }) {
  return (
    <button onClick={(e) => { e.stopPropagation(); onClick(); }} aria-label={label} title={label}
      className="grid h-10 w-10 place-items-center rounded-full transition hover:bg-white/15" style={{ color: active ? "var(--color-brand-soft)" : "#fff" }}>
      {children}
    </button>
  );
}
