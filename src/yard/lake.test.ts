import { describe, expect, it } from "vitest";
import * as L from "./layout";
import { BOAT, bladeAt, boatSpeed, makeBoat, stepBoat, type BoatEnv } from "./boat";
import { COURSE_LIMIT, MEDALS, arm, cancel, formatTime, makeCourse, medalFor, stepCourse } from "./course";
import { BOTTLE_NOTES } from "./notes";

const lake: BoatEnv = { free: L.hullFree, edge: L.lakeR, home: { x: L.LAKE.x, z: L.LAKE.z }, aground: L.hullAground, glance: L.buoyShove, dip: (x, z) => L.bladeFree(x, z) };
const open: BoatEnv = { free: () => true, edge: () => 0, home: { x: 0, z: 0 } };
const DT = 1 / 60;
/** The canoe's speed under a steady paddle, tiles a second. */
const PADDLE = 4.6;

/** Paddle toward a point for up to `seconds`; returns true once within `near` tiles. */
function paddleTo(b: ReturnType<typeof makeBoat>, x: number, z: number, env: BoatEnv, seconds: number, near = 1.5): boolean {
  for (let i = 0; i < seconds * 60; i++) {
    const dx = x - b.x, dz = z - b.z, d = Math.hypot(dx, dz);
    if (d < near) return true;
    stepBoat(b, { wx: dx / d, wz: dz / d, mag: 1 }, DT, env);
  }
  return false;
}

