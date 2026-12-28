/* What the numbers must hold for a talk with a recruiter: every use counts once, strangers' requests
   never count, and a number too small to show stays private. */
import { describe, expect, it } from "vitest";
import worker, { type Env, type Sum, Tally } from "./worker";

const GOLPH = "https://golph.ryanhuang.work";
const SITE = "https://ryanhuang.work";
/** Where the game sites keep the files of a game. */
const CRAZYGAMES = "https://golph.game-files.crazygames.com";
const Y8 = "https://item-cdn.y8.com";
const ITCH = "https://html-classic.itch.zone";
const KEY = "owner-key";

/** The Worker with its store in memory. `showFrom` is the smallest number that the public gets to see. */
function open({ showFrom = 1000, flooded = false } = {}) {
  const kept = new Map<string, Sum>();
  const tally = new Tally({
    storage: {
      get: async (id) => kept.get(id),
      put: async (id, sum) => void kept.set(id, sum),
      list: async () => new Map(kept),
    },
  });
  const env: Env = {
    SHOW_FROM: showFrom,
    OWNER_KEY: KEY,
    LIMIT: { limit: async () => ({ success: !flooded }) },
    TALLY: { idFromName: (name) => name, get: () => ({ fetch: (url, init) => tally.fetch(new Request(url, init)) }) },
  };
  const ask = (path: string, init?: RequestInit): Promise<Response> => worker.fetch(new Request(`https://numbers.ryanhuang.work${path}`, init), env);
  return {
    kept,
    ask,
    use: (path: string, told: object, headers: Record<string, string> = { Origin: GOLPH }) => ask(path, { method: "POST", headers, body: JSON.stringify(told) }),
    totals: async () => (await ask("/totals")).json(),
    page: async () => (await (await ask("/", { headers: { Cookie: `owner=${KEY}` } })).text()).replace(/<style>.*?<\/style>|<[^>]+>/gs, " ").replace(/\s+/g, " "),
  };
}

describe("a use of a project", () => {
  it("counts once for its project, and a browser that plays for the first time counts as a person", async () => {
    const { kept, use } = open();
    await use("/golph", { play: true, person: true });
    await use("/golph", { play: true, person: false });
    await use("/golph", { play: false, person: true });
    await use("/lyriks", { play: true, person: true }, { Origin: "https://lyriks.ryanhuang.work" });
    expect(Object.fromEntries(kept)).toEqual({ golph: { plays: 2, people: 2 }, lyriks: { plays: 1, people: 1 } });
  });

  it.each([["golph", CRAZYGAMES], ["golph", Y8], ["golph", ITCH], ["powwow", ITCH]])("counts for %s on %s too, which hears that it counted", async (game, site) => {
    const { kept, use } = open();
    const answer = await use(`/${game}`, { play: true, person: true }, { Origin: site });
    expect(answer.status).toBe(204);
    expect(answer.headers.get("Access-Control-Allow-Origin")).toBe(site);
    expect(Object.fromEntries(kept)).toEqual({ [game]: { plays: 1, people: 1 } });
  });

  it.each([["powwow", CRAZYGAMES], ["lyriks", ITCH], ["golph", "https://crazygames.com.example.com"], ["golph", "https://notcrazygames.com"], ["powwow", "https://itch.zone.example.com"]])("does not count for %s on %s", async (project, site) => {
    const { kept, use } = open();
    expect((await use(`/${project}`, { play: true }, { Origin: site })).status).toBe(403);
    expect(kept.size).toBe(0);
  });

  it("does not count for another site, a flood from one address, an unknown project or a message without a use", async () => {
    const { kept, use } = open();
    expect((await use("/golph", { play: true }, { Origin: "https://example.com" })).status).toBe(403);
    expect((await use("/golph", { play: true }, {})).status).toBe(403);
    expect((await use("/chess", { play: true })).status).toBe(404);
    expect((await use("/golph", { play: 500 })).status).toBe(400);
    const flood = open({ flooded: true });
    expect((await flood.use("/golph", { play: true })).status).toBe(429);
    expect(kept.size + flood.kept.size).toBe(0);
  });
});

describe("the public totals", () => {
  it("leave a project out until it reached the number to show", async () => {
    const { use, totals } = open({ showFrom: 2 });
    await use("/golph", { play: true, person: true });
    expect(await totals()).not.toHaveProperty("golph");
    await use("/golph", { play: true });
    expect(await totals()).toHaveProperty("golph", 2);
  });

  it("hold the visits from before this counter, too", async () => {
    const { use, totals } = open({ showFrom: 371 });
    expect(await totals()).toEqual({});
    await use("/site", { play: true, person: true }, { Origin: SITE });
    expect(await totals()).toEqual({ site: 371 });
  });
});

describe("the owner's page", () => {
  it("is not there for anybody without the key", async () => {
    const { ask } = open();
    for (const [path, headers] of [["/", {}], ["/?key=wrong", {}], ["/", { Cookie: "owner=wrong" }]] as [string, Record<string, string>][])
      expect((await ask(path, { headers })).status, path).toBe(404);
  });

  it("opens with the key, and from then on without it in that browser", async () => {
    const { ask } = open();
    const opened = await ask(`/?key=${KEY}`);
    expect(opened.headers.get("Location")).toBe("/");
    const [cookie] = opened.headers.get("Set-Cookie")!.split(";");
    expect((await ask("/", { headers: { Cookie: cookie } })).status).toBe(200);
  });

  it("shows the plays and the people, however few", async () => {
    const { use, page } = open();
    await use("/golph", { play: true, person: true });
    await use("/golph", { play: true });
    expect(await page()).toContain("Golph 2 plays by 1 person");
  });

  it("says which visits are from before this counter, because nobody counted their people", async () => {
    const { use, page } = open();
    await use("/site", { play: true, person: true }, { Origin: SITE });
    expect(await page()).toContain("ryanhuang.work 371 visits since 30 June 1 person since 27 December");
  });
});
