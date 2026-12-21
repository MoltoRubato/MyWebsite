/*
 * Entering the world, the same in 2D and 3D. The title picture breaks into blocks from
 * where the player stands, and under it the room's light comes up around them as they walk
 * in through the front door, warm specks of dust rising in it. The light is drawn on a layer
 * of its own over both views (#openLight), under the room's name and the hints.
 */
import { prefersReducedMotion } from "./fx";

/** The player's middle on screen (viewport px), and how far the walk in has got (0..1); null once it is over. */
export type OpeningAt = () => { p: number; x: number; y: number } | null;

const SHADE = "7,9,16"; // the title's own shade (main.ts drawScene)
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

export function open(loader: HTMLElement, lc: HTMLCanvasElement, at: OpeningAt): void {
  const still = prefersReducedMotion();
  if (still) {
    loader.classList.add("out");
    setTimeout(() => loader.classList.add("hidden"), 650);
  } else {
    loader.classList.add("opening");
    setTimeout(() => breakUp(loader, lc, at), 120); // once the title has faded
  }
  lightUp(at, still);
}

/** The title picture goes a block at a time, nearest the player first, a dither keeping the edge ragged. */
function breakUp(loader: HTMLElement, lc: HTMLCanvasElement, at: OpeningAt): void {
  const g = lc.getContext("2d")!;
  const W = lc.width, H = lc.height;
  const B = Math.max(12, Math.min(32, Math.round(Math.min(W, H) / 30)));
  const cols = Math.ceil(W / B), rows = Math.ceil(H / B);
  // (the loader fills the window, so its px are the viewport's)
  const o = at();
  const ox = (o ? o.x : W / 2) / B, oy = (o ? o.y : H / 2) / B;
  const far = Math.max(Math.hypot(ox, oy), Math.hypot(cols - ox, oy), Math.hypot(ox, rows - oy), Math.hypot(cols - ox, rows - oy));
  const when: number[] = []; // 0..1: the step each block goes at
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) when.push(0.7 * (Math.hypot(c + 0.5 - ox, r + 0.5 - oy) / far) + 0.3 * (BAYER[(r % 4) * 4 + (c % 4)] / 16));
  const STEPS = 10;
  let step = 0;
  const next = (): void => {
    const from = step / STEPS, to = ++step / STEPS;
    when.forEach((t, i) => {
      if (t >= from && t < to) g.clearRect((i % cols) * B, Math.floor(i / cols) * B, B, B);
    });
    if (step < STEPS) setTimeout(next, 50);
    else loader.classList.add("hidden");
  };
  next();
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
