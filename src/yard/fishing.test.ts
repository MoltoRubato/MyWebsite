import { describe, expect, it } from "vitest";
import { FISH, SWEET, cast, pickFish, step, timeBand } from "./fishing";
import { rng } from "./layout";

describe("fishing", () => {
  it("maps the clock to day, dusk and night", () => {
    expect(timeBand(0.25)).toBe(0);
    expect(timeBand(0.5)).toBe(1);
    expect(timeBand(0.75)).toBe(2);
    expect(timeBand(0.02)).toBe(1);
  });

  it("never offers the Moon Eel by day", () => {
    const r = rng(1);
    for (let i = 0; i < 400; i++) expect(pickFish(0.25, r).key).not.toBe("fish_moon_eel");
  });

  it("can catch every fish at some hour", () => {
    const seen = new Set<string>();
    const r = rng(2);
    for (const tod of [0.25, 0.5, 0.75]) for (let i = 0; i < 1500; i++) seen.add(pickFish(tod, r).key);
    expect(seen.size).toBe(FISH.length);
  });

  it("goes cast -> wait -> bite, and a missed bite goes back to waiting", () => {
    const r = rng(3);
    const f = cast(28, 46, r);
    const cues: (string | null)[] = [];
    for (let i = 0; i < 60 * 12 && f.phase !== "bite"; i++) cues.push(step(f, 1 / 60, false, false, 0.3, r));
    expect(cues).toContain("plop");
    expect(f.phase).toBe("bite");
    let cue: string | null = null;
    for (let i = 0; i < 120 && cue !== "missed"; i++) cue = step(f, 1 / 60, false, false, 0.3, r);
    expect(cue).toBe("missed");
    expect(f.phase).toBe("wait");
  });

  /** Play a whole catch with a simple "ease off above the sweet zone" strategy. */
  function play(seed: number, strategy: (tension: number) => boolean): string {
    const r = rng(seed);
    const f = cast(28, 46, r);
    for (let i = 0; i < 60 * 90; i++) {
      const hold = f.phase === "reel" ? strategy(f.tension) : false;
      const cue = step(f, 1 / 60, hold, f.phase === "bite", 0.3, r);
      if (cue === "landed" || cue === "snap" || cue === "slipped") return cue;
    }
    return "timeout";
  }

  it("lands the fish when you keep the line in the sweet zone", () => {
    let landed = 0;
    for (let s = 10; s < 40; s++) if (play(s, (t) => t < (SWEET.lo + SWEET.hi) / 2 + 0.1) === "landed") landed++;
    expect(landed).toBeGreaterThanOrEqual(27);
  });

  it("snaps the line if you just hold the button", () => {
    let snapped = 0;
    for (let s = 10; s < 40; s++) if (play(s, () => true) === "snap") snapped++;
    expect(snapped).toBeGreaterThanOrEqual(20);
  });

  it("loses the fish if you never reel", () => {
    expect(play(5, () => false)).toBe("slipped");
  });
});
