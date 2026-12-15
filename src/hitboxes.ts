/* ============================================================
   HITBOXES — free-form (pixel) collision + depth layer data.
   Data lives in world pixels (the 960x640 room space).
   Editable live via the editor (press 'H', then Edit).

   Shape per room:
     { solids: [ {x,y,w,h}, ... ],                  // collision blockers
       depth:  [ {x,y,w,h, baseY, src, label}, ...] } // Y-sorted art

   A depth box re-draws a patch of the room art, sorted against the
   player by its baseY (the object's "feet" line). The player passes
   BEHIND it when standing above baseY, IN FRONT when below. Each box
   samples BOTH <Room>_props.png and <Room>_top.png, so 'src' is
   informational only.

   Every room ships hand-traced `solids`, so the old tile-grid fallback
   (and the js/collision.js bitstrings it parsed) is gone.
   ============================================================ */
import type { Dir, RoomKey } from "./core/types";

const TS = 32;
// v5: edits saved by the editor are tied to the shipped boxes they were made on
// (`base`, a fingerprint of the defaults below). Change a shipped box and the
// shipped set wins again, so a stale saved copy can never bring old colliders
// back. Older keys (v2-v4) are not read at all.
const LS_KEY = "ryanworld_hitboxes_v5";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface DepthBox extends Rect {
  baseY: number;
  src?: string;
  label?: string;
  /** Redraw only the top layer here: the props pixels inside the rect belong to something further back. */
  topOnly?: boolean;
}
export interface Door extends Rect {
  to: string;
}
export interface Spawn {
  x: number;
  y: number;
  face: Dir;
}
export interface RoomData {
  solids: Rect[];
  depth: DepthBox[];
  doors: Door[];
  spawn: Spawn;
}

const ROOM_KEYS: RoomKey[] = ["lounge", "gym", "game", "music"];

// Entrance hitboxes (world px rects) that send the player to another room,
// + one spawn point per room. Seeded from the in-editor export; fully editable.
const SEED_DOORS: Record<RoomKey, Door[]> = {
  lounge: [
    { x: 416, y: 128, w: 96, h: 22, to: "gym" },
    { x: 224, y: 256, w: 13, h: 128, to: "game" },
    { x: 691, y: 256, w: 13, h: 128, to: "music" },
  ],
  gym: [{ x: 513, y: 367, w: 95, h: 34, to: "lounge" }],
  game: [{ x: 630, y: 255, w: 43, h: 130, to: "lounge" }],
  music: [{ x: 224, y: 223, w: 42, h: 129, to: "lounge" }],
};
const SEED_SPAWN: Record<RoomKey, Spawn> = {
  lounge: { x: 467, y: 220, face: "down" },
  gym: { x: 560, y: 343, face: "up" },
  game: { x: 605, y: 319, face: "left" },
  music: { x: 289, y: 288, face: "right" },
};

