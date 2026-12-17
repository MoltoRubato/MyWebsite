/* ============================================================
   WORKOUT — Gym "Combo Trainer" (trainer: Gojo).
   Gojo calls punch combos; hit the arrow keys (or WASD / on-screen
   buttons) in order before the timer runs out. 8 quick combos.

   The stage is sprite art at an integer scale: a gym backdrop, a
   heavy bag that swings from its mount (drawn row by row so the lean
   stays crisp), and small particle sprites. Each clean hit answers
   with hit-stop, a white flash, squash and stretch, a burst from the
   point of contact, noise-driven shake and a layered punch sample.
   Combos, timing, scoring and the progress calls are unchanged.
   ============================================================ */
import "../../css/workout.css";
import { asset } from "../asset";
import { drawPortraitFrame } from "../sprites";
import { pick } from "../core/util";
import { KEY_DIR } from "../core/constants";
import type { Dir } from "../core/types";
import { openOverlay, closeOverlay, isOverlayOpen, overlayHeight, startLoop, type LoopHandle } from "./base";
import * as P from "../progress";
import * as SFX from "../sfx";
import { createNoise2D } from "simplex-noise";

interface OpenOpts {
  onClose?: () => void;
}
type Phase = "ready" | "play" | "gap" | "done";
/** The bag: a damped pendulum (a) plus a vertical spring (y) and a squash amount (sq). */
interface Bag {
  a: number; // lean in radians, + = bottom swings right
  va: number;
  y: number; // lift in art px, - = up
  vy: number;
  sq: number; // + = taller and thinner, - = shorter and wider
}
type FxKind = "burst" | "ring" | "spark" | "dust" | "swoosh" | "miss";
interface Fx {
  kind: FxKind;
  x: number; // stage art px
  y: number;
  vx: number;
  vy: number;
  g: number;
  t: number;
  life: number;
  dir?: Dir;
}

const TOTAL = 8;
const DIRS: Dir[] = ["left", "up", "right", "down"];
const LINES = {
  intro: ["Hands up. Follow my combos — eyes sharp.", "Ryan's got fast hands. Let's see yours.", "Listen for the combo, then let 'em fly."],
  good: ["Sharp!", "That's it!", "Clean combo!", "Beautiful hands!", "Ryan would nod at that."],
  great: ["UNREAL. Keep it up!", "You're a machine!", "Coach is impressed."],
  miss: ["Nope — reset.", "Sloppy! Again.", "Eyes on the combo!", "Dropped it."],
  timeout: ["Too slow! Faster hands.", "Tick tock. Move!"],
  endLow: ["Rough round. Shake it off, again tomorrow.", "Eh. Ryan started there too. Keep at it."],
  endMid: ["Solid session. Real hands on you.", "Not bad! You've got rhythm."],
  endHigh: ["MONSTER session. New record!", "Throughout heaven and earth… you alone hit clean.", "That's championship work."],
};

/* ---- art: stage backdrop + atlas, authored at 1x and drawn at SC ---- */
const STAGE_W = 112, STAGE_H = 68;
const PIVOT_X = 56, PIVOT_Y = 18; // where the chains meet the mount, in stage px
const BAG_W = 16, BAG_H = 31; // chains (rows 0-9) + body (rows 10-30)
const CHAIN_ROWS = 10;
const ATLAS_URL = asset("assets/gym/gym-atlas.png");
function loadImg(src: string): HTMLImageElement {
  const i = new Image();
  i.src = src;
  return i;
}
const IMG = { stage: loadImg(asset("assets/gym/gym-stage.png")), atlas: loadImg(ATLAS_URL) };
const ok = (i: HTMLImageElement): boolean => i.complete && i.naturalWidth > 0;
// atlas rects [x, y, w, h]
const A = {
  mount: [0, 0, 16, 17],
  bag: [16, 0, 16, 31],
  shadow: [32, 0, 16, 5],
  miss: [96, 0, 16, 16],
  burst: [
    [128, 0, 16, 16],
    [145, 0, 12, 12],
    [158, 0, 8, 8],
  ],
  spark: [
    [168, 0, 9, 9],
    [178, 0, 7, 7],
    [186, 0, 5, 5],
  ],
  ring: [
    [181, 18, 8, 8],
    [168, 18, 12, 12],
    [151, 18, 16, 16],
    [128, 18, 22, 22],
  ],
  dust: [
    [78, 18, 5, 5],
    [70, 18, 7, 7],
    [60, 18, 9, 9],
    [48, 18, 11, 11],
  ],
  swoosh: [96, 17, 14, 14],
} as const;
const DIR_IDX: Record<Dir, number> = { right: 0, left: 1, down: 2, up: 3 }; // column order of the arrow buttons in the atlas
const DIR_NAME: Record<Dir, string> = { left: "Left", right: "Right", up: "Up", down: "Down" };

