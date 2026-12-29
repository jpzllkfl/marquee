// Watch together: keeps this player on the same moment as everyone else in a room.
//
// The server (server/party.py) holds the room: one title, one shared play/pause/position that
// anyone in the room may change, who is there, and a short chat. This hook
//   - learns of changes by long-polling (the request is held up to ~20 s and answered the
//     moment something changes),
//   - steers the <video> towards where the room is (a jump when far off, a 5% speed nudge when
//     close), and
//   - tells the room when the person here presses play or pause, or seeks.
//
// Play and pause are read from the video's own events, so the lock screen and media keys count
// too. Seeks are NOT read from events: the player seeks on its own for resume, quality changes
// and the family filter's scene skips, and none of those may drag the room along. The player
// calls `seek()` for the ones a person asked for.
import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { useNavigate } from "react-router-dom";
import type { LinkAddress } from "./api";

export type PartyMember = { n: number; name: string; host: boolean; position: number; buffering: boolean; insync: boolean };
export type PartyLine = { id: number; t: number; kind: "chat" | "react" | "sys"; name: string; text: string };
export type PartyState = { playing: boolean; position: number; at: number; hold: boolean; by: string };
export type PartyRoom = {
  code: string; rk: string; rev: number; host: string; state: PartyState;
  waiting: string[]; members: PartyMember[]; log: PartyLine[]; you: number | null;
};
export type PartyCut = { start: number; end: number; action?: string };
type Sess = { code: string; member: string };
type Answer = { status: number; rtt: number; j: { address?: LinkAddress; room?: PartyRoom; now?: number; code?: string; member?: string; rev?: number; changed?: boolean; retry?: number; error?: string } };

const SS = "mgx.party";           // this tab's seat in a room, so a reload takes the same seat
const FAR = 1.5;                  // further from the room than this (s): jump
const NEAR = 0.3;                 // closer than this: leave alone
const BEAT_MS = 5000;
const TICK_MS = 500;
// Put the room's code in the address (or take it out) without a navigation.
function urlCode(code: string | null) {
  const u = new URL(location.href);
  if ((u.searchParams.get("party") || null) === code) return;
  if (code) u.searchParams.set("party", code); else u.searchParams.delete("party");
  window.history.replaceState(window.history.state, "", u);
}
const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

