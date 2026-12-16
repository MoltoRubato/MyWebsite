/* ============================================================
   VIEW3D / CHARRIG — a baked character as a jointed three.js
   figure: loads the model file, builds one smooth mesh per rig
   part and poses the joints from charanim's numbers.

   The meshes stand in the scene only to cast the figure's
   shadow; what you see is charpixel's picture of them, drawn
   at the art's pixel size wearing the sprite's own pixels.

   The rig works in voxels (one voxel = one pixel of the sprite
   the figure was made from) with the soles at the origin and the
   face toward +z; whoever owns it scales it into the scene.
   ============================================================ */
import * as THREE from "three";
import { asset } from "../asset";
import type { Pose } from "./charanim";
import { FORMAT, buildModel, type BakedChar, type CharModel, type PartModel } from "./charmodel";

/** Which part a mesh is, as the pixel pass tells them apart (0 is nothing). */
export const PART_ID: Record<string, number> = { torso: 1, head: 2, arm0: 3, arm1: 4, leg0: 5, leg1: 6 };

export interface RigModel {
  parts: Map<string, { geo: THREE.BufferGeometry; pivot: THREE.Vector3 }>;
  /** The decoded model: the sprite's views, the rest pose the views are laid on. */
  model: CharModel;
  /** What the pixel pass builds from the model once and keeps (its textures). */
  cache: Map<string, unknown>;
}

function toGeometry(p: PartModel, part: number): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(p.position, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(p.normal, 3));
  g.setAttribute("rest", new THREE.BufferAttribute(p.rest, 3));
  g.setAttribute("part", new THREE.BufferAttribute(new Float32Array(p.position.length / 3).fill(part), 1));
  g.setIndex(new THREE.BufferAttribute(p.index, 1));
  g.computeBoundingSphere();
  return g;
}

function toRigModel(m: CharModel): RigModel {
  const parts = new Map<string, { geo: THREE.BufferGeometry; pivot: THREE.Vector3 }>();
  for (const p of m.parts) parts.set(p.name, { geo: toGeometry(p, PART_ID[p.name] ?? 7), pivot: new THREE.Vector3(...p.pivot) });
  return { parts, model: m, cache: new Map() };
}

// ---------- loading ----------
const models = new Map<string, RigModel | null>(); // null: still loading, or failed (the sprite stays)
/** Sprite key ("char_Bob") -> model, or null until it has loaded. Starts the download on first ask. */
export function getRigModel(key: string): RigModel | null {
  const hit = models.get(key);
  if (hit !== undefined) return hit;
  models.set(key, null);
  const name = key.replace(/^char_/, "");
  fetch(asset("assets/chars3d/" + name + ".json"))
    .then((r) => (r.ok ? (r.json() as Promise<BakedChar>) : Promise.reject(new Error(String(r.status)))))
    .then((data) => {
      if (data.v !== FORMAT) throw new Error("model format " + data.v);
      models.set(key, toRigModel(buildModel(data)));
      fetchTheRest();
    })
    .catch((err) => {
      console.warn("no 3D model for", name, err);
    });
  return null;
}

/** The people and the pets with models (public/assets/chars3d), by sprite key. */
const BAKED = ["Player", "Alex", "Bob", "DJ", "Dino", "Drod", "Girl", "Gojo"].map((n) => "char_" + n).concat(["pet_dog", "pet_cat"]);
let restAsked = false;
/**
 * Once the first figure has its model, the others are fetched while the page is idle (a few small files), so a
 * person met later, through a door or on the island, stands in 3D at once instead of as the flat stand-in.
 */
