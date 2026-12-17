/* ============================================================
   RACK 'EM RIGHT — the gym's thinking game (host: Amelia).
   Somebody left the weight plates stacked on the wrong upright.
   Move the whole stack to the far one — one plate at a time,
   and never rest a bigger plate on a smaller one. Tower of
   Hanoi in gym clothes: pure puzzle, zero reflexes. Tap an
   upright to lift its top plate, tap another to set it down
   (keys 1/2/3 do the same).

   The floor is a sprite scene at an integer scale: gym backdrop,
   three uprights and six plates. A lifted plate rises off its
   upright, travels in an arc and drops with a squash and a clank;
   a refused move shakes; a solved rack pops its stars one by one.
   The three uprights stay real buttons laid over the scene.
   ============================================================ */
import "../../css/rack.css";
import { asset } from "../asset";
import { drawPortraitFrame } from "../sprites";
import { pick } from "../core/util";
import * as P from "../progress";
import * as SFX from "../sfx";
import { createNoise2D } from "simplex-noise";
import { openOverlay, closeOverlay, isOverlayOpen, overlayHeight, startLoop, type LoopHandle } from "./base";

interface OpenOpts {
  onClose?: () => void;
}

const LINES = {
  intro: [
    "Someone — naming no owners — left the rack like this. Move the whole stack to the right-hand upright.",
    "Re-rack time. Whole stack to the far upright. I'd help, but I'm supervising.",
  ],
  rule: ["House rule: a bigger plate never rests on a smaller one. Physics, and also my sanity."],
  illegal: [
    "Big plate on a little plate? That's how toes get lost.",
    "Nope. The little plate has rights.",
    "I am NOT writing that incident report.",
  ],
  good: ["Clean.", "Smooth hands.", "See, THIS is form.", "The rack approves."],
  stuck: ["Take your time. The plates aren't going anywhere. Unlike my afternoon.", "The owner once spent twenty minutes on this. You're fine."],
  done3: ["Minimum moves?! You re-rack better than anyone who actually lifts here.", "Perfect. I'm putting your name on the rack. With tape, but still."],
  done2: ["Tidy work. A couple of wasted moves, but the toes survived.", "Solid. The rack has seen far worse. The rack has seen the owner."],
  done1: ["Done is done. We don't talk about the route you took.", "It's... re-racked. The plates need a minute."],
};

// plate weights, heaviest first; each has its own sprite (index = size rank)
const PLATES = [{ kg: 45 }, { kg: 35 }, { kg: 25 }, { kg: 15 }, { kg: 10 }, { kg: 5 }];
const SIZES = [
  { plates: 4, label: "Warm-up", sub: "4 plates · par 15" },
  { plates: 5, label: "Standard", sub: "5 plates · par 31" },
  { plates: 6, label: "Gojo-sized", sub: "6 plates · par 63" },
];

/* ---- art: backdrop + atlas, authored at 1x and drawn at SC ---- */
const STAGE_W = 112, STAGE_H = 72;
const POST_X = [23, 56, 89]; // upright axes, in stage px
const BASE_Y = 60; // where the bottom plate's axis meets the mat
const PITCH = 4; // each plate sits one rim-height above the one below
const PLATE_W = [29, 26, 23, 20, 17, 14];
const FACE_H = [16, 15, 13, 11, 10, 8]; // height of the top face; the rim adds PLATE_T
const PLATE_T = 4;
const POST = [194, 42, 11, 34] as const; // cap + stem + foot
const POST_TOP = BASE_Y + 2 - POST[3];
const SHADOW = [32, 0, 16, 5] as const;
const CROSS = [96, 0, 16, 16] as const;
const SPARK = [
  [168, 0, 9, 9],
  [178, 0, 7, 7],
  [186, 0, 5, 5],
] as const;
const DUST = [
  [78, 18, 5, 5],
  [70, 18, 7, 7],
  [60, 18, 9, 9],
] as const;
const ATLAS_URL = asset("assets/gym/gym-atlas.png");
const TIP = "Tap an upright to lift its top plate · tap another to set it down · keys 1 2 3";
function loadImg(src: string): HTMLImageElement {
  const i = new Image();
  i.src = src;
  return i;
}
const IMG = { stage: loadImg(asset("assets/gym/gym-rack-stage.png")), atlas: loadImg(ATLAS_URL) };
const ok = (i: HTMLImageElement): boolean => i.complete && i.naturalWidth > 0;
const SND = {
  clank: ["gym-plate-clank-1", "gym-plate-clank-2", "gym-plate-clank-3"],
  all: ["gym-plate-clank-1", "gym-plate-clank-2", "gym-plate-clank-3", "gym-plate-lift", "gym-plate-knock", "gym-thud"],
};

