/* ============================================================
   POKER — heads-up Texas Hold'em vs. Drod at the card table.
   Real rules (blinds escalate, min-raise, BB option, all-in
   run-outs with uncalled-bet refunds — heads-up, so no side
   pots ever) and a Monte-Carlo AI with a signature 6% bluff.

   The table is pixel art: Kenney's pixel playing cards, pixel
   chips reduced from Kenney's boardgame chips, a felt + wood
   table authored from the game room's furniture palette, and
   Kenney's casino samples through the shared SFX player.
   Everything is drawn in whole "art pixels" that map to a whole
   number of device pixels, so it stays crisp at any size.
   ============================================================ */
import "../../css/poker.css";
import { asset } from "../asset";
import { drawPortraitFrame } from "../sprites";
import { pick, clamp } from "../core/util";
import * as P from "../progress";
import * as EV from "../poker/eval";
import type { Card, HandResult } from "../poker/eval";
import * as SFX from "../sfx";
import { openOverlay, closeOverlay, isOverlayOpen, overlayHeight, startLoop, type LoopHandle } from "./base";

interface OpenOpts {
  onClose?: () => void;
}

const START_STACK = 1000;
const SAVE_KEY = "rw_poker_save";

/* ---------------- banter (Drod's voice) ---------------- */
const LINES = {
  intro: [
    "Cards. Excellent. The chess board judges you slower than I deal.",
    "House rules: chips are fake, the trash talk is real.",
    "I shuffle in O(n). The owner is very proud of that line.",
  ],
  deal: ["Cards out. Try to look unreadable.", "Fresh hand. New regrets.", "Deal 'em. I already like mine."],
  drodBet: ["Bet. Your move.", "Let's make it interesting.", "Chips in. Sweat a little."],
  drodRaise: ["Raise. I can see your tells through the screen, you know.", "Let's go up a floor.", "Raising. The owner taught me fear, then deleted it."],
  drodCall: ["Call. Show me something.", "I'll pay to see it.", "Fine, call."],
  drodFold: ["Fold. The owner programmed shame into me, unfortunately.", "Take it. I fold faster than a lawn chair.", "Nope. All yours."],
  drodCheck: ["Check.", "Tap tap. Free card.", "Check. Nothing going on here."],
  youWin: ["Ugh. Take it.", "That pot was emotionally mine.", "Fine. FINE."],
  drodWin: ["Chips, come home.", "Thank you for your donation.", "As forecast."],
  allIn: ["ALL IN?! Okay. Okay okay okay.", "Shoving? Bold. I respect it. I also call."],
  badBeat: ["...I ran the odds. The odds lied.", "That river was personal."],
  bustYou: ["And that's the whole stack. Rebuy? I'll pretend to feel bad.", "Felted. The dealer sends condolences."],
  bustDrod: ["Felted. By a guest. Delete my memory before Ryan checks the logs.", "I'm out of chips. This is the worst day of my runtime."],
  idle: ["Blinds don't wait forever. Well, they do. Still.", "Take your time. I'm only simulating impatience.", "The owner watches these hands, you know. No pressure."],
};

/* ---------------- state ---------------- */
type Street = "preflop" | "flop" | "turn" | "river" | "showdown";
type Actor = "you" | "drod";
const opp = (a: Actor): Actor => (a === "you" ? "drod" : "you");

let stacks = { you: START_STACK, drod: START_STACK };
let committed = { you: 0, drod: 0 };
let pot = 0;
let handNo = 1;
let handsWon = 0;
let dealer: Actor = "you";
let street: Street = "preflop";
let toAct: Actor = "you";
let acted = { you: false, drod: false };
let holes = { you: [] as Card[], drod: [] as Card[] };
let board: Card[] = [];
let deck: Card[] = [];
let lastRaiseSize = 0;
let revealDrod = false;
let over = false; // someone busted
let handBusy = true; // dealing / resolving — buttons off
let result: { you: HandResult; drod: HandResult } | null = null;
let winnerSeat: Actor | "split" | null = null;
let gen = 0; // generation guard for every timeout
let handSerial = 0; // which deal the "auto-deal next" timer belongs to

let loop: LoopHandle | null = null;
let onClose: (() => void) | null = null;
let bctx: CanvasRenderingContext2D | null = null;
let cnv: HTMLCanvasElement | null = null;
let portT = 0, talkUntil = 0, bubble = "", thinking = false, lastIdle = 0;
let pkKey: ((e: KeyboardEvent) => void) | null = null;
let onResize: (() => void) | null = null;

function say(t: string, dur?: number): void {
  bubble = t;
  talkUntil = performance.now() + (dur || 2600);
}
function setStatus(t: string): void {
  const s = document.getElementById("pkStatus");
  if (s) s.textContent = t;
}
function later(ms: number, fn: () => void): void {
  const g = gen;
  setTimeout(() => {
    if (g === gen && loop) fn();
  }, ms);
}

/* ---------------- blinds ---------------- */
function blinds(n: number): { sb: number; bb: number } {
  const sb = 10 * Math.pow(2, Math.min(4, Math.floor((n - 1) / 8)));
  return { sb, bb: sb * 2 };
}

/* ---------------- sound (Kenney casino samples via the shared player) ---------------- */
const S = {
  slide: ["poker-slide-1", "poker-slide-2", "poker-slide-3", "poker-slide-4"],
  place: ["poker-place-1", "poker-place-2", "poker-place-3"],
  shove: ["poker-shove-1", "poker-shove-2"],
  chip: ["poker-chip-1", "poker-chip-2", "poker-chip-3"],
  stack: ["poker-stack-1", "poker-stack-2", "poker-stack-3", "poker-stack-4"],
  collide: ["poker-collide-1", "poker-collide-2", "poker-collide-3"],
  handle: ["poker-handle-1", "poker-handle-2", "poker-handle-3"],
};
const ALL_SFX = [...Object.values(S).flat(), "poker-shuffle", "poker-fan", "poker-knock", "poker-thud"];
function snd(name: string | string[], volume = 0.6, delayMs = 0, rate = 1, pan = 0): void {
  SFX.play(name, { volume, delay: delayMs / 1000, rate, pan });
}
/** A knuckle double-tap on the felt: the check. */
function sfxKnock(): void {
  snd("poker-knock", 0.65, 0, 1);
  snd("poker-knock", 0.5, 115, 1.07);
}

/* ---------------- persistence ---------------- */
interface PokerSave {
  v: 1;
  you: number;
  drod: number;
  handNo: number;
  handsWon: number;
}
function loadSave(): PokerSave | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw) as PokerSave;
    if (d && d.v === 1 && d.you > 0 && d.drod > 0) return d;
  } catch {
    /* corrupted */
  }
  return null;
}
function persist(): void {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify({ v: 1, you: stacks.you, drod: stacks.drod, handNo, handsWon } satisfies PokerSave));
  } catch {
    /* private mode */
  }
}
function clearSave(): void {
  try {
    localStorage.removeItem(SAVE_KEY);
  } catch {
    /* private mode */
  }
}

/* ============================================================
   THE TABLE — art, geometry, sprites, chips, motion
   ============================================================ */

/* ---------------- art ---------------- */
function loadArt(src: string): HTMLImageElement {
  const i = new Image();
  i.src = src;
  return i;
}
const ART = {
  cards: loadArt(asset("assets/poker/cards.png")), // 13 x 5 cells of 46x64: ♠ ♥ ♦ ♣ rows (2..A), then back/shade/shadow/glow/slot
  chips: loadArt(asset("assets/poker/chips.png")), // 18x12 cells: 10, 50, 100, 500, 1000, dealer button, shadow
  table: loadArt(asset("assets/poker/table.png")), // felt tile, rail strips, corners, shadows
  fx: loadArt(asset("assets/poker/fx.png")), // sparkle frames 9, 7, 5, 3 px
};
function artReady(): boolean {
  return Object.values(ART).every((i) => i.complete && i.naturalWidth > 0);
}

/* ---------------- geometry (art pixels) ---------------- */
const CARD_W = 42, CARD_H = 60; // the real card inside Kenney's 64px cell
const CELL_W = 46, CELL_H = 64; // atlas cell: the card plus 2px for the glow ring
const HOLE_GAP = 4;
const RAIL = 10, FRONT = 5; // wooden rail, and the table's front face under it
const CHIP_W = 18, CHIP_H = 12, CHIP_RISE = 3, CHIP_COL = 17;
const MIN_LW = 240, MAX_LW = 372, MIN_LH = 253, MAX_LH = 269;

interface Geo {
  u: number; // device px per art px (integer, so the art never blurs)
  k: number; // CSS px per art px
  LW: number;
  LH: number;
  cx: number;
  drodY: number;
  boardY: number;
  myY: number;
  holeX: number;
  boardX: number;
  boardGap: number;
  deckX: number;
  deckY: number;
}
function makeGeo(LW: number, LH: number, u: number, k: number): Geo {
  const cx = Math.floor(LW / 2);
  const drodY = RAIL + 4;
  const myY = LH - FRONT - RAIL - 4 - CARD_H;
  const boardY = Math.round((drodY + myY) / 2);
  const boardGap = clamp(Math.floor((LW - 2 * RAIL - 8 - 5 * CARD_W) / 4), 1, 6);
  const boardX = cx - Math.floor((5 * CARD_W + 4 * boardGap) / 2);
  const deckX = LW - RAIL - 6 - CARD_W;
  // hole cards sit centred, but never crowd the dealer button + deck on a narrow table
  const holeX = Math.min(cx - CARD_W - HOLE_GAP / 2, deckX - 4 - CHIP_W - 3 - (2 * CARD_W + HOLE_GAP));
  return { u, k, LW, LH, cx, drodY, boardY, myY, holeX, boardX, boardGap, deckX, deckY: drodY };
}
let G: Geo = makeGeo(342, MAX_LH, 2, 2);

