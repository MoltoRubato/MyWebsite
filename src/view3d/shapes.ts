/* ============================================================
   VIEW3D / SHAPES — pieces that are neither a flat card nor a box:
   a cut-out with real thickness (a coat rack, a plant, a mic stand)
   and a round thing turned on a lathe (a drum, a pot, a stool).

   Like models.ts, every face takes its pixels from the room art by
   the picture's rule (x px east, z px south and h px up is drawn at
   (x, z - h)), so from the home camera nothing changes and from any
   other angle the piece is solid.
   ============================================================ */
import * as THREE from "three";
import type { Bitmap, Rect } from "./pixels";
import { SY, SZ, U } from "./materials";

type V3 = [number, number, number];

class Mesher {
  pos: number[] = [];
  nor: number[] = [];
  uvs: number[] = [];
  idx: number[] = [];
  /** A quad, wound so that it faces `n` (corners in order round its edge). */
  quad(pts: V3[], n: V3, uv: [number, number][], lit: V3 = n): void {
    const [a, b, c] = pts.map((p) => new THREE.Vector3(...p));
    const got = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a));
    if (got.dot(new THREE.Vector3(...n)) < 0) {
      pts = pts.slice().reverse();
      uv = uv.slice().reverse();
    }
    const base = this.pos.length / 3;
    pts.forEach((p, i) => {
      this.pos.push(...p);
      this.nor.push(...lit);
      this.uvs.push(...uv[i]);
    });
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  tri(pts: V3[], n: V3, uv: [number, number][], lit: V3 = n): void {
    const [a, b, c] = pts.map((p) => new THREE.Vector3(...p));
    const got = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a));
    if (got.dot(new THREE.Vector3(...n)) < 0) {
      pts = [pts[0], pts[2], pts[1]];
      uv = [uv[0], uv[2], uv[1]];
    }
    const base = this.pos.length / 3;
    pts.forEach((p, i) => {
      this.pos.push(...p);
      this.nor.push(...lit);
      this.uvs.push(...uv[i]);
    });
    this.idx.push(base, base + 1, base + 2);
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uvs, 2));
    g.setIndex(this.idx);
    return g;
  }
}

/**
 * A cut-out card `depth` px thick. Its origin is where the middle of its front
 * face meets the floor plane (as a flat card's is). The sprite is pushed back
 * along the home camera's line of sight (back and down at once), so from the
 * home view its edges are seen side-on and the picture is exactly the art;
 * turned, it has sides.
 *
 * The front and back are built pixel by pixel over the drawn pixels only, the
 * corners shared, so no face ever reaches a see-through texel: its edges stay
 * as crisp as the art's (a face that ran on over clear texels faded out over
 * its last screen pixel and showed what was behind as a light seam).
 *
 * Each edge of the silhouette is closed by a strip per pixel: a card 3 px or
 * less is the outline's own colour all through (a frame's edge); a thicker one
 * is inked 1 px at the front and 1-2 px at the back, and between shows the colour
 * an art pixel inside the outline, so the ink stays the outermost pixel and the
 * side reads as the thing's own colour (a leaf's green, a guitar's wood).
 *
 * `bulge`: the card is thickest in its middle and thins to 2 px at its edges, in
 * steps of an art pixel, centred on `plane` (it reaches forward as far as back,
 * both along the line of sight): a bunch of flowers or a leafy plant that is round
 * from the side rather than a slab. "back": its front stays flat on `plane` and only
 * its back is rounded (a figure sitting on the floor, whose foot row is its plane).
 *
 * `lean`: the floor row under its top edge; it leans back to it from `plane` under its bottom
 * edge (a guitar on its stand), every row still where the picture draws it.
 */
