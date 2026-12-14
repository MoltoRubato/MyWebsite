/* ============================================================
   PROGRESS — site-wide visit tracking + achievements.
   Pure module: imports nothing from game/activities, everyone
   imports it. One versioned localStorage blob; in-memory object
   is the source of truth, saved after every mutation. Toasts are
   created lazily so the module also loads in the vitest node env.
   ============================================================ */
import type { RoomKey } from "./core/types";
import { FISH } from "./yard/fishing";

// The key keeps its old name; the blob inside carries its own version (v).
const LS_KEY = "rw_progress_v1";

export type NumKey =
  | "chessWins"
  | "chessLosses"
  | "chessDraws"
  | "poolWins"
  | "poolLosses"
  | "trickshotStars"
  | "gymBest"
  | "pokerChips"
  | "pokerHands"
  | "pianoNotes"
  | "beatsDownloaded"
  | "tracksPlayed"
  | "petsGiven"
  | "buttonPresses"
  | "rackStars"
  | "fishCaught"
  | "fishBestGrams"
  | "buoyBestMs"
  | "skipBest"
  | "mallowsRoasted"
  | "mallowsGolden"
  | "roastBest";

export type FlagKey =
  | "guestbookSigned"
  | "pressedButton"
  | "pokerBusted"
  | "pokerBigWin"
  | "rackPar"
  | "yardVisited"
  | "fishedAtNight"
  | "boated"
  | "swam"
  | "mallowBurnt"
  | `bottle_${number}`
  | `islet_${number}`
  | `fish_${string}`
  | `wisp_${number}`
  | `room_${RoomKey}`
  | `pet_${string}`
  | `track_${string}`;

// Keys where record() keeps the best value instead of overwriting.
const MAX_KEYS: ReadonlySet<NumKey> = new Set<NumKey>(["gymBest", "pokerChips", "trickshotStars", "rackStars", "fishBestGrams", "skipBest", "roastBest"]);

/** One kind of fish in the journal: how many were landed and the heaviest (grams, 0 = not known). */
export interface FishLog {
  n: number;
  best: number;
}

/**
 * The journal: what has been found out on the island, kept so it can be read
 * again (the Trophies window's Journal tab). Bottles and wisps are their index
 * in yard/layout.ts, in the order they were found; fish are keyed by Fish.key.
 * The flags (bottle_N, wisp_N, fish_<key>) stay as they were: achievements and
 * the map's tally read those.
 */
export interface Finds {
  bottles: number[];
  wisps: number[];
  fish: Record<string, FishLog>;
}

export interface ProgressData {
  v: 2;
  nums: Partial<Record<NumKey, number>>;
  flags: Partial<Record<string, true>>;
  ach: Record<string, number>; // achievement id -> unlock timestamp
  finds: Finds;
}

/** Marshmallow grades (yard/roast.ts) from worst to best; "roastBest" keeps 1 + the best one's index. */
export const ROAST_ORDER = ["burnt", "raw", "light", "dark", "toasty", "golden", "perfect"] as const;

export interface Achievement {
  id: string;
  title: string;
  desc: string;
  hidden?: boolean;
  cond(p: ProgressData): boolean;
}

export type ProgressEvent = { type: "change"; key: string } | { type: "achievement"; def: Achievement };

const hasStorage = typeof localStorage !== "undefined";
const hasDOM = typeof document !== "undefined";

function blank(): ProgressData {
  return { v: 2, nums: {}, flags: {}, ach: {}, finds: { bottles: [], wisps: [], fish: {} } };
}

const isObj = (o: unknown): o is Record<string, unknown> => !!o && typeof o === "object" && !Array.isArray(o);
const count = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);

/**
 * Bring a saved blob up to the current shape. Version 1 had no journal: what
 * it found is rebuilt from its flags. Every load also re-checks the flags, so a
 * find that was flagged without its journal entry is never lost.
 *
 * Version 1 kept one count and one best weight for all fish together. Those
 * belong to a kind only when it can be told: the only kind caught gets both,
 * and the overall best goes to the one kind caught whose weight range takes it.
 */
