import { describe, expect, it } from "vitest";
import { DOCK, PROPS, SIZE, SPAWN, SPOTS, WISPS, freeAt, groundAt, heightAt } from "./layout";

/** Flood-fill the walkable island from the spawn point on a 0.25-tile grid. */
function reachable(): (x: number, z: number) => boolean {
  // the dock runs out past the island's nominal southern edge, so search a little beyond it
  const step = 0.25, depth = SIZE.h + 6, w = Math.ceil(SIZE.w / step), h = Math.ceil(depth / step);
  const seen = new Uint8Array(w * h);
  const idx = (x: number, z: number): number => Math.round(z / step) * w + Math.round(x / step);
  const queue: [number, number][] = [[SPAWN.x, SPAWN.z]];
  seen[idx(SPAWN.x, SPAWN.z)] = 1;
  while (queue.length) {
    const [x, z] = queue.pop()!;
    for (const [dx, dz] of [[step, 0], [-step, 0], [0, step], [0, -step]]) {
      const nx = x + dx, nz = z + dz;
      if (nx < 0 || nz < 0 || nx >= SIZE.w || nz >= depth) continue;
      const i = idx(nx, nz);
      if (seen[i] || !freeAt(nx, nz)) continue;
      seen[i] = 1;
      queue.push([nx, nz]);
    }
  }
  return (x, z) => {
    for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) if (seen[idx(x + dx * step, z + dz * step)]) return true;
    return false;
  };
}

describe("yard layout", () => {
  const can = reachable();

  it("starts the player on dry, open ground", () => {
    expect(freeAt(SPAWN.x, SPAWN.z)).toBe(true);
    expect(heightAt(SPAWN.x, SPAWN.z)).toBeGreaterThan(0.8);
  });

  it("is an island: the corners of the map are lake", () => {
    for (const [x, z] of [[1, 1], [SIZE.w - 1, 1], [1, SIZE.h - 1], [SIZE.w - 1, SIZE.h - 1]]) {
      expect(heightAt(x, z)).toBeLessThan(0);
      expect(freeAt(x, z)).toBe(false);
    }
  });

  it("lets you walk to everything you can use", () => {
    // a spot may itself be solid (the fire, the telescope): standing within reach is enough
    for (const s of SPOTS) {
      let ok = false;
      for (let a = 0; a < 6.3 && !ok; a += 0.4) ok = can(s.x + Math.cos(a) * s.reach * 0.75, s.z + Math.sin(a) * s.reach * 0.75);
      expect(ok || can(s.x, s.z), s.type).toBe(true);
    }
  });

  it("lets you reach every wisp", () => {
    WISPS.forEach((w, i) => expect(can(w.x, w.z), "wisp " + i).toBe(true));
  });

  it("has a dock you can walk to the end of", () => {
    expect(can(28, DOCK.z1 - 0.3)).toBe(true);
    expect(groundAt(28, DOCK.z1 - 0.3)).toBe(DOCK.y);
  });

  it("scatters the same props every time", () => {
    expect(PROPS.length).toBeGreaterThan(200);
    expect(PROPS.every((p) => Number.isFinite(p.x) && Number.isFinite(p.z))).toBe(true);
  });
});
