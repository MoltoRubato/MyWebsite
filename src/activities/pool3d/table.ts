/* ============================================================
   POOL 3D — the table model. Built from the same numbers the 2D
   physics uses (cushion lines, pocket points, mouth gaps), so what
   you see is exactly what the balls collide with.

   World space: 1 unit = 1 table px, origin at the table centre,
   +X = table x, +Z = table y, +Y up, cloth at y = 0.
   ============================================================ */
import {
  BufferGeometry,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  Material,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Path,
  PlaneGeometry,
  Shape,
  ShapeGeometry,
  Texture,
  TorusGeometry,
  Vector2,
  Vector3,
} from "three";
import { clothTextures, cupTexture, floorTexture, woodTexture } from "./textures";

export interface TableGeo {
  CW: number;
  CH: number;
  railL: number;
  railT: number;
  railR: number;
  railB: number;
  R: number;
  MC: number;
  MS: number;
  pockets: { x: number; y: number }[];
  colors: Record<number, string>;
  headX: number;
  footX: number;
}

export const RAIL_TOP = 14; // wooden rail height above the cloth
export const FLOOR_Y = -170;
export const TRAY_GAP = 18; // tray centre line, measured out from the table edge
export const TRAY_BALL_Y = 12;
export const TRAY_HOOD_U = -156; // where a returned ball starts (hidden under the hood)
const CD = 14; // cushion depth, nose to rail

export interface BuiltTable {
  group: Group;
  tray: Group;
  /** visual centre of each pocket hole, same order as geo.pockets */
  holes: Vector3[];
  holeR: number[];
  traySlotU(i: number): number;
  dispose(): void;
}

function roundRect(s: Shape | Path, x0: number, y0: number, x1: number, y1: number, r: number): void {
  s.moveTo(x0 + r, y0);
  s.lineTo(x1 - r, y0);
  s.absarc(x1 - r, y0 + r, r, -Math.PI / 2, 0, false);
  s.lineTo(x1, y1 - r);
  s.absarc(x1 - r, y1 - r, r, 0, Math.PI / 2, false);
  s.lineTo(x0 + r, y1);
  s.absarc(x0 + r, y1 - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(x0, y0 + r);
  s.absarc(x0 + r, y0 + r, r, Math.PI, Math.PI * 1.5, false);
}

/** Extrude a top-view outline (x, z) downward from `topY`, with a rounded top edge. */
function slab(shape: Shape, depth: number, bevel: number, topY: number, curveSegments = 16, shoulder = bevel): ExtrudeGeometry {
  const g = new ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: shoulder,
    bevelOffset: -shoulder,
    bevelSegments: shoulder > bevel ? 7 : 4,
    curveSegments,
  });
  g.rotateX(Math.PI / 2);
  g.translate(0, topY - bevel, 0);
  return g;
}

