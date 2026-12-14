#!/usr/bin/env python3
"""Draw the lounge's pets, Mimi the dog and Batman the cat, and bake them for the 3D view.

The pets are drawn here as pixel art on the rooms' own grid (one art pixel is two
canvas pixels, like every LimeZu sprite), each from the four sides a 4-way RPG
sprite shows: facing the camera, right, away and left, as the room camera sees
them, looking down a little. The script writes

  public/assets/pets/dog.png, cat.png   the 2D sheets: idle frames, then petted frames
  public/assets/pets/hand.png           the hand that pets them (the 3D view's card)
  public/assets/chars3d/pet_dog.json,   the 3D figures, in the people's model format
  public/assets/chars3d/pet_cat.json    (src/view3d/charmodel.ts, drawn by charpixel.ts)

    python scripts/build_pets.py [--preview DIR]

Needs Python 3.10+ with numpy and Pillow. The meshing helpers come from
bake_chars3d.py.

How a figure is made
  * Each view is a picture of the pet from one side, as the room camera sees it
    (looking down at charpixel's VIEW_ELEVATION). A point of space belongs to the
    pet when every view shows a pixel where it lands: the shape is carved from
    the four pictures, so from each side its outline is the picture's.
  * The carved block is blurred a little and meshed (surface nets, Taubin
    smoothing, edge collapses), in two parts that overlap: the body and the head,
    which turns and nods on its own.
  * The figure wears the views themselves, pixel for pixel. Its "eyes shut"
    picture is another look of the same views: the dog's happy face (eyes shut,
    tongue out) while it is petted, the cat asleep with its eyes closed until it is.
"""
from __future__ import annotations

import argparse
import base64
import json
import math
import sys
from pathlib import Path

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(HERE))
from bake_chars3d import UNIT, blur, decimate, relax, surface_nets  # noqa: E402

# ================================================================ the art
# One letter per pixel, "." is empty. Every view is 16 pixels wide (a front or back view is drawn as its left
# half, mirrored); its last row is the ground line.

