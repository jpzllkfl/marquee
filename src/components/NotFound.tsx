import { useNavigate } from "react-router-dom";

// Shown instead of an infinite spinner when a detail page's id fails to load, so a stale
// or broken link can't trap the user on a hung screen.
export default function NotFound({ label = "This page couldn’t be loaded." }: { label?: string }) {
  const nav = useNavigate();
  return (
    <div className="grid min-h-screen place-items-center px-6 text-center">
      <div className="flex flex-col items-center gap-5">
        <div className="grid h-16 w-16 place-items-center rounded-2xl" style={{ background: "rgba(255,255,255,0.06)" }}>
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="var(--color-fog-400,#9a9ab0)" strokeWidth="1.8"><circle cx="12" cy="12" r="9" /><path d="M12 8v5M12 16.5v.4" strokeLinecap="round" /></svg>
        </div>
        <div className="text-[16px] font-semibold" style={{ color: "var(--color-fog-200)" }}>{label}</div>
        <div className="flex items-center gap-3">
          <button onClick={() => nav(-1)} className="rounded-xl px-5 py-2.5 text-[14px] font-bold" style={{ background: "rgba(255,255,255,0.1)", color: "#fff" }}>Go back</button>
          <button onClick={() => nav("/")} className="rounded-xl bg-white px-5 py-2.5 text-[14px] font-bold text-black">Home</button>
        </div>
      </div>
    </div>
  );
}
