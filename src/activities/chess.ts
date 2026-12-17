/* ============================================================
   CHESS UI — board, pieces, Drod portrait, difficulty + banter.
   Play as White / Black / Random, choose your promotion piece,
   and face real Stockfish (WASM) — with the from-scratch engine
   as an offline fallback.

   Everything on the board is sprite art drawn at an integer scale:
   a wood board built from plank textures, ivory + ebony pieces, and
   a small fx atlas (coordinates, move markers, check glow). Pieces
   slide with an ease-out, captures pop, and you can drag pieces as
   well as click-click. Rules, AI and progress calls are untouched.
   ============================================================ */
import "../../css/chess.css";
import { asset } from "../asset";
import * as E from "../chess/engine";
import type { GameState, Move, Color } from "../chess/engine";
import * as SF from "../stockfish-engine";
import { drawPortraitFrame } from "../sprites";
import { pick } from "../core/util";
import * as P from "../progress";
import * as SFX from "../sfx";
import { openOverlay, closeOverlay, isOverlayOpen, overlayHeight, overlayInner, startLoop, type LoopHandle } from "./base";

/* ---- board art geometry, in art pixels (drawn at SC screen px each) ---- */
const CELL = 16; // one square
const FR = 11; // wood frame around the 8x8 field
const BW = CELL * 8 + FR * 2; // 150
const BH = FR + CELL * 8 + FR + 4; // 154, the last 4 rows are the slab's front face
const PCOL: Record<string, number> = { P: 0, N: 1, R: 2, B: 3, Q: 4, K: 5 };
const PVAL: Record<string, number> = { P: 1, N: 3, B: 3, R: 5, Q: 9, K: 0 };
const PNAME: Record<string, string> = { Q: "Queen", R: "Rook", B: "Bishop", N: "Knight" };

function loadImg(src: string): HTMLImageElement {
  const i = new Image();
  i.src = src;
  return i;
}
const IMG = {
  board: loadImg(asset("assets/chess/chess-board.png")),
  pieces: loadImg(asset("assets/chess/chess-pieces.png")), // 16x32 cells, row 0 ivory, row 1 ebony
  fx: loadImg(asset("assets/chess/chess-fx.png")),
};
const ok = (i: HTMLImageElement): boolean => i.complete && i.naturalWidth > 0;
// fx atlas rects [x, y, w, h]
const FX = {
  dot: [
    [0, 8, 8, 8],
    [8, 8, 8, 8],
    [16, 8, 8, 8],
  ],
  shadow: [24, 9, 14, 5],
  ring: [0, 16, 16, 16],
  select: [16, 16, 16, 16],
  hover: [32, 16, 16, 16],
  glow: [64, 16, 24, 24],
  trophy: [96, 16, 15, 16],
  spark: [
    [40, 8, 5, 5],
    [46, 9, 3, 3],
  ],
  kingDownW: [0, 40, 32, 16],
  kingDownB: [32, 40, 32, 16],
} as const;

const SND = {
  move: ["chess-move-1", "chess-move-2", "chess-move-3"],
  capture: ["chess-capture-1", "chess-capture-2"],
  topple: ["chess-topple-1", "chess-topple-2"],
  all: ["chess-move-1", "chess-move-2", "chess-move-3", "chess-capture-1", "chess-capture-2", "chess-pick", "chess-topple-1", "chess-topple-2"],
};

interface Level {
  name: string;
  depth: number;
  rand: number;
  sf: SF.SearchOpts;
  label: string;
}
type LevelKey = "chill" | "normal" | "sweat" | "brutal";
const LEVELS: Record<LevelKey, Level> = {
  chill: { name: "Chill", depth: 1, rand: 0.55, sf: { skill: 0, movetime: 150 }, label: "just for fun" },
  normal: { name: "Normal", depth: 2, rand: 0.12, sf: { skill: 5, movetime: 260 }, label: "he's paying attention" },
  sweat: { name: "Sweat", depth: 3, rand: 0.02, sf: { skill: 12, movetime: 520 }, label: "he's actually trying" },
  brutal: { name: "Brutal", depth: 3, rand: 0, sf: { skill: 20, movetime: 1100 }, label: "no mercy" },
};
const LINES = {
  intro: {
    chill: ["Chill mode? Alright, relax — let's just push some wood.", "No pressure. I'll even let you take stuff back. ...maybe."],
    normal: ["Normal it is. I'm paying attention now.", "Don't hang your queen and we'll have a real game."],
    sweat: ["Hmm, you want me to actually try, don't you.", "Fine. No more Mr. Nice Drod. Let's go."],
    brutal: ["Brutal mode. I stopped pretending to be nice three calculations ago.", "You asked for the real engine. Don't say I didn't warn you."],
  } as Record<LevelKey, string[]>,
  playerCap: ["Ouch. Okay, okay.", "You saw that, huh.", "Lucky.", "Hey! I was using that."],
  aiCap: ["Mine now.", "Thank you very much.", "Snack.", "That was free."],
  check: ["Check. Wake up.", "Tick tock — your king's exposed.", "Check! Feeling it yet?"],
  inCheck: ["Uh oh, that's check on ME. Cute.", "You got me sweating. Briefly."],
  win: ["GG. Ryan built me too well, huh?", "Better luck next round.", "Don't worry, I do this professionally."],
  lose: ["...okay that was actually good. Respect.", "You win. I demand a rematch.", "Fine! You're better than the README said."],
  draw: ["A draw. Diplomatic of us.", "Stalemate. Nobody wins, everybody thinks."],
  idle: ["Take your time. I've got nothing but time.", "You good over there?", "I can hear you thinking.", "Ryan watches these games, you know."],
};