DOG = dict(
    ink=((58, 58, 80), (70, 70, 94)),
    palette={
        "O": (58, 58, 80), "o": (70, 70, 94),
        "W": (255, 249, 236), "C": (241, 228, 204), "S": (222, 201, 170), "K": (44, 40, 54), "T": (236, 120, 120),
    },
    # (her eye in the R view, and the pixels the happy face shuts it with: the idle blink draws the same)
    eye=(5, 9),
    shut=((5, 9), (5, 10)),
    # the R view's rows of her head (over the neck): breathing out lowers them a pixel
    head_rows=9,
)
# Mimi, a cream puppy, sits facing right in the 2D room: her right-hand view. Drawn after the site's first dog
# sheet: a big square head, an ear marked by a line down its front, a dot eye, the nose and mouth at the snout,
# and a stubby tail on the floor behind her.
DOG["R"] = """
.....OOOOOOO....
....OWWWWWWWOO..
...OWCCCCCCCCWO.
..OWCCCCCCCCCCO.
..OCCCOCCCCCCCO.
..OCCSOCCKCCCKO.
..OCCSOCCCCCKKOO
..OCSSOCCCCCCCCO
...OOOSCCCCOOOO.
....OOSCCCCCO...
...OCCCCCCCCO...
..OCCCCCCCCCWO..
OOOCCCCCCCCCWO..
OWOCCCCCCCOCWO..
OCOCCCCOCCOCWO..
OOOSCCCOCCOCCWO.
.OOSSSSOSSOSSSO.
..OOOOOOOOOOOOO.
"""
# the same with her tail up (the idle wag: the tail lifted a row whole, the corner it makes with her back too)
DOG["R_wag"] = """
.....OOOOOOO....
....OWWWWWWWOO..
...OWCCCCCCCCWO.
..OWCCCCCCCCCCO.
..OCCCOCCCCCCCO.
..OCCSOCCKCCCKO.
..OCCSOCCCCCKKOO
..OCSSOCCCCCCCCO
...OOOSCCCCOOOO.
....OOSCCCCCO...
...OCCCCCCCCO...
OOOCCCCCCCCCWO..
OWOCCCCCCCCCWO..
OCOCCCCCCCOCWO..
OOOCCCCOCCOCWO..
.OOSCCCOCCOCCWO.
..OSSSSOSSOSSSO.
..OOOOOOOOOOOOO.
"""
# petted: eyes shut, tongue out (the face only: the 3D figure's shut-eyed picture)
DOG["R_happy"] = """
.....OOOOOOO....
....OWWWWWWWOO..
...OWCCCCCCCCWO.
..OWCCCCCCCCCCO.
..OCCCOCCCCCCCO.
..OCCSOCCooCCKO.
..OCCSOCCCCCKKOO
..OCSSOCCCCCCTTO
...OOOSCCCCOOOO.
....OOSCCCCCO...
...OCCCCCCCCO...
..OCCCCCCCCCWO..
OOOCCCCCCCCCWO..
OWOCCCCCCCOCWO..
OCOCCCCOCCOCWO..
OOOSCCCOCCOCCWO.
.OOSSSSOSSOSSSO.
..OOOOOOOOOOOOO.
"""
DOG["F"] = """
.....OOO
...OOWWW
..OWWCCC
.OWCCCCC
.OCOCCCC
.OCOCKCC
.OCOCCCK
.OSOCCCO
..OOOCCC
...OOOOO
...OCCWC
..OCCCWC
..OCCCWC
..OCCOWC
..OSCOWS
..OSCOWS
...OOOOO
"""
DOG["F_happy"] = """
.....OOO
...OOWWW
..OWWCCC
.OWCCCCC
.OCOCCCC
.OCOCooC
.OCOCCCK
.OSOCCCO
..OOOCCT
...OOOOO
...OCCWC
..OCCCWC
..OCCCWC
..OCCOWC
..OSCOWS
..OSCOWS
...OOOOO
"""
DOG["B"] = """
.....OOO
...OOWWW
..OWWCCC
.OWCCCCC
.OCOCCCC
.OCOCCCC
.OCOCCCC
.OSOCCCC
..OOOCCC
...OSCCC
...OCCCC
..OCCCCC
..OCCCCC
..OCCCOW
..OSCCOC
..OSSSSO
...OOOOO
"""

