/* ============================================================
   MOVE — how a walker's feet get about a room full of solid
   boxes. The feet box stops flush against whatever is in the
   way (no gap, no vibration, the same spot at any frame rate),
   slides along it, rounds a small corner it only clipped, and
   works itself free if it ever starts inside a solid.

   Also here: which door the feet are standing on, and the
   lounge's front door (a doorway in its bottom wall). Pure numbers (no DOM), so the room audit
   in collision.test.ts runs the very code the game runs.
   Room pixels throughout; (x, y) is the feet point: the middle
   of the feet box's bottom edge.
   ============================================================ */
import type { Dir } from "./types";

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** The feet box: `w` wide, centred on x; `h` tall, standing on y. */
export interface Feet {
  w: number;
  h: number;
}
export interface WalkOpts {
  feet: Feet;
  /** Size of the room: nothing walks off its edge. */
  bounds: { w: number; h: number };
  /**
   * Corner assist, in px: walking straight at something the feet only clip
   * by this much, the walker steps round it instead of stopping dead.
   * `x` is the sideways give when walking up or down, `y` when walking across.
   */
  assist?: { x: number; y: number };
}
export interface Walked {
  x: number;
  y: number;
  /** The move was cut short on this axis (after any corner assist). */
  hitX: boolean;
  hitY: boolean;
  /** The start was inside a solid and the walker was put back on the floor first. */
  freed: boolean;
}

/** Edges that only touch do not collide. */
const EPS = 1e-6;
/** Two edges this close are in contact. */
const TOUCH = 1e-3;
/** With a perpendicular push weaker than this share of the main one, the move counts as straight for the corner assist. */
const STRAIGHT = 0.4;

function blockedBox(solids: readonly Box[], l: number, t: number, r: number, b: number, W: number, H: number): boolean {
  if (l < -EPS || t < -EPS || r > W + EPS || b > H + EPS) return true;
  for (const s of solids) {
    if (l < s.x + s.w - EPS && r > s.x + EPS && t < s.y + s.h - EPS && b > s.y + EPS) return true;
  }
  return false;
}

/** May the feet stand at (x, y)? */
export function freeAt(solids: readonly Box[], x: number, y: number, o: WalkOpts): boolean {
  const hw = o.feet.w / 2;
  return !blockedBox(solids, x - hw, y - o.feet.h, x + hw, y, o.bounds.w, o.bounds.h);
}

/**
 * How far the box (l, t, r, b) can travel along x toward `d` (signed) before
 * it meets a solid or the room's edge. A solid the box already overlaps does
 * not count: it cannot be walked into, only out of.
 */
function sweepX(solids: readonly Box[], l: number, t: number, r: number, b: number, d: number, W: number): number {
  if (d > 0) {
    let lim = Math.min(d, W - r);
    for (const s of solids) {
      if (t >= s.y + s.h - EPS || b <= s.y + EPS) continue;
      const gap = s.x - r;
      if (gap >= -EPS && gap < lim) lim = gap;
    }
    return Math.max(0, lim);
  }
  let lim = Math.min(-d, l);
  for (const s of solids) {
    if (t >= s.y + s.h - EPS || b <= s.y + EPS) continue;
    const gap = l - (s.x + s.w);
    if (gap >= -EPS && gap < lim) lim = gap;
  }
  return -Math.max(0, lim);
}
function sweepY(solids: readonly Box[], l: number, t: number, r: number, b: number, d: number, H: number): number {
  if (d > 0) {
    let lim = Math.min(d, H - b);
    for (const s of solids) {
      if (l >= s.x + s.w - EPS || r <= s.x + EPS) continue;
      const gap = s.y - b;
      if (gap >= -EPS && gap < lim) lim = gap;
    }
    return Math.max(0, lim);
  }
  let lim = Math.min(-d, t);
  for (const s of solids) {
    if (l >= s.x + s.w - EPS || r <= s.x + EPS) continue;
    const gap = t - (s.y + s.h);
    if (gap >= -EPS && gap < lim) lim = gap;
  }
  return -Math.max(0, lim);
}

/** Whole-px offsets out to SETTLE_R, nearest first (built on first use). */
const SETTLE_R = 96;
let rings: Int16Array | null = null;
function settleOffsets(): Int16Array {
  if (rings) return rings;
  const pts: [number, number][] = [];
  for (let dy = -SETTLE_R; dy <= SETTLE_R; dy++) for (let dx = -SETTLE_R; dx <= SETTLE_R; dx++) if (dx || dy) pts.push([dx, dy]);
  pts.sort((a, b) => a[0] * a[0] + a[1] * a[1] - (b[0] * b[0] + b[1] * b[1]));
  rings = new Int16Array(pts.length * 2);
  pts.forEach((p, i) => {
    rings![i * 2] = p[0];
    rings![i * 2 + 1] = p[1];
  });
  return rings;
}

/**
 * The nearest spot to (x, y) where the feet can stand: (x, y) itself when it
 * is free. Null if there is none within reach (three tiles).
 */
