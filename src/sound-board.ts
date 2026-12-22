/* ============================================================
   SOUND BOARD — one page to hear the sounds of the windows, the
   presses and the characters, each at the level the site plays
   it. Open the site with ?sounds in the address.
   ============================================================ */
import "../css/sound-board.css";
import { CONTENT as C } from "./content";
import { UI_LEVEL } from "./fx";
import { play, preload } from "./sfx";
import { speak, VOICE_LEVEL, voiceFiles, VOICES } from "./voices";
import { TOUCH, WORLD_LEVEL } from "./world-sfx";

interface Row {
  name: string;
  note: string;
  /** Label, file, volume and rate. */
  plays: [label: string, file: string, volume: number, rate?: number][];
  /** Whose lines "Next line" goes through. */
  who?: string;
}
const numbered = (file: string, labels: string[], volume: number): Row["plays"] => labels.map((l, i) => [l, `${file}-${i + 1}`, volume]);
/** What each take of a voice says, in order. */
const SAYS: Record<string, string[]> = {
  Bob: ["mhmm", "mhm?", "hm", "mmmm", "mm-hm"],
  Dino: ["mm!", "mm?", "mm-mm!", "mrrr?", "hm"],
  Drod: ["hm.", "hrrm", "mm-hm.", "hm?", "hmph"],
  Alex: ["mm-hm!", "mm!", "hm?", "mmm", "hey"],
  DJ: ["mm.", "mm-mm", "mmmm", "hm?", "mhm"],
  Girl: ["hm?", "mhm", "mm!", "mm-mmm", "heh", "eh"],
  Gojo: ["hm", "hm (amused)", "hmph", "mmmm", "hm?"],
  Mimi: ["huff", "huff 2", "woof", "woof 2"],
  Batman: ["mew", "mew 2", "purring mew", "soft mew"],
};
const TAB_NOTES: Record<string, string> = { about: "a page", experience: "a work folder", trophies: "a small cup", contact: "a letterbox and its bell" };
const THINGS: Record<string, string> = { chess: "chess table", pool: "pool table", poker: "card table", rack: "weights", piano: "piano", music: "jukebox" };

const GROUPS: { title: string; note: string; rows: Row[] }[] = [
  {
    title: "Tabs", note: "A tab opens or closes. From one tab to the next, only the new one sounds.",
    rows: Object.entries(TAB_NOTES).map(([t, note]) => ({ name: t[0].toUpperCase() + t.slice(1), note, plays: [["Open", `ui-tab-${t}-open`, UI_LEVEL.tab], ["Close", `ui-tab-${t}-close`, UI_LEVEL.tab]] })),
  },
  {
    title: "Clicks", note: "The site takes one of each row by chance.",
    rows: [
      { name: "Enter world", note: "the title screen", plays: [["Enter", "ui-enter", UI_LEVEL.enter]] },
      { name: "A button or link", note: "that has no sound of its own", plays: numbered("ui-click", ["1", "2", "3", "4"], UI_LEVEL.click) },
      { name: "Go there", note: "a click on the ground", plays: (["floor", "ground", "water"] as const).flatMap((g) => numbered(`world-go-${g}`, [1, 2, 3].map((n) => `${g === "ground" ? "grass" : g} ${n}`), WORLD_LEVEL.go)) },
      { name: "That one", note: "a thing across the room", plays: numbered("world-pick", ["1", "2", "3"], WORLD_LEVEL.pick) },
      { name: "Use it", note: "a thing within reach", plays: Object.entries(THINGS).map(([k, label]) => [label, [TOUCH[k].name].flat()[0], TOUCH[k].volume, TOUCH[k].rate]) },
    ],
  },
  {
    title: "Characters", note: "A click on them, then a different one at each line. \u201cNext line\u201d does what a talk does.",
    rows: Object.keys(VOICES).map((who) => ({ name: C.characters[who]?.name ?? who, note: C.characters[who] ? `${C.characters[who].room} room` : "when petted", who, plays: voiceFiles(who).map((file, i) => [SAYS[who][i], file, VOICE_LEVEL]) })),
  },
];

function button(label: string, press: () => void, gold = false): HTMLButtonElement {
  const b = document.createElement("button");
  b.className = "px-btn" + (gold ? " gold" : "");
  b.textContent = label;
  b.addEventListener("click", press);
  return b;
}
function node<K extends keyof HTMLElementTagNameMap>(tag: K, text: string, ...kids: Node[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.append(...(text ? [text] : []), ...kids);
  return el;
}

export function open(): void {
  const page = node("div", "");
  page.append(node("h1", "Sounds"), node("p", "Press one to hear it, as loud as the site plays it."));
  for (const g of GROUPS) {
    page.append(node("h2", g.title), node("p", g.note));
    for (const r of g.rows) {
      const plays = node("div", "", ...r.plays.map(([label, file, volume, rate]) => button(label, () => play(file, { volume, rate, solo: "board" }))));
      if (r.who) {
        const who = r.who, lines = C.characters[who]?.lines ?? [""];
        let at = 0;
        plays.prepend(button(C.characters[who] ? "Next line" : "Pet", () => speak(who, lines[at++ % lines.length]), true));
      }
      page.append(node("section", "", node("b", r.name, node("small", r.note)), plays));
    }
  }
  const board = node("div", "", page);
  board.id = "soundBoard";
  board.dataset.sfx = "none";
  document.body.append(board);
  preload(GROUPS.flatMap((g) => g.rows.flatMap((r) => r.plays.map(([, file]) => file))));
}