CAT = dict(
    ink=((32, 26, 34), (46, 38, 46)),
    palette={
        "O": (32, 26, 34), "o": (46, 38, 46),
        "H": (110, 90, 84), "B": (82, 66, 64), "S": (64, 51, 52), "I": (172, 112, 112),
        "Y": (236, 186, 84), "K": (32, 26, 34),
    },
)
# Batman lies in a loaf facing left in the 2D room, asleep: his left-hand view
CAT["L_sleep"] = """
..O...O.........
.OIO.OIO........
.OBBOBBBOOOOO...
OBBBBBBBHHHHHOO.
OBBBBBBHHHHHHHHO
OBBBBBBBBBBBBBBO
OBOOBOOBBBBBBBSO
OBBBKBBBBBBBBBSO
.OBBBBBSBBBBBSSO
.OSSoooooooooSSO
..OBHHHHHHHHBSO.
...OOOOOOOOOOO..
"""
# an ear twitch in his sleep
CAT["L_twitch"] = """
..O....O........
.OIO..OIO.......
.OBBOOBBOOOOO...
OBBBBBBBHHHHHOO.
OBBBBBBHHHHHHHHO
OBBBBBBBBBBBBBBO
OBOOBOOBBBBBBBSO
OBBBKBBBBBBBBBSO
.OBBBBBSBBBBBSSO
.OSSoooooooooSSO
..OBHHHHHHHHBSO.
...OOOOOOOOOOO..
"""
# the same loaf awake (the 3D figure's own picture; asleep is its shut-eyed one)
CAT["L"] = """
..O...O.........
.OIO.OIO........
.OBBOBBBOOOOO...
OBBBBBBBHHHHHOO.
OBBBBBBHHHHHHHHO
OBBBBBBBBBBBBBBO
OBYKBYKBBBBBBBSO
OBBBKBBBBBBBBBSO
.OBBBBBSBBBBBSSO
.OSSoooooooooSSO
..OBHHHHHHHHBSO.
...OOOOOOOOOOO..
"""
# petted: head up, eyes open, tail raised (two frames, the tail's tip bobbing)
CAT["L_up"] = """
..O...O.......O.
.OIO.OIO.....OBO
.OBBOBBBO....OBO
OBBBBBBBOOOOOOBO
OBBBBBBBHHHHHOBO
OBYKBYKBHHHHHHBO
OBBBBBBBBBBBBBSO
OBBBKBBBBBBBBBSO
.OBBBBBSBBBBBSSO
.OSSBBBBBBBBSSSO
..OSSSSSSSSSSSO.
...OOOOOOOOOOO..
"""
CAT["L_up2"] = """
..O...O.........
.OIO.OIO......O.
.OBBOBBBO....OBO
OBBBBBBBOOOOOOBO
OBBBBBBBHHHHHOBO
OBYKBYKBHHHHHHBO
OBBBBBBBBBBBBBSO
OBBBKBBBBBBBBBSO
.OBBBBBSBBBBBSSO
.OSSBBBBBBBBSSSO
..OSSSSSSSSSSSO.
...OOOOOOOOOOO..
"""
CAT["F"] = """
....OOOO
...OHHHH
..OHOHHH
..OOIOHH
..OBIBOO
..OBBBBB
..OSBBBB
..OSBYKB
..OSBBBK
..OSSBBB
...OSSOS
....OOOO
"""
CAT["F_sleep"] = """
....OOOO
...OHHHH
..OHOHHH
..OOIOHH
..OBIBOO
..OBBBBB
..OSBBBB
..OSBOOB
..OSBBBK
..OSSBBB
...OSSOS
....OOOO
"""
CAT["B"] = """
....O...
...OIO..
..OOOOOO
..OHHHHH
..OBHHHH
..OBBBBB
..OSBBBB
..OSBBBB
..OSSBBB
..OSSooo
...OOHHH
....OOOO
"""

HAND = dict(
    ink=((58, 58, 80), (70, 70, 94)),
    palette={"O": (58, 58, 80), "H": (255, 203, 176), "S": (246, 174, 159)},
    art="""
...OOOO...
..OHHHHOO.
.OHHHHHHHO
OHHHSHSHSO
OSHHSHSHSO
.OSSOSOSO.
..OO.O.O..
""",
)

PETS = {"dog": DOG, "cat": CAT}


def pixels(text: str, palette: dict, width: int = 16) -> np.ndarray:
    rows = text.strip("\n").split("\n")
    if width == 16 and all(len(r) == 8 for r in rows):  # drawn as its left half: the right is its mirror image
        rows = [r + r[::-1] for r in rows]
    out = np.zeros((len(rows), width, 4), np.uint8)
    for y, row in enumerate(rows):
        if len(row) != width:
            raise SystemExit(f"art row {y} is {len(row)} wide, not {width}: {row!r}")
        for x, ch in enumerate(row):
            if ch != ".":
                out[y, x, :3] = palette[ch]
                out[y, x, 3] = 255
    return out


def mirror(a: np.ndarray) -> np.ndarray:
    return a[:, ::-1].copy()


def paste(cell: np.ndarray, art: np.ndarray, x: int, y: int) -> None:
    """Art over the cell at (x, y), clipped to it."""
    h, w = art.shape[:2]
    y0, x0 = max(0, y), max(0, x)
    y1, x1 = min(cell.shape[0], y + h), min(cell.shape[1], x + w)
    if y1 <= y0 or x1 <= x0:
        return
    src = art[y0 - y : y1 - y, x0 - x : x1 - x]
    m = src[..., 3] > 0
    cell[y0:y1, x0:x1][m] = src[m]


