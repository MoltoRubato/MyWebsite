/* ============================================================
   Nowhere on the island traps you. Every place a body can be is
   sampled on a fine grid and pushed in eight directions with the
   real step code (move.ts): each must be able to move, none may
   be a pocket you can get into but not out of, and sliding along
   things must not jitter. Then every hand-over (the door, the
   canoe at any shore, the log, the dock, the skipping mark, the
   water's edge) is checked to put you somewhere you can walk
   away from.
   ============================================================ */
import { describe, expect, it, vi } from "vitest";
import * as L from "./layout";
import { SWIM, hullSolid, makeBody, placeBody, roomAt, stepBody, wayOut, type Body } from "./move";

// walking every sample of the island takes a few seconds on a slow machine
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const SPEED = 4.08; // tiles a second, as game.ts has it
const DIRS: [number, number][] = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => [Math.sin((k * Math.PI) / 4), Math.cos((k * Math.PI) / 4)]);
const NONE: L.Solid[] = [];

// ---- the sample grid: fine near anything, coarser out on open water ----
const FINE = 0.25, X0 = -26, Z0 = -21, NX = Math.round(108 / FINE), NZ = Math.round(96 / FINE);
const idx = (i: number, j: number): number => j * NX + i;
const gx = (i: number): number => X0 + i * FINE, gz = (j: number): number => Z0 + j * FINE;

/** 0 = nobody can be here, 1 = a sample point, 2 = open water between the coarse points. */
const cell = new Uint8Array(NX * NZ);
const busy = new Uint8Array(NX * NZ);
{
  // near land, the shallows, or anything standing in the lake: sample every point
  const mark = (x: number, z: number, r: number): void => {
    for (let j = Math.max(0, Math.floor((z - r - Z0) / FINE)); j <= Math.min(NZ - 1, Math.ceil((z + r - Z0) / FINE)); j++)
      for (let i = Math.max(0, Math.floor((x - r - X0) / FINE)); i <= Math.min(NX - 1, Math.ceil((x + r - X0) / FINE)); i++) busy[idx(i, j)] = 1;
  };
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) if (L.heightAt(gx(i), gz(j)) > -0.7) busy[idx(i, j)] = 1;
  for (const s of L.OBSTACLES) if (L.heightAt(s.ax, s.az) < -0.3) mark((s.ax + s.bx) / 2, (s.az + s.bz) / 2, Math.hypot(s.bx - s.ax, s.bz - s.az) / 2 + s.r + 1.5);
  mark((L.DOCK.x0 + L.DOCK.x1) / 2, (L.DOCK.z0 + L.DOCK.z1) / 2, 6.5);
  for (let j = 0; j < NZ; j++)
    for (let i = 0; i < NX; i++) {
      const x = gx(i), z = gz(j);
      // (out to where the current starts turning a swimmer back: swim.test.ts has the stretch beyond)
      if (L.lakeR(x, z) > SWIM.edgeAt || !roomAt(x, z)) continue;
      cell[idx(i, j)] = busy[idx(i, j)] || (i % 2 === 0 && j % 2 === 0) ? 1 : 2;
    }
}
/** The sample point a body at (x, z) counts as standing on, or -1. */
function snap(x: number, z: number): number {
  const i = Math.round((x - X0) / FINE), j = Math.round((z - Z0) / FINE);
  if (i < 0 || j < 0 || i >= NX || j >= NZ) return -1;
  if (cell[idx(i, j)] === 1) return idx(i, j);
  if (cell[idx(i, j)] === 2) {
    const ci = Math.round((x - X0) / (FINE * 2)) * 2, cj = Math.round((z - Z0) / (FINE * 2)) * 2;
    if (ci >= 0 && cj >= 0 && ci < NX && cj < NZ && cell[idx(ci, cj)] === 1) return idx(ci, cj);
  }
  // (pressed up against something: the nearest sample point there is)
  let best = -1, bestD = 0.4;
  for (let dj = -1; dj <= 1; dj++)
    for (let di = -1; di <= 1; di++) {
      const a = i + di, b = j + dj;
      if (a < 0 || b < 0 || a >= NX || b >= NZ || cell[idx(a, b)] !== 1) continue;
      const d = Math.hypot(gx(a) - x, gz(b) - z);
      if (d < bestD) {
        bestD = d;
        best = idx(a, b);
      }
    }
  return best;
}

