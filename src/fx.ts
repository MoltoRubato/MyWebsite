/* ============================================================
   FX — the interface sounds, and the helpers for the few
   animations that code starts.

   Sounds are samples (src/sfx.ts).
   Sound is not motion, so it stays on under reduced motion; it
   follows the header mute through SFX.
   ============================================================ */
import * as SFX from "./sfx";

/* ---------------- UI sounds ----------------
   The interface is quiet on purpose: no hover, click, switch, open or close
   sounds. Three things are left. A soft wooden tick (one tap of a wooden die on
   a table) for the few presses that decide something: picking a line in a
   conversation, and switching the sound back on, where it doubles as the
   proof that sound works. A small desk bell when an achievement lands. And the
   console in the projects window, which is a machine and sounds like one. */
// Opt in with data-sfx="tick"; data-sfx="none" still opts a control out.
const SFX_TICK_SEL = '.dlg-choice,[data-nav="sound"],[data-sfx="tick"]';
const SFX_WARM = ["ui-tick", "ui-bell"];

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

/**
 * Play the sound of a window that is a real object (the guestbook's cover,
 * a page turning). Ordinary windows open and close in silence.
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
export function warmConsole(): void {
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
  document.addEventListener("click", (e) => {
    const el = (e.target as Element | null)?.closest?.(SFX_TICK_SEL) as HTMLElement | null;
    if (!el || el.dataset.sfx === "none" || (el as HTMLButtonElement).disabled) return;
    // After every click handler has run: the sound switch has flipped by then,
    // so the tick is heard when sound comes on and not when it goes off.
    setTimeout(() => uiSound("ui-tick", { volume: 0.3 }), 0);
  });
  watchToasts();
}
