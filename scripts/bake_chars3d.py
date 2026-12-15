#!/usr/bin/env python3
"""Bake the eight characters into small models for the 3D view.

The character sheets in public/assets/chars were exported from LimeZu's
"Character Generator 2.0". This script reads the generator's separate layers
(body, eyes, outfit, hairstyle, accessory) for each character to build the
figure's shape, split into rig parts (torso, head, two arms, two legs), and
reads the character's own sheet for the four idle views the figure wears. It
writes one compact model file per character to public/assets/chars3d/ (read by
src/view3d/charmodel.ts, drawn by src/view3d/charpixel.ts).

    python scripts/bake_chars3d.py "C:/Program Files/Character Generator 2.0/Character Pieces" [--out DIR] [--only NAME ...]

Needs Python 3.10+ with numpy and Pillow, nothing else (about 30 s for all
eight). Only derived data is written: the generator's layer sheets are
licensed for use, not redistribution, so they are never copied into the
repository; the four idle frames come from the sheets the site already ships.

How a model is built
  * The layers are first read as voxels (one per art pixel, carved from the
    front, side and back views) only to learn where the skull, hair, hat and
    each body part are.
  * Every part is then a smooth field: the head is lofted row by row into
    rounded plans and blurred, the hair stands a little proud of the scalp and
    ends at one smooth hairline measured all round the head; a brimmed hat or
    the dino cap is rebuilt from a few shaped solids sized off its art; the body
    is rounded boxes and capsules (hands and feet included). Surface nets mesh
    each field, Taubin smoothing irons out the lattice, and the corners settle
    back onto the surface.
  * The mesh is cut along the art's colour borders and thinned by quadric edge
    collapses down to a small budget (BUDGET); only its shape is written: the
    surface has no colours of its own.
  * The picture is the sprite's: its four idle views (facing the camera, right,
    away, left), pixel for pixel in the sheet's own palette, with the ink each
    pixel's outline takes, flags for the sprite's outline and empty pixels, the
    feet row of each view and the eye pixels with the lids shut (sprite_views).
    charpixel lays each view onto the figure along that view's line of sight,
    so from the room camera the figure shows its sprite pixel for pixel.
"""
from __future__ import annotations

import argparse
import base64
import heapq
import json
from pathlib import Path

import numpy as np
from PIL import Image

# ---------------------------------------------------------------- characters
# Which generator pieces each sheet in public/assets/chars is made of (found by
# pixel-matching the composed sheets against every layer).
CHARS: dict[str, dict[str, str]] = {
    "Player": dict(body="Body_02", eyes="Eyes_04", outfit="Outfit_01_01", hair="Hairstyle_02_06"),
    "Bob": dict(body="Body_02", eyes="Eyes_04", outfit="Outfit_06_04", hair="Hairstyle_01_07"),
    "Dino": dict(body="Body_02", eyes="Eyes_01", outfit="Outfit_14_04", hair="Hairstyle_25_07", acc="Accessory_05_Dino_Snapback_02"),
    "Girl": dict(body="Body_01", eyes="Eyes_01", outfit="Outfit_03_02", hair="Hairstyle_09_02"),
    "Gojo": dict(body="Body_02", eyes="Eyes_07", outfit="Outfit_01_02", hair="Hairstyle_03_05"),
    "Drod": dict(body="Body_04", eyes="Eyes_07", outfit="Outfit_18_02", hair="Hairstyle_22_02", acc="Accessory_15_Glasses_06"),
    "Alex": dict(body="Body_02", eyes="Eyes_05", outfit="Outfit_29_01", hair="Hairstyle_05_02"),
    "DJ": dict(body="Body_03", eyes="Eyes_04", outfit="Outfit_14_03", hair="Hairstyle_25_06", acc="Accessory_08_Detective_Hat_01"),
}
FOLDER = dict(body="Bodies", eyes="Eyes", outfit="Outfits", hair="Hairstyles", acc="Accessories")

# ---------------------------------------------------------------- sheet layout
FW, FH = 16, 32  # one frame of the 16x16 sheets
ROW_IDLE = 1
VIEW_COL = dict(F=18, R=0, B=6, L=12)  # first idle frame of: facing the viewer, right, away, left
VIEWS = ("F", "B", "R", "L")
INK = ((58, 58, 80), (70, 70, 94))  # the two outline colours of the art style
NX, NY, NZ = 16, 32, 16  # voxel grid: x as in the front view, y = frame row, z = x of the right-facing view
HEAD_ROWS = 23  # rows 0..22 are the head, 23..31 the body
MID = 8  # split between the halves each silhouette speaks for

# voxel kinds
EMPTY, SKULL, HAIR, ACC, TORSO, ARM0, ARM1, LEG0, LEG1 = range(9)
# pivots in voxel units (x, height above the feet, z)
PIVOT = dict(head=(8.0, 9.0, 7.5), torso=(8.0, 3.0, 8.0), arm0=(2.0, 8.0, 8.0), arm1=(14.0, 8.0, 8.0), leg0=(5.0, 3.0, 8.0), leg1=(11.0, 3.0, 8.0))
PARTS = ("torso", "head", "arm0", "arm1", "leg0", "leg1")

DIRS = ((1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1))  # in (x, up, z)


# ---------------------------------------------------------------- pictures
def load_views(path: Path) -> dict[str, np.ndarray]:
    a = np.array(Image.open(path).convert("RGBA"))
    y = ROW_IDLE * FH
    return {v: a[y : y + FH, c * FW : (c + 1) * FW].copy() for v, c in VIEW_COL.items()}


def opaque(im: np.ndarray) -> np.ndarray:
    return im[..., 3] == 255  # the soft shadows some layers carry are not part of the shape


def ink_mask(im: np.ndarray) -> np.ndarray:
    m = np.zeros(im.shape[:2], bool)
    for c in INK:
        m |= (im[..., 0] == c[0]) & (im[..., 1] == c[1]) & (im[..., 2] == c[2])
    return m & opaque(im)


def touches(mask: np.ndarray, outside: bool = True) -> np.ndarray:
    """Pixels with a 4-neighbour in `mask`; `outside` says what lies beyond the frame."""
    p = np.pad(mask, 1, constant_values=outside)
    return p[:-2, 1:-1] | p[2:, 1:-1] | p[1:-1, :-2] | p[1:-1, 2:]


def iou(a: np.ndarray, b: np.ndarray) -> float:
    u = (a | b).sum()
    return float((a & b).sum() / u) if u else 1.0


def fix_mirroring(views: dict[str, np.ndarray]) -> None:
    """Some layers draw the back view as a copy of the front instead of its mirror
    image (and the same for left / right). Flip those so the views agree in 3D."""
    f, b, r, l = (opaque(views[k]) for k in ("F", "B", "R", "L"))
    if iou(b, f) > iou(b, f[:, ::-1]) + 0.02:
        views["B"] = views["B"][:, ::-1].copy()
    if iou(l, r) > iou(l, r[:, ::-1]) + 0.02:
        views["L"] = views["L"][:, ::-1].copy()


def recolour(im: np.ndarray, bad: np.ndarray, ok: np.ndarray, groups: np.ndarray | None = None) -> np.ndarray:
    """Give every `bad` pixel the colour of the nearest `ok` pixel (same row first,
    then anywhere), staying inside its own group when `groups` is given."""
    out = im.copy()
    h, w = bad.shape
    ys, xs = np.nonzero(ok)
    for y, x in zip(*np.nonzero(bad)):
        best, bd = None, 1e9
        for yy, xx in zip(ys, xs):
            if groups is not None and groups[yy, xx] != groups[y, x]:
                continue
            d = abs(xx - x) + abs(yy - y) * 2.5  # a neighbour in the row beats one above or below
            if d < bd:
                best, bd = (yy, xx), d
        if best is not None:
            out[y, x] = im[best]
    return out


# ---------------------------------------------------------------- geometry helpers
def view_px(view: str, x: int, z: int) -> int:
    """Column of the frame that voxel (x, z) projects to in a view."""
    return x if view == "F" else NX - 1 - x if view == "B" else z if view == "R" else NZ - 1 - z


def ray(view: str, px: int):
    """Voxels (x, z) along the line of sight of frame column `px`, nearest first."""
    if view == "F":
        return [(px, z) for z in range(NZ - 1, -1, -1)]
    if view == "B":
        return [(NX - 1 - px, z) for z in range(NZ)]
    if view == "R":
        return [(x, px) for x in range(NX)]
    return [(x, NZ - 1 - px) for x in range(NX - 1, -1, -1)]


def step_toward_viewer(view: str) -> tuple[int, int]:
    return {"F": (0, 1), "B": (0, -1), "R": (-1, 0), "L": (1, 0)}[view]


def view_dir(view: str) -> int:
    """Index into DIRS of the face that looks at this view's camera."""
    return {"F": 4, "B": 5, "R": 1, "L": 0}[view]


