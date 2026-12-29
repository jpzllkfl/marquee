import { useEffect, useRef, useState } from "react";
import { canDownload, openDownloads } from "../lib/downloads";
import { NavLink, useLocation, Link } from "react-router-dom";
import { useProfile } from "../lib/profile";
import { Brand } from "./Logo";
import SearchOverlay from "./SearchOverlay";
import NotifBell from "./NotifBell";
import LibrariesMenu from "./LibrariesMenu";

type NavItem = { label: string; to: string; match: (p: string) => boolean };
const LINKS: NavItem[] = [
  { label: "Home", to: "/", match: (p) => p === "/" },
  { label: "Discover", to: "/discover", match: (p) => p.startsWith("/discover") },
  { label: "Live", to: "/live", match: (p) => p.startsWith("/live") },
  { label: "Universes", to: "/universes", match: (p) => p.startsWith("/universe") },
  { label: "My List", to: "/mylist", match: (p) => p.startsWith("/mylist") },
];
const KID_LINKS: NavItem[] = [
  { label: "Kids", to: "/kids", match: (p) => p.startsWith("/kids") },
  { label: "Discover", to: "/discover", match: (p) => p.startsWith("/discover") },
  { label: "Universes", to: "/universes", match: (p) => p.startsWith("/universe") },
];

