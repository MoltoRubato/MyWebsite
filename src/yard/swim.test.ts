/* ============================================================
   Swimming. Walking into the lake wades and then swims; there
   is no wall at the shore. These run the real step code
   (move.ts) on the real island.
   ============================================================ */
import { describe, expect, it } from "vitest";
import * as L from "./layout";
import { BOARD_REACH_WET, CLIMB_REACH, LEAN, SWIM, depthAt, gaitOfBody, hullDist, hullSolid, makeBody, outOfWater, paceOfBody, placeBody, restWet, roomAt, stepBody, wetness, type Body, type BodyCues } from "./move";
import { axisDist } from "./collide";
import { speedOf } from "./walk";

const DT = 1 / 60;
const SPEED = 4.08; // tiles a second, as game.ts has it
/** A stretch of open beach south-west of the dock, and the way out into the lake from it. */
const BEACH = { x: 22.5, z: 40.2 };
const OUT: [number, number] = [0, 1];

interface Log {
  shore: number[];
  float: number[];
  strokes: number;
  rings: number;
  wakes: number;
  wades: number;
  strayed: number;
  hop: BodyCues["hop"];
  /** Biggest change in feet height (beyond the slope of the ground), and in wetness, from one step to the next. */
  jump: number;
  soak: number;
  /** Any step that went backwards against the stick. */
  back: boolean;
}
function go(b: Body, pos: { x: number; z: number }, dir: [number, number] | null, seconds: number, opts: { sprint?: boolean; extra?: L.Solid[]; each?: (cue: BodyCues) => void } = {}): Log {
  const log: Log = { shore: [], float: [], strokes: 0, rings: 0, wakes: 0, wades: 0, strayed: 0, hop: null, jump: 0, soak: 0, back: false };
  const input = { wx: dir ? dir[0] : 0, wz: dir ? dir[1] : 0, mag: dir ? 1 : 0, sprint: !!opts.sprint };
  let y = b.footY, w = wetness(b, pos.x, pos.z), g = L.groundAt(pos.x, pos.z);
  for (let t = 0; t < seconds - 1e-9; t += DT) {
    const x0 = pos.x, z0 = pos.z;
    const cue = stepBody(b, pos, input, DT, SPEED, opts.extra);
    if (cue.shore) log.shore.push(cue.shore);
    if (cue.float) log.float.push(cue.float);
    if (cue.stroke) log.strokes++;
    if (cue.ring) log.rings++;
    if (cue.wake) log.wakes++;
    if (cue.wade) log.wades++;
    if (cue.strayed) log.strayed++;
    if (cue.hop) {
      log.hop = cue.hop;
      break;
    }
    if (dir && (pos.x - x0) * dir[0] + (pos.z - z0) * dir[1] < -1e-6) log.back = true;
    const w1 = wetness(b, pos.x, pos.z);
    // (beyond what the slope of the ground under them accounts for)
    const g1 = L.groundAt(pos.x, pos.z);
    log.jump = Math.max(log.jump, Math.abs(b.footY - y) - Math.abs(g1 - g));
    g = g1;
    log.soak = Math.max(log.soak, Math.abs(w1 - w));
    y = b.footY;
    w = w1;
    opts.each?.(cue);
  }
  return log;
}
function start(x: number, z: number): { b: Body; pos: { x: number; z: number } } {
  const b = makeBody(x, z);
  b.walk.heading = 0;
  return { b, pos: { x, z } };
}
/** Somebody already swimming, well out from the beach. */
function afloat(x = 22.5, z = 52): { b: Body; pos: { x: number; z: number } } {
  const s = start(x, z);
  expect(s.b.swimming).toBe(true);
  return s;
}

