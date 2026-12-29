import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import Img from "./Img";

/* ⌘K / Ctrl-K command palette — jump to any screen or search-to-request from anywhere.
   Mounted globally in the app shell; hidden for kid profiles. */

type Cmd =
  | { kind: "nav"; id: string; label: string; hint: string; path: string }
  | { kind: "owned"; id: string; label: string; hint: string; poster: string | null; path: string }
  | { kind: "tmdb"; id: string; label: string; hint: string; poster: string | null; tmdb: number; type: "movie" | "tv" };

const NAV: { label: string; hint: string; path: string }[] = [
  { label: "Home", hint: "Library home", path: "/" },
  { label: "Discover", hint: "What to watch next", path: "/discover" },
  { label: "Live TV", hint: "Your 24/7 channels", path: "/live" },
  { label: "Tonight", hint: "Pick something to watch", path: "/tonight" },
  { label: "My List", hint: "Saved for later", path: "/mylist" },
  { label: "Movies", hint: "Library", path: "/movies" },
  { label: "Shows", hint: "Library", path: "/shows" },
  { label: "Kids", hint: "Library", path: "/kids" },
  { label: "Audiobooks", hint: "Library", path: "/audiobooks" },
  { label: "Books", hint: "Library", path: "/ebooks" },
  { label: "TV mode", hint: "Big-screen view for a remote", path: "/tv" },
  { label: "Universes", hint: "Franchise timelines", path: "/universes" },
  { label: "Year in Review", hint: "Your personal watch recap", path: "/yearreview" },
  { label: "Settings", hint: "Profiles, playback, artwork", path: "/settings" },
  { label: "Settings · Libraries", hint: "Folders, scan a library", path: "/settings?tab=libraries" },
  { label: "Settings · Drives & folders", hint: "Browse every drive", path: "/settings?tab=drives-folders" },
  { label: "Settings · Network", hint: "Addresses & port", path: "/settings?tab=network" },
  { label: "Settings · Maintenance", hint: "Backups, logs, tidy up", path: "/settings?tab=maintenance" },
  { label: "Studio · Dashboard", hint: "Now playing & ops", path: "/studio?s=dashboard" },
  { label: "Studio · Find & Request", hint: "Find & request titles", path: "/studio?s=requests" },
  { label: "Studio · Downloads", hint: "Queues & controls", path: "/studio?s=downloads" },
  { label: "Studio · Calendar", hint: "Upcoming releases", path: "/studio?s=calendar" },
  { label: "Studio · Library Health", hint: "Counts & gaps", path: "/studio?s=library" },
  { label: "Studio · Build", hint: "Universes & collections", path: "/studio?s=build" },
  { label: "Studio · Artwork", hint: "Posters & logos", path: "/studio?s=artwork" },
  { label: "Studio · Storage", hint: "Drives & space", path: "/studio?s=storage" },
  { label: "Studio · Activity", hint: "Who watched what", path: "/studio?s=activity" },
  { label: "Studio · Requests", hint: "Approve or decline", path: "/studio?s=queue" },
  { label: "Studio · Wanted", hint: "Missing from your library", path: "/studio?s=wanted" },
  { label: "Studio · Members", hint: "People & PINs", path: "/studio?s=members" },
  { label: "Studio · Services", hint: "What Marquee is connected to", path: "/studio?s=settings" },
];

const ACCENT = "#8b6cff";

