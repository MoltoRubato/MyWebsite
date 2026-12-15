/* ============================================================
   The room audit: can the player ever get stuck?

   Every room's floor is sampled px by px. From every spot the
   feet can stand, each of the 8 directions is held down and the
   walk is run through the same code the game runs (core/move).
   A spot is flagged when:
     island   it is floor the player cannot reach, or cannot leave
     narrow   it lies in a gap with under 4px to spare: one that
              takes pixel-perfect steering to enter or leave
     frozen   no direction gets him anywhere
     gap      he stops short of what is in his way
     corner   he stops dead on a corner he only clipped
     jitter   he moves back and forth, or his facing or his walk
              cycle flickers, while one direction is held
   Then every way into a room is checked (each door both ways,
   the front door from the island, map travel, the intro walk):
   the arrival spot is open floor, and holding the key takes the
   player through a door the first time, with no dead zone
   beside the frame and no trip straight back.

   Set COLLIDE_DUMP=<file.json> to write the flagged spots out
   (handy for drawing them over the room art while tuning boxes).
   ============================================================ */
import { describe, expect, it } from "vitest";
import * as HB from "./hitboxes";
import * as EN from "./entities";
import * as M from "./core/move";
import { FRONT_DOOR } from "./world";
import { COLS, ROWS, TS } from "./core/constants";
import type { Dir, RoomKey } from "./core/types";

const W = COLS * TS, H = ROWS * TS;
const ROOM_KEYS: RoomKey[] = ["lounge", "gym", "game", "music"];
const O = EN.WALK;
const SPEED = EN.makePlayer().speed;
/** A passage needs this much room to spare beyond the feet box, in px. */
const SPARE = 4;
const DIRS8: readonly (readonly [number, number])[] = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];
const VEC: Record<Dir, readonly [number, number]> = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
const OPPOSITE: Record<Dir, Dir> = { up: "down", down: "up", left: "right", right: "left" };

interface Flag {
  kind: string;
  x: number;
  y: number;
  note?: string;
}
interface Audit {
  room: RoomKey;
  free: Uint8Array;
  main: Uint8Array;
  flags: Flag[];
}
const at = (x: number, y: number): number => y * (W + 1) + x;

/** Where the feet can stand (whole px), and which of that the player can reach from the room's spawn. */
function survey(room: RoomKey): { free: Uint8Array; main: Uint8Array } {
  const solids = HB.solids(room);
  const free = new Uint8Array((W + 1) * (H + 1));
  for (let y = 0; y <= H; y++) for (let x = 0; x <= W; x++) if (M.freeAt(solids, x, y, O)) free[at(x, y)] = 1;
  const main = new Uint8Array(free.length);
  const sp = HB.spawn(room);
  const start = at(Math.round(sp.x), Math.round(sp.y));
  if (free[start]) {
    const stack = [start];
    main[start] = 1;
    while (stack.length) {
      const p = stack.pop()!;
      for (const q of [p - 1, p + 1, p - (W + 1), p + (W + 1)]) {
        if (q < 0 || q >= free.length || main[q] || !free[q]) continue;
        main[q] = 1;
        stack.push(q);
      }
    }
  }
  return { free, main };
}