async function post(op: string, body: Record<string, unknown>, keepalive = false): Promise<Answer> {
  const t0 = performance.now();
  const r = await fetch(`/api/party/${op}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    credentials: "same-origin", keepalive,
  });
  let j = {};
  try { j = await r.json(); } catch { /* not JSON */ }
  return { status: r.status, rtt: performance.now() - t0, j };
}

// The link to a room is built on the address the server says other people can open (the same
// one invite links use), not on whatever is in this browser's address bar: a room started at
// "localhost" used to give a link that opened for nobody else. "" when there is no such address.
export function partyLink(room: { rk: string; code: string }, address?: LinkAddress) {
  const base = address ? address.url : location.origin;         // no answer: an older server
  return base ? `${base}/watch/${encodeURIComponent(room.rk)}?party=${room.code}` : "";
}

export function useParty(
  videoRef: RefObject<HTMLVideoElement | null>,
  rk: string | undefined,
  opts: { enabled?: boolean; cuts?: () => PartyCut[] } = {},
) {
  const enabled = opts.enabled !== false;
  const navigate = useNavigate();
  const navRef = useRef(navigate); navRef.current = navigate;
  const rkRef = useRef(rk); rkRef.current = rk;
  const cutsRef = useRef(opts.cuts); cutsRef.current = opts.cuts;

  const [sess, setSess] = useState<Sess | null>(null);
  const [room, setRoom] = useState<PartyRoom | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [needsTap, setNeedsTap] = useState(false);
  const [address, setAddress] = useState<LinkAddress | undefined>(undefined);   // what the room's link is built on

  const sessRef = useRef<Sess | null>(null);
  const roomRef = useRef<PartyRoom | null>(null);
  const tapRef = useRef(false);
  const clock = useRef({ off: 0, rtt: Infinity });      // server time minus this device's time
  const pending = useRef(0);                            // our own presses not yet answered
  const follow = useRef("");                            // the title we are navigating to, after the room
  const marks = useRef({ play: 0, pause: 0 });          // play/pause we caused ourselves
  const prevRate = useRef(1);
  const rejoining = useRef(false);
  const beatNow = useRef<() => void>(() => {});

  const serverNow = () => Date.now() + clock.current.off;
  const learn = (a: Answer) => {
    if (!a.j.now) return;
    const c = clock.current;
    if (a.rtt <= c.rtt) { c.rtt = a.rtt; c.off = a.j.now - (Date.now() - a.rtt / 2); }
    else c.rtt *= 1.1;                                  // let a later, slower sample win eventually
  };
  const putSess = (s: Sess | null) => {
    sessRef.current = s; setSess(s);
    try { if (s) sessionStorage.setItem(SS, JSON.stringify(s)); else sessionStorage.removeItem(SS); } catch { /* ignore */ }
  };
  const putTap = (b: boolean) => { tapRef.current = b; setNeedsTap(b); };

  const end = useCallback((why: string) => {
    putSess(null);
    roomRef.current = null; setRoom(null);
    putTap(false);
    follow.current = "";
    urlCode(null);
    setNotice(why);
    const v = videoRef.current;
    if (v) v.playbackRate = prevRate.current;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const accept = useCallback((next: PartyRoom) => {
    if (!sessRef.current) return;
    const cur = roomRef.current;
    if (cur && next.rev < cur.rev) return;                        // an older answer arriving late
    // While a press of ours is on its way, what we pressed stands: an answer that left the
    // server before it must not undo it for a moment.
    if (cur && pending.current > 0 && next.rk === cur.rk) next = { ...next, state: cur.state };
    roomRef.current = next; setRoom(next);
    if (next.rk !== rkRef.current && follow.current !== next.rk) {  // the room moved on: go with it
      follow.current = next.rk;
      navRef.current(`/watch/${encodeURIComponent(next.rk)}?party=${next.code}`, { replace: true });
    }
  }, []);

  const enter = useCallback(async (code: string, member?: string): Promise<boolean> => {
    const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
    if (clean.length < 6) { setError("A room code has 6 letters and numbers."); return false; }
    setBusy(true); setError(""); setNotice("");
    try {
      const a = await post("join", { code: clean, member });
      if (a.status === 200 && a.j.room && a.j.member) {
        learn(a);
        setAddress(a.j.address);
        if (!sessRef.current) prevRate.current = videoRef.current?.playbackRate || 1;
        roomRef.current = null;
        putSess({ code: a.j.room.code, member: a.j.member });
        accept(a.j.room);
        return true;
      }
      const msg = a.status === 404 ? "There is no room with that code. It may have ended."
        : a.status === 403 ? "This profile can't watch what that room is watching."
        : a.status === 409 ? "That room is full."
        : a.status === 401 ? "Sign in first, then open the link again."
        : "Couldn't join the room. Try again.";
      if (sessRef.current) end(msg); else { setError(msg); urlCode(null); }
      return false;
    } catch { setError("Couldn't reach the server. Try again."); return false; }
    finally { setBusy(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accept, end]);

  // An answer that is not a plain yes: the room is gone, off limits, or we were dropped for going quiet.
  const trouble = useCallback((status: number) => {
    if (status === 404) end("The room has ended.");
    else if (status === 403) end("This profile can't watch what the room moved on to.");
    else if (status === 401) end("You were signed out, so you left the room.");
    else if (status === 410 && sessRef.current && !rejoining.current) {
      rejoining.current = true;
      enter(sessRef.current.code).finally(() => { rejoining.current = false; });
    }
  }, [end, enter]);

  const push = useCallback(async (playing: boolean, position: number, moveTo?: string) => {
    const s = sessRef.current, cur = roomRef.current;
    if (!s || !cur) return;
    if (!moveTo) {
      roomRef.current = { ...cur, state: { ...cur.state, playing, position, at: serverNow() } };
      setRoom(roomRef.current);
    }
    pending.current++;
    try {
      const a = await post("state", { code: s.code, member: s.member, playing, position, rk: moveTo ?? rkRef.current, move: !!moveTo });
      pending.current--;
      learn(a);
      if (a.status === 200 && a.j.room) accept(a.j.room); else trouble(a.status);
    } catch { pending.current--; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accept, trouble]);

  const start = useCallback(async () => {
    if (!rkRef.current || sessRef.current) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const v = videoRef.current;
      const a = await post("create", { rk: rkRef.current, position: v?.currentTime ?? 0, playing: v ? !v.paused : true });
      if (a.status === 200 && a.j.room && a.j.member) {
        learn(a);
        setAddress(a.j.address);
        prevRate.current = v?.playbackRate || 1;
        putSess({ code: a.j.room.code, member: a.j.member });
        accept(a.j.room);
      } else setError(a.status === 403 ? "This profile can't share this title." : "Couldn't start a room. Try again.");
    } catch { setError("Couldn't reach the server. Try again."); }
    finally { setBusy(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accept]);

  const leave = useCallback(() => {
    const s = sessRef.current;
    if (s) post("leave", { code: s.code, member: s.member }, true).catch(() => {});
    end("");
  }, [end]);

  const say = useCallback(async (text: string, emoji = "") => {
    const s = sessRef.current;
    if (!s) return;
    try { const a = await post("say", { code: s.code, member: s.member, text, emoji }); if (a.status !== 200 && a.status !== 429) trouble(a.status); }
    catch { /* the next poll shows whether it went */ }
  }, [trouble]);

  /** The person here chose a new moment (scrubber, ±10 s, chapter, Skip Intro): take the room there. */
  const seek = useCallback((time: number) => {
    const cur = roomRef.current;
    if (!sessRef.current || !cur || cur.rk !== rkRef.current) return;
    push(cur.state.playing, Math.max(0, time));
  }, [push]);

  /** Browsers refuse to start sound without a touch: this is that touch. */
  const tap = useCallback(() => {
    const v = videoRef.current;
    marks.current.play = performance.now();
    v?.play().then(() => putTap(false)).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- a link with ?party=CODE joins on its own -----------------------------
  const autoDone = useRef(false);
  useEffect(() => {
    if (!enabled || autoDone.current) return;
    autoDone.current = true;
    const code = new URLSearchParams(location.search).get("party");
    if (!code) return;
    let seat: Sess | null = null;
    try { seat = JSON.parse(sessionStorage.getItem(SS) || "null"); } catch { /* ignore */ }
    enter(code, seat && seat.code === code.toUpperCase() ? seat.member : undefined);
  }, [enabled, enter]);

  // ---- leaving the player leaves the room -----------------------------------
  useEffect(() => () => {
    const s = sessRef.current;
    if (s) post("leave", { code: s.code, member: s.member }, true).catch(() => {});
    const v = videoRef.current;
    if (s && v) v.playbackRate = prevRate.current;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- the address bar always carries the room, so it can be copied or reloaded
  useEffect(() => { if (sess) urlCode(sess.code); }, [sess, rk]);

  // ---- this player went to another title (next episode): the room goes too ---
  useEffect(() => {
    const cur = roomRef.current;
    if (!rk || !sessRef.current || !cur) return;
    if (rk === follow.current) { follow.current = ""; return; }   // we arrived where the room sent us
    if (rk !== cur.rk) push(true, 0, rk);
  }, [rk, push]);

  // ---- long poll ------------------------------------------------------------
  useEffect(() => {
    if (!sess) return;
    let alive = true;
    const ac = new AbortController();
    (async () => {
      let fails = 0;
      while (alive) {
        try {
          const rev = roomRef.current?.rev ?? 0;
          const r = await fetch(`/api/party/poll?code=${sess.code}&member=${encodeURIComponent(sess.member)}&rev=${rev}`,
            { signal: ac.signal, cache: "no-store", credentials: "same-origin", headers: { Accept: "application/json" } });
          if (!alive) return;
          if (r.status !== 200) {
            if ([401, 403, 404, 410].includes(r.status)) { trouble(r.status); return; }
            throw new Error(String(r.status));
          }
          const j = (await r.json()) as Answer["j"];
          if (!alive) return;
          fails = 0;
          if (j.changed && j.room) accept(j.room);
          if (j.retry) await sleep(j.retry);            // the server is holding too many: ask again shortly
        } catch {
          if (!alive) return;
          fails++;
          await sleep(Math.min(8000, 1000 * fails));
        }
      }
    })();
    return () => { alive = false; ac.abort(); };
  }, [sess, accept, trouble]);

  // ---- steer the video, report presses, send heartbeats ----------------------
  useEffect(() => {
    const v = videoRef.current;
    if (!sess || !v) return;
    let loading = v.readyState === 0;
    let loadTimer = 0;
    let stalledSince = 0;
    let buffering = false;
    let nudging = false;
    let seekAt = 0;            // when our last jump began
    let seekDone = 0;          // and when it landed
    let lead = 0.3;            // how far ahead to aim, to land on time (the last jump's cost)
    let parkedAt = -1;         // where we last jumped to while the room was paused
    let localWait = false;     // parked after a scene skip, until the room catches up

    const beat = async () => {
      const s = sessRef.current;
      if (!s) return;
      try {
        const a = await post("beat", { code: s.code, member: s.member, position: v.currentTime || 0, buffering });
        learn(a);
        if (a.status !== 200) trouble(a.status);
      } catch { /* the poll loop reports a dead connection */ }
    };
    beatNow.current = beat;

    const onLoadStart = () => { loading = true; window.clearTimeout(loadTimer); };
    const onCanPlay = () => { window.clearTimeout(loadTimer); loadTimer = window.setTimeout(() => { loading = false; }, 300); };
    const onSeeked = () => {
      if (!seekAt) return;
      seekDone = performance.now();
      lead = Math.min(6, Math.max(0.2, (seekDone - seekAt) / 1000));
      seekAt = 0;
    };
    // A play or pause that we did not cause, on a loaded video, is the person here pressing it.
    const pressed = (play: boolean) => {
      const cur = roomRef.current;
      if (!cur || cur.rk !== rkRef.current) return;
      const mark = play ? "play" : "pause";
      if (performance.now() - marks.current[mark] < 1000) { marks.current[mark] = 0; return; }
      if (loading || v.readyState === 0) return;                      // the player loading or reloading itself
      if (!play && (v.ended || document.visibilityState === "hidden"
        || (Number.isFinite(v.duration) && v.currentTime >= v.duration - 0.75))) return;   // the end, or the phone locking
      if (play === cur.state.playing) return;                         // the room already means that
      push(play, v.currentTime || 0);
    };
    const onPlay = () => { if (tapRef.current) putTap(false); pressed(true); };
    const onPause = () => pressed(false);

    const tick = () => {
      const cur = roomRef.current;
      if (!cur || cur.rk !== rkRef.current || v.ended) return;
      const st = cur.state;
      const roomPlaying = st.playing && !st.hold;
      let target = st.position + (roomPlaying ? Math.max(0, (serverNow() - st.at) / 1000) : 0);
      if (Number.isFinite(v.duration) && v.duration > 0) target = Math.min(target, v.duration);

      // The family filter skips scenes for this person only. While the room is inside a scene
      // this player skipped, it sits at the scene's end and waits for the room to arrive.
      localWait = false;
      for (const c of cutsRef.current?.() ?? []) {
        if (c.action && c.action !== "skip") continue;
        if (target >= c.start && target < c.end) { target = c.end + 0.05; localWait = true; break; }
        if (target >= c.start - 3 && target < c.start && v.currentTime >= c.end && v.currentTime <= c.end + 2) {
          target = v.currentTime; localWait = true; break;            // skipped a touch early: wait here
        }
      }
      const wantPlay = roomPlaying && !localWait;

      // tell the room when this player has been stuck loading for more than 2 s
      const now = performance.now();
      const stuck = (v.readyState < 3 || v.seeking) && !tapRef.current && (wantPlay || st.hold);
      if (stuck) {
        if (!stalledSince) stalledSince = now;
        if (!buffering && now - stalledSince > 2000) { buffering = true; beat(); }
      } else {
        stalledSince = 0;
        if (buffering) { buffering = false; beat(); }
      }
      if (v.readyState < 1) return;

      if (wantPlay && v.paused && !tapRef.current) {
        marks.current.play = now;
        v.play().catch((e: { name?: string }) => { if (e?.name === "NotAllowedError") putTap(true); });
      } else if (!wantPlay && !v.paused) {
        marks.current.pause = now;
        v.pause();
      }
      if (v.seeking) return;

      const diff = v.currentTime - target;                            // + means ahead of the room
      const off = Math.abs(diff);
      let rate = 1;
      if (wantPlay) parkedAt = -1;
      if (!wantPlay) {
        nudging = false;
        // one jump per resting place: a browser that lands a little off is not asked again and again
        if (off > 0.4 && now - seekDone > 1000 && Math.abs(target - parkedAt) > 0.05) { parkedAt = target; seekAt = now; v.currentTime = target; }
      } else if (off > FAR) {
        nudging = false;
        if (now - seekDone > 1500) { seekAt = now; v.currentTime = target + lead; }
      } else if (off > NEAR || (nudging && off > 0.1)) {
        nudging = true;
        rate = diff < 0 ? 1.05 : 0.95;
      } else nudging = false;
      if (v.playbackRate !== rate) v.playbackRate = rate;             // a room runs at normal speed
    };

    v.addEventListener("loadstart", onLoadStart);
    v.addEventListener("emptied", onLoadStart);
    v.addEventListener("canplay", onCanPlay);
    v.addEventListener("seeked", onSeeked);
    v.addEventListener("play", onPlay);
    v.addEventListener("pause", onPause);
    const tickIv = window.setInterval(tick, TICK_MS);
    const beatIv = window.setInterval(beat, BEAT_MS);
    beat();
    return () => {
      window.clearInterval(tickIv); window.clearInterval(beatIv); window.clearTimeout(loadTimer);
      v.removeEventListener("loadstart", onLoadStart); v.removeEventListener("emptied", onLoadStart);
      v.removeEventListener("canplay", onCanPlay); v.removeEventListener("seeked", onSeeked);
      v.removeEventListener("play", onPlay); v.removeEventListener("pause", onPause);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sess, push, trouble]);

  return {
    enabled,
    on: !!sess && !!room,
    room, busy, error, notice, needsTap, address,
    /** where the room is right now, in seconds */
    roomPosition: () => {
      const st = roomRef.current?.state;
      if (!st) return 0;
      return st.position + (st.playing && !st.hold ? Math.max(0, (serverNow() - st.at) / 1000) : 0);
    },
    start, join: enter, leave, say, seek, tap,
    clearNotice: () => setNotice(""),
  };
}

export type Party = ReturnType<typeof useParty>;
