#!/usr/bin/env python3
"""Build the pictures the world map draws (src/map.ts, css/map.css).

    python scripts/build_map_art.py [preview.png]

Needs Pillow (with WebP). Everything is derived from art that is already in
the project and is written to public/assets/maps.

The map is one picture of the lake, the island and the house on it, in "map
pixels": one map pixel is one art pixel of the room art (the rooms are 16px
art drawn 2x, so a map pixel is two room pixels), and an island tile is 48 map
pixels, the size a tile of floor has in the rooms. The island is drawn the way
its 2D view draws it (src/view3d/yard/flat.ts): from the south, looking down at
45 degrees, squeezed so a tile of ground is square. A point at island tile
(x, z), h above the lake, is map pixel ((x - CHART x0) * 48, (z - h - CHART y0) * 48).
The house's rooms are drawn as floor plans in the house's own footprint
(src/yard/layout.ts: HOUSE_BLOCKS, planToTile).

  lounge.png gym.png game.png music.png
      Each room as it is in the game: its three layers (base, props, top)
      stacked, cropped to the art inside the room's camera view (ROOMS[..].view
      in src/world.ts) and reduced to half size. Taking every second pixel of
      every second row gives the native picture back: nothing is averaged.

  island.webp
      The whole lake chart at 16 px a tile (the map shows it 3x), from a render
      of the island's own scene (scripts/map_src/chart.png, see "The renders"):
      pixel art like the island itself, cut to 128 colours and kept lossless.

  garden.webp
      The grounds round the house at 48 px a tile, one pixel per map pixel, so
      the house level of the map is as sharp as the rooms. Its edge fades out
      over a tile into island.webp under it.

  fog.png
      The bank of fog that lies over the island until the player has been
      outside: Kenney's smoke puffs (public/assets/yard/fx, CC0) stamped over
      every bit of land in the chart and cut into four flat tones, with the
      house left clear. 12 px a tile (the map shows it 4x, hard-edged).

  fog-a.png, fog-b.png
      Two loose clouds the map drifts over the bank, cut the same way.

  unknown-q.png
      The question mark that hangs over the fog: the UI kit's own glyph
      (public/assets/ui/kit/atlas.png) at native size with a dark outline.

  find-wisp.png, find-bottle.png, find-fish.png
      The three things the island keeps count of, as small sprites for the
      map's tally: Kenney's spark and fish (public/assets/yard, CC0) and his
      Pirate Kit bottle (its preview render, scripts/map_src/bottle.png),
      box-reduced, cut to a few flat colours and given the room art's outline.
      (build_yard_icons.py makes the island's card pictures the same way.)

How the rooms fit together
  The rooms are drawn to join: the rug in each doorway is half on one side and
  half on the other. Lining the rugs up gives each room's offset from the
  lounge (OFFSET below, in room pixels); the script checks that the pixels
  either side of every doorway really match before it writes anything. The
  table it prints is PLACES in src/mapgeo.ts, ready to paste: where each picture
  sits relative to the lounge's room-pixel origin (in map pixels) and the
  outline of its opaque part, which the map uses as the room's click area.

The renders
  scripts/map_src/island_camera.js renders the island's scene through a camera
  set up the way the 2D view's is, with the house, the player and the sparks
  hidden (see that file). chart.png and garden.png are those renders: the
  island's pixel picture, 16 texels a tile, each texel one map pixel in the
  chart and three in the garden. A render larger than this script wants (the
  same shape) is box-reduced here.
"""
import math
import os
import random
import sys
from collections import Counter

from PIL import Image, ImageChops, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS = os.path.join(ROOT, "public", "assets")
OUT = os.path.join(ASSETS, "maps")
SRC = os.path.join(ROOT, "scripts", "map_src")
PREVIEW = sys.argv[1] if len(sys.argv) > 1 else None

# ---------------------------------------------------------------- the house
# key: (file prefix, camera view x/y/w/h from src/world.ts, offset from the lounge in room px)
ROOMS = {
    "lounge": ("LoungeRoom", (198, 100, 534, 352), (0, 0)),
    "gym": ("gym", (134, 38, 660, 372), (-96, -256)),
    "game": ("Game", (230, 102, 468, 384), (-448, 0)),
    "music": ("Music", (198, 70, 468, 384), (480, 32)),
}

