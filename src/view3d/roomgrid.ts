/* ============================================================
   VIEW3D / ROOMGRID — a room at rest drawn on its art's own grid.

   The room art is LimeZu pixel art: 16 art pixels to a tile, each
   2 x 2 room px. Drawn at full resolution, every edge of the 3D room
   is a blend across a screen pixel, and the picture holds thousands
   of colours where the art has a few dozen. At rest (the home view,
   view3d/index.ts) the room is drawn the way the island is
   (yard/pixel.ts): into a small target, one target pixel (a texel)
   to one room px (half an art pixel), through the room camera with
   its eye on whole art pixels, so every art pixel lands on 2 x 2
   texels and they take that pixel's colour; then scaled up with hard
   edges, the eye's left-over fraction put back in whole device
   pixels. The figures see the target's `pixelArt` mark (charpixel.ts)
   and draw a sprite pixel as 2 x 2 texels, on whole texels: they step
   a room px at a time, as the 2D view moves them, not an art pixel.

   A few things in a room are painted, not pixel art (the lounge's
   dog and cat): on the grid they would be a blur of a few texels.
   They are left out of it and drawn at full resolution on their own,
   then laid over it wherever they are nearer than what the grid
   drew there (the two cameras look the same way with the same depth
   range, so their depths compare as they are).

   The void round the room is the stage's own backdrop
   (css/style.css #stage), worked out per device pixel, so the
   switch between the views changes nothing outside the room.
   ============================================================ */
import * as THREE from "three";
import { PIXEL_NEAREST } from "./materials";

/** One art pixel (2 room px) in world units, across and up the home view (U = 1/32 a room px). */
const ART = 2 / 32;
/** Texels to an art pixel: a texel is a room px. */
const SUB = 2;

/*
  The stage's backdrop: radial-gradient(120% 90% at 50% 30%, #1b2233 0%, #0c0f17 70%, #070910 100%)
  over the stage's box, which the 3D canvas fills. (Mixed in sRGB, as CSS mixes a gradient.)
*/
const STOPS: [number, [number, number, number]][] = [
  [0, [0x1b, 0x22, 0x33]],
  [0.7, [0x0c, 0x0f, 0x17]],
  [1, [0x07, 0x09, 0x10]],
];
function backdropAt(u: number, vTop: number, out: number[]): void {
  const t = Math.hypot((u - 0.5) / 1.2, (vTop - 0.3) / 0.9);
  let i = 0;
  while (i < STOPS.length - 2 && t > STOPS[i + 1][0]) i++;
  const [t0, a] = STOPS[i], [t1, b] = STOPS[i + 1];
  const k = Math.max(0, Math.min(1, (t - t0) / (t1 - t0)));
  for (let c = 0; c < 3; c++) out[c] = a[c] + (b[c] - a[c]) * k;
}

let backdropTex: THREE.DataTexture | null = null;
/**
 * The stage's backdrop as a texture to stretch over the view (a scene background: row 0 is the bottom of the
 * picture). Smooth, as the browser draws it behind the 2D canvas.
 */
export function stageBackdrop(): THREE.DataTexture {
  if (backdropTex) return backdropTex;
  const N = 256, data = new Uint8Array(N * N * 4), c = [0, 0, 0];
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      backdropAt((x + 0.5) / N, 1 - (y + 0.5) / N, c);
      const i = (y * N + x) * 4;
      data[i] = Math.round(c[0]);
      data[i + 1] = Math.round(c[1]);
      data[i + 2] = Math.round(c[2]);
      data[i + 3] = 255;
    }
  backdropTex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  backdropTex.colorSpace = THREE.SRGBColorSpace;
  backdropTex.magFilter = THREE.LinearFilter;
  backdropTex.minFilter = THREE.LinearFilter;
  backdropTex.generateMipmaps = false;
  backdropTex.needsUpdate = true;
  return backdropTex;
}

const QUAD_VERT = /* glsl */ `
void main() {
  gl_Position = vec4( position.xy, 0.0, 1.0 );
}`;

