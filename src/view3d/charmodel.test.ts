import { describe, it, expect } from "vitest";
import {
  CORNER_BYTES,
  FORMAT,
  TRIANGLE_BYTES,
  VIEW_N,
  VIEW_R,
  VIS_CELLS,
  buildModel,
  buildSprite,
  decodeBase64,
  decodeMesh,
  linearHex,
  parsePalette,
  viewRows,
  visibility,
  type BakedChar,
  type BakedSprite,
  type CharModel,
  type PartBuffers,
} from "./charmodel";

const CAST = ["Player", "Bob", "Dino", "Girl", "Gojo", "Drod", "Alex", "DJ"];
// the files the game fetches at run time, read here as text straight from disk
const baked = import.meta.glob<string>("../../public/assets/chars3d/*.json", { eager: true, query: "?raw", import: "default" });
const text = (name: string): string => baked[`../../public/assets/chars3d/${name}.json`];
const load = (name: string): BakedChar => JSON.parse(text(name)) as BakedChar;
/** The height the room camera looks down on a figure from (charpixel VIEW_ELEVATION: 45 degrees less the room tilt). */
const ELEVATION = Math.PI / 4 - 0.36;

/** One mesh block, written the way the bake script writes it. */
function block(corners: { p: [number, number, number]; n: [number, number, number] }[], triangles: number[][], unit = 256): Uint8Array {
  const nv = corners.length;
  const bytes = new Uint8Array(nv * CORNER_BYTES + triangles.length * TRIANGLE_BYTES);
  const view = new DataView(bytes.buffer);
  corners.forEach((c, i) => {
    for (let k = 0; k < 3; k++) {
      view.setInt16(i * 6 + k * 2, Math.round(c.p[k] * unit), true);
      view.setInt8(nv * 6 + i * 3 + k, Math.round(c.n[k] * 127));
    }
  });
  triangles.forEach((t, i) => t.forEach((v, k) => view.setUint16(nv * 9 + i * 6 + k * 2, v, true)));
  return bytes;
}

/** Triangles whose winding disagrees with the normals stored at their corners. */
function windingErrors(b: PartBuffers): number {
  let bad = 0;
  for (let t = 0; t < b.index.length; t += 3) {
    const [i, j, k] = [b.index[t] * 3, b.index[t + 1] * 3, b.index[t + 2] * 3];
    const ax = b.position[j] - b.position[i], ay = b.position[j + 1] - b.position[i + 1], az = b.position[j + 2] - b.position[i + 2];
    const bx = b.position[k] - b.position[i], by = b.position[k + 1] - b.position[i + 1], bz = b.position[k + 2] - b.position[i + 2];
    const n = [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
    let dot = 0;
    for (const v of [i, j, k]) dot += n[0] * b.normal[v] + n[1] * b.normal[v + 1] + n[2] * b.normal[v + 2];
    if (dot <= 0) bad++;
  }
  return bad;
}

const toB64 = (bytes: number[]): string => btoa(String.fromCharCode(...bytes));

/** A sprite of four 16 x 32 views, every pixel (paint, outline) as given by `at`. */
function sprite(at: (view: number, row: number, col: number) => [number, number], extra: Partial<BakedSprite> = {}): BakedSprite {
  const px: number[] = [];
  for (let v = 0; v < 4; v++) for (let r = 0; r < 32; r++) for (let c = 0; c < 16; c++) px.push(...at(v, r, c));
  return { w: 16, h: 32, views: "FRBL", palette: ["000000", "ff0000", "3a3a50", "46465e"], px: toB64(px), foot: [32, 32, 32, 32], blink: [], ink: ["3a3a50", "46465e"], ...extra };
}

/** A model of one square facing the camera's view (+z), `size` voxels across, standing on the ground. */
function square(size: number, z = 0): CharModel {
  const s = size / 2;
  const rest = new Float32Array([-s, 0, z, s, 0, z, s, size, z, -s, size, z]);
  const part = { name: "torso", pivot: [0, 0, 0] as [number, number, number], rest, position: rest, normal: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), index: new Uint16Array([0, 1, 2, 0, 2, 3]) };
  return { name: "square", parts: [part], sprite: buildSprite(sprite(() => [1, 2])), triangles: 2 };
}

