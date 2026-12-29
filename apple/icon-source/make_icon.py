"""Marquee's app icon, redrawn as vector art so it can fill an icon edge to edge.

The old icon files were the small web mark (a rounded tile with its own border, on a black box)
pasted onto a bigger square. iOS and tvOS round the corners themselves, so the baked-in tile showed
as a second set of corners. Here the same mark (the folded M, the five marquee lights, the
spotlight) is drawn on a background that runs to every edge, with no tile and no border.

Art space is 1024 x 1024, measured from public/marquee-512.png at 2x.

    python make_icon.py preview        # icon/out/preview.png, next to the old art
    python make_icon.py all            # every asset the Apple app needs, into icon/out/
"""
import asyncio, os, sys
from playwright.async_api import async_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "out")
os.makedirs(OUT, exist_ok=True)

DEFS = '''
<defs>
  <linearGradient id="lp" gradientUnits="userSpaceOnUse" x1="0" y1="226" x2="0" y2="803">
    <stop offset="0" stop-color="#9a6cff"/><stop offset=".30" stop-color="#8f5afc"/>
    <stop offset=".52" stop-color="#7643f8"/><stop offset=".76" stop-color="#4525c8"/>
    <stop offset="1" stop-color="#27148c"/>
  </linearGradient>
  <linearGradient id="lf" gradientUnits="userSpaceOnUse" x1="215" y1="250" x2="505" y2="445">
    <stop offset="0" stop-color="#7c4cfd"/><stop offset=".45" stop-color="#7645f4"/>
    <stop offset=".80" stop-color="#a45cf8"/><stop offset="1" stop-color="#d874fc"/>
  </linearGradient>
  <linearGradient id="lfs" gradientUnits="userSpaceOnUse" x1="330" y1="400" x2="372" y2="525">
    <stop offset="0" stop-color="#2a1590" stop-opacity="0"/><stop offset="1" stop-color="#2a1590" stop-opacity=".62"/>
  </linearGradient>
  <linearGradient id="rp" gradientUnits="userSpaceOnUse" x1="0" y1="226" x2="0" y2="803">
    <stop offset="0" stop-color="#ff6cff"/><stop offset=".30" stop-color="#df4bfc"/>
    <stop offset=".52" stop-color="#9a31ea"/><stop offset=".76" stop-color="#5419b0"/>
    <stop offset="1" stop-color="#25087a"/>
  </linearGradient>
  <linearGradient id="rf" gradientUnits="userSpaceOnUse" x1="810" y1="250" x2="520" y2="445">
    <stop offset="0" stop-color="#fd70ff"/><stop offset=".38" stop-color="#c248ee"/>
    <stop offset=".72" stop-color="#7e2dc2"/><stop offset="1" stop-color="#9a40b4"/>
  </linearGradient>
  <linearGradient id="rfs" gradientUnits="userSpaceOnUse" x1="696" y1="400" x2="654" y2="525">
    <stop offset="0" stop-color="#3b0f78" stop-opacity="0"/><stop offset="1" stop-color="#3b0f78" stop-opacity=".5"/>
  </linearGradient>
  <linearGradient id="house" gradientUnits="userSpaceOnUse" x1="0" y1="440" x2="0" y2="585">
    <stop offset="0" stop-color="#5a2a10"/><stop offset=".5" stop-color="#3c1b0c"/><stop offset="1" stop-color="#170a08"/>
  </linearGradient>
  <linearGradient id="beam" gradientUnits="userSpaceOnUse" x1="0" y1="520" x2="0" y2="805">
    <stop offset="0" stop-color="#ffe08a" stop-opacity=".98"/><stop offset=".22" stop-color="#fbbf62" stop-opacity=".95"/>
    <stop offset=".50" stop-color="#d4853c" stop-opacity=".80"/><stop offset=".78" stop-color="#8a4c2a" stop-opacity=".58"/>
    <stop offset="1" stop-color="#5a2e24" stop-opacity=".40"/>
  </linearGradient>
  <radialGradient id="bulb" cx=".5" cy=".5" r=".5">
    <stop offset="0" stop-color="#ffffff"/><stop offset=".55" stop-color="#fff3e6"/>
    <stop offset=".8" stop-color="#ffc77a"/><stop offset="1" stop-color="#f39a34" stop-opacity="0"/>
  </radialGradient>
  <radialGradient id="warm" cx=".5" cy=".5" r=".5">
    <stop offset="0" stop-color="#f08a2a" stop-opacity=".75"/><stop offset=".5" stop-color="#c2641f" stop-opacity=".32"/>
    <stop offset="1" stop-color="#c2641f" stop-opacity="0"/>
  </radialGradient>
  <radialGradient id="floor" cx=".5" cy=".5" r=".5">
    <stop offset="0" stop-color="#7a2a86" stop-opacity=".55"/><stop offset=".55" stop-color="#4a1670" stop-opacity=".25"/>
    <stop offset="1" stop-color="#4a1670" stop-opacity="0"/>
  </radialGradient>
  <radialGradient id="halo" cx=".5" cy=".5" r=".5">
    <stop offset="0" stop-color="#6a3cff" stop-opacity=".34"/><stop offset=".6" stop-color="#5a2ee0" stop-opacity=".10"/>
    <stop offset="1" stop-color="#5a2ee0" stop-opacity="0"/>
  </radialGradient>
  <radialGradient id="top" cx=".5" cy="0" r="1" gradientTransform="translate(.5 0) scale(1 .42) translate(-.5 0)">
    <stop offset="0" stop-color="#2a2160"/><stop offset=".45" stop-color="#16123a" stop-opacity=".7"/>
    <stop offset="1" stop-color="#16123a" stop-opacity="0"/>
  </radialGradient>
  <filter id="soft" filterUnits="userSpaceOnUse" x="200" y="420" width="624" height="520"><feGaussianBlur stdDeviation="10"/></filter>
  <filter id="softer" filterUnits="userSpaceOnUse" x="150" y="640" width="724" height="340"><feGaussianBlur stdDeviation="20"/></filter>
  <filter id="bloom" filterUnits="userSpaceOnUse" x="0" y="0" width="1024" height="1024"><feGaussianBlur stdDeviation="20"/></filter>
  <filter id="hair" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="1.1"/></filter>
</defs>
'''

