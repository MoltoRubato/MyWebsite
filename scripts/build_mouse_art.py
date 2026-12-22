# Draw the art for playing with the mouse, in the UI kit's own palette:
#
#   mouse.png      the little mouse shown beside a key cap, where a click does what the key does.
#                  One row of 9 x 12 art-pixel cells in the order of MICE: the left button lit, the
#                  right button lit. Written at 2x like the rest of the kit (one art pixel = 2 CSS px),
#                  so a cell is as tall as a key cap (24 px).
#   walk-mark.png  the ring that lies on the floor where the player was sent with a click.
#                  One row of 20 x 12 art-pixel cells in the order of MARKS: two frames of it closing
#                  in, the ring at rest, two frames of it breaking up. Written at 1x: the game draws
#                  it into the room (2 room px to an art pixel) and the 3D views use it as a texture.
#                  src/walkmark.ts reads the same order.
#
#   python scripts/build_mouse_art.py public/assets/ui/kit [preview.png]
#
# Every frame is drawn below, a letter to a pixel. A ring is drawn as its white line only: the
# dark outline round it (one pixel, edges and corners) is added here, so it reads on a pale floor,
# a dark rug and the island's grass alike.
import sys, site, os
sys.path.append(site.getusersitepackages())
from PIL import Image

OUT = sys.argv[1]
PREVIEW = sys.argv[2] if len(sys.argv) > 2 else None

PAL = {
    "O": "#3a3a50",  # the kit's outline
    "B": "#6b5052",  # the brown of a key cap's edge
    "C": "#d0be9c",  # a key cap's cream face
    "S": "#b99e86",  # its shaded corner
    "G": "#e0b870",  # the lit button: the kit's gold
    "H": "#f1ce8e",  # and the light on it
    "W": "#f8f8f8",  # the ring's white (the pointer's own)
}

# ---- the mouse: L / R are its two buttons ----
MOUSE = [
    "..OOOOO..",
    ".OLLOrRO.",
    "OLLLORRRO",
    "OLLLORRRO",
    "OBBBBBBBO",
    "OCCCCCCCO",
    "OCCCCCCCO",
    "OCCCCCCCO",
    "OCCCCCCCO",
    "OCCCCCCSO",
    ".OCCCCSO.",
    "..OOOOO..",
]
MICE = ["left", "right"]
MOUSE_W, MOUSE_H = 9, 12


def hexa(c):
    return (int(c[1:3], 16), int(c[3:5], 16), int(c[5:7], 16), 255)


def mouse(lit):
    im = Image.new("RGBA", (MOUSE_W, MOUSE_H), (0, 0, 0, 0))
    for y, row in enumerate(MOUSE):
        for x, ch in enumerate(row):
            if ch == ".":
                continue
            if ch in "LlRr":
                on = (ch in "Ll") == (lit == "left")
                # (the light falls from the upper right, as on the pointer: one paler pixel there on a lit button)
                ch = ("H" if ch == "r" else "G") if on else "C"
            im.putpixel((x, y), hexa(PAL[ch]))
    return im


# ---- the ring on the floor: its white line, frame by frame ----
MARK_W, MARK_H = 20, 12
MARKS = [
    ("in-0", [
        "......WWWWWW......",
        "...WWW......WWW...",
        "..W............W..",
        ".W..............W.",
        "W................W",
        "W................W",
        ".W..............W.",
        "..W............W..",
        "...WWW......WWW...",
        "......WWWWWW......",
    ]),
    ("in-1", [
        ".....WWWW.....",
        "...WW....WW...",
        ".WW........WW.",
        "W............W",
        "W............W",
        ".WW........WW.",
        "...WW....WW...",
        ".....WWWW.....",
    ]),
    ("rest", [
        "....WWWW....",
        "..WW....WW..",
        ".W........W.",
        "W..........W",
        ".W........W.",
        "..WW....WW..",
        "....WWWW....",
    ]),
    ("out-0", [
        "....WWWW....",
        "............",
        ".W........W.",
        "W..........W",
        ".W........W.",
        "............",
        "....WWWW....",
    ]),
    ("out-1", [
        ".....WW.....",
        "............",
        "............",
        "W..........W",
        "............",
        "............",
        ".....WW.....",
    ]),
]


def mark(rows):
    w, h = len(rows[0]), len(rows)
    if any(len(r) != w for r in rows) or w + 2 > MARK_W or h + 2 > MARK_H:
        raise SystemExit("a ring does not fit its cell")
    im = Image.new("RGBA", (MARK_W, MARK_H), (0, 0, 0, 0))
    # centred: the middle of the ring is the middle of the cell, the spot he walks to
    ox, oy = (MARK_W - w) // 2, (MARK_H - h) // 2
    white = {(ox + x, oy + y) for y, row in enumerate(rows) for x, ch in enumerate(row) if ch == "W"}
    for (x, y) in white:
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                q = (x + dx, y + dy)
                if q not in white and 0 <= q[0] < MARK_W and 0 <= q[1] < MARK_H:
                    im.putpixel(q, hexa(PAL["O"]))
    for q in white:
        im.putpixel(q, hexa(PAL["W"]))
    return im


def strip(cells):
    w, h = cells[0].size
    s = Image.new("RGBA", (w * len(cells), h), (0, 0, 0, 0))
    for i, c in enumerate(cells):
        s.alpha_composite(c, (i * w, 0))
    return s


os.makedirs(OUT, exist_ok=True)
mice = strip([mouse(m) for m in MICE])
mice2 = mice.resize((mice.width * 2, mice.height * 2), Image.NEAREST)
mice2.save(os.path.join(OUT, "mouse.png"), optimize=True)
marks = strip([mark(rows) for _, rows in MARKS])
marks.save(os.path.join(OUT, "walk-mark.png"), optimize=True)
print("mouse.png", mice2.size, MICE)
print("walk-mark.png", marks.size, [n for n, _ in MARKS])

if PREVIEW:  # both strips on the site's surfaces, 8x
    bgs = ["#6b5052", "#151a28", "#c8ab86", "#8d6a4f", "#f4ead2", "#5d8a4a", "#4f6b93"]
    P = 8
    w = max(mice.width, marks.width)
    row = mice.height + marks.height + 3
    pv = Image.new("RGBA", (w * P, row * P * len(bgs)), (0, 0, 0, 255))
    for j, c in enumerate(bgs):
        bg = Image.new("RGBA", (w, row), c)
        bg.alpha_composite(mice, (0, 1))
        bg.alpha_composite(marks, (0, mice.height + 2))
        pv.alpha_composite(bg.resize((w * P, row * P), Image.NEAREST), (0, j * row * P))
    pv.save(PREVIEW)
