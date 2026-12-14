"""Build the lake's foam marks (public/assets/yard/water/foam.png).

Drawn here, pixel by pixel, in the manner of the island's own effects sheet
(scripts/build_island_pixels.py: fx.png), at the room art's grain (16 art
pixels to a tile) and in three foam tones taken off the canoe's waterline:

  - a ripple spreading on the water, five frames, the ring seen from above at
    the island's slant, thick where it catches the light and breaking up as it
    widens;
  - the foam round a swimmer, four frames that loop, its crests moving round;
  - a fleck of wake, three frames, breaking up behind the canoe.

Each frame sits centred in its cell. The cells are mirrored in
src/view3d/yard/marks.ts (RIPPLE, COLLAR, WAKE).

Usage:
  python scripts/build_water_foam.py
"""
import os

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "public", "assets", "yard", "water", "foam.png")

PAL = {"W": "f4fbfb", "L": "cbe9ee", "B": "8fc7d3"}

RIPPLE = [
    ["..LWWL..",
     ".W....W.",
     ".L....L.",
     "..BLLB.."],
    ["...LLWWL....",
     ".LW......WL.",
     "W..........L",
     "L..........W",
     ".BL......LB.",
     "...BBLLLB..."],
    [".....LLWWWL.....",
     "...LW......WWL..",
     ".LW...........L.",
     "W..............W",
     "L..............L",
     ".B............B.",
     "..BL........LL..",
     "....BBLLL.BB...."],
    [".......LLLWWL.......",
     "....LLW.......WL....",
     "..LL............L...",
     ".L..................",
     "L..................L",
     "B..................L",
     ".B................B.",
     "..B..............B..",
     "....BB.......LLB....",
     ".......BBL.B........"],
    [".........BBLLB..........",
     ".....BB..........LB.....",
     "...B...............L....",
     ".B.....................B",
     "B.......................",
     "B......................B",
     "........................",
     ".B......................",
     "..B..................B..",
     "....BB...........BB.....",
     ".........BB.LB..........",
     "........................"],
]

COLLAR = [
    [".....LLWWWLL......",
     "...LW........WL...",
     ".LW............LL.",
     "W................W",
     "W................L",
     ".LL............WL.",
     "...BLW......LWB...",
     "......BLLLLB......"],
    ["......LWWWLLL.....",
     "...WL........LW...",
     ".LL............WL.",
     "L................W",
     "W................W",
     ".WL............LL.",
     "...BWWL......LWB..",
     "......BLLLLB......"],
    [".....LLLWWWL......",
     "...LWL.......WL...",
     ".WL............LW.",
     "W................L",
     "L................W",
     ".LW............LL.",
     "...BLL......WWLB..",
     ".......BLLLB......"],
    ["....LWWWLLL.......",
     "...WL.........WL..",
     ".LL............LW.",
     "W................W",
     "W................L",
     ".WL............WL.",
     "...BLWW......LLB..",
     "......BLLLLB......"],
]

WAKE = [
    ["........",
     ".LWWWL..",
     "B.....L.",
     "........"],
    ["........",
     "..LWWL..",
     ".B....L.",
     "........"],
    ["........",
     "...B.L..",
     "........",
     "........"],
]


# (strip, cell x, cell y, cell w, cell h): frames side by side from (x, y)
STRIPS = [(RIPPLE, 0, 0, 28, 14), (COLLAR, 0, 14, 20, 10), (WAKE, 80, 14, 8, 4)]
SIZE = (144, 24)


def stamp(img, rows, x0, y0):
    w = len(rows[0])
    for r in rows:
        assert len(r) == w, rows
    for j, r in enumerate(rows):
        for i, ch in enumerate(r):
            if ch == ".":
                continue
            c = PAL[ch]
            img.putpixel((x0 + i, y0 + j), (int(c[0:2], 16), int(c[2:4], 16), int(c[4:6], 16), 255))


def main():
    img = Image.new("RGBA", SIZE, (0, 0, 0, 0))
    for frames, x, y, cw, ch in STRIPS:
        for k, rows in enumerate(frames):
            w, h = len(rows[0]), len(rows)
            assert w <= cw and h <= ch, (w, h, cw, ch)
            stamp(img, rows, x + k * cw + (cw - w) // 2, y + (ch - h) // 2)
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    img.save(OUT)
    print("wrote", os.path.normpath(OUT), img.size)


if __name__ == "__main__":
    main()
