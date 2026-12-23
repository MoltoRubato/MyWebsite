/* ============================================================
   ENTITIES — player + NPCs with ambient behavior.
   Position model: (x,y) = feet point = center-bottom of the
   32x64 sprite. Collision box is a small rect at the feet.
   ============================================================ */
import { FRONT_DOOR, canStand } from "./world";
import { COLS, ROWS, TS } from "./core/constants";
import type { Behavior, Dir, GameObject, NPC, Pet, Player, Region, Room, RoomKey, ActivityKind } from "./core/types";
import { settle, type WalkOpts } from "./core/move";
import { solids, spawn, spawnFrom, type Spawn } from "./hitboxes";

// Collision footprint = a small box at the character's FEET (the bottom of
// the sprite). (x,y) is the feet point; the box sits just above it.
export const FEET_W = 16;
export const FEET_H = 8;
/**
 * How the player's feet travel through a room (core/move): flush stops,
 * sliding, and a small corner assist. Only the room's solid boxes count: NPCs
 * and pets are not obstacles (the player walks past them), so none of them can
 * ever pin him in a corner or block a doorway.
 */
export const WALK: WalkOpts = {
  feet: { w: FEET_W, h: FEET_H },
  bounds: { w: COLS * TS, h: ROWS * TS },
  assist: { x: 6, y: 4 },
};

export function makePlayer(): Player {
  return { char: "char_Player", x: 15 * TS + 16, y: 9 * TS + 30, dir: "down", moving: false, frame: 0, animT: 0, speed: 1.7 };
}

/** Collision check for a feet point. */
export function freeAt(room: RoomKey, x: number, y: number): boolean {
  return canStand(room, x - FEET_W / 2, y - FEET_H, FEET_W, FEET_H);
}

/**
 * The opening cinematic: the player walks in through the lounge's front door,
 * from the doorway (feet at `from`) up to `to`, then turns to face the room.
 */
export const INTRO_WALK = { x: FRONT_DOOR.x, from: FRONT_DOOR.y + 25, to: 352 };

/**
 * Where the player stands on entering a room: just inside the door back to
 * `fromKey` when he walked in from there, else the room's spawn point. Always
 * open floor: a spot that ends up inside a solid (a spawn dragged there in the
 * level editor) gives way to the nearest floor.
 */
export function arrival(roomKey: RoomKey, fromKey?: RoomKey): Spawn {
  let sp = fromKey ? spawnFrom(roomKey, fromKey) : null;
  if (sp && !freeAt(roomKey, sp.x, sp.y)) sp = null;
  if (!sp) sp = spawn(roomKey);
  const p = settle(solids(roomKey), sp.x, sp.y, WALK);
  return p && (p.x !== sp.x || p.y !== sp.y) ? { ...sp, x: p.x, y: p.y } : sp;
}

interface NpcSpec {
  char: string;
  name?: string;
  tx: number;
  ty: number;
  dir?: Dir;
  behavior?: Behavior;
  speed?: number;
  region?: Region;
  interact?: ActivityKind;
  hint?: string;
}

function makeNPC(spec: NpcSpec): NPC {
  return {
    char: "char_" + spec.char,
    key: spec.char,
    name: spec.name || spec.char,
    x: spec.tx * TS + 16,
    y: spec.ty * TS + TS - 2,
    homeX: spec.tx * TS + 16,
    homeY: spec.ty * TS + TS - 2,
    dir: spec.dir || "down",
    moving: false,
    frame: 0,
    animT: 0,
    behavior: spec.behavior || "idle",
    speed: spec.speed || 0.9,
    region: spec.region,
    interact: spec.interact,
    hint: spec.hint,
    state: "pause",
    timer: 1 + Math.random() * 2,
    tx: 0,
    ty: 0,
    watchDir: spec.dir || "down",
    bob: Math.random() * 6.28,
  };
}

