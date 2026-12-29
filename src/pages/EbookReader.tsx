import { useEffect, useRef, useState, useCallback } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import ePub from "epubjs";
import { api } from "../lib/api";
import BookArtworkPicker from "../components/BookArtworkPicker";
import { createCurl, captureChapter, pageGeometry, loadHtml2Canvas, type Chapter } from "../lib/pageCurl";

type TocItem = { label: string; href: string };

// Six real page finishes, light → dark, each with a grain so it never reads like a flat screen.
const THEMES = {
  original: { name: "Original", page: "#fcfbf8", fg: "#1b1a17", muted: "#8b887f", dark: false },
  quiet: { name: "Quiet", page: "#e9e7e1", fg: "#2b2a26", muted: "#85837a", dark: false },
  paper: { name: "Paper", page: "#f4edda", fg: "#322d24", muted: "#8c8068", dark: false },
  sepia: { name: "Sepia", page: "#ecdcb6", fg: "#473a26", muted: "#8e7a54", dark: false },
  night: { name: "Night", page: "#1b1915", fg: "#dad1be", muted: "#827a68", dark: true },
  bold: { name: "Bold", page: "#000000", fg: "#ffffff", muted: "#9b9b9b", dark: true },
} as const;
type ThemeKey = keyof typeof THEMES;
const themeKey = (v: string | null): ThemeKey => (v && v in THEMES ? (v as ThemeKey) : "paper");
const FONTS = [
  { id: '"New York", ui-serif, Georgia, serif', label: "New York" },   // Apple's own reading serif on iOS
  { id: "'Literata', Georgia, serif", label: "Literata" },
  { id: "'Lora', Georgia, serif", label: "Lora" },
  { id: "'Inter', -apple-system, system-ui, sans-serif", label: "Sans" },
];
// Google Fonts used in the reader (Literata is purpose-built for long-form reading).
const FONTS_CSS = "https://fonts.googleapis.com/css2?family=Inter:wght@400;600&family=Literata:ital,opsz,wght@0,7..72,400;0,7..72,500;1,7..72,400&family=Lora:ital,wght@0,400;0,500;1,400&display=swap";

// Subtle fibrous paper grain (SVG turbulence as a data-URI) laid over the page.
const GRAIN = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='140' height='140'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.8' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E\")";

