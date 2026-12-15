/* ============================================================
   VIEW3D / YARD / FLATCHAR — the player as the island's 2D mode
   shows them: the same sprite frames the rooms draw, on an
   upright card that stands in the scene, one sprite pixel to one
   texel of the flat picture. It walks and idles four ways, sits
   on the log and in the canoe, throws, paddles and swims, all
   from the character sheet's own frames.
   ============================================================ */
import * as THREE from "three";
import * as A from "../../assets";
import type { Dir } from "../../core/types";
import * as L from "../../yard/layout";
import type { YardFrame } from "../../yard/types";
import { lightAt } from "../actors";
import { FOOT_SHADE } from "../materials";
import { ditherFade } from "../charrig";
import { addHook, figureLight } from "./cel";
import { INKLESS, markFigure } from "./pixel";

/** One frame of the sheet in art pixels (the sheet stores each art pixel 2x2). */
const CW = 16, CH = 32;
/** Texels per tile in the flat picture: one art pixel each. */
const PX = 1 / 16;
const COLS = 56;
/** Sheet rows copied into the atlas, top to bottom: idle, walk, sit, push (arms out), throw. */
const SHEET_ROWS = [1, 2, 4, 8, 12];
const R_IDLE = 0, R_WALK = 1, R_SIT = 2, R_PUSH = 3, R_THROW = 4, R_MADE = 5;
const ROWS = 6;
/** Columns of the made-up frames in their row. */
const M_SIT_DOWN = 0, M_SIT_UP = 6, M_ROW_DOWN = 12, M_ROW_UP = 18, M_ROW_RIGHT = 24, M_ROW_LEFT = 30;
const DIRS: Dir[] = ["right", "up", "left", "down"];

interface Atlas {
  tex: THREE.DataTexture;
  mat: THREE.MeshBasicMaterial;
}

/** The darkest opaque colour of a cell: the sheet's own outline ink. */
function inkOf(d: Uint8ClampedArray): number[] {
  let best = [40, 30, 50, 255], low = 1e9;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 250) continue;
    const l = d[i] * 3 + d[i + 1] * 6 + d[i + 2];
    if (l < low) {
      low = l;
      best = [d[i], d[i + 1], d[i + 2], 255];
    }
  }
  return best;
}

/**
 * Copy of a front or back view with its legs tucked away, for sitting down in the
 * canoe: the head and body (rows above `cut`), dropped so they rest where the feet
 * were, and a row of outline closing the shape underneath.
 */
function tuck(g: CanvasRenderingContext2D, sx: number, sy: number, dx: number, dy: number, cut: number): void {
  const src = g.getImageData(sx, sy, CW, CH);
  const out = g.createImageData(CW, CH);
  const drop = CH - 2 - cut; // the outline lands on row 30, as the sheet's own sitting frames end
  for (let y = 0; y < cut; y++)
    for (let x = 0; x < CW; x++) {
      const s = (y * CW + x) * 4, d = ((y + drop) * CW + x) * 4;
      for (let k = 0; k < 4; k++) out.data[d + k] = src.data[s + k];
    }
  const ink = inkOf(src.data);
  for (let x = 0; x < CW; x++) {
    const above = ((cut - 1 + drop) * CW + x) * 4;
    if (out.data[above + 3] < 128) continue;
    const d = ((cut + drop) * CW + x) * 4;
    for (let k = 0; k < 4; k++) out.data[d + k] = ink[k];
  }
  g.putImageData(out, dx, dy);
}

/** A side view sat down with its arms out in front: the sheet's arms-out body on its sitting legs. */
function sitReach(g: CanvasRenderingContext2D, bodyX: number, bodyY: number, legsX: number, legsY: number, dx: number, dy: number): void {
  const LEGS = 28; // rows from here down are legs in both frames
  const body = g.getImageData(bodyX, bodyY, CW, LEGS);
  const legs = g.getImageData(legsX, legsY + LEGS, CW, CH - LEGS);
  g.putImageData(body, dx, dy);
  g.putImageData(legs, dx, dy + LEGS);
}