# Doorways, as (room, edge, other room, edge), and the room art's outline colour.
DOORWAYS = [("game", "right", "lounge", "left"), ("lounge", "right", "music", "left"), ("gym", "bottom", "lounge", "top")]
INK = (58, 58, 80)

# ---------------------------------------------------------------- the chart
TILE = 48  # map px to an island tile
# The lake chart in island tiles: x0, y0, x1, y1, y being z - height (rows of the 2D view).
# Shared with scripts/map_src/island_camera.js (MAP_VIEWS) and src/mapgeo.ts (CHART).
CHART = (-27, -20, 83, 70)
GARDEN = (14, 1, 42, 20)
ISLAND_PPT = 16  # island.webp, px a tile
FOG_PPT = 12  # fog.png, px a tile
# Where the lounge's room-pixel origin lands on the map: the front door (lounge room px
# 448, 428) is island tile (28, 14) (layout.ts DOOR, PLAN), 96 room px to a tile, and
# the ground under the house is 1.3 above the lake. src/mapgeo.ts works the same out from
# layout.ts; the script only needs it to put the floor plans into the preview and to
# keep the fog off the house.
HOUSE_ORIGIN = (round((28 - 448 / 96 - CHART[0]) * TILE), round((14 - 428 / 96 - 1.3 - CHART[1]) * TILE))

# fog tones, darkest (the thin edge) to lightest (the thick middle)
FOG = [(52, 62, 92), (70, 82, 116), (92, 106, 142), (120, 134, 168)]
# The front yard stays clear under the fog with the house (the woodpile, the mailbox, the planters by the
# door, the top of the path, the flowers below the music room), its edge the smoke puffs' own, not a
# straight line through them: puffs as (centre x, centre row, width, height) in island tiles, as CHART.
YARD_CLEAR = [(22.0, 13.8, 3.2, 2.4), (24.4, 14.0, 2.6, 2.6), (25.9, 13.5, 2.0, 1.7), (27.9, 13.1, 2.8, 1.5), (30.1, 13.5, 2.0, 1.7), (32.2, 13.6, 3.2, 2.2), (34.2, 13.3, 2.4, 1.8)]


def stack(prefix):
    """A room's three layers, composited the way the game draws them."""
    im = Image.new("RGBA", (960, 640), (0, 0, 0, 0))
    for layer in ("base", "props", "top"):
        im.alpha_composite(Image.open(os.path.join(ASSETS, "rooms", f"{prefix}_{layer}.png")).convert("RGBA"))
    return im


