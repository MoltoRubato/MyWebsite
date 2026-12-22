/* ============================================================
   YARD — the island behind the apartment. This module runs its
   rules: walking, wading and swimming, the canoe, the day/night
   clock, wisps and bottles to collect, the buoy run, the things
   you can use, and the mini-games (fishing, marshmallows,
   skipping stones) with their little HUD. game.ts calls in each
   frame and hands the resulting YardFrame to whichever view is
   drawing the island: everything a view needs is in that frame
   and its events, and nothing here knows about a camera beyond
   the yaw the input is measured against.
   ============================================================ */
import "../../css/yard.css";
import { asset } from "../asset";
import type { Dir, PanelKey, Player } from "../core/types";
import * as P from "../progress";
import * as SFX from "../sfx";
import * as L from "./layout";
import { FISH, SWEET, cast, castTo, formatWeight, step as stepFishing, timeBand, type Fish, type Fishing } from "./fishing";
import { BOAT, boatSpeed, makeBoat, stepBoat, type Boat, type BoatEnv } from "./boat";
import type { Push } from "../core/path";
import { IslandWalk, type Spot as Place } from "./route";
import { MEDALS, arm, cancel as cancelCourse, formatTime, makeCourse, medalFor, stepCourse, type Course } from "./course";
import { GRADES, ROAST, flareLevel, startRoast, stepRoast, type Roast } from "./roast";
import { SKIP, skipLine, startSkip, stepSkip, type Skip } from "./skip";
import { BOTTLE_NOTES, CASTAWAY_SIGN, OLD_STONES, type Note } from "./notes";
import { speedOf, turnTo, type Walk } from "./walk";
import { BOARD_REACH, SWIM, depthAt, gaitOfBody, hullDist as keelDist, hullSolid as hullOf, makeBody, outOfWater, paceOfBody, placeBody, restWet, roomAt, stepBody, wayOut, wetness, type Body } from "./move";
import { axisDist } from "./collide";
import type { CameraHint, Stance, YardEvent, YardFrame } from "./types";

const TILE = 32;
/** A full day takes seven minutes when left alone. */
const DAY_SECONDS = 420;
const SPEED = 1.28; // a touch faster than indoors: there is more ground to cover
/** Seat height in the canoe above the water, and of the log by the fire above the ground. */
const SEAT_Y = 0.14, LOG_Y = 0.44;
/** How close the canoe must be to the flagged buoy to start a run. */
const START_REACH = 3.4;
/** Reduced motion: no camera swings or long pans (the view handles its own share). */
const CALM = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A short arc from one place to another: into the canoe, ashore, onto the log. */
interface Hop {
  t: number;
  dur: number;
  x0: number;
  z0: number;
  y0: number;
  x1: number;
  z1: number;
  y1: number;
  peak: number;
  /** How wet the body is at each end (see YardFrame.wet). */
  w0: number;
  w1: number;
  done: () => void;
}

interface State {
  tod: number;
  /** Time the sundial is winding toward, if any. */
  todGoal: number | null;
  wisps: boolean[];
  fireLit: boolean;
  fishing: Fishing | null;
  events: YardEvent[];
  arrive: number;
  /** The action button went down since the last step. */
  pressed: boolean;
  reelTick: number;
  cardT: number;

  /** The body on foot and in the water (see move.ts); `walk` is its velocity and heading. */
  body: Body;
  walk: Walk;
  /** Feet height while it is not simply the ground (mid-hop, seated, on the boards, afloat). */
  feet: number | null;
  /** How far up the body the lake comes right now (see YardFrame.wet). */
  wet: number;
  stance: Stance;
  hop: Hop | null;
  /** The front door only opens on a push once you have stepped away from it. */
  doorArmed: boolean;

  boat: Boat;
  aboard: boolean;
  /** Where you could step ashore from the canoe right now. */
  landing: { x: number; z: number } | null;
  /** Where the marker for the way out of the canoe or the water stands. */
  outMark: { x: number; z: number } | null;
  /** Seconds the empty canoe has been far out of sight. */
  adrift: number;
  bottles: boolean[];
  course: Course;

  roast: Roast | null;
  /** Where you were standing before you sat down. */
  roastBack: { x: number; z: number };
  skip: Skip | null;

  /** 0..1 camera shake, decaying. */
  shake: number;
  /** Camera yaw offset (radians) while it swings side-on to a throw. */
  swing: number;
  /** Seconds of hit-stop left: the mini-games hold still, the world keeps moving. */
  freeze: number;
  tipSprint: boolean;
  tipBoat: boolean;
  /** Which islet the player is standing on (-1 = none), so its name is announced on arrival however they got there. */
  isle: number;
  /** Where the player stood at the end of the last step (tiles), to notice being moved from outside the rules. */
  lastX: number;
  lastZ: number;
}

const firstBody = makeBody(L.SPAWN.x, L.SPAWN.z);
const st: State = {
  tod: 0.405,
  todGoal: null,
  wisps: L.WISPS.map((_, i) => P.hasFlag(`wisp_${i}`)),
  fireLit: false,
  fishing: null,
  events: [],
  arrive: 0,
  pressed: false,
  reelTick: 0,
  cardT: 0,
  body: firstBody,
  walk: firstBody.walk,
  feet: null,
  wet: 0,
  stance: "stand",
  hop: null,
  doorArmed: false,
  boat: makeBoat(L.MOORING.x, L.MOORING.z, L.MOORING.heading),
  aboard: false,
  landing: null,
  outMark: null,
  adrift: 0,
  bottles: L.BOTTLES.map((_, i) => P.hasFlag(`bottle_${i}`)),
  course: makeCourse(),
  roast: null,
  roastBack: { x: 0, z: 0 },
  skip: null,
  shake: 0,
  swing: 0,
  freeze: 0,
  tipSprint: false,
  tipBoat: false,
  isle: -1,
  lastX: L.SPAWN.x,
  lastZ: L.SPAWN.z,
};

const LAKE_ENV: BoatEnv = { free: L.hullFree, edge: L.lakeR, home: { x: L.LAKE.x, z: L.LAKE.z }, aground: L.hullAground, glance: L.buoyShove, dip: (x, z) => L.bladeFree(x, z) };
/** Which buoy the hull was against last step (-1: none): a knock is heard once as it touches, not every step it slides along. */
let knockedBy = -1;
const ALL_SPOTS: L.Spot[] = [...L.SPOTS, ...L.LAKE_SPOTS];

export interface YardHost {
  openPanel(kind: PanelKey): void;
  /** Show a name plate at the top of the stage (like a room label). */
  announce(text: string): void;
  goInside(): void;
}

// ---------- HUD ----------
// Nothing stands on the screen while you just walk about: a meter shows only
// while its activity is running, a count only for a moment when it changes.
interface Hud {
  root: HTMLElement;
  reel: HTMLElement;
  needle: HTMLElement;
  bar: HTMLElement;
  prog: HTMLElement;
  reelTitle: HTMLElement;
  run: HTMLElement;
  runClock: HTMLElement;
  runSub: HTMLElement;
  runPips: HTMLElement;
  roast: HTMLElement;
  roastTitle: HTMLElement;
  roastBar: HTMLElement;
  roastNeedle: HTMLElement;
  skip: HTMLElement;
  skipAim: HTMLElement;
  skipNeedle: HTMLElement;
  skipCount: HTMLElement;
  skipNum: HTMLElement;
  skipWord: HTMLElement;
  card: HTMLElement;
  toast: HTMLElement;
}
let hud: Hud | null = null;
let toastTimer: ReturnType<typeof setTimeout> | null = null;
const isTouch = (): boolean => typeof document !== "undefined" && document.body.classList.contains("touch");

function buildHud(): Hud {
  const root = document.createElement("div");
  root.id = "yardHud";
  root.className = "hidden";
  const pct = (v: number): string => (v * 100).toFixed(1) + "%";
  root.innerHTML = `
    <div class="yh-reel hidden" role="status">
      <div class="yh-reel-title" data-y="reelTitle">Something is on the line</div>
      <div class="yh-tension" data-y="bar"><span class="yh-sweet" style="left:${SWEET.lo * 100}%;width:${(SWEET.hi - SWEET.lo) * 100}%"></span><span class="yh-needle" data-y="needle"></span></div>
      <div class="yh-progress"><span data-y="prog"></span></div>
      <div class="yh-tip"><kbd>Enter</kbd><i class="hint-mouse" aria-hidden="true"></i> hold to reel, ease off when the line strains</div>
    </div>
    <div class="yh-run hidden" role="status">
      <img class="yh-run-ico" src="${asset("assets/yard/ui/buoy.png")}" alt="">
      <div class="yh-run-main"><div class="yh-run-clock" data-y="runClock">0:00.0</div><div class="yh-run-sub" data-y="runSub"></div></div>
      <div class="yh-run-pips" data-y="runPips">${L.BUOYS.map(() => "<i></i>").join("")}</div>
    </div>
    <div class="yh-reel yh-roast hidden" role="status">
      <div class="yh-reel-title" data-y="roastTitle">Hold it in the flame</div>
      <div class="yh-done" data-y="roastBar"><span class="yh-done-gold" style="left:${pct(ROAST.golden)};width:${pct(ROAST.goldenEnd - ROAST.golden)}"></span><span class="yh-needle" data-y="roastNeedle"></span></div>
      <div class="yh-tip"><kbd>Enter</kbd><i class="hint-mouse" aria-hidden="true"></i> hold to roast, lift it clear when the fire flares, let go at golden brown</div>
    </div>
    <div class="yh-skip hidden" role="status">
      <div class="yh-reel yh-skip-aim" data-y="skipAim">
        <div class="yh-reel-title">Skip a stone</div>
        <div class="yh-arc"><span class="yh-sweet" style="left:${pct(0.5 - SKIP.sweet)};width:${pct(SKIP.sweet * 2)}"></span><span class="yh-needle" data-y="skipNeedle"></span></div>
        <div class="yh-tip"><kbd>Enter</kbd><i class="hint-mouse" aria-hidden="true"></i> throw at the middle, then tap each time the stone touches the water</div>
      </div>
      <div class="yh-skip-count hidden" data-y="skipCount"><b data-y="skipNum">0</b><i data-y="skipWord">skips</i></div>
    </div>
    <div class="yh-card hidden" data-y="card"></div>
    <div class="yh-toast" data-y="toast" aria-live="polite"></div>`;
  document.getElementById("stage")!.appendChild(root);
  const q = (k: string): HTMLElement => root.querySelector(`[data-y="${k}"]`) as HTMLElement;
  return {
    root,
    reel: root.querySelector(".yh-reel") as HTMLElement,
    needle: q("needle"),
    bar: q("bar"),
    prog: q("prog"),
    reelTitle: q("reelTitle"),
    run: root.querySelector(".yh-run") as HTMLElement,
    runClock: q("runClock"),
    runSub: q("runSub"),
    runPips: q("runPips"),
    roast: root.querySelector(".yh-roast") as HTMLElement,
    roastTitle: q("roastTitle"),
    roastBar: q("roastBar"),
    roastNeedle: q("roastNeedle"),
    skip: root.querySelector(".yh-skip") as HTMLElement,
    skipAim: q("skipAim"),
    skipNeedle: q("skipNeedle"),
    skipCount: q("skipCount"),
    skipNum: q("skipNum"),
    skipWord: q("skipWord"),
    card: q("card"),
    toast: q("toast"),
  };
}
function toast(text: string, ms = 2600): void {
  if (!hud) return;
  hud.toast.textContent = text;
  hud.toast.classList.remove("show");
  void hud.toast.offsetWidth;
  hud.toast.classList.add("show");
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => hud?.toast.classList.remove("show"), ms);
}
/** Restart a CSS animation on an element by re-adding its class. */
function kick(el: HTMLElement | undefined, cls: string): void {
  if (!el) return;
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}