const SND = {
  punch: ["gym-punch-1", "gym-punch-2", "gym-punch-3", "gym-punch-4", "gym-punch-5"],
  whoosh: ["gym-whoosh-1", "gym-whoosh-2", "gym-whoosh-3"],
  all: ["gym-punch-1", "gym-punch-2", "gym-punch-3", "gym-punch-4", "gym-punch-5", "gym-thud", "gym-whoosh-1", "gym-whoosh-2", "gym-whoosh-3", "gym-chain", "gym-bell"],
};

let loop: LoopHandle | null = null;
let onClose: (() => void) | null = null;
let phase: Phase = "ready";
let combos: Dir[][] = [];
let ci = 0;
let mi = 0;
let comboTime = 0;
let comboMax = 0;
let score = 0;
let streak = 0;
let best = P.num("gymBest"); // legacy "gymBest2" is migrated inside progress.ts
let portT = 0;
let talkUntil = 0;
let bubble = "";
// presentation state
let canvas: HTMLCanvasElement | null = null;
let bctx: CanvasRenderingContext2D | null = null;
let SC = 6; // integer screen px per art px
let viewW = STAGE_W, viewH = STAGE_H, viewX = 0, viewY = 0; // the part of the stage on screen
let bag: Bag = { a: 0, va: 0, y: 0, vy: 0, sq: 0 };
let fx: Fx[] = [];
let trauma = 0; // 0..1, shake = trauma squared
let freeze = 0; // hit-stop seconds left
let flash = 0; // white-flash seconds left
let whiteBag: HTMLCanvasElement | null = null;
let chain = 0; // clean hits in a row (display only)
let landed = 0; // combos completed this round (display only)
let shownScore = 0;
let clock = 0;
const reduceMotion = (): boolean => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function say(t: string, d?: number): void {
  bubble = t;
  talkUntil = performance.now() + (d || 2200);
}
const el = (id: string): HTMLElement | null => document.getElementById(id);

export function open(opts?: OpenOpts): void {
  onClose = opts?.onClose ?? null;
  openOverlay(shell(), close);
  (el("wkClose") as HTMLElement).onclick = close;
  (el("wkStart") as HTMLElement).onclick = start;
  canvas = el("wkBag") as HTMLCanvasElement;
  bctx = canvas.getContext("2d");
  fit();
  window.addEventListener("resize", fit);
  wireInput();
  phase = "ready";
  portT = 0;
  score = 0;
  shownScore = 0;
  streak = 0;
  chain = 0;
  bag = { a: 0, va: 0.5, y: 0, vy: 0, sq: 0 };
  fx = [];
  trauma = 0;
  freeze = 0;
  flash = 0;
  say(pick(LINES.intro), 3400);
  renderCombo(false);
  SFX.preload(SND.all);
  loop = startLoop(step);
}
export function close(): void {
  closeOverlay();
  loop?.stop();
  loop = null;
  window.removeEventListener("keydown", onKey);
  window.removeEventListener("resize", fit);
  const fn = onClose;
  if (fn) fn();
}
export function isOpen(): boolean {
  return isOverlayOpen();
}

