/* What a visitor must find in the projects window: the four projects under their right names, a real picture
   of each, one clear thing to do, links only to pages that are open to the public, and nothing "soon". */
import { describe, expect, it } from "vitest";
import { CONTENT as C } from "./content";
import { projectHTML, projectsHTML } from "./projects";

// (the project has no Node types: the little of node:fs used here, typed by hand)
type Bytes = { length: number; toString(enc: "ascii", a: number, b: number): string; readUInt16LE(o: number): number; readUIntLE(o: number, n: number): number; readUInt32LE(o: number): number };
const fs = (await import(/* @vite-ignore */ String("node:fs"))) as { readFileSync(p: URL): Bytes; readdirSync(p: URL): string[] };
const PUBLIC = new URL("../public/", import.meta.url);

const P = C.projects;
const item = (id: string) => P.items.find((it) => it.id === id)!;
const html = projectsHTML(P.items);
/** The file under public/ that an asset address points at. */
const file = (addr: string): URL => new URL(addr.split("?")[0], PUBLIC);
const hrefs = (html: string): string[] => [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
/** What a visitor reads: the text, without the tags. */
const text = (html: string): string => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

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
  it("shows Golph, POW WOW, Lyriks and this site, in that order", () => {
    expect(P.items.map((it) => it.h)).toEqual(["Golph", "POW WOW", "Lyriks", "ryanhuang.work"]);
  });

  it("leads each summary with what the project is really about", () => {
    expect(item("golph").p).toMatch(/^Golf where your phone is the club\./);
    expect(item("powwow").p).toMatch(/^Box by throwing real punches at your webcam\./);
    expect(item("lyriks").p).toMatch(/^Synced lyrics that float over your screen/);
    expect(item("site").p).toMatch(/^A pixel world you can walk around, in 2D or 3D\./);
  });

  it("does not call Lyriks open source: its code is private", () => {
    expect(text(projectHTML(item("lyriks")))).not.toMatch(/open.source|\bcode\b/i);
  });

  it("sends the visitor to each project's own page, and links the source only where it is public", () => {
    const links = Object.fromEntries(P.items.map((it) => [it.id, hrefs(projectHTML(it))]));
    expect(links).toEqual({
      golph: ["https://golph.ryanhuang.work"],
      powwow: ["https://powwow.ryanhuang.work"],
      lyriks: ["https://lyriks.ryanhuang.work"],
      site: ["https://github.com/MoltoRubato/MyWebsite"],
    });
  });

  it("gives each project one main action, and none that is switched off or still to come", () => {
    for (const it of P.items) {
      const html = projectHTML(it);
      expect(html.match(/class="pj-go /g), it.id).toHaveLength(1);
      expect(text(html.match(/<button[^>]*class="pj-go .*?<\/button>/)![0]), it.id).toContain(it.cta);
      expect(html, it.id).not.toMatch(/disabled/);
      expect(text(html), it.id).not.toMatch(/\bsoon\b/i);
    }
  });

  it("sends the visitor of this site back into it, not to a second copy", () => {
    expect(item("site").link).toBeUndefined();
    expect(projectHTML(item("site"))).toContain("data-explore");
  });

  it("tells a screen reader what each link opens", () => {
    for (const it of P.items)
      for (const [, body] of projectHTML(it).matchAll(/<a [^>]*>(.*?)<\/a>/g)) {
        expect(text(body), it.id).toContain(it.h);
        expect(text(body), it.id).toContain("opens in a new tab");
      }
  });

  it("has a described, sharp picture of each project, all of the screen's shape and light enough to load at once", () => {
    for (const it of P.items) {
      const b = fs.readFileSync(file(it.shot));
      const [w, h] = webpSize(b);
      expect(w, it.shot).toBeGreaterThanOrEqual(1280);
      expect(w / h, it.shot).toBe(1.6);
      expect(b.length, it.shot).toBeLessThanOrEqual(160 * 1024);
      expect(it.shotAlt.length, it.id).toBeGreaterThan(10);
      expect(html, it.id).toContain(`alt="${it.shotAlt}"`);
    }
  });

  it("loads no clip with the window: a clip is fetched when its project is shown", () => {
    expect(html).not.toMatch(/<video|src="[^"]+\.webm/);
    for (const it of P.items) expect(fs.readFileSync(file(it.clip)).length, it.clip).toBeLessThanOrEqual(3 * 1024 * 1024);
  });

  it("keeps no picture or clip of a project that is not in the window", () => {
    const used = P.items.flatMap((it) => [it.shot, it.clip, it.cart]).map((a) => a.split("?")[0].split("/").pop());
    expect(fs.readdirSync(new URL("assets/projects/", PUBLIC)).sort()).toEqual(used.sort());
  });
});

describe("the words of the whole site", () => {
  it("never use the boxing game's old name", () => {
    expect(JSON.stringify(C)).not.toMatch(/huss/i);
  });

  it("show no em dash, middle dot or arrow for a project", () => {
    for (const it of P.items) expect(text(projectHTML(it)) + it.kind + it.shotAlt, it.id).not.toMatch(/[—·→↗]/);
  });

  it("say nothing of Chinese script conversion", () => {
    expect(JSON.stringify(C)).not.toMatch(/traditional|simplified/i);
  });
});

describe("characters who point at the projects", () => {
  const all = Object.values(C.characters);

  it("no longer say the projects are still to come", () => {
    for (const ch of all)
      for (const line of [...ch.lines, ch.openLabel ?? ""]) expect(line.toLowerCase(), ch.name).not.toMatch(/in the works|coming soon|in the lab/);
  });

  it("call a project that is in the window, and Gojo in the gym calls the boxing game", () => {
    const ids = P.items.map((it) => it.id);
    for (const ch of all) if (ch.openFocus) {
      expect(ch.opens, ch.name).toBe("projects");
      expect(ids, ch.name).toContain(ch.openFocus);
    }
    expect(C.characters.Gojo.openFocus).toBe("powwow");
  });
});
