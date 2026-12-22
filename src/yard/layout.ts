/* ============================================================
   YARD / LAYOUT — the island outside the house, as plain data:
   terrain height, where things stand, what blocks you and what
   you can use. No rendering here; the 3D view reads the same
   numbers, so what you see is exactly what you bump into.

   Units are tiles (1 tile = 32 "px" of player movement, the same
   scale as indoors). X runs east, Z runs south, Y is up.
   ============================================================ */
import { createNoise2D } from "simplex-noise";

export const SIZE = { w: 56, h: 48 };
export const CENTER = { x: 28, z: 24 };
/** Feet height below which the ground counts as lake. */
export const SHORE = 0.14;

/** Small seeded PRNG so the island is the same on every visit. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const noise = createNoise2D(rng(20261211));
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const sstep = (a: number, b: number, v: number): number => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
function fbm(x: number, z: number): number {
  return noise(x, z) * 0.55 + noise(x * 2.1 + 7.3, z * 2.1 - 3.1) * 0.3 + noise(x * 4.3 - 2.2, z * 4.3 + 9.4) * 0.15;
}

// ---------- the house ----------
/**
 * The house is the floor plan of the rooms inside it, scaled down (the inside
 * is bigger than the outside, as in most games): one long front block of the
 * game room, the lounge and the music studio, west to east, and the gym behind
 * the lounge, a little to the west. Plan coordinates are room pixels in the
 * lounge's frame (the other rooms by their offsets from it, as the map lays
 * them out: src/map.ts); PLAN.px of them make a tile. The lounge's front door,
 * room px (PLAN.doorX, PLAN.doorY) where its threshold meets the outside of
 * the wall (src/world.ts FRONT_DOOR), is DOOR out here.
 */
export const DOOR = { x: 28, z: 14 };
export const PLAN = { px: 96, doorX: 448, doorY: 428 };
/** Where a room pixel of the floor plan (lounge frame) lands on the island, in tiles. */
export function planToTile(rx: number, ry: number): { x: number; z: number } {
  return { x: DOOR.x + (rx - PLAN.doorX) / PLAN.px, z: DOOR.z + (ry - PLAN.doorY) / PLAN.px };
}
export type BlockKey = "game" | "lounge" | "music" | "gym";
export interface HouseBlock {
  key: BlockKey;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}
/** Each room's outline on the plan [x0, y0, x1, y1]: the room's art, walls and all, in lounge room px. */
const PLAN_ROOMS: [BlockKey, number, number, number, number][] = [
  ["game", -192, 128, 224, 460],
  ["lounge", 224, 128, 704, 428],
  ["music", 704, 128, 1120, 460],
  ["gym", 64, -192, 672, 128],
];
/** The house's blocks on the island. The lounge's front wall stands a little back from the two wings either side of it, as it does inside. */
export const HOUSE_BLOCKS: HouseBlock[] = PLAN_ROOMS.map(([key, x0, y0, x1, y1]) => {
  const a = planToTile(x0, y0), b = planToTile(x1, y1);
  return { key, x0: a.x, z0: a.z, x1: b.x, z1: b.z };
});
const block = (k: BlockKey): HouseBlock => HOUSE_BLOCKS.find((b) => b.key === k)!;
/** The house's outer bounds (its blocks together). */
export const HOUSE = {
  x0: Math.min(...HOUSE_BLOCKS.map((b) => b.x0)),
  z0: Math.min(...HOUSE_BLOCKS.map((b) => b.z0)),
  x1: Math.max(...HOUSE_BLOCKS.map((b) => b.x1)),
  z1: Math.max(...HOUSE_BLOCKS.map((b) => b.z1)),
};
export const GAME_WING = block("game"), LOUNGE = block("lounge"), MUSIC_WING = block("music"), GYM = block("gym");
/** TRUE if (x, z) is within `pad` of the house's walls (or inside it). */
export function inHouse(x: number, z: number, pad = 0): boolean {
  for (const b of HOUSE_BLOCKS) if (x > b.x0 - pad && x < b.x1 + pad && z > b.z0 - pad && z < b.z1 + pad) return true;
  return false;
}

/**
 * The level ground the house stands on, with its yard in front. (The numbers
 * the island was first shaped with, kept so the beach stones and flowers did
 * not move when the house changed shape; the house sits well inside them.)
 */
const LEVEL = { x0: 19, x1: 37, z0: 6.1, z1: 16.6 };

// ---------- landmarks ----------
/** Where you arrive from the lounge: on the doorstep, facing down the path. */
export const SPAWN = { x: DOOR.x, z: DOOR.z + 1.7 };
export const DOCK = { x0: 26.9, x1: 29.1, z0: 41.2, z1: 50.6, y: 0.42 };
export const FIRE = { x: 15.5, z: 27 };
export const HILL = { x: 43.2, z: 16.2, r: 6.2, h: 2.9 };
export const TELESCOPE = { x: 43.6, z: 15.6 };
export const SUNDIAL = { x: 33.6, z: 17.6 };
export const MAILBOX = { x: 25.4, z: 15.9 };
export const TENT = { x: 11.6, z: 24.4, rot: 0.9 };
export const SHRINE = { x: 9.5, z: 14.5 };
/** The log by the fire you sit on to roast a marshmallow. */
export const ROAST = { x: FIRE.x + 1.7, z: FIRE.z + 1.5 };
/** Where you stand on the beach to skip stones; they fly along (dx, dz). */
export const SKIP = { x: 22.5, z: 40.9, dx: 0, dz: 1 };
/**
 * The kitchen garden's fence, by where its corner posts stand: x0 against the music room's stone footing
 * (0.15 proud of the wall), z0 in line with the room's back wall, x1 out where the pine past it leaves no
 * gap a body fits through. (The rest of the garden is below, with the other things that stand in the way.)
 */
export const PLOT = { x0: MUSIC_WING.x1 + 0.24, x1: 38.05, z0: 10.9, z1: 13.85 };

/** Footpaths as polylines; the terrain is painted and kept clear along them. */
export const PATHS: [number, number][][] = [
  [[28, 14.2], [28, 18], [27.6, 23], [28.2, 30], [27.8, 36], [28, 41.4]],
  [[27.7, 23], [23, 24.6], [19, 26.4], [16.6, 26.9]],
  [[27.8, 22.2], [32.5, 20.6], [37, 19.6], [40.4, 18.2], [42.8, 16.6]],
];

function distToSeg(px: number, pz: number, a: [number, number], b: [number, number]): number {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const t = clamp01(((px - a[0]) * dx + (pz - a[1]) * dz) / (dx * dx + dz * dz));
  return Math.hypot(px - a[0] - dx * t, pz - a[1] - dz * t);
}
/** Distance (tiles) from a point to the nearest footpath centre line. */
export function pathDist(x: number, z: number): number {
  let best = 99;
  for (const p of PATHS) for (let i = 0; i + 1 < p.length; i++) best = Math.min(best, distToSeg(x, z, p[i], p[i + 1]));
  return best;
}

