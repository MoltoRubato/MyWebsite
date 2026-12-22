/* ============================================================
   PATH — the way across a room for a walker who was told where
   to go and not how: a click on the floor, or on somebody to
   talk to.

   The floor is searched on a grid of spots a few px apart (A*).
   Each spot is tested with the rule the walk itself uses
   (move.ts freeAt, the same feet box), so a route never asks for
   a step the walk would refuse. The route is then pulled tight:
   a spot is dropped wherever the walker can go straight on to a
   later one. A place nobody can stand on, or that nothing leads
   to, gives the nearest spot that can be reached.

   `steer` follows a route a frame at a time. It only says which
   way to push and how hard; the walk itself (move.ts drive) does
   the rest, so the figure turns, slides and stops as it does
   under the keys.

   Pure numbers (no DOM): path.test.ts walks the real rooms with
   it. The island has a space of its own (yard/route.ts).
   ============================================================ */
import { freeAt, type Box, type WalkOpts } from "./move";

export interface Pt {
  x: number;
  y: number;
}

/** Where a walker may stand, and the grid of spots a route is searched on. */
export interface Space {
  /** How far apart the grid's spots are. */
  cell: number;
  /** The first spot, and how many there are across and down. */
  x0: number;
  y0: number;
  cols: number;
  rows: number;
  /** May the walker stand at (x, y)? */
  free(x: number, y: number): boolean;
  /** May he go in a straight line from a to b? */
  clear(ax: number, ay: number, bx: number, by: number): boolean;
}

export interface Route {
  /** The spots to walk to, in order (where he starts is not one of them). */
  pts: Pt[];
  /** It ends on the spot asked for. False: on the nearest one he can get to. */
  exact: boolean;
}

/** As in move.ts: edges that only touch do not collide. */
const EPS = 1e-6;
/**
 * Room px between the grid's spots. The room audit (collision.test.ts) allows no passage with less than
 * 4 px to spare, and a solid is never thinner than the feet box, so a grid this fine finds every way through.
 */
const ROOM_CELL = 4;
/** A place that cannot be stood on is swapped for the nearest open spot within this many cells of it. */
const SETTLE_CELLS = 40;
const DIAG = Math.SQRT2;

/** Does the segment from (ax, ay) along (dx, dy) pass through the box l..r, t..b? */
function crosses(ax: number, ay: number, dx: number, dy: number, l: number, t: number, r: number, b: number): boolean {
  let t0 = 0, t1 = 1;
  if (dx === 0) {
    if (ax < l || ax > r) return false;
  } else {
    const a = (l - ax) / dx, c = (r - ax) / dx;
    t0 = Math.max(t0, Math.min(a, c));
    t1 = Math.min(t1, Math.max(a, c));
    if (t0 > t1) return false;
  }
  if (dy === 0) {
    if (ay < t || ay > b) return false;
  } else {
    const a = (t - ay) / dy, c = (b - ay) / dy;
    t0 = Math.max(t0, Math.min(a, c));
    t1 = Math.min(t1, Math.max(a, c));
    if (t0 > t1) return false;
  }
  return true;
}

/** A room as a walker with these feet finds it: its solid boxes, and its edges. */
export function roomSpace(solids: readonly Box[], o: WalkOpts): Space {
  const hw = o.feet.w / 2, fh = o.feet.h, W = o.bounds.w, H = o.bounds.h;
  return {
    cell: ROOM_CELL,
    x0: 0,
    y0: 0,
    cols: Math.floor(W / ROOM_CELL) + 1,
    rows: Math.floor(H / ROOM_CELL) + 1,
    free: (x, y) => freeAt(solids, x, y, o),
    clear(ax, ay, bx, by) {
      // (inside the room at both ends is inside it all the way)
      if (Math.min(ax, bx) < hw - EPS || Math.max(ax, bx) > W - hw + EPS || Math.min(ay, by) < fh - EPS || Math.max(ay, by) > H + EPS) return false;
      const dx = bx - ax, dy = by - ay;
      // the feet point may not enter a solid grown by the feet box (along its edge is fine: touching is not a hit)
      for (const s of solids) if (crosses(ax, ay, dx, dy, s.x - hw + EPS, s.y + EPS, s.x + s.w + hw - EPS, s.y + s.h + fh - EPS)) return false;
      return true;
    },
  };
}