export function settle(solids: readonly Box[], x: number, y: number, o: WalkOpts): { x: number; y: number } | null {
  if (freeAt(solids, x, y, o)) return { x, y };
  // solids have whole-px edges, so the nearest free spots sit on whole px
  const bx = Math.round(x), by = Math.round(y);
  const off = settleOffsets();
  for (let i = 0; i < off.length; i += 2) {
    const nx = bx + off[i], ny = by + off[i + 1];
    if (freeAt(solids, nx, ny, o)) return { x: nx, y: ny };
  }
  return null;
}

/**
 * Walk the feet from (x, y) by (dx, dy). Each axis moves on its own, so the
 * walker slides along whatever stops the other one.
 */
export function walk(solids: readonly Box[], x: number, y: number, dx: number, dy: number, o: WalkOpts): Walked {
  const hw = o.feet.w / 2, fh = o.feet.h, W = o.bounds.w, H = o.bounds.h;
  let freed = false;
  if (blockedBox(solids, x - hw, y - fh, x + hw, y, W, H)) {
    const p = settle(solids, x, y, o);
    if (p) {
      x = p.x;
      y = p.y;
      freed = true;
    }
  }
  const ax = dx ? sweepX(solids, x - hw, y - fh, x + hw, y, dx, W) : 0;
  x += ax;
  const ay = dy ? sweepY(solids, x - hw, y - fh, x + hw, y, dy, H) : 0;
  y += ay;
  let leftX = Math.abs(dx) - Math.abs(ax), leftY = Math.abs(dy) - Math.abs(ay);
  let hitX = leftX > EPS, hitY = leftY > EPS;

  const give = o.assist;
  if (give && hitX && !hitY && Math.abs(dy) <= Math.abs(dx) * STRAIGHT) {
    // walking across, stopped by a corner: step up or down round it
    const sx = dx > 0 ? 1 : -1;
    const l = x - hw, t = y - fh, r = x + hw, b = y;
    let top = Infinity, bottom = -Infinity;
    for (const s of solids) {
      if (t >= s.y + s.h - EPS || b <= s.y + EPS) continue;
      if (Math.abs(sx > 0 ? s.x - r : l - (s.x + s.w)) > TOUCH) continue;
      top = Math.min(top, s.y);
      bottom = Math.max(bottom, s.y + s.h);
    }
    if (top < Infinity) {
      const clear = (shift: number): boolean => {
        if (Math.abs(shift) < EPS || Math.abs(shift) > give.y + EPS) return false;
        if (Math.abs(sweepY(solids, l, t, r, b, shift, H) - shift) > EPS) return false;
        return Math.abs(sweepX(solids, l, t + shift, r, b + shift, sx, W)) > 0.5;
      };
      const up = clear(top - b) ? top - b : 0, down = clear(bottom - t) ? bottom - t : 0;
      // take the way he is already leaning, else the shorter one
      const shift = up && down ? (dy > EPS ? down : dy < -EPS ? up : -up <= down ? up : down) : up || down;
      if (shift) {
        const go = Math.min(Math.abs(shift), leftX);
        y += Math.sign(shift) * go;
        leftX -= go;
        if (go >= Math.abs(shift) - EPS && leftX > EPS) {
          const more = sweepX(solids, x - hw, y - fh, x + hw, y, sx * leftX, W);
          x += more;
          leftX -= Math.abs(more);
        }
        hitX = leftX > EPS && go < EPS;
      }
    }
  } else if (give && hitY && !hitX && Math.abs(dx) <= Math.abs(dy) * STRAIGHT) {
    // walking up or down, stopped by a corner: step sideways round it
    const sy = dy > 0 ? 1 : -1;
    const l = x - hw, t = y - fh, r = x + hw, b = y;
    let left = Infinity, right = -Infinity;
    for (const s of solids) {
      if (l >= s.x + s.w - EPS || r <= s.x + EPS) continue;
      if (Math.abs(sy > 0 ? s.y - b : t - (s.y + s.h)) > TOUCH) continue;
      left = Math.min(left, s.x);
      right = Math.max(right, s.x + s.w);
    }
    if (left < Infinity) {
      const clear = (shift: number): boolean => {
        if (Math.abs(shift) < EPS || Math.abs(shift) > give.x + EPS) return false;
        if (Math.abs(sweepX(solids, l, t, r, b, shift, W) - shift) > EPS) return false;
        return Math.abs(sweepY(solids, l + shift, t, r + shift, b, sy, H)) > 0.5;
      };
      const toL = clear(left - r) ? left - r : 0, toR = clear(right - l) ? right - l : 0;
      const shift = toL && toR ? (dx > EPS ? toR : dx < -EPS ? toL : -toL <= toR ? toL : toR) : toL || toR;
      if (shift) {
        const go = Math.min(Math.abs(shift), leftY);
        x += Math.sign(shift) * go;
        leftY -= go;
        if (go >= Math.abs(shift) - EPS && leftY > EPS) {
          const more = sweepY(solids, x - hw, y - fh, x + hw, y, sy * leftY, H);
          y += more;
          leftY -= Math.abs(more);
        }
        hitY = leftY > EPS && go < EPS;
      }
    }
  }
  return { x, y, hitX, hitY, freed };
}

