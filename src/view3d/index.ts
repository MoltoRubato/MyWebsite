/* ============================================================
   VIEW3D — the 3D renderer for the apartment. The game logic
   (movement, collisions, NPCs, interactions) is shared with the
   2D mode; this module only draws the same state as a lit,
   post-processed pop-up diorama.

   Loaded lazily (dynamic import) the first time 3D is switched on,
   so three.js never weighs on the 2D site.
   ============================================================ */
import * as THREE from "three";
import { BloomEffect, EffectComposer, EffectPass, RenderPass, ToneMappingEffect, ToneMappingMode } from "postprocessing";
import { createNoise2D } from "simplex-noise";
import type { GameObject, NPC, Pet, Player, RoomKey } from "../core/types";
import * as A from "../assets";
import { buildRoomSteps, type RoomBuild } from "./room3d";
import { ROOM_DEFS } from "./roomdefs";
import { PITCH, SY, SZ, U } from "./materials";
import { CARD_LAYER, MARKER_LAYER, CharActor, PetActor, RedButton, SpeakerActor, TvScreen, makeMarker } from "./actors";
import { pixelSnap } from "./charpixel";
import { RoomGrid, stageBackdrop, type FlatCanvas } from "./roomgrid";
import { makeFloorMark, showFloorMark, type MarkPicture } from "./floormark";
import * as YL from "../yard/layout";
import type { YardFrame } from "../yard/types";
import { YARD_PITCH, buildYardParts, createYard, type Yard, type YardParts } from "./yard";
import { createFlat, type Flat } from "./yard/flat";
import { PixelPass, compileInSteps, frameOrtho, islandTexel, scrollOneWay, type PixelFrame } from "./yard/pixel";
import { shared as yardShared } from "./yard/world";

export interface FrameState {
  room: RoomKey;
  dt: number;
  /** Ambient clock (seconds). */
  time: number;
  player: Player;
  npcs: NPC[];
  pets: Pet[];
  objs: GameObject[];
  /** Where to float the "you can use this" marker, in room px (off = height above the floor). */
  marker: { x: number; y: number; off: number } | null;
  /**
   * The ring on the floor where a click sent the player: its middle (room px; out on the island tiles, x and z),
   * its frame and its picture (walkmark.ts).
   */
  goal: ({ x: number; y: number; frame: number } & MarkPicture) | null;
  /** Lounge TV: sheet key of the live channel, or null when off. */
  tvKey: string | null;
  tvT: number;
  musicOn: boolean;
  musicLevel: number;
  musicT: number;
  /** 0..1 camera shake strength. */
  shake: number;
  btnDown: boolean;
  /** 0..1 progress of the opening walk-in; 1 once it is over. */
  intro: number;
  /** Lounge back door: 0 shut .. 1 wide open. */
  door: number;
  /** Set while the player is out on the island: the view draws that instead of a room. */
  yard: YardFrame | null;
}

export interface View3D {
  /** Draw one frame. */
  render(s: FrameState): void;
  resize(): void;
  /**
   * Blend between the flat 2D picture (0) and the full 3D look (1). At 0 the
   * camera sits exactly where the 2D camera does, so the two canvases can be
   * cross-faded without a jump.
   */
  setBlend(v: number): void;
  /**
   * Where the 2D canvas sits in the stage: its centre (CSS px) and how many
   * CSS px one canvas px covers. The flat pose lines up with it.
   */
  setFlatFrame(cx: number, cy: number, scale: number): void;
  /** Build a room ahead of time (while a fade hides the hitch). */
  warm(room: RoomKey): void;
  /**
   * Get a room ready to be shown for the first time: build it a step at a time, then compile its
   * programs a few at a time, each step a task of its own. Resolves when the first frame will not stop to do either.
   */
  prepare(room: RoomKey): Promise<void>;
  /** Nudge the zoom (mouse wheel / pinch). */
  zoomBy(f: number): void;
  /** Peek around: yaw / pitch offsets in radians, eased back to rest by the caller. */
  setOrbit(yaw: number, pitch: number): void;
  /** Stage position (CSS px) of a point in the room. */
  project(px: number, py: number, hPx?: number): { x: number; y: number };
  /** The other way: the point of the room's floor under a stage position (room px). Null if the view does not look down on the floor. */
  pick(sx: number, sy: number): { x: number; y: number } | null;
  /** The island's ground or water under a stage position (tiles), as the island was last drawn. Null off the island, or where there is only sky. */
  pickYard(sx: number, sy: number): { x: number; z: number } | null;
  /** Stage position of a point of the island, `up` tiles over its ground or water. Null while the island is not drawn. */
  projectYard(x: number, z: number, up: number): { x: number; y: number } | null;
  /** Build the island and load its models; resolves when it can be shown without a hitch. */
  prepareYard(): Promise<void>;
  /** Island camera: free yaw around the player and a pitch offset, both in radians. */
  setYardCam(yaw: number, pitch: number): void;
  /**
   * The island's two modes share this canvas. How much of the picture is the
   * flat 2D one: 1 all of it, 0 none (the cross-fade a room does with its two
   * canvases). setBlend still says where the camera is between the two poses.
   */
  setYardFlat(v: number): void;
  dispose(): void;
}

const TV_RECT = { x: 517, y: 283, w: 52, h: 25 };
const TV_PLANE = 339;
const SPK_SCALE = 1.2;
/** How long a room built ahead works before it lets the page draw a frame. */
const BUILD_SLICE_MS = 8;
/**
 * The rooms' camera has no perspective: a straight edge of the art stays straight wherever it is on the
 * screen (at a field of view of 2 or 3 degrees the side walls still leaned 18 to 42 px over the room's height,
 * stepped stairs of pixels where the art draws a straight line), and the flat pose is the 2D picture exactly.
 * It stands this far back from the floor point it looks at; only its near and far planes, and the cards
 * that turn to face it (room3d.ts), read that, and from this far they face along the line of sight.
 */
const ROOM_EYE = 1000;
/**
 * How far the wheel zooms in from the whole room (zoom 1, the 2D view's framing), and on the island how far it zooms
 * out and in from a texel the size of a lounge art pixel. (In closer, at 2, the art was all big squares.)
 */
const ZOOM_MAX = 1.5;
const YARD_ZOOM_MIN = 0.55, YARD_ZOOM_MAX = 1.5;
/** A turn or tip of the room view smaller than this (radians) is none: it is at rest (placeCamera). */
const REST_TURN = 0.0015;
/** How long the room's picture takes to cross-fade onto its art's grid as the view comes to rest, and off it as it moves (s). */
const GRID_IN = 0.2, GRID_OUT = 0.12;
/** Bloom threshold indoors: lamps and screens glow, sunlit white wall tops do not. */
const ROOM_GLOW = 1.32;
const REDUCED = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const smooth = (t: number): number => t * t * (3 - 2 * t);
/** Frame-rate independent approach factor. */
const damp = (rate: number, dt: number): number => 1 - Math.exp(-rate * dt);