function fetchTheRest(): void {
  if (restAsked) return;
  restAsked = true;
  const go = (): void => BAKED.forEach((k) => getRigModel(k));
  const idle = (globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
  if (idle) idle(go, { timeout: 4000 });
  else setTimeout(go, 1500);
}
// ...and not only then: as soon as this code is here (preload.ts brings the 3D code in while the page is idle), so
// the people are fetched before 3D is first switched on and each is a figure from its first frame, not a flat
// stand-in that dissolves into one a moment later. The pets come with them.
if (typeof document !== "undefined") fetchTheRest();

// ---------- materials ----------
const DITHER = /* glsl */ `
uniform float uFade;
float fadeNoise( vec2 p ) { return fract( 52.9829189 * fract( dot( p, vec2( 0.06711056, 0.00583715 ) ) ) ); }
`;
/** A grid for the screen door: cells `k` pixels square with a corner at `origin` (render-buffer pixels). */
export interface DitherGrid {
  origin: { value: THREE.Vector2 };
  k: { value: number };
}
/**
 * Make a material dissolve through a screen-door pattern: at `fade.value` 1 it
 * is solid, at 0 it is gone. With `invert` it is the other way round and the
 * pattern is the exact complement, so two things sharing one `fade` swap
 * places pixel for pixel (the sprite and the model that replaces it) and
 * neither is ever see-through. With a `grid` the pattern's cells are its
 * squares instead of single pixels (a figure's texels: it dissolves a whole
 * art pixel at a time, as pixel art should).
 */
export function ditherFade(mat: THREE.Material, fade: { value: number }, invert = false, grid?: DitherGrid): void {
  const prev = mat.onBeforeCompile;
  const key = mat.customProgramCacheKey();
  mat.onBeforeCompile = (shader, renderer) => {
    prev.call(mat, shader, renderer);
    shader.uniforms.uFade = fade;
    let at = "gl_FragCoord.xy", decl = "";
    if (grid) {
      shader.uniforms.uDitherOrigin = grid.origin;
      shader.uniforms.uDitherK = grid.k;
      decl = "uniform vec2 uDitherOrigin;\nuniform float uDitherK;\n";
      at = "floor( ( gl_FragCoord.xy - uDitherOrigin ) / uDitherK )";
    }
    const test = invert ? `fadeNoise( ${at} ) < uFade` : `fadeNoise( ${at} ) >= uFade`;
    shader.fragmentShader = shader.fragmentShader.replace("void main() {", DITHER + decl + "void main() {\n\tif ( " + test + " ) discard;");
  };
  mat.customProgramCacheKey = () => key + (invert ? "|fade-out" : "|fade-in") + (grid ? "|grid" : "");
}
/** The same screen-door pattern, for shaders written out in full. */
export const DITHER_GLSL = DITHER;

let shadowOnly: THREE.Material | null = null;
/**
 * What the rig's meshes are drawn with in the scene itself: nothing at all.
 * They are there for the shadow map (which draws them its own way); the
 * picture of the figure comes from charpixel.
 */
export function shadowOnlyMaterial(): THREE.Material {
  if (!shadowOnly) shadowOnly = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
  return shadowOnly;
}

// ---------- the figure ----------
const LEG_SIDE = [-1, 1];

export class CharRig {
  /** Soles at the origin, facing +z, one unit per voxel. */
  readonly root = new THREE.Group();
  /** The head joint: the eyes ride on it. */
  readonly head = new THREE.Group();
  readonly model: RigModel;
  /** Every part's mesh (the pixel pass swaps their material while it draws them). */
  readonly meshes: THREE.Mesh[] = [];
  /** 0 open .. 1 shut, from the last pose. */
  blink = 0;
  /** Which way the figure faces in its own frame (radians, 0 = +z), from the last pose. */
  yaw = 0;
  /** Which way it is turning to, in the same frame (NaN: not known). The pixel pass turns a sprite about at once. */
  goal = Number.NaN;
  /** The node that turns the whole figure to `yaw` (the pixel pass may draw it turned a little otherwise). */
  readonly turn = new THREE.Group();
  /** A pet's part that lifts a row whole (the dog's tail, wagging; the cat's back, breathing in), on its body; null
   * for the rest. */
  readonly lifted: THREE.Group | null = null;
  /** How far it is lifted (voxels): posed in `apply`. */
  lift = 0;
  private liftBase = new THREE.Vector3();
  /** How far the head sits lower than built (voxels; a pet breathing out): posed in `apply`. */
  headDrop = 0;
  /** Per voxel of `headDrop`, how far the head also comes toward the camera (along its line of sight, so it stays
   * put in the picture): lowered over the body, the head is drawn in front of the neck it covers. */
  readonly headToward = new THREE.Vector3();
  private headBase = new THREE.Vector3();
  private hips = new THREE.Group();
  private torso = new THREE.Group();
  private arms: THREE.Group[] = [];
  /** A pet: a body and a head (and a tail or a back that lifts), no arms or legs. */
  get isPet(): boolean {
    return !this.arms.length;
  }
  private legs: THREE.Group[] = [];
  private hipBase = new THREE.Vector3();
  private legBase: THREE.Vector3[] = [];

  constructor(model: RigModel) {
    this.model = model;
    const part = (name: string): { geo: THREE.BufferGeometry; pivot: THREE.Vector3 } => {
      const p = model.parts.get(name);
      if (!p) throw new Error("character model has no " + name);
      return p;
    };
    const mesh = (name: string, into: THREE.Object3D): void => {
      const m = new THREE.Mesh(part(name).geo, shadowOnlyMaterial());
      m.castShadow = true;
      this.meshes.push(m);
      into.add(m);
    };
    const tp = part("torso").pivot;
    this.hipBase.copy(tp);
    this.turn.rotation.order = "YXZ";
    this.head.rotation.order = "YXZ";
    this.torso.rotation.order = "YXZ";
    this.root.add(this.turn);
    this.turn.add(this.hips);
    this.hips.position.copy(tp);
    this.hips.add(this.torso);
    mesh("torso", this.torso);
    this.head.position.copy(part("head").pivot).sub(tp);
    this.headBase.copy(this.head.position);
    this.torso.add(this.head);
    mesh("head", this.head);
    // (a pet has no arms or legs of its own: a body and a head, and the dog a tail, the cat a back that lifts)
    const lifts = model.parts.has("tail") ? "tail" : model.parts.has("back") ? "back" : null;
    if (lifts) {
      const lifted = new THREE.Group();
      lifted.position.copy(part(lifts).pivot).sub(tp);
      this.liftBase.copy(lifted.position);
      this.torso.add(lifted);
      mesh(lifts, lifted);
      this.lifted = lifted;
    }
    for (let i = 0; i < 2 && model.parts.has("arm0"); i++) {
      const arm = new THREE.Group();
      arm.position.copy(part("arm" + i).pivot).sub(tp);
      this.torso.add(arm);
      mesh("arm" + i, arm);
      this.arms.push(arm);
      const leg = new THREE.Group();
      const base = part("leg" + i).pivot.clone().sub(tp);
      leg.position.copy(base);
      this.hips.add(leg);
      mesh("leg" + i, leg);
      this.legs.push(leg);
      this.legBase.push(base);
    }
  }

  setShadows(cast: boolean): void {
    for (const m of this.meshes) m.castShadow = cast;
  }

  apply(p: Pose): void {
    const s = p.stretch, w = 1 / Math.sqrt(s);
    this.turn.rotation.set(0, p.yaw, p.bank);
    this.turn.scale.set(w, s, w);
    this.hips.position.set(this.hipBase.x, this.hipBase.y + p.hipY, this.hipBase.z + p.hipZ);
    this.hips.rotation.x = p.pitch;
    this.torso.rotation.set(p.torsoPitch, p.torsoYaw, p.torsoRoll);
    this.torso.scale.y = p.breath;
    this.head.rotation.set(p.headPitch, p.headYaw, p.headRoll);
    this.head.position.set(this.headBase.x, this.headBase.y - this.headDrop, this.headBase.z).addScaledVector(this.headToward, this.headDrop);
    // (lifted whole, a row up the picture, as the 2D frame draws it: a tail turned about its joint rose at its far
    // end and sank at its near one, and the picture hardly changed; a body swelled to breathe drew an eye two rows tall)
    if (this.lifted) this.lifted.position.set(this.liftBase.x, this.liftBase.y + this.lift, this.liftBase.z);
    for (let i = 0; i < this.arms.length; i++) {
      this.arms[i].rotation.set(-p.armSwing[i], 0, LEG_SIDE[i] * p.armOut[i]);
      const leg = this.legs[i], base = this.legBase[i];
      leg.rotation.x = -p.legSwing[i];
      leg.position.set(base.x, base.y + p.legUp[i], base.z + p.legFwd[i]);
    }
    this.blink = p.blink;
    this.yaw = p.yaw;
    this.last = p;
  }

  private last: Pose | null = null;
  /**
   * Re-pose the legs with the walk's fore-and-aft stride scaled by `k` (1: as posed). The pixel pass draws a stride
   * seen end on (walking toward or away from the camera) shorter: there it shows as one foot rows lower than the
   * other, and a pixel artist's walk toward the viewer moves a foot a row or two, not four.
   */
  stride(k: number): void {
    const p = this.last;
    if (!p) return;
    for (let i = 0; i < this.legs.length; i++) {
      const leg = this.legs[i], base = this.legBase[i];
      leg.rotation.x = -(p.legSwing[i] - (1 - k) * p.strideSwing[i]);
      leg.position.set(base.x, base.y + p.legUp[i], base.z + p.legFwd[i] - (1 - k) * p.strideFwd[i]);
    }
  }
}
