/*
  Marks drawn on the lake from a sheet of hand-drawn frames (scripts/build_water_foam.py:
  public/assets/yard/water/foam.png): a ripple spreading, the foam round a swimmer, flecks of
  wake. Each is drawn a texel to a pixel of the sheet, at whole texels on screen, in solid foam
  tones: a soft particle picture on the water came out as a perfect grey circle or a grey slab
  in the flat picture's steps of opacity, and the wake as glyphs. The ring on the ground where a
  click sent the player (walkmark.ts) is laid the same way, from its own sheet.

  A mark is a card facing the camera, each row of it drawn as deep as the water it lies over
  (as a card laid flat on the water would be, but a texel to a pixel): the water does not cut
  it off, and what stands on the water hides it where it is nearer, as it hides the water (a
  swimmer, the far half of the foam round them; a hull, a ripple on its far side).
*/
import * as THREE from "three";

/** A row of frames in the sheet: cells `w` x `h` texels side by side from (x, y), `n` of them. */
export interface Strip {
  x: number;
  y: number;
  w: number;
  h: number;
  n: number;
}
export const SHEET_W = 144, SHEET_H = 24;
export const RIPPLE: Strip = { x: 0, y: 0, w: 28, h: 14, n: 5 };
export const COLLAR: Strip = { x: 0, y: 14, w: 20, h: 10, n: 4 };
export const WAKE: Strip = { x: 80, y: 14, w: 8, h: 4, n: 3 };
/** How high over the lake a mark on the water lies. */
const WATER_Y = 0.03;

export interface Mark {
  s: THREE.Sprite;
  tex: THREE.Texture;
  strip: Strip;
  /** Seconds left and in all (Infinity: it stays until let go), and frames a second when it loops (0: once over its life). */
  life: number;
  max: number;
  fps: number;
  age: number;
  first: number;
  last: number;
  flip: boolean;
  x: number;
  z: number;
  /** How high it lies: just over the water, unless it is put on the ground. */
  y: number;
  vx: number;
  vz: number;
  /** Shown (a held mark can be hidden without letting it go). */
  on: boolean;
}

export class Marks {
  readonly group = new THREE.Group();
  /** Scales the foam's light (dimmer at night), when there is no `tint`. */
  light = 1;
  /**
   * The light on the water at (x, z), as a multiplier of the sheet's colours (linear; 1 = as drawn): the foam is
   * lit as the canoe's and buoys' waterline foam is (by a flat scale it glowed pale cyan on the night lake, twice
   * as bright as their foam).
   */
  tint: ((x: number, z: number, out: THREE.Color) => void) | null = null;
  private lit = new THREE.Color();
  private pool: Mark[] = [];
  private look = new THREE.Vector3();
  private at = new THREE.Vector3();
  /** How much nearer the water is, a world unit lower on screen. */
  private cot = { value: 1.4 };
  /**
   * How far toward the eye a mark is drawn from where it lies (world units): a hair on the lake, so the water does
   * not cut into it; more for a mark on the ground, which the grass it lies in would break up.
   */
  readonly near = { value: 0.02 };

  /** `count` marks from `sheet`, which is `sheetW` x `sheetH` texels. */
  constructor(sheet: THREE.Texture, count: number, private sheetW = SHEET_W, private sheetH = SHEET_H) {
    for (let i = 0; i < count; i++) {
      const tex = sheet.clone();
      const m = new THREE.SpriteMaterial({ map: tex, transparent: true, alphaTest: 0.5, depthWrite: false, toneMapped: false, fog: false });
      // painted over the water whole, keeping the water's mark for the outline pass (pixel.ts) in the alpha
      m.blending = THREE.CustomBlending;
      m.blendEquation = THREE.AddEquation;
      m.blendSrc = THREE.OneFactor;
      m.blendDst = THREE.ZeroFactor;
      m.blendSrcAlpha = THREE.ZeroFactor;
      m.blendDstAlpha = THREE.OneFactor;
      m.onBeforeCompile = (sh) => {
        sh.uniforms.uCot = this.cot;
        sh.uniforms.uNear = this.near;
        // (row by row, as deep as the water under it: nearer below its middle on screen, further above; after
        // whatever squeezes the card up the screen, flat.ts, so it goes by where each row is drawn)
        sh.vertexShader = sh.vertexShader
          .replace("#include <common>", "#include <common>\nuniform float uCot, uNear;")
          .replace("gl_Position = projectionMatrix * mvPosition;", "mvPosition.z -= ( mvPosition.y - modelViewMatrix[ 3 ].y ) * uCot - uNear;\n\tgl_Position = projectionMatrix * mvPosition;");
      };
      m.customProgramCacheKey = () => "water-mark";
      const s = new THREE.Sprite(m);
      s.visible = false;
      s.renderOrder = 3; // (after the water, as the lake's other marks)
      s.frustumCulled = false;
      this.group.add(s);
      this.pool.push({ s, tex, strip: RIPPLE, life: 0, max: 1, fps: 0, age: 0, first: 0, last: 0, flip: false, x: 0, z: 0, y: WATER_Y, vx: 0, vz: 0, on: false });
    }
  }