export function create(canvas: HTMLCanvasElement, stage: HTMLElement): View3D {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: "high-performance", stencil: false, depth: false });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.setClearColor(0x0b0e17, 1);

  const coarse = typeof matchMedia === "function" && matchMedia("(pointer:coarse)").matches;
  // (phones too: capped at 1.5 on a 2x screen the picture was scaled up by a third, its art pixels soft and
  // uneven. A whole share of the device's pixels, at most 2 to a CSS px (a 3x phone draws at 1.5, scaled up
  // 2x), so the canvas is scaled up by a whole number; the watchdog below steps down the same way)
  const dpr = window.devicePixelRatio || 1;
  let pixelRatio = dpr / Math.max(1, Math.ceil(dpr / 2 - 1e-6));

  const scene = new THREE.Scene();
  // (the void round a room is the stage's own backdrop, as behind the 2D canvas: the switch changes nothing there)
  scene.background = stageBackdrop();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, ROOM_EYE - 45, ROOM_EYE + 90);

  // ---- lights (retuned per room) ----
  const ambient = new THREE.AmbientLight(0xffffff, 1);
  const hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 0);
  const key = new THREE.DirectionalLight(0xffffff, 0);
  key.castShadow = true;
  // Room shadows are soft and shallow. The filter spins a few taps per pixel, so a
  // wide radius on a fine map shows as grain along every edge; a coarser map with
  // a radius near one texel blurs the pixel-art silhouettes into a clean penumbra.
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.bias = -0.0012;
  key.shadow.normalBias = 0.04;
  key.shadow.radius = 1.2;
  const sc = key.shadow.camera;
  sc.near = 1;
  sc.far = 60;
  scene.add(ambient, hemi, key, key.target);
  // (the pet cards are drawn on their own at rest, roomgrid.ts: lit as they are in the full picture)
  for (const L of [ambient, hemi, key]) L.layers.enable(CARD_LAYER);

  // ---- post ----
  const composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: coarse ? 2 : 4 });
  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);
  const bloom = new BloomEffect({ mipmapBlur: true, luminanceThreshold: ROOM_GLOW, luminanceSmoothing: 0.3, intensity: 0.7, radius: 0.72 });
  // The rooms show their art's own colours (no curve: lit at 1.0, a pixel comes out
  // as painted); the island switches to its filmic curve when it takes over.
  const tone = new ToneMappingEffect({ mode: ToneMappingMode.LINEAR });
  // (no tilt-shift: its half-res blur smeared the pixel art in the top and bottom bands of the home view; and no
  // vignette: it darkened the room's corners 14% below the 2D art's, and the void round it off the stage's own)
  composer.addPass(new EffectPass(camera, bloom, tone));

  // ---- per-room content ----
  const builds = new Map<RoomKey, RoomBuild>();
  let cur: RoomBuild | null = null;
  const actors = new THREE.Group();
  scene.add(actors);
  const playerActor = new CharActor();
  actors.add(playerActor.group);
  const npcActors: CharActor[] = [];
  const petActors: PetActor[] = [];
  const speaker = new SpeakerActor(SPK_SCALE);
  const tv = new TvScreen(TV_RECT, TV_PLANE);
  const button = new RedButton();
  const marker = makeMarker();
  // (an art pixel of the rooms is 2 room px; on the floor, just over the figures' shadows)
  const goal = makeFloorMark(2 * U, 2 * U * SZ);
  goal.position.y = 0.014;
  actors.add(speaker.group, tv.mesh, button.group, marker, goal);


  /** Rooms part-built ahead (prepare), finished by whatever needs them first. */
  const building = new Map<RoomKey, Generator<void, RoomBuild, void>>();
  function startBuild(room: RoomKey): Generator<void, RoomBuild, void> | null {
    let steps = building.get(room);
    if (steps) return steps;
    const k = { lounge: "room_lounge", gym: "room_gym", game: "room_game", music: "room_music" }[room];
    const base = A.getImage(k), props = A.getImage(k + "_props"), top = A.getImage(k + "_top");
    if (!base?.naturalWidth || !props?.naturalWidth || !top?.naturalWidth) return null;
    steps = buildRoomSteps(room, { base, props, top });
    building.set(room, steps);
    return steps;
  }
  /** One step of a room's build; the room once that was its last. (A build that fails starts over next time.) */
  function advance(room: RoomKey, steps: Generator<void, RoomBuild, void>): RoomBuild | null {
    let r: IteratorResult<void, RoomBuild>;
    try {
      r = steps.next();
    } catch (err) {
      building.delete(room);
      throw err;
    }
    return r.done ? adopt(room, r.value) : null;
  }
  /** A room built: all at once, or the rest of it if it was part-built ahead. */
  function ensure(room: RoomKey): RoomBuild | null {
    const b = builds.get(room);
    if (b) return b;
    const steps = startBuild(room);
    if (!steps) return null;
    for (;;) {
      const done = advance(room, steps);
      if (done) return done;
    }
  }
  /**
   * The same a few steps per task (as many as fit in BUILD_SLICE_MS), so the page keeps drawing,
   * and the pointer moving, as it builds.
   */
  async function ensureInTasks(room: RoomKey): Promise<void> {
    const steps = builds.has(room) ? null : startBuild(room);
    if (!steps) return;
    for (let t = performance.now(); !advance(room, steps); ) {
      if (performance.now() - t < BUILD_SLICE_MS) continue;
      await new Promise((go) => setTimeout(go, 0));
      if (builds.has(room)) return; // (finished meanwhile, at once, for a room that had to be shown)
      t = performance.now();
    }
  }
  function adopt(room: RoomKey, b: RoomBuild): RoomBuild {
    building.delete(room);
    b.group.visible = false;
    // (the void shows the stage's backdrop, as the 2D view's does: no pool of light of its own under the room)
    const pool = b.group.getObjectByName("void pool");
    if (pool) pool.visible = false;
    b.group.traverse((o) => {
      if ((o as THREE.Light).isLight) o.layers.enable(CARD_LAYER);
    });
    scene.add(b.group);
    builds.set(room, b);
    return b;
  }

  function show(room: RoomKey): void {
    const b = ensure(room);
    if (!b || b === cur) return;
    if (cur) cur.group.visible = false;
    cur = b;
    b.group.visible = true;
    const mood = ROOM_DEFS[room].mood;
    renderer.setClearColor(mood.background, 1);
    ambient.color.set(mood.ambient);
    hemi.color.set(mood.sky);
    hemi.groundColor.set(mood.ground);
    key.color.set(mood.key);
    const v = b.view;
    const cx = (v.x + v.w / 2) * U, cz = (v.y + v.h / 2) * U * SZ;
    key.target.position.set(cx, 0, cz);
    key.position.set(cx + mood.keyFrom[0] * 2, mood.keyFrom[1] * 2, cz + mood.keyFrom[2] * 2);
    const half = Math.max(v.w * U, v.h * U * SZ) * 0.5 + 4;
    sc.left = -half;
    sc.right = half;
    sc.top = half;
    sc.bottom = -half;
    sc.updateProjectionMatrix();
    // snap the camera: a new room should not start with a pan from the old one
    focus.set(Number.NaN, 0, 0);
    // (and the picture starts as it should be, no cross-fade in from the other one)
    gridMix = -1;
  }

  // ---- camera rig ----
  const focus = new THREE.Vector3(Number.NaN, 0, 0);
  const noise = createNoise2D();
  let blend = 1;
  /** The wheel's zoom (1: the whole room, as the 2D view frames it) and where the view is on its way there. */
  let zoom = 1, zoomNow = 1;
  let orbitYaw = 0, orbitPitch = 0;
  let yaw = 0;
  let width = 1, height = 1;
  /**
   * At rest (the home view: no turn, tip, zoom, shake or opening swoop) the room is drawn on its art's grid
   * (roomgrid.ts); moving, at full resolution. How much of the picture is the grid one (0..1, cross-faded; -1:
   * take whichever it should be at once), and whether the view is at rest this frame.
   */
  let gridMix = -1, atRest = false;
  let grid: RoomGrid | null = null;
  /** At rest in the 2D view's own framing (the whole room, where the 2D canvas has it): where that canvas is. */
  const flatCanvas: FlatCanvas = { left: 0, top: 0, k: 1, view: { x: 0, y: 0, w: 1, h: 1 } };
  let onFlat = false;

  const flatAt = { cx: 0, cy: 0, k: 0 };
  /**
   * How the 2D canvas frames the current room: rows of art visible in the
   * stage height, and the art point that sits at the stage centre.
   */
  function flatFrame(v: { x: number; y: number; w: number; h: number }): { rows: number; cx: number; cy: number; midX: number; midY: number } {
    const k = flatAt.k || Math.min(width / 960, height / 640); // css scale of the 2D canvas
    const s = Math.min(960 / v.w, 640 / v.h) * k; // art px -> css px
    const midX = v.x + v.w / 2, midY = v.y + v.h / 2;
    const ox = flatAt.k ? width / 2 - flatAt.cx : 0, oy = flatAt.k ? height / 2 - flatAt.cy : 0;
    return { rows: height / s, cx: midX + ox / s, cy: midY + oy / s, midX, midY };
  }

  /**
   * Where the middle of the view may be along one axis of the art (px), with `span` px of art across the view, so
   * no void shows past the room's edges (`lo`, `size`): zoomed in past the room's size it stays `span` / 2 inside
   * them; with the whole room in view, anywhere that keeps all of it in view.
   */
  function inRoom(c: number, span: number, lo: number, size: number): number {
    return span >= size ? clamp(c, lo + size - span / 2, lo + span / 2) : clamp(c, lo + span / 2, lo + size - span / 2);
  }

  function placeCamera(s: FrameState): void {
    if (!cur) return;
    const v = cur.view;
    const aspect = width / height;
    const flat = flatFrame(v);
    // The live framing is the 2D view's: the whole room, the same art point in the middle of the stage, on a
    // desktop and on a phone, so the switch changes the look and not the picture's size or place. The wheel
    // zooms in from there (eased; at once under reduced motion) and then the view follows the player, never
    // past the room's edges. (Before, it showed 318 rows wherever the room was: the gym's back wall and the
    // front rows of every other room were cut at the spawn, and on a phone the sides, with void above.)
    zoomNow = REDUCED ? zoom : zoomNow + (zoom - zoomNow) * damp(9, s.dt);
    if (Math.abs(zoom - zoomNow) < 1e-4) zoomNow = zoom;
    const liveRows = flat.rows / zoomNow, liveCols = liveRows * aspect;
    // (the player's middle, 26 px over the feet; with the whole room in view, the 2D view's middle)
    // (a room that just fits, as on an upright phone, counts as in view: its width less a hair of rounding)
    const tx = inRoom(liveCols >= v.w - 1e-6 ? flat.cx : s.player.x, liveCols, v.x, v.w);
    const ty = inRoom(liveRows >= v.h - 1e-6 ? flat.cy : s.player.y - 26, liveRows, v.y, v.h);
    const wantX = tx * U, wantZ = ty * U * SZ;
    if (Number.isNaN(focus.x)) focus.set(wantX, 0, wantZ);
    const f = damp(5.5, s.dt);
    // (eased, and held inside the room as it eases: no void while the zoom or the player moves either)
    focus.x = inRoom((focus.x + (wantX - focus.x) * f) / U, liveCols, v.x, v.w) * U;
    focus.z = inRoom((focus.z + (wantZ - focus.z) * f) / (U * SZ), liveRows, v.y, v.h) * U * SZ;
    // (and lands on it: the last fiftieth of a px of an ease is no move, and at home the view is the 2D view's)
    if (Math.abs(wantX - focus.x) < 0.02 * U) focus.x = wantX;
    if (Math.abs(wantZ - focus.z) < 0.02 * U * SZ) focus.z = wantZ;

    // opening: start wide and high, settle onto the player (not under reduced motion: no swing or pull-out)
    const io = REDUCED ? 0 : 1 - smooth(clamp(s.intro, 0, 1));
    const b = smooth(blend);
    const rows = lerp(flat.rows, liveRows * (1 + io * 0.55), b);
    const fx = lerp(flat.cx * U, focus.x, b), fz = lerp(flat.cy * U * SZ, focus.z, b);
    // gentle parallax: the camera swings a little as you cross the room, and drifts (a room's `sway` scales both;
    // at 0 the view at rest is the art's own: any turn or tip shifts the picture off the drawing)
    const sway = REDUCED ? 0 : (ROOM_DEFS[cur.key].sway ?? 1);
    const side = clamp((s.player.x - flat.midX) / (v.w / 2), -1, 1);
    const wantYaw = (-side * 0.055 + noise(s.time * 0.07, 3.1) * 0.012) * sway;
    yaw += (wantYaw - yaw) * damp(2.2, s.dt);
    // (the tail of a drag's spring back, a turn or tip this small (under half a room px anywhere in the room),
    // eases onto none: the view lands on the home pose and the room on its art's grid. Eased, as speed and place
    // run on from the spring's: cut off at REST_TURN, the picture jumped most of a device px in one frame)
    const settle = (a: number): number => {
      const t = Math.abs(a) / REST_TURN;
      if (t >= 1) return a;
      const e = a * t * t * (3 - 2 * t);
      return Math.abs(e) < REST_TURN * 1e-3 ? 0 : e;
    };
    const yawNow = (settle(yaw + orbitYaw) + io * 0.22) * b;
    const pitch = PITCH + (settle(orbitPitch + noise(s.time * 0.05, 9.7) * 0.006 * sway) + io * 0.16) * b;
    const shaking = s.shake > 0 && !REDUCED;
    atRest = yawNow === 0 && pitch === PITCH && zoomNow === 1 && io === 0 && !shaking;
    onFlat = atRest && flatAt.k > 0 && Math.abs(fx / U - flat.cx) < 1e-3 && Math.abs(fz / (U * SZ) - flat.cy) < 1e-3;
    if (onFlat) {
      flatCanvas.left = flatAt.cx - 480 * flatAt.k;
      flatCanvas.top = flatAt.cy - 320 * flatAt.k;
      flatCanvas.k = flatAt.k;
      flatCanvas.view = v;
    }

    // no perspective: `rows` px of the art fill the view's height at every depth
    const half = (rows * U) / 2;
    camera.top = half;
    camera.bottom = -half;
    camera.left = -half * aspect;
    camera.right = half * aspect;
    const dist = ROOM_EYE;
    camera.near = dist - 45;
    camera.far = dist + 90;
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    camera.position.set(fx + Math.sin(yawNow) * cp * dist, sp * dist, fz + Math.cos(yawNow) * cp * dist);
    camera.up.set(0, 1, 0);
    camera.lookAt(fx, 0, fz);
    // shake: smooth noise, not per-frame random, and off for reduced motion
    if (shaking) {
      const k = s.shake * s.shake * b;
      const t = s.time * 34;
      camera.position.x += noise(t, 0.3) * 0.2 * k;
      camera.position.y += noise(t, 5.7) * 0.2 * k;
      camera.rotation.z += noise(t, 11.1) * 0.02 * k;
    }
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }

  function light(s: FrameState): void {
    if (!cur) return;
    const mood = ROOM_DEFS[cur.key].mood;
    const b = smooth(blend);
    // flat (b = 0): pure white ambient reproduces the 2D art exactly
    ambient.intensity = lerp(Math.PI, mood.ambientIntensity * Math.PI, b);
    ambient.color.set(mood.ambient).lerp(new THREE.Color(0xffffff), 1 - b);
    hemi.intensity = mood.hemiIntensity * Math.PI * b * 0.5;
    key.intensity = mood.keyIntensity * Math.PI * b * 0.5;
    for (const L of cur.lights) {
      let k = b;
      if (L.def.when === "tv") k *= s.tvKey ? 1 : 0;
      if (L.def.when === "music") k *= s.musicOn ? 0.35 + s.musicLevel * 1.3 : 0;
      if (L.def.when === "door") k *= s.door;
      if (L.def.flicker && !REDUCED) k *= 1 + noise(s.time * (L.def.when === "tv" ? 7 : 1.7), L.def.x) * L.def.flicker;
      L.light.intensity = L.base * k;
      if (L.glow) L.glow.material.opacity = L.glowBase * k;
    }
    for (const p of cur.pieces) for (const c of p.children) if (c.userData.flat) ((c as THREE.Mesh).material as THREE.Material).opacity = 0.34 * b;
    bloom.intensity = 0.6 * b;
  }

  function syncActors(s: FrameState): void {
    const b = smooth(blend);
    const faceYaw = (yaw + orbitYaw) * b;
    CharActor.blend = b;
    playerActor.update(s.player.char, s.player.x, s.player.y, s.player.dir, s.player.moving, s.player.frame, faceYaw, s.dt);
    while (npcActors.length < s.npcs.length) {
      const a = new CharActor();
      npcActors.push(a);
      actors.add(a.group);
    }
    npcActors.forEach((a, i) => {
      const n = s.npcs[i];
      a.group.visible = !!n;
      if (n) a.update(n.char, n.x, n.y, n.dir, n.moving, n.frame, faceYaw, s.dt);
    });
    while (petActors.length < s.pets.length) {
      const a = new PetActor();
      petActors.push(a);
      actors.add(a.group);
    }
    petActors.forEach((a, i) => {
      const p = s.pets[i];
      a.group.visible = !!p;
      if (p) a.update(p.kind, p.x, p.y, p.state, p.frame, p.w, p.h, faceYaw, s.dt);
    });
    const spk = s.objs.find((o) => o.sprite === "speaker");
    speaker.group.visible = !!spk;
    if (spk) {
      const bob = s.musicOn ? Math.sin(s.time * 9) * (0.5 + s.musicLevel * 1.6) : 0;
      speaker.update(spk.x, spk.y, s.musicOn ? Math.floor(s.musicT * 8) : 0, bob);
    }
    tv.update(s.room === "lounge" ? s.tvKey : null, s.tvT);
    const btn = s.objs.find((o) => o.type === "redbutton");
    button.group.visible = !!btn;
    if (btn) button.update(btn.x, btn.y, s.btnDown, s.time);
    marker.visible = !!s.marker && blend > 0.5;
    if (s.marker) {
      // (where the 2D view has it, game.ts: its top `off` over the feet, 9 px tall, bobbing 3 px down and up)
      const bob = Math.sin(s.time * 4.2) * 3;
      marker.position.set(s.marker.x * U, (s.marker.off - 4.5 - bob) * U * SY, s.marker.y * U * SZ + 0.05);
    }
    showFloorMark(goal, s.goal);
    if (s.goal) goal.position.set(s.goal.x * U, goal.position.y, s.goal.y * U * SZ);
  }

  // ---- the island ----
  let yard: Yard | null = null;
  let yardReady: Promise<void> | null = null;
  let inYard = false;
  let yardYaw = 0, yardPitch = 0, yardZoom = 1;
  const yardFocus = new THREE.Vector3(Number.NaN, 0, 0);
  const yardLook = new THREE.Vector3();
  /** Eased camera extras on the island: pull-back, lead toward where you are heading, sprint, a spot an activity asked for. */
  const yardEase = { zoom: 1, leadX: 0, leadZ: 0, run: 0, asked: false };
  /** Whether this trip outside opens with the swoop in, and whether a trip has (once a visit). */
  let yardSwoop = false, yardSwooped = false;
  /** The rules' arrival runs this long (yard/index.ts step); the swoop in is over in SWOOP_S. */
  const ARRIVE_S = 2.2, SWOOP_S = 1.2;
  /** The height the view is gliding to (it follows the ground only in steps of a third of a tile), and its speed. */
  const yardLift = { to: 0, v: 0 };
  /**
   * The island's zoom: device px to a texel, the whole number it is heading for, where it is now and
   * where it set out from (it glides there in a fifth of a second, eased, and settles on the whole
   * number: only during the glide are some texels a pixel wider than others), and how much of a zoom
   * step the wheel or a pinch has asked for so far.
   */
  const yardScale = { to: 0, now: 0, from: 0, t: 1, ask: 0 };
  /** How long a zoom step glides, seconds. */
  const ZOOM_GLIDE = 0.2;
  /** The island's camera has no perspective (pixel.ts): the eye this far back from what it looks at. */
  const YARD_EYE = 40;
  const bufSize = new THREE.Vector2();
  /** The island's 2D mode: draws the same scene as a flat pixel picture. */
  let flat: Flat | null = null;
  let yardFlat = 0;
  /** Out on the island: every device pixel, no post chain (see applySize). */
  let yardFull = false;
  /** The 3D island's pixel picture (the flat view has its own). */
  let pixel: PixelPass | null = null;
  const pixFrame: PixelFrame = { w: 2, h: 2, scale: 1, offset: new THREE.Vector2() };
  /** The offset the 3D picture is scaled up with, the figure's rounding taken up (renderYard). */
  const yardTake = new THREE.Vector2();
  /**
   * Where the ground stood last frame (texels: the camera's place across and up the screen plus what was taken up
   * of the figure's rounding), the camera's place then, and the grid's pin then (see renderYard's take); and how far
   * the one-way scroll held the ground off the take then (lu, lv, texels) and the take's share then (k).
   */
  const yardRoll = { u: 0, v: 0, ax: 0, ay: 0, pin: new THREE.Vector3(), ok: false, lu: 0, lv: 0, k: 1 };
  const yardCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.5, 200);
  /** Where the 3D island's texel grid is pinned, and the view's turn last frame (frameOrtho's anchor). */
  const yardPivot = new THREE.Vector3();
  const yardTurn = { yaw: 0, pitch: 0, still: true, squeeze: 1 };
  const pinR = new THREE.Vector3(), pinU = new THREE.Vector3(), pinF = new THREE.Vector3(), pinD = new THREE.Vector3();
  /**
   * Pins the grid at `look` as the view starts to turn: moved from the old pin by whole texels across and up the
   * screen as last drawn (and any way along the view), so the grid's offset is the same as it was. Set at the nearest
   * world texel instead, the offset changed by a part of a texel in that frame, and the ground jumped up to 2 px under
   * the figure, or a whole texel and back where the figure's rounding went over the edge and back (-4 px then +5 px)
   * in the first frame of a swap to the flat view or of a turn.
   */
  function repin(look: THREE.Vector3): void {
    if (!yardRoll.ok) {
      yardPivot.set(Math.round(look.x * 16) / 16, Math.round(look.y * 16) / 16, Math.round(look.z * 16) / 16);
      return;
    }
    pinR.setFromMatrixColumn(yardCam.matrixWorld, 0).normalize();
    pinU.setFromMatrixColumn(yardCam.matrixWorld, 1).normalize();
    pinF.setFromMatrixColumn(yardCam.matrixWorld, 2).normalize();
    pinD.subVectors(look, yardPivot);
    const tx = 1 / 16, ty = tx * yardTurn.squeeze;
    yardPivot
      .addScaledVector(pinR, Math.round(pinD.dot(pinR) / tx) * tx)
      .addScaledVector(pinU, Math.round(pinD.dot(pinU) / ty) * ty)
      .addScaledVector(pinF, pinD.dot(pinF));
  }
  function ensureYard(parts?: YardParts): Yard {
    if (!yard) {
      yard = createYard(coarse ? 14000 : 52000, coarse ? 1024 : 2048, parts);
      flat = createFlat(renderer, yard);
      pixel = new PixelPass(renderer);
    }
    return yard;
  }
  function renderYard(s: FrameState, y: YardFrame): void {
    const Y = ensureYard();
    if (!inYard) {
      inYard = true;
      flat!.reset();
      tone.mode = ToneMappingMode.NEUTRAL;
      renderPass.mainScene = Y.scene;
      yardFocus.set(Number.NaN, 0, 0);
      yardRoll.ok = false;
      // (the swoop in plays on the first trip out of a visit only; after that you are simply outside)
      yardSwoop = !yardSwooped;
      yardSwooped = true;
    }
    const aspect = width / height;
    const px = s.player.x / 32, pz = s.player.y / 32;
    const afloat = y.boat.aboard;
    const gy = afloat ? 0.1 : (y.feet ?? YL.groundAt(px, pz));
    // on the water the camera pulls back and leads the bow; sprinting leads a little too; an activity can ask for its own spot
    const ask = y.look;
    const lead = REDUCED ? 0 : afloat ? Math.min(3.2, y.boat.speed * 0.45) : yardEase.run * 1.1;
    yardEase.run += ((!afloat && y.gait === "run" ? 1 : 0) - yardEase.run) * damp(3, s.dt);
    yardEase.leadX += (Math.sin(y.heading) * lead - yardEase.leadX) * damp(1.5, s.dt);
    yardEase.leadZ += (Math.cos(y.heading) * lead - yardEase.leadZ) * damp(1.5, s.dt);
    // (an upright phone is already a long way back: pull out half as far there)
    const zoomTo = ask ? ask.zoom : afloat ? 1 + (0.24 + (REDUCED ? 0 : Math.min(1, y.boat.speed / 6.5) * 0.3)) * (aspect < 1 ? 0.5 : 1) : 1;
    const fx = ask ? ask.x : px + yardEase.leadX, fz = ask ? ask.z : pz + yardEase.leadZ;
    // reduced motion: cut to the new framing instead of gliding there
    const cut = Number.isNaN(yardFocus.x) || (REDUCED && !!ask !== yardEase.asked);
    yardEase.asked = !!ask;
    if (cut) {
      yardFocus.set(fx, gy + 1.25, fz);
      yardEase.zoom = zoomTo;
      yardLift.to = gy + 1.25;
      yardLift.v = 0;
    }
    yardEase.zoom += (zoomTo - yardEase.zoom) * (REDUCED ? 1 : damp(ask ? 2.6 : 1.8, s.dt));
    const f = damp(ask ? 3.4 : 7, s.dt);
    yardFocus.x += (fx - yardFocus.x) * f;
    yardFocus.z += (fz - yardFocus.z) * f;
    // The view does not ride every rise and dip of the ground underfoot (as the flat view): following it, the whole
    // picture stepped a texel up and back as you walked a level line over a hump. It moves once the ground has risen
    // or fallen a third of a tile, and glides there (a spring with no overshoot); in between, the figure climbs.
    if (Math.abs(gy + 1.25 - yardLift.to) > 0.34) yardLift.to = gy + 1.25;
    const ldt = Math.min(s.dt, 0.05);
    yardLift.v += (25 * (yardLift.to - yardFocus.y) - 10 * yardLift.v) * ldt;
    yardFocus.y += yardLift.v * ldt;
    if (!yardFull) {
      yardFull = true;
      applySize();
    }
    renderer.getDrawingBufferSize(bufSize);
    // arriving the first time: the camera starts high and a little wide, then settles behind the player (y.arrive
    // runs to 1 over ARRIVE_S seconds; the swoop is over in SWOOP_S)
    const io = REDUCED || !yardSwoop ? 0 : 1 - smooth(clamp((y.arrive * ARRIVE_S) / SWOOP_S, 0, 1));
    const fishing = y.fishing ? 1 : 0;
    /*
      The zoom. A texel is as big as a pixel of the lounge's art on screen (pixel.ts islandTexel), and
      the zoom (the wheel, the canoe's pull-back, an activity's framing) moves between whole numbers of
      device pixels to a texel, so a texel is always a hard square: it eases from one to the next.
    */
    const cssScale = flatAt.k || Math.min(width / 960, height / 640), dpr = renderer.getPixelRatio();
    const base = islandTexel(cssScale, dpr);
    const want = (base * yardZoom) / (yardEase.zoom * (1 - fishing * 0.12));
    const nextScale = clamp(Math.round(want), 2, 14);
    if (!yardScale.to) {
      yardScale.to = yardScale.now = nextScale;
      yardScale.t = 1;
    } else if (Math.abs(want - yardScale.to) > 0.62 && nextScale !== yardScale.to) {
      yardScale.from = yardScale.now;
      yardScale.to = nextScale;
      yardScale.t = REDUCED ? 1 : 0;
    }
    if (yardScale.t < 1) yardScale.t = Math.min(1, yardScale.t + s.dt / ZOOM_GLIDE);
    // (eased out: it answers the wheel at once and slows into place)
    yardScale.now = yardScale.t >= 1 ? yardScale.to : yardScale.from + (yardScale.to - yardScale.from) * (1 - Math.pow(1 - yardScale.t, 3));
    // (the swoop in only tips and turns the view: the texel keeps its size the whole way. Pulled out in whole
    // steps, it grew from 3 to 4 device px in one frame part way in, a third of the picture's size at once)
    const scale3 = yardScale.now;
    // (the camera can be tipped up or down a little; much flatter than this the ground squeezes to nothing)
    const pitch = clamp(YARD_PITCH + Math.max(-0.2, yardPitch) + io * 0.34, 0.42, 1.12);
    // (no idle drift: any turn redraws every texel, and the pixel picture would crawl while you stand still)
    const yawNow = yardYaw + y.swing + io * 0.55;
    // look a little past the player, toward where the fishing float is
    yardLook.copy(yardFocus);
    if (y.fishing) {
      // upright phones: lift the float clear of the prompt
      const bx = y.fishing.bobber.x - px, bz = y.fishing.bobber.z - pz, bl = Math.hypot(bx, bz) || 1, past = aspect < 1 ? 2.8 : 0.8;
      yardLook.x += (bx / bl) * past;
      yardLook.z += (bz / bl) * past;
    }
    if (y.shake > 0 && !REDUCED) {
      // a knock: a few texels of noise-driven shake, gone within a second
      const amt = y.shake * y.shake;
      yardLook.x += noise(s.time * 23, 1.3) * amt * 0.16;
      yardLook.y += noise(s.time * 23, 7.7) * amt * 0.16;
    }

    // 2D mode: the flat view frames the scene its own way (and, between the modes, hands this camera a pose part of the way there)
    const fl = flat!.begin({ y, player: s.player, time: s.time, dt: s.dt, look: yardLook, yaw: yawNow, pitch, scale3, width, height, scale: cssScale, dpr, blend, mix: yardFlat });
    // the 3D picture is pixel art too: no perspective, the eye on whole texels, the picture drawn small (pixel.ts)
    // (the texel grid is pinned where the view stands when it starts to turn: turning, the texels round
    // the player hold still and only those further out step; sliding, the pin never moves)
    if (fl.yaw !== yardTurn.yaw || fl.pitch !== yardTurn.pitch) {
      if (yardTurn.still) repin(fl.look);
      yardTurn.still = false;
    } else yardTurn.still = true;
    yardTurn.yaw = fl.yaw;
    yardTurn.pitch = fl.pitch;
    yardTurn.squeeze = fl.squeeze;
    frameOrtho(yardCam, fl.look, fl.yaw, fl.pitch, fl.scale, fl.squeeze, YARD_EYE, bufSize.x, bufSize.y, pixFrame, yardPivot);
    Y.ring(s.goal ? s.goal.frame : -1, s.goal?.x, s.goal?.y);
    Y.update(y, s.player, s.time, s.dt, fl.yaw, fl.sun ?? yardFocus, yardCam, pixFrame);
    // The figure stands on whole texels of the small picture (charpixel.ts): with the eye's fraction put back
    // as the picture is scaled up, the ground slid smoothly under a figure that stepped a texel at a time, and
    // it shook against the ground as it walked. As the flat view does (flat.ts takeUp), the picture takes up
    // the figure's rounding: the figure moves smoothly across the screen, the ground steps under it a texel
    // at a time. (Eased in over the end of the swap from the flat view, which has its own, so the picture
    // never moves in one frame.)
    // (The figure's own rounding, as charpixel.ts made it while drawing: worked out here from the feet, it was off by
    // a texel for part of each texel the figure crossed going up the screen, since the figure is rounded at a row
    // part way up its body, and the figure shook a texel up and down on screen walking north.)
    //
    // And the ground never moves against the way the view is going. Setting off, the view lags the figure: taken up
    // whole, the ground slid a pixel or two along with the figure and jumped back a texel each time the figure
    // crossed one (+1, -3, +2, -3 px a frame). So the ground holds where it was until what it would take up carries
    // it the view's way: it scrolls one way only, a part of a texel at a time, while the figure steps out ahead a
    // texel at a time; once the view has caught up the ground steps whole texels under a still figure.
    // ((1 - 0.8) / 0.2 is a hair under 1)
    const takeK = clamp((fl.live - 0.8) / 0.2 + 1e-9, 0, 1);
    const roll = yardRoll, grid = pixFrame.grid!;
    const ax = grid.x + pixFrame.w / 2 + pixFrame.offset.x, ay = grid.y + pixFrame.h / 2 + pixFrame.offset.y;
    const rolls = roll.ok && yardTurn.still && takeK >= 1 && s.dt < 0.1 && roll.pin.equals(yardPivot);
    flat!.draw(() => {
      pixel!.draw(Y.scene, yardCam, pixFrame.w, pixFrame.h, (Y.scene.fog as THREE.Fog).color);
      const sn = takeK > 0 ? pixelSnap(Y.figure) : null;
      const bu = ax + (sn ? sn.x * takeK : 0), bv = ay + (sn ? sn.y * takeK : 0);
      let u = bu, v = bv;
      if (rolls) {
        u = scrollOneWay(roll.u, u, ax - roll.ax);
        v = scrollOneWay(roll.v, v, ay - roll.ay);
      } else if (roll.ok && s.dt < 0.1) {
        // What the one-way scroll was holding back (up to a texel, left from walking or from just stopping) is not
        // let go all at once: the picture jumped 2-5 px down or across in the first frame of a swap to the flat
        // view. In a swap it goes out with the take; while the view turns it is kept.
        const q = takeK < roll.k ? takeK / roll.k : 1;
        u += roll.lu * q;
        v += roll.lv * q;
      }
      roll.lu = u - bu;
      roll.lv = v - bv;
      roll.k = takeK;
      roll.u = u;
      roll.v = v;
      roll.ax = ax;
      roll.ay = ay;
      roll.pin.copy(yardPivot);
      roll.ok = true;
      yardTake.set(pixFrame.offset.x + u - ax, pixFrame.offset.y + v - ay);
      pixel!.present(pixFrame.scale, yardTake, 1);
    });
    watchdog();
  }
  function leaveYard(): void {
    if (!inYard) return;
    inYard = false;
    renderPass.mainScene = scene;
    if (yardFull) {
      yardFull = false;
      applySize();
    }
    tone.mode = ToneMappingMode.LINEAR;
    bloom.luminanceMaterial.threshold = ROOM_GLOW;
    focus.set(Number.NaN, 0, 0);
  }

  // ---- adaptive quality: drop resolution if frames run long ----
  // A frame over 20 ms has missed a 60 Hz refresh (a 120 Hz screen running at 60 is fine).
  // When a third of the last 90 frames did, draw fewer pixels, a step at a time.
  // (`count` false: a room drawn on its art's grid, cheap whatever the resolution: its frames do not count)
  let slow = 0, fast = 0, lastT = 0;
  function watchdog(count = true): void {
    const now = performance.now();
    const ms = lastT ? now - lastT : 16;
    lastT = now;
    if (!count) return;
    if (ms > 20 && ms < 250) slow++;
    else fast++;
    if (slow + fast < 90) return;
    if (slow > 30) {
      // First the multisampling goes; then the resolution, a whole share of the device's pixels at a time, so the
      // canvas is still scaled up by a whole number (a 2x phone 2 -> 1, a 1x screen 1 -> 0.5): at 1.75 or 1.5 on a 2x
      // phone its art pixels came out soft and uneven again.
      if (composer.multisampling > 0) composer.multisampling = 0;
      else {
        const next = dpr / (Math.round(dpr / pixelRatio) + 1);
        if (next >= 0.5) {
          pixelRatio = next;
          applySize();
        }
      }
    }
    slow = fast = 0;
  }

  function applySize(): void {
    // The island is drawn small and scaled up with hard pixel edges (both views):
    // it wants every device pixel, and the resolution cap (there for the rooms' 3D look's cost) does not apply.
    renderer.setPixelRatio(yardFull ? Math.min(window.devicePixelRatio || 1, 3) : pixelRatio);
    renderer.setSize(width, height, false);
    if (!yardFull) composer.setSize(width, height);
  }

  const proj = new THREE.Vector3(), tmpLook = new THREE.Vector3();
  const sightA = new THREE.Vector3(), sightB = new THREE.Vector3(), onBuf = new THREE.Vector2();
  /** The island's ground or water (its level 0) under (x, z), and how fine the line of sight is searched for it (tiles). */
  const yardFloor = (x: number, z: number): number => Math.max(0, YL.groundAt(x, z));
  const SIGHT_STEP = 0.2;
  /**
   * The house stands about this high over its ground (tiles). The line of sight stops on it: a click on a wall is
   * for the foot of that wall, not for the grass the wall hides. (Not while the house is seen through: then the
   * player is behind it, and so is the ground he clicks.)
   */
  const HOUSE_TOP = 5;
  const api: View3D = {
    render(s) {
      if (s.yard) {
        renderYard(s, s.yard);
        return;
      }
      leaveYard();
      show(s.room);
      if (!cur) return;
      placeCamera(s);
      light(s);
      syncActors(s);
      // At rest the room is drawn on its art's grid (roomgrid.ts): a texel to an art pixel, scaled up hard edged,
      // the 2D picture's own pixels. Moving (a drag, the wheel's zoom, a shake, the opening) it is drawn at full
      // resolution: turned, a texel to an art pixel breaks the floor's thin diagonals into loose dashes and pixels
      // flicker as the view turns. The two cross-fade as the view comes to rest or sets off.
      // (dev: window.__roomGrid true / false holds one picture or the other)
      const hold = (globalThis as { __roomGrid?: boolean }).__roomGrid;
      const want = hold ?? atRest;
      gridMix = gridMix < 0 ? (want ? 1 : 0) : clamp(gridMix + (want ? s.dt / GRID_IN : -s.dt / GRID_OUT), 0, 1);
      const m = smooth(gridMix);
      if (m < 1) composer.render(s.dt);
      if (m > 0) {
        grid ??= new RoomGrid(renderer);
        grid.frame(camera);
        // (a pet's stand-in card, until its figure has come, and the hand that pets it: drawn over at full resolution)
        const cards: THREE.Object3D[] = [];
        for (const a of petActors) if (a.group.visible) cards.push(...a.cards);
        // (and the "use me" marker, a smear of texels on the grid: drawn over the finished picture, sharp)
        grid.draw(scene, [...cards, marker]);
        if (cards.length) grid.drawOver(scene, camera, CARD_LAYER);
        grid.present(m, onFlat ? flatCanvas : null);
        if (marker.visible) grid.drawTop(scene, camera, MARKER_LAYER);
      }
      watchdog(m < 1);
    },
    resize() {
      width = Math.max(1, stage.clientWidth);
      height = Math.max(1, stage.clientHeight);
      applySize();
    },
    setBlend(v) {
      blend = clamp(v, 0, 1);
    },
    setFlatFrame(cx, cy, scale) {
      flatAt.cx = cx;
      flatAt.cy = cy;
      flatAt.k = scale;
    },
    warm(room) {
      ensure(room);
    },
    prepare(room) {
      const task = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
      return task()
        .then(() => ensureInTasks(room))
        .then(() => show(room))
        .then(task)
        .then(() => {
          if (!cur) return;
          // (into a small target: the room is drawn into the post chain's buffer, linear and untoned,
          // and a program compiled for the screen would be a different one, compiled again on the first frame)
          const into = new THREE.WebGLRenderTarget(1, 1);
          return compileInSteps(renderer, scene, camera, into).finally(() => into.dispose());
        })
        .catch((err) => {
          console.error("3D room failed to prepare", err);
        });
    },
    zoomBy(f) {
      if (inYard && yardScale.to) {
        // a texel grows or shrinks a whole device pixel at a time: one notch of the wheel is one step,
        // and smaller moves (a trackpad, a pinch) add up until they make half of one
        yardScale.ask += Math.log(f);
        const dir = Math.sign(yardScale.ask), to = yardScale.to;
        if (Math.abs(yardScale.ask) >= Math.log((to + 1) / to) * 0.5) {
          yardScale.ask = 0;
          yardZoom = clamp((yardZoom * Math.max(2, to + dir)) / to, YARD_ZOOM_MIN, YARD_ZOOM_MAX);
        }
      } else if (inYard) yardZoom = clamp(yardZoom * f, YARD_ZOOM_MIN, YARD_ZOOM_MAX);
      // (a room: in from the whole room, never out past it)
      else zoom = clamp(zoom * f, 1, ZOOM_MAX);
    },
    setOrbit(y, p) {
      orbitYaw = y;
      orbitPitch = p;
    },
    project(px, py, hPx = 0) {
      proj.set(px * U, hPx * U * SY, py * U * SZ).project(camera);
      return { x: (proj.x * 0.5 + 0.5) * width, y: (-proj.y * 0.5 + 0.5) * height };
    },
    pick(sx, sy) {
      const nx = (sx / width) * 2 - 1, ny = 1 - (sy / height) * 2;
      sightA.set(nx, ny, -1).unproject(camera);
      sightB.set(nx, ny, 1).unproject(camera);
      const fall = sightA.y - sightB.y;
      if (fall < 1e-6) return null;
      const t = sightA.y / fall;
      return { x: (sightA.x + (sightB.x - sightA.x) * t) / U, y: (sightA.z + (sightB.z - sightA.z) * t) / (U * SZ) };
    },
    pickYard(sx, sy) {
      if (!inYard || !flat || !pixel) return null;
      renderer.getDrawingBufferSize(onBuf);
      const fx = (sx / width) * onBuf.x, fy = (1 - sy / height) * onBuf.y;
      if (!(yardFlat >= 0.5 ? flat.ray(fx, fy, sightA, sightB) : pixel.ray(fx, fy, sightA, sightB))) return null;
      // down the line of sight, a step at a time, to the first point at or under the ground; then halved in to it
      const len = sightA.distanceTo(sightB), dir = sightB.sub(sightA).divideScalar(len || 1);
      if (dir.y > -1e-3) return null;
      const house = yardShared.uFadeHouse.value < 0.5 ? HOUSE_TOP : 0;
      const clear = (t: number): boolean => {
        const x = sightA.x + dir.x * t, z = sightA.z + dir.z * t;
        return sightA.y + dir.y * t > yardFloor(x, z) + (house && YL.inHouse(x, z) ? house : 0);
      };
      // (nothing out there stands 40 tiles high: the search starts no higher)
      let before = Math.max(0, (sightA.y - 40) / -dir.y);
      for (let t = before; t <= len; before = t, t += SIGHT_STEP) {
        if (clear(t)) continue;
        let over = before, under = t;
        for (let i = 0; i < 8; i++) {
          const m = (over + under) / 2;
          if (clear(m)) over = m;
          else under = m;
        }
        return { x: sightA.x + dir.x * under, z: sightA.z + dir.z * under };
      }
      return null;
    },
    projectYard(x, z, up) {
      if (!inYard || !flat || !pixel) return null;
      proj.set(x, yardFloor(x, z) + up, z);
      if (!(yardFlat >= 0.5 ? flat.spot(proj, onBuf) : pixel.spot(proj, onBuf))) return null;
      const at = { x: onBuf.x, y: onBuf.y };
      renderer.getDrawingBufferSize(onBuf);
      return { x: (at.x / onBuf.x) * width, y: (1 - at.y / onBuf.y) * height };
    },
    prepareYard() {
      if (!yardReady) {
        // (built once the door's veil is on screen and falling, and a part at a time, a task apart: built
        // all at once, in the same task as the door, the island held the page a tenth of a second and froze
        // the room on screen before the veil came)
        let Y: Yard;
        const between = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
        // (both views' programs: the first switch between them should not stop to compile)
        yardReady = new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 0))))
          .then(() => (yard ? undefined : buildYardParts(coarse ? 14000 : 52000, between)))
          .then((parts) => (Y = ensureYard(parts)).ready)
          .then(() => {
            // (compiled as they are drawn: into the pixel pass's small target, which has no tone mapping
            // and linear colour. Compiled for the screen instead, every program was a different one, and
            // the first frame outside compiled them all over again, one after another: two seconds)
            // (a few at a time, a task apart, behind the door's veil: all in one go held the page up a third of a second)
            const into = new THREE.WebGLRenderTarget(1, 1);
            frameOrtho(yardCam, tmpLook.set(YL.DOOR.x, 1.25, YL.DOOR.z + 2), 0, YARD_PITCH, 4, 1, YARD_EYE, 64, 64, pixFrame);
            return flat!
              .warm(into)
              .then(() => compileInSteps(renderer, Y.scene, yardCam, into))
              .finally(() => into.dispose());
          })
          .then(() => pixel!.warm())
          .catch((err) => {
            console.error("island failed to load", err);
          });
      }
      return yardReady;
    },
    setYardCam(y, p) {
      yardYaw = y;
      yardPitch = p;
    },
    setYardFlat(v) {
      yardFlat = v;
    },
    dispose() {
      flat?.dispose();
      pixel?.dispose();
      grid?.dispose();
      builds.forEach((b) => b.dispose());
      composer.dispose();
      renderer.dispose();
    },
  };
  api.resize();
  return api;
}
