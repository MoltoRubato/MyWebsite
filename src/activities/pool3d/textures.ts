/* ============================================================
   POOL 3D — canvas-generated textures. Everything the table is
   dressed in (cloth, wood, ball decals, floor) is painted here at
   open time, so the game ships no texture files.
   ============================================================ */
import { CanvasTexture, RepeatWrapping, SRGBColorSpace, type Texture } from "three";

/** Small seeded PRNG so every visit gets the same cloth and grain. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A tileable smooth grain field: random lattice values, eased between. */
function grain(size: number, cellsX: number, cellsY: number, seed: number): Float32Array {
  const r = rng(seed);
  const lat = new Float32Array(cellsX * cellsY);
  for (let i = 0; i < lat.length; i++) lat[i] = r();
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const fy = (y / size) * cellsY;
    const y0 = Math.floor(fy), ty = fy - y0;
    const sy = ty * ty * (3 - 2 * ty);
    const ya = (y0 % cellsY) * cellsX, yb = ((y0 + 1) % cellsY) * cellsX;
    for (let x = 0; x < size; x++) {
      const fx = (x / size) * cellsX;
      const x0 = Math.floor(fx), tx = fx - x0;
      const sx = tx * tx * (3 - 2 * tx);
      const xa = x0 % cellsX, xb = (x0 + 1) % cellsX;
      const top = lat[ya + xa] + (lat[ya + xb] - lat[ya + xa]) * sx;
      const bot = lat[yb + xa] + (lat[yb + xb] - lat[yb + xa]) * sx;
      out[y * size + x] = top + (bot - top) * sy;
    }
  }
  return out;
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return [c, c.getContext("2d")!];
}
function hex(h: string): [number, number, number] {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function tiled(c: HTMLCanvasElement, srgb: boolean, aniso: number): CanvasTexture {
  const t = new CanvasTexture(c);
  t.wrapS = t.wrapT = RepeatWrapping;
  if (srgb) t.colorSpace = SRGBColorSpace;
  t.anisotropy = aniso;
  return t;
}

/* ---------------- cloth ---------------- */
export interface ClothTextures {
  map: CanvasTexture;
  normalMap: CanvasTexture;
}
/** Worsted cloth: a fine fibre grain, a faint weave, and soft mottling. */
export function clothTextures(color: string, aniso: number): ClothTextures {
  const S = 512;
  const fine = grain(S, 256, 256, 11);
  const fibre = grain(S, 96, 320, 23); // stretched: reads as a nap direction
  const mid = grain(S, 40, 40, 37);
  const blot = grain(S, 5, 5, 51);
  const h = new Float32Array(S * S);
  for (let i = 0; i < h.length; i++) h[i] = fine[i] * 0.5 + fibre[i] * 0.3 + mid[i] * 0.2;

  const [cc, cg] = canvas(S, S);
  const img = cg.createImageData(S, S);
  const [r, g, b] = hex(color);
  for (let i = 0; i < h.length; i++) {
    const k = 1 + (h[i] - 0.5) * 0.15 + (blot[i] - 0.5) * 0.05;
    img.data[i * 4] = Math.min(255, r * k);
    img.data[i * 4 + 1] = Math.min(255, g * k);
    img.data[i * 4 + 2] = Math.min(255, b * k);
    img.data[i * 4 + 3] = 255;
  }
  cg.putImageData(img, 0, 0);

  const [nc, ng] = canvas(S, S);
  const nimg = ng.createImageData(S, S);
  const at = (x: number, y: number): number => h[((y + S) % S) * S + ((x + S) % S)];
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * 1.8;
      const dy = (at(x, y + 1) - at(x, y - 1)) * 1.8;
      const l = Math.hypot(dx, dy, 1);
      const i = (y * S + x) * 4;
      nimg.data[i] = (-dx / l) * 127 + 128;
      nimg.data[i + 1] = (-dy / l) * 127 + 128;
      nimg.data[i + 2] = (1 / l) * 127 + 128;
      nimg.data[i + 3] = 255;
    }
  }
  ng.putImageData(nimg, 0, 0);
  return { map: tiled(cc, true, aniso), normalMap: tiled(nc, false, aniso) };
}

