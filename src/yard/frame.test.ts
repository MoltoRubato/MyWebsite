/* ============================================================
   The island as a view sees it: the rules module (index.ts) run
   frame by frame with a stick, a camera yaw and the action
   button, and read back only through what it hands a view (the
   YardFrame and its events, the hint) and the saved progress.
   Swimming in, treading water, the strong stroke, climbing into
   the canoe or onto the dock from the water, a bottle picked up
   by a swimmer, an islet reached on foot, and the found counts
   the map reads.
   ============================================================ */
import { describe, expect, it, vi } from "vitest";

// (no audio in a test run)
vi.mock("../sfx", () => ({ play: () => {}, preload: () => {}, setMuted: () => {}, isMuted: () => true }));

import type { Player } from "../core/types";
import * as P from "../progress";
import { FISH } from "./fishing";
import * as Y from "./index";
import * as L from "./layout";
import type { YardEvent, YardFrame } from "./types";

const TILE = 32;
const DT = 1 / 60;
const player: Player = { char: "char_Player", x: 0, y: 0, dir: "down", moving: false, frame: 0, animT: 0, speed: 1.7 };
const named: string[] = [];
const host: Y.YardHost = { openPanel: () => {}, announce: (t) => void named.push(t), goInside: () => {} };

const at = (): { x: number; z: number } => ({ x: player.x / TILE, z: player.y / TILE });
function put(x: number, z: number): void {
  player.x = x * TILE;
  player.y = z * TILE;
}
/** Run the rules for `seconds` with the stick pushed toward (x, z) (or let go, for null), the camera at `yaw`. Returns every event and the last frame. */
function run(seconds: number, to: { x: number; z: number } | null, opts: { sprint?: boolean; yaw?: number; until?: () => boolean } = {}): { events: YardEvent[]; f: YardFrame } {
  const yaw = opts.yaw ?? 0;
  const events: YardEvent[] = [];
  let f = Y.frame(player, true);
  for (let t = 0; t < seconds; t += DT) {
    let vx = 0, vy = 0;
    if (to) {
      // the world direction to go, turned into the screen's frame for a camera at `yaw` (the inverse of what step() does)
      const p = at(), dx = to.x - p.x, dz = to.z - p.z, d = Math.hypot(dx, dz) || 1;
      const c = Math.cos(yaw), s = Math.sin(yaw);
      vx = (c * dx - s * dz) / d;
      vy = (s * dx + c * dz) / d;
    }
    Y.step(player, { vx, vy, mag: to ? 1 : 0, sprint: !!opts.sprint, hold: false, yaw, frozen: false }, DT, host);
    f = Y.frame(player, true);
    events.push(...f.events);
    if (opts.until?.()) break;
  }
  return { events, f };
}
const kinds = (ev: YardEvent[]): Set<string> => new Set(ev.map((e) => e.type));

describe("the found counts the map reads", () => {
  it("come from saved progress, before the island is ever entered", () => {
    const t0 = Y.tally();
    expect(t0.wisps[1]).toBe(L.WISPS.length);
    expect(t0.bottles[1]).toBe(L.BOTTLES.length);
    expect(t0.fish[1]).toBe(FISH.length);
    P.flag("wisp_4");
    P.flag(`fish_${FISH[2].key}`);
    const t1 = Y.tally();
    expect(t1.wisps[0]).toBe(t0.wisps[0] + 1);
    expect(t1.fish[0]).toBe(t0.fish[0] + 1);
    expect(t1.bottles[0]).toBe(t0.bottles[0]);
  });
});

