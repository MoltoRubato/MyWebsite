/* ============================================================
   VIEW3D / YARD — the island scene: puts the world together,
   runs the day/night cycle and plays the moving parts (player,
   canoe and paddle, campfire, wisps, fireflies, fishing line,
   bottles, buoys, marshmallow, skipping stone, spray and dust).
   ============================================================ */
import * as THREE from "three";
import { asset } from "../../asset";
import { createNoise2D } from "simplex-noise";
import type { Player } from "../../core/types";
import * as L from "../../yard/layout";
import type { YardFrame } from "../../yard/types";
import { MARK } from "../../walkmark";
import { CharActor, lightAt, makeMarker } from "../actors";
import { ATLAS_URL } from "./art";
import { addHook, CEL, cel, celLambert, figureLight, loadAtlas } from "./cel";
import { figureMarkPass, HULL, markFigure, OVERLAY, snapCard, TEXEL, WATERLINE, type PixelFrame } from "./pixel";
import { Puffs } from "./puffs";
import { COLLAR, Marks, RIPPLE, WAKE } from "./marks";
import { buildBuoy, buildDressing, buildGrass, buildLake, buildLandmarks, buildNature, buildSky, buildTerrain, buildWater, FADE_ORDER, kitModel, makeNoiseTexture, modelGroup, shared, TWIN_CAP, type FadeOne, type Landmarks } from "./world";

/** Camera pitch the upright player sprite is stretched for. */
export const YARD_PITCH = 0.62;
const STRETCH = 1 / Math.cos(YARD_PITCH);
const REDUCED = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
/** Phones get smaller particle pools. */
const COARSE = typeof matchMedia === "function" && matchMedia("(pointer:coarse)").matches;
const CANOE_SCALE = 4;
/*
  The kit's canoe is longer than the hull the lake's rules float (layout.ts HULL
  each way of the middle): at its full length the moored canoe's stern sat up on
  the beach, and it read as tipped into the air. It is drawn shorter (as wide and
  deep) so that only its pointed ends reach past the rules' hull, a hair
  forward, where the one paddling it sits just behind the middle, with a ring of
  foam on the water round it.
*/
const CANOE_LONG = 0.66, CANOE_AHEAD = 0.05;
/** And narrower than the model, so the shortened hull still reads as a canoe (long and slim), not a tub. */
const CANOE_WIDE = 0.74;
const PADDLE_SCALE = 3.4;
const UP = new THREE.Vector3(0, 1, 0);
const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);
const lum = (c: THREE.Color): number => c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722;
const smooth01 = (t: number): number => {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
};
/** A marshmallow's colour as it cooks: [heat, colour]. */
const MALLOW: [number, number][] = [
  [0, 0xfff8ec],
  [0.35, 0xf8e6bd],
  [0.62, 0xe9bd74],
  [0.73, 0xd79a4c],
  [0.82, 0xa9652c],
  [0.93, 0x4a2a14],
  [1.2, 0x1b1410],
];
const noise = createNoise2D(L.rng(808));
const texLoader = new THREE.TextureLoader();
const fxTex = (name: string): THREE.Texture => {
  const t = texLoader.load(asset("assets/yard/fx/" + name + ".png"));
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
};
/*
  The island's drawn effects (scripts/build_island_pixels.py: fx.png): the wisp's
  flame, a firefly's blink, the bite's "!". Each is drawn a texel to a pixel of
  the sheet, so it comes out as crisp as the figures.
*/
const FX_W = 64, FX_H = 32;
let fxSheet: THREE.Texture | null = null;
function fxFrame(x: number, y: number, w: number, h: number): THREE.Texture {
  if (!fxSheet) {
    fxSheet = texLoader.load(asset("assets/yard/pixel/fx.png"));
    fxSheet.colorSpace = THREE.SRGBColorSpace;
    fxSheet.magFilter = fxSheet.minFilter = THREE.NearestFilter;
    fxSheet.generateMipmaps = false;
  }
  const t = fxSheet.clone();
  t.repeat.set(w / FX_W, h / FX_H);
  t.offset.set(x / FX_W, 1 - (y + h) / FX_H);
  return t;
}
/**
 * Kenney's pirate bottle, recoloured from its own palette (pirate colormap.png): the wide skin-pink label
 * round its middle (on the water it read as a face, a green blob with a peach end) becomes the pale rolled
 * message inside the glass, and the lip at its neck a brown cork. Built once, shared by every bottle.
 */
let bottleGeoMade: THREE.BufferGeometry | null = null;
function bottleGeo(src: THREE.BufferGeometry): THREE.BufferGeometry {
  if (bottleGeoMade) return bottleGeoMade;
  const g = src.index ? src.toNonIndexed() : src.clone();
  const pos = g.getAttribute("position"), uv = g.getAttribute("uv");
  for (let t = 0; t + 2 < pos.count; t += 3) {
    const ys = [pos.getY(t), pos.getY(t + 1), pos.getY(t + 2)];
    const lo = Math.min(...ys), hi = Math.max(...ys);
    // (model units: the label band runs 0.115..0.429 up the body, the lip 0.792..0.89)
    const paper = lo > 0.11 && hi < 0.435, cork = lo > 0.785;
    if (!paper && !cork) continue;
    for (let k = 0; k < 3; k++) {
      // palette texels: paper (253,228,199) over (251,222,189); cork (151,89,65) over (137,85,65)
      const [px, py] = paper ? (ys[k] > 0.3 ? [34, 258] : [34, 282]) : ys[k] > 0.85 ? [420, 452] : [420, 492];
      uv.setXY(t + k, (px + 0.5) / 512, (py + 0.5) / 512);
    }
  }
  bottleGeoMade = g;
  return g;
}
/** Shader hook: marks a sprite as an overlay for the ink pass (pixel.ts OVERLAY). */
const overlaid = (sh: THREE.WebGLProgramParametersWithUniforms): void => void (sh.fragmentShader = sh.fragmentShader.replace("#include <fog_fragment>", "#include <fog_fragment>\n  " + OVERLAY));
/** The "use me" marker, in texels. */
const MARKER_W = 11, MARKER_H = 7;
/**
 * A sprite of the effects sheet, a texel to a pixel (1/16 tile). Cut out (no blending) and marked
 * as an overlay for the ink pass (pixel.ts OVERLAY): it wears its own drawn outline, and no line of
 * the scene behind it is drawn across it.
 */
function fxSprite(x: number, y: number, w: number, h: number): THREE.Sprite {
  // (it writes no depth, and is drawn after the scene: a glow's depth made the outline pass ring every
  // dot of it with dark texels, and it hides nothing anyway)
  const m = new THREE.SpriteMaterial({ map: fxFrame(x, y, w, h), transparent: false, alphaTest: 0.5, toneMapped: false, depthWrite: false });
  addHook(m, "overlay", overlaid);
  const s = new THREE.Sprite(m);
  s.scale.set(w / 16, h / 16, 1);
  s.renderOrder = FX_ORDER;
  return s;
}
/** Effects drawn over the scene come after it (before the figures' silhouettes and the see-through twins). */
const FX_ORDER = 20;

/** The dock's lantern (world.ts buildLandmarks puts it there): its light falls on the water. */
const DOCK_LAMP = { x: L.DOCK.x0 + 0.05 - 0.58, y: L.DOCK.y + 2.2, z: L.DOCK.z1 - 0.25 };

// ---------- time of day ----------
interface Key {
  t: number;
  top: number;
  hor: number;
  sun: number;
  sunI: number;
  hemi: number;
  night: number;
  light: number;
}
const KEYS: Key[] = [
  { t: 0.0, top: 0x5a78c8, hor: 0xffb98a, sun: 0xffb070, sunI: 1.5, hemi: 0.55, night: 0.15, light: 0.72 },
  { t: 0.1, top: 0x4a94e6, hor: 0xcfe8ff, sun: 0xfff1d6, sunI: 2.5, hemi: 0.9, night: 0, light: 0.95 },
  { t: 0.25, top: 0x3a86e0, hor: 0xbfe3ff, sun: 0xffffff, sunI: 2.9, hemi: 1.0, night: 0, light: 1 },
  { t: 0.4, top: 0x4f7fd0, hor: 0xffd3a0, sun: 0xffd09a, sunI: 2.4, hemi: 0.86, night: 0, light: 0.94 },
  { t: 0.5, top: 0x3b4f9c, hor: 0xff9460, sun: 0xff8a4a, sunI: 1.4, hemi: 0.52, night: 0.2, light: 0.66 },
  // dusk: a warm violet light, the lamps only just lit (the sundial's "Dusk")
  { t: 0.56, top: 0x34397e, hor: 0xc77a8c, sun: 0xd99ac0, sunI: 1.05, hemi: 0.5, night: 0.38, light: 0.56 },
  // the blue hour, then night: moonlight, lamps full
  { t: 0.64, top: 0x1c2458, hor: 0x4f4a7c, sun: 0xa8b4ff, sunI: 0.9, hemi: 0.46, night: 0.85, light: 0.45 },
  { t: 0.75, top: 0x070b1e, hor: 0x16233f, sun: 0x9fb8ff, sunI: 0.95, hemi: 0.5, night: 1, light: 0.36 },
  { t: 0.93, top: 0x1a2552, hor: 0x5a4a78, sun: 0x9fb8ff, sunI: 0.75, hemi: 0.44, night: 0.75, light: 0.42 },
  { t: 1.0, top: 0x5a78c8, hor: 0xffb98a, sun: 0xffb070, sunI: 1.5, hemi: 0.55, night: 0.15, light: 0.72 },
];
const cA = new THREE.Color(), cB = new THREE.Color();
export function sampleSky(tod: number): { top: THREE.Color; hor: THREE.Color; sun: THREE.Color; sunI: number; hemi: number; night: number; light: number } {
  const t = ((tod % 1) + 1) % 1;
  let i = 0;
  while (i < KEYS.length - 2 && KEYS[i + 1].t <= t) i++;
  const a = KEYS[i], b = KEYS[i + 1];
  const k = (t - a.t) / (b.t - a.t);
  const mix = (x: number, y: number): THREE.Color => cA.set(x).lerp(cB.set(y), k).clone();
  const num = (x: number, y: number): number => x + (y - x) * k;
  return { top: mix(a.top, b.top), hor: mix(a.hor, b.hor), sun: mix(a.sun, b.sun), sunI: num(a.sunI, b.sunI), hemi: num(a.hemi, b.hemi), night: num(a.night, b.night), light: num(a.light, b.light) };
}

export interface Yard {
  scene: THREE.Scene;
  /** Resolves when the models are in (the scene is usable before that, just bare). */
  ready: Promise<void>;
  /** Advance and pose everything for this frame. */
  update(y: YardFrame, player: Player, time: number, dt: number, yaw: number, focus: THREE.Vector3, cam: THREE.Camera, frame: PixelFrame): void;
  /** The ring on the ground where a click sent the player: frame `f` of it (walkmark.ts) at (x, z), or none (-1). Call it before update. */
  ring(f: number, x?: number, z?: number): void;
  /** Current sky / fog colours, for the clear colour and bloom tuning. */
  night(): number;
  /** The player's 3D figure, placed at their feet (the flat 2D view shows a sprite in its place). */
  figure: THREE.Group;
  /** How the things in the player's hands are held (the flat 2D view's sprite is smaller than the figure and holds them lower). */
  grip: Grip;
}

export interface Grip {
  /** Height of the hands above the feet. */
  y: number;
  /** How far over the fishing rod leans; its length and thickness, and the roasting stick's thickness, as multiples. */
  rodTilt: number;
  rodLen: number;
  rodThick: number;
  thick: number;
  /** The paddle: how far below its usual height it is held, and its length and thickness as multiples. */
  paddleDrop: number;
  paddleLen: number;
  paddleThick: number;
  /** Height above the feet of the "!" when a fish bites. */
  over: number;
}

/** The island's heaviest parts (a tenth of a second all told), made ahead by buildYardParts or by createYard itself. */
export interface YardParts {
  noise: THREE.DataTexture;
  terrain: THREE.Mesh;
  water: THREE.Mesh;
  grass: THREE.InstancedMesh;
  marks: Landmarks;
}
/**
 * Make the heavy parts a step at a time, `between` (a task's break) after each: the door's veil keeps
 * falling while the island is built behind it, in place of the page stopping for the whole of it.
 */
export async function buildYardParts(grassCount: number, between: () => Promise<void>): Promise<YardParts> {
  const noise = makeNoiseTexture(128);
  shared.uNoise.value = noise;
  const terrain = buildTerrain();
  await between();
  const water = buildWater();
  await between();
  const grass = buildGrass(grassCount);
  await between();
  const marks = buildLandmarks();
  await between();
  return { noise, terrain, water, grass, marks };
}