# ================================================================ the 2D sheets
# Each frame is a cell 16 art pixels wide, the pet at its foot and room above it for the hand. The sheets
# store each art pixel 2x2, as the character sheets do (the 2D game draws them a canvas pixel to a sheet pixel).
SHEETS = {
    # rows of frames: idle, then petted; per frame the view and where the hand is (None: no hand)
    # (idle: the order src/sprites.ts PET's sequences count on, and actors.ts PET_IDLE reads for the 3D figure)
    "dog": dict(
        cell=21,
        # still, tail up, breathing out (her head a pixel lower), both, a blink
        idle=[("R", None), ("R_wag", None), ("R+low", None), ("R_wag+low", None), ("R+blink", None)],
        petted=[("R_happy_wag", (4, 0)), ("R_happy", (5, 1))],
    ),
    "cat": dict(
        cell=15,
        # asleep, an ear twitching, breathing in (his back a pixel higher), awake, awake breathing in
        idle=[("L_sleep", None), ("L_twitch", None), ("L_sleep+in", None), ("L", None), ("L+in", None)],
        petted=[("L_up", (0, 0)), ("L_up2", (1, 1))],
    ),
}


def art_of(pet: dict, name: str) -> np.ndarray:
    if "+" in name:  # a drawn view and a small change to it: "R+low"
        base, change = name.split("+", 1)
        return CHANGES[change](art_of(pet, base), pet)
    if name == "R_happy_wag":  # the happy face on the wagging body
        happy, wag = pixels(pet["R_happy"], pet["palette"]), pixels(pet["R_wag"], pet["palette"])
        return np.concatenate([happy[:11], wag[11:]])
    return pixels(pet[name], pet["palette"])


def head_low(a: np.ndarray, pet: dict) -> np.ndarray:
    """The dog's head a pixel lower (breathing out): its rows over the neck moved down one onto it."""
    n = pet["head_rows"]
    out = a.copy()
    out[:n] = 0
    src = a[:n]
    keep = src[..., 3] > 0
    out[1 : n + 1][keep] = src[keep]
    return out


def blink(a: np.ndarray, pet: dict) -> np.ndarray:
    """The dog's eye shut, as the happy face draws it (DOG["shut"]); her open eye painted over first."""
    out = a.copy()
    y, x = pet["eye"]
    out[y, x] = out[y, x - 1]
    for y, x in pet["shut"]:
        out[y, x, :3] = pet["palette"]["o"]
        out[y, x, 3] = 255
    return out


def back_in(a: np.ndarray, pet: dict) -> np.ndarray:
    """The cat's back a pixel higher (breathing in): each column of it, 9-15, grown up a pixel (its outline lifted,
    the colour under it run up after it)."""
    out = a.copy()
    for c in range(9, 16):
        rows = np.nonzero(a[:, c, 3])[0]
        if len(rows) < 2 or rows[0] == 0:
            continue
        t = rows[0]
        out[t - 1, c] = a[t, c]
        out[t, c] = a[t + 1, c]
    return out


CHANGES = {"low": head_low, "blink": blink, "in": back_in}


def build_sheet(kind: str) -> Image.Image:
    pet, spec = PETS[kind], SHEETS[kind]
    hand = pixels(HAND["art"], HAND["palette"], 10)
    H = spec["cell"]
    rows = [spec["idle"], spec["petted"]]
    cols = max(len(r) for r in rows)
    sheet = np.zeros((H * len(rows), 16 * cols, 4), np.uint8)
    for r, frames in enumerate(rows):
        for c, (name, at) in enumerate(frames):
            a = art_of(pet, name)
            cell = np.zeros((H, 16, 4), np.uint8)
            paste(cell, a, 0, H - a.shape[0])
            if at is not None:  # the hand lies on the head, its palm on the top of it
                top = int(np.nonzero(a[..., 3].any(1))[0].min()) + H - a.shape[0]
                paste(cell, hand, at[0], top - hand.shape[0] + 4 + at[1])
            sheet[r * H : (r + 1) * H, c * 16 : (c + 1) * 16] = cell
    return Image.fromarray(sheet.repeat(2, 0).repeat(2, 1))