/** Largest integer scale that fits; the view crops the stage around the bag instead of scaling it. */
function fit(): void {
  if (!canvas) return;
  const vw = window.innerWidth, vh = overlayHeight();
  const stacked = vw <= 760;
  const wrapW = Math.min(stacked ? 720 : 900, vw * 0.94);
  // window chrome (see css/workout.css): padding + border, the side panel, the stage frame
  const availW = stacked ? wrapW - 36 - 18 : wrapW - 60 - 300 - 22 - 18;
  // stacked, the stage is capped so the combo prompts and the touch pad stay on screen
  const availH = stacked ? Math.min(vh * 0.27, 216) : Math.min(vh - 150, 440);
  let sc = 6;
  while (sc > 2 && (Math.floor(availW / sc) < 64 || Math.floor(availH / sc) < 56)) sc--;
  SC = sc;
  viewW = Math.max(40, Math.min(STAGE_W, Math.floor(availW / sc)));
  viewH = Math.max(40, Math.min(STAGE_H, Math.floor(availH / sc)));
  viewX = Math.max(0, Math.min(STAGE_W - viewW, Math.round(PIVOT_X - viewW / 2)));
  viewY = Math.min(4, STAGE_H - viewH); // trim the ceiling trim first, then the floor
  canvas.width = viewW * SC;
  canvas.height = viewH * SC;
  canvas.style.width = viewW * SC + "px";
  canvas.style.height = viewH * SC + "px";
  canvas.style.maxHeight = "none";
}

function arrowHtml(d: Dir, cls: string, i: number): string {
  return `<span class="wk-ar ${cls}" role="img" aria-label="${DIR_NAME[d]}" style="--d:${DIR_IDX[d]};--i:${i};background-image:url('${ATLAS_URL}')"></span>`;
}
function padBtn(d: Dir): string {
  return `<button data-d="${d}" aria-label="${DIR_NAME[d]}" style="--d:${DIR_IDX[d]};background-image:url('${ATLAS_URL}')"></button>`;
}

function shell(): string {
  return `<div class="wk-wrap wk2">
      <button class="chess-x" id="wkClose" aria-label="Close">✕</button>
      <div class="wk-left wk-stage" id="wkLeft">
        <canvas id="wkBag" width="${STAGE_W * 3}" height="${STAGE_H * 3}" aria-label="Heavy bag"></canvas>
        <div class="wk-chain" id="wkChain" aria-hidden="true"><b id="wkChainN">0</b><span>hits</span></div>
        <div class="wk-hint" id="wkHint"><span class="wk-hint-key">Arrow keys or WASD</span><span class="wk-hint-touch">Tap the arrows below</span></div>
      </div>
      <div class="wk-right">
        <div class="drod-card">
          <div class="drod-port"><canvas id="wkPort" width="64" height="64"></canvas></div>
          <div class="drod-meta"><div class="drod-name">GOJO</div><div class="drod-sub" id="wkSub">your trainer</div></div>
        </div>
        <div class="drod-bubble" id="wkBubble"></div>
        <div class="wk-combo-box">
          <div class="wk-combo-head"><span id="wkComboName">Get ready…</span><span class="wk-combo-count" id="wkCount">0/${TOTAL}</span></div>
          <div class="wk-arrows" id="wkArrows"></div>
          <div class="wk-cdwrap"><div class="wk-cd" id="wkCd"></div></div>
        </div>
        <div class="wk-stats">
          <div class="wk-stat"><span class="wk-k">Score</span><b id="wkScore">0</b></div>
          <div class="wk-stat"><span class="wk-k">Streak</span><b id="wkStreak">0</b></div>
          <div class="wk-stat"><span class="wk-k">Best</span><b id="wkBest">${best}</b></div>
        </div>
        <button class="ctl-btn" id="wkStart">Start training</button>
        <div class="wk-dpad wk-pad" id="wkDpad">
          ${padBtn("up")}<div class="wk-dmid">${padBtn("left")}${padBtn("down")}${padBtn("right")}</div>
        </div>
      </div>
    </div>`;
}

function start(): void {
  score = 0;
  shownScore = 0;
  streak = 0;
  chain = 0;
  landed = 0;
  ci = 0;
  phase = "play";
  combos = [];
  for (let i = 0; i < TOTAL; i++) {
    const len = 3 + Math.floor(i / 3); // 3,3,3,4,4,4,5,5
    const seq: Dir[] = [];
    for (let j = 0; j < len; j++) seq.push(DIRS[Math.floor(Math.random() * 4)]);
    combos.push(seq);
  }
  (el("wkStart") as HTMLElement).classList.add("off");
  el("wkScore")!.textContent = "0";
  el("wkStreak")!.textContent = "0";
  el("wkResult")?.remove();
  el("wkHint")?.classList.add("gone");
  showChain();
  loadCombo(0);
  say("Here we go — combo one!", 1600);
  SFX.play("gym-bell", { volume: 0.4, jitter: 0.01 }); // the round bell
}

