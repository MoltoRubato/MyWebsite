/* ============================================================
   SOUND BOARD — one page to hear the sounds of the windows, the
   presses and the characters, each at the level the site plays
   it. Open the site with ?sounds in the address.
   ============================================================ */
import "../css/sound-board.css";
import { CONTENT as C } from "./content";
import { UI_LEVEL } from "./fx";
import { play, preload } from "./sfx";
import { lineUnits, unitTimes } from "./typing";
import { hush, PEOPLE, PET_LEVEL, PETS, setVoiceStyle, speak, talk, voiceFiles, voiceStyle, type StyleName } from "./voices";
import { TOUCH, WORLD_LEVEL } from "./world-sfx";

interface Row {
  name: string;
  note: string;
  /** Label, file, volume and rate. */
  plays: [label: string, file: string, volume: number, rate?: number][];
}
const numbered = (file: string, labels: string[], volume: number): Row["plays"] => labels.map((l, i) => [l, `${file}-${i + 1}`, volume]);
/** What each take of a pet says, in order. */
const SAYS: Record<string, string[]> = {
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
    title: "Pets", note: "The site takes one of each row by chance.",
    rows: Object.keys(PETS).map((who) => ({ name: who, note: "when petted", plays: voiceFiles(who).map((file, i) => [SAYS[who][i], file, PET_LEVEL]) })),
  },
];

function button(label: string, press: () => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.className = "px-btn";
  b.textContent = label;
  b.addEventListener("click", press);
  return b;
}
function node<K extends keyof HTMLElementTagNameMap>(tag: K, text: string, ...kids: Node[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.append(...(text ? [text] : []), ...kids);
  return el;
}

/* ---------------- the two voice styles ---------------- */
const STYLE_NAMES: Record<StyleName, string> = { a: "A: babble", b: "B: blips" };
/** Goes up with every press, so a talk that is over knows it is. */
let turn = 0;
const wait = (s: number): Promise<void> => new Promise((done) => setTimeout(done, s * 1000));
/** Their lines, typed and spoken as the dialogue does it. */
async function perform(who: string, style: StyleName, out: HTMLElement): Promise<void> {
  const mine = ++turn, lead = 0.05;
  hush();
  for (const line of C.characters[who].lines) {
    const units = lineUnits(line), times = unitTimes(units, lead), start = performance.now();
    talk(who, line, lead, style);
    for (let shown = 0; shown < units.length; await new Promise(requestAnimationFrame)) {
      if (mine !== turn) return;
      while (shown < units.length && performance.now() - start >= times[shown] * 1000) shown++;
      out.textContent = units.slice(0, shown).join("");
    }
    await wait(0.8);
    if (mine !== turn) return;
  }
}
/** One person: a row for each style, over the line they say. */
function personRow(who: string): HTMLElement {
  const { name, room } = C.characters[who], out = node("p", "");
  const styles = (["a", "b"] as const).map((style) =>
    node("div", "", node("i", STYLE_NAMES[style]),
      button("Greet", () => {
        turn++;
        speak(who, "", style);
      }),
      button("Talk", () => void perform(who, style, out))));
  return node("section", "", node("b", name, node("small", `${room} room`)), node("div", "", ...styles, out));
}
/** Sets the style of the whole site, here and in the address, and leads out into the world with it. */
function styleSwitch(): HTMLElement {
  const world = node("a", "Walk the world with it");
  world.className = "px-btn gold";
  const choices = (["a", "b"] as const).map((style) => [style, button(STYLE_NAMES[style], () => choose(style))] as const);
  const show = (): void => {
    choices.forEach(([style, b]) => {
      b.classList.toggle("on", style === voiceStyle());
      b.setAttribute("aria-pressed", String(style === voiceStyle()));
    });
    world.href = `?voice=${voiceStyle()}`;
  };
  const choose = (style: StyleName): void => {
    turn++;
    hush();
    setVoiceStyle(style);
    const to = new URL(location.href);
    to.searchParams.set("voice", style);
    history.replaceState(history.state, "", to);
    show();
  };
  show();
  return node("section", "", node("b", "Voices on the site"), node("div", "", ...choices.map(([, b]) => b), world));
}

export function open(): void {
  const page = node("div", "");
  page.append(node("h1", "Sounds"), node("p", "Press one to hear it, as loud as the site plays it."));
  page.append(styleSwitch(), node("h2", "People"), node("p", "Greet is a click on them. Talk is what they say, with the letters."), ...Object.keys(PEOPLE).map(personRow));
  for (const g of GROUPS) {
    page.append(node("h2", g.title), node("p", g.note));
    for (const r of g.rows) {
      const plays = node("div", "", ...r.plays.map(([label, file, volume, rate]) => button(label, () => play(file, { volume, rate, solo: "board" }))));
      page.append(node("section", "", node("b", r.name, node("small", r.note)), plays));
    }
  }
  const board = node("div", "", page);
  board.id = "soundBoard";
  board.dataset.sfx = "none";
  document.body.append(board);
  preload([...GROUPS.flatMap((g) => g.rows.flatMap((r) => r.plays.map(([, file]) => file))), ...Object.keys(PEOPLE).flatMap((who) => (["a", "b"] as const).flatMap((style) => voiceFiles(who, style)))]);
}