// ---------- terrain ----------
/** 0 at the heart of the island, 1 at the shoreline, >1 out in the lake. */
function shoreR(x: number, z: number): number {
  const dx = (x - CENTER.x) / 24.5, dz = (z - CENTER.z) / 19.5;
  return Math.sqrt(dx * dx + dz * dz) + noise(x * 0.07, z * 0.07) * 0.075 + noise(x * 0.19 + 4, z * 0.19) * 0.03;
}

/** The main island on its own (the islets out in the lake are added by heightAt). */
/**
 * TRUE if the lake is in its light shallows all round (x, z), `r` tiles each way: the water shader
 * (view3d/yard/world.ts) draws it light down to 0.245 deep at the least, where the swell lifts its border.
 */
function shallowRound(x: number, z: number, r: number): boolean {
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    if (mainHeight(x + Math.cos(a) * r, z + Math.sin(a) * r, true) < -0.24) return false;
  }
  return true;
}
/** Where a clump of reeds near (x, z) stands in the water with the shallows round it, up the shore from it (null if not within a tile). */
function rootReed(x: number, z: number): [number, number] | null {
  const gx = mainHeight(x + 0.1, z, true) - mainHeight(x - 0.1, z, true), gz = mainHeight(x, z + 0.1, true) - mainHeight(x, z - 0.1, true), g = Math.hypot(gx, gz) || 1;
  for (let s = 0; s <= 1.2; s += 0.1) {
    const qx = x + (gx / g) * s, qz = z + (gz / g) * s;
    if (mainHeight(qx, qz, true) > -0.05) return null;
    if (shallowRound(qx, qz, 0.6)) return [qx, qz];
  }
  return null;
}
/**
 * How much of the level ground for the house (x, z) is: 1 on it, easing to 0 round it, over ground
 * `h` high. Inland it is the LEVEL rectangle with a 1.6-tile easing. Where the ground round it is
 * low (behind the house it runs out into the lake) its edge is rounded and wanders, and it falls
 * as gently as the rest of the coast: cut on the rectangle there, the north shore was a ruler-straight
 * cliff band and beach. (Within 1.3 tiles of the house's walls the ground stays level.)
 */
function levelPad(x: number, z: number, h: number, asSown: boolean): number {
  const ox = Math.max(LEVEL.x0 - x, x - LEVEL.x1), oz = Math.max(LEVEL.z0 - z, z - LEVEL.z1);
  const box = Math.max(ox, oz);
  const low = asSown ? 0 : clamp01((1.05 - h) / 0.9);
  if (low <= 0) return sstep(1.6, 0, box);
  // (there the level ground is the house's own footprint and a margin round it, rounded off)
  let near = 99;
  for (const b of HOUSE_BLOCKS) near = Math.min(near, Math.hypot(Math.max(b.x0 - x, x - b.x1, 0), Math.max(b.z0 - z, z - b.z1, 0)));
  const core = Math.max(0, near - 1.3);
  const wander = (noise(x * 0.13 + 61.3, z * 0.13 - 17.9) * 0.75 + noise(x * 0.31 - 9.1, z * 0.31 + 33.7) * 0.2) * low * clamp01(core);
  return sstep(1.6 + low * 5.2, 0, box + (core - box) * low + wander);
}
/** The main island's ground height. `asSown`: the shape the props were scattered on (the first level pad). */
function mainHeight(x: number, z: number, asSown = false): number {
  const r = shoreR(x, z);
  // plateau inland, a beach, then the lake bed
  let h = 1.25 * (1 - sstep(0.72, 1.0, r)) - 1.5 * sstep(0.94, 1.35, r);
  const inland = 1 - sstep(0.6, 0.95, r);
  h += fbm(x * 0.06, z * 0.06) * 0.55 * inland;
  // the lookout hill
  const hd = Math.hypot(x - HILL.x, z - HILL.z) / HILL.r;
  h += HILL.h * Math.exp(-hd * hd * 2.4);
  // level ground for the house, the fire circle and the hilltop
  const pad = levelPad(x, z, h, asSown);
  h += (1.3 - h) * pad;
  const fire = sstep(5, 2.2, Math.hypot(x - FIRE.x, z - FIRE.z));
  h += (1.02 - h) * fire;
  const top = sstep(2.6, 1.1, Math.hypot(x - HILL.x, z - HILL.z));
  h += (1.25 + HILL.h * 0.93 - h) * top;
  return h;
}

// ---------- islets out in the lake ----------
export interface Islet {
  key: string;
  name: string;
  x: number;
  z: number;
  /** Radius (tiles) of the mound, shallows included; about 0.55 of it is dry land. */
  r: number;
  /** Height of the flat top. */
  top: number;
}
export const ISLETS: Islet[] = [
  { key: "key", name: "Castaway Key", x: 4.5, z: 53.5, r: 6.4, top: 0.74 },
  { key: "stones", name: "The Old Stones", x: 62.5, z: 6.5, r: 6, top: 0.86 },
];
function isletHeight(x: number, z: number): number {
  let best = -9;
  for (const it of ISLETS) {
    const dx = x - it.x, dz = z - it.z;
    if (Math.abs(dx) > it.r * 1.3 || Math.abs(dz) > it.r * 1.3) continue;
    // a wobbly outline so the islets do not read as discs
    const d = (Math.hypot(dx, dz) / it.r) * (1 + noise(x * 0.16 + it.x, z * 0.16 - it.z) * 0.13);
    if (d > 1.25) continue;
    const h = -1.5 + (it.top + 1.5) * (1 - sstep(0.3, 1.25, d));
    if (h > best) best = h;
  }
  return best;
}
/** What stands on the islets. `kit` models come from a Kenney kit folder; the rest are Nature Kit. */
export interface IsletProp {
  model: string;
  kit?: "pirate" | "watercraft";
  x: number;
  z: number;
  rot: number;
  scale: number;
  /** Collision radius in tiles (0 = walk through). */
  solid: number;
  /** Height above the ground (default: sunk a hair). */
  y?: number;
}
const KEY = ISLETS[0], STONES = ISLETS[1];
export const ISLET_PROPS: IsletProp[] = [
  // Castaway Key: three palms, somebody's tent, a sign, a barrel that washed up
  { model: "tree_palmBend", x: KEY.x - 1.9, z: KEY.z + 0.9, rot: 0.6, scale: 4.3, solid: 0.32 },
  { model: "tree_palmDetailedTall", x: KEY.x + 2.0, z: KEY.z + 1.3, rot: 2.4, scale: 4.5, solid: 0.32 },
  { model: "tree_palmShort", x: KEY.x - 0.7, z: KEY.z - 2.3, rot: 4.1, scale: 3.7, solid: 0.32 },
  { model: "tent_smallOpen", x: KEY.x + 1.7, z: KEY.z - 1.3, rot: -0.7, scale: 4.2, solid: 0.95 },
  // (the sign stands well clear of the tent, out on the open sand where it can be read)
  { model: "sign", x: KEY.x - 0.3, z: KEY.z - 0.4, rot: 0.25, scale: 2.8, solid: 0.3 },
  { model: "barrel", kit: "pirate", x: KEY.x - 2.1, z: KEY.z - 0.7, rot: 0.4, scale: 0.72, solid: 0.55 },
  { model: "crate", kit: "pirate", x: KEY.x + 0.2, z: KEY.z + 2.4, rot: 1.1, scale: 0.7, solid: 0.5 },
  // The Old Stones: a head, columns still standing and not, a fallen block
  { model: "statue_head", x: STONES.x - 0.2, z: STONES.z - 0.6, rot: 0.35, scale: 3.6, solid: 0.8 },
  { model: "statue_column", x: STONES.x - 2.3, z: STONES.z + 0.5, rot: 0, scale: 3.3, solid: 0.5 },
  { model: "statue_column", x: STONES.x + 2.1, z: STONES.z - 0.3, rot: 0.8, scale: 3.3, solid: 0.5 },
  { model: "statue_columnDamaged", x: STONES.x + 1.2, z: STONES.z + 1.9, rot: 2.2, scale: 3.3, solid: 0.5 },
  { model: "statue_block", x: STONES.x - 1.3, z: STONES.z + 2.1, rot: 0.5, scale: 2.7, solid: 0.55 },
];

