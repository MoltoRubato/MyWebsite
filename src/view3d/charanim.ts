/* ============================================================
   VIEW3D / CHARANIM — the characters' motion, worked out from
   scratch every frame: idle breathing and looking about, a walk
   and a run cycle, springy starts and stops, turning that leans
   into the corner, blinking, a sitting pose, paddling and
   throwing from it, and swimming (treading water and a stroke).

   Pure numbers in, joint angles out (no three.js), so the feel
   can be pinned down by tests. Lengths are in voxels, angles in
   radians. The rig: hips carry torso and legs; the torso carries
   the head and arms.
   ============================================================ */
import type { Dir } from "../core/types";

export type Gait = "idle" | "walk" | "run";

export interface AnimInput {
  dt: number;
  moving: boolean;
  gait: Gait;
  /** Where to face: world yaw, 0 = toward +z, a quarter turn = toward +x. */
  heading: number;
  sit: boolean;
  /**
   * Afloat. The figure's origin is then the water's surface and the pose sinks
   * the body under it: upright and treading water while the gait is idle, laid
   * forward into a stroke for a walk (easy) or a run (strong).
   */
  swim?: boolean;
  /**
   * Paddling from the seat: `stroke` runs 0..1 round one stroke (the blade is
   * in the water from 0.14 to 0.6) and is below 0 while the paddle rests;
   * `side` +1 puts the blade on the figure's -x side, -1 on its +x side.
   */
  paddle?: { stroke: number; side: number } | null;
  /** Skimming a stone with the +x arm: 0 while it is held up ready .. 1 at the end of the throw. */
  throwing?: number | null;
  /**
   * How fast the figure really goes over the ground, in voxels a second. Given,
   * the stride opens up and quickens with it, at the 2D sprite's pace; left out,
   * the stride keeps its own pace.
   */
  speed?: number;
}

export interface Pose {
  /** Facing (eased toward the input heading). */
  yaw: number;
  /** Sideways lean of the whole figure into a turn. */
  bank: number;
  /** Vertical squash (below 1) or stretch (above 1) of the whole figure; width compensates. */
  stretch: number;
  /** Hips: height offset (sitting lowers them, swimming sinks them under the surface), forward shift. */
  hipY: number;
  hipZ: number;
  /** Hips and all they carry tipped forward (+): a swimmer lies along the water. */
  pitch: number;
  /** Torso: lean forward (+), twist, sway to the side, breathing scale. */
  torsoPitch: number;
  torsoYaw: number;
  torsoRoll: number;
  breath: number;
  /** Head, relative to the torso. */
  headPitch: number;
  headYaw: number;
  headRoll: number;
  /** Arms: swing forward (+), lift out to the side (+). Index 0 is the -x side. */
  armSwing: [number, number];
  armOut: [number, number];
  /** Legs: swing forward (+) about the hip, then how far the whole leg is raised and pushed forward. */
  legSwing: [number, number];
  legUp: [number, number];
  legFwd: [number, number];
  /** The walk's share of legSwing and legFwd (the stride, fore and aft; not a seated or swimming pose). */
  strideSwing: [number, number];
  strideFwd: [number, number];
  /** 0 open .. 1 shut. */
  blink: number;
}

export interface AnimState {
  ready: boolean;
  t: number;
  seed: number;
  yaw: number;
  yawVel: number;
  /** The heading asked for last frame (a sharp change of mind gets a little dip). */
  goal: number;
  /** 0 standing .. 1 in full stride. */
  move: number;
  /** 0 walking .. 1 running. */
  run: number;
  sit: number;
  /** 0 on land .. 1 afloat; 0 treading water .. 1 in a stroke; 0 easy .. 1 strong; the stroke clock, in cycles. */
  swim: number;
  stroke: number;
  power: number;
  swimPhase: number;
  /** 0..1 hands on a paddle; which side it is on (-1..1); where the arms are in the stroke (1 reaching, -1 pulled through). */
  hold: number;
  side: number;
  reach: number;
  /** 0..1 a stone in the hand; how far through the throw. */
  aim: number;
  wind: number;
  /** Stride clock, in cycles (one cycle = a left and a right step); the pace it runs at, eased. */
  phase: number;
  pace: number;
  stretch: number;
  stretchVel: number;
  wasMoving: boolean;
  blinkAt: number;
  blink: number;
}

