/* The projects window lays its rows out for content of a known size: a short name, a short
   "needs" label beside it, one line under it and a 640x400 screenshot. These are the limits
   that layout depends on, and the links a visitor follows from it. */
import { describe, expect, it } from "vitest";
import { CONTENT as C, PROJECT_LINKS } from "./content";

// (the project has no Node types: the little of node:fs used here, typed by hand)
type Bytes = { length: number; toString(enc: "ascii", a: number, b: number): string; readUInt16LE(o: number): number; readUIntLE(o: number, n: number): number; readUInt32LE(o: number): number };
const fs = (await import(/* @vite-ignore */ String("node:fs"))) as { existsSync(p: URL): boolean; readFileSync(p: URL): Bytes };
const PUBLIC = new URL("../public/", import.meta.url);

const P = C.projects;
const words = (s: string): number => s.trim().split(/\s+/).length;
/** The file under public/ that an asset address points at. */
const file = (addr: string): URL => new URL(addr.split("?")[0], PUBLIC);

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
  it("lists the three projects in order, under its title, with no lead line", () => {
    expect(P.title).toBe("What I've built");
    expect(P.lead).toBeUndefined();
    expect(P.items.map((it) => it.id)).toEqual(["rumple", "lampblack", "lyriks"]);
  });

  it("keeps every slot inside the size its row is laid out for", () => {
    for (const it of P.items) {
      expect(it.id, it.id).toMatch(/^[a-z]+$/);
      expect(it.h.length, it.h).toBeLessThanOrEqual(14);
      expect(words(it.h), it.h).toBeLessThanOrEqual(3);
      expect(it.needs.length, it.needs).toBeLessThanOrEqual(16);
      expect(words(it.needs), it.needs).toBeLessThanOrEqual(3);
      expect(words(it.p), it.p).toBeLessThanOrEqual(16);
      expect(it.p.length, it.p).toBeLessThanOrEqual(100);
      expect(words(it.shotAlt), it.shotAlt).toBeLessThanOrEqual(15);
      if (it.cta) expect(words(it.cta), it.cta).toBeLessThanOrEqual(2);
      expect(it.accent, it.id).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it("shows the play glyph only on a button that plays", () => {
    for (const it of P.items) expect(it.icon ?? "play", it.id).toBe(/^play\b/i.test(it.cta ?? "Play") ? "play" : "ext");
  });

  it("keeps every address on https and opens a row only at a live address", () => {
    for (const [key, links] of Object.entries(PROJECT_LINKS))
      for (const addr of Object.values(links)) expect(addr, key).toMatch(/^https:\/\/[^\s"]+$/);
    for (const it of P.items) {
      // a planned address is not live yet: its row shows "In progress", never a button to a dead page
      const links = (PROJECT_LINKS as Record<string, { play?: string } | undefined>)[it.id];
      expect(links, it.id).toBeDefined();
      expect(it.link, it.id).toBe(links?.play);
      if (it.source) expect(it.source, it.id).toMatch(/^https:\/\/github\.com\/[^\s"]+$/);
    }
    expect(P.items.some((it) => it.link), "at least one row opens").toBe(true);
    expect(P.site.link).toMatch(/^https:\/\/github\.com\/[^\s"]+$/);
    expect(P.site.text).toBe("This site is the fourth project.");
  });

  it("has a 640x400 screenshot of at most 45 KB for every project", () => {
    for (const it of P.items) {
      expect(fs.existsSync(file(it.shot)), it.shot).toBe(true);
      const b = fs.readFileSync(file(it.shot));
      expect(webpSize(b), it.shot).toEqual([640, 400]);
      expect(b.length, it.shot).toBeLessThanOrEqual(45 * 1024);
    }
  });

  it("shows no em dash, middle dot or arrow in its text", () => {
    const text = [P.title, P.site.text, P.site.label, ...P.items.flatMap((it) => [it.h, it.p, it.needs, it.shotAlt, it.cta ?? ""])];
    for (const t of text) expect(t, t).not.toMatch(/[—·→↗]/);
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
    expect(C.characters.Gojo.openFocus).toBe("lampblack");
  });
});
