/* ============================================================
   VIEW3D / YARD / PIXEL — the island drawn as pixel art.

   The rooms are LimeZu pixel art: 16 art pixels to a tile, each
   shown as a hard-edged square. The island is a 3D scene, so it
   is drawn the way pixel art in 3D is drawn:

   1. Low: the scene into a small target, one target pixel (a
      "texel") to one art pixel, 16 to a tile, through a camera
      with no perspective: a texel is 1/16 of a tile at every
      depth, so when the camera moves a whole texel every surface
      moves a whole texel and is drawn again exactly as it was
      (a perspective camera can only hold one depth on the grid,
      and every other depth crawls). The camera moves in whole
      texels only.
   2. Ink: a pass over that small picture draws the art's outline,
      one texel wide, round everything that stands in front of
      something further away, and in the creases where one thing
      meets another (a rock on the grass, a wall on the ground):
      a dark shade of the colour it wraps, pulled toward the slate
      the room art's outlines are drawn in.
   3. Up: the small picture scaled up to the screen, a whole number
      of device pixels to a texel, so every texel is the same hard
      square. The camera's left-over fraction of a texel is put
      back here, in whole device pixels, so the picture glides
      while its pixels stay put on the ground.

   Both island views use it: the chase camera (index.ts) and the
   flat 2D one (flat.ts).
   ============================================================ */
import * as THREE from "three";
import { ROOMS } from "../../world";

/** Art pixels per tile (the room art's 16 px grid). */
export const TEXELS = 16;
/** One texel, in world units (a tile is one unit). */
export const TEXEL = 1 / TEXELS;
/** How much the lounge's 2D picture is zoomed in on the room canvas (its view framed to fill it). */
const LOUNGE_ZOOM = Math.min(960 / ROOMS.lounge.view.w, 640 / ROOMS.lounge.view.h);

/**
 * Device pixels to a texel on the island, in both views: as big as a pixel of
 * the lounge's art on screen (the room you step out of: 2 canvas px of its
 * zoomed 2D picture), rounded to a whole number so every texel is the same
 * hard-edged square. `css` is CSS px per room-canvas px, `dpr` the device
 * pixel ratio.
 */
export function islandTexel(css: number, dpr: number): number {
  return Math.max(2, Math.round(2 * css * LOUNGE_ZOOM * dpr));
}

const QUAD_VERT = /* glsl */ `
void main() {
  gl_Position = vec4( position.xy, 0.0, 1.0 );
}`;
/** Alpha mark of a figure's texels for the ink pass (FIGURE, figureMarkPass): inkless as figures are, and lined by nothing faded. */
const FIGURE_MARK = 0.27;