export function thickCard(
  rect: Rect,
  bmp: Bitmap,
  plane: number,
  depth: number,
  uv: (x: number, y: number) => [number, number],
  bulge: boolean | "back" = false,
  lean?: number,
): THREE.BufferGeometry {
  const { w, h } = rect;
  const m = new Mesher();
  const own = (i: number, j: number): boolean => i >= 0 && j >= 0 && i < w && j < h && bmp.data[(j * w + i) * 4 + 3] > 8;
  const X = (i: number): number => (i - w / 2) * U;
  /** Floor row (relative to `plane`) and height of the front face's row edge j. */
  const Z = (j: number): number => (lean == null ? 0 : (lean - plane) * (1 - j / h));
  const Hgt = (j: number): number => plane + Z(j) - rect.y - j;
  /** Corner (i, j) of the pixel grid, `t` px back along the line of sight (0 = the front face). */
  const at = (c: [number, number], t: number): V3 => [X(c[0]), (Hgt(c[1]) - t) * SY * U, (Z(c[1]) - t) * SZ * U];
  const tex = (i: number, j: number): [number, number] => uv(i + 0.5, j + 0.5);

  // how far each pixel reaches, front (t0) to back (t1)
  const t0 = new Float32Array(w * h), t1 = new Float32Array(w * h);
  if (bulge) {
    // steps of distance in from the silhouette (4-way), counted in art pixels
    const far = new Int32Array(w * h).fill(1 << 20);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (!own(i, j)) far[j * w + i] = 0;
    for (let pass = 0; pass < 2; pass++) {
      for (let k = 0; k < w * h; k++) {
        const q = pass ? w * h - 1 - k : k, i = q % w, j = (q - i) / w;
        if (!far[q]) continue;
        const nb = pass ? [[i + 1, j], [i, j + 1]] : [[i - 1, j], [i, j - 1]];
        for (const [a, b] of nb) far[q] = Math.min(far[q], (a < 0 || b < 0 || a >= w || b >= h ? 0 : far[b * w + a]) + 1);
      }
    }
    for (let k = 0; k < w * h; k++) {
      if (!far[k]) continue;
      // an art pixel in from the edge is 2 px thicker than the one outside it: a soft round, not a slab on a rim
      const d = Math.min(depth, 2 * Math.ceil(far[k] / 2));
      t0[k] = bulge === "back" ? 0 : -d / 2;
      t1[k] = bulge === "back" ? d : d / 2;
    }
  } else t1.fill(depth);
  const T0 = (i: number, j: number): number => (own(i, j) ? t0[j * w + i] : 0);
  const T1 = (i: number, j: number): number => (own(i, j) ? t1[j * w + i] : 0);

  // front and back: a quad per drawn pixel, corners shared between pixels at the same depth
  for (const back of [false, true]) {
    const ids = new Map<string, number>();
    const n: V3 = back ? [0, 0, -1] : [0, 0, 1];
    const vert = (i: number, j: number, t: number): number => {
      const key = i + "," + j + "," + t;
      let id = ids.get(key);
      if (id == null) {
        id = m.pos.length / 3;
        m.pos.push(...at([i, j], t));
        m.nor.push(...n);
        m.uvs.push(...uv(i, j));
        ids.set(key, id);
      }
      return id;
    };
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        if (!own(i, j)) continue;
        const t = back ? T1(i, j) : T0(i, j);
        const a = vert(i, j + 1, t), b = vert(i + 1, j + 1, t), c = vert(i + 1, j, t), d = vert(i, j, t);
        if (back) m.idx.push(a, c, b, a, d, c);
        else m.idx.push(a, b, c, a, c, d);
      }
    }
  }

  // the sides, a strip per pixel of edge (so their corners meet the faces' exactly)
  /** The pixel an art pixel in from (i, j) away from (di, dj): the colour a side shows. */
  const inner = (i: number, j: number, di: number, dj: number): [number, number] =>
    own(i - di * 2, j - dj * 2) ? [i - di * 2, j - dj * 2] : own(i - di, j - dj) ? [i - di, j - dj] : [i, j];
  const wall = (p: [number, number], q: [number, number], n: V3, from: number, to: number, c: [number, number]): void => {
    if (to - from <= 1e-6) return;
    const u = tex(c[0], c[1]);
    m.quad([at(p, from), at(q, from), at(q, to), at(p, to)], n, [u, u, u, u]);
  };
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      if (!own(i, j)) continue;
      const a0 = T0(i, j), a1 = T1(i, j);
      for (const [di, dj] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const ni = i + di, nj = j + dj;
        // the edge between this pixel and its neighbour, and which way it looks
        const p: [number, number] = di ? [di < 0 ? i : i + 1, j] : [i, dj < 0 ? j : j + 1];
        const q: [number, number] = di ? [di < 0 ? i : i + 1, j + 1] : [i + 1, dj < 0 ? j : j + 1];
        const n: V3 = [di, -dj, 0];
        if (own(ni, nj)) {
          // a step where the neighbour is thinner: the thinner neighbour's colour (its outline, seen from the
          // side, carries on round the step; the pixel's own lighter colour read as a pale fringe past it)
          const b0 = T0(ni, nj), b1 = T1(ni, nj);
          wall(p, q, n, a0, Math.min(a1, b0), [ni, nj]);
          wall(p, q, n, Math.max(a0, b1), a1, [ni, nj]);
          continue;
        }
        const d = a1 - a0;
        if (d <= 3) {
          wall(p, q, n, a0, a1, [i, j]);
          continue;
        }
        const back = d >= 6 ? 2 : 1;
        wall(p, q, n, a0, a0 + 1, [i, j]);
        wall(p, q, n, a0 + 1, a1 - back, inner(i, j, di, dj));
        wall(p, q, n, a1 - back, a1, [i, j]);
      }
    }
  }
  return m.build();
}