/*
  Every texel a hard-edged square; where nothing was drawn (the depth left at
  the far plane), the stage's backdrop, per device pixel. The room's post chain
  has only a tone curve that is a clamp (linear), folded in here.

  In the 2D view's own framing (uFlat 1) a device pixel takes the art pixel the
  2D view gives it: the browser scales the 2D canvas up to the screen pixel for
  pixel (nearest), and the canvas takes each of its pixels from the art the same
  way; the same two steps here put every art pixel's edges on the very device
  pixels the 2D picture has them on, so switching views moves no edge. (Scaled
  in one step, a third of the art's columns and rows came out a pixel off theirs.)
*/
const UP_FRAG = /* glsl */ `
uniform sampler2D tLow;
uniform sampler2D tDepth;
uniform sampler2D tBack;
uniform sampler2D tOver;
uniform sampler2D tOverDepth;
uniform float uOver;
uniform vec2 uSize, uCenter, uOffset, uBuf;
uniform float uScale, uMix, uFlat;
// the 2D canvas: its top left corner (buffer px from the top left) and buffer px to a canvas px; the room's
// framing on it (canvas px offset, canvas px to a room px) and the room px at its corner; the room px at the
// small picture's bottom left texel (across; and up, counted up the screen: a row r is -r - 1)
uniform vec3 uCanvas, uFit;
uniform vec2 uView, uOrigin;
void main() {
  vec2 t = floor( uSize * 0.5 + ( gl_FragCoord.xy - uCenter ) / uScale + uOffset );
  if ( uFlat > 0.5 ) {
    vec2 dev = vec2( gl_FragCoord.x, uBuf.y - gl_FragCoord.y );
    // (a device pixel's middle exactly on a canvas pixel's edge takes the pixel before it, as the browser's
    // scaling mostly does: measured, 2 rows of 640 and no column off on a desktop, 8 and 3 on a phone)
    vec2 cpx = floor( ( dev - uCanvas.xy ) / uCanvas.z - 1e-4 );
    vec2 room = floor( ( cpx + 0.5 - uFit.xy ) / uFit.z + uView );
    t = vec2( room.x, -room.y - 1.0 ) - uOrigin;
  }
  ivec2 at = ivec2( clamp( t, vec2( 0.0 ), uSize - 1.0 ) );
  float d = texelFetch( tDepth, at, 0 ).r;
  vec3 c = d < 1.0 ? clamp( texelFetch( tLow, at, 0 ).rgb, 0.0, 1.0 ) : texture2D( tBack, gl_FragCoord.xy / uBuf ).rgb;
  if ( uOver > 0.5 ) {
    // (the painted cards, drawn at full resolution: where one is nearer than the grid's picture)
    ivec2 dp = ivec2( gl_FragCoord.xy );
    float od = texelFetch( tOverDepth, dp, 0 ).r;
    vec4 o = texelFetch( tOver, dp, 0 );
    // (hard edged, as the 2D view draws them: the cards' soft alpha-to-coverage rim left out)
    if ( od < 1.0 && od <= d && o.a >= 0.5 ) c = clamp( o.rgb, 0.0, 1.0 );
  }
  gl_FragColor = vec4( c, uMix );
  #include <colorspace_fragment>
}`;

/**
 * Where the 2D view's canvas (960 x 640 px) sits over the 3D canvas: its top left corner (CSS px from the 3D canvas's
 * top left) and CSS px to a canvas px; and the room's view rect (room px), which the 2D view fits to it, centred.
 */
export interface FlatCanvas {
  left: number;
  top: number;
  k: number;
  view: { x: number; y: number; w: number; h: number };
}

export class RoomGrid {
  /** The camera the small picture is drawn through: the room camera's, its eye on whole texels. */
  readonly camera = new THREE.OrthographicCamera();
  private low: THREE.WebGLRenderTarget | null = null;
  /** The painted cards at full resolution (drawOver), and whether this frame has them. */
  private over: THREE.WebGLRenderTarget | null = null;
  private overCam = new THREE.OrthographicCamera();
  private hasOver = false;
  private upMat: THREE.ShaderMaterial;
  private quad: THREE.Mesh;
  private quadScene = new THREE.Scene();
  private quadCam = new THREE.Camera();
  private buf = new THREE.Vector2();
  private size = new THREE.Vector2(2, 2);
  /** Device px to a texel, and the eye's left-over fraction (texels, +x right, +y up). */
  private scale = 1;
  private offset = new THREE.Vector2();
  /** The room px at the small picture's bottom left texel (across; up the screen, a row r being -r - 1). */
  private origin = new THREE.Vector2();
  private right = new THREE.Vector3();
  private up = new THREE.Vector3();
  private clear = new THREE.Color();

  constructor(private renderer: THREE.WebGLRenderer) {
    this.upMat = new THREE.ShaderMaterial({
      vertexShader: QUAD_VERT,
      fragmentShader: UP_FRAG,
      uniforms: {
        tLow: { value: null },
        tDepth: { value: null },
        tBack: { value: stageBackdrop() },
        tOver: { value: null },
        tOverDepth: { value: null },
        uOver: { value: 0 },
        uSize: { value: new THREE.Vector2(1, 1) },
        uCenter: { value: new THREE.Vector2() },
        uOffset: { value: new THREE.Vector2() },
        uBuf: { value: new THREE.Vector2(1, 1) },
        uScale: { value: 1 },
        uMix: { value: 1 },
        uFlat: { value: 0 },
        uCanvas: { value: new THREE.Vector3(0, 0, 1) },
        uFit: { value: new THREE.Vector3(0, 0, 1) },
        uView: { value: new THREE.Vector2() },
        uOrigin: { value: new THREE.Vector2() },
      },
      depthTest: false,
      depthWrite: false,
      // (over the full-resolution picture while the two cross-fade)
      transparent: true,
    });
    const tri = new THREE.BufferGeometry();
    tri.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.quad = new THREE.Mesh(tri, this.upMat);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
  }

