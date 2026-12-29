import { useEffect, useRef, useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { useProfile } from "../lib/profile";
import { useLibraries, useBookLibraries } from "../lib/libraries";

// A "Libraries" dropdown in the nav so you can jump to any library from ANY screen
// (mobile + desktop). Kid profiles only see the kid libraries.
export const LIBS: { to: string; label: string; kid?: boolean; icon: React.ReactNode }[] = [
  { to: "/movies", label: "Movies", icon: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M7 4v16M17 4v16M3 9h4M17 9h4M3 15h4M17 15h4" strokeLinecap="round" /></> },
  { to: "/shows", label: "TV Shows", icon: <><rect x="2" y="7" width="20" height="13" rx="2" /><path d="m8 3 4 4 4-4" strokeLinecap="round" strokeLinejoin="round" /></> },
  { to: "/kids", label: "Kids", kid: true, icon: <><circle cx="12" cy="12" r="9" /><path d="M9 10h.01M15 10h.01M8.5 14.5a4 4 0 0 0 7 0" strokeLinecap="round" /></> },
  { to: "/kidstv", label: "Kids TV", kid: true, icon: <><rect x="2" y="7" width="20" height="13" rx="2" /><path d="m8 3 4 4 4-4" strokeLinecap="round" strokeLinejoin="round" /></> },
  { to: "/comedy", label: "Comedy", icon: <><circle cx="12" cy="12" r="9" /><path d="M8 14s1.6 2 4 2 4-2 4-2M9 9h.01M15 9h.01" strokeLinecap="round" /></> },
  { to: "/documentaries", label: "Documentaries", icon: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a15 15 0 0 1 0 18 15 15 0 0 1 0-18" strokeLinecap="round" /></> },
  { to: "/anime", label: "Anime", icon: <path d="M12 3.6l2.3 5.7 6 .5-4.6 3.8 1.5 5.9-5.2-3.2-5.2 3.2 1.5-5.9L4 9.8l6-.5z" strokeLinejoin="round" /> },
  { to: "/sports", label: "Sports", icon: <><path d="M7 4h10v3a5 5 0 0 1-10 0z" /><path d="M12 12v4M8.5 20h7M10 16h4" strokeLinecap="round" /></> },
  { to: "/audiobooks", label: "Audiobooks", icon: <><path d="M3 18V9a9 9 0 0 1 18 0v9" /><path d="M3 18a2 2 0 0 0 2 2h1a1 1 0 0 0 1-1v-4a1 1 0 0 0-1-1H3m18 0h-3a1 1 0 0 0-1 1v4a1 1 0 0 0 1 1h1a2 2 0 0 0 2-2" strokeLinecap="round" strokeLinejoin="round" /></> },
  { to: "/ebooks", label: "Books", icon: <path d="M12 6.5C10.5 5 8 4.5 4 5v13c4-.5 6.5 0 8 1.5M12 6.5C13.5 5 16 4.5 20 5v13c-4-.5-6.5 0-8 1.5M12 6.5v13" strokeLinecap="round" strokeLinejoin="round" /> },
];

export default function LibrariesMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const { profile } = useProfile();
  const loc = useLocation();
  const mine = useLibraries();
  // the owner's own names for the built-in libraries, then any library they added
  const named = LIBS.map((l) => { const m = mine.find((x) => x.path === l.to && x.kind !== "kidsmovies"); return m ? { ...l, label: m.name } : l; });
  const extra = mine.filter((m) => m.custom).map((m) => ({ to: m.path, label: m.name, kid: false,
    icon: m.type === "show" ? <><rect x="2" y="7" width="20" height="13" rx="2" /><path d="m8 3 4 4 4-4" strokeLinecap="round" strokeLinejoin="round" /></> : <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M7 4v16M17 4v16" strokeLinecap="round" /></> }));
  // A server on its own library says which built-in libraries have no folder yet: leave those out.
  const books = useBookLibraries();
  const emptyKinds = new Set(mine.filter((m) => m.empty).map((m) => m.kind));
  const hidden = (to: string) => to === "/audiobooks" ? !!books && !books.audiobooks : to === "/ebooks" ? !!books && !books.ebooks
    : to === "/kids" ? emptyKinds.has("kidsmovies") && emptyKinds.has("kidstv")
    : mine.some((m) => m.empty && m.path === to && m.kind !== "kidsmovies");
  const all = [...named.slice(0, 8), ...extra, ...named.slice(8)].filter((l) => !hidden(l.to));
  const libs = profile?.kid ? all.filter((l) => l.kid) : all;

  useEffect(() => {
    const onDoc = (e: MouseEvent) => { if (open && ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);
  useEffect(() => { setOpen(false); }, [loc.pathname]);

  const onLib = libs.some((l) => loc.pathname.startsWith(l.to));
  return (
    <div ref={ref} className="relative">
      <button onClick={() => setOpen((x) => !x)} aria-label="Libraries"
        className="flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[14px] font-semibold transition md:px-3.5"
        style={{ color: onLib || open ? "var(--color-fog-100)" : "var(--color-fog-300)", background: open ? "rgba(255,255,255,0.08)" : "transparent" }}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="hidden sm:block"><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></svg>
        {/* a bare grid icon on phones told nobody what it did — it says "Browse" now */}
        <span className="sm:hidden">Browse</span>
        <span className="hidden sm:inline">Libraries</span>
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" className="transition-transform" style={{ transform: open ? "rotate(180deg)" : "none" }}><path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      {open ? (
        <div className="absolute left-0 top-full z-[60] mt-2 overflow-hidden rounded-2xl p-1.5" style={{ width: "min(248px, calc(100vw - 24px))", background: "var(--glass-sheet)", backdropFilter: "var(--glass-blur)", WebkitBackdropFilter: "var(--glass-blur)", border: "1px solid rgba(255,255,255,0.1)", boxShadow: "0 20px 60px rgba(0,0,0,0.6)" }}>
          {libs.map((l) => (
            <NavLink key={l.to} to={l.to} onClick={() => setOpen(false)}
              className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-[14px] font-semibold transition hover:bg-white/8"
              style={({ isActive }) => ({ background: isActive ? "rgba(139,108,255,0.14)" : undefined, color: isActive ? "#fff" : "var(--color-fog-200)" })}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">{l.icon}</svg>
              {l.label}
            </NavLink>
          ))}
          {!libs.length ? <div className="px-3 py-2.5 text-[13.5px]" style={{ color: "var(--color-fog-400)" }}>No libraries yet.</div> : null}
        </div>
      ) : null}
    </div>
  );
}
