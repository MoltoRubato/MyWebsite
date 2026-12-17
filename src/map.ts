/* ============================================================
   MAP — the house on the island, as one picture you can zoom.
   The island is a render of its own scene, drawn the way its 2D
   view draws it; the house on it is the rooms' own floor plans,
   in the house's footprint (scripts/build_map_art.py; where it all
   sits: src/mapgeo.ts). Until the player has been outside, a bank
   of fog lies over the island: only the house shows.

   It opens framed on the player: indoors on the house, outdoors on
   the whole island. The wheel, a pinch and the +/- keys zoom
   between the two; dragging pans. Nothing on it explains itself:
   the places are there to click. Every move glides (and is
   instant with reduced motion). The world is scaled by one CSS
   transform; the name plates and the marker sit over it at their
   own size.
   ============================================================ */
import "../css/map.css";
import { asset } from "./asset";
import { ROOMS } from "./world";
import * as P from "./progress";
import * as YARD from "./yard";
import * as L from "./yard/layout";
import { FISH } from "./yard/fishing";
import * as G from "./mapgeo";
import { dismissOverlay, isOverlayOpen } from "./activities/base";
import type { GameApi, RoomKey } from "./core/types";
import type { Pt, View } from "./mapgeo";

type PlaceKey = RoomKey | "island";

const ISLAND_NAME = "The Island";
/** How far above the marker's feet its plate hangs, in screen pixels (css/map.css: .wm-you-row). */
const TAG_LIFT = 54;
/** The same on a small screen, where the marker is drawn at half size (css/map.css). */
const TAG_LIFT_SMALL = 30;
const SMALL = typeof matchMedia === "function" ? matchMedia("(max-width:560px)") : null;
/** Remembers that the fog has lifted once, so it only lifts once. */
const SEEN_KEY = "rw_map_island_seen";
/** Where the island's name plate and the fog's question mark hang: in front of the house. */
const ISLAND_TAG = G.isle(28, 26, 1.2);
const MYSTERY_AT = G.isle(L.DOOR.x, L.DOOR.z + 3.2, G.GROUND);
/** The two loose clouds over the fog bank: where they start drifting from (map px). */
const CLOUDS: Pt[] = [G.isle(10, 23.3, 0), G.isle(38, 31, 0)];

const ART = (file: string): string => asset("assets/maps/" + file);
const PNG = (name: string): string => ART(name + ".png");
const PLAYER_SHEET = asset("assets/chars/Player.png");

const modal = document.getElementById("mapModal") as HTMLElement;
const win = document.getElementById("mapWindow") as HTMLElement;
const stage = document.getElementById("mapStage") as HTMLElement;
const world = document.getElementById("mapWorld") as HTMLElement;
const closeBtn = document.getElementById("mapClose") as HTMLElement;
// built once, in init(): the layer over the world, and the zoom buttons
let over: HTMLElement;

let game: GameApi | null = null;
let onToggle: (open: boolean) => void = () => {};
let isOpen = false;
let hideTimer: ReturnType<typeof setTimeout> | null = null;
let cameFrom: HTMLElement | null = null;
/** Centre of the place the player is in, map px: where arrow keys start from. */
let hereAt: Pt = [0, 0];
/** Things on the overlay that follow a point of the map (w, h: their size, measured once shown). */
let pins: { el: HTMLElement; at: Pt; kind: "tag" | "you" | "note"; w: number; h: number }[] = [];

const reducedMotion = (): boolean => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const dpr = (): number => window.devicePixelRatio || 1;

// ---------- where things are ----------
/**
 * The player's feet: room pixels indoors, island tiles x 32 outdoors. The game
 * only tells this through its debug hook, so ask for it carefully.
 */
function playerSpot(): { x: number; y: number } | null {
  const dbg = (game as unknown as { _dbg?: () => { x?: unknown; y?: unknown } } | null)?._dbg;
  if (typeof dbg !== "function") return null;
  try {
    const d = dbg();
    return typeof d.x === "number" && typeof d.y === "number" ? { x: d.x, y: d.y } : null;
  } catch {
    return null;
  }
}

/** Where the marker's feet go, map px. */
function markerAt(place: PlaceKey): Pt {
  const s = playerSpot();
  if (place === "island") return s ? G.islandSpot(s.x / 32, s.y / 32) : G.isle(L.SPAWN.x, L.SPAWN.z, G.GROUND);
  const b = G.roomBox(place);
  if (!s) return [Math.round((b.x0 + b.x1) / 2), Math.round((b.y0 + b.y1) / 2) + 20];
  // the sprite's feet touch the floor two pixels below the player's y (see game.ts)
  const [x, y] = G.roomSpot(place, s.x, s.y + 2);
  return [Math.min(b.x1 - 4, Math.max(b.x0 + 4, x)), Math.min(b.y1, Math.max(b.y0 + 20, y))];
}

/** What has been found on the island: [found, total] each. */
function finds(): { wisps: Pt; bottles: Pt; fish: Pt } {
  try {
    const t = (YARD as { tally?: () => { wisps: Pt; bottles: Pt; fish: Pt } }).tally?.();
    if (t) return t;
  } catch {
    /* fall through to the saved flags */
  }
  // the same count from the saved flags: wisp_0.., bottle_0.., and fish_<kind> per kind caught
  return {
    wisps: [P.flagCount("wisp_"), L.WISPS.length],
    bottles: [P.flagCount("bottle_"), L.BOTTLES.length],
    fish: [P.flagCount("fish_"), FISH.length],
  };
}

// ---------- building the map ----------
const px = (n: number): string => n + "px";
const at = (x: number, y: number, w: number, h: number): string => `left:${px(x)};top:${px(y)};width:${px(w)};height:${px(h)}`;