  /** Lay a mark at (x, z) that plays frames first .. last of `strip` once over `life` seconds, drifting at (vx, vz). */
  spawn(strip: Strip, x: number, z: number, life: number, o: { first?: number; last?: number; vx?: number; vz?: number; flip?: boolean } = {}): Mark | null {
    const p = this.pool.find((q) => q.life <= 0);
    if (!p) return null;
    p.strip = strip;
    p.life = p.max = life;
    p.fps = 0;
    p.age = 0;
    p.first = o.first ?? 0;
    p.last = Math.min(strip.n - 1, o.last ?? strip.n - 1);
    p.flip = o.flip ?? Math.random() < 0.5;
    p.x = x;
    p.z = z;
    p.y = WATER_Y;
    p.vx = o.vx ?? 0;
    p.vz = o.vz ?? 0;
    p.on = true;
    return p;
  }

  /** A mark that stays, looping its frames at `fps`, until let go (its life set to 0). Move it and show it with x, z and on. */
  hold(strip: Strip, fps: number): Mark | null {
    const p = this.spawn(strip, 0, 0, Infinity, { flip: false });
    if (p) {
      p.fps = fps;
      p.on = false;
    }
    return p;
  }

  update(dt: number, cam: THREE.Camera, texelsAcross: number, texelsDown: number): void {
    // one texel across and up the screen, in world units, and how far nearer the water is a texel lower on screen
    const o = cam as THREE.OrthographicCamera;
    const tx = (o.right - o.left) / (o.zoom * Math.max(1, texelsAcross)), ty = (o.top - o.bottom) / (o.zoom * Math.max(1, texelsDown));
    cam.getWorldDirection(this.look);
    const down = Math.max(0.2, -this.look.y);
    this.cot.value = Math.sqrt(Math.max(0, 1 - down * down)) / down;
    const tone = 0.5 + 0.5 * this.light;
    for (const p of this.pool) {
      if (p.life <= 0) continue;
      p.age += dt;
      if (p.max !== Infinity) p.life -= dt;
      const show = p.life > 0 && p.on;
      p.s.visible = show;
      if (!show) continue;
      p.x += p.vx * dt;
      p.z += p.vz * dt;
      const span = p.last - p.first + 1;
      const f = p.first + (p.fps > 0 ? Math.floor(p.age * p.fps) % span : Math.min(span - 1, Math.floor((p.age / p.max) * span)));
      const st = p.strip;
      // (at whole texels on screen: its middle on a texel corner, the cells being an even number of texels)
      this.at.set(p.x, p.y, p.z).applyMatrix4(cam.matrixWorldInverse);
      this.at.x = Math.round(this.at.x / tx) * tx;
      this.at.y = Math.round(this.at.y / ty) * ty;
      this.at.applyMatrix4(cam.matrixWorld);
      p.s.position.copy(this.at);
      p.s.scale.set(st.w / 16, st.h / 16, 1);
      const u = (st.x + f * st.w) / this.sheetW, w = st.w / this.sheetW;
      p.tex.repeat.set(p.flip ? -w : w, st.h / this.sheetH);
      p.tex.offset.set(p.flip ? u + w : u, 1 - (st.y + st.h) / this.sheetH);
      if (this.tint) {
        this.tint(p.x, p.z, this.lit);
        (p.s.material as THREE.SpriteMaterial).color.copy(this.lit);
      } else (p.s.material as THREE.SpriteMaterial).color.setScalar(tone);
    }
  }
}