type Slot = { k: "hole"; seat: Actor; i: number } | { k: "board"; i: number };
interface Pt {
  x: number;
  y: number;
}
function slotPos(s: Slot): Pt {
  if (s.k === "board") return { x: G.boardX + s.i * (CARD_W + G.boardGap), y: G.boardY };
  return { x: G.holeX + s.i * (CARD_W + HOLE_GAP), y: s.seat === "drod" ? G.drodY : G.myY };
}
const rowY = (a: Actor): number => (a === "drod" ? G.drodY : G.myY);
/** Chip piles are anchored at the centre of their base. */
function bankPos(a: Actor): Pt {
  return { x: Math.max(RAIL + 29, G.holeX - 29), y: rowY(a) + CARD_H };
}
function betPos(a: Actor): Pt {
  return { x: G.cx - 48, y: (a === "drod" ? G.boardY : G.myY) - 5 };
}
function potPos(): Pt {
  // clear of Drod's cards where the table is wide enough for the pile and its label
  // (the label's type never goes below 10px, so it is wider in art pixels on a small table)
  const label = Math.ceil(52 * Math.max(1, 1.25 / G.k));
  return { x: clamp(G.LW - RAIL - 2 - label - 29, G.cx + 34, G.cx + 74), y: G.boardY - 5 };
}
function btnPos(a: Actor): Pt {
  return { x: G.holeX + 2 * CARD_W + HOLE_GAP + 3, y: rowY(a) + CARD_H - CHIP_H - 1 };
}

/* ---------------- motion ---------------- */
let RM = false; // prefers-reduced-motion: no travel, no shake — short fades only
type Ease = (t: number) => number;
const outCubic: Ease = (t) => 1 - Math.pow(1 - t, 3);
const inCubic: Ease = (t) => t * t * t;
const inOut: Ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const outBack: Ease = (t) => 1 + 2.70158 * Math.pow(t - 1, 3) + 1.70158 * Math.pow(t - 1, 2);

interface Tween {
  o: Record<string, number>;
  to: Record<string, number>;
  from: Record<string, number> | null;
  t0: number;
  dur: number;
  ease: Ease;
  done?: () => void;
}
let tweens: Tween[] = [];
const FADES = new Set(["alpha", "dim", "glow", "tension"]);

/** Ease numeric fields of `o` to new values. A later tween on the same field takes over. */
function tw<T extends object>(o: T, to: Partial<Record<keyof T, number>>, dur: number, opt: { delay?: number; ease?: Ease; done?: () => void } = {}): void {
  tweens.push({ o: o as unknown as Record<string, number>, to: to as Record<string, number>, from: null, t0: performance.now() + (opt.delay ?? 0), dur, ease: opt.ease ?? outCubic, done: opt.done });
}
function runTweens(now: number): void {
  if (!tweens.length) return;
  const live: Tween[] = [];
  const fin: Tween[] = [];
  for (const t of tweens) {
    if (now < t.t0) {
      live.push(t);
      continue;
    }
    if (!t.from) {
      t.from = {};
      for (const key in t.to) t.from[key] = t.o[key];
      for (const other of tweens) {
        if (other !== t && other.o === t.o && other.from) for (const key in t.to) delete other.to[key];
      }
    }
    let fadeOnly = true;
    for (const key in t.to) if (!FADES.has(key)) fadeOnly = false;
    const dur = RM && !fadeOnly ? 0 : t.dur;
    const p = dur <= 0 ? 1 : Math.min(1, (now - t.t0) / dur);
    const e = t.ease(p);
    for (const key in t.to) t.o[key] = t.from[key] + (t.to[key] - t.from[key]) * e;
    if (p >= 1) fin.push(t);
    else live.push(t);
  }
  tweens = live; // before the callbacks: they queue follow-up tweens
  for (const t of fin) t.done?.();
}

/* ---------------- card sprites ---------------- */
interface CardSpr {
  slot: Slot;
  card: Card;
  up: boolean; // the face it is heading for
  face: boolean; // the face showing right now
  x: number;
  y: number;
  rot: number;
  sx: number; // horizontal squash, for the flip
  h: number; // height off the felt (shadow distance), 0 = resting
  lift: number; // showdown lift, art px
  hop: number; // check "knock", art px down
  wob: number; // suspense tremble, 0..1
  alpha: number;
  dim: number;
  glow: number;
  z: number;
  gone: boolean; // on its way back to the deck
}
let sprites: CardSpr[] = [];
let zTop = 0;

function sprAt(slot: Slot): CardSpr | undefined {
  return sprites.find((s) => !s.gone && s.slot.k === slot.k && s.slot.i === slot.i && (slot.k === "board" || (s.slot as { seat: Actor }).seat === slot.seat));
}
function seatSprites(a: Actor): CardSpr[] {
  return sprites.filter((s) => !s.gone && s.slot.k === "hole" && s.slot.seat === a);
}

/** Slide a card off the deck into its slot, spinning flat as it lands. */
function dealCard(slot: Slot, card: Card, delay: number, reveal: boolean): void {
  later(delay, () => {
    const p = slotPos(slot);
    const spin = (Math.random() < 0.5 ? -1 : 1) * (0.4 + Math.random() * 0.3);
    const s: CardSpr = { slot, card, up: reveal, face: false, x: G.deckX, y: G.deckY - 3, rot: spin, sx: 1, h: 1, lift: 0, hop: 0, wob: 0, alpha: 1, dim: 0, glow: 0, z: ++zTop, gone: false };
    sprites.push(s);
    deckKick = performance.now();
    snd(S.slide, 0.5, 0, 1, 0.25);
    if (RM) {
      s.alpha = 0;
      tw(s, { alpha: 1 }, 140);
    }
    const dur = 230 + Math.hypot(p.x - s.x, p.y - s.y) * 0.3;
    tw(s, { x: p.x, y: p.y, rot: 0 }, dur, { ease: outCubic });
    tw(s, { h: 0 }, dur, {
      ease: inCubic,
      done: () => {
        if (reveal) flip(s, true, 210);
        else snd(S.place, 0.22);
      },
    });
  });
}

/** Squash-flip: pinch to an edge, swap the face, spring back open. */
function flip(s: CardSpr, toFace: boolean, dur = 220, delay = 0, loud = false): void {
  s.up = toFace;
  tw(s, { sx: 0, h: 0.7, wob: 0 }, dur * 0.42, {
    delay,
    ease: inCubic,
    done: () => {
      s.face = toFace;
      snd(S.place, loud ? 0.8 : 0.45, 0, loud ? 0.92 : 1);
      tw(s, { sx: 1 }, dur * 0.58, { ease: outBack });
      tw(s, { h: 0 }, dur * 0.58, { ease: outCubic });
    },
  });
}

function removeSprite(s: CardSpr): void {
  const i = sprites.indexOf(s);
  if (i >= 0) sprites.splice(i, 1);
}

/** Fold: the hand turns face-down and slides back to the dealer. */
function muck(a: Actor): void {
  seatSprites(a).forEach((s, i) => {
    s.gone = true;
    s.z = ++zTop;
    const d = i * 50 + (s.face ? 110 : 0);
    if (s.face) flip(s, false, 170, i * 50);
    tw(s, { x: G.deckX, y: G.deckY - 3, rot: (i ? 1 : -1) * 0.35, lift: 0 }, 330, { delay: d, ease: inOut });
    tw(s, { alpha: 0 }, 120, { delay: d + 230, done: () => removeSprite(s) });
  });
}

/** Sweep every card left on the table back into the deck. Returns how long it takes. */
function collectCards(): number {
  const live = sprites.filter((s) => !s.gone);
  if (!live.length) return 0;
  snd(S.shove, 0.4, 0, 1.05, 0.2);
  for (const s of live) {
    s.gone = true;
    tw(s, { x: G.deckX, y: G.deckY - 3, lift: 0, hop: 0, rot: (Math.random() - 0.5) * 0.5 }, 250, { ease: inOut });
    tw(s, { dim: 0, glow: 0 }, 120);
    tw(s, { alpha: 0 }, 90, { delay: 170, done: () => removeSprite(s) });
  }
  return RM ? 120 : 270;
}

/** Showdown: the cards that made the hand rise and glow, the rest fall back. */
function highlight(best: Set<Card> | null): void {
  const order = [...sprites].filter((s) => !s.gone).sort((a, b) => a.x - b.x || a.y - b.y);
  let n = 0;
  for (const s of order) {
    if (best && best.has(s.card)) {
      const d = Math.min(n, 5) * 45;
      tw(s, { lift: 5 }, 300, { delay: d, ease: outBack });
      tw(s, { glow: 1 }, 220, { delay: d });
      n++;
    } else if (best) tw(s, { dim: 1 }, 260);
  }
}

/** A quick double dip of a player's cards: the visual half of a check. */
function knock(a: Actor): void {
  for (const s of seatSprites(a)) {
    tw(s, { hop: 2 }, 55, { ease: outCubic });
    tw(s, { hop: 0 }, 70, { delay: 60 });
    tw(s, { hop: 2 }, 55, { delay: 125 });
    tw(s, { hop: 0 }, 110, { delay: 185 });
  }
}

/* ---------------- deck + dealer button ---------------- */
let shuffleT = -1e9; // riffle animation start
let deckKick = -1e9; // last card leaving the deck
const SHUFFLE_MS = 520;
const btn = { x: 0, y: 0 };

/* ---------------- chips ---------------- */
const DENOM = [10, 50, 100, 500, 1000]; // white, red, blue, green, black
type PileKey = "bankYou" | "bankDrod" | "betYou" | "betDrod" | "pot";
interface ChipAt {
  d: number;
  dx: number;
  dy: number;
  base: boolean;
}
interface PileLay {
  chips: ChipAt[];
  w: number;
}
interface Pile {
  amt: number;
  x: number;
  y: number;
  bank: boolean;
  lay: PileLay;
  layAmt: number;
}
function newPile(bank: boolean): Pile {
  return { amt: 0, x: 0, y: 0, bank, lay: { chips: [], w: 0 }, layAmt: -1 };
}
const piles: Record<PileKey, Pile> = { bankYou: newPile(true), bankDrod: newPile(true), betYou: newPile(false), betDrod: newPile(false), pot: newPile(false) };
const bankKey = (a: Actor): PileKey => (a === "you" ? "bankYou" : "bankDrod");
const betKey = (a: Actor): PileKey => (a === "you" ? "betYou" : "betDrod");