export function buildTable(geo: TableGeo, aniso: number): BuiltTable {
  const HX = (geo.railR - geo.railL) / 2, HZ = (geo.railB - geo.railT) / 2;
  const BX = HX + CD, BZ = HZ + CD;
  const OX = geo.CW / 2, OZ = geo.CH / 2;
  const cx = geo.CW / 2, cz = geo.CH / 2;
  const group = new Group();
  const geoms: BufferGeometry[] = [];
  const mats: Material[] = [];
  const texs: Texture[] = [];
  const G = <T extends BufferGeometry>(g: T): T => (geoms.push(g), g);
  const M = <T extends Material>(m: T): T => (mats.push(m), m);
  const add = (g: BufferGeometry, m: Material, cast: boolean, receive: boolean, parent: Group = group): Mesh => {
    const mesh = new Mesh(g, m);
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    parent.add(mesh);
    return mesh;
  };

  /* ---------- materials ---------- */
  const cloth = clothTextures("#0f6a3c", aniso);
  cloth.map.repeat.set(1 / 220, 1 / 220);
  cloth.normalMap.repeat.set(1 / 220, 1 / 220);
  texs.push(cloth.map, cloth.normalMap);
  const feltMat = M(
    new MeshPhysicalMaterial({
      map: cloth.map,
      normalMap: cloth.normalMap,
      normalScale: new Vector2(0.4, 0.4),
      roughness: 0.95,
      metalness: 0,
      sheen: 0.25,
      sheenRoughness: 0.6,
      sheenColor: new Color("#5fc48d"),
      envMapIntensity: 0.6,
    }),
  );
  const cushionMat = M(
    new MeshPhysicalMaterial({
      map: cloth.map,
      normalMap: cloth.normalMap,
      normalScale: new Vector2(0.4, 0.4),
      color: new Color("#e2f2e8"),
      roughness: 0.92,
      metalness: 0,
      sheen: 0.3,
      sheenRoughness: 0.5,
      sheenColor: new Color("#6fd09a"),
      envMapIntensity: 0.6,
    }),
  );
  const woodMap = woodTexture("#693416", 5, aniso);
  woodMap.repeat.set(1 / 400, 1 / 100);
  texs.push(woodMap);
  const woodMat = M(
    new MeshPhysicalMaterial({ map: woodMap, roughness: 0.74, metalness: 0, clearcoat: 0.8, clearcoatRoughness: 0.07, envMapIntensity: 0.85 }),
  );
  const darkWoodMap = woodTexture("#3b2114", 9, aniso, 0.8);
  darkWoodMap.repeat.set(1 / 400, 1 / 100);
  texs.push(darkWoodMap);
  const apronMat = M(new MeshPhysicalMaterial({ map: darkWoodMap, roughness: 0.5, metalness: 0, clearcoat: 0.6, clearcoatRoughness: 0.25, envMapIntensity: 0.6 }));
  const brassMat = M(new MeshStandardMaterial({ color: new Color("#cf9c47"), metalness: 0.92, roughness: 0.33, envMapIntensity: 1.6 }));
  const linerMat = M(new MeshStandardMaterial({ color: new Color("#3a2a20"), roughness: 0.7, metalness: 0, side: DoubleSide }));
  // the cup below the cloth is painted, not lit: leather at the lip falling to black
  const cupTex = cupTexture();
  texs.push(cupTex);
  const cupMat = M(new MeshBasicMaterial({ map: cupTex, side: DoubleSide }));
  const leatherMat = M(new MeshStandardMaterial({ color: new Color("#3d281b"), roughness: 0.5, metalness: 0 }));
  const voidMat = M(new MeshBasicMaterial({ color: 0x040302 }));
  const pearlMat = M(new MeshPhysicalMaterial({ color: new Color("#f4ead0"), roughness: 0.22, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.1 }));
  const markMat = M(new MeshStandardMaterial({ color: new Color("#f3ead2"), roughness: 1, transparent: true, opacity: 0.2, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  const spotMat = M(new MeshStandardMaterial({ color: new Color("#07130c"), roughness: 1, transparent: true, opacity: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));

  /* ---------- pocket holes (visual centre sits a touch behind the physics point) ---------- */
  const holes: Vector3[] = [];
  const holeR: number[] = [];
  for (const p of geo.pockets) {
    const sx = Math.sign(p.x - cx), sz = Math.sign(p.y - cz);
    if (sx === 0) {
      holes.push(new Vector3(0, 0, sz * (HZ + 5)));
      holeR.push(19);
    } else {
      holes.push(new Vector3(sx * (HX + 4), 0, sz * (HZ + 4)));
      holeR.push(19.5);
    }
  }

  /* ---------- bed (cloth with six holes) ---------- */
  {
    const s = new Shape();
    s.moveTo(-HX - 34, -HZ - 34);
    s.lineTo(HX + 34, -HZ - 34);
    s.lineTo(HX + 34, HZ + 34);
    s.lineTo(-HX - 34, HZ + 34);
    s.closePath();
    holes.forEach((h, i) => {
      const p = new Path();
      p.absarc(h.x, -h.z, holeR[i], 0, Math.PI * 2, true);
      s.holes.push(p);
    });
    const g = G(new ShapeGeometry(s, 40));
    g.rotateX(-Math.PI / 2);
    add(g, feltMat, true, true);
  }

  /* ---------- cushions ---------- */
  {
    const prof: [number, number][] = [
      [0, 13.5],
      [CD - 1.8, 12.9],
      [CD - 0.5, 12.3],
      [CD, 11.3],
      [CD - 0.5, 9.9],
      [CD * 0.42, 0],
      [0, 0],
    ];
    const pos: number[] = [], uv: number[] = [];
    type Map3 = (s: number, d: number, h: number) => [number, number, number];
    type P3 = [number, number, number];
    const push = (p: P3): void => {
      pos.push(p[0], p[1], p[2]);
      uv.push(p[0], p[2]);
    };
    const cushion = (P: Map3, s0: number, s1: number, t0: number, t1: number): void => {
      const at = (end: 0 | 1, j: number): P3 => {
        const [d, h] = prof[j];
        const k = 1 - d / CD;
        return P(end === 0 ? s0 - t0 * k : s1 + t1 * k, d, h);
      };
      // wind every triangle so its normal points away from the middle of the
      // cushion — the four rails are mirror images, so a fixed order would
      // leave half of them inside-out (and self-shadowed)
      const core = P((s0 + s1) / 2, CD * 0.35, 5);
      const tri = (a: P3, b: P3, c: P3): void => {
        const nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
        const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
        const nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        const ox = (a[0] + b[0] + c[0]) / 3 - core[0], oy = (a[1] + b[1] + c[1]) / 3 - core[1], oz = (a[2] + b[2] + c[2]) / 3 - core[2];
        if (nx * ox + ny * oy + nz * oz >= 0) push(a), push(b), push(c);
        else push(a), push(c), push(b);
      };
      for (let j = 0; j < prof.length - 2; j++) {
        const a0 = at(0, j), b0 = at(0, j + 1), a1 = at(1, j), b1 = at(1, j + 1);
        tri(a0, b0, b1);
        tri(a0, b1, a1);
      }
      for (const end of [0, 1] as const) {
        for (let j = 1; j < prof.length - 1; j++) tri(at(end, 0), at(end, j), at(end, j + 1));
      }
    };
    const tc = CD * Math.tan((40 * Math.PI) / 180), ts = CD * Math.tan((15 * Math.PI) / 180);
    const cs = HX - geo.MC, cl = HZ - geo.MC;
    const top: Map3 = (s, d, h) => [s, h, -BZ + d], bot: Map3 = (s, d, h) => [s, h, BZ - d];
    const left: Map3 = (s, d, h) => [-BX + d, h, s], right: Map3 = (s, d, h) => [BX - d, h, s];
    cushion(top, -cs, -geo.MS, tc, ts);
    cushion(top, geo.MS, cs, ts, tc);
    cushion(bot, -cs, -geo.MS, tc, ts);
    cushion(bot, geo.MS, cs, ts, tc);
    cushion(left, -cl, cl, tc, tc);
    cushion(right, -cl, cl, tc, tc);
    const g = G(new BufferGeometry());
    g.setAttribute("position", new Float32BufferAttribute(pos, 3));
    g.setAttribute("uv", new Float32BufferAttribute(uv, 2));
    g.computeVertexNormals();
    add(g, cushionMat, true, true);
  }

  /* ---------- wooden rails ---------- */
  const capL = 64; // how far each corner casting runs along its rails
  const sideNotch = 19.5, cornerNotch = 20;
  const sideCz = HZ + 5; // side pocket centre (distance from the table centre)
  {
    // long rail, drawn for the far side (z < 0); the near side is a mirror
    const s = new Shape();
    const x1 = Math.sqrt(sideNotch * sideNotch - (BZ - sideCz) * (BZ - sideCz));
    const a = Math.atan2(-(BZ - sideCz), x1);
    s.moveTo(-(OX - capL), -OZ);
    s.lineTo(OX - capL, -OZ);
    s.lineTo(OX - capL, -BZ);
    s.lineTo(x1, -BZ);
    s.absarc(0, -sideCz, sideNotch, a, -Math.PI - a, true);
    s.lineTo(-(OX - capL), -BZ);
    s.closePath();
    const g = G(slab(s, 11, 2.6, RAIL_TOP, 24, 4.2));
    add(g, woodMat, true, true);
    add(g, woodMat, true, true).scale.z = -1;

    const sh = new Shape();
    const hl = OZ - capL;
    sh.moveTo(-hl, -15);
    sh.lineTo(hl, -15);
    sh.lineTo(hl, 15);
    sh.lineTo(-hl, 15);
    sh.closePath();
    const gs = G(slab(sh, 11, 2.6, RAIL_TOP, 4, 4.2));
    for (const sx of [-1, 1]) {
      const m = add(gs, woodMat, true, true);
      m.rotation.y = Math.PI / 2;
      m.position.x = sx * (OX - 15);
    }
  }

  /* ---------- corner castings + side-pocket plates (brass) ---------- */
  {
    const hx = HX + 4, hz = HZ + 4, r = cornerNotch, ro = 26;
    const s = new Shape();
    const dzA = Math.sqrt(r * r - (BX - hx) * (BX - hx)); // where the notch meets the short-rail line
    const dxB = Math.sqrt(r * r - (BZ - hz) * (BZ - hz)); // …and the long-rail line
    s.moveTo(OX - capL, OZ);
    s.lineTo(OX - ro, OZ);
    s.absarc(OX - ro, OZ - ro, ro, Math.PI / 2, 0, true);
    s.lineTo(OX, OZ - capL);
    s.lineTo(BX, OZ - capL);
    s.lineTo(BX, hz - dzA);
    s.absarc(hx, hz, r, Math.atan2(-dzA, BX - hx), Math.atan2(BZ - hz, -dxB), false);
    s.lineTo(OX - capL, BZ);
    s.closePath();
    const g = G(slab(s, 11, 3.2, RAIL_TOP + 1.1, 28, 6.5));
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) add(g, brassMat, true, true).scale.set(sx, 1, sz);

    const ri = sideNotch, rp = 27.5, dz = BZ - sideCz;
    const ai = Math.atan2(-dz, Math.sqrt(ri * ri - dz * dz)), ao = Math.atan2(-dz, Math.sqrt(rp * rp - dz * dz));
    const p = new Shape();
    p.moveTo(Math.cos(ai) * ri, -sideCz + Math.sin(ai) * ri);
    p.lineTo(Math.cos(ao) * rp, -sideCz + Math.sin(ao) * rp);
    p.absarc(0, -sideCz, rp, ao, -Math.PI - ao, true);
    p.lineTo(-Math.cos(ai) * ri, -sideCz + Math.sin(ai) * ri);
    p.absarc(0, -sideCz, ri, -Math.PI - ai, ai, false);
    const gp = G(slab(p, 2, 0.6, RAIL_TOP + 0.7, 28));
    add(gp, brassMat, true, true);
    add(gp, brassMat, true, true).scale.z = -1;
  }

  /* ---------- pocket liners: a dark leather cup with real depth ---------- */
  {
    const depth = 36;
    holes.forEach((h, i) => {
      const r = holeR[i];
      const cup = add(G(new CylinderGeometry(r, r * 0.9, depth, 36, 1, true)), cupMat, false, false);
      cup.position.set(h.x, -depth / 2, h.z);
      const floor = add(G(new CircleGeometry(r * 0.9, 32)), voidMat, false, false);
      floor.rotation.x = -Math.PI / 2;
      floor.position.set(h.x, -depth + 0.1, h.z);
      // the wall above the cloth only exists on the rail side of the pocket
      const out = Math.atan2(Math.sign(h.z), Math.sign(h.x)); // straight out of the table (diagonal at a corner)
      const span = h.x === 0 ? (124 * Math.PI) / 180 : (208 * Math.PI) / 180;
      const rn = (h.x === 0 ? sideNotch : cornerNotch) - 0.15;
      const wall = add(G(new CylinderGeometry(rn, rn, RAIL_TOP - 0.5, 28, 1, true, Math.PI / 2 - out - span / 2, span)), linerMat, false, true);
      wall.position.set(h.x, (RAIL_TOP - 0.5) / 2, h.z);
      const rim = add(G(new TorusGeometry(rn + 1.1, 2.1, 10, 36, span)), leatherMat, true, true);
      rim.rotation.set(Math.PI / 2, 0, 0);
      rim.rotation.order = "YXZ";
      rim.rotation.y = -(out - span / 2);
      rim.position.set(h.x, RAIL_TOP + 0.5, h.z);
    });
  }

  /* ---------- diamond sights ---------- */
  {
    const d = new Shape();
    d.moveTo(0, -3.1);
    d.lineTo(2.3, 0);
    d.lineTo(0, 3.1);
    d.lineTo(-2.3, 0);
    d.closePath();
    const g = G(new ShapeGeometry(d));
    g.rotateX(-Math.PI / 2);
    const spots: [number, number, boolean][] = [];
    const PW = HX * 2, PH = HZ * 2;
    for (let i = 1; i < 8; i++) {
      if (i === 4) continue;
      const x = -HX + (PW * i) / 8;
      spots.push([x, -(OZ - 15), false], [x, OZ - 15, false]);
    }
    for (let i = 1; i < 4; i++) {
      const z = -HZ + (PH * i) / 4;
      spots.push([-(OX - 15), z, true], [OX - 15, z, true]);
    }
    const inst = new InstancedMesh(g, pearlMat, spots.length);
    const m = new Matrix4();
    spots.forEach(([x, z, turn], i) => {
      m.makeRotationY(turn ? Math.PI / 2 : 0);
      m.setPosition(x, RAIL_TOP + 0.06, z);
      inst.setMatrixAt(i, m);
    });
    inst.receiveShadow = true;
    group.add(inst);
  }

  /* ---------- cloth markings: head string, head spot, foot spot ---------- */
  {
    const hx = geo.headX - cx, fx = geo.footX - cx;
    const line = add(G(new PlaneGeometry(1.1, HZ * 2 - 2)), markMat, false, true);
    line.rotation.x = -Math.PI / 2;
    line.position.set(hx, 0.05, 0);
    const dotG = G(new CircleGeometry(2.4, 20));
    for (const x of [hx, fx]) {
      const dot = add(dotG, spotMat, false, true);
      dot.rotation.x = -Math.PI / 2;
      dot.position.set(x, 0.06, 0);
    }
  }

  /* ---------- body under the rails ---------- */
  {
    // a hollow skirt, so the pocket cups can hang inside it
    const s = new Shape();
    roundRect(s, -OX + 3, -OZ + 3, OX - 3, OZ - 3, 22);
    const inner = new Path();
    roundRect(inner, -OX + 12, -OZ + 12, OX - 12, OZ - 12, 14);
    s.holes.push(inner);
    const g = G(slab(s, 150, 0, 3.2, 12));
    add(g, apronMat, true, true);
  }

  /* ---------- floor ---------- */
  {
    const map = floorTexture(aniso);
    map.repeat.set(9, 9);
    texs.push(map);
    const mat = M(new MeshStandardMaterial({ map, roughness: 0.62, metalness: 0, envMapIntensity: 0.25 }));
    const floor = add(G(new PlaneGeometry(6400, 6400)), mat, false, true);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = FLOOR_Y;
  }

  /* ---------- ball-return tray (local: +X = roll direction, +Z = away from the table) ---------- */
  // A shelf flush with the rail top, with a cloth-lined channel the potted
  // balls roll along, and a hood at one end that they emerge from.
  const tray = new Group();
  {
    const s = new Shape();
    roundRect(s, -172, -18, 172, 17, 10);
    const hole = new Path();
    roundRect(hole, -165, -12.2, 164.5, 12.2, 9);
    s.holes.push(hole);
    add(G(slab(s, 12, 2.2, RAIL_TOP, 12)), woodMat, true, true, tray);
    const bed = add(G(new PlaneGeometry(334, 26)), feltMat, true, true, tray);
    bed.rotation.x = -Math.PI / 2;
    bed.position.y = TRAY_BALL_Y - geo.R;
    const h = new Shape();
    roundRect(h, -172, -18, -141, 17, 9);
    add(G(slab(h, 10, 2.6, RAIL_TOP + 13, 12)), woodMat, true, true, tray);
    const mouth = add(G(new CircleGeometry(10.8, 28)), voidMat, false, false, tray);
    mouth.rotation.y = Math.PI / 2;
    mouth.position.set(-140.9, TRAY_BALL_Y + 0.4, 0);
    // what it hangs from, so it throws a believable shadow on the floor
    const b = new Shape();
    roundRect(b, -160, -19, 160, 6, 3);
    add(G(slab(b, 60, 0, -3, 6)), apronMat, true, false, tray);
  }
  group.add(tray);

  return {
    group,
    tray,
    holes,
    holeR,
    traySlotU: (i: number): number => 153.6 - i * (geo.R * 2 + 0.45),
    dispose(): void {
      geoms.forEach((g) => g.dispose());
      mats.forEach((m) => m.dispose());
      texs.forEach((t) => t.dispose());
    },
  };
}
