# Build the site's UI kit from LimeZu "Modern User Interface" (Style 1, 32x32 sheet).
#
#   python scripts/build_ui_kit.py <Modern_UI_Style_1_32x32.png> public/assets/ui/kit [preview.png]
#
# The 32x32 sheet is the 16px art doubled, so it is halved first and every piece
# is cut at its native size, then written back out at exactly 2x (one art pixel =
# 2 CSS px). Only the pieces the site draws are written: the sheet itself never
# goes into the project (the pack's licence forbids redistributing it).
#
# Output:
#   <name>.png   one small image per 9-slice frame (border-image needs its own file)
#   fills.png    a 1-art-pixel-wide strip of meter fills, tiled with repeat-x
#   atlas.png    fixed-size sprites: the glyph grid (3 tints) and a few extras
import sys, site, os, json
sys.path.append(site.getusersitepackages())
from PIL import Image

SRC, OUT = sys.argv[1], sys.argv[2]
PREVIEW = sys.argv[3] if len(sys.argv) > 3 else None
SCALE = 2
os.makedirs(OUT, exist_ok=True)

sheet = Image.open(SRC).convert("RGBA")
N = sheet.resize((sheet.width // 2, sheet.height // 2), Image.NEAREST)  # native 16px art


def rgb(h, a=255):
    h = h.lstrip("#")
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), a)


def crop(x, y, w, h):
    return N.crop((x, y, x + w, y + h))


def recolor(im, mapping):
    """Swap exact colours (hex -> hex). Anything not listed is kept."""
    m = {rgb(k)[:3]: rgb(v)[:3] for k, v in mapping.items()}
    out = im.copy()
    px = out.load()
    for y in range(out.height):
        for x in range(out.width):
            r, g, b, a = px[x, y]
            if a and (r, g, b) in m:
                px[x, y] = (*m[(r, g, b)], a)
    return out


