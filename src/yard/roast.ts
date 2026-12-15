/* ============================================================
   YARD / ROAST — marshmallows at the campfire. Hold to keep the
   marshmallow in the flame, let go to lift it clear. The fire
   flares now and then (it warns you first): ride those out with
   the stick lifted or the sugar catches. Let go for good when it
   looks right and it is judged. Pure state machine.
   ============================================================ */

export type RoastGrade = "raw" | "light" | "toasty" | "golden" | "perfect" | "dark" | "burnt";

export interface Roast {
  phase: "roast" | "result";
  /** Seconds in the current phase. */
  t: number;
  /** How done it is: 0 white .. 0.73 golden .. 0.93 catches fire. */
  heat: number;
  /** 0 lifted clear .. 1 right in the flame (eased toward the button). */
  dip: number;
  /** Seconds the stick has been held clear. */
  out: number;
  /** Seconds of flare left; while > 0 the fire burns much hotter. */
  flare: number;
  /** Seconds until the next flare starts; the warning shows for the last WARN of it. */
  flareIn: number;
  /** On fire. */
  burning: boolean;
  grade: RoastGrade | null;
}

export type RoastCue = "warn" | "flare" | "sizzle" | "ignite" | "done" | null;

export const ROAST = {
  /** Doneness gained per second in the flame; multiplied during a flare. */
  rate: 0.118,
  flareBoost: 3.4,
  /** Carry-over cooking while lifted clear. */
  coast: 0.01,
  flareTime: 0.75,
  warn: 0.55,
  /** Let go for this long and it is judged. */
  judge: 0.9,
  /** Bands of doneness. */
  light: 0.3,
  toasty: 0.56,
  golden: 0.66,
  goldenEnd: 0.8,
  burn: 0.93,
  /** Dead centre of golden, and how close counts as perfect. */
  centre: 0.73,
  perfect: 0.028,
};

export function startRoast(rand: () => number): Roast {
  return { phase: "roast", t: 0, heat: 0, dip: 0, out: 0, flare: 0, flareIn: 2.2 + rand() * 1.6, burning: false, grade: null };
}

export function gradeFor(heat: number): RoastGrade {
  if (heat >= ROAST.burn) return "burnt";
  if (heat >= ROAST.goldenEnd) return "dark";
  if (heat >= ROAST.golden) return Math.abs(heat - ROAST.centre) <= ROAST.perfect ? "perfect" : "golden";
  if (heat >= ROAST.toasty) return "toasty";
  if (heat >= ROAST.light) return "light";
  return "raw";
}

/** 0 before the warning, ramping to 1 through the warning, 1 during the flare. */
export function flareLevel(r: Roast): number {
  if (r.flare > 0) return 1;
  if (r.flareIn < ROAST.warn) return 1 - r.flareIn / ROAST.warn;
  return 0;
}

export function stepRoast(r: Roast, dt: number, hold: boolean, rand: () => number): RoastCue {
  r.t += dt;
  if (r.phase === "result") return null;
  if (r.burning) {
    // it goes up in a second and is judged as charcoal
    if (r.t >= 1.15) {
      r.phase = "result";
      r.t = 0;
      r.grade = "burnt";
      return "done";
    }
    return null;
  }
  let cue: RoastCue = null;
  r.dip += ((hold ? 1 : 0) - r.dip) * (1 - Math.exp(-11 * dt));

  // the fire: quiet, a warning swell, then a flare
  if (r.flare > 0) {
    r.flare -= dt;
    if (r.flare <= 0) r.flareIn = 1.9 + rand() * 2.3;
  } else {
    const before = r.flareIn;
    r.flareIn -= dt;
    if (before >= ROAST.warn && r.flareIn < ROAST.warn) cue = "warn";
    if (r.flareIn <= 0) {
      r.flare = ROAST.flareTime;
      cue = "flare";
    }
  }

  const before = r.heat;
  // (it only goes on cooking out of the flame once it has been in it)
  r.heat += (ROAST.rate * (r.flare > 0 ? ROAST.flareBoost : 1) * r.dip + (r.heat > 0.04 ? ROAST.coast * (1 - r.dip) : 0)) * dt;
  if (before < ROAST.toasty && r.heat >= ROAST.toasty) cue = cue ?? "sizzle";
  if (r.heat >= ROAST.burn) {
    r.heat = ROAST.burn;
    r.burning = true;
    r.t = 0;
    return "ignite";
  }

  // letting go for good ends it, once it has seen any fire at all; waiting out a
  // flare with the stick lifted does not count as letting go
  if (hold) r.out = 0;
  else if (r.flare <= 0 && r.flareIn >= ROAST.warn) r.out += dt;
  if (r.out >= ROAST.judge && r.heat > 0.04) {
    r.phase = "result";
    r.t = 0;
    r.grade = gradeFor(r.heat);
    return "done";
  }
  return cue;
}

export const GRADES: Record<RoastGrade, { name: string; stars: 0 | 1 | 2 | 3; line: string }> = {
  raw: { name: "Barely warm", stars: 0, line: "Technically it has met a fire. Briefly. From a distance." },
  light: { name: "Lightly toasted", stars: 1, line: "Pale, polite, a little shy. It will do." },
  toasty: { name: "Toasty", stars: 2, line: "A good honest marshmallow. Nearly there." },
  golden: { name: "Golden brown", stars: 3, line: "Crisp outside, molten inside. Bob would nap on this." },
  perfect: { name: "Perfect gold", stars: 3, line: "Dead centre. The fire is a little proud of you." },
  dark: { name: "Well done", stars: 2, line: "Dark and smoky. Some people ask for it this way. Some." },
  burnt: { name: "Charcoal", stars: 0, line: "It was a marshmallow. It is a small comet now." },
};