/**
 * A round thing turned on a lathe, in room px: its axis stands at floor point
 * (`at`), and `rings` give its radius (px across, east-west) at heights up its
 * axis, from the bottom up (radius in px east-west). Seen from above, every
 * ring is a true circle in the room unless `squash` says otherwise (a circle
 * of radius `r` px is `r / SZ` rows deep in the picture). The front half of each band shows the art at its own
 * place; the back half wears the front's pixels; the lid shows the art where
 * the picture draws it.
 */
export interface Turned {
  at: [number, number];
  rings: [number, number][];
  /** Close the top with a lid (default true). */
  lid?: boolean;
  /** Sample the art this far away (dx, dy px). */
  off?: [number, number];
  /** Columns round the axis (default 20). */
  seg?: number;
  /** Rows deep per px across, when the art draws its rings flatter or rounder than a true circle (default 1 / SZ). */
  squash?: number;
  /**
   * Every point wears the picture where the home camera sees it (its own x, z - h), the back half
   * too, and is lit as the art is shaded (default false). For a ball (see models.ts `ball`): its top
   * and back show in the picture as well, and the far side seen through lands on the near side's pixels.
   */
  proj?: boolean;
  /**
   * (opt-in, default off) Built on its own and turned to face the camera, so the picture's outline
   * stays at its silhouette from every side instead of wrapping round onto the near side as a dark
   * band (see `turnedGeometry`): true turns it about its upright axis (a bag, a kettlebell's body);
   * "ball" also tips it up or down about its middle (a ball looks the same from every side).
   */
  turn?: boolean | "ball";
  /**
   * (opt-in, with turn "ball") The height (px) it tips about instead of its middle: where it hangs
   * from or stands on, so it stays joined there to the parts that do not tip (a bag's chains, its stand).
   */
  tip?: number;
  /**
   * (opt-in, default off) Its edge is the art's stepped outline, not a smooth ring: built CUT_PAD px
   * wider than its rings, and its picture is not grown past the drawing there (room3d), so what lies
   * outside the drawn pixels is cut away and its rim steps as the art's does. Best with `turn`, which
   * keeps the drawn front to the camera from every side. A number: built that many px wider instead
   * (less, where the part's drawing touches a neighbour's and a wider ring would show its colour).
   */
  cut?: boolean | number;
}

/** How much wider than its rings a `cut` part is built, so the art's outline (not the ring) is its edge. */
export const CUT_PAD = 1.5;
/** The px a part's `cut` builds it wider by (0 without one). */
export const cutPad = (s: Lathe): number => (s.cut === true ? CUT_PAD : s.cut || 0);

/** A room point in px: x east, z south (floor row), h up. */
export type XZH = [number, number, number];

/**
 * A straight round bar between two room points: a pole, a stand's leg, a boom
 * arm, a drum lying on its side. Like a lathe, the half the picture shows wears
 * the art at its own place and the hidden half wears the pixels across from it.
 */