interface Run {
  x: number;
  y: number;
  /** Where the last frame started. */
  prevX: number;
  prevY: number;
  jitter: string | null;
}
/** Two turns, or a step one way and then the other, closer together than this read as a twitch (seconds). */
const TWITCH = 0.085;
/** Hold one direction from (x, y) for `frames` frames of `dt`. */
function hold(solids: readonly M.Box[], x: number, y: number, vx: number, vy: number, dt: number, frames: number): Run {
  const p: M.Walker = { x, y, dir: "down", moving: false, speed: SPEED };
  const st = M.newDrive();
  let jitter: string | null = null;
  let px = x, py = y, dir: Dir | null = null, moving = true, stops = 0;
  // when the walker last moved each way on each axis, and last turned
  const last = { xNeg: -9, xPos: -9, yNeg: -9, yPos: -9, turn: -9 };
  for (let i = 0; i < frames; i++) {
    const t = i * dt;
    px = p.x;
    py = p.y;
    M.drive(solids, p, vx, vy, 1, dt, st, O);
    const mx = p.x - px, my = p.y - py;
    if (mx < 0) last.xNeg = t;
    if (mx > 0) last.xPos = t;
    if (my < 0) last.yNeg = t;
    if (my > 0) last.yPos = t;
    if ((mx < 0 && t - last.xPos < TWITCH) || (mx > 0 && t - last.xNeg < TWITCH)) jitter = "steps left and right";
    if ((my < 0 && t - last.yPos < TWITCH) || (my > 0 && t - last.yNeg < TWITCH)) jitter = "steps up and down";
    if (dir && p.dir !== dir) {
      if (t - last.turn < TWITCH) jitter = "facing flickers";
      last.turn = t;
    }
    dir = p.dir;
    if (p.moving && !moving) jitter = "walk cycle restarts";
    if (!p.moving && moving) stops++;
    moving = p.moving;
  }
  if (stops > 1) jitter = "walk cycle flickers";
  return { x: p.x, y: p.y, prevX: px, prevY: py, jitter };
}

function audit(room: RoomKey): Audit {
  const all = HB.solids(room);
  const { free, main } = survey(room);
  const flags: Flag[] = [];

  // ---- floor the player cannot reach (or, standing there, could not leave) ----
  for (let y = 0; y <= H; y++) for (let x = 0; x <= W; x++) if (free[at(x, y)] && !main[at(x, y)]) flags.push({ kind: "island", x, y });

  // ---- passages with next to no room to spare ----
  const runX = new Uint16Array(free.length), runY = new Uint16Array(free.length);
  for (let y = 0; y <= H; y++) {
    for (let x = 0; x <= W; x++) {
      if (!main[at(x, y)]) continue;
      let e = x;
      while (e + 1 <= W && main[at(e + 1, y)]) e++;
      for (let k = x; k <= e; k++) runX[at(k, y)] = e - x;
      x = e;
    }
  }
  for (let x = 0; x <= W; x++) {
    for (let y = 0; y <= H; y++) {
      if (!main[at(x, y)]) continue;
      let e = y;
      while (e + 1 <= H && main[at(x, e + 1)]) e++;
      for (let k = y; k <= e; k++) runY[at(x, k)] = e - y;
      y = e;
    }
  }
  for (let y = 0; y <= H; y++) {
    for (let x = 0; x <= W; x++) {
      const p = at(x, y);
      if (!main[p]) continue;
      if (runX[p] < SPARE) flags.push({ kind: "narrow", x, y, note: `${O.feet.w + runX[p]}px wide` });
      else if (runY[p] < SPARE) flags.push({ kind: "narrow", x, y, note: `${O.feet.h + runY[p]}px deep` });
    }
  }

  // ---- hold each direction from every spot ----
  const sim = (x: number, y: number, dt: number, frames: number): void => {
    const reach = SPEED * 60 * dt * frames + 24;
    let best = 0;
    for (const [vx, vy] of DIRS8) {
      // only the solids this walk can come near
      const x0 = Math.min(x, x + vx * reach) - 24, x1 = Math.max(x, x + vx * reach) + 24;
      const y0 = Math.min(y, y + vy * reach) - 24, y1 = Math.max(y, y + vy * reach) + 24;
      const solids = all.filter((s) => s.x < x1 && s.x + s.w > x0 && s.y < y1 && s.y + s.h > y0);
      const r = hold(solids, x, y, vx, vy, dt, frames);
      best = Math.max(best, Math.hypot(r.x - x, r.y - y));
      const tag = `holding ${vx},${vy} at ${Math.round(1 / dt)}fps`;
      if (r.jitter) flags.push({ kind: "jitter", x, y, note: `${r.jitter}, ${tag}` });
      if (!M.freeAt(all, r.x, r.y, O)) flags.push({ kind: "gap", x, y, note: `ended inside a solid, ${tag}` });
      // stopped on an axis: whatever stopped him must be right there (x moves first, from where the frame began)
      const stoppedX = !!vx && r.x === r.prevX, stoppedY = !!vy && r.y === r.prevY;
      if (stoppedX && M.freeAt(all, r.x + vx, r.prevY, O)) flags.push({ kind: "gap", x, y, note: `stops short in x, ${tag}` });
      if (stoppedY && M.freeAt(all, r.x, r.y + vy, O)) flags.push({ kind: "gap", x, y, note: `stops short in y, ${tag}` });
      // stopped walking straight: no way round within the corner assist's reach
      if (stoppedX && !vy && r.y === r.prevY) {
        for (const side of [-1, 1]) {
          for (let s = 1; s <= O.assist!.y; s++) {
            if (!M.freeAt(all, r.x, r.y + side * s, O)) break;
            if (M.freeAt(all, r.x + vx, r.y + side * s, O)) {
              flags.push({ kind: "corner", x, y, note: `${s}px ${side < 0 ? "up" : "down"} would clear it, ${tag}` });
              break;
            }
          }
        }
      }
      if (stoppedY && !vx && r.x === r.prevX) {
        for (const side of [-1, 1]) {
          for (let s = 1; s <= O.assist!.x; s++) {
            if (!M.freeAt(all, r.x + side * s, r.y, O)) break;
            if (M.freeAt(all, r.x + side * s, r.y + vy, O)) {
              flags.push({ kind: "corner", x, y, note: `${s}px ${side < 0 ? "left" : "right"} would clear it, ${tag}` });
              break;
            }
          }
        }
      }
    }
    if (best < 2) flags.push({ kind: "frozen", x, y, note: `at ${Math.round(1 / dt)}fps` });
  };
  for (let y = 0; y <= H; y += 2) for (let x = 0; x <= W; x += 2) if (main[at(x, y)]) sim(x, y, 1 / 60, 34);
  // a slow machine takes big steps: the same must hold at 20fps (off the 2px grid, so odd spots get a turn too)
  for (let y = 1; y <= H; y += 4) for (let x = 1; x <= W; x += 4) if (main[at(x, y)]) sim(x, y, 1 / 20, 12);

  return { room, free, main, flags };
}

