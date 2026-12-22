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
type Listener = (e: { target?: unknown }) => void;

/** A page that notes the name of each sound as it starts, and passes a press on to its listeners as a browser does. */
function page(): { press(control?: object, does?: () => void): Promise<void> } {
  const down: Record<string, Listener[]> = {}, up: Record<string, Listener[]> = {};
  const node = (): Record<string, unknown> => ({
    gain: { value: 1, setTargetAtTime: () => {} }, playbackRate: { value: 1 }, frequency: { value: 0 }, Q: { value: 0 }, pan: { value: 0 },
    connect: (to: unknown) => to, stop: () => {},
  });
  class AudioContext {
    state = "running";
    currentTime = 0;
    destination = {};
    createGain = node;
    createBiquadFilter = node;
    createBufferSource = (): object => {
      const src: Record<string, unknown> = node();
      src.start = () => heard.push((src.buffer as { name: string }).name);
      return src;
    };
    decodeAudioData = async (file: unknown): Promise<unknown> => file;
  }
  vi.stubGlobal("window", { AudioContext, matchMedia: () => ({ matches: false }) });
  vi.stubGlobal("navigator", { userActivation: { hasBeenActive: true } });
  vi.stubGlobal("MutationObserver", class { observe(): void {} });
  vi.stubGlobal("document", {
    body: {}, getElementById: () => null,
    addEventListener: (type: string, fn: Listener, o?: { capture?: boolean }) => ((o?.capture ? down : up)[type] ??= []).push(fn),
  });
  vi.stubGlobal("fetch", async (url: string) => ({ ok: true, arrayBuffer: async () => ({ name: url.replace(/^.*\/|\.ogg.*$/g, "") }) }));
  return {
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
});

describe("the sounds of this set", () => {
  const NEW = FILES.filter((n) => /^(ui-(tab|click|enter)|world-(go|pick)|voice)-?/.test(n));

  it("each have an entry of their own in the mix", () => {
    expect(NEW.length).toBeGreaterThan(50);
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
      Object.keys(voices.VOICES).forEach((who) => voices.speak(who));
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

describe("a voice", () => {
  it("is there for everyone in the world, with at least three takes that all have a file", async () => {
    page();
    const { VOICES, voiceFiles } = await import("./voices");
    for (const who of [...PEOPLE, ...PETS]) {
      expect(VOICES[who], who).toBeDefined();
      expect(voiceFiles(who).length, who).toBeGreaterThanOrEqual(3);
      for (const f of voiceFiles(who)) expect(FILES, who).toContain(f);
    }
  });

  it("belongs to one of them only", async () => {
    page();
    const { VOICES } = await import("./voices");
    const all = Object.values(VOICES).map((v) => v.file);
    expect(new Set(all).size).toBe(all.length);
  });

  it("never says the same thing twice in a row, to a question or not", async () => {
    const { press } = page();
    (await import("./fx")).initUISounds();
    const { speak } = await import("./voices");
    await press();
    for (const who of [...PEOPLE, ...PETS]) {
      heard = [];
      for (let i = 0; i < 40; i++) {
        speak(who, i % 3 ? "Sit, sit." : "Want the rundown?");
        await Promise.resolve();
      }
      await settle();
      await settle();
      // (a take that still loads plays when it is there: only those that were ready are in order)
      heard = [];
      for (let i = 0; i < 40; i++) speak(who, i % 3 ? "Sit, sit." : "Want the rundown?");
      expect(heard).toHaveLength(40);
      heard.forEach((take, i) => i && expect(take, who).not.toBe(heard[i - 1]));
    }
  });

  it("answers a click once: the talk that opens on it does not add a second", async () => {
    const { press } = page();
    (await import("./fx")).initUISounds();
    const { greet, speak } = await import("./voices");
    await press();
    speak("Bob");
    greet("Bob", "Sit, sit.");
    await settle();
    expect(heard).toHaveLength(1);
    greet("Dino", "Oh!");
    await settle();
    expect(heard).toHaveLength(2);
  });
});