const body: Body = makeBody(0, 0);
const pos = { x: 0, z: 0 };
const early = { x: 0, z: 0, set: false };
/** Stand at (x, z) and push one way for a while. Follows a hop to where it lands. Returns how far that got (`early` is where the first 0.3 of a tile ended). */
function push(x: number, z: number, d: [number, number], seconds: number, dt: number, extra: L.Solid[] = NONE): number {
  pos.x = x;
  pos.z = z;
  placeBody(body, x, z);
  early.set = false;
  const input = { wx: d[0], wz: d[1], mag: 1, sprint: false };
  for (let t = 0; t < seconds; t += dt) {
    const cue = stepBody(body, pos, input, dt, SPEED, extra);
    if (cue.hop) {
      pos.x = cue.hop.x;
      pos.z = cue.hop.z;
      placeBody(body, pos.x, pos.z);
    }
    if (!early.set && Math.hypot(pos.x - x, pos.z - z) > 0.3) {
      early.x = pos.x;
      early.z = pos.z;
      early.set = true;
    }
  }
  return Math.hypot(pos.x - x, pos.z - z);
}

// ---- the whole graph, built once: from each sample point, where does a push each way take you? ----
const samples: number[] = [];
for (let k = 0; k < cell.length; k++) if (cell[k] === 1) samples.push(k);
/** Two ways on from each push: where a first short step gets you, and where 0.6 s of it does. */
const next = new Int32Array(cell.length * 16).fill(-1);
const stuck: string[] = [];
for (const k of samples) {
  const x = gx(k % NX), z = gz(Math.floor(k / NX));
  let best = 0;
  for (let d = 0; d < 8; d++) {
    const far = push(x, z, DIRS[d], 0.6, 1 / 30);
    if (far > best) best = far;
    next[k * 16 + d] = far > 0.12 ? snap(pos.x, pos.z) : k;
    next[k * 16 + 8 + d] = early.set ? snap(early.x, early.z) : k;
  }
  if (best < 0.3) stuck.push(`(${x}, ${z}) best ${best.toFixed(2)}`);
}
const at = (x: number, z: number): number => snap(x, z);
const START = at(L.SPAWN.x, L.SPAWN.z);

/** Everything you can get to from `from` (forward), or everything that can get to it (backward). */
function flood(from: number, backward: boolean): Uint8Array {
  const seen = new Uint8Array(cell.length);
  let rev: number[][] | null = null;
  if (backward) {
    rev = [];
    for (const k of samples) for (let d = 0; d < 16; d++) {
      const n = next[k * 16 + d];
      if (n >= 0 && n !== k) (rev[n] ??= []).push(k);
    }
  }
  const queue = [from];
  seen[from] = 1;
  while (queue.length) {
    const k = queue.pop()!;
    const outs = rev ? (rev[k] ?? []) : Array.from(next.subarray(k * 16, k * 16 + 16));
    for (const n of outs) if (n >= 0 && !seen[n]) {
      seen[n] = 1;
      queue.push(n);
    }
  }
  return seen;
}
const reach = flood(START, false), home = flood(START, true);
const name = (k: number): string => `(${gx(k % NX)}, ${gz(Math.floor(k / NX))})`;
/** TRUE if somewhere you can get to (and back from) lies within `r` of (x, z). */
function reachable(x: number, z: number, r: number, where: (x: number, z: number) => boolean = () => true): boolean {
  const n = Math.ceil(r / FINE), ci = Math.round((x - X0) / FINE), cj = Math.round((z - Z0) / FINE);
  for (let j = cj - n; j <= cj + n; j++)
    for (let i = ci - n; i <= ci + n; i++) {
      if (i < 0 || j < 0 || i >= NX || j >= NZ) continue;
      const k = idx(i, j);
      if (reach[k] && home[k] && Math.hypot(gx(i) - x, gz(j) - z) <= r && where(gx(i), gz(j))) return true;
    }
  return false;
}

