/* Pictures sized for the screen that shows them.

   Every picture measures the space it is drawn in (components/Img.tsx) and asks for that many
   DEVICE pixels, rounded UP to the next step of the ladder, so a screen is never sent fewer
   pixels than it can show. Marquee's own server makes that copy once (WebP, quality 90) and
   sends the untouched original whenever the copy would not be smaller. TMDB pictures use the
   nearest of TMDB's own sizes at or above the need. Asked for on Dec 7 2026:
   "make the images smaller without losing quality". */

const LADDER = [96, 128, 160, 240, 320, 400, 480, 560, 640, 800, 960, 1120, 1280, 1600, 1920, 2560, 3200, 3840, 5120];
const TMDB_W = [92, 154, 185, 300, 342, 500, 780, 1280];

/** Device pixels for one CSS pixel, with headroom: a little for hover zooms, and extra on
    low-density screens, where one picture pixel is one whole screen pixel. */
export function density(): number {
  const d = (typeof window !== "undefined" && window.devicePixelRatio) || 1;
  return (d < 1.5 ? d * 1.25 : d) * 1.06;
}

/** The ladder step at or above `px` (the top step for anything larger: a picture is always
    asked for at SOME width, so even a full-size one can come as the smaller AVIF re-save). */
export function step(px: number): number {
  for (const b of LADDER) if (b >= px) return b;
  return LADDER[LADDER.length - 1];
}

/* AVIF: about 40% smaller than WebP at the same measured quality. A device gets it only after
   it has decoded a small AVIF of exactly the kind the server makes (full-colour 4:4:4); the
   answer is remembered. The format is part of the address (`&f=avif`), never negotiated, so a
   copy kept anywhere along the way can only reach a device that asked for it. */
const PROBE = "data:image/avif;base64,AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUEAAAD5bWV0YQAAAAAAAAAvaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAFBpY3R1cmVIYW5kbGVyAAAAAA5waXRtAAAAAAABAAAAHmlsb2MAAAAARAAAAQABAAAAAQAAASEAAAAaAAAAKGlpbmYAAAAAAAEAAAAaaW5mZQIAAAAAAQAAYXYwMUNvbG9yAAAAAGppcHJwAAAAS2lwY28AAAAUaXNwZQAAAAAAAAAIAAAACAAAABBwaXhpAAAAAAMICAgAAAAMYXYxQ4EgAAAAAAATY29scm5jbHgAAgACAAIAAAAAF2lwbWEAAAAAAAAAAQABBAECgwQAAAAibWRhdAoFOAi/bBAyEReAAABIAAAADAZu2jN2SsFo";
let avif = false;
let probed = false;
try {
  const v = localStorage.getItem("mgx_avif");
  if (v === "1" || v === "0") { avif = v === "1"; probed = true; }
} catch { /* no storage: probe each time */ }

/** Resolves once this device's AVIF support is known (at once if it was tested before). */
export function formatReady(): Promise<void> {
  // TV browsers decode AVIF in software on a slow chip: they keep WebP.
  if (!probed && typeof navigator !== "undefined" && /Tizen|Web0S|WebOS|SmartTV|SMART-TV|BRAVIA|AFT[A-Z]|CrKey|AppleTV/i.test(navigator.userAgent)) { probed = true; avif = false; }
  if (probed || typeof Image === "undefined") return Promise.resolve();
  return new Promise((done) => {
    const im = new Image();
    const end = (ok: boolean) => {
      if (probed) return;
      probed = true; avif = ok;
      try { localStorage.setItem("mgx_avif", ok ? "1" : "0"); } catch { /* fine */ }
      done();
    };
    im.onload = () => end(im.naturalWidth === 8 && im.naturalHeight === 8);
    im.onerror = () => end(false);
    im.src = PROBE;
    window.setTimeout(() => { if (!probed) done(); }, 250);   // never hold the app up; decide later
  });
}