const audits = new Map<RoomKey, Audit>();
const auditOf = (room: RoomKey): Audit => {
  let a = audits.get(room);
  if (!a) audits.set(room, (a = audit(room)));
  return a;
};
/** Open floor with a few px to spare on every side, reachable, and not on a door's trigger. */
function openFloor(room: RoomKey, x: number, y: number, spare = 3): string | null {
  const solids = HB.solids(room);
  if (!M.freeAt(solids, x, y, O)) return "inside a solid";
  for (const [dx, dy] of DIRS8) if (!M.freeAt(solids, x + dx * spare, y + dy * spare, O)) return `within ${spare}px of a solid`;
  if (!auditOf(room).main[at(Math.round(x), Math.round(y))]) return "cut off from the room";
  if (M.doorUnder(HB.doors(room), x, y, O.feet)) return "on a door trigger";
  return null;
}
function summary(flags: Flag[]): string {
  const by = new Map<string, Flag[]>();
  flags.forEach((f) => by.set(f.kind, [...(by.get(f.kind) ?? []), f]));
  return [...by].map(([k, v]) => `${k} x${v.length} (e.g. ${v.slice(0, 4).map((f) => `${f.x},${f.y}${f.note ? " " + f.note : ""}`).join("; ")})`).join("\n");
}