describe("nowhere to get stuck", () => {
  it("samples the island, its shallows and the lake", () => {
    expect(samples.length).toBeGreaterThan(40000);
    expect(START).toBeGreaterThanOrEqual(0);
  });

  it("can move from every place a body can stand, wade or swim", () => {
    expect(stuck).toEqual([]);
  });

  it("has no pocket you can get into but not out of", () => {
    const pockets = samples.filter((k) => reach[k] && !home[k]).map(name);
    expect(pockets.slice(0, 12)).toEqual([]);
  });

  it("has no place cut off from the rest", () => {
    // (every sample point is somewhere you can get to from the door)
    const islands = samples.filter((k) => !reach[k]).map(name);
    expect(islands.slice(0, 12)).toEqual([]);
  });

  it("slides along things without jittering", () => {
    // everywhere within arm's reach of something solid, lean on it from every side at 60 fps and watch each step
    const bad: string[] = [];
    let tried = 0;
    const near = (x: number, z: number): boolean => !roomAt(x, z, NONE, L.BODY + 0.45) || (L.onDock(x, z) && !L.onDeck(x, z)) || Math.abs(L.heightAt(x, z) + SWIM.in) < 0.08;
    const dt = 1 / 60, input = { wx: 0, wz: 0, mag: 1, sprint: false };
    for (const k of samples) {
      const x = gx(k % NX), z = gz(Math.floor(k / NX));
      if (!near(x, z)) continue;
      for (let d = 0; d < 8; d++) {
        tried++;
        pos.x = x;
        pos.z = z;
        placeBody(body, x, z);
        input.wx = DIRS[d][0];
        input.wz = DIRS[d][1];
        let px = 0, pz = 0, flips = 0, turns = 0, lastTurn = 0, turnedAt = -9, floats = 0, shores = 0, lastY = body.footY, lastG = L.groundAt(x, z), jump = 0;
        for (let n = 0; n < 54; n++) {
          const x0 = pos.x, z0 = pos.z, h0 = body.walk.heading;
          const cue = stepBody(body, pos, input, dt, SPEED);
          if (cue.hop) break;
          const dx = pos.x - x0, dz = pos.z - z0;
          // a step back the way the last one came, big enough to see, is a judder
          if (dx * px + dz * pz < 0 && Math.hypot(dx, dz) > 0.004 && Math.hypot(px, pz) > 0.004) flips++;
          px = dx;
          pz = dz;
          // and so is the body swinging one way and straight back the other (turning to go round things is not)
          const turn = body.walk.heading - h0;
          if (Math.abs(turn) > 0.03) {
            if (turn * lastTurn < 0) {
              if (n - turnedAt <= 4) turns++;
              turnedAt = n;
            }
            lastTurn = turn;
          }
          if (cue.float) floats++;
          if (cue.shore) shores++;
          // (how far the feet moved up or down beyond what the slope of the ground accounts for)
          const g = L.groundAt(pos.x, pos.z);
          jump = Math.max(jump, Math.abs(body.footY - lastY) - Math.abs(g - lastG));
          lastY = body.footY;
          lastG = g;
        }
        // (meeting one thing and then another turns the body twice; more than that in under a second is a wobble)
        if (flips > 1 || turns > 2 || floats > 2 || shores > 2 || jump > 0.075) bad.push(`(${x}, ${z}) dir ${d}: ${flips} flips, ${turns} turns, ${floats} floats, ${shores} shores, step ${jump.toFixed(3)}`);
      }
    }
    expect(tried).toBeGreaterThan(20000);
    expect(bad.slice(0, 12)).toEqual([]);
  });

  it("gets a body out of anything it finds itself inside", () => {
    // dropped into the middle of every solid thing on the island: clear of it within a moment, with no input at all
    const still = { wx: 0, wz: 0, mag: 0, sprint: false };
    const bad: string[] = [];
    for (const s of L.OBSTACLES) {
      for (const t of [0, 0.5, 1]) {
        const x = s.ax + (s.bx - s.ax) * t + 0.01, z = s.az + (s.bz - s.az) * t - 0.013;
        if (L.onDock(x, z)) continue;
        pos.x = x;
        pos.z = z;
        placeBody(body, x, z);
        for (let n = 0; n < 45; n++) {
          const cue = stepBody(body, pos, still, 1 / 60, SPEED);
          if (cue.hop) {
            pos.x = cue.hop.x;
            pos.z = cue.hop.z;
            placeBody(body, pos.x, pos.z);
          }
        }
        if (!roomAt(pos.x, pos.z, NONE, L.BODY - 0.01)) bad.push(`(${x.toFixed(2)}, ${z.toFixed(2)})`);
      }
    }
    expect(bad).toEqual([]);
    // and inside the house: anywhere in any of its blocks, the seams between them included
    for (const b of L.HOUSE_BLOCKS)
      for (const [u, v] of [[0.5, 0.5], [0.02, 0.5], [0.98, 0.5], [0.5, 0.03], [0.5, 0.97], [0.03, 0.04]]) {
        const x = b.x0 + (b.x1 - b.x0) * u, z = b.z0 + (b.z1 - b.z0) * v;
        pos.x = x;
        pos.z = z;
        placeBody(body, x, z);
        for (let n = 0; n < 60; n++) stepBody(body, pos, still, 1 / 60, SPEED);
        expect(roomAt(pos.x, pos.z, NONE, L.BODY - 0.01), `stuck in the ${b.key} block from (${x.toFixed(2)}, ${z.toFixed(2)})`).toBe(true);
      }
  });

  it("frees a body pinned between the canoe and a rock when it pushes about", () => {
    // the hull drifted across a gap with someone in it: wriggling gets them hopped clear
    const rock = L.LAKE_ROCKS[0];
    const hull = [hullSolid({ x: rock.x + rock.r + 0.75, z: rock.z, heading: 0 })];
    const way = wayOut(rock.x + rock.r + 0.3, rock.z, hull);
    expect(way).not.toBeNull();
    expect(roomAt(way!.x, way!.z, hull)).toBe(true);
  });
});

