/* ============================================================
   VIEW3D / CHARPIXEL — draws a 3D figure as its own sprite.

   The rooms are pixel art: one art pixel of the room covers a
   few screen pixels. A smooth model drawn at screen resolution
   looks like a toy pasted onto the picture, and a model shaded
   by a light looks like no artist's hand. So each figure is
   drawn small first, one texel per voxel (one voxel is one pixel
   of its sprite), wearing the sprite's own pixels, and that
   little picture is put on the screen with hard pixel edges:

   1. Tile: the rig's meshes, seen through the scene's own camera
      but framed on the figure, into a target of TW x TH texels.
      The figure shows one of its sprite's four idle views (facing
      the camera, right, away, left): the one that looks from
      nearest where the camera does, kept until the camera is well
      past half way to the next, so a figure seen from a diagonal
      never mixes two of them. The view is laid onto the figure
      along the camera's own line of sight, so every texel lands
      on one pixel of it and the figure shows that view pixel for
      pixel: the hair's highlights, the face, the clothes as
      drawn. The picture is drawn as tall as the sprite whatever
      the camera's height (the sprite's top row on the top of the
      head, its feet on the soles), the tile's grid is set on the
      sprite's grid, and off the middle of the picture the tile is
      sheared about the feet so the figure stands straight up the
      screen, as a sprite does. The head and body's small turns,
      nods and tilts (glancing about, breathing, the sway of a
      walk) move the mesh but not the pixels on it; the arms and
      legs carry theirs with them.
   2. Mask and resolve: the outline, as the sprite draws it: the
      outermost texels of the silhouette in the ink the sprite
      wraps round that part (the darker ink round hair and
      clothes, the lighter one round skin), a line in the lighter
      ink where one part passes in front of another, one-texel
      gaps (between an arm and the body) closed in ink. Where the
      sprite's outline lies one pixel past the model's edge (the
      front of a face seen side on) it is drawn there instead, so
      the pixels inside it (an eye) keep their place. The mask
      pass works out the gaps and those grown edges once a texel,
      so the resolve stays small (quick to compile). Outside, the
      whole picture, ink included, takes the light the figure
      stands in.
   3. Composite: a quad in the scene covering the tile's patch of
      screen. It samples the resolved tile with the rooms' "smooth
      pixel" filter and writes each pixel's depth, so furniture
      in front still hides the figure. In a pixel-art target (the
      island's low-res picture) a texel is exactly one pixel of
      it, on its grid. It fades in and out a whole texel at a
      time, on the same grid as the sprite it replaces.

   The tile is drawn from the scene's onBeforeRender, with
   whatever camera that render uses.
   ============================================================ */
import * as THREE from "three";
import { DITHER_GLSL, PART_ID, type CharRig, type DitherGrid, type RigModel } from "./charrig";
import { VIEW_N, VIEW_R, type CharModel } from "./charmodel";

/** The tile, in texels (voxels): room for arms thrown up, a swimmer laid out, a seated figure. */
export const TW = 48, TH = 56;
/** Height of the tile's middle above the soles, in voxels. */
export const MID_Y = 13;
/**
 * How far above level the room camera sees a figure: the rooms look down at 45
 * degrees and a figure there tips back 0.36 rad toward the lens (actors.ts).
 * The models were carved to their sprites from this height.
 */
export const VIEW_ELEVATION = Math.PI / 4 - 0.36;
/** A figure keeps the view it shows until the camera is this far (radians) past half way to the next one. */
const HOLD = 0.14;
/** The figure is drawn at most this far (radians) round from the view it shows (see draw). */
const SWING = 0.36;
/** Turns, nods and tilts of the head and body up to the first angle leave its pixels in place; from the second on, they carry them. */
const KEEP_TURN: [number, number] = [0.4, 0.7];
const KEEP_NOD: [number, number] = [0.3, 0.55];
/** Arms and legs are drawn flat across the line of sight while swung less than the first angle, solid past the second. */
const FLAT_TO: [number, number] = [0.95, 1.35];
/** How much taller or shorter than its mesh the picture may be drawn, to show every row of the sprite. */
const FIT_MIN = 0.8, FIT_MAX = 1.4;
/** The figure's depth is taken this many voxels toward the camera, so the floor at its feet never cuts a row of its soles. */
const DEPTH_LIFT = 1.5;
/**
 * How deep (voxels) a figure's picture reaches either side of its middle: body, swinging arms and the lift above,
 * and the head's round sides, which lean back from it. (At 6 a figure beside another sliced into its head along a
 * straight line where their depths crossed.)
 */
const DEEP = 12;
/** How far (voxels) a figure may be set back behind another: under its lift, so the floor never reaches its soles. */
const BACK_MAX = 1;
/**
 * A walk seen end on (the figure shows its front or back) is drawn with this share of its fore-and-aft stride. Seen
 * from the side the stride opens the legs as wide as the sprite's walk frames; seen from the front the same stride
 * runs along the line of sight and shows as one foot three or four rows lower than the other on a leg pressed to a
 * two-texel peg, where the sprite's walk toward the viewer moves a foot a row or two.
 */
const END_ON = 0.5;

// ---------- shaders ----------
const TILE_VERT = /* glsl */ `
attribute vec3 rest;
attribute float part;
uniform mat3 uKeep[ 8 ], uKeepRow[ 8 ];
uniform vec3 uRowOff[ 8 ];
uniform vec2 uSnap[ 8 ];
uniform vec3 uSight[ 8 ];
uniform float uFlat[ 8 ];
uniform mat3 uUnswing[ 8 ];
uniform vec3 uSlide[ 8 ];
uniform float uSlideW[ 8 ];
uniform vec2 uTurn;
uniform vec2 uPara[ 8 ];
uniform vec3 uLevel[ 8 ];
uniform float uLevelZ[ 8 ];
varying vec3 vRest, vRestRow;
varying vec2 vSnap;
varying float vPart, vDist;
// turned by uTurn (cos, sin) about the upright: a spot's place as the turned view sees it
vec3 turned( vec3 v ) { return vec3( v.x * uTurn.x - v.z * uTurn.y, v.y, v.x * uTurn.y + v.z * uTurn.x ); }
void main() {
  int i = int( part + 0.5 );
  // an arm or leg is drawn as the view sees it, laid flat across the line of sight about its joint, then swung
  // with the limb: a swing shortens it as a card would, and never shows a side the view has no pixels for (a leg
  // laid flat across the line of sight as it now hangs: see uSight)
  vec3 pos = position - uSight[ i ] * ( dot( position, uSight[ i ] ) * uFlat[ i ] );
  // an arm swinging as in a walk is not turned but slid, whole, as far as its hand goes (see uSlide)
  pos = mix( pos, uUnswing[ i ] * pos + uSlide[ i ], uSlideW[ i ] );
  vec4 mv = modelViewMatrix * vec4( pos, 1.0 );
  // (and an arm or leg stays where the view has it on the body when the figure is drawn a little turned: see uPara)
  mv.xy += uPara[ i ];
  vSnap = uSnap[ i ];
  // where on the sprite: the rest pose, with the part's small turn, nod and tilt kept (so its pixels stay put), as
  // the turned view sees it (an arm or leg turned about its own joint, as it is drawn; a far leg as if it stood
  // level with the near one: see uLevel)
  vec3 joint = rest - position + uLevel[ i ];
  bool limb = i >= ${PART_ID.arm0} && i <= ${PART_ID.leg1};
  vec3 kept = uKeep[ i ] * position;
  vRest = limb ? joint + turned( kept ) : turned( joint + kept );
  // and the rows (an arm or leg swinging keeps its rows level)
  vec3 keptRow = uKeepRow[ i ] * position + uRowOff[ i ];
  vRestRow = limb ? joint + turned( keptRow ) : turned( joint + keptRow );
  vPart = part;
  vDist = -mv.z - uLevelZ[ i ];
  gl_Position = projectionMatrix * mv;
}`;
const TILE_FRAG = /* glsl */ `
uniform sampler2D tArt;
uniform int uView;
uniform vec3 uAxisN;
uniform vec3 uAxisR;
uniform float uRow;
uniform vec2 uLook;
uniform vec4 uSquare;
uniform float uSquareY;
uniform float uMid;
uniform float uVoxel;
varying vec3 vRest, vRestRow;
varying vec2 vSnap;
varying float vPart, vDist;
const float HALF = 8.0;
void main() {
  vec3 p = vRest, pr = vRestRow; // (already turned as the view sees them)
  // across and up the view (up drawn as tall as the sprite: uLook carries the fit); then squared to the screen
  // (off the screen's middle the figure's level lines tilt a little, and the sprite's rows should still run along the tile's)
  float across = dot( p, uAxisR ), up = pr.y * uLook.x - dot( pr, uAxisN ) * uLook.y - uSquare.z;
  // and the part's grid moved (under half a pixel) onto the tile's, wherever the pose has carried it
  float col = floor( across * uSquare.x + up * uSquare.y + HALF + vSnap.x );
  float row = floor( uRow - uSquare.z - ( across * uSquare.w + up * uSquareY ) + vSnap.y );
  // past the sprite's frame, or where the sprite has nothing, the figure has nothing either
  if ( col < 0.0 || col > 15.0 || row < 0.0 || row > 31.0 ) discard;
  float filled = texelFetch( tArt, ivec2( int( col ), uView * 32 + int( row ) + 128 ), 0 ).a;
  if ( filled < 0.25 ) discard;
  // part (1..7) and depth from the tile's middle in quarter voxels, packed into one exact half float
  float rel = clamp( floor( ( vDist - uMid ) / uVoxel * 4.0 + 0.5 ) + 128.0, 1.0, 255.0 );
  gl_FragColor = vec4( float( uView * 512 ) + row * 16.0 + col, 0.0, 0.0, floor( vPart + 0.5 ) * 256.0 + rel );
}`;

