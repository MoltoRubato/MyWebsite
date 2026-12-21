#!/usr/bin/env python3
"""Build the pictures the island's cards show (src/yard/index.ts, src/journal.ts).

    python scripts/build_yard_icons.py [preview.png]

Needs Pillow. Pixel art at the room art's scale, shown 2x on whole pixels
(css/yard.css, css/ui.css), each in a cell of a fixed size so the page can size
it exactly. Written to public/assets/yard/ui.

  bottle.png
      The note in a bottle: Kenney's Pirate Kit bottle (its preview render,
      scripts/map_src/bottle.png) box-reduced, cut to a few flat colours and
      given the room art's outline, as the map's tally sprite is
      (build_map_art.py, sprite).

  tent.png, stones.png, buoy.png
      The castaway's tent, the stone head of the Old Stones and a race buoy,
      drawn here (TENT, STONES, BUOY) in the colours the island draws them in.

  fish/<key>.png
      Each fish of the lake, for the catch card and the journal: Kenney's Fish
      Pack sprites (public/assets/yard/fish, which the 3D catch still uses)
      reduced the way the bottle is.
"""
import os
import sys

from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_map_art as MAP  # noqa: E402  (its sprite and outline, shared with the map's tally)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "public", "assets", "yard", "ui")
FISH_SRC = os.path.join(ROOT, "public", "assets", "yard", "fish")
PREVIEW = sys.argv[1] if len(sys.argv) > 1 else None

# cells, in art pixels: a note card's picture, the buoy run's icon, a fish
NOTE_CELL = (26, 32)
RUN_CELL = (17, 17)
FISH_CELL = (38, 28)

INK = "#3a3a50"

# The castaway's tent: its canvas the island's red-brown, lit from the right, the flap
# tied back from a dark doorway, a pole at the top.
TENT_PAL = {"A": INK, "d": "#4a2226", "D": "#5a2828", "m": "#773531", "M": "#87433a", "l": "#9a5040",
            "L": "#a85a46", "h": "#b86b52", "i": "#2a1c24", "I": "#3b2936", "W": "#a07448"}
TENT = [
    "...........WA.............",
    "..........AlWA............",
    ".........AmlLlA...........",
    "........AmmlLhlA..........",
    ".......AmDmlLhhLA.........",
    "......AmDmmlLhLhLA........",
    ".....AmDmDmLLiLhhLA.......",
    "....AmDmDmlLIiiLhLhA......",
    "...AmDmDmmlLIiiIhhLhA.....",
    "..AmDmDmDmLLIiiiILhLLA....",
    ".AmDmDmDmmLlIiiiiIhLhLA...",
    "AmDmDmDmDmLlIiiiiILhhLLA..",
    "AmDmDmDmDlLIiiiiiiIhLhLLA.",
    "AdmDmDmDmlLIiiiiiiIhhLhLLA",
    "AddDmDmDmLlIiiiiiiiILhLhLA",
    "AdddmDmDlLIiiiiiiiiILhhLLA",
    ".AddddmmLLIiiiiiiiiiILhLLA",
    "..AAAAAAAAAAAAAAAAAAAAAAAA",
]

# The head of the Old Stones: carved brow, eyes, long nose and mouth, ears at the sides,
# moss on top, lit from the left.
STONES_PAL = {"A": INK, "k": "#3c3e49", "d": "#4d5158", "D": "#5e6470", "m": "#707787", "M": "#868989",
              "l": "#9aa09c", "L": "#b3b8b2", "g": "#6f7d4a", "G": "#8a9a5a"}
