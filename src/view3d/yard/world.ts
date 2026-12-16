/* ============================================================
   VIEW3D / YARD / WORLD — the static island: terrain, lake, sky,
   scattered nature (Kenney Nature Kit models, instanced), wind-
   blown grass and the hand-built landmarks (house, dock, ...).
   ============================================================ */
import * as THREE from "three";
import { asset, assetAt } from "../../asset";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { createNoise3D, createNoise4D } from "simplex-noise";
import * as L from "../../yard/layout";
import { ART, ATLAS_SIZE, ATLAS_URL, PAL, RECT } from "./art";
import { addHook, CEL, cel, celLambert, celShader, type CelArt } from "./cel";
import { FIGURE_STENCIL, GROUND, INKLESS, OUTLINED, SOFT_INK, TEXELS } from "./pixel";
import { TessellateModifier } from "three/examples/jsm/modifiers/TessellateModifier.js";

// ---------- shared uniforms (time, wind, sun) ----------
export const shared = {
  uTime: { value: 0 },
  uWind: { value: 1 },
  uSunDir: { value: new THREE.Vector3(0.4, 0.8, 0.3) },
  uSunColor: { value: new THREE.Color(1, 1, 1) },
  uSkyTop: { value: new THREE.Color(0x3f8fe0) },
  uSkyHorizon: { value: new THREE.Color(0xbfe3ff) },
  uFogColor: { value: new THREE.Color(0xbfe3ff) },
  uNight: { value: 0 },
  uLight: { value: 1 },
  uNoise: { value: null as THREE.Texture | null },
  /**
   * What hides the player fades (patch()): the world's texel grid's phase in the small picture (x, y:
   * 0 or 1), on (1) or off (0), and the player's depth from the camera (only what is nearer fades).
   */
  uHole: { value: new THREE.Vector4(0, 0, 0, 0) },
  /** How far the house has faded (0 .. 1), when it stands between the camera and the player. */
  uFadeHouse: { value: 0 },
  /** Lights over the water (the dock lantern, a carried lantern): where their reflection lies on it (x, z), how bright, how long. */
  uGlow: { value: [new THREE.Vector4(), new THREE.Vector4()] },
  /** The camera's facing over the ground (x, z), for the reflections' direction. */
  uFacing: { value: new THREE.Vector2(0, -1) },
  /** The moon's reflection on the lake (x, z, how bright, how long), after dark. */
  uMoon: { value: new THREE.Vector4() },
};

