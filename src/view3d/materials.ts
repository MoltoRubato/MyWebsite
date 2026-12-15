/* ============================================================
   VIEW3D / MATERIALS — pixel art that survives a moving 3D camera.

   Nearest-neighbour sampling keeps pixel art crisp but makes texel
   edges crawl the moment the camera moves or tilts. These materials
   sample with bilinear filtering and snap the lookup to texel
   centres, blending only across the one screen pixel that straddles
   a texel edge. The art stays sharp and stops shimmering.
   ============================================================ */
import * as THREE from "three";
import type { Bitmap } from "./pixels";

/** The world is laid out in tiles: one unit = one 32px tile. */
export const U = 1 / 32;
/**
 * The room art is drawn "three-quarter" top-down: a tile of floor depth and
 * a tile of height both cover 32 screen px. Looking down at 45°, depth and
 * height both foreshorten by cos 45°, so stretching Z and Y by √2 reproduces
 * the 2D picture exactly from the home camera.
 */
export const PITCH = Math.PI / 4;
export const SZ = 1 / Math.sin(PITCH);
export const SY = 1 / Math.cos(PITCH);

/** Room px -> world position on the floor. */
export function floorPos(px: number, py: number, out = new THREE.Vector3()): THREE.Vector3 {
  return out.set(px * U, 0, py * U * SZ);
}

/**
 * Texture for pixel art, straight from an RGBA buffer. A DataTexture (not a
 * canvas) so the colour bled into transparent texels survives the upload;
 * row 0 of the buffer is v = 0.
 */
export function pixelTexture(bmp: Bitmap): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array(bmp.data.buffer, bmp.data.byteOffset, bmp.data.byteLength), bmp.width, bmp.height, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/** Read an image (or a region of it) into a plain RGBA bitmap. */
export function readBitmap(img: CanvasImageSource, w: number, h: number, sx = 0, sy = 0, sw = w, sh = h): Bitmap {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.imageSmoothingEnabled = false;
  g.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h);
  return { width: w, height: h, data: d.data };
}

/**
 * (opt-in, view3d/roomgrid.ts) While 1, these materials look the art up at the one texel under the fragment's
 * middle (nearest) instead of blending across the screen pixel that straddles a texel edge: for a picture drawn a
 * texel to an art pixel, where that blend spans a whole art pixel. 0 (the default) is the lookup described above.
 */
export const PIXEL_NEAREST = { value: 0 };

const MAP_CHUNK = /* glsl */ `
#ifdef USE_MAP
  vec2 pxSize = vec2( textureSize( map, 0 ) );
  vec2 pxUv = vMapUv * pxSize;
  vec2 pxSeam = floor( pxUv + 0.5 );
  vec2 pxDer = max( fwidth( pxUv ), vec2( 1e-5 ) );
  pxUv = pxNearest > 0.5 ? floor( pxUv ) + 0.5 : pxSeam + clamp( ( pxUv - pxSeam ) / pxDer, -0.5, 0.5 );
  vec4 sampledDiffuseColor = texture2D( map, pxUv / pxSize );
  diffuseColor *= sampledDiffuseColor;
#endif
`;

/*
 * Cast shadows in whole art pixels. Each fragment looks its shadow up at the
 * centre of the art pixel it shows (the shadow coordinate is affine across a
 * face, so its screen derivatives carry it there exactly), and the answer is
 * either lit or shaded. A shadow then falls on the art grid with a hard edge,
 * as a pixel artist paints one, in place of a soft grey cloud.
 */
const SHADOW_SNAP = /* glsl */ `
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
  vec2 pxShift = vec2( 0.0 );
  #ifdef USE_MAP
  {
    vec2 pxRaw = vMapUv * vec2( textureSize( map, 0 ) );
    vec2 pxDx = dFdx( pxRaw ), pxDy = dFdy( pxRaw );
    vec2 pxD = floor( pxRaw ) + 0.5 - pxRaw;
    float pxDet = pxDx.x * pxDy.y - pxDy.x * pxDx.y;
    if ( abs( pxDet ) > 1e-6 ) pxShift = clamp( vec2( pxDy.y * pxD.x - pxDy.x * pxD.y, pxDx.x * pxD.y - pxDx.y * pxD.x ) / pxDet, -8.0, 8.0 );
  }
  #endif
  vec4 pxDirShadow[ NUM_DIR_LIGHT_SHADOWS ];
  #pragma unroll_loop_start
  for ( int i = 0; i < NUM_DIR_LIGHT_SHADOWS; i ++ ) {
    pxDirShadow[ i ] = vDirectionalShadowCoord[ i ] + dFdx( vDirectionalShadowCoord[ i ] ) * pxShift.x + dFdy( vDirectionalShadowCoord[ i ] ) * pxShift.y;
  }
  #pragma unroll_loop_end
#endif
`;

