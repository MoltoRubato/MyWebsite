#!/usr/bin/env python3
"""Build the pool table's pixel art (src/activities/pool-table.ts draws it).

    python scripts/build_pool_art.py [preview.png]

Needs Pillow. Everything is drawn here, on one art grid, in the colours the
site already has: the poker table's felt (public/assets/poker/table.png), the
steel frame and bright corner plates of the pool table in the Game Room
(public/assets/rooms/Game_props.png), the cue rack beside it, and the UI kit.
Light comes from the top left, as on the poker table. No pixel is blended:
a shadow is a flat darker shape.

One art pixel is 1 / SCALE of a table unit of the game (pool.ts works in a
684 x 372 table with balls 20 across), so a ball is 12 art pixels across. The
numbers under GEOMETRY are repeated in pool-table.ts and must stay the same.

Written to public/assets/pool:

  table.png       the table, long side across (388 x 200)
  table-tall.png  the same table for an upright phone, long side up (200 x 388)
  balls.png       16 columns of 12 x 12 (cue ball, 1-7 solid, 8, 9-15 striped);
                  row 0 is the ball, rows 1-3 are it dropping into a pocket
  fx.png          the flat ball shadow, the ghost ball, the ball-in-hand ring
                  and the two rings that mark a pocket (corner, side)
  cue.png         the cue as a strip, tip at the left: the game turns it to any
                  angle one pixel column at a time
  tray.png        the return tray under the table, and its hood
"""
import os
import sys
import site

sys.path.append(site.getusersitepackages())
from PIL import Image  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "public", "assets", "pool")
PREVIEW = sys.argv[1] if len(sys.argv) > 1 else None

# ---------------------------------------------------------------- GEOMETRY
RAIL = 15            # outline 1, steel 8, seam 1, cushion 5
FELT_L, FELT_S = 358, 170   # the cloth between the cushion noses: long side, short side
MOUTH_C, MOUTH_S = 14, 12   # from a corner / from the middle to where a cushion nose starts
HOLE_C, HOLE_S = 20, 18     # pocket holes across: corner, side
HOLE_C_AT = 13       # a corner hole's centre, from the table's outer edges
HOLE_S_AT = 12       # a side hole's centre, from the outer edge of its rail
PLATE_C, PLATE_S = 27, 17   # how far a corner plate runs along a rail / half of a side plate
BALL = 12
TRAY_W, TRAY_H, HOOD_W = 196, 16, 14
CUE_LEN = 104

# ---------------------------------------------------------------- COLOURS
INK = "#3a3a50"                      # the outline of the room art and the kit
FELT, WEAVE, FLECK = "#3b8a62", "#348059", "#45966d"   # the poker felt
GREEN_D, GREEN_DD = "#2e7353", "#26634a"               # its two darker greens
STEEL_HI, STEEL, STEEL_LO = "#a2a6be", "#8b8bab", "#6c6e85"   # the room table's frame
PLATE_HI, PLATE, PLATE_LO = "#d4dee6", "#b9c3d5", "#9da3b7"   # its corner plates
PIT, PIT_LIT = "#10131c", "#252434"  # a pocket: the dark, and the wall the light reaches
WHITE, WHITE_LO = "#f8f8f8", "#cac3d5"
CREAM = "#f4ead2"
GOLD, GOLD_HI = "#e7a33e", "#ffe2a0"
SHADOW = "#10131c"

# the seven colours: a solid and its stripe share one
BALL_COLOURS = {1: "#f6c12e", 2: "#2f6fd6", 3: "#d5392c", 4: "#7a48b8", 5: "#ee7d2d", 6: "#73cd4b", 7: "#8c3440"}
EIGHT, EIGHT_LO, EIGHT_HI = "#2b2b3b", "#1d1d2a", "#8b8bab"


def rgb(h):
    return (int(h[1:3], 16), int(h[3:5], 16), int(h[5:7], 16), 255)


def mix(a, b, t):
    pa, pb = rgb(a), rgb(b)
    return "#%02x%02x%02x" % tuple(round(pa[i] + (pb[i] - pa[i]) * t) for i in range(3))


class Art:
    def __init__(self, w, h):
        self.w, self.h = w, h
        self.im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        self.p = self.im.load()

    def px(self, x, y, c):
        if 0 <= x < self.w and 0 <= y < self.h:
            self.p[x, y] = rgb(c) if c else (0, 0, 0, 0)

    def rect(self, x0, y0, x1, y1, c):
        for y in range(y0, y1 + 1):
            for x in range(x0, x1 + 1):
                self.px(x, y, c)

    def paste(self, other, x, y):
        self.im.alpha_composite(other.im if isinstance(other, Art) else other, (x, y))


