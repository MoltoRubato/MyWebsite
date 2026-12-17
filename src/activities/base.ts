/* ============================================================
   Activity base — the shared lifecycle for the full-screen overlay
   activities (chess, music, workout, pool). Previously each module
   re-implemented the same #activity show/hide transition and the same
   requestAnimationFrame dt-loop; this centralises both.

   Motion lives in css/ui.css (#activity / #activityInner): the host only
   toggles `.in`. Open = scrim fade + the card rising on a spring with its
   content following in a short wave; close = one quick ease-out drop.
   This module also owns the overlay's dialog semantics: focus moves into
   the window on open, Tab stays inside it, and focus goes back to where
   it came from on close.
   ============================================================ */
import { windowSound } from "../fx";

const host = document.getElementById("activity") as HTMLElement;
const inner = document.getElementById("activityInner") as HTMLElement;

/** How long the close transition gets before the host is hidden + cleared.
    Matches the exit in ui.css (170ms) plus a frame of slack. */
const CLOSE_MS = 190;

// Pending hide scheduled by closeOverlay(). Tracked so a reopen within the
// close window can cancel it — otherwise the stale timer fires and
// hides/clears the freshly-mounted window, which reads as a window "flashing"
// away (open, then vanish a moment later). Affects every overlay activity.
let closeTimer: ReturnType<typeof setTimeout> | null = null;
// The frame that adds `.in`. Tracked for the opposite race: a close that lands
// before that frame must cancel it, or the window fades back in with nothing
// left to close it.
let inFrame = 0;
// `.opening` marks the first moments after mount: only then do the window's
// blocks stagger in. Anything a game re-renders later appears without replaying it.
let openingTimer: ReturnType<typeof setTimeout> | null = null;
const OPENING_MS = 640;
// What had focus before the overlay opened (restored on close).
let returnFocus: HTMLElement | null = null;
// A window can name its own open/close samples on its root element
// (data-open-sfx / data-close-sfx) — the guestbook opens like a book.
let closeSfx = "";
// How to close the activity that is open (its own close(), so it tidies up after itself).
let dismiss: (() => void) | null = null;
// A header window or the map stands in front of the activity: it waits, as it was left.
let held = false;

host.setAttribute("role", "dialog");
host.setAttribute("aria-modal", "true");
inner.tabIndex = -1; // focusable by script, not a tab stop

const FOCUSABLE =
  'button:not([disabled]),a[href],input:not([disabled]):not([tabindex="-1"]),textarea:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])';

function focusables(): HTMLElement[] {
  return Array.from(inner.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => el.offsetParent !== null && !el.closest("[inert]"),
  );
}