function roomHTML(key: RoomKey, here: boolean): string {
  const r = G.PLACES[key], b = G.roomBox(key), name = ROOMS[key].label;
  const hit = "polygon(" + r.hit.map(([x, y]) => px(x) + " " + px(y)).join(",") + ")";
  return (
    `<div class="wm-place wm-room${here ? " is-here" : ""}" data-place="${key}" style="${at(b.x0, b.y0, r.w, r.h)}"${here ? ' aria-current="location"' : ""}>` +
    `<img class="wm-art" src="${PNG(key)}" alt="${here ? name + ", where you are" : ""}" draggable="false">` +
    '<canvas class="wm-art wm-room-sharp" aria-hidden="true"></canvas>' +
    (here ? "" : `<button type="button" class="wm-hit" data-go="${key}" aria-label="Go to ${name}" style="clip-path:${hit}"></button>`) +
    "</div>"
  );
}

function islandHTML(found: boolean, here: boolean, lift: boolean): string {
  const c = G.tileBox(G.CHART), g = G.tileBox(G.GARDEN);
  const fog =
    '<span class="wm-veil" aria-hidden="true">' +
    `<img class="wm-fog-bank" src="${PNG("fog")}" alt="" draggable="false">` +
    `<img class="wm-fog wm-fog-a" src="${PNG("fog-a")}" alt="" draggable="false" style="left:${px(CLOUDS[0][0])};top:${px(CLOUDS[0][1])}">` +
    `<img class="wm-fog wm-fog-b" src="${PNG("fog-b")}" alt="" draggable="false" style="left:${px(CLOUDS[1][0])};top:${px(CLOUDS[1][1])}">` +
    "</span>";
  const cls = "wm-place wm-isle" + (here ? " is-here" : "") + (found ? "" : " is-unknown") + (lift ? " is-lifting" : "");
  return (
    `<div class="${cls}" data-place="island" style="${at(c.x0, c.y0, c.x1 - c.x0, c.y1 - c.y0)}"${here ? ' aria-current="location"' : ""}>` +
    `<img class="wm-art wm-chart" src="${ART("island.webp")}" alt="${found && here ? ISLAND_NAME + ", where you are" : ""}" draggable="false">` +
    '<canvas class="wm-art wm-chart wm-sharp" aria-hidden="true"></canvas>' +
    (found ? `<img class="wm-art wm-garden" src="${ART("garden.webp")}" alt="" draggable="false" style="${at(g.x0, g.y0, g.x1 - g.x0, g.y1 - g.y0)}">` : "") +
    (!found || lift ? fog : "") +
    (found && !here ? `<button type="button" class="wm-hit" data-go="island" aria-label="Go to ${ISLAND_NAME}"></button>` : "") +
    "</div>"
  );
}

/** A name plate, on the overlay, hung from a point of the map. */
function tagHTML(place: PlaceKey, name: string): string {
  return `<span class="wm-tag-row" data-tag="${place}" aria-hidden="true"><span class="wm-tag px-plate">${name}</span></span>`;
}

function findsHTML(): string {
  const f = finds();
  const row = (icon: string, label: string, [n, total]: Pt): string =>
    `<li aria-label="${label}: ${n} of ${total}"><img src="${icon}" alt="" draggable="false">` +
    `<span aria-hidden="true"><b>${n}</b> / ${total}</span></li>`;
  return (
    '<div class="wm-finds px-dark"><h4>Island finds</h4><ul>' +
    row(PNG("find-wisp"), "Wisps", f.wisps) +
    row(PNG("find-bottle"), "Bottles", f.bottles) +
    row(PNG("find-fish"), "Fish", f.fish) +
    "</ul></div>"
  );
}

let found = false;
let cur: PlaceKey = "lounge";

function build(): void {
  const outside = !!game?.isOutside();
  cur = outside ? "island" : game ? game.currentRoom() : "lounge";
  found = outside || P.hasFlag("yardVisited");
  // the first time the map opens after the island is found, the fog lifts off it
  let lift = false;
  if (found) {
    try {
      lift = !localStorage.getItem(SEEN_KEY) && !reducedMotion();
      localStorage.setItem(SEEN_KEY, "1");
    } catch {
      /* no storage: no ceremony */
    }
  }
  const you = markerAt(cur);
  const hb = cur === "island" ? null : G.roomBox(cur);
  hereAt = hb ? [(hb.x0 + hb.x1) / 2, (hb.y0 + hb.y1) / 2] : you;
  const hereName = cur === "island" ? ISLAND_NAME : ROOMS[cur].label;

  win.classList.toggle("is-unknown", !found);
  world.style.width = px(G.WORLD.w);
  world.style.height = px(G.WORLD.h);
  const hbx = G.houseBox();
  world.innerHTML =
    islandHTML(found, cur === "island", lift) +
    `<canvas class="wm-under" aria-hidden="true" width="${hbx.x1 - hbx.x0}" height="${hbx.y1 - hbx.y0}" style="${at(hbx.x0, hbx.y0, hbx.x1 - hbx.x0, hbx.y1 - hbx.y0)}"></canvas>` +
    G.ROOM_ORDER.map((k) => roomHTML(k, k === cur)).join("");
  world.querySelector("img.wm-chart")?.addEventListener("load", sharpLater);
  // (the fog, once lifted, is gone: left in place, see-through, its layer kept the rooms over it soft)
  if (found) world.querySelector(".wm-veil")?.addEventListener("animationend", (e) => e.target === e.currentTarget && (e.currentTarget as HTMLElement).remove());
  for (const img of world.querySelectorAll<HTMLImageElement>(".wm-room img.wm-art"))
    img.addEventListener("load", () => {
      underRooms();
      sharpLater();
    });
  underRooms();

  // the overlay: name plates, the fog's note, the marker, the title and the tally
  pins = [];
  let html = "";
  for (const k of G.ROOM_ORDER) if (k !== cur) html += tagHTML(k, ROOMS[k].label);
  if (found && cur !== "island") html += tagHTML("island", ISLAND_NAME);
  if (!found)
    html +=
      '<span class="wm-mystery" data-pin="note"><i class="wm-q" aria-hidden="true"></i>' +
      '<span class="wm-mystery-note px-dark"><b>Somewhere outside</b>The front door is in the lounge.</span></span>';
  html +=
    '<span class="wm-you" data-pin="you" aria-hidden="true">' +
    `<span class="wm-you-row"><span class="wm-you-tag px-plate"><b>${hereName}</b><small>You are here</small></span></span>` +
    `<i class="wm-you-sprite" style="background-image:url(${PLAYER_SHEET})"></i></span>` +
    '<span class="wm-title px-sign" aria-hidden="true">Ryan’s Place</span>' +
    (found ? findsHTML() : "");
  over.innerHTML = html;
  for (const el of over.querySelectorAll<HTMLElement>("[data-tag]")) {
    const k = el.dataset.tag as PlaceKey;
    if (k === "island") pins.push({ el, at: ISLAND_TAG, kind: "tag", w: 0, h: 0 });
    else {
      const r = G.PLACES[k], b = G.roomBox(k);
      pins.push({ el, at: [b.x0 + r.tag[0], b.y0 + r.tag[1]], kind: "tag", w: 0, h: 0 });
    }
  }
  const note = over.querySelector<HTMLElement>("[data-pin=note]");
  if (note) pins.push({ el: note, at: MYSTERY_AT, kind: "note", w: 0, h: 0 });
  pins.push({ el: over.querySelector<HTMLElement>("[data-pin=you]")!, at: you, kind: "you", w: 0, h: 0 });
}

