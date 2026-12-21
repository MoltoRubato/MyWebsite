/* ============================================================
   CURSOR — the mouse pointer is pixel art from the same LimeZu
   pack as the windows and buttons (cut by scripts/build_cursor.py).

   It is an arrow, and a hand over anything that takes a click. The
   hand lifts as it arrives and a few gold rays light its fingertip.
   A press tips the pointer forward (the pack's own second frame) and
   throws the rays off. An open hand marks what can be dragged (the
   3D room, the map) and closes while it is held. Pool shows an aim
   mark. Text fields keep the system's text cursor.

   Mouse only: a touch screen or a pen never shows it, and it waits
   for its picture, so a visitor is never left without a pointer.
   Under reduced motion the frames change and nothing moves.
   ============================================================ */
import { asset } from "./asset";
import { animate, prefersReducedMotion } from "./fx";

type Kind = "arrow" | "point" | "open" | "aim" | "text";
/** Cells of assets/ui/kit/cursor.png, in the order build_cursor.py writes them. */
const FRAME = { arrow: 0, "arrow-down": 1, point: 2, "point-down": 3, open: 4, fist: 5, aim: 6 } as const;
const CELL = 40; // css px
/** The rays round the fingertip (css/ui.css draws them in this order): up, up and left, left. */
const RAY_DIR = [[0, -1], [-1, -1], [-1, 0]];

// What the pointer is over. Kept with the css that sets these cursors: a new
// clickable that is not a button or a link needs its selector here.
const TEXT = 'input:not([type]),input[type=text],input[type=email],input[type=search],input[type=url],input[type=number],input[type=password],textarea,[contenteditable=""],[contenteditable="true"]';
const POINT = [
  "a[href]", "button", "select", "summary", "label[for]", "[role=button]", "[role=tab]", '[tabindex="0"]',
  "input[type=range]", "input[type=checkbox]", "input[type=radio]",
  "#dialogue", "#cbBoard", "#pnKbd", ".rk-peg", ".rk-hit", ".wm-hit", ".pl-tk", ".cs-promo-btn",
].join(",");
const AIM = "#plTable,.pl-stage";
const OPEN = "#game3d.on,.wm-stage";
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

let root: HTMLElement;
let art: HTMLElement;
let rays: HTMLElement;
let kind: Kind = "arrow";
let down = false;
let shown = false;
let x = 0;
let y = 0;
let target: Element | null = null;

function frameOf(): number {
  if (kind === "point") return down ? FRAME["point-down"] : FRAME.point;
  if (kind === "open") return down ? FRAME.fist : FRAME.open;
  if (kind === "aim") return FRAME.aim;
  return down ? FRAME["arrow-down"] : FRAME.arrow;
}

function draw(): void {
  art.style.backgroundPosition = `${-frameOf() * CELL}px 0`;
  root.classList.toggle("is-mid", kind === "open" || kind === "aim");
  root.classList.toggle("is-hidden", !shown || kind === "text");
  rays.classList.toggle("on", kind === "point" && !down);
}

function setKind(next: Kind): void {
  if (next === kind) return;
  const was = kind;
  kind = next;
  draw();
  // the hand lifts one art pixel as it arrives, and its rays step out from the fingertip
  if (next === "point" && was !== "text" && !prefersReducedMotion()) {
    animate(art, [{ transform: "translateY(-2px)" }, { transform: "none" }], { duration: 140, easing: "steps(2, jump-none)" });
    moveRays(rays, -2, 0, 140);
  }
}

/** Slide each ray along its own direction, in whole art pixels. */
function moveRays(group: HTMLElement, from: number, to: number, ms: number, fade = false): Animation | null {
  let last: Animation | null = null;
  group.querySelectorAll("b").forEach((b, i) => {
    const [dx, dy] = RAY_DIR[i];
    last = animate(
      b,
      [
        { transform: `translate(${dx * from}px,${dy * from}px)`, opacity: 1 },
        { transform: `translate(${dx * to}px,${dy * to}px)`, opacity: fade ? 0 : 1 },
      ],
      { duration: ms, easing: fade ? "steps(2, jump-end)" : "steps(2, jump-none)" },
    );
  });
  return last;
}

function place(): void {
  root.style.transform = `translate3d(${Math.round(x)}px,${Math.round(y)}px,0)`;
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
  draw();
}

export function initCursor(): void {
  if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
  root = document.createElement("div");
  root.id = "pxCursor";
  root.className = "is-hidden";
  root.setAttribute("aria-hidden", "true");
  root.innerHTML = '<i class="pc-art"></i><i class="pc-rays"><b></b><b></b><b></b></i>';
  art = root.firstElementChild as HTMLElement;
  rays = root.lastElementChild as HTMLElement;

  // switch over only once the picture is here (a failed load keeps the system pointer)
  const img = new Image();
  img.onload = () => {
    document.body.appendChild(root);
    draw();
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
      html.classList.add("px-cursor");
      draw();
    }
    // a canvas can change its own cursor as the pointer crosses it
    if (e.target !== target || e.target instanceof HTMLCanvasElement) {
      target = e.target as Element;
      setKind(kindOf(target));
    }
  }, { passive: true, capture: true });

  document.addEventListener("pointerdown", (e) => {
    if (!isMouse(e)) {
      hide(); // a finger or a pen: no pointer on screen until the mouse moves again
      return;
    }
    if (e.button !== 0) return;
    down = true;
    // the press throws the rays off (a copy flies, the hand's own go dark until it lifts)
    if (kind === "point" && !prefersReducedMotion()) {
      const flying = rays.cloneNode(true) as HTMLElement;
      root.appendChild(flying);
      const a = moveRays(flying, 0, 4, 160, true);
      if (a) a.onfinish = () => flying.remove();
      else flying.remove();
    }
    draw();
  }, { passive: true, capture: true });

  const lift = (): void => {
    if (!down) return;
    down = false;
    draw();
    recheck();
  };
  document.addEventListener("pointerup", lift, { passive: true, capture: true });
  document.addEventListener("pointercancel", lift, { passive: true, capture: true });
  window.addEventListener("blur", () => {
    lift();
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
