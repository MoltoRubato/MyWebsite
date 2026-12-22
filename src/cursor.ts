/* ============================================================
   CURSOR — the mouse pointer is pixel art from the same LimeZu
   pack as the windows and buttons (scripts/build_cursor.py cuts it,
   and draws the open and closed hands in the pack's palette).

   It acts like the system pointer it replaces: an arrow, a hand over
   anything that takes a click, an open hand over what can be dragged
   (the 3D room, the map) that closes while it is dragged, an aim mark
   in pool, and the system's text cursor in a field. A press never
   changes its shape, with the left button or the right.

   It is drawn on a canvas as a small pixel object with depth. It leans
   with the mouse's speed and settles when the mouse stops, pops when it
   reaches something to click, sinks while the button is down, and a
   click throws a few pixel sparks. Springs drive all of it.

   At rest each art pixel is a whole number of screen pixels, at any
   zoom, so it is never blurred or cut. Mouse only: a touch screen or a
   pen never shows it, and it waits for its picture, so a visitor is
   never left without a pointer. Under reduced motion the shapes change
   and nothing moves.
   ============================================================ */
import { asset } from "./asset";
import { prefersReducedMotion } from "./fx";

type Kind = "arrow" | "point" | "open" | "aim" | "text";
type Shape = "arrow" | "point" | "open" | "fist" | "aim";
/** Cells of assets/ui/kit/cursor.png, in the order build_cursor.py writes them: 20 art px each, drawn at 2x. */
const CELLS: Shape[] = ["arrow", "point", "open", "fist", "aim"];
const CELL = 20;
/** The point that clicks, in its cell: the tip of the arrow or the finger, or the middle of a hand or the aim mark. */
const HOT: Record<Shape, number> = { arrow: 2, point: 2, open: 10, fist: 10, aim: 10 };

/** The pointer's canvas in art px, and the hot spot's place on it: room for a lean, a pop and the depth. */
const BOX = 56;
const ORIGIN = 18;
/** The sparks' canvas in art px, centred on the click. */
const SPARK_BOX = 32;
const SPARK_MS = 380;

const WHITE = "#f8f8f8";
const OUTLINE = "#3a3a50"; // the pack's outline: the back edge, one art pixel below and right of the face
const SIDE = "#9a9cbb"; // the sides, seen as it leans
const THICK = 3; // art px from the face to the back
const LEAN = 0.0008; // radians of lean per px/s of mouse speed
const MAX_LEAN = 0.6;

// What the pointer is over. Kept with the css that sets these cursors: a new
// clickable that is not a button or a link needs its selector here.
const TEXT = 'input:not([type]),input[type=text],input[type=email],input[type=search],input[type=url],input[type=number],input[type=password],textarea,[contenteditable=""],[contenteditable="true"]';
const POINT = [
  "a[href]", "button", "select", "summary", "label[for]", "[role=button]", "[role=tab]", '[tabindex="0"]',
  "input[type=range]", "input[type=checkbox]", "input[type=radio]",
  "#dialogue", "#cbBoard", "#pnKbd", ".rk-peg", ".rk-hit", ".wm-hit", ".pl-tk", ".cs-promo-btn",
  // the world, while the pointer is on someone or something in it that a click uses (mouse.ts)
  "#stage.can-use",
].join(",");
const AIM = "#plTable,.pl-stage";
const OPEN = "#game3d.on,.wm-stage";
/** In the 3D room a click sends the player somewhere, and only a drag turns the view: the hand closes once the press has moved this far (mouse.ts DRAG_PX). */
const ROOM = "#game3d";
const DRAG_PX = 4;
/** A canvas that sets its own cursor (the chess board) says so on its style. */
const INLINE: Record<string, Kind> = { pointer: "point", grab: "open", grabbing: "open", crosshair: "aim" };

function kindOf(el: Element | null): Kind {
  if (!el) return "arrow";
  if (el instanceof HTMLCanvasElement && INLINE[el.style.cursor]) return INLINE[el.style.cursor];
  if (el.closest(TEXT)) return "text";
  const p = el.closest(POINT);
  if (p) return (p as HTMLButtonElement).disabled || p.getAttribute("aria-disabled") === "true" ? "arrow" : "point";
  if (el.closest(AIM)) return "aim";
  if (el.closest(OPEN)) return "open";
  return "arrow";
}