/**
 * How `n` is counted out in chips. Not the fewest chips: plenty of small ones
 * are kept before trading up, the way a real stack is built, so a big pot
 * looks like one. A player's bank may stand taller than a pile in the middle.
 */
const CAP_BANK = [9, 5, 9, 1], CAP_TABLE = [5, 5, 5, 1];
function chipCounts(n: number, bank: boolean): number[] {
  const c = [0, 0, 0, 0, 0];
  let r = Math.max(0, Math.round(n));
  const odd = r % 10;
  r -= odd;
  const cap = bank ? CAP_BANK : CAP_TABLE;
  for (let i = 0; i < 4; i++) {
    const d = DENOM[i], per = DENOM[i + 1] / d;
    let k = (r % DENOM[i + 1]) / d;
    while (k + per <= cap[i] && r - (k + per) * d >= 0) k += per;
    c[i] = k;
    r -= k * d;
  }
  c[4] = r / 1000;
  if (odd > 0) c[0]++; // an odd remainder still shows a chip
  return c;
}
function layoutPile(amt: number, bank: boolean): PileLay {
  const counts = chipCounts(amt, bank);
  const cols: number[] = [];
  for (let d = 4; d >= 0; d--) if (counts[d] > 0) cols.push(d);
  // more than three colours: the shortest columns step forward into a second row
  const nFront = Math.max(0, cols.length - 3);
  const front = [...cols].sort((a, b) => counts[a] - counts[b] || a - b).slice(0, nFront);
  const back = cols.filter((d) => !front.includes(d));
  const rowsOf: [number[], number][] = [[back, nFront ? -5 : 0], [cols.filter((d) => front.includes(d)), 0]];
  const chips: ChipAt[] = [];
  for (const [row, oy] of rowsOf) {
    row.forEach((d, i) => {
      const dx = Math.round((i - (row.length - 1) / 2) * CHIP_COL);
      for (let j = 0; j < counts[d]; j++) chips.push({ d, dx, dy: oy - j * CHIP_RISE, base: j === 0 });
    });
  }
  return { chips, w: back.length ? (back.length - 1) * CHIP_COL + CHIP_W : 0 };
}
function pileLay(p: Pile): PileLay {
  if (p.layAmt !== p.amt) {
    p.lay = layoutPile(p.amt, p.bank);
    p.layAmt = p.amt;
  }
  return p.lay;
}

interface Flight {
  d: number;
  val: number;
  to: PileKey;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  t0: number;
  dur: number;
  arc: number;
}
let flights: Flight[] = [];
let chipsBusyUntil = 0;
function inbound(k: PileKey): number {
  let n = 0;
  for (const f of flights) if (f.to === k) n += f.val;
  return n;
}
type ChipSound = "bet" | "gather" | "award" | "none";

/**
 * Move `amount` between two piles as flying chips, after `delay` ms.
 * Purely visual — the rules keep their own numbers. Returns when it lands.
 */
function transfer(from: PileKey, to: PileKey, amount: number, delay = 0, sound: ChipSound = "bet"): number {
  amount = Math.round(amount);
  if (amount <= 0) return 0;
  const counts = chipCounts(amount, false);
  const list: number[] = [];
  for (let d = 4; d >= 0; d--) for (let i = 0; i < counts[d]; i++) list.push(d);
  const n = list.length;
  const gap = RM ? 0 : Math.min(34, 230 / n);
  const dur = RM ? 0 : 290;
  const total = delay + (n - 1) * gap + dur;
  chipsBusyUntil = Math.max(chipsBusyUntil, performance.now() + total);
  later(delay, () => {
    const A = piles[from], B = piles[to];
    const src = pileLay(A).chips.slice();
    A.amt = Math.max(0, A.amt - amount);
    const dst = layoutPile(B.amt + inbound(to) + amount, B.bank).chips;
    const used = new Set<number>();
    const now = performance.now();
    let left = amount;
    list.forEach((d, i) => {
      let x0 = A.x, y0 = A.y - CHIP_H;
      for (let j = src.length - 1; j >= 0; j--) {
        if (src[j].d === d) {
          x0 = A.x + src[j].dx;
          y0 = A.y + src[j].dy - CHIP_H;
          src.splice(j, 1);
          break;
        }
      }
      let x1 = B.x, y1 = B.y - CHIP_H;
      for (let j = dst.length - 1; j >= 0; j--) {
        if (dst[j].d === d && !used.has(j)) {
          used.add(j);
          x1 = B.x + dst[j].dx;
          y1 = B.y + dst[j].dy - CHIP_H;
          break;
        }
      }
      const val = i === n - 1 ? left : Math.min(left, DENOM[d]);
      left -= val;
      flights.push({ d, val, to, x0: x0 - CHIP_W / 2, y0, x1: x1 - CHIP_W / 2, y1, t0: now + i * gap, dur: dur + (RM ? 0 : Math.random() * 40), arc: RM ? 0 : 7 + Math.hypot(x1 - x0, y1 - y0) * 0.05 });
    });
    const land = (n - 1) * gap + dur;
    if (sound === "bet") {
      if (n <= 2) {
        snd(S.chip, 0.55, dur);
        if (n === 2) snd(S.chip, 0.45, dur + gap + 30);
      } else {
        snd(S.chip, 0.45, dur);
        snd(S.stack, 0.6, land);
      }
    } else if (sound === "gather") {
      snd(S.handle, 0.38);
      snd(S.collide, 0.4, land);
    } else if (sound === "award") {
      snd(S.handle, 0.5);
      snd(S.stack, 0.5, land * 0.55);
      snd(S.stack, 0.62, land);
    }
  });
  return total;
}
/** Land every chip in the air right now. */
function settleChips(): void {
  for (const f of flights) piles[f.to].amt += f.val;
  flights = [];
  chipsBusyUntil = 0;
}
function chipsWait(): number {
  return Math.max(0, chipsBusyUntil - performance.now());
}

/* ---------------- sparkles, shake, spotlight ---------------- */
interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  t0: number;
  life: number;
}
let sparks: Spark[] = [];
function burst(x: number, y: number, n: number, spread: number, delay = 0): void {
  if (RM) return;
  const now = performance.now();
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * spread;
    sparks.push({ x: x + Math.cos(a) * r, y: y + Math.sin(a) * r * 0.7, vx: Math.cos(a) * 9, vy: -10 - Math.random() * 14, t0: now + delay + Math.random() * 320, life: 420 + Math.random() * 320 });
  }
}
const fxs = { tension: 0 }; // 0..1 — the felt dims under an all-in run-out
let trauma = 0;
function shake(amount: number): void {
  if (!RM) trauma = Math.min(1, trauma + amount);
}

/* ---------------- labels over the table (DOM, so the numbers stay sharp) ---------------- */
interface Counter {
  el: HTMLElement | null;
  cur: number;
  to: number;
  text: string;
}
const mkCounter = (): Counter => ({ el: null, cur: 0, to: 0, text: "" });
const counters: Record<string, Counter> = { bankYou: mkCounter(), bankDrod: mkCounter(), betYou: mkCounter(), betDrod: mkCounter(), pot: mkCounter(), hudPot: mkCounter() };
function bump(el: Element | null): void {
  if (!el) return;
  el.classList.remove("pk-bump");
  void (el as HTMLElement).offsetWidth; // restart the keyframes
  el.classList.add("pk-bump");
}
function setCount(key: string, to: number, snap = false): void {
  const c = counters[key];
  if (c.to === to && !snap) return;
  const changed = c.to !== to;
  c.to = to;
  if (snap || RM) c.cur = to;
  if (changed && !snap) bump(c.el?.closest(".pk-bumpable") ?? c.el);
}
function runCounters(dt: number): void {
  for (const key in counters) {
    const c = counters[key];
    if (c.cur !== c.to) {
      const d = c.to - c.cur;
      c.cur = Math.abs(d) < 1.5 ? c.to : c.cur + d * Math.min(1, dt * 13);
    }
    const t = String(Math.round(c.cur));
    if (c.el && t !== c.text) {
      c.text = t;
      c.el.textContent = t;
    }
  }
}
function elById(id: string): HTMLElement | null {
  return document.getElementById(id);
}
function place(el: HTMLElement | null, x: number, y: number): void {
  if (!el) return;
  const l = Math.round(x * G.k) + "px", t = Math.round(y * G.k) + "px";
  if (el.style.left !== l) el.style.left = l;
  if (el.style.top !== t) el.style.top = t;
}
function placeLabels(): void {
  place(elById("pkPlDrod"), bankPos("drod").x, G.drodY + 8);
  place(elById("pkPlYou"), bankPos("you").x, G.myY + 8);
  place(elById("pkHandDrod"), G.cx, G.boardY - 14);
  place(elById("pkHandYou"), G.cx, G.myY - 14);
}
/** Per frame: numbers follow the chips, amount tags hug their pile. */
function syncLabels(): void {
  const live = (k: PileKey): number => piles[k].amt;
  setCount("bankYou", live("bankYou"));
  setCount("bankDrod", live("bankDrod"));
  setCount("betYou", live("betYou"));
  setCount("betDrod", live("betDrod"));
  setCount("pot", live("pot"));
  const tagPile = (id: string, k: PileKey): void => {
    const el = elById(id);
    if (!el) return;
    const p = piles[k];
    const show = p.amt > 0;
    if (show) place(el, p.x + pileLay(p).w / 2 + 3, p.y - 9);
    el.classList.toggle("show", show);
  };
  tagPile("pkBetDrod", "betDrod");
  tagPile("pkBetYou", "betYou");
  tagPile("pkPotLbl", "pot");
  const turn = !handBusy && !over && street !== "showdown" ? toAct : null;
  elById("pkPlYou")?.classList.toggle("on", turn === "you");
  elById("pkPlDrod")?.classList.toggle("on", turn === "drod");
  elById("pkPlDrod")?.classList.toggle("think", thinking);
}
/** A short floating call-out by a seat: CHECK, CALL 40, RAISE 120… */
function tag(a: Actor, text: string, tone = ""): void {
  const host = elById("pkLabels");
  if (!host) return;
  const el = document.createElement("div");
  el.className = "pk-tag" + (tone ? " " + tone : "");
  el.textContent = text;
  if (a === "drod") place(el, G.holeX + CARD_W + HOLE_GAP / 2, G.drodY + 30);
  else place(el, Math.min(G.LW - RAIL - 34, G.cx + 56), G.myY - 14);
  host.appendChild(el);
  setTimeout(() => el.remove(), 1500);
}
function showHand(a: Actor): void {
  const el = elById(a === "drod" ? "pkHandDrod" : "pkHandYou");
  if (!el || !result || street !== "showdown") return;
  el.textContent = result[a].name;
  el.classList.toggle("win", winnerSeat === a || winnerSeat === "split");
  el.classList.add("show");
}
function hideHands(): void {
  elById("pkHandDrod")?.classList.remove("show");
  elById("pkHandYou")?.classList.remove("show");
}
function flashPlate(a: Actor, cls: string): void {
  const el = elById(a === "you" ? "pkPlYou" : "pkPlDrod");
  if (!el) return;
  el.classList.remove("gain", "hurt");
  void el.offsetWidth;
  el.classList.add(cls);
}

