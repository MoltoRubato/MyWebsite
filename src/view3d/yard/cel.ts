/* ============================================================
   VIEW3D / YARD / CEL — the island's surfaces lit the way pixel
   art is shaded: in a few flat tones, not a smooth gradient.

   Every island material is a MeshLambertMaterial with this hook.
   The scene's lights (sun or moon, sky, lamps, the campfire) are
   summed as usual, then the amount of light is cut into steps:
   shadow, shade, base and highlight, each a fixed tint of the
   art's own colour (LimeZu's: shadows go cool and blue-green,
   highlights warm). The colour of the light is kept, so dusk is
   still orange and night blue, but toned down and every colour
   held under the room art's saturation. Lamps and the campfire
   are summed on their own and laid on as two or three bands of
   their own warm colour (measured against daylight, so a lamp
   pool never outshines noon), with ragged, dithered edges held to
   the world's texels, the way a pixel artist paints a pool of
   lamplight. The front windows throw their own patch: the pane's
   shape, cross and all, slanted out across the ground. The art itself comes from a small atlas of
   pixel tiles laid on in world space, 16 texels to the tile,
   picked per material.

   Fog is stepped too, in dithered bands.
   ============================================================ */
import * as THREE from "three";
import { TEXELS } from "./pixel";

/** Light on a sunlit patch of level ground at noon: what lamplight is measured against. */
export const CEL_DAY = 1.15;
/** The most saturated a colour on the island may be (the room art's palette tops out about here). */
const SAT_CAP = 0.6;
/** How far night spreads the steps apart (as a power of their tints, times the night lift). */
const NIGHT_SPREAD = 3.5;

/** Shared uniforms: set once a frame by the island (index.ts). */
export const CEL = {
  /** Light on a sunlit patch of level ground (white paint, luminance): the "base" step. */
  uCelRef: { value: 1 },
  /** Tints of the steps, as multipliers of the art colour (linear). */
  uCelShadow: { value: new THREE.Vector3() },
  uCelShade: { value: new THREE.Vector3() },
  uCelHigh: { value: new THREE.Vector3() },
  /** How far night lifts the shadows (so it stays readable). */
  uCelFloor: { value: 0 },
  uAtlas: { value: null as THREE.Texture | null },
  /** The lit front windows: each one's middle (x, y, z: the wall's face) and how lit it is (w, 0 by day). */
  uCelWins: { value: [new THREE.Vector4(), new THREE.Vector4()] },
};

/** Step tints from sRGB ratios (the LimeZu leaf ramp: 63a650 base, 74b453 light, 568d61 shade, 4e6e61 shadow). */
function ratio(v: THREE.Vector3, r: number, g: number, b: number): void {
  v.set(Math.pow(r, 2.2), Math.pow(g, 2.2), Math.pow(b, 2.2));
}
ratio(CEL.uCelShadow.value, 0.8, 0.77, 0.9);
ratio(CEL.uCelShade.value, 0.91, 0.89, 0.95);
ratio(CEL.uCelHigh.value, 1.1, 1.07, 1.0);

/** Where a material's art sits in the atlas (pixels, top-left origin) and how it is laid on. */
export interface CelArt {
  /** Atlas rectangle: x, y, w, h in pixels. */
  tile: [number, number, number, number];
  /**
   * How the art is laid on: "box" by the face's main axis (walls, logs, rocks),
   * "roof" down the slope (rows along the eaves), "top" straight down; "along" as "box" but by the
   * thing's own sides (its turn about the vertical), for art with a grain (boards, canvas, planks).
   */
  map?: "box" | "roof" | "top" | "along" | "grainZ" | "grainX";
}

export interface CelOpts {
  art?: CelArt;
  /** The island's ground (terrain.ts sets its own chunk). */
  ground?: boolean;
  /** Grass blades: their own two tones, root and tip. */
  blades?: boolean;
}

const LUMA = "vec3( 0.2126, 0.7152, 0.0722 )";

const VERT_HEAD = /* glsl */ `
varying vec3 vCelPos;
varying vec3 vCelN;
varying vec2 vCelYaw;`;
const VERT_BODY = /* glsl */ `
{
  vec4 celW = vec4( transformed, 1.0 );
  vec3 celN = objectNormal;
  mat3 celM = mat3( modelMatrix );
  #ifdef USE_INSTANCING
    celW = instanceMatrix * celW;
    celN = mat3( instanceMatrix ) * celN;
    celM = celM * mat3( instanceMatrix );
  #endif
  celW = modelMatrix * celW;
  vCelPos = celW.xyz;
  vCelN = normalize( mat3( modelMatrix ) * celN );
  // which way the thing is turned (about the vertical): its art is laid along its own sides
  vec2 celX = celM[ 0 ].xz;
  vCelYaw = dot( celX, celX ) > 1e-6 ? normalize( celX ) : vec2( 1.0, 0.0 );
}`;