export default function Nav() {
  const { profile, switchProfile } = useProfile();
  const { pathname } = useLocation();
  const links = profile?.kid ? KID_LINKS : LINKS;
  const [solid, setSolid] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  useEffect(() => {
    const onScroll = () => setSolid(window.scrollY > 40);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header
      className="fixed inset-x-0 top-0 z-50 transition-all duration-300"
      style={{ paddingTop: "env(safe-area-inset-top)" /* brand row sits below the iPhone notch/status bar */ }}
    >
      {/* The glass lives on its own layer, not on the header itself: a menu that opens from the
          bar can then blur the page behind it (a blurred parent would hide the page from it). */}
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 transition-all duration-300"
        style={{
          background: solid ? "var(--glass-bar)" : "linear-gradient(to bottom, rgba(4,4,8,0.55), transparent)",
          backdropFilter: solid ? "var(--glass-blur)" : "none",
          WebkitBackdropFilter: solid ? "var(--glass-blur)" : "none",
          boxShadow: solid ? "inset 0 -1px 0 rgba(255,255,255,0.09), 0 18px 40px -28px rgba(0,0,0,0.9)" : "none",
        }} />
      <div className="mx-auto flex h-16 max-w-[1600px] items-center gap-2 px-4 sm:gap-3 sm:px-6 lg:gap-2 lg:px-5 xl:gap-8 xl:px-8">
        {/* brand — wordmark drops on phones to de-clutter the bar, mark stays.
            shrink-0 + nowrap so the wordmark keeps its own box and never overruns the
            Libraries button (which also can't shrink into it). */}
        <Brand mark={30} text="text-[15px] hidden whitespace-nowrap sm:inline-block" className="shrink-0" />

        {/* Libraries switcher — reachable from any screen (mobile + desktop) */}
        <div className="shrink-0"><LibrariesMenu /></div>

        {/* primary nav: in the bar from laptop width up. Narrower screens (phones, and an
            iPad held upright) use the bottom tab bar, so nothing here is ever pushed off-screen. */}
        <nav className="hidden min-w-0 items-center gap-0.5 lg:flex xl:gap-1">
          {links.map((l) => {
            const active = l.match(pathname);
            return (
              <NavLink
                key={l.label}
                to={l.to}
                className="whitespace-nowrap rounded-full px-2 py-1.5 text-[14px] font-semibold transition-colors hover:text-white xl:px-3.5"
                style={{ color: active ? "var(--color-fog-100)" : "var(--color-fog-500)" }}
              >
                {l.label}
              </NavLink>
            );
          })}
        </nav>

        <div className="min-w-0 flex-1" />

        {/* Studio — the management world (mode switch); hidden for kids & guests */}
        {!profile?.kid && !profile?.guest ? (
        <NavLink
          to="/studio"
          aria-label="Studio" title="Studio"
          className="hidden h-9 shrink-0 items-center gap-2 rounded-full px-2.5 text-[13.5px] font-bold transition lg:flex xl:px-3.5"
          style={({ isActive }: { isActive: boolean }) =>
            isActive
              ? { background: "var(--ai,linear-gradient(135deg,#8b6cff,#d16bff))", color: "#fff", boxShadow: "0 6px 18px rgba(139,108,255,0.4)" }
              : { background: "rgba(255,255,255,0.06)", color: "var(--color-fog-200)" }
          }
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <rect x="3" y="4" width="18" height="16" rx="2" /><path d="M7 4v16M17 4v16M3 9h4M17 9h4M3 15h4M17 15h4" />
          </svg>
          <span className="hidden xl:inline">Studio</span>
        </NavLink>
        ) : null}

        {/* "What should we watch tonight?" — one icon, on every screen */}
        <Link to="/tonight" aria-label="What should we watch tonight?" title="What should we watch tonight?"
          className="grid h-9 w-9 shrink-0 place-items-center rounded-full transition hover:bg-white/10 hover:text-fog-100"
          style={pathname.startsWith("/tonight") ? { color: "#fff", background: "color-mix(in srgb, var(--color-brand) 45%, transparent)" } : { color: "var(--color-fog-300)" }}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M5 11V8a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v3" />
            <path d="M3 13a2 2 0 0 1 4 0v2h10v-2a2 2 0 0 1 4 0v4a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z" />
            <path d="M6 18v2M18 18v2" />
          </svg>
        </Link>

        {/* search + profile */}
        <button
          aria-label="Search"
          onClick={() => setSearchOpen(true)}
          className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-fog-300 transition hover:bg-white/10 hover:text-fog-100"
          style={{ color: "var(--color-fog-300)" }}
        >
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.2-3.2" strokeLinecap="round" />
          </svg>
        </button>
        <SearchOverlay open={searchOpen} onClose={() => setSearchOpen(false)} />
        <NotifBell />
        <ProfileMenu profile={profile} switchProfile={switchProfile} />
      </div>
    </header>
  );
}

// Avatar → compact menu (Switch profile · Settings), so the top bar carries one control
// instead of a separate gear + avatar.
type Prof = { name: string; color: string; kid?: boolean; guest?: boolean } | null | undefined;
function ProfileMenu({ profile, switchProfile }: { profile: Prof; switchProfile: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);
  const canSettings = profile && !profile.kid && !profile.guest;
  return (
    <div ref={ref} className="relative shrink-0">
      <button onClick={() => setOpen((o) => !o)} aria-label="Profile menu"
        className="grid h-9 w-9 place-items-center rounded-full font-display text-[14px] font-black text-white ring-2 ring-white/15 transition hover:ring-white/40"
        style={{ background: profile ? `linear-gradient(135deg, ${profile.color}, ${profile.color}bb)` : "var(--ai,linear-gradient(135deg,#8b6cff,#d16bff))" }}>
        {profile ? profile.name.slice(0, 1).toUpperCase() : ""}
      </button>
      {open ? (
        <div className="fixed z-[60] overflow-hidden rounded-2xl p-1.5" style={{ top: "calc(env(safe-area-inset-top, 0px) + 54px)", right: "12px", width: "min(220px, calc(100vw - 24px))", background: "var(--glass-sheet)", backdropFilter: "var(--glass-blur)", WebkitBackdropFilter: "var(--glass-blur)", border: "1px solid rgba(255,255,255,0.1)", boxShadow: "0 20px 60px rgba(0,0,0,0.6)" }}>
          {profile ? <div className="px-3 pb-1 pt-2 text-[11px] font-bold uppercase tracking-wider" style={{ color: "var(--color-fog-600,#6a6a80)" }}>{profile.name}</div> : null}
          <button onClick={() => { setOpen(false); switchProfile(); }}
            className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[14px] font-semibold transition hover:bg-white/8" style={{ color: "var(--color-fog-200)" }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" strokeLinecap="round" strokeLinejoin="round" /></svg>
            Switch profile
          </button>
          <Link to="/mylist" onClick={() => setOpen(false)}
            className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-[14px] font-semibold transition hover:bg-white/8" style={{ color: "var(--color-fog-200)" }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M6 4h12a1 1 0 0 1 1 1v15l-7-4-7 4V5a1 1 0 0 1 1-1Z" strokeLinejoin="round" /></svg>
            My List
          </Link>
          {canDownload() ? (
            <button onClick={() => { setOpen(false); openDownloads(); }}
              className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[14px] font-semibold transition hover:bg-white/8" style={{ color: "var(--color-fog-200)" }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 19.5h14" strokeLinecap="round" strokeLinejoin="round" /></svg>
              Downloads
            </button>
          ) : null}
          {canSettings ? (
            <Link to="/settings" onClick={() => setOpen(false)}
              className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-[14px] font-semibold transition hover:bg-white/8" style={{ color: "var(--color-fog-200)" }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-2.7 1.1V21a2 2 0 0 1-4 0v-.1A1.6 1.6 0 0 0 7.5 19.4a1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0-1.1-2.7H1.6a2 2 0 0 1 0-4h.1A1.6 1.6 0 0 0 4.6 7.5a1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 2.7-1.1V1.6a2 2 0 0 1 4 0v.1a1.6 1.6 0 0 0 2.7 1.1 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-1.1 2.7z" strokeLinecap="round" strokeLinejoin="round" /></svg>
              Settings
            </Link>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
