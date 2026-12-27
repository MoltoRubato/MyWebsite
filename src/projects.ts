/* ============================================================
   PROJECTS — what is in the projects window (header.ts opens it).
   The window is a game console: one screen, and a shelf of four
   cartridges under it. A cartridge that is picked drops into its slot,
   and the picture on the screen breaks into large pixels, changes at
   the coarsest step and sharpens again. Then the screen plays a few
   seconds of the real thing, over and over.
   The screen is the main button. It starts the real site: its picture
   grows until it fills the browser window under the header, and the site
   comes up in its place at its true size (never drawn smaller, which
   blurs it).
   Back is the same way in reverse. A browser window too small for that
   opens the site in a tab of its own. This site is one of the four: the
   visitor is in it already, so its screen closes the window.
   Kept apart from header.ts (which reaches into the page as it
   loads) so the tests can render a project. What the console does is
   decided by a few plain functions, step(), turnTo(), nextPicture(),
   clipRuns() and flight(); the rest puts their answer on the page.
   ============================================================ */
import type { ProjectItem } from "./core/types";

const EXT = 'target="_blank" rel="noopener"';
const icon = (name: string): string => `<i class="px-ic ic-${name}" aria-hidden="true"></i>`;

/** Too small a browser window for a real site at its true size. The same line as in ui.css (Projects, "a tab of its own"). */
export const SMALL = "(max-width:999px),(max-height:599px)";

/* ---------------- what the console does ---------------- */

export interface ConsoleState {
  /** The project on the screen: its place in the row. */
  at: number;
  /** The real site inside the screen: not there, on its way, or running. */
  live: "off" | "loading" | "on";
}
export type ConsoleEvent =
  | { type: "pick"; at: number }
  | { type: "key"; key: string }
  | { type: "play"; small: boolean }
  | { type: "loaded" }
  | { type: "back" }
  | { type: "close" };

/** What follows from one event. `items` are the projects in the row. */
export function step(s: ConsoleState, e: ConsoleEvent, items: ProjectItem[]): ConsoleState {
  switch (e.type) {
    case "pick":
      return { at: e.at, live: "off" };
    case "key": {
      if (s.live !== "off") return s; // the keys belong to the game on the screen
      const n = items.length;
      const at = ({ ArrowRight: (s.at + 1) % n, ArrowLeft: (s.at + n - 1) % n, Home: 0, End: n - 1 } as Record<string, number>)[e.key] ?? s.at;
      return at === s.at ? s : { at, live: "off" };
    }
    case "play":
      return s.live === "off" && !e.small && items[s.at].link ? { ...s, live: "loading" } : s;
    case "loaded":
      return s.live === "loading" ? { ...s, live: "on" } : s;
    case "back":
    case "close":
      return { ...s, live: "off" };
  }
}

/** The picture on the screen: whose it is, whose it is to be, and how coarse it is now. */
export interface Picture {
  on: number;
  to: number;
  /** 0 is sharp, COLS.length the coarsest. */
  level: number;
}
/** The pixels across the picture at each level above 0, close enough together to run as one movement. The picture is 16:10, so the rows come out whole. */
export const COLS = [240, 160, 112, 80, 56, 40, 24, 16];

/** Set out for another project's picture. A visitor who asks for less motion has it at once. */
export function turnTo(p: Picture, to: number, lessMotion: boolean): Picture {
  return lessMotion ? { on: to, to, level: 0 } : { ...p, to };
}
/** One step of a change. The last pick wins: a new `to` halfway turns the picture round from where it is. */
export function nextPicture(p: Picture): Picture {
  if (p.on === p.to) return p.level ? { ...p, level: p.level - 1 } : p;
  if (p.level < COLS.length) return { ...p, level: p.level + 1 };
  return { ...p, on: p.to };
}

/** The clip runs for as long as its picture is there to be seen, for a visitor who wants moving pictures. */
export function clipRuns(now: { live: ConsoleState["live"]; turning: boolean; tabHidden: boolean; lessMotion: boolean; lessData: boolean }): boolean {
  return now.live === "off" && !now.turning && !now.tabHidden && !now.lessMotion && !now.lessData;
}

