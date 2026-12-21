/* ============================================================
   TROPHIES + JOURNAL — the Trophies window (header nav) has two
   tabs. "Trophies" is the shelf: a few stats and every
   achievement. "Journal" keeps what was found out on the island
   so it can be read again: each bottle's note in full, the fish
   (how many, the heaviest), the wisps, the islets and the
   island's records. Anything not found yet is a locked "?" slot.
   header.ts renders trophiesHTML() into the panel and then calls
   wireTrophies() on it. All text comes from code, never from the
   visitor, so it is written straight into the markup.
   ============================================================ */
import * as P from "./progress";
import { asset } from "./asset";
import { FISH, formatWeight } from "./yard/fishing";
import { BOTTLE_NOTES, CASTAWAY_SIGN, OLD_STONES } from "./yard/notes";
import { GRADES, type RoastGrade } from "./yard/roast";
import { BOTTLES, ISLETS, WISPS } from "./yard/layout";
import { formatTime, medalFor } from "./yard/course";

type Tab = "trophies" | "journal";
/** The tab the window opens on: the one that was open last time. */
let tab: Tab = "trophies";

const ART = (name: string): string => asset(`assets/maps/${name}.png`);
const ICON = (ic: string): string => `<i class="px-ic ic-${ic}" aria-hidden="true"></i>`;
/** The kit's question mark (maps/unknown-q.png), for anything not found yet. */
const Q = '<i class="jr-q" aria-hidden="true"></i>';

// ---------------------------------------------------------------- trophies
const ACH_BADGE: Record<string, string> = {
  "drod-slayer": "crown", "card-shark": "crown", "trick-artist": "star", "combo-machine": "star",
  "good-human": "paw", "resident-dj": "note", "open-mic": "note", "producer": "note",
  "bankrupt": "skull", "humbled": "skull", "warned-you": "skull",
};
// per-badge hue for unlocked rows (hover tint, badge color, particles)
const BADGE_COLOR: Record<string, string> = {
  trophy: "#d59a37", crown: "#e7a33e", star: "#5fb0c9", paw: "#e58aa6", note: "#b07acb", skull: "#c94f4f",
};

function trophiesPane(): string {
  const n = (k: P.NumKey): number => P.num(k);
  const roomsSeen = (["lounge", "gym", "game", "music"] as const).filter((r) => P.hasFlag(`room_${r}`)).length;
  const petsSeen = (P.hasFlag("pet_Mimi") ? 1 : 0) + (P.hasFlag("pet_Batman") ? 1 : 0);
  // Stats only appear once they have something to say — no wall of zeros.
  const rows: { k: string; v: string; show: boolean }[] = [
    { k: "Rooms explored", v: roomsSeen + "/4", show: true },
    { k: "Chess record", v: `${n("chessWins")}W–${n("chessLosses")}L–${n("chessDraws")}D`, show: n("chessWins") + n("chessLosses") + n("chessDraws") > 0 },
    { k: "8-ball wins", v: String(n("poolWins")), show: n("poolWins") + n("poolLosses") > 0 },
    { k: "Trick-shot stars", v: n("trickshotStars") + "/24", show: n("trickshotStars") > 0 },
    { k: "Best combo score", v: String(n("gymBest")), show: n("gymBest") > 0 },
    { k: "Rack stars", v: n("rackStars") + "/3", show: n("rackStars") > 0 },
    { k: "Poker chips (peak)", v: String(n("pokerChips")), show: n("pokerHands") > 0 },
    { k: "Poker hands", v: String(n("pokerHands")), show: n("pokerHands") > 0 },
    { k: "Piano notes", v: String(n("pianoNotes")), show: n("pianoNotes") > 0 },
    { k: "Beats downloaded", v: String(n("beatsDownloaded")), show: n("beatsDownloaded") > 0 },
    { k: "Tracks spun", v: P.flagCount("track_") + "/18", show: n("tracksPlayed") > 0 },
    { k: "Pets befriended", v: petsSeen + "/2", show: n("petsGiven") > 0 },
    { k: "Guestbook", v: P.hasFlag("guestbookSigned") ? "Signed ✓" : "—", show: true },
  ];
  const stats = rows.filter((r) => r.show).map((r) => `<div class="tr-stat"><dt>${r.k}</dt><dd>${r.v}</dd></div>`).join("");
  const all = P.achievements();
  const got = all.filter((a) => a.unlocked).length;
  const items = all
    .map(({ def, unlocked }) => {
      const kind = ACH_BADGE[def.id] || "trophy";
      const title = !unlocked && def.hidden ? "???" : def.title;
      const desc = !unlocked && def.hidden ? "Keep poking around…" : def.desc;
      return `
      <li class="tr-row ${unlocked ? "got" : "locked"}" style="--pc:${BADGE_COLOR[kind]}">
        <span class="tr-badge">${ICON(kind)}</span>
        <div class="tr-body"><h3 class="tr-name">${title}</h3><p class="tr-desc">${desc}</p></div>
        ${unlocked ? '<span class="tr-tick" aria-hidden="true">✓</span>' : ""}
      </li>`;
    })
    .join("");
  return `<section class="tr-summary" aria-label="Trophy progress">
       <dl class="tr-stats">${stats}</dl>
       <div class="tr-count">${got}/${all.length} unlocked</div>
       <div class="tr-bar" role="presentation"><span style="--p:${all.length ? got / all.length : 0}"></span></div>
     </section>
     <ol class="tr-list">${items}</ol>`;
}

