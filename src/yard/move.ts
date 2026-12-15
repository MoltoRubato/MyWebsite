/* ============================================================
   YARD / MOVE — the player's body in the world. On dry ground it
   walks; into the lake it wades, slower the deeper it gets, and
   once the water is deep enough it swims. Nothing here is a
   wall at the shore: the lake is somewhere you can go. What does
   stop you is solid (trees, rocks, the house, the dock seen from
   the water), and you slide round all of it.

   Also here: stepping onto and off the dock, the edges you hop
   down from, the low fence you vault, the current that turns a
   swimmer back at the edge of the chart, and a last-resort way
   out for a body that has somehow got itself shut in.

   Pure (no DOM, no audio): the caller plays the cues. Units are
   tiles and seconds; the lake surface is y = 0.
   ============================================================ */
import * as L from "./layout";
import { SolidGrid, axisDist, pushOut, pushOutBox, pushOutBoxes } from "./collide";
import { WALK, makeWalk, speedOf, stepWalk, type Contact, type Gait, type Pace, type Stepped, type Walk, type WalkCue, type WalkInput } from "./walk";

export const SWIM = {
  /** Water deeper than this floats you; you find your feet again once it is shallower than `out`. */
  in: 0.42,
  out: 0.33,
  /** Speeds as a share of walking speed: the easy stroke, and the strong one (Shift). */
  speed: 0.58,
  fast: 0.93,
  /** Water is slow to get going in and slow to stop in. */
  accel: 4.4,
  brake: 2.3,
  turn: 7,
  /** Seconds per stroke, easy and strong. */
  stroke: 0.94,
  strokeFast: 0.64,
  /** How fast the body settles into the water and rises out of it (1/s). */
  settle: 6.5,
  /** Share of walking speed lost wading at swimming depth. */
  wadeDrag: 0.44,
  /** Tiles of wading between wet footsteps, and of swimming between patches of wake. */
  wadeStep: 1.15,
  wake: 0.4,
  /** Where the lake starts carrying a swimmer back (as layout lakeR): the same line as the canoe's. */
  edgeAt: 0.9,
};
/** Seconds of leaning on an edge or a fence before you hop it. */
export const LEAN = 0.26;
/** How far out a hop off the dock carries. */
const DIVE = 1.25;

export interface Body {
  walk: Walk;
  swimming: boolean;
  /** 0 feet on the bottom .. 1 afloat. Eased, so the body settles and rises instead of popping. */
  lift: number;
  /** Height of the feet above the lake: the ground, the boards, or (afloat) the water's surface. Steps are eased. */
  footY: number;
  /** What the feet are on (0 the ground or the lake, 1 the dock's boards, 2 the door slab), and how far they still are from it after a step up or down. */
  support: number;
  off: number;
  /** Position in the swimming stroke 0..1, or -1 while treading water. */
  stroke: number;
  /** Distance since the last wet footstep or ring of wake. */
  wake: number;
  /** Seconds until the next ring while treading water. */
  tread: number;
  /** Seconds spent leaning on an edge or a fence. */
  lean: number;
  /** Carried back by the current at the edge of the chart. */
  astray: boolean;
  /** Feet in the water. */
  wet: boolean;
  /** Seconds since the waterline was last crossed (so paddling about on it does not splash at every step). */
  shoreT: number;
  /** Last resort: where the pushing started, for how long, and which ways have been tried (one bit per compass point). */
  trapX: number;
  trapZ: number;
  trapT: number;
  trapDirs: number;
}