// ---------- the view: zoom and pan ----------
let view: View = { z: 1, x: 0, y: 0 };
let goal: View = { z: 1, x: 0, y: 0 };
let raf = 0;
let lastT = 0;
let levels = G.stops(800, 600, 1);

/** Map px a pixel of the chart (island.webp). */
const CHART_PX = G.TILE / G.ISLAND_PPT;
/** The zoom at or just below z where a pixel of the chart is a whole number of device pixels (below one, z itself). */
function sharpZ(z: number, d: number): number {
  const k = z * d * CHART_PX;
  return k >= 1 ? Math.floor(k + 1e-6) / (d * CHART_PX) : z;
}
/*
  The levels, each brought down to where the chart is sharp: a whole number of device pixels to its pixel
  (a phone's house level showed it at about two and a half, some pixels two wide and some three), or under
  one, where sharpChart draws it as pixel art at the size it is shown.
*/
function stopsNow(w: number, h: number): typeof levels {
  const d = dpr(), l = G.stops(w, h, d);
  const island = sharpZ(l.island, d), house = Math.max(island, sharpZ(l.house, d)), max = Math.max(house, sharpZ(l.max, d));
  return { island, house, max, all: [island, house, max].filter((z, i, a) => i === 0 || z > a[i - 1] * 1.05) };
}

const stageSize = (): { w: number; h: number } => ({ w: stage.clientWidth, h: stage.clientHeight });

/** Glide to a view (or jump there, with reduced motion or `now`). */
function setGoal(v: View, now = false): void {
  const { w, h } = stageSize();
  goal = G.clampView({ ...v, z: Math.min(levels.max, Math.max(levels.island, v.z)) }, w, h);
  if (now || reducedMotion()) {
    view = { ...goal };
    apply();
    return;
  }
  if (!raf) {
    lastT = performance.now();
    raf = requestAnimationFrame(tick);
  }
}

/** Zoom to z keeping the map point under stage point (sx, sy) where it is. */
function zoomAt(z: number, sx: number, sy: number, now = false): void {
  const base = raf ? goal : view;
  const mx = (sx - base.x) / base.z, my = (sy - base.y) / base.z;
  const { w, h } = stageSize();
  const zz = Math.min(levels.max, Math.max(levels.island, z));
  setGoal(G.look(zz, mx, my, sx, sy, w, h), now);
}

function tick(t: number): void {
  const dt = Math.min(0.05, (t - lastT) / 1000);
  lastT = t;
  // the zoom eases in its own scale (a doubling takes as long either way); the pan follows
  const k = 1 - Math.exp(-dt * 11);
  const lz = Math.log(view.z) + (Math.log(goal.z) - Math.log(view.z)) * k;
  const z = Math.exp(lz);
  // keep the point the goal is zooming about steady: move x/y so both ends meet
  const f = (goal.z - view.z) !== 0 ? (z - view.z) / (goal.z - view.z) : k;
  view = { z, x: view.x + (goal.x - view.x) * f, y: view.y + (goal.y - view.y) * f };
  const done = Math.abs(Math.log(goal.z / view.z)) < 0.002 && Math.abs(goal.x - view.x) < 0.3 && Math.abs(goal.y - view.y) < 0.3;
  if (done) view = { ...goal };
  apply();
  raf = done ? 0 : requestAnimationFrame(tick);
}

