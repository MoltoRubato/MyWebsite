/* ============================================================
   POOL 3D — the real-time renderer. It draws; it never decides.
   pool.ts keeps running the 2D physics / rules / AI in table px
   and hands this module a snapshot every frame. Everything here
   (rolling spin, pocket drops, the return tray, the cue stroke,
   camera moves) is presentation layered on that snapshot.

   Loaded with a dynamic import when the pool overlay opens, so
   three.js stays out of the main bundle.
   ============================================================ */
import {
  ACESFilmicToneMapping,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  Group,
  HemisphereLight,
  Material,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  Plane,
  PlaneGeometry,
  PMREMGenerator,
  Quaternion,
  Raycaster,
  RingGeometry,
  Scene,
  SphereGeometry,
  SpotLight,
  SRGBColorSpace,
  Texture,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import { lampRoom } from "./environment";
import { buildTable, RAIL_TOP, TRAY_BALL_Y, TRAY_GAP, TRAY_HOOD_U, type TableGeo } from "./table";
import { ballTexture, blobTexture, fadeTexture, woodTexture } from "./textures";
import { createNoise2D } from "simplex-noise";

const shakeNoise = createNoise2D();

export type { TableGeo };

export interface BallLike {
  id: number;
  x: number;
  y: number;
  out: boolean;
  px?: number;
  py?: number;
}
export interface PoolView {
  /** bumps whenever the set of balls is replaced (new rack, new trick layout) */
  rack: number;
  balls: readonly BallLike[];
  /** physics is advancing this frame — balls that move are rolling */
  rolling: boolean;
  /** phone layout: long axis of the table runs up the screen */
  portrait: boolean;
  /** cue ball is in hand (held just above the cloth) */
  lifted: boolean;
  /** the player's cue + aim guide */
  aim: { angle: number; power: number } | null;
  guide: { x: number; y: number; ball: { x: number; y: number } | null; nx?: boolean } | null;
  /** a stroke in progress, either side: pull back (0..1), then hit (0..1) */
  strike: { angle: number; power: number; pull: number; hit: number } | null;
  /** pocket index to ring (trick shots), or -1 */
  target: number;
}
export interface PoolRenderer {
  frame(view: PoolView, dt: number): void;
  /** client px → table px, by casting onto the plane the ball centres live on */
  toTable(clientX: number, clientY: number): { x: number; y: number } | null;
  toClient(x: number, y: number): { x: number; y: number } | null;
  /** the cue ball has just been struck */
  launched(power: number, isBreak: boolean): void;
  dispose(): void;
}
export interface RendererOpts {
  /** a returned ball has rolled up against the ones already in the tray */
  onTrayClack?: () => void;
}

const FOV = 30;
const TILT = (9.5 * Math.PI) / 180;
const CUE_LEN = 330;
const EXPOSURE = 0.72;
const DEG = Math.PI / 180;

const easeOut = (k: number): number => 1 - Math.pow(1 - k, 3);
const easeInOut = (k: number): number => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
const clamp01 = (k: number): number => Math.max(0, Math.min(1, k));
const lerp = (a: number, b: number, k: number): number => a + (b - a) * k;

type BState = "hidden" | "enter" | "table" | "drop" | "tray";
interface BallVis {
  id: number;
  group: Group;
  mesh: Mesh;
  blob: Mesh;
  blobMat: MeshBasicMaterial;
  state: BState;
  t: number; // seconds in the current state
  delay: number;
  wx: number;
  wz: number;
  lift: number;
  fx: number; // drop: where it left the cloth
  fz: number;
  hole: number;
  u: number; // tray: position along the channel
  uTo: number;
  seen: boolean;
}

export function createPoolRenderer(stage: HTMLElement, geo: TableGeo, opts: RendererOpts = {}): PoolRenderer {
  const R = geo.R;
  const OX = geo.CW / 2, OZ = geo.CH / 2;
  const HX = (geo.railR - geo.railL) / 2, HZ = (geo.railB - geo.railT) / 2;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------- renderer ---------- */
  const canvas = document.createElement("canvas");
  canvas.className = "pl-gl";
  const gl = canvas.getContext("webgl2", { antialias: true, alpha: false, powerPreference: "high-performance" });
  if (!gl) throw new Error("WebGL2 unavailable");
  const renderer = new WebGLRenderer({ canvas, context: gl, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  stage.appendChild(canvas);

  const scene = new Scene();
  scene.background = new Color("#06080c");
  const pmrem = new PMREMGenerator(renderer);
  const room = lampRoom();
  const envRT = pmrem.fromScene(room.scene, 0.025);
  scene.environment = envRT.texture;
  scene.environmentIntensity = 1;
  room.dispose();
  pmrem.dispose();

  const camera = new PerspectiveCamera(FOV, 1.6, 40, 6000);
  const probe = new PerspectiveCamera(FOV, 1.6, 40, 6000);

  const geoms: BufferGeometry[] = [];
  const mats: Material[] = [];
  const texs: Texture[] = [];
  const G = <T extends BufferGeometry>(g: T): T => (geoms.push(g), g);
  const M = <T extends Material>(m: T): T => (mats.push(m), m);
  const T = <X extends Texture>(t: X): X => (texs.push(t), t);

  /* ---------- lights: one warm lamp over the table, a cool rim, soft fill ---------- */
  const rig = new Group();
  scene.add(rig);
  // Where the key hangs matters: seen from the camera, a flat glossy surface
  // mirrors one spot of the ceiling. At (-330, 600, -300) that spot falls on
  // the cloth (too rough to glare) rather than on a lacquered rail.
  const key = new SpotLight(new Color("#fff0d8"), 1.2e6, 0, 0.74, 0.9, 2);
  key.position.set(-330, 600, -300);
  key.target.position.set(0, 0, 14);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.near = 240;
  key.shadow.camera.far = 1300;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.5;
  key.shadow.radius = 4.5;
  rig.add(key, key.target);
  const lamp = new SpotLight(new Color("#ffe6bd"), 1.45e6, 0, 0.52, 1, 2);
  lamp.position.set(0, 760, 0);
  lamp.target.position.set(0, 0, 0);
  rig.add(lamp, lamp.target);
  const rim = new DirectionalLight(new Color("#8fb0ff"), 0.45);
  rim.position.set(420, 260, 520);
  rig.add(rim);
  scene.add(new HemisphereLight(new Color("#fff1dc"), new Color("#1c130d"), 0.5));

  /* ---------- table ---------- */
  const table = buildTable(geo, aniso);
  scene.add(table.group);

  /* ---------- balls ---------- */
  const sphere = G(new SphereGeometry(R, 48, 32));
  const blobGeo = G(new PlaneGeometry(1, 1));
  blobGeo.rotateX(-Math.PI / 2);
  const blobTex = T(blobTexture());
  const vis: BallVis[] = [];
  for (let id = 0; id < 16; id++) {
    const tex = T(ballTexture(id, geo.colors[id] ?? "#ffffff", aniso));
    const mat = M(
      new MeshPhysicalMaterial({ map: tex, roughness: 0.16, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.035, envMapIntensity: 1.05, specularIntensity: 1 }),
    );
    const mesh = new Mesh(sphere, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const group = new Group();
    group.add(mesh);
    group.visible = false;
    scene.add(group);
    const blobMat = M(new MeshBasicMaterial({ map: blobTex, transparent: true, depthWrite: false, opacity: 0.6, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }));
    const blob = new Mesh(blobGeo, blobMat);
    blob.visible = false;
    blob.renderOrder = 1;
    scene.add(blob);
    vis.push({ id, group, mesh, blob, blobMat, state: "hidden", t: 0, delay: 0, wx: 0, wz: 0, lift: 0, fx: 0, fz: 0, hole: 0, u: 0, uTo: 0, seen: false });
  }
  let trayOrder: number[] = [];

  /* ---------- cue ---------- */
  const cuePivot = new Group(), cueTilt = new Group(), cueStick = new Group();
  cuePivot.add(cueTilt);
  cueTilt.add(cueStick);
  cuePivot.visible = false;
  scene.add(cuePivot);
  const cueMats: (MeshStandardMaterial | MeshPhysicalMaterial)[] = [];
  {
    const maple = T(woodTexture("#e6c88f", 21, aniso, 0.45));
    maple.repeat.set(1, 1);
    const rose = T(woodTexture("#3a1c12", 31, aniso, 0.9));
    const CM = <X extends MeshStandardMaterial | MeshPhysicalMaterial>(m: X): X => {
      m.transparent = true;
      cueMats.push(m);
      mats.push(m);
      return m;
    };
    const tipM = CM(new MeshStandardMaterial({ color: new Color("#4d86a8"), roughness: 1 }));
    const ivoryM = CM(new MeshPhysicalMaterial({ color: new Color("#f3eddc"), roughness: 0.3, clearcoat: 0.6 }));
    const shaftM = CM(new MeshPhysicalMaterial({ map: maple, roughness: 0.42, clearcoat: 0.5, clearcoatRoughness: 0.25 }));
    const brassM = CM(new MeshStandardMaterial({ color: new Color("#c9a25a"), metalness: 1, roughness: 0.3 }));
    const buttM = CM(new MeshPhysicalMaterial({ map: rose, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.12 }));
    const wrapM = CM(new MeshStandardMaterial({ color: new Color("#16171b"), roughness: 0.95 }));
    const rubberM = CM(new MeshStandardMaterial({ color: new Color("#0e0e10"), roughness: 0.8 }));
    // [from, to, radius at from, radius at to, material] measured back from the tip
    const parts: [number, number, number, number, Material][] = [
      [0, 2.4, 2.15, 2.3, tipM],
      [2.4, 9.5, 2.3, 2.4, ivoryM],
      [9.5, 168, 2.4, 3.65, shaftM],
      [168, 174, 3.8, 3.8, brassM],
      [174, 246, 3.75, 4.6, buttM],
      [246, 249, 4.75, 4.75, brassM],
      [249, 302, 4.6, 5.0, wrapM],
      [302, 305, 5.15, 5.15, brassM],
      [305, 324, 5.0, 5.2, buttM],
      [324, CUE_LEN, 5.2, 4.5, rubberM],
    ];
    for (const [a, b, ra, rb, m] of parts) {
      const g = G(new CylinderGeometry(rb, ra, b - a, 24, 1, false));
      g.rotateZ(Math.PI / 2);
      const mesh = new Mesh(g, m);
      mesh.position.x = -(a + b) / 2;
      mesh.castShadow = true;
      cueStick.add(mesh);
    }
  }

  /* ---------- overlays: aim guide, ghost ball, power arc, markers ---------- */
  const hud = new Group();
  scene.add(hud);
  const hudMat = (color: string, opacity: number, alphaMap?: Texture): MeshBasicMaterial => {
    const m = M(new MeshBasicMaterial({ color: new Color(color), transparent: true, opacity, depthWrite: false, toneMapped: false, side: DoubleSide }));
    if (alphaMap) m.alphaMap = alphaMap;
    return m;
  };
  const ribbonGeo = G(new PlaneGeometry(1, 1));
  ribbonGeo.translate(0.5, 0, 0);
  ribbonGeo.rotateX(-Math.PI / 2);
  const fadeTex = T(fadeTexture());
  const mkRibbon = (mat: MeshBasicMaterial): Mesh => {
    const m = new Mesh(ribbonGeo, mat);
    m.visible = false;
    m.renderOrder = 3;
    hud.add(m);
    return m;
  };
  const aimLine = mkRibbon(hudMat("#fbf6e9", 0.86));
  const objLine = mkRibbon(hudMat("#f0b04a", 0.95, fadeTex));
  const cueLine = mkRibbon(hudMat("#fbf6e9", 0.55, fadeTex));
  const flat = <X extends BufferGeometry>(g: X): X => {
    g.rotateX(-Math.PI / 2);
    return G(g);
  };
  const ghostRing = new Mesh(flat(new RingGeometry(R - 1.5, R, 56)), hudMat("#fbf6e9", 0.92));
  const ghostBall = new Mesh(sphere, M(new MeshBasicMaterial({ color: new Color("#ffffff"), transparent: true, opacity: 0.13, depthWrite: false, toneMapped: false })));
  const powerTrack = new Mesh(flat(new RingGeometry(R + 5.5, R + 8.2, 60, 1, 214 * DEG, 292 * DEG)), hudMat("#0b0f14", 0.45));
  const powerGeo = flat(new RingGeometry(R + 5.5, R + 8.2, 60, 1, 214 * DEG, 292 * DEG));
  const powerMat = hudMat("#7dd98a", 0.95);
  const powerFill = new Mesh(powerGeo, powerMat);
  const handRing = new Mesh(flat(new RingGeometry(R + 3.2, R + 4.8, 56)), hudMat("#fbf6e9", 0.7));
  const targetRing = new Mesh(flat(new RingGeometry(22.5, 25.5, 64)), hudMat("#f2b24c", 0.95));
  const targetGlow = new Mesh(flat(new RingGeometry(25.5, 31, 64)), hudMat("#f2b24c", 0.22));
  for (const m of [ghostRing, ghostBall, powerTrack, powerFill, handRing, targetRing, targetGlow]) {
    m.visible = false;
    m.renderOrder = 3;
    hud.add(m);
  }
  const C_LOW = new Color("#7dd98a"), C_MID = new Color("#ffc44d"), C_HIGH = new Color("#ff5a3c");

  /* ---------- camera rig ---------- */
  let phi = 0, phiFrom = 0, phiTo = 0, phiK = 1;
  let portrait = false;
  let introK = reduced ? 1 : 0;
  let fadeK = 0; // lamp warming up
  let fitDist = 1200, fitTx = 0, fitTz = 0;
  let fitKey = "";
  let trauma = 0, kickT = -1, kickAmt = 0;
  let time = 0;
  const pts: Vector3[] = [];
  for (let i = 0; i < 8; i++) pts.push(new Vector3());
  const v3 = new Vector3();

  function fit(aspect: number, ph: number, tilt: number): void {
    const m = 20;
    let x0 = -OX - m, x1 = OX + m, z0 = -OZ - m, z1 = OZ + m;
    if (portrait) x0 -= TRAY_GAP * 2;
    else z1 += TRAY_GAP * 2;
    let n = 0;
    for (const x of [x0, x1]) for (const z of [z0, z1]) for (const y of [0, 20]) pts[n++].set(x, y, z);
    probe.aspect = aspect;
    probe.updateProjectionMatrix();
    const hx = -Math.sin(ph), hz = Math.cos(ph), st = Math.sin(tilt), ct = Math.cos(tilt);
    let tx = (x0 + x1) / 2, tz = (z0 + z1) / 2, dist = 1200;
    const ext = [0, 0, 0, 0];
    const measure = (d: number): void => {
      probe.position.set(tx + hx * st * d, ct * d, tz + hz * st * d);
      probe.lookAt(tx, 0, tz);
      probe.updateMatrixWorld();
      ext[0] = ext[2] = Infinity;
      ext[1] = ext[3] = -Infinity;
      for (const p of pts) {
        v3.copy(p).project(probe);
        ext[0] = Math.min(ext[0], v3.x);
        ext[1] = Math.max(ext[1], v3.x);
        ext[2] = Math.min(ext[2], v3.y);
        ext[3] = Math.max(ext[3], v3.y);
      }
    };
    for (let it = 0; it < 4; it++) {
      let lo = 150, hi = 9000;
      for (let i = 0; i < 24; i++) {
        const mid = (lo + hi) / 2;
        measure(mid);
        if ((ext[1] - ext[0]) / 2 > 1 || (ext[3] - ext[2]) / 2 > 1) lo = mid;
        else hi = mid;
      }
      dist = hi;
      measure(dist);
      const half = Math.tan((FOV * DEG) / 2) * dist;
      const sx = ((ext[0] + ext[1]) / 2) * half * aspect, sy = (((ext[2] + ext[3]) / 2) * half) / ct;
      tx += Math.cos(ph) * sx + Math.sin(ph) * sy;
      tz += Math.sin(ph) * sx - Math.cos(ph) * sy;
    }
    fitDist = dist;
    fitTx = tx;
    fitTz = tz;
  }

  let cssW = 0, cssH = 0, sized = false;
  function resize(): void {
    const w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h || (w === cssW && h === cssH)) return;
    cssW = w;
    cssH = h;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    sized = true;
    dirty = true;
  }
  const ro = new ResizeObserver(resize);
  ro.observe(stage);

  function placeCamera(dt: number): boolean {
    let busy = false;
    if (phiK < 1) {
      phiK = Math.min(1, phiK + dt / 0.7);
      phi = lerp(phiFrom, phiTo, easeInOut(phiK));
      busy = true;
    }
    if (introK < 1) {
      introK = Math.min(1, introK + dt / 1.15);
      busy = true;
    }
    if (fadeK < 1) {
      fadeK = Math.min(1, fadeK + dt / (reduced ? 0.25 : 0.8));
      busy = true;
    }
    const e = easeOut(introK);
    const tilt = TILT * (0.45 + 0.55 * e);
    const key2 = `${cssW}x${cssH}|${phi.toFixed(4)}|${tilt.toFixed(4)}|${portrait ? 1 : 0}`;
    if (key2 !== fitKey) {
      fit(camera.aspect, phi, tilt);
      fitKey = key2;
    }
    let dist = fitDist * (1 + 0.075 * (1 - e));
    // break: a quick push-in that settles, plus a little noise-driven shake
    let sx = 0, sy = 0;
    if (kickT >= 0) {
      kickT += dt;
      const k = kickT / 0.085;
      dist *= 1 - kickAmt * 0.02 * k * Math.exp(1 - k);
      if (kickT > 0.9) kickT = -1;
      busy = true;
    }
    if (trauma > 0) {
      const a = trauma * trauma * 4.2;
      sx = a * shakeNoise(time * 17, 0.3);
      sy = a * shakeNoise(time * 17, 7.9);
      trauma = Math.max(0, trauma - dt * 1.9);
      busy = true;
    }
    const hx = -Math.sin(phi), hz = Math.cos(phi), st = Math.sin(tilt), ct = Math.cos(tilt);
    const rx = Math.cos(phi), rz = Math.sin(phi); // screen-right on the floor
    const tx = fitTx + rx * sx - hx * sy, tz = fitTz + rz * sx - hz * sy;
    camera.position.set(tx + hx * st * dist, ct * dist, tz + hz * st * dist);
    camera.lookAt(tx, 0, tz);
    camera.updateMatrixWorld();
    rig.rotation.y = -phi;
    scene.environmentRotation.y = -phi;
    renderer.toneMappingExposure = EXPOSURE * (0.3 + 0.7 * easeOut(fadeK));
    return busy;
  }

  /* ---------- balls ---------- */
  const qd = new Quaternion(), axis = new Vector3();
  function roll(b: BallVis, dx: number, dz: number): void {
    const d = Math.hypot(dx, dz);
    if (d < 1e-5 || d > 90) return;
    axis.set(dz / d, 0, -dx / d);
    qd.setFromAxisAngle(axis, d / R);
    b.mesh.quaternion.premultiply(qd);
  }
  const qa = new Quaternion(), qb = new Quaternion();
  const X_AXIS = new Vector3(1, 0, 0), Y_AXIS = new Vector3(0, 1, 0), Z_AXIS = new Vector3(0, 0, 1);
  /** number disc up and readable for the current camera, with a little natural scatter */
  function faceUp(b: BallVis, seed: number): void {
    const r1 = Math.sin(seed * 12.9898) * 43758.5453, r2 = Math.sin(seed * 78.233) * 12543.123, r3 = Math.sin(seed * 39.425) * 3141.59;
    const f = (v: number): number => v - Math.floor(v) - 0.5;
    b.mesh.quaternion.setFromAxisAngle(X_AXIS, -Math.PI / 2 + f(r1) * 0.42);
    qa.setFromAxisAngle(Z_AXIS, f(r2) * 0.42);
    qb.setFromAxisAngle(Y_AXIS, -phiTo + f(r3) * 0.5);
    b.mesh.quaternion.premultiply(qa).premultiply(qb);
  }
  const trayPos = new Vector3();
  function trayWorld(u: number): Vector3 {
    return table.tray.localToWorld(trayPos.set(u, TRAY_BALL_Y, 0));
  }
  function reslot(): void {
    trayOrder.forEach((id, i) => {
      vis[id].uTo = table.traySlotU(i);
    });
  }
  let lastRack = -1;

  function syncBalls(view: PoolView, dt: number): boolean {
    let busy = false;
    if (view.rack !== lastRack) {
      lastRack = view.rack;
      trayOrder = [];
      for (const b of vis) {
        b.state = "hidden";
        b.seen = false;
        b.lift = 0;
      }
      view.balls.forEach((s, i) => {
        const b = vis[s.id];
        if (!b || s.out) return;
        b.state = "enter";
        b.t = 0;
        b.delay = reduced ? 0 : i * 0.024;
        b.wx = s.x - OX;
        b.wz = s.y - OZ;
        faceUp(b, s.id + view.rack * 17.3);
      });
    }
    for (const b of vis) b.seen = false;
    for (const s of view.balls) {
      const b = vis[s.id];
      if (!b) continue;
      b.seen = true;
      const nx = s.x - OX, nz = s.y - OZ;
      switch (b.state) {
        case "table":
        case "enter":
          if (s.out) {
            // potted: remember where it left the cloth and which hole it is falling into
            b.state = "drop";
            b.t = 0;
            b.fx = b.wx;
            b.fz = b.wz;
            let best = 0, bd = Infinity;
            geo.pockets.forEach((p, i) => {
              const d = Math.hypot((s.px ?? s.x) - p.x, (s.py ?? s.y) - p.y);
              if (d < bd) {
                bd = d;
                best = i;
              }
            });
            b.hole = best;
          } else {
            if (view.rolling && b.state === "table") roll(b, nx - b.wx, nz - b.wz);
            b.wx = nx;
            b.wz = nz;
          }
          break;
        case "hidden":
        case "tray":
          if (!s.out) {
            // re-spotted (cue ball after a scratch, or the 8 after an illegal break pot)
            const i = trayOrder.indexOf(b.id);
            if (i >= 0) {
              trayOrder.splice(i, 1);
              reslot();
            }
            b.state = "enter";
            b.t = 0;
            b.delay = 0;
            b.wx = nx;
            b.wz = nz;
            faceUp(b, b.id + time);
          }
          break;
        case "drop":
          break; // let the fall finish before anything else happens to it
      }
    }
    for (const b of vis) {
      if (!b.seen && b.state !== "hidden") b.state = "hidden";
      b.t += dt;
      const g = b.group;
      switch (b.state) {
        case "hidden":
          g.visible = false;
          b.blob.visible = false;
          break;
        case "enter": {
          const k = clamp01((b.t - b.delay) / 0.38);
          if (b.t < b.delay) {
            g.visible = false;
            b.blob.visible = false;
          } else {
            const e = reduced ? 1 : easeOut(k);
            g.visible = true;
            g.position.set(b.wx, R + (1 - e) * 26, b.wz);
            g.scale.setScalar(0.82 + 0.18 * e);
            b.blob.visible = true;
            b.blob.position.set(b.wx, 0.06, b.wz);
            b.blob.scale.setScalar(R * (3.4 - 0.8 * e));
            b.blobMat.opacity = 0.62 * e;
          }
          if (k >= 1) b.state = "table";
          busy = true;
          break;
        }
        case "table": {
          const want = b.id === 0 && view.lifted ? 7 : 0;
          if (Math.abs(want - b.lift) > 0.02) {
            b.lift += (want - b.lift) * (reduced ? 1 : 1 - Math.exp(-dt * 16));
            busy = true;
          } else b.lift = want;
          g.visible = true;
          g.scale.setScalar(1);
          g.position.set(b.wx, R + b.lift, b.wz);
          b.blob.visible = true;
          b.blob.position.set(b.wx, 0.06, b.wz);
          b.blob.scale.setScalar(R * (2.6 + b.lift * 0.12));
          b.blobMat.opacity = 0.62 - b.lift * 0.03;
          break;
        }
        case "drop": {
          const D = 0.44, k = clamp01(b.t / D);
          const h = table.holes[b.hole];
          const e = easeOut(clamp01(k / 0.6));
          const x = lerp(b.fx, h.x, e), z = lerp(b.fz, h.z, e);
          roll(b, x - g.position.x, z - g.position.z);
          g.visible = true;
          g.position.set(x, R - 40 * k * k, z);
          b.blob.visible = k < 0.3;
          b.blobMat.opacity = 0.62 * (1 - k / 0.3);
          if (k >= 1) {
            g.visible = false;
            b.blob.visible = false;
            const s = view.balls.find((q) => q.id === b.id);
            if (s && !s.out) {
              b.state = "enter";
              b.t = 0;
              b.delay = 0;
              b.wx = s.x - OX;
              b.wz = s.y - OZ;
              faceUp(b, b.id + time);
            } else if (b.id === 0) {
              b.state = "hidden";
            } else {
              b.state = "tray";
              b.t = 0;
              b.delay = reduced ? 0 : 0.22;
              b.u = TRAY_HOOD_U;
              trayOrder.push(b.id);
              reslot();
              if (reduced) b.u = b.uTo;
            }
          }
          busy = true;
          break;
        }
        case "tray": {
          b.blob.visible = false;
          if (b.t < b.delay) {
            g.visible = false;
            busy = true;
            break;
          }
          const d = b.uTo - b.u;
          if (Math.abs(d) > 0.01) {
            const stepU = Math.min(Math.max(Math.abs(d) * 5.5, 60), 540) * dt;
            const before = trayWorld(b.u).clone();
            if (Math.abs(d) <= stepU) {
              b.u = b.uTo;
              if (trayOrder.indexOf(b.id) > 0) opts.onTrayClack?.();
            } else b.u += Math.sign(d) * stepU;
            const after = trayWorld(b.u);
            roll(b, after.x - before.x, after.z - before.z);
            busy = true;
          }
          g.visible = true;
          g.scale.setScalar(1);
          g.position.copy(trayWorld(b.u));
          break;
        }
      }
    }
    return busy;
  }

  /* ---------- cue + guide ---------- */
  let cueAlpha = 0, cueShown = 0;
  let cueElev = 4 * DEG;
  let follow: { t: number; angle: number; ox: number; oz: number } | null = null;
  let lastCue = { x: 0, z: 0, angle: 0 };
  function elevationFor(ox: number, oz: number, angle: number, gap: number): number {
    const dx = -Math.cos(angle), dz = -Math.sin(angle);
    let s = Infinity;
    if (dx > 1e-6) s = Math.min(s, (HX - ox) / dx);
    else if (dx < -1e-6) s = Math.min(s, (-HX - ox) / dx);
    if (dz > 1e-6) s = Math.min(s, (HZ - oz) / dz);
    else if (dz < -1e-6) s = Math.min(s, (-HZ - oz) / dz);
    s = Math.max(s, gap);
    if (s > gap + CUE_LEN) return 4 * DEG;
    return Math.max(4 * DEG, Math.asin(Math.min(0.56, (RAIL_TOP + 5.8 - R) / s)));
  }
  function setRibbon(m: Mesh, x: number, z: number, angle: number, len: number, w: number): void {
    m.visible = len > 0.5;
    m.position.set(x, R, z);
    m.rotation.y = -angle;
    m.scale.set(Math.max(0.001, len), 1, w);
  }

  function syncCue(view: PoolView, dt: number): boolean {
    let busy = false;
    const cb = view.balls.find((b) => b.id === 0);
    const cv = vis[0];
    const onTable = !!cb && !cb.out && (cv.state === "table" || cv.state === "enter");
    let want = 0, gap = R + 5, angle = lastCue.angle, ox = lastCue.x, oz = lastCue.z, lift = 0, back = 0;
    if (view.strike && onTable) {
      const s = view.strike;
      const pulled = R + 4 + s.power * 60;
      gap = lerp(lerp(R + 6, pulled, easeOut(s.pull)), R - 1, s.hit * s.hit);
      angle = s.angle;
      ox = cv.wx;
      oz = cv.wz;
      want = 1;
      follow = null;
      busy = true;
    } else if (follow) {
      follow.t += dt;
      const t = follow.t;
      angle = follow.angle;
      ox = follow.ox;
      oz = follow.oz;
      gap = R - 1 - 13 * easeOut(clamp01(t / 0.13));
      const outK = clamp01((t - 0.16) / 0.3);
      back = outK * outK * 46;
      lift = outK * outK * 20;
      want = 1 - outK;
      cueAlpha = want;
      if (outK >= 1) follow = null;
      busy = true;
    } else if (view.aim && onTable && cv.state === "table") {
      angle = view.aim.angle;
      ox = cv.wx;
      oz = cv.wz;
      gap = R + 4 + view.aim.power * 60;
      want = 1;
    }
    if (!follow && cueAlpha !== want) {
      const sp = dt / (want > cueAlpha ? 0.2 : 0.16);
      cueAlpha = reduced ? want : want > cueAlpha ? Math.min(want, cueAlpha + sp) : Math.max(want, cueAlpha - sp);
      busy = true;
    }
    lastCue = { x: ox, z: oz, angle };
    cuePivot.visible = cueAlpha > 0.002;
    if (cuePivot.visible) {
      const wantElev = elevationFor(ox, oz, angle, Math.max(gap, R + 4));
      if (Math.abs(wantElev - cueElev) > 0.0015 && cueShown > 0) {
        cueElev += (wantElev - cueElev) * (1 - Math.exp(-dt * 18));
        busy = true;
      } else cueElev = wantElev;
      cuePivot.position.set(ox, R + lift, oz);
      cuePivot.rotation.y = -angle;
      cueTilt.rotation.z = -cueElev;
      cueStick.position.x = -(gap + back);
      if (cueAlpha !== cueShown) {
        for (const m of cueMats) m.opacity = cueAlpha;
        // the stick's shadow leaves with it instead of lingering under a ghost
        const cast = cueAlpha > 0.5;
        cueStick.children.forEach((c) => (c.castShadow = cast));
      }
    }
    cueShown = cueAlpha;

    /* guide */
    const px = cssW ? fitDist * 2 * Math.tan((FOV * DEG) / 2) / cssH : 1; // world units per css px
    const lw = Math.max(1.1, 1.7 * px);
    const showGuide = !!view.aim && !!view.guide && onTable && cv.state === "table" && !view.strike;
    aimLine.visible = objLine.visible = cueLine.visible = ghostRing.visible = ghostBall.visible = false;
    if (showGuide && view.guide && view.aim) {
      const gx = view.guide.x - OX, gz = view.guide.y - OZ;
      const a = view.aim.angle, dx = Math.cos(a), dz = Math.sin(a);
      const len = Math.hypot(gx - cv.wx, gz - cv.wz);
      setRibbon(aimLine, cv.wx + dx * (R + 3), cv.wz + dz * (R + 3), a, len - 2 * R - 3, lw);
      ghostRing.visible = ghostBall.visible = true;
      ghostRing.position.set(gx, R, gz);
      ghostBall.position.set(gx, R, gz);
      const t = view.guide.ball;
      if (t) {
        const tx = t.x - OX, tz = t.y - OZ;
        const nx = (tx - gx) / (2 * R), nz = (tz - gz) / (2 * R);
        const na = Math.atan2(nz, nx);
        setRibbon(objLine, tx + nx * (R + 2), tz + nz * (R + 2), na, 58, lw);
        // where the cue ball heads after contact: along the tangent, longer for thinner cuts
        const dot = dx * nx + dz * nz;
        const ex = dx - dot * nx, ez = dz - dot * nz, el = Math.hypot(ex, ez);
        if (el > 0.06) setRibbon(cueLine, gx + (ex / el) * (R + 2), gz + (ez / el) * (R + 2), Math.atan2(ez, ex), 20 + 44 * el, lw * 0.85);
      } else if (view.guide.nx !== undefined) {
        const rx = view.guide.nx ? -dx : dx, rz = view.guide.nx ? dz : -dz;
        setRibbon(cueLine, gx + rx * (R + 2), gz + rz * (R + 2), Math.atan2(rz, rx), 74, lw * 0.85);
      }
    }
    const showPower = showGuide && !!view.aim && view.aim.power > 0.012;
    powerTrack.visible = powerFill.visible = showPower;
    if (showPower && view.aim) {
      const p = clamp01(view.aim.power);
      for (const m of [powerTrack, powerFill]) {
        m.position.set(cv.wx, R, cv.wz);
        m.rotation.y = -view.aim.angle;
      }
      powerGeo.setDrawRange(0, Math.max(1, Math.round(p * 60)) * 6);
      if (p < 0.55) powerMat.color.lerpColors(C_LOW, C_MID, p / 0.55);
      else powerMat.color.lerpColors(C_MID, C_HIGH, (p - 0.55) / 0.45);
    }
    handRing.visible = view.lifted && onTable;
    if (handRing.visible) handRing.position.set(cv.wx, 0.3, cv.wz);
    targetRing.visible = targetGlow.visible = view.target >= 0 && view.target < table.holes.length;
    if (targetRing.visible) {
      const h = table.holes[view.target];
      targetRing.position.set(h.x, RAIL_TOP + 2.4, h.z);
      targetGlow.position.set(h.x, RAIL_TOP + 2.3, h.z);
    }
    return busy;
  }

  /* ---------- frame ---------- */
  let dirty = true, lastSig = NaN, ready = false, dead = false;
  function signature(v: PoolView): number {
    let s = v.rack * 7.13 + (v.portrait ? 1.7 : 0) + (v.lifted ? 2.9 : 0) + v.target * 3.7;
    for (const b of v.balls) s += b.x * 1.31 + b.y * 2.17 + (b.out ? 13.7 * (b.id + 1) : 0);
    if (v.aim) s += 1000 + v.aim.angle * 57.3 + v.aim.power * 91;
    if (v.guide) s += v.guide.x * 0.71 + v.guide.y * 0.37;
    return s;
  }

  function frame(view: PoolView, dt: number): void {
    if (dead) return;
    if (!sized) {
      resize();
      if (!sized) return;
    }
    time += dt;
    if (view.portrait !== portrait) {
      portrait = view.portrait;
      phiFrom = phi;
      phiTo = portrait ? Math.PI / 2 : 0;
      phiK = reduced || !ready ? 1 : 0;
      if (phiK === 1) phi = phiTo;
      // the tray lives on whichever side is the bottom of the screen
      if (portrait) {
        table.tray.position.set(-(OX + TRAY_GAP), 0, 0);
        table.tray.rotation.y = -Math.PI / 2;
      } else {
        table.tray.position.set(0, 0, OZ + TRAY_GAP);
        table.tray.rotation.y = 0;
      }
      table.tray.updateMatrixWorld(true);
      dirty = true;
    }
    let busy = placeCamera(dt);
    busy = syncBalls(view, dt) || busy;
    busy = syncCue(view, dt) || busy;
    const sig = signature(view);
    if (!busy && !dirty && sig === lastSig) return; // nothing moved: leave the last frame up
    lastSig = sig;
    dirty = false;
    renderer.render(scene, camera);
    if (!ready) {
      ready = true;
      canvas.classList.add("ready");
    }
  }

  /* ---------- pointer mapping ---------- */
  const ray = new Raycaster(), ndc = new Vector2(), hit = new Vector3();
  const ballPlane = new Plane(new Vector3(0, 1, 0), -R);
  function toTable(clientX: number, clientY: number): { x: number; y: number } | null {
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    ndc.set(((clientX - r.left) / r.width) * 2 - 1, -(((clientY - r.top) / r.height) * 2 - 1));
    ray.setFromCamera(ndc, camera);
    if (!ray.ray.intersectPlane(ballPlane, hit)) return null;
    return { x: hit.x + OX, y: hit.z + OZ };
  }
  function toClient(x: number, y: number): { x: number; y: number } | null {
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    v3.set(x - OX, R, y - OZ).project(camera);
    return { x: r.left + ((v3.x + 1) / 2) * r.width, y: r.top + ((1 - v3.y) / 2) * r.height };
  }

  const onLost = (e: Event): void => e.preventDefault();
  const onRestored = (): void => {
    dirty = true;
  };
  canvas.addEventListener("webglcontextlost", onLost);
  canvas.addEventListener("webglcontextrestored", onRestored);

  // the tray starts on the landscape side
  table.tray.position.set(0, 0, OZ + TRAY_GAP);
  table.tray.updateMatrixWorld(true);

  return {
    frame,
    toTable,
    toClient,
    launched(power: number, isBreak: boolean): void {
      follow = { t: 0, angle: lastCue.angle, ox: lastCue.x, oz: lastCue.z };
      if (isBreak && !reduced) {
        trauma = Math.min(1, 0.35 + power * 0.6);
        kickT = 0;
        kickAmt = 0.4 + power * 0.6;
      }
      dirty = true;
    },
    dispose(): void {
      dead = true;
      ro.disconnect();
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
      table.dispose();
      geoms.forEach((g) => g.dispose());
      mats.forEach((m) => m.dispose());
      texs.forEach((t) => t.dispose());
      envRT.dispose();
      key.shadow.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