describe("hand-overs leave you somewhere you can walk away from", () => {
  /** A body put down at (x, z) has room, can set off at least five ways, and is joined to the rest of the island. */
  function fine(x: number, z: number, extra: L.Solid[] = NONE): string | null {
    if (!roomAt(x, z, extra, L.BODY - 0.005)) return "no room";
    let ways = 0;
    for (const d of DIRS) if (push(x, z, d, 0.5, 1 / 60, extra) > 0.4) ways++;
    if (ways < 5) return `only ${ways} ways off`;
    const k = snap(x, z);
    if (k < 0 || !reach[k] || !home[k]) return "cut off";
    return null;
  }

  it("arriving through the door", () => {
    expect(fine(L.SPAWN.x, L.SPAWN.z)).toBeNull();
    // and the door can be walked back into: straight up from the spawn point reaches the doorway
    push(L.SPAWN.x, L.SPAWN.z, [0, -1], 1.2, 1 / 60);
    expect(pos.z).toBeLessThan(L.DOOR.z + 0.62);
    expect(Math.abs(pos.x - L.DOOR.x)).toBeLessThan(0.7);
  });

  it("getting out of the canoe at any shore, the dock and both islets", () => {
    const bad: string[] = [];
    let landings = 0, dock = 0;
    const isles = new Set<number>();
    for (let z = Z0; z < Z0 + 96; z += 0.8)
      for (let x = X0; x < X0 + 108; x += 0.8)
        for (const heading of [0, 0.9, 1.9, 2.8]) {
          if (!L.hullFree(x, z, heading)) continue;
          const hull = [hullSolid({ x, z, heading })];
          const clear = (lx: number, lz: number): boolean => roomAt(lx, lz, hull, L.BODY + 0.04);
          const spot = L.landingNear(x, z, 2.7, clear);
          if (!spot) continue;
          landings++;
          if (L.onDock(spot.x, spot.z)) dock++;
          if (L.isletAt(spot.x, spot.z) >= 0) isles.add(L.isletAt(spot.x, spot.z));
          const why = fine(spot.x, spot.z, hull);
          if (why) bad.push(`canoe (${x.toFixed(1)}, ${z.toFixed(1)}) @${heading} -> (${spot.x.toFixed(2)}, ${spot.z.toFixed(2)}): ${why}`);
        }
    expect(landings).toBeGreaterThan(500);
    expect(dock).toBeGreaterThan(10);
    expect(isles.size).toBe(2);
    expect(bad.slice(0, 12)).toEqual([]);
  });

  it("standing up from the log by the fire", () => {
    // wherever you sat down from, and failing that the nearest clear ground
    const out = wayOut(L.ROAST.x, L.ROAST.z);
    expect(out).not.toBeNull();
    expect(fine(out!.x, out!.z)).toBeNull();
    expect(Math.hypot(out!.x - L.ROAST.x, out!.z - L.ROAST.z)).toBeLessThan(1.6);
  });

  it("the skipping mark, and every other thing you can use", () => {
    expect(fine(L.SKIP.x, L.SKIP.z)).toBeNull();
    for (const s of [...L.SPOTS, ...L.LAKE_SPOTS]) {
      const ok = s.type === "fish" ? reachable(s.x, s.z, s.reach - 0.15, L.onDeck) : reachable(s.x, s.z, s.reach - 0.15);
      expect(ok, s.type).toBe(true);
    }
  });

  it("every wisp and every bottle can still be reached", () => {
    L.WISPS.forEach((w, i) => expect(reachable(w.x, w.z, L.WISP_REACH - 0.2), `wisp ${i}`).toBe(true));
    L.BOTTLES.forEach((b, i) => expect(reachable(b.x, b.z, L.BOTTLE_REACH * 0.8 - 0.3, (x, z) => L.heightAt(x, z) < -SWIM.in), `bottle ${i}`).toBe(true));
  });

  it("leaving the dock: off the beach end on foot, off any other edge with a hop into the lake", () => {
    const D = L.DECK;
    const bad: string[] = [];
    let dives = 0, walked = 0;
    const edges: [number, number, [number, number]][] = [];
    for (let z = D.z0 + 0.3; z <= D.z1; z += 0.45) edges.push([D.x0 + 0.1, z, [-1, 0]], [D.x1 - 0.1, z, [1, 0]]);
    for (let x = D.x0 + 0.1; x <= D.x1; x += 0.4) edges.push([x, D.z1 - 0.1, [0, 1]], [x, D.z0 + 0.3, [0, -1]]);
    for (const [x, z, d] of edges) {
      pos.x = x;
      pos.z = z;
      placeBody(body, x, z);
      let hop: { x: number; z: number; kind: string } | null = null;
      for (let n = 0; n < 60 && !hop; n++) hop = stepBody(body, pos, { wx: d[0], wz: d[1], mag: 1, sprint: false }, 1 / 60, SPEED).hop;
      if (hop) {
        dives++;
        if (hop.kind !== "dive" || L.onDock(hop.x, hop.z)) bad.push(`(${x.toFixed(2)}, ${z.toFixed(2)}): hop ${hop.kind} to the dock`);
        const why = fine(hop.x, hop.z);
        if (why) bad.push(`(${x.toFixed(2)}, ${z.toFixed(2)}) dive to (${hop.x.toFixed(2)}, ${hop.z.toFixed(2)}): ${why}`);
      } else if (L.onDock(pos.x, pos.z)) bad.push(`(${x.toFixed(2)}, ${z.toFixed(2)}) dir ${d}: still on the dock`);
      else {
        walked++;
        const why = fine(pos.x, pos.z);
        if (why) bad.push(`(${x.toFixed(2)}, ${z.toFixed(2)}) walked to (${pos.x.toFixed(2)}, ${pos.z.toFixed(2)}): ${why}`);
      }
    }
    expect(bad).toEqual([]);
    expect(dives).toBeGreaterThan(30);
    expect(walked).toBeGreaterThan(3);
  });

  it("leaving the water: every beach of the island and both islets can be walked up", () => {
    const bad: string[] = [];
    const shores: [string, number, number, number][] = [["the island", L.CENTER.x, L.CENTER.z, 40], ["Castaway Key", L.ISLETS[0].x, L.ISLETS[0].z, 9], ["The Old Stones", L.ISLETS[1].x, L.ISLETS[1].z, 9]];
    for (const [what, cx, cz, far] of shores)
      for (let a = 0; a < 48; a++) {
        const an = (a / 48) * Math.PI * 2, dx = Math.cos(an), dz = Math.sin(an);
        // start afloat, off this stretch of shore
        let r = far;
        while (r > 1 && L.heightAt(cx + dx * r, cz + dz * r) < -0.9) r -= 0.25;
        r += 0.5;
        const sx = cx + dx * r, sz = cz + dz * r;
        if (!roomAt(sx, sz) || L.heightAt(sx, sz) > -SWIM.in || L.onDock(sx, sz)) continue;
        pos.x = sx;
        pos.z = sz;
        placeBody(body, sx, sz);
        expect(body.swimming).toBe(true);
        let lastY = body.footY, lastG = L.groundAt(sx, sz), jump = 0, dry = false;
        for (let n = 0; n < 60 * 14 && !dry; n++) {
          // (always making for the middle, so a rock in the way is slid round)
          const tx = cx - pos.x, tz = cz - pos.z, tl = Math.hypot(tx, tz) || 1;
          stepBody(body, pos, { wx: tx / tl, wz: tz / tl, mag: 1, sprint: false }, 1 / 60, SPEED);
          const g = L.groundAt(pos.x, pos.z);
          jump = Math.max(jump, Math.abs(body.footY - lastY) - Math.abs(g - lastG));
          lastY = body.footY;
          lastG = g;
          dry = !body.wet && L.heightAt(pos.x, pos.z) > 0.05;
        }
        if (!dry) bad.push(`${what} at ${Math.round((an * 180) / Math.PI)} deg: still in the water at (${pos.x.toFixed(1)}, ${pos.z.toFixed(1)})`);
        else if (jump > 0.075) bad.push(`${what} at ${Math.round((an * 180) / Math.PI)} deg: feet jumped ${jump.toFixed(3)}`);
      }
    expect(bad).toEqual([]);
  });
});
