/* ============================================================
   WALK MARK — the ring that lies on the floor where a click sent
   the player: the sheet ui/kit/walk-mark.png, which
   scripts/build_mouse_art.py draws. It closes in as it is laid, rests,
   and breaks up when he gets there or the walk is called off.
   Under reduced motion it is there and then gone: nothing moves.

   This is its clock and its picture. The flat room draws the
   picture as it is, the 3D room lays it on the floor
   (view3d/floormark.ts), and the island lays the sheet's frames on
   its ground as it lays foam on the lake (view3d/yard/marks.ts).
   ============================================================ */
import { asset } from "./asset";

/** A frame of the sheet, in art px, and the sheet's `n` frames in order: closing in (2), at rest, breaking up (2). */
export const MARK = { w: 20, h: 12, n: 5, rest: 2, src: asset("assets/ui/kit/walk-mark.png") };
/** When each of the two closing frames ends (s), and how long each of the two breaking frames lasts. */
const IN = [0.05, 0.11];
const OUT = 0.06;

export class WalkMark {
  x = 0;
  y = 0;
  private on = false;
  private age = 0;
  private going = -1; // seconds into breaking up (-1: not yet)
  constructor(private still: boolean) {}

  /** Lay it at (x, y). `fresh`: a new order (it closes in again); else an order being dragged along, and it only moves. */
  put(x: number, y: number, fresh = true): void {
    this.x = x;
    this.y = y;
    if (fresh || !this.on || this.going >= 0) this.age = 0;
    this.on = true;
    this.going = -1;
  }
  /** He is there, or the walk is off: it breaks up where it lies. */
  lift(): void {
    if (!this.on || this.going >= 0) return;
    if (this.still) this.on = false;
    else this.going = 0;
  }
  /** Take it away at once (the room changed). */
  clear(): void {
    this.on = false;
    this.going = -1;
  }
  /** It lies there whole: not yet breaking up. */
  get laid(): boolean {
    return this.on && this.going < 0;
  }
  tick(dt: number): void {
    if (!this.on) return;
    if (this.going < 0) this.age += dt;
    else if ((this.going += dt) >= OUT * 2) this.clear();
  }
  /** The frame to draw, or -1 for none. */
  get frame(): number {
    if (!this.on) return -1;
    if (this.still) return MARK.rest;
    if (this.going >= 0) return this.going < OUT ? 3 : 4;
    return this.age < IN[0] ? 0 : this.age < IN[1] ? 1 : MARK.rest;
  }
}

/**
 * The ring's picture as it lies now, MARK.w x MARK.h art px: one frame of the sheet, less each pixel that would
 * lie on something solid. In a room an art pixel is 2 room px, as the room's art is drawn, and the ring lies on
 * the floor, not across the foot of a shelf. It is drawn again only when it changes, and `rev` counts those.
 */
export class MarkArt {
  readonly canvas = document.createElement("canvas");
  rev = 0;
  private sheet = new Image();
  private drawn = "";
  constructor(src: string) {
    this.canvas.width = MARK.w;
    this.canvas.height = MARK.h;
    this.sheet.src = src;
  }
  /**
   * Draw frame `f` for a ring with its middle on (x, y). `under(x, y)`: something solid is there (room px); leave
   * it out where nothing cuts the ring. False while the sheet has not come in: there is nothing to show yet.
   */
  paint(f: number, x: number, y: number, under?: (x: number, y: number) => boolean): boolean {
    if (!this.sheet.complete || !this.sheet.naturalWidth) return false;
    const key = `${f},${x},${y},${under ? 1 : 0}`;
    if (key === this.drawn) return true;
    this.drawn = key;
    this.rev++;
    const g = this.canvas.getContext("2d")!;
    g.clearRect(0, 0, MARK.w, MARK.h);
    g.drawImage(this.sheet, f * MARK.w, 0, MARK.w, MARK.h, 0, 0, MARK.w, MARK.h);
    if (!under) return true;
    const x0 = x - MARK.w, y0 = y - MARK.h;
    for (let j = 0; j < MARK.h; j++) for (let i = 0; i < MARK.w; i++) if (under(x0 + i * 2 + 1, y0 + j * 2 + 1)) g.clearRect(i, j, 1, 1);
    return true;
  }
}