# ================================================================ the 3D figures
E = math.pi / 4 - 0.36  # charpixel VIEW_ELEVATION: the room camera's height over a figure
CE, SE = math.cos(E), math.sin(E)
VIEW_N = dict(F=(0, 0, 1), R=(-1, 0, 0), B=(0, 0, -1), L=(1, 0, 0))  # toward each view's camera (charmodel.ts)
VIEW_R = dict(F=(1, 0, 0), R=(0, 0, 1), B=(-1, 0, 0), L=(0, 0, -1))  # each view's screen right
ORDER = "FRBL"
VW, VH = 16, 32  # a view's cell: charpixel's sprite size
CELL = 0.25  # voxels per sample of the carving grid
GROW = 0.3  # each picture's pixels count this much (art pixels) bigger, so the figure is never smaller than its sprite
SIGMA = 0.45  # voxels: how round the carved block's edges become

FIGURES = {
    # views (open eyes) and their shut-eyed looks; the head: a test on model points (x, up, z), and how far the
    # two parts overlap across it
    "dog": dict(
        views=dict(F="F", R="R", B="B", L="~R"),
        shut=dict(F="F_happy", R="R_happy", B="B", L="~R_happy"),
        # her head: the R view's rows over her neck, as the room camera sees them (a slanted cut through the model,
        # level in the picture), so breathing out lowers the same pixels in 3D as the 2D frame does
        head_rows=DOG["head_rows"],
        # her tail, resting on the floor behind her (the R view's first columns, low down; the B view's middle):
        # its own part, so it can wag
        # her tail: the R view's two columns behind her body, as the room camera sees them, so lifted a voxel it
        # moves whole, the same pixels as the 2D frame's wag
        tail_cols=2,
        budget=dict(torso=520, head=620, tail=120),
    ),
    "cat": dict(
        views=dict(F="F", R="~L", B="B", L="L"),
        shut=dict(F="F_sleep", R="~L_sleep", B="B", L="L_sleep"),
        # his face and ears: the L view's columns in front of his back, as the room camera sees them (a cut through
        # the model, upright in the picture), so his back breathes and the face, both eyes whole, stays put
        head_cols=9,
        # his back: the L view's columns 9-15, rows 0-4, lifted a voxel breathing in: its top row and the one under
        # it a row up, the row under those still drawn by his body (it holds row 4 too), as the 2D frame grows it
        back=dict(cols=(9, 16), rows=5),
        budget=dict(torso=440, head=520, back=120),
    ),
}


def view_art(pet: dict, name: str) -> np.ndarray:
    """A view in its 16 x 32 cell, standing on the cell's last row ('~': mirrored)."""
    a = pixels(pet[name.lstrip("~")], pet["palette"])
    if name.startswith("~"):
        a = mirror(a)
    cell = np.zeros((VH, VW, 4), np.uint8)
    cell[VH - a.shape[0] :] = a
    return cell


def project(P: np.ndarray, v: str) -> tuple[np.ndarray, np.ndarray]:
    """Column, and height up the view's screen, of model points as view v's camera sees them (charmodel.ts)."""
    n, r = np.array(VIEW_N[v], float), np.array(VIEW_R[v], float)
    col = P @ r + VW / 2
    h = P[:, 1] * CE - (P @ n) * SE
    return col, h


def carve(masks: dict[str, np.ndarray], lo: np.ndarray, shape: tuple) -> tuple[np.ndarray, dict]:
    """Points of the grid every view shows a pixel at. A view's foot row is where its lowest point lands, which
    depends on the shape: start from a guess and settle."""
    idx = np.indices(shape).reshape(3, -1).T
    P = lo + idx * CELL
    base = {v: VH - 3 * SE for v in ORDER}
    occ = np.ones(len(P), bool)
    for _ in range(6):
        occ = P[:, 1] >= 0
        for v in ORDER:
            col, h = project(P, v)
            row = base[v] - h
            m = masks[v]
            hit = np.zeros(len(P), bool)
            for dr in (-GROW, GROW):
                for dc in (-GROW, GROW):
                    r_, c_ = np.floor(row + dr).astype(int), np.floor(col + dc).astype(int)
                    ok = (r_ >= 0) & (r_ < VH) & (c_ >= 0) & (c_ < VW)
                    hit[ok] |= m[r_[ok], c_[ok]]
            occ &= hit
        new = {}
        for v in ORDER:
            _, h = project(P[occ], v)
            new[v] = VH + float(h.min())
        if all(abs(new[v] - base[v]) < 1e-3 for v in ORDER):
            break
        base = new
    return occ.reshape(shape), base


