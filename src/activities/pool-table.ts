/* ============================================================
   POOL TABLE — the picture of the pool game. It draws; it never
   decides. pool.ts runs the physics, the rules and Drod in table
   px and hands this module a snapshot every frame. Everything here
   (the rack dropping in, a ball going down a pocket, the return
   tray, the cue stroke, the break's jolt) is presentation.

   A flat table seen from straight above, in pixel art, the way the
   poker table is: sprites from scripts/build_pool_art.py, one art
   grid, each art pixel a whole number of screen pixels. A moving
   ball or cue lands on whole screen pixels, so slow motion stays
   smooth and nothing is ever blurred.
   ============================================================ */
import { createNoise2D } from "simplex-noise";
import { asset } from "../asset";
import { prefersReducedMotion } from "../fx";
import { overlayHeight } from "./base";

export interface TableGeo {
  railL: number;
  railT: number;
  railR: number;
  railB: number;
  R: number;
  pockets: readonly { x: number; y: number }[];
}
export interface BallLike {
  id: number;
  x: number;
  y: number;
  out: boolean;
  px?: number;
  py?: number;
}
export interface PoolView {
  /** bumps whenever the set of balls is replaced (new rack, new trick layout) */
  rack: number;
  balls: readonly BallLike[];
  /** cue ball is in hand (held just above the cloth) */
  lifted: boolean;
  /** the player's cue + aim guide */
  aim: { angle: number; power: number } | null;
  guide: { x: number; y: number; ball: { x: number; y: number } | null; nx?: boolean } | null;
  /** a stroke in progress, either side: pull back (0..1), then hit (0..1) */
  strike: { angle: number; power: number; pull: number; hit: number } | null;
  /** pocket index to ring (trick shots), or -1 */
  target: number;
}
export interface PoolTable {
  frame(view: PoolView, dt: number): void;
  /** A game is on (not the menu): the table takes all the room it can, and stands upright if that shows it larger. */
  setPlaying(on: boolean): void;
  /** The long side of the table runs up the screen. */
  tall(): boolean;
  /** client px → table px */
  toTable(clientX: number, clientY: number): { x: number; y: number } | null;
  toClient(x: number, y: number): { x: number; y: number } | null;
  /** the cue ball has just been struck */
  launched(power: number, isBreak: boolean): void;
  dispose(): void;
}
export interface TableOpts {
  /** a returned ball has rolled up against the ones already in the tray */
  onTrayClack?: () => void;
}

/* ---------------- art (scripts/build_pool_art.py; the numbers match its GEOMETRY) ---------------- */
function loadArt(src: string): HTMLImageElement {
  const i = new Image();
  i.src = src;
  return i;
}
const ART = {
  table: loadArt(asset("assets/pool/table.png")), // long side across
  tall: loadArt(asset("assets/pool/table-tall.png")), // long side up, for an upright phone
  balls: loadArt(asset("assets/pool/balls.png")), // 16 x 4 cells of 12: the ball, then three frames of it going down
  fx: loadArt(asset("assets/pool/fx.png")), // shadow, ghost ball, ball-in-hand ring, pocket rings
  cue: loadArt(asset("assets/pool/cue.png")), // the cue as a strip, tip at the left
  tray: loadArt(asset("assets/pool/tray.png")), // the return tray, then its hood
};
function artReady(): boolean {
  return Object.values(ART).every((i) => i.complete && i.naturalWidth > 0);
}

const SCALE = 0.6; // art px per table px: a ball is 12 art px across
const TABLE_L = 388, TABLE_S = 200; // the table sprite: long side, short side
const FACE_L = 15.2, FACE_S = 14.8; // where the cushion faces start on it (the cloth is 357.6 x 170.4)
const BALL = 12;
/** Pocket centres on the long-side-across sprite, in the order of pool.ts's POCKETS. */
const HOLES: readonly (readonly [number, number])[] = [[13, 13], [194, 12], [375, 13], [13, 187], [194, 188], [375, 187]];
const TRAY_W = 196, TRAY_H = 16, HOOD_W = 15, TRAY_GAP = 4;
const TRAY_IN = 2, TRAY_END = TRAY_W - 2; // where a ball comes in (under the hood), and the far wall
const CUE_LEN = 104;
const FX = { shadow: [0, 12], ghost: [12, 12], hand: [24, 20], ringCorner: [44, 24], ringSide: [68, 22] } as const; // x, size
const MARGIN = 10; // room round the table for a cue to hang over the rail, at most