/** A min-heap of grid spots by their score. */
class Heap {
  private n: number[] = [];
  private f: number[] = [];
  get size(): number {
    return this.n.length;
  }
  push(node: number, score: number): void {
    const n = this.n, f = this.f;
    let i = n.length;
    n.push(node);
    f.push(score);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (f[p] <= score) break;
      n[i] = n[p];
      f[i] = f[p];
      i = p;
    }
    n[i] = node;
    f[i] = score;
  }
  pop(): number {
    const n = this.n, f = this.f, top = n[0];
    const node = n.pop()!, score = f.pop()!;
    const len = n.length;
    if (len) {
      let i = 0;
      for (;;) {
        let c = i * 2 + 1;
        if (c >= len) break;
        if (c + 1 < len && f[c + 1] < f[c]) c++;
        if (f[c] >= score) break;
        n[i] = n[c];
        f[i] = f[c];
        i = c;
      }
      n[i] = node;
      f[i] = score;
    }
    return top;
  }
}

/**
 * The way from `from` to `to`. Null only when the walker has nowhere to go at all (he is shut in). `limit`
 * caps the spots looked at: past it the route goes as near as it had got.
 */
export function findPath(sp: Space, from: Pt, to: Pt, limit = Infinity): Route | null {
  const { cell, x0, y0, cols, rows } = sp;
  const N = cols * rows;
  const X = (n: number): number => x0 + (n % cols) * cell, Y = (n: number): number => y0 + Math.floor(n / cols) * cell;
  const known = new Uint8Array(N); // 0: not looked at yet, 1: open floor, 2: not
  const open = (n: number): boolean => {
    if (!known[n]) known[n] = sp.free(X(n), Y(n)) ? 1 : 2;
    return known[n] === 1;
  };
  /** The open spot of the grid nearest to p, looking out to `reach` cells; -1 if there is none. */
  const spotNear = (p: Pt, reach: number): number => {
    const ci = Math.round((p.x - x0) / cell), cj = Math.round((p.y - y0) / cell);
    let best = -1, bestD = Infinity;
    for (let r = 0; r <= reach; r++) {
      // (a ring this far out holds nothing nearer than what has been found)
      if ((r - 1) * cell > bestD) break;
      for (let j = cj - r; j <= cj + r; j++) {
        if (j < 0 || j >= rows) continue;
        const edge = j === cj - r || j === cj + r;
        for (let i = ci - r; i <= ci + r; i += edge ? 1 : 2 * r || 1) {
          if (i < 0 || i >= cols) continue;
          const n = j * cols + i, d = Math.hypot(X(n) - p.x, Y(n) - p.y);
          if (d < bestD && open(n)) {
            best = n;
            bestD = d;
          }
        }
      }
    }
    return best;
  };

  // (far from any floor there is no spot to make for: the search then runs out, and ends as near as it got)
  const goal = spotNear(to, SETTLE_CELLS);
  const gi = goal < 0 ? Math.round((to.x - x0) / cell) : goal % cols, gj = goal < 0 ? Math.round((to.y - y0) / cell) : Math.floor(goal / cols);
  const guess = (n: number): number => {
    const dx = Math.abs((n % cols) - gi), dy = Math.abs(Math.floor(n / cols) - gj);
    return cell * (Math.max(dx, dy) + (DIAG - 1) * Math.min(dx, dy));
  };

  const cost = new Float32Array(N).fill(Infinity);
  const prev = new Int32Array(N).fill(-1);
  const done = new Uint8Array(N);
  const heap = new Heap();
  // he sets out for the grid from wherever he stands: any spot beside him that he can walk straight to
  const ci = Math.floor((from.x - x0) / cell), cj = Math.floor((from.y - y0) / cell);
  for (let r = 1; r <= 2 && !heap.size; r++)
    for (let j = cj - r + 1; j <= cj + r; j++)
      for (let i = ci - r + 1; i <= ci + r; i++) {
        if (i < 0 || j < 0 || i >= cols || j >= rows) continue;
        const n = j * cols + i;
        if (!open(n) || !sp.clear(from.x, from.y, X(n), Y(n))) continue;
        cost[n] = Math.hypot(X(n) - from.x, Y(n) - from.y);
        heap.push(n, cost[n] + guess(n));
      }
  if (!heap.size) return null;

  let near = -1, nearD = Infinity, seen = 0, found = false;
  while (heap.size) {
    const n = heap.pop();
    if (done[n]) continue;
    done[n] = 1;
    const d = Math.hypot(X(n) - to.x, Y(n) - to.y);
    if (d < nearD) {
      near = n;
      nearD = d;
    }
    if (n === goal) {
      found = true;
      break;
    }
    if (++seen > limit) break;
    const i = n % cols, j = Math.floor(n / cols);
    const l = i > 0 && open(n - 1), r = i < cols - 1 && open(n + 1), u = j > 0 && open(n - cols), b = j < rows - 1 && open(n + cols);
    const step = (m: number, len: number): void => {
      if (done[m]) return;
      const c = cost[n] + len;
      if (c >= cost[m]) return;
      cost[m] = c;
      prev[m] = n;
      heap.push(m, c + guess(m));
    };
    if (l) step(n - 1, cell);
    if (r) step(n + 1, cell);
    if (u) step(n - cols, cell);
    if (b) step(n + cols, cell);
    // (across a corner only with open floor on both sides of it: no clipping one)
    if (l && u && open(n - cols - 1)) step(n - cols - 1, cell * DIAG);
    if (r && u && open(n - cols + 1)) step(n - cols + 1, cell * DIAG);
    if (l && b && open(n + cols - 1)) step(n + cols - 1, cell * DIAG);
    if (r && b && open(n + cols + 1)) step(n + cols + 1, cell * DIAG);
  }

  const end = found ? goal : near;
  const pts: Pt[] = [];
  for (let n = end; n >= 0; n = prev[n]) pts.push({ x: X(n), y: Y(n) });
  pts.push({ x: from.x, y: from.y });
  pts.reverse();
  // the last few px, off the grid, to the very spot asked for
  let exact = false;
  if (found && sp.free(to.x, to.y) && sp.clear(X(goal), Y(goal), to.x, to.y)) {
    exact = true;
    if (to.x !== X(goal) || to.y !== Y(goal)) pts.push({ x: to.x, y: to.y });
  }
  return { pts: pullTight(sp, pts), exact };
}