def halve(im):
    """Every second pixel of every second row: the 2x art back at native size."""
    w, h = im.size
    out = Image.new(im.mode, (w // 2, h // 2))
    src, dst = im.load(), out.load()
    for y in range(h // 2):
        for x in range(w // 2):
            dst[x, y] = src[2 * x, 2 * y]
    return out


def edge(im, box, side):
    """The outermost row or column of a room's art, keyed by position along the wall."""
    x0, y0, x1, y1 = box
    px = im.load()
    if side in ("left", "right"):
        x = x0 if side == "left" else x1 - 1
        return {y: px[x, y] for y in range(y0, y1) if px[x, y][3]}
    y = y0 if side == "top" else y1 - 1
    return {x: px[x, y] for x in range(x0, x1) if px[x, y][3]}


def outline(im):
    """The opaque part of a picture as one closed polygon, clockwise, in pixel corners."""
    w, h = im.size
    a = im.getchannel("A").load()

    def solid(x, y):
        return 0 <= x < w and 0 <= y < h and a[x, y] > 0

    # every pixel edge between solid and empty, directed so the solid side is on the right
    nxt = {}
    for y in range(h):
        for x in range(w):
            if not solid(x, y):
                continue
            if not solid(x, y - 1):
                nxt.setdefault((x, y), []).append((x + 1, y))
            if not solid(x + 1, y):
                nxt.setdefault((x + 1, y), []).append((x + 1, y + 1))
            if not solid(x, y + 1):
                nxt.setdefault((x + 1, y + 1), []).append((x, y + 1))
            if not solid(x - 1, y):
                nxt.setdefault((x, y + 1), []).append((x, y))
    start = min(nxt)
    p, loop = start, []
    while True:
        assert len(nxt[p]) == 1, "the outline touches itself"
        q = nxt.pop(p)[0]
        loop.append(p)
        p = q
        if p == start:
            break
    assert not nxt, "the picture is in more than one piece, or has a hole"
    n = len(loop)
    corners = []
    for i in range(n):
        (ax, ay), (bx, by), (cx, cy) = loop[i - 1], loop[i], loop[(i + 1) % n]
        if (bx - ax) * (cy - by) != (by - ay) * (cx - bx):
            corners.append((bx, by))
    return corners


def build_rooms():
    full, boxes = {}, {}
    for key, (prefix, view, _) in ROOMS.items():
        im = stack(prefix)
        box = im.getbbox()
        vx, vy, vw, vh = view
        assert vx <= box[0] and vy <= box[1] and box[2] <= vx + vw and box[3] <= vy + vh, f"{key}: art outside its view"
        assert all(v % 2 == 0 for v in box), f"{key}: art not on the 2px grid"
        full[key], boxes[key] = im, box

    # the doorways must meet: where the two rooms share a wall, the ink lines
    # (wall edges, the rug's border) of one side all continue on the other
    for a, sa, b, sb in DOORWAYS:
        ea, eb = edge(full[a], boxes[a], sa), edge(full[b], boxes[b], sb)
        axis = 1 if sa in ("left", "right") else 0
        shift = ROOMS[a][2][axis] - ROOMS[b][2][axis]
        ia = {p + shift for p in ea if ea[p][:3] == INK and p + shift in eb}
        ib = {q for q in eb if eb[q][:3] == INK and q - shift in ea}
        assert ia and ib and (ia <= ib or ib <= ia), f"{a}/{b}: the doorway does not line up"
        # and the two rooms must actually touch there
        other = 0 if axis else 1
        pa = boxes[a][2 if sa == "right" else 3 if sa == "bottom" else 0 if sa == "left" else 1] + ROOMS[a][2][other]
        pb = boxes[b][2 if sb == "right" else 3 if sb == "bottom" else 0 if sb == "left" else 1] + ROOMS[b][2][other]
        assert pa == pb, f"{a}/{b}: the rooms do not touch"

    places = {}
    for key in ROOMS:
        box, (ox, oy) = boxes[key], ROOMS[key][2]
        small = halve(full[key].crop(box))
        small.save(os.path.join(OUT, f"{key}.png"), optimize=True)
        # map px from the lounge's room-pixel origin
        places[key] = ((box[0] + ox) // 2, (box[1] + oy) // 2, small.width, small.height, small, outline(small))
    return places


# ---------------------------------------------------------------- the island
def render(name, area, ppt):
    """One of the island renders, at `ppt` px a tile (box-reduced if it was rendered larger)."""
    src = Image.open(os.path.join(SRC, name)).convert("RGB")
    want = (round((area[2] - area[0]) * ppt), round((area[3] - area[1]) * ppt))
    k = src.width / want[0]
    assert k >= 1 and abs(src.height - want[1] * k) < 1, f"{name} is {src.size}, expected {want} or larger in the same shape"
    return src.resize(want, Image.BOX) if k > 1 else src


def build_island():
    im = render("chart.png", CHART, ISLAND_PPT)
    # (pixel art: a lossy picture smudges its texels; in 128 flat colours it keeps them and stays small)
    im = im.quantize(128, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).convert("RGB")
    # the open lake's glints (a lone texel in a field of one blue) are left out: the map shows the chart at
    # under a device pixel a pixel, where they only flicker in and out, and they weigh more than the island
    w, h = im.size
    px = im.load()
    src = im.copy().load()
    for y in range(1, h - 1):
        for x in range(1, w - 1):
            n = src[x, y - 1]
            if n != src[x, y] and n == src[x, y + 1] == src[x - 1, y] == src[x + 1, y] and n[2] > n[0] + 20 and n[2] >= n[1]:
                px[x, y] = n
    # the open lake is one flat deep blue, the blue the map's stage is (css/map.css --lake): its ripples and
    # stars only flickered at the sizes the map shows the chart, and on a tall phone, where the stage shows
    # past the chart, any texture that stopped drew the chart's edge (a dither band thinning them out still
    # read as a soft fade). Open water is the lake's own few blues and stars (the colours that fill the
    # chart's rim) at least 2 px from anything else: the shallows, the wreck, the buoys, the rocks keep a
    # rim of their water round them.
    band = 8 * ISLAND_PPT
    rim = Counter(src[x, y] for y in range(h) for x in range(w) if min(x, y, w - 1 - x, h - 1 - y) < band)
    deep = rim.most_common(1)[0][0]
    def water(c):
        return (c[2] > c[0] + 20 and c[2] >= c[1] and c[2] < 200) or (min(c) > 150 and c[2] >= c[0])
    lake = {c for c, n in rim.items() if n >= 100 and water(c)}
    # (and the light dashes of its ripples first: a run of up to 3 px in a row with lake all round it;
    # past the chart's edge counts as lake)
    def wet(x, y):
        return not (0 <= x < w and 0 <= y < h) or px[x, y] in lake
    for y in range(h):
        x = 0
        while x < w:
            if px[x, y] in lake:
                x += 1
                continue
            x1 = x
            while x1 < w and px[x1, y] not in lake:
                x1 += 1
            if x1 - x <= 3 and wet(x - 1, y) and wet(x1, y) and all(wet(i, y - 1) and wet(i, y + 1) for i in range(x - 1, x1 + 1)):
                for i in range(x, x1):
                    px[i, y] = deep
            x = x1 + 1
    mask = Image.new("L", (w + 4, h + 4), 255)
    mp = mask.load()
    for y in range(h):
        for x in range(w):
            if px[x, y] not in lake:
                mp[x + 2, y + 2] = 0
    mp = mask.filter(ImageFilter.MinFilter(5)).load()
    for y in range(h):
        for x in range(w):
            if mp[x + 2, y + 2]:
                px[x, y] = deep
    im.save(os.path.join(OUT, "island.webp"), lossless=True, method=6)
    return im


def build_garden():
    """The grounds round the house, fading out over the last tile at the edge."""
    im = render("garden.png", GARDEN, TILE).convert("RGBA")
    w, h = im.size
    fade = Image.new("L", (w, h), 0)
    fp = fade.load()
    for y in range(h):
        for x in range(w):
            d = min(x + 0.5, y + 0.5, w - x - 0.5, h - y - 0.5) / TILE
            t = max(0.0, min(1.0, d))
            fp[x, y] = round(255 * t * t * (3 - 2 * t))
    im.putalpha(fade)
    im.save(os.path.join(OUT, "garden.webp"), lossless=True, method=6)
    return im


_PUFFS = None


def puff_field(size, stamps):
    """Smoke puffs stamped onto one soft field (0..255). A stamp is
    (centre x, centre y, width, height, which puff, mirrored)."""
    global _PUFFS
    if _PUFFS is None:
        _PUFFS = []
        for n in ("smoke_04.png", "smoke_07.png"):
            a = Image.open(os.path.join(ASSETS, "yard", "fx", n)).convert("RGBA").getchannel("A")
            _PUFFS.append(a.crop(a.getbbox()))
    acc = Image.new("L", size, 0)
    for cx, cy, w, h, which, mirrored in stamps:
        p = _PUFFS[which].resize((w, h), Image.BILINEAR)
        if mirrored:
            p = p.transpose(Image.FLIP_LEFT_RIGHT)
        layer = Image.new("L", size, 0)
        layer.paste(p, (round(cx - w / 2), round(cy - h / 2)))
        acc = ImageChops.screen(acc, layer)
    return acc.filter(ImageFilter.GaussianBlur(1.1))


def bands(field, levels, tones):
    """Cut a soft field into flat tones with hard edges."""
    out = Image.new("RGBA", field.size, (0, 0, 0, 0))
    fp, op = field.load(), out.load()
    for y in range(field.height):
        for x in range(field.width):
            v = fp[x, y]
            for lv, tone in zip(reversed(levels), reversed(tones)):
                if v >= lv:
                    op[x, y] = (*tone, 255)
                    break
    return out


def land_mask(im):
    """Land (and anything standing in the water bigger than a buoy) in a render, as 0/255."""
    w, h = im.size
    px = im.load()
    m = Image.new("L", (w, h), 0)
    mp = m.load()
    for y in range(h):
        for x in range(w):
            r, g, b = px[x, y][:3]
            if not (b > r + 30 and b >= g - 12):
                mp[x, y] = 255
    return m


def big_parts(mask, least):
    """Only the pieces of a 0/255 mask with at least `least` pixels (the island and the
    islets; not the buoys, the bottles, the rocks in the water or the wreck)."""
    w, h = mask.size
    src = mask.load()
    out = Image.new("L", (w, h), 0)
    op = out.load()
    seen = bytearray(w * h)
    for y0 in range(h):
        for x0 in range(w):
            if seen[y0 * w + x0] or not src[x0, y0]:
                continue
            part, todo = [], [(x0, y0)]
            seen[y0 * w + x0] = 1
            while todo:
                x, y = todo.pop()
                part.append((x, y))
                for xx, yy in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
                    if 0 <= xx < w and 0 <= yy < h and not seen[yy * w + xx] and src[xx, yy]:
                        seen[yy * w + xx] = 1
                        todo.append((xx, yy))
            if len(part) >= least:
                print(f"// fog over a piece of land of {len(part)} px at {part[0]}")
                for x, y in part:
                    op[x, y] = 255
    return out


def house_mask(places, ppt, size):
    """The house (each room's whole box, notches and all), as 0/255 at `ppt` px a tile on the chart."""
    k = ppt / TILE
    m = Image.new("L", size, 0)
    for x, y, w, h, _, _ in places.values():
        x0, y0 = (HOUSE_ORIGIN[0] + x) * k, (HOUSE_ORIGIN[1] + y) * k
        m.paste(255, (math.floor(x0), math.floor(y0), math.ceil(x0 + w * k), math.ceil(y0 + h * k)))
    return m


def build_fog(island, places):
    size = (round((CHART[2] - CHART[0]) * FOG_PPT), round((CHART[3] - CHART[1]) * FOG_PPT))
    # (closed first, so the dark of a tree or a pond does not read as a hole in the island)
    land = land_mask(island.resize(size, Image.BOX)).filter(ImageFilter.MaxFilter(7)).filter(ImageFilter.MinFilter(7))
    land = big_parts(land, 36 * FOG_PPT * FOG_PPT)
    # puffs over every bit of land, on a jittered grid, with a seeded hand
    rnd = random.Random(7)
    reach = land.filter(ImageFilter.MaxFilter(2 * FOG_PPT + 1))  # a tile out from the shore
    inner = land.filter(ImageFilter.MinFilter(4 * FOG_PPT + 1))  # two tiles in from it
    rp, ip = reach.load(), inner.load()
    stamps = []
    step = round(2.2 * FOG_PPT)
    for gy in range(0, size[1], step):
        for gx in range(0, size[0], step):
            x = gx + rnd.randint(-step // 3, step // 3)
            y = gy + rnd.randint(-step // 3, step // 3)
            # (all along the shore; over the middle only here and there, so the top of the bank has some lift)
            if 0 <= x < size[0] and 0 <= y < size[1] and rp[x, y] and (not ip[x, y] or rnd.random() < 0.3):
                s = rnd.uniform(3.4, 5.2) * FOG_PPT
                stamps.append((x, y, round(s * rnd.uniform(1.15, 1.45)), round(s), rnd.randint(0, 1), rnd.random() < 0.5))
    # the puffs make the edge; over the land itself the bank is thick all through
    # (to the third tone: the puffs lift it to the fourth here and there)
    core = land.filter(ImageFilter.MinFilter(2 * FOG_PPT + 1)).filter(ImageFilter.GaussianBlur(FOG_PPT)).point(lambda v: min(176, v * 2))
    field = ImageChops.screen(puff_field(size, stamps), core)
    # the house stays clear, with a little lawn round it, and the front yard below it out to a puffed edge
    yard = puff_field(size, [(round((x - CHART[0]) * FOG_PPT), round((y - CHART[1]) * FOG_PPT), round(w * FOG_PPT), round(h * FOG_PPT), i % 2, i % 3 == 1)
                             for i, (x, y, w, h) in enumerate(YARD_CLEAR)]).point(lambda v: 255 if v >= 96 else 0)
    clear = ImageChops.lighter(house_mask(places, FOG_PPT, size), yard)
    clear = clear.filter(ImageFilter.MaxFilter(7)).filter(ImageFilter.GaussianBlur(2.2))
    field = ImageChops.subtract(field, clear.point(lambda v: min(255, v * 2)))
    fog = bands(field, [60, 110, 160, 200], FOG)
    # four tones and clear: a five-colour palette
    fog.quantize(colors=5, method=Image.FASTOCTREE).save(os.path.join(OUT, "fog.png"), optimize=True)
    return fog


# The two loose clouds: name, canvas size, stamps.
FOG_CLOUDS = [
    ("fog-a", (150, 76), [(48, 42, 92, 64, 0, False), (98, 36, 96, 60, 1, True)]),
    ("fog-b", (120, 64), [(40, 34, 76, 54, 1, False), (80, 30, 72, 52, 0, True)]),
]


def build_clouds():
    out = {}
    for name, size, stamps in FOG_CLOUDS:
        im = bands(puff_field(size, stamps), [80, 130, 175], FOG[1:])
        im = im.crop(im.getbbox())
        im.save(os.path.join(OUT, f"{name}.png"), optimize=True)
        out[name] = im
    return out


# ---------------------------------------------------------------- the tally
# name: (source under public/assets, box to fit in, colours, opaque from this alpha, tint)
FINDS = {
    "find-wisp": ("yard/fx/star_06.png", (22, 22), 3, 28, (255, 236, 170)),
    "find-bottle": (os.path.join(SRC, "bottle.png"), (22, 20), 10, 110, None),
    # the bluegill: of the lake's fish its forked tail and fin survive the reduction best
    "find-fish": ("yard/fish/fish_blue.png", (22, 14), 4, 100, None),
}
FIND_CELL = (24, 24)


def sprite(src, fit, colors, opaque, tint):
    """A smooth picture as a small hard-edged sprite with a one-pixel dark outline."""
    im = Image.open(os.path.join(ASSETS, src)).convert("RGBA")
    im = im.crop(im.getbbox())
    k = min(fit[0] / im.width, fit[1] / im.height)
    size = (max(1, round(im.width * k)), max(1, round(im.height * k)))
    # reduce with the colour weighted by its alpha, so clear pixels do not grey the edge
    r, g, b, a = im.split()
    small = Image.merge("RGBA", [ImageChops.multiply(c, a) for c in (r, g, b)] + [a]).resize(size, Image.BOX)
    flat = Image.new("RGB", size)
    mask = Image.new("L", size, 0)
    sp, fp, mp = small.load(), flat.load(), mask.load()
    for y in range(size[1]):
        for x in range(size[0]):
            pr, pg, pb, pa = sp[x, y]
            if pa >= opaque:
                mp[x, y] = 255
                fp[x, y] = tint if tint else tuple(min(255, c * 255 // pa) for c in (pr, pg, pb))
                if tint:
                    # a glow: its own brightness over the tint
                    v = max(pr, pg, pb) / 255
                    fp[x, y] = tuple(round(c * (0.82 + 0.18 * v)) for c in tint)
    body = flat.quantize(colors=colors, method=Image.MEDIANCUT, dither=Image.NONE).convert("RGBA")
    body.putalpha(mask)
    return inked(body)


def inked(body):
    """A sprite with a one-pixel dark outline (the room art's ink) all the way round."""
    out = Image.new("RGBA", (body.width + 2, body.height + 2), (0, 0, 0, 0))
    out.alpha_composite(body, (1, 1))
    op = out.load()
    rim = []
    for y in range(out.height):
        for x in range(out.width):
            if op[x, y][3]:
                continue
            for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                xx, yy = x + dx, y + dy
                if 0 <= xx < out.width and 0 <= yy < out.height and op[xx, yy][3]:
                    rim.append((x, y))
                    break
    for x, y in rim:
        op[x, y] = (*INK, 255)
    return out


def build_finds():
    out = {}
    for name, (src, fit, colors, opaque, tint) in FINDS.items():
        cut = sprite(src, fit, colors, opaque, tint)
        cut = cut.crop(cut.getbbox())
        # all three on the same 24px cell, on whole pixels, so they line up in a column
        im = Image.new("RGBA", FIND_CELL, (0, 0, 0, 0))
        im.alpha_composite(cut, ((FIND_CELL[0] - cut.width) // 2, (FIND_CELL[1] - cut.height) // 2))
        im.save(os.path.join(OUT, f"{name}.png"), optimize=True)
        out[name] = im
    return out


# The kit's question mark: its 20px cell in the cream row of ui/kit/atlas.png.
MYSTERY_CELL = (480, 40)


def build_mystery():
    """The question mark over the fog: the UI kit's own (the cream one in
    ui/kit/atlas.png, drawn 2x there), back at native size and inked, so its
    dot stays apart from the hook however large the map shows it."""
    atlas = Image.open(os.path.join(ASSETS, "ui", "kit", "atlas.png")).convert("RGBA")
    x, y = MYSTERY_CELL
    im = halve(atlas.crop((x, y, x + 20, y + 20)))
    im = inked(im.crop(im.getbbox()))
    im.save(os.path.join(OUT, "unknown-q.png"), optimize=True)
    return {"unknown-q": im}


def main():
    os.makedirs(OUT, exist_ok=True)
    places = build_rooms()
    island = build_island()
    garden = build_garden()
    fog = build_fog(island, places)
    small = build_clouds()
    small.update(build_finds())
    small.update(build_mystery())
    # pictures this script no longer makes
    for old in ("island.png", "island-unknown.png"):
        p = os.path.join(OUT, old)
        if os.path.exists(p):
            os.remove(p)

    world = ((CHART[2] - CHART[0]) * TILE, (CHART[3] - CHART[1]) * TILE)
    print(f"// chart {world[0]}x{world[1]} map px; the lounge's room-pixel origin is map px {HOUSE_ORIGIN}")
    for key, (x, y, w, h, _, hit) in places.items():
        ox, oy = ROOMS[key][2]
        pts = ", ".join(f"[{px}, {py}]" for px, py in hit)
        print(f"  {key}: {{ x: {x}, y: {y}, w: {w}, h: {h}, ox: {ox}, oy: {oy}, hit: [{pts}] }},")
    for name, im in small.items():
        print(f"// {name}: {im.width}x{im.height}")
    total = sum(os.path.getsize(os.path.join(OUT, f)) for f in os.listdir(OUT))
    print(f"// public/assets/maps: {total // 1024} KB")

    if PREVIEW:
        # the whole map at a quarter size, found (left) and under fog (right), and the house at 1:1
        q = 4
        wq, hq = world[0] // q, world[1] // q
        sheet = Image.new("RGBA", (wq * 2 + 8, hq), (26, 28, 44, 255))
        for i in range(2):
            base = island.resize((wq, hq), Image.BOX).convert("RGBA")
            if i == 0:
                g = garden.resize((garden.width // q, garden.height // q), Image.BOX)
                base.alpha_composite(g, ((GARDEN[0] - CHART[0]) * TILE // q, (GARDEN[1] - CHART[1]) * TILE // q))
            else:
                base = Image.blend(base, Image.new("RGBA", base.size, (20, 24, 40, 255)), 0.45)
                base.alpha_composite(fog.resize((wq, hq), Image.NEAREST))
            for x, y, w, h, im, _ in places.values():
                base.alpha_composite(im.resize((max(1, w // q), max(1, h // q)), Image.BOX), ((HOUSE_ORIGIN[0] + x) // q, (HOUSE_ORIGIN[1] + y) // q))
            sheet.alpha_composite(base, (i * (wq + 8), 0))
        sheet.save(PREVIEW)
        # the house level, 1:1
        gx, gy = (GARDEN[0] - CHART[0]) * TILE, (GARDEN[1] - CHART[1]) * TILE
        near = Image.new("RGBA", garden.size, (26, 28, 44, 255))
        near.alpha_composite(island.resize(world, Image.BILINEAR).crop((gx, gy, gx + garden.width, gy + garden.height)).convert("RGBA"))
        near.alpha_composite(garden)
        for x, y, w, h, im, _ in places.values():
            near.alpha_composite(im, (HOUSE_ORIGIN[0] + x - gx, HOUSE_ORIGIN[1] + y - gy))
        base, ext = os.path.splitext(PREVIEW)
        near.save(base + "-house" + ext)


if __name__ == "__main__":
    main()
