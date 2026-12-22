/* ============================================================
   SFX mix: which bus each sample plays through, and how loud
   it plays relative to the volume its call site asks for.

   Music is opt-in (the jukebox), so most of the time these
   sounds play over silence. The repeated movement sounds
   (footsteps, wading, swim strokes, the paddle, scuffs, the
   campfire crackle) share the "bed" bus. The bed is turned
   down and darkened, so it sits in the background like
   ambience. Other world and island sounds go through "world",
   which only takes the shrill top off. Game and UI sounds play
   straight through ("direct").

   Levels are set against the people: what they say must be easy
   to hear, and everything that goes on by itself stays under it.
   As the page plays them, in LUFS (one sound: its loudest 400 ms
   at the call's top volume; what goes on: the whole of it):
     - people: -23 for as long as they talk
     - the pets: -24
     - the jukebox: -28, and -34 while somebody talks
     - the piano and the beat pad: -25 to -27
     - games: -24 to -32
     - windows, tabs and the projects console: -28 to -32
     - doors and the TV: -29 to -31
     - island and water one-offs: -27 to -35
     - a press, and a click on the world: -34 to -35
     - footsteps, wading, swimming, paddling: -36 to -41
   No peak goes over -6 dBTP.
   Bright sounds also get a low-pass so no more than a set share
   of their energy is above 4 kHz (8% for steps, 12% for water,
   25% for island actions, 35% for games). A route gain above 1
   brings a low-passed sound back to its level, or makes up for a
   quiet recording (the dock steps) or the bed's own cut (the crackle).
   ============================================================ */

export type BusName = "bed" | "world" | "direct";

export interface BusSettings {
  /** Linear gain of the whole bus. */
  gain: number;
  /** Cutoff (Hz) of a 2-pole Butterworth low-pass on the bus, or null for none. */
  lowpass: number | null;
}

export const BUSES: Record<BusName, BusSettings> = {
  // the one knob for how far back the movement sounds sit
  bed: { gain: 0.5, lowpass: 3500 },
  world: { gain: 1, lowpass: 6000 },
  direct: { gain: 1, lowpass: null },
};

/**
 * Sample-name prefix, bus, gain (default 1) and an optional extra low-pass (Hz) for that route.
 * The first matching prefix wins, so put the specific names above the general ones.
 * A route's gain multiplies the call's own volume; the per-play pitch/volume jitter is unchanged.
 */
export type Route = readonly [prefix: string, bus: BusName, gain?: number, lowpass?: number];