/** Index of the islet whose mound (x, z) is on, or -1. */
export function isletAt(x: number, z: number): number {
  for (let i = 0; i < ISLETS.length; i++) if (Math.hypot(x - ISLETS[i].x, z - ISLETS[i].z) < ISLETS[i].r) return i;
  return -1;
}

/** Ground height in tiles at (x, z). The lake surface is y = 0. */
export function heightAt(x: number, z: number): number {
  const h = mainHeight(x, z), i = isletHeight(x, z);
  return i > h ? i : h;
}

/** The stone slab in front of the door: you stand on it, not in it. */
export const DOORSTEP = { x0: DOOR.x - 1.4, x1: DOOR.x + 1.4, z0: DOOR.z, z1: DOOR.z + 1.27, y: heightAt(DOOR.x, DOOR.z + 1) + 0.17 };

/** Height the player's feet stand at (the dock rides above the water). */
export function groundAt(x: number, z: number): number {
  if (onDock(x, z)) return DOCK.y;
  const h = heightAt(x, z);
  if (x > DOORSTEP.x0 && x < DOORSTEP.x1 && z > DOORSTEP.z0 && z < DOORSTEP.z1 && h < DOORSTEP.y) return DOORSTEP.y;
  return h;
}
export function onDock(x: number, z: number): boolean {
  return x >= DOCK.x0 && x <= DOCK.x1 && z >= DOCK.z0 && z <= DOCK.z1;
}

// ---------- scattered nature ----------
export type PropKind =
  | "pine" | "pineTall" | "oak" | "tree" | "bush" | "bushSmall" | "rock" | "rockTall" | "stone"
  | "flowerRed" | "flowerYellow" | "flowerPurple" | "mushroom" | "stump" | "log" | "lily" | "reed";

export interface Prop {
  kind: PropKind;
  x: number;
  z: number;
  rot: number;
  scale: number;
  /** Collision radius in tiles (0 = walk through). */
  solid: number;
}

/** No scattering inside these circles [x, z, r]. */
const CLEAR: [number, number, number][] = [
  [FIRE.x, FIRE.z, 5.6],
  [HILL.x, HILL.z, 3.4],
  [TENT.x, TENT.z, 2.6],
  [SUNDIAL.x, SUNDIAL.z, 1.6],
  [MAILBOX.x, MAILBOX.z, 1.2],
  [SHRINE.x, SHRINE.z, 2.4],
  [28, 17.6, 5.2], // the open ground in front of the door
  [28, 41, 3.6],
];
/**
 * The house's grounds, kept clear of trees and rocks. (These are the numbers
 * the woods were first grown around, kept as they were so the island did not
 * re-seed itself when the house changed shape: they hold the whole house and
 * the yard in front of it.)
 */
const GROUNDS = { x0: 20.3, x1: 35.7, z0: 6.6, z1: 15.6 };
function blocked(x: number, z: number, margin: number): boolean {
  if (x > GROUNDS.x0 - margin && x < GROUNDS.x1 + margin && z > GROUNDS.z0 - margin && z < GROUNDS.z1 + margin) return true;
  for (const c of CLEAR) if (Math.hypot(x - c[0], z - c[1]) < c[2] + margin) return true;
  return pathDist(x, z) < 1.5 + margin;
}