// ---------- the player's step ----------
export interface Walker {
  x: number;
  y: number;
  dir: Dir;
  moving: boolean;
  speed: number;
}
/** What the step remembers between frames, so the figure neither twitches nor marches on the spot. */
export interface DriveState {
  /** Seconds spent pushing with nothing giving way. */
  stall: number;
  /** Seconds spent sliding along something while facing another way. */
  slide: number;
  /** The way he is sliding, if he is. */
  going: Dir | null;
}
export function newDrive(): DriveState {
  return { stall: 0, slide: 0, going: null };
}
/** Pushing at something that does not give, the walker stands still after this long (seconds). */
export const STALL_AFTER = 0.12;
/** Sliding along a wall, the walker turns to face the way he is really going after this long (seconds). */
export const SLIDE_TURN_AFTER = 0.09;
/** One axis has to out-push the other by this much before the walker turns to face it. */
const TURN_BIAS = 1.2;

/**
 * One frame of walking. (vx, vy) is the direction asked for (any length),
 * `mag` how hard the stick is pushed (0..1). Moves `p`, faces it and sets
 * `p.moving`; returns true while a direction is being asked for.
 */
export function drive(solids: readonly Box[], p: Walker, vx: number, vy: number, mag: number, dt: number, st: DriveState, o: WalkOpts): boolean {
  if (!(mag > 0.06) || (!vx && !vy)) {
    p.moving = false;
    st.stall = 0;
    st.slide = 0;
    st.going = null;
    return false;
  }
  const len = Math.hypot(vx, vy);
  const sp = p.speed * dt * 60 * mag;
  const r = walk(solids, p.x, p.y, (vx / len) * sp, (vy / len) * sp, o);
  const mx = r.x - p.x, my = r.y - p.y;
  p.x = r.x;
  p.y = r.y;

  // face the way he is pushing. Close to a diagonal both ways are right, so he
  // keeps the one he has (no flicker as a stick hovers around 45 degrees)
  const ax = Math.abs(vx), ay = Math.abs(vy);
  const across: Dir = vx < 0 ? "left" : "right", along: Dir = vy < 0 ? "up" : "down";
  let face: Dir;
  if (ax > ay * TURN_BIAS) face = across;
  else if (ay > ax * TURN_BIAS) face = along;
  else face = p.dir === across || p.dir === along ? p.dir : ax > ay ? across : along;
  // sliding along something, he turns to the way he is really going
  let going: Dir | null = null;
  if (!r.freed) {
    if (r.hitY && !r.hitX && Math.abs(mx) > EPS) going = across;
    else if (r.hitX && !r.hitY && Math.abs(my) > EPS) going = along;
  }
  // a new slide starts its own count: off one thing and straight onto another, he does not flick round and back
  if (going !== st.going) {
    st.going = going;
    st.slide = 0;
  }
  if (going && going !== face) {
    st.slide += dt;
    if (st.slide >= SLIDE_TURN_AFTER) face = going;
  } else st.slide = 0;
  p.dir = face;

  // pushing at something that will not give: stand, do not march on the spot
  if (!r.freed && Math.hypot(mx, my) < sp * 0.02) st.stall += dt;
  else st.stall = 0;
  p.moving = st.stall < STALL_AFTER;
  return true;
}

// ---------- doors ----------
export interface DoorBox extends Box {
  to: string;
}
/** The door trigger the feet are standing on, if any. */
export function doorUnder<T extends Box>(doors: readonly T[], x: number, y: number, feet: Feet): T | null {
  // the middle of the feet box
  const py = y - feet.h / 2;
  for (const d of doors) {
    if (x >= d.x && x < d.x + d.w && py >= d.y && py < d.y + d.h) return d;
  }
  return null;
}
/** A walker who has just arrived on a door stays put until he steps off it. */
export interface DoorGuard {
  on: boolean;
}
/** The door to go through this frame, or null. */
export function doorStep<T extends Box>(doors: readonly T[], x: number, y: number, feet: Feet, guard: DoorGuard): T | null {
  const d = doorUnder(doors, x, y, feet);
  if (!d) {
    guard.on = false;
    return null;
  }
  return guard.on ? null : d;
}

/**
 * A doorway cut through a room's bottom wall: the gap runs from x0 to x1 and
 * the floor meets the wall at y. Walking down into the gap leads out of the
 * room; coming back in, the feet land at (x, inY).
 */
export interface FloorDoor {
  x: number;
  x0: number;
  x1: number;
  y: number;
  inY: number;
}
/** How far past the wall line the feet must reach to be out through the doorway (px). */
export const DOORWAY_DEPTH = 8;
/** Standing in the mouth of the doorway: feet wholly inside the gap, past the wall line. */
export function inDoorway(door: FloorDoor, x: number, y: number, feet: Feet): boolean {
  return x - feet.w / 2 >= door.x0 - 1 && x + feet.w / 2 <= door.x1 + 1 && y >= door.y + DOORWAY_DEPTH;
}
/** Where a walker stands after coming in through the doorway: on the floor inside, clear of it. */
export function doorwayArrival(door: FloorDoor): { x: number; y: number } {
  return { x: door.x, y: door.inY };
}
