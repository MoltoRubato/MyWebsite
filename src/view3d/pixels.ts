/* ============================================================
   VIEW3D / PIXELS — image analysis that turns the flat room art
   into pop-up pieces. Pure functions over RGBA buffers (no DOM,
   no three.js) so they can be unit-tested in node.

   The rooms ship as three layers: `base` (floor + walls, with the
   props baked in), `props` and `top` (the same furniture as loose
   sprites). To stand the furniture up in 3D we:
     1. label each loose sprite as a connected component,
     2. paint the floor back in underneath it (the baked copy),
     3. hand the sprite's pixels to the 3D builder as a cut-out.
   ============================================================ */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A plain RGBA bitmap (same layout as ImageData). */
export interface Bitmap {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface Component extends Rect {
  /** Pixel count. */
  area: number;
  /** Label id inside `labels` (1-based). */
  id: number;
}

export interface Labelled {
  /** width*height label ids, 0 = background. */
  labels: Int32Array;
  comps: Component[];
}

const ALPHA_MIN = 8;

/** TRUE where the bitmap has a visible pixel. */
export function alphaMask(bmp: Bitmap): Uint8Array {
  const n = bmp.width * bmp.height;
  const m = new Uint8Array(n);
  for (let i = 0; i < n; i++) m[i] = bmp.data[i * 4 + 3] > ALPHA_MIN ? 1 : 0;
  return m;
}

/** Clear every mask pixel that falls inside one of `rects`. */
export function eraseRects(mask: Uint8Array, width: number, rects: Rect[]): void {
  const height = mask.length / width;
  for (const r of rects) {
    const x0 = Math.max(0, r.x), x1 = Math.min(width, r.x + r.w);
    const y0 = Math.max(0, r.y), y1 = Math.min(height, r.y + r.h);
    for (let y = y0; y < y1; y++) mask.fill(0, y * width + x0, y * width + x1);
  }
}

/**
 * 8-connected component labelling with a `gap`-pixel tolerance, so a plant
 * and its pot, or a chair and the table it is tucked under, read as one piece.
 */
export function label(mask: Uint8Array, width: number, gap = 1): Labelled {
  const height = mask.length / width;
  const labels = new Int32Array(mask.length);
  const comps: Component[] = [];
  const stack: number[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || labels[start]) continue;
    const id = comps.length + 1;
    let x0 = width, y0 = height, x1 = 0, y1 = 0, area = 0;
    labels[start] = id;
    stack.push(start);
    while (stack.length) {
      const p = stack.pop()!;
      const px = p % width, py = (p - px) / width;
      area++;
      if (px < x0) x0 = px;
      if (px > x1) x1 = px;
      if (py < y0) y0 = py;
      if (py > y1) y1 = py;
      for (let dy = -gap; dy <= gap; dy++) {
        const ny = py + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -gap; dx <= gap; dx++) {
          const nx = px + dx;
          if (nx < 0 || nx >= width) continue;
          const q = ny * width + nx;
          if (mask[q] && !labels[q]) {
            labels[q] = id;
            stack.push(q);
          }
        }
      }
    }
    comps.push({ id, x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1, area });
  }
  return { labels, comps };
}

/** Fraction of `a` covered by `b` (0..1). */
export function overlap(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / (a.w * a.h);
}