/** Tileable noise texture (r, g, b = three octaves), made once with simplex-noise. */
export function makeNoiseTexture(size = 128): THREE.DataTexture {
  const n4 = createNoise4D(L.rng(4242));
  const data = new Uint8Array(size * size * 4);
  const TAU = Math.PI * 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / size) * TAU, v = (y / size) * TAU;
      // sampling a torus in 4D makes the result wrap in both directions
      const s = (f: number, o: number): number => n4(Math.cos(u) * f + o, Math.sin(u) * f, Math.cos(v) * f - o, Math.sin(v) * f) * 0.5 + 0.5;
      const i = (y * size + x) * 4;
      data[i] = s(0.6, 0) * 255;
      data[i + 1] = s(1.4, 11) * 255;
      data[i + 2] = s(3.1, 23) * 255;
      data[i + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

// ---------- terrain ----------
const TX0 = -30, TX1 = L.SIZE.w + 30, TZ0 = -30, TZ1 = L.SIZE.h + 34;

const C = (hex: number): THREE.Color => new THREE.Color(hex);
/** Blade greens: the room art's (the turf's own, a shade darker, the odd lighter one). */
const GRASS = [C(0x74b453), C(0x63a650), C(0x74b453), C(0x6aac4e), C(0x9bc246)];

/*
  The ground is one smooth sheet (shared corners, smooth normals: no flat-shaded
  facets) and the art is chosen per texel in the shader, on the world's own
  16-to-the-tile grid: lake bed, sand, the dirt of the paths (with the darker rim
  pixel-art paths have), rock where it is steep, and grass. The borders between
  them are cut on that grid with a little noise, so they come out as crisp
  ragged pixel edges, not blends.
*/
const r = (a: [number, number, number, number]): string => `vec4( ${a.map((v) => v.toFixed(1)).join(", ")} )`;
/** The garden's beds in texels of the ground (x0, z0, x1, z1): `bed` is the one this texel is in, if any. */
const BEDS_GLSL = L.BEDS.map((b) => {
  const t = [b.x0, b.z0, b.x1, b.z1].map((v) => Math.round(v * TEXELS).toFixed(1));
  return `if ( cell.x >= ${t[0]} && cell.y >= ${t[1]} && cell.x < ${t[2]} && cell.y < ${t[3]} ) bed = vec4( ${t.join(", ")} );`;
}).join("\n  ");
const GROUND_CHUNK = /* glsl */ `
{
  vec2 cell = floor( vCelPos.xz * ${TEXELS.toFixed(1)} );
  vec4 bed = vec4( 0.0 );
  ${BEDS_GLSL}
  // (the borders wander a little, in steps of a 2-texel block: ragged edges, not a speckled seam)
  float j = ( celHash( floor( cell / 2.0 ) ) - 0.5 ) * 0.2;
  float h = vCelPos.y;
  vec3 n = normalize( vCelN );
  vec2 uv = vCelPos.xz * ${TEXELS.toFixed(1)};
  vec3 art;
  // the beach's edge: a clean curve that wanders slowly (value noise over 12-texel cells, not a
  // per-block jitter, which made a band of speckle where the ground is nearly level)
  vec2 q = cell / 12.0, qi = floor( q ), qf = q - qi;
  qf = qf * qf * ( 3.0 - 2.0 * qf );
  float wander = mix( mix( celHash( qi ), celHash( qi + vec2( 1.0, 0.0 ) ), qf.x ), mix( celHash( qi + vec2( 0.0, 1.0 ) ), celHash( qi + 1.0 ), qf.x ), qf.y );
  float beach = 0.3 + ( wander - 0.5 ) * 0.16;
  // how much the ground rises over one texel (from its slope): the texels within that of the edge are the edge's own
  // (plus a little for the edge's own wander, which moves it where the ground is level)
  float rise = ( abs( n.x ) + abs( n.z ) ) / max( n.y, 0.3 ) / ${TEXELS.toFixed(1)} + 0.006;
  if ( h < -0.04 + j * 0.12 ) {
    // the lake bed: sand going green-blue with depth, in three steps
    float deep = clamp( -h / 1.2, 0.0, 1.0 );
    float band = floor( deep * 3.0 + ( celHash( floor( cell / 3.0 ) ) - 0.5 ) * 0.5 ) / 3.0;
    art = celArt( ${r(RECT.sand)}, uv ) * mix( vec3( 0.86, 0.9, 0.84 ), vec3( 0.32, 0.5, 0.52 ), band );
  } else if ( h < beach ) {
    art = celArt( ${r(RECT.sand)}, uv );
    // now and then a tuft of the turf hangs over onto the sand, a texel or two wide
    if ( h > beach - rise && celHash( floor( cell / vec2( 2.0, 1.0 ) ) + 41.0 ) < 0.14 ) art = celArt( ${r(RECT.grass)}, uv ) * vec3( 0.78, 0.84, 0.8 );
  } else if ( bed.z > 0.0 ) {
    // a garden bed: tilled soil, the paths' dirt turned darker and richer, in ridges along the bed (each lit
    // on its near side, a dark furrow after it), inside a texel of darker earth all round
    art = celArt( ${r(RECT.dirt)}, uv ) * vec3( 0.8, 0.69, 0.64 );
    vec2 l = cell - bed.xy, sz = bed.zw - bed.xy;
    bool down = sz.y > sz.x;
    float across = down ? l.x : l.y, along = down ? l.y : l.x, wide = down ? sz.x : sz.y, span = down ? sz.y : sz.x;
    float k = mod( across - 1.0, 3.0 );
    if ( k > 1.5 ) art *= 0.76;
    else if ( k < 0.5 ) art *= 1.1;
    if ( across < 0.5 || along < 0.5 || across > wide - 1.5 || along > span - 1.5 ) art = celArt( ${r(RECT.dirt)}, uv ) * vec3( 0.64, 0.56, 0.56 );
  } else if ( vGround + j > 0.5 ) {
    art = celArt( ${r(RECT.dirt)}, uv );
    // the edge of the path: a texel or two of darker earth under the grass
    if ( vGround + j < 0.6 ) art *= vec3( 0.72, 0.66, 0.7 );
  } else if ( n.y < 0.8 + j * 0.3 ) {
    art = celArt( ${r(RECT.rock)}, uv );
  } else {
    // (each 4-tile block of turf starts the art somewhere else, so its flowers do not line up in a grid)
    vec2 blk = floor( uv / 64.0 );
    art = celArt( ${r(RECT.grass)}, uv + floor( vec2( celHash( blk ), celHash( blk + 17.0 ) ) * 64.0 ) );
    // where the turf ends at the sand: one texel of darker grass, as a drawn edge has
    if ( h < beach + rise ) art *= vec3( 0.78, 0.84, 0.8 );
  }
  diffuseColor.rgb *= art;
}`;

export function buildTerrain(): THREE.Mesh {
  const step = 0.62;
  const nx = Math.ceil((TX1 - TX0) / step), nz = Math.ceil((TZ1 - TZ0) / step);
  const n = (nx + 1) * (nz + 1);
  const pos = new Float32Array(n * 3), ground = new Float32Array(n);
  const smooth = (a: number, b: number, v: number): number => {
    const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  for (let j = 0; j <= nz; j++)
    for (let i = 0; i <= nx; i++) {
      const k = j * (nx + 1) + i, x = TX0 + i * step, z = TZ0 + j * step;
      pos[k * 3] = x;
      pos[k * 3 + 1] = L.heightAt(x, z);
      pos[k * 3 + 2] = z;
      // how much of a path (or the fire's trodden circle) this corner is (none under the house: the path
      // stops at the door, and the faded house showed it running on through the rooms)
      const pd = L.pathDist(x, z), fd = Math.hypot(x - L.FIRE.x, z - L.FIRE.z);
      const indoors = L.HOUSE_BLOCKS.some((b) => x > b.x0 + 0.1 && x < b.x1 - 0.1 && z > b.z0 + 0.1 && z < b.z1 - 0.3);
      ground[k] = Math.max(indoors ? 0 : 1 - smooth(0.7, 1.35, pd), 1 - smooth(1.9, 2.6, fd));
    }
  const idx: number[] = [];
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i, b = a + 1, d = a + nx + 1, e = d + 1;
      if ((i + j) & 1) idx.push(a, d, b, b, d, e);
      else idx.push(a, d, e, a, e, b);
    }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("aGround", new THREE.BufferAttribute(ground, 1));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  addHook(mat, "ground", (sh) => {
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nattribute float aGround;\nvarying float vGround;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvGround = aGround;");
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vGround;");
    celShader(sh, { ground: true }, GROUND_CHUNK);
    // (outlined, as foliage is, only where it stands well clear of what is behind, and over the ground behind
    // it only at a cliff: pixel.ts GROUND)
    sh.fragmentShader = sh.fragmentShader.replace("#include <dithering_fragment>", "#include <dithering_fragment>\n  " + GROUND);
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.name = "terrain";
  return mesh;
}

/** Terrain height baked into a texture so the water shader knows how deep it is. */
function heightTexture(): { tex: THREE.DataTexture; rect: THREE.Vector4 } {
  const N = 256;
  const data = new Float32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) data[j * N + i] = L.heightAt(TX0 + ((i + 0.5) / N) * (TX1 - TX0), TZ0 + ((j + 0.5) / N) * (TZ1 - TZ0));
  const tex = new THREE.DataTexture(data, N, N, THREE.RedFormat, THREE.FloatType);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return { tex, rect: new THREE.Vector4(TX0, TZ0, TX1 - TX0, TZ1 - TZ0) };
}

// ---------- lake ----------
export function buildWater(): THREE.Mesh {
  const { tex, rect } = heightTexture();
  // (it writes its depth: the outline pass then sees the surface, and nothing under it gets a line)
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: true,
    uniforms: {
      ...shared,
      uHeight: { value: tex },
      uRect: { value: rect },
      uShallow: { value: new THREE.Color(0x6cc4b4) },
      // (a greyer blue than a swimming pool's, as the room art's water)
      uDeep: { value: new THREE.Color(0x3a6c8a) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    /*
      Pixel water, as the room art's: worked out once per texel of the water's own
      16-to-the-tile grid, so the ripples sit on the water and do not crawl over it.
      Depth in three flat bands (their borders wander with a slow swell) with a
      texel of lighter water along the top of each step down; a few short ripple
      marks a shade lighter than the water; now and then a sparkle where the sun
      catches it (a little drawn star, three frames); the foam a hard edge at the
      shore and a line that runs up the beach and back; and under a lamp by the
      water, its light broken into dashes. Night dims all of it with the land.
    */
    fragmentShader: /* glsl */ `
      uniform float uTime, uNight, uLight;
      uniform vec3 uSunDir, uSunColor, uSkyHorizon, uSkyTop, uFogColor, uShallow, uDeep;
      uniform sampler2D uHeight, uNoise;
      uniform vec4 uRect;
      uniform vec4 uGlow[ 2 ];
      uniform vec4 uMoon;
      uniform vec2 uFacing;
      varying vec3 vWorld;
      float hash( vec2 c ) { return fract( sin( dot( c, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ); }
      // light broken on the ripples: in each row of texels across the streak one short level dash or none,
      // each lit a moment at its own time and somewhere else the next. dens: how likely a row has one;
      // spread: how far its middle may stray to either side and len: the longest half-length (texels)
      bool glitter( float row, float across, float dens, float spread, float len, float seed ) {
        float slot = floor( uTime * 1.6 + hash( vec2( row, seed ) ) * 9.0 );
        if ( hash( vec2( row + seed, slot ) ) > dens ) return false;
        float c = floor( ( hash( vec2( slot - seed, row * 1.37 ) ) - 0.5 ) * 2.0 * spread + 0.5 );
        float hl = floor( hash( vec2( row * 0.73 + seed, slot + 3.1 ) ) * ( len + 1.0 ) );
        return abs( across - c ) <= hl;
      }
      float depthAt( vec2 p ) {
        vec2 huv = ( p - uRect.xy ) / uRect.zw;
        if ( huv.x < 0.0 || huv.x > 1.0 || huv.y < 0.0 || huv.y > 1.0 ) return 1.5;
        return max( 0.0, -texture2D( uHeight, huv ).r );
      }
      float bandAt( vec2 p, float swell ) {
        return floor( clamp( depthAt( p ) / 1.1 + swell, 0.0, 0.999 ) * 3.0 );
      }
      void main() {
        const float tex = 1.0 / ${TEXELS.toFixed(1)};
        vec2 cell = floor( vWorld.xz / tex );
        vec2 p = ( cell + 0.5 ) * tex;
        float depth = depthAt( p );
        // a slow swell moves the bands' borders a texel or two, in 3-texel steps
        vec2 sc = floor( cell / 3.0 ) * 3.0 * tex;
        float swell = ( texture2D( uNoise, sc * 0.05 + vec2( uTime * 0.006, uTime * 0.004 ) ).r - 0.5 ) * 0.22;
        float band = bandAt( p, swell );
        // (after dark the shallows are no brighter than the water past them: no glowing ring round the shore)
        vec3 shallow = mix( uShallow, mix( uShallow, uDeep, 0.6 ), uNight ), mid = mix( uShallow, uDeep, 0.5 ), deep = uDeep;
        vec3 col = band < 0.5 ? shallow : band < 1.5 ? mid : deep;
        // the deep water is not one flat colour: slow darker swathes in it, in 2-texel steps, and the
        // odd short wave line a shade darker still
        if ( band > 1.5 ) {
          vec2 c2 = floor( cell / 2.0 ) * 2.0 * tex;
          float sw = texture2D( uNoise, c2 * 0.035 + vec2( uTime * 0.004, -uTime * 0.003 ) ).g;
          if ( sw > 0.6 ) col *= 0.9;
          vec2 wb = floor( cell / vec2( 11.0, 6.0 ) );
          float hw = hash( wb + 71.0 );
          vec2 wi = cell - wb * vec2( 11.0, 6.0 );
          float wx = 1.0 + floor( hw * 6.0 ), wy = 1.0 + floor( fract( hw * 7.0 ) * 4.0 );
          // (a little arc: two texels, then one a row up either side)
          bool wave = ( wi.y == wy && wi.x >= wx + 1.0 && wi.x < wx + 3.0 ) || ( wi.y == wy + 1.0 && ( wi.x == wx || wi.x == wx + 3.0 ) );
          if ( hw < 0.45 && wave ) col *= 0.82;
        }
        // a step down: the texel along the top of it a shade lighter (the drawn lip of a ledge)
        float above = bandAt( p - vec2( 0.0, tex ), swell );
        if ( above < band ) col = mix( col, shallow, 0.45 );
        // (by night darker than the land beside it, and blue as the moonlit land is)
        col *= uLight * ( 1.0 - uNight * 0.45 ) * mix( vec3( 1.0 ), vec3( 0.66, 0.78, 1.0 ), uNight );
        // ripples: short marks a shade lighter than the water, one to a patch of water, few of them,
        // each coming and going in its own time and drifting a texel now and then
        vec2 blk = floor( cell / vec2( 13.0, 7.0 ) );
        float hb = hash( blk );
        float ph = fract( uTime * 0.18 + hb * 7.0 );
        vec2 inb = cell - blk * vec2( 13.0, 7.0 );
        float x0 = floor( hb * 8.0 ) + floor( ph * 2.0 ), y0 = 1.0 + floor( fract( hb * 13.0 ) * 5.0 );
        float len = ph < 0.5 ? 3.0 : 2.0;
        if ( hb > 0.78 + uNight * 0.1 && ph < 0.75 && band > 0.5 && inb.y == y0 && inb.x >= x0 && inb.x < x0 + len ) col = mix( col, shallow * uLight * 1.25 + 0.06, 0.55 );
        // a sparkle where the sun catches the water: a little star drawn in three frames, then gone a while
        vec2 sb = floor( cell / vec2( 23.0, 13.0 ) );
        float hs = hash( sb + 31.0 );
        float sp = fract( uTime * 0.24 + hs * 11.0 );
        vec2 sa = sb * vec2( 23.0, 13.0 ) + vec2( 4.0 + floor( hash( sb + 5.0 ) * 15.0 ), 3.0 + floor( hash( sb + 9.0 ) * 7.0 ) );
        vec2 sd = abs( cell - sa );
        float frame = sp < 0.04 ? 2.0 : sp < 0.08 ? 1.0 : sp < 0.12 ? 0.0 : -1.0;
        float arm = frame == 1.0 ? 2.0 : frame == 2.0 ? 1.0 : 0.0;
        float star = frame >= 0.0 && ( ( sd.x == 0.0 && sd.y <= arm ) || ( sd.y == 0.0 && sd.x <= arm ) ) ? 1.0 : 0.0;
        // (fewer by night: the moon's)
        float sunUp = clamp( uSunDir.y * 3.0, 0.0, 1.0 ) * ( 1.0 - uNight * 0.6 );
        star *= step( hs, 0.18 + sunUp * 0.2 ) * step( 0.5, band ) * sunUp;
        vec3 glint = mix( vec3( 1.0 ), uSunColor, 0.3 ) * mix( 1.0, uLight * 1.4, uNight );
        col = mix( col, glint, star * ( sd.x + sd.y == 0.0 ? 1.0 : 0.75 ) );
        // a lamp over the water: its light broken on the ripples into short warm dashes, a streak that hangs
        // from just under the lamp as drawn (g.w: its height over the water, as far over the lake as the
        // picture shows it) on past where its mirror image lies, thickest round the image and thinning out
        vec2 side = vec2( -uFacing.y, uFacing.x );
        for ( int i = 0; i < 2; i++ ) {
          vec4 g = uGlow[ i ];
          if ( g.z <= 0.0 ) continue;
          vec2 d = p - g.xy;
          float along = dot( d, -uFacing ), across = dot( d, side );
          float k = along / g.w;
          if ( k < -0.82 || k > 1.2 ) continue;
          float body = clamp( 1.0 - abs( k - 0.45 ) / 0.95, 0.0, 1.0 );
          float dens = k > 1.0 ? mix( 0.7, 0.15, ( k - 1.0 ) / 0.2 ) : mix( 0.5, 0.8, body );
          if ( glitter( floor( along / tex ), floor( across / tex ), dens, 0.6 + body * 2.6, 0.4 + body * 1.8, 17.0 + float( i ) * 5.0 ) )
            col = mix( col, mix( vec3( 0.8, 0.26, 0.05 ), vec3( 1.0, 0.6, 0.16 ), body ), g.z * ( 0.55 + body * 0.35 ) );
        }
        // the moon's light on the lake after dark, a way up the picture: a scatter of short pale dashes,
        // widest and thickest in its middle and thinning to nothing at either end; and the stars in the
        // still deep water, single texels coming and going
        if ( uMoon.z > 0.0 && band > 0.5 ) {
          vec2 d = p - uMoon.xy;
          float along = dot( d, -uFacing ), across = dot( d, vec2( -uFacing.y, uFacing.x ) );
          float body = 1.0 - abs( along ) / uMoon.w;
          if ( body > 0.0 && glitter( floor( along / tex ), floor( across / tex ), 0.12 + body * 0.6, 1.0 + body * 6.0, body * 2.6, 3.0 ) )
            col = mix( col, mix( vec3( 0.5, 0.57, 0.72 ), vec3( 0.74, 0.8, 0.9 ), body * body ), uMoon.z * ( 0.45 + body * 0.4 ) );
        }
        if ( uNight > 0.5 && band > 1.5 ) {
          vec2 tb = floor( cell / 9.0 );
          float ht = hash( tb + 113.0 );
          vec2 ta = tb * 9.0 + floor( vec2( hash( tb + 3.0 ), hash( tb + 7.0 ) ) * 8.0 );
          float on = step( 0.3, fract( uTime * 0.11 + ht * 5.0 ) );
          if ( ht < 0.16 && cell == ta ) col = mix( col, vec3( 0.62, 0.68, 0.82 ), on * ( uNight - 0.5 ) * 2.0 );
        }
        // foam: a hard edge at the shore, and a line running up and back (lit as the land is; after dark
        // only a little lighter than the water, as the moonlit sand is)
        float n1 = texture2D( uNoise, sc * 0.09 + vec2( uTime * 0.01, 0.0 ) ).b;
        float foam = step( depth, 0.035 + n1 * 0.04 );
        float lap = fract( depth * 2.6 - uTime * 0.22 + n1 * 0.5 );
        foam = max( foam, step( depth, 0.45 ) * step( 0.88, lap ) * step( lap, 0.95 ) );
        vec3 white = mix( shallow, vec3( 0.95, 0.98, 1.0 ), 0.7 - uNight * 0.4 ) * uLight * ( 1.0 - uNight * 0.55 ) * mix( vec3( 1.0 ), vec3( 0.7, 0.8, 1.0 ), uNight );
        col = mix( col, white, foam );
        // see-through in steps: the bed shows in the shallows, not past the second band
        float alpha = depth < 0.2 ? 0.55 : band < 0.5 ? 0.8 : 1.0;
        alpha = max( alpha, foam );
        gl_FragColor = vec4( col, alpha );
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(520, 520, 1, 1), mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(L.CENTER.x, 0, L.CENTER.z);
  mesh.renderOrder = 2;
  mesh.name = "water";
  return mesh;
}

// ---------- sky ----------
export function buildSky(): THREE.Mesh {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
    // its own uSunDir: the sky always shows the true sun, even while the moon lights the scene
    uniforms: { ...shared, uSunDir: { value: new THREE.Vector3(0.4, 0.8, 0.3) }, uMoonDir: { value: new THREE.Vector3(-0.4, 0.6, -0.3) } },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uNight;
      uniform vec3 uSunDir, uMoonDir, uSunColor, uSkyTop, uSkyHorizon;
      uniform sampler2D uNoise;
      varying vec3 vDir;
      /*
        A pixel-art sky: the gradient in bands with an ordered dither on the seams
        (per texel of the picture), the sun and the moon hard discs with one ring
        of glow, stars single texels, clouds flat shapes with a shaded underside.
      */
      float bayer( vec2 c ) {
        vec2 a = mod( floor( c ), 4.0 );
        float m[ 16 ] = float[ 16 ]( 0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0 );
        return ( m[ int( a.y ) * 4 + int( a.x ) ] + 0.5 ) / 16.0;
      }
      void main() {
        vec3 d = normalize(vDir);
        float dith = bayer( gl_FragCoord.xy );
        float up = clamp(d.y, -0.2, 1.0);
        float t = pow(smoothstep(-0.05, 0.75, up), 0.7);
        t = floor( t * 6.0 + dith ) / 6.0;
        vec3 col = mix(uSkyHorizon, uSkyTop, t);
        // sun: a disc, one ring of glow
        float sd = max(dot(d, normalize(uSunDir)), 0.0);
        col += uSunColor * ( step( 0.99955, sd ) * 3.0 + step( 0.9975, sd ) * 0.35 + floor( pow( sd, 9.0 ) * 3.0 + dith ) / 3.0 * 0.22 );
        // moon
        float md = max(dot(d, normalize(uMoonDir)), 0.0);
        col += vec3(0.82, 0.9, 1.0) * ( step( 0.9993, md ) * 1.6 + step( 0.997, md ) * 0.12 ) * uNight;
        // stars: single cells of the sky, a few of them blinking
        vec2 sc = floor( vec2( atan( d.x, d.z ) * 200.0, d.y * 200.0 ) );
        float sh = fract( sin( dot( sc, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
        float blink = step( 0.25, fract( uTime * 0.31 + sh * 7.0 ) );
        col += vec3(0.9, 0.95, 1.0) * step( 0.9965, sh ) * mix( 1.0, blink, step( 0.999, sh ) ) * uNight * step( 0.08, d.y ) * 1.3;
        // clouds: two drifting noise layers on a flat ceiling, cut into a body and a shaded underside
        vec2 cuv = d.xz / (d.y + 0.28) * 0.09 + vec2(uTime * 0.0016, uTime * 0.0006);
        float cl = texture2D(uNoise, cuv).r * 0.62 + texture2D(uNoise, cuv * 2.7 + 0.2).g * 0.38;
        float under = texture2D(uNoise, cuv + vec2( 0.0, -0.012 )).r * 0.62 + texture2D(uNoise, ( cuv + vec2( 0.0, -0.012 ) ) * 2.7 + 0.2).g * 0.38;
        float there = step( 0.6, cl ) * step( 0.03 + dith * 0.04, d.y );
        vec3 cloudCol = mix(uSkyHorizon * 1.08 + uSunColor * 0.16, vec3(1.0), 0.35) * (1.0 - uNight * 0.72);
        vec3 cloudShade = mix( cloudCol, uSkyTop, 0.35 );
        col = mix( col, step( 0.62, under ) > 0.5 ? cloudCol : cloudShade, there * 0.85 );
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  mesh.name = "sky";
  return mesh;
}

// ---------- materials for the Kenney models ----------
/** Each Nature Kit paint: the room art's colour for it, and the pixel art laid on it (the colour then tints the art). */
const PAINT: Record<string, { color: number; art?: CelArt }> = {
  leafsGreen: { color: 0xffffff, art: ART.leaves },
  leafsDark: { color: 0xa9c4bd, art: ART.leaves },
  leafsFall: { color: PAL.autumn },
  grass: { color: 0xf2ffe0, art: ART.leaves },
  wood: { color: 0xffffff, art: ART.boards },
  woodDark: { color: 0xa8a0a0, art: ART.boards },
  woodBark: { color: 0xd8c0b0, art: ART.boards },
  woodBarkDark: { color: 0x9c8c86, art: ART.boards },
  woodInner: { color: PAL.tan },
  stone: { color: 0xffffff, art: ART.rock },
  stoneDark: { color: 0xc4c4c8, art: ART.rock },
  dirt: { color: 0xd8d4cc, art: ART.rock },
  dirtDark: { color: PAL.woodDark },
  colorRed: { color: PAL.red },
  colorYellow: { color: PAL.yellow },
  colorPurple: { color: PAL.purple },
  colorWhite: { color: PAL.white },
  colorTan: { color: PAL.tan },
  colorRedDark: { color: 0xa82b2d },
  woodBirch: { color: PAL.plaster },
  _defaultMat: { color: 0xe0d0b2 },
  // (the island's own: the pines' needles, the reeds' blades and their brown heads)
  needles: { color: 0xffffff, art: ART.needles },
  reed: { color: 0x8fae58 },
  reedFoam: { color: 0xd6efe8 },
  cattail: { color: 0x7a5034 },
};
/** Paints one model wears in place of the kit's (the tent's canvas, the canoe's planks, the lily pads...). */
const MODEL_PAINT: Record<string, Record<string, { color: number; art?: CelArt }>> = {
  tent_detailedOpen: { colorRed: { color: 0xffffff, art: ART.canvas } },
  tent_smallOpen: { colorRed: { color: 0xffffff, art: ART.canvas }, colorRedDark: { color: 0xd8c8c0, art: ART.canvas } },
  canoe: { wood: { color: 0xffffff, art: ART.hull }, leafsFall: { color: 0xc48a58 } },
  lily_large: { leafsGreen: { color: 0xffffff, art: ART.lily }, leafsDark: { color: 0xc4d8c4, art: ART.lily }, colorRed: { color: 0xf2a6b8 } },
  lily_small: { leafsGreen: { color: 0xffffff, art: ART.lily }, leafsDark: { color: 0xc4d8c4, art: ART.lily } },
  // reeds: an olive green, not the lawn's
  grass_large: { grass: { color: 0xd8e0a0, art: ART.leaves } },
  sign: { _defaultMat: { color: 0xe8d4a8, art: ART.boards } },
  // (logs: the bark's seams along the log, whichever way it lies)
  log: { woodBark: { color: 0xd8c0b0, art: ART.barkZ } },
  log_stack: { woodBark: { color: 0xd8c0b0, art: ART.barkZ } },
  log_large: { woodBark: { color: 0xd8c0b0, art: ART.barkX } },
};
const SWAYS = new Set(["leafsGreen", "leafsDark", "leafsFall", "grass", "needles", "reed", "cattail", "colorRed", "colorYellow", "colorPurple", "colorWhite"]);
/*
  The wind, as a pixel artist animates it: grass and flowers stand still, and now and then a gust runs
  across the island, a band a couple of tiles deep with a wavering front, at a walking pace; what it is
  passing leans over downwind (one step, a texel or two at the tip) and stands up again once it has gone.
  A frame only redraws the blades at the band's two edges. (Swayed every frame, every leaf's edge
  shimmered; stepped all at once, the whole meadow jumped three times a second.)
*/
const GUST_GLSL = /* glsl */ `
const vec2 gustDir = vec2( -0.86, -0.51 );
float gustAt( vec2 p ) {
  float along = dot( p, gustDir ), across = dot( p, vec2( -gustDir.y, gustDir.x ) );
  float cyc = ( uTime * 3.4 - along - sin( across * 0.21 ) * 2.5 - sin( across * 0.07 + 1.3 ) * 4.0 ) / 17.0;
  float n = floor( cyc );
  // (now and then a gust misses a stretch of the island)
  float miss = fract( sin( n * 12.9898 + floor( across / 9.0 ) * 78.233 ) * 43758.5453 );
  return fract( cyc ) < 0.15 && miss > 0.3 ? 1.0 : 0.0;
}
// the way downwind in a copy's own frame (its turn undone)
vec3 gustLocal( mat4 m ) {
  return normalize( ( vec4( gustDir.x, 0.0, gustDir.y, 0.0 ) * m ).xyz + vec3( 0.0, 1e-4, 0.0 ) );
}`;

/**
 * Wind sway (for leafy materials) and the "window" that keeps the player in
 * view: anything this material draws between the camera and the player, near
 * the player on screen, is dithered away.
 */
function patch(mat: THREE.Material, sway: number, hole: boolean, fadeOne: { value: number } = shared.uFadeHouse): void {
  addHook(mat, "yard" + sway + (hole ? "h" : ""), (sh) => {
    if (sway > 0) {
      sh.uniforms.uTime = shared.uTime;
      sh.uniforms.uWind = shared.uWind;
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", "#include <common>\nuniform float uTime;\nuniform float uWind;" + GUST_GLSL)
        .replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
          #ifdef USE_INSTANCING
            mat4 swayM = instanceMatrix;
          #else
            mat4 swayM = modelMatrix;
          #endif
          vec3 swayAt = swayM[3].xyz;
          // each one leans its own way a little, and over downwind while a gust passes (GUST_GLSL)
          float swayPh = swayAt.x * 0.33 + swayAt.z * 0.27;
          float swayH = max(transformed.y, 0.0);
          transformed.x += sin(swayPh * 2.3 + 1.7) * swayH * swayH * ${(sway * 0.25).toFixed(4)};
          transformed.xz += gustLocal( swayM ).xz * gustAt( swayAt.xz ) * swayH * swayH * ${(sway * 0.9).toFixed(4)} * uWind;`,
        );
    }
    if (hole) {
      // Something that stands between the camera and the player turns see-through as a whole, the way
      // pixel games show a figure behind a tree: all of it is drawn at about half strength over what is
      // behind, evenly, and the figure in its own colours (the twins leave the texels a figure is drawn
      // on alone, pixel.ts markFigure), easing in and out. Which copy fades, and how far, is worked out
      // on the CPU (index.ts): per copy for the scattered trees and rocks (aFade), one amount for a single
      // object (the house, the mailbox, a signpost: uFadeOne, see fadeable). The faded part is not
      // drawn here but by the object's two see-through twins (fadeTwin): first its depth (and its mark
      // for the outline pass), then its colours blended over the picture. Drawn after everything else,
      // so the figure's own "seen through" silhouette (drawn where something nearer hides it) never
      // sees a faded crown, and the figure shows in colour instead.
      sh.uniforms.uHole = shared.uHole;
      sh.uniforms.uFadeOne = fadeOne;
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", "#include <common>\nvarying float vFade;\n#ifdef USE_INSTANCING\nattribute float aFade;\n#else\nuniform float uFadeOne;\n#endif")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\n#ifdef USE_INSTANCING\nvFade = aFade;\n#else\nvFade = uFadeOne;\n#endif");
      sh.fragmentShader = sh.fragmentShader
        .replace("#include <common>", "#include <common>\nuniform vec4 uHole;\nvarying float vFade;")
        .replace(
          "#include <clipping_planes_fragment>",
          `#include <clipping_planes_fragment>
          // (all of it, so a crown or the house reads as one see-through thing, not its far half solid
          // through a see-through near half)
          // (any fade at all hands the object to its twins: at a high frame rate the first frame's fade is
          // tiny, and a cut-off let it be drawn solid that frame, the figure seen through it as a silhouette)
          float fadeK = uHole.z > 0.5 ? vFade : 0.0;
          #if defined( FADE_DEPTH ) || defined( FADE_TINT )
            if ( fadeK <= 0.0 ) discard;
          #else
            if ( fadeK > 0.0 ) discard;
          #endif`,
        )
        // (last of all: the twins' own alpha, see fadeTwin)
        .replace(
          /}\s*$/,
          `#ifdef FADE_DEPTH
            gl_FragColor.a = ${FADE_MARK};
          #endif
          #ifdef FADE_TINT
            gl_FragColor.a = 1.0 - ${FADE_MOST.toFixed(2)} * fadeK;
          #endif
          }`,
        );
    }
  });
}