def trilinear(F: np.ndarray, lo: np.ndarray, Q: np.ndarray) -> np.ndarray:
    q = (Q - lo) / CELL
    q = np.clip(q, 0, np.array(F.shape) - 1.0001)
    i = np.floor(q).astype(np.intp)
    f = q - i
    x, y, z = i.T
    fx, fy, fz = f.T
    out = 0.0
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                w = (fx if dx else 1 - fx) * (fy if dy else 1 - fy) * (fz if dz else 1 - fz)
                out = out + w * F[x + dx, y + dy, z + dz]
    return out


def mesh_part(occ: np.ndarray, lo: np.ndarray, budget: int) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    field = blur(occ, SIGMA / CELL) - 0.5
    V, quads = surface_nets(field, lo, CELL)
    V = relax(V, quads, 6)
    for _ in range(3):  # settle back onto the surface
        g = np.stack([(trilinear(field, lo, V + d) - trilinear(field, lo, V - d)) / (2 * CELL) for d in np.eye(3) * CELL], 1)
        g2 = np.maximum((g * g).sum(1), 1e-4)
        V = V + g * np.clip(-trilinear(field, lo, V) / g2, -0.3, 0.3)[:, None] * 0.8
    d02 = np.linalg.norm(V[quads[:, 0]] - V[quads[:, 2]], axis=1)
    d13 = np.linalg.norm(V[quads[:, 1]] - V[quads[:, 3]], axis=1)
    t1 = np.where((d02 <= d13)[:, None], quads[:, [0, 1, 2]], quads[:, [1, 2, 3]])
    t2 = np.where((d02 <= d13)[:, None], quads[:, [0, 2, 3]], quads[:, [1, 3, 0]])
    tri = np.concatenate([t1, t2])
    V[:, 1] = np.where(np.abs(V[:, 1]) < 0.06, 0.0, V[:, 1])  # the soles lie flat on the ground
    pos, _, tri = decimate(V, np.zeros(len(V), np.int64), tri, budget)
    # normals from the faces round each corner
    fn = np.cross(pos[tri[:, 1]] - pos[tri[:, 0]], pos[tri[:, 2]] - pos[tri[:, 0]])
    nrm = np.zeros_like(pos)
    for k in range(3):
        np.add.at(nrm, tri[:, k], fn)
    nrm /= np.maximum(np.linalg.norm(nrm, axis=1, keepdims=True), 1e-9)
    return pos, nrm, tri