/*
  Ink. A texel just outside something nearer (a neighbour nearer than this
  texel's own surface would put it, carried on from its far side) takes that
  neighbour's colour, darkened: the outline wraps the object on the outside,
  as the sprites' does. The gap that counts is small (a crease, where a rock
  stands on the grass or a wall on the ground, is drawn too) except round
  foliage (marked soft: its lumps overlap, and only its outline round the whole
  mass is drawn). Dark neighbours (a figure's own ink), the inkless (alpha
  under a half: grass blades, foam) and the lake's surface (y = 0: the water
  writes its depth, so nothing under it is outlined either) are skipped.
*/
const INK_FRAG = /* glsl */ `
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform vec4 uProjZ; // projection elements 10, 14, 11, 15
uniform mat4 uInvVP;
uniform vec3 uJump; // the least gap that is an edge: world units, a share of the distance, and round foliage
uniform vec3 uSlate;
uniform float uInkMul, uInkSlate;
float dAt( ivec2 t ) { return texelFetch( tDepth, t, 0 ).r * 2.0 - 1.0; }
float distOf( float nd ) {
  float z = ( uProjZ.y - nd * uProjZ.w ) / ( nd * uProjZ.z - uProjZ.x );
  return -z;
}
float yOf( ivec2 t, vec2 size, float nd ) {
  vec4 w = uInvVP * vec4( ( vec2( t ) + 0.5 ) / size * 2.0 - 1.0, nd, 1.0 );
  return w.y / w.w;
}
void main() {
  ivec2 t = ivec2( gl_FragCoord.xy );
  ivec2 size = textureSize( tColor, 0 );
  vec4 c = texelFetch( tColor, t, 0 );
  float d0 = dAt( t );
  float l0 = distOf( d0 );
  ivec2 side[ 4 ] = ivec2[ 4 ]( ivec2( -1, 0 ), ivec2( 1, 0 ), ivec2( 0, -1 ), ivec2( 0, 1 ) );
  float best = 1e9, inkK = 1.0;
  vec3 ink = vec3( 0.0 );
  bool wl = false;
  // drawn over the scene (an effect sprite: a wisp, the bite's "!"): it keeps its own colours
  if ( c.a < 0.2 ) {
    gl_FragColor = vec4( c.rgb, 1.0 );
    return;
  }
  for ( int i = 0; i < 4; i++ ) {
    ivec2 n = t + side[ i ];
    if ( n.x < 0 || n.y < 0 || n.x >= size.x || n.y >= size.y ) continue;
    ivec2 o = t - side[ i ];
    o = clamp( o, ivec2( 0 ), size - 1 );
    float dn = dAt( n );
    // where this texel's own surface would be at the neighbour (straight on from the far side)
    float pred = clamp( 2.0 * d0 - dAt( o ), -1.0, 1.0 );
    float ln = distOf( dn ), lp = distOf( min( pred, d0 ) );
    vec4 cn4 = texelFetch( tColor, n, 0 );
    // a hull (HULL) where it touches the foam round it (WATERLINE) and the foam is not well behind it: seen
    // from above, its side meets the water with no gap to make an edge, and the stern sat on the foam unlined
    if ( c.a > 0.93 && c.a < 0.97 && cn4.a > 0.2 && cn4.a < 0.24 && ln - l0 < uJump.x + uJump.y * l0 ) wl = true;
    // (the ground's own shoulder over its far slope, GROUND on GROUND, is no edge: only a drop of a cliff's
    // height is; a hill's rounded top, seen from a turned camera, drew a stray line across the path over it)
    bool ground = abs( c.a - 0.7 ) < 0.02 && abs( cn4.a - 0.7 ) < 0.02;
    float need = ground ? uJump.z * 2.0 : cn4.a < 0.9 ? uJump.z : uJump.x + uJump.y * ln;
    // (a small thing lying on the ground, OUTLINED, is lined all round, as the room art draws a stone: also
    // where it barely stands clear of the ground, or the ground in front of it is a little nearer)
    bool lying = cn4.a > 0.975 && cn4.a < 0.99 && !( c.a > 0.975 && c.a < 0.99 ) && ln < l0 + 0.25;
    // (a figure, FIGURE: what is faded to see-through in front of it draws no line on it; it keeps its own outline)
    if ( abs( c.a - ${FIGURE_MARK.toFixed(2)} ) < 0.008 && cn4.a > 0.29 && cn4.a < 0.49 ) continue;
    if ( ( lp - ln > need || lying ) && ln < best ) {
      vec3 cn = cn4.rgb;
      // a figure's own ink (or anything already near black) needs no second line; nor does the inkless
      if ( cn4.a < 0.3 || dot( cn, vec3( 0.2126, 0.7152, 0.0722 ) ) < 0.012 ) continue;
      // nor the lake's surface (or what floats flat on it)
      if ( abs( yOf( n, vec2( size ), dn ) ) < 0.03 ) continue;
      best = ln;
      ink = cn;
      // (something faded to see-through: its outline as faint as it is drawn)
      inkK = cn4.a < 0.5 ? clamp( ( cn4.a - 0.3 ) / 0.18, 0.0, 1.0 ) : 1.0;
    }
  }
  // a small stone lying on the ground (OUTLINED) is drawn rounded, as the room art draws one: its top row
  // of texels a shade lighter, its bottom row a shade darker
  if ( c.a > 0.975 && c.a < 0.99 ) {
    float up = texelFetch( tColor, clamp( t + ivec2( 0, 1 ), ivec2( 0 ), size - 1 ), 0 ).a;
    float dn = texelFetch( tColor, clamp( t - ivec2( 0, 1 ), ivec2( 0 ), size - 1 ), 0 ).a;
    if ( !( up > 0.975 && up < 0.99 ) ) c.rgb *= 1.2;
    else if ( !( dn > 0.975 && dn < 0.99 ) ) c.rgb *= 0.78;
  }
  // a darker shade of what it wraps, at the weight of the room art's slate outlines
  if ( best < 1e8 ) c.rgb = mix( c.rgb, mix( ink * uInkMul, uSlate, uInkSlate ), inkK );
  else if ( wl ) c.rgb = mix( c.rgb * uInkMul, uSlate, uInkSlate );
  gl_FragColor = vec4( c.rgb, 1.0 );
}`;