interface OpenOpts {
  onClose?: () => void;
}
interface XY {
  x: number;
  y: number;
}
/** A piece travelling to the square it is keyed by. */
interface Slide {
  fx: number;
  fy: number;
  t0: number;
  dur: number;
  hop: number; // arc height in art px (knights jump)
  showAs?: string; // sprite to show while travelling (a pawn before it promotes)
  quiet?: boolean; // no landing sound (deal-in, snap-back)
  fade?: boolean; // fades in while it travels (deal-in)
  cap?: boolean;
  check?: boolean;
  promo?: boolean;
}
/** A captured piece that stays on screen until the capturer arrives, then pops. */
interface Ghost {
  piece: string;
  sq: number;
  popAt: number;
  popped: boolean;
}
interface Bit {
  x: number;
  y: number;
  vx: number;
  vy: number;
  g: number;
  life: number;
  max: number;
  size: number;
  color: string;
  sway?: number;
}
interface Drag {
  sq: number;
  piece: string;
  px: number;
  py: number;
  sx: number;
  sy: number;
  active: boolean;
  id: number;
  toggle: boolean;
}

let state: GameState | null = null;
let sel = -1;
let legal: Move[] = [];
let lastMove: { from: number; to: number } | null = null;
let level: Level = LEVELS.normal;
let loop: LoopHandle | null = null;
let portFrame = 0;
let portT = 0;
let talkUntil = 0;
let bubble = "";
let thinking = false;
let over = false;
let capByPlayer: string[] = [];
let capByAI: string[] = [];
let onClose: (() => void) | null = null;
let bctx: CanvasRenderingContext2D | null = null;
let canvas: HTMLCanvasElement | null = null;
let lastIdle = 0;
// colour / orientation
let chosenColor: "w" | "b" | "r" = "w";
let playerColor: Color = "w";
let aiColor: Color = "b";
let flip = false;
let promoPending = false;
// presentation state
let SC = 3; // integer screen px per art px
let SQ = CELL * SC;
let slides = new Map<number, Slide>();
let ghosts: Ghost[] = [];
let bits: Bit[] = [];
let thunk = new Map<number, number>(); // square -> landing time (tiny settle)
let drag: Drag | null = null;
let hoverSq = -1;
let selAt = 0;
let checkSq = -1;
let promoShow: { from: number; to: number } | null = null; // pawn parked on the last rank while the picker is up
let flashSheet: HTMLCanvasElement | null = null;
let bannerTimer: ReturnType<typeof setTimeout> | null = null;
let newTray: "p" | "a" | null = null;
const reduceMotion = (): boolean => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function say(txt: string, dur?: number): void {
  bubble = txt;
  talkUntil = performance.now() + (dur || 2600);
}
const levelKey = (): LevelKey => (Object.keys(LEVELS) as LevelKey[]).find((k) => LEVELS[k] === level)!;
// board index -> on-screen row / col (rotated 180° when the player is Black)
const scr = (i: number): number => (flip ? 7 - E.rank(i) : E.rank(i));
const scf = (i: number): number => (flip ? 7 - E.file(i) : E.file(i));
/** Top-left of a square, in canvas px. */
const sqXY = (i: number): XY => ({ x: (FR + scf(i) * CELL) * SC, y: (FR + scr(i) * CELL) * SC });
const easeOut = (t: number): number => 1 - Math.pow(1 - t, 3);
const clamp01 = (t: number): number => (t < 0 ? 0 : t > 1 ? 1 : t);

export function open(opts?: OpenOpts): void {
  onClose = opts?.onClose ?? null;
  openOverlay(shell(), close);
  canvas = document.getElementById("cbBoard") as HTMLCanvasElement;
  bctx = canvas.getContext("2d");
  fit();
  wireDifficulty();
  wireBoard();
  window.addEventListener("resize", fit);
  portFrame = 0;
  portT = 0;
  bubble = "";
  thinking = false;
  promoPending = false;
  state = null;
  resetFx();
  showDifficulty(true);
  SFX.preload(SND.all);
  // boot Stockfish early so it's ready by the first AI move; reflect status
  SF.init().then((ok2) => {
    const el = document.getElementById("cbEngine");
    if (el) el.textContent = ok2 ? "♟ Powered by Stockfish" : "♟ Drod's home-brew engine";
  });
  loop = startLoop(step);
}

export function close(): void {
  closeOverlay();
  loop?.stop();
  loop = null;
  window.removeEventListener("resize", fit);
  if (bannerTimer) clearTimeout(bannerTimer);
  bannerTimer = null;
  drag = null;
  const fn = onClose;
  if (fn) fn();
}

export function isOpen(): boolean {
  return isOverlayOpen();
}

/** Pick the largest integer scale that fits, so the pixel art never lands on fractional pixels. */
function fit(): void {
  if (!canvas) return;
  const vw = window.innerWidth, vh = overlayHeight();
  const stacked = vw <= 760;
  // room left by the window chrome (see css/chess.css): padding + border, the side panel, the status line (94 down, and 4 px clear at each end)
  const availW = stacked ? vw * 0.96 - 36 : vw * 0.96 - 60 - 288 - 20;
  const availH = stacked ? vh : vh - 102;
  SC = Math.max(2, Math.min(4, Math.floor(Math.min(availW / BW, availH / BH))));
  SQ = CELL * SC;
  canvas.width = BW * SC;
  canvas.height = BH * SC;
  // last resort on very narrow screens (< ~340px): let the browser scale the 2x board down
  const cssW = Math.min(BW * SC, Math.floor(availW));
  canvas.style.width = cssW + "px";
  canvas.style.height = Math.round((cssW * BH) / BW) + "px";
  const wrap = overlayInner().querySelector<HTMLElement>(".chess-wrap");
  if (wrap) wrap.style.setProperty("--cs-sc", String(SC));
  if (bctx) bctx.imageSmoothingEnabled = false;
}