/*
  The chart (island.webp) is pixel art, a pixel to a texel of the island. The view rests where it is
  sharp (levels, snapNear): a whole number of device pixels to its pixel, or, at the island's level on a
  screen too small for one, under one. Shrunk there by the browser on the fly, it went soft (a blur of
  every pixel into the next). So once the view comes to rest it is drawn again, into a canvas exactly the
  size it is shown (its corner is the world's, which apply() keeps on a whole device pixel), one canvas
  pixel to a device pixel, as pixel art (pixelArt below). At one device pixel to its pixel the canvas is
  the picture itself; from two up the picture is used, hard-edged.
*/
let sharpT = 0;
function sharpLater(): void {
  window.clearTimeout(sharpT);
  sharpT = window.setTimeout(sharpChart, 90);
}
function sharpChart(): void {
  sharpRooms();
  const img = world.querySelector<HTMLImageElement>("img.wm-chart"), cv = world.querySelector<HTMLCanvasElement>("canvas.wm-sharp");
  if (!img || !cv) return;
  const c = G.tileBox(G.CHART), s = view.z * dpr(); // device px a map px
  const k = (s * (c.x1 - c.x0)) / (img.naturalWidth || 1e9); // device px a pixel of the chart
  const sharp = img.complete && img.naturalWidth > 0 && k < 1.5;
  world.classList.toggle("is-chart-sharp", sharp);
  world.classList.toggle("is-chart-crisp", k >= 1.5);
  if (!sharp) return;
  const w = Math.round((c.x1 - c.x0) * s), h = Math.round((c.y1 - c.y0) * s);
  cv.style.width = px(w / s);
  cv.style.height = px(h / s);
  if (cv.width === w && cv.height === h && cv.dataset.src === img.currentSrc) return;
  cv.width = w;
  cv.height = h;
  cv.dataset.src = img.currentSrc;
  const g = cv.getContext("2d", { willReadFrequently: true });
  if (!g) return;
  g.imageSmoothingEnabled = k < 1;
  g.imageSmoothingQuality = "high";
  g.drawImage(img, 0, 0, w, h);
  if (k < 1) pixelArt(cv, g, img, w, h);
  else newJob(cv);
}

/*
  The rooms meet edge to edge, each its own picture. Scaled by a part of a whole (the house level inside is
  1 2/3 device pixels to the pixel), the screen pixel where two meet is a share of each, and the island
  under them showed through it in a line of green down the house. Under the rooms lies all of them drawn
  as one (in their order, so the rug in each doorway is the same): what shows through there is the rooms.
*/
function underRooms(): void {
  const cv = world.querySelector<HTMLCanvasElement>("canvas.wm-under");
  const g = cv?.getContext("2d");
  if (!cv || !g) return;
  const hb = G.houseBox();
  g.clearRect(0, 0, cv.width, cv.height);
  for (const el of world.querySelectorAll<HTMLElement>(".wm-room")) {
    const img = el.querySelector<HTMLImageElement>("img.wm-art"), b = G.roomBox(el.dataset.place as RoomKey);
    if (img?.complete && img.naturalWidth) g.drawImage(img, b.x0 - hb.x0, b.y0 - hb.y0, b.x1 - b.x0, b.y1 - b.y0);
  }
}

/*
  Below a device pixel to their pixel (the island's level), the rooms shrunk by the browser were a blur
  of their colours (thousands of them where the art has a couple of hundred). Each is drawn again as the
  chart is (pixelArt): into a canvas the size it is shown, its corner on a whole device pixel (so two
  rooms that meet share the same pixel edge), each pixel one of the room's own colours.
*/
function sharpRooms(): void {
  const d = dpr(), s = view.z * d; // device px a map px (a pixel of the rooms' pictures)
  const on = s < 1;
  world.classList.toggle("is-rooms-sharp", on);
  if (!on) return;
  for (const el of world.querySelectorAll<HTMLElement>(".wm-room")) {
    const img = el.querySelector<HTMLImageElement>("img.wm-art"), cv = el.querySelector<HTMLCanvasElement>("canvas.wm-room-sharp");
    if (!img || !cv || !img.complete || !img.naturalWidth) continue;
    const b = G.roomBox(el.dataset.place as RoomKey);
    const x0 = Math.round(b.x0 * s), y0 = Math.round(b.y0 * s), w = Math.round(b.x1 * s) - x0, h = Math.round(b.y1 * s) - y0;
    cv.style.left = px(x0 / s - b.x0);
    cv.style.top = px(y0 / s - b.y0);
    cv.style.width = px(w / s);
    cv.style.height = px(h / s);
    if (cv.width === w && cv.height === h && cv.dataset.src === img.currentSrc) continue;
    cv.width = w;
    cv.height = h;
    cv.dataset.src = img.currentSrc;
    const g = cv.getContext("2d", { willReadFrequently: true });
    if (!g) continue;
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = "high";
    g.clearRect(0, 0, w, h);
    g.drawImage(img, 0, 0, w, h);
    pixelArt(cv, g, img, w, h, true);
  }
}