function loadCombo(i: number): void {
  ci = i;
  mi = 0;
  comboMax = Math.max(1.5, 2.8 - i * 0.13);
  comboTime = comboMax;
  el("wkComboName")!.textContent = "Combo " + (i + 1) + " — follow Gojo!";
  el("wkCount")!.textContent = i + 1 + "/" + TOTAL;
  renderCombo(true);
}

/** Build the prompt row. `fresh` deals the arrows in; otherwise only their states change. */
function renderCombo(fresh: boolean): void {
  const wrap = el("wkArrows");
  if (!wrap) return;
  if (phase !== "play" || !combos[ci]) {
    wrap.innerHTML = "";
    return;
  }
  if (fresh || wrap.children.length !== combos[ci].length) {
    wrap.innerHTML = combos[ci].map((d, i) => arrowHtml(d, fresh ? "in" : "", i)).join("");
    wrap.setAttribute("aria-label", "Combo: " + combos[ci].map((d) => DIR_NAME[d]).join(", "));
  }
  Array.from(wrap.children).forEach((n, i) => {
    if (!fresh) n.classList.remove("in"); // dealt in already: later state changes must not replay it
    n.classList.toggle("done", i < mi);
    n.classList.toggle("active", i === mi);
    n.classList.toggle("just", i === mi - 1);
  });
}

function hit(dir: Dir): void {
  pressPad(dir);
  if (phase !== "play") return;
  const seq = combos[ci];
  if (!seq) return;
  if (dir === seq[mi]) {
    const last = mi + 1 >= seq.length;
    chain++;
    punch(dir, last);
    popWord(dir);
    showChain();
    mi++;
    if (mi >= seq.length) comboDone(true);
    else renderCombo(false);
  } else {
    whiff(dir);
    comboFail("miss");
  }
}

function comboDone(success: boolean): void {
  if (success) {
    const timeBonus = Math.round(comboTime * 22);
    const base = combos[ci].length * 14;
    streak++;
    landed++;
    const sb = streak >= 3 ? streak * 8 : 0;
    score += base + timeBonus + sb;
    el("wkStreak")!.textContent = String(streak);
    bump("wkStreak");
    bump("wkScore");
    if (streak >= 4 && Math.random() < 0.6) say(pick(LINES.great), 1500);
    else if (Math.random() < 0.5) say(pick(LINES.good), 1300);
    flashBox("ok");
    renderCombo(false);
  }
  next();
}
function comboFail(reason: "miss" | "timeout"): void {
  streak = 0;
  chain = 0;
  showChain();
  el("wkStreak")!.textContent = "0";
  say(pick(reason === "timeout" ? LINES.timeout : LINES.miss), 1500);
  flashBox("bad");
  if (reason === "timeout") {
    addTrauma(0.3);
    el("wkArrows")?.classList.add("fail");
  }
  next();
}
function next(): void {
  if (ci + 1 >= TOTAL) {
    endRound();
    return;
  }
  phase = "gap";
  const nextI = ci + 1;
  setTimeout(() => {
    if (phase === "gap") {
      phase = "play";
      el("wkArrows")?.classList.remove("fail");
      loadCombo(nextI);
    }
  }, 360);
}
function flashBox(kind: "ok" | "bad"): void {
  const b = document.querySelector(".wk-combo-box") as HTMLElement | null;
  if (!b) return;
  b.classList.remove("ok", "bad");
  void b.offsetWidth;
  b.classList.add(kind);
}
/** Replay an element's pop animation. */
function bump(id: string): void {
  const n = el(id);
  if (!n) return;
  n.classList.remove("bump");
  void n.offsetWidth;
  n.classList.add("bump");
}