function shell(): string {
  return `<div class="chess-wrap cs-wrap">
      <div class="chess-left">
        <div class="cb-frame cs-frame"><canvas id="cbBoard" width="${BW * 3}" height="${BH * 3}" aria-label="Chess board"></canvas>
          <div id="cbOver" class="cs-over hidden"></div>
        </div>
        <div class="cb-status" id="cbStatus" aria-live="polite">Choose a difficulty</div>
      </div>
      <div class="chess-right">
        <button class="chess-x" id="cbClose" aria-label="Close">✕</button>
        <div class="drod-card">
          <div class="drod-port"><canvas id="cbPort" width="64" height="64"></canvas></div>
          <div class="drod-meta"><div class="drod-name">DROD</div><div class="drod-sub" id="cbLevel">the resident champ</div></div>
        </div>
        <div class="drod-bubble" id="cbBubble"></div>
        <div class="chess-diff" id="cbDiff">
          <div class="diff-title">Play as</div>
          <div class="chess-colors" id="cbColors">
            <button class="col-btn active" data-col="w">${pieceSpan("P", 2, 16)}White</button>
            <button class="col-btn" data-col="b">${pieceSpan("p", 2, 16)}Black</button>
            <button class="col-btn" data-col="r"><span class="cs-duo">${pieceSpan("P", 2, 16)}${pieceSpan("p", 2, 16)}</span>Random</button>
          </div>
          <div class="diff-title">Difficulty</div>
          ${(Object.entries(LEVELS) as [LevelKey, Level][]).map(([k, v]) => `<button class="diff-btn" data-lv="${k}"><b>${v.name}</b><small>${v.label}</small></button>`).join("")}
          <div class="chess-engine" id="cbEngine"></div>
        </div>
        <div class="chess-controls hidden" id="cbControls">
          <div class="cs-tray">
            <div class="cs-tray-head"><span>You took</span><b class="cs-mat" id="matW"></b></div>
            <div class="cs-tray-row" id="capW"></div>
          </div>
          <div class="cs-tray">
            <div class="cs-tray-head"><span>Drod took</span><b class="cs-mat" id="matB"></b></div>
            <div class="cs-tray-row" id="capB"></div>
          </div>
          <div class="ctl-btns">
            <button class="ctl-btn" id="cbNew">New game</button>
            <button class="ctl-btn ghost" id="cbResign">Resign</button>
          </div>
        </div>
        <div class="chess-tip" id="cbTip"></div>
      </div>
    </div>`;
}

function wireDifficulty(): void {
  (document.getElementById("cbClose") as HTMLElement).onclick = close;
  overlayInner().querySelectorAll<HTMLElement>("#cbColors .col-btn").forEach((b) => {
    b.onclick = () => {
      chosenColor = b.getAttribute("data-col") as "w" | "b" | "r";
      overlayInner().querySelectorAll<HTMLElement>("#cbColors .col-btn").forEach((x) => x.classList.toggle("active", x === b));
    };
  });
  overlayInner().querySelectorAll<HTMLElement>(".diff-btn").forEach((b) => {
    b.onclick = () => {
      level = LEVELS[b.getAttribute("data-lv") as LevelKey];
      startGame();
    };
  });
}
function showDifficulty(show: boolean): void {
  document.getElementById("cbDiff")!.classList.toggle("hidden", !show);
  document.getElementById("cbControls")!.classList.toggle("hidden", show);
  // no Drod banter on the selection screen — collapse the bubble so there's
  // no empty gap under his portrait (it only reserves space during play)
  const bub = document.getElementById("cbBubble");
  if (bub) bub.classList.toggle("no-slot", show);
}

function resetFx(): void {
  slides = new Map();
  ghosts = [];
  bits = [];
  thunk = new Map();
  drag = null;
  hoverSq = -1;
  checkSq = -1;
  promoShow = null;
  if (bannerTimer) clearTimeout(bannerTimer);
  bannerTimer = null;
}

function startGame(): void {
  // resolve colour (random picks a side)
  playerColor = chosenColor === "r" ? (Math.random() < 0.5 ? "w" : "b") : chosenColor;
  aiColor = playerColor === "w" ? "b" : "w";
  flip = playerColor === "b";
  state = E.initialState();
  sel = -1;
  legal = [];
  lastMove = null;
  over = false;
  promoPending = false;
  capByPlayer = [];
  capByAI = [];
  resetFx();
  renderCaps();
  hideOver();
  SF.newGame();
  document.getElementById("cbLevel")!.textContent = level.name + " — " + level.label;
  const tip = document.getElementById("cbTip");
  if (tip) tip.textContent = "You play " + (playerColor === "w" ? "White" : "Black");
  showDifficulty(false);
  say(pick(LINES.intro[levelKey()]), 3600);
  dealIn();
  (document.getElementById("cbNew") as HTMLElement).onclick = toMenu;
  (document.getElementById("cbResign") as HTMLElement).onclick = () => {
    if (state && !over) {
      over = true;
      clearSel();
      setStatus("You resigned.");
      say(pick(LINES.win), 4000);
      P.inc("chessLosses");
      queueBanner("lose", "Resigned", "Drod takes this one.", 150);
    }
  };
  if (state.turn === playerColor) {
    setStatus("Your move.");
  } else {
    setStatus("Drod opens — he's " + (aiColor === "w" ? "White" : "Black") + ".");
    thinkAndMove();
  }
}

/** "New game": back to the colour / difficulty picker. */
function toMenu(): void {
  showDifficulty(true);
  setStatus("Choose a difficulty");
  state = null;
  sel = -1;
  legal = [];
  lastMove = null;
  over = false;
  resetFx();
  hideOver();
}

/** Opening flourish: the pieces drop onto the board rank by rank. */
function dealIn(): void {
  if (!state || reduceMotion()) return;
  const now = performance.now();
  for (let i = 0; i < 64; i++) {
    if (state.b[i] === ".") continue;
    const to = sqXY(i);
    slides.set(i, { fx: to.x, fy: to.y - SQ * 0.8, t0: now + 60 + scf(i) * 28 + (scr(i) < 4 ? 0 : 110), dur: 260, hop: 0, quiet: true, fade: true });
  }
  SFX.play(SND.move, { volume: 0.6, delay: 0.3 });
  SFX.play(SND.move, { volume: 0.5, delay: 0.42, rate: 1.1 });
}

function setStatus(t: string): void {
  const s = document.getElementById("cbStatus");
  if (s) s.textContent = t;
}

