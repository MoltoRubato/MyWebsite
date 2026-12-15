/* ============================================================
   YARD / WALK — how the player moves on foot: eased starts and
   stops, sprinting, sliding along whatever is in the way. Pure
   (no DOM, no audio); the caller plays the cues it returns.
   Units are tiles and seconds.
   ============================================================ */

export interface Walk {
  /** Velocity, tiles per second. */
  vx: number;
  vz: number;
  /** Way the player faces (radians): 0 looks south (+z), a quarter turn looks east (+x). */
  heading: number;
  running: boolean;
  /** Ground covered since the last running footfall. */
  stride: number;
}

export interface WalkInput {
  /** World-space direction to go (need not be unit length; zero = stand still). */
  wx: number;
  wz: number;
  /** 0..1 how hard the stick is pushed. */
  mag: number;
  sprint: boolean;
}

export type Gait = "idle" | "walk" | "run";
/** What happened this step, for dust and sound. */
export type WalkCue = "dash" | "skid" | "footfall" | null;

/** What stopped the feet: the unit direction it pushes back along. */
export interface Contact {
  nx: number;
  nz: number;
}
/**
 * The world, as the feet meet it: try to go from `pos` by (dx, dz). Moves
 * `pos` as far as it can go (sliding round whatever is there) and says what
 * pushed back, or null if nothing did.
 */
export type Mover<C extends Contact = Contact> = (pos: { x: number; z: number }, dx: number, dz: number) => C | null;
/** Nothing in the way. */
export const openGround: Mover = (pos, dx, dz) => {
  pos.x += dx;
  pos.z += dz;
  return null;
};

export const WALK = {
  /** Sprint speed as a multiple of walking speed. */
  run: 1.72,
  /** How fast velocity closes on its target (1/s): starting, and stopping. */
  accel: 13,
  brake: 9.5,
  /** How fast the body turns to face the way it goes (1/s). */
  turn: 16,
  /** Tiles between dust puffs while running. */
  stride: 1.25,
};
/** The numbers that give a way of moving its feel (walking's are WALK; swimming has its own). */
export type Pace = Pick<typeof WALK, "run" | "accel" | "brake" | "turn">;

export function makeWalk(): Walk {
  return { vx: 0, vz: 0, heading: Math.PI, running: false, stride: 0 };
}

export function speedOf(w: Walk): number {
  return Math.hypot(w.vx, w.vz);
}

export function gaitOf(w: Walk, walkSpeed: number): Gait {
  const s = speedOf(w);
  return s > walkSpeed * 1.22 ? "run" : s > walkSpeed * 0.12 ? "walk" : "idle";
}

/** Shortest signed turn from angle a to angle b. */
export function turnTo(a: number, b: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/** The last thing the feet ran into (set by stepWalk; null if the step was clear). */
export interface Stepped<C extends Contact = Contact> {
  cue: WalkCue;
  hit: C | null;
}

/**
 * Advance one step. `pos` (tiles) is moved in place by `move`, which knows
 * what is in the way; `walkSpeed` is the plain walking speed and `pace` the
 * feel (defaults to walking).
 */
export function stepWalk<C extends Contact = Contact>(w: Walk, pos: { x: number; z: number }, input: WalkInput, dt: number, move: Mover<C>, walkSpeed: number, pace: Pace = WALK, out?: Stepped<C>): WalkCue {
  const len = Math.hypot(input.wx, input.wz);
  const going = len > 1e-4 && input.mag > 0.06;
  const sprint = going && input.sprint;
  const top = walkSpeed * (sprint ? pace.run : 1) * Math.min(1, input.mag);
  const tx = going ? (input.wx / len) * top : 0, tz = going ? (input.wz / len) * top : 0;
  let cue: WalkCue = null;

  const before = speedOf(w);
  // a hard reversal at speed: plant the feet
  if (going && before > walkSpeed * 1.25 && (w.vx * tx + w.vz * tz) / (before * (top || 1)) < -0.35) cue = "skid";
  const k = 1 - Math.exp(-(going ? pace.accel : pace.brake) * dt);
  w.vx += (tx - w.vx) * k;
  w.vz += (tz - w.vz) * k;
  if (!going && Math.hypot(w.vx, w.vz) < 0.05) w.vx = w.vz = 0;

  if (sprint && !w.running && before < walkSpeed * 1.3) cue = cue ?? "dash";
  w.running = sprint;

  // go, and slide along whatever is in the way: keep the speed along it, lose the speed into it
  const x0 = pos.x, z0 = pos.z;
  const hit = dt > 0 && (w.vx || w.vz) ? move(pos, w.vx * dt, w.vz * dt) : null;
  const moved = Math.hypot(pos.x - x0, pos.z - z0);
  if (hit) {
    const into = w.vx * hit.nx + w.vz * hit.nz;
    if (into < 0) {
      w.vx -= into * hit.nx;
      w.vz -= into * hit.nz;
    }
    // (wedged in a corner both ways are shut: never carry more speed than the feet really made)
    const s = speedOf(w), made = moved / dt;
    if (s > made + 1e-6) {
      const q = made / s;
      w.vx *= q;
      w.vz *= q;
    }
  }
  if (out) {
    out.hit = hit;
  }

  const s = speedOf(w);
  if (going) {
    // face the way you are going (or, held up against something, the way you are pushing); quick, but not a snap
    // (up against something the feet shuffle this way and that as they find the way round: the body does not follow every shuffle)
    const moving = s > (hit ? Math.max(0.2, top * 0.34) : 0.2);
    const face = moving ? Math.atan2(w.vx, w.vz) : Math.atan2(tx, tz);
    w.heading += turnTo(w.heading, face) * (1 - Math.exp(-pace.turn * (moving ? 1 : 0.45) * dt));
  }
  if (s > walkSpeed * 1.22) {
    w.stride += moved;
    if (w.stride >= WALK.stride) {
      w.stride = 0;
      cue = cue ?? "footfall";
    }
  } else w.stride = WALK.stride * 0.6;
  if (out) out.cue = cue;
  return cue;
}
