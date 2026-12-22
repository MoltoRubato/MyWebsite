/* ============================================================
   YARD / FISHING — the dock mini-game. Cast, wait for a bite,
   set the hook, then reel: hold to wind in, ease off when the
   line strains. Pure state machine (no DOM, no audio) so it can
   be unit-tested; game.ts feeds it input and plays the feedback.
   ============================================================ */
import type { FishingPhase } from "./types";

export interface Fish {
  /** Sprite file (assets/yard/fish/<key>.png) and progress flag suffix. */
  key: string;
  name: string;
  /** 1 common .. 3 rare; 0 is junk. */
  rarity: 0 | 1 | 2 | 3;
  /** Weight range in grams. */
  grams: [number, number];
  /** How hard it fights, 0..1. */
  fight: number;
  /** Relative odds by time: [day, dusk/dawn, night]. */
  odds: [number, number, number];
  blurb: string;
}

export const FISH: Fish[] = [
  { key: "fish_grey", name: "Silver Minnow", rarity: 1, grams: [40, 140], fight: 0.15, odds: [10, 8, 6], blurb: "Small, shiny, and very sure of itself." },
  { key: "fish_brown", name: "Mud Chub", rarity: 1, grams: [220, 700], fight: 0.25, odds: [9, 7, 6], blurb: "Lives under the dock. Pays no rent either." },
  { key: "fish_green", name: "Reed Perch", rarity: 1, grams: [180, 520], fight: 0.3, odds: [9, 7, 3], blurb: "Hides in the lilies and judges your casting." },
  { key: "fish_blue", name: "Lake Bluegill", rarity: 2, grams: [260, 820], fight: 0.45, odds: [6, 5, 3], blurb: "Bluer than the lake, and it knows." },
  { key: "fish_pink", name: "Blossom Trout", rarity: 2, grams: [400, 1300], fight: 0.5, odds: [5, 7, 1], blurb: "Only bites when the light is pretty." },
  { key: "fish_orange", name: "Sunset Koi", rarity: 2, grams: [700, 2400], fight: 0.55, odds: [2, 9, 2], blurb: "Shows up for golden hour, like everyone else." },
  { key: "fish_red", name: "Ember Snapper", rarity: 3, grams: [900, 3200], fight: 0.75, odds: [2, 3, 2], blurb: "Fights like it has a deadline." },
  { key: "fish_grey_long", name: "Needle Gar", rarity: 3, grams: [1200, 4200], fight: 0.82, odds: [2, 2, 3], blurb: "Mostly nose. All attitude." },
  { key: "fish_moon_eel", name: "Moon Eel", rarity: 3, grams: [800, 3600], fight: 0.88, odds: [0, 1, 6], blurb: "Comes up after dark to see who is still awake." },
  { key: "fish_green_skeleton", name: "Old Bones", rarity: 0, grams: [20, 60], fight: 0.05, odds: [1.2, 1.2, 2.5], blurb: "Somebody's lunch, some time ago." },
];

export interface Fishing {
  phase: FishingPhase;
  /** Seconds in the current phase. */
  t: number;
  bobber: { x: number; z: number };
  /** Seconds until the bite while waiting. */
  biteIn: number;
  fish: Fish | null;
  grams: number;
  /** 0..1 line tension; the line snaps if it stays pinned at 1. */
  tension: number;
  /** 0..1 how far the fish has been reeled in. */
  progress: number;
  /** Seconds the line has been over-strained / gone slack. */
  strain: number;
  slack: number;
  /** >0 while the fish is making a run (seconds left). */
  dart: number;
  nextDart: number;
}

/** 0 = day, 1 = dusk or dawn, 2 = night, from the time of day (0..1). */
export function timeBand(tod: number): 0 | 1 | 2 {
  const t = ((tod % 1) + 1) % 1;
  if (t >= 0.6 && t < 0.95) return 2;
  if (t >= 0.42 || t < 0.07) return 1;
  return 0;
}

export function pickFish(tod: number, rand: () => number): Fish {
  const band = timeBand(tod);
  const total = FISH.reduce((a, f) => a + f.odds[band], 0);
  let r = rand() * total;
  for (const f of FISH) {
    r -= f.odds[band];
    if (r <= 0) return f;
  }
  return FISH[0];
}

