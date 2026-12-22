/* The sounds of the site's own controls and people: every press answers once, in the right voice, and never when
   the visitor has the sound off or has not pressed anything yet. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CONTENT } from "./content";
import { ROUTES } from "./sfx-mix";

const FILES = Object.keys(import.meta.glob("../public/assets/sfx/*.ogg", { query: "?url" })).map((p) => p.replace(/^.*\/|\.ogg$/g, ""));
const PETS = ["Mimi", "Batman"];
const PEOPLE = Object.keys(CONTENT.characters);
const TABS = ["about", "experience", "trophies", "contact"] as const;

let heard: string[] = [];
/** Every sound that was started, with its times on the audio clock (s). */
interface Started { name: string; at: number; end: number; from: number; rate: number; node: Fake }
let started: Started[] = [];
type Fake = Record<string, unknown> & { gain: { value: number }; to?: Fake };
const now = (): number => performance.now() / 1000;
/** What still sounds or is still to come, and is not turned down on its way out. */
const sounding = (): Started[] => started.filter((s) => {
  for (let n: Fake | undefined = s.node; n; n = n.to) if (n.gain?.value === 0) return false;
  return s.end > now();
});
type Listener = (e: { target?: unknown }) => void;

/** A page that notes the name of each sound as it starts, and passes a press on to its listeners as a browser does. */
function page(calm = false): { down: Record<string, Listener[]>; up: Record<string, Listener[]>; press(control?: object, does?: () => void): Promise<void> } {
  const down: Record<string, Listener[]> = {}, up: Record<string, Listener[]> = {};
  const param = (value: number): object => ({
    value, setValueAtTime(this: { value: number }, v: number) { if (v) this.value = v; }, linearRampToValueAtTime: () => {},
    setTargetAtTime(this: { value: number }, v: number) { this.value = v; },
  });
  const node = (): Fake => {
    const n = { gain: param(1), playbackRate: param(1), frequency: param(0), Q: param(0), pan: param(0), stop: () => {}, disconnect: () => {} } as unknown as Fake;
    n.connect = (to: Fake) => (n.to = to);
    return n;
  };
  class AudioContext {
    state = "running";
    get currentTime(): number { return now(); }
    destination = {};
    createGain = node;
    createBiquadFilter = node;
    createBufferSource = (): object => {
      const src = node();
      src.start = (at: number, from = 0) => {
        const { name } = src.buffer as { name: string }, s = { name, at, end: Infinity, from, rate: (src.playbackRate as { value: number }).value, node: src };
        src.stop = (end: number) => (s.end = end);
        heard.push(name);
        started.push(s);
      };
      return src;
    };
    decodeAudioData = async (file: unknown): Promise<unknown> => file;
  }
  vi.stubGlobal("window", { AudioContext, matchMedia: () => ({ matches: calm }), addEventListener: () => {} });
  vi.stubGlobal("navigator", { userActivation: { hasBeenActive: true } });
  vi.stubGlobal("MutationObserver", class { observe(): void {} });
  vi.stubGlobal("document", {
    body: {}, hidden: false, getElementById: element, createElement: element,
    addEventListener: (type: string, fn: Listener, o?: { capture?: boolean }) => ((o?.capture ? down : up)[type] ??= []).push(fn),
  });
  vi.stubGlobal("fetch", async (url: string) => ({ ok: true, arrayBuffer: async () => ({ name: url.replace(/^.*\/|\.ogg.*$/g, "") }) }));
  vi.stubGlobal("Image", class {});
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  return {
    down,
    up,
    async press(control, does) {
      const send = (type: string, on: typeof down): void => on[type]?.forEach((fn) => fn({ target: control }));
      send("pointerdown", down);
      send("click", down);
      does?.();
      send("click", up);
      await settle();
    },
  };
}
/** An element of the page: it takes what is set on it, and its click can be called. */
function element(): object {
  const own: Record<string, unknown> = {
    style: { setProperty: () => {} }, classList: { add: () => {}, remove: () => {}, toggle: () => {}, contains: () => true },
    addEventListener: (type: string, fn: Listener) => (own["on" + type] = fn), setAttribute: () => {}, appendChild: () => {}, querySelectorAll: () => [],
    getContext: () => ({ clearRect: () => {}, drawImage: () => {} }), closest: () => null,
  };
  own.parentElement = own;
  return own;
}
const settle = (): Promise<void> => new Promise((done) => setTimeout(done, 5));
/** A control of the kit: `is` says which selectors it answers to, `optsOut` that it (or what holds it) has data-sfx="none". */
function control(is = "button", optsOut = false): object {
  const el = {
    matches: (sel: string) => sel.split(",").includes(is),
    closest: (sel: string): object | null => (sel.includes("data-sfx") ? (optsOut ? el : null) : sel.includes("button") ? el : null),
  };
  return el;
}