/** Hip-to-sole length of the stubby legs, in voxels. */
export const LEG = 3;
/** Seated, the hip joints rest this far above the seat the figure is placed on: the thickness of a thigh. */
export const SEAT = 1.85;
/** Seated, the legs point this far forward of straight down. */
export const SIT_LEGS = 1.32;
/** Height of the shoulder joints above the soles, and above the hip joints. */
export const SHOULDER = 7.9;
const SPINE = SHOULDER - LEG;
/** Treading water, the surface is this far above the soles: it laps at the shoulders and leaves the chin dry. */
export const WATERLINE = 7.5;

const TAU = Math.PI * 2;
/** The fewest and most stride cycles a second a figure walks at when its ground speed sets the pace. */
export const CADENCE_MIN = 1, CADENCE_MAX = 3.2;
/**
 * The 2D sprite's pace: the player's walk (WALK_SPEED voxels a second) plays its six frames at 9 a second, 1.5
 * cycles; the people's slower walk, at 8, about 1.3. A figure stepping fast enough to keep its feet planted took
 * twice that, and scurried. So it steps at the sprite's pace, and its feet slide a little, as the sprite's do.
 */
const WALK_PACE = 1.5, WALK_SPEED = 65;
/** Share of a stride cycle each foot spends planted (the other foot swings through meanwhile). */
export const DUTY = 0.5;
/**
 * The stride: how far each leg swings either way about the hip (radians) and how far it is slid fore or aft along
 * with its foot as well (voxels): slow, brisk (ground speed), and running. On legs LEG voxels long a swing alone
 * opened the feet barely half as far as the sprite's walk frames do (feet 12 pixels apart at full stride): a
 * shuffle under the coat. Swung further, the legs tip up and the coat hides them. So the step is part swing,
 * part slide, as the sprite draws it: the legs set wide apart under the coat, the trousers showing.
 */
export const OPEN_SWING: [number, number, number] = [0.55, 0.72, 0.8];
export const OPEN_SLIDE: [number, number, number] = [1.7, 2.3, 2.3];
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const approach = (rate: number, dt: number): number => 1 - Math.exp(-rate * dt);
const ease = (t: number): number => {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
};
const lerp2 = (a: [number, number], b: [number, number], t: number): [number, number] => [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];

/**
 * One leg through its stride, `u` 0..1 from the moment its foot is set down ahead of the hip: where the foot is
 * fore and aft (1 ahead .. -1 behind, times the stride) and how high it is picked up (0..1). Planted, the foot goes
 * back under the hip at an even pace, the pace the ground goes by under the figure, so it stays put on the ground
 * (a sinusoid there skates it: too slow at the ends of the step, too fast in the middle); then it is picked up and
 * swung through to the front again, quick and eased.
 */
export function strideAt(u: number): [number, number] {
  u -= Math.floor(u);
  if (u < DUTY) return [1 - (2 * u) / DUTY, 0];
  const s = (u - DUTY) / (1 - DUTY);
  return [-1 + 2 * ease(s), Math.sin(s * Math.PI)];
}

/** Signed shortest way round from angle `a` to angle `b`, in (-pi, pi]. */
export function angleDelta(a: number, b: number): number {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d <= -Math.PI) d += TAU;
  return d;
}

/** World yaw for one of the four room directions ("down" faces the room camera). */
export function dirYaw(dir: Dir): number {
  return dir === "right" ? Math.PI / 2 : dir === "up" ? Math.PI : dir === "left" ? -Math.PI / 2 : 0;
}

export function newAnimState(seed = Math.random() * 1000): AnimState {
  return {
    ready: false, t: 0, seed, yaw: 0, yawVel: 0, goal: 0, move: 0, run: 0, sit: 0,
    swim: 0, stroke: 0, power: 0, swimPhase: 0, hold: 0, side: 1, reach: 0, aim: 0, wind: 0,
    phase: 0, pace: 2.05, stretch: 1, stretchVel: 0, wasMoving: false, blinkAt: 1.5 + (seed % 3), blink: 0,
  };
}