def disc(d):
    """The pixels of a disc d across (d even), as (x, y) in a d x d box."""
    c, r2 = (d - 1) / 2, (d / 2) ** 2 - (1 if d == 10 else 0)
    return {(x, y) for y in range(d) for x in range(d) if (x - c) ** 2 + (y - c) ** 2 <= r2}


def edge(mask):
    return {(x, y) for (x, y) in mask if any(n not in mask for n in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)))}


# ---------------------------------------------------------------- TABLE
def felt_at(x, y):
    """The poker felt's weave: short darker dashes in a brick bond, and a rare light fleck."""
    if (x % 16, y % 16) in ((10, 5), (2, 13)):
        return FLECK
    if y % 4 == 0 and x % 8 in (0, 1):
        return WEAVE
    if y % 4 == 2 and x % 8 in (4, 5):
        return WEAVE
    return FELT


def build_table(tall):
    """The table seen from straight above. tall: the long side runs up the picture."""
    W = FELT_S + 2 * RAIL if tall else FELT_L + 2 * RAIL
    H = FELT_L + 2 * RAIL if tall else FELT_S + 2 * RAIL
    a = Art(W, H)
    long_sides = ("left", "right") if tall else ("top", "bottom")
    mid = RAIL + FELT_L // 2          # along a long side: the seam between the two middle pixels

    def at(side, along, depth):
        """A pixel named by its side, its place along that side and its depth from the outer edge."""
        if side == "top":
            return along, depth
        if side == "bottom":
            return along, H - 1 - depth
        if side == "left":
            return depth, along
        return W - 1 - depth, along

    def length(side):
        return W if side in ("top", "bottom") else H

    lit = ("top", "left")             # these sides face the light with their outer edge

    # the cloth, to the seam all round (the pocket throats are cloth too)
    for y in range(RAIL - 5, H - RAIL + 5):
        for x in range(RAIL - 5, W - RAIL + 5):
            a.px(x, y, felt_at(x, y))

    # printed marks: the head string with its spot, and the foot spot
    head = RAIL + round(FELT_L * 0.24)      # 101: where the cue ball starts
    foot = RAIL + round(FELT_L * 0.66)      # 251: where the rack's front ball sits
    half = RAIL + FELT_S // 2

    def mark(long_at, short_at, c):
        """A pixel given along the table's long side and across it, in either picture."""
        if tall:
            a.px(short_at, H - 1 - long_at, c)
        else:
            a.px(long_at, short_at, c)

    for s in range(RAIL + 3, RAIL + FELT_S - 3):
        mark(head, s, FLECK)
    for dl in (-1, 0):
        for ds in (-1, 0):
            mark(head + dl, half + ds, GREEN_DD)
            mark(foot + dl, half + ds, GREEN_DD)

    # cushions: where each nose runs, by side
    def spans(side):
        n = length(side)
        if side in long_sides:
            return [(RAIL + MOUTH_C, mid - MOUTH_S - 1), (mid + MOUTH_S, n - 1 - RAIL - MOUTH_C)]
        return [(RAIL + MOUTH_C, n - 1 - RAIL - MOUTH_C)]

    # the flat shadow the two lit-side cushions throw on the cloth
    for side in lit:
        for (s0, s1) in spans(side):
            for i in (0, 1):
                for al in range(s0 + 1 + i, s1 + 2 + i):
                    a.px(*at(side, al, RAIL + i), WEAVE)

    for side in ("top", "bottom", "left", "right"):
        for (s0, s1) in spans(side):
            for depth in range(RAIL - 5, RAIL):
                back = RAIL - 1 - depth          # each row nearer the rail reaches 1px further into the pocket
                # a darker band of cloth: its nose is in shade on the lit sides, and catches the light on the others
                c = GREEN_D if depth < RAIL - 1 else GREEN_DD if side in lit else FLECK
                for al in range(s0 - back, s1 + back + 1):
                    a.px(*at(side, al, depth), c)

    # the frame: outline, steel, and the seam against the cushions
    def tone(x, y, hi, mid_c, lo):
        dt, db, dl, dr = y, H - 1 - y, x, W - 1 - x
        if db in (1, 2) or dr in (1, 2):
            return lo
        if dt == 1 or dl == 1:
            return hi
        if (dt <= 8 and dt >= 7) or (dl <= 8 and dl >= 7):
            return lo
        if db == 8 or dr == 8:
            return hi
        return mid_c

    def plate_at(x, y):
        """Is this frame pixel under a bright plate (a corner, or a side pocket)?"""
        ax, ay = min(x, W - 1 - x), min(y, H - 1 - y)
        if ax < PLATE_C and ay < PLATE_C:
            return True
        al = y if tall else x
        return (ax if tall else ay) < RAIL - 5 and mid - PLATE_S <= al < mid + PLATE_S

    def plate_end(x, y):
        ax, ay = min(x, W - 1 - x), min(y, H - 1 - y)
        if (ax == PLATE_C and ay < RAIL - 6) or (ay == PLATE_C and ax < RAIL - 6):
            return True
        al = y if tall else x
        return (ax if tall else ay) < RAIL - 6 and al in (mid - PLATE_S - 1, mid + PLATE_S)

    for y in range(H):
        for x in range(W):
            d = min(x, y, W - 1 - x, H - 1 - y)
            if d == 0 or d == RAIL - 6 or plate_end(x, y):
                a.px(x, y, INK)
            elif d < RAIL - 6:
                a.px(x, y, tone(x, y, PLATE_HI, PLATE, PLATE_LO) if plate_at(x, y) else tone(x, y, STEEL_HI, STEEL, STEEL_LO))

    # sights: two-pixel studs at the eighths of a long rail and the quarters of a short one
    for side in ("top", "bottom", "left", "right"):
        n = length(side)
        marks = [FELT_L * i / 8 for i in (1, 2, 3)] if side in long_sides else [FELT_S / 4, FELT_S / 2]
        for m in marks:
            first = RAIL + int(m) - 1              # mirrored about the middle seam, where the two meet as one stud
            for al in {first, first + 1, n - 1 - first, n - 2 - first}:
                for depth in (4, 5):
                    a.px(*at(side, al, depth), PLATE_HI)

    # pockets: a dark hole with an outline, lit on the wall away from the light
    def hole(cx, cy, d):
        m = disc(d)
        rim = edge(m)
        o = d // 2
        for (x, y) in m:
            if (x, y) in rim:
                c = INK
            elif (x - (o - 2.5)) ** 2 + (y - (o - 2.5)) ** 2 > (o - 2.2) ** 2:
                c = PIT_LIT
            else:
                c = PIT
            a.px(cx - o + x, cy - o + y, c)

    for cx in (HOLE_C_AT, W - HOLE_C_AT):
        for cy in (HOLE_C_AT, H - HOLE_C_AT):
            hole(cx, cy, HOLE_C)
    for side in long_sides:
        x, y = at(side, mid, HOLE_S_AT)
        # at() names a pixel; the hole's centre is the corner that pixel shares with the middle seam
        if side == "bottom":
            y += 1
        if side == "right":
            x += 1
        hole(x, y, HOLE_S)

    # nipped outer corners
    for (x, y) in ((0, 0), (W - 1, 0), (0, H - 1), (W - 1, H - 1)):
        a.px(x, y, None)
    for (x, y) in ((1, 1), (W - 2, 1), (1, H - 2), (W - 2, H - 2)):
        a.px(x, y, INK)
    return a