describe("the lake", () => {
  it("floats the canoe at its mooring, with room to come about", () => {
    expect(L.hullFree(L.MOORING.x, L.MOORING.z, L.MOORING.heading)).toBe(true);
    for (let a = 0; a < 6.3; a += 0.2) expect(L.hullFree(L.MOORING.x, L.MOORING.z, a), "heading " + a.toFixed(1)).toBe(true);
  });

  it("moors the canoe within a step of both the beach and the dock", () => {
    let beach = 9, dock = 9;
    for (let x = 26; x < 36; x += 0.1)
      for (let z = 39; z < 51; z += 0.1) {
        if (!L.freeAt(x, z)) continue;
        const d = Math.hypot(x - L.MOORING.x, z - L.MOORING.z);
        if (L.onDock(x, z)) dock = Math.min(dock, d);
        else beach = Math.min(beach, d);
      }
    expect(dock).toBeLessThan(2.1);
    expect(beach).toBeLessThan(3.2);
  });

  it("keeps the hull off the land, the dock and the rocks", () => {
    expect(L.hullFree(L.CENTER.x, L.CENTER.z, 0)).toBe(false);
    expect(L.hullFree(28, 46, 0)).toBe(false); // under the dock
    const r = L.LAKE_ROCKS[0];
    expect(L.hullFree(r.x, r.z, 0)).toBe(false);
    expect(L.hullFree(L.WRECK.x, L.WRECK.z, 0)).toBe(false);
    expect(L.hullFree(L.LAKE.x + L.LAKE.rx + 2, L.LAKE.z, 0)).toBe(false); // off the chart
  });

  it("puts every bottle and buoy in open water", () => {
    L.BOTTLES.forEach((b, i) => {
      expect(L.floatsAt(b.x, b.z), "bottle " + i).toBe(true);
      // and short of the current that turns you back at the edge of the chart
      expect(L.lakeR(b.x, b.z), "bottle " + i).toBeLessThan(BOAT.edgeAt);
    });
    L.BUOYS.forEach((b, i) => {
      // a buoy only has to be passed, but the water all round it should be clear
      for (let a = 0; a < 6.3; a += 0.8) expect(L.floatsAt(b.x + Math.cos(a) * 2, b.z + Math.sin(a) * 2), "buoy " + i).toBe(true);
    });
    expect(BOTTLE_NOTES.length).toBe(L.BOTTLES.length);
  });

  it("has dry islets with something to read on each, and a way ashore", () => {
    expect(L.ISLETS.length).toBe(L.LAKE_SPOTS.length);
    L.ISLETS.forEach((it, i) => {
      expect(L.heightAt(it.x, it.z)).toBeGreaterThan(0.5);
      expect(L.isletAt(it.x, it.z)).toBe(i);
      const spot = L.LAKE_SPOTS[i];
      // somewhere to stand within reach of the sign / the stones
      let stand = false;
      for (let a = 0; a < 6.3 && !stand; a += 0.3) stand = L.freeAt(spot.x + Math.cos(a) * spot.reach * 0.8, spot.z + Math.sin(a) * spot.reach * 0.8);
      expect(stand, it.name).toBe(true);
      // and somewhere on its shore to step out of the canoe
      let land = false;
      for (let a = 0; a < 6.3 && !land; a += 0.2) {
        for (let d = it.r * 0.4; d < it.r * 1.3 && !land; d += 0.25) {
          const x = it.x + Math.cos(a) * d, z = it.z + Math.sin(a) * d;
          land = L.hullFree(x, z, a + Math.PI / 2) && L.landingNear(x, z) !== null;
        }
      }
      expect(land, it.name + " landing").toBe(true);
    });
    expect(L.isletAt(L.CENTER.x, L.CENTER.z)).toBe(-1);
  });

  it("finds a landing by the shore and none out in the open", () => {
    const at = L.landingNear(L.MOORING.x, L.MOORING.z);
    expect(at).not.toBeNull();
    expect(L.freeAt(at!.x, at!.z)).toBe(true);
    expect(L.landingNear(40, 66)).toBeNull();
  });

  it("keeps the marker over the way ashore in one place while the canoe goes past", () => {
    // [name, from, to, places it may take]: past the end of the dock it never moves, along a side it changes once
    // (and once more for the beach); round the first islet it moves on now and then
    const isle = L.ISLETS[0];
    const ring = (i: number): [number, number] => [isle.x + Math.cos(i / 80) * (isle.r - 1), isle.z + Math.sin(i / 80) * (isle.r - 1)];
    const line = (a: [number, number], b: [number, number]) => (i: number): [number, number] => [a[0] + ((b[0] - a[0]) * i) / 400, a[1] + ((b[1] - a[1]) * i) / 400];
    const ways: [string, (i: number) => [number, number], number][] = [
      ["the end of the dock", line([22, 52.4], [34, 52.4]), 1],
      ["the east side of the dock", line([31.2, 55], [31.2, 44]), 3],
      ["the west side of the dock", line([24.8, 44], [24.8, 55]), 3],
      ["an islet", ring, 8],
    ];
    for (const [name, at, most] of ways) {
      let held: { x: number; z: number } | null = null, shown = 0, places = 0;
      for (let i = 0; i <= 400; i++) {
        const [x, z] = at(i), [nx, nz] = at(i + 1), d = Math.hypot(nx - x, nz - z);
        const was = held, out = L.landingNear(x, z);
        held = L.wayOutMark(held, out, { x, z, vx: ((nx - x) / d) * PADDLE, vz: ((nz - z) / d) * PADDLE });
        expect(!!held, name).toBe(!!out);
        if (!held) continue;
        shown++;
        expect(L.dryAt(held.x, held.z), name).toBe(true);
        expect(Math.hypot(held.x - x, held.z - z), name).toBeLessThan(5);
        if (!was || was.x !== held.x || was.z !== held.z) places++;
      }
      expect(shown, name).toBeGreaterThan(100);
      expect(places, name).toBeLessThanOrEqual(most);
    }
  });

  it("leaves the main island's props where they were", () => {
    // the islets must not reshuffle the scatter: nothing lands on them or in the lake around them
    for (const p of L.PROPS) expect(L.isletAt(p.x, p.z)).toBe(-1);
  });
});

