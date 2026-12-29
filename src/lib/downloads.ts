// Offline downloads — only inside the Marquee iPhone/iPad app, which does the downloading and
// the offline playing itself (see apple/Marquee/Downloads.swift). The page asks the app through
// its message bridge and hears back through "marquee-native-downloads" events.
import { useEffect, useState } from "react";

export type DlState = { id: string; q: string; state: "preparing" | "downloading" | "paused" | "done" | "failed"; pct: number; error: string };
type Bridge = { postMessage: (m: unknown) => void };
type NativeWin = { webkit?: { messageHandlers?: { marqueeNative?: Bridge } }; __marqueeNative?: { download?: number } };

const bridge = () => (window as unknown as NativeWin).webkit?.messageHandlers?.marqueeNative;
/** True inside an app version that can download. */
export const canDownload = () => !!bridge() && !!(window as unknown as NativeWin).__marqueeNative?.download;

let list: DlState[] = [];
const subs = new Set<(l: DlState[]) => void>();
let listening = false;
function listen() {
  if (listening || typeof window === "undefined") return;
  listening = true;
  window.addEventListener("marquee-native-downloads", (e) => {
    const d = (e as CustomEvent).detail;
    if (Array.isArray(d)) { list = d as DlState[]; subs.forEach((f) => f(list)); }
  });
  bridge()?.postMessage({ action: "dlstate" });
}

/** The phone's downloads, kept current while the page is open. */
export function useDownloads(): DlState[] {
  const [l, setL] = useState<DlState[]>(list);
  useEffect(() => {
    if (!canDownload()) return;
    listen();
    subs.add(setL);
    setL(list);
    return () => { subs.delete(setL); };
  }, []);
  return l;
}

export const downloadTitle = (m: { id: string; q: "720" | "1080"; title: string; sub?: string; poster?: string | null }) =>
  bridge()?.postMessage({ action: "download", id: m.id, q: m.q, title: m.title, sub: m.sub ?? "", poster: m.poster ?? "" });
export const openDownloads = () => bridge()?.postMessage({ action: "downloads" });
export const playDownload = (id: string) => bridge()?.postMessage({ action: "dlplay", id });
