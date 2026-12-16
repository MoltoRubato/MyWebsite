/* ============================================================
   VIEW3D / ACTORS — everything that moves inside a room: the
   player, NPCs and pets (jointed figures built from their
   sprites and drawn as pixel art, see charpixel), the jukebox
   speaker, the TV picture, the red button and the "you can use
   this" marker.
   ============================================================ */
import * as THREE from "three";
import { asset } from "../asset";
import type { Dir } from "../core/types";
import * as A from "../assets";
import * as PX from "./pixels";
import { SY, SZ, U, footShadow, pixelMaterial, pixelTexture, readBitmap } from "./materials";
import { PET, petCell } from "../sprites";
import { createNoise2D } from "simplex-noise";
import { dirYaw, newAnimState, stepAnim, type AnimState, type Gait } from "./charanim";
import { CharRig, ditherFade, getRigModel } from "./charrig";
import { PixelFigure, VIEW_ELEVATION } from "./charpixel";
import { figureLight } from "./yard/cel";
import { modelGeometry, type Block } from "./models";
import { SPEAKER } from "./roomdefs";

const quadGeo = (w: number, h: number): THREE.BufferGeometry => {
  // origin at bottom centre, facing +z
  const g = new THREE.PlaneGeometry(w, h);
  g.translate(0, h / 2, 0);
  return g;
};
function setUV(geo: THREE.BufferGeometry, u0: number, v0: number, u1: number, v1: number): void {
  // PlaneGeometry vertex order: top-left, top-right, bottom-left, bottom-right
  const uv = geo.getAttribute("uv") as THREE.BufferAttribute;
  uv.setXY(0, u0, v0);
  uv.setXY(1, u1, v0);
  uv.setXY(2, u0, v1);
  uv.setXY(3, u1, v1);
  uv.needsUpdate = true;
}

// ---------- characters ----------
// Each character is a jointed figure baked from its sprite sheet (charrig /
// charanim), drawn as pixel art at the room art's pixel size (charpixel). The
// flat sprite is still here for two jobs: it is what the 2D picture shows, so
// the 2D -> 3D switch starts from it, and it stands in if a model file has not
// arrived.
// Only the idle and walk rows of each sheet are used: 24 frames x 2 rows.
const CH_COLS = 24, CH_ROWS = 2;
const charTex = new Map<string, THREE.Texture>();
function charTexture(key: string): THREE.Texture | null {
  const hit = charTex.get(key);
  if (hit) return hit;
  const img = A.getImage(key);
  if (!img || !img.complete || !img.naturalWidth) return null;
  const bmp = readBitmap(img, CH_COLS * A.CHAR_FW, CH_ROWS * A.CHAR_FH, 0, A.ROW_IDLE * A.CHAR_FH, CH_COLS * A.CHAR_FW, CH_ROWS * A.CHAR_FH);
  PX.bleed(bmp, 1);
  const tex = pixelTexture(bmp);
  charTex.set(key, tex);
  return tex;
}

const idleNoise = createNoise2D();
const smooth01 = (a: number, b: number, v: number): number => {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** One voxel is one art pixel: two room pixels. */
const VOXEL = 2 * U;
/** Out in the open a figure's pixel is the island's (one sixteenth of a tile), as in the rooms. */
const FREE_SCALE = 1;
/**
 * Indoors the camera looks down at 45 degrees. A figure standing bolt upright
 * would show mostly the top of its head, so it tips its face up toward the
 * lens by this much, the same cheat the room art makes for furniture.
 */
const ROOM_TILT = 0.36;
/**
 * Out on the island the camera looks down less steeply (yard YARD_PITCH, 0.62);
 * the figure leans back the rest of the way, so it is seen from the height its
 * sprite was drawn for (charpixel VIEW_ELEVATION), as indoors.
 */
const OPEN_TILT = 0.62 - VIEW_ELEVATION;

// ---------- the light a figure out in the open stands in ----------
// Indoors a figure is drawn in its sprite's own colours, as the room art is
// (the rooms are lit so the art comes out as painted). Out on the island the
// light changes with the hour and the fire, so the figure takes the light of
// the scene where it stands: the same sum a matte surface facing the camera
// would get from the scene's lights, without their shadows.
const sceneLights = new WeakMap<THREE.Object3D, { lights: THREE.Light[]; age: number }>();
const lc = new THREE.Color(), lv = new THREE.Vector3(), lw = new THREE.Vector3();
function lightsOf(root: THREE.Object3D): THREE.Light[] {
  let hit = sceneLights.get(root);
  if (!hit || ++hit.age > 240) {
    const lights: THREE.Light[] = [];
    root.traverse((o) => {
      if ((o as THREE.Light).isLight) lights.push(o as THREE.Light);
    });
    hit = { lights, age: 0 };
    sceneLights.set(root, hit);
  }
  return hit.lights;
}
function shownInScene(o: THREE.Object3D): boolean {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) if (!p.visible) return false;
  return true;
}
/** Light reaching a surface at `at` facing `n` (unit), in units where 1 shows a colour as painted. */
export function lightAt(root: THREE.Object3D, at: THREE.Vector3, n: THREE.Vector3, out: THREE.Color): THREE.Color {
  out.setRGB(0, 0, 0);
  for (const l of lightsOf(root)) {
    if (l.intensity <= 0 || !shownInScene(l)) continue;
    if ((l as THREE.AmbientLight).isAmbientLight) out.add(lc.copy(l.color).multiplyScalar(l.intensity));
    else if ((l as THREE.HemisphereLight).isHemisphereLight) {
      const h = l as THREE.HemisphereLight;
      out.add(lc.copy(h.groundColor).lerp(h.color, 0.5 + 0.5 * n.y).multiplyScalar(h.intensity));
    } else if ((l as THREE.DirectionalLight).isDirectionalLight) {
      const d = l as THREE.DirectionalLight;
      lv.setFromMatrixPosition(d.matrixWorld).sub(lw.setFromMatrixPosition(d.target.matrixWorld)).normalize();
      out.add(lc.copy(d.color).multiplyScalar(d.intensity * Math.max(0, n.dot(lv))));
    } else if ((l as THREE.PointLight).isPointLight || (l as THREE.SpotLight).isSpotLight) {
      const p = l as THREE.PointLight;
      lv.setFromMatrixPosition(p.matrixWorld).sub(at);
      const dist = lv.length();
      let fall = 1 / Math.max(Math.pow(dist, p.decay), 0.01);
      if (p.distance > 0) fall *= Math.pow(Math.max(0, 1 - Math.pow(dist / p.distance, 4)), 2);
      out.add(lc.copy(p.color).multiplyScalar(p.intensity * fall * Math.max(0, n.dot(lv.divideScalar(dist || 1)))));
    }
  }
  return out.multiplyScalar(1 / Math.PI);
}

