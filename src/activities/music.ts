/* ============================================================
   MUSIC — a persistent jukebox engine + two separate windows
     • Jukebox  (opens from the speaker) — sets the site-wide track.
     • Beat Pad (opens from Alex / DJ)    — tap sequencer.
   The chosen jukebox track becomes the background music for the whole
   site and KEEPS PLAYING after the jukebox window is closed. The beat
   pad ducks (fades out) that music while it's open and fades it back
   in when it closes, so the two never fight.
   ============================================================ */
import { CONTENT as C } from "../content";
import { asset } from "../asset";
import { drawPortraitFrame } from "../sprites";
import * as P from "../progress";
import { serializePattern, parsePattern, BPM_MIN, BPM_MAX } from "./beat-util";
import { openOverlay, closeOverlay, isOverlayOpen, startLoop, type LoopHandle } from "./base";
import * as SFX from "../sfx";
import { MUSIC_MIX, trackGain } from "../sfx-mix";
import { uiSound, animate, prefersReducedMotion, EASE_OUT, SPRING } from "../fx";

interface OpenOpts {
  onClose?: () => void;
}

/* ---------- persistent audio engine (survives window open/close) -------- */
let ac: AudioContext | null = null;
let analyser: AnalyserNode | null = null;
let data: Uint8Array<ArrayBuffer> | null = null; // shared Web Audio graph
let bgAudio: HTMLAudioElement | null = null;
let bgSrc: MediaElementAudioSourceNode | null = null; // current background <audio> + nodes
let bgGain: GainNode | null = null;
let curTrack = -1;
let playing = false; // jukebox state
let muted = false; // global (header) mute
let padDuck = false; // beat pad ducking the bg music
let underTalk = false; // somebody talks: the bg music steps back
let fadeRAF = 0; // in-flight volume fade

let onChange: (() => void) | null = null; // open window live-sync

/* ---------- jukebox window state ---------- */
let jkLoop: LoopHandle | null = null;
let jkClose: (() => void) | null = null;
let jkKey: ((e: KeyboardEvent) => void) | null = null;

/* ---------- step sequencer window state ---------- */
let bpLoop: LoopHandle | null = null;
let bpClose: (() => void) | null = null;
let bpKey: ((e: KeyboardEvent) => void) | null = null;
const padCols = 8;
let drumPattern: boolean[][] = [];
let keyPattern: boolean[][] = [];
let step = 0;
let bpm = 110;
let padPlaying = false;
let bpSayUntil = 0;
let bpSayText = "";
let bpT = 0;
const PAD_LS_KEY = "beatPad1"; // auto-saved patterns + bpm (v2)

/* ---------- melodic rows (C-major pentatonic, high to low) ----------
   The classic two-section grid sequencer: KEYS on top, DRUMS below. */
const KEYS: { label: string; freq: number }[] = [
  { label: "C5", freq: 523.25 },
  { label: "A4", freq: 440 },
  { label: "G4", freq: 392 },
  { label: "E4", freq: 329.63 },
  { label: "D4", freq: 293.66 },
  { label: "C4", freq: 261.63 },
  { label: "A3", freq: 220 },
  { label: "G3", freq: 196 },
];

/* ---------- drum kit (CC0 one-shots from VCSL, synth fallback) ----------
   Rows top -> bottom. Samples lazy-load on first open; any row whose file
   fails to fetch/decode keeps its synthesized voice forever. */
interface DrumDef {
  key: string;
  label: string;
  file: string;
  /** Evens out the recordings: the shaker is recorded 25 dB quieter than the snare. */
  gain: number;
  synth(when: number): void;
}
const KIT: DrumDef[] = [
  { key: "shaker", label: "SHK", file: asset("assets/audio/drums/shaker.wav"), gain: 6, synth: (w) => synthNoise(w, 5000, "bandpass", 0.12, 0.1) },
  { key: "openhat", label: "OHH", file: asset("assets/audio/drums/openhat.wav"), gain: 1.25, synth: (w) => synthNoise(w, 7000, "highpass", 0.4, 0.12) },
  { key: "hat", label: "HAT", file: asset("assets/audio/drums/hat.wav"), gain: 1.35, synth: (w) => synthNoise(w, 7000, "highpass", 0.06, 0.14) },
  { key: "snare", label: "SNR", file: asset("assets/audio/drums/snare.wav"), gain: 0.9, synth: synthSnare },
  { key: "kick", label: "KCK", file: asset("assets/audio/drums/kick.wav"), gain: 3, synth: synthKick },
];
const drumBufs: (AudioBuffer | null)[] = KIT.map(() => null);
let drumsRequested = false;
let drumGain: GainNode | null = null;
let lastOpenHat: AudioBufferSourceNode | null = null;

function ensureDrumGraph(): void {
  ensureAC();
  if (!drumGain) {
    drumGain = ac!.createGain();
    drumGain.gain.value = 0.9; // (a saved beat is taken from here)
    const lift = ac!.createGain();
    lift.gain.value = MUSIC_MIX.pad;
    drumGain.connect(lift);
    lift.connect(analyser!); // same graph as everything else (iOS-safe)
  }
}
function loadDrums(): void {
  if (drumsRequested) return;
  drumsRequested = true;
  ensureDrumGraph();
  KIT.forEach((d, i) => {
    fetch(d.file)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
      .then((ab) => new Promise<AudioBuffer>((res, rej) => ac!.decodeAudioData(ab, res, rej)))
      .then((buf) => {
        drumBufs[i] = buf;
      })
      .catch(() => {
        /* row stays on synth */
      });
  });
}
/** Trigger row `r` at AudioContext time `when` (sample if loaded, else synth). */
function hit(r: number, when: number): void {
  ensureDrumGraph();
  const d = KIT[r];
  const buf = drumBufs[r];
  if (!buf) {
    d.synth(when);
    return;
  }
  const src = ac!.createBufferSource();
  src.buffer = buf;
  const g = ac!.createGain();
  g.gain.value = d.gain;
  src.connect(g);
  g.connect(drumGain!);
  // closed hat chokes the open hat, like a real hi-hat pedal
  if (d.key === "hat" && lastOpenHat) {
    try {
      lastOpenHat.stop(when);
    } catch {
      /* already stopped */
    }
    lastOpenHat = null;
  }
  if (d.key === "openhat") lastOpenHat = src;
  src.start(when);
}

/** Trigger melodic row `r` at time `when` — a soft kalimba-ish pluck. */
function hitKey(r: number, when: number): void {
  ensureDrumGraph();
  const freq = KEYS[r].freq;
  const g = ac!.createGain();
  g.gain.setValueAtTime(0.0001, when);
  g.gain.exponentialRampToValueAtTime(0.16, when + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, when + 0.45);
  const f = ac!.createBiquadFilter();
  f.type = "lowpass";
  f.frequency.value = freq * 4;
  [-5, 5].forEach((cents) => {
    const o = ac!.createOscillator();
    o.type = "triangle";
    o.frequency.value = freq;
    o.detune.value = cents;
    o.connect(f);
    o.start(when);
    o.stop(when + 0.5);
  });
  f.connect(g);
  g.connect(drumGain!); // through the same bus so recordings include the melody
}

