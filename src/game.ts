/* ============================================================
   GAME — main loop, rendering, input, transitions, interactions.
   ============================================================ */
import { TS } from "./core/constants";
import { asset } from "./asset";
import type { Camera, GameApi, NPC, Pet, Point, ReactionCtx, Room, RoomKey } from "./core/types";
import { FRONT_DOOR, ROOMS } from "./world";
import * as A from "./assets";
import * as S from "./sprites";
import * as EN from "./entities";
import * as MOVE from "./core/move";
import { CONTENT as C } from "./content";
import * as HITBOXES from "./hitboxes";
import * as DIALOGUE from "./dialogue";
import * as HEADER from "./header";
import * as EDITOR from "./editor";
import * as P from "./progress";
import * as CHESS from "./activities/chess";
import * as POOL from "./activities/pool";
import * as MUSIC from "./activities/music";
import * as WORKOUT from "./activities/workout";
import * as PIANO from "./activities/piano";
import * as POKER from "./activities/poker";
import * as GUESTBOOK from "./activities/guestbook";
import * as RACK from "./activities/rack";
import * as SFX from "./sfx";
import { greet, speak, warmVoices } from "./voices";
import { goSound, pickSound, touchSound, warmWorldSounds } from "./world-sfx";
import * as YARD from "./yard";
import { onDock } from "./yard/layout";
import { depthAt } from "./yard/move";
import type { FrameState, View3D } from "./view3d";
import { AutoWalk, REACH } from "./autowalk";
import type { Push } from "./core/path";
import { DRAG_PX, bindMouse } from "./mouse";
import { markerOffset, nearestTarget, sameTarget, targetAt, type Target } from "./targets";
import { MARK, MarkArt, WalkMark } from "./walkmark";

const canvas = document.getElementById("game") as HTMLCanvasElement;
const ctx = canvas.getContext("2d")!;
ctx.imageSmoothingEnabled = false;
const stage = document.getElementById("stage") as HTMLElement;
const veil = document.getElementById("veil") as HTMLElement;
const roomLabel = document.getElementById("roomLabel") as HTMLElement;
const hintEl = document.getElementById("hint") as HTMLElement;
const lookHintEl = document.getElementById("lookHint") as HTMLElement;
const moveHintEl = document.getElementById("moveHint") as HTMLElement;
const canvas3d = document.getElementById("game3d") as HTMLCanvasElement;
const tvTag = document.getElementById("tvTag") as HTMLElement;

const ROOM_IMG: Record<RoomKey, string> = { lounge: "room_lounge", gym: "room_gym", game: "room_game", music: "room_music" };
const TOP_IMG: Record<RoomKey, string> = { lounge: "room_lounge_top", gym: "room_gym_top", game: "room_game_top", music: "room_music_top" };
const PROPS_IMG: Record<RoomKey, string> = { lounge: "room_lounge_props", gym: "room_gym_props", game: "room_game_props", music: "room_music_props" };
const SPK_SCALE = 1.2; // on-screen size of the animated jukebox speaker
// Footsteps follow the ground: floorboards indoors, soft ground on the island, hollow planks on the dock.
const STEP_SFX = {
  floor: ["world-step-0", "world-step-1", "world-step-2", "world-step-3", "world-step-4"],
  ground: ["world-step-ground-0", "world-step-ground-1", "world-step-ground-2", "world-step-ground-3"],
  dock: ["world-step-dock-0", "world-step-dock-1", "world-step-dock-2"],
};
// Lounge TV — the flatscreen on the central media console. Body rect in world px.
const TV_RECT = { x: 517, y: 283, w: 52, h: 25, baseY: 349, plane: 339 }; // plane: where the 3D view stands the screen (TV_PLANE in view3d)
const TV_CHANNELS = [
  { key: "tv_ch0", label: "RYAN NEWS 24" },
  { key: "tv_ch1", label: "GENERAL HOSPITAL" },
  { key: "tv_ch2", label: "ER · AFTER DARK" },
];

let player = EN.makePlayer();
let curRoom: RoomKey = "lounge";
const rooms: Partial<Record<RoomKey, Room>> = {}; // built lazily per room
const keys: Record<string, boolean> = {};
const joy = { x: 0, y: 0, active: false, push: 0 }; // analog touch joystick (-1..1 per axis); push = how far the thumb is past centre, in stick radii (not clamped)
let paused = false, transitioning = false, running = false;
let nearTarget: Target | null = null;
let doorGuard = false; // ignore the current door until stepped off
const walkState = MOVE.newDrive(); // what the player's step remembers between frames (core/move)
let lastTs = 0;
let soundOn = true;
let musicAnimT = 0; // clock for the animated speaker (advances while music is audible)
let tvCh = -1; // lounge TV: -1 = off, else index into TV_CHANNELS
let tvAnimT = 0; // channel playback clock
let tvLabelT = 0; // seconds left to flash the channel name after a switch
let showHitboxes = /[?&]dev=1\b/.test(location.search); // DEV overlay (?dev=1)
let intro: Intro | null = null; // opening cinematic
const consumedReactions = new Set<string>(); // session-memory openers shown this page load
// DO NOT PRESS button — camera shake + press feedback timers (seconds left)
const shake = { t: 0, dur: 0, amp: 0 };
let btnCooldown = 0;
let btnPressT = 0;
let btnImg: HTMLImageElement | null = null; // the button's sprite, fetched when it is first drawn
let worldT = 0; // ambient clock for in-world object animation
// the lounge's front door is an open doorway: daylight always comes in through it (the 3D view's "door" light)
const doorOpen = 1;
let doorHold = false; // just came in through it: ignore it until the player lets go or steps away

// ---------- 2D / 3D view mode ----------
// The game state is the same in both; only the renderer changes. The 3D
// renderer is a lazy chunk (three.js) fetched the first time it is wanted.
type ViewMode = "2d" | "3d";
/** Set once the player has first walked with the touch stick: its "drag to move" plate is not shown again. */
const STICK_KEY = "ryanworld_stick_used";
const REDUCED_MOTION = "matchMedia" in window && matchMedia("(prefers-reduced-motion: reduce)").matches;
/** Every visit opens in 2D. 3D is a switch away, and is not kept for the next visit. */
let mode: ViewMode = "2d";
let view3d: View3D | null = null;
let view3dLoad: Promise<View3D | null> | null = null;
let modeT = 0; // 0 = the 2D picture, 1 = fully in 3D (eased toward the mode)
let modeFreeze = -1; // dev hook: hold the transition at this point
const orbit = { yaw: 0, pitch: 0, drag: false };
/**
 * As 3D comes on the room swings one way, then the other, and settles: how long (s), how far round and how far
 * down (radians). At rest the 3D room is the 2D picture, pixel for pixel, so without this the switch seemed to
 * do nothing.
 */
const SWING = { s: 4, yaw: 0.34, pitch: -0.1 };
let swingT = -1; // seconds into the swing (-1: none)
/** The hint that a drag turns the 3D view comes up each time 3D comes on, for this long (s) or until they have turned it. */
const LOOK_HINT_S = 12;
const LOOK_PX = 40; // a drag this long has turned the view
let lookHintT = 0; // seconds of it left
let lookedPx = 0; // how far they have dragged since 3D came on

// ---------- the island outside the front door ----------
// Both of its modes are drawn by the 3D view: 2D is the same scene as a flat pixel picture.
let outside = false;
/** The island camera's turn and tilt; turned: the player turned it (Q/R or a drag, `dragged` if the last turn was a drag). */
const yardCam = { yaw: 0, pitch: 0, turned: false, dragged: false };
/** A drag that ends within this of a quarter turn (about 10 degrees) settles onto it; further off it stays put. */
const YAW_CATCH = 0.18;
let actHeld = false; // the on-screen action button is being held (reeling)

// ---------- playing with the mouse (mouse.ts) ----------
/** A touch screen: the stick and its button are on screen, and nothing on it speaks of keys or a mouse. */
const TOUCH = "ontouchstart" in window || navigator.maxTouchPoints > 0 || ("matchMedia" in window && matchMedia("(pointer:coarse)").matches);
// (set before the title screen shows, which hides its line about the keys and the mouse by it)
if (TOUCH) document.body.classList.add("touch");
/** Someone or something in a room, or out on the island, that the mouse can be on. */
type Pointed = Target | YARD.Thing;
const inRoom = (p: Pointed | null): p is Target => !!p && "ref" in p;
/** The walk a click ordered in a room (the island keeps its own: yard/index.ts). */
const auto = new AutoWalk<Target>(EN.WALK);
const autoPush: Push = { vx: 0, vy: 0, mag: 0 };
/** The ring on the floor where he was sent: room px in a room, tiles out on the island. It starts to go this close to him. */
const goalMark = new WalkMark(REDUCED_MOTION);
const MARK_GOES = { room: 20, island: 1, canoe: 1.6 };
let markArt: MarkArt | null = null; // its picture, fetched when it is first laid
let markLies = false; // there is a picture of it to draw this frame
let pointed: Pointed | null = null; // what the mouse is on
let mouseHeld = false; // the mouse holds the action button: on the prompt, or anywhere during one of the island's games
/** Set once the visitor has first walked, with the keys or a click: the plate that says how is not shown again. */
const MOVED_KEY = "ryanworld_moved";
let hasMoved = saved(MOVED_KEY) === "1";


interface Intro {
  sx: number;
  sy: number;
  ty: number;
  dur: number;
  t: number;
}
function ensureRoom(k: RoomKey): Room {
  let r = rooms[k];
  if (!r) {
    r = EN.buildRoom(k);
    rooms[k] = r;
    warmVoices([...r.npcs.map((n) => n.key), ...(r.pets || []).map((p) => p.name)]);
  }
  return r;
}

