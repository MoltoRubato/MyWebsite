/* ============================================================
   YARD / SKIP — skipping stones from the beach. Stop the swinging
   meter near its middle for a strong, flat throw, then tap just
   as the stone touches the water to keep it skipping: each skip
   comes sooner than the last. Pure state machine.
   Units are tiles and seconds.
   ============================================================ */

export type SkipPhase = "aim" | "throw" | "fly" | "sink" | "result";
export type SkipTiming = "perfect" | "good" | "miss";

export interface Skip {
  phase: SkipPhase;
  /** Seconds in the current phase (in "fly": in the current hop). */
  t: number;
  /** Throw meter, 0..1, swinging end to end; the middle is best. */
  needle: number;
  /** 0.4..1 how good the throw was. */
  power: number;
  /** Spin left in the stone, 0..1: sets how far and how long each hop is. */
  energy: number;
  /** Start of the current hop, its length, duration and peak height. */
  x0: number;
  z0: number;
  len: number;
  dur: number;
  peak: number;
  /** Height the current hop starts from (the hand, for the first one). */
  y0: number;
  /** Direction of travel (unit). */
  dx: number;
  dz: number;
  /** Where the stone is now. */
  x: number;
  y: number;
  z: number;
  skips: number;
  /** Where it was thrown from, and how far (tiles) the stone is from there now. */
  ox: number;
  oz: number;
  dist: number;
  /** Seconds since the last tap this hop, or -1 if there has been none. */
  tapped: number;
  /** Tapped too early (or twice): this touchdown is already a miss. */
  fumbled: boolean;
  /** > 0 while the stone skims the surface waiting for a late tap. */
  skim: number;
  perfects: number;
}

export type SkipCue = { type: "throw"; sweet: boolean } | { type: "skip"; timing: SkipTiming; n: number; x: number; z: number } | { type: "plunk"; x: number; z: number } | { type: "done" } | null;

export const SKIP = {
  /** Seconds for the meter to swing across and back. */
  swing: 1.3,
  /** Half-width of the sweet zone around the middle of the meter. */
  sweet: 0.085,
  windup: 0.26,
  /** How early a tap may come (seconds, capped at a share of the hop), and how late. */
  early: 0.15,
  earlyShare: 0.42,
  late: 0.075,
  /** A tap this close to the touch is perfect. */
  perfect: 0.05,
  /** Energy kept after a skip, by timing. */
  keep: { perfect: 0.92, good: 0.8, miss: 0.5 } as Record<SkipTiming, number>,
  /** Below this the stone digs in and sinks. */
  sink: 0.17,
  /** Height of the throwing hand. */
  hand: 1.05,
};

export function startSkip(x: number, z: number, dx: number, dz: number): Skip {
  const l = Math.hypot(dx, dz) || 1;
  return { phase: "aim", t: 0, needle: 0, power: 0, energy: 0, x0: x, z0: z, len: 0, dur: 0, peak: 0, y0: SKIP.hand, dx: dx / l, dz: dz / l, x, y: SKIP.hand, z, skips: 0, ox: x, oz: z, dist: 0, tapped: -1, fumbled: false, skim: 0, perfects: 0 };
}

/** Meter position at time t: starts at one end, sweeps across and back. */
export function needleAt(t: number): number {
  return 0.5 - 0.5 * Math.cos((t / SKIP.swing) * Math.PI * 2);
}

function launch(s: Skip): void {
  s.x0 = s.x;
  s.z0 = s.z;
  s.t = 0;
  s.tapped = -1;
  s.fumbled = false;
  s.dur = 0.2 + 0.4 * s.energy;
  s.len = 0.65 + 2.25 * s.energy;
  s.peak = 0.14 + 0.62 * s.energy;
  s.y0 = 0;
}

/** Seconds before touchdown a tap may come on this hop. */
export function earlyWindow(s: Skip): number {
  return Math.min(SKIP.early, s.dur * SKIP.earlyShare);
}

function land(s: Skip, timing: SkipTiming): SkipCue {
  s.energy *= SKIP.keep[timing];
  s.skim = 0;
  if (s.energy < SKIP.sink) {
    s.phase = "sink";
    s.t = 0;
    return { type: "plunk", x: s.x, z: s.z };
  }
  s.skips++;
  if (timing === "perfect") s.perfects++;
  launch(s);
  return { type: "skip", timing, n: s.skips, x: s.x, z: s.z };
}

export function stepSkip(s: Skip, dt: number, pressed: boolean): SkipCue {
  s.t += dt;
  switch (s.phase) {
    case "aim":
      s.needle = needleAt(s.t);
      if (pressed && s.t > 0.12) {
        const off = Math.abs(s.needle - 0.5);
        s.power = off <= SKIP.sweet ? 1 : Math.max(0.4, 1 - ((off - SKIP.sweet) / (0.5 - SKIP.sweet)) * 0.6);
        s.phase = "throw";
        s.t = 0;
        return { type: "throw", sweet: off <= SKIP.sweet };
      }
      return null;
    case "throw":
      if (s.t >= SKIP.windup) {
        // the first flight comes off the hand: longer, and from higher up
        s.phase = "fly";
        s.energy = s.power;
        launch(s);
        s.dur = 0.34 + 0.2 * s.power;
        s.len = 2.3 + 1.5 * s.power;
        s.peak = 0.2;
        s.y0 = SKIP.hand;
      }
      return null;
    case "fly": {
      if (s.skim > 0) {
        // on the water, a hair late: a tap now still counts
        s.skim -= dt;
        if (pressed) return land(s, SKIP.late - s.skim <= SKIP.perfect ? "perfect" : "good");
        if (s.skim <= 0) return land(s, "miss");
        return null;
      }
      if (s.tapped >= 0) s.tapped += dt;
      if (pressed) {
        const left = s.dur - s.t;
        if (s.tapped >= 0 || left > earlyWindow(s)) s.fumbled = true;
        else s.tapped = 0;
      }
      const q = Math.min(1, s.t / s.dur);
      s.x = s.x0 + s.dx * s.len * q;
      s.z = s.z0 + s.dz * s.len * q;
      s.y = s.y0 * (1 - q) + Math.sin(q * Math.PI) * s.peak;
      s.dist = Math.hypot(s.x - s.ox, s.z - s.oz);
      if (q < 1) return null;
      s.y = 0;
      if (s.fumbled) return land(s, "miss");
      if (s.tapped >= 0) return land(s, s.tapped <= SKIP.perfect ? "perfect" : "good");
      s.skim = SKIP.late;
      return null;
    }
    case "sink":
      s.y = -Math.min(0.5, s.t * 1.4);
      if (s.t >= 0.7) {
        s.phase = "result";
        s.t = 0;
        return { type: "done" };
      }
      return null;
    case "result":
      return null;
  }
}

/** A line for the result card. */
export function skipLine(skips: number): string {
  if (skips <= 0) return "Straight down. The lake says thanks for the rock.";
  if (skips <= 2) return "A couple of hops. The stone had other plans.";
  if (skips <= 5) return "Respectable. A fish looked up.";
  if (skips <= 9) return "Now that is a skip. Somewhere, Gojo nods once.";
  if (skips <= 14) return "It is still going in spirit. Amelia is taking notes.";
  return "The far shore would like a word.";
}