// Depth boxes — baseY is each object's feet line for Y-sorting.
const SEED_DEPTH: Record<RoomKey, DepthBox[]> = {
  lounge: [
    { x: 292, y: 144, w: 28, h: 78, baseY: 222, src: "props", label: "dining set" },
    { x: 612, y: 302, w: 22, h: 69, baseY: 368, src: "props", label: "clothing stand" },
    { x: 322, y: 352, w: 94, h: 50, baseY: 402, src: "props", label: "flower vases" },
    { x: 310, y: 225, w: 87, h: 54, baseY: 279, src: "top" },
    { x: 476, y: 272, w: 141, h: 93, baseY: 349, src: "top" },
    { x: 470, y: 365, w: 141, h: 52, baseY: 383, src: "top" },
    { x: 609, y: 202, w: 31, h: 41, baseY: 238, src: "top", topOnly: true }, // pot plant: the bookcase is behind its leaves
    { x: 516, y: 170, w: 50, h: 55, baseY: 216, src: "top" },
    { x: 384, y: 144, w: 31, h: 79, baseY: 223, src: "top" },
    { x: 319, y: 140, w: 65, h: 70, baseY: 206, src: "top" },
    { x: 610, y: 297, w: 24, h: 47, baseY: 367, src: "top" },
  ],
  gym: [
    { x: 672, y: 64, w: 32, h: 96, baseY: 160, src: "props", label: "punch bag" },
    { x: 192, y: 192, w: 32, h: 32, baseY: 224, src: "props", label: "ball" },
    { x: 704, y: 172, w: 32, h: 72, baseY: 244, src: "props", label: "co2 tank" },
    { x: 672, y: 256, w: 64, h: 64, baseY: 320, src: "props", label: "machine" },
    { x: 362, y: 124, w: 38, h: 22, baseY: 145, src: "top" }, // ball, from below the window frame down
    { x: 316, y: 279, w: 38, h: 35, baseY: 314, src: "top" }, // blue ball
    { x: 353, y: 257, w: 29, h: 25, baseY: 282, src: "top" },
    { x: 255, y: 290, w: 34, h: 28, baseY: 318, src: "top" },
    { x: 319, y: 129, w: 32, h: 26, baseY: 155, src: "top" },
    { x: 260, y: 125, w: 53, h: 23, baseY: 147, src: "top" },
    { x: 356, y: 152, w: 57, h: 20, baseY: 169, src: "top" },
    { x: 191, y: 289, w: 35, h: 17, baseY: 306, src: "top" },
  ],
  music: [
    { x: 388, y: 118, w: 56, h: 26, baseY: 144, src: "props", label: "stool" },
    { x: 224, y: 182, w: 32, h: 32, baseY: 214, src: "props", label: "wall hook" },
    { x: 453, y: 152, w: 90, h: 72, baseY: 224, src: "props", label: "drums / amps" },
    { x: 550, y: 234, w: 18, h: 54, baseY: 288, src: "props", label: "mic stand" },
    { x: 320, y: 356, w: 64, h: 55, baseY: 411, src: "props", label: "keyboard" },
    { x: 578, y: 366, w: 30, h: 50, baseY: 416, src: "props", label: "mic stand" },
    { x: 314, y: 190, w: 39, h: 37, baseY: 222, src: "top" },
    { x: 338, y: 188, w: 6, h: 2, baseY: 222, src: "top" }, // the mic's tip, above the rows it shares with the guitars
    { x: 315, y: 123, w: 68, h: 64, baseY: 185, src: "top" },
    { x: 570, y: 203, w: 42, h: 87, baseY: 290, src: "top" },
    { x: 454, y: 344, w: 54, h: 67, baseY: 411, src: "top" },
    { x: 512, y: 307, w: 57, h: 78, baseY: 385, src: "top" },
    { x: 512, y: 385, w: 56, h: 28, baseY: 413, src: "top" },
    { x: 383, y: 158, w: 30, h: 28, baseY: 186, src: "top" },
  ],
  game: [
    { x: 288, y: 140, w: 32, h: 36, baseY: 176, src: "props", label: "hanging plant" },
    { x: 352, y: 140, w: 32, h: 36, baseY: 176, src: "props", label: "hanging plant" },
    { x: 416, y: 140, w: 32, h: 36, baseY: 176, src: "props", label: "hanging plant" },
    { x: 480, y: 140, w: 32, h: 36, baseY: 176, src: "props", label: "hanging plant" },
    { x: 544, y: 140, w: 32, h: 36, baseY: 176, src: "props", label: "hanging plant" },
    { x: 289, y: 418, w: 29, h: 32, baseY: 439, src: "top" },
    { x: 281, y: 190, w: 149, h: 105, baseY: 295, src: "top" },
    { x: 435, y: 204, w: 151, h: 86, baseY: 290, src: "top" },
    { x: 460, y: 322, w: 101, h: 108, baseY: 388, src: "top" },
    { x: 296, y: 381, w: 18, h: 37, baseY: 439, src: "top" },
    { x: 560, y: 410, w: 16, h: 36, baseY: 446, src: "props", label: "button stand" },
  ],
};