/** One leg of a plate's trip. */
interface Seg {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  dur: number; // seconds
  wait: number; // seconds before it starts
  ease: (t: number) => number;
  arc: number; // extra height at the midpoint, art px
  t: number;
  land?: { peg: number; level: number; soft: boolean };
}
/** Where a plate is drawn, as opposed to where the puzzle says it is. */
interface PlateView {
  x: number;
  y: number; // axis of its underside, stage px
  path: Seg[];
  sq: number; // landing squash 0..1
  wig: number; // refused-move wiggle, seconds left
}
interface Fx {
  kind: "spark" | "dust" | "cross";
  x: number;
  y: number;
  vx: number;
  vy: number;
  g: number;
  t: number;
  life: number;
}

let loop: LoopHandle | null = null;
let onClose: (() => void) | null = null;
let rkKey: ((e: KeyboardEvent) => void) | null = null;
let pegs: number[][] = []; // plate indices (into PLATES), bottom -> top
let held: { peg: number; plate: number } | null = null;
let moves = 0;
let par = 0;
let nPlates = 5;
let playing = false;
let portT = 0, talkUntil = 0, bubble = "";
// presentation state
let canvas: HTMLCanvasElement | null = null;
let sctx: CanvasRenderingContext2D | null = null;
let SC = 5;
let viewW = STAGE_W, viewX = 0;
let views: PlateView[] = [];
let fx: Fx[] = [];
let trauma = 0;
const thunk = [0, 0, 0]; // seconds of "settle" left per upright
let hoverPeg = -1;
let clock = 0;
let game = 0; // bumps on every start, so late timers from an old game do nothing
const reduceMotion = (): boolean => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const easeOut = (t: number): number => 1 - Math.pow(1 - t, 3);
const easeIn = (t: number): number => t * t;
const easeInOut = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

function say(t: string, d?: number): void {
  bubble = t;
  talkUntil = performance.now() + (d || 2600);
}
const el = (id: string): HTMLElement | null => document.getElementById(id);

export function open(opts?: OpenOpts): void {
  onClose = opts?.onClose ?? null;
  openOverlay(shell(), close);
  (el("rkClose") as HTMLElement).onclick = close;
  document.querySelectorAll<HTMLElement>("#rkSizes .diff-btn").forEach((b) => {
    b.onclick = () => start(+b.getAttribute("data-n")!);
  });
  document.querySelectorAll<HTMLElement>("#rkFloor .rk-hit").forEach((b) => {
    const i = +b.getAttribute("data-i")!;
    b.onclick = () => tapPeg(i);
    b.onpointerenter = (e) => {
      if (e.pointerType === "mouse") hoverPeg = i;
    };
    b.onpointerleave = () => {
      if (hoverPeg === i) hoverPeg = -1;
    };
  });
  rkKey = (e: KeyboardEvent): void => {
    if (e.key === "Escape") {
      close();
      return;
    }
    if (!playing) return;
    if (e.key === "1" || e.key === "2" || e.key === "3") tapPeg(+e.key - 1);
  };
  window.addEventListener("keydown", rkKey);
  window.addEventListener("resize", fit);
  canvas = el("rkStage") as HTMLCanvasElement;
  sctx = canvas.getContext("2d");
  fit();
  playing = false;
  portT = 0;
  views = [];
  fx = [];
  trauma = 0;
  hoverPeg = -1;
  say(pick(LINES.intro), 4200);
  SFX.preload(SND.all);
  loop = startLoop(step);
}
export function close(): void {
  closeOverlay();
  loop?.stop();
  loop = null;
  game++;
  window.removeEventListener("resize", fit);
  if (rkKey) {
    window.removeEventListener("keydown", rkKey);
    rkKey = null;
  }
  const fn = onClose;
  onClose = null;
  if (fn) fn();
}
export function isOpen(): boolean {
  return isOverlayOpen();
}