/*
  The chart made smaller as pixel art: each pixel the one of the chart's own colours nearest to what it
  covers (flat colour, never a blend of two), and its outlines kept whole: a pixel that covers at least
  two fifths of outline is outline (its own colour, nearest), and the rest is what is left once the
  outline's share is taken out. (The outlines are the chart's darkest colours; a blend that left them a
  share each side drew a line as a smear, or broke it.) A room's own rim (`rim`: its pixels next to clear
  ones or the picture's edge) is outline from an eighth of a share up: the art's one-pixel outline round its
  walls was a fifth of each rim pixel at the island's level, so the rim came out the walls' white with the
  outline only at the corners (two lines' worth), a dark dot at each.
*/
const INK_LUM = 72, RIM_INK = 32;
interface ChartKit {
  src: string;
  /** The chart's own colours, r g b. */
  pal: Uint8Array;
  n: number;
  /** Its outlines alone (every other pixel clear). */
  ink: HTMLCanvasElement;
  /** Nearest colour, by 5 bits a channel (-1: not yet found). */
  near: Int16Array;
}
/** Each picture's (the chart's, each room's). */
const kits = new Map<string, ChartKit>();
function kitFor(img: HTMLImageElement): ChartKit | null {
  const had = kits.get(img.currentSrc);
  if (had) return had;
  const W = img.naturalWidth, H = img.naturalHeight;
  const ink = document.createElement("canvas");
  ink.width = W;
  ink.height = H;
  const g = ink.getContext("2d", { willReadFrequently: true });
  if (!g) return null;
  g.drawImage(img, 0, 0);
  const im = g.getImageData(0, 0, W, H), p = im.data;
  const seen = new Set<number>(), pal: number[] = [];
  let last = -1;
  for (let i = 0; i < p.length; i += 4) {
    // (a room's clear corners are no colour of it, nor outline)
    if (p[i + 3] < 128) {
      p[i + 3] = 0;
      continue;
    }
    const key = (p[i] << 16) | (p[i + 1] << 8) | p[i + 2];
    if (key !== last && !seen.has(key) && seen.size < 256) {
      seen.add(key);
      pal.push(p[i], p[i + 1], p[i + 2]);
    }
    last = key;
    p[i + 3] = p[i] * 0.299 + p[i + 1] * 0.587 + p[i + 2] * 0.114 < INK_LUM ? 255 : 0;
  }
  g.putImageData(im, 0, 0);
  const kit = { src: img.currentSrc, pal: Uint8Array.from(pal), n: pal.length / 3, ink, near: new Int16Array(32768).fill(-1) };
  kits.set(img.currentSrc, kit);
  return kit;
}
/** The last ones made (a map opened again at the same size puts them straight back). */
const artMade = new Map<string, ImageData>();
/** Each canvas's latest job: an older one still running stops. */
const artJobs = new WeakMap<HTMLCanvasElement, number>();
const newJob = (cv: HTMLCanvasElement): number => {
  const j = (artJobs.get(cv) ?? 0) + 1;
  artJobs.set(cv, j);
  return j;
};
function pixelArt(cv: HTMLCanvasElement, g: CanvasRenderingContext2D, img: HTMLImageElement, w: number, h: number, rim = false): void {
  const key = `${img.currentSrc} ${w}x${h}`, job = newJob(cv);
  const made = artMade.get(key);
  if (made) {
    g.putImageData(made, 0, 0);
    return;
  }
  // (the colours and the outlines found first, on their own: each step its own task, none long)
  const t = kits.get(img.currentSrc);
  if (!t) {
    window.setTimeout(() => {
      if (job !== artJobs.get(cv) || cv.width !== w || cv.height !== h) return;
      if (kitFor(img)) window.setTimeout(() => job === artJobs.get(cv) && pixelArt(cv, g, img, w, h, rim), 0);
    }, 0);
    return;
  }
  const out = g.getImageData(0, 0, w, h), A = out.data;
  const lc = document.createElement("canvas");
  lc.width = w;
  lc.height = h;
  const lg = lc.getContext("2d", { willReadFrequently: true });
  if (!lg) return;
  lg.imageSmoothingEnabled = true;
  lg.imageSmoothingQuality = "high";
  lg.drawImage(t.ink, 0, 0, w, h);
  const I = lg.getImageData(0, 0, w, h).data;
  const { pal, n, near } = t;
  // (in slices of a few ms, so opening the map never holds a frame up; the smooth picture shows meanwhile)
  let i = 0;
  const run = (): void => {
    if (job !== artJobs.get(cv) || cv.width !== w || cv.height !== h) return;
    const until = performance.now() + 6;
    while (i < A.length && performance.now() < until) {
      for (const stop = Math.min(A.length, i + 4 * 8192); i < stop; i += 4) {
        let r = I[i], gg = I[i + 1], b = I[i + 2];
        const a = I[i + 3];
        const q = i >> 2, x = q % w, row = (q - x) / w, W4 = 4 * w;
        const onRim =
          rim && a >= RIM_INK && A[i + 3] >= 128 &&
          (x === 0 || row === 0 || x === w - 1 || row === h - 1 || A[i - 1] < 128 || A[i + 7] < 128 || A[i - W4 + 3] < 128 || A[i + W4 + 3] < 128);
        // (at least two fifths outline: the outline's colour; else what is left without it)
        if (a < 102 && !onRim) {
          const m = a / 255, f = 1 / (1 - m);
          r = (A[i] - m * r) * f;
          gg = (A[i + 1] - m * gg) * f;
          b = (A[i + 2] - m * b) * f;
        }
        const k5 =
          ((r <= 0 ? 0 : r >= 255 ? 31 : (r * 0.12157 + 0.5) | 0) << 10) |
          ((gg <= 0 ? 0 : gg >= 255 ? 31 : (gg * 0.12157 + 0.5) | 0) << 5) |
          (b <= 0 ? 0 : b >= 255 ? 31 : (b * 0.12157 + 0.5) | 0);
        let j = near[k5];
        if (j < 0) {
          const R = ((k5 >> 10) * 255) / 31, Gc = (((k5 >> 5) & 31) * 255) / 31, B = ((k5 & 31) * 255) / 31;
          let best = Infinity;
          for (let q = 0; q < n; q++) {
            const dr = pal[q * 3] - R, dg = pal[q * 3 + 1] - Gc, db = pal[q * 3 + 2] - B;
            const e = dr * dr + dg * dg + db * db;
            if (e < best) {
              best = e;
              j = q;
            }
          }
          near[k5] = j;
        }
        A[i] = pal[j * 3];
        A[i + 1] = pal[j * 3 + 1];
        A[i + 2] = pal[j * 3 + 2];
        // (a room's edge: in or out, as its own art has it)
        A[i + 3] = A[i + 3] < 128 ? 0 : 255;
      }
    }
    if (i < A.length) {
      window.setTimeout(run, 0);
      return;
    }
    g.putImageData(out, 0, 0);
    if (artMade.size > 12) artMade.clear();
    artMade.set(key, out);
  };
  window.setTimeout(run, 0);
}