/* ---------------- fit: whole device pixels per art pixel ---------------- */
let bg: HTMLCanvasElement | null = null;
const ROOMY_LW = 290; // below this the table is laid out tight (phones)
function fit(force = false): void {
  if (!cnv) return;
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  const vw = window.innerWidth, vh = overlayHeight();
  const stacked = window.matchMedia("(max-width: 920px)").matches;
  // room the stylesheet leaves for the table (see the layout blocks in css/poker.css)
  const availW = stacked ? Math.min(760, Math.floor(vw * 0.96)) - 36 : Math.min(720, Math.floor(vw * 0.96) - 392);
  const roomH = vh - (stacked ? 338 : 150);
  // never smaller than a readable table: a short window scrolls instead
  const availH = Math.max(roomH, stacked ? 338 : 506);
  let u = Math.max(1, Math.floor(Math.min((availW * dpr) / MIN_LW, (availH * dpr) / MIN_LH)));
  // a roomier table beats bigger pixels, as long as the cards stay large
  if (u > 1 && (availW * dpr) / u < ROOMY_LW && (u - 1) / dpr >= 1.5) u--;
  const LW = clamp(Math.floor((availW * dpr) / u), MIN_LW, MAX_LW);
  const LH = clamp(Math.floor((Math.max(0, roomH) * dpr) / u), MIN_LH, MAX_LH);
  if (!force && u === G.u && LW === G.LW && LH === G.LH && cnv.width === LW * u) return;
  G = makeGeo(LW, LH, u, u / dpr);
  cnv.width = LW * u;
  cnv.height = LH * u;
  cnv.style.width = (LW * u) / dpr + "px";
  cnv.style.aspectRatio = `${LW} / ${LH}`;
  const frame = cnv.parentElement;
  if (frame) {
    frame.style.setProperty("--pk-k", G.k + "px");
    frame.style.width = cnv.style.width;
  }
  bg = null; // rebuilt on the next frame (once the art has loaded)
  relayout();
}
/** After a resize: everything jumps to where it belongs on the new table. */
function relayout(): void {
  settleChips();
  tweens = tweens.filter((t) => t.o === (fxs as unknown as Record<string, number>));
  sprites = sprites.filter((s) => !s.gone);
  for (const s of sprites) {
    const p = slotPos(s.slot);
    s.x = p.x;
    s.y = p.y;
    s.rot = 0;
    s.sx = 1;
    s.h = 0;
    s.hop = 0;
    s.wob = 0;
    s.alpha = 1;
    s.face = s.up;
  }
  placePiles();
  const b = btnPos(dealer);
  btn.x = b.x;
  btn.y = b.y;
  placeLabels();
}
function placePiles(): void {
  const set = (k: PileKey, p: Pt): void => {
    piles[k].x = p.x;
    piles[k].y = p.y;
  };
  set("bankYou", bankPos("you"));
  set("bankDrod", bankPos("drod"));
  set("betYou", betPos("you"));
  set("betDrod", betPos("drod"));
  set("pot", potPos());
}

/** The felt, the rail and the printed marks, composed once per size from the atlas. */
function buildBg(): void {
  const W = G.LW, H = G.LH;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d")!;
  g.imageSmoothingEnabled = false;
  const t = ART.table;
  const bot = H - FRONT - RAIL; // top of the bottom rail
  const fx0 = RAIL, fy0 = RAIL, fx1 = W - RAIL, fy1 = bot;
  const tile = (sx: number, sy: number, sw: number, sh: number, x0: number, y0: number, x1: number, y1: number): void => {
    for (let y = y0; y < y1; y += sh) {
      for (let x = x0; x < x1; x += sw) {
        const w = Math.min(sw, x1 - x), h = Math.min(sh, y1 - y);
        g.drawImage(t, sx, sy, w, h, x, y, w, h);
      }
    }
  };
  // felt, with a dithered falloff toward the rail
  tile(0, 0, 32, 32, fx0, fy0, fx1, fy1);
  tile(60, 40, 8, 8, fx0, fy0, fx1, fy0 + 16);
  tile(60, 40, 8, 8, fx0, fy1 - 16, fx1, fy1);
  tile(60, 40, 8, 8, fx0, fy0 + 16, fx0 + 16, fy1 - 16);
  tile(60, 40, 8, 8, fx1 - 16, fy0 + 16, fx1, fy1 - 16);
  tile(70, 40, 8, 8, fx0, fy0, fx1, fy0 + 6);
  tile(70, 40, 8, 8, fx0, fy1 - 4, fx1, fy1);
  tile(70, 40, 8, 8, fx0, fy0 + 6, fx0 + 6, fy1 - 4);
  tile(70, 40, 8, 8, fx1 - 4, fy0 + 6, fx1, fy1 - 4);
  // shadows the raised rail throws onto the felt (light from the top-left)
  tile(44, 40, 8, 4, fx0, fy0, fx1, fy0 + 4);
  tile(54, 40, 4, 8, fx0, fy0, fx0 + 3, fy1);
  // printed betting line with rounded corners
  const m = 7, lx0 = fx0 + m, ly0 = fy0 + m, lx1 = fx1 - m, ly1 = fy1 - m;
  g.fillStyle = "#5fae84";
  g.globalAlpha = 0.55;
  g.fillRect(lx0 + 7, ly0, lx1 - lx0 - 14, 1);
  g.fillRect(lx0 + 7, ly1 - 1, lx1 - lx0 - 14, 1);
  g.fillRect(lx0, ly0 + 7, 1, ly1 - ly0 - 14);
  g.fillRect(lx1 - 1, ly0 + 7, 1, ly1 - ly0 - 14);
  const arc = (x: number, y: number, fx: number, fy: number): void => {
    g.save();
    g.translate(x, y);
    g.scale(fx, fy);
    g.drawImage(t, 80, 40, 7, 7, 0, 0, 7, 7);
    g.restore();
  };
  arc(lx0, ly0, 1, 1);
  arc(lx1, ly0, -1, 1);
  arc(lx0, ly1, 1, -1);
  arc(lx1, ly1, -1, -1);
  g.globalAlpha = 1;
  // wooden rail: strips, then the four mitred corners
  tile(32, 0, 48, RAIL, RAIL, 0, W - RAIL, RAIL);
  tile(32, 0, 48, RAIL, RAIL, bot, W - RAIL, bot + RAIL);
  tile(32, 10, RAIL, 48, 0, RAIL, RAIL, bot);
  tile(32, 10, RAIL, 48, W - RAIL, RAIL, W, bot);
  g.clearRect(0, 0, RAIL, RAIL);
  g.clearRect(W - RAIL, 0, RAIL, RAIL);
  g.drawImage(t, 44, 10, RAIL, RAIL, 0, 0, RAIL, RAIL);
  g.drawImage(t, 56, 10, RAIL, RAIL, W - RAIL, 0, RAIL, RAIL);
  g.drawImage(t, 44, 22, RAIL, RAIL, 0, bot, RAIL, RAIL);
  g.drawImage(t, 56, 22, RAIL, RAIL, W - RAIL, bot, RAIL, RAIL);
  // the table's front face, with its outline and nipped bottom corners
  tile(44, 34, 48, FRONT, 0, bot + RAIL, W, H);
  g.fillStyle = "#3a3a50";
  g.fillRect(0, bot + RAIL - 1, 1, FRONT);
  g.fillRect(W - 1, bot + RAIL - 1, 1, FRONT);
  g.fillRect(1, H - 2, 1, 1);
  g.fillRect(W - 2, H - 2, 1, 1);
  g.clearRect(0, H - 1, 1, 1);
  g.clearRect(W - 1, H - 1, 1, 1);
  bg = c;
}

/* ---------------- drawing ---------------- */
const snapPx = (v: number): number => Math.round(v * G.u) / G.u;

