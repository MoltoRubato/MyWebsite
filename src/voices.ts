/* ============================================================
   VOICES — how each character sounds.

   The people talk without words: a short "mhm!" when they are
   clicked, then a soft babble that runs along with the letters
   of each line (babble.ts). Each has a file of tiny stretches of
   a real voice, already at the pitch that person talks at.
   The pets answer with a recording of a real dog and cat.

   One voice is heard at a time, and never the same greeting
   twice in a row. Where the voices come from:
   public/assets/sfx/voice-credits.txt.
   ============================================================ */
import { babble, greeting, type Greeting, type Manner } from "./babble";
import { prefersReducedMotion, uiPieces, uiSound } from "./fx";
import { preload } from "./sfx";

/* ---------------- the people ---------------- */
interface Person extends Manner {
  /** Their voice is the file voice-<file>. */
  file: string;
  /** What they may say to a click. The ones that glide up at their end open a talk that starts with a question. */
  greetings: readonly Greeting[];
}
/** By the character's key in content.ts. */
export const PEOPLE: Readonly<Record<string, Person>> = {
  // low, warm and in no hurry
  Bob: {
    file: "bob", pace: 0.086, wander: 0.8, fall: 1.6, ask: 4,
    greetings: [[["m", -2, 0.17], ["o", 2.5, 0.29, -0.5]], [["m", -1, 0.16], ["a", 3, 0.28, -1]], [["m", -3, 0.18], ["u", 1.5, 0.3]], [["m", -1, 0.32, 4]]],
  },
  // a boy: quick, bright and nosy
  Dino: {
    file: "dino", pace: 0.076, wander: 1.3, fall: 1.4, ask: 5,
    greetings: [[["m", -1, 0.1], ["e", 4, 0.22]], [["m", 0, 0.1], ["a", 5, 0.22, -1]], [["m", -2, 0.1], ["o", 3.5, 0.22]], [["m", -1, 0.1], ["i", 3, 0.23, 3]]],
  },
  // dry: hardly any tune
  Drod: {
    file: "drod", pace: 0.084, wander: 0.25, fall: 2.4, ask: 1.5,
    greetings: [[["m", -2, 0.13], ["u", 2, 0.22]], [["m", -3, 0.13], ["o", 1, 0.24, -0.5]], [["m", -2.5, 0.12], ["a", 1.5, 0.2, -1]], [["m", -1, 0.3, 1.5]]],
  },
  // a friend at once
  Alex: {
    file: "alex", pace: 0.08, wander: 1.1, fall: 1.3, ask: 4.5,
    greetings: [[["m", -2, 0.13], ["o", 3.5, 0.24]], [["m", -1, 0.12], ["a", 4, 0.24, -1]], [["m", 0, 0.12], ["e", 5, 0.22, -0.5]], [["m", -1, 0.13], ["e", 3, 0.26, 3]]],
  },
  // deep and cool, says little
  DJ: {
    file: "dj", pace: 0.1, wander: 0.45, fall: 1.6, ask: 3,
    greetings: [[["m", -2, 0.13], ["o", 2, 0.25, -1]], [["m", -1, 0.12], ["a", 3, 0.24, -1]], [["m", -3, 0.14], ["e", 1.5, 0.25, -0.5]], [["m", -1, 0.28, 3]]],
  },
  // Amelia: teasing, it goes up and slips off
  Girl: {
    file: "amelia", pace: 0.078, wander: 1.4, fall: 1.8, ask: 5,
    greetings: [[["m", -1, 0.12], ["a", 5, 0.26, -2]], [["m", -2, 0.14], ["i", 3, 0.28, -1.5]], [["m", 0, 0.11], ["o", 5, 0.24, -3]], [["m", -1, 0.12], ["e", 3, 0.26, 4]]],
  },
  // slow and smug: long falls. "He did the 'hm' thing. That's his highest honor."
  Gojo: {
    file: "gojo", pace: 0.096, wander: 0.5, fall: 2.8, ask: 2.5,
    greetings: [[["m", -1, 0.19], ["o", 3, 0.33, -4]], [["m", -2, 0.2], ["a", 2.5, 0.32, -3.5]], [["m", 0, 0.18], ["u", 4, 0.33, -5]], [["m", -1, 0.32, 2]]],
  },
};
const TALK_LEVEL = 0.095, GREET_LEVEL = 0.115;
/** Between a greeting and the talk that follows it (s). */
const TURN_S = 0.06;