def round_plan(mask: np.ndarray) -> np.ndarray:
    """Round the corners of one horizontal slice (x, z) like a pixel-art circle."""
    out = mask.copy()
    xs, zs = np.nonzero(mask)
    if not len(xs):
        return out
    x0, x1, z0, z1 = xs.min(), xs.max(), zs.min(), zs.max()
    w, d = x1 - x0 + 1, z1 - z0 + 1
    r = min(round(0.42 * max(w, d)), min(w, d) // 2)
    if r < 2:
        return out
    for i in range(r):
        for j in range(r):
            if (r - i - 0.5) ** 2 + (r - j - 0.5) ** 2 > r * r + 1e-6:
                for x, z in ((x0 + i, z0 + j), (x1 - i, z0 + j), (x0 + i, z1 - j), (x1 - i, z1 - j)):
                    out[x, z] = False
    return out


# ---------------------------------------------------------------- the body template
def body_template(grid: np.ndarray) -> None:
    """Torso, arms and legs: the silhouette (outline included) every body shares."""

    def box(kind: int, rows, xs, zs) -> None:
        for y in rows:
            for x in xs:
                for z in zs:
                    grid[y, x, z] = kind

    box(TORSO, range(23, 28), range(3, 13), range(4, 12))
    box(TORSO, [28], range(3, 13), range(5, 11))
    for y in range(23, 28):  # soften the four upright edges
        for x, z in ((3, 4), (3, 11), (12, 4), (12, 11)):
            grid[y, x, z] = EMPTY
    for kind, flip in ((ARM0, False), (ARM1, True)):
        fx = (lambda x: NX - 1 - x) if flip else (lambda x: x)
        box(kind, range(23, 28), [fx(1), fx(2)], range(6, 10))
        box(kind, [25, 26], [fx(0)], range(7, 9))
    for kind, x0 in ((LEG0, 3), (LEG1, 9)):
        box(kind, [29], range(x0, x0 + 4), range(5, 11))
        box(kind, [30], range(x0, x0 + 4), range(5, 10))
        box(kind, [31], range(x0 + 1, x0 + 3), range(6, 9))


# ---------------------------------------------------------------- one character
class Bake:
    def __init__(self, name: str, pieces: dict[str, str], root: Path):
        self.name = name
        self.layers: dict[str, dict[str, np.ndarray]] = {}
        for layer, piece in pieces.items():
            views = load_views(root / FOLDER[layer] / "16x16" / f"{piece}.png")
            fix_mirroring(views)
            self.layers[layer] = views
        self.literal_acc = "Glasses" in pieces.get("acc", "")  # thin things: every pixel is what it looks like
        self.brimmed = "_Hat_" in pieces.get("acc", "")  # a crown with a flat brim round it
        # hats are modelled from a few measurements of their art rather than carved from it
        self.hat = "brim" if self.brimmed else "cap" if "_Snapback_" in pieces.get("acc", "") else None
        self.grid = np.zeros((NY, NX, NZ), np.uint8)
        self.notes: list[str] = []

    # ---- 2D preparation -------------------------------------------------
    def prepare(self) -> None:
        L = self.layers
        self.cls: dict[str, np.ndarray] = {}  # what a view shows at each pixel: 0 nothing, 1 body, 2 hair, 3 accessory
        self.skin_cols = {tuple(int(k) for k in px[:3]) for v in VIEWS for px in L["body"][v][opaque(L["body"][v]) & ~ink_mask(L["body"][v])]}
        self.img: dict[str, dict[int, np.ndarray]] = {}  # view -> class -> colours, outlines filled in
        self.mask: dict[str, dict[str, np.ndarray]] = {}
        self.partmap: dict[str, np.ndarray] = {}  # view -> which rig part each body pixel belongs to
        body_grid = np.zeros_like(self.grid)
        body_template(body_grid)
        for v in VIEWS:
            comp = np.zeros((FH, FW), bool)
            for layer in ("body", "outfit", "hair", "acc"):
                if layer in L:
                    comp |= opaque(L[layer][v])
            keep: dict[str, np.ndarray] = {}
            fill: dict[str, np.ndarray] = {}  # ink that becomes volume in the nearest fill colour
            for layer in ("body", "outfit", "hair", "acc"):
                if layer not in L:
                    continue
                im = L[layer][v]
                op, ink = opaque(im), ink_mask(im)
                outer = ink & touches(~comp)  # on the silhouette of the whole figure
                edge = ink & ~outer & touches(~op)  # where this layer ends on top of another
                soft = ink & ~outer & ~edge & touches(outer | edge, False)  # anti-aliasing beside an outline
                if layer == "acc" and self.literal_acc:
                    keep[layer], fill[layer] = op, np.zeros_like(op)
                elif layer == "acc":
                    keep[layer], fill[layer] = op & ~edge, outer | (soft & ~edge)  # a hat's lower outline is only shading
                elif layer == "body":
                    keep[layer], fill[layer] = op, ink  # eye sockets, chin line: all skin
                else:
                    keep[layer], fill[layer] = op, outer | edge | soft
            body_op = keep["body"]
            head_rows = np.zeros((FH, FW), bool)
            head_rows[:HEAD_ROWS] = True
            skin_in = body_op & ~(ink_mask(L["body"][v]) & touches(~body_op)) & head_rows
            hair = keep.get("hair", np.zeros((FH, FW), bool))
            acc = keep.get("acc", np.zeros((FH, FW), bool))
            cls = np.zeros((FH, FW), np.uint8)
            cls[body_op | (keep["outfit"] if "outfit" in keep else False)] = 1
            cls[hair] = 2
            cls[acc] = 3
            self.cls[v] = cls
            self.mask[v] = dict(skin=skin_in, hair=hair, acc=acc)

            # colours per class
            imgs: dict[int, np.ndarray] = {}
            # body parts: outfit over body, outline filled from the same rig part
            bc = L["body"][v].copy()
            bfill = fill["body"].copy()
            if "outfit" in L:
                o = keep["outfit"]
                bc[o] = L["outfit"][v][o]
                bfill = (bfill & ~o) | (fill["outfit"] & o)
            part = np.zeros((FH, FW), np.uint8)
            for y in range(HEAD_ROWS, FH):
                for px in range(FW):
                    for x, z in ray(v, px):
                        if body_grid[y, x, z]:
                            part[y, px] = body_grid[y, x, z]
                            break
            bfill |= ink_mask(bc) & ~head_rows  # the hem's shadow line, the gap between the legs: not paint on a round body
            valid = (body_op | (keep["outfit"] if "outfit" in keep else False)) & ~bfill
            self.partmap[v] = part
            body_img = recolour(bc, bfill & (part > 0), valid & (part > 0), part)
            # the skull: the body layer with every outline pixel filled as skin
            skin_ok = body_op & ~fill["body"] & head_rows
            head_img = recolour(L["body"][v], fill["body"] & head_rows, skin_ok)
            body_img[:HEAD_ROWS] = head_img[:HEAD_ROWS]
            imgs[1] = body_img
            for c, layer in ((2, "hair"), (3, "acc")):
                if layer in L:
                    imgs[c] = recolour(L[layer][v], fill[layer], keep[layer] & ~fill[layer])
            self.img[v] = imgs

    # ---- 3D --------------------------------------------------------------
    def build(self) -> None:
        g, M = self.grid, self.mask
        body_template(g)
        skull = np.zeros_like(g, bool)
        hull = np.zeros_like(g, bool)
        for y in range(NY):
            # skull: front silhouette x side silhouette
            if y < HEAD_ROWS:
                s = np.outer(M["F"]["skin"][y], M["R"]["skin"][y])
                skull[y] = round_plan(s)
            # shell hull: each half of the head answers to the views that look at it
            plan = np.zeros((NX, NZ), bool)
            for x in range(NX):
                for z in range(NZ):
                    fb, side = ("F" if z >= MID else "B"), ("R" if x < MID else "L")
                    a = M[fb]["hair"][y, view_px(fb, x, z)] or M[fb]["acc"][y, view_px(fb, x, z)] or (y < HEAD_ROWS and M[fb]["skin"][y, view_px(fb, x, z)])
                    b = M[side]["hair"][y, view_px(side, x, z)] or M[side]["acc"][y, view_px(side, x, z)] or (y < HEAD_ROWS and M[side]["skin"][y, view_px(side, x, z)])
                    plan[x, z] = a and b
            hull[y] = round_plan(plan)
        # hair that hangs below the head curves with it instead of spreading into a flat curtain
        footprint = hull[12:HEAD_ROWS].any(0)
        hull[HEAD_ROWS:] &= footprint
        shell = hull & ~skull & (g == EMPTY)
        g[skull] = SKULL

        # cut the shell away wherever a view looks at skin (or clothes)
        for v in VIEWS:
            for y in range(NY):
                for px in range(FW):
                    if self.cls[v][y, px] != 1:
                        continue
                    cells = ray(v, px)
                    stop = next((i for i, (x, z) in enumerate(cells) if g[y, x, z] != EMPTY), NX // 2)
                    for x, z in cells[:stop]:
                        shell[y, x, z] = False

        # label the shell by what the views see of it, and stand a voxel proud of
        # the surface for every hair / accessory pixel the hull did not reach
        kind = np.zeros_like(g)
        votes = np.zeros((NY, NX, NZ, 2), np.int16)
        for v in VIEWS:
            sx, sz = step_toward_viewer(v)
            for y in range(NY):
                for px in range(FW):
                    c = self.cls[v][y, px]
                    if c < 2:
                        continue
                    hit = next(((x, z) for x, z in ray(v, px) if g[y, x, z] != EMPTY or shell[y, x, z]), None)
                    if hit is None:
                        self.notes.append(f"{v} ({px},{y}) has nothing behind it")
                        continue
                    x, z = hit
                    if not shell[y, x, z]:
                        x, z = x + sx, z + sz
                        if not (0 <= x < NX and 0 <= z < NZ):
                            continue
                        shell[y, x, z] = True
                    votes[y, x, z, c - 2] += 1
        kind[shell & (votes[..., 1] > 0) & (votes[..., 1] >= votes[..., 0])] = ACC
        kind[shell & (kind == 0) & (votes[..., 0] > 0)] = HAIR
        # voxels no view sees take the label of the nearest one that is seen
        todo = shell & (kind == 0)
        known = np.argwhere(kind > 0)
        for y, x, z in np.argwhere(todo):
            if not len(known):
                kind[y, x, z] = HAIR
                continue
            d = ((known - (y, x, z)) ** 2).sum(1)
            ky, kx, kz = known[d.argmin()]
            kind[y, x, z] = kind[ky, kx, kz]
        g[shell] = kind[shell]
        if self.brimmed:
            self.thin_brim()
        self.cover_skull()

    def thin_brim(self) -> None:
        """A brimmed hat is drawn from above, so its brim covers four or five rows of
        every view and the hull turns it into a thick drum. Rebuild it as what it
        is: a crown that hugs the head, and one flat ring where the brim is widest."""
        g = self.grid
        area = [(int((g[y] == ACC).sum()), y) for y in range(NY)]
        top = max(area)[0]
        brim = max(y for a, y in area if a == top)  # the widest slice; the lowest, if several tie
        has_hair = (g == HAIR).any()
        for y in range(NY):
            if y == brim or not (g[y] == ACC).any():
                continue
            head = g[y] == SKULL
            if y < brim:
                if not head.any():
                    continue  # the crown above the skull is already slim
                # crown: no wider than the head it sits on; its outer skin is the hat
                g[y][g[y] == ACC] = EMPTY
                bare = head & touches(~head, True)
                g[y][bare] = ACC
            else:
                # below the brim the views only saw its drooping edge: what is there is the fringe
                ring = (g[y] == ACC) & touches(head, False)
                g[y][g[y] == ACC] = EMPTY
                g[y][ring] = HAIR if has_hair else EMPTY

    def cover_skull(self) -> None:
        """Skin may only show where a view shows skin: cap every other bare skull face."""
        g = self.grid
        if not np.isin(g, (HAIR, ACC)).any():
            return
        shell = np.argwhere(np.isin(g, (HAIR, ACC)))
        add: list[tuple[int, int, int]] = []
        for y, x, z in np.argwhere(g == SKULL):
            for d, (dx, dy, dz) in enumerate(DIRS):
                if d == 3:
                    continue  # the chin stays bare
                ny, nx, nz = y - dy, x + dx, z + dz
                if not (0 <= ny < NY and 0 <= nx < NX and 0 <= nz < NZ) or g[ny, nx, nz] != EMPTY:
                    continue
                if d != 2:
                    v = next(k for k in VIEWS if view_dir(k) == d)
                    px = view_px(v, x, z)
                    hit = next(((cx, cz) for cx, cz in ray(v, px) if g[y, cx, cz] != EMPTY), None)
                    if hit == (x, z) and self.cls[v][y, px] < 2:
                        continue  # this view really does look at skin here
                add.append((ny, nx, nz))
        for y, x, z in add:
            d = ((shell - (y, x, z)) ** 2).sum(1)
            sy, sx, sz = shell[d.argmin()]
            g[y, x, z] = g[sy, sx, sz]

    # ---- smooth figure ------------------------------------------------------
    def smooth(self) -> None:
        """Turn the voxel understanding of the character into smooth, coloured meshes."""
        self.palette: list[tuple[int, int, int]] = []
        self.pal_index: dict[tuple[int, int, int], int] = {}
        head = self.head_fields()
        body = body_fields()
        ao = self.occlusion(head, body)
        self.meshes: dict[str, Mesh] = {}

        # ---- head: skin, hair and hat are one surface, split by material and then by tone
        skin = self.skin_tones()
        hair = self.tones(lambda v: (self.img[v][2], self.cls[v] == 2) if 2 in self.img[v] else None, PAINT_L_HAIR)
        acc = self.tones(lambda v: (self.img[v][3], self.cls[v] == 3) if 3 in self.img[v] else None)
        mats = [(head.skin, skin, head.skin)]
        if hair.labels:
            mats.append((head.hair, hair, head.cover))
        if self.hat:
            mats.append((head.acc, head.hat_paint, head.hat))
        elif acc.labels and not self.literal_acc:
            mats.append((head.acc, acc, head.cover))
        self.skin_tone = skin.commonest()
        m = build_mesh(head.total, head.lo, head.hi, CELL["head"], mats, ao, BUDGET["head"])
        if self.literal_acc and "acc" in self.layers:
            self.glasses(m, head, ao)
        self.meshes["head"] = m
        self.eyes = self.eye_decal(head)

        # ---- body: one outfit-coloured surface per rig part (the neck is skin), the paints shared by all
        fold = self.folding([(self.img[v][1], (self.partmap[v] > 0) & (self.cls[v] == 1)) for v in VIEWS])
        for name, kind in (("torso", TORSO), ("arm0", ARM0), ("arm1", ARM1), ("leg0", LEG0), ("leg1", LEG1)):
            tone = self.tones(lambda v, kind=kind: (self.img[v][1], (self.partmap[v] == kind) & (self.cls[v] == 1)), to=fold, snap=True)
            mats = [(body[name], tone, body[name])]
            if name == "torso":
                mats.append((body["neck"], Tones.single(self.skin_tone), body["neck"]))
            lo, hi = BODY_BOX[name]
            total = (lambda P, fs=[m[0] for m in mats]: np.maximum.reduce([f(P) for f in fs]))
            m = build_mesh(total, np.array(lo, float), np.array(hi, float), CELL[name], mats, ao, BUDGET[name])
            if name.startswith("leg"):
                # round the sole's rim the normals turn downward; level them, so the outline shell
                # (pushed out along the normals) does not poke out under the shoe
                flat = np.hypot(m.nrm[:, 0], m.nrm[:, 2])
                rim = (m.pos[:, 1] < 0.45) & (m.nrm[:, 1] < 0) & (flat > 0.25)
                m.nrm[rim, 1] = 0
                m.nrm[rim] /= np.linalg.norm(m.nrm[rim], axis=1, keepdims=True)
            self.meshes[name] = m

        # palette indices
        for m in list(self.meshes.values()) + ([self.eyes] if self.eyes else []):
            m.pal = np.array([self.pal(tuple(int(c) for c in rgb)) for rgb in m.rgb], np.uint8)

    def pal(self, c: tuple[int, int, int]) -> int:
        if c not in self.pal_index:
            self.pal_index[c] = len(self.palette)
            self.palette.append(c)
        return self.pal_index[c]

    def tones(self, pick, lightness: float | None = None, to: dict | None = None, snap: bool = False) -> "Tones":
        """The colour areas of one material, as each view draws them. The art paints
        every material in a ramp of light and shadow tones; on a lit, rounded figure
        those come out as camouflage blotches, so each ramp is first folded back into
        the one paint it shades (see `paints`; `to` hands in a ready folding). With
        `snap`, borders between garments are levelled (see `snap_bands`)."""
        views = {}
        for v in VIEWS:
            got = pick(v)
            if got is None:
                continue
            img, valid = got
            if valid.any():
                views[v] = (img[..., :3].copy(), valid)
        if to is None:
            to = self.folding([(img, valid) for img, valid in views.values()], lightness)
        for img, valid in views.values():
            ys, xs = np.nonzero(valid)
            for y, x in zip(ys, xs):
                img[y, x] = to[tuple(int(k) for k in img[y, x])]
        if snap:
            self.snap_bands(views)
            self.despeckle(views)
        return Tones(views)

    def folding(self, pictures, lightness: float | None = None) -> dict:
        """Tone -> paint for every colour the (picture, mask) pairs show."""
        counts: dict[tuple[int, int, int], int] = {}
        for img, valid in pictures:
            for c in map(tuple, img[valid][:, :3].tolist()):
                counts[c] = counts.get(c, 0) + 1
        to = paints(counts, PAINT_L if lightness is None else lightness, self.skin_cols)
        to.update({c: self.skin_paint for c in to if c in self.skin_cols})  # hands are the face's colour
        return to

    def snap_bands(self, views: dict) -> None:
        """Clothes meet in level seams (shirt over trousers, trousers over shoes), but
        the views do not agree to the row where a seam is, so the seam would wander
        up and down round the body. Each row gets the garment most of the views show
        there, and a garment that strays a row over a seam into its neighbour's band
        is put back. Small things on top (a tie, a collar, buttons) are left alone."""
        rows: dict[int, dict] = {}
        for img, valid in views.values():
            for y, x in zip(*np.nonzero(valid)):
                c = tuple(int(k) for k in img[y, x])
                if c != self.skin_paint:
                    rows.setdefault(y, {}).setdefault(c, 0)
                    rows[y][c] += 1
        band = {y: max(cs, key=cs.get) for y, cs in rows.items()}
        for img, valid in views.values():
            for y, x in zip(*np.nonzero(valid)):
                c = tuple(int(k) for k in img[y, x])
                if y in band and c != band[y] and c != self.skin_paint and c in (band.get(y - 1), band.get(y + 1)):
                    img[y, x] = band[y]

    def despeckle(self, views: dict) -> None:
        """A light fleck of a pixel or two on a garment is the art's highlight (a fold,
        a glint), not a pattern; on a lit, rounded figure it reads as a stain, so it
        takes the colour round it. Darker details and anything bigger (a tie, a
        collar, a print) stay."""
        for img, valid in views.values():
            h, w = valid.shape
            seen = np.zeros_like(valid)
            for y, x in zip(*np.nonzero(valid)):
                if seen[y, x]:
                    continue
                c = tuple(int(k) for k in img[y, x])
                group, stack, around = [], [(y, x)], {}
                seen[y, x] = True
                while stack:
                    py, px = stack.pop()
                    group.append((py, px))
                    for qy, qx in ((py + 1, px), (py - 1, px), (py, px + 1), (py, px - 1)):
                        if 0 <= qy < h and 0 <= qx < w and valid[qy, qx]:
                            d = tuple(int(k) for k in img[qy, qx])
                            if d != c:
                                around[d] = around.get(d, 0) + 1
                            elif not seen[qy, qx]:
                                seen[qy, qx] = True
                                stack.append((qy, qx))
                if len(group) > SPECK or not around or c == self.skin_paint:
                    continue
                host = max(around, key=around.get)
                if host == self.skin_paint:
                    continue
                fleck, base = oklab(np.array([c, host]))
                if 0 < fleck[0] - base[0] < SPECK_L and np.hypot(*(fleck[1:] - base[1:])) < SPECK_C:
                    for py, px in group:
                        img[py, px] = host

    def skin_tones(self) -> "Tones":
        """The bare head: one skin tone all over, and on the front the art's rosy cheeks."""
        views, counts = {}, {}
        for v in VIEWS:
            valid = (self.cls[v] == 1) & HEAD_MASK
            if valid.any():
                views[v] = (self.img[v][1][..., :3].copy(), valid)
                for c in map(tuple, views[v][0][valid].tolist()):
                    counts[c] = counts.get(c, 0) + 1
        if not counts:
            return Tones({})
        skin = self.skin_paint = max(counts, key=counts.get)
        lab = oklab(np.array(list(counts), float))
        chroma = np.hypot(lab[:, 1], lab[:, 2])
        rosy = list(counts)[int(chroma.argmax())]
        blush = tuple(int(round(s + (r - s) * BLUSH)) for s, r in zip(skin, rosy))
        for v, (img, valid) in views.items():
            cheek = valid & (img == rosy).all(-1) if v == "F" and rosy != skin else np.zeros_like(valid)
            img[valid] = skin
            img[cheek] = blush
        # the cheeks are drawn in the art's own two rosy tones: the soft one round them, the strong one in the middle
        cheeks = {rosy} if rosy != skin else set()
        if cheeks:
            softer = [c for c, l in zip(counts, lab) if c not in (skin, rosy) and l[0] >= lab[list(counts).index(rosy)][0] and np.hypot(l[1], l[2]) > np.hypot(*oklab(np.array([skin], float))[0, 1:])]
            if softer:
                cheeks.add(max(softer, key=lambda c: float(np.hypot(*oklab(np.array([c], float))[0, 1:]))))
        for c, n in counts.items():
            log_tone(blush if c in cheeks else skin, c, n)
        return Tones(views)

    # ---- head ----------------------------------------------------------------
    def head_fields(self) -> "Head":
        g = to_model(self.grid)
        skull, hair, acc = g == SKULL, g == HAIR, g == ACC
        if self.literal_acc:
            acc = np.zeros_like(acc)  # glasses are laid on the face afterwards
        cover = hair | acc
        # The hair-and-hat piece is solid right through the head beneath it, so it
        # meets the face along a clean edge instead of being a paper-thin shell.
        centre = (np.argwhere(skull) + 0.5).mean(0)
        under = covered(skull, cover, centre)
        piece = cover | under
        if self.hat:
            return self.hat_head(skull, hair, acc, piece, centre)
        base, thin = split_thin(piece)
        # a one-voxel layer on the very top (the tip of a crown) is part of the bulk's taper, not a plate
        top = max(y for y in range(NY) if base[:, y, :].any()) if base.any() else NY
        cap = thin.copy()
        cap[:, : top + 1, :] = False
        base |= cap
        thin &= ~cap
        # The bulk of the head is rebuilt row by row as rounded plans that swell and
        # shrink smoothly with height: no stair-steps to begin with. `outer` is the
        # whole head, hair and hat included; `skull` is the bare head.
        outer = blur(loft(skull | base, 2.4, PUFF, 0.8), SIGMA_COVER * R)
        S = blur(loft(skull, 2.6, SKULL_GROW, 0.6, CHIN_DROP), SIGMA_SKULL * R)
        outer = np.maximum(outer, S + 0.03)  # hair never dips below the scalp
        fields = [blur(fine(hair), 0.7 * R), blur(fine(acc), 0.7 * R)]
        T = None
        # A hat's brim keeps its own thin shape, as far as it stands clear of the bulk.
        # (Thin bits of hair are the pixel noise of a spiky outline: the rounded bulk speaks for them.)
        cx, cy, cz = np.indices(thin.shape) + 0.5
        clear = sample(outer, np.stack([cx.ravel(), cy.ravel(), cz.ravel()], 1)).reshape(thin.shape) < THIN_CLEAR
        thin &= acc
        tip = thin & clear
        for d in DIRS:
            tip |= np.roll(thin & clear, d, (0, 1, 2)) & thin  # and one voxel back toward the head
        thin = components(tip, BRIM_LEAST)
        self.thin = thin
        if thin.any():
            # the brim as a rounded plate right through the head, so it grows out of the surface all the way round
            T = blur(loft(thin, 2.2, 0.15, 0.3), SIGMA_THIN * R)

        def inward(F, P):
            """Strongest value of F from P down toward the middle of the head."""
            d = P - centre
            d /= np.maximum(np.linalg.norm(d, axis=1, keepdims=True), 1e-6)
            return np.maximum.reduce([sample(F, P - d * t) for t in (0.0, 0.6, 1.2, 1.8, 2.4)])

        line = hairline(skull, piece, centre)

        def cover_shape(P):
            c = np.minimum(sample(outer, P), line(P))
            if T is not None:
                c = np.maximum(c, sample(T, P))
            return c - 0.5

        occ = np.argwhere(skull | cover)
        h = Head()
        h.centre = centre
        h.lo = occ.min(0) - 1.6
        h.hi = occ.max(0) + 2.6
        h.skin = lambda P: sample(S, P) - 0.5
        h.cover = cover_shape
        # one surface for hair and hat; whichever has more of itself nearby wins the colour
        h.hair = lambda P: cover_shape(P) + 0.1 * inward(fields[0], P)
        h.acc = lambda P: cover_shape(P) + 0.1 * inward(fields[1], P)
        # the inside corner under the hair's lip is filleted a little: surface nets draw a sharp crease as a staircase
        h.total = lambda P: smax(h.skin(P), cover_shape(P), FILLET)
        return h

    def hat_head(self, skull: np.ndarray, hair: np.ndarray, acc: np.ndarray, piece: np.ndarray, centre: np.ndarray) -> "Head":
        """A head under a hat: the hair as usual, running on under the hat over all
        the scalp the art covers, and the hat built from a few parts sized off its
        art (see brim_hat and dino_cap): carved from the views, a hat drawn from
        above comes out a lump."""
        S = blur(loft(skull, 2.6, SKULL_GROW, 0.6, CHIN_DROP), SIGMA_SKULL * R)
        outer = np.maximum(blur(loft(skull | hair, 2.4, PUFF, 0.8), SIGMA_COVER * R), S + 0.03)
        line = hairline(skull, piece, centre)
        hat, paint = (self.brim_hat if self.hat == "brim" else self.dino_cap)(skull, acc, outer, S, centre)
        h = Head()
        h.centre = centre
        occ = np.argwhere(skull | hair | acc)
        h.lo = occ.min(0) - 2.6
        h.hi = occ.max(0) + 2.6
        h.skin = lambda P: sample(S, P) - 0.5
        h.hair = lambda P: np.minimum(sample(outer, P), line(P)) - 0.5
        h.cover = h.hair
        h.hat = lambda P: sample(hat, P) - 0.5
        h.acc = h.hat
        h.hat_paint = paint
        h.total = lambda P: smax(smax(h.skin(P), h.hair(P), FILLET), h.hat(P), FILLET)
        return h

    def hat_paints(self) -> tuple[tuple, list]:
        """The hat's main paint and its other paints, most chromatic first."""
        counts: dict = {}
        for v in VIEWS:
            im = self.layers["acc"][v]
            for c in map(tuple, im[opaque(im) & ~ink_mask(im)][:, :3].tolist()):
                counts[c] = counts.get(c, 0) + 1
        fold = paints(counts, PAINT_L_HAIR)
        share: dict = {}
        for c, p in fold.items():
            share[p] = share.get(p, 0) + counts[c]
        main = max(share, key=share.get)
        rest = sorted((p for p in share if p != main), key=lambda p: -float(np.hypot(*oklab(np.array([p]))[0, 1:])))
        return main, rest

    def brim_hat(self, skull, acc, outer, S, centre):
        """A crown that sits on the head and a flat brim round it, its sides turned up
        a little; a band of the hat's brightest paint where crown meets brim, and the
        brim's underside a shade darker. Heights and the brim's reach come from the art."""
        F, Rv = self.layers["acc"]["F"], self.layers["acc"]["R"]
        rows = np.nonzero(opaque(F).any(1))[0]
        top, bottom = int(rows.min()), int(rows.max())
        wide = max(range(top, bottom + 1), key=lambda r: opaque(F)[r].sum())
        xs, zs = np.nonzero(opaque(F)[wide])[0], np.nonzero(opaque(Rv)[max(range(top, bottom + 1), key=lambda r: opaque(Rv)[r].sum())])[0]
        bx, ha = (xs.min() + xs.max() + 1) / 2, (xs.max() + 1 - xs.min()) / 2
        bz, hc = (zs.min() + zs.max() + 1) / 2, (zs.max() + 1 - zs.min()) / 2
        y_low = NY - bottom - 1 + 0.3  # underside of the brim
        y_band = y_low + BRIM_THICK  # top of the brim, foot of the crown
        # the crown is as wide as the hair it sits on, at the height it sits
        def reach(d):
            p = np.array([centre[0], y_band + 0.6, centre[2]])
            for t in np.arange(0, 12, 0.05):
                if sample(outer, (p + d * t)[None])[0] < 0.5:
                    return t
            return 12.0
        a0 = max(reach(np.array((1.0, 0, 0))), reach(np.array((-1.0, 0, 0)))) + CROWN_MARGIN
        zf, zb = reach(np.array((0, 0, 1.0))), reach(np.array((0, 0, -1.0)))
        c0 = (zf + zb) / 2 + CROWN_MARGIN
        cx, cz = centre[0], centre[2] + (zf - zb) / 2
        # the art draws the head as wide as the brim; on a real head the brim stands well out past the crown
        ha, hc = max(ha, a0 + BRIM_OUT), max(hc, c0 + BRIM_OUT)
        bx, bz = cx, cz
        skull_top = max(y for y in range(NY) if skull[:, y, :].any()) + 1
        y_top = skull_top + PUFF + CROWN_HEADROOM
        a1, c1 = a0 * CROWN_TAPER, c0 * CROWN_TAPER
        X, Y, Z = fine_coords(skull.shape)
        t = np.clip((Y - y_band) / (y_top - y_band), 0, 1)
        a, c = a0 + (a1 - a0) * t**1.4, c0 + (c1 - c0) * t**1.4
        k = ((np.abs(X - cx) / a) ** CROWN_POWER + (np.abs(Z - cz) / c) ** CROWN_POWER) ** (1 / CROWN_POWER)
        # the top is creased front to back, as a cowboy's or a detective's hat is
        roof = y_top - CREASE * np.exp(-(((X - cx) / (0.42 * a1)) ** 2)) * np.clip(1 - np.abs(Z - cz) / (c1 + 0.8), 0, 1)
        crown = smin(smin((1 - k) * np.minimum(a, c), roof - Y, 1.6), Y - (y_low - 0.5), 0.3)
        kb = ((np.abs(X - bx) / ha) ** 2.3 + (np.abs(Z - bz) / hc) ** 2.3) ** (1 / 2.3)
        mid = y_low + BRIM_THICK / 2 + BRIM_CURL * np.clip(np.abs(X - bx) / ha, 0, 1) ** 2.5
        brim = smin((1 - kb) * min(ha, hc), BRIM_THICK / 2 - np.abs(Y - mid), 0.3)
        H = blur(np.clip(0.5 + smax(crown, brim, 0.5) / 1.1, 0, 1), 0.3 * R)

        main, rest = self.hat_paints()
        band = rest[0] if rest else main
        under = tuple(int(v) for v in from_oklab(oklab(np.array([main]))[0] - (0.09, 0, 0))[0])

        def rule(P, N):
            kk = ((np.abs(P[:, 0] - cx) / (a0 + 0.25)) ** CROWN_POWER + (np.abs(P[:, 2] - cz) / (c0 + 0.25)) ** CROWN_POWER) ** (1 / CROWN_POWER)
            on_band = np.minimum(np.minimum(P[:, 1] - (y_band - 0.2), y_band + BAND_TALL - P[:, 1]), (1.0 - kk) * 3)
            below = np.minimum(-N[:, 1] - 0.35, (y_band - P[:, 1]) * 2)
            out = np.full((len(P), 3), 0.5, np.float32)
            out[:, 1] = 0.5 + 0.5 * np.clip(on_band * 5, -1, 1)
            out[:, 2] = 0.5 + 0.5 * np.clip(below * 5, -1, 1)
            return out

        return H, Paint([main, band, under], rule)

    def dino_cap(self, skull, acc, outer, S, centre):
        """A cap made as a little dinosaur's head: a dome over the hair, the snout
        for a peak (its front edge lined with teeth), two eyes above it and a row
        of spikes over the top and down the back."""
        front = max(z for z in range(NZ) if skull[:, :, z].any()) + 1  # face of the skull
        bill = acc.copy()
        bill[:, :, : front - 1] = False
        dome_vox = acc & ~bill
        dome_vox[:, : NY - HEAD_ROWS + 4, :] = False  # the strap down the back of the neck is left off
        under = covered(skull, dome_vox, centre)
        line = hairline(skull, dome_vox | under, centre)
        dome = np.maximum(blur(loft(skull | dome_vox, 2.4, PUFF + CAP_SLACK, 0.8), SIGMA_COVER * R), outer + 0.08)
        X, Y, Z = fine_coords(skull.shape)
        P = np.stack([X.ravel(), Y.ravel(), Z.ravel()], 1)
        D = np.minimum(dome.ravel(), line(P)) - 0.5  # the dome as an occupancy level
        # the snout: a rounded slab where the art's bill is, its front rounded in plan, reaching back into the dome
        b = np.argwhere(bill)
        lo, hi = b.min(0).astype(float), b.max(0) + 1.0
        bc = np.array([centre[0], hi[1] - SNOUT_TALL / 2 - 0.4, (front - 2.0 + hi[2] + SNOUT_REACH) / 2])
        bh = np.array([min((hi[0] - lo[0]) / 2, SNOUT_WIDE), SNOUT_TALL / 2, (hi[2] + SNOUT_REACH - front + 2.0) / 2])

        def snout_f(Q):
            q = np.abs(Q - bc)
            k = ((q[:, 0] / bh[0]) ** 2.4 + (np.maximum(Q[:, 2] - bc[2], 0) / bh[2]) ** 2.4) ** (1 / 2.4)
            side = np.minimum((1 - k) * min(bh[0], bh[2]), bh[2] - q[:, 2] + 2.0)
            return smin(side, bh[1] - q[:, 1] - 0.25 * ((Q[:, 2] - bc[2]) / bh[2]).clip(0, 1), SNOUT_ROUND)

        snout = snout_f(P)
        lo[1], hi[2] = bc[1] - bh[1], bc[2] + bh[2]
        hi[1] = bc[1] + bh[1]
        # eyes: on the dome, above the snout
        eyes = []
        for side in (-1, 1):
            e = np.array([centre[0] + side * EYE_GAP, hi[1] + 0.7, 0.0])
            e[2] = march(lambda q: sample(dome, q) - 0.5, e * (1, 1, 0) + (0, 0, centre[2]), np.array((0, 0, 1.0)))[2] - 0.15
            eyes.append(e)
        # spikes over the top and down the back, on the dome's crest
        spikes = []
        for ang, size in zip(SPIKE_ANGLES, SPIKE_SIZES):
            d = np.array((0.0, np.sin(np.radians(ang)), np.cos(np.radians(ang))))
            base = march(lambda q: sample(dome, q) - 0.5, centre, d)
            spikes.append((base - d * 0.6, base + d * size * SPIKE_LONG, size * SPIKE_FAT))
        fields = [D * 1.6, snout, *[f_ellipsoid(P, e, (0.85, 0.9, 0.62)) for e in eyes]]
        fields += [f_capsule(P, a, z, r, 0.1) for a, z, r in spikes]
        d = fields[0]
        for f in fields[1:]:
            d = smax(d, f, 0.3)
        H = blur(np.clip(0.5 + d.reshape(X.shape) / 1.1, 0, 1), 0.3 * R)

        main, rest = self.hat_paints()
        labs = oklab(np.array([main] + rest))
        light = [p for p, l in zip(rest, labs[1:]) if l[0] > labs[0][0] + 0.04 and l[0] < 0.88]
        white = max([main] + rest, key=lambda p: oklab(np.array([p]))[0, 0])
        dark = INK[0]
        light = light[0] if light else tuple(int(v) for v in from_oklab(labs[0] + (0.08, 0, 0))[0])
        bfront, blow = hi[2], lo[1]

        def rule(Q, N):
            out = np.full((len(Q), 4), 0.5, np.float32)
            on_snout = snout_f(Q) + 0.2
            out[:, 1] = 0.5 + 0.5 * np.clip(on_snout * 4, -1, 1)
            # teeth: a row of points hanging from a line across the front of the snout
            tooth = 1 - 2 * np.abs(((Q[:, 0] - bc[0]) / TOOTH_W + 0.5) % 1 - 0.5)  # 1 mid-tooth, 0 between
            jaw = bc[1] + TOOTH_LINE
            teeth = np.minimum.reduce([jaw - Q[:, 1], Q[:, 1] - (jaw - TOOTH_TALL * tooth), Q[:, 2] - (bfront - 2.2), bh[0] - 1.0 - np.abs(Q[:, 0] - bc[0])])
            spike = np.maximum.reduce([f_capsule(Q, a, z, r, 0.1) + 0.12 for a, z, r in spikes])
            eye = np.maximum.reduce([f_ellipsoid(Q, e, (0.85, 0.9, 0.62)) + 0.12 for e in eyes])
            out[:, 2] = 0.52 + 0.5 * np.clip(np.maximum.reduce([teeth * 5, spike * 4, eye * 4]), -1, 1)  # (white wins a tie with the snout)
            pupil = np.maximum.reduce([0.5 - np.linalg.norm((Q - (e + (0, 0.0, 0.5))) / (1, 1.25, 1), axis=1) for e in eyes])
            out[:, 3] = 0.5 + 0.5 * np.clip(pupil * 6, -1, 1)
            return out

        return H, Paint([main, light, white, dark], rule)

    def occlusion(self, head: "Head", body: dict) -> "callable":
        """How much of the sky a point just above the surface cannot see (0 open .. 1 buried)."""
        n = (np.array((NX, NY, NZ)) + 2 * PAD) * R
        ii = np.indices(tuple(n)).reshape(3, -1).T
        P = (ii + 0.5) / R - PAD
        solid = np.zeros(len(P), bool)
        box = ((P > head.lo) & (P < head.hi)).all(1)
        solid[box] = head.total(P[box]) > 0
        low = P[:, 1] < 12  # the body lives down here
        if low.any():
            Q = P[low]
            b = np.maximum.reduce([f(Q) for f in body.values()]) > 0
            solid[low] |= b
        occ = solid.reshape(tuple(n)).astype(np.float32)
        near = blur(occ, 1.0 * R)
        far = blur(occ, 2.2 * R)

        def ao(P: np.ndarray, N: np.ndarray) -> np.ndarray:
            o = 0.6 * sample(near, P + N * 0.9) + 0.4 * sample(far, P + N * 2.0)
            return np.clip(1.0 - AO_GAIN * np.maximum(o - AO_OPEN, 0), AO_FLOOR, 1.0)

        return ao

    @staticmethod
    def on_face(head: "Head", X: np.ndarray, Y: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        """Drop points (x, height) onto the front of the bare head: positions and outward normals."""
        lo = np.full(len(X), head.centre[2])
        hi = np.full(len(X), NZ + PAD - 0.5)
        for _ in range(24):
            mid = (lo + hi) / 2
            inside = head.skin(np.stack([X, Y, mid], 1)) > 0
            lo, hi = np.where(inside, mid, lo), np.where(inside, hi, mid)
        P = np.stack([X, Y, (lo + hi) / 2], 1)
        N = -gradient(head.skin, P)
        N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-9)
        return P, N

    def glasses(self, m: "Mesh", head: "Head", ao) -> None:
        """Glasses, laid on the face in low relief: a rounded lens for every group of
        lens pixels, a dark rim round each, a bridge between them and the stubs of
        the arms. Pixels of another colour inside a lens become its glint."""
        im = self.layers["acc"]["F"]
        op = opaque(im) & HEAD_MASK
        ink = op & ink_mask(im)
        lenses = pixel_groups(op & ~ink)
        if not lenses:
            return
        inks = [tuple(int(c) for c in im[y, x, :3]) for y, x in np.argwhere(ink)]
        frame = max(set(inks), key=inks.count) if inks else INK[1]
        pos, nrm, rgb, tri = [], [], [], []
        base = len(m.pos)

        def add(X, Y, T, colour, lift):
            nonlocal base
            P, N = self.on_face(head, X, Y)
            pos.append(P + N * lift)
            nrm.append(N)
            rgb.extend([colour] * len(P))
            tri.extend((np.asarray(T) + base).tolist())
            base += len(P)

        def oval(cx, cy, inner, outer, colour, lift, rings):
            th = np.linspace(0, 2 * np.pi, GLASS_STEPS, endpoint=False)
            ux = np.sign(np.cos(th)) * np.abs(np.cos(th)) ** (2 / GLASS_POWER)
            uy = np.sign(np.sin(th)) * np.abs(np.sin(th)) ** (2 / GLASS_POWER)
            k = np.linspace(0, 1, rings + 1)[:, None]
            X = cx + ux[None, :] * (inner[0] + (outer[0] - inner[0]) * k)
            Y = cy + uy[None, :] * (inner[1] + (outer[1] - inner[1]) * k)
            T = []
            n = GLASS_STEPS
            for i in range(rings):
                for j in range(n):
                    a, b, c, d = i * n + j, (i + 1) * n + j, (i + 1) * n + (j + 1) % n, i * n + (j + 1) % n
                    T += [(a, b, c), (a, c, d)]
            add(X.ravel(), Y.ravel(), T, colour, lift)

        def bar(x0, y0, x1, y1, half, colour, lift):
            d = np.array((x1 - x0, y1 - y0))
            d /= max(np.linalg.norm(d), 1e-9)
            px, py = -d[1] * half, d[0] * half
            t = np.linspace(0, 1, 5)
            X = np.concatenate([x0 + (x1 - x0) * t - px, x0 + (x1 - x0) * t + px])
            Y = np.concatenate([y0 + (y1 - y0) * t - py, y0 + (y1 - y0) * t + py])
            T = []
            for j in range(4):
                a, b, c, d2 = j, j + 1, 5 + j + 1, 5 + j
                T += [(a, b, c), (a, c, d2)]
            add(X, Y, T, colour, lift)

        boxes = []
        for comp in lenses:
            ys, xs = comp[:, 0], comp[:, 1]
            cx, cy = (xs.min() + xs.max() + 1) / 2, 32 - (ys.min() + ys.max() + 1) / 2
            a, b = (xs.max() + 1 - xs.min()) / 2 * GLASS_GROW, (ys.max() + 1 - ys.min()) / 2 * GLASS_GROW
            cols = [tuple(int(c) for c in im[y, x, :3]) for y, x in comp]
            lens = max(set(cols), key=cols.count)
            oval(cx, cy, (0, 0), (a, b), lens, GLASS_LIFT, 3)
            oval(cx, cy, (a, b), (a + GLASS_RIM, b + GLASS_RIM), frame, GLASS_LIFT, 1)
            oval(cx, cy, (a + GLASS_RIM, b + GLASS_RIM), (a + GLASS_RIM + 0.1, b + GLASS_RIM + 0.1), frame, 0.0, 1)  # the rim's edge runs down to the skin
            for (y, x), c in zip(comp, cols):
                if c != lens:  # the glint, pulled a little toward the middle so it stays inside the lens
                    gx, gy = x + 0.5, 32 - (y + 0.5)
                    oval(gx + (cx - gx) * 0.25, gy + (cy - gy) * 0.25, (0, 0), (0.36, 0.36), c, GLASS_LIFT + 0.05, 2)
            boxes.append((cx, cy, a + GLASS_RIM, comp))
        boxes.sort(key=lambda b: b[0])
        iy, ix = np.nonzero(ink)
        for (c0, y0, r0, _), (c1, y1, r1, _) in zip(boxes, boxes[1:]):
            between = (ix + 0.5 > c0) & (ix + 0.5 < c1)
            y = 32 - (iy[between].mean() + 0.5) if between.any() else (y0 + y1) / 2
            bar(c0 + r0 - 0.15, y, c1 - r1 + 0.15, y, 0.2, frame, GLASS_LIFT)
        # arms: from each outer rim toward the outermost ink pixel on that side
        for (c, y, r, comp), side in ((boxes[0], -1), (boxes[-1], 1)):
            out = (ix + 0.5 - c) * side > r + 0.5
            if not out.any():
                continue
            k = np.argmax((ix[out] + 0.5 - c) * side)
            tx, ty = ix[out][k] + 0.5, 32 - (iy[out][k] + 0.5)
            row = 32 - (iy[(np.abs(ix + 0.5 - c) <= r + 0.6)].mean() + 0.5) if (np.abs(ix + 0.5 - c) <= r + 0.6).any() else y
            bar(c + side * (r - 0.15), row, tx + side * 0.3, ty, 0.2, frame, GLASS_LIFT)

        P, N = np.concatenate(pos), np.concatenate(nrm)
        T = np.array(tri, np.int64)
        a, b, c = (np.concatenate([m.pos, P])[T[:, i]] for i in range(3))
        T = T[np.linalg.norm(np.cross(b - a, c - a), axis=1) > 1e-6]
        m.ao = np.concatenate([m.ao, ao(P, N).astype(np.float32)])
        m.pos = np.concatenate([m.pos, P])
        m.nrm = np.concatenate([m.nrm, N])
        m.rgb = np.concatenate([m.rgb, np.array(rgb, np.uint8)])
        m.tri = np.concatenate([m.tri, T])

    def eye_decal(self, head: "Head") -> "Mesh | None":
        """The eyes: each group of eye pixels becomes one rounded oval lying on the face,
        just proud of the skin, banded with the colours of its pixel rows."""
        if "eyes" not in self.layers:
            return None
        im = self.layers["eyes"]["F"]
        op = opaque(im) & (self.cls["F"] == 1) & HEAD_MASK  # glasses or a fringe may cover them
        pos, nrm, rgb, tri = [], [], [], []
        base = 0
        for comp in pixel_groups(op):
            ys, xs = comp[:, 0], comp[:, 1]
            cx, cy = (xs.min() + xs.max() + 1) / 2, (ys.min() + ys.max() + 1) / 2
            a, b = (xs.max() + 1 - xs.min()) / 2 * EYE_WIDE, (ys.max() + 1 - ys.min()) / 2 * EYE_TALL
            rows = list(range(ys.min(), ys.max() + 1))
            for k, r in enumerate(rows):
                cols = [tuple(int(c) for c in im[r, x, :3]) for x in xs[ys == r]]
                colour = max(set(cols), key=cols.count)
                # this row's band of the oval; the first and last bands take the rounded ends
                v0 = -b if k == 0 else (r - cy)
                v1 = b if k == len(rows) - 1 else (r + 1 - cy)
                vs = np.linspace(v0, v1, EYE_STEPS + 1)
                us = np.linspace(-1, 1, EYE_STEPS + 1)
                half = a * np.maximum(1 - np.abs(vs / b) ** EYE_POWER, 0) ** (1 / EYE_POWER)
                U = half[:, None] * us[None, :]
                V = np.broadcast_to(vs[:, None], U.shape)
                P, N = self.on_face(head, cx + U.ravel(), 32 - (cy + V.ravel()))
                n = EYE_STEPS + 1
                for i in range(EYE_STEPS):
                    for j in range(EYE_STEPS):
                        q = (i * n + j, i * n + j + 1, (i + 1) * n + j + 1, (i + 1) * n + j)  # rows run downward, so this winds toward +z
                        tri += [(base + q[0], base + q[3], base + q[2]), (base + q[0], base + q[2], base + q[1])]
                pos.append(P + N * EYE_LIFT)
                nrm.append(N)
                rgb += [colour] * len(P)
                base += len(P)
        if not pos:
            return None
        self.eye_pix = self.eye_pixels(head, im, op)
        m = Mesh()
        m.pos, m.nrm = np.concatenate(pos), np.concatenate(nrm)
        m.rgb = np.array(rgb, np.uint8)
        m.ao = np.ones(len(m.pos), np.float32)
        t = np.array(tri, np.int64)
        a, b, c = (m.pos[t[:, i]] for i in range(3))
        m.tri = t[np.linalg.norm(np.cross(b - a, c - a), axis=1) > 1e-6]  # the pointed ends fold some to nothing
        return m

    def eye_pixels(self, head: "Head", im: np.ndarray, op: np.ndarray) -> list[dict]:
        """The eyes as the art draws them, for a figure drawn at the art's pixel size:
        each group of eye pixels, its colours row by row ("" where the group has
        no pixel) and the spot on the face it sits on (its middle, in voxels,
        relative to the head's pivot) with the face's outward normal there."""
        out = []
        for comp in pixel_groups(op):
            ys, xs = comp[:, 0], comp[:, 1]
            y0, x0 = int(ys.min()), int(xs.min())
            h, w = int(ys.max()) + 1 - y0, int(xs.max()) + 1 - x0
            px = [""] * (w * h)
            for y, x in comp:
                px[(y - y0) * w + (x - x0)] = "%02x%02x%02x" % tuple(int(c) for c in im[y, x, :3])
            cx, cy = x0 + w / 2, y0 + h / 2
            P, N = self.on_face(head, np.array([cx], float), np.array([32 - cy], float))
            at = P[0] - np.array(PIVOT["head"])
            out.append(dict(at=[round(float(c), 3) for c in at], n=[round(float(c), 3) for c in N[0]], w=w, h=h, px=px))
        return out

    # ---- writing ---------------------------------------------------------------
    def export(self, sheet: Path) -> dict:
        def pack(m: "Mesh") -> dict:
            if len(m.pos) > 65535:
                raise SystemExit(f"{self.name}: a part has {len(m.pos)} corners, too many for 16-bit indices")
            q = np.round(m.pos * UNIT).astype("<i2")
            n = np.clip(np.round(m.nrm * 127), -127, 127).astype(np.int8)
            data = q.tobytes() + n.tobytes() + m.tri.astype("<u2").tobytes()
            return dict(nv=len(m.pos), nt=len(m.tri), data=base64.b64encode(data).decode("ascii"))

        parts = [dict(name=p, pivot=list(PIVOT[p]), **pack(self.meshes[p])) for p in PARTS]
        return dict(
            v=4,
            name=self.name,
            origin=[8, 0, 8],
            unit=UNIT,
            parts=parts,
            # the figure's surface: the sprite's own four views, laid onto it (see sprite_views)
            sprite=sprite_views(sheet, self.layers.get("eyes")),
            tris=sum(len(m.tri) for m in self.meshes.values()),
        )


# ================================================================ the sprite's own views
SHEETS = Path(__file__).resolve().parent.parent / "public" / "assets" / "chars"


def nearest(src: np.ndarray, want: np.ndarray, row_bias: float = 1.0) -> np.ndarray:
    """For every `want` pixel, (row, col) of the nearest `src` pixel (rows weigh `row_bias`)."""
    sy, sx = np.nonzero(src)
    out = np.zeros(want.shape + (2,), int)
    if not len(sy):
        return out
    for y, x in zip(*np.nonzero(want)):
        d = (sx - x) ** 2 + ((sy - y) * row_bias) ** 2
        k = int(np.argmin(d))
        out[y, x] = (sy[k], sx[k])
    return out


def sprite_views(sheet: Path, eyes: dict | None) -> dict:
    """The four idle views of the character's own sheet, ready to be laid onto the
    figure from the camera's side (charpixel projects each view along its line of
    sight). Per art pixel two colours:
      * its paint: the sprite pixel, except that the outline round the silhouette
        takes the colour just inside it (the figure's own edge draws the outline),
        and the empty pixels round the figure take the nearest paint, so a figure
        a little larger than its sprite still finds a colour;
      * its outline: the ink the sprite draws round the silhouette nearest to it
        (LimeZu wraps hair and clothes in the darker ink, skin in the lighter one).
    Flags mark the sprite's own outline round the silhouette and where it is
    empty (the figure is trimmed to it).
    Interior lines, the eyes and every highlight stay as drawn. `blink` lists the
    eye pixels and their colour with the lids shut (the lower row in the eye's
    dark, the rest skin)."""
    a = np.array(Image.open(sheet).convert("RGBA"))[::2, ::2]  # the sheets store each art pixel 2x2
    ink_cols = {tuple(c) for c in INK}
    palette: list[tuple[int, int, int]] = []
    index: dict[tuple[int, int, int], int] = {}

    def pal(c) -> int:
        c = tuple(int(v) for v in c[:3])
        if c not in index:
            index[c] = len(palette)
            palette.append(c)
        return index[c]

    order = ("F", "R", "B", "L")
    px = bytearray()
    blink: list[list[int]] = []
    foot: list[int] = []
    for vi, v in enumerate(order):
        im = a[ROW_IDLE * FH : (ROW_IDLE + 1) * FH, VIEW_COL[v] * FW : (VIEW_COL[v] + 1) * FW]
        op = im[..., 3] > 0
        is_ink = op & np.array([[tuple(p[:3]) in ink_cols for p in row] for row in im])
        pad = np.pad(op, 1)
        around = np.zeros_like(op)  # a transparent pixel among the 8 round it
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                around |= ~pad[1 + dy : 1 + dy + FH, 1 + dx : 1 + dx + FW]
        rim = is_ink & around
        good = op & ~is_ink
        paint = im[..., :3].copy()
        at = nearest(good, rim | ~op, 1.4)
        for y, x in zip(*np.nonzero(rim | ~op)):
            paint[y, x] = im[at[y, x, 0], at[y, x, 1], :3]
        at = nearest(rim, np.ones_like(op))
        outline = im[at[..., 0], at[..., 1], :3]
        for y in range(FH):
            for x in range(FW):
                px += bytes((pal(paint[y, x]) | (0x80 if rim[y, x] else 0), pal(outline[y, x]) | (0 if op[y, x] else 0x80)))
        foot.append(int(np.nonzero(op.any(1))[0].max()) + 1)
        # the eyes: pixels the eyes layer draws that show in the sheet
        if eyes is not None and v in eyes:
            e = eyes[v]
            shown = opaque(e) & op & (e[..., :3] == im[..., :3]).all(-1)
            skin = good & ~shown
            for x in range(FW):
                ys = np.nonzero(shown[:, x])[0]
                if not len(ys):
                    continue
                for y in ys:
                    if y == ys.max():
                        c = im[ys.min(), x, :3]
                    else:
                        row = np.nonzero(skin[y])[0]
                        c = im[y, row[np.argmin(np.abs(row - x))], :3] if len(row) else im[y, x, :3]
                    blink.append([vi * FW * FH + int(y) * FW + x, pal(c)])
    if len(palette) > 127:
        raise SystemExit(f"{sheet.name}: {len(palette)} colours do not fit seven bits")
    return dict(
        w=FW,
        h=FH,
        views="".join(order),
        palette=["%02x%02x%02x" % c for c in palette],
        # per view, per pixel row by row from the top: paint index (+128 on the outline round the silhouette),
        # outline index (+128 where the sprite is empty)
        px=base64.b64encode(bytes(px)).decode("ascii"),
        # per view, the row under the soles (the figure's feet stand there)
        foot=foot,
        blink=blink,
        # the sprite's inks: round the silhouette (darker) and its lines inside (lighter)
        ink=["%02x%02x%02x" % c for c in INK],
    )


# ================================================================ smooth surfaces
R = 4  # samples per voxel of the fine grids the head is smoothed on
PAD = 3  # voxels of empty margin round the 16 x 32 x 16 block
S2 = 6  # samples per art pixel of the colour masks
UNIT = 256  # stored position steps per voxel
VIEW_N = dict(F=(0.0, 0.0, 1.0), B=(0.0, 0.0, -1.0), R=(-1.0, 0.0, 0.0), L=(1.0, 0.0, 0.0))  # toward each view's camera
HEAD_MASK = np.zeros((FH, FW), bool)
HEAD_MASK[:HEAD_ROWS] = True

SIGMA_SKULL = 0.6  # blur radii, in voxels: how far the rims of each solid are rounded off
SIGMA_COVER = 0.6
PUFF = 0.15  # the hair and hat stand this much further out than their pixels, in voxels
SKULL_GROW = 0.3  # the bare head fills this much of its dark outline
SIGMA_THIN = 0.45
BRIM_LEAST = 16  # voxels a thin part of a hat needs before it counts as a brim (less is outline noise)
THIN_CLEAR = 0.12  # a thin bit counts only where the bulk has faded to this (about 0.7 voxel outside it)
SIGMA_TONE = 0.5  # in art pixels: how round the corners of the colour areas become
EYE_WIDE, EYE_TALL = 1.3, 1.16  # the eyes come out a little larger than their pixels, so they read from across a room
EYE_POWER = 2.5  # 2 is an ellipse; higher squares the oval toward a pill
EYE_STEPS = 6
EYE_LIFT = 0.05
GLASS_GROW = 1.1  # lenses, against their pixels
GLASS_RIM = 0.3  # width of the dark rim, in voxels
GLASS_LIFT = 0.14  # how far the glasses stand off the face
GLASS_POWER = 3.0  # roundness of a lens: 2 is an ellipse, higher is squarer
GLASS_STEPS = 20
TOP_SHIFT = 1.3  # a surface facing the sky is coloured from this many pixel rows lower: the views show the top of a head just below its rim
CHIN_DROP = 0.6  # the bare head reaches this far into the outline row under the chin, so the eyes sit on an upright face
AO_OPEN, AO_GAIN, AO_FLOOR = 0.17, 1.15, 0.5
CELL = dict(head=0.25, torso=0.5, arm0=0.4, arm1=0.4, leg0=0.45, leg1=0.45)  # size of the first, fine mesh of each part, in voxels
BUDGET = dict(head=1400, torso=480, arm0=150, arm1=150, leg0=180, leg1=180)  # triangles each part is thinned down to
BORDER_EASE = 3  # passes of easing along the colour borders before thinning
BORDER_WEIGHT = 3.0  # how much dearer it is to bend a colour border than to move the surface

# joints, in voxels (x, height above the soles, z)
PIVOT = dict(head=(8.0, 9.6, 7.7), torso=(8.0, 3.0, 8.0), arm0=(3.2, 7.9, 8.0), arm1=(12.8, 7.9, 8.0), leg0=(5.1, 3.0, 8.0), leg1=(10.9, 3.0, 8.0))
BODY_BOX = dict(
    torso=((2.0, 1.2, 3.0), (14.0, 12.4, 13.0)),
    arm0=((-1.4, 2.4, 5.4), (5.8, 10.6, 10.8)),
    arm1=((10.2, 2.4, 5.4), (17.4, 10.6, 10.8)),
    leg0=((2.0, -1.0, 4.4), (8.2, 6.2, 12.8)),
    leg1=((7.8, -1.0, 4.4), (14.0, 6.2, 12.8)),
)


class Mesh:
    pos: np.ndarray  # (n, 3) voxels: x, up, z
    nrm: np.ndarray
    tri: np.ndarray  # (t, 3)
    rgb: np.ndarray  # (n, 3) uint8
    pal: np.ndarray
    ao: np.ndarray


class Head:
    pass


def to_model(a: np.ndarray) -> np.ndarray:
    """[row, x, z] -> [x, up, z]"""
    return np.ascontiguousarray(a[::-1].transpose(1, 0, 2))


def gauss(sigma: float) -> np.ndarray:
    r = max(1, int(np.ceil(3 * sigma)))
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2)
    return (k / k.sum()).astype(np.float32)


def blur(a: np.ndarray, sigma: float) -> np.ndarray:
    """Gaussian blur along every axis (sigma in cells; nothing beyond the edges)."""
    k = gauss(sigma)
    r = len(k) // 2
    a = a.astype(np.float32)
    for ax in range(a.ndim):
        p = np.pad(a, [(r, r) if i == ax else (0, 0) for i in range(a.ndim)])
        out = np.zeros_like(a)
        n = a.shape[ax]
        for i, w in enumerate(k):
            sl = [slice(None)] * a.ndim
            sl[ax] = slice(i, i + n)
            out += w * p[tuple(sl)]
        a = out
    return a


def fine(m: np.ndarray) -> np.ndarray:
    """Coarse [x, up, z] occupancy -> fine grid, margin added."""
    return np.pad(m.astype(np.float32), PAD).repeat(R, 0).repeat(R, 1).repeat(R, 2)


def sample(F: np.ndarray, P: np.ndarray) -> np.ndarray:
    """Trilinear lookup of a fine grid at model points (n, 3)."""
    q = (P + PAD) * R - 0.5
    q = np.minimum(np.maximum(q, 0), np.array(F.shape) - 1.0001)
    i = np.floor(q).astype(np.intp)
    fx, fy, fz = (q - i).T
    x, y, z = i.T
    c00 = F[x, y, z] * (1 - fx) + F[x + 1, y, z] * fx
    c10 = F[x, y + 1, z] * (1 - fx) + F[x + 1, y + 1, z] * fx
    c01 = F[x, y, z + 1] * (1 - fx) + F[x + 1, y, z + 1] * fx
    c11 = F[x, y + 1, z + 1] * (1 - fx) + F[x + 1, y + 1, z + 1] * fx
    return (c00 * (1 - fy) + c10 * fy) * (1 - fz) + (c01 * (1 - fy) + c11 * fy) * fz


def upsample2(mask: np.ndarray) -> np.ndarray:
    return mask.astype(np.float32).repeat(S2, 0).repeat(S2, 1)


def sample2(A: np.ndarray, row: np.ndarray, col: np.ndarray) -> np.ndarray:
    """Bilinear lookup of an upsampled picture at art-pixel coordinates."""
    r = np.clip(row * S2 - 0.5, 0, A.shape[0] - 1.0001)
    c = np.clip(col * S2 - 0.5, 0, A.shape[1] - 1.0001)
    i, j = np.floor(r).astype(np.intp), np.floor(c).astype(np.intp)
    fr, fc = r - i, c - j
    return (A[i, j] * (1 - fc) + A[i, j + 1] * fc) * (1 - fr) + (A[i + 1, j] * (1 - fc) + A[i + 1, j + 1] * fc) * fr


def loft(m: np.ndarray, power: float, grow_by: float, ease: float, drop: float = 0.0) -> np.ndarray:
    """Fine occupancy of a solid rebuilt as a stack of superellipses, one per row,
    each filling the bounding box of that row's voxels; the boxes are eased
    along the height over `ease` rows so the stack has no steps. `drop` carries
    the lowest row further down."""
    nx, ny, nz = m.shape
    rows = [y for y in range(ny) if m[:, y, :].any()]
    box = np.zeros((ny + 2 * PAD, 4))
    for y in range(-PAD, ny + PAD):
        near = min(rows, key=lambda r: abs(r - y))
        xs, zs = np.nonzero(m[:, near, :])
        box[y + PAD] = (xs.min() - grow_by, xs.max() + 1 + grow_by, zs.min() - grow_by, zs.max() + 1 + grow_by)
    # per fine row: interpolate between row centres, then ease
    yc = (np.arange((ny + 2 * PAD) * R) + 0.5) / R - PAD  # height of each fine row, in voxels
    k = gauss(ease * R)
    r = len(k) // 2
    fbox = np.empty((len(yc), 4))
    for i in range(4):
        v = np.interp(yc, np.arange(-PAD, ny + PAD) + 0.5, box[:, i])
        fbox[:, i] = np.convolve(np.pad(v, r, mode="edge"), k, mode="valid")
    out = np.zeros(((nx + 2 * PAD) * R, len(yc), (nz + 2 * PAD) * R), np.float32)
    xc = (np.arange(out.shape[0]) + 0.5) / R - PAD
    zc = (np.arange(out.shape[2]) + 0.5) / R - PAD
    for j, y in enumerate(yc):
        if y < rows[0] - drop or y > rows[-1] + 1:
            continue
        x0, x1, z0, z1 = fbox[j]
        hx, hz = (x1 - x0) / 2, (z1 - z0) / 2
        if hx < 0.3 or hz < 0.3:
            continue
        dx = np.abs(xc - (x0 + x1) / 2) / hx
        dz = np.abs(zc - (z0 + z1) / 2) / hz
        kk = (dx[:, None] ** power + dz[None, :] ** power) ** (1 / power)
        out[:, j, :] = np.clip((1 - kk) * min(hx, hz) * R * 0.7 + 0.5, 0, 1)
    return out


def pixel_groups(mask: np.ndarray) -> list[np.ndarray]:
    """Connected groups (4-neighbour) of a picture's set pixels, each as rows of (y, x)."""
    seen = np.zeros_like(mask)
    out = []
    for start in map(tuple, np.argwhere(mask)):
        if seen[start]:
            continue
        comp, todo = [], [start]
        seen[start] = True
        while todo:
            y, x = todo.pop()
            comp.append((y, x))
            for q in ((y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)):
                if 0 <= q[0] < mask.shape[0] and 0 <= q[1] < mask.shape[1] and mask[q] and not seen[q]:
                    seen[q] = True
                    todo.append(q)
        out.append(np.array(sorted(comp)))
    return out


def covered(skull: np.ndarray, cover: np.ndarray, centre: np.ndarray) -> np.ndarray:
    """Skull voxels with `cover` straight above them, looking out from the middle of the head."""
    under = np.zeros_like(skull)
    for x, y, z in np.argwhere(skull):
        p = np.array((x, y, z)) + 0.5
        d = p - centre
        n = np.linalg.norm(d)
        if n < 1e-6:
            under[x, y, z] = True
            continue
        d /= n
        for _ in range(64):
            p = p + d * 0.5
            i = tuple(np.floor(p).astype(int))
            if min(i) < 0 or i[0] >= NX or i[1] >= NY or i[2] >= NZ:
                break
            if cover[i]:
                under[x, y, z] = True
                break
            if not skull[i]:
                break
    return under


def fine_coords(shape) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Model coordinates of the cells of the fine grid over a coarse [x, up, z] block."""
    n = (np.array(shape) + 2 * PAD) * R
    c = [(np.arange(k) + 0.5) / R - PAD for k in n]
    return np.meshgrid(*c, indexing="ij")


def march(field, start: np.ndarray, d: np.ndarray, far: float = 16.0) -> np.ndarray:
    """First point from `start` along `d` where `field` (positive inside) turns negative."""
    t = np.arange(0, far, 0.05)
    q = start[None] + t[:, None] * d[None]
    out = np.nonzero(field(q) < 0)[0]
    return q[out[0]] if len(out) else q[-1]


def hairline(skull: np.ndarray, piece: np.ndarray, centre: np.ndarray):
    """Where the hair (or hat) stops and the face begins, as one smooth curve round
    the head. Seen from the middle of the head, every compass direction has a
    height above which the scalp is covered; that height is found from the
    covered and bare skull voxels in each direction, then eased round the head,
    so the hairline is a clean sweep instead of the art's pixel steps. Returns
    an occupancy-like field: 1 well above the line, 0 below, 0.5 on it."""
    inside = np.pad(skull, 1)
    surf = skull & ~(inside[2:, 1:-1, 1:-1] & inside[:-2, 1:-1, 1:-1] & inside[1:-1, 2:, 1:-1] & inside[1:-1, :-2, 1:-1] & inside[1:-1, 1:-1, 2:] & inside[1:-1, 1:-1, :-2])
    pts = np.argwhere(surf)
    d = pts + 0.5 - centre
    th = np.arctan2(d[:, 0], d[:, 2])
    ph = np.arctan2(d[:, 1], np.hypot(d[:, 0], d[:, 2]))
    hit = piece[tuple(pts.T)]
    n = HAIRLINE_BINS
    k = np.floor((th + np.pi) / (2 * np.pi) * n).astype(int) % n
    level = np.full(n, np.nan)
    for b in range(n):
        sel = k == b
        if not sel.any():
            continue
        p, c = ph[sel], hit[sel]
        if c.all():
            level[b] = -np.pi / 2  # covered right round underneath: long hair
            continue
        if not c.any():
            level[b] = np.pi / 2
            continue
        # the height that best splits bare (below) from covered (above)
        cand = np.concatenate([[-np.pi / 2], np.sort(p), [np.pi / 2]])
        cand = (cand[:-1] + cand[1:]) / 2
        err = [((p > t) & ~c).sum() + ((p < t) & c).sum() for t in cand]
        level[b] = cand[int(np.argmin(err))]
    idx = np.arange(n)
    ok = ~np.isnan(level)
    level = np.interp(idx, idx[ok], level[ok], period=n)
    g = gauss(HAIRLINE_EASE)
    r = len(g) // 2
    level = np.convolve(np.concatenate([level[-r:], level, level[:r]]), g, mode="valid")

    def field(P: np.ndarray) -> np.ndarray:
        q = P - centre
        t = np.arctan2(q[:, 0], q[:, 2])
        f = np.arctan2(q[:, 1], np.hypot(q[:, 0], q[:, 2]))
        at = np.interp((t + np.pi) / (2 * np.pi) * n - 0.5, np.arange(n), level, period=n)
        dist = (f - at) * np.maximum(np.linalg.norm(q, axis=1), 1.0)
        return np.clip(0.5 + dist / HAIRLINE_SOFT, 0, 1)

    return field


HAIRLINE_BINS = 48  # compass directions the hairline is measured in
HAIRLINE_EASE = 1.6  # in bins: how far each direction's height is eased with its neighbours
HAIRLINE_SOFT = 1.2  # voxels over which the hair's lip rounds off


def split_thin(m: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Separate a solid into its bulk (every voxel that is part of some 2x2x2 block)
    and the thin bits left over: brims, spikes, loose strands."""
    n = np.array(m.shape)
    blk = np.ones(tuple(n - 1), bool)
    offs = [(a, b, c) for a in (0, 1) for b in (0, 1) for c in (0, 1)]
    for a, b, c in offs:
        blk &= m[a : n[0] - 1 + a, b : n[1] - 1 + b, c : n[2] - 1 + c]
    base = np.zeros_like(m)
    for a, b, c in offs:
        base[a : n[0] - 1 + a, b : n[1] - 1 + b, c : n[2] - 1 + c] |= blk
    return base, m & ~base


def components(thin: np.ndarray, least: int) -> np.ndarray:
    """Keep the connected groups of at least `least` voxels."""
    n = thin.shape
    keep = np.zeros_like(thin)
    seen = np.zeros_like(thin)
    for start in map(tuple, np.argwhere(thin)):
        if seen[start]:
            continue
        comp, todo = [], [start]
        seen[start] = True
        while todo:
            p = todo.pop()
            comp.append(p)
            for d in DIRS:
                q = (p[0] + d[0], p[1] + d[1], p[2] + d[2])
                if all(0 <= q[i] < n[i] for i in range(3)) and thin[q] and not seen[q]:
                    seen[q] = True
                    todo.append(q)
        if len(comp) >= least:
            for p in comp:
                keep[p] = True
    return keep


# ---------------------------------------------------------------- the body, as smooth solids
# Every character shares one little body. Each solid is a function that is
# positive inside and zero on the surface (roughly the depth in voxels).
def f_capsule(P: np.ndarray, a, b, r0: float, r1: float) -> np.ndarray:
    a, b = np.asarray(a, float), np.asarray(b, float)
    ab = b - a
    t = np.clip(((P - a) @ ab) / (ab @ ab), 0, 1)
    return (r0 + (r1 - r0) * t) - np.linalg.norm(P - (a + t[:, None] * ab), axis=1)


def f_ellipsoid(P: np.ndarray, c, r) -> np.ndarray:
    c, r = np.asarray(c, float), np.asarray(r, float)
    return (1 - np.linalg.norm((P - c) / r, axis=1)) * r.min()


def f_rbox(P: np.ndarray, c, half, rad: float) -> np.ndarray:
    q = np.abs(P - np.asarray(c, float)) - (np.asarray(half, float) - rad)
    return rad - (np.linalg.norm(np.maximum(q, 0), axis=1) + np.minimum(q.max(1), 0))


def smax(a: np.ndarray, b: np.ndarray, k: float) -> np.ndarray:
    """Union of two solids with the seam filleted over a width k."""
    h = np.clip(0.5 + 0.5 * (a - b) / k, 0, 1)
    return b + (a - b) * h + k * h * (1 - h)


def smin(a: np.ndarray, b: np.ndarray, k: float) -> np.ndarray:
    """Intersection of two solids, the edge rounded over a width k."""
    return -smax(-a, -b, k)


def body_fields() -> dict:
    def torso(P):
        c = np.array((8.0, 6.05, 8.0))
        s = 1 + 0.07 * (c[1] - P[:, 1]) / 3.35  # a touch wider at the hips than the shoulders
        Q = P.copy()
        Q[:, 0] = c[0] + (P[:, 0] - c[0]) / s
        Q[:, 2] = c[2] + (P[:, 2] - c[2]) / s
        return f_rbox(Q, c, (4.3, 3.35, 3.3), 2.0)

    def neck(P):
        return f_capsule(P, (8.0, 8.6, 7.85), (8.0, 10.3, 7.75), 1.7, 1.7)

    def arm(P, side):
        Q = P.copy()
        if side:
            Q[:, 0] = 16 - Q[:, 0]
        upper = f_capsule(Q, (3.2, 7.9, 8.0), (1.5, 5.0, 8.15), 1.22, 1.02)
        hand = f_capsule(Q, (1.5, 5.0, 8.15), (1.42, 4.7, 8.2), 1.2, 1.2)
        return smax(upper, hand, 0.3)

    def leg(P, side):
        Q = P.copy()
        if side:
            Q[:, 0] = 16 - Q[:, 0]
        T = Q.copy()
        T[:, 2] = 8 + (T[:, 2] - 8) / 1.1  # a little deeper than it is wide
        thigh = f_capsule(T, (5.1, 3.0, 8.0), (5.1, 1.7, 8.0), 1.85, 1.8)
        foot = f_ellipsoid(Q, (5.1, 0.7, 8.55), (1.9, 1.35, 2.7))
        return -smax(-smax(thigh, foot, 0.5), -P[:, 1], 0.3)  # cut flat at the ground, the sole's edge eased

    return dict(
        torso=torso,
        neck=neck,
        arm0=lambda P: arm(P, False),
        arm1=lambda P: arm(P, True),
        leg0=lambda P: leg(P, False),
        leg1=lambda P: leg(P, True),
    )


# ---------------------------------------------------------------- hats
BRIM_OUT = 2.6  # the least the brim stands out past the crown, in voxels
BRIM_THICK = 0.8  # voxels
CROWN_HEADROOM = 1.2  # the crown's top above the hair
CREASE = 0.9  # depth of the crease down the crown's top
BRIM_CURL = 0.9  # how far the brim's sides turn up, in voxels
BAND_TALL = 1.1  # the hat band, in voxels
CROWN_MARGIN = 0.3  # the crown's foot stands this far clear of the hair
CROWN_TAPER = 0.7  # the crown's top against its foot
CROWN_POWER = 2.6  # its plan: 2 an ellipse, higher squarer
CAP_SLACK = 0.35  # a cap's dome stands this much further out than hair would
SNOUT_ROUND = 0.9
SNOUT_TALL, SNOUT_WIDE, SNOUT_REACH = 2.6, 4.4, 1.4  # the snout's height, half width, and how far past the art's bill it reaches
EYE_GAP = 2.7  # the cap's eyes, either side of the middle
SPIKE_ANGLES = (84, 110, 136, 162)  # degrees round from straight ahead, up over the top and down the back
SPIKE_SIZES = (1.05, 1.2, 1.05, 0.85)
SPIKE_LONG, SPIKE_FAT = 1.9, 0.72
TOOTH_W, TOOTH_TALL, TOOTH_LINE = 1.5, 1.25, 0.45  # width and length of a tooth; the jaw line above the snout's middle


class Paint:
    """Colour areas laid out by rule (a hat's band, its underside) rather than
    taken from the views. `rule(P, N)` scores every label at every point."""

    def __init__(self, labels: list, rule):
        self.labels = list(labels)
        self.rule = rule
        self.count = {labels[0]: 1}

    def scores(self, P: np.ndarray, N: np.ndarray) -> np.ndarray:
        return self.rule(P, N)

    def commonest(self):
        return self.labels[0]


# ---------------------------------------------------------------- colour areas
def oklab(rgb: np.ndarray) -> np.ndarray:
    """sRGB 0..255 (n, 3) -> OKLab (n, 3)."""
    c = np.asarray(rgb, float).reshape(-1, 3) / 255
    c = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    lms = c @ np.array([[0.4122214708, 0.2119034982, 0.0883024619], [0.5363325363, 0.6806995451, 0.2817188376], [0.0514459929, 0.1073969566, 0.6299787005]])
    lms = np.cbrt(lms)
    return lms @ np.array([[0.2104542553, 1.9779984951, 0.0259040371], [0.7936177850, -2.4285922050, 0.7827717662], [-0.0040720468, 0.4505937099, -0.8086757660]])


def paints(counts: dict[tuple[int, int, int], int], lightness: float, apart: set = frozenset()) -> dict[tuple[int, int, int], tuple[int, int, int]]:
    """Fold a material's tones into the paints they shade. The commonest tone is a
    paint; every tone within PAINT_DIST of it (in OKLab, lightness counted at
    `lightness`) is that paint in light or shadow; the commonest tone left over is
    the next paint, and so on. A paint covering under PAINT_MINOR of the material
    and close to a bigger one is a shading accent of it and joins it. Tones in
    `apart` (bare skin) and the rest never mix, however alike they are."""
    cols = sorted(counts, key=lambda c: -counts[c])
    w = oklab(np.array(cols, float)) * (lightness, 1.0, 1.0)
    owner = [-1] * len(cols)
    for i in range(len(cols)):
        if owner[i] >= 0:
            continue
        owner[i] = i
        for j in range(i + 1, len(cols)):
            if owner[j] < 0 and (cols[i] in apart) == (cols[j] in apart) and np.linalg.norm(w[i] - w[j]) < PAINT_DIST:
                owner[j] = i
    total = sum(counts.values())
    size = lambda h: sum(counts[cols[k]] for k in range(len(cols)) if owner[k] == h)
    changed = True
    while changed:
        changed = False
        heads = sorted(set(owner), key=size)
        for small in heads[:-1]:
            if size(small) / total >= PAINT_MINOR:
                break
            peers = [h for h in heads if h != small and (cols[h] in apart) == (cols[small] in apart)]
            if not peers:
                continue
            near = min(peers, key=lambda h: np.linalg.norm(w[h] - w[small]))
            if np.linalg.norm(w[near] - w[small]) < PAINT_MINOR_DIST:
                owner = [near if o == small else o for o in owner]
                changed = True
                break
    # each paint is the average of the tones it gathers, weighed by how much of each the art shows
    lab = oklab(np.array(cols, float))
    out = {}
    for h in set(owner):
        ks = [k for k in range(len(cols)) if owner[k] == h]
        wt = np.array([counts[cols[k]] for k in ks], float)
        mean = tuple(int(c) for c in from_oklab((lab[ks] * wt[:, None]).sum(0) / wt.sum())[0])
        out.update({cols[k]: mean for k in ks})
        for k in ks:
            log_tone(mean, cols[k], counts[cols[k]])
    return out


# The art tones each paint was folded from, with how often the art shows them: the
# figure is drawn in these (its own base, shadow and light tones), see tone_ramp.
FOLD_LOG: dict[tuple[int, int, int], dict[tuple[int, int, int], int]] = {}


def log_tone(paint: tuple[int, int, int], tone: tuple[int, int, int], n: int) -> None:
    got = FOLD_LOG.setdefault(tuple(int(c) for c in paint), {})
    got[tuple(int(c) for c in tone)] = got.get(tuple(int(c) for c in tone), 0) + n


RAMP_DARK = (-0.07, 0.0, -0.006)  # a paint the art never shades: its shadow, a step darker in OKLab, the size of the art's own shadow steps
RAMP_MIN_STEP = 0.025  # OKLab lightness two tones must be apart to count as a darker or lighter tone of a paint


def tone_ramp(paint: tuple[int, int, int]) -> list[tuple[int, int, int]]:
    """The three tones a paint is drawn in, darkest first: shadow, base, light.
    The base is the art tone nearest the paint (the paint is the tones' average,
    weighed by how much the art shows of each, so this is the tone the art leans
    on, whichever view shows most of which); the shadow and the light are the
    commonest of the art's darker and lighter tones of it. A paint the art draws
    in one tone gets a shadow made the way the art makes them and no light."""
    got = FOLD_LOG.get(tuple(paint), {})
    if not got:
        got = {tuple(paint): 1}
    labs = {c: oklab(np.array([c], float))[0] for c in got}
    mid = oklab(np.array([paint], float))[0]
    base = min(got, key=lambda c: float(np.linalg.norm(labs[c] - mid)))
    L0 = oklab(np.array([base], float))[0][0]
    lum = {c: oklab(np.array([c], float))[0][0] for c in got}
    darker = [c for c in got if lum[c] < L0 - RAMP_MIN_STEP]
    lighter = [c for c in got if lum[c] > L0 + RAMP_MIN_STEP]
    if darker:
        dark = max(darker, key=got.get)
    else:
        dark = tuple(int(c) for c in from_oklab(oklab(np.array([base], float))[0] + np.array(RAMP_DARK))[0])
    light = max(lighter, key=got.get) if lighter else base
    return [dark, base, light]


def from_oklab(lab: np.ndarray) -> np.ndarray:
    """OKLab (n, 3) -> sRGB 0..255 (n, 3), rounded."""
    lab = np.asarray(lab, float).reshape(-1, 3)
    lms = lab @ np.array([[1.0, 1.0, 1.0], [0.3963377774, -0.1055613458, -0.0894841775], [0.2158037573, -0.0638541728, -1.2914855480]])
    lms = lms**3
    c = lms @ np.array([[4.0767416621, -1.2684380046, -0.0041960863], [-3.3077115913, 2.6097574011, -0.7034186147], [0.2309699292, -0.3413193965, 1.7076147010]])
    c = np.clip(c, 0, 1)
    c = np.where(c <= 0.0031308, 12.92 * c, 1.055 * c ** (1 / 2.4) - 0.055)
    return np.round(c * 255).astype(int)


PAINT_DIST = 0.06  # OKLab distance under which two tones are one paint, lit and shaded
PAINT_L = 0.5  # how much a lightness step counts against a hue step: clothes keep a light and a dark paint apart
PAINT_L_HAIR = 0.3  # hair is one paint from its highlight to its shadow
PAINT_MINOR, PAINT_MINOR_DIST = 0.06, 0.09
SPECK, SPECK_L, SPECK_C = 2, 0.2, 0.08  # a garment's highlight fleck: at most this many art pixels, this much lighter, this close in hue
BLUSH = 0.7  # how far the cheeks go from the skin tone toward the art's rosy tone


class Tones:
    """The colour areas of one material. Each view's picture is cut into one mask
    per colour; the masks are blurred, and a point on the surface takes the
    colour whose mask is strongest there: pixel corners come out round and the
    borders stay sharp."""

    def __init__(self, views: dict[str, tuple[np.ndarray, np.ndarray]]):
        self.labels: list[tuple[int, int, int]] = []
        self.count: dict[tuple[int, int, int], int] = {}
        self.views: dict[str, tuple[list[int], np.ndarray]] = {}
        for v, (img, valid) in views.items():
            ys, xs = np.nonzero(valid)
            # every pixel of the frame takes the colour of the nearest pixel that shows this material
            yy, xx = np.mgrid[0:FH, 0:FW]
            d = (yy[..., None] - ys) ** 2 + (xx[..., None] - xs) ** 2
            near = d.argmin(-1)
            full = img[ys[near], xs[near]]
            cols = sorted({tuple(int(c) for c in p) for p in full.reshape(-1, 3)})
            ids, stack = [], []
            for c in cols:
                if c not in self.labels:
                    self.labels.append(c)
                ids.append(self.labels.index(c))
                stack.append(blur(upsample2((full == c).all(-1)), SIGMA_TONE * S2))
            for y, x in zip(ys, xs):
                c = tuple(int(k) for k in img[y, x])
                self.count[c] = self.count.get(c, 0) + 1
            self.views[v] = (ids, np.stack(stack))

    @classmethod
    def single(cls, colour: tuple[int, int, int]) -> "Tones":
        t = cls({})
        t.labels = [colour]
        return t

    def commonest(self) -> tuple[int, int, int]:
        return max(self.count, key=self.count.get) if self.count else (230, 180, 150)

    def scores(self, P: np.ndarray, N: np.ndarray) -> np.ndarray:
        out = np.zeros((len(P), len(self.labels)), np.float32)
        if not self.views:
            out[:] = 1
            return out
        wsum = np.zeros(len(P), np.float32)
        row = 32 - P[:, 1] + TOP_SHIFT * np.maximum(N[:, 1], 0)
        for v, (ids, stack) in self.views.items():
            n = np.array(VIEW_N[v])
            w = np.maximum(N @ n, 0) ** 2 + 0.02
            col = {"F": P[:, 0], "B": 16 - P[:, 0], "R": P[:, 2], "L": 16 - P[:, 2]}[v]
            for i, s in zip(ids, stack):
                out[:, i] += w * sample2(s, row, col)
            wsum += w
        return out / wsum[:, None]


# ---------------------------------------------------------------- meshing
def surface_nets(F: np.ndarray, lo: np.ndarray, cell: float) -> tuple[np.ndarray, np.ndarray]:
    """Mesh the surface F = 0 of a lattice of samples (positive inside): one corner
    per lattice cell the surface passes through, one quad per lattice edge it cuts."""
    nx, ny, nz = F.shape
    ins = F > 0

    def corner(a, d):
        return a[d[0] : nx - 1 + d[0], d[1] : ny - 1 + d[1], d[2] : nz - 1 + d[2]]

    offs = [(a, b, c) for a in (0, 1) for b in (0, 1) for c in (0, 1)]
    cnt = sum(corner(ins, d).astype(np.int8) for d in offs)
    act = (cnt > 0) & (cnt < 8)
    acc = np.zeros(act.shape + (3,), np.float64)
    num = np.zeros(act.shape, np.float64)
    for a in offs:
        for ax in range(3):
            if a[ax]:
                continue
            b = list(a)
            b[ax] = 1
            fa, fb = corner(F, a), corner(F, tuple(b))
            cross = (fa > 0) != (fb > 0)
            t = np.where(cross, fa / np.where(cross, fa - fb, 1), 0)
            p = np.zeros(act.shape + (3,))
            p[..., 0], p[..., 1], p[..., 2] = a[0], a[1], a[2]
            p[..., ax] = t
            acc += np.where(cross[..., None], p, 0)
            num += cross
    vid = np.full(act.shape, -1, np.int64)
    vid[act] = np.arange(act.sum())
    ijk = np.argwhere(act)
    V = lo + (ijk + acc[act] / num[act][:, None]) * cell
    quads = []
    # x edges
    e = ins[:-1, 1:-1, 1:-1] != ins[1:, 1:-1, 1:-1]
    i, j, k = np.nonzero(e)
    j, k = j + 1, k + 1
    q = np.stack([vid[i, j - 1, k - 1], vid[i, j, k - 1], vid[i, j, k], vid[i, j - 1, k]], 1)
    quads.append(np.where(ins[i, j, k][:, None], q, q[:, ::-1]))
    # y edges
    e = ins[1:-1, :-1, 1:-1] != ins[1:-1, 1:, 1:-1]
    i, j, k = np.nonzero(e)
    i, k = i + 1, k + 1
    q = np.stack([vid[i - 1, j, k - 1], vid[i - 1, j, k], vid[i, j, k], vid[i, j, k - 1]], 1)
    quads.append(np.where(ins[i, j, k][:, None], q, q[:, ::-1]))
    # z edges
    e = ins[1:-1, 1:-1, :-1] != ins[1:-1, 1:-1, 1:]
    i, j, k = np.nonzero(e)
    i, j = i + 1, j + 1
    q = np.stack([vid[i - 1, j - 1, k], vid[i, j - 1, k], vid[i, j, k], vid[i - 1, j, k]], 1)
    quads.append(np.where(ins[i, j, k][:, None], q, q[:, ::-1]))
    return V, np.concatenate(quads)


def relax(V: np.ndarray, quads: np.ndarray, iters: int) -> np.ndarray:
    """Taubin smoothing: irons out the lattice's facets without shrinking the shape."""
    e = np.concatenate([quads[:, [0, 1]], quads[:, [1, 2]], quads[:, [2, 3]], quads[:, [3, 0]]])
    e = np.unique(np.sort(e, 1), axis=0)
    deg = np.maximum(np.bincount(e.ravel(), minlength=len(V)), 1)[:, None]

    def lap(V):
        s = np.zeros_like(V)
        np.add.at(s, e[:, 0], V[e[:, 1]])
        np.add.at(s, e[:, 1], V[e[:, 0]])
        return s / deg - V

    for _ in range(iters):
        V = V + 0.5 * lap(V)
        V = V - 0.53 * lap(V)
    return V


def gradient(fn, P: np.ndarray, h: float = 0.2) -> np.ndarray:
    g = np.empty_like(P)
    for a in range(3):
        d = np.zeros(3)
        d[a] = h
        g[:, a] = (fn(P + d) - fn(P - d)) / (2 * h)
    return g


def cut(tri: np.ndarray, score: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Split a mesh along the borders between labels. `score` is (corners, labels);
    a corner belongs to its strongest label, and a border crosses each edge where
    the two labels' scores are level. Returns the new corners as weighted blends
    of up to three old ones (indices, weights), their labels and the triangles."""
    lab = score.argmax(1)
    idx = [(i, i, i) for i in range(len(score))]
    w = [(1.0, 0.0, 0.0)] * len(score)
    labs = list(lab)
    edge: dict[tuple[int, int], tuple[float, dict[int, int]]] = {}

    def add(ix, wt, l):
        idx.append(ix)
        w.append(wt)
        labs.append(l)
        return len(idx) - 1

    def on_edge(a: int, b: int, l: int) -> int:
        """The border point on edge a-b, as a corner of label l."""
        key = (a, b) if a < b else (b, a)
        if key not in edge:
            i, j = key
            li, lj = lab[i], lab[j]
            di = score[i, li] - score[i, lj]
            dj = score[j, li] - score[j, lj]
            t = di / (di - dj) if di - dj > 1e-9 else 0.5
            edge[key] = (min(max(t, 0.06), 0.94), {})
        t, made = edge[key]
        if l not in made:
            made[l] = add((key[0], key[1], key[0]), (1 - t, t, 0.0), l)
        return made[l]

    out = []
    for a, b, c in tri:
        la, lb, lc = lab[a], lab[b], lab[c]
        if la == lb == lc:
            out.append((a, b, c))
            continue
        if la != lb and lb != lc and la != lc:
            ws = np.zeros(3)
            pts = []
            for p, q in ((a, b), (b, c), (c, a)):
                key = (p, q) if p < q else (q, p)
                on_edge(p, q, lab[p])
                t = edge[key][0]
                pts.append({key[0]: 1 - t, key[1]: t})
            for k, v in enumerate((a, b, c)):
                ws[k] = sum(p.get(v, 0) for p in pts) / 3
            for v, vn, vp, l in ((a, b, c, la), (b, c, a, lb), (c, a, b, lc)):
                m = add((a, b, c), tuple(ws), l)
                e1, e2 = on_edge(v, vn, l), on_edge(vp, v, l)
                out.append((v, e1, m))
                out.append((v, m, e2))
            continue
        # one corner stands alone: rotate so it is `a`
        if la == lb:
            a, b, c = c, a, b
        elif la == lc:
            a, b, c = b, c, a
        la, lb = lab[a], lab[b]
        out.append((a, on_edge(a, b, la), on_edge(a, c, la)))
        pb, pc = on_edge(a, b, lb), on_edge(a, c, lb)
        out.append((pb, b, c))
        out.append((pb, c, pc))
    return np.array(idx), np.array(w), np.array(labs), np.array(out, np.int64)


def decimate(pos: np.ndarray, lab: np.ndarray, tri: np.ndarray, target: int) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Thin a labelled mesh down to about `target` triangles by collapsing edges,
    cheapest first (quadric error: how far the surface would move). A corner on
    the border between two colours only ever slides along that border, and the
    border's own shape is part of the cost, so colour areas keep their outline;
    a corner where three colours meet stays put."""
    # the cut made one corner per colour on every border: work on the welded surface, colours on the faces
    _, first, gid = np.unique(np.round(pos * 4096).astype(np.int64), axis=0, return_index=True, return_inverse=True)
    gid = gid.reshape(-1)
    V = pos[first].astype(np.float64)
    F = gid[tri]
    FL = lab[tri[:, 0]]
    ok = (F[:, 0] != F[:, 1]) & (F[:, 1] != F[:, 2]) & (F[:, 0] != F[:, 2])
    F, FL = F[ok], FL[ok]
    nv = len(V)
    faces = [[int(a), int(b), int(c)] for a, b, c in F]
    flab = [int(l) for l in FL]
    alive = [True] * len(faces)
    vf: list[set[int]] = [set() for _ in range(nv)]
    for i, f in enumerate(faces):
        for v in f:
            vf[v].add(i)

    # borders: an edge whose two faces differ in colour
    edge_faces: dict[tuple[int, int], list[int]] = {}
    for i, f in enumerate(faces):
        for k in range(3):
            e = (f[k], f[(k + 1) % 3])
            edge_faces.setdefault((min(e), max(e)), []).append(i)
    border: list[set[int]] = [set() for _ in range(nv)]
    edges = [(u, v, fs) for (u, v), fs in edge_faces.items() if not (len(fs) == 2 and flab[fs[0]] == flab[fs[1]])]
    del edge_faces
    for u, v, _ in edges:
        border[u].add(v)
        border[v].add(u)
    # A border comes off the fine mesh as a zigzag from corner to corner of its cells: ease it into
    # a line first (each corner toward the middle of its two neighbours on the border), sole left flat.
    chain = np.array([v for v in range(nv) if len(border[v]) == 2], np.int64)
    if len(chain):
        nb = np.array([sorted(border[v]) for v in chain], np.int64)
        for _ in range(BORDER_EASE):
            mid = (V[nb[:, 0]] + V[nb[:, 1]]) / 2
            moved = V[chain] + (mid - V[chain]) * 0.5
            moved[:, 1] = np.where(V[chain][:, 1] == 0, 0.0, moved[:, 1])
            V[chain] = moved
    # quadrics: every face's plane, weighted by its area
    a, b, c = V[F[:, 0]], V[F[:, 1]], V[F[:, 2]]
    n = np.cross(b - a, c - a)
    area = np.linalg.norm(n, axis=1)
    n = n / np.maximum(area, 1e-12)[:, None]
    plane = np.concatenate([n, -(n * a).sum(1, keepdims=True)], 1)
    K = plane[:, :, None] * plane[:, None, :] * (area / 2)[:, None, None]
    Q = np.zeros((nv, 4, 4))
    for k in range(3):
        np.add.at(Q, F[:, k], K)
    # planes through each border edge, square to its faces, hold the border's own shape
    for u, v, fs in edges:
        e = V[v] - V[u]
        for i in fs:
            m = np.cross(e, n[i])
            ln = np.linalg.norm(m)
            if ln < 1e-12:
                continue
            m /= ln
            pl = np.append(m, -(m @ V[u]))
            Kb = np.outer(pl, pl) * (e @ e) * BORDER_WEIGHT
            Q[u] += Kb
            Q[v] += Kb
    labels_at = [{flab[i] for i in vf[v]} for v in range(nv)]
    FREE, BORDER, FIXED = 0, 1, 2
    kind = [FREE if not border[v] else BORDER if len(border[v]) == 2 and len(labels_at[v]) == 2 else FIXED for v in range(nv)]
    stamp = [0] * nv
    Vh = np.concatenate([V, np.ones((nv, 1))], 1)

    def neighbours(u: int) -> set[int]:
        out = set()
        for i in vf[u]:
            out.update(faces[i])
        out.discard(u)
        return out

    def push(u: int, v: int) -> None:
        if kind[u] == FIXED or (kind[u] == BORDER and v not in border[u]):
            return
        p = Vh[v]
        cost = float(p @ (Q[u] + Q[v]) @ p)
        heapq.heappush(heap, (cost, u, v, stamp[u], stamp[v]))

    heap: list = []
    for u in range(nv):
        if kind[u] != FIXED:
            for v in neighbours(u):
                push(u, v)
    count = len(faces)
    while heap and count > target:
        cost, u, v, su, sv = heapq.heappop(heap)
        if stamp[u] != su or stamp[v] != sv:
            continue
        shared = vf[u] & vf[v]
        if len(shared) != 2:
            continue
        nu, nw = neighbours(u), neighbours(v)
        if len(nu & nw) != 2:
            continue  # the surface would pinch
        if kind[u] == BORDER:
            w = next(iter(border[u] - {v}), None)
            if w is None or w in border[v]:
                continue  # that would close a colour area up to nothing
        # no face may fold over or collapse
        rest = [i for i in vf[u] if i not in shared]
        tri_old = np.array([[V[x] for x in faces[i]] for i in rest])
        tri_new = np.array([[V[v] if x == u else V[x] for x in faces[i]] for i in rest])
        n0 = np.cross(tri_old[:, 1] - tri_old[:, 0], tri_old[:, 2] - tri_old[:, 0])
        n1 = np.cross(tri_new[:, 1] - tri_new[:, 0], tri_new[:, 2] - tri_new[:, 0])
        l0, l1 = np.linalg.norm(n0, axis=1), np.linalg.norm(n1, axis=1)
        if (l1 < 1e-9).any() or ((n0 * n1).sum(1) < 0.25 * l0 * l1).any():
            continue
        # collapse u onto v
        for i in shared:
            alive[i] = False
            for x in faces[i]:
                vf[x].discard(i)
        for i in rest:
            f = faces[i]
            f[f.index(u)] = v
            vf[v].add(i)
        vf[u] = set()
        Q[v] += Q[u]
        if kind[u] == BORDER:
            border[v].discard(u)
            border[v].add(w)
            border[w].discard(u)
            border[w].add(v)
            border[u] = set()
        stamp[u] = -1
        stamp[v] += 1
        count -= 2
        for x in neighbours(v):
            push(v, x)
            push(x, v)
    # back to one corner per colour
    index: dict[tuple[int, int], int] = {}
    out_pos, out_lab, out_tri = [], [], []
    for i, f in enumerate(faces):
        if not alive[i]:
            continue
        t = []
        for v in f:
            k = (v, flab[i])
            if k not in index:
                index[k] = len(out_pos)
                out_pos.append(V[v])
                out_lab.append(flab[i])
            t.append(index[k])
        out_tri.append(t)
    return np.array(out_pos), np.array(out_lab), np.array(out_tri, np.int64)


def build_mesh(total, lo: np.ndarray, hi: np.ndarray, cell: float, mats: list, ao, target: int) -> Mesh:
    """Mesh one rig part. `mats` lists (field, Tones, shape) per material: the surface
    is the union of the fields, each corner is coloured by its material's tones and
    takes its normal from the material's shape."""
    n = np.ceil((hi - lo) / cell).astype(int) + 1
    ii = np.indices(tuple(n)).reshape(3, -1).T
    F = total(lo + ii * cell).reshape(tuple(n))
    V, quads = surface_nets(F, lo, cell)
    V = relax(V, quads, 8)
    for _ in range(2):  # settle back onto the surface
        g = gradient(total, V)
        g2 = np.maximum((g * g).sum(1), 1e-4)
        V = V - g * np.clip(total(V) / g2, -0.3, 0.3)[:, None] * 0.8
    # two triangles per quad, split along the shorter diagonal
    d02 = np.linalg.norm(V[quads[:, 0]] - V[quads[:, 2]], axis=1)
    d13 = np.linalg.norm(V[quads[:, 1]] - V[quads[:, 3]], axis=1)
    t1 = np.where((d02 <= d13)[:, None], quads[:, [0, 1, 2]], quads[:, [1, 2, 3]])
    t2 = np.where((d02 <= d13)[:, None], quads[:, [0, 2, 3]], quads[:, [1, 3, 0]])
    tri = np.concatenate([t1, t2])
    # rough normals for the colour lookup
    N = -gradient(total, V)
    N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-9)
    cols, owner, parts = [], [], []
    for k, (field, tones, _) in enumerate(mats):
        s = tones.scores(V, N) + MATERIAL_WEIGHT * field(V)[:, None]
        parts.append(s)
        cols += tones.labels
        owner += [k] * len(tones.labels)
    score = np.concatenate(parts, 1)
    idx, w, lab, tri = cut(tri, score)
    pos = (V[idx] * w[..., None]).sum(1)
    pos[:, 1] = np.where(np.abs(pos[:, 1]) < 0.04, 0.0, pos[:, 1])  # soles lie flat on the ground
    m = Mesh()
    m.pos, lab, m.tri = decimate(pos, lab, tri, target)
    m.rgb = np.array(cols, np.uint8)[lab]
    owner = np.array(owner)[lab]
    # final normals: the slope of each corner's own material, so a seam between two materials stays crisp
    # (a corner the colour border has carried a little way onto another material's surface takes that one's slope)
    m.nrm = np.zeros_like(m.pos)
    level = np.stack([shape(m.pos) for _, _, shape in mats], 1)
    own = level[np.arange(len(owner)), owner]
    owner = np.where(own < level.max(1) - 0.03, level.argmax(1), owner)
    for k, (_, _, shape) in enumerate(mats):
        sel = owner == k
        if sel.any():
            m.nrm[sel] = -gradient(shape, m.pos[sel])
    m.nrm /= np.maximum(np.linalg.norm(m.nrm, axis=1, keepdims=True), 1e-9)
    # where the fields' slope is no guide (a thin lip, a pinched crease) the faces round the corner are
    fn = np.cross(m.pos[m.tri[:, 1]] - m.pos[m.tri[:, 0]], m.pos[m.tri[:, 2]] - m.pos[m.tri[:, 0]])
    mesh_n = np.zeros_like(m.pos)
    for k in range(3):
        np.add.at(mesh_n, m.tri[:, k], fn)
    mesh_n /= np.maximum(np.linalg.norm(mesh_n, axis=1, keepdims=True), 1e-9)
    off = (m.nrm * mesh_n).sum(1) < 0.3
    m.nrm[off] = mesh_n[off]
    m.ao = ao(m.pos, m.nrm).astype(np.float32)
    return m


FILLET = 0.12  # occupancy units (about a quarter voxel): how round the inside corner under hair and hat is
MATERIAL_WEIGHT = 50.0  # material fields outrank tone scores when a border is placed


def bake(name: str, root: Path) -> Bake:
    FOLD_LOG.clear()
    b = Bake(name, CHARS[name], root)
    b.prepare()
    b.build()
    b.smooth()
    return b


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("pieces", type=Path, help='the generator\'s "Character Pieces" folder')
    ap.add_argument("--out", type=Path, default=Path(__file__).resolve().parent.parent / "public" / "assets" / "chars3d")
    ap.add_argument("--only", nargs="*", help="bake just these characters")
    args = ap.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    total = 0
    for name in args.only or CHARS:
        b = bake(name, args.pieces)
        data = b.export(SHEETS / f"{name}.png")
        path = args.out / f"{name}.json"
        path.write_text(json.dumps(data, separators=(",", ":")) + "\n")
        total += path.stat().st_size
        print(f"{name}: {data['tris']} triangles, {sum(p['nv'] for p in data['parts'])} corners, {len(data['sprite']['palette'])} colours, {path.stat().st_size // 1024} KB" + (f"  ({len(b.notes)} stray pixels)" if b.notes else ""))
    print(f"total {total / 1024:.0f} KB")


if __name__ == "__main__":
    main()
