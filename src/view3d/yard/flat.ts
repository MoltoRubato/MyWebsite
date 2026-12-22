/* ============================================================
   VIEW3D / YARD / FLAT — the island's 2D mode: the same scene and
   the same rules, drawn the way the rooms' flat art is.

   A camera with no perspective looks north and down at 45 degrees
   with its picture squeezed by sin 45 top to bottom, so a tile of
   ground is a square on screen and anything upright keeps its
   height: the classic top-down view of the room art. The scene is
   drawn small, 16 texels to the tile (the room art's own grain),
   and scaled up with hard pixel edges to the size a pixel of the
   lounge's art has on screen (rounded so a texel is a whole number
   of device pixels; the 3D island uses the same size). The camera follows the player in whole texels
   and the left-over fraction is put back, in whole device pixels,
   when the picture is scaled up, so nothing crawls while the view
   glides. Soft effects (flames, smoke, ripples, glows) are drawn
   in hard-edged bands, like pixel art, instead of as smudges.

   Switching to 3D: the pixels cross-fade into the 3D picture while
   its camera still sits exactly where this one does, then that
   camera swings from this pose to the chase pose (both without
   perspective: only the angle, the squeeze and the zoom move).
   ============================================================ */
import * as THREE from "three";
import { createNoise2D } from "simplex-noise";
import type { Player } from "../../core/types";
import * as L from "../../yard/layout";
import type { YardFrame } from "../../yard/types";
import { FlatChar } from "./flatchar";
import type { Grip } from "./index";
import { PixelPass, compileInSteps, frameOrtho, islandTexel, scrollOneWay, type PixelFrame } from "./pixel";
import { shared } from "./world";

/** Texels per tile: the room art is 16px art shown 2x on a 32px grid. */
const TEXELS = 16;
const PITCH = Math.PI / 4;
const SIN = Math.sin(PITCH);
/**
 * How far back the eye sits. Without perspective it changes nothing in the
 * picture, but the lake's haze and glitter are worked out from where the eye
 * is, so it stays close enough for the water to keep its colour.
 */
const EYE = 30;
/** The modelled world (terrain and lake bed): the view never shows past it. */
const WORLD = { x0: -30, x1: L.SIZE.w + 30, z0: -30, z1: L.SIZE.h + 34 };
/** In the flat picture: the share of the grass blades drawn, and how much of the wind reaches the leaves. */
const TUFTS = 0.3, CALM = 0.35;
const REDUCED = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const smooth = (t: number): number => t * t * (3 - 2 * t);
const smooth01 = (a: number, b: number, v: number): number => smooth(clamp((v - a) / (b - a), 0, 1));
const damp = (rate: number, dt: number): number => 1 - Math.exp(-rate * dt);
const noise = createNoise2D(L.rng(1616));

export interface FlatInput {
  y: YardFrame;
  player: Player;
  time: number;
  dt: number;
  /** The chase camera's pose this frame: what it looks at, its yaw and pitch, and its device px per texel. */
  look: THREE.Vector3;
  yaw: number;
  pitch: number;
  scale3: number;
  /** Stage size, CSS px. */
  width: number;
  height: number;
  /** CSS px that one px of the 2D room canvas covers. */
  scale: number;
  /** Device px per CSS px. */
  dpr: number;
  /** 0 = the flat pose, 1 = the chase camera (as the rooms' blend: eased here). */
  blend: number;
  /** How much of the picture is the flat pixel one: 1 all of it, 0 none. */
  mix: number;
}

export interface FlatFrame {
  /** Camera yaw to hand the scene (what faces the camera turns with it). */
  yaw: number;
  /** Centre of the sun's shadow box, or null to keep the chase camera's. */
  sun: THREE.Vector3 | null;
  /** 0 flat .. 1 full 3D: how much of the 3D mode's lens effects to put on. */
  live: number;
  /** The pose to draw the 3D picture from: the chase pose, or part of the way to this view's while the modes swap. */
  look: THREE.Vector3;
  pitch: number;
  /** Device px per texel. */
  scale: number;
  /** How much the picture is squeezed top to bottom (1 none; this view's is sin 45). */
  squeeze: number;
}

