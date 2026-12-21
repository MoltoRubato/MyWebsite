/* ============================================================
   PROJECT CARD — one card of the projects window (header.ts).
   Every card has the same parts in the same order: the picture,
   the name, one line, what it needs, and two buttons in one place.
   The main button plays or gets the project; a project that is not
   live yet keeps the button, switched off ("Soon"), and the site
   never links to a page that does not answer. This site's own card
   says "You're here" instead. Kept apart from header.ts (which
   reaches into the page) so the tests can render a card.
   ============================================================ */
import type { ProjectItem } from "./core/types";

const EXT = 'target="_blank" rel="noopener"';
const icon = (name: string): string => `<i class="px-ic ic-${name}" aria-hidden="true"></i>`;

/** The main button: a live link, "You're here" on this site, or "Soon" while the address is not live. */
function mainButton(it: ProjectItem): string {
  if (it.here) return `<span class="pj-go px-btn on">${icon("home")}You're here</span>`;
  const cta = it.cta || "Play";
  const glyph = icon(it.icon || "play");
  if (!it.link) return `<span class="pj-go px-btn is-off">${glyph}Soon<span class="vh">: ${it.h} is not live yet</span></span>`;
  // screen readers hear "Play Golph, opens in a new tab"; a label that names the project already ("Get Lyriks") is not followed by the name again
  const named = cta.includes(it.h) ? "" : ` ${it.h}`;
  return `<a class="pj-go px-btn gold" href="${it.link}" ${EXT}>${glyph}${cta}<span class="vh">${named}, opens in a new tab</span></a>`;
}

function sourceButton(it: ProjectItem): string {
  if (!it.source) return `<span class="pj-src px-btn is-off">${icon("github")}Source<span class="vh">: the code of ${it.h} is not public yet</span></span>`;
  return `<a class="pj-src px-btn" href="${it.source}" ${EXT}>${icon("github")}Source<span class="vh"> code for ${it.h}, opens in a new tab</span></a>`;
}

/** A card: `i` is its place in the list, which sets its turn in the entrance. */
export function projectCardHTML(it: ProjectItem, i: number): string {
  return `
      <li class="pj-card" data-id="${it.id}" style="--i:${i};--pc:${it.accent}">
        <span class="pj-pic"><span class="pj-shot" data-l="${it.h.charAt(0)}"><img src="${it.shot}" alt="${it.shotAlt}" width="640" height="400" decoding="async" draggable="false"></span></span>
        <h3 class="pj-title">${it.h}</h3>
        <p class="pj-desc">${it.p}</p>
        <p class="pj-needs">${it.needs}</p>
        <div class="pj-acts">${mainButton(it)}${sourceButton(it)}</div>
      </li>`;
}