/** A place on the page, in px. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
/**
 * The way of the screen from one place to another, for the two boxes it is made of. The outer box is the screen,
 * the inner one is what it shows: the screen changes its shape on the way, and what it shows must not, so the inner
 * box takes back the stretch and always covers the screen. Both move with transforms alone, from and to any place
 * (a Back halfway starts from there). `full` is the place where the boxes stand without a transform.
 */
export function flight(from: Rect, to: Rect, full: Rect): { screen: string[]; shown: string[] } {
  const cover = (w: number, h: number): number => Math.max(w / 1.6, h); // the height of a 16:10 picture that covers it
  const screen: string[] = [], shown: string[] = [];
  for (let n = 0; n <= FLIGHT_STEPS; n++) {
    const at = (k: keyof Rect): number => from[k] + ((to[k] - from[k]) * n) / FLIGHT_STEPS;
    const sx = at("w") / full.w, sy = at("h") / full.h, k = cover(at("w"), at("h")) / cover(full.w, full.h);
    screen.push(`translate(${at("x") - full.x}px,${at("y") - full.y}px) scale(${sx},${sy})`);
    shown.push(`scale(${k / sx},${k / sy})`);
  }
  return { screen, shown };
}
/** Points along the way. Between two of them the browser draws a straight line, which is not to be seen at this many. */
const FLIGHT_STEPS = 24;

/* ---------------- how it looks ---------------- */

/** The one main action: start the real site inside the screen, or for this site go back to the world. */
function mainButton(it: ProjectItem): string {
  const what = it.link ? `<span class="vh"> ${it.h}</span>` : "";
  return `<button type="button" class="pj-press" ${it.link ? "data-play" : "data-explore"}>${words(it.link ? "play" : "home", it.cta + what)}</button>`;
}

/** The second action always leaves the site: to the project's own page, or to its code. */
function outLink(it: ProjectItem, look: string): string {
  const [href, label, pic] = it.link ? [it.link, it.open!, "ext"] : [it.source!, "Source", "github"];
  const named = label.includes(it.h) ? "" : it.link ? ` of ${it.h}` : ` code of ${it.h}`;
  return `<a class="${look}" href="${href}" ${EXT} draggable="false">${words(pic, `${label}<span class="vh">${named}, opens in a new tab</span>`)}</a>`;
}
/** What stands on a button. Of the one that is the whole screen, this is all there is to see. */
const words = (pic: string, label: string): string => `<span class="pj-words">${icon(pic)}<span>${label}</span></span>`;

/** The screen as the main button of a project: all of it, with its words in a corner. Of a real site there are two, and the browser window's size decides which one is there (ui.css): the button, or a link to a tab of its own. */
export function startHTML(it: ProjectItem): string {
  return `<div class="pj-start">${mainButton(it)}${it.link ? outLink(it, "pj-press") : ""}</div>`;
}

/** How often each project was used, by its id. One that is not in it has no number to show yet. */
export type Numbers = Record<string, number>;

const inWords = (n: number): string => n.toLocaleString("en-AU");

/** One project's words, how often it was used and its second action, beside the screen. */
export function projectHTML(it: ProjectItem, used?: number): string {
  return `
        <div class="pj-card" role="tabpanel" id="pj-${it.id}" aria-labelledby="pj-tab-${it.id}">
          <h3 class="pj-name">${it.h}</h3>
          <p class="pj-kind px-chip">${it.kind}</p>
          <p class="pj-desc">${it.p.replace(/\S+-\S+/g, "<span>$&</span>")}</p>${used ? `
          <p class="pj-count px-lcd"><i aria-hidden="true"></i><b>${inWords(used)}</b> ${it.counts}</p>` : ""}
          <div class="pj-acts${it.link ? " pj-visit" : ""}">${outLink(it, "pj-out px-btn")}</div>
        </div>`;
}