/** A damped spring. A little under critical damping: it settles with one small swing, never a wobble. */
class Spring {
  v = 0;
  to: number;
  constructor(
    public x: number,
    private k: number,
    private zeta: number,
  ) {
    this.to = x;
  }
  advance(dt: number): void {
    const c = 2 * this.zeta * Math.sqrt(this.k);
    for (let left = dt; left > 0; left -= 1 / 120) {
      const h = Math.min(left, 1 / 120);
      this.v += (this.k * (this.to - this.x) - c * this.v) * h;
      this.x += this.v * h;
    }
    if (this.still) this.settle();
  }
  get still(): boolean {
    return Math.abs(this.to - this.x) < 5e-4 && Math.abs(this.v) < 5e-3;
  }
  settle(): void {
    this.x = this.to;
    this.v = 0;
  }
}
const leanX = new Spring(0, 170, 0.5); // about the horizontal axis: from up and down speed
const leanY = new Spring(0, 170, 0.5); // about the vertical axis: from left and right speed
const scale = new Spring(1, 380, 0.45);
const depth = new Spring(1, 300, 0.7); // 1 at rest, 0 pressed flat
const SPRINGS = [leanX, leanY, scale, depth];

let cv: HTMLCanvasElement;
let ctx: CanvasRenderingContext2D;
let sp: HTMLCanvasElement;
let sctx: CanvasRenderingContext2D;
let face: HTMLCanvasElement; // the strip at one canvas px per art px
let side: HTMLCanvasElement; // its shape in SIDE
let back: HTMLCanvasElement; // its shape in OUTLINE
let artPx = 2; // device px per art px
let sizedFor = 0; // the devicePixelRatio the canvases are sized for

let kind: Kind = "arrow";
let down = false;
let shown = false;
let x = 0;
let y = 0;
let target: Element | null = null;
// the speed the lean follows, and where the last frame saw the pointer
let vx = 0;
let vy = 0;
let seenX = 0;
let seenY = 0;
let lastT = 0;
let raf = 0;
// where and when the button went down: a click (not a drag) ends in sparks
let pressX = 0;
let pressY = 0;
let pressT = 0;
/** The press that is down takes hold of what is under it: the left button, and in the 3D room only once it has dragged. */
let grip = false;
let gripWaits = false;

function shapeOf(): Shape {
  if (kind === "open") return down && grip ? "fist" : "open";
  if (kind === "point" || kind === "aim") return kind;
  return "arrow";
}

function size(): void {
  const dpr = window.devicePixelRatio || 1;
  sizedFor = dpr;
  artPx = Math.max(1, Math.round(2 * dpr));
  for (const [c, box] of [[cv, BOX], [sp, SPARK_BOX]] as const) {
    c.width = c.height = box * artPx;
    c.style.width = c.style.height = `${(box * artPx) / dpr}px`;
  }
  ctx.imageSmoothingEnabled = false;
  sctx.imageSmoothingEnabled = false;
  place();
}

/** Put the canvas so the hot spot is on the pointer, on whole device pixels. */
function place(): void {
  const o = (ORIGIN * artPx) / sizedFor;
  cv.style.transform = `translate3d(${Math.round(x * sizedFor) / sizedFor - o}px,${Math.round(y * sizedFor) / sizedFor - o}px,0)`;
}

function draw(): void {
  if ((window.devicePixelRatio || 1) !== sizedFor) size();
  cv.classList.toggle("is-hidden", !shown || kind === "text");
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, cv.width, cv.height);
  const shape = shapeOf();
  const h = HOT[shape];
  const src = CELLS.indexOf(shape) * CELL;
  // the face, turned by the lean and scaled about the hot spot (at rest: exactly artPx per art px)
  const s = scale.x * artPx;
  const cy = Math.cos(leanY.x), sy = Math.sin(leanY.x), cx = Math.cos(leanX.x), sx = Math.sin(leanX.x);
  const a = s * cy, b = s * sy * sx, d = s * cx;
  const e = ORIGIN * artPx - a * h, f = ORIGIN * artPx - (b + d) * h;
  // the back, seen past the face as it turns, and its edge one art pixel down and right
  const zx = -sy * THICK * s * depth.x, zy = cy * sx * THICK * s * depth.x;
  const edge = artPx * depth.x;
  const put = (img: HTMLCanvasElement, dx: number, dy: number): void => {
    ctx.setTransform(a, b, 0, d, e + dx, f + dy);
    ctx.drawImage(img, src, 0, CELL, CELL, 0, 0, CELL, CELL);
  };
  put(back, zx + edge, zy + edge);
  const layers = Math.ceil(Math.hypot(zx, zy));
  for (let i = layers; i >= 1; i--) put(side, (zx * i) / layers, (zy * i) / layers);
  put(face, 0, 0);
}