// ---------- scaling ----------
function resize(): void {
  const availW = stage.clientWidth, availH = stage.clientHeight;
  const scale = Math.min(availW / canvas.width, availH / canvas.height);
  canvas.style.width = canvas.width * scale + "px";
  canvas.style.height = canvas.height * scale + "px";
  view3d?.resize();
  worldStale = true;
}
window.addEventListener("resize", resize);

// ---------- input ----------
function bindInput(): void {
  window.addEventListener("keydown", (e) => {
    const tag = (e.target as HTMLElement | null)?.tagName || "";
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (e.target as HTMLElement)?.isContentEditable) return;
    // keys inside an open window are its own: Space presses its buttons and the arrows scroll it
    if ((e.target as Element | null)?.closest?.("#panel")) return;
    const k = e.key.toLowerCase();
    // (these would scroll the page. Space on the prompt is let through: there it is the button's own click)
    if (["arrowup", "arrowdown", "arrowleft", "arrowright"].includes(k) || (k === " " && e.target !== hintEl)) e.preventDefault();
    // (Enter opens windows, and a window takes the focus: the same press must not go on to its Close button)
    if (k === "enter" && e.target === document.body) e.preventDefault();
    if (intro) return; // opening cinematic owns input until it finishes
    if (DIALOGUE.isOpen()) {
      if (k === "enter" || k === " ") DIALOGUE.advance();
      return;
    }
    if (anyOverlayOpen()) return;
    keys[k] = true;
    // (on the prompt itself the key is the button's own click: see below)
    if ((k === "enter" || k === "e" || (outside && k === " ")) && !e.repeat && e.target !== hintEl) interact();
    if (k === "m" && !e.repeat) HEADER.openMap();
  });
  window.addEventListener("keyup", (e) => {
    keys[e.key.toLowerCase()] = false;
  });
  // touch joystick — analog drag-to-move.
  const zone = document.getElementById("joyZone");
  const stick = document.getElementById("joystick");
  const knob = document.getElementById("joyKnob");
  if (zone && stick && knob) {
    const Rr = 52; // max knob travel (px) = full deflection
    let pid: number | null = null, ox = 0, oy = 0;
    // the "drag to move" plate shows until the player first walks with the stick, then never again
    let used = saved(STICK_KEY) === "1";
    if (used) zone.classList.add("used");
    const setKnob = (dx: number, dy: number): void => {
      knob.style.transform = "translate(" + dx + "px," + dy + "px)";
    };
    const update = (cx: number, cy: number): void => {
      let dx = cx - ox, dy = cy - oy;
      const d = Math.hypot(dx, dy);
      if (d > Rr) {
        dx = (dx / d) * Rr;
        dy = (dy / d) * Rr;
      }
      setKnob(dx, dy);
      joy.x = dx / Rr;
      joy.y = dy / Rr;
      joy.push = d / Rr;
      joy.active = true;
      // (a real drag, not a thumb resting on the glass)
      if (!used && d > Rr * 0.35) {
        used = true;
        zone.classList.add("used");
        save(STICK_KEY, "1");
      }
    };
    const startJoy = (e: PointerEvent): void => {
      if (anyOverlayOpen() || paused || transitioning || DIALOGUE.isOpen()) return;
      pid = e.pointerId;
      ox = e.clientX;
      oy = e.clientY;
      const zr = zone.getBoundingClientRect();
      stick.style.left = ox - zr.left + "px";
      stick.style.top = oy - zr.top + "px";
      setKnob(0, 0);
      zone.classList.add("on");
      joy.x = 0;
      joy.y = 0;
      joy.push = 0;
      joy.active = true;
      try {
        zone.setPointerCapture(pid);
      } catch {
        /* not capturable */
      }
      e.preventDefault();
    };
    const moveJoy = (e: PointerEvent): void => {
      if (pid === null || e.pointerId !== pid) return;
      update(e.clientX, e.clientY);
      e.preventDefault();
    };
    const endJoy = (e: PointerEvent): void => {
      if (pid !== null && e.pointerId !== pid) return;
      pid = null;
      zone.classList.remove("on", "sprint");
      setKnob(0, 0);
      joy.x = 0;
      joy.y = 0;
      joy.push = 0;
      joy.active = false;
    };
    zone.addEventListener("pointerdown", startJoy);
    zone.addEventListener("pointermove", moveJoy, { passive: false });
    zone.addEventListener("pointerup", endJoy);
    zone.addEventListener("pointercancel", endJoy);
  }
  const act = document.getElementById("actBtn") as HTMLElement;
  act.addEventListener("touchstart", (e) => {
    e.preventDefault();
    actHeld = true;
    if (DIALOGUE.isOpen()) DIALOGUE.advance();
    else interact();
  });
  const release = (): void => {
    actHeld = false;
  };
  act.addEventListener("touchend", release);
  act.addEventListener("touchcancel", release);
  act.addEventListener("mousedown", () => (actHeld = true));
  window.addEventListener("mouseup", release);
  window.addEventListener("blur", () => {
    actHeld = false;
    for (const k in keys) keys[k] = false;
  });
  const press = (): void => {
    if (DIALOGUE.isOpen()) DIALOGUE.advance();
    else interact();
  };
  act.addEventListener("click", press);
  // (what they do makes the sound of the press)
  act.dataset.sfx = hintEl.dataset.sfx = "none";
  // The prompt is a button for the mouse: a press does what the key on it does, and holding it holds the key
  // (reeling a fish in). A click leaves the keyboard with the world: the prompt takes no focus from it.
  let onPrompt = false;
  hintEl.addEventListener("mousedown", (e) => e.preventDefault());
  hintEl.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    onPrompt = mouseHeld = true;
    hintEl.classList.add("down");
    press();
  });
  window.addEventListener("pointerup", () => {
    if (!onPrompt) return;
    onPrompt = mouseHeld = false;
    hintEl.classList.remove("down");
  });
  // (Enter or Space on it, for a visitor who moves with Tab)
  hintEl.addEventListener("click", (e) => {
    if (e.detail === 0) press();
  });
  if (TOUCH) {
    // no Enter key on a phone: the hint points at the on-screen action button instead
    const hk = document.querySelector("#hint .hint-key");
    if (hk) hk.textContent = "\u25cf";
  }
}
function anyOverlayOpen(): boolean {
  return (
    CHESS.isOpen() ||
    MUSIC.isOpen() ||
    POOL.isOpen() ||
    WORKOUT.isOpen() ||
    PIANO.isOpen() ||
    POKER.isOpen() ||
    GUESTBOOK.isOpen() ||
    RACK.isOpen() ||
    !document.getElementById("panel")!.classList.contains("hidden") ||
    !document.getElementById("mapModal")!.classList.contains("hidden")
  );
}

// ---------- interaction ----------
function findNear(): Target | null {
  return nearestTarget(ensureRoom(curRoom), player.x, player.y, REACH);
}
/** The action key: use what he stands next to. */
function interact(): void {
  if (intro || transitioning || paused) return;
  if (outside) {
    YARD.interact(player, yardHost);
    return;
  }
  const near = findNear();
  if (near) use(near);
}
/** Use this one: talk to them, pet it, open it. (The key uses the nearest; a click, the one clicked.) */
function use(near: Target): void {
  if (near.kind === "obj") touchSound(near.ref.type);
  if (near.kind === "npc") talkTo(near.ref);
  else if (near.kind === "pet") {
    // count only pets that actually start (petStart ignores non-idle pets)
    if (near.ref.state === "idle") {
      P.flag(`pet_${near.ref.name}`);
      P.inc("petsGiven");
      greet(near.ref.name);
    }
    EN.petStart(near.ref);
  }
  else if (near.ref.type === "music") openJukebox();
  else if (near.ref.type === "pool") openPool();
  else if (near.ref.type === "poker") openPoker();
  else if (near.ref.type === "chess") openChess();
  else if (near.ref.type === "piano") openPiano();
  else if (near.ref.type === "guestbook") openGuestbook();
  else if (near.ref.type === "rack") openRack();
  else if (near.ref.type === "mirror") HEADER.openPanel("projects", "powwow");
  else if (near.ref.type === "tv") cycleTV();
  else if (near.ref.type === "redbutton") pressRedButton();
  else if (near.ref.type === "yard") goOutside();
}
// The big red button. It says not to. People press it. Shake, flicker,
// klaxon... and then, very deliberately, nothing. Drod remembers, though.
function pressRedButton(): void {
  if (btnCooldown > 0) return;
  btnCooldown = 3;
  btnPressT = 0.2;
  shake.t = 0;
  shake.dur = 0.9;
  shake.amp = 7;
  veil.classList.remove("flicker");
  void veil.offsetWidth; // restart the animation on repeat presses
  veil.classList.add("flicker");
  veil.addEventListener("animationend", () => veil.classList.remove("flicker"), { once: true });
  MUSIC.klaxon(); // respects the header mute
  P.flag("pressedButton");
  P.inc("buttonPresses");
}

