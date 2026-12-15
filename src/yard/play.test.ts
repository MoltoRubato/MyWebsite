import { describe, expect, it } from "vitest";
import { rng } from "./layout";
import { cast } from "./fishing";
import { GRADES, ROAST, flareLevel, gradeFor, startRoast, stepRoast, type Roast, type RoastCue } from "./roast";
import { SKIP, earlyWindow, needleAt, skipLine, startSkip, stepSkip, type Skip, type SkipCue } from "./skip";
import { WALK, gaitOf, makeWalk, openGround, speedOf, stepWalk, turnTo, type Mover, type WalkCue } from "./walk";

const DT = 1 / 60;
const anywhere = openGround;
const SPEED = 4;

describe("walking", () => {
  it("eases up to walking speed and eases back down", () => {
    const w = makeWalk(), pos = { x: 0, z: 0 };
    stepWalk(w, pos, { wx: 1, wz: 0, mag: 1, sprint: false }, DT, anywhere, SPEED);
    expect(speedOf(w)).toBeGreaterThan(0);
    expect(speedOf(w)).toBeLessThan(SPEED * 0.5); // not an instant start
    for (let i = 0; i < 40; i++) stepWalk(w, pos, { wx: 1, wz: 0, mag: 1, sprint: false }, DT, anywhere, SPEED);
    expect(speedOf(w)).toBeCloseTo(SPEED, 1);
    expect(gaitOf(w, SPEED)).toBe("walk");
    stepWalk(w, pos, { wx: 0, wz: 0, mag: 0, sprint: false }, DT, anywhere, SPEED);
    expect(speedOf(w)).toBeGreaterThan(SPEED * 0.6); // nor an instant stop
    for (let i = 0; i < 60; i++) stepWalk(w, pos, { wx: 0, wz: 0, mag: 0, sprint: false }, DT, anywhere, SPEED);
    expect(speedOf(w)).toBe(0);
    expect(gaitOf(w, SPEED)).toBe("idle");
  });

  it("sprints faster, with a dash at the start and footfalls on the way", () => {
    const w = makeWalk(), pos = { x: 0, z: 0 };
    const cues: WalkCue[] = [];
    for (let i = 0; i < 120; i++) cues.push(stepWalk(w, pos, { wx: 0, wz: 1, mag: 1, sprint: true }, DT, anywhere, SPEED));
    expect(speedOf(w)).toBeCloseTo(SPEED * WALK.run, 1);
    expect(gaitOf(w, SPEED)).toBe("run");
    expect(cues[0]).toBe("dash");
    expect(cues.filter((c) => c === "dash").length).toBe(1);
    expect(cues.filter((c) => c === "footfall").length).toBeGreaterThanOrEqual(5);
    // walking kicks up nothing
    const v = makeWalk();
    for (let i = 0; i < 120; i++) expect(stepWalk(v, { x: 0, z: 0 }, { wx: 0, wz: 1, mag: 1, sprint: false }, DT, anywhere, SPEED)).toBeNull();
  });

  it("skids on a hard reversal at a sprint", () => {
    const w = makeWalk(), pos = { x: 0, z: 0 };
    for (let i = 0; i < 60; i++) stepWalk(w, pos, { wx: 1, wz: 0, mag: 1, sprint: true }, DT, anywhere, SPEED);
    expect(stepWalk(w, pos, { wx: -1, wz: 0, mag: 1, sprint: true }, DT, anywhere, SPEED)).toBe("skid");
  });

  it("slides along a wall instead of stopping", () => {
    const w = makeWalk(), pos = { x: 0, z: 0 };
    // a wall at x = 1: the step is taken, then the wall pushes back along its normal
    const wall: Mover = (p, dx, dz) => {
      p.x += dx;
      p.z += dz;
      if (p.x <= 1) return null;
      p.x = 1;
      return { nx: -1, nz: 0 };
    };
    let last = 0, smooth = true;
    for (let i = 0; i < 120; i++) {
      stepWalk(w, pos, { wx: 1, wz: 1, mag: 1, sprint: false }, DT, wall, SPEED);
      if (i > 40 && pos.z - last < SPEED * DT * 0.6) smooth = false;
      last = pos.z;
    }
    expect(pos.x).toBeLessThanOrEqual(1);
    expect(pos.z).toBeGreaterThan(3);
    // (no stick-slip: every step along the wall makes ground)
    expect(smooth).toBe(true);
    // and it does not go on pushing into the wall: the speed that is left runs along it
    expect(Math.abs(w.vx)).toBeLessThan(0.5);
  });

  it("keeps facing the way the stick points while held against a wall", () => {
    const w = makeWalk(), pos = { x: 0, z: 0 };
    const wall: Mover = (p) => {
      p.x = Math.min(p.x, 0);
      return { nx: -1, nz: 0 };
    };
    for (let i = 0; i < 60; i++) stepWalk(w, pos, { wx: 1, wz: 0, mag: 1, sprint: false }, DT, wall, SPEED);
    expect(speedOf(w)).toBeLessThan(0.3);
    expect(turnTo(w.heading, Math.PI / 2)).toBeCloseTo(0, 1);
  });

  it("turns to face the way it goes, the short way round", () => {
    const w = makeWalk(), pos = { x: 0, z: 0 };
    for (let i = 0; i < 40; i++) stepWalk(w, pos, { wx: 1, wz: 0, mag: 1, sprint: false }, DT, anywhere, SPEED);
    expect(turnTo(w.heading, Math.PI / 2)).toBeCloseTo(0, 2);
    expect(turnTo(0.1, Math.PI * 2 - 0.1)).toBeCloseTo(-0.2, 6);
    expect(turnTo(-3, 3)).toBeCloseTo(-(Math.PI * 2 - 6), 6);
  });

  it("goes slower on a half-pushed stick", () => {
    const w = makeWalk(), pos = { x: 0, z: 0 };
    for (let i = 0; i < 60; i++) stepWalk(w, pos, { wx: 1, wz: 0, mag: 0.5, sprint: false }, DT, anywhere, SPEED);
    expect(speedOf(w)).toBeCloseTo(SPEED * 0.5, 1);
  });
});