describe("the canoe", () => {
  it("gets going, holds a sensible top speed, and glides to rest", () => {
    const b = makeBoat(0, 0, 0);
    for (let i = 0; i < 60 * 8; i++) stepBoat(b, { wx: 0, wz: 1, mag: 1 }, DT, open);
    const top = boatSpeed(b);
    expect(top).toBeGreaterThan(5);
    expect(top).toBeLessThan(8.5);
    expect(b.z).toBeGreaterThan(25);
    expect(Math.abs(b.x)).toBeLessThan(0.5);
    for (let i = 0; i < 60 * 1.5; i++) stepBoat(b, null, DT, open);
    expect(boatSpeed(b)).toBeGreaterThan(0.6); // still gliding
    for (let i = 0; i < 60 * 12; i++) stepBoat(b, null, DT, open);
    expect(boatSpeed(b)).toBe(0);
    expect(b.stroke).toBe(-1);
  });

  it("comes round to where the stick points, without spinning on the spot at speed", () => {
    const b = makeBoat(0, 0, 0);
    for (let i = 0; i < 60 * 5; i++) stepBoat(b, { wx: 1, wz: 0, mag: 1 }, DT, open);
    expect(Math.abs(b.heading - Math.PI / 2)).toBeLessThan(0.05);
    expect(b.x).toBeGreaterThan(8);
    // never turns faster than its limit
    const c = makeBoat(0, 0, 0);
    let fastest = 0;
    for (let i = 0; i < 60 * 3; i++) {
      stepBoat(c, { wx: 0, wz: -1, mag: 1 }, DT, open);
      fastest = Math.max(fastest, Math.abs(c.spin));
    }
    expect(fastest).toBeLessThanOrEqual(BOAT.turn + 1e-6);
  });

  it("paddles in strokes, switching sides when going straight", () => {
    const b = makeBoat(0, 0, 0);
    const sides: number[] = [];
    for (let i = 0; i < 60 * 6; i++) {
      const cue = stepBoat(b, { wx: 0, wz: 1, mag: 1 }, DT, open).catch;
      if (cue) sides.push(cue);
    }
    expect(sides.length).toBeGreaterThanOrEqual(6);
    for (let i = 1; i < sides.length; i++) expect(sides[i]).toBe(-sides[i - 1]);
  });

  it("cannot be run up the beach, and bumps when it tries", () => {
    const b = makeBoat(L.MOORING.x + 3, L.MOORING.z + 6, Math.PI);
    let bumped = 0;
    for (let i = 0; i < 60 * 8; i++) {
      const cues = stepBoat(b, { wx: 0, wz: -1, mag: 1 }, DT, lake);
      if (cues.bump) bumped++;
      expect(L.floatsAt(b.x, b.z)).toBe(true);
    }
    expect(bumped).toBeGreaterThan(0);
    expect(L.heightAt(b.x, b.z)).toBeLessThan(0);
  });

  it("leaves the mooring in any direction without sticking", () => {
    for (const [wx, wz] of [[0, 1], [1, 0], [0.7, 0.7], [-0.6, 0.8]]) {
      const b = makeBoat(L.MOORING.x, L.MOORING.z, L.MOORING.heading);
      for (let i = 0; i < 60 * 6; i++) stepBoat(b, { wx, wz, mag: 1 }, DT, lake);
      expect(Math.hypot(b.x - L.MOORING.x, b.z - L.MOORING.z), `${wx},${wz}`).toBeGreaterThan(8);
    }
    // even pointed straight at the dock from the far side of a turn, it works its way clear
    const b = makeBoat(L.MOORING.x, L.MOORING.z, Math.PI);
    expect(paddleTo(b, 20, 56, lake, 20)).toBe(true);
  });

  it("slips round a rock instead of stopping dead against it", () => {
    // dead centre is the worst case: nothing sideways to slide on
    L.LAKE_ROCKS.forEach((r, i) => {
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const from = { x: r.x + dx * 8, z: r.z + dz * 8 }, to = { x: r.x - dx * 8, z: r.z - dz * 8 };
        if (!L.hullFree(from.x, from.z, 0) || !L.floatsAt(to.x, to.z)) continue; // that side is land
        const b = makeBoat(from.x, from.z, Math.atan2(-dx, -dz));
        expect(paddleTo(b, to.x, to.z, lake, 30), `rock ${i} from ${dx},${dz}`).toBe(true);
      }
    });
  });

  it("stops nose-on to a beach, where you can step out, instead of creeping along it", () => {
    for (const it of L.ISLETS) {
      const b = makeBoat(it.x, it.z + it.r + 5, Math.PI);
      for (let i = 0; i < 60 * 6; i++) stepBoat(b, { wx: 0, wz: -1, mag: 1 }, DT, lake);
      const x = b.x, z = b.z;
      for (let i = 0; i < 60 * 4; i++) stepBoat(b, { wx: 0, wz: -1, mag: 1 }, DT, lake);
      expect(Math.hypot(b.x - x, b.z - z), it.name).toBeLessThan(0.4);
      expect(L.landingNear(b.x, b.z), it.name).not.toBeNull();
    }
  });

  it("is carried back in from the edge of the chart", () => {
    const b = makeBoat(L.LAKE.x + L.LAKE.rx * 0.82, L.LAKE.z, Math.PI / 2);
    let strayed = 0;
    for (let i = 0; i < 60 * 25; i++) {
      if (stepBoat(b, { wx: 1, wz: 0, mag: 1 }, DT, lake).strayed) strayed++;
      expect(L.lakeR(b.x, b.z)).toBeLessThan(1);
    }
    expect(strayed).toBe(1);
  });

  it("can be paddled from the mooring to a landing on each islet", () => {
    // out past the dock, round the island where needed, then straight at the islet until there is somewhere to step out
    const routes: Record<string, [number, number][]> = {
      key: [[30, 62], [14, 60]],
      stones: [[30, 62], [62, 48], [73, 26], [70, 13]],
    };
    L.ISLETS.forEach((it, index) => {
      const b = makeBoat(L.MOORING.x, L.MOORING.z, L.MOORING.heading);
      for (const [x, z] of routes[it.key]) expect(paddleTo(b, x, z, lake, 40, 3), `${it.name} via ${x},${z}`).toBe(true);
      let landed = false;
      for (let i = 0; i < 60 * 40 && !landed; i++) {
        const dx = it.x - b.x, dz = it.z - b.z, d = Math.hypot(dx, dz);
        stepBoat(b, { wx: dx / d, wz: dz / d, mag: 1 }, DT, lake);
        const at = L.landingNear(b.x, b.z);
        landed = !!at && L.isletAt(at.x, at.z) === index;
      }
      expect(landed, it.name).toBe(true);
    });
  });
});

