/* ============================================================
   SPRITES — character + portrait drawing.
   Character sheet: 32x64 frames. Row 1 = idle, Row 2 = walk.
   Direction columns: right@0, up@6, left@12, down@18 (6 frames each).
   ============================================================ */
import type { Dir } from "./core/types";
import {
  getImage,
  CHAR_FW as FW,
  CHAR_FH as FH,
  ROW_IDLE,
  ROW_WALK,
  DIR_COL,
  DIR_FRAMES,
  PORT_FW,
  PORT_FH,
  PORT_FRAMES,
  PORT_COLS,
  SPK_FW,
  SPK_FH,
  SPK_FRAMES,
  SPK_CONTENT_BOTTOM,
} from "./assets";

type Ctx = CanvasRenderingContext2D;
export type PetState = "idle" | "petted";

// --- frames with a transparent gutter ----------------------------------------
// The room is drawn at the camera's fractional scale, and the GPU then samples
// one texel past the edge of a drawImage source rect. Where a frame's art touches
// its cell edge, a thin line of the NEXT frame's art showed beside the sprite (the
// up-facing player's head picked up the next frame's hair outline, a grey line to
// its right). Each sheet row is copied once into a canvas with a transparent pixel
// around every cell, so that stray texel is always empty.
const GUTTERED = new WeakMap<CanvasImageSource, Map<string, HTMLCanvasElement | null>>();

function gutteredRow(img: HTMLImageElement, fw: number, fh: number, row: number): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  let rows = GUTTERED.get(img);
  if (!rows) GUTTERED.set(img, (rows = new Map()));
  const key = `${fw}x${fh}@${row}`;
  if (rows.has(key)) return rows.get(key) ?? null;
  const cols = Math.ceil(img.naturalWidth / fw);
  const c = document.createElement("canvas");
  c.width = cols * (fw + 2);
  c.height = fh + 2;
  const g = c.getContext("2d");
  if (g) for (let q = 0; q < cols; q++) g.drawImage(img, q * fw, row * fh, fw, fh, q * (fw + 2) + 1, 1, fw, fh);
  rows.set(key, g ? c : null);
  return g ? c : null;
}

/** drawImage of one fw x fh cell (sx, sy on the cell grid), read from the guttered copy. */
function drawCell(ctx: Ctx, img: HTMLImageElement, fw: number, fh: number, sx: number, sy: number, dx: number, dy: number, dw: number, dh: number): void {
  const q = Math.round(sx / fw), row = Math.round(sy / fh);
  const g = q * fw === sx && row * fh === sy ? gutteredRow(img, fw, fh, row) : null;
  if (g) ctx.drawImage(g, q * (fw + 2) + 1, 1, fw, fh, dx, dy, dw, dh);
  else ctx.drawImage(img, sx, sy, fw, fh, dx, dy, dw, dh);
}

/**
 * Draw a character sprite.
 *  key   : ASSETS key, e.g. "char_Player"
 *  cx,cy : center-bottom anchor in canvas px (feet point)
 *  dir   : facing direction
 *  moving: walk row vs idle row
 *  frame : animation frame counter (int, mod'd internally)
 *  scale : draw scale (default 1; sprites are 32x64 source)
 */
export function drawChar(
  ctx: Ctx,
  key: string,
  cx: number,
  cy: number,
  dir: Dir,
  moving: boolean,
  frame: number,
  scale = 1,
): void {
  const img = getImage(key);
  if (!img || !img.complete || !img.naturalWidth) return;
  const row = moving ? ROW_WALK : ROW_IDLE;
  const col0 = DIR_COL[dir] != null ? DIR_COL[dir] : DIR_COL.down;
  const f = ((frame % DIR_FRAMES) + DIR_FRAMES) % DIR_FRAMES;
  const sx = (col0 + f) * FW;
  const sy = row * FH;
  const dw = FW * scale, dh = FH * scale;
  const dx = Math.round(cx - dw / 2);
  const dy = Math.round(cy - dh);
  drawCell(ctx, img, FW, FH, sx, sy, dx, dy, dw, dh);
}