// One-button remote: off -> ch1 -> ch2 -> ch3 -> off.
function cycleTV(): void {
  tvCh = tvCh >= TV_CHANNELS.length - 1 ? -1 : tvCh + 1;
  SFX.play("world-tv", { volume: 0.6 });
  if (tvCh >= 0) {
    tvAnimT = 0;
    tvLabelT = 1.8;
  }
}
function talkTo(npc: NPC): void {
  const data = C.characters[npc.key];
  if (!data) return;
  // face the player
  const dx = player.x - npc.x, dy = player.y - npc.y;
  npc.watchDir = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? "left" : "right") : dy < 0 ? "up" : "down";
  const choices: { label: string; value: string; icon?: string }[] = [];
  const actions: Record<string, () => void> = {};
  const ACT: Record<string, { def: string; icon: string; run: () => void }> = {
    chess: { def: "Play a game", icon: "pawn", run: openChess },
    music: { def: "Tap out a beat", icon: "note", run: openBeatpad },
    workout: { def: "Hit the bag", icon: "glove", run: openWorkout },
    rack: { def: "Re-rack the weights", icon: "plates", run: openRack },
  };
  // pixel icons per header panel (the dialogue strips its old unicode glyphs)
  const PANEL_ICON: Record<string, string> = { about: "folder", experience: "list", projects: "flask", contact: "phone" };
  if (npc.interact && ACT[npc.interact]) {
    choices.push({ label: data.actLabel || ACT[npc.interact].def, value: "act", icon: ACT[npc.interact].icon });
    actions.act = ACT[npc.interact].run;
  }
  if (data.opens) {
    choices.push({ label: data.openLabel || "Show me", value: "open", icon: data.openIcon || PANEL_ICON[data.opens] });
    actions.open = () => HEADER.openPanel(data.opens!, data.openFocus);
  }
  const opts: Parameters<typeof DIALOGUE.start>[0] = { charKey: npc.key, name: data.name, color: data.color, lines: data.lines.slice() };
  // Session memory: the first matching unconsumed reaction replaces the
  // opening line, once per page load. Reactions read progress through ctx
  // only, so content.ts stays import-free (no ESM cycle with music.ts).
  const ctx: ReactionCtx = {
    num: (k) => P.num(k as Parameters<typeof P.num>[0]),
    has: (f) => P.hasFlag(f as Parameters<typeof P.hasFlag>[0]),
    trackName: MUSIC.nowPlaying(),
  };
  const fmt = (l: string): string =>
    l.replace(/\{(\w+)\}/g, (_, k: string) => (k === "track" ? (ctx.trackName ?? "the music") : String(ctx.num(k))));
  const reactions = data.reactions || [];
  for (let i = 0; i < reactions.length; i++) {
    const r = reactions[i], id = npc.key + ":" + i;
    if (consumedReactions.has(id)) continue;
    if (!(r.flag ? ctx.has(r.flag) : r.when ? r.when(ctx) : false)) continue;
    consumedReactions.add(id);
    opts.lines = [...r.lines.map(fmt), ...data.lines.slice(1)];
    break;
  }
  if (choices.length) {
    choices.push({ label: data.noLabel || "Maybe later", value: "no" });
    opts.choices = choices;
    opts.onChoice = (v: string) => {
      const fn = actions[v];
      if (fn) fn();
    };
  }
  DIALOGUE.start(opts);
}

function openChess(): void {
  paused = true;
  CHESS.open({ onClose: () => (paused = false) });
}
function openPool(): void {
  paused = true;
  POOL.open({ onClose: () => (paused = false) });
}
function openJukebox(): void {
  paused = true;
  MUSIC.openJukebox({ onClose: () => (paused = false) });
}
function openBeatpad(): void {
  paused = true;
  MUSIC.openBeatpad({ onClose: () => (paused = false) });
}
function openWorkout(): void {
  paused = true;
  WORKOUT.open({ onClose: () => (paused = false) });
}
function openPiano(): void {
  paused = true;
  PIANO.open({ onClose: () => (paused = false) });
}
function openPoker(): void {
  paused = true;
  POKER.open({ onClose: () => (paused = false) });
}
function openGuestbook(): void {
  paused = true;
  GUESTBOOK.open({ onClose: () => (paused = false) });
}
function openRack(): void {
  paused = true;
  RACK.open({ onClose: () => (paused = false) });
}

function setHitboxes(v: boolean): void {
  if (outside) return; // the editor works on the rooms
  showHitboxes = !!v;
  if (showHitboxes && mode === "3d") setMode("2d"); // the editor draws on the 2D canvas
  EDITOR.setVisible(showHitboxes, curRoom);
}

// ---------- movement + doors ----------
function tryMove(dt: number): void {
  if (paused || transitioning || DIALOGUE.isOpen() || anyOverlayOpen()) {
    player.moving = false;
    auto.cancel();
    return;
  }
  if (EDITOR.isEditing()) {
    player.moving = false;
    auto.cancel();
    return;
  }
  let vx = 0, vy = 0;
  if (keys["w"] || keys["arrowup"]) vy -= 1;
  if (keys["s"] || keys["arrowdown"]) vy += 1;
  if (keys["a"] || keys["arrowleft"]) vx -= 1;
  if (keys["d"] || keys["arrowright"]) vx += 1;
  // analog joystick overrides keys; its magnitude scales speed (deadzone .06)
  let mag = vx || vy ? 1 : 0;
  if (joy.active && (joy.x || joy.y)) {
    vx = joy.x;
    vy = joy.y;
    mag = Math.min(1, Math.hypot(joy.x, joy.y));
  }
  const solids = HITBOXES.solids(curRoom);
  // A walk ordered with a click pushes in the keys' place, through the same step. A key or the stick takes over at once.
  let sentTo: RoomKey | null = null;
  if (mag > 0) {
    auto.cancel();
    setMoved();
  } else if (auto.on) {
    const s = auto.step(solids, player, walkState.stall, player.speed * dt * 60, dt, autoPush);
    if (s.kind === "walk") {
      vx = autoPush.vx;
      vy = autoPush.vy;
      mag = autoPush.mag;
    } else if (s.kind === "use") {
      player.moving = false;
      faceTo(s.what.ref.x, s.what.ref.y);
      use(s.what);
      return;
    } else if (s.kind === "there" && s.door) sentTo = s.door.to as RoomKey;
  }
  // the step itself: stops flush, slides along walls, rounds small corners, never ends inside a solid
  const wants = MOVE.drive(solids, player, vx, vy, mag, dt, walkState, EN.WALK);
  // door check — entrance hitboxes (world px) from the editable layer
  const guard = { on: doorGuard };
  const door = MOVE.doorStep(HITBOXES.doors(curRoom), player.x, player.y, EN.WALK.feet, guard);
  doorGuard = guard.on;
  if (door) enterRoom(door.to as RoomKey, curRoom);
  // (sent through the door he is standing in, the one he just came in by: it would wait for him to step off it first)
  else if (sentTo) enterRoom(sentTo, curRoom);
  // the front door: walk down into the doorway and you are out
  if (curRoom === "lounge") {
    const atDoor = MOVE.inDoorway(FRONT_DOOR, player.x, player.y, EN.WALK.feet);
    const pushing = wants && vy > 0.3; // what the keys ask for: at the doorway's end the walk itself has stopped
    if (!atDoor || !pushing) doorHold = false;
    else if (!doorHold) goOutside();
  }
}
/** Turn the player toward a point of the room. */
function faceTo(x: number, y: number): void {
  const dx = x - player.x, dy = y - player.y;
  player.dir = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? "left" : "right") : dy < 0 ? "up" : "down";
}

// ---------- the mouse: a click sends him walking ----------
function setMoved(): void {
  if (hasMoved) return;
  hasMoved = true;
  save(MOVED_KEY, "1");
}
/** No walk is on order any more, in the room or on the island, and the ring is off the floor. */
function stopOrder(): void {
  auto.cancel();
  YARD.stopWalk();
  goalMark.clear();
}
/** A point of the page as the room's floor has it (room px), in the view that shows. Null where the 3D view shows no floor. */
function floorAt(cx: number, cy: number): Point | null {
  if (view3d && modeT > 0) {
    const box = stage.getBoundingClientRect();
    return view3d.pick(cx - box.left, cy - box.top);
  }
  return screenToWorld(cx, cy);
}
/**
 * Where a point of the world is on the page, in the view that shows: in a room (x, y) in room px and `h` px above
 * the floor, out on the island (x, z) in tiles and `h` tiles above the ground. Null while the island has no picture.
 */