/** Draw the world at `view` and move the overlay to match. */
function apply(): void {
  const d = dpr();
  // whole device pixels for the world's corner, so a crisp zoom stays crisp
  const x = Math.round(view.x * d) / d, y = Math.round(view.y * d) / d;
  world.style.transform = `translate(${x}px,${y}px) scale(${view.z})`;
  world.style.setProperty("--z", String(view.z));
  // the rooms (and the fog's pixels) hard-edged when shown big, smoothed when shrunk
  world.classList.toggle("is-crisp", view.z * d >= 1.5);
  sharpLater();
  world.classList.toggle("is-fog-crisp", view.z * G.TILE / G.FOG_PPT * d >= 2);
  const { w, h } = stageSize();
  // name plates are no use while the house is small: only the island's shows then
  // (the rooms' own plates once the house is drawn big enough for them not to cover it)
  const hb = G.houseBox(), close = (hb.x1 - hb.x0) * view.z > 440;
  win.classList.toggle("is-far", !close);
  // the finds tally sits in the bottom corner: a plate pushed to the edge goes above it
  const corners = (["wm-finds"] as const).flatMap((c) => {
    const el = stage.querySelector<HTMLElement>("." + c);
    return el && el.offsetWidth ? [{ x0: el.offsetLeft, x1: el.offsetLeft + el.offsetWidth, y0: el.offsetTop }] : [];
  });
  for (const p of pins) {
    let sx = x + p.at[0] * view.z, sy = y + p.at[1] * view.z;
    // plates and the marker belong to their spot: off the stage, they are not shown (but for the island's, which stands for all of it)
    const off = sx < -4 || sx > w + 4 || sy < -4 || sy > h + 4;
    p.el.classList.toggle("is-off", off && p.el.dataset.tag !== "island");
    if (p.kind === "tag" || p.kind === "note") {
      // plates stay on the stage (they hang from a zero-width row: measure what is in it)
      if (!p.w) {
        const kids = Array.from(p.el.children) as HTMLElement[];
        p.w = Math.max(0, ...kids.map((c) => c.offsetWidth));
        p.h = p.el.offsetHeight;
      }
      const half = p.w / 2;
      sx = Math.min(w - 8 - half, Math.max(8 + half, sx));
      sy = Math.min(h - 8 - p.h, Math.max(8, sy));
      for (const k of corners) if (sx + half > k.x0 && sx - half < k.x1 && sy + p.h > k.y0 - 6) sy = k.y0 - 6 - p.h;
    }
    p.el.style.transform = `translate(${Math.round(sx)}px,${Math.round(sy)}px)`;
    if (p.kind === "you") {
      const on = (b: G.Box): G.Box => ({ x0: x + b.x0 * view.z, x1: x + b.x1 * view.z, y0: y + b.y0 * view.z, y1: y + b.y1 * view.z });
      placeYouTag(p.el, sx, sy, w, h, on(hb), cur === "island" ? null : G.ROOM_ORDER.filter((k) => k !== cur).map((k) => on(G.roomBox(k))));
    }
  }
}

/**
 * The marker's plate: slid sideways to stay on the stage, and under the feet if there is no room above,
 * or if above it would lie over the house (`house`: its box on the stage). Indoors (`others`: the other
 * rooms' boxes on the stage) a plate that would lie over another room (the lounge's over the gym, with
 * the house drawn small on a phone) hangs over the house instead, or under it if there is no room above.
 */
function placeYouTag(you: HTMLElement, sx: number, sy: number, w: number, h: number, house: G.Box, others: G.Box[] | null): void {
  const tag = you.querySelector<HTMLElement>(".wm-you-tag");
  if (!tag) return;
  const half = tag.offsetWidth / 2, edge = 6, th = tag.offsetHeight;
  let nudge = 0;
  if (sx - half < edge) nudge = edge - (sx - half);
  else if (sx + half > w - edge) nudge = w - edge - (sx + half);
  you.style.setProperty("--nudge", Math.round(nudge / 2) * 2 + "px");
  const lift = SMALL?.matches ? TAG_LIFT_SMALL : TAG_LIFT, top = sy - lift - th, x0 = sx + nudge - half, x1 = sx + nudge + half;
  const over = (b: G.Box): boolean => x1 > b.x0 && x0 < b.x1 && sy - lift > b.y0 && top < b.y1;
  let low = top < edge || (!others && over(house)), up = lift, down = 0;
  if (others?.some(over)) {
    const GAP = 6;
    if (house.y0 - GAP - th >= edge) up = Math.max(lift, sy - (house.y0 - GAP));
    else if (house.y1 + GAP + th <= h - edge) {
      low = true;
      down = house.y1 + GAP - sy;
    }
  }
  you.style.setProperty("--lift", up === lift ? "" : Math.round(up) + "px");
  you.style.setProperty("--drop", down ? Math.round(down) + "px" : "");
  you.classList.toggle("is-low", low);
}