export interface BodyCues {
  walk: WalkCue;
  /** 1 = the feet went into the lake this step, -1 = they came out of it. */
  shore: -1 | 0 | 1;
  /** 1 = went afloat (swimming from here), -1 = found the bottom again. */
  float: -1 | 0 | 1;
  /** A wet footstep: how deep the water is (tiles). 0 = none this step. */
  wade: number;
  /** An arm pulled through the water: 0 = none, else how strong (0.5 easy .. 1 strong). */
  stroke: number;
  /** A ring spreads from someone treading water. */
  ring: boolean;
  /** A swimmer under way leaves a patch of wake behind. */
  wake: boolean;
  /** TRUE on the step a swimmer first meets the current at the edge of the chart. */
  strayed: boolean;
  /** Somewhere to hop to: off the dock ("dive"), over the fence ("vault"), or out of a trap ("escape"). */
  hop: { x: number; z: number; kind: "dive" | "vault" | "escape" } | null;
}

export function makeBody(x: number, z: number): Body {
  const afloat = !L.onDock(x, z) && L.heightAt(x, z) < -SWIM.in;
  return { walk: makeWalk(), swimming: afloat, lift: afloat ? 1 : 0, footY: afloat ? 0 : L.groundAt(x, z), support: supportAt(x, z, afloat), off: 0, stroke: -1, wake: 0, tread: 1, lean: 0, astray: false, wet: afloat, shoreT: 9, trapX: x, trapZ: z, trapT: 0, trapDirs: 0 };
}
/** Put a body down somewhere new (after a hop, or a jump of the clock): on its feet, or afloat if the water is deep. */
export function placeBody(b: Body, x: number, z: number): void {
  const afloat = !L.onDock(x, z) && L.heightAt(x, z) < -SWIM.in;
  b.swimming = afloat;
  b.lift = afloat ? 1 : 0;
  b.footY = afloat ? 0 : L.groundAt(x, z);
  b.support = supportAt(x, z, afloat);
  b.off = 0;
  b.wet = afloat || (!L.onDock(x, z) && L.heightAt(x, z) < -0.03);
  b.shoreT = 9;
  b.astray = false;
  b.walk.vx = b.walk.vz = 0;
  b.stroke = -1;
  b.wake = 0;
  b.lean = 0;
  b.trapX = x;
  b.trapZ = z;
  b.trapT = 0;
  b.trapDirs = 0;
}

function supportAt(x: number, z: number, afloat: boolean): number {
  return afloat ? 0 : L.onDock(x, z) ? 1 : L.groundAt(x, z) > L.heightAt(x, z) + 1e-6 ? 2 : 0;
}
const smooth = (a: number, b: number, v: number): number => {
  const t = v <= a ? 0 : v >= b ? 1 : (v - a) / (b - a);
  return t * t * (3 - 2 * t);
};

/** Depth of the water over the lake bed at (x, z); 0 on land and on the dock. */
export function depthAt(x: number, z: number): number {
  if (L.onDock(x, z)) return 0;
  const h = L.heightAt(x, z);
  return h < 0 ? -h : 0;
}
/** How far up the body the water comes: 0 dry .. 1 afloat. Runs smoothly through wading into swimming and back. */
export function wetness(b: Body, x: number, z: number): number {
  const d = depthAt(x, z), wade = 0.7 * smooth(0, SWIM.in, d);
  // (what is left of being afloat drains away as the bottom comes up, so nobody is "wet" on dry sand)
  const q = b.lift * b.lift * (3 - 2 * b.lift) * Math.min(1, d / SWIM.out);
  return wade + (1 - wade) * q;
}

/** How wet a body put down at (x, z) would be (see `wetness`). */
export function restWet(x: number, z: number): number {
  const d = depthAt(x, z);
  return d > SWIM.in ? 1 : 0.7 * smooth(0, SWIM.in, d);
}

export function gaitOfBody(b: Body, walkSpeed: number): Gait {
  const s = speedOf(b.walk);
  if (!b.swimming) return s > walkSpeed * 1.22 ? "run" : s > walkSpeed * 0.12 ? "walk" : "idle";
  // treading water; the easy stroke; the strong one
  return s < walkSpeed * SWIM.speed * 0.16 ? "idle" : b.walk.running && s > walkSpeed * (SWIM.speed + SWIM.fast) * 0.5 ? "run" : "walk";
}
/** 0..1 speed as a share of the fastest this way of moving goes. */
export function paceOfBody(b: Body, walkSpeed: number): number {
  return Math.min(1, speedOf(b.walk) / (walkSpeed * (b.swimming ? SWIM.fast : WALK.run)));
}

