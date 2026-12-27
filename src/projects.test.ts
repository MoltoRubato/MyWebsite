/* What the console of the projects window must do: change project by cartridge and by key, let the last pick win,
   run a real site in its screen only when asked to, and leave nothing running behind it. */
import { describe, expect, it } from "vitest";
import { CONTENT as C } from "./content";
import { clipRuns, COLS, flight, liveHTML, nextPicture, projectsHTML, type Rect, SMALL, startHTML, step, turnTo, type ConsoleEvent, type ConsoleState, type Picture } from "./projects";

const fs = (await import(/* @vite-ignore */ String("node:fs"))) as { readFileSync(p: URL, enc: "utf8"): string };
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

  it("loses its detail bit by bit, changes at the coarsest and sharpens again", () => {
    const frames = play(turnTo({ on: 0, to: 0, level: 0 }, 1, false));
    const change = frames.findIndex((p) => p.on === 1);
    const pixels = (p: Picture): number => (p.level ? COLS[p.level - 1] : Infinity);
    expect(pixels(frames[change])).toBe(Math.min(...COLS));
    for (let n = 1; n < frames.length; n++) {
      if (n < change) expect(pixels(frames[n])).toBeLessThan(pixels(frames[n - 1]));
      if (n > change) expect(pixels(frames[n])).toBeGreaterThan(pixels(frames[n - 1]));
    }
    expect(frames.pop()!.level).toBe(0);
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

describe("the clip on the screen", () => {
  const seen = { live: "off" as const, turning: false, tabHidden: false, lessMotion: false, lessData: false };

  it("runs for as long as its project is on the screen", () => {
    expect(clipRuns(seen)).toBe(true);
  });

  it("rests while nobody can see it: in a hidden tab, behind the real site, while the picture changes", () => {
    expect(clipRuns({ ...seen, tabHidden: true })).toBe(false);
    expect(clipRuns({ ...seen, live: "loading" })).toBe(false);
    expect(clipRuns({ ...seen, live: "on" })).toBe(false);
    expect(clipRuns({ ...seen, turning: true })).toBe(false);
  });

  it("stays a still picture for a visitor who asks for less motion or less data", () => {
    expect(clipRuns({ ...seen, lessMotion: true })).toBe(false);
    expect(clipRuns({ ...seen, lessData: true })).toBe(false);
  });

  it("has no button of its own", () => {
    expect(projectsHTML(items)).not.toMatch(/(pause|play|stop) the clip/i);
  });
});

describe("how often a project was used", () => {
  it("stands beside its words once there is a number to show, and is not there before", () => {
    const html = projectsHTML(items, { golph: 1240 });
    expect(html.replace(/<[^>]+>/g, "")).toContain("1,240 plays");
    expect(html.match(/pj-count/g)).toHaveLength(1);
    expect(projectsHTML(items)).not.toContain("pj-count");
  });
});

describe("the screen as a button", () => {
  const screens = items.map(startHTML);

  it("starts each project, and says so with the words of its main button", () => {
    for (const s of screens) expect(projectsHTML(items)).toContain(s);
    items.forEach((it, i) => {
      const [button] = screens[i].match(/<button.*?<\/button>/s)!;
      expect(button).toContain(it.link ? "data-play" : "data-explore");
      expect(button).toContain(it.cta);
    });
  });

  it("comes right after the cartridges for the Tab key, before the words", () => {
    const html = projectsHTML(items);
    expect(html.lastIndexOf('role="tab"')).toBeLessThan(html.indexOf(screens[0]));
    expect(html.indexOf(screens[items.length - 1])).toBeLessThan(html.indexOf('role="tabpanel"'));
  });

  it("is a link to the site in a new tab, and shows that, where the window is too small to run it", () => {
    items.forEach((it, i) => {
      if (!it.link) return;
      const [link] = screens[i].match(/<a .*?<\/a>/s)!;
      expect(link).toContain(`href="${it.link}" target="_blank"`);
      expect(link).toContain(it.open!);
      expect(link).toContain("opens in a new tab");
    });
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

  it("can be left at any time: Back, its own page and Close are there while it loads", () => {
    for (const s of [run(menu("lyriks"), PLAY), run(menu("lyriks"), PLAY, { type: "loaded" })]) {
      const html = liveHTML(s, items);
      expect(html).toMatch(/<button[^>]*data-back[^>]*>[^]*?Back/);
      expect(html).toMatch(/<button[^>]*aria-label="Close"/);
      expect(html).toContain(`href="${items[at("lyriks")].link}" target="_blank"`);
    }
  });

  it("opens in a tab of its own where the window is too small for it, and shows that action once", () => {
    const css = fs.readFileSync(new URL("../css/ui.css", import.meta.url), "utf8").replace(/\r/g, "");
    expect(css).toContain(`@media ${SMALL}{\n  .pj-press[data-play],.pj-visit{display:none}`);
  });

  it("never runs inside a window too small for it, and never runs this site inside itself", () => {
    expect(run(menu("golph"), { type: "play", small: true }).live).toBe("off");
    expect(run(menu("site"), PLAY).live).toBe("off");
  });
});

describe("the way of the screen to the whole window and back", () => {
  const small: Rect = { x: 243, y: 207, w: 688, h: 430 };
  const full: Rect = { x: 20, y: 126, w: 1400, h: 748 };
  const tall: Rect = { x: 20, y: 126, w: 984, h: 820 };
  const nums = (t: string): number[] => (t.match(/-?[\d.]+(e-?\d+)?/g) ?? []).map(Number);

  it("starts and ends exactly on the two places, also from halfway", () => {
    const halfway: Rect = { x: 130, y: 160, w: 1000, h: 600 };
    for (const [from, to] of [[small, full], [full, small], [halfway, small], [halfway, full]]) {
      const { screen } = flight(from, to, full);
      for (const [t, r] of [[screen[0], from], [screen[screen.length - 1], to]] as [string, Rect][]) {
        const [x, y, sx, sy] = nums(t);
        [full.x + x, full.y + y, full.w * sx, full.h * sy].forEach((v, i) => expect(v).toBeCloseTo([r.x, r.y, r.w, r.h][i], 6));
      }
    }
  });

  it("ends at the true size of the site: nothing is scaled at the full place", () => {
    const { screen, shown } = flight(small, full, full);
    expect(nums(screen.pop()!)).toEqual([0, 0, 1, 1]);
    expect(nums(shown.pop()!)).toEqual([1, 1]);
  });

  it("never stretches what the screen shows, and never leaves a part of the screen empty", () => {
    for (const end of [full, tall]) {
      const { screen, shown } = flight(small, end, end);
      const picture = Math.max(end.w / 1.6, end.h); // the height of the picture at the full place
      screen.forEach((t, n) => {
        const [, , sx, sy] = nums(t), [kx, ky] = nums(shown[n]);
        expect(sx * kx).toBeCloseTo(sy * ky, 6);
        expect(1.6 * picture * sx * kx).toBeGreaterThanOrEqual(end.w * sx - 0.01);
        expect(picture * sy * ky).toBeGreaterThanOrEqual(end.h * sy - 0.01);
      });
    }
  });
});