// ---------------------------------------------------------------- journal
function head(icon: string, title: string, count: string, id: string): string {
  return `<h3 class="jr-h" id="${id}">${icon}<span>${title}</span><span class="jr-n">${count}</span></h3>`;
}
/** A row of locked slots, one per thing still to find. */
function lockedSlots(n: number, label: string): string {
  if (n <= 0) return "";
  return `<ul class="jr-slots" aria-label="${label}">${Array.from({ length: n }, () => `<li class="jr-slot">${Q}</li>`).join("")}</ul>`;
}

function bottlesSec(): string {
  const found = P.finds().bottles.filter((i) => i < BOTTLES.length && BOTTLE_NOTES[i]);
  const notes = found
    .map((i) => {
      const note = BOTTLE_NOTES[i];
      return `<li class="jr-note px-card"><p class="jr-from">From ${note.from}</p><p class="jr-text">${note.text}</p></li>`;
    })
    .join("");
  const left = BOTTLES.length - found.length;
  return `<section class="jr-sec" aria-labelledby="jrBottles">
      ${head(`<img src="${ART("find-bottle")}" alt="" width="24" height="24" draggable="false">`, "Bottles", `${found.length}/${BOTTLES.length}`, "jrBottles")}
      ${notes ? `<ol class="jr-notes">${notes}</ol>` : ""}
      ${left ? `<div class="jr-left">${lockedSlots(left, `${left} bottles not found yet`)}<p class="jr-hint">${found.length ? "Still bobbing out on the lake." : "Out on the lake somewhere. A canoe would help."}</p></div>` : ""}
    </section>`;
}

const RARITY = (r: number): string =>
  r ? `<span class="jr-stars" aria-label="${r} of 3 stars">${'<i class="px-star-s on"></i>'.repeat(r)}${'<i class="px-star-s"></i>'.repeat(3 - r)}</span>` : '<span class="jr-junk">junk</span>';

function fishSec(): string {
  const log = P.finds().fish;
  const kinds = FISH.filter((f) => log[f.key]).length;
  const caught = P.num("fishCaught");
  const cards = FISH.map((f) => {
    const l = log[f.key];
    if (!l)
      return `<li class="jr-fish locked px-plate"><span class="jr-art px-well">${Q}</span><span class="jr-name">???</span><span class="jr-meta">Not caught yet</span></li>`;
    const meta = `×${l.n}${l.best ? ` · ${formatWeight(l.best)}` : ""}`;
    return `<li class="jr-fish px-card" title="${f.blurb}"><span class="jr-art px-well"><img src="${asset(`assets/yard/ui/fish/${f.key}.png`)}" alt="" draggable="false"></span>
        <span class="jr-name">${f.name}</span><span class="jr-meta">${meta}</span>${RARITY(f.rarity)}</li>`;
  }).join("");
  return `<section class="jr-sec" aria-labelledby="jrFish">
      ${head(`<img src="${ART("find-fish")}" alt="" width="24" height="24" draggable="false">`, "Fish", `${kinds}/${FISH.length} kinds${caught ? ` · ${caught} caught` : ""}`, "jrFish")}
      <ul class="jr-fishes">${cards}</ul>
    </section>`;
}