/** Frame the map on where the player is: the house when indoors, the whole island outdoors. */
function frame(): void {
  const { w, h } = stageSize();
  levels = stopsNow(w, h);
  if (cur === "island") {
    const b = G.tileBox(G.ISLAND_FRAME);
    setGoal(G.look(levels.island, (b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, w / 2, h / 2, w, h), true);
  } else {
    const b = G.houseFrame();
    setGoal(G.look(levels.house, (b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, w / 2, h / 2, w, h), true);
  }
}

function settle(): void {
  const { w, h } = stageSize();
  // keep what is in the middle in the middle, at the same level
  const was = levels;
  levels = stopsNow(w, h);
  const mx = (w / 2 - view.x) / view.z, my = (h / 2 - view.y) / view.z;
  const z = Math.abs(view.z - was.house) < 1e-6 ? levels.house : Math.abs(view.z - was.island) < 1e-6 ? levels.island : view.z;
  setGoal(G.look(z, mx, my, w / 2, h / 2, w, h), true);
}

/** Zoom one level in or out: to the house level it frames the house, to the island level the island, and beyond, the middle of the stage. */
function step(dir: 1 | -1): void {
  const { w, h } = stageSize();
  const z = G.nextStop(levels.all, raf ? goal.z : view.z, dir);
  const b = z === levels.house ? G.houseFrame() : z === levels.island ? G.tileBox(G.ISLAND_FRAME) : null;
  if (b) setGoal(G.look(z, (b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, w / 2, h / 2, w, h));
  else zoomAt(z, w / 2, h / 2);
}

// ---------- open / close ----------
export function open(): void {
  // the opening cinematic owns the player until it finishes: the map (and its
  // fast travel) must not interrupt it
  if (isOpen || game?.isIntro()) return;
  isOpen = true;
  if (hideTimer) clearTimeout(hideTimer);
  hideTimer = null;
  const active = document.activeElement;
  cameFrom = active instanceof HTMLElement && active !== document.body ? active : null;
  build();
  modal.classList.remove("hidden");
  modal.setAttribute("aria-hidden", "false");
  frame();
  settle();
  // force the closed styles to apply before the open ones, so the entrance plays
  void modal.offsetWidth;
  modal.classList.add("in");
  win.focus({ preventScroll: true });
  document.addEventListener("keydown", onKey, true);
  game?.pause(true);
  onToggle(true);
}

export function close(): void {
  if (!isOpen) return;
  isOpen = false;
  document.removeEventListener("keydown", onKey, true);
  modal.classList.remove("in");
  modal.setAttribute("aria-hidden", "true");
  if (raf) cancelAnimationFrame(raf);
  raf = 0;
  hideTimer = setTimeout(
    () => {
      modal.classList.add("hidden");
      world.innerHTML = "";
      over.innerHTML = "";
      pins = [];
      hideTimer = null;
    },
    reducedMotion() ? 0 : 190,
  );
  // hand the keyboard back to whatever had it
  if (cameFrom && cameFrom.isConnected) cameFrom.focus({ preventScroll: true });
  else (document.activeElement as HTMLElement | null)?.blur?.();
  cameFrom = null;
  game?.pause(isOverlayOpen());
  onToggle(false);
}

function go(place: PlaceKey): void {
  close();
  dismissOverlay(); // a game left waiting behind the map stays behind
  if (place === "island") game?.goOutside();
  else game?.travelTo(place);
}

// ---------- keyboard ----------
const hits = (): HTMLElement[] => Array.from(world.querySelectorAll<HTMLElement>(".wm-hit"));

/** Centre of a place, map px (the island's: in front of the house). */
function centreOf(el: HTMLElement): Pt {
  const k = el.dataset.go as PlaceKey;
  if (k === "island") return ISLAND_TAG;
  const b = G.roomBox(k);
  return [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
}

/**
 * Move the focus to the nearest place in a direction: first inside a quarter-turn
 * cone, then in a wider one (but never to a place that is mostly off to the side:
 * the game room is not "down" from the lounge just because it hangs a little lower).
 */
function stepFocus(dx: number, dy: number): void {
  const all = hits();
  if (!all.length) return;
  const curEl = all.find((el) => el === document.activeElement);
  const from = curEl ? centreOf(curEl) : hereAt;
  let best: HTMLElement | null = null, bestCost = Infinity;
  for (const wide of [false, true]) {
    for (const el of all) {
      if (el === curEl) continue;
      const c = centreOf(el);
      const along = (c[0] - from[0]) * dx + (c[1] - from[1]) * dy;
      const across = Math.abs((c[0] - from[0]) * dy) + Math.abs((c[1] - from[1]) * dx);
      if (along <= 0 || across > along * (wide ? 4 : 1)) continue;
      // nearest first, but a place far off to the side counts as further away
      const cost = Math.hypot(along, across) * (1 + (2 * across) / along);
      if (cost < bestCost) {
        bestCost = cost;
        best = el;
      }
    }
    if (best) break;
  }
  if (best) focusPlace(best);
}

/** Focus a place, and bring it into view if it is not. */
function focusPlace(el: HTMLElement): void {
  el.focus({ preventScroll: true });
  const [mx, my] = centreOf(el);
  const { w, h } = stageSize();
  const v = raf ? goal : view;
  const sx = v.x + mx * v.z, sy = v.y + my * v.z;
  if (sx < 40 || sx > w - 40 || sy < 40 || sy > h - 40) setGoal(G.look(v.z, mx, my, w / 2, h / 2, w, h));
}

const ARROWS: Record<string, Pt> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

function onKey(e: KeyboardEvent): void {
  if (!isOpen) return;
  const k = e.key;
  const plain = !e.ctrlKey && !e.metaKey && !e.altKey;
  const done = (): void => {
    e.preventDefault();
    e.stopPropagation();
  };
  if (k === "Escape" || (plain && k.toLowerCase() === "m")) {
    done();
    if (!e.repeat) close();
  } else if (ARROWS[k] && plain) {
    done();
    stepFocus(ARROWS[k][0], ARROWS[k][1]);
  } else if (plain && (k === "+" || k === "=" || k === "-" || k === "_")) {
    done();
    step(k === "+" || k === "=" ? 1 : -1);
  } else if (k === "Tab") {
    // keep the focus inside the window
    const ring = [...hits(), closeBtn];
    const i = ring.indexOf(document.activeElement as HTMLElement);
    done();
    const next = ring[(i < 0 ? (e.shiftKey ? ring.length - 1 : 0) : i + (e.shiftKey ? -1 : 1) + ring.length) % ring.length];
    if (next.classList.contains("wm-hit")) focusPlace(next);
    else next.focus({ preventScroll: true });
  } else if ((k === "Enter" || k === " ") && plain) {
    // the game swallows Space, so press the focused control here
    const el = document.activeElement as HTMLElement | null;
    if (el && modal.contains(el) && (el.classList.contains("wm-hit") || el.tagName === "BUTTON")) {
      done();
      if (!e.repeat) el.click();
    }
  }
}

// ---------- pointer: drag to pan, wheel and pinch to zoom ----------
function bindPointer(): void {
  const down = new Map<number, { x: number; y: number }>();
  let start: { view: View; x: number; y: number; d: number } | null = null;
  let dragged = false;
  const rel = (e: { clientX: number; clientY: number }): Pt => {
    const r = stage.getBoundingClientRect();
    // (the window is drawn a little small while its entrance plays)
    const k = stage.offsetWidth ? r.width / stage.offsetWidth : 1;
    return [(e.clientX - r.left) / k - stage.clientLeft, (e.clientY - r.top) / k - stage.clientTop];
  };
  const mid = (): { x: number; y: number; d: number } => {
    const ps = [...down.values()];
    if (ps.length < 2) return { x: ps[0].x, y: ps[0].y, d: 0 };
    return { x: (ps[0].x + ps[1].x) / 2, y: (ps[0].y + ps[1].y) / 2, d: Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y) };
  };
  const begin = (): void => {
    const m = mid();
    start = { view: raf ? { ...goal } : { ...view }, x: m.x, y: m.y, d: m.d };
    if (raf) {
      cancelAnimationFrame(raf);
      raf = 0;
      view = { ...start.view };
      apply();
    }
  };
  stage.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const [x, y] = rel(e);
    down.set(e.pointerId, { x, y });
    if (down.size === 1) dragged = false;
    if (down.size <= 2) begin();
  });
  window.addEventListener("pointermove", (e) => {
    if (!down.has(e.pointerId) || !start) return;
    const [x, y] = rel(e);
    down.set(e.pointerId, { x, y });
    const m = mid();
    if (!dragged && Math.hypot(m.x - start.x, m.y - start.y) < 5 && down.size < 2) return;
    if (!dragged) stage.setPointerCapture?.(e.pointerId);
    dragged = true;
    stage.classList.add("is-dragging");
    const { w, h } = stageSize();
    const s = start.view;
    // a pinch zooms about the point between the fingers; one finger (or the mouse) pans
    const z = down.size > 1 && start.d > 0 ? Math.min(levels.max, Math.max(levels.island, (s.z * m.d) / start.d)) : s.z;
    const mx = (start.x - s.x) / s.z, my = (start.y - s.y) / s.z;
    setGoal(G.look(z, mx, my, m.x, m.y, w, h), true);
  });
  const end = (e: PointerEvent): void => {
    if (!down.delete(e.pointerId)) return;
    if (down.size) {
      begin(); // one finger left: carry on panning from here
      return;
    }
    const from = start?.view.z;
    start = null;
    stage.classList.remove("is-dragging");
    snapNear(from);
  };
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", end);
  // a drag that ends over a place is not a click on it
  stage.addEventListener(
    "click",
    (e) => {
      if (!dragged) return;
      dragged = false;
      e.preventDefault();
      e.stopPropagation();
    },
    true,
  );
  let wheelEnd: ReturnType<typeof setTimeout> | null = null;
  let wheelFrom = 0;
  stage.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
      // (a trackpad pinch arrives as a wheel with ctrl held, in finer steps)
      const was = raf ? goal.z : view.z;
      const z = was * Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0016));
      const [x, y] = rel(e);
      zoomAt(z, x, y);
      if (wheelEnd) clearTimeout(wheelEnd);
      else wheelFrom = was;
      wheelEnd = setTimeout(() => {
        wheelEnd = null;
        snapNear(wheelFrom);
      }, 180);
    },
    { passive: false },
  );
}

