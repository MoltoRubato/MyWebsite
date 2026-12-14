/* ============================================================
   VIEW3D / YARD / PUFFS — small pooled particles: camera-facing
   sprites (sparks, smoke, dust, spray) and flat patches that lie
   on the water (ripple rings, foam). No allocation per spawn.
   ============================================================ */
import * as THREE from "three";

interface Puff {
  s: THREE.Sprite;
  life: number;
  max: number;
  vel: THREE.Vector3;
  size0: number;
  size1: number;
  alpha: number;
  drag: number;
  gravity: number;
}

export class Puffs {
  private pool: Puff[] = [];
  readonly group = new THREE.Group();
  constructor(tex: THREE.Texture, count: number, additive: boolean) {
    for (let i = 0; i < count; i++) {
      const s = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, toneMapped: false, opacity: 0 }),
      );
      s.visible = false;
      this.group.add(s);
      this.pool.push({ s, life: 0, max: 1, vel: new THREE.Vector3(), size0: 1, size1: 1, alpha: 1, drag: 0, gravity: 0 });
    }
  }
  spawn(pos: THREE.Vector3, vel: THREE.Vector3, life: number, size0: number, size1: number, color: number, alpha = 1, drag = 0, gravity = 0): void {
    const p = this.pool.find((q) => q.life <= 0);
    if (!p) return;
    p.life = p.max = life;
    p.vel.copy(vel);
    p.size0 = size0;
    p.size1 = size1;
    p.alpha = alpha;
    p.drag = drag;
    p.gravity = gravity;
    p.s.position.copy(pos);
    p.s.material.color.set(color);
    p.s.material.rotation = Math.random() * 6.28;
    p.s.visible = true;
  }
  update(dt: number): void {
    for (const p of this.pool) {
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.s.visible = false;
        continue;
      }
      const k = 1 - p.life / p.max;
      p.vel.multiplyScalar(Math.max(0, 1 - p.drag * dt));
      p.vel.y -= p.gravity * dt;
      p.s.position.addScaledVector(p.vel, dt);
      const sz = p.size0 + (p.size1 - p.size0) * k;
      p.s.scale.set(sz, sz, 1);
      p.s.material.opacity = p.alpha * Math.sin(Math.min(1, k * 4) * 1.5708) * (1 - k * k);
    }
  }
}

interface Patch {
  m: THREE.Mesh;
  life: number;
  max: number;
  size0: number;
  size1: number;
  alpha: number;
  vx: number;
  vz: number;
}

/** Patches lying flat on the lake: they spread, drift and fade. */
export class Flats {
  private pool: Patch[] = [];
  readonly group = new THREE.Group();
  /** Scales every patch's opacity (dimmer at night). */
  light = 1;
  constructor(tex: THREE.Texture, count: number, y = 0.03) {
    const geo = new THREE.PlaneGeometry(1, 1);
    geo.rotateX(-Math.PI / 2);
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0, depthWrite: false, toneMapped: false }));
      m.position.y = y + i * 0.0004; // a hair apart so overlapping patches do not shimmer
      m.visible = false;
      m.renderOrder = 3;
      this.group.add(m);
      this.pool.push({ m, life: 0, max: 1, size0: 1, size1: 1, alpha: 1, vx: 0, vz: 0 });
    }
  }
  spawn(x: number, z: number, size0: number, size1: number, life: number, alpha = 0.75, vx = 0, vz = 0, color = 0xffffff): void {
    const p = this.pool.find((q) => q.life <= 0);
    if (!p) return;
    p.life = p.max = life;
    p.size0 = size0;
    p.size1 = size1;
    p.alpha = alpha;
    p.vx = vx;
    p.vz = vz;
    p.m.position.x = x;
    p.m.position.z = z;
    p.m.rotation.y = Math.random() * 6.28;
    (p.m.material as THREE.MeshBasicMaterial).color.set(color);
    p.m.visible = true;
  }
  update(dt: number): void {
    for (const p of this.pool) {
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.m.visible = false;
        continue;
      }
      const k = 1 - p.life / p.max;
      p.m.position.x += p.vx * dt;
      p.m.position.z += p.vz * dt;
      p.m.scale.setScalar(p.size0 + (p.size1 - p.size0) * (1 - (1 - k) * (1 - k)));
      (p.m.material as THREE.MeshBasicMaterial).opacity = p.alpha * Math.min(1, k * 8) * (1 - k) * this.light;
    }
  }
}