describe.each(ROOM_KEYS)("room audit: %s", (room) => {
  it("has no spot where the player gets stuck, snags or jitters", { timeout: 120_000 }, async () => {
    const a = auditOf(room);
    const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env;
    if (env?.COLLIDE_DUMP) {
      const fs = (await import(/* @vite-ignore */ String("node:fs"))) as { writeFileSync(p: string, d: string): void };
      fs.writeFileSync(env.COLLIDE_DUMP.replace(/(\.json)?$/, `.${room}.json`), JSON.stringify({ room, flags: a.flags }));
    }
    // the audit really walked the room: a spawn inside a solid would leave it with nothing to check
    let cells = 0;
    for (let i = 0; i < a.main.length; i++) cells += a.main[i];
    expect(cells, `${room}: reachable floor, in px`).toBeGreaterThan(12_000);
    expect(a.flags.length, summary(a.flags)).toBe(0);
  });

  it("puts every arrival on open floor", () => {
    const bad: string[] = [];
    const check = (what: string, x: number, y: number): void => {
      const why = openFloor(room, x, y);
      if (why) bad.push(`${what} at ${x},${y}: ${why}`);
    };
    // map travel, and (in the lounge) where the game starts
    const sp = HB.spawn(room);
    check("spawn", sp.x, sp.y);
    expect(EN.arrival(room)).toEqual(sp);
    // through each door from the room on its far side
    for (const from of ROOM_KEYS) {
      if (!HB.doors(room).some((d) => d.to === from)) continue;
      const side = HB.spawnFrom(room, from)!;
      check(`arriving from ${from}`, side.x, side.y);
      expect(EN.arrival(room, from), `arriving from ${from} falls back to the room spawn`).toEqual(side);
    }
    if (room === "lounge") {
      // the opening walk: in through the front door, straight up from the doorway, with nothing checking for solids on the way
      const w = EN.INTRO_WALK;
      expect(M.inDoorway(FRONT_DOOR, w.x, w.from, O.feet), "the opening walk starts in the doorway").toBe(true);
      for (let y = w.from; y >= w.to; y--) check(`intro walk at y=${y}`, w.x, y);
      // in from the island through the front door: on the floor inside, not in the doorway
      const b = M.doorwayArrival(FRONT_DOOR);
      check("in through the front door", b.x, b.y);
      expect(M.inDoorway(FRONT_DOOR, b.x, b.y, O.feet)).toBe(false);
    }
    expect(bad, bad.join("\n")).toEqual([]);
  });

  it("keeps everyone who lives there on open floor", () => {
    const solids = HB.solids(room);
    const R = EN.buildRoom(room);
    for (const n of R.npcs) {
      expect(M.freeAt(solids, n.x, n.y, O), `${n.name} starts inside a solid`).toBe(true);
      expect(auditOf(room).main[at(n.x, n.y)], `${n.name} starts cut off from the room`).toBe(1);
      // somewhere to wander to
      const r = n.region!;
      let spots = 0;
      for (let ty = r.y0; ty <= r.y1; ty++) for (let tx = r.x0; tx <= r.x1; tx++) if (M.freeAt(solids, tx * TS + 16, ty * TS + TS - 2, O)) spots++;
      expect(spots, `${n.name} has nowhere to wander`).toBeGreaterThanOrEqual(2);
    }
  });
});