/** Largest integer scale that fits; narrow screens crop the side margins instead of scaling. */
function fit(): void {
  if (!canvas) return;
  const vw = window.innerWidth, vh = overlayHeight();
  const stacked = vw <= 760;
  // window chrome (see css/rack.css): padding + border, then the stage frame
  const availW = Math.min(620, vw * 0.94) - (stacked ? 36 : 60) - 18;
  const availH = vh - (stacked ? 330 : 310);
  let sc = 5;
  while (sc > 2 && (Math.floor(availW / sc) < 96 || Math.floor(availH / sc) < STAGE_H)) sc--;
  SC = sc;
  viewW = Math.max(80, Math.min(STAGE_W, Math.floor(availW / sc)));
  viewX = Math.round((STAGE_W - viewW) / 2);
  canvas.width = viewW * SC;
  canvas.height = STAGE_H * SC;
  canvas.style.width = viewW * SC + "px";
  canvas.style.height = STAGE_H * SC + "px";
  // the key legend sits under the stage, one key below each upright
  const keys = el("rkKeys");
  if (keys) {
    keys.style.width = viewW * SC + "px";
    Array.from(keys.children).forEach((k, i) => ((k as HTMLElement).style.left = (POST_X[i] + 0.5 - viewX) * SC + "px"));
  }
}

function shell(): string {
  return `<div class="mz-wrap rk-wrap rk2">
      <button class="chess-x" id="rkClose" aria-label="Close">✕</button>
      <div class="rk-head">
        <div class="drod-card">
          <div class="drod-port"><canvas id="rkPort" width="64" height="64"></canvas></div>
          <div class="drod-meta"><div class="drod-name">AMELIA</div><div class="drod-sub">rack marshal</div></div>
        </div>
        <div class="wk-stats rk-hud">
          <div class="wk-stat"><span class="wk-k">Moves</span><b id="rkMoves">0</b></div>
          <div class="wk-stat"><span class="wk-k">Par</span><b id="rkPar">–</b></div>
        </div>
      </div>
      <div class="drod-bubble" id="rkBubble"></div>
      <div class="chess-diff" id="rkSizes">
        <div class="diff-title">How much are we moving?</div>
        ${SIZES.map((s) => `<button class="diff-btn" data-n="${s.plates}"><b>${s.label}</b><small>${s.sub}</small></button>`).join("")}
      </div>
      <div class="rk-floor rk-stage hidden" id="rkFloor">
        <canvas id="rkStage" width="${STAGE_W * 3}" height="${STAGE_H * 3}" aria-hidden="true"></canvas>
        ${[0, 1, 2].map((i) => `<button class="rk-peg rk-hit" data-i="${i}" style="--i:${i}" aria-label="Upright ${i + 1}"></button>`).join("")}
      </div>
      <div class="rk-keys hidden" id="rkKeys" aria-hidden="true"><kbd>1</kbd><kbd>2</kbd><kbd>3</kbd></div>
      <div class="rk-tip hidden" id="rkTip" aria-live="polite">${TIP}</div>
    </div>`;
}