export const CEL_FRAG_HEAD = /* glsl */ `
varying vec3 vCelPos;
varying vec3 vCelN;
varying vec2 vCelYaw;
uniform float uCelRef, uCelFloor;
uniform vec3 uCelShadow, uCelShade, uCelHigh;
uniform sampler2D uAtlas;
uniform vec4 uCelTile;
float celBayer( vec2 c ) {
  ivec2 p = ivec2( mod( c, 4.0 ) );
  int i = p.x + p.y * 4;
  int m[ 16 ] = int[ 16 ]( 0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5 );
  return ( float( m[ i ] ) + 0.5 ) / 16.0;
}
float celHash( vec2 c ) {
  return fract( sin( dot( c, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
}
// a texel of an atlas tile: (u, v) in texels, v running down the picture
vec3 celArt( vec4 tile, vec2 uv ) {
  ivec2 p = ivec2( tile.xy + mod( floor( uv ), tile.zw ) );
  return texelFetch( uAtlas, p, 0 ).rgb;
}
// the step a share of the base light falls in, as a tint of the art colour
vec3 celStep( float l ) {
  if ( l < 0.52 ) return uCelShadow;
  if ( l < 0.84 ) return uCelShade;
  if ( l < 1.13 ) return vec3( 1.0 );
  return uCelHigh;
}
// lamplight (a share of noon's): the band it falls in, as a share of noon's light it adds. The bands'
// edges are ragged (clumps of a few texels pushed in or out), held to the world's texels, so a pool reads
// as painted light, not as rings drawn with a compass. (Not dithered too: single texels in and out made
// a checker of the band's edge, on the dock's planks round the lamp most of all.)
float celRing( float l, vec3 w ) {
  vec2 t = floor( w.xz * ${TEXELS.toFixed(1)} );
  float j = ( celHash( floor( t / 3.0 ) ) - 0.5 ) * 1.1;
  float k = l * exp2( j );
  return k > 0.9 ? 0.55 : k > 0.3 ? 0.36 : k > 0.09 ? 0.17 : 0.0;
}
// a front window's light on what lies out in front of it: the pane (cross and all) slanted down and out
// across the ground, as from a lamp high in the room; 0 outside it, else the share of noon's light it adds
uniform vec4 uCelWins[ 2 ];
float celWin( vec4 win, vec3 p, vec3 n ) {
  if ( win.w < 0.01 || n.y < 0.5 || p.z < win.z + 0.3 ) return 0.0;
  // back along the light to the wall: up 1, in 0.75, across 0.3 for each step
  float s = ( p.z - win.z ) / 0.75;
  vec2 q = vec2( p.x - s * 0.3 - win.x, p.y + s - win.y );
  vec2 a = abs( q );
  float edge = min( 0.7 - a.x, 0.72 - a.y );
  float bar = min( a.x, a.y ) - 0.05;
  if ( edge < 0.0 || bar < 0.0 ) return 0.0;
  // a dimmer rim round each pane, the far edge widest (hard edged: dithered, the patch on the lawn was a
  // ragged blotch, its shape lost)
  return win.w * ( edge > ( q.y > 0.0 ? 0.2 : 0.12 ) && bar > 0.06 ? 0.5 : 0.28 );
}
// no colour past the room art's saturation (worked in a gamma of about 2, as the eye sees it)
vec3 celCap( vec3 c ) {
  vec3 s = sqrt( max( c, vec3( 0.0 ) ) );
  float mx = max( max( s.r, s.g ), s.b ), mn = min( min( s.r, s.g ), s.b );
  float sat = mx > 1e-4 ? ( mx - mn ) / mx : 0.0;
  if ( sat > ${SAT_CAP.toFixed(2)} ) s = mx - ( mx - s ) * ( ${SAT_CAP.toFixed(2)} / sat );
  return s * s;
}`;

