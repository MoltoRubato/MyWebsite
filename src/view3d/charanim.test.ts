import { describe, it, expect } from "vitest";
import { CADENCE_MAX, CADENCE_MIN, LEG, SEAT, SHOULDER, SIT_LEGS, WATERLINE, angleDelta, dirYaw, newAnimState, stepAnim, type AnimInput, type AnimState, type Pose } from "./charanim";

const still = (): number => 0;
const input = (over: Partial<AnimInput> = {}): AnimInput => ({ dt: 1 / 60, moving: false, gait: "idle", heading: 0, sit: false, ...over });
function run(st: AnimState, seconds: number, over: Partial<AnimInput> = {}, each?: (p: Pose) => void): Pose {
  const inp = input(over);
  let p = stepAnim(st, inp, still);
  for (let t = inp.dt; t < seconds; t += inp.dt) {
    p = stepAnim(st, inp, still);
    each?.(p);
  }
  return p;
}

describe("charanim: angles", () => {
  it("takes the short way round", () => {
    expect(angleDelta(0, Math.PI / 2)).toBeCloseTo(Math.PI / 2);
    expect(angleDelta(3, -3)).toBeCloseTo(2 * Math.PI - 6);
    expect(angleDelta(-3, 3)).toBeCloseTo(6 - 2 * Math.PI);
    expect(Math.abs(angleDelta(0, 7 * Math.PI))).toBeCloseTo(Math.PI);
  });

  it("maps the four room directions to world yaw", () => {
    expect(dirYaw("down")).toBe(0);
    expect(dirYaw("right")).toBeCloseTo(Math.PI / 2);
    expect(dirYaw("left")).toBeCloseTo(-Math.PI / 2);
    expect(Math.abs(dirYaw("up"))).toBeCloseTo(Math.PI);
    // heading = atan2(dx, dz): walking toward +x faces +x
    expect(Math.atan2(1, 0)).toBeCloseTo(dirYaw("right"));
  });
});

describe("charanim: turning", () => {
  it("faces the first heading at once, then eases into every change", () => {
    const st = newAnimState(1);
    expect(stepAnim(st, input({ heading: 2 }), still).yaw).toBeCloseTo(2);
    let prev = 2, biggest = 0, last = 2;
    run(st, 1.2, { heading: 2 - Math.PI / 2 }, (p) => {
      biggest = Math.max(biggest, Math.abs(p.yaw - prev));
      prev = last = p.yaw;
    });
    expect(biggest).toBeLessThan(0.2); // never a snap: a quarter turn is spread over many frames
    expect(last).toBeCloseTo(2 - Math.PI / 2, 3);
  });

  it("does not overshoot a turn", () => {
    const st = newAnimState(1);
    stepAnim(st, input({ heading: 0 }), still);
    let far = 0;
    run(st, 2, { heading: 1 }, (p) => (far = Math.max(far, p.yaw)));
    expect(far).toBeLessThanOrEqual(1 + 1e-6);
  });

  it("goes the short way across the +-pi seam", () => {
    const st = newAnimState(1);
    stepAnim(st, input({ heading: 3 }), still);
    let travelled = 0, prev = 3;
    run(st, 1.5, { heading: -3 }, (p) => {
      travelled += Math.abs(p.yaw - prev);
      prev = p.yaw;
    });
    expect(travelled).toBeCloseTo(2 * Math.PI - 6, 2);
  });

  it("turns the same at any frame rate", () => {
    const after = (fps: number): number => {
      const st = newAnimState(1);
      stepAnim(st, input({ heading: 0, dt: 1 / fps }), still);
      let p = stepAnim(st, input({ heading: 1.5, dt: 1 / fps }), still);
      for (let i = 1; i < fps / 5; i++) p = stepAnim(st, input({ heading: 1.5, dt: 1 / fps }), still); // 0.2 s in all
      return p.yaw;
    };
    expect(after(30)).toBeCloseTo(after(120), 6);
    expect(after(30)).toBeGreaterThan(0.9); // most of the way round in a fifth of a second
    expect(after(30)).toBeLessThan(1.5);
  });

  it("leans into the turn and stands up again", () => {
    const st = newAnimState(1);
    stepAnim(st, input({ moving: true, gait: "walk" }), still);
    let lean = 0;
    const end = run(st, 1.5, { moving: true, gait: "walk", heading: 1.5 }, (p) => (lean = Math.max(lean, Math.abs(p.bank))));
    expect(lean).toBeGreaterThan(0.02);
    expect(lean).toBeLessThanOrEqual(0.16);
    expect(Math.abs(end.bank)).toBeLessThan(0.005);
  });
});