function scatter(): Prop[] {
  const R = rng(77);
  const out: Prop[] = [];
  const far = (x: number, z: number, d: number): boolean => out.every((p) => p.solid === 0 || Math.hypot(p.x - x, p.z - z) > d + p.solid);
  const tryPut = (n: number, kinds: PropKind[], opts: { minH: number; maxH?: number; solid: number; scale: [number, number]; margin: number; gap: number; density?: (x: number, z: number) => number }): void => {
    let placed = 0;
    for (let i = 0; i < n * 40 && placed < n; i++) {
      const x = 2 + R() * (SIZE.w - 4), z = 2 + R() * (SIZE.h - 4);
      const h = mainHeight(x, z, true);
      if (h < opts.minH || (opts.maxH != null && h > opts.maxH)) continue;
      if (blocked(x, z, opts.margin)) continue;
      if (opts.density && R() > opts.density(x, z)) continue;
      if (opts.solid > 0 && !far(x, z, opts.gap)) continue;
      const s = opts.scale[0] + R() * (opts.scale[1] - opts.scale[0]);
      out.push({ kind: kinds[Math.floor(R() * kinds.length)], x, z, rot: R() * Math.PI * 2, scale: s, solid: opts.solid * s });
      placed++;
    }
  };
  // woods thicken toward the edges and behind the house; the middle stays open
  const woods = (x: number, z: number): number => {
    const r = shoreR(x, z);
    const grove = noise(x * 0.09 + 30, z * 0.09 - 12) * 0.5 + 0.5;
    return clamp01(sstep(0.3, 0.85, r) * 0.75 + grove * 0.5 - 0.15 + (z < 8 ? 0.5 : 0));
  };
  tryPut(40, ["pine", "pine", "pineTall", "oak", "tree"], { minH: 0.55, solid: 0.42, scale: [0.8, 1.25], margin: 1.7, gap: 2.3, density: woods });
  tryPut(7, ["oak", "tree", "pine"], { minH: 0.6, solid: 0.42, scale: [0.9, 1.2], margin: 2.4, gap: 4.2 });
  tryPut(30, ["bush", "bushSmall", "bushSmall"], { minH: 0.5, solid: 0.5, scale: [0.8, 1.3], margin: 0.5, gap: 1.2, density: (x, z) => 0.35 + woods(x, z) * 0.6 });
  tryPut(16, ["rock", "rockTall", "rock"], { minH: 0.2, solid: 0.62, scale: [0.8, 1.5], margin: 0.6, gap: 1.6 });
  tryPut(22, ["stone"], { minH: 0.12, maxH: 0.6, solid: 0, scale: [0.7, 1.4], margin: 0, gap: 0 });
  tryPut(6, ["stump", "log"], { minH: 0.6, solid: 0.45, scale: [0.9, 1.2], margin: 0.8, gap: 1.6 });
  // flowers gather in drifts
  const drift = (ox: number, oz: number) => (x: number, z: number) => clamp01(noise(x * 0.16 + ox, z * 0.16 + oz) * 1.4 - 0.1);
  tryPut(70, ["flowerRed"], { minH: 0.6, solid: 0, scale: [0.8, 1.3], margin: -0.6, gap: 0, density: drift(3, 8) });
  tryPut(70, ["flowerYellow"], { minH: 0.6, solid: 0, scale: [0.8, 1.3], margin: -0.6, gap: 0, density: drift(40, 2) });
  tryPut(60, ["flowerPurple"], { minH: 0.6, solid: 0, scale: [0.8, 1.3], margin: -0.6, gap: 0, density: drift(-20, 31) });
  tryPut(18, ["mushroom"], { minH: 0.6, solid: 0, scale: [0.8, 1.2], margin: 0.2, gap: 0, density: woods });
  // lily pads and reeds in the shallows
  for (let i = 0, n = 0; i < 4000 && n < 26; i++) {
    const x = R() * SIZE.w, z = R() * SIZE.h, h = mainHeight(x, z, true);
    if (h > -0.12 || h < -0.75 || onDock(x, z) || (Math.abs(x - 28) < 4.5 && z > DOCK.z0)) continue;
    // (reeds only where it is shallowest, rooted in the light water with light water all round them: out on
    // the line where it turns deeper a clump looked to float. Moved up the shore a little to find that, or a
    // lily pad takes its place)
    let kind: "lily" | "reed" = R() < 0.62 || h < -0.22 ? "lily" : "reed", px = x, pz = z;
    if (kind === "reed") {
      const at = rootReed(x, z);
      if (at) [px, pz] = at;
      else kind = "lily";
    }
    out.push({ kind, x: px, z: pz, rot: R() * 6.28, scale: 0.8 + R() * 0.7, solid: 0 });
    n++;
  }
  return out;
}
/**
 * A tall tree standing just south of the shrine hid the stone and whoever reads it (the 2D view
 * looks over it from the south): it is left out. (Filtered after the scattering, so no other tree moves.)
 */
const SHRINE_VIEW = (p: Prop): boolean => (p.kind === "pine" || p.kind === "pineTall" || p.kind === "oak" || p.kind === "tree") && Math.abs(p.x - SHRINE.x) < 2.2 && p.z > SHRINE.z && p.z < SHRINE.z + 7.5;
/**
 * The props were scattered on the island's first shape (mainHeight asSown, so the same random draws give
 * the same props). Where the ground has changed since (the wandering shore behind the house), one that no
 * longer fits its ground is left out: a plant now on the beach, a lily pad now on dry land.
 */
const STILL_FITS = (p: Prop): boolean => {
  const now = mainHeight(p.x, p.z);
  if (Math.abs(now - mainHeight(p.x, p.z, true)) < 0.05) return true;
  if (p.kind === "lily" || p.kind === "reed") return now < -0.12;
  if (p.kind === "stone") return now > 0.12 && now < 0.6;
  return now > 0.5;
};
/** A flower that came up inside the garden's fence is left out: the plot is beds and a path. */
const IN_GARDEN = (p: Prop): boolean => p.solid === 0 && p.x > PLOT.x0 - 0.2 && p.x < PLOT.x1 + 0.2 && p.z > PLOT.z0 - 0.2 && p.z < PLOT.z1 + 0.2;
export const PROPS: Prop[] = scatter().filter((p) => !SHRINE_VIEW(p) && STILL_FITS(p) && !IN_GARDEN(p));

// ---------- collisions ----------
interface Circle {
  x: number;
  z: number;
  r: number;
}
const SOLIDS: Circle[] = [
  ...PROPS.filter((p) => p.solid > 0).map((p) => ({ x: p.x, z: p.z, r: p.solid })),
  { x: FIRE.x, z: FIRE.z, r: 0.85 },
  { x: TELESCOPE.x, z: TELESCOPE.z, r: 0.55 },
  { x: SUNDIAL.x, z: SUNDIAL.z, r: 0.6 },
  { x: MAILBOX.x, z: MAILBOX.z, r: 0.35 },
  { x: TENT.x, z: TENT.z, r: 1.45 },
  { x: SHRINE.x, z: SHRINE.z, r: 0.7 },
  // log seats around the fire
  { x: FIRE.x - 2.1, z: FIRE.z + 0.6, r: 0.6 },
  { x: FIRE.x + 1.7, z: FIRE.z + 1.5, r: 0.6 },
  { x: FIRE.x + 0.4, z: FIRE.z - 2.2, r: 0.6 },
  ...ISLET_PROPS.filter((p) => p.solid > 0).map((p) => ({ x: p.x, z: p.z, r: p.solid })),
];

/**
 * TRUE if (x, z) is dry, open ground. This is the rule the island was laid out
 * with (where wisps settle, where the garden goes); what the player actually
 * bumps into is OBSTACLES, below.
 */
export function freeAt(x: number, z: number): boolean {
  if (onDock(x, z)) return true;
  // step onto the dock from the beach without snagging on the waterline
  if (x > DOCK.x0 && x < DOCK.x1 && z > DOCK.z0 - 1.2 && z <= DOCK.z0) return true;
  if (heightAt(x, z) < SHORE) return false;
  if (inHouse(x, z, 0.25)) return false;
  for (const c of SOLIDS) {
    const dx = x - c.x, dz = z - c.z, r = c.r + 0.22;
    if (dx * dx + dz * dz < r * r) return false;
  }
  return true;
}

// ---------- what the player bumps into ----------
/** How far the player's body reaches out from the feet (tiles): solids keep this far from the feet point. */
export const BODY = 0.22;
/**
 * Something solid, seen from above: everything within `r` of the line a-b
 * (a round thing has a = b). `low` things (a fence) can be hopped over.
 */