/* ---- input: click-click and drag-and-drop (mouse, touch, pen) ---- */
function eventXY(e: PointerEvent): XY {
  const rect = canvas!.getBoundingClientRect();
  return { x: ((e.clientX - rect.left) * canvas!.width) / rect.width, y: ((e.clientY - rect.top) * canvas!.height) / rect.height };
}
function squareFromXY(mx: number, my: number): number {
  const sf = Math.floor((mx - FR * SC) / SQ), sr = Math.floor((my - FR * SC) / SQ);
  if (sf < 0 || sf > 7 || sr < 0 || sr > 7) return -1;
  const f = flip ? 7 - sf : sf, r = flip ? 7 - sr : sr;
  return r * 8 + f;
}
const canMove = (): boolean => !!state && !over && !thinking && !promoPending && state.turn === playerColor;

function select(sq: number): void {
  if (sel !== sq) selAt = performance.now();
  sel = sq;
  legal = E.legalMoves(state!).filter((m) => m.from === sq);
}
function clearSel(): void {
  sel = -1;
  legal = [];
}

function wireBoard(): void {
  const c = canvas!;
  c.onpointerdown = (e: PointerEvent): void => {
    if (e.button !== 0 || !canMove()) return;
    const { x, y } = eventXY(e);
    const sq = squareFromXY(x, y);
    if (sq < 0) {
      clearSel();
      return;
    }
    const p = state!.b[sq];
    if (sel >= 0) {
      const mv = legal.find((m) => m.to === sq);
      if (mv) {
        commit(mv, null);
        return;
      }
    }
    if (p !== "." && E.colorOf(p) === playerColor) {
      const toggle = sel === sq;
      select(sq);
      drag = { sq, piece: p, px: x, py: y, sx: x, sy: y, active: false, id: e.pointerId, toggle };
      try {
        c.setPointerCapture(e.pointerId);
      } catch {
        /* synthetic events have no capturable pointer */
      }
      SFX.play("chess-pick", { volume: 0.3 });
      e.preventDefault();
    } else {
      clearSel();
    }
  };
  c.onpointermove = (e: PointerEvent): void => {
    const { x, y } = eventXY(e);
    hoverSq = e.pointerType === "mouse" ? squareFromXY(x, y) : -1;
    if (drag && e.pointerId === drag.id) {
      drag.px = x;
      drag.py = y;
      if (!drag.active && Math.hypot(x - drag.sx, y - drag.sy) > Math.max(6, SQ * 0.18)) drag.active = true;
    }
    c.style.cursor = drag?.active ? "grabbing" : hoverSq >= 0 && canMove() && state && E.colorOf(state.b[hoverSq]) === playerColor ? "grab" : "pointer";
  };
  const end = (e: PointerEvent, cancelled: boolean): void => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    try {
      c.releasePointerCapture(e.pointerId);
    } catch {
      /* already released */
    }
    if (!d.active) {
      if (d.toggle) clearSel(); // second click on the same piece puts it down
      return;
    }
    const { x, y } = eventXY(e);
    const sq = cancelled ? -1 : squareFromXY(x, y);
    const mv = canMove() ? legal.find((m) => m.to === sq) : undefined;
    const at: XY = { x: d.px - SQ / 2, y: d.py - SQ * 0.7 };
    if (mv) commit(mv, at);
    else if (state && state.b[d.sq] === d.piece) {
      // not a legal square: glide home, keep the piece selected
      slides.set(d.sq, { fx: at.x, fy: at.y, t0: performance.now(), dur: 190, hop: 0, quiet: true });
    }
  };
  c.onpointerup = (e) => end(e, false);
  c.onpointercancel = (e) => end(e, true);
  c.onpointerleave = () => {
    hoverSq = -1;
  };
}

/** The player chose `mv` (by click or by dropping at `drop`). */
function commit(mv: Move, drop: XY | null): void {
  sel = -1;
  legal = [];
  if (mv.promo) {
    const now = performance.now();
    const from = drop ?? sqXY(mv.from);
    promoShow = { from: mv.from, to: mv.to };
    slides.set(mv.to, { fx: from.x, fy: from.y, t0: now, dur: drop ? 90 : 200, hop: 0, quiet: true, showAs: mv.piece });
    askPromotion(playerColor, mv.to, (choice) => {
      promoShow = null;
      slides.delete(mv.to);
      if (!over) doMove({ ...mv, promo: choice }, "player", null, true);
    });
  } else doMove(mv, "player", drop);
}

function doMove(mv: Move, who: "player" | "ai", drop: XY | null = null, placed = false): void {
  if (mv.cap !== ".") {
    (who === "player" ? capByPlayer : capByAI).push(mv.cap);
    newTray = who === "player" ? "p" : "a";
  }
  const mover = state!.turn;
  state = E.apply(state!, mv);
  lastMove = { from: mv.from, to: mv.to };
  if (mv.cap !== ".") say(pick(who === "player" ? LINES.playerCap : LINES.aiCap), 2200);
  const st = E.status(state);
  animateMove(mv, mover, drop, placed, st === "check" || st === "checkmate");
  renderCaps();
  checkSq = st === "check" || st === "checkmate" ? E.kingSq(state.b, state.turn) : -1;
  if (st === "checkmate") {
    over = true;
    if (state.turn === aiColor) {
      setStatus("Checkmate — you win! :D");
      say(pick(LINES.lose), 5000);
      P.inc("chessWins");
      queueBanner("win", "Checkmate", "You beat Drod!", 620);
    } else {
      setStatus("Checkmate — Drod wins.");
      say(pick(LINES.win), 5000);
      P.inc("chessLosses");
      queueBanner("lose", "Checkmate", "Drod wins this one.", 620);
    }
    return;
  }
  if (st === "stalemate") {
    over = true;
    setStatus("Stalemate — it's a draw.");
    say(pick(LINES.draw), 5000);
    P.inc("chessDraws");
    queueBanner("draw", "Stalemate", "Nobody wins. It's a draw.", 620);
    return;
  }
  if (st === "check") {
    if (state.turn === playerColor) {
      setStatus("You're in check!");
      say(pick(LINES.check), 2600);
    } else {
      setStatus("Drod is in check!");
      say(pick(LINES.inCheck), 2600);
    }
  } else {
    setStatus(state.turn === playerColor ? "Your move." : "Drod is thinking…");
  }
  if (state.turn === aiColor && !over) thinkAndMove();
}