/** Drop every spot the walker can pass by: from each one kept, straight to the furthest he can reach in a line. */
function pullTight(sp: Space, pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  let a = 0;
  while (a < pts.length - 1) {
    let b = pts.length - 1;
    while (b > a + 1 && !sp.clear(pts[a].x, pts[a].y, pts[b].x, pts[b].y)) b--;
    out.push(pts[b]);
    a = b;
  }
  return out;
}

/** A route being walked: its spots, the one he is heading for, and the frames spent right beside it without turning it. */
export interface Trip {
  pts: Pt[];
  i: number;
  wait: number;
}
export function newTrip(route: Route): Trip {
  return { pts: route.pts, i: 0, wait: 0 };
}
export interface Push {
  vx: number;
  vy: number;
  /** How hard to push, 0..1: the last step is as long as what is left. */
  mag: number;
}
/** The weakest push the walk answers to (move.ts drive ignores a stick under 0.06). */
const MIN_PUSH = 0.07;
/** Frames a walker may spend right beside a corner of the route, unable to stand on it, before he goes on regardless. */
const CORNER_WAIT = 3;
/**
 * Which way to push this frame to follow the trip through `sp` from (x, y). `step` is how far a full push carries
 * him this frame and `near` how close to the end counts as there. Writes the push into `out`; false once he has arrived.
 */
export function steer(sp: Space, trip: Trip, x: number, y: number, step: number, near: number, out: Push): boolean {
  const last = trip.pts.length - 1;
  for (; trip.i <= last; trip.i++, trip.wait = 0) {
    const p = trip.pts[trip.i], dx = p.x - x, dy = p.y - y, d = Math.hypot(dx, dy);
    if (trip.i === last) {
      if (d <= near) continue;
    } else if (d <= step) {
      // A corner is turned as soon as the way on from here is clear, in his stride. Until it is he walks onto the
      // corner itself, the last step as long as what is left: the next stretch is clear from there, and from a hair
      // short of it he could be left pushing at the thing he is going round.
      const q = trip.pts[trip.i + 1];
      if (sp.clear(x, y, q.x, q.y)) continue;
      // (closer than the weakest push reaches he goes a hair past it; and he does not dither there)
      if (d < MIN_PUSH * step && ++trip.wait > CORNER_WAIT) continue;
    }
    out.vx = dx / d;
    out.vy = dy / d;
    out.mag = Math.min(1, Math.max(MIN_PUSH, d / step));
    return true;
  }
  return false;
}