export function union(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

export function contains(r: Rect, x: number, y: number): boolean {
  return x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
}

/**
 * Repaint `hole` pixels of `bmp` from the surrounding art. Floors are tiled
 * textures, so a pixel a whole number of tiles away is the right colour as
 * long as it lies on the same surface (the rug the hole is in, not the boards
 * beside it): of those candidates, the one whose surroundings best match the
 * hole's is copied. When no period-shifted donor exists the nearest painted
 * pixel on the same row is smeared in (right for wall faces, which are flat bands).
 *
 * `donorOk` marks pixels that may be copied from (painted, not a hole, and
 * not part of something else that is being lifted out). `zone` optionally
 * tags wall bands (non-zero) so floor and wall never donate to each other.
 * Zones listed in `upright` are bands that run down the picture (the cap of a
 * side wall): there the nearest donor is looked for along the column.
 *
 * Each `yield` is a place to stop for a frame (see room3d.ts buildRoomSteps).
 */
export function* inpaintSteps(bmp: Bitmap, hole: Uint8Array, donorOk: Uint8Array, period: number, zone?: Uint8Array, upright?: Set<number>): Generator<void, void, void> {
  const { width, height, data } = bmp;
  const n = width * height;
  const offsets: [number, number][] = [];
  for (let k = 1; k <= 4; k++) {
    const d = period * k;
    offsets.push([-d, 0], [d, 0], [0, -d], [0, d], [-d, -d], [d, -d], [-d, d], [d, d]);
  }
  /** Painted pixels a fill may copy or compare against: donors, then every hole pixel once it is filled. */
  const known = donorOk.slice();
  // Floor holes are filled from the rim inward, so a pixel deep under a big
  // table is matched against the pattern already laid around it.
  const order: number[] = [];
  const depth = new Int32Array(n).fill(-1);
  for (let p = 0; p < n; p++) {
    if (!hole[p] || (zone && zone[p])) continue;
    const x = p % width, y = (p - x) / width;
    if ((x > 0 && !hole[p - 1]) || (x < width - 1 && !hole[p + 1]) || (y > 0 && !hole[p - width]) || (y < height - 1 && !hole[p + width])) {
      depth[p] = 0;
      order.push(p);
    }
  }
  for (let i = 0; i < order.length; i++) {
    const p = order[i], x = p % width, y = (p - x) / width;
    for (const q of [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, y > 0 ? p - width : -1, y < height - 1 ? p + width : -1]) {
      if (q < 0 || !hole[q] || depth[q] >= 0 || (zone && zone[q])) continue;
      depth[q] = depth[p] + 1;
      order.push(q);
    }
  }
  const W = 2; // the neighbourhood compared is (2W+1)^2 px
  const cand: number[] = [];
  const fillFloor = (p: number): void => {
    const x = p % width, y = (p - x) / width;
    // Every painted floor pixel a whole number of tiles away is a candidate:
    // the floor is a tiled pattern, so most of them are the right colour. Which
    // one is right (a rug's checks or the boards around it) is decided by how
    // well the pixels around each candidate match the ones around this pixel.
    cand.length = 0;
    for (const [dx, dy] of offsets) {
      const sx = x + dx, sy = y + dy;
      if (sx < 0 || sy < 0 || sx >= width || sy >= height) continue;
      const q = sy * width + sx;
      if (known[q] && (!zone || zone[q] === 0)) cand.push(q);
    }
    if (!cand.length) return;
    let src = -1, best = Infinity;
    for (const q of cand) {
      const qx = q % width, qy = (q - qx) / width;
      let sum = 0, cnt = 0;
      for (let dy = -W; dy <= W; dy++) {
        const py = y + dy, sy = qy + dy;
        if (py < 0 || sy < 0 || py >= height || sy >= height) continue;
        for (let dx = -W; dx <= W; dx++) {
          const px = x + dx, sx = qx + dx;
          if (px < 0 || sx < 0 || px >= width || sx >= width) continue;
          const a = py * width + px, b = sy * width + sx;
          if (!known[a] || !known[b]) continue;
          sum += Math.abs(data[a * 4] - data[b * 4]) + Math.abs(data[a * 4 + 1] - data[b * 4 + 1]) + Math.abs(data[a * 4 + 2] - data[b * 4 + 2]);
          cnt++;
        }
      }
      // too little to compare: rank it behind every candidate that could be compared
      const score = cnt >= 4 ? sum / cnt : 1e6 - cnt;
      if (score < best) {
        best = score;
        src = q;
      }
    }
    if (best >= 1e6 - 4) {
      // nothing around to compare with: the candidates vote (the one nearest their median)
      const mid = [0, 1, 2].map((c) => cand.map((q) => data[q * 4 + c]).sort((a, b) => a - b)[cand.length >> 1]);
      best = Infinity;
      for (const q of cand) {
        const d = Math.abs(data[q * 4] - mid[0]) + Math.abs(data[q * 4 + 1] - mid[1]) + Math.abs(data[q * 4 + 2] - mid[2]);
        if (d < best) {
          best = d;
          src = q;
        }
      }
    }
    for (let c = 0; c < 4; c++) data[p * 4 + c] = data[src * 4 + c];
    known[p] = 1;
  };
  for (let i = 0; i < order.length; i++) {
    fillFloor(order[i]);
    if ((i & 1023) === 1023) yield;
  }

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      if (!hole[p] || known[p]) continue;
      // a wall band (zone > 0): a pixel a tile away is the wrong shade, but its row neighbours are identical
      const z = zone ? zone[p] : 0;
      let src = -1;
      if (z && upright?.has(z)) {
        // nearest donor on this column (same zone), alternating outwards
        for (let d = 1; d < height && src < 0; d++) {
          const u = (y - d) * width + x, v = (y + d) * width + x;
          if (y - d >= 0 && donorOk[u] && zone![u] === z) src = u;
          else if (y + d < height && donorOk[v] && zone![v] === z) src = v;
        }
      }
      if (src < 0) {
        // nearest donor on this row (same zone), alternating outwards
        for (let d = 1; d < width && src < 0; d++) {
          const l = y * width + x - d, r = y * width + x + d;
          if (x - d >= 0 && donorOk[l] && (!zone || zone[l] === z)) src = l;
          else if (x + d < width && donorOk[r] && (!zone || zone[r] === z)) src = r;
        }
      }
      if (src < 0) continue;
      data[p * 4] = data[src * 4];
      data[p * 4 + 1] = data[src * 4 + 1];
      data[p * 4 + 2] = data[src * 4 + 2];
      data[p * 4 + 3] = data[src * 4 + 3];
    }
    if ((y & 63) === 63) yield;
  }
}

