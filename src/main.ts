/* ============================================================
   MAIN — entry point. Imports styles, boots the animated loading
   screen, then wires the header/editor to GAME and starts the world.
   (Replaces the old boot.js + the script-tag soup in index.html.)
   ============================================================ */
import "../css/fonts.css";
import "../css/style.css";
import "../css/ui.css";
import "../css/activity.css";

import type { Dir } from "./core/types";
import * as A from "./assets";
import * as S from "./sprites";
import { GAME } from "./game";
import * as HEADER from "./header";
import * as EDITOR from "./editor";
import { initUISounds, prefersReducedMotion } from "./fx";
import { initCursor } from "./cursor";

// expose GAME for debugging / preview tooling (matches the old window.GAME)
(window as unknown as { GAME: typeof GAME }).GAME = GAME;

initUISounds();
initCursor(); // the pixel mouse pointer (mouse only)

// Focus rings are for a visitor who moves with Tab. The browser also draws one when a
// clicked button is still focused as a walk key goes down (css/ui.css, .by-pointer).
const byPointer = (on: boolean): void => void document.documentElement.classList.toggle("by-pointer", on);
document.addEventListener("pointerdown", () => byPointer(true), true);
document.addEventListener("keydown", (e) => {
  if (e.key === "Tab") byPointer(false);
}, true);

const loader = document.getElementById("loader") as HTMLElement;
const lc = document.getElementById("loadCanvas") as HTMLCanvasElement;
const lctx = lc.getContext("2d")!;
lctx.imageSmoothingEnabled = false;
const fill = document.getElementById("loadFill") as HTMLElement;
const statusEl = document.getElementById("loadStatus") as HTMLElement;
const enterBtn = document.getElementById("loadEnter") as HTMLElement;

// fit loader canvas to viewport
function sizeLoader(): void {
  lc.width = Math.floor(window.innerWidth);
  lc.height = Math.floor(window.innerHeight);
  lctx.imageSmoothingEnabled = false;
}
sizeLoader();
window.addEventListener("resize", sizeLoader);

let ready = false, entered = false, opened = false;
const t0 = performance.now();
const STALL_MS = 8000; // no picture arrived for this long: open the door anyway

/* ---- Intro composition: "Lineup" with spotlight lighting ---- */
interface CastMember {
  char: string;
  dx: number;
  dir: Dir;
  scale: number;
  ph: number;
}
const INTRO: { gyf: number; baseDiv: number; cast: CastMember[] } = {
  gyf: 0.605,
  baseDiv: 168,
  cast: [
    { char: "char_Dino", dx: -0.165, dir: "right", scale: 0.82, ph: 1.7 },
    { char: "char_Alex", dx: 0.165, dir: "left", scale: 0.82, ph: 3.1 },
    { char: "char_Player", dx: 0.0, dir: "down", scale: 1.0, ph: 0.0 },
  ],
};

function drawScene(now: number): void {
  const W = lc.width, H = lc.height, P = INTRO;
  lctx.clearRect(0, 0, W, H);
  const room = A.getImage("room_lounge");
  if (room && room.complete) {
    const ar = room.width / room.height;
    let dw = W, dh = W / ar;
    if (dh < H) {
      dh = H;
      dw = H * ar;
    }
    const pan = Math.sin(now / 4000) * 20;
    const ox = (W - dw) / 2 + pan, oy = (H - dh) / 2;
    lctx.drawImage(room, ox, oy, dw, dh);
    // the furniture (the TV, its console, the low table) lives on the props and top layers
    for (const k of ["room_lounge_props", "room_lounge_top"]) {
      const layer = A.getImage(k);
      if (layer?.complete && layer.naturalWidth) lctx.drawImage(layer, ox, oy, dw, dh);
    }
    // spotlight lighting — radial pool centered on the cast
    const g = lctx.createRadialGradient(W / 2, H * 0.46, H * 0.05, W / 2, H * 0.52, H * 0.66);
    g.addColorStop(0, "rgba(7,9,16,0)");
    g.addColorStop(1, "rgba(7,9,16,0.84)");
    lctx.fillStyle = g;
    lctx.fillRect(0, 0, W, H);
    const base = Math.max(2.4, H / P.baseDiv);
    const gy = H * P.gyf;
    P.cast.forEach((c) => {
      const s = base * c.scale;
      const cx = W / 2 + c.dx * W;
      const bob = Math.sin(now / 620 + c.ph) * 2.2 * c.scale;
      const cy = gy + bob;
      const frame = Math.floor(now / 170 + c.ph * 3);
      lctx.globalAlpha = c.scale < 1 ? 0.92 : 1;
      S.drawShadow(lctx, cx, gy, 28, s * 1.0);
      S.drawChar(lctx, c.char, cx, cy, c.dir, false, frame, s);
      lctx.globalAlpha = 1;
    });
  } else {
    lctx.fillStyle = "#0c1018";
    lctx.fillRect(0, 0, W, H);
  }
}

