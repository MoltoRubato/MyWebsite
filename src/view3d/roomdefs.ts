/* ============================================================
   VIEW3D / ROOMDEFS — what the pop-up builder cannot infer from
   the room art on its own: where the back walls are, which loose
   sprites should stay painted on the floor, how deep a table top
   is, and where the lamps hang. Everything is in room pixels
   (the same 960x640 space as hitboxes.ts).
   ============================================================ */
import type { RoomKey } from "../core/types";
import { ball, dumbbell, kettlebell, sideChair, table, type Block, type Face, type Paint, type Panel, type Part } from "./models";
import type { Rect } from "./pixels";
import type { Lathe, Rod, Turned, XZH } from "./shapes";

/**
 * The room art is an oblique picture: a point x px east, z px south and h px
 * up is drawn at (x, z - h). Walls are rebuilt as solid blocks from that rule
 * and the art is projected back onto them, so from the home camera they show
 * the picture unchanged, and from any other angle they are real walls.
 */

/** Height of a wall in px of art (the face under the white cap). */
export const WALL_H = 52;
/** Thickness of a wall that runs east-west: the rows its cap covers. */
export const CAP_EW = 12;
/** Thickness of a wall that runs north-south: the columns its cap covers. */
export const CAP_NS = 14;
/** How far the inner face of a north-south wall leans into the room at the floor. */
export const SLANT = 16;

/** A wall that runs east-west and shows its face to the room. */
export interface WallEW {
  run: "ew";
  x0: number;
  x1: number;
  /** Row where the face meets the floor. */
  base: number;
  h?: number;
}

/** A wall that runs north-south. The art draws its inner face leaning into the room; so does the model. */
export interface WallNS {
  run: "ns";
  /** West edge of the cap (it is CAP_NS wide). */
  x: number;
  /** Floor rows the wall stands on, north end to south end. */
  z0: number;
  z1: number;
  /** Which way the inner face looks. */
  lean: "e" | "w";
  h?: number;
  /** Floor row where the leaning face starts (default: the base of the wall it meets, z0 + CAP_EW). */
  wedgeFrom?: number;
  /** A short piece standing on the flat wall line at the front of a room: the floor art behind it stays. */
  stub?: boolean;
  /** Its cut-off south end shows the plaster (a section) instead of the cap's white running on down the picture. */
  section?: boolean;
  /**
   * (opt-in) Its south end meets the room's front wall, which the art draws flat along the bottom of the picture:
   * the end and the triangle under the leaning face are lit as drawn (the cap's white run on down, the face's grey),
   * as for a wall it runs into, not shaded as a cut section (a pale blue-grey band and a dark wedge). Default off.
   */
  meetsFront?: boolean;
  /**
   * (opt-in, a `stub`) Its leaning face and the triangle under it wear the picture as drawn (copied aside: the floor
   * painted back behind the stub takes its place), and the face's north end follows the drawn stair of its outline,
   * one column at a time: from home the art's stepped dark edge, from every side a stepped edge (not a smooth slope
   * of one flat colour, with a floor-grey sliver where the triangle met the painted-back floor). Default off.
   */
  drawnFace?: boolean;
}

export type WallDef = WallEW | WallNS;

export type PieceKind = "stand" | "fold" | "keep";

/** Override for the piece whose pixels include the point `at`. */
export interface PieceRule {
  at: [number, number];
  kind?: PieceKind;
  /** fold: height in px of the front face (the rest is the top surface). */
  frontH?: number;
  /** Floor contact row, if it is not simply the bottom of the sprite. */
  baseY?: number;
  /** fold: close the two ends too, for furniture that is a solid box (a bookcase). */
  sides?: boolean;
  /** stand: a ball. Its card turns to face the camera, so it stays round from every side. */
  round?: boolean;
  /** stand: the floor row under the card's top edge. The card leans back to it (a bag hung on a wall bracket). */
  lean?: number;
  /** Build it from solid blocks textured with the art (models.ts) instead of a card or a fold. */
  model?: Part[];
  /** Round parts turned on a lathe (shapes.ts), with the blocks or instead of them. */
  lathe?: Lathe[];
  /** stand: a cut-out this many px thick instead of a flat card (a coat rack, a plant). */
  thick?: number;
  /** thick: thickest in its middle and thin at its edges, centred on its plane (round from the side: a bunch of flowers); "back": front flat, back rounded. */
  bulge?: boolean | "back";
  /** (opt-in) false: it casts no shadow-map shadow (see CutRule `cast`). Default true. */
  cast?: boolean;
  /** (opt-in) false: no soft contact blob on the floor under it (see CutRule `blob`). Default true. */
  blob?: boolean;
  /** (opt-in) its round and modelled parts cut out hard, at half alpha (see CutRule `hard`). */
  hard?: boolean;
}

/** Carve a rectangle out of a larger piece and treat it on its own. */
export interface CutRule {
  rect: Rect;
  /** More rectangles that belong to the same piece (a chair whose back post rises beside the one in front of it). */
  also?: Rect[];
  /**
   * More rectangles the piece takes a copy of, while the piece they are drawn on
   * keeps them too: a chair seat drawn over a table's edge stays on the table
   * top as well, so neither shows a hole where the other was.
   */
  share?: Rect[];
  kind: "stand" | "fold";
  frontH?: number;
  /** Row of the plane it hangs or sits on (a wall base, a table top's back edge). Without one it stands on its own bottom row. */
  baseY?: number;
  /**
   * A card strung between two depths: the floor row under its left end and
   * under its right end. Heights follow from the art, so it still lines up
   * with the picture from the home camera (a garland from a shelf to a wall).
   */
  span?: [number, number];
  /**
   * Take only the pixels of the top layer, and leave what they covered in place; or take the
   * pixels of the base art (a framed picture painted on a wall), and paint the wall back behind them.
   */
  layer?: "top" | "base";
  /** Take only the pixels inside the ellipse that fills `rect`, as pixel art draws it (a ball in front of a mirror). */
  shape?: "ellipse";
  /** What it covered belongs to the thing behind it: paint that back in from the pixels beside the cut. */
  patch?: boolean;
  /** It lies on a mat or rug that is kept flat: fill the floor in under it from the pattern around it (or `mend`). */
  fill?: boolean;
  /** No blob shadow under it (it rests on furniture, not on the floor). */
  noShadow?: boolean;
  /**
   * (opt-in) false: it casts no shadow-map shadow (onto a wall, the floor or another piece), where the art
   * draws none and a cast one reads as a stray grey patch (a planter hung just clear of its wall). Default true.
   */
  cast?: boolean;
  /**
   * (opt-in) false: no soft contact blob (a blurred dark oval) on the floor under it. The art draws its own drop
   * shadows, or none: under a bag on its feet or a bike the blob read as a grey smudge the picture has not.
   * Default true.
   */
  blob?: boolean;
  /**
   * (opt-in) Its round and modelled parts (lathe, model) cut out hard, at half alpha, without alpha-to-coverage:
   * an art pixel's edge is a clean step. A thin staircase drawn corner to corner (a mic's lead) otherwise thins
   * to a part-covered pinch at each corner, a 1 px gap the picture has not.
   */
  hard?: boolean;
  /**
   * (opt-in, a card given `baseY`) The hair it stands clear of its plane runs along the line of sight, not
   * straight out: the card keeps its place in the picture. (Straight out, it sits most of a pixel low against
   * what stands under it: a TV's bottom outline half hidden behind the console it stands on.)
   */
  sightLift?: boolean;
  /**
   * (opt-in, a `span` card) Lit as if it faced the room square on, not turned along its span (default: its own
   * slant). A short end strung steeply back to a wall otherwise came out a step darker than the art draws it.
   */
  upright?: boolean;
  /** A ball: its card turns to face the camera. */
  round?: boolean;
  /** The floor row under the card's top edge: it leans back to it. */
  lean?: number;
  /** Build it from solid blocks textured with the art (models.ts) instead of a card or a fold. */
  model?: Part[];
  /** Round parts turned on a lathe (shapes.ts), with the blocks or instead of them. */
  lathe?: Lathe[];
  /** stand: a cut-out this many px thick instead of a flat card (a coat rack, a plant). */
  thick?: number;
  /** thick: thickest in its middle and thin at its edges, centred on its plane (round from the side: a bunch of flowers); "back": front flat, back rounded. */
  bulge?: boolean | "back";
  /** Colours (0xrrggbb) the cut leaves alone, for the piece behind it: a bunch of flowers drawn over its neighbours. */
  except?: number[];
  /** With `except`: colours both pieces are drawn in (their outline). A pixel of one goes with the piece whose own colours are nearest it. */
  ink?: number[];
  /**
   * (opt-in) With `except`: the cut's own pixels carry on this many px in under the pixels it leaves out, each
   * the colour of its nearest own pixel, so the piece drawn over it (nearer the camera, which hides them from
   * home) leaves no hole beside its edge as the camera turns.
   */
  under?: number;
}

export interface LightDef {
  /** Floor position in room px, and height above the floor in px. */
  x: number;
  y: number;
  h: number;
  color: number;
  intensity: number;
  /** Reach in tiles. */
  distance: number;
  /** Draw a soft additive glow sprite this many tiles wide (0 = none). */
  glow?: number;
  /** "tv" lights only burn while the lounge TV is on; "music" pulses with the jukebox; "door" is daylight through the lounge's front doorway. */
  when?: "tv" | "music" | "door";
  flicker?: number;
}

export interface Mood {
  /** Clear colour around the diorama. */
  background: number;
  ambient: number;
  ambientIntensity: number;
  /** Sky/ground tint of the hemisphere fill. */
  sky: number;
  ground: number;
  hemiIntensity: number;
  /** Key light (casts the shadows). Direction is from the light toward the room. */
  key: number;
  keyIntensity: number;
  /** Key light offset from the room centre in tiles: x (east), y (up), z (south). */
  keyFrom: [number, number, number];
}

export interface RoomDef3D {
  walls: WallDef[];
  /** Loose sprites inside these rects stay painted where they are. */
  keep: Rect[];
  rules: PieceRule[];
  cuts: CutRule[];
  lights: LightDef[];
  /** Floor texture period in px, for painting the floor back in under furniture. */
  period: number;
  /**
   * Hand repairs to that painted-back floor, for a shape it cannot guess (the
   * corner of a rug hidden behind a vase). Inside `rect`, a painted-back pixel
   * (or a drop shadow the art drew under the furniture) copies the floor at
   * (x + dx, y + dy), or the pixel of `tile` repeated across the rect, or (`base`) the base
   * art under it, where that is floor already (a shadow drawn on the props layer). Applied in order.
   * (opt-in) `all`: every pixel in the rect, not only the painted-back ones (a piece of furniture the base art
   * draws where the loose art draws it a little apart: its outline and corners were left lying on the rug).
   * (opt-in) `keepShade`: only the painted-back holes; the drop shadow the art draws in the rect stays (a stand
   * that casts no shadow of its own keeps the drawn one round its feet).
   */
  mend?: { rect: Rect; from?: [number, number]; tile?: Rect; base?: boolean; all?: boolean; keepShade?: boolean }[];
  /** Patches copied about in the picture block models are textured from (models.ts), in order. */
  paint?: Paint[];
  /**
   * Block models and round parts take the art with a one-pixel solid ring round every drawn patch
   * (pixels.ts solidRing): a face that ends where its drawing ends keeps a crisp edge instead of fading
   * out over its last screen pixel and showing what is behind it as a light seam. Default off.
   */
  solidEdges?: boolean;
  /**
   * (opt-in, with `solidEdges`) Areas of the block models' picture that keep no ring: parts whose faces
   * end on a slant across the art's stepped outline (a seat turned 45 degrees), where the ring would
   * fill the steps' corners and smooth the outline into a straight band; there the drawing's own
   * see-through pixels cut the face to its steps. Default none.
   */
  ringless?: Rect[];
  /**
   * (opt-in) The side walls' leaning faces are drawn unlit, their colour exactly as drawn: lit like the
   * floor they came out a little darker than the picture down their length (about 0.92 of it at the
   * foot), in a smooth gradient tinted by the room's light. Default off.
   */
  flatSideWalls?: boolean;
  /**
   * Round parts (lathes, rods, poles) are lit as the art is shaded all round, and a turned part's top
   * that the home camera sees wears the picture at its own place (shapes.ts RoundOpts `flat`). Default off.
   */
  flatRound?: boolean;
  /**
   * (opt-in) Upright poles (Rod `turn`) and strips (Rod `face`) of this radius (px) or less cast no shadow: the art
   * draws a stand without one, and a thin stripe of shadow across a drum or the floor reads as a stray line.
   * Default 0 (they all cast).
   */
  shadowlessRods?: number;
  /**
   * (opt-in) How far the live camera's gentle parallax swing turns it as you cross the room, and its idle drift
   * tips it (index.ts; 1 = full, the default; 0 = none: at rest the view is the art's own). Any turn tilts every
   * drawn horizontal: a long wall edge, a shelf, a planter's rim become pixel stairs and the props stand
   * rotated against the art. (The room camera has no perspective, index.ts ROOM_EYE: every prop is seen along
   * the home line of sight wherever it stands on screen, so there is no field of view to set.)
   */
  sway?: number;
  /**
   * (opt-in) false: the walls take no cast shadows. The art draws none on a wall (only drop shadows on the
   * floor, which the 3D pieces cast for themselves), and a lamp's, a guitar's or a garland's shadow on the
   * plaster read as a grey patch that is not in the picture. Default true.
   */
  wallShadows?: boolean;
  /**
   * (opt-in) The cut-out threshold of the pieces' cards, block models and round parts (default 0.5). With
   * alpha-to-coverage, 0.5 eats half a screen pixel off every drawn edge, so a line the art draws as a staircase
   * of 1-art-px runs that touch only at their corners (a mic's lead, a harp string) falls apart into loose bits;
   * near 0 the edge lies on the drawn edge and the corners stay joined.
   */
  edgeAlpha?: number;
  /**
   * (opt-in) The art's drawn drop shadows are the room's only shadows: no wall or piece casts a shadow-map shadow
   * and no piece lays a soft contact blob (room3d.ts). Each read as a grey smudge or a blurred oval the picture
   * has not. Drawn shadows mended away for a piece that cast its own should then be kept (mend `keepShade`).
   */
  drawnShadows?: boolean;
  mood: Mood;
}

/** An sRGB channel (0..255) as linear light, and linear channels back to a hex colour. */
const toLinear = (c: number): number => (c / 255 <= 0.04045 ? c / 255 / 12.92 : Math.pow((c / 255 + 0.055) / 1.055, 2.4));
const toHex = (lin: number[]): number =>
  lin.reduce((hex, v) => (hex << 8) | Math.round(255 * Math.max(0, Math.min(1, v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055))), 0);

/**
 * Room light that leaves the art as drawn. The key light meets the floor and
 * a south-facing wall at the same angle, and the fill is what is left of white
 * once the key's share is taken out: both come out lit at exactly 1.0, the
 * colours of the 2D picture. What the 3D look adds is the shadows (`share`
 * darker, tinted the other way from the key) and the pools around the lamps.
 */
function mood(key: number, share: number): Mood {
  const keyFrom: [number, number, number] = [-3, 10, 10];
  const cos = keyFrom[1] / Math.hypot(...keyFrom); // the same on the floor (up) and on a wall (south)
  const fill = [key >> 16, (key >> 8) & 255, key & 255].map((c) => 1 - share * toLinear(c));
  const top = Math.max(...fill);
  return {
    background: 0x0b0e17,
    ambient: toHex(fill.map((c) => c / top)),
    ambientIntensity: top,
    sky: 0xffffff,
    ground: 0xffffff,
    hemiIntensity: 0,
    key,
    keyIntensity: (2 * share) / cos,
    keyFrom,
  };
}

/** The game room's toy table and its two blue chairs, read off the art (picture px; see models.ts). */
function toyTable(): Part[] {
  /** Floor outline from picture points at height h (a point drawn at row y stands on floor row y + h). */
  const at = (h: number, pts: [number, number][]): [number, number][] => pts.map(([x, y]) => [x, y + h]);
  /**
   * The chair west of the table, facing south-east; `s` -1 is its mirror image east of it. Both are
   * solid blocks turned 45 degrees, fitted to the art: the seat's top is the light lozenge drawn, its
   * two front sides the darker bands under it; the backrest stands right behind the seat's back edge,
   * an art px and a half thick (its top the light band along its upper edge, its end the outline
   * column drawn beside the blue), with a foot under its outer end. They wear the chair copied aside
   * (CHAIR_ASIDE: see the game room's paint), where the table under the seat's front band is outline.
   */
  const chair = (s: 1 | -1): Block[] => {
    const r2 = Math.SQRT2, off = CHAIR_ASIDE;
    /** The blue column drawn down the backrest's outer end (its middle, room px): the legs wear it. */
    const blue = s > 0 ? 477 : 547;
    /** A block turned 45 degrees about floor point `a`: its local x runs `len` px north-east (mirrored: south-east), its local z `depth` px toward the table and `back` px away. */
    const turned = (a: [number, number], len: number, depth: number, back: number, h: [number, number]): Block => ({
      x: [a[0], a[0] + len * r2],
      z: [a[1] - back * r2, a[1] + depth * r2],
      h,
      turn: (-s * Math.PI) / 4,
      about: a,
      off,
      bottom: false,
    });
    return [
      // the backrest: its front on the floor from (477, 368) to (492, 353), 23 px high; its outer end
      // wears the outline column drawn there (beside the blue) all the way down, not the picture at its
      // own place, which runs slantwise across the backrest's blues and streaked it when seen edge-on
      // (in two slices: the front px of that end, seen from home the column's own half px beside the
      // front face, wears the blue drawn there, the 2 px behind it the outline; a 3 px end all outline
      // covered half the drawn blue column with navy)
      ...([[0, 1, 0.5], [-1, 3, 1.5]] as const).map(([depth, back, dx]): Block =>
        s > 0
          ? { ...turned([477, 368], 15, depth, back, [0, 23]), left: { art: "edge", col: 477, off: [off[0] - dx, off[1]] } }
          : { ...turned([532, 353], 15, depth, back, [0, 23]), right: { art: "edge", col: 532 + 15 * r2, off: [off[0] + dx, off[1]] } },
      ),
      // the seat: its top the lozenge W (476, 360), N (491, 345), E (502, 356), S (487, 371) at 9 px up, 6 px thick;
      // it runs on in under the table top (to the floor line under the top's edge, a px below it), so
      // its front is never seen: from home the strip beside the top's stepped edge is the seat's top,
      // band as drawn (see paint), and turned no floor or seat front shows between seat and table
      // (its sides run on 2 px under its drawn band, down to 1 px up, cut by the drawing: the band's
      // stepped outline under its slanted lower edge is all on them, where a side ending 3 px up left
      // a floor-tan triangle between the seat's corner and the drawn shadow)
      // (its outer front side, W-S (mirrored E-S), stands an art px further out than the lozenge's own edge: on the
      // line through the outer corners of the light band drawn under the top's edge, so the top wears that band's
      // pixels whole and the side the dark band's. On the lozenge's edge, a line through the light band's
      // pixels corner to corner, the top wore half of each as a light triangle: turned, a sawtooth of light and
      // dark blue teeth down the seat's edge)
      s > 0
        ? { ...turned([476, 369], 15, 15.5, 0, [1, 9]), x: [476 - r2, 476 + 15 * r2] }
        : { ...turned([533, 354], 15, 15.5, 0, [1, 9]), x: [533, 533 + 16 * r2] },
      // the foot under the backrest's outer end, as drawn: its front the backrest's end column (outline
      // and blue) run on down to the floor at row 374, its navy foot pixel and all (to 373, a cell of
      // floor showed under that pixel's top row), its top the picture at its own place
      // (a foot only 3 px high, with no top, stood off the backrest's slanted bottom corner by a gap of
      // floor: a detached speck, the corner a smooth diagonal of ink); and a front leg under each of
      // the seat's front corners
      { x: s > 0 ? [474, 478] : [546, 550], z: [369, 374], h: [0, 8], off, left: { col: blue }, right: { col: blue } },
      ...([[498, 363], [486, 376]] as const).map(([x, z]): Block => {
        const x0 = s > 0 ? x : 1022 - x;
        return { x: [x0, x0 + 2], z: [z, z + 2], h: [0, 3], top: false, off: [off[0] + blue - 1 - x0, off[1] + 352 - z], left: { col: x0 + 1 }, right: { col: x0 + 1 } };
      }),
    ];
  };
  return [
    { poly: at(16, [[508, 352], [516, 352], [544, 380], [544, 384], [516, 412], [508, 412], [480, 384], [480, 380]]), h: [10, 16] },
    { x: [482, 490], z: [400, 408], h: [0, 10] },
    { x: [534, 542], z: [400, 408], h: [0, 10] },
    { x: [508, 516], z: [422, 428], h: [0, 10] },
    { x: [508, 516], z: [368, 374], h: [0, 10], top: false, off: [0, 54] },
    ...chair(1),
    ...chair(-1),
    // the toy blocks, column by column as drawn: each run of columns is a block whose top is the toy's
    // top as drawn and whose front is the darker side band under it, `t` px high, on the table top (16
    // px up); its ends wear the side band of their own column. They wear the toys copied aside (see paint).
    ...TOYS.map(([x0, x1, top, bot, t]): Block => ({
      x: [x0, x1],
      z: [top + 16 + t, bot + 16],
      h: [16, 16 + t],
      off: [-442, -66],
      bottom: false,
      left: { col: x0 + 1 },
      right: { col: x1 - 1 },
    })),
  ];
}