export interface Rod {
  rod: [XZH, XZH];
  /** Radius in px; or [across, up] for an oval section (a bass drum drawn flatter than round). */
  r: number | [number, number];
  /** Columns round the bar (default 8). */
  seg?: number;
  /** Close both ends (default false). An end the picture does not show wears the other end's pixels. */
  caps?: boolean;
  /** Sample the art this far away (dx, dy px). */
  off?: [number, number];
  /**
   * An upright pole that turns about its own axis to face the camera (see `poleGeometry`): the art
   * draws a pole as its colour between two outline columns, and turned with the camera the outline
   * stays at its two edges from every side instead of wrapping round as a dark half. A true circle
   * (r px across both ways). Only for a bar that stands straight up.
   */
  turn?: boolean;
  /**
   * (opt-in, with `turn`) Built square, its flat front to the camera and `r` px each side of its axis:
   * a thin stick the art draws as a column of pixels (a cue) keeps those pixels as drawn from every
   * side, its top a flat square end as drawn, not a round cap, and no grazing edge samples its neighbours.
   */
  square?: boolean;
  /** (opt-in) Its edge is the art's stepped outline (as Turned `cut`): built CUT_PAD px thicker, cut by the drawing. */
  cut?: boolean | number;
  /**
   * (opt-in, not with `turn`) A thin bar at any slant (a stand's leg, a boom, a peg) built as a flat strip `r` px
   * each side of its axis that turns about that axis to face the camera (see `stripGeometry`). The art draws such
   * a bar as a stepped line, outline, colour, outline; a round bar wraps that staircase round itself into a dark
   * checker, a strip shows the line as drawn from every side. With `cut` its edge is the drawn steps.
   */
  face?: boolean;
}

/** A round part: turned about an upright axis, or a straight bar at any slant. */
export type Lathe = Turned | Rod;

/** How a room builds all its round parts (RoomDef3D `flatRound`). */
export interface RoundOpts {
  /**
   * (opt-in, default off) Lit as the art is shaded all round: no light falling off across the curve,
   * so every face shows its pixels' own colours from any side (pixel art shades a round thing in its
   * colours, not by the light). And a part of a turned surface that the home camera sees from above
   * (the back of a cushion's bevel, a lid's rim) wears the picture at its own place, where the art
   * draws its back outline, instead of the front's pixels mirrored onto it.
   */
  flat?: boolean;
}

const isRod = (s: Lathe): s is Rod => "rod" in s;
/** An upright pole built on its own, to turn with the camera (Rod `turn`). */
export const isPole = (s: Lathe): s is Rod => isRod(s) && !!s.turn;
/** A turned shape built on its own, to turn with the camera (Turned `turn`). */
export const isTurned = (s: Lathe): s is Turned => !isRod(s) && !!s.turn;
/** A slanted bar built on its own as a strip, to turn about its axis with the camera (Rod `face`). */
export const isStrip = (s: Lathe): s is Rod => isRod(s) && !!s.face && !s.turn;

/**
 * A Rod with `face`, in local coordinates about the middle of its axis: a flat strip `r` px (and its cut pad)
 * each side of the axis, its ends the pad past the rod's, lying square to the home camera's view across the
 * axis, so from home it covers the drawn line and wears the picture where it lies. Place the mesh at `pivot`
 * (world units) and turn it about `axis` (world, unit) until `normal` (its home facing) looks at the camera.
 */
export function stripGeometry(s: Rod, width: number, height: number): { geo: THREE.BufferGeometry; pivot: V3; axis: V3; normal: V3 } {
  const [dx, dy] = s.off ?? [0, 0], pad = cutPad(s);
  const w = (typeof s.r === "number" ? s.r : s.r[0]) + pad;
  // the ends, the pad further out along the bar (room px)
  const d = norm3([s.rod[1][0] - s.rod[0][0], s.rod[1][1] - s.rod[0][1], s.rod[1][2] - s.rod[0][2]]);
  const end = (p: XZH, k: number): THREE.Vector3 => new THREE.Vector3((p[0] + k * pad * d[0]) * U, (p[2] + k * pad * d[2]) * SY * U, (p[1] + k * pad * d[1]) * SZ * U);
  const a = end(s.rod[0], -1), b = end(s.rod[1], 1);
  const axis = b.clone().sub(a).normalize();
  // the home camera looks back along (0, 1, 1): a strip across that view covers w px of the picture each side
  const view = new THREE.Vector3(0, SY, SZ).normalize();
  const across = new THREE.Vector3().crossVectors(axis, view);
  if (across.lengthSq() < 1e-8) across.set(1, 0, 0);
  across.normalize();
  const normal = new THREE.Vector3().crossVectors(across, axis).normalize();
  if (normal.dot(view) < 0) normal.negate();
  const mid = a.clone().add(b).multiplyScalar(0.5);
  const side = across.multiplyScalar(w * U);
  const pts = [a.clone().sub(side), b.clone().sub(side), b.clone().add(side), a.clone().add(side)];
  const uv = (p: THREE.Vector3): [number, number] => [(p.x / U + dx) / width, ((p.z / SZ - p.y / SY) / U + dy) / height];
  const m = new Mesher();
  // lit as the art is shaded, like a wall that looks south
  m.quad(pts.map((p): V3 => [p.x - mid.x, p.y - mid.y, p.z - mid.z]), [normal.x, normal.y, normal.z], pts.map(uv), [0, 0, 1]);
  return { geo: m.build(), pivot: [mid.x, mid.y, mid.z], axis: [axis.x, axis.y, axis.z], normal: [normal.x, normal.y, normal.z] };
}