/*
  Every texel a hard-edged square (no screen pixel is ever a mix of two texels,
  even while the zoom eases between whole numbers: then some texels are a pixel
  wider than others for a moment, but none goes soft).

  The light: sunlit ground at noon is drawn in the art's own colours (the scene
  is lit CEL_DAY bright there, so the picture is scaled back by that), the way
  the rooms' art is. Only the brightest highlights are rolled off (the top of a
  film curve); the dark end is left as it is: a curve with a toe there would
  pull every dark colour toward full saturation (dusk and night went navy and
  emerald under it).
*/
const UP_FRAG = /* glsl */ `
uniform sampler2D tLow;
uniform vec2 uSize, uCenter, uOffset;
uniform float uScale, uOpacity;
void main() {
  vec2 t = uSize * 0.5 + ( gl_FragCoord.xy - uCenter ) / uScale + uOffset;
  t = floor( t ) + 0.5;
  vec3 c = texture2D( tLow, t / uSize ).rgb * ${(1 / 1.15).toFixed(4)};
  float peak = max( c.r, max( c.g, c.b ) );
  if ( peak > 0.8 ) {
    float d = 0.2, top = 1.0 - d * d / ( peak + d - 0.8 );
    c *= top / peak;
    c = mix( c, vec3( top ), 1.0 - 1.0 / ( 0.15 * ( peak - top ) + 1.0 ) );
  }
  gl_FragColor = vec4( c, uOpacity );
  #include <colorspace_fragment>
}`;

/** Fragment chunk: mark what is drawn as needing no outline (grass blades). Goes after <dithering_fragment>. */
export const INKLESS = "gl_FragColor.a = 0.25;";
/**
 * Fragment chunk: an effect drawn over the scene with its own outline (a wisp, the bite's "!"): no
 * outline is drawn round it and none of the scene's is drawn over it.
 */
export const OVERLAY = "gl_FragColor.a = 0.125;";
/** Fragment chunk: a floating hull, outlined (on itself) where it meets the foam round it (WATERLINE). */
export const HULL = "gl_FragColor.a = 0.95;";
/** Fragment chunk: the foam round a hull at its waterline: never outlined, but it outlines the hull it touches. */
export const WATERLINE = "gl_FragColor.a = 0.22;";
/** Fragment chunk: a small thing lying on the ground (a stepping stone, a pebble): outlined all round. */
export const OUTLINED = "gl_FragColor.a = 0.98;";
/** Fragment chunk: the ground. Outlined as foliage is (SOFT_INK) over anything else, and over the ground behind it only at a cliff. */
export const GROUND = "gl_FragColor.a = 0.7;";
/** Fragment chunk: outlined only where it stands well clear of what is behind (foliage). */
export const SOFT_INK = "gl_FragColor.a = min( gl_FragColor.a, 0.75 );";
/*
  (Alpha 0.3 to 0.48 marks something faded to see-through, world.ts fadeTwin: 0.3 + 0.18 x the strength it
  is drawn at. It is outlined as foliage is, and its outline drawn at that strength over what is there.)
*/

/** The stencil value a figure writes where it is drawn (markFigure); see-through twins skip those texels. */
export const FIGURE_STENCIL = 1;
/**
 * Mark a figure's material: wherever it is drawn (in front of what is drawn solid) it writes FIGURE_STENCIL
 * into the island's small picture, and nothing faded to see-through is drawn over it there: a figure behind a
 * crown or the roof shows in its own colours, with the crown or roof see-through round it.
 */
