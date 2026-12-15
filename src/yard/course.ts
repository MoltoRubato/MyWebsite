/* ============================================================
   YARD / COURSE — the buoy run: a timed lap by canoe. Start at
   the flagged buoy, round the others in order, come back to the
   flag. Pure state machine; the caller keeps the best time.
   ============================================================ */

export type CoursePhase = "idle" | "armed" | "run" | "done";

export interface Course {
  phase: CoursePhase;
  /** Index (into the buoy list) of the buoy to round next; 0 = the flag, i.e. the finish. */
  next: number;
  /** Seconds on the clock. */
  t: number;
  /** Clock reading at each buoy rounded so far. */
  splits: number[];
}

export type CourseCue = { type: "go" } | { type: "buoy"; index: number; left: number } | { type: "finish"; time: number } | { type: "timeout" } | null;

/** Give up on a run that takes longer than this. */
export const COURSE_LIMIT = 240;

export function makeCourse(): Course {
  return { phase: "idle", next: 1, t: 0, splits: [] };
}

/** Line up at the flag: the clock starts with the first stroke. */
export function arm(c: Course): void {
  c.phase = "armed";
  c.next = 1;
  c.t = 0;
  c.splits = [];
}

export function cancel(c: Course): void {
  c.phase = "idle";
  c.next = 1;
  c.t = 0;
  c.splits = [];
}

/**
 * Advance the run. `paddling` starts the clock; rounding a buoy means coming
 * within `reach` tiles of it.
 */
export function stepCourse(c: Course, dt: number, x: number, z: number, paddling: boolean, buoys: { x: number; z: number }[], reach: number): CourseCue {
  if (c.phase === "armed") {
    if (!paddling) return null;
    c.phase = "run";
    return { type: "go" };
  }
  if (c.phase !== "run") return null;
  c.t += dt;
  if (c.t > COURSE_LIMIT) {
    cancel(c);
    return { type: "timeout" };
  }
  const b = buoys[c.next];
  if (Math.hypot(b.x - x, b.z - z) > reach) return null;
  c.splits.push(c.t);
  if (c.next === 0) {
    c.phase = "done";
    return { type: "finish", time: c.t };
  }
  const index = c.next;
  c.next = (c.next + 1) % buoys.length;
  return { type: "buoy", index, left: c.next === 0 ? 0 : buoys.length - c.next };
}

export type Medal = "gold" | "silver" | "bronze" | null;
/** Seconds to beat for each medal. */
export const MEDALS = { gold: 26, silver: 32, bronze: 42 };
export function medalFor(time: number): Medal {
  return time <= MEDALS.gold ? "gold" : time <= MEDALS.silver ? "silver" : time <= MEDALS.bronze ? "bronze" : null;
}

/** 34.56 -> "0:34.5" (a race clock drops the hundredths; it does not round up). */
export function formatTime(sec: number): string {
  const tenths = Math.floor(Math.max(0, sec) * 10 + 1e-6);
  const m = Math.floor(tenths / 600), s = (tenths % 600) / 10;
  return m + ":" + (s < 10 ? "0" : "") + s.toFixed(1);
}