function pagePoint(x: number, y: number, h = 0): Point | null {
  const sb = stage.getBoundingClientRect();
  if (outside || (view3d && modeT > 0)) {
    const q = outside ? view3d?.projectYard(x, y, h) : view3d?.project(x, y, h);
    return q ? { x: sb.left + q.x, y: sb.top + q.y } : null;
  }
  const cb = canvas.getBoundingClientRect(), k = cb.width / canvas.width, q = worldToScreen(x, y - h);
  return { x: cb.left + q.x * k, y: cb.top + q.y * k };
}
/** Who or what is under a point of the page: in a room by their box in the picture (targets.ts), on the island by where they stand in it. */
function thingAt(cx: number, cy: number): Pointed | null {
  if (!outside) return targetAt(ensureRoom(curRoom), (x, y, h) => pagePoint(x, y, h)!, cx, cy);
  let best: YARD.Thing | null = null, bestD = Infinity;
  for (const t of YARD.things()) {
    const foot = pagePoint(t.x, t.z), top = pagePoint(t.x, t.z, t.y * 0.8), side = pagePoint(t.x + 1, t.z);
    if (!foot || !top || !side) return null;
    // (as wide as the thing is, and from the ground under it up to its marker; never too small to hit)
    const half = Math.max(16, t.r * Math.hypot(side.x - foot.x, side.y - foot.y));
    if (Math.abs(cx - foot.x) > half || cy < Math.min(top.y, foot.y - 24) - 6 || cy > foot.y + 12) continue;
    const d = Math.hypot(cx - foot.x, cy - (foot.y + top.y) / 2);
    if (d < bestD) {
      bestD = d;
      best = t;
    }
  }
  return best;
}
/** The island's ground under a point of the page (tiles). */
function islandAt(cx: number, cy: number): { x: number; z: number } | null {
  const sb = stage.getBoundingClientRect();
  return view3d?.pickYard(cx - sb.left, cy - sb.top) ?? null;
}
/** The water under a point of the page takes a line from where he stands. `go`: cast it there. */
function castAt(cx: number, cy: number, go: boolean): boolean {
  // (the ground is looked for under the pointer only while a line is on offer)
  if (!outside || !YARD.casts(player)) return false;
  const at = islandAt(cx, cy);
  if (!at || !(go ? YARD.castAt(player, at.x, at.z) : YARD.castable(player, at.x, at.z))) return false;
  if (go) goalMark.lift();
  return true;
}
/** Send him to the ground under a point of the page. `fresh`: a new order, not one being dragged along. */
function sendTo(cx: number, cy: number, fresh: boolean): void {
  if (outside) {
    const at = islandAt(cx, cy);
    const end = at ? YARD.walkTo(player, at.x, at.z) : null;
    if (!end) return;
    // (on the island's own grain: a texel is a sixteenth of a tile)
    if (Math.hypot(end.x - player.x / TS, end.z - player.y / TS) > (YARD.isAboard() ? MARK_GOES.canoe : MARK_GOES.island)) goalMark.put(Math.round(end.x * 16) / 16, Math.round(end.z * 16) / 16, fresh);
    if (fresh) goSound(YARD.isAboard() || depthAt(end.x, end.z) > 0 ? "water" : onDock(end.x, end.z) ? "floor" : "ground");
    setMoved();
    return;
  }
  const p = floorAt(cx, cy);
  if (!p || !auto.goTo(HITBOXES.solids(curRoom), HITBOXES.doors(curRoom), player, p.x, p.y)) return;
  if (fresh) goSound("floor");
  const end = auto.spot;
  // (round his feet, on the art's own pixels: an art pixel is 2 room px)
  if (end && Math.hypot(end.x - player.x, end.y - player.y) > MARK_GOES.room) goalMark.put(Math.round(end.x / 2) * 2, Math.round((end.y - EN.WALK.feet.h / 2) / 2) * 2, fresh);
  setMoved();
}
/** The sound of a click on someone or something. What he can reach already is used at once, and makes its own. */
function orderSound(t: Pointed, use: boolean): void {
  if (!use) goSound(outside ? (YARD.isAboard() ? "water" : "ground") : "floor");
  else if (!inRoom(t)) {
    if (!YARD.inReachOf(player, t)) pickSound();
  } else if (t.kind === "npc") speak(t.ref.key);
  else if (t.kind === "pet") speak(t.ref.name);
  else if (Math.hypot(t.x - player.x, t.y - player.y) > REACH) pickSound();
}
/** Send him up to someone or something: to use it, or (`use` false) only to stand by it. */
function sendToUse(t: Pointed, use: boolean): void {
  goalMark.lift();
  orderSound(t, use);
  if (inRoom(t)) auto.goUse(HITBOXES.solids(curRoom), player, { what: t, at: () => ({ x: t.ref.x, y: t.ref.y }), stand: !use });
  else YARD.walkUp(player, t, use);
  setMoved();
}
/** The ring goes as he comes up to it, or when the walk is off. */
function stepMark(dt: number): void {
  if (goalMark.laid) {
    const end = outside ? YARD.walkEnd() : auto.spot;
    const gone = outside
      ? Math.hypot(goalMark.x - player.x / TS, goalMark.y - player.y / TS) < (YARD.isAboard() ? MARK_GOES.canoe : MARK_GOES.island)
      : Math.hypot(goalMark.x - player.x, goalMark.y - player.y) < MARK_GOES.room;
    if (!end || gone) goalMark.lift();
  }
  goalMark.tick(dt);
  const f = goalMark.frame;
  markLies = false;
  if (f < 0) return;
  markArt ??= new MarkArt(MARK.src);
  // (in a room it lies on the floor only, not across the foot of the furniture; the island's ground has none)
  const solids = outside ? null : HITBOXES.solids(curRoom);
  markLies = markArt.paint(f, goalMark.x, goalMark.y, solids ? (x, y) => solids.some((s) => x > s.x && x < s.x + s.w && y > s.y && y < s.y + s.h) : undefined);
}
/** Who has the "use me" marker in a room: what the mouse is on, else what a click sent him to, else what he stands next to. */
function marked(): Target | null {
  return (inRoom(pointed) ? pointed : null) ?? auto.aim ?? nearTarget;
}
const mouse = bindMouse<Pointed>(stage, {
  shut: () => !running || !!intro || paused || transitioning || anyOverlayOpen() || showHitboxes,
  talking: () => DIALOGUE.isOpen(),
  advance: () => DIALOGUE.advance(),
  holds: () => outside && YARD.busy(),
  press: () => interact(),
  hold: (on) => (mouseHeld = on),
  thingAt,
  same: (a, b) => (inRoom(a) || inRoom(b) ? inRoom(a) && inRoom(b) && sameTarget(a, b) : a === b),
  point: (t) => (pointed = t),
  use: sendToUse,
  useGround: castAt,
  walk: sendTo,
  turning: () => orbit.drag,
});

// ---------- transitions ----------
function placeAtSpawn(roomKey: RoomKey, fromRoom?: RoomKey): void {
  // just inside the door back to where he came from, else the room's spawn; never inside a solid
  const sp = EN.arrival(roomKey, fromRoom);
  if (sp) {
    player.x = sp.x;
    player.y = sp.y;
    player.dir = sp.face || "down";
  } else {
    const h = ROOMS[roomKey].home || [15, 9];
    player.x = h[0] * TS + 16;
    player.y = h[1] * TS + TS - 2;
    player.dir = "down";
  }
  player.moving = false;
}
function enterRoom(to: RoomKey, fromRoom?: RoomKey): void {
  if (transitioning) return;
  if (intro) {
    intro = null;
    player.moving = false;
  } // never let the opening cinematic follow you into another room
  transitioning = true;
  paused = true;
  SFX.play(["world-door-0", "world-door-1"], { volume: 0.4 });
  veil.classList.add("show");
  setTimeout(() => {
    curRoom = to;
    stopOrder();
    P.flag(`room_${to}`);
    ensureRoom(to);
    placeAtSpawn(to, fromRoom);
    doorGuard = true;
    showRoomLabel();
    EDITOR.setRoom(to);
    veil.classList.remove("show"); // phase IN
    setTimeout(() => {
      transitioning = false;
      paused = false;
    }, 440);
  }, 440);
}
function travelTo(to: RoomKey): void {
  if (outside) {
    goInside(to);
    return;
  }
  if (to === curRoom) return;
  enterRoom(to);
}

let roomLabelTimer: ReturnType<typeof setTimeout> | null = null;
function showLabel(text: string): void {
  roomLabel.querySelector(".rl-inner")!.textContent = text;
  roomLabel.classList.add("show");
  if (roomLabelTimer) clearTimeout(roomLabelTimer);
  roomLabelTimer = setTimeout(() => roomLabel.classList.remove("show"), 2200);
}
function showRoomLabel(): void {
  showLabel(ROOMS[curRoom].label);
}