export function markFigure(mat: THREE.Material): void {
  mat.stencilWrite = true;
  mat.stencilRef = FIGURE_STENCIL;
  mat.stencilFunc = THREE.AlwaysStencilFunc;
  mat.stencilZPass = THREE.ReplaceStencilOp;
  mat.stencilFail = mat.stencilZFail = THREE.KeepStencilOp;
}
/**
 * Drawn last into the island's small picture (add it to the scene): every texel a figure marked in the stencil
 * (markFigure) gets the alpha mark FIGURE_MARK, its colour left as it is. The ink pass then draws no outline of
 * anything faded to see-through over the figure's own outline.
 */
export function figureMarkPass(order: number): THREE.Mesh {
  const tri = new THREE.BufferGeometry();
  tri.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const m = new THREE.ShaderMaterial({
    vertexShader: QUAD_VERT,
    fragmentShader: `void main() { gl_FragColor = vec4( 0.0, 0.0, 0.0, ${FIGURE_MARK.toFixed(2)} ); }`,
    depthTest: false,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendEquationAlpha: THREE.AddEquation,
    blendSrc: THREE.ZeroFactor,
    blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.ZeroFactor,
    stencilWrite: true,
    stencilWriteMask: 0,
    stencilFunc: THREE.EqualStencilFunc,
    stencilRef: FIGURE_STENCIL,
  });
  const mesh = new THREE.Mesh(tri, m);
  mesh.frustumCulled = false;
  mesh.renderOrder = order;
  mesh.castShadow = mesh.receiveShadow = false;
  return mesh;
}

export interface PixelFrame {
  /** Texels across and down (even numbers, so the middle is a texel corner). */
  w: number;
  h: number;
  /** Device px per texel. */
  scale: number;
  /** The camera's left-over fraction, in texels (+x right, +y up). */
  offset: THREE.Vector2;
  /** Which texel of the grid (frameOrtho's anchor) the picture's bottom-left one is: whole numbers. */
  grid?: THREE.Vector2;
}

const SLATE = new THREE.Color(0x3a3a50);

export class PixelPass {
  private low: THREE.WebGLRenderTarget | null = null;
  private inked: THREE.WebGLRenderTarget | null = null;
  private inkMat: THREE.ShaderMaterial;
  private upMat: THREE.ShaderMaterial;
  private quad: THREE.Mesh;
  private scene = new THREE.Scene();
  private cam = new THREE.Camera();
  private buf = new THREE.Vector2();
  private vp = new THREE.Matrix4();
  private at = new THREE.Vector3();
  /** Draw the ink at all (the flat view's blend can turn it down to nothing). */
  ink = true;

  constructor(private renderer: THREE.WebGLRenderer) {
    this.inkMat = new THREE.ShaderMaterial({
      vertexShader: QUAD_VERT,
      fragmentShader: INK_FRAG,
      uniforms: {
        tColor: { value: null },
        tDepth: { value: null },
        uProjZ: { value: new THREE.Vector4() },
        uInvVP: { value: new THREE.Matrix4() },
        uJump: { value: new THREE.Vector3() },
        uSlate: { value: new THREE.Vector3(SLATE.r, SLATE.g, SLATE.b) },
        uInkMul: { value: 0.3 },
        uInkSlate: { value: 0.45 },
      },
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });
    this.upMat = new THREE.ShaderMaterial({
      vertexShader: QUAD_VERT,
      fragmentShader: UP_FRAG,
      uniforms: {
        tLow: { value: null },
        uSize: { value: new THREE.Vector2(1, 1) },
        uCenter: { value: new THREE.Vector2() },
        uOffset: { value: new THREE.Vector2() },
        uScale: { value: 1 },
        uOpacity: { value: 1 },
      },
      depthTest: false,
      depthWrite: false,
    });
    const tri = new THREE.BufferGeometry();
    tri.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.quad = new THREE.Mesh(tri, this.inkMat);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  /** The small target, made to measure (and flagged so the figures know to draw one texel to a voxel). */
  private targets(w: number, h: number): THREE.WebGLRenderTarget {
    if (!this.low || this.low.width !== w || this.low.height !== h) {
      this.low?.dispose();
      this.inked?.dispose();
      // (with a stencil: a figure marks the texels it is drawn on, and a see-through twin of whatever hides
      // it, world.ts fadeTwin, leaves them alone: the figure keeps its own colours and outline)
      const depthTexture = new THREE.DepthTexture(w, h);
      depthTexture.format = THREE.DepthStencilFormat;
      depthTexture.type = THREE.UnsignedInt248Type;
      this.low = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: true, stencilBuffer: true, depthTexture, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
      this.low.texture.userData.pixelArt = true;
      this.inked = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
    }
    return this.low;
  }

  /** Draw `scene` through `camera` (already framed on `w` x `h` texels) into the small picture, and ink it. */
  draw(scene: THREE.Scene, camera: THREE.Camera, w: number, h: number, clear: THREE.ColorRepresentation): void {
    const r = this.renderer;
    const low = this.targets(w, h);
    r.setRenderTarget(low);
    r.setClearColor(clear, 1);
    r.clear(true, true, true);
    r.render(scene, camera);
    const u = this.inkMat.uniforms;
    u.tColor.value = low.texture;
    u.tDepth.value = low.depthTexture;
    const e = camera.projectionMatrix.elements;
    u.uProjZ.value.set(e[10], e[14], e[11], e[15]);
    (u.uInvVP.value as THREE.Matrix4).copy(this.vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)).invert();
    // (a parallel camera sees as sharply far as near: no share of the distance)
    const ortho = (camera as THREE.OrthographicCamera).isOrthographicCamera === true;
    u.uJump.value.set(this.ink ? 0.07 : 1e6, ortho ? 0 : 0.012, this.ink ? 0.84 : 1e6);
    this.quad.material = this.inkMat;
    r.setRenderTarget(this.inked);
    r.render(this.scene, this.cam);
    r.setRenderTarget(null);
  }