/** The parts of the island scene the flat view needs to reach. */
export interface FlatScene {
  scene: THREE.Scene;
  /** The player's 3D figure: swapped for a sprite while the view is flat. */
  figure: THREE.Group;
  /** How the things in the player's hands are held: the sprite is smaller than the figure. */
  grip: Grip;
}

export interface Flat {
  /** Work out this frame's flat view. Call once the chase camera is posed and before the scene is updated. */
  begin(s: FlatInput): FlatFrame;
  /** Draw the frame: the flat picture, the 3D one (through `draw3d`), or one over the other while they swap. */
  draw(draw3d: () => void): void;
  /** True while the flat picture is all that is drawn. */
  only(): boolean;
  /** The flat picture's line of sight through a point of the screen, and where a point of the world is on it (pixel.ts). */
  ray(fx: number, fy: number, from: THREE.Vector3, to: THREE.Vector3): boolean;
  spot(p: THREE.Vector3, out: THREE.Vector2): boolean;
  /** Arriving on the island: the view starts on the player instead of gliding over from where it last was. */
  reset(): void;
  /** Compile this view's own shader variants ahead of time (into `target`, as the small picture is drawn). */
  warm(target: THREE.WebGLRenderTarget): Promise<void>;
  dispose(): void;
}

/**
 * Where the flat picture's ground scrolls to along one axis this frame (texels), and the share `k` of the sprite's
 * rounding `sn` it takes up (kept for the next frame). `cam` is the view's centre and `moved` how far it went this
 * frame, `ran` how far the sprite went and `stepped` how many whole texels it was drawn on (all texels). Taken up
 * whole (k = 1), the sprite holds still on screen and the ground steps a texel at a time under it, one way only
 * (pixel.ts scrollOneWay). But while the sprite runs ahead of the view the way the view goes (setting off, or
 * climbing on screen while the view keeps its height), the ground held still until the sprite crossed a texel and
 * then caught up: stop and go (3, 0, 1, 2, 0, 1, 3, 3, 3, 3, 0, 3 px a frame setting off north), or 1, 6, 1, 5, 2 px
 * a frame climbing. There the ground follows the view itself (k eases to 0, a tenth a frame) and the sprite steps
 * its texels out ahead of it. The ground never moves against the view, the sprite never steps back on screen, and it
 * stays within a texel of where k = 1 puts it.
 */
function scrollTake(was: number, cam: number, sn: number, moved: number, ran: number, stepped: number, k: number): [number, number] {
  const want = cam + sn, rel = ran - moved, ahead = moved * rel > 0 && Math.abs(rel) > 0.04;
  k = Math.min(1, Math.max(0, k + Math.max(-0.1, Math.min(0.1, (ahead ? 0 : 1) - k))));
  if (k >= 1 && !ahead) return [scrollOneWay(was, want, moved), 1];
  let lo = moved > 1e-6 ? 0 : -Infinity, hi = moved < -1e-6 ? 0 : Infinity;
  if (rel > 0.04) hi = Math.min(hi, stepped);
  else if (rel < -0.04) lo = Math.max(lo, stepped);
  const to = cam + k * sn;
  const u = lo <= hi ? was + Math.min(hi, Math.max(lo, to - was)) : was + stepped;
  return [Math.min(want + 0.999, Math.max(want - 0.999, u)), k];
}