function endRound(): void {
  phase = "done";
  el("wkArrows")!.innerHTML = "";
  el("wkArrows")!.classList.remove("fail");
  el("wkComboName")!.textContent = "Round complete!";
  const btn = el("wkStart") as HTMLElement;
  btn.classList.remove("off");
  btn.textContent = "Train again";
  let line: string;
  let record = false;
  if (score > best) {
    best = score;
    P.record("gymBest", best);
    el("wkBest")!.textContent = String(best);
    bump("wkBest");
    line = pick(LINES.endHigh);
    record = true;
  } else if (score >= 300) {
    line = pick(LINES.endMid);
  } else {
    line = pick(LINES.endLow);
  }
  say(score + " pts. " + line, 5200);
  showResult(record);
}

/** Round summary over the stage. */
function showResult(record: boolean): void {
  const stage = el("wkLeft");
  if (!stage) return;
  el("wkResult")?.remove();
  const star = `<i class="wk-star" style="background-image:url('${ATLAS_URL}')"></i>`;
  const card = document.createElement("div");
  card.className = "wk-result" + (record ? " record" : "");
  card.id = "wkResult";
  card.innerHTML = `<div class="wk-result-card">
      <div class="wk-result-title">Round complete</div>
      <div class="wk-result-score"><b id="wkResScore">0</b><span>pts</span></div>
      <div class="wk-result-row"><span>Combos <b>${landed}/${TOTAL}</b></span><span>Best <b>${best}</b></span></div>
      ${record ? `<div class="wk-result-new">${star}<span>New best!</span>${star}</div>` : ""}
    </div>`;
  stage.appendChild(card);
  // count the score up (short, eased); reduced motion shows it straight away
  const target = score, t0 = performance.now(), dur = reduceMotion() ? 0 : 650;
  const out = card.querySelector("#wkResScore") as HTMLElement;
  const tick = (): void => {
    if (!out.isConnected) return;
    const t = dur ? Math.min(1, (performance.now() - t0) / dur) : 1;
    out.textContent = String(Math.round(target * (1 - Math.pow(1 - t, 3))));
    if (t < 1) requestAnimationFrame(tick);
  };
  tick();
  // end of the round: the bell, twice
  SFX.play("gym-bell", { volume: 0.42, delay: 0.1, jitter: 0.01 });
  SFX.play("gym-bell", { volume: 0.36, delay: 0.34, jitter: 0.01 });
}

/* ---- bag physics + fx ---- */
function addTrauma(n: number): void {
  trauma = Math.min(1, trauma + n);
}
/** Smooth noise in -1..1 (simplex), so the shake wobbles instead of jittering. */
const noise = createNoise2D();