export interface PoseOpts {
  /** World yaw to face, in radians (0 = +z, a quarter turn = +x). Overrides `dir`. */
  heading?: number;
  /** Defaults to a walk while `moving`, idle otherwise. */
  gait?: Gait;
  sit?: boolean;
  /** Afloat: the figure's origin is the water's surface and the body sinks under it (gait idle treads water, walk / run strokes). */
  swim?: boolean;
  /** Out on the island: the ground (world y) the oval under the figure lies on, null for none. Unset: at the feet. */
  ground?: number | null;
  /** Paddling from the seat: the stroke's clock (below 0 at rest) and the side the blade is on. */
  paddle?: { stroke: number; side: number } | null;
  /** Skimming a stone: 0 while it is weighed in the hand .. 1 at the end of the throw. */
  throwing?: number | null;
  /** A pet (PetActor): no flat sprite stands in for the figure while its model is on the way (the pet has its own). */
  pet?: boolean;
  /** How far (room px) below the feet point the 2D picture draws the sprite: 2 for the people, the default. */
  drop?: number;
  /**
   * How far (room px) the figure steps back as the room gains depth: as far as its base reaches toward the camera,
   * so the sprite's foot row, which the figure lays on its nearest point, stays where the 2D picture draws it. 3 for
   * the people, the default.
   */
  back?: number;
  /** Width (room px) of the 2D picture's oval under it: the people's 28, the default. */
  shadowW?: number;
  /** Hold the eyes open (0) or shut (1), instead of blinking now and then. */
  eyes?: number;
  /** (a pet) Head and body held still, not glancing about. */
  still?: boolean;
  /** (a pet) How far its tail (the dog's) or its back (the cat's) is lifted, voxels. */
  lift?: number;
  /** (a pet) How far its head sits lower, voxels (breathing out). */
  headDrop?: number;
}

const lightN = new THREE.Vector3(), camAt = new THREE.Vector3(), feetAt = new THREE.Vector3();

export class CharActor {
  /**
   * How far the room view is from the flat 2D picture (0) toward full 3D (1).
   * The room view sets it every frame; figures in a room swap sprite for model
   * along it. Figures built with a stretch other than the room's ignore it.
   */
  static blend = 1;

  readonly group = new THREE.Group();
  /** The oval under its feet, as the 2D view draws it (a soft blob here was too faint and small to see). */
  private shadow = footShadow();
  private stretch: number;
  /** Stands in a room diorama (fixed tilted camera) rather than the open island. */
  private room: boolean;
  // sprite
  private quad: THREE.Mesh | null = null;
  private geo: THREE.BufferGeometry;
  private spriteKey = "";
  private pop = 1;
  private wasMoving = false;
  // model
  private pixel = new PixelFigure();
  /** Its model has come: the figure stands in 3D (until then a sprite, or a pet's card, stands in for it). */
  get hasModel(): boolean {
    return !!this.rig;
  }
  private fade = this.pixel.fade;
  private holder = new THREE.Group();
  private tilt = new THREE.Group();
  private rig: CharRig | null = null;
  private rigKey = "";
  private anim: AnimState = newAnimState();
  // where it went last frame: the way it faces and how fast its feet go
  private lastPos = new THREE.Vector3(Number.NaN, 0, 0);
  /** In a room: its spot on the floor as the 2D game has it (update), what its steps and facing are read from. */
  private walked = new THREE.Vector3();
  private lastDir: Dir | "" = "";
  private facing = 0;
  private speed = 0;
  /** When it was last posed (ms): a figure back after a while away (another room, the island) starts afresh. */
  private seen = Number.NEGATIVE_INFINITY;

  /**
   * `stretch` is how much the flat sprite is drawn taller to make up for the
   * camera looking down on it. The default is the rooms' value; pass anything
   * else (the island does) for a figure under a free camera.
   */
  constructor(stretch = SY) {
    this.stretch = stretch;
    this.room = Math.abs(stretch - SY) < 1e-6;
    this.geo = quadGeo(A.CHAR_FW * U, A.CHAR_FH * U * stretch);
    this.tilt.rotation.order = "YXZ";
    this.holder.add(this.tilt);
    this.holder.visible = false;
    if (!this.room) {
      // (out on the island it lies on bumpy ground: drawn a little in front of it, as the sprite's is, yard/flatchar.ts)
      const m = this.shadow.material as THREE.MeshBasicMaterial;
      m.polygonOffset = true;
      m.polygonOffsetFactor = -2;
      m.polygonOffsetUnits = -8;
    }
    this.group.add(this.shadow, this.holder, this.pixel.quad);
  }