// ---------- the island ----------
const yardHost: YARD.YardHost = {
  openPanel: (k) => HEADER.openPanel(k),
  announce: showLabel,
  goInside: () => goInside("lounge"),
};
/** Out through the lounge's front door to the island, in whichever mode you are in (both need WebGL 2 out there). */
function goOutside(): void {
  if (transitioning || outside || intro) return;
  if (!canRun3d()) {
    showLabel("The door is stuck (needs WebGL 2)");
    return;
  }
  transitioning = true;
  paused = true;
  SFX.play(["world-door-0", "world-door-1"], { volume: 0.4 });
  veil.classList.add("show");
  const minWait = new Promise<void>((r) => setTimeout(r, 460));
  // (from the flat rooms the 3D view has not started yet, and starting it holds the page for a moment:
  // it waits until the veil is most of the way up, or the room froze on screen before the veil came)
  if (!view3d) void import("./view3d");
  const veilUp = view3d ? Promise.resolve() : new Promise<void>((r) => setTimeout(r, 300));
  const prep = veilUp.then(loadView3d).then((v) => (v ? v.prepareYard().then(() => v) : null));
  Promise.all([prep, minWait]).then(([v]) => {
    if (!v) {
      showLabel("The door is stuck");
    } else {
      if (showHitboxes) setHitboxes(false);
      stopOrder();
      outside = true;
      modeT = mode === "3d" ? 1 : 0;
      yardCam.yaw = 0;
      yardCam.pitch = 0;
      v.resize();
      YARD.enter(player);
      stage.classList.add("outside");
      syncModeButtons();
      showLabel("The Island");
    }
    // lift the veil only once the island has been drawn: its first frame finishes compiling
    // the shaders (up to a second on a slow machine), and that wait belongs behind the veil
    // (and the island comes alive as the veil starts to lift: held until it had gone, the picture stood
    // still for half a second after it cleared before the walk out of the door or the swoop in went on)
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        veil.classList.remove("show");
        transitioning = false;
        paused = false;
      }),
    );
  });
}
function goInside(to: RoomKey): void {
  if (transitioning || !outside) return;
  transitioning = true;
  paused = true;
  SFX.play(["world-door-0", "world-door-1"], { volume: 0.4 });
  veil.classList.add("show");
  setTimeout(() => {
    stopOrder();
    outside = false;
    YARD.leave();
    stage.classList.remove("outside");
    modeT = mode === "3d" ? 1 : 0;
    syncModeButtons();
    curRoom = to;
    P.flag(`room_${to}`);
    ensureRoom(to);
    if (to === "lounge") {
      // just inside the front door, facing into the room, the doorway behind
      const at = MOVE.doorwayArrival(FRONT_DOOR);
      player.x = at.x;
      player.y = at.y;
      player.dir = "up";
      player.moving = false;
      doorHold = true;
    } else placeAtSpawn(to);
    doorGuard = true;
    showRoomLabel();
    EDITOR.setRoom(to);
    veil.classList.remove("show");
    setTimeout(() => {
      transitioning = false;
      paused = false;
    }, 440);
  }, 440);
}
function stepYard(dt: number): void {
  let vx = 0, vy = 0;
  if (keys["w"] || keys["arrowup"]) vy -= 1;
  if (keys["s"] || keys["arrowdown"]) vy += 1;
  if (keys["a"] || keys["arrowleft"]) vx -= 1;
  if (keys["d"] || keys["arrowright"]) vx += 1;
  let mag = vx || vy ? 1 : 0;
  // sprint: hold Shift, or push the touch stick well past its rim
  let sprint = !!keys["shift"];
  if (joy.active && (joy.x || joy.y)) {
    vx = joy.x;
    vy = joy.y;
    mag = Math.min(1, Math.hypot(joy.x, joy.y));
    sprint = joy.push > 1.25;
    document.getElementById("joyZone")?.classList.toggle("sprint", sprint && !YARD.isAboard());
  }
  // Q / R swing the 3D camera for anyone without a mouse (the 2D view does not turn: north stays up)
  const turn = mode === "3d" ? (keys["q"] ? 1 : 0) - (keys["r"] ? 1 : 0) : 0;
  if (turn) {
    yardCam.yaw += turn * dt * 1.7;
    yardCam.turned = true;
    yardCam.dragged = false;
  } else if (yardCam.turned && mode === "3d" && !orbit.drag && !REDUCED_MOTION) {
    // let go, the view settles on the nearest quarter turn: the island's art (bricks, roof tiles, boards)
    // runs square to the pixels there; at a slant its one-texel lines break into a checker of steps. A view
    // the player dragged round is theirs to keep, though: it settles only if it was let go close to one.
    const to = Math.round(yardCam.yaw / (Math.PI / 2)) * (Math.PI / 2), off = to - yardCam.yaw;
    if (yardCam.dragged && Math.abs(off) > YAW_CATCH) yardCam.turned = false;
    else {
      yardCam.yaw = Math.abs(off) < 0.002 ? to : yardCam.yaw + off * (1 - Math.exp(-9 * dt));
      if (yardCam.yaw === to) yardCam.turned = false;
    }
  }
  const frozen = DIALOGUE.isOpen() || anyOverlayOpen();
  const hold = !!(keys["enter"] || keys["e"] || keys[" "] || actHeld || mouseHeld);
  if (mag > 0) setMoved();
  YARD.step(player, { vx, vy, mag, sprint, hold, yaw: yardCam.yaw * easedBlend(), frozen, flat: mode !== "3d" }, dt, yardHost);
}

// ---------- sound ----------
function toggleSound(btn?: HTMLElement): void {
  soundOn = !soundOn;
  if (btn) btn.classList.toggle("muted", !soundOn);
  MUSIC.setMuted(!soundOn);
  SFX.setMuted(!soundOn);
}

// ---------- render ----------
function camera(): Camera {
  const v = ROOMS[curRoom].view || { x: 0, y: 0, w: canvas.width, h: canvas.height };
  const s = Math.min(canvas.width / v.w, canvas.height / v.h);
  const ox = (canvas.width - v.w * s) / 2, oy = (canvas.height - v.h * s) / 2;
  return { s, ox, oy, vx: v.x, vy: v.y };
}
function worldToScreen(wx: number, wy: number): Point {
  const c = camera();
  return { x: (wx - c.vx) * c.s + c.ox, y: (wy - c.vy) * c.s + c.oy };
}
/** A point of the page as the flat room has it (room px). */
function screenToWorld(clientX: number, clientY: number): Point {
  const rect = canvas.getBoundingClientRect();
  const cx = (clientX - rect.left) * (canvas.width / rect.width);
  const cy = (clientY - rect.top) * (canvas.height / rect.height);
  const c = camera();
  return { x: (cx - c.ox) / c.s + c.vx, y: (cy - c.oy) / c.s + c.vy };
}

// ---------- opening cinematic ----------
function startIntro(): void {
  // in through the front door: from the doorway up into the lounge
  player.x = EN.INTRO_WALK.x;
  player.y = EN.INTRO_WALK.from;
  // (the room's light comes up around him as he walks: opening.ts, over both views)
  intro = { sx: player.x, sy: player.y, ty: EN.INTRO_WALK.to, dur: 2.8, t: 0 };
  player.dir = "up";
  player.moving = true;
}
/** Share of the opening the walk in takes; then a beat standing, still facing into the room. */
const INTRO_WALK_PART = 0.84;
function stepIntro(dt: number): void {
  if (!intro) return;
  intro.t += dt;
  const p = Math.min(1, intro.t / intro.dur);
  const w = Math.min(1, p / INTRO_WALK_PART);
  const e = -(Math.cos(Math.PI * w) - 1) / 2; // easeInOutSine
  player.x = intro.sx;
  player.y = intro.sy + (intro.ty - intro.sy) * e;
  player.dir = "up"; // walked in through the door: keep facing the way he came in
  player.moving = w < 1;
  if (p >= 1) {
    player.moving = false;
    intro = null;
  }
}
/** How far the walk in has got, and the player's middle on screen in the view that shows (viewport px). */
function openingAt(): { p: number; x: number; y: number } | null {
  if (!intro) return null;
  const p = Math.min(1, intro.t / intro.dur);
  if (view3d && modeT > 0) {
    // (the 3D camera starts from the 2D picture as it fades in, so this holds through the switch)
    const box = stage.getBoundingClientRect(), q = view3d.project(player.x, player.y, 20);
    return { p, x: box.left + q.x, y: box.top + q.y };
  }
  const box = canvas.getBoundingClientRect(), q = worldToScreen(player.x, player.y - 16);
  return { p, x: box.left + (q.x * box.width) / canvas.width, y: box.top + (q.y * box.height) / canvas.height };
}

// Stamp the current channel frame over the painted lounge TV.
function drawTV(): void {
  const sheet = A.getImage(TV_CHANNELS[tvCh].key);
  if (!sheet || !sheet.complete || !sheet.naturalWidth) return;
  const f = Math.floor(tvAnimT * A.TV_FPS) % A.TV_FRAMES;
  ctx.drawImage(sheet, f * A.TV_FW + A.TV_SX, A.TV_SY, A.TV_SW, A.TV_SH, TV_RECT.x, TV_RECT.y, TV_RECT.w, TV_RECT.h);
}