// Free-form solid blockers (world px), hand-traced against the room art.
const SEED_SOLIDS: Record<RoomKey, Rect[]> = {
  lounge: [
    { x: 0, y: 0, w: 960, h: 128 },
    { x: 0, y: 128, w: 287, h: 129 },
    { x: 512, y: 128, w: 448, h: 64 },
    { x: 640, y: 192, w: 320, h: 64 },
    { x: 0, y: 256, w: 224, h: 384 },
    { x: 704, y: 256, w: 256, h: 384 },
    { x: 224, y: 384, w: 86, h: 256 },
    { x: 620, y: 385, w: 84, h: 255 }, // the bay's east wall: a 20px lane between it and the floor chair, up from the corner
    { x: 289, y: 417, w: 127, h: 223 }, // bottom wall, down to the edge: no floor behind it
    { x: 480, y: 417, w: 159, h: 223 }, // (the gap between them, x 416..480, is the front door: world.ts FRONT_DOOR)
    { x: 416, y: 446, w: 64, h: 194 }, // the doorway's far end: walking down into it takes you outside first
    { x: 264, y: 123, w: 150, h: 68 },
    { x: 287, y: 191, w: 33, h: 32 }, // dining chair (left), back to the wall
    { x: 384, y: 191, w: 30, h: 32 }, // dining chair (right)
    { x: 314, y: 191, w: 77, h: 86 }, // desk, with the plant and lamp behind it (no squeezing in between the chairs)
    { x: 522, y: 192, w: 40, h: 29 }, // guestbook stand
    { x: 584, y: 192, w: 54, h: 21 }, // bookcase (the floor between it and the guestbook stand is open)
    { x: 606, y: 192, w: 34, h: 51 }, // pot plant in the corner
    // tv console: from its back edge (row 331, as the 3D model stands) to the devices in front; it
    // runs on into the low table's block: the picture shows no floor between them to walk on
    { x: 482, y: 331, w: 130, h: 39 },
    { x: 486, y: 366, w: 114, h: 37 }, // low table, its blanket and the two floor chairs
    { x: 610, y: 360, w: 26, h: 9 }, // coat stand
    { x: 310, y: 391, w: 106, h: 12 }, // flower vases + statue
  ],
  gym: [
    { x: 0, y: 0, w: 960, h: 128 },
    { x: 0, y: 128, w: 192, h: 512 },
    { x: 736, y: 128, w: 224, h: 512 },
    { x: 192, y: 320, w: 320, h: 320 },
    { x: 608, y: 320, w: 128, h: 320 },
    { x: 512, y: 384, w: 96, h: 256 },
    { x: 192, y: 128, w: 66, h: 15 }, // weight rack
    { x: 258, y: 128, w: 96, h: 26 }, // dumbbell + kettlebell by the wall
    { x: 354, y: 128, w: 70, h: 43 }, // ball + the dumbbell on the mat, up to the treadmill
    { x: 424, y: 128, w: 48, h: 51 }, // treadmill
    { x: 604, y: 128, w: 38, h: 36 }, // punch bag (it hangs clear of the wall: its front is at 164)
    { x: 668, y: 128, w: 38, h: 36 }, // punch bag
    { x: 702, y: 228, w: 34, h: 15 }, // tank on its stand
    { x: 684, y: 290, w: 52, h: 30 }, // machine in the corner
    { x: 192, y: 214, w: 34, h: 11 }, // red ball
    { x: 222, y: 238, w: 36, h: 82 }, // bench, down to the wall (the strip in front of it led nowhere)
    { x: 192, y: 292, w: 30, h: 28 }, // dumbbell beside the bench
    { x: 258, y: 308, w: 28, h: 12 }, // bag by the wall
    { x: 318, y: 302, w: 36, h: 18 }, // blue ball, down to the wall
    { x: 354, y: 274, w: 26, h: 9 }, // kettlebell
  ],
  game: [
    { x: 0, y: 0, w: 960, h: 192 },
    { x: 0, y: 192, w: 288, h: 448 },
    { x: 288, y: 449, w: 672, h: 191 },
    { x: 578, y: 385, w: 382, h: 64 },
    { x: 577, y: 191, w: 383, h: 65 },
    { x: 672, y: 256, w: 288, h: 129 }, // the wall behind the door rug: nothing to walk onto past the trigger
    { x: 288, y: 222, w: 126, h: 66 }, // card table and chairs
    { x: 450, y: 222, w: 127, h: 66 }, // chess table and chairs
    { x: 288, y: 340, w: 116, h: 75 }, // pool table (the strip beside it is too thin to walk)
    { x: 288, y: 436, w: 32, h: 13 }, // cue rack
    { x: 470, y: 350, w: 86, h: 56 }, // toy table and its chairs
    { x: 484, y: 406, w: 54, h: 24 }, // toy table: front corner
    { x: 559, y: 434, w: 19, h: 15 }, // the red button's stand, against the doorway's short wall
  ],
  music: [
    { x: 0, y: 0, w: 960, h: 158 },
    { x: 610, y: 128, w: 350, h: 512 },
    { x: 224, y: 417, w: 416, h: 223 },
    { x: 135, y: 128, w: 183, h: 95 },
    { x: 133, y: 352, w: 184, h: 84 },
    { x: 0, y: 128, w: 224, h: 512 }, // the wall behind the door rug: nothing to walk onto past the trigger
    { x: 318, y: 158, w: 98, h: 35 }, // guitars + stool against the wall
    { x: 318, y: 193, w: 30, h: 31 }, // mic stand in the corner
    { x: 456, y: 194, w: 88, h: 31 }, // drum kit
    { x: 544, y: 158, w: 66, h: 35 }, // amps
    { x: 576, y: 214, w: 34, h: 75 }, // congas
    { x: 548, y: 278, w: 28, h: 11 }, // mic stand beside the congas
    { x: 317, y: 362, w: 69, h: 55 }, // keyboard table
    { x: 413, y: 396, w: 47, h: 21 }, // jukebox speaker
    { x: 460, y: 398, w: 50, h: 19 }, // harp, through to the piano (the slot between them is under the harp's shoulder)
    // grand piano: the picture draws its lid seen from above, so the case itself stands on the
    // floor rows 342..382 (as the 3D model does); the floor behind it is open
    { x: 510, y: 342, w: 60, h: 46 },
    { x: 510, y: 388, w: 60, h: 29 }, // piano legs + bench
    { x: 570, y: 402, w: 40, h: 15 }, // mic stand by the piano
  ],
};