// NPC placement per room. Every NPC wanders within a region (tile bounds);
// interactive NPCs keep a tighter region so they linger near their station.
const NPCS: Record<RoomKey, NpcSpec[]> = {
  lounge: [
    // Bob keeps to the floor left of the coffee table (the table, its stools and the TV console are one solid block),
    // west of the way in from the front door, so nobody walking in runs into him
    { char: "Bob", name: "Bob", tx: 12, ty: 10, dir: "right", behavior: "wander", speed: 0.8, region: { x0: 11, y0: 9, x1: 12, y1: 11 } },
    { char: "Dino", name: "Dino", tx: 13, ty: 8, dir: "left", behavior: "wander", speed: 0.85, region: { x0: 12, y0: 7, x1: 14, y1: 9 } },
  ],
  gym: [
    { char: "Girl", name: "Amelia", tx: 12, ty: 9, dir: "down", behavior: "wander", speed: 0.85, region: { x0: 8, y0: 6, x1: 13, y1: 9 }, interact: "rack" },
    { char: "Gojo", name: "Gojo", tx: 20, ty: 8, dir: "left", behavior: "wander", speed: 0.85, region: { x0: 17, y0: 6, x1: 21, y1: 9 }, interact: "workout" },
  ],
  // Drod's region starts a row lower so he never out-nears the chess-table anchor
  game: [{ char: "Drod", name: "Drod", tx: 16, ty: 10, dir: "down", behavior: "wander", speed: 0.8, region: { x0: 13, y0: 10, x1: 17, y1: 11 }, interact: "chess" }],
  music: [
    { char: "Alex", name: "Alex", tx: 9, ty: 7, dir: "down", behavior: "wander", speed: 0.85, region: { x0: 8, y0: 6, x1: 11, y1: 8 }, interact: "music" },
    // DJ hangs out mid-room, between the piano and the big rug — far enough
    // from the piano anchor (522,408) that he never steals its interaction
    { char: "DJ", name: "DJ", tx: 15, ty: 10, dir: "left", behavior: "wander", speed: 0.85, region: { x0: 14, y0: 9, x1: 15, y1: 10 }, interact: "music" },
  ],
};

interface ObjSpec {
  type: string;
  name: string;
  tx?: number;
  ty?: number;
  px?: number;
  py?: number;
  hint: string;
  sprite?: string;
  markerY?: number;
}
// Interactable objects (non-NPC). The speaker is the jukebox trigger (animated
// sprite, see game.ts render). TV and pool table use a world-px anchor (px/py)
// on the floor in front of them, with markerY floating the prompt up.
const OBJECTS: Partial<Record<RoomKey, ObjSpec[]>> = {
  gym: [
    // the dumbbell rack at the top-left wall hosts the re-racking puzzle
    { type: "rack", name: "Weight rack", px: 225, py: 170, hint: "Re-rack the weights", markerY: 88 },
    // the wall mirror, used from the top edge of the mats below it (low enough that Amelia, who never wanders
    // above y 222, is never the nearer one there): shadowboxing in it is the webcam boxing game, so it opens that project
    { type: "mirror", name: "Mirror", px: 336, py: 172, hint: "Shadowbox in the mirror", markerY: 90 },
  ],
  lounge: [
    // anchored at the front of the coffee table: you work the TV from the floor in front of it
    { type: "tv", name: "TV", px: 544, py: 394, hint: "Turn on TV", markerY: 122 },
    // the book pile by the shelf (trigger sits up-left of it, per taste)
    { type: "guestbook", name: "Guestbook", px: 535, py: 203, hint: "Sign the guestbook", markerY: 46 },
    // the front door, the doorway in the bottom wall (world.ts FRONT_DOOR): walk down into it, or press the key in front of it
    { type: "yard", name: "Front door", px: FRONT_DOOR.x, py: FRONT_DOOR.y + 8, hint: "Step outside", markerY: 92 },
  ],
  music: [
    { type: "music", name: "Speaker", tx: 13, ty: 12, hint: "Open jukebox", sprite: "speaker" },
    // anchored at the keyboard end of the painted grand piano — far enough
    // left that DJ's wander region (x>=17 tiles) can never out-near it
    { type: "piano", name: "Grand piano", px: 522, py: 408, hint: "Play the piano", markerY: 110 },
  ],
  game: [
    { type: "pool", name: "Pool table", px: 354, py: 430, hint: "Play pool", markerY: 104 },
    // the plain wooden table beside the chess table hosts the card game
    { type: "poker", name: "Card table", px: 350, py: 300, hint: "Play poker", markerY: 100 },
    // the chess board itself is playable too (Drod still offers it in dialogue)
    { type: "chess", name: "Chess table", px: 510, py: 297, hint: "Play chess", markerY: 96 },
    // a small, subtle button on a little wooden stand by the doorway's short wall
    { type: "redbutton", name: "Red button", px: 568, py: 442, hint: "Do not press", markerY: 40 },
  ],
};

interface PetSpec {
  kind: string;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  hint: string;
}
// Pets — critters you can walk up to and pet. Placed in world px (like the
// hand-traced lounge hitboxes) so they dodge the furniture. (x,y) = feet/base.
const PETS: Partial<Record<RoomKey, PetSpec[]>> = {
  lounge: [
    { kind: "dog", name: "Mimi", x: 405, y: 270, w: 32, h: 42, hint: "Pet Mimi" },
    { kind: "cat", name: "Batman", x: 625, y: 260, w: 32, h: 30, hint: "Pet Batman" },
  ],
};