/** Cast from (x, z) along the unit direction (dx, dz): south off the dock unless told otherwise. */
export function cast(x: number, z: number, rand: () => number, dx = 0, dz = 1): Fishing {
  const side = (rand() - 0.5) * 1.6, out = 3.2 + rand() * 1.4;
  return castTo(x + dx * out + dz * side, z + dz * out - dx * side, rand);
}

/** Cast so the line lands on (x, z). */
export function castTo(x: number, z: number, rand: () => number): Fishing {
  return {
    phase: "cast",
    t: 0,
    bobber: { x, z },
    biteIn: 1.6 + rand() * 3.4,
    fish: null,
    grams: 0,
    tension: 0.2,
    progress: 0.18,
    strain: 0,
    slack: 0,
    dart: 0,
    nextDart: 1.2,
  };
}

/** What happened this step, for sounds and effects. */
export type FishingCue = "plop" | "bite" | "missed" | "hooked" | "dart" | "snap" | "slipped" | "landed" | "done" | null;

export const SWEET = { lo: 0.34, hi: 0.8 };
const BITE_WINDOW = 1.05;

/**
 * Advance the mini-game. `holding` = the reel button is down; `pressed` =
 * it went down this frame (sets the hook during a bite).
 */
export function step(f: Fishing, dt: number, holding: boolean, pressed: boolean, tod: number, rand: () => number): FishingCue {
  f.t += dt;
  switch (f.phase) {
    case "cast":
      if (f.t >= 0.7) {
        f.phase = "wait";
        f.t = 0;
        return "plop";
      }
      return null;
    case "wait":
      if (f.t >= f.biteIn) {
        f.phase = "bite";
        f.t = 0;
        return "bite";
      }
      return null;
    case "bite":
      if (pressed) {
        f.fish = pickFish(tod, rand);
        f.grams = Math.round(f.fish.grams[0] + rand() * rand() * (f.fish.grams[1] - f.fish.grams[0]));
        f.phase = "reel";
        f.t = 0;
        f.tension = 0.45;
        f.progress = 0.3;
        f.nextDart = 0.9 + rand() * 1.2;
        return "hooked";
      }
      if (f.t >= BITE_WINDOW) {
        f.phase = "wait";
        f.t = 0;
        f.biteIn = 1.4 + rand() * 3;
        return "missed";
      }
      return null;
    case "reel": {
      const fish = f.fish!;
      // the fish makes runs: short bursts where the line loads up fast
      if (f.dart > 0) f.dart -= dt;
      else {
        f.nextDart -= dt;
        if (f.nextDart <= 0) {
          f.dart = 0.55 + fish.fight * 0.75;
          f.nextDart = 1.5 + rand() * (2.6 - fish.fight * 1.5);
          f.tension = Math.min(1, f.tension + 0.1);
          return "dart";
        }
      }
      const pull = 0.2 + fish.fight * 0.5 + (f.dart > 0 ? 0.9 + fish.fight * 0.6 : 0);
      if (holding) f.tension += (0.38 + pull * 0.75) * dt;
      else f.tension -= (0.85 - pull * 0.25) * dt;
      f.tension = Math.max(0, Math.min(1, f.tension));
      const sweet = f.tension >= SWEET.lo && f.tension <= SWEET.hi;
      if (holding) f.progress += (sweet ? 0.42 : 0.14) * (1 - fish.fight * 0.4) * dt;
      // easing off costs a little ground; during a run it is the right call, so it costs less
      else f.progress -= (f.dart > 0 ? 0.03 : 0.04 + fish.fight * 0.05) * dt;
      f.strain = f.tension >= 0.985 ? f.strain + dt : Math.max(0, f.strain - dt * 2);
      f.slack = f.tension <= 0.02 && !holding ? f.slack + dt : 0;
      if (f.strain > 0.55) {
        f.phase = "lost";
        f.t = 0;
        return "snap";
      }
      if (f.progress <= 0 || f.slack > 2.2) {
        f.phase = "lost";
        f.t = 0;
        return "slipped";
      }
      if (f.progress >= 1) {
        f.phase = "land";
        f.t = 0;
        return "landed";
      }
      return null;
    }
    case "land":
      return f.t >= 0.75 ? "done" : null;
    case "lost":
      return f.t >= 1.1 ? "done" : null;
  }
  return null;
}

export function formatWeight(grams: number): string {
  return grams >= 1000 ? (grams / 1000).toFixed(2) + " kg" : grams + " g";
}
