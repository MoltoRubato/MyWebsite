"""Build the island's pixel-art atlas (public/assets/yard/pixel/atlas.png).

The island is drawn as pixel art at the room art's grain (16 art pixels to a
tile). Its surfaces are laid with small tiles from this atlas, in world space.

Sources (all at 16 px a tile):
  - Kenney "Tiny Town" (CC0, Kenney's upload on OpenGameArt:
    https://opengameart.org/sites/default/files/kenney_tiny-town.zip): the
    grass tufts, flowers and pebbles and the stone blocks, recoloured to the
    room art's palette; the roof's courses follow its red roof tiles.
  - LimeZu "Modern Interiors" (the owner's licence; only these small derived
    crops enter the repo): the cream brick and the wooden boards (Room
    Builder walls) and the planks (Room Builder floors), and the leaf greens
    of its potted bushes.

  - Drawn here, pixel by pixel, in the room art's palette (the stamps below,
    in the manner of Tiny Town's and LimeZu's own): the pine needles, the
    tent canvas, the canoe's planks, the dock's deck boards, painted metal,
    smooth stone, brass, window glass by day and lit at night, lily pads, and
    the effects sheet (public/assets/yard/pixel/fx.png): the wisp's flame, a
    firefly's blink, the sun's sparkle on the water and the bite's "!".

Usage:
  python scripts/build_island_pixels.py --tinytown <kenney_tiny-town dir> --limezu <Modern Interiors dir>

Slot rectangles are mirrored in src/view3d/yard/art.ts (ART), the effects
sheet's frames in src/view3d/yard/art.ts (FX).
"""
import argparse
import os
import random

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "public", "assets", "yard", "pixel", "atlas.png")
FX_OUT = os.path.join(HERE, "..", "public", "assets", "yard", "pixel", "fx.png")


def hexc(h):
    h = h.lstrip("#")
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), 255)


# ---- stamps (from Kenney Tiny Town tiles 1, 2, 13, 38, 39) ----
TUFT = ["LL.LL", "LL.LL", "DD.DD", "..D.."]
TUFT_S = ["D.D", ".D."]
FLOWER = [".YY.", "OWWO", ".YY.", ".DD."]
PEBBLE = ["hp", "pp"]
PEBBLE_L = [".hh.", "hppp", "pppd", ".dd."]


def stamp(img, shape, x, y, pal):
    w, h = img.size
    for j, row in enumerate(shape):
        for i, ch in enumerate(row):
            if ch == ".":
                continue
            img.putpixel(((x + i) % w, (y + j) % h), pal[ch])


def scatter(img, shape, pal, n, rng, cell=None):
    """n stamps on a jittered grid, wrapping, so the tile repeats without seams."""
    w, h = img.size
    k = int(n ** 0.5 + 0.999)
    cw, ch = w / k, h / k
    spots = [(i, j) for j in range(k) for i in range(k)]
    rng.shuffle(spots)
    for i, j in spots[:n]:
        x = int(i * cw + rng.random() * cw)
        y = int(j * ch + rng.random() * ch)
        stamp(img, shape, x, y, pal)


def flat(w, h, c):
    return Image.new("RGBA", (w, h), hexc(c))


def grass(rng):
    img = flat(64, 64, "74b453")
    pal = {"L": hexc("9bc246"), "D": hexc("63a650")}
    # a few darker patches of clover, two texels at a time
    for _ in range(26):
        x, y = rng.randrange(64), rng.randrange(64)
        for dx, dy in ((0, 0), (1, 0), (0, 1)):
            img.putpixel(((x + dx) % 64, (y + dy) % 64), hexc("6aac4e"))
    scatter(img, TUFT, pal, 9, rng)
    scatter(img, TUFT_S, {"D": hexc("63a650")}, 16, rng)
    scatter(img, FLOWER, {"Y": hexc("ffe57b"), "O": hexc("f2b22b"), "W": hexc("fefcfe"), "D": hexc("529760")}, 2, rng)
    scatter(img, FLOWER, {"Y": hexc("f8c7cf"), "O": hexc("e88dad"), "W": hexc("fefcfe"), "D": hexc("529760")}, 1, rng)
    return img


def dirt(rng, base, spot, light, shade):
    img = flat(32, 32, base)
    for _ in range(22):
        img.putpixel((rng.randrange(32), rng.randrange(32)), hexc(spot))
    scatter(img, PEBBLE_L, {"h": hexc(light), "p": hexc(spot), "d": hexc(shade)}, 3, rng)
    scatter(img, PEBBLE, {"h": hexc(light), "p": hexc(spot)}, 6, rng)
    return img


