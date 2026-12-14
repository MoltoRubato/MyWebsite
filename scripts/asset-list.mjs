// The files the background preloader (src/preload.ts) fetches ahead, listed
// when Vite starts or builds, so a model or a sound added later is picked up
// without anyone keeping a list by hand. vite.config.ts hands the result to the
// code as the constant __ASSET_LIST__.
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
