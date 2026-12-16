/* ============================================================
   VIEW3D / YARD / ART — where each surface's pixel art sits in
   the island atlas (scripts/build_island_pixels.py makes it and
   prints these rectangles), and the palette the island's paints
   are picked from: the room art's own (LimeZu Modern Interiors).
   ============================================================ */
import type { CelArt } from "./cel";
import { asset } from "../../asset";

export const ATLAS_URL = asset("assets/yard/pixel/atlas.png");

type Rect = [number, number, number, number];
const R: Record<string, Rect> = {
  grass: [0, 0, 64, 64],
  dirt: [64, 0, 32, 32],
  sand: [96, 0, 32, 32],
  rock: [64, 32, 32, 32],
  leaves: [96, 32, 32, 32],
  roof: [0, 64, 36, 16],
  stone: [36, 64, 32, 32],
  planks: [68, 64, 48, 32],
  brick: [0, 96, 40, 8],
  boards: [48, 96, 40, 16],
  needles: [128, 0, 32, 32],
  canvas: [160, 0, 32, 16],
  hull: [192, 0, 32, 16],
  deck: [160, 16, 36, 8],
  metal: [224, 0, 16, 16],
  smooth: [240, 0, 16, 16],
  brass: [224, 16, 16, 16],
  glassDay: [128, 32, 24, 24],
  glassNight: [152, 32, 24, 24],
  lily: [240, 16, 16, 16],
  // the props' own pictures, laid on by their faces' UVs (a texel of art to a texel of the island)
  dial: [120, 64, 20, 20],
  scope: [140, 64, 16, 28],
  pedestal: [156, 64, 24, 16],
  buoy: [180, 64, 16, 16],
  mailSide: [196, 64, 24, 13],
  signFront: [220, 64, 16, 9],
  mailFront: [236, 64, 8, 9],
  lens: [244, 64, 8, 8],
  lanternDay: [156, 80, 7, 8],
  lanternNight: [164, 80, 7, 8],
};
/** The atlas's size in texels. */
export const ATLAS_SIZE = [256, 128] as const;

export const ART = {
  grass: { tile: R.grass, map: "top" } as CelArt,
  dirt: { tile: R.dirt, map: "top" } as CelArt,
  sand: { tile: R.sand, map: "top" } as CelArt,
  rock: { tile: R.rock } as CelArt,
  leaves: { tile: R.leaves } as CelArt,
  roof: { tile: R.roof, map: "roof" } as CelArt,
  stone: { tile: R.stone } as CelArt,
  planks: { tile: R.planks, map: "top" } as CelArt,
  brick: { tile: R.brick } as CelArt,
  boards: { tile: R.boards, map: "along" } as CelArt,
  /** The boards' art as bark on a log lying along its own z (or x): the seams run the log's length. */
  barkZ: { tile: R.boards, map: "grainZ" } as CelArt,
  barkX: { tile: R.boards, map: "grainX" } as CelArt,
  needles: { tile: R.needles } as CelArt,
  canvas: { tile: R.canvas, map: "along" } as CelArt,
  hull: { tile: R.hull, map: "along" } as CelArt,
  metal: { tile: R.metal } as CelArt,
  smooth: { tile: R.smooth } as CelArt,
  brass: { tile: R.brass } as CelArt,
  lily: { tile: R.lily, map: "top" } as CelArt,
};

/** Atlas rectangles, for shaders that pick their own art (the ground). */
export const RECT = R;

/** The room art's palette, by use (hex). */
export const PAL = {
  leafLight: 0x74b453,
  leaf: 0x63a650,
  leafShade: 0x568d61,
  leafDark: 0x4e6e61,
  pine: 0x529760,
  autumn: 0xed931e,
  wood: 0xa9764f,
  woodDark: 0x6b4c2c,
  bark: 0x916e41,
  stone: 0xa7afa5,
  stoneDark: 0x787b69,
  red: 0xe63f38,
  yellow: 0xf8d239,
  purple: 0x7758ab,
  white: 0xf8f8f8,
  tan: 0xf2bd7a,
  plaster: 0xeee1b7,
  trim: 0x6b4c2c,
  roofDark: 0x8e3f2c,
  brass: 0xf2b22b,
};
