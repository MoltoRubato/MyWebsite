/* Progress module — storage semantics, migration, achievements.
   The vitest env is node: localStorage is stubbed with a Map shim and the
   module re-imported fresh per test (it holds module-level state). */
import { describe, it, expect, beforeEach, vi } from "vitest";

type ProgressModule = typeof import("./progress");

function stubStorage(seed: Record<string, string> = {}): Map<string, string> {
  const map = new Map<string, string>(Object.entries(seed));
  const shim = {
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
  };
  vi.stubGlobal("localStorage", shim);
  return map;
}

async function freshImport(): Promise<ProgressModule> {
  vi.resetModules();
  return import("./progress");
}

describe("progress", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it("record() uses max semantics for best-score keys", async () => {
    stubStorage();
    const P = await freshImport();
    P.record("gymBest", 300);
    P.record("gymBest", 120);
    expect(P.num("gymBest")).toBe(300);
    P.record("gymBest", 450);
    expect(P.num("gymBest")).toBe(450);
  });

  it("record() overwrites for plain keys and inc() accumulates", async () => {
    stubStorage();
    const P = await freshImport();
    P.record("tracksPlayed", 5);
    P.record("tracksPlayed", 2);
    expect(P.num("tracksPlayed")).toBe(2);
    P.inc("petsGiven");
    P.inc("petsGiven", 3);
    expect(P.num("petsGiven")).toBe(4);
  });

  it("flag() is idempotent and persists", async () => {
    const map = stubStorage();
    const P = await freshImport();
    P.flag("pressedButton");
    P.flag("pressedButton");
    expect(P.hasFlag("pressedButton")).toBe(true);
    const saved = JSON.parse(map.get("rw_progress_v1")!);
    expect(saved.flags.pressedButton).toBe(true);
  });

  it("migrates legacy gymBest2", async () => {
    stubStorage({ gymBest2: "777" });
    const P = await freshImport();
    expect(P.num("gymBest")).toBe(777);
    // existing progress beats migration on next load
    P.record("gymBest", 900);
    const P2 = await freshImport();
    expect(P2.num("gymBest")).toBe(900);
  });

  it("achievements fire exactly once, via subscribe", async () => {
    stubStorage();
    const P = await freshImport();
    const seen: string[] = [];
    P.subscribe((e) => {
      if (e.type === "achievement") seen.push(e.def.id);
    });
    P.inc("chessWins");
    P.inc("chessWins");
    expect(seen).toEqual(["drod-slayer"]);
    expect(P.achievements().find((a) => a.def.id === "drod-slayer")!.unlocked).toBe(true);
  });

  it("is silent for achievements already earned at boot", async () => {
    stubStorage({ gymBest2: "999" }); // combo-machine condition pre-met
    const P = await freshImport();
    const seen: string[] = [];
    P.subscribe((e) => {
      if (e.type === "achievement") seen.push(e.def.id);
    });
    expect(P.achievements().find((a) => a.def.id === "combo-machine")!.unlocked).toBe(true);
    expect(seen).toEqual([]); // unlocked silently during module init
  });

  it("counts prefixed flags for resident-dj", async () => {
    stubStorage();
    const P = await freshImport();
    for (const t of ["Coffee", "Cozy", "Chill", "Rainy", "Cabin"]) P.flag(`track_${t}`);
    expect(P.flagCount("track_")).toBe(5);
    expect(P.achievements().find((a) => a.def.id === "resident-dj")!.unlocked).toBe(true);
  });

  it("unsubscribe stops events", async () => {
    stubStorage();
    const P = await freshImport();
    let n = 0;
    const off = P.subscribe(() => n++);
    P.inc("poolWins");
    const before = n;
    off();
    P.inc("poolWins");
    expect(n).toBe(before);
  });

  it("survives a missing localStorage (node env default)", async () => {
    // no stub at all — module must still import and work in-memory
    const P = await freshImport();
    P.inc("chessDraws");
    expect(P.num("chessDraws")).toBe(1);
  });
});

