/* ============================================================
   A click on the island sends the player there: over the grass, round the house and the trees, through the
   shallows and across open water, the way a stick would take him. These walk the island's real body
   (move.ts) along the routes and say where it ends up.
   ============================================================ */
import { describe, expect, it } from "vitest";
import type { Push } from "../core/path";
import * as L from "./layout";
import { makeBody, roomAt, stepBody } from "./move";
import { IslandWalk, islandSpace, type Spot } from "./route";

/** The player's walking speed out here (tiles a second), as index.ts works it out for the default player. */
const SPEED = 3.4;

/** Walk the order through at `fps` and say where the body stopped and whether it ever stood inside something. */
function follow(from: Spot, to: Spot, fps = 60, run = false): { end: Spot; inside: boolean; seconds: number; started: boolean; ran: boolean } {
  const walk = new IslandWalk(), body = makeBody(from.x, from.z), pos = { x: from.x, z: from.z }, out: Push = { vx: 0, vy: 0, mag: 0 };
  const started = walk.go([], pos, to.x, to.z);
  let inside = false, seconds = 0, ran = false;
  const dt = 1 / fps;
  while (seconds < 120 && walk.step([], pos, SPEED, dt, false, out)) {
    const sprint = run && walk.runs(pos);
    ran ||= sprint;
    stepBody(body, pos, { wx: out.vx, wz: out.vy, mag: out.mag, sprint }, dt, SPEED);
    if (!roomAt(pos.x, pos.z, [], L.BODY * 0.5)) inside = true;
    seconds += dt;
  }
  // (he lets go of the push and comes to rest)
  for (let i = 0; i < fps; i++) stepBody(body, pos, { wx: 0, wz: 0, mag: 0, sprint: false }, dt, SPEED);
  return { end: pos, inside, seconds, started, ran };
}
const apart = (a: Spot, b: Spot): number => Math.hypot(a.x - b.x, a.z - b.z);
/** Just outside the front door, where he comes out. */
const DOORSTEP = { x: L.DOOR.x, z: L.DOOR.z + 1.6 };

describe("a walk ordered on the island", () => {
  it.each([
    ["beside the mailbox", { x: L.MAILBOX.x + 1.2, z: L.MAILBOX.z + 1 }],
    ["by the fire", { x: L.FIRE.x + 2.4, z: L.FIRE.z + 2.2 }],
    ["behind the house", { x: L.DOOR.x, z: L.DOOR.z - 9 }],
    ["at the telescope", { x: L.TELESCOPE.x - 1.2, z: L.TELESCOPE.z + 1.2 }],
    ["at the end of the dock", { x: 28, z: L.DOCK.z1 - 1 }],
  ])("reaches open ground %s from the door, at 60 and at 30 frames a second", (_name, to) => {
    for (const fps of [60, 30]) {
      const r = follow(DOORSTEP, to, fps);
      expect(r.started).toBe(true);
      expect(apart(r.end, to)).toBeLessThan(1);
      expect(r.inside).toBe(false);
    }
  });

  it("goes as near as he can stand to something solid that was clicked, and stops", () => {
    const r = follow(DOORSTEP, { x: L.FIRE.x, z: L.FIRE.z });
    expect(apart(r.end, L.FIRE)).toBeLessThan(2.1); // (in reach of the fire: layout.ts SPOTS)
    expect(r.inside).toBe(false);
    expect(r.seconds).toBeLessThan(40);
  });

  it("wades in and swims to a point out in the lake", () => {
    const shore = { x: 20, z: 36 }, out = { x: 18, z: 44 };
    expect(L.heightAt(out.x, out.z)).toBeLessThan(-0.5);
    const r = follow(shore, out);
    expect(apart(r.end, out)).toBeLessThan(1.2);
  });

  it("runs a long way and walks the last of it: he is there sooner, and stops on the spot as he does at a walk", () => {
    const to = { x: L.TELESCOPE.x - 1.2, z: L.TELESCOPE.z + 1.2 };
    for (const fps of [60, 30]) {
      const walked = follow(DOORSTEP, to, fps), run = follow(DOORSTEP, to, fps, true);
      expect(run.ran).toBe(true);
      expect(run.seconds).toBeLessThan(walked.seconds * 0.8);
      expect(apart(run.end, to)).toBeLessThan(apart(walked.end, to) + 0.15);
      expect(run.inside).toBe(false);
    }
  });

  it("does not break into a run for a few steps", () => {
    const to = { x: DOORSTEP.x, z: DOORSTEP.z + 2.5 };
    const r = follow(DOORSTEP, to, 60, true);
    expect(r.started).toBe(true);
    expect(apart(r.end, to)).toBeLessThan(1);
    expect(r.ran).toBe(false);
  });

  it("always ends: a click far out on the chart does not leave him walking for ever", () => {
    const r = follow(DOORSTEP, { x: L.LAKE.x + L.LAKE.rx - 3, z: L.LAKE.z });
    expect(r.seconds).toBeLessThan(120);
  });

  it("finds a way across the island in a few milliseconds", () => {
    const space = islandSpace([]);
    expect(space.free(DOORSTEP.x, DOORSTEP.z)).toBe(true);
    const walk = new IslandWalk();
    const t0 = performance.now();
    const n = 20;
    for (let i = 0; i < n; i++) walk.go([], DOORSTEP, L.TELESCOPE.x - 1.2 - (i % 3), L.TELESCOPE.z + 1.2);
    // (a wide margin for a busy test machine: it measures about 3 ms)
    expect((performance.now() - t0) / n).toBeLessThan(40);
  });
});