describe("the buoy run", () => {
  it("starts on the first stroke, takes the buoys in order and ends at the flag", () => {
    const c = makeCourse();
    expect(stepCourse(c, DT, 0, 0, true, L.BUOYS, L.BUOY_REACH)).toBeNull();
    arm(c);
    expect(stepCourse(c, DT, L.BUOYS[0].x, L.BUOYS[0].z, false, L.BUOYS, L.BUOY_REACH)).toBeNull();
    expect(stepCourse(c, DT, L.BUOYS[0].x, L.BUOYS[0].z, true, L.BUOYS, L.BUOY_REACH)).toEqual({ type: "go" });
    // sitting on the flag does not finish it, and a later buoy out of order does not count
    expect(stepCourse(c, 1, L.BUOYS[0].x, L.BUOYS[0].z, true, L.BUOYS, L.BUOY_REACH)).toBeNull();
    expect(stepCourse(c, 1, L.BUOYS[3].x, L.BUOYS[3].z, true, L.BUOYS, L.BUOY_REACH)).toBeNull();
    for (let i = 1; i < L.BUOYS.length; i++) {
      const cue = stepCourse(c, 1, L.BUOYS[i].x, L.BUOYS[i].z, true, L.BUOYS, L.BUOY_REACH);
      expect(cue).toMatchObject({ type: "buoy", index: i });
    }
    const end = stepCourse(c, 1, L.BUOYS[0].x, L.BUOYS[0].z, true, L.BUOYS, L.BUOY_REACH);
    expect(end).toMatchObject({ type: "finish" });
    expect((end as { time: number }).time).toBeCloseTo(L.BUOYS.length + 2, 5);
    expect(c.phase).toBe("done");
    expect(c.splits.length).toBe(L.BUOYS.length);
  });

  it("times out, and can be called off", () => {
    const c = makeCourse();
    arm(c);
    stepCourse(c, DT, 0, 0, true, L.BUOYS, L.BUOY_REACH);
    let cue = null;
    for (let i = 0; i <= COURSE_LIMIT && !cue; i++) cue = stepCourse(c, 1, -99, -99, true, L.BUOYS, L.BUOY_REACH);
    expect(cue).toEqual({ type: "timeout" });
    expect(c.phase).toBe("idle");
    arm(c);
    cancel(c);
    expect(c.phase).toBe("idle");
  });

  it("keeps every buoy on its mooring: the hull glances off one, never carries it or sails over it", () => {
    // straight at the third buoy along its own row, and a little to either side of it
    for (const off of [0, 0.3, -0.3, 0.6]) {
      const at = L.BUOYS[2];
      const b = makeBoat(at.x - 4, at.z + off, Math.PI / 2);
      let knocks = 0;
      for (let i = 0; i < 60 * 4; i++) {
        const cue = stepBoat(b, { wx: 1, wz: 0, mag: 1 }, DT, lake);
        if (cue.knock >= 0) knocks++;
        expect(L.buoyAgainst(b.x, b.z, b.heading, -0.01), `off ${off}, step ${i}`).toBe(-1);
      }
      expect(knocks, `off ${off}`).toBeGreaterThan(0);
      // slid round it and on past, not held up behind it
      expect(b.x, `off ${off}`).toBeGreaterThan(at.x + 4);
    }
  });

  it("never puts the paddle into a rock: passing close by one, it paddles on the open side", () => {
    // pass each lake rock on both sides, close enough to brush it, from each of four ways
    let inRock = 0, pulls = 0;
    for (const c of L.LAKE_ROCKS) {
      for (const [wx, wz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        for (const off of [-2.4, -2, -1.6, 1.6, 2, 2.4]) {
          const h = Math.atan2(wx, wz), x = c.x - wx * 6 + wz * off, z = c.z - wz * 6 - wx * off;
          if (!L.hullFree(x, z, h)) continue;
          const b = makeBoat(x, z, h);
          for (let i = 0; i < 4 * 60; i++) {
            stepBoat(b, { wx, wz, mag: 1 }, DT, lake);
            if (b.stroke < BOAT.catchAt || b.stroke >= BOAT.exitAt) continue;
            pulls++;
            const p = bladeAt(b, b.side, (b.stroke - BOAT.catchAt) / (BOAT.exitAt - BOAT.catchAt));
            if (!L.bladeFree(p.x, p.z, 0)) inRock++;
          }
        }
      }
    }
    expect(pulls).toBeGreaterThan(1000);
    expect(inRock).toBe(0);
  });

  it("glances off a buoy without a jump: under a texel sideways in any step, met dead on or off to a side", () => {
    for (const off of [0, 0.05, 0.1, 0.3, 0.6]) {
      const at = L.BUOYS[2];
      const b = makeBoat(at.x - 4, at.z + off, Math.PI / 2);
      let pz = b.z, most = 0, swing = 0, was = 0;
      for (let i = 0; i < 60 * 3; i++) {
        stepBoat(b, { wx: 1, wz: 0, mag: 1 }, DT, lake);
        const across = b.z - pz;
        pz = b.z;
        most = Math.max(most, Math.abs(across));
        swing = Math.max(swing, Math.abs(across - was));
        was = across;
      }
      // (a texel is 1/16 tile: the old shove threw a dead-on hull three texels across in one step)
      expect(most, `off ${off}`).toBeLessThan(0.05);
      expect(swing, `off ${off}`).toBeLessThan(0.03);
    }
  });

  it("can be paddled for a medal with the real canoe", () => {
    const b = makeBoat(L.BUOYS[0].x, L.BUOYS[0].z - 2, 0.3);
    const c = makeCourse();
    arm(c);
    let time = -1;
    for (let i = 0; i < 60 * 120 && time < 0; i++) {
      const t = L.BUOYS[c.next], dx = t.x - b.x, dz = t.z - b.z, d = Math.hypot(dx, dz);
      stepBoat(b, { wx: dx / d, wz: dz / d, mag: 1 }, DT, lake);
      const cue = stepCourse(c, DT, b.x, b.z, true, L.BUOYS, L.BUOY_REACH);
      if (cue && cue.type === "finish") time = cue.time;
    }
    // steering straight at each buoy (and glancing off it) is a tidy line: good for gold, with a little in hand
    expect(time).toBeGreaterThan(12);
    expect(time).toBeLessThan(MEDALS.gold);
    expect(medalFor(time)).toBe("gold");
  });

  it("grades and prints times", () => {
    expect(medalFor(MEDALS.gold)).toBe("gold");
    expect(medalFor(MEDALS.gold + 0.1)).toBe("silver");
    expect(medalFor(MEDALS.silver + 0.1)).toBe("bronze");
    expect(medalFor(MEDALS.bronze + 0.1)).toBeNull();
    expect(formatTime(34.56)).toBe("0:34.5");
    expect(formatTime(75.04)).toBe("1:15.0");
    expect(formatTime(0)).toBe("0:00.0");
  });
});