/**
 * A Turned shape with `turn`, in local coordinates about its pivot (its axis's floor point, or for a
 * "ball" the middle of the axis): place the mesh at `pivot` (world units) and turn it to face the
 * camera. Textured as the shape is when it stands still, so from home it is the drawn thing.
 */
export function turnedGeometry(s: Turned, width: number, height: number, o: RoundOpts = {}): { geo: THREE.BufferGeometry; pivot: V3 } {
  const geo = latheGeometry([{ ...s, turn: false }], width, height, o);
  const hs = s.rings.map((r) => r[0]);
  const ph = s.turn === "ball" ? (s.tip ?? (Math.min(...hs) + Math.max(...hs)) / 2) : 0;
  const pivot: V3 = [s.at[0] * U, ph * SY * U, s.at[1] * SZ * U];
  geo.translate(-pivot[0], -pivot[1], -pivot[2]);
  return { geo, pivot };
}

/**
 * An upright pole (a Rod with `turn`), in local coordinates about its own axis: place it at the
 * axis's floor point and turn it about y to face the camera. Its front half wears the art at its own
 * place (so from home it is the drawn pole), its back half the front's pixels; its top is a lid.
 */
export function poleGeometry(s: Rod, width: number, height: number, o: RoundOpts = {}): THREE.BufferGeometry {
  const [A, B] = s.rod, [dx, dy] = s.off ?? [0, 0];
  const cx = A[0], cz = A[1], seg = s.square ? 4 : (s.seg ?? 12);
  // (square) the corners at 45 degrees, so the front is flat and r px each side of the axis
  const r = (typeof s.r === "number" ? s.r : s.r[0]) * (s.square ? Math.SQRT2 : 1), a00 = s.square ? Math.PI / 4 : 0;
  const h0 = Math.min(A[2], B[2]), h1 = Math.max(A[2], B[2]);
  const m = new Mesher();
  // a true circle: r px east-west and r px of real depth (r / SZ floor rows)
  const P = (a: number, h: number): V3 => [r * Math.cos(a) * U, h * SY * U, r * Math.sin(a) * U];
  const T = (a: number, h: number, lid = false): [number, number] => {
    const s2 = lid ? Math.sin(a) : Math.abs(Math.sin(a));
    return [(cx + r * Math.cos(a) + dx) / width, (cz + (r / SZ) * s2 - h + dy) / height];
  };
  for (let i = 0; i < seg; i++) {
    // (square) only its front: turned to the camera, its sides only ever show edge-on, as a dashed
    // sliver of the column beside the stick
    if (s.square && i > 0) continue;
    const a0 = a00 + (i / seg) * Math.PI * 2, a1 = a00 + ((i + 1) / seg) * Math.PI * 2, am = (a0 + a1) / 2;
    const n: V3 = [Math.cos(am), 0, Math.sin(am)];
    // the half that faces the camera is lit as the art is shaded: like a wall that looks south
    const lit: V3 = o.flat || Math.sin(am) > 0.28 ? [0, 0, 1] : n;
    m.quad([P(a0, h0), P(a1, h0), P(a1, h1), P(a0, h1)], n, [T(a0, h0), T(a1, h0), T(a1, h1), T(a0, h1)], lit);
  }
  if (s.caps) {
    for (const [h, up] of [[h1, true], [h0, false]] as const) {
      if (!up && h0 <= 0.5) continue;
      const c: V3 = [0, h * SY * U, 0], cu: [number, number] = [(cx + dx) / width, (cz - h1 + dy) / height];
      for (let i = 0; i < seg; i++) {
        const a0 = a00 + (i / seg) * Math.PI * 2, a1 = a00 + ((i + 1) / seg) * Math.PI * 2;
        // the underside wears the lid's pixels
        m.tri([c, P(a0, h), P(a1, h)], [0, up ? 1 : -1, 0], [cu, T(a0, h1, true), T(a1, h1, true)], o.flat ? [0, 1, 0] : [0, up ? 1 : -1, 0]);
      }
    }
  }
  return m.build();
}