// ---------- what is in the way ----------
const GRID = new SolidGrid(L.OBSTACLES);
const NONE: L.Solid[] = [];
/** What stopped a step: besides the push back, whether it was an edge with a drop, or something low enough to hop. */
export interface MoveHit extends Contact {
  ledge: boolean;
  low: L.Solid | null;
}
/** The step in hand (kept here rather than allocated each frame). */
const ctx = { deck: false, dockSolid: true, extra: NONE, dt: 1 / 60, low: null as L.Solid | null };
const P = { x: 0, z: 0 };
const hitOut: MoveHit = { nx: 0, nz: 0, ledge: false, low: null };

/** Push `p` clear of everything solid. 0 = it was clear, 1 = moved clear, 2 = could not get clear (a wedge). */
function resolve(p: { x: number; z: number }): 0 | 1 | 2 {
  let pushed = false;
  for (let it = 0; it < 8; it++) {
    let any = false;
    for (const s of GRID.near(p.x, p.z))
      if (pushOut(p, s, L.BODY)) {
        any = true;
        if (s.low) ctx.low = s;
      }
    for (const s of ctx.extra) if (pushOut(p, s, L.BODY)) any = true;
    if (pushOutBoxes(p, L.HOUSE_BOXES, L.BODY)) any = true;
    if (ctx.dockSolid && pushOutBox(p, L.DOCK_BOX, L.BODY)) any = true;
    if (!any) return pushed ? 1 : 0;
    pushed = true;
  }
  return 2;
}

function slide(pos: { x: number; z: number }, dx: number, dz: number): MoveHit | null {
  ctx.low = null;
  if (ctx.deck) return slideDeck(pos, dx, dz);
  const dist = Math.hypot(dx, dz);
  // short sub-steps, so nothing thin (a fence) is ever stepped across
  const n = Math.max(1, Math.ceil(dist / 0.12));
  let px = 0, pz = 0, any = false;
  for (let i = 0; i < n; i++) {
    const tx = pos.x + dx / n, tz = pos.z + dz / n;
    P.x = tx;
    P.z = tz;
    const r = resolve(P);
    if (r === 0) {
      pos.x = tx;
      pos.z = tz;
      continue;
    }
    any = true;
    if (r === 2) {
      // wedged between two things: stay put rather than shuffle
      px -= dx / n;
      pz -= dz / n;
      break;
    }
    px += P.x - tx;
    pz += P.z - tz;
    pos.x = P.x;
    pos.z = P.z;
  }
  if (!any) return null;
  const l = Math.hypot(px, pz);
  hitOut.nx = l > 1e-9 ? px / l : dist > 0 ? -dx / dist : 0;
  hitOut.nz = l > 1e-9 ? pz / l : dist > 0 ? -dz / dist : 0;
  hitOut.ledge = false;
  hitOut.low = ctx.low;
  return hitOut;
}

