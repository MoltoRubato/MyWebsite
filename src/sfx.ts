/* ============================================================
   SFX — sample-based sound effects, shared by the world and the
   activities. Files live in public/assets/sfx/<name>.ogg and are
   fetched + decoded on first use (or ahead of time via preload).

   Every play gets a little pitch and volume variation so repeated
   hits never sound machine-stamped. Respects the header mute.

   House rule: every file is a recording of the real thing (wood on
   wood, cards, chips, iron, water, paper), cut from a CC0 pack, and
   nothing is synthesised. Plain navigation is silent; sound is kept
   for things that physically happen in the world. The one machine
   with a voice is the console in the projects window: its notes are
   a recorded bell and glass, in the few bits of an old sound chip.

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
  const a = ctx();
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
  // decoding needs an AudioContext, which browsers only allow after input —
  // if there is none yet, the first play() loads on demand instead.
  if (!ac && !navigator.userActivation?.hasBeenActive) return;
  names.forEach((n) => load(n));
}

/**
 * Play a sample. Pass an array to pick one at random (use the numbered
 * variants a pack ships, e.g. ["card-slide-1", "card-slide-2"]).
 */
export function play(name: string | string[], opts: PlayOpts = {}): void {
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
    src.start(a.currentTime + (opts.delay ?? 0));
  };
  const cur = buffers.get(pick);
  if (cur && cur !== "loading" && cur !== "failed") fire();
  else load(pick, fire);
}

export function setMuted(m: boolean): void {
  muted = !!m;
  if (master && ac) master.gain.setTargetAtTime(muted ? 0 : 1, ac.currentTime, 0.03);
}
export function isMuted(): boolean {
  return muted;
}