function cell(g: CanvasRenderingContext2D, col: number, row: number, cx: number, cy: number, rot: number, sx: number, sy: number): void {
  g.save();
  g.translate(snapPx(cx), snapPx(cy));
  if (rot) g.rotate(rot);
  if (sx !== 1 || sy !== 1) g.scale(sx, sy);
  g.drawImage(ART.cards, col * CELL_W, row * CELL_H, CELL_W, CELL_H, -CELL_W / 2, -CELL_H / 2, CELL_W, CELL_H);
  g.restore();
}
function drawCard(g: CanvasRenderingContext2D, s: CardSpr, now: number): void {
  if (s.alpha <= 0.01) return;
  const cx = s.x + CARD_W / 2;
  const cy = s.y + CARD_H / 2 - s.lift + s.hop - s.h * 3;
  const rot = s.rot + (s.wob ? Math.sin(now / 38) * 0.035 * s.wob : 0);
  const sx = Math.max(0.03, Math.abs(s.sx));
  const sy = 1 + 0.06 * (1 - Math.min(1, sx));
  const high = s.h + s.lift / 5;
  g.globalAlpha = s.alpha * (0.3 - 0.1 * Math.min(1, high));
  cell(g, 2, 4, cx + 1 + high * 2, cy + 2 + s.lift + s.h * 3 + high * 2, rot, sx, sy);
  if (s.glow > 0.01) {
    g.globalAlpha = s.alpha * s.glow * (0.82 + 0.18 * Math.sin(now / 260 + s.x));
    cell(g, 3, 4, cx, cy, rot, sx, sy);
  }
  g.globalAlpha = s.alpha;
  if (s.face) cell(g, EV.rankOf(s.card), EV.suitOf(s.card), cx, cy, rot, sx, sy);
  else cell(g, 0, 4, cx, cy, rot, sx, sy);
  if (s.dim > 0.01) {
    g.globalAlpha = s.alpha * s.dim * 0.5;
    cell(g, 1, 4, cx, cy, rot, sx, sy);
  }
  g.globalAlpha = 1;
}
function drawDeck(g: CanvasRenderingContext2D, now: number): void {
  const p = (now - shuffleT) / SHUFFLE_MS;
  // riffle: the two halves part and meet twice, in time with the sample
  const split = p >= 0 && p < 1 && !RM ? Math.sin(Math.PI * ((p * 2) % 1)) * 7 : 0;
  const kick = !RM && now - deckKick < 90 ? 1 : 0;
  const x = G.deckX + CARD_W / 2, y = G.deckY + CARD_H / 2;
  g.globalAlpha = 0.3;
  cell(g, 2, 4, x + 2, y + 3, 0, 1, 1);
  g.globalAlpha = 1;
  for (let i = 0; i < 4; i++) {
    const side = i % 2 ? 1 : -1;
    cell(g, 0, 4, x + side * split + (i === 3 ? -kick : 0), y - i - (split > 0.5 && i > 1 ? 1 : 0), 0, 1, 1);
  }
}
function chipCell(g: CanvasRenderingContext2D, i: number, x: number, y: number): void {
  g.drawImage(ART.chips, i * CHIP_W, 0, CHIP_W, CHIP_H, snapPx(x), snapPx(y), CHIP_W, CHIP_H);
}
function drawPile(g: CanvasRenderingContext2D, p: Pile): void {
  const lay = pileLay(p);
  if (!lay.chips.length) return;
  g.globalAlpha = 0.3;
  for (const c of lay.chips) if (c.base) chipCell(g, 6, p.x + c.dx - CHIP_W / 2 + 1, p.y + c.dy - CHIP_H + 2);
  g.globalAlpha = 1;
  for (const c of lay.chips) chipCell(g, c.d, p.x + c.dx - CHIP_W / 2, p.y + c.dy - CHIP_H);
}
function drawFlights(g: CanvasRenderingContext2D, now: number): void {
  if (!flights.length) return;
  const keep: Flight[] = [];
  for (const f of flights) {
    const p = f.dur <= 0 ? (now >= f.t0 ? 1 : 0) : clamp((now - f.t0) / f.dur, 0, 1);
    if (p >= 1) {
      piles[f.to].amt += f.val; // landed
      continue;
    }
    keep.push(f);
    const e = outCubic(p);
    const x = f.x0 + (f.x1 - f.x0) * e, y = f.y0 + (f.y1 - f.y0) * e;
    const up = Math.sin(Math.PI * p) * f.arc;
    if (up > 1) {
      g.globalAlpha = 0.22;
      chipCell(g, 6, x + 1, y + 2);
      g.globalAlpha = 1;
    }
    chipCell(g, f.d, x, y - up);
  }
  flights = keep;
}
function drawSparks(g: CanvasRenderingContext2D, now: number): void {
  if (!sparks.length) return;
  sparks = sparks.filter((s) => now < s.t0 + s.life);
  for (const s of sparks) {
    if (now < s.t0) continue;
    const p = (now - s.t0) / s.life, t = (now - s.t0) / 1000;
    // grow, hold, twinkle out: 5 → 9 → 7 → 5 → 3 px frames
    const size = p < 0.15 ? 5 : p < 0.45 ? 9 : p < 0.65 ? 7 : p < 0.85 ? 5 : 3;
    const sx = size === 9 ? 0 : size === 7 ? 9 : size === 5 ? 16 : 21;
    g.drawImage(ART.fx, sx, 0, size, size, snapPx(s.x + s.vx * t - size / 2), snapPx(s.y + s.vy * t - size / 2), size, size);
  }
}

function render(now: number): void {
  const g = bctx;
  if (!g || !cnv) return;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, cnv.width, cnv.height);
  if (!artReady()) return;
  if (!bg) buildBg();
  g.imageSmoothingEnabled = false;
  g.setTransform(G.u, 0, 0, G.u, 0, 0);
  g.drawImage(bg!, 0, 0);
  // printed slots show wherever a community card is not lying on the felt
  for (let i = 0; i < 5; i++) {
    const s = sprAt({ k: "board", i });
    if (s && s.h <= 0.01 && s.alpha > 0.9) continue;
    const p = slotPos({ k: "board", i });
    g.drawImage(ART.cards, 4 * CELL_W, 4 * CELL_H, CELL_W, CELL_H, p.x - 2, p.y - 2, CELL_W, CELL_H);
  }
  if (fxs.tension > 0.01) {
    g.fillStyle = `rgba(9,12,20,${(0.4 * fxs.tension).toFixed(3)})`;
    g.fillRect(RAIL, RAIL, G.LW - 2 * RAIL, G.LH - FRONT - 2 * RAIL);
  }
  drawDeck(g, now);
  const order = [...sprites].sort((a, b) => a.z - b.z);
  for (const s of order) if (s.h <= 0.01) drawCard(g, s, now);
  drawPile(g, piles.bankDrod);
  drawPile(g, piles.bankYou);
  drawPile(g, piles.betDrod);
  drawPile(g, piles.betYou);
  drawPile(g, piles.pot);
  chipCell(g, 5, btn.x, btn.y);
  for (const s of order) if (s.h > 0.01) drawCard(g, s, now);
  drawFlights(g, now);
  drawSparks(g, now);
}

/** Wipe the table to match the rules' numbers (open, resume, rebuy). */
function resetScene(): void {
  sprites = [];
  flights = [];
  sparks = [];
  tweens = [];
  chipsBusyUntil = 0;
  fxs.tension = 0;
  trauma = 0;
  piles.bankYou.amt = stacks.you;
  piles.bankDrod.amt = stacks.drod;
  piles.betYou.amt = piles.betDrod.amt = piles.pot.amt = 0;
  placePiles();
  const b = btnPos(dealer);
  btn.x = b.x;
  btn.y = b.y;
  for (const k of ["bankYou", "bankDrod", "betYou", "betDrod", "pot"]) setCount(k, piles[k as PileKey].amt, true);
  hideHands();
}

/* ============================================================
   OPEN / CLOSE
   ============================================================ */
export function open(opts?: OpenOpts): void {
  onClose = opts?.onClose ?? null;
  gen++;
  openOverlay(shell(), close);
  cnv = document.getElementById("pkTable") as HTMLCanvasElement;
  bctx = cnv.getContext("2d");
  RM = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  counters.bankYou.el = elById("pkNumYou");
  counters.bankDrod.el = elById("pkNumDrod");
  counters.betYou.el = elById("pkBetYou");
  counters.betDrod.el = elById("pkBetDrod");
  counters.pot.el = elById("pkPotNum");
  counters.hudPot.el = elById("pkPot");
  for (const k in counters) counters[k].text = "";
  wire();
  portT = 0;
  bubble = "";
  thinking = false;
  over = false;
  resetScene();
  fit(true);
  SFX.preload(ALL_SFX);
  loop = startLoop(step);
  wasMine = false;
  syncButtons();
  const save = loadSave();
  if (save) {
    initStacks(save.you, save.drod, save.handNo, save.handsWon); // the stacks you left, behind the prompt
    showResume(save);
  } else {
    initStacks(START_STACK, START_STACK, 1, 0);
    say(pick(LINES.intro), 3400);
    later(700, startHand);
  }
}
export function close(): void {
  gen++;
  closeOverlay();
  loop?.stop();
  loop = null;
  if (pkKey) {
    window.removeEventListener("keydown", pkKey);
    pkKey = null;
  }
  if (onResize) {
    window.removeEventListener("resize", onResize);
    onResize = null;
  }
  cnv = null;
  bctx = null;
  const fn = onClose;
  onClose = null;
  if (fn) fn();
}
export function isOpen(): boolean {
  return isOverlayOpen();
}
/** Read-only debug snapshot (GAME._dbg convention). */
export function _dbg(): unknown {
  return { street, toAct, pot, committed: { ...committed }, stacks: { ...stacks }, handNo, dealer, over, handBusy, board: board.map(EV.cardName), holes: { you: holes.you.map(EV.cardName), drod: revealDrod ? holes.drod.map(EV.cardName) : "hidden" } };
}

function initStacks(you: number, drod: number, hand: number, won: number): void {
  stacks = { you, drod };
  handNo = hand;
  handsWon = won;
  dealer = hand % 2 === 1 ? "you" : "drod";
  resetScene();
  syncHud(true);
}

function showResume(save: PokerSave): void {
  handBusy = true;
  const overEl = document.getElementById("pkOver")!;
  overEl.className = "pl-over show";
  overEl.innerHTML = `
    <div class="pl-over-card">
      <div class="pl-over-title">WELCOME BACK</div>
      <div class="pl-over-sub">Chips on the table from last time.</div>
      <button class="ctl-btn" id="pkResume"><i class="px-ic ic-play"></i>Resume — you ${save.you} · Drod ${save.drod}</button>
      <button class="ctl-btn ghost" id="pkFresh"><i class="px-ic ic-refresh"></i>Fresh stacks</button>
    </div>`;
  (document.getElementById("pkResume") as HTMLElement).onclick = () => {
    hideOverCard();
    initStacks(save.you, save.drod, save.handNo, save.handsWon);
    say("Right where we left off.", 2200);
    later(500, startHand);
  };
  (document.getElementById("pkFresh") as HTMLElement).onclick = () => {
    hideOverCard();
    clearSave();
    initStacks(START_STACK, START_STACK, 1, 0);
    say(pick(LINES.intro), 3000);
    later(500, startHand);
  };
}
function hideOverCard(): void {
  const o = document.getElementById("pkOver");
  if (o) {
    o.className = "pl-over hidden";
    o.innerHTML = "";
  }
}
function showNext(show: boolean): void {
  const n = elById("pkNext") as HTMLButtonElement | null;
  if (!n) return;
  n.hidden = !show;
  n.closest(".pk-actions")?.classList.toggle("between", show);
}