/** Queue the slide / capture pop / landing sounds for a move that was just applied. */
function animateMove(mv: Move, mover: Color, drop: XY | null, placed: boolean, check: boolean): void {
  const now = performance.now();
  const calm = reduceMotion();
  const from = drop ?? sqXY(mv.from);
  const dist = Math.hypot(E.file(mv.to) - E.file(mv.from), E.rank(mv.to) - E.rank(mv.from));
  const dur = placed || calm ? 0 : drop ? 90 : Math.min(320, 170 + dist * 24);
  const isKnight = mv.piece.toUpperCase() === "N";
  slides.set(mv.to, {
    fx: placed ? sqXY(mv.to).x : from.x,
    fy: placed ? sqXY(mv.to).y : from.y,
    t0: now,
    dur,
    hop: isKnight && !drop && !placed ? 5 : 0,
    showAs: mv.promo && !placed ? mv.piece : undefined,
    cap: mv.cap !== ".",
    check,
    promo: !!mv.promo,
  });
  if (mv.cap !== ".") {
    const capSq = mv.ep ? mv.to + (mover === "w" ? 8 : -8) : mv.to;
    ghosts.push({ piece: mv.cap, sq: capSq, popAt: now + dur * 0.7, popped: false });
  }
  if (mv.castle) {
    const base = (mover === "w" ? 7 : 0) * 8;
    const rFrom = mv.castle === "K" ? base + 7 : base + 0, rTo = mv.castle === "K" ? base + 5 : base + 3;
    const p = sqXY(rFrom);
    slides.set(rTo, { fx: p.x, fy: p.y, t0: now + (calm ? 0 : 70), dur: calm ? 0 : 240, hop: 0, quiet: false });
  }
}

/** A slide finished: sound + a tiny settle, and sparkles for a promotion. */
function landed(sq: number, s: Slide): void {
  if (s.quiet) return;
  thunk.set(sq, performance.now());
  if (s.cap) SFX.play(SND.capture, { volume: 0.95 });
  else SFX.play(SND.move, { volume: 0.85 });
  if (s.check) SFX.play(SND.move, { volume: 0.7, delay: 0.12, rate: 0.8 }); // check: a second, firmer tap
  const p = sqXY(sq);
  if (s.promo) {
    SFX.play(SND.capture, { volume: 0.7, delay: 0.18 }); // the pawn comes off, the new piece goes on
    burst(p.x + SQ / 2, p.y + SQ * 0.2, 14, ["#fff6d8", "#ffd35a", "#e7a33e"], 150, 0.55);
  } else if (!reduceMotion()) {
    // a puff of dust from under the base
    for (let i = 0; i < 4; i++) {
      const dir = i < 2 ? -1 : 1;
      bits.push({ x: p.x + SQ / 2 + dir * SQ * 0.22, y: p.y + SQ * 0.86, vx: dir * (20 + Math.random() * 40), vy: -8 - Math.random() * 16, g: 60, life: 0.26, max: 0.26, size: 1, color: "rgba(255,244,214,0.75)" });
    }
  }
}

function burst(x: number, y: number, n: number, colors: readonly string[], speed: number, life: number): void {
  if (reduceMotion()) n = Math.min(n, 4);
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, v = speed * (0.35 + Math.random() * 0.65);
    const l = life * (0.6 + Math.random() * 0.4);
    bits.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - speed * 0.35, g: 520, life: l, max: l, size: Math.random() < 0.35 ? 2 : 1, color: colors[Math.floor(Math.random() * colors.length)] });
  }
}

// Ask Stockfish for the AI's move (falls back to the built-in engine). Async.
async function runAI(s: GameState, lv: Level): Promise<Move | null> {
  if (!SF.isDead()) {
    try {
      const ok2 = await SF.ready();
      if (ok2) {
        const uci = await SF.bestMove(E.toFEN(s), lv.sf);
        const mv = uci ? E.uciToMove(s, uci) : null;
        if (mv) return mv;
      }
    } catch {
      /* fall through to built-in */
    }
  }
  return E.bestMove(s, lv.depth, lv.rand);
}

function thinkAndMove(): void {
  thinking = true;
  setStatus("Drod is thinking…");
  const snapshot = state, t0 = performance.now();
  runAI(state!, level)
    .then((mv) => {
      // bail if the game moved on (new game, resign, overlay closed, player turn)
      if (over || loop === null || state !== snapshot) {
        thinking = false;
        return;
      }
      const elapsed = performance.now() - t0;
      const wait = Math.max(240, 640 - elapsed); // keep a small, human-ish beat
      setTimeout(() => {
        if (over || loop === null || state !== snapshot) {
          thinking = false;
          return;
        }
        thinking = false;
        if (mv) doMove(mv, "ai");
        else {
          over = true;
          setStatus("No moves — game over.");
        }
      }, wait);
    })
    .catch(() => {
      thinking = false;
    });
}

