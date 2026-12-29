import { useState } from "react";
import { CINEMA_MODES, getCinemaMode, setCinemaMode } from "../lib/cinema";
import type { CinemaMode } from "../lib/cinema";
import { useProfile } from "../lib/profile";

/* Settings → Playback: "Cinema mode" for THIS device (kept in the browser, not on the server).
   Off unless someone turns it on. A kids profile cannot have it: shown as Off and locked. */
export default function CinemaSetting() {
  const { profile } = useProfile();
  const kid = !!profile?.kid;
  const [mode, setMode] = useState<CinemaMode>(getCinemaMode);
  const pick = (m: CinemaMode) => { setMode(m); setCinemaMode(m); };
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-2xl px-4 py-3.5" style={{ background: "var(--glass-field)", border: "1px solid rgba(255,255,255,0.06)" }}>
      <label htmlFor="cinema-mode" className="min-w-0 flex-1 basis-[240px]">
        <div className="text-[14.5px] font-semibold" style={{ color: "var(--color-fog-100)" }}>Cinema mode</div>
        <div className="mt-0.5 text-[12.5px] leading-snug" style={{ color: "var(--color-fog-500)" }}>
          {kid
            ? "Not available on a kids profile."
            : "Before a film on this device: the lights dim, a trailer or two for what is coming to the library, then the feature. Skipped when you pick a film back up, for episodes and in Watch together."}
        </div>
      </label>
      <select id="cinema-mode" disabled={kid} value={kid ? "off" : mode} onChange={(e) => pick(e.target.value as CinemaMode)}
        className="w-full rounded-xl px-3 py-2.5 text-[14px] font-medium outline-none transition focus:border-white/25 disabled:opacity-50 sm:w-[210px]"
        style={{ background: "var(--color-ink-850, #101017)", border: "1px solid rgba(255,255,255,0.09)", color: "var(--color-fog-100)" }}>
        {CINEMA_MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
      </select>
    </div>
  );
}
