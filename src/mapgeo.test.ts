import { describe, expect, it } from "vitest";
import * as L from "./yard/layout";
import * as G from "./mapgeo";

// (the project has no Node types: the little of node:fs used here, typed by hand)
type Bytes = { toString(enc: "ascii", a: number, b: number): string; readUInt32BE(o: number): number; readUInt32LE(o: number): number; readUInt16LE(o: number): number; readUIntLE(o: number, n: number): number };
const fs = (await import(/* @vite-ignore */ String("node:fs"))) as { readFileSync(p: URL): Bytes; readdirSync(p: URL): string[]; statSync(p: URL): { size: number } };
const MAPS = new URL("../public/assets/maps/", import.meta.url);

/** Width and height of a PNG or WebP file, from its header. */
function size(file: string): [number, number] {
  const b = fs.readFileSync(new URL(file, MAPS));
  if (b.toString("ascii", 1, 4) === "PNG") return [b.readUInt32BE(16), b.readUInt32BE(20)];
  expect(b.toString("ascii", 0, 4) + b.toString("ascii", 8, 12)).toBe("RIFFWEBP");
  const kind = b.toString("ascii", 12, 16);
  if (kind === "VP8X") return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
  if (kind === "VP8 ") return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
  if (kind === "VP8L") {
    const v = b.readUInt32LE(21);
    return [1 + (v & 0x3fff), 1 + ((v >> 14) & 0x3fff)];
  }
  throw new Error(`${file}: unknown WebP kind ${kind}`);
}