describe("charmodel: mesh blocks", () => {
  const tri = (): Uint8Array =>
    block(
      [
        { p: [1, 2, 3], n: [0, 0, 1] },
        { p: [2, 2, 3], n: [0, 0, 1] },
        { p: [1, 3, 3], n: [0, 0, 1] },
      ],
      [[0, 1, 2]],
    );

  it("reads a palette as display-space rgb, and colours for the shaders as linear rgb", () => {
    const palette = parsePalette(["ffffff", "804020"]);
    expect(palette[0]).toEqual([1, 1, 1]);
    expect(palette[1][0]).toBeCloseTo(128 / 255);
    expect(palette[1][2]).toBeCloseTo(32 / 255);
    expect(linearHex("ffffff")).toEqual([1, 1, 1]);
    expect(linearHex("808080")[0]).toBeCloseTo(0.2158, 3); // 128/255 in display space
    expect(linearHex("nonsense")).toEqual([0, 0, 0]);
  });

  it("unpacks corners and normals relative to the pivot", () => {
    const b = decodeMesh(tri(), 3, 1, 256, [1, 2, 0]);
    expect(Array.from(b.position)).toEqual([0, 0, 3, 1, 0, 3, 0, 1, 3]);
    expect(Array.from(b.normal)).toEqual([0, 0, 1, 0, 0, 1, 0, 0, 1]);
    expect(Array.from(b.index)).toEqual([0, 1, 2]);
    expect(windingErrors(b)).toBe(0);
  });

  it("keeps positions to a fraction of a voxel", () => {
    const bytes = block([{ p: [7.25, -0.5, 12.125], n: [0.6, 0, 0.8] }], []);
    const b = decodeMesh(bytes, 1, 0, 256, [0, 0, 0]);
    expect(Array.from(b.position)).toEqual([7.25, -0.5, 12.125]);
    expect(Math.hypot(b.normal[0], b.normal[1], b.normal[2])).toBeCloseTo(1, 6); // stored in 127ths, handed out at unit length
    expect(b.normal[0]).toBeCloseTo(0.6, 2);
  });

  it("survives a damaged block", () => {
    const whole = tri();
    // cut short: the triangle is gone, the corners stay
    expect(decodeMesh(whole.slice(0, whole.length - 2), 3, 1, 256, [0, 0, 0]).index.length).toBe(0);
    // counts larger than the data
    expect(decodeMesh(whole.slice(0, 20), 3, 1, 256, [0, 0, 0]).position.length).toBe(6);
    // a triangle that points past the corners is dropped
    const wild = block([{ p: [0, 0, 0], n: [0, 1, 0] }], [[0, 0, 9]]);
    expect(decodeMesh(wild, 1, 1, 256, [0, 0, 0]).index.length).toBe(0);
  });
});

describe("charmodel: the sprite's views", () => {
  it("decodes paint, outline ink and the flags for the sprite's own outline and its empty pixels", () => {
    // view 1, row 5: column 3 empty (outline +128), column 4 the outline round the silhouette (paint +128), the rest inside
    const s = buildSprite(sprite((v, r, c) => (v === 1 && r === 5 && c === 3 ? [1, 2 | 0x80] : v === 1 && r === 5 && c === 4 ? [1 | 0x80, 3] : [1, 2])));
    const at = (v: number, r: number, c: number): number => v * 512 + r * 16 + c;
    expect(s.filled[at(1, 5, 3)]).toBe(0);
    expect(s.filled[at(1, 5, 4)]).toBe(1);
    expect(s.filled[at(1, 5, 5)]).toBe(2);
    const near = (got: Float32Array, want: number[]): void => want.forEach((w, i) => expect(got[i]).toBeCloseTo(w, 6));
    near(s.paint.slice(at(1, 5, 4) * 3), [1, 0, 0]); // the flag is not part of the colour
    near(s.outline.slice(at(1, 5, 3) * 3), linearHex("3a3a50"));
    near(s.outline.slice(at(1, 5, 4) * 3), linearHex("46465e"));
    expect(s.line).toEqual(linearHex("46465e"));
  });

  it("knows the lines the art draws inside the figure, and shuts the eyes only where told", () => {
    const s = buildSprite(sprite((_v, r, c) => (r === 10 && c === 8 ? [2, 2] : [1, 2]), { blink: [[10 * 16 + 6, 0]] }));
    expect(s.inked[10 * 16 + 8]).toBe(1); // paint in the outline ink: a line drawn inside
    expect(s.inked[10 * 16 + 7]).toBe(0);
    expect(Array.from(s.shut.slice((10 * 16 + 6) * 3, (10 * 16 + 6) * 3 + 3))).toEqual([0, 0, 0]);
    expect(Array.from(s.paint.slice((10 * 16 + 6) * 3, (10 * 16 + 6) * 3 + 3))).toEqual([1, 0, 0]);
    expect(Array.from(s.shut.slice((10 * 16 + 5) * 3, (10 * 16 + 5) * 3 + 3))).toEqual([1, 0, 0]);
  });

  it("survives short pixel data and out-of-range numbers", () => {
    const s = buildSprite({ ...sprite(() => [9, 9]), px: toB64([1, 2]), blink: [[99999, 1], [-4, 1]], foot: [] as unknown as number[] });
    expect(s.paint.length).toBe(4 * 16 * 32 * 3);
    expect(Array.from(s.paint.slice(0, 3))).toEqual([1, 0, 0]);
    expect(Array.from(s.paint.slice(3, 6))).toEqual([0, 0, 0]); // missing: the first colour
    expect(s.filled[1]).toBe(2); // and kept (a damaged file must not carve the figure away)
    expect(s.foot).toEqual([32, 32, 32, 32]);
  });
});