/** On the boards: free to walk; off the end where the sand comes up to them; held (sliding) at an edge with a drop. */
function slideDeck(pos: { x: number; z: number }, dx: number, dz: number): MoveHit | null {
  const tx = pos.x + dx, tz = pos.z + dz;
  if (L.onDeck(tx, tz)) {
    pos.x = tx;
    pos.z = tz;
    return null;
  }
  if (L.DOCK.y - L.heightAt(tx, tz) <= L.STEP_UP) {
    P.x = tx;
    P.z = tz;
    ctx.dockSolid = false;
    const r = resolve(P);
    if (r === 2) return stop(dx, dz);
    pos.x = P.x;
    pos.z = P.z;
    if (r === 0) return null;
    const l = Math.hypot(P.x - tx, P.z - tz) || 1;
    hitOut.nx = (P.x - tx) / l;
    hitOut.nz = (P.z - tz) / l;
    hitOut.ledge = false;
    hitOut.low = ctx.low;
    return hitOut;
  }
  const D = L.DECK;
  const cx = tx < D.x0 ? D.x0 : tx > D.x1 ? D.x1 : tx, cz = tz < D.z0 ? D.z0 : tz > D.z1 ? D.z1 : tz;
  // (someone standing out by the posts is eased in over a few frames rather than snapped)
  const lim = 3 * ctx.dt;
  pos.x = tx + Math.max(-lim, Math.min(lim, cx - tx));
  pos.z = tz + Math.max(-lim, Math.min(lim, cz - tz));
  const l = Math.hypot(cx - tx, cz - tz) || 1;
  hitOut.nx = (cx - tx) / l;
  hitOut.nz = (cz - tz) / l;
  hitOut.ledge = true;
  hitOut.low = null;
  return hitOut;
}
function stop(dx: number, dz: number): MoveHit {
  const l = Math.hypot(dx, dz) || 1;
  hitOut.nx = -dx / l;
  hitOut.nz = -dz / l;
  hitOut.ledge = false;
  hitOut.low = null;
  return hitOut;
}

/** TRUE if a body can be at (x, z): clear of everything solid (the canoe included, if given). */
export function roomAt(x: number, z: number, extra: L.Solid[] = NONE, pad = L.BODY): boolean {
  if (L.onDeck(x, z)) return true;
  if (!L.clearAt(x, z, pad)) return false;
  const B = L.DOCK_BOX;
  if (x > B.x0 - pad && x < B.x1 + pad && z > B.z0 - pad && z < B.z1 + pad && L.DOCK.y - L.heightAt(x, z) > L.STEP_UP) return false;
  for (const s of extra) if (axisDist(s, x, z) < s.r + pad) return false;
  return true;
}
/** Nearest place with elbow room, for a body that has got itself shut in. */
export function wayOut(x: number, z: number, extra: L.Solid[] = NONE): { x: number; z: number } | null {
  for (let r = 0.6; r < 5; r += 0.3)
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2, qx = x + Math.cos(a) * r, qz = z + Math.sin(a) * r;
      if (L.lakeR(qx, qz) < 0.97 && roomAt(qx, qz, extra, L.BODY + 0.3)) return { x: qx, z: qz };
    }
  return null;
}

// ---------- the canoe, seen from the water ----------
/** How close (tiles) your feet must be to the canoe's keel line to step in; from the water you have to be nearer. */
export const BOARD_REACH = 2.8, BOARD_REACH_WET = 2.2;
/** How close a swimmer must be to the dock's boards to haul out onto them. */
export const CLIMB_REACH = 1.25;
/** Half-length and half-width of the hull as a body meets it. */
const HULL_HALF = 1.7, HULL_R = 0.5;
export interface Hull {
  x: number;
  z: number;
  heading: number;
}
/** The canoe's hull as something a wader or a swimmer goes round (written into `out`). */
export function hullSolid(boat: Hull, out: L.Solid = { ax: 0, az: 0, bx: 0, bz: 0, r: HULL_R }): L.Solid {
  const fx = Math.sin(boat.heading), fz = Math.cos(boat.heading);
  out.ax = boat.x - fx * HULL_HALF;
  out.az = boat.z - fz * HULL_HALF;
  out.bx = boat.x + fx * HULL_HALF;
  out.bz = boat.z + fz * HULL_HALF;
  out.r = HULL_R;
  return out;
}
/** Distance (tiles) from a point to the canoe's keel line. */
export function hullDist(boat: Hull, x: number, z: number): number {
  const fx = Math.sin(boat.heading), fz = Math.cos(boat.heading);
  const t = Math.max(-L.HULL, Math.min(L.HULL, (x - boat.x) * fx + (z - boat.z) * fz));
  return Math.hypot(x - boat.x - fx * t, z - boat.z - fz * t);
}
/**
 * What a swimmer at (x, z) can haul out onto: the canoe (if it is there to be
 * boarded: pass null while it is under way), or the dock, whichever is nearer.
 */
