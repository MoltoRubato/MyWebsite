/* ============================================================
   FX — the interface sounds, and the helpers for the few
   animations that code starts.

   Sounds are samples (src/sfx.ts).
   Sound is not motion, so it stays on under reduced motion; it
   follows the header mute through SFX.
   ============================================================ */
import * as SFX from "./sfx";
import type { PanelKey } from "./core/types";

/* ---------------- UI sounds ----------------
   One press makes one sound. What a press does may have a sound of its own: a
   window that opens, a cartridge, a chip, somebody who answers. Every other
   button and link gets one soft tap on a tuned wooden key. A firmer wooden tick
   (a die on a table) is for the presses that decide something: a line picked in
   a conversation, and the sound switched back on, where it doubles as the proof
   that sound works. Nothing sounds on hover. A small desk bell rings when an
   achievement lands.
   Controls that play an instrument (outside SFX) opt out with data-sfx="none",
   on themselves or on what holds them. */
const PRESS_SEL = 'button,a[href],[role="button"]';
const TICK_SEL = '.dlg-choice,[data-nav="sound"]';
const CLICKS = ["ui-click-1", "ui-click-2", "ui-click-3", "ui-click-4"];
/** Presses closer than this share one tap (ms): rapid clicks stay a row of taps, not a noise. */
const CLICK_GAP_MS = 70;
const TABS = ["about", "experience", "trophies", "contact"] as const;
/** Due on the visitor's first press, so they are ready before it. */
const FIRST = ["ui-enter", ...CLICKS];
const SFX_WARM = ["ui-tick", "ui-bell"];

/** How loud each kind is asked to play (sfx-mix.ts holds what that comes to). */
export const UI_LEVEL = { click: 0.3, tick: 0.3, tab: 0.3, enter: 0.4 };

let armed = false; // browsers only allow audio after the first real input
let warmed = false; // the everyday samples are decoded and ready
let sfxWired = false;

/**
 * Play a UI sample — but only once the visitor has pressed or typed something.
 * Browsers refuse audio before the first input, and a window opened by code
 * (a deep link, a test) should stay silent rather than log a blocked context.
 */
export function uiSound(name: string | string[], opts?: SFX.PlayOpts): void {
  if (armed) SFX.play(name, opts);
}

/** The same for a row of pieces of one file. Returns what stops them. */
export function uiPieces(name: string, pieces: readonly SFX.Piece[], volume: number): () => void {
  return armed ? SFX.playPieces(name, pieces, volume) : () => {};
}

let lastClickAt = -1e9;
/** The tap of a press. `soft` (0..1) brings it down for a press that only moves things along. */
export function clickSound(soft = 1): void {
  const now = performance.now();
  if (now - lastClickAt < CLICK_GAP_MS) return;
  lastClickAt = now;
  uiSound(CLICKS, { volume: UI_LEVEL.click * soft, jitter: 0.05 });
}
/** The tick of a choice. */
const tickSound = (): void => uiSound("ui-tick", { volume: UI_LEVEL.tick });
/** The press that is under way: its sound is due once everything it does has happened. */
let due: { sound: () => void; asked: number } | null = null;
function answer(sound: () => void): void {
  due = { sound, asked: SFX.soundsAsked() };
  setTimeout(settle, 0); // (for a control that keeps its click from the page, and for a key)
}
/**
 * It sounds, unless what it did made a sound of its own. (The sound switch has flipped by now too, so its tick is
 * heard when sound comes on and not when it goes off.)
 */
function settle(): void {
  const press = due;
  due = null;
  if (press && SFX.soundsAsked() === press.asked) press.sound();
}
/** A choice made with the keys: the same tick as one made with the mouse. */
export function chooseSound(): void {
  answer(tickSound);
}

/** The way into the world: a key goes down and the place opens. */
export function enterSound(): void {
  uiSound("ui-enter", { volume: UI_LEVEL.enter, jitter: 0 });
}

let tab: PanelKey | null = null;
/**
 * The window of the header that shows now (null: none). It sounds as it opens, and as it closes; from one window
 * straight to another only the new one does. One family, each made of what its window is about: a page, a work
 * folder, a small cup, a letterbox and its bell. The projects window is a machine, and sounds like one.
 */
export function tabSound(now: PanelKey | null): void {
  const kind = now ?? tab;
  if (now === tab || !kind) return;
  tab = now;
  if (kind === "projects") consoleSound(now ? "on" : "off");
  else uiSound(`ui-tab-${kind}-${now ? "open" : "close"}`, { volume: UI_LEVEL.tab, jitter: 0.04 });
}
/** Have the windows' sounds ready before the first one opens. */
export function warmTabs(): void {
  SFX.preload(TABS.flatMap((t) => [`ui-tab-${t}-open`, `ui-tab-${t}-close`]));
  warmConsole();
}