interface Drawable {
  y: number;
  fn: () => void;
}
function render(): void {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const cam = camera();
  // red-button camera shake — random jitter that eases out over shake.dur
  let shx = 0, shy = 0;
  if (shake.dur > 0 && shake.t < shake.dur) {
    const k = 1 - shake.t / shake.dur;
    shx = (Math.random() * 2 - 1) * shake.amp * k * k;
    shy = (Math.random() * 2 - 1) * shake.amp * k * k;
  }
  ctx.save();
  ctx.translate(cam.ox + shx, cam.oy + shy);
  ctx.scale(cam.s, cam.s);
  ctx.translate(-cam.vx, -cam.vy);
  const img = A.getImage(ROOM_IMG[curRoom]);
  if (img && img.complete) ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  // the ring where a click sent him: on the floor, under everyone
  if (markLies && markArt) ctx.drawImage(markArt.canvas, goalMark.x - MARK.w, goalMark.y - MARK.h, MARK.w * 2, MARK.h * 2);
  const R = ensureRoom(curRoom);
  const top = A.getImage(TOP_IMG[curRoom]);
  const propsImg = A.getImage(PROPS_IMG[curRoom]);
  const depth = HITBOXES.depth(curRoom);
  const draw: Drawable[] = [];
  R.npcs.forEach((n) =>
    draw.push({
      y: n.y,
      fn: () => {
        S.drawShadow(ctx, n.x, n.y, 28, 1);
        S.drawChar(ctx, n.char, n.x, n.y + 2, n.dir, n.moving, n.frame, 1);
      },
    }),
  );
  (R.pets || []).forEach((p) =>
    draw.push({
      y: p.y,
      fn: () => {
        S.drawShadow(ctx, p.x, p.y, p.w * 0.92, 1);
        S.drawPet(ctx, p.kind, p.x, p.y, p.state, p.frame, p.w, p.h);
      },
    }),
  );
  // The DO NOT PRESS button: a small red dome in a dark socket on top of a
  // little wooden stand in the corner (the stand is in the room art). Its
  // sprite (assets/props/redbutton.png, scripts/patch_room_art.py) has two
  // frames: up, and pressed, the dome a pixel lower. 3D wears the same pixels.
  (R.objs || []).forEach((o) => {
    if (o.type !== "redbutton") return;
    draw.push({
      y: o.y + 5, // after the stand's depth box (hitboxes.ts), so the stand never covers it
      fn: () => {
        if (!btnImg) {
          btnImg = new Image();
          btnImg.src = asset("assets/props/redbutton.png");
        }
        if (!btnImg.complete || !btnImg.naturalWidth) return;
        // each frame 16 px square, its middle over the stand's top (the button's point is the stand's foot)
        const f = btnPressT > 0 ? 1 : 0;
        ctx.drawImage(btnImg, 16 * f, 0, 16, 16, Math.round(o.x) - 8, Math.round(o.y) - 38, 16, 16);
      },
    });
  });

  // Animated jukebox speaker
  (R.objs || []).forEach((o) => {
    if (o.sprite !== "speaker") return;
    draw.push({
      y: o.y,
      fn: () => {
        const audible = MUSIC.isAudible();
        const fr = audible ? Math.floor(musicAnimT * 8) : 0;
        const lvl = audible ? MUSIC.level() : 0;
        const bob = audible ? Math.sin(performance.now() / 110) * (0.5 + lvl * 1.6) : 0;
        const spkW = A.SPK_FW * SPK_SCALE;
        S.drawShadow(ctx, o.x, o.y, spkW / 0.84, 1);
        S.drawSpeaker(ctx, o.x, o.y - bob, fr, SPK_SCALE);
      },
    });
  });
  draw.push({
    y: player.y,
    fn: () => {
      S.drawShadow(ctx, player.x, player.y, 28, 1);
      S.drawChar(ctx, player.char, player.x, player.y + 2, player.dir, player.moving, player.frame, 1);
    },
  });
  depth.forEach((o) =>
    draw.push({
      y: o.baseY,
      fn: () => {
        if (!o.topOnly && propsImg && propsImg.complete) ctx.drawImage(propsImg, o.x, o.y, o.w, o.h, o.x, o.y, o.w, o.h);
        if (top && top.complete) ctx.drawImage(top, o.x, o.y, o.w, o.h, o.x, o.y, o.w, o.h);
      },
    }),
  );
  // Lounge TV: the live channel y-sorts at the TV console's depth line.
  if (curRoom === "lounge" && tvCh >= 0) draw.push({ y: TV_RECT.baseY, fn: drawTV });
  draw.sort((a, b) => a.y - b.y);
  draw.forEach((d) => d.fn());

  // Foreground (top layer) above everything except where a depth box painted it.
  if (top && top.complete) {
    ctx.save();
    // one clip per box, so the result is "everywhere but the boxes" even where two boxes overlap
    for (const o of depth) {
      ctx.beginPath();
      ctx.rect(0, 0, canvas.width, canvas.height);
      ctx.rect(o.x, o.y, o.w, o.h);
      ctx.clip("evenodd");
    }
    ctx.drawImage(top, 0, 0, canvas.width, canvas.height);
    ctx.restore();
  }

  // ---- DEV hitbox + editor overlay ----
  if (showHitboxes) {
    const solids = HITBOXES.solids(curRoom);
    ctx.lineWidth = 1.5 / cam.s;
    solids.forEach((r) => {
      ctx.fillStyle = "rgba(255,45,45,0.24)";
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.strokeStyle = "rgba(255,80,80,0.85)";
      ctx.strokeRect(r.x, r.y, r.w, r.h);
    });
    depth.forEach((o) => {
      ctx.fillStyle = "rgba(60,140,255,0.14)";
      ctx.fillRect(o.x, o.y, o.w, o.h);
      ctx.strokeStyle = "rgba(90,165,255,0.85)";
      ctx.strokeRect(o.x, o.y, o.w, o.h);
      ctx.strokeStyle = "rgba(255,215,40,0.95)";
      ctx.beginPath();
      ctx.moveTo(o.x, o.baseY);
      ctx.lineTo(o.x + o.w, o.baseY);
      ctx.stroke();
    });
    const fw = EN.FEET_W, fh = EN.FEET_H;
    ctx.lineWidth = 2 / cam.s;
    ctx.strokeStyle = "#39ff14";
    ctx.strokeRect(player.x - fw / 2, player.y - fh, fw, fh);
    ctx.strokeStyle = "#19d3ff";
    R.npcs.forEach((n) => ctx.strokeRect(n.x - fw / 2, n.y - fh, fw, fh));

    const ds = HITBOXES.doors(curRoom);
    const RL: Record<string, string> = { lounge: "LOUNGE", gym: "GYM", game: "GAME", music: "MUSIC" };
    ctx.lineWidth = 1.5 / cam.s;
    ds.forEach((d) => {
      ctx.fillStyle = "rgba(80,220,140,0.16)";
      ctx.fillRect(d.x, d.y, d.w, d.h);
      ctx.strokeStyle = "rgba(95,235,150,0.9)";
      ctx.strokeRect(d.x, d.y, d.w, d.h);
      ctx.fillStyle = "rgba(180,255,210,0.95)";
      ctx.font = "bold " + 10 / cam.s + "px monospace";
      ctx.textAlign = "center";
      ctx.fillText("→ " + (RL[d.to] || d.to), d.x + d.w / 2, d.y + d.h / 2 + 3.5 / cam.s);
    });
    ctx.textAlign = "left";

    const sp = HITBOXES.spawn(curRoom);
    if (sp) {
      ctx.fillStyle = "rgba(231,163,62,0.9)";
      ctx.strokeStyle = "#1c1206";
      ctx.lineWidth = 1.5 / cam.s;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, 7 / cam.s, 0, 7);
      ctx.fill();
      ctx.stroke();
      const a = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[sp.face || "down"];
      const L0 = 8 / cam.s, L1 = 15 / cam.s;
      ctx.strokeStyle = "#e7a33e";
      ctx.lineWidth = 2.5 / cam.s;
      ctx.beginPath();
      ctx.moveTo(sp.x + a[0] * L0, sp.y + a[1] * L0);
      ctx.lineTo(sp.x + a[0] * L1, sp.y + a[1] * L1);
      ctx.stroke();
      ctx.fillStyle = "#e7a33e";
      ctx.font = "bold " + 8.5 / cam.s + "px monospace";
      ctx.textAlign = "center";
      ctx.fillText("SPAWN", sp.x, sp.y - 11 / cam.s);
      ctx.textAlign = "left";
    }
    if (EDITOR.isEditing()) EDITOR.drawOverlay(ctx, cam);
  }

  // the "use me" marker, over whoever has it
  const t = marked();
  if (t) {
    const bob = Math.sin(performance.now() / 240) * 3;
    ctx.save();
    ctx.globalAlpha = 0.95;
    ctx.fillStyle = "#e7a33e";
    const mYoff = markerOffset(t);
    const mx = t.ref.x, my = t.ref.y - mYoff + bob;
    ctx.beginPath();
    ctx.moveTo(mx - 7, my);
    ctx.lineTo(mx + 7, my);
    ctx.lineTo(mx, my + 9);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
  if (showHitboxes) {
    ctx.save();
    ctx.fillStyle = "rgba(0,0,0,0.65)";
    ctx.fillRect(8, 8, 196, 24);
    ctx.fillStyle = "#39ff14";
    ctx.font = "12px monospace";
    ctx.fillText("DEV HITBOXES ON — press H", 14, 24);
    ctx.restore();
  }
  // Channel-name flash above the TV when a channel is selected (screen space).
  if (curRoom === "lounge" && tvCh >= 0 && tvLabelT > 0) {
    const p = worldToScreen(TV_RECT.x + TV_RECT.w / 2, TV_RECT.y - 5);
    const label = "CH " + (tvCh + 1) + "   " + TV_CHANNELS[tvCh].label;
    ctx.save();
    ctx.globalAlpha = Math.min(1, tvLabelT / 0.4);
    ctx.font = "14px 'Silkscreen', monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    const bw = ctx.measureText(label).width + 18, bh = 22, bx = p.x - bw / 2, by = p.y - bh;
    ctx.fillStyle = "rgba(16,19,28,0.88)";
    ctx.fillRect(bx, by, bw, bh);
    ctx.fillStyle = "#e7a33e";
    ctx.fillRect(bx, by, bw, 2);
    ctx.fillStyle = "#f4ead6";
    ctx.fillText(label, p.x, by + 15);
    ctx.restore();
    ctx.textAlign = "left";
  }
}
let hintShown = "";
/** Write the prompt only when it changes: a write every frame restyles the page every frame. */
function setHintText(txt: string): void {
  if (txt === hintShown) return;
  hintShown = txt;
  hintEl.querySelector(".hint-text")!.textContent = txt;
}
/** How to walk, for a visitor with keys and a mouse who has not yet: once the walk in is over, until the first step. */
function updateMoveHint(): void {
  // (one thing at a time: just after the switch to 3D, how to turn it comes first)
  const looking = !lookHintEl.classList.contains("hidden");
  const show = !TOUCH && !hasMoved && !looking && running && !intro && !outside && !paused && !transitioning && !DIALOGUE.isOpen() && !anyOverlayOpen();
  moveHintEl.classList.toggle("hidden", !show);
}
/** "Drag: look around", each time 3D comes on. */
function updateLookHint(dt: number): void {
  const show =
    mode === "3d" && modeT > 0.5 && lookedPx < LOOK_PX && lookHintT > 0 &&
    !intro && !paused && !transitioning && !DIALOGUE.isOpen() && !anyOverlayOpen();
  if (show) lookHintT -= dt;
  lookHintEl.classList.toggle("hidden", !show);
}
function updateHint(): void {
  if (outside) {
    const txt = !paused && !transitioning && !anyOverlayOpen() ? YARD.hint(player) : null;
    if (txt) setHintText(txt);
    hintEl.classList.toggle("hidden", !txt);
    return;
  }
  if (nearTarget) {
    let txt = "Talk";
    if (nearTarget.kind === "obj") {
      const ref = nearTarget.ref;
      if (ref.type === "tv") txt = tvCh < 0 ? "Turn on TV" : tvCh >= TV_CHANNELS.length - 1 ? "Turn off TV" : "Change channel";
      else txt = ref.hint || "Use";
    } else if (nearTarget.kind === "pet") {
      txt = nearTarget.ref.hint || "Pet";
    } else {
      const ref = nearTarget.ref;
      if (ref.interact === "chess") txt = "Play chess";
      else if (ref.interact === "music") txt = "Make a beat";
      else if (ref.interact === "workout") txt = "Train with Gojo";
      else txt = "Talk to " + (C.characters[ref.key]?.name || ref.name);
    }
    setHintText(txt);
    hintEl.classList.remove("hidden");
  } else hintEl.classList.add("hidden");
}