export function timeName(tod: number): string {
  const t = ((tod % 1) + 1) % 1;
  if (t >= 0.955 || t < 0.06) return "Sunrise";
  if (t < 0.18) return "Morning";
  if (t < 0.33) return "Midday";
  if (t < 0.465) return "Golden hour";
  if (t < 0.545) return "Sunset";
  if (t < 0.63) return "Dusk";
  if (t < 0.9) return "Night";
  return "Before dawn";
}

/** Show the result card (a catch, a note, a score) for a few seconds. */
function card(html: string, seconds: number, kind = ""): void {
  if (!hud) return;
  hud.card.innerHTML = html;
  hud.card.className = "yh-card hidden" + (kind ? " " + kind : "");
  void hud.card.offsetWidth;
  hud.card.classList.remove("hidden");
  hud.card.classList.add("show");
  st.cardT = seconds;
}
const stars = (n: number): string => "★".repeat(n) + "☆".repeat(3 - n);
function showCard(fish: Fish, grams: number, isNew: boolean, best: boolean): void {
  const rate = fish.rarity === 0 ? "junk" : stars(fish.rarity);
  card(
    `<div class="yh-card-art"><img src="${asset(`assets/yard/ui/fish/${fish.key}.png`)}" alt=""></div>
    <div class="yh-card-body">
      <div class="yh-card-top"><span class="yh-card-name">${fish.name}</span>${isNew ? '<span class="yh-new">New</span>' : ""}</div>
      <div class="yh-card-meta"><span class="yh-stars r${fish.rarity}">${rate}</span><span>${formatWeight(grams)}${best ? " · personal best" : ""}</span></div>
      <div class="yh-card-blurb">${fish.blurb}</div>
    </div>`,
    4.2,
  );
}
function noteCard(note: Note, tag: string, art: string): void {
  card(
    `<div class="yh-card-art yh-art-plain"><img src="${asset(`assets/yard/ui/${art}.png`)}" alt=""></div>
    <div class="yh-card-body">
      <div class="yh-card-top"><span class="yh-card-name">${note.from}</span>${tag ? `<span class="yh-new yh-tag">${tag}</span>` : ""}</div>
      <div class="yh-card-blurb yh-note">${note.text}</div>
    </div>`,
    7.5,
    "yh-card-note",
  );
}
/** A result with a big figure on the left: a time, a count, a grade. */
function scoreCard(figure: string, unit: string, name: string, meta: string, line: string, tag: string, tone: string): void {
  card(
    `<div class="yh-card-art yh-figure ${tone}"><b>${figure}</b><i>${unit}</i></div>
    <div class="yh-card-body">
      <div class="yh-card-top"><span class="yh-card-name">${name}</span>${tag ? `<span class="yh-new">${tag}</span>` : ""}</div>
      <div class="yh-card-meta">${meta}</div>
      <div class="yh-card-blurb">${line}</div>
    </div>`,
    5,
  );
}
function hideCard(): void {
  if (!hud || hud.card.classList.contains("hidden")) return;
  hud.card.classList.remove("show");
  hud.card.classList.add("hidden");
  st.cardT = 0;
}

// ---------- entering and leaving ----------
const SOUNDS = [
  "yard-wisp-0", "yard-wisp-1", "yard-wisp-2", "yard-cast", "yard-plop-0", "yard-plop-1", "yard-bite", "yard-reel", "yard-catch", "yard-lost", "yard-sundial", "yard-creak", "yard-snap",
  "yard-paddle-0", "yard-paddle-1", "yard-paddle-2", "yard-thunk-0", "yard-thunk-1", "yard-bump", "yard-clink", "yard-cork", "yard-paper", "yard-bell-0", "yard-bell-1",
  "yard-crackle-0", "yard-crackle-1", "yard-crackle-2", "yard-flare", "yard-sizzle", "yard-flame", "yard-match", "yard-skip-0", "yard-skip-1", "yard-skip-2", "yard-plunk", "yard-throw", "yard-scuff-0", "yard-scuff-1",
  "yard-wade-0", "yard-wade-1", "yard-wade-2", "yard-swim-0", "yard-swim-1", "yard-swim-2", "yard-splash-0", "yard-splash-1", "yard-dive",
];
export function enter(player: Player): void {
  if (!hud) hud = buildHud();
  hud.root.classList.remove("hidden");
  player.x = L.SPAWN.x * TILE;
  player.y = L.SPAWN.z * TILE;
  player.dir = "down";
  player.moving = false;
  st.arrive = 0;
  st.fishing = null;
  st.events.length = 0;
  st.body = makeBody(L.SPAWN.x, L.SPAWN.z);
  st.walk = st.body.walk;
  st.walk.heading = 0;
  st.feet = null;
  st.wet = 0;
  st.stance = "stand";
  st.hop = null;
  st.doorArmed = false;
  st.boat = makeBoat(L.MOORING.x, L.MOORING.z, L.MOORING.heading);
  st.aboard = false;
  st.landing = null;
  st.adrift = 0;
  st.isle = -1;
  st.lastX = L.SPAWN.x;
  st.lastZ = L.SPAWN.z;
  st.course = makeCourse();
  st.roast = null;
  st.skip = null;
  st.shake = 0;
  st.swing = 0;
  st.freeze = 0;
  hidePanels();
  P.flag("yardVisited");
  SFX.preload(SOUNDS);
}
function hidePanels(): void {
  hud?.reel.classList.add("hidden");
  hud?.run.classList.add("hidden");
  hud?.roast.classList.add("hidden");
  hud?.skip.classList.add("hidden");
}
export function leave(): void {
  hud?.root.classList.add("hidden");
  hidePanels();
  hideCard();
  st.fishing = null;
  st.roast = null;
  st.skip = null;
  st.hop = null;
  cancelCourse(st.course);
  stopWalk();
}

// ---------- per-frame ----------
export interface Input {
  /** Screen-space stick: x right, y down, each -1..1. */
  vx: number;
  vy: number;
  mag: number;
  /** Sprint (Shift, or the stick pushed past its rim). */
  sprint?: boolean;
  /** Action button held. */
  hold: boolean;
  /** Camera yaw (radians), so "up" walks away from the camera. */
  yaw: number;
  /** No walking (a panel or dialogue is open). */
  frozen: boolean;
  /** The flat 2D view is showing: the camera is fixed, so there is no turning it. */
  flat?: boolean;
}

/** Which way a sprite facing `heading` looks on screen, for a camera at `yaw`. */
function dirFor(heading: number, yaw: number): Dir {
  const hx = Math.sin(heading), hz = Math.cos(heading), c = Math.cos(yaw), s = Math.sin(yaw);
  const sx = hx * c - hz * s, sy = hx * s + hz * c;
  return Math.abs(sx) > Math.abs(sy) ? (sx < 0 ? "left" : "right") : sy < 0 ? "up" : "down";
}
function walkSpeed(player: Player): number {
  return (player.speed * SPEED * 60) / TILE;
}
/** A short arc to (x1, z1), feet ending at height y1. `wet` is how wet the body is on arrival (see YardFrame.wet). */
function startHop(player: Player, x1: number, z1: number, y1: number, peak: number, dur: number, done: () => void, wet = 0): void {
  const x0 = player.x / TILE, z0 = player.y / TILE;
  st.hop = { t: 0, dur, x0, z0, y0: st.feet ?? L.groundAt(x0, z0), x1, z1, y1, peak, w0: st.wet, w1: wet, done };
  st.walk.vx = st.walk.vz = 0;
  if (Math.hypot(x1 - x0, z1 - z0) > 0.2) st.walk.heading = Math.atan2(x1 - x0, z1 - z0);
}
/** Back on your own feet (or afloat) at (x, z) after a hop: the body picks up from there. */
function land(player: Player, x: number, z: number): void {
  player.x = x * TILE;
  player.y = z * TILE;
  placeBody(st.body, x, z);
  st.feet = st.body.footY;
  st.wet = wetness(st.body, x, z);
  st.stance = st.body.swimming ? "swim" : "stand";
}
function dust(x: number, z: number, size: number): void {
  st.events.push({ type: "dust", x, z, size });
}
function splash(x: number, z: number, size: number): void {
  st.events.push({ type: "splash", x, z, size });
}
function ripple(x: number, z: number, size: number): void {
  st.events.push({ type: "ripple", x, z, size });
}
/** The canoe's hull as something a wader or a swimmer goes round. */
function hullSolid(): L.Solid {
  return hullOf(st.boat, HULL);
}
const HULL: L.Solid = { ax: 0, az: 0, bx: 0, bz: 0, r: 0.5 };
const HULLS: L.Solid[] = [HULL];