  /** 0 while the room is the flat picture, 1 once the figure stands in full depth. */
  private depth(): number {
    return this.room ? smooth01(0.04, 0.8, CharActor.blend) : 1;
  }

  /** Room placement: feet at (x, y) room px. */
  update(key: string, x: number, y: number, dir: Dir, moving: boolean, frame: number, yaw: number, dt: number, opts?: PoseOpts): void {
    // the 2D game draws the sprite 2px below the feet point; the figure stands centred on it
    this.group.position.set(x * U, 0, (y + (opts?.drop ?? 2) - (opts?.back ?? 3) * this.depth()) * U * SZ);
    // (where it walks is where it stands in the 2D game: the step back as the room gains depth is no walk, and
    // read as one it turned a figure caught mid-stride round to walk away as the view switched)
    this.walked.set(x * U, 0, y * U * SZ);
    this.pose(key, dir, moving, frame, yaw, dt, opts);
  }

  /** Animate only; the caller positions `group`. `yaw` is the camera's, for the parts that face it. */
  pose(key: string, dir: Dir, moving: boolean, frame: number, yaw: number, dt: number, opts: PoseOpts = {}): void {
    // ---- the figure ----
    if (this.rigKey !== key) {
      const model = getRigModel(key);
      if (model) {
        if (this.rig) this.tilt.remove(this.rig.root);
        this.rig = new CharRig(model);
        this.tilt.add(this.rig.root);
        this.rigKey = key;
        this.anim = newAnimState();
      } else if (this.rig) {
        this.tilt.remove(this.rig.root);
        this.rig = null;
        this.rigKey = "";
      }
      this.pixel.bind(this.rig, this.tilt);
    }
    const depth = this.depth();
    // ground speed (voxels a second) and the way it is going, from where it got to since last frame
    const scale = VOXEL * (this.room ? 1 : FREE_SCALE);
    const p0 = this.lastPos, p1 = this.room ? this.walked : this.group.position;
    const dx = p1.x - p0.x, dz = p1.z - p0.z;
    const step = Math.hypot(dx, dz) / scale; // voxels
    // first frame, a jump (a new room, a teleport), or back after a while unseen: in again through the door it left
    // by, it was still turned the way it went out and turned round in view as the veil lifted
    const now = performance.now(), away = now - this.seen > 250;
    this.seen = now;
    const fresh = away || !(step < 24);
    if (away) this.anim.ready = false;
    this.speed = fresh || dt <= 0 ? 0 : this.speed + (Math.min(step / dt, 120) - this.speed) * Math.min(1, dt * 12);
    if (fresh || (!moving && dir !== this.lastDir)) this.facing = dirYaw(dir);
    else if (moving && step > 0.02) this.facing = Math.atan2(dx, dz);
    else if (moving && dir !== this.lastDir) this.facing = dirYaw(dir); // pressing a new way against a wall
    this.lastPos.copy(p1);
    this.lastDir = dir;

    // the sprite sheet's frame for this moment (the 2D picture, the stand-in, the card)
    const col = (A.DIR_COL[dir] ?? A.DIR_COL.down) + (((frame % A.DIR_FRAMES) + A.DIR_FRAMES) % A.DIR_FRAMES);
    const row = moving ? 1 : 0;
    // Until its model has come, the flat sprite's frame stands in for the figure, drawn by the pixel pass just as
    // the figure will be (upright, a texel to an art pixel, on the same spot, in the same light); the model takes
    // over from it in one frame, nothing dissolving between two pictures of different poses and sizes.
    const sheet = this.rig || opts.pet ? null : charTexture(key);
    this.pixel.standIn(sheet, col / CH_COLS, row / CH_ROWS, 1 / CH_COLS, 1 / CH_ROWS);
    // (in a room the card hands over to the figure in one frame, while the figure is still pressed flat and matches
    // it pixel for pixel, before it gains any depth: the two are never seen at once, a dither of two poses)
    const show = this.rig || sheet ? (this.room ? (CharActor.blend >= 0.02 ? 1 : 0) : 1) : 0;
    this.fade.value = show;
    this.holder.visible = show > 0;
    if (show > 0) {
      // flat (depth 0): pressed onto the sprite's plane and drawn as tall as the sprite; then it fills out
      this.holder.scale.set(scale, scale * (this.stretch + (1 - this.stretch) * depth), scale * (0.04 + 0.96 * depth));
      this.tilt.rotation.set(this.room ? -ROOM_TILT * depth : -OPEN_TILT, yaw, 0);
    }
    if (this.rig && show > 0) {
      // indoors it faces the way it walks once the room has depth; pressed flat it matches the sprite's four ways
      const heading = opts.heading ?? (this.room ? (depth < 0.5 ? dirYaw(dir) : this.facing) : yaw + dirYaw(dir));
      const p = stepAnim(this.anim, { dt, moving, gait: opts.gait ?? (moving ? "walk" : "idle"), heading, sit: !!opts.sit, swim: !!opts.swim, paddle: opts.paddle, throwing: opts.throwing, speed: moving ? this.speed : 0 }, idleNoise);
      p.yaw -= yaw; // the tilt node already turned to the camera
      if (opts.eyes != null) p.blink = opts.eyes;
      if (opts.pet) p.breath = 1; // (a pet breathes as its sheet does: its head or its back moved a pixel, below)
      if (opts.still) p.headPitch = p.headYaw = p.headRoll = p.torsoPitch = p.torsoYaw = p.torsoRoll = 0;
      this.rig.lift = opts.lift ?? 0;
      this.rig.headDrop = opts.headDrop ?? 0;
      // (two voxels toward the camera of the view the room shows, the right-hand one, per voxel lowered)
      if (opts.headDrop != null) this.rig.headToward.set(-2 * Math.cos(VIEW_ELEVATION), 2 * Math.sin(VIEW_ELEVATION), 0);
      this.rig.apply(p);
      this.rig.goal = heading - yaw; // (where it is turning to: the pixel pass turns a sprite about in one go)
      // (out on the island it casts none: its soft shadow, drawn off the pixel grid, was a blurred smudge beside the
      // crisp figure, there only once the model came and not under the stand-in before it)
      this.rig.setShadows(show > 0.5 && this.room);
    }
    if (show > 0) {
      if (this.room) this.pixel.tint.setRGB(1, 1, 1);
      else {
        // the light where it stands, on a surface facing the camera and a little up
        let root: THREE.Object3D = this.group;
        while (root.parent) root = root.parent;
        this.group.updateWorldMatrix(true, false);
        feetAt.setFromMatrixPosition(this.group.matrixWorld);
        camAt.set(Math.sin(yaw), 0, Math.cos(yaw));
        lightN.set(camAt.x * 0.75, 0.66, camAt.z * 0.75).normalize();
        // stepped into the island's tones, as its own ground and huts are
        figureLight(lightAt(root, feetAt.setY(feetAt.y + 1.2), lightN, this.pixel.tint), this.pixel.tint);
        const top = Math.max(this.pixel.tint.r, this.pixel.tint.g, this.pixel.tint.b);
        if (top > 1.15) this.pixel.tint.multiplyScalar(1.15 / top);
      }
    }
    this.pixel.track(show > 0);
    if (this.room) {
      // sprites.ts drawShadow for a character: radii 0.42 of 28 px and 5 px, its middle 2 px above the feet point
      // (the group stands where the sprite is drawn: 2 px lower, coming 3 px back as the room gains depth)
      this.shadow.scale.set(0.42 * (opts.shadowW ?? 28) * U, 5 * U * SZ, 1);
      this.shadow.position.z = ((opts.back ?? 3) * depth - 2 - (opts.drop ?? 2)) * U * SZ;
    } else {
      // the island's 2D oval (yard/flatchar.ts): 12 x 6 of its texels, one texel behind the feet, on the ground
      // (as the view goes flat the group is pressed thin front to back, yard/flat.ts; the oval on the ground is not)
      const gs = this.group.scale, at = opts.ground;
      this.shadow.visible = at !== null && show > 0;
      this.shadow.scale.set(((6 / 16) * FREE_SCALE) / gs.x, ((3 / 16) * FREE_SCALE) / gs.z, 1);
      this.shadow.position.set(0, (at == null ? 0 : at - this.group.position.y) / gs.y + 0.03, -FREE_SCALE / 16 / gs.z);
    }

    // ---- the sprite ----
    if (show >= 1 || opts.pet) {
      if (this.quad) this.quad.visible = false;
      return;
    }
    if (this.spriteKey !== key || !this.quad) {
      const tex = charTexture(key);
      if (!tex) return;
      if (this.quad) {
        this.group.remove(this.quad);
        (this.quad.material as THREE.Material).dispose();
      }
      const mat = pixelMaterial(tex);
      ditherFade(mat, this.fade, true, this.pixel.grid); // on the figure's texel grid: the two swap a whole art pixel at a time
      this.quad = new THREE.Mesh(this.geo, mat);
      this.quad.receiveShadow = true;
      this.group.add(this.quad);
      this.spriteKey = key;
    }
    this.quad.visible = true;
    this.quad.castShadow = show <= 0.5;
    // half a texel in from the cell's edges: the smoothed sampler reaches that far, and the next frame starts there
    const eu = 0.5 / (CH_COLS * A.CHAR_FW), ev = 0.5 / (CH_ROWS * A.CHAR_FH);
    setUV(this.geo, col / CH_COLS + eu, row / CH_ROWS + ev, (col + 1) / CH_COLS - eu, (row + 1) / CH_ROWS - ev);
    this.quad.rotation.y = yaw;
    // the sprite sits where the 2D game draws it, whatever the figure's own offset is
    this.quad.position.z = this.room ? (opts.back ?? 3) * depth * U * SZ : 0;
    if (moving !== this.wasMoving) {
      this.pop = moving ? 1.07 : 0.94;
      this.wasMoving = moving;
    }
    this.pop += (1 - this.pop) * Math.min(1, dt * 11);
    this.quad.scale.set(1 / this.pop, this.pop, 1);
  }
}

