/*
 * Entering the world, the same in 2D and 3D. The title picture gives way to the room in one
 * smooth movement, and under it the room's light comes up around the player as they walk in
 * through the front door, warm specks of dust rising in it. The light is drawn on a layer of
 * its own over both views (#openLight), under the room's name and the hints.
 *
 * Two ways to give way stand side by side until one is picked, by ?opening=a or ?opening=b:
 * irisOpen() and moveIn(). The other one goes then, and pickOpening() with it.
 */
import { prefersReducedMotion } from "./fx";
import { ROOMS } from "./world";

/** The player's middle on screen (viewport px), and how far the walk in has got (0..1); null once it is over. */
export type OpeningAt = () => { p: number; x: number; y: number } | null;
/** Where the title draws the lounge, all of it (viewport px). */
export interface TitleRoom {
  x: number;
  y: number;
  w: number;
}

const SHADE = "7,9,16"; // the title's own shade (main.ts drawScene)
const ROOM_W = 960; // the width of a room's picture, in room px

/** The way in: by the light of the door (a), by the camera (b), or a plain fade for a visitor who asks for less motion. */
export function pickOpening(search: string, lessMotion: boolean): "a" | "b" | "fade" {
  if (lessMotion) return "fade";
  return new URLSearchParams(search).get("opening") === "a" ? "a" : "b";
}

export function open(loader: HTMLElement, at: OpeningAt, room: TitleRoom): void {
  const way = pickOpening(location.search, prefersReducedMotion());
  if (way === "fade") {
    loader.classList.add("out");
    setTimeout(() => loader.classList.add("hidden"), 650);
  } else {
    loader.classList.add("opening");
    if (way === "a") irisOpen(loader, at);
    else moveIn(loader, room);
  }
  lightUp(at, way === "fade");
}

const WAY_MS = 1700, MELT_MS = 600;
const PACE = "cubic-bezier(.37,0,.63,1)"; // that of his walk (game.ts stepIntro)
const SOFT = 1024; // the side of the two soft pictures, px (ui.css)
/** The dark and the light of (a), put behind the title while it waits: a browser draws them for the first time there, and not on the way in. */
export function prepareOpening(loader: HTMLElement): void {
  if (pickOpening(location.search, prefersReducedMotion()) !== "a") return;
  loader.insertAdjacentHTML("afterbegin", '<div class="load-soft load-dark"></div><div class="load-soft load-warm"></div>');
}
/** (a) The title melts into the dark, where one warm light stands open: the door, with the player in it. The light grows, soft at its edge, until the room is all there is. */
function irisOpen(loader: HTMLElement, at: OpeningAt): void {
  const { x, y } = at() ?? { x: innerWidth / 2, y: innerHeight / 2 };
  const far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  // both only grow about the door: nothing in them has an edge to lose
  const sized = (times: number): string => `translate(${x - SOFT / 2}px,${y - SOFT / 2}px) scale(${(times * far) / SOFT})`;
  const timing: KeyframeAnimationOptions = { duration: WAY_MS, easing: PACE, fill: "forwards" };
  const [dark, warm] = loader.querySelectorAll(".load-soft");
  const grown = dark.animate({ transform: [sized(2.2), sized(19)] }, timing).finished;
  warm.animate({ transform: [sized(2.2), sized(19)], opacity: [1, 0] }, timing);
  const title = loader.querySelector<HTMLElement>("#loadCanvas")!;
  title.style.background = `rgb(${SHADE})`; // (it has holes, and the world is behind them now)
  void melt(title);
  void grown.then(() => loader.classList.add("hidden"));
}
/** The title picture goes, evenly. */
function melt(el: Element): Promise<unknown> {
  return el.animate({ opacity: [1, 0] }, { duration: MELT_MS, easing: "ease-out", fill: "forwards" }).finished;
}