describe("into the lake", () => {
  it("starts on dry sand with a clear run to the water", () => {
    expect(L.heightAt(BEACH.x, BEACH.z)).toBeGreaterThan(0.05);
    expect(roomAt(BEACH.x, BEACH.z)).toBe(true);
  });

  it("walks straight in: no wall at the shore, wading and then swimming", () => {
    const { b, pos } = start(BEACH.x, BEACH.z);
    const log = go(b, pos, OUT, 7);
    expect(log.back).toBe(false);
    expect(log.shore).toEqual([1]); // feet in the water, once
    expect(log.float).toEqual([1]); // and off the bottom, once
    expect(b.swimming).toBe(true);
    expect(depthAt(pos.x, pos.z)).toBeGreaterThan(1);
    expect(pos.z).toBeGreaterThan(BEACH.z + 10);
    expect(log.wades).toBeGreaterThan(1); // sloshing steps on the way in
  });

  it("wades slower the deeper it gets, and cannot sprint once it is past the knees", () => {
    const speeds = (sprint: boolean): { shallow: number; deep: number } => {
      const { b, pos } = start(BEACH.x, BEACH.z);
      const at = { shallow: 0, deep: 0 };
      go(b, pos, OUT, 7, {
        sprint,
        each: () => {
          const d = depthAt(pos.x, pos.z);
          if (b.swimming) return;
          if (d > 0.02 && d < 0.05) at.shallow = Math.max(at.shallow, speedOf(b.walk));
          if (d > 0.36) at.deep = Math.max(at.deep, speedOf(b.walk));
        },
      });
      return at;
    };
    const walk = speeds(false), run = speeds(true);
    expect(walk.shallow).toBeGreaterThan(SPEED * 0.9); // ankle deep hardly slows you
    expect(walk.deep).toBeGreaterThan(SPEED * 0.4);
    expect(walk.deep).toBeLessThan(SPEED * 0.75); // waist deep does
    expect(run.shallow).toBeGreaterThan(SPEED * 1.3); // still running through the shallows
    expect(run.deep).toBeLessThan(run.shallow * 0.72); // the lake takes the run out of you
  });

  it("settles into the water without a pop", () => {
    const { b, pos } = start(BEACH.x, BEACH.z);
    const log = go(b, pos, OUT, 7);
    // (the sand here slopes gently: any jump would be the hand-over from walking to swimming)
    expect(log.jump).toBeLessThan(0.03);
    expect(log.soak).toBeLessThan(0.06);
    expect(b.lift).toBe(1);
    expect(b.footY).toBeCloseTo(0, 5); // afloat, `feet` is the water's surface
    expect(wetness(b, pos.x, pos.z)).toBe(1);
  });

  it("is dry on land, wetter the deeper it wades, and all the way in afloat", () => {
    const { b, pos } = start(BEACH.x, BEACH.z);
    expect(wetness(b, pos.x, pos.z)).toBe(0);
    let last = 0, rising = true;
    go(b, pos, OUT, 7, {
      each: () => {
        const w = wetness(b, pos.x, pos.z);
        if (w < last - 1e-9) rising = false;
        last = w;
      },
    });
    expect(rising).toBe(true);
    expect(last).toBe(1);
    expect(restWet(BEACH.x, BEACH.z)).toBe(0);
    expect(restWet(pos.x, pos.z)).toBe(1);
  });
});

