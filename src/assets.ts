/* ============================================================
   ASSETS — image loader + spritesheet metadata.
   Pictures load in two waves. The first is what the title screen
   and the first room show (the lounge, the people and pets in it):
   it starts on import, and the loading bar counts exactly it. The
   second (the other rooms, everyone else, the TV channels, the
   About photo) starts the moment the first is in, while the
   visitor is still on the title screen, so the other rooms are
   there long before anyone can walk to them.
   ============================================================ */

import { asset } from "./asset";

const images: Record<string, HTMLImageElement> = {};
let total = 0; // first-wave pictures
let done = 0; // ... of them loaded (or failed: a missing picture must not hold the door shut)
let lastProgressAt = performance.now();
const later: [string, string][] = [];
let laterStarted = false;

function fetchImage(key: string, src: string, first: boolean): void {
  const img = new Image();
  // the first wave goes ahead of everything else the page asks for; the second waits its turn
  img.fetchPriority = first ? "high" : "low";
  const settle = (): void => {
    if (!first) return;
    done++;
    lastProgressAt = performance.now();
    if (done >= total) startSecondWave();
  };
  img.onload = settle;
  img.onerror = () => {
    console.warn("missing asset", src);
    settle();
  };
  img.src = asset(src);
  images[key] = img;
}
/** Queue a picture. A key not in the first wave reads as missing (undefined) until its wave starts. */
function load(key: string, src: string, first = false): void {
  if (first) {
    total++;
    fetchImage(key, src, true);
  } else later.push([key, src]);
}
function startSecondWave(): void {
  if (laterStarted) return;
  laterStarted = true;
  for (const [key, src] of later) fetchImage(key, src, false);
}

// ---- first wave: the title screen (the lounge and three of its regulars) and the rest of the lounge ----
load("room_lounge", "assets/rooms/LoungeRoom_base.png", true);
load("room_lounge_props", "assets/rooms/LoungeRoom_props.png", true);
load("room_lounge_top", "assets/rooms/LoungeRoom_top.png", true);
// characters (32x64 frames): the player, the title screen's two, and Bob, who is in the lounge too
for (const n of ["Player", "Dino", "Alex", "Bob"]) load("char_" + n, "assets/chars/" + n + ".png", true);
// pets (own sheets, scripts/build_pets.py: idle + being-petted rows); both live in the lounge
load("pet_dog", "assets/pets/dog.png", true);
load("pet_cat", "assets/pets/cat.png", true);

// ---- second wave, in the order they are likely to be wanted ----
// the hand that pets them, which the 3D view draws on its own (its 2D frames have it drawn in; until it comes
// the 3D pet is petted without it)
load("pet_hand", "assets/pets/hand.png", false);
// rooms (base = below player, top = above player), through the lounge's side doors first
for (const [key, file] of [["game", "Game"], ["music", "Music"], ["gym", "gym"]]) {
  load("room_" + key, "assets/rooms/" + file + "_base.png");
  load("room_" + key + "_props", "assets/rooms/" + file + "_props.png");
  load("room_" + key + "_top", "assets/rooms/" + file + "_top.png");
}
for (const n of ["Drod", "DJ", "Girl", "Gojo"]) load("char_" + n, "assets/chars/" + n + ".png");
// portraits (64x64 frames, talking)
for (const n of ["Player", "Bob", "Dino", "Alex", "Drod", "DJ", "Girl", "Gojo"]) {
  load("port_" + n, "assets/portraits/" + n + ".png");
}

// animated TV channels — each sheet is 24 frames laid out horizontally, every
// cell 96x64. The TV artwork (bezel + screen) sits at x2..93 / y2..43 inside its
// cell; only the screen content animates, so one fixed crop works for every
// frame. Played over the lounge TV when switched on.
load("tv_ch0", "assets/props/tv_news.png");
load("tv_ch1", "assets/props/tv_hospital.png");
load("tv_ch2", "assets/props/tv_hospital2.png");
// animated props — speaker/amp the jukebox plays through (3 frames, 32x64)
load("prop_speaker", "assets/props/speaker.png");

// About-panel portrait — fetched ahead so the About panel shows the photo instantly.
load("photo_ryan", "assets/photo/ryan.jpg");
// (The map's pictures are fetched by map.ts itself, at the URLs it uses.)

export function getImage(key: string): HTMLImageElement | undefined {
  return images[key];
}
/** How much of the first wave is in, 0..1: what the loading bar shows. */
export function assetsProgress(): number {
  return total ? done / total : 1;
}
/** The title screen and the first room have everything they draw. */
export function assetsReady(): boolean {
  return done >= total;
}
/** Milliseconds since the first wave last moved (to spot a stalled connection). */
export function stalledFor(): number {
  return assetsReady() ? 0 : performance.now() - lastProgressAt;
}

// ---- sprite layout constants ----
export const CHAR_FW = 32;
export const CHAR_FH = 64;
// row index in sheet for idle (1) and walk (2)
export const ROW_IDLE = 1;
export const ROW_WALK = 2;
// first column for each facing direction (6 frames each)
export const DIR_COL: Record<string, number> = { right: 0, up: 6, left: 12, down: 18 };
export const DIR_FRAMES = 6;

export const PORT_FW = 64;
export const PORT_FH = 64;
export const PORT_FRAMES = 30;
export const PORT_COLS = 10;

// speaker sheet: 3 frames laid out horizontally, each cell 32x64.
// The speaker art sits in the TOP of each cell (alpha bbox y:6..46), so it
// anchors at content-bottom (46), not the cell bottom.
export const SPK_FW = 32;
export const SPK_FH = 64;
export const SPK_FRAMES = 3;
export const SPK_CONTENT_BOTTOM = 46;

// TV channel sheets: 24 frames of 96x64. The TV (bezel+screen) occupies the
// sub-rect [TV_SX,TV_SY,TV_SW,TV_SH] of each cell; draw just that over the
// lounge TV so the bezels line up. TV_FPS matches the source GIFs (10fps).
export const TV_FW = 96;
export const TV_FH = 64;
export const TV_FRAMES = 24;
export const TV_FPS = 10;
export const TV_SX = 2;
export const TV_SY = 2;
export const TV_SW = 92;
export const TV_SH = 42;