/** A clean hit: impulse, squash, hit-stop, flash, burst, shake and the layered sample. */
function punch(dir: Dir, finisher: boolean): void {
  const calm = reduceMotion();
  const k = (finisher ? 1.25 : 1) * (calm ? 0.45 : 1);
  if (dir === "left") bag.va += 2.7 * k; // jab from the left -> the bag swings right
  else if (dir === "right") bag.va -= 2.7 * k;
  else if (dir === "up") bag.vy -= 62 * k; // uppercut -> lifts
  else bag.vy += 44 * k; // body shot -> drives down
  bag.sq = dir === "up" ? -1 : dir === "down" ? 1 : 0.8;
  freeze = finisher ? 0.09 : 0.06;
  flash = 0.05;
  addTrauma(finisher ? 0.6 : 0.36);
  // contact point on the bag's skin, in stage px
  const side = dir === "left" ? -1 : dir === "right" ? 1 : 0;
  const bx = PIVOT_X + Math.tan(bag.a) * 21;
  const cx = bx + side * 6;
  const cy = dir === "up" ? PIVOT_Y + 30 : dir === "down" ? PIVOT_Y + 11 : PIVOT_Y + 17 + Math.random() * 8;
  fx.push({ kind: "burst", x: cx, y: cy, vx: 0, vy: 0, g: 0, t: 0, life: 0.15 });
  fx.push({ kind: "ring", x: cx, y: cy, vx: 0, vy: 0, g: 0, t: 0, life: 0.24 });
  fx.push({ kind: "swoosh", x: cx + side * 9, y: cy + (dir === "up" ? 9 : dir === "down" ? -9 : 0), vx: 0, vy: 0, g: 0, t: 0, life: 0.13, dir });
  // sparks fan off the surface, away from the bag
  const normal = dir === "left" ? Math.PI : dir === "right" ? 0 : dir === "up" ? Math.PI / 2 : -Math.PI / 2;
  const n = calm ? 3 : finisher ? 11 : 7;
  for (let i = 0; i < n; i++) {
    const ang = normal + (Math.random() - 0.5) * 2.1;
    const v = 34 + Math.random() * 56;
    const life = 0.26 + Math.random() * 0.3;
    fx.push({ kind: "spark", x: cx, y: cy, vx: Math.cos(ang) * v, vy: Math.sin(ang) * v - 14, g: 150, t: 0, life });
  }
  // dust shaken off the mount
  if (!calm && (finisher || Math.random() < 0.55)) {
    for (let i = 0; i < (finisher ? 3 : 1); i++) fx.push({ kind: "dust", x: PIVOT_X - 5 + Math.random() * 10, y: PIVOT_Y - 7, vx: Math.random() * 8 - 4, vy: 5 + Math.random() * 7, g: 10, t: 0, life: 0.55 + Math.random() * 0.2 });
  }
  const pan = side * -0.25;
  SFX.play(SND.punch, { volume: finisher ? 0.7 : 0.55, rate: finisher ? 0.9 : 1 + Math.min(chain, 8) * 0.012, pan });
  SFX.play("gym-thud", { volume: finisher ? 0.5 : 0.3, rate: 0.85, pan });
  SFX.play("gym-chain", { volume: 0.16, delay: 0.07, rate: 0.9 }); // the chain answers
}
/** A wrong key: the swing cuts air beside the bag. */
function whiff(dir: Dir): void {
  const side = dir === "left" ? -1 : dir === "right" ? 1 : Math.random() < 0.5 ? -1 : 1;
  fx.push({ kind: "swoosh", x: PIVOT_X + side * 17, y: PIVOT_Y + 20, vx: 0, vy: 0, g: 0, t: 0, life: 0.16, dir });
  fx.push({ kind: "miss", x: PIVOT_X + side * 18, y: PIVOT_Y + 6, vx: 0, vy: -14, g: 0, t: 0, life: 0.5 });
  bag.va += side * -0.35;
  addTrauma(0.22);
  SFX.play(SND.whoosh, { volume: 0.4 });
}

// comic "POW!" burst beside the point of contact on a clean hit
const WORDS = ["POW", "BAM", "BOOM", "WHAM", "KAPOW", "SMACK", "BIFF", "KO!"];
function popWord(dir: Dir): void {
  const stage = el("wkLeft");
  if (!stage) return;
  const w = document.createElement("div");
  w.className = "wk-pop";
  w.textContent = streak >= 4 ? (Math.random() < 0.5 ? "KAPOW" : "BOOM") : WORDS[Math.floor(Math.random() * WORDS.length)];
  const rot = Math.random() * 16 - 8;
  // opposite the contact side, so the word never covers the burst
  const side = dir === "left" ? 1 : dir === "right" ? -1 : Math.random() < 0.5 ? -1 : 1;
  w.style.left = 50 + side * (20 + Math.random() * 8) + "%";
  w.style.top = 26 + Math.random() * 30 + "%";
  w.style.setProperty("--rot", rot + "deg");
  stage.appendChild(w);
  setTimeout(() => w.remove(), 620);
}
/** The running hit counter in the corner of the stage. */
function showChain(): void {
  const box = el("wkChain"), n = el("wkChainN");
  if (!box || !n) return;
  n.textContent = String(chain);
  box.classList.toggle("on", chain >= 2);
  box.classList.toggle("hot", chain >= 8);
  if (chain >= 2) bump("wkChainN");
}
/** Press the matching touch-pad button in, whichever input the hit came from. */
function pressPad(dir: Dir): void {
  const b = document.querySelector<HTMLElement>(`#wkDpad button[data-d="${dir}"]`);
  if (!b) return;
  b.classList.add("down");
  setTimeout(() => b.classList.remove("down"), 110);
}