def sprite(pet: dict, fig: dict) -> tuple[dict, dict[str, np.ndarray]]:
    """The views as the model file stores them (bake_chars3d.sprite_views): per pixel its paint (+128 on the
    outline round the silhouette, which takes the paint just inside it) and the ink round it (+128 where empty)."""
    ink = {tuple(c) for c in pet["ink"]}
    palette: list[tuple] = []
    index: dict[tuple, int] = {}

    def pal(c) -> int:
        c = tuple(int(v) for v in c[:3])
        if c not in index:
            index[c] = len(palette)
            palette.append(c)
        return index[c]

    px = bytearray()
    foot, blink = [], []
    masks = {}
    for vi, v in enumerate(ORDER):
        im = view_art(pet, fig["views"][v])
        sh = view_art(pet, fig["shut"][v])
        op = im[..., 3] > 0
        if not np.array_equal(op, sh[..., 3] > 0):
            raise SystemExit(f"view {v}: the shut-eyed picture has another outline")
        masks[v] = op
        is_ink = op & np.array([[tuple(p[:3]) in ink for p in row] for row in im])
        pad = np.pad(op, 1)
        around = np.zeros_like(op)
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                around |= ~pad[1 + dy : 1 + dy + VH, 1 + dx : 1 + dx + VW]
        rim = is_ink & around
        good = op & ~is_ink
        paint = im[..., :3].copy()
        gy, gx = np.nonzero(good)
        ry, rx = np.nonzero(rim)
        for y, x in zip(*np.nonzero(rim | ~op)):
            k = int(np.argmin((gx - x) ** 2 + ((gy - y) * 1.4) ** 2))
            paint[y, x] = im[gy[k], gx[k], :3]
        outline = np.zeros_like(paint)
        for y in range(VH):
            for x in range(VW):
                k = int(np.argmin((rx - x) ** 2 + (ry - y) ** 2))
                outline[y, x] = im[ry[k], rx[k], :3]
        for y in range(VH):
            for x in range(VW):
                px += bytes((pal(paint[y, x]) | (0x80 if rim[y, x] else 0), pal(outline[y, x]) | (0 if op[y, x] else 0x80)))
                if op[y, x] and not rim[y, x] and tuple(sh[y, x, :3]) != tuple(im[y, x, :3]):
                    blink.append([vi * VW * VH + y * VW + x, pal(sh[y, x])])
        foot.append(int(np.nonzero(op.any(1))[0].max()) + 1)
    if len(palette) > 127:
        raise SystemExit(f"{len(palette)} colours do not fit seven bits")
    return (
        dict(
            w=VW,
            h=VH,
            views=ORDER,
            palette=["%02x%02x%02x" % c for c in palette],
            px=base64.b64encode(bytes(px)).decode("ascii"),
            foot=foot,
            blink=blink,
            ink=["%02x%02x%02x" % tuple(c) for c in pet["ink"]],
        ),
        masks,
    )