describe("swimming, as the view is told about it", () => {
  it("walks off the beach and swims: stance, feet at the surface, a stroke gait, splashes and a wake", () => {
    put(22.5, 40.2);
    run(0.3, null);
    expect(Y.frame(player, true).stance).toBe("stand");
    const { events, f } = run(6, { x: 22.5, z: 70 });
    expect(Y.isSwimming()).toBe(true);
    expect(f.stance).toBe("swim");
    expect(f.gait).toBe("walk");
    expect(f.feet).toBeCloseTo(0, 3);
    expect(f.wet).toBe(1);
    expect(f.pace).toBeGreaterThan(0.4);
    expect(f.pace).toBeLessThan(0.8);
    const k = kinds(events);
    for (const e of ["splash", "ripple", "stroke", "wake"]) expect(k.has(e), e).toBe(true);
    expect(P.hasFlag("swam")).toBe(true);
    // nothing in the water to do out here
    expect(Y.hint(player)).toBeNull();
    expect(f.marker).toBeNull();
  });

  it("treads water when the stick is let go, and strokes harder with sprint held", () => {
    const tread = run(3, null);
    expect(tread.f.stance).toBe("swim");
    expect(tread.f.gait).toBe("idle");
    expect(tread.f.pace).toBe(0);
    expect(kinds(tread.events).has("ripple")).toBe(true);
    expect(kinds(tread.events).has("stroke")).toBe(false);
    const fast = run(2.5, { x: 10, z: 60 }, { sprint: true });
    expect(fast.f.gait).toBe("run");
    expect(fast.f.pace).toBeGreaterThan(0.85);
    const strong = fast.events.filter((e) => e.type === "stroke");
    expect(strong.length).toBeGreaterThan(2);
    expect(strong.every((e) => e.type === "stroke" && e.power === 1)).toBe(true);
  });

  it("goes the way the stick points whatever way the camera faces", () => {
    put(20, 58);
    run(0.5, null);
    const from = at();
    run(2, { x: 20, z: 48 }, { yaw: 2.2 });
    const p = at();
    expect(from.z - p.z).toBeGreaterThan(3);
    expect(Math.abs(p.x - from.x)).toBeLessThan(0.4);
  });

  it("climbs into the canoe from the water", () => {
    const s = Y._state();
    s.boat.x = 26;
    s.boat.z = 60;
    s.boat.heading = 0.7;
    s.boat.vx = s.boat.vz = s.boat.spin = 0;
    put(29, 61.5);
    run(0.3, null);
    run(3, { x: 26, z: 60 }, { until: () => Y.hint(player) === "Climb into the canoe" });
    expect(Y.hint(player)).toBe("Climb into the canoe");
    const f0 = Y.frame(player, true);
    expect(f0.marker).not.toBeNull();
    Y.interact(player, host);
    const { events, f } = run(0.8, null);
    expect(Y.isAboard()).toBe(true);
    expect(Y.isSwimming()).toBe(false);
    expect(f.stance).toBe("row");
    expect(f.wet).toBe(0);
    expect(kinds(events).has("rock")).toBe(true);
  });

  it("gets out onto the dock from the water beside it (and is not offered a cast from down there)", () => {
    const s = Y._state();
    s.aboard = false;
    s.stance = "stand";
    put(L.DOCK.x0 - 2.5, 48.6);
    run(0.3, null);
    expect(Y.isSwimming()).toBe(true);
    run(3, { x: 28, z: 48.6 }, { until: () => Y.hint(player) === "Climb onto the dock" });
    expect(Y.hint(player)).toBe("Climb onto the dock");
    // right under the end of the dock, where a line is cast from above: still only the way out
    put(28, L.DOCK.z1 + 0.9);
    run(0.2, null);
    expect(Y.hint(player)).toBe("Climb onto the dock");
    Y.interact(player, host);
    const { f } = run(0.8, null);
    expect(L.onDeck(at().x, at().z)).toBe(true);
    expect(f.stance).toBe("stand");
    expect(f.feet).toBeCloseTo(L.DOCK.y, 3);
    expect(f.wet).toBe(0);
    // and from the boards the line is there to cast
    expect(Y.hint(player)).toBe("Cast a line");
  });

  it("picks up a bottle by swimming over it, and counts it", () => {
    const i = L.BOTTLES.findIndex((_, k) => !P.hasFlag(`bottle_${k}`));
    const bt = L.BOTTLES[i];
    const before = Y.tally().bottles[0];
    put(bt.x - 4, bt.z);
    run(0.3, null);
    expect(Y.isSwimming()).toBe(true);
    const { events, f } = run(5, { x: bt.x + 3, z: bt.z }, { until: () => P.hasFlag(`bottle_${i}`) });
    expect(events.some((e) => e.type === "bottle" && e.index === i)).toBe(true);
    expect(f.bottles[i]).toBe(true);
    expect(Y.tally().bottles[0]).toBe(before + 1);
  });

  it("swims out to an islet and walks up onto it: that is arriving", () => {
    const I = L.ISLETS[0];
    named.length = 0;
    put(I.x + 11, I.z);
    run(0.3, null);
    expect(Y.isSwimming()).toBe(true);
    const { f } = run(30, { x: I.x, z: I.z }, { sprint: true, until: () => named.length > 0 });
    expect(named).toEqual([I.name]);
    expect(P.hasFlag("islet_0")).toBe(true);
    expect(f.stance).toBe("stand");
    expect(Y.isSwimming()).toBe(false);
    // walking about on it does not say so again
    run(1.5, { x: I.x + 1, z: I.z + 3 });
    expect(named.length).toBe(1);
  });
});