function physics(dt: number): void {
  // pendulum: about 1.6 swings a second, settling in roughly a second
  bag.va += (-100 * bag.a - 3.4 * bag.va) * dt;
  bag.a += bag.va * dt;
  bag.a = Math.max(-0.42, Math.min(0.42, bag.a));
  // vertical spring, more heavily damped
  bag.vy += (-190 * bag.y - 13 * bag.vy) * dt;
  bag.y += bag.vy * dt;
  bag.y = Math.max(-7, Math.min(4, bag.y));
  // squash relaxes in about 100ms
  bag.sq *= Math.exp(-dt / 0.055);
  if (Math.abs(bag.sq) < 0.01) bag.sq = 0;
  // at rest the bag still breathes a little
  if (!reduceMotion()) bag.va += Math.sin(clock * 1.3) * 0.05 * dt;
  for (const p of fx) {
    p.t += dt;
    p.vy += p.g * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
  }
  fx = fx.filter((p) => p.t < p.life);
}

function getWhiteBag(): HTMLCanvasElement | null {
  if (whiteBag) return whiteBag;
  if (!ok(IMG.atlas)) return null;
  const c = document.createElement("canvas");
  c.width = BAG_W;
  c.height = BAG_H;
  const g = c.getContext("2d");
  if (!g) return null;
  g.drawImage(IMG.atlas, A.bag[0], A.bag[1], BAG_W, BAG_H, 0, 0, BAG_W, BAG_H);
  g.globalCompositeOperation = "source-in";
  g.fillStyle = "#fff";
  g.fillRect(0, 0, BAG_W, BAG_H);
  whiteBag = c;
  return c;
}

function drawStage(now: number): void {
  const c = bctx;
  if (!c || !ok(IMG.stage) || !ok(IMG.atlas)) return;
  c.imageSmoothingEnabled = false;
  const W = viewW * SC, H = viewH * SC;
  // camera shake: trauma squared, driven by noise; whole screen px so the art stays crisp
  let shx = 0, shy = 0;
  if (trauma > 0 && !reduceMotion()) {
    const m = Math.min(9, SC * 1.5) * trauma * trauma;
    shx = Math.round(m * noise(now * 0.04, 1));
    shy = Math.round(m * noise(now * 0.04, 2));
  }
  c.drawImage(IMG.stage, viewX, viewY, viewW, viewH, 0, 0, W, H);
  if (shx || shy) c.drawImage(IMG.stage, viewX, viewY, viewW, viewH, shx, shy, W, H); // the unshaken copy fills the exposed edge
  const X = (ax: number): number => Math.round((ax - viewX) * SC) + shx;
  const Y = (ay: number): number => Math.round((ay - viewY) * SC) + shy;
  const put = (r: readonly number[], ax: number, ay: number): void => c.drawImage(IMG.atlas, r[0], r[1], r[2], r[3], X(ax), Y(ay), r[2] * SC, r[3] * SC);
  const lean = Math.tan(bag.a);

  // shadow on the mat follows the bottom of the bag
  c.globalAlpha = 0.34;
  put(A.shadow, PIVOT_X - 8 + lean * 22, PIVOT_Y + 37);
  c.globalAlpha = 1;
  put(A.mount, PIVOT_X - 8, PIVOT_Y - 17);

  // the bag, one art row at a time: each row slides sideways with the lean, and the
  // body rows stretch or squash; nothing is rotated, so every pixel stays square
  const src = flash > 0 ? getWhiteBag() : null;
  const sy = 1 + bag.sq * 0.15, sx = 1 / sy;
  const px = X(PIVOT_X), py = Y(PIVOT_Y) + Math.round(bag.y * SC);
  const bodyW = Math.round(BAG_W * SC * sx);
  let y0 = 0;
  for (let r = 0; r < BAG_H; r++) {
    const body = r >= CHAIN_ROWS;
    const y1 = body ? CHAIN_ROWS * SC + Math.round((r + 1 - CHAIN_ROWS) * SC * sy) : (r + 1) * SC;
    const w = body ? bodyW : BAG_W * SC;
    const dx = Math.round(px - w / 2 + lean * (y0 + y1) * 0.5);
    if (src) c.drawImage(src, 0, r, BAG_W, 1, dx, py + y0, w, y1 - y0);
    else c.drawImage(IMG.atlas, A.bag[0], A.bag[1] + r, BAG_W, 1, dx, py + y0, w, y1 - y0);
    y0 = y1;
  }

  // particles
  for (const p of fx) {
    const t = p.t / p.life;
    if (p.kind === "burst") {
      const r = A.burst[t < 0.4 ? 0 : t < 0.75 ? 1 : 2];
      put(r, p.x - r[2] / 2, p.y - r[3] / 2);
    } else if (p.kind === "ring") {
      const r = A.ring[Math.min(3, Math.floor(t * 4))];
      c.globalAlpha = t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4;
      put(r, p.x - r[2] / 2, p.y - r[3] / 2);
    } else if (p.kind === "spark") {
      const r = A.spark[t < 0.25 ? 0 : t < 0.6 ? 1 : 2];
      c.globalAlpha = t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3;
      put(r, p.x - r[2] / 2, p.y - r[3] / 2);
    } else if (p.kind === "dust") {
      const r = A.dust[Math.min(3, Math.floor(t * 4))];
      c.globalAlpha = 0.85 * (1 - t);
      put(r, p.x - r[2] / 2, p.y - r[3] / 2);
    } else if (p.kind === "miss") {
      c.globalAlpha = t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4;
      put(A.miss, p.x - 8, p.y - 8);
    } else if (p.kind === "swoosh") {
      // the crescent leads the punch; quarter turns and flips keep it on the pixel grid
      const r = A.swoosh, s = r[2] * SC;
      c.save();
      c.globalAlpha = 1 - t * t;
      c.translate(X(p.x), Y(p.y));
      if (p.dir === "right") c.scale(-1, 1);
      else if (p.dir === "up") c.rotate(-Math.PI / 2);
      else if (p.dir === "down") c.rotate(Math.PI / 2);
      c.drawImage(IMG.atlas, r[0], r[1], r[2], r[3], -s / 2, -s / 2, s, s);
      c.restore();
    }
    c.globalAlpha = 1;
  }
}