export function makePet(spec: PetSpec): Pet {
  return { ...spec, state: "idle", frame: 0, animT: 0, petTimer: 0, petDur: 2.0, idleFps: 5, petFps: 6 };
}
/** Begin the petting animation (only from idle, matching the original). */
export function petStart(p: Pet): void {
  if (!p || p.state !== "idle") return;
  p.state = "petted";
  p.petTimer = p.petDur;
  p.animT = 0;
  p.frame = 0;
}
/** Advance a pet's animation + petting timer for one tick. */
export function stepPet(p: Pet, dt: number): void {
  p.animT += dt;
  if (p.state === "petted") {
    p.petTimer -= dt;
    if (p.petTimer <= 0) {
      p.state = "idle";
      p.animT = 0;
      p.frame = 0;
    }
  }
  const fps = p.state === "petted" ? p.petFps : p.idleFps;
  p.frame = Math.floor(p.animT * fps);
}

export function buildRoom(roomKey: RoomKey): Room {
  const npcs = (NPCS[roomKey] || []).map(makeNPC);
  const objs: GameObject[] = (OBJECTS[roomKey] || []).map((o) => ({
    ...o,
    x: o.px != null ? o.px : o.tx! * TS + 16,
    y: o.py != null ? o.py : o.ty! * TS + TS - 2,
  }));
  const pets = (PETS[roomKey] || []).map(makePet);
  return { npcs, objs, pets };
}

/** Whether feet can go in a straight line from (x0, y0) to (x1, y1) without meeting a solid (checked every few px). */
export function clearPath(room: RoomKey, x0: number, y0: number, x1: number, y1: number): boolean {
  const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 4));
  for (let i = 1; i <= n; i++) if (!freeAt(room, x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n)) return false;
  return true;
}

/** Advance ambient AI for one NPC. */
export function stepNPC(n: NPC, room: RoomKey, dt: number): void {
  const was = n.moving;
  n.animT += dt;
  n.bob += dt * 4;
  switch (n.behavior) {
    case "wander": {
      if (!n.region) {
        n.moving = false;
        break;
      }
      n.timer -= dt;
      if (n.state === "pause") {
        n.moving = false;
        if (n.timer <= 0) {
          const r = n.region;
          // pick a target tile inside the region that he can walk straight to (retry a few
          // times): never one across furniture, where he would set off and stop dead, and
          // never the tile he is standing on. Idle again if there is none.
          let tx = 0,
            ty = 0,
            ok = false;
          for (let i = 0; i < 10 && !ok; i++) {
            tx = r.x0 + Math.floor(Math.random() * (r.x1 - r.x0 + 1));
            ty = r.y0 + Math.floor(Math.random() * (r.y1 - r.y0 + 1));
            const gx = tx * TS + 16, gy = ty * TS + TS - 2;
            ok = Math.hypot(gx - n.x, gy - n.y) > 6 && freeAt(room, gx, gy) && clearPath(room, n.x, n.y, gx, gy);
          }
          if (ok) {
            n.tgtX = tx * TS + 16;
            n.tgtY = ty * TS + TS - 2;
            n.state = "walk";
            n.timer = 4;
            // one facing for the whole (straight) walk
            const dx = n.tgtX - n.x, dy = n.tgtY - n.y;
            n.dir = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? "left" : "right") : dy < 0 ? "up" : "down";
          } else {
            n.timer = 0.6 + Math.random() * 1.2;
          }
        }
      }
      if (n.state === "walk") {
        const dx = n.tgtX! - n.x,
          dy = n.tgtY! - n.y;
        const d = Math.hypot(dx, dy);
        const stepLen = n.speed * dt * 60;
        if (d <= stepLen || n.timer <= 0) {
          // arrived: on the spot, not a step short of it
          if (d <= stepLen && freeAt(room, n.tgtX!, n.tgtY!)) {
            n.x = n.tgtX!;
            n.y = n.tgtY!;
          }
          n.state = "pause";
          n.moving = false;
          n.timer = 1.2 + Math.random() * 2.5;
        } else if (freeAt(room, n.x + (dx / d) * stepLen, n.y + (dy / d) * stepLen)) {
          n.x += (dx / d) * stepLen;
          n.y += (dy / d) * stepLen;
          n.moving = true;
        } else {
          // (the way was clear when he set off: only a room change under him gets here) stop where he is
          n.state = "pause";
          n.moving = false;
          n.timer = 0.8 + Math.random() * 1.5;
        }
      }
      break;
    }
    case "watch": {
      // watch TV: stand, slow idle frames
      n.moving = false;
      n.dir = n.watchDir;
      break;
    }
    case "work": {
      // gym: alternate idle/active to fake reps
      n.timer -= dt;
      n.moving = Math.sin(n.bob) > 0.2;
      break;
    }
    case "box": {
      // punch the bag — animate in place
      n.moving = true;
      n.dir = n.watchDir;
      break;
    }
    case "groove": {
      // music: bob in place
      n.moving = Math.sin(n.bob * 0.7) > 0;
      n.dir = n.watchDir;
      break;
    }
    default: {
      n.moving = false;
    }
  }
  // frame animation: a walk starts on its first frame, and so does standing still again
  if (n.moving !== was) n.animT = 0;
  const fps = n.moving ? 8 : 3.5;
  n.frame = Math.floor(n.animT * fps);
}