# ── background: runs to every edge, no tile, no border ──────────────────────
def background(w, h):
    return f'''
  <rect width="{w}" height="{h}" fill="#06050f"/>
  <rect width="{w}" height="{h}" fill="url(#top)"/>
'''

# ── the mark, in 1024 art space ──────────────────────────────────────────────
GLOW = '''
  <ellipse cx="512" cy="520" rx="470" ry="430" fill="url(#halo)"/>
  <ellipse cx="512" cy="860" rx="330" ry="120" fill="url(#floor)"/>
'''

MARK = '''
  <!-- bloom behind the two panels -->
  <g filter="url(#bloom)" opacity=".34">
    <polygon points="197,226 512,432 358,530 327,468 327,760 197,803" fill="#6a45ff"/>
    <polygon points="829,226 512,432 668,530 698,468 698,760 829,803" fill="#d24cf2"/>
  </g>

  <!-- spotlight -->
  <ellipse cx="512" cy="560" rx="150" ry="120" fill="url(#warm)"/>
  <g filter="url(#soft)">
    <polygon points="500,506 524,506 662,804 362,804" fill="url(#beam)"/>
  </g>
  <g filter="url(#softer)"><ellipse cx="512" cy="806" rx="170" ry="14" fill="#b05c30" opacity=".75"/></g>
  <g filter="url(#soft)"><ellipse cx="512" cy="801" rx="62" ry="3.5" fill="#d98848" opacity=".9"/></g>

  <!-- the lamp housing under the fold -->
  <polygon points="358,530 512,436 668,530 640,568 512,500 384,568" fill="url(#house)"/>

  <!-- left panel: pillar, then the flap folded over it -->
  <polygon points="197,226 327,468 327,760 197,803" fill="url(#lp)"/>
  <polygon points="197,226 512,432 358,530 327,468" fill="url(#lf)"/>
  <polygon points="197,226 512,432 358,530 327,468" fill="url(#lfs)"/>
  <!-- right panel -->
  <polygon points="829,226 698,468 698,760 829,803" fill="url(#rp)"/>
  <polygon points="829,226 512,432 668,530 698,468" fill="url(#rf)"/>
  <polygon points="829,226 512,432 668,530 698,468" fill="url(#rfs)"/>

  <!-- lit edges -->
  <g fill="none" stroke-linecap="round" stroke-linejoin="round">
    <polyline points="198,800 198,228 510,432" stroke="#c7a8ff" stroke-width="2.6" opacity=".85"/>
    <polyline points="198,228 327,468" stroke="#b79aff" stroke-width="1.6" opacity=".45"/>
    <polyline points="828,800 828,228 514,432" stroke="#ff9cf7" stroke-width="2.6" opacity=".8"/>
    <polyline points="828,228 698,468" stroke="#ffa6f5" stroke-width="1.6" opacity=".4"/>
    <polyline points="327,470 327,758" stroke="#8c6cff" stroke-width="1.4" opacity=".35"/>
    <polyline points="698,470 698,758" stroke="#c070f0" stroke-width="1.4" opacity=".35"/>
  </g>

  <!-- the five marquee lights -->
  <g>
    <g opacity=".9">
      <circle cx="422" cy="536" r="34" fill="url(#warm)"/><circle cx="467" cy="509" r="34" fill="url(#warm)"/>
      <circle cx="513" cy="483" r="36" fill="url(#warm)"/><circle cx="559" cy="509" r="34" fill="url(#warm)"/>
      <circle cx="604" cy="536" r="34" fill="url(#warm)"/>
    </g>
    <circle cx="422" cy="536" r="17.5" fill="url(#bulb)"/><circle cx="467" cy="509" r="17.5" fill="url(#bulb)"/>
    <circle cx="513" cy="483" r="18.5" fill="url(#bulb)"/><circle cx="559" cy="509" r="17.5" fill="url(#bulb)"/>
    <circle cx="604" cy="536" r="17.5" fill="url(#bulb)"/>
  </g>
'''