  /** Put the picture on the screen: `scale` device px a texel, `offset` texels of camera fraction, faded to `opacity`. */
  present(scale: number, offset: THREE.Vector2, opacity: number): void {
    if (!this.inked || !this.low) return;
    const r = this.renderer;
    r.getDrawingBufferSize(this.buf);
    const u = this.upMat.uniforms;
    u.tLow.value = this.inked.texture;
    u.uSize.value.set(this.low.width, this.low.height);
    // (texel edges on device pixel edges: a whole-pixel centre and the offset in whole device pixels)
    u.uCenter.value.set(Math.floor(this.buf.x / 2), Math.floor(this.buf.y / 2));
    u.uScale.value = scale;
    u.uOffset.value.set(Math.round(offset.x * scale) / scale, Math.round(offset.y * scale) / scale);
    u.uOpacity.value = opacity;
    this.upMat.transparent = opacity < 1;
    this.quad.material = this.upMat;
    r.setRenderTarget(null);
    r.render(this.scene, this.cam);
  }

  /**
   * The line of sight through a point of the picture as it was last put on the screen (drawing-buffer px, from the
   * bottom left): the world points where it enters the view and where it leaves it. A click finds the ground
   * along it. False before the first frame.
   */
  ray(fx: number, fy: number, from: THREE.Vector3, to: THREE.Vector3): boolean {
    if (!this.low) return false;
    const u = this.upMat.uniforms;
    const size = u.uSize.value as THREE.Vector2, mid = u.uCenter.value as THREE.Vector2, off = u.uOffset.value as THREE.Vector2, scale = u.uScale.value as number;
    const nx = ((size.x * 0.5 + (fx - mid.x) / scale + off.x) / size.x) * 2 - 1;
    const ny = ((size.y * 0.5 + (fy - mid.y) / scale + off.y) / size.y) * 2 - 1;
    const inv = this.inkMat.uniforms.uInvVP.value as THREE.Matrix4;
    from.set(nx, ny, -1).applyMatrix4(inv);
    to.set(nx, ny, 1).applyMatrix4(inv);
    return true;
  }
  /** The other way round: where a point of the world is in that picture (drawing-buffer px, from the bottom left). */
  spot(p: THREE.Vector3, out: THREE.Vector2): boolean {
    if (!this.low) return false;
    const u = this.upMat.uniforms;
    const size = u.uSize.value as THREE.Vector2, mid = u.uCenter.value as THREE.Vector2, off = u.uOffset.value as THREE.Vector2, scale = u.uScale.value as number;
    const n = this.at.copy(p).applyMatrix4(this.vp);
    out.set(mid.x + ((n.x * 0.5 + 0.5) * size.x - size.x * 0.5 - off.x) * scale, mid.y + ((n.y * 0.5 + 0.5) * size.y - size.y * 0.5 - off.y) * scale);
    return true;
  }

