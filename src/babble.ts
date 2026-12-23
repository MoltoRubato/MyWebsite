/* ============================================================
   BABBLE — what a person says while their line types itself: a
   soft run of tiny vocal sounds, about twelve a second, each on
   the letter that appears at that moment. No word and no melody.
   Every sound holds one pitch and swells in over the end of the
   one before. A phrase sinks a little as it goes, and only its
   end says how it closes: down for a statement, up for a
   question. It is silent over commas and stops.

   This file plans the sounds of a line. sfx.ts plays them, from
   one file for each person (voices.ts), and every such file has
   the same grid of stretches of their voice.
   ============================================================ */
import type { Piece } from "./sfx";
import { lineUnits, unitTimes } from "./typing";

/** How a person talks. */
export interface Manner {
  /** Seconds from one sound to the next. */
  pace: number;
  /** In semitones: how far any sound may stray, how far the end of a statement drops, and how far that of a question climbs. */
  wander: number;
  fall: number;
  ask: number;
}
/** One half of a "mhm!": a hum behind closed lips ("m") or an open vowel, how high (semitones), how long (s), and how far it glides. */
export type Part = readonly [sound: string, tone: number, secs: number, glide?: number];
export type Greeting = readonly Part[];

/* ---------------- the grid of a voice file ---------------- */
const FIRST_S = 0.02, STRIDE_S = 0.4;
/** The open mouth, from the darkest stretch to the brightest. */
const VOWELS = "uoaei";
/** The mouth that opens out of closed lips, from dark to bright. The letters are dealt out so that neighbours differ. */
const CONSONANTS = ["cjwx", "gks", "bf", "dn", "y", "vz", "h", "lpr", "mqt"];
const HUM = VOWELS.length + CONSONANTS.length;
const stretchAt = (i: number): number => FIRST_S + STRIDE_S * i;
function stretchOf(letter: string): number {
  const vowel = VOWELS.indexOf(letter);
  return stretchAt(vowel >= 0 ? vowel : VOWELS.length + CONSONANTS.findIndex((group) => group.includes(letter)));
}

/* ---------------- the talk ---------------- */
/** A sound lies this far over the start of the next one, and the last of a phrase rings on (s, and times its step). */
const OVERLAP_S = 0.034, RING = 1.7;
/** At least this much air before the next phrase, where the letters hardly wait (s). */
const AIR_S = 0.04;
/** The first letter of each figure's name: a figure is said as well. */
const FIGURES = "zottffssen";

/** The letter a unit of the line is said by, or "" if it is not said. */
function letterOf(unit: string | undefined): string {
  if (!unit) return "";
  if (unit.startsWith("{") && unit.length > 1) return "e"; // the ENTER key
  if (/^\d$/.test(unit)) return FIGURES[Number(unit)];
  const plain = unit.normalize("NFD")[0].toLowerCase();
  return /[a-z]/.test(plain) ? plain : /\p{L}/u.test(unit) ? "a" : "";
}

interface Phrase {
  said: { at: number; letter: string }[];
  /** The mark it stops at. */
  mark: string;
  end: number;
}
/** The runs of letters between the commas and the stops of a line. */
function phrasesOf(line: string, lead: number): Phrase[] {
  const units = lineUnits(line), times = unitTimes(units, lead), out: Phrase[] = [];
  let said: Phrase["said"] = [], end = 0;
  units.forEach((unit, i) => {
    const letter = letterOf(unit);
    if (letter) {
      said.push({ at: times[i], letter });
      end = times[i + 1] ?? times[i];
    }
    const closes = /[—–]/.test(unit) || (/[,.!?;:…]/.test(unit) && !letterOf(units[i + 1])); // (not in "3.5")
    if (said.length && (closes || i === units.length - 1)) {
      out.push({ said, mark: closes ? unit : ".", end });
      said = [];
    }
  });
  return out;
}

const semitones = (n: number): number => 2 ** (n / 12);
/** Anywhere from -most to most. */
const stray = (most: number): number => (Math.random() * 2 - 1) * most;

/** Everything a person says for a line that starts to type `lead` seconds from now. No two times are quite the same. */
export function babble(line: string, m: Manner, lead: number): Piece[] {
  return phrasesOf(line, lead).flatMap(({ said, mark, end }, p, phrases) => {
    const start = said[0].at, n = Math.max(1, Math.round((end - start) / m.pace)), step = n > 1 ? (end - start) / n : m.pace;
    const next = phrases[p + 1]?.said[0].at ?? Infinity;
    let was = 0;
    return Array.from({ length: n }, (_, k): Piece => {
      const at = start + k * step, last = k === n - 1;
      const { letter } = said.reduce((best, s) => (Math.abs(s.at - at) < Math.abs(best.at - at) ? s : best));
      const close = !last ? 0 : mark === "?" ? m.ask : mark === "!" ? 1 : -m.fall;
      const rate = semitones(0.6 - (1.2 * k) / Math.max(1, n - 1) + close + stray(m.wander));
      const piece = { at, from: stretchOf(letter), dur: Math.min(step * (last ? RING : 1) + OVERLAP_S, next - at - AIR_S), was: k ? was : rate, rate, to: rate, volume: 0.75 + 0.25 * Math.random() };
      was = rate;
      return piece;
    });
  });
}

/** A greeting: "mm", then higher and longer, "hm!". Or one long "mm?". */
export function greeting(parts: Greeting): Piece[] {
  const lean = stray(0.3), loud = Math.sqrt(0.4 / parts.reduce((sum, [, , secs]) => sum + secs, 0)); // (a short one is not a quiet one)
  let at = 0;
  return parts.map(([sound, tone, secs, glide = 0], k) => {
    const rate = semitones(tone + lean), piece = { at, from: sound === "m" ? stretchAt(HUM) : stretchOf(sound), dur: secs, was: k ? semitones(parts[k - 1][1] + lean) : rate, rate, to: rate * semitones(glide), volume: loud * (k < parts.length - 1 ? 0.7 : 1) };
    at += secs;
    return piece;
  });
}