/** Axis position of a plate resting at `level` on an upright. */
const restY = (level: number): number => BASE_Y - level * PITCH;
/** Axis height at which a lifted plate clears the top of the upright. */
const hoverY = (plate: number): number => POST_TOP - FACE_H[plate] / 2 - 3;

function start(n: number): void {
  nPlates = n;
  par = Math.pow(2, n) - 1;
  pegs = [Array.from({ length: n }, (_, i) => i), [], []];
  held = null;
  moves = 0;
  playing = true;
  game++;
  el("rkSizes")!.classList.add("hidden");
  el("rkFloor")!.classList.remove("hidden");
  el("rkTip")!.classList.remove("hidden");
  el("rkKeys")!.classList.remove("hidden");
  el("rkPar")!.textContent = String(par);
  el("rkMoves")!.textContent = "0";
  el("rkFloor")!.querySelector(".rk-done")?.remove();
  say(pick(LINES.rule), 3600);
  // the plates drop onto the first upright one after another
  const calm = reduceMotion();
  fx = [];
  views = PLATES.map((_, i) => {
    const y = restY(i);
    const v: PlateView = { x: POST_X[0], y, path: [], sq: 0, wig: 0 };
    if (i < n && !calm) {
      v.y = -16;
      v.path = [{ x0: POST_X[0], y0: -16, x1: POST_X[0], y1: y, dur: 0.22, wait: 0.08 + i * 0.09, ease: easeIn, arc: 0, t: 0, land: { peg: 0, level: i, soft: true } }];
    }
    return v;
  });
  fit();
  render();
}

function tapPeg(i: number): void {
  if (!playing) return;
  if (held === null) {
    const stack = pegs[i];
    if (!stack.length) return;
    held = { peg: i, plate: stack[stack.length - 1] };
    lift(held.plate, i);
    render();
    return;
  }
  // drop on i (tapping the source peg just puts it back)
  if (i === held.peg) {
    setDown(held.plate, i, pegs[i].length - 1, false);
    held = null;
    render();
    return;
  }
  const top = pegs[i][pegs[i].length - 1];
  if (top !== undefined && held.plate < top) {
    // bigger (lower index = bigger) onto smaller: refused
    say(pick(LINES.illegal), 2400);
    wiggle(i);
    return;
  }
  pegs[held.peg].pop();
  pegs[i].push(held.plate);
  setDown(held.plate, i, pegs[i].length - 1, true);
  held = null;
  moves++;
  el("rkMoves")!.textContent = String(moves);
  bump("rkMoves");
  if (moves === par && Math.random() < 0.8) say(pick(LINES.stuck), 2400);
  else if (Math.random() < 0.18) say(pick(LINES.good), 1600);
  render();
  if (pegs[2].length === nPlates) finish();
}

