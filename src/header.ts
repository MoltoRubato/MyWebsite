/* ============================================================
   HEADER — nav panels, room map (fast travel), sound toggle.
   The GAME instance is injected via init() rather than reached
   through a global, so the dependency is explicit.
   ============================================================ */
import { CONTENT as C } from "./content";
import { projectsHTML, showNumbers, startConsole, type Console, type Numbers } from "./projects";
import * as MAP from "./map";
import { animate, consoleSound, EASE_OUT, enterSound, prefersReducedMotion, tabSound, warmTabs } from "./fx";
import { trophiesHTML as trophiesPanelHTML, wireTrophies } from "./journal";
import { dismissOverlay, holdOverlay, isOverlayOpen } from "./activities/base";
import { duckBg, unduckBg } from "./activities/music";
import type { GameApi, PanelKey } from "./core/types";

const header = document.getElementById("siteHeader") as HTMLElement;
const panel = document.getElementById("panel") as HTMLElement;
const panelInner = document.getElementById("panelInner") as HTMLElement;
const scrim = document.getElementById("panelScrim") as HTMLElement;
const panelClose = document.getElementById("panelClose") as HTMLElement;

let game: GameApi | null = null;

export function reveal(): void {
  enterSound();
  header.classList.remove("hidden");
  requestAnimationFrame(() => header.classList.add("in"));
}

// ---------- content panels ----------
// crisp inline icons (tint with currentColor)
const ICON: Record<string, string> = {
  mail: '<i class="px-ic ic-mail" aria-hidden="true"></i>',
  phone: '<i class="px-ic ic-phone" aria-hidden="true"></i>',
  linkedin: '<i class="px-ic ic-linkedin" aria-hidden="true"></i>',
  instagram: '<i class="px-ic ic-instagram" aria-hidden="true"></i>',
  github: '<i class="px-ic ic-github" aria-hidden="true"></i>',
  resume: '<i class="px-ic ic-resume" aria-hidden="true"></i>',
};

// Split a (trusted, content.ts-authored) heading into per-letter spans so CSS
// can stagger them. Screen readers get the plain string via aria-label.
// Spaces become their own span (white-space:pre): a flex parent drops
// whitespace-only text nodes, which would glue the words together.
function lettersHTML(text: string): string {
  return [...text]
    .map((ch, i) => (ch === " " ? `<span class="ltr-sp"> </span>` : `<span class="ltr" style="--i:${i}">${ch}</span>`))
    .join("");
}

function panelHead(title?: string, lead?: string): string {
  let h = "";
  if (title) h += `<h2 class="pn-title" aria-label="${title}">${lettersHTML(title)}</h2>`;
  if (lead) h += `<p class="pn-lead">${lead}</p>`;
  return h;
}

function aboutHTML(): string {
  const a = C.about;
  const facts = (a.facts || []).map((f) => `<div class="ab-fact"><dt>${f.label}</dt><dd>${f.value}</dd></div>`).join("");
  const skills = (a.skills || []).map((s, i) => `<li class="pn-tag" style="--d:${0.28 + i * 0.022}s">${s}</li>`).join("");
  return `
      <div class="ab-hero">
        <span class="ab-photo"><img src="${a.photo}" alt="Portrait of ${a.name}" width="132" height="132" loading="lazy" draggable="false"></span>
        <div class="ab-id">
          <h2 class="ab-name" aria-label="${a.name}">${lettersHTML(a.name)}</h2>
          <p class="ab-role">${a.role}</p>
          <p class="ab-loc">${a.location}</p>
        </div>
      </div>
      <p class="ab-tagline">${a.lead}</p>
      <p class="ab-bio">${a.bio}</p>
      <dl class="ab-facts">${facts}</dl>
      ${skills ? `<div class="ab-skills"><span class="ab-skills-h">Toolkit</span><ul class="pn-tags">${skills}</ul></div>` : ""}`;
}

