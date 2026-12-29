"""The web app's home-screen icons, from the same vector art as the Apple icons.

 - marquee-192 / marquee-512     "any": the full picture with see-through rounded corners
 - marquee-maskable-192 / -512   "maskable": edge to edge, the mark kept inside the middle 80%
                                 (Android cuts its own shape out of this one)
 - marquee-180                   iPhone/iPad "Add to Home Screen" (iOS rounds it itself)
"""
import asyncio, os, sys
from PIL import Image, ImageDraw

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import make_icon as mk

jobs = {}
for n in (192, 512):
    jobs[f"web-any-{n}-square.png"] = (n, n, mk.svg(n, n, 0.96 * n / 1024), False)
    jobs[f"marquee-maskable-{n}.png"] = (n, n, mk.svg(n, n, 0.78 * n / 1024), False)
jobs["marquee-180.png"] = (180, 180, mk.svg(180, 180, 0.96 * 180 / 1024), False)
asyncio.run(mk.render(jobs))

for n in (192, 512):
    big = 4
    im = Image.open(os.path.join(mk.OUT, f"web-any-{n}-square.png")).convert("RGBA")
    mask = Image.new("L", (n * big, n * big), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, n * big - 1, n * big - 1), int(n * big * 0.225), fill=255)
    im.putalpha(mask.resize((n, n), Image.LANCZOS))
    im.save(os.path.join(mk.OUT, f"marquee-{n}.png"))
    print("  ", f"marquee-{n}.png", im.size, "corner alpha", im.getpixel((0, 0))[3])