// ---------- 3D view ----------
let webgl2: boolean | null = null;
/**
 * Asked once and remembered: every test makes a WebGL context, and past ~16 live
 * contexts the browser drops the oldest one, which would be the 3D view's own.
 */
function canRun3d(): boolean {
  if (webgl2 === null) {
    try {
      const gl = document.createElement("canvas").getContext("webgl2");
      webgl2 = !!gl;
      gl?.getExtension("WEBGL_lose_context")?.loseContext(); // hand the test context back now
    } catch {
      webgl2 = false;
    }
  }
  return webgl2;
}
/** The first room has been built and compiled for the 3D view: the switch can start to move. */
let view3dReady = false;
let view3dWarm: Promise<boolean> | null = null;
/** Start the 3D view and build and compile the current room's scene for it, once: on the first switch to 3D. */
function warmView3d(): Promise<boolean> {
  view3dWarm ??= loadView3d()
    .then(async (v) => {
      if (!v) return false;
      v.resize();
      // The room is built and its programs compiled before the view starts to move, each a task of its own, and
      // then drawn once unseen: done in the first frame of the switch, all of that held the picture
      // still for most of a second, halfway into the fade. (The other rooms are built the first time they are
      // entered, behind the veil of the room change. Building them ahead, "while idle", froze the picture for a
      // quarter of a second per room on a fast laptop and a second on a slow one, just after 3D came on.)
      await (outside ? v.prepareYard() : v.prepare(curRoom));
      await new Promise((r) => setTimeout(r, 0));
      if (!outside) render3d(0);
      await new Promise((r) => setTimeout(r, 0));
      view3dReady = true;
      return true;
    })
    .catch((err) => {
      console.error("3D view failed to start", err);
      return false;
    })
    .then((ok) => {
      if (!ok) view3dWarm = null; // (tried again at the next switch)
      return ok;
    });
  return view3dWarm;
}
function saved(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null; // no storage
  }
}
function save(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private mode: it holds for this visit only */
  }
}
function loadView3d(): Promise<View3D | null> {
  if (!view3dLoad)
    view3dLoad = import("./view3d")
      .then(async (m) => {
        // (a task of its own: the view's code has only just run, and the renderer started straight after it
        // held the page still for two frames)
        await new Promise((r) => setTimeout(r, 0));
        view3d = m.create(canvas3d, stage);
        return view3d;
      })
      .catch((err) => {
        console.error("3D view failed to start", err);
        view3dLoad = null;
        return null;
      });
  return view3dLoad;
}
function syncModeButtons(busy = false): void {
  document.querySelectorAll<HTMLElement>('[data-nav="mode"]').forEach((b) => {
    b.classList.toggle("is-3d", mode === "3d");
    b.classList.toggle("busy", busy);
    b.setAttribute("aria-pressed", mode === "3d" ? "true" : "false");
  });
}

/**
 * How far the view has come from the flat 2D pose (0) toward the 3D camera (1).
 * The camera move trails the cross-fade; under reduced motion it is a cut.
 */
function viewBlend(): number {
  return REDUCED_MOTION ? (modeT > 0 ? 1 : 0) : Math.max(0, (modeT - 0.15) / 0.85);
}
/** The same, eased the way the view eases it (the island's camera yaw unwinds along this). */
function easedBlend(): number {
  const b = viewBlend();
  return b * b * (3 - 2 * b);
}
function setMode(m: ViewMode): void {
  if (m === mode) return;
  if (m === "3d") {
    if (!canRun3d()) return;
    if (showHitboxes) setHitboxes(false);
    mode = "3d";
    lookHintT = LOOK_HINT_S;
    lookedPx = 0;
    syncModeButtons(!view3dReady);
    void warmView3d().then((ok) => {
      if (!ok) mode = "2d"; // could not start: stay in 2D
      else view3d?.resize();
      syncModeButtons();
    });
  } else {
    mode = "2d";
    // out on the island the camera unwinds to north-up: make that the short way round
    yardCam.yaw = Math.atan2(Math.sin(yardCam.yaw), Math.cos(yardCam.yaw));
    syncModeButtons();
  }
}
/** Ease the 2D <-> 3D transition and cross-fade the two canvases. */
function stepMode(dt: number): void {
  const want = mode === "3d" && view3d && view3dReady ? 1 : 0;
  if (modeFreeze >= 0 && view3d) modeT = modeFreeze;
  else if (modeT !== want) {
    if (want && modeT === 0 && !outside && !REDUCED_MOTION && !anyOverlayOpen()) swingT = 0;
    const dur = REDUCED_MOTION ? 0.25 : want ? 1.5 : 0.9;
    modeT = want ? Math.min(1, modeT + dt / dur) : Math.max(0, modeT - dt / dur);
  }
  // first fifth of the way: cross-fade while the 3D camera still matches the 2D picture
  // (out on the island the 3D canvas draws both modes and does that cross-fade itself)
  const fade = Math.min(1, modeT / 0.2);
  canvas3d.style.opacity = outside ? "1" : String(fade * fade * (3 - 2 * fade));
  canvas3d.classList.toggle("on", modeT > 0);
  canvas.style.visibility = outside || modeT >= 1 ? "hidden" : "visible";
  stage.classList.toggle("is-3d", modeT >= 0.5);
  if (swingT >= 0) {
    swingT += dt;
    const t = Math.min(1, swingT / SWING.s), u = t * t * (3 - 2 * t);
    orbit.yaw = SWING.yaw * Math.sin(u * Math.PI * 2);
    orbit.pitch = SWING.pitch * Math.sin(u * Math.PI);
    if (t === 1 || mode !== "3d" || outside || transitioning) swingT = -1;
  } else if (!orbit.drag) {
    const k = 1 - Math.exp(-6 * dt);
    orbit.yaw -= orbit.yaw * k;
    orbit.pitch -= orbit.pitch * k;
  }
}
function render3d(dt: number): void {
  const v = view3d!;
  const R = ensureRoom(curRoom);
  const t = marked();
  const tvOn = !outside && curRoom === "lounge" && tvCh >= 0;
  const audible = MUSIC.isAudible();
  const state: FrameState = {
    room: curRoom,
    dt,
    time: worldT,
    player,
    npcs: R.npcs,
    pets: R.pets || [],
    objs: R.objs || [],
    marker: t ? { x: t.ref.x, y: t.ref.y, off: markerOffset(t) } : null,
    goal: markLies && markArt ? { x: goalMark.x, y: goalMark.y, frame: goalMark.frame, art: markArt.canvas, rev: markArt.rev } : null,
    tvKey: tvOn ? TV_CHANNELS[tvCh].key : null,
    tvT: tvAnimT,
    musicOn: audible,
    musicLevel: audible ? MUSIC.level() : 0,
    musicT: musicAnimT,
    shake: shake.dur > 0 && shake.t < shake.dur ? 1 - shake.t / shake.dur : 0,
    btnDown: btnPressT > 0,
    intro: intro ? Math.min(1, intro.t / intro.dur) : 1,
    door: doorOpen,
    yard: outside ? YARD.frame(player, !paused && !transitioning && !anyOverlayOpen(), inRoom(pointed) ? null : pointed) : null,
  };
  v.setBlend(viewBlend());
  v.setOrbit(orbit.yaw, orbit.pitch);
  v.setYardCam(yardCam.yaw, yardCam.pitch);
  // the island's flat picture fades out over the first fifth, as the 2D canvas does in a room (the whole way under reduced motion)
  const gone = REDUCED_MOTION ? modeT : Math.min(1, modeT / 0.2);
  v.setYardFlat(outside ? 1 - gone * gone * (3 - 2 * gone) : 0);
  const r = canvas.getBoundingClientRect(), sr = stage.getBoundingClientRect();
  v.setFlatFrame(r.left - sr.left + r.width / 2, r.top - sr.top + r.height / 2, r.width / canvas.width);
  v.render(state);
  // channel name over the TV (the 2D mode paints this on its canvas)
  const showTag = tvOn && tvLabelT > 0 && modeT >= 1;
  tvTag.classList.toggle("hidden", !showTag);
  if (showTag) {
    const p = v.project(TV_RECT.x + TV_RECT.w / 2, TV_RECT.plane, TV_RECT.plane - TV_RECT.y + 12);
    tvTag.textContent = "CH " + (tvCh + 1) + "   " + TV_CHANNELS[tvCh].label;
    tvTag.style.transform = `translate(${Math.round(p.x)}px, ${Math.round(p.y)}px) translate(-50%, -100%)`;
    tvTag.style.opacity = String(Math.min(1, tvLabelT / 0.4));
  }
}
function bindView3d(): void {
  if (!canRun3d()) {
    document.querySelectorAll<HTMLElement>('[data-nav="mode"]').forEach((b) => {
      b.setAttribute("disabled", "");
      b.title = "3D needs WebGL 2, which this browser does not have";
    });
    return;
  }
  // the wheel zooms; a drag, with the mouse or a finger beside the stick, peeks around (it springs back on release)
  canvas3d.addEventListener(
    "wheel",
    (e) => {
      if (mode !== "3d" || anyOverlayOpen()) return;
      e.preventDefault();
      view3d?.zoomBy(Math.exp(-e.deltaY * 0.0012));
    },
    { passive: false },
  );
  let px = 0, py = 0, pid: number | null = null;
  const turn = (): void => {
    swingT = -1; // the view is theirs now, from wherever the swing had it
    orbit.drag = true;
  };
  canvas3d.addEventListener("pointerdown", (e) => {
    if (mode !== "3d") return;
    // With the mouse a click sends the player walking (mouse.ts), with either button: only a left drag turns the
    // view, and not while one of the island's games has that button.
    const byMouse = e.pointerType === "mouse";
    if (byMouse && (e.button !== 0 || (outside && YARD.busy()))) return;
    pid = e.pointerId;
    px = e.clientX;
    py = e.clientY;
    canvas3d.setPointerCapture(pid);
    if (!byMouse) turn();
  });
  canvas3d.addEventListener("pointermove", (e) => {
    if (pid === null || e.pointerId !== pid) return;
    if (!orbit.drag) {
      // (a press that has not moved yet may still be a click)
      if (Math.hypot(e.clientX - px, e.clientY - py) < DRAG_PX) return;
      turn();
    }
    if (outside) {
      yardCam.yaw -= (e.clientX - px) * 0.0062;
      yardCam.turned = true;
      yardCam.dragged = true;
      yardCam.pitch = Math.max(-0.4, Math.min(0.5, yardCam.pitch + (e.clientY - py) * 0.004));
    } else {
      orbit.yaw = Math.max(-0.42, Math.min(0.42, orbit.yaw - (e.clientX - px) * 0.004));
      orbit.pitch = Math.max(-0.2, Math.min(0.24, orbit.pitch + (e.clientY - py) * 0.003));
    }
    lookedPx += Math.abs(e.clientX - px);
    px = e.clientX;
    py = e.clientY;
  });
  const end = (e: PointerEvent): void => {
    if (pid === null || e.pointerId !== pid) return;
    pid = null;
    orbit.drag = false;
  };
  canvas3d.addEventListener("pointerup", end);
  canvas3d.addEventListener("pointercancel", end);
  syncModeButtons();
}