/* ---------------- DOM shell ---------------- */
function shell(): string {
  return `<div class="pool-wrap pk-wrap">
      <div class="pool-left">
        <div class="pl-frame pk-frame"><canvas id="pkTable" width="684" height="538" role="img" aria-label="Poker table"></canvas>
          <div class="pk-labels" id="pkLabels" aria-hidden="true">
            <div class="pk-plate pk-bumpable" id="pkPlDrod"><span>Drod</span><b id="pkNumDrod">0</b></div>
            <div class="pk-plate pk-bumpable" id="pkPlYou"><span>You</span><b id="pkNumYou">0</b></div>
            <div class="pk-amt pk-bumpable" id="pkBetDrod"></div>
            <div class="pk-amt pk-bumpable" id="pkBetYou"></div>
            <div class="pk-amt pk-pot pk-bumpable" id="pkPotLbl"><span>Pot</span><b id="pkPotNum">0</b></div>
            <div class="pk-hand pk-hand-drod" id="pkHandDrod"></div>
            <div class="pk-hand" id="pkHandYou"></div>
          </div>
          <div id="pkOver" class="pl-over hidden"></div>
        </div>
        <div class="pl-status" id="pkStatus" role="status" aria-live="polite">Shuffling…</div>
      </div>
      <div class="pool-right">
        <button class="chess-x" id="pkClose" aria-label="Close">✕</button>
        <div class="drod-card">
          <div class="drod-port"><canvas id="pkPort" width="64" height="64"></canvas></div>
          <div class="drod-meta"><div class="drod-name">DROD</div><div class="drod-sub" id="pkSub">card shark</div></div>
        </div>
        <div class="drod-bubble" id="pkBubble"></div>
        <div class="wk-stats pk-hud">
          <div class="wk-stat pk-bumpable"><span class="wk-k">Pot</span><b id="pkPot">0</b></div>
          <div class="wk-stat pk-bumpable"><span class="wk-k">Blinds</span><b id="pkBlinds">10/20</b></div>
          <div class="wk-stat pk-bumpable"><span class="wk-k">Won</span><b id="pkWon">0</b></div>
        </div>
        <div class="pk-actions">
          <button class="ctl-btn ghost" id="pkFold">Fold <small>F</small></button>
          <button class="ctl-btn" id="pkCall">Check <small>C</small></button>
          <button class="ctl-btn pk-next" id="pkNext" hidden><i class="px-ic ic-play"></i>Deal next <small>N</small></button>
        </div>
        <div class="pk-raise" id="pkRaiseRow">
          <input type="range" id="pkSlider" min="0" max="100" step="20" aria-label="Raise size">
          <button class="ctl-btn" id="pkRaise">Raise <small>R</small></button>
        </div>
        <button class="ctl-btn ghost" id="pkAllin">ALL IN <small>A</small></button>
      </div>
    </div>`;
}

/** Keyboard presses light up their button, so the key has a visible response too. */
function flashBtn(id: string): void {
  const b = elById(id);
  if (!b) return;
  b.classList.add("pk-hit");
  setTimeout(() => b.classList.remove("pk-hit"), 140);
}

function wire(): void {
  (document.getElementById("pkClose") as HTMLElement).onclick = close;
  (document.getElementById("pkFold") as HTMLElement).onclick = () => act("you", { kind: "fold" });
  (document.getElementById("pkCall") as HTMLElement).onclick = () => act("you", { kind: "call" });
  (document.getElementById("pkRaise") as HTMLElement).onclick = () => {
    const slider = document.getElementById("pkSlider") as HTMLInputElement;
    act("you", { kind: "raise", to: +slider.value });
  };
  (document.getElementById("pkAllin") as HTMLElement).onclick = () => act("you", { kind: "raise", to: committed.you + stacks.you });
  (document.getElementById("pkNext") as HTMLElement).onclick = () => startHand();
  (document.getElementById("pkSlider") as HTMLInputElement).oninput = () => {
    syncRaiseLabel();
  };
  pkKey = (e: KeyboardEvent): void => {
    if (e.key === "Escape") {
      close();
      return;
    }
    const tag = (e.target as HTMLElement | null)?.tagName || "";
    if (tag === "INPUT") return; // the slider owns its own arrow keys
    const k = e.key.toLowerCase();
    const next = elById("pkNext") as HTMLButtonElement | null;
    if (next && !next.hidden && !over && (k === "n" || (k === "enter" && tag !== "BUTTON"))) {
      flashBtn("pkNext");
      startHand();
      return;
    }
    if (!myTurn()) return;
    const slider = document.getElementById("pkSlider") as HTMLInputElement | null;
    if (k === "f") {
      flashBtn("pkFold");
      act("you", { kind: "fold" });
    } else if (k === "c") {
      flashBtn("pkCall");
      act("you", { kind: "call" });
    } else if (k === "r" && raiseLegal()) {
      flashBtn("pkRaise");
      act("you", { kind: "raise", to: +(slider?.value ?? 0) });
    } else if (k === "a") {
      flashBtn("pkAllin");
      act("you", { kind: "raise", to: committed.you + stacks.you });
    } else if ((k === "arrowleft" || k === "arrowright") && slider && raiseLegal()) {
      e.preventDefault();
      const bb = blinds(handNo).bb;
      const d = (k === "arrowleft" ? -1 : 1) * (e.shiftKey ? 5 * bb : bb);
      slider.value = String(Math.max(+slider.min, Math.min(+slider.max, +slider.value + d)));
      syncRaiseLabel();
    }
  };
  window.addEventListener("keydown", pkKey);
  onResize = (): void => fit();
  window.addEventListener("resize", onResize);
}

/* ============================================================
   HAND LIFECYCLE
   ============================================================ */
function startHand(): void {
  if (over) return;
  hideOverCard();
  showNext(false);
  hideHands();
  handSerial++;
  deck = EV.freshDeck();
  holes = { you: [deck.pop()!, deck.pop()!], drod: [deck.pop()!, deck.pop()!] };
  board = [];
  pot = 0;
  committed = { you: 0, drod: 0 };
  acted = { you: false, drod: false };
  street = "preflop";
  revealDrod = false;
  result = null;
  winnerSeat = null;
  handBusy = true;
  dealer = handNo % 2 === 1 ? "you" : "drod";

  // the table: last hand's cards go back, every chip is where the rules say
  settleChips();
  piles.bankYou.amt = stacks.you;
  piles.bankDrod.amt = stacks.drod;
  piles.betYou.amt = piles.betDrod.amt = piles.pot.amt = 0;
  tw(fxs, { tension: 0 }, 250);
  const tShuffle = collectCards();
  tw(btn, btnPos(dealer), 420, { ease: inOut });

  const { sb, bb } = blinds(handNo);
  lastRaiseSize = bb;
  post(dealer, Math.min(sb, stacks[dealer]), tShuffle + 120);
  post(opp(dealer), Math.min(bb, stacks[opp(dealer)]), tShuffle + 250);
  syncHud();
  setStatus(`Hand ${handNo} — blinds ${sb}/${bb}.`);
  say(pick(LINES.deal), 2000);

  later(tShuffle, () => {
    shuffleT = performance.now();
    snd("poker-shuffle", 0.5, 0, 1, 0.25);
  });
  // one card at a time, the button's hand last — then yours turn over
  const tDeal = tShuffle + (RM ? 150 : 470);
  const first = opp(dealer);
  const order: [Actor, number][] = [[first, 0], [dealer, 0], [first, 1], [dealer, 1]];
  const gaps = [0, 105, 200, 285];
  order.forEach(([seat, i], n) => dealCard({ k: "hole", seat, i }, holes[seat][i], tDeal + gaps[n], seat === "you"));
  later(tDeal + (RM ? 250 : 760), () => {
    handBusy = false;
    beginAction();
  });
}

/** Chips leave a stack for the middle. `delay` only times the visual. */
function post(a: Actor, amount: number, delay = 0): void {
  stacks[a] -= amount;
  committed[a] += amount;
  transfer(bankKey(a), betKey(a), amount, delay, "bet");
}

function beginAction(): void {
  // preflop: dealer (SB) acts first; postflop: non-dealer first
  toAct = street === "preflop" ? dealer : opp(dealer);
  promptTurn();
}

function myTurn(): boolean {
  return toAct === "you" && !handBusy && !over && street !== "showdown";
}

function toCall(a: Actor): number {
  return Math.max(0, committed[opp(a)] - committed[a]);
}
function raiseLegal(): boolean {
  // can the actor raise at all (more than a call left behind)?
  return stacks[toAct] > toCall(toAct);
}

interface Action {
  kind: "fold" | "call" | "raise";
  to?: number; // raise: target committed total
}

/** Pushing a whole stack in: heavier sound, a jolt, the felt goes quiet. */
function shoveFx(a: Actor): void {
  tag(a, "ALL IN", "hot");
  snd(S.collide, 0.7, 120);
  snd(S.handle, 0.55, 60);
  snd("poker-thud", 0.4, 300, 0.9);
  later(300, () => shake(0.55));
}