beforeEach(() => {
  vi.resetModules();
  vi.useRealTimers();
  heard = [];
  started = [];
});

describe("the sounds of this set", () => {
  const NEW = FILES.filter((n) => /^(ui-(tab|click|enter)|world-(go|pick)|voice)-?/.test(n));

  it("each have an entry of their own in the mix", () => {
    expect(NEW.length).toBeGreaterThan(40);
    for (const n of NEW) {
      const route = ROUTES.find(([prefix]) => n.startsWith(prefix));
      expect(route, n).toBeDefined();
      expect(["ui-", "world-"], n).not.toContain(route![0]);
    }
  });

  it("are silent while the sound is off, and before the first press", async () => {
    const { press } = page();
    const fx = await import("./fx"), voices = await import("./voices"), world = await import("./world-sfx"), sfx = await import("./sfx");
    fx.initUISounds();
    const ui = (): void => {
      fx.enterSound();
      fx.clickSound();
      TABS.forEach(fx.tabSound);
      fx.tabSound(null);
      [...PEOPLE, ...PETS].forEach((who) => voices.speak(who));
      PEOPLE.forEach((who) => voices.talk(who, "Sit, sit.", 0));
    };
    ui();
    await settle();
    expect(heard).toEqual([]);
    sfx.setMuted(true);
    await press(control());
    ui();
    world.goSound("floor");
    world.pickSound();
    Object.keys(world.TOUCH).forEach(world.touchSound);
    await settle();
    expect(heard).toEqual([]);
    sfx.setMuted(false);
    ui();
    await settle();
    expect(heard.length).toBeGreaterThan(TABS.length);
  });
});

describe("a press", () => {
  it("on a control with no sound of its own gets one soft click", async () => {
    const { press } = page();
    (await import("./fx")).initUISounds();
    await press(control());
    expect(heard).toHaveLength(1);
    expect(heard[0]).toMatch(/^ui-click-/);
  });

  it("on a control that makes its own sound gets no click on top", async () => {
    const { press } = page();
    const fx = await import("./fx");
    fx.initUISounds();
    await press(control(), () => fx.consoleSound("insert"));
    expect(heard).toEqual(["ui-console-cart-1"]);
    await press(control(".dlg-choice"), () => fx.tabSound("contact"));
    expect(heard.slice(1)).toEqual(["ui-tab-contact-open"]);
  });

  it("on an instrument is left to the instrument", async () => {
    const { press } = page();
    (await import("./fx")).initUISounds();
    await press(control("button", true));
    expect(heard).toEqual([]);
  });

  it("that decides something ticks", async () => {
    const { press } = page();
    (await import("./fx")).initUISounds();
    await press(control(".dlg-choice"));
    expect(heard).toEqual(["ui-tick"]);
  });

  it("among many fast ones does not add to a noise", async () => {
    const { press } = page();
    (await import("./fx")).initUISounds();
    await press(control());
    for (let i = 0; i < 20; i++) void press(control());
    await settle();
    expect(heard.length).toBeLessThanOrEqual(2);
  });
});

