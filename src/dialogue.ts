/* ============================================================
   DIALOGUE — modern UI text box with an animated talking portrait.

   Motion (css/ui.css): the box pops in on a spring and drops out fast,
   the portrait hops on every new line, choices slide in as a wave and
   a pixel arrow taps while the box waits for you.
   Typewriter: paced like speech — it lingers on full stops and commas,
   hurries over spaces. Whoever speaks hums at each line (voices.ts), and
   does not babble along with the letters. A choice ticks (fx.ts).
   ============================================================ */
import { drawPortraitFrame } from "./sprites";
import { PIX_ICONS } from "./core/icons";
import { chooseSound, clickSound } from "./fx";
import { greet, speak } from "./voices";

export interface DialogueChoice {
  label: string;
  value: string;
  /** Optional pixel-icon name from PIX_ICONS, rendered before the label. */
  icon?: string;
}
export interface DialogueOptions {
  charKey?: string;
  name?: string;
  color?: string;
  lines?: string[];
  choices?: DialogueChoice[] | null;
  onChoice?: ((value: string) => void) | null;
  onDone?: (() => void) | null;
}

const el = {
  root: document.getElementById("dialogue") as HTMLElement,
  port: document.getElementById("dlgPortrait") as HTMLCanvasElement,
  name: document.getElementById("dlgName") as HTMLElement,
  text: document.getElementById("dlgText") as HTMLElement,
  next: document.getElementById("dlgNext") as HTMLElement,
  close: document.getElementById("dlgClose") as HTMLElement,
  choices: document.getElementById("dlgChoices") as HTMLElement,
};
const pctx = el.port.getContext("2d")!;
const portFrame = el.port.parentElement as HTMLElement;
el.next.textContent = ""; // the arrow is a pixel sprite now (ui.css), not a glyph
el.next.setAttribute("aria-hidden", "true");
el.close.setAttribute("aria-label", "Close");

/* ---- typewriter pacing (seconds) ---- */
const CHAR_S = 1 / 46; // a plain letter
const SPACE_S = CHAR_S * 0.55; // spaces hurry
const COMMA_S = 0.14; // , ; :
const STOP_S = 0.27; // . ! ? …
const DOT_S = 0.09; // a dot inside "..."
const DASH_S = 0.17; // — –
const EXIT_MS = 170; // matches the #dialogue exit in ui.css
/** Stagger for the choice buttons — the gaps shrink so it reads as a wave. */
const CHOICE_DELAYS_MS = [70, 115, 150, 178, 200];

let open = false;
let lines: string[] = [];
let idx = 0;
let units: string[] = []; // the line, split so a {ENTER} token types as one piece
let shown = 0;
let typeT = 0;
let nextAt = 0; // typeT at which the next unit appears
let typing = false;
let speaker = "";
let portT = 0;
let onDone: (() => void) | null = null;
let onChoice: ((value: string) => void) | null = null;
let choices: DialogueChoice[] | null = null;
let lastTs = 0;
let hideTimer: ReturnType<typeof setTimeout> | null = null;
let inFrame = 0;
let kbIdx = -1; // choice highlighted with the arrow keys (-1 = none)

export function start(opts: DialogueOptions): void {
  // a dialogue that starts inside the previous one's exit must not be hidden
  // by that exit's timer
  if (hideTimer !== null) {
    clearTimeout(hideTimer);
    hideTimer = null;
  }
  const wasOpen = open;
  open = true;
  speaker = opts.charKey || "Player";
  el.name.textContent = opts.name || "";
  el.name.style.color = opts.color || "var(--accent)";
  lines = opts.lines || [""];
  idx = 0;
  choices = opts.choices || null;
  onChoice = opts.onChoice || null;
  onDone = opts.onDone || null;
  hideChoices();
  el.root.classList.remove("hidden");
  if (inFrame) cancelAnimationFrame(inFrame);
  inFrame = requestAnimationFrame(() => {
    inFrame = 0;
    el.root.classList.add("in");
  });
  setLine(0, wasOpen ? 0.04 : 0.16); // let the box land before the first letter
  greet(speaker, lines[0]);
}

function hideChoices(): void {
  el.choices.innerHTML = "";
  el.choices.classList.add("hidden");
  kbIdx = -1;
}

function setLine(i: number, lead = 0.05): void {
  // {ENTER} is one unit: it must never be seen half-typed as raw braces
  units = (lines[i] || "").split(/(\{ENTER\})/).flatMap((p) => (p === "{ENTER}" ? [p] : Array.from(p)));
  shown = 0;
  typing = true;
  typeT = 0;
  nextAt = lead;
  el.next.classList.remove("show");
  // portrait hop — restart the keyframes even if the last one is mid-flight
  portFrame.classList.remove("bump");
  void portFrame.offsetWidth;
  portFrame.classList.add("bump");
  render();
}

function fmt(s: string): string {
  return s.replace(/\{ENTER\}/g, '<span class="em">ENTER</span>');
}