// ---- synth kit (also the offline fallback) ----
let noiseBuf: AudioBuffer | null = null;
function noise(): AudioBuffer {
  if (!noiseBuf) {
    noiseBuf = ac!.createBuffer(1, ac!.sampleRate, ac!.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  return noiseBuf;
}
function synthNoise(when: number, freq: number, type: BiquadFilterType, dur: number, vol: number): void {
  const src = ac!.createBufferSource();
  src.buffer = noise();
  const f = ac!.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  const g = ac!.createGain();
  g.gain.setValueAtTime(vol, when);
  g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
  src.connect(f);
  f.connect(g);
  g.connect(drumGain!);
  src.start(when);
  src.stop(when + dur + 0.02);
}
function synthKick(when: number): void {
  const o = ac!.createOscillator(), g = ac!.createGain();
  o.type = "sine";
  o.frequency.setValueAtTime(150, when);
  o.frequency.exponentialRampToValueAtTime(48, when + 0.12);
  g.gain.setValueAtTime(0.55, when);
  g.gain.exponentialRampToValueAtTime(0.0001, when + 0.35);
  o.connect(g);
  g.connect(drumGain!);
  o.start(when);
  o.stop(when + 0.36);
}
function synthSnare(when: number): void {
  synthNoise(when, 1800, "bandpass", 0.2, 0.25);
  const o = ac!.createOscillator(), g = ac!.createGain();
  o.type = "triangle";
  o.frequency.value = 190;
  g.gain.setValueAtTime(0.18, when);
  g.gain.exponentialRampToValueAtTime(0.0001, when + 0.1);
  o.connect(g);
  g.connect(drumGain!);
  o.start(when);
  o.stop(when + 0.11);
}

const AudioCtor: typeof AudioContext =
  window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

function ensureAC(): AudioContext {
  if (!ac) {
    ac = new AudioCtor();
    analyser = ac.createAnalyser();
    analyser.fftSize = 128;
    data = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
    // master gain for the background track. iOS Safari ignores
    // HTMLMediaElement.volume (hardware-controlled), so all volume, ducking and
    // muting must go through a Web Audio GainNode instead.
    // graph: bgSrc -> bgGain -> analyser -> out -> destination
    // (beat-pad blips connect straight to the analyser, so they're never ducked;
    // `out` comes after it, so the visualizer does not shrink with the volume)
    bgGain = ac.createGain();
    bgGain.gain.value = 0;
    bgGain.connect(analyser);
    const out = ac.createGain();
    out.gain.value = MUSIC_MIX.out;
    analyser.connect(out);
    out.connect(ac.destination);
  }
  if (ac.state === "suspended") void ac.resume();
  return ac;
}

function clearFade(): void {
  if (fadeRAF) {
    cancelAnimationFrame(fadeRAF);
    fadeRAF = 0;
  }
}
// ramp bgAudio.volume -> target over ms, then run cb
function fadeTo(target: number, ms: number, cb?: () => void): void {
  clearFade();
  if (!bgGain) {
    if (cb) cb();
    return;
  }
  const from = bgGain.gain.value,
    t0 = performance.now();
  const tick = (now: number): void => {
    const k = Math.min(1, (now - t0) / Math.max(1, ms));
    try {
      bgGain!.gain.value = Math.max(0, Math.min(1, from + (target - from) * k));
    } catch {
      /* node gone mid-fade */
    }
    if (k < 1) fadeRAF = requestAnimationFrame(tick);
    else {
      fadeRAF = 0;
      if (cb) cb();
    }
  };
  fadeRAF = requestAnimationFrame(tick);
}

/** What the background music plays at now. */
function bgLevel(): number {
  if (muted || padDuck || curTrack < 0) return 0;
  return trackGain(C.tracks[curTrack].lufs) * (underTalk ? MUSIC_MIX.underTalk : 1);
}

// play track i as the looping, site-wide background music
function playTrack(i: number): void {
  ensureAC();
  if (i < 0 || i >= C.tracks.length) return;
  if (curTrack === i && playing) return; // already on it
  clearFade();
  if (bgAudio) {
    bgAudio.pause();
    try {
      bgSrc?.disconnect();
    } catch {
      /* already disconnected */
    }
    bgAudio = null;
    bgSrc = null;
  }
  curTrack = i;
  playing = true;
  P.inc("tracksPlayed");
  P.flag(`track_${C.tracks[i].name}`);
  bgAudio = new Audio(C.tracks[i].file);
  bgAudio.crossOrigin = "anonymous";
  bgAudio.loop = true;
  // volume is driven entirely by bgGain (see ensureAC): leave the element at 1
  try {
    bgSrc = ac!.createMediaElementSource(bgAudio);
    bgSrc.connect(bgGain!);
  } catch {
    /* source already created for this element */
  }
  bgGain!.gain.value = 0;
  void bgAudio.play().catch(() => {});
  fadeTo(bgLevel(), 450);
  emit();
}
export function stop(): void {
  clearFade();
  playing = false;
  if (bgAudio) {
    bgAudio.pause();
    bgAudio.currentTime = 0;
  }
  emit();
}
function toggleTrack(i: number): void {
  if (curTrack === i && playing) stop();
  else playTrack(i);
}

// ducking: fade the music out while something else plays its own (the beat pad
// here, the piano, a live site in the projects window), back in after it closes.
export function duckBg(): void {
  padDuck = true;
  if (bgAudio && playing) fadeTo(bgLevel(), 340);
}
export function unduckBg(): void {
  if (!padDuck) return;
  padDuck = false;
  if (bgAudio && playing) fadeTo(bgLevel(), 750);
}
/** Somebody starts or ends a talk: the music steps back for as long as it is open. */
export function stepBack(on: boolean): void {
  underTalk = on;
  if (bgAudio && playing) fadeTo(bgLevel(), on ? 260 : 900);
}
const duckForPad = duckBg;
const unduckAfterPad = unduckBg;

/* ---- shared audio graph (other activities plug into the same
       AudioContext + analyser so the visualizer reacts to them too) ---- */
let extLive = false; // a non-jukebox instrument (piano) is currently sounding
export function audioGraph(): { ac: AudioContext; analyser: AnalyserNode } {
  ensureAC();
  return { ac: ac!, analyser: analyser! };
}
/** Mark an external instrument as live so level()/the visualizer read the analyser. */
export function setLive(on: boolean): void {
  extLive = on;
}
/** Draw the shared warm-gold visualizer into any canvas (piano reuses it). */
export function drawVizTo(cnv: HTMLCanvasElement | null): void {
  drawViz(cnv);
}

// global mute (header sound button)
export function setMuted(m: boolean): void {
  muted = !!m;
  SFX.setMuted(muted); // the header mute silences UI/game samples too
  if (muted || (bgAudio && playing)) fadeTo(bgLevel(), muted ? 240 : 400);
}

// state queries
export function isPlaying(): boolean {
  return playing;
}
/** Name of the track currently playing site-wide, or null. (NPC reactions use this.) */
export function nowPlaying(): string | null {
  return playing && curTrack >= 0 ? C.tracks[curTrack].name : null;
}
export function isAudible(): boolean {
  return playing && !padDuck && !muted;
} // drives speaker anim
function vizData(): Uint8Array<ArrayBuffer> | null {
  if (analyser && data) {
    analyser.getByteFrequencyData(data);
    return data;
  }
  return null;
}
export function level(): number {
  // 0..1 overall amplitude
  if (!isAudible() && !padPlaying && !extLive) return 0;
  const d = vizData();
  if (!d) return 0;
  let s = 0;
  for (let i = 0; i < d.length; i++) s += d[i];
  return s / d.length / 255;
}

function emit(): void {
  if (onChange) onChange();
}

/* ---- shared visualiser: an LED level meter on a chunky pixel grid ----
   One "art pixel" is 2–3 CSS px, snapped to whole device pixels, so every
   segment edge is crisp at any zoom. Bars attack fast and release on an eased
   curve; a cream peak cap holds for a moment, then drops under gravity. */
const VZ = { barW: 5, gapX: 1, segH: 2, gapY: 1, pad: 2 }; // art pixels
const VZ_RAMP = ["#b9641f", "#cb7623", "#da8a2a", "#e7a33e", "#eeb450", "#f3c566", "#f7d583", "#f9e2a0"]; // bottom -> top
const VZ_HOT = "#ef7b5c"; // the top row
const VZ_CAP = "#fff2cf";
const VZ_OFF = "rgba(255,214,150,0.07)";
const VZ_SHINE = "rgba(255,255,255,0.2)";
interface VizState {
  w: number;
  h: number;
  u: number; // device px per art pixel
  n: number; // bars
  rows: number; // segments per bar
  x0: number;
  y0: number;
  vals: Float32Array;
  peaks: Float32Array;
  hold: Float32Array;
  vel: Float32Array;
  t: number;
}
const vizStates = new WeakMap<HTMLCanvasElement, VizState>();
/** Size the bitmap to the canvas' real pixels and lay the bar grid out on it. */
function vizLayout(cnv: HTMLCanvasElement): VizState | null {
  const cw = cnv.clientWidth, ch = cnv.clientHeight;
  if (!cw || !ch) return null;
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  const w = Math.round(cw * dpr), h = Math.round(ch * dpr);
  let s = vizStates.get(cnv);
  if (s && s.w === w && s.h === h) return s;
  cnv.width = w;
  cnv.height = h;
  const u = Math.max(1, Math.round((cw >= 480 ? 3 : 2) * dpr));
  const aw = Math.floor(w / u), ah = Math.floor(h / u);
  const n = Math.max(4, Math.floor((aw - VZ.pad * 2 + VZ.gapX) / (VZ.barW + VZ.gapX)));
  const rows = Math.max(3, Math.floor((ah - VZ.pad * 2 + VZ.gapY) / (VZ.segH + VZ.gapY)));
  const usedW = (n * (VZ.barW + VZ.gapX) - VZ.gapX) * u;
  const usedH = (rows * (VZ.segH + VZ.gapY) - VZ.gapY) * u;
  s = {
    w, h, u, n, rows,
    x0: Math.floor((w - usedW) / 2),
    y0: Math.floor((h - usedH) / 2),
    vals: new Float32Array(n),
    peaks: new Float32Array(n),
    hold: new Float32Array(n),
    vel: new Float32Array(n),
    t: 0,
  };
  vizStates.set(cnv, s);
  return s;
}
function drawViz(cnv: HTMLCanvasElement | null): void {
  if (!cnv) return;
  const s = vizLayout(cnv);
  const g = s ? cnv.getContext("2d") : null;
  if (!s || !g) return;
  const now = performance.now();
  const dt = s.t ? Math.min(0.05, (now - s.t) / 1000) : 0.016;
  s.t = now;
  const arr = isAudible() || padPlaying || extLive ? vizData() : null;
  const still = prefersReducedMotion();
  const { u, n, rows } = s;
  const bw = VZ.barW * u, px = (VZ.barW + VZ.gapX) * u;
  const sh = VZ.segH * u, py = (VZ.segH + VZ.gapY) * u;
  // Music piles its energy into the lowest few bins, so the bars read the
  // spectrum on a curve (more bars for the low end, interpolated between bins)
  // with a gentle treble tilt — the meter fills its width instead of one corner.
  const span = arr ? arr.length * 0.66 : 0;
  g.clearRect(0, 0, s.w, s.h);
  g.globalAlpha = arr ? 1 : 0.55;
  for (let i = 0; i < n; i++) {
    let target: number;
    if (arr) {
      const f = Math.pow(i / Math.max(1, n - 1), 1.7) * (span - 1);
      const a = Math.floor(f), t = f - a;
      const raw = (arr[a] * (1 - t) + arr[Math.min(arr.length - 1, a + 1)] * t) / 255;
      target = Math.min(1, Math.pow(raw, 1.3) * (0.86 + (i / n) * 0.45));
    } else {
      // idle: a slow swell rolling across the meter (held flat under reduced motion)
      target = still ? 0.12 : 0.1 + 0.24 * (0.5 + 0.5 * Math.sin(now / 620 + i * 0.42));
    }
    const v = s.vals[i];
    s.vals[i] = v + (target - v) * Math.min(1, dt * (target > v ? 30 : 7));
    const lvl = s.vals[i] * rows;
    const lit = Math.max(1, Math.round(lvl));
    if (lvl >= s.peaks[i]) {
      s.peaks[i] = lvl;
      s.hold[i] = 0.3;
      s.vel[i] = 0;
    } else if (s.hold[i] > 0) s.hold[i] -= dt;
    else {
      s.vel[i] += dt * rows * 7;
      s.peaks[i] = Math.max(lvl, s.peaks[i] - s.vel[i] * dt);
    }
    const x = s.x0 + i * px;
    for (let r = 0; r < rows; r++) {
      const y = s.y0 + (rows - 1 - r) * py;
      if (r < lit) {
        g.fillStyle =
          arr && rows > 5 && r === rows - 1
            ? VZ_HOT
            : VZ_RAMP[Math.min(VZ_RAMP.length - 1, Math.floor((r / Math.max(1, rows - 1)) * VZ_RAMP.length))];
        g.fillRect(x, y, bw, sh);
        g.fillStyle = VZ_SHINE; // one art pixel of bevel along the top of each segment
        g.fillRect(x, y, bw, u);
      } else {
        g.fillStyle = VZ_OFF;
        g.fillRect(x, y, bw, sh);
      }
    }
    const pr = Math.min(rows - 1, Math.round(s.peaks[i]));
    if (arr && pr >= lit) {
      g.fillStyle = VZ_CAP;
      g.fillRect(x, s.y0 + (rows - 1 - pr) * py + sh - u, bw, u);
    }
  }
  g.globalAlpha = 1;
}

/* ====================== track preloading ============================= */
// The first time the jukebox opens, fetch the opening of every track (its header
// and first moments: preload "metadata"), so picking one starts at once and the
// rest streams while it plays. Fetching whole tracks ahead (~35 MB for the set)
// held the visitor's connection for minutes on a slow line and burnt mobile data
// for songs nobody picked. With data saver on, a track is fetched only when picked.
let tracksPreloaded = false;
const trackWarmers: HTMLAudioElement[] = [];
export function preloadTracks(): void {
  if (tracksPreloaded) return;
  tracksPreloaded = true;
  if ((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return;
  for (const t of C.tracks) {
    const a = new Audio();
    a.preload = "metadata";
    a.src = t.file; // begins fetching into the browser cache
    trackWarmers.push(a); // keep a ref so it isn't GC'd mid-fetch
  }
}

/* ====================== JUKEBOX WINDOW ==================================
   A record deck: the vinyl spins while a track plays, the tonearm swings in,
   the speakers pump with the level, and the lit row glides down the list. */
let jkResize: (() => void) | null = null;
let jkSpkT = 0; // speaker frame clock (runs faster when it's loud)
let jkAvg = 0; // slow-moving level, to spot the beats above it
let jkSpkFrame = -1;
let jkThump = false;
let jkSec = -2; // last whole second shown on the LCD clock
let jkBarV = 0; // last progress-rail fill
let jkSwapTimer: ReturnType<typeof setTimeout> | null = null;
let jkWasTrack = -1;
let jkWasPlaying = false;

export function openJukebox(opts?: OpenOpts): void {
  jkClose = opts?.onClose ?? null;
  ensureAC();
  preloadTracks(); // warm all tracks so picking one is instant
  openOverlay(jukeboxShell(), closeJukebox);
  buildJukeTracks();
  onChange = () => refreshJuke(false);
  (document.getElementById("jkClose") as HTMLElement).onclick = closeJukebox;
  (document.getElementById("jkStop") as HTMLElement).onclick = () => stop();
  jkKey = (e: KeyboardEvent): void => {
    if (e.key === "Escape") closeJukebox();
  };
  window.addEventListener("keydown", jkKey);
  jkResize = () => placeGlide(false);
  window.addEventListener("resize", jkResize);
  jkSpkFrame = -1;
  jkSec = -2;
  SFX.preload(["music-needle"]);
  jkLoop = startLoop(jukeStep);
}
export function closeJukebox(): void {
  closeOverlay();
  jkLoop?.stop();
  jkLoop = null;
  onChange = null;
  if (jkKey) {
    window.removeEventListener("keydown", jkKey);
    jkKey = null;
  }
  if (jkResize) {
    window.removeEventListener("resize", jkResize);
    jkResize = null;
  }
  if (jkSwapTimer) clearTimeout(jkSwapTimer);
  jkSwapTimer = null;
  const fn = jkClose;
  jkClose = null;
  if (fn) fn();
  // music keeps playing — intentionally NOT stopped here
}
function jukeboxShell(): string {
  return `<div class="mz-wrap jk-wrap">
      <button class="chess-x" id="jkClose" aria-label="Close">✕</button>
      <div class="jk-head">
        <div class="mz-kick">JUKEBOX</div>
        <button class="ctl-btn ghost jk-stop" id="jkStop"><i class="px-stop"></i>Stop</button>
      </div>
      <div class="jk-deck" id="jkDeck">
        <div class="jk-spk" aria-hidden="true"><i></i></div>
        <div class="jk-tt" aria-hidden="true"><div class="jk-disc"><i></i></div><div class="jk-arm"><i></i></div></div>
        <div class="jk-lcd">
          <div class="jk-lcd-top"><span class="jk-led"></span><span id="jkState">STANDBY</span><span class="jk-idx" id="jkIdx"></span></div>
          <div class="jk-now" id="jkNow" aria-live="polite"></div>
          <div class="jk-prog"><span class="jk-time" id="jkTime">--:--</span><span class="jk-rail"><i id="jkBar"></i></span></div>
        </div>
        <div class="jk-spk r" aria-hidden="true"><i></i></div>
      </div>
      <canvas id="jkViz" class="mz-viz"></canvas>
      <div class="jk-tracks" id="jkTracks"></div>
    </div>`;
}
function buildJukeTracks(): void {
  const wrap = document.getElementById("jkTracks")!;
  wrap.innerHTML =
    `<span class="jk-glide" aria-hidden="true"></span>` +
    C.tracks
      .map(
        (t, i) =>
          `<button class="jk-track" data-i="${i}"><span class="jk-lead"><span class="jk-num">${String(i + 1).padStart(2, "0")}</span><span class="mz-eq" aria-hidden="true"><i></i><i></i><i></i><i></i></span></span><span class="mz-tn">${t.name}</span></button>`,
      )
      .join("");
  wrap.querySelectorAll<HTMLElement>(".jk-track").forEach((b) => (b.onclick = () => toggleTrack(+b.getAttribute("data-i")!)));
  refreshJuke(true);
  // opened mid-song: bring the playing row into view (inside the list only)
  const row = playing ? wrap.querySelector<HTMLElement>(`.jk-track[data-i="${curTrack}"]`) : null;
  if (row) {
    const over = row.offsetTop + row.offsetHeight - (wrap.scrollTop + wrap.clientHeight);
    if (over > 0) wrap.scrollTop += over + 8;
    else if (row.offsetTop < wrap.scrollTop) wrap.scrollTop = row.offsetTop - 8;
  }
}
/** Slide the lit pill behind the playing row (it only glides row-to-row). */
function placeGlide(glide: boolean): void {
  const wrap = document.getElementById("jkTracks");
  const pill = wrap?.querySelector<HTMLElement>(".jk-glide");
  if (!wrap || !pill) return;
  const row = playing && curTrack >= 0 ? wrap.querySelector<HTMLElement>(`.jk-track[data-i="${curTrack}"]`) : null;
  if (!row) {
    pill.classList.remove("show");
    return;
  }
  const travel = glide && pill.classList.contains("show") && !prefersReducedMotion();
  if (!travel) pill.style.transition = "none"; // appearing: land in place, just fade in
  pill.style.width = row.offsetWidth + "px";
  pill.style.height = row.offsetHeight + "px";
  pill.style.transform = `translate(${row.offsetLeft}px,${row.offsetTop}px)`;
  if (!travel) {
    void pill.offsetWidth;
    pill.style.transition = "";
  }
  pill.classList.add("show");
}
/** Swap the LCD title: the old name slides up and out, the new one rises in. */
function setNow(text: string): void {
  const box = document.getElementById("jkNow");
  if (!box) return;
  const cur = box.querySelector<HTMLElement>(".jk-now-line:not(.out)");
  if (cur && cur.textContent === text) return;
  if (cur) {
    if (prefersReducedMotion()) cur.remove();
    else {
      cur.classList.add("out");
      setTimeout(() => cur.remove(), 240);
    }
  }
  const line = document.createElement("span");
  line.className = "jk-now-line" + (cur ? " in" : "");
  line.textContent = text;
  box.appendChild(line);
}
function refreshJuke(initial: boolean): void {
  const on = playing && curTrack >= 0;
  setNow(on ? C.tracks[curTrack].name : "Pick a record");
  const st = document.getElementById("jkState");
  if (st) st.textContent = on ? "NOW PLAYING" : "STANDBY";
  const idx = document.getElementById("jkIdx");
  if (idx) idx.textContent = on ? `${String(curTrack + 1).padStart(2, "0")}/${String(C.tracks.length).padStart(2, "0")}` : "";
  document.querySelectorAll<HTMLElement>(".jk-track").forEach((b, i) => {
    const lit = i === curTrack && playing;
    b.classList.toggle("on", lit);
    b.setAttribute("aria-pressed", String(lit));
  });
  const deck = document.getElementById("jkDeck");
  deck?.classList.toggle("playing", on);
  const sb = document.getElementById("jkStop") as HTMLButtonElement | null;
  if (sb) {
    sb.classList.toggle("show", on);
    sb.tabIndex = on ? 0 : -1;
  }
  placeGlide(!initial);
  if (!initial) {
    if (on && (!jkWasPlaying || jkWasTrack !== curTrack)) {
      uiSound("music-needle", { volume: 0.4, jitter: 0.05 });
      if (jkWasPlaying && deck) {
        // changing records: the arm lifts off, then drops back on the new one
        deck.classList.add("swap");
        if (jkSwapTimer) clearTimeout(jkSwapTimer);
        jkSwapTimer = setTimeout(() => deck.classList.remove("swap"), 300);
      }
    }
  }
  jkWasPlaying = on;
  jkWasTrack = curTrack;
  jkSec = -2; // redraw the clock now
}
function clock(sec: number): string {
  const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}
function jukeStep(dt: number): void {
  try {
    drawViz(document.getElementById("jkViz") as HTMLCanvasElement | null);
    const deck = document.getElementById("jkDeck");
    if (!deck) return;
    // speakers: the cone frames cycle with the music and the cabinet hops on the beats
    const audible = isAudible();
    const lv = audible ? level() : 0;
    jkAvg += (lv - jkAvg) * Math.min(1, dt * 2.5);
    const still = prefersReducedMotion();
    if (audible && !still) jkSpkT += dt * (5 + lv * 14);
    const frame = audible && !still ? Math.floor(jkSpkT) % 3 : 0;
    const thump = audible && !still && lv > jkAvg * 1.1 + 0.012;
    if (frame !== jkSpkFrame || thump !== jkThump) {
      jkSpkFrame = frame;
      jkThump = thump;
      deck.querySelectorAll<HTMLElement>(".jk-spk").forEach((el) => {
        el.style.setProperty("--f", String(frame));
        el.classList.toggle("thump", thump);
      });
    }
    // LCD clock + progress rail (read-only peek at the playing element)
    const sec = playing && bgAudio ? Math.floor(bgAudio.currentTime) : -1;
    if (sec !== jkSec) {
      jkSec = sec;
      const tm = document.getElementById("jkTime");
      if (tm) tm.textContent = sec < 0 ? "--:--" : clock(sec);
      const bar = document.getElementById("jkBar");
      const dur = bgAudio && isFinite(bgAudio.duration) ? bgAudio.duration : 0;
      if (bar) {
        const v = sec < 0 || !dur ? 0 : Math.min(1, sec / dur);
        bar.style.transition = v < jkBarV ? "none" : ""; // a new record starts from zero, it doesn't rewind
        bar.style.transform = `scaleX(${v.toFixed(4)})`;
        jkBarV = v;
      }
    }
  } catch {
    /* window gone between frames */
  }
}

/* ====================== BEAT PAD WINDOW ================================= */
export function openBeatpad(opts?: OpenOpts): void {
  bpClose = opts?.onClose ?? null;
  ensureAC();
  loadDrums(); // lazy: kit samples fetch on first open only
  openOverlay(beatpadShell(), closeBeatpad);
  duckForPad(); // fade the jukebox music out
  buildPad(true); // hydrate the auto-saved pattern
  wireBeat();
  bpSay("Welcome to the booth. Tap out something filthy. ;)");
  bpT = 0;
  bpLoop = startLoop(beatStep);
}
export function closeBeatpad(): void {
  cancelRecording();
  stopPad();
  unduckAfterPad(); // fade the jukebox music back in
  closeOverlay();
  bpLoop?.stop();
  bpLoop = null;
  if (bpKey) {
    window.removeEventListener("keydown", bpKey);
    bpKey = null;
  }
  const fn = bpClose;
  bpClose = null;
  if (fn) fn();
}
function beatpadShell(): string {
  return `<div class="mz-wrap bp-wrap">
      <button class="chess-x" id="bpClose" aria-label="Close">✕</button>
      <div class="mz-head">
        <div class="mz-djs">
          <div class="mz-dj"><canvas id="mzPortA" width="64" height="64"></canvas><span>Alex</span></div>
          <div class="mz-dj"><canvas id="mzPortD" width="64" height="64"></canvas><span>DJ</span></div>
        </div>
        <div class="mz-title"><div class="mz-kick">STEP SEQUENCER</div><div class="mz-say" id="mzSay"></div></div>
      </div>
      <canvas id="mzViz" class="mz-viz"></canvas>
      <div class="bp-pads">
        <div class="bp-pad">
          <div class="bp-pad-h"><i class="bp-spr bp-spr-synth" aria-hidden="true"></i>Keys <span class="mz-hint">a note per row</span></div>
          <div class="mz-grid keys" id="mzGridKeys" data-sfx="none"></div>
        </div>
        <div class="bp-pad">
          <div class="bp-pad-h"><i class="bp-spr bp-spr-kit" aria-hidden="true"></i>Drums <span class="mz-hint">tap a groove</span></div>
          <div class="mz-grid drums" id="mzGrid" data-sfx="none"></div>
        </div>
      </div>
      <div class="mz-padctl">
        <button class="ctl-btn" id="mzPlay" data-sfx="none" aria-pressed="false"><i class="px-ic ic-play"></i>Run</button>
        <button class="ctl-btn ghost" id="mzDice"><i class="px-ic ic-refresh"></i>Shuffle</button>
        <button class="ctl-btn ghost" id="mzClear"><i class="px-ic ic-trash"></i>Clear</button>
        <button class="ctl-btn ghost" id="mzDl"><i class="px-ic ic-down"></i>Save beat</button>
        <label class="mz-bpm">BPM <output id="mzBpmVal">110</output><input type="range" id="mzBpm" min="${BPM_MIN}" max="${BPM_MAX}" value="110"></label>
      </div>
    </div>`;
}

let padSaveTimer: ReturnType<typeof setTimeout> | null = null;
function savePad(): void {
  if (padSaveTimer) clearTimeout(padSaveTimer);
  padSaveTimer = setTimeout(() => {
    try {
      localStorage.setItem(PAD_LS_KEY, serializePattern(drumPattern, keyPattern, bpm));
    } catch {
      /* quota / private mode */
    }
  }, 250);
}

/* ---- pad visuals ----------------------------------------------------
   The grids are plain buttons; everything that moves is transform/opacity:
   a pad pops when you set it, bounces + flashes when the playhead fires it,
   its row icon nods along, and a lit band glides from step to step. */
interface PadGrid {
  el: HTMLElement;
  pattern: boolean[][];
  cells: HTMLButtonElement[][];
  labs: HTMLElement[];
  head: HTMLElement;
}
let padGrids: PadGrid[] = [];
let headStep = -1; // column the playhead band is on (-1 = hidden)
/** Drum row icons: crops in public/assets/music/atlas.png — [x, y, w, h], top row first. */
const KIT_SPR: [number, number, number, number][] = [
  [0, 18, 32, 20], // shaker
  [34, 19, 28, 18], // open hat (cymbal)
  [64, 16, 34, 20], // closed hat
  [100, 2, 28, 36], // snare
  [130, 0, 36, 38], // kick
];
const KIT_NAMES = ["Shaker", "Open hat", "Hi-hat", "Snare", "Kick"];

/** A pad just fired on the beat (or was previewed): bounce + flash. */
function padHit(cell: HTMLElement): void {
  if (!prefersReducedMotion()) animate(cell, [{ transform: "scale(1.16)" }, { transform: "scale(1)" }], { duration: 260, easing: EASE_OUT });
  animate(cell.firstElementChild, [{ opacity: 0.9 }, { opacity: 0 }], { duration: 280, easing: "ease-out" });
}
/** A pad was switched on: it springs up out of its slot. */
function padPop(cell: HTMLElement): void {
  if (prefersReducedMotion()) return;
  animate(cell, [{ transform: "scale(.78)" }, { transform: "scale(1)" }], { duration: 420, easing: SPRING });
}
function labNod(lab: HTMLElement | undefined): void {
  if (!lab || prefersReducedMotion()) return;
  animate(lab.firstElementChild ?? lab, [{ transform: "translateY(-3px)" }, { transform: "translateY(0)" }], { duration: 240, easing: EASE_OUT });
}

function buildGrid(el: HTMLElement, pattern: boolean[][], labels: string[], preview: (r: number) => void, sprites?: [number, number, number, number][]): PadGrid {
  el.style.setProperty("--lab", `${sprites ? 40 : 34}px`); // the columns themselves: .mz-grid in css/activity.css
  el.innerHTML = "";
  const grid: PadGrid = { el, pattern, cells: [], labs: [], head: document.createElement("span") };
  grid.head.className = "bp-playhead";
  grid.head.setAttribute("aria-hidden", "true");
  for (let r = 0; r < pattern.length; r++) {
    const lab = document.createElement("span");
    lab.className = "mz-rowlab" + (sprites ? " spr" : "");
    if (sprites) {
      const [x, y, w, h] = sprites[r];
      const ic = document.createElement("i");
      ic.style.cssText = `width:${w}px;height:${h}px;background-position:-${x}px -${y}px`;
      lab.appendChild(ic);
      lab.title = labels[r];
      lab.setAttribute("role", "img");
      lab.setAttribute("aria-label", labels[r]);
    } else {
      const chip = document.createElement("b");
      chip.textContent = labels[r];
      lab.appendChild(chip);
    }
    el.appendChild(lab);
    grid.labs.push(lab);
    const row: HTMLButtonElement[] = [];
    for (let c = 0; c < padCols; c++) {
      const cell = document.createElement("button");
      cell.className = "pad-cell" + (pattern[r][c] ? " on" : "") + (c % 2 === 0 ? " beat" : "");
      cell.dataset.c = String(c);
      cell.setAttribute("aria-label", `${labels[r]}, step ${c + 1}`);
      cell.setAttribute("aria-pressed", String(pattern[r][c]));
      cell.appendChild(document.createElement("i")); // flash layer
      cell.onclick = () => {
        pattern[r][c] = !pattern[r][c];
        cell.classList.toggle("on", pattern[r][c]);
        cell.setAttribute("aria-pressed", String(pattern[r][c]));
        if (pattern[r][c]) {
          preview(r);
          padPop(cell);
          labNod(lab);
        }
        savePad();
        refreshDl();
      };
      el.appendChild(cell);
      row.push(cell);
    }
    grid.cells.push(row);
  }
  el.appendChild(grid.head);
  return grid;
}

function buildPad(fromStorage: boolean): void {
  drumPattern = Array.from({ length: KIT.length }, () => Array(padCols).fill(false));
  keyPattern = Array.from({ length: KEYS.length }, () => Array(padCols).fill(false));
  if (fromStorage) {
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(PAD_LS_KEY);
    } catch {
      /* private mode */
    }
    const saved = parsePattern(raw, KIT.length, KEYS.length, padCols);
    if (saved) {
      drumPattern = saved.drums;
      keyPattern = saved.keys;
      bpm = saved.bpm;
      const slider = document.getElementById("mzBpm") as HTMLInputElement | null;
      if (slider) slider.value = String(bpm);
    }
  }
  showBpm();
  ensureDrumGraph();
  headStep = -1;
  padGrids = [
    buildGrid(document.getElementById("mzGridKeys")!, keyPattern, KEYS.map((k) => k.label), (r) => hitKey(r, ac!.currentTime)),
    buildGrid(document.getElementById("mzGrid")!, drumPattern, KIT_NAMES, (r) => hit(r, ac!.currentTime), KIT_SPR),
  ];
  refreshDl();
}
function showBpm(): void {
  const out = document.getElementById("mzBpmVal");
  if (out) out.textContent = String(bpm);
}
/** Paint a grid's cells from its pattern, column by column (left → right wave). */
function sweepGrid(g: PadGrid, colGapMs: number): void {
  const still = prefersReducedMotion();
  g.cells.forEach((row, r) =>
    row.forEach((cell, c) => {
      const apply = (): void => {
        if (!cell.isConnected) return;
        const on = g.pattern[r][c];
        if (cell.classList.contains("on") === on) return;
        cell.classList.toggle("on", on);
        cell.setAttribute("aria-pressed", String(on));
        if (on) padPop(cell);
      };
      if (still) apply();
      else setTimeout(apply, c * colGapMs);
    }),
  );
}
/** Clear: the pattern empties at once (so the sound stops); the pads follow in a diagonal wave. */
function clearPads(): void {
  for (const row of drumPattern) row.fill(false);
  for (const row of keyPattern) row.fill(false);
  const still = prefersReducedMotion();
  for (const g of padGrids) {
    g.cells.forEach((row, r) =>
      row.forEach((cell, c) => {
        if (!cell.classList.contains("on")) return;
        const settle = (): void => {
          // a pad tapped back on mid-wave stays on — the pattern is the truth
          cell.classList.toggle("on", g.pattern[r][c]);
          cell.setAttribute("aria-pressed", String(g.pattern[r][c]));
        };
        const a = still ? null : animate(cell, [{ transform: "scale(1)", opacity: 1 }, { transform: "scale(.72)", opacity: 0.25 }], {
          duration: 150,
          delay: (r + c) * 14,
          easing: EASE_OUT,
          fill: "forwards", // hold the shrunk pose until the class flips — no one-frame pop back
        });
        if (a) {
          a.onfinish = () => {
            settle();
            a.cancel();
          };
        } else settle();
      }),
    );
  }
  try {
    localStorage.removeItem(PAD_LS_KEY);
  } catch {
    /* private mode */
  }
  refreshDl();
}
/** Shuffle: roll a groove that is random but still sounds like one. */
function shufflePads(): void {
  const pick = <T,>(a: T[]): T => a[Math.floor(Math.random() * a.length)];
  for (const row of drumPattern) row.fill(false);
  for (const row of keyPattern) row.fill(false);
  // drums — rows: 0 shaker, 1 open hat, 2 hat, 3 snare, 4 kick (8 steps = 4 beats)
  pick([[0, 4], [0, 3, 4], [0, 4, 7], [0, 5], [0, 3, 6], [0, 2, 4, 6]]).forEach((c) => (drumPattern[4][c] = true));
  pick([[2, 6], [2, 6], [2, 6, 7], [2, 5, 6]]).forEach((c) => (drumPattern[3][c] = true));
  const hats = pick(["all", "off", "on", "loose"]);
  for (let c = 0; c < padCols; c++) {
    if (hats === "all" || (hats === "off" && c % 2 === 1) || (hats === "on" && c % 2 === 0) || (hats === "loose" && Math.random() < 0.5)) {
      drumPattern[2][c] = true;
    }
  }
  if (Math.random() < 0.6) {
    const c = pick([3, 5, 7, 7]);
    drumPattern[1][c] = true;
    drumPattern[2][c] = false; // an open hat replaces the closed one
  }
  if (Math.random() < 0.5) for (let c = 0; c < padCols; c++) if (Math.random() < 0.35) drumPattern[0][c] = true;
  // keys — a pentatonic line that mostly moves by step, with rests so it breathes
  let r = 2 + Math.floor(Math.random() * 4);
  for (let c = 0; c < padCols; c++) {
    if (c > 0 && Math.random() < 0.3) continue;
    keyPattern[r][c] = true;
    if (c % 4 === 0 && r >= 2 && Math.random() < 0.3) keyPattern[r - 2][c] = true; // a little harmony on the strong beats
    r = Math.max(0, Math.min(KEYS.length - 1, r + pick([-2, -1, -1, 0, 1, 1, 2])));
  }
  for (const g of padGrids) sweepGrid(g, 32);
  savePad();
  refreshDl();
  bpSay(pick(["Fresh dice. See if it slaps.", "Rolled you a new one.", "Ooh. Keep that one."]));
}
/** Move the playhead band to `step` and fire the pads under it. */
function stepClass(): void {
  const still = prefersReducedMotion();
  const wrapped = headStep < 0 || step < headStep;
  for (const g of padGrids) {
    const ref = g.cells[0]?.[step];
    if (!ref || !ref.isConnected) continue;
    // glide between neighbours; land instantly when the loop wraps or starts
    g.head.style.transition = wrapped || still ? "none" : "";
    g.head.style.width = ref.offsetWidth + 4 + "px"; // one art pixel (2px) proud of the pad on each side
    g.head.style.transform = `translateX(${ref.offsetLeft - 2}px)`;
    g.head.classList.add("show");
    for (let r = 0; r < g.pattern.length; r++) {
      if (!g.pattern[r][step]) continue;
      padHit(g.cells[r][step]);
      labNod(g.labs[r]);
    }
  }
  headStep = step;
  // the booth nods on the beat (every other step)
  if (!still && step % 2 === 0) {
    for (const id of ["mzPortA", "mzPortD"]) {
      animate(document.getElementById(id), [{ transform: "translateY(-3px)" }, { transform: "translateY(0)" }], { duration: 220, easing: EASE_OUT });
    }
  }
}
function hideHeads(): void {
  headStep = -1;
  for (const g of padGrids) g.head.classList.remove("show");
}
function setPlayBtn(on: boolean): void {
  const b = document.getElementById("mzPlay");
  if (!b) return;
  b.innerHTML = on ? '<i class="px-stop"></i>Stop' : '<i class="px-ic ic-play"></i>Run';
  b.classList.toggle("live", on);
  b.setAttribute("aria-pressed", String(on));
}
function setDlBtn(recording: boolean): void {
  const b = document.getElementById("mzDl");
  if (!b) return;
  b.innerHTML = recording ? '<i class="bp-rec"></i>Recording…' : '<i class="px-ic ic-down"></i>Save beat';
}
/** The DO NOT PRESS alarm: six square-wave blares, through a low-pass so it alarms without rasping. */
export function klaxon(): void {
  if (muted) return;
  ensureAC();
  const t0 = ac!.currentTime;
  const seg = 0.18;
  const soft = ac!.createBiquadFilter();
  soft.type = "lowpass";
  soft.frequency.value = 2200;
  soft.connect(analyser!);
  for (let i = 0; i < 6; i++) {
    const o = ac!.createOscillator(), g = ac!.createGain();
    o.type = "square";
    o.frequency.value = i % 2 === 0 ? 620 : 470;
    g.gain.setValueAtTime(0.0001, t0 + i * seg);
    g.gain.exponentialRampToValueAtTime(0.5, t0 + i * seg + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + (i + 1) * seg);
    o.connect(g);
    g.connect(soft);
    o.start(t0 + i * seg);
    o.stop(t0 + (i + 1) * seg + 0.01);
  }
}

/* ---- lookahead scheduler: hits land at exact ac.currentTime offsets,
        so the groove no longer wobbles with setTimeout jitter. The RAF
        loop only drains stepQueue to move the column highlight. ---- */
let nextStepTime = 0; // ac.currentTime-domain
let schedStep = 0; // next step index to schedule
let schedTimer: ReturnType<typeof setInterval> | null = null;
let stepQueue: { step: number; time: number }[] = [];
const LOOKAHEAD_S = 0.12, TICK_MS = 25;
const stepDur = (): number => 60 / bpm / 2; // 8 steps = 4 beats

function schedule(): void {
  const now = ac!.currentTime;
  while (nextStepTime < now + LOOKAHEAD_S) {
    for (let r = 0; r < KIT.length; r++) if (drumPattern[r][schedStep]) hit(r, nextStepTime);
    for (let r = 0; r < KEYS.length; r++) if (keyPattern[r][schedStep]) hitKey(r, nextStepTime);
    stepQueue.push({ step: schedStep, time: nextStepTime });
    nextStepTime += stepDur();
    schedStep = (schedStep + 1) % padCols;
  }
}
function runPad(): void {
  ensureAC();
  if (padPlaying) {
    stopPad();
    return;
  }
  padPlaying = true;
  step = 0;
  schedStep = 0;
  stepQueue = [];
  nextStepTime = ac!.currentTime + 0.06;
  schedule();
  schedTimer = setInterval(schedule, TICK_MS);
  setPlayBtn(true);
  bpSay("Now we're cooking. :D");
}
function stopPad(): void {
  padPlaying = false;
  if (schedTimer) clearInterval(schedTimer);
  schedTimer = null;
  stepQueue = [];
  setPlayBtn(false);
  hideHeads();
}

/* ---- "Download my beat": record exactly two loop cycles off the drum bus.
        Safari records audio/mp4 (never webm); the mime pick handles it.
        The button is hidden entirely where MediaRecorder is unsupported. ---- */
let recDest: MediaStreamAudioDestinationNode | null = null;
let recorder: MediaRecorder | null = null;
let recArmAt = 0; // ac time the captured loop starts
let recDur = 0;
let recCancelled = false;
function recMime(): { mime: string; ext: string } {
  if (typeof MediaRecorder === "undefined") return { mime: "", ext: "" };
  if (MediaRecorder.isTypeSupported("audio/mp4")) return { mime: "audio/mp4", ext: "m4a" };
  if (MediaRecorder.isTypeSupported("audio/webm;codecs=opus")) return { mime: "audio/webm;codecs=opus", ext: "webm" };
  return { mime: "audio/webm", ext: "webm" };
}
function hasAnyStep(): boolean {
  return drumPattern.some((row) => row.some(Boolean)) || keyPattern.some((row) => row.some(Boolean));
}
function refreshDl(): void {
  const b = document.getElementById("mzDl") as HTMLButtonElement | null;
  if (!b) return;
  const supported = recMime().mime !== "";
  b.style.display = supported ? "" : "none";
  if (!recorder) b.disabled = !hasAnyStep();
}
function startDownload(): void {
  if (recorder || recMime().mime === "") return;
  if (!hasAnyStep()) return;
  ensureDrumGraph();
  if (!recDest) {
    recDest = ac!.createMediaStreamDestination();
    drumGain!.connect(recDest);
  }
  const { mime, ext } = recMime();
  // restart the loop so the capture starts on a clean cycle boundary
  stopPad();
  runPad();
  const chunks: Blob[] = [];
  recCancelled = false;
  recorder = new MediaRecorder(recDest.stream, { mimeType: mime });
  recorder.ondataavailable = (e) => {
    if (e.data.size) chunks.push(e.data);
  };
  recorder.onstop = () => {
    recorder = null;
    setDlBtn(false);
    refreshDl();
    if (recCancelled || !chunks.length) return;
    const blob = new Blob(chunks, { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `ryans-world-beat.${ext}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    P.inc("beatsDownloaded");
    bpSay("Cooked. Check your downloads. ;)");
  };
  recArmAt = nextStepTime - 0.06;
  recDur = 2 * padCols * stepDur() + 0.3; // two cycles + decay tail
  recorder.start();
  const b = document.getElementById("mzDl") as HTMLButtonElement | null;
  setDlBtn(true);
  if (b) b.disabled = true;
  bpSay("Recording two loops — keep it running!");
}
function cancelRecording(): void {
  if (!recorder) return;
  recCancelled = true;
  try {
    recorder.stop();
  } catch {
    /* already stopped */
  }
}
function wireBeat(): void {
  (document.getElementById("bpClose") as HTMLElement).onclick = closeBeatpad;
  (document.getElementById("mzPlay") as HTMLElement).onclick = runPad;
  (document.getElementById("mzClear") as HTMLElement).onclick = clearPads;
  (document.getElementById("mzDice") as HTMLElement).onclick = shufflePads;
  (document.getElementById("mzDl") as HTMLElement).onclick = startDownload;
  (document.getElementById("mzBpm") as HTMLInputElement).oninput = (e) => {
    bpm = +(e.target as HTMLInputElement).value;
    showBpm();
    savePad();
  };
  bpKey = (e: KeyboardEvent): void => {
    const tag = (e.target as HTMLElement | null)?.tagName || "";
    if (e.key === "Escape") {
      closeBeatpad();
      return;
    }
    if ((e.key === " " || e.code === "Space") && tag !== "INPUT") {
      e.preventDefault();
      runPad();
    }
  };
  window.addEventListener("keydown", bpKey);
  refreshDl();
}

function bpSay(t: string): void {
  bpSayText = t;
  bpSayUntil = performance.now() + 3200;
}
function beatStep(dt: number): void {
  try {
    const now = performance.now();
    bpT += dt;
    // drain due scheduler steps -> column highlight stays on RAF
    if (padPlaying && ac) {
      const t = ac.currentTime;
      let moved = false;
      while (stepQueue.length && stepQueue[0].time <= t) {
        step = stepQueue.shift()!.step;
        moved = true;
      }
      if (moved) stepClass();
    }
    // recording: stop after exactly two cycles (timed on the audio clock)
    if (recorder && recorder.state === "recording" && ac && ac.currentTime >= recArmAt + recDur) {
      try {
        recorder.stop();
      } catch {
        /* already stopped */
      }
    }
    const f = Math.floor(bpT * (padPlaying ? 12 : 5));
    const pA = document.getElementById("mzPortA") as HTMLCanvasElement | null;
    const pD = document.getElementById("mzPortD") as HTMLCanvasElement | null;
    if (pA) {
      const c = pA.getContext("2d");
      if (c) drawPortraitFrame(c, "port_Alex", padPlaying ? f : 0, 64, 64);
    }
    if (pD) {
      const c = pD.getContext("2d");
      if (c) drawPortraitFrame(c, "port_DJ", padPlaying ? f + 3 : 0, 64, 64);
    }
    const se = document.getElementById("mzSay");
    const say = now < bpSayUntil ? bpSayText : "";
    if (se && se.textContent !== say) {
      se.textContent = say;
      // a new line slides up into place; going quiet just clears
      if (say && !prefersReducedMotion()) {
        animate(se, [{ opacity: 0, transform: "translateY(5px)" }, { opacity: 1, transform: "translateY(0)" }], { duration: 220, easing: EASE_OUT });
      }
    }
    drawViz(document.getElementById("mzViz") as HTMLCanvasElement | null);
  } catch (err) {
    console.error("beat loop", err);
  }
}

export function isOpen(): boolean {
  return isOverlayOpen();
}
