/* ============================================================
   TARGETS — the people, pets and things in a room that can be
   used: which one the player stands next to, which one is under
   the mouse, and where the "use me" marker floats over each.

   A target is found under the mouse by its box in the picture:
   as wide as the figure or the furniture, from the floor in
   front of it to its top. The box is turned into screen px by
   whichever view is showing (flat or 3D), so one rule serves
   both. Pure numbers (no DOM).
   ============================================================ */
import type { GameObject, NPC, Pet, Point, Room } from "./core/types";

export type Target =
  | { kind: "npc"; ref: NPC; x: number; y: number }
  | { kind: "obj"; ref: GameObject; x: number; y: number }
  | { kind: "pet"; ref: Pet; x: number; y: number };

/** Everything in the room that can be used, each where it stands now. */
export function targetsIn(R: Room): Target[] {
  const out: Target[] = [];
  R.npcs.forEach((n) => out.push({ kind: "npc", ref: n, x: n.x, y: n.y }));
  R.objs.forEach((o) => out.push({ kind: "obj", ref: o, x: o.x, y: o.y }));
  (R.pets || []).forEach((p) => out.push({ kind: "pet", ref: p, x: p.x, y: p.y }));
  return out;
}
/** The target nearest to (x, y) within `reach` px of it. */
export function nearestTarget(R: Room, x: number, y: number, reach: number): Target | null {
  let best: Target | null = null, bestD = reach;
  for (const c of targetsIn(R)) {
    const d = Math.hypot(c.x - x, c.y - y);
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return best;
}
/** How far above its feet point a target's "use me" marker floats (px). */
export function markerOffset(t: Target): number {
  if (t.kind === "npc") return 66;
  if (t.kind === "pet") return (t.ref.h || 30) + 8;
  if (t.ref.markerY != null) return t.ref.markerY;
  return t.ref.sprite === "speaker" ? 64 : 30;
}

/** A target's box in the room's picture: `half` px to each side of its point, `up` px over it and `down` px of floor in front. */
interface Reach {
  half: number;
  up: number;
  down: number;
  /** The box's middle is this far to the side of the target's point (px). */
  dx?: number;
}
/** A figure: its sprite, 32 px wide and 64 tall over the feet, and a little floor under them. */
const FIGURE: Reach = { half: 16, up: 62, down: 6 };
/**
 * The furniture, by what it is. A thing's point is the floor in front of it where the player stands to use it
 * (entities.ts OBJECTS), so the box runs from there up over the thing itself.
 */
const THINGS: Record<string, Reach> = {
  tv: { half: 44, up: 116, down: 4 },
  guestbook: { half: 24, up: 44, down: 8, dx: 14 },
  yard: { half: 32, up: 14, down: 28 },
  rack: { half: 62, up: 84, down: 4 },
  music: { half: 20, up: 58, down: 6 },
  piano: { half: 62, up: 104, down: 4, dx: 22 },
  pool: { half: 84, up: 98, down: 4, dx: 26 },
  poker: { half: 44, up: 94, down: 4 },
  chess: { half: 40, up: 90, down: 4 },
  redbutton: { half: 14, up: 44, down: 4 },
};
function reachOf(t: Target): Reach {
  if (t.kind === "npc") return FIGURE;
  if (t.kind === "pet") return { half: t.ref.w / 2, up: t.ref.h, down: 6 };
  return THINGS[t.ref.type] ?? { half: 24, up: markerOffset(t) - 6, down: 6 };
}
/** The box as the 2D picture has it: left, top, right, bottom in room px. */
export function boxOf(t: Target): { l: number; t: number; r: number; b: number } {
  const k = reachOf(t), x = t.x + (k.dx ?? 0);
  return { l: x - k.half, t: t.y - k.up, r: x + k.half, b: t.y + k.down };
}

/** A room point `h` px over the floor, in screen px, in the view that shows. */
export type Project = (x: number, y: number, h: number) => Point;

/**
 * The target under the screen point (sx, sy), or null. Where boxes overlap, the one in front (lowest in the
 * room) has it. The box stands on the floor at the target's depth and lies on the floor in front of it.
 */
export function targetAt(R: Room, project: Project, sx: number, sy: number): Target | null {
  let best: Target | null = null;
  for (const t of targetsIn(R)) {
    const k = reachOf(t), x = t.x + (k.dx ?? 0);
    let l = Infinity, r = -Infinity, top = Infinity, bot = -Infinity;
    for (const [px, py, h] of [[x - k.half, t.y, k.up], [x + k.half, t.y, k.up], [x - k.half, t.y + k.down, 0], [x + k.half, t.y + k.down, 0]]) {
      const q = project(px, py, h);
      l = Math.min(l, q.x);
      r = Math.max(r, q.x);
      top = Math.min(top, q.y);
      bot = Math.max(bot, q.y);
    }
    if (sx < l || sx > r || sy < top || sy > bot) continue;
    if (!best || t.y > best.y) best = t;
  }
  return best;
}
/** The same thing, wherever it stands now. */
export function sameTarget(a: Target | null, b: Target | null): boolean {
  return a === b || (!!a && !!b && a.ref === b.ref);
}