describe("charanim: gaits", () => {
  it("stands almost still when idle", () => {
    const st = newAnimState(2);
    const p = run(st, 3);
    expect(Math.abs(p.legSwing[0])).toBeLessThan(0.01);
    expect(Math.abs(p.hipY)).toBeLessThan(0.01);
    expect(Math.abs(p.stretch - 1)).toBeLessThan(0.02);
    expect(p.breath).toBeGreaterThan(0.97);
    expect(p.breath).toBeLessThan(1.03);
  });

  it("swings opposite legs and opposite arms when walking", () => {
    const st = newAnimState(2);
    let reach = 0, lifted = 0;
    run(st, 2, { moving: true, gait: "walk" }, (p) => {
      // (the legs take turns: while one is planted the other swings through; they are not mirror images)
      expect(Math.sign(p.legSwing[0]) * Math.sign(p.legSwing[1]) <= 0 || Math.min(p.legUp[0], p.legUp[1]) === 0).toBe(true);
      expect(p.armSwing[0]).toBeCloseTo(-p.armSwing[1], 6);
      expect(Math.sign(p.armSwing[0]) * Math.sign(p.legSwing[0])).toBeLessThanOrEqual(0); // arm against its own leg
      expect(Math.min(p.legUp[0], p.legUp[1])).toBeCloseTo(0, 6); // one foot is always down
      expect(p.hipY).toBeLessThanOrEqual(1e-9); // a walk never leaves the ground
      reach = Math.max(reach, p.legSwing[0]);
      lifted = Math.max(lifted, p.legUp[0]);
    });
    expect(reach).toBeGreaterThan(0.5);
    expect(lifted).toBeGreaterThan(0.3);
  });

  it("runs bigger, faster and airborne", () => {
    const stride = (gait: "walk" | "run"): { reach: number; lean: number; air: number; steps: number } => {
      const st = newAnimState(2);
      const o = { reach: 0, lean: 0, air: -9, steps: 0 };
      let prev = 0;
      run(st, 3, { moving: true, gait }, (p) => {
        o.reach = Math.max(o.reach, p.legSwing[0]);
        o.lean = Math.max(o.lean, p.torsoPitch);
        o.air = Math.max(o.air, p.hipY);
        if (prev <= 0 && p.legSwing[0] > 0) o.steps++;
        prev = p.legSwing[0];
      });
      return o;
    };
    const w = stride("walk"), r = stride("run");
    expect(r.reach).toBeGreaterThan(w.reach);
    expect(r.lean).toBeGreaterThan(w.lean);
    expect(r.steps).toBeGreaterThan(w.steps);
    expect(r.air).toBeGreaterThan(0.2);
  });

  it("squashes on a start and a stop, within limits, and settles", () => {
    const st = newAnimState(3);
    run(st, 1);
    let lo = 1, hi = 1;
    const track = (p: Pose): void => {
      lo = Math.min(lo, p.stretch);
      hi = Math.max(hi, p.stretch);
    };
    run(st, 1, { moving: true, gait: "walk" }, track);
    expect(lo).toBeLessThan(0.985); // the dip
    expect(hi).toBeGreaterThan(1.002); // and a small rebound (soft: a start is not a jump)
    lo = hi = 1;
    const end = run(st, 2, {}, track);
    expect(lo).toBeLessThan(0.99);
    expect(lo).toBeGreaterThanOrEqual(0.83);
    expect(hi).toBeLessThanOrEqual(1.17);
    expect(Math.abs(end.stretch - 1)).toBeLessThan(0.012);
    expect(Math.abs(end.legSwing[0])).toBeLessThan(0.02); // the legs come to rest under the body
  });

  it("stays finite through a long stall", () => {
    const st = newAnimState(4);
    run(st, 0.5, { moving: true, gait: "run" });
    const p = stepAnim(st, input({ dt: 5, moving: true, gait: "run", heading: 2 }), still);
    for (const v of [p.yaw, p.bank, p.stretch, p.hipY, p.torsoPitch, p.headYaw, p.legSwing[0], p.armSwing[1]]) expect(Number.isFinite(v)).toBe(true);
    expect(p.stretch).toBeGreaterThan(0.8);
    expect(p.stretch).toBeLessThan(1.2);
  });
});