export function step(player: Player, input: Input, dt: number, host?: YardHost): void {
  const wasArriving = st.arrive < 1;
  st.arrive = Math.min(1, st.arrive + dt / 2.2);
  if (wasArriving && st.arrive >= 1 && !st.tipSprint) {
    st.tipSprint = true;
    toast(isTouch() ? "Push the stick out to sprint." : "Shift to sprint.", 3200);
  }
  // clock: drifts on its own, winds fast when the sundial has been turned
  if (st.todGoal != null) {
    const left = (st.todGoal - st.tod + 1) % 1;
    const adv = Math.min(left, dt * 0.24);
    st.tod = (st.tod + adv) % 1;
    if (left - adv < 0.0005) st.todGoal = null;
  } else st.tod = (st.tod + dt / DAY_SECONDS) % 1;
  if (st.cardT > 0) {
    st.cardT -= dt;
    if (st.cardT <= 0) hideCard();
  }
  st.shake = Math.max(0, st.shake - dt * 1.5);
  // hit-stop: the mini-games hold for a few frames on a big moment
  let sim = dt;
  if (st.freeze > 0) {
    st.freeze -= dt;
    sim = 0;
  }

  // skipping stones: the camera comes round to watch from the side (most of the way, from whichever side is nearer)
  let swingTo = 0;
  if (st.skip && !CALM) {
    const side = Math.atan2(st.skip.dz, -st.skip.dx);
    const a = turnTo(input.yaw, side), b = turnTo(input.yaw, side + Math.PI);
    swingTo = (Math.abs(a) <= Math.abs(b) ? a : b) * 0.72;
  }
  st.swing += (swingTo - st.swing) * (1 - Math.exp(-dt * 2.6));
  if (Math.abs(st.swing) < 0.0005 && !swingTo) st.swing = 0;
  const camYaw = input.yaw + st.swing;

  let stick = input.mag > 0.06 && !input.frozen;
  const len = Math.hypot(input.vx, input.vy) || 1;
  const c = Math.cos(camYaw), s = Math.sin(camYaw);
  let wx = stick ? (c * input.vx + s * input.vy) / len : 0, wz = stick ? (-s * input.vx + c * input.vy) / len : 0, mag = input.mag;
  // a walk ordered with a click: the stick takes over from it at once; left alone, it pushes in the stick's place
  let sent = false;
  if (stick || input.frozen) stopWalk();
  else if (ordered()) {
    const p = orderPush(player, dt, host);
    if (p && p.mag > 0.06) {
      stick = sent = true;
      wx = p.vx;
      wz = p.vy;
      mag = p.mag;
    }
  }
  const fishing = st.fishing;
  if (fishing && stick && (fishing.phase === "wait" || fishing.phase === "bite")) {
    st.fishing = null; // moved off: reel in and forget it
    hud?.reel.classList.add("hidden");
  }

  player.moving = false;
  if (st.hop) stepHop(player, dt);
  else if (st.roast) stepRoasting(player, st.roast, input.hold && !input.frozen, stick && mag > 0.5, sim);
  else if (st.skip) stepSkipping(player, st.skip, stick && mag > 0.5, sim);
  else if (st.aboard) stepAboard(player, st.fishing ? null : stick ? { wx, wz, mag } : null, dt);
  // (a walk ordered with a click runs the long middle of its way by itself: there is no key under a mouse to hold for it)
  else if (!st.fishing) stepOnFoot(player, { wx, wz, mag: stick ? mag : 0, sprint: !!input.sprint || (sent && order.walk.runs(here(player))), pastDoor: sent && !order.door }, dt, host);
  else st.walk.vx = st.walk.vz = 0;

  if (!st.aboard) stepEmptyCanoe(player, dt);
  const act = actionFor(player);
  st.outMark = L.wayOutMark(st.outMark, act?.kind === "land" || act?.kind === "climb" ? act.at : null, st.aboard ? st.boat : { x: player.x / TILE, z: player.y / TILE, vx: 0, vz: 0 });
  player.dir = dirFor(st.walk.heading, camYaw);

  // wisps: walk into one to collect it
  const px = player.x / TILE, pz = player.y / TILE;
  if (!st.aboard)
    L.WISPS.forEach((w, i) => {
      if (st.wisps[i] || Math.hypot(w.x - px, w.z - pz) > L.WISP_REACH) return;
      st.wisps[i] = true;
      P.findWisp(i);
      const n = st.wisps.filter(Boolean).length;
      st.events.push({ type: "wisp", index: i });
      // each one rings a little higher than the last
      SFX.play(["yard-wisp-0", "yard-wisp-1", "yard-wisp-2"][n % 3], { volume: 0.5, rate: 0.82 + n * 0.045, jitter: 0.02 });
      if (n === L.WISPS.length) toast("All twelve wisps. The island hums a little.");
      else toast(`Wisp ${n} of ${L.WISPS.length}`);
    });
  // bottles: paddle over one to scoop it up, or swim out to it
  if (st.aboard) collectBottles(st.boat.x, st.boat.z, L.BOTTLE_REACH);
  else if (st.body.swimming && !st.hop) collectBottles(px, pz, L.BOTTLE_REACH * 0.8);

  if (st.fishing) stepReel(st.fishing, input.hold, dt);
  st.pressed = false;
  st.lastX = player.x / TILE;
  st.lastZ = player.y / TILE;
}

// ---------- a walk ordered with a click ----------
// The mouse sends the player to a point of the island or up to something on it (game.ts finds what is under the
// pointer). On foot or afloat he follows a route (route.ts); in the canoe he paddles straight for the point.

/** Something out here that a click can use: one of the spots, or the canoe while nobody is in it. */
export interface Thing {
  kind: "spot" | "canoe";
  x: number;
  z: number;
  /** How high over the ground its "use me" marker floats, and how wide it is to the pointer, to each side (tiles). */
  y: number;
  r: number;
  spot?: L.Spot;
}
const SPOT_THINGS: Thing[] = ALL_SPOTS.filter((spot) => !spot.bare).map((spot) => ({ kind: "spot", x: spot.x, z: spot.z, y: spot.markerY, r: 1, spot }));
const CANOE: Thing = { kind: "canoe", x: 0, z: 0, y: 1.9, r: 1.7 };
const WITH_CANOE: Thing[] = [...SPOT_THINGS, CANOE];
/** The canoe is there: within this of the point paddled for (tiles), or making no way for this long (seconds). */
const PADDLE_NEAR = 1.5;
const PADDLE_STUCK = 1.5;
const order = {
  walk: new IslandWalk(),
  /** What the walk leads up to, and whether he uses it there or only stands by it. */
  thing: null as Thing | null,
  use: true,
  /** In the canoe: the point paddled for, the seconds it may still take and how long the canoe has made no way. */
  paddle: null as Place | null,
  left: 0,
  slow: 0,
  /** Set ashore from the canoe on the way: where the walk goes on to, once he stands. */
  ashore: null as Place | null,
  /** The click was on the doorstep: this walk goes in by the house door, as a push at it with the keys does. */
  door: false,
  push: { vx: 0, vy: 0, mag: 0 } as Push,
};
/** This is what the action button would do with `thing`. */
const uses = (act: Action | null, thing: Thing): boolean => (thing.kind === "canoe" ? act?.kind === "board" : act?.kind === "spot" && act.spot === thing.spot);
/** He can use `thing` from where he stands. */
export const inReachOf = (player: Player, thing: Thing): boolean => uses(actionFor(player), thing);
const here = (player: Player): Place => ({ x: player.x / TILE, z: player.y / TILE });
const dry = (p: Place): boolean => L.onDock(p.x, p.z) || L.heightAt(p.x, p.z) > 0.05;