/* ---- overlays on the board: promotion picker + game-over banner ---- */
function askPromotion(color: Color, toSq: number, cb: (p: string) => void): void {
  const ov = document.getElementById("cbOver");
  if (!ov) {
    cb("Q");
    return;
  }
  promoPending = true;
  const order = ["Q", "R", "B", "N"];
  // the picker opens under the promotion square and grows out of it
  const fileX = (FR + scf(toSq) * CELL + CELL / 2) * SC;
  const cardW = 4 * (16 * SC + 14) + 3 * 6 + 28;
  const left = Math.max(6, Math.min(BW * SC - cardW - 6, fileX - cardW / 2));
  ov.className = "cs-over promo";
  ov.innerHTML = `<div class="cs-promo" role="dialog" aria-label="Promote pawn" style="left:${left}px;top:${(FR + CELL) * SC + 8}px;width:${cardW}px;transform-origin:${fileX - left}px 0">
      <div class="cs-promo-title">Promote to</div>
      <div class="cs-promo-row">${order
        .map((pc, i) => {
          const ch = color === "w" ? pc : pc.toLowerCase();
          return `<button class="cs-promo-btn" data-p="${pc}" aria-label="${PNAME[pc]}" title="${PNAME[pc]}" style="--i:${i}">${pieceSpan(ch, SC, 6)}</button>`;
        })
        .join("")}</div></div>`;
  ov.classList.remove("hidden");
  ov.querySelectorAll<HTMLElement>(".cs-promo-btn").forEach((b) => {
    b.onclick = () => {
      const pc = b.getAttribute("data-p")!;
      hideOver();
      cb(pc);
    };
  });
  ov.querySelector<HTMLElement>(".cs-promo-btn")?.focus({ preventScroll: true });
}
function hideOver(): void {
  const ov = document.getElementById("cbOver");
  if (ov) {
    ov.classList.add("hidden");
    ov.className = "cs-over hidden";
    ov.innerHTML = "";
  }
  promoPending = false;
  promoShow = null;
}

function queueBanner(kind: "win" | "lose" | "draw", title: string, sub: string, delay: number): void {
  if (bannerTimer) clearTimeout(bannerTimer);
  const snapshot = state;
  bannerTimer = setTimeout(() => {
    bannerTimer = null;
    if (!over || state !== snapshot || loop === null) return;
    showBanner(kind, title, sub);
  }, delay);
}
function showBanner(kind: "win" | "lose" | "draw", title: string, sub: string): void {
  const ov = document.getElementById("cbOver");
  if (!ov) return;
  ov.className = "cs-over banner " + kind;
  const icoH = kind === "draw" ? 27 : 18;
  ov.innerHTML = `<div class="cs-banner" role="dialog" aria-label="${title}">
      <canvas class="cs-banner-ico" id="cbBannerIco" width="${40 * SC}" height="${icoH * SC}" style="width:${40 * SC}px;height:${icoH * SC}px"></canvas>
      <div class="cs-banner-title">${title}</div>
      <div class="cs-banner-sub">${sub}</div>
      <div class="cs-banner-btns">
        <button class="ctl-btn" id="cbAgain">Rematch</button>
        <button class="ctl-btn ghost" id="cbMenu">Change level</button>
      </div></div>`;
  const ic = (document.getElementById("cbBannerIco") as HTMLCanvasElement).getContext("2d");
  if (ic && ok(IMG.fx) && ok(IMG.pieces)) {
    ic.imageSmoothingEnabled = false;
    const put = (r: readonly number[], x: number, y: number): void => ic.drawImage(IMG.fx, r[0], r[1], r[2], r[3], x * SC, y * SC, r[2] * SC, r[3] * SC);
    if (kind === "win") {
      put(FX.trophy, 12, 1);
      put(FX.spark[0], 4, 2);
      put(FX.spark[1], 31, 9);
      put(FX.spark[1], 7, 12);
      put(FX.spark[0], 30, 0);
    } else if (kind === "lose") put(playerColor === "w" ? FX.kingDownW : FX.kingDownB, 4, 1);
    else {
      // a draw: both kings still standing
      ic.drawImage(IMG.pieces, 80, 6, 16, 26, 3 * SC, 1 * SC, 16 * SC, 26 * SC);
      ic.drawImage(IMG.pieces, 80, 38, 16, 26, 21 * SC, 1 * SC, 16 * SC, 26 * SC);
    }
  }
  (document.getElementById("cbAgain") as HTMLElement).onclick = startGame;
  (document.getElementById("cbMenu") as HTMLElement).onclick = toMenu;
  if (kind === "win") {
    SFX.play(SND.topple, { volume: 0.6 }); // a king tips over and rocks to a stop
    confetti();
  } else if (kind === "lose") {
    SFX.play(SND.topple, { volume: 0.6 });
  }
}
function confetti(): void {
  if (reduceMotion()) return;
  const cols = ["#ffd35a", "#e7a33e", "#fff6d8", "#e2553f", "#69b06a", "#5fb0c9"];
  for (let i = 0; i < 70; i++) {
    const l = 1.6 + Math.random() * 1.4;
    bits.push({ x: Math.random() * BW * SC, y: -Math.random() * BH * SC * 0.5, vx: (Math.random() - 0.5) * 30, vy: 70 + Math.random() * 110, g: 40, life: l, max: l, size: Math.random() < 0.5 ? 2 : 1, color: cols[i % cols.length], sway: Math.random() * 6.28 });
  }
}

/* ---- captured-pieces trays (right panel) ---- */
function pieceSpan(p: string, scale: number, top: number): string {
  const col = PCOL[p.toUpperCase()], row = E.isW(p) ? 0 : 1;
  return `<span class="cs-pc" style="width:${16 * scale}px;height:${(32 - top) * scale}px;background-image:url('${asset("assets/chess/chess-pieces.png")}');background-size:${96 * scale}px ${64 * scale}px;background-position:-${col * 16 * scale}px -${(row * 32 + top) * scale}px"></span>`;
}
function renderCaps(): void {
  const w = document.getElementById("capW"), b = document.getElementById("capB");
  if (!w || !b) return;
  const row = (list: string[], fresh: boolean): string => {
    // keep capture order for the "new" marker, but show the tray sorted by value
    const last = list.length - 1;
    const items = list.map((p, i) => ({ p, isNew: fresh && i === last }));
    items.sort((x, y) => PVAL[x.p.toUpperCase()] - PVAL[y.p.toUpperCase()]);
    let html = "", prev = "";
    for (const it of items) {
      const same = prev === it.p;
      html += `<span class="cs-cap${same ? " same" : ""}${it.isNew ? " new" : ""}">${pieceSpan(it.p, 2, 6)}</span>`;
      prev = it.p;
    }
    return html;
  };
  w.innerHTML = row(capByPlayer, newTray === "p");
  b.innerHTML = row(capByAI, newTray === "a");
  newTray = null;
  // material difference, counted from the board so promotions are included
  let diff = 0;
  if (state) {
    for (const p of state.b) {
      if (p === ".") continue;
      diff += (E.colorOf(p) === playerColor ? 1 : -1) * PVAL[p.toUpperCase()];
    }
  }
  const mw = document.getElementById("matW"), mb = document.getElementById("matB");
  if (mw) mw.textContent = diff > 0 ? "+" + diff : "";
  if (mb) mb.textContent = diff < 0 ? "+" + -diff : "";
}

