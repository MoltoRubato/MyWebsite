/* ============================================================
   AUTOWALK — the player walks himself in a room: to a spot on
   the floor that was clicked, to a door that was clicked, or up
   to somebody or something that was clicked, to use it.

   An order holds the route (core/path) and, each frame, says
   which way to push. The push goes into the same step the keys
   use (core/move drive), so he walks, turns, slides and stops
   as he does under the keys, and a door he walks onto takes him
   through. A walk never goes on for ever: it ends when he gets
   there, when nothing gives way under the push, or when its
   time is up.

   Pure numbers (no DOM): autowalk.test.ts sends the walker to
   everything in the real rooms.
   ============================================================ */
import * as MOVE from "./core/move";
import { findPath, newTrip, roomSpace, steer, type Pt, type Push, type Space, type Trip } from "./core/path";

/** How near the player must stand to something to use it (px). */
export const REACH = 44;
/** A walk up to something stops here: well inside its reach, so a figure that wanders on a step is still in it. */
const USE_AT = 36;
/** A walk to a spot ends this close to it (px). */
const NEAR = 0.75;
/** Pushing this long with nothing giving way, the walk looks for another way; a second time, it ends (s). */
const GIVE_UP = 0.3;
/** A figure that has wandered this far from where the route led is routed to again (px). */
const STRAYED = 12;
/** A click this close to a door's trigger, on the wall around it (nowhere to stand), means the door (px). */
const DOOR_PAD = 28;

export interface Door extends MOVE.Box {
  to: string;
}
/** Something to walk up to and use: where it stands now. */
export interface Aim<T> {
  what: T;
  at(): Pt;
  /** He only goes up to it: in reach of it he stops, and it is his to use or not. */
  stand?: boolean;
}
interface Order<T> {
  space: Space;
  trip: Trip;
  /** Where the route ends. */
  end: Pt;
  aim: Aim<T> | null;
  /** Where the aim stood when the route was made. */
  seen: Pt;
  door: Door | null;
  /** Seconds the walk may still take. */
  left: number;
  /** It has looked for another way once already. */
  retried: boolean;
}
/** What one frame of a walk came to. */
export type Step<T> =
  | { kind: "idle" }
  /** Push this way (written into the `out` given to step). */
  | { kind: "walk" }
  /** He is there: at the spot, or as near as he could get. `door` if it was a door he was sent to. */
  | { kind: "there"; door: Door | null }
  /** He is in reach of what he was sent to use. */
  | { kind: "use"; what: T };

const IDLE = { kind: "idle" } as const, WALK = { kind: "walk" } as const, THERE = { kind: "there", door: null } as const;

/** The door a click at (x, y) means, if any: on its trigger, or on the wall around it. */
export function doorAt<D extends Door>(doors: readonly D[], solids: readonly MOVE.Box[], x: number, y: number, o: MOVE.WalkOpts): D | null {
  const on = MOVE.doorUnder(doors, x, y + o.feet.h / 2, o.feet);
  if (on) return on;
  if (MOVE.freeAt(solids, x, y, o)) return null;
  let best: D | null = null, bestD = DOOR_PAD;
  for (const d of doors) {
    const dx = Math.max(d.x - x, 0, x - (d.x + d.w)), dy = Math.max(d.y - y, 0, y - (d.y + d.h)), dist = Math.hypot(dx, dy);
    if (dist < bestD) {
      best = d;
      bestD = dist;
    }
  }
  return best;
}
/** Where a walker stands to be on a door's trigger: the middle of it. */
export function doorSpot(d: MOVE.Box, o: MOVE.WalkOpts): Pt {
  return { x: d.x + d.w / 2, y: d.y + d.h / 2 + o.feet.h / 2 };
}

export class AutoWalk<T> {
  private order: Order<T> | null = null;
  constructor(private o: MOVE.WalkOpts) {}

  /** A walk is on. */
  get on(): boolean {
    return !!this.order;
  }
  /** Where the walk on order ends, for the mark on the floor (null: none, or a walk up to something). */
  get spot(): Pt | null {
    return this.order && !this.order.aim ? this.order.end : null;
  }
  /** What the walk on order leads up to. */
  get aim(): T | null {
    return this.order?.aim?.what ?? null;
  }

  private route(solids: readonly MOVE.Box[], from: Pt, to: Pt, aim: Aim<T> | null, door: Door | null): boolean {
    const space = roomSpace(solids, this.o);
    const r = findPath(space, from, to);
    if (!r) {
      this.order = null;
      return false;
    }
    const end = r.pts[r.pts.length - 1];
    let len = 0, a = from;
    for (const p of r.pts) {
      len += Math.hypot(p.x - a.x, p.y - a.y);
      a = p;
    }
    // (time for the walk at a stroll, and to spare: this is the stop for a walk that has somehow gone wrong, not a pace to keep)
    this.order = { space, trip: newTrip(r), end, aim, seen: { x: to.x, y: to.y }, door, left: 4 + len / 40, retried: this.order?.retried ?? false };
    return true;
  }
  /** Walk to (x, y): to the spot itself, to the nearest he can stand on, or through the door that is there. False if there is no way at all. */
  goTo(solids: readonly MOVE.Box[], doors: readonly Door[], from: Pt, x: number, y: number): boolean {
    this.order = null;
    const door = doorAt(doors, solids, x, y, this.o);
    return this.route(solids, from, door ? doorSpot(door, this.o) : { x, y }, null, door);
  }
  /** Walk up to something: to use it, or (aim.stand) only to stand by it. */
  goUse(solids: readonly MOVE.Box[], from: Pt, aim: Aim<T>): boolean {
    this.order = null;
    return this.route(solids, from, aim.at(), aim, null);
  }
  cancel(): void {
    this.order = null;
  }

  /**
   * One frame of the walk on order. `stall` is how long the walker has pushed with nothing giving way (move.ts
   * DriveState), `step` how far a full push carries him this frame. A "walk" writes the push into `out`.
   */
  step(solids: readonly MOVE.Box[], p: Pt, stall: number, step: number, dt: number, out: Push): Step<T> {
    if (!this.order) return IDLE;
    const aim = this.order.aim;
    if (aim) {
      const at = aim.at(), seen = this.order.seen;
      if (Math.hypot(at.x - p.x, at.y - p.y) <= USE_AT) {
        this.order = null;
        return aim.stand ? THERE : { kind: "use", what: aim.what };
      }
      if (Math.hypot(at.x - seen.x, at.y - seen.y) > STRAYED) {
        const left = this.order.left;
        if (!this.route(solids, p, at, aim, null)) return { kind: "there", door: null };
        this.order.left = left;
      }
    }
    let od = this.order;
    od.left -= dt;
    if (stall >= GIVE_UP || od.left <= 0) {
      // pushed off his line and caught on something: one fresh route from where he stands, then no more
      if (od.retried || od.left <= 0 || !this.route(solids, p, aim ? aim.at() : od.end, aim, od.door)) {
        this.order = od;
        return this.arrive(p);
      }
      od = this.order;
      od.retried = true;
    }
    if (steer(od.space, od.trip, p.x, p.y, step, NEAR, out)) return WALK;
    return this.arrive(p);
  }
  private arrive(p: Pt): Step<T> {
    const od = this.order;
    this.order = null;
    if (!od) return IDLE;
    // (as near as he could get: in reach of it or not)
    if (od.aim && !od.aim.stand) {
      const at = od.aim.at();
      if (Math.hypot(at.x - p.x, at.y - p.y) < REACH) return { kind: "use", what: od.aim.what };
    }
    return { kind: "there", door: od.door };
  }
}
