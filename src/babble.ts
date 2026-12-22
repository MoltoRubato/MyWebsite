/* ============================================================
   BABBLE — what a person says while their line types itself:
   nonsense syllables that follow the letters. This file only
   plans them, from the text alone, so a line always sounds the
   same: when each one comes, on which vowel, how high and how
   loud. What a syllable is made of is up to a voice style
   (voice-a.ts, voice-b.ts).
   ============================================================ */
import type { Piece } from "./sfx";
import { lineUnits, unitTimes } from "./typing";

export type Vowel = "a" | "e" | "i" | "o" | "u";
export interface Syllable {
  /** Seconds from the moment the line was asked for. */
  at: number;
  dur: number;
  vowel: Vowel;
  /** The letters it stands for, and a number made from them: the same letters pick the same sound. */
  text: string;
  key: number;
  /** Semitones above the person's own pitch at its start, and how far it glides from there. */
  tone: number;
  bend: number;
  /** 0..1.2 */
  loud: number;
  /** It closes a statement, so nothing may lift it. */
  closes?: boolean;
}
/** How a person talks, whatever their voice is made of. Times in seconds, pitches in semitones. */
export interface Manner {
  /** The least time from one syllable to the next, and the longest one of them lasts. */
  pace: number;
  hold: number;
  /** The melody they fall into, over and over within a phrase. */
  tune: readonly number[];
  /** What the weight of a word adds, how far a phrase sinks, and the glide within every syllable. */
  lift: number;
  drift: number;
  glide: number;
  /** How far the end of a statement drops, and the end of a question climbs. */
  fall: number;
  ask: number;
  /** After this many syllables with no comma or stop they take a breath. */
  breath: number;
}
/** Each entry is a syllable: its vowel, its tone and its glide. */
export type Greeting = readonly (readonly [vowel: Vowel, tone: number, bend?: number])[];

/** What syllables are made of: one file for each person, and the pieces of it that say something. */
export interface VoiceStyle {
  file(who: string): string;
  pieces(who: string, said: readonly Syllable[]): Piece[];
}

type Ending = "stop" | "ask" | "shout" | "trail" | "comma";