describe("a tab", () => {
  it("sounds as it opens and as it closes, each with a sound of its own", async () => {
    const { press } = page();
    const fx = await import("./fx");
    fx.initUISounds();
    await press();
    for (const t of [...TABS, "projects"] as const) for (const now of [t, null]) {
      fx.tabSound(now);
      await settle();
    }
    expect(heard).toHaveLength((TABS.length + 1) * 2);
    expect(new Set(heard).size).toBe(heard.length);
    heard.forEach((n) => expect(FILES).toContain(n));
  });

  it("that takes the place of another makes one sound, its own", async () => {
    const { press } = page();
    const fx = await import("./fx");
    fx.initUISounds();
    await press();
    for (const t of ["about", "projects", "contact"] as const) {
      heard = [];
      fx.tabSound(t);
      await settle();
      expect(heard).toEqual([t === "projects" ? "ui-console-on" : `ui-tab-${t}-open`]);
    }
  });
});

const STYLES = ["a", "b"] as const;

describe("the talk of a person", () => {
  const LINES = Object.entries(CONTENT.characters).flatMap(([who, c]) => [...c.lines, ...(c.reactions ?? []).flatMap((r) => r.lines)].map((line) => ({ who, line })));
  /** The voices with nothing of the page in them. */
  const plan = async () => {
    page();
    const [{ babble }, { PEOPLE: people }, { SPOKEN }, { NOTES }, typing] = await Promise.all([import("./babble"), import("./voices"), import("./voice-a"), import("./voice-b"), import("./typing")]);
    return { say: (who: string, line: string) => babble(line, people[who], 0), people, styles: { a: SPOKEN, b: NOTES }, ...typing };
  };

  it("has a syllable only where a letter or a figure appears, and is silent over every comma and stop", async () => {
    const { say, lineUnits, unitTimes } = await plan();
    for (const { who, line } of LINES) {
      const units = lineUnits(line), times = unitTimes(units, 0), said = say(who, line);
      expect(said.length, line).toBeGreaterThan(1);
      for (const s of said) expect(units[times.findIndex((t) => Math.abs(t - s.at) < 1e-9)], line).toMatch(/[\p{L}\p{N}{]/u);
      // the voice is out before the first letter after a pause
      units.forEach((c, i) => {
        if (!/[,.!?\u2026\u2014]/.test(c) || times[i + 1] - times[i] < 0.1 ) return;
        const next = times[units.findIndex((u, k) => k > i && /[\p{L}\p{N}]/u.test(u))] ?? Infinity;
        expect(said.filter((s) => s.at < times[i] && s.at + s.dur > next), line).toEqual([]);
      });
    }
  });

  it("is one voice: no syllable starts before the last one is all but over", async () => {
    const { say } = await plan();
    for (const { who, line } of LINES) say(who, line).forEach((s, i, all) => i && expect(all[i - 1].at + all[i - 1].dur - s.at, line).toBeLessThan(0.03));
  });

  it("goes at the speed of talk", async () => {
    const { say } = await plan();
    for (const who of PEOPLE) {
      const gaps = CONTENT.characters[who].lines.flatMap((l) => say(who, l).map((s, i, all) => (i ? s.at - all[i - 1].at : 0)).filter((g) => g > 0 && g < 0.36));
      const rate = gaps.length / gaps.reduce((a, b) => a + b, 0);
      expect(rate, who).toBeGreaterThan(3);
      expect(rate, who).toBeLessThan(8);
    }
  });

  it("is the same for the same line, and not for another word", async () => {
    const { say, styles } = await plan();
    for (const style of STYLES) for (const who of PEOPLE) {
      const pieces = (line: string) => styles[style].pieces(who, say(who, line)).map(({ from, rate }) => `${from} ${rate}`);
      const line = CONTENT.characters[who].lines[0];
      expect(pieces(line)).toEqual(pieces(line));
      expect(pieces("No."), who + style).not.toEqual(pieces("Yes."));
    }
  });

  it("ends high on a question and low on a statement", async () => {
    const { say, styles } = await plan();
    for (const style of STYLES) for (const who of PEOPLE) {
      const end = (line: string) => styles[style].pieces(who, say(who, line)).slice(-1)[0], asked = end("Want the rundown?"), told = end("Want the rundown.");
      expect(asked.to, who + style).toBeGreaterThan(asked.rate);
      expect(told.to, who + style).toBeLessThan(told.rate);
      expect(asked.rate, who + style).toBeGreaterThan(told.rate * 1.1);
    }
  });

  it("ends a statement under the middle of its melody, whatever word it ends on", async () => {
    const { say, styles } = await plan();
    // these three speak with a single recording in style B, so its speed is their pitch
    for (const who of ["Dino", "Drod", "DJ"]) for (const line of CONTENT.characters[who].lines.filter((l) => l.endsWith("."))) {
      const speeds = styles.b.pieces(who, say(who, line)).map((p) => p.to), last = speeds[speeds.length - 1];
      expect(last, line).toBeLessThan(speeds.sort((a, b) => a - b)[Math.floor(speeds.length / 2)]);
    }
  });

  it("gets louder at an exclamation mark and fades out at three dots", async () => {
    const { say } = await plan();
    for (const who of PEOPLE) {
      const end = (line: string) => say(who, line).slice(-1)[0].loud;
      expect(end("Mind the cables!"), who).toBeGreaterThan(end("Mind the cables."));
      expect(end("Mind the cables..."), who).toBeLessThan(end("Mind the cables.") * 0.8);
    }
  });

  it("comes from a file of their own in both styles", async () => {
    page();
    const { voiceFiles, PEOPLE: people } = await import("./voices");
    expect(Object.keys(people).sort()).toEqual([...PEOPLE].sort());
    const files = STYLES.flatMap((style) => PEOPLE.flatMap((who) => voiceFiles(who, style)));
    files.forEach((f) => expect(FILES).toContain(f));
    expect(new Set(files).size).toBe(PEOPLE.length * STYLES.length);
  });
});

describe("a talk in the dialogue", () => {
  /** Bob starts to say his lines, all sounds loaded, his greeting long over. */
  const talking = async (calm = false) => {
    const { press, up } = page(calm);
    (await import("./fx")).initUISounds();
    await press();
    const voices = await import("./voices"), box = await import("./dialogue"), sfx = await import("./sfx");
    voices.warmVoices(PEOPLE);
    await settle();
    voices.speak("Bob");
    voices.hush();
    started = [];
    box.start({ charKey: "Bob", lines: ["Sit, sit. This couch has held fancier people than me.", "Want the rundown?"] });
    return { up, voices, box, sfx };
  };
  const voiced = (): Started[] => sounding().filter((s) => s.name.startsWith("voice-"));

  it("runs with the line, on the audio clock", async () => {
    await talking();
    expect(voiced().length).toBeGreaterThan(5);
    expect(voiced().slice(-1)[0].at - now()).toBeGreaterThan(1);
  });

  it.each([
    ["the visitor completes the line", ({ box }) => box.advance()],
    ["the dialogue closes", ({ box }) => box.closeNow()],
    ["the sound goes off", ({ sfx }) => sfx.setMuted(true)],
    ["the tab is hidden", ({ up }) => {
      (document as { hidden: boolean }).hidden = true;
      up.visibilitychange.forEach((fn) => fn({}));
    }],
  ] as [string, (t: Awaited<ReturnType<typeof talking>>) => void][])("stops at once when %s", async (_, does) => {
    const t = await talking();
    does(t);
    expect(voiced()).toEqual([]);
  });

  it("does not start again when the sound comes back on", async () => {
    const { sfx } = await talking();
    sfx.setMuted(true);
    sfx.setMuted(false);
    expect(voiced()).toEqual([]);
  });

  it("gives a press that completes the line its soft tap", async () => {
    const { box } = await talking();
    box.advance();
    await settle();
    expect(heard[heard.length - 1]).toMatch(/^ui-click-/);
  });

  it("goes on to the next line with nothing left of the last one", async () => {
    const { box } = await talking();
    box.advance();
    const before = started.length;
    box.advance();
    expect(voiced().length).toBeGreaterThan(1);
    expect(voiced()).toEqual(started.slice(before).filter((s) => s.name.startsWith("voice-")));
  });

  it("waits until the greeting is over", async () => {
    const { box } = await talking();
    box.closeNow();
    const before = started.length;
    box.start({ charKey: "Dino", lines: ["Oh! A real-life person. We mostly get pigeons in here."] });
    const said = started.slice(before).sort((a, b) => a.at - b.at);
    expect(said[0].at - now()).toBeLessThan(0.05);
    said.forEach((s, i) => i && expect(said[i - 1].end - s.at).toBeLessThan(0.03));
  });

  it("is left out for a visitor who asked for less motion: only the greeting plays", async () => {
    const { box, voices } = await talking(true);
    expect(voiced()).toEqual([]);
    box.closeNow();
    voices.speak("Dino");
    expect(voiced().length).toBeGreaterThan(0);
  });
});

describe("a greeting", () => {
  const ready = async () => {
    const { press } = page();
    (await import("./fx")).initUISounds();
    await press();
    const voices = await import("./voices");
    for (const style of STYLES) {
      voices.setVoiceStyle(style);
      voices.warmVoices([...PEOPLE, ...PETS]);
    }
    await settle();
    heard = [];
    started = [];
    return voices;
  };

  it("is one to three syllables, in at least three ways, and never the same twice in a row", async () => {
    const { speak, PEOPLE: people } = await ready();
    const [{ greeting }, { SPOKEN }, { NOTES }] = await Promise.all([import("./babble"), import("./voice-a"), import("./voice-b")]);
    for (const style of STYLES) for (const who of PEOPLE) {
      const ways = people[who].greetings.map((g) => (style === "a" ? SPOKEN : NOTES).pieces(who, greeting(g, people[who])));
      expect(ways.length).toBeGreaterThanOrEqual(3);
      /** Which one was just heard, for all the small chance in its pitch. */
      const which = (): number[] => {
        const now = started.splice(0);
        return ways.flatMap((w, i) => (w.length === now.length && w.every((p, k) => p.from === now[k].from && Math.abs(now[k].rate / p.rate - 1) < 0.03) ? [i] : []));
      };
      let before = [-1];
      const all = new Set<number>();
      for (let i = 0; i < 40; i++) {
        speak(who, i % 3 ? "Sit, sit." : "Want the rundown?", style);
        expect(started.length).toBeGreaterThanOrEqual(1);
        expect(started.length).toBeLessThanOrEqual(3);
        const now = which();
        expect(now, `${who} ${style}: a way of their own`).toHaveLength(1);
        expect(now).not.toEqual(before);
        before = now;
        all.add(now[0]);
      }
      expect(all.size, who).toBeGreaterThanOrEqual(3);
    }
  });

  it("answers a click once: the talk that opens on it does not add a second", async () => {
    const { speak, greet } = await ready();
    speak("Bob");
    const once = started.length;
    greet("Bob", "Sit, sit.");
    expect(started).toHaveLength(once);
    greet("Dino", "Oh!");
    expect(started.length).toBeGreaterThan(once);
  });

  it("of a pet is still one of its own recordings, never the last one again", async () => {
    const { speak, voiceFiles } = await ready();
    for (const who of PETS) {
      expect(voiceFiles(who)).toHaveLength(4);
      voiceFiles(who).forEach((f) => expect(FILES).toContain(f));
      heard = [];
      for (let i = 0; i < 40; i++) speak(who);
      expect(new Set(heard)).toEqual(new Set(voiceFiles(who)));
      heard.forEach((take, i) => i && expect(take).not.toBe(heard[i - 1]));
    }
  });
});