export function createFlat(renderer: THREE.WebGLRenderer, yard: FlatScene): Flat {
  const scene = yard.scene;
  const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, -120, EYE * 2 + 240);
  const low: PixelFrame = { w: 2, h: 2, scale: 2, offset: new THREE.Vector2() };
  const char = new FlatChar();
  scene.add(char.group);

  // ---- the small picture: drawn, inked and scaled up with hard edges by the island's pixel pass ----
  const pass = new PixelPass(renderer);

  // ---- the effects (flames, sparks, smoke, glints, ripples, foam, glows) ----
  // Camera-facing sprites undo the squeeze, or every spark and flame would be stretched tall. And
  // in the flat picture every soft-edged effect is drawn in a few flat steps of opacity instead of
  // a smooth falloff, so a puff of smoke or a ripple ring comes out as hard-edged pixel shapes in
  // bands, the way pixel art draws them, rather than a blurred smudge.
  const squash = { value: 1 };
  const crisp = { value: 0 };
  const STEPS = /* glsl */ `
	if ( uFlatQ > 0.5 ) gl_FragColor.a = floor( gl_FragColor.a * 3.0 + 0.5 ) / 3.0;`;
  // Flames glow by adding light, and drawn small over ground their own fire lights orange they all
  // but vanish. In the flat picture they are painted instead: solid bands of red, orange and
  // yellow from the rim to the heart of the flame, over whatever is behind them.
  const flameInk = {
    rim: { value: new THREE.Color(0xc8361a) },
    body: { value: new THREE.Color(0xf7851f) },
    heart: { value: new THREE.Color(0xffd65a) },
  };
  const FLAME = /* glsl */ `
	if ( uFlatQ > 0.5 ) {
		float a = gl_FragColor.a;
		// (inside a tongue of flame, wide at the base and running to a point: the kit's particle pictures are
		// blobs, two of them cut off straight down one side, and that edge stood in the fire)
		float fy = clamp( ( vMapUv.y - 0.12 ) / 0.88, 0.0, 1.0 );
		float hw = 0.47 * pow( 1.0 - fy, 0.75 ) + 0.03;
		a *= 1.0 - smoothstep( hw - 0.12, hw, abs( vMapUv.x - 0.5 ) );
		if ( a < 0.14 ) discard;
		// (marked OVERLAY, pixel.ts: the outline pass leaves its texels as painted. It writes no depth, and the
		// log behind the fire had its outline drawn straight across the flame)
		gl_FragColor = vec4( a < 0.28 ? uFlameRim : a < 0.42 ? uFlameBody : uFlameHeart, 0.125 );
	}`;
  const flameMats: THREE.Material[] = [];
  const patched = new WeakSet<THREE.Material>();
  let scanIn = 0;
  function patchFx(): void {
    scene.traverse((o) => {
      const mat = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (!mat || Array.isArray(mat) || patched.has(mat) || o.userData.flatKeep) return;
      const sprite = (o as THREE.Sprite).isSprite === true;
      const soft = mat.transparent && !!(mat as THREE.MeshBasicMaterial).map && (sprite || (o as THREE.Points).isPoints === true || (mat as THREE.MeshBasicMaterial).isMeshBasicMaterial === true);
      if (!sprite && !soft) return;
      const flame = sprite && o.name === "flame";
      patched.add(mat);
      if (flame) {
        flameMats.push(mat);
        // (painted, crispOn: its colour as it is and its alpha the OVERLAY mark, nothing blended)
        mat.blendSrc = mat.blendSrcAlpha = THREE.OneFactor;
        mat.blendDst = mat.blendDstAlpha = THREE.ZeroFactor;
      }
      const prev = mat.onBeforeCompile;
      const key = mat.customProgramCacheKey();
      mat.onBeforeCompile = (sh, r) => {
        prev.call(mat, sh, r);
        if (sprite) {
          sh.uniforms.uFlatY = squash;
          // A flame's faint foot is cut off in the flat picture, which leaves the painted flame
          // floating over the fire pit: drop it about a third of a tile so it rises out of the logs.
          const sink = flame ? "\n\tmvPosition.y -= 0.21 * uFlatQ;" : "";
          sh.vertexShader = sh.vertexShader
            .replace("uniform float rotation;", "uniform float rotation;\nuniform float uFlatY;" + (flame ? "\nuniform float uFlatQ;" : ""))
            .replace("mvPosition.xy += rotatedPosition;", "mvPosition.xy += rotatedPosition * vec2( 1.0, uFlatY );" + sink);
        }
        if (soft) {
          sh.uniforms.uFlatQ = crisp;
          let head = "#include <common>\nuniform float uFlatQ;";
          if (flame) {
            sh.uniforms.uFlameRim = flameInk.rim;
            sh.uniforms.uFlameBody = flameInk.body;
            sh.uniforms.uFlameHeart = flameInk.heart;
            head += "\nuniform vec3 uFlameRim, uFlameBody, uFlameHeart;";
          }
          sh.fragmentShader = sh.fragmentShader.replace("#include <common>", head).replace("#include <opaque_fragment>", "#include <opaque_fragment>" + (flame ? FLAME : STEPS));
        }
      };
      mat.customProgramCacheKey = () => key + (flame ? "|flat-flame" : "|flat");
      mat.needsUpdate = true;
    });
  }
  patchFx();

  let turfMesh: THREE.InstancedMesh | null = null;
  const grass = (): THREE.InstancedMesh | null => (turfMesh ??= (scene.getObjectByName("grass") as THREE.InstancedMesh | undefined) ?? null);
  /**
   * The blades as the flat picture draws them. A blade is lit as the turf it grows from (its normal
   * points up), but drawn two-sided its back face gets the normal turned down, and seen from above
   * half the blades show their backs: at dusk those go black and the meadow fills with black specks.
   * Here both faces keep the turf's light.
   */
  let tuftMat: THREE.Material | null = null;
  function tufts(turf: THREE.InstancedMesh): THREE.Material {
    if (tuftMat) return tuftMat;
    const src = turf.material as THREE.Material;
    const m = src.clone();
    const prev = src.onBeforeCompile;
    const key = src.customProgramCacheKey();
    m.onBeforeCompile = (sh, r) => {
      prev.call(src, sh, r);
      sh.fragmentShader = sh.fragmentShader.replace("#include <normal_fragment_begin>", "#include <normal_fragment_begin>\n  normal = normalize( vNormal );");
      // (and they stand still, as the turf art's tufts do, leaning as they did when the wind was calmed
      // here: at this grain each gust redrew a scatter of them all over the picture)
      sh.uniforms.uWind = { value: 0 };
      sh.uniforms.uLean = { value: CALM };
    };
    m.customProgramCacheKey = () => key + "|tufts";
    tuftMat = m;
    return m;
  }
  const far = (): THREE.Object3D | undefined => scene.getObjectByName("far");
  const sky = (): THREE.Object3D | undefined => scene.getObjectByName("sky");

  // ---- the view ----
  /** Where the flat camera looks: ground x, ground z, the height it has settled at and the height it is heading for. */
  const focus = { x: Number.NaN, z: 0, h: 0, hTo: 0, hV: 0, leadX: 0, leadZ: 0, run: 0, asked: false };
  /** This frame's numbers. */
  const f = {
    mix: 0,
    k: 0,
    /** Camera centre in tiles: x, and the screen row (z minus height); and the same with the sprite's rounding taken up. */
    cx: 0,
    cz: 0,
    sx: 0,
    sz: 0,
    tilesW: 1,
    tilesH: 1,
    /** CSS px per texel. */
    texCss: 2,
    /** Device px per texel. */
    px: 2,
    bufW: 1,
    bufH: 1,
    aspect: 1,
  };
  let cur: FlatInput | null = null;
  const buf = new THREE.Vector2();
  let wasFlat = false;
  const sunAt = new THREE.Vector3();
  const flatLook = new THREE.Vector3(), poseLook = new THREE.Vector3(), holeAt = new THREE.Vector3();
  const out: FlatFrame = { yaw: 0, sun: null, live: 1, look: poseLook, pitch: 0, scale: 2, squeeze: 1 };

  /** Follow the player (and whatever they are doing) with the flat camera. */
  function aim(s: FlatInput): void {
    const y = s.y, b = y.boat;
    const px = s.player.x / 32, pz = s.player.y / 32;
    const afloat = b.aboard;
    const base = afloat || y.stance === "swim" ? 0.1 : (y.feet ?? L.groundAt(px, pz));
    // lead a little toward where the canoe (or a sprint) is heading
    const lead = REDUCED ? 0 : afloat ? Math.min(3.2, b.speed * 0.45) : focus.run * 1.1;
    focus.run += ((!afloat && y.gait === "run" ? 1 : 0) - focus.run) * damp(3, s.dt);
    focus.leadX += (Math.sin(y.heading) * lead - focus.leadX) * damp(1.5, s.dt);
    focus.leadZ += (Math.cos(y.heading) * lead - focus.leadZ) * damp(1.5, s.dt);
    let tx = px + focus.leadX, tz = pz + focus.leadZ;
    let asked = false;
    if (y.skip) {
      // frame the throw: the thrower clear of the cards at the top with the water ahead,
      // then halfway out to the stone, so both stay in the picture as long as they fit
      const k = y.skip;
      const gone = k.stone && !REDUCED ? ((k.stone.x - px) * k.dx + (k.stone.z - pz) * k.dz) / 2 : 0;
      const out = Math.max(1.5, gone);
      tx = px + k.dx * out;
      tz = pz + k.dz * out;
      asked = true;
    } else if (y.look) {
      tx = y.look.x;
      tz = y.look.z;
      asked = true;
    }
    if (y.fishing) {
      // a little toward the float
      const bx = y.fishing.bobber.x - px, bz = y.fishing.bobber.z - pz, bl = Math.hypot(bx, bz) || 1;
      tx += (bx / bl) * 1.5;
      tz += (bz / bl) * 1.5;
    }
    const cut = Number.isNaN(focus.x) || (REDUCED && asked !== focus.asked);
    focus.asked = asked;
    if (cut) {
      focus.x = tx;
      focus.z = tz;
      focus.h = focus.hTo = base;
      focus.hV = 0;
    }
    const k = damp(asked ? 3.4 : 7, s.dt);
    focus.x += (tx - focus.x) * k;
    focus.z += (tz - focus.z) * k;
    // The view does not ride every rise and dip of the ground underfoot (the whole picture would bob a
    // texel up and down as you walked a level line across a slope): it moves when the ground has risen
    // or fallen by a third of a tile, and then glides there. In between, the sprite climbs on screen.
    if (Math.abs(base - focus.hTo) > 0.34) focus.hTo = base;
    // (a spring with no overshoot: the glide gathers pace and slows again, it never sets off at full speed)
    const dt = Math.min(s.dt, 0.05), w = 5;
    focus.hV += (w * w * (focus.hTo - focus.h) - 2 * w * focus.hV) * dt;
    focus.h += focus.hV * dt;
  }

  /** Held things, sized and placed for the sprite (k = 1) or the 3D figure (k = 0). */
  function hold(k: number, sitting: boolean): void {
    const g = yard.grip;
    g.y = lerp(1, sitting ? 0.2 : 0.42, k);
    g.rodTilt = lerp(0.55, 1.1, k);
    g.rodLen = lerp(1, 0.7, k);
    // (thin sticks would break up into dashes at 16 texels to the tile)
    g.thick = lerp(1, 2.3, k);
    g.rodThick = lerp(1, 2, k);
    g.paddleDrop = lerp(0, 0.5, k);
    g.paddleLen = lerp(1, 0.62, k);
    g.paddleThick = lerp(1, 2.2, k);
    g.over = lerp(3.1, 2.3, k);
  }

  /**
   * The sprite stands on whole texels of the ground, and the view takes up its rounding: a sprite the view
   * follows holds still on screen while the ground steps under it a whole texel at a time, as a pixel game's
   * scroll does; the ground only ever scrolls the way the view goes, and while the sprite runs ahead of the
   * view (setting off, climbing) the ground follows the view and the sprite steps its texels out ahead (scrollTake).
   * Kept here: the view's centre last frame and the ground's scroll then (texels, across and down the
   * rows), what was taken up (tiles; the 3D pose during a swap uses last frame's), and per axis the sprite's
   * place and whole texel last frame (pu, pv, du, dv) and the share of its rounding taken up (ku, kv).
   */
  const takeUp = { cx: Number.NaN, cz: 0, u: 0, v: 0, tx: 0, tz: 0, pu: 0, pv: 0, du: 0, dv: 0, ku: 1, kv: 1 };
  function begin(s: FlatInput): FlatFrame {
    cur = s;
    f.mix = clamp(s.mix, 0, 1);
    f.k = 1 - smooth(clamp(s.blend, 0, 1));
    const flat = f.mix > 0 || f.k > 0;
    // (the 3D picture is pixel art too: its effects get the same bands)
    if (--scanIn <= 0) {
      scanIn = 90;
      patchFx();
    }
    out.yaw = s.yaw;
    out.sun = null;
    out.live = 1;
    poseLook.copy(s.look);
    out.pitch = s.pitch;
    out.scale = s.scale3;
    out.squeeze = 1;
    if (!flat) {
      if (wasFlat) restore();
      wasFlat = false;
      focus.x = Number.NaN;
      takeUp.cx = Number.NaN;
      takeUp.tx = takeUp.tz = 0;
      return out;
    }
    wasFlat = true;
    aim(s);
    hold(f.k, s.y.stance === "sit" || s.y.stance === "row");

    f.aspect = s.width / s.height;
    // A texel is as big as a pixel of the lounge's art on screen, a whole number of device pixels
    // (pixel.ts islandTexel), so every texel comes out the same hard-edged square.
    f.px = islandTexel(s.scale, s.dpr);
    f.texCss = f.px / s.dpr;
    const tile = TEXELS * f.texCss; // CSS px per tile
    f.tilesW = s.width / tile;
    f.tilesH = s.height / tile;
    // the body of the sprite in the middle of the picture, and never a view past the edge of the world
    let cx = focus.x, cz = focus.z - focus.h - 0.75;
    const hw = f.tilesW / 2, hh = f.tilesH / 2;
    cx = hw * 2 >= WORLD.x1 - WORLD.x0 ? (WORLD.x0 + WORLD.x1) / 2 : clamp(cx, WORLD.x0 + hw, WORLD.x1 - hw);
    cz = hh * 2 >= WORLD.z1 - WORLD.z0 ? (WORLD.z0 + WORLD.z1) / 2 : clamp(cz, WORLD.z0 + hh, WORLD.z1 - hh);
    if (s.y.shake > 0 && !REDUCED) {
      // a knock: a few texels of noise, gone within a second
      const amt = s.y.shake * s.y.shake;
      cx += noise(s.time * 23, 1.3) * amt * 0.2;
      cz += noise(s.time * 23, 7.7) * amt * 0.2;
    }
    f.cx = cx;
    f.cz = cz;
    // (the sprite's rounding is taken up as the picture is drawn, drawLow: the feet's height is only known
    // once the scene is updated; the 3D pose part of the way here uses last frame's)
    f.sx = cx + takeUp.tx;
    f.sz = cz + takeUp.tz;
    flatLook.set(f.sx, 0, f.sz);

    // the 3D picture's pose: part of the way from the chase pose to this one
    const k = f.k;
    if (k > 0) {
      let yaw = Math.atan2(Math.sin(s.yaw), Math.cos(s.yaw));
      if (yaw > Math.PI) yaw -= Math.PI * 2;
      poseLook.copy(s.look).lerp(flatLook, k);
      out.yaw = yaw * (1 - k);
      out.pitch = lerp(s.pitch, PITCH, k);
      out.scale = lerp(s.scale3, f.px, k);
      out.squeeze = lerp(1, SIN, k);
    }
    // the sun's shadow box moves in steps, so shadow edges hold still on the texel grid while you walk
    sunAt.set(Math.round(cx / 4) * 4, 0, Math.round((cz + 2) / 4) * 4);
    out.sun = f.k >= 1 ? sunAt : null;
    out.live = 1 - f.k;
    return out;
  }

  /** The scene as the flat picture wants it (amount 1), as the 3D one does (0), or in between. */
  function dress(flat: number, snap: boolean): void {
    const s = cur!;
    const live = 1 - flat;
    // the sprite hands over to the figure early in the move, in one frame (dissolved one into the other over
    // a quarter of a second, the two showed at once, a dithered double of the player)
    const fig = live > 0.18 ? 1 : 0, deep = smooth01(0.04, 0.8, live);
    const g = yard.figure;
    g.visible = fig > 0;
    // (as big as the sprite all the way: a figure's pixel is a texel, the sprite's size. Shrunk to 1/1.22 as it
    // went flat, a size from when figures were drawn bigger, it changed size by three texels at the swap)
    g.scale.set(1, 1, 0.04 + 0.96 * deep);
    const px = s.player.x / 32, pz = s.player.y / 32;
    char.update({
      key: s.player.char,
      x: px,
      y: g.position.y,
      z: pz,
      moving: s.player.moving,
      frame: s.player.frame,
      time: s.time,
      yard: s.y,
      snap,
      // (its oval goes with it: the figure has the same one, actors.ts, from the same frame)
      show: 1 - fig,
    });
    const fr = far(), sk = sky();
    if (fr) fr.visible = flat < 1;
    if (sk) sk.visible = flat < 1;
  }
  function restore(): void {
    yard.figure.visible = true;
    yard.figure.scale.set(1, 1, 1);
    char.group.visible = false;
    const fr = far(), sk = sky();
    if (fr) fr.visible = true;
    if (sk) sk.visible = true;
    squash.value = 1;
    hold(0, false);
  }

  /**
   * Take up the sprite's rounding (see takeUp) and set where the flat picture looks this frame. (In step with the
   * flat picture's share of the screen, so the swap between the views never moves the picture in one frame; and
   * from the feet's height this frame: from last frame's, walking up or down a slope, the sprite and the take-up
   * rounded its row differently now and then and it jumped a texel on screen and back.)
   */
  function settle(s: FlatInput): void {
    const px = s.player.x / 32, row = s.player.y / 32 - yard.figure.position.y, w = f.mix;
    const pu = px * TEXELS, pv = row * TEXELS, du = Math.round(pu), dv = Math.round(pv);
    let u = (f.cx + (Math.round(px * TEXELS) / TEXELS - px) * w) * TEXELS;
    let v = (f.cz + (Math.round(row * TEXELS) / TEXELS - row) * w) * TEXELS;
    if (!Number.isNaN(takeUp.cx) && w >= 1 && s.dt < 0.1) {
      [u, takeUp.ku] = scrollTake(takeUp.u, f.cx * TEXELS, du - pu, (f.cx - takeUp.cx) * TEXELS, pu - takeUp.pu, du - takeUp.du, takeUp.ku);
      [v, takeUp.kv] = scrollTake(takeUp.v, f.cz * TEXELS, dv - pv, (f.cz - takeUp.cz) * TEXELS, pv - takeUp.pv, dv - takeUp.dv, takeUp.kv);
    } else takeUp.ku = takeUp.kv = 1;
    takeUp.pu = pu;
    takeUp.pv = pv;
    takeUp.du = du;
    takeUp.dv = dv;
    takeUp.u = u;
    takeUp.v = v;
    takeUp.cx = f.cx;
    takeUp.cz = f.cz;
    f.sx = u / TEXELS;
    f.sz = v / TEXELS;
    takeUp.tx = f.sx - f.cx;
    takeUp.tz = f.sz - f.cz;
    flatLook.set(f.sx, 0, f.sz);
  }

  function drawLow(): void {
    const s = cur!;
    settle(s);
    renderer.getDrawingBufferSize(buf);
    // whole texels for the camera; the fraction goes back in when the picture is scaled up
    frameOrtho(ortho, flatLook, 0, PITCH, f.px, SIN, EYE, buf.x, buf.y, low);
    ortho.near = -120;
    ortho.far = EYE * 2 + 240;
    ortho.updateProjectionMatrix();
    squash.value = SIN;
    // what hides the player turns see-through here as in 3D (index.ts fadeHiders): only what is nearer
    // than the player, measured from this camera
    const hole = shared.uHole.value.w;
    holeAt.set(s.player.x / 32, yard.figure.position.y, s.player.y / 32).applyMatrix4(ortho.matrixWorldInverse);
    shared.uHole.value.w = -holeAt.z;
    dress(1, f.mix >= 1);
    const fog = scene.fog as THREE.Fog | null;
    const fogNear = fog ? fog.near : 0, fogFar = fog ? fog.far : 0;
    if (fog) {
      fog.near = 1e4;
      fog.far = 2e4;
    }
    // At this grain a full meadow of blades in a stiff breeze is a field of flickering specks:
    // draw a share of the blades as tufts on the turf, and let the wind only stir them.
    const wind = shared.uWind.value;
    shared.uWind.value = wind * CALM;
    const turf = grass();
    const blades = turf ? turf.count : 0;
    const turfMat = turf ? turf.material : null;
    if (turf) {
      turf.count = Math.floor(blades * TUFTS);
      turf.material = tufts(turf);
    }
    crispOn(true);
    pass.draw(scene, ortho, low.w, low.h, 0x1b5f8f);
    crispOn(false);
    if (turf) {
      turf.count = blades;
      turf.material = turfMat!;
    }
    shared.uWind.value = wind;
    if (fog) {
      fog.near = fogNear;
      fog.far = fogFar;
    }
    shared.uHole.value.w = hole;
    void s;
  }

  function present(): void {
    pass.present(f.px, low.offset, f.mix);
  }

  /** Soft effects in hard-edged bands and flames painted, as both pixel pictures (this one and the 3D one) want them. */
  function crispOn(on: boolean): void {
    crisp.value = on ? 1 : 0;
    for (const m of flameMats) m.blending = on ? THREE.CustomBlending : THREE.AdditiveBlending;
  }

  function draw(draw3d: () => void): void {
    if (!cur || (f.mix <= 0 && f.k <= 0)) {
      crispOn(true);
      draw3d();
      crispOn(false);
      return;
    }
    if (f.mix > 0) drawLow();
    if (f.mix < 1) {
      // how much taller than wide the 3D picture's projection draws things
      squash.value = out.squeeze;
      dress(f.k, false);
      crispOn(true);
      draw3d();
      crispOn(false);
    }
    if (f.mix > 0) present();
  }

  /** Compile what only this view draws (the tufts, the banded effects, its pixel pass) before the island shows. */
  async function warm(target: THREE.WebGLRenderTarget): Promise<void> {
    patchFx();
    const turf = grass();
    if (turf) {
      const keep = turf.material;
      turf.material = tufts(turf);
      crispOn(true);
      // (a few programs at a time: the island is not drawn until this is done)
      await compileInSteps(renderer, scene, ortho, target);
      crispOn(false);
      turf.material = keep;
    }
    pass.warm();
  }

  return {
    begin,
    draw,
    warm,
    only: () => f.mix >= 1,
    ray: (fx, fy, from, to) => pass.ray(fx, fy, from, to),
    spot: (p, out) => pass.spot(p, out),
    reset() {
      focus.x = Number.NaN;
      takeUp.cx = Number.NaN;
      takeUp.tx = takeUp.tz = 0;
      focus.leadX = focus.leadZ = focus.run = 0;
    },
    dispose() {
      pass.dispose();
      tuftMat?.dispose();
    },
  };
}