function experienceHTML(): string {
  const e = C.experience;
  const rows = (e.items || []).map((it, i) => `
      <li class="xp-row" style="--d:${0.06 + i * 0.05}s${it.accent ? `;--pc:${it.accent}` : ""}">
        <span class="xp-logo"><img src="${it.logo}" alt="${it.company} logo" loading="lazy" draggable="false"></span>
        <div class="xp-body">
          <div class="xp-line"><h3 class="xp-role" aria-label="${it.role}">${lettersHTML(it.role)}</h3><span class="xp-period">${it.period}</span></div>
          <div class="xp-company">${it.company}</div>
          <p class="xp-desc">${it.p}</p>
        </div>
      </li>`).join("");
  return panelHead(e.title) + `<ol class="xp-list">${rows}</ol>`;
}

function contactHTML(): string {
  const c = C.contact, o = C.owner;
  const ext = 'target="_blank" rel="noopener"';
  const rows = [
    { ic: "mail", label: "Email", val: o.email, href: "mailto:" + o.email, pc: "#e7a33e" },
    { ic: "phone", label: "Phone", val: o.phoneDisplay, href: "tel:" + o.phoneIntl, pc: "#69b06a" },
    { ic: "linkedin", label: "LinkedIn", val: "kerui-huang", href: o.linkedin, ext: true, pc: "#3d7dc4" },
    { ic: "github", label: "GitHub", val: "MoltoRubato", href: o.github, ext: true, pc: "#5b5f78" },
    { ic: "resume", label: "Resume", val: "PDF, one page", href: o.resume, ext: true, pc: "#c9603c" },
    { ic: "instagram", label: "Instagram", val: "@itsryianx", href: o.instagram, ext: true, pc: "#d6449b" },
  ].map((r, i) => `
      <li class="ct-row" style="--d:${0.06 + i * 0.05}s;--pc:${r.pc}">
        <a class="ct-link" href="${r.href}" ${r.ext ? ext : ""}>
          <span class="ct-ic">${ICON[r.ic]}</span>
          <span class="ct-text"><span class="ct-label">${r.label}</span><span class="ct-val">${r.val}</span></span>
          <span class="ct-go" aria-hidden="true">→</span>
        </a>
      </li>`).join("");
  return panelHead(c.title, c.lead) + `<ul class="ct-list">${rows}</ul>`;
}

// ---------- trophies + journal (src/journal.ts) ----------
const trophiesHTML = (): string => trophiesPanelHTML(panelHead);

/** Asked for as the page loads: a number that came with the window open would push its words around. */
let numbers: Numbers = {};
async function askNumbers(): Promise<void> {
  try {
    numbers = await (await fetch("https://numbers.ryanhuang.work/totals")).json();
    if (projects) showNumbers(panelInner, numbers);
  } catch {
    // the counter does not answer: the window stays as it is
  }
}
void askNumbers();
/** Their light says that they are live, so they are asked for again and again while the window is open. */
const NUMBERS_MS = 10_000;
let numbersTimer: ReturnType<typeof setInterval> | undefined;

const RENDER: Record<PanelKey, () => string> = { about: aboutHTML, experience: experienceHTML, projects: () => panelHead(C.projects.title) + projectsHTML(C.projects.items, numbers), contact: contactHTML, trophies: trophiesHTML };
// The trophies panel has no Content entry, so kickers live here, not on C.
const PANEL_KICKER: Record<PanelKey, string> = { about: "About", experience: "Experience", projects: "Projects", contact: "Contact", trophies: "Trophies" };
let panelHideTimer: ReturnType<typeof setTimeout> | null = null;
/** The window that is open, if any. */
let openKind: PanelKey | null = null;
/** What had the keys when the first window opened: they go back to it when the window closes. */
let opener: HTMLElement | null = null;
let mapIsOpen = false;
/** The projects window, while it is the one that is open. */
let projects: Console | null = null;
/** How long a window takes to go (ui.css winShut), and one frame. */
const SHUT_MS = 170;