export default function EbookReader() {
  const { id } = useParams();
  const nav = useNavigate();
  const { data: book } = useQuery({ queryKey: ["ebook", id], queryFn: () => api.ebook(id!) });

  const qc = useQueryClient();
  const [showArt, setShowArt] = useState(false);
  const viewerRef = useRef<HTMLDivElement>(null);
  const pageWrapRef = useRef<HTMLDivElement>(null);     // the element we slide for the page-turn
  const cardRef = useRef<HTMLDivElement>(null);         // the paper card (curl host)
  const bookRef = useRef<any>(null);
  const rendRef = useRef<any>(null);
  const cfiRef = useRef<string>("");
  const savedStart = useRef(false);
  const animating = useRef(false);
  const chapterRef = useRef<{ chap: Chapter; href: string } | null>(null);
  const hrefRef = useRef<string>("");
  const captureTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const themeRef = useRef<ThemeKey>(themeKey(localStorage.getItem("mgx_eb_theme")));

  const [ready, setReady] = useState(false);
  const [chrome, setChrome] = useState(true);
  const [panel, setPanel] = useState<null | "toc" | "aa" | "menu">(null);
  const [toc, setToc] = useState<TocItem[]>([]);
  const [pct, setPct] = useState(0);
  const [, setChapter] = useState("");
  const [pages, setPages] = useState<{ page: number; total: number } | null>(null);   // within the chapter

  const prefs = useRef({
    theme: themeKey(localStorage.getItem("mgx_eb_theme")),
    size: Number(localStorage.getItem("mgx_eb_size")) || 108,
    font: localStorage.getItem("mgx_eb_font") || FONTS[0].id,
    bright: Math.min(1, Math.max(0.35, Number(localStorage.getItem("mgx_eb_bright")) || 1)),
  });
  const [theme, setTheme] = useState<ThemeKey>(prefs.current.theme);
  const [size, setSize] = useState(prefs.current.size);
  const [font, setFont] = useState(prefs.current.font);
  const [bright, setBright] = useState(prefs.current.bright);

  const applyTheme = useCallback((r: any, key: ThemeKey, sz: number, fam: string) => {
    const t = THEMES[key];
    // Line art / ornaments ship on a white background. Blend them into the page so they don't
    // sit in an ugly white box: multiply drops the white on light themes; invert+screen turns
    // them into light art on dark themes (what Apple Books does).
    const imgStyle = t.dark
      ? { "max-width": "100% !important", height: "auto !important", display: "block", margin: "0.4em auto", filter: "invert(1)", "mix-blend-mode": "screen" as const }
      : { "max-width": "100% !important", height: "auto !important", display: "block", margin: "0.4em auto", "mix-blend-mode": "multiply" as const };
    r.themes.register("mgx", {
      // Paint the page the paper colour (an iframe's canvas is white by default) so the text
      // sits on the same paper — one seamless sheet. Antialiased for a crisp, printed look.
      "html, body": { background: `${t.page} !important`, color: `${t.fg} !important`, "-webkit-font-smoothing": "antialiased", "text-rendering": "optimizeLegibility" },
      body: { "font-family": `${fam} !important`, "line-height": "1.74 !important", padding: "0 !important", margin: "0 !important", "-webkit-hyphens": "auto", "hyphens": "auto" },
      p: { "font-family": `${fam} !important`, "line-height": "1.74 !important", "text-align": "justify", "-webkit-hyphens": "auto", "hyphens": "auto", "margin": "0", "text-indent": "1.2em" },
      "p:first-of-type, h1 + p, h2 + p, h3 + p, blockquote + p": { "text-indent": "0" },
      "a, a:link": { color: `${t.fg} !important`, "text-decoration": "underline" },
      "h1,h2,h3,h4": { color: `${t.fg} !important`, "line-height": "1.2", "text-indent": "0", "-webkit-hyphens": "none", "hyphens": "none" },
      img: imgStyle,
      "::selection": { background: "rgba(139,108,255,0.3)" },
    });
    r.themes.select("mgx");
    r.themes.fontSize(`${sz}%`);
  }, []);

  // Raster the whole current chapter once (reused for every page in it) so a turn curls instantly.
  const scheduleCapture = useCallback(() => {
    if (captureTimer.current) clearTimeout(captureTimer.current);
    captureTimer.current = setTimeout(async () => {
      const card = cardRef.current; if (!card) return;
      const href = hrefRef.current;
      if (chapterRef.current && chapterRef.current.href === href) return;   // already have this chapter
      try {
        const chap = await captureChapter(card);
        chapterRef.current = chap ? { chap, href } : null;
      } catch { chapterRef.current = null; }
    }, 380);
  }, []);

  useEffect(() => {
    loadHtml2Canvas();
    try {
      if (!document.getElementById("mgx-eb-fonts")) {
        const l = document.createElement("link"); l.id = "mgx-eb-fonts"; l.rel = "stylesheet"; l.href = FONTS_CSS;
        document.head.appendChild(l);
      }
    } catch { /* ignore */ }
  }, []);
  useEffect(() => { themeRef.current = theme; }, [theme]);

  useEffect(() => {
    if (!book || !viewerRef.current || bookRef.current) return;
    let cancelled = false;
    (async () => {
      const res = await fetch(book.file, { credentials: "same-origin" });
      const buf = await res.arrayBuffer();
      if (cancelled) return;
      const b = ePub(buf);
      bookRef.current = b;
      const rend = b.renderTo(viewerRef.current, { width: "100%", height: "100%", flow: "paginated", spread: "none", manager: "default" });
      rendRef.current = rend;
      // load the reading fonts inside the epub iframe so Literata/Lora/Inter actually render
      try {
        rend.hooks.content.register((contents: any) => {
          try { contents.addStylesheet(FONTS_CSS); } catch { /* ignore */ }
          // hyphenation needs a language on the doc; most epubs set one, add a fallback
          try { const de = contents.document?.documentElement; if (de && !de.getAttribute("lang")) de.setAttribute("lang", "en"); } catch { /* ignore */ }
        });
      } catch { /* ignore */ }
      applyTheme(rend, prefs.current.theme, prefs.current.size, prefs.current.font);
      await rend.display(book.progress?.cfi || undefined);
      if (cancelled) return;
      try { hrefRef.current = rend.currentLocation()?.start?.href || ""; } catch { /* ignore */ }
      setReady(true);
      scheduleCapture();

      b.loaded.navigation.then((navi: any) => {
        const flat: TocItem[] = [];
        const walk = (items: any[]) => items.forEach((it) => { flat.push({ label: (it.label || "").trim(), href: it.href }); if (it.subitems?.length) walk(it.subitems); });
        walk(navi.toc || []);
        if (!cancelled) setToc(flat);
      });

      rend.on("relocated", (loc: any) => {
        cfiRef.current = loc?.start?.cfi || "";
        hrefRef.current = loc?.start?.href || "";
        const p = loc?.start?.percentage;
        if (typeof p === "number") setPct(Math.round(p * 100));
        const disp = loc?.start?.displayed;
        if (disp && disp.total) setPages({ page: disp.page, total: disp.total });
        try {
          const href = loc?.start?.href;
          const navi = b.navigation;
          const item = navi && href ? navi.get(href) : null;
          if (item?.label) setChapter(item.label.trim());
        } catch { /* ignore */ }
        save();
        if (!animating.current) scheduleCapture();
      });

      b.ready.then(() => b.locations.generate(1200)).then(() => {
        if (cancelled || !cfiRef.current) return;
        try { setPct(Math.round(b.locations.percentageFromCfi(cfiRef.current) * 100)); } catch { /* ignore */ }
      }).catch(() => {});

      rend.on("keyup", onKey);
      document.addEventListener("keyup", onKey);
    })();
    return () => { cancelled = true; document.removeEventListener("keyup", onKey); try { bookRef.current?.destroy(); } catch { /* ignore */ } bookRef.current = null; rendRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book]);

  const save = useCallback(() => {
    if (!book || !cfiRef.current) return;
    let p = pct;
    try { if (bookRef.current?.locations?.length()) p = Math.round(bookRef.current.locations.percentageFromCfi(cfiRef.current) * 100); } catch { /* ignore */ }
    if (!savedStart.current && !book.progress?.cfi) savedStart.current = true;
    api.ebookProgress(book.id, cfiRef.current, p).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book, pct]);

  useEffect(() => () => save(), [save]);

  // Fallback: a clean slide (used when the page raster / curl engine isn't available).
  const slideTurn = (dir: "next" | "prev") => {
    const r = rendRef.current; const el = pageWrapRef.current; if (!r) { animating.current = false; return; }
    if (!el) { dir === "next" ? r.next() : r.prev(); animating.current = false; return; }
    const off = dir === "next" ? -36 : 36;
    el.style.transition = "transform 0.15s cubic-bezier(.45,0,1,1), opacity 0.15s ease-in";
    el.style.transform = `translateX(${off}px)`; el.style.opacity = "0";
    window.setTimeout(async () => {
      try { await (dir === "next" ? r.next() : r.prev()); } catch { /* ignore */ }
      el.style.transition = "none"; el.style.transform = `translateX(${-off}px)`; void el.offsetWidth;
      el.style.transition = "transform 0.22s cubic-bezier(0,0,.25,1), opacity 0.22s ease-out";
      el.style.transform = "translateX(0px)"; el.style.opacity = "1";
      window.setTimeout(() => { animating.current = false; }, 230);
    }, 150);
  };

  // A real page-curl: cover the live page with its raster, advance epub underneath, then roll
  // the raster away to reveal the new page. Falls back to the slide if the raster/curl engine
  // isn't available. Built to NEVER get stuck: the overlay is always cleaned up and `animating`
  // always resets, so a page turn can't permanently break (what happened on iOS).
  const turn = useCallback(async (dir: "next" | "prev") => {
    const r = rendRef.current; const card = cardRef.current; if (!r || animating.current) return;
    animating.current = true;
    const safety = window.setTimeout(() => { animating.current = false; }, 2600);   // hard backstop
    const done = () => { window.clearTimeout(safety); animating.current = false; scheduleCapture(); };
    const tt = THEMES[themeRef.current];
    const ch = chapterRef.current;
    const geo = card ? pageGeometry(card) : null;
    let curl: ReturnType<typeof createCurl> | null = null;
    let turned = false;
    if (card && ch && geo && ch.chap.canvas.width > 2 && geo.pageW > 2 && (window as any).html2canvas) {
      try {
        curl = createCurl({ host: card, region: geo.region, chapter: ch.chap, sx: geo.sx, pageW: geo.pageW, pageH: geo.pageH, dir, paper: tt.page, dark: tt.dark });
        curl.draw(0);                                        // cover the live page while epub swaps beneath
        await (dir === "next" ? r.next() : r.prev()); turned = true;
        await Promise.race([curl.animate(620), new Promise((res) => window.setTimeout(res, 1400))]);
        curl.destroy(); curl = null;
        done();
        return;
      } catch {
        if (curl) { try { curl.destroy(); } catch { /* ignore */ } curl = null; }
      }
    }
    if (turned) { done(); return; }                           // epub already advanced — don't double-turn
    window.clearTimeout(safety);
    slideTurn(dir);                                           // resets `animating` itself
    scheduleCapture();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scheduleCapture]);

  const onKey = (e: KeyboardEvent) => { if (e.key === "ArrowRight") turn("next"); else if (e.key === "ArrowLeft") turn("prev"); };

  // Taps AND swipes via touch (rock-solid on iOS) + mouse (desktop). A horizontal drag turns
  // the page; a tap turns at the edges or toggles the reading menu in the centre.
  const ptr = useRef({ x: 0, y: 0, t: 0 });
  const touchedAt = useRef(0);
  const begin = (x: number, y: number) => { ptr.current = { x, y, t: Date.now() }; };
  const finish = (x: number, y: number, rect: DOMRect) => {
    const dx = x - ptr.current.x, dy = y - ptr.current.y, dt = Date.now() - ptr.current.t;
    if (Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy) * 1.2) { turn(dx < 0 ? "next" : "prev"); return; }
    if (dt < 600 && Math.abs(dx) < 16 && Math.abs(dy) < 16) {
      const lx = x - rect.left;
      if (lx < rect.width * 0.3) turn("prev");
      else if (lx > rect.width * 0.7) turn("next");
      else { setChrome((c) => !c); setPanel(null); }
    }
  };
  const onTouchStart = (e: React.TouchEvent) => { const tp = e.touches[0]; if (tp) begin(tp.clientX, tp.clientY); };
  const onTouchEnd = (e: React.TouchEvent) => {
    touchedAt.current = Date.now();
    const tp = e.changedTouches[0]; if (!tp) return;
    finish(tp.clientX, tp.clientY, (e.currentTarget as HTMLElement).getBoundingClientRect());
  };
  const onMouseDown = (e: React.MouseEvent) => { if (Date.now() - touchedAt.current < 800) return; begin(e.clientX, e.clientY); };
  const onMouseUp = (e: React.MouseEvent) => { if (Date.now() - touchedAt.current < 800) return; finish(e.clientX, e.clientY, (e.currentTarget as HTMLElement).getBoundingClientRect()); };

  useEffect(() => { if (rendRef.current) applyTheme(rendRef.current, theme, size, font); localStorage.setItem("mgx_eb_theme", theme); localStorage.setItem("mgx_eb_size", String(size)); localStorage.setItem("mgx_eb_font", font); }, [theme, size, font, applyTheme]);
  useEffect(() => { try { localStorage.setItem("mgx_eb_bright", String(bright)); } catch { /* ignore */ } }, [bright]);

  // Make the iOS system chrome (status bar / home-indicator area) and the document background
  // match the page colour, so the page bleeds edge-to-edge with no colour break at top/bottom.
  const savedChrome = useRef<null | { tcEl: HTMLMetaElement; tcVal: string | null; created: boolean; bodyBg: string; htmlBg: string }>(null);
  useEffect(() => {
    if (!savedChrome.current) {
      let m = document.querySelector('meta[name="theme-color"]') as HTMLMetaElement | null;
      const created = !m;
      if (!m) { m = document.createElement("meta"); m.setAttribute("name", "theme-color"); document.head.appendChild(m); }
      savedChrome.current = { tcEl: m, tcVal: created ? null : m.getAttribute("content"), created, bodyBg: document.body.style.background, htmlBg: document.documentElement.style.background };
    }
    const page = THEMES[theme].page;
    savedChrome.current.tcEl.setAttribute("content", page);
    document.body.style.background = page;
    document.documentElement.style.background = page;
  }, [theme]);
  useEffect(() => () => {
    const s = savedChrome.current; if (!s) return;
    if (s.created) s.tcEl.remove();
    else if (s.tcVal !== null) s.tcEl.setAttribute("content", s.tcVal); else s.tcEl.removeAttribute("content");
    document.body.style.background = s.bodyBg;
    document.documentElement.style.background = s.htmlBg;
  }, []);

  const t = THEMES[theme];
  const rowBorder = `${t.fg}1a`;
  const pagesLeft = pages ? Math.max(0, pages.total - pages.page) : null;
  const footText = pagesLeft === null
    ? `${pct}%`
    : pagesLeft === 0 ? "Last page in this chapter" : `${pagesLeft} page${pagesLeft === 1 ? "" : "s"} left in this chapter`;

  return (
    <div className="fixed inset-0 z-[60] overflow-hidden" style={{ background: t.page, color: t.fg, transition: "background 0.3s" }}>

      {/* Blend the iOS status-bar / home-indicator strips into the page: on dark themes the top
          fades to black so the reserved black strip disappears into the page (seamless, like
          Apple); on light themes it's a soft shadow that eases the transition. */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-[18]" style={{ height: "calc(env(safe-area-inset-top) + 74px)", background: t.dark ? "linear-gradient(to bottom, #000 0%, rgba(0,0,0,0.0) 100%)" : "linear-gradient(to bottom, rgba(45,33,16,0.16), rgba(45,33,16,0))" }} />

      {/* top: faint title + close */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-20 transition-opacity duration-200" style={{ opacity: chrome ? 1 : 0, paddingTop: "calc(env(safe-area-inset-top) + 16px)" }}>
        <div className="pointer-events-auto flex items-center gap-2 px-4 py-2.5">
          <div className="w-8 shrink-0" />
          <div className="min-w-0 flex-1 truncate text-center text-[12.5px] font-semibold" style={{ color: t.muted }}>{book?.title}</div>
          <button onClick={() => { save(); nav(-1); }} aria-label="Close" className="grid h-8 w-8 shrink-0 place-items-center rounded-full transition active:scale-95" style={{ background: `${t.fg}14`, color: t.fg }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6"><path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" /></svg>
          </button>
        </div>
      </div>

      {showArt && book ? (
        <BookArtworkPicker media="ebook" book={book} onClose={() => setShowArt(false)} onDone={() => {
          qc.invalidateQueries({ queryKey: ["ebooks"] });
          qc.invalidateQueries({ queryKey: ["ebook", id] });
          qc.invalidateQueries({ queryKey: ["eb-collection"] });
        }} />
      ) : null}

      {/* the page — one full sheet filling the screen */}
      <div className="absolute inset-0" style={{ top: "calc(env(safe-area-inset-top) + 64px)", bottom: "calc(env(safe-area-inset-bottom) + 46px)", left: 0, right: 0 }}>
        <div ref={cardRef} className="relative h-full w-full overflow-hidden" style={{ background: t.page, transition: "background 0.3s" }}>
          {/* the sliding page content — generous margins so the text breathes */}
          <div ref={pageWrapRef} className="absolute inset-0" style={{ padding: "10px 26px 6px", willChange: "transform, opacity" }}>
            <div ref={viewerRef} className="h-full w-full" />
          </div>
          {/* paper grain laid over the whole page so the text feels printed on it */}
          <div className="pointer-events-none absolute inset-0" style={{ backgroundImage: GRAIN, backgroundSize: "150px 150px", opacity: t.dark ? 0.05 : 0.038, mixBlendMode: t.dark ? "screen" : "multiply" }} />
          {/* brightness dim (like Apple Books) — darkens the page for night reading */}
          {bright < 0.999 ? <div className="pointer-events-none absolute inset-0" style={{ background: "#000", opacity: 1 - bright, zIndex: 6 }} /> : null}
          {!ready ? <div className="absolute inset-0 grid place-items-center" style={{ background: t.page }}><div className="h-9 w-9 animate-spin rounded-full border-2 border-current/20 border-t-current opacity-40" /></div> : null}
          {/* tap / swipe surface */}
          <div className="absolute inset-0" style={{ touchAction: "none" }} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd} onMouseDown={onMouseDown} onMouseUp={onMouseUp} />
        </div>
      </div>

      {/* bottom: menu button (bottom-left) + page indicator */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 transition-opacity duration-200" style={{ opacity: chrome ? 1 : 0, paddingBottom: "max(env(safe-area-inset-bottom) - 8px, 0px)" }}>
        <div className="relative flex items-center px-5 pb-0 pt-2">
          <button onClick={() => setPanel(panel === "menu" ? null : "menu")} aria-label="Reading menu" className="pointer-events-auto ml-1.5 grid h-11 w-11 place-items-center rounded-full shadow-xl transition active:scale-95" style={{ background: t.dark ? "rgba(60,56,48,0.9)" : "rgba(255,255,255,0.75)", color: t.fg, backdropFilter: "blur(10px)", WebkitBackdropFilter: "blur(10px)", border: `1px solid ${t.fg}1f` }}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="7.5" r="1.4" /><circle cx="5" cy="13" r="1.4" /><rect x="9" y="6.6" width="11" height="1.9" rx="0.95" /><rect x="9" y="12.1" width="11" height="1.9" rx="0.95" /><circle cx="9.5" cy="18.5" r="1.4" /><circle cx="15" cy="18.5" r="1.4" /></svg>
          </button>
          <div className="pointer-events-none absolute inset-x-0 text-center text-[11.5px] font-medium tracking-wide" style={{ color: t.muted }}>
            {footText}
          </div>
        </div>
      </div>

      {/* reading menu */}
      {panel === "menu" ? (
        <div className="absolute inset-0 z-30" onClick={() => setPanel(null)}>
          <div className="absolute left-4 w-[min(310px,calc(100vw-32px))] overflow-hidden rounded-2xl shadow-2xl" style={{ bottom: "calc(env(safe-area-inset-bottom) + 70px)", background: t.page, border: `1px solid ${t.fg}22`, color: t.fg }} onClick={(e) => e.stopPropagation()}>
            <button onClick={() => setPanel("toc")} className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition hover:bg-black/5" style={{ borderBottom: `1px solid ${rowBorder}` }}>
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" strokeLinecap="round" /></svg>
              <span className="flex-1 text-[14.5px] font-semibold">Contents</span>
              <span className="text-[13px] tabular-nums" style={{ color: t.muted }}>{pct}%</span>
            </button>
            <button onClick={() => setPanel("aa")} className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition hover:bg-black/5" style={{ borderBottom: `1px solid ${rowBorder}` }}>
              <span className="grid w-[19px] place-items-center text-[17px] font-bold" style={{ fontFamily: "Georgia, serif" }}>Aa</span>
              <span className="flex-1 text-[14.5px] font-semibold">Themes &amp; Settings</span>
            </button>
            <button onClick={() => { setShowArt(true); setPanel(null); }} className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition hover:bg-black/5">
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.6" /><path d="m21 15-5-5L5 21" strokeLinecap="round" strokeLinejoin="round" /></svg>
              <span className="flex-1 text-[14.5px] font-semibold">Cover Artwork</span>
            </button>
          </div>
        </div>
      ) : null}

      {/* Themes & Settings — bottom sheet */}
      {panel === "aa" ? (
        <div className="absolute inset-0 z-40" onClick={() => setPanel(null)} style={{ background: "rgba(0,0,0,0.35)" }}>
          <div className="absolute inset-x-0 bottom-0 rounded-t-[28px] p-5 shadow-2xl" style={{ background: t.page, border: `1px solid ${t.fg}22`, color: t.fg, paddingBottom: "calc(env(safe-area-inset-bottom) + 20px)" }} onClick={(e) => e.stopPropagation()}>
            <div className="mb-4 flex items-center gap-3">
              <button onClick={() => setPanel(null)} aria-label="Close" className="grid h-9 w-9 place-items-center rounded-full" style={{ background: `${t.fg}14`, color: t.fg }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6"><path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" /></svg>
              </button>
              <h3 className="text-[18px] font-bold">Themes &amp; Settings</h3>
            </div>
            {/* font size */}
            <div className="mb-3 flex items-stretch gap-3">
              <div className="flex flex-1 items-center overflow-hidden rounded-full" style={{ background: `${t.fg}10` }}>
                <button onClick={() => setSize((s) => Math.max(70, s - 8))} className="flex-1 py-3 text-[15px] font-bold transition active:bg-black/10">A</button>
                <div className="h-6 w-px" style={{ background: `${t.fg}22` }} />
                <button onClick={() => setSize((s) => Math.min(240, s + 8))} className="flex-1 py-3 text-[22px] font-bold transition active:bg-black/10">A</button>
              </div>
              <div className="grid min-w-[70px] place-items-center rounded-full px-4 text-[13px] font-bold tabular-nums" style={{ background: `${t.fg}10`, color: t.muted }}>{size}%</div>
            </div>
            {/* brightness */}
            <div className="mb-4 flex items-center gap-3 rounded-full px-4 py-2.5" style={{ background: `${t.fg}10` }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={t.muted} strokeWidth="2"><circle cx="12" cy="12" r="3.4" /><path d="M12 5V4M12 20v-1M5 12H4M20 12h-1M7 7l-.7-.7M17.7 17.7l-.7-.7M7 17l-.7.7M17.7 6.3l-.7.7" strokeLinecap="round" /></svg>
              <input type="range" min={0.35} max={1} step={0.01} value={bright} onChange={(e) => setBright(Number(e.target.value))} className="flex-1" style={{ accentColor: "var(--color-brand)" }} aria-label="Brightness" />
              <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke={t.fg} strokeWidth="2"><circle cx="12" cy="12" r="4.2" fill={t.fg} stroke="none" /><path d="M12 4V2.5M12 21.5V20M4 12H2.5M21.5 12H20M6 6l-1-1M19 19l-1-1M6 18l-1 1M19 5l-1 1" strokeLinecap="round" /></svg>
            </div>
            {/* themes */}
            <div className="mb-4 grid grid-cols-3 gap-2.5">
              {(Object.keys(THEMES) as ThemeKey[]).map((k) => (
                <button key={k} onClick={() => setTheme(k)} className="flex flex-col items-center justify-center gap-1 rounded-2xl py-3.5 transition" style={{ background: THEMES[k].page, color: THEMES[k].fg, boxShadow: theme === k ? "0 0 0 2.5px var(--color-brand)" : `inset 0 0 0 1px ${THEMES[k].fg}22` }}>
                  <span className="text-[20px] font-bold leading-none" style={{ fontFamily: "'Literata', Georgia, serif" }}>Aa</span>
                  <span className="text-[10.5px] font-semibold opacity-80">{THEMES[k].name}</span>
                </button>
              ))}
            </div>
            {/* fonts */}
            <div className="grid grid-cols-4 gap-2">
              {FONTS.map((f) => (
                <button key={f.id} onClick={() => setFont(f.id)} className="rounded-2xl py-3 text-[12.5px] font-semibold transition" style={{ fontFamily: f.id, background: font === f.id ? "var(--color-brand)" : `${t.fg}10`, color: font === f.id ? "#fff" : t.fg }}>{f.label}</button>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      {/* contents */}
      {panel === "toc" ? (
        <div className="absolute inset-0 z-40" onClick={() => setPanel(null)}>
          <div className="absolute inset-y-0 left-0 w-[min(340px,86vw)] overflow-y-auto p-4 shadow-2xl" style={{ background: t.page, borderRight: `1px solid ${t.fg}22`, color: t.fg, paddingTop: "max(1rem, env(safe-area-inset-top))" }} onClick={(e) => e.stopPropagation()}>
            <h3 className="mb-3 px-2 text-[16px] font-bold">Contents</h3>
            {toc.length === 0 ? <div className="px-2 text-[13px]" style={{ color: t.muted }}>No chapters listed.</div> : null}
            {toc.map((it, i) => (
              <button key={i} onClick={() => { rendRef.current?.display(it.href); setPanel(null); setChrome(false); }}
                      className="block w-full truncate rounded-lg px-2 py-2.5 text-left text-[14px] transition hover:bg-black/5" style={{ color: t.fg }}>
                {it.label || `Section ${i + 1}`}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
