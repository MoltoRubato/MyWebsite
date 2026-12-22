/* ============================================================
   VIEW3D / ROOM3D — builds a pop-up diorama of one room from its
   flat art: the floor stays a textured plane, the walls are solid
   blocks with the art projected onto them, and furniture is
   lifted out of the picture and stood where it sits.
   ============================================================ */
import * as THREE from "three";
import type { RoomKey } from "../core/types";
import { ROOMS } from "../world";
import * as PX from "./pixels";
import { CAP_EW, CAP_NS, ROOM_DEFS, SLANT, WALL_H, type LightDef, type WallDef, type WallEW, type WallNS } from "./roomdefs";
import { PITCH, SY, SZ, U, blobTexture, contactShadow, glowSprite, pixelMaterial, pixelTexture, readBitmap } from "./materials";
import { footprint, modelGeometry, paint, rimScale, rimStrips, turnedShows, turnedSides, type Part } from "./models";
import { grow, isPole, isStrip, isTurned, latheArea, latheFootprint, latheGeometry, poleGeometry, stripGeometry, thickCard, turnedGeometry, type Lathe, type Rod } from "./shapes";

const W = 960, H = 640;
/** Colour distance under which a base pixel counts as "the prop, baked in". */
const BAKED = 36;
/** Loose specks smaller than this stay painted where they are. */
const SPECK = 14;
/** The art is drawn at twice its native size: every painted pixel is a 2x2 block. */
const ART_PX = 2;
/** The flat colour the art paints drop shadows in, under and beside furniture. */
const DROP_SHADOW = [0xa7, 0x97, 0x96];
/** (scratch) the camera's view direction, for rim strips (models.ts `rimStrips`). */
const RIM_DIR = new THREE.Vector3();

interface Piece {
  rect: PX.Rect;
  bmp: PX.Bitmap;
  kind: "stand" | "fold";
  /** Image row where the piece's vertical plane meets the floor. */
  plane: number;
  /** stand: the same for its right-hand end, when the card is strung between two depths. */
  planeR?: number;
  /** stand: the floor row under its top edge, when the card leans back against a wall. */
  lean?: number;
  frontH: number;
  /** Hangs on a wall or rests on furniture: no blob shadow on the floor under it. */
  mounted: boolean;
  /** fold: close the two ends, for furniture that is a solid box. */
  sides: boolean;
  /** stand: turns to face the camera (a ball). */
  round: boolean;
  /** Built from solid blocks textured with the art (models.ts), in room px: replaces the card or fold. */
  model?: Part[];
  /** Round parts turned on a lathe (shapes.ts), in room px: built with the blocks, or on their own. */
  lathe?: Lathe[];
  /** stand: a cut-out this many px thick instead of a flat card (shapes.ts). */
  thick?: number;
  /** thick: thickest in its middle, thin at its edges (shapes.ts thickCard `bulge`). */
  bulge?: boolean | "back";
  /** (opt-in, roomdefs `cast`) false: casts no shadow-map shadow. */
  cast?: boolean;
  /** (opt-in, roomdefs `blob`) false: no soft contact blob on the floor under it. */
  blob?: boolean;
  /** (opt-in, roomdefs `hard`) its lathe and model parts cut out hard, at half alpha. */
  hard?: boolean;
  /** (opt-in, roomdefs `sightLift`) its lift off its plane runs along the line of sight (keeps its place in the picture). */
  sightLift?: boolean;
  /** (opt-in, roomdefs `upright`) a card strung between two depths is lit as if it faced the room square on. */
  upright?: boolean;
}

export interface RoomLight {
  def: LightDef;
  light: THREE.PointLight;
  glow: THREE.Sprite | null;
  base: number;
  glowBase: number;
}

export interface RoomBuild {
  key: RoomKey;
  group: THREE.Group;
  /** Furniture, for fading the blob shadows in with the 3D look. */
  pieces: THREE.Object3D[];
  lights: RoomLight[];
  /** Framed area of the room in px (same as the 2D camera's view). */
  view: PX.Rect;
  dispose(): void;
}

export interface RoomImages {
  base: CanvasImageSource;
  props: CanvasImageSource;
  top: CanvasImageSource;
}

/** Dev hook: what each build lifted out of the art, and the live render objects while a room is on screen. */
export const ROOM_DEBUG: {
  pieces: Record<string, { rect: PX.Rect; kind: string; area: number; plane: number; frontH: number; mounted: boolean }[]>;
  /** Loose specks too small to lift: they stay painted flat. */
  specks: Record<string, PX.Rect[]>;
  renderer?: THREE.WebGLRenderer;
  scene?: THREE.Scene;
  camera?: THREE.Camera;
} = { pieces: {}, specks: {} };

function pasteOver(dst: PX.Bitmap, src: PX.Bitmap, r: PX.Rect, pick?: (p: number) => boolean): void {
  const x0 = Math.max(0, r.x), x1 = Math.min(dst.width, r.x + r.w);
  const y0 = Math.max(0, r.y), y1 = Math.min(dst.height, r.y + r.h);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      if (pick && !pick(y * dst.width + x)) continue;
      const i = (y * dst.width + x) * 4;
      const a = src.data[i + 3] / 255;
      if (a <= 0) continue;
      const b = dst.data[i + 3] / 255;
      const o = a + b * (1 - a);
      for (let c = 0; c < 3; c++) dst.data[i + c] = (src.data[i + c] * a + dst.data[i + c] * b * (1 - a)) / o;
      dst.data[i + 3] = o * 255;
    }
  }
}

/**
 * Where the ends of a box-shaped piece are, read off its front face: the
 * outermost columns that are solid (`edge`: past any drop shadow that sticks
 * out at the foot), and the first columns in from them that are mostly body
 * colour rather than outline (`body`: the colour the ends get).
 */
function sideColumns(p: Piece): { edge: [number, number]; body: [number, number] } {
  const { rect, bmp } = p;
  const y0 = rect.h - p.frontH;
  const count = (x: number, lit: boolean): number => {
    let n = 0;
    for (let y = y0; y < rect.h; y++) {
      const i = (y * rect.w + x) * 4;
      if (bmp.data[i + 3] > 200 && (!lit || bmp.data[i] * 0.3 + bmp.data[i + 1] * 0.59 + bmp.data[i + 2] * 0.11 > 96)) n++;
    }
    return n;
  };
  const reach = Math.min(10, rect.w >> 1), need = p.frontH * 0.4;
  const scan = (from: number, step: number, lit: boolean, fallback: number): number => {
    for (let k = 0, x = from; k < reach; k++, x += step) if (count(x, lit) > need) return x;
    return fallback;
  };
  const eL = scan(0, 1, false, 0), eR = scan(rect.w - 1, -1, false, rect.w - 1);
  return { edge: [eL, eR], body: [scan(eL, 1, true, Math.min(eL + 3, rect.w - 1)), scan(eR, -1, true, Math.max(eR - 3, 0))] };
}