/** Copy the pixels of `src` selected by `pick` into a fresh w*h bitmap. */
export function cutOut(src: Bitmap, rect: Rect, pick: (p: number) => boolean): Bitmap {
  const out: Bitmap = { width: rect.w, height: rect.h, data: new Uint8ClampedArray(rect.w * rect.h * 4) };
  for (let y = 0; y < rect.h; y++) {
    const sy = rect.y + y;
    if (sy < 0 || sy >= src.height) continue;
    for (let x = 0; x < rect.w; x++) {
      const sx = rect.x + x;
      if (sx < 0 || sx >= src.width) continue;
      const p = sy * src.width + sx;
      if (!pick(p)) continue;
      const o = (y * rect.w + x) * 4;
      out.data[o] = src.data[p * 4];
      out.data[o + 1] = src.data[p * 4 + 1];
      out.data[o + 2] = src.data[p * 4 + 2];
      out.data[o + 3] = src.data[p * 4 + 3];
    }
  }
  return out;
}

/** Tight bounding box of the visible pixels, or null when the bitmap is empty. */
export function bounds(bmp: Bitmap): Rect | null {
  let x0 = bmp.width, y0 = bmp.height, x1 = -1, y1 = -1;
  for (let y = 0; y < bmp.height; y++) {
    for (let x = 0; x < bmp.width; x++) {
      if (bmp.data[(y * bmp.width + x) * 4 + 3] <= ALPHA_MIN) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** Copy a sub-rectangle into a new bitmap. */
export function crop(bmp: Bitmap, r: Rect): Bitmap {
  return cutOut(bmp, r, () => true);
}

/** Make the pixels of `r` fully transparent. */
export function clearRect(bmp: Bitmap, r: Rect): void {
  const x0 = Math.max(0, r.x), x1 = Math.min(bmp.width, r.x + r.w);
  const y0 = Math.max(0, r.y), y1 = Math.min(bmp.height, r.y + r.h);
  for (let y = y0; y < y1; y++) bmp.data.fill(0, (y * bmp.width + x0) * 4, (y * bmp.width + x1) * 4);
}

/**
 * Copy the colour of visible pixels into their transparent neighbours (alpha
 * stays 0). Bilinear sampling at a sprite's edge then blends toward the
 * sprite's own colour instead of toward black.
 */
export function bleed(bmp: Bitmap, passes = 2): void {
  finish(bleedSteps(bmp, passes));
}
/** Run a stepped job to its end at once. */
function finish(steps: Generator<void, void, void>): void {
  while (!steps.next().done);
}
/** How many rows of a bitmap a step of bleedSteps or solidRingSteps works through. */
const BAND = 64;
/** bleed, a band of rows at a time: each `yield` is a place to stop and let the page draw a frame. */
export function* bleedSteps(bmp: Bitmap, passes = 2): Generator<void, void, void> {
  const { width, height, data } = bmp;
  let solid = new Uint8Array(width * height);
  for (let i = 0; i < solid.length; i++) solid[i] = data[i * 4 + 3] > 0 ? 1 : 0;
  // (which see-through pixels touch a drawn one is worked out for all of them first, a row and then a
  // column at a time, and the colours only for those: most of a room's art is far from any drawing)
  const across = new Uint8Array(width * height);
  for (let n = 0; n < passes; n++) {
    const next = solid.slice();
    for (let y = 0; y < height; y++) {
      for (let x = 0, p = y * width; x < width; x++, p++) across[p] = solid[p] | (x > 0 ? solid[p - 1] : 0) | (x < width - 1 ? solid[p + 1] : 0);
    }
    for (let y = 0; y < height; y += BAND) {
      yield;
      bleedRows(bmp, solid, across, next, y, Math.min(height, y + BAND));
    }
    solid = next;
  }
}
function bleedRows(bmp: Bitmap, solid: Uint8Array, across: Uint8Array, next: Uint8Array, from: number, to: number): void {
  const { width, height, data } = bmp;
  for (let y = from; y < to; y++) {
    const y0 = y > 0 ? y - 1 : 0, y1 = y < height - 1 ? y + 1 : y;
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      if (solid[p] || !(across[p] | (y > 0 ? across[p - width] : 0) | (y < height - 1 ? across[p + width] : 0))) continue;
      const x0 = x > 0 ? x - 1 : 0, x1 = x < width - 1 ? x + 1 : x;
      let r = 0, g = 0, b = 0, c = 0;
      for (let ny = y0; ny <= y1; ny++) {
        for (let q = ny * width + x0, end = ny * width + x1; q <= end; q++) {
          if (!solid[q]) continue;
          r += data[q * 4];
          g += data[q * 4 + 1];
          b += data[q * 4 + 2];
          c++;
        }
      }
      if (!c) continue;
      data[p * 4] = mean(r, c);
      data[p * 4 + 1] = mean(g, c);
      data[p * 4 + 2] = mean(b, c);
      next[p] = 1;
    }
  }
}
/**
 * sum / n as a byte array rounds it (a half goes to the even number), in whole numbers only. Stored as
 * a fraction, the first one that did not come out whole made the engine drop its fast code for the loop
 * above, and the rest of that bitmap ran three times slower.
 */
function mean(sum: number, n: number): number {
  const v = (sum / n) | 0, twice = (sum - v * n) * 2;
  return twice > n || (twice === n && (v & 1) === 1) ? v + 1 : v;
}

/**
 * Close every drawn patch inside `area` (default: all) with a ring one pixel wide, opaque, each
 * pixel the colour of the drawn one beside it. For pieces whose faces end exactly where the
 * drawing ends (a block, a cut-out built pixel by pixel): the texel past a face's edge is then
 * solid, so the edge does not fade out over its last screen pixel and show what is behind it.
 */
export function solidRing(bmp: Bitmap, area?: Rect): void {
  finish(solidRingSteps(bmp, area));
}
/** solidRing, a band of rows at a time: each `yield` is a place to stop and let the page draw a frame. */
export function* solidRingSteps(bmp: Bitmap, area?: Rect): Generator<void, void, void> {
  const { width: w, height: h, data } = bmp;
  const X0 = Math.max(0, area?.x ?? 0), Y0 = Math.max(0, area?.y ?? 0);
  const X1 = Math.min(w, area ? area.x + area.w : w), Y1 = Math.min(h, area ? area.y + area.h : h);
  if (X0 >= X1 || Y0 >= Y1) return;
  // the drawing as it was, for the area and the pixel around it only (the ring is read from it, not
  // from pixels this call has just filled): a copy of the whole bitmap for each piece of an atlas
  // held the page still for most of a second as the first room was built
  const SX = Math.max(0, X0 - 1), SY = Math.max(0, Y0 - 1), SW = Math.min(w, X1 + 1) - SX, SH = Math.min(h, Y1 + 1) - SY;
  const src = new Uint8ClampedArray(SW * SH * 4);
  for (let y = 0; y < SH; y++) src.set(data.subarray(((SY + y) * w + SX) * 4, ((SY + y) * w + SX + SW) * 4), y * SW * 4);
  // (which see-through pixels touch a drawn one is worked out for all of them first, a row and then a
  // column at a time, and the neighbours searched only for those)
  const drawn = new Uint8Array(SW * SH), across = new Uint8Array(SW * SH);
  for (let i = 0; i < drawn.length; i++) drawn[i] = src[i * 4 + 3] > 127 ? 1 : 0;
  for (let y = 0, i = 0; y < SH; y++) for (let x = 0; x < SW; x++, i++) across[i] = drawn[i] | (x > 0 ? drawn[i - 1] : 0) | (x < SW - 1 ? drawn[i + 1] : 0);
  const ringRows = (from: number, to: number): void => {
    for (let y = from; y < to; y++) {
      for (let x = X0; x < X1; x++) {
        const i = (y - SY) * SW + x - SX;
        if (drawn[i] || !(across[i] | (y > SY ? across[i - SW] : 0) | (y < SY + SH - 1 ? across[i + SW] : 0))) continue;
        // the drawn neighbour it takes its colour from: right, left, below, above, then the corners
        for (let k = 0; k < 8; k++) {
          const nx = x + RING_DX[k], ny = y + RING_DY[k];
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const q = ((ny - SY) * SW + nx - SX) * 4;
          if (src[q + 3] <= 127) continue;
          const p = (y * w + x) * 4;
          data[p] = src[q];
          data[p + 1] = src[q + 1];
          data[p + 2] = src[q + 2];
          data[p + 3] = 255;
          break;
        }
      }
    }
  };
  for (let y = Y0; y < Y1; y += BAND) {
    yield;
    ringRows(y, Math.min(Y1, y + BAND));
  }
}
const RING_DX = [1, -1, 0, 0, 1, -1, 1, -1];
const RING_DY = [0, 0, 1, -1, 1, 1, -1, -1];

/** Paste `src` into `dst` at (dx, dy), replacing what is there. */
export function blit(dst: Bitmap, src: Bitmap, dx: number, dy: number): void {
  for (let y = 0; y < src.height; y++) {
    const ty = dy + y;
    if (ty < 0 || ty >= dst.height) continue;
    const row = src.data.subarray(y * src.width * 4, (y + 1) * src.width * 4);
    dst.data.set(row.subarray(0, Math.min(src.width, dst.width - dx) * 4), (ty * dst.width + dx) * 4);
  }
}

/** Grow a mask by `r` pixels (square structuring element). */
export function dilate(mask: Uint8Array, width: number, r = 1): Uint8Array {
  const height = mask.length / width;
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!mask[y * width + x]) continue;
      for (let dy = -r; dy <= r; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -r; dx <= r; dx++) {
          const nx = x + dx;
          if (nx >= 0 && nx < width) out[ny * width + nx] = 1;
        }
      }
    }
  }
  return out;
}

