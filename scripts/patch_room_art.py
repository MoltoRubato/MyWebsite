"""Small hand repairs to the game room and gym art (public/assets/rooms), so the 3D
rebuild in src/view3d/roomdefs.ts has the pixels it needs. Safe to run again: every
patch sets fixed pixels. Art pixels are 2x2 room px; coordinates below are room px.

- gym treadmill: the props layer left the handrails and posts out on the row the
  wall's base line runs through (the base drew them there), and the inner rail ran
  dotted and broke off above the posts. In 3D each of those gaps was a hole. The
  base layer gets the same pixels, so the 2D picture shows the mended rails too.
- gym ball: the blue gym ball by the front wall sat on the wall's edge (its round side
  ran out over the edge in 3D). It is moved 4 art pixels back from the wall, in the
  props layer and in the base (which draws it too); the floor under its old place is
  filled from the floor 32 px over (the floor's tiles repeat every 32 px).
- game room: the red button stands on a small plinth by the short wall at the door.
  The plinth is derived from LimeZu Modern Interiors' wooden museum display stand
  (Theme Sorter singles, Museum 67), cut down to 8 x 18 art pixels in its own palette
  (the game room's chairs use the same woods). Its shadow is a thin band at its foot on the left,
  as the cue rack's is: a tall wedge of shadow beside it read as a grey panel.
- the red button itself (public/assets/props/redbutton.png, drawn by game.ts in 2D and worn by
  actors.ts RedButton in 3D): a dome in a dark socket, derived from LimeZu Modern Interiors'
  red cushion button (Theme Sorter singles, Basement 108): its four reds and two inks, cut down
  from 12 x 8 to 6 x 5 art pixels. Two 8 x 8 frames side by side: up, and pressed (the dome a
  pixel lower and shorter).
- lounge front door: the floor inside the doorway was drawn up to a fifth brighter, as if daylight came
  in, and the gap in the wall below it held a pale stone step. Both read as light through the door, at
  night too. The lit wood goes back to the floor's own colours (each lit colour is a floor colour times
  one of two tints, BRIGHT) and the step becomes the floor (it repeats every PERIOD px). The mat stays.

Usage: python scripts/patch_room_art.py
"""
from pathlib import Path

from PIL import Image

ROOMS = Path(__file__).resolve().parent.parent / "public" / "assets" / "rooms"

# --- gym treadmill ---------------------------------------------------------
DARK, RAIL = (0x3A, 0x3A, 0x50, 255), (0x56, 0x59, 0x72, 255)
# (x, y, colour) of the left side's art pixels; the right side is its mirror about x = 448
TREAD = [
    (428, 126, DARK),  # outer rail, on the wall's base line
    (436, 126, DARK),  # post
    (434, 126, RAIL),  # inner rail down the post
    (434, 130, RAIL),
    (434, 134, RAIL),
    (432, 120, RAIL),  # inner rail: from its bend back in to the post
    (434, 122, RAIL),
]

# --- gym ball --------------------------------------------------------------
BALL = (318, 288, 36, 34)  # x, y, w, h of the blue ball's art, before it is moved
BALL_UP = 8  # px
PERIOD = 32

# --- the red button --------------------------------------------------------
BTN = {
    "a": (0x46, 0x46, 0x5E),
    "b": (0xFF, 0x85, 0x75),
    "c": (0xE6, 0x3F, 0x38),
    "d": (0xD9, 0x32, 0x32),
    "e": (0x3A, 0x3A, 0x50),
    "f": (0xA8, 0x2B, 0x52),
}
BTN_UP = ["........", "........", "........", "..aaaa..", ".abccda.", ".acddda.", ".effffe.", "..eeee.."]
BTN_DOWN = ["........", "........", "........", "........", "..aaaa..", ".abccda.", ".effffe.", "..eeee.."]

# --- game room plinth ------------------------------------------------------
PAL = {
    "o": (0x3A, 0x3A, 0x50),
    "K": (0x6B, 0x50, 0x52),
    "N": (0x91, 0x66, 0x62),
    "O": (0xB9, 0x9E, 0x86),
    "P": (0xB1, 0x8A, 0x74),
    "Q": (0xD0, 0xBE, 0x9C),
    "R": (0xE0, 0xD0, 0xB2),
    "L": (0xEE, 0xE1, 0xB7),
}
# x 560..576, rows 410..446: its top (6 art rows), then its front (12): the lip under the
# top, a raised panel, two mouldings and the plinth's foot
PLINTH = [
    "oooooooo",
    "oLLLLLLo",
    "oLLLLLLo",
    "oLLLLLLo",
    "oLLLLLLo",
    "KLLLLLLK",
    "oNNKNKKo",
    "oOOOOOOo",
    "oKPPPPKo",
    "oNQRRQNo",
    "oPQRRQPo",
    "oOQRRQOo",
    "oOQQQQOo",
    "oKKKKKKo",
    "oPPPPPPo",
    "oKKKKKKo",
    "oPPPPPPo",
    "KooooooK",
]
PLINTH_AT = (560, 410)
SHADOW = (0xA7, 0x97, 0x96, 255)
# the floor's drop shadow: (column, first row) of each art column, down to the plinth's foot
SHADOW_COLS = [(556, 442), (558, 438)]
# where an earlier, taller shadow lay: floor again (the floor repeats every PERIOD px)
OLD_SHADOW = (552, 428, 8, 18)
FOOT = 446