// ---------- pets ----------
/**
 * The pets' cards' own layer, beside the default one: at rest the room is drawn on its art's grid, and the pet's
 * stand-in card and the petting hand are drawn over it at full resolution, sharp and in their own pixels
 * (view3d/index.ts, roomgrid.ts drawOver).
 */
export const CARD_LAYER = 9;
/** Where the hand lies in each petted frame of a pet's sheet: its top left, in art pixels of the frame (build_pets.py). */
const HAND_AT: Record<string, [number, number][]> = { dog: [[4, 0], [5, 1]], cat: [[0, 0], [1, 1]] };
const HAND_W = 10, HAND_H = 7;
/**
 * What each frame of a pet's sheet shows, for its figure to do the same (scripts/build_pets.py SHEETS, src/sprites.ts
 * PET): `shut` its eyes shut (the figure's shut-eyed picture: the dog's happy face, the cat asleep), `tail` the
 * dog's tail up, `low` breathing out (the dog's head a pixel lower) or in (-1, the cat's back a pixel higher).
 * (The dog's blink and the cat's ear twitch stay 2D only: the figure's shut eyes are her happy face, tongue out,
 * and his ears are on his still head.)
 */
interface PetLook {
  shut?: boolean;
  tail?: boolean;
  low?: number;
}
const PET_LOOK: Record<string, { idle: PetLook[]; petted: PetLook[] }> = {
  dog: { idle: [{}, { tail: true }, { low: 1 }, { tail: true, low: 1 }, {}], petted: [{ shut: true, tail: true }, { shut: true }] },
  cat: { idle: [{ shut: true }, { shut: true }, { shut: true, low: -1 }, {}, { low: -1 }], petted: [{}, {}] },
};
/**
 * A breath and a wag: the dog's head a voxel lower breathing out; the dog's tail up, or the cat's back breathing in,
 * lifted a voxel (a row, as the 2D frame moves them). (A part lands on whole pixels in the picture: a move under half
 * a voxel shows as none.)
 */