export interface Solid {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  r: number;
  low?: boolean;
}
const round = (x: number, z: number, r: number): Solid => ({ ax: x, az: z, bx: x, bz: z, r });
/** A sausage centred on (x, z), `half` long each way along (dx, dz). */
const bar = (x: number, z: number, dx: number, dz: number, half: number, r: number, low = false): Solid => ({ ax: x - dx * half, az: z - dz * half, bx: x + dx * half, bz: z + dz * half, r, low });
/** The same, for a model whose long side lies along its own z axis (or x axis), turned by `rot` about the vertical. */
const alongZ = (x: number, z: number, rot: number, half: number, r: number): Solid => bar(x, z, Math.sin(rot), Math.cos(rot), half, r);
const alongX = (x: number, z: number, rot: number, half: number, r: number, low = false): Solid => bar(x, z, Math.cos(rot), -Math.sin(rot), half, r, low);

/**
 * Footprint radius of each scattered prop at scale 1, per model (the view
 * deals models out in turn: the n-th prop of a kind gets model n mod count).
 * Trees block at the trunk, rocks at about where they look solid. Bushes do
 * not block at all: they are knee-high and the colour of the grass they stand
 * in, so a bush in the way read as an invisible wall. You wade through them.
 */
const FOOTPRINT: Partial<Record<PropKind, number[]>> = {
  pine: [0.3, 0.28],
  pineTall: [0.26, 0.28],
  oak: [0.32, 0.34],
  tree: [0.3, 0.32],
  rock: [0.76, 0.9, 0.86],
  rockTall: [0.68, 0.42],
  stump: [0.44],
};
function propSolids(): Solid[] {
  const out: Solid[] = [];
  const seen: Partial<Record<PropKind, number>> = {};
  for (const p of PROPS) {
    const n = seen[p.kind] ?? 0;
    seen[p.kind] = n + 1;
    if (p.solid <= 0 || p.kind === "bush" || p.kind === "bushSmall") continue;
    const scale = p.solid / (p.kind === "rock" || p.kind === "rockTall" ? 0.62 : p.kind === "stump" || p.kind === "log" ? 0.45 : 0.42);
    if (p.kind === "log") {
      // a fallen trunk, lying along its own x axis
      out.push(alongX(p.x, p.z, p.rot, 0.62 * scale, 0.46 * scale));
      continue;
    }
    const sizes = FOOTPRINT[p.kind];
    out.push(round(p.x, p.z, sizes ? sizes[n % sizes.length] * scale : p.solid));
  }
  return out;
}

/*
  The kitchen garden: a fenced plot against the music room's east wall, on the
  level ground beside the house (further out the ground falls to the beach and
  climbs to the hill, and crops and fence stood about on the slope at odd
  heights). The wall is its west side; a low fence closes the other three, its
  back run butting the wall's stone footing. A grass path runs in along the
  wall, under the window, from a gateway between the front run's end and the
  house; three beds of tilled soil run from the path to the east fence, corn
  at the back and pumpkins in front (rows across the view, so each plant
  shows: beds running away from it stacked their crops into one). Between the
  beds is a furrow too narrow to step into.
*/
/** The beds, on the island's 16-texel grid (the ground draws their soil, view3d/yard/world.ts GROUND_CHUNK). */
export const BEDS: { x0: number; z0: number; x1: number; z1: number; crop: "corn" | "pumpkin" }[] = [
  { x0: 35.875, z0: 11.125, x1: 37.875, z1: 11.75, crop: "corn" },
  { x0: 35.875, z0: 12, x1: 37.875, z1: 12.625, crop: "pumpkin" },
  { x0: 35.875, z0: 12.875, x1: 37.875, z1: 13.5, crop: "pumpkin" },
];
/** Each plant in the beds, along the middle of its bed (scale: of the Kenney model). */
export const GARDEN: { x: number; z: number; crop: "corn" | "pumpkin"; scale: number; rot: number }[] = BEDS.flatMap((b, j) => {
  const n = b.crop === "corn" ? 4 : 3, step = (b.x1 - b.x0) / n, cz = (b.z0 + b.z1) / 2;
  return Array.from({ length: n }, (_, i) => ({
    // (a little off the line and each its own size and turn, as planted by hand)
    x: b.x0 + step * (i + 0.5),
    z: cz + ((i + j) % 2 ? 0.04 : -0.03),
    crop: b.crop,
    scale: b.crop === "corn" ? [1.7, 1.58, 1.74, 1.62][i] : [1.38, 1.2, 1.3][(i + j) % 3],
    rot: i * 2.1 + j * 1.3,
  }));
});
/**
 * The fence, run by run from post to post (a run's end posts stand on its ends; corners are shared): out
 * from the wall at the back, down the east side, and along the front to the gateway, its end post in line
 * with the beds' ends.
 */
export const FENCE: { ax: number; az: number; bx: number; bz: number }[] = [
  { ax: PLOT.x0, az: PLOT.z0, bx: PLOT.x1, bz: PLOT.z0 },
  { ax: PLOT.x1, az: PLOT.z0, bx: PLOT.x1, bz: PLOT.z1 },
  { ax: PLOT.x1, az: PLOT.z1, bx: BEDS[0].x0 + 0.06, bz: PLOT.z1 },
];
/** Half the thickness of the fence's posts and rails (the model's, at the size it is drawn). */
const RAIL = 0.09;
/** Firewood stacked against the game room's front wall, and the two pots either side of the door, in the lounge's porch. */
export const WOODPILE = { x: GAME_WING.x0 + 0.95, z: GAME_WING.z1 + 0.75, rot: 1.57 };
export const DOOR_POTS: { x: number; z: number }[] = [
  { x: LOUNGE.x0 + 0.5, z: DOOR.z + 0.62 },
  { x: LOUNGE.x1 - 0.5, z: DOOR.z + 0.62 },
];

