/* ============================================================
   PROJECTS — what is in the projects window (header.ts opens it).
   One project shows at a time: its picture, name, one line and
   buttons, with a list of all four beside it. Picking one from the
   list slides the pictures along, the way the list runs, and then
   the new one plays a few seconds of the real thing, once. On a
   phone there is no list: the four stand one under the other.
   This site is one of the four. The visitor is in it already, so
   its main button closes the window and hands the world back.
   Kept apart from header.ts (which reaches into the page as it
   loads) so the tests can render a project.
   ============================================================ */
import type { ProjectItem } from "./core/types";

const EXT = 'target="_blank" rel="noopener"';
const icon = (name: string): string => `<i class="px-ic ic-${name}" aria-hidden="true"></i>`;

/** The one main action: a link to the project, or for this site a button that goes back to the world. */
function mainButton(it: ProjectItem): string {
  if (!it.link) return `<button type="button" class="pj-go px-btn gold" data-explore>${icon("home")}${it.cta}</button>`;
  // screen readers hear "Play Golph, opens in a new tab"; "Get Lyriks" names the project already
  const named = it.cta.includes(it.h) ? "" : ` ${it.h}`;
  return `<a class="pj-go px-btn gold" href="${it.link}" ${EXT}>${icon(it.cta === "Play" ? "play" : "ext")}${it.cta}<span class="vh">${named}, opens in a new tab</span></a>`;
}

function sourceButton(it: ProjectItem): string {
  if (!it.source) return "";
  return `<a class="px-btn" href="${it.source}" ${EXT}>${icon("github")}Source<span class="vh"> code of ${it.h}, opens in a new tab</span></a>`;
}

/** One project as the window shows it large. */
export function projectHTML(it: ProjectItem): string {
  return `
      <article class="pj-view" data-id="${it.id}" data-clip="${it.clip}" aria-labelledby="pj-${it.id}">
        <div class="pj-shot"><div class="pj-film"><img src="${it.shot}" alt="${it.shotAlt}" width="1280" height="800" decoding="async" draggable="false"></div></div>
        <div class="pj-cap">
          <h3 class="pj-name" id="pj-${it.id}">${it.h}</h3>
          <p class="pj-desc">${it.p}</p>
          <div class="pj-acts">${mainButton(it)}${sourceButton(it)}</div>
        </div>
      </article>`;
}

function tabHTML(it: ProjectItem): string {
  return `
        <li><button type="button" class="pj-tab" data-pick="${it.id}">
          <span class="pj-thumb"><img src="${it.shot}" alt="" width="1280" height="800" decoding="async" draggable="false"></span>
          <span class="pj-label"><span class="pj-tab-name">${it.h}</span><span class="pj-kind">${it.kind}</span></span>
        </button></li>`;
}

export function projectsHTML(items: ProjectItem[]): string {
  return `
      <div class="pj">
        <div class="pj-views">${items.map(projectHTML).join("")}</div>
        <ul class="pj-tabs" aria-label="Projects">${items.map(tabHTML).join("")}
          <li class="pj-mark" aria-hidden="true"></li>
        </ul>
      </div>`;
}

const CLIP_AFTER = 420; // ms: the window has landed, or the pictures have slid, and the still has been seen
let clipTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * Play a project's clip over its picture: once, without sound, then back to the picture. The clip starts on the
 * very picture it covers, so nothing jumps. It is fetched only here, and not at all on a phone, for a visitor who
 * asks for less motion or less data, or where the browser cannot play it: the picture is enough.
 */
function playClip(root: HTMLElement, view: HTMLElement, after: number): void {
  clearTimeout(clipTimer);
  root.querySelectorAll("video").forEach((v) => {
    if (view.contains(v)) return;
    v.pause();
    v.classList.remove("on");
  });
  const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
  if (saveData || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  clipTimer = setTimeout(() => {
    if (!view.isConnected || view.closest('[aria-hidden="true"]')) return; // the window has closed since
    if (!root.querySelector(".pj-tabs")?.getClientRects().length) return; // a phone: no list
    let v = view.querySelector("video");
    if (v?.classList.contains("on")) return; // it is playing
    if (!v) {
      v = document.createElement("video");
      v.muted = v.playsInline = true;
      v.tabIndex = -1;
      v.setAttribute("aria-hidden", "true");
      v.addEventListener("playing", () => v!.classList.add("on"));
      v.addEventListener("ended", () => v!.classList.remove("on"));
      v.src = view.dataset.clip!;
      view.querySelector(".pj-film")!.append(v);
    }
    v.currentTime = 0;
    v.play().catch(() => {}); // refused or not playable: the picture stays
  }, after);
}

/** Show one project large. `slide` is off as the window opens: it comes up with the project in place. */
export function pickProject(root: HTMLElement, id: string, slide = true): void {
  const pj = root.querySelector<HTMLElement>(".pj");
  const views = [...root.querySelectorAll<HTMLElement>(".pj-view")];
  const at = views.findIndex((v) => v.dataset.id === id);
  if (!pj || at < 0) return;
  pj.classList.toggle("is-still", !slide);
  pj.style.setProperty("--at", String(at));
  views.forEach((v, i) => {
    v.classList.toggle("on", i === at);
    v.classList.toggle("before", i < at); // the ones above it in the list wait above it
  });
  root.querySelectorAll<HTMLElement>(".pj-tab").forEach((t) => {
    if (t.dataset.pick === id) t.setAttribute("aria-current", "true");
    else t.removeAttribute("aria-current");
  });
  playClip(root, views[at], CLIP_AFTER);
}

/** Wire the window's list and buttons. `explore` closes the window. */
export function wireProjects(root: HTMLElement, explore: () => void): void {
  const tabs = [...root.querySelectorAll<HTMLElement>(".pj-tab")];
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => pickProject(root, t.dataset.pick!));
    // the arrows walk the list, and what they land on shows
    t.addEventListener("keydown", (e) => {
      const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
      if (!step) return;
      e.preventDefault();
      const next = tabs[(i + step + tabs.length) % tabs.length];
      next.focus({ preventScroll: true });
      pickProject(root, next.dataset.pick!);
    });
  });
  // back on the picture or the button: the clip again
  root.querySelectorAll<HTMLElement>(".pj-go").forEach((go) => {
    go.addEventListener("pointerenter", (e) => {
      if (e.pointerType === "mouse") playClip(root, go.closest<HTMLElement>(".pj-view")!, 120);
    });
  });
  root.querySelector("[data-explore]")?.addEventListener("click", explore);
}
