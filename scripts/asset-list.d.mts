export interface AssetList {
  /** Site paths of the island's models, their textures and its effect sprites. */
  yard: string[];
  /** Sound effect names. */
  sfx: string[];
}
export function assetList(): AssetList;