const HINT = /#r=([\d.]+)$/;
/** Tell <Img> a picture's shape (width ÷ height) when the address does not say it. */
export function shaped(url: string | null | undefined, ratio: number): string | undefined {
  if (!url) return undefined;
  return url.replace(HINT, "") + "#r=" + ratio.toFixed(3);
}
/** [address without the hint, hinted shape or 0] */
export function unshaped(url: string): [string, number] {
  const m = HINT.exec(url);
  return m ? [url.slice(0, m.index), Number(m[1])] : [url, 0];
}

const LOCAL = /^\/(?:img(?:\.(?:jpg|png|webp))?\?|(?:ebook|ab)\/cover\?|thumb\?|(?:uploads|logos|bg)\/)/;
const TMDB = /^(https:\/\/image\.tmdb\.org\/t\/p\/)(w\d+|original)(\/.+)$/;
const W_RX = /([?&])w=(\d+)(?=&|$)/;

/** Can this address be asked for at a particular width? */
export function sizable(url?: string | null): boolean {
  return !!url && (LOCAL.test(url) || TMDB.test(url));
}

/** The width a sized address was asked at (0 = the original, or not one of ours). */
export function askedWidth(url: string): number {
  const t = TMDB.exec(url);
  if (t) return t[2] === "original" ? 0 : Number(t[2].slice(1));
  const m = LOCAL.test(url) ? W_RX.exec(url) : null;
  return m ? Number(m[2]) : 0;
}

/** `url`, asked for at `px` device pixels wide or the next size up. */
export function fitUrl(url: string, px: number): string {
  if (!(px > 0)) return url;
  const t = TMDB.exec(url);
  if (t) {
    // TMDB's steps are coarse (…780, 1280, then the multi-megabyte original), so here the bare
    // need decides, without the few percent of hover headroom.
    const size = TMDB_W.find((w) => w >= px / 1.06 - 1);
    return t[1] + (size ? "w" + size : "original") + t[3];
  }
  if (!LOCAL.test(url)) return url;
  const had = W_RX.exec(url);
  const cap = had ? Number(had[2]) : 0;                  // a width the server set is a ceiling (logos)
  let w = step(px);
  if (cap && (!w || w > cap)) w = cap;
  const bare = had ? url.replace(W_RX, "$1").replace(/[?&]$/, "").replace("?&", "?").replace("&&", "&") : url;
  if (!w) return bare;
  const f = avif && !/^\/(?:thumb\?|logos\/)|\.png(?:[?&]|$)|[?&]t=(?:logo|cardlogo)(?:&|$)/.test(bare) ? "&f=avif" : "";
  return bare + (bare.includes("?") ? "&" : "?") + "w=" + w + f;
}

/** For pictures that are not an <Img> (CSS backgrounds, animated images): `url` for a slot
    `cssW` CSS pixels wide. */
export function fit(url?: string | null, cssW?: number): string | undefined {
  if (!url) return undefined;
  if (!cssW || !sizable(url)) return url;
  return fitUrl(url, cssW * density());
}

/** Kept for its call sites: <Img> now picks the size itself from the space it is drawn in. */
export function sized(url?: string | null, _w?: number): string | undefined {
  return url ?? undefined;
}

/* A backdrop shown on a CARD (Continue Watching, New in Your Library, collection and universe
   tiles) starts from the 1,280px backdrop instead of the 2,560px one; <Img> then sizes it to
   the card. Heroes and title pages start from the full-size original. */
export function cardSized(url?: string | null, w = 1280): string | undefined {
  if (!url) return undefined;
  if (url.startsWith("/img?")) {
    if (url.includes("fx=")) return /[?&]w=\d+/.test(url) ? url : `${url}&w=${w}`;          // fanart copy
    return url.replace(/([?&])t=art(?=&|$)/, "$1t=artmed");                                  // Plex backdrop → 1280×720
  }
  // TMDB serves every image at fixed widths; "original" → w1280
  return url.replace(/^(https:\/\/image\.tmdb\.org\/t\/p\/)original\//, "$1w1280/");
}
