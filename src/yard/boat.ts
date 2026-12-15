/* ============================================================
   YARD / BOAT — the canoe. Kinematic handling, no rigid bodies:
   paddle strokes push it along its heading, the water drags it
   (a lot sideways, a little forwards, so it glides and carves),
   and it turns toward wherever the stick points. Land stops it
   with a soft bump. Pure; the caller plays the cues.
   Units are tiles, seconds and radians.
   ============================================================ */
import { turnTo } from "./walk";

export interface Boat {
  x: number;
  z: number;
  /** 0 points south (+z); a quarter turn points east (+x). */
  heading: number;
  vx: number;
  vz: number;
  /** Turn rate, radians per second. */
  spin: number;
  /** 0..1 how hard the paddler is working (eased). */
  effort: number;
  /** Position in the current paddle stroke, 0..1; -1 while resting. */
  stroke: number;
  /** Which side the paddle is on: 1 = the boat's right, -1 = left. (Positive spin turns left.) */
  side: 1 | -1;
  strokes: number;
  /** Seconds until another bump may be reported. */
  bumpWait: number;
  /** Past the edge of the chart, being carried back. */
  astray: boolean;
  /** Slipping round something dead ahead: 1 = to the boat's right, -1 = left, 0 = not. */
  slip: -1 | 0 | 1;
  slipT: number;
  /** Easing across off a buoy it is coming up on: how fast (tiles/s) and which way (1 = the boat's right). */
  veer: number;
  veerSide: number;
}

export interface BoatInput {
  /** World-space direction to head in; zero = rest the paddle. */
  wx: number;
  wz: number;
  mag: number;
}

export interface BoatEnv {
  /** TRUE if the whole hull fits here. */
  free(x: number, z: number, heading: number): boolean;
  /** 0 mid-lake .. 1 at the edge of the chart. */
  edge(x: number, z: number): number;
  /** Middle of the lake: the way back when you stray. */
  home: { x: number; z: number };
  /** TRUE if it is the bottom that stops the hull here (a beach). Left out, nothing counts as a beach. */
  aground?(x: number, z: number, heading: number): boolean;
  /**
   * Something small and moored the hull glances off (a buoy): the shift across the keel (toward the canoe's
   * right, + = right) that clears it and which one it is, or null. `lean` is the side to go if it is dead ahead;
   * `pad` grows the hull by that much (tiles).
   */
  glance?(x: number, z: number, heading: number, lean: number, pad?: number): { across: number; index: number } | null;
  /** TRUE if the paddle's blade can go in at (x, z) (not into a rock or the dock). Left out, it can anywhere. */
  dip?(x: number, z: number): boolean;
}

export interface BoatCues {
  /** The blade bit the water: 0 = no, otherwise the side (1 right, -1 left). */
  catch: 0 | 1 | -1;
  /** 0..1 strength of a bump against something solid this step. */
  bump: number;
  /** TRUE on the step the canoe first strays to the edge of the chart. */
  strayed: boolean;
  /** The hull glanced off something moored this step (env.glance's index), or -1; and how hard (0..1). */
  knock: number;
  knockPower: number;
}

export const BOAT = {
  /** Seconds per paddle stroke. */
  strokeTime: 0.86,
  /** Part of the stroke where the blade is in the water. */
  catchAt: 0.14,
  exitAt: 0.6,
  /** Push while the blade pulls, tiles/s^2 at full effort. */
  thrust: 4.9,
  /** Water resistance (1/s): along the keel, and across it. */
  dragAlong: 0.75,
  dragAcross: 3.6,
  /** Fastest turn, rad/s. */
  turn: 1.75,
  /** Where the chart starts pushing back (as lakeR). */
  edgeAt: 0.9,
};