/** The header stays in view over every window: light the control of the one that is open. */
function syncNav(): void {
  header.querySelectorAll<HTMLElement>(".hd-link").forEach((b) => {
    if (b.dataset.nav === openKind) b.setAttribute("aria-current", "true");
    else b.removeAttribute("aria-current");
  });
  header.querySelector('[data-nav="map"]')?.setAttribute("aria-pressed", String(mapIsOpen));
}

// bottom-edge fade: shown only while there is more content below the fold
function updatePanelFade(): void {
  const more = !barHeld && panelInner.scrollHeight - panelInner.clientHeight > 4 &&
    panelInner.scrollTop + panelInner.clientHeight < panelInner.scrollHeight - 4;
  panel.classList.toggle("has-more", more);
}

/**
 * Rows rise into a window from a little below their places, and a row that is still low
 * reaches past the bottom edge. The card also changes size between two windows. Either way
 * the scroll bar showed for a moment, the text rewrapped around it, and the card grew and
 * shrank back. A window whose rows fit, once they are in place, keeps its scroll bar (and
 * the shade that says there is more below) off until the rows and the card stop moving.
 */
let barHeld = 0; // the hold in force, 0 if none
let barHolds = 0;
function holdScrollBar(card: HTMLElement): void {
  const hold = ++barHolds;
  panelInner.style.overflowY = "hidden";
  panelInner.classList.add("pn-placed"); // every row in its place, for one measurement
  const fits = panelInner.scrollHeight <= panelInner.clientHeight;
  panelInner.classList.remove("pn-placed");
  barHeld = fits ? hold : 0;
  if (!fits) {
    panelInner.style.overflowY = "";
    return;
  }
  requestAnimationFrame(() => {
    const moving = [...panelInner.getAnimations({ subtree: true }), ...card.getAnimations()].filter(
      (a) => a.effect?.getComputedTiming().endTime !== Infinity,
    );
    void Promise.allSettled(moving.map((a) => a.finished)).then(() => {
      if (barHeld !== hold) return;
      barHeld = 0;
      panelInner.style.overflowY = "";
      updatePanelFade();
    });
  });
}

/** The projects window goes: whatever runs in it stops. */
function dropConsole(): void {
  if (!projects) return;
  projects.close();
  projects = null;
  clearInterval(numbersTimer);
}

