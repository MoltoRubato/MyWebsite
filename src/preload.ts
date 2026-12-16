/* ============================================================
   PRELOAD — once the first room is on screen, fetch in the
   background what a visitor is likely to want next, most likely
   first, a few files at a time and at low priority, so it never
   crowds out what the page asks for itself:
   1. the 3D view: three.js and its code (wanted by the 2D/3D
      switch, and by the front door: the island is drawn by the 3D
      view in both modes). Its import also fetches the 3D people.
   2. the island's models, textures and effect sprites;
   3. sound effects, the island's first;
   4. the chess engine.
   The other rooms load right after the first one (assets.ts), and
   the map's pictures are fetched by map.ts a moment after the start.
   What lands here lands in the module map (the 3D code), three.js's
   cache (the island) or the browser's HTTP cache (sounds, the engine),
   so the real request later is instant or a quick "not modified".
   With data saver on (navigator.connection.saveData), or on a 2G
   connection, none of this runs: everything still loads, just when
   it is first wanted.
   ============================================================ */
// (named imports only: a namespace import would pull every export of three.js into its chunk)
import { Cache, FileLoader, ImageLoader } from "three";
import { asset } from "./asset";
import { init as initStockfish } from "./stockfish-engine";

interface NetInfo {
  saveData?: boolean;
  effectiveType?: string;
}
const net = (navigator as Navigator & { connection?: NetInfo }).connection;

/** The visitor asked for less data, or the line is too thin for extras: fetch only what is used. */
export function frugal(): boolean {
  return !!net?.saveData || /(^|-)2g$/.test(net?.effectiveType ?? "");
}

const LIST = typeof __ASSET_LIST__ !== "undefined" ? __ASSET_LIST__ : { yard: [], sfx: [] };

/** Resolve when the main thread has a quiet moment (or after a second at the latest). */
function quiet(): Promise<void> {
  return new Promise((r) => {
    if (typeof requestIdleCallback === "function") requestIdleCallback(() => r(), { timeout: 1000 });
    else setTimeout(r, 120);
  });
}

/** Run `job` over every URL, `width` at a time. Failures are fine: the real request retries. */
async function each(urls: string[], job: (u: string) => Promise<unknown>, width = 3): Promise<void> {
  let next = 0;
  const lane = async (): Promise<void> => {
    while (next < urls.length) {
      const u = urls[next++];
      try {
        await job(u);
      } catch {
        /* offline or blocked: it is fetched for real when wanted */
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(width, urls.length) }, lane));
}
/** Into the browser's HTTP cache. */
const fetchInto = (u: string): Promise<ArrayBuffer> => fetch(u, { priority: "low" }).then((r) => r.arrayBuffer());

/**
 * The island's files go into three.js's own cache, which its loaders check before
 * the network: when the island is built, every model and effect sprite is simply
 * handed over (the HTTP cache alone would still ask the server whether each of the
 * ~80 files had changed, a round trip apiece). The palette textures inside the kit
 * models load through a loader with options of its own, so those just go to the
 * HTTP cache.
 */
async function warmIsland(): Promise<void> {
  Cache.enabled = true;
  const files = new FileLoader().setResponseType("arraybuffer");
  const images = new ImageLoader();
  await each(LIST.yard.map(asset), (u) => (u.includes(".glb") ? files.loadAsync(u) : u.includes("/fx/") ? images.loadAsync(u) : fetchInto(u)));
}

let started = false;
/** Start the background fetches (once). Call when the first room is showing. */
export function start(): void {
  if (started || frugal()) return;
  started = true;
  const sfx = [...LIST.sfx].sort((a, b) => Number(!a.startsWith("yard-")) - Number(!b.startsWith("yard-")));
  const steps: (() => Promise<unknown>)[] = [
    () => import("./view3d"),
    warmIsland,
    () => each(sfx.map((n) => asset("assets/sfx/" + n + ".ogg")), fetchInto),
    () => initStockfish(),
  ];
  void (async () => {
    for (const step of steps) {
      await quiet();
      try {
        await step();
      } catch {
        /* a failed step only means that part loads on demand */
      }
    }
  })();
}