/**
 * Glancing off a buoy. Thrown clear in one step, a hull meeting one dead on jumped three texels sideways; so the
 * hull is looked ahead along its way (`look` s) and eases across before it gets there, the slide gathering pace
 * (`grip`, 1/s) up to `ease` tiles/s and slowing as the last of it is made up (`settle`, 1/s); coming on too fast
 * for that, the way toward it is checked (`brake`, 1/s). Touching, it is never pushed across more than `slide`
 * tiles/s: past that it is held back along its way instead. Within `touch` tiles counts as touching (a knock).
 */
export const GLANCE = { look: 0.3, ease: 2.4, grip: 12, settle: 8, brake: 1, slide: 3, touch: 0.03 };

export function makeBoat(x: number, z: number, heading: number): Boat {
  return { x, z, heading, vx: 0, vz: 0, spin: 0, effort: 0, stroke: -1, side: 1, strokes: 0, bumpWait: 0, astray: false, slip: 0, slipT: 0, veer: 0, veerSide: 1 };
}

export function boatSpeed(b: Boat): number {
  return Math.hypot(b.vx, b.vz);
}

/**
 * The turn is blocked by something at one end of the hull: ease the whole canoe
 * off it (backing away first, then sideways) so it can keep coming round
 * instead of sticking. Returns false if there is no room anywhere.
 */
function shoulderOff(b: Boat, heading: number, dt: number, env: BoatEnv): boolean {
  const fx = Math.sin(heading), fz = Math.cos(heading);
  const d = 1.6 * dt;
  for (const [a, s] of [[-1, 0], [1, 0], [0, 1], [0, -1], [-0.7, 0.7], [-0.7, -0.7], [0.7, 0.7], [0.7, -0.7]]) {
    const x = b.x + (fx * a + fz * s) * d, z = b.z + (fz * a - fx * s) * d;
    if (!env.free(x, z, heading)) continue;
    b.x = x;
    b.z = z;
    b.heading = heading;
    return true;
  }
  return false;
}

/**
 * Brought up short by something dead ahead: is there open water just to one
 * side of it (a rock, the end of the dock), or is it a shore? Returns the side
 * to slip round on (1 = the boat's right, -1 = left; the way the bow is already
 * swinging if either would do), or 0 for a shore.
 */
function wayRound(b: Boat, env: BoatEnv): -1 | 0 | 1 {
  const fx = Math.sin(b.heading), fz = Math.cos(b.heading);
  // a beach, however small the island behind it, is somewhere to stop
  if (env.aground && (env.aground(b.x + fx * 0.25, b.z + fz * 0.25, b.heading) || env.aground(b.x + fx * 0.6, b.z + fz * 0.6, b.heading))) return 0;
  const first: 1 | -1 = b.spin > 0.05 ? -1 : b.spin < -0.05 ? 1 : b.side;
  for (let off = 0.6; off < 2.7; off += 0.4) {
    for (const s of [first, -first] as (1 | -1)[]) {
      const x = b.x - fz * s * off, z = b.z + fx * s * off;
      if (env.free(x, z, b.heading) && env.free(x + fx * 1.2, z + fz * 1.2, b.heading)) return s;
    }
  }
  return 0;
}

/** Where the blade is in the water, `q` of the way through the pull (0 at the catch .. 1 coming out), on side `s`. */
const BLADE = { out: 0.75, catch: 0.85, exit: -0.2 };
export function bladeAt(b: Boat, s: 1 | -1, q: number, ahead = 0): { x: number; z: number } {
  const fx = Math.sin(b.heading), fz = Math.cos(b.heading);
  const al = BLADE.catch + (BLADE.exit - BLADE.catch) * q + ahead;
  return { x: b.x + fx * al - fz * s * BLADE.out, z: b.z + fz * al + fx * s * BLADE.out };
}
function bladeIn(b: Boat, s: 1 | -1, q: number, env: BoatEnv): boolean {
  const p = bladeAt(b, s, q);
  return !env.dip || env.dip(p.x, p.z);
}
/**
 * TRUE if a stroke starting now on side `s` has open water for its blade all the way through the pull (the blade
 * stays put in the water while the hull goes on past it: so ahead of where it goes in by the way the canoe makes).
 */
