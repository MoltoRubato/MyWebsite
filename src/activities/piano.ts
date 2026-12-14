/* ============================================================
   PIANO — the music studio's grand piano, actually playable.
   Visuals: the keyboard is composed from RagnaPixel's "Pixel Piano"
   sprites (Old theme, public/assets/piano/*), drawn at a whole
   number of device pixels per sprite pixel so it is always crisp.
   Keys travel down into the key bed when struck, and every note
   leaves a glowing bar that rises out of its key on the roll above.
   Audio: FreePats "Upright Piano KW" samples (CC0) lazy-loaded
   into the site's shared AudioContext, pitch-shifted to the
   nearest sampled note — with a synth voice that covers the
   keys while samples load (or forever, offline).
   Input: DAW-style keybinds on desktop, multi-touch chords +
   glissando via pointer events on phones.
   ============================================================ */
import { pick } from "../core/util";
import * as MUSIC from "./music";
import * as P from "../progress";
import { openOverlay, closeOverlay, isOverlayOpen, startLoop, type LoopHandle } from "./base";
import { animate, prefersReducedMotion, EASE_OUT, SPRING } from "../fx";

interface OpenOpts {
  onClose?: () => void;
}

/* ---------------- music theory helpers ---------------- */
// semitone offsets of the white keys within an octave + which have a sharp
const WHITE_SEMIS = [0, 2, 4, 5, 7, 9, 11];
const HAS_SHARP = [true, true, false, true, true, true, false]; // C D E F G A B

/* ---------------- sprite metrics (native px) ---------------- */
const KW = 4, KH = 27; // white key sprite
const SW = 3, SH = 16; // sharp key sprite
const STRIDE = 5; // white key + 1px gap
const FELT_H = 2;
const PAD = 1; // frame margin around the strip
const DEPTH = 1; // how far a struck key sinks into the bed
const KBD_H = PAD + FELT_H + KH + DEPTH + PAD;
const ROLL_H = 12; // note roll above the keys (same px grid)
const ROLL_SPEED = 7; // sprite px per second

/* ---------------- samples ---------------- */
interface SampleDef {
  midi: number;
  base: string;
}
const SAMPLES: SampleDef[] = [
  { midi: 48, base: "assets/audio/piano/C3" },
  { midi: 54, base: "assets/audio/piano/Fs3" },
  { midi: 60, base: "assets/audio/piano/C4" },
  { midi: 66, base: "assets/audio/piano/Fs4" },
  { midi: 72, base: "assets/audio/piano/C5" },
  { midi: 78, base: "assets/audio/piano/Fs5" },
  { midi: 84, base: "assets/audio/piano/C6" },
  { midi: 90, base: "assets/audio/piano/Fs6" },
  { midi: 96, base: "assets/audio/piano/C7" },
];
const buffers: { midi: number; buf: AudioBuffer }[] = [];
let loadState: "idle" | "loading" | "samples" | "synth" = "idle";

/* ---------------- voices ---------------- */
interface Voice {
  stop(): void;
}
const active = new Map<number, Voice>();
let pianoGain: GainNode | null = null;

/* ---------------- window state ---------------- */
let loop: LoopHandle | null = null;
let onClose: (() => void) | null = null;
let baseOct = 4; // lowest visible C = C(baseOct)
let whites = 15; // 2 octaves + top C (8 on touch/narrow)
let kbd: HTMLCanvasElement | null = null;
let kctx: CanvasRenderingContext2D | null = null;
let roll: HTMLCanvasElement | null = null;
let rctx: CanvasRenderingContext2D | null = null;
let kscale = 1; // device px per sprite px (always a whole number)
let resizeHandler: (() => void) | null = null;
const down = new Set<number>(); // midis currently held (for drawing)
const press = new Map<number, number>(); // midi -> key travel 0..1 (eases toward down/up)
/* note roll: a bar grows out of a key while it is held, then floats up and fades */
interface RollNote {
  midi: number;
  x: number;
  w: number;
  sharp: boolean;
  len: number;
  off: number;
  held: boolean;
}
interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  hot: boolean;
}
const rollNotes: RollNote[] = [];
const sparks: Spark[] = [];
let rollDirty = true;
const pointers = new Map<number, number>(); // pointerId -> midi
let keyHandler: ((e: KeyboardEvent) => void) | null = null;
let keyUpHandler: ((e: KeyboardEvent) => void) | null = null;
let blurHandler: (() => void) | null = null;