function wispsSec(): string {
  const got = new Set(P.finds().wisps);
  const slots = WISPS.map((_, i) =>
    got.has(i)
      ? `<li class="jr-slot got" aria-label="Wisp ${i + 1}, found"><img src="${ART("find-wisp")}" alt="" width="24" height="24" draggable="false"></li>`
      : `<li class="jr-slot" aria-label="Wisp ${i + 1}, not found yet">${Q}</li>`,
  ).join("");
  const n = WISPS.filter((_, i) => got.has(i)).length;
  return `<section class="jr-sec" aria-labelledby="jrWisps">
      ${head(`<img src="${ART("find-wisp")}" alt="" width="24" height="24" draggable="false">`, "Wisps", `${n}/${WISPS.length}`, "jrWisps")}
      <ul class="jr-slots jr-wisps">${slots}</ul>
      <p class="jr-hint">${n === WISPS.length ? "All twelve. The island hums a little." : "They drift about the island after dark. Walk into one to keep it."}</p>
    </section>`;
}

function isletsSec(): string {
  const notes = [CASTAWAY_SIGN, OLD_STONES];
  const seen = ISLETS.map((_, i) => P.hasFlag(`islet_${i}`));
  const items = ISLETS.map((isle, i) =>
    seen[i]
      ? `<li class="jr-note px-card"><p class="jr-from">${isle.name}</p><p class="jr-text">${notes[i]?.text ?? ""}</p></li>`
      : `<li class="jr-note locked px-plate">${Q}<p class="jr-text">An islet you have not set foot on.</p></li>`,
  ).join("");
  return `<section class="jr-sec" aria-labelledby="jrIslets">
      ${head(ICON("map"), "Islets", `${seen.filter(Boolean).length}/${ISLETS.length}`, "jrIslets")}
      <ol class="jr-notes">${items}</ol>
    </section>`;
}

