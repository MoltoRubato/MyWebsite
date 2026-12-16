export interface AssetList {
  /** Site paths of the island's models, their textures and its effect sprites. */
  yard: string[];
  /** Sound effect names. */
  sfx: string[];
}
export function assetList(): AssetList;
/** A hash of every file under public/assets, by its path there ("pets/dog.png"). */
export function assetVersions(): Record<string, string>;
/** A css or html file's text with the paths to our files in it tagged with their hashes. */
export function tagAssets(text: string): string;
