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
    // weather: rain streaks or snowflakes around the camera, or heat embers
    this.wx = null; this.wxN = 520; this.wxScale = 1; // wxScale: share of the weather particles drawn (lower graphics settings draw fewer)
    this.wxMesh = mk(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false }));
    this.wxP = new Float32Array(this.wxN * 3); this.wxInit = false;
    // hazards: fuel barrels, hydrants, cryo tanks
    this.scene = scene; this.hz = []; this.gush = []; this.bolts = [];
  }
  clear() { this.cells.clear(); this.dirty = true; for (const h of this.hz) if (h.g) this.scene.remove(h.g); this.hz = []; this.gush = []; this.bolts = []; }
  // the round's weather: 'rain' | 'heat' | 'snow'
  setWeather(k) { this.wx = k; this.wxInit = false; this.wxMesh.count = k === 'rain' || k === 'snow' ? Math.round(this.wxN * this.wxScale) : 0; this.wxMesh.material.color.setHex(k === 'snow' ? 0xffffff : 0x9fd0ff); }
  // hazards on this map: [[kind, x, y, z, alive], ...] (0 fuel barrel, 1 hydrant, 2 cryo tank)
  setHazards(list) {
    for (const h of this.hz) if (h.g) this.scene.remove(h.g);
    this.hz = (list || []).map(([k, x, y, z, on]) => {
      if (!on) return { k, x, y, z, g: null };
      const g = new THREE.Group(); g.position.set(x, y, z);
      const cyl = (r, h, c, yy, basic) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 12), basic ? new THREE.MeshBasicMaterial({ color: c }) : new THREE.MeshLambertMaterial({ color: c })); m.position.y = yy; g.add(m); return m; };
      if (k === 0) { cyl(0.42, 1.15, 0xe03131, 0.575); cyl(0.43, 0.14, 0xffd23f, 0.45); cyl(0.43, 0.14, 0xffd23f, 0.85); cyl(0.12, 0.08, 0x333333, 1.19); } // red fuel barrel with yellow bands
      else if (k === 1) { cyl(0.22, 0.75, 0xd62828, 0.375); cyl(0.26, 0.12, 0xffffff, 0.8); cyl(0.12, 0.2, 0xd62828, 0.95); const s = cyl(0.09, 0.3, 0xd62828, 0.45); s.rotation.z = Math.PI / 2; } // fire hydrant
      else { cyl(0.38, 1.2, 0xbfefff, 0.6); cyl(0.3, 0.9, 0x3fe0ff, 0.6, true); cyl(0.2, 0.15, 0x9aa0b4, 1.27); } // glowing cryo tank
      this.scene.add(g);
      return { k, x, y, z, g };
    });
  }
  // a hazard burst: hydrants gush for a while (cryo and barrels make their own effects through the server)
  burstHazard(i) {
    const h = this.hz[i]; if (!h) return;
    if (h.g) { this.scene.remove(h.g); h.g = null; }
    if (h.k === 1) this.gush.push({ x: h.x, y: h.y, z: h.z, until: performance.now() + 9000 });
    if (h.k === 2) this.fx.burst(h.x, h.y + 0.6, h.z, 40, [0xd2f6ff, 0xffffff, 0x3fe0ff], 8, 1, 0.2);
  }
  // Rainstorm: lightning is about to strike here
  boltWarn(x, y, z, ms) { this.bolts.push({ x, y, z, until: performance.now() + ms }); this.sfx.charge && this.sfx.charge(this.volAt(x, y, z)); }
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
    // hydrants gushing, lightning warnings
    const now = performance.now();
    this.gush = this.gush.filter(g => g.until > now);
    for (const g of this.gush) for (let k = 0; k < 3; k++) { const a = Math.random() * 6.28; this.fx.spark(g.x, g.y + 0.7, g.z, Math.cos(a) * 3, 9 + Math.random() * 4, Math.sin(a) * 3, 1, 0.14, 16, Math.random() < 0.5 ? 0x2bd9ff : 0xffffff); }
    this.bolts = this.bolts.filter(b => b.until > now);
    for (const b of this.bolts) if (Math.random() < dt * 40) { const a = Math.random() * 6.28; this.fx.spark(b.x + Math.cos(a) * 2.6, b.y + 0.1, b.z + Math.sin(a) * 2.6, 0, 5, 0, 0.3, 0.14, 0, Math.random() < 0.5 ? 0xffffff : 0xfff3bf); }
    if (Math.random() < dt * 6) for (const c of this.cells.values()) if (c.sh && Math.random() < 0.3) this.fx.spark(c.x + (Math.random() - 0.5) * 2, c.y + 0.1, c.z + (Math.random() - 0.5) * 2, 0, 3, 0, 0.25, 0.08, 0, 0xe0ffff);
  }
  // weather particles around the camera (cx, cy, cz). Not drawn deep underground.
  updateWeather(dt, cx, cy, cz) {
    const w = this.wx;
    if (w === 'heat') { if (Math.random() < dt * 12) this.fx.spark(cx + (Math.random() - 0.5) * 30, cy - 1 + Math.random() * 3, cz + (Math.random() - 0.5) * 30, (Math.random() - 0.5), 1 + Math.random(), (Math.random() - 0.5), 2.5, 0.06, -0.5, Math.random() < 0.5 ? 0xff8a1f : 0xffd23f); return; }
    if (w !== 'rain' && w !== 'snow') return;
    const under = cy < -2.5, P = this.wxP, N = this.wxMesh.count, m4 = this.m4, s = this.s, p = this.p, q = this.q, R = 22, top = cy + 14;
    this.wxMesh.visible = !under; if (under) return;
    if (!this.wxInit) { this.wxInit = true; for (let i = 0; i < N; i++) { P[i * 3] = cx + (Math.random() - 0.5) * 2 * R; P[i * 3 + 1] = cy - 4 + Math.random() * 18; P[i * 3 + 2] = cz + (Math.random() - 0.5) * 2 * R; } }
    const fall = w === 'rain' ? 26 : 2.4, t = performance.now() / 1000;
    if (w === 'rain') s.set(0.03, 0.75, 0.03); else s.set(0.12, 0.12, 0.12);
    for (let i = 0; i < N; i++) {
      let x = P[i * 3], y = P[i * 3 + 1] - fall * dt, z = P[i * 3 + 2];
      if (w === 'snow') { x += Math.sin(t + i) * 0.6 * dt; z += Math.cos(t * 0.8 + i) * 0.6 * dt; }
      if (y < cy - 4 || Math.abs(x - cx) > R || Math.abs(z - cz) > R) { x = cx + (Math.random() - 0.5) * 2 * R; z = cz + (Math.random() - 0.5) * 2 * R; y = top - Math.random() * 3; }
      P[i * 3] = x; P[i * 3 + 1] = y; P[i * 3 + 2] = z;
      p.set(x, y, z); m4.compose(p, q, s); this.wxMesh.setMatrixAt(i, m4);
    }
    this.wxMesh.instanceMatrix.needsUpdate = true;
  }
  // is someone standing at (x, y, z) on ice? (an icy square, or an ice block) - you slide on it
  iceAt(x, y, z, world, map) {
    const ix = Math.floor(x / CELL), iz = Math.floor(z / CELL);
    for (const dy of [0, -0.5, 0.5]) { const c = this.cells.get(ix + ',' + iz + ',' + Math.round(y + dy)); if (c && c.I >= 20 && Math.abs(c.y - y) < 0.7) return true; }
    const h = world.raycast(x, y + 0.2, z, 0, -1, 0, 0.5);
    return !!(h && h.s >= 0 && map.boxes[world.idx[h.s]] && (map.boxes[world.idx[h.s]].f & ICE_BOX));
  }
}