const HEAD_DROP = 1, LIFT = 1;
/**
 * How far (room px) each pet steps back as the room gains depth (PoseOpts.back). Its base reaches 6.2 voxels toward
 * the camera of the view the 2D room shows (build_pets.py prints it), and the figure, tipped back toward the lens,
 * draws that edge 2 sin(VIEW_ELEVATION) px lower per voxel (the camera looks down at 45 degrees, the tip takes 0.36
 * rad off it). Stepped back that much, the sprite's outline rows land on the 2D picture's.
 */
const PET_BACK: Record<string, number> = { dog: 6.2 * 2 * Math.sin(VIEW_ELEVATION), cat: 6.2 * 2 * Math.sin(VIEW_ELEVATION) };
/** How far (voxels) the hand is drawn toward the camera along its line of sight: in front of the head it pats
 * (the dog's big head, its top tipped toward the camera, comes 12 voxels nearer than her middle). */
const HAND_NEAR = 13;
const sheetTex = new Map<string, THREE.Texture>();
/** A pet's sheet, or the hand, as a texture drawn a texel to a sheet pixel. */
function sheetTexture(key: string): THREE.Texture | null {
  const hit = sheetTex.get(key);
  if (hit) return hit;
  const img = A.getImage(key);
  if (!img || !img.complete || !img.naturalWidth) return null;
  const bmp = readBitmap(img, img.naturalWidth, img.naturalHeight);
  PX.bleed(bmp, 1);
  const tex = pixelTexture(bmp);
  tex.magFilter = tex.minFilter = THREE.NearestFilter;
  sheetTex.set(key, tex);
  return tex;
}
function cardMaterial(tex: THREE.Texture): THREE.Material {
  // (a hard alpha cut, as the 2D view's sprite has: at rest the card is drawn alone, with no multisampling, and
  // alpha to coverage there lost the outline's edge pixels, roomgrid.ts drawOver)
  const mat = new THREE.MeshLambertMaterial({ map: tex, alphaTest: 0.5 });
  mat.shadowSide = THREE.DoubleSide;
  return mat;
}

/**
 * A pet: a figure as the people are, baked from its four views (scripts/build_pets.py), facing the way its 2D
 * sprite does. Its sheet's frame stands in for it until the model has come, and while the room is pressed flat. Petted, the dog shuts her eyes and the
 * cat opens his (the figure's shut-eyed picture is the happy dog and the sleeping cat), and a hand pats its head.
 */
export class PetActor {
  readonly group = new THREE.Group();
  private fig = new CharActor();
  private card: THREE.Mesh | null = null;
  private cardGeo: THREE.BufferGeometry | null = null;
  private hand: THREE.Mesh | null = null;
  /** The head's drop and the lift, eased toward what the sheet's frame shows (the figure moves, not jumps, between). */
  private drop = 0;
  private lift = 0;

  constructor() {
    this.group.add(this.fig.group);
  }

  /** What is drawn over the at-rest grid at full resolution (index.ts): the stand-in card and the hand, if shown. */
  get cards(): THREE.Object3D[] {
    const out: THREE.Object3D[] = [];
    if (this.card?.visible) out.push(this.card);
    if (this.hand?.visible) out.push(this.hand);
    return out;
  }

