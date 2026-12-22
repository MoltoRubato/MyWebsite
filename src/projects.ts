/* ============================================================
   PROJECTS — what is in the projects window (header.ts opens it).
   The window is a game console: one screen, and a shelf of four
   cartridges under it. A cartridge that is picked drops into its slot,
   and the picture on the screen breaks into large pixels, changes at
   the coarsest step and sharpens again. Then the screen plays a few
   seconds of the real thing, once.
   The main button starts the real site inside the screen, which grows
   over the words and the shelf until Back. On a phone
   the screen is too small for that, so there the site opens in a tab
   of its own. This site is one of the four: the visitor is in it
   already, so its main button closes the window.
   Kept apart from header.ts (which reaches into the page as it
   loads) so the tests can render a project. What the console does is
   decided by a few plain functions, step(), turnTo() and nextPicture();
   the rest puts their answer on the page.
   ============================================================ */
import type { ProjectItem } from "./core/types";

const EXT = 'target="_blank" rel="noopener"';
const icon = (name: string): string => `<i class="px-ic ic-${name}" aria-hidden="true"></i>`;

/** Too small a screen for a game inside the screen. The same line as in ui.css (Projects, "a phone"). */
export const SMALL = "(max-width:700px),(max-height:519px)";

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
/** The pixels across the picture at each level above 0. The picture is 16:10, so the rows come out whole. */
export const COLS = [160, 80, 40, 16];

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

/* ---------------- how it looks ---------------- */

/** The one main action: start the real site inside the screen, or for this site go back to the world. */
function mainButton(it: ProjectItem): string {
  const what = it.link ? `<span class="vh"> ${it.h}</span>` : "";
  return `<button type="button" class="pj-go px-btn gold" ${it.link ? "data-play" : "data-explore"}>${icon(it.link ? "play" : "home")}<span>${it.cta}${what}</span></button>`;
}

/** The second action always leaves the site: to the project's own page, or to its code. */
function outLink(it: ProjectItem): string {
  const [href, label, pic] = it.link ? [it.link, it.open!, "ext"] : [it.source!, "Source", "github"];
  const named = label.includes(it.h) ? "" : it.link ? ` of ${it.h}` : ` code of ${it.h}`;
  return `<a class="pj-out px-btn" href="${href}" ${EXT}>${icon(pic)}<span>${label}<span class="vh">${named}, opens in a new tab</span></span></a>`;
}

/** One project's words and buttons, beside the screen. */
export function projectHTML(it: ProjectItem): string {
  return `
        <div class="pj-card" role="tabpanel" id="pj-${it.id}" aria-labelledby="pj-tab-${it.id}">
          <h3 class="pj-name">${it.h}</h3>
          <p class="pj-kind px-chip">${it.kind}</p>
          <p class="pj-desc">${it.p.replace(/\S+-\S+/g, "<span>$&</span>")}</p>
          <div class="pj-acts">${mainButton(it)}<button type="button" class="pj-back px-btn gold" data-back>${icon("left")}<span>Back</span></button>${outLink(it)}</div>
        </div>`;
}

function cartHTML(it: ProjectItem): string {
  return `
          <button type="button" class="pj-cart" role="tab" id="pj-tab-${it.id}" aria-controls="pj-${it.id}" aria-selected="false" tabindex="-1">
            <span class="pj-label" style="background-image:url('${it.cart}')"></span>
            <span class="pj-cart-name">${it.h.replace(".", "<wbr>.")}</span>
          </button>`;
}

/** The shelf comes before the words, so that Tab goes from the cartridge that was picked to its main button. */
export function projectsHTML(items: ProjectItem[]): string {
  return `
      <div class="pj is-booting" data-live="off">
        <div class="pj-tv">
          <div class="pj-screen">
            <div class="pj-pic">
              ${items.map((it) => `<img class="pj-still" src="${it.shot}" alt="${it.shotAlt}" width="1440" height="900" decoding="async" draggable="false">`).join("")}
              <canvas class="pj-mosaic" aria-hidden="true" hidden></canvas>
            </div>
            <div class="pj-live"></div>
          </div>
        </div>
        <div class="pj-shelf">
          <div class="pj-carts" role="tablist" aria-label="Projects">${items.map(cartHTML).join("")}</div>
          <div class="pj-deck" aria-hidden="true">${items.map(() => "<i></i>").join("")}</div>
        </div>
        <div class="pj-bar">${items.map(projectHTML).join("")}</div>
        <button type="button" class="pj-clip px-btn" aria-label="Play the clip">${icon("play")}</button>
      </div>`;
}