// The journal (Trophies window, Journal tab) reads P.finds(). Version 1 saves
// had only the flags; nobody may lose a find when they come back.
describe("progress journal", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  const v1 = (flags: string[], nums: Record<string, number> = {}): string =>
    JSON.stringify({ v: 1, nums, flags: Object.fromEntries(flags.map((f) => [f, true])), ach: { "fresh-air": 123 } });

  it("rebuilds bottles, wisps and fish from a version 1 save", async () => {
    stubStorage({ rw_progress_v1: v1(["yardVisited", "bottle_3", "bottle_0", "wisp_11", "wisp_2", "fish_fish_red", "fish_fish_grey", "fishedAtNight"], { fishCaught: 5, fishBestGrams: 3000, skipBest: 4 }) });
    const P = await freshImport();
    const f = P.finds();
    expect(f.bottles).toEqual([0, 3]);
    expect(f.wisps).toEqual([2, 11]);
    expect(Object.keys(f.fish).sort()).toEqual(["fish_grey", "fish_red"]);
    // 3 kg is past a minnow, so the overall best belongs to the snapper
    expect(f.fish.fish_red).toEqual({ n: 1, best: 3000 });
    expect(f.fish.fish_grey).toEqual({ n: 1, best: 0 });
    // nothing else moves
    expect(P.num("fishCaught")).toBe(5);
    expect(P.num("skipBest")).toBe(4);
    expect(P.hasFlag("fishedAtNight")).toBe(true);
    expect(P.get().ach["fresh-air"]).toBe(123);
    expect(P.get().v).toBe(2);
  });

  it("gives the whole fish tally to the only kind caught", async () => {
    stubStorage({ rw_progress_v1: v1(["fish_fish_pink"], { fishCaught: 7, fishBestGrams: 900, mallowsGolden: 2 }) });
    const P = await freshImport();
    expect(P.finds().fish).toEqual({ fish_pink: { n: 7, best: 900 } });
    // a golden marshmallow is the best roast a version 1 save can vouch for
    expect(P.num("roastBest")).toBe(P.ROAST_ORDER.indexOf("golden") + 1);
  });

  it("leaves the best unknown when more than one kind could have it", async () => {
    stubStorage({ rw_progress_v1: v1(["fish_fish_red", "fish_fish_grey_long"], { fishCaught: 2, fishBestGrams: 3000 }) });
    const P = await freshImport();
    expect(P.finds().fish.fish_red.best).toBe(0);
    expect(P.finds().fish.fish_grey_long.best).toBe(0);
  });

  it("records new finds in order and saves them", async () => {
    const map = stubStorage({ rw_progress_v1: v1(["bottle_5"]) });
    const P = await freshImport();
    P.findBottle(2);
    P.findBottle(2);
    P.findWisp(7);
    P.catchFish("fish_blue", 300);
    P.catchFish("fish_blue", 650);
    P.catchFish("fish_blue", 410);
    P.recordRoast("perfect");
    P.recordRoast("burnt");
    expect(P.finds().bottles).toEqual([5, 2]);
    expect(P.finds().wisps).toEqual([7]);
    expect(P.finds().fish.fish_blue).toEqual({ n: 3, best: 650 });
    expect(P.hasFlag("bottle_2") && P.hasFlag("wisp_7") && P.hasFlag("fish_fish_blue")).toBe(true);
    expect(P.num("fishCaught")).toBe(3);
    expect(P.num("fishBestGrams")).toBe(650);
    expect(P.num("roastBest")).toBe(P.ROAST_ORDER.length);
    const saved = JSON.parse(map.get("rw_progress_v1")!);
    expect(saved.v).toBe(2);
    expect(saved.finds.bottles).toEqual([5, 2]);
    // and it all comes back on the next visit, untouched
    const P2 = await freshImport();
    expect(P2.finds()).toEqual(P.finds());
  });

  it("puts back a find that was flagged without its journal entry", async () => {
    stubStorage({ rw_progress_v1: JSON.stringify({ v: 2, nums: {}, flags: { bottle_1: true, wisp_0: true }, ach: {}, finds: { bottles: [4], wisps: [], fish: { fish_grey: { n: 2, best: 90 } } } }) });
    const P = await freshImport();
    expect(P.finds().bottles).toEqual([4, 1]);
    expect(P.finds().wisps).toEqual([0]);
    expect(P.finds().fish.fish_grey).toEqual({ n: 2, best: 90 });
  });

  it("starts clean from a broken save", async () => {
    stubStorage({ rw_progress_v1: '{"v":2,"nums":{},"flags":{},"ach":{},"finds":{"bottles":"x","wisps":[1,-2,"3",1],"fish":{"a":5}}}' });
    const P = await freshImport();
    expect(P.finds()).toEqual({ bottles: [], wisps: [1], fish: {} });
    stubStorage({ rw_progress_v1: "not json" });
    const P2 = await freshImport();
    expect(P2.finds()).toEqual({ bottles: [], wisps: [], fish: {} });
  });
});
