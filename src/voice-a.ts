/* ============================================================
   VOICE STYLE A: real spoken syllables, played faster.

   Every person has a file of syllables cut whole from recordings
   of a real speaker (voice-a-credits.txt), each with its own
   attack, vowel and end. Only their speed changes, which makes
   them small and quick. The vowel comes from the letters.
   ============================================================ */
import type { Syllable, VoiceStyle, Vowel } from "./babble";
import type { Piece } from "./sfx";

/** Where a syllable starts in the file (s), how long it is (s), and its pitch as recorded (Hz). */
type Take = readonly [from: number, length: number, hz: number];
interface Speaker {
  file: string;
  /** The pitch they talk at in the world (Hz). */
  pitch: number;
  takes: Readonly<Record<Vowel, readonly Take[]>>;
}
const SPEAKERS: Readonly<Record<string, Speaker>> = {
  Bob: { // low and warm: a jolly dwarf
    file: "voice-a-bob", pitch: 172,
    takes: {
      a: [[0.020, 0.165, 167], [0.245, 0.157, 171], [0.462, 0.224, 127]],
      e: [[0.746, 0.223, 174], [1.029, 0.200, 156], [1.290, 0.120, 183]],
      i: [[1.469, 0.206, 165], [1.736, 0.175, 165], [1.971, 0.212, 126]],
      o: [[2.243, 0.171, 157], [2.474, 0.212, 152], [2.745, 0.179, 150]],
      u: [[2.984, 0.179, 158], [3.223, 0.122, 141]],
    },
  },
  Dino: { // tiny and high
    file: "voice-a-dino", pitch: 530,
    takes: {
      a: [[0.020, 0.193, 352], [0.273, 0.194, 385], [0.527, 0.141, 350]],
      e: [[0.729, 0.194, 356], [0.983, 0.195, 354], [1.237, 0.195, 314]],
      i: [[1.493, 0.184, 364], [1.737, 0.152, 329], [1.949, 0.109, 338]],
      o: [[2.118, 0.174, 318], [2.352, 0.195, 313], [2.606, 0.194, 314]],
      u: [[2.861, 0.194, 344], [3.114, 0.194, 314]],
    },
  },
  Drod: { // dry
    file: "voice-a-drod", pitch: 215,
    takes: {
      a: [[0.020, 0.191, 147], [0.271, 0.213, 162], [0.544, 0.104, 156]],
      e: [[0.708, 0.109, 137], [0.877, 0.128, 132], [1.066, 0.212, 170]],
      i: [[1.338, 0.199, 169], [1.596, 0.163, 145], [1.819, 0.174, 136]],
      o: [[2.054, 0.199, 152], [2.313, 0.172, 174]],
      u: [[2.544, 0.192, 155], [2.797, 0.214, 144], [3.070, 0.143, 167]],
    },
  },
  Alex: { // bright
    file: "voice-a-alex", pitch: 335,
    takes: {
      a: [[0.020, 0.158, 298], [0.238, 0.169, 275], [0.466, 0.170, 317]],
      e: [[0.696, 0.124, 298], [0.880, 0.169, 341], [1.110, 0.125, 312]],
      i: [[1.295, 0.169, 347], [1.525, 0.170, 307], [1.754, 0.134, 276]],
      o: [[1.948, 0.170, 328], [2.178, 0.171, 333], [2.409, 0.169, 307]],
      u: [[2.638, 0.169, 304], [2.867, 0.169, 312]],
    },
  },
  DJ: { // deep
    file: "voice-a-dj", pitch: 130,
    takes: {
      a: [[0.020, 0.156, 118], [0.236, 0.243, 125], [0.539, 0.242, 115]],
      e: [[0.842, 0.235, 110], [1.137, 0.161, 106], [1.357, 0.228, 108]],
      i: [[1.645, 0.200, 111], [1.905, 0.204, 120], [2.169, 0.157, 114]],
      o: [[2.386, 0.241, 113], [2.688, 0.214, 111], [2.961, 0.198, 110]],
      u: [[3.220, 0.155, 132], [3.435, 0.211, 116]],
    },
  },
  Girl: { // quick and light
    file: "voice-a-amelia", pitch: 405,
    takes: {
      a: [[0.020, 0.242, 215], [0.322, 0.112, 248], [0.494, 0.172, 210]],
      e: [[0.726, 0.243, 214], [1.029, 0.242, 251], [1.331, 0.187, 217]],
      i: [[1.579, 0.229, 227], [1.868, 0.243, 240], [2.171, 0.243, 229]],
      o: [[2.474, 0.180, 194], [2.713, 0.187, 240], [2.961, 0.243, 218]],
      u: [[3.264, 0.243, 218], [3.567, 0.245, 209]],
    },
  },
  Gojo: { // smooth
    file: "voice-a-gojo", pitch: 262,
    takes: {
      a: [[0.020, 0.242, 177], [0.322, 0.224, 184], [0.606, 0.147, 199], [0.814, 0.239, 208]],
      e: [[1.112, 0.247, 186], [1.419, 0.181, 200], [1.660, 0.247, 192]],
      i: [[1.967, 0.201, 193], [2.228, 0.171, 200], [2.459, 0.247, 177]],
      o: [[2.766, 0.246, 230], [3.073, 0.246, 212]],
      u: [[3.379, 0.232, 187], [3.670, 0.238, 188]],
    },
  },
};

export const SPOKEN: VoiceStyle = {
  file: (who) => SPEAKERS[who].file,
  pieces(who, said) {
    const { takes, pitch } = SPEAKERS[who];
    let before: Take | null = null;
    return said.map((s: Syllable): Piece => {
      const all = takes[s.vowel];
      let take = all[s.key % all.length];
      if (take === before) take = all[(s.key + 1) % all.length]; // the same recording twice in a row gives the trick away
      before = take;
      const [from, length, hz] = take, rate = (pitch * 2 ** (s.tone / 12)) / hz, to = rate * 2 ** (s.bend / 12);
      return { at: s.at, from, dur: Math.min(s.dur, length / Math.max(rate, to)), rate, to, volume: s.loud };
    });
  },
};
