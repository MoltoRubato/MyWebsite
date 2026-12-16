/** Files the background preloader fetches ahead, listed at build time (vite.config.ts, scripts/asset-list.mjs). */
declare const __ASSET_LIST__: {
  /** Site paths ("assets/yard/...") of the island's models, their textures and its effect sprites. */
  yard: string[];
  /** Sound effect names (assets/sfx/<name>.ogg). */
  sfx: string[];
};
/** A hash of every file under public/assets, by its path there ("pets/dog.png"): see src/asset.ts. */
declare const __ASSET_VERSIONS__: Record<string, string>;
