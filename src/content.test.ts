/* The projects window shows four cards of one shape: a 640x400 picture, a short name, one line, what it
   needs and two buttons in one place. These are the limits that layout depends on, the links a visitor
   follows from it, and the rule that the site never links to a page that is not live. */
import { describe, expect, it } from "vitest";
import { CONTENT as C, PROJECT_LINKS } from "./content";
import { projectCardHTML } from "./project-card";

// (the project has no Node types: the little of node:fs used here, typed by hand)
type Bytes = { length: number; toString(enc: "ascii", a: number, b: number): string; readUInt16LE(o: number): number; readUIntLE(o: number, n: number): number; readUInt32LE(o: number): number };
const fs = (await import(/* @vite-ignore */ String("node:fs"))) as { existsSync(p: URL): boolean; readFileSync(p: URL): Bytes; readdirSync(p: URL): string[] };
const PUBLIC = new URL("../public/", import.meta.url);

const P = C.projects;
const LINKS: Record<string, { play?: string; planned?: string; source?: string }> = PROJECT_LINKS;
const words = (s: string): number => s.trim().split(/\s+/).length;
/** The file under public/ that an asset address points at. */
const file = (addr: string): URL => new URL(addr.split("?")[0], PUBLIC);
const card = (id: string): string => projectCardHTML(P.items.find((it) => it.id === id)!, 0);
/** The classes of a card's parts, in the order they appear. */
const parts = (html: string): string[] => [...html.matchAll(/class="(pj-[a-z]+)/g)].map((m) => m[1]);
/** The two buttons of a card, as their tag and classes. */
const buttons = (html: string): string[] => [...html.matchAll(/<(a|span) class="(pj-(?:go|src)[^"]*)"/g)].map((m) => `${m[1]}.${m[2]}`);

/** Width and height of a WebP file, from its header. */
function webpSize(b: Bytes): [number, number] {
  expect(b.toString("ascii", 0, 4) + b.toString("ascii", 8, 12)).toBe("RIFFWEBP");
  const kind = b.toString("ascii", 12, 16);
  if (kind === "VP8X") return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
  if (kind === "VP8 ") return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
  const v = b.readUInt32LE(21);
  return [1 + (v & 0x3fff), 1 + ((v >> 14) & 0x3fff)];
}

describe("projects window", () => {
  it("lists the two games, Lyriks and this site, in that order, under its title", () => {
    expect(P.title).toBe("What I've built");
    expect(P.items.map((it) => it.id)).toEqual(["golph", "huss", "lyriks", "site"]);
    expect(Object.keys(PROJECT_LINKS)).toEqual(["golph", "huss", "lyriks", "site"]);
  });

  it("keeps every slot inside the size its card is laid out for", () => {
    for (const it of P.items) {
      expect(it.id, it.id).toMatch(/^[a-z]+$/);
      expect(it.h.length, it.h).toBeLessThanOrEqual(14);
      expect(it.needs.length, it.needs).toBeLessThanOrEqual(24);
      expect(words(it.p), it.p).toBeLessThanOrEqual(16);
      expect(it.p.length, it.p).toBeLessThanOrEqual(100);
      expect(words(it.shotAlt), it.shotAlt).toBeLessThanOrEqual(15);
      if (it.cta) expect(words(it.cta), it.cta).toBeLessThanOrEqual(2);
      expect(it.accent, it.id).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it("builds every card from the same parts in the same order, with two buttons", () => {
    const shape = ["pj-card", "pj-pic", "pj-shot", "pj-title", "pj-desc", "pj-needs", "pj-acts", "pj-go", "pj-src"];
    for (const it of P.items) {
      const html = card(it.id);
      expect(parts(html), it.id).toEqual(shape);
      expect(buttons(html), it.id).toHaveLength(2);
    }
  });

  it("links only to live addresses, and switches a button off where there is none", () => {
    for (const [key, links] of Object.entries(LINKS))
      for (const addr of Object.values(links)) expect(addr, key).toMatch(/^https:\/\/[^\s"]+$/);
    for (const it of P.items) {
      const links = LINKS[it.id];
      expect(it.link, it.id).toBe(links.play);
      expect(it.source, it.id).toBe(links.source);
      const html = card(it.id);
      // every href on the card is a live address of this project, and a planned one never shows
      const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
      expect(hrefs, it.id).toEqual([links.play, links.source].filter(Boolean));
      if (links.planned) expect(html, it.id).not.toContain(links.planned);
      const [main, src] = buttons(html);
      expect(main, it.id).toBe(it.here ? "span.pj-go px-btn on" : links.play ? "a.pj-go px-btn gold" : "span.pj-go px-btn is-off");
      expect(src, it.id).toBe(links.source ? "a.pj-src px-btn" : "span.pj-src px-btn is-off");
    }
  });

  it("gives each game its own address on ryanhuang.work, and says Soon until it is live", () => {
    for (const id of ["golph", "huss"] as const) {
      const links = PROJECT_LINKS[id];
      expect(links.play ?? links.planned, id).toBe(`https://${id}.ryanhuang.work`);
      expect(card(id).includes(">Soon<"), id).toBe(!links.play);
    }
  });

  it("shows this site as the fourth card: You're here, and its source", () => {
    expect(card("site")).toContain("You're here");
    expect(card("site")).toContain(`href="${PROJECT_LINKS.site.source}"`);
  });

  it("shows the play glyph only on a button that plays", () => {
    for (const it of P.items) if (!it.here) expect(it.icon ?? "play", it.id).toBe(/^play\b/i.test(it.cta ?? "Play") ? "play" : "ext");
  });

  it("has a 640x400 picture of at most 45 KB for every project, at assets/projects/<id>.webp", () => {
    for (const it of P.items) {
      expect(file(it.shot).pathname, it.id).toMatch(new RegExp(`/assets/projects/${it.id}\\.webp$`));
      expect(fs.existsSync(file(it.shot)), it.shot).toBe(true);
      const b = fs.readFileSync(file(it.shot));
      expect(webpSize(b), it.shot).toEqual([640, 400]);
      expect(b.length, it.shot).toBeLessThanOrEqual(45 * 1024);
    }
  });

  it("shows no em dash, middle dot or arrow in its text", () => {
    const text = [P.title, ...P.items.flatMap((it) => [it.h, it.p, it.needs, it.shotAlt, it.cta ?? ""])];
    for (const t of text) expect(t, t).not.toMatch(/[—·→↗]/);
  });

  it("keeps no picture of a project that is not in the window", () => {
    const listed = P.items.map((it) => `${it.id}.webp`).sort();
    expect(fs.readdirSync(new URL("assets/projects/", PUBLIC)).sort()).toEqual(listed);
  });

  it("says nothing of Chinese script conversion", () => {
    expect(JSON.stringify(C) + JSON.stringify(PROJECT_LINKS)).not.toMatch(/traditional|simplified/i);
  });
});

describe("characters who point at the projects", () => {
  const all = Object.values(C.characters);

  it("no longer say the projects are still to come", () => {
    for (const ch of all)
      for (const line of [...ch.lines, ch.openLabel ?? ""]) expect(line.toLowerCase(), ch.name).not.toMatch(/in the works|coming soon|in the lab/);
  });

  it("call a project that is in the window", () => {
    const ids = P.items.map((it) => it.id);
    for (const ch of all) if (ch.openFocus) {
      expect(ch.opens, ch.name).toBe("projects");
      expect(ids, ch.name).toContain(ch.openFocus);
    }
    expect(C.characters.Gojo.openFocus).toBe("huss");
  });
});