/** What a click can use right now, each where it is. */
export function things(): Thing[] {
  if (st.aboard) return SPOT_THINGS;
  CANOE.x = st.boat.x;
  CANOE.z = st.boat.z;
  return WITH_CANOE;
}
/** Walk, swim or paddle to (x, z). Returns where he will end up, for the ring on the ground: null if he cannot set off. */
export function walkTo(player: Player, x: number, z: number): Place | null {
  return orderTo(player, x, z, null) ? walkEnd() : null;
}
/** Go up to `thing`: to use it, or (`use` false) only to stand by it. */
export function walkUp(player: Player, thing: Thing, use = true): void {
  if (orderTo(player, thing.x, thing.z, thing)) order.use = use;
}
function orderTo(player: Player, x: number, z: number, thing: Thing | null): boolean {
  stopWalk();
  if (st.hop) return false;
  if (st.aboard) {
    order.paddle = { x, z };
    order.left = 5 + Math.hypot(x - st.boat.x, z - st.boat.z) / 1.5;
    order.slow = 0;
  } else {
    hullSolid();
    if (!order.walk.go(HULLS, here(player), x, z)) return false;
  }
  order.thing = thing;
  order.door = !thing && Math.abs(x - L.DOOR.x) < 1 && Math.abs(z - L.DOOR.z) < 1.3;
  return true;
}
export function stopWalk(): void {
  order.walk.cancel();
  order.thing = order.paddle = order.ashore = null;
  order.door = false;
}
function ordered(): boolean {
  return order.walk.on || !!order.paddle || !!order.ashore;
}
/** Where the walk on order ends, for the ring on the ground (null: none, or a walk up to something). */
export function walkEnd(): Place | null {
  return order.thing ? null : (order.paddle ?? order.ashore ?? order.walk.end);
}
/** A game out here has the action button to itself: a line in the water, a marshmallow in the fire, a stone to skip. */
export function busy(): boolean {
  return !!(st.fishing || st.roast || st.skip);
}
/** This frame's push for the walk on order (east and south of the world), or null: it is over, or the island has him. */
function orderPush(player: Player, dt: number, host?: YardHost): Push | null {
  const o = order, out = o.push;
  if (o.ashore && !st.hop && !st.aboard) {
    // out of the canoe: the rest of the way is on foot
    const to = o.ashore;
    o.ashore = null;
    hullSolid();
    if (!o.walk.go(HULLS, here(player), to.x, to.z)) {
      stopWalk();
      return null;
    }
  }
  const act = actionFor(player);
  // in reach of what he was sent to: use it, if that is what he came for
  if (o.thing && uses(act, o.thing)) {
    const use = o.use;
    stopWalk();
    if (use && host) interact(player, host);
    return null;
  }
  if (st.aboard) {
    const to = o.paddle, b = st.boat;
    if (!to) return null;
    // sent to dry land: out where the canoe comes in, and on from there
    if (act?.kind === "land" && host && dry(to)) {
      o.ashore = to;
      o.paddle = null;
      interact(player, host);
      return null;
    }
    const dx = to.x - b.x, dz = to.z - b.z, d = Math.hypot(dx, dz);
    o.slow = boatSpeed(b) < 0.4 ? o.slow + dt : 0;
    if (d < PADDLE_NEAR || (o.left -= dt) <= 0 || o.slow > PADDLE_STUCK) {
      stopWalk();
      return null;
    }
    out.vx = dx / d;
    out.vy = dz / d;
    // (a canoe glides a long way: the last strokes are left out, and the way it has on brings it to the point)
    out.mag = d > boatSpeed(b) / BOAT.dragAlong ? 1 : 0;
    return out;
  }
  if (!o.walk.on) return null;
  // sent onto the dock from the water: its boards are climbed, not walked onto
  const goal = o.walk.goal;
  if (act?.kind === "climb" && host && goal && o.walk.leaning && L.onDock(goal.x, goal.z)) interact(player, host);
  hullSolid();
  if (!o.walk.step(HULLS, here(player), walkSpeed(player), dt, !!st.hop, out)) {
    stopWalk();
    return null;
  }
  return out;
}

// ---------- on foot and in the water ----------
const WADE_SFX = ["yard-wade-0", "yard-wade-1", "yard-wade-2"], STROKE_SFX = ["yard-swim-0", "yard-swim-1", "yard-swim-2"], SCUFF_SFX = ["yard-scuff-0", "yard-scuff-1"];
let strokeSide = 1;
/** The first time afloat counts. (It gets no tip: the sprint the island's first one taught swims harder too.) */
function firstSwim(): void {
  P.flag("swam");
}
function stepOnFoot(player: Player, input: { wx: number; wz: number; mag: number; sprint: boolean; pastDoor?: boolean }, dt: number, host?: YardHost): void {
  const pos = { x: player.x / TILE, z: player.y / TILE };
  const base = walkSpeed(player);
  const b = st.body;
  // (put somewhere new from outside the rules, by a dev hook say: the body picks up from there, afloat or on its feet, instead of swimming across land)
  if (Math.hypot(pos.x - st.lastX, pos.z - st.lastZ) > 1.5) placeBody(b, pos.x, pos.z);
  hullSolid();
  const cue = stepBody(b, pos, input, dt, base, HULLS);
  player.x = pos.x * TILE;
  player.y = pos.z * TILE;
  st.feet = b.footY;
  st.wet = wetness(b, pos.x, pos.z);
  st.stance = b.swimming ? "swim" : "stand";
  const sp = speedOf(st.walk);
  // (afloat there are no footfalls: the stroke carries the body, and `gait` says so)
  player.moving = !b.swimming && sp > base * 0.12;
  // (walking off puts a card away; a note fished out of the lake stays up while you swim on, as it does in the canoe)
  if (player.moving) hideCard();
  else if (b.swimming && sp > base * 0.25) hideCardIfOld();
  // run faster, step faster: the walk cycle (and the footfalls game.ts plays off it) speeds up with you
  if (player.moving && sp > base) player.animT += dt * (sp / base - 1) * 0.85;
  const hx = Math.sin(st.walk.heading), hz = Math.cos(st.walk.heading);
  if (cue.walk && b.wet) {
    // running through the shallows throws water about instead of dust
    // (a running footfall is already heard as the wade slosh below: only the dash and skid add one)
    splash(pos.x + hx * 0.25, pos.z + hz * 0.25, cue.walk === "footfall" ? 0.36 : 0.5);
    if (cue.walk !== "footfall") SFX.play(WADE_SFX, { volume: 0.26, rate: 1.12, jitter: 0.12 });
  } else if (cue.walk === "dash") {
    dust(pos.x, pos.z, 1);
    SFX.play(SCUFF_SFX, { volume: 0.22, jitter: 0.12 });
  } else if (cue.walk === "skid") {
    dust(pos.x, pos.z, 1.2);
    SFX.play(SCUFF_SFX, { volume: 0.3, rate: 0.85, jitter: 0.1 });
  } else if (cue.walk === "footfall") dust(pos.x, pos.z, 0.5);

  // ---- the lake ----
  if (cue.shore === 1) {
    // feet into the water: a bigger splash the faster you came
    const run = Math.min(1, sp / (base * 1.4));
    splash(pos.x + hx * 0.2, pos.z + hz * 0.2, 0.36 + run * 0.5);
    SFX.play(WADE_SFX, { volume: 0.22 + run * 0.14, rate: 1.05, jitter: 0.1 });
  } else if (cue.shore === -1) ripple(pos.x - hx * 0.25, pos.z - hz * 0.25, 0.9);
  if (cue.wade > 0) {
    ripple(pos.x + hx * 0.1, pos.z + hz * 0.1, 0.65 + Math.min(0.5, cue.wade) * 1.5);
    SFX.play(WADE_SFX, { volume: 0.13 + Math.min(0.14, cue.wade * 0.4), rate: 1.16 - Math.min(0.26, cue.wade * 0.6), jitter: 0.14 });
  }
  if (cue.float === 1) {
    // off the bottom: the lake takes your weight
    splash(pos.x, pos.z, 0.85);
    SFX.play(["yard-splash-0", "yard-splash-1"], { volume: 0.3, jitter: 0.08 });
    firstSwim();
  } else if (cue.float === -1) {
    // feet on the bottom again: water runs off as you stand up out of it
    ripple(pos.x, pos.z, 1.3);
    ripple(pos.x, pos.z, 2.1);
    splash(pos.x, pos.z, 0.4);
    SFX.play(WADE_SFX, { volume: 0.28, rate: 0.86, jitter: 0.08 });
  }
  if (cue.stroke > 0) {
    // one arm and then the other: each goes in ahead of the head, out to its own side (the right is -x when heading +z)
    strokeSide = -strokeSide;
    st.events.push({ type: "stroke", x: pos.x + hx * 0.5 - hz * strokeSide * 0.3, z: pos.z + hz * 0.5 + hx * strokeSide * 0.3, dx: hx, dz: hz, power: cue.stroke, side: strokeSide });
    SFX.play(STROKE_SFX, { volume: 0.15 + cue.stroke * 0.13, rate: 0.9 + cue.stroke * 0.2, jitter: 0.1, pan: -strokeSide * 0.14 });
  }
  if (cue.wake) st.events.push({ type: "wake", x: pos.x - hx * 0.32, z: pos.z - hz * 0.32, dx: hx, dz: hz, size: 0.55 + 0.45 * paceOfBody(b, base) });
  if (cue.ring) ripple(pos.x, pos.z, 1.2);
  if (cue.strayed) toast("Nothing past here but more lake. The current agrees, firmly.", 4000);
  // walked up the beach of an islet: that counts as landing on it
  const isle = b.wet ? -1 : L.isletAt(pos.x, pos.z);
  if (isle >= 0 && isle !== st.isle && host) arriveOn(isle, host);
  if (isle >= 0 || L.heightAt(pos.x, pos.z) < -SWIM.in) st.isle = isle;

  // ---- hops: off the dock, over the fence, out of a tight spot ----
  if (cue.hop) {
    const t = cue.hop;
    if (t.kind === "dive") diveOff(player, t.x, t.z);
    else
      startHop(
        player,
        t.x,
        t.z,
        L.heightAt(t.x, t.z) < -SWIM.in ? 0 : L.groundAt(t.x, t.z),
        t.kind === "vault" ? 0.6 : 0.45,
        0.34,
        () => {
          land(player, t.x, t.z);
          if (st.body.wet) splash(t.x, t.z, 0.5);
          else {
            dust(t.x, t.z, 0.9);
            SFX.play(SCUFF_SFX, { volume: 0.26 });
          }
        },
        restWet(t.x, t.z),
      );
    return;
  }

  // the front door: walk into it and you are inside
  const D = L.DOOR;
  // (armed once you are clear of it and not already pushing at it, so arriving with the stick held does not walk you straight back in)
  const pushing = input.mag > 0.3 && input.wz < -0.35;
  if (pos.z > D.z + 1.1 && !pushing) st.doorArmed = true;
  // (a click on the wall beside it ends its walk here, at the nearest ground: that one stays outside)
  if (st.doorArmed && host && pushing && !input.pastDoor && Math.abs(pos.x - D.x) < 0.7 && pos.z < D.z + 0.62) {
    st.doorArmed = false;
    host.goInside();
  }
}

function stepHop(player: Player, dt: number): void {
  const h = st.hop!;
  h.t += dt;
  const q = Math.min(1, h.t / h.dur);
  const e = q * q * (3 - 2 * q);
  player.x = (h.x0 + (h.x1 - h.x0) * e) * TILE;
  player.y = (h.z0 + (h.z1 - h.z0) * e) * TILE;
  st.feet = h.y0 + (h.y1 - h.y0) * e + Math.sin(q * Math.PI) * h.peak;
  // (out of the water at one end, into it at the other, clear of it in between)
  st.wet = (h.w0 + (h.w1 - h.w0) * e) * (1 - Math.sin(q * Math.PI));
  if (q >= 1) {
    st.hop = null;
    h.done();
  }
}