/** How see-through a faded object gets at most (the share of what is behind that shows through). */
const FADE_MOST = 0.55;
/**
 * A faded texel's mark for the outline pass (pixel.ts FADED): 0.3 + 0.18 x its strength. Its outline is
 * drawn at the strength the object is drawn at, so the outline fades with it.
 */
const FADE_MARK = `0.3 + 0.18 * ( 1.0 - ${FADE_MOST.toFixed(2)} * fadeK )`;
/**
 * A see-through twin of a material patched with `hole` (same hooks, same look): "depth" writes the faded
 * part's depth and its outline mark (colour left as it is), "tint" blends its colour over the picture there.
 */
const twins = new WeakMap<THREE.Material, { depth?: THREE.Material; tint?: THREE.Material }>();
export function fadeTwin(mat: THREE.Material, pass: "depth" | "tint"): THREE.Material {
  let t = twins.get(mat);
  if (!t) twins.set(mat, (t = {}));
  let m = t[pass];
  if (!m) {
    m = mat.clone();
    m.onBeforeCompile = mat.onBeforeCompile;
    m.customProgramCacheKey = mat.customProgramCacheKey;
    m.defines = { ...(mat.defines ?? {}), [pass === "depth" ? "FADE_DEPTH" : "FADE_TINT"]: "" };
    m.transparent = false;
    m.blending = THREE.CustomBlending;
    m.blendEquation = m.blendEquationAlpha = THREE.AddEquation;
    // (never over a figure: the figure marked its texels in the stencil, FIGURE_STENCIL, and keeps its own
    // colours and outline there; the see-through crown or roof is drawn round it)
    m.stencilWrite = true;
    m.stencilWriteMask = 0;
    m.stencilFunc = THREE.NotEqualStencilFunc;
    m.stencilRef = FIGURE_STENCIL;
    m.stencilFuncMask = 0xff;
    if (pass === "depth") {
      // colour kept, alpha = the mark
      m.blendSrc = THREE.ZeroFactor;
      m.blendDst = THREE.OneFactor;
      m.blendSrcAlpha = THREE.OneFactor;
      m.blendDstAlpha = THREE.ZeroFactor;
      m.depthWrite = true;
    } else {
      // colour blended by the strength, the mark kept; only the nearest face of it (the depth pass's)
      m.blendSrc = THREE.SrcAlphaFactor;
      m.blendDst = THREE.OneMinusSrcAlphaFactor;
      m.blendSrcAlpha = THREE.ZeroFactor;
      m.blendDstAlpha = THREE.OneFactor;
      m.depthWrite = false;
      m.depthFunc = THREE.LessEqualDepth;
      // (pulled a hair toward the eye: compiled as another program, its depth could come out a rounding
      // above the depth pass's, and the surface then fell through texel by texel in a checker)
      m.polygonOffset = true;
      m.polygonOffsetFactor = -1;
      m.polygonOffsetUnits = -4;
    }
    t[pass] = m;
  }
  return m;
}
/** Draw order of the twins: after the figures' "seen through" silhouettes (30 in charpixel, flatchar's). */
export const FADE_ORDER = 40;

/** A standalone object that fades as one (fadeable): its amount (index.ts eases it) and its see-through twins. */
export interface FadeOne {
  u: { value: number };
  twins: THREE.Mesh[];
}
/**
 * Let a standalone object (the house, the mailbox, a signpost, the dock's lamp post) turn see-through as a
 * whole when it stands between the camera and the player (index.ts fadeHiders), as the scattered trees do:
 * its materials take its own fade amount `u`, and each of its parts gets its two see-through twins. Its
 * materials must be its own (anything else wearing them would fade with it).
 */
export function fadeable<T extends THREE.Object3D>(o: T, u: { value: number } = { value: 0 }): T {
  const parts: THREE.Mesh[] = [];
  const done = new Set<THREE.Material>();
  o.traverse((m) => {
    const mesh = m as THREE.Mesh;
    if (!mesh.isMesh || !mesh.material) return;
    parts.push(mesh);
    for (const x of Array.isArray(mesh.material) ? mesh.material : [mesh.material])
      if (!done.has(x)) {
        done.add(x);
        patch(x, 0, true, u);
      }
  });
  const twins: THREE.Mesh[] = [];
  for (const p of parts)
    (["depth", "tint"] as const).forEach((pass, i) => {
      const mat = Array.isArray(p.material) ? p.material.map((x) => fadeTwin(x, pass)) : fadeTwin(p.material, pass);
      const t = new THREE.Mesh(p.geometry, mat);
      t.visible = false;
      t.renderOrder = FADE_ORDER + i;
      t.receiveShadow = p.receiveShadow;
      t.castShadow = false;
      t.userData.warm = true;
      t.userData.twin = true;
      t.raycast = () => {};
      p.add(t);
      twins.push(t);
    });
  o.userData.fadeOne = { u, twins } satisfies FadeOne;
  return o;
}

const matCache = new Map<string, THREE.Material>();
/** Small stones lying on the ground: lined all round (pixel.ts OUTLINED), as the room art draws them. */
const LYING = new Set(["path_stoneCircle", "stone_smallFlatA", "rock_smallB", "rock_smallE"]);
export function kenneyMaterial(name: string, sway: number, hole: boolean, model = ""): THREE.Material {
  const sw = SWAYS.has(name) ? sway : 0;
  const own = MODEL_PAINT[model]?.[name];
  const lying = LYING.has(model);
  const key = (own || lying ? model + "/" : "") + name + ":" + sw + (hole ? "h" : "");
  let m = matCache.get(key);
  if (!m) {
    const paint = own ?? PAINT[name] ?? { color: 0xcccccc };
    m = cel(new THREE.MeshLambertMaterial({ color: paint.color }), { art: paint.art });
    if (LEAFY.has(name)) addHook(m, "soft", (sh) => (sh.fragmentShader = sh.fragmentShader.replace("#include <dithering_fragment>", "#include <dithering_fragment>\n  " + SOFT_INK)));
    if (lying) addHook(m, "lying", (sh) => (sh.fragmentShader = sh.fragmentShader.replace("#include <dithering_fragment>", "#include <dithering_fragment>\n  " + OUTLINED)));
    // (the ripple round the reeds: lit from above, both faces, never outlined)
    if (name === "reedFoam") {
      m.side = THREE.DoubleSide;
      addHook(m, "inkless", (sh) => (sh.fragmentShader = sh.fragmentShader.replace("#include <dithering_fragment>", "#include <dithering_fragment>\n  " + INKLESS)));
    }
    if (sw > 0 || hole) patch(m, sw, hole);
    matCache.set(key, m);
  }
  return m;
}

