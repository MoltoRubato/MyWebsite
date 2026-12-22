/* ============================================================
   VOICE STYLE B: small notes of a real instrument or object.

   Every person speaks with one thing that suits them, recorded
   (voice-b-credits.txt) and played at another speed. The melody
   is that of their talk, on the steps of a five-note scale, and
   each vowel leans it up or down: talk, and not a tune.
   ============================================================ */
import type { VoiceStyle, Vowel } from "./babble";
import type { Piece } from "./sfx";

/** Where a note starts in the file (s), how long it is (s), and its pitch as recorded (Hz). */
type Take = readonly [from: number, length: number, hz: number];
const THINGS: Readonly<Record<string, { file: string; pitch: number; takes: readonly Take[] }>> = {
  Bob: { file: "voice-b-bob", pitch: 300, takes: [[0.020, 0.360, 106], [0.440, 0.350, 132], [0.850, 0.340, 106]] }, // a breath over a big bottle
  Dino: { file: "voice-b-dino", pitch: 740, takes: [[0.020, 0.454, 395]] }, // a kalimba
  Drod: { file: "voice-b-drod", pitch: 360, takes: [[0.020, 0.270, 383]] }, // a knock on wood
  Alex: { file: "voice-b-alex", pitch: 540, takes: [[0.020, 0.420, 370], [0.500, 0.420, 523]] }, // a piano
  DJ: { file: "voice-b-dj", pitch: 235, takes: [[0.020, 0.440, 329]] }, // a steel tongue drum
  Girl: { file: "voice-b-amelia", pitch: 1000, takes: [[0.020, 0.220, 2274], [0.300, 0.210, 2759]] }, // a glass
  Gojo: { file: "voice-b-gojo", pitch: 425, takes: [[0.020, 0.420, 390], [0.500, 0.420, 390], [0.980, 0.420, 390]] }, // a pan flute
};

const SCALE = [0, 2, 4, 7, 9]; // semitones: no two of its steps clash
const LEAN: Readonly<Record<Vowel, number>> = { i: 4, e: 2, a: 0, o: -2, u: -4 };
const LEAN_CLOSING: Readonly<Record<Vowel, number>> = { i: 0, e: -1, a: -2, o: -4, u: -5 };
/** The nearest step of the scale. */
function onScale(tone: number): number {
  const octave = Math.floor(tone / 12) * 12;
  return [...SCALE, 12].map((n) => n + octave).reduce((best, n) => (Math.abs(n - tone) < Math.abs(best - tone) ? n : best));
}

/** A note rings a little longer than a spoken syllable (s). */
const RING_S = 0.03;

export const NOTES: VoiceStyle = {
  file: (who) => THINGS[who].file,
  pieces(who, said) {
    const { takes, pitch } = THINGS[who];
    return said.map((s, k): Piece => {
      const [from, length, hz] = takes[k % takes.length], rate = (pitch * 2 ** (onScale(s.tone + (s.closes ? LEAN_CLOSING : LEAN)[s.vowel]) / 12)) / hz, to = rate * 2 ** ((s.bend * 0.5) / 12);
      return { at: s.at, from, dur: Math.min(s.dur + RING_S, length / Math.max(rate, to)), rate, to, volume: s.loud };
    });
  },
};
