/* What the console of the projects window must do: change project by cartridge and by key, let the last pick win,
   run a real site in its screen only when asked to, and leave nothing running behind it. */
import { describe, expect, it } from "vitest";
import { CONTENT as C } from "./content";
import { COLS, liveHTML, nextPicture, projectsHTML, step, turnTo, type ConsoleEvent, type ConsoleState, type Picture } from "./projects";

const items = C.projects.items;
const at = (id: string): number => items.findIndex((it) => it.id === id);
const run = (s: ConsoleState, ...events: ConsoleEvent[]): ConsoleState => events.reduce((now, e) => step(now, e, items), s);
const key = (k: string): ConsoleEvent => ({ type: "key", key: k });
const menu = (id: string): ConsoleState => ({ at: at(id), live: "off" });
const PLAY: ConsoleEvent = { type: "play", small: false };

describe("the row of cartridges", () => {
  const html = projectsHTML(items);

  it("is a tab list: every cartridge a real button that names its project and the panel it shows", () => {
    expect(html).toMatch(/role="tablist" aria-label="Projects"/);
    const tabs = [...html.matchAll(/<button[^>]*role="tab"[^>]*id="([^"]+)"[^>]*aria-controls="([^"]+)"[^>]*>(.*?)<\/button>/gs)];
    expect(tabs.map((t) => t[3].replace(/<[^>]+>/g, "").trim())).toEqual(items.map((it) => it.h));
    for (const [, tab, panel] of tabs) expect(html).toContain(`role="tabpanel" id="${panel}" aria-labelledby="${tab}"`);
  });

  it("goes to the next and the previous project with the arrow keys, and round at the ends", () => {
    expect(run(menu("golph"), key("ArrowRight")).at).toBe(at("powwow"));
    expect(run(menu("powwow"), key("ArrowLeft")).at).toBe(at("golph"));
    expect(run(menu("site"), key("ArrowRight")).at).toBe(at("golph"));
    expect(run(menu("golph"), key("ArrowLeft")).at).toBe(at("site"));
  });

  it("goes to the first and the last project with Home and End, and leaves every other key alone", () => {
    expect(run(menu("lyriks"), key("Home")).at).toBe(at("golph"));
    expect(run(menu("golph"), key("End")).at).toBe(at("site"));
    const s = menu("powwow");
    for (const k of ["ArrowUp", "ArrowDown", "Enter", " ", "Tab", "a"]) expect(step(s, key(k), items)).toBe(s);
  });
});

describe("the picture on the screen", () => {
  /** Every frame of the change until the picture rests. */
  function play(p: Picture): Picture[] {
    const seen: Picture[] = [];
    for (let n = 0; n < 50 && (p.level || p.on !== p.to); n++) seen.push((p = nextPicture(p)));
    return seen;
  }

  it("loses its detail in steps, changes at the coarsest and sharpens again", () => {
    const frames = play(turnTo({ on: 0, to: 0, level: 0 }, 1, false));
    const change = frames.findIndex((p) => p.on === 1);
    expect(frames[change].level).toBe(COLS.length);
    expect(frames.slice(0, change).map((p) => p.level)).toEqual([1, 2, 3, 4]);
    expect(frames.slice(change).map((p) => p.level)).toEqual([4, 3, 2, 1, 0]);
  });

  it("ends on the last pick, however early or late in a change it comes", () => {
    const total = play(turnTo({ on: 0, to: 0, level: 0 }, 1, false)).length;
    for (let when = 0; when <= total; when++) {
      let p = turnTo({ on: 0, to: 0, level: 0 }, 1, false);
      for (let n = 0; n < when; n++) p = nextPicture(p);
      expect(play(turnTo(p, 2, false)).pop(), `after ${when} steps`).toEqual({ on: 2, to: 2, level: 0 });
    }
  });

  it("changes at once, with no steps, for a visitor who asks for less motion", () => {
    expect(turnTo({ on: 0, to: 0, level: 0 }, 3, true)).toEqual({ on: 3, to: 3, level: 0 });
  });
});

describe("the real site in the screen", () => {
  it("is not there until the visitor asks for it", () => {
    expect(projectsHTML(items)).not.toContain("<iframe");
    for (const it of items) expect(liveHTML(menu(it.id), items)).toBe("");
  });

  it("starts with the main button, says that it loads, and may use what the games need", () => {
    for (const id of ["golph", "powwow", "lyriks"]) {
      const s = run(menu(id), PLAY);
      expect(s.live).toBe("loading");
      const html = liveHTML(s, items);
      expect(html).toContain(`<iframe src="${items[at(id)].link}" title="${items[at(id)].h}"`);
      expect(html).toMatch(/role="status"[^]*Loading/);
      for (const need of ["camera", "microphone", "accelerometer", "gyroscope", "fullscreen", "autoplay", "gamepad"]) expect(html).toContain(need);
      expect(run(s, { type: "loaded" }).live).toBe("on");
    }
  });

  it("is gone after Back, after another cartridge and after the window closes", () => {
    const on = run(menu("powwow"), PLAY, { type: "loaded" });
    for (const e of [{ type: "back" }, { type: "pick", at: at("golph") }, { type: "close" }] as ConsoleEvent[]) {
      expect(liveHTML(step(on, e, items), items), e.type).toBe("");
      expect(liveHTML(run(menu("powwow"), PLAY, e), items), `${e.type} while it loads`).toBe("");
    }
  });

  it("does not come back when a site that was left finishes loading", () => {
    expect(run(menu("golph"), PLAY, { type: "back" }, { type: "loaded" }).live).toBe("off");
  });

  it("keeps the arrow keys for the game", () => {
    for (const s of [run(menu("golph"), PLAY), run(menu("golph"), PLAY, { type: "loaded" })])
      for (const k of ["ArrowRight", "ArrowLeft", "Home", "End"]) expect(step(s, key(k), items)).toBe(s);
  });

  it("never runs inside a phone's screen, and never runs this site inside itself", () => {
    expect(run(menu("golph"), { type: "play", small: true }).live).toBe("off");
    expect(run(menu("site"), PLAY).live).toBe("off");
  });
});