def bake(kind: str, notes: list[str]) -> dict:
    pet, fig = PETS[kind], FIGURES[kind]
    data, masks = sprite(pet, fig)
    lo = np.array([-VW / 2 - 1, 0.0, -VW / 2 - 1])
    hi = np.array([VW / 2 + 1, 24.0, VW / 2 + 1])
    shape = tuple((np.ceil((hi - lo) / CELL)).astype(int) + 1)
    occ, base = carve(masks, lo, shape)
    # what each view's picture shows that the carved block does not reach (pixels the figure would lose)
    P = lo + np.argwhere(occ) * CELL
    for v in ORDER:
        col, h = project(P, v)
        row = base[v] - h
        cover = np.zeros((VH, VW), bool)
        r_, c_ = np.floor(row).astype(int), np.floor(col).astype(int)
        ok = (r_ >= 0) & (r_ < VH) & (c_ >= 0) & (c_ < VW)
        cover[r_[ok], c_[ok]] = True
        lost = masks[v] & ~cover
        if lost.any():
            notes.append(f"{kind} {v}: {int(lost.sum())} of {int(masks[v].sum())} pixels out of reach")
    # the head and the body, overlapping a voxel across the line between them
    idx = np.indices(shape).reshape(3, -1).T
    Pall = lo + idx * CELL
    if "head_rows" in fig or "head_cols" in fig:  # cut along a row or column of the picture the 2D room shows: no
        # overlap, the head moves whole pixels
        if "head_rows" in fig:
            _, h = project(Pall, "R")
            top = VH - pixels(pet["R"], pet["palette"]).shape[0]  # the R view's first row in its cell
            head_in = (base["R"] - h < top + fig["head_rows"]).reshape(shape)
        else:
            col, _ = project(Pall, "L")
            head_in = (col < fig["head_cols"]).reshape(shape)
        near = head_in.astype(np.float32)
        head = occ & head_in
        body = occ & ~head_in
    else:
        head_in = fig["head"](Pall).reshape(shape)
        near = blur(head_in.astype(np.float32), 1.0 / CELL)
        head = occ & (near > 0.25)
        body = occ & (near < 0.75)
    split = [("torso", body), ("head", head)]
    seams = {"head": occ & (np.abs(blur(near, 1.0 / CELL) - 0.5) < 0.2)}
    if "back" in fig:
        col, h = project(Pall, "L")
        row = base["L"] - h - (VH - pixels(pet["L"], pet["palette"]).shape[0])  # the drawing's row
        c0, c1 = fig["back"]["cols"]
        cols = (col >= c0) & (col < c1)
        back_in = (cols & (row < fig["back"]["rows"])).reshape(shape)
        under = (cols & (row < fig["back"]["rows"] - 1)).reshape(shape)  # what leaves his body: all but the last row
        split = [("torso", body & ~under), ("head", head), ("back", occ & back_in & ~head)]
        seams["back"] = occ & back_in
    if "tail_cols" in fig:  # cut along a column of the picture: no overlap, as the head
        col, _ = project(Pall, "R")
        tail_in = (col < fig["tail_cols"]).reshape(shape)
        split = [("torso", body & ~tail_in), ("head", head), ("tail", occ & tail_in & ~head)]
        seams["tail"] = occ & (np.abs(blur(tail_in.astype(np.float32), 1.0 / CELL) - 0.5) < 0.2)
    parts = []
    tris = 0
    origin = np.array([VW / 2, 0.0, VW / 2])
    for name, part in split:
        pos, nrm, tri = mesh_part(part, lo, fig["budget"][name])
        tris += len(tri)
        pts = lo + np.argwhere(part) * CELL
        if name == "torso":
            pivot = np.array([0.0, 2.0, float(pts[:, 2].mean())])
        else:  # where the head (or the tail) meets the body
            seam = lo + np.argwhere(seams[name]) * CELL
            pivot = seam.mean(0)
        q = np.round((pos + origin) * UNIT).astype("<i2")
        n = np.clip(np.round(nrm * 127), -127, 127).astype(np.int8)
        blob = q.tobytes() + n.tobytes() + tri.astype("<u2").tobytes()
        parts.append(
            dict(name=name, pivot=[round(float(c), 3) for c in pivot + origin], nv=len(pos), nt=len(tri), data=base64.b64encode(blob).decode("ascii"))
        )
    # how far the base reaches toward the camera of the view the 2D room shows (actors.ts PET_BACK): the figure
    # stands that much further back, so its sprite's foot row lands where the 2D picture draws it
    facing = "R" if kind == "dog" else "L"
    ground = P[P[:, 1] < 0.5]
    notes.append(f"{kind}: base reaches {float((ground @ np.array(VIEW_N[facing], float)).max()):.1f} voxels toward the camera")
    return dict(v=4, name=kind, origin=[VW / 2, 0, VW / 2], unit=UNIT, parts=parts, sprite=data, tris=tris)


# ================================================================ main
def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--preview", type=Path, help="also write enlarged pictures of the sheets and views here")
    args = ap.parse_args()
    pets_dir = ROOT / "public" / "assets" / "pets"
    model_dir = ROOT / "public" / "assets" / "chars3d"
    for kind in PETS:
        im = build_sheet(kind)
        im.save(pets_dir / f"{kind}.png", optimize=True)
        print(f"{kind}.png: {im.size[0]} x {im.size[1]}")
        if args.preview:
            args.preview.mkdir(parents=True, exist_ok=True)
            bg = Image.new("RGBA", im.size, (96, 84, 76, 255))
            bg.alpha_composite(im)
            bg.resize((im.size[0] * 5, im.size[1] * 5), Image.NEAREST).save(args.preview / f"sheet_{kind}.png")
    hand = Image.fromarray(pixels(HAND["art"], HAND["palette"], 10).repeat(2, 0).repeat(2, 1))
    hand.save(pets_dir / "hand.png", optimize=True)
    notes: list[str] = []
    for kind in PETS:
        data = bake(kind, notes)
        path = model_dir / f"pet_{kind}.json"
        path.write_text(json.dumps(data, separators=(",", ":")) + "\n")
        print(f"pet_{kind}.json: {data['tris']} triangles, {sum(p['nv'] for p in data['parts'])} corners, {path.stat().st_size // 1024} KB")
    for n in notes:
        print("  " + n)


if __name__ == "__main__":
    main()