/** Which way a surface faces the home camera, in room px (x, z, h): south and up at once. */
const VIEW: XZH = [0, Math.SQRT1_2, Math.SQRT1_2];
const dot3 = (a: XZH, b: XZH): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a: XZH, b: XZH): XZH => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm3 = (a: XZH): XZH => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

function rodMesh(m: Mesher, s: Rod, width: number, height: number, o: RoundOpts = {}): void {
  const [A, B] = s.rod, [dx, dy] = s.off ?? [0, 0];
  const pad = cutPad(s);
  const [rx, ry] = (typeof s.r === "number" ? [s.r, s.r] : s.r).map((v) => v + pad);
  const seg = s.seg ?? 8;
  const ax = norm3([B[0] - A[0], B[1] - A[1], B[2] - A[2]]);
  // the section's axes: e1 across (level), e2 the other way round, leaning up (or south for an upright bar)
  let e1 = cross3(ax, [0, 0, 1]);
  if (Math.hypot(...e1) < 1e-6) e1 = [1, 0, 0];
  e1 = norm3(e1);
  if (e1[0] < 0 || (e1[0] === 0 && e1[1] < 0)) e1 = [-e1[0], -e1[1], -e1[2]];
  let e2 = norm3(cross3(e1, ax));
  if (e2[2] < 0 || (e2[2] === 0 && e2[1] < 0)) e2 = [-e2[0], -e2[1], -e2[2]];
  // the home camera's view across the section, for finding the half the picture shows
  const u1 = dot3(VIEW, e1), u2 = dot3(VIEW, e2), ul = Math.hypot(u1, u2) || 1;
  const world = (p: XZH): V3 => [p[0] * U, p[2] * SY * U, p[1] * SZ * U];
  const at = (base: XZH, c: number, s2: number): XZH => [base[0] + c * e1[0] + s2 * e2[0], base[1] + c * e1[1] + s2 * e2[1], base[2] + c * e1[2] + s2 * e2[2]];
  const uvOf = (p: XZH): [number, number] => [(p[0] + dx) / width, (p[1] - p[2] + dy) / height];
  /** Section point at angle a: its place, where it samples the picture, its normal and whether the picture shows it. */
  const ring = (base: XZH, a: number): { p: XZH; t: [number, number]; n: XZH; shown: boolean } => {
    const c = rx * Math.cos(a), sn = ry * Math.sin(a);
    const n = norm3(at([0, 0, 0], Math.cos(a) / rx, Math.sin(a) / ry));
    const shown = dot3(n, VIEW) > 0;
    // hidden: mirror the point across the line of sight, onto the half the picture shows
    const k = shown ? 0 : (2 * (c * u1 + sn * u2)) / (ul * ul);
    return { p: at(base, c, sn), t: uvOf(at(base, c - k * u1, sn - k * u2)), n, shown };
  };
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2, am = (a0 + a1) / 2;
    const p0 = ring(A, a0), p1 = ring(A, a1), q0 = ring(B, a0), q1 = ring(B, a1), mid = ring(A, am);
    const n: V3 = [mid.n[0], mid.n[2], mid.n[1]];
    // the half that faces the picture is lit as the art is shaded: like a wall that looks south
    const lit: V3 = o.flat || dot3(mid.n, VIEW) > 0.2 ? [0, 0, 1] : n;
    m.quad([world(p0.p), world(p1.p), world(q1.p), world(q0.p)], n, [p0.t, p1.t, q1.t, q0.t], lit);
  }
  if (s.caps) {
    for (const [end, other, out] of [[A, B, -1], [B, A, 1]] as const) {
      const cn: XZH = [ax[0] * out, ax[1] * out, ax[2] * out];
      const shown = dot3(cn, VIEW) > 0;
      // an end the picture hides wears the far end's pixels, if the picture shows that one
      const src = shown || dot3([-cn[0], -cn[1], -cn[2]], VIEW) <= 0 ? end : other;
      const n: V3 = [cn[0], cn[2], cn[1]];
      const lit: V3 = o.flat || dot3(cn, VIEW) > 0.2 ? [0, 0, 1] : n;
      const c = world(end), ct = uvOf(src);
      for (let i = 0; i < seg; i++) {
        const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
        const pt = (b: XZH, a: number): XZH => at(b, rx * Math.cos(a), ry * Math.sin(a));
        m.tri([c, world(pt(end, a0)), world(pt(end, a1))], n, [ct, uvOf(pt(src, a0)), uvOf(pt(src, a1))], lit);
      }
    }
  }
}