function artChunk(art: CelArt): string {
  const T = TEXELS.toFixed(1);
  if (art.map === "top") return `diffuseColor.rgb *= celArt( uCelTile, vCelPos.xz * ${T} );`;
  if (art.map === "roof")
    return /* glsl */ `{
      vec3 n = normalize( vCelN );
      vec2 down = length( n.xz ) > 0.05 ? normalize( n.xz ) : vec2( 0.0, 1.0 );
      // rows along the eaves, running down the slope (whichever way the slope faces)
      vec2 uv = vec2( dot( vCelPos.xz, vec2( -down.y, down.x ) ), dot( vCelPos.xz, down ) - vCelPos.y ) * ${T};
      diffuseColor.rgb *= celArt( uCelTile, uv );
    }`;
  // "along": as "box", but by the thing's own sides, not the world's (a tent or a log turned across the
  // world's axes had its canvas seams and bark run over it at a slant, and a turning canoe's planks slid)
  // "grainZ" / "grainX": the same, for a log lying along its own z (or x): its art's upright seams run
  // the log's length, over its top and down its sides
  if (art.map === "along" || art.map === "grainZ" || art.map === "grainX") {
    const uv =
      art.map === "along"
        ? "n.y >= n.x && n.y >= n.z ? p.xz : n.x >= n.z ? vec2( p.z, -p.y ) : vec2( p.x, -p.y )"
        : art.map === "grainZ"
          ? "n.z > n.x && n.z > n.y ? vec2( p.x, -p.y ) : n.y >= n.x ? p.xz : vec2( -p.y, p.z )"
          : "n.x > n.z && n.x > n.y ? vec2( p.z, -p.y ) : n.y >= n.z ? p.zx : vec2( -p.y, p.x )";
    return /* glsl */ `{
      vec2 cy = normalize( vCelYaw );
      vec3 p = vec3( cy.x * vCelPos.x + cy.y * vCelPos.z, vCelPos.y, cy.x * vCelPos.z - cy.y * vCelPos.x );
      vec3 n = normalize( vCelN );
      n = abs( vec3( cy.x * n.x + cy.y * n.z, n.y, cy.x * n.z - cy.y * n.x ) );
      vec2 uv = ${uv};
      diffuseColor.rgb *= celArt( uCelTile, uv * ${T} );
    }`;
  }
  return /* glsl */ `{
    vec3 n = abs( normalize( vCelN ) );
    vec2 uv = n.y >= n.x && n.y >= n.z ? vCelPos.xz : n.x >= n.z ? vec2( vCelPos.z, -vCelPos.y ) : vec2( vCelPos.x, -vCelPos.y );
    diffuseColor.rgb *= celArt( uCelTile, uv * ${T} );
  }`;
}

/** The lighting steps, after three's light loop (white paint): albedo back on, light cut into steps. */
const STEP_CHUNK = /* glsl */ `
{
  vec3 celE = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;
  float celY = max( dot( celE, ${LUMA} ), 1e-5 );
  // the light's colour, half of it: dusk stays warm and night cool without turning grey stone navy
  vec3 celHue = mix( vec3( 1.0 ), celE / celY, 0.55 );
  float celL = celY / uCelRef;
  vec3 celT = celStep( celL );
  // night: the steps spread further apart (by moonlight a crown's lit side, shade and shadow are only a
  // few levels apart otherwise, one dark mass), and the shadow step is lifted a little toward the
  // shade, so the dark side stays readable
  float celK = 1.0 + uCelFloor * ${NIGHT_SPREAD.toFixed(2)};
  celT = pow( celT, vec3( celK ) );
  celT = mix( celT, max( celT, pow( uCelShade, vec3( celK ) ) ), uCelFloor );
  vec3 celC = celAlbedo * celHue * uCelRef * celT;
  // lamps and the fire: bands of their own colour, as a share of noon's light, never past it
  float lampY = dot( celLamp.directDiffuse, ${LUMA} );
  float winL = max( celWin( uCelWins[ 0 ], vCelPos, normalize( vCelN ) ), celWin( uCelWins[ 1 ], vCelPos, normalize( vCelN ) ) );
  if ( lampY > 1e-4 || winL > 0.0 ) {
    vec3 lampHue = lampY > 1e-4 ? mix( vec3( 1.0 ), celLamp.directDiffuse / lampY, 0.7 ) : vec3( 1.0 );
    // (the light's own warm colour on what it falls on: on the art's colour as it is, a pool on the lawn
    // was only a brighter green)
    vec3 celLit = mix( celAlbedo, vec3( dot( celAlbedo, ${LUMA} ) ), 0.85 );
    celC += celLit * lampHue * ${CEL_DAY.toFixed(2)} * celRing( lampY / ${CEL_DAY.toFixed(2)}, vCelPos );
    celC += celLit * vec3( 1.0, 0.68, 0.36 ) * ${CEL_DAY.toFixed(2)} * winL;
    float top = dot( celAlbedo, ${LUMA} ) * ${(CEL_DAY * 1.05).toFixed(3)};
    float now = dot( celC, ${LUMA} );
    if ( now > top ) celC *= top / now;
  }
  reflectedLight.directDiffuse = celCap( celC );
  reflectedLight.indirectDiffuse = vec3( 0.0 );
}`;