describe("doors", () => {
  /** The way a walker faces to go through a door, from where it sits in the room. */
  const through = (d: HB.Door): Dir => (d.w >= d.h ? (d.y + d.h / 2 < H / 2 ? "up" : "down") : d.x + d.w / 2 < W / 2 ? "left" : "right");
  /** Hold `dir` from (x, y) until a door takes the walker, or `secs` run out. */
  const walkTo = (room: RoomKey, x: number, y: number, dir: Dir, dt: number, secs: number, guard = false): { door: HB.Door | null; p: M.Walker; t: number } => {
    const p: M.Walker = { x, y, dir, moving: false, speed: SPEED };
    const st = M.newDrive(), g: M.DoorGuard = { on: guard };
    const [vx, vy] = VEC[dir];
    for (let t = 0; t < secs; t += dt) {
      M.drive(HB.solids(room), p, vx, vy, 1, dt, st, O);
      const door = M.doorStep(HB.doors(room), p.x, p.y, O.feet, g);
      if (door) return { door, p, t };
    }
    return { door: null, p, t: secs };
  };

  for (const room of ROOM_KEYS) {
    for (const d of HB.doors(room)) {
      const to = d.to as RoomKey;
      const dir = through(d);
      const [vx, vy] = VEC[dir];

      it(`${room} -> ${to}: walking ${dir} into it goes through first time, from anywhere in the doorway`, () => {
        for (const dt of [1 / 60, 1 / 20]) {
          let crossed = 0;
          // start 40px back from the trigger, at every px across the doorway and well past both jambs
          for (let o = -30; o <= (vx ? d.h : d.w) + 30; o++) {
            const x = vx ? (vx < 0 ? d.x + d.w + 40 : d.x - 40) : d.x + o;
            const y = (vy ? (vy < 0 ? d.y + d.h + 40 : d.y - 40) : d.y + o) + O.feet.h / 2;
            if (!M.freeAt(HB.solids(room), x, y, O)) continue;
            const r = walkTo(room, x, y, dir, dt, 3);
            if (r.door) {
              expect(r.door.to).toBe(to);
              crossed++;
              continue;
            }
            // stopped without going through: fine against the wall beside the door, never in the doorway itself
            const across = vx ? r.p.y - O.feet.h / 2 : r.p.x;
            const lo = vx ? d.y : d.x, hi = lo + (vx ? d.h : d.w);
            expect(across < lo || across >= hi, `dead zone: stuck at ${r.p.x},${r.p.y} in front of the ${room} -> ${to} door (from ${x},${y} at ${Math.round(1 / dt)}fps)`).toBe(true);
          }
          // the doorway is not a slot: plenty of starts get through
          expect(crossed).toBeGreaterThanOrEqual(Math.min(vx ? d.h : d.w, 40));
        }
      });

      it(`${room} -> ${to}: lands clear of the door, walks on, and can turn straight back`, () => {
        const land = EN.arrival(to, room);
        const side = HB.spawnFrom(to, room);
        expect(side, `${to} has no door back to ${room}`).not.toBeNull();
        expect(land).toEqual(side);
        expect(land.face).toBe(dir);
        for (const dt of [1 / 60, 1 / 20]) {
          // still holding the key that brought him here: he walks on into the room, and no door takes him
          const on = walkTo(to, land.x, land.y, dir, dt, 0.5, true);
          expect(on.door, `walking on ${dir} into ${to} from ${room} hits a door`).toBeNull();
          expect(Math.hypot(on.p.x - land.x, on.p.y - land.y), `blocked just inside ${to} coming from ${room}`).toBeGreaterThan(24);
          // turning round takes him straight back
          const back = walkTo(to, land.x, land.y, OPPOSITE[dir], dt, 1.5, true);
          expect(back.door?.to, `turning back ${OPPOSITE[dir]} in ${to} does not return to ${room}`).toBe(room);
          expect(back.t).toBeLessThan(0.8);
        }
      });
    }
  }

  it("nothing behind a door trigger: a walker who slips past one still cannot leave the room", () => {
    for (const room of ROOM_KEYS) {
      const { main } = auditOf(room);
      for (const d of HB.doors(room)) {
        const dir = through(d);
        const [vx, vy] = VEC[dir];
        // the far edge of the trigger: nowhere to stand more than a feet box beyond it
        for (let o = 0; o < (vx ? d.h : d.w); o++) {
          const x = vx ? (vx < 0 ? d.x - O.feet.w : d.x + d.w + O.feet.w) : d.x + o;
          const y = vy ? (vy < 0 ? d.y - O.feet.h : d.y + d.h + 2 * O.feet.h) : d.y + o;
          if (x < 0 || y < 0 || x > W || y > H) continue;
          expect(main[at(x, y)], `floor behind the ${room} -> ${d.to} door at ${x},${y}`).toBe(0);
        }
      }
    }
  });

  it("the front door: reachable from the room, and walking down into it from anywhere across it goes out", () => {
    const solids = HB.solids("lounge");
    const { main } = auditOf("lounge");
    const land = M.doorwayArrival(FRONT_DOOR);
    // the doorway is floor the player can walk to from the rest of the room
    expect(main[at(FRONT_DOOR.x, FRONT_DOOR.y + 20)], "the doorway is cut off from the room").toBe(1);
    expect(main[at(land.x, land.y)], "the arrival spot is cut off from the room").toBe(1);
    for (const dt of [1 / 60, 1 / 20]) {
      // start on the floor above the rim (up to 30px back from it), at every px across the gap (a few px clipped by a jamb are stepped round)
      for (let x = FRONT_DOOR.x0 + 2; x <= FRONT_DOOR.x1 - 2; x++) {
        let y = FRONT_DOOR.y;
        while (y > FRONT_DOOR.y - 30 && M.freeAt(solids, x, y - 1, O)) y--;
        expect(FRONT_DOOR.y - y, `no floor above the doorway at x=${x}`).toBeGreaterThan(4);
        const p: M.Walker = { x, y, dir: "down", moving: false, speed: SPEED };
        const st = M.newDrive();
        let out = false;
        for (let t = 0; t < 1.2 && !out; t += dt) {
          M.drive(solids, p, 0, 1, 1, dt, st, O);
          // (what game.ts checks each frame while the key is held)
          out = M.inDoorway(FRONT_DOOR, p.x, p.y, O.feet);
          // and no room door steals the step on the way
          expect(M.doorUnder(HB.doors("lounge"), p.x, p.y, O.feet)).toBeNull();
        }
        expect(out, `walking down at x=${x} (${Math.round(1 / dt)}fps) stops at ${p.x},${p.y}, short of the doorway`).toBe(true);
      }
    }
    // beside the gap, the rim is wall: nobody gets out through it
    for (const x of [FRONT_DOOR.x0 - 20, FRONT_DOOR.x1 + 20]) {
      const p: M.Walker = { x, y: FRONT_DOOR.y - 20, dir: "down", moving: false, speed: SPEED };
      if (!M.freeAt(solids, p.x, p.y, O)) continue;
      const st = M.newDrive();
      for (let i = 0; i < 90; i++) M.drive(solids, p, 0, 1, 1, 1 / 60, st, O);
      expect(p.y, `walked through the rim at x=${x}`).toBeLessThanOrEqual(FRONT_DOOR.y);
    }
    // coming in: walking on up into the room from the arrival spot is clear, and the doorway is right behind
    const p: M.Walker = { x: land.x, y: land.y, dir: "up", moving: false, speed: SPEED };
    const st = M.newDrive();
    for (let i = 0; i < 30; i++) M.drive(solids, p, 0, -1, 1, 1 / 60, st, O);
    expect(land.y - p.y).toBeGreaterThan(40);
    const q: M.Walker = { x: land.x, y: land.y, dir: "down", moving: false, speed: SPEED };
    let back = -1;
    for (let i = 0; i < 90 && back < 0; i++) {
      M.drive(solids, q, 0, 1, 1, 1 / 60, M.newDrive(), O);
      if (M.inDoorway(FRONT_DOOR, q.x, q.y, O.feet)) back = i;
    }
    expect(back, "turning round does not lead back out").toBeGreaterThanOrEqual(0);
  });
});