const FLAVOR = [
  "The owner calls this 'his instrument.' The neighbors call it 'a situation.'",
  "Played nightly at 2am. Allegedly 'lo-fi research.'",
  "Tuned by ear. Whose ear remains an open question.",
  "Chopsticks counts. Nobody here is judging. (Alex is judging.)",
];

/* ---------------- sprites ---------------- */
const SPRITES = ["key1", "key1p", "key2", "key2p", "key3", "key3p", "key4", "key4p", "sharp", "sharpp", "felt"] as const;
type SpriteKey = (typeof SPRITES)[number];
const imgs: Partial<Record<SpriteKey, HTMLImageElement>> = {};
let imgsRequested = false;
function loadSprites(): void {
  if (imgsRequested) return;
  imgsRequested = true;
  for (const k of SPRITES) {
    const im = new Image();
    im.src = `assets/piano/${k}.png`;
    im.onload = () => drawKbd();
    imgs[k] = im;
  }
}

/* ---------------- audio ---------------- */
function ensureGain(): GainNode {
  const { ac, analyser } = MUSIC.audioGraph();
  if (!pianoGain) {
    pianoGain = ac.createGain();
    pianoGain.gain.value = 0.9;
    pianoGain.connect(analyser);
  }
  return pianoGain;
}

function ensureSamples(): void {
  if (loadState !== "idle") return;
  loadState = "loading";
  const { ac } = MUSIC.audioGraph();
  const jobs = SAMPLES.map((s) =>
    fetch(s.base + ".m4a")
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
      .catch(() => fetch(s.base + ".flac").then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status))))))
      .then((ab) => new Promise<AudioBuffer>((res, rej) => ac.decodeAudioData(ab, res, rej)))
      .then((buf) => buffers.push({ midi: s.midi, buf })),
  );
  void Promise.allSettled(jobs).then(() => {
    // under 3 decoded buffers the pitch stretch gets ugly — stay on synth
    loadState = buffers.length >= 3 ? "samples" : "synth";
    setSay(pick(FLAVOR));
  });
}

function midiFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function sampleVoice(midi: number): Voice | null {
  if (!buffers.length) return null;
  const { ac } = MUSIC.audioGraph();
  let nearest = buffers[0];
  for (const b of buffers) if (Math.abs(midi - b.midi) < Math.abs(midi - nearest.midi)) nearest = b;
  const src = ac.createBufferSource();
  src.buffer = nearest.buf;
  src.playbackRate.value = Math.pow(2, (midi - nearest.midi) / 12);
  const g = ac.createGain();
  g.gain.value = 1;
  src.connect(g);
  g.connect(ensureGain());
  src.start();
  return {
    stop() {
      const t = ac.currentTime;
      g.gain.setTargetAtTime(0, t, 0.06); // damper, not a click
      try {
        src.stop(t + 0.5);
      } catch {
        /* already stopped */
      }
    },
  };
}

function synthVoice(midi: number): Voice {
  const { ac } = MUSIC.audioGraph();
  const t = ac.currentTime;
  const freq = midiFreq(midi);
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.4, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.06, t + 1.2);
  const f = ac.createBiquadFilter();
  f.type = "lowpass";
  f.frequency.value = Math.max(800, freq * 5);
  const oscs = [-4, 4].map((cents) => {
    const o = ac.createOscillator();
    o.type = "triangle";
    o.frequency.value = freq;
    o.detune.value = cents;
    o.connect(f);
    o.start(t);
    o.stop(t + 6);
    return o;
  });
  f.connect(g);
  g.connect(ensureGain());
  // hammer thump
  const nb = ac.createBuffer(1, 600, ac.sampleRate);
  const nd = nb.getChannelData(0);
  for (let i = 0; i < nd.length; i++) nd[i] = (Math.random() * 2 - 1) * (1 - i / nd.length);
  const ns = ac.createBufferSource();
  ns.buffer = nb;
  const ng = ac.createGain();
  ng.gain.value = 0.05;
  ns.connect(ng);
  ng.connect(ensureGain());
  ns.start(t);
  return {
    stop() {
      const now = ac.currentTime;
      g.gain.cancelScheduledValues(now);
      g.gain.setTargetAtTime(0.0001, now, 0.05);
      for (const o of oscs) {
        try {
          o.stop(now + 0.4);
        } catch {
          /* already stopped */
        }
      }
    },
  };
}