  update(kind: string, x: number, y: number, state: string, frame: number, w: number, h: number, yaw: number, dt: number): void {
    const cfg = PET[kind];
    if (!cfg) return;
    const petted = state === "petted";
    const anim = petted ? cfg.petted : cfg.idle, n = anim.seq.length;
    const look = PET_LOOK[kind]?.[petted ? "petted" : "idle"][anim.seq[((frame % n) + n) % n]] ?? {};
    const ease = 1 - Math.exp(-dt * 16);
    const low = look.low ?? 0;
    this.drop += (Math.max(0, low) * HEAD_DROP - this.drop) * ease;
    this.lift += ((look.tail || low < 0 ? LIFT : 0) - this.lift) * ease;
    this.fig.update("pet_" + kind, x, y, kind === "cat" ? "left" : "right", false, 0, yaw, dt, {
      pet: true,
      drop: 0,
      back: PET_BACK[kind] ?? 3,
      shadowW: w * 0.92,
      eyes: look.shut ? 1 : 0,
      headDrop: this.drop,
      // (a pet's head is cut from its body along a row or column of its picture: turned, a seam would open)
      still: true,
      lift: this.lift,
    });
    // (the figure stands in once the room has any depth, as the people's do; pressed flat (the first moments of a
    // switch either way) the 2D sprite's frame is drawn, as theirs is, so the pet never drops out of the picture)
    const flat = CharActor.blend < 0.02 || !this.fig.hasModel;

    // ---- the stand-in: the sheet's frame on a card, while the room is flat or until the model has come ----
    const tex = sheetTexture(cfg.img);
    if (!this.card && tex) {
      this.cardGeo = quadGeo(w * U, h * U * SY);
      this.card = new THREE.Mesh(this.cardGeo, cardMaterial(tex));
      this.card.castShadow = true;
      this.card.layers.enable(CARD_LAYER);
      this.group.add(this.card);
    }
    if (this.card && tex) {
      this.card.visible = flat;
      const img = tex.image as { width: number; height: number };
      const [sx, sy] = petCell(cfg, petted ? "petted" : "idle", frame);
      setUV(this.cardGeo!, sx / img.width, sy / img.height, (sx + cfg.fw) / img.width, (sy + cfg.fh) / img.height);
      this.card.position.set(x * U, 0, y * U * SZ);
      this.card.rotation.y = yaw;
    }

    // ---- the hand that pets it, where the 2D frame draws it ----
    const handTex = sheetTexture("pet_hand");
    if (!this.hand && handTex) {
      const geo = quadGeo(HAND_W * 2 * U, HAND_H * 2 * U * SY);
      setUV(geo, 0, 0, 1, 1); // (its texture's rows run down, as the card's do: fingers down over the face)
      this.hand = new THREE.Mesh(geo, cardMaterial(handTex));
      this.hand.layers.enable(CARD_LAYER);
      this.hand.onBeforeRender = (_r, _s, camera) => towardEye(this.hand!, camera, HAND_NEAR * VOXEL);
      this.group.add(this.hand);
    }
    if (this.hand) {
      const at = HAND_AT[kind];
      this.hand.visible = petted && !!at;
      if (this.hand.visible) {
        const n = cfg.petted.seq.length;
        const [hx, hy] = at[cfg.petted.seq[((frame % n) + n) % n] % at.length];
        const cellH = cfg.fh / 2; // art px
        // its middle (hx + 5 - 8 art px) across from the feet, its foot (cellH - hy - 7 art px) above them
        const across = (hx + HAND_W / 2 - 8) * 2 * U, up = (cellH - hy - HAND_H) * 2 * U * SY;
        this.hand.position.set(x * U + Math.cos(yaw) * across, up, y * U * SZ - Math.sin(yaw) * across);
        this.hand.rotation.y = yaw;
      }
    }
  }
}
/** Draw `o`, this render only, `d` closer to the camera along its line of sight (it looks the same, nearer). */
function towardEye(o: THREE.Object3D, camera: THREE.Camera, d: number): void {
  petFwd.set(0, 0, -1).transformDirection(camera.matrixWorld);
  if ((camera as THREE.PerspectiveCamera).isPerspectiveCamera) {
    petEye.setFromMatrixPosition(camera.matrixWorld);
    const dist = petAt.setFromMatrixPosition(o.matrixWorld).sub(petEye).dot(petFwd);
    if (!(dist > d + 1e-3)) return;
    // scaled about the eye: every point stays on its own line of sight
    const s = (dist - d) / dist;
    petM.makeTranslation(-petEye.x, -petEye.y, -petEye.z).premultiply(petS.makeScale(s, s, s));
    petM.premultiply(petS.makeTranslation(petEye.x, petEye.y, petEye.z));
    o.matrixWorld.premultiply(petM);
  } else o.matrixWorld.premultiply(petM.makeTranslation(-petFwd.x * d, -petFwd.y * d, -petFwd.z * d));
}
const petEye = new THREE.Vector3(), petFwd = new THREE.Vector3(), petAt = new THREE.Vector3();
const petM = new THREE.Matrix4(), petS = new THREE.Matrix4();

// ---------- jukebox speaker ----------
export class SpeakerActor {
  readonly group = new THREE.Group();
  private mesh: THREE.Mesh | null = null;
  private tex: THREE.Texture | null = null;
  private geo: THREE.BufferGeometry;
  private scale: number;

  constructor(scale: number) {
    this.scale = scale;
    // a solid cabinet built from the sprite's first frame (roomdefs SPEAKER), its front foot at the origin
    this.geo = modelGeometry(SPEAKER.parts, A.SPK_FW * A.SPK_FRAMES, A.SPK_FH);
    this.geo.translate(-(A.SPK_FW / 2) * U, 0, -SPEAKER.front * U * SZ);
    // (no soft contact blob and no cast shadow: the sprite draws its own drop shadow, laid on the floor in update)
  }

