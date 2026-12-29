import { useEffect } from "react";
import { useNavigate, useLocation } from "react-router-dom";

// Samsung TV (Tizen) remote glue. Renders nothing. The D-pad arrows and Enter
// already arrive as standard ArrowUp/Down/Left/Right/Enter keys, which the /tv
// pages handle. The one key the platform treats specially is RETURN/BACK
// (keyCode 10009): left unhandled, Tizen closes the whole app. Here we turn it
// into normal in-app back navigation, and only exit the app from the TV home.
declare global {
  interface Window {
    tizen?: {
      application?: { getCurrentApplication?: () => { exit?: () => void } };
      tvinputdevice?: { registerKey?: (name: string) => void };
    };
  }
}

const isTizen = () => typeof navigator !== "undefined" && /Tizen/i.test(navigator.userAgent);

export default function TizenRemote() {
  const nav = useNavigate();
  const loc = useLocation();

  useEffect(() => {
    if (!isTizen()) return;

    // Make sure useful remote keys are delivered to the page.
    try {
      const reg = window.tizen?.tvinputdevice?.registerKey;
      if (reg) ["MediaPlayPause", "MediaPlay", "MediaPause", "MediaStop", "MediaRewind", "MediaFastForward", "ColorF0Red"].forEach((k) => { try { reg(k); } catch { /* key not supported on this model */ } });
    } catch { /* API absent */ }

    const exitApp = () => {
      try { window.tizen?.application?.getCurrentApplication?.()?.exit?.(); } catch { /* ignore */ }
    };

    const onBack = () => {
      const p = window.location.pathname;
      // At the TV home there's nowhere to go back to → leave the app.
      if (p === "/tv" || p === "/tv/") { exitApp(); return; }
      // Anywhere else in the TV UI → go back one step, or home if we can't.
      if (window.history.length > 1) nav(-1);
      else nav("/tv");
    };

    // Tizen fires BACK two ways depending on model/firmware — cover both.
    const onHwKey = (e: Event) => {
      const name = (e as unknown as { keyName?: string }).keyName;
      if (name === "back" || name === "exit") { e.preventDefault?.(); onBack(); }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.keyCode === 10009) { e.preventDefault(); onBack(); }
    };

    document.addEventListener("tizenhwkey", onHwKey);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("tizenhwkey", onHwKey);
      window.removeEventListener("keydown", onKey);
    };
  }, [nav, loc.pathname]);

  return null;
}