/** Two quads sharing an edge: a vertical front and a horizontal top. */
function foldGeometry(p: Piece, uv: (x: number, y: number) => [number, number]): THREE.BufferGeometry {
  const { rect } = p;
  const bottom = rect.y + rect.h, split = bottom - p.frontH;
  const x0 = -rect.w * U * 0.5, x1 = rect.w * U * 0.5;
  const hY = p.frontH * SY * U;
  const zBack = -(split - rect.y) * SZ * U; // local z: 0 is the front edge
  const pos: number[] = [], nor: number[] = [], uvs: number[] = [], idx: number[] = [];
  const quad = (v: number[][], n: number[], t: [number, number][]): void => {
    const b = pos.length / 3;
    v.forEach((q) => pos.push(q[0], q[1], q[2]));
    for (let i = 0; i < 4; i++) nor.push(n[0], n[1], n[2]);
    t.forEach((q) => uvs.push(q[0], q[1]));
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  };
  // front (faces +z): bottom-left, bottom-right, top-right, top-left
  quad(
    [[x0, 0, 0], [x1, 0, 0], [x1, hY, 0], [x0, hY, 0]],
    [0, 0, 1],
    [uv(0, rect.h), uv(rect.w, rect.h), uv(rect.w, rect.h - p.frontH), uv(0, rect.h - p.frontH)],
  );
  // top (faces +y)
  quad(
    [[x0, hY, 0], [x1, hY, 0], [x1, hY, zBack], [x0, hY, zBack]],
    [0, 1, 0],
    [uv(0, rect.h - p.frontH), uv(rect.w, rect.h - p.frontH), uv(rect.w, 0), uv(0, 0)],
  );
  if (p.sides) {
    // the ends repeat the column of art just inside the outline, top to bottom. They stand half a px in under
    // the front's outline column: seen nearly edge-on an end is a sliver thinner than that half, which the
    // outline covers (at the outline's own edge it showed as a dotted line of the end's colour beside it)
    const { edge, body } = sideColumns(p);
    for (const [x, n, u] of [[x0 + (edge[0] + 0.5) * U, -1, body[0] + 0.5], [x0 + (edge[1] + 0.5) * U, 1, body[1] + 0.5]] as const) {
      const lo = uv(u, rect.h), hi = uv(u, rect.h - p.frontH);
      const front = [x, 0, 0], back = [x, 0, zBack], backTop = [x, hY, zBack], frontTop = [x, hY, 0];
      quad(n < 0 ? [back, front, frontTop, backTop] : [front, back, backTop, frontTop], [n, 0, 0], [lo, lo, hi, hi]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  return g;
}

/**
 * An upright card. Its origin is where the left end's plane meets the floor;
 * a card strung between two depths runs back (or forward) to `planeR` at its
 * right end, gaining exactly the height it loses in the picture.
 */
function standGeometry(p: Piece, uv: (x: number, y: number) => [number, number]): THREE.BufferGeometry {
  const { rect } = p;
  const x0 = -rect.w * U * 0.5, x1 = rect.w * U * 0.5;
  const pr = p.planeR ?? p.plane;
  const zR = (pr - p.plane) * SZ * U;
  const top = (plane: number): number => (plane - rect.y) * SY * U;
  const bot = (plane: number): number => (plane - rect.y - rect.h) * SY * U;
  // a leaning card is still shaded as if it stood upright, like the picture it comes from
  // (`upright`, opt-in: a strung one too, as if it faced the room square on)
  const n = p.upright ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(-zR, 0, rect.w * U).normalize();
  const g = new THREE.BufferGeometry();
  if (p.lean != null) {
    const zT = (p.lean - p.plane) * SZ * U, yT = top(p.lean), yB = bot(p.plane);
    g.setAttribute("position", new THREE.Float32BufferAttribute([x0, yB, 0, x1, yB, 0, x1, yT, zT, x0, yT, zT], 3));
  } else g.setAttribute("position", new THREE.Float32BufferAttribute([x0, bot(p.plane), 0, x1, bot(pr), zR, x1, top(pr), zR, x0, top(p.plane), 0], 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute([n.x, 0, n.z, n.x, 0, n.z, n.x, 0, n.z, n.x, 0, n.z], 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute([...uv(0, rect.h), ...uv(rect.w, rect.h), ...uv(rect.w, 0), ...uv(0, 0)], 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}

/**
 * The drop shadows painted into the loose art: shadow-coloured pixels that
 * reach the outside of their sprite (under a table, along the foot of a
 * bookcase). They are part of the floor, not of the furniture: lifted with it
 * they would stand up as a grey skirt. A shadow that falls on the furniture
 * itself (a TV's on its console) is closed in by it and stays.
 */
function dropShadows(art: PX.Bitmap, mask: Uint8Array): Uint8Array {
  const is = (p: number): boolean => mask[p] === 1 && art.data[p * 4] === DROP_SHADOW[0] && art.data[p * 4 + 1] === DROP_SHADOW[1] && art.data[p * 4 + 2] === DROP_SHADOW[2];
  const out = new Uint8Array(W * H);
  const todo: number[] = [];
  const around = (p: number): number[] => {
    const x = p % W, y = (p - x) / W;
    return [x > 0 ? p - 1 : -1, x < W - 1 ? p + 1 : -1, y > 0 ? p - W : -1, y < H - 1 ? p + W : -1];
  };
  for (let p = 0; p < W * H; p++) {
    if (is(p) && around(p).some((q) => q < 0 || !mask[q])) {
      out[p] = 1;
      todo.push(p);
    }
  }
  while (todo.length) {
    for (const q of around(todo.pop()!)) {
      if (q >= 0 && !out[q] && is(q)) {
        out[q] = 1;
        todo.push(q);
      }
    }
  }
  return out;
}

// ---------- walls ----------

const wallH = (w: WallDef): number => w.h ?? WALL_H;
/** The cap edge a side wall's leaning face hangs from, and which way it leans (+1 east, -1 west). */
const innerEdge = (w: WallNS): [number, number] => (w.lean === "e" ? [w.x + CAP_NS, 1] : [w.x, -1]);
const wedgeStart = (w: WallNS): number => w.wedgeFrom ?? w.z0 + CAP_EW;

/**
 * The rows of the picture that a side wall's leaning face covers in column
 * `px` (first row, one past the last), grown sideways by `grow` px; null when
 * the column misses it.
 */
function wedgeRows(w: WallNS, px: number, grow = 0): [number, number] | null {
  const [inner, dir] = innerEdge(w), h = wallH(w);
  const t = ((px + 0.5 - inner) * dir) / SLANT; // 0 under the cap, 1 at the floor
  if (t < -grow / SLANT || t > 1 + grow / SLANT) return null;
  const up = h * (1 - Math.max(0, Math.min(1, t)));
  // the face's two slanted edges are steep: a px sideways is h / SLANT rows
  const rows = (grow * h) / SLANT;
  return [wedgeStart(w) - up - rows, w.z1 - up + rows];
}

/**
 * (`drawnFace`) The first row of the drawn outline over column `px` of a stub's leaning face: from a little inside
 * the face, up over its own colour and the dark of its outline, in the picture as drawn.
 */
function stairTop(w: WallNS, px: number, drawn: PX.Bitmap): number {
  const edge = wedgeRows(w, px)![0];
  const at = (y: number): number => {
    const i = (y * W + px) * 4;
    return drawn.data[i + 3] > 200 ? (drawn.data[i] << 16) | (drawn.data[i + 1] << 8) | drawn.data[i + 2] : -1;
  };
  const dark = (c: number): boolean => c >= 0 && (c >> 16) * 0.3 + ((c >> 8) & 255) * 0.59 + (c & 255) * 0.11 < 70;
  let y = Math.min(H - 1, Math.ceil(edge) + 4);
  const own = at(y);
  while (y > Math.max(1, edge - 8)) {
    const c = at(y - 1);
    if (c !== own && !dark(c)) break;
    y--;
  }
  return y;
}

/** A side wall whose south end runs into the face of an east-west wall (rather than being cut off at the front of the room). */
function meetsWall(w: WallNS, walls: WallDef[]): boolean {
  return walls.some((o) => o.run === "ew" && o.base === w.z1 && (o.x1 === w.x || o.x0 === w.x + CAP_NS));
}

interface WallZones {
  /** Per pixel: 0 = floor, otherwise the id of the wall band it belongs to. */
  zone: Uint8Array;
  /** Ids of bands that run down the picture. */
  upright: Set<number>;
  /** Ids of wall faces (bands whose rows are one flat colour). */
  faces: Set<number>;
}

function wallZones(walls: WallDef[]): WallZones {
  const zone = new Uint8Array(W * H);
  const upright = new Set<number>(), faces = new Set<number>();
  const fill = (id: number, x0: number, y0: number, x1: number, y1: number): void => {
    for (let y = Math.max(0, y0); y < Math.min(H, y1); y++) zone.fill(id, y * W + Math.max(0, x0), y * W + Math.min(W, x1));
  };
  let next = 1;
  const faceIds = new Map<number, number>();
  const faceId = (base: number, h: number): number => {
    const k = base * 1000 + h;
    if (!faceIds.has(k)) {
      faceIds.set(k, next++);
      faces.add(faceIds.get(k)!);
    }
    return faceIds.get(k)!;
  };
  for (const w of walls) {
    if (w.run !== "ew") continue;
    const h = wallH(w);
    fill(next++, w.x0, w.base - h - CAP_EW, w.x1, w.base - h); // cap
    fill(faceId(w.base, h), w.x0, w.base - h, w.x1, w.base);
  }
  for (const w of walls) {
    if (w.run !== "ns") continue;
    const h = wallH(w), [inner, dir] = innerEdge(w);
    // its end and the triangle under the leaning face continue the wall it runs into
    if (meetsWall(w, walls)) fill(faceId(w.z1, h), Math.min(w.x, inner + dir * SLANT), w.z1 - h, Math.max(w.x + CAP_NS, inner + dir * SLANT), w.z1);
    const id = next++;
    upright.add(id);
    fill(id, w.x, w.z0 - h, w.x + CAP_NS, w.z1 - h); // cap (drawn over whatever is behind it)
  }
  return { zone, upright, faces };
}

/** The colour that turns up most often in a list of RGB triples. */
function commonest(cols: number[]): [number, number, number] {
  const n = new Map<number, number>();
  let best = cols[0] ?? 0xa1a1a1, top = 0;
  for (const c of cols) {
    const k = (n.get(c) ?? 0) + 1;
    n.set(c, k);
    if (k > top) {
      top = k;
      best = c;
    }
  }
  return [best >> 16, (best >> 8) & 255, best & 255];
}

/**
 * Solid walls. `art` is the room picture with the furniture painted out; the
 * faces that the picture shows are textured by projecting it back on (the
 * point x, z, h is drawn at x, z - h). A leaning face and the hidden outer
 * faces get flat swatches, which are painted into free rows of `art`.
 *
 * Every face the picture shows is lit like the floor or like a wall that
 * looks south, whichever way it really points: the art already carries its
 * own shading, and the room's light is balanced so those two come out as drawn.
 */
/**
 * `art` is the repaired picture the walls are textured from (their face
 * colours are painted into it too); `drawn` is the picture before any floor
 * was painted back in, where a leaning face is still drawn whole.
 */
function wallGeometry(walls: WallDef[], art: PX.Bitmap, drawn: PX.Bitmap, flatSides = false): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], uvs: number[] = [], idx: number[] = [];
  /** (opt-in `flatSides`, RoomDef3D `flatSideWalls`) the side walls' leaning faces (and the triangle under each where it meets a wall), drawn as a second group (material 1). */
  const idxFlat: number[] = [];
  type P3 = [number, number, number]; // x, h, z in art px
  type UV = [number, number];
  const UP: P3 = [0, 1, 0], SOUTH: P3 = [0, 0, 1];
  /** Lit by the fill light alone: a face in shade (a cut end, so it reads apart from the white top it meets). */
  const SHADE: P3 = [0, 0, -1];
  const world = (p: P3): THREE.Vector3 => new THREE.Vector3(p[0] * U, p[1] * SY * U, p[2] * SZ * U);
  const proj = (p: P3): UV => [p[0] / W, (p[2] - p[1]) / H];
  /**
   * A flat polygon (3 or 4 corners) that shows toward `facing`. `uv` gives each
   * corner's texture point (default: the projection), `lit` the normal it is
   * shaded with (default: its own).
   */
  /** (`drawnFace`) per moving corner: its vertex, its world z from home, its world z once turned (see `to`) */
  const morph: number[] = [];
  const face = (pts: P3[], facing: P3, o: { uv?: UV[]; lit?: P3; flat?: boolean; into?: number[]; to?: (number | null)[] } = {}): void => {
    let v = pts.map(world), t = o.uv ?? pts.map(proj), to = o.to;
    const n = new THREE.Vector3().subVectors(v[1], v[0]).cross(new THREE.Vector3().subVectors(v[2], v[0])).normalize();
    if (n.dot(new THREE.Vector3(facing[0], facing[1], facing[2])) < 0) {
      v = v.slice().reverse();
      t = t.slice().reverse();
      to = to?.slice().reverse();
      n.negate();
    }
    if (o.lit) n.set(o.lit[0], o.lit[1], o.lit[2]);
    const b = pos.length / 3;
    v.forEach((q, i) => {
      // (`to`: the floor row (art px) this corner moves to as the camera leaves the home view)
      if (to?.[i] != null) morph.push(b + i, q.z, to[i]! * SZ * U);
      pos.push(q.x, q.y, q.z);
      nor.push(n.x, n.y, n.z);
      uvs.push(t[i][0], t[i][1]);
    });
    const into = o.into ?? (o.flat && flatSides ? idxFlat : idx);
    into.push(b, b + 1, b + 2);
    if (v.length === 4) into.push(b, b + 2, b + 3);
  };

  // swatches live in the empty rows above the room
  const paint = (x: number, y: number, w: number, h: number, c: [number, number, number]): void => {
    for (let yy = y; yy < y + h; yy++) {
      for (let xx = x; xx < x + w; xx++) {
        const i = (yy * W + xx) * 4;
        art.data[i] = c[0];
        art.data[i + 1] = c[1];
        art.data[i + 2] = c[2];
        art.data[i + 3] = 255;
      }
    }
  };
  const at = (x: number, y: number, src = art): number => {
    const i = (y * W + x) * 4;
    return src.data[i + 3] > 200 ? (src.data[i] << 16) | (src.data[i + 1] << 8) | src.data[i + 2] : -1;
  };
  const sides = walls.filter((w): w is WallNS => w.run === "ns");
  /** For each side wall: the colours across its leaning face, cap edge to floor. */
  const profiles = sides.map((w) => {
    const [inner, dir] = innerEdge(w), h = wallH(w);
    const out: [number, number, number][] = [];
    for (let i = 0; i < SLANT; i++) {
      const px = dir > 0 ? inner + i : inner - 1 - i;
      // rows where the whole width of the face is in the picture; failing that, this
      // column's own rows, as drawn (the floor painted back in front of a stub covers them)
      let r0 = wedgeStart(w), r1 = w.z1 - h;
      const short = r1 <= r0;
      if (short) [r0, r1] = wedgeRows(w, px)!.map(Math.round) as [number, number];
      const cols: number[] = [];
      for (let y = r0; y < r1; y++) {
        const c = at(px, y, short ? drawn : art);
        if (c >= 0) cols.push(c);
      }
      out.push(commonest(cols));
    }
    return out;
  });
  const STRIP_Y = 6, PAD = 3;
  const stripX = (k: number): number => 8 + k * (SLANT + PAD * 2 + 2);
  profiles.forEach((prof, k) => {
    for (let i = -PAD; i < SLANT + PAD; i++) paint(stripX(k) + PAD + i, STRIP_Y - 2, 1, 5, prof[Math.max(0, Math.min(SLANT - 1, i))]);
  });
  // the outer faces take the leaning face's main colour: the same plaster, in shade
  const body = profiles.length ? commonest(profiles[0].map((c) => (c[0] << 16) | (c[1] << 8) | c[2])) : ([161, 161, 161] as [number, number, number]);
  paint(8, 14, 8, 8, body);
  const plain: UV = [12 / W, 18 / H];
  const flat = (pts: P3[], facing: P3): void => face(pts, facing, { uv: pts.map(() => plain) });
  // (opt-in, WallNS `drawnFace`) a stub's leaning face as drawn: its part of the picture before any floor was painted
  // back, copied into the free columns left of every room (x 40.., the rows it has in the room), and per column of
  // the face the row its drawn outline starts on (scanning up from inside the face over its own colour and the dark)
  const drawnAside = new Map<WallNS, number>();
  /** (`drawnFace`) the face drawn as a stair from home, its treads easing into one straight edge as the camera turns */
  const idxStair: number[] = [];
  sides.filter((w) => w.drawnFace).forEach((w, k) => {
    const [inner, dir] = innerEdge(w), h = wallH(w);
    const x0 = Math.min(inner, inner + dir * SLANT) - 2, x1 = Math.max(inner, inner + dir * SLANT) + 2, to = 40 + k * 24;
    for (let y = Math.max(0, w.z0 - h - 10); y < Math.min(H, w.z1 + 1); y++) {
      for (let x = x0; x < x1; x++) for (let c = 0; c < 4; c++) art.data[(y * W + to + x - x0) * 4 + c] = drawn.data[(y * W + x) * 4 + c];
    }
    drawnAside.set(w, to - x0);
  });

  for (const w of walls) {
    const h = wallH(w);
    if (w.run === "ew") {
      const { x0, x1, base } = w, back = base - CAP_EW;
      face([[x0, h, back], [x1, h, back], [x1, h, base], [x0, h, base]], UP); // cap
      face([[x0, 0, base], [x1, 0, base], [x1, h, base], [x0, h, base]], SOUTH); // the face the room sees
      flat([[x0, 0, back], [x1, 0, back], [x1, h, back], [x0, h, back]], [0, 0, -1]);
      flat([[x0, 0, back], [x0, 0, base], [x0, h, base], [x0, h, back]], [-1, 0, 0]);
      flat([[x1, 0, back], [x1, 0, base], [x1, h, base], [x1, h, back]], [1, 0, 0]);
      continue;
    }
    const { x, z0, z1 } = w, xe = x + CAP_NS;
    const [inner, dir] = innerEdge(w), foot = inner + dir * SLANT, outer = dir > 0 ? x : xe, zs = wedgeStart(w);
    face([[x, h, z0], [xe, h, z0], [xe, h, z1], [x, h, z1]], UP); // cap
    // the leaning face: one clean strip of colour from the cap edge down to the floor
    const k = sides.indexOf(w), v = (STRIP_Y + 0.5) / H, uTop = (stripX(k) + PAD) / W, uFoot = (stripX(k) + PAD + SLANT) / W;
    const aside = drawnAside.get(w);
    /** (`drawnFace`) a point's place in the picture copied aside */
    const drawnUV = (p: P3): UV => [(p[0] + aside!) / W, (p[2] - p[1]) / H];
    if (aside == null) {
      face([[inner, h, zs], [inner, h, z1], [foot, 0, z1], [foot, 0, zs]], [dir * h * SY, SLANT, 0], { uv: [[uTop, v], [uTop, v], [uFoot, v], [uFoot, v]], lit: UP, flat: true });
    } else {
      // (`drawnFace`) one strip per column, from its drawn outline's first row down to the south end: from
      // home the drawn stair. (A row of the picture runs aslant across this sloping face, so turned or seen
      // from higher up the stair's treads splay into a sawtooth: as the camera leaves home the strips' north
      // ends ease onto the face's straight north edge (`to`, room3d `homeness`), each still wearing its own
      // column from its drawn outline down, so the outline follows the edge and nothing switches at once.)
      const hf = (x: number): number => h * (1 - Math.max(0, Math.min(1, ((x - inner) * dir) / SLANT)));
      for (let i = 0; i < SLANT; i++) {
        const a = dir > 0 ? inner + i : inner - 1 - i, b = a + 1, top = stairTop(w, a, drawn);
        const pts: P3[] = [[a, hf(a), Math.min(z1, top + hf(a))], [b, hf(b), Math.min(z1, top + hf(b))], [b, hf(b), z1], [a, hf(a), z1]];
        // (each strip wears its own column only, at the texels' middle: eased onto the straight edge, a strip's
        // outline no longer lines up with its neighbour's, whose dark, blended in at the seam, hung below the edge)
        const uv = pts.map((p): UV => [(a + 0.5 + aside) / W, drawnUV(p)[1]]);
        face(pts, [dir * h * SY, SLANT, 0], { uv, lit: UP, into: idxStair, to: [zs, zs, null, null] });
      }
    }
    // south end: the block and the triangle under the leaning face. Flush with a
    // wall it runs into, it is more of that wall; cut off at the front of the room, it is a section
    // (opt-in `meetsFront`: it meets the front wall the art draws flat, so its end is lit as drawn too)
    const lit = meetsWall(w, walls) || w.meetsFront ? SOUTH : SHADE;
    // (opt-in `section`: a stub cut off at the front shows the plaster it is made of, not the white of its cap run on down)
    face([[x, 0, z1], [xe, 0, z1], [xe, h, z1], [x, h, z1]], SOUTH, w.section ? { lit, uv: [plain, plain, plain, plain] } : { lit });
    const under: P3[] = [[inner, 0, z1], [foot, 0, z1], [inner, h, z1]];
    face(under, SOUTH, aside == null ? { lit, flat: lit === SOUTH } : { lit, flat: lit === SOUTH, uv: under.map(drawnUV) });
    // the faces the room never shows
    flat([[inner, 0, zs], [foot, 0, zs], [inner, h, zs]], [0, 0, -1]);
    flat([[x, 0, z0], [xe, 0, z0], [xe, h, z0], [x, h, z0]], [0, 0, -1]);
    flat([[outer, 0, z0], [outer, 0, z1], [outer, h, z1], [outer, h, z0]], [-dir, 0, 0]);
    if (zs > z0) flat([[inner, 0, z0], [inner, 0, zs], [inner, h, zs], [inner, h, z0]], [dir, 0, 0]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex([...idx, ...idxFlat]);
  if (flatSides) {
    g.addGroup(0, idx.length, 0);
    g.addGroup(idx.length, idxFlat.length, 1);
  }
  // (`drawnFace`) the stair, its own geometry on its own copy of the positions (its north ends move: see `morph`)
  if (idxStair.length) {
    const p = new THREE.BufferGeometry();
    p.setAttribute("position", g.getAttribute("position").clone());
    for (const name of ["normal", "uv"]) p.setAttribute(name, g.getAttribute(name));
    p.setIndex(idxStair);
    g.userData.drawnFace = { stair: p, morph };
  }
  return g;
}

/**
 * How far from the home view a turn or tip (radians, either way) has to take the camera before what is built
 * for home only (a stub's drawn stair, the slab's skirt tucked in under the front edge) has eased all the way
 * into its turned shape.
 */
const HOME_SPAN = 0.08;
/**
 * 1 at the home view, easing to 0 as the camera turns or tips HOME_SPAN away from it (flat near home: the
 * tail of a drag's spring back moves nothing that shows).
 */
function homeness(camera: THREE.Camera): number {
  camera.getWorldDirection(RIM_DIR);
  const yaw = Math.atan2(-RIM_DIR.x, -RIM_DIR.z), pitch = Math.asin(Math.max(-1, Math.min(1, -RIM_DIR.y)));
  const d = Math.min(1, Math.hypot(yaw, pitch - PITCH) / HOME_SPAN);
  return 1 - d * d * (3 - 2 * d);
}

/**
 * Moves corners between their home and turned places (`morph`: vertex, world z from home, world z turned) as
 * `homeness` says, on `geo`'s own positions; for the camera that draws the room (not a shadow map's).
 */
function homeMorph(mesh: THREE.Mesh, geo: THREE.BufferGeometry, morph: ArrayLike<number>): void {
  const at = geo.getAttribute("position") as THREE.BufferAttribute;
  let was = 1;
  mesh.onBeforeRender = (_r, _s, camera, _g, material) => {
    const m = material as THREE.Material & { isMeshDepthMaterial?: boolean; isMeshDistanceMaterial?: boolean };
    if (m.isMeshDepthMaterial || m.isMeshDistanceMaterial) return;
    const k = homeness(camera);
    if (k === was) return;
    was = k;
    for (let i = 0; i < morph.length; i += 3) at.setZ(morph[i], morph[i + 2] + (morph[i + 1] - morph[i + 2]) * k);
    at.needsUpdate = true;
  };
}

/** How far the slab under the room hangs below the floor, in world units. */
const SLAB_DEPTH = 0.44;
/** The slab's colour just under the floor's edge. */
const SLAB_TOP = 0x1d1826;

/**
 * The slab the room sits on: a skirt hanging from every outside edge of the
 * floor, one quad per straight run of edge. It is dark under the floor and
 * fades into the background below, so it has no lower edge to show.
 */
function slabGeometry(floor: PX.Bitmap, top: THREE.Color, bottom: THREE.Color): THREE.BufferGeometry {
  const solid = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < W && y < H && floor.data[(y * W + x) * 4 + 3] >= 128;
  const pos: number[] = [], col: number[] = [];
  /** (the tucked-in lower corners: vertex, world z from home, world z turned; see `homeMorph`) */
  const morph: number[] = [];
  /** `back`: how far north its lower edge lies from home (world units; once turned it hangs straight down) */
  const hang = (ax: number, az: number, bx: number, bz: number, back = 0): void => {
    const a = [ax * U, az * U * SZ], b = [bx * U, bz * U * SZ];
    if (back) for (const [i, z] of [[2, b[1]], [4, b[1]], [5, a[1]]]) morph.push(pos.length / 3 + i, z - back, z);
    pos.push(a[0], 0, a[1], b[0], 0, b[1], b[0], -SLAB_DEPTH, b[1] - back, a[0], 0, a[1], b[0], -SLAB_DEPTH, b[1] - back, a[0], -SLAB_DEPTH, a[1] - back);
    for (const low of [0, 0, 1, 0, 1, 1]) {
      const c = low ? bottom : top;
      col.push(c.r, c.g, c.b);
    }
  };
  // runs along the rows, then down the columns: where the floor stops, the slab starts
  // (under a south edge, the front of the room, it runs back in under the floor along the home line of sight
  // (45 degrees: as far north as down): from home it is edge-on, and the front wall's drawn cap and outline
  // end on the void as in the picture, not on a dark maroon band; as the camera leaves home its lower edge
  // eases forward until it hangs straight down, one band with the side skirts at the front corners)
  const backSouth = (SLAB_DEPTH * SZ) / SY;
  for (let y = 0; y <= H; y++) {
    let from = 0, side = 0;
    for (let x = 0; x <= W; x++) {
      const n = solid(x, y - 1), s = solid(x, y);
      const k = x < W && n !== s ? (n ? 1 : -1) : 0;
      if (k === side) continue;
      if (side) hang(from, y, x, y, side > 0 ? backSouth : 0);
      from = x;
      side = k;
    }
  }
  for (let x = 0; x <= W; x++) {
    let from = 0, side = 0;
    for (let y = 0; y <= H; y++) {
      const w = solid(x - 1, y), e = solid(x, y);
      const k = y < H && w !== e ? (w ? 1 : -1) : 0;
      if (k === side) continue;
      if (side) hang(x, from, x, y);
      from = y;
      side = k;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.userData.morph = morph;
  return g;
}

/**
 * Build a room, a step at a time: each `yield` is a place to stop and let the page draw a frame. The
 * 3D view runs a few steps per task when it builds the first room ahead, at the title screen (all in
 * one go, the lounge held the page, and the pointer, still for most of a second), and all at once
 * behind the veil of a room change.
 */
export function* buildRoomSteps(key: RoomKey, imgs: RoomImages): Generator<void, RoomBuild, void> {
  const def = ROOM_DEFS[key];
  const base = readBitmap(imgs.base, W, H);
  const props = readBitmap(imgs.props, W, H);
  const top = readBitmap(imgs.top, W, H);
  const loose: PX.Bitmap = { width: W, height: H, data: props.data.slice() };
  PX.compositeOver(loose, top);
  /** The loose art as drawn, before any cut is patched over. */
  const drawn = loose.data.slice();

  const floor: PX.Bitmap = { width: W, height: H, data: base.data.slice() };
  const mask = PX.alphaMask(loose);
  yield;
  const lifted = new Uint8Array(W * H);
  const pieces: Piece[] = [];
  /** Pixels that must not be copied when floor is painted back in: shadows, and wall art lying in the floor's part of the picture. */
  const notFloor = new Uint8Array(W * H);

  // 0. painted drop shadows stay on the floor
  const shade = dropShadows(loose, mask);
  for (let p = 0; p < W * H; p++) {
    if (!shade[p]) continue;
    for (let k = 0; k < 4; k++) floor.data[p * 4 + k] = loose.data[p * 4 + k];
    mask[p] = 0;
    notFloor[p] = 1;
  }
  yield;

  // 1. hand-carved pieces (a TV off its console, bunting off a bookcase)
  const peeled = new Uint8Array(W * H);
  const near = (a: PX.Bitmap, b: PX.Bitmap, p: number): boolean => {
    const i = p * 4;
    return Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]) < BAKED;
  };
  for (const c of def.cuts) {
    yield;
    const fromTop = c.layer === "top", fromBase = c.layer === "base";
    const shared = c.share ?? [];
    const parts = [c.rect, ...(c.also ?? []), ...shared];
    const r = parts.reduce(PX.union);
    const inShared = (p: number): boolean => shared.some((q) => PX.contains(q, p % W, Math.floor(p / W)));
    const inShape = (p: number): boolean => {
      if (!parts.some((q) => PX.contains(q, p % W, Math.floor(p / W)))) return false;
      if (c.shape !== "ellipse") return true;
      // tested at the centre of the art pixel (a 2x2 block) it falls in, which is how a pixel-art ball is drawn
      const e = c.rect, block = (v: number): number => (Math.floor(v / ART_PX) + 0.5) * ART_PX;
      const u = (block((p % W) - e.x) - e.w / 2) / (e.w / 2), v = (block(Math.floor(p / W) - e.y) - e.h / 2) / (e.h / 2);
      return u * u + v * v <= 1;
    };
    const src = fromBase ? base : fromTop ? top : loose;
    const colour = (p: number): number => (src.data[p * 4] << 16) | (src.data[p * 4 + 1] << 8) | src.data[p * 4 + 2];
    /**
     * A pixel the cut leaves to the piece behind (a bunch of flowers drawn over its neighbours):
     * one of their colours, or of the ink both are drawn in where their colours are nearer than its own.
     */
    const left = (p: number): boolean => {
      if (!c.except) return false;
      const k = colour(p);
      if (c.except.includes(k)) return true;
      if (!c.ink?.includes(k)) return false;
      const x = p % W, y = (p - x) / W;
      for (let d = 1; d <= 8; d++) {
        let mine = false, theirs = false;
        for (let dy = -d; dy <= d; dy++) {
          for (let dx = -d; dx <= d; dx++) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) !== d || x + dx < 0 || y + dy < 0 || x + dx >= W || y + dy >= H) continue;
            const q = (y + dy) * W + x + dx;
            if (src.data[q * 4 + 3] <= 8) continue;
            const kq = colour(q);
            if (c.except.includes(kq)) theirs = true;
            else if (!c.ink.includes(kq) && inShape(q) && mask[q] === 1) mine = true;
          }
        }
        if (mine || theirs) return !mine;
      }
      return false;
    };
    const bmp = fromBase
      ? PX.cutOut(base, r, (p) => inShape(p) && base.data[p * 4 + 3] > 200 && !left(p))
      : PX.cutOut(src, r, (p) => mask[p] === 1 && inShape(p) && (!fromTop || top.data[p * 4 + 3] > 8) && !left(p));
    const b = PX.bounds(bmp);
    if (!b) continue;
    const taken: number[] = [];
    for (let y = 0; y < r.h; y++) {
      for (let x = 0; x < r.w; x++) {
        if (bmp.data[(y * r.w + x) * 4 + 3] <= 8) continue;
        const p = (r.y + y) * W + r.x + x;
        // lifted off the base art: the wall (or floor) behind it is painted back in
        if (fromBase) {
          peeled[p] = 1;
          continue;
        }
        if (!fromTop) {
          lifted[p] = 1;
          // lying on a mat or rug that stays flat: the floor under it is filled in from the pattern around it
          if (c.fill) peeled[p] = 1;
          if (!inShared(p)) taken.push(p);
          continue;
        }
        // peeled off the top layer: whatever it covered shows again and is lifted on its own
        if (base.data[p * 4 + 3] > 200 && near(base, top, p)) peeled[p] = 1;
        for (let k = 0; k < 4; k++) loose.data[p * 4 + k] = props.data[p * 4 + k];
        mask[p] = props.data[p * 4 + 3] > 8 ? 1 : 0;
      }
    }
    // (opt-in, roomdefs `under`) its own pixels carried on in under those it leaves to the piece drawn over it
    // (after the loop above: they stay that piece's in the flat art, and only this piece's card gains them)
    let bb = b;
    if (c.under && c.except && !fromTop && !fromBase) {
      const own = bmp.data.slice();
      for (let y = 0; y < r.h; y++) {
        for (let x = 0; x < r.w; x++) {
          const i = y * r.w + x, p = (r.y + y) * W + r.x + x;
          if (own[i * 4 + 3] > 8 || src.data[p * 4 + 3] <= 8 || !inShape(p) || !left(p)) continue;
          let near = -1;
          for (let d = 1; d <= c.under && near < 0; d++) {
            for (let dy = -d; dy <= d && near < 0; dy++) {
              for (let dx = -d; dx <= d && near < 0; dx++) {
                const X = x + dx, Y = y + dy;
                if (Math.max(Math.abs(dx), Math.abs(dy)) !== d || X < 0 || Y < 0 || X >= r.w || Y >= r.h) continue;
                if (own[(Y * r.w + X) * 4 + 3] > 8) near = Y * r.w + X;
              }
            }
          }
          if (near >= 0) for (let k = 0; k < 4; k++) bmp.data[i * 4 + k] = own[near * 4 + k];
        }
      }
      bb = PX.bounds(bmp) ?? b;
    }
    const rect = { x: r.x + bb.x, y: r.y + bb.y, w: bb.w, h: bb.h };
    pieces.push({
      rect,
      bmp: PX.crop(bmp, bb),
      kind: c.kind,
      plane: c.span?.[0] ?? c.baseY ?? rect.y + rect.h,
      planeR: c.span?.[1],
      lean: c.lean,
      frontH: c.frontH ?? 0,
      mounted: c.baseY != null || !!c.span || !!c.noShadow,
      sides: false,
      round: !!c.round,
      model: c.model,
      lathe: c.lathe,
      thick: c.thick,
      bulge: c.bulge,
      cast: c.cast,
      blob: c.blob,
      hard: c.hard,
      sightLift: c.sightLift,
      upright: c.upright,
    });
    if (fromTop || fromBase) continue;
    const gone = new Uint8Array(W * H);
    for (const p of taken) gone[p] = 1;
    for (const p of taken) {
      mask[p] = 0;
      if (!c.patch) continue;
      // repaint from the nearest pixel of the same sprite on this row, just outside the cut
      const y = Math.floor(p / W), x = p % W;
      for (let d = 1; d <= r.w; d++) {
        const l = x - d, rr = x + d;
        const src = l >= r.x - 2 && mask[y * W + l] && !gone[y * W + l] ? y * W + l : rr < r.x + r.w + 2 && mask[y * W + rr] && !gone[y * W + rr] ? y * W + rr : -1;
        if (src < 0) continue;
        for (let k = 0; k < 4; k++) loose.data[p * 4 + k] = loose.data[src * 4 + k];
        mask[p] = 1;
        lifted[p] = 0;
        break;
      }
    }
  }

  // 2. flat things (rugs, mats, a mirror) stay painted where they are
  for (const r of def.keep) pasteOver(floor, loose, r);
  PX.eraseRects(mask, W, def.keep);

  // 3. every remaining loose sprite becomes a piece
  const backs = def.walls.filter((w): w is WallEW => w.run === "ew");
  yield;
  const { labels, comps } = PX.label(mask, W, 1);
  yield;
  const specks: PX.Rect[] = [];
  for (const c of comps) {
    yield;
    const rule = def.rules.find((r) => labels[r.at[1] * W + r.at[0]] === c.id);
    if (rule?.kind === "keep" || c.area < SPECK) {
      pasteOver(floor, loose, c, (p) => labels[p] === c.id);
      if (rule?.kind !== "keep") specks.push({ x: c.x, y: c.y, w: c.w, h: c.h });
      continue;
    }
    const bottom = c.y + c.h, cx = c.x + c.w / 2;
    const wall = backs.find((w) => cx >= w.x0 && cx < w.x1 && bottom <= w.base + 1 && c.y >= w.base - wallH(w) - CAP_EW - 2);
    const mounted = !!wall && rule?.baseY == null;
    const kind = rule?.kind === "fold" && !mounted ? "fold" : "stand";
    for (let y = c.y; y < bottom; y++) for (let x = c.x; x < c.x + c.w; x++) if (labels[y * W + x] === c.id) lifted[y * W + x] = 1;
    pieces.push({
      rect: { x: c.x, y: c.y, w: c.w, h: c.h },
      bmp: PX.cutOut(loose, c, (p) => labels[p] === c.id),
      kind,
      plane: rule?.baseY ?? (mounted ? wall!.base : bottom),
      lean: kind === "stand" ? rule?.lean : undefined,
      frontH: Math.min(rule?.frontH ?? 0, c.h - 2),
      mounted,
      sides: !!rule?.sides,
      round: !!rule?.round && kind === "stand",
      model: rule?.model,
      lathe: rule?.lathe,
      thick: rule?.thick,
      bulge: rule?.bulge,
      cast: rule?.cast,
      blob: rule?.blob,
      hard: rule?.hard,
    });
  }

  // 4. paint the picture back in where a lifted piece was baked into the base art,
  //    and where the art draws the leaning face of a side wall across another wall
  const sides = def.walls.filter((w): w is WallNS => w.run === "ns");
  const { zone, upright, faces } = wallZones(def.walls);
  const hole = new Uint8Array(W * H), donor = new Uint8Array(W * H);
  /**
   * A floor pixel under a lifted sprite that is not floor either: some other
   * piece of furniture baked into the base art where the loose layers draw
   * something else over it (a conga drum behind the one in front, the top of
   * a keyboard stand). Its little neighbourhood matches none of the floor a
   * whole number of tiles away, so it goes too. (One colour alone would match
   * too easily: the outline of a rug a tile away is the same dark as any other.)
   */
  const opaque = (q: number): boolean => base.data[q * 4 + 3] > 200;
  const same = (a: number, b: number): boolean => {
    const i = a * 4, j = b * 4;
    return Math.abs(base.data[i] - base.data[j]) + Math.abs(base.data[i + 1] - base.data[j + 1]) + Math.abs(base.data[i + 2] - base.data[j + 2]) < BAKED;
  };
  const foreign = (p: number): boolean => {
    const x = p % W, y = (p - x) / W;
    let seen = 0;
    for (let k = 1; k <= 2; k++) {
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const sx = x + dx * def.period * k, sy = y + dy * def.period * k;
        if (sx < 1 || sy < 1 || sx >= W - 1 || sy >= H - 1) continue;
        const q = sy * W + sx;
        if (lifted[q] || zone[q] || !opaque(q)) continue;
        seen++;
        let match = 0, miss = 0;
        for (let wy = -1; wy <= 1; wy++) {
          for (let wx = -1; wx <= 1; wx++) {
            const a = p + wy * W + wx, b = q + wy * W + wx;
            if (x + wx < 0 || x + wx >= W || y + wy < 0 || y + wy >= H || !opaque(a) || !opaque(b)) continue;
            if (same(a, b)) match++;
            else miss++;
          }
        }
        if (miss === 0 && match >= 5) return false;
      }
    }
    return seen > 0;
  };
  for (let p = 0; p < W * H; p++) {
    const i = p * 4;
    if (peeled[p]) hole[p] = 1;
    else if (lifted[p] && base.data[i + 3] > 200) {
      const d = Math.abs(base.data[i] - drawn[i]) + Math.abs(base.data[i + 1] - drawn[i + 1]) + Math.abs(base.data[i + 2] - drawn[i + 2]);
      if (d < BAKED || (!zone[p] && foreign(p))) hole[p] = 1;
    }
  }
  for (const w of sides) {
    const [inner, dir] = innerEdge(w);
    for (let px = Math.min(inner, inner + dir * (SLANT + 3)) - 3; px < Math.max(inner, inner + dir * (SLANT + 3)) + 3; px++) {
      const rows = wedgeRows(w, px, 3);
      if (!rows) continue;
      for (let y = Math.max(0, Math.floor(rows[0])); y < Math.min(H, Math.ceil(rows[1])); y++) {
        if (faces.has(zone[y * W + px])) hole[y * W + px] = 1;
        else notFloor[y * W + px] = 1;
      }
      if (!w.stub) continue;
      // The floor behind a stub stays in view from other angles. The part of the
      // leaning face that the art draws over it, and the outline along that
      // face's upper edge, would be left lying there as paint: make it floor again.
      const edge = wedgeRows(w, px)?.[0];
      if (edge == null) continue;
      for (let y = Math.floor(edge) - 4; y < wedgeStart(w); y++) {
        const p = y * W + px, i = p * 4;
        if (zone[p] || floor.data[i + 3] <= 200) continue;
        const dark = floor.data[i] * 0.3 + floor.data[i + 1] * 0.59 + floor.data[i + 2] * 0.11 < 90;
        // (`drawnFace`: and all of the face as drawn, which its stair covers from home; a lighter face pixel over
        // the straight north edge was left on the floor as a speck of the face's colour, seen once turned)
        if (y >= edge - 0.5 || dark || (w.drawnFace && y >= stairTop(w, px, floor))) hole[p] = 1;
      }
    }
  }
  for (let p = 0; p < W * H; p++) donor[p] = !hole[p] && !lifted[p] && !notFloor[p] && floor.data[p * 4 + 3] > 200 ? 1 : 0;
  const unpainted: PX.Bitmap = { width: W, height: H, data: floor.data.slice() };
  yield;
  yield* PX.inpaintSteps(floor, hole, donor, def.period, zone, upright);
  yield;
  for (const m of def.mend ?? []) {
    const r = m.rect, t = m.tile, [dx, dy] = m.from ?? [0, 0];
    const mod = (a: number, n: number): number => ((a % n) + n) % n;
    // walked away from the source, so a short offset carries a pattern right across the rect
    for (let j = 0; j < r.h; j++) {
      const y = dy > 0 ? r.y + r.h - 1 - j : r.y + j;
      for (let i = 0; i < r.w; i++) {
        const x = dx > 0 ? r.x + r.w - 1 - i : r.x + i, p = y * W + x;
        const shadow = floor.data[p * 4] === DROP_SHADOW[0] && floor.data[p * 4 + 1] === DROP_SHADOW[1] && floor.data[p * 4 + 2] === DROP_SHADOW[2];
        if (!hole[p] && !shadow && !m.all) continue;
        // (opt-in `keepShade`) the drawn drop shadow stays: only holes are mended
        if (m.keepShade && !hole[p] && !m.all) continue;
        if (m.base) {
          // the base art under a painted shadow is already the floor: show it again
          const i = p * 4, under = base.data[i] === DROP_SHADOW[0] && base.data[i + 1] === DROP_SHADOW[1] && base.data[i + 2] === DROP_SHADOW[2];
          if (base.data[i + 3] > 200 && !under) for (let k = 0; k < 4; k++) floor.data[i + k] = base.data[i + k];
          continue;
        }
        const src = t ? (t.y + mod(y - t.y, t.h)) * W + t.x + mod(x - t.x, t.w) : p + dy * W + dx;
        for (let k = 0; k < 4; k++) floor.data[p * 4 + k] = floor.data[src * 4 + k];
      }
    }
  }

  // 5. the walls take the repaired picture; the floor keeps only what lies flat
  const wallArt: PX.Bitmap = { width: W, height: H, data: floor.data.slice() };
  const wallGeo = wallGeometry(def.walls, wallArt, unpainted, !!def.flatSideWalls);
  for (const w of def.walls) {
    const h = wallH(w);
    if (w.run === "ew") PX.clearRect(floor, { x: w.x0, y: w.base - h - CAP_EW, w: w.x1 - w.x0, h });
    else if (!w.stub) PX.clearRect(floor, { x: w.x, y: w.z0 - h, w: CAP_NS, h });
  }

  const slabGeo = slabGeometry(floor, new THREE.Color(SLAB_TOP), new THREE.Color(def.mood.background));

  // ---- textures ----
  const { size, slots } = PX.pack(pieces.map((p) => ({ w: p.rect.w, h: p.rect.h })), 3);
  const atlas: PX.Bitmap = { width: size, height: size, data: new Uint8ClampedArray(size * size * 4) };
  slots.forEach((s) => PX.blit(atlas, pieces[s.index].bmp, s.x, s.y));
  // a thick cut-out's faces end where its drawing does: ring its pixels in solid colour (see PX.solidRing)
  for (const s of slots) if (pieces[s.index].thick && pieces[s.index].kind === "stand") yield* PX.solidRingSteps(atlas, { x: s.x - 1, y: s.y - 1, w: s.w + 2, h: s.h + 2 });
  yield;
  yield* PX.bleedSteps(atlas, 2);
  yield;
  yield* PX.bleedSteps(floor, 2);
  yield;
  yield* PX.bleedSteps(wallArt, 2);
  yield;
  const atlasTex = pixelTexture(atlas);
  const floorTex = pixelTexture(floor);
  const wallTex = pixelTexture(wallArt);
  // (opt-in, roomdefs `edgeAlpha`) the pieces' cut-out threshold: near 0 their edges lie on the drawn ones
  const edge = def.edgeAlpha != null ? { alphaTest: def.edgeAlpha } : {};
  const pieceMat = pixelMaterial(atlasTex, edge);
  const floorMat = pixelMaterial(floorTex);
  const wallMat = pixelMaterial(wallTex, { alphaTest: 0 });
  // (opt-in `flatSideWalls`) the side walls' leaning faces show their colour as drawn, unlit
  const wallFlatMat = def.flatSideWalls ? pixelMaterial(wallTex, { alphaTest: 0, unlit: true }) : null;
  const disposables: { dispose(): void }[] = [atlasTex, floorTex, wallTex, pieceMat, floorMat, wallMat, wallGeo, ...(wallFlatMat ? [wallFlatMat] : [])];

  const group = new THREE.Group();
  group.name = "room:" + key;

  // ---- floor (uv v runs with image rows: DataTexture row 0 is v = 0) ----
  const floorGeo = new THREE.PlaneGeometry(W * U, H * U * SZ);
  floorGeo.rotateX(-Math.PI / 2);
  floorGeo.translate(W * U * 0.5, 0, H * U * SZ * 0.5);
  {
    const uv = floorGeo.getAttribute("uv") as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
  }
  disposables.push(floorGeo);
  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  floorMesh.name = "floor";
  floorMesh.receiveShadow = true;
  floorMesh.onBeforeRender = (renderer, scene, camera) => {
    ROOM_DEBUG.renderer = renderer;
    ROOM_DEBUG.scene = scene;
    ROOM_DEBUG.camera = camera;
  };
  group.add(floorMesh);
  ROOM_DEBUG.pieces[key] = pieces.map((p) => {
    let area = 0;
    for (let i = 3; i < p.bmp.data.length; i += 4) if (p.bmp.data[i] > 8) area++;
    return { rect: p.rect, kind: p.kind, area, plane: p.plane, frontH: p.frontH, mounted: p.mounted };
  });
  ROOM_DEBUG.specks[key] = specks;
  // the slab the room sits on
  const slabMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  disposables.push(slabGeo, slabMat);
  const slab = new THREE.Mesh(slabGeo, slabMat);
  slab.name = "slab";
  // (its front skirt tucked in under the floor from home, hanging straight down once turned)
  homeMorph(slab, slabGeo, slabGeo.userData.morph as number[]);
  group.add(slab);

  // ---- walls ----
  const wallMesh = new THREE.Mesh(wallGeo, wallFlatMat ? [wallMat, wallFlatMat] : wallMat);
  wallMesh.name = "walls";
  wallMesh.castShadow = true;
  // (opt-in, roomdefs `wallShadows: false`) no cast shadow on the plaster: the art draws none there
  wallMesh.receiveShadow = def.wallShadows !== false;
  group.add(wallMesh);
  // (opt-in, WallNS `drawnFace`) a stub's leaning face: its drawn stair from about home, a straight face once turned
  // (its stair's treads ease onto the face's straight north edge as the camera turns: homeMorph)
  const stubFaces = wallGeo.userData.drawnFace as { stair: THREE.BufferGeometry; morph: number[] } | undefined;
  if (stubFaces) {
    const geo = stubFaces.stair;
    disposables.push(geo);
    const mesh = new THREE.Mesh(geo, wallFlatMat ?? wallMat);
    mesh.name = "walls:stair";
    mesh.castShadow = wallMesh.castShadow;
    mesh.receiveShadow = wallMesh.receiveShadow;
    homeMorph(mesh, geo, stubFaces.morph);
    group.add(mesh);
  }

  yield;
  // ---- pieces ----
  const out: THREE.Object3D[] = [];
  // block models (models.ts) take their pixels from the loose art as drawn, with the room's patches painted in
  let modelMat: THREE.Material | null = null, latheMat: THREE.Material | null = null;
  if (pieces.some((p) => p.model || p.lathe)) {
    const art: PX.Bitmap = { width: W, height: H, data: drawn.slice() };
    // the painted drop shadows lie on the floor, not on the furniture
    for (let p = 0; p < W * H; p++) if (shade[p]) art.data[p * 4 + 3] = 0;
    paint(art, def.paint ?? []);
    yield;
    if (pieces.some((p) => p.lathe)) {
      // round parts take the art grown a few px past its stepped outline, so a smooth ring never shows a hole
      const grown: PX.Bitmap = { width: W, height: H, data: art.data.slice() };
      for (const p of pieces) {
        if (!p.lathe) continue;
        grow(grown, 3, p.lathe.map((l) => latheArea(l, 4)).reduce(PX.union));
        yield;
      }
      if (def.solidEdges) yield* PX.solidRingSteps(grown);
      yield;
      // (opt-in, shapes.ts `cut`) a part whose edge is the art's stepped outline keeps the drawing's own
      // see-through pixels, except where another round part's grown edge needs them
      const cut = pieces.flatMap((p) => p.lathe?.filter((l) => l.cut) ?? []);
      if (cut.length) {
        const other = new Uint8Array(W * H);
        const each = (r: PX.Rect, f: (i: number) => void): void => {
          for (let y = Math.max(0, r.y); y < Math.min(H, r.y + r.h); y++) for (let x = Math.max(0, r.x); x < Math.min(W, r.x + r.w); x++) f(y * W + x);
        };
        for (const p of pieces) for (const l of p.lathe ?? []) if (!l.cut) each(latheArea(l, 4), (i) => (other[i] = 1));
        for (const l of cut) each(latheArea(l, 4), (i) => { if (!other[i]) grown.data[i * 4 + 3] = art.data[i * 4 + 3]; });
      }
      yield;
      yield* PX.bleedSteps(grown, 2);
      yield;
      const tex = pixelTexture(grown);
      latheMat = pixelMaterial(tex, edge);
      disposables.push(tex, latheMat);
    }
    // (opt-in) blocks end where their drawing does: no face fades out over its last screen pixel
    if (def.solidEdges) {
      // (opt-in, roomdefs `ringless`) except where a face ends on a slant across the stepped outline
      const before = def.ringless?.length ? art.data.slice() : null;
      yield;
      yield* PX.solidRingSteps(art);
      for (const r of before ? def.ringless! : []) {
        for (let y = Math.max(0, r.y); y < Math.min(H, r.y + r.h); y++) {
          for (let x = Math.max(0, r.x); x < Math.min(W, r.x + r.w); x++) if (before![(y * W + x) * 4 + 3] === 0) art.data[(y * W + x) * 4 + 3] = 0;
        }
      }
    }
    yield;
    yield* PX.bleedSteps(art, 2);
    yield;
    const tex = pixelTexture(art);
    modelMat = pixelMaterial(tex, edge);
    disposables.push(tex, modelMat);
  }
  /** (opt-in) how the room builds its round parts (see shapes.ts RoundOpts) */
  const round = { flat: !!def.flatRound };
  /** (opt-in, roomdefs `shadowlessRods`) a pole or strip this thin casts no shadow */
  const shadowless = (s: Rod): boolean => Math.max(...(typeof s.r === "number" ? [s.r] : s.r)) <= (def.shadowlessRods ?? 0);
  /** (opt-in, roomdefs `hard`) a material's twin that cuts out at half alpha with no alpha-to-coverage. */
  const hardTwins = new Map<THREE.Material, THREE.Material>();
  const hardOf = (m: THREE.Material): THREE.Material => {
    let h = hardTwins.get(m);
    if (!h) {
      h = pixelMaterial((m as THREE.MeshLambertMaterial).map!, { alphaTest: 0.5 });
      h.alphaToCoverage = false;
      hardTwins.set(m, h);
      disposables.push(h);
    }
    return h;
  };
  for (const [i, p] of pieces.entries()) {
    yield;
    if ((p.model || p.lathe) && modelMat) {
      const mMat = p.hard ? hardOf(modelMat) : modelMat, lMat = p.hard ? hardOf(latheMat ?? modelMat) : latheMat ?? modelMat;
      const holder = new THREE.Group();
      holder.name = `model ${p.rect.x},${p.rect.y} ${p.rect.w}x${p.rect.h}`;
      for (const [geo, mat] of [
        [p.model ? modelGeometry(p.model, W, H) : null, mMat],
        [p.lathe?.some((l) => !isPole(l) && !isTurned(l) && !isStrip(l)) ? latheGeometry(p.lathe, W, H, round) : null, lMat],
      ] as const) {
        if (!geo) continue;
        disposables.push(geo);
        const mesh = new THREE.Mesh(geo, mat);
        mesh.castShadow = p.cast !== false;
        mesh.receiveShadow = true;
        holder.add(mesh);
      }
      // (opt-in, models.ts Face `rim`) a top face's outline columns, on strips that narrow away as the
      // camera turns to show the side face under one of them
      for (const r of p.model ? rimStrips(p.model, W, H) : []) {
        disposables.push(r.geo);
        const mesh = new THREE.Mesh(r.geo, mMat);
        mesh.receiveShadow = true;
        mesh.position.set(...r.anchor);
        mesh.onBeforeRender = (_r, _s, camera) => {
          camera.getWorldDirection(RIM_DIR);
          const s = rimScale(Math.atan2(-RIM_DIR.x, -RIM_DIR.z), r.side);
          mesh.scale.x = Math.max(s, 1e-3);
          mesh.updateMatrixWorld();
        };
        holder.add(mesh);
      }
      // (opt-in, models.ts Face `turned`) a side face worn only once the camera has turned to that side
      for (const t of p.model ? turnedSides(p.model, W, H) : []) {
        disposables.push(t.geo);
        const mesh = new THREE.Mesh(t.geo, mMat);
        mesh.receiveShadow = true;
        mesh.onBeforeRender = (_r, _s, camera) => {
          camera.getWorldDirection(RIM_DIR);
          t.geo.setDrawRange(0, turnedShows(Math.atan2(-RIM_DIR.x, -RIM_DIR.z), t.side) ? Infinity : 0);
        };
        holder.add(mesh);
      }
      // upright poles turn about their axes to face the camera, so their outline stays at their edges
      for (const pole of p.lathe?.filter(isPole) ?? []) {
        const geo = poleGeometry(pole, W, H, round);
        disposables.push(geo);
        const mesh = new THREE.Mesh(geo, lMat);
        mesh.castShadow = !shadowless(pole) && p.cast !== false;
        mesh.receiveShadow = true;
        mesh.position.set(pole.rod[0][0] * U, 0, pole.rod[0][1] * U * SZ);
        mesh.onBeforeRender = (_r, _s, camera) => {
          mesh.rotation.y = Math.atan2(camera.position.x - mesh.position.x, camera.position.z - mesh.position.z);
          // (now, not from the next frame on: drawn a frame late it faces where the camera was, and shows a side)
          mesh.updateMatrixWorld();
        };
        holder.add(mesh);
      }
      // (opt-in, shapes.ts Rod `face`) slanted bars as strips that turn about their own axes to face the camera
      for (const s of p.lathe?.filter(isStrip) ?? []) {
        const { geo, pivot, axis, normal } = stripGeometry(s, W, H);
        disposables.push(geo);
        const mesh = new THREE.Mesh(geo, lMat);
        mesh.castShadow = !shadowless(s) && p.cast !== false;
        mesh.receiveShadow = true;
        mesh.position.set(...pivot);
        const ax = new THREE.Vector3(...axis), home = new THREE.Vector3(...normal), to = new THREE.Vector3(), t = new THREE.Vector3();
        mesh.onBeforeRender = (_r, _s, camera) => {
          // the way to the camera, square to the axis: the strip turns about the axis until it faces that way
          to.copy(camera.position).sub(mesh.position);
          to.addScaledVector(ax, -to.dot(ax));
          if (to.lengthSq() < 1e-12) return;
          to.normalize();
          mesh.quaternion.setFromAxisAngle(ax, Math.atan2(t.crossVectors(home, to).dot(ax), home.dot(to)));
          mesh.updateMatrixWorld();
        };
        holder.add(mesh);
      }
      // (opt-in) turned shapes that face the camera: about their upright axis, or a ball about its middle too
      for (const s of p.lathe?.filter(isTurned) ?? []) {
        const { geo, pivot } = turnedGeometry(s, W, H, round);
        disposables.push(geo);
        const mesh = new THREE.Mesh(geo, lMat);
        mesh.castShadow = p.cast !== false;
        mesh.receiveShadow = true;
        mesh.position.set(...pivot);
        mesh.rotation.order = "YXZ";
        mesh.onBeforeRender = (_r, _s, camera) => {
          const dx = camera.position.x - mesh.position.x, dy = camera.position.y - mesh.position.y, dz = camera.position.z - mesh.position.z;
          mesh.rotation.y = Math.atan2(dx, dz);
          // the home camera looks down at 45 degrees: a ball tips by as much as the view is higher or lower than that
          if (s.turn === "ball") mesh.rotation.x = Math.PI / 4 - Math.atan2(dy, Math.hypot(dx, dz));
          mesh.updateMatrixWorld();
        };
        holder.add(mesh);
      }
      const onFloor = p.model?.filter((b) => !("panel" in b) && b.h[0] <= 0) ?? [];
      const turned = p.lathe ? latheFootprint(p.lathe) : null;
      // (opt-in, roomdefs `blob: false`: none, where the art draws no shadow under it)
      if ((onFloor.length || turned) && p.blob !== false) {
        // it stands on the floor: a soft contact shadow under its footprint
        const a = onFloor.length ? footprint(p.model!) : turned!, b = turned ?? a;
        const f = { x0: Math.min(a.x0, b.x0), x1: Math.max(a.x1, b.x1), z0: Math.min(a.z0, b.z0), z1: Math.max(a.z1, b.z1) };
        const sh = contactShadow((f.x1 - f.x0) * U * 1.12, (f.z1 - f.z0) * U * SZ * 1.25, 0.3);
        sh.position.set(((f.x0 + f.x1) / 2) * U, sh.position.y, ((f.z0 + f.z1) / 2) * U * SZ);
        sh.userData.flat = true;
        holder.add(sh);
      }
      group.add(holder);
      out.push(holder);
      continue;
    }
    const s = slots[i];
    const uv = (x: number, y: number): [number, number] => [(s.x + x) / size, (s.y + y) / size];
    const geo =
      p.kind === "fold" ? foldGeometry(p, uv) : p.thick && p.planeR == null ? thickCard(p.rect, p.bmp, p.plane, p.thick, uv, p.bulge, p.lean) : standGeometry(p, uv);
    disposables.push(geo);
    const mesh = new THREE.Mesh(geo, pieceMat);
    // a picture or a rack hung flat on a back wall casts no shadow of its own on it (a soft grey halo round its frame)
    mesh.castShadow = p.cast !== false && !(p.mounted && p.kind === "stand" && backs.some((w) => Math.abs(p.plane - w.base) <= 4));
    mesh.receiveShadow = true;
    const holder = new THREE.Group();
    holder.name = `${p.kind} ${p.rect.x},${p.rect.y} ${p.rect.w}x${p.rect.h}`;
    // a hair in front of the plane it stands on, so it never fights the wall or card behind it
    const lift = p.mounted ? 0.035 : 0.004;
    // (`sightLift`: as many px up as out, so along the line of sight and onto the same picture row)
    holder.position.set((p.rect.x + p.rect.w / 2) * U, p.sightLift ? (lift * SY) / SZ : 0, p.plane * U * SZ + lift);
    holder.add(mesh);
    if (p.round) {
      // a ball looks the same from every side: keep its card square to the camera
      mesh.onBeforeRender = (_r, _s, camera) => {
        holder.rotation.y = Math.atan2(camera.position.x - holder.position.x, camera.position.z - holder.position.z);
        holder.updateMatrixWorld(true);
      };
    }
    if (!p.mounted && p.blob !== false) {
      const depth = p.kind === "fold" ? Math.max(0.5, (p.rect.h - p.frontH) * U * SZ) : 0.55;
      const sh = contactShadow(p.rect.w * U * 1.18, depth * 1.2, p.kind === "fold" ? 0.3 : 0.36);
      sh.position.z = p.kind === "fold" ? -depth * 0.5 : -0.06;
      sh.userData.flat = true;
      holder.add(sh);
    }
    group.add(holder);
    out.push(holder);
  }

  yield;
  // ---- lamps ----
  const lights: RoomLight[] = [];
  for (const d of def.lights) {
    const light = new THREE.PointLight(d.color, d.intensity * Math.PI, d.distance, 1.6);
    light.position.set(d.x * U, d.h * SY * U, d.y * U * SZ + 0.25);
    group.add(light);
    let glow: THREE.Sprite | null = null;
    if (d.glow) {
      glow = glowSprite(d.color, d.glow, 0.42);
      glow.position.copy(light.position);
      group.add(glow);
      disposables.push(glow.material);
    }
    lights.push({ def: d, light, glow, base: light.intensity, glowBase: 0.42 });
  }

  // (opt-in, roomdefs `drawnShadows`) the art's drawn drop shadows are the room's only shadows: no wall or piece
  // casts a shadow-map shadow and no piece lays a soft contact blob (both read as grey smudges the picture has not)
  if (def.drawnShadows) {
    const blobs: THREE.Mesh[] = [];
    group.traverse((o) => {
      if (!(o as THREE.Mesh).isMesh) return;
      o.castShadow = false;
      if (o.userData.flat) blobs.push(o as THREE.Mesh);
    });
    for (const b of blobs) {
      b.removeFromParent();
      b.geometry.dispose();
      (b.material as THREE.Material).dispose();
    }
  }

  // ---- a pool of light on the void under the room ----
  const v = ROOMS[key].view;
  const pool = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map: blobTexture(), color: 0x2c3350, transparent: true, opacity: 0.55, depthWrite: false, toneMapped: false }),
  );
  pool.rotation.x = -Math.PI / 2;
  pool.scale.set(v.w * U * 2.4, v.h * U * SZ * 2.4, 1);
  pool.position.set((v.x + v.w / 2) * U, -0.6, (v.y + v.h / 2) * U * SZ);
  pool.renderOrder = -1;
  // (named for view3d/index.ts, which hides it while the void shows the stage's own backdrop)
  pool.name = "void pool";
  group.add(pool);
  disposables.push(pool.geometry, pool.material as THREE.Material);

  return {
    key,
    group,
    pieces: out,
    lights,
    view: { x: v.x, y: v.y, w: v.w, h: v.h },
    dispose() {
      disposables.forEach((d) => d.dispose());
    },
  };
}
