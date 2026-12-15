/* ============================================================
   YARD / TYPES — what the game tells the 3D view about the
   island each frame. Plain data, shared by logic and rendering.
   ============================================================ */

export type FishingPhase = "cast" | "wait" | "bite" | "reel" | "land" | "lost";

export interface FishingView {
  phase: FishingPhase;
  /** Seconds spent in this phase. */
  t: number;
  /** Where the float sits on the lake (tiles). */
  bobber: { x: number; z: number };
  /** 0..1 line tension while reeling. */
  tension: number;
  /** Sprite of the fish being landed (assets/yard/fish/<key>.png). */
  fish: string | null;
}

/** How the player is getting about, for picking a body animation. */
export type Gait = "idle" | "walk" | "run";
/**
 * What the player's body is doing: on their feet; sat down (on the log by the
 * fire, or in the canoe with a line out); sat in the canoe paddling (see
 * `boat.stroke` / `boat.side` for the stroke); or at the water's edge throwing
 * a stone (see `skip.phase`); or in the lake swimming (`gait` idle = treading
 * water, walk / run = a stroke; while swimming `feet` is the height of the
 * water surface and the character rig sinks the body below it by itself).
 */
export type Stance = "stand" | "sit" | "row" | "throw" | "swim";

export interface BoatView {
  x: number;
  z: number;
  /** 0 points south (+z); a quarter turn points east (+x). */
  heading: number;
  /** Tiles per second. */
  speed: number;
  /** Turn rate, radians per second (for leaning into turns). */
  spin: number;
  /** Paddle stroke 0..1, or -1 while the paddle rests. */
  stroke: number;
  /** Side the paddle is on: 1 right, -1 left. */
  side: 1 | -1;
  /** 0..1 how hard the paddler is working. */
  effort: number;
  /** Somebody is sitting in it. */
  aboard: boolean;
}

export interface RoastView {
  /** 0 white .. 0.73 golden .. 0.93 on fire. */
  heat: number;
  /** 0 lifted clear .. 1 in the flame. */
  dip: number;
  burning: boolean;
  /** 0..1 the fire swelling into a flare. */
  flare: number;
  /** The roast is over and the result is showing. */
  done: boolean;
}

export interface SkipView {
  phase: "aim" | "throw" | "fly" | "sink" | "result";
  /** Seconds in the phase (for the wind-up). */
  t: number;
  /** The stone, in tiles (y above the water); null before it leaves the hand. */
  stone: { x: number; y: number; z: number } | null;
  /** Unit direction of the throw. */
  dx: number;
  dz: number;
}

/** Where the camera should look instead of straight at the player (activities that range far). */
export interface CameraHint {
  x: number;
  z: number;
  /** Multiplier on the camera distance (>1 pulls back). */
  zoom: number;
}

export type YardEvent =
  | { type: "wisp"; index: number }
  | { type: "splash"; x: number; z: number; size: number }
  | { type: "sundial" }
  /** A puff of dust at the player's feet. */
  | { type: "dust"; x: number; z: number; size: number }
  /** The blade bit the water beside the canoe. */
  | { type: "paddle"; x: number; z: number; side: 1 | -1 }
  /** The canoe ran into something. */
  | { type: "bump"; x: number; z: number; power: number }
  /** The canoe's hull is against a buoy (index into layout BUOYS); (dx, dz) the unit direction from the canoe to it; `power` 0..1 as it first touches, then 0. */
  | { type: "knock"; index: number; dx: number; dz: number; power: number }
  /** Someone got into or out of the canoe (it rocks). */
  | { type: "rock"; power: number }
  | { type: "bottle"; index: number }
  | { type: "buoy"; index: number; finish: boolean }
  /** A stone touched the water and (if n > 0) skipped. */
  | { type: "skip"; x: number; z: number; n: number; perfect: boolean }
  /** A marshmallow came off the fire. */
  | { type: "mallow"; stars: number; burnt: boolean }
  /** The fire flared up. */
  | { type: "flare" }
  /**
   * A swimmer's arm went into the water at (x, z), ahead of the head and out to
   * one side (`side` +1 = their right, -1 = their left, alternating). The
   * swimmer is going along the unit direction (dx, dz). `power` is 0.55 for
   * the easy stroke, 1 for the strong one.
   */
  | { type: "stroke"; x: number; z: number; dx: number; dz: number; power: number; side: number }
  /** A patch of wake left at (x, z) behind a swimmer going along the unit direction (dx, dz). `size` 0.55 (easy) .. 1 (flat out). */
  | { type: "wake"; x: number; z: number; dx: number; dz: number; size: number }
  /** A ring spreading on the water at (x, z): a wading step, someone treading water, climbing out. `size` is how wide it gets, in tiles. */
  | { type: "ripple"; x: number; z: number; size: number };

export interface YardFrame {
  /** Time of day, 0..1: 0 sunrise, 0.25 noon, 0.5 sunset, 0.75 midnight. */
  tod: number;
  /** Which wisps have been collected. */
  wisps: boolean[];
  fireLit: boolean;
  fishing: FishingView | null;
  /** One-shot happenings since the last frame (the view plays their effects). */
  events: YardEvent[];
  /** 0..1 while the camera swoops in after stepping outside; 1 afterwards. */
  arrive: number;
  /** Floating "use this" marker: position in tiles, height above ground. */
  marker: { x: number; z: number; y: number } | null;

  // ---- the player's body (for a 3D character model) ----
  /** World yaw (radians) of the way the player faces: 0 = south (+z), a quarter turn = east (+x). */
  heading: number;
  gait: Gait;
  stance: Stance;
  /** 0..1 ground speed as a share of sprint speed. */
  pace: number;
  /** Height of the player's feet (tiles above the lake), hops and seats included. Null = stand on the ground. */
  feet: number | null;
  /**
   * How far up the body the lake comes: 0 on dry land, the dock or in the canoe,
   * rising to about 0.7 wading chest-deep, 1 afloat (swimming). Eased, with no
   * jump between wading and swimming. A view with a real water surface can
   * ignore it (the body is simply standing lower); a flat one can hide that
   * much of the figure.
   */
  wet: number;

  // ---- the lake ----
  boat: BoatView;
  /** Which bottles have been fished out. */
  bottles: boolean[];
  /** Buoy run: the buoy to round next (index into layout BUOYS), or -1 when no run is on. */
  buoy: number;
  roast: RoastView | null;
  skip: SkipView | null;
  /** 0..1 camera shake (the view squares it and drives it with noise; off under reduced motion). */
  shake: number;
  look: CameraHint | null;
  /** Radians to add to the player's own camera yaw (the camera swings side-on to watch a stone skip). Already eased. */
  swing: number;
}
