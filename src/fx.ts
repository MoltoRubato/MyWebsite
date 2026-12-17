/* ============================================================
   FX — site-wide pixel-particle flourishes. One fixed overlay
   layer, document-level delegation (hover sparkles on text,
   bursts on clicks), Web Animations API for the flight so
   there's no per-frame JS. Each element can carry its own
   palette via --fx-color (set from the per-item accents in
   ui.css). The particles skip themselves under prefers-reduced-motion.

   The same delegation carries the UI sounds (samples via src/sfx.ts,
   Kenney "Interface Sounds", CC0): a soft click on any button, a
   whisper of a tick when the pointer lands on a menu item, and an
   open / close pair for the header windows and the room map. Sound
   is not motion, so it stays on under reduced motion; it follows the
   header mute through SFX.
   ============================================================ */
import * as SFX from "./sfx";

const GOLD = "#e7a33e", GOLD_D = "#d59a37", CREAM = "#efe2c2";
const MAX_LIVE = 170; // hard cap on particles in flight
const HOVER_COOLDOWN = 650; // ms per element

// hover sparkles are reserved for identity elements (titles, nav). Plain prose
// stays quiet, and so do rows: running the pointer down a list would set off a
// spark on every one, which reads as flicker
const HOVER_SEL = [
  ".pn-title", ".ab-name",
  ".hd-link", ".hd-logo", ".load-enter",
  ".ab-photo", ".gb-tab", ".dlg-choice",
].join(",");
const CLICK_SEL = "button,a";

let layer: HTMLElement | null = null;
let live = 0;
const lastSparkle = new WeakMap<Element, number>();

function palette(el: Element): string[] {
  const c = getComputedStyle(el).getPropertyValue("--fx-color").trim();
  return c ? [c, c, CREAM] : [GOLD, GOLD_D, CREAM];
}

/** Fire `n` pixel squares outward from (x, y) — viewport coords. */
export function burst(x: number, y: number, colors: string[], n: number, force: number): void {
  if (!layer) return;
  for (let i = 0; i < n && live < MAX_LIVE; i++) {
    const p = document.createElement("i");
    const size = Math.random() < 0.35 ? 4 : 3;
    p.className = "fx-p";
    p.style.width = p.style.height = size + "px";
    p.style.background = colors[i % colors.length];
    p.style.left = x + "px";
    p.style.top = y + "px";
    layer.appendChild(p);
    live++;
    const ang = Math.random() * Math.PI * 2;
    const dist = (0.35 + Math.random() * 0.65) * force;
    const dx = Math.cos(ang) * dist;
    const dy = Math.sin(ang) * dist * 0.7 - force * 0.3; // bias upward…
    p.animate(
      [
        { transform: "translate(0,0)", opacity: 1 },
        { transform: `translate(${dx}px,${dy + force * 0.6}px)`, opacity: 0 }, // …then fall
      ],
      { duration: 420 + Math.random() * 360, easing: "cubic-bezier(.22,1,.36,1)" },
    ).onfinish = () => {
      p.remove();
      live--;
    };
  }
}

function sparkle(el: Element): void {
  const now = performance.now();
  if ((lastSparkle.get(el) ?? 0) > now) return;
  lastSparkle.set(el, now + HOVER_COOLDOWN);
  const r = el.getBoundingClientRect();
  if (!r.width) return;
  const colors = palette(el);
  const n = 2 + ((Math.random() * 2) | 0);
  for (let i = 0; i < n; i++) {
    burst(r.left + Math.random() * r.width, r.top + Math.random() * Math.max(6, r.height * 0.6), [colors[i % colors.length]], 1, 16);
  }
}

/** Celebration burst from an element's top edge (e.g. a window opening). */
export function cheer(el: Element): void {
  const r = el.getBoundingClientRect();
  if (!r.width || !layer) return;
  const colors = palette(el);
  burst(r.left + r.width * 0.28, r.top + 6, colors, 8, 52);
  burst(r.left + r.width * 0.72, r.top + 6, colors, 8, 52);
}

/* ---------------- UI sounds ----------------
   The interface is quiet on purpose: no hover, click, switch, open or close
   sounds. Two things are left. A soft wooden tick (one tap of a wooden die on
   a table) for the few presses that decide something: picking a line in a
   conversation, and switching the sound back on, where it doubles as the
   proof that sound works. And a small desk bell when an achievement lands. */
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

function initSounds(): void {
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

export function initFX(): void {
  initSounds();
  if (layer || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  layer = document.createElement("div");
  layer.id = "fxLayer";
  layer.setAttribute("aria-hidden", "true");
  document.body.appendChild(layer);
  document.addEventListener(
    "pointerover",
    (e) => {
      const el = (e.target as Element | null)?.closest?.(HOVER_SEL);
      if (el) sparkle(el);
    },
    { passive: true },
  );
  document.addEventListener(
    "pointerdown",
    (e) => {
      const el = (e.target as Element | null)?.closest?.(CLICK_SEL);
      if (el) burst(e.clientX, e.clientY, palette(el), 10, 46);
    },
    { passive: true },
  );
  // hidden tabs suspend WAAPI onfinish — flush so the cap can't wedge shut
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && layer) {
      layer.replaceChildren();
      live = 0;
    }
  });
}