describe("charanim: sitting and blinking", () => {
  it("lowers the hips onto the seat and puts the legs out in front", () => {
    const st = newAnimState(5);
    const p = run(st, 2, { sit: true, moving: true, gait: "walk" }); // a seated figure does not walk
    expect(p.hipY).toBeCloseTo(-(LEG - SEAT), 2);
    // the legs fold forward at the hip (a joint that turns, so nothing comes apart) and stay on it
    expect(p.legSwing[0]).toBeCloseTo(SIT_LEGS, 2);
    expect(p.legSwing[0]).toBeCloseTo(p.legSwing[1], 6);
    expect(p.legUp[0]).toBeCloseTo(0, 2);
    expect(p.legFwd[0]).toBeCloseTo(0, 2);
    expect(p.pitch).toBe(0);
    expect(p.armSwing[0]).toBeGreaterThan(0.2); // hands rest forward
  });

  it("works a paddle from the seat, on the side the blade is on", () => {
    const st = newAnimState(5);
    const rest = run(st, 1.5, { sit: true, paddle: { stroke: -1, side: 1 } });
    expect(rest.armSwing[0]).toBeGreaterThan(0.8); // both hands out in front, on the shaft
    expect(rest.armSwing[1]).toBeGreaterThan(0.8);
    expect(rest.armOut[0]).toBeGreaterThan(rest.armOut[1]); // blade on -x: that arm out, the other across the chest
    expect(rest.torsoYaw).toBeLessThan(0); // turned toward the blade
    const other = run(newAnimState(5), 1.5, { sit: true, paddle: { stroke: -1, side: -1 } });
    expect(other.armOut[1]).toBeGreaterThan(other.armOut[0]);
    expect(other.torsoYaw).toBeGreaterThan(0);
    // through a stroke the arms reach, then pull back
    const catchP = run(st, 0.4, { sit: true, paddle: { stroke: 0.14, side: 1 } });
    const finish = run(st, 0.4, { sit: true, paddle: { stroke: 0.59, side: 1 } });
    expect(catchP.armSwing[0]).toBeGreaterThan(finish.armSwing[0] + 0.4);
    expect(catchP.torsoPitch).toBeGreaterThan(finish.torsoPitch);
    // changing sides is a sweep, not a snap
    let prev = finish.armOut[0], biggest = 0;
    for (let i = 0; i < 60; i++) {
      const p = stepAnim(st, input({ sit: true, paddle: { stroke: -1, side: -1 } }), still);
      biggest = Math.max(biggest, Math.abs(p.armOut[0] - prev));
      prev = p.armOut[0];
    }
    expect(biggest).toBeLessThan(0.12);
    // hands come off it when the figure stands
    const up = run(st, 2, {});
    expect(up.armSwing[0]).toBeLessThan(0.2);
  });

  it("eases down rather than dropping", () => {
    const st = newAnimState(5);
    let prev = run(st, 0.5).hipY, biggest = 0;
    for (let i = 0; i < 90; i++) {
      const p = stepAnim(st, input({ sit: true }), still);
      biggest = Math.max(biggest, Math.abs(p.hipY - prev));
      prev = p.hipY;
    }
    expect(biggest).toBeLessThan(0.2); // of about a voxel in all
    expect(prev).toBeCloseTo(-(LEG - SEAT), 2);
  });

  it("blinks now and then, briefly", () => {
    const st = newAnimState(6);
    let shut = 0, frames = 0, peak = 0;
    run(st, 20, {}, (p) => {
      frames++;
      if (p.blink > 0.5) shut++;
      peak = Math.max(peak, p.blink);
      expect(p.blink).toBeGreaterThanOrEqual(0);
      expect(p.blink).toBeLessThanOrEqual(1);
    });
    expect(peak).toBeGreaterThan(0.9);
    expect(shut).toBeGreaterThan(5);
    expect(shut / frames).toBeLessThan(0.06); // eyes are open nearly all the time
  });
});

