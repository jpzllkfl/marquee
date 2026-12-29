import { useEffect, useRef } from "react";
import Hls from "hls.js";
import { api } from "../lib/api";
import type { FilterCut } from "../lib/api";

// Our OWN muted preview: plays the title's actual video with ZERO player chrome (no YouTube
// controls/branding, ever) and full control over framing. iOS/macOS Safari play the HLS
// stream natively via <video src>; everywhere else we drive it with hls.js. We seek to a
// FRACTION of the runtime (default ~18% in) so the preview lands in the body of the film —
// never on studio bumpers, opening logos or end credits. Even muted, we still skip past any
// "skip"-flagged scene so a preview can't surface filtered content. Same cookie-authed /hls
// stream the player uses — no cast token needed.
export default function HeroPreviewVideo({
  id, muted, startAt = 0, fit = "cover", onReady,
}: {
  id: string;
  muted: boolean;
  startAt?: number;   // absolute seconds to begin at (the caller prewarms this exact segment)
  fit?: "cover" | "contain";
  onReady?: () => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const skips = useRef<FilterCut[]>([]);
  const readyRef = useRef(onReady);
  readyRef.current = onReady;   // keep latest without re-running the init effect

  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    let hls: Hls | null = null;
    let alive = true;

    api.playFilter(id)
      .then((f) => { if (alive) skips.current = (f?.cuts || []).filter((c) => c.action === "skip"); })
      .catch(() => { /* unscanned → play as-is */ });

    const src = `/hls/${id}/q720_a0/index.m3u8`;
    // Seek into the body of the content once we know its real duration (fires for both the
    // native HLS path and hls.js). Clamp so we never seek into the opening or the credits.
    const onMeta = () => {
      if (!alive) return;
      const d = video.duration;
      // Only seek if the content is comfortably longer than the start point (else play from 0).
      if (startAt > 0 && d && isFinite(d) && d > startAt + 30) {
        try { video.currentTime = startAt; } catch { /* seek not ready */ }
      }
      video.play().catch(() => { /* autoplay may defer */ });
    };
    const onPlaying = () => { if (alive) readyRef.current?.(); };
    video.addEventListener("loadedmetadata", onMeta);
    video.addEventListener("playing", onPlaying);

    // hls.js wherever it can run. Chrome and Edge now claim to play HLS themselves, but their
    // built-in player stalls on a seek into our on-demand stream; only iPhone/iPad Safari (no
    // MediaSource) should take the native path. startPosition loads the right segment first.
    if (Hls.isSupported()) {
      hls = new Hls({ maxBufferLength: 20, startLevel: -1, startFragPrefetch: true, startPosition: startAt > 0 ? startAt : -1 });
      hls.loadSource(src);
      hls.attachMedia(video);
    } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = src;                                  // iPhone / iPad Safari: native HLS
    }

    const onTime = () => {
      const t = video.currentTime;
      for (const c of skips.current) {
        if (t >= c.start - 0.1 && t < c.end) { try { video.currentTime = c.end + 0.05; } catch { /* noop */ } break; }
      }
    };
    video.addEventListener("timeupdate", onTime);

    return () => {
      alive = false;
      video.removeEventListener("loadedmetadata", onMeta);
      video.removeEventListener("timeupdate", onTime);
      video.removeEventListener("playing", onPlaying);
      if (hls) hls.destroy();
      try { video.pause(); video.removeAttribute("src"); video.load(); } catch { /* noop */ }
    };
  }, [id, startAt]);

  useEffect(() => { if (ref.current) ref.current.muted = muted; }, [muted]);

  return (
    <video ref={ref} muted={muted} playsInline preload="auto" tabIndex={-1} aria-hidden
      className="absolute inset-0 h-full w-full" style={{ objectFit: fit }} />
  );
}