/**
 * The pot and strings of a planter hung from the game room's north wall, the pot centred on picture
 * column x (room px; its leaves are a cut-out standing in it: see the game room's cuts). The pot is
 * an oval, as the art draws its rim, hung just clear of the wall; its foot steps in twice, a pixel of
 * the art at a time, as drawn. Two strings rise from the back of the rim, through the leaves, slanting
 * back to hooks on the wall's top edge, where the picture's strings end. They wear a strip of the
 * strings' own white set aside (STRING_ASIDE, see the game room's paint), not the leaves they pass.
 */
function planter(x: number): Lathe[] {
  const z = 200, q = 0.3; // the pot's axis, and how deep its rim is per px across
  /** The floor row of the rim's back edge dx px east of the axis (the rim is 12 px across). */
  const back = (dx: number): number => z - 12 * q * Math.sqrt(1 - (dx / 12) ** 2) + 0.5;
  return [
    // the pot: its bottom, a foot stepping in under straight sides, the soil level with the rim;
    // turned to the camera (and tipped to it, as a ball is, so a higher or lower view sees it as home
    // does: its outline rows stay rows, not curves) and cut by the drawing, so its bottom corners step
    // in as drawn from every side (its foot runs on a little below the drawn bottom: the drawing's
    // outline, not the foot's round edge, is then its bottom edge, stepped up at the corners as drawn)
    {
      at: [x, z],
      rings: [[24, 0], [24.05, 8], [28.6, 8], [28.65, 10], [30.6, 10], [30.65, 12], [z - 164, 12]],
      seg: 24,
      squash: q,
      turn: "ball",
      cut: true,
    },
    ...[-7, 9].map((dx): Rod => ({ rod: [[x + dx, back(dx), z - 165], [x + dx, 192, 52]], r: 0.9, seg: 6, off: [STRING_ASIDE + 2 - (x + dx), 0] })),
  ];
}

/**
 * The chess pieces on the game room's chess board: each is one art pixel (2 x 2 px) drawn at (x, y),
 * on the board on the table top (12 px up). Each stands up as a little wedge: its front the drawn
 * pixel, standing on the board, and its body running back from it along the home camera's line of
 * sight (back and down at once, into the board), so from home it is exactly the drawn pixel and from
 * any other side a solid piece with a top and sides. They wear the board copied aside (CHESS_ASIDE,
 * see the game room's paint), and the board under them is plain square.
 */
const CHESS_PIECES: [number, number][] = [496, 502, 520, 526].flatMap((x) => [0, 1, 2, 3, 4, 5, 6, 7].map((k): [number, number] => [x, 234 + 4 * k]));
/**
 * A ball (models.ts) cut by the drawing (shapes.ts `cut`): its edge the art's stepped outline. Its top
 * ring's radius, sin(pi) of it, is a hair over 0, and a cut grows every ring over 0 by its pad: the pole
 * opened into a ring with nothing in it, a hole that showed the floor through the ball's top as a grey
 * speck. Snapped to 0, it closes.
 */
function cutBall(t: Turned): Turned {
  return { ...t, cut: true, rings: t.rings.map(([h, r]): [number, number] => [h, r < 1e-6 ? 0 : r]) };
}

/** Where the chess board is copied aside (dx px), for the pieces to wear. */
const CHESS_ASIDE = -380;
function chessPieces(): Panel[] {
  const on = 12, t = 2;
  return CHESS_PIECES.flatMap(([x, y]): Panel[] => {
    const z = y + t + on, off: [number, number] = [CHESS_ASIDE, 0];
    return [
      // its front, the drawn pixel
      { panel: [[x, z, on], [x + t, z, on], [x + t, z, on + t], [x, z, on + t]], off },
      // its top, slanting back down to the board (it wears the pixel's lower row: its edges lie on the row above)
      { panel: [[x, z, on + t], [x + t, z, on + t], [x + t, z - t, on], [x, z - t, on]], off: [CHESS_ASIDE, 1], flat: true },
      // its sides, each wearing the pixel's middle column
      { panel: [[x, z, on], [x, z, on + t], [x, z - t, on], [x, z - t, on]], off: [CHESS_ASIDE + 1, 0] },
      { panel: [[x + t, z, on], [x + t, z, on + t], [x + t, z - t, on], [x + t, z - t, on]], off: [CHESS_ASIDE - 1, 0] },
    ];
  });
}

/** The lounge's three bunches of flowers: each one's own colours, and the outline and greens they share. */
const BUNCH = {
  purple: [0x54467f, 0xa4bbd5, 0x968bab, 0x887ca4, 0x76689e],
  red: [0x9e2b2d, 0xfc5c46, 0xffe57b, 0xe63f38, 0xd93232, 0xcb2a2a, 0xf2b22b],
  blue: [0x1652b9, 0xb7ffee, 0x50a7e8, 0x95e3e3, 0x4280dd, 0x4995e3],
  ink: [0x3a3a50, 0x46465e, 0x565972, 0x568d61, 0x4e6e61, 0x538261, 0x64b63b, 0x465e62],
};

/**
 * The toy blocks on the toy table, read off the art column by column: each run of columns [x0, x1)
 * drawn from row `top` to row `bot`, of which the last `t` rows are the toy's darker side.
 */
const TOYS: [number, number, number, number, number][] = [
  // yellow, at the back
  [504, 506, 364, 368, 2], [506, 508, 362, 370, 2], [508, 510, 360, 372, 2], [510, 512, 362, 372, 2], [512, 514, 364, 370, 2], [514, 516, 366, 368, 1],
  // light blue
  [496, 498, 372, 378, 4], [498, 500, 370, 380, 4], [500, 502, 368, 382, 4], [502, 504, 370, 382, 4], [504, 508, 372, 380, 4],
  // brown
  [508, 510, 376, 380, 2], [510, 512, 374, 380, 2], [512, 514, 372, 380, 2], [514, 516, 370, 382, 2], [516, 518, 372, 380, 2], [518, 520, 374, 380, 2], [520, 522, 376, 378, 1],
  // red
  [484, 486, 378, 382, 2], [486, 488, 376, 384, 2], [488, 492, 374, 386, 2], [492, 494, 376, 386, 2], [494, 496, 378, 384, 2], [496, 498, 380, 382, 1],
  // pink
  [498, 500, 384, 388, 3], [500, 502, 382, 390, 4], [502, 504, 382, 392, 4], [504, 506, 380, 394, 4], [506, 508, 380, 388, 4], [508, 510, 384, 386, 1],
  // light blue, at the right
  [514, 516, 382, 388, 4], [516, 518, 380, 394, 4], [518, 520, 380, 392, 4], [520, 522, 378, 390, 4], [522, 524, 378, 388, 4], [524, 526, 380, 386, 4],
  // green
  [528, 530, 378, 384, 2], [530, 534, 378, 386, 2], [534, 536, 380, 386, 2],
  // yellow, at the front
  [506, 508, 388, 396, 2], [508, 514, 386, 398, 2], [514, 516, 388, 396, 2],
];
/** The toy table's top and its outline, edges and painted shadows: not part of a toy. */
const TOY_TABLE = [0xe0b870, 0xf1ce8e, 0xa79796, 0x3a3a50, 0x46465e, 0xc78c59, 0xb5754d, 0xa85f46];
/** The toys' own colours (the two light blue ones share the chairs' blues: see the game room's paint). */
const TOY_COLOURS = [0xf8d239, 0xf2b22b, 0xed931e, 0xb35e3f, 0xab4a36, 0xfc5c46, 0xe63f38, 0xe07070, 0xb95d72, 0x9bc246, 0x568d61];
const TOY_BLUES = [0x95e3e3, 0x83d5d5, 0xb7ffee, 0x50a7e8, 0x4280dd];
/** Where the toy table's chairs are copied aside (dx, dy px): the left one from (466, 326), the right one from (516, 326). */
const CHAIR_ASIDE: [number, number] = [-346, -36];
/** Free columns left of the game room's picture where pixels are set aside for a piece to wear: the
 * planters' strings' white (see planter), the pool table's balls and cues, a chess chair's seat front. */
const STRING_ASIDE = 20, POOL_ASIDE = 100, SEAT_ASIDE = 200;
/** A plain chair post painted left of the game room's picture (an art px of outline, two of wood,
 * one of outline, from x 232), for the side chairs' backs' sides to wear (see gameBackSide). */
const BACK_SIDE = 232;
/** A side chair's back's sides (models.ts sideChair `backSide`): the plain post at BACK_SIDE, its
 * outline along the back's back edge, not the drawn post's rail bands drawn out along the side. */
const gameBackSide = (post: [number, number]): Face => ({ col: post[0] + 3, off: [BACK_SIDE - post[0], 0] });
/** The game room's cue rack, copied aside (dx px): as drawn for its cues, and with the cues painted out for its tray and board. */
const CUE_ASIDE = -250, BOARD_ASIDE = -110;
/**
 * The two cues lying crossed on the pool table's felt, as drawn: each art row (picture row `r`) of a
 * cue's cream run 4 px long from x `xs`, a cue 2 art px further on each row; an end runs out to its
 * outline (x0, x1). Down to the right from (346, 360); up to the right from (346, 372), the brick
 * where they cross shared.
 */
const FELT_CUES: [number, number, number?, number?][] = [
  ...[360, 362, 364, 366, 368, 370, 372, 374, 376].map((r): [number, number, number?, number?] =>
    r === 360 ? [r, 346, 344] : r === 376 ? [r, 378, undefined, 384] : [r, 346 + 2 * (r - 360)],
  ),
  ...[372, 370, 368, 364, 362, 360, 358, 356].map((r): [number, number, number?, number?] =>
    r === 372 ? [r, 346, 344] : r === 356 ? [r, 378, undefined, 384] : [r, 346 + 2 * (372 - r)],
  ),
];
/** The painted drop shadows' grey. */
const SHADE = 0xa79796;
/**
 * The pool balls as drawn (columns x..x+2, rows r0..r1): six racked in a tight triangle at the left of
 * the felt, sharing their ink, and the cue ball between the cues' tips; the drop-shadow grey beside them
 * left out. Each column is a block on the felt (13 px up): its top the rows as drawn, its front the last
 * two art rows (one, where the column is only two deep), so from home it is exactly the drawing, shared
 * ink and all, and from any side a low stepped cluster with dark sides (six separate smooth discs with
 * felt between them, rimmed in a thin smooth ring, read as code-drawn next to the art).
 */
const POOL_BALLS: [number, number, number][] = [
  [324, 358, 362], [324, 364, 368], [324, 370, 374], [326, 356, 376], [328, 356, 376], [330, 358, 374], [332, 358, 374],
  [334, 358, 374], [336, 360, 372], [338, 362, 370], [340, 362, 370], [342, 364, 368],
  [376, 362, 368], [378, 362, 370], [380, 364, 370], [382, 364, 368],
];
/** Free columns left of the gym where pixels are copied aside for a piece to wear (models.ts paint): the exercise ball. */
const BALL_ASIDE = 40;
/** A free column left of the gym painted the dumbbell rack's frame dark, for its end frames' sides. */
const RACK_SIDE = 140;
/** The card table's top, its grain and the shadow beside the tissue box. */
const CARD_TABLE = [0xe0b870, 0xc78c59, 0xb5754d, 0xa85f46, 0xa79796];

/**
 * A mic on a boom stand, read off the art (room px): a pole `pole` px high standing on floor row
 * `z`, three legs from `legs` px up splayed `spread` px, and the boom and the mic each from one end
 * [x, h] to the other, in the plane of the pole; the lead a line through the drawn cable's steps
 * (a strip from each point to the next, so all of the curve is on one; or `leads`, the drawn cable's own runs,
 * each a straight upright or level run of pixels, so a turned view keeps the steps' corners touching instead of
 * slanted strips cut into loose bits). The pole stands on the drawn pole's
 * middle, as wide as drawn; the slanted parts are strips that turn to the camera (shapes.ts Rod
 * `face`), the drawn stepped line from every side. All wear the drawing's own edge (`cut`).
 */
function boomStand(o: { x: number; z: number; pole: number; legs: number; spread: number; hip?: number; boom: [number, number][]; mic: [number, number][]; lead?: [number, number][]; leads?: [number, number][][] }): Lathe[] {
  const { x, z } = o;
  const bar = (e: [number, number][], r: number): Lathe => ({ rod: [[e[0][0], z, e[0][1]], [e[1][0], z, e[1][1]]], r, face: true, cut: true });
  return [
    { rod: [[x, z, 0], [x, z, o.pole]], r: 3, seg: 12, caps: true, turn: true, cut: true },
    // (`hip`: how far out from the pole the drawn legs start, default 1 px)
    bar([[x - (o.hip ?? 1), o.legs], [x - o.spread, 0]], 2),
    bar([[x + (o.hip ?? 1), o.legs], [x + o.spread, 0]], 2),
    { rod: [[x, z - 1, o.legs], [x, z - 7, 0]], r: 1.5, seg: 6, cut: 0.5 },
    bar(o.boom, 2),
    bar(o.mic, 4),
    ...[...(o.lead ? [o.lead] : []), ...(o.leads ?? [])].flatMap((l) => l.slice(1).map((p, i) => bar([l[i], p], 1))),
  ];
}

/**
 * The jukebox speaker (`assets/props/speaker.png`, three frames side by side) as a solid
 * cabinet, in the sprite's own px: frame 0's picture, a point x px east, z px south and h px up
 * drawn at (x, z - h) as models.ts does. Its lid is rows 6..16, its face rows 16..44 and its
 * plinth, an art pixel in at each end, rows 44..46. The cabinet's front foot is row `front`.
 */
export const SPEAKER: { parts: Part[]; front: number; depth: number } = {
  parts: [
    { x: [0, 32], z: [36, 46], h: [2, 30] },
    { x: [2, 30], z: [37, 46], h: [0, 2], top: false },
  ],
  front: 46,
  depth: 10,
};

/**
 * The music studio's drum kit, read off the art (room px; see shapes.ts). The bass drum lies on
 * its side, its head to the room; a rack tom stands on an arm either side of its top; the snare on a
 * stand at the left with the crash cymbal behind it; the ride stand at the right, its splash on an
 * arm, the floor tom behind it on short legs. The toms' heads are drawn as round as they are wide:
 * tipped to the room, so they are as deep as they are wide (squash 1). Shells and arms the picture
 * hides wear patches painted aside (see the room's paint): the bass drum's its own top run on round,
 * the floor tom's its red, the arms the stands' grey.
 */