  /** Compile the ink and the scale-up ahead of the first frame (a tiny picture through each). */
  warm(): void {
    const keep = this.renderer.getRenderTarget();
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
    cam.position.set(0, 0, 5);
    cam.updateMatrixWorld();
    this.draw(new THREE.Scene(), cam, 2, 2, 0);
    // the scale-up draws to the screen (its colour out as the screen's), opaque and, between the two
    // views, see-through: both programs, compiled for there
    this.quad.material = this.upMat;
    this.renderer.setRenderTarget(null);
    for (const see of [false, true]) {
      this.upMat.transparent = see;
      this.upMat.needsUpdate = true;
      this.renderer.compile(this.scene, this.cam);
    }
    this.renderer.setRenderTarget(keep);
  }

  dispose(): void {
    this.low?.dispose();
    this.inked?.dispose();
    this.inkMat.dispose();
    this.upMat.dispose();
    this.quad.geometry.dispose();
  }
}

const tR = new THREE.Vector3(), tU = new THREE.Vector3();

/**
 * Frame a camera with no perspective on the texel grid. It looks at `look`
 * from `yaw` and `pitch` (the eye `eye` units back: nothing in the picture
 * depends on it but the lake's light and haze), `scale` device px to a texel on
 * a `bufW` x `bufH` device-px screen. A texel is TEXEL world units across and
 * TEXEL * `squeeze` up the screen (the flat view squeezes its picture so a tile
 * of ground comes out square). The eye is moved to the nearest whole texel
 * across and up the screen; the fraction it moved is returned in `out`, with
 * the small picture's size: a whole number of texels a little past the screen's
 * edges. The texel grid runs through `anchor` (a world point; the world's origin
 * if none): any point held still while the view turns about it (the camera
 * turning about the player keeps the texels round the player where they were,
 * and only those further out step), and never moved while the view only slides.
 */
/**
 * Compile the programs a scene draws with, a few at a time, a task apart, into `target` (its colour
 * space and tone mapping decide the programs): compiled in one go, the island's held the page up for a
 * third of a second as you went out of the door. Objects are taken whole where nothing in them is a
 * light (a light counted twice makes another program) and they are small; else their children are.
 */