function recordsSec(): string {
  const n = (k: P.NumKey): number => P.num(k);
  const log = P.finds().fish;
  // the heaviest fish of all, and its kind when the journal knows it
  const top = FISH.filter((f) => log[f.key]?.best).sort((a, b) => log[b.key].best - log[a.key].best)[0];
  const bestGrade = n("roastBest") ? (P.ROAST_ORDER[n("roastBest") - 1] as RoastGrade | undefined) : undefined;
  const buoy = n("buoyBestMs") / 1000;
  const medal = buoy ? medalFor(buoy) : null;
  const rows: [string, string][] = [];
  if (n("skipBest")) rows.push(["Longest skip", n("skipBest") === 1 ? "1 skip" : `${n("skipBest")} skips`]);
  if (buoy) rows.push(["Buoy run", formatTime(buoy) + (medal ? ` · ${medal}` : "")]);
  if (n("fishBestGrams")) rows.push(["Biggest catch", formatWeight(n("fishBestGrams")) + (top && log[top.key].best === n("fishBestGrams") ? ` · ${top.name}` : "")]);
  if (n("mallowsRoasted")) rows.push(["Marshmallows", `${n("mallowsRoasted")} roasted · ${n("mallowsGolden")} golden`]);
  if (bestGrade && GRADES[bestGrade]) rows.push(["Best roast", GRADES[bestGrade].name]);
  return `<section class="jr-sec" aria-labelledby="jrRecords">
      ${head(ICON("podium"), "Records", "", "jrRecords")}
      ${rows.length ? `<dl class="tr-stats jr-records">${rows.map(([k, v]) => `<div class="tr-stat"><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>` : '<p class="jr-hint">Skip a stone, race the buoys or roast a marshmallow and the best of it is kept here.</p>'}
    </section>`;
}

/** Found so far and how many there are, over everything the journal keeps. */
function journalCount(): [number, number] {
  const f = P.finds();
  const found = f.bottles.filter((i) => i < BOTTLES.length).length + FISH.filter((x) => f.fish[x.key]).length + f.wisps.filter((i) => i < WISPS.length).length + ISLETS.filter((_, i) => P.hasFlag(`islet_${i}`)).length;
  return [found, BOTTLES.length + FISH.length + WISPS.length + ISLETS.length];
}

function journalPane(): string {
  const [found] = journalCount();
  const intro = found
    ? ""
    : `<p class="jr-empty">Nothing in here yet. Whatever you find outside is kept here, so you can read it again.</p>`;
  return intro + bottlesSec() + fishSec() + wispsSec() + isletsSec() + recordsSec();
}

// ---------------------------------------------------------------- the window
const LEAD: Record<Tab, string> = {
  trophies: "Everything you've poked, played, and petted in Ryan's place.",
  journal: "Everything you've found outside, kept so you can read it again.",
};

/** The Trophies window's content. `head` is the header windows' own title and lead. */
export function trophiesHTML(head: (title: string, lead?: string) => string): string {
  const all = P.achievements();
  const got = all.filter((a) => a.unlocked).length;
  const [found, total] = journalCount();
  const tabBtn = (t: Tab, icon: string, label: string, count: string): string => {
    const on = t === tab;
    return `<button type="button" class="px-btn tr-tab${on ? " on" : ""}" id="trTab-${t}" role="tab" data-tab="${t}"
        aria-selected="${on}" aria-controls="trPane-${t}" tabindex="${on ? 0 : -1}">${ICON(icon)}<span class="tr-tab-l">${label}</span><span class="tr-tab-n">${count}</span></button>`;
  };
  return (
    head("Trophy Shelf", LEAD[tab]) +
    `<div class="tr-tabs" role="tablist" aria-label="Trophy shelf">
       ${tabBtn("trophies", "trophy", "Trophies", `${got}/${all.length}`)}
       ${tabBtn("journal", "list", "Journal", `${found}/${total}`)}
     </div>
     <div class="tr-pane" id="trPane-trophies" role="tabpanel" aria-labelledby="trTab-trophies" tabindex="0"${tab === "trophies" ? "" : " hidden"}>${trophiesPane()}</div>
     <div class="tr-pane jr-pane" id="trPane-journal" role="tabpanel" aria-labelledby="trTab-journal" tabindex="0"${tab === "journal" ? "" : " hidden"}>${journalPane()}</div>`
  );
}

/**
 * Make the tabs work once the markup is in the page: a click or a tap picks
 * one; with the keyboard, the arrow keys (and Home / End) move along the tabs
 * and open the one they land on. `changed` runs after a switch (the window's
 * scroll fade is re-measured).
 */
export function wireTrophies(root: HTMLElement, changed: () => void): void {
  const tabs = [...root.querySelectorAll<HTMLButtonElement>(".tr-tab")];
  if (!tabs.length) return;
  const lead = root.querySelector<HTMLElement>(".pn-lead");
  const bar = root.querySelector<HTMLElement>(".tr-tabs");
  const show = (t: Tab, focus: boolean): void => {
    const was = tab;
    tab = t;
    let shown: HTMLElement | null = null;
    for (const b of tabs) {
      const on = b.dataset.tab === t;
      b.classList.toggle("on", on);
      b.setAttribute("aria-selected", String(on));
      b.tabIndex = on ? 0 : -1;
      const pane = root.querySelector<HTMLElement>(`#${b.getAttribute("aria-controls")}`);
      if (pane) pane.hidden = !on;
      if (on) shown = pane;
      if (on && focus) b.focus({ preventScroll: true });
    }
    if (lead) lead.textContent = LEAD[t];
    // Switched from further down: the other page starts at its top, just under
    // the tabs (they stay stuck to the top of the window while it scrolls).
    if (was !== t && shown && bar) {
      const gap = parseFloat(getComputedStyle(bar).marginBottom) || 0;
      const top = shown.getBoundingClientRect().top - bar.getBoundingClientRect().bottom;
      if (top < gap) root.scrollTop += top - gap;
    }
    changed();
  };
  for (const b of tabs) {
    b.addEventListener("click", () => show(b.dataset.tab as Tab, false));
    b.addEventListener("keydown", (e) => {
      const i = tabs.indexOf(b);
      const to =
        e.key === "ArrowRight" ? tabs[(i + 1) % tabs.length] :
        e.key === "ArrowLeft" ? tabs[(i - 1 + tabs.length) % tabs.length] :
        e.key === "Home" ? tabs[0] :
        e.key === "End" ? tabs[tabs.length - 1] : null;
      if (!to) return;
      e.preventDefault();
      show(to.dataset.tab as Tab, true);
    });
  }
}