export function latheGeometry(shapes: Lathe[], width: number, height: number, o: RoundOpts = {}): THREE.BufferGeometry {
  const m = new Mesher();
  for (const s of shapes) {
    // a pole that turns with the camera is built on its own (poleGeometry); so is a turned shape that does (turnedGeometry)
    if (isPole(s) || isStrip(s) || (!isRod(s) && s.turn)) continue;
    if (isRod(s)) {
      rodMesh(m, s, width, height, o);
      continue;
    }
    const [cx, cz] = s.at, [dx, dy] = s.off ?? [0, 0];
    const seg = s.seg ?? 20, q = s.squash ?? 1 / SZ;
    // (cut) a little wider than drawn: the art's own outline, cut out of the picture, is the edge
    const pad = cutPad(s), rings = pad ? s.rings.map(([h, r]): [number, number] => [h, r > 0 ? r + pad : r]) : s.rings;
    const pt = (r: number, a: number, h: number): V3 => [(cx + r * Math.cos(a)) * U, h * SY * U, (cz + r * q * Math.sin(a)) * SZ * U];
    /** The picture under a point of the band: the front half (or, `own`, any part the picture shows) where it is; the back half mirrored to the front. */
    const tex = (r: number, a: number, h: number, own = false): [number, number] => {
      const x = cx + r * Math.cos(a), z = cz + r * q * (s.proj || own ? Math.sin(a) : Math.abs(Math.sin(a)));
      return [(x + dx) / width, (z - h + dy) / height];
    };
    for (let k = 0; k + 1 < rings.length; k++) {
      const [h0, r0] = rings[k], [h1, r1] = rings[k + 1];
      for (let i = 0; i < seg; i++) {
        const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2, am = (a0 + a1) / 2;
        const n: V3 = [Math.cos(am), 0, Math.sin(am)];
        // the half that faces the picture is lit as the art is shaded: like a wall that looks south
        const lit: V3 = s.proj || o.flat || Math.sin(am) > 0.2 ? [0, 0, 1] : n;
        // (flat) does the home camera see this band here? Its outward normal (along the profile, then round
        // the ring) leans toward the view, which looks down the picture's rows (world y up, z south)
        let own = false;
        if (o.flat) {
          const [ax, ay, az] = pt(r0, am, h0), [bx, by, bz] = pt(r1, am, h1);
          const t1 = new THREE.Vector3(bx - ax, by - ay, bz - az), t2 = new THREE.Vector3(-Math.sin(am), 0, q * SZ * Math.cos(am));
          const nw = t1.cross(t2);
          own = nw.y + nw.z > 1e-6;
        }
        m.quad(
          [pt(r0, a0, h0), pt(r0, a1, h0), pt(r1, a1, h1), pt(r1, a0, h1)],
          n,
          [tex(r0, a0, h0, own), tex(r0, a1, h0, own), tex(r1, a1, h1, own), tex(r1, a0, h1, own)],
          lit,
        );
      }
    }
    if (s.lid !== false) {
      const [h, r] = rings[rings.length - 1];
      const c: V3 = [cx * U, h * SY * U, cz * SZ * U];
      const cu: [number, number] = [(cx + dx) / width, (cz - h + dy) / height];
      for (let i = 0; i < seg; i++) {
        const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
        const lidUv = (a: number): [number, number] => [(cx + r * Math.cos(a) + dx) / width, (cz + r * q * Math.sin(a) - h + dy) / height];
        m.tri([c, pt(r, a0, h), pt(r, a1, h)], [0, 1, 0], [cu, lidUv(a0), lidUv(a1)]);
      }
    }
  }
  return m.build();
}

