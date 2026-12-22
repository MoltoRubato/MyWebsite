import { describe, expect, it } from "vitest";
import { CONTENT } from "./content";
import { BUSES, MUSIC_MIX, ROUTES, routeOf, trackGain } from "./sfx-mix";

// every shipped sample, by name (the glob only lists the files; nothing is loaded)
const SAMPLES = Object.keys(import.meta.glob("../public/assets/sfx/*.ogg", { query: "?url" })).map((p) => p.replace(/^.*\/|\.ogg$/g, ""));
const BED = /^(world-step|yard-(wade|swim|paddle|scuff|crackle))/;

describe("sfx mix routing", () => {
  it("puts every footstep and the other repeated movement sounds on the bed", () => {
    const bed = SAMPLES.filter((n) => BED.test(n));
    expect(bed.length).toBeGreaterThanOrEqual(20);
    for (const n of bed) expect(routeOf(n).bus, n).toBe("bed");
  });

  it("sends the other world and island sounds through the world bus", () => {
    for (const n of SAMPLES.filter((n) => /^(world|yard)-/.test(n) && !BED.test(n))) expect(routeOf(n).bus, n).toBe("world");
  });

  it("leaves game and UI sounds on the direct path", () => {
    for (const n of SAMPLES.filter((n) => /^(chess|poker|pool|gym|ui|music)-/.test(n))) expect(routeOf(n).bus, n).toBe("direct");
    expect(routeOf("chess-pick")).toEqual({ bus: "direct", gain: 1, lowpass: null });
  });

  it("matches the most specific prefix first", () => {
    expect(routeOf("world-step-dock-1").gain).not.toBe(routeOf("world-step-1").gain);
    expect(routeOf("yard-bell-1").gain).toBeLessThan(routeOf("yard-bell-0").gain);
  });

  it("never lets a later route be shadowed by an earlier, shorter prefix", () => {
    ROUTES.forEach(([prefix], i) => {
      for (const [earlier] of ROUTES.slice(0, i)) expect(prefix.startsWith(earlier), `${earlier} hides ${prefix}`).toBe(false);
    });
  });

  it("keeps gains and filters in a sane range", () => {
    for (const [prefix, , gain = 1, lowpass] of ROUTES) {
      expect(gain, prefix).toBeGreaterThan(0);
      // more than 2x only to bring a heavily low-passed sound back to its level
      expect(gain, prefix).toBeLessThanOrEqual(lowpass !== undefined && lowpass <= 3000 ? 4 : 2);
      if (lowpass !== undefined) expect(lowpass, prefix).toBeGreaterThanOrEqual(2000);
    }
    expect(BUSES.bed.gain).toBeLessThan(1);
    expect(BUSES.bed.lowpass).toBeGreaterThanOrEqual(3000);
    expect(BUSES.bed.lowpass).toBeLessThanOrEqual(5000);
  });
});

describe("the jukebox", () => {
  it("plays every track equally loud", () => {
    for (const t of CONTENT.tracks) {
      const heard = t.lufs + 20 * Math.log10(trackGain(t.lufs));
      expect(Math.abs(heard - MUSIC_MIX.even), t.name).toBeLessThan(0.5); // (less than an ear can tell)
    }
  });
});
