/* ============================================================
   WORLD SFX — what a click on the world sounds like: on the
   ground to go there, on a thing across the room, and what a
   thing answers with when it is used.
   ============================================================ */
import { play, preload } from "./sfx";

const takes = (name: string, n: number): string[] => Array.from({ length: n }, (_, i) => `${name}-${i + 1}`);
/** A fingertip on the floor, on the grass, on the water. */
const GO = { floor: takes("world-go-floor", 3), ground: takes("world-go-ground", 3), water: takes("world-go-water", 3) };
export type Ground = keyof typeof GO;
const PICK = takes("world-pick", 3);
/** The things whose window opens in silence, each by what it is made of. A thing that is not here has a sound of its own. */
export const TOUCH: Record<string, { name: string | string[]; volume: number; rate?: number }> = {
  chess: { name: "chess-pick", volume: 0.3 },
  pool: { name: ["pool-clack-2", "pool-clack-3"], volume: 0.18 },
  poker: { name: ["poker-chip-1", "poker-chip-2", "poker-chip-3"], volume: 0.2 },
  rack: { name: "gym-plate-lift", volume: 0.24 },
  piano: { name: PICK, volume: 0.3, rate: 0.75 },
  music: { name: "poker-chip-2", volume: 0.22, rate: 1.3 }, // a coin for the jukebox
};

export const WORLD_LEVEL = { go: 0.24, pick: 0.3 };

/** Orders closer than this share one sound (ms). */
const GAP_MS = 110;
let lastAt = -1e9;
function once(name: string | string[], volume: number): void {
  const now = performance.now();
  if (now - lastAt < GAP_MS) return;
  lastAt = now;
  play(name, { volume, jitter: 0.08, solo: "order" });
}
/** "Go there." */
export function goSound(on: Ground): void {
  once(GO[on], WORLD_LEVEL.go);
}
/** "That one", said of a thing he has to walk up to first. */
export function pickSound(): void {
  once(PICK, WORLD_LEVEL.pick);
}
/** The thing is used. */
export function touchSound(type: string): void {
  const t = TOUCH[type];
  if (t) play(t.name, { volume: t.volume, rate: t.rate });
}
export function warmWorldSounds(): void {
  preload([...Object.values(GO).flat(), ...PICK, ...Object.values(TOUCH).flatMap((t) => t.name)]);
}