// ---------- loop ----------
let lastFrameAt = 0;
let playerWasMoving = false;
let rafId = 0; // the one animation frame on order (0: none)
let veiledTick = 0; // frames since a window or game opened over the world (0: none open)
let veiledT = 0; // seconds since then
let veiledDt = 0; // time not yet drawn
/** Set when the world must be drawn again though a window is up in front of it (the page changed size). */
let worldStale = false;
let drawnModeT = -1; // the 2D/3D blend the world was last drawn at
/**
 * For this long after a window opens the world is still drawn (every other frame): the "use this" marker and the
 * hint go from the picture first. Then it is left as it stands, and the window's own opening has the time.
 */
const VEIL_IN = 0.1;
/**
 * Order the next animation frame, at most one at a time. The watchdog and the
 * tab coming back both call into the loop; each used to order a frame of its
 * own, so every second spent in a background tab added another copy of the
 * loop, and the world was then drawn many times per frame.
 */
function schedule(): void {
  if (!rafId)
    rafId = requestAnimationFrame((ts) => {
      rafId = 0;
      frame(ts);
    });
}
function frame(ts: number): void {
  if (!running) return;
  lastFrameAt = performance.now();
  try {
    if (!lastTs) lastTs = ts;
    // (a watchdog tick can run a little ahead of the next frame's timestamp: never step backwards)
    let dt = Math.max(0, (ts - lastTs) / 1000);
    if (dt > 0.05) dt = 0.05;
    lastTs = ts;
    if (!paused && !transitioning) {
      if (outside) stepYard(dt);
      else {
        if (intro) stepIntro(dt);
        else tryMove(dt);
        const R = ensureRoom(curRoom);
        R.npcs.forEach((n) => EN.stepNPC(n, curRoom, dt));
        (R.pets || []).forEach((p) => EN.stepPet(p, dt));
      }
    } else if (outside) player.moving = false;
    // a walk starts on its first frame, and so does standing still again (not wherever the clock had got to)
    if (player.moving !== playerWasMoving) {
      player.animT = 0;
      playerWasMoving = player.moving;
    }
    player.animT += dt;
    const prevFrame = player.frame;
    player.frame = Math.floor(player.animT * (player.moving ? 9 : 3));
    // two footfalls per six-frame walk cycle
    if (player.moving && !intro && !(outside && YARD.inWater()) && player.frame !== prevFrame && player.frame % 3 === 1) SFX.play(!outside ? STEP_SFX.floor : onDock(player.x / TS, player.y / TS) ? STEP_SFX.dock : STEP_SFX.ground, { volume: outside ? 0.22 : 0.18, jitter: 0.1 });
    musicAnimT += dt;
    tvAnimT += dt;
    worldT += dt;
    if (tvLabelT > 0) tvLabelT = Math.max(0, tvLabelT - dt);
    if (shake.dur > 0) shake.t += dt;
    if (btnCooldown > 0) btnCooldown = Math.max(0, btnCooldown - dt);
    if (btnPressT > 0) btnPressT = Math.max(0, btnPressT - dt);
    nearTarget = !outside && !intro && !paused && !transitioning && !DIALOGUE.isOpen() && !anyOverlayOpen() ? findNear() : null;
    stepMark(dt);
    mouse.tick();
    stepMode(dt);
    // behind an open window, game or the map the world is dimmed (and mostly blurred), and paused: after a few
    // frames (every other one drawn, their time added to the next, up to the loop's own 50 ms cap) it is left as
    // it stands (VEIL_IN), so the window in front has the machine to itself, and the page's blur is not worked out
    // afresh over a picture that keeps changing (a page stuttered on a slower laptop). It is drawn again if the
    // page changes size or the view is switching, and as soon as the window starts to close.
    veiledDt += dt;
    const veiled = anyOverlayOpen();
    veiledTick = veiled ? veiledTick + 1 : 0;
    veiledT = veiled ? veiledT + dt : 0;
    const still = veiled && paused && veiledT > VEIL_IN && !worldStale && modeT === drawnModeT;
    if (!still && (veiledTick % 2 === 0 || veiledTick === 1)) {
      if (view3d && (outside || modeT > 0)) render3d(Math.min(veiledDt, 0.05)); // the island is drawn by the 3D view in both modes
      if (!outside && modeT < 1) render(); // the 2D canvas stays live underneath until the cross-fade is over
      veiledDt = 0;
      worldStale = false;
      drawnModeT = modeT;
    }
    updateHint();
    updateLookHint(dt);
    updateMoveHint();
    DIALOGUE.tick(ts);
  } catch (err) {
    console.error("frame error", err);
  }
  schedule();
}

function start(): void {
  DIALOGUE.whileOpen(MUSIC.stepBack);
  ensureRoom("lounge");
  P.flag("room_lounge");
  placeAtSpawn("lounge");
  startIntro();
  resize();
  bindInput();
  running = true;
  lastTs = 0;
  showRoomLabel();
  try {
    render();
  } catch (e) {
    console.error(e);
  }
  bindView3d();
  SFX.preload([...STEP_SFX.floor, ...STEP_SFX.ground, ...STEP_SFX.dock, "world-door-0", "world-door-1", "world-tv"]);
  warmWorldSounds();
  schedule();
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && running && performance.now() - lastFrameAt > 250) {
      lastTs = 0;
      schedule();
    }
  });
  // watchdog: keep the world updating if RAF was suspended (tab backgrounded)
  setInterval(() => {
    if (running && performance.now() - lastFrameAt > 200) frame(performance.now());
  }, 90);
}

export const GAME: GameApi & { _dbg(): unknown; _tp(x: number, y: number): void; _freezeMode(t: number): void; _yard: typeof YARD; _yardCam: typeof yardCam; _live(): { player: typeof player; npcs: NPC[]; pets: Pet[] }; _spot(x: number, y: number, h?: number): Point | null } = {
  start,
  isOutside: () => outside,
  // dev: the live player, NPC and pet objects of the current room (for recording motion in tests)
  _live: () => ({ player, npcs: rooms[curRoom]?.npcs ?? [], pets: rooms[curRoom]?.pets ?? [] }),
  goOutside,
  _yard: YARD,
  _yardCam: yardCam,
  // dev: freeze the 2D<->3D transition at t (0..1), or pass -1 to release
  _freezeMode: (t: number) => {
    modeFreeze = t;
  },
  viewMode: () => mode,
  setViewMode: setMode,
  toggleViewMode: () => setMode(mode === "3d" ? "2d" : "3d"),
  resize,
  pause: (v: boolean) => {
    paused = v;
  },
  currentRoom: () => curRoom,
  travelTo,
  toggleSound,
  isPaused: () => paused,
  isIntro: () => !!intro,
  openingAt,
  toggleHitboxes: () => {
    setHitboxes(!showHitboxes);
    return showHitboxes;
  },
  setHitboxes,
  camera: () => camera(),
  canvasEl: () => canvas,
  screenToWorld,
  // dev: where a point of the room, or of the island, is on the page (for clicking it in tests)
  _spot: pagePoint,
  _dbg: () => ({
    x: Math.round(player.x),
    y: Math.round(player.y),
    dir: player.dir,
    outside,
    transitioning,
    paused,
    keys: Object.keys(keys).filter((k) => keys[k]),
    npcs: rooms[curRoom] ? rooms[curRoom]!.npcs.map((n) => ({ k: n.key, x: Math.round(n.x), y: Math.round(n.y) })) : [],
    pets: rooms[curRoom] && rooms[curRoom]!.pets ? rooms[curRoom]!.pets.map((p) => ({ k: p.kind, state: p.state, frame: p.frame })) : [],
  }),
  _tp: (x: number, y: number) => {
    // rooms: tile coordinates; island: tiles too (x, z)
    player.x = outside ? x * TS : x * TS + 16;
    player.y = outside ? y * TS : y * TS + 30;
  },
};
