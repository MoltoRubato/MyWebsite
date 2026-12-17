/// <reference types="vitest/config" />
import { defineConfig } from "vitest/config";
import { assetList, assetVersions, tagAssets } from "./scripts/asset-list.mjs";

// Vanilla TypeScript + canvas — no framework plugin needed.
// `base: "./"` keeps built asset URLs relative, so the site works whether it's
// served from a domain root (ryanhuang.work) or a subpath.
// Static art/audio live in `public/assets/**` and are served at `/assets/**`,
// so every existing `"assets/..."` path keeps working unchanged. Vite's own
// emitted bundles go to `dist/bundle/` to avoid clashing with that folder;
// their names carry a content hash, so public/_headers lets browsers keep them
// for a year.
export default defineConfig({
  base: "./",
  // what the background preloader fetches ahead (see src/preload.ts)
  // and the content hash every asset's address carries (see src/asset.ts; the plugin does the css and the page)
  define: { __ASSET_LIST__: JSON.stringify(assetList()), __ASSET_VERSIONS__: JSON.stringify(assetVersions()) },
  plugins: [
    {
      name: "tag-assets",
      enforce: "pre",
      transform: (code, id) => (/\.css($|\?)/.test(id) ? { code: tagAssets(code), map: null } : undefined),
      transformIndexHtml: { order: "post", handler: (html) => tagAssets(html) },
    },
  ],
  build: {
    target: "es2020",
    outDir: "dist",
    assetsDir: "bundle",
    rollupOptions: { output: { assetFileNames: "bundle/style-[hash][extname]" } },
    sourcemap: false,
    // three.js is one ~620 kB chunk; it only loads with the 3D view, never before the first room
    chunkSizeWarningLimit: 700,
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
