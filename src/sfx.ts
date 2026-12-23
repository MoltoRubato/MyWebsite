/* ============================================================
   SFX — sample-based sound effects, shared by the world and the
   activities. Files live in public/assets/sfx/<name>.ogg and are
   fetched + decoded on first use (or ahead of time via preload).

   Every play gets a little pitch and volume variation so repeated
   hits never sound machine-stamped. Respects the header mute.

   House rule: every file is made from recordings of the real thing
   (wood on wood, cards, chips, iron, water, paper, a person who
   talks), cut from CC0 packs, and nothing is synthesised. The notes
   of the windows are a recorded bell and glass, in the few bits of
   an old sound chip.

   Each sample plays through a bus picked by its name (sfx-mix.ts):
   footsteps, water and other repeated movement sounds sit quiet and
   dark in the background; call sites pass their volume as before.
   ============================================================ */

import { BUSES, BUTTERWORTH_Q_DB, routeOf, type BusName } from "./sfx-mix";
import { asset } from "./asset";

type Buf = AudioBuffer | "loading" | "failed";

const AudioCtor: typeof AudioContext | undefined =
  window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

let ac: AudioContext | null = null;
let master: GainNode | null = null;
let muted = false;
const buffers = new Map<string, Buf>();
const waiting = new Map<string, (() => void)[]>();
const buses = new Map<BusName, AudioNode>();
/** The last sound of each solo group (PlayOpts.solo). */
const solos = new Map<string, { src: AudioBufferSourceNode; gain: GainNode }>();

export interface PlayOpts {
  /** 0..1, default 0.6 */
  volume?: number;
  /** playback rate, default 1 */
  rate?: number;
  /** random pitch/volume spread, default 0.07 (±7%) */
  jitter?: number;
  /** stereo position -1..1 */
  pan?: number;
  /** seconds to wait before the sound starts */
  delay?: number;
  /** only one sound of this group is heard at a time: a new one ends the last */
  solo?: string;
}

function ctx(): AudioContext | null {
  if (!AudioCtor) return null;
  if (!ac) {
    try {
      ac = new AudioCtor();
      master = ac.createGain();
      master.gain.value = muted ? 0 : 1;
      master.connect(ac.destination);
    } catch {
      return null;
    }
  }
  if (ac.state === "suspended") void ac.resume().catch(() => {});
  return ac;
}

/**
 * What turns a file into a sound. An offline context does it before the visitor's first input, when a live one
 * would be blocked: so the sound of that first press is ready when it comes.
 */
let offline: BaseAudioContext | null = null;
const OfflineCtor = (window as { OfflineAudioContext?: typeof OfflineAudioContext }).OfflineAudioContext;
function decoder(): BaseAudioContext | null {
  if (ac) return ac;
  if (navigator.userActivation?.hasBeenActive || !OfflineCtor) return ctx();
  return (offline ??= new OfflineCtor(1, 1, 44100));
}

function lowpass(a: AudioContext, hz: number): BiquadFilterNode {
  const f = a.createBiquadFilter();
  f.type = "lowpass";
  f.frequency.value = hz;
  f.Q.value = BUTTERWORTH_Q_DB;
  return f;
}

/** The input of a bus (gain, then its low-pass), built on first use and kept. */
function bus(a: AudioContext, name: BusName): AudioNode {
  let input = buses.get(name);
  if (!input) {
    const { gain, lowpass: hz } = BUSES[name];
    const g = a.createGain();
    g.gain.value = gain;
    if (hz) g.connect(lowpass(a, hz)).connect(master!);
    else g.connect(master!);
    buses.set(name, g);
    input = g;
  }
  return input;
}

function url(name: string): string {
  return asset("assets/sfx/" + name + ".ogg");
}