function act(a: Actor, action: Action): void {
  if (a !== toAct || handBusy || over || street === "showdown") return;
  const need = toCall(a);
  if (action.kind === "fold") {
    snd(S.shove, 0.6, 0, 1, a === "you" ? 0 : 0.15);
    tag(a, "FOLD", "cold");
    muck(a);
    if (a === "you") say(pick(LINES.drodWin), 2400);
    endByFold(opp(a));
    return;
  }
  if (action.kind === "call") {
    const pay = Math.min(need, stacks[a]);
    post(a, pay);
    if (pay > 0) {
      if (stacks[a] === 0) shoveFx(a);
      else tag(a, `CALL ${pay}`);
    } else {
      sfxKnock();
      knock(a);
      tag(a, "CHECK");
    }
    acted[a] = true;
    if (a === "drod") say(pick(need > 0 ? LINES.drodCall : LINES.drodCheck), 1800);
    afterAction();
    return;
  }
  // raise to action.to — clamped so the all-in-for-less shove stays legal
  const allInTo = committed[a] + stacks[a];
  const minTo = Math.min(allInTo, committed[opp(a)] + Math.max(blinds(handNo).bb, lastRaiseSize));
  let to = Math.min(allInTo, Math.max(minTo, Math.round(action.to ?? minTo)));
  if (to <= committed[opp(a)]) to = Math.min(allInTo, committed[opp(a)] + 1); // degenerate: treat as call-ish shove
  const raiseSize = to - committed[opp(a)];
  if (raiseSize > 0) lastRaiseSize = Math.max(lastRaiseSize, raiseSize);
  post(a, to - committed[a]);
  if (stacks[a] === 0) shoveFx(a);
  else tag(a, `${need > 0 ? "RAISE" : "BET"} ${to}`, "hot");
  acted[a] = true;
  acted[opp(a)] = false; // a raise reopens action
  if (a === "drod") say(pick(stacks.drod === 0 ? LINES.allIn : need > 0 ? LINES.drodRaise : LINES.drodBet), 2200);
  else if (stacks.you === 0) say(pick(LINES.allIn), 2200);
  afterAction();
}

function afterAction(): void {
  syncHud();
  const both = acted.you && acted.drod;
  const equal = committed.you === committed.drod;
  const shortAllIn = (committed.you < committed.drod && stacks.you === 0 && acted.you) || (committed.drod < committed.you && stacks.drod === 0 && acted.drod);
  if ((both && equal) || shortAllIn) {
    // refund any uncalled excess (heads-up: kills side pots entirely)
    if (!equal) {
      const big = committed.you > committed.drod ? "you" : ("drod" as Actor);
      const refund = committed[big] - committed[opp(big)];
      committed[big] -= refund;
      stacks[big] += refund;
      transfer(betKey(big), bankKey(big), refund, chipsWait() + 80, "gather");
    }
    closeStreet();
    return;
  }
  toAct = opp(toAct);
  promptTurn();
}

function closeStreet(): void {
  // the table: once the last bet has landed, both bets slide into the pot
  const moved = committed.you + committed.drod;
  let wait = chipsWait();
  if (moved > 0) {
    const t0 = wait + 90;
    wait = Math.max(transfer("betYou", "pot", committed.you, t0, "gather"), transfer("betDrod", "pot", committed.drod, t0, committed.you > 0 ? "none" : "gather"));
  }
  pot += moved;
  committed = { you: 0, drod: 0 };
  acted = { you: false, drod: false };
  syncHud();
  const bothAllIn = stacks.you === 0 || stacks.drod === 0;
  const advance = (): void => {
    let dealt = 1;
    if (street === "preflop") {
      street = "flop";
      dealt = 3;
    } else if (street === "flop") {
      street = "turn";
    } else if (street === "turn") {
      street = "river";
    } else {
      showdown();
      return;
    }
    if (bothAllIn) {
      // run it out with suspense beats
      revealDrodCards();
      setStatus(street === "river" ? "River…" : street[0].toUpperCase() + street.slice(1) + "…");
      later(dealBoard(dealt, true), advance);
    } else {
      later(dealBoard(dealt, false), () => {
        handBusy = false;
        beginAction();
      });
    }
  };
  handBusy = true;
  if (bothAllIn && street !== "river") {
    // cards on their backs: the lights come down and Drod shows first
    later(wait + 140, () => {
      tw(fxs, { tension: 1 }, 420);
      revealDrodCards();
    });
    later(wait + (revealDrod ? 320 : 760), advance);
  } else later(wait + (moved > 0 ? 130 : 260), advance);
}

/**
 * Deal `n` community cards. Normally they flip as they land; in an all-in
 * run-out each one waits face-down first. Returns ms until the next beat.
 */
function dealBoard(n: number, suspense: boolean): number {
  const first = board.length;
  for (let i = 0; i < n; i++) board.push(deck.pop()!);
  updateAria();
  if (!suspense) {
    for (let i = 0; i < n; i++) dealCard({ k: "board", i: first + i }, board[first + i], i * 105, true);
    return RM ? 420 : n === 3 ? 800 : 580;
  }
  if (RM) {
    for (let i = 0; i < n; i++) dealCard({ k: "board", i: first + i }, board[first + i], i * 300, true);
    return n * 300 + 700;
  }
  if (n === 3) {
    // the flop: three down, then turned one… two… three
    for (let i = 0; i < 3; i++) {
      dealCard({ k: "board", i }, board[i], i * 105, false);
      later(600 + i * 310, () => {
        const s = sprAt({ k: "board", i });
        if (s) flip(s, true, 250, 0, i === 2);
      });
    }
    return 600 + 620 + 250 + 650;
  }
  // turn and river: slide in, hover and tremble, then turn — the river takes longest
  const i = first;
  const river = i === 4;
  const hold = river ? 1300 : 820;
  dealCard({ k: "board", i }, board[i], 0, false);
  later(340, () => {
    const s = sprAt({ k: "board", i });
    if (s) tw(s, { h: 0.6, wob: 1 }, hold - 420, { ease: inOut });
  });
  later(hold, () => {
    const s = sprAt({ k: "board", i });
    if (!s) return;
    flip(s, true, river ? 360 : 290, 0, true);
    if (river) later(190, () => shake(0.35));
  });
  return hold + (river ? 360 : 290) + (river ? 700 : 650);
}

function endByFold(winner: Actor): void {
  handBusy = true;
  // the table: bets and pot slide straight to the winner
  const t0 = chipsWait() + 260;
  transfer("betYou", bankKey(winner), committed.you, t0, "none");
  transfer("betDrod", bankKey(winner), committed.drod, t0 + 40, "none");
  const lands = transfer("pot", bankKey(winner), pot, t0 + 80, "none");
  later(t0, () => snd(S.handle, 0.45));
  later(Math.max(lands, t0 + 290), () => {
    snd(S.stack, 0.55);
    if (winner === "you") {
      const b = bankPos("you");
      burst(b.x, b.y - 20, 6, 16);
      flashPlate("you", "gain");
    }
  });
  pot += committed.you + committed.drod;
  committed = { you: 0, drod: 0 };
  stacks[winner] += pot;
  if (winner === "you") {
    handsWon++;
    say(pick(LINES.drodFold), 2400);
    recordWin(pot);
  }
  setStatus(winner === "you" ? `Drod folds — you take ${pot}.` : `You fold. Drod takes ${pot}.`);
  pot = 0;
  winnerSeat = winner;
  finishHand();
}

function revealDrodCards(): void {
  if (revealDrod) return;
  revealDrod = true;
  snd("poker-fan", 0.35, 0, 1.1, 0.1);
  seatSprites("drod").forEach((s, i) => flip(s, true, 240, i * 130));
  updateAria();
}

function showdown(): void {
  street = "showdown";
  handBusy = true;
  const hidden = !revealDrod;
  revealDrodCards();
  if (hidden) setStatus("Showdown…");
  result = { you: EV.evaluate7([...holes.you, ...board]), drod: EV.evaluate7([...holes.drod, ...board]) };
  const y = result.you.score, d = result.drod.score;
  later(hidden ? 760 : 520, () => {
    if (!result) return;
    const won = pot;
    if (y > d) {
      winnerSeat = "you";
      stacks.you += pot;
      handsWon++;
      recordWin(pot);
      say(pick(result.you.cat >= 4 ? LINES.badBeat : LINES.youWin), 3000);
      setStatus(`${result.you.name} — you take ${pot}.`);
    } else if (d > y) {
      winnerSeat = "drod";
      stacks.drod += pot;
      say(pick(LINES.drodWin), 3000);
      setStatus(`Drod's ${result.drod.name} wins ${pot}.`);
    } else {
      winnerSeat = "split";
      const half = Math.floor(pot / 2);
      const odd = pot - half * 2;
      stacks.you += half + (dealer === "you" ? odd : 0);
      stacks.drod += half + (dealer === "drod" ? odd : 0);
      say("Chop. How anticlimactic.", 2600);
      setStatus(`Split pot — ${result.you.name} each.`);
    }
    showdownFx(won);
    pot = 0;
    finishHand();
  });
}

/** The table's half of a showdown: winning cards rise, the pot goes home. */
function showdownFx(won: number): void {
  if (!result || !winnerSeat) return;
  const best = new Set<Card>(winnerSeat === "split" ? [...result.you.best5, ...result.drod.best5] : result[winnerSeat].best5);
  highlight(best);
  showHand("you");
  tw(fxs, { tension: 0 }, 500);
  // the pot sits where Drod's hand is named, so it leaves first
  const t0 = 460;
  const serial = handSerial;
  later(t0 + 250, () => {
    if (serial === handSerial) showHand("drod");
  });
  if (winnerSeat === "split") {
    const half = Math.floor(won / 2);
    const odd = won - half * 2;
    transfer("pot", "bankYou", half + (dealer === "you" ? odd : 0), t0, "award");
    transfer("pot", "bankDrod", half + (dealer === "drod" ? odd : 0), t0 + 60, "none");
    return;
  }
  const lands = transfer("pot", bankKey(winnerSeat), won, t0, "award");
  if (winnerSeat === "you") {
    for (const s of sprites) if (!s.gone && best.has(s.card)) burst(s.x + CARD_W / 2, s.y + CARD_H / 2, 3, 22, 80);
    later(lands, () => {
      const b = bankPos("you");
      burst(b.x, b.y - 22, won >= 500 ? 14 : 8, 18);
      flashPlate("you", "gain");
    });
  } else {
    later(200, () => {
      shake(0.25);
      flashPlate("you", "hurt");
    });
  }
}

function recordWin(potWon: number): void {
  P.record("pokerChips", stacks.you);
  if (potWon >= 500) P.flag("pokerBigWin");
}