describe("charanim: throwing", () => {
  it("draws the +x arm back, then whips it through", () => {
    const st = newAnimState(8);
    const ready = run(st, 1, { throwing: 0 });
    expect(ready.armSwing[1]).toBeGreaterThan(2.4); // the stone held up by the ear
    expect(ready.armSwing[1]).toBeLessThan(Math.PI);
    expect(ready.armSwing[0]).toBeLessThan(0.5); // the other arm stays down
    const back = run(st, 0.3, { throwing: 0.45 });
    expect(back.armSwing[1]).toBeGreaterThan(Math.PI); // back over the shoulder
    expect(back.torsoYaw).toBeGreaterThan(0.15); // that shoulder goes back with it
    const through = run(st, 0.3, { throwing: 1 });
    expect(through.armSwing[1]).toBeGreaterThan(0.5); // follows through forward and low, toward the lake
    expect(through.armSwing[1]).toBeLessThan(0.95); // (low enough to be drawn as the sprite's arm, not held out level)
    expect(through.torsoYaw).toBeLessThan(0);
    const after = run(st, 2, { throwing: null });
    expect(after.armSwing[1]).toBeLessThan(0.15);
    expect(Math.abs(after.torsoYaw)).toBeLessThan(0.02);
  });
});

describe("charanim: swimming", () => {
  const shoulderY = (p: Pose): number => LEG + p.hipY + (SHOULDER - LEG) * Math.cos(p.pitch);

  it("treads water upright with the surface at the shoulders", () => {
    const st = newAnimState(4);
    let lo = Infinity, hi = -Infinity, armLo = Infinity, armHi = -Infinity;
    run(st, 1.5, { swim: true });
    run(st, 4, { swim: true }, (p) => {
      lo = Math.min(lo, shoulderY(p));
      hi = Math.max(hi, shoulderY(p));
      armLo = Math.min(armLo, p.armSwing[0]);
      armHi = Math.max(armHi, p.armSwing[0]);
      expect(p.pitch).toBeLessThan(0.2); // upright
      expect(p.armOut[0]).toBeGreaterThan(0.8); // arms out on the water
      expect(p.armOut[0]).toBeCloseTo(p.armOut[1], 6); // sculling together
      expect(p.legUp[0]).toBe(0);
    });
    // the origin is the surface: the shoulders bob about it
    expect((lo + hi) / 2).toBeCloseTo(SHOULDER - WATERLINE, 1);
    expect(Math.abs(SHOULDER - WATERLINE)).toBeLessThan(0.6);
    expect(hi - lo).toBeGreaterThan(0.3);
    expect(hi - lo).toBeLessThan(0.8);
    expect(armHi - armLo).toBeGreaterThan(0.6); // the hands scull
  });

  it("lies forward into a stroke, arms in turn, kicking", () => {
    const st = newAnimState(4);
    run(st, 2, { swim: true, gait: "walk" });
    let sum = 0, n = 0, kick = 0, reach = -Infinity, pull = Infinity, over = 0;
    run(st, 4, { swim: true, gait: "walk" }, (p) => {
      expect(p.pitch).toBeGreaterThan(0.9);
      expect(p.pitch).toBeLessThan(1.3);
      expect(p.headPitch).toBeLessThan(-0.7); // the head stays up out of the water
      expect(shoulderY(p)).toBeLessThan(0.1); // shoulders awash
      expect(shoulderY(p)).toBeGreaterThan(-0.6);
      sum += p.armSwing[0] * p.armSwing[1] < 0 || Math.abs(p.armSwing[0] - p.armSwing[1]) > 0.3 ? 1 : 0;
      n++;
      kick = Math.max(kick, Math.abs(p.legSwing[0] - p.legSwing[1]));
      reach = Math.max(reach, p.armSwing[0]);
      pull = Math.min(pull, p.armSwing[0]);
      // an arm on its way forward is lifted out to the side, clear of the water
      if (p.armOut[0] > 0.9) over++;
    });
    expect(sum / n).toBeGreaterThan(0.75); // the arms are apart nearly all the time
    expect(kick).toBeGreaterThan(0.6);
    expect(reach - pull).toBeGreaterThan(2);
    expect(over).toBeGreaterThan(10);
  });

  it("pulls harder and faster for a strong stroke", () => {
    const strokes = (gait: "walk" | "run"): number => {
      const st = newAnimState(4);
      run(st, 2, { swim: true, gait });
      let n = 0, prev = 0;
      run(st, 6, { swim: true, gait }, (p) => {
        const v = p.torsoRoll;
        if (prev <= 0 && v > 0) n++;
        prev = v;
      });
      return n;
    };
    expect(strokes("run")).toBeGreaterThan(strokes("walk"));
  });

  it("eases between the land, treading and the stroke", () => {
    const st = newAnimState(4);
    let prev = run(st, 1, { moving: true, gait: "walk" });
    let dHip = 0, dPitch = 0;
    for (const over of [{ swim: true }, { swim: true, gait: "run" as const }, { swim: true }, {}]) {
      for (let i = 0; i < 90; i++) {
        const p = stepAnim(st, input(over), still);
        dHip = Math.max(dHip, Math.abs(p.hipY - prev.hipY));
        dPitch = Math.max(dPitch, Math.abs(p.pitch - prev.pitch));
        prev = p;
      }
    }
    expect(dHip).toBeLessThan(1); // of about 8 voxels down: it settles at the pace the feet float up, never in one go
    expect(dPitch).toBeLessThan(0.1);
    expect(prev.hipY).toBeGreaterThan(-0.05); // back on the feet
    expect(prev.pitch).toBeCloseTo(0, 2);
  });

  it("does not sit, walk or throw while afloat", () => {
    const st = newAnimState(4);
    const p = run(st, 2, { swim: true, sit: true, moving: true, gait: "idle", throwing: 0.5, paddle: { stroke: 0.3, side: 1 } });
    expect(p.legSwing[0]).toBeLessThan(0.5);
    expect(p.hipY).toBeLessThan(-6);
    expect(p.armOut[1]).toBeGreaterThan(0.8);
  });
});

