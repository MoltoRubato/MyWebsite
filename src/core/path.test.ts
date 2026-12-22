/* ============================================================
   The way across a room (core/path): a walker sent to a spot
   gets there, round whatever is in the way, by steps the walk
   itself allows; sent to a place nobody can stand, he ends as
   near to it as he can get; and every door can be walked to.
   The real rooms are walked with the game's own step (core/move
   drive), the way a click on the floor walks the player.
   ============================================================ */
import { describe, expect, it } from "vitest";
import * as HB from "../hitboxes";
import * as EN from "../entities";
import * as M from "./move";
import { findPath, newTrip, roomSpace, steer, type Pt, type Route } from "./path";
import { FRONT_DOOR } from "../world";
import type { RoomKey } from "./types";

const O = EN.WALK;
const ROOM_KEYS: RoomKey[] = ["lounge", "gym", "game", "music"];
const BOUNDS = { w: 960, h: 640 };
const OPTS: M.WalkOpts = { feet: { w: 16, h: 8 }, bounds: BOUNDS };

/** Every px along the route, from where the walker starts: can the feet stand there? */
function standsAllTheWay(solids: readonly M.Box[], from: Pt, route: Route, o: M.WalkOpts): boolean {
  let a = from;
  for (const b of route.pts) {
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y)));
    for (let i = 0; i <= n; i++) if (!M.freeAt(solids, a.x + ((b.x - a.x) * i) / n, a.y + ((b.y - a.y) * i) / n, o)) return false;
    a = b;
  }
  return true;
}
/**
 * Walk the route with the game's own step, as a click does, at `fps` frames a second. Where the walker ends, and
 * whether he ever stood pushing at something.
 */
function walkIt(solids: readonly M.Box[], from: Pt, route: Route, o: M.WalkOpts, onStep?: (x: number, y: number) => boolean, fps = 60): { x: number; y: number; stalled: boolean; arrived: boolean } {
  const p: M.Walker = { x: from.x, y: from.y, dir: "down", moving: false, speed: EN.makePlayer().speed };
  const sp = roomSpace(solids, o), st = M.newDrive(), trip = newTrip(route), push = { vx: 0, vy: 0, mag: 0 }, dt = 1 / fps;
  let stalled = false;
  for (let f = 0; f < 60 * fps; f++) {
    if (!steer(sp, trip, p.x, p.y, p.speed * dt * 60, 0.75, push)) return { x: p.x, y: p.y, stalled, arrived: true };
    M.drive(solids, p, push.vx, push.vy, push.mag, dt, st, o);
    if (st.stall >= M.STALL_AFTER) stalled = true;
    if (onStep?.(p.x, p.y)) return { x: p.x, y: p.y, stalled, arrived: true };
  }
  return { x: p.x, y: p.y, stalled, arrived: false };
}

describe("a way round what is in the way", () => {
  // a wall across the room with one gap in it, far to the right
  const wall: M.Box[] = [{ x: 0, y: 300, w: 800, h: 40 }, { x: 860, y: 300, w: 100, h: 40 }];
  const space = roomSpace(wall, OPTS);
  const from = { x: 100, y: 500 }, to = { x: 101.5, y: 199.25 };

  it("reaches a spot behind an obstacle", () => {
    const route = findPath(space, from, to)!;
    expect(route.exact).toBe(true);
    expect(route.pts[route.pts.length - 1]).toEqual(to);
    // (through the gap: there is no other way)
    expect(route.pts.some((p) => p.x > 800 && p.x < 860)).toBe(true);
    const end = walkIt(wall, from, route, OPTS);
    expect(end.arrived).toBe(true);
    expect(end.stalled).toBe(false);
    expect(Math.hypot(end.x - to.x, end.y - to.y)).toBeLessThan(1);
  });

  it("never crosses a solid", () => {
    const route = findPath(space, from, to)!;
    expect(standsAllTheWay(wall, from, route, OPTS)).toBe(true);
  });

  it("goes straight where nothing is in the way", () => {
    const route = findPath(space, from, { x: 700, y: 560 })!;
    expect(route.pts).toEqual([{ x: 700, y: 560 }]);
  });

  it("ends beside a place nobody can stand on", () => {
    // the middle of the wall: the nearest floor is just under it, on the walker's side
    const route = findPath(space, from, { x: 400, y: 325 })!;
    const end = route.pts[route.pts.length - 1];
    expect(route.exact).toBe(false);
    expect(M.freeAt(wall, end.x, end.y, OPTS)).toBe(true);
    expect(Math.abs(end.x - 400)).toBeLessThanOrEqual(4);
    expect(end.y).toBeGreaterThanOrEqual(348);
    expect(end.y).toBeLessThanOrEqual(352);
  });

  it("ends as near as it can to floor that nothing leads to", () => {
    // a pen with open floor inside and no way in
    const pen: M.Box[] = [{ x: 400, y: 200, w: 200, h: 20 }, { x: 400, y: 380, w: 200, h: 20 }, { x: 400, y: 200, w: 20, h: 200 }, { x: 580, y: 200, w: 20, h: 200 }];
    const inside = { x: 500, y: 300 };
    expect(M.freeAt(pen, inside.x, inside.y, OPTS)).toBe(true);
    const start = { x: 100, y: 300 };
    const route = findPath(roomSpace(pen, OPTS), start, inside)!;
    const end = route.pts[route.pts.length - 1];
    expect(route.exact).toBe(false);
    expect(standsAllTheWay(pen, start, route, OPTS)).toBe(true);
    // outside the pen, against the wall of it that is nearest the spot
    expect(end.x <= 392 || end.x >= 608 || end.y <= 200 || end.y >= 408).toBe(true);
    expect(Math.hypot(end.x - inside.x, end.y - inside.y)).toBeLessThan(115);
  });

  it("leaves a walker who is shut in where he is", () => {
    // solid all round, with room for the feet and no more
    const box: M.Box[] = [{ x: 0, y: 0, w: 960, h: 292 }, { x: 0, y: 300, w: 960, h: 340 }, { x: 0, y: 0, w: 92, h: 640 }, { x: 108, y: 0, w: 852, h: 640 }];
    const here = { x: 100, y: 300 };
    expect(M.freeAt(box, here.x, here.y, OPTS)).toBe(true);
    const route = findPath(roomSpace(box, OPTS), here, { x: 500, y: 500 });
    if (route) expect(walkIt(box, here, route, OPTS)).toMatchObject({ x: here.x, y: here.y, stalled: false });
  });
});