function load(name: string, then?: () => void): void {
  const cur = buffers.get(name);
  if (cur && cur !== "loading") {
    if (then && cur !== "failed") then();
    return;
  }
  if (then) {
    const q = waiting.get(name) || [];
    q.push(then);
    waiting.set(name, q);
  }
  if (cur === "loading") return;
  const a = decoder();
  if (!a) return;
  buffers.set(name, "loading");
  fetch(url(name))
    .then((r) => {
      if (!r.ok) throw new Error(String(r.status));
      return r.arrayBuffer();
    })
    .then((ab) => a.decodeAudioData(ab))
    .then((buf) => {
      buffers.set(name, buf);
      (waiting.get(name) || []).forEach((fn) => fn());
      waiting.delete(name);
    })
    .catch(() => {
      buffers.set(name, "failed");
      waiting.delete(name);
      console.warn("sfx missing:", name);
    });
}

/** Warm the decode cache so the first hit is instant. Safe to call early. */
export function preload(names: string[]): void {
  // before the first input only an offline context may decode: without one, the first play() loads on demand instead
  if (!ac && !navigator.userActivation?.hasBeenActive && !OfflineCtor) return;
  names.forEach((n) => load(n));
}

/** How many sounds were asked for so far. A press reads it before and after, to know if what it did has a sound of its own. */
let asked = 0;
export const soundsAsked = (): number => asked;
/** A sound that waits longer than this is not the sound of the press (s). */
const AT_ONCE = 0.08;
const SOLO_FADE = 0.03;

/**
 * Play a sample. Pass an array to pick one at random (use the numbered
 * variants a pack ships, e.g. ["card-slide-1", "card-slide-2"]).
 */
export function play(name: string | string[], opts: PlayOpts = {}): void {
  if ((opts.delay ?? 0) < AT_ONCE) asked++;
  if (muted) return;
  const a = ctx();
  if (!a || !master) return;
  const pick = Array.isArray(name) ? name[Math.floor(Math.random() * name.length)] : name;
  const fire = (): void => {
    const buf = buffers.get(pick);
    if (!buf || buf === "loading" || buf === "failed" || muted) return;
    const j = opts.jitter ?? 0.07;
    const route = routeOf(pick);
    const src = a.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = (opts.rate ?? 1) * (1 + (Math.random() * 2 - 1) * j);
    const g = a.createGain();
    g.gain.value = Math.max(0, (opts.volume ?? 0.6) * route.gain * (1 + (Math.random() * 2 - 1) * j));
    let tail: AudioNode = g;
    if (route.lowpass) tail = tail.connect(lowpass(a, route.lowpass));
    if (opts.pan && a.createStereoPanner) {
      const p = a.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, opts.pan));
      tail = tail.connect(p);
    }
    src.connect(g);
    tail.connect(bus(a, route.bus));
    if (opts.solo) {
      const last = solos.get(opts.solo);
      last?.gain.gain.setTargetAtTime(0, a.currentTime, SOLO_FADE / 3);
      last?.src.stop(a.currentTime + SOLO_FADE * 2);
      solos.set(opts.solo, { src, gain: g });
    }
    src.start(a.currentTime + (opts.delay ?? 0));
  };
  const cur = buffers.get(pick);
  if (cur && cur !== "loading" && cur !== "failed") fire();
  else load(pick, fire);
}

/** One stretch of a file, and when it is heard. */
export interface Piece {
  /** Seconds from the call. */
  at: number;
  /** Where it starts in the file, and how long it is heard. */
  from: number;
  dur: number;
  /** Playback rate: where it slides from as it swells in, what it then has, and where it has glided to by its end. */
  was: number;
  rate: number;
  to: number;
  volume: number;
}
/** The rows of pieces that are heard or still to come, by what ends them. */
const rows = new Set<() => void>();

/** Every piece swells in and dies away in a round curve, and its pitch settles as it does (s). */
const SWELL_S = 0.026, FADE_S = 0.045, SLIDE_S = 0.035;
const CURVE = Array.from({ length: 17 }, (_, i) => Math.sin((i / 16) * (Math.PI / 2)) ** 2);
/** The clock runs on while a row is put on it: a piece due this very moment would lose the start of its swell, and click (s). */
const HEAD_START_S = 0.015;
const curve = (volume: number, out: boolean): Float32Array<ArrayBuffer> => Float32Array.from(out ? [...CURVE].reverse() : CURVE, (v) => v * volume);