/* ---- input ---- */
function onKey(e: KeyboardEvent): void {
  const d = KEY_DIR[e.key.toLowerCase()];
  if (d) {
    e.preventDefault();
    hit(d);
  }
}
function wireInput(): void {
  window.addEventListener("keydown", onKey);
  document.querySelectorAll<HTMLElement>("#wkDpad button").forEach((b) => {
    const d = b.getAttribute("data-d") as Dir;
    // respond on touch-down, not on release; keyboard activation still arrives as a click
    b.onpointerdown = (e) => {
      e.preventDefault();
      hit(d);
    };
    b.onclick = (e) => {
      if (e.detail === 0) hit(d);
    };
  });
}

function step(dt: number): void {
  try {
    const now = performance.now();
    clock += dt;
    // combo timer
    if (phase === "play" && combos[ci]) {
      comboTime -= dt;
      const cd = el("wkCd");
      if (cd) {
        cd.style.transform = "scaleX(" + Math.max(0, comboTime / comboMax).toFixed(4) + ")";
        cd.classList.toggle("low", comboTime < comboMax * 0.33);
      }
      if (comboTime <= 0) comboFail("timeout");
    }
    // hit-stop holds the bag and the particles for a few frames; the timer keeps running
    if (freeze > 0) freeze -= dt;
    else physics(dt);
    flash = Math.max(0, flash - dt);
    trauma = Math.max(0, trauma - dt * 1.15);
    drawStage(now);
    // the score rolls up to its new value
    if (shownScore !== score) {
      shownScore = shownScore < score ? Math.min(score, shownScore + Math.max(1, Math.ceil((score - shownScore) * dt * 9))) : score;
      const s = el("wkScore");
      if (s) s.textContent = String(shownScore);
    }
    // portrait
    portT += dt;
    const talking = now < talkUntil;
    const f = Math.floor(portT * (talking ? 13 : 5));
    const pc = el("wkPort") as HTMLCanvasElement | null;
    if (pc) {
      const c = pc.getContext("2d");
      if (c) drawPortraitFrame(c, "port_Gojo", talking ? f : 0, 64, 64);
    }
    const bub = el("wkBubble");
    if (bub) {
      const show = now < talkUntil && bubble;
      if (show) bub.textContent = bubble; // keep the words while the bubble fades out
      bub.classList.toggle("show", !!show);
    }
  } catch (err) {
    console.error("workout loop", err);
  }
}