describe("charmodel: laying the views on the figure", () => {
  it("stands the lowest point a view shows on that view's foot row", () => {
    // a point's row is offset - h, h = y cos e - (n.p) sin e: the lowest h lands on the foot row (32)
    const s = Math.sin(ELEVATION);
    const rows = viewRows(square(8), ELEVATION);
    expect(rows[0]).toBeCloseTo(32, 5); // the bottom edge, seen from the front, is the lowest
    expect(rows[2]).toBeCloseTo(32, 5);
    expect(rows[1]).toBeCloseTo(32 - 4 * s, 5); // edge on from the side, the near corner is lower
    expect(rows[3]).toBeCloseTo(32 - 4 * s, 5);
    // a square standing further forward is lower on the front view's screen, higher on the back view's
    const fwd = viewRows(square(8, 3), ELEVATION);
    expect(fwd[0]).toBeCloseTo(32 - 3 * s, 5);
    expect(fwd[2]).toBeCloseTo(32 + 3 * s, 5);
  });

  it("maps what each view sees, nearest surface first", () => {
    const m = square(8);
    const vis = visibility(m, ELEVATION);
    const W = 16 * VIS_CELLS;
    const at = (row: number, col: number, v: number): number => vis[(row * VIS_CELLS * W + col * VIS_CELLS) * 4 + v];
    // the front view sees the square (centred, 8 wide, 8 cos(e) high above the foot row)
    expect(at(30, 8, 0)).toBeGreaterThan(-Infinity);
    expect(at(30, 1, 0)).toBe(-Infinity); // beside it, nothing
    expect(at(10, 8, 0)).toBe(-Infinity); // above it, nothing
    // nearness is the height toward the camera: higher up the square is nearer the camera looking down
    expect(at(26, 8, 0)).toBeGreaterThan(at(30, 8, 0));
    // edge on (the side views) a flat square covers nothing
    expect(Array.from({ length: 32 }, (_, r) => at(r, 8, 1)).every((d) => d === -Infinity)).toBe(true);
    // the axes: a view's across and in are square to each other and level
    for (let v = 0; v < 4; v++) {
      expect(VIEW_N[v][0] * VIEW_R[v][0] + VIEW_N[v][2] * VIEW_R[v][2]).toBeCloseTo(0, 9);
      expect(VIEW_N[v][1]).toBeCloseTo(0, 9);
    }
  });
});

