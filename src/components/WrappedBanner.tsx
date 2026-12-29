/* "Your 2026 Wrapped is ready" — the way in to /wrapped.

   It renders NOTHING unless the server says this profile has a Wrapped worth opening (enough
   plays, and it is the turn of the year — see BANNER_MONTHS in server/wrapped.py). Dismissing it
   is remembered per profile and per year, so next year's still appears. */
import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useProfile } from "../lib/profile";
import { wrappedApi } from "../lib/wrapped";

const keyFor = (profileId: string | undefined, year: number) => `mgx_wrapped_seen:${profileId || "me"}:${year}`;

function wasDismissed(k: string) {
  try { return localStorage.getItem(k) === "1"; } catch { return false; }       // private mode
}

export default function WrappedBanner({ className = "" }: { className?: string }) {
  const { profile } = useProfile();
  const { data } = useQuery({ queryKey: ["wrapped-years", profile?.id ?? ""], queryFn: wrappedApi.years, staleTime: 600_000, retry: false });
  const [gone, setGone] = useState(0);            // the year dismissed during this visit
  const year = data?.ready ?? null;
  if (!year) return null;
  const k = keyFor(profile?.id, year);
  if (gone === year || wasDismissed(k)) return null;
  const accent = profile?.color || "var(--color-brand)";

  const dismiss = () => {
    try { localStorage.setItem(k, "1"); } catch { /* private mode: gone for this visit only */ }
    setGone(year);
  };

  return (
    <div className={"fade-in " + className}>
      {/* the dismiss button sits BESIDE the link, not inside it: a button can't live in an <a> */}
      <div className="relative flex items-center overflow-hidden rounded-2xl pr-2 transition hover:brightness-110 sm:pr-3"
        style={{ background: `linear-gradient(110deg, color-mix(in srgb, ${accent} 42%, var(--color-ink-800)) 0%, var(--color-ink-800) 58%, var(--color-ink-850) 100%)`, boxShadow: "inset 0 0 0 1px rgba(246,246,251,0.1)" }}>
      <Link to={`/wrapped?year=${year}`} className="flex min-w-0 flex-1 items-center gap-4 px-4 py-3.5 sm:px-5 sm:py-4">
        <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl font-display text-[13px] font-black text-white" style={{ background: "rgba(246,246,251,0.14)" }}>
          {String(year).slice(2)}
        </div>
        <div className="min-w-0 flex-1">
          <div className="font-display text-[15px] font-extrabold leading-tight tracking-[-0.01em] text-white sm:text-[17px]">Your {year} Wrapped is ready</div>
          <div className="mt-0.5 text-[12.5px] font-medium" style={{ color: "var(--color-fog-300)" }}>Your year on Marquee, card by card.</div>
        </div>
        <span className="hidden shrink-0 items-center gap-1.5 rounded-full bg-white/95 px-3.5 py-1.5 text-[12.5px] font-bold text-black sm:inline-flex">
          <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>Open
        </span>
      </Link>
        <button onClick={dismiss} aria-label={`Dismiss the ${year} Wrapped banner`}
          className="grid h-9 w-9 shrink-0 place-items-center rounded-full transition hover:bg-white/15">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.4"><path d="M6 6l12 12M18 6 6 18" strokeLinecap="round" /></svg>
        </button>
      </div>
    </div>
  );
}