/** Everything that stands in the player's way, on land and in the water (the house and the dock are handled apart). */
export const OBSTACLES: Solid[] = [
  ...propSolids(),
  round(FIRE.x, FIRE.z, 0.85),
  round(TELESCOPE.x, TELESCOPE.z, 0.5),
  round(SUNDIAL.x, SUNDIAL.z, 0.6),
  round(MAILBOX.x, MAILBOX.z, 0.32),
  alongX(TENT.x, TENT.z, TENT.rot, 0.55, 1.2),
  round(SHRINE.x, SHRINE.z, 0.52),
  alongX(SHRINE.x - 1.5, SHRINE.z - 1.1, 1.0, 0.24, 0.42),
  // log seats around the fire
  alongZ(FIRE.x - 2.1, FIRE.z + 0.6, 0.3, 0.55, 0.27),
  alongZ(FIRE.x + 1.7, FIRE.z + 1.5, -0.9, 0.55, 0.27),
  alongZ(FIRE.x + 0.4, FIRE.z - 2.2, 1.5, 0.55, 0.27),
  // firewood: by the tent, and stacked against the house
  alongZ(TENT.x + 2.6, TENT.z - 1.6, 0.4, 0.32, 0.45),
  alongZ(WOODPILE.x, WOODPILE.z, WOODPILE.rot, 0.36, 0.48),
  // the two signposts, and the pots either side of the door
  alongX(29.4, 22.6, -0.3, 0.3, 0.12),
  alongX(26.4, 40.2, 0.35, 0.26, 0.12),
  ...DOOR_POTS.map((p) => round(p.x, p.z, 0.44)),
  // the garden's fence (low: you can hop it), and its beds whole (you keep to the path), with an edge along
  // their ends from fence to fence, so the path's side is straight, not round ends and furrows to snag on
  ...FENCE.map((f): Solid => ({ ...f, r: RAIL, low: true })),
  ...BEDS.map((b): Solid => {
    const r = (b.z1 - b.z0) / 2, z = (b.z0 + b.z1) / 2;
    return { ax: b.x0 + r, az: z, bx: b.x1 - r, bz: z, r };
  }),
  { ax: BEDS[0].x0 + 0.1, az: PLOT.z0, bx: BEDS[0].x0 + 0.1, bz: PLOT.z1, r: 0.1 },
  ...ISLET_PROPS.filter((p) => p.solid > 0).map((p) =>
    p.model === "tent_smallOpen" ? alongZ(p.x, p.z, p.rot, 0.4, 1.0) : p.model === "sign" ? alongX(p.x, p.z, p.rot, 0.28, 0.12) : round(p.x, p.z, p.model === "statue_head" ? 1.05 : p.solid),
  ),
];

// ---------- things to do ----------
export type SpotType = "door" | "fish" | "fire" | "telescope" | "sundial" | "mailbox" | "shrine" | "roast" | "skip" | "castaway" | "stones";
export interface Spot {
  type: SpotType;
  x: number;
  z: number;
  hint: string;
  /** How close (tiles) you need to be. */
  reach: number;
  /** Marker height above the ground, in tiles. */
  markerY: number;
  /** A place to stand and nothing more: there is no thing here for a click to mean, so a click on it is a way to go. */
  bare?: boolean;
}
export const SPOTS: Spot[] = [
  { type: "door", x: DOOR.x, z: DOOR.z + 0.5, hint: "Go inside", reach: 1.3, markerY: 3.4 },
  { type: "fish", x: 28, z: DOCK.z1 - 0.7, hint: "Cast a line", reach: 1.5, markerY: 3.2, bare: true },
  { type: "fire", x: FIRE.x, z: FIRE.z, hint: "Fireside stories", reach: 2.1, markerY: 2.0 },
  { type: "telescope", x: TELESCOPE.x, z: TELESCOPE.z, hint: "Look through the telescope", reach: 1.6, markerY: 2.5 },
  { type: "sundial", x: SUNDIAL.x, z: SUNDIAL.z, hint: "Turn the sundial", reach: 1.6, markerY: 1.7 },
  { type: "mailbox", x: MAILBOX.x, z: MAILBOX.z, hint: "Send Ryan a letter", reach: 1.4, markerY: 2.1 },
  { type: "shrine", x: SHRINE.x, z: SHRINE.z, hint: "Read the stone", reach: 1.7, markerY: 2.6 },
  { type: "roast", x: ROAST.x, z: ROAST.z, hint: "Roast a marshmallow", reach: 1.35, markerY: 1.9 },
  { type: "skip", x: SKIP.x, z: SKIP.z, hint: "Skip a stone", reach: 1.2, markerY: 2.6, bare: true },
];
/** Things to use out on the islets (reached by canoe, or by swimming out). */
export const LAKE_SPOTS: Spot[] = [
  { type: "castaway", x: ISLETS[0].x - 0.3, z: ISLETS[0].z - 0.4, hint: "Read the sign", reach: 2, markerY: 2.3 },
  { type: "stones", x: ISLETS[1].x - 0.2, z: ISLETS[1].z - 0.6, hint: "Look at the old stones", reach: 2.8, markerY: 3.0 },
];

/** Glowing wisps to find. Fixed spots, tucked around the island. */
export const WISPS: { x: number; z: number }[] = [
  { x: 30.6, z: 19.4 },
  { x: 20.2, z: 19.2 },
  { x: 13.2, z: 29.6 },
  { x: 8.6, z: 20.4 },
  { x: 17.8, z: 34.6 },
  { x: 24.2, z: 38.8 },
  { x: 28, z: 44.4 },
  { x: 35.4, z: 36.2 },
  { x: 42.6, z: 29.8 },
  { x: 47.6, z: 21.6 },
  { x: 41.4, z: 13.8 },
  { x: 37.6, z: 9.6 },
].map((w) => ({ ...w }));
export const WISP_REACH = 0.9;

/** Nudge a point to the nearest walkable spot (used to keep wisps reachable). */
export function settle(x: number, z: number): { x: number; z: number } {
  if (freeAt(x, z)) return { x, z };
  for (let r = 0.4; r < 6; r += 0.4)
    for (let a = 0; a < 6.28; a += 0.5) {
      const nx = x + Math.cos(a) * r, nz = z + Math.sin(a) * r;
      if (freeAt(nx, nz)) return { x: nx, z: nz };
    }
  return { x, z };
}
WISPS.forEach((w) => Object.assign(w, settle(w.x, w.z)));

// ---------- the lake ----------
/** The charted part of the lake: an ellipse around the island. The canoe stays inside it. */
export const LAKE = { x: 28, z: 27, rx: 52, rz: 46 };
/** 0 at the middle of the lake, 1 at the edge of the chart. */
export function lakeR(x: number, z: number): number {
  return Math.hypot((x - LAKE.x) / LAKE.rx, (z - LAKE.z) / LAKE.rz);
}
/** Rocks standing in the water [x, z, radius]: the canoe goes around them. */
export const LAKE_ROCKS: { x: number; z: number; r: number }[] = [
  { x: 44.5, z: 55.5, r: 1.5 },
  { x: -7, z: 31, r: 1.7 },
  { x: 66, z: 37, r: 1.5 },
  { x: 37, z: -9.5, r: 1.3 },
];
/** A wreck in the north of the lake: where it lies, and the circles the canoe cannot cross. */
export const WRECK = { x: 20, z: -12.5, rot: 0.55, scale: 0.85 };
const WRECK_SOLIDS = [-3, 0, 3].map((t) => ({ x: WRECK.x + Math.sin(WRECK.rot) * t, z: WRECK.z + Math.cos(WRECK.rot) * t, r: 2.3 }));
/** Water shallower than this (bed height) grounds the canoe. */
const DRAFT = -0.05;