function cartHTML(it: ProjectItem): string {
  return `
          <button type="button" class="pj-cart" role="tab" id="pj-tab-${it.id}" aria-controls="pj-${it.id}" aria-selected="false" tabindex="-1">
            <span class="pj-label" style="background-image:url('${it.cart}')"></span>
            <span class="pj-cart-name">${it.h.replace(".", "<wbr>.")}</span>
          </button>`;
}

/** The shelf comes before the main buttons, so that Tab goes from the cartridge that was picked to its screen. */
export function projectsHTML(items: ProjectItem[], numbers: Numbers = {}): string {
  return `
      <div class="pj">
        <div class="pj-tv">
          <div class="pj-screen">
            <div class="pj-pic">
              ${items.map((it) => `<img class="pj-still" src="${it.shot}" alt="${it.shotAlt}" width="1440" height="900" decoding="async" draggable="false">`).join("")}
              <canvas class="pj-mosaic" aria-hidden="true" hidden></canvas>
            </div>
          </div>
        </div>
        <div class="pj-shelf">
          <div class="pj-carts" role="tablist" aria-label="Projects">${items.map(cartHTML).join("")}</div>
          <div class="pj-deck" aria-hidden="true">${items.map(() => "<i></i>").join("")}</div>
        </div>
        ${items.map(startHTML).join("")}
        <div class="pj-bar">${items.map((it) => projectHTML(it, numbers[it.id])).join("")}</div>
      </div>`;
}

/** The real site over the whole browser window under the header: the ways out in a bar above it, and its picture behind it until it is there. Nothing at all when it is off. */
export function liveHTML(s: ConsoleState, items: ProjectItem[]): string {
  const it = items[s.at];
  if (s.live === "off" || !it.link) return "";
  return `
      <div class="pj-case px-window"></div>
      <div class="pj-strip">
        <button type="button" class="px-btn gold" data-back>${words("left", "Back")}</button>
        <h2 class="pn-title">${it.h}</h2>
        ${outLink(it, "pj-out px-btn")}
        <button type="button" class="panel-close" aria-label="Close" data-explore>✕</button>
      </div>
      <div class="pj-hole">
        <div class="pj-fly"><div class="pj-shown"><canvas class="pj-shot" aria-hidden="true"></canvas><iframe src="${it.link}" title="${it.h}" allow="camera; microphone; accelerometer; gyroscope; fullscreen; autoplay; gamepad; encrypted-media"></iframe></div></div>
        <div class="pj-wait px-dark" role="status"><span>Loading ${it.h}</span><span class="px-meter"><i></i></span></div>
      </div>`;
}

/* ---------------- on the page ---------------- */

const STEP_MS = 22; // one step of a change; a whole change is seventeen of them
const ENTRANCE_MS = 480; // the window is open and everything in it is in place (ui.css)
const CLIP_AFTER = 260; // the still has been seen
const DISSOLVE = 0.5; // s: the end of the clip gives way to its first picture, and it starts again from there (ui.css)
const SWIPE = 40; // px
const CLOSE_MS = 180; // the window is gone (ui.css winShut)
const GROW_MS = 440, SHRINK_MS = 400; // the screen on its way to the whole window, and back
const EASE = "cubic-bezier(.32,.72,0,1)"; // = --motion-ease-drawer in ui.css

/** The numbers go up in the open window. One that is new comes the next time it opens, so that no words move. */
export function showNumbers(root: HTMLElement, numbers: Numbers): void {
  for (const [id, used] of Object.entries(numbers)) {
    const el = root.querySelector(`#pj-${id} .pj-count b`);
    if (el) el.textContent = inWords(used);
  }
}

export interface Console {
  /** A key pressed anywhere in the window. */
  key(e: KeyboardEvent): void;
  /** The window closes: the site in the screen goes, and its sound and camera with it. */
  close(): void;
}