describe("lounge: the way round the tv", () => {
  it("from the corner by the coat rack, up past the console's east end to the music studio, without going round the tv", () => {
    // flood the floor east of the console's left end only: the long way round (west of the tv) is shut out
    const { free } = auditOf("lounge");
    const door = HB.doors("lounge").find((d) => d.to === "music")!;
    const start = at(610, 411);
    expect(free[start], "the corner by the coat rack is not floor").toBe(1);
    const seen = new Uint8Array(free.length);
    seen[start] = 1;
    const stack = [start];
    let reached = false;
    while (stack.length && !reached) {
      const p = stack.pop()!;
      const x = p % (W + 1), y = (p - x) / (W + 1);
      if (M.doorUnder([door], x, y, O.feet)) reached = true;
      for (const q of [p - 1, p + 1, p - (W + 1), p + (W + 1)]) {
        const qx = q % (W + 1);
        if (q < 0 || q >= free.length || seen[q] || !free[q] || qx < 560) continue;
        seen[q] = 1;
        stack.push(q);
      }
    }
    expect(reached).toBe(true);
  });
});

describe("core/move", () => {
  const o: M.WalkOpts = { feet: { w: 16, h: 8 }, bounds: { w: 400, h: 300 }, assist: { x: 6, y: 4 } };
  const wall: M.Box = { x: 200, y: 0, w: 50, h: 300 };
  const table: M.Box = { x: 100, y: 100, w: 60, h: 40 };

  it("stops flush against a wall at any frame rate, and stays put", () => {
    for (const step of [0.3, 1.7, 5.1, 40]) {
      let x = 150.37, y = 50;
      for (let i = 0; i < 200; i++) ({ x, y } = M.walk([wall], x, y, step, 0, o));
      expect(x).toBe(192); // feet box right edge on the wall's face
      const again = M.walk([wall], x, y, step, 0, o);
      expect(again.x).toBe(192);
      expect(again.hitX).toBe(true);
    }
  });

  it("never tunnels through a thin solid, however big the step", () => {
    const rail: M.Box = { x: 0, y: 150, w: 400, h: 5 };
    const r = M.walk([rail], 100, 100, 0, 200, o);
    expect(r.y).toBe(150);
    expect(r.hitY).toBe(true);
  });

  it("slides along a wall when pushed into it at an angle", () => {
    const r = M.walk([wall], 192, 50, 1.2, 1.2, o);
    expect(r.x).toBe(192);
    expect(r.y).toBeCloseTo(51.2);
    expect(r.hitX).toBe(true);
    expect(r.hitY).toBe(false);
  });

  it("rounds a corner it only clips, and stops at one it hits square on", () => {
    // walking up at the table's bottom edge, the feet overlapping its right end by 4px
    let x = 164, y = 160;
    for (let i = 0; i < 40; i++) ({ x, y } = M.walk([table], x, y, 0, -1.7, o));
    expect(x).toBe(168); // stepped right, clear of the corner
    expect(y).toBeLessThan(120); // and carried on up past it
    // overlapping by 10px: that is the table, not its corner
    x = 158;
    y = 160;
    for (let i = 0; i < 40; i++) ({ x, y } = M.walk([table], x, y, 0, -1.7, o));
    expect(x).toBe(158);
    expect(y).toBe(148);
    // walking right at its left side, clipping the top corner by 3px
    x = 80;
    y = 103;
    for (let i = 0; i < 40; i++) ({ x, y } = M.walk([table], x, y, 1.7, 0, o));
    expect(y).toBe(100);
    expect(x).toBeGreaterThan(110);
  });

  it("does not step round a corner into a second solid", () => {
    const post: M.Box = { x: 160, y: 100, w: 12, h: 60 }; // closes the way round the table's right end
    let x = 164, y = 180;
    for (let i = 0; i < 40; i++) ({ x, y } = M.walk([table, post], x, y, 0, -1.7, o));
    expect(x).toBe(164);
    expect(y).toBe(168);
  });

  it("puts a walker who starts inside a solid back on the nearest floor", () => {
    expect(M.freeAt([table], 130, 120, o)).toBe(false);
    const p = M.settle([table], 130, 139, o)!;
    expect(M.freeAt([table], p.x, p.y, o)).toBe(true);
    expect(p).toEqual({ x: 130, y: 148 });
    const r = M.walk([table], 130, 139, 0, 0, o);
    expect(r.freed).toBe(true);
    expect(M.freeAt([table], r.x, r.y, o)).toBe(true);
  });

  it("faces the way it slides, and stands still when nothing gives", () => {
    const top: M.Box = { x: 0, y: 0, w: 400, h: 40 };
    const p: M.Walker = { x: 100, y: 48, dir: "down", moving: false, speed: 1.7 };
    const st = M.newDrive();
    // up and right against the top wall: slides right, and turns to face right
    for (let i = 0; i < 12; i++) M.drive([top, wall], p, 1, -1, 1, 1 / 60, st, o);
    expect(p.y).toBe(48);
    expect(p.x).toBeGreaterThan(110);
    expect(p.dir).toBe("right");
    expect(p.moving).toBe(true);
    // on into the corner: nothing gives, so he stops walking on the spot
    for (let i = 0; i < 120; i++) M.drive([top, wall], p, 1, -1, 1, 1 / 60, st, o);
    expect(p.x).toBe(192);
    expect(p.moving).toBe(false);
    // and walks again the moment he turns away
    M.drive([top, wall], p, -1, 0, 1, 1 / 60, st, o);
    expect(p.moving).toBe(true);
    expect(p.dir).toBe("left");
  });

  it("sliding off one thing and straight onto another does not flick the facing round and back", () => {
    // down-right onto a low rail (slides right), off its end and into a block (slides down)
    const rail: M.Box = { x: 100, y: 163, w: 51, h: 7 };
    const block: M.Box = { x: 167, y: 96, w: 44, h: 83 };
    const p: M.Walker = { x: 149, y: 160, dir: "down", moving: false, speed: 1.7 };
    const st = M.newDrive();
    const turns: number[] = [];
    for (let i = 0; i < 40; i++) {
      const was = p.dir;
      M.drive([rail, block], p, 1, 1, 1, 1 / 60, st, o);
      if (p.dir !== was) turns.push(i);
    }
    expect(p.y).toBeGreaterThan(180); // he got past both
    for (let i = 1; i < turns.length; i++) expect((turns[i] - turns[i - 1]) / 60).toBeGreaterThanOrEqual(M.SLIDE_TURN_AFTER);
  });

  it("holds a diagonal's facing steady as the stick wobbles around 45 degrees", () => {
    const p: M.Walker = { x: 100, y: 200, dir: "right", moving: false, speed: 1.7 };
    const st = M.newDrive();
    for (const [vx, vy] of [[1, -0.9], [0.9, -1], [1, -1.1], [1, -0.95]]) {
      M.drive([], p, vx, vy, 1, 1 / 60, st, o);
      expect(p.dir).toBe("right");
    }
    M.drive([], p, 0.5, -1, 1, 1 / 60, st, o);
    expect(p.dir).toBe("up");
  });

  it("a door takes a walker once, and not again until he has stepped off it", () => {
    const doors = [{ x: 0, y: 100, w: 20, h: 60, to: "next" }];
    const g: M.DoorGuard = { on: false };
    expect(M.doorStep(doors, 30, 130, o.feet, g)).toBeNull();
    expect(M.doorStep(doors, 12, 130, o.feet, g)?.to).toBe("next");
    g.on = true; // just arrived on it
    expect(M.doorStep(doors, 12, 130, o.feet, g)).toBeNull();
    expect(M.doorStep(doors, 30, 130, o.feet, g)).toBeNull();
    expect(M.doorStep(doors, 12, 130, o.feet, g)?.to).toBe("next");
  });
});