/** Each lake rock's parts as drawn: offset from its middle and radius, as multiples of its radius. */
const ROCK_PARTS: [number, number, number][] = [
  [0, 0, 0.94],
  [0.55, 0.3, 0.4],
  [-0.5, 0.45, 0.74],
  [-0.1, -0.6, 0.6],
];
/** TRUE if something solid stands in the water at (x, z): the dock, a rock, the wreck, the edge of the chart. */
function lakeSolid(x: number, z: number, pad: number): boolean {
  if (x > DOCK.x0 - pad && x < DOCK.x1 + pad && z > DOCK.z0 - 2 && z < DOCK.z1 + pad) return true;
  // (each rock as drawn, the tall one and the three leaning on it (ROCK_PARTS), grown by `pad` too: the hull is
  // wider than its middle line, and its gunwale stays off the stone)
  for (const c of LAKE_ROCKS)
    for (const [ox, oz, k] of ROCK_PARTS) {
      const dx = x - (c.x + c.r * ox), dz = z - (c.z + c.r * oz), rr = c.r * k + pad;
      if (dx * dx + dz * dz < rr * rr) return true;
    }
  for (const c of WRECK_SOLIDS) if ((x - c.x) * (x - c.x) + (z - c.z) * (z - c.z) < c.r * c.r) return true;
  return lakeR(x, z) >= 1;
}
/** TRUE if the middle of the canoe can float at (x, z). */
export function floatsAt(x: number, z: number): boolean {
  return heightAt(x, z) <= DRAFT && !lakeSolid(x, z, 0.5);
}
/** Half the canoe's length, bow to middle. */
export const HULL = 1.35;
/** TRUE if the whole canoe fits at (x, z) pointing along `heading` (0 = south, turning toward east). */
export function hullFree(x: number, z: number, heading: number): boolean {
  if (!floatsAt(x, z)) return false;
  const fx = Math.sin(heading) * HULL, fz = Math.cos(heading) * HULL;
  // the ends may ride up onto the sand a little; the middle may not
  for (const k of [1, -1]) {
    const ex = x + fx * k, ez = z + fz * k;
    if (heightAt(ex, ez) > 0.05 || lakeSolid(ex, ez, 0.3)) return false;
  }
  return true;
}
/** A buoy's radius where it meets the water, and half the canoe's beam there (both as drawn). */
export const BUOY_R = 0.36;
const BEAM = 0.38;
/**
 * The buoy the hull at (x, z, heading) would lie against (an index into BUOYS), or -1. The hull is an oval
 * HULL long and BEAM wide each way of its middle, grown by the buoy's radius and `pad`: a moored buoy is
 * something solid the canoe bumps and slides round, never something it carries along or sails over.
 */
export function buoyAgainst(x: number, z: number, heading: number, pad = 0): number {
  const fx = Math.sin(heading), fz = Math.cos(heading);
  // (the drawn hull's pointed ends stop a little short of the rules' HULL)
  const a = HULL - 0.06 + BUOY_R + pad, w = BEAM + BUOY_R + pad;
  for (let i = 0; i < BUOYS.length; i++) {
    const dx = BUOYS[i].x - x, dz = BUOYS[i].z - z;
    if (dx * dx + dz * dz >= a * a) continue;
    const u = (dx * fx + dz * fz) / a, v = (dx * fz - dz * fx) / w;
    if (u * u + v * v < 1) return i;
  }
  return -1;
}
/**
 * The hull at (x, z, heading) against a buoy: the shift across the keel (tiles toward the canoe's right,
 * (-cos h, sin h)) that just clears it, and which buoy; null if it touches none. The canoe glances off a buoy
 * sideways, the way a hull slides past a float on its mooring. `pad` grows the hull as buoyAgainst's does (the
 * canoe asks with a little pad whether it is touching one).
 */
export function buoyShove(x: number, z: number, heading: number, lean: number, pad = 0): { across: number; index: number } | null {
  const i = buoyAgainst(x, z, heading, pad);
  if (i < 0) return null;
  const fx = Math.sin(heading), fz = Math.cos(heading);
  const a = HULL - 0.06 + BUOY_R + pad, w = BEAM + BUOY_R + pad;
  const dx = BUOYS[i].x - x, dz = BUOYS[i].z - z;
  const u = Math.min(0.999, Math.abs(dx * fx + dz * fz) / a);
  // (v: where the buoy lies across the keel, + on the canoe's right)
  const v = -(dx * fz - dz * fx);
  const need = w * Math.sqrt(1 - u * u) + 0.002;
  // away from the buoy: dead ahead, toward `lean` (the way the bow is swinging, or the paddle's side)
  const away = Math.abs(v) > 1e-3 ? -Math.sign(v) : lean >= 0 ? 1 : -1;
  return { across: away * need + v, index: i };
}
/** TRUE if it is the lake bed that stops the canoe at (x, z): a beach, where you get out, not a rock or the dock. */
export function hullAground(x: number, z: number, heading: number): boolean {
  if (heightAt(x, z) > DRAFT) return true;
  const fx = Math.sin(heading) * HULL, fz = Math.cos(heading) * HULL;
  return heightAt(x + fx, z + fz) > 0.05 || heightAt(x - fx, z - fz) > 0.05;
}
/**
 * TRUE if a paddle's blade can go into the water at (x, z): not onto a beach (shallows will do), nor in a rock as it is drawn
 * (the big one and the three leaning on it, as a swimmer meets them), the wreck or the dock, with `pad` to spare
 * (the blade is a hand wide and comes in at a slant, and the rocks bulge above the water).
 */
export function bladeFree(x: number, z: number, pad = 0.35): boolean {
  if (heightAt(x, z) > 0 || lakeSolid(x, z, pad)) return false;
  for (const c of LAKE_ROCKS) {
    const r = c.r;
    for (const [ox, oz, k] of ROCK_PARTS) {
      const dx = x - (c.x + r * ox), dz = z - (c.z + r * oz), rr = r * k + pad;
      if (dx * dx + dz * dz < rr * rr) return false;
    }
  }
  return true;
}
/** Where the canoe waits: in the shallows between the beach and the dock. */
export const MOORING = { x: 30.9, z: 44.5, heading: 0.3 };

// ---------- standing, wading and the dock ----------
/** The part of the dock's boards you walk on: in from the posts along both sides and the far end. */
export const DECK = { x0: DOCK.x0 + 0.2, x1: DOCK.x1 - 0.2, z0: DOCK.z0, z1: DOCK.z1 - 0.2 };
/**
 * The dock as something in the way of anyone down in the water beside it (out past its posts along the
 * sides, so whoever wades beside it is drawn clear of its edge and not half on the boards).
 */
