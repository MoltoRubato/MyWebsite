/* The console in the projects window makes sounds. They must obey what every sound of the site obeys: nothing before
   the visitor's first press, and nothing while the sound switch in the header is off. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConsoleSound } from "./fx";

const fs = (await import(/* @vite-ignore */ String("node:fs"))) as { existsSync(p: URL): boolean };
const ALL: ConsoleSound[] = ["on", "off", "insert", "sweep", "start", "stop"];
let started = 0;
let asked: string[] = [];

/** A browser that counts the sounds that start. */
function browser(): Record<string, (e: unknown) => void> {
  const listeners: Record<string, (e: unknown) => void> = {};
  const node = (): object => ({
    gain: { value: 1, setTargetAtTime: () => {} }, playbackRate: { value: 1 }, frequency: { value: 0 }, Q: { value: 0 }, pan: { value: 0 },
    connect: (to: unknown) => to, start: () => started++,
  });
  class AudioContext {
    state = "running";
    currentTime = 0;
    destination = {};
    createGain = node;
    createBufferSource = node;
    createBiquadFilter = node;
    decodeAudioData = async (): Promise<object> => ({});
  }
  vi.stubGlobal("window", { AudioContext, matchMedia: () => ({ matches: false }) });
  vi.stubGlobal("navigator", { userActivation: { hasBeenActive: true } });
  vi.stubGlobal("MutationObserver", class { observe(): void {} });
  vi.stubGlobal("document", { body: {}, getElementById: () => null, addEventListener: (type: string, fn: (e: unknown) => void) => (listeners[type] ??= fn) });
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(url);
    return { ok: true, arrayBuffer: async () => new ArrayBuffer(0) };
  });
  return listeners;
}
const settle = (): Promise<void> => new Promise((done) => setTimeout(done, 5));

describe("the sounds of the console", () => {
  beforeEach(() => {
    vi.resetModules();
    started = 0;
    asked = [];
  });

  it("are silent until the visitor's first press, and heard after it", async () => {
    const listeners = browser();
    const fx = await import("./fx");
    fx.initUISounds();
    ALL.forEach((s) => fx.consoleSound(s));
    await settle();
    expect(started).toBe(0);
    listeners.pointerdown({});
    ALL.forEach((s) => fx.consoleSound(s));
    await settle();
    expect(started).toBe(ALL.length);
  });

  it("are silent while the sound is off", async () => {
    const listeners = browser();
    const fx = await import("./fx");
    fx.initUISounds();
    listeners.pointerdown({});
    (await import("./sfx")).setMuted(true);
    ALL.forEach((s) => fx.consoleSound(s));
    await settle();
    expect(started).toBe(0);
  });

  it("each have a file, and every cartridge one of its own", async () => {
    const listeners = browser();
    const fx = await import("./fx");
    fx.initUISounds();
    listeners.pointerdown({});
    ALL.forEach((s) => fx.consoleSound(s));
    [1, 2, 3].forEach((at) => fx.consoleSound("insert", at));
    await settle();
    const files = new Set(asked.filter((u) => u.includes("ui-console-")).map((u) => u.replace(/^.*assets\/|\?.*$/g, "")));
    expect(files.size).toBe(ALL.length + 3);
    for (const f of files) expect(fs.existsSync(new URL(`../public/assets/${f}`, import.meta.url)), f).toBe(true);
  });
});
