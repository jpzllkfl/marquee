import { createContext, useContext, useState, useCallback, useRef, useEffect, useLayoutEffect } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useLocation } from "react-router-dom";
import ArtEditor from "./ArtEditor";
import ThemeEditor from "./ThemeEditor";
import FixMatch from "./FixMatch";
import EditDetails from "./EditDetails";
import ContentReport from "./ContentReport";
import DeleteSheet from "./DeleteSheet";
import { api } from "../lib/api";
import Img from "./Img";
import { useWant, useWantRefresh, WANT_LABEL } from "../lib/want";

// A menu can target a plain title, a collection, or a universe. The extra optional
// fields (kind/progress) only matter for titles; collections/universes ignore them.
// "episode" and "season" are the parts of a show Marquee indexed itself: an episode by its own
// id, a season as "fs-s:<show id>:<season>". Their menus are short (see below); `sub` is the
// line under the name, `to` where Play goes.
export type MenuTarget = {
  type: "item" | "collection" | "universe" | "episode" | "season";
  sub?: string;
  id: string;
  title: string;
  poster?: string | null;
  year?: number | null;
  count?: number;
  kind?: string;
  progress?: number | null;
  missing?: boolean;
  tmdb?: number;
  artKind?: string;   // the artwork editor opens on this tab (e.g. "art" from a detail page)
  here?: boolean;     // the menu was opened on this collection's or universe's own page: no "Open"
};

type Menu = { t: MenuTarget; x: number; y: number } | null;
const Ctx = createContext<{ open: (t: MenuTarget, x: number, y: number) => void; art: (t: MenuTarget) => void; music: (t: MenuTarget) => void }>({ open: () => {}, art: () => {}, music: () => {} });
export const useItemMenu = () => useContext(Ctx);

// Reusable long-press (mobile) + right-click (desktop) opener. Attach the returned props
// to any card so collections and universes get the same artwork menu as titles.
// direct: skip the menu and open the artwork editor (a detail page's own artwork).
// skipControls: a press that starts on a button or link inside is left alone.
export function useLongPress(target: MenuTarget, opts: { direct?: boolean; skipControls?: boolean } = {}) {
  const menu = useItemMenu();
  const open = (t: MenuTarget, x: number, y: number) => (opts.direct ? menu.art(t) : menu.open(t, x, y));
  const onControl = (e: { target: EventTarget }) => !!opts.skipControls && !!(e.target as HTMLElement).closest?.("button, a, input, select");
  const lp = useRef({ timer: 0, fired: false, x: 0, y: 0 });
  const start = (e: React.TouchEvent) => {
    if (onControl(e)) return;
    const t = e.touches[0];
    lp.current.fired = false; lp.current.x = t.clientX; lp.current.y = t.clientY;
    lp.current.timer = window.setTimeout(() => {
      lp.current.fired = true;
      if (navigator.vibrate) try { navigator.vibrate(8); } catch { /* ignore */ }
      open(target, lp.current.x, lp.current.y);
    }, 480);
  };
  const cancel = () => { if (lp.current.timer) { clearTimeout(lp.current.timer); lp.current.timer = 0; } };
  const move = (e: React.TouchEvent) => { const t = e.touches[0]; if (Math.abs(t.clientX - lp.current.x) > 10 || Math.abs(t.clientY - lp.current.y) > 10) cancel(); };
  return {
    fired: () => lp.current.fired,
    clearFired: () => { lp.current.fired = false; },
    handlers: {
      onContextMenu: (e: React.MouseEvent) => { if (onControl(e)) return; e.preventDefault(); open(target, e.clientX, e.clientY); },
      onTouchStart: start,
      onTouchEnd: cancel,
      onTouchMove: move,
      onTouchCancel: cancel,
    },
  };
}

const ACCENT = "#8b6cff";
const MW = 232, MH = 430;   // approx menu size for viewport clamping

function Icon({ d, s = 17 }: { d: ReactNode; s?: number }) {
  return <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">{d}</svg>;
}