function tick(now: number): void {
  raf = 0;
  const dt = Math.min(0.05, Math.max(0.001, (now - lastT) / 1000));
  lastT = now;
  const calm = prefersReducedMotion();
  const k = 1 - Math.exp(-dt / 0.07);
  vx += ((x - seenX) / dt - vx) * k;
  vy += ((y - seenY) / dt - vy) * k;
  seenX = x;
  seenY = y;
  if (Math.abs(vx) < 4) vx = 0;
  if (Math.abs(vy) < 4) vy = 0;
  const clamp = (v: number): number => Math.max(-MAX_LEAN, Math.min(MAX_LEAN, v));
  leanY.to = calm ? 0 : clamp(vx * LEAN);
  leanX.to = calm ? 0 : clamp(-vy * LEAN);
  scale.to = down && !calm ? (kind === "open" ? 0.96 : 0.86) : 1;
  depth.to = down && !calm ? 0 : 1;
  for (const s of SPRINGS) {
    if (calm) s.settle();
    else s.advance(dt);
  }
  draw();
  if (vx || vy || SPRINGS.some((s) => !s.still)) raf = requestAnimationFrame(tick);
}

function wake(): void {
  if (raf) return;
  lastT = performance.now();
  raf = requestAnimationFrame(tick);
}

function setKind(next: Kind): void {
  if (next === kind) return;
  const was = kind;
  kind = next;
  // it pops as it reaches something new: most for a thing to click
  if (shown && next !== "text" && was !== "text" && !prefersReducedMotion()) scale.v = Math.min(6, scale.v + (next === "point" ? 4.5 : 2.5));
  wake();
}

/** A click throws eight pixel sparks out from the point that clicked, and they fade as they slow. */
let sparkT0 = 0;
let sparkRaf = 0;
function spark(): void {
  if (prefersReducedMotion()) return;
  sparkT0 = performance.now();
  const o = ((SPARK_BOX / 2) * artPx) / sizedFor;
  sp.style.transform = `translate3d(${Math.round(x * sizedFor) / sizedFor - o}px,${Math.round(y * sizedFor) / sizedFor - o}px,0)`;
  sp.classList.remove("is-hidden");
  if (!sparkRaf) sparkRaf = requestAnimationFrame(drawSparks);
}
function drawSparks(now: number): void {
  sparkRaf = 0;
  const A = artPx;
  const t = (now - sparkT0) / SPARK_MS;
  sctx.clearRect(0, 0, sp.width, sp.height);
  if (t >= 1) {
    sp.classList.add("is-hidden");
    return;
  }
  const out = 1 - (1 - t) ** 3;
  const c = SPARK_BOX / 2;
  for (let i = 0; i < 8; i++) {
    const ang = ((i + 0.5) / 8) * Math.PI * 2;
    const r = 3 + (i % 2 ? 6 : 9) * out;
    const gx = c + Math.round(Math.cos(ang) * r), gy = c + Math.round(Math.sin(ang) * r);
    if (t < 0.55) {
      sctx.fillStyle = OUTLINE;
      sctx.fillRect((gx - 1) * A, (gy - 1) * A, 3 * A, 3 * A);
    }
    sctx.fillStyle = WHITE;
    sctx.fillRect(gx * A, gy * A, A, A);
  }
  sparkRaf = requestAnimationFrame(drawSparks);
}

/** Look again at what is under a pointer that has not moved (a window opened or closed under it). */
let recheckFrame = 0;
function recheck(): void {
  if (recheckFrame || !shown) return;
  recheckFrame = requestAnimationFrame(() => {
    recheckFrame = 0;
    target = document.elementFromPoint(x, y);
    setKind(kindOf(target));
  });
}

