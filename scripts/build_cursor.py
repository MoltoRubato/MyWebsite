# Cut the site's mouse cursor from LimeZu "Modern User Interface" (Style 1, 32x32 sheet).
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

# name, native box (x0, y0, x1, y1), hot spot rule
FRAMES = [
    ("arrow", (161, 337, 174, 351), "tip"),
    ("arrow-down", (162, 322, 174, 334), "tip"),  # the pack's tipped-forward arrow: the press
    ("point", (179, 336, 191, 352), "tip"),
    ("point-down", (177, 322, 192, 336), "tip"),
    ("open", (193, 324, 208, 336), "mid"),  # the tilted pair: the thumb folds in as the hand closes
    ("fist", (211, 324, 224, 336), "mid"),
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
    im = N.crop(box)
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
