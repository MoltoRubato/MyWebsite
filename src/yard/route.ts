/* ============================================================
   The island's side of a walk ordered with a click (the rooms'
   side is autowalk.ts): a route over the island and through its
   water, found by the same search (core/path.ts), and the push
   to follow it with, frame by frame. The body it pushes is the
   island's own (move.ts): it wades, swims, and hops where it
   would for a stick. Pure numbers (no DOM).
   ============================================================ */
import { findPath, newTrip, steer, type Push, type Space, type Trip } from "../core/path";
import * as L from "./layout";
import { roomAt } from "./move";

/** Tiles between the grid's spots: finer than the narrowest way between two things out here. */
const CELL = 0.5;
/** A route keeps this much further from things than a body must (tiles), so the walker does not scrape along them. */
const SPARE = 0.1;
/** How many spots one search looks at: enough to cross the island. Past it the walk goes as far as the search got. */
const LOOK = 12000;
/** How close to the end of the route counts as there (tiles): he lets go of the push here and comes to rest. */
const NEAR = 0.3;
/**
 * At the end of a route that stops short of open ground he asked for (the water under the dock, the far side of
 * the fence), he leans on toward it this long: the island's own hop (move.ts LEAN) takes him over, if there is one.
 */
const LEAN_FOR = 0.6;
/** With no headway for this long the walk is off (seconds), and a hop may send it looking for a new way this often. */
const STUCK_AFTER = 0.7;
const HOPS = 3;
/**
 * A walk with more than this still to go is run (tiles), and run until this much is left: there is a lot of ground
 * out here, and he comes up to the spot at a walk, so he stops on it as he does without the run.
 */
const RUN_FROM = 4;
const RUN_UNTIL = 1.5;

export interface Spot {
  x: number;
  z: number;
}

/** The island as a walker finds it, with the canoe where it lies now (`hulls`). */
export function islandSpace(hulls: L.Solid[]): Space {
  const free = (x: number, z: number): boolean => L.lakeR(x, z) < 0.97 && roomAt(x, z, hulls, L.BODY + SPARE);
  return {
    cell: CELL,
    x0: L.LAKE.x - L.LAKE.rx,
    y0: L.LAKE.z - L.LAKE.rz,
    cols: Math.floor((2 * L.LAKE.rx) / CELL) + 1,
    rows: Math.floor((2 * L.LAKE.rz) / CELL) + 1,
    free,
    clear(ax, ay, bx, by) {
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / (CELL / 2)));
      for (let i = 1; i <= n; i++) if (!free(ax + ((bx - ax) * i) / n, ay + ((by - ay) * i) / n)) return false;
      return true;
    },
  };
}

export class IslandWalk {
  private space: Space | null = null;
  private trip: Trip | null = null;
  private to: Spot | null = null;
  private last: Spot | null = null;
  private exact = false;
  private lean = 0;
  private hops = 0;
  private hopping = false;
  private stuck = 0;
  private left = 0;
  private seen: Spot = { x: 0, z: 0 };
  private running = false;

  get on(): boolean {
    return !!this.trip;
  }
  /** Where the walk on order ends (null: none). */
  get end(): Spot | null {
    return this.trip ? this.last : null;
  }
  /** What he was sent to (null: none). */
  get goal(): Spot | null {
    return this.trip ? this.to : null;
  }
  /** He leans on toward open ground the route could not reach (see LEAN_FOR). */
  get leaning(): boolean {
    return !!this.trip && this.lean > 0;
  }

  /** Walk (or swim) from `from` to (x, z), or as near as there is a way. False if he has nowhere to go at all. */
  go(hulls: L.Solid[], from: Spot, x: number, z: number): boolean {
    this.hops = 0;
    this.running = false;
    return this.route(hulls, from, { x, z });
  }
  private route(hulls: L.Solid[], from: Spot, to: Spot): boolean {
    const space = islandSpace(hulls);
    const r = findPath(space, { x: from.x, y: from.z }, { x: to.x, y: to.z }, LOOK);
    if (!r) {
      this.cancel();
      return false;
    }
    const end = r.pts[r.pts.length - 1];
    let len = 0, a = { x: from.x, y: from.z };
    for (const p of r.pts) {
      len += Math.hypot(p.x - a.x, p.y - a.y);
      a = p;
    }
    this.space = space;
    this.trip = newTrip(r);
    this.to = to;
    this.last = { x: end.x, z: end.y };
    // (open ground the search could not get to: worth a lean. Something solid under the click is not.)
    this.exact = r.exact || !space.free(to.x, to.z);
    this.lean = 0;
    this.hopping = false;
    this.stuck = 0;
    this.seen = { x: from.x, z: from.z };
    // (time for it at a wade, and to spare: the stop for a walk gone wrong, not a pace to keep)
    this.left = 6 + len / 1.2;
    return true;
  }
  cancel(): void {
    this.trip = null;
    this.space = null;
  }
  /** He runs this part of the walk, from where he stands (`at`): the long middle of it, not the first steps or the last. */
  runs(at: Spot): boolean {
    const t = this.trip;
    if (!t || this.lean > 0 || t.i >= t.pts.length) return (this.running = false);
    let a = { x: at.x, y: at.z }, ahead = 0;
    for (let i = t.i; i < t.pts.length; i++) {
      ahead += Math.hypot(t.pts[i].x - a.x, t.pts[i].y - a.y);
      a = t.pts[i];
    }
    return (this.running = ahead > (this.running ? RUN_UNTIL : RUN_FROM));
  }

  /**
   * One frame. `at` is where he stands, `speed` his walking speed (tiles a second), `hop` true while the island
   * carries him through a hop. Writes the push (east and south of the world, not of the screen) into `out`.
   * False once the walk is over.
   */
  step(hulls: L.Solid[], at: Spot, speed: number, dt: number, hop: boolean, out: Push): boolean {
    if (!this.trip || !this.space || !this.to) return false;
    out.vx = out.vy = out.mag = 0;
    if (hop) {
      this.hopping = true;
      return true;
    }
    if (this.hopping) {
      // over the fence or into the lake: the rest of the way is a new route from where he came down
      this.hopping = false;
      if (++this.hops > HOPS || !this.route(hulls, at, this.to)) return this.over();
    }
    this.left -= dt;
    const gone = Math.hypot(at.x - this.seen.x, at.z - this.seen.z);
    if (gone > 0.12) {
      this.seen = { x: at.x, z: at.z };
      this.stuck = 0;
    } else if ((this.stuck += dt) > STUCK_AFTER) return this.over();
    if (this.left <= 0) return this.over();
    if (this.lean > 0) {
      const dx = this.to.x - at.x, dz = this.to.z - at.z, d = Math.hypot(dx, dz);
      if ((this.lean -= dt) <= 0 || d < NEAR) return this.over();
      out.vx = dx / d;
      out.vy = dz / d;
      out.mag = 1;
      return true;
    }
    if (steer(this.space, this.trip, at.x, at.z, speed * dt, NEAR, out)) return true;
    if (this.exact) return this.over();
    this.lean = LEAN_FOR;
    return true;
  }
  private over(): boolean {
    this.cancel();
    return false;
  }
}