function hide(): void {
  shown = false;
  down = false;
  vx = vy = 0;
  for (const s of SPRINGS) {
    s.to = s === scale || s === depth ? 1 : 0;
    s.settle();
  }
  draw();
}

function canvas(id: string): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.id = id;
  c.className = "is-hidden";
  c.setAttribute("aria-hidden", "true");
  return [c, c.getContext("2d")!];
}

/** The same shape filled with one colour. */
function tinted(img: HTMLCanvasElement, color: string): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = img.width;
  c.height = img.height;
  const g = c.getContext("2d")!;
  g.drawImage(img, 0, 0);
  g.globalCompositeOperation = "source-in";
  g.fillStyle = color;
  g.fillRect(0, 0, c.width, c.height);
  return c;
}

/** What is under the pointer has changed though the pointer has not moved (someone in the world walked under it). */
export function refreshCursor(): void {
  if (cv) recheck();
}

export function initCursor(): void {
  if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
  // switch over only once the picture is here (a failed load keeps the system pointer)
  const img = new Image();
  img.onload = () => {
    face = document.createElement("canvas");
    face.width = img.naturalWidth / 2;
    face.height = img.naturalHeight / 2;
    const g = face.getContext("2d")!;
    g.imageSmoothingEnabled = false;
    g.drawImage(img, 0, 0, face.width, face.height);
    side = tinted(face, SIDE);
    back = tinted(face, OUTLINE);
    [sp, sctx] = canvas("pxSpark");
    [cv, ctx] = canvas("pxCursor");
    document.body.append(sp, cv);
    size();
    wire();
  };
  img.src = asset("assets/ui/kit/cursor.png");
}

function wire(): void {
  const html = document.documentElement;
  const isMouse = (e: PointerEvent): boolean => e.pointerType === "mouse";

  document.addEventListener("pointermove", (e) => {
    if (!isMouse(e)) return;
    x = e.clientX;
    y = e.clientY;
    place();
    if (!shown) {
      shown = true;
      seenX = x; // it appears where it is, without a lean from where it was last seen
      seenY = y;
      html.classList.add("px-cursor");
    }
    // a canvas can change its own cursor as the pointer crosses it
    if (e.target !== target || e.target instanceof HTMLCanvasElement) {
      target = e.target as Element;
      setKind(kindOf(target));
    }
    if (gripWaits && Math.hypot(x - pressX, y - pressY) >= DRAG_PX) {
      gripWaits = false;
      grip = true;
    }
    wake();
  }, { passive: true, capture: true });

  document.addEventListener("pointerdown", (e) => {
    if (!isMouse(e)) {
      hide(); // a finger or a pen: no pointer on screen until the mouse moves again
      return;
    }
    // (the right button too: out in the world it sends the player walking)
    if (e.button !== 0 && e.button !== 2) return;
    down = true;
    pressX = x;
    pressY = y;
    pressT = performance.now();
    gripWaits = e.button === 0 && !!(e.target as Element | null)?.closest?.(ROOM);
    grip = e.button === 0 && !gripWaits;
    draw(); // the closed hand shows on this frame
    wake();
  }, { passive: true, capture: true });

  const release = (e: Event): void => {
    if (!down) return;
    down = false;
    grip = gripWaits = false;
    const click = e.type === "pointerup" && Math.hypot(x - pressX, y - pressY) < 6 && performance.now() - pressT < 600;
    if (click && shown && kind !== "text") spark();
    draw();
    wake();
    recheck();
  };
  document.addEventListener("pointerup", release, { passive: true, capture: true });
  document.addEventListener("pointercancel", release, { passive: true, capture: true });
  window.addEventListener("blur", (e) => {
    release(e);
    hide(); // another window has the mouse now; the next move brings it back
  });

  // things move under a pointer that stands still: windows open and close, lists scroll
  document.addEventListener("click", () => setTimeout(recheck, 0), { capture: true });
  document.addEventListener("keyup", recheck, { capture: true });
  document.addEventListener("scroll", recheck, { passive: true, capture: true });
  document.addEventListener("transitionend", recheck, { passive: true, capture: true });

  // off the page, the system pointer takes over
  html.addEventListener("pointerleave", (e) => {
    if (isMouse(e)) hide();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) hide();
  });
}
