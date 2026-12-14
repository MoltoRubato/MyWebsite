/* ============================================================
   VIEW3D / MODELS — furniture rebuilt as solid blocks (a table top
   on four legs, a chair with a seat, legs and a back) instead of a
   single card lifted out of the picture.

   Every face takes its pixels from the room art by the picture's
   own rule: a point x px east, z px south and h px up is drawn at
   (x, z - h). So from the home camera a model shows exactly the 2D
   picture, and from any other angle it is a solid thing with sides,
   legs and depth. Faces the picture never shows (a side, a back, a
   leg hidden behind another) borrow the pixels of a face it does.
   ============================================================ */
import * as THREE from "three";
import type { Bitmap, Rect } from "./pixels";
import { SY, SZ, U } from "./materials";
import type { Rod, Turned, XZH } from "./shapes";

/**
 * Where a face finds its pixels.
 * - "proj": the picture at the face's own place (what the 2D art draws there).
 * - "mirror": the picture of the face opposite (a back shows its front, the west side its east side).
 * - "edge": one column of the front face, run back along a side (its profile: top edge, body, outline).
 */
export type FaceArt = "proj" | "mirror" | "edge";

export interface Face {
  art?: FaceArt;
  /** Sample the art this far away (dx, dy px): a back leg wearing its front leg's pixels. */
  off?: [number, number];
  /**
   * "edge": the column to repeat, in px (default: one art pixel in from the side). A top or bottom
   * face given `col` (opt-in) repeats that column across its whole width, row by row.
   */
  col?: number;
  /**
   * (opt-in, a top face of an unturned block) Its outer `rim` px each side wear the art at their own
   * place on strips of their own (see `rimStrips`), over the face (which then wears `col`): from home
   * they are the outline columns the art draws along a plank's top; as the camera turns to show the
   * side face under one of them, that strip narrows away (rimScale), so the turned view has no dark
   * crease between the top and that side, only the outline round its silhouette.
   */
  rim?: number;
  /**
   * (opt-in, a left or right face of an unturned block) The face worn instead once the camera has turned to
   * this side (by more than TURNED_YAW): built on a mesh of its own a hair outside this face (see `turnedSides`),
   * drawn only then. At home this side is seen edge-on and draws at most a sub-pixel sliver, so the face itself
   * can wear what the picture draws there (a chair post's side over its drawn seat); turned, it wears this.
   */
  turned?: Face;
  /**
   * (opt-in, a side face) Lit as a wall that looks south is, as the faces the picture shows are: for a side
   * seen edge-on from home, whose sub-pixel sliver over a drawn face lit so would otherwise draw a darker line.
   */
  lit?: "south";
}

/** One solid block, in room px: columns x (west..east), floor rows z (north..south), heights h above the floor. */
export interface Block {
  x: [number, number];
  z: [number, number];
  h: [number, number];
  /** Turned about the vertical line through `about` (x, z; default the block's centre) by this many radians. */
  turn?: number;
  about?: [number, number];
  /** Every face samples the art this far away (dx, dy px), unless the face says otherwise. */
  off?: [number, number];
  top?: Face | false;
  bottom?: Face | false;
  front?: Face | false;
  back?: Face | false;
  left?: Face | false;
  right?: Face | false;
}

/**
 * A solid standing on a floor outline (a turned or squashed table top, a seat drawn as a lozenge):
 * the corners (x, z px) go round it in order, and it rises from h[0] to h[1].
 * Its top shows the picture, its sides that face south too; its sides that face north show
 * the side opposite (mirrored across the middle of the outline).
 */
export interface Prism {
  poly: [number, number][];
  h: [number, number];
  off?: [number, number];
  top?: Face | false;
  bottom?: Face | false;
  sides?: Face | false;
}

/**
 * A flat panel between any four points (x, z, h px, in order round its edge), seen from both sides:
 * a chain slanting from a bag up to the wall, a stand leaning on a table. It shows the picture
 * where it lies, so it can stand at any slant.
 */