export function migrate(raw: unknown): ProgressData {
  if (!isObj(raw) || (raw.v !== 1 && raw.v !== 2) || !isObj(raw.nums) || !isObj(raw.flags) || !isObj(raw.ach)) return blank();
  const d = raw as unknown as ProgressData;
  const fresh = raw.v === 1 || !isObj(raw.finds);
  const f = (isObj(raw.finds) ? raw.finds : {}) as Partial<Finds>;
  const ids = (v: unknown): number[] => (Array.isArray(v) ? v.filter((i): i is number => Number.isInteger(i) && i >= 0) : []);
  const finds: Finds = { bottles: [...new Set(ids(f.bottles))], wisps: [...new Set(ids(f.wisps))], fish: {} };
  if (isObj(f.fish)) for (const [k, log] of Object.entries(f.fish)) if (isObj(log)) finds.fish[k] = { n: Math.max(1, count(log.n)), best: count(log.best) };

  // flags the journal does not have yet (all of them, coming from version 1)
  const flagged = (prefix: string): number[] =>
    Object.keys(d.flags)
      .filter((k) => k.startsWith(prefix) && /^\d+$/.test(k.slice(prefix.length)))
      .map((k) => Number(k.slice(prefix.length)))
      .sort((a, b) => a - b);
  for (const i of flagged("bottle_")) if (!finds.bottles.includes(i)) finds.bottles.push(i);
  for (const i of flagged("wisp_")) if (!finds.wisps.includes(i)) finds.wisps.push(i);
  const added: string[] = [];
  for (const k of Object.keys(d.flags)) {
    if (!k.startsWith("fish_")) continue;
    const key = k.slice(5); // the flag is "fish_" + the fish's own key ("fish_grey")
    if (!finds.fish[key]) {
      finds.fish[key] = { n: 1, best: 0 };
      added.push(key);
    }
  }
  if (fresh && added.length) {
    const caught = count(d.nums.fishCaught), best = count(d.nums.fishBestGrams);
    if (added.length === 1) finds.fish[added[0]] = { n: Math.max(1, caught), best };
    else if (best) {
      const fits = added.filter((key) => {
        const kind = FISH.find((x) => x.key === key);
        return !!kind && best >= kind.grams[0] && best <= kind.grams[1];
      });
      if (fits.length === 1) finds.fish[fits[0]].best = best;
    }
  }
  const nums = d.nums as Partial<Record<NumKey, number>>;
  // a golden marshmallow was the best there was to count before the best roast was kept
  if (!nums.roastBest && count(nums.mallowsGolden)) nums.roastBest = ROAST_ORDER.indexOf("golden") + 1;
  return { v: 2, nums, flags: d.flags, ach: d.ach, finds };
}

function load(): ProgressData {
  if (!hasStorage) return blank();
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) return migrate(JSON.parse(raw));
  } catch {
    /* corrupted / private mode — start fresh */
  }
  return blank();
}

const data: ProgressData = load();

// Migration: the gym combo trainer used a bare "gymBest2" key before this
// module existed. Seed from it once; the old key is left untouched.
if (hasStorage && data.nums.gymBest === undefined) {
  try {
    const old = parseInt(localStorage.getItem("gymBest2") || "", 10);
    if (Number.isFinite(old) && old > 0) data.nums.gymBest = old;
  } catch {
    /* ignore */
  }
}

function save(): void {
  if (!hasStorage) return;
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(data));
  } catch {
    /* ignore quota / private-mode errors */
  }
}

// ---------------------------------------------------------------- listeners
type Listener = (e: ProgressEvent) => void;
const listeners = new Set<Listener>();

export function subscribe(cb: Listener): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
function emit(e: ProgressEvent): void {
  listeners.forEach((cb) => {
    try {
      cb(e);
    } catch {
      /* a bad listener never breaks progress writes */
    }
  });
}

// ---------------------------------------------------------------- mutations
export function record(key: NumKey, value: number): void {
  if (!Number.isFinite(value)) return;
  const cur = data.nums[key] ?? 0;
  const next = MAX_KEYS.has(key) ? Math.max(cur, value) : value;
  if (next === cur && data.nums[key] !== undefined) return;
  data.nums[key] = next;
  save();
  emit({ type: "change", key });
  evaluate();
}

export function inc(key: NumKey, by = 1): void {
  data.nums[key] = (data.nums[key] ?? 0) + by;
  save();
  emit({ type: "change", key });
  evaluate();
}

export function flag(name: FlagKey): void {
  if (data.flags[name]) return; // idempotent — never re-toasts
  data.flags[name] = true;
  save();
  emit({ type: "change", key: name });
  evaluate();
}

export function hasFlag(name: FlagKey): boolean {
  return !!data.flags[name];
}

export function num(key: NumKey): number {
  return data.nums[key] ?? 0;
}

export function get(): Readonly<ProgressData> {
  return data;
}

/** Count flags matching a prefix, e.g. flagCount("track_") = distinct tracks played. */
export function flagCount(prefix: string): number {
  let n = 0;
  for (const k in data.flags) if (k.startsWith(prefix)) n++;
  return n;
}