describe("swimming", () => {
  it("is slower than walking, and faster with a strong stroke", () => {
    const easy = afloat(), fast = afloat();
    go(easy.b, easy.pos, OUT, 1.5);
    go(fast.b, fast.pos, OUT, 1.5, { sprint: true });
    const z0 = easy.pos.z, z1 = fast.pos.z;
    go(easy.b, easy.pos, OUT, 4);
    go(fast.b, fast.pos, OUT, 4, { sprint: true });
    const vEasy = (easy.pos.z - z0) / 4, vFast = (fast.pos.z - z1) / 4;
    expect(vEasy).toBeGreaterThan(SPEED * 0.5);
    expect(vEasy).toBeLessThan(SPEED * 0.66);
    expect(vFast).toBeGreaterThan(vEasy * 1.4);
    expect(vFast).toBeLessThan(SPEED); // even flat out, slower than a walk on land
    expect(gaitOfBody(easy.b, SPEED)).toBe("walk");
    expect(gaitOfBody(fast.b, SPEED)).toBe("run");
    expect(paceOfBody(fast.b, SPEED)).toBeGreaterThan(paceOfBody(easy.b, SPEED));
  });

  it("pulls a stroke at a time, quicker when it is the strong one, and leaves a wake", () => {
    const easy = afloat(), fast = afloat();
    const a = go(easy.b, easy.pos, OUT, 6), f = go(fast.b, fast.pos, OUT, 6, { sprint: true });
    expect(a.strokes).toBeGreaterThanOrEqual(6);
    expect(a.strokes).toBeLessThanOrEqual(8);
    expect(f.strokes).toBeGreaterThan(a.strokes + 1);
    expect(a.wakes).toBeGreaterThan(20);
    expect(f.wakes).toBeGreaterThan(a.wakes);
    expect(a.rings).toBe(0); // rings are for treading water
    // the speed surges with each pull and glides between
    let lo = 9, hi = 0;
    go(easy.b, easy.pos, OUT, 2, {
      each: () => {
        const s = speedOf(easy.b.walk);
        lo = Math.min(lo, s);
        hi = Math.max(hi, s);
      },
    });
    expect(hi - lo).toBeGreaterThan(SPEED * 0.03);
    expect(lo).toBeGreaterThan(SPEED * 0.4);
  });

  it("treads water when the stick is let go: drifts to a stop, stays afloat, rings now and then", () => {
    const { b, pos } = afloat();
    go(b, pos, OUT, 2);
    const z = pos.z;
    const log = go(b, pos, null, 5);
    expect(pos.z - z).toBeGreaterThan(0.3); // water carries you on a little
    expect(pos.z - z).toBeLessThan(2.5);
    expect(speedOf(b.walk)).toBe(0);
    expect(gaitOfBody(b, SPEED)).toBe("idle");
    expect(b.swimming).toBe(true);
    expect(log.strokes).toBe(0);
    expect(log.rings).toBeGreaterThanOrEqual(2);
    expect(b.footY).toBeCloseTo(0, 5);
  });

  it("turns more slowly than on land", () => {
    const sw = afloat(), wk = start(BEACH.x, BEACH.z - 6);
    go(sw.b, sw.pos, [1, 0], 0.15);
    go(wk.b, wk.pos, [1, 0], 0.15);
    const turned = (b: Body): number => Math.abs(b.walk.heading);
    expect(turned(sw.b)).toBeLessThan(turned(wk.b));
  });

  it("can swim to both islets and walk up onto them", () => {
    for (const [isle, from] of [[0, { x: 22.5, z: 52 }], [1, { x: 50, z: 4 }]] as const) {
      const I = L.ISLETS[isle];
      const { b, pos } = afloat(from.x, from.z);
      let landed = false;
      for (let n = 0; n < 60 * 40 && !landed; n++) {
        const dx = I.x - pos.x, dz = I.z - pos.z, d = Math.hypot(dx, dz) || 1;
        stepBody(b, pos, { wx: dx / d, wz: dz / d, mag: 1, sprint: true }, DT, SPEED);
        landed = !b.wet && L.isletAt(pos.x, pos.z) === isle && L.heightAt(pos.x, pos.z) > L.SHORE;
      }
      expect(landed, I.name).toBe(true);
      expect(b.swimming).toBe(false);
    }
  });

  it("goes round the things standing in the lake rather than through them", () => {
    for (const rock of L.LAKE_ROCKS) {
      const { b, pos } = afloat(rock.x - rock.r - 3, rock.z + 0.3);
      let inside = false;
      go(b, pos, [1, 0], 6, {
        each: () => {
          if (Math.hypot(pos.x - rock.x, pos.z - rock.z) < rock.r * 0.94 + L.BODY - 0.02) inside = true;
        },
      });
      expect(inside).toBe(false);
      expect(pos.x).toBeGreaterThan(rock.x + rock.r); // and got past it
    }
  });
});