/* ---------------- wood ---------------- */
/** Long-grain hardwood. Tiles both ways; the grain runs along the canvas x axis. */
export function woodTexture(base: string, seed: number, aniso: number, contrast = 1): CanvasTexture {
  const W = 1024, H = 256;
  const [c, g] = canvas(W, H);
  const r = rng(seed);
  const [br, bg, bb] = hex(base);
  g.fillStyle = base;
  g.fillRect(0, 0, W, H);
  const tone = (k: number, a: number): string =>
    `rgba(${Math.round(Math.max(0, Math.min(255, br * k)))},${Math.round(Math.max(0, Math.min(255, bg * k)))},${Math.round(Math.max(0, Math.min(255, bb * k)))},${a})`;
  // a wavy line that closes on itself horizontally, repeated so it also wraps vertically
  const strand = (y0: number, amp: number, lw: number, style: string): void => {
    const k1 = 1 + Math.floor(r() * 3), k2 = 2 + Math.floor(r() * 5);
    const p1 = r() * 6.283, p2 = r() * 6.283, a2 = amp * (0.2 + r() * 0.4);
    g.strokeStyle = style;
    g.lineWidth = lw;
    for (const off of [-H, 0, H]) {
      g.beginPath();
      for (let x = 0; x <= W; x += 8) {
        const y = y0 + off + Math.sin((x / W) * 6.283 * k1 + p1) * amp + Math.sin((x / W) * 6.283 * k2 + p2) * a2;
        if (x === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
    }
  };
  // broad tonal bands (growth rings seen side-on)
  for (let i = 0; i < 30; i++) {
    const dark = r() < 0.6;
    strand(r() * H, 3 + r() * 9, 6 + r() * 26, tone(dark ? 0.62 : 1.5, (0.05 + r() * 0.09) * contrast));
  }
  // fine grain
  for (let i = 0; i < 620; i++) {
    const dark = r() < 0.7;
    strand(r() * H, 1 + r() * 5, 0.5 + r() * 1.5, tone(dark ? 0.45 : 1.7, (0.05 + r() * 0.15) * contrast));
  }
  // pores — short dark flecks along the grain
  g.lineCap = "round";
  for (let i = 0; i < 2200; i++) {
    const x = r() * W, y = r() * H, len = 4 + r() * 16;
    g.strokeStyle = tone(0.4, (0.06 + r() * 0.12) * contrast);
    g.lineWidth = 0.6 + r() * 0.6;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + len, y + (r() - 0.5) * 1.2);
    g.stroke();
  }
  return tiled(c, true, aniso);
}

/* ---------------- floor ---------------- */
/** Dark plank floor: staggered boards, each a touch different in tone. */
export function floorTexture(aniso: number): CanvasTexture {
  const W = 1024, H = 1024;
  const [c, g] = canvas(W, H);
  const r = rng(77);
  const rows = 8, rowH = H / rows;
  for (let j = 0; j < rows; j++) {
    let x = -r() * 300;
    while (x < W) {
      const len = 260 + r() * 300;
      const k = 0.78 + r() * 0.44;
      g.fillStyle = `rgb(${Math.round(46 * k)},${Math.round(33 * k)},${Math.round(27 * k)})`;
      g.fillRect(x, j * rowH, len, rowH);
      // wrap the board that crosses the right edge so the texture tiles
      if (x + len > W) g.fillRect(x - W, j * rowH, len, rowH);
      for (let i = 0; i < 26; i++) {
        g.fillStyle = `rgba(${r() < 0.5 ? "0,0,0" : "120,90,70"},${0.03 + r() * 0.06})`;
        const gy = j * rowH + r() * rowH;
        g.fillRect(x, gy, len, 0.8 + r() * 1.6);
        if (x + len > W) g.fillRect(x - W, gy, len, 1.2);
      }
      g.fillStyle = "rgba(0,0,0,0.55)";
      g.fillRect(x + len - 1.5, j * rowH, 3, rowH);
      if (x + len > W) g.fillRect(x + len - W - 1.5, j * rowH, 3, rowH);
      x += len;
    }
    g.fillStyle = "rgba(0,0,0,0.6)";
    g.fillRect(0, j * rowH - 1.5, W, 3);
  }
  return tiled(c, true, aniso);
}

/* ---------------- balls ---------------- */
const IVORY = "#ece6d6";
/**
 * Equirectangular decal for one ball: solid or striped body, a white number
 * disc on two opposite sides, and (cue ball) six small red sighting dots so
 * its spin is readable.
 */
export function ballTexture(id: number, color: string, aniso: number): CanvasTexture {
  const W = 512, H = 256;
  const [c, g] = canvas(W, H);
  const img = g.createImageData(W, H);
  const body = id === 0 ? hex(IVORY) : hex(color);
  const white = hex(IVORY);
  const dot = hex("#c8362c");
  const stripe = id > 8;
  const DEG = Math.PI / 180;
  const band = 33 * DEG, disc = 25.5 * DEG, soft = 0.9 * DEG, dotR = 6.2 * DEG;
  const smooth = (edge: number, v: number): number => {
    const t = Math.max(0, Math.min(1, (v - (edge - soft)) / (2 * soft)));
    return t * t * (3 - 2 * t);
  };
  for (let py = 0; py < H; py++) {
    const lat = Math.PI / 2 - ((py + 0.5) / H) * Math.PI;
    const cl = Math.cos(lat), sl = Math.sin(lat);
    for (let px = 0; px < W; px++) {
      const lon = ((px + 0.5) / W) * Math.PI * 2;
      const dx = cl * Math.cos(lon), dz = cl * Math.sin(lon);
      let cr = body[0], cg2 = body[1], cb = body[2];
      const mix = (to: [number, number, number], t: number): void => {
        cr += (to[0] - cr) * t;
        cg2 += (to[1] - cg2) * t;
        cb += (to[2] - cb) * t;
      };
      if (stripe) mix(white, smooth(band, Math.abs(lat)));
      if (id === 0) {
        const ax = Math.max(Math.abs(dx), Math.abs(sl), Math.abs(dz));
        mix(dot, 1 - smooth(dotR, Math.acos(Math.min(1, ax))));
      } else {
        // number discs face ±Z (u = 0.25 and 0.75 on the equator)
        mix(white, 1 - smooth(disc, Math.acos(Math.min(1, Math.abs(dz)))));
      }
      const i = (py * W + px) * 4;
      img.data[i] = cr;
      img.data[i + 1] = cg2;
      img.data[i + 2] = cb;
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  if (id !== 0) {
    g.fillStyle = "#16161a";
    g.textAlign = "center";
    g.textBaseline = "middle";
    const label = String(id);
    for (const u of [0.25, 0.75]) {
      g.save();
      g.translate(W * u, H / 2 + 1.5);
      if (label.length > 1) g.scale(0.8, 1);
      g.font = `900 ${label.length > 1 ? 40 : 44}px "Arial Black","Helvetica Neue",Arial,sans-serif`;
      g.fillText(label, 0, 0);
      g.restore();
      if (id === 6 || id === 9) g.fillRect(W * u - 10, H / 2 + 19, 20, 3.5);
    }
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = aniso;
  return t;
}

/** Soft dark disc used under each ball as a contact shadow. */
export function blobTexture(): Texture {
  const S = 128;
  const [c, g] = canvas(S, S);
  const rad = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  rad.addColorStop(0, "rgba(0,0,0,0.85)");
  rad.addColorStop(0.45, "rgba(0,0,0,0.5)");
  rad.addColorStop(0.75, "rgba(0,0,0,0.14)");
  rad.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = rad;
  g.fillRect(0, 0, S, S);
  return new CanvasTexture(c);
}

/** 1D alpha ramp (opaque → clear) for guide lines that fade out. */
export function fadeTexture(): Texture {
  const [c, g] = canvas(64, 4);
  const lg = g.createLinearGradient(0, 0, 64, 0);
  lg.addColorStop(0, "#fff");
  lg.addColorStop(0.55, "#aaa");
  lg.addColorStop(1, "#000");
  g.fillStyle = lg;
  g.fillRect(0, 0, 64, 4);
  return new CanvasTexture(c);
}

/** Inside of a pocket cup: leather near the lip, falling away to black. */
export function cupTexture(): Texture {
  const [c, g] = canvas(4, 64);
  const lg = g.createLinearGradient(0, 0, 0, 64);
  lg.addColorStop(0, "#75523b");
  lg.addColorStop(0.3, "#3d2b1f");
  lg.addColorStop(0.7, "#140d09");
  lg.addColorStop(1, "#050302");
  g.fillStyle = lg;
  g.fillRect(0, 0, 4, 64);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}