/** The floor area lathe shapes stand on (px), for a contact shadow; null if none reaches the floor. */
export function latheFootprint(shapes: Lathe[]): { x0: number; x1: number; z0: number; z1: number } | null {
  let out: { x0: number; x1: number; z0: number; z1: number } | null = null;
  for (const s of shapes) {
    let f: { x0: number; x1: number; z0: number; z1: number };
    if (isRod(s)) {
      // a bar counts where it meets the floor (a stand's foot, a drum lying on it)
      const r = Math.max(...(typeof s.r === "number" ? [s.r] : s.r));
      const low = s.rod.filter((p) => p[2] - r <= 0.5);
      if (!low.length) continue;
      f = { x0: Math.min(...low.map((p) => p[0])) - r, x1: Math.max(...low.map((p) => p[0])) + r, z0: Math.min(...low.map((p) => p[1])) - r, z1: Math.max(...low.map((p) => p[1])) + r };
      if (s.rod.every((p) => p[2] - r <= 0.5)) f = { x0: Math.min(...s.rod.map((p) => p[0])) - r, x1: Math.max(...s.rod.map((p) => p[0])) + r, z0: Math.min(...s.rod.map((p) => p[1])) - r, z1: Math.max(...s.rod.map((p) => p[1])) + r };
    } else {
      if (s.rings[0][0] > 0) continue;
      const r = Math.max(...s.rings.map((g) => g[1])), q = s.squash ?? 1 / SZ;
      const [cx, cz] = s.at;
      f = { x0: cx - r, x1: cx + r, z0: cz - r * q, z1: cz + r * q };
    }
    out = out ? { x0: Math.min(out.x0, f.x0), x1: Math.max(out.x1, f.x1), z0: Math.min(out.z0, f.z0), z1: Math.max(out.z1, f.z1) } : f;
  }
  return out;
}

/** The part of the art a lathe samples (px), padded by `pad`. */
export function latheArea(s: Lathe, pad = 0): Rect {
  if (isRod(s)) {
    const r = Math.max(...(typeof s.r === "number" ? [s.r] : s.r)) + cutPad(s), [dx, dy] = s.off ?? [0, 0];
    const xs = s.rod.map((p) => p[0] + dx), ys = s.rod.map((p) => p[1] - p[2] + dy);
    const x0 = Math.floor(Math.min(...xs) - r) - pad, x1 = Math.ceil(Math.max(...xs) + r) + pad;
    const y0 = Math.floor(Math.min(...ys) - r * 1.5) - pad, y1 = Math.ceil(Math.max(...ys) + r * 1.5) + pad;
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  const [cx, cz] = s.at, [dx, dy] = s.off ?? [0, 0], q = s.squash ?? 1 / SZ;
  const r = Math.max(...s.rings.map((g) => g[1])) + cutPad(s), hs = s.rings.map((g) => g[0]);
  const x0 = Math.floor(cx - r + dx) - pad, x1 = Math.ceil(cx + r + dx) + pad;
  const y0 = Math.floor(cz - r * q - Math.max(...hs) + dy) - pad, y1 = Math.ceil(cz + r * q - Math.min(...hs) + dy) + pad;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * Grow every opaque patch of `bmp` outward by `n` px inside `area`, each new
 * pixel taking the colour of the one it grew from. A lathe is smooth and the
 * art's outline is stepped: where a ring reaches a pixel past the drawn edge it
 * shows the edge's own colour instead of a hole.
 */
export function grow(bmp: Bitmap, n: number, area: Rect): void {
  const { width: w, height: h, data } = bmp;
  const X0 = Math.max(0, area.x), Y0 = Math.max(0, area.y), X1 = Math.min(w, area.x + area.w), Y1 = Math.min(h, area.y + area.h);
  for (let k = 0; k < n; k++) {
    const src = data.slice();
    for (let y = Y0; y < Y1; y++) {
      for (let x = X0; x < X1; x++) {
        const p = (y * w + x) * 4;
        if (src[p + 3] > 127) continue;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const q = (ny * w + nx) * 4;
          if (src[q + 3] <= 127) continue;
          data[p] = src[q];
          data[p + 1] = src[q + 1];
          data[p + 2] = src[q + 2];
          data[p + 3] = 255;
          break;
        }
      }
    }
  }
}