/* ---- plate motion ---- */
/** Lift: straight up off the upright, easing out as it clears the top. */
function lift(plate: number, peg: number): void {
  const v = views[plate];
  if (!v) return;
  const dur = reduceMotion() ? 0.01 : 0.18;
  v.path = [{ x0: v.x, y0: v.y, x1: POST_X[peg], y1: hoverY(plate), dur, wait: 0, ease: easeOut, arc: 0, t: 0 }];
  SFX.play("gym-plate-lift", { volume: 0.35, rate: 0.9 + plate * 0.06 });
}
/** Set down: across in an arc (if it changes upright), then down the upright onto the stack. */
function setDown(plate: number, peg: number, level: number, travel: boolean): void {
  const v = views[plate];
  if (!v) return;
  const calm = reduceMotion();
  const hy = hoverY(plate), ry = restY(level);
  const path: Seg[] = [];
  let fromX = v.x, fromY = v.y;
  if (travel) {
    const dist = Math.abs(POST_X[peg] - v.x);
    path.push({ x0: fromX, y0: fromY, x1: POST_X[peg], y1: hy, dur: calm ? 0.01 : 0.14 + dist * 0.0013, wait: 0, ease: easeInOut, arc: calm ? 0 : 4 + dist * 0.03, t: 0 });
    fromX = POST_X[peg];
    fromY = hy;
  }
  path.push({ x0: fromX, y0: fromY, x1: POST_X[peg], y1: ry, dur: calm ? 0.01 : 0.07 + Math.abs(ry - fromY) * 0.0035, wait: 0, ease: easeIn, arc: 0, t: 0, land: { peg, level, soft: false } });
  v.path = path;
}
/** A plate reached its resting place: squash, settle the stack, clank, a little debris. */
function landed(plate: number, where: { peg: number; level: number; soft: boolean }): void {
  const v = views[plate];
  const calm = reduceMotion();
  if (!calm) {
    v.sq = 1;
    thunk[where.peg] = 0.07;
    if (!where.soft) trauma = Math.min(1, trauma + 0.2 + (5 - plate) * 0.03);
    const half = PLATE_W[plate] / 2;
    for (const side of [-1, 1]) {
      if (where.level === 0) fx.push({ kind: "dust", x: v.x + side * (half - 1), y: v.y + FACE_H[plate] / 2 - 2, vx: side * (10 + Math.random() * 8), vy: -4 - Math.random() * 4, g: 0, t: 0, life: 0.4 });
      else if (!where.soft) fx.push({ kind: "spark", x: v.x + side * (half - 2), y: v.y, vx: side * (26 + Math.random() * 22), vy: -24 - Math.random() * 18, g: 160, t: 0, life: 0.26 + Math.random() * 0.12 });
    }
  }
  // bigger plates ring lower; a plate on the mat lands with a thud under the ring
  const rate = 0.78 + plate * 0.075;
  const vol = where.soft ? 0.22 : 0.5;
  SFX.play(SND.clank, { volume: where.level === 0 ? vol * 0.6 : vol, rate });
  if (where.level === 0) SFX.play("gym-thud", { volume: vol * 0.7, rate: 0.9 });
}

/** Refused move: the plate lunges at the upright and bounces back, shaking its head. */
function wiggle(i: number): void {
  if (!held) return;
  const v = views[held.plate];
  const calm = reduceMotion();
  const hy = hoverY(held.plate), home = POST_X[held.peg];
  if (!calm) {
    const toward = home + Math.sign(POST_X[i] - home) * 7;
    v.path = [
      { x0: v.x, y0: v.y, x1: toward, y1: hy, dur: 0.07, wait: 0, ease: easeOut, arc: 0, t: 0 },
      { x0: toward, y0: hy, x1: home, y1: hy, dur: 0.16, wait: 0, ease: easeOut, arc: 0, t: 0 },
    ];
    v.wig = 0.34;
    trauma = Math.min(1, trauma + 0.3);
  }
  fx.push({ kind: "cross", x: POST_X[i], y: POST_TOP - 9, vx: 0, vy: calm ? 0 : -6, g: 0, t: 0, life: 0.6 });
  const b = document.querySelectorAll<HTMLElement>("#rkFloor .rk-hit")[i];
  if (b) {
    b.classList.remove("no");
    void b.offsetWidth;
    b.classList.add("no");
  }
  SFX.play("gym-plate-knock", { volume: 0.5 }); // iron knocks on the upright
}

/** Replay an element's pop animation. */
function bump(id: string): void {
  const n = el(id);
  if (!n) return;
  n.classList.remove("bump");
  void n.offsetWidth;
  n.classList.add("bump");
}