function noteOn(midi: number): void {
  if (down.has(midi)) noteOff(midi); // re-strike
  const v = (loadState === "samples" ? sampleVoice(midi) : null) ?? synthVoice(midi);
  active.set(midi, v);
  down.add(midi);
  P.inc("pianoNotes");
  if (!press.has(midi)) press.set(midi, 0);
  const k = keyRect(midi);
  if (k) {
    rollNotes.push({ midi, x: k.x, w: k.w, sharp: k.sharp, len: 0, off: 0, held: true });
    if (!prefersReducedMotion()) {
      for (let i = 0; i < 3; i++) {
        sparks.push({ x: k.x + k.w / 2, y: ROLL_H - 0.5, vx: (Math.random() - 0.5) * 9, vy: -(9 + Math.random() * 9), life: 0.45 + Math.random() * 0.2, hot: k.sharp });
      }
    }
  }
  drawKbd();
}
function noteOff(midi: number): void {
  const v = active.get(midi);
  if (v) {
    v.stop();
    active.delete(midi);
  }
  down.delete(midi);
  for (const n of rollNotes) if (n.midi === midi) n.held = false;
  drawKbd();
}
function releaseAll(): void {
  for (const [, v] of active) v.stop();
  active.clear();
  down.clear();
  pointers.clear();
  for (const n of rollNotes) n.held = false;
  drawKbd();
}

/* ---------------- keyboard geometry ---------------- */
function midiOfWhite(i: number): number {
  return (baseOct + 1 + Math.floor(i / 7)) * 12 + WHITE_SEMIS[i % 7];
}
/** Sharp on the boundary between white i and i+1 (or null). */
function sharpAfter(i: number): number | null {
  if (i >= whites - 1) return null;
  return HAS_SHARP[i % 7] ? midiOfWhite(i) + 1 : null;
}
function kbdNativeW(): number {
  return whites * STRIDE - 1 + PAD * 2;
}

/** Where a note sits on the strip (sprite px), or null if it is off the visible keys. */
function keyRect(midi: number): { x: number; w: number; sharp: boolean } | null {
  for (let i = 0; i < whites; i++) {
    if (midiOfWhite(i) === midi) return { x: PAD + i * STRIDE, w: KW, sharp: false };
    if (sharpAfter(i) === midi) return { x: PAD + (i + 1) * STRIDE - 2, w: SW, sharp: true };
  }
  return null;
}

/** Size both canvases to a whole number of device pixels per sprite pixel. */
function fitKbd(): void {
  if (!kbd) return;
  const wrap = kbd.closest<HTMLElement>(".pn-kbdwrap");
  if (!wrap) return;
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  const nat = kbdNativeW();
  const availW = wrap.clientWidth - 18; // the stage's bezel: 8px on the left, 10px on the right
  const availH = Math.max(150, window.innerHeight * 0.4);
  kscale = Math.max(1, Math.min(Math.floor((availW * dpr) / nat), Math.floor((availH * dpr) / KBD_H)));
  const size = (c: HTMLCanvasElement, h: number): void => {
    c.width = nat * kscale;
    c.height = h * kscale;
    c.style.width = (nat * kscale) / dpr + "px";
    c.style.height = (h * kscale) / dpr + "px";
  };
  size(kbd, KBD_H);
  if (roll) size(roll, ROLL_H);
  rollDirty = true;
  drawKbd();
}