// ---------------------------------------------------------------- the journal
/** A bottle scooped out of the lake (its index in yard/layout.ts BOTTLES). */
export function findBottle(i: number): void {
  if (!data.finds.bottles.includes(i)) {
    data.finds.bottles.push(i);
    save();
  }
  flag(`bottle_${i}`);
}

/** A wisp collected (its index in yard/layout.ts WISPS). */
export function findWisp(i: number): void {
  if (!data.finds.wisps.includes(i)) {
    data.finds.wisps.push(i);
    save();
  }
  flag(`wisp_${i}`);
}

/** A fish landed: its kind's tally and best, the overall count and best, and the kind's flag. */
export function catchFish(key: string, grams: number): void {
  const log = data.finds.fish[key] ?? (data.finds.fish[key] = { n: 0, best: 0 });
  log.n += 1;
  if (Number.isFinite(grams)) log.best = Math.max(log.best, Math.round(grams));
  inc("fishCaught");
  flag(`fish_${key}`);
  record("fishBestGrams", grams);
}

/** A marshmallow judged at the campfire (a yard/roast.ts grade): keeps the best one. */
export function recordRoast(grade: string): void {
  const i = (ROAST_ORDER as readonly string[]).indexOf(grade);
  if (i >= 0) record("roastBest", i + 1);
}

export function finds(): Readonly<Finds> {
  return data.finds;
}

// ---------------------------------------------------------------- achievements
const ROOM_KEYS: RoomKey[] = ["lounge", "gym", "game", "music"];

export const ACHIEVEMENTS: Achievement[] = [
  { id: "tourist", title: "Grand Tour", desc: "Visited all four rooms. Still hasn't paid rent.", cond: (p) => ROOM_KEYS.every((r) => !!p.flags["room_" + r]) },
  { id: "drod-slayer", title: "Drod Slayer", desc: "Beat the resident chess champ. He's telling Ryan to nerf you.", cond: (p) => (p.nums.chessWins ?? 0) >= 1 },
  { id: "humbled", title: "Humbled", desc: "Lost to Drod three times. He keeps a tally. Of course he keeps a tally.", hidden: true, cond: (p) => (p.nums.chessLosses ?? 0) >= 3 },
  { id: "rack-champ", title: "Rack Champion", desc: "Won a game of 8-ball on Drod's own table.", cond: (p) => (p.nums.poolWins ?? 0) >= 1 },
  { id: "trick-artist", title: "Trickshot Artist", desc: "Earned 12 stars on the trick-shot table.", cond: (p) => (p.nums.trickshotStars ?? 0) >= 12 },
  { id: "combo-machine", title: "Combo Machine", desc: "Scored 600+ in Gojo's combo trainer.", cond: (p) => (p.nums.gymBest ?? 0) >= 600 },
  { id: "plate-perfect", title: "Plate Perfect", desc: "Re-racked Amelia's weights in the minimum moves.", cond: (p) => !!p.flags.rackPar },
  { id: "card-shark", title: "Card Shark", desc: "Stacked 1,500 chips at the card table.", cond: (p) => (p.nums.pokerChips ?? 0) >= 1500 },
  { id: "bankrupt", title: "Bankrupt Speedrun", desc: "Lost every chip. The dealer sends condolences.", hidden: true, cond: (p) => !!p.flags.pokerBusted },
  { id: "resident-dj", title: "Resident DJ", desc: "Spun 5 different tracks on the jukebox.", cond: (p) => flagCountIn(p, "track_") >= 5 },
  { id: "open-mic", title: "Open Mic", desc: "Played 100 notes on the piano. Neighbors filed exactly one complaint.", cond: (p) => (p.nums.pianoNotes ?? 0) >= 100 },
  { id: "producer", title: "Certified Producer", desc: "Downloaded a beat. It goes hard. Probably.", cond: (p) => (p.nums.beatsDownloaded ?? 0) >= 1 },
  { id: "left-a-mark", title: "Left a Mark", desc: "Signed the guestbook. Immortalized in localStorage and KV.", cond: (p) => !!p.flags.guestbookSigned },
  { id: "good-human", title: "Good Human", desc: "Petted both Mimi and Batman. They talk about you when you leave.", cond: (p) => !!p.flags.pet_Mimi && !!p.flags.pet_Batman },
  { id: "warned-you", title: "We Warned You", desc: "It said DO NOT PRESS.", hidden: true, cond: (p) => !!p.flags.pressedButton },
  { id: "fresh-air", title: "Fresh Air", desc: "Stepped out the front door. There was a whole lake out there.", cond: (p) => !!p.flags.yardVisited },
  { id: "first-catch", title: "Gone Fishing", desc: "Landed a fish off the dock. It was this big.", cond: (p) => (p.nums.fishCaught ?? 0) >= 1 },
  { id: "lake-legend", title: "Lake Legend", desc: "Caught six different kinds of fish. The lake files a complaint.", cond: (p) => flagCountIn(p, "fish_") >= 6 },
  { id: "wisp-keeper", title: "Wisp Keeper", desc: "Gathered all twelve wisps on the island.", cond: (p) => flagCountIn(p, "wisp_") >= 12 },
  { id: "night-shift", title: "Night Shift", desc: "Caught something after dark. It was looking at you first.", hidden: true, cond: (p) => !!p.flags.fishedAtNight },
  { id: "set-sail", title: "Set Sail", desc: "Took the canoe out on the lake. Technically it is paddling.", cond: (p) => !!p.flags.boated },
  { id: "wet-socks", title: "Wet Socks", desc: "Went for a swim in the lake, fully dressed. The canoe took it personally.", cond: (p) => !!p.flags.swam },
  { id: "message-received", title: "Message Received", desc: "Fished all eight bottles out of the lake. The residents have a lot to say.", cond: (p) => flagCountIn(p, "bottle_") >= 8 },
  { id: "castaway", title: "Castaway", desc: "Set foot on both islets. Neither had a gift shop.", cond: (p) => !!p.flags.islet_0 && !!p.flags.islet_1 },
  { id: "buoy-wonder", title: "Buoy Wonder", desc: "Finished the buoy run. The buoys are still ringing.", cond: (p) => (p.nums.buoyBestMs ?? 0) > 0 },
  { id: "golden-brown", title: "Golden Brown", desc: "Roasted a marshmallow golden brown. Not a second too long.", cond: (p) => (p.nums.mallowsGolden ?? 0) >= 1 },
  { id: "small-comet", title: "Small Comet", desc: "Set a marshmallow on fire. It had a good run.", hidden: true, cond: (p) => !!p.flags.mallowBurnt },
  { id: "skipper", title: "Skipper", desc: "Skipped a stone eight times in one throw.", cond: (p) => (p.nums.skipBest ?? 0) >= 8 },
];

