import { useLocation, useNavigate } from "react-router-dom";
import { useProfile } from "../lib/profile";

type Tab = { to: string; label: string; icon: React.ReactNode; match: (p: string) => boolean };

const HOME: Tab = { to: "/", label: "Home", match: (p) => p === "/", icon: <path d="M3 11 12 3l9 8M5 10v10h14V10" strokeLinecap="round" strokeLinejoin="round" /> };
const DISCOVER: Tab = { to: "/discover", label: "Discover", match: (p) => p.startsWith("/discover"), icon: <><circle cx="12" cy="12" r="9" /><path d="m15.5 8.5-2 5-5 2 2-5z" strokeLinejoin="round" /></> };
const LIVE: Tab = { to: "/live", label: "Live", match: (p) => p.startsWith("/live"), icon: <><circle cx="12" cy="12" r="2" /><path d="M8.4 8.4a5 5 0 0 0 0 7.2M15.6 8.4a5 5 0 0 1 0 7.2M5.6 5.6a9 9 0 0 0 0 12.8M18.4 5.6a9 9 0 0 1 0 12.8" strokeLinecap="round" /></> };
const UNIVERSES: Tab = { to: "/universes", label: "Universes", match: (p) => p.startsWith("/universe"), icon: <><circle cx="12" cy="12" r="3" /><ellipse cx="12" cy="12" rx="10" ry="4.5" /><ellipse cx="12" cy="12" rx="10" ry="4.5" transform="rotate(60 12 12)" /></> };
const STUDIO: Tab = { to: "/studio", label: "Studio", match: (p) => p.startsWith("/studio"), icon: <><rect x="3" y="4" width="18" height="13" rx="2" /><path d="M8 21h8M12 17v4" strokeLinecap="round" /></> };
const KIDS: Tab = { to: "/kids", label: "Kids", match: (p) => p.startsWith("/kids"), icon: <><circle cx="12" cy="12" r="9" /><path d="M9 10h.01M15 10h.01M8.5 14.5a4 4 0 0 0 7 0" strokeLinecap="round" /></> };

export default function MobileTabs() {
  const { profile } = useProfile();
  const { pathname } = useLocation();
  const nav = useNavigate();
  // Studio is the owner's control room — guests (shared invite links) never see it
  const tabs = profile?.kid ? [KIDS, DISCOVER, UNIVERSES]
    : (profile as { guest?: boolean } | null | undefined)?.guest ? [HOME, DISCOVER, LIVE, UNIVERSES]
    : [HOME, DISCOVER, LIVE, UNIVERSES, STUDIO];

  return (
    <div className="mobile-tabs pointer-events-none fixed inset-x-0 bottom-0 z-50 flex justify-center pb-[calc(env(safe-area-inset-bottom,0px)+9px)] lg:hidden">
      <div className="pointer-events-auto flex items-center gap-0.5 rounded-full px-1.5 py-1.5" style={{ background: "var(--glass-pop)", backdropFilter: "var(--glass-blur)", WebkitBackdropFilter: "var(--glass-blur)", border: "1px solid var(--glass-line)", boxShadow: "inset 0 1px 0 rgba(255,255,255,0.18), 0 14px 44px rgba(0,0,0,0.55)" }}>
        {tabs.map((t) => {
          const active = t.match(pathname);
          return (
            <button key={t.to} onClick={() => nav(t.to)} aria-current={active ? "page" : undefined} className="flex min-w-[57px] flex-col items-center gap-0.5 rounded-full px-1.5 py-[5px] transition active:scale-95" style={active ? { background: "rgba(255,255,255,0.14)", boxShadow: "inset 0 1px 0 rgba(255,255,255,0.2)" } : undefined}>
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke={active ? "var(--color-brand-soft)" : "rgba(255,255,255,0.6)"} strokeWidth="2">{t.icon}</svg>
              <span className="text-[9.5px] font-semibold" style={{ color: active ? "#fff" : "rgba(255,255,255,0.6)" }}>{t.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
