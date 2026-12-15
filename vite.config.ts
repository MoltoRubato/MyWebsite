/// <reference types="vitest/config" />
import { defineConfig } from "vitest/config";
import { assetList } from "./scripts/asset-list.mjs";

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
  define: { __ASSET_LIST__: JSON.stringify(assetList()) },
  build: {
    target: "es2020",
    outDir: "dist",
    assetsDir: "bundle",
    sourcemap: false,
    // three.js is one ~620 kB chunk; it only loads with the 3D view, never before the first room
    chunkSizeWarningLimit: 700,
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