# ---------------------------------------------------------------- BALLS
def ball(i, d=BALL, dark=0.0):
    """Ball i, d across. dark > 0: on its way down a pocket."""
    a = Art(BALL, BALL)
    m = disc(d)
    rim = edge(m)
    o = (BALL - d) // 2
    c = (d - 1) / 2

    def t(col):
        return mix(col, PIT, dark) if dark else col

    stripe = i > 8
    base = WHITE if i == 0 else EIGHT if i == 8 else BALL_COLOURS[i - 8 if stripe else i]
    lo = WHITE_LO if i == 0 else EIGHT_LO if i == 8 else mix(base, INK, 0.38)
    hi = EIGHT_HI if i == 8 else mix(base, "#ffffff", 0.6)
    band = d * 0.19          # half the stripe's width
    for (x, y) in m:
        if (x, y) in rim:
            col = INK
        else:
            shaded = (x - (c - 1.2)) ** 2 + (y - (c - 1.2)) ** 2 > (d / 2 - 1.42) ** 2
            if stripe and abs(y - c) > band:
                col = WHITE_LO if shaded else WHITE
            else:
                col = lo if shaded else base
        a.px(o + x, o + y, t(col))
    if d == BALL:
        if i != 0:
            for (x, y) in ((3, 3), (4, 3), (3, 4)):
                a.px(x, y, WHITE if stripe else hi)
        if i == 8:
            a.rect(5, 5, 6, 6, WHITE)
    elif i == 8 and d >= 8:
        a.rect(BALL // 2 - 1, BALL // 2 - 1, BALL // 2, BALL // 2, t(WHITE_LO))
    return a


def build_balls():
    sheet = Art(BALL * 16, BALL * 4)
    for i in range(16):
        sheet.paste(ball(i), i * BALL, 0)
        for row, (d, dark) in enumerate(((10, 0.22), (8, 0.46), (6, 0.68)), 1):
            sheet.paste(ball(i, d, dark), i * BALL, row * BALL)
    return sheet


# ---------------------------------------------------------------- FX
FX_SHADOW, FX_GHOST, FX_HAND, FX_RING_C, FX_RING_S = (0, 12), (12, 12), (24, 20), (44, 24), (68, 22)   # x, size


def ring(d, colour, dashed=False, thick=1):
    a = Art(d, d)
    m = disc(d)
    band = set()
    cur = m
    for _ in range(thick):
        e = edge(cur)
        band |= e
        cur = cur - e
    c = (d - 1) / 2
    import math
    for (x, y) in band:
        if dashed:
            turn = math.atan2(y - c, x - c) / (2 * math.pi) % 1
            if int(turn * 12 + 0.5) % 2:
                continue
        a.px(x, y, colour)
    return a


def build_fx():
    a = Art(FX_RING_S[0] + FX_RING_S[1], 24)
    for (x, y) in disc(BALL):
        a.px(FX_SHADOW[0] + x, y, SHADOW)
    a.paste(ring(BALL, CREAM), FX_GHOST[0], 0)
    a.paste(ring(FX_HAND[1], CREAM, dashed=True), FX_HAND[0], 0)
    a.paste(ring(FX_RING_C[1], GOLD, thick=2), FX_RING_C[0], 0)
    a.paste(ring(FX_RING_S[1], GOLD, thick=2), FX_RING_S[0], 0)
    return a


# ---------------------------------------------------------------- CUE
# from the tip: (length, rows, light, base, shade). Two rows where the shaft is thin.
CUE_PARTS = [
    (2, 2, None, "#738ca8", "#56708c"),      # chalked tip
    (3, 2, None, WHITE, WHITE_LO),           # ferrule
    (43, 2, None, "#efe3ce", "#cdb894"),     # shaft
    (16, 3, "#efe3ce", "#e0d0b2", "#bda683"),
    (2, 3, GOLD_HI, GOLD, "#b5754d"),        # joint
    (18, 3, "#daa463", "#c78c59", "#a85f46"),  # forearm
    (1, 3, GOLD_HI, GOLD, "#b5754d"),
    (14, 3, "#6c6e85", "#46465e", INK),      # wrap
    (1, 3, GOLD_HI, GOLD, "#b5754d"),
    (3, 3, "#c78c59", "#a85f46", "#8f4f3c"),  # butt
    (1, 3, "#565972", INK, "#252434"),       # bumper
]


def build_cue():
    assert sum(p[0] for p in CUE_PARTS) == CUE_LEN
    a = Art(CUE_LEN, 3)
    x = 0
    for (n, rows, hi, base, lo) in CUE_PARTS:
        for _ in range(n):
            if rows == 3:
                a.px(x, 0, hi)
            a.px(x, 1, base)
            a.px(x, 2, lo)
            x += 1
    return a


# ---------------------------------------------------------------- TRAY
def build_tray():
    """Two rows: the open tray, then the hood that covers a ball as it comes in at the left."""
    a = Art(TRAY_W, TRAY_H * 2)
    w, h = TRAY_W, TRAY_H
    for y in range(h):
        for x in range(w):
            d = min(x, y, w - 1 - x, h - 1 - y)
            if d == 0:
                c = INK
            elif d == 1:
                c = STEEL_LO if (y == h - 2 or x == w - 2) else STEEL_HI if (y == 1 or x == 1) else STEEL
            elif y == 2 or x == 2:
                c = GREEN_DD     # the rim's shadow inside the channel
            else:
                c = GREEN_D      # lined with the cushions' cloth
            a.px(x, y, c)
    for (x, y) in ((0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)):
        a.px(x, y, None)
    for (x, y) in ((1, 1), (w - 2, 1), (1, h - 2), (w - 2, h - 2)):
        a.px(x, y, INK)
    # the hood: a bright plate over the left end, like the table's corners
    for y in range(h):
        for x in range(HOOD_W + 1):
            if x == 0 or y == 0 or y == h - 1 or x == HOOD_W:
                c = INK
            elif y >= h - 3:
                c = PLATE_LO
            elif y == 1 or x == 1:
                c = PLATE_HI
            else:
                c = PLATE
            a.px(x, h + y, c)
    for (x, y) in ((0, 0), (0, h - 1)):
        a.px(x, h + y, None)
    for (x, y) in ((1, 1), (1, h - 2)):
        a.px(x, h + y, INK)
    for y in (6, 9):                    # two grip lines
        a.rect(5, h + y, HOOD_W - 5, h + y, PLATE_LO)
    return a


# ---------------------------------------------------------------- OUTPUT
def main():
    os.makedirs(OUT, exist_ok=True)
    art = {
        "table.png": build_table(False),
        "table-tall.png": build_table(True),
        "balls.png": build_balls(),
        "fx.png": build_fx(),
        "cue.png": build_cue(),
        "tray.png": build_tray(),
    }
    for name, a in art.items():
        a.im.save(os.path.join(OUT, name), optimize=True)
        print(name, a.im.size)
    if PREVIEW:
        preview(art)


def preview(art):
    """The pieces together, 4x, on the screen colour the table sits on."""
    P = 4
    t = art["table.png"].im
    pv = Image.new("RGBA", (t.width + 16, t.height + 16 + TRAY_H + 8 + 60), rgb(INK))
    pv.alpha_composite(t, (8, 8))
    balls, fx = art["balls.png"].im, art["fx.png"].im
    shadow = fx.crop((0, 0, 12, 12))
    shadow.putalpha(shadow.split()[3].point(lambda v: v * 0.3))

    def put(i, x, y, row=0):
        if row == 0:
            pv.alpha_composite(shadow, (x + 1, y + 2))
        pv.alpha_composite(balls.crop((i * 12, row * 12, i * 12 + 12, row * 12 + 12)), (x, y))

    order = [1, 9, 2, 10, 8, 3, 11, 12, 4, 13, 5, 14, 6, 15, 7]
    k = 0
    for row in range(5):
        for j in range(row + 1):
            put(order[k], 8 + 251 - 6 + round(row * 10.6), 8 + 100 - 6 + round((j * 2 - row) * 6.12))
            k += 1
    put(0, 8 + 95, 8 + 94)
    pv.alpha_composite(fx.crop((12, 0, 24, 12)), (8 + 200, 8 + 60))
    pv.alpha_composite(fx.crop((24, 0, 44, 20)), (8 + 60, 8 + 40))
    pv.alpha_composite(fx.crop((44, 0, 68, 24)), (8 + 1, 8 + 1))
    pv.alpha_composite(fx.crop((68, 0, 90, 22)), (8 + 194 - 11, 8 + 1))
    for row in range(1, 4):
        put(3, 8 + 388 - 13 - 6 - 0, 8 + 200 - 13 - 6, row) if row == 2 else None
    ty = 8 + t.height + 4
    tray = art["tray.png"].im
    pv.alpha_composite(tray.crop((0, 0, TRAY_W, TRAY_H)), (8 + 96, ty))
    for n, i in enumerate((3, 11, 6)):
        pv.alpha_composite(balls.crop((i * 12, 0, i * 12 + 12, 12)), (8 + 96 + TRAY_W - 2 - 12 * (n + 1), ty + 2))
    pv.alpha_composite(tray.crop((0, TRAY_H, HOOD_W + 1, TRAY_H * 2)), (8 + 96, ty))
    # every ball and its drop, on cloth
    y0 = ty + TRAY_H + 6
    for y in range(y0, y0 + 52):
        for x in range(8, 8 + 16 * 14 + 2):
            pv.putpixel((x, y), rgb(felt_at(x, y)))
    for i in range(16):
        for row in range(4):
            put(i, 10 + i * 14, y0 + 2 + row * 12, row)
    pv.alpha_composite(art["cue.png"].im, (8 + 16 * 14 + 10, y0 + 6))
    pv.resize((pv.width * P, pv.height * P), Image.NEAREST).save(PREVIEW)
    tall = art["table-tall.png"].im
    tv = Image.new("RGBA", (tall.width + 16, tall.height + 16), rgb(INK))
    tv.alpha_composite(tall, (8, 8))
    tv.resize((tv.width * 3, tv.height * 3), Image.NEAREST).save(PREVIEW.replace(".png", "-tall.png"))


if __name__ == "__main__":
    main()