/** What makes a voice warm: two copies that drift a little in time, then a few very near walls. Seconds, gain, and turns a second. */
const COPIES = [[0.013, 0.32, 0.7], [0.019, 0.26, 1.1]] as const, DRIFT_S = 0.0011;
const WALLS = [[0.029, 0.16], [0.043, 0.11], [0.061, 0.08], [0.083, 0.05]] as const;
const ROOM_S = 0.1; // the last of it
/** Puts that room between two nodes. Returns what clears it away. */
function room(a: AudioContext, from: AudioNode, to: AudioNode): () => void {
  const echo = (secs: number, gain: number): DelayNode => {
    const delay = a.createDelay(ROOM_S), level = a.createGain();
    delay.delayTime.value = secs;
    level.gain.value = gain;
    from.connect(delay).connect(level).connect(to);
    return delay;
  };
  WALLS.forEach(([secs, gain]) => echo(secs, gain));
  const drifts = COPIES.map(([secs, gain, hz]) => {
    const wave = a.createOscillator(), depth = a.createGain();
    wave.frequency.value = hz;
    depth.gain.value = DRIFT_S;
    wave.connect(depth).connect(echo(secs, gain).delayTime);
    wave.start();
    return wave;
  });
  from.connect(to);
  return () => {
    drifts.forEach((wave) => wave.stop());
    to.disconnect();
  };
}

/**
 * Play many pieces of one voice, each at its own time. They all go on the audio clock at once, so they keep their
 * time while the page is busy. If the file is not there yet, they join in as late as it is. Returns what stops them.
 */
export function playPieces(name: string, pieces: readonly Piece[], volume: number): () => void {
  if (pieces[0]?.at < AT_ONCE) asked++;
  if (muted || !ctx() || !pieces.length) return () => {};
  // (each row has a room of its own, so what stops the row stops its echoes too)
  const a = ac!, askedAt = performance.now(), route = routeOf(name), dry = a.createGain(), out = a.createGain(), clear = room(a, dry, out);
  out.gain.value = volume * route.gain;
  (route.lowpass ? out.connect(lowpass(a, route.lowpass)) : out).connect(bus(a, route.bus));
  let on = true;
  let left = 0;
  const stop = (): void => {
    if (!on) return;
    on = false;
    rows.delete(stop);
    out.gain.setTargetAtTime(0, a.currentTime, SOLO_FADE / 3);
    setTimeout(clear, SOLO_FADE * 4000);
  };
  rows.add(stop);
  load(name, () => {
    const buf = buffers.get(name);
    if (!on || !buf || typeof buf === "string") return;
    const soon = a.currentTime + HEAD_START_S, start = soon - (performance.now() - askedAt) / 1000;
    for (const p of pieces) {
      const at = Math.max(soon, start + p.at), end = at + p.dur;
      if (start + p.at < soon - AT_ONCE) continue; // its moment passed while the file was on its way
      const src = a.createBufferSource(), edge = a.createGain(), swell = Math.min(SWELL_S, p.dur / 3), fade = Math.min(FADE_S, p.dur / 2);
      src.buffer = buf;
      src.playbackRate.setValueAtTime(p.was, at);
      src.playbackRate.exponentialRampToValueAtTime(p.rate, at + SLIDE_S);
      src.playbackRate.exponentialRampToValueAtTime(p.to, end);
      edge.gain.value = 0;
      edge.gain.setValueCurveAtTime(curve(p.volume, false), at, swell);
      edge.gain.setValueCurveAtTime(curve(p.volume, true), end - fade, fade);
      src.connect(edge).connect(dry);
      src.start(at, p.from);
      src.stop(end);
      left++;
      src.onended = () => {
        if (!--left) setTimeout(stop, ROOM_S * 1000);
      };
    }
    if (!left) stop();
  });
  return stop;
}

export function setMuted(m: boolean): void {
  muted = !!m;
  if (muted) rows.forEach((stop) => stop());
  if (master && ac) master.gain.setTargetAtTime(muted ? 0 : 1, ac.currentTime, 0.03);
}
export function isMuted(): boolean {
  return muted;
}
