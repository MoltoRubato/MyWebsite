# Cut the site's mouse cursor from LimeZu "Modern User Interface" (Style 1, 32x32 sheet).
# The pack has no open hand, so the grab pair (open, fist) is drawn below in the
# pack's own palette and shading (light from the upper right, soft left outline).
#
#   python scripts/build_cursor.py <Modern_UI_Style_1_32x32.png> public/assets/ui/kit [preview.png]
#
# Like build_ui_kit.py: the 32x32 sheet is the 16px art doubled, so it is halved,
# each sprite is cut at its native size, and the strip is written back at 2x
# (one art pixel = 2 CSS px). Only the cut sprites go into the project.
#
# Output: cursor.png, one row of CELL x CELL art-pixel cells, in the order of
# FRAMES. Each sprite sits with its hot spot on the cell's anchor (the arrow tip
# and the fingertip at ANCHOR_TIP, a hand or the aim mark at ANCHOR_MID), so a
# frame swap never moves the point that clicks. src/cursor.ts reads the same order.
import sys, site, os
sys.path.append(site.getusersitepackages())
from PIL import Image

SRC, OUT = sys.argv[1], sys.argv[2]
PREVIEW = sys.argv[3] if len(sys.argv) > 3 else None
SCALE = 2
CELL = 20
ANCHOR_TIP = (2, 2)
ANCHOR_MID = (10, 10)

sheet = Image.open(SRC).convert("RGBA")
N = sheet.resize((sheet.width // 2, sheet.height // 2), Image.NEAREST)

# the pack's palette, by letter
PAL = {
    "A": "#3a3a50", "E": "#46465e", "H": "#565972", "B": "#6c6e85", "G": "#7d7f99", "J": "#8b8bab",
    "K": "#989ebe", "F": "#b2aecb", "I": "#c6bdd5", "L": "#d8d0e0", "D": "#ebe4f2", "C": "#f8f8f8",
}
# The fist is the open hand with its fingers curled: the palm, the thumb and the wrist
# stay on the same pixels, so the hand closes in place.
OPEN = [
    ".......EA.......",
    "...EA.EDCAAA....",
    "..ELCAADCALCA...",
    "..ELCAADCALCA.A.",
    "...ELCADCALCAACA",
    "...ELCADCALCALCA",
    ".EAEJDCCCCCDALCA",
    "ELCJKDCCCCCCCDCA",
    "EILDJCCCCCCCCDA.",
    ".EILDCCCCCCCDLA.",
    "..EIDCCCCCCCDLA.",
    "..EILDCCCCCDLA..",
    "...EILDCCCDLIA..",
    "....EIILLLIIA...",
    ".....EKIIIIKA...",
    ".....EAAAAAAA...",
]
FIST = [
    "................",
    "................",
    "................",
    "................",
    "....EA.EA.EA....",
    "...ELCJLCJLCAEA.",
    ".EAELCLDCLDCALCA",
] + OPEN[7:]


def drawn(rows):
    im = Image.new("RGBA", (len(rows[0]), len(rows)), (0, 0, 0, 0))
    for y, row in enumerate(rows):
        assert len(row) == im.width, (y, row)
        for x, ch in enumerate(row):
            if ch != ".":
                im.putpixel((x, y), Image.new("RGB", (1, 1), PAL[ch]).getpixel((0, 0)) + (255,))
    return im


# name, the sprite (a native box on the sheet, or drawn rows), hot spot rule
FRAMES = [
    ("arrow", (161, 337, 174, 351), "tip"),
    ("point", (179, 336, 191, 352), "tip"),
    ("open", OPEN, "mid"),
    ("fist", FIST, "mid"),
    ("aim", (139, 298, 149, 310), "mid"),
]


def hot_spot(im, rule):
    """'tip': the first solid pixel of the top row (left-most); 'mid': the centre."""
    if rule == "mid":
        return im.width // 2, im.height // 2
    a = im.split()[3].load()
    for y in range(im.height):
        for x in range(im.width):
            if a[x, y]:
                return x, y
    raise SystemExit("empty sprite")


strip = Image.new("RGBA", (CELL * len(FRAMES), CELL), (0, 0, 0, 0))
for i, (name, box, rule) in enumerate(FRAMES):
    im = drawn(box) if isinstance(box, list) else N.crop(box)
    hx, hy = hot_spot(im, rule)
    ax, ay = ANCHOR_TIP if rule == "tip" else ANCHOR_MID
    x, y = ax - hx, ay - hy
    if x < 0 or y < 0 or x + im.width > CELL or y + im.height > CELL:
        raise SystemExit(f"{name} does not fit its cell ({x},{y} {im.width}x{im.height})")
    strip.alpha_composite(im, (i * CELL + x, y))

out = strip.resize((strip.width * SCALE, strip.height * SCALE), Image.NEAREST)
os.makedirs(OUT, exist_ok=True)
out.save(os.path.join(OUT, "cursor.png"), optimize=True)
print("cursor.png", out.size, [f[0] for f in FRAMES])

if PREVIEW:  # each frame on the site's backgrounds, 6x, with the hot spot marked
    bgs = ["#151a28", "#c8ab86", "#e7a33e", "#8d6a4f", "#f4ead2"]
    P = 6
    pv = Image.new("RGBA", (out.width * P, out.height * P * len(bgs)), (0, 0, 0, 255))
    big = out.resize((out.width * P, out.height * P), Image.NEAREST)
    for j, c in enumerate(bgs):
        bg = Image.new("RGBA", big.size, c)
        bg.alpha_composite(big)
        px = bg.load()
        for i, (_, _, rule) in enumerate(FRAMES):
            ax, ay = ANCHOR_TIP if rule == "tip" else ANCHOR_MID
            cx, cy = (i * CELL + ax) * SCALE * P, ay * SCALE * P
            for d in range(-3, 4):
                px[cx + d, cy] = px[cx, cy + d] = (255, 0, 80, 255)
        pv.alpha_composite(bg, (0, j * big.height))
    pv.save(PREVIEW)