/*
  Three's light loop, with the point lights (lamps, the campfire, the lantern)
  summed on their own (celLamp) instead of with the sun and sky.
*/
const LIGHTS_CHUNK = ((): string => {
  const src = THREE.ShaderChunk.lights_fragment_begin;
  const a = src.indexOf("#if ( NUM_POINT_LIGHTS > 0 ) && defined( RE_Direct )");
  const b = src.indexOf("#if ( NUM_SPOT_LIGHTS > 0 ) && defined( RE_Direct )");
  if (a < 0 || b < a) return "ReflectedLight celLamp = ReflectedLight( vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ) );\n" + src;
  const point = src.slice(a, b).replace("material, reflectedLight );", "material, celLamp );");
  return "ReflectedLight celLamp = ReflectedLight( vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ) );\n" + src.slice(0, a) + point + src.slice(b);
})();

/*
  Three's shadow lookup, with its five taps turned the same way everywhere. Three turns them by a
  noise of the screen pixel, and the picture scrolls in whole texels as you walk: a texel on a shadow's
  edge then fell lit one frame and shaded the next (the eaves, the porch, every crown's shadow
  crawled). The shadow box moves in whole shadow-map texels, so a fixed turn reads the same for the
  same spot of ground every frame.
*/
const SHADOW_PARS = THREE.ShaderChunk.shadowmap_pars_fragment.replace(/interleavedGradientNoise\( gl_FragCoord\.xy \)/g, "0.0");

/** Fog in four dithered steps (anchored to the world's texels, so the dither holds still). */
const FOG_CHUNK = /* glsl */ `
#ifdef USE_FOG
  float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
  fogFactor = floor( fogFactor * 4.0 + celBayer( floor( vCelPos.xz * ${TEXELS.toFixed(1)} ) ) ) / 4.0;
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif`;

/** Rewrite a Lambert shader for stepped light (and art, if given). */
export function celShader(sh: THREE.WebGLProgramParametersWithUniforms, opts: CelOpts = {}, groundChunk = ""): void {
  sh.uniforms.uCelRef = CEL.uCelRef;
  sh.uniforms.uCelFloor = CEL.uCelFloor;
  sh.uniforms.uAtlas = CEL.uAtlas;
  sh.uniforms.uCelWins = CEL.uCelWins;
  // (the material's own tile is a uniform of its own, so every material laid on the same way shares one
  // program; the step tints never change and are written in)
  const t = opts.art?.tile ?? [0, 0, 1, 1];
  sh.uniforms.uCelTile = { value: new THREE.Vector4(t[0], t[1], t[2], t[3]) };
  const v3 = (v: THREE.Vector3): string => `vec3( ${v.x.toFixed(5)}, ${v.y.toFixed(5)}, ${v.z.toFixed(5)} )`;
  const consts = `const vec3 uCelShadow = ${v3(CEL.uCelShadow.value)};\nconst vec3 uCelShade = ${v3(CEL.uCelShade.value)};\nconst vec3 uCelHigh = ${v3(CEL.uCelHigh.value)};\nuniform vec4 uCelTile;`;
  sh.vertexShader = sh.vertexShader
    .replace("#include <common>", "#include <common>" + VERT_HEAD)
    .replace("#include <project_vertex>", "#include <project_vertex>" + VERT_BODY);
  let art = "";
  if (opts.art) art = artChunk(opts.art);
  if (opts.ground) art = groundChunk;
  sh.fragmentShader = sh.fragmentShader
    .replace("#include <common>", "#include <common>" + CEL_FRAG_HEAD.replace("uniform vec3 uCelShadow, uCelShade, uCelHigh;", "").replace("uniform vec4 uCelTile;", consts))
    .replace("#include <color_fragment>", "#include <color_fragment>\n" + art)
    .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\nvec3 celAlbedo = diffuseColor.rgb;\ndiffuseColor.rgb = vec3( 1.0 );")
    .replace("#include <shadowmap_pars_fragment>", SHADOW_PARS)
    .replace("#include <lights_fragment_begin>", LIGHTS_CHUNK)
    .replace("#include <aomap_fragment>", "#include <aomap_fragment>" + STEP_CHUNK)
    .replace("#include <fog_fragment>", FOG_CHUNK);
}