/** Off the edge of the dock: into the lake with a splash, or down onto the wet sand near the beach. */
function diveOff(player: Player, x: number, z: number): void {
  const deep = L.heightAt(x, z) < -SWIM.in, depth = depthAt(x, z);
  SFX.play(["yard-thunk-0", "yard-thunk-1"], { volume: 0.2, rate: 1.3 });
  startHop(
    player,
    x,
    z,
    deep ? 0 : L.groundAt(x, z),
    deep ? 0.5 : 0.28,
    deep ? 0.42 : 0.3,
    () => {
      land(player, x, z);
      if (deep) {
        splash(x, z, 1.5);
        ripple(x, z, 3.6);
        st.shake = Math.min(1, st.shake + 0.16);
        SFX.play("yard-dive", { volume: 0.42 });
        firstSwim();
      } else if (depth > 0.03) {
        splash(x, z, 0.5 + depth * 1.4);
        SFX.play(["yard-splash-0", "yard-splash-1"], { volume: 0.2 + depth * 0.3, rate: 1.15 });
      } else {
        dust(x, z, 0.8);
        SFX.play(SCUFF_SFX, { volume: 0.26 });
      }
    },
    restWet(x, z),
  );
}
/** Out of the water and up onto the dock's boards. */
function climbOut(player: Player, at: { x: number; z: number }): void {
  const px = player.x / TILE, pz = player.y / TILE;
  ripple(px, pz, 1.5);
  splash(px, pz, 0.5);
  SFX.play(WADE_SFX, { volume: 0.3, rate: 0.84, jitter: 0.08 });
  st.stance = "stand";
  startHop(player, at.x, at.z, L.DOCK.y, 0.42, 0.44, () => {
    land(player, at.x, at.z);
    SFX.play(["yard-thunk-0", "yard-thunk-1"], { volume: 0.26, rate: 1.1 });
  });
}

// ---------- the canoe ----------
/** Distance (tiles) from a point to the canoe's keel line. */
function hullDist(x: number, z: number): number {
  return keelDist(st.boat, x, z);
}
function board(player: Player): void {
  const b = st.boat;
  b.vx = b.vz = b.spin = 0;
  if (st.body.wet) {
    // hauling out of the lake: it lets go of you with a slosh
    const px = player.x / TILE, pz = player.y / TILE;
    ripple(px, pz, 1.5);
    if (st.body.swimming) splash(px, pz, 0.5);
    SFX.play(WADE_SFX, { volume: 0.3, rate: 0.84, jitter: 0.08 });
  }
  st.stance = "stand";
  startHop(player, b.x, b.z, SEAT_Y, st.body.swimming ? 0.7 : 0.85, 0.46, () => {
    st.aboard = true;
    st.stance = "row";
    st.feet = null;
    st.wet = 0;
    st.walk.heading = b.heading;
    st.walk.vx = st.walk.vz = 0;
    st.events.push({ type: "rock", power: 1 }, { type: "splash", x: b.x, z: b.z, size: 0.7 });
    SFX.play(["yard-thunk-0", "yard-thunk-1"], { volume: 0.42 });
    P.flag("boated");
    if (!st.tipBoat) {
      st.tipBoat = true;
      toast(isTouch() ? "Point the stick where you want to go." : "Point where you want to go.", 3600);
    }
  });
}
function goAshore(player: Player, at: { x: number; z: number }, host: YardHost): void {
  const b = st.boat;
  if (st.course.phase !== "idle") {
    if (st.course.phase === "run") toast("Run called off.");
    cancelCourse(st.course);
    hud?.run.classList.add("hidden");
  }
  st.aboard = false;
  st.stance = "stand";
  st.feet = SEAT_Y;
  st.landing = null;
  b.vx *= 0.3;
  b.vz *= 0.3;
  st.events.push({ type: "rock", power: 0.8 });
  SFX.play(["yard-thunk-0", "yard-thunk-1"], { volume: 0.3, rate: 1.15 });
  startHop(player, at.x, at.z, L.groundAt(at.x, at.z), 0.85, 0.46, () => {
    land(player, at.x, at.z);
    dust(at.x, at.z, 0.8);
    SFX.play(["yard-scuff-0", "yard-scuff-1"], { volume: 0.26 });
    const isle = L.isletAt(at.x, at.z);
    if (isle >= 0 && isle !== st.isle) arriveOn(isle, host);
    st.isle = isle;
  });
}
function arriveOn(isle: number, host: YardHost): void {
  st.isle = isle;
  host.announce(L.ISLETS[isle].name);
  P.flag(`islet_${isle}`);
}

function stepAboard(player: Player, input: { wx: number; wz: number; mag: number } | null, dt: number): void {
  const b = st.boat;
  const cues = stepBoat(b, input, dt, LAKE_ENV);
  player.x = b.x * TILE;
  player.y = b.z * TILE;
  st.walk.heading = st.fishing ? st.walk.heading : b.heading;
  // (with a line out the paddle is shipped: just sitting)
  st.stance = st.fishing ? "sit" : "row";
  st.feet = null;
  // (paddled away from an islet: stepping ashore on it again is another arrival)
  if (L.isletAt(b.x, b.z) < 0) st.isle = -1;
  const fx = Math.sin(b.heading), fz = Math.cos(b.heading);
  if (cues.catch) {
    // the blade goes in ahead of the paddler, out to one side (the boat's right is -x when it points +z)
    const sx = -fz * cues.catch * 0.95, sz = fx * cues.catch * 0.95;
    st.events.push({ type: "paddle", x: b.x + fx * 0.5 + sx, z: b.z + fz * 0.5 + sz, side: cues.catch });
    SFX.play(["yard-paddle-0", "yard-paddle-1", "yard-paddle-2"], { volume: 0.3 + b.effort * 0.14, rate: 0.94 + b.effort * 0.1, jitter: 0.08, pan: -cues.catch * 0.25 });
    hideCardIfOld();
  }
  if (cues.bump > 0) {
    st.events.push({ type: "bump", x: b.x + fx * L.HULL, z: b.z + fz * L.HULL, power: cues.bump });
    st.shake = Math.min(1, st.shake + 0.22 + cues.bump * 0.3);
    SFX.play("yard-bump", { volume: 0.26 + cues.bump * 0.3, rate: 1.05 - cues.bump * 0.15 });
  }
  if (cues.strayed) toast("The chart ends here. The current brings you round.", 3200);
  knock(b, cues.knock, cues.knockPower);

  // where could you get out? (only worth asking near a shore or the dock: shallows under the hull, or just off either end or either side)
  const nearDock = Math.abs(b.x - 28) < 4.5 && b.z > L.DOCK.z0 - 2 && b.z < L.DOCK.z1 + 3;
  const shallow = (ahead: number, aside: number): boolean => L.heightAt(b.x + fx * ahead - fz * aside, b.z + fz * ahead + fx * aside) > -0.45;
  const nearShore = nearDock || L.heightAt(b.x, b.z) > -0.85 || shallow(2.2, 0) || shallow(-2.2, 0) || shallow(0, 2.2) || shallow(0, -2.2);
  // (somewhere dry that the hull itself is not lying across)
  hullSolid();
  st.landing = nearShore ? L.landingNear(b.x, b.z, 2.7, clearOfHull) : null;

  stepRun(dt, !!input && input.mag > 0.1);
}
const clearOfHull = (x: number, z: number): boolean => axisDist(HULL, x, z) > HULL.r + L.BODY + 0.04;

/** Bottles within `reach` of (x, z) are scooped out of the lake: by the canoe going over them, or by a swimmer. */
function collectBottles(x: number, z: number, reach: number): void {
  L.BOTTLES.forEach((bt, i) => {
    if (st.bottles[i] || Math.hypot(bt.x - x, bt.z - z) > reach) return;
    st.bottles[i] = true;
    P.findBottle(i);
    const n = st.bottles.filter(Boolean).length;
    // (no splash: its drops and sparkles flew up across a swimmer's head; the view rings the water where it was)
    st.events.push({ type: "bottle", index: i });
    SFX.play("yard-clink", { volume: 0.42 });
    SFX.play("yard-cork", { volume: 0.4, delay: 0.32 });
    SFX.play("yard-paper", { volume: 0.3, delay: 0.62 });
    toast(n === L.BOTTLES.length ? "The last bottle. The lake is out of post." : `Bottle ${n} of ${L.BOTTLES.length}`, 3200);
    setTimeout(() => noteCard({ from: "A note from " + BOTTLE_NOTES[i].from, text: BOTTLE_NOTES[i].text }, "", "bottle"), 620);
  });
}
/** A note or score stays up while you paddle, but a catch card clears as soon as you move on. */
function hideCardIfOld(): void {
  if (st.cardT > 0 && hud && !hud.card.classList.contains("yh-card-note") && st.cardT < 3.2) hideCard();
}

/** The hull against a buoy: it rocks away from the canoe every step it is touched; a soft knock as it first meets it. */
function knock(b: Boat, index: number, power: number): void {
  if (index >= 0) {
    const at = L.BUOYS[index], dx = at.x - b.x, dz = at.z - b.z, dl = Math.hypot(dx, dz) || 1;
    st.events.push({ type: "knock", index, dx: dx / dl, dz: dz / dl, power: knockedBy === index ? 0 : power });
    if (knockedBy !== index && power > 0.05) SFX.play(["yard-thunk-0", "yard-thunk-1"], { volume: 0.12 + power * 0.16, rate: 1.3 - power * 0.15, jitter: 0.06 });
  }
  knockedBy = index;
}

/** Nobody in it: the canoe coasts to a stop, and finds its way home if left far behind. */
function stepEmptyCanoe(player: Player, dt: number): void {
  const b = st.boat;
  const cues = stepBoat(b, null, dt, LAKE_ENV);
  knock(b, cues.knock, cues.knockPower);
  const far = Math.hypot(player.x / TILE - b.x, player.y / TILE - b.z) > 30;
  const home = Math.hypot(b.x - L.MOORING.x, b.z - L.MOORING.z) < 0.5;
  st.adrift = far && !home && !st.hop ? st.adrift + dt : 0;
  if (st.adrift > 1.5) {
    st.boat = makeBoat(L.MOORING.x, L.MOORING.z, L.MOORING.heading);
    st.adrift = 0;
    toast("The canoe has drifted back to its mooring by the dock.", 3600);
  }
}