/** Soft shadow ellipse under the feet. */
export function drawShadow(ctx: Ctx, cx: number, cy: number, w: number, scale = 1): void {
  ctx.save();
  ctx.fillStyle = "rgba(0,0,0,0.28)";
  ctx.beginPath();
  ctx.ellipse(cx, cy - 2, w * 0.42 * scale, 5 * scale, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// --- pets (cat/dog) -------------------------------------------------------
// Each pet has its own sheet (scripts/build_pets.py draws them): pixel art on the
// rooms' grid, an art pixel to 2x2 sheet pixels, drawn a sheet pixel to a canvas
// pixel. Row 0 is idle, row 1 being petted; `seq` lists the row's frame for each
// tick of the pet's animation clock.
interface PetAnim {
  seq: number[];
  y: number;
}
export interface PetCfg {
  img: string;
  fw: number;
  fh: number;
  idle: PetAnim;
  petted: PetAnim;
}
/** A sequence written as a string of frame numbers (spaces only for reading). */
const frames = (s: string): number[] => [...s.replace(/\s/g, "")].map(Number);
export const PET: Record<string, PetCfg> = {
  // Mimi breathes (her head dips a pixel and back), wags in bursts and blinks now and then; petted, she shuts her
  // eyes and wags on. Idle frames: 0 still, 1 tail up, 2 breathing out, 3 both, 4 a blink (a tick: 0.2 s).
  dog: {
    img: "pet_dog",
    fw: 32,
    fh: 42,
    idle: { seq: frames("00002222 10103232 00402222 10103232 00002222 00002242"), y: 0 },
    petted: { seq: [0, 1], y: 42 },
  },
  // Batman sleeps, breathing slowly (his back rises a pixel), an ear twitching; now and then he wakes, looks about
  // and blinks, then dozes off again; petted, he looks up, tail raised. Idle frames: 0 asleep, 1 an ear twitch,
  // 2 asleep breathing in, 3 awake, 4 awake breathing in.
  cat: {
    img: "pet_cat",
    fw: 32,
    fh: 30,
    idle: {
      seq: frames("0000022222 0000022222 0101022222 0000022222 0000022222 3333344444 3033344444 3330022222"),
      y: 0,
    },
    petted: { seq: [0, 1], y: 30 },
  },
};
/** Where a pet's frame is in its sheet (px). */
export function petCell(cfg: PetCfg, state: PetState, frame: number): [number, number] {
  const a = state === "petted" ? cfg.petted : cfg.idle;
  const n = a.seq.length;
  return [a.seq[((frame % n) + n) % n] * cfg.fw, a.y];
}

/** Draw a pet centered on (cx) with feet at (cy), filling w x h canvas px. */
export function drawPet(
  ctx: Ctx,
  kind: string,
  cx: number,
  cy: number,
  state: PetState,
  frame: number,
  w: number,
  h: number,
): void {
  const cfg = PET[kind];
  if (!cfg) return;
  const img = getImage(cfg.img);
  if (!img || !img.complete || !img.naturalWidth) return;
  const [sx, sy] = petCell(cfg, state, frame);
  const dx = Math.round(cx - w / 2), dy = Math.round(cy - h);
  drawCell(ctx, img, cfg.fw, cfg.fh, sx, sy, dx, dy, w, h);
}

/**
 * Draw the animated speaker/amp prop. (cx, baseY) = center-bottom of the
 * VISIBLE speaker (its art sits in the top of each cell, so we anchor on the
 * content bottom, not the cell bottom). frame cycles 0..2 while music plays.
 */
export function drawSpeaker(ctx: Ctx, cx: number, baseY: number, frame: number, scale = 1): void {
  const img = getImage("prop_speaker");
  if (!img || !img.complete || !img.naturalWidth) return;
  const f = ((frame % SPK_FRAMES) + SPK_FRAMES) % SPK_FRAMES;
  const dw = SPK_FW * scale, dh = SPK_FH * scale;
  const dx = Math.round(cx - dw / 2);
  const dy = Math.round(baseY - SPK_CONTENT_BOTTOM * scale);
  drawCell(ctx, img, SPK_FW, SPK_FH, f * SPK_FW, 0, dx, dy, dw, dh);
}

/** Draw one talking-portrait frame into a 64x64 (or scaled) canvas ctx. */
export function drawPortraitFrame(ctx: Ctx, key: string, frame: number, dw: number, dh: number): void {
  const img = getImage(key);
  if (!img || !img.complete || !img.naturalWidth) return;
  const cols = PORT_COLS, total = PORT_FRAMES;
  const f = ((frame % total) + total) % total;
  const sx = (f % cols) * PORT_FW;
  const sy = Math.floor(f / cols) * PORT_FH;
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, dw, dh);
  ctx.drawImage(img, sx, sy, PORT_FW, PORT_FH, 0, 0, dw, dh);
}