/** (b) One camera move: the title and the world show the same lounge, so the world starts at the title's framing, exactly under it, and both come in to the world's own while the title melts away. */
function moveIn(loader: HTMLElement, title: TitleRoom): void {
  const game = document.querySelector<HTMLCanvasElement>("#game")!;
  const box = game.getBoundingClientRect(), view = ROOMS.lounge.view;
  // the room's place in the world's own framing: its view fits the canvas (game.ts camera)
  const s = Math.min(box.width / view.w, box.height / view.h);
  const x = box.x + (box.width - view.w * s) / 2 - view.x * s, y = box.y + (box.height - view.h * s) / 2 - view.y * s;
  const k = title.w / ROOM_W / s; // the title's scale, seen from the world's
  /** Put a layer where every point p of the window goes to p * scale + (dx, dy). */
  const placed = (el: Element, scale: number, dx: number, dy: number): string => {
    const at = el.getBoundingClientRect(); // (it scales about its middle)
    return `translate(${dx + (scale - 1) * (at.x + at.width / 2)}px,${dy + (scale - 1) * (at.y + at.height / 2)}px) scale(${scale})`;
  };
  const timing: KeyframeAnimationOptions = { duration: WAY_MS, easing: PACE };
  game.animate({ transform: [placed(game, k, title.x - x * k, title.y - y * k), "none"] }, timing); // (the 3D view starts from where this picture stands, and so comes along)
  const picture = loader.querySelector("#loadCanvas")!;
  picture.animate({ transform: ["none", placed(picture, 1 / k, x - title.x / k, y - title.y / k)] }, timing);
  void melt(loader).then(() => loader.classList.add("hidden"));
}

/** The room starts dark and lights up from the player outward; under reduced motion the dark just lifts. */
function lightUp(at: OpeningAt, still: boolean): void {
  const stage = document.getElementById("stage")!;
  const cv = document.createElement("canvas");
  cv.id = "openLight";
  cv.setAttribute("aria-hidden", "true");
  stage.querySelector("#game3d")!.after(cv);
  const g = cv.getContext("2d")!;
  const specks: { x: number; y: number; vx: number; vy: number; big: boolean; ph: number }[] = [];
  let W = 0, H = 0, last = 0, t = 0;
  const frame = (now: number): void => {
    const o = at();
    if (!o) {
      cv.remove();
      return;
    }
    const box = stage.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    if (W !== stage.clientWidth || H !== stage.clientHeight) {
      W = stage.clientWidth;
      H = stage.clientHeight;
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
    }
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 0;
    last = now;
    t += dt;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    if (still) {
      g.fillStyle = `rgba(${SHADE},${(0.7 * (1 - o.p)).toFixed(3)})`;
      g.fillRect(0, 0, W, H);
      requestAnimationFrame(frame);
      return;
    }
    const eo = 1 - (1 - o.p) * (1 - o.p); // easeOutQuad
    const x = o.x - box.left, y = o.y - box.top;
    const R = Math.max(40, (0.14 + 0.92 * eo) * Math.hypot(W, H) * 0.6);
    const dark = 0.92 * (1 - eo);
    const pool = g.createRadialGradient(x, y, R * 0.32, x, y, R);
    pool.addColorStop(0, `rgba(${SHADE},0)`);
    pool.addColorStop(0.72, `rgba(${SHADE},${(dark * 0.55).toFixed(3)})`);
    pool.addColorStop(1, `rgba(${SHADE},${dark.toFixed(3)})`);
    g.fillStyle = pool;
    g.fillRect(0, 0, W, H);
    // the dust: square, a whole px or two of the art's size, rising and twinkling as the light comes up
    const u = Math.max(2, Math.round(Math.min(W, H) / 260));
    if (!specks.length)
      for (let i = 0; i < 16; i++)
        specks.push({ x: Math.random() * W, y: Math.random() * H, vx: (Math.random() - 0.5) * 16, vy: -10 - Math.random() * 18, big: i % 3 === 0, ph: Math.random() * 6.283 });
    const fade = Math.min(1, o.p / 0.18) * (1 - eo) * 0.85;
    g.fillStyle = "#ffe7ad";
    for (const s of specks) {
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      if (s.y < -6) {
        s.y = H + 6;
        s.x = Math.random() * W;
      }
      if (fade < 0.01) continue;
      const n = s.big ? 2 * u : u;
      g.globalAlpha = fade * (0.45 + 0.55 * Math.sin(t * 3.3 + s.ph));
      g.fillRect(Math.round(s.x / u) * u, Math.round(s.y / u) * u, n, n);
    }
    g.globalAlpha = 1;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
