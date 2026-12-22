import { describe, it, expect } from "vitest";
import { bleed, solidRing, type Bitmap } from "./pixels";

/** A see-through w*h bitmap with the given pixels drawn: [x, y, r, g, b, alpha]. */
function bitmap(w: number, h: number, drawn: number[][] = []): Bitmap {
  const bmp: Bitmap = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
  for (const [x, y, ...rgba] of drawn) bmp.data.set(rgba, (y * w + x) * 4);
  return bmp;
}
const at = (bmp: Bitmap, x: number, y: number): number[] => [...bmp.data.subarray((y * bmp.width + x) * 4, (y * bmp.width + x) * 4 + 4)];

describe("pixels: solidRing", () => {
  it("rings a drawn patch one pixel wide in its colour, up to the picture's edge", () => {
    const bmp = bitmap(4, 3, [[0, 0, 200, 40, 10, 255]]);
    solidRing(bmp);
    for (const [x, y] of [[1, 0], [0, 1], [1, 1]]) expect(at(bmp, x, y)).toEqual([200, 40, 10, 255]);
    for (const [x, y] of [[2, 0], [2, 1], [0, 2], [3, 2]]) expect(at(bmp, x, y)[3]).toBe(0);
  });

  it("changes only the area, taking colour from the drawing beside it", () => {
    const bmp = bitmap(5, 1, [[0, 0, 90, 90, 90, 255]]);
    solidRing(bmp, { x: 1, y: 0, w: 3, h: 1 });
    expect(at(bmp, 1, 0)).toEqual([90, 90, 90, 255]);
    expect(at(bmp, 2, 0)[3]).toBe(0);
    // a pixel half see-through counts as see-through: it is ringed too
    const soft = bitmap(3, 1, [[0, 0, 50, 60, 70, 255], [1, 0, 1, 2, 3, 127]]);
    solidRing(soft);
    expect(at(soft, 1, 0)).toEqual([50, 60, 70, 255]);
  });

  it("rings a patch anywhere down a tall picture", () => {
    const tall = bitmap(1, 200, [[0, 63, 9, 8, 7, 255], [0, 128, 1, 2, 3, 255]]);
    solidRing(tall);
    for (const y of [62, 64]) expect(at(tall, 0, y)).toEqual([9, 8, 7, 255]);
    for (const y of [127, 129]) expect(at(tall, 0, y)).toEqual([1, 2, 3, 255]);
    expect(at(tall, 0, 199)[3]).toBe(0);
  });
});

describe("pixels: bleed", () => {
  it("spreads drawn colours into see-through neighbours, a pixel per pass, and keeps them see-through", () => {
    const bmp = bitmap(6, 1, [[0, 0, 200, 0, 0, 255], [2, 0, 100, 0, 50, 255]]);
    bleed(bmp, 2);
    expect(at(bmp, 1, 0)).toEqual([150, 0, 25, 0]);
    expect(at(bmp, 3, 0)).toEqual([100, 0, 50, 0]);
    expect(at(bmp, 4, 0)).toEqual([100, 0, 50, 0]);
    expect(at(bmp, 5, 0)).toEqual([0, 0, 0, 0]);
  });

  it("gives a pixel the mean colour of its drawn neighbours, rounded as a byte array rounds", () => {
    // 1.5 -> 2, 2.5 -> 2 (a half goes to the even number), 0.5 -> 0
    const two = bitmap(3, 1, [[0, 0, 1, 2, 0, 255], [2, 0, 2, 3, 1, 255]]);
    bleed(two, 1);
    expect(at(two, 1, 0)).toEqual([2, 2, 0, 0]);
    // 31 / 3 -> 10, 32 / 3 -> 11
    const three = bitmap(3, 2, [[0, 0, 10, 10, 0, 255], [1, 0, 10, 11, 0, 255], [2, 0, 11, 11, 0, 255]]);
    bleed(three, 1);
    expect(at(three, 1, 1)).toEqual([10, 11, 0, 0]);
  });

  it("reaches every row of a tall picture", () => {
    const tall = bitmap(1, 200, [[0, 63, 9, 8, 7, 255], [0, 128, 1, 2, 3, 255]]);
    bleed(tall, 1);
    for (const y of [62, 64]) expect(at(tall, 0, y)).toEqual([9, 8, 7, 0]);
    for (const y of [127, 129]) expect(at(tall, 0, y)).toEqual([1, 2, 3, 0]);
    expect(at(tall, 0, 199)).toEqual([0, 0, 0, 0]);
  });
});