describe("a line cast with a click on the water", () => {
  /** On the boards at the end of the dock, with no line out and no walk on order. */
  function standOnTheDock(): void {
    const s = Y._state();
    s.aboard = false;
    s.fishing = null;
    Y.stopWalk();
    put(28, 48.9);
    run(0.3, null);
    expect(Y.hint(player)).toBe("Cast a line");
  }
  const strayed = (from: { x: number; z: number }): number => Math.hypot(at().x - from.x, at().z - from.z);

  it("drops the line where the water was clicked, and he stays on the boards", () => {
    standOnTheDock();
    const from = at();
    expect(Y.castable(player, 29.5, 53)).toBe(true);
    expect(Y.frame(player, true).fishing).toBeNull(); // (to ask is not to cast)
    expect(Y.castAt(player, 29.5, 53)).toBe(true);
    // (the throw takes 0.7 s, and the line can come back in once it has lain 0.4 s)
    const { f } = run(1.3, null);
    expect(f.fishing?.phase).toBe("wait");
    expect(f.fishing?.bobber).toEqual({ x: 29.5, z: 53 });
    expect(strayed(from)).toBeLessThan(0.05);
    expect(Y.hint(player)).toBe("Reel in");
  });

  it("throws it a rod's length out when the click was at his feet", () => {
    standOnTheDock();
    const from = at();
    expect(Y.castAt(player, from.x + 1.4, from.z)).toBe(true);
    const b = run(1, null).f.fishing!.bobber;
    expect(b.z).toBeCloseTo(from.z, 5);
    expect(b.x - from.x).toBeGreaterThan(2);
    expect(L.heightAt(b.x, b.z)).toBeLessThan(0);
  });

  it("is for the line alone: a walk that was on order is off", () => {
    standOnTheDock();
    const from = at();
    expect(Y.walkTo(player, 28, 43)).not.toBeNull();
    expect(Y.castAt(player, 28, 53)).toBe(true);
    run(1.3, null);
    // the line is reeled back in: he is still where he cast from
    Y.interact(player, host);
    const { f } = run(1.5, null);
    expect(f.fishing).toBeNull();
    expect(strayed(from)).toBeLessThan(0.05);
  });

  it("leaves a click far out, on the boards or on the sand as a way to go", () => {
    standOnTheDock();
    for (const [x, z] of [[28, 60], [28, 46], [22.5, 40.2]]) {
      expect(Y.castable(player, x, z)).toBe(false);
      expect(Y.castAt(player, x, z)).toBe(false);
    }
    expect(Y.frame(player, true).fishing).toBeNull();
    expect(Y.walkTo(player, 28, 60)).not.toBeNull();
    Y.stopWalk();
  });

  it("casts nothing from where no line is on offer", () => {
    standOnTheDock();
    put(28, 44);
    run(0.3, null);
    expect(Y.hint(player)).not.toBe("Cast a line");
    expect(L.heightAt(33, 47)).toBeLessThan(-0.5);
    expect(Y.castable(player, 33, 47)).toBe(false);
    expect(Y.castAt(player, 33, 47)).toBe(false);
    expect(Y.frame(player, true).fishing).toBeNull();
  });

  it("casts from the canoe at rest too, and a point across the lake is still one to paddle for", () => {
    const s = Y._state();
    s.aboard = false;
    s.fishing = null;
    Y.stopWalk();
    s.boat.x = 26;
    s.boat.z = 60;
    s.boat.heading = 0.7;
    s.boat.vx = s.boat.vz = s.boat.spin = 0;
    put(29, 61.5);
    run(0.3, null);
    run(3, { x: 26, z: 60 }, { until: () => Y.hint(player) === "Climb into the canoe" });
    Y.interact(player, host);
    run(1.5, null);
    expect(Y.isAboard()).toBe(true);
    expect(Y.hint(player)).toBe("Cast a line");
    const to = { x: s.boat.x + 3, z: s.boat.z + 2.5 };
    expect(Y.castable(player, s.boat.x, s.boat.z + 14)).toBe(false);
    expect(Y.castAt(player, to.x, to.z)).toBe(true);
    expect(run(1, null).f.fishing?.bobber).toEqual(to);
    s.fishing = null;
  });
});

describe("a click that is only a way to go", () => {
  it("finds nothing to use on the bare boards at the end of the dock, or on the beach where stones are skipped", () => {
    const s = Y._state();
    s.aboard = false;
    const used = Y.things().map((t) => t.spot?.type ?? t.kind);
    expect(used).not.toContain("fish");
    expect(used).not.toContain("skip");
    // (what stands there to be clicked is still there)
    expect(used).toEqual(expect.arrayContaining(["mailbox", "fire", "roast", "canoe"]));
  });

  it("walks him up to the mailbox and leaves it shut: the letter is offered, and is his to open", () => {
    const s = Y._state();
    s.aboard = false;
    s.fishing = null;
    Y.stopWalk();
    const opened = vi.spyOn(host, "openPanel");
    const box = Y.things().find((t) => t.spot?.type === "mailbox")!;
    put(box.x + 0.5, box.z + 4);
    run(0.3, null);
    expect(Y.hint(player)).not.toBe("Send Ryan a letter");
    Y.walkUp(player, box, false);
    run(8, null, { until: () => Y.hint(player) === "Send Ryan a letter" });
    run(1, null);
    expect(Y.hint(player)).toBe("Send Ryan a letter");
    expect(opened).not.toHaveBeenCalled();
    // (sent up to it to use it, he opens it)
    put(box.x + 0.5, box.z + 4);
    run(0.3, null);
    Y.walkUp(player, box);
    run(8, null, { until: () => opened.mock.calls.length > 0 });
    expect(opened).toHaveBeenCalled();
    opened.mockRestore();
  });
});