export function createYard(grassCount: number, shadowSize: number, parts?: YardParts): Yard {
  const scene = new THREE.Scene();
  shared.uNoise.value = parts?.noise ?? makeNoiseTexture(128);
  // (the camera looks down from 40 tiles back without perspective: nothing it sees is far enough for fog)
  scene.fog = new THREE.Fog(0xbfe3ff, 120, 240);

  const hemi = new THREE.HemisphereLight(0xffffff, 0x4a5a3a, 1);
  const sun = new THREE.DirectionalLight(0xffffff, 3);
  sun.castShadow = true;
  sun.shadow.mapSize.set(shadowSize, shadowSize);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.05;
  sun.shadow.radius = 3;
  const sc = sun.shadow.camera;
  const lightR = new THREE.Vector3(), lightU = new THREE.Vector3(), shadowAt = new THREE.Vector3();
  sc.left = -30;
  sc.right = 30;
  sc.top = 30;
  sc.bottom = -30;
  sc.near = 1;
  sc.far = 160;
  scene.add(hemi, sun, sun.target);

  const sky = buildSky();
  // (the camera looks down without perspective, so no sky or far hills are ever in view: the sky's
  // uniforms are still kept up, for the map's renders)
  scene.add(parts?.terrain ?? buildTerrain(), parts?.water ?? buildWater(), parts?.grass ?? buildGrass(grassCount));
  const marks: Landmarks = parts?.marks ?? buildLandmarks();
  scene.add(marks.group);
  // (a lantern after dark is its lit glass and the pool of light under it: no ring of dots drawn round it,
  // which framed it like a marquee)
  const haloDir = new THREE.Vector3();
  const loading: Promise<unknown>[] = [loadAtlas(ATLAS_URL)];
  const ready = Promise.all([buildNature(), buildDressing(), buildLake()])
    .then((gs) => {
      gs.forEach((g) => scene.add(g));
      return Promise.all(loading);
    })
    .then(() => undefined);

  // ---- player ----
  const actor = new CharActor(STRETCH);
  scene.add(actor.group);
  // (the figure marks the texels it is drawn on: nothing faded to see-through is drawn over it, pixel.ts markFigure)
  actor.group.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.ShaderMaterial | undefined;
    if (m?.uniforms?.tTile && m.uniforms.uAlpha) markFigure(m);
  });
  // (and the ink pass draws no outline of anything faded over the figure's own: after the see-through twins)
  scene.add(figureMarkPass(FADE_ORDER + 5));
  // a little lantern light on the figure after dark, so you can always see where you are: close in front of
  // it and short, so it lights the one carrying it and not a pool of grass round them
  const lantern = new THREE.PointLight(0xffe8cc, 0, 1.5, 1);
  scene.add(lantern);
  // (the rooms' gold triangle, drawn on the island's own grain: 11 x 7 texels, one pixel of art each)
  // Drawn as the effects are: painted whole after the water's marks, and no outline of the scene is drawn across it.
  const marker = makeMarker(MARKER_W, MARKER_H, TEXEL);
  marker.material.blending = THREE.NoBlending;
  marker.material.alphaTest = 0.5;
  addHook(marker.material, "overlay", overlaid);
  scene.add(marker);

  // ---- campfire ----
  const fireY = L.heightAt(L.FIRE.x, L.FIRE.z);
  const flames: THREE.Sprite[] = ["flame_01", "flame_02", "flame_03", "flame_04"].map((n, i) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: fxTex(n), color: i < 2 ? 0xff7a1c : 0xffb238, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    s.position.set(L.FIRE.x, fireY + 0.75, L.FIRE.z);
    s.center.set(0.5, 0.2);
    s.name = "flame"; // (the flat 2D view draws flames in pixel-art bands)
    scene.add(s);
    return s;
  });
  const fireLight = new THREE.PointLight(0xff9a3c, 0, 9, 2);
  fireLight.position.set(L.FIRE.x, fireY + 1.2, L.FIRE.z);
  scene.add(fireLight);
  const smoke = new Puffs(fxTex("smoke_04"), 16, false);
  const sparks = new Puffs(fxTex("spark_04"), 34, true);
  const glints = new Puffs(fxTex("star_06"), 40, true);
  // spray that falls back into the lake, and dust kicked up underfoot
  const drops = new Puffs(fxTex("circle_05"), COARSE ? 28 : 52, false);
  const dust = new Puffs(fxTex("smoke_07"), COARSE ? 14 : 26, false);
  // ripples and flecks of foam on the water, drawn a texel to a pixel (marks.ts): the kit's soft ring and smoke
  // pictures laid flat came out as perfect grey circles, grey slabs and glyphs in the flat view's steps
  const waterSheet = texLoader.load(asset("assets/yard/water/foam.png"));
  waterSheet.colorSpace = THREE.SRGBColorSpace;
  waterSheet.magFilter = waterSheet.minFilter = THREE.NearestFilter;
  waterSheet.generateMipmaps = false;
  const waterMarks = new Marks(waterSheet, COARSE ? 44 : 72);
  // (lit as a level patch of water is, in the island's steps: as the waterline foam round the canoe and buoys)
  const markAt = new THREE.Vector3(), markUp = new THREE.Vector3(0, 1, 0);
  waterMarks.tint = (x, z, out) => void figureLight(lightAt(scene, markAt.set(x, 0.05, z), markUp, out), out);
  // the ring on the ground where a click sent the player: one more mark, laid on the ground as those are on the lake
  const ringSheet = texLoader.load(MARK.src);
  ringSheet.colorSpace = THREE.SRGBColorSpace;
  ringSheet.magFilter = ringSheet.minFilter = THREE.NearestFilter;
  ringSheet.generateMipmaps = false;
  const groundMarks = new Marks(ringSheet, 1, MARK.w * MARK.n, MARK.h);
  groundMarks.near.value = 0.3;
  const ringMark = groundMarks.hold({ x: 0, y: 0, w: MARK.w, h: MARK.h, n: MARK.n }, 0)!;
  const ring = (f: number, x = 0, z = 0): void => {
    ringMark.on = f >= 0;
    if (f < 0) return;
    ringMark.first = ringMark.last = f;
    ringMark.x = x;
    ringMark.z = z;
    ringMark.y = Math.max(0, L.groundAt(x, z)) + 0.06;
  };
  scene.add(smoke.group, sparks.group, glints.group, drops.group, dust.group, waterMarks.group, groundMarks.group);
  // (none under the canoe, within its waterline: there the near half of a mark, drawn as deep as the water in front
  // of it, came up through the floor of the hull as pale specks by the rower)
  const hullAt = new THREE.Vector3();
  const underHull = (x: number, z: number): boolean => {
    boatG.worldToLocal(hullAt.set(x, boatG.position.y, z));
    const u = hullAt.x / 0.36, v = (hullAt.z - CANOE_AHEAD) / 1.24;
    return u * u + v * v < 1;
  };
  /** A ripple spreading from (x, z) to about `size` + 0.3 tiles across (its widest frame is a tile and a half). */
  const ripple = (x: number, z: number, size: number, life = 1.5): void => {
    if (!underHull(x, z)) waterMarks.spawn(RIPPLE, x, z, life, { last: Math.round(clamp(((0.3 + size) * 16 - 8) / 4, 1, 4)) });
  };
  /** A fleck of foam breaking up, drifting at (vx, vz). */
  const fleck = (x: number, z: number, life: number, vx = 0, vz = 0): void => {
    if (!underHull(x, z)) waterMarks.spawn(WAKE, x, z, life, { vx, vz });
  };
  // a swimmer (or a wader) wears a ring of foam where the body meets the water
  // (drawn foam, its crests moving round, marks.ts COLLAR: the kit's ring picture, cut into the flat view's bands,
  // came out a grey slab with square holes, the same every frame)
  const collar = waterMarks.hold(COLLAR, 5);
  let collarOn = 0;
  let wet = 0xe8f7ff;
  /** Droplets thrown up from the water at (x, z): `up` and `out` are speeds, (dx, dz) a shared push. */
  const spray = (x: number, z: number, n: number, up: number, out: number, dx = 0, dz = 0): void => {
    for (let i = 0; i < n; i++) {
      const an = Math.random() * 6.28, sp = out * (0.35 + Math.random() * 0.65);
      drops.spawn(tmp.set(x, 0.08, z), tmp2.set(Math.cos(an) * sp + dx, up * (0.55 + Math.random() * 0.6), Math.sin(an) * sp + dz), 0.5 + Math.random() * 0.25, 0.17, 0.05, wet, 0.9, 0.4, 9.5);
    }
  };

  // ---- the canoe ----
  const boatG = new THREE.Group();
  boatG.rotation.order = "YXZ";
  const paddleG = new THREE.Group(); // the paddle, its handle's top at PAD_TOP up its shaft
  boatG.add(paddleG);
  boatG.position.set(L.MOORING.x, 0.07, L.MOORING.z);
  scene.add(boatG);
  loading.push(
    Promise.all([modelGroup("canoe", CANOE_SCALE), modelGroup("canoe_paddle", PADDLE_SCALE)]).then(([hull, blade]) => {
      hull.scale.z *= CANOE_LONG;
      hull.scale.x *= CANOE_WIDE;
      hull.position.z = CANOE_AHEAD;
      // (marked for the outline pass: lined where it meets the foam at its waterline, pixel.ts HULL)
      const marked = new Set<THREE.Material>();
      hull.traverse((o) => {
        const mat = (o as THREE.Mesh).material as THREE.Material | undefined;
        if (!(o as THREE.Mesh).isMesh || !mat || marked.has(mat)) return;
        marked.add(mat);
        // (last of all: the kit's leaf-coloured inside of the hull is foliage to the outline pass otherwise)
        addHook(mat, "hull", (sh) => (sh.fragmentShader = sh.fragmentShader.replace(/}\s*$/, "  " + HULL + "\n}")));
      });
      boatG.add(hull);
      blade.rotation.x = Math.PI / 2; // the model lies along z with its blade at +z: stand it blade down
      blade.position.y = -0.41;
      // (made thicker than the kit's, the shaft most: at 16 texels to the tile its shaft was under a texel across
      // and broke into dashes, and scaled up whole, its blade was a slab nine texels wide)
      blade.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const g = m.geometry.clone(), p = g.getAttribute("position");
        for (let i = 0; i < p.count; i++) {
          // (model units: the shaft runs z -0.335 .. 0.061, the blade on to 0.255; it is 0.015 / 0.036 thick in y round -0.032)
          const bladeEnd = p.getZ(i) > 0.08;
          p.setX(i, p.getX(i) * (bladeEnd ? 1.25 : 1.3));
          p.setY(i, -0.032 + (p.getY(i) + 0.032) * (bladeEnd ? 1.4 : 2.4));
        }
        g.computeVertexNormals();
        m.geometry = g;
      });
      paddleG.add(blade);
    }),
  );
  // where the hull meets the water: a ring of foam a texel or so wide round its waterline (seen from
  // above, the hull's flared sides hide the line on the hull itself)
  (() => {
    // (the hull's size where it meets the water, under its flared sides and upswept ends: drawn at the
    // gunwale's size, the ring stood out past the stern and down one side, off the hull)
    const a = 0.15 * CANOE_SCALE * 0.78 * CANOE_WIDE, b = 0.575 * CANOE_SCALE * CANOE_LONG * 0.8, w = 0.07, n = 40;
    const pos: number[] = [], idx: number[] = [];
    for (let i = 0; i < n; i++) {
      const t = (i / n) * Math.PI * 2, c = Math.cos(t), s = Math.sin(t);
      // pointed at bow and stern, as the hull is
      const k = Math.pow(Math.abs(c), 0.7);
      pos.push(Math.sign(s) * a * Math.pow(Math.abs(s), 0.8), 0, c * b + CANOE_AHEAD, Math.sign(s) * (a + w) * Math.pow(Math.abs(s), 0.8), 0, c * (b + w * (0.6 + k)) + CANOE_AHEAD);
      const j = (i + 1) % n;
      idx.push(i * 2, j * 2, i * 2 + 1, j * 2, j * 2 + 1, i * 2 + 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(new Array(pos.length).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    g.setIndex(idx);
    const m = celLambert(0xeef6fa, {}, { side: THREE.DoubleSide });
    addHook(m, "inkless", (sh) => {
      sh.fragmentShader = sh.fragmentShader
        // (lit from above whichever face is seen)
        .replace("#include <normal_fragment_begin>", "#include <normal_fragment_begin>\n  normal = normalize( vNormal );")
        .replace("#include <dithering_fragment>", "#include <dithering_fragment>\n  " + WATERLINE);
    });
    const mesh = new THREE.Mesh(g, m);
    mesh.name = "waterline";
    // (carried by the boat, so it rolls, rocks and turns with the hull and stays round it; laid on the
    // water where the boat floats at rest)
    mesh.position.y = 0.012 - 0.07;
    boatG.add(mesh);
    return mesh;
  })();
  /** Springs for the hull (roll, pitch, how low it sits) and counters for the wake. */
  const sea = { roll: 0, rollV: 0, pitch: 0, pitchV: 0, dip: 0, dipV: 0, wake: 0, wakeSide: 1, swimWake: 0, bow: 0, churn: 0, stroke: -1, tick: -1, side: 0, swap: 2, dipLate: 0 };
  /**
   * The paddle's pose in the hull's frame, eased: the top of its handle, which way it points (its +y up the shaft to
   * the handle, +x across the blade) and its length as a multiple of the model's (PAD_FULL long, the handle's top
   * PAD_TOP up from paddleG's middle).
   */
  const pad = { top: new THREE.Vector3(0.14, 0.3, -0.25), q: new THREE.Quaternion(), len: 1 };
  const PAD_TOP = 0.729, PAD_FULL = 2.006;
  /**
   * Working the paddle (hull frame: +z ahead, +x the hull's left, the paddler at the middle): the handle's top in the
   * upper hand, a little across from the blade's side and ahead of the chest, carried forward and back with the
   * stroke (`reach`); and the point where the shaft meets the water, out past the gunwale on the blade's side. The
   * shaft runs from the one through the other, so through the pull the blade is down in the water beside the hull,
   * and coming forward again it is lifted clear and turned edge on. `len`: the paddle's length (tiles); `flat`: how
   * much lower the flat view's sprite holds it. Each row gives the pose with the blade's side away from the camera,
   * square to it and toward it: away, the paddle is held up so its shaft stands above the far gunwale, as the hull
   * hides the water there; toward, it runs down past the near gunwale into the water in front of the hull.
   */
  const PAD = {
    // [blade on the far side, beside the hull as seen, on the near side]
    topX: [0.42, 0.36, 0.34], topY: [1.02, 0.62, 0.8], topZ: [0.72, 0.25, 0.3], topReach: [0.15, 0.25, 0.25],
    wetX: [0.62, 0.7, 0.68], wetZ: [0.85, 0.32, 0.32], wetReach: [0.4, 0.5, 0.5], lift: [0.4, 0.16, 0.55], inboard: [0, 0.04, 0.14], len: 1.05, flat: 0.25,
    // (seconds to carry it across to the other side between strokes: done by the catch; how high the blade goes
    // over the bow on the way seen from behind, and how much longer it takes then, so it is no quicker than a stroke)
    swap: 0.12, over: 1.0, slow: 0.7,
  };
  /** One of PAD's [far, beside, near] rows at `near` (-1 far .. 1 near). */
  const padAt = (row: number[], near: number): number => (near < 0 ? row[1] + (row[0] - row[1]) * -near : row[1] + (row[2] - row[1]) * near);
  /** The handle's top and where the shaft meets the water (hull frame), working with the blade on side `o` (+1: the hull's left). */
  const padPose = (o: number, near: number, reach: number, dip: number, lift: number, flat: number, top: THREE.Vector3, wet: THREE.Vector3): void => {
    top.set(o * padAt(PAD.topX, near), padAt(PAD.topY, near) - PAD.flat * flat + 0.05 * lift - 0.04 * dip, padAt(PAD.topZ, near) + padAt(PAD.topReach, near) * reach);
    wet.set(o * (padAt(PAD.wetX, near) - padAt(PAD.inboard, near) * lift), -0.07 + padAt(PAD.lift, near) * lift, padAt(PAD.wetZ, near) + padAt(PAD.wetReach, near) * reach);
  };
  const padTo = new THREE.Vector3(), padQTo = new THREE.Quaternion(), padEuler = new THREE.Euler(), padWet = new THREE.Vector3();
  const padWas = new THREE.Vector3(), padWetWas = new THREE.Vector3();
  const padX3 = new THREE.Vector3(), padY3 = new THREE.Vector3(), padZ3 = new THREE.Vector3(), padM = new THREE.Matrix4();
  const grip: Grip = { y: 1.0, rodTilt: 0.55, rodLen: 1, rodThick: 1, thick: 1, paddleDrop: 0, paddleLen: 1, paddleThick: 1, over: 3.1 };
  const bladeTip = new THREE.Vector3();

  // ---- bottles adrift ----
  const bottles = L.BOTTLES.map((b, i) => {
    const g = new THREE.Group();
    g.position.set(b.x, 0, b.z);
    g.visible = false;
    const glint = new THREE.Sprite(new THREE.SpriteMaterial({ map: fxTex("magic_05"), color: 0xe6fff4, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    glint.position.y = 1.0;
    g.add(glint);
    scene.add(g);
    loading.push(
      kitModel("pirate", "bottle", 1.25).then((m) => {
        m.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (mesh.isMesh) {
            mesh.geometry = bottleGeo(mesh.geometry);
            // (drawn after the sprite's see-through checker, flatchar.ts ghostMaterial: floating in front of a
            // swimmer, it was drawn under that checker, a slate dither over the face; now it covers the face)
            mesh.renderOrder = 32;
          }
        });
        // lying on its side in the water, half under, the neck a little up: tipped up on end, its green
        // body and pale cork read as someone swimming
        m.rotation.set(0.1, 0, 1.4);
        m.position.set(0.55, 0.02, 0);
        g.add(m);
      }),
    );
    return { g, glint, gone: 0, seed: i * 2.3 + 0.7 };
  });

  // ---- buoys ----
  // Each floats in a ring of foam at its waterline and is lined where it meets it, as the canoe is (pixel.ts HULL,
  // WATERLINE): with none, its red band stopped in a straight row on the flat water. The ring lies on the water
  // and stays level while the buoy rocks and bobs in it; it starts inside the hull, so no water shows between.
  const buoyFoamGeo = new THREE.RingGeometry(0.3, 0.52, 28, 1).rotateX(-Math.PI / 2);
  const buoyFoamMat = celLambert(0xeef6fa, {}, { side: THREE.DoubleSide });
  addHook(buoyFoamMat, "inkless", (sh) => {
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <normal_fragment_begin>", "#include <normal_fragment_begin>\n  normal = normalize( vNormal );")
      .replace("#include <dithering_fragment>", "#include <dithering_fragment>\n  " + WATERLINE);
  });
  const buoyHulls = new Set<THREE.Material>();
  const buoys = L.BUOYS.map((b, i) => {
    const g = new THREE.Group();
    g.position.set(b.x, 0, b.z);
    g.rotation.order = "YXZ";
    scene.add(g);
    const buoy = buildBuoy(i === 0);
    buoy.scale.setScalar(1.25);
    buoy.position.y = -0.05;
    g.add(buoy);
    const body = buoy.children[0] as THREE.Mesh;
    const mat = body.material as THREE.Material;
    if (!buoyHulls.has(mat)) {
      buoyHulls.add(mat);
      addHook(mat, "hull", (sh) => (sh.fragmentShader = sh.fragmentShader.replace(/}\s*$/, "  " + HULL + "\n}")));
    }
    const foam = new THREE.Mesh(buoyFoamGeo, buoyFoamMat);
    foam.name = "waterline";
    foam.position.set(b.x, 0.012, b.z);
    scene.add(foam);
    // (lx, lz: how far it leans toward world +x and +z, radians, on a spring; ox, oz: how far it is nudged off its
    // mooring, tiles, a few hundredths at most)
    return { g, foam, seed: i * 1.9 + 0.3, lx: 0, lz: 0, vx: 0, vz: 0, ox: 0, oz: 0, touch: 0 };
  });
  // the buoy to round next wears a ring on the water (as wide as the gate) and a glow
  const gate = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: fxTex("circle_02"), color: 0xffe27a, transparent: true, opacity: 0, depthWrite: false, toneMapped: false }));
  gate.position.y = 0.045;
  gate.renderOrder = 3;
  gate.visible = false;
  const beacon = new THREE.Sprite(new THREE.SpriteMaterial({ map: fxTex("flare_01"), color: 0xffd76a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
  beacon.visible = false;
  scene.add(gate, beacon);
  let gateOn = 0;

  // ---- marshmallow on a stick ----
  const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.027, 1, 6).translate(0, 0.5, 0), cel(new THREE.MeshLambertMaterial({ color: 0x7e6151 })));
  stick.castShadow = true;
  const mallowMat = cel(new THREE.MeshLambertMaterial({ color: 0xfff8ec, emissive: 0xff6a1c, emissiveIntensity: 0 }));
  const mallow = new THREE.Mesh(new THREE.CapsuleGeometry(0.1, 0.1, 4, 12), mallowMat);
  mallow.castShadow = true;
  const mallowFire = new THREE.Sprite(new THREE.SpriteMaterial({ map: fxTex("flame_02"), color: 0xffa040, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
  mallowFire.center.set(0.5, 0.2);
  mallowFire.name = "flame";
  scene.add(stick, mallow, mallowFire);
  [stick, mallow, mallowFire].forEach((o) => (o.visible = false));
  const roastV = { dip: 0, flare: 0, pop: 0 };
  const hand = new THREE.Vector3(), mallowAt = new THREE.Vector3(L.FIRE.x, fireY + 1.5, L.FIRE.z), aim = new THREE.Vector3();

  // ---- skipping stone ----
  const stone = new THREE.Group();
  stone.visible = false;
  scene.add(stone);
  loading.push(modelGroup("stone_smallFlatA", 0.85).then((m) => void stone.add(m)));

  // ---- wisps: a little drawn flame, four frames ----
  const wisps = L.WISPS.map((w, i) => {
    const g = new THREE.Group();
    const core = fxSprite(0, 0, 8, 10);
    // (after dark, one dotted ring of its light round it)
    const halo = fxSprite(46, 10, 12, 14);
    halo.visible = false;
    g.add(core, halo);
    g.position.set(w.x, L.groundAt(w.x, w.z) + 1.2, w.z);
    g.userData.seed = i * 1.7;
    scene.add(g);
    return { g, core, halo, gone: 0 };
  });

  // ---- fireflies (night only) ----
  const FLY = 80;
  const flyGeo = new THREE.BufferGeometry();
  const flyPos = new Float32Array(FLY * 3);
  const flyHome: number[] = [];
  const FR = L.rng(64);
  for (let i = 0; i < FLY; i++) {
    let x = 0, z = 0;
    for (let k = 0; k < 40; k++) {
      x = 5 + FR() * 46;
      z = 4 + FR() * 34;
      if (L.heightAt(x, z) > 0.6) break;
    }
    flyHome.push(x, z, FR() * 10);
  }
  flyGeo.setAttribute("position", new THREE.BufferAttribute(flyPos, 3));
  flyGeo.setAttribute("aSeed", new THREE.BufferAttribute(new Float32Array(flyHome.filter((_, i) => i % 3 === 2)), 1));
  // each a drawn blink of 5 texels (fx.png), a texel to a pixel: lit, dim, gone, in its own time
  const flyMat = new THREE.ShaderMaterial({
    uniforms: { map: { value: fxFrame(0, 10, 15, 5) }, uTime: shared.uTime, uOpacity: { value: 0 } },
    depthWrite: false,
    vertexShader: /* glsl */ `
      attribute float aSeed;
      uniform float uTime;
      varying float vFrame;
      void main() {
        float ph = fract( uTime * 0.45 + aSeed * 0.37 );
        vFrame = ph < 0.35 ? 0.0 : ph < 0.5 ? 1.0 : 2.0;
        gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
        gl_PointSize = 5.0;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D map;
      uniform float uOpacity;
      varying float vFrame;
      void main() {
        if ( vFrame > 1.5 ) discard;
        vec2 uv = vec2( ( vFrame * 5.0 + floor( gl_PointCoord.x * 5.0 ) + 0.5 ) / 15.0, 1.0 - ( floor( gl_PointCoord.y * 5.0 ) + 0.5 ) / 5.0 );
        vec4 c = texture2D( map, vec2( 0.0, 0.0 ) + uv * vec2( 15.0 / 64.0, 5.0 / 32.0 ) + vec2( 0.0, 1.0 - 15.0 / 32.0 ) );
        if ( c.a < 0.5 || uOpacity < 0.5 ) discard;
        gl_FragColor = vec4( c.rgb, 1.0 );
        #include <colorspace_fragment>
        ${OVERLAY}
      }`,
  });
  const flies = new THREE.Points(flyGeo, flyMat);
  flies.renderOrder = FX_ORDER;
  flies.frustumCulled = false;
  scene.add(flies);

  // ---- fishing gear ----
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.045, 2.6, 6), cel(new THREE.MeshLambertMaterial({ color: 0x6b4c2c })));
  rod.geometry.translate(0, 1.3, 0);
  rod.castShadow = true;
  const LINE_N = 14;
  const lineGeo = new THREE.BufferGeometry();
  lineGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(LINE_N * 3), 3));
  const line = new THREE.Line(lineGeo, new THREE.LineBasicMaterial({ color: 0xf4f1e8, transparent: true, opacity: 0.85 }));
  line.frustumCulled = false;
  const bobber = new THREE.Group();
  const bobTop = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 8, 0, 6.3, 0, Math.PI / 2), cel(new THREE.MeshLambertMaterial({ color: 0xe63f38 })));
  const bobBot = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 8, 0, 6.3, Math.PI / 2, Math.PI / 2), cel(new THREE.MeshLambertMaterial({ color: 0xf8f8f8 })));
  bobber.add(bobTop, bobBot);
  // (after the sprite's see-through checker, as the bottles: flying out in front of the face on the cast, it was dithered)
  bobTop.renderOrder = bobBot.renderOrder = 32;
  const fishSprite = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false }));
  const fishTex = new Map<string, THREE.Texture>();
  // the bite's "!": drawn a texel to a pixel (fx.png), over everything
  const bang = fxSprite(40, 10, 6, 13);
  bang.material.depthTest = false;
  bang.renderOrder = 21;
  scene.add(rod, line, bobber, fishSprite, bang);
  [rod, line, bobber, fishSprite, bang].forEach((o) => (o.visible = false));

  // ---- what hides the player fades ----
  // Anything that stands in front of the figure and covers any of it on screen (a tree, a bush, a rock, the
  // tent, the house, the mailbox, a signpost, the dock's lamp post...) turns see-through as a whole (world.ts
  // patch(), fadeTwin, fadeable), easing in over a tenth of a second and out over a quarter, and held a moment
  // after it stops covering the figure (no flicker at a crown's edge). The figure is drawn over it in its own
  // colours (pixel.ts markFigure). Whether something covers the figure is worked out against the figure's own
  // shape on screen, a texel at a time: what stands near it is found by bounding spheres, then its triangles
  // are laid over a grid of points on the figure (a texel apart, a couple of texels round it, so a fade starts
  // just before the cover reaches it), each point at the figure's own depth there. The same in both views.
  interface Fader {
    attr: THREE.InstancedBufferAttribute;
    meshes: THREE.InstancedMesh[];
    /** Until when (time) each copy stays faded, and how far along its fade it is (0 .. 1). */
    hold: Float32Array;
    p: Float32Array;
    twins: { src: THREE.InstancedMesh; pair: THREE.InstancedMesh[] }[];
    twinFade: THREE.InstancedBufferAttribute;
    /** Each copy's bounding sphere: centre (x, y, z) and radius, in the world. */
    sphere: Float32Array;
  }
  /** A standalone object that fades as one (world.ts fadeable): its parts and their bounding spheres. */
  interface Single {
    fade: FadeOne;
    parts: { mesh: THREE.Mesh; c: THREE.Vector3; r: number }[];
    hold: number;
    t: number;
    /** Drawn while it fades (the house's rooms). */
    backdrop: THREE.Object3D[];
    /** The part found over the figure last (tried first: behind the house, the same wall frame after frame). */
    last: number;
  }
  let faders: Fader[] | null = null;
  let singles: Single[] = [];
  const fadeFwd = new THREE.Vector3(), fadeSide = new THREE.Vector3(), fadeUp = new THREE.Vector3(), fadeAt = new THREE.Vector3();
  // (in quicker than out: covered part way, the figure went through three looks, whole, cut off at the cover's
  // edge, then seen through it, in a few frames; the grid reaches a little past the figure, so the fade starts
  // just before the cover reaches it, and it is all but done when it does)
  const FADE_TIME = 0.25, FADE_IN = 0.1, FADE_HOLD = 0.3;
  /** Only what stands this far (tiles) in front of the figure's legs counts (not the grass round its feet). */
  const FADE_CLEAR = 0.35;
  /**
   * Above the legs (FADE_LEGS rows) anything nearer than the figure itself by FADE_NEAR counts: a pine's low
   * branches a tile behind the player's feet reach over his head at about his depth, and the depth test drew
   * them over his hair while the fade waited for them to come a third of a tile nearer. And the 3D figure's
   * head is not on the upright line through the feet, which runs nearer the higher it goes: the texels at the
   * top of his hair lie up to FADE_HEAD_DEEP (tiles) behind it facing the camera, and FADE_HEAD_BACK more side-on
   * or with his back to it (measured: a pine 0.24 behind the line drew over his top two rows facing the camera,
   * about 0.45 side-on or facing away and leant into a step north; a fat oak 0.22 behind did not, facing the
   * camera), so over his head, FADE_HEAD_ROWS rows down from the top, the line is let back that far.
   */
  const FADE_NEAR = 0.04, FADE_LEGS = 4, FADE_HEAD_DEEP = 0.27, FADE_HEAD_BACK = 0.25, FADE_HEAD_ROWS = 12;
  /** The grid's reach past the figure's outline, in texels. */
  const FADE_PAD = 2;
  /** The figure on screen, in texels from its feet: how far up it reaches (3D figure, flat sprite, sat or afloat). */
  const FIG_TOP = { live: 24, flat: 29, low: 17 };
  /** Half its width by rows up from the feet: legs, body, head (the sprites' big heads). */
  const figHalf = (row: number): number => (row < 4 ? 5 : row < 12 ? 6 : 7) + FADE_PAD;
  const fadeM = new THREE.Matrix4(), fadeMi = new THREE.Matrix4(), fadeBox = new THREE.Box3(), fadeSph = new THREE.Sphere();
  const ease = (t: number): number => t * t * (3 - 2 * t);
  void ready.then(() => {
    faders = [];
    singles = [];
    // (the world matrices as they will be drawn: this can run before the island's first frame)
    scene.updateMatrixWorld(true);
    scene.traverse((o) => {
      const attr = o.userData.fade as THREE.InstancedBufferAttribute | undefined;
      if (attr) {
        const twins = (o.userData.twins ?? []) as Fader["twins"];
        const meshes = twins.map((t) => t.src);
        // each copy's sphere: round all of the model's parts
        const sphere = new Float32Array(attr.count * 4);
        for (let i = 0; i < attr.count; i++) {
          fadeBox.makeEmpty();
          for (const m of meshes) {
            if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
            m.getMatrixAt(i, fadeMi);
            fadeBox.union(tmpBox.copy(m.geometry.boundingBox!).applyMatrix4(fadeM.multiplyMatrices(m.matrixWorld, fadeMi)));
          }
          fadeBox.getBoundingSphere(fadeSph);
          sphere.set([fadeSph.center.x, fadeSph.center.y, fadeSph.center.z, fadeSph.radius], i * 4);
        }
        faders!.push({ attr, meshes, hold: new Float32Array(attr.count).fill(-1), p: new Float32Array(attr.count), twins, twinFade: o.userData.twinFade as THREE.InstancedBufferAttribute, sphere });
      }
      const one = o.userData.fadeOne as FadeOne | undefined;
      if (one) {
        const parts: Single["parts"] = [];
        o.traverse((m) => {
          const mesh = m as THREE.Mesh;
          if (!mesh.isMesh || mesh.userData.twin || mesh.userData.backdrop) return;
          if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
          tmpBox.copy(mesh.geometry.boundingBox!).applyMatrix4(mesh.matrixWorld).getBoundingSphere(fadeSph);
          parts.push({ mesh, c: fadeSph.center.clone(), r: fadeSph.radius });
        });
        singles.push({ fade: one, parts, hold: -1, t: 0, backdrop: (o.userData.backdrop as THREE.Object3D[] | undefined) ?? [], last: 0 });
      }
    });
  });
  const tmpBox = new THREE.Box3();

  /*
    Does a mesh (drawn with world matrix `mw`) cover the figure? Its vertices are taken to the figure's
    screen frame: texels across (x) and up (y) from the feet, and depth past the feet (z, along the view).
    A point of the figure `y` texels up stands on its upright line through the feet, so its depth is
    y * fz (fz < 0: the camera looks down, the head is nearer than the feet), but for the 3D figure's head,
    whose top lies further back (FADE_HEAD_DEEP). Each triangle that reaches the grid is tested at the grid's
    points inside it: covered where it is nearer than fadeNeed there (fadeHiders sets it per row: the
    figure's depth there, less FADE_CLEAR by the legs, FADE_NEAR above them).
  */
  let fxs = new Float32Array(3072), fys = new Float32Array(3072), fzs = new Float32Array(3072);
  const fadeRow = new THREE.Vector4();
  /** Per grid row (from row -FADE_PAD - 2): how deep a hider must be nearer than; and the most of that from the row up. */
  const fadeNeed = new Float32Array(64), fadeNeedUp = new Float32Array(64);
  function covers(geo: THREE.BufferGeometry, mw: THREE.Matrix4, feet: THREE.Vector3, ax: THREE.Vector3, ay: THREE.Vector3, az: THREE.Vector3, top: number): boolean {
    const pos = geo.getAttribute("position") as THREE.BufferAttribute | THREE.InterleavedBufferAttribute;
    const n = pos.count;
    if (fxs.length < n) {
      fxs = new Float32Array(n);
      fys = new Float32Array(n);
      fzs = new Float32Array(n);
    }
    const e = mw.elements;
    // (each of x, y, z as one row: the axis taken back through the world matrix, the feet taken off)
    const row = (q: THREE.Vector3): THREE.Vector4 =>
      fadeRow.set(
        q.x * e[0] + q.y * e[1] + q.z * e[2],
        q.x * e[4] + q.y * e[5] + q.z * e[6],
        q.x * e[8] + q.y * e[9] + q.z * e[10],
        q.x * e[12] + q.y * e[13] + q.z * e[14] - q.dot(feet),
      );
    const rx = row(ax).clone(), ry = row(ay).clone(), rz = row(az);
    const il = (pos as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute === true;
    const arr = (il ? (pos as THREE.InterleavedBufferAttribute).data.array : (pos as THREE.BufferAttribute).array) as ArrayLike<number>;
    const off = il ? (pos as THREE.InterleavedBufferAttribute).offset : 0, stride = il ? (pos as THREE.InterleavedBufferAttribute).data.stride : pos.itemSize;
    for (let i = 0; i < n; i++) {
      const j = i * stride + off, x = arr[j], y = arr[j + 1], z = arr[j + 2];
      fxs[i] = rx.x * x + rx.y * y + rx.z * z + rx.w;
      fys[i] = ry.x * x + ry.y * y + ry.z * z + ry.w;
      fzs[i] = rz.x * x + rz.y * y + rz.z * z + rz.w;
    }
    const idx = geo.index ? (geo.index.array as ArrayLike<number>) : null;
    const tris = idx ? idx.length : n;
    const lo = -FADE_PAD - 2, hi = top + FADE_PAD, wMax = figHalf(99);
    for (let t = 0; t + 2 < tris; t += 3) {
      const a = idx ? idx[t] : t, b = idx ? idx[t + 1] : t + 1, c = idx ? idx[t + 2] : t + 2;
      const xa = fxs[a], xb = fxs[b], xc = fxs[c], ya = fys[a], yb = fys[b], yc = fys[c];
      const x0 = Math.max(-wMax, Math.ceil(Math.min(xa, xb, xc))), x1 = Math.min(wMax, Math.floor(Math.max(xa, xb, xc)));
      if (x0 > x1) continue;
      const y0 = Math.max(lo, Math.ceil(Math.min(ya, yb, yc))), y1 = Math.min(hi, Math.floor(Math.max(ya, yb, yc)));
      if (y0 > y1) continue;
      const za = fzs[a], zb = fzs[b], zc = fzs[c];
      // (nowhere on it near enough for any row it reaches)
      if (Math.min(za, zb, zc) >= fadeNeedUp[y0 - lo]) continue;
      const det = (xb - xa) * (yc - ya) - (xc - xa) * (yb - ya);
      if (Math.abs(det) < 1e-6) continue;
      for (let y = y0; y <= y1; y++) {
        const half = figHalf(y), need = fadeNeed[y - lo];
        for (let x = Math.max(x0, -half); x <= Math.min(x1, half); x++) {
          const u = ((x - xa) * (yc - ya) - (xc - xa) * (y - ya)) / det, v = ((xb - xa) * (y - ya) - (x - xa) * (yb - ya)) / det;
          if (u < -1e-4 || v < -1e-4 || u + v > 1 + 1e-4) continue;
          if (za + (zb - za) * u + (zc - za) * v < need) return true;
        }
      }
    }
    return false;
  }

  function fadeHiders(px: number, feet: number, pz: number, heading: number, cam: THREE.Camera, frame: PixelFrame, low: boolean, time: number, dt: number): void {
    cam.getWorldDirection(fadeFwd);
    fadeSide.setFromMatrixColumn(cam.matrixWorld, 0).normalize();
    fadeUp.setFromMatrixColumn(cam.matrixWorld, 1).normalize();
    tmp2.set(px, feet, pz).applyMatrix4(cam.matrixWorldInverse);
    shared.uHole.value.set(0, 0, 1, -tmp2.z);
    if (!faders) return;
    // one texel across and up the screen, in world units (the flat view squeezes its picture up the screen)
    const o = cam as THREE.OrthographicCamera;
    const tx = (o.right - o.left) / (o.zoom * Math.max(1, frame.w)), ty = (o.top - o.bottom) / (o.zoom * Math.max(1, frame.h));
    // the figure's axes: texels across, texels up, depth past the feet; and how its depth goes up its height
    const ax = fadeSide.clone().divideScalar(tx), ay = fadeUp.clone().divideScalar(ty), az = fadeFwd;
    const fz = (ty / Math.max(0.05, fadeUp.y)) * fadeFwd.y;
    const live = actor.group.visible, top = low ? FIG_TOP.low : live ? FIG_TOP.live : FIG_TOP.flat;
    fadeAt.set(px, feet, pz);
    const lo = -FADE_PAD - 2, hi = top + FADE_PAD, wMax = figHalf(99);
    // how near a hider must be, row by row (the flat sprite stands on the upright line all the way up)
    const head = top - FADE_HEAD_ROWS;
    // (0 facing the camera, 1 side-on and away)
    const back = Math.min(1, Math.max(0, 1 + (Math.sin(heading) * fadeFwd.x + Math.cos(heading) * fadeFwd.z) / (Math.hypot(fadeFwd.x, fadeFwd.z) || 1)));
    const headDeep = live ? FADE_HEAD_DEEP + FADE_HEAD_BACK * back : 0;
    for (let y = hi; y >= lo; y--) {
      const k = y - lo, deep = headDeep * Math.min(1, Math.max(0, (y - head) / (FADE_HEAD_ROWS - 2)));
      fadeNeed[k] = y * fz + deep - (y < FADE_LEGS ? FADE_CLEAR : FADE_NEAR);
      fadeNeedUp[k] = y === hi ? fadeNeed[k] : Math.max(fadeNeed[k], fadeNeedUp[k + 1]);
    }
    // (the sphere test: in texels across and up, and depth)
    const nearest = fadeNeedUp[0];
    const near = (cx: number, cy: number, cz: number, r: number): boolean => {
      const dx = cx - px, dy = cy - feet, dz = cz - pz;
      const sx = (dx * fadeSide.x + dy * fadeSide.y + dz * fadeSide.z) / tx, sy = (dx * fadeUp.x + dy * fadeUp.y + dz * fadeUp.z) / ty;
      const sz = dx * fadeFwd.x + dy * fadeFwd.y + dz * fadeFwd.z;
      return Math.abs(sx) < r / tx + wMax && sy + r / ty > lo && sy - r / ty < hi && sz - r < nearest;
    };
    for (const f of faders) {
      const s = f.sphere;
      for (let i = 0; i < f.p.length; i++) {
        if (!near(s[i * 4], s[i * 4 + 1], s[i * 4 + 2], s[i * 4 + 3])) continue;
        for (const m of f.meshes) {
          m.getMatrixAt(i, fadeMi);
          if (covers(m.geometry, fadeM.multiplyMatrices(m.matrixWorld, fadeMi), fadeAt, ax, ay, az, top)) {
            f.hold[i] = time + FADE_HOLD;
            break;
          }
        }
      }
    }
    for (const g of singles)
      for (let k = 0; k < g.parts.length; k++) {
        const i = (k + g.last) % g.parts.length, part = g.parts[i];
        // (the sundial turns: its parts' world matrices are read as they are now)
        if (!near(part.c.x, part.c.y, part.c.z, part.r)) continue;
        if (covers(part.mesh.geometry, part.mesh.matrixWorld, fadeAt, ax, ay, az, top)) {
          g.hold = time + FADE_HOLD;
          g.last = i;
          break;
        }
      }
    const step = dt / FADE_TIME, stepIn = dt / FADE_IN;
    for (const f of faders) {
      // (p: how far along each copy's fade is; the shaders, the copy's own and its twins', see it eased)
      const p = f.p, a = f.attr.array as Float32Array, tf = f.twinFade.array as Float32Array;
      let changed = false, n = 0;
      for (let i = 0; i < p.length; i++) {
        const to = time < f.hold[i] ? 1 : 0;
        let q = p[i];
        if (q !== to) q = to > q ? Math.min(to, q + stepIn) : Math.max(to, q - step);
        // (only so many copies can be faded at once)
        if (q > 0 && n >= TWIN_CAP) q = 0;
        if (q !== p[i]) {
          p[i] = q;
          a[i] = ease(q);
          changed = true;
        }
        if (q > 0) {
          tf[n] = a[i];
          for (const t of f.twins) {
            t.src.getMatrixAt(i, fadeM);
            t.pair[0].setMatrixAt(n, fadeM);
            t.pair[1].setMatrixAt(n, fadeM);
          }
          n++;
        }
      }
      if (changed) f.attr.needsUpdate = true;
      for (const t of f.twins)
        for (const m of t.pair) {
          m.count = n;
          m.visible = n > 0;
          if (n) m.instanceMatrix.needsUpdate = true;
        }
      if (n) f.twinFade.needsUpdate = true;
    }
    for (const g of singles) {
      const to = time < g.hold ? 1 : 0;
      g.t = to > g.t ? Math.min(1, g.t + stepIn) : Math.max(0, g.t - step);
      g.fade.u.value = ease(g.t);
      for (const t of g.fade.twins) t.visible = g.t > 0;
      for (const b of g.backdrop) b.visible = g.t > 0;
    }
  }

  let nightNow = 0;
  let ambientRipple = 2;
  /** The direction the sun (or moon) shines from, as the shadows are drawn, and which of the two it is. */
  const held = { dir: new THREE.Vector3(0, 1, 0), side: -1, x: 0, z: 0, yaw: 0, tod: 0 };
  const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3(), rodTip = new THREE.Vector3();
  // the rod's hold: as the sprite holds it (rodEuler), and as the 3D figure holds it (rodBasis)
  const rodEuler = new THREE.Euler(0, 0, 0, "YXZ"), rodQ = new THREE.Quaternion(), rodQ3 = new THREE.Quaternion(), rodBasis = new THREE.Matrix4();
  const rodUp = new THREE.Vector3(), rodAcross = new THREE.Vector3(), rodOut = new THREE.Vector3(), camLook = new THREE.Vector3();
  /**
   * The 3D figure's rod: its butt in the hand (above the feet, out to the side, ahead), how far it leans out
   * from upright beyond the sprite's lean, and how far it swings out to the side, more as the cast comes
   * toward the camera (seen end on, the rod shrank to a dot and the line hung from the head).
   */
  const ROD = { handY: 0.55, sitY: 0.5, side: 0.4, ahead: 0.18, lean: 0.15, splay: 0.3, splayToCam: 0.95, thick: 1.6 };
  let lastPhase = "";

  function update(y: YardFrame, player: Player, time: number, dt: number, yaw: number, focus: THREE.Vector3, cam: THREE.Camera, frame: PixelFrame): void {
    void frame;
    // ---- sky, sun, fog ----
    const k = sampleSky(y.tod);
    nightNow = k.night;
    const a = y.tod * Math.PI * 2;
    const elev = Math.sin(a);
    const sunDir = tmp.set(Math.cos(a) * 0.78, elev, 0.46).normalize();
    const moonDir = tmp2.set(-Math.cos(a) * 0.7, -elev, 0.5).normalize();
    // The light that casts the shadows moves in held steps (a degree at a time, as the clock drifts:
    // a few seconds apart), not a hair every frame: moved every frame, every shadow edge and the
    // crowns' shaded texels flickered as the shadow map was drawn again.
    // Standing still it holds where it is, however far the clock drifts (each step redrew every shadow edge
    // and shaded texel at once: a blink across the lawn every second or so); it catches up while you walk
    // or turn, or the clock is wound, when the whole picture is moving anyway.
    const side = elev >= 0 ? 1 : 0;
    const still = Math.hypot(player.x / 32 - held.x, player.y / 32 - held.z) < 1e-3 && Math.abs(yaw - held.yaw) < 1e-4 && Math.abs(((y.tod - held.tod + 1.5) % 1) - 0.5) < dt * 0.02;
    if (side !== held.side || (!still && held.dir.angleTo(elev >= 0 ? sunDir : moonDir) > 0.017)) {
      held.dir.copy(elev >= 0 ? sunDir : moonDir);
      held.side = side;
    }
    held.x = player.x / 32;
    held.z = player.y / 32;
    held.yaw = yaw;
    held.tod = y.tod;
    const active = held.dir;
    const fade = Math.min(1, Math.abs(elev) / 0.14);
    shared.uTime.value = time;
    shared.uWind.value = REDUCED ? 0.25 : 1;
    (sky.material as THREE.ShaderMaterial).uniforms.uMoonDir.value.copy(moonDir);
    shared.uSunDir.value.copy(elev >= 0 ? sunDir : moonDir);
    shared.uSkyTop.value.copy(k.top);
    shared.uSkyHorizon.value.copy(k.hor);
    shared.uSunColor.value.copy(k.sun).multiplyScalar(fade);
    shared.uFogColor.value.copy(k.hor).lerp(k.top, 0.25);
    shared.uNight.value = k.night;
    shared.uLight.value = k.light;
    (scene.fog as THREE.Fog).color.copy(shared.uFogColor.value);
    // the sky shader wants the true sun even when the moon is lighting the scene
    (sky.material as THREE.ShaderMaterial).uniforms.uSunDir.value.copy(sunDir);
    sun.color.copy(k.sun);
    sun.intensity = k.sunI * fade;
    // The shadow box follows in whole texels of the shadow map, so shadow edges hold still on the
    // ground as you walk instead of crawling a pixel back and forth.
    const st = (sc.right - sc.left) / sun.shadow.mapSize.x;
    lightR.crossVectors(UP, active);
    if (lightR.lengthSq() < 1e-6) lightR.set(1, 0, 0);
    lightR.normalize();
    lightU.crossVectors(active, lightR).normalize();
    const fr = focus.dot(lightR), fu = focus.dot(lightU);
    shadowAt.copy(focus).addScaledVector(lightR, Math.round(fr / st) * st - fr).addScaledVector(lightU, Math.round(fu / st) * st - fu);
    sun.target.position.copy(shadowAt);
    sun.position.copy(shadowAt).addScaledVector(active, 70);
    hemi.color.copy(k.hor).lerp(k.top, 0.5).lerp(cA.set(0x7f9cff), k.night * 0.5);
    hemi.groundColor.set(0x7d8a56).lerp(cA.set(0x232c44), k.night);
    hemi.intensity = k.hemi * 3.3;
    // the stepped light's "base": what lights a sunlit patch of level ground (cel.ts)
    CEL.uCelRef.value = (lum(hemi.color) * hemi.intensity + lum(sun.color) * sun.intensity * Math.max(0, active.y)) / Math.PI;
    // (lifted only part of the way: the crowns keep a lit side and a dark side by moonlight)
    CEL.uCelFloor.value = k.night * 0.45;
    // lamps and windows come on as it gets dark: only just at dusk, full by the blue hour
    const lampOn = Math.min(1, Math.max(0, (k.night - 0.25) / 0.5));
    // (lanterns burn steady: a flicker moved the edges of their pools every frame)
    marks.lamps.forEach((l) => (l.intensity = (l.userData.base as number) * lampOn));
    CEL.uCelWins.value.forEach((w) => (w.w = lampOn));
    marks.glows.forEach((m) => (m.emissiveIntensity = (m.userData.day as number) + lampOn * (m.userData.night as number)));
    cam.getWorldDirection(haloDir);
    marks.sundial.rotation.y = -a;

    const lit01 = 0.35 + k.light * 0.65;
    waterMarks.light = lit01;
    wet = cA.set(0xe8f7ff).multiplyScalar(0.4 + k.light * 0.6).getHex();
    const step = Math.min(dt, 0.05);

    // ---- the canoe ----
    const bv = y.boat;
    const fwdX = Math.sin(bv.heading), fwdZ = Math.cos(bv.heading);
    const rightX = -fwdZ, rightZ = fwdX;
    // how hard the blade is pulling right now (0 outside the power part of the stroke)
    const pull = bv.stroke >= 0.14 && bv.stroke < 0.6 ? Math.sin(((bv.stroke - 0.14) / 0.46) * Math.PI) * (0.5 + bv.effort * 0.5) : 0;
    // it leans into its turns, tips toward the paddle on each pull, lifts its bow at speed, and rides the swell
    const rollTo = clamp(-bv.spin * 0.085, -0.16, 0.16) + bv.side * pull * 0.05 + noise(time * 0.31, 3.3) * 0.022 + Math.sin(time * 1.3) * 0.012;
    const pitchTo = -Math.min(0.06, bv.speed * 0.008) - pull * 0.016 + noise(time * 0.27, 8.1) * 0.012;
    sea.rollV += ((rollTo - sea.roll) * 46 - sea.rollV * 5.5) * step;
    sea.roll += sea.rollV * step;
    sea.pitchV += ((pitchTo - sea.pitch) * 40 - sea.pitchV * 5) * step;
    sea.pitch += sea.pitchV * step;
    sea.dipV += (-sea.dip * 70 - sea.dipV * 7) * step;
    sea.dip += sea.dipV * step;
    // (moored and empty, its rocking is shown in steps, three a second, as the trees sway: rocked
    // smoothly, its seats and ribs shimmered a texel at a time)
    const moored = !bv.aboard && Math.abs(bv.speed) < 0.05;
    const tick = Math.floor(time * 3);
    if (!moored || tick !== sea.tick) {
      sea.tick = tick;
      boatG.position.set(bv.x, 0.07 + Math.sin(time * 1.9 + 1) * 0.022 + noise(time * 0.4, 5.5) * 0.02 + sea.dip, bv.z);
      boatG.rotation.set(sea.pitch, bv.heading, sea.roll);
    }
    // the paddle: lying in the bottom of the empty boat, shipped at rest, or working
    let lenTo = 1;
    if (!bv.aboard || bv.stroke < 0) {
      // (laid along the bottom, as the model stands: in the empty boat its whole length; resting, short, the handle
      // under the paddler and the blade toward the bow, where the hull is still wide enough to hold it, all of it
      // inside the hull (further forward the blade's corners came through the narrowing sides). Held across the knees with
      // the blade out over the water, only the blade's end showed past the gunwale: a loose speck on the water)
      const rest = bv.aboard;
      sea.swap = 2;
      lenTo = rest ? 0.5 : 1;
      padQTo.setFromEuler(padEuler.set(rest ? -Math.PI / 2 + 0.1 : -Math.PI / 2 + 0.06, 0, 0));
      padTo.set(0, PAD_TOP * lenTo, 0).applyQuaternion(padQTo).add(tmp.set(rest ? -bv.side * 0.06 : 0.14, rest ? 0.22 : 0.3, rest ? 0.1 : -0.25));
    } else {
      const sNow = bv.stroke, o = -bv.side;
      // reach: 1 forward at the catch .. -1 pulled through; dip: down in the pull; lift: up and clear coming forward
      let reach = 0, dip = 0, lift = 0;
      if (sNow >= 0.14 && sNow < 0.6) {
        const q = (sNow - 0.14) / 0.46;
        reach = 1 - 2 * q * q * (3 - 2 * q);
        dip = Math.sin(q * Math.PI);
      } else {
        const r = ((sNow < 0.14 ? sNow + 1 : sNow) - 0.6) / 0.54;
        reach = -1 + 2 * r * r * (3 - 2 * r);
        lift = Math.sin(r * Math.PI);
      }
      const flat = clamp(grip.paddleDrop / 0.5, 0, 1);
      // Held so it reads from where it is seen, as a sprite artist draws it: with the blade's side toward the camera
      // the shaft clears the near gunwale and runs down into the water in front of the hull; out on the far side it
      // is held up and out, so its shaft stands above the far gunwale ahead of the face; seen from ahead or behind
      // its top stays beside the neck, under the chin. (near: the blade's side toward the camera, -1 .. 1)
      const near = o * Math.sin(yaw - bv.heading);
      padPose(o, near, reach, dip, lift, flat, padTo, padWet);
      // Changing sides between strokes seen from behind, it is carried across the handle first and the blade
      // after, the blade up over the bow, so some of it shows past the paddler the whole way: let go straight
      // across, the whole paddle passed behind their back for a tenth of a second heading away from the camera.
      // (From in front or the side it passes in plain sight: let go across as before.)
      const behind = Math.max(0, -Math.cos(yaw - bv.heading));
      if (bv.side !== sea.side) {
        sea.swap = sea.side !== 0 && sea.stroke >= 0 && behind > 0.3 ? 0 : 2;
        sea.side = bv.side;
      }
      const u = Math.min(1, sea.swap);
      let across = 0;
      if (u < 1) {
        padPose(-o, -near, reach, dip, lift, flat, padWas, padWetWas);
        across = Math.sin(u * Math.PI);
        padTo.lerpVectors(padWas, padTo, smooth01(u / 0.5));
        padWet.lerpVectors(padWetWas, padWet, smooth01((u - 0.15) / 0.45));
        // (the blade lifted clear of the gunwale as it goes over; and seen from behind, where the paddler's head
        // hides the middle of the boat ahead of them, carried up over the bow, high enough to show above the head:
        // up before it starts across and down only once it is out past the head on the other side.
        // Seen from in front it stays low, never across the face)
        const over = smooth01(u / 0.3) * smooth01((1 - u) / 0.4) * behind;
        padWet.y = Math.max(padWet.y, 0.3 * across) + PAD.over * over;
        padWet.z += 0.3 * over;
        padTo.y += 0.25 * over;
      }
      sea.swap += dt / (PAD.swap * (1 + PAD.slow * behind));
      // +y up the shaft; +x across the blade: square to the keel in the pull, turned edge on (along it) coming forward
      // (and while it is carried across)
      padY3.subVectors(padTo, padWet).normalize();
      const edge = Math.min(1, Math.max(lift * 1.6, across));
      padX3.set(o * (1 - edge), 0, edge);
      padX3.addScaledVector(padY3, -padX3.dot(padY3)).normalize();
      padZ3.crossVectors(padX3, padY3);
      padQTo.setFromRotationMatrix(padM.makeBasis(padX3, padY3, padZ3));
      lenTo = PAD.len / PAD_FULL;
    }
    // (closer behind while it changes sides: eased as slowly as the rest, it came over a tenth of a second late,
    // after the carry was done, straight across behind the paddler)
    const pk = 1 - Math.exp(-dt * (bv.aboard ? (sea.swap < 1.5 ? 40 : 17) : 7));
    pad.top.lerp(padTo, pk);
    pad.q.slerp(padQTo, pk);
    pad.len += (lenTo - pad.len) * pk;
    paddleG.quaternion.copy(pad.q);
    paddleG.scale.set(1, pad.len, 1);
    paddleG.position.set(0, -PAD_TOP * pad.len, 0).applyQuaternion(pad.q).add(pad.top);
    boatG.updateMatrixWorld(true);
    // where the shaft meets the water (the blade's tip, if it is clear of it): the foam, swirls and drops start there
    tmp.copy(pad.top).applyMatrix4(boatG.matrixWorld);
    bladeTip.set(0, PAD_TOP - PAD_FULL, 0).applyMatrix4(paddleG.matrixWorld);
    if (tmp.y > 0 && bladeTip.y < 0) bladeTip.lerp(tmp, -bladeTip.y / (tmp.y - bladeTip.y));
    // (the catch's ring waits for the blade to reach the water: carried over the bow it comes in a little late)
    if (sea.dipLate && bladeTip.y <= 0.05) {
      sea.dipLate = 0;
      ripple(bladeTip.x, bladeTip.z, 1.2, 1.0);
      spray(bladeTip.x, bladeTip.z, 3, 1.7, 0.6, fwdX * 0.5, fwdZ * 0.5);
    }
    if (bv.aboard && pull > 0 && bladeTip.y <= 0.05) {
      // the blade churns a trail of foam while it pulls
      sea.churn -= dt;
      if (sea.churn <= 0) {
        sea.churn = 0.2;
        fleck(bladeTip.x, bladeTip.z, 0.85);
      }
    }
    if (bv.aboard && sea.stroke >= 0 && sea.stroke < 0.6 && bv.stroke >= 0.6) {
      sea.dipLate = 0;
      // the blade comes out: a swirl is left turning where it was
      ripple(bladeTip.x, bladeTip.z, 0.7, 1.1);
      spray(bladeTip.x, bladeTip.z, 2, 1.5, 0.5, -fwdX * 0.8, -fwdZ * 0.8);
    }
    sea.stroke = bv.stroke;
    if (bv.speed > 0.8) {
      // two lines of foam peel off the stern and spread; the bow pushes a ripple ahead now and then
      sea.wake += bv.speed * dt;
      if (sea.wake > (COARSE ? 0.95 : 0.62)) {
        sea.wake = 0;
        // (one fleck a time, the sides in turn: two at once, every time, the drawn flecks joined up into zigzags)
        const sd = (sea.wakeSide = -sea.wakeSide);
        fleck(bv.x - fwdX * 2.05 + rightX * sd * 0.25, bv.z - fwdZ * 2.05 + rightZ * sd * 0.25, COARSE ? 1.25 : 1.7, rightX * sd * 0.55 - fwdX * 0.2, rightZ * sd * 0.55 - fwdZ * 0.2);
      }
      sea.bow += bv.speed * dt;
      if (sea.bow > 2.8) {
        sea.bow = 0;
        ripple(bv.x + fwdX * 2.2, bv.z + fwdZ * 2.2, 1.9, 1.1);
      }
    }

    // ---- player ----
    const px = player.x / 32, pz = player.y / 32;
    // sat in the hull they ride its bob; otherwise the rules say where the feet are (hops, seats) or it is the ground
    const feetY = bv.aboard ? boatG.position.y + 0.08 : (y.feet ?? L.groundAt(px, pz));
    actor.group.position.set(px, feetY, pz);
    // the model faces the way the rules say, runs on a sprint, sits on the log and in the canoe (hands on the paddle), winds up to skim a stone and swims
    const throwing = y.skip && !y.skip.stone && (y.skip.phase === "aim" || y.skip.phase === "throw") ? (y.skip.phase === "throw" ? Math.min(1, y.skip.t / 0.26) : 0) : null;
    // its oval on the ground, as the sprite's (flatchar.ts): under the log when sat on it; none afloat, aboard or wading
    const dry = !bv.aboard && y.stance !== "swim" && y.stance !== "row" && !(y.wet > 0.02);
    const ground = dry ? (y.stance === "sit" ? L.groundAt(px, pz) : feetY) : null;
    actor.pose(player.char, player.dir, player.moving, player.frame, yaw, dt, { heading: y.heading, gait: y.gait, sit: y.stance === "sit" || y.stance === "row", swim: y.stance === "swim", paddle: y.stance === "row" ? bv : null, throwing, ground });
    // foam round a swimmer's shoulders or a wader's legs, coming and going with how wet they are
    const inLake = !bv.aboard && y.stance !== "row" && y.stance !== "sit" && feetY < 0.05 && !L.onDock(px, pz);
    collarOn += ((inLake ? Math.min(1, y.wet * 1.5) : 0) - collarOn) * (1 - Math.exp(-6 * dt));
    if (collar) {
      collar.on = collarOn > 0.5;
      collar.x = px;
      collar.z = pz;
    }
    // a pocket of lantern light so you can always see where you are after dark
    lantern.position.set(px + Math.sin(yaw) * 0.7, actor.group.position.y + 1.3, pz + Math.cos(yaw) * 0.7);
    lantern.intensity = lampOn * 1.1;
    // lamplight on the water (world.ts buildWater): the light's height over the water, as the distance over
    // the lake it spans in the picture
    cam.getWorldDirection(tmp);
    const flat = Math.hypot(tmp.x, tmp.z) || 1, cot = flat / Math.max(0.2, -tmp.y);
    shared.uFacing.value.set(tmp.x / flat, tmp.z / flat);
    const glowAt = (g: THREE.Vector4, x: number, hgt: number, z: number, on: number): void => {
      g.set(x, z, on, hgt * cot);
    };
    glowAt(shared.uGlow.value[0], DOCK_LAMP.x, DOCK_LAMP.y, DOCK_LAMP.z, lampOn * 0.85);
    // (the pocket of light round the player is no lantern anyone sees: it throws no streak on the water, which
    // in the flat view ran straight down the picture from the player)
    shared.uGlow.value[1].z = 0;
    // whatever stands between the camera and the player fades (world.ts patch())
    fadeHiders(px, actor.group.position.y, pz, y.heading, cam, frame, y.stance === "sit" || y.stance === "row" || y.stance === "swim", time, dt);

    marker.visible = !!y.marker;
    if (y.marker) {
      marker.position.set(y.marker.x, Math.max(0, L.groundAt(y.marker.x, y.marker.z)) + y.marker.y + Math.sin(time * 4.2) * 0.1, y.marker.z);
      snapCard(marker.position, cam as THREE.OrthographicCamera, frame, MARKER_W, MARKER_H);
    }

    // ---- campfire ----
    const lit = y.fireLit ? 1 : 0;
    const ro = y.roast;
    roastV.flare += ((ro ? ro.flare : 0) - roastV.flare) * (1 - Math.exp(-dt * 9));
    const swell = 1 + roastV.flare * 0.85;
    // two flame shapes at a time, cycling through the four so the fire never repeats itself
    const flameAt = Math.floor(time * 9);
    flames.forEach((s, i) => {
      const front = flameAt % flames.length === i, back = (flameAt + 2) % flames.length === i;
      s.visible = lit > 0 && (front || back);
      const fl = 1 + noise(time * 5, i * 3.1) * 0.18;
      const sz = front ? 1 : 0.72;
      s.scale.set(1.7 * fl * sz * (1 + roastV.flare * 0.35), 2.4 * sz * (2 - fl) * swell, 1);
      s.material.opacity = front ? 0.95 : 0.7;
    });
    // (it flickers with the flames' own frames, nine a second, not smoothly)
    fireLight.intensity = lit * (10 + k.night * 8) * (1 + noise(flameAt * 0.78, 2.2) * 0.12) * (1 + roastV.flare * 0.5);
    if (lit && Math.random() < dt * 14 * (1 + roastV.flare * 4)) sparks.spawn(tmp.set(L.FIRE.x + (Math.random() - 0.5) * 0.5, fireY + 0.7, L.FIRE.z + (Math.random() - 0.5) * 0.5), tmp2.set((Math.random() - 0.5) * 0.7, 1.6 + Math.random() * 1.6, (Math.random() - 0.5) * 0.7), 0.9 + Math.random() * 0.8, 0.22, 0.05, 0xffb04a, 1, 0.6);
    if (Math.random() < dt * (lit ? 3.2 : 0)) smoke.spawn(tmp.set(L.FIRE.x, fireY + 1.5, L.FIRE.z), tmp2.set(0.25 + (Math.random() - 0.5) * 0.3, 0.9, 0.1), 3.2, 0.7, 2.6, 0x8a8f99, 0.2 + (1 - k.night) * 0.12, 0.15);

    // ---- marshmallow ----
    stick.visible = mallow.visible = !!ro;
    mallowFire.visible = !!ro && ro.burning;
    roastV.pop = Math.max(0, roastV.pop - dt * 3.2);
    if (ro) {
      // -0.6 = held up to look at, 0 = lifted clear of the fire, 1 = down in the flames
      roastV.dip += ((ro.done ? -0.6 : ro.dip) - roastV.dip) * (1 - Math.exp(-dt * 11));
      const ux = L.FIRE.x - px, uz = L.FIRE.z - pz, ul = Math.hypot(ux, uz) || 1;
      // (chars: sat on the log, the stick is held in the lap, where the hands are: grip.y is the standing hand height
      // for the 3D figure (1), and there its end went into the hair. Flat, grip.y is already the seated sprite's 0.2.
      // For the 3D figure the end is at its hands' height, just out past its front toward the fire, so the stick
      // leaves the figure's outline at the hands, not from behind the head)
      const lap = y.stance === "sit" ? clamp((1 - grip.y) / 0.8, 0, 1) : 1;
      const held = y.stance === "sit" ? Math.min(grip.y, 0.15 + 0.05 * lap) : grip.y, out = 0.3 + 0.1 * lap;
      hand.set(px + (ux / ul) * out, feetY + held, pz + (uz / ul) * out);
      const d = roastV.dip;
      if (d >= 0) {
        const q = d * d * (3 - 2 * d);
        aim.set(L.FIRE.x - (ux / ul) * (0.8 - q * 0.5), fireY + 1.95 - q * 1.0, L.FIRE.z - (uz / ul) * (0.8 - q * 0.5));
      } else {
        const q = Math.min(1, -d / 0.6);
        aim.set(L.FIRE.x - (ux / ul) * 0.8, fireY + 1.95, L.FIRE.z - (uz / ul) * 0.8).lerp(tmp.set(hand.x + (ux / ul) * 0.6, hand.y + 0.8, hand.z + (uz / ul) * 0.6), q);
      }
      // nobody holds a stick perfectly still
      aim.x += noise(time * 1.1, 9.1) * 0.025;
      aim.y += noise(time * 1.3, 4.4) * 0.03;
      mallowAt.copy(aim);
      tmp.copy(aim).sub(hand);
      const reach = tmp.length();
      stick.position.copy(hand);
      stick.quaternion.setFromUnitVectors(UP, tmp.divideScalar(reach));
      stick.scale.set(grip.thick, reach, grip.thick);
      mallow.position.copy(aim);
      mallow.quaternion.copy(stick.quaternion);
      // a little squash and stretch when it comes off the fire
      const pop = Math.sin(roastV.pop * Math.PI) * 0.45;
      mallow.scale.set(1 + pop, 1 - pop * 0.5, 1 + pop);
      let i = 0;
      const heat = ro.burning ? 1.2 : ro.heat;
      while (i < MALLOW.length - 2 && MALLOW[i + 1][0] <= heat) i++;
      mallowMat.color.set(MALLOW[i][1]).lerp(cA.set(MALLOW[i + 1][1]), clamp((heat - MALLOW[i][0]) / (MALLOW[i + 1][0] - MALLOW[i][0]), 0, 1));
      mallowMat.emissiveIntensity = ro.burning && !ro.done ? 0.9 + noise(time * 9, 1.1) * 0.4 : 0;
      if (ro.burning && !ro.done) {
        const fl = 1 + noise(time * 8, 6.6) * 0.25;
        mallowFire.position.set(aim.x, aim.y + 0.02, aim.z);
        mallowFire.scale.set(0.55 * fl, 0.95 * (2 - fl), 1);
        if (Math.random() < dt * 22) sparks.spawn(tmp.copy(aim), tmp2.set((Math.random() - 0.5) * 0.8, 1.2 + Math.random() * 1.4, (Math.random() - 0.5) * 0.8), 0.6 + Math.random() * 0.4, 0.16, 0.04, 0xffb04a, 1, 0.8);
      } else mallowFire.visible = false;
    }

    // ---- skipping stone ----
    const sk = y.skip;
    stone.visible = false;
    if (sk) {
      if (sk.stone) {
        stone.visible = sk.phase !== "sink" || sk.t < 0.5;
        stone.position.set(sk.stone.x, sk.phase === "sink" ? -0.05 - sk.t * 1.5 : sk.stone.y + 0.06, sk.stone.z);
        stone.rotation.set(0.14, time * 24, 0.06);
      } else if (sk.phase === "aim" || sk.phase === "throw") {
        // weighed in the hand; the arm draws back, then whips through
        const w = sk.phase === "throw" ? Math.min(1, sk.t / 0.26) : 0;
        const along = sk.phase === "throw" ? Math.sin(w * Math.PI) * -0.6 + w * 0.55 : Math.sin(time * 2.2) * 0.04;
        stone.visible = true;
        stone.position.set(px + sk.dz * 0.38 + sk.dx * along, feetY + grip.y - 0.25 + (sk.phase === "aim" ? Math.sin(time * 4.4) * 0.03 : -w * 0.3), pz - sk.dx * 0.38 + sk.dz * along);
        stone.rotation.set(0.1, time * 1.5, 0);
      }
    }

    // ---- bottles ----
    bottles.forEach((bo, i) => {
      if (y.bottles[i]) {
        if (bo.g.visible) {
          // taken: it tips over and goes under where it floated, at the water and never higher. Lifted up and
          // out (or toward the eye), it crossed the face of a swimmer who took it and came out there in green and
          // cream bits; under the water it is below anyone's face from any side
          bo.gone += dt * 2.6;
          const sc = Math.max(0, 1 - bo.gone);
          bo.g.scale.setScalar(Math.min(1, sc * 1.5));
          bo.g.position.y = -0.45 * bo.gone;
          bo.g.rotation.x += dt * 2.2;
          // (no glint now: a texel-sized sparkle added over a swimmer's hair came out as pale specks in it)
          bo.glint.material.opacity = 0;
          if (sc <= 0) bo.g.visible = false;
        }
        return;
      }
      bo.g.visible = true;
      bo.gone = 0;
      bo.g.scale.setScalar(1);
      bo.g.position.x = L.BOTTLES[i].x;
      bo.g.position.z = L.BOTTLES[i].z;
      bo.g.position.y = Math.sin(time * 1.5 + bo.seed) * 0.05;
      bo.g.rotation.set(Math.sin(time * 1.1 + bo.seed) * 0.12, time * 0.2 + bo.seed, Math.cos(time * 0.9 + bo.seed) * 0.12);
      // a glint off the glass now and then, so they can be spotted from the shore
      const tw = Math.max(0, Math.sin(time * 1.7 + bo.seed * 3));
      bo.glint.material.opacity = tw * tw * tw * (0.5 + k.night * 0.4);
      bo.glint.scale.setScalar(0.55 + tw * 0.75);
      bo.glint.material.rotation = time * 0.5 + bo.seed;
    });

    // ---- buoys ----
    // Moored: the canoe's hull glances off one (the rules slide the canoe round it, yard/boat.ts), and it rocks on
    // its chain, leaning away from the hull while it presses on it and swinging back after; it never moves off its
    // mooring more than a few hundredths of a tile.
    buoys.forEach((bu, i) => {
      bu.touch = Math.max(0, bu.touch - step);
      // (pressed, it leans the way it is pushed: 0.06 rad at the most push; with the knock's kick it rocks 0.1 rad
      // at most, about 6 degrees, and settles in a couple of swings: kicked harder it lurched 0.39 rad)
      const lean = bu.touch > 0 ? 0.06 / 0.07 : 0;
      bu.vx += (-(bu.lx - bu.ox * lean) * 34 - bu.vx * 3.2) * step;
      bu.lx += bu.vx * step;
      bu.vz += (-(bu.lz - bu.oz * lean) * 34 - bu.vz * 3.2) * step;
      bu.lz += bu.vz * step;
      const back = 1 - Math.exp(-step * (bu.touch > 0 ? 0.4 : 2.2));
      bu.ox -= bu.ox * back;
      bu.oz -= bu.oz * back;
      const at = L.BUOYS[i];
      bu.g.position.x = at.x + bu.ox;
      bu.g.position.z = at.z + bu.oz;
      bu.g.position.y = 0.04 + Math.sin(time * 1.4 + bu.seed) * 0.06;
      bu.foam.position.x = bu.g.position.x;
      bu.foam.position.z = bu.g.position.z;
      // (the lean is kept in world directions and turned into the buoy's own frame, which is turned by its seed)
      const c = Math.cos(bu.seed), s = Math.sin(bu.seed);
      const along = bu.lx * c - bu.lz * s, fore = bu.lx * s + bu.lz * c;
      bu.g.rotation.set(fore + noise(time * 0.3, bu.seed) * 0.08, bu.seed, -along + noise(bu.seed, time * 0.3) * 0.08);
    });
    gateOn += ((y.buoy >= 0 ? 1 : 0) - gateOn) * (1 - Math.exp(-dt * 6));
    gate.visible = beacon.visible = gateOn > 0.02 && y.buoy >= 0;
    if (gate.visible) {
      const at = L.BUOYS[y.buoy], beat = 0.5 + 0.5 * Math.sin(time * 4.4);
      gate.position.x = beacon.position.x = at.x;
      gate.position.z = beacon.position.z = at.z;
      gate.scale.setScalar(L.BUOY_REACH * 2 * (0.94 + beat * 0.06));
      gate.rotation.y = time * 0.4;
      (gate.material as THREE.MeshBasicMaterial).opacity = gateOn * (0.34 + beat * 0.22);
      beacon.position.y = 2.2 + (y.buoy === 0 ? 0.9 : 0);
      beacon.scale.setScalar(2.4 + beat * 0.9);
      beacon.material.opacity = gateOn * (0.5 + beat * 0.35);
    }

    // ---- wisps ----
    wisps.forEach((w, i) => {
      if (y.wisps[i]) {
        if (w.g.visible) {
          w.gone += dt * 3.2;
          const s = Math.max(0, 1 - w.gone);
          w.g.scale.setScalar(s * (1 + w.gone * 0.8));
          w.g.position.y += dt * 2.4;
          if (s <= 0) w.g.visible = false;
        }
        return;
      }
      w.g.visible = true;
      w.gone = 0;
      const seed = w.g.userData.seed as number;
      const home = L.WISPS[i];
      w.g.position.set(home.x + Math.sin(time * 0.9 + seed) * 0.18, L.groundAt(home.x, home.z) + 1.15 + Math.sin(time * 1.7 + seed) * 0.16, home.z + Math.cos(time * 0.7 + seed) * 0.18);
      // (a frame every sixth of a second, each wisp in its own time)
      w.core.material.map!.offset.x = (Math.floor(time * 6 + seed * 3) % 4) * (8 / FX_W);
      w.halo.visible = k.night > 0.45;
      // (its glow stands a little behind it, away from the eye: level with it, a crown in front that hid
      // the wisp still let the glow's edge show over its rim)
      w.halo.position.copy(haloDir).multiplyScalar(0.6);
      w.g.scale.setScalar(1);
    });

    // ---- one-shot effects ----
    for (const e of y.events) {
      if (e.type === "wisp") {
        const home = L.WISPS[e.index];
        const base = tmp.set(home.x, L.groundAt(home.x, home.z) + 1.2, home.z);
        for (let n = 0; n < 12; n++) {
          const an = (n / 12) * 6.28, sp = 1.6 + Math.random() * 1.4;
          glints.spawn(base, tmp2.set(Math.cos(an) * sp, 0.6 + Math.random() * 2.2, Math.sin(an) * sp), 0.7 + Math.random() * 0.4, 0.5, 0.08, n % 2 ? 0xfff2b0 : 0x9dffd8, 1, 2.2);
        }
      } else if (e.type === "splash") {
        ripple(e.x, e.z, 1.6 * e.size, 1.2);
        ripple(e.x, e.z, 2.8 * e.size, 1.9);
        spray(e.x, e.z, Math.round(5 * e.size), 2.6 + e.size, 1.1);
        for (let n = 0; n < Math.round(5 * e.size); n++) {
          const an = Math.random() * 6.28, sp = 0.5 + Math.random() * 1.2;
          glints.spawn(tmp.set(e.x, 0.1, e.z), tmp2.set(Math.cos(an) * sp, 1.8 + Math.random() * 1.8 * e.size, Math.sin(an) * sp), 0.55, 0.26, 0.05, 0xdff6ff, 0.9, 1.4);
        }
      } else if (e.type === "ripple") {
        // a ring on the water: a wading step, someone treading water, climbing out (fainter than a splash's: these come often)
        ripple(e.x, e.z, e.size, 1.05 + e.size * 0.3);
      } else if (e.type === "stroke") {
        // a swimmer's arm goes in: a churn of foam left where the hand caught, a few drops flicked ahead (more off the strong stroke)
        fleck(e.x, e.z, 0.7, -e.dx * 0.5, -e.dz * 0.5);
        spray(e.x, e.z, e.power > 0.8 ? 4 : 2, 1.2 + e.power * 0.7, 0.4, e.dx * (0.5 + e.power * 0.7), e.dz * (0.5 + e.power * 0.7));
      } else if (e.type === "wake") {
        // behind a swimmer: foam spreading out to either side and fading, so the trail is a V (every other time,
        // one side and then the other: drawn flecks laid as often as the soft ones were ran together into zigzags)
        const sx = -e.dz, sz = e.dx;
        sea.swimWake++;
        if (sea.swimWake % 2 === 0) {
          const sd = sea.swimWake % 4 === 0 ? 1 : -1;
          fleck(e.x + sx * sd * 0.1, e.z + sz * sd * 0.1, COARSE ? 0.95 : 1.25, sx * sd * (0.42 + e.size * 0.3) - e.dx * 0.1, sz * sd * (0.42 + e.size * 0.3) - e.dz * 0.1);
        }
      } else if (e.type === "dust") {
        if (L.onDock(e.x, e.z)) continue; // boards do not kick up dust
        const gy = L.groundAt(e.x, e.z);
        const col = cA.set(gy < 0.5 ? 0xeadfb9 : 0xd2caa6).multiplyScalar(lit01).getHex();
        for (let n = 0, count = Math.max(1, Math.round(e.size * 3)); n < count; n++)
          dust.spawn(tmp.set(e.x + (Math.random() - 0.5) * 0.4, gy + 0.12, e.z + (Math.random() - 0.5) * 0.4), tmp2.set((Math.random() - 0.5) * 0.9, 0.3 + Math.random() * 0.4, (Math.random() - 0.5) * 0.9), 0.45 + Math.random() * 0.3, 0.2 + e.size * 0.25, 0.4 + e.size * 0.8, col, 0.4, 2.2);
      } else if (e.type === "paddle") {
        // the blade bites: a ring and a few drops where it went in (once it is in)
        if (bladeTip.y > 0.05) sea.dipLate = 1;
        else {
          ripple(bladeTip.x, bladeTip.z, 1.2, 1.0);
          spray(bladeTip.x, bladeTip.z, 3, 1.7, 0.6, fwdX * 0.5, fwdZ * 0.5);
        }
      } else if (e.type === "bump") {
        sea.pitchV += e.power * 0.9;
        sea.rollV += (Math.random() - 0.5) * e.power * 1.6;
        ripple(e.x, e.z, 1.6 + e.power * 1.4, 1.1);
        spray(e.x, e.z, 4 + Math.round(e.power * 7), 2 + e.power * 1.6, 1.2);
      } else if (e.type === "rock") {
        // someone stepped in or out: it tips, settles low, and sends a ring out
        sea.rollV += e.power * (Math.random() < 0.5 ? -1 : 1) * 1.1;
        sea.dipV -= e.power * 0.9;
        ripple(bv.x, bv.z, 3.2, 1.5);
        ripple(bv.x, bv.z, 4.6, 2.1);
      } else if (e.type === "bottle") {
        // taken: rings on the water where it floated, nothing flung up (sparkles rising from it crossed a
        // swimmer's head and stayed as pale specks in the hair for a sixth of a second)
        const at = L.BOTTLES[e.index];
        ripple(at.x, at.z, 1.2, 1.0);
        ripple(at.x, at.z, 2.2, 1.4);
      } else if (e.type === "knock") {
        // the hull against a buoy: it is pushed a little off its mooring and leans away while pressed, rocking
        // back once the canoe has slid past; a ring where they first meet
        const bu = buoys[e.index], at = L.BUOYS[e.index];
        bu.touch = 0.12;
        const room = Math.max(0, 0.07 - Math.hypot(bu.ox, bu.oz));
        bu.ox += e.dx * Math.min(room, 0.25 * step + e.power * 0.04);
        bu.oz += e.dz * Math.min(room, 0.25 * step + e.power * 0.04);
        if (e.power > 0) {
          bu.vx += e.dx * (0.1 + e.power * 0.4);
          bu.vz += e.dz * (0.1 + e.power * 0.4);
          ripple(at.x - e.dx * L.BUOY_R, at.z - e.dz * L.BUOY_R, 0.9 + e.power, 0.9);
        }
      } else if (e.type === "buoy") {
        const at = L.BUOYS[e.index], bu = buoys[e.index];
        // rocked by the wash as you go by, away from the canoe (0.1 rad at most, as a knock)
        const ax = at.x - bv.x, az = at.z - bv.z, al = Math.hypot(ax, az) || 1;
        bu.vx += (ax / al) * 0.9;
        bu.vz += (az / al) * 0.9;
        ripple(at.x, at.z, 2.4, 1.3);
        if (e.finish) ripple(at.x, at.z, 4.4, 2);
        spray(at.x, at.z, e.finish ? 12 : 6, 2.8, 1.3);
        const tints = e.finish ? [0xffe27a, 0xff8f6b, 0x9dffd8, 0xffffff] : [0xffe27a, 0xfff6d8];
        for (let n = 0, count = e.finish ? 28 : 10; n < count; n++) {
          const an = Math.random() * 6.28, sp = 0.8 + Math.random() * (e.finish ? 2.6 : 1.4);
          glints.spawn(tmp.set(at.x, 1.2, at.z), tmp2.set(Math.cos(an) * sp, 1.6 + Math.random() * (e.finish ? 3.6 : 2), Math.sin(an) * sp), 0.7 + Math.random() * 0.6, 0.55, 0.08, tints[n % tints.length], 1, 1.8);
        }
      } else if (e.type === "skip") {
        const dx = sk ? sk.dx : 0, dz = sk ? sk.dz : 1;
        if (e.n > 0) {
          ripple(e.x, e.z, 1.2 + Math.min(e.n, 10) * 0.07, 1.1);
          fleck(e.x, e.z, 0.7);
          spray(e.x, e.z, e.perfect ? 7 : 4, 2.1, 0.7, dx * 1.8, dz * 1.8);
          if (e.perfect) {
            ripple(e.x, e.z, 2.4, 1.5);
            glints.spawn(tmp.set(e.x, 0.2, e.z), tmp2.set(0, 0.4, 0), 0.4, 0.5, 1.3, 0xffffff, 0.9, 0);
          }
        } else {
          // it went under: a proper plop
          ripple(e.x, e.z, 2.0, 1.3);
          ripple(e.x, e.z, 3.4, 2);
          fleck(e.x, e.z, 0.9);
          spray(e.x, e.z, 10, 3.6, 0.9);
        }
      } else if (e.type === "mallow") {
        roastV.pop = 1;
        if (e.burnt) {
          for (let n = 0; n < 4; n++) smoke.spawn(tmp.copy(mallowAt), tmp2.set((Math.random() - 0.5) * 0.5, 0.7 + Math.random() * 0.5, (Math.random() - 0.5) * 0.5), 1.6, 0.3, 1.3, 0x3f4046, 0.5, 0.4);
          for (let n = 0; n < 8; n++) sparks.spawn(tmp.copy(mallowAt), tmp2.set((Math.random() - 0.5) * 2, 0.8 + Math.random() * 2, (Math.random() - 0.5) * 2), 0.5 + Math.random() * 0.4, 0.18, 0.04, 0xff9a3c, 1, 1.2);
        } else
          for (let n = 0, count = 3 + e.stars * 4; n < count; n++) {
            const an = Math.random() * 6.28, sp = 0.4 + Math.random() * 0.9;
            glints.spawn(tmp.copy(mallowAt), tmp2.set(Math.cos(an) * sp, 0.9 + Math.random() * 1.6, Math.sin(an) * sp), 0.7 + Math.random() * 0.5, 0.42, 0.06, n % 2 ? 0xffe1a0 : 0xfff6d8, 1, 2);
          }
      } else if (e.type === "flare") {
        for (let n = 0; n < 16; n++) sparks.spawn(tmp.set(L.FIRE.x + (Math.random() - 0.5) * 0.6, fireY + 0.8, L.FIRE.z + (Math.random() - 0.5) * 0.6), tmp2.set((Math.random() - 0.5) * 1.6, 2.4 + Math.random() * 2.6, (Math.random() - 0.5) * 1.6), 0.8 + Math.random() * 0.6, 0.26, 0.05, 0xffc060, 1, 0.7);
      }
    }
    // now and then something stirs out on the lake
    ambientRipple -= dt;
    if (ambientRipple <= 0) {
      ambientRipple = 2.5 + Math.random() * 4;
      for (let t = 0; t < 12; t++) {
        const x = Math.random() * L.SIZE.w, z = Math.random() * (L.SIZE.h + 6);
        const h = L.heightAt(x, z);
        if (h < -0.35 && h > -1.3) {
          ripple(x, z, 1.4 + Math.random(), 2.2);
          break;
        }
      }
    }
    waterMarks.update(dt, cam, frame.w, frame.h);
    groundMarks.update(dt, cam, frame.w, frame.h);
    smoke.update(dt);
    sparks.update(dt);
    glints.update(dt);
    drops.update(dt);
    dust.update(dt);

    // ---- fireflies ----
    flyMat.uniforms.uOpacity.value = k.night > 0.6 ? 1 : 0;
    flies.visible = k.night > 0.6;
    if (flies.visible) {
      for (let i = 0; i < FLY; i++) {
        const hx = flyHome[i * 3], hz = flyHome[i * 3 + 1], sd = flyHome[i * 3 + 2];
        const x = hx + noise(time * 0.12 + sd, sd) * 2.2, z = hz + noise(sd, time * 0.12 + sd) * 2.2;
        flyPos[i * 3] = x;
        flyPos[i * 3 + 1] = L.heightAt(hx, hz) + 0.9 + noise(time * 0.3, sd * 3) * 0.7;
        flyPos[i * 3 + 2] = z;
      }
      flyGeo.attributes.position.needsUpdate = true;
    }

    // ---- fishing ----
    const f = y.fishing;
    const gear = !!f;
    rod.visible = line.visible = gear;
    bobber.visible = gear && f!.phase !== "cast";
    bang.visible = gear && f!.phase === "bite";
    fishSprite.visible = false;
    if (f) {
      // which way the float lies (south off the dock; either side of the canoe)
      const cx = f.bobber.x - px, cz = f.bobber.z - pz, cl = Math.hypot(cx, cz) || 1;
      const castX = cx / cl, castZ = cz / cl;
      // rod held out over the water, dipping with the tension
      const bend = f.phase === "reel" ? 0.35 + f.tension * 0.35 : f.phase === "bite" ? 0.5 : f.phase === "cast" ? Math.sin(Math.min(1, f.t / 0.45) * Math.PI) * -0.9 + 0.3 : 0.3;
      // k: the sprite's hold (1) or the 3D figure's (0), as flat.ts sets the grip
      const k = clamp((1 - grip.rodLen) / 0.3, 0, 1);
      // The sprite holds it out ahead, from its hand at its side. The 3D figure holds it in its +x hand, by its
      // hip, out beside the body: it leans out ahead and to that side, further to the side as the cast comes
      // toward the camera, so it never points at the eye nor crosses the face, and the line runs from its tip.
      cam.getWorldDirection(camLook);
      const toCam = Math.max(0, -(castX * camLook.x + castZ * camLook.z) / (Math.hypot(camLook.x, camLook.z) || 1));
      const sat = y.stance === "row" || y.stance === "sit";
      const tilt = grip.rodTilt + bend + ROD.lean * (1 - k), splay = ROD.splay + ROD.splayToCam * toCam;
      const handY = THREE.MathUtils.lerp(sat ? ROD.sitY : ROD.handY, grip.y, k), side = THREE.MathUtils.lerp(ROD.side, 0.32, k), ahead = THREE.MathUtils.lerp(ROD.ahead, 0.1, k);
      rod.position.set(px + castZ * side + castX * ahead, feetY + handY, pz - castX * side + castZ * ahead);
      const thick = THREE.MathUtils.lerp(ROD.thick, grip.rodThick, k);
      rod.scale.set(thick, grip.rodLen, thick);
      rodEuler.set(grip.rodTilt + bend, Math.atan2(castX, castZ), -0.12, "YXZ");
      rodQ.setFromEuler(rodEuler);
      if (k < 1) {
        // (up the rod; the way it leans: ahead and out to the +x side, (castZ, -castX))
        const ox = castX * Math.cos(splay) + castZ * Math.sin(splay), oz = castZ * Math.cos(splay) - castX * Math.sin(splay);
        rodUp.set(ox * Math.sin(tilt), Math.cos(tilt), oz * Math.sin(tilt));
        rodAcross.set(oz, 0, -ox);
        rodOut.crossVectors(rodAcross, rodUp);
        rodBasis.makeBasis(rodAcross, rodUp, rodOut);
        rodQ3.setFromRotationMatrix(rodBasis);
        rodQ.slerp(rodQ3, 1 - k);
      }
      rod.quaternion.copy(rodQ);
      rod.updateMatrixWorld();
      rodTip.set(0, 2.6, 0).applyMatrix4(rod.matrixWorld);
      // float: flies out on the cast, then bobs; ducks under on a bite
      let bx = f.bobber.x, bz = f.bobber.z, by = 0.05 + Math.sin(time * 2.4) * 0.03;
      if (f.phase === "cast") {
        const q = Math.min(1, f.t / 0.7);
        bx = rodTip.x + (f.bobber.x - rodTip.x) * q;
        bz = rodTip.z + (f.bobber.z - rodTip.z) * q;
        by = rodTip.y * (1 - q) + Math.sin(q * Math.PI) * 2.4;
        bobber.visible = true;
      } else if (f.phase === "bite") by = -0.12 + Math.sin(time * 26) * 0.04;
      else if (f.phase === "reel") {
        by = -0.05 + Math.sin(time * 15) * 0.05 * (0.4 + f.tension);
        bx += Math.sin(time * 3.3) * 0.35 * f.tension * castZ;
        bz -= Math.sin(time * 3.3) * 0.35 * f.tension * castX;
      }
      bobber.position.set(bx, by, bz);
      if (f.phase === "land" && f.fish) {
        // the catch arcs from the water into your hands
        let tex = fishTex.get(f.fish);
        if (!tex) {
          tex = texLoader.load(asset("assets/yard/fish/" + f.fish + ".png"));
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.magFilter = THREE.NearestFilter;
          fishTex.set(f.fish, tex);
        }
        fishSprite.material.map = tex;
        fishSprite.material.needsUpdate = true;
        const q = Math.min(1, f.t / 0.75);
        fishSprite.visible = true;
        fishSprite.position.set(f.bobber.x + (px - f.bobber.x) * q, 0.2 + Math.sin(q * Math.PI) * 3.2 + (feetY + 2.3) * q, f.bobber.z + (pz - f.bobber.z) * q);
        const flop = 1 + Math.sin(f.t * 30) * 0.12;
        // keep the sprite's own proportions (the gar and the eel are long)
        const img = tex.image as { width: number; height: number } | undefined;
        const asp = img && img.height ? img.width / img.height : 1.6;
        const fw = Math.min(2.3, 0.78 * asp);
        fishSprite.scale.set(fw * flop, (fw / asp) / flop, 1);
        fishSprite.material.rotation = Math.sin(f.t * 18) * 0.5;
        bobber.visible = false;
      }
      // line sags from the rod tip to the float
      const arr = lineGeo.attributes.position.array as Float32Array;
      const end = fishSprite.visible ? fishSprite.position : bobber.position;
      // (no more sag than keeps it falling all the way to the float: sagging more, it met the water short of the
      // float and ran on along the surface, with a kink a texel across where it did)
      const sag = Math.min(f.phase === "reel" ? 0.15 + (1 - f.tension) * 0.5 : f.phase === "cast" ? 0.1 : 0.9, Math.max(0, rodTip.y - Math.max(end.y, 0.06)) / Math.PI);
      for (let i = 0; i < LINE_N; i++) {
        const q = i / (LINE_N - 1);
        arr[i * 3] = rodTip.x + (end.x - rodTip.x) * q;
        // (it lies on the water rather than sinking through it: sagging under the surface, the last stretch
        // of it went missing and the line stopped well short of the float; only at the float itself does it
        // go under with it on a bite)
        const sagY = rodTip.y + (end.y - rodTip.y) * q - Math.sin(q * Math.PI) * sag;
        arr[i * 3 + 1] = Math.max(sagY, Math.min(0.06, end.y + (1 - q) * 2));
        arr[i * 3 + 2] = rodTip.z + (end.z - rodTip.z) * q;
      }
      lineGeo.attributes.position.needsUpdate = true;
      // (it hops in whole texels)
      bang.position.set(px, feetY + grip.over + 0.2 + Math.round(Math.abs(Math.sin(time * 12)) * 3) / 16, pz);
      if (f.phase !== lastPhase && f.phase === "wait") ripple(f.bobber.x, f.bobber.z, 1.5, 1.3);
      if (f.phase === "reel" && Math.random() < dt * 5) ripple(bx, bz, 0.9, 0.8);
    }
    lastPhase = f ? f.phase : "";
  }

  return { scene, ready, update, ring, night: () => nightNow, figure: actor.group, grip };
}
