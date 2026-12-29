import { useCallback, useEffect, useRef, useState } from "react";
import Img from "./Img";

// A self-healing <Img>. If a load fails (a flaky tunnel, an image still being
// generated, a dropped request), it retries with backoff + a cache-bust param instead
// of leaving a permanently blank tile — and gives failed images another shot whenever
// the app regains focus or connectivity. Crucial in the PWA, where there's no refresh.
// When it finally gives up it renders nothing, so the parent's fallback (gradient +
// title) shows through.

type Props = Omit<React.ImgHTMLAttributes<HTMLImageElement>, "src"> & { src?: string | null };

const MAX = 4;

export default function SmartImg({ src, onError, ...rest }: Props) {
  const [n, setN] = useState(0);        // retry attempt
  const [dead, setDead] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  // reset whenever the source changes
  useEffect(() => {
    setN(0); setDead(false);
    return () => { if (timer.current) window.clearTimeout(timer.current); };
  }, [src]);

  // when the app comes back to the foreground or the network returns, retry the dead ones
  useEffect(() => {
    const retry = () => setDead((d) => { if (d) { setN((x) => x + 1); return false; } return d; });
    const onVis = () => { if (document.visibilityState === "visible") retry(); };
    window.addEventListener("online", retry);
    document.addEventListener("visibilitychange", onVis);
    return () => { window.removeEventListener("online", retry); document.removeEventListener("visibilitychange", onVis); };
  }, []);

  const handleErr = useCallback((e: React.SyntheticEvent<HTMLImageElement>) => {
    setN((cur) => {
      if (cur < MAX) {
        const delay = Math.min(800 * 2 ** cur, 8000);   // 0.8s, 1.6s, 3.2s, 6.4s
        timer.current = window.setTimeout(() => setN((x) => x + 1), delay);
        return cur;
      }
      setDead(true);
      return cur;
    });
    onError?.(e);
  }, [onError]);

  if (!src || dead) return null;
  // only retries carry a cache-bust, so a first successful load stays CDN/browser-cacheable
  const url = n ? src + (src.includes("?") ? "&" : "?") + "_r=" + n : src;
  // lazy + async by default (a caller can still pass loading="eager"): SmartImg is used for
  // grid/row artwork, which should never download until it's near the screen
  return <Img loading="lazy" decoding="async" src={url} onError={handleErr} {...rest} />;
}