/** Alpha-over `top` onto `bottom` in place (same size). */
export function compositeOver(bottom: Bitmap, top: Bitmap): void {
  const a = bottom.data, b = top.data;
  for (let i = 0; i < a.length; i += 4) {
    const ta = b[i + 3] / 255;
    if (ta <= 0) continue;
    const ba = a[i + 3] / 255;
    const oa = ta + ba * (1 - ta);
    a[i] = (b[i] * ta + a[i] * ba * (1 - ta)) / oa;
    a[i + 1] = (b[i + 1] * ta + a[i + 1] * ba * (1 - ta)) / oa;
    a[i + 2] = (b[i + 2] * ta + a[i + 2] * ba * (1 - ta)) / oa;
    a[i + 3] = oa * 255;
  }
}

export interface Placement extends Rect {
  /** Index of the item this slot was packed for. */
  index: number;
}

/**
 * Shelf-pack rectangles into a square atlas with `pad` transparent pixels
 * around each. Returns the atlas size (power of two) and each slot.
 */
export function pack(sizes: { w: number; h: number }[], pad = 2): { size: number; slots: Placement[] } {
  const order = sizes.map((s, index) => ({ ...s, index })).sort((a, b) => b.h - a.h);
  for (let size = 256; size <= 4096; size *= 2) {
    const slots: Placement[] = [];
    let x = pad, y = pad, shelf = 0, ok = true;
    for (const it of order) {
      if (it.w + pad * 2 > size) {
        ok = false;
        break;
      }
      if (x + it.w + pad > size) {
        x = pad;
        y += shelf + pad;
        shelf = 0;
      }
      if (y + it.h + pad > size) {
        ok = false;
        break;
      }
      slots.push({ index: it.index, x, y, w: it.w, h: it.h });
      x += it.w + pad;
      if (it.h > shelf) shelf = it.h;
    }
    if (ok) return { size, slots: slots.sort((a, b) => a.index - b.index) };
  }
  throw new Error("atlas overflow");
}