export interface Panel {
  panel: [P, P, P, P];
  off?: [number, number];
  /** (opt-in) Both sides lit like a wall that looks south, whichever way it faces: it shows its colour as drawn. */
  flat?: boolean;
}

export type Part = Block | Prism | Panel;

/**
 * Changes to the model texture, in order (to clean what another piece covers there):
 * copy a patch elsewhere (optionally flipped), fill a patch with the colour of one pixel, or clear a patch.
 * `round` copies only what lies inside the ellipse that fills the patch (a ball, without what is round it).
 * `except` (0xrrggbb colours) leaves the pixels of those colours alone: a copy does not take them
 * (a toy lifted off a table top, without the table round it), a fill does not cover them.
 * `only` (a fill) covers just the pixels of those colours, see-through or not (a painted drop shadow is
 * see-through by the time the paint runs): the toys and their shadows off a table top, its edges kept.
 */
export type Paint =
  | { from: Rect; to: [number, number]; flip?: "x" | "y"; except?: number[]; round?: boolean }
  | { fill: Rect; like: [number, number]; except?: number[]; only?: number[] }
  | { clear: Rect };

type FaceKey = "top" | "bottom" | "front" | "back" | "left" | "right";
type P = [number, number, number]; // x, z, h in px
/** The world direction from room point q to p (x, h, z axes, scaled as the room is). */
const xzh = (p: P, q: P): [number, number, number] => [(p[0] - q[0]) * U, (p[2] - q[2]) * SY * U, (p[1] - q[1]) * SZ * U];

/** Apply paint operations, in order, to the model texture. */
export function paint(bmp: Bitmap, ops: Paint[]): void {
  const d = bmp.data;
  /** Is the pixel at byte `i` one of `cols` (and not see-through)? */
  const among = (i: number, cols?: number[]): boolean => !!cols && d[i + 3] > 0 && cols.includes((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]);
  for (const o of ops) {
    if ("fill" in o || "clear" in o) {
      const r = "fill" in o ? o.fill : o.clear;
      const at = "fill" in o ? (o.like[1] * bmp.width + o.like[0]) * 4 : -1;
      const px = at >= 0 ? d.slice(at, at + 4) : new Uint8ClampedArray(4);
      const keep = "fill" in o ? o.except : undefined;
      const only = "fill" in o ? o.only : undefined;
      for (let y = r.y; y < r.y + r.h; y++) {
        for (let x = r.x; x < r.x + r.w; x++) {
          const i = (y * bmp.width + x) * 4;
          if (only && !only.includes((d[i] << 16) | (d[i + 1] << 8) | d[i + 2])) continue;
          if (!among(i, keep)) d.set(px, i);
        }
      }
      continue;
    }
    const { from: r, to } = o;
    const src = new Uint8ClampedArray(r.w * r.h * 4);
    for (let y = 0; y < r.h; y++) {
      for (let x = 0; x < r.w; x++) {
        const s = ((r.y + y) * bmp.width + r.x + x) * 4;
        // round: only the pixels inside the ellipse that fills the patch, tested at the middle of each
        // art pixel (a 2x2 block), as pixel art draws a ball (a ball in front of a mirror, without the glass)
        const u = ((Math.floor(x / 2) + 0.5) * 2 - r.w / 2) / (r.w / 2), v = ((Math.floor(y / 2) + 0.5) * 2 - r.h / 2) / (r.h / 2);
        if (o.round && u * u + v * v > 1) continue;
        if (!among(s, o.except)) src.set(d.subarray(s, s + 4), (y * r.w + x) * 4);
      }
    }
    for (let y = 0; y < r.h; y++) {
      for (let x = 0; x < r.w; x++) {
        const sx = o.flip === "x" ? r.w - 1 - x : x, sy = o.flip === "y" ? r.h - 1 - y : y;
        const tx = to[0] + x, ty = to[1] + y;
        if (tx < 0 || ty < 0 || tx >= bmp.width || ty >= bmp.height) continue;
        bmp.data.set(src.subarray((sy * r.w + sx) * 4, (sy * r.w + sx) * 4 + 4), (ty * bmp.width + tx) * 4);
      }
    }
  }
}