export function outOfWater(x: number, z: number, boat: Hull | null): { kind: "board" } | { kind: "climb"; at: { x: number; z: number } } | null {
  const hull = boat ? hullDist(boat, x, z) : 99;
  const at = L.deckNear(x, z, CLIMB_REACH);
  if (hull < BOARD_REACH_WET && (!at || hull < Math.hypot(at.x - x, at.z - z) + 0.6)) return { kind: "board" };
  return at ? { kind: "climb", at } : null;
}

const PACE: Pace = { run: WALK.run, accel: WALK.accel, brake: WALK.brake, turn: WALK.turn };
const stepped: Stepped<MoveHit> = { cue: null, hit: null };
const IN: WalkInput = { wx: 0, wz: 0, mag: 0, sprint: false };

/**
 * Advance the body one step. `pos` (tiles) is moved in place; `walkSpeed` is
 * the plain walking speed on dry ground; `extra` are solids that are not part
 * of the island (the canoe's hull).
 */
export function stepBody(b: Body, pos: { x: number; z: number }, input: WalkInput, dt: number, walkSpeed: number, extra: L.Solid[] = NONE): BodyCues {
  const cues: BodyCues = { walk: null, shore: 0, float: 0, wade: 0, stroke: 0, ring: false, wake: false, strayed: false, hop: null };
  const len = Math.hypot(input.wx, input.wz);
  const going = len > 1e-4 && input.mag > 0.06;
  ctx.extra = extra;
  ctx.dt = dt;

  // ---- where are we? ----
  let deck = !b.swimming && L.onDock(pos.x, pos.z);
  let h = L.heightAt(pos.x, pos.z);
  // (high enough up the sand to step onto the boards; anywhere lower the dock is a wall)
  ctx.dockSolid = b.swimming || L.DOCK.y - h > L.STEP_UP;
  ctx.deck = deck;
  if (!deck) {
    // never start a step inside something (the canoe may have drifted onto you)
    P.x = pos.x;
    P.z = pos.z;
    const r = resolve(P);
    if (r === 2) {
      // shut in between solid things with no way to shuffle clear: straight out, without waiting to be asked
      const out = wayOut(pos.x, pos.z, extra);
      if (out) {
        cues.hop = { x: out.x, z: out.z, kind: "escape" };
        return cues;
      }
    } else if (r === 1) {
      // (eased over a few frames when it is a long way, so being nudged aside by the canoe is not a jump)
      const dx = P.x - pos.x, dz = P.z - pos.z, d = Math.hypot(dx, dz), lim = Math.max(0.05, 6 * dt);
      const k = d > lim ? lim / d : 1;
      pos.x += dx * k;
      pos.z += dz * k;
      h = L.heightAt(pos.x, pos.z);
    }
  }
  if (!b.swimming && !deck && h < -SWIM.in) {
    b.swimming = true;
    b.walk.running = false;
    b.stroke = -1;
    b.tread = 0.9;
    b.wake = 0;
    cues.float = 1;
  } else if (b.swimming && h > -SWIM.out) {
    b.swimming = false;
    b.wake = 0;
    cues.float = -1;
  }

  // ---- go ----
  const x0 = pos.x, z0 = pos.z;
  let speed = walkSpeed;
  IN.wx = input.wx;
  IN.wz = input.wz;
  IN.mag = input.mag;
  IN.sprint = input.sprint;
  if (b.swimming) {
    // the stroke: a pull and a glide, so the speed surges a little with each one
    if (going) {
      const period = input.sprint ? SWIM.strokeFast : SWIM.stroke;
      if (b.stroke < 0) {
        b.stroke = 0;
        cues.stroke = input.sprint ? 1 : 0.55;
      }
      b.stroke += dt / period;
      if (b.stroke >= 1) {
        b.stroke -= 1;
        cues.stroke = input.sprint ? 1 : 0.55;
      }
    } else b.stroke = -1;
    const pull = b.stroke >= 0 ? Math.sin(Math.min(1, b.stroke / 0.62) * Math.PI) : 0;
    speed = walkSpeed * SWIM.speed * (0.87 + 0.3 * pull);
    PACE.run = SWIM.fast / SWIM.speed;
    PACE.accel = SWIM.accel;
    PACE.brake = SWIM.brake;
    PACE.turn = SWIM.turn;
  } else {
    // wading: slower the deeper it gets, and no sprinting once it is past the knees
    const d = deck ? 0 : Math.max(0, -h);
    speed = walkSpeed * (1 - SWIM.wadeDrag * smooth(0.03, SWIM.in, d));
    PACE.run = 1 + (WALK.run - 1) * (1 - smooth(0.06, 0.32, d));
    PACE.accel = WALK.accel - 5 * smooth(0.05, SWIM.in, d);
    PACE.brake = WALK.brake;
    PACE.turn = WALK.turn;
  }
  cues.walk = stepWalk(b.walk, pos, IN, dt, slide, speed, PACE, stepped);
  if (b.swimming) cues.walk = null; // (no dust or footfalls out here)
  const hit = stepped.hit;

  // ---- the edge of the chart: a current that carries a swimmer back in ----
  if (b.swimming) {
    const e = L.lakeR(pos.x, pos.z);
    if (e > SWIM.edgeAt) {
      const k = Math.min(1.5, (e - SWIM.edgeAt) / (1 - SWIM.edgeAt));
      const hx = L.LAKE.x - pos.x, hz = L.LAKE.z - pos.z, hl = Math.hypot(hx, hz) || 1;
      const push = k * 1.7 * walkSpeed * SWIM.fast * dt;
      slide(pos, (hx / hl) * push, (hz / hl) * push);
      if (k > 0.3 && !b.astray) {
        b.astray = true;
        cues.strayed = true;
      }
      // (and a last line that is never crossed, whatever the frame rate)
      const e2 = L.lakeR(pos.x, pos.z);
      if (e2 > 0.99) {
        pos.x = L.LAKE.x + (pos.x - L.LAKE.x) * (0.99 / e2);
        pos.z = L.LAKE.z + (pos.z - L.LAKE.z) * (0.99 / e2);
      }
    } else if (e < SWIM.edgeAt - 0.02) b.astray = false;
  } else b.astray = false;

  const moved = Math.hypot(pos.x - x0, pos.z - z0);
  deck = !b.swimming && L.onDock(pos.x, pos.z);
  h = L.heightAt(pos.x, pos.z);

  // ---- water: footsteps, the waterline, strokes and rings ----
  // (a little slack either side of the waterline, so walking along it does not splash at every step)
  const wet = b.swimming || (!deck && h < (b.wet ? -0.012 : -0.05));
  b.shoreT += dt;
  if (wet !== b.wet) {
    b.wet = wet;
    if (!b.swimming && cues.float === 0 && b.shoreT > 0.45) {
      cues.shore = wet ? 1 : -1;
      b.shoreT = 0;
    }
    b.wake = SWIM.wadeStep * 0.5;
  }
  if (b.swimming) {
    if (speedOf(b.walk) > walkSpeed * 0.2) {
      b.wake += moved;
      if (b.wake >= SWIM.wake) {
        b.wake = 0;
        cues.wake = true;
      }
      b.tread = 0.7;
    } else {
      b.tread -= dt;
      if (b.tread <= 0) {
        b.tread = 1.5;
        cues.ring = true;
      }
    }
  } else if (wet) {
    b.wake += moved;
    if (b.wake >= SWIM.wadeStep) {
      b.wake = 0;
      cues.wade = -h;
    }
  }

  // ---- the body settles into the water and rises out of it; steps are taken over a few frames ----
  const goal = b.swimming ? 1 : 0;
  b.lift += (goal - b.lift) * (1 - Math.exp(-SWIM.settle * dt));
  if (Math.abs(goal - b.lift) < 0.004) b.lift = goal;
  const ground = deck ? L.DOCK.y : L.groundAt(pos.x, pos.z);
  const q = b.lift * b.lift * (3 - 2 * b.lift);
  // (afloat the feet ride at the surface; finding the bottom they ease down to it; on dry ground they are simply on it)
  const want = b.lift > 0 && ground < 0 ? Math.max(ground, -SWIM.in - 0.1) * (1 - q) : ground;
  // (the slope of the ground is followed exactly; a step, like the dock's edge or the door slab, is taken over a few frames)
  const support = deck ? 1 : ground > h + 1e-6 ? 2 : 0;
  if (support !== b.support) {
    b.support = support;
    b.off = b.footY - want;
  }
  const ease = Math.max(1.3 * dt, Math.abs(b.off) * (1 - Math.exp(-13 * dt)));
  b.off = Math.abs(b.off) <= ease ? 0 : b.off - Math.sign(b.off) * ease;
  b.footY = want + b.off;

  // ---- leaning on an edge or a fence: hop it ----
  const ix = going ? input.wx / len : 0, iz = going ? input.wz / len : 0;
  // (squarely, that is: sliding along a fence or the dock's edge at an angle does not take you over it)
  const leaning = !!hit && (hit.ledge || !!hit.low) && going && input.mag > 0.5 && -(ix * hit.nx + iz * hit.nz) > 0.8;
  if (leaning) {
    b.lean += dt;
    if (b.lean >= LEAN) {
      b.lean = 0;
      if (hit!.ledge) {
        // off the boards and into the lake (or onto the wet sand, near the beach)
        P.x = pos.x - hit!.nx * DIVE;
        P.z = pos.z - hit!.nz * DIVE;
        ctx.deck = false;
        ctx.dockSolid = true;
        if (resolve(P) !== 2 && !L.onDock(P.x, P.z)) cues.hop = { x: P.x, z: P.z, kind: "dive" };
      } else {
        // over the fence, if there is somewhere to land
        const low = hit!.low!;
        for (const over of [0.3, 0.6]) {
          const far = 2 * (low.r + L.BODY) + over;
          const tx = pos.x - hit!.nx * far, tz = pos.z - hit!.nz * far;
          if (roomAt(tx, tz, extra, L.BODY + 0.04) && L.heightAt(tx, tz) > -SWIM.out) {
            cues.hop = { x: tx, z: tz, kind: "vault" };
            break;
          }
        }
      }
    }
  } else b.lean = Math.max(0, b.lean - dt * 2);

  // ---- last resort: pushing every which way and getting nowhere ----
  if (Math.hypot(pos.x - b.trapX, pos.z - b.trapZ) > 0.3) {
    b.trapX = pos.x;
    b.trapZ = pos.z;
    b.trapT = 0;
    b.trapDirs = 0;
  } else if (going && input.mag > 0.5 && !cues.hop) {
    b.trapT += dt;
    b.trapDirs |= 1 << (Math.round(Math.atan2(ix, iz) / (Math.PI / 4)) & 7);
    if (b.trapT > 1.1 && triedAllRound(b.trapDirs)) {
      const out = wayOut(pos.x, pos.z, extra);
      if (out) cues.hop = { x: out.x, z: out.z, kind: "escape" };
      b.trapT = 0;
      b.trapDirs = 0;
    }
  }
  return cues;
}

/** TRUE if the ways tried include two that are opposite (or nearly): not just leaning into a corner. */
function triedAllRound(dirs: number): boolean {
  for (let k = 0; k < 8; k++) if (dirs & (1 << k) && (dirs & (1 << ((k + 4) & 7)) || (dirs & (1 << ((k + 3) & 7)) && dirs & (1 << ((k + 5) & 7))))) return true;
  return false;
}