/**
 * Advance the motion by `dt` and return this frame's pose. `noise` is smooth
 * 2D noise in -1..1 (simplex); it drives the idle glances so no two characters
 * move in step.
 */
export function stepAnim(st: AnimState, inp: AnimInput, noise: (x: number, y: number) => number): Pose {
  const dt = clamp(inp.dt, 0, 0.1);
  st.t += dt;
  const swimming = !!inp.swim;
  const sitting = inp.sit && !swimming;
  const moving = inp.moving && !sitting && !swimming;
  const stroking = swimming && inp.gait !== "idle";

  // ---- facing: a critically damped spring, so a turn starts and ends softly ----
  if (!st.ready) {
    st.ready = true;
    st.yaw = st.goal = inp.heading;
    st.wasMoving = moving;
    st.move = moving ? 1 : 0;
    st.sit = sitting ? 1 : 0;
    st.swim = swimming ? 1 : 0;
    st.stroke = stroking ? 1 : 0;
    st.hold = sitting && inp.paddle ? 1 : 0;
    if (inp.paddle) st.side = inp.paddle.side;
  }
  const W = 15; // spring rate: a quarter turn takes about a quarter of a second
  const off = angleDelta(st.yaw, inp.heading);
  const swerve = Math.abs(angleDelta(st.goal, inp.heading));
  st.goal = inp.heading;
  {
    // exact step of a critically damped spring: stable whatever the frame time
    const decay = Math.exp(-W * dt);
    const tmp = (st.yawVel - W * off) * dt;
    st.yawVel = (st.yawVel - W * tmp) * decay;
    st.yaw += off - (off - tmp) * decay;
  }
  if (Math.abs(st.yaw) > 64) st.yaw = angleDelta(0, st.yaw); // keep the number small over a long session

  // ---- gait blend ----
  st.move += ((moving ? 1 : 0) - st.move) * approach(moving ? 9 : 7, dt);
  st.run += ((moving && inp.gait === "run" ? 1 : 0) - st.run) * approach(6, dt);
  st.sit += ((sitting ? 1 : 0) - st.sit) * approach(8, dt);
  st.swim += ((swimming ? 1 : 0) - st.swim) * approach(6.5, dt); // the rate the island's rules float the feet up to the surface at
  if (Math.abs((swimming ? 1 : 0) - st.swim) < 0.004) st.swim = swimming ? 1 : 0;
  st.stroke += ((stroking ? 1 : 0) - st.stroke) * approach(4.5, dt);
  st.power += ((stroking && inp.gait === "run" ? 1 : 0) - st.power) * approach(4, dt);
  const m = st.move, r = st.run, s = st.sit;

  // ---- squash and stretch: a loose spring, kicked on starts, stops and sharp turns ----
  if (moving !== st.wasMoving) {
    st.stretchVel += moving ? -0.9 : -0.7; // dip first; the rebound is the stretch (a pixel or so: more reads as a hop)
    if (moving && st.move < 0.2) st.phase = 0.02; // always step off on the same foot
    st.wasMoving = moving;
  }
  if (swerve > 1.2) st.stretchVel -= 0.6;
  for (let left = dt; left > 1e-6; left -= 1 / 120) {
    const h = Math.min(left, 1 / 120); // small steps: the spring is stiff
    st.stretchVel += (-190 * (st.stretch - 1) - 15 * st.stretchVel) * h;
    st.stretch = clamp(st.stretch + st.stretchVel * h, 0.84, 1.16);
  }

  // ---- stride ----
  let cadence = lerp(WALK_PACE, WALK_PACE * 1.5, r); // cycles a second
  let open = lerp(OPEN_SWING[0], OPEN_SWING[2], r); // how far the legs swing either way, radians
  let slide = lerp(OPEN_SLIDE[0], OPEN_SLIDE[2], r); // and how far each is slid fore or aft as well, voxels
  if (inp.speed !== undefined && moving) {
    // a quicker pace takes longer strides, and quicker steps: about as the sprite's do (its people at half the
    // player's speed step only a little slower, 1.3 cycles to 1.5; running it quickens with the speed)
    const v = Math.max(0, inp.speed), g = ease((v - 12) / 40);
    open = lerp(lerp(OPEN_SWING[0], OPEN_SWING[1], g), OPEN_SWING[2], r);
    slide = lerp(lerp(OPEN_SLIDE[0], OPEN_SLIDE[1], g), OPEN_SLIDE[2], r);
    const pace = WALK_PACE * Math.pow(v / WALK_SPEED, 0.3) * (1 + 0.35 * r);
    st.pace += (clamp(pace, CADENCE_MIN, CADENCE_MAX) - st.pace) * approach(8, dt);
    cadence = st.pace;
  } else st.pace += (cadence - st.pace) * approach(8, dt);
  st.phase = (st.phase + cadence * dt * (0.25 + 0.75 * m)) % 1;
  const a = st.phase * TAU;
  const sw = Math.sin(a), cw = Math.cos(a);
  const reach = open * m;
  // (leg A is set down at a quarter of the cycle, B half a cycle later)
  const [zA, upA] = strideAt(st.phase - 0.25), [zB, upB] = strideAt(st.phase + 0.25);
  const sr = Math.sin(reach), slid = slide * m;
  const legA = Math.asin(clamp(zA * sr, -1, 1)), legB = Math.asin(clamp(zB * sr, -1, 1));
  // the foot coming forward is picked up; the planted one stays down
  const pick = lerp(0.55, 1.15, r) * m;
  const liftA = upA * pick, liftB = upB * pick;
  // (the hips stay level: the figure is drawn with its legs sheared, not turned, so a planted sole stays on the
  // ground without them dropping (charpixel), as a sprite's walk never sinks); a run adds a moment of flight
  const flight = r * m * 0.75 * cw * cw;

  // ---- idle life ----
  const still = (1 - m) * (1 - s * 0.5);
  const breathe = Math.sin(st.t * TAU * 0.29 + st.seed);
  const glanceYaw = noise(st.t * 0.16, st.seed) * 0.26 + noise(st.t * 0.53, st.seed + 9.1) * 0.07;
  const glancePitch = noise(st.t * 0.13, st.seed + 31.7) * 0.07;
  const shift = noise(st.t * 0.09, st.seed + 77.3); // slow weight shift from foot to foot

  // ---- blink ----
  if (st.t >= st.blinkAt) {
    st.blink = 0.001;
    st.blinkAt = st.t + 2.2 + Math.abs(noise(st.t * 3.1, st.seed + 5)) * 3.6;
  }
  let blink = 0;
  if (st.blink > 0) {
    st.blink += dt / 0.16;
    blink = Math.sin(Math.min(1, st.blink) * Math.PI); // shut and open in one smooth beat
    if (st.blink >= 1) st.blink = 0;
  }

  const lean = (0.07 + 0.2 * r) * m;
  const twist = sw * (0.13 + 0.1 * r) * m;
  // (the arms swing as a sprite's do, a pixel or so either way: a big swing drags the hand's pixels off the
  // sleeve and leaves the arm's place on the body showing through)
  const armReach = lerp(0.3, 0.6, r) * m;
  const sway = breathe * 0.035 * still;
  const pose: Pose = {
    yaw: st.yaw,
    // (a small lean: the whole figure tips with it, and a sprite's rows that run downhill read as a fault)
    bank: clamp(-st.yawVel * 0.009, -0.07, 0.07) * (0.35 + 0.65 * m),
    stretch: st.stretch * (1 + (breathe * 0.006 - 0.004) * still),
    hipY: flight - s * (LEG - SEAT),
    hipZ: -s * 0.5,
    pitch: 0,
    torsoPitch: lean - s * 0.12 + glancePitch * 0.3 * still,
    torsoYaw: -twist,
    torsoRoll: shift * 0.03 * still + cw * 0.035 * m,
    breath: 1 + breathe * 0.017 * (1 - m * 0.6),
    headPitch: -lean * 0.65 + glancePitch * still + Math.sin(a * 2 + 0.9) * 0.035 * m + s * 0.05,
    headYaw: twist * 0.6 + glanceYaw * still,
    headRoll: -shift * 0.035 * still - cw * 0.02 * m,
    armSwing: [-sw * armReach + sway + s * 0.5, sw * armReach - sway + s * 0.5],
    armOut: [0.05 + 0.16 * r * m + breathe * 0.02 * still + s * 0.1, 0.05 + 0.16 * r * m + breathe * 0.02 * still + s * 0.1],
    // seated, the stubby legs fold forward at the hip and poke out in front, toes up
    legSwing: [lerp(legA, SIT_LEGS, s), lerp(legB, SIT_LEGS, s)],
    legUp: [liftA * (1 - s), liftB * (1 - s)],
    // (each leg also slides fore and aft with its foot: see OPEN_SLIDE)
    legFwd: [(liftA * 0.35 + zA * slid) * (1 - s), (liftB * 0.35 + zB * slid) * (1 - s)],
    strideSwing: [legA * (1 - s), legB * (1 - s)],
    strideFwd: [zA * slid * (1 - s), zB * slid * (1 - s)],
    blink,
  };

  // ---- hands on a paddle: both arms reach to the blade's side, and the body works the stroke ----
  const pd = sitting ? inp.paddle : null;
  st.hold += ((pd ? 1 : 0) - st.hold) * approach(8, dt);
  if (pd) {
    st.side += (clamp(pd.side, -1, 1) - st.side) * approach(9, dt);
    let reach = 0.1; // at rest the paddle lies across the knees
    if (pd.stroke >= 0.14 && pd.stroke < 0.6) reach = lerp(1, -1, ease((pd.stroke - 0.14) / 0.46)); // the pull
    else if (pd.stroke >= 0) reach = lerp(-1, 1, ease(((pd.stroke < 0.14 ? pd.stroke + 1 : pd.stroke) - 0.6) / 0.54)); // carried forward for the next catch
    st.reach += (reach - st.reach) * approach(16, dt);
  }
  if (st.hold > 0.001) {
    const h = st.hold, k = (st.side + 1) / 2, rc = st.reach;
    const fwd = 1.0 + 0.36 * rc;
    pose.armSwing = lerp2(pose.armSwing, [fwd + 0.1 * k, fwd + 0.1 * (1 - k)], h);
    // the near arm a little out, the far arm across the chest
    pose.armOut = lerp2(pose.armOut, [lerp(-0.42, 0.22, k), lerp(0.22, -0.42, k)], h);
    pose.torsoPitch += (0.07 + 0.13 * rc) * h;
    pose.torsoYaw += -st.side * (0.2 - 0.16 * rc) * h;
    pose.headYaw += st.side * (0.12 - 0.1 * rc) * h; // the eyes stay on the water ahead
  }

  // ---- a stone in the +x hand: held up by the ear, drawn back over the shoulder, whipped through ----
  const th = sitting || swimming ? null : inp.throwing;
  st.aim += ((th != null ? 1 : 0) - st.aim) * approach(th != null ? 11 : 4.5, dt);
  if (th != null) st.wind = clamp(th, 0, 1);
  if (st.aim > 0.001) {
    const k = st.aim, w = st.wind;
    const back = Math.sin(w * Math.PI), through = w * w;
    // (pi is straight up; it follows through low, forward and down, where it is drawn as the sprite's own arm: held
    // out level, it lay across the body as a bar of ink)
    pose.armSwing[1] = lerp(pose.armSwing[1], 2.75 + 0.75 * back - (1.25 + 0.7 * through) * through, k);
    pose.armOut[1] = lerp(pose.armOut[1], 0.1 + 0.2 * back, k);
    pose.armSwing[0] = lerp(pose.armSwing[0], 0.1 + 0.5 * back - 0.5 * through, k); // the other arm balances
    pose.torsoYaw += (0.34 * back - 0.3 * through) * k;
    pose.torsoPitch += (0.05 + 0.16 * through) * k;
    pose.headYaw += (-0.2 * back + 0.14 * through) * k;
    pose.hipY -= 0.22 * (back + through) * k; // a little crouch into it
  }

  // ---- afloat ----
  if (st.swim > 0.001) {
    const g = st.stroke, pw = st.power;
    st.swimPhase = (st.swimPhase + dt * lerp(0.62, lerp(0.92, 1.3, pw), g)) % 1;
    const sa = st.swimPhase * TAU;
    const ss = Math.sin(sa), cs = Math.cos(sa);
    // treading water: upright, the surface at the shoulders, hands sculling out to the sides, an easy kick
    const tread = {
      hipY: -WATERLINE + ss * 0.24,
      pitch: 0.1,
      torsoYaw: cs * 0.05,
      torsoRoll: shift * 0.05,
      headPitch: -0.14 + glancePitch,
      headYaw: glanceYaw,
      armSwing: [0.4 + 0.42 * cs, 0.4 + 0.42 * cs] as [number, number],
      armOut: [1.02 + 0.13 * ss, 1.02 + 0.13 * ss] as [number, number],
      legSwing: [0.34 * Math.sin(sa * 2), -0.34 * Math.sin(sa * 2)] as [number, number],
    };
    // a stroke: laid forward along the water, head up, the arms reaching and pulling in turn, a flutter kick behind
    const tip = lerp(0.98, 1.14, pw);
    const arm = (ph: number): [number, number] => {
      const lift = Math.max(0, -Math.sin(ph)); // above 0 on the way forward: the arm comes round over the water
      return [tip + 0.62 + 1.24 * Math.cos(ph), 0.12 + 1.05 * Math.pow(lift, 0.8)];
    };
    const a0 = arm(sa), a1 = arm(sa + Math.PI);
    const kick = (0.4 + 0.14 * pw) * Math.sin(sa * 2 + 0.6);
    const crawl = {
      // deep enough that the shoulders are just awash while the body lies at `tip`
      hipY: -(LEG + 0.1 + SPINE * Math.cos(tip)) + Math.sin(sa * 2) * 0.1,
      pitch: tip,
      torsoYaw: -ss * 0.12,
      torsoRoll: ss * 0.22,
      headPitch: -tip * 0.94 + Math.sin(sa * 2 + 1) * 0.03,
      headYaw: 0,
      armSwing: [a0[0], a1[0]] as [number, number],
      armOut: [a0[1], a1[1]] as [number, number],
      legSwing: [-0.08 + kick, -0.08 - kick] as [number, number],
    };
    const w = ease(st.swim);
    pose.hipY = lerp(pose.hipY, lerp(tread.hipY, crawl.hipY, g), w);
    pose.hipZ = lerp(pose.hipZ, 0, w);
    pose.pitch = lerp(0, lerp(tread.pitch, crawl.pitch, g), w);
    pose.torsoPitch = lerp(pose.torsoPitch, 0, w);
    pose.torsoYaw = lerp(pose.torsoYaw, lerp(tread.torsoYaw, crawl.torsoYaw, g), w);
    pose.torsoRoll = lerp(pose.torsoRoll, lerp(tread.torsoRoll, crawl.torsoRoll, g), w);
    pose.headPitch = lerp(pose.headPitch, lerp(tread.headPitch, crawl.headPitch, g), w);
    pose.headYaw = lerp(pose.headYaw, lerp(tread.headYaw, crawl.headYaw, g), w);
    pose.headRoll = lerp(pose.headRoll, -lerp(tread.torsoRoll, crawl.torsoRoll, g) * 0.8, w); // the head stays level as the body rolls
    pose.armSwing = lerp2(pose.armSwing, lerp2(tread.armSwing, crawl.armSwing, g), w);
    pose.armOut = lerp2(pose.armOut, lerp2(tread.armOut, crawl.armOut, g), w);
    pose.legSwing = lerp2(pose.legSwing, lerp2(tread.legSwing, crawl.legSwing, g), w);
    pose.legUp = lerp2(pose.legUp, [0, 0], w);
    pose.legFwd = lerp2(pose.legFwd, [0, 0], w);
    pose.strideSwing = lerp2(pose.strideSwing, [0, 0], w);
    pose.strideFwd = lerp2(pose.strideFwd, [0, 0], w);
  }
  return pose;
}