/** The floor area a model stands on (px): for its contact shadow. */
export function footprint(blocks: Part[]): { x0: number; x1: number; z0: number; z1: number } {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const b of blocks) {
    if ("panel" in b) continue;
    if ("poly" in b) {
      for (const [X, Z] of b.poly) {
        x0 = Math.min(x0, X);
        x1 = Math.max(x1, X);
        z0 = Math.min(z0, Z);
        z1 = Math.max(z1, Z);
      }
      continue;
    }
    const t = turner(b);
    for (const x of b.x) {
      for (const z of b.z) {
        const [X, Z] = t(x, z);
        x0 = Math.min(x0, X);
        x1 = Math.max(x1, X);
        z0 = Math.min(z0, Z);
        z1 = Math.max(z1, Z);
      }
    }
  }
  return { x0, x1, z0, z1 };
}

function turner(b: Block): (x: number, z: number) => [number, number] {
  const a = b.turn ?? 0;
  if (!a) return (x, z) => [x, z];
  const [ax, az] = b.about ?? [(b.x[0] + b.x[1]) / 2, (b.z[0] + b.z[1]) / 2];
  const c = Math.cos(a), s = Math.sin(a);
  return (x, z) => [ax + (x - ax) * c - (z - az) * s, az + (x - ax) * s + (z - az) * c];
}

/**
 * One geometry for a whole model, textured from a `width` x `height` picture
 * of the room (uv v runs with image rows, as the room's DataTextures do).
 */