/** Roast with a policy for the button; returns the finished roast and every cue. */
function roast(seed: number, hold: (r: Roast) => boolean): { r: Roast; cues: RoastCue[] } {
  const rand = rng(seed);
  const r = startRoast(rand);
  const cues: RoastCue[] = [];
  for (let i = 0; i < 60 * 60 && r.phase !== "result"; i++) {
    const cue = stepRoast(r, DT, hold(r), rand);
    if (cue) cues.push(cue);
  }
  return { r, cues };
}

describe("marshmallows", () => {
  it("burns if you never lift it", () => {
    const { r, cues } = roast(1, () => true);
    expect(r.grade).toBe("burnt");
    expect(cues).toContain("ignite");
    expect(cues[cues.length - 1]).toBe("done");
    expect(GRADES.burnt.stars).toBe(0);
  });

  it("comes out golden if you dodge the flares and stop in the gold", () => {
    for (const seed of [2, 3, 4, 5, 6]) {
      const { r, cues } = roast(seed, (q) => q.heat < ROAST.centre - 0.012 && flareLevel(q) === 0);
      expect(["golden", "perfect"], "seed " + seed).toContain(r.grade);
      expect(cues).toContain("warn");
      expect(cues).toContain("flare");
      expect(cues).toContain("sizzle");
    }
  });

  it("does not end the roast while you wait out a flare", () => {
    // lift only for flares, never otherwise: it must carry on to a burn, not stop early as a pale one
    const { r } = roast(7, (q) => flareLevel(q) === 0);
    expect(r.grade).toBe("burnt");
  });

  it("cooks much faster in a flare", () => {
    const calm = roast(8, (q) => q.heat < 0.5 && flareLevel(q) === 0).r;
    const rash = roast(8, (q) => q.heat < 0.5).r;
    expect(rash.heat).toBeGreaterThanOrEqual(calm.heat);
    expect(ROAST.flareBoost).toBeGreaterThan(2);
  });

  it("is pale if you give up early, and nothing if it never met the fire", () => {
    const pale = roast(9, (q) => q.t < 1.5).r;
    expect(["raw", "light"]).toContain(pale.grade);
    const rand = rng(10);
    const r = startRoast(rand);
    for (let i = 0; i < 60 * 5; i++) stepRoast(r, DT, false, rand);
    expect(r.phase).toBe("roast"); // still waiting for you to start
  });

  it("grades the bands in order", () => {
    expect(gradeFor(0)).toBe("raw");
    expect(gradeFor(ROAST.light)).toBe("light");
    expect(gradeFor(ROAST.toasty)).toBe("toasty");
    expect(gradeFor(ROAST.golden)).toBe("golden");
    expect(gradeFor(ROAST.centre)).toBe("perfect");
    expect(gradeFor(ROAST.goldenEnd)).toBe("dark");
    expect(gradeFor(ROAST.burn)).toBe("burnt");
  });
});