describe("out of the lake", () => {
  it("walks up the beach: finds the bottom, stands, and comes out dry", () => {
    const { b, pos } = afloat(BEACH.x, 50);
    const log = go(b, pos, [0, -1], 9);
    expect(log.float).toEqual([-1]);
    expect(log.shore).toEqual([-1]);
    expect(b.swimming).toBe(false);
    expect(b.wet).toBe(false);
    expect(L.heightAt(pos.x, pos.z)).toBeGreaterThan(0.05);
    expect(wetness(b, pos.x, pos.z)).toBe(0);
    expect(b.lift).toBe(0);
    expect(b.footY).toBeCloseTo(L.groundAt(pos.x, pos.z), 5);
    // the feet ease down from the surface to the sand: no pop
    expect(log.jump).toBeLessThan(0.045);
    expect(log.soak).toBeLessThan(0.06);
  });

  it("does not flap between wading and swimming at the depth where they meet", () => {
    // along the beach at just that depth, weaving a little in and out
    const { b, pos } = start(BEACH.x, BEACH.z);
    go(b, pos, OUT, 1.2);
    while (depthAt(pos.x, pos.z) < (SWIM.in + SWIM.out) / 2) go(b, pos, OUT, DT);
    let floats = 0;
    for (let n = 0; n < 240; n++) {
      const log = go(b, pos, [1, Math.sin(n / 9) * 0.05], DT);
      floats += log.float.length;
    }
    expect(floats).toBeLessThanOrEqual(2);
  });

  it("climbs into the canoe from the water, from any side", () => {
    // the canoe adrift in deep water, lying at an angle
    const boat = { x: 26, z: 60, heading: 0.7 };
    const hull = [hullSolid(boat)];
    expect(L.heightAt(boat.x, boat.z)).toBeLessThan(-1);
    for (let a = 0; a < 12; a++) {
      const an = (a / 12) * Math.PI * 2;
      const { b, pos } = afloat(boat.x + Math.cos(an) * 5, boat.z + Math.sin(an) * 5);
      // too far off to reach it yet
      expect(outOfWater(pos.x, pos.z, boat)).toBeNull();
      let near = 9;
      for (let n = 0; n < 60 * 5; n++) {
        const dx = boat.x - pos.x, dz = boat.z - pos.z, d = Math.hypot(dx, dz) || 1;
        stepBody(b, pos, { wx: dx / d, wz: dz / d, mag: 1, sprint: false }, DT, SPEED, hull);
        near = Math.min(near, axisDist(hull[0], pos.x, pos.z));
      }
      // swam up to the hull and was stopped by it (never through it), close enough to haul aboard
      expect(near).toBeGreaterThan(hull[0].r + L.BODY - 0.02);
      expect(hullDist(boat, pos.x, pos.z)).toBeLessThan(BOARD_REACH_WET);
      expect(outOfWater(pos.x, pos.z, boat)).toEqual({ kind: "board" });
      expect(b.swimming).toBe(true);
    }
    // not while it is under way (the caller passes no boat then)
    expect(outOfWater(boat.x + 1, boat.z, null)).toBeNull();
  });

  it("climbs onto the dock from the water beside it", () => {
    const D = L.DOCK;
    for (const side of [-1, 1]) {
      const { b, pos } = afloat(side < 0 ? D.x0 - 3 : D.x1 + 3, 47.5);
      go(b, pos, [-side, 0], 4);
      // the dock is solid from down here
      expect(L.onDock(pos.x, pos.z)).toBe(false);
      expect(side < 0 ? D.x0 - pos.x : pos.x - D.x1).toBeGreaterThan(L.BODY - 0.02);
      const way = outOfWater(pos.x, pos.z, null);
      expect(way?.kind).toBe("climb");
      if (way?.kind !== "climb") continue;
      expect(L.onDeck(way.at.x, way.at.z)).toBe(true);
      expect(Math.hypot(way.at.x - pos.x, way.at.z - pos.z)).toBeLessThan(CLIMB_REACH + L.BODY + 0.01);
      // and standing there, you are on the boards
      placeBody(b, way.at.x, way.at.z);
      expect(b.swimming).toBe(false);
      expect(b.footY).toBe(D.y);
      expect(b.wet).toBe(false);
    }
    // off the end of it too
    const end = afloat(28, D.z1 + 1);
    expect(outOfWater(end.pos.x, end.pos.z, null)?.kind).toBe("climb");
    // and nothing to climb out onto in the middle of the lake
    expect(outOfWater(22.5, 58, null)).toBeNull();
  });

  it("with the canoe moored by the dock, offers whichever is nearer", () => {
    const boat = L.MOORING;
    expect(outOfWater(boat.x + 1.2, boat.z + 1.5, boat)).toEqual({ kind: "board" });
    expect(outOfWater(L.DOCK.x0 - 0.6, 48, boat)?.kind).toBe("climb");
  });

  it("hops off the edge of the dock into the lake when you lean on it squarely", () => {
    const { b, pos } = start(28, 47);
    expect(b.footY).toBe(L.DOCK.y);
    const log = go(b, pos, [1, 0], 2);
    expect(log.hop?.kind).toBe("dive");
    const t = log.hop!;
    expect(L.onDock(t.x, t.z)).toBe(false);
    expect(L.heightAt(t.x, t.z)).toBeLessThan(-SWIM.in);
    expect(roomAt(t.x, t.z)).toBe(true);
    placeBody(b, t.x, t.z);
    expect(b.swimming).toBe(true);
    // but not just by walking along the edge at an angle
    const along = start(28, 44);
    const slide = go(along.b, along.pos, [0.6, 0.8], 1.2);
    expect(slide.hop).toBeNull();
    expect(L.onDeck(along.pos.x, along.pos.z)).toBe(true);
    expect(along.pos.z).toBeGreaterThan(46.5);
    // and it takes a moment of leaning: a brush against the edge is not a jump
    const brush = start(L.DECK.x1 - 0.05, 47);
    expect(go(brush.b, brush.pos, [1, 0], LEAN * 0.6).hop).toBeNull();
  });
});