  /**
   * The drop shadow the sprite draws beside its feet, as a decal flat on the floor: every pixel of frame 0
   * lies on the floor row the picture draws it on (a floor point h 0 is drawn at its own row), so from home it
   * is exactly the drawn shadow and from any side it stays on the floor, under the cabinet's edge.
   */
  private shadowDecal(img: CanvasImageSource): THREE.Mesh {
    const fw = A.SPK_FW, fh = A.SPK_FH;
    const bmp = readBitmap(img, fw, fh);
    for (let i = 0; i < bmp.data.length; i += 4) {
      const shade = bmp.data[i] === 0xa7 && bmp.data[i + 1] === 0x97 && bmp.data[i + 2] === 0x96;
      if (!shade) bmp.data[i + 3] = 0;
    }
    PX.bleed(bmp, 2);
    const tex = pixelTexture(bmp);
    const g = new THREE.BufferGeometry();
    const x0 = (-fw / 2) * U, x1 = (fw / 2) * U, z0 = -SPEAKER.front * U * SZ, z1 = (fh - SPEAKER.front) * U * SZ;
    g.setAttribute("position", new THREE.Float32BufferAttribute([x0, 0, z0, x1, 0, z0, x1, 0, z1, x0, 0, z1], 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    g.setIndex([0, 2, 1, 0, 3, 2]);
    const decal = new THREE.Mesh(g, pixelMaterial(tex));
    decal.position.y = 0.006;
    decal.receiveShadow = true;
    return decal;
  }

  update(x: number, y: number, frame: number, bob: number): void {
    if (!this.mesh) {
      const img = A.getImage("prop_speaker");
      if (!img || !img.complete || !img.naturalWidth) return;
      const bmp = readBitmap(img, A.SPK_FW * A.SPK_FRAMES, A.SPK_FH);
      // the drop shadow drawn at its feet lies on the floor, not on the cabinet
      for (let i = 0; i < bmp.data.length; i += 4) if (bmp.data[i] === 0xa7 && bmp.data[i + 1] === 0x97 && bmp.data[i + 2] === 0x96) bmp.data[i + 3] = 0;
      // the cabinet's faces end where its drawing does (no edge fading into what is behind it)
      PX.solidRing(bmp);
      PX.bleed(bmp, 2);
      this.tex = pixelTexture(bmp);
      this.mesh = new THREE.Mesh(this.geo, pixelMaterial(this.tex));
      this.mesh.receiveShadow = true;
      this.group.add(this.mesh);
      const decal = this.shadowDecal(img);
      decal.scale.setScalar(this.scale);
      this.group.add(decal);
    }
    // every frame is drawn the same size side by side: the cabinet shows the one playing
    const f = ((frame % A.SPK_FRAMES) + A.SPK_FRAMES) % A.SPK_FRAMES;
    this.tex!.offset.x = f / A.SPK_FRAMES;
    // it stays on the floor: a thump you can see is the cabinet rising a touch taller from its feet with the beat
    this.group.position.set(x * U, 0, y * U * SZ);
    const s = 1 + Math.max(0, bob) * 0.012 * this.scale;
    this.mesh.scale.set(this.scale, this.scale * s, this.scale);
  }
}

// ---------- TV picture ----------
export class TvScreen {
  readonly mesh: THREE.Mesh;
  private geo: THREE.BufferGeometry;
  private mats = new Map<string, THREE.MeshBasicMaterial>();

  /** `rect` is the screen in room px; `plane` the row its vertical plane stands on. */
  constructor(rect: { x: number; y: number; w: number; h: number }, plane: number) {
    this.geo = new THREE.PlaneGeometry(rect.w * U, rect.h * U * SY);
    this.mesh = new THREE.Mesh(this.geo);
    this.mesh.position.set((rect.x + rect.w / 2) * U, (plane - rect.y - rect.h / 2) * U * SY, plane * U * SZ + 0.05);
    this.mesh.visible = false;
  }

  update(key: string | null, t: number): void {
    if (!key) {
      this.mesh.visible = false;
      return;
    }
    let mat = this.mats.get(key);
    if (!mat) {
      const img = A.getImage(key);
      if (!img || !img.complete || !img.naturalWidth) return;
      const tex = pixelTexture(readBitmap(img, A.TV_FW * A.TV_FRAMES, A.TV_FH));
      mat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
      mat.color.setScalar(1.25); // a lit screen: a little brighter than the room
      this.mats.set(key, mat);
    }
    this.mesh.material = mat;
    this.mesh.visible = true;
    const f = Math.floor(t * A.TV_FPS) % A.TV_FRAMES;
    const W = A.TV_FW * A.TV_FRAMES;
    setUV(this.geo, (f * A.TV_FW + A.TV_SX) / W, A.TV_SY / A.TV_FH, (f * A.TV_FW + A.TV_SX + A.TV_SW) / W, (A.TV_SY + A.TV_SH) / A.TV_FH);
  }
}

// ---------- the red button ----------
export class RedButton {
  readonly group = new THREE.Group();
  private dome: THREE.Mesh;

  /** Where the cap's axis stands in the group (world units), with it up (0) or pressed in. */
  private pivot = new THREE.Vector3();
  private readonly look = new THREE.Vector3();

  constructor() {
    // The button is a short round cap standing on the stand's top, as the 2D sprite draws it
    // (assets/props/redbutton.png, its first frame): its top the red ellipse inside the navy outline
    // (rows 6..12, 12 px across: a ring half as deep as it is wide), its side the crimson band and the
    // navy row under it (rows 12..16), so 4 px high on the stand's top (24 px up). Built in the sprite's
    // own px (x across its 16 px frame, rows down it), every point wearing the sprite where the home
    // camera sees it. It is cut by the drawing (shapes.ts `cut`: the sprite's own see-through pixels,
    // not a grown, smooth ring, are its edge), so its outline steps as drawn, and it turns about its
    // upright axis to face the camera, so from any side that outline stays round its edge (a dome
    // painted by the home view showed its navy rim rows on its front half: a red-and-navy pill).
    // It is a block with a flat front (a round ring's front curved up off the sprite's square bottom
    // row at its corners: a smooth rounded foot), a px past the drawing all round (its top, rows
    // 5..13, and its front, on down into the stand's top, both cut by the sprite), so
    // the drawn outline, not the block's edge, is its edge; only the top and front are ever seen.
    const cap: Block = { x: [1, 15], z: [33, 41], h: [22, 28], bottom: false, back: false, left: false, right: false };
    // (the picture is the sprite sheet with see-through rows under it, for the front's foot to wear:
    // past the sheet's edge a texture repeats its last row, the cap's navy bottom)
    const geo = modelGeometry([cap], 32, 24);
    this.pivot.set(8 * U, 0, 37 * SZ * U);
    geo.translate(-this.pivot.x, 0, -this.pivot.z);
    const mat = new THREE.MeshLambertMaterial({ visible: false });
    this.dome = new THREE.Mesh(geo, mat);
    // (the sprite draws no shadow: none on the stand's top round it)
    this.dome.castShadow = false;
    this.dome.receiveShadow = true;
    this.dome.position.copy(this.pivot);
    this.dome.onBeforeRender = (_r, _s, camera) => {
      this.dome.parent?.updateMatrixWorld();
      this.look.copy(camera.position);
      this.dome.parent?.worldToLocal(this.look);
      this.dome.rotation.y = Math.atan2(this.look.x - this.dome.position.x, this.look.z - this.dome.position.z);
      this.dome.updateMatrixWorld();
    };
    this.group.add(this.dome);
    const img = new Image();
    img.onload = () => {
      const bmp: PX.Bitmap = { width: 32, height: 24, data: new Uint8ClampedArray(32 * 24 * 4) };
      PX.blit(bmp, readBitmap(img, 32, 16), 0, 0);
      // (no grow: the cut keeps the sprite's own see-through pixels as the edge; the colours bleed out
      // under them so a texel seam blends toward the outline, not toward black)
      PX.bleed(bmp, 2);
      // (a see-through texel beside the outline wears the outline's own colour, from the texels square on to
      // it only: the bleed averages all eight, so in the notches by the red's corners it came out pinkish,
      // a faint pink tick at each corner once the edge pixels are kept)
      const was = bmp.data.slice();
      for (let p = 0; p < 32 * 24; p++) {
        if (was[p * 4 + 3] > 0) continue;
        const x = p % 32, y = (p - x) / 32;
        let r = 0, g = 0, b = 0, n = 0;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          if (x + dx < 0 || x + dx >= 32 || y + dy < 0 || y + dy >= 24) continue;
          const q = ((y + dy) * 32 + x + dx) * 4;
          if (was[q + 3] === 0) continue;
          r += was[q];
          g += was[q + 1];
          b += was[q + 2];
          n++;
        }
        if (n) bmp.data.set([r / n, g / n, b / n], p * 4);
      }
      // (cut only where the sprite is all but see-through, not at a half or a quarter: the cap's outline
      // edge lies on the very seam of the stand top's navy outline and cream, so an edge pixel cut away
      // showed the stand's own blend of the two there, a light hairline down the cap's sides and along its
      // notches; kept, it wears the colour bled out under the edge, the outline's navy, and the pixel
      // past it shows the stand's navy. Its corners then stay square too, as drawn: a part-cut corner
      // pixel rounded the foot's bottom corners)
      const look = pixelMaterial(pixelTexture(bmp), { alphaTest: 0.02 });
      // (its outline ends on a whole pixel, as drawn: alpha to coverage half-covered the edge pixel,
      // which let the stand's cream top through it as a light hairline round the cap)
      look.alphaToCoverage = false;
      this.dome.material = look;
      mat.dispose();
    };
    img.src = asset("assets/props/redbutton.png");
  }

  update(x: number, y: number, pressed: boolean, _t: number): void {
    // the sprite's frame stands 8 px left of the button's point and 38 px up (game.ts): its top left
    // corner is the lathe's origin; on the stand's top (24 px high, roomdefs.ts)
    this.group.position.set((x - 8) * U, 0, (y - 38) * U * SZ);
    // pressed, the cap sinks an art px into the stand's top
    this.dome.position.y = this.pivot.y - (pressed ? 2 * U * SY : 0);
  }
}

// ---------- interaction marker ----------
/**
 * The "use me" marker's own layer: at rest the room is drawn on its art's grid, where the marker would be a smear
 * of a few texels; it is drawn over the finished picture at full resolution (view3d/index.ts, roomgrid.ts).
 */
export const MARKER_LAYER = 10;
/** The 2D view's marker (game.ts): a gold triangle 14 room px across and 9 down. */
const MARKER_W = 14, MARKER_H = 9;
/**
 * The "use me" marker: the 2D view's gold triangle as pixel art, `w` x `h` pixels of `unit` world units each
 * (the rooms: room px; the island passes its own texels). A pixel is gold where the triangle covers half of it,
 * so the sides step evenly and the two halves mirror.
 */
export function makeMarker(w = MARKER_W, h = MARKER_H, unit = U): THREE.Sprite {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d")!;
  g.fillStyle = "#e7a33e";
  const N = 16; // samples down each row
  for (let r = 0; r < h; r++) {
    for (let x = 0; x < w; x++) {
      let cover = 0;
      for (let i = 0; i < N; i++) {
        const y = r + (i + 0.5) / N, inset = ((w / 2) * y) / h;
        cover += Math.max(0, Math.min(w - inset, x + 1) - Math.max(inset, x));
      }
      if (cover / N >= 0.5) g.fillRect(x, r, 1, 1);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, depthWrite: false, toneMapped: false, transparent: true, opacity: 0.95 }));
  s.scale.set(w * unit, h * unit, 1);
  s.renderOrder = 20;
  s.layers.enable(MARKER_LAYER);
  s.visible = false;
  return s;
}