def rock(rng):
    img = flat(32, 32, "949a8e")
    # cracks and a few lit edges, as the stone in the room art is drawn
    for _ in range(9):
        x, y = rng.randrange(32), rng.randrange(32)
        length = rng.randrange(3, 7)
        dx = rng.choice((1, -1))
        for i in range(length):
            img.putpixel(((x + i * dx) % 32, (y + i // 2) % 32), hexc("787b69"))
            img.putpixel(((x + i * dx) % 32, (y + i // 2 - 1) % 32), hexc("a7afa5"))
    scatter(img, PEBBLE, {"h": hexc("a7afa5"), "p": hexc("8d9580")}, 5, rng)
    return img


def leaves(rng):
    """The leaf greens of LimeZu's bushes: a base with small lit bumps and their shade under them."""
    img = flat(32, 32, "63a650")
    bump = [".LL.", "LLLL", "DDDD"]
    scatter(img, bump, {"L": hexc("74b453"), "D": hexc("568d61")}, 16, rng)
    scatter(img, ["L"], {"L": hexc("9bc246")}, 9, rng)
    return img


def tinytown(path):
    sheet = Image.open(os.path.join(path, "Tilemap", "tilemap_packed.png")).convert("RGBA")

    def tile(i):
        x, y = i % 12, i // 12
        return sheet.crop((x * 16, y * 16, x * 16 + 16, y * 16 + 16))

    return tile


def recolour(img, table):
    out = img.copy()
    px = out.load()
    for y in range(out.height):
        for x in range(out.width):
            c = px[x, y]
            key = "%02x%02x%02x" % c[:3]
            if key in table:
                px[x, y] = hexc(table[key])
    return out


def roof():
    """Clay tiles in courses, as Tiny Town's red roof (tiles 52-55) lays them: each tile a
    lit top row, its body, a dark joint to the next, and a shadow line under the course.
    (Tiny Town's own tile, with its checker shading, turns to noise once the roof's slope
    squeezes its rows, so only its colours and its courses are kept.)"""
    course = ["hhhhhd", "bbbbbd", "bbbbbd", "ssssss"]
    pal = {"h": hexc("e98a5f"), "b": hexc("c95f42"), "d": hexc("a8452f"), "s": hexc("7e2f24")}
    img = Image.new("RGBA", (36, 16))
    for row in range(4):
        shift = 3 if row % 2 else 0
        for y, line in enumerate(course):
            for x in range(36):
                img.putpixel((x, row * 4 + y), pal[line[(x + shift) % 6]])
    return img


def stone(tile):
    # (a warm grey, as the room art's stone: Tiny Town's blue-grey went navy under the moon)
    t = recolour(tile(126), {"8b9bb4": "a29f97", "52607c": "6e6a64", "c0cbdc": "c4c0b4"})
    img = Image.new("RGBA", (32, 32))
    for i in range(2):
        for j in range(2):
            img.paste(t, (i * 16, j * 16))
    return img


def limezu(path):
    rb = os.path.join(path, "1_Interiors", "32x32", "Room_Bulder_subfiles_32x32")
    walls = Image.open(os.path.join(rb, "Room_Builder_Walls_32x32.png")).convert("RGBA")
    floors = Image.open(os.path.join(rb, "Room_Builder_Floors_32x32.png")).convert("RGBA")
    # the 32x32 sheets draw each art pixel 2x2: back to the 16 px art
    walls = walls.resize((walls.width // 2, walls.height // 2), Image.NEAREST)
    floors = floors.resize((floors.width // 2, floors.height // 2), Image.NEAREST)
    return walls, floors


def brick(walls):
    # cream brick: 40 x 8 repeats (five bricks, two courses)
    return walls.crop((1, 262, 41, 270))


def boards(walls):
    # vertical boards: five boards (40 wide, inside the sample's frame), the plain middle rows
    return walls.crop((177, 293, 217, 309))


def planks(floors):
    # LimeZu's orange plank floor, toned down to weathered dock boards
    t = floors.crop((128, 192, 176, 224))
    px = t.load()
    for y in range(t.height):
        for x in range(t.width):
            r, g, b, a = px[x, y]
            lum = (r * 0.3 + g * 0.55 + b * 0.15)
            # pull toward a grey-brown, keep the light and dark of the art
            px[x, y] = (int(r * 0.55 + lum * 0.3), int(g * 0.6 + lum * 0.28), int(b * 0.6 + lum * 0.3), a)
    return t


def grid(rows, pal, w=None, h=None):
    """A picture from rows of characters ('.' clear), each a colour in pal."""
    h = h or len(rows)
    w = w or max(len(r) for r in rows)
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    stamp(img, rows, 0, 0, {k: hexc(v) for k, v in pal.items()})
    return img


def needles(rng):
    """Pine needles: a dark pine green with rows of little 'v' needle marks and lit tips."""
    img = flat(32, 32, "4f8a5c")
    scatter(img, ["d...d", ".d.d.", "..d.."], {"d": hexc("3d6c53")}, 9, rng)
    scatter(img, ["d.d", ".d."], {"d": hexc("3d6c53")}, 16, rng)
    scatter(img, ["l.l"], {"l": hexc("69a263")}, 14, rng)
    scatter(img, ["l"], {"l": hexc("84b66c")}, 8, rng)
    return img


def canvas(rng):
    """Tent canvas: a muted red cloth in panels, each with a lit edge and a stitched seam."""
    img = flat(32, 16, "b45c48")
    px = img.load()
    for y in range(16):
        for x in range(32):
            if x % 8 == 7:
                px[x, y] = hexc("8e4438")
            elif x % 8 == 0:
                px[x, y] = hexc("c8735b")
            elif rng.random() < 0.07:
                px[x, y] = hexc("a65242")
    # stitches down each seam, every other texel
    for y in range(0, 16, 2):
        for x in range(6, 32, 8):
            px[x, y] = hexc("9c4a3c")
    return img


def hull():
    """Canoe planks: a lit gunwale strip, then lapped planks with a dark lap under each, darker to the keel (rows only: laid on by height, so they never slide as the canoe moves)."""
    rows = [
        "GGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGG",
        "ggggggggggggggggggggggggggggggggg"[:32],
        "kkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkk",
        "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "kkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkk",
        "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        "kkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkk",
        "cccccccccccccccccccccccccccccccc",
        "cccccccccccccccccccccccccccccccc",
        "cccccccccccccccccccccccccccccccc",
        "kkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkk",
        "dddddddddddddddddddddddddddddddd",
    ]
    return grid(rows, {"G": "dca06a", "g": "c48a58", "k": "6b4c2c", "a": "b07a50", "b": "a06c46", "c": "8e5e3e", "d": "7a5034"})


def deck():
    """One dock board, as long as a board is (36 texels) and as deep (8): a lit edge, grain, a nail pair at each end, the gap."""
    rows = [
        "LLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLL",
        "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB",
        "BnBBBBBBBBGGGGGBBBBBBBBBBBBBBBBBBnBB",
        "BBBBBBBBBBBBBBBBBBBBBBBGGGGGGBBBBBBB",
        "BnBBBBGGGBBBBBBBBBBBBBBBBBBBBBBBBnBB",
        "BBBBBBBBBBBBBBBBBBBBGGBBBBBBBBBBBBBB",
        "DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD",
        "kkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkk",
    ]
    return grid(rows, {"L": "dba46e", "B": "c48a58", "G": "ad7649", "D": "a5714a", "n": "6b4c2c", "k": "5a3c28"})


def metal():
    """Painted sheet metal (the mailbox): a muted red with a panel seam and a rivet or two."""
    img = flat(16, 16, "b24a3e")
    px = img.load()
    for y in range(16):
        px[11, y] = hexc("8a3832")
        px[12, y] = hexc("c45e4c")
    px[13, 3] = px[13, 12] = hexc("8a3832")
    for x in range(16):
        if x != 11:
            px[x, 15] = hexc("963d35")
    return img


def smooth_stone(rng):
    """Smooth grey stone (the sundial's pedestal): a few speckles and one carved line."""
    img = flat(16, 16, "a8ada5")
    px = img.load()
    for _ in range(12):
        px[rng.randrange(16), rng.randrange(16)] = hexc(rng.choice(["bec3b9", "929a8d"]))
    for x in range(16):
        px[x, 2] = hexc("878e82")
        px[x, 3] = hexc("c2c7bc")
    return img


def brass():
    """Brass: a warm gold with a lit band and a dark band, as a brass fitting is drawn."""
    rows = ["HHHHHHHHHHHHHHHH", "BBBBBBBBBBBBBBBB", "BBBBBBBBBBBBBBBB", "BBBBBBBBbBBBBBBB",
            "BBBBBBBBBBBBBBBB", "BBBBBBBBBBBBBBBB", "BBBBbBBBBBBBBBBB", "BBBBBBBBBBBBBBBB",
            "BBBBBBBBBBBBBBBB", "BBBBBBBBBBBBbBBB", "BBBBBBBBBBBBBBBB", "BBBBBBBBBBBBBBBB",
            "BBBBBBBBBBBBBBBB", "BBbBBBBBBBBBBBBB", "DDDDDDDDDDDDDDDD", "BBBBBBBBBBBBBBBB"]
    return grid(rows, {"H": "f2ca6a", "B": "d9a644", "b": "b88a34", "D": "9c7230"})


GLASS_DAY = [
    "ccCdddddddddddddddddcCcc",
    "ccCdddddddddddddddddcCcc",
    "ccCgggggggggggggggggcCcc",
    "ccCgggggggggggggwgggcCcc",
    "ccCggggggggggggwwgggcCcc",
    "ccCgggggggggggwwggggcCcc",
    "ccCggggggggggwwgggggcCcc",
    "ccCgggggggggwwggggggcCcc",
    "ccCggggggggwwgggggggcCcc",
    "ccCgggggggwwggggggggcCcc",
    "ccCggggggwwgggggwgggcCcc",
    "ccCgggggwwggggggggggcCcc",
    "ccCggggwwgggggggggggcCcc",
    "ccCgggggggggggggggggcCcc",
    "ccCggggggggggggggwggcCcc",
    "ccCgggggggggggggwgggcCcc",
    "ccCggggggggggggwggggcCcc",
    "ccCgggggggggggggggggcCcc",
    "ccCgggggggggggggggggcCcc",
    "ccCgggggggggggggggggcCcc",
    "ccCgggggggggggggggggcCcc",
    "ccCgggggggggggggggggcCcc",
    "ccCllllllllllllllllllCcc",
    "ccClllllllllllllllllcCcc",
]
GLASS_NIGHT = [
    "ccCrrrrrrrrrrrrrrrrrcCcc",
    "ccCrrrrrrrrrrrrrrrrrcCcc",
    "ccCrbbbbbbbbbbbbbbbrcCcc",
    "ccCrbbbbbbbbbbbbbbbrcCcc",
    "ccCrbbbbbbbbbbbbbbbrcCcc",
    "ccCrbbbbbbbbbbbbbbbrcCcc",
    "ccCrbbbbhhhhhhhhbbbrcCcc",
    "ccCrbbbbhhhhhhhhbbbrcCcc",
    "ccCrbbbbhhhhhhhhbbbrcCcc",
    "ccCrbbbbhhhhhhhhbbbrcCcc",
    "ccCrbbbbhhhhhhhhbbbrcCcc",
    "ccCrbbbbhhhhhhhhbbbrcCcc",
    "ccCrbbbbhhhhhhhhbbbrcCcc",
    "ccCrbbbbhhhhhhhhbbbrcCcc",
    "ccCrbbbbhhhhhhhhbbbrcCcc",
    "ccCrbbbbhhhhhhhhbbbrcCcc",
    "ccCrbbbbbbbbbbbbbbbrcCcc",
    "ccCrbbbbbbbbbbbbbbbrcCcc",
    "ccCrbbbbbbbbbbbbbbbrcCcc",
    "ccCrbbbbbbbbbbbbbbbrcCcc",
    "ccCrbbbbbbbbbbbbbbbrcCcc",
    "ccCrrrrrrrrrrrrrrrrrcCcc",
    "ccCrrrrrrrrrrrrrrrrrcCcc",
    "ccCrrrrrrrrrrrrrrrrrcCcc",
]


def glass_day():
    """A window by day: sky-blue glass, darker under the lintel, a white glint across it, curtains at the sides."""
    return grid(GLASS_DAY, {"c": "e6dcc0", "C": "c4b694", "d": "7ea2bc", "g": "9cc0d4", "w": "eef6fa", "l": "b4d2e0"})


def glass_night():
    """A window lit from inside (how bright each texel glows): warm, lighter in the middle, curtains darker at the sides."""
    return grid(GLASS_NIGHT, {"c": "7a6a5a", "C": "5a4c40", "r": "c8b8a0", "b": "e8dcc8", "h": "ffffff"})


def mail_front():
    """The mailbox's door, seen end on: an arch with its rim, the door panel inside a dark seam, a lit
    top to the panel and a little latch."""
    rows = ["bbbbbbbb", "bbssssbb", "bsffffsb", "bsfLLfsb", "bsffffsb", "bsfhhfsb", "bsffffsb", "bssssssb", "bbbbbbbb"]
    return grid(rows, {"b": "5f84a3", "s": "34506a", "f": "6f93b0", "L": "8fb0c8", "h": "e8dfc4"})


def mail_side():
    """The mailbox's body round its arch (columns: from one foot over the top to the other; rows: from the
    door back): painted steel, lit along the crown, darker low on the sides, the door's seam at the front,
    a row of rivets at each end."""
    img = Image.new("RGBA", (24, 13))
    pal = {"b": "5f84a3", "l": "749ab6", "L": "8fb0c8", "d": "466985", "s": "34506a", "r": "3e5c78"}
    for row in range(13):
        for col in range(24):
            c = "b"
            if 10 <= col <= 13:
                c = "L"
            elif col in (8, 9, 14, 15):
                c = "l"
            if col <= 1 or col >= 22:
                c = "d"
            if row in (2, 10) and col in (5, 18):
                c = "r"
            if row == 0:
                c = "s"
            if row == 12:
                c = "d"
            img.putpixel((col, row), hexc(pal[c]))
    return img


def sign_front():
    """A signboard: two nailed planks with a lit top edge, grain, a gap between them, and an arrow cut
    into the top plank."""
    rows = [
        "LLLLLLLLLLLLLLLL",
        "LnBBBBBBBBBkBBnD",
        "LBBkkkkkkkkkkBBD",
        "LBBBBBBBBBBkBBBD",
        "gggggggggggggggg",
        "LLLLLLLLLLLLLLLL",
        "LnBGGBBBBBGGGBnD",
        "LBBBBGGGBBBBBBBD",
        "DDDDDDDDDDDDDDDD",
    ]
    return grid(rows, {"L": "c49464", "B": "a9764f", "D": "8a5e3c", "G": "946640", "k": "5a3a22", "n": "3a3a50", "g": "5a3c28"})


def dial():
    """The sundial's face from above: a brass ring (lit on the side toward the light), a stone face and
    twelve hour marks."""
    import math
    img = Image.new("RGBA", (20, 20))
    pal = {"R": "9c7230", "Y": "d9a644", "H": "f2ca6a", "S": "b8bcb2", "s": "a8ada5", "k": "6e6a64"}
    ticks = set()
    for h in range(12):
        a = h * math.pi / 6
        for r in (6.6, 7.6):
            ticks.add((int(math.floor(9.5 + math.cos(a) * r + 0.5)), int(math.floor(9.5 + math.sin(a) * r + 0.5))))
    for y in range(20):
        for x in range(20):
            dx, dy = x + 0.5 - 10, y + 0.5 - 10
            d = math.hypot(dx, dy)
            if d > 9.3:
                c = "R"
            elif d > 8.4:
                c = "H" if dx + dy < -4 else "Y"
            elif (x, y) in ticks:
                c = "k"
            else:
                c = "s" if (x * 7 + y * 3) % 11 == 0 else "S"
            img.putpixel((x, y), hexc(pal[c]))
    return img


def pedestal(rng):
    """The sundial's stone pedestal, turned (rows from its top down: the capital's lit lip, a carved ring,
    the column, another carved ring, the plinth's lit step and its foot)."""
    rows = ["H", "S", "k", "S", "S", "S", "S", "S", "S", "S", "k", "S", "H", "H", "S", "D"]
    pal = {"H": "c2c7bc", "S": "a8ada5", "k": "6f7468", "D": "787b69"}
    img = Image.new("RGBA", (24, 16))
    for y, c in enumerate(rows):
        for x in range(24):
            img.putpixel((x, y), hexc(pal[c]))
    for _ in range(14):
        x, y = rng.randrange(24), rng.randrange(3, 10)
        img.putpixel((x, y), hexc(rng.choice(["bec3b9", "929a8d"])))
    return img


def scope_tube():
    """The telescope's tube along its length (row 0 the eyepiece end): brass, its dark leather collars and
    bands, each band with a lit bevel after it."""
    rows = ["k", "k", "H", "B", "B", "B", "B", "D", "k", "H", "B", "B", "B", "B", "B", "B", "D", "k", "H", "B", "B", "B", "B", "B", "D", "k", "k", "k"]
    pal = {"k": "4a3a2c", "H": "f2ca6a", "B": "d9a644", "D": "9c7230"}
    img = Image.new("RGBA", (16, 28))
    for y, c in enumerate(rows):
        for x in range(16):
            img.putpixel((x, y), hexc(pal[c]))
    return img


def lens():
    """The telescope's lens, end on: a dark rim, blue glass deeper in the middle, a glint."""
    rows = ["kkkkkkkk", "kkgwwgkk", "kgwggGgk", "kgggGGgk", "kggGGGgk", "kgGGGGgk", "kkgGGgkk", "kkkkkkkk"]
    return grid(rows, {"k": "2e2e3a", "g": "6f8fa8", "w": "e6f2f8", "G": "4a6680"})


def buoy():
    """A buoy turned on its axis (rows from its crown down to under the water): red, a lit shoulder, a
    white band, darker red low down."""
    rows = ["R", "r", "r", "h", "r", "r", "W", "W", "W", "w", "r", "r", "r", "R", "R", "R"]
    pal = {"R": "a8302c", "r": "e04a3c", "h": "f07a62", "W": "f2eee2", "w": "c8c2b2"}
    img = Image.new("RGBA", (16, 16))
    for y, c in enumerate(rows):
        for x in range(16):
            img.putpixel((x, y), hexc(pal[c]))
    return img


LANTERN = ["kkkkkkk", "kgGkggk", "kggkggk", "kkkkkkk", "kggkggk", "kggkgGk", "kkkkkkk", "KKKKKKK"]


def lantern_day():
    """A lantern's side: an iron frame round four panes of glass, a glint on two of them."""
    return grid(LANTERN, {"k": "3a3432", "K": "5a5450", "g": "b8c8c4", "G": "eef6f2"})


# (lit, the frame and the cross between the panes glow dimly and the panes brightly: drawn only five or six
# texels across, and foreshortened from above, a black frame and cross round four lit dots read as a dark box
# with orange dots; the box's own outline is its frame)
LANTERN_GLOW = ["mmmmmmm", "mggmggm", "mgwmwgm", "mmmmmmm", "mgwmwgm", "mggmggm", "mmmmmmm", "kkkkkkk"]


def lantern_night():
    """How bright each texel of a lantern's side glows when lit: the panes brightest, the cross dim, the frame dark."""
    return grid(LANTERN_GLOW, {"k": "000000", "m": "9a9a9a", "g": "e4e4e4", "w": "ffffff"})


def lily(rng):
    """A lily pad seen from above: leaf green with lit veins and darker flecks."""
    img = flat(16, 16, "5f9c57")
    scatter(img, ["l.", ".l"], {"l": hexc("78b462")}, 6, rng)
    scatter(img, ["d"], {"d": hexc("4b7f4e")}, 9, rng)
    return img


# ---- the effects sheet: frames in rows (each frame's size in art.ts FX) ----
WISP = [
    ["...o....", "...mo...", "..omlo..", "..mllo..", ".omlwlo.", ".mlwwlm.", ".mlwwlm.", ".omllmo.", "..ommo..", "...oo..."],
    ["....o...", "...om...", "..olmo..", "..ollm..", ".olwlmo.", ".mlwwlm.", ".mlwwlm.", ".omllmo.", "..ommo..", "...oo..."],
    ["........", "...oo...", "..omlo..", "..mllmo.", ".omlwlo.", ".mlwwlm.", ".mlwwlm.", ".omllmo.", "..ommo..", "...oo..."],
    ["...o....", "..om....", "..mlo...", "..mllo..", ".omlwlo.", ".mlwwlm.", ".mlwwlm.", ".omllmo.", "..ommo..", "...oo..."],
]
WISP_PAL = {"o": "2f7a74", "m": "6fd2b4", "l": "bdf4dc", "w": "ffffff"}
FLY = [
    [".....", "..h..", ".hYh.", "..h..", "....."],
    [".....", ".....", "..y..", ".....", "....."],
    [".....", ".....", ".....", ".....", "....."],
]
FLY_PAL = {"Y": "fff27a", "h": "b6d660", "y": "d6e070"}
SPARK = [
    ["..w..", "..w..", "wwWww", "..w..", "..w.."],
    [".....", "..w..", ".wWw.", "..w..", "....."],
    [".....", ".....", "..W..", ".....", "....."],
]
SPARK_PAL = {"W": "ffffff", "w": "dcecf8"}
BANG = [".kkkk.", "kyyyyk", "kylyyk", "kylyyk", "kyyyyk", "kyyyyk", ".kyyk.", ".kyyk.", "..kk..", ".kkkk.", "kyyyyk", "kyyyyk", ".kkkk."]
BANG_PAL = {"k": "2a1c10", "y": "ffcf48", "l": "fff0a0"}


# Night glows, drawn by hand: a scatter of light round the shape, thick beside it and thinning out, more
# below than above (light spills down), in two tones, the far one deeper. The middle is left clear: the
# wisp shows through it.
WISP_GLOW = [
    "......b.....",
    "....a...b...",
    "...b.....a..",
    "..a.......b.",
    ".b.a.....a..",
    "..a.......b.",
    "a.a......a..",
    ".a.......a.b",
    "b.a.......a.",
    "..a......a.b",
    ".b.a....a...",
    "...a..a..b..",
    "..b..a.a....",
    "......b.....",
]
def fx_sheet():
    img = Image.new("RGBA", (64, 32), (0, 0, 0, 0))
    rows = [(WISP, WISP_PAL, 0), (FLY, FLY_PAL, 10), (SPARK, SPARK_PAL, 15)]
    for frames, pal, y in rows:
        for i, f in enumerate(frames):
            img.paste(grid(f, pal, len(f[0]), len(f)), (i * len(f[0]), y))
    img.paste(grid(BANG, BANG_PAL), (40, 10))
    # night glow round a wisp (a lantern has none: its lit glass and its pool of light are enough)
    img.paste(grid(WISP_GLOW, {"a": "9de8cc", "b": "4fae98"}), (46, 10))
    return img


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--tinytown", required=True)
    ap.add_argument("--limezu", required=True)
    a = ap.parse_args()
    rng = random.Random(1616)
    tile = tinytown(a.tinytown)
    walls, floors = limezu(a.limezu)
    atlas = Image.new("RGBA", (256, 128), (0, 0, 0, 0))
    slots = [
        ("grass", grass(rng), (0, 0)),
        ("dirt", dirt(rng, "b99e86", "b18a74", "d0be9c", "a17f6c"), (64, 0)),
        ("sand", dirt(rng, "e0d0b2", "d0be9c", "eee1b7", "b99e86"), (96, 0)),
        ("rock", rock(rng), (64, 32)),
        ("leaves", leaves(rng), (96, 32)),
        ("roof", roof(), (0, 64)),
        ("stone", stone(tile), (36, 64)),
        ("planks", planks(floors), (68, 64)),
        ("brick", brick(walls), (0, 96)),
        ("boards", boards(walls), (48, 96)),
        ("needles", needles(rng), (128, 0)),
        ("canvas", canvas(rng), (160, 0)),
        ("hull", hull(), (192, 0)),
        ("deck", deck(), (160, 16)),
        ("metal", metal(), (224, 0)),
        ("smooth", smooth_stone(rng), (240, 0)),
        ("brass", brass(), (224, 16)),
        ("glassDay", glass_day(), (128, 32)),
        ("glassNight", glass_night(), (152, 32)),
        ("lily", lily(rng), (240, 16)),
        ("dial", dial(), (120, 64)),
        ("scope", scope_tube(), (140, 64)),
        ("pedestal", pedestal(rng), (156, 64)),
        ("buoy", buoy(), (180, 64)),
        ("mailSide", mail_side(), (196, 64)),
        ("signFront", sign_front(), (220, 64)),
        ("mailFront", mail_front(), (236, 64)),
        ("lens", lens(), (244, 64)),
        ("lanternDay", lantern_day(), (156, 80)),
        ("lanternNight", lantern_night(), (164, 80)),
    ]
    for name, img, (x, y) in slots:
        atlas.paste(img, (x, y))
        print("%-7s [%d, %d, %d, %d]" % (name, x, y, img.width, img.height))
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    atlas.save(OUT, optimize=True)
    print("wrote", os.path.normpath(OUT), os.path.getsize(OUT), "bytes")
    fx_sheet().save(FX_OUT, optimize=True)
    print("wrote", os.path.normpath(FX_OUT), os.path.getsize(FX_OUT), "bytes")


if __name__ == "__main__":
    main()