/* ---- drawing ---- */
function sprite(c: CanvasRenderingContext2D, r: readonly number[], x: number, y: number): void {
  c.drawImage(IMG.fx, r[0], r[1], r[2], r[3], Math.round(x), Math.round(y), r[2] * SC, r[3] * SC);
}
/** White silhouettes of the piece sheet, for the capture flash. */
function getFlashSheet(): HTMLCanvasElement | null {
  if (flashSheet) return flashSheet;
  if (!ok(IMG.pieces)) return null;
  const c = document.createElement("canvas");
  c.width = 96;
  c.height = 64;
  const g = c.getContext("2d");
  if (!g) return null;
  g.drawImage(IMG.pieces, 0, 0);
  g.globalCompositeOperation = "source-in";
  g.fillStyle = "#fff";
  g.fillRect(0, 0, 96, 64);
  flashSheet = c;
  return c;
}
function drawPiece(c: CanvasRenderingContext2D, p: string, x: number, y: number, alpha = 1, scale = 1, flash = false): void {
  const src = flash ? getFlashSheet() : IMG.pieces;
  if (!src) return;
  const col = PCOL[p.toUpperCase()], row = E.isW(p) ? 0 : 1;
  const w = Math.round(SQ * scale), h = Math.round(SQ * 2 * scale);
  // scale around the centre of the base so a popped piece shrinks into its square
  const dx = Math.round(x + (SQ - w) / 2), dy = Math.round(y + SQ - h - (SQ * (1 - scale)) / 3);
  c.globalAlpha = alpha;
  c.drawImage(src, col * 16, row * 32, 16, 32, dx, dy, w, h);
  c.globalAlpha = 1;
}
function drawShadow(c: CanvasRenderingContext2D, x: number, y: number, alpha: number): void {
  c.globalAlpha = alpha;
  sprite(c, FX.shadow, x + SC, y + 12 * SC);
  c.globalAlpha = 1;
}

interface Drawn {
  p: string;
  x: number;
  y: number;
  lift: number;
  alpha: number;
  scale: number;
  flash: boolean;
}