// ---------- the buoy run ----------
function showRun(): void {
  if (!hud) return;
  const cs = st.course, n = L.BUOYS.length;
  hud.run.classList.remove("hidden");
  hud.runClock.textContent = formatTime(cs.t);
  const done = cs.splits.length;
  hud.runSub.textContent = cs.phase === "armed" ? "Ready. The clock starts with your first stroke" : cs.next === 0 ? "Back to the flag" : `Buoy ${cs.next} of ${n - 1}`;
  hud.runPips.querySelectorAll("i").forEach((el, i) => el.classList.toggle("on", i < done));
}
function stepRun(dt: number, paddling: boolean): void {
  const cs = st.course, b = st.boat;
  if (cs.phase === "idle" || cs.phase === "done") return;
  const cue = stepCourse(cs, dt, b.x, b.z, paddling, L.BUOYS, L.BUOY_REACH);
  if (hud && cs.phase === "run") hud.runClock.textContent = formatTime(cs.t);
  if (!cue) return;
  if (cue.type === "go") {
    SFX.play("yard-bell-0", { volume: 0.4, rate: 1.12, jitter: 0.01 });
    st.events.push({ type: "buoy", index: 0, finish: false });
    showRun();
  } else if (cue.type === "buoy") {
    st.events.push({ type: "buoy", index: cue.index, finish: false });
    // each buoy rings a step higher than the last
    SFX.play(["yard-bell-0", "yard-bell-1"][cue.index % 2], { volume: 0.4, rate: 0.9 + cue.index * 0.035, jitter: 0.01 });
    showRun();
    kick(hud?.run, "ping");
  } else if (cue.type === "finish") {
    st.events.push({ type: "buoy", index: 0, finish: true });
    SFX.play("yard-bell-1", { volume: 0.46, rate: 1.2, jitter: 0.01 });
    SFX.play("yard-bell-0", { volume: 0.4, rate: 1.5, jitter: 0.01, delay: 0.16 });
    const ms = Math.round(cue.time * 1000), prev = P.num("buoyBestMs");
    const best = !prev || ms < prev;
    if (best) P.record("buoyBestMs", ms);
    const medal = medalFor(cue.time);
    const word = medal ? medal[0].toUpperCase() + medal.slice(1) : "No medal";
    const next = medal === "gold" ? "" : ` · ${medal === "silver" ? "gold" : medal === "bronze" ? "silver" : "bronze"} at ${formatTime(medal === "silver" ? MEDALS.gold : medal === "bronze" ? MEDALS.silver : MEDALS.bronze)}`;
    const line = medal === "gold" ? "The buoys barely saw you. Drod wants a rematch on water." : medal === "silver" ? "Quick. A little wide round the far buoys." : medal === "bronze" ? "A clean lap. The lake clapped, politely." : "You finished. The buoys enjoyed the company.";
    showRun();
    setTimeout(() => {
      hud?.run.classList.add("hidden");
      scoreCard(formatTime(cue.time), "buoy run", word, (prev ? "best " + formatTime(Math.min(prev, ms) / 1000) : "your first time on the board") + next, line, best && prev ? "New best" : "", "tone-" + (medal ?? "none"));
      if (st.course.phase === "done") cancelCourse(st.course);
    }, 700);
  } else if (cue.type === "timeout") {
    hud?.run.classList.add("hidden");
    toast("The run timed out. The flag will wait.");
  }
}

// ---------- marshmallows ----------
function sitToRoast(player: Player): void {
  st.roastBack = { x: player.x / TILE, z: player.y / TILE };
  const seat = L.ROAST;
  st.stance = "sit";
  startHop(player, seat.x, seat.z, L.heightAt(seat.x, seat.z) + LOG_Y, 0.5, 0.36, () => {
    st.roast = startRoast(Math.random);
    st.walk.heading = Math.atan2(L.FIRE.x - seat.x, L.FIRE.z - seat.z);
    if (hud) {
      hud.roastTitle.textContent = "Hold it in the flame";
      hud.roast.classList.remove("hidden", "warn", "golden");
      hud.roastNeedle.style.left = "0%";
    }
  });
}
function standUp(player: Player): void {
  st.roast = null;
  hud?.roast.classList.add("hidden");
  st.stance = "stand";
  // back to where you were standing (or, failing that, the nearest clear ground)
  const back = roomAt(st.roastBack.x, st.roastBack.z, HULLS, L.BODY + 0.03) ? st.roastBack : (wayOut(L.ROAST.x, L.ROAST.z, HULLS) ?? L.settle(L.ROAST.x, L.ROAST.z));
  startHop(player, back.x, back.z, L.groundAt(back.x, back.z), 0.4, 0.32, () => land(player, back.x, back.z), restWet(back.x, back.z));
}
function stepRoasting(player: Player, r: Roast, hold: boolean, leaving: boolean, dt: number): void {
  st.stance = "sit";
  if (r.phase === "result") {
    r.t += dt;
    // sit with it a moment, then up; pressing again goes straight to another one
    if (r.t > 2.4 || leaving) standUp(player);
    else if (st.pressed && r.t > 0.5) {
      st.roast = startRoast(Math.random);
      hideCard();
      if (hud) hud.roastTitle.textContent = "Hold it in the flame";
      hud?.roast.classList.remove("hidden", "warn", "golden");
    }
    return;
  }
  if (leaving && !r.burning) {
    standUp(player);
    return;
  }
  const cue = stepRoast(r, dt, hold, Math.random);
  if (hud) {
    hud.roastNeedle.style.left = (Math.min(1, r.heat) * 100).toFixed(1) + "%";
    hud.roast.classList.toggle("warn", flareLevel(r) > 0);
    hud.roast.classList.toggle("golden", r.heat >= ROAST.golden && r.heat < ROAST.goldenEnd);
    hud.roastTitle.textContent = r.burning ? "It caught!" : flareLevel(r) > 0 ? "The fire is flaring. Lift it clear!" : r.heat >= ROAST.goldenEnd ? "Getting dark..." : r.heat >= ROAST.golden ? "Golden. Let go!" : "Hold it in the flame";
  }
  if (cue === "warn") SFX.play(["yard-crackle-0", "yard-crackle-1", "yard-crackle-2"], { volume: 0.4 });
  else if (cue === "flare") {
    st.events.push({ type: "flare" });
    SFX.play("yard-flare", { volume: 0.34 });
  } else if (cue === "sizzle") SFX.play("yard-sizzle", { volume: 0.26 });
  else if (cue === "ignite") {
    st.shake = Math.min(1, st.shake + 0.5);
    st.freeze = 0.07;
    SFX.play("yard-flame", { volume: 0.4 });
  } else if (cue === "done") {
    const g = GRADES[r.grade!];
    const golden = r.grade === "golden" || r.grade === "perfect";
    P.inc("mallowsRoasted");
    if (golden) P.inc("mallowsGolden");
    if (r.grade === "burnt") P.flag("mallowBurnt");
    P.recordRoast(r.grade!);
    st.events.push({ type: "mallow", stars: g.stars, burnt: r.grade === "burnt" });
    if (golden) SFX.play("yard-sizzle", { volume: 0.3, rate: 1.2 });
    else if (r.grade === "burnt") SFX.play("yard-sizzle", { volume: 0.4, rate: 0.75 });
    hud?.roast.classList.add("hidden");
    const total = P.num("mallowsRoasted"), gold = P.num("mallowsGolden");
    scoreCard(g.stars ? stars(g.stars) : "✕", g.name.toLowerCase(), g.name, `${total} roasted · ${gold} golden`, g.line, r.grade === "perfect" ? "Perfect" : "", "tone-mallow tone-" + r.grade);
  }
}

// ---------- skipping stones ----------
function startSkipping(player: Player): void {
  const S = L.SKIP;
  // a step over to the mark first, if you are not standing on it
  if (Math.hypot(player.x / TILE - S.x, player.y / TILE - S.z) > 0.12) {
    startHop(player, S.x, S.z, L.groundAt(S.x, S.z), 0.16, 0.24, () => {
      land(player, S.x, S.z);
      startSkipping(player);
    });
    return;
  }
  st.walk.vx = st.walk.vz = 0;
  st.walk.heading = Math.atan2(S.dx, S.dz);
  st.stance = "throw";
  st.skip = startSkip(S.x, S.z, S.dx, S.dz);
  hideCard();
  if (hud) {
    hud.skip.classList.remove("hidden");
    hud.skipAim.classList.remove("hidden");
    hud.skipCount.classList.add("hidden");
    hud.skipNum.textContent = "0";
  }
}
function endSkipping(): void {
  st.skip = null;
  st.stance = "stand";
  hud?.skip.classList.add("hidden");
}
function stepSkipping(_player: Player, k: Skip, leaving: boolean, dt: number): void {
  st.stance = "throw";
  if (k.phase === "aim" && leaving) {
    endSkipping();
    return;
  }
  if (k.phase === "result") {
    k.t += dt;
    // another stone on a press; otherwise wander off whenever
    if (st.pressed && k.t > 0.6) startSkipping(_player);
    else if (leaving || k.t > 6) endSkipping();
    return;
  }
  const cue = stepSkip(k, dt, st.pressed);
  if (hud && k.phase === "aim") hud.skipNeedle.style.left = (k.needle * 100).toFixed(1) + "%";
  if (!cue) return;
  if (cue.type === "throw") {
    SFX.play("yard-throw", { volume: 0.34, rate: 0.95 + k.power * 0.2 });
    if (hud) {
      hud.skipAim.classList.add("hidden");
      hud.skipCount.classList.remove("hidden");
      hud.skipWord.textContent = cue.sweet ? "clean throw" : "skips";
    }
  } else if (cue.type === "skip") {
    const perfect = cue.timing === "perfect";
    st.events.push({ type: "skip", x: cue.x, z: cue.z, n: cue.n, perfect });
    // every skip lands a little higher in pitch, like a run of notes
    SFX.play(["yard-skip-0", "yard-skip-1", "yard-skip-2"][cue.n % 3], { volume: perfect ? 0.46 : 0.36, rate: 0.9 + Math.min(14, cue.n) * 0.045, jitter: 0.03 });
    if (perfect) st.freeze = 0.035;
    if (hud) {
      hud.skipNum.textContent = String(cue.n);
      hud.skipWord.textContent = cue.timing === "perfect" ? "perfect" : cue.timing === "good" ? "good" : cue.n === 1 ? "skip" : "skips";
      hud.skipCount.classList.toggle("perfect", perfect);
      kick(hud.skipCount, "pop");
    }
  } else if (cue.type === "plunk") {
    st.events.push({ type: "skip", x: cue.x, z: cue.z, n: 0, perfect: false });
    SFX.play("yard-plunk", { volume: 0.44 });
  } else if (cue.type === "done") {
    const prev = P.num("skipBest");
    P.record("skipBest", k.skips);
    hud?.skip.classList.add("hidden");
    const best = k.skips > prev && prev > 0;
    scoreCard(String(k.skips), k.skips === 1 ? "skip" : "skips", k.skips === 1 ? "One skip" : k.skips + " skips", `${k.dist.toFixed(1)} m out · best ${Math.max(prev, k.skips)}`, skipLine(k.skips), best ? "New best" : "", "tone-skip");
  }
}