function finish(): void {
  playing = false;
  const stars = moves === par ? 3 : moves <= Math.round(par * 1.6) ? 2 : 1;
  P.record("rackStars", stars);
  if (moves === par) P.flag("rackPar");
  say(pick(stars === 3 ? LINES.done3 : stars === 2 ? LINES.done2 : LINES.done1), 5200);
  const calm = reduceMotion();
  const mine = game;
  // let the last plate land, give the finished stack a little hop, then bring up the card
  if (!calm) {
    setTimeout(() => {
      if (mine !== game) return;
      pegs[2].forEach((plate, level) => {
        const v = views[plate];
        const y = restY(level);
        v.path = [{ x0: POST_X[2], y0: y, x1: POST_X[2], y1: y, dur: 0.26, wait: level * 0.05, ease: (t) => t, arc: 4, t: 0 }];
      });
      for (let k = 0; k < 12; k++) {
        const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.4, sp = 30 + Math.random() * 50;
        fx.push({ kind: "spark", x: POST_X[2] + (Math.random() - 0.5) * 18, y: restY(nPlates - 1) - 6, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, g: 90, t: 0, life: 0.5 + Math.random() * 0.4 });
      }
    }, 560);
  }
  setTimeout(
    () => {
      if (mine !== game) return;
      showDone(stars);
    },
    calm ? 250 : 1050,
  );
}

function showDone(stars: number): void {
  const floor = el("rkFloor");
  if (!floor) return;
  floor.querySelector(".rk-done")?.remove();
  const bg = `style="background-image:url('${ATLAS_URL}')"`;
  const card = document.createElement("div");
  card.className = "rk-done";
  card.innerHTML = `<div class="rk-done-card">
      <div class="rk-done-stars" role="img" aria-label="${stars} of 3 stars">${[0, 1, 2].map((i) => `<i class="rk-star${i < stars ? " on" : ""}" style="--i:${i};background-image:url('${ATLAS_URL}')"><b ${bg}></b></i>`).join("")}</div>
      <div class="rk-done-sub">${moves} moves · par ${par}</div>
      <div class="rk-done-btns">
        <button class="ctl-btn" id="rkAgain">Re-rack again</button>
        <button class="ctl-btn ghost" id="rkSize">Change weights</button>
      </div></div>`;
  floor.appendChild(card);
  (el("rkAgain") as HTMLElement).onclick = () => start(nPlates);
  (el("rkSize") as HTMLElement).onclick = () => {
    el("rkSizes")!.classList.remove("hidden");
    el("rkFloor")!.classList.add("hidden");
    el("rkTip")!.classList.add("hidden");
    el("rkKeys")!.classList.add("hidden");
  };
}

/** Sync the DOM that sits around the scene: button labels and the "holding" note. */
function render(): void {
  document.querySelectorAll<HTMLElement>("#rkFloor .rk-hit").forEach((b, i) => {
    const stack = pegs[i] || [];
    const isHeld = !!held && held.peg === i;
    const resting = isHeld ? stack.slice(0, -1) : stack;
    const list = resting.length ? resting.map((p) => PLATES[p].kg).join(", ") + " kg, bottom to top" : "empty";
    b.setAttribute("aria-label", `Upright ${i + 1}: ${list}${isHeld ? `. Holding the ${PLATES[held!.plate].kg} kg plate above it` : ""}`);
    b.classList.toggle("lift", isHeld);
  });
  const tip = el("rkTip");
  if (tip) tip.textContent = held ? `Holding the ${PLATES[held.plate].kg} kg plate · tap an upright to set it down` : TIP;
}

/* ---- drawing ---- */
function advance(dt: number): void {
  for (let i = 0; i < views.length; i++) {
    const v = views[i];
    v.sq *= Math.exp(-dt / 0.06);
    if (v.sq < 0.02) v.sq = 0;
    v.wig = Math.max(0, v.wig - dt);
    let left = dt;
    while (v.path.length && left > 0) {
      const s = v.path[0];
      if (s.wait > 0) {
        const w = Math.min(s.wait, left);
        s.wait -= w;
        left -= w;
        continue;
      }
      s.t += left;
      const u = Math.min(1, s.t / s.dur);
      const e = s.ease(u);
      v.x = s.x0 + (s.x1 - s.x0) * e;
      v.y = s.y0 + (s.y1 - s.y0) * e - s.arc * Math.sin(Math.PI * u);
      if (u < 1) break;
      left = s.t - s.dur;
      v.path.shift();
      if (s.land) landed(i, s.land);
    }
  }
  for (const p of fx) {
    p.t += dt;
    p.vy += p.g * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
  }
  fx = fx.filter((p) => p.t < p.life);
  trauma = Math.max(0, trauma - dt * 1.6);
  for (let i = 0; i < 3; i++) thunk[i] = Math.max(0, thunk[i] - dt);
}
/** Smooth noise in -1..1 (simplex), so the shake wobbles instead of jittering. */
const noise = createNoise2D();

