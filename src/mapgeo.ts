/* ============================================================
   MAP GEOMETRY — where everything sits on the map, and the zoom.
   No DOM here: src/map.ts draws, this works out (and is tested).

   The map is one picture in "map pixels": one map pixel is one art
   pixel of the room art (the rooms are 16px art drawn 2x, so a map
   pixel is two room pixels) and an island tile is 48 map pixels,
   the size a tile of floor has in the rooms. The island is drawn
   the way its 2D view draws it (src/view3d/yard/flat.ts): looking
   north and down at 45 degrees, squeezed so a tile of ground is a
   square. A point at island tile (x, z), h above the lake, is map
   pixel ((x - CHART.x0) * 48, (z - h - CHART.y0) * 48). The rooms
   are floor plans in the house's own footprint on the island.
   ============================================================ */
import * as L from "./yard/layout";
import type { RoomKey } from "./core/types";

export type Pt = [number, number];
export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Map px to an island tile. */
export const TILE = 48;
/**
 * The lake chart, in island tiles (y is z - height, the rows of the 2D view).
 * Shared with scripts/build_map_art.py and scripts/map_src/island_camera.js.
 */
export const CHART: Box = { x0: -27, y0: -20, x1: 83, y1: 70 };
/** The grounds round the house, drawn sharper (garden.webp): tiles, as CHART. Its last tile all round fades into the chart. */
export const GARDEN: Box = { x0: 14, y0: 1, x1: 42, y1: 20 };
export const WORLD = { w: (CHART.x1 - CHART.x0) * TILE, h: (CHART.y1 - CHART.y0) * TILE };
/** island.webp and fog.png: px a tile (the map draws them 3x and 4x). */
export const ISLAND_PPT = 16;
export const FOG_PPT = 12;

/** Map px of island tile (x, z) standing h above the lake. */
export function isle(x: number, z: number, h: number): Pt {
  return [(x - CHART.x0) * TILE, (z - h - CHART.y0) * TILE];
}
/** Map px of a box given in tiles (x and y as CHART). */
export function tileBox(b: Box): Box {
  return { x0: (b.x0 - CHART.x0) * TILE, y0: (b.y0 - CHART.y0) * TILE, x1: (b.x1 - CHART.x0) * TILE, y1: (b.y1 - CHART.y0) * TILE };
}

// ---------- the house ----------
/** The ground the house stands on (the island is levelled under it). */
export const GROUND = L.heightAt(L.DOOR.x, (L.HOUSE.z0 + L.HOUSE.z1) / 2);
/** Where the lounge's room-pixel origin lands: a room pixel (x, y) of room k is HOUSE_AT + ((x + ox) / 2, (y + oy) / 2). */
export const HOUSE_AT: Pt = (() => {
  const t = L.planToTile(0, 0);
  const [x, y] = isle(t.x, t.z, GROUND);
  return [Math.round(x), Math.round(y)];
})();

export interface RoomPlace {
  /** The picture's top-left, map px from HOUSE_AT, and its size. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** The room's offset from the lounge in room pixels (the rooms join at their doorways). */
  ox: number;
  oy: number;
  /** Outline of the picture's opaque part, in its own pixels: the click area. */
  hit: Pt[];
  /** Where the name plate hangs (centre x, top y), in the picture's own pixels. */
  tag: Pt;
}
// x .. hit are printed by scripts/build_map_art.py; tag is chosen here.
export const PLACES: Record<RoomKey, RoomPlace> = {
  lounge: { x: 112, y: 64, w: 240, h: 161, ox: 0, oy: 0, hit: [[0, 32], [16, 32], [16, 0], [224, 0], [224, 32], [240, 32], [240, 134], [208, 134], [208, 150], [129, 150], [129, 161], [95, 161], [95, 150], [32, 150], [32, 134], [0, 134]], tag: [120, 92] },
  gym: { x: 32, y: -96, w: 304, h: 160, ox: -96, oy: -256, hit: [[0, 0], [304, 0], [304, 134], [240, 134], [240, 160], [160, 160], [160, 134], [0, 134]], tag: [152, 54] },
  game: { x: -96, y: 64, w: 208, h: 166, ox: -448, oy: 0, hit: [[0, 0], [176, 0], [176, 32], [208, 32], [208, 134], [176, 134], [176, 166], [0, 166]], tag: [88, 86] },
  music: { x: 352, y: 64, w: 208, h: 166, ox: 480, oy: 32, hit: [[0, 32], [32, 32], [32, 0], [208, 0], [208, 166], [32, 166], [32, 134], [0, 134]], tag: [120, 86] },
};
export const ROOM_ORDER: RoomKey[] = ["gym", "game", "lounge", "music"];

