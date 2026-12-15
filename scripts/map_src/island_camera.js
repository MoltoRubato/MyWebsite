/* The camera the map's island pictures are rendered with.

   scripts/build_map_art.py turns renders of the island (kept beside this file:
   chart.png, garden.png) into the map's pictures. This is how those renders
   are made, so they can be made again when the island changes.

   1. Run the dev server, walk out of the lounge's front door and stand still (either view).
   2. Paste this file into the dev console. It answers "island camera on" and
      leaves two functions on window:
        mapRender(view)  -> a PNG data URL of one view (below)
        mapSave(name)    -> renders MAP_VIEWS[name] and downloads it as name.png
   3. mapSave("chart"), mapSave("garden"); save the two pictures in
      scripts/map_src as chart.png and garden.png.
   4. python scripts/build_map_art.py

   The picture is the island's 2D view (src/view3d/yard/flat.ts), drawn as the
   island is drawn in the game: as pixel art, 16 texels to the tile, with the
   art's outlines (src/view3d/yard/pixel.ts), each texel then scaled up to
   px / 16 map pixels with hard edges. No perspective, looking north and down at
   45 degrees, squeezed by sin 45 top to bottom, so a tile of ground is a square
   and anything upright keeps its height. A point at island tile (x, z), `h`
   above the lake, lands at column (x - x0) * px and row (z - h - y0) * px.

   What changes for the render, and is put back straight after: the camera; the
   sun's shadow box is stretched over the whole view; the house is hidden (the
   map draws the rooms' own floor plans in its place), and so are the player,
   the sprites (sparks, wisps, smoke) and passing ripples, the sky, the far hills and the haze; the
   grass is thinned to the 2D view's tufts; the see-through hole round the
   player is switched off. The numbers in MAP_VIEWS are shared with
   scripts/build_map_art.py (VIEWS) and src/mapgeo.ts (CHART, GARDEN). */