describe.each(ROOM_KEYS)("the %s", (room) => {
  const solids = HB.solids(room);
  const space = roomSpace(solids, O);
  const sp = HB.spawn(room);
  const start = M.settle(solids, sp.x, sp.y, O)!;
  const built = EN.buildRoom(room);
  // everything a visitor might click: each thing to use, each figure, the corners of the room, the walls
  const places: Pt[] = [
    ...built.objs.map((o) => ({ x: o.x, y: o.y })),
    ...built.npcs.map((n) => ({ x: n.x, y: n.y })),
    ...built.pets.map((p) => ({ x: p.x, y: p.y })),
  ];
  for (let y = 40; y < 640; y += 56) for (let x = 40; x < 960; x += 72) places.push({ x: x + 0.5, y: y + 0.25 });

  it("walks to every place by steps the walk allows, and stops there", () => {
    for (const to of places) {
      const route = findPath(space, start, to)!;
      expect(route, `to ${to.x},${to.y}`).not.toBeNull();
      expect(standsAllTheWay(solids, start, route, O), `to ${to.x},${to.y}`).toBe(true);
      const last = route.pts[route.pts.length - 1];
      if (route.exact) expect(last).toEqual(to);
      // (at a smooth frame rate, and at the slowest the loop steps at)
      for (const fps of [60, 20]) {
        const end = walkIt(solids, start, route, O, undefined, fps);
        expect(end.arrived, `to ${to.x},${to.y} at ${fps} fps`).toBe(true);
        expect(end.stalled, `to ${to.x},${to.y} at ${fps} fps`).toBe(false);
        expect(Math.hypot(end.x - last.x, end.y - last.y), `to ${to.x},${to.y} at ${fps} fps`).toBeLessThan(1);
      }
    }
  });

  it("walks back from every place", () => {
    for (const to of places) {
      const there = findPath(space, start, to)!;
      const from = there.pts[there.pts.length - 1];
      const back = findPath(space, from, start)!;
      expect(back.exact, `from ${from.x},${from.y}`).toBe(true);
      expect(standsAllTheWay(solids, from, back, O), `from ${from.x},${from.y}`).toBe(true);
    }
  });

  it("reaches each of its doors", () => {
    for (const d of HB.doors(room)) {
      const to = { x: d.x + d.w / 2, y: d.y + d.h / 2 + O.feet.h / 2 };
      const route = findPath(space, start, to)!;
      const end = walkIt(solids, start, route, O, (x, y) => M.doorUnder([d], x, y, O.feet) === d);
      expect(M.doorUnder([d], end.x, end.y, O.feet), `door to ${d.to}`).toBe(d);
    }
  });
});

describe("the front door", () => {
  it("is reached by a walk down into the doorway", () => {
    const solids = HB.solids("lounge");
    const sp = HB.spawn("lounge");
    const start = M.settle(solids, sp.x, sp.y, O)!;
    const route = findPath(roomSpace(solids, O), start, { x: FRONT_DOOR.x, y: FRONT_DOOR.y + M.DOORWAY_DEPTH + 4 })!;
    const end = walkIt(solids, start, route, O, (x, y) => M.inDoorway(FRONT_DOOR, x, y, O.feet));
    expect(M.inDoorway(FRONT_DOOR, end.x, end.y, O.feet)).toBe(true);
  });
});

describe("a route is quick to find", () => {
  it("takes a few thousandths of a second across the biggest room", () => {
    const solids = HB.solids("gym");
    const space = roomSpace(solids, O);
    const sp = HB.spawn("gym");
    const start = M.settle(solids, sp.x, sp.y, O)!;
    const t0 = performance.now();
    let n = 0;
    for (let y = 60; y < 420; y += 40) for (let x = 150; x < 800; x += 50, n++) findPath(space, start, { x, y });
    // (a wide margin over what it takes, a millisecond or two each: this fails if the search goes wrong, not on a slow machine)
    expect((performance.now() - t0) / n).toBeLessThan(25);
  });
});
