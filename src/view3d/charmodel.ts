/* ============================================================
   VIEW3D / CHARMODEL — reads the baked characters
   (public/assets/chars3d/<Name>.json, written by
   scripts/bake_chars3d.py) and turns them into plain vertex
   buffers, one per rig part, and the sprite's own four views.
   No three.js in here: the numbers are easy to test and the
   renderer wraps them.

   A model is a handful of smooth triangle meshes. Each mesh is
   one base64 block:
     corners   nv x 3 int16   position, in 1/unit voxels (x, up, z)
     normals   nv x 3 int8    unit normal x 127
     triangles nt x 3 uint16  corner indices, counter-clockwise

   The surface has no colours of its own: it wears the sprite.
   Each of the sprite's idle views (facing the camera, right,
   away, left) is laid onto the figure along that view's line of
   sight, which looks down on the figure the way the room camera
   does, so from there the figure shows the sprite pixel for
   pixel (see VIEW_N, viewRows and charpixel).
   ============================================================ */

export interface BakedMesh {
  /** Corner and triangle counts. */
  nv: number;
  nt: number;
  /** base64 of the block described above. */
  data: string;
}

export interface BakedPart extends BakedMesh {
  name: string;
  /** Joint the part turns about, in voxels (x, height above the soles, z). */
  pivot: [number, number, number];
}

/** The sprite's four idle views, as the bake script writes them. */
export interface BakedSprite {
  /** One view's size in art pixels. */
  w: number;
  h: number;
  /** The views in order, one letter each: "FRBL" (facing the camera, facing right, away, facing left). */
  views: string;
  /** "rrggbb". */
  palette: string[];
  /** base64: per view, per pixel row by row from the top, two palette indices: its paint, the outline ink round it
   * (paint +128 on the sprite's outline round its silhouette, outline +128 where the sprite is empty). */
  px: string;
  /** Per view: the row under the soles. */
  foot: number[];
  /** Eye pixels with the lids shut: [pixel number (view * w * h + row * w + column), palette index]. */
  blink: [number, number][];
  /** The sprite's inks: round the silhouette, and its lines inside. */
  ink: string[];
}

export interface BakedChar {
  v: number;
  name: string;
  /** Point on the ground under the middle of the body, in voxels. */
  origin: [number, number, number];
  /** Position steps per voxel. */
  unit: number;
  parts: BakedPart[];
  sprite: BakedSprite;
}

export interface PartBuffers {
  /** Corner positions in voxels, relative to the part's pivot. */
  position: Float32Array;
  normal: Float32Array;
  index: Uint16Array;
}

export interface PartModel extends PartBuffers {
  name: string;
  /** Pivot in voxels, relative to the model origin (soles, centre). */
  pivot: [number, number, number];
  /** Corner positions at rest relative to the model origin: where the sprite's views are laid on. */
  rest: Float32Array;
}

export type RGB = [number, number, number];

/** The sprite's views, ready to draw from. Pixel number n = view * w * h + row * w + column. */
export interface SpriteViews {
  w: number;
  h: number;
  /** Linear RGB, 3 per pixel: the paint, the outline ink round it, and the paint with the eyes shut. */
  paint: Float32Array;
  outline: Float32Array;
  shut: Float32Array;
  /** 1 where the paint is itself one of the sprite's inks (a line the art drew inside the figure). */
  inked: Uint8Array;
  /** 2 where the sprite has a pixel inside its outline, 1 on the outline round the silhouette, 0 where it is empty. */
  filled: Uint8Array;
  /** Per view, the row under the soles. */
  foot: [number, number, number, number];
  /** The ink of the lines inside the figure, linear. */
  line: RGB;
}

export interface CharModel {
  name: string;
  parts: PartModel[];
  sprite: SpriteViews;
  triangles: number;
}

/** Model files this loader reads. */
export const FORMAT = 4;
/** Bytes per corner and per triangle in a mesh block. */
export const CORNER_BYTES = 9;
export const TRIANGLE_BYTES = 6;
/** The views in the order they are stored and numbered. */
export const VIEWS = "FRBL";
/** The LimeZu outline inks (silhouette, inner lines), for files that do not name their own. */
const INK_DEFAULT = ["3a3a50", "46465e"];