/** A room's picture on the map, map px. */
export function roomBox(k: RoomKey): Box {
  const r = PLACES[k];
  const x0 = HOUSE_AT[0] + r.x, y0 = HOUSE_AT[1] + r.y;
  return { x0, y0, x1: x0 + r.w, y1: y0 + r.h };
}
/** The whole house on the map, map px. */
export function houseBox(): Box {
  const bs = ROOM_ORDER.map(roomBox);
  return { x0: Math.min(...bs.map((b) => b.x0)), y0: Math.min(...bs.map((b) => b.y0)), x1: Math.max(...bs.map((b) => b.x1)), y1: Math.max(...bs.map((b) => b.y1)) };
}
/** Map px of a point in a room (room px; the sprite's feet are two px below the player's y). */
export function roomSpot(k: RoomKey, x: number, y: number): Pt {
  const r = PLACES[k];
  return [Math.round(HOUSE_AT[0] + (x + r.ox) / 2), Math.round(HOUSE_AT[1] + (y + r.oy) / 2)];
}
/** Map px of the player's feet on the island (x, z in tiles). */
export function islandSpot(x: number, z: number): Pt {
  let h = 0;
  try {
    h = Math.max(0, L.groundAt(x, z));
  } catch {
    /* stand at lake level */
  }
  const [mx, my] = isle(x, z, h);
  return [Math.round(mx), Math.round(my)];
}

// ---------- framing ----------
/** The house level: the house and a little of the garden round it (map px). */
export function houseFrame(): Box {
  const b = houseBox();
  return { x0: b.x0 - TILE * 1.2, y0: b.y0 - TILE * 0.9, x1: b.x1 + TILE * 1.2, y1: b.y1 + TILE * 1.5 };
}
/** The island level: the island, its islets and the dock (tiles, as CHART). */
export const ISLAND_FRAME: Box = { x0: -2, y0: -2.5, x1: 68.5, y1: 59.5 };

export interface View {
  /** Screen px per map px. */
  z: number;
  /** Where map px (0, 0) is on the stage, screen px. */
  x: number;
  y: number;
}
/** The zoom that fits a box (map px) into the stage, with `pad` screen px all round. */
export function fit(b: Box, sw: number, sh: number, pad = 0): number {
  return Math.min((sw - 2 * pad) / (b.x1 - b.x0), (sh - 2 * pad) / (b.y1 - b.y0));
}
/**
 * A zoom the room art is sharp at: a whole number of device pixels to an art
 * pixel when it is shown at least that big, otherwise as it is (it is shrunk,
 * and smoothed, anyway).
 */
export function crisp(z: number, dpr: number): number {
  return z * dpr >= 1 ? Math.floor(z * dpr + 1e-6) / dpr : z;
}
/** The view with map px (mx, my) at the stage's (sx, sy), kept on the chart. */
export function look(z: number, mx: number, my: number, sx: number, sy: number, sw: number, sh: number): View {
  return clampView({ z, x: sx - mx * z, y: sy - my * z }, sw, sh);
}
/**
 * How far the view may roam at zoom z (map px). Zoomed out, the whole chart;
 * zoomed in, only the grounds round the house, which are drawn sharp enough to
 * be looked at closely (garden.webp): between the two the bounds close in, so
 * zooming in anywhere on the island draws the view to the house.
 */
export const NEAR = { from: 0.45, to: 0.9 };
export function bounds(z: number): Box {
  // (up close the view stops a tile short of the grounds' edge, where they fade into the chart: let reach it,
  // the picture ended there on a straight line across the bushes below the house)
  const gb = tileBox(GARDEN), g = { x0: gb.x0 + TILE, y0: gb.y0 + TILE, x1: gb.x1 - TILE, y1: gb.y1 - TILE };
  const t = Math.min(1, Math.max(0, (z - NEAR.from) / (NEAR.to - NEAR.from)));
  const k = t * t * (3 - 2 * t);
  return { x0: g.x0 * k, y0: g.y0 * k, x1: WORLD.w + (g.x1 - WORLD.w) * k, y1: WORLD.h + (g.y1 - WORLD.h) * k };
}
/** Keep the view inside its bounds: no empty edge shows unless they are smaller than the stage (then they are centred). */
export function clampView(v: View, sw: number, sh: number): View {
  const b = bounds(v.z), z = v.z;
  const x = (b.x1 - b.x0) * z <= sw ? sw / 2 - ((b.x0 + b.x1) / 2) * z : Math.min(-b.x0 * z, Math.max(sw - b.x1 * z, v.x));
  const y = (b.y1 - b.y0) * z <= sh ? sh / 2 - ((b.y0 + b.y1) / 2) * z : Math.min(-b.y0 * z, Math.max(sh - b.y1 * z, v.y));
  return { z, x, y };
}
/** The zoom levels the buttons and keys step between, low to high. */
export function stops(sw: number, sh: number, dpr: number): { island: number; house: number; max: number; all: number[] } {
  const island = fit(tileBox(ISLAND_FRAME), sw, sh);
  const house = Math.max(island, crisp(fit(houseFrame(), sw, sh), dpr));
  // closest: the rooms' art at up to 2 css px a pixel, but no more than 3 device px for each pixel of the grounds' picture
  const max = Math.max(house, Math.min(2, 3 / dpr));
  const all = [island, house, max].filter((z, i, a) => i === 0 || z > a[i - 1] * 1.05);
  return { island, house, max, all };
}
/** The next stop up (dir 1) or down (dir -1) from zoom z. */
export function nextStop(all: number[], z: number, dir: 1 | -1): number {
  if (dir > 0) return all.find((s) => s > z * 1.02) ?? all[all.length - 1];
  for (let i = all.length - 1; i >= 0; i--) if (all[i] < z / 1.02) return all[i];
  return all[0];
}
