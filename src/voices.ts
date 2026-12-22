/* ============================================================
   VOICES — how each character sounds: a short hum of their own
   ("mhm", "mm!", "hm?"), never a word. They hum when they are
   clicked and at each line they say. The pets answer too.

   Every file is made from a recording of a person (or of a real
   dog and cat): see public/assets/sfx/voice-credits.txt.
   One voice is heard at a time, and never the same take twice
   in a row.
   ============================================================ */
import { preload } from "./sfx";
import { uiSound } from "./fx";

interface Voice {
  /** The takes are the files voice-<file>-1, -2 and so on. */
  file: string;
  takes: number;
  /** The takes that go up at the end, as a question does. */
  asks: readonly number[];
}
/** By the character's key in content.ts, or the pet's name. */
export const VOICES: Readonly<Record<string, Voice>> = {
  Bob: { file: "bob", takes: 5, asks: [2] }, // low, warm and in no hurry
  Dino: { file: "dino", takes: 5, asks: [2, 4] }, // small, high and nosy, with a little roll in the throat
  Drod: { file: "drod", takes: 5, asks: [4] }, // dry and always on the way down
  Alex: { file: "alex", takes: 5, asks: [3] }, // bright: a friend at once
  DJ: { file: "dj", takes: 5, asks: [4] }, // deep and cool, says little
  Girl: { file: "girl", takes: 6, asks: [1] }, // quick and teasing
  Gojo: { file: "gojo", takes: 5, asks: [5] }, // "He did the 'hm' thing. That's his highest honor."
  Mimi: { file: "mimi", takes: 4, asks: [] },
  Batman: { file: "batman", takes: 4, asks: [] },
};
export const VOICE_LEVEL = 0.4;
/** A line that opens this soon after a click on them (ms) goes on from the hum of that click, with none of its own. */
const SAME_BREATH_MS = 900;

const lastTake = new Map<string, number>();
let spoke = { who: "", at: -1e9 };

/** The take for this line: one that goes up for a question, another for the rest, and never the one before. */
function takeFor(who: string, line: string): string {
  const v = VOICES[who], last = lastTake.get(who), question = line.includes("?");
  const all = Array.from({ length: v.takes }, (_, i) => i + 1).filter((n) => n !== last);
  const fit = all.filter((n) => v.asks.includes(n) === question);
  const from = fit.length ? fit : all;
  const take = from[Math.floor(Math.random() * from.length)];
  lastTake.set(who, take);
  return `voice-${v.file}-${take}`;
}

/** They make their sound: at a click on them, or at a line they say. */
export function speak(who: string, line = ""): void {
  if (!VOICES[who]) return;
  spoke = { who, at: performance.now() };
  uiSound(takeFor(who, line), { volume: VOICE_LEVEL, jitter: 0.05, solo: "voice" });
}
/** What was clicked is reached: a talk or a pat begins. Silent if they answered that click just now. */
export function greet(who: string, line = ""): void {
  if (spoke.who !== who || performance.now() - spoke.at > SAME_BREATH_MS) speak(who, line);
}

export const voiceFiles = (who: string): string[] => Array.from({ length: VOICES[who]?.takes ?? 0 }, (_, i) => `voice-${VOICES[who].file}-${i + 1}`);
/** Have the voices of a room ready before anyone in it is clicked. */
export function warmVoices(who: string[]): void {
  preload(who.flatMap(voiceFiles));
}