// ---------- model loading + instancing ----------
interface Part {
  geo: THREE.BufferGeometry;
  mat: string;
}
const loader = new GLTFLoader();
// (a kit model names the palette texture beside it: that one is asked for at its tagged address too)
loader.manager.setURLModifier(assetAt);
/** Models meant to be round (leaves, rocks, logs): their faceted low-poly look is smoothed off, so light falls on them in curved bands. */
const ROUND = /^(tree_|plant_|rock_|stone_|path_stone|flower_|mushroom_|stump_|log|lily_|grass_)/;
function roundOff(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = geo.clone();
  for (const k of Object.keys(g.attributes)) if (k !== "position") g.deleteAttribute(k);
  const m = mergeVertices(g, 1e-3);
  m.computeVertexNormals();
  return m;
}
/*
  Leaves as the room art draws a bush: a soft mass with a scalloped edge. The
  kit's canopies are a handful of big flat panels; each is cut finer and pushed
  out in lumps (noise on the smooth normal), so the outline goes round in bumps
  and the stepped light falls on it in rounded patches.
*/
const lumpNoise = createNoise3D(L.rng(77));
function lumpy(geo: THREE.BufferGeometry, size: number): THREE.BufferGeometry {
  const fine = new TessellateModifier(size * 0.6, 6).modify(geo.index ? geo.toNonIndexed() : geo);
  for (const k of Object.keys(fine.attributes)) if (k !== "position") fine.deleteAttribute(k);
  const m = mergeVertices(fine, 1e-4);
  m.computeVertexNormals();
  const p = m.attributes.position as THREE.BufferAttribute, n = m.attributes.normal as THREE.BufferAttribute;
  const f = 1 / size;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    // round lumps: the absolute of the noise, turned over, so the joins between lumps are creases
    const v = 1 - Math.abs(lumpNoise(x * f, y * f, z * f));
    const d = v * v * size * 0.32;
    p.setXYZ(i, x + n.getX(i) * d, y + n.getY(i) * d, z + n.getZ(i) * d);
  }
  m.computeVertexNormals();
  return m;
}
const LEAFY = new Set(["leafsGreen", "leafsDark", "leafsFall"]);

/*
  Pines, as the pixel art draws them: a stack of tiers of needles, each a skirt
  with a sawtooth hem hanging over the one below, the top one a point, on a
  short trunk. (The kit's pines are single smooth cones.) Sizes are the kit
  models' own, so the layout's scales still fit. Light falls on each tier as a
  lit side and a shaded side (its normals are a cone's), the underside of each
  skirt in shadow, and the outline pass draws the hem of every tier.
*/
const PINES: Record<string, { h: number; r: number; tiers: number; seed: number }> = {
  tree_pineRoundA: { h: 1.37, r: 0.34, tiers: 3, seed: 1 },
  tree_pineRoundC: { h: 1.25, r: 0.28, tiers: 3, seed: 2 },
  tree_pineTallA_detailed: { h: 1.53, r: 0.22, tiers: 4, seed: 3 },
  tree_pineTallC_detailed: { h: 1.67, r: 0.27, tiers: 4, seed: 4 },
};
function pineParts(spec: { h: number; r: number; tiers: number; seed: number }): Part[] {
  const rnd = L.rng(900 + spec.seed);
  const pos: number[] = [], nrm: number[] = [], idx: number[] = [];
  const vert = (x: number, y: number, z: number, nx: number, ny: number, nz: number): number => {
    pos.push(x, y, z);
    const l = Math.hypot(nx, ny, nz) || 1;
    nrm.push(nx / l, ny / l, nz / l);
    return pos.length / 3 - 1;
  };
  const trunkH = spec.h * 0.17, crown = spec.h - trunkH;
  const tierH = crown * (spec.tiers === 3 ? 0.5 : 0.4);
  const stepY = (crown - tierH) / (spec.tiers - 1);
  for (let t = 0; t < spec.tiers; t++) {
    const base = trunkH + t * stepY, top = base + tierH;
    const R = spec.r * (1 - (t / spec.tiers) * 0.72);
    const N = t === spec.tiers - 1 ? 8 : 10 + (spec.tiers - t) * 2;
    const rot = rnd() * Math.PI;
    const drop = tierH * 0.14, slope = R / tierH;
    const hem: number[] = [], mid: number[] = [], under: number[] = [];
    for (let j = 0; j < N; j++) {
      const a = rot + (j / N) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
      // the hem: points hanging down and out, notches tucked up and in
      const point = j % 2 === 0;
      const rr = R * (point ? 1 + (rnd() - 0.5) * 0.12 : 0.8), yy = base + (point ? -drop * (0.8 + rnd() * 0.4) : drop * 0.5);
      hem.push(vert(c * rr, yy, s * rr, c, slope, s));
      under.push(vert(c * rr, yy, s * rr, 0, -1, 0));
      // the skirt bellies out a little on the way up
      const ma = a + Math.PI / N, mr = R * 0.6;
      mid.push(vert(Math.cos(ma) * mr, base + tierH * 0.42, Math.sin(ma) * mr, Math.cos(ma), slope, Math.sin(ma)));
    }
    const apex = vert(0, top, 0, 0, 1, 0);
    const hub = vert(0, base + tierH * 0.22, 0, 0, -1, 0);
    for (let j = 0; j < N; j++) {
      const k = (j + 1) % N;
      // hem to the belly ring, the belly ring to the tip (counter-clockwise seen from outside)
      idx.push(hem[j], mid[j], hem[k]);
      idx.push(mid[j], mid[k], hem[k]);
      idx.push(mid[j], apex, mid[k]);
      // the underside, up to the trunk
      idx.push(under[j], under[k], hub);
    }
  }
  const leaves = new THREE.BufferGeometry();
  leaves.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  leaves.setAttribute("normal", new THREE.Float32BufferAttribute(nrm, 3));
  leaves.setIndex(idx);
  const trunk = new THREE.CylinderGeometry(spec.r * 0.13, spec.r * 0.18, trunkH * 1.6, 6, 1);
  trunk.translate(0, trunkH * 0.8, 0);
  trunk.deleteAttribute("uv");
  return [
    { geo: leaves, mat: "needles" },
    { geo: trunk, mat: "woodBarkDark" },
  ];
}

/*
  A clump of reeds standing in the shallows: thin upright blades, a few leaning
  out, and three stems with the brown cattail heads reeds are drawn with. (The
  kit's tall grass read as a tangle of seaweed.) In the kit's units: at the
  layout's scale a blade is about a tile tall.
*/
function reedParts(): Part[] {
  const rnd = L.rng(4242);
  const blades: THREE.BufferGeometry[] = [], heads: THREE.BufferGeometry[] = [];
  const stand = (g: THREE.BufferGeometry, h: number, x: number, z: number, lean: number, dir: number): THREE.BufferGeometry => {
    g.translate(0, h / 2, 0);
    g.rotateX(lean);
    g.rotateY(dir);
    g.translate(x, 0, z);
    return g;
  };
  for (let i = 0; i < 9; i++) {
    const a = rnd() * Math.PI * 2, r = rnd() * 0.08, h = 0.2 + rnd() * 0.12;
    blades.push(stand(new THREE.ConeGeometry(0.014, h, 3, 1), h, Math.cos(a) * r, Math.sin(a) * r, (rnd() - 0.5) * 0.5, rnd() * Math.PI * 2));
  }
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + rnd(), r = 0.03 + rnd() * 0.04, h = 0.3 + rnd() * 0.06, lean = (rnd() - 0.5) * 0.2, dir = rnd() * Math.PI * 2;
    blades.push(stand(new THREE.CylinderGeometry(0.005, 0.007, h, 3, 1), h, Math.cos(a) * r, Math.sin(a) * r, lean, dir));
    const head = new THREE.CylinderGeometry(0.018, 0.018, 0.075, 5, 1);
    head.translate(0, h - 0.06, 0);
    heads.push(stand(head, 0, Math.cos(a) * r, Math.sin(a) * r, lean, dir));
  }
  const clean = (g: THREE.BufferGeometry): THREE.BufferGeometry => {
    g.deleteAttribute("uv");
    return g.index ? g.toNonIndexed() : g;
  };
  // where the stems come up out of the water: a pale ripple round them, broken in two places (stood on the
  // water with nothing at its foot, a clump looked to float)
  const ring: number[] = [], ri: number[] = [];
  const n = 18;
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * Math.PI * 2, wob = 1 + Math.sin(t * 3 + 0.6) * 0.08;
    ring.push(Math.cos(t) * 0.085 * wob, 0.002, Math.sin(t) * 0.085 * wob, Math.cos(t) * 0.108 * wob, 0.002, Math.sin(t) * 0.108 * wob);
    if (i < n && i % 9 !== 4) ri.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 2, i * 2 + 3, i * 2 + 1);
  }
  const ripple = new THREE.BufferGeometry();
  ripple.setAttribute("position", new THREE.Float32BufferAttribute(ring, 3));
  ripple.setAttribute("normal", new THREE.Float32BufferAttribute(ring.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  ripple.setIndex(ri);
  return [
    { geo: mergeGeometries(blades.map(clean))!, mat: "reed" },
    { geo: mergeGeometries(heads.map(clean))!, mat: "cattail" },
    { geo: ripple.toNonIndexed(), mat: "reedFoam" },
  ];
}

const modelCache = new Map<string, Promise<Part[]>>();
export function loadModel(name: string): Promise<Part[]> {
  let p = modelCache.get(name);
  if (!p && (PINES[name] || name === "reeds")) {
    p = Promise.resolve(name === "reeds" ? reedParts() : pineParts(PINES[name]));
    modelCache.set(name, p);
  }
  if (!p) {
    p = loader.loadAsync(asset("assets/yard/models/" + name + ".glb")).then((g) => {
      const parts: Part[] = [];
      g.scene.updateMatrixWorld(true);
      g.scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        let geo = m.geometry.clone();
        geo.applyMatrix4(m.matrixWorld);
        const mat = (m.material as THREE.Material).name;
        // (palm fronds keep their shape: lumped, they come out as mushroom caps)
        if (ROUND.test(name)) geo = LEAFY.has(mat) && !/pine|palm/.test(name) ? lumpy(geo, name.startsWith("plant_") ? 0.1 : 0.13) : roundOff(geo);
        parts.push({ geo, mat });
      });
      return parts;
    });
    modelCache.set(name, p);
  }
  return p;
}

/** One free-standing copy of a Nature Kit model (for things that move: the canoe, the paddle, a skipping stone). */
export async function modelGroup(name: string, scale = 1, opts: { hole?: boolean; shadow?: boolean } = {}): Promise<THREE.Group> {
  const parts = await loadModel(name);
  const g = new THREE.Group();
  g.name = name;
  for (const part of parts) {
    const mesh = new THREE.Mesh(part.geo, kenneyMaterial(part.mat, 0, !!opts.hole, name));
    mesh.castShadow = opts.shadow !== false;
    mesh.receiveShadow = true;
    g.add(mesh);
  }
  g.scale.setScalar(scale);
  return g;
}

/**
 * A model from one of Kenney's newer kits (Pirate, Watercraft). Those share one
 * palette texture per kit instead of named materials, so each kit gets a single
 * lit material here. Files: assets/yard/models/<kit>/<name>.glb.
 */
const kitMats = new Map<string, THREE.Material>();
const kitCache = new Map<string, Promise<THREE.Group>>();
export function kitModel(kit: "pirate" | "watercraft", name: string, scale = 1, opts: { hole?: boolean; shadow?: boolean } = {}): Promise<THREE.Group> {
  const key = kit + "/" + name;
  let p = kitCache.get(key);
  if (!p) {
    p = loader.loadAsync(asset("assets/yard/models/" + key + ".glb")).then((g) => g.scene);
    kitCache.set(key, p);
  }
  return p.then((src) => {
    const g = src.clone(true);
    g.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const mk = kit + (opts.hole ? ":h" : "");
      let mat = kitMats.get(mk);
      if (!mat) {
        const map = (m.material as THREE.MeshStandardMaterial).map;
        if (map) map.magFilter = map.minFilter = THREE.NearestFilter;
        mat = cel(new THREE.MeshLambertMaterial({ map }));
        if (opts.hole) patch(mat, 0, true);
        kitMats.set(mk, mat);
      }
      m.material = mat;
      m.castShadow = opts.shadow !== false;
      m.receiveShadow = true;
    });
    const wrap = new THREE.Group();
    wrap.name = name;
    g.scale.setScalar(scale);
    wrap.add(g);
    return wrap;
  });
}

export interface Placement {
  x: number;
  z: number;
  /** Height above the ground (default 0). */
  y?: number;
  rot?: number;
  scale?: number;
  /** Non-uniform squash: [x, y, z] multipliers on top of scale. */
  stretch?: [number, number, number];
  /** A lean about the copy's own z axis (radians, before `rot`): +x end up. A fence section follows a slope with it. */
  tilt?: number;
}
export interface ModelOpts {
  sway?: number;
  shadow?: boolean;
  /** Stand on the lake surface instead of the lake bed. */
  float?: boolean;
  /** Tall enough to hide the player: cut a window through it when it does. */
  hole?: boolean;
}

