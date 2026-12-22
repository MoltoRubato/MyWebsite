/* ============================================================
   A walk the player was sent on by a click (autowalk): it ends
   in reach of the thing that was clicked, a click on a door
   takes him through it and a click on the floor beside one does
   not, he follows a figure that wanders off, and a walk that
   cannot go on stops. The real rooms are walked with the game's
   own step (core/move drive).
   ============================================================ */
import { describe, expect, it } from "vitest";
import * as HB from "./hitboxes";
import * as EN from "./entities";
import * as M from "./core/move";
import { AutoWalk, REACH, doorAt, type Step } from "./autowalk";
import type { Pt } from "./core/path";
import type { RoomKey } from "./core/types";

const O = EN.WALK;
const ROOM_KEYS: RoomKey[] = ["lounge", "gym", "game", "music"];
const DT = 1 / 60;

function startOf(room: RoomKey): M.Walker {
  const sp = HB.spawn(room), at = M.settle(HB.solids(room), sp.x, sp.y, O)!;
  return { x: at.x, y: at.y, dir: "down", moving: false, speed: EN.makePlayer().speed };
}
/** Run the walk on order to its end, a frame at a time, as the game does. How it ended, and after how many seconds. */
function run<T>(walk: AutoWalk<T>, solids: (t: number) => readonly M.Box[], p: M.Walker, each?: (t: number) => boolean): { end: Step<T>; t: number } {
  const st = M.newDrive(), push = { vx: 0, vy: 0, mag: 0 };
  for (let f = 0; f < 120 / DT; f++) {
    const s = walk.step(solids(f * DT), p, st.stall, p.speed * DT * 60, DT, push);
    if (s.kind !== "walk") return { end: s, t: f * DT };
    M.drive(solids(f * DT), p, push.vx, push.vy, push.mag, DT, st, O);
    if (each?.(f * DT)) return { end: s, t: f * DT };
  }
  return { end: { kind: "walk" }, t: 120 };
}

describe.each(ROOM_KEYS)("in the %s", (room) => {
  const solids = HB.solids(room), doors = HB.doors(room);
  const built = EN.buildRoom(room);
  const things: { name: string; x: number; y: number }[] = [
    ...built.objs.map((o) => ({ name: o.name, x: o.x, y: o.y })),
    ...built.npcs.map((n) => ({ name: n.name, x: n.x, y: n.y })),
    ...built.pets.map((p) => ({ name: p.name, x: p.x, y: p.y })),
  ];

  it.each(things)("a click on $name walks the player into reach of it", (thing) => {
    const p = startOf(room), walk = new AutoWalk<string>(O);
    expect(walk.goUse(solids, p, { what: thing.name, at: () => thing })).toBe(true);
    const { end } = run(walk, () => solids, p);
    expect(end).toEqual({ kind: "use", what: thing.name });
    expect(Math.hypot(thing.x - p.x, thing.y - p.y)).toBeLessThan(REACH);
    expect(M.freeAt(solids, p.x, p.y, O)).toBe(true);
    expect(walk.on).toBe(false);
  });

  it.each(doors.map((d) => ({ d, to: d.to })))("a click on the door to the $to walks through it", ({ d }) => {
    // on the trigger itself, and on whatever wall there is just past each side of it
    const clicks: Pt[] = [{ x: d.x + d.w / 2, y: d.y + d.h / 2 }];
    for (const [x, y] of [[d.x - 14, d.y + d.h / 2], [d.x + d.w + 14, d.y + d.h / 2], [d.x + d.w / 2, d.y - 14], [d.x + d.w / 2, d.y + d.h + 14]]) if (!M.freeAt(solids, x, y, O)) clicks.push({ x, y });
    expect(clicks.length).toBeGreaterThan(1);
    for (const c of clicks) {
      const p = startOf(room), walk = new AutoWalk<string>(O);
      expect(walk.goTo(solids, doors, p, c.x, c.y)).toBe(true);
      run(walk, () => solids, p, () => M.doorUnder(doors, p.x, p.y, O.feet) === d);
      expect(M.doorUnder(doors, p.x, p.y, O.feet), `click at ${c.x},${c.y}`).toBe(d);
    }
  });

  it("a click on open floor beside a door is a walk to that spot, not through the door", () => {
    for (const d of doors)
      for (const [x, y] of [[d.x - 14, d.y + d.h / 2], [d.x + d.w + 14, d.y + d.h / 2], [d.x + d.w / 2, d.y - 14], [d.x + d.w / 2, d.y + d.h + 14]]) {
        if (!M.freeAt(solids, x, y, O) || M.doorUnder(doors, x, y + O.feet.h / 2, O.feet)) continue;
        expect(doorAt(doors, solids, x, y, O), `floor at ${x},${y}`).toBeNull();
      }
  });
});