/**
 * Play the sound of a window that is a real object (the guestbook's cover,
 * a page turning).
 */
export function windowSound(name: string | string[], opts: SFX.PlayOpts = {}): void {
  uiSound(name, { volume: 0.2, jitter: 0.04, ...opts });
}

/**
 * The console of the projects window: it goes on and off, a cartridge clicks into its slot (each of the four with a
 * note of its own, `at` says which), the picture sweeps to the next one, and a real site starts and stops.
 */
export type ConsoleSound = "on" | "off" | "insert" | "sweep" | "start" | "stop";
const CARTS = 4;
const consoleFile = (what: ConsoleSound, at: number): string => `ui-console-${what === "insert" ? `cart-${(at % CARTS) + 1}` : what}`;
export function consoleSound(what: ConsoleSound, at = 0): void {
  uiSound(consoleFile(what, at), { volume: what === "sweep" ? 0.19 : 0.38, jitter: 0.05 });
}
/** Have them ready before the window opens: the first one is due on the frame of the click. */
function warmConsole(): void {
  SFX.preload([...(["on", "off", "sweep", "start", "stop"] as const).map((s) => consoleFile(s, 0)), ...Array.from({ length: CARTS }, (_, i) => consoleFile("insert", i))]);
}

/** One ring of a small desk bell when an achievement lands. Never doubles up. */
let lastChimeAt = -1e9;
export function chime(): void {
  const now = performance.now();
  if (now - lastChimeAt < 900) return;
  lastChimeAt = now;
  uiSound("ui-bell", { volume: 0.16, jitter: 0.02 });
}

/* ---------------- motion helpers for script-driven animation ----------------
   CSS handles almost everything; these are for the few moments that depend on
   live values (a pad firing on the beat, a key going down). A media query can't
   stop an animation JavaScript starts, so callers ask prefersReducedMotion(). */
const reducedMQ = window.matchMedia("(prefers-reduced-motion: reduce)");
export function prefersReducedMotion(): boolean {
  return reducedMQ.matches;
}
/** = --motion-ease-out in ui.css */
export const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";
/** = --motion-spring in ui.css (a damped spring, ~4% overshoot); plain overshoot curve where linear() is missing */
export const SPRING =
  typeof CSS !== "undefined" && typeof CSS.supports === "function" && CSS.supports("transition-timing-function", "linear(0, 1)")
    ? "linear(0, 0.043, 0.148, 0.284, 0.429, 0.567, 0.691, 0.796, 0.879, 0.942, 0.988, 1.018, 1.035, 1.044, 1.046, 1.044, 1.038, 1.032, 1.025, 1.019, 1.014, 1.009, 1.005, 1.002, 1, 0.999, 0.998, 0.998, 1)"
    : "cubic-bezier(0.34, 1.36, 0.64, 1)";
/** element.animate() that never throws (old engines, detached nodes). */
export function animate(el: Element | null | undefined, frames: Keyframe[], opts: KeyframeAnimationOptions): Animation | null {
  if (!el || typeof el.animate !== "function") return null;
  try {
    return el.animate(frames, opts);
  } catch {
    return null;
  }
}

function arm(): void {
  if (warmed) return;
  // a key or mouse press counts at once; a touch only counts when it lifts —
  // until the browser agrees there has been input, stay silent and try again
  if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
  armed = true;
  warmed = true;
  SFX.preload(SFX_WARM);
}

/** Achievement toasts are mounted by progress.ts (into #toasts, made on first use); each one rings the bell. */
function watchToasts(): void {
  const hook = (host: Element): void => {
    new MutationObserver((muts) => {
      if (muts.some((m) => m.addedNodes.length)) chime();
    }).observe(host, { childList: true });
  };
  const existing = document.getElementById("toasts");
  if (existing) {
    hook(existing);
    return;
  }
  const mo = new MutationObserver(() => {
    const host = document.getElementById("toasts");
    if (!host) return;
    mo.disconnect();
    hook(host);
    if (host.childElementCount) chime();
  });
  mo.observe(document.getElementById("stage") || document.body, { childList: true });
}

/** Wire the interface sounds (once). */
export function initUISounds(): void {
  if (sfxWired) return;
  sfxWired = true;
  for (const ev of ["pointerdown", "pointerup", "keydown"]) document.addEventListener(ev, arm, { capture: true, passive: true });
  // (on the way down, so it knows the state before the press, and no control can keep the press from it)
  document.addEventListener("click", (e) => {
    const el = (e.target as Element | null)?.closest?.(PRESS_SEL);
    if (el && !el.closest('[data-sfx="none"]')) answer(el.matches(TICK_SEL) ? tickSound : clickSound);
  }, { capture: true, passive: true });
  document.addEventListener("click", settle);
  SFX.preload(FIRST);
  watchToasts();
}
