/* The number of visits that the owner tells people: a visitor who enters the world counts once for each tab. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { countVisit } from "./count";

/** What the counter heard. */
let heard: unknown[];

const store = (kept = new Map<string, string>()): object => ({ getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });
const closed = { getItem: () => { throw new Error("blocked"); }, setItem: () => {} };

/** A new tab. The browser keeps `browser` from one tab to the next. */
function openTab(browser: object, hostname = "ryanhuang.work", tab = store()): void {
  vi.stubGlobal("location", { hostname });
  vi.stubGlobal("localStorage", browser);
  vi.stubGlobal("sessionStorage", tab);
}

beforeEach(() => {
  heard = [];
  vi.stubGlobal("fetch", async (url: string, init: { body: string }) => {
    if (url === "https://numbers.ryanhuang.work/site") heard.push(JSON.parse(init.body));
    throw new TypeError("offline");
  });
});
afterEach(() => void vi.unstubAllGlobals());

describe("the count of visits", () => {
  it("takes each tab once, however often the page is loaded again, and a browser as one person", () => {
    const browser = store();
    openTab(browser);
    countVisit();
    countVisit();
    openTab(browser);
    countVisit();
    expect(heard).toEqual([{ play: true, person: true }, { play: true, person: false }]);
  });

  it("never stops a visitor whose browser keeps nothing", () => {
    openTab(closed, "ryanhuang.work", closed);
    countVisit();
    expect(heard).toEqual([{ play: true, person: false }]);
  });

  it("leaves out a visit that is not on the live site", () => {
    openTab(store(), "localhost");
    countVisit();
    expect(heard).toEqual([]);
  });
});