describe("a walk on order", () => {
  const solids = HB.solids("lounge");

  it("ends on the spot that was clicked", () => {
    const p = startOf("lounge"), walk = new AutoWalk<string>(O);
    const to = M.settle(solids, 300.5, 330.25, O)!;
    walk.goTo(solids, [], p, to.x, to.y);
    expect(walk.spot).toEqual(to);
    const { end } = run(walk, () => solids, p);
    expect(end).toEqual({ kind: "there", door: null });
    expect(Math.hypot(p.x - to.x, p.y - to.y)).toBeLessThan(1);
  });

  it("a click that only sends him up to someone stops him in reach of them, and uses nothing", () => {
    const p = startOf("lounge"), walk = new AutoWalk<string>(O);
    const figure = M.settle(solids, 380, 240, O)!;
    expect(walk.goUse(solids, p, { what: "Bob", at: () => figure, stand: true })).toBe(true);
    expect(walk.aim).toBe("Bob");
    const { end } = run(walk, () => solids, p);
    expect(end).toEqual({ kind: "there", door: null });
    expect(Math.hypot(figure.x - p.x, figure.y - p.y)).toBeLessThan(REACH);
    expect(walk.on).toBe(false);
  });

  it("follows a figure that walks off while the player is on his way", () => {
    const p = startOf("lounge"), walk = new AutoWalk<string>(O);
    const from = M.settle(solids, 380, 240, O)!, to = M.settle(solids, 620, 380, O)!;
    const figure = { ...from };
    walk.goUse(solids, p, { what: "Bob", at: () => figure });
    // (he crosses the room at a figure's pace as the walk begins)
    const { end } = run(walk, () => solids, p, (t) => {
      const k = Math.min(1, t / 3);
      figure.x = from.x + (to.x - from.x) * k;
      figure.y = from.y + (to.y - from.y) * k;
      return false;
    });
    expect(end).toEqual({ kind: "use", what: "Bob" });
    expect(Math.hypot(figure.x - p.x, figure.y - p.y)).toBeLessThan(REACH);
  });

  it("stops, soon, when the way is shut on him", () => {
    const p = startOf("lounge"), walk = new AutoWalk<string>(O);
    const to = M.settle(solids, 300, 330, O)!;
    walk.goTo(solids, [], p, to.x, to.y);
    // half a second in, he is walled in where he stands
    let pen: M.Box[] | null = null;
    const shut = (t: number): readonly M.Box[] => {
      if (t < 0.5) return solids;
      pen ??= [...solids, { x: p.x - 60, y: p.y - 60, w: 120, h: 52 }, { x: p.x - 60, y: p.y, w: 120, h: 60 }, { x: p.x - 60, y: p.y - 60, w: 52, h: 120 }, { x: p.x + 8, y: p.y - 60, w: 52, h: 120 }];
      return pen;
    };
    const { end, t } = run(walk, shut, p);
    expect(end.kind).toBe("there");
    expect(t).toBeLessThan(2);
    expect(walk.on).toBe(false);
  });

  it("is dropped when it is called off", () => {
    const p = startOf("lounge"), walk = new AutoWalk<string>(O);
    walk.goTo(solids, [], p, 300, 330);
    walk.cancel();
    expect(walk.on).toBe(false);
    expect(run(walk, () => solids, p).end).toEqual({ kind: "idle" });
  });
});