describe("charmodel: the baked cast", () => {
  for (const name of CAST) {
    it(`${name} is a complete, smooth figure within budget`, () => {
      const data = load(name);
      expect(data.name).toBe(name);
      expect(data.v).toBe(FORMAT);
      const m = buildModel(data);
      expect(m.parts.map((p) => p.name).sort()).toEqual(["arm0", "arm1", "head", "leg0", "leg1", "torso"]);
      let lowest = Infinity, highest = -Infinity, widest = 0;
      for (const p of m.parts) {
        expect(p.index.length % 3).toBe(0);
        expect(p.index.length).toBeGreaterThan(100);
        expect(Math.max(...p.index)).toBeLessThan(p.position.length / 3);
        // the surface faces outward: only a few slivers in the creases (under a cap's lip, the collar) disagree with their normals
        expect(windingErrors(p) / (p.index.length / 3)).toBeLessThan(0.03);
        for (let i = 0; i < p.rest.length; i += 3) {
          // the rest pose is the corner plus the pivot
          expect(p.rest[i + 1]).toBeCloseTo(p.position[i + 1] + p.pivot[1], 5);
          widest = Math.max(widest, Math.abs(p.rest[i]), Math.abs(p.rest[i + 2]));
          lowest = Math.min(lowest, p.rest[i + 1]);
          highest = Math.max(highest, p.rest[i + 1]);
          expect(Math.hypot(p.normal[i], p.normal[i + 1], p.normal[i + 2])).toBeCloseTo(1, 4);
        }
      }
      // about the 16 x 32 x 16 block the sprite frame spans, centred on the feet (a hat's brim may reach a little past it)
      expect(widest).toBeLessThanOrEqual(name === "DJ" || name === "Dino" ? 11 : 9);
      expect(highest).toBeLessThanOrEqual(32.5);
      expect(highest).toBeGreaterThan(18);
      expect(lowest).toBeCloseTo(0, 1); // the soles are on the ground
      // the picture comes from the sprite, so the mesh only has to hold the shape: light enough for a phone
      expect(m.triangles).toBeGreaterThan(1500);
      expect(m.triangles).toBeLessThanOrEqual(4000);
      // each block is exactly as long as its counts say
      for (const p of data.parts) {
        expect(decodeBase64(p.data).length).toBe(p.nv * CORNER_BYTES + p.nt * TRIANGLE_BYTES);
        expect(p.nv).toBeLessThanOrEqual(65535);
      }
    });

    it(`${name} wears its own sprite's four idle views, outlined in the sprite's inks`, () => {
      const data = load(name);
      const s = data.sprite;
      expect([s.w, s.h, s.views]).toEqual([16, 32, "FRBL"]);
      expect(s.ink).toEqual(["3a3a50", "46465e"]);
      expect(s.palette.length).toBeLessThanOrEqual(127);
      expect(s.palette).toContain("3a3a50");
      const bytes = decodeBase64(s.px);
      expect(bytes.length).toBe(4 * 16 * 32 * 2);
      for (const b of bytes) expect(b & 0x7f).toBeLessThan(s.palette.length);
      const v = buildSprite(s);
      for (let view = 0; view < 4; view++) {
        // the soles stand at the bottom of the frame, as the sheets draw them
        expect(v.foot[view]).toBeGreaterThanOrEqual(30);
        expect(v.foot[view]).toBeLessThanOrEqual(32);
        let inside = 0, edge = 0, inked = 0;
        const filled = (r: number, c: number): boolean => r >= 0 && r < 32 && c >= 0 && c < 16 && v.filled[view * 512 + r * 16 + c] > 0;
        for (let r = 0; r < 32; r++) {
          for (let c = 0; c < 16; c++) {
            const p = view * 512 + r * 16 + c;
            if (v.filled[p] === 2) inside++;
            if (!v.filled[p] || [[-1, 0], [1, 0], [0, -1], [0, 1]].every(([dr, dc]) => filled(r + dr, c + dc))) continue;
            // a pixel on the silhouette's edge: as LimeZu draws them, nearly always the outline ink
            edge++;
            if (v.filled[p] === 1) inked++;
          }
        }
        expect(inside).toBeGreaterThan(120);
        expect(inked / edge, `${name} view ${"FRBL"[view]}`).toBeGreaterThan(0.8);
      }
      // the eyes can blink (Drod's glasses show little of his)
      if (name !== "Drod") expect(s.blink.length).toBeGreaterThanOrEqual(2);
      for (const [p] of s.blink) expect(p >= 0 && p < 2048).toBe(true);
    });

    it(`${name} seen from the room camera covers its sprite's pixels`, () => {
      const m = buildModel(load(name));
      const vis = visibility(m, ELEVATION);
      const W = 16 * VIS_CELLS;
      for (let view = 0; view < 4; view++) {
        let both = 0, either = 0;
        for (let r = 0; r < 32; r++) {
          for (let c = 0; c < 16; c++) {
            // an art pixel is covered when the figure covers the middle of it
            const o = ((r * VIS_CELLS + VIS_CELLS / 2) * W + c * VIS_CELLS + VIS_CELLS / 2) * 4 + view;
            const covered = vis[o] > -Infinity, drawn = m.sprite.filled[view * 512 + r * 16 + c] > 0;
            if (covered && drawn) both++;
            if (covered || drawn) either++;
          }
        }
        // the shape is the sprite's, give or take a pixel round the edge (the pixel pass trims the rest)
        expect(both / either, `${name} view ${"FRBL"[view]}`).toBeGreaterThan(0.8);
      }
    });
  }

  it("keeps the eight files small (each is fetched when its figure first appears)", () => {
    let bytes = 0;
    for (const name of CAST) {
      expect(text(name).length, name).toBeLessThan(64 * 1024);
      bytes += text(name).length;
    }
    expect(bytes).toBeLessThan(450 * 1024);
  });
});