function drawKbd(): void {
  if (!kctx || !kbd) return;
  const g = kctx, K = kscale;
  const W = kbdNativeW();
  g.setTransform(K, 0, 0, K, 0, 0); // draw in sprite px; K is whole, so every edge lands on a device pixel
  g.imageSmoothingEnabled = false;
  g.fillStyle = "#2f2b39"; // frame/gap ink
  g.fillRect(0, 0, W, KBD_H);
  const keyY = PAD + FELT_H;
  g.fillStyle = "#1a1722"; // key bed — shows as the shadow line under a raised key
  g.fillRect(PAD, keyY, W - PAD * 2, KH + DEPTH);
  const felt = imgs.felt;
  if (felt && felt.complete && felt.naturalWidth) {
    for (let x = PAD; x < W - PAD; x += felt.naturalWidth) {
      g.drawImage(felt, 0, 0, Math.min(felt.naturalWidth, W - PAD - x), FELT_H, x, PAD, Math.min(felt.naturalWidth, W - PAD - x), FELT_H);
    }
  }
  const sink = (midi: number): number => Math.round((press.get(midi) ?? 0) * DEPTH * K) / K;
  // white keys: shadow variant from which neighbors actually carry a sharp
  for (let i = 0; i < whites; i++) {
    const midi = midiOfWhite(i);
    const left = i > 0 && sharpAfter(i - 1) !== null;
    const right = sharpAfter(i) !== null;
    const variant = left && right ? "key3" : right ? "key2" : left ? "key4" : "key1";
    const held = down.has(midi);
    const img = imgs[(variant + (held ? "p" : "")) as SpriteKey];
    const x = PAD + i * STRIDE, y = keyY + sink(midi);
    if (img && img.complete && img.naturalWidth) g.drawImage(img, x, y);
    else {
      g.fillStyle = held ? "#948a75" : "#e1d2b1";
      g.fillRect(x, y, KW, KH);
    }
    if (held) {
      g.fillStyle = "rgba(231,163,62,.3)"; // a held key glows the colour of its note bar
      g.fillRect(x, y, KW, KH);
    }
  }
  // sharps over the boundaries
  for (let i = 0; i < whites - 1; i++) {
    const midi = sharpAfter(i);
    if (midi === null) continue;
    const held = down.has(midi);
    const img = imgs[held ? "sharpp" : "sharp"];
    const x = PAD + (i + 1) * STRIDE - 2, y = keyY + sink(midi); // centered on the 1px gap
    if (img && img.complete && img.naturalWidth) g.drawImage(img, x, y);
    else {
      g.fillStyle = held ? "#3b372f" : "#221e1a";
      g.fillRect(x, y, SW, SH);
    }
    if (held) {
      g.fillStyle = "rgba(232,121,79,.2)";
      g.fillRect(x, y, SW, SH);
    }
  }
}

/** The note roll: bars rise at a steady pace; device-pixel steps keep the motion smooth and the edges hard. */
function drawRoll(dt: number, still: boolean): void {
  if (!roll || !rctx) return;
  if (!rollNotes.length && !sparks.length && !rollDirty) return;
  const g = rctx, K = kscale;
  const W = roll.width, H = roll.height;
  const u = Math.max(1, Math.round(K / 3)); // the roll's own "pixel"
  g.clearRect(0, 0, W, H);
  for (let i = rollNotes.length - 1; i >= 0; i--) {
    const n = rollNotes[i];
    if (still) {
      // reduced motion: a held note is a steady block, nothing travels
      if (!n.held) {
        rollNotes.splice(i, 1);
        continue;
      }
      n.len = 3;
    } else if (n.held) n.len += ROLL_SPEED * dt;
    else n.off += ROLL_SPEED * dt;
    const bottom = H - Math.round(n.off * K);
    if (bottom <= 0) {
      rollNotes.splice(i, 1);
      continue;
    }
    const top = Math.max(0, bottom - Math.max(u * 2, Math.round(n.len * K)));
    const x = n.x * K + u, w = n.w * K - 2 * u;
    g.fillStyle = n.sharp ? "#e8794f" : "#e7a33e";
    g.fillRect(x, top, w, bottom - top);
    g.fillStyle = n.sharp ? "#f6a988" : "#f7d583"; // lit edge
    g.fillRect(x, top, u, bottom - top);
    g.fillStyle = "#fff2cf"; // bright leading cap
    g.fillRect(x, top, w, u);
  }
  for (let i = sparks.length - 1; i >= 0; i--) {
    const p = sparks[i];
    p.life -= dt;
    if (p.life <= 0 || still) {
      sparks.splice(i, 1);
      continue;
    }
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vy += 18 * dt;
    g.globalAlpha = p.life > 0.25 ? 1 : 0.55;
    g.fillStyle = p.hot ? "#f6a988" : "#fff2cf";
    g.fillRect(Math.round(p.x * K), Math.round(p.y * K), u, u);
  }
  g.globalAlpha = 1;
  if (!still) {
    // stepped fade toward the top of the display
    g.globalCompositeOperation = "destination-out";
    const bands = 6, bh = Math.ceil((H * 0.55) / bands);
    for (let b = 0; b < bands; b++) {
      g.fillStyle = `rgba(0,0,0,${((1 - b / bands) * 0.92).toFixed(3)})`;
      g.fillRect(0, b * bh, W, bh);
    }
    g.globalCompositeOperation = "source-over";
  }
  rollDirty = false;
}