/* ---------------- the pets ---------------- */
/** By the pet's name: the takes are the files voice-<file>-1, -2 and so on. */
export const PETS: Readonly<Record<string, { file: string; takes: number }>> = {
  Mimi: { file: "mimi", takes: 4 },
  Batman: { file: "batman", takes: 4 },
};
export const PET_LEVEL = 0.4;

/* ---------------- who speaks now ---------------- */
/** They are not greeted again this soon after a click on them (ms). A person has to be walked to first. */
const SAME_BREATH_MS = 900, WALK_UP_MS = 6000;
const lastTake = new Map<string, number>();
let spoke = { who: "", at: -1e9 };
let stopGreeting = (): void => {}, stopTalk = (): void => {};
/** When the greeting that sounds now is over (performance.now()). */
let greetedUntil = 0;

/** Any of `n`, but not the one it was before. `fits` narrows it down where that leaves something. */
function fresh(who: string, n: number, fits: (i: number) => boolean = () => true): number {
  const all = Array.from({ length: n }, (_, i) => i).filter((i) => i !== lastTake.get(who)), fit = all.filter(fits), from = fit.length ? fit : all;
  const take = from[Math.floor(Math.random() * from.length)];
  lastTake.set(who, take);
  return take;
}
const rises = (g: Greeting): boolean => (g[g.length - 1][3] ?? 0) > 0;

/** They answer a click on them. `line` is what they are about to say, if anything. */
export function speak(who: string, line = ""): void {
  const pet = PETS[who], person = PEOPLE[who];
  if (pet) uiSound(`voice-${pet.file}-${fresh(who, pet.takes) + 1}`, { volume: PET_LEVEL, jitter: 0.05, solo: "voice" });
  else if (person) {
    hush();
    const { greetings } = person, asks = /^[^.!]*\?/.test(line);
    const said = greeting(greetings[fresh(who, greetings.length, (i) => rises(greetings[i]) === asks)]);
    stopGreeting = uiPieces(`voice-${person.file}`, said, GREET_LEVEL);
    greetedUntil = performance.now() + 1000 * Math.max(...said.map((s) => s.at + s.dur));
  } else return;
  spoke = { who, at: performance.now() };
}
/** What was clicked is reached: a talk or a pat begins. Silent if they answered that click just now. */
export function greet(who: string, line = ""): void {
  if (spoke.who !== who || performance.now() - spoke.at > (PETS[who] ? SAME_BREATH_MS : WALK_UP_MS)) speak(who, line);
}
/**
 * They say a line that starts to type `lead` seconds from now. While a greeting still sounds, it stands for the
 * first words. False if they stay silent: nobody we know, or a visitor who asked for less motion and may get the
 * text all at once.
 */
export function talk(who: string, line: string, lead: number): boolean {
  stopTalk();
  const person = PEOPLE[who];
  if (!person || prefersReducedMotion()) return false;
  const from = (greetedUntil - performance.now()) / 1000 + TURN_S;
  const said = babble(line, person, lead).filter((s) => s.at >= from);
  stopTalk = uiPieces(`voice-${person.file}`, said, TALK_LEVEL);
  return true;
}
/** Whoever speaks stops at once. */
export function hush(): void {
  stopGreeting();
  stopTalk();
  greetedUntil = 0;
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) hush();
});

export const voiceFiles = (who: string): string[] =>
  PETS[who] ? Array.from({ length: PETS[who].takes }, (_, i) => `voice-${PETS[who].file}-${i + 1}`) : PEOPLE[who] ? [`voice-${PEOPLE[who].file}`] : [];
/** Have the voices of a room ready before anyone in it is clicked. */
export function warmVoices(who: string[]): void {
  preload(who.flatMap(voiceFiles));
}