// Keys that would scroll a focused scroll container. With focus resting on the
// window itself they must stay game keys (Space to shoot, arrows to aim), exactly
// as when focus sat on <body> — so the browser's scroll default is dropped.
const SCROLL_KEYS = new Set([" ", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End"]);

// While it waits its keys do nothing. The games listen on the window, so stopping a key at the document
// keeps it from them, and still lets it reach the header and the map (Escape closes what is in front).
// (a key let go still gets through, so a piano note held down does not hang)
document.addEventListener("keydown", (e) => {
  if (held) e.stopPropagation();
});

// Keep Tab inside the open window.
host.addEventListener("keydown", (e) => {
  if (host.classList.contains("hidden")) return;
  if (e.target === inner && SCROLL_KEYS.has(e.key)) e.preventDefault();
  if (e.key !== "Tab") return;
  const list = focusables();
  if (!list.length) {
    e.preventDefault();
    return;
  }
  const first = list[0], last = list[list.length - 1];
  const cur = document.activeElement;
  if (e.shiftKey && (cur === first || cur === inner)) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && cur === last) {
    e.preventDefault();
    first.focus();
  }
});

/** Mount `html` into the activity host and play the open transition. `close` is how to end this activity from outside it. */
export function openOverlay(html: string, close: () => void): void {
  dismiss = close;
  const reopening = closeTimer !== null;
  if (closeTimer !== null) {
    clearTimeout(closeTimer);
    closeTimer = null;
  }
  const wasHidden = host.classList.contains("hidden");
  // remember where focus was — but not when one window replaces another
  if (wasHidden) {
    const a = document.activeElement;
    returnFocus = a instanceof HTMLElement && a !== document.body ? a : null;
  }
  inner.innerHTML = html;
  const root = inner.firstElementChild as HTMLElement | null;
  const title = root?.querySelector<HTMLElement>(".mz-kick,.drod-name,h1,h2,h3")?.textContent?.trim();
  host.setAttribute("aria-label", title || "Activity");
  host.classList.remove("hidden");
  host.scrollTop = 0;
  if (inFrame) cancelAnimationFrame(inFrame);
  inFrame = requestAnimationFrame(() => {
    inFrame = 0;
    host.classList.add("in");
  });
  host.classList.add("opening");
  if (openingTimer !== null) clearTimeout(openingTimer);
  openingTimer = setTimeout(() => {
    host.classList.remove("opening");
    openingTimer = null;
  }, OPENING_MS);
  // Focus the window itself, not its first button: Space/Enter must not fire a
  // control the player never chose (several games use Space as a game key).
  inner.focus({ preventScroll: true });
  closeSfx = root?.dataset.closeSfx || "";
  if ((wasHidden || reopening) && root?.dataset.openSfx) windowSound(root.dataset.openSfx, { volume: 0.22 });
}

/** Play the close transition, then hide and clear the host. */
export function closeOverlay(): void {
  dismiss = null;
  holdOverlay(false);
  if (closeTimer !== null) clearTimeout(closeTimer);
  if (inFrame) {
    cancelAnimationFrame(inFrame);
    inFrame = 0;
  }
  const wasOpen = !host.classList.contains("hidden");
  host.classList.remove("in", "opening");
  if (openingTimer !== null) {
    clearTimeout(openingTimer);
    openingTimer = null;
  }
  if (wasOpen && closeSfx) windowSound(closeSfx);
  // hand focus back now (not after the fade) so keys reach the world at once
  const back = returnFocus;
  returnFocus = null;
  if (host.contains(document.activeElement)) {
    if (back && back.isConnected && back.offsetParent !== null) back.focus({ preventScroll: true });
    else (document.activeElement as HTMLElement | null)?.blur();
  }
  closeTimer = setTimeout(() => {
    host.classList.add("hidden");
    inner.innerHTML = "";
    closeTimer = null;
  }, CLOSE_MS);
}

/** TRUE while any activity overlay is mounted (all share the one host). */
export function isOverlayOpen(): boolean {
  return !host.classList.contains("hidden");
}

/** End the open activity, if there is one (leaving for another room). */
export function dismissOverlay(): void {
  dismiss?.();
}

/** Make the open activity wait behind another window, or carry on from where it was. */
export function holdOverlay(on: boolean): void {
  if (held === on || (on && !dismiss)) return;
  held = on;
  host.inert = on;
  if (!on && dismiss) inner.focus({ preventScroll: true });
}

/** How much height a window has to itself: the screen, less the header when that stays in view (css/ui.css, --act-h). */
export function overlayHeight(): number {
  return host.clientHeight || window.innerHeight;
}

/** The activity content element, for querying freshly-mounted shell nodes. */
export function overlayInner(): HTMLElement {
  return inner;
}

export interface LoopHandle {
  stop(): void;
}

/**
 * Drive `step` once per animation frame with a clamped delta-time (<= 0.05s),
 * exactly as the original activity loops did. Returns a handle to stop it.
 */
export function startLoop(step: (dt: number) => void): LoopHandle {
  let raf = 0;
  let lastT = 0;
  const tick = (): void => {
    const now = performance.now();
    if (!lastT) lastT = now;
    const dt = Math.min(0.05, (now - lastT) / 1000);
    lastT = now;
    if (!held) step(dt);
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return {
    stop(): void {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    },
  };
}