export default function CommandPalette() {
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  const [sel, setSel] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  // global shortcut
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key === "k" || e.key === "K") && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen((o) => !o);
      } else if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => { if (open) { setQ(""); setDebounced(""); setSel(0); setTimeout(() => inputRef.current?.focus(), 30); } }, [open]);
  useEffect(() => { const t = setTimeout(() => setDebounced(q.trim()), 220); return () => clearTimeout(t); }, [q]);

  const ownedQ = useQuery({ queryKey: ["cmd-owned", debounced], queryFn: () => api.search(debounced), enabled: open && debounced.length >= 2 });
  const tmdbQ = useQuery({ queryKey: ["cmd-tmdb", debounced], queryFn: () => api.studioSearch(debounced), enabled: open && debounced.length >= 2 });

  const results = useMemo<Cmd[]>(() => {
    const ql = debounced.toLowerCase();
    const navCmds: Cmd[] = NAV
      .filter((n) => !ql || n.label.toLowerCase().includes(ql) || n.hint.toLowerCase().includes(ql))
      .map((n) => ({ kind: "nav", id: "nav:" + n.path, label: n.label, hint: n.hint, path: n.path }));
    if (!ql) return navCmds;
    const owned: Cmd[] = (ownedQ.data?.items ?? []).slice(0, 5).map((it) => ({
      kind: "owned", id: "owned:" + it.id, label: it.title, hint: `In your library${it.year ? ` · ${it.year}` : ""}`, poster: it.poster, path: `/title/${it.id}`,
    }));
    const ownedTmdb = new Set((ownedQ.data?.items ?? []).map((it) => it.tmdb).filter(Boolean));
    const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, "");
    const ownedTitles = new Set((ownedQ.data?.items ?? []).map((it) => norm(it.title)));
    const tmdb: Cmd[] = (tmdbQ.data?.items ?? [])
      .filter((c) => !c.owned && !ownedTmdb.has(c.tmdb) && !ownedTitles.has(norm(c.title)))
      .slice(0, 5)
      .map((c) => ({ kind: "tmdb", id: "tmdb:" + c.type + c.tmdb, label: c.title, hint: `Request${c.year ? ` · ${c.year}` : ""} · ${c.type === "tv" ? "Series" : "Movie"}`, poster: c.poster, tmdb: c.tmdb, type: c.type }));
    return [...navCmds.slice(0, 4), ...owned, ...tmdb];
  }, [debounced, ownedQ.data, tmdbQ.data]);

  useEffect(() => { setSel((s) => Math.min(s, Math.max(0, results.length - 1))); }, [results.length]);

  const choose = (c: Cmd | undefined) => {
    if (!c) return;
    setOpen(false);
    if (c.kind === "tmdb") nav(`/studio?req=${c.type}:${c.tmdb}&t=${encodeURIComponent(c.label)}${c.poster ? `&p=${encodeURIComponent(c.poster)}` : ""}`);
    else nav(c.path);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(results.length - 1, s + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
    else if (e.key === "Enter") { e.preventDefault(); choose(results[sel]); }
  };

  if (!open) return null;
  const loading = debounced.length >= 2 && (ownedQ.isFetching || tmdbQ.isFetching);
  return (
    <div className="fixed inset-0 z-[200] flex items-start justify-center px-4 pt-[14vh]" onMouseDown={() => setOpen(false)}
      style={{ background: "var(--glass-scrim)", backdropFilter: "blur(6px)" }}>
      <div className="w-full max-w-[600px] overflow-hidden rounded-2xl ring-1 ring-white/12" onMouseDown={(e) => e.stopPropagation()}
        style={{ background: "var(--glass-sheet)", backdropFilter: "var(--glass-blur)", WebkitBackdropFilter: "var(--glass-blur)", boxShadow: "0 32px 90px rgba(0,0,0,0.72)" }}>
        <div className="flex items-center gap-3 border-b border-white/[0.07] px-4 py-3.5">
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="var(--color-fog-400,#9a9ab0)" strokeWidth="2"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.2-3.2" strokeLinecap="round" /></svg>
          <input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKeyDown}
            placeholder="Jump to… or search a title to request" className="flex-1 bg-transparent text-[15.5px] font-medium outline-none" style={{ color: "var(--color-fog-100)" }} />
          {loading ? <svg className="animate-spin" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={ACCENT} strokeWidth="2.6"><path d="M12 3a9 9 0 1 0 9 9" strokeLinecap="round" /></svg> : null}
          <kbd className="hidden rounded px-1.5 py-0.5 text-[10px] font-bold sm:block" style={{ background: "rgba(255,255,255,0.08)", color: "var(--color-fog-500)" }}>ESC</kbd>
        </div>
        <div className="max-h-[52vh] overflow-y-auto p-1.5">
          {results.length === 0 ? (
            <div className="px-3 py-8 text-center text-[13px]" style={{ color: "var(--color-fog-500)" }}>{debounced.length >= 2 ? "No matches." : "Start typing…"}</div>
          ) : results.map((c, i) => (
            <button key={c.id} onMouseEnter={() => setSel(i)} onClick={() => choose(c)}
              className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition"
              style={{ background: i === sel ? "rgba(255,255,255,0.07)" : "transparent" }}>
              {c.kind === "nav" ? (
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg" style={{ background: `${ACCENT}1c`, color: ACCENT }}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M5 12h14M13 5l7 7-7 7" strokeLinecap="round" strokeLinejoin="round" /></svg>
                </span>
              ) : c.poster ? (
                <Img src={c.poster} alt="" className="h-9 w-9 shrink-0 rounded-lg object-cover ring-1 ring-white/10" />
              ) : (
                <span className="h-9 w-9 shrink-0 rounded-lg ring-1 ring-white/10" style={{ background: "rgba(255,255,255,0.05)" }} />
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] font-semibold" style={{ color: "var(--color-fog-100)" }}>{c.label}</span>
                <span className="block truncate text-[12px]" style={{ color: "var(--color-fog-500)" }}>{c.hint}</span>
              </span>
              {c.kind === "tmdb" ? <span className="shrink-0 rounded-md px-2 py-0.5 text-[10.5px] font-bold" style={{ background: `${ACCENT}1c`, color: ACCENT }}>Request</span> : null}
              {i === sel ? <kbd className="hidden shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold sm:block" style={{ background: "rgba(255,255,255,0.08)", color: "var(--color-fog-500)" }}>↵</kbd> : null}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