describe("the edge of the chart", () => {
  it("turns a swimmer back with a current, not a wall", () => {
    for (let a = 0; a < 8; a++) {
      const an = (a / 8) * Math.PI * 2 + 0.45, ux = Math.cos(an), uz = Math.sin(an);
      // out near the line, in open water
      const { b, pos } = afloat(L.LAKE.x + ux * L.LAKE.rx * 0.86, L.LAKE.z + uz * L.LAKE.rz * 0.86);
      const out: [number, number] = [ux * L.LAKE.rx, uz * L.LAKE.rz];
      let worst = 0, speedAtLine = 0;
      const log = go(b, pos, out, 25, {
        sprint: true,
        each: () => {
          const e = L.lakeR(pos.x, pos.z);
          worst = Math.max(worst, e);
          if (e > SWIM.edgeAt && !speedAtLine) speedAtLine = speedOf(b.walk);
        },
      });
      expect(log.strayed, `angle ${a}`).toBe(1); // said once, not every frame
      expect(worst).toBeLessThan(0.99);
      expect(worst).toBeGreaterThan(SWIM.edgeAt); // you do get past the line: it gives
      expect(speedAtLine).toBeGreaterThan(SPEED * 0.5); // and it does not stop you dead
      // let go, and it carries you back inside
      go(b, pos, null, 12);
      expect(L.lakeR(pos.x, pos.z)).toBeLessThan(SWIM.edgeAt + 0.012);
      // swim back in, then out again: it says so again
      go(b, pos, [-out[0], -out[1]], 6, { sprint: true });
      expect(L.lakeR(pos.x, pos.z)).toBeLessThan(SWIM.edgeAt - 0.02);
      expect(go(b, pos, out, 25, { sprint: true }).strayed).toBe(1);
    }
  });

  it("is the same line the canoe turns at, and every bottle is inside it", () => {
    for (const bt of L.BOTTLES) expect(L.lakeR(bt.x, bt.z)).toBeLessThan(SWIM.edgeAt);
    for (const I of L.ISLETS) expect(L.lakeR(I.x, I.z)).toBeLessThan(SWIM.edgeAt);
  });
});

describe("the low fence", () => {
  it("is vaulted by leaning on it squarely, and slid along otherwise", () => {
    // the garden's back fence, from behind it: over onto the path along the house, or along it to the house
    const z = L.PLOT.z0, x = (L.MUSIC_WING.x1 + L.BEDS[0].x0) / 2 + 0.07;
    const { b, pos } = start(x, z - 1.5);
    const log = go(b, pos, [0, 1], 2);
    expect(log.hop?.kind).toBe("vault");
    expect(log.hop!.z).toBeGreaterThan(z + L.BODY);
    expect(roomAt(log.hop!.x, log.hop!.z)).toBe(true);
    const x1 = L.PLOT.x1 - 0.6;
    const side = start(x1, z - 1.5);
    const slid = go(side.b, side.pos, [-0.75, 0.66], 1.5);
    expect(slid.hop).toBeNull();
    expect(side.pos.z).toBeLessThan(z - L.BODY);
    expect(side.pos.x).toBeLessThan(x1 - 2);
  });
});
