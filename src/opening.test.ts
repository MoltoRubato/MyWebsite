/* The way into the world for a visitor who asks for less motion. */
import { afterEach, expect, it, vi } from "vitest";
import { open } from "./opening";

vi.mock("./fx", () => ({ prefersReducedMotion: () => true }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("is a plain fade of the title, and nothing moves", () => {
  vi.useFakeTimers();
  const canvas = { setAttribute: () => {}, getContext: () => ({}) };
  const moved = vi.fn();
  vi.stubGlobal("document", { getElementById: () => ({ querySelector: () => ({ after: () => {} }) }), createElement: () => canvas, querySelector: () => ({ animate: moved }) });
  vi.stubGlobal("requestAnimationFrame", () => 0);
  const classes = new Set<string>();
  const loader = { classList: { add: (c: string) => classes.add(c) }, animate: moved, querySelector: () => ({ animate: moved }) };

  open(loader as unknown as HTMLElement, () => null, { x: 0, y: 0, w: 960 });
  expect([...classes]).toEqual(["out"]); // (ui.css fades it)
  vi.runAllTimers();
  expect(classes.has("hidden")).toBe(true);
  expect(moved).not.toHaveBeenCalled();
});