function drumKit(): Lathe[] {
  const pole = (x: number, z: number, h: number, r = 2.5): Lathe => ({ rod: [[x, z, 0], [x, z, h]], r, seg: 12, turn: true });
  /** A cymbal stand's pole: above `seen` (where the picture's cymbal hides it) it wears the pole drawn below. */
  const stand = (x: number, z: number, seen: number, top: number, r = 2.5): Lathe[] => [
    pole(x, z, seen, r),
    { rod: [[x, z, seen], [x, z, top]], r, seg: 12, turn: true, off: [0, top - seen - 2] },
  ];
  // (a splayed leg is a strip that turns to the camera and wears the drawn stepped line, cut to it (`face`, `cut`),
  // as the mic stands' legs: a round rod 4 px thick drew a smooth dark bar twice as wide as the drawn leg)
  const leg = (from: XZH, to: XZH): Lathe => ({ rod: [from, to], r: 2, face: true, cut: true });
  const backLeg = (from: XZH, to: XZH): Lathe => ({ rod: [from, to], r: 2, seg: 6 });
  /**
   * A tom or a snare: its shell from `h0` up to its head at `h1`. It turns to face the camera, so its
   * drawn front (the outline at its sides) is what shows from every side, and its edge is the drawing's
   * stepped one (a narrow ring past it: the drums are drawn against each other).
   */
  const drum = (x: number, z: number, r: number, h0: number, h1: number, squash: number): Lathe => ({
    at: [x, z],
    rings: [[h0, r - 1], [h0 + 1, r], [h1, r]],
    squash,
    turn: true,
    cut: 1,
  });
  /**
   * A cymbal: a flat disc wearing its own drawn pixels, set aside `dx` px away (see DRUM_PAINT), so its
   * edge is its drawn stepped outline and nothing drawn beside it. It turns to face the camera, so from
   * every side it is the drawn cymbal, flatter or rounder as the view is lower or higher.
   */
  const cymbal = (x: number, z: number, r: number, h: number, squash: number, dx: number): Lathe => ({
    at: [x, z],
    rings: [[h - 1, r], [h, r]],
    squash,
    proj: true,
    cut: true,
    turn: true,
    off: [dx, 0],
  });
  return [
    // the bass drum: its shell (its drawn top between the toms, its sides and hoops painted aside), the
    // head to the room (its drawn pixels set aside, so its edge is the drawn outline), the back head
    { rod: [[499, 202, 10], [499, 220, 10]], r: [16, 10], seg: 16, off: [DRUM_ASIDE.shell, 0], cut: true },
    { rod: [[499, 219.8, 10], [499, 220.2, 10]], r: [16, 10], seg: 16, caps: true, off: [DRUM_ASIDE.head, 0], cut: true },
    { rod: [[499, 202, 10], [499, 203, 10]], r: [16, 10], seg: 16, caps: true, off: [DRUM_ASIDE.shell, 0], cut: true },
    // the rack toms on their arms
    drum(482, 210, 8, 17, 24, 1),
    drum(514, 210, 8, 17, 24, 1),
    { rod: [[495, 208, 20], [486, 210, 17.5]], r: 1.2, seg: 6, off: [-336, 43] },
    { rod: [[503, 208, 20], [512, 210, 17.5]], r: 1.2, seg: 6, off: [-336, 43] },
    // the snare on its stand, three legs splayed under it
    drum(466, 221, 10, 20, 28, 0.7),
    pole(467, 221, 20),
    leg([466, 221, 9], [458, 220, 0]),
    leg([469, 221, 9], [475, 220, 0]),
    backLeg([467, 220, 9], [467, 213, 0]),
    // the crash cymbal behind it
    ...stand(467, 214, 34, 42, 2),
    cymbal(470, 214, 14, 42.5, 0.62, DRUM_ASIDE.crash),
    // the ride, its splash on an arm off the same stand, and the stand's legs
    ...stand(525, 221, 40, 45),
    cymbal(522, 221, 14, 46, 0.43, DRUM_ASIDE.ride),
    { rod: [[525, 221, 40], [533, 221, 37]], r: 1.5, seg: 6 },
    cymbal(534, 221, 8, 38.5, 0.56, DRUM_ASIDE.splash),
    leg([524, 221, 9], [515, 221, 0]),
    leg([527, 221, 9], [538, 221, 0]),
    backLeg([525, 220, 9], [525, 213, 0]),
    // the floor tom, standing behind the ride stand as wide as drawn (the pole drawn over it is painted out
    // of its picture; its head, which the rack tom and the ride hide, is painted in: see DRUM_PAINT)
    { at: [525, FLOOR_TOM.z], rings: [[0, 10], [1, 11], [FLOOR_TOM.h, 11]], squash: FLOOR_TOM.q, off: [DRUM_ASIDE.floor, 0], turn: true, cut: true },
  ];
}

/** The cymbals' colours (their outline aside). */
const CYMBAL = [0xfff59a, 0xf8d239, 0xf2b22b, 0xed931e];
/** Where the drum kit's set-aside pictures lie, as px east of the drawn drum (an empty part of the music art). */
const DRUM_ASIDE = { crash: 204, ride: 192, splash: 276, head: 178, shell: 260, floor: 320 };
/**
 * The floor tom's floor row (its axis), its head's height and how flat its rings are drawn: as drawn, its head's
 * back outline on row 186, its front hoop on rows 202-203, its bottom outline on 212-213 (at 207.6, 15 high and
 * 0.4 flat, its head was half as deep as drawn and its red shell ran up over the head's front half).
 */
const FLOOR_TOM = { z: 205, h: 10, q: 0.86 };

/**
 * The grand piano's lid as drawn (music art), art row by art row from its back edge at picture row 312 (floor
 * row 342, 30 px up): each row's first column and the column past its last, its outline included.
 */
const PIANO_LID: [number, number][] = [
  [524, 536], [522, 538], [520, 540], [518, 542], [518, 542], [516, 544], [516, 544], [516, 546], [514, 546], [514, 548],
  [514, 550], [514, 552], [514, 556], [514, 560], [514, 562], [514, 564], [514, 566], [514, 566], [514, 568], [514, 568],
];
/**
 * A floor outline that steps as the art does: rows 2 px deep from floor row `z0`, each from its first column to
 * the column past its last ([a, b]), its corners only. A solid on it has the drawn staircase for its edge, not
 * straight runs from step to step (which a picture worn on it showed as a smooth slanted band of outline).
 */
function stairRing(z0: number, rows: [number, number][]): [number, number][] {
  const pts: [number, number][] = [
    ...rows.flatMap(([, b], i): [number, number][] => [[b, z0 + 2 * i], [b, z0 + 2 * i + 2]]),
    ...rows.map((r, i): [[number, number], number] => [r, i]).reverse().flatMap(([[a], i]): [number, number][] => [[a, z0 + 2 * i + 2], [a, z0 + 2 * i]]),
  ];
  const at = (a: [number, number][], i: number): [number, number] => a[(i + a.length) % a.length];
  const once = pts.filter((p, i) => p[0] !== at(pts, i - 1)[0] || p[1] !== at(pts, i - 1)[1]);
  return once.filter((p, i) => {
    const q = at(once, i - 1), r = at(once, i + 1);
    return (p[0] - q[0]) * (r[1] - p[1]) !== (p[1] - q[1]) * (r[0] - p[0]);
  });
}

/** The harp's five strings as drawn (music art): each column x..x+2 from row `top` to the row before `bot`. */
const HARP_STRINGS: [number, number, number][] = [[478, 366, 396], [482, 368, 396], [486, 372, 392], [490, 372, 388], [494, 370, 382]];
/** The strings' own colours, and the free column of the music art their copy is set aside at. */
const HARP_STRING_COLOURS = [0xb99e86, 0xd0be9c, 0xe0d0b2];
const HARP_ASIDE = 20;

/**
 * The drum kit's set-aside pictures (music paint): each cymbal and the bass drum's head with only their
 * own drawn pixels; the bass drum's shell, its drawn top between the toms and its hidden sides painted
 * round it column by column in the drawn shell's colours, a dark hoop at each end; the floor tom, a band
 * of its drawn reds per art pixel with its head painted over its top. All on the art's 2 px grid.
 */
function drumPaint(): Paint[] {
  const A: [number, number] = [490, 184], G: [number, number] = [492, 184], H: [number, number] = [498, 184];
  const J: [number, number] = [504, 184], LAV: [number, number] = [476, 184], LAV2: [number, number] = [490, 200];
  const FL: [number, number] = [516, 204], FO: [number, number] = [518, 204], FM: [number, number] = [520, 204];
  const fill = (x: number, y: number, w: number, h: number, like: [number, number]): Paint => ({ fill: { x, y, w, h }, like });
  const even = (v: number): number => 2 * Math.round(v / 2);
  const out: Paint[] = [
    // the cymbals, each its own pixels only (the ride without the tom head and the splash under it; the
    // splash without the ride over it, its back edge inked)
    { from: { x: 456, y: 162, w: 28, h: 18 }, to: [456 + DRUM_ASIDE.crash, 162], round: true },
    { from: { x: 508, y: 168, w: 28, h: 14 }, to: [508 + DRUM_ASIDE.ride, 168], round: true },
    { clear: { x: 508 + DRUM_ASIDE.ride, y: 180, w: 8, h: 2 } },
    { clear: { x: 528 + DRUM_ASIDE.ride, y: 180, w: 8, h: 2 } },
    { from: { x: 526, y: 178, w: 18, h: 10 }, to: [526 + DRUM_ASIDE.splash, 178] },
    { clear: { x: 526 + DRUM_ASIDE.splash, y: 178, w: 12, h: 2 } },
    fill(530 + DRUM_ASIDE.splash, 178, 8, 2, A),
    // (and gone from where they are drawn: the toms under them end at their drawn heads, not a yellow rim)
    ...[{ x: 456, y: 162, w: 28, h: 18 }, { x: 508, y: 168, w: 36, h: 20 }].map((r): Paint => ({ fill: r, like: [900, 0], only: CYMBAL })),
    // the bass drum's head, without the toms' feet over its top and the stands' legs over its lower corners
    { from: { x: 482, y: 200, w: 34, h: 20 }, to: [482 + DRUM_ASIDE.head, 200] },
    // (its top: the drawn dark rim over it, under the feet too, so nothing shows into the shell over its edge)
    fill(482 + DRUM_ASIDE.head, 198, 34, 2, A),
    fill(482 + DRUM_ASIDE.head, 200, 8, 2, A),
    fill(508 + DRUM_ASIDE.head, 200, 8, 2, A),
    { clear: { x: 480 + DRUM_ASIDE.head, y: 214, w: 4, h: 4 } },
    { clear: { x: 514 + DRUM_ASIDE.head, y: 214, w: 4, h: 6 } },
    { clear: { x: 482 + DRUM_ASIDE.head, y: 218, w: 2, h: 2 } },
    // its shell's drawn top
    { from: { x: 492, y: 180, w: 14, h: 20 }, to: [492 + DRUM_ASIDE.shell, 180] },
  ];
  // its sides: for each art pixel's column, the band between the hoops where the shell's surface
  // (x = 499 + 17 cos a, h = 10 + 10 sin a, from floor row 202 to 219) is drawn
  // (the columns next to its drawn top, 490 and 506, are the dark outline drawn down either side of it: in the
  // shell's colour, they showed from home as an orange wedge in front of each rack tom's edge)
  const sides: [number, [number, number]][] = [[480, A], [482, A], [484, J], [486, H], [488, G], [490, A], [506, A], [508, J], [510, H], [512, J], [514, A], [516, A]];
  for (const [x, c] of sides) {
    const cs = Math.max(-1, Math.min(1, (x + 1 - 499) / 17)), h = 10 + 10 * Math.sqrt(1 - cs * cs);
    const b = even(202 - h), f = even(220 - h), X = x + DRUM_ASIDE.shell;
    out.push(fill(X, b, 2, f - b, c), fill(X, b, 2, 2, A), fill(X, f - 2, 2, 2, A));
  }
  // the floor tom: per column its head (back edge to the hoop at its front), then its shell down to the floor
  const { z: cz, h: h1, q } = FLOOR_TOM, r = 11, ry = r * q;
  const bands: [number, [number, number]][] = [[514, A], [516, FL], [518, FO], [520, FM], [522, FM], [524, FO], [526, FL], [528, FL], [530, FO], [532, FL], [534, A]];
  for (const [x, c] of bands) {
    const u = (x + 1 - 525) / r;
    if (Math.abs(u) > 1) continue;
    const s = Math.sqrt(1 - u * u), X = x + DRUM_ASIDE.floor;
    const top = even(cz - h1 - ry * s), edge = even(cz - h1 + ry * s), bot = even(cz + ry * s);
    out.push(fill(X, top, 2, edge - top, x + 1 > 528 ? LAV2 : LAV), fill(X, top, 2, 2, A), fill(X, edge - 2, 2, 2, A));
    out.push(fill(X, edge, 2, bot - edge, c), fill(X, bot - 2, 2, 2, A));
    if (c === A) out.push(fill(X, top, 2, bot - top, A));
  }
  return out;
}

/**
 * The lounge kotatsu's quilt: its floor outline as drawn (x, z px), anticlockwise from the front's left end, each
 * corner the drawn art-pixel steps (art rows 356-403 at QUILT_H px up, rows 400-403 on the floor): with one slanted
 * side across each corner, its corners came out smooth chamfers where the art draws stairs.
 */
const QUILT: [number, number][] = [
  [516, 404], [572, 404], [572, 402], [574, 402], [574, 400], [576, 400], [576, 378], [574, 378], [574, 376], [570, 376], [570, 374], [568, 374],
  [568, 372], [520, 372], [520, 374], [518, 374], [518, 376], [514, 376], [514, 378], [512, 378], [512, 400], [514, 400], [514, 402], [516, 402],
];
const QUILT_H = 14;
/**
 * The quilt's sides, a panel along each run of QUILT. Those the picture never shows wear the quilt inside its
 * outline: its east and west sides 4.5 px in, its back 32 px lower down its front, its back corners' steps 26.
 */
function quiltSides(): Panel[] {
  return QUILT.map(([x0, z0], i): Panel => {
    const [x1, z1] = QUILT[(i + 1) % QUILT.length];
    const long = Math.abs(x1 - x0) + Math.abs(z1 - z0) > 4;
    const off: [number, number] | undefined =
      x0 === x1 && long ? [x0 > 544 ? -4.5 : 4.5, 0] : z0 === 372 && z1 === 372 ? [0, 32] : Math.max(z0, z1) <= 378 ? [0, 26] : undefined;
    return { panel: [[x0, z0, 0], [x1, z1, 0], [x1, z1, QUILT_H], [x0, z0, QUILT_H]], ...(off ? { off } : {}) };
  });
}