function sideOpen(b: Boat, s: 1 | -1, env: BoatEnv): boolean {
  if (!env.dip) return true;
  const run = Math.max(0, b.vx * Math.sin(b.heading) + b.vz * Math.cos(b.heading)) * BOAT.strokeTime;
  for (const q of [0, 0.5, 1]) {
    const p = bladeAt(b, s, q, run * (BOAT.catchAt + (BOAT.exitAt - BOAT.catchAt) * q));
    if (!env.dip(p.x, p.z)) return false;
  }
  return true;
}
/** The side to paddle on: `want`, unless the blade would go into a rock there and could not on the other side. */
function openSide(b: Boat, want: 1 | -1, env: BoatEnv): 1 | -1 {
  return sideOpen(b, want, env) || !sideOpen(b, (-want) as 1 | -1, env) ? want : ((-want) as 1 | -1);
}

/** Advance the canoe one step. Pass `null` input when nobody is paddling. */
export function stepBoat(b: Boat, input: BoatInput | null, dt: number, env: BoatEnv): BoatCues {
  const cues: BoatCues = { catch: 0, bump: 0, strayed: false, knock: -1, knockPower: 0 };
  const len = input ? Math.hypot(input.wx, input.wz) : 0;
  const going = !!input && len > 1e-4 && input.mag > 0.08;
  const fx = Math.sin(b.heading), fz = Math.cos(b.heading);
  let along = b.vx * fx + b.vz * fz;
  let across = b.vx * fz - b.vz * fx;

  // ---- steering: swing the bow toward where the stick points ----
  let wantSpin = 0, push = 0;
  if (going) {
    const diff = turnTo(b.heading, Math.atan2(input!.wx, input!.wz));
    // a canoe answers the paddle better once it is moving, but can still pivot at rest
    const bite = 0.7 + 0.3 * Math.min(1, Math.abs(along) / 3);
    wantSpin = Math.max(-1, Math.min(1, diff * 2.4)) * BOAT.turn * bite * Math.min(1, input!.mag * 1.2);
    // only pull hard once the bow is roughly on line; sweep strokes do the turning before that,
    // and with the bow pointing the wrong way they only turn (no creeping into whatever is ahead)
    push = Math.abs(diff) > 1.9 ? 0 : Math.max(0.14, Math.max(0, Math.cos(diff)) ** 1.5 * Math.min(1, input!.mag));
  }
  b.spin += (wantSpin - b.spin) * (1 - Math.exp(-5.5 * dt));
  b.effort += (push - b.effort) * (1 - Math.exp(-(going ? 5 : 3) * dt));

  // ---- the stroke: thrust comes in pulses, as the blade pulls ----
  let pull = 0;
  if (going) {
    if (b.stroke < 0) {
      b.stroke = 0;
      b.side = openSide(b, b.spin > 0.35 ? 1 : b.spin < -0.35 ? -1 : b.side, env);
    }
    const prev = b.stroke;
    b.stroke += dt / BOAT.strokeTime;
    if (prev < BOAT.catchAt && b.stroke >= BOAT.catchAt) cues.catch = b.side;
    if (b.stroke >= 1) {
      b.stroke -= 1;
      b.strokes++;
      // paddle on the outside of a turn; switch sides every stroke when going straight; never into a rock
      b.side = openSide(b, b.spin > 0.35 ? 1 : b.spin < -0.35 ? -1 : ((-b.side) as 1 | -1), env);
    }
    // something comes up on the blade's side mid-pull (a rock slid past, the dock): it is lifted out and goes
    // over to the other side, rather than pulling on through the rock
    if (env.dip && b.stroke >= BOAT.catchAt && b.stroke < BOAT.exitAt && !bladeIn(b, b.side, (b.stroke - BOAT.catchAt) / (BOAT.exitAt - BOAT.catchAt), env) && sideOpen(b, (-b.side) as 1 | -1, env)) {
      b.side = (-b.side) as 1 | -1;
      b.stroke = BOAT.exitAt;
    }
    if (b.stroke >= BOAT.catchAt && b.stroke < BOAT.exitAt) {
      // a smooth hump over the pull, averaging 1 across the whole stroke
      const q = (b.stroke - BOAT.catchAt) / (BOAT.exitAt - BOAT.catchAt);
      pull = (Math.sin(q * Math.PI) * (Math.PI / 2)) / (BOAT.exitAt - BOAT.catchAt);
    }
  } else if (b.stroke >= 0) {
    // finish the stroke in hand, then rest
    b.stroke += dt / BOAT.strokeTime;
    if (b.stroke >= 1 || b.stroke < BOAT.catchAt) b.stroke = -1;
  }

  along += BOAT.thrust * b.effort * pull * dt;
  along -= along * Math.min(1, BOAT.dragAlong * dt);
  across -= across * Math.min(1, BOAT.dragAcross * dt);
  let vx = fx * along + fz * across, vz = fz * along - fx * across;

  // ---- the edge of the chart: a current that carries you back in ----
  const e = env.edge(b.x, b.z);
  if (e > BOAT.edgeAt) {
    const k = Math.min(1.5, (e - BOAT.edgeAt) / (1 - BOAT.edgeAt));
    const hx = env.home.x - b.x, hz = env.home.z - b.z, hl = Math.hypot(hx, hz) || 1;
    vx += (hx / hl) * k * 9 * dt;
    vz += (hz / hl) * k * 9 * dt;
    if (k > 0.3 && !b.astray) {
      b.astray = true;
      cues.strayed = true;
    }
  } else b.astray = false;

  // ---- move, sliding along the shore ----
  const nh = b.heading + b.spin * dt;
  const nx = b.x + vx * dt, nz = b.z + vz * dt;
  const speed = Math.hypot(vx, vz);
  let x0 = b.x, z0 = b.z;
  let hit = false;
  if (env.free(nx, nz, nh)) {
    b.x = nx;
    b.z = nz;
    b.heading = nh;
  } else {
    hit = true;
    if (env.free(nx, b.z, nh)) {
      b.x = nx;
      b.heading = nh;
      vz *= -0.2;
    } else if (env.free(b.x, nz, nh)) {
      b.z = nz;
      b.heading = nh;
      vx *= -0.2;
    } else if (env.free(nx, nz, b.heading)) {
      // the turn is what is blocked: keep going, stop swinging
      b.x = nx;
      b.z = nz;
      b.spin *= -0.2;
      hit = false;
    } else {
      // nose on the sand: stop, and let the bow swing free if it can
      if (env.free(b.x, b.z, nh)) b.heading = nh;
      else if (!shoulderOff(b, nh, dt, env)) b.spin *= -0.2;
      vx *= -0.22;
      vz *= -0.22;
    }
  }
  // brought up short while still paddling at it: slip round a rock or the end of the dock
  // (a shore has no way round, so it just stops you: that is where you get out)
  if (!going) b.slip = 0;
  else {
    if (hit && Math.hypot(b.x - x0, b.z - z0) <= speed * dt * 0.35 + 1e-6) {
      if (!b.slip) b.slip = wayRound(b, env);
      b.slipT = 0.5;
    } else if (b.slip && (b.slipT -= dt) <= 0) b.slip = 0;
    if (b.slip) {
      const d = 1.8 * dt, x = b.x - Math.cos(b.heading) * b.slip * d, z = b.z + Math.sin(b.heading) * b.slip * d;
      if (env.free(x, z, b.heading)) {
        b.x = x;
        b.z = z;
      }
    }
  }
  // ---- a buoy: the hull slides off it sideways and loses a little way (the buoy rocks; the caller shows that) ----
  if (env.glance) {
    const lean = b.spin > 0.05 ? -1 : b.spin < -0.05 ? 1 : b.side;
    const rx = -Math.cos(b.heading), rz = Math.sin(b.heading);
    const kx = Math.sin(b.heading), kz = Math.cos(b.heading);
    // coming up on one (where the hull will be a moment from now): start easing across already
    const soon = env.glance(b.x + vx * GLANCE.look, b.z + vz * GLANCE.look, b.heading, lean);
    const want = soon ? Math.min(GLANCE.ease, Math.abs(soon.across) * GLANCE.settle) : 0;
    b.veer += (want - b.veer) * Math.min(1, GLANCE.grip * dt);
    if (soon) {
      b.veerSide = Math.sign(soon.across) || 1;
      const s = b.veerSide * Math.min(Math.abs(soon.across), b.veer * dt);
      const sx = b.x + rx * s, sz = b.z + rz * s;
      if (env.free(sx, sz, b.heading)) {
        b.x = sx;
        b.z = sz;
        x0 += rx * s;
        z0 += rz * s;
      }
      const al = vx * kx + vz * kz;
      if (al > 0 && Math.abs(soon.across) > GLANCE.ease * GLANCE.look) {
        const cut = al * Math.min(1, GLANCE.brake * dt);
        vx -= kx * cut;
        vz -= kz * cut;
      }
    }
    // touching: cleared by at most a step's slide; past that the hull is held back along this step's way
    // (unless it was against it before it moved: turned into it, it is cleared at once)
    const cap = GLANCE.slide * dt;
    let g = env.glance(b.x, b.z, b.heading, lean);
    if (g && Math.abs(g.across) > cap) {
      const mx = b.x - x0, mz = b.z - z0, before = env.glance(x0, z0, b.heading, lean);
      if (!before || Math.abs(before.across) <= cap) {
        let lo = 0, hi = 1;
        for (let k = 0; k < 10; k++) {
          const t = (lo + hi) / 2, h = env.glance(x0 + mx * t, z0 + mz * t, b.heading, lean);
          if (!h || Math.abs(h.across) <= cap) lo = t;
          else hi = t;
        }
        b.x = x0 + mx * lo;
        b.z = z0 + mz * lo;
        // (the way it could not make is lost)
        const al = vx * kx + vz * kz;
        if (al > 0) {
          vx -= kx * al * (1 - lo);
          vz -= kz * al * (1 - lo);
        }
        g = env.glance(b.x, b.z, b.heading, lean);
      }
    }
    const touch = g ? null : env.glance(b.x, b.z, b.heading, lean, GLANCE.touch);
    if (touch) {
      // (brushing past it: a softer knock than being pushed off it)
      cues.knock = touch.index;
      cues.knockPower = Math.min(1, Math.hypot(vx, vz) / 10);
    }
    if (g) {
      const sx = b.x + rx * g.across, sz = b.z + rz * g.across;
      if (env.free(sx, sz, b.heading)) {
        b.x = sx;
        b.z = sz;
      } else {
        // (no room to slide that way: it stops against it instead)
        b.x = x0;
        b.z = z0;
      }
      // the part of the way that went into the buoy is lost, and a little more
      const s = Math.sign(g.across), into = -(vx * rx + vz * rz) * s;
      if (into > 0) {
        vx += rx * s * into;
        vz += rz * s * into;
      }
      cues.knock = g.index;
      cues.knockPower = Math.min(1, (Math.hypot(vx, vz) + Math.max(0, into)) / 5);
      const keep = 1 - Math.min(1, 1.6 * dt);
      vx *= keep;
      vz *= keep;
    }
  }
  if (b.bumpWait > 0) b.bumpWait -= dt;
  if (hit && speed > 0.9 && b.bumpWait <= 0) {
    cues.bump = Math.min(1, speed / 6);
    b.bumpWait = 0.45;
  }
  b.vx = vx;
  b.vz = vz;
  if (!going && Math.hypot(vx, vz) < 0.02) b.vx = b.vz = 0;
  return cues;
}