# --- lounge front door ------------------------------------------------------
# room px, end exclusive. The doorway's floor runs x 416..480. Its light fades in over BAND_ROWS and its
# two outer columns each side (BRIGHT[0]); inside them, DOOR_ROWS are brighter still (BRIGHT[1]).
DOOR_X = (416, 480)
BAND_ROWS = (356, 364)
DOOR_ROWS = (364, 428)
DOOR_STEP_ROWS = (428, 448)  # the gap in the wall under the doorway
DOOR_CLEAN_ROWS = (300, 356)  # unlit floor above, for its colours and the step's pixels
BRIGHT = ((1.101, 1.097, 1.043), (1.203, 1.192, 1.089))  # per channel, fitted: every lit colour is within 4 of one
# the mat's own colours, which the light never touched
MAT = {(90, 88, 103), (177, 186, 115), (110, 125, 97)}
# the plank lines' two darks in the brighter light land close together, so they are paired by hand
DARK_LINES = {(156, 97, 73): (128, 78, 66), (156, 104, 73): (128, 84, 66)}


def unbright_door(im: Image.Image) -> None:
    """The lounge doorway's floor in the floor's own colours, and the step under it floor too."""
    px = im.load()
    x0, x1 = DOOR_X
    floor = {px[x, y][:3] for x in range(x0, x1) for y in range(*DOOR_CLEAN_ROWS)}
    back: dict[tuple, tuple] = {}

    def unlit(x: int, y: int, level: int) -> None:
        c = px[x, y]
        k = c[:3]
        if k in floor or k in MAT:
            return  # unlit already (a second run), or the mat
        key = (k, level)
        if key not in back:
            t = BRIGHT[level]
            hand = DARK_LINES.get(k) if level == 1 else None
            back[key] = hand or min(floor, key=lambda n: sum((k[i] - t[i] * n[i]) ** 2 for i in range(3)))
        px[x, y] = back[key] + (c[3],)

    for y in range(*BAND_ROWS):
        for x in range(x0, x1):
            unlit(x, y, 0)
    for y in range(*DOOR_ROWS):
        for x in range(x0, x1):
            unlit(x, y, 0 if x < x0 + 2 or x >= x1 - 2 else 1)
    for y in range(*DOOR_STEP_ROWS):
        for x in range(x0, x1):
            px[x, y] = px[x, y - 4 * PERIOD]


def put(im: Image.Image, x: int, y: int, c: tuple) -> None:
    for dy in range(2):
        for dx in range(2):
            im.putpixel((x + dx, y + dy), c)


def move_ball(props: Image.Image, base: Image.Image) -> None:
    """Move the blue ball BALL_UP px back from the front wall (once: its old bottom row tells)."""
    x0, y0, w, h = BALL
    if props.getpixel((x0 + w // 2, y0 + h - 4))[3] == 0:
        return  # already moved
    ball = props.crop((x0, y0, x0 + w, y0 + h))
    clear = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    props.paste(clear, (x0, y0))
    props.paste(ball, (x0, y0 - BALL_UP))
    # the base: floor where the ball was, then the ball where it is now
    for y in range(y0 - BALL_UP, y0 + h):
        for x in range(x0, x0 + w):
            sx = x - PERIOD if x - PERIOD < x0 else x + PERIOD
            base.putpixel((x, y), base.getpixel((sx, y)))
    base.alpha_composite(props.crop((x0, y0 - BALL_UP, x0 + w, y0 + h)), (x0, y0 - BALL_UP))


def main() -> None:
    props = Image.open(ROOMS / "gym_props.png").convert("RGBA")
    base = Image.open(ROOMS / "gym_base.png").convert("RGBA")
    for im in (props, base):
        for x, y, c in TREAD:
            put(im, x, y, c)
            put(im, 896 - x - 2, y, c)
    move_ball(props, base)
    props.save(ROOMS / "gym_props.png", optimize=True)
    base.save(ROOMS / "gym_base.png", optimize=True)

    sheet = Image.new("RGBA", (32, 16), (0, 0, 0, 0))
    for f, frame in enumerate((BTN_UP, BTN_DOWN)):
        for j, row in enumerate(frame):
            for i, k in enumerate(row):
                if k != ".":
                    put(sheet, 16 * f + 2 * i, 2 * j, BTN[k] + (255,))
    sheet.save(ROOMS.parent / "props" / "redbutton.png", optimize=True)

    props = ROOMS / "Game_props.png"
    im = Image.open(props).convert("RGBA")
    x0, y0 = PLINTH_AT
    for j, row in enumerate(PLINTH):
        for i, k in enumerate(row):
            put(im, x0 + 2 * i, y0 + 2 * j, PAL[k] + (255,))
    im.save(props, optimize=True)

    base = ROOMS / "Game_base.png"
    im = Image.open(base).convert("RGBA")
    ox, oy, ow, oh = OLD_SHADOW
    for y in range(oy, oy + oh):
        for x in range(ox, ox + ow):
            im.putpixel((x, y), im.getpixel((x, y - PERIOD)))
    for x, top in SHADOW_COLS:
        for y in range(top, FOOT, 2):
            put(im, x, y, SHADOW)
    im.save(base, optimize=True)

    base = ROOMS / "LoungeRoom_base.png"
    im = Image.open(base).convert("RGBA")
    unbright_door(im)
    im.save(base, optimize=True)


if __name__ == "__main__":
    main()
