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
