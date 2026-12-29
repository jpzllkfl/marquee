import { useThemeMusicChoice } from "../lib/themeMusic";

/* Settings → Playback: how loud a title's theme music is on THIS device. Soft or normal: there is
   no off and no mute button anywhere (the device's own volume does that). */
export default function ThemeMusicSetting() {
  const [level, set] = useThemeMusicChoice();
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-2xl px-4 py-3.5" style={{ background: "var(--glass-field)", border: "1px solid rgba(255,255,255,0.06)" }}>
      <label htmlFor="theme-music" className="min-w-0 flex-1 basis-[240px]">
        <div className="text-[14.5px] font-semibold" style={{ color: "var(--color-fog-100)" }}>Theme music</div>
        <div className="mt-0.5 text-[12.5px] leading-snug" style={{ color: "var(--color-fog-500)" }}>On this device: plays when you open a movie, show, collection or universe.</div>
      </label>
      <select id="theme-music" value={level === "normal" ? "normal" : "soft"} onChange={(e) => set(e.target.value as "soft" | "normal")}
        className="w-full rounded-xl px-3 py-2.5 text-[14px] font-medium outline-none transition focus:border-white/25 sm:w-[210px]"
        style={{ background: "var(--color-ink-850, #101017)", border: "1px solid rgba(255,255,255,0.09)", color: "var(--color-fog-100)" }}>
        <option value="soft">Soft</option>
        <option value="normal">Normal</option>
      </select>
    </div>
  );
}