function stepReel(f: Fishing, hold: boolean, dt: number): void {
  const cue = stepFishing(f, dt, hold, st.pressed, st.tod, Math.random);
  if (cue === "plop") {
    SFX.play(["yard-plop-0", "yard-plop-1"], { volume: 0.5 });
    st.events.push({ type: "splash", x: f.bobber.x, z: f.bobber.z, size: 0.6 });
  } else if (cue === "bite") {
    SFX.play("yard-bite", { volume: 0.6 });
    st.events.push({ type: "splash", x: f.bobber.x, z: f.bobber.z, size: 0.8 });
  } else if (cue === "missed") toast("Too slow. It took the bait and left.");
  else if (cue === "hooked") {
    SFX.play("yard-plop-1", { volume: 0.55, rate: 0.8 });
    st.events.push({ type: "splash", x: f.bobber.x, z: f.bobber.z, size: 1.1 });
    if (hud) {
      hud.reelTitle.textContent = f.fish!.rarity >= 3 ? "Something big is on the line" : "Something is on the line";
      hud.reel.classList.remove("hidden");
    }
  } else if (cue === "dart") {
    SFX.play("yard-plop-0", { volume: 0.4, rate: 1.25 });
    st.events.push({ type: "splash", x: f.bobber.x, z: f.bobber.z, size: 0.7 });
    kick(hud?.reel, "dart");
  } else if (cue === "snap" || cue === "slipped") {
    SFX.play(cue === "snap" ? "yard-snap" : "yard-lost", { volume: 0.5 });
    toast(cue === "snap" ? "The line snapped. Ease off sooner next time." : "It slipped the hook.");
    hud?.reel.classList.add("hidden");
  } else if (cue === "landed") {
    const fish = f.fish!;
    SFX.play("yard-catch", { volume: 0.6 });
    st.events.push({ type: "splash", x: f.bobber.x, z: f.bobber.z, size: 1.4 });
    hud?.reel.classList.add("hidden");
    const isNew = !P.hasFlag(`fish_${fish.key}`);
    const best = f.grams > P.num("fishBestGrams") && P.num("fishCaught") > 0;
    P.catchFish(fish.key, f.grams);
    if (timeBand(st.tod) === 2) P.flag("fishedAtNight");
    setTimeout(() => {
      showCard(fish, f.grams, isNew, best);
      // a new kind: the count shows for a moment
      const kinds = P.flagCount("fish_");
      if (isNew) toast(kinds === FISH.length ? "Every kind in the lake. The fish would like a word." : `${kinds} of ${FISH.length} kinds caught`, 3400);
    }, 650);
  } else if (cue === "done") st.fishing = null;

  if (f.phase === "reel" && hud) {
    hud.needle.style.left = (f.tension * 100).toFixed(1) + "%";
    hud.prog.style.width = (Math.max(0, Math.min(1, f.progress)) * 100).toFixed(1) + "%";
    hud.bar.classList.toggle("hot", f.tension > SWEET.hi);
    hud.bar.classList.toggle("sweet", f.tension >= SWEET.lo && f.tension <= SWEET.hi);
    if (hold) {
      st.reelTick -= dt;
      if (st.reelTick <= 0) {
        st.reelTick = 0.085;
        SFX.play("yard-reel", { volume: 0.16, rate: 0.9 + f.tension * 0.7, jitter: 0.05 });
      }
    }
  }
}

// ---------- using things ----------
function nearSpot(player: Player): L.Spot | null {
  const px = player.x / TILE, pz = player.y / TILE;
  let best: L.Spot | null = null, bestD = 99;
  for (const s of ALL_SPOTS) {
    const d = Math.hypot(s.x - px, s.z - pz);
    if (d < s.reach && d < bestD) {
      best = s;
      bestD = d;
    }
  }
  return best;
}

/** What the action button would do right now. */
type Action =
  | { kind: "spot"; spot: L.Spot }
  | { kind: "board" }
  | { kind: "climb"; at: { x: number; z: number } }
  | { kind: "arm" }
  | { kind: "disarm" }
  | { kind: "land"; at: { x: number; z: number } }
  | { kind: "fish"; dx: number; dz: number };

function actionFor(player: Player): Action | null {
  if (st.hop || st.roast || st.skip || st.fishing) return null;
  const px = player.x / TILE, pz = player.y / TILE;
  if (!st.aboard) {
    // from the water: into the canoe, or up onto the dock. Nothing else is in reach of a swimmer.
    if (st.body.swimming) return outOfWater(px, pz, boatSpeed(st.boat) < 1 ? st.boat : null);
    const hull = boatSpeed(st.boat) < 1 ? hullDist(px, pz) : 99;
    let spot = nearSpot(player);
    // (a line is cast from the boards, not from the sand beside them)
    if (spot?.type === "fish" && !L.onDock(px, pz)) spot = null;
    if (hull < BOARD_REACH && (!spot || hull < Math.hypot(spot.x - px, spot.z - pz))) return { kind: "board" };
    return spot ? { kind: "spot", spot } : null;
  }
  const b = st.boat, cs = st.course;
  if (cs.phase === "armed") return { kind: "disarm" };
  if (cs.phase !== "run" && Math.hypot(b.x - L.BUOYS[0].x, b.z - L.BUOYS[0].z) < START_REACH) return { kind: "arm" };
  if (st.landing) return { kind: "land", at: st.landing };
  if (cs.phase === "run" || boatSpeed(b) > 1.4) return null;
  // cast off whichever side has the deeper water
  const rx = -Math.cos(b.heading), rz = Math.sin(b.heading);
  const hr = L.heightAt(b.x + rx * 3.9, b.z + rz * 3.9), hl = L.heightAt(b.x - rx * 3.9, b.z - rz * 3.9);
  if (Math.min(hr, hl) > LINE_DEPTH) return null;
  return hr <= hl ? { kind: "fish", dx: rx, dz: rz } : { kind: "fish", dx: -rx, dz: -rz };
}

const SUNDIAL_STOPS: [number, string][] = [
  [0.25, "High noon"],
  [0.43, "Golden hour"],
  [0.545, "Dusk"],
  [0.76, "Midnight"],
  [0.03, "Sunrise"],
];

/** The action button. */
export function interact(player: Player, host: YardHost): void {
  st.pressed = true;
  if (st.fishing) {
    // waiting with nothing biting: pressing again reels the line back in
    if (st.fishing.phase === "wait" && st.fishing.t > 0.4) st.fishing = null;
    return;
  }
  const act = actionFor(player);
  if (!act) {
    // (a roast or a throw in progress reads st.pressed itself)
    if (st.cardT > 0 && !st.roast && !st.skip) hideCard();
    return;
  }
  if (st.cardT > 0) hideCard();
  st.pressed = false;
  switch (act.kind) {
    case "board":
      board(player);
      return;
    case "climb":
      climbOut(player, act.at);
      return;
    case "land":
      goAshore(player, act.at, host);
      return;
    case "arm":
      arm(st.course);
      showRun();
      SFX.play("yard-bell-1", { volume: 0.3, rate: 0.8, jitter: 0.01 });
      toast("Round the buoys in order, then back to the flag.", 3600);
      return;
    case "disarm":
      cancelCourse(st.course);
      hud?.run.classList.add("hidden");
      return;
    case "fish":
      throwLine(cast(st.boat.x, st.boat.z, Math.random, act.dx, act.dz), Math.atan2(act.dx, act.dz));
      return;
  }
  const spot = act.spot;
  switch (spot.type) {
    case "door":
      host.goInside();
      break;
    case "fish":
      throwLine(cast(player.x / TILE, player.y / TILE, Math.random), 0);
      break;
    case "fire":
    case "roast":
      if (!st.fireLit) {
        st.fireLit = true;
        SFX.play("yard-match", { volume: 0.42 });
        toast("The fire catches.");
      } else if (spot.type === "roast") sitToRoast(player);
      else host.openPanel("experience");
      break;
    case "skip":
      startSkipping(player);
      break;
    case "telescope":
      host.openPanel("projects");
      break;
    case "mailbox":
      host.openPanel("contact");
      break;
    case "shrine":
      host.openPanel("about");
      break;
    case "castaway":
      SFX.play("yard-paper", { volume: 0.3 });
      noteCard(CASTAWAY_SIGN, "", "tent");
      break;
    case "stones":
      SFX.play("yard-creak", { volume: 0.28, rate: 0.7 });
      noteCard(OLD_STONES, "", "stones");
      break;
    case "sundial": {
      // wind forward to the next stop on the dial
      const from = st.todGoal ?? st.tod;
      let pick = SUNDIAL_STOPS[0], bestGap = 9;
      for (const stop of SUNDIAL_STOPS) {
        const gap = (stop[0] - from + 1) % 1;
        if (gap > 0.03 && gap < bestGap) {
          bestGap = gap;
          pick = stop;
        }
      }
      st.todGoal = pick[0];
      st.events.push({ type: "sundial" });
      SFX.play("yard-sundial", { volume: 0.5 });
      host.announce(pick[1]);
      break;
    }
  }
}