/** Place many copies of one model with a single draw call per material. */
export async function instances(name: string, places: Placement[], opts: ModelOpts = {}): Promise<THREE.Group> {
  const parts = await loadModel(name);
  const group = new THREE.Group();
  group.name = name;
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), qt = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), yAxis = new THREE.Vector3(0, 1, 0), zAxis = new THREE.Vector3(0, 0, 1);
  // (tall things fade, a copy at a time, when one stands between the camera and the player: one amount
  // per copy, shared by all of the model's parts; index.ts sets it. The parts' own buffers are shared.)
  const fade = opts.hole ? new THREE.InstancedBufferAttribute(new Float32Array(places.length), 1) : null;
  if (fade) {
    fade.setUsage(THREE.DynamicDrawUsage);
    group.userData.fade = fade;
  }
  for (const part of parts) {
    let geo = part.geo;
    if (fade) {
      geo = new THREE.BufferGeometry();
      for (const [k, a] of Object.entries(part.geo.attributes)) geo.setAttribute(k, a);
      geo.setIndex(part.geo.index);
      geo.setAttribute("aFade", fade);
    }
    const mesh = new THREE.InstancedMesh(geo, kenneyMaterial(part.mat, opts.sway ?? 0, !!opts.hole, name), places.length);
    places.forEach((pl, i) => {
      const sc = pl.scale ?? 1, st = pl.stretch ?? [1, 1, 1];
      const ground = opts.float ? 0 : L.groundAt(pl.x, pl.z);
      p.set(pl.x, ground + (pl.y ?? 0), pl.z);
      q.setFromAxisAngle(yAxis, pl.rot ?? 0);
      if (pl.tilt) q.multiply(qt.setFromAxisAngle(zAxis, pl.tilt));
      s.set(sc * st[0], sc * st[1], sc * st[2]);
      mesh.setMatrixAt(i, m.compose(p, q, s));
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = opts.shadow !== false;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    group.add(mesh);
    if (fade) {
      // the see-through twins: the few copies fading right now (index.ts copies them in)
      const twinGeo = new THREE.BufferGeometry();
      for (const [k, a] of Object.entries(part.geo.attributes)) twinGeo.setAttribute(k, a);
      twinGeo.setIndex(part.geo.index);
      twinGeo.setAttribute("aFade", (group.userData.twinFade ??= new THREE.InstancedBufferAttribute(new Float32Array(TWIN_CAP), 1).setUsage(THREE.DynamicDrawUsage)));
      const pair = (["depth", "tint"] as const).map((pass, i) => {
        const t = new THREE.InstancedMesh(twinGeo, fadeTwin(mesh.material as THREE.Material, pass), TWIN_CAP);
        t.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        t.count = 0;
        t.visible = false;
        t.frustumCulled = false;
        t.receiveShadow = true;
        t.renderOrder = FADE_ORDER + i;
        t.userData.warm = true;
        group.add(t);
        return t;
      });
      ((group.userData.twins ??= []) as { src: THREE.InstancedMesh; pair: THREE.InstancedMesh[] }[]).push({ src: mesh, pair });
    }
  }
  return group;
}
/** At most this many copies of one model fade at once (the rest stay as they are). */
export const TWIN_CAP = 6;

/** Which model files (and how big) each scattered prop kind uses. */
/*
  (The trees and bushes stand still, as drawn trees do: a crown bent by the wind is drawn again a texel
  here and there every time it moves, and at rest the whole wood twinkled. Grass, flowers and reeds
  still stir, in held steps.)
*/
const KIND: Record<L.PropKind, { models: string[]; scale: number; sway?: number; shadow?: boolean; float?: boolean; hole?: boolean }> = {
  pine: { models: ["tree_pineRoundA", "tree_pineRoundC"], scale: 3.9, hole: true },
  pineTall: { models: ["tree_pineTallA_detailed", "tree_pineTallC_detailed"], scale: 4.3, hole: true },
  oak: { models: ["tree_oak", "tree_fat"], scale: 3.9, hole: true },
  tree: { models: ["tree_default", "tree_detailed"], scale: 3.6, hole: true },
  bush: { models: ["plant_bushLarge", "plant_bushDetailed"], scale: 2.1, hole: true },
  bushSmall: { models: ["plant_bushSmall"], scale: 2.0, hole: true },
  rock: { models: ["rock_largeA", "rock_largeC", "rock_largeE"], scale: 1.8, hole: true },
  rockTall: { models: ["rock_tallB", "rock_tallG"], scale: 1.9, hole: true },
  stone: { models: ["stone_smallFlatA", "rock_smallB", "rock_smallE"], scale: 1.6, shadow: false },
  flowerRed: { models: ["flower_redA"], scale: 2.6, sway: 0.5, shadow: false },
  flowerYellow: { models: ["flower_yellowB"], scale: 2.6, sway: 0.7, shadow: false },
  flowerPurple: { models: ["flower_purpleC"], scale: 2.6, sway: 0.7, shadow: false },
  mushroom: { models: ["mushroom_redGroup", "mushroom_tanGroup"], scale: 2.2, shadow: false },
  stump: { models: ["stump_roundDetailed"], scale: 2.6, hole: true },
  log: { models: ["log_large"], scale: 2.2, hole: true },
  lily: { models: ["lily_large", "lily_small"], scale: 4.4, shadow: false, float: true },
  reed: { models: ["reeds"], scale: 3.4, sway: 0.25, shadow: false, float: true },
};

/** All the scattered trees, rocks and flowers from the layout. */
export async function buildNature(): Promise<THREE.Group> {
  const group = new THREE.Group();
  group.name = "nature";
  const jobs: Promise<THREE.Group>[] = [];
  (Object.keys(KIND) as L.PropKind[]).forEach((kind) => {
    const k = KIND[kind];
    const mine = L.PROPS.filter((p) => p.kind === kind);
    k.models.forEach((model, mi) => {
      const places = mine.filter((_, i) => i % k.models.length === mi).map((p) => ({ x: p.x, z: p.z, rot: p.rot, scale: p.scale * k.scale, y: k.float ? 0.01 : -0.04 }));
      if (places.length) jobs.push(instances(model, places, { sway: k.sway, shadow: k.shadow, float: k.float, hole: k.hole }));
    });
  });
  (await Promise.all(jobs)).forEach((g) => group.add(g));
  return group;
}

// ---------- grass ----------
export function buildGrass(count: number): THREE.InstancedMesh {
  // one blade: a tapered strip, dark at the root and light at the tip
  const W = 0.07, H = 0.32;
  const pos = [-W, 0, 0, W, 0, 0, -W * 0.7, H * 0.45, 0, W * 0.7, H * 0.45, 0, 0, H, 0];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(new Array(15).fill(1), 3));
  geo.setAttribute("aTip", new THREE.Float32BufferAttribute([0, 0, 0.45, 0.45, 1], 1));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
  geo.setIndex([0, 1, 2, 1, 3, 2, 2, 3, 4]);
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  addHook(mat, "blades", (sh) => {
    sh.uniforms.uTime = shared.uTime;
    sh.uniforms.uWind = shared.uWind;
    sh.uniforms.uNoise = shared.uNoise;
    // (how far the tufts lean at rest: the flat view, flat.ts tufts(), has them stand straighter)
    sh.uniforms.uLean = { value: 1 };
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uTime;\nuniform float uWind;\nuniform float uLean;\nuniform sampler2D uNoise;\nattribute float aTip;\nvarying float vTip;" + GUST_GLSL)
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vTip = aTip;
        vec3 root = instanceMatrix[3].xyz;
        // each tuft leans its own way (a slow noise over the field), and over downwind while a gust passes
        float lean = (texture2D(uNoise, root.xz * 0.03).r - 0.35) * 0.55 * uLean;
        float hh = transformed.y / ${H.toFixed(2)};
        transformed.x += lean * hh * hh * 0.5;
        transformed.z += lean * hh * hh * 0.28;
        transformed.xz += gustLocal( instanceMatrix ).xz * gustAt( root.xz ) * hh * hh * 0.11 * uWind;`,
      );
    celShader(sh);
    // two tones a blade: the turf's own at the root, lighter at the tip (in steps, not a gradient)
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vTip;")
      .replace("#include <color_fragment>", "#include <color_fragment>\n  diffuseColor.rgb *= vTip > 0.6 ? vec3( 1.22, 1.16, 1.0 ) : vTip < 0.2 ? vec3( 0.86, 0.88, 0.92 ) : vec3( 1.0 );")
      .replace("#include <dithering_fragment>", "#include <dithering_fragment>\n  " + INKLESS);
  });
  const R = L.rng(5150);
  // (half the blades of the smooth island: in pixels the turf art carries the rest)
  count = Math.round(count * 0.5);
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), yAxis = new THREE.Vector3(0, 1, 0);
  const c = new THREE.Color();
  let n = 0;
  // in tufts, as the turf art has them: a few blades round one root, one green to a tuft
  let cx = 0, cz = 0, left = 0, bare = false;
  for (let tries = 0; tries < count * 30 && n < count; tries++) {
    if (left <= 0) {
      cx = 3 + R() * (L.SIZE.w - 6);
      cz = 2 + R() * (L.SIZE.h - 8);
      left = 3 + Math.floor(R() * 4);
      // (no tuft where the ground is bare rock, a slope steeper than the terrain's turf (GROUND_CHUNK: n.y
      // under about 0.8), with a margin so the rock's edge stays clear: blades stood on cliff faces)
      const hx = (L.heightAt(cx + 0.31, cz) - L.heightAt(cx - 0.31, cz)) / 0.62, hz = (L.heightAt(cx, cz + 0.31) - L.heightAt(cx, cz - 0.31)) / 0.62;
      bare = 1 / Math.sqrt(1 + hx * hx + hz * hz) < 0.87;
      c.copy(GRASS[Math.floor(R() * GRASS.length)]);
      if (R() < 0.04) c.set(0xc8c27e); // the odd dry tuft
    }
    left--;
    const a = R() * Math.PI * 2, rr = Math.sqrt(R()) * 0.16;
    const x = cx + Math.cos(a) * rr, z = cz + Math.sin(a) * rr;
    const h = L.heightAt(x, z);
    if (h < 0.5) continue;
    if (L.pathDist(x, z) < 1.2 || Math.hypot(x - L.FIRE.x, z - L.FIRE.z) < 2.6) continue;
    if (bare) continue;
    // (none in the walls, on the doorstep, or crowding the front of the house)
    if (L.inHouse(x, z, 0.4) || (x > L.HOUSE.x0 - 0.4 && x < L.HOUSE.x1 + 0.4 && z > L.DOOR.z - 0.5 && z < L.HOUSE.z1 + 1.3)) continue;
    p.set(x, h - 0.02, z);
    q.setFromAxisAngle(yAxis, R() * Math.PI);
    const k = 0.65 + R() * R() * 1.3;
    s.set(0.8 + R() * 0.8, k, 1);
    // (none in the garden's tilled beds; asked after the tuft's draws, so every other tuft stays where it was)
    if (L.BEDS.some((b) => x > b.x0 - 0.06 && x < b.x1 + 0.06 && z > b.z0 - 0.06 && z < b.z1 + 0.06)) continue;
    mesh.setMatrixAt(n, m.compose(p, q, s));
    mesh.setColorAt(n, c);
    n++;
  }
  mesh.count = n;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.name = "grass";
  return mesh;
}

// ---------- landmarks ----------
const lam = (color: number, extra: THREE.MeshLambertMaterialParameters = {}, art?: CelArt): THREE.MeshLambertMaterial => celLambert(color, { art }, extra);
/** One atlas tile laid once over each face of a part (its UVs), a texel of it to about a texel of the island. */
let atlasBase: THREE.Texture | null = null;
const atlasWaiting: THREE.Texture[] = [];
function atlasTile(rect: readonly [number, number, number, number]): THREE.Texture {
  if (!atlasBase) {
    atlasBase = new THREE.TextureLoader().load(ATLAS_URL, () => atlasWaiting.splice(0).forEach((t) => (t.needsUpdate = true)));
    atlasBase.colorSpace = THREE.SRGBColorSpace;
    atlasBase.magFilter = atlasBase.minFilter = THREE.NearestFilter;
    atlasBase.generateMipmaps = false;
  }
  // (a clone shares the picture: one upload, each with its own window on it; one made before the
  // picture has arrived is marked for upload when it does)
  const t = atlasBase.clone();
  if (!atlasBase.image) {
    t.version = 0;
    atlasWaiting.push(t);
  }
  t.repeat.set(rect[2] / ATLAS_SIZE[0], rect[3] / ATLAS_SIZE[1]);
  t.offset.set(rect[0] / ATLAS_SIZE[0], 1 - (rect[1] + rect[3]) / ATLAS_SIZE[1]);
  return t;
}
/** A material wearing one atlas picture by its faces' UVs, in stepped light. */
const pic = (rect: readonly [number, number, number, number], extra: THREE.MeshLambertMaterialParameters = {}): THREE.MeshLambertMaterial => cel(new THREE.MeshLambertMaterial({ map: atlasTile(rect), ...extra }));

/**
 * A shape turned on its axis from a profile of [radius, height] points, bottom to top. Its UVs run
 * round it (u) and along the profile by its length (v, 0 at the bottom), so a picture's rows lie
 * evenly up it, one texel to a texel when the picture is as tall as the profile is long.
 */
function turned(profile: [number, number][], segs: number): THREE.BufferGeometry {
  const len = [0];
  for (let i = 1; i < profile.length; i++) len.push(len[i - 1] + Math.hypot(profile[i][0] - profile[i - 1][0], profile[i][1] - profile[i - 1][1]));
  const total = len[len.length - 1];
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let i = 0; i < profile.length; i++)
    for (let j = 0; j <= segs; j++) {
      const a = (j / segs) * Math.PI * 2;
      pos.push(Math.sin(a) * profile[i][0], profile[i][1], Math.cos(a) * profile[i][0]);
      uv.push(j / segs, len[i] / total);
    }
  for (let i = 0; i < profile.length - 1; i++)
    for (let j = 0; j < segs; j++) {
      const a = i * (segs + 1) + j, b = a + segs + 1;
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function shaded<T extends THREE.Object3D>(o: T): T {
  o.traverse((m) => {
    m.castShadow = true;
    m.receiveShadow = true;
  });
  return o;
}

/**
 * A lantern: an iron frame round four panes (its own picture by day; lit from inside after dark), a
 * pointed iron cap and a foot. Its middle is at the group's origin; the cap's tip is 0.45 above it.
 */
function lantern(glass: THREE.Material, iron: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  g.add(new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.5, 0.44), [glass, glass, iron, iron, glass, glass]));
  const cap = new THREE.Mesh(new THREE.ConeGeometry(0.36, 0.2, 4), iron);
  cap.rotation.y = Math.PI / 4;
  cap.position.y = 0.35;
  const foot = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.06, 0.5), iron);
  foot.position.y = -0.27;
  const knob = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.08), iron);
  knob.position.y = 0.48;
  g.add(cap, foot, knob);
  return shaded(g);
}

/** Black iron (lanterns, the buoys' cages): a warm near-black, so it reads as iron and not as navy. */
const IRON = 0x4a4442;

/** The buoys of the canoe course: a red float with a white band, a little cage and its lamp; the first flies a pennant. */
export function buildBuoy(flag: boolean): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    turned([[0.14, -0.16], [0.27, -0.05], [0.31, 0.07], [0.31, 0.29], [0.25, 0.39], [0.12, 0.45], [0, 0.47]], 14),
    pic(RECT.buoy),
  );
  g.add(body);
  const iron = lam(IRON);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.3, 0.035), iron);
    bar.position.set(Math.sin(a) * 0.1, 0.58, Math.cos(a) * 0.1);
    g.add(bar);
  }
  const top = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.04, 0.26), iron);
  top.position.y = 0.74;
  const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), lam(PAL.yellow, { emissive: 0xffb04a, emissiveIntensity: 0.25 }));
  lamp.position.y = 0.81;
  g.add(top, lamp);
  if (flag) {
    const pole = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.9, 0.04), iron);
    pole.position.set(0, 1.2, 0);
    const shape = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(0.5, 0.13), new THREE.Vector2(0, 0.26)]);
    const pennant = new THREE.Mesh(new THREE.ShapeGeometry(shape), lam(PAL.yellow, { side: THREE.DoubleSide }));
    pennant.position.set(0.02, 1.36, 0);
    g.add(pole, pennant);
  }
  return shaded(g);
}

/**
 * The mailbox's body: an arch (straight sides `side` high, a round top) `w` wide, run `len` long along
 * z, its bottom at y = 0. Groups: 0 the body round the arch (UV u along the arch from one foot to the
 * other, v from the back (0) to the door (1)), 1 the door at +z, 2 the back.
 */
function archBox(w: number, side: number, len: number): THREE.BufferGeometry {
  const r = w / 2, N = 8;
  const rim: [number, number, number, number][] = []; // x, y, normal x, normal y
  rim.push([-r, 0, -1, 0], [-r, side, -1, 0]);
  for (let i = 1; i < N; i++) {
    const a = Math.PI - (i / N) * Math.PI;
    rim.push([Math.cos(a) * r, side + Math.sin(a) * r, Math.cos(a), Math.sin(a)]);
  }
  rim.push([r, side, 1, 0], [r, 0, 1, 0]);
  const dist = [0];
  for (let i = 1; i < rim.length; i++) dist.push(dist[i - 1] + Math.hypot(rim[i][0] - rim[i - 1][0], rim[i][1] - rim[i - 1][1]));
  const total = dist[dist.length - 1], h = side + r;
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], idx: number[] = [];
  const g = new THREE.BufferGeometry();
  rim.forEach((p, i) => {
    pos.push(p[0], p[1], -len / 2, p[0], p[1], len / 2);
    nrm.push(p[2], p[3], 0, p[2], p[3], 0);
    uv.push(dist[i] / total, 0, dist[i] / total, 1);
  });
  for (let i = 0; i < rim.length - 1; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
  }
  g.addGroup(0, idx.length, 0);
  // the two ends: a fan from a point inside the arch
  for (const [z, nz, mat] of [[len / 2, 1, 1], [-len / 2, -1, 2]] as const) {
    const start = idx.length, c = pos.length / 3;
    pos.push(0, side * 0.6, z);
    nrm.push(0, 0, nz);
    uv.push(0.5, (side * 0.6) / h);
    rim.forEach((p) => {
      pos.push(p[0], p[1], z);
      nrm.push(0, 0, nz);
      uv.push((p[0] + r) / w, p[1] / h);
    });
    for (let i = 0; i < rim.length - 1; i++) {
      if (nz > 0) idx.push(c, c + 2 + i, c + 1 + i);
      else idx.push(c, c + 1 + i, c + 2 + i);
    }
    // (closed along the bottom too)
    if (nz > 0) idx.push(c, c + 1, c + rim.length);
    else idx.push(c, c + rim.length, c + 1);
    g.addGroup(start, idx.length - start, mat);
  }
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/**
 * Signposts: a post and a board of two nailed planks with an arrow cut in the front (front faces +z).
 * Placed as the kit's sign model was: `scale` 3 makes the board one tile wide.
 */
function signposts(places: Placement[]): THREE.Group {
  const g = new THREE.Group();
  g.name = "signs";
  for (const pl of places) {
    // (each its own paint: each fades on its own when it hides the player, fadeable)
    const wood = lam(0x8a7068, {}, ART.boards), edge = lam(0x6b4c2c), back = lam(0xc8a88a, {}, ART.boards), front = pic(RECT.signFront);
    const s = new THREE.Group();
    s.add(box(0.13, 1.15, 0.13, wood, 0, 0.5, 0));
    const board = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.56, 0.08), [edge, edge, edge, edge, front, back]);
    board.position.set(0, 0.86, 0.1);
    s.add(board);
    s.position.set(pl.x, L.groundAt(pl.x, pl.z) + (pl.y ?? 0), pl.z);
    s.rotation.y = pl.rot ?? 0;
    s.scale.setScalar((pl.scale ?? 3) / 3);
    g.add(fadeable(shaded(s)));
  }
  return g;
}
function box(w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

// ---------- the house ----------
/*
  The house's blocks are the floor plan of the rooms inside it (layout.ts
  HOUSE_BLOCKS): the game room, the lounge and the music studio along the
  front, the gym behind. Each block has its own roof. The two wings turn their
  gables to the front; the lounge between them stands a little back, roofed
  the other way, and the front door is in it where the lounge's door is inside.
*/
interface BlockLook {
  /** Wall height above the ground. */
  wall: number;
  /** Ridge height above the eaves. */
  rise: number;
  /** Which way the ridge runs. */
  ridge: "x" | "z";
  /** Eaves: how far the roof reaches past the long walls, and past the gable ends. */
  over: number;
  overEnd: number;
}
const LOOK: Record<L.BlockKey, BlockLook> = {
  game: { wall: 4, rise: 1.7, ridge: "z", over: 0.32, overEnd: 0.3 },
  // (its roof runs on into the wings' roofs either side: see `valley` below)
  lounge: { wall: 4, rise: 1.45, ridge: "x", over: 0.3, overEnd: 0 },
  music: { wall: 4, rise: 1.7, ridge: "z", over: 0.32, overEnd: 0.3 },
  gym: { wall: 3.4, rise: 1.35, ridge: "x", over: 0.3, overEnd: 0.3 },
};
type Face = "s" | "n" | "e" | "w";
const FACE_YAW: Record<Face, number> = { s: 0, n: Math.PI, e: Math.PI / 2, w: -Math.PI / 2 };

/**
 * A solid slab under a flat four-cornered top face (corners in order round it),
 * `thick` deep along -normal: the lounge's roof, cut to the valleys where it
 * meets the wings' roofs.
 */
function slab4(top: THREE.Vector3[], normal: THREE.Vector3, thick: number, mat: THREE.Material): THREE.Mesh {
  const bot = top.map((p) => p.clone().addScaledVector(normal, -thick));
  const quads = [
    [top[0], top[1], top[2], top[3]],
    [bot[3], bot[2], bot[1], bot[0]],
    ...[0, 1, 2, 3].map((i) => [top[(i + 1) % 4], top[i], bot[i], bot[(i + 1) % 4]]),
  ];
  const pos: number[] = [];
  for (const [a, b, c, d] of quads) for (const p of [a, b, c, a, c, d]) pos.push(p.x, p.y, p.z);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, mat);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function triangle(a: number[], b: number[], c: number[], mat: THREE.Material): THREE.Mesh {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([...a, ...b, ...c], 3));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, mat);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function buildHouse(glowMat: (color: number, day?: readonly [number, number, number, number], night?: readonly [number, number, number, number]) => THREE.MeshLambertMaterial, lamp: (x: number, y: number, z: number, intensity: number, dist: number) => void, lanterns: THREE.Vector3[]): THREE.Group {
  const house = new THREE.Group();
  house.name = "house";
  const D = L.DOOR, gy = L.heightAt(D.x, D.z + 1);
  // the room art's cream brick, its wooden boards for the trim and the door, grey stone blocks, clay roof tiles
  const plaster = lam(0xffffff, {}, ART.brick), gableMat = lam(0xffffff, { side: THREE.DoubleSide }, ART.brick), trim = lam(0x8a7068, {}, ART.boards), stone = lam(0xffffff, {}, ART.stone);
  const roofMat = lam(0xffffff, {}, ART.roof), roofDark = lam(0xb0705a, {}, ART.boards), leafMat = lam(0x9a7a6a, {}, ART.boards), brass = lam(PAL.brass, {}, ART.brass);
  // (seen from behind, the house would hide you: it fades as the trees do; every part of it, the door,
  // its lantern and the panes too, once the house is built, at the end)
  // glass: sky-blue with a glint by day; lit from inside after dark (its own picture, glowing)
  const paneMat = glowMat(0xffc56b, RECT.glassDay, RECT.glassNight);
  const T = 0.16; // roof slab thickness

  /** Each block's walls (w, h, d, x, z): what the faded house shows inside it (see the end). */
  const rooms: [number, number, number, number, number][] = [];
  for (const b of L.HOUSE_BLOCKS) {
    const k = LOOK[b.key];
    const w = b.x1 - b.x0, d = b.z1 - b.z0, cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2;
    const top = gy + k.wall;
    house.add(box(w, k.wall, d, plaster, cx, gy + k.wall / 2, cz));
    rooms.push([w, k.wall, d, cx, cz]);
    // stone footing, a little proud of the walls (the lounge's leaves the doorway clear)
    if (b.key === "lounge") {
      house.add(box(w, 0.7, d + 0.15, stone, cx, gy + 0.3, cz - 0.075));
      const l = D.x - 1.05 - b.x0, r = b.x1 - (D.x + 1.05);
      house.add(box(l, 0.7, 0.3, stone, b.x0 + l / 2, gy + 0.3, b.z1));
      house.add(box(r, 0.7, 0.3, stone, b.x1 - r / 2, gy + 0.3, b.z1));
    } else house.add(box(w + 0.3, 0.7, d + 0.3, stone, cx, gy + 0.3, cz));

    // the roof: two slabs from the ridge down past the walls, a cap on the ridge, a board along each eave
    const alongX = k.ridge === "x";
    const span = (alongX ? d : w) / 2 + k.over; // ridge to eave edge, level
    const len = (alongX ? w : d) + 2 * k.overEnd; // along the ridge
    const eave = top - (k.rise * k.over) / span; // so the roof passes over the walls' top edge
    const slope = Math.hypot(span, k.rise), pitch = Math.atan2(k.rise, span);
    if (b.key === "lounge") {
      house.add(...valley(b, k, eave, span, pitch, T, roofMat, roofDark));
      continue;
    }
    for (const side of [-1, 1]) {
      const slab = new THREE.Mesh(alongX ? new THREE.BoxGeometry(len, T, slope) : new THREE.BoxGeometry(slope, T, len), roofMat);
      const off = side * (span / 2);
      slab.position.set(alongX ? cx : cx + off, eave + k.rise / 2 + T / 2, alongX ? cz + off : cz);
      if (alongX) slab.rotation.x = side * pitch;
      else slab.rotation.z = -side * pitch;
      slab.castShadow = true;
      slab.receiveShadow = true;
      house.add(slab);
      // fascia board along the eave
      house.add(alongX ? box(len, 0.16, 0.12, roofDark, cx, eave + 0.02, cz + side * span) : box(0.12, 0.16, len, roofDark, cx + side * span, eave + 0.02, cz));
    }
    house.add(alongX ? box(len + 0.04, 0.2, 0.36, roofDark, cx, eave + k.rise + T, cz) : box(0.36, 0.2, len + 0.04, roofDark, cx, eave + k.rise + T, cz));
    // gables: plaster triangles in the end walls, from the walls' top up under the ridge
    const apex = eave + k.rise;
    for (const end of [-1, 1]) {
      if (alongX) {
        const x = cx + (end * w) / 2;
        house.add(triangle([x, top, cz - d / 2], [x, top, cz + d / 2], [x, apex, cz], gableMat));
        house.add(box(0.14, 0.1, 0.1, roofDark, x + end * k.overEnd, apex + T, cz)); // the ridge's end, capped
      } else {
        const z = cz + (end * d) / 2;
        house.add(triangle([cx - w / 2, top, z], [cx + w / 2, top, z], [cx, apex, z], gableMat));
      }
    }
    // barge boards up the gable ends
    for (const end of [-1, 1])
      for (const side of [-1, 1]) {
        const bb = new THREE.Mesh(new THREE.BoxGeometry(alongX ? 0.12 : slope + 0.04, 0.2, alongX ? slope + 0.04 : 0.12), roofDark);
        const e = end * (len / 2);
        bb.position.set(alongX ? cx + e : cx + side * (span / 2), eave + k.rise / 2 + T / 2 + 0.03, alongX ? cz + side * (span / 2) : cz + e);
        if (alongX) bb.rotation.x = side * pitch;
        else bb.rotation.z = -side * pitch;
        bb.castShadow = true;
        house.add(bb);
      }
    // a louvred vent in each wing's front gable
    if (!alongX) house.add(box(0.62, 0.42, 0.12, trim, cx, top + (apex - top) * 0.38, b.z1 + 0.03));
  }

  /*
    The lounge's roof, between the wings'. Its ridge runs on into each wing's
    roof and stops just short of that roof's own ridge, where it is out of
    sight under it; its eaves stop where the wing's eaves are. So each slope is
    a trapezoid whose slanted ends are the valleys, and nothing of it shows
    under the wings' eaves or through their roofs.
  */
  function valley(b: L.HouseBlock, k: BlockLook, eave: number, span: number, pitch: number, T: number, roofMat: THREE.Material, roofDark: THREE.Material): THREE.Object3D[] {
    const out: THREE.Object3D[] = [];
    const cz = (b.z0 + b.z1) / 2, sin = Math.sin(pitch), cos = Math.cos(pitch);
    const wingL = L.GAME_WING, wingR = L.MUSIC_WING;
    const ridgeL = (wingL.x0 + wingL.x1) / 2 + 0.2, ridgeR = (wingR.x0 + wingR.x1) / 2 - 0.2; // (0.2 short of the wings' ridges)
    const eaveL = b.x0 + LOOK.game.over - 0.02, eaveR = b.x1 - LOOK.music.over + 0.02;
    // the top face of the plain box slab, at the ridge and at the eave (see the box slabs above)
    const yRidge = eave + k.rise + T / 2 + (T / 2) * cos, yEave = eave + T / 2 + (T / 2) * cos;
    const dRidge = (T / 2) * sin, dEave = span + (T / 2) * sin;
    for (const side of [-1, 1]) {
      const zr = cz + side * dRidge, ze = cz + side * dEave;
      const n = new THREE.Vector3(0, cos, side * sin);
      const pts = [new THREE.Vector3(ridgeL, yRidge, zr), new THREE.Vector3(ridgeR, yRidge, zr), new THREE.Vector3(eaveR, yEave, ze), new THREE.Vector3(eaveL, yEave, ze)];
      if (side > 0) pts.reverse(); // (counter-clockwise seen from above)
      out.push(slab4(pts, n, T / cos, roofMat));
      // fascia board along the eave, between the wings' eaves
      out.push(box(eaveR - eaveL, 0.16, 0.12, roofDark, (eaveL + eaveR) / 2, eave + 0.02, cz + side * span));
    }
    out.push(box(ridgeR - ridgeL, 0.2, 0.36, roofDark, (ridgeL + ridgeR) / 2, eave + k.rise + T, cz));
    return out;
  }

  // chimney on the game room's roof
  {
    const b = L.GAME_WING, k = LOOK.game, cx = (b.x0 + b.x1) / 2 - 1.0, cz = b.z0 + 1.1;
    const span = (b.x1 - b.x0) / 2 + k.over, eave = gy + k.wall - (k.rise * k.over) / span;
    const roofY = eave + k.rise * (1 - Math.abs(cx - (b.x0 + b.x1) / 2) / span);
    // a brick stack with a pale stone cap and the flue dark in it, so it reads as a chimney from above too
    house.add(box(0.8, 2.0, 0.8, lam(0xd08a74, {}, ART.brick), cx, roofY + 0.55, cz));
    house.add(box(1.0, 0.2, 1.0, lam(0xffffff, {}, ART.stone), cx, roofY + 1.6, cz));
    house.add(box(0.46, 0.04, 0.46, lam(0x3a3a50), cx, roofY + 1.7, cz));
  }

  // door: frame, leaf, knob, step, a little awning and a lantern
  const dz = D.z + 0.02;
  house.add(box(2.0, 3.0, 0.22, trim, D.x, gy + 1.5, dz));
  house.add(box(1.55, 2.62, 0.2, leafMat, D.x, gy + 1.36, dz + 0.06));
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), brass);
  knob.position.set(D.x + 0.5, gy + 1.3, dz + 0.2);
  house.add(knob);
  house.add(box(2.8, 0.22, 1.3, stone, D.x, gy + 0.06, dz + 0.6));
  const awn = box(2.7, 0.14, 1.2, roofMat, D.x, gy + 3.25, dz + 0.5);
  awn.rotation.x = 0.32;
  house.add(awn);
  const lant = lantern(glowMat(0xffb04a, RECT.lanternDay, RECT.lanternNight), lam(IRON));
  // (hung out past the awning's edge: seen from above, in the flat view, the awning hid half of it)
  lant.scale.setScalar(0.86);
  lant.position.set(D.x + 1.75, gy + 2.45, dz + 0.3);
  house.add(lant);
  lanterns.push(lant.position.clone());
  house.add(box(0.08, 0.08, 0.3, lam(IRON), D.x + 1.75, gy + 2.9, dz + 0.16)); // its bracket
  // (its light: a pool on the step and the path, held low and out from the wall so the wall shows no rings)
  lamp(D.x + 1.4, gy + 0.35, dz + 2.1, 3, 2.1);

  // windows: framed panes that light up after dark; the ones facing the front have flower boxes
  const win = (x: number, z: number, face: Face, flowers: boolean): void => {
    const g = new THREE.Group();
    g.add(box(1.7, 1.75, 0.16, trim, 0, 0, 0));
    g.add(box(1.4, 1.45, 0.12, paneMat, 0, 0, 0.06));
    g.add(box(0.08, 1.45, 0.14, trim, 0, 0, 0.08));
    g.add(box(1.4, 0.08, 0.14, trim, 0, 0, 0.08));
    g.add(box(1.82, 0.1, 0.22, trim, 0, -0.9, 0.1)); // sill
    if (flowers) {
      g.add(box(1.8, 0.3, 0.42, trim, 0, -1.02, 0.24));
      for (let i = -2; i <= 2; i++) {
        const f = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), lam([PAL.red, PAL.yellow, PAL.white, PAL.purple, PAL.red][i + 2]));
        f.position.set(i * 0.33, -0.78, 0.26);
        f.castShadow = true;
        g.add(f);
      }
    }
    g.position.set(x, gy + 2.3, z);
    g.rotation.y = FACE_YAW[face];
    house.add(g);
  };
  const G = L.GAME_WING, M = L.MUSIC_WING, Y = L.GYM;
  const gx = (G.x0 + G.x1) / 2, mx = (M.x0 + M.x1) / 2;
  win(gx, G.z1, "s", true);
  win(mx, M.z1, "s", true);
  win(G.x0, (G.z0 + G.z1) / 2 - 0.2, "w", false);
  win(M.x1, (M.z0 + M.z1) / 2 - 0.2, "e", false);
  win((G.x0 + Y.x0) / 2, G.z0, "n", false);
  win((M.x0 + M.x1) / 2 + 0.3, M.z0, "n", false);
  win(Y.x0, (Y.z0 + Y.z1) / 2, "w", false);
  win(Y.x1, (Y.z0 + Y.z1) / 2, "e", false);
  win(Y.x0 + (Y.x1 - Y.x0) * 0.27, Y.z0, "n", false);
  win(Y.x0 + (Y.x1 - Y.x0) * 0.73, Y.z0, "n", false);
  // (the warm light the front windows throw at night: the pane's own shape, slanted out across the ground
  // in front, drawn by the stepped light (cel.ts celWin); index.ts turns it up as the lamps come on)
  CEL.uCelWins.value[0].set(gx, gy + 2.3, G.z1, 0);
  CEL.uCelWins.value[1].set(mx, gy + 2.3, M.z1, 0);
  // the house's see-through twins (index.ts shows them while it fades): each part drawn again, in place
  fadeable(house, shared.uFadeHouse);
  /*
    Seen through, the house is still a house: under its faded roof and walls are its rooms, the inside of
    each block's walls and its floor, in the shade the roof throws, drawn solid where the faded house
    stands (only while it fades, and never over a figure). What stands beyond the house (the planters, the
    mailbox, the path, the woodpile against a far wall) no longer shows through the roof as a jumble.
  */
  const inside = celLambert(0xffffff, { art: ART.brick }, { side: THREE.BackSide });
  inside.stencilWrite = true;
  inside.stencilWriteMask = 0;
  inside.stencilFunc = THREE.NotEqualStencilFunc;
  inside.stencilRef = FIGURE_STENCIL;
  const backdrop: THREE.Mesh[] = [];
  for (const [w, h, d, x, z] of rooms) {
    // (a hair above the ground, so it never shows through; on the walls' own planes, as the faded walls draw
    // nothing there and the far ones' twins only their outer faces: a hair inside, the ground showed through in
    // a line where two blocks meet)
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h - 0.03, d), inside);
    m.position.set(x, gy + 0.03 + (h - 0.03) / 2, z);
    m.renderOrder = FADE_ORDER - 5;
    m.receiveShadow = true;
    m.visible = false;
    m.userData.warm = true;
    m.userData.backdrop = true;
    m.raycast = () => {};
    house.add(m);
    backdrop.push(m);
  }
  house.userData.backdrop = backdrop;
  return house;
}

export interface Landmarks {
  group: THREE.Group;
  /** Materials that glow after dark (windows, lanterns); intensity is set per frame. */
  glows: THREE.MeshLambertMaterial[];
  /** Warm lamps that switch on at night. */
  lamps: THREE.PointLight[];
  telescope: THREE.Group;
  sundial: THREE.Group;
  /** Where the lanterns hang (the door's, the dock's). */
  lanterns: THREE.Vector3[];
}

export function buildLandmarks(): Landmarks {
  const group = new THREE.Group();
  group.name = "landmarks";
  const glows: THREE.MeshLambertMaterial[] = [];
  const lamps: THREE.PointLight[] = [];
  const lanterns: THREE.Vector3[] = [];
  const glowMat = (color: number, day?: readonly [number, number, number, number], night?: readonly [number, number, number, number]): THREE.MeshLambertMaterial => {
    // (a lantern: a brass box by day, its glass glowing after dark)
    const m = day && night ? cel(new THREE.MeshLambertMaterial({ map: atlasTile(day), emissive: color, emissiveMap: atlasTile(night), emissiveIntensity: 0 })) : lam(0xe8d8b0, { emissive: color, emissiveIntensity: 0 }, ART.brass);
    // (a pane does not glow by day; a lantern's glass shows a little warmth)
    m.userData.day = day ? 0 : 0.15;
    m.userData.night = day ? 1.3 : 2.6;
    glows.push(m);
    return m;
  };
  const lamp = (x: number, y: number, z: number, intensity: number, dist: number): void => {
    // (falling off as light does, so its rings are close together: a pool, not a flood)
    const l = new THREE.PointLight(0xffb866, 0, dist, 2);
    l.position.set(x, y, z);
    l.userData.base = intensity;
    lamps.push(l);
    group.add(l);
  };

  // ---- the house ----
  group.add(buildHouse(glowMat, lamp, lanterns));

  // ---- dock ----
  {
    const D = L.DOCK, woodD = lam(0xb89880, {}, ART.boards);
    // deck boards across the dock, each one drawn board (nails at the ends, a lit edge, the gap), in three weathered shades
    const deck = [0xffffff, 0xf0e4d8, 0xe6dccc].map((c) => cel(new THREE.MeshLambertMaterial({ color: c, map: atlasTile(RECT.deck) })));
    const dock = new THREE.Group();
    const len = D.z1 - D.z0, w = D.x1 - D.x0, cx = (D.x0 + D.x1) / 2;
    const planks = Math.round(len / 0.5);
    for (let i = 0; i < planks; i++) {
      const p = box(w + 0.1, 0.12, 0.44, deck[(i * 7) % 3], cx, D.y - 0.06, D.z0 + (i + 0.5) * (len / planks));
      p.rotation.y = ((i * 7919) % 13) * 0.004 - 0.024; // slightly uneven boards
      dock.add(p);
    }
    for (const z of [D.z0 + 0.3, D.z0 + len * 0.36, D.z0 + len * 0.7, D.z1 - 0.2]) {
      for (const x of [D.x0 - 0.02, D.x1 + 0.02]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 2.4, 8), woodD);
        post.position.set(x, D.y - 0.75, z);
        post.castShadow = true;
        dock.add(post);
      }
    }
    // lantern post at the far end (its own wood: it fades on its own when it hides the player, fadeable)
    const px = D.x0 + 0.05, pz = D.z1 - 0.25;
    const post = new THREE.Group();
    post.name = "dockLamp";
    const woodP = lam(0xb89880, {}, ART.boards);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 2.5, 8), woodP);
    pole.position.set(px, D.y + 1.25, pz);
    pole.castShadow = true;
    post.add(pole);
    post.add(box(0.7, 0.08, 0.1, woodP, px - 0.28, D.y + 2.45, pz));
    // (the arm reaches out over the water, clear of whoever is fishing)
    const lant = lantern(glowMat(0xffb04a, RECT.lanternDay, RECT.lanternNight), lam(IRON));
    lant.scale.setScalar(0.78);
    lant.position.set(px - 0.58, D.y + 2.12, pz);
    post.add(lant);
    post.add(box(0.03, 0.08, 0.03, lam(IRON), px - 0.58, D.y + 2.45, pz)); // its hook
    dock.add(fadeable(post));
    lanterns.push(lant.position.clone());
    lamp(px - 0.58, D.y + 2.0, pz, 12, 7);
    group.add(dock);
  }

  // ---- telescope on the hill ----
  const telescope = new THREE.Group();
  {
    const dark = lam(0x5a5048, {}, ART.boards);
    const gy = L.heightAt(L.TELESCOPE.x, L.TELESCOPE.z);
    for (let i = 0; i < 3; i++) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, 1.7, 6), dark);
      const a = (i / 3) * Math.PI * 2 + 0.5;
      leg.position.set(Math.cos(a) * 0.34, 0.8, Math.sin(a) * 0.34);
      leg.rotation.z = Math.cos(a) * 0.36;
      leg.rotation.x = -Math.sin(a) * 0.36;
      leg.castShadow = true;
      telescope.add(leg);
    }
    const head = new THREE.Group();
    // a brass tube in its own picture (leather collars, dark bands with lit bevels), an eyepiece, and
    // the lens in a dark rim at the far end
    const tube = new THREE.Mesh(turned([[0.17, 0], [0.17, 0.3], [0.15, 0.9], [0.13, 1.7]], 14).translate(0, -0.85, 0), pic(RECT.scope));
    tube.rotation.z = Math.PI / 2;
    const eye = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.36, 10), dark);
    eye.rotation.z = Math.PI / 2;
    eye.position.x = -1.0;
    const rimMat = lam(0x4a3a2c);
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.1, 14), [rimMat, rimMat, pic(RECT.lens)]);
    rim.rotation.z = Math.PI / 2;
    rim.position.x = 0.89;
    head.add(shaded(tube), eye, rim);
    head.position.y = 1.62;
    head.rotation.set(0, 0.7, 0.52); // pointed up at the sky
    telescope.add(head);
    telescope.position.set(L.TELESCOPE.x, gy, L.TELESCOPE.z);
    group.add(fadeable(telescope));
  }

  // ---- sundial ----
  const sundial = new THREE.Group();
  {
    const gy = L.heightAt(L.SUNDIAL.x, L.SUNDIAL.z);
    // a turned stone pedestal (plinth, column, capital, carved rings), a brass dial plate with its
    // hour marks, and a thin brass gnomon standing on it
    const base = new THREE.Mesh(
      turned([[0.44, 0], [0.44, 0.12], [0.3, 0.13], [0.24, 0.19], [0.21, 0.24], [0.21, 0.62], [0.26, 0.67], [0.32, 0.72], [0.34, 0.8], [0, 0.8]], 16),
      pic(RECT.pedestal),
    );
    const brass = lam(0xffffff, {}, ART.brass);
    const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.08, 24), [brass, pic(RECT.dial), brass]);
    plate.position.y = 0.84;
    const wedge = new THREE.Shape([new THREE.Vector2(-0.3, 0), new THREE.Vector2(0.3, 0), new THREE.Vector2(-0.3, 0.3)]);
    const gnomon = new THREE.Mesh(new THREE.ExtrudeGeometry(wedge, { depth: 0.04, bevelEnabled: false }).translate(0, 0, -0.02), lam(PAL.brass));
    gnomon.position.y = 0.88;
    sundial.add(base, plate, gnomon);
    sundial.position.set(L.SUNDIAL.x, gy, L.SUNDIAL.z);
    group.add(fadeable(shaded(sundial)));
  }

  // ---- mailbox ----
  {
    const gy = L.heightAt(L.MAILBOX.x, L.MAILBOX.z);
    const g = new THREE.Group();
    const wood = lam(0x8a7068, {}, ART.boards);
    g.add(box(0.14, 1.24, 0.14, wood, 0, 0.62, 0));
    g.add(box(0.34, 0.06, 0.62, wood, 0, 1.21, 0)); // the plank it sits on
    // painted steel: an arch with its door at the front (seam, lit panel, latch), rivets, lit along its crown
    const steel = pic(RECT.mailSide);
    const body = new THREE.Mesh(archBox(0.5, 0.28, 0.8), [steel, pic(RECT.mailFront), lam(0x5f84a3)]);
    body.position.y = 1.24;
    g.add(body);
    // the flag, up: a red plate on a dark stem at the side
    const stem = box(0.04, 0.42, 0.05, lam(0x3a3a50), -0.28, 1.56, -0.18);
    const flag = box(0.04, 0.16, 0.24, lam(PAL.red), -0.28, 1.7, -0.05);
    g.add(stem, flag);
    g.position.set(L.MAILBOX.x, gy, L.MAILBOX.z);
    // its long side (and the flag) to the default camera, the door a little round toward it and out to the
    // path (end on, door first, it was an arch of blue, a blob; on the map a big leaning capsule)
    g.rotation.y = Math.PI / 2 - 0.35;
    g.name = "mailbox";
    group.add(fadeable(shaded(g)));
  }

  return { group, glows, lamps, telescope, sundial, lanterns };
}

/** The fire's wood: four logs leaning in to a point, as a drawn campfire has it (not a cross lying flat). */
async function campfire(x: number, z: number): Promise<THREE.Group> {
  const g = new THREE.Group();
  g.name = "campfireLogs";
  const tilt = 1.0, s = 1.45, len = 0.7 * s, R = len * Math.cos(tilt);
  const logs = await Promise.all([0, 1, 2, 3].map(() => modelGroup("log", s)));
  logs.forEach((lg, i) => {
    const pivot = new THREE.Group();
    pivot.rotation.y = i * (Math.PI / 2) + 0.45;
    lg.rotation.x = tilt;
    lg.position.set(0, (len * Math.sin(tilt)) / 2, R / 2);
    pivot.add(lg);
    g.add(pivot);
  });
  g.position.set(x, L.groundAt(x, z) + 0.02, z);
  return g;
}

/**
 * The Nature Kit's fence sections, as the garden's fence uses them: the size a section is drawn at (its
 * length, before it is stretched to fit a run), how far in from a section's end the middle of its end post
 * is, and how far its rails lie from the model's middle (all but the first as shares of a section).
 */
const FENCE_LEN = 2.6, POST = 0.035, RAIL_Z = 0.465;

/** One-off Kenney models around the landmarks (fire circle, tent, canoe, fences...). */
export async function buildDressing(): Promise<THREE.Group> {
  const g = new THREE.Group();
  g.name = "dressing";
  const F = L.FIRE, D = L.DOOR;
  const fence: Placement[] = [];
  L.FENCE.forEach((f, i) => {
    // the garden's fence, a run at a time: whole sections stretched to fit, the end posts on the run's ends
    // (so two runs share each corner post), each section tilted to stand on the ground at both its posts
    const len = Math.hypot(f.bx - f.ax, f.bz - f.az), dx = (f.bx - f.ax) / len, dz = (f.bz - f.az) / len;
    const n = Math.max(1, Math.round(len / FENCE_LEN));
    // (the model's posts are 0.07 of a section wide at its ends: the run is drawn that much past its corners)
    const e = (POST * len) / (n - 2 * POST), sec = (len + 2 * e) / n, rot = Math.atan2(-dz, dx);
    for (let k = 0; k < n; k++) {
      const t0 = -e + k * sec, at = (t: number): number => L.groundAt(f.ax + dx * t, f.az + dz * t);
      const h0 = at(t0 + sec * POST), h1 = at(t0 + sec * (1 - POST)), mid = t0 + sec / 2;
      // (the rails lie along the model's edge, RAIL_Z of a section in from its middle: its middle goes that far
      // the other way; one run of two at each corner sits a hair lower, so the shared post's faces never meet)
      const x = f.ax + dx * mid + Math.sin(rot) * RAIL_Z * FENCE_LEN, z = f.az + dz * mid + Math.cos(rot) * RAIL_Z * FENCE_LEN;
      const y = (h0 + h1) / 2 - L.groundAt(x, z) - (i % 2) * 0.02;
      fence.push({ x, z, y, rot, scale: FENCE_LEN, stretch: [sec / FENCE_LEN, 1, 1], tilt: Math.atan2(h1 - h0, sec * (1 - 2 * POST)) });
    }
  });
  const stones: Placement[] = [];
  for (let i = 0; i < 5; i++) stones.push({ x: D.x + Math.sin(i * 1.7) * 0.35, z: D.z + 2.1 + i * 1.15, rot: i * 1.3, scale: 1.25, y: 0.02 });
  const corn: Placement[] = [], pumpkins: Placement[] = [];
  for (const g of L.GARDEN) (g.crop === "corn" ? corn : pumpkins).push({ x: g.x, z: g.z, scale: g.scale, rot: g.rot });
  const parts = await Promise.all([
    instances("campfire_stones", [{ x: F.x, z: F.z, scale: 3.1 }]),
    campfire(F.x, F.z),
    instances("log", [
      { x: F.x - 2.1, z: F.z + 0.6, rot: 0.3, scale: 2.3 },
      { x: F.x + 1.7, z: F.z + 1.5, rot: -0.9, scale: 2.3 },
      { x: F.x + 0.4, z: F.z - 2.2, rot: 1.5, scale: 2.3 },
    ], { hole: true }),
    instances("tent_detailedOpen", [{ x: L.TENT.x, z: L.TENT.z, rot: L.TENT.rot, scale: 4.0 }], { hole: true }),
    instances("log_stack", [{ x: L.TENT.x + 2.6, z: L.TENT.z - 1.6, rot: 0.4, scale: 2.2 }, { x: L.WOODPILE.x, z: L.WOODPILE.z, rot: L.WOODPILE.rot, scale: 2.4 }], { hole: true }),
    instances("statue_obelisk", [{ x: L.SHRINE.x, z: L.SHRINE.z, scale: 3.3, rot: 0.4 }], { hole: true }),
    instances("statue_ring", [{ x: L.SHRINE.x - 1.5, z: L.SHRINE.z - 1.1, scale: 2.2, rot: 1.0 }], { hole: true }),
    signposts([{ x: 29.4, z: 22.6, scale: 3.0, rot: -0.3 }, { x: 26.4, z: 40.2, scale: 2.6, rot: 0.35 }]),
    instances("fence_simple", fence, { hole: true }),
    instances("path_stoneCircle", stones, { shadow: false }),
    instances("crops_cornStageC", corn, { sway: 0.08, hole: true }),
    instances("crop_pumpkin", pumpkins),
    instances("pot_large", L.DOOR_POTS.map((p) => ({ x: p.x, z: p.z, scale: 1.7 }))),
    instances("plant_flatTall", L.DOOR_POTS.map((p) => ({ x: p.x, z: p.z, scale: 2.4, y: 0.3 })), { sway: 0.1 }),
  ]);
  parts.forEach((p) => g.add(p));
  return g;
}

/** What stands out on the lake: the islets' palms and ruins, rocks in the water, the wreck. */
export async function buildLake(): Promise<THREE.Group> {
  const g = new THREE.Group();
  g.name = "lake";
  const byModel = new Map<string, Placement[]>();
  const signs: Placement[] = [];
  for (const p of L.ISLET_PROPS) {
    if (p.kit) continue;
    if (p.model === "sign") {
      signs.push({ x: p.x, z: p.z, rot: p.rot, scale: p.scale, y: p.y ?? -0.04 });
      continue;
    }
    const list = byModel.get(p.model) ?? [];
    list.push({ x: p.x, z: p.z, rot: p.rot, scale: p.scale, y: p.y ?? -0.04 });
    byModel.set(p.model, list);
  }
  const jobs: Promise<THREE.Object3D>[] = [];
  byModel.forEach((places, model) => jobs.push(instances(model, places, { hole: model.startsWith("tree_") || model.startsWith("statue_") || model.startsWith("tent") })));
  if (signs.length) g.add(signposts(signs));
  for (const p of L.ISLET_PROPS) {
    if (!p.kit) continue;
    jobs.push(
      kitModel(p.kit, p.model, p.scale).then((m) => {
        m.position.set(p.x, L.heightAt(p.x, p.z) + (p.y ?? -0.03), p.z);
        m.rotation.y = p.rot;
        return m;
      }),
    );
  }
  // rocks standing in the water: a tall one with smaller ones leaning on it
  const tall: Placement[] = [], tall2: Placement[] = [], low: Placement[] = [];
  L.LAKE_ROCKS.forEach((r, i) => {
    tall.push({ x: r.x, z: r.z, rot: i * 2.1, scale: r.r * 2.5, y: -0.5 });
    tall2.push({ x: r.x + r.r * 0.55, z: r.z + r.r * 0.3, rot: i * 1.3 + 1, scale: r.r * 1.7, y: -0.45 });
    low.push({ x: r.x - r.r * 0.5, z: r.z + r.r * 0.45, rot: i * 0.9, scale: r.r * 1.5, y: -0.25 }, { x: r.x - r.r * 0.1, z: r.z - r.r * 0.6, rot: i * 1.9 + 2, scale: r.r * 1.2, y: -0.22 });
  });
  jobs.push(instances("rock_tallB", tall, { float: true }), instances("rock_tallG", tall2, { float: true }), instances("rock_largeC", low, { float: true }));
  jobs.push(
    kitModel("pirate", "ship-wreck", L.WRECK.scale).then((m) => {
      // run aground and half under: down by the stern, heeled over
      m.position.set(L.WRECK.x, -1.25, L.WRECK.z);
      m.rotation.set(0.07, L.WRECK.rot, 0.2, "YXZ");
      return m;
    }),
  );
  (await Promise.all(jobs)).forEach((o) => g.add(o));
  return g;
}

/** Hazy islands on the horizon so the lake does not end at a hard line. */
export function buildFarHills(): THREE.Group {
  const g = new THREE.Group();
  const R = L.rng(31);
  const mat = new THREE.MeshBasicMaterial({ color: 0x6f8fa8, fog: true });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uFogColor = shared.uFogColor;
    sh.uniforms.uLight = shared.uLight;
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform vec3 uFogColor;\nuniform float uLight;")
      .replace("#include <dithering_fragment>", "#include <dithering_fragment>\ngl_FragColor.rgb = mix(gl_FragColor.rgb * (0.25 + uLight * 0.75), uFogColor, 0.62);");
  };
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + R() * 0.4, d = 105 + R() * 45;
    const w = 26 + R() * 34, h = 5 + R() * 9;
    const m = new THREE.Mesh(new THREE.ConeGeometry(w, h, 7 + Math.floor(R() * 4), 1), mat);
    m.scale.z = 0.45 + R() * 0.3;
    m.rotation.y = R() * 3;
    m.position.set(L.CENTER.x + Math.cos(a) * d, h / 2 - 0.4, L.CENTER.z + Math.sin(a) * d);
    g.add(m);
  }
  g.name = "far";
  return g;
}
