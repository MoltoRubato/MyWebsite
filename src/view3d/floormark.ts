/* ============================================================
   The ring on the floor where a click sent the player, for the 3D
   rooms: the same picture the flat room draws (walkmark.ts), on a
   small card that lies flat on the floor. Things in front of it
   hide it, as they hide the floor.
   ============================================================ */
import * as THREE from "three";
import { MARK } from "../walkmark";

/** The ring as it lies now: its picture (walkmark.ts MarkArt), and the count that goes up when the picture changes. */
export interface MarkPicture {
  art: HTMLCanvasElement;
  rev: number;
}

/**
 * The card. `unit`: world units to an art pixel across; `deep`: the same, down the picture (the rooms stretch
 * their floor's depth). It is put with its middle on the spot.
 */
export function makeFloorMark(unit: number, deep: number): THREE.Mesh {
  // (drawn after everything solid, and writing no depth: nothing is outlined against it, and it never hides a
  // figure. A hair toward the eye, so the floor does not cut into it.)
  const mat = new THREE.MeshBasicMaterial({
    transparent: true,
    alphaTest: 0.5,
    depthWrite: false,
    toneMapped: false,
    fog: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -6,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(MARK.w * unit, MARK.h * deep), mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.renderOrder = 2;
  mesh.visible = false;
  return mesh;
}
/** Show the ring as it lies now, or hide it (null). */
export function showFloorMark(mesh: THREE.Mesh, pic: MarkPicture | null): void {
  mesh.visible = !!pic;
  if (!pic) return;
  const mat = mesh.material as THREE.MeshBasicMaterial;
  if (mat.map?.image !== pic.art) {
    const map = new THREE.CanvasTexture(pic.art);
    map.colorSpace = THREE.SRGBColorSpace;
    map.magFilter = map.minFilter = THREE.NearestFilter;
    map.generateMipmaps = false;
    mat.map = map;
    mat.needsUpdate = true;
    mesh.userData.rev = -1;
  }
  if (mesh.userData.rev !== pic.rev) {
    mesh.userData.rev = pic.rev;
    mat.map!.needsUpdate = true;
  }
}