export const ROOM_DEFS: Record<RoomKey, RoomDef3D> = {
  lounge: {
    walls: [
      // west of the hall door: back wall, the corner that steps out, the wing's back wall
      { run: "ew", x0: 270, x1: 416, base: 192 },
      // (`drawnFace`: from home each leaning face wears the picture as drawn, its north and south ends the drawn stairs,
      // not two smooth slanted edges)
      { run: "ns", x: 256, z0: 180, z1: 256, lean: "e", drawnFace: true },
      { run: "ew", x0: 224, x1: 256, base: 256 },
      // east of it, mirrored
      { run: "ew", x0: 512, x1: 658, base: 192 },
      { run: "ns", x: 658, z0: 180, z1: 256, lean: "w", drawnFace: true },
      { run: "ew", x0: 672, x1: 704, base: 256 },
    ],
    keep: [
      { x: 420, y: 126, w: 88, h: 34 }, // door rug
      { x: 286, y: 414, w: 36, h: 16 }, // wall trim
      // the game pad's lead lies on the floor in front of the console (the pad is a low block: see cuts)
      { x: 588, y: 358, w: 20, h: 8 },
    ],
    rules: [
      // The writing desk: a top 4 px thick over two drawer pedestals, on three short feet. The cake
      // on it is turned on a lathe: its straight side (sponge, cream, the ink under it) as high as the art
      // draws it, its berries heaped on top; its pixels are set aside first, without the desk and the drop
      // shadow round it, and the desk top under it is made whole (see paint). It wears the picture where
      // it lies all over (proj): the back of its heap, seen from high up, runs on to the drawn top outline
      // instead of a loose ring of it.
      {
        at: [336, 262],
        // (`hard`: the cake's rim seen from high up was traced by faint dots, its edge half covered)
        hard: true,
        kind: "fold",
        frontH: 24,
        model: [
          { x: [316, 390], z: [256, 276], h: [20, 24] },
          { x: [318, 388], z: [258, 276], h: [2, 20], top: false },
          ...[[318, 326], [348, 358], [380, 388]].flatMap(([a, b]): Block[] => [
            { x: [a, b], z: [270, 276], h: [0, 2], top: false },
            { x: [a, b], z: [258, 264], h: [0, 2], top: false, off: [0, 12] },
          ]),
        ],
        lathe: [
          {
            at: [368, 268],
            // (its foot flares out to 15: round, a foot of 12 drew its bottom outline as an arc, desk showing under its
            // ends; wider, it reaches every drawn step of its straight bottom row and is cut to them, `cut`)
            rings: [[24, 15], [25, 13], [36, 13], [37.5, 12], [40, 10.5], [42, 8.5], [44, 6.5], [45.5, 4], [46.5, 1.5], [47, 0]],
            squash: 0.48,
            lid: false,
            proj: true,
            off: [-300, 0],
            turn: true,
            cut: true,
          },
        ],
      },
      // the chairs either side of the lamp face each other: their backs are the tall posts (no cast shadow:
      // the left one's post laid a khaki wedge across its seat from home; the art draws their shade under them)
      // (the left one's back's side toward its seat, seen edge-on from home, wears the picture's column just inside
      // the post, `innerSide`: its outline, not the wood's tan, beside the wall; "proj" there would match home to
      // the pixel but turn that side into a dark triangle when the camera swings round to see it)
      // (now "proj" from home, which sees it edge-on as a screen px sliver: there it wears what the picture draws
      // beside the post, lit as drawn: the wall, left see-through, `ringless`, and the seat; once the camera has turned
      // to it, `turned`, its outline)
      // (both chairs' legs 4 px: the dark row under the seat's front, rows 216-217 between the legs, is the seat's
      // own; on legs of 6 it fell in the gap, and the rug showed there)
      { at: [296, 180], cast: false, model: sideChair({ post: [292, 300], seat: [300, 318], front: 222, topRow: 194, seatH: 10, legH: 4, postTop: 172, legs: [[292, 300], [310, 318]], innerSide: { art: "proj", lit: "south", turned: { col: 299 } } }) },
      { at: [408, 180], cast: false, model: sideChair({ post: [404, 412], seat: [386, 404], front: 222, topRow: 194, seatH: 10, legH: 4, postTop: 172, legs: [[386, 394], [404, 412]] }) },
      // the floor lamp: a round foot, a pole and a drum shade, straight below and narrowing to its open top
      // (its rings are drawn flatter than a true circle)
      {
        at: [367, 186],
        // (`hard`: from high up faint dots traced an arc outside the shade's outline, its edge half covered)
        hard: true,
        lathe: [
          // (its foot's bottom flares out to 16, cut to the drawn foot: at 11 its straight bottom outline, rows 206-207,
          // came out an arc a row short; its rim runs up to 4.25, so its back edge (204 - 12.5 * 0.3 - 4.25) is the drawn
          // back outline's top, row 196 (at 5 it reached up into row 195, a dark row over the rug); and its shade's bottom
          // sits at 37.5, its front edge on the drawn row 169, not half a px under it, the pole up into it)
          // (the pole as wide as drawn, x 364-369: at r 2.5 half of each outline column was the wall behind it)
          { at: [367, 204], rings: [[0, 16], [1.5, 12.5], [4.25, 12.5], [6, 4]], squash: 0.3, turn: true, cut: true },
          { rod: [[367, 204, 5], [367, 204, 38]], r: 3, seg: 12, turn: true },
          { at: [367, 204], rings: [[37.5, 12], [46, 12], [57.5, 7]], squash: 0.3, turn: true, cut: true },
        ],
      },
      // the plant beside it: its pot turned on a lathe (the leaves are cut off it: see cuts); its bottom ring
      // reaches the drawn bottom ink's row (the art's alpha cuts it to the drawn shape)
      { at: [335, 198], lathe: [{ at: [335, 202], rings: [[0, 8], [3, 8.2], [7, 9], [8, 9.5]], squash: 0.42, turn: true, cut: true }] },
      // the pair of shoes by the hall door: low soles, each a slipper's outline as drawn, 4 px high
      { at: [552, 236], model: [{ poly: [[550, 232], [554, 232], [558, 236], [558, 244], [556, 246], [548, 246], [546, 244], [546, 236]], h: [0, 4] }] },
      { at: [566, 238], model: [{ poly: [[564, 234], [568, 234], [572, 238], [572, 246], [570, 248], [562, 248], [560, 246], [560, 238]], h: [0, 4] }] },
      // the little blue statue beside them: a cut-out 3 px thick, so every side is its outline's own colour, a clean
      // dark rim seen from above (round behind, `bulge`, it stepped in 2 px an art pixel from its edge: a saw of dark
      // teeth down its profile; 4 px or more, its sides run outline, colour, outline: blue teeth along its top)
      { at: [400, 390], kind: "stand", thick: 3 },
      // The kotatsu: its quilt hangs from the table to the floor all round (14 px high, its corners
      // cut as the art draws them), the board lies on top of it, 4 px thick.
      {
        at: [544, 384],
        kind: "fold",
        frontH: 16,
        model: [
          // (its top; then its sides, each a panel round its outline, QUILT: the front and its corners' steps as drawn,
          // the east and west sides in the quilt just inside its outline, the back ones in its front's folds)
          { poly: QUILT, h: [0, QUILT_H], sides: false },
          ...quiltSides(),
          { x: [522, 566], z: [372, 404], h: [14, 18] },
        ],
      },
      // the two floor chairs either side of it: a low frame, a cushion, and a backrest on the outer side
      {
        at: [489, 370],
        model: [
          { x: [486, 510], z: [384, 396], h: [0, 4] },
          { x: [492, 510], z: [384, 396], h: [4, 6] },
          { x: [486, 492], z: [384, 396], h: [4, 18] },
        ],
      },
      {
        at: [599, 370],
        model: [
          { x: [578, 602], z: [384, 396], h: [0, 4] },
          { x: [578, 596], z: [384, 396], h: [4, 6] },
          { x: [596, 602], z: [384, 396], h: [4, 18] },
        ],
      },
      // the pile of books by the bookcase: an open one on the floor, a pair behind it, a tall stack
      {
        at: [535, 205],
        model: [
          { x: [524, 546], z: [204, 218], h: [0, 4] },
          { x: [530, 546], z: [196, 204], h: [0, 12] },
          // (the stack stands where its drawn front ends, at row 210 with the drawn shadow below it: its sides
          // end at its bottom outline, not run on in its dark down to a floor 6 rows nearer)
          // (its left side, seen edge-on from home, wears what the picture draws there, the gap's dark, lit as drawn: its
          // book colours were a 1 px olive line down the gap; turned toward it, the covers, `turned`)
          { x: [544, 558], z: [200, 210], h: [0, 28], left: { art: "proj", lit: "south", turned: { col: 44.5 } }, right: { col: 44.5 } },
          // (the pink ribbon down its side ends at its drawn bottom outline, row 197: run on to the floor's shadow,
          // its sides' lowest rows and its underside's back half were see-through, a notched step over the green
          // book's side; its underside its right outline's dark)
          { x: [558, 562], z: [206, 210], h: [13, 28], left: { col: 46.5 }, right: { col: 46.5 }, bottom: { col: 560.5 } },
          // (and its end, lying on the floor in front of the stack as drawn: a sliver whose top is the drawn red)
          { x: [554, 560], z: [211, 213], h: [0, 1], front: { off: [0, -2] } },
        ],
      },
      // The media console: a top 3 px thick on an end panel at each end, a low rail along the front
      // and the floor showing between. Its left end is hidden by the router in the art, so it is the
      // right end mirrored; the rail and top are made whole where the devices and the TV stood (see paint).
      {
        at: [548, 340],
        kind: "fold",
        frontH: 30,
        model: [
          // (its back edge both drawn rows deep, 309 and 310: from 331 it lost the first, a hairline edge)
          // (and its front edge both drawn rows of its bottom outline deep, 327 and 328: from 18 high it stopped a row
          // short, and on the room px grid the floor showed through under it)
          { x: [486, 602], z: [330, 346], h: [17, 21] },
          // (the left end's side, seen past the router as the camera turns, its outline's dark, not a light column)
          { x: [486, 492], z: [331, 346], h: [0, 18], top: false, left: { col: 486.5 } },
          { x: [596, 602], z: [331, 346], h: [0, 18], top: false },
          // (the rail's top is its drawn dark rows 333-334, its face from 335: 12 high, its top wore the dark
          // row and then a lavender sliver over the face's own dark first row, a doubled outline) (and down to the
          // floor at row 347, so its face has both rows of its drawn bottom outline, 345-346: on 346, 11 high, it
          // had a thin one and a strip of rug under it, over the drawn shadow; its top just under the games
          // console's, which it runs in under)
          { x: [492, 596], z: [345, 347], h: [0, 11.95] },
          // the TV's foot on its top (its pixels set aside: see paint)
          { x: [526, 560], z: [333, 339], h: [21, 27], off: [-386, 0] },
        ],
      },
      // the bookcase is a box that backs onto the wall: 61 rows of front, then its top
      // (it stands on its drawn bottom row, 210: the plant's cuts below took rows 210-211 off its piece, and on 212
      // the whole bookcase sat 2 px low, its top outline a row under the drawn one and the wall's white above it)
      { at: [600, 180], kind: "fold", frontH: 61, sides: true, baseY: 210 },
    ],
    cuts: [
      // the two framed pictures are painted into the walls' art: lift them off, 2 px thick, hung flush on the wall
      // (every card here with a plane, `baseY` or `span`, is lifted clear of it along the line of sight, `sightLift`:
      // straight out, each sat 0.75 px low in the picture once the wheel zooms in)
      { rect: { x: 298, y: 148, w: 42, h: 26 }, kind: "stand", layer: "base", baseY: 194, thick: 2, sightLift: true },
      { rect: { x: 524, y: 148, w: 42, h: 28 }, kind: "stand", layer: "base", baseY: 194, thick: 2, sightLift: true },
      // the flatscreen stands on its foot at the back of the console top (the foot is a block: see rules), its
      // bottom on the foot's top a step in from its front (the dark row under it is the console's back edge)
      // (`sightLift`: its lift clear of its plane along the line of sight, so the dark row under its bezel keeps
      // its full height over the console instead of the bezel sinking most of a pixel into it; that row, its bottom
      // outline, is its own, rows 310-311, and it is 3 px thick, so its sides are its edge's own colour: seen from
      // below, its underside is that outline's dark, not bezel, a dark line, bezel again, nor a slit of rug; its
      // columns as drawn, 514-571: a column more each side took a chip of the console's cream top into its corners)
      { rect: { x: 514, y: 278, w: 58, h: 34 }, kind: "stand", baseY: 337, patch: true, thick: 3, sightLift: true },
      // the two floor cushions in front of the kotatsu, 4 px thick (the rows above them are its quilt)
      {
        rect: { x: 514, y: 404, w: 60, h: 14 },
        kind: "stand",
        model: [
          { x: [516, 544], z: [410, 416], h: [0, 4] },
          { x: [544, 572], z: [410, 416], h: [0, 4] },
        ],
      },
      // Three bunches of flowers, standing in three round vases (the middle one a step nearer), each
      // round from the side. They are drawn over each other: the purple and the blue bunch take their
      // own colours and the ink nearest them, the red one in front takes the rest.
      { rect: { x: 320, y: 348, w: 24, h: 28 }, kind: "stand", baseY: 389, thick: 8, bulge: true, except: [...BUNCH.red, ...BUNCH.blue], ink: BUNCH.ink, under: 4, sightLift: true },
      { rect: { x: 356, y: 348, w: 28, h: 28 }, kind: "stand", baseY: 389, thick: 8, bulge: true, except: [...BUNCH.red, ...BUNCH.purple], ink: BUNCH.ink, under: 4, sightLift: true },
      { rect: { x: 336, y: 354, w: 28, h: 22 }, also: [{ x: 342, y: 376, w: 18, h: 4 }], kind: "stand", baseY: 393, thick: 8, bulge: true, sightLift: true },
      {
        rect: { x: 328, y: 376, w: 48, h: 24 },
        kind: "stand",
        // (each as round at its foot as drawn: its bottom ring reaches the drawn bottom row, so the shadow drawn
        // round its foot meets it; a narrow foot left a row of rug between them)
        lathe: [
          { at: [336, 393], rings: [[0, 6], [13, 6], [14.5, 5]], squash: 0.5, turn: true, cut: true },
          { at: [352, 397], rings: [[0, 6], [13, 6], [14.5, 5]], squash: 0.5, turn: true, cut: true },
          { at: [368, 393], rings: [[0, 6], [13, 6], [14.5, 5]], squash: 0.5, turn: true, cut: true },
        ],
      },
      // the router, a little box and the games console stand on the floor in front of it: boxes, each
      // its lid then its face as drawn (the router's and the console's pixels are set aside first: see paint)
      // (the router on its dark base, a step in at each side as drawn; the box as wide as its drawn outline, on
      // two feet: no side wears the drawn shadow beside them, which is cut away; and it casts none: its
      // shadow lay on the rail behind it as a 3 px column of another lavender, at the console's left end)
      {
        rect: { x: 482, y: 326, w: 14, h: 28 },
        kind: "stand",
        cast: false,
        model: [
          { x: [482, 496], z: [346, 354], h: [2, 20], off: [-400, 0] },
          { x: [484, 494], z: [346, 354], h: [0, 2], off: [-400, 0] },
        ],
      },
      {
        rect: { x: 498, y: 344, w: 14, h: 13 },
        kind: "stand",
        model: [
          { x: [498, 512], z: [352, 358], h: [2, 6] },
          { x: [498, 502], z: [352, 358], h: [0, 2], top: false },
          { x: [508, 512], z: [352, 358], h: [0, 2], top: false },
        ],
      },
      { rect: { x: 576, y: 334, w: 20, h: 22 }, kind: "stand", model: [{ x: [576, 596], z: [346, 356], h: [0, 12], off: [-464, 0] }] },
      // and its game pad, a low block on the floor
      // (as wide as drawn, its right outline column 612 included: the coat rack's cut took it, and drew it nowhere; and
      // on the rows it is drawn on, 345-356, an odd row grid: a row low, its top outline was half gone and its grips
      // ran on into a solid dark bar)
      { rect: { x: 600, y: 345, w: 14, h: 12 }, kind: "stand", model: [{ x: [600, 614], z: [347, 357], h: [0, 2] }] },
      // the plant beside it: its leaves stand in the pot (the pot is a lathe: see rules), on a card that
      // turns to face the camera about the pot's axis, so from every side they are the drawn leaves; it
      // reaches down to the soil, its stems taken from over the pot's rim (the pot's own pixels stay; the
      // stem's brown goes with the leaves, so it and the ink round it stand above the soil, not as a hole)
      { rect: { x: 318, y: 172, w: 34, h: 22 }, kind: "stand", baseY: 201, round: true, except: [0x6b5052, 0xda9f7b, 0xc57f68, 0xb57462, 0xe0b186], ink: [0x3a3a50], sightLift: true },
      // The bunting is drawn across the bookcase: in 3D a garland from the wall to the bookcase's
      // side, its last pennants lying over the bookcase's top as drawn (left on it).
      // (it reaches the bookcase's front corner, 213, a px in front of its face: at 204 and 209 its pennant there
      // hung inside the bookcase, behind its post, the blue of it gone)
      { rect: { x: 550, y: 140, w: 34, h: 14 }, kind: "stand", layer: "top", span: [193, 213], sightLift: true },
      // (the pennant over the bookcase's front corner hangs on its front, so its side runs back plain)
      { rect: { x: 584, y: 146, w: 4, h: 6 }, kind: "stand", layer: "top", baseY: 213, sightLift: true },
      // (the far garland comes out far enough that its last pennant, drawn over the side wall's leaning face and the
      // cap's outline, hangs in front of them, not in the wall: at 224 all but its left column was hidden; its end
      // then runs back to the pin on the cap, a few px over it)
      { rect: { x: 614, y: 172, w: 46, h: 14 }, kind: "stand", layer: "top", span: [213, 235], sightLift: true },
      // (its end lit as the garland is, `upright`: turned steeply back along its span, its string's white came out
      // a grey-blue 233 and its pin a step darker, over the cap's drawn white)
      { rect: { x: 660, y: 172, w: 6, h: 14 }, kind: "stand", layer: "top", span: [235, 228], sightLift: true, upright: true },
      // and the pot plant stands on the floor in front of it: its leaves, then its pot turned on a lathe
      // (its leaves a card that turns to face the camera about the pot's axis, down to the soil as the desk plant's)
      {
        rect: { x: 606, y: 200, w: 34, h: 23 },
        kind: "stand",
        layer: "top",
        baseY: 234,
        sightLift: true,
        round: true,
        except: [0xc78c59, 0xe0b870, 0x7e4b25, 0x905a22, 0xb5754d, 0xa85f46, 0xf1ce8e],
        ink: [0x46465e, 0x565972, 0x3a3a50],
      },
      {
        rect: { x: 608, y: 216, w: 32, h: 26 },
        kind: "stand",
        layer: "top",
        lathe: [{ at: [623, 234], rings: [[0, 9], [1, 10], [10, 12], [12, 12.5]], squash: 0.5, turn: true, cut: true }],
      },
      // (the bookcase's shadow drawn on the floor where the plant's leaves hide its edge: the leaves keep it
      // from reading as a shadow, so it is left off the bookcase here and the rug is mended in under it)
      { rect: { x: 606, y: 208, w: 22, h: 4 }, kind: "stand", model: [] },
      { rect: { x: 628, y: 210, w: 6, h: 2 }, kind: "stand", model: [] },
      // The coat rack, drawn against the media console: a pole on a flat foot, a peg out each side,
      // and a coat hung on the left peg (a cut-out round from the side, centred on the pole).
      // (the coat a card that turns to face the camera, as the plants' leaves: from every side it hangs as drawn;
      // the pegs' pixels drawn over its edge stay with the rack)
      // (`under`: the coat carried on in under the pegs' pixels, so turned, no hole of the rug or the console shows
      // through it beside a peg)
      { rect: { x: 606, y: 310, w: 14, h: 32 }, kind: "stand", baseY: 362, round: true, except: [0xb18a74, 0x916662, 0xd0be9c, 0xb99e86], under: 2, sightLift: true },
      {
        rect: { x: 612, y: 304, w: 28, h: 66 },
        kind: "stand",
        lathe: [
          // (the pole cut to the drawn one, `cut`: its round cap stood a dome 3 px over the drawn top, one art pixel
          // across at rows 308-309)
          { rod: [[623, 362, 0], [623, 362, 54]], r: 3, seg: 12, caps: true, turn: true, cut: true },
          { rod: [[625, 362, 42], [632, 362, 43]], r: 2, seg: 6, caps: true },
          { rod: [[621, 362, 47], [617, 362, 47.5]], r: 1.5, seg: 6 },
          { rod: [[621, 362, 29.5], [617.5, 362, 29.5]], r: 1, seg: 6 },
        ],
        // (its foot as drawn: x 612-633, its top outline on row 354, its front edge's outline on rows 366-367, each
        // corner the drawn art-pixel steps: with slanted corners its ends came out round, a px and a half low over the
        // drawn shadow beside them)
        model: [
          {
            poly: [[616, 358], [630, 358], [630, 360], [632, 360], [632, 362], [634, 362], [634, 366], [630, 366], [630, 368], [616, 368], [616, 366], [612, 366], [612, 362], [614, 362], [614, 360], [616, 360]],
            h: [0, 4],
          },
        ],
      },
    ],
    lights: [
      // (the floor lamp has no light of its own: 8 px off the back wall, any point light laid a smooth warm
      // gradient on the flat grey plaster round the shade, which the art does not draw)
      // the TV's light: out in front of the screen and above it, so it falls on the kotatsu and the
      // floor in front (no glow sprite: the screen itself is the bright thing)
      { x: 544, y: 380, h: 60, color: 0x8fc4ff, intensity: 0.5, distance: 6, when: "tv", flicker: 0.2 },
      // (no cyan light by the book stack: it laid a smooth bright glow on the blue book the art draws flat)
      // (no daylight through the front doorway: it lit the doorstep a smooth warm gradient brighter than drawn)
    ],
    period: 32,
    // the rug under the flower vases: its weave (the shadows drawn round the vases' and the statue's feet
    // stay), then its top edge and top-left corner
    mend: [
      { rect: { x: 324, y: 354, w: 88, h: 50 }, tile: { x: 384, y: 356, w: 4, h: 4 }, keepShade: true },
      { rect: { x: 322, y: 350, w: 30, h: 12 }, from: [56, 0] },
      { rect: { x: 352, y: 350, w: 28, h: 12 }, from: [28, 0] },
      { rect: { x: 320, y: 354, w: 8, h: 24 }, from: [0, 24] },
      // the floor under the turned pots, the lamp's foot, the coat rack's foot, the devices by the console and
      // the TV's foot (nothing casts a shadow here, `drawnShadows`: the shadows drawn round them stay, `keepShade`)
      // (the desk plant's and the lamp's: the base art draws them there too, so the rug's own rows are
      // tiled in: a dark border row, then rows of 8 px, plain, 8 px and 6 px repeats)
      ...[[324, 22], [352, 32]].flatMap(([x, w]) => [
        { rect: { x, y: 198, w, h: 2 }, tile: { x: 318, y: 198, w: 2, h: 2 }, keepShade: true },
        { rect: { x, y: 200, w, h: 2 }, tile: { x: 318, y: 200, w: 8, h: 2 }, keepShade: true },
        { rect: { x, y: 202, w, h: 2 }, tile: { x: 318, y: 202, w: 2, h: 2 }, keepShade: true },
        { rect: { x, y: 204, w, h: 2 }, tile: { x: 318, y: 200, w: 8, h: 2 }, keepShade: true },
        { rect: { x, y: 206, w, h: 2 }, tile: { x: 320, y: 206, w: 6, h: 2 }, keepShade: true },
        { rect: { x, y: 208, w, h: 2 }, tile: { x: 320, y: 208, w: 6, h: 2 }, keepShade: true },
      ]),
      { rect: { x: 610, y: 234, w: 30, h: 10 }, base: true, keepShade: true },
      { rect: { x: 610, y: 364, w: 26, h: 4 }, base: true, keepShade: true },
      { rect: { x: 610, y: 366, w: 26, h: 2 }, from: [32, 0], keepShade: true },
      { rect: { x: 574, y: 344, w: 26, h: 14 }, base: true, keepShade: true },
      { rect: { x: 480, y: 342, w: 32, h: 18 }, base: true, keepShade: true },
      { rect: { x: 514, y: 312, w: 58, h: 8 }, base: true },
      // (the floor under the console rail's drawn bottom outline, which the rail's face now wears: the drawn shadow
      // below it, so the rail's bottom edge meets shadow, not a rug dot left there by the painting back)
      { rect: { x: 492, y: 345, w: 104, h: 2 }, tile: { x: 530, y: 347, w: 2, h: 2 }, all: true },
      // the rug beside the bookcase runs on under it; the bookcase's shadow drawn on it stays
      { rect: { x: 582, y: 192, w: 2, h: 4 }, from: [-64, 0], keepShade: true },
      { rect: { x: 582, y: 196, w: 24, h: 16 }, from: [0, 24], keepShade: true },
      // (beside the plant pot, from the rug just mended to its left: the floor below is the pot's)
      { rect: { x: 606, y: 196, w: 18, h: 16 }, from: [-24, 0], keepShade: true },
      { rect: { x: 624, y: 192, w: 16, h: 20 }, from: [0, 64], keepShade: true },
      // the tall stack of books' shadow drawn beside it, up into the skirting, stays
      { rect: { x: 558, y: 186, w: 6, h: 24 }, base: true, keepShade: true },
      // the rug behind the writing desk: the base art draws the desk's left half there, a step apart from the
      // loose art's, so its outline and corners were left lying on the rug. Its border band (6 px repeats)
      // is run in from the left of the desk, and right of the base's desk the base art is the rug as drawn
      { rect: { x: 314, y: 222, w: 46, h: 28 }, tile: { x: 304, y: 222, w: 6, h: 28 }, all: true },
      { rect: { x: 360, y: 222, w: 34, h: 28 }, base: true, all: true },
    ],
    paint: [
      // the router and the games console, set aside for their boxes (the console's ends and rail are painted over them below)
      { from: { x: 480, y: 322, w: 18, h: 34 }, to: [80, 322] },
      { from: { x: 574, y: 332, w: 24, h: 28 }, to: [110, 332] },
      // the bowl of fruit on the desk, set aside for its lathe; then only its own pixels kept there
      { from: { x: 354, y: 216, w: 30, h: 36 }, to: [54, 216] },
      { fill: { x: 54, y: 216, w: 30, h: 36 }, like: [900, 0], only: [0xca8854, 0xa79796] },
      // the TV's foot, set aside for its block (its top, hidden under the screen, is filled in)
      { from: { x: 526, y: 312, w: 34, h: 6 }, to: [140, 312] },
      { fill: { x: 140, y: 306, w: 34, h: 6 }, like: [142, 312] },
      // (its top's front, in front of the screen: the dark row drawn under the screen)
      { fill: { x: 140, y: 310, w: 34, h: 2 }, like: [526, 310] },
      { fill: { x: 140, y: 316, w: 2, h: 2 }, like: [142, 316] },
      { fill: { x: 172, y: 316, w: 2, h: 2 }, like: [170, 316] },
      // the console's left end, under the router: its right end panel mirrored, then its top's edge
      // and its rail beside it; its rail where the devices stand in front of it; its top where the TV
      // stands on it
      { from: { x: 596, y: 325, w: 6, h: 21 }, to: [486, 325], flip: "x" },
      { from: { x: 520, y: 325, w: 6, h: 22 }, to: [492, 325] },
      { from: { x: 520, y: 334, w: 14, h: 13 }, to: [498, 334] },
      { from: { x: 540, y: 334, w: 20, h: 13 }, to: [576, 334] },
      { from: { x: 516, y: 314, w: 54, h: 4 }, to: [10, 420] },
      // (from the TV's own left column, 514: the copy's first column, x 488, is the console's lavender left corner,
      // which landed at 512 as a speck in the dark back edge row beside the TV)
      { from: { x: 490, y: 310, w: 22, h: 8 }, to: [514, 310] },
      { from: { x: 488, y: 310, w: 24, h: 8 }, to: [536, 310] },
      { from: { x: 488, y: 310, w: 14, h: 8 }, to: [560, 310] },
      // (where the TV stood, its back edge row and the screen's own dark bottom row lying on it, both
      // drawn under the screen: from home the bezel shows on the dark row, not on the top's cream)
      { fill: { x: 514, y: 309, w: 58, h: 3 }, like: [500, 309] },
      // (but the shade drawn on it either side of the TV's foot stays: set aside above, put back)
      { from: { x: 10, y: 420, w: 12, h: 4 }, to: [516, 314] },
      { from: { x: 50, y: 420, w: 14, h: 4 }, to: [556, 314] },
      // and the desk top it stood on, made whole from the left-hand panel; the shadow drawn round the cake's foot
      // is put back on it (its grey kept aside first: nothing casts one here, `drawnShadows`)
      { from: { x: 358, y: 250, w: 2, h: 2 }, to: [940, 620] },
      { from: { x: 316, y: 232, w: 32, h: 20 }, to: [348, 232] },
      { from: { x: 330, y: 232, w: 4, h: 20 }, to: [380, 232] },
      ...[
        { x: 356, y: 246, w: 2, h: 4 },
        { x: 378, y: 246, w: 2, h: 4 },
        { x: 358, y: 248, w: 2, h: 2 },
        { x: 376, y: 248, w: 2, h: 2 },
        { x: 358, y: 250, w: 20, h: 2 },
      ].map((fill): Paint => ({ fill, like: [940, 620] })),
      // the gap between the books of the tall stack is their shadowed back, not the floor's shadow
      { fill: { x: 544, y: 190, w: 4, h: 2 }, like: [548, 190] },
      // the tall stack of books' sides: each book's cover colour, not its spine's bands run back (a
      // column set aside at x 44: the blue book, the gap, the green book, its bottom outline)
      { fill: { x: 44, y: 182, w: 2, h: 6 }, like: [548, 182] },
      { fill: { x: 44, y: 188, w: 2, h: 6 }, like: [546, 188] },
      { fill: { x: 44, y: 194, w: 2, h: 14 }, like: [548, 194] },
      { fill: { x: 44, y: 208, w: 2, h: 9 }, like: [546, 208] },
      // the pink ribbon's sides: pink to its outline, then nothing under it as at its front (not the
      // drawn ribbon's notched edge, which left a torn line over the stack's side below)
      { fill: { x: 46, y: 182, w: 2, h: 14 }, like: [558, 188] },
      { fill: { x: 46, y: 196, w: 2, h: 2 }, like: [546, 188] },
      { clear: { x: 46, y: 198, w: 2, h: 4 } },
    ],
    solidEdges: true,
    // (the wall drawn right of the left chair's post, which its seat-side face wears from home: see-through, not ringed in ink)
    // (and the game pad's cut top-right corner and its two grips, the drawn shadow and floor between them, as drawn:
    // ringed, its bottom was one solid dark bar)
    ringless: [{ x: 300, y: 170, w: 2, h: 24 }, { x: 612, y: 345, w: 2, h: 2 }, { x: 600, y: 355, w: 14, h: 2 }],
    flatRound: true,
    // (the side walls' leaning faces as drawn: lit, the left one came out an off-palette blue-grey)
    flatSideWalls: true,
    // (no parallax swing, which turned the whole room a few degrees off the drawing)
    sway: 0,
    wallShadows: false,
    edgeAlpha: 0.04,
    // (the art draws every drop shadow: cast ones lay grey smudges beside the TV, the coat rack and the desk,
    // a wedge in the hall doorway, and blobs darkened the floor round every foot)
    drawnShadows: true,
    mood: mood(0xffe6c4, 0.22),
  },
  gym: {
    walls: [
      // (the side walls run down to the front wall drawn flat along the bottom: their ends lit as drawn)
      { run: "ns", x: 160, z0: 116, z1: 320, lean: "e", meetsFront: true },
      { run: "ew", x0: 174, x1: 754, base: 128 },
      { run: "ns", x: 754, z0: 116, z1: 320, lean: "w", meetsFront: true },
      // the two short walls of the passage out at the front, cut off by the edge of the picture (where the art
      // runs their white cap and their face's taupe on down to the bottom edge, outlined: their ends lit as drawn,
      // `meetsFront`, not a grey section block and a dark wedge)
      { run: "ns", x: 480, z0: 354, z1: 384, lean: "e", h: 34, wedgeFrom: 356, stub: true, meetsFront: true, drawnFace: true },
      { run: "ns", x: 626, z0: 354, z1: 384, lean: "w", h: 34, wedgeFrom: 356, stub: true, meetsFront: true, drawnFace: true },
    ],
    keep: [
      { x: 256, y: 158, w: 160, h: 96 }, // rubber mats
      { x: 546, y: 170, w: 124, h: 76 }, // sparring mat
      { x: 414, y: 254, w: 38, h: 66 }, // yoga mat
      { x: 516, y: 356, w: 88, h: 30 }, // door rug
      { x: 256, y: 74, w: 160, h: 52 }, // wall mirror
    ],
    rules: [
      // the medicine ball and the gym ball: solid balls that turn to face the camera (models.ts ball),
      // cut by the drawing (shapes.ts `cut`), so their edge is the art's stepped outline, not a smooth ring
      // (the exercise ball by the mirror too). They cast no shadow-map shadow: the art draws none, and
      // the ball's lay on the floor beside it as a grey crescent.
      { at: [208, 210], kind: "stand", cast: false, lathe: [cutBall(ball(208, 209, [16.4, 15.4]))] },
      { at: [336, 297], kind: "stand", cast: false, lathe: [cutBall(ball(336, 297, [16.4, 15.4]))] },
    ],
    cuts: [
      // Solid pieces, read off the art (see models.ts). Round things lying on their side (the
      // plates of a dumbbell) are as deep as they are high, so the art's height splits evenly.
      // the dumbbell rack, free of the wall: an end frame each side (open in the middle as drawn,
      // their sides plain frame dark: RACK_SIDE, see paint), two shelves between them, and four
      // dumbbells on each shelf, stood apart, the lower ones up to the shelf over them (no slit of
      // wall between)
      {
        rect: { x: 192, y: 94, w: 64, h: 50 },
        kind: "stand",
        model: [
          { x: [194, 202], z: [134, 142], h: [0, 38], left: { col: RACK_SIDE + 1 }, right: { col: RACK_SIDE + 1 } },
          { x: [248, 256], z: [134, 142], h: [0, 38], left: { col: RACK_SIDE + 1 }, right: { col: RACK_SIDE + 1 } },
          // (each shelf in two: its top behind the dumbbells' fronts plain frame dark, seen only in the
          // slits between them from a turned view; the 2 px in front of them wearing the art, as from home)
          ...[[24, 30], [6, 12]].flatMap(([h0, h1]): Block[] => [
            { x: [202, 248], z: [134, 140], h: [h0, h1], top: { col: RACK_SIDE + 1 }, front: false },
            { x: [202, 248], z: [140, 142], h: [h0, h1], back: false },
          ]),
          // (their sides plain frame dark too: the light heads drawn across the slits between them, run
          // back along a side, showed as white slivers beside each)
          ...[202, 214, 226, 238].flatMap((x): Block[] => [
            { x: [x, x + 10], z: [134, 140], h: [30, 38], left: { col: RACK_SIDE + 1 }, right: { col: RACK_SIDE + 1 } },
            { x: [x, x + 10], z: [134, 140], h: [12, 24], left: { col: RACK_SIDE + 1 }, right: { col: RACK_SIDE + 1 } },
          ]),
          // the light T drawn across each slit (a head over the two dumbbells' edges and its stem down the
          // slit): a post 2 px deep standing in the slit at the dumbbells' front, so the T is all on that
          // front from every side (on the shelf top behind, it ran back as a slanted white sliver)
          ...[212, 224, 236].flatMap((x): Block[] => [
            { x: [x, x + 2], z: [138, 140], h: [30, 36], left: { col: RACK_SIDE + 1 }, right: { col: RACK_SIDE + 1 } },
            { x: [x, x + 2], z: [138, 140], h: [12, 18], left: { col: RACK_SIDE + 1 }, right: { col: RACK_SIDE + 1 } },
          ]),
        ],
      },
      // a dumbbell on the floor by it: plates stepped in at their outer ends as drawn, and the bar
      {
        rect: { x: 262, y: 128, w: 50, h: 22 },
        kind: "stand",
        model: dumbbell(4.5, [[264, 266, 136, 142], [266, 268, 132, 146], [268, 276, 130, 148]], [276, 298, 136, 142]),
      },
      // a kettlebell: a round body, its handle over it (models.ts kettlebell). No shadow-map shadow: the
      // art draws none, and its round one lay beside it on the floor as a soft grey crescent
      {
        rect: { x: 322, y: 128, w: 26, h: 28 },
        kind: "stand",
        cast: false,
        ...kettlebell(335, 147.7),
      },
      // the treadmill: its deck low on the floor (as wide as drawn, row by row), the console up on
      // posts at the far end, a handrail each side
      {
        rect: { x: 420, y: 90, w: 56, h: 92 },
        kind: "stand",
        model: [
          { x: [430, 466], z: [140, 176], h: [0, 4] },
          { x: [432, 464], z: [176, 178], h: [0, 2] },
          { x: [428, 430], z: [140, 156], h: [0, 4] },
          { x: [466, 468], z: [140, 156], h: [0, 4] },
          // the console, its handles down its sides from under its top corners as drawn: they are lower
          // and half as deep, their tops on the rail's run into it (as one block its top corners stood a
          // px out past the drawn ones from home, outline over the wall)
          { x: [436, 460], z: [134, 138], h: [14, 38] },
          { x: [434, 436], z: [136, 138], h: [14, 32] },
          { x: [460, 462], z: [136, 138], h: [14, 32] },
          { x: [434, 438], z: [134, 138], h: [0, 16] },
          { x: [458, 462], z: [134, 138], h: [0, 16] },
          // the handrails, bent as drawn: out of the console's top corner, down beside it to the deck; an
          // inner rail out of its side, back in to the post. Each straight run of the drawn pixels ([x0, x1,
          // h0, h1], its rows 136 - h) the front of a block in the posts' middle plane, all of them one flat
          // line of pixels: from home the drawn rail, from every side that line, its steps still meeting
          // corner to corner (round tube with a ball at each bend showed from home as a smooth outlined
          // pipe twice as thick as the drawn rail; strips turned to the camera each about its own line
          // came apart at the steps, the far rail a row of loose dots).
          ...[1, -1].flatMap((s) =>
            ([[432, 436, 30, 32], [430, 432, 28, 30], [428, 430, 24, 28], [426, 428, 12, 24], [428, 430, 0, 14], [430, 432, 16, 24], [432, 434, 14, 16]] as const).map(
              ([x0, x1, h0, h1]): Block => ({
                x: s > 0 ? [x0, x1] : [896 - x1, 896 - x0],
                z: [134, 136],
                h: [h0, h1],
                top: false, bottom: false, back: false, left: false, right: false,
              }),
            ),
          ),
        ],
      },
      // the exercise ball is drawn across the mirror's lower edge: lift the whole ball, and give the
      // mirror its glass back; the ball wears a copy of itself without the glass round it (see paint). No
      // shadow-map shadow, as the other balls: the art draws none, and its lay beside it as a soft grey crescent
      { rect: { x: 364, y: 110, w: 36, h: 36 }, kind: "stand", shape: "ellipse", patch: true, cast: false, lathe: [{ ...cutBall(ball(382, 128, 18.4)), off: [BALL_ASIDE - 364, 0] }] },
      // the dumbbell lying on the rubber mats: lifted off them, the mats filled in under it (the cut
      // stops at the plate's right end: the mats' corner past it stays as drawn, no floor notch in it)
      {
        rect: { x: 360, y: 152, w: 48, h: 20 },
        also: [{ x: 356, y: 160, w: 52, h: 12 }],
        kind: "stand",
        fill: true,
        model: dumbbell(4, [[358, 360, 160, 166], [360, 362, 158, 168], [362, 364, 156, 170], [364, 374, 154, 170]], [374, 392, 160, 166]),
      },
      // The heavy bags hang clear of the floor in front of the wall, each from a bracket at the top
      // of the wall by a round rod, down to the drawn cone of chains on the bag's top (the bag's own
      // shape: no loose chain rods, which turned with the camera or not stuck out past the cone as
      // ragged slivers, and showed a speck past its outline from home).
      // The bag turns to face the camera (its outline stays at its edges) and is cut by the drawing
      // (shapes.ts `cut`): its bottom corners step in and its seam band stands an art px proud
      // exactly as drawn, from every side, and no smooth ring shows past them. It tips to the camera
      // too, about the tip of its cone, where it hangs (a hung bag swings there): from a higher or
      // lower view it is still seen as drawn, its band's ends square, not drawn out into points (and
      // every part of it wears the picture where it lies in it, `proj`, so its far rim, seen from
      // above, is the drawn outline, not the front's pixels mirrored past it). The rod runs from the
      // bracket out to that tip, rising a little (the drawn stem, rows 82..99, from home), so the bag
      // hangs from its end from every side (a rod that stopped short of the cone, 14 px behind it,
      // left the bag floating in front of the wall once the camera turned). It is cut by the drawing
      // too, so no grown, smooth-edged dark rim shows round it. They cast no shadow-map shadow: the art
      // draws none, and a bag's lay on the wall beside it as a grey double.
      ...[0, 64].map((d): CutRule => ({
        rect: { x: 606 + d, y: 76, w: 34, h: 86 },
        kind: "stand",
        cast: false,
        lathe: [
          { at: [623 + d, 154], rings: [[3.2, 0], [3.4, 13.3], [36, 13.3], [44.5, 11.3], [46.5, 9.3], [48.5, 7.3], [52.5, 5.3], [54.5, 3.3]], seg: 24, turn: "ball", tip: 54.5, cut: 2, proj: true },
          // (a flat strip as wide as the drawn stem, outline, light, outline, turned about its own line to
          // face the camera (shapes.ts Rod `face`): from home the drawn stem, from every side a bar with its
          // outline at its edges. A round rod cut by the drawing showed a light speck under the bracket and
          // a 1 px dark hairline beside it when the camera turned, its grazing side wearing the outline.)
          { rod: [[623 + d, 131, 48.5], [623 + d, 154, 54.5]], r: 3, face: true },
        ],
        model: [{ x: [612 + d, 634 + d], z: [128, 132], h: [44, 50] }],
      })),
      // The standing bag, drawn a little flatter than a true circle (its top is 8 rows deep for 14 px
      // across): a seam band round it under its top, with a small grip each side, and the top
      // rising a little to the post, which stands up out of its middle. The bag turns to face the
      // camera and is cut by the drawing, so the seam band is the art's own lip an art px proud and
      // its rounded bottom ends in the drawn outline. It tips to the camera too, about its foot on
      // the struts, so from every side and height it is seen as drawn; its post (its flat top cut by
      // the drawing) and the grips, a ring an art px proud there cut down to the two drawn grips (its
      // top and bottom a hair aslant, so each faces out and up or down, not see-through edge-on),
      // are rings of the same shape, so they turn and tip with it. Every part wears the picture where
      // it lies in it (`proj`): the dome's far rim is the drawn outline. It stands on four short feet,
      // each on a strut stepping in under the bag as drawn; the back two closer in and further back,
      // wholly behind the bag from home (set square behind the front two, the back left one showed
      // past the bag's lower left as a third foot the art does not draw).
      // (no shadow-map shadow and no contact blob: the art draws no shadow under it, and they lay between
      // its feet as a soft grey smudge)
      {
        rect: { x: 702, y: 168, w: 36, h: 76 },
        kind: "stand",
        cast: false,
        blob: false,
        lathe: [
          {
            at: [720, 234],
            rings: [[7.5, 0], [8, 8], [10.5, 10.5], [13, 12.3], [28.6, 12.42], [28.4, 14.2], [32.4, 14.2], [32.6, 12.44], [38.5, 12.5], [40.5, 9], [41.8, 4], [59.2, 4]],
            squash: 0.57,
            seg: 24,
            turn: "ball",
            tip: 8,
            cut: 2,
            proj: true,
          },
        ],
        model: [
          { x: [704, 712], z: [238, 242], h: [0, 4] },
          { x: [728, 736], z: [238, 242], h: [0, 4] },
          // (the back two wear the front two's pixels)
          { x: [712, 718], z: [222, 226], h: [0, 4], off: [-8, 16] },
          { x: [722, 728], z: [222, 226], h: [0, 4], off: [8, 16] },
          // the struts, a brick per art row as drawn, each an art px further in under the bag
          ...[1, -1].flatMap((s) =>
            ([[704, 712, 4, 6], [704, 714, 6, 8], [706, 716, 8, 10]] as const).map(([a, b, h0, h1]): Block => {
              const x: [number, number] = s > 0 ? [a, b] : [1440 - b, 1440 - a];
              return { x, z: [238, 240], h: [h0, h1], bottom: false, left: { col: x[0] + 1 }, right: { col: x[1] - 1 } };
            }),
          ),
          // the back struts, from the back feet in under the bag
          ...[1, -1].flatMap((s) =>
            ([[712, 718, 4, 6], [712, 718, 6, 8], [714, 718, 8, 10]] as const).map(([a, b, h0, h1]): Block => {
              const x: [number, number] = s > 0 ? [a, b] : [1440 - b, 1440 - a];
              return { x, z: [224, 230], h: [h0, h1], bottom: false, off: [-8 * s, 10], left: { col: x[0] + 1 }, right: { col: x[1] - 1 } };
            }),
          ),
        ],
      },
      // The exercise bike, seen from the front: a broad foot at the front and one at the back, the
      // body (the flywheel's case) running back between them, pedals at its sides; the console on
      // top at the front with a grip bent out of each side, and the seat behind it, out of sight from home.
      // (no shadow-map shadow and no contact blob: the art draws none, and they lay beside it as a grey band)
      {
        rect: { x: 684, y: 254, w: 40, h: 68 },
        kind: "stand",
        cast: false,
        blob: false,
        model: [
          { x: [688, 720], z: [314, 320], h: [0, 4] },
          // (the back foot no wider than the pedals and no further back than their tops: from home it is
          // all behind them and the body, as the art hides it; wider and further back, its corners stood
          // out beside and over each pedal, the pedal there a px wider and two rows taller than drawn)
          { x: [690, 718], z: [294, 300], h: [0, 4], off: [0, 20] },
          { x: [700, 708], z: [296, 306], h: [0, 4], off: [0, 8] },
          // the body's front: as drawn its top corners step in an art px, so the column each side is a
          // wedge, its top sloping back along the home line of sight (from home just its drawn front;
          // a square corner stood over the floor the art leaves there, which showed through it as a
          // pale sliver beside the side face)
          // (its sides, seen over the wedges, wear the outline column two rows down, past the gap the art
          // leaves at its corners: not its light stripe one in)
          { x: [696, 712], z: [306, 312], h: [0, 30], left: { col: 695, off: [0, 2] }, right: { col: 713, off: [0, 2] } },
          // (each side samples half a px in from its own line, which lies on a texel edge)
          ...([[694, 696, 694, 0.5], [712, 714, 714, -0.5]] as const).flatMap(([a, b, s, ds]): Panel[] => [
            { panel: [[a, 312, 0], [b, 312, 0], [b, 312, 28], [a, 312, 28]] },
            // (the slope and side sample half a row down: the slope lies along a row's top edge)
            { panel: [[a, 312, 28], [b, 312, 28], [b, 306, 22], [a, 306, 22]], off: [0, 0.5] },
            { panel: [[s, 306, 0], [s, 312, 0], [s, 312, 28], [s, 306, 22]], off: [ds, 0.5] },
          ]),
          // (its top plain body dark, not the front's light stripe, which showed past the front's corner)
          { x: [696, 712], z: [294, 306], h: [0, 22], off: [0, 12], top: { col: 695 }, left: { col: 695 }, right: { col: 713 } },
          // the pedals, each as drawn (rows 290..300): its top the upper rows, its front the lower ones (a
          // top worn 6 rows up stood a dark block over each pedal from home, the pedal twice as tall)
          { x: [690, 694], z: [306, 310], h: [10, 16] },
          { x: [714, 718], z: [306, 310], h: [10, 16] },
          // (the console as wide as drawn down to its bottom row, which steps in: a block as wide as its
          // face to the bottom stood past the drawing at its lower corners, its side showing the floor
          // through the drawn gap under it as a pale sliver; and no wider than its outline: a px wider,
          // its edge wore the floor the art leaves inside each grip's loop, a second pale bar by the grip)
          // (its top the drawn outline row and light row, its front from the row under them: a top an art
          // px higher, worn 2 rows down, stood an outline row over the drawn one and the light band twice)
          { x: [694, 714], z: [306, 310], h: [32, 48] },
          { x: [696, 712], z: [306, 310], h: [30, 32] },
          { x: [702, 706], z: [295, 299], h: [22, 30], off: [0, 14] },
          // (the seat behind it, its back edge in under the console's top from home)
          { x: [696, 712], z: [292, 302], h: [30, 34], off: [0, 30] },
        ],
        // Each grip a loop bent out of the console's side and back into it lower down, in the plane of
        // its front, as drawn: a bar stepping out, a rail down and a bar stepping back in, each a flat
        // strip turned to the camera about its own line (Rod `face`), so from every side it is the drawn
        // line, outline, light, dark, with the floor inside the loop (a round bar out and forward
        // showed as a slab, and with the console's floor-grey edge beside it, a double one). Each is cut by
        // the drawing (shapes.ts `cut`): its ends and edges the drawn steps (square-cut ends stuck out past
        // them as pointed corners, the loop's top a chevron), the floor in the loop see-through.
        lathe: [1, -1].flatMap((s): Rod[] => {
          const m = (x: number): number => (s > 0 ? x : 1408 - x);
          return [
            { rod: [[m(694), 310, 53], [m(689), 310, 48]], r: 2, face: true, cut: 1 },
            { rod: [[m(689), 310, 48.5], [m(689), 310, 38.5]], r: 3, face: true, cut: 1 },
            { rod: [[m(689), 310, 39], [m(694), 310, 35]], r: 2, face: true, cut: 1 },
          ];
        }),
      },
      // the bench: a pad 4 px thick at 12 px on legs under it, the backrest's hinge a round bar
      // through it whose ends show at its sides
      {
        rect: { x: 224, y: 236, w: 34, h: 66 },
        kind: "stand",
        model: [
          { x: [226, 254], z: [250, 300], h: [8, 12] },
          { x: [224, 232], z: [294, 300], h: [0, 8], top: { off: [0, 6] } },
          { x: [248, 256], z: [294, 300], h: [0, 8], top: { off: [0, 6] } },
          { x: [232, 248], z: [296, 300], h: [0, 8], top: { off: [0, 4] } },
          { x: [226, 234], z: [250, 256], h: [0, 8], top: false, off: [-2, 44] },
          { x: [246, 254], z: [250, 256], h: [0, 8], top: false, off: [2, 44] },
        ],
        lathe: [{ rod: [[224, 269, 10], [256, 269, 10]], r: 2, seg: 8, caps: true }],
      },
      // a small dumbbell beside the bench
      {
        rect: { x: 192, y: 290, w: 32, h: 18 },
        kind: "stand",
        model: dumbbell(3.5, [[194, 196, 296, 302], [196, 198, 294, 304], [198, 206, 292, 306]], [206, 212, 296, 302]),
      },
      // the radio, its aerial slanting up out of the top: a thin strip in the line it leans along,
      // wearing the drawn aerial (light core, dark outline) where it lies in the picture and nothing
      // past it (see ringless), so from home it is the drawn aerial and from either side a slanting
      // rod with a clean stepped edge (bricks stepped as drawn showed a dark sawtooth along its back;
      // a round bar's stepped outline would wind round it as a spiral)
      {
        rect: { x: 258, y: 290, w: 30, h: 28 },
        kind: "stand",
        model: [
          { x: [260, 284], z: [308, 316], h: [0, 10] },
          { panel: [[272, 309, 10], [282, 309, 10], [274, 309, 18], [264, 309, 18]] },
        ],
      },
      // the other kettlebell (no shadow-map shadow either)
      {
        rect: { x: 354, y: 256, w: 26, h: 28 },
        kind: "stand",
        cast: false,
        ...kettlebell(367, 275.7),
      },
    ],
    // (no lamps: none is drawn, and their soft pools lit the floor a smooth step brighter than the picture)
    lights: [],
    period: 32,
    paint: [
      // the dumbbell rack's end frames' sides: a strip of the frame's dark (its own columns carry the
      // shelves' light front edges, which ran down a side as a light dashed seam)
      { fill: { x: RACK_SIDE, y: 96, w: 2, h: 48 }, like: [195, 99] },
      // and the wall seen between the lower dumbbells under the shelf, frame dark (the shelf's front
      // edge would show it as tan dashes)
      { fill: { x: 202, y: 118, w: 46, h: 2 }, like: [214, 118], only: [0x8c8783, 0x8a8581] },
      // the exercise ball, aside without the mirror's glass round it
      { from: { x: 364, y: 110, w: 36, h: 36 }, to: [BALL_ASIDE, 110], round: true },
    ],
    solidEdges: true,
    // (the radio's aerial keeps no solid ring: its strip is wider than the drawn aerial)
    // (nor the notches at the top corners of the rack's upper dumbbells: a ring there rounded each
    // drawn stepped bump into a smooth arc)
    ringless: [{ x: 262, y: 286, w: 22, h: 12 }, ...[202, 214, 226, 238].flatMap((x) => [{ x, y: 96, w: 2, h: 2 }, { x: x + 8, y: 96, w: 2, h: 2 }])],
    flatSideWalls: true,
    // (square to the home line of sight, so the long wall edges and the mats stay straight rows of pixels: sway)
    sway: 0,
    // (no cast shadow on the plaster: the art draws none; the treadmill's lay on the wall as a ragged grey band)
    wallShadows: false,
    // (the art's drawn drop shadows are the only ones: the passage stubs threw a dark band on the floor north of
    // them and the rack, treadmill and bench soft grey ones the picture does not draw)
    drawnShadows: true,
    mood: mood(0xf2f5ff, 0.2),
  },
  game: {
    walls: [
      // (it runs down to the front wall drawn flat along the bottom: its end lit as drawn, see the gym)
      { run: "ns", x: 256, z0: 180, z1: 448, lean: "e", meetsFront: true },
      { run: "ew", x0: 270, x1: 594, base: 192 },
      { run: "ns", x: 594, z0: 180, z1: 256, lean: "w" },
      { run: "ew", x0: 608, x1: 672, base: 256 },
      // the short wall by the east door, the one with the red button in it (its end lit as drawn: see the gym's passage)
      { run: "ns", x: 594, z0: 414, z1: 448, lean: "w", h: 30, wedgeFrom: 416, stub: true, meetsFront: true, drawnFace: true },
    ],
    keep: [{ x: 614, y: 258, w: 60, h: 124 }], // door rug
    // the toy chairs' (casting no shadow-map shadow) drawn shadow runs on under their outline: the floor
    // under the outline pixels that touch it is shadow, not floor mended in, so where a turned chair's
    // block falls short of its stepped outline (by its seat's lower corner, its foot, its front leg) the
    // gap is the shadow's grey, not a tan floor triangle or cell (the left chair's pixels; the right one
    // is its mirror image)
    mend: (
      [[474, 362], [474, 364], [474, 366], [474, 368], [478, 368], [480, 368], [482, 368], [474, 370], [476, 370], [478, 370],
        [482, 370], [484, 370], [476, 372], [484, 372], [484, 374], [484, 376], [482, 378], [480, 380]] as const
    ).flatMap(([x, y]) => [x, 1022 - x].map((x) => ({ rect: { x, y, w: 2, h: 2 }, tile: { x: 472, y: 364, w: 1, h: 1 }, keepShade: true }))),
    rules: [
    ],
    cuts: [
      // the five planters hung along the north wall: the leaves a cut-out 6 px thick standing in the
      // pot, then the pot, its strings and the arms they hang from. Where the art draws a string over
      // the leaves the leaves keep its white (a hole there showed the wall through the leaves). They cast
      // no shadow: the art draws none on the wall behind them (a ragged grey patch beside each).
      ...[0, 1, 2, 3, 4].flatMap((k): CutRule[] => [
        { rect: { x: 288 + 64 * k, y: 148, w: 32, h: 18 }, kind: "stand", baseY: 203, thick: 6, cast: false },
        { rect: { x: 288 + 64 * k, y: 140, w: 32, h: 36 }, kind: "stand", lathe: planter(304 + 64 * k), cast: false },
      ]),
      // The card table and the chess table, each with its four chairs, as solid models. Both tables
      // are 12 px high: a top 52 px deep over a 6 px apron, on legs 6 px long. The chairs face the
      // table from the side; the back pair stands a step further back than the front pair. No
      // shadow-map shadow from either: the art paints theirs on the floor, and the chairs' backs threw
      // soft grey smudges on the carpet round them that it does not draw.
      {
        rect: { x: 286, y: 202, w: 132, h: 90 },
        kind: "stand",
        cast: false,
        model: [
          ...table({ x: [320, 384], front: 288, depth: 52, top: 12, thick: 6, legs: [[324, 332], [372, 380]], backSteps: true }),
          // (where a chair's post block runs an art px past its drawn post into its drawn seat, here and at
          // the chess table, its side toward the seat, `innerSide`, is seen edge-on from home: a sliver over the
          // seat, so it wears the picture at its own place, `proj` (a column run back along it streaked the seat
          // band's brown up its back edge, and in plain wood it drew a hairline down the seat), lit as the
          // drawn faces beside it are, `lit`: no darker line down the seat. Once the camera has turned to it,
          // it wears the plain post side, `turned`: not a pale seat-yellow panel)
          ...sideChair({ post: [300, 308], seat: [308, 322], front: 256, topRow: 228, seatH: 10, legH: 6, postTop: 214, legs: [[302, 310], [314, 322]], backSide: gameBackSide([300, 308]) }),
          ...sideChair({ post: [292, 300], seat: [300, 318], front: 288, topRow: 259, seatH: 10, legH: 4, postTop: 237, legs: [[292, 300], [310, 318]], backSide: gameBackSide([292, 300]), innerSide: { art: "proj", lit: "south", turned: gameBackSide([292, 300]) } }),
          ...sideChair({ post: [404, 412], seat: [386, 404], front: 256, topRow: 228, seatH: 10, legH: 6, postTop: 205, legs: [[388, 396], [404, 412]], backSide: gameBackSide([404, 412]) }),
          ...sideChair({ post: [396, 404], seat: [384, 396], front: 288, topRow: 260, seatH: 12, legH: 6, postTop: 246, legs: [[384, 390], [394, 402]], backSide: gameBackSide([396, 404]) }),
          // the box of tissues on the table, as wide as drawn, and a puff of tissue 2 px deep standing
          // out of its top, its top the puff's first rows as drawn (row 238) and its front the rest; its
          // left column an art px lower, as the art rounds its corner, so that step is the puff's own and
          // no face shows the table through it (it all wears the box copied aside, and the table top under
          // it, its painted shadow too, is plain table: see paint)
          // (the box is drawn an odd px off the room's grid: 341..363, the puff 347..357)
          // (a puff 5 px deep and 7 high stood its top 5 rows over the drawn one from home, the tissue
          // half as tall again as drawn; one 2 px deep and 5 high, its top from home as drawn, still
          // stood 2.5 art px over the lid turned: the puff is a low mound, an art px over the lid, back
          // to the lid's back edge, its top the tissue drawn above the slot, its front the rows at the slot)
          { x: [341, 363], z: [258, 266], h: [12, 18], off: [-302, 0] },
          { x: [349, 357], z: [258, 263], h: [18, 20], off: [-276, 0] },
          { x: [347, 349], z: [259, 263], h: [18, 19], off: [-276, 0], left: { col: 348 } },
        ],
      },
      {
        rect: { x: 446, y: 202, w: 132, h: 90 },
        kind: "stand",
        cast: false,
        model: [
          ...table({ x: [480, 544], front: 288, depth: 52, top: 12, thick: 6, legs: [[484, 492], [532, 540]], backSteps: true }),
          // (the front of this one's seat is drawn behind the chair in front of it: it wears its own
          // seat front's right half, set aside twice over: see paint; it stands on floor row 255, as
          // drawn: on 256 its legs' feet ran a row past their drawn ones, the right one a thin brown bar)
          ...sideChair({ post: [452, 460], seat: [460, 478], front: 255, topRow: 227, seatH: 10, legH: 4, postTop: 205, legs: [[452, 460], [470, 478]], seatFront: { off: [SEAT_ASIDE - 460, 0] }, backSide: gameBackSide([452, 460]), innerSide: { art: "proj", lit: "south", turned: gameBackSide([452, 460]) } }),
          ...sideChair({ post: [460, 468], seat: [468, 480], front: 288, topRow: 260, seatH: 12, legH: 6, postTop: 246, legs: [[462, 470], [476, 482]], backSide: gameBackSide([460, 468]) }),
          ...sideChair({ post: [564, 572], seat: [546, 564], front: 256, topRow: 228, seatH: 10, legH: 6, postTop: 205, legs: [[548, 556], [562, 570]], backSide: gameBackSide([564, 572]) }),
          ...sideChair({ post: [564, 572], seat: [546, 564], front: 288, topRow: 259, seatH: 10, legH: 4, postTop: 238, legs: [[546, 554], [564, 572]], backSide: gameBackSide([564, 572]), innerSide: { art: "proj", lit: "south", turned: gameBackSide([564, 572]) } }),
          // the chess pieces standing on the board (see chessPieces)
          ...chessPieces(),
        ],
      },
      // The toy table: a square top turned to the room (its corners cut flat, as drawn), 6 px thick
      // at 16 px, on a leg under each corner; a blue chair pushed in under each back edge, facing it.
      // No shadow-map shadow: the art paints the table's own on the floor, and the chairs' backs threw a
      // soft grey smudge on the carpet behind them that it does not draw.
      { rect: { x: 470, y: 326, w: 84, h: 106 }, kind: "stand", cast: false, model: toyTable() },
      // The pool table: rails 16 px high round a bed of felt 3 px lower, the cabinet set back
      // under them, a leg at each corner. The cue rack stands in front of its near left corner
      // in the art; in 3D it stands on its own, and the corner it hid is the far one, mirrored.
      {
        rect: { x: 300, y: 334, w: 104, h: 80 },
        kind: "stand",
        model: [
          { x: [304, 400], z: [354, 364], h: [6, 16], left: { col: 361, off: [0, 48] }, right: { col: 361, off: [0, 48] } },
          { x: [304, 400], z: [402, 412], h: [6, 16], left: { col: 361 }, right: { col: 361 } },
          { x: [304, 314], z: [364, 402], h: [6, 16], left: { col: 361, off: [0, 10] }, right: { art: "proj" } },
          { x: [390, 400], z: [364, 402], h: [6, 16], left: { art: "proj" }, right: { col: 361, off: [0, 10] } },
          { x: [314, 390], z: [364, 402], h: [6, 13] },
          { x: [316, 388], z: [358, 410], h: [2, 6] },
          ...[[310, 324], [380, 394]].flatMap(([a, b]): Block[] => [
            { x: [a, b], z: [406, 412], h: [0, 6], top: false },
            { x: [a, b], z: [354, 360], h: [0, 6], top: false, off: [0, 52] },
          ]),
          // the two cues lying crossed on the felt, 2 px thick, as the art draws them: a stair of
          // short bricks, one per art row, each as long as that row's cream run (an end brick out
          // to the end's outline), its top the dark row above the cream and the cream, its front the
          // dark row under it (no round bar, whose stepped outline would wind round it as a spiral)
          ...FELT_CUES.map(([r, xs, x0, x1]): Block => ({
            x: [x0 ?? xs, x1 ?? xs + 4],
            z: [r + 13, r + 17],
            h: [13, 15],
            off: [POOL_ASIDE - 322, 0],
            bottom: false,
          })),
          // the balls (see POOL_BALLS): a low stepped cluster on the felt, a block per art column as drawn
          ...POOL_BALLS.map(([x, r0, r1]): Block => {
            const t = r1 - r0 >= 6 ? 4 : 2;
            return { x: [x, x + 2], z: [r0 + 13 + t, r1 + 13], h: [13, 13 + t], off: [POOL_ASIDE - 322, 0], bottom: false, left: { col: x + 1 }, right: { col: x + 1 } };
          }),
        ],
      },
      // The cue rack: a tray 8 px high whose bottom corners step in as drawn (three blocks), a dark
      // board standing up out of its back, and four cues, each a round stick standing upright in its
      // hole in the tray top, up to its own tip, turned to the camera
      // so its dark edges stay its edges: square, its flat front the drawn column of pixels and its
      // top a flat square end as drawn (a round stick showed a smooth dark cap on top, and its
      // grazing edge a dashed hairline of the board beside it). The cues wear the rack copied aside without the pool table's
      // corner (CUE_ASIDE); the tray and board wear a second copy with the cues painted out of the
      // board and the tray top (BOARD_ASIDE, see paint), so from the side the board is plain and no
      // cue lies painted flat on the tray. It casts no shadow-map shadow: the board's, thrown north,
      // lay as a dark stepped blob across the felt, where the art draws none.
      {
        rect: { x: 290, y: 376, w: 30, h: 72 },
        kind: "stand",
        cast: false,
        model: [
          // (its top's back corners step in round the board's foot as drawn, three blocks: one square
          // top showed the floor through its drawn-round back corners, a ragged notch by the board;
          // its sides the outline's dark, as the two steps under it are: the column in from the
          // outline holds the front's light lower edge, a light hairline along the side)
          { x: [292, 318], z: [438, 444], h: [4, 8], off: [BOARD_ASIDE, 0], left: { col: 293, off: [BOARD_ASIDE, 0] }, right: { col: 317, off: [BOARD_ASIDE, 0] } },
          { x: [294, 316], z: [436, 438], h: [4, 8], off: [BOARD_ASIDE, 0], front: false, left: { col: 293, off: [BOARD_ASIDE, 0] }, right: { col: 317, off: [BOARD_ASIDE, 0] } },
          { x: [296, 314], z: [434, 436], h: [4, 8], off: [BOARD_ASIDE, 0], front: false, top: false, left: { col: 297, off: [BOARD_ASIDE, 0] }, right: { col: 313, off: [BOARD_ASIDE, 0] } },
          { x: [294, 316], z: [436, 444], h: [2, 4], off: [BOARD_ASIDE, 0], top: false, left: { col: 295, off: [BOARD_ASIDE, 0] }, right: { col: 315, off: [BOARD_ASIDE, 0] } },
          { x: [296, 314], z: [436, 444], h: [0, 2], off: [BOARD_ASIDE, 0], top: false, left: { col: 297, off: [BOARD_ASIDE, 0] }, right: { col: 313, off: [BOARD_ASIDE, 0] } },
          { x: [296, 306], z: [434, 438], h: [8, 56], off: [BOARD_ASIDE, 0], top: { off: [BOARD_ASIDE, 4] }, left: { col: 297, off: [BOARD_ASIDE, 0] } },
          { x: [306, 314], z: [434, 438], h: [8, 54], off: [BOARD_ASIDE, 0], top: { off: [BOARD_ASIDE, 4] }, right: { col: 313, off: [BOARD_ASIDE, 0] } },
        ],
        // (all four stand in the row of holes next to the board: the front two, drawn reaching two rows
        // lower, are two px shorter at the top instead, so from home they cover what they did and their
        // holes are the tray's; turned, the left one no longer stands off the board's corner with a
        // hairline of wall between)
        lathe: ([[299, 440, 59], [303, 440, 59], [307, 440, 57], [311, 440, 59]] as const).map(
          ([x, z, h]): Rod => ({ rod: [[x, z, 8], [x, z, h]], r: 1.5, caps: true, turn: true, square: true, off: [CUE_ASIDE, 0] }),
        ),
      },
      // the wooden stand against the doorway's short wall: a box 24 px high, its top 12 px deep, that
      // the red button sits on (the button is an actor: actors.ts RedButton)
      { rect: { x: 560, y: 410, w: 16, h: 36 }, kind: "stand", model: [{ x: [560, 576], z: [434, 446], h: [0, 24] }] },
    ],
    // (no lamps: none is drawn, and their soft pools lit the felt and the two tables a smooth 2-3% brighter than
    // the picture, a gradient across flat pixel colours)
    lights: [],
    period: 32,
    paint: [
      // the cue rack, aside, without the pool table's corner and felt beside and above it, then the pool
      // table's near right corner mirrored into the left one the rack covers
      { from: { x: 290, y: 376, w: 30, h: 72 }, to: [40, 376] },
      { clear: { x: 40, y: 376, w: 30, h: 4 } },
      { clear: { x: 64, y: 376, w: 6, h: 52 } },
      { clear: { x: 54, y: 380, w: 6, h: 2 } },
      { clear: { x: 58, y: 382, w: 2, h: 2 } },
      // a second copy for the tray and board, the cues painted out: the board dark behind them (and
      // under its top, where the pool table's corner peeks between the tips), the tray top dark where
      // they go down into it and between its holes where cues 1 and 3 stand in front of it
      { from: { x: 40, y: 376, w: 30, h: 72 }, to: [290 + BOARD_ASIDE, 376] },
      ...[298, 302, 306, 310].map((x): Paint => ({ fill: { x: x + BOARD_ASIDE, y: 380, w: 2, h: 52 }, like: [300 + BOARD_ASIDE, 400] })),
      { fill: { x: 308 + BOARD_ASIDE, y: 380, w: 2, h: 4 }, like: [300 + BOARD_ASIDE, 400] },
      ...[298, 306].map((x): Paint => ({ fill: { x: x + BOARD_ASIDE, y: 432, w: 2, h: 2 }, like: [300 + BOARD_ASIDE, 432] })),
      { from: { x: 384, y: 376, w: 16, h: 38 }, to: [304, 376], flip: "x" },
      // a plain chair post for the side chairs' backs' sides (gameBackSide): the posts' wood between
      // two columns of their outline, as tall as any of their backs' sides
      { fill: { x: BACK_SIDE, y: 216, w: 8, h: 76 }, like: [567, 266] },
      ...[0, 6].map((d): Paint => ({ fill: { x: BACK_SIDE + d, y: 216, w: 2, h: 76 }, like: [571, 266] })),
      // the tissue box, aside without the table round it, then plain table top where it stood and
      // where its shadow was painted beside it
      { from: { x: 340, y: 236, w: 26, h: 18 }, to: [38, 236], except: CARD_TABLE },
      // the puff once more, with tissue white past its edges, so they end in white and not in the
      // box's pink top and outline behind it
      { from: { x: 44, y: 236, w: 14, h: 12 }, to: [70, 236] },
      { fill: { x: 81, y: 238, w: 3, h: 8 }, like: [76, 240] },
      { fill: { x: 70, y: 238, w: 1, h: 8 }, like: [76, 240] },
      { from: { x: 366, y: 236, w: 10, h: 18 }, to: [340, 236] },
      { from: { x: 366, y: 236, w: 10, h: 18 }, to: [350, 236] },
      // (but not over the shadow painted beside the box, 363..365: the table casts none in the shadow
      // map, so that drawn one is the box's)
      { from: { x: 366, y: 236, w: 7, h: 18 }, to: [356, 236] },
      // the balls and cues on the pool table, aside, then plain felt under them
      { from: { x: 322, y: 352, w: 70, h: 28 }, to: [POOL_ASIDE, 352] },
      { fill: { x: 322, y: 352, w: 66, h: 28 }, like: [320, 360] },
      // where a felt cue's end brick runs past its drawn outline onto felt, the outline's dark
      ...([[344, 362], [344, 370], [382, 374], [382, 358]] as const).map(([x, y]): Paint => ({ fill: { x: x + POOL_ASIDE - 322, y, w: 2, h: 2 }, like: [346 + POOL_ASIDE - 322, 362] })),
      // a strip of the planters' strings' white, for the strings to wear
      { fill: { x: STRING_ASIDE, y: 128, w: 4, h: 52 }, like: [296, 142] },
      // the chess table's back left chair: its seat front (rows 245-250) as plain brown, the art's
      // right end and outline under it (the art draws a post over the rest of it), its right leg's
      // brown running up through that outline as drawn
      { from: { x: 466, y: 245, w: 6, h: 4 }, to: [SEAT_ASIDE, 245] },
      { from: { x: 466, y: 245, w: 12, h: 4 }, to: [SEAT_ASIDE + 6, 245] },
      { fill: { x: SEAT_ASIDE, y: 249, w: 18, h: 2 }, like: [452, 246] },
      { from: { x: 472, y: 249, w: 6, h: 2 }, to: [SEAT_ASIDE + 12, 249] },
      // the chess board aside, pieces and all, for the pieces to wear; then each piece's square plain
      // under it (the art px below it is the same square)
      { from: { x: 494, y: 232, w: 36, h: 34 }, to: [494 + CHESS_ASIDE, 232] },
      // (there each piece's colour grown a px round it: its faces' edges lie on its texel edges, where
      // a sample reached the board beside it, a light seam down a dark piece's edge and corner)
      ...CHESS_PIECES.map(([x, y]): Paint => ({ fill: { x: x + CHESS_ASIDE - 1, y: y - 1, w: 4, h: 4 }, like: [x + CHESS_ASIDE, y] })),
      ...CHESS_PIECES.map(([x, y]): Paint => ({ fill: { x, y, w: 2, h: 2 }, like: [x, y + 2] })),
      // the toy blocks, aside without the table round them; then the table top plain where they were,
      // its edges and the chairs' seats kept
      { from: { x: 482, y: 356, w: 56, h: 44 }, to: [40, 290], except: TOY_TABLE },
      // (their drawn drop shadows stay: the toy table casts no shadow-map shadow, so the grey rows under the red,
      // yellow and green blocks are theirs)
      { fill: { x: 484, y: 358, w: 56, h: 42 }, like: [510, 356], only: TOY_COLOURS },
      { fill: { x: 496, y: 366, w: 12, h: 16 }, like: [510, 356], only: TOY_BLUES },
      { fill: { x: 512, y: 376, w: 20, h: 22 }, like: [510, 356], only: TOY_BLUES },
      // the toy table's chairs, aside; under the front band of each seat the table and the red toy are
      // the seat's outline there, so the seat's front, seen from the side, ends in its own dark edge
      { from: { x: 466, y: 326, w: 42, h: 56 }, to: [466 + CHAIR_ASIDE[0], 326 + CHAIR_ASIDE[1]] },
      { from: { x: 516, y: 326, w: 42, h: 56 }, to: [516 + CHAIR_ASIDE[0], 326 + CHAIR_ASIDE[1]] },
      ...[484, 520].map((x): Paint => ({
        fill: { x: x + CHAIR_ASIDE[0], y: 356 + CHAIR_ASIDE[1], w: 20, h: 22 },
        like: [(x < 500 ? 500 : 522) + CHAIR_ASIDE[0], 360 + CHAIR_ASIDE[1]],
        only: [0xf1ce8e, 0xe0b870, 0xfc5c46, 0xe63f38, SHADE],
      })),
      // (the chairs keep no solid ring, see ringless: the backrest's front ends square on its outline column, so the pixel past it is outline too)
      { fill: { x: 492 + CHAIR_ASIDE[0], y: 330 + CHAIR_ASIDE[1], w: 1, h: 18 }, like: [490 + CHAIR_ASIDE[0], 340 + CHAIR_ASIDE[1]] },
      { fill: { x: 531 + CHAIR_ASIDE[0], y: 330 + CHAIR_ASIDE[1], w: 1, h: 18 }, like: [532 + CHAIR_ASIDE[0], 340 + CHAIR_ASIDE[1]] },
      // each seat's top runs on in under the table top past its drawn front band (see toyTable): band
      // there, the row's own band beside it (the band's darker foot below the seat's south corner, the
      // seat's outline by its east corner), all the way under the table's outline step, so seen past
      // the top's edge (from home too, the top a px lower for its height) the seat is its band, with
      // no dark line or table top in it. The floor drawn between the seat's east corner and the table
      // (rows 352..357) is left see-through.
      ...[356, 358, 360, 362, 364, 366, 368, 370, 372, 374, 376].flatMap((y): Paint[] => {
        const [lx, ly] = y < 360 ? [500, 358] : y > 370 ? [489, 370] : [859 - y, y];
        return [
          { fill: { x: 860 - y + CHAIR_ASIDE[0], y: y + CHAIR_ASIDE[1], w: 8, h: 2 }, like: [lx + CHAIR_ASIDE[0], ly + CHAIR_ASIDE[1]] },
          { fill: { x: 156 + y + CHAIR_ASIDE[0], y: y + CHAIR_ASIDE[1], w: 8, h: 2 }, like: [1023 - lx + CHAIR_ASIDE[0], ly + CHAIR_ASIDE[1]] },
        ];
      }),
      // and at the table's own place, the seats' pixels beside its outline steps cleared: the top's
      // edge (a straight line through the steps' outer corners) wore half of each as a blue triangle;
      // now the seat under it shows there, as drawn from home, and at its own height turned
      ...[358, 360, 362, 364, 366, 368, 370].flatMap((y): Paint[] => [{ clear: { x: 858 - y, y, w: 2, h: 2 } }, { clear: { x: 164 + y, y, w: 2, h: 2 } }]),
    ],
    // the toy table's chairs, turned 45 degrees: their outline steps cut their faces (see their paint);
    // and the toy table top's back edges at its own place: its outline's outer steps stay see-through
    // (a solid ring filled them in, and the top's edge, a straight line, showed them as a smooth dark slant)
    ringless: [
      { x: 466 + CHAIR_ASIDE[0], y: 326 + CHAIR_ASIDE[1], w: 92, h: 56 },
      { x: 478, y: 350, w: 68, h: 30 },
      // and its front edges' band, legs and feet: a ring there filled the outline's outer steps under
      // the band's straight lower edges, a half px dark slant on the drawn shadow (the band a px thicker)
      { x: 476, y: 380, w: 72, h: 52 },
      // the chess table's back left chair's feet: their drawn bottom corners are the floor's shadow
      { x: 450, y: 253, w: 30, h: 2 },
      // (the card and chess tables' tops' back corners are stepped blocks now, models.ts table `backSteps`: their
      // edges keep the solid ring, no see-through corner cells to show the floor through the top once turned)
    ],
    solidEdges: true,
    flatSideWalls: true,
    // (see the gym's sway, wallShadows and drawnShadows: here the pool table's lay down its right side, the
    // stub's over the cap east of it as a blue-grey block)
    sway: 0,
    wallShadows: false,
    drawnShadows: true,
    mood: mood(0xffe6c4, 0.22),
  },
  music: {
    walls: [
      { run: "ew", x0: 302, x1: 626, base: 160 },
      // (`drawnFace`, as the lounge's: from home its leaning faces' ends are the drawn stairs)
      { run: "ns", x: 288, z0: 148, z1: 224, lean: "e", drawnFace: true },
      { run: "ew", x0: 224, x1: 288, base: 224 },
      // (its south end runs into the front wall the art draws flat along the bottom: lit as drawn, not a blue-grey
      // section with a dark wedge under the leaning face)
      { run: "ns", x: 626, z0: 148, z1: 416, lean: "w", meetsFront: true, drawnFace: true },
    ],
    keep: [
      { x: 364, y: 244, w: 108, h: 94 }, // round rug
    ],
    rules: [
      // The grand piano, keyboard to the front: its case 22 px high under the lid, a solid whose outline
      // follows the lid's curve back to the tail as drawn; two legs and the pedals at the front, one
      // leg under the tail.
      {
        at: [540, 360],
        kind: "fold",
        frontH: 36,
        model: [
          // (the lid; the keyboard's face; the case's sides, which the picture never shows, in the lid's
          // wood: see paint) (its outline steps an art pixel at a time as drawn, PIANO_LID: from step corner to
          // step corner, its edge wore the drawn outline as a smooth slanted band, and showed dark teeth turned)
          { poly: stairRing(342, PIANO_LID), h: [8, 30], sides: false },
          { x: [514, 568], z: [378, 380], h: [8, 30], top: false, back: false },
          // (their top 2 px the lid's outline ink, painted aside: turned, the steps of the drawn outline on the lid's
          // top join up along the sides' top edge, not loose dashes with the wood between them)
          { poly: stairRing(342, PIANO_LID.slice(0, 18)), h: [8, 28], top: false, bottom: false, sides: { off: [86, -300] } },
          { poly: stairRing(342, PIANO_LID.slice(0, 18)), h: [28, 30], top: false, bottom: false, sides: { off: [160, -300] } },
          { x: [518, 524], z: [376, 382], h: [0, 10], top: false },
          { x: [558, 564], z: [376, 382], h: [0, 10], top: false },
          { x: [528, 534], z: [344, 350], h: [0, 8], top: false, off: [-10, 30] },
          // (the pedals and their lyre, as wide and as low as drawn: the bar's outline at both ends, x 530 and 550, and
          // under it, row 380, are its own; the lyre's rods stand on it up to the keyboard's bottom row)
          { x: [530, 552], z: [380, 382], h: [0, 10] },
        ],
      },
      // its bench: a cushioned seat on four legs
      {
        at: [540, 390],
        model: [
          // (its ends wear its outline's column, not the drawn rounded back corner, which left a notch at the top)
          { x: [526, 556], z: [396, 410], h: [8, 12], left: { col: 526.5 }, right: { col: 554.5 } },
          // (the knob drawn on its right side, rows 394-399 out to x 559: a thin lip at the seat's top, its picture as
          // drawn; without it that side was a straight edge)
          { x: [554, 560], z: [406, 410], h: [10, 12], left: false, back: false, right: { col: 556.5 } },
          // (each leg as wide as drawn, its outline both sides, x 526-531 and 550-555: half an art pixel in, they came
          // out narrower than the picture's; its sides wear the leg's middle column, sampled at a texel's centre)
          ...[[526, 532], [550, 556]].flatMap(([a, b]): Block[] => [
            { x: [a, b], z: [404, 410], h: [0, 8], top: false, left: { col: a + 2.5 }, right: { col: a + 2.5 } },
            { x: [a, b], z: [396, 402], h: [0, 8], top: false, left: { col: a + 2.5 }, right: { col: a + 2.5 }, off: [0, 8] },
          ]),
        ],
      },
      // the synth on its glass-topped table (the table's art sits on the 2 px grid since round 6: one row higher)
      {
        at: [352, 384],
        kind: "fold",
        frontH: 26,
        model: [
          { x: [320, 384], z: [378, 408], h: [10, 16] },
          // its legs taper as drawn, in three steps
          ...[[324, 336], [368, 380]].flatMap(([a, b]): Block[] =>
            ([[0, 6, 10], [2, 2, 6], [4, 0, 2]] as const).flatMap(([i, h0, h1]): Block[] => [
              { x: [a + i, b - i], z: [402, 408], h: [h0, h1], top: false },
              { x: [a + i, b - i], z: [378, 384], h: [h0, h1], top: false, off: [0, 24] },
            ]),
          ),
          // the keyboard lies low on the glass, its keys on top, its two end cheeks a step higher at the back
          // (the cheeks stand on the glass: the keyboard's top stops in front of them, so nothing drawn under
          // them shows twice; its ends wear the drawn front's dark red lip and outline, the back's ends the outline)
          { x: [332, 374], z: [380, 396], h: [16, 20], left: { col: 337.5 }, right: { col: 368.5 } },
          { x: [332, 336], z: [378, 380], h: [16, 20], left: { col: 332.5 } },
          { x: [344, 362], z: [378, 380], h: [16, 20] },
          { x: [370, 374], z: [378, 380], h: [16, 20], right: { col: 372.5 } },
          { x: [336, 344], z: [378, 380], h: [16, 22], left: { col: 335.5 } },
          { x: [362, 370], z: [378, 380], h: [16, 22], right: { col: 370.5 } },
        ],
      },
      // two speaker cabinets on little feet, a tall one and a short one
      {
        at: [560, 150],
        model: [
          // (the tall one stands a row nearer than the short one, as drawn: its dark bottom on rows 186-187, its feet
          // and drop shadow under that; on the short one's floor row a row of rug showed between its feet)
          { x: [544, 576], z: [180, 190], h: [2, 52] },
          { x: [576, 608], z: [178, 188], h: [2, 30] },
          ...[[546, 552], [568, 574]].map(([a, b]): Block => ({ x: [a, b], z: [186, 190], h: [0, 2], top: false })),
          ...[[578, 584], [600, 606]].map(([a, b]): Block => ({ x: [a, b], z: [184, 188], h: [0, 2], top: false })),
        ],
      },
      { at: [530, 176], lathe: drumKit() },
      // the mic stand by the congas: a round foot, a pole with a clamp, the mic on top, all turned to the
      // camera and edged with the drawn steps (`cut`), and its lead hanging from the mic to the pole
      // (no cast shadow: its pole casts none, so its head's lay on the rug a step to its right, a loose grey patch)
      // (all three mic stands cut out hard, `hard`: their leads are drawn as stairs of art pixels touching corner to
      // corner, which a soft alpha edge thinned to a gap at every corner, as it split the heads' outlines)
      {
        at: [559, 260],
        cast: false,
        hard: true,
        lathe: [
          { at: [559, 282], rings: [[0, 9], [4, 9]], squash: 0.44, turn: true, cut: true },
          { rod: [[559, 280, 3], [559, 280, 40]], r: 3, seg: 12, turn: true, cut: true },
          { at: [559, 280], rings: [[25, 4], [26, 6.5], [29, 6.5], [30, 4]], squash: 0.5, turn: true, cut: true },
          { at: [559, 280], rings: [[38, 2.5], [39, 4.5], [44, 4.5], [46, 2.5]], squash: 0.5, turn: true, cut: true },
          // (its lead as the boom stands' are, the drawn runs as strips in the pole's plane that turn to the camera,
          // cut to the drawing: down x 564-565 from row 242 to 247, then in to the pole along rows 248-249; as two
          // little blocks a step nearer than the pole, a turned view showed a slanted dark blob over the pole, a tan
          // chip beside it, and dots over the head from above)
          { rod: [[565, 280, 38], [565, 280, 32]], r: 1, face: true, cut: true },
          { rod: [[562, 280, 31], [565, 280, 31]], r: 1, face: true, cut: true },
        ],
      },
      // the boom stand by the piano: a pole on three legs, the boom across it, the mic at its end, the lead hanging
      // (no cast shadow either, as the stand by the congas)
      { at: [593, 400], cast: false, hard: true, lathe: boomStand({ x: 593, z: 412, pole: 31, legs: 8, spread: 12, hip: 2, boom: [[587, 37], [606, 18]], mic: [[586, 38], [580, 44]], leads: [[[581, 36], [581, 32]], [[583, 32], [583, 28]], [[585, 28], [585, 26]], [[586, 25], [590, 25]]] }) },
      // the stool: a round cushion on four legs (its top flat to its edge: a rim run in over it would wear
      // its side's pixels above its drawn top outline when seen from above; no cast shadow: from home its
      // cushion's lay on the rug to its right, a grey patch the art has not, which draws its shade under it)
      {
        at: [400, 172],
        cast: false,
        // (`hard`: seen from the side, the cushion's edge turned to a patch of scattered navy dots, half covered)
        hard: true,
        // (its underside a hair lower and wider than round, so the drawn straight bottom outline, rows 184-185, is all on
        // it: from 12 at 8 up, that row came out an arc)
        lathe: [{ at: [400, 186], rings: [[7, 14], [8, 13.5], [16, 13.5]], squash: 0.57, turn: true, cut: true }],
        // (the legs closed on top: open, turned, the rug inside them showed through as tan slivers; their tops
        // wear the picture where they lie, so from home they show what was drawn there)
        model: [
          { x: [386, 394], z: [188, 192], h: [0, 8] },
          { x: [406, 414], z: [188, 192], h: [0, 8] },
          { x: [389, 393], z: [180, 184], h: [0, 8], off: [0, 8] },
          { x: [407, 411], z: [180, 184], h: [0, 8], off: [0, 8] },
        ],
      },
      // the back conga: its foot is hidden behind the front one (painted in from it: see paint). Both congas'
      // heads are as high and as wide as drawn, so their drawn outline is their edge all round
      // (both cut out hard, `hard`, as the cake and the lamp, built 3 px wider than their rings, `cut: 3`, and wear the
      // picture where the home camera sees each point, `proj`: their heads' drawn corners step out past a squashed ring
      // 1.5 px wider, so turned, their outline came out a smooth arc, not the drawn steps)
      { at: [590, 225], hard: true, lathe: [{ at: [591.5, 251.4], rings: [[0, 9], [4, 9], [6, 7], [10, 7.5], [17, 9.5], [23, 12], [27, 13], [30.5, 13]], squash: 0.46, proj: true, turn: true, cut: 3 }] },
    ],
    cuts: [
      // the two framed pictures, 2 px thick, hung flush on the back wall; the rack of headphones on the
      // passage wall stands 3 px off it
      // (every card with a `baseY` lifted clear of it along the line of sight, `sightLift`, as the lounge's)
      { rect: { x: 388, y: 118, w: 56, h: 26 }, kind: "stand", baseY: 162, thick: 2, sightLift: true },
      { rect: { x: 484, y: 118, w: 56, h: 26 }, kind: "stand", baseY: 162, thick: 2, sightLift: true },
      // (its left end is drawn where the wall ends, x 224: it ends there too, the left cup's outline its own)
      // (its face a px off the wall, 1 px thick, its back on it: 3 px out, a turned view showed its left end hanging
      // out over the dark passage past the wall's end; run back into the wall, its side poked through the wall's end)
      { rect: { x: 224, y: 182, w: 32, h: 32 }, kind: "stand", baseY: 225, thick: 1, sightLift: true },
      // The two guitars lean back on their stands, each a cut-out 3 px thick (its rim its outline's own
      // colour, one outline from the side, not a front and a back one); the stands are rods: two splayed
      // front legs, the bar the guitar rests on, a back leg.
      { rect: { x: 322, y: 128, w: 28, h: 56 }, kind: "stand", baseY: 190, lean: 182, thick: 3, sightLift: true },
      { rect: { x: 352, y: 128, w: 30, h: 56 }, kind: "stand", baseY: 190, lean: 182, thick: 3, sightLift: true },
      {
        rect: { x: 318, y: 182, w: 66, h: 8 },
        kind: "stand",
        // (the front legs are strips that turn to the camera, the drawn outline, middle, outline from every side;
        // all keep the drawing's own edge, the bars and back legs only a hair past their round; each bar on its
        // drawn dark row, not the guitar's bottom row above it)
        lathe: [
          { rod: [[321, 190, 0], [325, 190, 7]], r: 2, face: true, cut: true },
          { rod: [[349, 190, 0], [345, 190, 7]], r: 2, face: true, cut: true },
          { rod: [[325, 190, 5], [345, 190, 5]], r: 0.75, seg: 6, cut: 0.25 },
          { rod: [[335, 190, 6], [335, 182, 0]], r: 1, seg: 6, off: [-11, 3], cut: 0.25 },
          // (the electric's front legs end 1.5 px short of the drawn top: a strip runs on past its end by its cut
          // margin, and there it wore the stand's dark bar grown up into the guitar's bottom row, two dark teeth)
          { rod: [[355, 190, 0], [358.25, 190, 6.5]], r: 2, face: true, cut: true },
          { rod: [[379, 190, 0], [375.75, 190, 6.5]], r: 2, face: true, cut: true },
          { rod: [[359, 190, 6.9], [375, 190, 6.9]], r: 0.75, seg: 6, cut: 0.25 },
          { rod: [[367, 190, 6], [367, 182, 0]], r: 1, seg: 6, off: [-11, 3], cut: 0.25 },
        ],
      },
      // The harp: its strings, each a strip 1 art px wide that turns about its own upright axis to face the camera
      // (shapes.ts Rod `face`), strung in the frame's front face (drawn over its soundboard): from every side a thin drawn string (cut-outs
      // joined them into a cream sheet from the side, or stood them up as slabs like piano keys). They wear the
      // strings alone, copied aside (HARP_ASIDE, see paint), so nothing of the frame round them shows on them...
      {
        rect: { x: 476, y: 364, w: 20, h: 32 },
        kind: "stand",
        except: [0x3a3a50, 0xf1ce8e, 0xe0b870, 0xb5754d, 0xc78c59, 0xa85f46, 0xa79796],
        lathe: HARP_STRINGS.map(([x, top, bot]): Rod => ({ rod: [[x + 1, 404, 404 - bot], [x + 1, 404, 404 - top]], r: 1, face: true, cut: true, off: [HARP_ASIDE - 476, 0] })),
      },
      // ...and its frame a cut-out 3 px thick standing on a plinth 10 px deep, its front pillar turned, its top a
      // lid wearing the rows drawn there (open, it showed a pale grey oval under the knob), the plinth's top under
      // the frame filled in (see paint). 3 px: its edges are its outline's own ink all through, from the side and
      // from above (6 px deep they were ink, yellow, ink stripes: a dotted arch, a striped crown)
      { rect: { x: 476, y: 352, w: 30, h: 46 }, also: [{ x: 464, y: 352, w: 12, h: 8 }], kind: "stand", baseY: 404, thick: 3, sightLift: true },
      {
        rect: { x: 460, y: 352, w: 46, h: 58 },
        kind: "stand",
        // (it ends at its drawn outline: the column right of it is its shadow)
        model: [{ x: [462, 494], z: [398, 408], h: [0, 6] }],
        lathe: [{ rod: [[472, 403, 6], [472, 403, 43]], r: 4, seg: 12, turn: true, caps: true }],
      },
      // the mic stand in front of the acoustic guitar touches its stand's foot: it stands on its own, a step nearer
      {
        rect: { x: 320, y: 190, w: 30, h: 36 },
        kind: "stand",
        cast: false,
        hard: true,
        lathe: boomStand({ x: 333, z: 219, pole: 18, legs: 6, spread: 10, hip: 4, boom: [[339, 24], [325, 10]], mic: [[338, 23], [343, 28]], leads: [[[343, 23], [343, 17]], [[341, 17], [341, 13]], [[336, 12], [340, 12]]] }),
      },
      // two congas, one behind the other: the front one is its own piece (its pixels set aside: see paint)
      {
        rect: { x: 576, y: 248, w: 32, h: 42 },
        kind: "stand",
        hard: true,
        lathe: [{ at: [591.5, 283.4], rings: [[0, 9], [4, 9], [6, 7], [10, 7.5], [17, 9.5], [23, 12], [27, 13], [30.5, 13]], squash: 0.46, off: [-400, 0], proj: true, turn: true, cut: 3 }],
      },
    ],
    lights: [
      // (only the jukebox's pulse, while it plays: the warm lights that always burned, in front of the sun painting
      // and over the middle of the room, laid smooth warm gradients over walls and pictures the art draws flat)
      { x: 416, y: 290, h: 90, color: 0xc9a2ff, intensity: 0.8, distance: 7.5, when: "music" },
    ],
    period: 32,
    paint: [
      // the front conga, set aside for its lathe; then the back one, the same drum 32 rows up, made
      // whole from it (its foot is hidden behind the front one in the art)
      { from: { x: 576, y: 246, w: 32, h: 46 }, to: [176, 246] },
      { from: { x: 576, y: 246, w: 32, h: 46 }, to: [576, 214] },
      // the drum kit's patches (see drumKit and drumPaint): the cymbals, the bass drum and the floor tom
      // set aside; the stands' grey for the toms' arms
      ...drumPaint(),
      { fill: { x: 150, y: 228, w: 68, h: 16 }, like: [462, 208] },
      // the harp's strings alone, set aside for their strips (the frame's pixels round them cleared; before the
      // plinth's top is filled in over their feet)
      { from: { x: 476, y: 364, w: 20, h: 32 }, to: [HARP_ASIDE, 364] },
      { fill: { x: HARP_ASIDE, y: 364, w: 20, h: 32 }, like: [900, 0], except: HARP_STRING_COLOURS },
      // the harp's plinth top, under its frame
      { fill: { x: 476, y: 392, w: 22, h: 6 }, like: [480, 400] },
      // the grand piano's case sides, in its lid's wood, and their top edge in its outline's ink
      { fill: { x: 596, y: 4, w: 64, h: 70 }, like: [520, 330] },
      { fill: { x: 670, y: 6, w: 64, h: 50 }, like: [524, 312] },
    ],
    // the shadows drawn round the feet of the stands and the harp: the solid pieces cast their own
    // (the three mic stands cast none (`cast: false`): their drawn shadows stay, `keepShade`, only the
    // floor where a foot was lifted is mended)
    mend: [
      { rect: { x: 548, y: 280, w: 22, h: 10 }, from: [-32, 0], keepShade: true },
      // (nothing casts here, `drawnShadows`: the congas', guitar stands', drum kit's and harp's drawn shadows stay too)
      { rect: { x: 576, y: 244, w: 36, h: 16 }, base: true, keepShade: true },
      { rect: { x: 576, y: 276, w: 32, h: 14 }, base: true, keepShade: true },
      { rect: { x: 578, y: 408, w: 30, h: 10 }, from: [-32, 0], keepShade: true },
      { rect: { x: 318, y: 212, w: 30, h: 14 }, from: [0, 32], keepShade: true },
      // (under the two boom stands' round poles, which stop short of the drawn pole's last pixel row and
      // corners, the drawn shadow, not rug: a tan cell showed in the grey under each pole)
      { rect: { x: 590, y: 412, w: 6, h: 4 }, tile: { x: 586, y: 412, w: 2, h: 2 } },
      // (the guitar mic's: every pixel, `all`: the drawn pole's own last pixels there are neither holes nor shadow, and
      // kept the rug under them, a tan cell in the grey below the pole's foot from home)
      { rect: { x: 330, y: 218, w: 6, h: 4 }, tile: { x: 326, y: 218, w: 2, h: 2 }, all: true },
      { rect: { x: 318, y: 182, w: 66, h: 10 }, from: [32, 32], keepShade: true },
      { rect: { x: 454, y: 208, w: 18, h: 18 }, from: [-32, 0], keepShade: true },
      { rect: { x: 472, y: 208, w: 72, h: 18 }, from: [0, 32], keepShade: true },
      { rect: { x: 460, y: 394, w: 40, h: 18 }, from: [-32, -32], keepShade: true },
    ],
    solidEdges: true,
    // (the piano's pedal lyre as drawn: the drawn shadow between and beside its rods and round the bar's corners
    // shows through, not ringed in ink; and the bench's top corners, cut as drawn, and its knob's point, an arrow
    // as drawn, not a block)
    ringless: [
      { x: 528, y: 370, w: 26, h: 14 },
      { x: 526, y: 384, w: 2, h: 2 },
      { x: 554, y: 384, w: 2, h: 2 },
      { x: 558, y: 394, w: 2, h: 2 },
      { x: 558, y: 398, w: 2, h: 2 },
    ],
    flatRound: true,
    shadowlessRods: 3,
    // (the side walls' leaning faces as drawn, and no parallax swing: see the lounge)
    flatSideWalls: true,
    sway: 0,
    wallShadows: false,
    edgeAlpha: 0.04,
    // (as the lounge: the piano's, the guitars', the harp's cast shadows and the blobs under the kit are not drawn)
    drawnShadows: true,
    mood: mood(0xffdcc8, 0.22),
  },
};