/** What stands in the screen over the picture: the real site and, until it is there, the wait for it. Nothing at all when it is off. */
export function liveHTML(s: ConsoleState, items: ProjectItem[]): string {
  const it = items[s.at];
  if (s.live === "off" || !it.link) return "";
  return `<iframe src="${it.link}" title="${it.h}" allow="camera; microphone; accelerometer; gyroscope; fullscreen; autoplay; gamepad; encrypted-media"></iframe>
          <div class="pj-wait" role="status"><span>Loading ${it.h}</span><span class="px-meter"><i></i></span></div>`;
}

/* ---------------- on the page ---------------- */

const STEP_MS = 50; // one step of a change; a whole change is nine of them
const BOOT_MS = 250; // the frame is up and the cartridge is in: the screen comes on (ui.css pjTube)
const CLIP_AFTER = 260; // the still has been seen
const SWIPE = 40; // px
const DESKTOP = 1024; // px: narrower than this the sites take their phone layout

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
  /** The sound of a cartridge that goes into its slot, after `delay` seconds. */
  tick(delay: number): void;
}

/** Wire the window that projectsHTML() filled. */
export function startConsole(root: HTMLElement, items: ProjectItem[], { first, explore, tick }: ConsoleWiring): Console {
  const $ = <T extends HTMLElement>(q: string): T => root.querySelector<T>(q)!;
  const all = <T extends HTMLElement>(q: string): T[] => [...root.querySelectorAll<T>(q)];
  const pj = $(".pj"), pic = $(".pj-pic"), live = $(".pj-live"), clipBtn = $<HTMLButtonElement>(".pj-clip");
  const stills = all<HTMLImageElement>(".pj-still"), cards = all(".pj-card"), carts = all<HTMLButtonElement>(".pj-cart"), leds = all(".pj-deck i");
  const canvas = $<HTMLCanvasElement>(".pj-mosaic"), ctx = canvas.getContext("2d")!;
  const half = document.createElement("canvas"), halfCtx = half.getContext("2d")!;
  const lessMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const at0 = Math.max(0, items.findIndex((it) => it.id === first));

  let state: ConsoleState = { at: at0, live: "off" };
  let picture: Picture = { on: at0, to: at0, level: COLS.length };
  let stepTimer: ReturnType<typeof setTimeout> | undefined;
  let clipTimer: ReturnType<typeof setTimeout> | undefined;
  let video: HTMLVideoElement | null = null;

  /* ---- the clip ---- */
  function clipButton(): void {
    const [label, pic] = video && !video.paused ? ["Pause the clip", "pause"] : video?.ended ? ["Play the clip again", "refresh"] : ["Play the clip", "play"];
    clipBtn.setAttribute("aria-label", label);
    clipBtn.firstElementChild!.className = `px-ic ic-${pic}`;
  }
  /** Over its own first frame, so nothing jumps, without sound. At its end the last frame stays. */
  function playClip(): void {
    if (!video) {
      const v = (video = document.createElement("video"));
      v.muted = v.playsInline = true;
      v.tabIndex = -1;
      v.setAttribute("aria-hidden", "true");
      v.addEventListener("playing", () => {
        v.classList.add("on");
        clipButton();
      });
      v.addEventListener("pause", clipButton);
      v.addEventListener("ended", clipButton);
      v.src = items[picture.on].clip;
      canvas.before(v);
    }
    video.play().catch(() => {}); // refused or not playable: the picture stays
  }
  function dropClip(): void {
    clearTimeout(clipTimer);
    video?.pause();
    video?.remove();
    video = null;
    clipButton();
  }
  /** On its own only for a visitor who wants it: not for less motion or less data. */
  function playClipSoon(): void {
    clearTimeout(clipTimer);
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    if (!saveData && !lessMotion.matches) clipTimer = setTimeout(playClip, CLIP_AFTER);
  }

  /* ---- the picture ---- */
  function drawMosaic(): void {
    canvas.hidden = !picture.level;
    if (!picture.level) return;
    // down by halves, so that each large pixel is the mean of what it covers (a video is not smoothed in one go)
    half.width = 1280;
    half.height = 800;
    halfCtx.drawImage(video?.classList.contains("on") ? video : stills[picture.on], 0, 0, 1280, 800);
    let w = 1280;
    for (; w / 2 >= COLS[picture.level - 1]; w /= 2) halfCtx.drawImage(half, 0, 0, w, w / 1.6, 0, 0, w / 2, w / 3.2);
    canvas.width = COLS[picture.level - 1];
    canvas.height = canvas.width / 1.6;
    ctx.drawImage(half, 0, 0, w, w / 1.6, 0, 0, canvas.width, canvas.height);
  }
  function showWords(): void {
    cards.forEach((c, i) => c.classList.toggle("on", i === picture.on));
    stills.forEach((s, i) => s.classList.toggle("on", i === picture.on));
  }
  function stepPicture(): void {
    stepTimer = undefined;
    const before = picture.on;
    picture = nextPicture(picture);
    if (picture.on !== before) {
      dropClip();
      showWords();
    }
    drawMosaic();
    if (picture.level || picture.on !== picture.to) stepTimer = setTimeout(stepPicture, STEP_MS);
    else playClipSoon();
  }
  function changePicture(): void {
    pj.classList.remove("is-booting");
    picture = turnTo(picture, state.at, lessMotion.matches);
    clearTimeout(clipTimer);
    video?.pause(); // it breaks up from the frame it is on
    if (picture.on === picture.to && !picture.level) {
      dropClip();
      drawMosaic();
      showWords();
    } else if (stepTimer === undefined) stepPicture();
  }

  /* ---- the real site ---- */
  /** A wide screen shows the site as a desktop window does, drawn smaller where the screen is narrower than one. */
  function fitFrame(): void {
    const f = live.querySelector("iframe");
    if (!f) return;
    const w = live.clientWidth, h = live.clientHeight;
    const k = w > h ? Math.min(1, w / DESKTOP) : 1;
    f.style.cssText = k < 1 ? `width:${w / k}px;height:${h / k}px;transform:scale(${k})` : "";
  }
  const resized = new ResizeObserver(fitFrame);
  resized.observe(live);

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
    if (state.live !== was.live) {
      pj.dataset.live = state.live;
      if (state.live !== "on") live.innerHTML = liveHTML(state, items);
      if (state.live === "loading") {
        dropClip();
        fitFrame();
        live.querySelector("iframe")!.addEventListener("load", () => {
          send({ type: "loaded" });
          live.querySelector("iframe")?.focus(); // its keys work at once
        });
      }
    }
    if (state.at !== was.at) {
      markCart();
      tick(0);
      changePicture();
    }
  }
  const main = (): HTMLElement => cards[state.at].querySelector<HTMLElement>(".pj-go")!;

  carts.forEach((c, i) => c.addEventListener("click", () => i !== state.at && send({ type: "pick", at: i })));
  all("[data-explore]").forEach((b) => b.addEventListener("click", explore));
  all("[data-play]").forEach((b) =>
    b.addEventListener("click", () => {
      const small = matchMedia(SMALL).matches;
      if (small) window.open(items[state.at].link, "_blank", "noopener");
      send({ type: "play", small });
      if (state.live !== "off") cards[state.at].querySelector<HTMLElement>(".pj-back")!.focus({ preventScroll: true });
    }),
  );
  all("[data-back]").forEach((b) =>
    b.addEventListener("click", () => {
      send({ type: "back" });
      main().focus({ preventScroll: true });
    }),
  );
  clipBtn.addEventListener("click", () => (video && !video.paused ? video.pause() : playClip()));

  // the screen: a click on the picture is the main button, a swipe turns to the next project
  let downX = 0, downY = 0;
  pic.addEventListener("pointerdown", (e) => ([downX, downY] = [e.clientX, e.clientY]));
  pic.addEventListener("pointerup", (e) => {
    const dx = e.clientX - downX, dy = e.clientY - downY;
    if (e.pointerType !== "mouse" && Math.abs(dx) > SWIPE && Math.abs(dx) > 2 * Math.abs(dy)) send({ type: "key", key: dx < 0 ? "ArrowRight" : "ArrowLeft" });
  });
  pic.addEventListener("click", () => {
    if (!matchMedia(SMALL).matches) main().click();
  });

  markCart();
  showWords();
  tick(0.18);
  if (lessMotion.matches) picture.level = 0;
  else {
    drawMosaic();
    stepTimer = setTimeout(stepPicture, BOOT_MS);
  }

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
      clearTimeout(stepTimer);
      clearTimeout(clipTimer);
      video?.pause();
      resized.disconnect();
      send({ type: "close" });
    },
  };
}