/** Per-frame: ease the key travel (quick down, softer up) and advance the roll. */
function frame(dt: number): void {
  try {
    const still = prefersReducedMotion();
    let moved = false;
    for (const [midi, p] of press) {
      const target = down.has(midi) ? 1 : 0;
      let n = still ? target : p + (target - p) * (1 - Math.exp(-dt / (target ? 0.02 : 0.05)));
      if (Math.abs(target - n) < 0.03) n = target;
      if (n !== p) moved = true;
      if (n === 0 && target === 0) press.delete(midi);
      else press.set(midi, n);
    }
    if (moved) drawKbd();
    drawRoll(dt, still);
  } catch {
    /* canvas gone between frames */
  }
}

/** Map a pointer event to a midi note (sharps win in their zone), or null. */
function hitTest(e: PointerEvent): number | null {
  if (!kbd) return null;
  const r = kbd.getBoundingClientRect();
  const x = ((e.clientX - r.left) / r.width) * kbdNativeW();
  const y = ((e.clientY - r.top) / r.height) * KBD_H;
  const keyY = PAD + FELT_H;
  if (y < keyY || y > keyY + KH + DEPTH) return null;
  if (y <= keyY + SH + 1) {
    for (let i = 0; i < whites - 1; i++) {
      const midi = sharpAfter(i);
      if (midi === null) continue;
      const sx = PAD + (i + 1) * STRIDE - 1 - SW / 2 + 0.5;
      if (x >= sx - 0.5 && x <= sx + SW + 0.5) return midi;
    }
  }
  const i = Math.floor((x - PAD) / STRIDE);
  if (i < 0 || i >= whites) return null;
  return midiOfWhite(i);
}

/* ---------------- desktop key map (layout-independent e.code) ---------------- */
const CODE_OFFSET: Record<string, number> = {
  KeyA: 0, KeyW: 1, KeyS: 2, KeyE: 3, KeyD: 4, KeyF: 5, KeyT: 6, KeyG: 7, KeyY: 8, KeyH: 9,
  KeyU: 10, KeyJ: 11, KeyK: 12, KeyO: 13, KeyL: 14, KeyP: 15, Semicolon: 16, Quote: 17,
};
const codeDown = new Map<string, number>(); // code -> midi (held)

