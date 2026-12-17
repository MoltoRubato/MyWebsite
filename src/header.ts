/* ============================================================
   HEADER — nav panels, room map (fast travel), sound toggle.
   The GAME instance is injected via init() rather than reached
   through a global, so the dependency is explicit.
   ============================================================ */
import { CONTENT as C } from "./content";
import * as MAP from "./map";
import { animate, cheer, EASE_OUT, prefersReducedMotion } from "./fx";
import { trophiesHTML as trophiesPanelHTML, wireTrophies } from "./journal";
import { dismissOverlay, holdOverlay, isOverlayOpen } from "./activities/base";
import type { GameApi, PanelKey } from "./core/types";

const header = document.getElementById("siteHeader") as HTMLElement;
const panel = document.getElementById("panel") as HTMLElement;
const panelInner = document.getElementById("panelInner") as HTMLElement;
const scrim = document.getElementById("panelScrim") as HTMLElement;
const panelClose = document.getElementById("panelClose") as HTMLElement;

let game: GameApi | null = null;

export function reveal(): void {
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

// The same letters, each word kept whole: a project's name wraps between its words, never inside one.
function wordLettersHTML(text: string): string {
  let i = 0;
  return text.split(" ")
    .map((w) => `<span class="ltr-w">${[...w].map((ch) => `<span class="ltr" style="--i:${i++}">${ch}</span>`).join("")}</span>`)
    .join(" ");
}

// One row a project: its screenshot, name, what it needs, one line, and a way to open it. The button's
// box is stretched over the whole row, so a click anywhere on the row opens the project; Source sits above it.
function projectsHTML(): string {
  const p = C.projects;
  if (!p.items.length) return panelHead(p.title, p.empty) + `<div class="pj-soon" aria-hidden="true"><i class="pj-dog"></i></div>`;
  const ext = 'target="_blank" rel="noopener"';
  const rows = p.items.map((it) => {
    const cta = it.cta || "Play";
    // screen readers hear "Play Rumple, opens in a new tab"; a label that names the project already ("Get Lyriks") is not followed by the name again
    const play = it.link
      ? `<a class="pj-go px-btn" href="${it.link}" ${ext}><i class="px-ic ic-${it.icon || "play"}" aria-hidden="true"></i>${cta}<span class="vh">${cta.includes(it.h) ? "" : ` ${it.h}`}, opens in a new tab</span></a>`
      : "";
    const src = it.source
      ? `<a class="pj-src" href="${it.source}" ${ext}>Source<span class="vh"> code for ${it.h}, opens in a new tab</span></a>`
      : "";
    return `
      <li class="pj-row" data-id="${it.id}"${it.accent ? ` style="--pc:${it.accent}"` : ""}>
        <span class="pj-shot" data-l="${it.h.charAt(0)}"><img src="${it.shot}" alt="${it.shotAlt}" width="208" height="130" decoding="async" draggable="false"></span>
        <div class="pj-body">
          <div class="pj-head"><h3 class="pj-title" aria-label="${it.h}">${wordLettersHTML(it.h)}</h3><span class="pj-needs">${it.link ? it.needs : "In progress"}</span></div>
          <p class="pj-desc">${it.p}</p>
          ${play || src ? `<div class="pj-acts">${play}${src}</div>` : ""}
        </div>
      </li>`;
  }).join("");
  const site = `<p class="pj-foot">${p.site.text} <a class="pj-src" href="${p.site.link}" ${ext}>${p.site.label}<span class="vh">, opens in a new tab</span></a></p>`;
  return panelHead(p.title, p.lead) + `<ul class="pj-list">${rows}</ul>` + site;
}

/**
 * Call one project's row: it takes the hover tint and its button the focus, so a visitor sent here by a
 * character or a doorway lands on the right one. The tint goes at the first move of the pointer or key.
 */
function callProject(id: string): void {
  const row = panelInner.querySelector<HTMLElement>(`.pj-row[data-id="${id}"]`);
  if (!row) return;
  row.classList.add("is-called");
  const clear = (): void => {
    row.classList.remove("is-called");
    panel.removeEventListener("pointermove", clear);
    panel.removeEventListener("keydown", clear);
  };
  panel.addEventListener("pointermove", clear);
  panel.addEventListener("keydown", clear);
  requestAnimationFrame(() => {
    row.querySelector<HTMLElement>(".pj-go")?.focus({ preventScroll: true });
    row.scrollIntoView({ block: "nearest" });
  });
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

const RENDER: Record<PanelKey, () => string> = { about: aboutHTML, experience: experienceHTML, projects: projectsHTML, contact: contactHTML, trophies: trophiesHTML };
// The trophies panel has no Content entry, so kickers live here, not on C.
const PANEL_KICKER: Record<PanelKey, string> = { about: "About", experience: "Experience", projects: "Projects", contact: "Contact", trophies: "Trophies" };
let panelHideTimer: ReturnType<typeof setTimeout> | null = null;
/** The window that is open, if any. */
let openKind: PanelKey | null = null;
/** What had the keys when the first window opened: they go back to it when the window closes. */
let opener: HTMLElement | null = null;
let mapIsOpen = false;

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
  const more = panelInner.scrollHeight - panelInner.clientHeight > 4 &&
    panelInner.scrollTop + panelInner.clientHeight < panelInner.scrollHeight - 4;
  panel.classList.toggle("has-more", more);
}

/** Open a window. `focus` names a project row to call when the window is "projects". */
export function openPanel(kind: PanelKey, focus?: string): void {
  const render = RENDER[kind];
  if (!render || kind === openKind) return;
  if (panelHideTimer) {
    clearTimeout(panelHideTimer);
    panelHideTimer = null;
  }
  MAP.close();
  // from one window straight to the next: the card stays where it is and only what is in it changes
  const card = panel.querySelector<HTMLElement>(".panel-card")!;
  const from = openKind ? card.offsetHeight : 0;
  if (!openKind) {
    const held = document.activeElement;
    opener = held instanceof HTMLElement && held !== document.body && !panel.contains(held) ? held : null;
  }
  openKind = kind;
  panel.dataset.kind = kind;
  syncNav();
  holdOverlay(true); // a game that is open waits behind the window
  panelInner.innerHTML = render();
  if (kind === "trophies") wireTrophies(panelInner, updatePanelFade);
  requestAnimationFrame(updatePanelFade);
  panel.setAttribute("aria-hidden", "false");
  panel.setAttribute("aria-label", PANEL_KICKER[kind] || "Section");
  panel.classList.remove("hidden");
  // only now: a hidden panel has no box, so scrolling it does nothing
  panelInner.scrollTop = 0;
  // the keys go into the window: to the called row, or else to Close, the first stop in it
  if (kind === "projects" && focus) callProject(focus);
  else panelClose.focus({ preventScroll: true });
  scrim.classList.remove("hidden");
  requestAnimationFrame(() => {
    panel.classList.add("in");
    scrim.classList.add("in");
  });
  game?.pause(true);
  if (from) {
    const to = card.offsetHeight;
    if (from !== to && !prefersReducedMotion()) animate(card, [{ height: `${from}px` }, { height: `${to}px` }], { duration: 260, easing: EASE_OUT });
    return;
  }
  // confetti off the top corners once the card has landed
  setTimeout(() => cheer(card), 250);
}
export function closePanel(): void {
  if (!openKind) return;
  openKind = null;
  syncNav();
  panel.classList.remove("in");
  scrim.classList.remove("in");
  panel.setAttribute("aria-hidden", "true");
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
    scrim.classList.add("hidden");
    panelHideTimer = null;
  }, 360);
  holdOverlay(false);
  game?.pause(isOverlayOpen());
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
  // a project screenshot that fails to load leaves its frame with the project's first letter in it
  panelInner.addEventListener("error", (e) => {
    if (e.target instanceof HTMLImageElement) e.target.closest(".pj-shot")?.classList.add("is-missing");
  }, true);
  // fetch the screenshots while the visitor looks around, so the projects window opens with them in place
  const warm = (): void => C.projects.items.forEach((it) => { new Image().src = it.shot; });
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
      .filter((el) => el.getClientRects().length);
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
    }
  });
}