/** Open a window. `focus` names the project to show when the window is "projects". */
export function openPanel(kind: PanelKey, focus?: string): void {
  const render = RENDER[kind];
  if (!render || kind === openKind) return;
  if (panelHideTimer) {
    clearTimeout(panelHideTimer);
    panelHideTimer = null;
  }
  MAP.close();
  stopRehearsal();
  const card = panel.querySelector<HTMLElement>(".panel-card")!;
  const from = openKind ? card.getBoundingClientRect() : null;
  dropConsole();
  if (!openKind) {
    const held = document.activeElement;
    opener = held instanceof HTMLElement && held !== document.body && !panel.contains(held) ? held : null;
  }
  // a change of size still under way from a quick switch: the new window is measured at its own size
  card.getAnimations().forEach((a) => {
    if (!("animationName" in a)) a.cancel();
  });
  openKind = kind;
  panel.dataset.kind = kind;
  syncNav();
  tabSound(kind);
  holdOverlay(true); // a game that is open waits behind the window
  panelInner.innerHTML = render();
  if (kind === "trophies") wireTrophies(panelInner, updatePanelFade);
  if (kind === "projects") projects = startConsole(panelInner, C.projects.items, { first: focus, explore: closePanel, sound: consoleSound, live: (on) => (on ? duckBg() : unduckBg()) });
  if (projects) {
    void askNumbers();
    numbersTimer = setInterval(() => document.hidden || void askNumbers(), NUMBERS_MS);
  }
  requestAnimationFrame(updatePanelFade);
  panel.setAttribute("aria-hidden", "false");
  panel.setAttribute("aria-label", PANEL_KICKER[kind] || "Section");
  panel.classList.remove("hidden", "out");
  scrim.classList.remove("hidden");
  // only now: a hidden panel has no box, so scrolling it does nothing
  panelInner.scrollTop = 0;
  holdScrollBar(card);
  // (the panel has been laid out just above, so the window starts to open on the frame of the click)
  panel.classList.add("in");
  scrim.classList.add("in");
  // the keys go into the window: to the cartridge that is in, or else to Close, the first stop in it
  (panelInner.querySelector<HTMLElement>('.pj-cart[aria-selected="true"]') ?? panelClose).focus({ preventScroll: true });
  game?.pause(true);
  if (from && !prefersReducedMotion()) {
    // from one window straight to the next: the card goes from the old size to the new one while what is in it comes up.
    // Stretched, not laid out again for every frame; nothing is legible in it until it has nearly its own size.
    card.getAnimations().forEach((a) => a.finish());
    const to = card.getBoundingClientRect();
    animate(card, [{ transform: `scale(${from.width / to.width},${from.height / to.height})` }, { transform: "none" }], { duration: 280, easing: EASE_OUT });
    animate(panelInner, [{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: "ease-out" });
  }
}
export function closePanel(): void {
  if (!openKind) return;
  openKind = null;
  tabSound(null);
  syncNav();
  panel.classList.replace("in", "out");
  scrim.classList.remove("in");
  panel.setAttribute("aria-hidden", "true");
  dropConsole();
  const back = opener;
  opener = null;
  const held = document.activeElement;
  if (held instanceof HTMLElement && panel.contains(held)) {
    if (back?.isConnected && back.getClientRects().length) back.focus({ preventScroll: true });
    else held.blur();
  }
  if (panelHideTimer) clearTimeout(panelHideTimer);
  panelHideTimer = setTimeout(() => {
    panel.classList.add("hidden");
    panel.classList.remove("out");
    scrim.classList.add("hidden");
    panelHideTimer = null;
  }, SHUT_MS);
  holdOverlay(false);
  game?.pause(isOverlayOpen());
}

// ---------- the first opening ----------
/**
 * The graphics card has to learn each new way of drawing (a photograph, a frame, a letter that is under way) the
 * first time it is asked for it, and the picture stands still until it has: the first window a visitor opened lost
 * a third of a second. So while the title screen waits for them, each kind of window opens once, at one percent of
 * its strength, where nobody sees it. main.ts calls this when everything the title screen needs is there.
 */
let rehearsing: ReturnType<typeof setTimeout> | undefined;
export function rehearse(): void {
  const kinds: PanelKey[] = ["about", "projects"];
  panel.classList.add("is-rehearsal");
  panel.inert = true;
  const next = (): void => {
    const kind = kinds.shift();
    if (!kind) return stopRehearsal();
    panel.classList.remove("in");
    panel.dataset.kind = kind;
    panelInner.innerHTML = RENDER[kind]();
    panelInner.querySelector(".pj-card")?.classList.add("on");
    panelInner.querySelector(".pj-still")?.classList.add("on");
    panel.classList.remove("hidden");
    void panel.offsetWidth; // the entrance starts anew
    panel.classList.add("in");
    rehearsing = setTimeout(next, 420);
  };
  next();
}
function stopRehearsal(): void {
  if (!panel.classList.contains("is-rehearsal")) return;
  clearTimeout(rehearsing);
  panel.inert = false;
  panel.classList.remove("is-rehearsal", "in");
  panel.classList.add("hidden");
  panelInner.replaceChildren();
}

// ---------- map ----------
// The map lives in map.ts. It is opened through the header because the nav
// button is here and game.ts reaches it the same way (the M key).
export function openMap(): void {
  closePanel();
  MAP.open();
}
export function closeMap(): void {
  MAP.close();
}

// ---------- mobile nav dropdown ----------
function setMenu(open: boolean): void {
  header.classList.toggle("nav-open", open);
  const b = header.querySelector(".hd-burger");
  if (b) b.setAttribute("aria-expanded", open ? "true" : "false");
}

// ---------- wiring ----------
export function init(g: GameApi): void {
  game = g;
  stopRehearsal();
  // per-letter spans on the nav labels so hover can ripple through them;
  // the button keeps a plain aria-label for screen readers.
  document.querySelectorAll<HTMLElement>(".hd-link > span").forEach((sp) => {
    const label = sp.textContent || "";
    const btn = sp.parentElement;
    if (btn && !btn.getAttribute("aria-label")) btn.setAttribute("aria-label", label);
    sp.setAttribute("aria-hidden", "true");
    sp.innerHTML = lettersHTML(label);
  });
  panelInner.addEventListener("scroll", updatePanelFade, { passive: true });
  // rows rise into place as a window opens, and while they rise they reach past the bottom: check again once they land
  panelInner.addEventListener("animationend", updatePanelFade);
  window.addEventListener("resize", updatePanelFade);
  // fetch the pictures and sounds while the visitor looks around, so a window opens with them in place
  const warm = (): void => {
    warmTabs();
    C.projects.items.forEach((it) => [it.shot, it.cart].forEach((src) => {
      const img = new Image();
      img.src = src;
      void img.decode().catch(() => {});
    }));
  };
  if ("requestIdleCallback" in window) requestIdleCallback(warm, { timeout: 4000 });
  else setTimeout(warm, 2000);
  // a click or tap leaves the keys with the game: a button that kept the focus would
  // take the next Enter or Space. (Tab still reaches every button.)
  header.addEventListener("mousedown", (e) => {
    e.preventDefault();
    const held = document.activeElement;
    if (held instanceof HTMLElement && header.contains(held)) held.blur();
  });
  document.querySelectorAll<HTMLElement>("[data-nav]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const k = btn.getAttribute("data-nav");
      if (k === "menu") {
        setMenu(!header.classList.contains("nav-open"));
        return;
      }
      if (k === "about" || k === "experience" || k === "projects" || k === "contact" || k === "trophies") {
        openPanel(k);
        setMenu(false);
      } else if (k === "map") {
        if (mapIsOpen) closeMap();
        else openMap();
        setMenu(false);
      } else if (k === "sound") {
        game?.toggleSound(btn);
      } else if (k === "mode") {
        // (the change is in the room: not behind a window)
        closePanel();
        closeMap();
        game?.toggleViewMode();
      } else if (k === "home") {
        closePanel();
        closeMap();
        dismissOverlay();
        game?.travelTo("lounge");
        setMenu(false);
      }
    });
  });
  panelClose.addEventListener("click", closePanel);
  scrim.addEventListener("click", closePanel);
  panel.addEventListener("click", (e) => {
    if (e.target === panel) closePanel();
  });
  // Tab goes round the window's own controls; what waits behind the scrim is out of reach until it closes
  panel.addEventListener("keydown", (e) => {
    if (e.key !== "Tab" || !openKind) return;
    const stops = [...panel.querySelectorAll<HTMLElement>("a[href],button:not(:disabled),input:not(:disabled),[tabindex]:not([tabindex='-1'])")]
      .filter((el) => el.getClientRects().length && getComputedStyle(el).visibility !== "hidden");
    const first = stops[0], last = stops[stops.length - 1];
    if (!first || !last) return;
    if (e.shiftKey && document.activeElement === first) last.focus();
    else if (!e.shiftKey && document.activeElement === last) first.focus();
    else return;
    e.preventDefault();
  });
  MAP.init(g, (open) => {
    mapIsOpen = open;
    holdOverlay(open);
    syncNav();
  });
  // tapping anywhere outside the header dismisses the open mobile nav
  document.addEventListener("pointerdown", (e) => {
    if (header.classList.contains("nav-open") && !header.contains(e.target as Node)) setMenu(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closePanel();
      closeMap();
      setMenu(false);
    } else projects?.key(e);
  });
}
