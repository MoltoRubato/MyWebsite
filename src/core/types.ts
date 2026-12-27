/* ============================================================
   Shared domain types used across the world, entities, content,
   and UI modules. Kept framework-free — these describe the plain
   data the canvas game already passes around.
   ============================================================ */

export type Dir = "up" | "down" | "left" | "right";
export type RoomKey = "lounge" | "gym" | "game" | "music";

/** A station an NPC or object can launch (drives the end-of-dialogue menu). */
export type ActivityKind = "chess" | "music" | "workout" | "pool" | "rack";

/** Header panel a character can pull up at the end of dialogue. */
export type PanelKey = "about" | "experience" | "projects" | "contact" | "trophies";

// ---- geometry / camera ----------------------------------------------------

export interface Point {
  x: number;
  y: number;
}
export interface Camera {
  s: number;
  ox: number;
  oy: number;
  vx: number;
  vy: number;
}

// ---- entities -------------------------------------------------------------

export interface Region {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
export type Behavior = "wander" | "watch" | "work" | "box" | "groove" | "idle";

export interface Player {
  char: string;
  x: number;
  y: number;
  dir: Dir;
  moving: boolean;
  frame: number;
  animT: number;
  speed: number;
}
export interface NPC {
  char: string;
  key: string;
  name: string;
  x: number;
  y: number;
  homeX: number;
  homeY: number;
  dir: Dir;
  moving: boolean;
  frame: number;
  animT: number;
  behavior: Behavior;
  speed: number;
  region?: Region;
  interact?: ActivityKind;
  hint?: string;
  state: string;
  timer: number;
  tx: number;
  ty: number;
  watchDir: Dir;
  bob: number;
  tgtX?: number;
  tgtY?: number;
}
export interface Pet {
  kind: string;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  hint: string;
  state: "idle" | "petted";
  frame: number;
  animT: number;
  petTimer: number;
  petDur: number;
  idleFps: number;
  petFps: number;
}
export interface GameObject {
  type: string;
  name: string;
  /** Tile anchor (speaker) — or use px/py for a world-pixel anchor (TV, pool). */
  tx?: number;
  ty?: number;
  px?: number;
  py?: number;
  hint: string;
  sprite?: string;
  /** Resolved feet/base point in world px (computed in buildRoom). */
  x: number;
  y: number;
  /** Optional fixed float-height for the interaction marker (e.g. tall props). */
  markerY?: number;
}
export interface Room {
  npcs: NPC[];
  objs: GameObject[];
  pets: Pet[];
}

/**
 * The public surface of the GAME module that other modules (header, editor)
 * depend on. Injected rather than reached through a global, so dependencies
 * are explicit.
 */
export interface GameApi {
  start(): void;
  resize(): void;
  pause(v: boolean): void;
  currentRoom(): RoomKey;
  travelTo(to: RoomKey): void;
  toggleSound(btn?: HTMLElement): void;
  isPaused(): boolean;
  isIntro(): boolean;
  /** The walk in at the start: how far it has got (0..1) and the player's middle on screen (viewport px); null once over. */
  openingAt(): { p: number; x: number; y: number } | null;
  setHitboxes(v: boolean): void;
  toggleHitboxes(): boolean;
  camera(): Camera;
  canvasEl(): HTMLCanvasElement;
  screenToWorld(clientX: number, clientY: number): Point;
  viewMode(): "2d" | "3d";
  setViewMode(m: "2d" | "3d"): void;
  toggleViewMode(): void;
  /** Out on the island behind the apartment (3D only). */
  isOutside(): boolean;
  goOutside(): void;
}

// ---- portfolio content ----------------------------------------------------

export interface Owner {
  name: string;
  email: string;
  phone: string;
  phoneIntl: string;
  phoneDisplay: string;
  linkedin: string;
  instagram: string;
  github: string;
  resume: string;
}

export interface Fact {
  label: string;
  value: string;
}

export interface About {
  kicker: string;
  name: string;
  role: string;
  location: string;
  photo: string;
  lead: string;
  bio: string;
  facts: Fact[];
  skills: string[];
}

export interface ExperienceItem {
  company: string;
  role: string;
  logo: string;
  period: string;
  p: string;
  accent?: string; // per-company hue: drives the row's hover tint, letter wave, and particles
}

export interface Experience {
  kicker: string;
  title: string;
  items: ExperienceItem[];
}

export interface ProjectItem {
  /** One lowercase word: how a character or a doorway names the project it opens the window on. */
  id: string;
  h: string;
  /** What it is, in two to four words, beside its name. */
  kind: string;
  /** What the visitor does or sees. */
  p: string;
  /** A picture at assets/projects/<id>.webp, as large as the clip, and what it shows. */
  shot: string;
  shotAlt: string;
  /** A few silent seconds of it (WebM) that start on that picture. */
  clip: string;
  /** The small pixel picture on its cartridge. */
  cart: string;
  /** The main button's label. */
  cta: string;
  /** Where it runs. The main button starts it inside the screen. This site has none: its button goes back to the world. */
  link?: string;
  /** The label of the button that opens `link` in a tab of its own. */
  open?: string;
  /** Its public repo. */
  source?: string;
  /** What its number counts (numbers/worker.ts), as it stands after the number. */
  counts?: string;
}

export interface Projects {
  kicker: string;
  title: string;
  items: ProjectItem[];
}

export interface Contact {
  kicker: string;
  title: string;
  lead: string;
}

/** What a dialogue reaction can see — keeps content.ts free of imports. */
export interface ReactionCtx {
  num(key: string): number;
  has(flag: string): boolean;
  /** Name of the track currently playing site-wide, or null. */
  trackName: string | null;
}
/**
 * A session-memory opener: the first matching reaction replaces the
 * character's first line, once per page load. `flag` is shorthand for
 * `when: (c) => c.has(flag)`. Lines may interpolate `{track}` or any
 * numeric progress key, e.g. `{gymBest}`.
 */
export interface Reaction {
  flag?: string;
  when?: (ctx: ReactionCtx) => boolean;
  lines: string[];
}

export interface Character {
  name: string;
  room: RoomKey;
  color: string;
  lines: string[];
  /** Header panel this character can open at the end of dialogue. */
  opens?: PanelKey;
  openLabel?: string;
  /** The project (ProjectItem id) to show when this character opens the projects window. */
  openFocus?: string;
  /** Pixel-icon override for the open choice (defaults to the panel's icon). */
  openIcon?: string;
  actLabel?: string;
  noLabel?: string;
  /** Session-memory openers, checked in order — first match wins. */
  reactions?: Reaction[];
}

export interface Track {
  name: string;
  file: string;
  /** How loud the file is, measured over the whole of it. The jukebox plays them all equally loud (sfx-mix.ts). */
  lufs: number;
}

export interface Content {
  owner: Owner;
  about: About;
  experience: Experience;
  projects: Projects;
  contact: Contact;
  characters: Record<string, Character>;
  tracks: Track[];
}