function octRange(): [number, number] {
  return whites <= 8 ? [3, 6] : [3, 5];
}
function shiftOctave(d: -1 | 1): void {
  const [lo, hi] = octRange();
  const next = Math.max(lo, Math.min(hi, baseOct + d));
  const stage = document.getElementById("pnStage");
  const still = prefersReducedMotion();
  if (next === baseOct) {
    // already at the end of the range: the keyboard leans into the stop and settles back
    if (!still) animate(stage, [{ transform: `translateX(${d * 5}px)` }, { transform: "translateX(0)" }], { duration: 320, easing: SPRING });
    return;
  }
  releaseAll();
  codeDown.clear();
  press.clear();
  baseOct = next;
  syncOct();
  drawKbd();
  if (still) return;
  // going up, the view travels right — so the keys slide in from the right, the label follows
  animate(stage, [{ transform: `translateX(${d * 14}px)` }, { transform: "translateX(0)" }], { duration: 420, easing: SPRING });
  animate(document.getElementById("pnOctLbl"), [{ transform: `translateX(${d * 8}px)`, opacity: 0 }, { transform: "translateX(0)", opacity: 1 }], { duration: 200, easing: EASE_OUT });
}
function octLabel(): string {
  return `C${baseOct}–C${baseOct + Math.floor(whites / 7)}`;
}
/** Label, range pips and the end-stop state of the two octave buttons. */
function syncOct(): void {
  const [lo, hi] = octRange();
  const lbl = document.getElementById("pnOctLbl");
  if (lbl) lbl.textContent = octLabel();
  document.querySelectorAll<HTMLElement>("#pnPips i").forEach((pip, i) => pip.classList.toggle("on", lo + i === baseOct));
  const dn = document.getElementById("pnOctDn") as HTMLButtonElement | null;
  const up = document.getElementById("pnOctUp") as HTMLButtonElement | null;
  if (dn) dn.disabled = baseOct <= lo;
  if (up) up.disabled = baseOct >= hi;
}

function setSay(t: string): void {
  const el = document.getElementById("pnSay");
  if (!el || el.textContent === t) return;
  el.textContent = t;
  if (!prefersReducedMotion()) animate(el, [{ opacity: 0, transform: "translateY(4px)" }, { opacity: 1, transform: "translateY(0)" }], { duration: 220, easing: EASE_OUT });
}

/* ---------------- open / close ---------------- */
export function open(opts?: OpenOpts): void {
  onClose = opts?.onClose ?? null;
  const touch = document.body.classList.contains("touch") || window.innerWidth < 560;
  whites = touch ? 8 : 15;
  baseOct = 4;
  loadSprites();
  ensureGain(); // resumes the shared AC (we're inside a user gesture)
  ensureSamples();
  MUSIC.duckBg();
  MUSIC.setLive(true);
  openOverlay(shell(touch));
  kbd = document.getElementById("pnKbd") as HTMLCanvasElement;
  kctx = kbd.getContext("2d");
  roll = document.getElementById("pnRoll") as HTMLCanvasElement;
  rctx = roll.getContext("2d");
  rollNotes.length = 0;
  sparks.length = 0;
  press.clear();
  fitKbd();
  resizeHandler = fitKbd;
  window.addEventListener("resize", resizeHandler);
  syncOct();
  wire();
  setSay(loadState === "loading" ? "Tuning up…" : pick(FLAVOR));
  loop = startLoop(frame);
}

export function close(): void {
  releaseAll();
  closeOverlay();
  loop?.stop();
  loop = null;
  if (keyHandler) window.removeEventListener("keydown", keyHandler);
  if (keyUpHandler) window.removeEventListener("keyup", keyUpHandler);
  if (blurHandler) {
    window.removeEventListener("blur", blurHandler);
    document.removeEventListener("visibilitychange", blurHandler);
  }
  if (resizeHandler) window.removeEventListener("resize", resizeHandler);
  keyHandler = keyUpHandler = blurHandler = resizeHandler = null;
  codeDown.clear();
  kbd = roll = null;
  kctx = rctx = null;
  rollNotes.length = 0;
  sparks.length = 0;
  press.clear();
  MUSIC.setLive(false);
  MUSIC.unduckBg();
  const fn = onClose;
  onClose = null;
  if (fn) fn();
}
export function isOpen(): boolean {
  return isOverlayOpen();
}