  /**
   * Frame the grid camera on `view` (the room camera, placed for the full picture): the same turn and the same
   * share of the room across the screen, the small picture a whole number of texels a little past the screen's
   * edges, the eye moved to the nearest whole texel across and up the screen (the texel edges on the art's pixel
   * edges at the home turn: the grid runs through the world's origin, a room px 0, and every art pixel edge is a
   * whole number of texels from it across and up that view).
   */
  frame(view: THREE.OrthographicCamera): void {
    this.renderer.getDrawingBufferSize(this.buf);
    const cam = this.camera;
    this.scale = (this.buf.y * ART) / (view.top - view.bottom) / SUB;
    // (in blocks of 8: the target keeps its size while the stage is resized a few px at a time)
    const w = Math.ceil((this.buf.x / this.scale + 2) / 8) * 8, h = Math.ceil((this.buf.y / this.scale + 2) / 8) * 8;
    this.size.set(w, h);
    view.updateMatrixWorld();
    cam.position.copy(view.position);
    cam.quaternion.copy(view.quaternion);
    cam.updateMatrixWorld();
    this.right.setFromMatrixColumn(cam.matrixWorld, 0).normalize();
    this.up.setFromMatrixColumn(cam.matrixWorld, 1).normalize();
    // (the eye on a whole art pixel, and the picture's edges too (w and h are blocks of 8 texels): every art
    // pixel's edge on a texel's edge)
    const ax = cam.position.dot(this.right) / ART, ay = cam.position.dot(this.up) / ART;
    const fx = ax - Math.round(ax), fy = ay - Math.round(ay);
    cam.position.addScaledVector(this.right, -fx * ART).addScaledVector(this.up, -fy * ART);
    cam.updateMatrixWorld();
    const texel = ART / SUB;
    cam.left = (-w / 2) * texel;
    cam.right = (w / 2) * texel;
    cam.top = (h / 2) * texel;
    cam.bottom = (-h / 2) * texel;
    cam.near = view.near;
    cam.far = view.far;
    cam.layers.mask = view.layers.mask;
    cam.updateProjectionMatrix();
    this.offset.set(fx * SUB, fy * SUB);
    this.origin.set(Math.round(ax) * SUB - w / 2, Math.round(ay) * SUB - h / 2);
  }

  /** Draw `scene` through the grid camera into the small picture (`frame` first), without `leave` (drawOver's). */
  draw(scene: THREE.Scene, leave: THREE.Object3D[] = []): void {
    const r = this.renderer, w = this.size.x, h = this.size.y;
    if (!this.low || this.low.width !== w || this.low.height !== h) {
      this.low?.dispose();
      this.low = new THREE.WebGLRenderTarget(w, h, {
        type: THREE.HalfFloatType,
        depthBuffer: true,
        depthTexture: new THREE.DepthTexture(w, h),
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
        generateMipmaps: false,
      });
      // (the figures read this, charpixel.ts: one texel to a sprite pixel, the tile's corner on a whole texel;
      // and no see-through ghost, which is the island's: a room has its own way of showing a hidden figure)
      this.low.texture.userData.pixelArt = true;
      this.low.texture.userData.ghost = false;
      // (texels to a sprite pixel: 2, a sprite pixel being an art pixel)
      this.low.texture.userData.texel = SUB;
    }
    const keep = r.getRenderTarget(), back = scene.background, alpha = r.getClearAlpha();
    r.getClearColor(this.clear);
    // (the backdrop is put in per device pixel as the picture is scaled up; here the void is left empty)
    scene.background = null;
    r.setClearColor(0x000000, 0);
    // (a texel is in one art pixel: the art is looked up at the one pixel under it, not blended across an edge
    // as the full picture does, which here would mix two art pixels wherever a card hangs off the grid; materials.ts)
    PIXEL_NEAREST.value = 1;
    const shown = leave.filter((o) => o.visible);
    for (const o of shown) o.visible = false;
    try {
      r.setRenderTarget(this.low);
      // (cleared here: the post chain (postprocessing) turns the renderer's own clearing off)
      r.clear(true, true, false);
      r.render(scene, this.camera);
    } finally {
      for (const o of shown) o.visible = true;
      PIXEL_NEAREST.value = 0;
      r.setRenderTarget(keep);
      r.setClearColor(this.clear, alpha);
      scene.background = back;
    }
  }

