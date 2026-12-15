/* ============================================================
   YARD / COLLIDE — pushing a point out of solid things, seen
   from above: round things and sausages (a line with a radius),
   and upright boxes. Pure geometry, no world knowledge.
   Units are tiles.
   ============================================================ */
import type { Solid } from "./layout";

export interface Box {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

/** Distance from (x, z) to the line a-b of a solid. */
export function axisDist(s: Solid, x: number, z: number): number {
  const dx = s.bx - s.ax, dz = s.bz - s.az, len2 = dx * dx + dz * dz;
  let t = len2 > 1e-12 ? ((x - s.ax) * dx + (z - s.az) * dz) / len2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(x - s.ax - dx * t, z - s.az - dz * t);
}

/** TRUE if a body of radius `pad` at (x, z) overlaps the solid. */
export function touches(s: Solid, x: number, z: number, pad: number): boolean {
  return axisDist(s, x, z) < s.r + pad - 1e-9;
}

/**
 * If a body of radius `pad` at `p` overlaps the solid, move it straight out
 * to the surface. Returns true if it had to.
 */
export function pushOut(p: { x: number; z: number }, s: Solid, pad: number): boolean {
  const dx = s.bx - s.ax, dz = s.bz - s.az, len2 = dx * dx + dz * dz;
  let t = len2 > 1e-12 ? ((p.x - s.ax) * dx + (p.z - s.az) * dz) / len2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const cx = s.ax + dx * t, cz = s.az + dz * t;
  let ox = p.x - cx, oz = p.z - cz;
  const d = Math.hypot(ox, oz), reach = s.r + pad;
  if (d >= reach - 1e-9) return false;
  if (d < 1e-6) {
    // dead centre: any way out will do; take the one square to the line (or south, for a round thing)
    const len = Math.sqrt(len2);
    ox = len > 1e-6 ? -dz / len : 0;
    oz = len > 1e-6 ? dx / len : 1;
    p.x = cx + ox * reach;
    p.z = cz + oz * reach;
    return true;
  }
  p.x = cx + (ox / d) * reach;
  p.z = cz + (oz / d) * reach;
  return true;
}

/** The same for a box with corners rounded by `pad`. */
export function pushOutBox(p: { x: number; z: number }, b: Box, pad: number): boolean {
  const qx = p.x < b.x0 ? b.x0 : p.x > b.x1 ? b.x1 : p.x, qz = p.z < b.z0 ? b.z0 : p.z > b.z1 ? b.z1 : p.z;
  const ox = p.x - qx, oz = p.z - qz;
  if (ox === 0 && oz === 0) {
    // inside the box itself: out through the nearest wall
    const l = p.x - b.x0, r = b.x1 - p.x, n = p.z - b.z0, s = b.z1 - p.z, m = Math.min(l, r, n, s);
    if (m === l) p.x = b.x0 - pad;
    else if (m === r) p.x = b.x1 + pad;
    else if (m === n) p.z = b.z0 - pad;
    else p.z = b.z1 + pad;
    return true;
  }
  const d = Math.hypot(ox, oz);
  if (d >= pad - 1e-9) return false;
  p.x = qx + (ox / d) * pad;
  p.z = qz + (oz / d) * pad;
  return true;
}

/**
 * The same for several boxes standing together as one solid (a house of
 * blocks). A point inside any of them goes out to the nearest spot clear of
 * all of them, never across a seam into the next block; outside, each box
 * pushes on its own, which settles in the corner where two blocks meet.
 */
export function pushOutBoxes(p: { x: number; z: number }, boxes: readonly Box[], pad: number): boolean {
  let inside = false;
  for (const b of boxes) if (p.x > b.x0 && p.x < b.x1 && p.z > b.z0 && p.z < b.z1) inside = true;
  if (inside) {
    let bx = p.x, bz = p.z, best = Infinity;
    const clear = (x: number, z: number): boolean => {
      for (const o of boxes) if (x > o.x0 - pad + 1e-6 && x < o.x1 + pad - 1e-6 && z > o.z0 - pad + 1e-6 && z < o.z1 + pad - 1e-6) return false;
      return true;
    };
    for (const b of boxes)
      for (let k = 0; k < 4; k++) {
        const x = k === 0 ? b.x0 - pad : k === 1 ? b.x1 + pad : p.x;
        const z = k === 2 ? b.z0 - pad : k === 3 ? b.z1 + pad : p.z;
        const d = (x - p.x) * (x - p.x) + (z - p.z) * (z - p.z);
        if (d < best && clear(x, z)) {
          best = d;
          bx = x;
          bz = z;
        }
      }
    if (best < Infinity) {
      p.x = bx;
      p.z = bz;
      return true;
    }
  }
  let any = false;
  for (const b of boxes) if (pushOutBox(p, b, pad)) any = true;
  return any;
}

/** Solids sorted into square cells, so a step only looks at the few near it. */
export class SolidGrid {
  private cells = new Map<number, Solid[]>();
  private none: Solid[] = [];
  constructor(
    solids: Solid[],
    private cell = 2,
    /** How far past its own radius a solid can matter (the body radius, and a step). */
    margin = 0.6,
  ) {
    for (const s of solids) {
      const m = s.r + margin;
      const x0 = Math.floor((Math.min(s.ax, s.bx) - m) / cell), x1 = Math.floor((Math.max(s.ax, s.bx) + m) / cell);
      const z0 = Math.floor((Math.min(s.az, s.bz) - m) / cell), z1 = Math.floor((Math.max(s.az, s.bz) + m) / cell);
      for (let cz = z0; cz <= z1; cz++)
        for (let cx = x0; cx <= x1; cx++) {
          const k = this.key(cx, cz);
          const list = this.cells.get(k);
          if (list) list.push(s);
          else this.cells.set(k, [s]);
        }
    }
  }
  private key(cx: number, cz: number): number {
    return (cx + 512) * 4096 + (cz + 512);
  }
  /** The solids that could be touching a body at (x, z). */
  near(x: number, z: number): Solid[] {
    return this.cells.get(this.key(Math.floor(x / this.cell), Math.floor(z / this.cell))) ?? this.none;
  }
}
