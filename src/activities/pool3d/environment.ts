/* ============================================================
   POOL 3D — the reflection environment: a dark pool hall with one
   long lamp over the table and two faint coloured strips on the
   walls. Baked to a PMREM cube once at open; it is what the balls,
   the lacquer and the brass actually reflect.
   ============================================================ */
import { BackSide, BoxGeometry, Color, Mesh, MeshBasicMaterial, Scene } from "three";

export function lampRoom(): { scene: Scene; dispose(): void } {
  const scene = new Scene();
  const box = new BoxGeometry(1, 1, 1);
  const mats: MeshBasicMaterial[] = [];
  const panel = (color: string, gain: number, sx: number, sy: number, sz: number, x: number, y: number, z: number): void => {
    const m = new MeshBasicMaterial({ color: new Color(color).multiplyScalar(gain) });
    mats.push(m);
    const mesh = new Mesh(box, m);
    mesh.scale.set(sx, sy, sz);
    mesh.position.set(x, y, z);
    scene.add(mesh);
  };
  const shell = new MeshBasicMaterial({ color: new Color("#191b22"), side: BackSide });
  mats.push(shell);
  const room = new Mesh(box, shell);
  room.scale.set(22, 14, 22);
  room.position.set(0, 3, 0);
  scene.add(room);
  // the table lamp: a long soft box. It hangs well toward the far side (about
  // 38 degrees off straight-up) for two reasons: its reflection lands on the
  // upper part of each ball instead of over the number, and no flat surface of
  // the table (lacquered rail, brass) can mirror it straight into the camera.
  panel("#fff0d6", 16, 8, 0.1, 1.7, 0, 7, -5.5);
  // a low warm glow over the whole ceiling, so brass and lacquer never mirror pure black
  panel("#ffdcae", 0.42, 18, 0.1, 18, 0, 9.6, 0);
  // faint wall strips: a cool one and a warm one, for rim reflections
  panel("#86aaff", 2.6, 0.2, 2.4, 9, 10.4, 2.6, 0.5);
  panel("#ffae5e", 2.0, 0.2, 2.0, 7, -10.4, 2.2, 1.5);
  panel("#ffffff", 0.9, 10, 1.6, 0.2, 0, 2.2, 10.4);
  return {
    scene,
    dispose(): void {
      box.dispose();
      mats.forEach((m) => m.dispose());
    },
  };
}