/*
  After a wheel or a pinch (that began at zoom `from`): close to a level, settle on it; otherwise, from a
  pixel of the chart a device pixel up, on the next whole number of device pixels to its pixel the way
  the zoom went (the one it just passed, when that is close), where the chart is sharp. Below one device
  pixel to its pixel the chart is drawn as pixel art at any zoom (sharpChart).
*/
function snapNear(from?: number): void {
  const v = raf ? goal : view;
  let near = levels.all.find((s) => Math.abs(Math.log(v.z / s)) < 0.07);
  const d = dpr(), k = v.z * d * CHART_PX;
  if (near === undefined && k > 1 + 1e-6) {
    const lo = Math.floor(k), hi = Math.ceil(k);
    const zoomIn = from === undefined || v.z >= from;
    const whole = zoomIn ? (k / lo < 1.07 ? lo : hi) : hi / k < 1.07 ? hi : lo;
    near = whole / (d * CHART_PX);
  }
  if (near !== undefined && Math.abs(near - v.z) > 1e-9) {
    const { w, h } = stageSize();
    zoomAt(near, w / 2, h / 2);
  }
}

// ---------- wiring ----------
/** `toggled` hears of every opening and closing (the header lights its map button). */
export function init(g: GameApi, toggled: (open: boolean) => void): void {
  game = g;
  onToggle = toggled;
  // the overlay lives in the stage, over the world
  over = document.createElement("div");
  over.className = "wm-over";
  stage.append(over);

  // pointing at a place (or tabbing to it) puts its name up
  const hot = (e: Event, on: boolean): void => {
    const k = (e.target as HTMLElement).closest<HTMLElement>(".wm-hit")?.dataset.go;
    if (k) over.querySelector(`[data-tag="${k}"]`)?.classList.toggle("is-hot", on);
  };
  world.addEventListener("pointerover", (e) => hot(e, true));
  world.addEventListener("pointerout", (e) => hot(e, false));
  world.addEventListener("focusin", (e) => hot(e, true));
  world.addEventListener("focusout", (e) => hot(e, false));
  world.addEventListener("click", (e) => {
    const hit = (e.target as HTMLElement).closest<HTMLElement>(".wm-hit");
    const to = hit?.dataset.go as PlaceKey | undefined;
    if (to) go(to);
  });
  closeBtn.addEventListener("click", close);
  // a click on the dimmed page around the window closes it
  modal.addEventListener("click", (e) => {
    if (e.target === modal) close();
  });
  bindPointer();
  window.addEventListener("resize", () => {
    if (isOpen) settle();
  });
  // fetch the pictures once the game has had its turn, so the first open is quick
  setTimeout(() => {
    for (const n of [...G.ROOM_ORDER, "fog", "fog-a", "fog-b", "unknown-q", "find-wisp", "find-bottle", "find-fish"]) new Image().src = PNG(n);
    new Image().src = ART("island.webp");
  }, 2500);
}