function drawStage(now: number): void {
  const c = sctx;
  if (!c || !ok(IMG.stage) || !ok(IMG.atlas)) return;
  c.imageSmoothingEnabled = false;
  const W = viewW * SC, H = STAGE_H * SC;
  const calm = reduceMotion();
  let shx = 0, shy = 0;
  if (trauma > 0 && !calm) {
    const m = Math.min(6, SC * 1.2) * trauma * trauma;
    shx = Math.round(m * noise(now * 0.04, 3));
    shy = Math.round(m * noise(now * 0.04, 4));
  }
  c.drawImage(IMG.stage, viewX, 0, viewW, STAGE_H, 0, 0, W, H);
  if (shx || shy) c.drawImage(IMG.stage, viewX, 0, viewW, STAGE_H, shx, shy, W, H);
  const X = (ax: number): number => Math.round((ax - viewX) * SC) + shx;
  const Y = (ay: number): number => Math.round(ay * SC) + shy;
  const put = (r: readonly number[], ax: number, ay: number): void => c.drawImage(IMG.atlas, r[0], r[1], r[2], r[3], X(ax), Y(ay), r[2] * SC, r[3] * SC);
  if (!views.length) return;

  const flying = (p: number): boolean => views[p].path.length > 0 || (!!held && held.plate === p);
  for (let peg = 0; peg < 3; peg++) {
    const px = POST_X[peg];
    const resting = pegs[peg].filter((p) => !flying(p));
    const settle = thunk[peg] > 0 ? 1 : 0; // the stack dips one art pixel as a plate lands on it
    // shadow under the stack: the bag's shadow sprite, its uniform middle widened to the bottom plate
    const bottom = pegs[peg][0];
    if (bottom !== undefined && !(flying(bottom) && views[bottom].y < BASE_Y - 8)) {
      const w = PLATE_W[bottom] + 2, sy = BASE_Y + FACE_H[bottom] / 2 - 2;
      c.globalAlpha = 0.3;
      c.drawImage(IMG.atlas, SHADOW[0], SHADOW[1], 5, 5, X(px - w / 2), Y(sy), 5 * SC, 5 * SC);
      c.drawImage(IMG.atlas, SHADOW[0] + 5, SHADOW[1], 6, 5, X(px - w / 2) + 5 * SC, Y(sy), X(px + w / 2) - X(px - w / 2) - 10 * SC, 5 * SC);
      c.drawImage(IMG.atlas, SHADOW[0] + 11, SHADOW[1], 5, 5, X(px + w / 2) - 5 * SC, Y(sy), 5 * SC, 5 * SC);
      c.globalAlpha = 1;
    }
    put(POST, px - 5, POST_TOP);
    // resting plates, bottom to top
    let topFace = BASE_Y; // y where the upright comes back out of the stack
    resting.forEach((p) => {
      const v = views[p];
      const peek = hoverPeg === peg && !held && playing && p === resting[resting.length - 1] && pegs[peg][pegs[peg].length - 1] === p ? 1 : 0;
      drawPlate(c, p, v.x, v.y + settle - peek, v.sq, true, X, Y);
      topFace = v.y + settle - peek - PLATE_T;
    });
    // the upright passes through the plates: redraw the part above the top one in front
    if (resting.length) {
      const rows = Math.max(0, Math.min(POST[3], Math.round(topFace - POST_TOP)));
      if (rows > 0) c.drawImage(IMG.atlas, POST[0], POST[1], POST[2], rows, X(px - 5), Y(POST_TOP), POST[2] * SC, rows * SC);
    }
  }
  // plates in the air go on top of everything, lowest first
  const air = views.map((_, i) => i).filter((p) => p < nPlates && flying(p));
  air.sort((a, b) => views[b].y - views[a].y);
  for (const p of air) {
    const v = views[p];
    const isHeld = !!held && held.plate === p && !v.path.length;
    const bob = isHeld && !calm ? Math.round(Math.sin(clock * 3.2)) : 0;
    const wig = v.wig > 0 ? Math.round(Math.sin(v.wig * 60) * 2 * (v.wig / 0.34)) : 0;
    drawPlate(c, p, v.x + wig, v.y + bob, v.sq, false, X, Y);
    // while it slides along an upright the plate is threaded on it: the stem shows above its face
    const peg = POST_X.findIndex((px) => Math.abs(px - v.x) < 1);
    if (peg >= 0) {
      const rows = Math.max(0, Math.min(POST[3], Math.round(v.y + bob - PLATE_T - POST_TOP)));
      if (rows > 0) c.drawImage(IMG.atlas, POST[0], POST[1], POST[2], rows, X(POST_X[peg] - 5), Y(POST_TOP), POST[2] * SC, rows * SC);
    }
  }

  for (const p of fx) {
    const t = p.t / p.life;
    if (p.kind === "spark") {
      const r = SPARK[t < 0.3 ? 1 : 2];
      c.globalAlpha = t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4;
      put(r, p.x - r[2] / 2, p.y - r[3] / 2);
    } else if (p.kind === "dust") {
      const r = DUST[Math.min(2, Math.floor(t * 3))];
      c.globalAlpha = 0.8 * (1 - t);
      put(r, p.x - r[2] / 2, p.y - r[3] / 2);
    } else {
      // the cross pops in a size larger for two frames, then holds and fades
      c.globalAlpha = t < 0.65 ? 1 : 1 - (t - 0.65) / 0.35;
      put(CROSS, p.x - 8, p.y - 8);
    }
    c.globalAlpha = 1;
  }
}