function defaultRoom(): RoomData {
  return { solids: [], depth: [], doors: [], spawn: { x: 480, y: 320, face: "down" } };
}

function buildDefaults(): Record<string, RoomData> {
  const out: Record<string, RoomData> = {};
  for (const room of ROOM_KEYS) {
    out[room] = {
      solids: SEED_SOLIDS[room].map((o) => ({ ...o })),
      depth: SEED_DEPTH[room].map((o) => ({ ...o })),
      doors: SEED_DOORS[room].map((o) => ({ ...o })),
      spawn: { ...SEED_SPAWN[room] },
    };
  }
  return out;
}

const DATA: Record<string, RoomData> = buildDefaults();
/** Fingerprint of the shipped boxes (FNV-1a), taken before any saved edit is applied. */
const BASE = fingerprint(JSON.stringify(DATA));
function fingerprint(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

// ---- load saved overrides ----
// Restore the user's saved level-editor config faithfully, as long as it was
// made on top of these shipped boxes (see LS_KEY). The only auto-fill is depth
// props for a room the user never configured.
try {
  const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(LS_KEY);
  const box = raw ? (JSON.parse(raw) as { base?: string; rooms?: Record<string, Partial<RoomData> & { overlays?: DepthBox[] }> }) : null;
  if (box && box.base === BASE && box.rooms) {
    const saved = box.rooms;
    for (const room in saved) {
      if (!DATA[room]) DATA[room] = defaultRoom();
      const s = saved[room];
      if (Array.isArray(s.solids)) DATA[room].solids = s.solids;
      // depth: keep the user's if they set any; otherwise keep the default seed
      if (Array.isArray(s.depth) && s.depth.length) DATA[room].depth = s.depth;
      else if (Array.isArray(s.overlays) && s.overlays.length) DATA[room].depth = s.overlays; // v2 name
      // doors: restore, but never let an empty array strand a room
      if (Array.isArray(s.doors) && s.doors.length) DATA[room].doors = s.doors;
      if (s.spawn) DATA[room].spawn = s.spawn;
    }
  }
} catch (e) {
  console.warn("hitbox load failed", e);
}

export function save(): void {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify({ base: BASE, rooms: DATA }));
  } catch {
    /* ignore quota / private-mode errors */
  }
}
export function room(k: string): RoomData {
  if (!DATA[k]) DATA[k] = defaultRoom();
  return DATA[k];
}
export function solids(k: string): Rect[] {
  return room(k).solids;
}
export function depth(k: string): DepthBox[] {
  return room(k).depth;
}
export function doors(k: string): Door[] {
  return room(k).doors;
}
export function spawn(k: string): Spawn {
  return room(k).spawn;
}

// Per-source spawn: when the player walks into `roomKey` from `fromKey`, drop
// them just inside the carpet (door) that leads back to that room. Returns null
// if this room has no door back to fromKey (callers fall back to the spawn).
const CW = 30 * TS;
const CH = 20 * TS;
export function spawnFrom(roomKey: string, fromKey: string): Spawn | null {
  const back = doors(roomKey).find((d) => d.to === fromKey);
  if (!back) return null;
  const GAP = 22; // stand off the door trigger, on the floor
  const cx = back.x + back.w / 2, cy = back.y + back.h / 2;
  if (back.w >= back.h) {
    // wide carpet -> top/bottom wall
    return cy < CH / 2
      ? { x: cx, y: back.y + back.h + GAP, face: "down" } // top wall: step down in
      : { x: cx, y: back.y - GAP, face: "up" }; // bottom wall: step up in
  }
  // tall carpet -> left/right wall
  return cx < CW / 2
    ? { x: back.x + back.w + GAP, y: cy, face: "right" } // left wall: step right in
    : { x: back.x - GAP, y: cy, face: "left" }; // right wall: step left in
}
export function resetRoom(k: string): void {
  DATA[k] = buildDefaults()[k] ?? defaultRoom();
  save();
}
export function exportJSON(): string {
  return JSON.stringify(DATA, null, 2);
}