(async () => {
  const MAP_VIEWS = {
    // the whole lake chart, at the 16 px a tile of island.webp (one texel a pixel)
    chart: { x0: -27, x1: 83, y0: -20, y1: 70, px: 16, time: 0.25 },
    // the grounds round the house, at the 48 px a tile of the rooms' floor plans (a texel 3 px)
    garden: { x0: 14, x1: 42, y0: 1, y1: 20, px: 48, time: 0.25 },
  };
  const TEXELS = 16;
  // How far back the eye sits. Without perspective it changes nothing in the picture but the
  // lake: its glitter and its haze are worked out from the eye.
  const EYE = 70;
  const SIN = Math.sin(Math.PI / 4), COS = Math.cos(Math.PI / 4);

  // the page's own copies of the modules (Vite serves them with a version tag; a copy
  // imported under another URL would be a second, unused instance)
  const loaded = performance.getEntriesByType("resource").map((e) => e.name);
  const find = (re) => loaded.find((n) => re.test(n));
  const THREE = await import(find(/deps\/three\.js/));
  const PX = await import(find(/\/src\/view3d\/yard\/pixel\.ts/));
  const W = await import(find(/\/src\/view3d\/yard\/world\.ts/));

  // the island's pixel pass, caught drawing a frame: it knows the renderer and the scene
  let grab = null;
  const draw = PX.PixelPass.prototype.draw;
  if (!PX.PixelPass.prototype.__mapShot) {
    PX.PixelPass.prototype.draw = function (scene, camera, w, h, clear) {
      grab = { pass: this, scene };
      return draw.call(this, scene, camera, w, h, clear);
    };
    PX.PixelPass.prototype.__mapShot = true;
  }
  const until = async (ok) => {
    for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => requestAnimationFrame(r));
  };

  window.MAP_VIEWS = MAP_VIEWS;
  window.mapRender = async (v) => {
    await until(() => grab);
    if (!grab) throw new Error("no island picture: stand on the island");
    const { pass, scene } = grab, renderer = pass.renderer;
    if (v.time !== undefined) {
      GAME._yard.setTime(v.time);
      for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));
    }
    const tw = Math.round((v.x1 - v.x0) * TEXELS), th = Math.round((v.y1 - v.y0) * TEXELS);
    const k = v.px / TEXELS;
    const cx = (v.x0 + v.x1) / 2, cy = (v.y0 + v.y1) / 2;

    const cam = new THREE.OrthographicCamera(-(v.x1 - v.x0) / 2, (v.x1 - v.x0) / 2, ((v.y1 - v.y0) / 2) * SIN, (-(v.y1 - v.y0) / 2) * SIN, -200, 400);
    const eye = v.eye ?? EYE;
    cam.position.set(cx, eye * SIN, cy + eye * COS);
    cam.up.set(0, 1, 0);
    cam.lookAt(cx, 0, cy);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();

    // what to hide: the house, the player (whatever stands just where the game says they are: the
    // 3D figure, or the 2D view's sprite card and its shadow), sprites, the sky
    const undo = [];
    const d = GAME._dbg(), px = d.x / 32, pz = d.y / 32;
    const at = new THREE.Vector3();
    scene.traverse((o) => {
      if (!o.visible || o === scene) return;
      o.getWorldPosition(at);
      const player = !o.isLight && (o.position.x !== 0 || o.position.z !== 0) && Math.abs(at.x - px) < 0.6 && at.z - pz > -0.6 && at.z - pz < 1.2;
      // (and passing effects laid on the water or the ground: ripple rings, foam, smoke; see-through, writing no depth)
      const fx = o.isMesh && !Array.isArray(o.material) && o.material.transparent && o.material.depthWrite === false;
      if (o.name === "house" || o.name === "sky" || o.name === "far" || o.isSprite || o.isPoints || fx || player) {
        o.visible = false;
        undo.push(() => (o.visible = true));
      }
    });
    const turf = scene.getObjectByName("grass");
    if (turf) {
      const n = turf.count;
      turf.count = Math.floor(n * 0.3);
      undo.push(() => (turf.count = n));
    }
    if (scene.fog) {
      const [n, f] = [scene.fog.near, scene.fog.far];
      scene.fog.near = 1e4;
      scene.fog.far = 2e4;
      undo.push(() => ((scene.fog.near = n), (scene.fog.far = f)));
    }
    const hole = W.shared.uHole.value.z;
    W.shared.uHole.value.z = 0;
    undo.push(() => (W.shared.uHole.value.z = hole));
    // the sun's shadows over the whole view, not just round the player
    let sun = null;
    scene.traverse((o) => {
      if (o.isDirectionalLight && o.castShadow) sun = o;
    });
    if (sun) {
      const sc = sun.shadow.camera, was = [sc.left, sc.right, sc.top, sc.bottom, sc.far, sun.position.clone(), sun.target.position.clone(), sun.shadow.mapSize.x];
      const dir = sun.position.clone().sub(sun.target.position).normalize();
      const r = Math.hypot(v.x1 - v.x0, v.y1 - v.y0) / 2 + 4;
      sun.target.position.set(cx, 0, cy + 1);
      sun.target.updateMatrixWorld();
      sun.position.copy(sun.target.position).addScaledVector(dir, r + 40);
      sun.updateMatrixWorld();
      [sc.left, sc.right, sc.top, sc.bottom, sc.far] = [-r, r, r, -r, 2 * r + 120];
      sc.updateProjectionMatrix();
      sun.shadow.mapSize.set(4096, 4096);
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
      undo.push(() => {
        [sc.left, sc.right, sc.top, sc.bottom, sc.far] = was;
        sc.updateProjectionMatrix();
        sun.position.copy(was[5]);
        sun.target.position.copy(was[6]);
        sun.shadow.mapSize.set(was[7], was[7]);
        sun.shadow.map?.dispose();
        sun.shadow.map = null;
      });
    }

    const ratio = renderer.getPixelRatio(), size = renderer.getSize(new THREE.Vector2());
    renderer.setPixelRatio(1);
    renderer.setSize(tw * k, th * k, false);
    pass.draw(scene, cam, tw, th, 0x1b5f8f);
    pass.present(k, new THREE.Vector2(), 1);
    const url = renderer.domElement.toDataURL("image/png");
    renderer.setPixelRatio(ratio);
    renderer.setSize(size.x, size.y, false);
    undo.reverse().forEach((f) => f());
    return url;
  };
  window.mapSave = async (name) => {
    const a = document.createElement("a");
    a.href = await window.mapRender(MAP_VIEWS[name]);
    a.download = name + ".png";
    a.click();
  };
  return "island camera on";
})();