const CREAM = "#f4ead2", GOLD = "#e7a33e";
const PIPS = ["#64b63b", "#64b63b", "#64b63b", "#64b63b", "#64b63b", "#f2b22b", "#f2b22b", "#cb2a2a", "#cb2a2a"]; // the kit's meter fills
const SHADE = 0.3; // how dark a shadow is, as on the poker table

/* ---------------- layout: the chrome round the stage (css/activity.css, css/pool.css) ---------------- */
const BEZEL = 18; // the screen frame round the stage: 8 + 10
const ROW_W = 376; // beside the panel: window frame 32, padding 24, gap 20, panel 300
const STACK_W = 56, PHONE_W = 40; // panel under the table: window frame 32, padding 24 (8 on a phone)
const CHROME_H = 108; // window frame 38, padding 24, gap 14, status line 24, room round the window 8
// a phone: in the menu the table is a strip, so the game buttons stay on the first screen;
// in play it takes the screen, less what is above it (36) and the status line under it (36)
const PHONE_H = 250, PHONE_PLAY_H = 72;

const shakeNoise = createNoise2D();
const easeOut = (k: number): number => 1 - Math.pow(1 - k, 3);
const clamp01 = (k: number): number => Math.max(0, Math.min(1, k));
const lerp = (a: number, b: number, k: number): number => a + (b - a) * k;

type BState = "hidden" | "enter" | "table" | "drop" | "tray";
interface BallVis {
  id: number;
  state: BState;
  t: number; // seconds in the current state
  delay: number;
  x: number; // table px
  y: number;
  still: boolean; // at rest: drawn on the art grid; in motion it lands on whole screen pixels
  lift: number; // art px above the cloth
  fx: number; // drop: where it left the cloth
  fy: number;
  hole: number;
  u: number; // tray: art px along the channel
  uTo: number;
  seen: boolean;
}
interface Lay {
  u: number; // device px per art px (whole, so the art never blurs)
  dpr: number;
  w: number; // the picture, in art px
  h: number;
  ox: number; // where the picture starts on the canvas, in device px
  oy: number;
  tall: boolean;
  tx: number; // the table sprite's corner on the canvas
  ty: number;
  tray: boolean; // a tray only where it costs the table no size
  trayX: number;
  trayY: number;
}