describe("charanim: stride follows the ground speed", () => {
  const cadence = (speed: number, gait: "walk" | "run" = "walk"): number => {
    const st = newAnimState(5);
    run(st, 3, { moving: true, gait, speed });
    return st.pace;
  };

  it("steps faster when moving faster, within a natural range", () => {
    const slow = cadence(18), npc = cadence(25), player = cadence(51), sprint = cadence(80, "run");
    expect(slow).toBeLessThan(npc);
    expect(npc).toBeLessThan(player);
    for (const c of [slow, npc, player, sprint]) {
      expect(c).toBeGreaterThanOrEqual(CADENCE_MIN);
      expect(c).toBeLessThanOrEqual(CADENCE_MAX);
    }
  });

  it("plants its feet: one stride covers about the ground moved in it", () => {
    for (const v of [24, 40]) {
      const st = newAnimState(6);
      const reach: number[] = [];
      // (where the foot is, fore and aft of the hip: the leg's swing on a leg of about LEG voxels, and its slide)
      run(st, 3, { moving: true, gait: "walk", speed: v }, (p) => reach.push(Math.abs(LEG * Math.sin(p.legSwing[0]) + p.legFwd[0])));
      const open = Math.max(...reach.slice(-120));
      // two steps a cycle, each sweeping a foot from +open to -open
      const perCycle = 4 * open;
      expect(perCycle * st.pace, `at ${v} voxels/s`).toBeGreaterThan(v * 0.6);
      expect(perCycle * st.pace, `at ${v} voxels/s`).toBeLessThan(v * 1.5);
    }
  });

  it("holds the planted foot still on the ground while the body walks over it", () => {
    // the ground under a figure walking at v voxels/s: the planted foot's place on it (hip + LEG sin(leg) + its slide) must not
    // creep while it is down (a sinusoid skated it by several voxels a step)
    for (const v of [25, 51]) {
      const st = newAnimState(7);
      run(st, 2, { moving: true, gait: "walk", speed: v });
      let x = 0, worst = 0, held: number | null = null, which = -1;
      run(st, 1.5, { moving: true, gait: "walk", speed: v }, (p) => {
        x += v / 60;
        if (p.legUp[0] !== 0 && p.legUp[1] !== 0) return;
        const down = p.legUp[0] === 0 ? 0 : 1;
        const at = x + LEG * Math.sin(p.legSwing[down]) + p.legFwd[down];
        if (down !== which || held === null) {
          which = down;
          held = at;
        }
        worst = Math.max(worst, Math.abs(at - held));
      });
      expect(worst, `at ${v} voxels/s`).toBeLessThan(v > 40 ? 0.9 : 0.35);
    }
  });
});
