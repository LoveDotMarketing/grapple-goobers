// Visual effects: confetti / sparks (one instanced mesh), bullet tracers and explosion puffs.
import * as THREE from 'three';

const N = 900;
export const CONFETTI = [0xff5fa2, 0xffd23f, 0x3fe0ff, 0x5be04a, 0x7b4dff, 0xff8a1f, 0xffffff];

export class FX {
  constructor(scene) {
    this.scene = scene;
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: 0xffffff }), N);
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.p = new Float32Array(N * 3); this.v = new Float32Array(N * 3);
    this.life = new Float32Array(N); this.max = new Float32Array(N); this.size = new Float32Array(N); this.grav = new Float32Array(N); this.col = new Uint32Array(N);
    this.next = 0;
    this.m4 = new THREE.Matrix4(); this.c = new THREE.Color();
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < N; i++) { this.mesh.setMatrixAt(i, zero); this.mesh.setColorAt(i, this.c.setHex(0xffffff)); }
    scene.add(this.mesh);

    this.tracers = [];
    for (let i = 0; i < 48; i++) {
      const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
      const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0 }));
      l.frustumCulled = false; l.visible = false; l.userData.life = 0;
      scene.add(l); this.tracers.push(l);
    }
    this.ti = 0;

    this.booms = [];
    const sg = new THREE.SphereGeometry(1, 18, 12);
    for (let i = 0; i < 10; i++) {
      const m = new THREE.Mesh(sg, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false }));
      m.visible = false; m.userData = { life: 0, max: 1, r: 1 };
      scene.add(m); this.booms.push(m);
    }
    this.bi = 0;
  }

  spark(x, y, z, vx, vy, vz, life, size, grav, color) {
    const i = this.next; this.next = (i + 1) % N;
    this.p[i * 3] = x; this.p[i * 3 + 1] = y; this.p[i * 3 + 2] = z;
    this.v[i * 3] = vx; this.v[i * 3 + 1] = vy; this.v[i * 3 + 2] = vz;
    this.life[i] = this.max[i] = life; this.size[i] = size; this.grav[i] = grav;
    this.col[i] = color;
  }

  burst(x, y, z, n, colors, speed, life, size, grav = 14) {
    n = Math.ceil(n * (this.lod ?? 1)); // lower graphics settings throw fewer bits
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2, u = Math.random() * 2 - 1, s = Math.sqrt(1 - u * u), sp = speed * (0.35 + Math.random() * 0.65);
      this.spark(x, y, z, Math.cos(a) * s * sp, u * sp + speed * 0.35, Math.sin(a) * s * sp, life * (0.6 + Math.random() * 0.4), size * (0.6 + Math.random() * 0.7), grav, colors[(Math.random() * colors.length) | 0]);
    }
  }

  tracer(ax, ay, az, bx, by, bz, color) {
    const l = this.tracers[this.ti]; this.ti = (this.ti + 1) % this.tracers.length;
    const pos = l.geometry.attributes.position;
    pos.setXYZ(0, ax, ay, az); pos.setXYZ(1, bx, by, bz); pos.needsUpdate = true;
    l.material.color.setHex(color); l.material.opacity = 0.9; l.visible = true; l.userData.life = 0.1;
  }

  boom(x, y, z, r, color) {
    const m = this.booms[this.bi]; this.bi = (this.bi + 1) % this.booms.length;
    m.position.set(x, y, z); m.material.color.setHex(color); m.visible = true;
    m.userData.life = m.userData.max = 0.38; m.userData.r = r;
    this.burst(x, y, z, 46, [color, 0xffe066, 0xff8a1f, 0xffffff], 15, 0.9, 0.2);
    this.burst(x, y, z, 14, [0x666666, 0x999999], 5, 1.3, 0.5, -1.5);
  }

  // Only the live bits are drawn: they are packed into the first slots of the mesh each frame (before, all 900 slots were
  // drawn every frame, live or not)
  update(dt) {
    const { p, v, life, max, size, grav, m4, col } = this;
    let j = 0, lastC = -1;
    for (let i = 0; i < N; i++) {
      if (life[i] <= 0) continue;
      life[i] -= dt;
      const o = i * 3;
      if (life[i] <= 0) continue;
      v[o + 1] -= grav[i] * dt;
      p[o] += v[o] * dt; p[o + 1] += v[o + 1] * dt; p[o + 2] += v[o + 2] * dt;
      if (p[o + 1] < 0.03) { p[o + 1] = 0.03; v[o + 1] *= -0.35; v[o] *= 0.6; v[o + 2] *= 0.6; }
      const s = size[i] * Math.min(1, (life[i] / max[i]) * 2.2);
      m4.makeScale(s, s, s); m4.setPosition(p[o], p[o + 1], p[o + 2]);
      this.mesh.setMatrixAt(j, m4);
      if (col[i] !== lastC) { lastC = col[i]; this.c.setHex(lastC); }
      this.mesh.setColorAt(j, this.c);
      j++;
    }
    this.mesh.count = j;
    if (j) { this.mesh.instanceMatrix.needsUpdate = true; this.mesh.instanceColor.needsUpdate = true; }
    for (const l of this.tracers) {
      if (!l.visible) continue;
      l.userData.life -= dt; l.material.opacity = Math.max(0, l.userData.life / 0.1) * 0.9;
      if (l.userData.life <= 0) l.visible = false;
    }
    for (const m of this.booms) {
      if (!m.visible) continue;
      const u = m.userData; u.life -= dt;
      const k = 1 - Math.max(0, u.life) / u.max;
      m.scale.setScalar(u.r * (0.25 + 0.75 * Math.sqrt(k))); m.material.opacity = 0.75 * (1 - k);
      if (u.life <= 0) m.visible = false;
    }
  }
}