def svg(w, h, scale, cx=None, cy=None, bg=True, mark=True, glow=True):
    """A w x h picture with the 1024-space mark scaled by `scale` and centred on (cx, cy)."""
    cx = w / 2 if cx is None else cx
    cy = h / 2 if cy is None else cy
    tx, ty = cx - 512 * scale, cy - 514 * scale          # 514: the mark's own optical centre
    body = background(w, h) if bg else ""
    inner = (GLOW if glow else "") + (MARK if mark else "")
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">{DEFS}{body}'
            f'<g transform="translate({tx:.2f} {ty:.2f}) scale({scale:.5f})">{inner}</g></svg>')


async def render(jobs):
    async with async_playwright() as p:
        b = await p.chromium.launch()
        for name, (w, h, markup, alpha) in jobs.items():
            pg = await b.new_page(viewport={"width": w, "height": h}, device_scale_factor=1)
            await pg.set_content(f'<html><body style="margin:0;background:transparent">{markup}</body></html>')
            await pg.screenshot(path=os.path.join(OUT, name), omit_background=alpha, clip={"x": 0, "y": 0, "width": w, "height": h})
            await pg.close()
            print("  ", name, w, "x", h)
        await b.close()


def jobs_all():
    j = {}
    # iPhone / iPad: one 1024 square, opaque, edge to edge
    j["ios-1024.png"] = (1024, 1024, svg(1024, 1024, 0.96), False)
    # web "Add to Home Screen" on iPhone/iPad (iOS rounds this one too)
    j["touch-180.png"] = (180, 180, svg(180, 180, 0.96 * 180 / 1024), False)
    # Apple TV: a back layer (background + glow) and a front layer (the mark, see-through around it)
    for tag, (w, h) in {"tv-small": (400, 240), "tv-small@2x": (800, 480), "tv-store": (1280, 768)}.items():
        s = h / 1024 * 0.98
        j[f"{tag}-back.png"] = (w, h, svg(w, h, s, mark=False), False)
        j[f"{tag}-front.png"] = (w, h, svg(w, h, s, bg=False, glow=False), True)
        j[f"{tag}-flat.png"] = (w, h, svg(w, h, s), False)                      # for looking at only
    # Apple TV Top Shelf pictures (shown when the app is highlighted and has nothing else to show)
    j["topshelf.png"] = (1920, 720, svg(1920, 720, 720 / 1024 * 0.90), False)
    j["topshelf-wide.png"] = (2320, 720, svg(2320, 720, 720 / 1024 * 0.90), False)
    return j


if __name__ == "__main__":
    what = sys.argv[1] if len(sys.argv) > 1 else "preview"
    if what == "preview":
        asyncio.run(render({"preview.png": (1024, 1024, svg(1024, 1024, 1.0), False),
                            "preview-ios.png": (1024, 1024, svg(1024, 1024, 0.96), False)}))
    else:
        asyncio.run(render(jobs_all()))