  /**
   * Draw what is on `layer` (the painted cards, and the lights, which are on it too) through `view` at full
   * resolution, to be laid over the small picture by depth (present). The shadow maps are kept as `draw` left them.
   */
  drawOver(scene: THREE.Scene, view: THREE.OrthographicCamera, layer: number): void {
    const r = this.renderer, w = this.buf.x, h = this.buf.y;
    if (!this.over || this.over.width !== w || this.over.height !== h) {
      this.over?.dispose();
      this.over = new THREE.WebGLRenderTarget(w, h, {
        type: THREE.HalfFloatType,
        depthBuffer: true,
        depthTexture: new THREE.DepthTexture(w, h),
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
        generateMipmaps: false,
      });
    }
    const cam = this.overCam;
    cam.copy(view);
    cam.layers.set(layer);
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();
    const keep = r.getRenderTarget(), back = scene.background, alpha = r.getClearAlpha(), auto = r.shadowMap.autoUpdate;
    r.getClearColor(this.clear);
    scene.background = null;
    r.setClearColor(0x000000, 0);
    r.shadowMap.autoUpdate = false;
    try {
      r.setRenderTarget(this.over);
      r.clear(true, true, false);
      r.render(scene, cam);
    } finally {
      r.shadowMap.autoUpdate = auto;
      r.setRenderTarget(keep);
      r.setClearColor(this.clear, alpha);
      scene.background = back;
    }
    this.hasOver = true;
  }

  /**
   * Scale the small picture up onto the screen, hard edged; `mix` < 1 lays it over what is there (a cross-fade).
   * `flat`: the view is the 2D view's own framing (the home pose, the room as the 2D canvas frames it), and this is
   * where that canvas is: each device pixel then shows the art pixel the 2D picture shows there (see UP_FRAG).
   */
  present(mix: number, flat: FlatCanvas | null = null): void {
    if (!this.low) return;
    const r = this.renderer;
    const u = this.upMat.uniforms;
    u.tLow.value = this.low.texture;
    u.tDepth.value = this.low.depthTexture;
    u.uSize.value.copy(this.size);
    u.uBuf.value.copy(this.buf);
    // (texel edges from a whole-pixel middle, the fraction put back in whole device pixels: every texel keeps its
    // place on the art)
    u.uCenter.value.set(Math.floor(this.buf.x / 2), Math.floor(this.buf.y / 2));
    u.uScale.value = this.scale;
    u.uOffset.value.set(Math.round(this.offset.x * this.scale) / this.scale, Math.round(this.offset.y * this.scale) / this.scale);
    u.uMix.value = mix;
    u.uFlat.value = flat ? 1 : 0;
    u.uOver.value = this.hasOver && this.over ? 1 : 0;
    u.tOver.value = this.over?.texture ?? null;
    u.tOverDepth.value = this.over?.depthTexture ?? null;
    this.hasOver = false;
    if (flat) {
      const pr = r.getPixelRatio();
      u.uCanvas.value.set(flat.left * pr, flat.top * pr, flat.k * pr);
      const v = flat.view, s = Math.min(960 / v.w, 640 / v.h);
      u.uFit.value.set((960 - v.w * s) / 2, (640 - v.h * s) / 2, s);
      u.uView.value.set(v.x, v.y);
      u.uOrigin.value.copy(this.origin);
    }
    // (the quad covers the whole screen: nothing to clear; under 1, it is laid over the full picture)
    const auto = r.autoClear;
    r.autoClear = false;
    r.setRenderTarget(null);
    r.render(this.quadScene, this.quadCam);
    r.autoClear = auto;
  }

  /**
   * Draw what is on `layer` (the "use me" marker) through `view` straight onto the screen, over the picture
   * `present` left there: after it, at full resolution, as the 2D view draws the marker over everything.
   */
  drawTop(scene: THREE.Scene, view: THREE.OrthographicCamera, layer: number): void {
    const r = this.renderer, cam = this.overCam;
    cam.copy(view);
    cam.layers.set(layer);
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();
    const back = scene.background, auto = r.autoClear, sm = r.shadowMap.autoUpdate;
    scene.background = null;
    r.autoClear = false;
    r.shadowMap.autoUpdate = false;
    try {
      r.setRenderTarget(null);
      r.render(scene, cam);
    } finally {
      r.shadowMap.autoUpdate = sm;
      r.autoClear = auto;
      scene.background = back;
    }
  }

  dispose(): void {
    // (its depth texture goes with it: the target owns it)
    this.low?.dispose();
    this.over?.dispose();
    this.upMat.dispose();
    this.quad.geometry.dispose();
  }
}