def ramp(im, tones):
    """Re-ink a sprite: its colours, darkest to lightest, spread over `tones`."""
    cols = sorted({p[:3] for p in im.getdata() if p[3]}, key=lambda c: c[0] * 3 + c[1] * 6 + c[2])
    out = im.copy()
    px = out.load()
    idx = {c: rgb(tones[min(len(tones) - 1, i * len(tones) // len(cols))])[:3] for i, c in enumerate(cols)}
    for y in range(out.height):
        for x in range(out.width):
            r, g, b, a = px[x, y]
            if a:
                px[x, y] = (*idx[(r, g, b)], a)
    return out


def shadow(im, dy, color=(10, 12, 20, 118)):
    """A hard drop shadow under the piece: its own silhouette, dy art pixels lower.

    Only the part that falls below the piece is kept. Where the piece is wider
    higher up than lower down (corner posts, knobs) the shifted silhouette would
    also leave a few half-transparent pixels hanging beside it: those are dropped,
    because on a pale background they read as dirt and a tiled edge repeats them.
    """
    out = Image.new("RGBA", (im.width, im.height + dy), (0, 0, 0, 0))
    src = im.load()
    px = out.load()
    for x in range(im.width):
        solid = [y for y in range(im.height) if src[x, y][3]]
        if not solid:
            continue
        for y in range(solid[-1] + 1, out.height):
            if src[x, y - dy][3] if 0 <= y - dy < im.height else False:
                px[x, y] = color
    out.alpha_composite(im, (0, 0))
    return out


def clear(im, *points):
    """Make pixels transparent (stray pixels that sit outside a piece's outline)."""
    for p in points:
        im.putpixel(p, (0, 0, 0, 0))
    return im


def flat_edges(im, t, r, b, l, sides="tblr"):
    """Even out the stretched part of each 9-slice edge.

    A border-image stretches (or tiles) the strip between two corners. If that
    strip is not the same along its length, a highlight or a grain mark gets
    longer with the element and its ends land off the pixel grid. Each line of
    the strip is set to its most common colour, so the detail that is left
    lives in the corners, which are always drawn 1:1.
    """
    out = im.copy()
    px = out.load()
    w, h = im.size

    def mode(vals):
        return max(sorted(set(vals)), key=vals.count)

    if "l" in sides or "r" in sides:
        cols = (list(range(0, l)) if "l" in sides else []) + (list(range(w - r, w)) if "r" in sides else [])
        for x in cols:
            m = mode([px[x, y] for y in range(t, h - b)])
            for y in range(t, h - b):
                px[x, y] = m
    if "t" in sides or "b" in sides:
        rows = (list(range(0, t)) if "t" in sides else []) + (list(range(h - b, h)) if "b" in sides else [])
        for y in rows:
            m = mode([px[x, y] for x in range(l, w - r)])
            for x in range(l, w - r):
                px[x, y] = m
    return out


def hstack(*ims):
    out = Image.new("RGBA", (sum(i.width for i in ims), max(i.height for i in ims)), (0, 0, 0, 0))
    x = 0
    for i in ims:
        out.paste(i, (x, 0))
        x += i.width
    return out


manifest = {"scale": SCALE, "frames": {}, "atlas": {}}
written = []
warnings = []


def check9(name, im, t, r, b, l, tiled=""):
    """A 9-slice only stretches cleanly if each edge is the same along its length.

    `tiled` names the sides ("lr", "tb") whose strip is tiled on purpose.
    A frame sliced on one axis only (t = b = 0 or l = r = 0) is a bar: its
    middle only has to be the same along the axis it stretches on.
    """
    src = im.load()
    px = lambda x, y: src[x, y] if src[x, y][3] else None
    w, h = im.size
    if "t" not in tiled and (l or r):
        for y in list(range(0, t)) + list(range(h - b, h)):
            if len({px(x, y) for x in range(l, w - r)}) > 1:
                warnings.append(f"{name}: row {y} varies along the horizontal edge")
    if "l" not in tiled and (t or b):
        for x in list(range(0, l)) + list(range(w - r, w)):
            if len({px(x, y) for y in range(t, h - b)}) > 1:
                warnings.append(f"{name}: column {x} varies along the vertical edge")
    if not (t or b):  # horizontal bar: every row of the middle is one colour
        if any(len({px(x, y) for x in range(l, w - r)}) > 1 for y in range(h)):
            warnings.append(f"{name}: the middle varies along its length")
    elif not (l or r):  # vertical bar
        if any(len({px(x, y) for y in range(t, h - b)}) > 1 for x in range(w)):
            warnings.append(f"{name}: the middle varies along its length")
    elif len({px(x, y) for x in range(l, w - r) for y in range(t, h - b)}) > 1:
        warnings.append(f"{name}: centre is not one flat colour")


def check_alpha(name, im):
    """Kit pixels are either solid or part of a flat 118-alpha drop shadow: no fringes."""
    odd = {p[3] for p in im.getdata()} - {0, 118, 255}
    if odd:
        warnings.append(f"{name}: half-transparent fringe pixels (alpha {sorted(odd)})")


def save(im, name, slices=None, note="", tiled=""):
    big = im.resize((im.width * SCALE, im.height * SCALE), Image.NEAREST)
    big.save(os.path.join(OUT, name + ".png"), optimize=True)
    written.append((name, big))
    check_alpha(name, im)
    if slices:
        check9(name, im, *slices, tiled=tiled)
        manifest["frames"][name] = {"size": [big.width, big.height], "slice_px": [s * SCALE for s in slices], "note": note}


# ------------------------------------------------------------------ palette
OUTLINE, DARK, MID = "#3a3a50", "#6b5052", "#916662"
TAN_D2, TAN_D, TAN_M, TAN, CREAM = "#9c786b", "#b18a74", "#b99e86", "#c3ac90", "#d0be9c"
RUST, WOOD_D, WOOD_M, WOOD, GOLD, GOLD_L, GOLD_LL = "#a85f46", "#b5754d", "#c18452", "#c78c59", "#daa463", "#e0b870", "#f1ce8e"

# ------------------------------------------------------------------ frames
# Window: the rounded wooden frame around a tan field.
# The sheet's side rails carry a few grain marks. A browser can only tile them
# from the middle of the edge, which leaves the marks one CSS pixel off the art
# grid on most window heights (and a one-pixel sliver under each corner), so the
# rails are evened out like the top and bottom ones and every edge stretches.
win = flat_edges(crop(58, 129, 28, 29), 8, 8, 8, 8, "lr")
save(shadow(win, 3), "window", (8, 8, 11, 8), "wood frame, tan field, 3px hard shadow below")
# Result card: the posted frame around a cream field. Its poles are evened out for
# the same reason; the knots stay in the four corner posts.
orn = flat_edges(crop(8, 8, 32, 31), 8, 8, 5, 8, "lr")
save(shadow(orn, 3), "ornate", (8, 8, 8, 8), "posted frame, cream field, 3px hard shadow below")
# Paper card: cream with an orange edge.
card = crop(60, 251, 24, 25)
save(card, "card", (4, 4, 4, 4), "cream card, orange edge")
save(shadow(card, 2), "card-raised", (4, 4, 6, 4), "cream card with a 2px hard shadow")
# Plate: tan with a thin brown edge.
plate = crop(12, 251, 24, 25)
save(plate, "plate", (4, 4, 4, 4), "tan plate, thin brown edge")
# Well: a sunken tan field (dark top/left, light bottom/right). The field is one
# step darker than the window so a readout sits visibly inside it.
save(recolor(crop(60, 13, 24, 22), {TAN: TAN_M}), "well", (4, 4, 4, 4), "sunken field")
# Screen: an orange bezel around a dark field. The glint on its left side moves
# up into the corner (two art pixels), so it keeps its size on a tall screen.
lcd = crop(268, 386, 25, 13)
for y, c in ((2, GOLD_L), (3, GOLD_L), (4, GOLD), (5, GOLD)):
    lcd.putpixel((1, y), rgb(c))
save(flat_edges(lcd, 4, 5, 5, 4, "lr"), "lcd", (4, 5, 5, 4), "dark screen in an orange bezel")
# Dark plate: tooltips, hints and consoles. The lit part of its left outline is
# kept to the corner, as on the card and the plate.
dark = flat_edges(crop(396, 1, 24, 14), 4, 4, 4, 4, "lr")
# The sheet lights the outline at the top-left corner in the plate's own brown.
# A hint floats on the dark stage, where the navy outline melts into the
# background and that lit corner stood alone, like a stray pixel above the
# frame: the outline is navy all the way round.
for p in ((2, 0), (3, 0), (1, 1), (0, 2), (0, 3)):
    assert dark.getpixel(p)[:3] == rgb(DARK)[:3]
    dark.putpixel(p, rgb(OUTLINE))
save(dark, "dark", (4, 4, 4, 4), "dark plate, tan edge")
# Slot: the dark plate with its field one step darker, for a key that slides in
# it (the 2D / 3D switch). A kit button's outline is the dark plate's own brown,
# so on that plate the outline vanished and the button's navy base stuck out on
# both sides like a misplaced shadow; in the slot the base is the part that
# blends in and the outline shows.
save(recolor(dark, {DARK: OUTLINE}), "slot", (4, 4, 4, 4), "dark slot, tan edge")

# (The room nameplate used to be the sheet's posted banner, which has no bottom
# rail: it now wears the ornate frame above, posts and rails on all four sides.)

# Scroll track: the well's sunken edge (dark above and on the left, lit below and
# on the right) as a groove seven art pixels wide, the width of the gold key
# that rides in it. Four rows of cap at the top (the edge's shading turns the
# corner there), one row that stretches, two rows of cap at the bottom.
w = recolor(crop(60, 13, 24, 22), {TAN: TAN_M})
track = Image.new("RGBA", (7, 7), (0, 0, 0, 0))
for y, sy in enumerate((0, 1, 2, 3, 10, 20, 21)):
    for x, sx in enumerate((0, 1, 2, 3, 21, 22, 23)):
        track.putpixel((x, y), w.getpixel((sx, sy)))
save(track, "scroll-track", (4, 0, 2, 0), "scroll bar groove; the thumb is the gold button")

# Tabs: the paper card / tan plate with the bottom edge opened, so the lit tab
# runs straight into the page under it.
def open_bottom(im):
    out = im.copy()
    row = im.crop((0, 10, im.width, 11))
    for y in range(im.height - 4, im.height):
        out.paste(row, (0, y))
    return out


save(open_bottom(card), "tab-on", (4, 4, 0, 4), "lit tab")
save(open_bottom(recolor(plate, {TAN: TAN_M})), "tab-off", (4, 4, 0, 4), "waiting tab")
save(open_bottom(plate), "tab-hover", (4, 4, 0, 4), "waiting tab under the pointer (one step lighter, like the buttons)")

# Thin frames (one art pixel of edge): pads, chips, the slider rail.
# In the sheet their four corner pixels are painted in the tan of the panel they
# lie on, to round the corner off on that panel. On anything else (a cream card,
# the dark beat pad, a gold hover) they are four light dots outside the outline,
# so they are cut out: the background shows through and the corner stays round.
def round_thin(im):
    w, h = im.size
    return clear(im, (0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1))


thin = round_thin(crop(271, 101, 18, 5))
save(thin, "pad", (1, 1, 1, 1), "empty step pad")
save(recolor(thin, {TAN_M: TAN_D}), "pad-beat", (1, 1, 1, 1), "empty step pad on the beat")
save(recolor(thin, {TAN_M: CREAM}), "chip", (1, 1, 1, 1), "small cream chip")
save(recolor(thin, {TAN_M: GOLD, DARK: RUST}), "chip-gold", (1, 1, 1, 1), "small gold chip")
save(round_thin(crop(271, 86, 18, 5)), "rail", (1, 1, 1, 1), "slider rail")
# Divider: the thin wooden rail.
save(crop(62, 103, 20, 5), "divider", (0, 1, 0, 1), "wooden rail")
# Meter bed: the grooved bar, end caps from the framed bar and the open bed between.
# In the sheet the bar lies on a panel: the light row under it and the two soft
# pixels beside its bottom corners are that panel showing. The row is kept as the
# groove's lit lower lip, but only under the bar: past the rounded ends it was
# four stray light pixels on any background that is not the sheet's panel (the
# dark title screen).
bed = crop(336, 133, 1, 8)
meter = hstack(crop(333, 117, 3, 8), bed, bed, crop(351, 117, 3, 8))
save(clear(meter, (0, 6), (7, 6), (0, 7), (7, 7)), "meter", (0, 3, 0, 3), "meter bed")

# Meter fills: one-art-pixel-wide columns, 5 rows each, stacked.
FILL_ROWS = [("green", 150), ("gold", 166), ("red", 214), ("blue", 262), ("cream", 310)]
fills = Image.new("RGBA", (1, 5 * len(FILL_ROWS)), (0, 0, 0, 0))
for i, (nm, y) in enumerate(FILL_ROWS):
    fills.paste(crop(336, y, 1, 5), (0, i * 5))
save(fills, "fills")
manifest["fills"] = {nm: i * 5 * SCALE for i, (nm, _) in enumerate(FILL_ROWS)}

# ------------------------------------------------------------------ buttons
# 14x16 cells, three authored frames each: up (face + lip + base), half, down.
# In the sheet each button stands on a panel, and the two pixels under the ends of
# its base are painted in that panel's colour to soften the corner. They are not
# part of the button: on any other background (the dark header, a cream card) they
# float beside the base as two stray dots, so they are cut out and the base keeps
# the same rounded corners as the top of the button.
def button_set(name, x, y, mapping=None, hover=None, half=False):
    frames = [crop(x + 16 * i, y, 14, 16) for i in range(3)]
    if mapping:
        frames = [recolor(f, mapping) for f in frames]
    for f in frames:
        clear(f, (0, 15), (13, 15))
    save(frames[0], f"btn-{name}", (2, 2, 5, 2), "up")
    if half:
        save(frames[1], f"btn-{name}-half", (3, 2, 4, 2), "half pressed (latched)")
    save(frames[2], f"btn-{name}-down", (4, 2, 3, 2), "pressed")
    if hover:
        save(recolor(frames[0], hover), f"btn-{name}-hover", (2, 2, 5, 2), "up, lit face")
    return frames


tan = button_set("tan", 641, 464, hover={TAN: CREAM, TAN_D: TAN_M})
gold = button_set("gold", 641, 624, hover={GOLD: GOLD_L, WOOD_D: WOOD}, half=True)
# Danger / go: the gold button moved onto the kit's own red and green ramps.
RED = {GOLD: "#cb2a2a", WOOD_D: "#9e2b2d", RUST: "#9e2b2d", WOOD_M: "#9e2b2d"}
# (the face's corner pixels take the mid green: the saturated #64b63b read as four bright dots)
GREEN = {GOLD: "#9bc246", WOOD_D: "#7aa845", RUST: "#568d61", WOOD_M: "#7aa845"}
button_set("red", 641, 624, mapping=RED, hover={"#cb2a2a": "#e63f38", "#9e2b2d": "#cb2a2a"})
button_set("green", 641, 624, mapping=GREEN, hover={"#9bc246": "#b8d040", "#7aa845": "#9bc246"})
# Disabled: the pressed frame, faded into the window.
save(recolor(tan[2], {TAN: TAN_M, TAN_D: TAN_D2, DARK: MID, OUTLINE: DARK, TAN_D2: MID}), "btn-off", (4, 2, 3, 2), "disabled")

# Dark toolbar buttons (header): 16x17 cells that sit on dark chrome.
# Their bevel is lit from the top left: the lit part of the top and left sides is
# six art pixels long. The slices are that large (not just the three pixels of
# rim), so the lit part is drawn 1:1 in the corner and only the flat remainder
# stretches. The CSS draws them with border-image-width, over the padding.
RIM = {TAN: GOLD_L, TAN_M: GOLD, TAN_D: GOLD, TAN_D2: WOOD}
for i, nm in enumerate(("btn-dark", "btn-dark-half", "btn-dark-down")):
    f = clear(crop(816 + 16 * i, 271, 16, 17), (0, 16), (15, 16))  # the same two panel-coloured dots
    if i != 1:
        save(f, nm, (7 + i, 6, 5 - i, 6), "header button")
    if i == 0:
        save(recolor(f, RIM), "btn-dark-hover", (7, 6, 5, 6), "header button, gold rim")

# ------------------------------------------------------------------ atlas
CELL = 10
GLYPHS = [  # name, column, row in the sheet's glyph grid (order = atlas column)
    ("play", 4, 2), ("pause", 4, 3), ("cross", 1, 1), ("check", 0, 1), ("right", 4, 1), ("left", 5, 1),
    ("down", 6, 1), ("refresh", 0, 2), ("tri-left", 5, 2), ("tri-down", 6, 2), ("tri-up", 7, 2),
    ("edit", 4, 4), ("speaker", 6, 3), ("trash", 8, 0), ("trophy", 2, 3), ("mail", 3, 2), ("list", 7, 0), ("plus", 2, 1),
    ("muted", 7, 3), ("home", 6, 0), ("grid", 2, 0), ("gear", 5, 0), ("person", 0, 3), ("info", 3, 3),
    ("question", 1, 3), ("up", 7, 1), ("minus", 3, 1), ("lock", 0, 0), ("ffwd", 2, 2), ("people", 4, 0),
    ("podium", 5, 3), ("sliders", 8, 3),
]
# Glyphs the pack does not have, drawn on the same 10px grid in the same two-tone
# manner ('#' body, '+' soft edge).
CUSTOM = {
    "stop": [
        "..........",
        "..........",
        "..######..",
        "..######..",
        "..######..",
        "..######..",
        "..######..",
        "..#####+..",
        "..........",
        "..........",
    ],
    "linkedin": [
        "..........",
        ".##.......",
        ".##.......",
        "..........",
        ".##.##+##.",
        ".##.###+##",
        ".##.##..##",
        ".##.##..##",
        ".##.##..##",
        "..........",
    ],
    "instagram": [
        "..........",
        ".+######+.",
        ".#....##.#",
        ".#..++...#",
        ".#.#..#..#",
        ".#.#..#..#",
        ".#..++...#",
        ".#.......#",
        ".+######+.",
        "..........",
    ],
    "phone": [
        "..........",
        ".+##......",
        ".###......",
        ".##+......",
        ".+#+......",
        "..##+.....",
        "..+##+.+#.",
        "...+#####.",
        "....+###+.",
        "..........",
    ],
    "crown": [
        "..........",
        "..........",
        ".#..##..#.",
        ".#..##..#.",
        ".##.##.##.",
        ".########.",
        ".########.",
        ".+######+.",
        ".########.",
        "..........",
    ],
    "paw": [
        "..........",
        "...#..#...",
        ".#.#..#.#.",
        ".#......#.",
        "...+##+...",
        "..######..",
        ".########.",
        ".###++###.",
        "..#+..+#..",
        "..........",
    ],
    "skull": [
        "..........",
        "..######..",
        ".########.",
        ".#..##..#.",
        ".#..##..#.",
        ".###++###.",
        "..######..",
        "..#.##.#..",
        "..#.##.#..",
        "..........",
    ],
    "note": [
        "..........",
        "....####+.",
        "....#####.",
        "....#...#.",
        "....#...#.",
        "....#...#.",
        ".+###.+##.",
        ".####.###.",
        ".+##+.+#+.",
        "..........",
    ],
    "map": [
        "..........",
        ".##+..+##.",
        ".#.###.+#.",
        ".#.#.#..#.",
        ".#.#.#..#.",
        ".#.#.#..#.",
        ".#.#.#..#.",
        ".#+..###..",
        ".##..+##..",
        "..........",
    ],
    "star": [
        "..........",
        "....##....",
        "....##....",
        ".########.",
        ".+######+.",
        "..######..",
        "..######..",
        ".+##++##+.",
        ".#+....+#.",
        "..........",
    ],
    "sofa": [
        "..........",
        "..........",
        "..######..",
        ".+######+.",
        ".#+####+#.",
        ".########.",
        ".########.",
        ".#+....+#.",
        ".#......#.",
        "..........",
    ],
    "dumbbell": [
        "..........",
        "..........",
        ".#+....+#.",
        "###....###",
        "##########",
        "##########",
        "###....###",
        ".#+....+#.",
        "..........",
        "..........",
    ],
    "gamepad": [
        "..........",
        "..........",
        ".+######+.",
        "####++####",
        "#+.####.+#",
        "##.####.##",
        "####++####",
        ".##+..+##.",
        "..........",
        "..........",
    ],
    "ext": [
        "..........",
        "..........",
        "...######.",
        "....+####.",
        "...+##+##.",
        "..+##+.##.",
        ".+##+..+#.",
        ".##+......",
        "..........",
        "..........",
    ],
    "github": [
        "..+####+..",
        ".########.",
        "##.####.##",
        "##......##",
        "##......##",
        "##......##",
        "###+..+###",
        "#.##..####",
        ".#....###.",
        "..##..##..",
    ],
    "resume": [
        "..........",
        ".#####+...",
        ".#...##+..",
        ".#...####.",
        ".#......#.",
        ".#.####.#.",
        ".#......#.",
        ".#.####.#.",
        ".#......#.",
        ".########.",
    ],
}
names = [g[0] for g in GLYPHS] + list(CUSTOM)

# three tints: 0 ink (the pack's brown glyphs, deepened to the text ink), 1 rust
# (accents on tan), 2 cream (the pack's light glyphs, untouched)
INKMAP = {DARK: "#33241f", MID: "#5a433c", TAN_D2: "#7d6359", TAN_D: "#9c8273"}
INK = {"#": rgb("#33241f"), "+": rgb("#5a433c")}
LIGHT = {"#": rgb(CREAM), "+": rgb(TAN_D)}
RUSTMAP = {DARK: "#8b4a1e", MID: "#a8643a", TAN_D2: "#b98058", TAN_D: "#c79a72", TAN: "#d4b48e"}


def glyph_cell(gx, gy, dark):
    ox, oy = (384, 288) if dark else (384, 96)
    t = crop(ox + 16 * gx, oy + 16 * gy, 16, 16)
    g = t.crop(t.getbbox())
    cell = Image.new("RGBA", (CELL, CELL), (0, 0, 0, 0))
    cell.alpha_composite(g, ((CELL - g.width) // 2, (CELL - g.height) // 2))
    return cell


def bitmap_cell(rows, tones):
    cell = Image.new("RGBA", (CELL, CELL), (0, 0, 0, 0))
    px = cell.load()
    for y, r in enumerate(rows):
        for x, ch in enumerate(r):
            if ch in tones:
                px[x, y] = tones[ch]
    return cell


EXTRA_Y = CELL * 3 + 2
atlas = Image.new("RGBA", (CELL * len(names), EXTRA_Y + 14), (0, 0, 0, 0))
for i, (nm, gx, gy) in enumerate(GLYPHS):
    dark = glyph_cell(gx, gy, True)
    atlas.alpha_composite(recolor(dark, INKMAP), (i * CELL, 0))
    atlas.alpha_composite(recolor(dark, RUSTMAP), (i * CELL, CELL))
    atlas.alpha_composite(glyph_cell(gx, gy, False), (i * CELL, CELL * 2))
for j, (nm, rows) in enumerate(CUSTOM.items()):
    i = len(GLYPHS) + j
    atlas.alpha_composite(bitmap_cell(rows, INK), (i * CELL, 0))
    atlas.alpha_composite(bitmap_cell(rows, {"#": rgb("#8b4a1e"), "+": rgb("#a8643a")}), (i * CELL, CELL))
    atlas.alpha_composite(bitmap_cell(rows, LIGHT), (i * CELL, CELL * 2))
manifest["atlas"]["glyphs"] = {nm: i for i, nm in enumerate(names)}
manifest["atlas"]["cell_px"] = CELL * SCALE

# extras, packed left to right on one row under the glyphs
OFF = ["#6b5052", MID, TAN_D2, TAN_D2, TAN_D]  # an empty socket: dark rim, sunken tan fill
EXTRAS = [
    ("knob", crop(273, 498, 13, 12)),
    ("star", crop(193, 18, 14, 12)),
    ("star-off", ramp(crop(193, 18, 14, 12), OFF)),
    ("star-s", crop(164, 22, 7, 6)),
    ("star-s-off", ramp(crop(164, 22, 7, 6), OFF)),
    ("check", crop(146, 372, 11, 9)),
    ("cross", crop(148, 356, 9, 9)),
]
x = 0
for nm, im in EXTRAS:
    atlas.alpha_composite(im, (x, EXTRA_Y))
    manifest["atlas"][nm] = {"x": x * SCALE, "y": EXTRA_Y * SCALE, "w": im.width * SCALE, "h": im.height * SCALE}
    x += im.width + 2
save(atlas, "atlas")
manifest["atlas"]["size_px"] = [atlas.width * SCALE, atlas.height * SCALE]

print(json.dumps(manifest, indent=1))

# ------------------------------------------------------------------ preview
if PREVIEW:
    pad = 12
    w = 1500
    rows, x, y, rh = [], pad, pad, 0
    for name, im in written:
        z = im.resize((im.width * 2, im.height * 2), Image.NEAREST) if im.width < 400 else im
        if x + z.width + pad > w:
            x = pad
            y += rh + pad
            rh = 0
        rows.append((x, y, z))
        x += z.width + pad
        rh = max(rh, z.height)
    sheet2 = Image.new("RGBA", (w, y + rh + pad), (16, 19, 28, 255))
    for x, y, z in rows:
        sheet2.alpha_composite(z, (x, y))
    sheet2.convert("RGB").save(PREVIEW)

total = 0
for name, im in written:
    total += os.path.getsize(os.path.join(OUT, name + ".png"))
print(len(written), "files,", total, "bytes ->", OUT, file=sys.stderr)
for wmsg in warnings:
    print("WARN", wmsg, file=sys.stderr)