function loop(now: number): void {
  if (opened) return; // the picture is the world's door now (breakUpTitle)
  drawScene(now);
  // the bar is the share of the title screen's and first room's pictures that are in (the
  // script itself has arrived by now): no clock pushing it along
  const p = A.assetsProgress();
  fill.style.width = Math.floor(p * 100) + "%";
  // a picture that never comes must not hold the door shut: after a long stall, let them in
  if (!ready && ((p >= 1 && now - t0 > 900) || A.stalledFor() > STALL_MS)) showReady();
  if (!opened) requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
function showReady(): void {
  ready = true;
  fill.style.width = "100%";
  statusEl.textContent = "READY";
  enterBtn.classList.remove("hidden");
  // 3D is the saved choice: start building it while the title waits, so the world opens in 3D (game.ts warmView3d)
  if (GAME.wants3d()) void GAME.warm3d();
}

/**
 * The world opens: the title and its shade fade, then the room picture behind them breaks
 * into blocks from the middle out, a dither keeping the edge ragged, with the world under it.
 */
function breakUpTitle(): void {
  loader.classList.add("opening");
  const W = lc.width, H = lc.height;
  const B = Math.max(12, Math.min(32, Math.round(Math.min(W, H) / 30)));
  const cols = Math.ceil(W / B), rows = Math.ceil(H / B);
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
  const mx = cols / 2, my = rows / 2, far = Math.hypot(mx, my);
  const when: number[] = []; // 0..1: the step each block goes at
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) when.push(0.7 * (Math.hypot(c + 0.5 - mx, r + 0.5 - my) / far) + 0.3 * (BAYER[(r % 4) * 4 + (c % 4)] / 16));
  const STEPS = 10;
  let step = 0;
  const next = (): void => {
    const from = step / STEPS, to = ++step / STEPS;
    when.forEach((t, i) => {
      if (t >= from && t < to) lctx.clearRect((i % cols) * B, Math.floor(i / cols) * B, B, B);
    });
    if (step < STEPS) setTimeout(next, 50);
    else loader.classList.add("hidden");
  };
  setTimeout(next, 120); // once the title has faded
}

// status flavor text
const flavor = ["LOADING…", "WAKING THE NPCS…", "DUSTING THE CHESS BOARD…", "TUNING THE STUDIO…", "WARMING UP THE GYM…"];
let fi = 0;
const flavorTimer = setInterval(() => {
  if (ready) {
    clearInterval(flavorTimer);
    return;
  }
  fi = (fi + 1) % flavor.length;
  statusEl.textContent = flavor[fi];
}, 1100);

function enterWorld(): void {
  if (entered) return;
  entered = true;
  clearInterval(flavorTimer);
  // 3D not built yet: the title stays up until it is (or a few seconds pass), and the world opens in 3D
  if (GAME.wants3d() && !GAME.ready3d()) {
    statusEl.textContent = "BUILDING 3D…";
    enterBtn.setAttribute("disabled", "");
    void Promise.race([GAME.warm3d(), new Promise((r) => setTimeout(r, 6000))]).then(openWorld);
    return;
  }
  openWorld();
}
function openWorld(): void {
  opened = true;
  if (prefersReducedMotion()) {
    loader.classList.add("out");
    setTimeout(() => loader.classList.add("hidden"), 650);
  } else breakUpTitle();
  HEADER.init(GAME);
  HEADER.reveal();
  EDITOR.init(GAME);
  GAME.start();
  // once the first room has been drawn, fetch in the background what comes next (the 3D
  // view, the island, sounds, the chess engine): see preload.ts
  requestAnimationFrame(() =>
    requestAnimationFrame(() => setTimeout(() => void import("./preload").then((m) => m.start()), 400)),
  );
}
enterBtn.addEventListener("click", enterWorld);
window.addEventListener("keydown", (e) => {
  if (ready && !entered && (e.key === "Enter" || e.key === " ")) enterWorld();
});

