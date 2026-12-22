/* ============================================================
   MOUSE — playing the world with the mouse alone.

   The right button is the way to go and the left is the one that
   uses. A click on the floor sends the player there, with either
   button. A left click on someone or something sends him up to it
   and uses it; a right click sends him up to it and no more. Where
   the ground itself is to be used from where he stands (water,
   with a line to cast), the left button uses it, and the right
   still sends him. The right button orders on the press and can be
   held and dragged to lead him along. The left orders when it is
   let go, since a left drag turns the 3D view.
   While the pointer is on something to use, the stage says so
   (the pointer becomes the hand, cursor.ts) and the game marks it.

   This is the pointer's side only: what is under it, and what a
   walk or a use is, belong to the game (the host). A finger never
   comes through here: touch has the stick and its button.
   ============================================================ */
import { refreshCursor } from "./cursor";

/** A press that moves this far (CSS px) before it is let go is a drag, not a click. */
export const DRAG_PX = 4;
/** With the right button held, the walk is ordered again once the pointer has gone this far (px), this often at most (ms). */
const AGAIN_PX = 14;
const AGAIN_MS = 110;

export interface MouseHost<T> {
  /** The world takes no orders now: a window is up, a room is changing, the walk in is on. */
  shut(): boolean;
  /** Someone is talking: a click on the world goes on with what they say. */
  talking(): boolean;
  advance(): void;
  /** A game has the action button to itself (the island's): the left button is that button, anywhere on the world. */
  holds(): boolean;
  press(): void;
  hold(on: boolean): void;
  /** Who or what a click at this point of the page would use. */
  thingAt(x: number, y: number): T | null;
  same(a: T | null, b: T | null): boolean;
  /** The pointer came onto it, or went off it (null). */
  point(t: T | null): void;
  /** Walk up to it: to use it, or (`use` false) only to stand by it. */
  use(t: T, use: boolean): void;
  /** The ground under this point of the page is to be used from where he stands (water, with a line to cast). `go`: use it. */
  useGround(x: number, y: number, go: boolean): boolean;
  /** Walk to the ground under this point of the page. `fresh`: a new order, not one being dragged along. */
  walk(x: number, y: number, fresh: boolean): void;
  /** A drag is turning the 3D view. */
  turning(): boolean;
}

/** Wire the mouse to the world on `stage`. Call the returned `tick` once a frame: things walk under a pointer that is still. */
export function bindMouse<T>(stage: HTMLElement, host: MouseHost<T>): { tick(): void } {
  /** The world itself is under the event: the stage or a picture of it, not a plate or a button on it. */
  const onWorld = (e: Event): boolean => {
    const t = e.target as HTMLElement | null;
    return !!t && (t === stage || t.id === "game" || t.id === "game3d");
  };
  const at = { x: 0, y: 0, over: false };
  let pointed: T | null = null;
  let hand = false;
  /** The press that is down, if it began on the world. */
  let press: { button: number; x: number; y: number; dragged: boolean; held: boolean; sentX: number; sentY: number; sentAt: number } | null = null;

  const order = (x: number, y: number, button: number, fresh: boolean): void => {
    if (host.talking()) {
      if (button === 0 && fresh) host.advance();
      return;
    }
    if (host.shut()) return;
    const t = fresh ? host.thingAt(x, y) : null;
    if (t) host.use(t, button === 0);
    else if (button !== 0 || !host.useGround(x, y, true)) host.walk(x, y, fresh);
  };

  stage.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "mouse" || (e.button !== 0 && e.button !== 2) || !onWorld(e)) return;
    press = { button: e.button, x: e.clientX, y: e.clientY, dragged: false, held: false, sentX: e.clientX, sentY: e.clientY, sentAt: performance.now() };
    if (e.button === 2) order(e.clientX, e.clientY, 2, true);
    else if (!host.talking() && !host.shut() && host.holds()) {
      press.held = true;
      host.press();
      host.hold(true);
    }
  });
  window.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse") return;
    at.x = e.clientX;
    at.y = e.clientY;
    at.over = onWorld(e);
    const p = press;
    if (!p) return;
    if (!p.dragged && Math.hypot(e.clientX - p.x, e.clientY - p.y) >= DRAG_PX) p.dragged = true;
    if (p.button !== 2 || !at.over) return;
    const now = performance.now();
    if (now - p.sentAt < AGAIN_MS || Math.hypot(e.clientX - p.sentX, e.clientY - p.sentY) < AGAIN_PX) return;
    p.sentX = e.clientX;
    p.sentY = e.clientY;
    p.sentAt = now;
    order(e.clientX, e.clientY, 2, false);
  });
  const release = (e: PointerEvent): void => {
    const p = press;
    if (!p || e.pointerType !== "mouse" || e.button !== p.button) return;
    press = null;
    if (p.held) host.hold(false);
    else if (p.button === 0 && !p.dragged && e.type === "pointerup") order(p.x, p.y, 0, true);
  };
  window.addEventListener("pointerup", release);
  window.addEventListener("pointercancel", release);
  window.addEventListener("blur", () => {
    if (press?.held) host.hold(false);
    press = null;
    at.over = false;
  });
  document.documentElement.addEventListener("pointerleave", () => (at.over = false));
  // the right button plays here: no browser menu over the game (the windows, the header and their text keep theirs)
  stage.addEventListener("contextmenu", (e) => e.preventDefault());

  return {
    tick() {
      const open = at.over && !host.talking() && !host.shut() && !host.turning();
      const button = open && host.holds();
      const t = open && !button ? host.thingAt(at.x, at.y) : null;
      if (!host.same(t, pointed)) {
        pointed = t;
        host.point(t);
      }
      const usable = !!t || button || (open && host.useGround(at.x, at.y, false));
      if (hand !== usable) {
        hand = usable;
        stage.classList.toggle("can-use", hand);
        refreshCursor();
      }
    },
  };
}
