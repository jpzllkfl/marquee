import { Link } from "react-router-dom";

/* Libraries — a restrained, monochrome chip row. Understated on purpose: the
   posters carry the color, the chrome stays quiet. This is where libraries live
   now that they're off the tab bar. */

const LIBS: { to: string; label: string; icon: React.ReactNode }[] = [
  { to: "/movies", label: "Movies", icon: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M7 4v16M17 4v16M3 9h4M17 9h4M3 15h4M17 15h4" strokeLinecap="round" /></> },
  { to: "/shows", label: "TV Shows", icon: <><rect x="2" y="7" width="20" height="13" rx="2" /><path d="m8 3 4 4 4-4" strokeLinecap="round" strokeLinejoin="round" /></> },
  { to: "/kids", label: "Kids", icon: <><circle cx="12" cy="12" r="9" /><path d="M9 10h.01M15 10h.01M8.5 14.5a4 4 0 0 0 7 0" strokeLinecap="round" /></> },
  { to: "/comedy", label: "Comedy", icon: <><circle cx="12" cy="12" r="9" /><path d="M8 14s1.6 2 4 2 4-2 4-2M9 9h.01M15 9h.01" strokeLinecap="round" /></> },
  { to: "/documentaries", label: "Documentaries", icon: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a15 15 0 0 1 0 18 15 15 0 0 1 0-18" strokeLinecap="round" /></> },
  { to: "/anime", label: "Anime", icon: <path d="M12 3.6l2.3 5.7 6 .5-4.6 3.8 1.5 5.9-5.2-3.2-5.2 3.2 1.5-5.9L4 9.8l6-.5z" strokeLinejoin="round" /> },
  { to: "/sports", label: "Sports", icon: <><path d="M7 4h10v3a5 5 0 0 1-10 0z" /><path d="M12 12v4M8.5 20h7M10 16h4" strokeLinecap="round" /></> },
];

export default function BrowseLibraries() {
  return (
    <section className="mb-10 px-4 sm:px-8">
      <h2 className="mb-3 text-[11.5px] font-bold uppercase tracking-[0.18em]" style={{ color: "var(--color-fog-500)" }}>Libraries</h2>
      <div className="rail -mx-1 flex gap-2 overflow-x-auto px-1 pb-1 sm:flex-wrap sm:overflow-visible">
        {LIBS.map((l) => (
          <Link
            key={l.to}
            to={l.to}
            className="group inline-flex shrink-0 items-center gap-2 rounded-full px-4 py-2 transition-colors"
            style={{ background: "rgba(255,255,255,0.045)", border: "1px solid rgba(255,255,255,0.07)" }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" className="text-fog-500 transition-colors group-hover:text-fog-100" style={{ color: "var(--color-fog-500)" }}>{l.icon}</svg>
            <span className="text-[13.5px] font-semibold" style={{ color: "var(--color-fog-200)" }}>{l.label}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}