describe("the map", () => {
  it("draws each room's floor plan in that room's block of the house on the island", () => {
    for (const b of L.HOUSE_BLOCKS) {
      const box = G.roomBox(b.key);
      const [x0, y0] = G.isle(b.x0, b.z0, G.GROUND), [x1, y1] = G.isle(b.x1, b.z1, G.GROUND);
      for (const [got, want] of [[box.x0, x0], [box.y0, y0], [box.x1, x1]]) expect(Math.abs(got - want), b.key).toBeLessThanOrEqual(1);
      // (the lounge's picture runs on below its front wall by the step outside the front door: 11 map px)
      expect(box.y1 - y1, b.key).toBeGreaterThanOrEqual(-1);
      expect(box.y1 - y1, b.key).toBeLessThanOrEqual(b.key === "lounge" ? 12 : 1);
    }
  });

  it("puts the lounge's front door where the house's front door is", () => {
    const [x, y] = G.roomSpot("lounge", 448, 428);
    const [dx, dy] = G.isle(L.DOOR.x, L.DOOR.z, G.GROUND);
    expect(Math.abs(x - dx)).toBeLessThanOrEqual(1);
    expect(Math.abs(y - dy)).toBeLessThanOrEqual(1);
  });

  it("stands the house on level ground, so its floor plan is one flat picture", () => {
    for (const b of L.HOUSE_BLOCKS)
      for (let x = b.x0; x <= b.x1; x += 0.25) for (let z = b.z0; z <= b.z1; z += 0.25) expect(Math.abs(L.heightAt(x, z) - G.GROUND), `${b.key} ${x},${z}`).toBeLessThan(0.02);
  });

  it("has pictures the size the map draws them at", () => {
    for (const k of G.ROOM_ORDER) expect(size(k + ".png"), k).toEqual([G.PLACES[k].w, G.PLACES[k].h]);
    const c = G.CHART, g = G.GARDEN;
    expect(size("island.webp")).toEqual([(c.x1 - c.x0) * G.ISLAND_PPT, (c.y1 - c.y0) * G.ISLAND_PPT]);
    expect(size("fog.png")).toEqual([(c.x1 - c.x0) * G.FOG_PPT, (c.y1 - c.y0) * G.FOG_PPT]);
    expect(size("garden.webp")).toEqual([(g.x1 - g.x0) * G.TILE, (g.y1 - g.y0) * G.TILE]);
    // and they stay small
    const total = fs.readdirSync(MAPS).reduce((n, f) => n + fs.statSync(new URL(f, MAPS)).size, 0);
    expect(total).toBeLessThan(600 * 1024);
  });

  it("keeps the island, the house and the grounds inside the chart", () => {
    const c = G.tileBox(G.CHART), i = G.tileBox(G.ISLAND_FRAME), g = G.tileBox(G.GARDEN), h = G.houseFrame();
    const inside = (a: G.Box, b: G.Box): boolean => a.x0 >= b.x0 && a.y0 >= b.y0 && a.x1 <= b.x1 && a.y1 <= b.y1;
    expect(inside(i, c)).toBe(true);
    expect(inside(g, c)).toBe(true);
    expect(inside(h, g)).toBe(true);
    // the dock, the islets and every bottle on the island level's frame or at least on the chart
    expect(inside(G.tileBox({ x0: L.DOCK.x0, y0: L.DOCK.z0, x1: L.DOCK.x1, y1: L.DOCK.z1 }), i)).toBe(true);
    for (const it of L.ISLETS) expect(inside(G.tileBox({ x0: it.x - 3, y0: it.z - 3, x1: it.x + 3, y1: it.z + 3 }), i), it.key).toBe(true);
    for (const b of L.BOTTLES) expect(inside(G.tileBox({ x0: b.x, y0: b.z, x1: b.x, y1: b.z }), c)).toBe(true);
  });

  it("zooms between an island level and a house level, sharp at the house level", () => {
    for (const [w, h, dpr] of [[1176, 666, 1], [1176, 666, 2], [1904, 1000, 1], [370, 640, 3]]) {
      const s = G.stops(w, h, dpr);
      expect(s.island).toBeLessThan(s.house);
      expect(s.house).toBeLessThanOrEqual(s.max);
      // the house level shows the whole house, and the art on whole device pixels when it is not shrunk
      const f = G.houseFrame();
      expect((f.x1 - f.x0) * s.house).toBeLessThanOrEqual(w + 1e-6);
      expect((f.y1 - f.y0) * s.house).toBeLessThanOrEqual(h + 1e-6);
      if (s.house * dpr >= 1) expect(Math.abs(s.house * dpr - Math.round(s.house * dpr))).toBeLessThan(1e-9);
      // and it fills a good part of the stage
      expect((f.x1 - f.x0) * s.house > w * 0.5 || (f.y1 - f.y0) * s.house > h * 0.5).toBe(true);
      // the island level shows the whole island
      const i = G.tileBox(G.ISLAND_FRAME);
      expect((i.x1 - i.x0) * s.island).toBeLessThanOrEqual(w + 1e-6);
      expect((i.y1 - i.y0) * s.island).toBeLessThanOrEqual(h + 1e-6);
      expect(G.nextStop(s.all, s.island, 1)).toBe(s.house);
      expect(G.nextStop(s.all, s.house, -1)).toBe(s.island);
    }
  });

  it("keeps the view on the chart, and close in on the grounds round the house", () => {
    const w = 1176, h = 666;
    // dragged far off to the top left: pulled back so the chart's corner is the stage's corner
    const v = G.clampView({ z: 0.3, x: 500, y: 500 }, w, h);
    expect(v.x + 0).toBe(0);
    expect(v.y + 0).toBe(0);
    // zoomed right in somewhere out on the island: brought to the grounds round the house
    const near = G.clampView({ z: 1, x: -100, y: -2600 }, w, h), g = G.tileBox(G.GARDEN);
    expect(-near.y / near.z).toBeLessThanOrEqual(g.y1 - h / near.z + 1e-6);
    expect(-near.x / near.z).toBeGreaterThanOrEqual(g.x0 - 1e-6);
    // the marker's spot on the island is where the player's feet are
    const [mx, my] = G.islandSpot(L.SPAWN.x, L.SPAWN.z);
    const [ex, ey] = G.isle(L.SPAWN.x, L.SPAWN.z, L.groundAt(L.SPAWN.x, L.SPAWN.z));
    expect(Math.abs(mx - ex)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(my - ey)).toBeLessThanOrEqual(0.5);
  });
});