// ---------- a line cast with a click ----------
// With a line on offer (on the end of the dock, in the canoe at rest) the left button on the water near him is for the
// line, and it lands where the click was. Water further out is a way to go, as all of it is to the right button.

/** Water this deep takes a line (tiles: the ground under it, against the surface at 0). */
const LINE_DEPTH = -0.3;
/** How near him a line lands, and how far out a click still casts one (tiles). */
const CAST_NEAR = 2.4;
const CAST_FAR = 5;
/** The line is out: he turns `heading` to it and holds still. */
function throwLine(line: Fishing, heading: number): void {
  st.walk.heading = heading;
  if (st.aboard) st.boat.vx = st.boat.vz = 0;
  else st.walk.vx = st.walk.vz = 0;
  st.fishing = line;
  SFX.play("yard-cast", { volume: 0.5 });
}
/** A line is on offer where he is. */
export function casts(player: Player): boolean {
  const act = actionFor(player);
  return act?.kind === "fish" || (act?.kind === "spot" && act.spot.type === "fish");
}
/** Where a line cast at the water at (x, z) lands, or null: none is on offer here, or that is no water in reach of one. */
function castSpot(player: Player, x: number, z: number): Place | null {
  if (!casts(player) || L.onDock(x, z) || L.heightAt(x, z) > LINE_DEPTH) return null;
  const from = st.aboard ? st.boat : here(player);
  const dx = x - from.x, dz = z - from.z, d = Math.hypot(dx, dz);
  if (d > CAST_FAR || d < 1e-3) return null;
  if (d >= CAST_NEAR) return { x, z };
  // at his feet: the same way, a rod's length out
  const out = { x: from.x + (dx / d) * CAST_NEAR, z: from.z + (dz / d) * CAST_NEAR };
  return L.onDock(out.x, out.z) || L.heightAt(out.x, out.z) > LINE_DEPTH ? null : out;
}
/** A click on the water at (x, z) would cast a line from where he is. */
export function castable(player: Player, x: number, z: number): boolean {
  return !!castSpot(player, x, z);
}
/** Cast at the water at (x, z). False: that click is not for a line (it is a way to go). */
export function castAt(player: Player, x: number, z: number): boolean {
  const to = castSpot(player, x, z);
  if (!to) return false;
  const from = st.aboard ? st.boat : here(player);
  stopWalk();
  if (st.cardT > 0) hideCard();
  throwLine(castTo(to.x, to.z, Math.random), Math.atan2(to.x - from.x, to.z - from.z));
  return true;
}

/** Text for the action prompt, or null when there is nothing to do here. */
export function hint(player: Player): string | null {
  const f = st.fishing;
  if (f) {
    if (f.phase === "bite") return "Hook it!";
    if (f.phase === "wait") return f.t > 0.4 ? "Reel in" : null;
    return null;
  }
  if (st.roast) return st.roast.phase === "result" ? (st.roast.t > 0.5 ? "Roast another" : null) : st.roast.burning ? null : "Hold to roast";
  if (st.skip) return st.skip.phase === "aim" ? "Throw" : st.skip.phase === "fly" ? "Tap as it lands" : st.skip.phase === "result" && st.skip.t > 0.6 ? "Skip another" : null;
  const act = actionFor(player);
  if (!act) return null;
  switch (act.kind) {
    case "board":
      return st.body.swimming ? "Climb into the canoe" : "Take the canoe";
    case "climb":
      return "Climb onto the dock";
    case "land":
      return L.onDock(act.at.x, act.at.z) ? "Climb onto the dock" : "Step ashore";
    case "arm":
      return "Start the buoy run" + (P.num("buoyBestMs") ? " (best " + formatTime(P.num("buoyBestMs") / 1000) + ")" : "");
    case "disarm":
      return "Call off the run";
    case "fish":
      return "Cast a line";
  }
  const spot = act.spot;
  if (spot.type === "fire") return st.fireLit ? "Fireside stories" : "Light the fire";
  if (spot.type === "roast") return st.fireLit ? "Roast a marshmallow" : "Light the fire";
  if (spot.type === "sundial") return "Turn the sundial (" + timeName(st.todGoal ?? st.tod).toLowerCase() + ")";
  return spot.hint;
}

/** Where the camera should look while an activity ranges away from the player. */
function cameraHint(player: Player): CameraHint | null {
  const px = player.x / TILE, pz = player.y / TILE;
  if (st.skip) {
    const k = st.skip;
    // one fixed wide view under reduced motion; otherwise follow the stone out
    if (CALM) return { x: px + k.dx * 7, z: pz + k.dz * 7, zoom: 1.5 };
    const out = k.phase === "aim" || k.phase === "throw" ? 3 : Math.min(18, Math.max(3, k.dist * 0.6));
    return { x: px + k.dx * out, z: pz + k.dz * out, zoom: 1 + Math.min(0.75, out / 22) };
  }
  if (st.roast || (st.hop && st.stance === "sit")) return { x: (L.ROAST.x + L.FIRE.x) / 2, z: (L.ROAST.z + L.FIRE.z) / 2, zoom: 0.74 };
  return null;
}

/** Snapshot for the 3D view. One-shot events are handed over once. */
export function frame(player: Player, showMarker: boolean, pointed: Thing | null = null): YardFrame {
  const f = st.fishing;
  const events = st.events.slice();
  st.events.length = 0;
  const b = st.boat, cs = st.course;
  let marker: YardFrame["marker"] = null;
  if (showMarker) {
    const act = actionFor(player);
    if (cs.phase === "run") marker = { x: L.BUOYS[cs.next].x, z: L.BUOYS[cs.next].z, y: cs.next === 0 ? 3.8 : 2.9 };
    else if (act?.kind === "spot") marker = { x: act.spot.x, z: act.spot.z, y: act.spot.markerY };
    else if (act?.kind === "board") marker = { x: b.x, z: b.z, y: 1.9 };
    else if (act?.kind === "arm" || act?.kind === "disarm") marker = { x: L.BUOYS[0].x, z: L.BUOYS[0].z, y: 3.8 };
    else if (act?.kind === "land" || act?.kind === "climb") marker = { ...(st.outMark ?? act.at), y: act.kind === "land" ? 1.2 : 1.7 };
    // (what the mouse points at, or what a click sent him to, has the marker before what he stands next to)
    const thing = pointed ?? order.thing;
    if (thing && cs.phase !== "run") marker = { x: thing.x, z: thing.z, y: thing.y };
  }
  const r = st.roast, k = st.skip;
  const base = walkSpeed(player);
  return {
    tod: st.tod,
    wisps: st.wisps,
    fireLit: st.fireLit,
    fishing: f ? { phase: f.phase, t: f.t, bobber: f.bobber, tension: f.tension, fish: f.fish ? f.fish.key : null } : null,
    events,
    arrive: st.arrive,
    marker,
    heading: st.walk.heading,
    gait: st.aboard || st.hop || st.roast || st.skip ? "idle" : gaitOfBody(st.body, base),
    stance: st.stance,
    pace: st.aboard || st.hop ? 0 : paceOfBody(st.body, base),
    feet: st.feet,
    wet: st.aboard || st.roast ? 0 : st.wet,
    boat: { x: b.x, z: b.z, heading: b.heading, speed: boatSpeed(b), spin: b.spin, stroke: b.stroke, side: b.side, effort: b.effort, aboard: st.aboard },
    bottles: st.bottles,
    buoy: cs.phase === "run" ? cs.next : cs.phase === "armed" ? 0 : -1,
    roast: r ? { heat: r.heat, dip: r.dip, burning: r.burning, flare: flareLevel(r), done: r.phase === "result" } : null,
    skip: k ? { phase: k.phase, t: k.t, stone: k.phase === "fly" || k.phase === "sink" ? { x: k.x, y: k.y, z: k.z } : null, dx: k.dx, dz: k.dz } : null,
    shake: st.shake,
    look: cameraHint(player),
    swing: st.swing,
  };
}

/**
 * What has been found so far, as (found, total) pairs. Read straight from the
 * saved progress, so it is right whether or not the island has been visited
 * this session (the map shows it).
 */
export function tally(): { wisps: [number, number]; bottles: [number, number]; fish: [number, number] } {
  const count = (n: number, has: (i: number) => boolean): number => {
    let c = 0;
    for (let i = 0; i < n; i++) if (has(i)) c++;
    return c;
  };
  return {
    wisps: [count(L.WISPS.length, (i) => P.hasFlag(`wisp_${i}`)), L.WISPS.length],
    bottles: [count(L.BOTTLES.length, (i) => P.hasFlag(`bottle_${i}`)), L.BOTTLES.length],
    fish: [count(FISH.length, (i) => P.hasFlag(`fish_${FISH[i].key}`)), FISH.length],
  };
}

export function isFishing(): boolean {
  return !!st.fishing;
}
/** TRUE while the player is afloat in the lake (swimming, or treading water). */
export function isSwimming(): boolean {
  return !st.aboard && st.body.swimming;
}
/** TRUE while the player's legs are in the lake, wading or swimming (so a step is a slosh, not a footfall). */
export function inWater(): boolean {
  return !st.aboard && !st.hop && !st.roast && (st.body.swimming || st.wet > 0.1);
}
/** TRUE while the player is in the canoe. */
export function isAboard(): boolean {
  return st.aboard;
}
/** Dev / test hook: jump the clock. */
export function setTime(tod: number): void {
  st.tod = ((tod % 1) + 1) % 1;
  st.todGoal = null;
}
/** Dev / test hook: the live state (canoe, course, mini-games). */
export function _state(): State {
  return st;
}