export function decodeBase64(text: string): Uint8Array {
  const bin = atob(text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export const toLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

/** "rrggbb" -> display-space RGB, 0..1. */
export function parsePalette(palette: string[]): RGB[] {
  return palette.map((h) => [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255]);
}

/** "rrggbb" -> linear RGB (what the renderer works in); anything else is black. */
export function linearHex(h: string): RGB {
  if (!/^[0-9a-f]{6}$/i.test(h)) return [0, 0, 0];
  const [r, g, b] = parsePalette([h])[0];
  return [toLinear(r), toLinear(g), toLinear(b)];
}

/**
 * Unpack one mesh block into vertex buffers. `shift` (voxels) is subtracted
 * from every corner: the model origin plus the part's pivot. A block shorter
 * than its counts say is cut down to the whole corners and triangles it holds.
 */
export function decodeMesh(bytes: Uint8Array, nv: number, nt: number, unit: number, shift: [number, number, number]): PartBuffers {
  nv = Math.max(0, Math.min(nv, Math.floor(bytes.length / CORNER_BYTES)));
  nt = Math.max(0, Math.min(nt, Math.floor((bytes.length - nv * CORNER_BYTES) / TRIANGLE_BYTES)));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const position = new Float32Array(nv * 3), normal = new Float32Array(nv * 3);
  const oN = nv * 6, oT = nv * 9;
  const k = 1 / unit;
  for (let i = 0; i < nv; i++) {
    const p = i * 3;
    position[p] = view.getInt16(i * 6, true) * k - shift[0];
    position[p + 1] = view.getInt16(i * 6 + 2, true) * k - shift[1];
    position[p + 2] = view.getInt16(i * 6 + 4, true) * k - shift[2];
    const nx = view.getInt8(oN + p), ny = view.getInt8(oN + p + 1), nz = view.getInt8(oN + p + 2);
    const len = Math.hypot(nx, ny, nz) || 1;
    normal[p] = nx / len;
    normal[p + 1] = ny / len;
    normal[p + 2] = nz / len;
  }
  const index = new Uint16Array(nt * 3);
  let kept = 0;
  for (let t = 0; t < nt; t++) {
    const a = view.getUint16(oT + t * 6, true), b = view.getUint16(oT + t * 6 + 2, true), c = view.getUint16(oT + t * 6 + 4, true);
    if (a >= nv || b >= nv || c >= nv) continue; // a damaged file must not index past the buffers
    index[kept++] = a;
    index[kept++] = b;
    index[kept++] = c;
  }
  return { position, normal, index: kept === index.length ? index : index.slice(0, kept) };
}

/**
 * The sprite's views as linear colours. A short or damaged block leaves the
 * missing pixels at the first colour; an index past the palette is the first
 * colour too.
 */
export function buildSprite(s: BakedSprite): SpriteViews {
  const w = s.w > 0 ? s.w : 16, h = s.h > 0 ? s.h : 32;
  const n = 4 * w * h;
  const pal = s.palette.map(linearHex);
  if (!pal.length) pal.push([0, 0, 0]);
  const ink = (s.ink?.length === 2 ? s.ink : INK_DEFAULT).map((c) => c.toLowerCase());
  const inkIndex = new Set(s.palette.map((c, i) => (ink.includes(c.toLowerCase()) ? i : -1)).filter((i) => i >= 0));
  const bytes = decodeBase64(s.px);
  const paint = new Float32Array(n * 3), outline = new Float32Array(n * 3);
  const inked = new Uint8Array(n), filled = new Uint8Array(n);
  const colour = (i: number): RGB => pal[i < pal.length ? i : 0];
  for (let p = 0; p < n; p++) {
    const a0 = bytes[p * 2] ?? 0, a = a0 & 0x7f, b = bytes[p * 2 + 1] ?? 0;
    paint.set(colour(a), p * 3);
    outline.set(colour(b & 0x7f), p * 3);
    inked[p] = inkIndex.has(a) ? 1 : 0;
    filled[p] = b & 0x80 ? 0 : a0 & 0x80 ? 1 : 2;
  }
  const shut = paint.slice();
  for (const [p, c] of s.blink ?? []) if (p >= 0 && p < n) shut.set(colour(c), p * 3);
  const foot = [0, 1, 2, 3].map((v) => (Number.isFinite(s.foot?.[v]) ? s.foot[v] : h)) as SpriteViews["foot"];
  return { w, h, paint, outline, shut, inked, filled, foot, line: linearHex(ink[1]) };
}

export function buildModel(data: BakedChar): CharModel {
  const unit = data.unit || 256;
  const [ox, oy, oz] = data.origin;
  const parts: PartModel[] = data.parts.map((p) => {
    const pivot: [number, number, number] = [p.pivot[0] - ox, p.pivot[1] - oy, p.pivot[2] - oz];
    const b = decodeMesh(decodeBase64(p.data), p.nv, p.nt, unit, p.pivot);
    const rest = new Float32Array(b.position.length);
    for (let i = 0; i < rest.length; i += 3) {
      rest[i] = b.position[i] + pivot[0];
      rest[i + 1] = b.position[i + 1] + pivot[1];
      rest[i + 2] = b.position[i + 2] + pivot[2];
    }
    return { name: p.name, pivot, rest, ...b };
  });
  let triangles = 0;
  for (const p of parts) triangles += p.index.length / 3;
  return { name: data.name, parts, sprite: buildSprite(data.sprite), triangles };
}

// ---------- laying the views on ----------
/**
 * The four views' axes in the model's frame (face toward +z): `n` points from
 * the figure toward the view's camera (level), `r` is the view's screen right.
 * A view's camera looks down on the figure at an elevation `e`: a point p lands
 * on the view's column r.p + w/2 and is h(p) = p.y cos e - (n.p) sin e voxels
 * up its screen, and its nearness to that camera is p.y sin e + (n.p) cos e.
 */
export const VIEW_N: RGB[] = [
  [0, 0, 1],
  [-1, 0, 0],
  [0, 0, -1],
  [1, 0, 0],
];
export const VIEW_R: RGB[] = [
  [1, 0, 0],
  [0, 0, 1],
  [-1, 0, 0],
  [0, 0, -1],
];

/**
 * Each view's row offset for elevation `e`: a point's row is offset - h(p).
 * The lowest point the figure shows in a view stands on that view's foot row,
 * so the soles land where the sprite draws them.
 */
export function viewRows(m: CharModel, e: number, out: number[] = [0, 0, 0, 0]): number[] {
  const c = Math.cos(e), s = Math.sin(e);
  for (let v = 0; v < 4; v++) {
    const [nx, , nz] = VIEW_N[v];
    let low = Infinity;
    for (const p of m.parts) {
      const r = p.rest;
      for (let i = 0; i < r.length; i += 3) {
        const h = r[i + 1] * c - (r[i] * nx + r[i + 2] * nz) * s;
        if (h < low) low = h;
      }
    }
    out[v] = m.sprite.foot[v] + (Number.isFinite(low) ? low : 0);
  }
  return out;
}

/** Cells per art pixel of the visibility maps. */
export const VIS_CELLS = 4;

/**
 * What each view's camera sees of the figure at rest, looking down at
 * elevation `e`: per view and per cell (VIS_CELLS to the art pixel, rows from
 * the top), the nearness of the surface nearest that camera, -Infinity where
 * there is none. Laid out [cell row][cell column][view], four floats a cell.
 */
export function visibility(m: CharModel, e: number, rows = viewRows(m, e)): Float32Array {
  const S = VIS_CELLS, W = m.sprite.w * S, H = m.sprite.h * S;
  const out = new Float32Array(W * H * 4).fill(-Infinity);
  const c = Math.cos(e), s = Math.sin(e);
  const half = m.sprite.w / 2;
  const X = [0, 0, 0], Y = [0, 0, 0], D = [0, 0, 0];
  for (let v = 0; v < 4; v++) {
    const [nx, , nz] = VIEW_N[v], [rx, , rz] = VIEW_R[v];
    for (const p of m.parts) {
      const r = p.rest, idx = p.index;
      for (let t = 0; t < idx.length; t += 3) {
        for (let k = 0; k < 3; k++) {
          const i = idx[t + k] * 3;
          const x = r[i], y = r[i + 1], z = r[i + 2];
          const along = x * nx + z * nz;
          X[k] = (x * rx + z * rz + half) * S;
          Y[k] = (rows[v] - (y * c - along * s)) * S;
          D[k] = y * s + along * c;
        }
        const den = (Y[1] - Y[2]) * (X[0] - X[2]) + (X[2] - X[1]) * (Y[0] - Y[2]);
        if (Math.abs(den) < 1e-9) continue;
        const x0 = Math.max(0, Math.floor(Math.min(X[0], X[1], X[2]))), x1 = Math.min(W - 1, Math.ceil(Math.max(X[0], X[1], X[2])));
        const y0 = Math.max(0, Math.floor(Math.min(Y[0], Y[1], Y[2]))), y1 = Math.min(H - 1, Math.ceil(Math.max(Y[0], Y[1], Y[2])));
        for (let gy = y0; gy <= y1; gy++) {
          const py = gy + 0.5;
          for (let gx = x0; gx <= x1; gx++) {
            const px = gx + 0.5;
            const a = ((Y[1] - Y[2]) * (px - X[2]) + (X[2] - X[1]) * (py - Y[2])) / den;
            const b = ((Y[2] - Y[0]) * (px - X[2]) + (X[0] - X[2]) * (py - Y[2])) / den;
            const g = 1 - a - b;
            if (a < -1e-6 || b < -1e-6 || g < -1e-6) continue;
            const d = a * D[0] + b * D[1] + g * D[2];
            const o = (gy * W + gx) * 4 + v;
            if (d > out[o]) out[o] = d;
          }
        }
      }
    }
  }
  return out;
}
