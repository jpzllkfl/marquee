import { useAutoTrailersChoice } from "../lib/trailer";

/* Settings → Playback: do trailers play by themselves on THIS device? */
export default function TrailerSetting() {
  const [on, set] = useAutoTrailersChoice();
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-2xl px-4 py-3.5" style={{ background: "var(--glass-field)", border: "1px solid rgba(255,255,255,0.06)" }}>
      <label htmlFor="auto-trailers" className="min-w-0 flex-1 basis-[240px]">
        <div className="text-[14.5px] font-semibold" style={{ color: "var(--color-fog-100)" }}>Play trailers while browsing</div>
        <div className="mt-0.5 text-[12.5px] leading-snug" style={{ color: "var(--color-fog-500)" }}>On this device: at the top of Home and the libraries, on a title's page, and when the mouse rests on a poster.</div>
      </label>
      <select id="auto-trailers" value={on ? "on" : "off"} onChange={(e) => set(e.target.value === "on")}
        className="w-full rounded-xl px-3 py-2.5 text-[14px] font-medium outline-none transition focus:border-white/25 sm:w-[210px]"
        style={{ background: "var(--color-ink-850, #101017)", border: "1px solid rgba(255,255,255,0.09)", color: "var(--color-fog-100)" }}>
        <option value="on">On</option>
        <option value="off">Off</option>
      </select>
    </div>
  );
}