const DIGITS: Record<string, Vowel> = { 0: "o", 1: "a", 2: "u", 3: "i", 4: "o", 5: "a", 6: "i", 7: "e", 8: "e", 9: "a" };
/** `letters` is a group of vowels, `after` what is left of the word. */
function vowelOf(letters: string, after: string): Vowel {
  if (letters in DIGITS) return DIGITS[letters];
  if (/^[iy]$/.test(letters) && /^(['’]|gh|[^aeiouy]e|$)/.test(after)) return "a"; // "I'm", "right", "like", "my"
  if (/^(ee|ea|ei|ie|y|i)/.test(letters)) return "i";
  if (/^(oo|ou|u)/.test(letters)) return "u";
  if (/^(ay|ey)/.test(letters)) return "e";
  return letters[0] as Vowel;
}
function keyOf(text: string): number {
  let h = 7;
  for (const c of text) h = (h * 31 + c.charCodeAt(0)) % 9973;
  return h;
}

interface Sounded {
  /** Where its first letter is in the word. */
  i: number;
  text: string;
  vowel: Vowel;
}
/** The syllables of one word, as near as its spelling tells: one for each group of vowels that is not silent. */
export function soundsOf(word: string): Sounded[] {
  const w = word.toLowerCase().replace(/^y(?=[aeiou])/, "j");
  const groups = [...w.matchAll(/[aeiouy]+|\d/g)].filter((m, n, all) => {
    const last = m.index + m[0].length === w.length, before = w[m.index - 1] ?? "";
    if (n === 0) return true;
    if (last && m[0] === "e" && /[^aeiouyl]/.test(before)) return false; // "whole", "place"
    return !(m[0] === "e" && w.endsWith("ed") && m.index === w.length - 2 && !/[td]/.test(before) && all.length > 1); // "passed"
  });
  if (!groups.length) return /[a-z]/.test(w) ? [{ i: 0, text: w.slice(0, 3), vowel: "u" }] : []; // "Shh"
  return groups.map((m, n) => {
    const i = n === 0 ? 0 : Math.max(m.index - 1, groups[n - 1].index + groups[n - 1][0].length);
    return { i, text: w.slice(i, m.index + m[0].length), vowel: vowelOf(m[0], m[0] === "y" && n > 0 ? "-" : w.slice(m.index + m[0].length)) };
  });
}

/** How the phrase ends that stops before `rest`, or null where the talk only goes on to the next word. */
function endingOf(rest: string): Ending | null {
  const mark = /^[^\p{L}\p{N}]*/u.exec(rest)![0];
  if (mark.includes("?")) return "ask";
  if (mark.includes("!")) return "shout";
  if (/…|\.\./.test(mark)) return "trail";
  if (/\./.test(mark)) return "stop";
  if (/[,;:—–]/.test(mark)) return "comma";
  return rest.length === mark.length ? "stop" : null;
}

interface Candidate extends Sounded {
  at: number;
  /** -0.5 for a small word, up to 1 for one that carries the line. */
  weight: number;
  first: boolean;
}
/** The parts of a line between its commas and stops, with everything in them that could sound. */
function phrasesOf(line: string, lead: number): { said: Candidate[]; ending: Ending }[] {
  const units = lineUnits(line), times = unitTimes(units, lead);
  // (a unit is one character here, so a place in the text is a place in the units)
  const text = units.map((u) => (u.length > 1 && u.startsWith("{") ? "e" : u.length > 1 ? "x" : u)).join("");
  const out: { said: Candidate[]; ending: Ending }[] = [];
  let said: Candidate[] = [];
  for (const m of text.matchAll(/[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu)) {
    const word = m[0], caps = word.length > 2 && word === word.toUpperCase();
    const weight = caps ? 1 : !said.length || word.length > 5 ? 0.8 : word.length > 3 ? 0.3 : -0.5;
    for (const s of soundsOf(word)) said.push({ ...s, at: times[m.index + s.i], weight: s.i ? weight - 0.5 : weight, first: !s.i });
    const ending = endingOf(text.slice(m.index + word.length));
    if (ending && said.length) {
      out.push({ said, ending });
      said = [];
    }
  }
  return out;
}

/** Of all that could sound, what this person has time to say; `rests` holds the places where they breathe. */
function pick(all: Candidate[], m: Manner): { said: Candidate[]; rests: Set<number> } {
  const said: Candidate[] = [], rests = new Set<number>();
  let free = -1, run = 0;
  all.forEach((c, i) => {
    if (c.at < free) return;
    const next = all[i + 1];
    // the middle of a word gives way to the start of the next one
    if (!c.first && next?.first && next.at - c.at < m.pace * 0.6) return;
    if (run >= m.breath && c.first) {
      rests.add(said.length - 1);
      free = c.at + m.pace * 0.6;
      run = 0;
      return;
    }
    said.push(c);
    run++;
    free = c.at + m.pace * (0.9 + (keyOf(c.text) % 7) / 28);
  });
  return { said, rests };
}

const SHORTEST = 0.06, LEAN = 0.02; // (a syllable leans this far into the next one, as joined speech does)
/** The end of a phrase may ring on, but a comma or a stop is heard as a gap of at least this (s). */
const HUSH_S = 0.05;
/** Everything a person says for a line that starts to type `lead` seconds from now. */
export function babble(line: string, m: Manner, lead: number): Syllable[] {
  return phrasesOf(line, lead).flatMap(({ said: all, ending }, p, phrases) => {
    const { said, rests } = pick(all, m), n = said.length, next = phrases[p + 1]?.said[0].at ?? Infinity;
    return said.map((c, k): Syllable => {
      const last = k === n - 1, resting = last || rests.has(k), gap = last ? next - c.at - HUSH_S : said[k + 1].at - c.at + LEAN;
      const s: Syllable = {
        at: c.at, dur: Math.max(SHORTEST, Math.min(gap, m.hold * (resting ? 1.25 : 1))),
        vowel: c.vowel, text: c.text, key: keyOf(c.text),
        tone: m.tune[k % m.tune.length] + m.lift * c.weight + m.drift * (0.5 - k / Math.max(1, n - 1)),
        bend: m.glide, loud: 0.9 + 0.12 * c.weight,
      };
      if (ending === "shout") {
        s.tone += 1.5;
        s.loud += 0.12;
      }
      if (ending === "trail" && k >= n - 2) {
        s.tone -= m.fall * (last ? 1 : 0.5);
        s.loud *= last ? 0.55 : 0.75;
      }
      if (!last) return s;
      // the last syllable tells a question from a statement, whatever the melody was up to
      if (ending === "ask") return { ...s, tone: m.ask, bend: Math.max(1, m.ask * 0.5) };
      if (ending === "comma") return { ...s, tone: s.tone + 0.8, bend: 0.5 };
      return { ...s, tone: -m.drift / 2 - m.fall, bend: Math.min(m.glide, -1.5), closes: true };
    });
  });
}

/** A greeting is short, then higher and longer: the shape of a "mhm!". */
export function greeting(g: Greeting, m: Manner): Syllable[] {
  const step = m.hold * 0.8;
  return g.map(([vowel, tone, bend = 0], k) => {
    const last = k === g.length - 1;
    return { at: k * step, dur: last ? m.hold * 1.3 : step + LEAN, vowel, text: vowel, key: k + Math.abs(Math.round(tone)), tone, bend, loud: last ? 1.1 : 0.85 };
  });
}
