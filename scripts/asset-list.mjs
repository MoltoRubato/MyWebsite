// The files the background preloader (src/preload.ts) fetches ahead, listed
// when Vite starts or builds, so a model or a sound added later is picked up
// without anyone keeping a list by hand. vite.config.ts hands the result to the
// code as the constant __ASSET_LIST__.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PUBLIC = fileURLToPath(new URL("../public/", import.meta.url));

/** Every file under public/<dir> whose name matches `re`, as a site path ("assets/..."). */
function files(dir, re) {
  const root = path.join(PUBLIC, dir);
  if (!fs.existsSync(root)) return [];
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (re.test(e.name)) out.push(path.relative(PUBLIC, p).split(path.sep).join("/"));
    }
  };
  walk(root);
  return out.sort();
}

export function assetList() {
  return {
    // the island: its models (and the palette textures beside them) and its effect sprites
    yard: [...files("assets/yard/models", /\.(glb|png)$/i), ...files("assets/yard/fx", /\.png$/i)],
    // sound effects, by name (src/sfx.ts plays assets/sfx/<name>.ogg)
    sfx: files("assets/sfx", /\.ogg$/i).map((f) => f.slice("assets/sfx/".length, -".ogg".length)),
  };
}

let versions = null;
/**
 * A short hash of every file under public/assets, by its path there ("pets/dog.png"). Addresses carry it
 * (src/asset.ts, and tagAssets below), so a browser never shows an old copy of a file that has changed.
 */
export function assetVersions() {
  versions ??= Object.fromEntries(
    files("assets", /\.(?!txt$)\w+$/i).map((f) => [
      f.slice("assets/".length),
      createHash("sha1").update(fs.readFileSync(path.join(PUBLIC, f))).digest("hex").slice(0, 8),
    ]),
  );
  return versions;
}

/** The text of a css or html file with the paths to our files in it (url("/assets/..."), href="assets/...") tagged. */
export function tagAssets(text) {
  const v = assetVersions();
  return text.replace(/(["'(]\/?assets\/)([^"')?#]+)(?=["')])/g, (all, head, file) => (v[file] ? `${head}${file}?v=${v[file]}` : all));
}
