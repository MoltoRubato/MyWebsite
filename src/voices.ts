/* ============================================================
   VOICES — how each character sounds.

   The people talk a small nonsense language: a short greeting
   when they are clicked ("mhm!"), then a babble that runs along
   with the letters of each line (babble.ts). What it is made of
   is a voice style, and there are two to choose from: ?voice=a
   (real spoken syllables, voice-a.ts) or ?voice=b (notes of an
   instrument or an object, voice-b.ts).
   The pets answer with a recording of a real dog and cat.

   One voice is heard at a time, and never the same greeting
   twice in a row. Where the pets come from:
   public/assets/sfx/voice-credits.txt.
   ============================================================ */
import { babble, greeting, type Greeting, type Manner, type VoiceStyle } from "./babble";
import { prefersReducedMotion, uiPieces, uiSound } from "./fx";
import { preload } from "./sfx";
import { SPOKEN } from "./voice-a";
import { NOTES } from "./voice-b";

/* ---------------- the two styles ---------------- */
export type StyleName = "a" | "b";
const STYLES: Readonly<Record<StyleName, VoiceStyle>> = { a: SPOKEN, b: NOTES };
let chosen: StyleName = new URLSearchParams(globalThis.location?.search).get("voice") === "b" ? "b" : "a";
export const voiceStyle = (): StyleName => chosen;
export function setVoiceStyle(name: StyleName): void {
  chosen = name;
}

/* ---------------- the people ---------------- */
interface Person extends Manner {
  /** What they may say to a click. The ones that glide up at their end open a talk that starts with a question. */
  greetings: readonly Greeting[];
}
/** By the character's key in content.ts. */
export const PEOPLE: Readonly<Record<string, Person>> = {
  // low, warm and in no hurry
  Bob: {
    pace: 0.16, hold: 0.2, tune: [0, 0.8, -0.4], lift: 1.2, drift: 2, glide: -0.4, fall: 2.5, ask: 4, breath: 5,
    greetings: [[["o", -2], ["a", 3, -1]], [["u", 0], ["a", 5, -3]], [["o", -1], ["o", 0, 4]], [["a", 1], ["o", -1], ["a", 2, -2]]],
  },
  // small, quick and nosy: up and down all the time
  Dino: {
    pace: 0.095, hold: 0.12, tune: [0, 2.5, -1, 3, 0.5], lift: 2.5, drift: 1, glide: 0.3, fall: 2, ask: 7, breath: 8,
    greetings: [[["e", 0], ["i", 5, -1]], [["a", -1], ["i", 3, 3]], [["a", 2], ["a", 5], ["i", 7]], [["o", 0], ["e", 4, 4]]],
  },
  // dry and flat, and every syllable on the way down
  Drod: {
    pace: 0.135, hold: 0.15, tune: [0], lift: 0.5, drift: 1.2, glide: -1.5, fall: 3.5, ask: 1.5, breath: 6,
    greetings: [[["a", 1, -4]], [["u", 0, -1], ["a", -1, -4]], [["o", 0, -2], ["e", -2, -3]], [["a", -1], ["e", 1, 1.5]]],
  },
  // bright: a friend at once
  Alex: {
    pace: 0.115, hold: 0.15, tune: [0, 1, 2, -0.5], lift: 2, drift: 1, glide: 0, fall: 1.5, ask: 5, breath: 7,
    greetings: [[["e", 0], ["o", 4, -1]], [["a", 0], ["i", 5]], [["a", 0], ["o", 4, 3]], [["a", 3], ["a", 0], ["e", 5, -1]]],
  },
  // deep and cool, says little
  DJ: {
    pace: 0.175, hold: 0.21, tune: [0, -1], lift: 1, drift: 1.5, glide: -0.5, fall: 2, ask: 3.5, breath: 4,
    greetings: [[["o", 0, -2]], [["u", -1], ["o", 2, -2]], [["a", -1], ["o", 1, 3]], [["a", 1, -1], ["u", -1, -2]]],
  },
  // Amelia: quick and teasing
  Girl: {
    pace: 0.1, hold: 0.135, tune: [0, 3, -1.5, 2], lift: 2, drift: 1, glide: 0, fall: 2.5, ask: 6, breath: 7,
    greetings: [[["e", 1], ["a", 7, -1]], [["o", 5], ["i", 1, 3]], [["i", 7], ["a", 3, -5]], [["i", 0], ["e", 3], ["a", 6, -2]]],
  },
  // calm and smug: long falls. "He did the 'hm' thing. That's his highest honor."
  Gojo: {
    pace: 0.15, hold: 0.19, tune: [0, 0.5], lift: 1.2, drift: 4, glide: -1.2, fall: 4, ask: 3, breath: 6,
    greetings: [[["o", 2, -6]], [["a", 0], ["o", 3, -6]], [["e", -1], ["e", 2, 2.5]], [["a", 3, -3], ["a", 0, -4]]],
  },
};
const TALK_LEVEL = 0.145, GREET_LEVEL = 0.175;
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
/** A person never says it twice in quite the same way. */
const loosely = <T extends { rate: number; to: number; volume: number }>(pieces: T[]): T[] =>
  pieces.map((p) => {
    const pitch = 1 + (Math.random() * 2 - 1) * 0.02;
    return { ...p, rate: p.rate * pitch, to: p.to * pitch, volume: p.volume * (1 + (Math.random() * 2 - 1) * 0.08) };
  });

const rises = (g: Greeting): boolean => (g[g.length - 1][2] ?? 0) > 0;

/** They answer a click on them. `line` is what they are about to say, if anything. */
export function speak(who: string, line = "", style = chosen): void {
  const pet = PETS[who], person = PEOPLE[who];
  if (pet) uiSound(`voice-${pet.file}-${fresh(who, pet.takes) + 1}`, { volume: PET_LEVEL, jitter: 0.05, solo: "voice" });
  else if (person) {
    hush();
    const { greetings } = person, asks = /^[^.!]*\?/.test(line);
    const said = greeting(greetings[fresh(who, greetings.length, (i) => rises(greetings[i]) === asks)], person);
    stopGreeting = uiPieces(STYLES[style].file(who), loosely(STYLES[style].pieces(who, said)), GREET_LEVEL);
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
export function talk(who: string, line: string, lead: number, style = chosen): boolean {
  stopTalk();
  const person = PEOPLE[who];
  if (!person || prefersReducedMotion()) return false;
  const from = (greetedUntil - performance.now()) / 1000 + TURN_S;
  const said = babble(line, person, lead).filter((s) => s.at >= from);
  stopTalk = uiPieces(STYLES[style].file(who), loosely(STYLES[style].pieces(who, said)), TALK_LEVEL);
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

export const voiceFiles = (who: string, style = chosen): string[] =>
  PETS[who] ? Array.from({ length: PETS[who].takes }, (_, i) => `voice-${PETS[who].file}-${i + 1}`) : PEOPLE[who] ? [STYLES[style].file(who)] : [];
/** Have the voices of a room ready before anyone in it is clicked. */
export function warmVoices(who: string[]): void {
  preload(who.flatMap((w) => voiceFiles(w)));
}