export function ItemMenuProvider({ children }: { children: ReactNode }) {
  const [menu, setMenu] = useState<Menu>(null);
  const [artTarget, setArtTarget] = useState<MenuTarget | null>(null);
  const [themeTarget, setThemeTarget] = useState<MenuTarget | null>(null);
  const [fixTarget, setFixTarget] = useState<MenuTarget | null>(null);
  const [editTarget, setEditTarget] = useState<MenuTarget | null>(null);
  const [reportTarget, setReportTarget] = useState<MenuTarget | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<MenuTarget | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [view, setView] = useState<"main" | "list" | "collection">("main");
  const [lists, setLists] = useState<{ id: string; name: string; count: number }[]>([]);
  const [colls, setColls] = useState<{ id: string; title: string }[]>([]);
  const nav = useNavigate();
  const loc = useLocation();
  const qc = useQueryClient();
  // Artwork and theme music are the owner's to change (and a member's with full access): nobody
  // else is shown the two rows. The server refuses them as well.
  const { data: me } = useQuery({ queryKey: ["me"], queryFn: api.me, staleTime: 300_000 });
  const owner = !!me?.studio;
  // Details are typed in here only where Marquee keeps the library itself (with Plex, Plex owns
  // them), and only for a film, a series or a home video, never one episode.
  const canEdit = (x?: MenuTarget) => owner && !!me?.ownLibrary && !!x && x.id.startsWith("fs-") && !x.id.startsWith("fs-ep-");
  // Deleting files: only where the owner allowed it, and never offered to a child or a guest.
  const canDelete = !!me?.canDelete;
  const deleted = (msg: string, gone: boolean) => {
    const id = deleteTarget?.id;
    flash(msg);
    if (gone && id && loc.pathname.endsWith(`/title/${id}`)) nav(loc.pathname.startsWith("/tv") ? "/tv" : "/", { replace: true });
    qc.invalidateQueries();
  };
  // A long-press opens the menu while the finger is still down. Some touch browsers then send a
  // tap when the finger lifts, and it lands on the backdrop and closed the menu at once. So a
  // menu opened mid-touch ignores backdrop taps until just after that finger has lifted.
  const touching = useRef(false);
  const holdTap = useRef(false);
  useEffect(() => {
    const down = () => { touching.current = true; };
    const up = () => { touching.current = false; window.setTimeout(() => { holdTap.current = false; }, 350); };
    window.addEventListener("touchstart", down, { passive: true, capture: true });
    window.addEventListener("touchend", up, { passive: true, capture: true });
    window.addEventListener("touchcancel", up, { passive: true, capture: true });
    return () => {
      window.removeEventListener("touchstart", down, true);
      window.removeEventListener("touchend", up, true);
      window.removeEventListener("touchcancel", up, true);
    };
  }, []);
  const open = useCallback((t: MenuTarget, x: number, y: number) => { holdTap.current = touching.current; setView("main"); setMenu({ t, x, y }); }, []);
  const flash = (m: string) => { setToast(m); window.setTimeout(() => setToast(null), 2000); };

  const t = menu?.t;
  const isItem = t?.type === "item";
  const isShow = t?.kind === "show";
  const homeVideo = !!t?.id.startsWith("fs-v-");   // matched to nothing: there is no match to fix
  const missing = !!t?.missing;
  const want = useWant(t?.tmdb, t?.kind, isItem && missing);
  const refreshWant = useWantRefresh();
  async function refresh() { if (!t) return; setMenu(null); flash("Refreshing metadata…"); const r = await api.itemRefresh(t.id).catch(() => ({ ok: false })); flash(r.ok ? "Metadata refresh queued" : "Refresh failed"); }
  async function watched(w: boolean) { if (!t) return; setMenu(null); const r = await api.itemWatched(t.id, w).catch(() => ({ ok: false })); flash(r.ok ? (w ? "Marked watched" : "Marked unwatched") : "Failed"); qc.invalidateQueries({ queryKey: ["home"] }); if (t.type === "episode") qc.invalidateQueries({ queryKey: ["seasons"] }); }
  async function removeContinue() { if (!t) return; setMenu(null); const r = await api.clearProgress(t.id).catch(() => ({ ok: false })); flash(r.ok ? "Removed from Continue Watching" : "Failed"); qc.invalidateQueries({ queryKey: ["home"] }); }
  async function openLists() { setView("list"); api.lists().then((d) => setLists(d.lists)).catch(() => setLists([])); }
  async function openColls() { setView("collection"); api.collections().then((d) => setColls((d.items || []).map((c) => ({ id: c.id, title: c.title })))).catch(() => setColls([])); }
  async function addToList(listId: string, name: string) { if (!t) return; setMenu(null); const r = await api.listSet(listId, t.id, true).catch(() => ({ ok: false })); flash(r.ok ? `Added to ${name}` : "Failed"); }
  async function newList() { if (!t) return; const name = window.prompt("New list name", t.title); if (!name) return; setMenu(null); const r = await api.listCreate(name, t.id).catch(() => null); flash(r ? `Created “${name}”` : "Failed"); }
  async function createRow() { if (!t) return; setMenu(null); const r = await api.listCreate(t.title, t.id).catch(() => null); flash(r ? "Row added to Home" : "Failed"); }
  async function addToColl(collId: string, title: string) { if (!t) return; setMenu(null); const r = await api.collectionAdd(collId, t.id).catch(() => ({ ok: false, error: "" })); flash(r.ok ? `Added to ${title}` : (r.error || "Failed")); }
  async function request() { if (!t) return; setMenu(null); flash("Requesting…"); const r = await api.studioRequest(t.tmdb || 0, isShow ? "tv" : "movie", false, isShow ? "all" : undefined).catch(() => ({ ok: false })); flash(r.ok ? "Requested ✓" : "Request failed"); if (r.ok) refreshWant(); }
  async function toWatchlist() { if (!t) return; setMenu(null); const r = await api.watchlistSet(t.id, true).catch(() => ({ in: false })); flash(r.in ? "Added to Watchlist" : "Updated Watchlist"); }
  async function notInterested() { if (!t) return; setMenu(null); const r = await api.hiddenSet(t.id, true).catch(() => ({ hidden: false })); flash(r.hidden ? "Hidden from Home" : "Updated"); qc.invalidateQueries({ queryKey: ["home"] }); }
  async function scanFilters() { if (!t) return; setMenu(null); flash("Scanning for filters…"); const r: Awaited<ReturnType<typeof api.filterPrepare>> = await api.filterPrepare(t.id).catch(() => ({ ok: false, subs: false, vision: false })); const bits = [r.subs && "subtitles", r.vision && "scenes"].filter(Boolean).join(" + "); flash(r.ok ? (bits ? `Scanning ${bits}…` : r.read ? "Its subtitles were read ✓" : r.need ? "No subtitles in this file. See Settings, Filters." : "Already prepared ✓") : "Failed"); }

  // clamp menu into the viewport (top clears the notch on the installed PWA)
  const safeTop = 8;
  const vx = menu ? Math.min(menu.x, (typeof window !== "undefined" ? window.innerWidth : 9999) - MW - 8) : 0;
  const [mh, setMh] = useState(MH);
  const boxRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => { const h = boxRef.current?.offsetHeight; if (h && Math.abs(h - mh) > 1) setMh(h); });
  const vy = menu ? Math.min(menu.y, (typeof window !== "undefined" ? window.innerHeight : 9999) - mh - 8) : 0;

  const Row = ({ icon, label, onClick, danger }: { icon: ReactNode; label: string; onClick: () => void; danger?: boolean }) => (
    <button onClick={onClick} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[14px] font-semibold transition hover:bg-white/[0.07]" style={{ color: danger ? "#ff5d6c" : "var(--color-fog-100)" }}>
      <span className="shrink-0" style={{ color: danger ? "#ff5d6c" : "var(--color-fog-400,#9a9ab0)" }}>{icon}</span>{label}
    </button>
  );

  const isPart = t?.type === "episode" || t?.type === "season";
  const sub = t ? (isPart ? (t.sub || "") : t.type === "collection" ? `Collection${t.count ? ` · ${t.count} titles` : ""}` : t.type === "universe" ? "Universe" : `${isShow ? "Series" : t.id.startsWith("fs-v-") ? "Video" : "Movie"}${t.year ? ` · ${t.year}` : ""}`) : "";

  return (
    <Ctx.Provider value={{ open, art: setArtTarget, music: setThemeTarget }}>
      {children}
      {menu && createPortal(
        <div className="fixed inset-0 z-[150]" onClick={() => { if (!holdTap.current) setMenu(null); }} onContextMenu={(e) => { e.preventDefault(); setMenu(null); }}>
          <div
            ref={boxRef}
            className="absolute max-h-[calc(100dvh-16px)] w-[232px] overflow-y-auto rounded-2xl p-1.5 ring-1 ring-white/12"
            style={{ left: Math.max(8, vx), top: Math.max(safeTop, vy), background: "var(--glass-sheet)", border: "1px solid var(--glass-line)", boxShadow: "inset 0 1px 0 rgba(255,255,255,0.16), 0 24px 60px rgba(0,0,0,0.75)", backdropFilter: "var(--glass-blur)", WebkitBackdropFilter: "var(--glass-blur)" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2.5 border-b border-white/[0.06] px-2 pb-2 pt-1">
              {t!.poster ? <Img src={t!.poster} alt="" className="h-11 w-8 shrink-0 rounded object-cover ring-1 ring-white/10" /> : null}
              <div className="min-w-0">
                <div className="truncate text-[13px] font-bold">{t!.title}</div>
                <div className="truncate text-[11.5px]" style={{ color: "var(--color-fog-500)" }}>{sub}</div>
              </div>
            </div>
            {view === "list" ? (
              <div className="pt-1">
                <Row icon={<Icon d={<path d="m15 6-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" />} />} label="Back" onClick={() => setView("main")} />
                <div className="my-1 border-t border-white/[0.06]" />
                <div className="max-h-[220px] overflow-y-auto">
                  {lists.length ? lists.map((l) => (
                    <Row key={l.id} icon={<Icon d={<><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M8 9h8M8 13h5" strokeLinecap="round" /></>} />} label={l.name} onClick={() => addToList(l.id, l.name)} />
                  )) : <div className="px-3 py-3 text-[12.5px]" style={{ color: "var(--color-fog-500)" }}>No lists yet.</div>}
                </div>
                <Row icon={<Icon d={<path d="M12 5v14M5 12h14" strokeLinecap="round" />} />} label="New list…" onClick={newList} />
              </div>
            ) : view === "collection" ? (
              <div className="pt-1">
                <Row icon={<Icon d={<path d="m15 6-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" />} />} label="Back" onClick={() => setView("main")} />
                <div className="my-1 border-t border-white/[0.06]" />
                <div className="max-h-[240px] overflow-y-auto">
                  {colls.length ? colls.map((c) => (
                    <Row key={c.id} icon={<Icon d={<path d="M4 7h16M6 7v13a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7M9 4h6" strokeLinecap="round" strokeLinejoin="round" />} />} label={c.title} onClick={() => addToColl(c.id, c.title)} />
                  )) : <div className="px-3 py-3 text-[12.5px]" style={{ color: "var(--color-fog-500)" }}>Loading…</div>}
                </div>
              </div>
            ) : (
            <div className="pt-1">
              {isPart ? (
                <>
                  {t!.type === "episode" ? <>
                    <Row icon={<Icon d={<path d="M8 5v14l11-7z" fill="currentColor" stroke="none" />} />} label={t!.progress ? "Resume" : "Play"} onClick={() => { const id = t!.id; setMenu(null); nav(`/watch/${id}`); }} />
                    <Row icon={<Icon d={<><circle cx="12" cy="12" r="9" /><path d="m8 12 3 3 5-6" strokeLinecap="round" strokeLinejoin="round" /></>} />} label="Mark watched" onClick={() => watched(true)} />
                    <Row icon={<Icon d={<><circle cx="12" cy="12" r="9" /><path d="M8 12h8" strokeLinecap="round" /></>} />} label="Mark unwatched" onClick={() => watched(false)} />
                  </> : null}
                  {owner ? <Row icon={<Icon d={<><rect x="3" y="3" width="18" height="18" rx="2.5" /><circle cx="8.5" cy="9" r="1.6" /><path d="m4 17 5-5 4 4 3-3 4 4" strokeLinecap="round" strokeLinejoin="round" /></>} />} label={t!.type === "season" ? "Change poster" : "Change picture"} onClick={() => { setArtTarget(t!); setMenu(null); }} /> : null}
                </>
              ) : missing ? (
                <>
                  {want ? (
                    <div className="flex items-center gap-3 px-3 py-2.5 text-[14px] font-semibold" style={{ color: want === "pend" ? "#f2c14e" : "#38d39f" }}>
                      <Icon d={<path d="M20 6 9 17l-5-5" strokeLinecap="round" strokeLinejoin="round" />} />{WANT_LABEL[want]}
                    </div>
                  ) : <Row icon={<Icon d={<path d="M12 5v14M5 12h14" strokeLinecap="round" />} />} label="Request" onClick={request} />}
                  <Row icon={<Icon d={<><circle cx="12" cy="12" r="9" /><path d="M12 8v.5M11 12h1v4h1" strokeLinecap="round" strokeLinejoin="round" /></>} />} label="Go to details" onClick={() => { const id = t!.id; setMenu(null); nav(`/title/${id}`); }} />
                  <Row icon={<Icon d={<><circle cx="12" cy="12" r="9" /><path d="M8 8l8 8M16 8l-8 8" strokeLinecap="round" /></>} />} label="Not interested" onClick={notInterested} />
                </>
              ) : isItem ? (
                <>
                  <Row icon={<Icon d={<path d="M8 5v14l11-7z" fill="currentColor" stroke="none" />} />} label={t!.progress ? "Resume" : "Play"} onClick={() => { const id = t!.id; setMenu(null); nav(isShow ? `/title/${id}` : `/watch/${id}`); }} />
                  <Row icon={<Icon d={<><circle cx="12" cy="12" r="9" /><path d="M12 8v.5M11 12h1v4h1" strokeLinecap="round" strokeLinejoin="round" /></>} />} label="Go to details" onClick={() => { const id = t!.id; setMenu(null); nav(`/title/${id}`); }} />
                  {owner ? <Row icon={<Icon d={<><rect x="3" y="3" width="18" height="18" rx="2.5" /><circle cx="8.5" cy="9" r="1.6" /><path d="m4 17 5-5 4 4 3-3 4 4" strokeLinecap="round" strokeLinejoin="round" /></>} />} label="Change artwork" onClick={() => { setArtTarget(t!); setMenu(null); }} /> : null}
                  {owner && !homeVideo ? <Row icon={<Icon d={<><path d="M9 18V5l11-2v13" strokeLinecap="round" strokeLinejoin="round" /><circle cx="6" cy="18" r="3" /><circle cx="17" cy="16" r="3" /></>} />} label="Change theme music" onClick={() => { setThemeTarget(t!); setMenu(null); }} /> : null}
                  {canEdit(t) ? <Row icon={<Icon d={<><path d="M12 20h9" strokeLinecap="round" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" strokeLinecap="round" strokeLinejoin="round" /></>} />} label="Edit details" onClick={() => { setEditTarget(t!); setMenu(null); }} /> : null}
                  <Row icon={<Icon d={<path d="M6 4h12a1 1 0 0 1 1 1v15l-7-4-7 4V5a1 1 0 0 1 1-1Z" strokeLinecap="round" strokeLinejoin="round" />} />} label="Add to Watchlist" onClick={toWatchlist} />
                  <Row icon={<Icon d={<path d="M12 5v14M5 12h14" strokeLinecap="round" />} />} label="Add to list" onClick={openLists} />
                  {homeVideo ? null : <Row icon={<Icon d={<path d="M4 7h16M6 7v13a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7M9 4h6" strokeLinecap="round" strokeLinejoin="round" />} />} label="Add to collection" onClick={openColls} />}
                  <Row icon={<Icon d={<><path d="M4 6h16M4 12h10M4 18h7" strokeLinecap="round" /></>} />} label="Create a row from this" onClick={createRow} />
                  <Row icon={<Icon d={<><circle cx="12" cy="12" r="9" /><path d="M8 8l8 8M16 8l-8 8" strokeLinecap="round" /></>} />} label="Not interested" onClick={notInterested} />
                  <div className="my-1 border-t border-white/[0.06]" />
                  <Row icon={<Icon d={<><circle cx="12" cy="12" r="9" /><path d="m8 12 3 3 5-6" strokeLinecap="round" strokeLinejoin="round" /></>} />} label="Mark watched" onClick={() => watched(true)} />
                  <Row icon={<Icon d={<><circle cx="12" cy="12" r="9" /><path d="M8 12h8" strokeLinecap="round" /></>} />} label="Mark unwatched" onClick={() => watched(false)} />
                  {t!.progress ? <Row icon={<Icon d={<><circle cx="12" cy="12" r="9" /><path d="M9 9l6 6M15 9l-6 6" strokeLinecap="round" /></>} />} label="Remove from Continue Watching" onClick={removeContinue} /> : null}
                  <Row icon={<Icon d={<path d="M12 3 4 6v6c0 5 3.5 7.5 8 9 4.5-1.5 8-4 8-9V6l-8-3z" strokeLinejoin="round" />} />} label="Scan for filters" onClick={scanFilters} />
                  <Row icon={<Icon d={<><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M8 8h8M8 12h8M8 16h5" strokeLinecap="round" /></>} />} label="Content report" onClick={() => { setReportTarget(t!); setMenu(null); }} />
                  <Row icon={<Icon d={<path d="M20 11A8.1 8.1 0 0 0 4.5 9M4 5v4h4M4 13a8.1 8.1 0 0 0 15.5 2M20 19v-4h-4" strokeLinecap="round" strokeLinejoin="round" />} />} label="Refresh metadata" onClick={refresh} />
                  {homeVideo ? null : <Row icon={<Icon d={<><circle cx="12" cy="12" r="7.5" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" strokeLinecap="round" /><circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none" /></>} />} label="Fix match…" onClick={() => { setFixTarget(t!); setMenu(null); }} />}
                  {canDelete && t!.id.startsWith("fs-") ? (
                    <>
                      <div className="my-1 border-t border-white/[0.06]" />
                      <Row danger icon={<Icon d={<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6" strokeLinecap="round" strokeLinejoin="round" />} />} label="Delete…" onClick={() => { setDeleteTarget(t!); setMenu(null); }} />
                    </>
                  ) : null}
                </>
              ) : (
                <>
                  {t!.here ? null : <Row icon={<Icon d={<><circle cx="12" cy="12" r="9" /><path d="m9 6 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" /></>} />} label="Open" onClick={() => { const id = t!.id; const ty = t!.type; setMenu(null); nav(ty === "collection" ? `/collection/${id}` : `/universe/${id}`); }} />}
                  {owner ? <Row icon={<Icon d={<><rect x="3" y="3" width="18" height="18" rx="2.5" /><circle cx="8.5" cy="9" r="1.6" /><path d="m4 17 5-5 4 4 3-3 4 4" strokeLinecap="round" strokeLinejoin="round" /></>} />} label="Change artwork" onClick={() => { setArtTarget(t!); setMenu(null); }} /> : null}
                  {owner ? <Row icon={<Icon d={<><path d="M9 18V5l11-2v13" strokeLinecap="round" strokeLinejoin="round" /><circle cx="6" cy="18" r="3" /><circle cx="17" cy="16" r="3" /></>} />} label="Change theme music" onClick={() => { setThemeTarget(t!); setMenu(null); }} /> : null}
                </>
              )}
            </div>
            )}
          </div>
        </div>,
        document.body,
      )}
      {artTarget && <ArtEditor target={artTarget.type === "episode" || artTarget.type === "season"
        ? { type: "item", part: artTarget.type, sub: artTarget.sub, id: artTarget.id, title: artTarget.title, poster: artTarget.poster ?? null, year: null }
        : { type: artTarget.type, id: artTarget.id, title: artTarget.title, poster: artTarget.poster ?? null, year: artTarget.year ?? null, count: artTarget.count }} initialKind={artTarget.artKind} onClose={() => setArtTarget(null)} />}
      {themeTarget && themeTarget.type !== "episode" && themeTarget.type !== "season" && <ThemeEditor target={{ type: themeTarget.type, id: themeTarget.id, title: themeTarget.title, poster: themeTarget.poster ?? null, year: themeTarget.year ?? null, count: themeTarget.count }} onClose={() => setThemeTarget(null)} />}
      {fixTarget && <FixMatch target={{ id: fixTarget.id, title: fixTarget.title, year: fixTarget.year ?? null, poster: fixTarget.poster ?? null }} onClose={() => setFixTarget(null)} onResult={flash} />}
      {editTarget && <EditDetails id={editTarget.id} title={editTarget.title} onClose={() => setEditTarget(null)} onSaved={flash} />}
      {reportTarget && <ContentReport id={reportTarget.id} title={reportTarget.title} onClose={() => setReportTarget(null)} />}
      {deleteTarget && <DeleteSheet target={{ id: deleteTarget.id, title: deleteTarget.title, kind: deleteTarget.kind }} onClose={() => setDeleteTarget(null)} onDone={deleted} />}
      {toast && createPortal(
        <div className="pointer-events-none fixed inset-x-0 bottom-24 z-[160] flex justify-center sm:bottom-8">
          <div className="rounded-full px-4 py-2 text-[13px] font-bold text-white shadow-lg" style={{ background: ACCENT }}>{toast}</div>
        </div>,
        document.body,
      )}
    </Ctx.Provider>
  );
}