const HARD_SHADOW = "float pxHardShadow( float s, float k ) { return s < 1.0 - 0.5 * k ? 1.0 - k : 1.0; }\nvoid main() {";

function patch(mat: THREE.Material): void {
  const lit = (mat as THREE.MeshLambertMaterial).isMeshLambertMaterial === true;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.pxNearest = PIXEL_NEAREST;
    let fs = shader.fragmentShader.replace("#include <map_fragment>", MAP_CHUNK + (lit ? SHADOW_SNAP : "")).replace("void main() {", "uniform float pxNearest;\nvoid main() {");
    if (lit) {
      const begin = THREE.ShaderChunk.lights_fragment_begin.replace(
        /getShadow\( directionalShadowMap\[ i \], ([^;]*?), vDirectionalShadowCoord\[ i \] \)/,
        "pxHardShadow( getShadow( directionalShadowMap[ i ], $1, pxDirShadow[ i ] ), directionalLightShadow.shadowIntensity )",
      );
      fs = fs.replace("#include <lights_fragment_begin>", begin).replace("void main() {", HARD_SHADOW);
    }
    shader.fragmentShader = fs;
  };
  mat.customProgramCacheKey = () => (lit ? "smooth-pixel-lit" : "smooth-pixel");
}

export interface PixelMatOpts {
  /** Cut-out threshold; 0 for fully opaque art. */
  alphaTest?: number;
  /** Unlit (signs, screens, glows) instead of lit by the room lights. */
  unlit?: boolean;
  color?: number;
}

/** A lit (Lambert) cut-out material for pixel-art sprites and surfaces. */
export function pixelMaterial(tex: THREE.Texture, opts: PixelMatOpts = {}): THREE.Material {
  const common = {
    map: tex,
    alphaTest: opts.alphaTest ?? 0.5,
    alphaToCoverage: (opts.alphaTest ?? 0.5) > 0,
    color: opts.color ?? 0xffffff,
  };
  const mat = opts.unlit ? new THREE.MeshBasicMaterial(common) : new THREE.MeshLambertMaterial(common);
  // a quad that faces the light must still cast: render both faces into the shadow map
  mat.shadowSide = THREE.DoubleSide;
  patch(mat);
  return mat;
}

let blobTex: THREE.Texture | null = null;
/** Soft round shadow / glow texture (white, alpha falls off to the rim). */
export function blobTexture(): THREE.Texture {
  if (blobTex) return blobTex;
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.45, "rgba(255,255,255,0.55)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  blobTex = new THREE.CanvasTexture(c);
  return blobTex;
}

/** Flat dark blob that grounds a sprite on the floor (ambient occlusion stand-in). */
export function contactShadow(widthTiles: number, depthTiles: number, opacity = 0.34): THREE.Mesh {
  const mat = new THREE.MeshBasicMaterial({
    map: blobTexture(),
    color: 0x0a0a12,
    transparent: true,
    opacity,
    depthWrite: false,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(widthTiles, depthTiles), mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.012;
  mesh.renderOrder = 1;
  return mesh;
}

/**
 * How opaque the black oval under a figure is (sprites.ts drawShadow). The 2D canvas lays black at 0.28 over its
 * sRGB colours, leaving the floor 0.72 as bright; the 3D pictures blend in linear light, where the same darkening
 * is 0.72^2.2 (black at 0.28 there was half as dark, hardly there).
 */
export const FOOT_SHADE = 1 - Math.pow(0.72, 2.2);

/**
 * The 2D view's shadow under a character's or a pet's feet: a flat oval with a hard edge. Its scale is its two
 * radii (x across, y deep, world units); it lies on the floor.
 */
export function footShadow(opacity = FOOT_SHADE): THREE.Mesh {
  const mat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity, depthWrite: false, toneMapped: false });
  const mesh = new THREE.Mesh((ovalGeo ??= new THREE.CircleGeometry(1, 40)), mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.012;
  mesh.renderOrder = 1;
  return mesh;
}
let ovalGeo: THREE.CircleGeometry | undefined;

/** Additive halo sprite for lamps and screens. */
export function glowSprite(color: number, sizeTiles: number, opacity = 0.5): THREE.Sprite {
  const mat = new THREE.SpriteMaterial({
    map: blobTexture(),
    color,
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const s = new THREE.Sprite(mat);
  s.scale.set(sizeTiles, sizeTiles, 1);
  s.renderOrder = 5;
  return s;
}