/** Throw when the meter is where `aim` likes it, then tap `lead` seconds before each touchdown (null = never tap). */
function skipStone(aim: (needle: number) => boolean, lead: number | null): { s: Skip; cues: NonNullable<SkipCue>[] } {
  const s = startSkip(0, 0, 0, 1);
  const cues: NonNullable<SkipCue>[] = [];
  let tapped = false, hop = -1;
  for (let i = 0; i < 60 * 60 && s.phase !== "result"; i++) {
    let press = false;
    if (s.phase === "aim") press = s.t > 0.2 && aim(s.needle);
    else if (s.phase === "fly" && lead !== null) {
      if (hop !== s.skips) {
        hop = s.skips;
        tapped = false;
      }
      if (!tapped && s.skim <= 0 && s.dur - s.t <= lead) press = tapped = true;
    }
    const cue = stepSkip(s, DT, press);
    if (cue) cues.push(cue);
  }
  return { s, cues };
}
const centre = (n: number): boolean => Math.abs(n - 0.5) < 0.03;
const edge = (n: number): boolean => n < 0.06;

describe("skipping stones", () => {
  it("swings the meter end to end", () => {
    expect(needleAt(0)).toBeCloseTo(0, 6);
    expect(needleAt(SKIP.swing / 2)).toBeCloseTo(1, 6);
    expect(needleAt(SKIP.swing)).toBeCloseTo(0, 6);
  });

  it("skips a couple of times even if you never tap, then sinks", () => {
    const { s, cues } = skipStone(centre, null);
    expect(cues[0]).toEqual({ type: "throw", sweet: true });
    expect(s.skips).toBe(2);
    expect(cues.filter((c) => c.type === "plunk").length).toBe(1);
    expect(cues[cues.length - 1].type).toBe("done");
  });

  it("goes a long way on well-timed taps", () => {
    const perfect = skipStone(centre, 0.02);
    expect(perfect.s.skips).toBeGreaterThanOrEqual(15);
    expect(perfect.s.perfects).toBe(perfect.s.skips);
    const good = skipStone(centre, 0.1);
    expect(good.s.skips).toBeGreaterThanOrEqual(5);
    expect(good.s.skips).toBeLessThan(perfect.s.skips);
    expect(perfect.s.dist).toBeGreaterThan(good.s.dist);
    // every skip is further out than the last
    const xs = perfect.cues.filter((c) => c.type === "skip").map((c) => (c as { z: number }).z);
    for (let i = 1; i < xs.length; i++) expect(xs[i]).toBeGreaterThan(xs[i - 1]);
  });

  it("punishes a bad throw and mashing", () => {
    const weak = skipStone(edge, 0.02);
    expect(weak.cues[0]).toEqual({ type: "throw", sweet: false });
    expect(weak.s.skips).toBeLessThan(skipStone(centre, 0.02).s.skips);
    // tapping far too early counts as a fumble: no better than not tapping
    const early = skipStone(centre, 0.3);
    expect(early.s.skips).toBeLessThanOrEqual(3);
    // hammering the button every frame is a fumble on every hop too
    const s = startSkip(0, 0, 0, 1);
    for (let i = 0; i < 60 * 30 && s.phase !== "result"; i++) stepSkip(s, DT, s.phase === "fly" || (s.phase === "aim" && s.t > 0.2 && centre(s.needle)));
    expect(s.skips).toBeLessThanOrEqual(3);
  });

  it("forgives a tap a hair late", () => {
    const s = startSkip(0, 0, 0, 1);
    let cue: SkipCue = null;
    for (let i = 0; i < 600 && s.phase !== "fly"; i++) stepSkip(s, DT, s.phase === "aim" && s.t > 0.2 && centre(s.needle));
    for (let i = 0; i < 600 && s.skim <= 0; i++) stepSkip(s, DT, false);
    expect(s.skim).toBeGreaterThan(0);
    cue = stepSkip(s, DT, true);
    expect(cue).toMatchObject({ type: "skip", n: 1 });
    expect(earlyWindow(s)).toBeLessThanOrEqual(SKIP.early);
  });

  it("has a line for every result", () => {
    for (const n of [0, 1, 3, 7, 12, 30]) expect(skipLine(n).length).toBeGreaterThan(10);
  });
});

describe("casting from the canoe", () => {
  it("casts south off the dock by default, and to the side it is told", () => {
    const a = cast(28, 46, rng(4));
    expect(a.bobber.z).toBeGreaterThan(46 + 3);
    expect(Math.abs(a.bobber.x - 28)).toBeLessThan(1);
    const b = cast(10, 10, rng(4), 1, 0);
    expect(b.bobber.x).toBeGreaterThan(10 + 3);
    expect(Math.abs(b.bobber.z - 10)).toBeLessThan(1);
  });
});