export async function compileInSteps(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, target: THREE.WebGLRenderTarget, per = 3): Promise<void> {
  const units: THREE.Object3D[] = [];
  const size = (o: THREE.Object3D): { lit: boolean; n: number } => {
    let lit = false, n = 0;
    o.traverse((c) => {
      if ((c as THREE.Light).isLight) lit = true;
      else if ((c as THREE.Mesh).material) n++;
    });
    return { lit, n };
  };
  const visit = (o: THREE.Object3D): void => {
    // (hidden things that will be shown in passing, the see-through twins, are compiled too: see below)
    if ((!o.visible && !o.userData.warm) || (o as THREE.Light).isLight) return;
    const { lit, n } = size(o);
    if (!n) return;
    if (!lit && (n <= 8 || !o.children.length)) units.push(o);
    else {
      // (the object's own material, then its children one by one)
      if ((o as THREE.Mesh).material && !lit) units.push(o);
      o.children.forEach(visit);
    }
  };
  scene.children.forEach(visit);
  // (the programs link on the GPU's side meanwhile; asking for one's uniforms here would wait for it)
  let made = renderer.info.programs?.length ?? 0;
  for (const u of units) {
    const keep = renderer.getRenderTarget();
    const shown: THREE.Object3D[] = [];
    u.traverse((o) => {
      if (o.userData.warm && !o.visible) {
        o.visible = true;
        shown.push(o);
      }
    });
    renderer.setRenderTarget(target);
    renderer.compile(u, camera, scene);
    renderer.setRenderTarget(keep);
    for (const o of shown) o.visible = false;
    const now = renderer.info.programs?.length ?? 0;
    if (now - made >= per) {
      made = now;
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  // and where the browser can say when they are linked without waiting, that is waited for
  const keep = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  const done = renderer.compileAsync(scene, camera);
  renderer.setRenderTarget(keep);
  await done;
}

export function frameOrtho(camera: THREE.OrthographicCamera, look: THREE.Vector3, yaw: number, pitch: number, scale: number, squeeze: number, eye: number, bufW: number, bufH: number, out: PixelFrame, anchor?: THREE.Vector3): void {
  // (a little past the edges, in whole blocks of 16: while the zoom glides or the views swap, the
  // small picture keeps its size for many frames instead of being made anew every frame)
  const w = Math.ceil((bufW / scale + 2) / 16) * 16, h = Math.ceil((bufH / scale + 2) / 16) * 16;
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  camera.position.set(look.x + Math.sin(yaw) * cp * eye, look.y + sp * eye, look.z + Math.cos(yaw) * cp * eye);
  camera.up.set(0, 1, 0);
  camera.lookAt(look);
  camera.updateMatrixWorld();
  tR.setFromMatrixColumn(camera.matrixWorld, 0).normalize();
  tU.setFromMatrixColumn(camera.matrixWorld, 1).normalize();
  const tx = TEXEL, ty = TEXEL * squeeze;
  // move the eye to whole texels across and up the screen
  const ox = anchor ? anchor.dot(tR) : 0, oy = anchor ? anchor.dot(tU) : 0;
  const ax = (camera.position.dot(tR) - ox) / tx, ay = (camera.position.dot(tU) - oy) / ty;
  const fx = ax - Math.round(ax), fy = ay - Math.round(ay);
  camera.position.addScaledVector(tR, -fx * tx).addScaledVector(tU, -fy * ty);
  camera.updateMatrixWorld();
  camera.left = (-w / 2) * tx;
  camera.right = (w / 2) * tx;
  camera.top = (h / 2) * ty;
  camera.bottom = (-h / 2) * ty;
  camera.near = 0.5;
  camera.far = eye + 160;
  camera.updateProjectionMatrix();
  out.w = w;
  out.h = h;
  out.scale = scale;
  (out.grid ??= new THREE.Vector2()).set(Math.round(ax) - w / 2, Math.round(ay) - h / 2);
  // the eye moved back by the fraction, so the picture shows the look point that much ahead: take it back
  out.offset.set(fx, fy);
}

/**
 * Move `at`, the middle of a card `w` x `h` texels that faces the camera, so that its edges fall on whole texels of
 * the small picture: part-way between, the card loses or doubles a row or a column and changes shape as it moves.
 */
export function snapCard(at: THREE.Vector3, cam: THREE.OrthographicCamera, frame: PixelFrame, w: number, h: number): void {
  const tx = (cam.right - cam.left) / (cam.zoom * frame.w), ty = (cam.top - cam.bottom) / (cam.zoom * frame.h);
  // (a quarter off the round: a thing that stands on whole texels of the world would sit on the edge between two)
  const snap = (v: number, size: number, n: number): number => (Math.round(v / size - (n % 2) / 2 + 0.25) + (n % 2) / 2) * size;
  at.applyMatrix4(cam.matrixWorldInverse);
  at.x = snap(at.x, tx, w);
  at.y = snap(at.y, ty, h);
  at.applyMatrix4(cam.matrixWorld);
}

/**
 * Where the island's ground scrolls to along one screen axis (texels), both views. The figure stands on whole
 * texels of the ground and the picture takes up its rounding (`want`: the view plus that rounding), so a figure the
 * view follows holds still while the ground steps a texel at a time under it. But where the view lags the figure
 * (setting off, slowing down), taken up whole, the ground slid a part of a texel along with the figure and then
 * jumped back a texel each time the figure crossed one (+1, -3, +2, -3 px a frame). So the ground stays where it
 * was (`was`) when getting to `want` would move it against the way the view moved this frame (`moved`), or while
 * the view holds still: it only ever scrolls the view's way, and the figure steps out ahead a texel at a time
 * until the view catches up. Never more than a texel short of `want`. (A view held still still "moves" by
 * rounding noise, a millionth of a texel.)
 */
export function scrollOneWay(was: number, want: number, moved: number): number {
  return (Math.abs(moved) > 1e-6 && (want - was) * moved > 0) || Math.abs(want - was) >= 1 ? want : was;
}