/**
 * Draw plate `p` with the centre of its underside at (ax, ay). A resting plate snaps to the art
 * grid; one in the air moves in whole screen pixels. `sq` squashes it down onto that point.
 */
function drawPlate(c: CanvasRenderingContext2D, p: number, ax: number, ay: number, sq: number, snap: boolean, X: (n: number) => number, Y: (n: number) => number): void {
  const w = PLATE_W[p], h = FACE_H[p] + PLATE_T;
  let left = ax + 0.5 - w / 2, bottom = ay + (FACE_H[p] - 1) / 2 + 1;
  if (snap) {
    left = Math.floor(left);
    bottom = Math.floor(bottom);
  }
  const sy = 1 - 0.2 * sq, sx = 1 / sy;
  const dw = Math.round(w * SC * sx), dh = Math.round(h * SC * sy);
  const dx = X(left) + Math.round((w * SC - dw) / 2), dy = Y(bottom) - dh;
  c.drawImage(IMG.atlas, p * 30, 84, w, h, dx, dy, dw, dh);
}

function step(dt: number): void {
  try {
    const now = performance.now();
    clock += dt;
    advance(dt);
    drawStage(now);
    portT += dt;
    const talking = now < talkUntil;
    const pc = el("rkPort") as HTMLCanvasElement | null;
    if (pc) {
      const c = pc.getContext("2d");
      if (c) drawPortraitFrame(c, "port_Girl", talking ? Math.floor(portT * 13) : 0, 64, 64);
    }
    const bub = el("rkBubble");
    if (bub) {
      const show = now < talkUntil && bubble;
      if (show) bub.textContent = bubble; // keep the words while the bubble fades out
      bub.classList.toggle("show", !!show);
    }
  } catch (err) {
    console.error("rack loop", err);
  }
}
