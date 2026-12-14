// Drawing the elements lying on the map: fire, water and ice squares (the server works out what they do; see
// server/elements.js), plus little events: steam, splashes, lightning running through water, freezing, wood burning up.
import * as THREE from 'three';

const CELL = 2, MAX = 900;
const ICE_BOX = 128; // box flag: an ice block

export class ElemView {
  constructor(scene, fx, sfx, volAt) {
    this.fx = fx; this.sfx = sfx; this.volAt = volAt;
    this.cells = new Map(); // key -> { x, y, z, F, W, I, sh }
    this.dirty = true;
    const mk = (geo, mat) => { const m = new THREE.InstancedMesh(geo, mat, MAX); m.frustumCulled = false; m.count = 0; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.add(m); return m; };
    this.water = mk(new THREE.BoxGeometry(CELL, 0.06, CELL), new THREE.MeshLambertMaterial({ color: 0x2bd9ff, transparent: true, opacity: 0.55, depthWrite: false }));
    this.ice = mk(new THREE.BoxGeometry(CELL, 0.08, CELL), new THREE.MeshLambertMaterial({ color: 0xd2f6ff, emissive: 0x335566, transparent: true, opacity: 0.85 }));
    this.fire = mk(new THREE.ConeGeometry(0.55, 1.3, 7).translate(0, 0.65, 0), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.m4 = new THREE.Matrix4(); this.q = new THREE.Quaternion(); this.s = new THREE.Vector3(); this.p = new THREE.Vector3(); this.c = new THREE.Color();
    this.fireList = [];
  }
  clear() { this.cells.clear(); this.dirty = true; }
  // a { t: 'elem' } message: changed squares (c), squares gone (rm), events (ev)
  apply(m) {
    if (m.full) this.cells.clear();
    for (const a of m.c || []) {
      const [k, x, y, z, F, W, I, sh] = a;
      if (F <= 0 && W <= 0 && I <= 0 && !sh) this.cells.delete(k); else this.cells.set(k, { x, y, z, F, W, I, sh });
    }
    for (const k of m.rm || []) this.cells.delete(k);
    this.dirty = true;
    const fx = this.fx;
    for (const [kind, x, y, z] of m.ev || []) {
      const v = this.volAt(x, y, z);
      if (kind === 'steam') { fx.burst(x, y + 0.4, z, 10, [0xffffff, 0xe8eef2, 0xcfd8dc], 2.5, 1.4, 0.35, -3); if (v > 0.2 && Math.random() < 0.3) this.sfx.slide && this.sfx.slide(); }
      else if (kind === 'splash') { fx.burst(x, y + 0.5, z, 40, [0x2bd9ff, 0x9bf6ff, 0xffffff], 9, 0.9, 0.18); this.sfx.spit && this.sfx.spit(v); }
      else if (kind === 'zap') { fx.burst(x, y + 0.3, z, 26, [0x9bf6ff, 0xffffff, 0xfff3bf], 10, 0.4, 0.1, 2); this.sfx.zap && this.sfx.zap(v); }
      else if (kind === 'freeze') { fx.burst(x, y + 0.6, z, 34, [0xd2f6ff, 0xffffff, 0x9bf6ff], 6, 1, 0.16, 4); this.sfx.saved && v > 0.15 && this.sfx.saved(); }
      else if (kind === 'burnt') fx.burst(x, y + 0.6, z, 24, [0x3a2a1a, 0x5a4030, 0xff8a1f], 4, 1.2, 0.2, -2);
    }
  }
  // per frame: lay out the squares, flicker the flames, embers and steam and sparks on electrified water
  update(dt, t) {
    const m4 = this.m4, q = this.q, s = this.s, p = this.p;
    if (this.dirty) {
      this.dirty = false;
      let nw = 0, ni = 0; this.fireList.length = 0;
      for (const c of this.cells.values()) {
        if (c.W >= 10 && nw < MAX) { p.set(c.x, c.y + 0.03 + Math.min(0.12, c.W / 800), c.z); s.set(1, 1, 1); m4.compose(p, q, s); this.water.setMatrixAt(nw, m4); this.water.setColorAt(nw, this.c.setHex(c.sh ? 0xe0ffff : c.W > 60 ? 0x1fb8ff : 0x2bd9ff)); nw++; }
        if (c.I >= 10 && ni < MAX) { const k = 0.45 + 0.55 * Math.min(1, c.I / 50); p.set(c.x, c.y + 0.045, c.z); s.set(k, 1, k); m4.compose(p, q, s); this.ice.setMatrixAt(ni, m4); ni++; }
        if (c.F >= 10) this.fireList.push(c);
      }
      this.water.count = nw; this.ice.count = ni;
      this.water.instanceMatrix.needsUpdate = true; if (this.water.instanceColor) this.water.instanceColor.needsUpdate = true;
      this.ice.instanceMatrix.needsUpdate = true;
    }
    // flames: every frame, so they flicker
    let nf = 0;
    for (const c of this.fireList) {
      if (nf >= MAX) break;
      const k = 0.4 + 0.7 * Math.min(1, c.F / 70), fl = 0.85 + 0.3 * Math.sin(t * 13 + c.x * 3.1 + c.z * 1.7);
      for (let j = 0; j < (c.F > 55 ? 2 : 1) && nf < MAX; j++) {
        p.set(c.x + (j ? 0.5 : -0.3) * Math.sin(c.z + j), c.y, c.z + (j ? -0.4 : 0.3) * Math.cos(c.x + j)); s.set(k * (j ? 0.8 : 1), k * fl * (j ? 0.7 : 1.1), k * (j ? 0.8 : 1));
        m4.compose(p, q, s); this.fire.setMatrixAt(nf, m4); this.fire.setColorAt(nf, this.c.setHex(j ? 0xffd23f : 0xff6a1f)); nf++;
      }
      if (Math.random() < dt * 3) this.fx.spark(c.x + (Math.random() - 0.5) * 1.5, c.y + 0.8, c.z + (Math.random() - 0.5) * 1.5, (Math.random() - 0.5), 2 + Math.random() * 2, (Math.random() - 0.5), 0.8, 0.07, -2, Math.random() < 0.5 ? 0xffd23f : 0xff6a1f);
    }
    this.fire.count = nf; this.fire.instanceMatrix.needsUpdate = true; if (this.fire.instanceColor) this.fire.instanceColor.needsUpdate = true;
    if (Math.random() < dt * 6) for (const c of this.cells.values()) if (c.sh && Math.random() < 0.3) this.fx.spark(c.x + (Math.random() - 0.5) * 2, c.y + 0.1, c.z + (Math.random() - 0.5) * 2, 0, 3, 0, 0.25, 0.08, 0, 0xe0ffff);
  }
  // is someone standing at (x, y, z) on ice? (an icy square, or an ice block) - you slide on it
  iceAt(x, y, z, world, map) {
    const ix = Math.floor(x / CELL), iz = Math.floor(z / CELL);
    for (const dy of [0, -0.5, 0.5]) { const c = this.cells.get(ix + ',' + iz + ',' + Math.round(y + dy)); if (c && c.I >= 20 && Math.abs(c.y - y) < 0.7) return true; }
    const h = world.raycast(x, y + 0.2, z, 0, -1, 0, 0.5);
    return !!(h && h.s >= 0 && map.boxes[world.idx[h.s]] && (map.boxes[world.idx[h.s]].f & ICE_BOX));
  }
}
