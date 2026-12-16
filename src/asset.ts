/* ============================================================
   ASSET URLS — every picture, sound, model and figure the code
   asks for goes through asset(), which tags its address with a
   hash of the file's content ("assets/pets/dog.png?v=1a2b3c4d").
   Browsers keep these files for hours (Cloudflare tells them to),
   and the names stay the same when the art changes: without the
   tag a returning visitor gets the new code with the old art, and
   anything whose sheet was laid out anew draws as scraps, or not
   at all. With it a changed file has a new address, and one that
   has not changed is still the copy the browser holds.
   The css files and index.html get the same tags from the plugin
   in vite.config.ts; asset.test.ts looks for paths that go around
   both. The chess engine is the exception: its worker script finds
   its .wasm by name, so a new engine gets a new file name.
   ============================================================ */

const VERSIONS: Record<string, string> = typeof __ASSET_VERSIONS__ !== "undefined" ? __ASSET_VERSIONS__ : {};

/** The address to ask for a file under public/assets at, given its path ("assets/..."). */
export function asset(path: string): string {
  const v = VERSIONS[path.slice("assets/".length)];
  return v ? path + "?v=" + v : path;
}

/**
 * The same for a whole address a library worked out itself (a model's own textures, beside it). One that is
 * tagged, or is not of ours, is left as it is.
 */
export function assetAt(url: string): string {
  const i = url.indexOf("assets/");
  return i < 0 || url.includes("?") || /^(data|blob):/.test(url) ? url : url.slice(0, i) + asset(url.slice(i));
}