STONES = [
    "......AAAAAAA.......",
    "....AAGGGGGgGAA.....",
    "...AGGLLGGGGgmMA....",
    "..AlLLllLlLMMmDDA...",
    "..AlLllllllMMmmDA...",
    ".AlLllllllMMMmmDDA..",
    ".AlLlkkkklkkkkmDDA..",
    ".AlLlLlllMlMMmmDDA..",
    "AAllkkAkMMkAkkMmDAA.",
    "AdAlLlklMlMkMmmDAdA.",
    "AdAlLllllMMMMmmDAdA.",
    "AdAlLlllkMMMmmmDAdA.",
    "AdAlLlllklMMmmmDAdA.",
    "AdAlLlllklMMmmmDAdA.",
    "AdAlLllkklkMmmmDAdA.",
    "AddAlLlkLlMkmmDDAdA.",
    ".AdAlLlllMMMmmmDAA..",
    ".AAAlLlllMMMmmmDA...",
    "...AlLlkkkkkmmmDA...",
    "...AlLllMMMMmmmDA...",
    "...AlLlllMMMmmmDDA..",
    "..AlLlllkkkkkmmmDA..",
    "..AlLllllMMMMmmmDA..",
    "..AlLlllllMMMmmmDDA.",
    ".AlLllllllMMMmmmmDA.",
    ".AlLlllllllMMMmmmDDA",
    ".AdddddddddddddddddA",
    "..AAAAAAAAAAAAAAAAA.",
]

# A race buoy as it floats in the lake: the first one's gold flag, its black cap and lamp,
# a red float with a white band.
BUOY_PAL = {"A": INK, "k": "#292734", "K": "#3c2f2e", "y": "#b6985a", "Y": "#f0c24a", "r": "#8e3c38",
            "R": "#bc5b50", "S": "#d77a66", "w": "#cdb295", "W": "#efe2ca"}
BUOY = [
    "...A......",
    "..AYAAA...",
    "..AYYYYA..",
    "..AYyyA...",
    "..AKA.....",
    "..AKA.....",
    ".AkYkA....",
    ".AkkkA....",
    "AArRRAA...",
    "ArRRSSRA..",
    "AwWWWWwA..",
    "AwwWWwwA..",
    "ArrRRRrA..",
    ".ArrRrA...",
    "..AAAA....",
]


def drawn(rows, pal):
    """A sprite from rows of letters, one per pixel ('.' is clear)."""
    im = Image.new("RGBA", (max(len(r) for r in rows), len(rows)), (0, 0, 0, 0))
    px = im.load()
    for y, row in enumerate(rows):
        for x, ch in enumerate(row):
            if ch != ".":
                c = pal[ch]
                px[x, y] = (int(c[1:3], 16), int(c[3:5], 16), int(c[5:7], 16), 255)
    return im


def reduced(src, fit, colors, opaque):
    """A smooth picture as a small flat-coloured sprite with the room art's outline."""
    cut = MAP.sprite(src, fit, colors, opaque, None)
    return cut.crop(cut.getbbox())


def in_cell(im, cell):
    """The sprite in the middle of its cell, on whole pixels."""
    assert im.width <= cell[0] and im.height <= cell[1], f"{im.size} does not fit {cell}"
    out = Image.new("RGBA", cell, (0, 0, 0, 0))
    out.alpha_composite(im, ((cell[0] - im.width) // 2, (cell[1] - im.height) // 2))
    return out


def main():
    made = {
        "bottle": in_cell(reduced(os.path.join(MAP.SRC, "bottle.png"), (16, 27), 10, 110), NOTE_CELL),
        "tent": in_cell(drawn(TENT, TENT_PAL), NOTE_CELL),
        "stones": in_cell(drawn(STONES, STONES_PAL), NOTE_CELL),
        "buoy": in_cell(drawn(BUOY, BUOY_PAL), RUN_CELL),
    }
    for name in sorted(os.listdir(FISH_SRC)):
        if name.endswith(".png"):
            made["fish/" + name[:-4]] = in_cell(reduced(os.path.join(FISH_SRC, name), (36, 26), 7, 100), FISH_CELL)
    os.makedirs(os.path.join(OUT, "fish"), exist_ok=True)
    for name, im in made.items():
        im.save(os.path.join(OUT, name + ".png"), optimize=True)
    if PREVIEW:
        ims = list(made.values())
        sheet = Image.new("RGBA", (sum(i.width + 4 for i in ims), max(i.height for i in ims)), (196, 168, 128, 255))
        x = 0
        for im in ims:
            sheet.alpha_composite(im, (x, 0))
            x += im.width + 4
        sheet.resize((sheet.width * 4, sheet.height * 4), Image.NEAREST).save(PREVIEW)
    print(f"{len(made)} pictures written to {os.path.relpath(OUT, ROOT)}")


if __name__ == "__main__":
    main()