export const DOCK_BOX = { x0: DOCK.x0 - 0.65, z0: DOCK.z0, x1: DOCK.x1 + 0.65, z1: DOCK.z1 + 0.06 };
/** The house's blocks as solid boxes (their stone footing stands a little proud of the walls). */
export const HOUSE_BOXES: { x0: number; z0: number; x1: number; z1: number }[] = HOUSE_BLOCKS.map((b) => ({ x0: b.x0 - 0.05, z0: b.z0 - 0.05, x1: b.x1 + 0.05, z1: b.z1 + 0.08 }));
/** The tallest step the feet take without a hop: onto the dock from the sand, off it again. */
export const STEP_UP = 0.3;
export function onDeck(x: number, z: number): boolean {
  return x >= DECK.x0 && x <= DECK.x1 && z >= DECK.z0 && z <= DECK.z1;
}
OBSTACLES.push(
  // each rock in the lake is a tall one with three smaller ones leaning on it
  ...LAKE_ROCKS.flatMap((c) => [round(c.x, c.z, c.r * 0.94), round(c.x + c.r * 0.55, c.z + c.r * 0.3, c.r * 0.4), round(c.x - c.r * 0.5, c.z + c.r * 0.45, c.r * 0.74), round(c.x - c.r * 0.1, c.z - c.r * 0.6, c.r * 0.6)]),
  bar(WRECK.x, WRECK.z, Math.sin(WRECK.rot), Math.cos(WRECK.rot), 2.7, 1.9),
);
/** TRUE if nothing solid stands at (x, z): no prop, landmark, rock, house wall. Says nothing about water. */
export function clearAt(x: number, z: number, pad = BODY): boolean {
  for (const b of HOUSE_BOXES) if (x > b.x0 - pad && x < b.x1 + pad && z > b.z0 - pad && z < b.z1 + pad) return false;
  for (const s of OBSTACLES) {
    const dx = s.bx - s.ax, dz = s.bz - s.az, len2 = dx * dx + dz * dz;
    let t = len2 > 1e-12 ? ((x - s.ax) * dx + (z - s.az) * dz) / len2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const ox = x - s.ax - dx * t, oz = z - s.az - dz * t, r = s.r + pad;
    if (ox * ox + oz * oz < r * r) return false;
  }
  return true;
}
/** TRUE if you can stand at (x, z) with dry feet: on the boards, or on open ground above the waterline. */
export function dryAt(x: number, z: number): boolean {
  if (onDeck(x, z)) return true;
  if (onDock(x, z)) return DOCK.y - heightAt(x, z) <= STEP_UP;
  return heightAt(x, z) >= SHORE && clearAt(x, z);
}

/**
 * Nearest dry spot to step onto from a canoe at (x, z), or null if the shore
 * is too far. `ok` can rule spots out (somewhere the hull itself is in the way).
 */
export function landingNear(x: number, z: number, reach = 2.7, ok: (x: number, z: number) => boolean = () => true): { x: number; z: number } | null {
  const good = (lx: number, lz: number): boolean => dryAt(lx, lz) && ok(lx, lz);
  for (let k = 0; 0.5 + k * 0.2 <= reach + 1e-9; k++) {
    const r = 0.5 + k * 0.2;
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2;
      const lx = x + Math.cos(a) * r, lz = z + Math.sin(a) * r;
      if (!good(lx, lz)) continue;
      // a step further in, so you do not land with your heels in the foam
      const ix = x + Math.cos(a) * (r + 0.35), iz = z + Math.sin(a) * (r + 0.35);
      return good(ix, iz) ? { x: ix, z: iz } : { x: lx, z: lz };
    }
  }
  return null;
}

/** Nearest spot on the dock's boards to climb onto from the water at (x, z), or null if it is out of reach. */
export function deckNear(x: number, z: number, reach = 1.5): { x: number; z: number } | null {
  // (only where the boards stand clear of the sand: further up the beach you simply walk on)
  const zMin = DECK.z0 + 0.8;
  const cx = x < DECK.x0 + 0.15 ? DECK.x0 + 0.15 : x > DECK.x1 - 0.15 ? DECK.x1 - 0.15 : x;
  const cz = z < zMin ? zMin : z > DECK.z1 - 0.15 ? DECK.z1 - 0.15 : z;
  return Math.hypot(cx - x, cz - z) <= reach + BODY ? { x: cx, z: cz } : null;
}

/** Where the marker stands on the dock: on its middle line, by the end or by the beach. */
export const DOCK_MARKS: { x: number; z: number }[] = [
  { x: 28, z: 49.7 },
  { x: 28, z: 45 },
];
/** How far (tiles) off the marker may be and stay where it is: over a shore, and over the dock. */
const MARK_KEEP = 3.4, DOCK_MARK_KEEP = 4.4;
/** How far ahead (seconds of travel) a new one is put, so that it is not passed at once. */
const MARK_AHEAD = 0.7;
/**
 * Where to float the marker for a way out at `out`, for someone in the water or the canoe at `from`. The way out
 * moves along with them; the marker keeps the place it `held` for as long as that is near.
 */
export function wayOutMark(held: { x: number; z: number } | null, out: { x: number; z: number } | null, from: { x: number; z: number; vx: number; vz: number }): { x: number; z: number } | null {
  if (!out) return null;
  const off = (p: { x: number; z: number }): number => Math.hypot(p.x - from.x, p.z - from.z);
  if (held && off(held) <= (onDock(held.x, held.z) ? DOCK_MARK_KEEP : MARK_KEEP)) return held;
  if (onDock(out.x, out.z)) return DOCK_MARKS.reduce((a, b) => (Math.abs(b.z - out.z) < Math.abs(a.z - out.z) ? b : a));
  const next = landingNear(from.x + from.vx * MARK_AHEAD, from.z + from.vz * MARK_AHEAD);
  return next && !onDock(next.x, next.z) && off(next) <= MARK_KEEP ? next : out;
}

/** Corked bottles adrift on the lake, each with a note inside (the notes are in notes.ts). */
export const BOTTLES: { x: number; z: number }[] = [
  { x: 36.5, z: 47.5 },
  { x: 13.5, z: 45.5 },
  { x: 11, z: 59 },
  { x: 31, z: 66.5 },
  { x: 58.5, z: 30 },
  { x: 69, z: 11.5 },
  { x: 26, z: -7 },
  { x: -10, z: 13 },
];
export const BOTTLE_REACH = 1.5;

/** The buoy run: start at the flagged buoy, round the rest in order, come back to the flag. */
export const BUOYS: { x: number; z: number }[] = [
  { x: 33.5, z: 52.5 },
  { x: 42.5, z: 48.5 },
  { x: 52, z: 45.5 },
  { x: 59, z: 52 },
  { x: 51, z: 59.5 },
  { x: 40, z: 63 },
  { x: 27, z: 64.5 },
  { x: 17.5, z: 58 },
  { x: 21, z: 50 },
];
/** How close (tiles) the canoe has to pass a buoy for it to count. */
export const BUOY_REACH = 2.5;
// (a swimmer goes round the buoys rather than through them)
OBSTACLES.push(...BUOYS.map((b) => round(b.x, b.z, 0.3)));