/**
 * Chain a compile hook onto a material (after any it already has) and give
 * the program its own cache key.
 */
export function addHook(mat: THREE.Material, key: string, fn: (sh: THREE.WebGLProgramParametersWithUniforms) => void): void {
  const prev = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey();
  mat.onBeforeCompile = (sh, r) => {
    prev.call(mat, sh, r);
    fn(sh);
  };
  mat.customProgramCacheKey = () => prevKey + "|" + key;
}

/** Give a Lambert material the island's stepped light (and its art). */
export function cel<M extends THREE.Material>(mat: M, opts: CelOpts = {}): M {
  const key = "cel" + (opts.art ? ":" + (opts.art.map ?? "box") : "") + (opts.blades ? ":blades" : "");
  addHook(mat, key, (sh) => celShader(sh, opts));
  mat.userData.cel = true;
  return mat;
}

/** A Lambert material with stepped light, colour `color` and optional art. */
export function celLambert(color: THREE.ColorRepresentation, opts: CelOpts = {}, extra: THREE.MeshLambertMaterialParameters = {}): THREE.MeshLambertMaterial {
  return cel(new THREE.MeshLambertMaterial({ color, ...extra }), opts);
}

/** Load the island's pixel atlas once (nearest texels; rows from the top, as celArt reads them). */
let atlas: Promise<void> | null = null;
export function loadAtlas(url: string): Promise<void> {
  atlas ??= new THREE.TextureLoader().loadAsync(url).then((t) => {
    t.colorSpace = THREE.SRGBColorSpace;
    t.flipY = false;
    t.magFilter = t.minFilter = THREE.NearestFilter;
    t.generateMipmaps = false;
    t.needsUpdate = true;
    CEL.uAtlas.value = t;
  });
  return atlas;
}

/*
  The figures outside (actors.ts) are lit by summing the scene's lights on the
  CPU (lightAt). figureLight takes that sum and steps it as the island's
  materials step theirs, so a figure stands in the same tone as the ground
  round it: `light` is lightAt's result (irradiance / PI, white paint), `out`
  the multiplier for the figure's painted colours (1 = as painted). Light past
  the sun and sky's (a lamp, the fire, the lantern) is stepped as the ground's
  rings are, against noon's light, and never past it.
*/
const stepTint = new THREE.Vector3();
export function figureLight(light: THREE.Color, out: THREE.Color): THREE.Color {
  const y = Math.max(1e-5, light.r * 0.2126 + light.g * 0.7152 + light.b * 0.0722);
  const ref = CEL.uCelRef.value, l = y / ref;
  if (l < 0.52) stepTint.copy(CEL.uCelShadow.value);
  else if (l < 0.84) stepTint.copy(CEL.uCelShade.value);
  else if (l < 1.13) stepTint.set(1, 1, 1);
  else stepTint.copy(CEL.uCelHigh.value);
  const lift = CEL.uCelFloor.value, k = 1 + lift * NIGHT_SPREAD;
  const sh = { x: Math.pow(CEL.uCelShade.value.x, k), y: Math.pow(CEL.uCelShade.value.y, k), z: Math.pow(CEL.uCelShade.value.z, k) };
  stepTint.set(Math.pow(stepTint.x, k), Math.pow(stepTint.y, k), Math.pow(stepTint.z, k));
  stepTint.set(stepTint.x + (Math.max(stepTint.x, sh.x) - stepTint.x) * lift, stepTint.y + (Math.max(stepTint.y, sh.y) - stepTint.y) * lift, stepTint.z + (Math.max(stepTint.z, sh.z) - stepTint.z) * lift);
  const hue = (c: number): number => 1 + (c / y - 1) * 0.55;
  out.setRGB(hue(light.r) * ref * stepTint.x, hue(light.g) * ref * stepTint.y, hue(light.b) * ref * stepTint.z);
  // what is left over past the sun and sky: lamplight, in its rings
  const extra = (y - ref) / CEL_DAY;
  if (extra > 0.1) {
    const ring = extra > 0.85 ? 0.62 : extra > 0.32 ? 0.4 : 0.2;
    out.r += hue(light.r) * CEL_DAY * ring;
    out.g += hue(light.g) * CEL_DAY * ring;
    out.b += hue(light.b) * CEL_DAY * ring;
  }
  const top = CEL_DAY * 1.05, now = out.r * 0.2126 + out.g * 0.7152 + out.b * 0.0722;
  if (now > top) out.multiplyScalar(top / now);
  return out;
}