export function modelGeometry(blocks: Part[], width: number, height: number): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], uvs: number[] = [], idx: number[] = [];
  /** A flat convex face: its corners (x, z, h px), where each corner samples the picture, its outward and lit normals. */
  const face = (pts: P[], at: P[], off: [number, number], n: [number, number, number], lit: number[]): void => {
    let uv = at.map(([x, z, h]) => [(x + off[0]) / width, (z - h + off[1]) / height] as [number, number]);
    let world = pts.map(([x, z, h]) => new THREE.Vector3(x * U, h * SY * U, z * SZ * U));
    const want = new THREE.Vector3(n[0], n[1], n[2]);
    const got = new THREE.Vector3().subVectors(world[1], world[0]).cross(new THREE.Vector3().subVectors(world[2], world[0]));
    if (got.dot(want) < 0) {
      uv = uv.slice().reverse();
      world = world.slice().reverse();
    }
    const base = pos.length / 3;
    world.forEach((v, i) => {
      pos.push(v.x, v.y, v.z);
      nor.push(lit[0], lit[1], lit[2]);
      uvs.push(uv[i][0], uv[i][1]);
    });
    for (let i = 1; i + 1 < world.length; i++) idx.push(base, base + i, base + i + 1);
  };
  for (const b of blocks) {
    if ("panel" in b) {
      const pts = b.panel, off = b.off ?? [0, 0];
      const a = new THREE.Vector3(...xzh(pts[1], pts[0])), c = new THREE.Vector3(...xzh(pts[2], pts[0]));
      const n = new THREE.Vector3().crossVectors(a, c).normalize();
      for (const sgn of [1, -1]) {
        const out: [number, number, number] = [n.x * sgn, n.y * sgn, n.z * sgn];
        // the side the picture shows is lit like a wall that looks south
        face(pts, pts, off, out, b.flat || out[2] > 0.2 ? [0, 0, 1] : out);
      }
      continue;
    }
    if ("poly" in b) {
      const [h0, h1] = b.h, ring = b.poly, k = ring.length;
      const cz = ring.reduce((t, p) => t + p[1], 0) / k;
      // which way round the corners go, so each side's outward normal can be found
      let area = 0;
      for (let i = 0; i < k; i++) area += ring[i][0] * ring[(i + 1) % k][1] - ring[(i + 1) % k][0] * ring[i][1];
      // (a ring with a corner turned in, a drawn outline's staircase: its top and bottom are cut into triangles
      // that keep inside it, not one fan from its first corner, which runs out over its inner corners; a convex
      // ring is built as before)
      const turns = ring.map((p, i) => {
        const q = ring[(i + 1) % k], r = ring[(i + 2) % k];
        return Math.sign((q[0] - p[0]) * (r[1] - q[1]) - (q[1] - p[1]) * (r[0] - q[0]));
      });
      const convex = !(turns.includes(1) && turns.includes(-1));
      const flat = (f: Face | false | undefined, h: number, up: boolean): void => {
        if (f === false) return;
        const pts = ring.map(([x, z]) => [x, z, h] as P), at = ring.map(([x, z]) => [x, z, h1] as P);
        const off = f?.off ?? b.off ?? [0, 0], n: [number, number, number] = up ? [0, 1, 0] : [0, -1, 0];
        if (convex) face(pts, at, off, n, n);
        else for (const t of THREE.ShapeUtils.triangulateShape(ring.map(([x, z]) => new THREE.Vector2(x, z)), [])) face(t.map((i) => pts[i]), t.map((i) => at[i]), off, n, n);
      };
      flat(b.top, h1, true);
      flat(b.bottom, h0, false);
      if (b.sides !== false) {
        for (let i = 0; i < k; i++) {
          const [ax, az] = ring[i], [bx, bz] = ring[(i + 1) % k];
          const len = Math.hypot(bx - ax, bz - az) || 1;
          // outward: the edge direction turned a quarter, away from the inside
          const sgn = area > 0 ? 1 : -1;
          const nx = (-(bz - az) / len) * -sgn, nz = ((bx - ax) / len) * -sgn;
          const pts: P[] = [[ax, az, h0], [bx, bz, h0], [bx, bz, h1], [ax, az, h1]];
          const south = nz > 0.2;
          // a side that looks east or west covers no width of the picture: sample half a pixel in from its edge
          const inX = Math.abs(nz) < 0.2 ? -nx * 0.5 : 0;
          const at: P[] = (south ? pts : pts.map(([x, z, h]) => [x, 2 * cz - z, h] as P)).map(([x, z, h]) => [x + inX, z, h] as P);
          face(pts, at, b.sides?.off ?? b.off ?? [0, 0], [nx, 0, nz], south ? [0, 0, 1] : [nx, 0, nz]);
        }
      }
      continue;
    }
    const [x0, x1] = b.x, [z0, z1] = b.z, [h0, h1] = b.h;
    const turn = turner(b);
    const a = b.turn ?? 0, c = Math.cos(a), s = Math.sin(a);
    /** A local direction (x, z) turned with the block. */
    const dir = (x: number, z: number): [number, number] => [x * c - z * s, x * s + z * c];
    /** Corners, and the way the face looks (for a side, its direction across the floor: x, z). */
    const faces: Record<FaceKey, { pts: P[]; out: [number, number] | null }> = {
      top: { pts: [[x0, z0, h1], [x1, z0, h1], [x1, z1, h1], [x0, z1, h1]], out: null },
      bottom: { pts: [[x0, z0, h0], [x1, z0, h0], [x1, z1, h0], [x0, z1, h0]], out: null },
      front: { pts: [[x0, z1, h0], [x1, z1, h0], [x1, z1, h1], [x0, z1, h1]], out: dir(0, 1) },
      back: { pts: [[x0, z0, h0], [x1, z0, h0], [x1, z0, h1], [x0, z0, h1]], out: dir(0, -1) },
      left: { pts: [[x0, z0, h0], [x0, z1, h0], [x0, z1, h1], [x0, z0, h1]], out: dir(-1, 0) },
      right: { pts: [[x1, z0, h0], [x1, z1, h0], [x1, z1, h1], [x1, z0, h1]], out: dir(1, 0) },
    };
    for (const key of Object.keys(faces) as FaceKey[]) {
      const spec = b[key];
      if (spec === false) continue;
      const f = faces[key];
      const n: [number, number, number] = f.out ? [f.out[0], 0, f.out[1]] : key === "top" ? [0, 1, 0] : [0, -1, 0];
      const vertical = key !== "top" && key !== "bottom";
      const facing = vertical ? n[2] : 0;
      const art: FaceArt =
        spec?.art ?? (key === "top" || key === "bottom" ? "proj" : facing > 0.2 ? "proj" : facing < -0.2 ? "mirror" : key === "front" ? "proj" : "edge");
      const [dx, dy] = spec?.off ?? b.off ?? [0, 0];
      const side = key === "left" || key === "right";
      /** Out of the block along x, for a side: a side face's own column lies on a texel edge, so it samples the texel past it. */
      const outX = key === "right" ? 0.5 : -0.5;
      /** The point of the block whose picture a corner of this face shows; `col` for an edge face. */
      const sample = (p: P, col: number): P => {
        const [x, z, h] = p;
        if (key === "top" || key === "bottom") return [spec?.col ?? x, z, h1];
        if (art === "proj") return side ? [x + outX, z, h] : p;
        if (art === "mirror") return key === "front" || key === "back" ? [x, z0 + z1 - z, h] : [x0 + x1 - x, z, h];
        return [col, z1, h];
      };
      // faces the picture shows are lit like the floor (a top) or a wall that looks south, as the art is shaded
      const lit = key === "top" ? [0, 1, 0] : (vertical && art === "proj" && facing > 0.2) || (vertical && spec?.lit === "south") ? [0, 0, 1] : n;
      const quad = (pts: P[], col: number): void => {
        let uv = pts.map((p) => {
          const [sx, sz, sh] = sample(p, col);
          const [X, Z] = turn(sx, sz);
          return [(X + dx) / width, (Z - sh + dy) / height] as [number, number];
        });
        let world = pts.map(([x, z, h]) => {
          const [X, Z] = turn(x, z);
          return new THREE.Vector3(X * U, h * SY * U, Z * SZ * U);
        });
        // wind the quad so it faces out
        const want = new THREE.Vector3(n[0], n[1], n[2]);
        const got = new THREE.Vector3().subVectors(world[1], world[0]).cross(new THREE.Vector3().subVectors(world[2], world[0]));
        if (got.dot(want) < 0) {
          uv = uv.slice().reverse();
          world = world.slice().reverse();
        }
        const base = pos.length / 3;
        world.forEach((v, i) => {
          pos.push(v.x, v.y, v.z);
          nor.push(lit[0], lit[1], lit[2]);
          uvs.push(uv[i][0], uv[i][1]);
        });
        idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      };
      if (art === "edge" && side) {
        // the side repeats a column of the front face (an art pixel in from its outline), and is
        // inked along its back edge with the front face's outermost column, as pixel art outlines a shape
        const xs = key === "right" ? x1 : x0, body = spec?.col ?? (key === "right" ? x1 - 3 : x0 + 3), ink = key === "right" ? x1 - 1 : x0 + 1;
        const zi = z1 - z0 > 6 ? z0 + 2 : z0;
        if (zi > z0) quad([[xs, z0, h0], [xs, zi, h0], [xs, zi, h1], [xs, z0, h1]], ink);
        quad([[xs, zi, h0], [xs, z1, h0], [xs, z1, h1], [xs, zi, h1]], body);
      } else quad(f.pts, x0);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  return g;
}

/** How far (px) a rim strip lies in front of its top face, along the home camera's line of sight. */
const RIM_LIFT = 0.08;

/**
 * The rim strips of a model's top faces (Face `rim`, opt-in): each a quad over the outer `rim` px of
 * the face, wearing the art at its own place, a hair in front of the face along the home camera's
 * line of sight (so from home it is exactly the face's own picture there). Its geometry is local to
 * `anchor` (world units: the face's outer edge), so scaling the mesh in x narrows it toward that
 * edge; `side` is the way that edge looks (-1 west, 1 east). See `rimScale`.
 */
export function rimStrips(blocks: Part[], width: number, height: number): { geo: THREE.BufferGeometry; anchor: [number, number, number]; side: 1 | -1 }[] {
  const out: { geo: THREE.BufferGeometry; anchor: [number, number, number]; side: 1 | -1 }[] = [];
  for (const b of blocks) {
    if ("panel" in b || "poly" in b || b.turn || !b.top || !b.top.rim) continue;
    const [x0, x1] = b.x, [z0, z1] = b.z, h1 = b.h[1], w = b.top.rim, [dx, dy] = b.top.off ?? b.off ?? [0, 0];
    for (const side of [-1, 1] as const) {
      const edge = side < 0 ? x0 : x1, inner = edge - side * w;
      const pos: number[] = [], uvs: number[] = [];
      // corners (x, z), wound to face up: the picture there, moved RIM_LIFT px toward the home camera;
      // it reaches half a px past the face's front edge (over the front face's own first row, which it
      // then wears), so no sliver of the face under it shows along that edge
      const z2 = z1 + 0.5;
      const pts: [number, number][] = side < 0 ? [[edge, z0], [edge, z2], [inner, z2], [inner, z0]] : [[inner, z0], [inner, z2], [edge, z2], [edge, z0]];
      for (const [x, z] of pts) {
        pos.push((x - edge) * U, (h1 + RIM_LIFT) * SY * U, (z + RIM_LIFT) * SZ * U);
        uvs.push((x + dx) / width, (z - h1 + dy) / height);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute("normal", new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
      g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
      g.setIndex([0, 1, 2, 0, 2, 3]);
      out.push({ geo: g, anchor: [edge * U, 0, 0], side });
    }
  }
  return out;
}

/**
 * How wide a rim strip is drawn (1 = as built) when the camera's yaw (radians, positive when it has
 * swung east of north-looking home) turns `side`'s face toward it: whole at home (and through the
 * room's small parallax swing), gone once the side face under it is plainly in view.
 */
export function rimScale(yaw: number, side: 1 | -1): number {
  const t = Math.min(1, Math.max(0, (yaw * side - 0.07) / 0.13));
  return 1 - t * t * (3 - 2 * t);
}

/** How far (radians) the camera must have swung toward a side before its `turned` face is drawn. */
export const TURNED_YAW = 0.03;
/** How far (px) a `turned` face stands outside the face it covers. */
const TURNED_LIFT = 0.05;

/**
 * The `turned` faces of a model's side faces (Face `turned`, opt-in): each its own geometry, a hair outside
 * the side face it covers; `side` is the way it looks (-1 west, 1 east). Draw one only while
 * `turnedShows(yaw, side)` (room3d.ts does, in onBeforeRender).
 */
export function turnedSides(blocks: Part[], width: number, height: number): { geo: THREE.BufferGeometry; side: 1 | -1 }[] {
  const out: { geo: THREE.BufferGeometry; side: 1 | -1 }[] = [];
  for (const b of blocks) {
    if ("panel" in b || "poly" in b || b.turn) continue;
    for (const [key, side] of [["left", -1], ["right", 1]] as const) {
      const f = b[key];
      if (!f || !f.turned) continue;
      const only: Block = { x: b.x, z: b.z, h: b.h, off: b.off, top: false, bottom: false, front: false, back: false, left: false, right: false, [key]: f.turned };
      const geo = modelGeometry([only], width, height);
      geo.translate(side * TURNED_LIFT * U, 0, 0);
      out.push({ geo, side });
    }
  }
  return out;
}

/** Is a side's `turned` face drawn, the camera's yaw (as for rimScale) being `yaw`? */
export function turnedShows(yaw: number, side: 1 | -1): boolean {
  return yaw * side > TURNED_YAW;
}

// ---------- builders for the common pieces (all numbers in room px, read off the art) ----------

/**
 * A table: a top `thick` px thick at height `top`, `depth` px deep, its front
 * edge on floor row `front`, on a leg under each of `legs` (column ranges) at
 * the front and the same at the back. The back legs wear the front legs' pixels.
 */
export function table(o: {
  x: [number, number];
  front: number;
  depth: number;
  top: number;
  thick: number;
  legs: [number, number][];
  legDepth?: number;
  /**
   * (opt-in) The top's two back corners step in twice, an art px (2 px) each way, as drawn: three blocks, not one
   * whose square corners wore the floor drawn round the steps (see-through there, the floor showed through them
   * once turned). The steps' ends wear the outline the top's sides start with.
   */
  backSteps?: boolean;
}): Block[] {
  const z0 = o.front - o.depth, ld = o.legDepth ?? 6, legTop = o.top - o.thick;
  const [x0, x1] = o.x, h: [number, number] = [legTop, o.top];
  /** a step's end: the outline column its side of the top starts with, as the top's own side wears it */
  const end = (col: number, z: number): Face => ({ art: "edge", col, off: [0, o.front - z] });
  const out: Block[] = o.backSteps
    ? [
        { x: o.x, z: [z0 + 4, o.front], h },
        { x: [x0 + 2, x1 - 2], z: [z0 + 2, z0 + 4], h, front: false, left: end(x0 + 1, z0 + 4), right: end(x1 - 1, z0 + 4) },
        { x: [x0 + 4, x1 - 4], z: [z0, z0 + 2], h, front: false, left: end(x0 + 1, z0 + 2), right: end(x1 - 1, z0 + 2) },
      ]
    : [{ x: o.x, z: [z0, o.front], h }];
  for (const x of o.legs) {
    out.push({ x, z: [o.front - ld, o.front], h: [0, legTop], top: false });
    out.push({ x, z: [z0, z0 + ld], h: [0, legTop], top: false, off: [0, o.depth - ld] });
  }
  return out;
}

/**
 * A ball the picture draws as a circle of radius `r` px centred on (`x`, `y`) (or [across, up]
 * when the art draws it a little wider than tall): a true sphere resting on the floor (or on a
 * surface `on` px up), turned on a lathe, every point wearing the picture where the home camera
 * sees it. From home it is the drawn ball; dragged, it stays round.
 */
export function ball(x: number, y: number, r: number | [number, number], on = 0): Turned {
  const [rx, ry] = typeof r === "number" ? [r, r] : r;
  // the centre is ry world px up: ry / SY px of height, drawn ry / SY rows above its floor point
  const rings: [number, number][] = [];
  for (let k = 0; k <= 12; k++) {
    const a = (k / 12) * Math.PI;
    rings.push([on + (ry - ry * Math.cos(a)) / SY, rx * Math.sin(a)]);
  }
  // as deep as it is high (ry world px), whatever it is across; it turns to face the camera, so the
  // art's outline stays round its edge from every side (a ball looks the same from all of them)
  return { at: [x, y + ry / SY + on], rings, lid: false, proj: true, seg: 24, squash: ry / (rx * SZ), turn: "ball" };
}

/**
 * A bent bar through `pts` (room px x, z, h), `r` px thick: one round rod per straight run, and a
 * round knuckle at each bend so the outside of the bend has no notch.
 */
export function bent(pts: XZH[], r = 1): (Rod | Turned)[] {
  const runs: (Rod | Turned)[] = pts.slice(1).map((p, i): Rod => ({ rod: [pts[i], p], r, seg: 6 }));
  for (const [x, z, h] of pts.slice(1, -1)) runs.push({ ...ball(x, z - h, r, h - r / SY), seg: 8, turn: false });
  return runs;
}

/**
 * A kettlebell the picture draws 22 px across, its body's foot at floor row `y` + 5 under column `x`:
 * one round shape on a lathe, its handle a stepped dome over the body's top, turned and tipped to face
 * the camera about its foot (a ball's way, shapes.ts `turn: "ball"`) and cut by the drawing, every
 * part wearing the picture where it lies in it (`proj`). From every side and height it is seen as
 * drawn: the handle's loop, its stepped outline and orange feet as the art draws them (a handle built
 * of blocks showed the body's top through its loop as a dark band from some sides, and its feet and
 * top as smooth blobs and teeth).
 */
export function kettlebell(x: number, y: number): { lathe: Turned[] } {
  return {
    lathe: [{ at: [x, y], rings: [[0, 8.5], [1, 10], [11.7, 10], [13.7, 8], [15.7, 6], [17.7, 4], [18.4, 0]], seg: 24, turn: "ball", tip: 0, cut: true, proj: true }],
  };
}

/**
 * Something round lying on its side across the picture (a dumbbell's plates and bar), built column by
 * column from the rows the art draws it on: each run of columns [x0, x1) drawn from row r0 to row r1
 * is a block as deep as it is high, centred on a bar `hc` px up. From home it is exactly the drawing;
 * from any side a solid whose ends step in as the art's outline does, with nothing standing past it.
 */
export function lying(hc: number, cols: [number, number, number, number][], off?: [number, number]): Block[] {
  return cols.map(([x0, x1, r0, r1]): Block => {
    const half = (r1 - r0) / 4, zc = (r0 + r1) / 2 + hc;
    return { x: [x0, x1], z: [zc - half, zc + half], h: [hc - half, hc + half], off, left: { col: x0 + 1 }, right: { col: x1 - 1 } };
  });
}

/** A dumbbell lying across the picture, symmetric about its middle: `plate` is the left plate's columns (outer step first), `bar` the bar's columns and rows. */
export function dumbbell(hc: number, plate: [number, number, number, number][], bar: [number, number, number, number]): Block[] {
  const mid = (bar[0] + bar[1]) / 2;
  const right = plate.map(([x0, x1, r0, r1]): [number, number, number, number] => [2 * mid - x1, 2 * mid - x0, r0, r1]);
  return lying(hc, [...plate, bar, ...right]);
}

/**
 * A chair seen from the side (it faces east or west): the art draws its back
 * as a tall post at one end of the seat. Built as a back panel as deep as the
 * seat (its top shows the upper part of the post, as the picture does), the
 * seat, and four legs.
 * - `front`: floor row under the front legs; `topRow`: the art row of the seat's back outline;
 * - `seatH`: height of the seat top, `legH`: height of the legs (the seat block fills between);
 * - `postTop`: the art row of the top of the post;
 * - `seatFront`: where the seat's front finds its pixels, when the picture draws something else over it.
 * - `backSide` (opt-in): the back's two sides (both "edge" faces), e.g. a plain post painted aside: by
 *   default they run the post's column of the picture back along the side, its rail bands and
 *   highlights drawn out into streaks.
 * - `innerSide` (opt-in): the back's side toward the seat, over `backSide` (where the block runs past the
 *   drawn post into the drawn seat, `{ col }` of the picture just inside the block: from home that side
 *   is seen edge-on, a hairline over the seat, and so wears the seat's own colours there).
 */
export function sideChair(o: {
  post: [number, number];
  seat: [number, number];
  front: number;
  topRow: number;
  seatH: number;
  legH: number;
  postTop: number;
  legs: [number, number][];
  seatFront?: Face;
  backSide?: Face;
  innerSide?: Face;
}): Block[] {
  const z0 = o.topRow + o.seatH, depth = o.front - z0, backH = z0 - o.postTop, ld = 4;
  // the back's top wears the rail's middle column across its width, and its outline columns (an art
  // px each side, as drawn) on rim strips over it: from home the drawn outline, and from a turned view
  // the strip over the side face in view narrows away (no dark slot beside that face)
  const mid = (o.post[0] + o.post[1]) / 2 + 1;
  const out: Block[] = [
    { x: o.post, z: [z0, o.front], h: [o.legH, backH], top: { col: mid, rim: 2 }, ...(o.backSide ? { left: o.backSide, right: o.backSide } : {}),
      ...(o.innerSide ? (o.seat[0] >= o.post[1] ? { right: o.innerSide } : { left: o.innerSide }) : {}) },
    { x: o.seat, z: [z0, o.front], h: [o.legH, o.seatH], front: o.seatFront },
  ];
  for (const x of o.legs) {
    out.push({ x, z: [o.front - ld, o.front], h: [0, o.legH], top: false });
    out.push({ x, z: [z0, z0 + ld], h: [0, o.legH], top: false, off: [0, depth - ld] });
  }
  return out;
}