export const ROUTES: readonly Route[] = [
  // ---- the bed: footsteps on every surface, water, scuffs, the fire ----
  ["world-step-dock", "bed", 1.22], // boots on planks are recorded quieter than the others
  ["world-step-ground", "bed", 0.94],
  ["world-step", "bed", 0.91], // indoor floor
  ["yard-wade", "bed", 0.74],
  ["yard-swim", "bed", 0.93],
  ["yard-paddle", "bed", 0.74],
  ["yard-scuff", "bed", 0.86, 3000],
  ["yard-crackle", "bed", 1.8], // the flare warning while roasting: darker, but still a cue you hear
  // ---- world and island one-offs: brought down to sit under the music ----
  ["world-door", "world", 0.66],
  ["yard-catch", "world", 0.48, 5000],
  ["yard-flare", "world", 0.27],
  ["yard-sizzle", "world", 0.8],
  ["yard-flame", "world", 0.67],
  ["yard-match", "world", 0.66],
  ["yard-cork", "world", 0.67],
  ["yard-sundial", "world", 0.59],
  ["yard-bite", "world", 0.8],
  ["yard-dive", "world", 0.53],
  ["yard-plunk", "world", 0.42],
  ["yard-splash", "world", 0.54],
  ["yard-bump", "world", 0.69],
  ["yard-thunk", "world", 0.7],
  ["yard-skip", "world", 0.79],
  ["yard-plop-0", "world", 0.64],
  ["yard-plop-1", "world", 1, 3500],
  ["yard-cast", "world", 0.96],
  ["yard-lost", "world", 0.59],
  ["yard-snap", "world", 0.71, 5000],
  // bright by nature: a low-pass on top of the bus, then their level back
  ["yard-bell-1", "world", 0.64, 2800],
  ["yard-bell-0", "world", 1.4, 2800],
  ["yard-wisp-0", "world", 1.65, 2400],
  ["yard-wisp-1", "world", 1.35, 2500],
  ["yard-wisp-2", "world", 1, 3500],
  ["yard-paper", "world", 1.25, 3500],
  ["yard-reel", "world", 1, 4000],
  ["world-go", "world", 1.25], // "go there": a click on the ground
  ["world-pick", "world", 1.25], // "that one": a click on a thing across the room
  ["world-", "world"],
  ["yard-", "world"],
  // ---- games: peaks held under -6 dBTP, the brightest given a high cut ----
  ["chess-move", "direct", 0.68],
  ["chess-capture", "direct", 0.6],
  ["chess-topple", "direct", 0.83],
  ["poker-slide", "direct", 1, 8000],
  ["poker-place", "direct", 0.81, 8000],
  ["poker-shove", "direct", 1, 8000],
  ["poker-shuffle", "direct", 1, 6000],
  // chips, stacks and racks ring mostly above 4 kHz however they are filtered: a 6 kHz cut and 14 LU under
  ["poker-chip", "direct", 1.2, 6000],
  ["poker-stack", "direct", 1.05, 6000],
  ["poker-handle", "direct", 0.88, 6000],
  ["poker-collide", "direct", 1.1, 6000],
  ["poker-knock", "direct", 0.91],
  ["pool-clack-1", "direct", 1.4, 3000], // the brightest ball click
  ["pool-clack", "direct", 1, 4500],
  ["pool-pocket-1", "direct", 0.57],
  ["pool-pocket-2", "direct", 0.95],
  ["pool-cushion", "direct", 0.61],
  ["pool-cue", "direct", 0.65, 8000],
  ["gym-plate-clank", "direct", 0.82],
  ["gym-plate-knock", "direct", 0.88],
  ["gym-bell", "direct", 0.65],
  ["gym-thud", "direct", 0.4],
  ["gym-punch", "direct", 0.5], // a round is 1.5 punches a second: the stream sits 14 LU under the music
  ["gym-chain", "direct", 1, 8000],
  ["gym-whoosh", "direct", 0.75],
  // ---- UI ----
  ["ui-bell", "direct", 4, 2500], // the trophy bell: its high ring cut 12 dB, the whole bell brought back up
  ["ui-page", "direct", 1.4, 8000],
  ["ui-pen", "direct", 1.05, 8000],
  ["ui-stamp", "direct", 0.58],
  ["ui-book", "direct", 1.6],
  ["ui-tab", "direct", 1.6, 8000],
  ["ui-console", "direct", 1.5],
  ["ui-click", "direct", 1.4],
  ["ui-tick", "direct", 1.45],
  ["ui-enter", "direct", 1.6],
  ["music-needle", "direct", 1.4],
  // ---- the characters and the pets ----
  // the deep voices lose the most on a small speaker, so they get a little more
  ["voice-dj", "direct", 1.2],
  ["voice-amelia", "direct", 1.2],
  ["voice-drod", "direct", 1.12],
  ["voice-gojo", "direct", 1.1],
  ["voice-", "direct"],
];

/**
 * The jukebox, the beat pad and the piano run through a graph of their own (music.ts). They all reach its level meter
 * at about `even`, so the visualizer treats them alike, and `out` then sets how loud all of it is on the page.
 */
export const MUSIC_MIX = {
  /** What every jukebox track is turned down to (LUFS). */
  even: -16.5,
  /** The one knob for how loud the music is. */
  out: 0.3,
  /** The jukebox while somebody talks. */
  underTalk: 0.5,
  pad: 1.6,
  piano: 0.6,
};
/** Turns a track of this loudness to `even`. A quiet one is never turned up: its peaks have no room. */
export const trackGain = (lufs: number): number => Math.min(1, 10 ** ((MUSIC_MIX.even - lufs) / 20));

/** Web Audio reads a low-pass Q in dB: -3.01 dB is Q = 1/sqrt(2), a flat (Butterworth) response. */
export const BUTTERWORTH_Q_DB = -3.01;

export interface Routing {
  bus: BusName;
  gain: number;
  lowpass: number | null;
}

/** Where a sample plays. Anything no route names plays direct at its call's volume. */
export function routeOf(name: string): Routing {
  for (const [prefix, bus, gain = 1, lowpass] of ROUTES) {
    if (name.startsWith(prefix)) return { bus, gain, lowpass: lowpass ?? null };
  }
  return { bus: "direct", gain: 1, lowpass: null };
}