function finishHand(): void {
  syncHud();
  P.inc("pokerHands");
  handNo++;
  persist();
  if (stacks.you <= 0 || stacks.drod <= 0) {
    over = true;
    clearSave();
    const youBust = stacks.you <= 0;
    if (youBust) P.flag("pokerBusted");
    else {
      P.flag("pokerBigWin");
      P.record("pokerChips", stacks.you);
    }
    say(pick(youBust ? LINES.bustYou : LINES.bustDrod), 4200);
    // let the last pot finish its trip before the verdict covers the table
    later(1500, () => {
      const overEl = document.getElementById("pkOver")!;
      overEl.className = "pl-over";
      overEl.innerHTML = `
      <div class="pl-over-card ${youBust ? "lose" : "win"}">
        <div class="pl-over-title">${youBust ? "DROD BUSTS YOU" : "YOU FELTED DROD"}</div>
        <div class="pl-over-sub">${youBust ? "Every chip, gone. The dealer sends condolences." : "All " + stacks.you + " chips are yours. He'll never mention this again."}</div>
        <button class="ctl-btn" id="pkAgain"><i class="px-ic ic-refresh"></i>Rebuy &amp; restart</button>
      </div>`;
      requestAnimationFrame(() => overEl.classList.add("show"));
      if (!youBust) snd("poker-handle-2", 0.5); // raking the whole table in
      (document.getElementById("pkAgain") as HTMLElement).onclick = () => {
        over = false;
        hideOverCard();
        initStacks(START_STACK, START_STACK, 1, 0);
        later(400, startHand);
      };
    });
    return;
  }
  // auto-deal, with a button to skip the wait
  const serial = handSerial;
  later(street === "showdown" ? 900 : 500, () => {
    if (serial === handSerial && !over) showNext(true);
  });
  later(street === "showdown" ? 4200 : 2600, () => {
    if (!over && serial === handSerial) startHand();
  });
}

function promptTurn(): void {
  syncButtons();
  if (toAct === "drod") {
    thinking = true;
    setStatus("Drod is thinking…");
    later(700 + Math.random() * 700, () => {
      thinking = false;
      drodAct();
    });
  } else {
    const need = toCall("you");
    setStatus(need > 0 ? `${need} to call.` : "Your action.");
  }
}

/* ---------------- Drod AI ---------------- */
function gauss(): number {
  return (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;
}
function equity(hole: Card[], boardCards: Card[], n = 400): number {
  if (boardCards.length === 0) return EV.preflopStrength(hole[0], hole[1]);
  const seen = new Set([...hole, ...boardCards]);
  const rest: Card[] = [];
  for (let c = 0; c < 52; c++) if (!seen.has(c)) rest.push(c);
  let wins = 0;
  const need = 5 - boardCards.length;
  for (let t = 0; t < n; t++) {
    // partial Fisher-Yates: draw 2 + need cards from rest
    for (let i = 0; i < 2 + need; i++) {
      const j = i + Math.floor(Math.random() * (rest.length - i));
      [rest[i], rest[j]] = [rest[j], rest[i]];
    }
    const oppHole = [rest[0], rest[1]];
    const fullBoard = [...boardCards, ...rest.slice(2, 2 + need)];
    const me = EV.evaluate7([...hole, ...fullBoard]).score;
    const them = EV.evaluate7([...oppHole, ...fullBoard]).score;
    if (me > them) wins++;
    else if (me === them) wins += 0.5;
  }
  return wins / n;
}

function drodAct(): void {
  if (over || toAct !== "drod" || handBusy || street === "showdown") return;
  const bb = blinds(handNo).bb;
  const need = toCall("drod");
  let eq = equity(holes.drod, board);
  eq = Math.max(0, Math.min(1, eq + gauss() * 0.05)); // beatable on purpose
  const potNow = pot + committed.you + committed.drod;
  const round = (x: number): number => Math.max(bb, Math.round(x / bb) * bb);
  const allInTo = committed.drod + stacks.drod;

  if (need > 0) {
    const potOdds = need / (potNow + need);
    if (eq < potOdds - 0.03) {
      if (Math.random() < 0.06 && raiseLegal()) {
        // the signature bluff
        const to = Math.min(allInTo, committed.you + round((potNow + need) * 1.2));
        act("drod", { kind: "raise", to });
        return;
      }
      act("drod", { kind: "fold" });
      return;
    }
    if (eq < potOdds + 0.15 || !raiseLegal()) {
      act("drod", { kind: "call" });
      return;
    }
    if (eq > 0.85 && allInTo - committed.you >= stacks.drod * 0.6) {
      act("drod", { kind: "raise", to: allInTo });
      return;
    }
    const to = Math.min(allInTo, committed.you + round(potNow * (0.55 + Math.random() * 0.25)));
    act("drod", { kind: "raise", to });
    return;
  }
  // unopened / checked to Drod
  if (eq > 0.9 && street === "flop" && Math.random() < 0.35) {
    act("drod", { kind: "call" }); // slowplay check
    say(pick(LINES.drodCheck), 1600);
    return;
  }
  if (eq > 0.55) {
    const to = Math.min(allInTo, committed.you + round(potNow * 0.55));
    act("drod", { kind: "raise", to });
    return;
  }
  const semiP = 0.12 + (street === "flop" ? 0.06 : 0);
  if (eq > 0.3 && Math.random() < semiP) {
    act("drod", { kind: "raise", to: Math.min(allInTo, committed.you + round(potNow * 0.6)) });
    return;
  }
  act("drod", { kind: "call" }); // check
}

/* ---------------- HUD / buttons ---------------- */
function syncHud(snap = false): void {
  const { sb, bb } = blinds(handNo);
  const set = (id: string, v: string): void => {
    const el = document.getElementById(id);
    if (el && el.textContent !== v) {
      el.textContent = v;
      if (!snap) bump(el.closest(".pk-bumpable"));
    }
  };
  setCount("hudPot", pot + committed.you + committed.drod, snap);
  set("pkBlinds", `${sb}/${bb}`);
  set("pkWon", String(handsWon));
  set("pkSub", `stack: ${stacks.drod}`);
  updateAria();
}
/** The canvas is opaque to assistive tech, so it carries the table in words. */
function updateAria(): void {
  if (!cnv) return;
  const names = (cs: Card[]): string => (cs.length ? cs.map(EV.cardName).join(" ") : "none");
  cnv.setAttribute(
    "aria-label",
    `Poker table. Your cards: ${names(holes.you)}. Board: ${names(board)}. Drod's cards: ${revealDrod ? names(holes.drod) : "face down"}. ` +
      `Pot ${pot + committed.you + committed.drod}. Your stack ${stacks.you}, Drod's stack ${stacks.drod}.`,
  );
}
function syncButtons(): void {
  const mine = myTurn();
  const need = toCall("you");
  const fold = document.getElementById("pkFold") as HTMLButtonElement | null;
  const call = document.getElementById("pkCall") as HTMLButtonElement | null;
  const raise = document.getElementById("pkRaise") as HTMLButtonElement | null;
  const allin = document.getElementById("pkAllin") as HTMLButtonElement | null;
  const row = document.getElementById("pkRaiseRow") as HTMLElement | null;
  const slider = document.getElementById("pkSlider") as HTMLInputElement | null;
  if (!fold || !call || !raise || !allin || !row || !slider) return;
  fold.disabled = call.disabled = !mine;
  call.innerHTML = need > 0 ? `Call ${Math.min(need, stacks.you)} <small>C</small>` : `Check <small>C</small>`;
  // controls that do not apply stay in place, dimmed — the panel never jumps
  const legal = mine && raiseLegal();
  raise.disabled = slider.disabled = !legal;
  row.classList.toggle("pk-off", !legal);
  allin.disabled = !(mine && stacks.you > 0);
  if (legal) {
    const bb = blinds(handNo).bb;
    const allInTo = committed.you + stacks.you;
    const minTo = Math.min(allInTo, committed.drod + Math.max(bb, lastRaiseSize));
    slider.min = String(minTo);
    slider.max = String(allInTo);
    slider.step = String(bb);
    if (+slider.value < minTo || +slider.value > allInTo) slider.value = String(Math.min(allInTo, minTo + Math.round((allInTo - minTo) * 0.25)));
    syncRaiseLabel();
  }
}
function syncRaiseLabel(): void {
  const slider = document.getElementById("pkSlider") as HTMLInputElement | null;
  const raise = document.getElementById("pkRaise") as HTMLButtonElement | null;
  if (!slider || !raise) return;
  raise.innerHTML = `Raise to ${slider.value} <small>R</small>`;
  const span = +slider.max - +slider.min;
  slider.style.setProperty("--pk-fill", (span > 0 ? ((+slider.value - +slider.min) / span) * 100 : 100).toFixed(1) + "%");
}

/* ---------------- main loop ---------------- */
let wasMine = false;
function step(dt: number): void {
  try {
    const now = performance.now();
    portT += dt;
    const talking = now < talkUntil || thinking;
    const pc = document.getElementById("pkPort") as HTMLCanvasElement | null;
    if (pc) {
      const c = pc.getContext("2d");
      if (c) drawPortraitFrame(c, "port_Drod", talking ? Math.floor(portT * 13) : 0, 64, 64);
    }
    const bub = document.getElementById("pkBubble");
    if (bub) {
      const show = now < talkUntil && bubble;
      if (show && bub.textContent !== bubble) bub.textContent = bubble;
      bub.classList.toggle("show", !!show);
    }
    if (myTurn() && now > talkUntil + 7000 && now - lastIdle > 10000) {
      if (Math.random() < 0.5) say(pick(LINES.idle), 2600);
      lastIdle = now;
    }
    // buttons follow the turn (dealing and resolving switch them off)
    const mine = myTurn();
    if (mine !== wasMine) {
      wasMine = mine;
      syncButtons();
    }
    runTweens(now);
    render(now);
    syncLabels();
    runCounters(dt);
    // screen shake: trauma decays, the frame jolts by whole art pixels
    const frame = cnv?.parentElement;
    if (frame) {
      if (trauma > 0) {
        trauma = Math.max(0, trauma - dt * 1.9);
        const a = trauma * trauma * 3;
        const ox = Math.round(a * (Math.sin(now * 0.071) + Math.sin(now * 0.113)) * 0.5);
        const oy = Math.round(a * (Math.sin(now * 0.089 + 1.7) + Math.sin(now * 0.127)) * 0.5);
        frame.style.transform = ox || oy ? `translate(${ox * G.k}px,${oy * G.k}px)` : "";
      } else if (frame.style.transform) frame.style.transform = "";
    }
  } catch (err) {
    console.error("poker loop", err);
  }
}