export function createPoolTable(stage: HTMLElement, geo: TableGeo, opts: TableOpts = {}): PoolTable {
  const R = geo.R;
  const reduced = prefersReducedMotion();
  const wrap = stage.closest<HTMLElement>(".pool-wrap");

  const canvas = document.createElement("canvas");
  canvas.className = "pl-cnv";
  stage.appendChild(canvas);
  const g = canvas.getContext("2d")!;
  // small-viewport height: a phone's address bar sliding away must not resize the table
  const probe = document.createElement("i");
  probe.className = "pl-svh";
  stage.appendChild(probe);

  let lay: Lay = { u: 0, dpr: 1, w: 0, h: 0, ox: 0, oy: 0, tall: false, tx: 0, ty: 0, tray: false, trayX: 0, trayY: 0 };
  let bg: HTMLCanvasElement | null = null;
  let dirty = true, dead = false;

  /* ---------- fit: whole device pixels per art pixel ---------- */
  let playing = false;
  function fit(): void {
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const vw = window.innerWidth;
    const phone = vw <= 760; // the panel drops under the table (css/activity.css)
    const win = Math.floor((vw * 0.96) / 2) * 2;
    const roomH = phone ? (probe.offsetHeight || window.innerHeight) - (playing ? PHONE_PLAY_H : PHONE_H) : overlayHeight() - CHROME_H;
    /** The best the table can do one way up: its scale, and the layout that gives it. */
    const plan = (tall: boolean): { tall: boolean; u: number; stack: boolean; bare: boolean; w: number; h: number } => {
      const tw = tall ? TABLE_S : TABLE_L, th = tall ? TABLE_L : TABLE_S;
      // (0 where the table does not fit at all: the other way up may)
      const scale = (w: number, h: number): number => Math.floor(Math.min((w * dpr) / tw, (h * dpr) / th));
      let stack = phone;
      let w = phone ? win - PHONE_W : win - ROW_W;
      let u = scale(w - BEZEL, roomH - BEZEL);
      // pixels smaller than the window's own make a table too small to play on: give it the full width
      if (!phone && playing && u / dpr < 1.5) {
        const wide = scale(win - STACK_W - BEZEL, roomH - BEZEL);
        if (wide > u) {
          stack = true;
          w = win - STACK_W;
          u = wide;
        }
      }
      // the screen frame goes where it would cost the table a size
      const bare = stack && scale(w, roomH) > u;
      if (bare) u = scale(w, roomH);
      return { tall, u, stack, bare, w: bare ? w : w - BEZEL, h: bare ? roomH : roomH - BEZEL };
    };
    let p = plan(false);
    if (playing) {
      const up = plan(true);
      if (up.u > p.u) p = up;
    }
    // (a window too small for the table at any whole size shows the menu without it)
    wrap?.classList.toggle("no-table", !playing && p.u < 1);
    const tall = p.tall, u = Math.max(1, p.u);
    const tw = tall ? TABLE_S : TABLE_L, th = tall ? TABLE_L : TABLE_S;
    const roomW = Math.floor((p.w * dpr) / u), room = Math.floor((p.h * dpr) / u);
    const tray = room >= th + TRAY_GAP + TRAY_H;
    const below = tray ? TRAY_GAP + TRAY_H : 0;
    const mx = Math.max(0, Math.min(MARGIN, Math.floor((roomW - tw) / 2)));
    const my = Math.max(0, Math.min(MARGIN, Math.floor((room - th - below) / 2)));
    const w = tw + 2 * mx, h = th + below + 2 * my;
    // The canvas takes whole CSS pixels where the room lets it: the browser rounds a part of one away,
    // and a line of the art goes with it. The spare screen pixels go round the picture.
    const whole = (dev: number, room: number): number => {
      for (let css = Math.ceil(dev / dpr - 1e-6); css <= room && css * dpr - dev < 8; css++) {
        const d = Math.round(css * dpr);
        if (Math.abs(d - css * dpr) < 1e-6) return d;
      }
      return dev;
    };
    const cw = whole(w * u, p.w), ch = whole(h * u, p.h);
    wrap?.classList.toggle("is-stack", p.stack && !phone);
    wrap?.classList.toggle("is-bare", p.bare);
    if (u === lay.u && dpr === lay.dpr && cw === canvas.width && ch === canvas.height && tall === lay.tall && tray === lay.tray) return;
    lay = { u, dpr, w, h, ox: (cw - w * u) >> 1, oy: (ch - h * u) >> 1, tall, tx: mx, ty: my, tray, trayX: mx + (tw - TRAY_W) / 2, trayY: my + th + TRAY_GAP };
    canvas.width = cw;
    canvas.height = ch;
    canvas.style.width = cw / dpr + "px";
    canvas.style.height = ch / dpr + "px";
    // where the table lies on the canvas, for what css lays over the table alone (css/pool.css)
    const edges = [lay.oy + my * u, cw - lay.ox - (mx + tw) * u, ch - lay.oy - (my + th) * u, lay.ox + mx * u];
    wrap?.style.setProperty("--pl-table", edges.map((dev) => dev / dpr + "px").join(" "));
    bg = null; // rebuilt on the next frame (once the art has loaded)
    dirty = true;
  }
  window.addEventListener("resize", fit);
  fit();

  /** The table and the open tray, composed once per size. */
  function buildBg(): void {
    const c = document.createElement("canvas");
    c.width = lay.w;
    c.height = lay.h;
    const b = c.getContext("2d")!;
    b.drawImage(lay.tall ? ART.tall : ART.table, lay.tx, lay.ty);
    if (lay.tray) b.drawImage(ART.tray, 0, 0, TRAY_W, TRAY_H, lay.trayX, lay.trayY, TRAY_W, TRAY_H);
    bg = c;
  }

  /* ---------- table px ↔ canvas art px ---------- */
  /** A point of the long-side-across sprite, on the canvas (turned a quarter for the upright table). */
  const place = (lx: number, ly: number): [number, number] => (lay.tall ? [lay.tx + ly, lay.ty + TABLE_L - lx] : [lay.tx + lx, lay.ty + ly]);
  const toArt = (x: number, y: number): [number, number] => place(FACE_L + (x - geo.railL) * SCALE, FACE_S + (y - geo.railT) * SCALE);
  /** A direction on the table, as an angle on the canvas. */
  const turn = (a: number): number => (lay.tall ? a - Math.PI / 2 : a);
  const snap = (v: number): number => Math.round(v * lay.u) / lay.u;

  /* ---------- balls ---------- */
  const vis: BallVis[] = [];
  for (let id = 0; id < 16; id++) vis.push({ id, state: "hidden", t: 0, delay: 0, x: 0, y: 0, still: true, lift: 0, fx: 0, fy: 0, hole: 0, u: 0, uTo: 0, seen: false });
  let trayOrder: number[] = [];
  let lastRack = -1;
  const reslot = (): void => {
    trayOrder.forEach((id, i) => {
      vis[id].uTo = TRAY_END - BALL * (i + 1);
    });
  };

  function syncBalls(view: PoolView, dt: number): boolean {
    let busy = false;
    if (view.rack !== lastRack) {
      lastRack = view.rack;
      trayOrder = [];
      for (const b of vis) {
        b.state = "hidden";
        b.lift = 0;
      }
      view.balls.forEach((s, i) => {
        const b = vis[s.id];
        if (!b || s.out) return;
        b.state = "enter";
        b.t = 0;
        b.delay = reduced ? 0 : i * 0.024;
        b.x = s.x;
        b.y = s.y;
      });
    }
    for (const b of vis) b.seen = false;
    for (const s of view.balls) {
      const b = vis[s.id];
      if (!b) continue;
      b.seen = true;
      switch (b.state) {
        case "table":
        case "enter":
          if (s.out) {
            // potted: remember where it left the cloth and which pocket it is going down
            b.state = "drop";
            b.t = 0;
            b.fx = b.x;
            b.fy = b.y;
            let best = 0, bd = Infinity;
            geo.pockets.forEach((p, i) => {
              const d = Math.hypot((s.px ?? s.x) - p.x, (s.py ?? s.y) - p.y);
              if (d < bd) {
                bd = d;
                best = i;
              }
            });
            b.hole = best;
          } else {
            b.still = b.x === s.x && b.y === s.y;
            b.x = s.x;
            b.y = s.y;
          }
          break;
        case "hidden":
        case "tray":
          if (!s.out) {
            // re-spotted (cue ball after a scratch, or the 8 after an illegal break pot)
            const i = trayOrder.indexOf(b.id);
            if (i >= 0) {
              trayOrder.splice(i, 1);
              reslot();
            }
            b.state = "enter";
            b.t = 0;
            b.delay = 0;
            b.x = s.x;
            b.y = s.y;
          }
          break;
        case "drop":
          break; // let the fall finish before anything else happens to it
      }
    }
    for (const b of vis) {
      if (!b.seen && b.state !== "hidden") b.state = "hidden";
      b.t += dt;
      switch (b.state) {
        case "hidden":
          break;
        case "enter":
          if (b.t - b.delay >= ENTER_S || reduced) b.state = "table";
          busy = true;
          break;
        case "table": {
          const want = b.id === 0 && view.lifted ? HELD : 0;
          if (Math.abs(want - b.lift) > 0.02) {
            b.lift += (want - b.lift) * (reduced ? 1 : 1 - Math.exp(-dt * 16));
            busy = true;
          } else b.lift = want;
          break;
        }
        case "drop":
          if (b.t >= DROP_S) {
            const s = view.balls.find((q) => q.id === b.id);
            if (s && !s.out) {
              b.state = "enter";
              b.t = 0;
              b.delay = 0;
              b.x = s.x;
              b.y = s.y;
            } else if (b.id === 0) {
              b.state = "hidden";
            } else {
              b.state = "tray";
              b.t = 0;
              b.delay = reduced ? 0 : 0.22;
              b.u = TRAY_IN;
              trayOrder.push(b.id);
              reslot();
              if (reduced) b.u = b.uTo;
            }
          }
          busy = true;
          break;
        case "tray": {
          if (b.t < b.delay) {
            busy = true;
            break;
          }
          const d = b.uTo - b.u;
          if (Math.abs(d) > 0.01) {
            if (!lay.tray) b.u = b.uTo; // no tray on this screen: nothing to watch, nothing to hear
            else {
              const stepU = Math.min(Math.max(Math.abs(d) * 5.5, 36), 324) * dt;
              if (Math.abs(d) <= stepU) {
                b.u = b.uTo;
                if (trayOrder.indexOf(b.id) > 0) opts.onTrayClack?.();
              } else b.u += Math.sign(d) * stepU;
            }
            busy = true;
          }
          break;
        }
      }
    }
    return busy;
  }

  /* ---------- cue ---------- */
  // The strip is turned to the shot's angle one column at a time, as a pixel line: no
  // blended edge, and its light row stays on the side the light comes from.
  const CUE_BOX = CUE_LEN * 2 + 9, CUE_MID = CUE_LEN + 4;
  const cueCnv = document.createElement("canvas"), cueShade = document.createElement("canvas");
  cueCnv.width = cueCnv.height = cueShade.width = cueShade.height = CUE_BOX;
  const cueG = cueCnv.getContext("2d")!, cueShadeG = cueShade.getContext("2d")!;
  let strip: Uint8ClampedArray | null = null;
  let cueBuilt = NaN;
  function buildCue(angle: number): void {
    if (!strip) {
      const c = document.createElement("canvas");
      c.width = CUE_LEN;
      c.height = 3;
      const s = c.getContext("2d", { willReadFrequently: true })!;
      s.drawImage(ART.cue, 0, 0);
      strip = s.getImageData(0, 0, CUE_LEN, 3).data;
    }
    const dx = -Math.cos(angle), dy = -Math.sin(angle); // from the tip back to the butt
    const across = Math.abs(dx) >= Math.abs(dy);
    const m = across ? Math.abs(dx) : Math.abs(dy);
    const slope = (across ? dy : dx) / m, dir = (across ? dx : dy) < 0 ? -1 : 1;
    const img = cueG.createImageData(CUE_BOX, CUE_BOX), shade = cueG.createImageData(CUE_BOX, CUE_BOX);
    const n = Math.round(CUE_LEN * m);
    for (let i = 0; i < n; i++) {
      const col = Math.min(CUE_LEN - 1, Math.round(i / m));
      const thick = strip[col * 4 + 3] > 0; // a light row above the centre row: the thick end
      const rows = thick ? 3 : 2;
      const run = Math.max(rows, Math.round(rows / m)); // a slanted line needs a longer run to look as thick
      const major = CUE_MID + i * dir, minor = CUE_MID + Math.round(i * slope);
      for (let j = 0; j < run; j++) {
        const row = j === run - 1 ? 2 : thick && j === 0 ? 0 : 1;
        const o = j - Math.floor((run - 1) / 2);
        const at = ((across ? minor + o : major) * CUE_BOX + (across ? major : minor + o)) * 4;
        const from = (row * CUE_LEN + col) * 4;
        img.data[at] = strip[from];
        img.data[at + 1] = strip[from + 1];
        img.data[at + 2] = strip[from + 2];
        img.data[at + 3] = 255;
        shade.data[at] = 16;
        shade.data[at + 1] = 19;
        shade.data[at + 2] = 28;
        shade.data[at + 3] = 255;
      }
    }
    cueG.putImageData(img, 0, 0);
    cueShadeG.putImageData(shade, 0, 0);
    cueBuilt = angle;
  }

  // The cue is on the table or it is not: no fade. It slides in to the ball, and draws back before it goes.
  let cueOn = false;
  let cueIn = 1; // seconds since it came on
  let follow: { t: number; angle: number; x: number; y: number } | null = null;
  const cue = { x: 0, y: 0, angle: 0, gap: 0 }; // gap: from the ball's centre to the tip, table px
  let pips = 0;

  function syncCue(view: PoolView, dt: number): boolean {
    let busy = false;
    const cb = view.balls.find((b) => b.id === 0);
    const cv = vis[0];
    const onTable = !!cb && !cb.out && (cv.state === "table" || cv.state === "enter");
    let want = false;
    pips = 0;
    if (view.strike && onTable) {
      const s = view.strike;
      const pulled = R + 4 + s.power * 60;
      cue.gap = lerp(lerp(R + 6, pulled, easeOut(s.pull)), R - 1, s.hit * s.hit);
      cue.angle = s.angle;
      cue.x = cv.x;
      cue.y = cv.y;
      want = true;
      follow = null;
      busy = true;
    } else if (follow) {
      // through the ball, back to where it rested, and off the table
      follow.t += dt;
      const t = follow.t;
      cue.angle = follow.angle;
      cue.x = follow.x;
      cue.y = follow.y;
      cue.gap = R - 1 - 13 * easeOut(clamp01(t / 0.13)) + 20 * easeOut(clamp01((t - 0.16) / 0.2));
      want = true;
      if (t >= (reduced ? 0.1 : 0.46)) follow = null;
      busy = true;
    } else if (view.aim && onTable && cv.state === "table") {
      cue.angle = view.aim.angle;
      cue.x = cv.x;
      cue.y = cv.y;
      cue.gap = R + 4 + view.aim.power * 60;
      want = true;
      if (view.aim.power > 0.012) pips = Math.min(PIPS.length, Math.floor((cue.gap * SCALE - 11.5) / 4) + 1);
    }
    if (want !== cueOn) {
      if (want) cueIn = reduced ? 1 : 0;
      cueOn = want;
      busy = true;
    }
    if (cueOn && cueIn < CUE_IN_S) {
      cueIn += dt;
      cue.gap += 12 * (1 - easeOut(clamp01(cueIn / CUE_IN_S)));
      busy = true;
    }
    return busy;
  }

  /* ---------- drawing ---------- */
  const ENTER_S = 0.3, DROP_S = 0.44, CUE_IN_S = 0.14, HELD = 2;
  function sprite(img: HTMLImageElement, sx: number, sy: number, size: number, x: number, y: number): void {
    g.drawImage(img, sx, sy, size, size, x, y, size, size);
  }
  /** One art pixel (or a block of them), centred on a point. */
  function dot(x: number, y: number, size: number, colour: string): void {
    g.fillStyle = colour;
    g.fillRect(snap(x - size / 2), snap(y - size / 2), size, size);
  }
  /** A dotted pixel line from a point, along a canvas angle. */
  function dots(x: number, y: number, a: number, from: number, to: number, gap: number, colour: string): void {
    const dx = Math.cos(a), dy = Math.sin(a);
    for (let t = from; t <= to; t += gap) dot(x + dx * t, y + dy * t, 1, colour);
  }

  function draw(view: PoolView): void {
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.imageSmoothingEnabled = false;
    // the break: the whole table jolts a pixel or two, on whole screen pixels
    let jx = 0, jy = 0;
    if (trauma > 0) {
      const a = trauma * trauma * 2.5 * lay.u;
      jx = Math.round(a * shakeNoise(time * 17, 0.3));
      jy = Math.round(a * shakeNoise(time * 17, 7.9));
    }
    g.setTransform(lay.u, 0, 0, lay.u, lay.ox + jx, lay.oy + jy);
    g.drawImage(bg!, 0, 0);

    if (view.target >= 0 && view.target < HOLES.length) {
      const side = view.target === 1 || view.target === 4;
      const [sx, size] = side ? FX.ringSide : FX.ringCorner;
      const [hx, hy] = place(HOLES[view.target][0], HOLES[view.target][1]);
      sprite(ART.fx, sx, 0, size, hx - size / 2, hy - size / 2);
    }

    // where each ball on the cloth is drawn: [id, sheet row, left, top, lift]
    const live: [number, number, number, number, number][] = [];
    for (const b of vis) {
      if (b.state === "table" || b.state === "enter") {
        if (b.state === "enter" && b.t < b.delay) continue;
        const [ax, ay] = toArt(b.x, b.y);
        const drop = b.state === "enter" && !reduced ? (1 - easeOut(clamp01((b.t - b.delay) / ENTER_S))) * 6 : 0;
        const rest = b.still ? Math.round : snap;
        live.push([b.id, 0, rest(ax - BALL / 2), rest(ay - BALL / 2), snap(b.lift + drop)]);
      }
    }
    g.globalAlpha = SHADE;
    for (const [, , x, y, lift] of live) sprite(ART.fx, FX.shadow[0], 0, BALL, x + 1 + snap(lift / 2), y + 2);
    g.globalAlpha = 1;

    const cv = vis[0];
    const ballUp = cv.state === "table" || cv.state === "enter";
    const [cx, cy] = toArt(cv.x, cv.y);
    if (view.lifted && ballUp) sprite(ART.fx, FX.hand[0], 0, FX.hand[1], snap(cx - FX.hand[1] / 2), snap(cy - FX.hand[1] / 2));

    // aim guide: a dotted line to the ghost ball, then where each ball goes
    if (view.aim && view.guide && cv.state === "table" && !view.strike) {
      const [gx, gy] = toArt(view.guide.x, view.guide.y);
      const a = turn(view.aim.angle), dx = Math.cos(a), dy = Math.sin(a);
      dots(cx, cy, a, BALL / 2 + 3, Math.hypot(gx - cx, gy - cy) - BALL / 2 - 2, 3, CREAM);
      const t = view.guide.ball;
      if (t) {
        const [tx, ty] = toArt(t.x, t.y);
        const nx = (tx - gx) / BALL, ny = (ty - gy) / BALL;
        dots(tx, ty, Math.atan2(ny, nx), BALL / 2 + 3, BALL / 2 + 36, 3, GOLD);
        // the cue ball leaves along the tangent, further for a thinner cut
        const along = dx * nx + dy * ny;
        const ex = dx - along * nx, ey = dy - along * ny, el = Math.hypot(ex, ey);
        if (el > 0.06) dots(gx, gy, Math.atan2(ey, ex), BALL / 2 + 3, BALL / 2 + 12 + 26 * el, 5, CREAM);
      } else if (view.guide.nx !== undefined) {
        // off a cushion: the angle turns over on the table, whichever way the table is drawn
        const ax = Math.cos(view.aim.angle), ay = Math.sin(view.aim.angle);
        dots(gx, gy, turn(view.guide.nx ? Math.atan2(ay, -ax) : Math.atan2(-ay, ax)), BALL / 2 + 3, BALL / 2 + 44, 5, CREAM);
      }
      sprite(ART.fx, FX.ghost[0], 0, BALL, snap(gx - BALL / 2), snap(gy - BALL / 2));
    }

    for (const [id, row, x, y, lift] of live) sprite(ART.balls, id * BALL, row * BALL, BALL, x, y - lift);
    // going down: it slides to the middle of the pocket and shrinks into the dark
    for (const b of vis) {
      if (b.state !== "drop") continue;
      const k = clamp01(b.t / DROP_S), e = easeOut(clamp01(k / 0.6));
      const [fx, fy] = toArt(b.fx, b.fy), [hx, hy] = place(HOLES[b.hole][0], HOLES[b.hole][1]);
      const row = k < 0.22 ? 0 : k < 0.48 ? 1 : k < 0.74 ? 2 : 3;
      sprite(ART.balls, b.id * BALL, row * BALL, BALL, snap(lerp(fx, hx, e) - BALL / 2), snap(lerp(fy, hy, e) - BALL / 2));
    }

    // cue, its flat shadow, and the power pips between tip and ball
    if (cueOn) {
      const a = turn(cue.angle), dx = Math.cos(a), dy = Math.sin(a);
      if (a !== cueBuilt) buildCue(a);
      const [bx, by] = toArt(cue.x, cue.y);
      for (let i = 0; i < pips; i++) dot(bx - dx * (10 + 4 * i), by - dy * (10 + 4 * i), 2, PIPS[i]);
      const x = snap(bx - dx * cue.gap * SCALE - CUE_MID - 0.5), y = snap(by - dy * cue.gap * SCALE - CUE_MID - 0.5);
      g.globalAlpha = SHADE;
      g.drawImage(cueShade, x + 1, y + 2);
      g.globalAlpha = 1;
      g.drawImage(cueCnv, x, y);
    }

    if (lay.tray) {
      for (const b of vis) {
        if (b.state === "tray" && b.t >= b.delay) sprite(ART.balls, b.id * BALL, 0, BALL, snap(lay.trayX + b.u), lay.trayY + 2);
      }
      g.drawImage(ART.tray, 0, TRAY_H, HOOD_W, TRAY_H, lay.trayX, lay.trayY, HOOD_W, TRAY_H);
    }
  }

  /* ---------- frame ---------- */
  let trauma = 0, time = 0, lastSig = NaN;
  function signature(v: PoolView): number {
    let s = v.rack * 7.13 + (v.lifted ? 2.9 : 0) + v.target * 3.7;
    for (const b of v.balls) s += b.x * 1.31 + b.y * 2.17 + (b.out ? 13.7 * (b.id + 1) : 0);
    if (v.aim) s += 1000 + v.aim.angle * 57.3 + v.aim.power * 91;
    if (v.guide) s += v.guide.x * 0.71 + v.guide.y * 0.37;
    return s;
  }
  function frame(view: PoolView, dt: number): void {
    if (dead) return;
    time += dt;
    let busy = syncBalls(view, dt);
    busy = syncCue(view, dt) || busy;
    if (trauma > 0) {
      trauma = Math.max(0, trauma - dt * 1.9);
      busy = true;
    }
    if (!artReady()) return;
    if (!bg) buildBg();
    const sig = signature(view);
    if (!busy && !dirty && sig === lastSig) return; // nothing moved: leave the last frame up
    lastSig = sig;
    dirty = false;
    draw(view);
  }

  /* ---------- pointer mapping ---------- */
  function toTable(clientX: number, clientY: number): { x: number; y: number } | null {
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    const ax = (((clientX - r.left) / r.width) * canvas.width - lay.ox) / lay.u - lay.tx;
    const ay = (((clientY - r.top) / r.height) * canvas.height - lay.oy) / lay.u - lay.ty;
    const lx = lay.tall ? TABLE_L - ay : ax, ly = lay.tall ? ax : ay;
    return { x: geo.railL + (lx - FACE_L) / SCALE, y: geo.railT + (ly - FACE_S) / SCALE };
  }
  function toClient(x: number, y: number): { x: number; y: number } | null {
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    const [ax, ay] = toArt(x, y);
    return { x: r.left + ((ax * lay.u + lay.ox) / canvas.width) * r.width, y: r.top + ((ay * lay.u + lay.oy) / canvas.height) * r.height };
  }

  return {
    frame,
    setPlaying(on: boolean): void {
      if (on === playing) return;
      playing = on;
      fit();
      // the table may have moved to the top of a taller window: bring it back into view
      if (on) stage.closest("#activity")?.scrollTo(0, 0);
    },
    tall: () => lay.tall,
    toTable,
    toClient,
    launched(power: number, isBreak: boolean): void {
      follow = { t: 0, angle: cue.angle, x: cue.x, y: cue.y };
      if (isBreak && !reduced) trauma = Math.min(1, 0.35 + power * 0.6);
      dirty = true;
    },
    dispose(): void {
      dead = true;
      window.removeEventListener("resize", fit);
    },
  };
}