const QUAD_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4( position.xy, 0.0, 1.0 );
}`;
/** What the mask and the resolve both read from the raw tile and the sprite. */
const RAW_GLSL = /* glsl */ `
uniform sampler2D tRaw;
uniform sampler2D tArt;
float info( ivec2 t ) {
  if ( t.x < 0 || t.y < 0 || t.x >= ${TW} || t.y >= ${TH} ) return 0.0;
  return texelFetch( tRaw, t, 0 ).a;
}
int pixelAt( ivec2 t ) { return int( texelFetch( tRaw, t, 0 ).r + 0.5 ); }
// the sprite's views: layer 0 the paint (alpha 1 where it is ink), 1 the outline round it, 2 the paint with the eyes shut
vec4 art( int n, int layer ) { return texelFetch( tArt, ivec2( n % 16, n / 16 + layer * 128 ), 0 ); }
`;
const MASK_FRAG = /* glsl */ `
${RAW_GLSL}
uniform float uPet;
// the sprite draws something (its outline at least) at pixel n moved dc across, dr down
bool drawnAt( int n, int dc, int dr ) {
  int c = n % 16 + dc, r = ( n % 512 ) / 16 + dr;
  if ( c < 0 || c > 15 || r < 0 || r > 31 ) return false;
  return art( ( n / 512 ) * 512 + r * 16 + c, 1 ).a > 0.25;
}
// two covered texels either side of a gap; unless they show the sprite's pixels either side of an empty one
bool bridged( ivec2 a, ivec2 b ) {
  if ( info( a ) < 0.5 || info( b ) < 0.5 ) return false;
  int p = pixelAt( a ), q = pixelAt( b );
  if ( p / 512 == q / 512 ) {
    ivec2 d = ivec2( q % 16 - p % 16, ( q % 512 ) / 16 - ( p % 512 ) / 16 );
    if ( abs( d.x ) + abs( d.y ) == 2 && ( d.x == 0 || d.y == 0 ) && art( ( p + q ) / 2, 1 ).a < 0.25 ) return false;
    // (a pet's part moved a pixel: its head lowered, its jaw and its chest a row further apart; its back lifted, its
    // ear and the back's edge a column. The sprite empty past one of them: the room between stays empty, as the 2D
    // frame leaves it)
    ivec2 s = ( b - a ) / 2;
    if ( uPet > 0.5 && ( !drawnAt( p, s.x, -s.y ) || !drawnAt( q, -s.x, s.y ) ) ) return false;
  }
  return true;
}
void main() {
  ivec2 t = ivec2( gl_FragCoord.xy );
  if ( info( t ) > 0.5 ) {
    gl_FragColor = vec4( 1.0, 0.0, 0.0, 1.0 );
    return;
  }
  // a one-texel gap between two covered texels (closed up in ink)
  float closed = bridged( t + ivec2( -1, 0 ), t + ivec2( 1, 0 ) ) || bridged( t + ivec2( 0, -1 ), t + ivec2( 0, 1 ) ) ? 1.0 : 0.0;
  // where the sprite goes on a pixel or two past the figure beside it (the model came up short there: the front
  // of a face seen side on, a corner of hair the mesh rounded off): the sprite pixel it shows (+1), else 0.
  // Beside any part, the outline across; beside the head (which wears its pixels without moving them), anything
  // the sprite has there, one texel off any way or two off straight
  ivec2 near[ 12 ] = ivec2[ 12 ]( ivec2( -1, 0 ), ivec2( 1, 0 ), ivec2( 0, -1 ), ivec2( 0, 1 ), ivec2( -1, -1 ), ivec2( 1, -1 ), ivec2( -1, 1 ), ivec2( 1, 1 ),
    ivec2( -2, 0 ), ivec2( 2, 0 ), ivec2( 0, -2 ), ivec2( 0, 2 ) );
  float grown = 0.0;
  for ( int i = 0; i < 12; i++ ) {
    ivec2 d = near[ i ];
    ivec2 o = t + d;
    float b = info( o );
    if ( b < 0.5 ) continue;
    if ( i >= 8 && info( t + d / 2 ) > 0.5 ) continue; // (two off: only across an empty texel)
    bool head = int( floor( b / 256.0 ) ) == ${PART_ID.head};
    if ( i >= 2 && !head ) continue;
    int p = pixelAt( o );
    int c = p % 16 - d.x, r = ( p % 512 ) / 16 + d.y;
    if ( c < 0 || c > 15 || r < 0 || r > 31 ) continue;
    int m = ( p / 512 ) * 512 + r * 16 + c;
    float f = art( m, 1 ).a; // half: the sprite's outline; 1: inside
    if ( f < 0.25 || ( !head && f > 0.75 ) ) continue;
    // (a pet's part, moved, takes its pixels with it: its body grows no outline into one its tail drew at rest)
    int owner = int( art( m, 3 ).a + 0.5 ) / 8;
    if ( uPet > 0.5 && owner > 0 && owner != int( floor( b / 256.0 ) ) ) continue;
    // (not where a texel beside it already shows it)
    bool shown = false;
    for ( int j = 0; j < 4; j++ ) {
      ivec2 s = t + near[ j ];
      if ( info( s ) > 0.5 && pixelAt( s ) == m ) shown = true;
    }
    if ( shown ) continue;
    grown = float( m + 1 );
    break;
  }
  gl_FragColor = vec4( closed, grown, 0.0, 1.0 );
}`;
/**
 * Slivers: a texel of the picture one texel thick (empty both sides across, or both above and below) where the
 * sprite is not, or the tip of a stub sticking out of it. They come from a part seen from a little off the
 * side its view was drawn for (a hand swung toward the camera shows its sole, an arm its side, a foot its
 * top): one row of the sprite's outline stretched into a bar of ink, a hand left as one pixel on a stalk.
 * Ink there (the sprite's own lines and its outline ring) is dropped; a pixel of paint is kept, and drawn in
 * its paint rather than as outline (one skin pixel reads as a hand, one ink pixel as a spike).
 * Out: (closed, grown) as the mask, then 1 where the picture keeps the texel, then 1 where it is kept plain.
 */
const THIN_FRAG = /* glsl */ `
${RAW_GLSL}
uniform sampler2D tMask;
bool solid( ivec2 t ) {
  if ( t.x < 0 || t.y < 0 || t.x >= ${TW} || t.y >= ${TH} ) return false;
  vec2 m = texelFetch( tMask, t, 0 ).xy;
  return m.x > 0.5 || m.y > 0.5;
}
// the sprite pixel beside n (dc across, dr down its rows) is drawn
bool drawn( int n, int dc, int dr ) {
  int c = n % 16 + dc, r = ( n % 512 ) / 16 + dr;
  if ( c < 0 || c > 15 || r < 0 || r > 31 ) return false;
  return art( ( n / 512 ) * 512 + r * 16 + c, 1 ).a > 0.25;
}
void main() {
  ivec2 t = ivec2( gl_FragCoord.xy );
  vec2 m = texelFetch( tMask, t, 0 ).xy;
  float keep = m.x > 0.5 || m.y > 0.5 ? 1.0 : 0.0, plain = 0.0;
  if ( info( t ) > 0.5 ) {
    int n = pixelAt( t );
    // (the tile's rows run up, the sprite's down)
    bool l = solid( t + ivec2( -1, 0 ) ), r = solid( t + ivec2( 1, 0 ) ), u = solid( t + ivec2( 0, 1 ) ), d = solid( t + ivec2( 0, -1 ) );
    bool sl = drawn( n, -1, 0 ), sr = drawn( n, 1, 0 ), su = drawn( n, 0, -1 ), sd = drawn( n, 0, 1 );
    bool sliver = ( !l && !r && ( sl || sr ) ) || ( !u && !d && ( su || sd ) );
    int around = int( l ) + int( r ) + int( u ) + int( d ), drawnAround = int( sl ) + int( sr ) + int( su ) + int( sd );
    bool ink = art( n, 0 ).a > 0.5 || art( n, 1 ).a < 0.75;
    if ( ( sliver && ink ) || ( around <= 1 && drawnAround >= 2 ) ) keep = 0.0;
    else if ( sliver ) plain = 1.0;
  } else if ( m.y > 0.5 ) {
    // an outline pixel grown past the model's edge: not as a lone stub
    int g = int( m.y + 0.5 ) - 1;
    int around = int( solid( t + ivec2( -1, 0 ) ) ) + int( solid( t + ivec2( 1, 0 ) ) ) + int( solid( t + ivec2( 0, 1 ) ) ) + int( solid( t + ivec2( 0, -1 ) ) );
    int drawnAround = int( drawn( g, -1, 0 ) ) + int( drawn( g, 1, 0 ) ) + int( drawn( g, 0, -1 ) ) + int( drawn( g, 0, 1 ) );
    if ( around <= 1 && drawnAround >= 2 ) keep = 0.0;
  }
  gl_FragColor = vec4( m, keep, plain );
}`;
const RESOLVE_FRAG = /* glsl */ `
${RAW_GLSL}
uniform sampler2D tMask;
uniform vec3 uLine;
uniform vec3 uTint;
uniform float uBlink;
uniform float uMoved[ 8 ];
uniform float uPet;
int partOf( float a ) { return int( floor( a / 256.0 ) ); }
float relOf( float a ) { return mod( a, 256.0 ); }
// (closed: covered or a gap closed in ink; grown: the outline pixel drawn there + 1, or 0; kept; kept plain)
vec4 maskAt( ivec2 t ) {
  if ( t.x < 0 || t.y < 0 || t.x >= ${TW} || t.y >= ${TH} ) return vec4( 0.0 );
  return texelFetch( tMask, t, 0 );
}
bool kept( ivec2 t ) { return maskAt( t ).z > 0.5; }
// the sprite draws something (its outline at least) this far from pixel n (tile rows run up, the sprite's down: pass dr already flipped)
bool drawn( int n, int dc, int dr ) {
  int c = n % 16 + dc, r = ( n % 512 ) / 16 + dr;
  if ( c < 0 || c > 15 || r < 0 || r > 31 ) return false;
  return art( ( n / 512 ) * 512 + r * 16 + c, 1 ).a > 0.25;
}
// two sprite pixels of one view, the same or touching
bool besides( int p, int q ) {
  if ( p / 512 != q / 512 ) return false;
  ivec2 d = abs( ivec2( p % 16 - q % 16, ( p % 512 ) / 16 - ( q % 512 ) / 16 ) );
  return d.x <= 1 && d.y <= 1;
}
void main() {
  ivec2 t = ivec2( gl_FragCoord.xy );
  ivec2 side[ 4 ] = ivec2[ 4 ]( ivec2( -1, 0 ), ivec2( 1, 0 ), ivec2( 0, -1 ), ivec2( 0, 1 ) );
  float a = info( t );
  vec4 m = maskAt( t );
  if ( m.z < 0.5 ) {
    gl_FragColor = vec4( 0.0 );
    return;
  }
  if ( a < 0.5 ) {
    if ( m.y > 0.5 ) {
      // the sprite's pixel; its outline's ink where it is the edge now (or is the sprite's own outline)
      int g = int( m.y + 0.5 ) - 1;
      bool rim = art( g, 1 ).a < 0.75;
      for ( int i = 0; i < 4; i++ ) if ( !kept( t + side[ i ] ) && drawn( g, side[ i ].x, -side[ i ].y ) ) rim = true;
      gl_FragColor = vec4( ( rim ? art( g, 1 ).rgb : art( g, uBlink > 0.5 ? 2 : 0 ).rgb ) * uTint, 1.0 );
      return;
    }
    // a gap: the outline ink of the part beside it
    vec3 ink = uLine;
    for ( int i = 0; i < 4; i++ ) {
      if ( info( t + side[ i ] ) > 0.5 ) {
        ink = art( pixelAt( t + side[ i ] ), 1 ).rgb;
        break;
      }
    }
    gl_FragColor = vec4( ink * uTint, 1.0 );
    return;
  }
  int n = pixelAt( t );
  int part = partOf( a );
  float rel = relOf( a );
  bool edge = false, line = false;
  for ( int i = 0; i < 4; i++ ) {
    ivec2 o = t + side[ i ];
    if ( !kept( o ) ) {
      // (not where the sprite too ends with this pixel and no ink past it: a light pixel on the hair's edge)
      if ( drawn( n, side[ i ].x, -side[ i ].y ) || art( n, 1 ).a < 0.75 ) edge = true;
      continue;
    }
    float b = info( o );
    if ( b < 0.5 ) continue;
    // an arm or leg showing the sprite's outline round it, against another part: the outline stays (pressed
    // against the body in a swing or a turn, it is the line between them, not the paint inside it)
    if ( part >= ${PART_ID.arm0} && part <= ${PART_ID.leg1} && partOf( b ) != part && art( n, 1 ).a < 0.75 ) edge = true;
    float nearer = rel - relOf( b ); // quarter voxels the neighbour stands in front
    // a line where the picture tears: the neighbour, in front, shows a pixel that is not beside this one in the
    // sprite (an arm swung across the body, a fold of the same part); unless the art already draws one there
    // (not where a pet's head meets its body: breathing out, its head sits a whole pixel lower and a row of the
    // neck slips under it, as the 2D frame draws it, with no line between)
    bool neck = uPet > 0.5 && part <= ${PART_ID.head} && partOf( b ) <= ${PART_ID.head} && partOf( b ) != part;
    if ( nearer > 0.5 && !neck && !besides( pixelAt( o ), n ) && art( pixelAt( o ), 0 ).a < 0.5 && ( partOf( b ) != part || nearer > 10.0 ) ) line = true;
  }
  // (a pet's outline pixel on an inside corner of its outline, where the figure ends only diagonally: under the
  // jaw, the foot of the ear's line, round the tail; the four sides alone would paint it over. And one beside
  // another part of it: its head lowered over its body keeps its chin and the foot of its ear inked, its body
  // the line behind its lifted tail)
  if ( uPet > 0.5 && !edge && art( n, 1 ).a < 0.75 )
    for ( int i = 0; i < 8; i++ ) {
      ivec2 d = i < 4 ? ivec2( i < 2 ? -1 : 1, i % 2 == 0 ? -1 : 1 ) : side[ i - 4 ];
      float b = info( t + d );
      if ( !kept( t + d ) || ( b > 0.5 && partOf( b ) != part ) ) edge = true;
    }
  vec4 paint = art( n, uBlink > 0.5 ? 2 : 0 );
  // a pixel the sprite drew for a limb lying over this part, the limb swung away: this part's own paint there
  int owner = int( art( n, 3 ).a + 0.5 ), front = owner / 8, behind = owner - front * 8;
  if ( front != part && behind == part && front >= ${PART_ID.arm0} && front <= ${PART_ID.leg1} && uMoved[ front ] > 0.5 ) paint = vec4( art( n, 3 ).rgb, 0.0 );
  // and the other way round: the limb, moved, showing a pixel the sprite drew for the body in front of it (the side
  // of a sleeve that lay behind the coat, slid out from under it): the limb's own paint there, not the coat's
  // button or badge carried along on the arm
  else if ( front != part && behind == part && part >= ${PART_ID.arm0} && part <= ${PART_ID.leg1} && uMoved[ part ] > 0.5 ) paint = vec4( art( n, 3 ).rgb, 0.0 );
  // (a sliver kept plain: its paint, not an outline round nothing)
  if ( m.w > 0.5 ) edge = false;
  vec3 col = edge ? art( n, 1 ).rgb : line ? ( paint.a > 0.5 ? paint.rgb : uLine ) : paint.rgb;
  gl_FragColor = vec4( col * uTint, 1.0 );
}`;
const COMPOSITE_FRAG = /* glsl */ `
uniform sampler2D tTile;
uniform float uAlpha;
uniform sampler2D tRaw;
uniform vec2 uOrigin;
uniform float uK;
uniform float uMid;
uniform float uShift;
uniform float uVoxel;
uniform vec4 uProjZ;
uniform sampler2D tOcc;
uniform float uOcc;
${DITHER_GLSL}
float relAt( ivec2 t ) {
  if ( t.x < 0 || t.y < 0 || t.x >= ${TW} || t.y >= ${TH} ) return -1.0;
  float a = texelFetch( tRaw, t, 0 ).a;
  return a > 0.5 ? mod( a, 256.0 ) : -1.0;
}
bool drawnAt( ivec2 t ) {
  if ( t.x < 0 || t.y < 0 || t.x >= ${TW} || t.y >= ${TH} ) return false;
  return texelFetch( tTile, t, 0 ).a >= 0.5;
}
// an empty texel shut in by the figure, alone or one of two side by side: a chink between a swinging arm and the
// body (the hand's outline closing under it), which the sprite never shows: drawn in the ink beside it
bool shut( ivec2 t ) {
  bool u = drawnAt( t + ivec2( 0, 1 ) ), d = drawnAt( t + ivec2( 0, -1 ) ), l = drawnAt( t + ivec2( -1, 0 ) ), r = drawnAt( t + ivec2( 1, 0 ) );
  if ( u && d && l && r ) return true;
  if ( u && d && l != r ) {
    ivec2 s = ivec2( l ? 1 : -1, 0 );
    return drawnAt( t + 2 * s ) && drawnAt( t + s + ivec2( 0, 1 ) ) && drawnAt( t + s + ivec2( 0, -1 ) );
  }
  if ( l && r && u != d ) {
    ivec2 s = ivec2( 0, d ? 1 : -1 );
    return drawnAt( t + 2 * s ) && drawnAt( t + s + ivec2( 1, 0 ) ) && drawnAt( t + s + ivec2( -1, 0 ) );
  }
  return false;
}
vec4 inkBeside( ivec2 t ) {
  vec4 best = vec4( 0.0 );
  float dark = 1e9;
  for ( int i = 0; i < 4; i++ ) {
    ivec2 o = i == 0 ? ivec2( -1, 0 ) : i == 1 ? ivec2( 1, 0 ) : i == 2 ? ivec2( 0, -1 ) : ivec2( 0, 1 );
    if ( !drawnAt( t + o ) ) continue;
    vec4 n = texelFetch( tTile, t + o, 0 );
    vec3 c = n.rgb / n.a;
    float v = c.r + c.g + c.b;
    if ( v < dark ) { dark = v; best = vec4( c, 1.0 ); }
  }
  return best;
}
void main() {
  vec2 q = ( gl_FragCoord.xy - uOrigin ) / uK; // in texels
  // fading in or out: a whole texel at a time (the sprite it replaces fades on the same grid, the other way)
  if ( fadeNoise( floor( q ) ) >= uFade ) discard;
  // sharp texels, blended only across the one screen pixel where two meet (as the room art is sampled)
  vec2 seam = floor( q + 0.5 );
  vec2 der = max( fwidth( q ), vec2( 1e-5 ) );
  vec2 qs = seam + clamp( ( q - seam ) / der, -0.5, 0.5 );
  vec4 c = texture2D( tTile, qs / vec2( ${TW}.0, ${TH}.0 ) );
  ivec2 t = ivec2( floor( q ) );
  if ( c.a < 0.5 ) {
    if ( !shut( t ) ) discard;
    c = inkBeside( t );
  }
  // depth: the texel's own, or for ink round a gap the nearest neighbour's
  float rel = relAt( t );
  if ( rel < 0.0 ) {
    float best = 1e9;
    for ( int i = 0; i < 4; i++ ) {
      ivec2 o = i == 0 ? ivec2( -1, 0 ) : i == 1 ? ivec2( 1, 0 ) : i == 2 ? ivec2( 0, -1 ) : ivec2( 0, 1 );
      float r = relAt( t + o );
      if ( r >= 0.0 ) best = min( best, r );
    }
    rel = best < 1e8 ? best : 128.0;
  }
  float z = -( uMid + uShift + ( ( rel - 128.0 ) * 0.25 - ${DEPTH_LIFT.toFixed(2)} ) * uVoxel ); // view-space z
  // in a room: a texel is not cut along the edge of something in the scene in front of it into a sliver of a
  // texel (a white line of stripe, a triangle of shoe beside a cabinet's stepped edge): if anything stands in
  // front of the middle of any of its four quarters, it is hidden whole
  float zd = z;
  if ( uOcc > 0.5 ) {
    ivec2 b = 2 * clamp( t, ivec2( 0 ), ivec2( ${TW - 1}, ${TH - 1} ) );
    for ( int i = 0; i < 4; i++ ) {
      float dn = texelFetch( tOcc, b + ivec2( i % 2, i / 2 ), 0 ).r * 2.0 - 1.0;
      float sz = ( uProjZ.y - dn * uProjZ.w ) / ( dn * uProjZ.z - uProjZ.x );
      if ( sz > z + 0.02 * uVoxel ) discard;
    }
  }
  float zc = uProjZ.x * zd + uProjZ.y, wc = uProjZ.z * zd + uProjZ.w;
  gl_FragDepth = clamp( zc / wc * 0.5 + 0.5, 0.0, 1.0 );
  gl_FragColor = vec4( c.rgb / c.a, uAlpha );
}`;

/** The tile row the sprite's top row lands on when the flat sprite stands in (its bottom row one under the soles, as 2D draws it). */
const STAND_TOP = 45;
/**
 * Standing in for a figure whose model has not arrived: the frame of its flat sprite sheet (2 sheet pixels to the
 * art pixel) drawn into the tile a texel to a pixel, upright, where the figure will stand, so the composite puts it
 * on screen exactly as it will put the figure (same pixel size, same place, no lean), and the model, when it comes,
 * takes over in one frame. Into the raw tile (uRaw 1): part 1 at the figure's middle depth; into the tile: the colour.
 */
const STAND_FRAG = /* glsl */ `
uniform sampler2D tSprite;
uniform vec4 uCell;
uniform vec3 uTint;
uniform float uRaw;
void main() {
  ivec2 t = ivec2( gl_FragCoord.xy );
  int c = t.x - ${TW / 2 - 8}, r = ${STAND_TOP} - t.y;
  if ( c < 0 || c > 15 || r < 0 || r > 31 ) discard;
  vec4 s = texture2D( tSprite, uCell.xy + vec2( ( float( c ) * 2.0 + 1.0 ) / 32.0, ( float( r ) * 2.0 + 1.0 ) / 64.0 ) * uCell.zw );
  if ( s.a < 0.5 ) discard;
  gl_FragColor = uRaw > 0.5 ? vec4( 0.0, 0.0, 0.0, 384.0 ) : vec4( s.rgb * uTint, 1.0 );
}`;
/**
 * Seen through: where something stands well in front of the figure out on the island (a roof, a crown; not the
 * grass round its feet), its shape is drawn over that in the rooms' slate outline ink, a ring round it and a
 * checker inside, as pixel games show the player behind scenery and as the flat island's sprite does
 * (flatchar.ts). Drawn after the scene, only where the scene is nearer than the figure by GHOST_CLEAR (tiles).
 */
const GHOST_CLEAR = 0.8;
const GHOST_FRAG = /* glsl */ `
uniform sampler2D tTile;
uniform vec2 uOrigin;
uniform float uK;
uniform float uMid;
uniform float uShift;
uniform float uVoxel;
uniform vec4 uProjZ;
uniform vec3 uColor;
bool on( ivec2 t ) {
  if ( t.x < 0 || t.y < 0 || t.x >= ${TW} || t.y >= ${TH} ) return false;
  return texelFetch( tTile, t, 0 ).a > 0.5;
}
void main() {
  ivec2 t = ivec2( floor( ( gl_FragCoord.xy - uOrigin ) / uK ) );
  if ( !on( t ) ) discard;
  bool ring = !on( t + ivec2( 1, 0 ) ) || !on( t + ivec2( -1, 0 ) ) || !on( t + ivec2( 0, 1 ) ) || !on( t + ivec2( 0, -1 ) );
  if ( !ring && mod( floor( gl_FragCoord.x ) + floor( gl_FragCoord.y ), 2.0 ) < 1.0 ) discard;
  float z = -( uMid + uShift - ${DEPTH_LIFT.toFixed(2)} * uVoxel ) + ${GHOST_CLEAR.toFixed(2)};
  gl_FragDepth = clamp( ( uProjZ.x * z + uProjZ.y ) / ( uProjZ.z * z + uProjZ.w ) * 0.5 + 0.5, 0.0, 1.0 );
  gl_FragColor = vec4( uColor, 0.25 );
}`;

// ---------- what each model needs on the GPU (made once, kept with the model) ----------
interface ModelArt {
  /** 16 x 512: the views' paint, outline and shut-eyed paint, linear; paint alpha 1 where it is ink; then per pixel
   *  the part that shows it at rest and the part behind that one (alpha: front * 8 + behind) and what the part
   *  behind wears there (rgb: its own paint nearest that pixel), see owners(). */
  art: THREE.DataTexture;
  /** The rest pose's corners near the ground and near the top: the lowest and highest a view can show. */
  low: Float32Array;
  high: Float32Array;
  /** Per view: the sprite's top row (the first with anything in it) and the row under its soles. */
  top: number[];
  foot: number[];
  /** Per part id: the far end of an arm or leg (hand, sole) from its joint, at rest. */
  ends: THREE.Vector3[];
}
function modelArt(rig: RigModel): ModelArt {
  const hit = rig.cache.get("pixel") as ModelArt | undefined;
  if (hit) return hit;
  const m = rig.model, s = m.sprite;
  const n = 4 * s.w * s.h; // 2048: the layers below are 128 rows of 16
  const data = new Float32Array(n * 4 * 4);
  for (let p = 0; p < n; p++) {
    data.set([s.paint[p * 3], s.paint[p * 3 + 1], s.paint[p * 3 + 2], s.inked[p]], p * 4);
    data.set([s.outline[p * 3], s.outline[p * 3 + 1], s.outline[p * 3 + 2], s.filled[p] / 2], (n + p) * 4);
    data.set([s.shut[p * 3], s.shut[p * 3 + 1], s.shut[p * 3 + 2], s.inked[p]], (2 * n + p) * 4);
  }
  const art = new THREE.DataTexture(data, 16, (n * 4) / 16, THREE.RGBAFormat, THREE.FloatType);
  let tallest = 0;
  for (const p of m.parts) for (let i = 1; i < p.rest.length; i += 3) tallest = Math.max(tallest, p.rest[i]);
  const low: number[] = [], high: number[] = [];
  for (const p of m.parts)
    for (let i = 0; i < p.rest.length; i += 3) {
      const y = p.rest[i + 1];
      if (y < 4) low.push(p.rest[i], y, p.rest[i + 2]);
      if (y > tallest - 9) high.push(p.rest[i], y, p.rest[i + 2]);
    }
  const top = [0, 1, 2, 3].map((v) => {
    for (let r = 0; r < s.h; r++) for (let c = 0; c < s.w; c++) if (s.filled[v * s.w * s.h + r * s.w + c]) return r;
    return 0;
  });
  const ends = Array.from({ length: 8 }, () => new THREE.Vector3());
  for (const p of m.parts) {
    const id = PART_ID[p.name];
    if (!id || id === PART_ID.head || id === PART_ID.torso) continue;
    let lo = Infinity;
    for (let i = 1; i < p.position.length; i += 3) lo = Math.min(lo, p.position[i]);
    let n = 0;
    for (let i = 0; i < p.position.length; i += 3)
      if (p.position[i + 1] < lo + 1) {
        ends[id].x += p.position[i];
        ends[id].z += p.position[i + 2];
        n++;
      }
    if (n) ends[id].set(ends[id].x / n, lo, ends[id].z / n);
  }
  const out = { art, low: new Float32Array(low), high: new Float32Array(high), top, foot: [...s.foot], ends };
  owners(m, out, data, 3 * n * 4);
  art.needsUpdate = true;
  rig.cache.set("pixel", out);
  return out;
}

/**
 * Which part shows each pixel of each view at rest, and which part is behind it there. An arm or leg swung off
 * its place leaves the part behind it showing the pixels the sprite drew for the limb (in a side view the arm lies
 * over the body): a second arm, outline and all, left on the body, the boxed patch beside the real one. Knowing
 * whose pixel it is, the resolve dresses the part behind in its own paint there instead: the nearest pixel of its
 * own in that row (or the rows beside), as a pixel artist fills in the body where an arm has swung away.
 * Writes, from `at` in `data` (4 floats a pixel): rgb that paint, alpha front * 8 + behind (part ids, 0 none).
 */
function owners(m: CharModel, a: ModelArt, data: Float32Array, at: number): void {
  const s = m.sprite, W = s.w, H = s.h, N = W * H;
  const cl = Math.cos(VIEW_ELEVATION), sl = Math.sin(VIEW_ELEVATION);
  const near = new Float32Array(4 * N * 8).fill(-Infinity); // per view pixel, per part id: the nearest its surface comes
  const X = [0, 0, 0], Y = [0, 0, 0], D = [0, 0, 0];
  for (let v = 0; v < 4; v++) {
    const nv = VIEW_N[v], rv = VIEW_R[v];
    // the rows as the tile lays them on (draw: the fit and row offset at the views' own elevation)
    span(a.low, nv[0], nv[2], cl, sl, tmpSpan);
    span(a.high, nv[0], nv[2], cl, sl, tmpSpan2);
    const tall = tmpSpan2.hi - tmpSpan.lo, rows = a.foot[v] - a.top[v];
    const fit = tall > 4 && rows > 4 ? Math.min(FIT_MAX, Math.max(FIT_MIN, rows / tall)) : 1;
    const row0 = a.foot[v] + fit * tmpSpan.lo;
    for (const p of m.parts) {
      const id = PART_ID[p.name] ?? 7, r = p.rest, idx = p.index;
      for (let t = 0; t < idx.length; t += 3) {
        for (let k = 0; k < 3; k++) {
          const i = idx[t + k] * 3;
          const along = r[i] * nv[0] + r[i + 2] * nv[2];
          X[k] = r[i] * rv[0] + r[i + 2] * rv[2] + W / 2;
          Y[k] = row0 - fit * (r[i + 1] * cl - along * sl);
          D[k] = r[i + 1] * sl + along * cl;
        }
        const den = (Y[1] - Y[2]) * (X[0] - X[2]) + (X[2] - X[1]) * (Y[0] - Y[2]);
        if (Math.abs(den) < 1e-9) continue;
        const x0 = Math.max(0, Math.floor(Math.min(X[0], X[1], X[2]))), x1 = Math.min(W - 1, Math.ceil(Math.max(X[0], X[1], X[2])));
        const y0 = Math.max(0, Math.floor(Math.min(Y[0], Y[1], Y[2]))), y1 = Math.min(H - 1, Math.ceil(Math.max(Y[0], Y[1], Y[2])));
        for (let gy = y0; gy <= y1; gy++)
          for (let gx = x0; gx <= x1; gx++) {
            const px = gx + 0.5, py = gy + 0.5;
            const u = ((Y[1] - Y[2]) * (px - X[2]) + (X[2] - X[1]) * (py - Y[2])) / den;
            const w = ((Y[2] - Y[0]) * (px - X[2]) + (X[0] - X[2]) * (py - Y[2])) / den;
            const g = 1 - u - w;
            if (u < -1e-6 || w < -1e-6 || g < -1e-6) continue;
            const d = u * D[0] + w * D[1] + g * D[2];
            const o = ((v * N + gy * W + gx) << 3) + id;
            if (d > near[o]) near[o] = d;
          }
      }
    }
  }
  const front = new Uint8Array(4 * N), behind = new Uint8Array(4 * N);
  for (let q = 0; q < 4 * N; q++) {
    let f = 0, b = 0;
    for (let id = 1; id < 8; id++) {
      const d = near[(q << 3) + id];
      if (d === -Infinity) continue;
      if (!f || d > near[(q << 3) + f]) {
        b = f;
        f = id;
      } else if (!b || d > near[(q << 3) + b]) b = id;
    }
    // (an arm lies over the body, not the head: where the chin's corner reaches down behind the top of a sleeve, the
    // body is still what is filled in there, in its own cloth, not in the face's skin)
    if (f >= PART_ID.arm0 && f <= PART_ID.leg1 && b === PART_ID.head && near[(q << 3) + PART_ID.torso] !== -Infinity) b = PART_ID.torso;
    front[q] = f;
    behind[q] = b;
  }
  // what the part behind wears there: its own nearest pixel of paint (not ink, not its outline ring)
  // (and one it wears widely: not a lone button, badge or highlight it has a pixel of, carried into the gap as a second
  // one; any of its paint only where it has nothing else near)
  const own = (q: number, id: number): boolean => front[q] === id && s.filled[q] === 2 && !s.inked[q];
  const key = (q: number, id: number): string => `${Math.floor(q / N)}:${id}:${s.paint[q * 3]},${s.paint[q * 3 + 1]},${s.paint[q * 3 + 2]}`;
  const worn = new Map<string, number>();
  for (let q = 0; q < 4 * N; q++) if (own(q, front[q])) worn.set(key(q, front[q]), (worn.get(key(q, front[q])) ?? 0) + 1);
  const wide = (q: number, id: number): boolean => own(q, id) && (worn.get(key(q, id)) ?? 0) >= 3;
  for (let q = 0; q < 4 * N; q++) {
    const f = front[q], b = behind[q], o = at + q * 4;
    data[o + 3] = f * 8;
    if (!b || f === b) continue;
    const v = Math.floor(q / N), c = q % W, r = Math.floor((q % N) / W);
    let hit = -1;
    for (let pass = 0; pass < 2 && hit < 0; pass++)
      for (let dist = 1; dist <= 6 && hit < 0; dist++)
        for (const [dc, dr] of [[-dist, 0], [dist, 0], [-dist, -1], [dist, -1], [-dist, 1], [dist, 1], [0, -Math.min(dist, 2)], [0, Math.min(dist, 2)]]) {
          const cc = c + dc, rr = r + dr;
          if (cc < 0 || cc >= W || rr < 0 || rr >= H) continue;
          const p = v * N + rr * W + cc;
          if (pass ? own(p, b) : wide(p, b)) {
            hit = p;
            break;
          }
        }
    if (hit < 0) continue;
    data.set([s.paint[hit * 3], s.paint[hit * 3 + 1], s.paint[hit * 3 + 2], f * 8 + b], o);
  }
}
/** The lowest and highest a set of corners reaches up a view looking along `n` (level, unit) from elevation (cos c, sin s). */
function span(pts: Float32Array, nx: number, nz: number, c: number, s: number, out: { lo: number; hi: number }): void {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < pts.length; i += 3) {
    const h = pts[i + 1] * c - (pts[i] * nx + pts[i + 2] * nz) * s;
    if (h < lo) lo = h;
    if (h > hi) hi = h;
  }
  out.lo = lo;
  out.hi = hi;
}

// ---------- the scene hook ----------
const figures = new Map<THREE.Scene, Set<PixelFigure>>();
const hooked = new WeakSet<THREE.Scene>();
const warmed = new WeakSet<THREE.WebGLRenderer>();
const noSceneHook: THREE.Scene["onBeforeRender"] = () => {};
function hook(scene: THREE.Scene): void {
  if (hooked.has(scene)) return;
  hooked.add(scene);
  // (a scene's hook is called as (renderer, scene, camera, render target), not as an object's)
  type SceneHook = (renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, target: THREE.WebGLRenderTarget | null) => void;
  const prev = scene.onBeforeRender as unknown as SceneHook;
  const next: SceneHook = function (this: THREE.Scene, renderer, sc, camera, target) {
    prev.call(this, renderer, sc, camera, target);
    const set = figures.get(scene);
    if (!set) return;
    // (a draw that cannot see the figures (the room's pass for its painted cards or its marker, roomgrid.ts) leaves
    // them as the last draw that could: each figure's tile, place and setting apart are that draw's)
    for (const f of set) {
      if (!camera.layers.test(f.quad.layers)) return;
      break;
    }
    for (const f of set) {
      // the first time: start compiling the figures' programs (off the main thread where the browser can), so the
      // first figure to arrive does not stop the picture while they build
      if (!warmed.has(renderer)) {
        warmed.add(renderer);
        f.warm(renderer, scene, camera);
      }
      if (f.shown()) f.draw(renderer, camera, target);
    }
    PixelFigure.apart(set);
  };
  scene.onBeforeRender = next as unknown as THREE.Scene["onBeforeRender"];
}

const quadGeo = new THREE.BufferGeometry();
quadGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
const unitCam = new THREE.Camera();

const tmpV = new THREE.Vector3(), tmpV2 = new THREE.Vector3(), tmpV3 = new THREE.Vector3(), tmpV4 = new THREE.Vector4();
const tmpV4b = new THREE.Vector3();
const tmpFeet = new THREE.Vector3();
const tmpM = new THREE.Matrix4(), tmpInv = new THREE.Matrix4(), tmpVP = new THREE.Matrix4(), tmpM4 = new THREE.Matrix4();
const relQ = new THREE.Quaternion(), idQ = new THREE.Quaternion(), unQ = new THREE.Quaternion(), twQ = new THREE.Quaternion(), tmpE = new THREE.Euler(0, 0, 0, "YXZ");
const tmpSpan = { lo: 0, hi: 0 }, tmpSpan2 = { lo: 0, hi: 0 };
const keepScale = new THREE.Vector3();
const paraInv = new THREE.Matrix4(), paraRot = new THREE.Matrix4(), paraJ = new THREE.Vector3(), paraA = new THREE.Vector3(), paraB = new THREE.Vector3();
/** Per part this frame: where the sprite's grid falls on the tile's (columns, rows; fractional). */
const cfs = new Float64Array(8), rfs = new Float64Array(8);
/** A part less than this far (texels) off where the body's grid puts it is drawn on the body's grid. */
const LOCK = 0.7;
function smooth01(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
/** An angle in (-pi, pi]. */
const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
const clearKeep = new THREE.Color();
const QUARTER = Math.PI / 2;
let lastRenderer: THREE.WebGLRenderer | null = null;
/** Dev: every figure being drawn, by scene (for tests that read tiles back). */
export const _figures = figures;

/**
 * How far the figure drawn under `of` (a figure's group) was moved onto whole pixels of a pixel-art target this
 * frame (target px, +x right, +y up; PixelFigure.snap), or null if it drew none since its last `track`.
 */
export function pixelSnap(of: THREE.Object3D): THREE.Vector2 | null {
  for (const set of figures.values())
    for (const f of set) {
      const s = f.snapUnder(of);
      if (s) return s;
    }
  return null;
}

/** A pixel-art target's texels to one of its art pixels (marked { texel: n }; 1 unmarked). */
function texelsOf(into: THREE.WebGLRenderTarget | null | undefined): number {
  const n = into?.texture?.userData?.texel;
  return typeof n === "number" && n >= 1 ? n : 1;
}

/** Pixel position of a world point in the current viewport (render-buffer pixels). */
function toPixels(p: THREE.Vector3, viewProj: THREE.Matrix4, vp: THREE.Vector4, out: THREE.Vector3): THREE.Vector3 {
  out.copy(p).applyMatrix4(viewProj);
  return out.set(vp.x + (out.x * 0.5 + 0.5) * vp.z, vp.y + (out.y * 0.5 + 0.5) * vp.w, out.z);
}

/**
 * One figure's pixel pass. `quad` goes into the scene beside the figure (it
 * draws nothing until a tile has been made for it); `bind` hands it the rig
 * to draw and the node whose frame is the figure's (voxels, soles at 0).
 */
export class PixelFigure {
  /** The composite: add it to the scene. */
  readonly quad: THREE.Mesh;
  /** Screen-door fade, as ditherFade's: 0 gone .. 1 solid. */
  readonly fade = { value: 0 };
  /** The grid the fade dissolves on (the tile's texels): a sprite standing in for the figure fades on it too. */
  readonly grid: DitherGrid;
  /** Light the figure stands in (1 = as painted). */
  readonly tint = new THREE.Color(1, 1, 1);
  /** The sprite view shown (0 facing the camera, 1 right, 2 away, 3 left), -1 before the first tile. */
  view = -1;
  /**
   * On a pixel-art target (the island's small pictures): how far this frame's tile was moved to land on whole
   * target pixels, in target px (+x right, +y up), so the picture can take it up exactly (view3d/index.ts
   * renderYard, through `pixelSnap`). Zero on other targets.
   */
  readonly snap = new THREE.Vector2();
  /** Whether a tile was drawn since the last `track` (the snap is this frame's). */
  private snapped = false;
  private raw = new THREE.WebGLRenderTarget(TW, TH, { type: THREE.HalfFloatType, depthBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
  private mask = new THREE.WebGLRenderTarget(TW, TH, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
  private thin = new THREE.WebGLRenderTarget(TW, TH, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
  private tile = new THREE.WebGLRenderTarget(TW, TH, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
  /** In a room: the scene's depth over the tile's patch of screen, at the middles of each texel's four quarters (see occlude). */
  private occ = new THREE.WebGLRenderTarget(2 * TW, 2 * TH, { depthBuffer: true, depthTexture: new THREE.DepthTexture(2 * TW, 2 * TH), minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
  private occCam = Object.assign(new THREE.PerspectiveCamera(), { matrixWorldAutoUpdate: false });
  private cam = new THREE.Camera();
  /** The scene camera moved square on to the figure (see draw). */
  private square = new THREE.Camera();
  private tileMat: THREE.ShaderMaterial;
  private maskMat: THREE.ShaderMaterial;
  private thinMat: THREE.ShaderMaterial;
  private resolveMat: THREE.ShaderMaterial;
  private maskQuad: THREE.Mesh;
  private thinQuad: THREE.Mesh;
  private resolve: THREE.Mesh;
  private rig: CharRig | null = null;
  private frame: THREE.Object3D | null = null;
  private art: ModelArt | null = null;
  /** What the shown view's rows were last worked out for: elevation, turn, view; and the fit and row offset then. */
  private fitAt = { look: Number.NaN, turn: 0, view: -1, sight: new THREE.Vector3(0, 0, 1) };
  private fit = 1;
  private row = 0;
  private scene: THREE.Scene | null = null;
  /** Set while a tile exists for the current frame. */
  private ready = false;
  /** This frame: how far the figure's middle is in front of the camera, its voxel, the patch of screen it covers
   *  (viewport pixels: x0, y0, x1, y1) and how far its picture is set back to clear another figure it overlaps. */
  private dist = 0;
  private vox = 1;
  private box = [0, 0, 0, 0];
  private shift = 0;
  /**
   * Two figures crossing on screen would cut through each other texel by texel where their depths interleave
   * (stripes across a face as one walks past the other). Each figure's depth is its own relief about its middle,
   * so where two overlap they are set apart along the line of sight until the nearer one's deepest texel is in
   * front of the other's nearest: the nearer is drawn whole over the other, as the 2D picture does. The one behind
   * goes back no further than its lift above the floor (any more and the floor hides its feet); the nearer one
   * comes forward the rest.
   */
  static apart(set: Set<PixelFigure>): void {
    const live: PixelFigure[] = [];
    for (const f of set) {
      f.shift = 0;
      if (f.ready) live.push(f);
    }
    live.sort((a, b) => a.dist - b.dist);
    for (let i = 0; i < live.length; i++)
      for (let j = i + 1; j < live.length; j++) {
        const a = live[i], b = live[j], p = a.box, q = b.box;
        if (p[0] >= q[2] || q[0] >= p[2] || p[1] >= q[3] || q[1] >= p[3]) continue;
        const gap = b.dist + b.shift - DEEP * b.vox - (a.dist + a.shift + DEEP * a.vox);
        if (gap >= 0) continue;
        const back = Math.min(-gap / 2, BACK_MAX * b.vox);
        a.shift += gap + back;
        b.shift += back;
      }
    for (const f of set) (f.quad.material as THREE.ShaderMaterial).uniforms.uShift.value = f.shift;
  }

  constructor() {
    this.cam.matrixAutoUpdate = false;
    this.cam.matrixWorldAutoUpdate = false;
    this.tileMat = new THREE.ShaderMaterial({
      vertexShader: TILE_VERT,
      fragmentShader: TILE_FRAG,
      uniforms: {
        tArt: { value: null },
        uView: { value: 0 },
        uAxisN: { value: new THREE.Vector3(0, 0, 1) },
        uAxisR: { value: new THREE.Vector3(1, 0, 0) },
        uRow: { value: 0 },
        uLook: { value: new THREE.Vector2(1, 0) },
        uTurn: { value: new THREE.Vector2(1, 0) },
        // the screen's way of drawing the view's across and up (x, y of each, made unit), and the height they
        // turn about: (across.x, up.x, height, across.y), up.y apart
        uSquare: { value: new THREE.Vector4(1, 0, 0, 0) },
        uSquareY: { value: 1 },
        // per part: what moves the sprite's grid onto the tile's
        uSnap: { value: Array.from({ length: 8 }, () => new THREE.Vector2()) },
        // per part: the turn, nod and tilt of it that the sprite's pixels do not follow (across; up)
        uKeep: { value: Array.from({ length: 8 }, () => new THREE.Matrix3()) },
        uKeepRow: { value: Array.from({ length: 8 }, () => new THREE.Matrix3()) },
        uRowOff: { value: Array.from({ length: 8 }, () => new THREE.Vector3()) },
        // the view's line of sight in the rest frame, and per part how flat it is laid across it
        // per part: the view's line of sight in the figure's rest frame (a leg's: in its own frame as it now hangs)
        uSight: { value: Array.from({ length: 8 }, () => new THREE.Vector3(0, 0, 1)) },
        uFlat: { value: new Array<number>(8).fill(0) },
        // per part: how far (view space, x and y) an arm or leg is moved to stay on its place in the view
        uPara: { value: Array.from({ length: 8 }, () => new THREE.Vector2()) },
        // per part: a far leg drawn level with the near one (see draw): the move in the rest frame, where its pixels
        // are looked up, and how much nearer (view space) its depth is then taken to be
        uLevel: { value: Array.from({ length: 8 }, () => new THREE.Vector3()) },
        uLevelZ: { value: new Array<number>(8).fill(0) },
        // per part: an arm slid instead of swung: its joint's turn undone, the slide that puts the hand where the
        // swing takes it, and how far that replaces the swing (0..1)
        uUnswing: { value: Array.from({ length: 8 }, () => new THREE.Matrix3()) },
        uSlide: { value: Array.from({ length: 8 }, () => new THREE.Vector3()) },
        uSlideW: { value: new Array<number>(8).fill(0) },
        uMid: { value: 0 },
        uVoxel: { value: 1 },
      },
      blending: THREE.NoBlending,
    });
    const quadMat = (frag: string, uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial =>
      new THREE.ShaderMaterial({ vertexShader: QUAD_VERT, fragmentShader: frag, uniforms, blending: THREE.NoBlending, depthTest: false, depthWrite: false });
    this.maskMat = quadMat(MASK_FRAG, { tRaw: { value: this.raw.texture }, tArt: { value: null }, uPet: { value: 0 } });
    this.thinMat = quadMat(THIN_FRAG, { tRaw: { value: this.raw.texture }, tArt: { value: null }, tMask: { value: this.mask.texture } });
    this.resolveMat = quadMat(RESOLVE_FRAG, {
      tRaw: { value: this.raw.texture },
      tArt: { value: null },
      tMask: { value: this.thin.texture },
      uLine: { value: new THREE.Vector3() },
      uTint: { value: this.tint },
      uBlink: { value: 0 },
      // per part: an arm or leg swung far enough off its place to leave the part behind it bare
      uMoved: { value: new Array<number>(8).fill(0) },
      uPet: { value: 0 },
    });
    this.maskQuad = new THREE.Mesh(quadGeo, this.maskMat);
    this.maskQuad.frustumCulled = false;
    this.thinQuad = new THREE.Mesh(quadGeo, this.thinMat);
    this.thinQuad.frustumCulled = false;
    this.resolve = new THREE.Mesh(quadGeo, this.resolveMat);
    this.resolve.frustumCulled = false;
    const origin = { value: new THREE.Vector2() }, k = { value: 1 };
    this.grid = { origin, k };
    const composite = new THREE.ShaderMaterial({
      vertexShader: QUAD_VERT,
      fragmentShader: COMPOSITE_FRAG,
      uniforms: {
        tTile: { value: this.tile.texture },
        tRaw: { value: this.raw.texture },
        uOrigin: origin,
        uK: k,
        uMid: { value: 0 },
        uShift: { value: 0 },
        uVoxel: { value: 1 },
        uProjZ: { value: new THREE.Vector4() },
        uAlpha: { value: 1 },
        uFade: this.fade,
        tOcc: { value: this.occ.depthTexture },
        uOcc: { value: 0 },
      },
      depthTest: true,
      depthWrite: true,
    });
    // a quad in clip space: its corners are set per frame, so it is never culled
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(12), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.quad = new THREE.Mesh(g, composite);
    this.quad.frustumCulled = false;
    this.quad.visible = false;
    // seen through what stands in front of it (on the island): the same quad, drawn after the scene
    const cu = composite.uniforms;
    this.ghost = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        vertexShader: QUAD_VERT,
        fragmentShader: GHOST_FRAG,
        uniforms: { tTile: cu.tTile, uOrigin: cu.uOrigin, uK: cu.uK, uMid: cu.uMid, uShift: cu.uShift, uVoxel: cu.uVoxel, uProjZ: cu.uProjZ, uColor: { value: new THREE.Color(0x3a3a50) } },
        depthTest: true,
        depthWrite: false,
        depthFunc: THREE.GreaterDepth,
        blending: THREE.NoBlending,
      }),
    );
    this.ghost.frustumCulled = false;
    this.ghost.renderOrder = 30;
    this.ghost.visible = false;
    this.quad.add(this.ghost);
    this.standMat = quadMat(STAND_FRAG, { tSprite: { value: null }, uCell: { value: new THREE.Vector4() }, uTint: { value: this.tint }, uRaw: { value: 0 } });
    this.standQuad = new THREE.Mesh(quadGeo, this.standMat);
    this.standQuad.frustumCulled = false;
  }

  /** The figure seen through what stands in front of it (a child of `quad`; on the island only). */
  readonly ghost: THREE.Mesh;
  private standMat: THREE.ShaderMaterial;
  private standQuad: THREE.Mesh;
  /** The flat sprite's frame standing in until a rig is bound: its sheet and the frame's cell (u, v of its top left; size). */
  private stand: { tex: THREE.Texture; cell: THREE.Vector4 } | null = null;

  /**
   * Stand in with a frame of the flat sprite sheet (texture, the frame's cell in it: u, v of its top left corner
   * and its size) while no rig is bound; null for none. Drawn as the figure is drawn, a texel to an art pixel.
   */
  standIn(tex: THREE.Texture | null, u0 = 0, v0 = 0, du = 0, dv = 0): void {
    if (!tex) this.stand = null;
    else {
      if (!this.stand) this.stand = { tex, cell: new THREE.Vector4() };
      this.stand.tex = tex;
      this.stand.cell.set(u0, v0, du, dv);
    }
  }

  /** The rig to draw, and the node whose local frame is the figure's own (voxels, soles at the origin). */
  bind(rig: CharRig | null, frame: THREE.Object3D): void {
    this.frame = frame;
    if (rig === this.rig) return;
    this.rig = rig;
    this.art = rig ? modelArt(rig.model) : null;
    this.view = -1;
    this.fitAt.view = -1;
    if (!this.art || !rig) return;
    this.tileMat.uniforms.tArt.value = this.art.art;
    this.maskMat.uniforms.tArt.value = this.art.art;
    this.thinMat.uniforms.tArt.value = this.art.art;
    const u = this.resolveMat.uniforms;
    u.tArt.value = this.art.art;
    u.uLine.value.fromArray(rig.model.model.sprite.line);
  }

  /** Keep the scene hook in place (call once a frame); false while there is nothing to draw. */
  track(show: boolean): void {
    let root: THREE.Object3D = this.quad;
    while (root.parent) root = root.parent;
    const scene = (root as THREE.Scene).isScene ? (root as THREE.Scene) : null;
    if (scene !== this.scene) {
      if (this.scene) figures.get(this.scene)?.delete(this);
      this.scene = scene;
      if (scene) {
        hook(scene);
        let set = figures.get(scene);
        if (!set) figures.set(scene, (set = new Set()));
        set.add(this);
      }
    }
    const some = !!this.rig || !!this.stand;
    this.quad.visible = show && some && this.ready;
    this.ready = false;
    this.snapped = false;
    this.want = show && some;
  }

  /** This frame's snap (see `snap`) if this figure is drawn under `of` (its group) and has drawn; else null. */
  snapUnder(of: THREE.Object3D): THREE.Vector2 | null {
    if (!this.snapped) return null;
    for (let o: THREE.Object3D | null = this.frame; o; o = o.parent) if (o === of) return this.snap;
    return null;
  }
  private want = false;

  /** Whether this render should make a tile: wanted, and nothing above it hidden. */
  shown(): boolean {
    if (!this.want || !(this.rig || this.stand) || !this.frame) return false;
    for (let o: THREE.Object3D | null = this.frame; o; o = o.parent) if (!o.visible) return false;
    return true;
  }

  /** Start building this pass's programs (all figures share them) without waiting for them. */
  warm(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): void {
    const passes = new THREE.Group();
    for (const mat of [this.tileMat, this.maskMat, this.thinMat, this.resolveMat, this.standMat]) {
      const m = new THREE.Mesh(quadGeo, mat);
      m.frustumCulled = false;
      passes.add(m);
    }
    const keepTarget = renderer.getRenderTarget(), keepFace = renderer.getActiveCubeFace(), keepMip = renderer.getActiveMipmapLevel();
    try {
      // (as they are drawn: into a float target of their own, and the composite into the scene's)
      renderer.setRenderTarget(this.raw);
      void renderer.compileAsync(passes, unitCam).catch(() => undefined);
      renderer.setRenderTarget(keepTarget, keepFace, keepMip);
      void renderer.compileAsync(this.quad, camera, scene).catch(() => undefined);
    } catch {
      /* compiling ahead is only a head start */
    }
    renderer.setRenderTarget(keepTarget, keepFace, keepMip);
  }

  /** Make this frame's tile for `camera` (from the scene's onBeforeRender). */
  draw(renderer: THREE.WebGLRenderer, sceneCamera: THREE.Camera, target: THREE.WebGLRenderTarget | null): void {
    if (!this.rig) {
      this.drawStand(renderer, sceneCamera, target);
      return;
    }
    const rig = this.rig, frame = this.frame!, art = this.art!;
    lastRenderer = renderer;
    const vp = renderer.getCurrentViewport(tmpV4);
    frame.updateWorldMatrix(true, false);
    // A perspective camera sees a figure off the middle of the picture from the side and from above (one at the
    // bottom corner of a room from well round and high over it); a sprite looks the same anywhere on the screen.
    // So the figure is drawn by the scene camera slid sideways, still turned the same way, until it looks
    // straight down its middle at the figure, with its lens shifted to keep the figure on the same spot of screen
    // at the same size and depth.
    let camera = sceneCamera;
    if ((sceneCamera as THREE.PerspectiveCamera).isPerspectiveCamera) {
      const sq = this.square;
      const at = tmpV.set(0, MID_Y, 0).applyMatrix4(frame.matrixWorld);
      const fwd = tmpV3.set(0, 0, -1).transformDirection(sceneCamera.matrixWorld);
      const ahead = tmpV2.setFromMatrixPosition(sceneCamera.matrixWorld).sub(at).negate().dot(fwd); // how far in front, along its middle
      if (ahead > 1e-3) {
        const ndc = tmpV4b.copy(at).applyMatrix4(sceneCamera.matrixWorldInverse).applyMatrix4(sceneCamera.projectionMatrix);
        sq.matrixWorld.copy(sceneCamera.matrixWorld).setPosition(at.sub(fwd.multiplyScalar(ahead)));
        sq.matrixWorldInverse.copy(sq.matrixWorld).invert();
        sq.projectionMatrix.makeTranslation(ndc.x, ndc.y, 0).multiply(sceneCamera.projectionMatrix);
        sq.projectionMatrixInverse.copy(sq.projectionMatrix).invert();
        camera = sq;
      }
    }
    // the island's low-res pictures mark their targets' textures: { userData: { pixelArt: true } }
    const into = renderer.getRenderTarget() ?? target;
    const pixelArt = !!into?.texture?.userData?.pixelArt;
    // there the island draws its own outline round what it draws; this figure has its own (alpha < 0.5: none)
    (this.quad.material as THREE.ShaderMaterial).uniforms.uAlpha.value = pixelArt ? 0.25 : 1;
    // (a target marked { ghost: false } wants no see-through ghost: a room's pixel picture, view3d/roomgrid.ts)
    this.ghost.visible = pixelArt && into?.texture?.userData?.ghost !== false;
    const vox = tmpV.setFromMatrixColumn(frame.matrixWorld, 0).length();
    const viewProj = tmpVP.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const mid = tmpV2.set(0, MID_Y, 0).applyMatrix4(frame.matrixWorld);
    const midDist = -tmpV.copy(mid).applyMatrix4(camera.matrixWorldInverse).z;
    const midPx = toPixels(mid, viewProj, vp, tmpV3.set(0, 0, 0)).clone();
    const side = tmpV.setFromMatrixColumn(camera.matrixWorld, 0).normalize().multiplyScalar(vox).add(mid);
    let k = Math.abs(toPixels(side, viewProj, vp, tmpV).x - midPx.x);
    if (!(k > 1e-3 && k < 1e4) || !(midDist > 0)) {
      this.quad.visible = false;
      return;
    }
    // one sprite pixel is one pixel of the pixel-art picture: a texel of it, or the texels it marks (a room's, roomgrid.ts)
    if (pixelArt) k = texelsOf(into);

    // where the camera is, seen from the figure: how high it looks down from, and which way round
    tmpInv.copy(frame.matrixWorld).invert();
    const eye = tmpV.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(tmpInv).sub(tmpV2.set(0, MID_Y, 0));
    const look = Math.atan2(eye.y, Math.hypot(eye.x, eye.z));
    const around = Math.atan2(eye.x, eye.z) - rig.yaw;
    // the view shown: the one looking from nearest the camera, kept until the camera is well past half way to the
    // next (a figure seen from a diagonal shows one view, not two, and does not flicker between them)
    const nearest = ((Math.round(-around / QUARTER) % 4) + 4) % 4; // 0 F, 1 R, 2 B, 3 L
    const off = (v: number): number => Math.abs(wrap(around + v * QUARTER));
    let facing = this.view;
    // turning about (toward the view across from the one shown): it goes straight over to that one once it is more
    // than half way round, as a sprite turns, never through the side view between (a profile flickering past for a
    // few frames, its eye a different pixel in each)
    const goal = Number.isFinite(rig.goal) ? ((Math.round(-(around + rig.yaw - rig.goal) / QUARTER) % 4) + 4) % 4 : -1;
    let held = false;
    if (facing < 0) facing = nearest;
    else if (goal >= 0 && (goal === facing || (goal - facing + 4) % 4 === 2) && Math.abs(wrap(rig.goal - rig.yaw)) > 0.2) {
      // (and once over, it keeps that view for the rest of the turn)
      held = true;
      if (goal !== facing && off(goal) < off(facing)) facing = goal;
    } else if (off(facing) > QUARTER / 2 + HOLD) facing = nearest;
    this.view = facing;
    // and it turns with the camera all the way, so the camera always looks along it: every texel lands on one
    // pixel of it, and its rows run level across the figure. The figure itself is seen at most SWING off that
    // view: past it (a turn on the spot half done, a heading half way between two views, a camera swung well
    // round) it is drawn turned toward the camera by the rest, so a view is never laid on a body seen far off its
    // own side (an arm's side, a hand's sole stretched into bars of ink, a face torn across); at the swap the
    // whole figure changes view at once, as a sprite turns.
    const full = wrap(around + facing * QUARTER);
    // (turning about, the view does not swing with the body at all, or a profile turned toward the camera shows its
    // face as a sliver: it is drawn as it will stand once round, and flips over half way; and once the view shown is
    // the one it is turning to, it is drawn as it will stand until the turn is done, not swung back to the body's
    // angle for the last few frames, a jump of a pixel or two after the flip)
    const turn = Math.max(-SWING, Math.min(SWING, held || goal === facing ? wrap(around + rig.yaw - rig.goal + goal * QUARTER) : full));
    const twist = full - turn;
    const tu = this.tileMat.uniforms;
    tu.uTurn.value.set(Math.cos(turn), Math.sin(turn));
    const n = VIEW_N[facing], r = VIEW_R[facing];
    const fa = this.fitAt;
    if (facing !== fa.view || !(Math.abs(look - fa.look) < 0.003) || !(Math.abs(turn - fa.turn) < 0.01)) {
      fa.view = facing;
      fa.look = look;
      fa.turn = turn;
      // the view's line of sight in the figure's rest frame, and how low and high the figure reaches up it
      const ct = Math.cos(turn), st = Math.sin(turn);
      const nx = n[0] * ct + n[2] * st, nz = -n[0] * st + n[2] * ct;
      const cl = Math.cos(look), sl = Math.sin(look);
      fa.sight.set(nx * cl, sl, nz * cl).normalize();
      // (the reach is the view's own, square on: a figure turned a little off it keeps the sprite's rows where they
      // are, its feet on the same row and its head no lower, instead of the whole picture shrinking to the turned
      // head's back corner)
      span(art.low, n[0], n[2], cl, sl, tmpSpan);
      span(art.high, n[0], n[2], cl, sl, tmpSpan2);
      // drawn as tall as the sprite: its top row on the top of the head, the row under its soles under the soles
      const tall = tmpSpan2.hi - tmpSpan.lo, rows = art.foot[facing] - art.top[facing];
      this.fit = tall > 4 && rows > 4 ? Math.min(FIT_MAX, Math.max(FIT_MIN, rows / tall)) : 1;
      this.row = art.foot[facing] + this.fit * tmpSpan.lo;
      tu.uView.value = facing;
      tu.uAxisN.value.fromArray(n);
      tu.uAxisR.value.fromArray(r);
      tu.uLook.value.set(this.fit * cl, this.fit * sl);
      tu.uRow.value = this.row;
    }
    const fit = this.fit, cF = this.fit * Math.cos(look), sF = this.fit * Math.sin(look);
    // the tile's grid on the sprite's grid: a row border of the view, on the figure's middle line
    const r0 = this.row;
    const yRef = cF > 0.05 ? (r0 - Math.round(r0 - MID_Y * cF)) / cF : MID_Y;
    const feetY = toPixels(tmpFeet.setFromMatrixPosition(frame.matrixWorld), viewProj, vp, tmpFeet).y;
    const refPx = toPixels(tmpV.set(0, yRef, 0).applyMatrix4(frame.matrixWorld), viewProj, vp, tmpV).clone();
    // the view's across and up, as the screen draws them at the reference
    const spin = rig.yaw + full, cs = Math.cos(spin), sn = Math.sin(spin);
    const c = Math.cos(look), sl = Math.sin(look);
    const acrossPx = toPixels(tmpV3.set(r[0] * cs + r[2] * sn, yRef, -r[0] * sn + r[2] * cs).applyMatrix4(frame.matrixWorld), viewProj, vp, tmpV3).sub(refPx);
    const nx0 = n[0] * cs + n[2] * sn, nz0 = -n[0] * sn + n[2] * cs;
    const upPx = toPixels(tmpV2.set(-nx0 * sl, yRef + c, -nz0 * sl).applyMatrix4(frame.matrixWorld), viewProj, vp, tmpV2).sub(refPx);
    // off the middle of a perspective picture a figure's upright leans; a sprite's never does: the tile is
    // sheared about the feet so the figure stands straight up the screen, still on its spot of floor; and it is
    // drawn as tall as the sprite, from the feet up
    const lean = upPx.y > 1e-6 ? Math.max(-0.5, Math.min(0.5, upPx.x / upPx.y)) : 0;
    acrossPx.x -= lean * acrossPx.y;
    acrossPx.y *= fit;
    upPx.x = 0;
    upPx.y *= fit;
    refPx.x -= lean * (refPx.y - feetY);
    refPx.y = feetY + (refPx.y - feetY) * fit;
    midPx.x -= lean * (midPx.y - feetY);
    midPx.y = feetY + (midPx.y - feetY) * fit;
    const la = Math.hypot(acrossPx.x, acrossPx.y), lu = Math.hypot(upPx.x, upPx.y);
    if (la > 1e-6 && lu > 1e-6) {
      tu.uSquare.value.set(acrossPx.x / la, upPx.x / lu, yRef * cF, acrossPx.y / la);
      tu.uSquareY.value = upPx.y / lu;
    } else {
      tu.uSquare.value.set(1, 0, yRef * cF, 0);
      tu.uSquareY.value = 1;
    }
    // the tile's lower left corner (pixels): centred on the figure, with the reference on a texel corner
    const ox0 = refPx.x - Math.round((refPx.x - (midPx.x - (TW / 2) * k)) / k) * k;
    const oy0 = refPx.y - Math.round((refPx.y - (midPx.y - (TH / 2) * k)) / k) * k;
    // on a pixel-art target the corner sits on its pixel grid, and the figure moves with it by the remainder
    const ox = pixelArt ? Math.round(ox0) : ox0, oy = pixelArt ? Math.round(oy0) : oy0;
    this.snap.set(ox - ox0, oy - oy0);
    this.snapped = true;
    const nxc = (ox - vp.x) / vp.z * 2 - 1, nyc = (oy - vp.y) / vp.w * 2 - 1;
    const hw = (TW * k) / vp.z, hh = (TH * k) / vp.w; // half the tile, in clip units
    const sx = ((ox - ox0) / vp.z) * 2, sy = ((oy - oy0) / vp.w) * 2;
    // the tile's camera: the scene camera, framed on the tile's patch of screen
    const cx = nxc + hw, cy = nyc + hh;
    tmpM.set(1 / hw, 0, 0, (sx - cx) / hw, 0, 1 / hh, 0, (sy - cy) / hh, 0, 0, 1, 0, 0, 0, 0, 1);
    const shear = (lean * vp.w) / vp.z, y0 = ((feetY - vp.y) / vp.w) * 2 - 1; // in clip units
    tmpM.multiply(tmpM4.set(1, -shear, 0, shear * y0, 0, fit, 0, (1 - fit) * y0, 0, 0, 1, 0, 0, 0, 0, 1));
    this.cam.projectionMatrix.multiplyMatrices(tmpM, camera.projectionMatrix);
    this.cam.projectionMatrixInverse.copy(this.cam.projectionMatrix).invert();
    this.cam.matrixWorld.copy(camera.matrixWorld);
    this.cam.matrixWorldInverse.copy(camera.matrixWorldInverse);
    tu.uMid.value = midDist;
    tu.uVoxel.value = vox;
    // the head and body: a small turn, nod or tilt (glancing about, breathing, the sway of a walk) leaves the pixels
    // where they are, as a sprite would; a big one (swimming, sitting back) takes them with it
    rig.turn.rotation.y = rig.yaw + twist; // (just for the tile: put back below)
    // (and the whole figure's lean into a turn and its squash and stretch are left out of the picture: tipped or
    // squashed, the sprite laid on it is resampled, its level rows break into steps and a row of hair or face drops
    // out for a few frames; a sprite never leans or squashes, it is redrawn)
    const bank = rig.turn.rotation.z;
    keepScale.copy(rig.turn.scale);
    rig.turn.rotation.z = 0;
    rig.turn.scale.set(1, 1, 1);
    // (a stride seen end on, walking toward or away from the camera, is drawn shorter: put back below)
    rig.stride(facing % 2 === 0 ? END_ON : 1);
    rig.root.updateWorldMatrix(false, true);
    const keeps = tu.uKeep.value as THREE.Matrix3[], keepRows = tu.uKeepRow.value as THREE.Matrix3[];
    const flats = tu.uFlat.value as number[], rowOffs = tu.uRowOff.value as THREE.Vector3[];
    const moved = this.resolveMat.uniforms.uMoved.value as number[];
    const unswing = tu.uUnswing.value as THREE.Matrix3[], slides = tu.uSlide.value as THREE.Vector3[], slideW = tu.uSlideW.value as number[];
    const sights = tu.uSight.value as THREE.Vector3[];
    for (const m of rig.meshes) {
      const id = Math.round(m.geometry.getAttribute("part").getX(0));
      keeps[id].identity();
      keepRows[id].identity();
      rowOffs[id].set(0, 0, 0);
      flats[id] = 0;
      moved[id] = 0;
      slideW[id] = 0;
      sights[id].copy(fa.sight);
      if (id !== PART_ID.head && id !== PART_ID.torso) {
        // a limb is laid flat while it swings as in a walk; raised far (a throw, a stroke, legs out on a seat) it
        // keeps its depth, or it would shrink to a sliver
        const q = m.parent!.quaternion;
        const swing = 2 * Math.acos(Math.min(1, Math.abs(q.w)));
        const w = (flats[id] = 1 - smooth01(FLAT_TO[0], FLAT_TO[1], swing));
        // (off its place by half a pixel or more at its far end. Not for the figure seen turned a little off its view:
        // standing still, every part of it still shows the sprite pixel the camera looks at there, so the pixels the
        // sprite drew for the arm are still the arm's, wherever it now lies; filled in, the hand was painted out)
        moved[id] = swing * art.ends[id].length() > 0.45 ? 1 : 0;
        const leg = id === PART_ID.leg0 || id === PART_ID.leg1;
        if (leg && w > 0) {
          // A leg in a stride is not turned about the hip but sheared: each row of it slid forward or back as far as
          // the swing takes that row, the rows and the sole kept level, as a pixel artist draws a step (a parallelogram
          // under the coat). Turned, its sole tipped with it: the front foot's toe rose two rows, its sole and shoe
          // rows were cut off along the slant and it showed as a raised block of outline beside the coat.
          twQ.set(q.x, 0, 0, q.w);
          if (twQ.lengthSq() < 1e-9) twQ.identity();
          else twQ.normalize();
          const a = 2 * Math.atan2(twQ.x, twQ.w);
          // (q = swing * rest; the leg wears q^-1 * shear * swing^-1 * q under q: in its parent's frame, the rest pose sheared)
          unQ.copy(twQ).invert().multiply(q);
          tmpM.makeRotationFromQuaternion(unQ);
          tmpM.premultiply(tmpM4.set(1, 0, 0, 0, 0, 1, 0, 0, 0, Math.sin(a), 1, 0, 0, 0, 0, 1));
          tmpM.premultiply(tmpM4.makeRotationFromQuaternion(idQ.copy(q).invert()));
          unswing[id].setFromMatrix4(tmpM);
          slides[id].set(0, 0, 0);
          slideW[id] = w;
          // (as drawn it hangs as it would with its swing undone, as a slid arm does: unQ = q^-1 swing^-1 q)
          unQ.premultiply(idQ.copy(q).invert());
        }
        // A leg is laid flat across the line of sight as it hangs now, not as it hangs at rest: laid flat at rest and
        // then swung, it is a card cut short by the view's slant (to cos² of it), so the planted foot went back only
        // that share of a step and the figure skated; laid flat as it hangs, it sits where the leg is, its foot planted
        if (leg) {
          relQ.identity();
          for (let o: THREE.Object3D | null = m; o && o !== rig.root.children[0]; o = o.parent) relQ.premultiply(o.quaternion);
          if (slideW[id] > 0) relQ.multiply(unQ);
          sights[id].applyQuaternion(relQ.invert());
        }
        if (w > 0) {
          // An arm swinging forward and back as in a walk is slid instead, whole, as far as the swing takes its hand:
          // the sprite's arm moved a pixel forward or back as a block, as a pixel artist draws a step, its hand and
          // sleeve as drawn. (Turned about the shoulder, its columns sheared into a stair, the hand narrowed to one
          // pixel or doubled, and its top row of sleeve left the arm's skin under the collar.) Only the swing about
          // the shoulder's across axis: an arm held out from the side still turns (slid, it would leave the shoulder).
          if (id === PART_ID.arm0 || id === PART_ID.arm1) {
            const end = art.ends[id];
            twQ.set(q.x, 0, 0, q.w);
            if (twQ.lengthSq() < 1e-9) twQ.identity();
            else twQ.normalize();
            // (the swing is q's turn about x, outermost: q = swing * rest, so the arm wears q^-1 swing^-1 q under q)
            unQ.copy(q).invert().multiply(twQ.invert()).multiply(q);
            slideW[id] = w;
            unswing[id].setFromMatrix4(tmpM4.makeRotationFromQuaternion(unQ));
            slides[id].copy(end).sub(tmpV4b.copy(end).applyQuaternion(unQ));
          }
          // and its pixels do not turn with it (a leg, or what is left of an arm's turn once its swing is slid): each
          // row of it stays a row of the sprite, counted from its far end (the hand, the sole), and slides along with
          // the limb. (Turned, a hand's pixels scatter into a blot with ink inside it; lifted toward the camera, the
          // sole's outline stretches into bars.)
          relQ.identity();
          for (let o: THREE.Object3D | null = m; o && o !== rig.root.children[0]; o = o.parent) relQ.premultiply(o.quaternion);
          if (slideW[id] > 0) relQ.multiply(unQ);
          idQ.identity().slerp(relQ, w);
          keepRows[id].setFromMatrix4(tmpM4.makeRotationFromQuaternion(idQ));
          const end = art.ends[id];
          rowOffs[id].copy(end).sub(tmpV4b.copy(end).applyMatrix3(keepRows[id]));
        }
        continue;
      }
      relQ.identity();
      for (let o: THREE.Object3D | null = m; o && o !== rig.root.children[0]; o = o.parent) relQ.premultiply(o.quaternion);
      tmpE.setFromQuaternion(relQ, "YXZ");
      const pitch = tmpE.x * (1 - smooth01(KEEP_NOD[0], KEEP_NOD[1], Math.abs(tmpE.x)));
      const roll = tmpE.z * (1 - smooth01(KEEP_NOD[0], KEEP_NOD[1], Math.abs(tmpE.z)));
      const yaw = tmpE.y * (1 - smooth01(KEEP_TURN[0], KEEP_TURN[1], Math.abs(tmpE.y)));
      keeps[id].setFromMatrix4(tmpM4.makeRotationFromEuler(tmpE.set(pitch, yaw, roll, "YXZ")));
      keepRows[id].copy(keeps[id]);
    }
    // each part's grid on the tile's: where the view puts its joint, and where the tile has it, to whole texels
    // (its pixels land whole, sampled through their middles, so a breath or a bob moves a part a whole pixel at a
    // time and a hair of perspective between the head and the hips never splits a row)
    const sq = tu.uSquare.value as THREE.Vector4, sqY = tu.uSquareY.value as number;
    const tc = Math.cos(turn), ts = Math.sin(turn);
    const snaps = tu.uSnap.value as THREE.Vector2[], paras = tu.uPara.value as THREE.Vector2[];
    // An arm or leg stands off the figure's upright (the near arm of a side view, a leg either side), so drawn turned
    // it slides across the body: the far arm comes out from behind, the legs cross, a hand moves off its sleeve onto
    // the shirt's stripe, while the body under it, which shows the pixels the camera looks at, shows the hand's.
    // Each arm and leg is moved back (across the screen, not in depth) to where its joint is with the figure square
    // on to the view, and wears its pixels turned about that joint: it keeps its own place in the view, as a sprite
    // drawn a little turned keeps its arms and legs, and only the outline of the head and body turns.
    paraInv.copy(rig.root.matrixWorld).invert();
    paraRot.makeRotationY(turn);
    // A leg seen from the side stands behind the other: it sits as high on the screen as its depth behind the near
    // one makes it (two rows or so from the rooms' and the island's height), its sole floating above the near sole's
    // row and its pixels taken from the coat above, where the view has the near leg's place. A sprite draws both
    // feet on one baseline. So the far leg is drawn level with the near one: moved toward the camera, on the screen
    // and where it looks its pixels up, as far as it stands behind the near leg (its depth is then taken half a voxel
    // behind the near leg's, still under it in the tile). Seen from the front the legs stand side by side: no move.
    const levels = tu.uLevel.value as THREE.Vector3[], levelZ = tu.uLevelZ.value as number[];
    let nearLeg = -Infinity;
    for (const m of rig.meshes) {
      const id = Math.round(m.geometry.getAttribute("part").getX(0));
      levels[id].set(0, 0, 0);
      levelZ[id] = 0;
      if (id !== PART_ID.leg0 && id !== PART_ID.leg1) continue;
      const posAt = m.geometry.getAttribute("position"), rest = m.geometry.getAttribute("rest");
      nearLeg = Math.max(nearLeg, (rest.getX(0) - posAt.getX(0)) * n[0] + (rest.getZ(0) - posAt.getZ(0)) * n[2]);
    }
    for (const m of rig.meshes) {
      const id = Math.round(m.geometry.getAttribute("part").getX(0));
      if (id !== PART_ID.leg0 && id !== PART_ID.leg1) continue;
      const posAt = m.geometry.getAttribute("position"), rest = m.geometry.getAttribute("rest");
      const lift = nearLeg - ((rest.getX(0) - posAt.getX(0)) * n[0] + (rest.getZ(0) - posAt.getZ(0)) * n[2]);
      if (!(lift > 0.05)) continue;
      levels[id].set(n[0] * lift, 0, n[2] * lift);
      const o = paraA.set(0, 0, 0).applyMatrix4(rig.root.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
      const s = paraB.set(nx0 * lift, 0, nz0 * lift).applyMatrix4(rig.root.matrixWorld).applyMatrix4(camera.matrixWorldInverse).sub(o);
      levelZ[id] = Math.max(0, s.z - 0.5 * vox);
    }
    for (const m of rig.meshes) {
      const id = Math.round(m.geometry.getAttribute("part").getX(0));
      const posAt = m.geometry.getAttribute("position"), rest = m.geometry.getAttribute("rest");
      const lv = levels[id];
      const rx = rest.getX(0) - posAt.getX(0) + lv.x, ry = rest.getY(0) - posAt.getY(0), rz = rest.getZ(0) - posAt.getZ(0) + lv.z;
      const limb = id >= PART_ID.arm0 && id <= PART_ID.leg1;
      // (the joint as the turned view sees it; an arm's or leg's as the square-on view does)
      const hx = limb ? rx : rx * tc - rz * ts, hz = limb ? rz : rx * ts + rz * tc;
      // (an arm slid instead of swung: its joint goes with the slide)
      const joint = slideW[id] > 0 ? paraJ.copy(slides[id]).multiplyScalar(slideW[id]).applyMatrix4(m.matrixWorld) : paraJ.setFromMatrixPosition(m.matrixWorld);
      paras[id].set(0, 0);
      if (limb) {
        // (a far leg drawn level with the near one: lv, in the rest frame, is along the view's line, as nx0, nz0 is
        // in the square-on figure's)
        const lift = lv.x * n[0] + lv.z * n[2];
        const v0 = paraA.copy(joint).applyMatrix4(paraInv).applyMatrix4(paraRot).add(tmpV4b.set(nx0 * lift, 0, nz0 * lift)).applyMatrix4(rig.root.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
        const vt = paraB.copy(joint).applyMatrix4(camera.matrixWorldInverse);
        paras[id].set(v0.x - vt.x, v0.y - vt.y);
        joint.copy(vt.setX(v0.x).setY(v0.y)).applyMatrix4(camera.matrixWorld);
      }
      const at = toPixels(joint, viewProj, vp, tmpV);
      const tx = (at.x - lean * (at.y - feetY) - ox0) / k, ty = (feetY + (at.y - feetY) * fit - oy0) / k;
      const across = hx * r[0] + hz * r[2], up = ry * cF - (hx * n[0] + hz * n[2]) * sF - sq.z;
      cfs[id] = across * sq.x + up * sq.y + 8 - tx;
      rfs[id] = this.row - sq.z - (across * sq.w + up * sqY) + ty;
    }
    // a part that has hardly moved off its place on the body keeps the body's grid: the sprite stays whole, row for
    // row (rounded apart, a breath or the bob of a walk slid the head a pixel down over the collar, or a hand a
    // pixel off its sleeve, and back, every few frames)
    const tor = PART_ID.torso;
    for (const m of rig.meshes) {
      const id = Math.round(m.geometry.getAttribute("part").getX(0));
      const lock = id !== tor && Math.abs(cfs[id] - cfs[tor]) < LOCK && Math.abs(rfs[id] - rfs[tor]) < LOCK;
      snaps[id].set(Math.round(lock ? cfs[tor] : cfs[id]) - cfs[id], Math.round(lock ? rfs[tor] : rfs[id]) - rfs[id]);
    }

    // draw: the rig wearing its sprite, then the mask and outline passes
    const keepTarget = renderer.getRenderTarget(), keepFace = renderer.getActiveCubeFace(), keepMip = renderer.getActiveMipmapLevel();
    renderer.getClearColor(clearKeep);
    const keepAlpha = renderer.getClearAlpha(), keepAuto = renderer.autoClear;
    const shadowMat = rig.meshes[0].material;
    for (const m of rig.meshes) m.material = this.tileMat;
    renderer.autoClear = true;
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(this.raw);
    renderer.render(rig.root, this.cam);
    for (const m of rig.meshes) m.material = shadowMat;
    rig.turn.rotation.y = rig.yaw;
    rig.turn.rotation.z = bank;
    rig.turn.scale.copy(keepScale);
    rig.stride(1);
    rig.root.updateWorldMatrix(false, true);
    (this.quad.material as THREE.ShaderMaterial).uniforms.uOcc.value = !pixelArt && this.occlude(renderer, sceneCamera, cx, cy, hw, hh) ? 1 : 0;
    renderer.setRenderTarget(this.mask);
    renderer.render(this.maskQuad, unitCam);
    renderer.setRenderTarget(this.thin);
    renderer.render(this.thinQuad, unitCam);
    this.resolveMat.uniforms.uBlink.value = rig.blink;
    this.resolveMat.uniforms.uPet.value = this.maskMat.uniforms.uPet.value = rig.isPet ? 1 : 0;
    renderer.setRenderTarget(this.tile);
    renderer.render(this.resolve, unitCam);
    renderer.setRenderTarget(keepTarget ?? target, keepFace, keepMip);
    renderer.setClearColor(clearKeep, keepAlpha);
    renderer.autoClear = keepAuto;

    // the composite: the tile's patch of screen, in clip space
    const cu = (this.quad.material as THREE.ShaderMaterial).uniforms;
    cu.uOrigin.value.set(ox, oy);
    cu.uK.value = k;
    cu.uMid.value = midDist;
    cu.uVoxel.value = vox;
    const e = camera.projectionMatrix.elements;
    cu.uProjZ.value.set(e[10], e[14], e[11], e[15]);
    const pos = this.quad.geometry.getAttribute("position") as THREE.BufferAttribute;
    pos.setXYZ(0, nxc, nyc, 0);
    pos.setXYZ(1, nxc + 2 * hw, nyc, 0);
    pos.setXYZ(2, nxc + 2 * hw, nyc + 2 * hh, 0);
    pos.setXYZ(3, nxc, nyc + 2 * hh, 0);
    pos.needsUpdate = true;
    this.dist = midDist;
    this.vox = vox;
    // (the figure itself: about 11 texels either side of its middle, from under its soles to over its head)
    this.box[0] = midPx.x - 11 * k;
    this.box[2] = midPx.x + 11 * k;
    this.box[1] = feetY - 2 * k;
    this.box[3] = feetY + 36 * k;
    this.ready = true;
    this.quad.visible = true;
  }

  /** The flat sprite standing in (no rig yet): its frame, upright, a texel to an art pixel, feet on the figure's spot. */
  /**
   * In a room the figure's texels do not fall on the grid of the room's art: where a cabinet's stepped edge
   * crossed one, the hardware's depth test cut it, leaving a sliver of the figure a pixel or two wide (a white line,
   * a red-brown triangle of shoe) beside the edge. So the scene's depth is drawn over the tile's patch of screen,
   * four pixels to a texel, with the figures left out, and the composite hides a texel half or more behind it whole.
   * (cx, cy, hw, hh: the patch's middle and half size, in the scene camera's clip units.)
   */
  private occlude(renderer: THREE.WebGLRenderer, sceneCamera: THREE.Camera, cx: number, cy: number, hw: number, hh: number): boolean {
    const scene = this.scene;
    if (!scene || !(hw > 0) || !(hh > 0)) return false;
    const oc = this.occCam;
    // the scene camera, its picture cropped to the patch (the hooks of the room's turning cards read its position)
    oc.position.copy(sceneCamera.position);
    oc.quaternion.copy(sceneCamera.quaternion);
    oc.scale.copy(sceneCamera.scale);
    oc.matrixWorld.copy(sceneCamera.matrixWorld);
    oc.matrixWorldInverse.copy(sceneCamera.matrixWorldInverse);
    oc.projectionMatrix.set(1 / hw, 0, 0, -cx / hw, 0, 1 / hh, 0, -cy / hh, 0, 0, 1, 0, 0, 0, 0, 1).multiply(sceneCamera.projectionMatrix);
    oc.projectionMatrixInverse.copy(oc.projectionMatrix).invert();
    oc.layers.mask = sceneCamera.layers.mask;
    const hidden: THREE.Object3D[] = [];
    for (const f of figures.get(scene) ?? []) {
      if (!f.quad.visible) continue;
      f.quad.visible = false;
      hidden.push(f.quad);
    }
    // (inside the scene's own draw: its matrices are set, its shadows are drawn by that draw, and its hook (this)
    // is not run again)
    const hookKeep = scene.onBeforeRender, autoKeep = scene.matrixWorldAutoUpdate;
    const sm = renderer.shadowMap, smAuto = sm.autoUpdate, smNeeds = sm.needsUpdate;
    scene.onBeforeRender = noSceneHook;
    scene.matrixWorldAutoUpdate = false;
    sm.autoUpdate = false;
    sm.needsUpdate = false;
    try {
      renderer.setRenderTarget(this.occ);
      renderer.render(scene, oc);
    } finally {
      sm.autoUpdate = smAuto;
      sm.needsUpdate = smNeeds;
      scene.matrixWorldAutoUpdate = autoKeep;
      scene.onBeforeRender = hookKeep;
      for (const q of hidden) q.visible = true;
    }
    return true;
  }

  private drawStand(renderer: THREE.WebGLRenderer, camera: THREE.Camera, target: THREE.WebGLRenderTarget | null): void {
    const frame = this.frame!, st = this.stand!;
    lastRenderer = renderer;
    const vp = renderer.getCurrentViewport(tmpV4);
    frame.updateWorldMatrix(true, false);
    const into = renderer.getRenderTarget() ?? target;
    const pixelArt = !!into?.texture?.userData?.pixelArt;
    const cu = (this.quad.material as THREE.ShaderMaterial).uniforms;
    cu.uAlpha.value = pixelArt ? 0.25 : 1;
    cu.uOcc.value = 0;
    this.ghost.visible = pixelArt && into?.texture?.userData?.ghost !== false;
    const vox = tmpV.setFromMatrixColumn(frame.matrixWorld, 0).length();
    const viewProj = tmpVP.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const mid = tmpV2.set(0, MID_Y, 0).applyMatrix4(frame.matrixWorld);
    const midDist = -tmpV.copy(mid).applyMatrix4(camera.matrixWorldInverse).z;
    const midPx = toPixels(mid, viewProj, vp, tmpV3).clone();
    const side = tmpV.setFromMatrixColumn(camera.matrixWorld, 0).normalize().multiplyScalar(vox).add(mid);
    let k = Math.abs(toPixels(side, viewProj, vp, tmpV).x - midPx.x);
    const feet = toPixels(tmpFeet.setFromMatrixPosition(frame.matrixWorld), viewProj, vp, tmpFeet);
    if (!(k > 1e-3 && k < 1e4) || !(midDist > 0)) {
      this.quad.visible = false;
      return;
    }
    if (pixelArt) k = texelsOf(into);
    // the sprite's middle column over the feet, the soles on the tile's row MID_Y under its middle (as a figure's)
    let ox = feet.x - (TW / 2) * k, oy = feet.y - (STAND_TOP - 30) * k;
    if (pixelArt) {
      this.snap.set(Math.round(ox) - ox, Math.round(oy) - oy);
      ox = Math.round(ox);
      oy = Math.round(oy);
    } else this.snap.set(0, 0);
    this.snapped = true;
    const keepTarget = renderer.getRenderTarget(), keepFace = renderer.getActiveCubeFace(), keepMip = renderer.getActiveMipmapLevel();
    renderer.getClearColor(clearKeep);
    const keepAlpha = renderer.getClearAlpha(), keepAuto = renderer.autoClear;
    renderer.autoClear = true;
    renderer.setClearColor(0x000000, 0);
    const su = this.standMat.uniforms;
    su.tSprite.value = st.tex;
    su.uCell.value.copy(st.cell);
    su.uRaw.value = 1;
    renderer.setRenderTarget(this.raw);
    renderer.render(this.standQuad, unitCam);
    su.uRaw.value = 0;
    renderer.setRenderTarget(this.tile);
    renderer.render(this.standQuad, unitCam);
    renderer.setRenderTarget(keepTarget ?? target, keepFace, keepMip);
    renderer.setClearColor(clearKeep, keepAlpha);
    renderer.autoClear = keepAuto;
    cu.uOrigin.value.set(ox, oy);
    cu.uK.value = k;
    cu.uMid.value = midDist;
    cu.uVoxel.value = vox;
    const e = camera.projectionMatrix.elements;
    cu.uProjZ.value.set(e[10], e[14], e[11], e[15]);
    const nxc = ((ox - vp.x) / vp.z) * 2 - 1, nyc = ((oy - vp.y) / vp.w) * 2 - 1;
    const hw = (TW * k) / vp.z, hh = (TH * k) / vp.w;
    const pos = this.quad.geometry.getAttribute("position") as THREE.BufferAttribute;
    pos.setXYZ(0, nxc, nyc, 0);
    pos.setXYZ(1, nxc + 2 * hw, nyc, 0);
    pos.setXYZ(2, nxc + 2 * hw, nyc + 2 * hh, 0);
    pos.setXYZ(3, nxc, nyc + 2 * hh, 0);
    pos.needsUpdate = true;
    this.view = -1;
    this.dist = midDist;
    this.vox = vox;
    this.box[0] = feet.x - 9 * k;
    this.box[2] = feet.x + 9 * k;
    this.box[1] = feet.y - 2 * k;
    this.box[3] = feet.y + 32 * k;
    this.ready = true;
    this.quad.visible = true;
  }

  /** Dev: the last tile, texel by texel from the bottom row up: the sprite pixel each texel shows (-1 none) and its colour. */
  _read(): { pixel: number[]; rgba: number[]; info: number[] } | null {
    const r = lastRenderer;
    if (!r) return null;
    const half = new Uint16Array(TW * TH * 4);
    const out = { pixel: [] as number[], rgba: [] as number[], info: [] as number[] };
    r.readRenderTargetPixels(this.raw, 0, 0, TW, TH, half);
    for (let i = 0; i < TW * TH; i++) {
      const a = THREE.DataUtils.fromHalfFloat(half[i * 4 + 3]);
      out.pixel.push(a > 0.5 ? Math.round(THREE.DataUtils.fromHalfFloat(half[i * 4])) : -1);
      out.info.push(a);
    }
    r.readRenderTargetPixels(this.tile, 0, 0, TW, TH, half);
    for (let i = 0; i < TW * TH * 4; i++) out.rgba.push(THREE.DataUtils.fromHalfFloat(half[i]));
    return out;
  }

  dispose(): void {
    if (this.scene) figures.get(this.scene)?.delete(this);
    this.raw.dispose();
    this.mask.dispose();
    this.thin.dispose();
    this.tile.dispose();
    this.occ.dispose();
    this.tileMat.dispose();
    this.maskMat.dispose();
    this.thinMat.dispose();
    this.resolveMat.dispose();
    this.standMat.dispose();
    (this.ghost.material as THREE.Material).dispose();
    (this.quad.material as THREE.Material).dispose();
    this.quad.geometry.dispose();
  }
}