function render(): void {
  const done = fmt(units.slice(0, shown).join(""));
  const rest = fmt(units.slice(shown).join(""));
  // the untyped remainder stays in the layout (invisible) so the line breaks
  // are settled from the first letter and the box never changes height
  el.text.innerHTML =
    done + (typing ? '<span class="cursor" aria-hidden="true">▍</span>' : "") + (rest ? `<span class="ghost" aria-hidden="true">${rest}</span>` : "");
}

/** Pause after `c` before the next unit `n` appears. */
function pauseAfter(c: string, n: string | undefined): number {
  if (n === undefined) return 0;
  if (c === " ") return SPACE_S;
  if (c === "." && n === ".") return DOT_S;
  if (".!?…".includes(c)) return n === " " ? STOP_S : CHAR_S;
  if (",;:".includes(c)) return n === " " ? COMMA_S : CHAR_S;
  if (c === "—" || c === "–") return DASH_S;
  return CHAR_S;
}

function finishTyping(): void {
  shown = units.length;
  typing = false;
  render();
  afterLine();
}

function afterLine(): void {
  if (idx >= lines.length - 1 && choices) {
    // show choices
    el.choices.innerHTML = "";
    kbIdx = -1;
    choices.forEach((c, i) => {
      const b = document.createElement("button");
      b.className = "dlg-choice";
      b.style.setProperty("--cd", CHOICE_DELAYS_MS[Math.min(i, CHOICE_DELAYS_MS.length - 1)] + "ms");
      const icon = c.icon && PIX_ICONS[c.icon] ? `<span class="dlg-ci">${PIX_ICONS[c.icon]}</span>` : "";
      b.innerHTML = icon + `<span>${c.label}</span>`;
      b.onclick = () => choose(i);
      el.choices.appendChild(b);
    });
    el.choices.classList.remove("hidden");
  } else {
    el.next.classList.add("show");
  }
}

function choose(i: number): void {
  if (!choices || !choices[i]) return;
  const fn = onChoice;
  const val = choices[i].value;
  closeNow();
  if (fn) fn(val);
}

function setKb(i: number): void {
  kbIdx = i;
  el.choices.querySelectorAll(".dlg-choice").forEach((b, n) => b.classList.toggle("kb", n === i));
}

/** Next step for a key / action-button press (Enter, Space, touch ●). */
export function advance(): void {
  step(true);
}

function step(fromKey: boolean): void {
  if (typing) {
    clickSound(0.6);
    finishTyping();
    return;
  }
  if (!el.choices.classList.contains("hidden")) {
    // waiting on a choice: Enter picks the one the arrow keys highlighted
    if (fromKey && kbIdx >= 0) {
      chooseSound();
      choose(kbIdx);
    }
    return;
  }
  if (idx < lines.length - 1) {
    idx++;
    setLine(idx);
    speak(speaker, lines[idx]);
  } else {
    clickSound();
    const fn = onDone;
    closeNow();
    if (fn) fn();
  }
}

export function closeNow(): void {
  if (!open) return;
  open = false;
  typing = false;
  if (inFrame) {
    cancelAnimationFrame(inFrame);
    inFrame = 0;
  }
  el.root.classList.remove("in");
  if (hideTimer !== null) clearTimeout(hideTimer);
  hideTimer = setTimeout(() => {
    el.root.classList.add("hidden");
    hideTimer = null;
  }, EXIT_MS);
}

export function isOpen(): boolean {
  return open;
}

/** Animation tick — called from the main loop. */
export function tick(ts: number): void {
  if (!lastTs) lastTs = ts;
  const dt = Math.min(0.1, (ts - lastTs) / 1000); // a background tab must not dump the whole line at once
  lastTs = ts;
  if (!open) return;
  // typewriter
  let talking = false;
  if (typing) {
    typeT += dt;
    let moved = false;
    while (shown < units.length && typeT >= nextAt) {
      const c = units[shown];
      shown++;
      moved = true;
      nextAt += pauseAfter(c, units[shown]);
    }
    if (moved) render();
    // the mouth rests while the line breathes on a full stop or a comma
    talking = nextAt - typeT < 0.11;
    if (shown >= units.length) {
      typing = false;
      talking = false;
      render();
      afterLine();
    }
  }
  // portrait talking animation
  portT += dt;
  const fps = talking ? 14 : 5;
  drawPortraitFrame(pctx, "port_" + speaker, talking ? Math.floor(portT * fps) : 0, el.port.width, el.port.height);
}

// input wiring
el.root.addEventListener("click", (e) => {
  if ((e.target as HTMLElement).closest(".dlg-close")) return;
  if ((e.target as HTMLElement).closest(".dlg-choice")) return;
  step(false);
});
el.close.addEventListener("click", (e) => {
  e.stopPropagation();
  closeNow();
});
// arrow keys walk the choices; Enter (routed here by game.ts → advance) picks
window.addEventListener("keydown", (e) => {
  if (!open || el.choices.classList.contains("hidden")) return;
  const n = el.choices.childElementCount;
  if (!n) return;
  if (e.key === "ArrowDown" || e.key === "ArrowRight") {
    e.preventDefault();
    setKb((kbIdx + 1) % n);
  } else if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
    e.preventDefault();
    setKb(kbIdx < 0 ? n - 1 : (kbIdx - 1 + n) % n);
  }
});