const atlases = new Map<string, Atlas>();
function atlasFor(key: string, fade: { value: number }): Atlas | null {
  const hit = atlases.get(key);
  if (hit) return hit;
  const img = A.getImage(key);
  if (!img || !img.complete || !img.naturalWidth) return null;
  const c = document.createElement("canvas");
  c.width = COLS * CW;
  c.height = ROWS * CH;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.imageSmoothingEnabled = false;
  SHEET_ROWS.forEach((row, i) => g.drawImage(img, 0, row * A.CHAR_FH, COLS * A.CHAR_FW, A.CHAR_FH, 0, i * CH, COLS * CW, CH));
  // Frames the sheet does not have, put together from ones it does. It only sits sideways:
  // sitting seen from the front and from behind is the standing view with the legs tucked away.
  // Paddling is the arms-out frames, sat down the same way.
  for (let f = 0; f < 6; f++) {
    tuck(g, (A.DIR_COL.down + f) * CW, R_IDLE * CH, (M_SIT_DOWN + f) * CW, R_MADE * CH, 28);
    tuck(g, (A.DIR_COL.up + f) * CW, R_IDLE * CH, (M_SIT_UP + f) * CW, R_MADE * CH, 28);
    // (the arms-out front and back views are drawn a row higher in their cells)
    tuck(g, (A.DIR_COL.down + f) * CW, R_PUSH * CH, (M_ROW_DOWN + f) * CW, R_MADE * CH, 27);
    tuck(g, (A.DIR_COL.up + f) * CW, R_PUSH * CH, (M_ROW_UP + f) * CW, R_MADE * CH, 27);
    sitReach(g, (A.DIR_COL.right + f) * CW, R_PUSH * CH, f * CW, R_SIT * CH, (M_ROW_RIGHT + f) * CW, R_MADE * CH);
    sitReach(g, (A.DIR_COL.left + f) * CW, R_PUSH * CH, (6 + f) * CW, R_SIT * CH, (M_ROW_LEFT + f) * CW, R_MADE * CH);
  }
  const d = g.getImageData(0, 0, c.width, c.height);
  const tex = new THREE.DataTexture(new Uint8Array(d.data.buffer), c.width, c.height, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  // exact texels: in the flat picture every sprite pixel lands on one texel
  tex.magFilter = tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  // (not lit by the scene's lights: its colour is the light where it stands, stepped as the 3D figure's is, see
  // FlatChar.light. Lit as a board, a lamp or the fire drew a smooth glow across it, 40-odd tones in the hair at
  // night where the sheet has three, and it went blue-grey and pale beside the warm 3D figure it swaps with)
  const mat = new THREE.MeshBasicMaterial({ map: tex, alphaTest: 0.5 });
  ditherFade(mat, fade);
  // (it marks the texels it is drawn on: a crown faded to see-through in front is drawn round it, pixel.ts)
  markFigure(mat);
  // the sprite has its own outline: the island's ink pass draws no second ring round it
  addHook(mat, "inkless", (sh) => (sh.fragmentShader = sh.fragmentShader.replace("#include <dithering_fragment>", "#include <dithering_fragment>\n  " + INKLESS)));
  const out = { tex, mat };
  atlases.set(key, out);
  return out;
}

/** The soft oval the rooms draw under everyone's feet, as hard pixels. */
function ovalTexture(): THREE.DataTexture {
  const W = 12, H = 6;
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const dx = (x + 0.5 - W / 2) / (W / 2), dy = (y + 0.5 - H / 2) / (H / 2);
      const i = (y * W + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = 255;
      data[i + 3] = dx * dx + dy * dy <= 1.02 ? 255 : 0;
    }
  const t = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  t.magFilter = t.minFilter = THREE.NearestFilter;
  t.needsUpdate = true;
  return t;
}

/** The card the sprite is drawn on, standing on its feet point. */
function cardGeometry(): THREE.PlaneGeometry {
  return new THREE.PlaneGeometry(CW * PX, CH * PX).translate(0, (CH * PX) / 2, 0);
}
/**
 * The light a figure takes, measured as the 3D figure measures it (actors.ts): on a surface facing the camera
 * (the flat camera looks north) and a little up, at chest height. The sun and the sky reach it as they reach the
 * ground round it at every hour, and a fire or a lamp on the near side warms it.
 */
const LIGHT_N = new THREE.Vector3(0, 0.66, 0.75).normalize();
const lightPos = new THREE.Vector3();

export interface FlatCharInput {
  key: string;
  /** Feet, in tiles. */
  x: number;
  y: number;
  z: number;
  moving: boolean;
  frame: number;
  time: number;
  yard: YardFrame;
  /** Land every sprite pixel on a texel of the flat picture (off while the camera is on its way to 3D). */
  snap: boolean;
  /** 1 solid .. 0 dissolved (the 3D figure is taking over). */
  show: number;
  /** How strong the shadow underfoot is drawn, 0..1 (as `show` if not given); it stays while the sprite is gone. */
  shade?: number;
}

/*
  Seen through: where something stands well in front of the sprite (a crown, a
  roof, a standing stone; not the grass round its feet), the sprite's shape is
  drawn over it in a checker of the room art's slate outline colour, as pixel
  games show the player behind scenery. Drawn after the rest, with no outline
  round it (alpha 0.25: pixel.ts INKLESS).
*/
function ghostMaterial(tex: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { map: { value: tex }, uColor: { value: new THREE.Color(0x3a3a50) } },
    depthWrite: false,
    depthFunc: THREE.GreaterDepth,
    blending: THREE.NoBlending,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4( position, 1.0 );
        mv.z += 0.8; // (only what stands more than this far in front)
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D map;
      uniform vec3 uColor;
      varying vec2 vUv;
      void main() {
        if ( texture2D( map, vUv ).a < 0.5 ) discard;
        if ( mod( floor( gl_FragCoord.x ) + floor( gl_FragCoord.y ), 2.0 ) < 1.0 ) discard;
        gl_FragColor = vec4( uColor, 0.25 );
      }`,
  });
}

export class FlatChar {
  readonly group = new THREE.Group();
  private fade = { value: 1 };
  private geo = cardGeometry();
  private card: THREE.Mesh | null = null;
  private ghost: THREE.Mesh | null = null;
  private key = "";
  private oval: THREE.Mesh;
  private dir: Dir = "down";
  /** When the stone left the hand (for the follow-through). */
  private letGo = -9;
  private wasPhase = "";

  constructor() {
    this.oval = new THREE.Mesh(
      new THREE.PlaneGeometry(12 * PX, 6 * PX).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: ovalTexture(), color: 0x000000, transparent: true, opacity: FOOT_SHADE, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 }),
    );
    this.oval.renderOrder = 1;
    this.oval.userData.flatKeep = true; // already hard-edged: no stepping of its opacity
    this.group.add(this.oval);
    this.group.visible = false;
  }

  /** The light the 3D figure takes standing at (x, y, z) (actors.ts): the swap between the views keeps its colours. */
  private light(out: THREE.Color, x: number, y: number, z: number): void {
    let root: THREE.Object3D = this.group;
    while (root.parent) root = root.parent;
    figureLight(lightAt(root, lightPos.set(x, y + 1.2, z), LIGHT_N, out), out);
    const top = Math.max(out.r, out.g, out.b);
    if (top > 1.15) out.multiplyScalar(1.15 / top);
  }

  /**
   * Four-way facing for a heading (0 = south, a quarter turn = east), holding the last one near a
   * diagonal. Sat down, a diagonal goes to the side view: those are the sheet's own sitting frames.
   */
  private face(heading: number, sat: boolean): Dir {
    const hx = Math.sin(heading), hz = Math.cos(heading);
    const side: Dir = hx < 0 ? "left" : "right", fore: Dir = hz < 0 ? "up" : "down";
    const ax = Math.abs(hx), az = Math.abs(hz);
    if (ax > az * (sat ? 0.7 : 1.25)) this.dir = side;
    else if (az > ax * 1.25) this.dir = fore;
    else if (this.dir !== side && this.dir !== fore) this.dir = ax > az ? side : fore;
    return this.dir;
  }

  update(s: FlatCharInput): void {
    const at = atlasFor(s.key, this.fade);
    const shade = Math.min(1, Math.max(0, s.shade ?? s.show));
    this.group.visible = !!at && (s.show > 0 || shade > 0);
    if (!at || (s.show <= 0 && shade <= 0)) return;
    if (this.key !== s.key || !this.card) {
      if (this.card) this.group.remove(this.card);
      this.card = new THREE.Mesh(this.geo, at.mat);
      // no cast shadow: a card's would be a thin streak; the oval underfoot is the room art's shadow
      this.card.castShadow = false;
      this.card.receiveShadow = false;
      this.group.add(this.card);
      if (this.ghost) (this.ghost.material as THREE.Material).dispose();
      this.ghost = new THREE.Mesh(this.geo, ghostMaterial(at.tex));
      // (before the see-through twins of faded crowns, world.ts FADE_ORDER: it never shows through one)
      this.ghost.renderOrder = 31;
      this.ghost.castShadow = this.ghost.receiveShadow = false;
      this.card.add(this.ghost);
      this.key = s.key;
    }
    this.fade.value = s.show;
    this.card.visible = s.show > 0;
    const y = s.yard;
    const dir = this.face(y.heading, y.stance === "sit");
    const di = DIRS.indexOf(dir);
    const cyc = ((s.frame % 6) + 6) % 6;
    let col = A.DIR_COL[dir] + cyc, row = s.moving ? R_WALK : R_IDLE;
    /** Texels the card sinks below the feet point (into the water, down onto a seat). */
    let sink = 0;
    let oval = true;
    /**
     * Tiles the card is brought toward the eye without moving in the picture. On their feet, just
     * enough that the grass they stand in does not hide their shoes, and less than the body's
     * radius, so a fence or a trunk in front still passes in front.
     */
    let near = 0.2;
    const slow = Math.floor(s.time * 3) % 6;

    if (y.stance === "sit" || y.stance === "row") {
      const aboard = y.boat.aboard;
      oval = !aboard;
      const paddling = y.stance === "row" && y.boat.stroke >= 0;
      // the stroke drives the arms: one sweep of the six frames per pull
      const pull = paddling ? Math.floor(Math.min(0.999, y.boat.stroke) * 6) : 0;
      if (dir === "left" || dir === "right") {
        if (y.stance === "row") {
          row = R_MADE;
          col = (dir === "left" ? M_ROW_LEFT : M_ROW_RIGHT) + pull;
        } else {
          row = R_SIT;
          col = (dir === "left" ? 6 : 0) + slow;
        }
      } else {
        row = R_MADE;
        col = y.stance === "row" ? (dir === "up" ? M_ROW_UP : M_ROW_DOWN) + pull : (dir === "up" ? M_SIT_UP : M_SIT_DOWN) + slow;
      }
      // the seat is the bottom of the drawing (one empty row under it); on the log, settle into it a little
      sink = aboard ? 1 : 3;
      // drawn in front of what it sits on (the log, the canoe's thwarts and the paddle's shaft on the far side)
      near = aboard ? 0.36 : 0.5;
    } else if (y.stance === "throw" && y.skip) {
      const k = y.skip;
      row = R_THROW;
      // the sheet's throw: 0-2 standing, 3 a dip, 4-8 the arms going up and back, 9 the throw, 10-11 coming up again
      let f = -1;
      if (k.phase === "aim") f = [0, 1, 2, 1][Math.floor(s.time * 3) % 4];
      else if (k.phase === "throw") f = 3 + Math.min(5, Math.floor((k.t / 0.26) * 6));
      else {
        if (this.wasPhase === "throw" || this.wasPhase === "aim") this.letGo = s.time;
        const t = s.time - this.letGo;
        f = t < 0.14 ? 9 : t < 0.26 ? 10 : t < 0.38 ? 11 : t < 0.5 ? 12 : -1;
      }
      this.wasPhase = k.phase;
      if (f >= 0) col = di * 14 + f;
      else {
        row = R_IDLE;
        col = A.DIR_COL[dir] + slow;
      }
    }
    if (y.stance !== "throw") this.wasPhase = "";
    // In the lake. Wading, the card simply stands on the lake bed and the water covers its legs. Afloat
    // (wetness runs 0.7 chest-deep .. 1 swimming) the feet are at the surface: sink until only the head
    // and shoulders are out.
    const wet = y.boat.aboard ? 0 : y.wet;
    const afloat = Math.min(1, Math.max(0, (wet - 0.7) / 0.3));
    if (afloat > 0) {
      const bob = y.gait === "idle" ? Math.sin(s.time * 2.6) * 0.7 : cyc % 3 === 0 ? 1 : 0;
      sink += Math.round(afloat * (6 + bob));
      if (y.stance === "swim") row = y.gait === "idle" ? R_IDLE : R_WALK;
    }
    if (wet > 0.02 || y.stance === "swim") oval = false;
    // (no grass in the lake, and brought forward the card would stand clear of water it is in)
    if (y.stance === "stand" || y.stance === "swim") near *= 1 - Math.min(1, wet / 0.25);

    const uv = this.geo.getAttribute("uv") as THREE.BufferAttribute;
    const u0 = col / COLS, u1 = (col + 1) / COLS, v0 = row / ROWS, v1 = (row + 1) / ROWS;
    // PlaneGeometry vertex order: top-left, top-right, bottom-left, bottom-right; row 0 of the atlas is v = 0
    uv.setXY(0, u0, v0);
    uv.setXY(1, u1, v0);
    uv.setXY(2, u0, v1);
    uv.setXY(3, u1, v1);
    uv.needsUpdate = true;

    // where the card stands: on the texel grid, without leaving its row of depth
    let cx = s.x, cy = s.y - sink * PX;
    if (s.snap) {
      cx = Math.round(cx / PX) * PX;
      cy = s.z - Math.round((s.z - cy) / PX) * PX;
    }
    this.card.position.set(cx, cy + near, s.z + near);
    this.light(at.mat.color, s.x, s.y, s.z);
    if (this.ghost) this.ghost.visible = s.show >= 1;
    this.oval.visible = oval && shade > 0;
    if (oval) {
      // under the feet; sat on the log, down on the ground
      const oy = (y.stance === "sit" ? L.groundAt(s.x, s.z) : s.y) + 0.03;
      let oz = s.z - PX;
      if (s.snap) oz = oy + Math.round((oz - oy) / PX) * PX;
      this.oval.position.set(cx, oy, oz);
      (this.oval.material as THREE.MeshBasicMaterial).opacity = FOOT_SHADE * shade;
    }
  }
}