function drawBoard(now: number, dt: number): void {
  const c = bctx;
  if (!c) return;
  c.imageSmoothingEnabled = false;
  c.clearRect(0, 0, BW * SC, BH * SC);
  if (ok(IMG.board)) c.drawImage(IMG.board, 0, 0, BW, BH, 0, 0, BW * SC, BH * SC);
  if (!ok(IMG.fx) || !ok(IMG.pieces)) return;
  // coordinates: files along the bottom rail, ranks up the left rail
  for (let i = 0; i < 8; i++) {
    const fileIdx = flip ? 7 - i : i, rankIdx = flip ? i : 7 - i;
    c.drawImage(IMG.fx, fileIdx * 6, 0, 6, 6, (FR + i * CELL + 5) * SC, (FR + 128 + 3) * SC, 6 * SC, 6 * SC);
    c.drawImage(IMG.fx, (8 + rankIdx) * 6, 0, 6, 6, 3 * SC, (FR + i * CELL + 5) * SC, 6 * SC, 6 * SC);
  }
  if (!state) return;
  const tile = (i: number, fill: string, edge: string): void => {
    const p = sqXY(i);
    c.fillStyle = fill;
    c.fillRect(p.x, p.y, SQ, SQ);
    c.fillStyle = edge;
    c.fillRect(p.x, p.y, SQ, SC);
    c.fillRect(p.x, p.y + SQ - SC, SQ, SC);
    c.fillRect(p.x, p.y + SC, SC, SQ - 2 * SC);
    c.fillRect(p.x + SQ - SC, p.y + SC, SC, SQ - 2 * SC);
  };
  // last move
  if (lastMove) {
    tile(lastMove.from, "rgba(231,163,62,0.26)", "rgba(255,211,90,0.30)");
    tile(lastMove.to, "rgba(231,163,62,0.40)", "rgba(255,211,90,0.45)");
  }
  // king in check: a pulsing dithered glow
  if (checkSq >= 0) {
    const p = sqXY(checkSq);
    const pulse = reduceMotion() ? 0.8 : 0.66 + 0.3 * Math.sin(now / 170);
    c.fillStyle = "rgba(226,85,63," + (0.18 + 0.22 * pulse).toFixed(3) + ")";
    c.fillRect(p.x, p.y, SQ, SQ);
    c.globalAlpha = pulse;
    sprite(c, FX.glow, p.x - 4 * SC, p.y - 4 * SC);
    c.globalAlpha = 1;
  }
  // selection
  if (sel >= 0) {
    tile(sel, "rgba(255,211,90,0.34)", "rgba(255,236,160,0.0)");
    const p = sqXY(sel);
    sprite(c, FX.select, p.x, p.y);
  }
  // legal moves: dots grow in, rippling outward from the piece; captures get corner wedges
  if (sel >= 0) {
    for (const m of legal) {
      const p = sqXY(m.to);
      const d = Math.max(Math.abs(E.file(m.to) - E.file(sel)), Math.abs(E.rank(m.to) - E.rank(sel)));
      const t = reduceMotion() ? 1 : clamp01((now - selAt - d * 22) / 110);
      if (t <= 0) continue;
      const cap = m.cap !== "." || m.ep;
      if (cap) {
        c.globalAlpha = 0.9 * t;
        sprite(c, FX.ring, p.x, p.y);
      } else {
        c.globalAlpha = 0.42;
        sprite(c, FX.dot[t < 0.4 ? 0 : t < 0.8 ? 1 : 2], p.x + 4 * SC, p.y + 4 * SC);
      }
      c.globalAlpha = 1;
      if (hoverSq === m.to || (drag?.active && squareFromXY(drag.px, drag.py) === m.to)) sprite(c, FX.hover, p.x, p.y);
    }
  }
  // hover brackets on your own pieces
  if (hoverSq >= 0 && hoverSq !== sel && canMove() && !drag?.active && E.colorOf(state.b[hoverSq]) === playerColor) {
    const p = sqXY(hoverSq);
    c.globalAlpha = 0.85;
    sprite(c, FX.hover, p.x, p.y);
    c.globalAlpha = 1;
  }

  // ---- pieces, back to front so nearer pieces overlap farther ones ----
  const list: Drawn[] = [];
  for (const [sq, s] of slides) {
    if (now >= s.t0 + s.dur) {
      slides.delete(sq);
      landed(sq, s);
    }
  }
  for (let i = 0; i < 64; i++) {
    let p = state.b[i];
    if (promoShow) {
      // while the picker is up the pawn waits on the last rank (hiding whatever it is about to take)
      if (promoShow.from === i) continue;
      if (promoShow.to === i) p = playerColor === "w" ? "P" : "p";
    }
    if (p === ".") continue;
    const home = sqXY(i);
    let x = home.x, y = home.y, lift = 0, alpha = 1;
    const s = slides.get(i);
    if (s) {
      const t = clamp01((now - s.t0) / Math.max(1, s.dur));
      const e = easeOut(t);
      x = s.fx + (home.x - s.fx) * e;
      y = s.fy + (home.y - s.fy) * e;
      lift = Math.round(s.hop * Math.sin(Math.PI * t)) * SC;
      if (s.showAs && !promoShow) p = s.showAs;
      if (now < s.t0) alpha = 0; // still waiting for its turn in the deal-in
      else if (s.fade) alpha = clamp01(t * 2.2);
    } else {
      const th = thunk.get(i);
      if (th !== undefined) {
        if (now - th < 60) y += SC; // settle one art pixel into the board, then spring back
        else thunk.delete(i);
      }
    }
    if (drag?.active && drag.sq === i) alpha = 0.3; // a faint copy stays home while you drag
    list.push({ p, x, y, lift, alpha, scale: 1, flash: false });
  }
  for (const g of ghosts) {
    const home = sqXY(g.sq);
    const t = (now - g.popAt) / 200;
    if (t >= 0 && !g.popped) {
      g.popped = true;
      const colors = E.isW(g.piece) ? ["#fff9ea", "#ead9b6", "#b9976c"] : ["#8f8a9e", "#4d485c", "#2f2b3b"];
      burst(home.x + SQ / 2, home.y + SQ * 0.3, 12, colors, 190, 0.5);
      burst(home.x + SQ / 2, home.y + SQ * 0.3, 4, ["#ffffff", "#ffd35a"], 120, 0.35);
    }
    if (t < 0) list.push({ p: g.piece, x: home.x, y: home.y - 0.01, lift: 0, alpha: 1, scale: 1, flash: false });
    else if (t < 1) list.push({ p: g.piece, x: home.x, y: home.y - 0.01, lift: 0, alpha: 1 - t * t, scale: 1 - 0.75 * easeOut(t), flash: t < 0.3 });
  }
  ghosts = ghosts.filter((g) => now - g.popAt < 200);
  list.sort((a, b) => a.y - b.y);
  for (const d of list) if (d.scale === 1) drawShadow(c, d.x, d.y, 0.26 * d.alpha);
  for (const d of list) drawPiece(c, d.p, d.x, d.y - d.lift, d.alpha, d.scale, d.flash);

  // ---- particles (snapped to the art grid) ----
  for (const b of bits) {
    b.life -= dt;
    b.vy += b.g * dt;
    b.x += (b.vx + (b.sway !== undefined ? Math.sin(now / 240 + b.sway) * 40 : 0)) * dt;
    b.y += b.vy * dt;
    if (b.life <= 0) continue;
    c.globalAlpha = Math.min(1, (b.life / b.max) * 2.2);
    c.fillStyle = b.color;
    c.fillRect(Math.round(b.x / SC) * SC, Math.round(b.y / SC) * SC, b.size * SC, b.size * SC);
  }
  c.globalAlpha = 1;
  bits = bits.filter((b) => b.life > 0 && b.y < BH * SC + 20);

  // ---- the piece in your hand rides above everything ----
  if (drag?.active) {
    const x = drag.px - SQ / 2, y = drag.py - SQ * 0.7;
    drawShadow(c, x, y + SQ * 0.22, 0.2);
    drawPiece(c, drag.piece, x, y - 2 * SC);
  }
}

function step(dt: number): void {
  try {
    const now = performance.now();
    portT += dt;
    const talking = now < talkUntil || thinking;
    portFrame = Math.floor(portT * (talking ? 13 : 5));
    const pc = document.getElementById("cbPort") as HTMLCanvasElement | null;
    if (pc) {
      const c = pc.getContext("2d");
      if (c) drawPortraitFrame(c, "port_Drod", talking ? portFrame : 0, 64, 64);
    }
    const bub = document.getElementById("cbBubble");
    if (bub) {
      const show = now < talkUntil && bubble;
      if (show) bub.textContent = bubble; // keep the words while the bubble fades out
      bub.classList.toggle("show", !!show);
    }
    // idle taunt
    if (state && !over && !thinking && !promoPending && state.turn === playerColor && now > talkUntil + 6000 && now - lastIdle > 9000) {
      if (Math.random() < 0.5) {
        say(pick(LINES.idle), 2600);
        lastIdle = now;
      } else {
        lastIdle = now - 4000;
      }
    }
    drawBoard(now, dt);
  } catch (err) {
    console.error("chess loop", err);
  }
}