function shell(touch: boolean): string {
  const foot = touch
    ? "tap the keys · two thumbs welcome · ‹ › shift octaves"
    : "A S D F G H J K L ; ' white · W E T Y U O P black · Z/X octave · hold to sustain";
  const [lo, hi] = octRange();
  const pips = Array.from({ length: hi - lo + 1 }, () => "<i></i>").join("");
  return `<div class="mz-wrap pn-wrap">
      <button class="chess-x" id="pnClose" aria-label="Close">✕</button>
      <div class="jk-head pn-head">
        <div class="jk-titles">
          <div class="mz-kick">GRAND PIANO</div>
          <div class="pn-say" id="pnSay">Tuning up…</div>
        </div>
        <div class="pn-oct">
          <button class="ctl-btn ghost" id="pnOctDn" data-sfx="none" aria-label="Octave down"><i class="px-ic ic-left"></i>${touch ? "" : "<kbd>Z</kbd>"}</button>
          <span class="pn-octbox"><span class="pn-octlbl" id="pnOctLbl">${octLabel()}</span><span class="pn-pips" id="pnPips" aria-hidden="true">${pips}</span></span>
          <button class="ctl-btn ghost" id="pnOctUp" data-sfx="none" aria-label="Octave up">${touch ? "" : "<kbd>X</kbd>"}<i class="px-ic ic-right"></i></button>
        </div>
      </div>
      <div class="pn-kbdwrap"><div class="pn-stage" id="pnStage"><canvas id="pnRoll" aria-hidden="true"></canvas><canvas id="pnKbd"></canvas></div></div>
      <div class="jk-foot">${foot}</div>
    </div>`;
}

function wire(): void {
  (document.getElementById("pnClose") as HTMLElement).onclick = close;
  (document.getElementById("pnOctDn") as HTMLElement).onclick = () => shiftOctave(-1);
  (document.getElementById("pnOctUp") as HTMLElement).onclick = () => shiftOctave(1);

  // ---- desktop keys ----
  keyHandler = (e: KeyboardEvent): void => {
    if (e.repeat) return;
    if (e.key === "Escape") {
      close();
      return;
    }
    if (e.code === "KeyZ") {
      shiftOctave(-1);
      return;
    }
    if (e.code === "KeyX") {
      shiftOctave(1);
      return;
    }
    const off = CODE_OFFSET[e.code];
    if (off === undefined) return;
    e.preventDefault();
    const midi = (baseOct + 1) * 12 + off;
    if (midi > (baseOct + 1 + Math.floor(whites / 7)) * 12) return; // beyond visible top C
    if (codeDown.has(e.code)) return;
    codeDown.set(e.code, midi);
    noteOn(midi);
  };
  keyUpHandler = (e: KeyboardEvent): void => {
    const midi = codeDown.get(e.code);
    if (midi !== undefined) {
      codeDown.delete(e.code);
      noteOff(midi);
    }
  };
  window.addEventListener("keydown", keyHandler);
  window.addEventListener("keyup", keyUpHandler);

  // ---- pointers: chords (one note per finger) + glissando ----
  kbd!.addEventListener("pointerdown", (e) => {
    const midi = hitTest(e);
    if (midi === null) return;
    try {
      kbd!.setPointerCapture(e.pointerId);
    } catch {
      /* not capturable */
    }
    pointers.set(e.pointerId, midi);
    noteOn(midi);
    e.preventDefault();
  });
  kbd!.addEventListener("pointermove", (e) => {
    if (!pointers.has(e.pointerId)) return;
    const midi = hitTest(e);
    const cur = pointers.get(e.pointerId)!;
    if (midi !== null && midi !== cur) {
      noteOff(cur);
      pointers.set(e.pointerId, midi);
      noteOn(midi);
    }
    e.preventDefault();
  });
  const lift = (e: PointerEvent): void => {
    const midi = pointers.get(e.pointerId);
    if (midi !== undefined) {
      pointers.delete(e.pointerId);
      noteOff(midi);
    }
  };
  kbd!.addEventListener("pointerup", lift);
  kbd!.addEventListener("pointercancel", lift);

  // no stuck notes when the tab loses focus mid-chord
  blurHandler = (): void => {
    if (document.visibilityState === "hidden" || !document.hasFocus()) {
      releaseAll();
      codeDown.clear();
    }
  };
  window.addEventListener("blur", blurHandler);
  document.addEventListener("visibilitychange", blurHandler);
}