function flagCountIn(p: ProgressData, prefix: string): number {
  let n = 0;
  for (const k in p.flags) if (k.startsWith(prefix)) n++;
  return n;
}

export function achievements(): { def: Achievement; unlocked: boolean; ts?: number }[] {
  return ACHIEVEMENTS.map((def) => ({ def, unlocked: !!data.ach[def.id], ts: data.ach[def.id] }));
}

let booted = false; // toasts only for unlocks after boot (no storm for returning visitors)
function evaluate(): void {
  let changed = false;
  for (const def of ACHIEVEMENTS) {
    if (!data.ach[def.id] && def.cond(data)) {
      data.ach[def.id] = Date.now();
      changed = true;
      if (booted) {
        emit({ type: "achievement", def });
        toast(def);
      }
    }
  }
  if (changed) save();
}
// Silent first pass picks up anything earned before this code shipped.
evaluate();
booted = true;

// ---------------------------------------------------------------- toast UI
interface QueuedToast {
  title: string;
  desc: string;
}
const toastQueue: QueuedToast[] = [];
let toastBusy = false;

const TROPHY_SVG = '<i class="px-ic ic-trophy" aria-hidden="true"></i>'; // the UI kit's trophy glyph (css/ui.css)

function toast(def: Achievement): void {
  if (!hasDOM) return;
  toastQueue.push({ title: def.title, desc: def.desc });
  if (!toastBusy) nextToast();
}

function nextToast(): void {
  const t = toastQueue.shift();
  if (!t) {
    toastBusy = false;
    return;
  }
  toastBusy = true;
  let host = document.getElementById("toasts");
  if (!host) {
    host = document.createElement("div");
    host.id = "toasts";
    host.setAttribute("aria-live", "polite");
    (document.getElementById("stage") || document.body).appendChild(host);
  }
  const el = document.createElement("div");
  el.className = "toast";
  const ic = document.createElement("span");
  ic.className = "toast-ic";
  ic.innerHTML = TROPHY_SVG; // static trusted markup, never user data
  const body = document.createElement("span");
  body.className = "toast-body";
  const kick = document.createElement("span");
  kick.className = "toast-kick";
  kick.textContent = "ACHIEVEMENT";
  const title = document.createElement("span");
  title.className = "toast-title";
  title.textContent = t.title;
  body.appendChild(kick);
  body.appendChild(title);
  el.appendChild(ic);
  el.appendChild(body);
  host.appendChild(el);
  requestAnimationFrame(() => el.classList.add("in"));
  setTimeout(() => {
    el.classList.remove("in");
    setTimeout(() => {
      el.remove();
      nextToast();
    }, 320);
  }, 3400);
}