export interface ConsoleWiring {
  /** The project it opens on (a ProjectItem id): the first one if there is none. */
  first?: string;
  /** Close the window and hand the world back. */
  explore(): void;
  /** What is to be heard: a cartridge that goes in, a picture that changes, a real site that starts, and one that stops. `at` is the project. */
  sound(what: "insert" | "sweep" | "start" | "stop", at: number): void;
  /** A real site is in the screen, with a sound of its own, or it is gone. */
  live(on: boolean): void;
}

/** Wire the window that projectsHTML() filled. */
export function startConsole(root: HTMLElement, items: ProjectItem[], { first, explore, sound, live }: ConsoleWiring): Console {
  const $ = <T extends HTMLElement>(q: string): T => root.querySelector<T>(q)!;
  const all = <T extends HTMLElement>(q: string): T[] => [...root.querySelectorAll<T>(q)];
  const room = root.closest<HTMLElement>("#panel")!;
  const pic = $(".pj-pic"), whole = $(".pj");
  const stills = all<HTMLImageElement>(".pj-still"), cards = all(".pj-card"), starts = all(".pj-start"), carts = all<HTMLButtonElement>(".pj-cart"), leds = all(".pj-deck i");
  const canvas = $<HTMLCanvasElement>(".pj-mosaic");
  const half = document.createElement("canvas");
  const lessMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const at0 = Math.max(0, items.findIndex((it) => it.id === first));

  let state: ConsoleState = { at: at0, live: "off" };
  let picture: Picture = { on: at0, to: at0, level: 0 };
  let turning = 0; // the frame request of a change under way, 0 if none
  let clipTimer: ReturnType<typeof setTimeout> | undefined;
  let video: HTMLVideoElement | null = null;

  /* ---- the clip ---- */
  const lessData = !!(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
  const clipMayRun = (): boolean => clipRuns({ live: state.live, turning: !!turning, tabHidden: document.hidden, lessMotion: lessMotion.matches, lessData });
  /** Over its own first frame, so nothing jumps, without sound. Towards its end it dissolves into that frame, and runs again. */
  function playClip(): void {
    if (!clipMayRun()) return;
    if (!video) {
      const v = (video = document.createElement("video"));
      v.muted = v.playsInline = true;
      v.tabIndex = -1;
      v.setAttribute("aria-hidden", "true");
      v.addEventListener("playing", () => v.classList.add("on"));
      v.addEventListener("timeupdate", () => v.classList.toggle("on", v.currentTime < v.duration - DISSOLVE));
      v.addEventListener("ended", () => (clipTimer = setTimeout(playClip, 1000 * DISSOLVE)));
      v.src = items[picture.on].clip;
      canvas.before(v);
    }
    video.play().catch(() => {}); // refused or not playable: the picture stays
  }
  function pauseClip(): void {
    clearTimeout(clipTimer);
    video?.pause();
  }
  function dropClip(): void {
    pauseClip();
    video?.remove();
    video = null;
  }
  function playClipSoon(after = CLIP_AFTER): void {
    clearTimeout(clipTimer);
    clipTimer = setTimeout(playClip, after);
  }
  const onTabChange = (): void => (document.hidden ? pauseClip() : playClipSoon());
  document.addEventListener("visibilitychange", onTabChange);

  /* ---- the picture ---- */
  /** Draw what the screen shows now: the still, and the clip over it as far as it is there. */
  function drawScreen(g: CanvasRenderingContext2D, w: number, h: number): void {
    g.drawImage(stills[picture.on], 0, 0, w, h);
    if (!video) return;
    g.globalAlpha = Number(getComputedStyle(video).opacity);
    g.drawImage(video, 0, 0, w, h);
    g.globalAlpha = 1;
  }
  function drawMosaic(): void {
    canvas.hidden = !picture.level;
    if (!picture.level) return;
    // down by halves, so that each large pixel is the mean of what it covers (a video is not smoothed in one go)
    const halfCtx = half.getContext("2d")!;
    half.width = 1280;
    half.height = 800;
    drawScreen(halfCtx, 1280, 800);
    let w = 1280;
    for (; w / 2 >= COLS[picture.level - 1]; w /= 2) halfCtx.drawImage(half, 0, 0, w, w / 1.6, 0, 0, w / 2, w / 3.2);
    canvas.width = COLS[picture.level - 1];
    canvas.height = canvas.width / 1.6;
    canvas.getContext("2d")!.drawImage(half, 0, 0, w, w / 1.6, 0, 0, canvas.width, canvas.height);
  }
  function showWords(): void {
    cards.forEach((c, i) => c.classList.toggle("on", i === picture.on));
    stills.forEach((s, i) => s.classList.toggle("on", i === picture.on));
    starts.forEach((s, i) => s.classList.toggle("on", i === picture.on));
  }
  /** Runs with the screen's own frames, so that no two steps wait for each other. */
  function turn(from: number): void {
    let last = from;
    const frame = (now: number): void => {
      for (; now - last >= STEP_MS && (picture.level || picture.on !== picture.to); last += STEP_MS) {
        const before = picture.on;
        picture = nextPicture(picture);
        if (picture.on !== before) {
          dropClip();
          showWords();
        }
      }
      drawMosaic();
      turning = picture.level || picture.on !== picture.to ? requestAnimationFrame(frame) : 0;
      if (!turning) playClipSoon();
    };
    turning = requestAnimationFrame(frame);
  }
  function changePicture(): void {
    picture = turnTo(picture, state.at, lessMotion.matches);
    pauseClip(); // it breaks up from the frame it is on
    if (turning) return;
    if (picture.on === picture.to && !picture.level) {
      dropClip();
      showWords();
    } else {
      sound("sweep", state.at);
      turn(performance.now() - STEP_MS);
    }
  }

  /* ---- the real site ---- */
  let stage: HTMLElement | null = null; // it, and all that stands around it
  const place = (el: Element): Rect => {
    const { x, y, width: w, height: h } = el.getBoundingClientRect();
    return { x, y, w, h };
  };
  /** Send the screen from one place to another. A new way takes over from the one that is under way. */
  function fly(from: Rect, to: Rect, ms: number): Promise<unknown> {
    const [screen, shown] = [stage!.querySelector(".pj-fly")!, stage!.querySelector(".pj-shown")!];
    const { screen: outer, shown: inner } = flight(from, to, place(stage!.querySelector(".pj-hole")!));
    const timing: KeyframeAnimationOptions = { duration: lessMotion.matches ? 0 : ms, easing: EASE, fill: "forwards" };
    [screen, shown].forEach((el) => el.getAnimations().forEach((a) => a.cancel()));
    shown.animate({ transform: inner }, timing);
    return screen.animate({ transform: outer }, timing).finished;
  }
  /** The visitor asked for the real site: the picture on the screen grows to the whole window, and the site loads behind it. */
  function openSite(): void {
    const from = place(stage?.querySelector(".pj-fly") ?? pic); // from halfway back, if it was on its way there
    pauseClip();
    stage?.remove();
    const mine = (stage = document.createElement("div"));
    mine.className = "pj-stage";
    mine.innerHTML = liveHTML(state, items);
    const shot = mine.querySelector<HTMLCanvasElement>(".pj-shot")!, frame = mine.querySelector("iframe")!;
    shot.width = 1440;
    shot.height = 900;
    drawScreen(shot.getContext("2d")!, 1440, 900);
    mine.querySelector("[data-back]")!.addEventListener("click", () => send({ type: "back" }));
    mine.querySelector("[data-explore]")!.addEventListener("click", explore);
    // the site starts as the screen lands: a game that starts takes the graphics card for itself, and the way there would stutter
    const site = frame.src;
    frame.removeAttribute("src");
    room.append(mine);
    room.classList.add("is-live");
    fly(from, place(mine.querySelector(".pj-hole")!), GROW_MS).then(() => {
      // at rest nothing scales or moves it: the site is drawn at its true size
      mine.querySelectorAll(".pj-fly,.pj-shown").forEach((el) => el.getAnimations().forEach((a) => a.cancel()));
      frame.addEventListener("load", () => {
        if (stage !== mine || state.live !== "loading") return; // left before it was there
        send({ type: "loaded" });
        mine.classList.add("is-on");
        frame.focus(); // its keys work at once
      });
      frame.src = site;
    }, () => {}); // (a way that was cut short)
    mine.querySelector<HTMLElement>("[data-back]")!.focus({ preventScroll: true });
  }
  /** Back: the site fades to its picture while the screen goes to its place among the words, and then it is gone, its sound and camera with it. */
  function leaveSite(): void {
    const mine = stage!;
    const frame = mine.querySelector("iframe")!;
    mine.classList.remove("is-on");
    mine.classList.add("is-leaving");
    room.classList.remove("is-live");
    if (lessMotion.matches) frame.remove();
    else frame.animate({ opacity: [getComputedStyle(frame).opacity, "0"] }, { duration: 180, fill: "forwards" }); // out of the page only on landing: that costs a frame
    fly(place(mine.querySelector(".pj-fly")!), place(pic), SHRINK_MS).then(() => {
      if (stage !== mine) return;
      mine.remove();
      stage = null;
      if (!turning) playClipSoon(); // on from the frame it was on
    }, () => {});
    main().focus({ preventScroll: true });
  }

  /* ---- the whole ---- */
  function markCart(): void {
    carts.forEach((c, i) => {
      c.setAttribute("aria-selected", String(i === state.at));
      c.tabIndex = i === state.at ? 0 : -1;
      leds[i].classList.toggle("on", i === state.at);
    });
  }
  function send(e: ConsoleEvent): void {
    const was = state;
    state = step(state, e, items);
    if (state === was) return;
    if ((was.live === "off") !== (state.live === "off")) live(state.live !== "off");
    if (was.live === "off" && state.live === "loading") {
      sound("start", state.at);
      openSite();
    } else if (was.live !== "off" && state.live === "off" && e.type !== "close") {
      sound("stop", was.at);
      leaveSite();
    }
    if (state.at !== was.at) {
      markCart();
      sound("insert", state.at);
      changePicture();
    }
  }
  const main = (): HTMLElement => [...starts[state.at].querySelectorAll<HTMLElement>(".pj-press")].find((b) => b.getClientRects().length)!; // (the one for this window size)

  carts.forEach((c, i) => c.addEventListener("click", () => i !== state.at && send({ type: "pick", at: i })));
  all("[data-explore]").forEach((b) => b.addEventListener("click", explore));
  all("[data-play]").forEach((b) => b.addEventListener("click", () => send({ type: "play", small: matchMedia(SMALL).matches })));

  // a swipe turns to the next project
  let downX = 0, downY = 0;
  whole.addEventListener("pointerdown", (e) => ([downX, downY] = [e.clientX, e.clientY]));
  whole.addEventListener("pointerup", (e) => {
    const dx = e.clientX - downX, dy = e.clientY - downY;
    if (e.pointerType !== "mouse" && Math.abs(dx) > SWIPE && Math.abs(dx) > 2 * Math.abs(dy)) send({ type: "key", key: dx < 0 ? "ArrowRight" : "ArrowLeft" });
  });

  markCart();
  showWords();
  playClipSoon(ENTRANCE_MS + CLIP_AFTER);

  return {
    key(e) {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const was = state.at;
      send({ type: "key", key: e.key });
      if (state.at === was) return;
      e.preventDefault();
      if (root.contains(document.activeElement)) carts[state.at].focus({ preventScroll: true });
    },
    close() {
      cancelAnimationFrame(turning);
      document.removeEventListener("visibilitychange", onTabChange);
      pauseClip();
      send({ type: "close" });
      // the site stops at once; its picture goes with the window
      const mine = stage;
      if (!mine) return;
      stage = null;
      mine.querySelector("iframe")?.remove();
      mine.classList.add("is-closing");
      room.classList.remove("is-live");
      setTimeout(() => mine.remove(), CLOSE_MS);
    },
  };
}
