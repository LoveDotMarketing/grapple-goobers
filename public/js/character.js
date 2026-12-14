// Goober builder: 12 heads x 12 bodies x 12 legs, all made from simple shapes.
// Characters face -Z. Feet at y=0, about 1.8 tall.
import * as THREE from 'three';

const PI = Math.PI;
const matCache = new Map();
export function mat(color) {
  let m = matCache.get(color);
  if (!m) { m = new THREE.MeshLambertMaterial({ color }); matCache.set(color, m); }
  return m;
}
const geoCache = new Map();
const geo = (key, make) => { let g = geoCache.get(key); if (!g) { g = make(); geoCache.set(key, g); } return g; };
const box = (w, h, d) => geo(`b${w},${h},${d}`, () => new THREE.BoxGeometry(w, h, d));
const sph = r => geo(`s${r}`, () => new THREE.SphereGeometry(r, 16, 12));
const cyl = (rt, rb, h, seg = 14) => geo(`c${rt},${rb},${h},${seg}`, () => new THREE.CylinderGeometry(rt, rb, h, seg));
const cone = (r, h, seg = 14) => geo(`k${r},${h},${seg}`, () => new THREE.ConeGeometry(r, h, seg));
const tor = (r, t) => geo(`t${r},${t}`, () => new THREE.TorusGeometry(r, t, 8, 20));

// Cartoon outline: a slightly bigger, inside-out, dark copy of a shape. Only its rim shows around the real shape.
// One shared material, so the whole effect can be switched off at once (OUTLINE.visible = false).
export const OUTLINE = new THREE.MeshBasicMaterial({ color: 0x2b1b4b, side: THREE.BackSide });
const sizeV = new THREE.Vector3();
export function outline(m, thick = 0.022) {
  const g = m.geometry;
  if (!g.boundingBox) g.computeBoundingBox();
  g.boundingBox.getSize(sizeV);
  const sx = sizeV.x * Math.abs(m.scale.x), sy = sizeV.y * Math.abs(m.scale.y), sz = sizeV.z * Math.abs(m.scale.z);
  if (Math.max(sx, sy, sz) < thick * 7) return; // too tiny to bother (pupils and the like)
  const o = new THREE.Mesh(g, OUTLINE);
  o.scale.set(1 + 2 * thick / Math.max(sx, 0.01), 1 + 2 * thick / Math.max(sy, 0.01), 1 + 2 * thick / Math.max(sz, 0.01));
  m.add(o);
}

// ---- baking: fuse lots of little shapes into one ----
// A Goober is built from dozens of small shapes. Drawing each one separately (plus its outline and its shadow)
// is what makes a crowd slow, so after building we fuse every shape that moves together into ONE coloured shape
// and ONE outline shape. Parts that move on their own (userData.anim = true) are fused separately.
export const BODY = new THREE.MeshLambertMaterial({ vertexColors: true });
const bakeCache = new Map();
const _v = new THREE.Vector3(), _n3 = new THREE.Matrix3();
function fuse(items, colored) {
  let nv = 0, ni = 0;
  for (const [g] of items) { const c = g.attributes.position.count; nv += c; ni += g.index ? g.index.count : c; }
  const pos = new Float32Array(nv * 3), nor = colored ? new Float32Array(nv * 3) : null, col = colored ? new Float32Array(nv * 3) : null;
  const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  let vo = 0, io = 0;
  for (const [g, m, c] of items) {
    const P = g.attributes.position, N = g.attributes.normal, n = P.count;
    _n3.getNormalMatrix(m);
    for (let i = 0; i < n; i++) {
      _v.fromBufferAttribute(P, i).applyMatrix4(m); pos.set([_v.x, _v.y, _v.z], (vo + i) * 3);
      if (colored) {
        _v.fromBufferAttribute(N, i).applyMatrix3(_n3).normalize(); nor.set([_v.x, _v.y, _v.z], (vo + i) * 3);
        col.set([c.r, c.g, c.b], (vo + i) * 3);
      }
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) idx[io++] = g.index.array[i] + vo;
    else for (let i = 0; i < n; i++) idx[io++] = vo + i;
    vo += n;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  if (colored) { out.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); out.setAttribute('color', new THREE.BufferAttribute(col, 3)); }
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}
function gather(node, mat4, body, outl, subs, gone) {
  for (const ch of node.children) {
    if (ch.userData.anim) { subs.push(ch); continue; }
    ch.updateMatrix();
    const m = new THREE.Matrix4().multiplyMatrices(mat4, ch.matrix);
    if (ch.isMesh) {
      if (ch.material === OUTLINE) { outl.push([ch.geometry, m]); gone.push(ch); }
      else if (ch.material.isMeshLambertMaterial && ch.material !== BODY) { body.push([ch.geometry, m, ch.material.color]); gone.push(ch); }
      else { subs.push(ch); continue; } // glowing eyes and other specials stay as they are
    }
    gather(ch, m, body, outl, subs, gone);
  }
}
// key (optional): the same key always means the same shapes, so the fused result can be shared and reused.
export function bake(root, key) {
  const body = [], outl = [], subs = [], gone = [];
  gather(root, new THREE.Matrix4(), body, outl, subs, gone);
  for (const m of gone) m.removeFromParent();
  if (body.length) {
    let c = key ? bakeCache.get(key) : null;
    if (!c) { c = { b: fuse(body, true), o: outl.length ? fuse(outl, false) : null }; if (key) bakeCache.set(key, c); }
    const bm = new THREE.Mesh(c.b, BODY); bm.castShadow = true; bm.userData.baked = 1; root.add(bm);
    if (c.o) { const om = new THREE.Mesh(c.o, OUTLINE); om.userData.baked = 2; root.add(om); }
  }
  subs.forEach((s, i) => { if (!s.isMesh) bake(s, s.userData.key || (key ? key + '/' + i : null)); });
  return root;
}
// Far-away things skip the outline and the shadow (they are too small to see there anyway).
export function setDetail(root, near) {
  root.traverse(o => { if (o.userData.baked === 1) o.castShadow = near; else if (o.userData.baked === 2) o.visible = near; });
}

// add a mesh: o = { r: [rx,ry,rz], s: [sx,sy,sz] }
function add(parent, g, color, x = 0, y = 0, z = 0, o) {
  const m = new THREE.Mesh(g, mat(color));
  m.position.set(x, y, z);
  if (o && o.r) m.rotation.set(o.r[0], o.r[1], o.r[2]);
  if (o && o.s) m.scale.set(o.s[0], o.s[1], o.s[2]);
  m.castShadow = true;
  outline(m);
  parent.add(m);
  return m;
}
function eyes(g, y, z, dx = 0.11, r = 0.06) {
  for (const s of [-1, 1]) { add(g, sph(r), 0xffffff, s * dx, y, z); add(g, sph(r * 0.5), 0x111111, s * dx, y, z - r * 0.75); }
}

const SKIN = 0xffd166;

export const HEADS = [
  { name: 'Blockhead', build(g) { add(g, box(0.46, 0.42, 0.44), SKIN, 0, 0.21, 0); eyes(g, 0.27, -0.22); add(g, box(0.2, 0.04, 0.03), 0x222222, 0, 0.12, -0.222); } },
  { name: 'Pumpkin', build(g) { add(g, sph(0.27), 0xff8c1a, 0, 0.23, 0, { s: [1.1, 0.85, 1.1] }); add(g, cyl(0.035, 0.05, 0.12, 8), 0x3a7d2c, 0, 0.5, 0); for (const s of [-1, 1]) add(g, cone(0.05, 0.09, 3), 0x221100, s * 0.1, 0.28, -0.275, { r: [-PI / 2, 0, 0] }); add(g, box(0.2, 0.05, 0.03), 0x221100, 0, 0.15, -0.28); } },
  { name: 'Robo', build(g) { add(g, box(0.44, 0.38, 0.4), 0xadb5bd, 0, 0.19, 0); add(g, box(0.36, 0.1, 0.03), 0x22e0ff, 0, 0.24, -0.205); add(g, cyl(0.015, 0.015, 0.2, 6), 0x495057, 0, 0.48, 0); add(g, sph(0.045), 0xff3b3b, 0, 0.6, 0); for (const s of [-1, 1]) add(g, cyl(0.05, 0.05, 0.06, 8), 0x495057, s * 0.25, 0.2, 0, { r: [0, 0, PI / 2] }); } },
  { name: 'Cone Zone', build(g) { add(g, sph(0.2), SKIN, 0, 0.19, 0); eyes(g, 0.2, -0.17, 0.08, 0.05); add(g, cone(0.24, 0.5), 0xff7b00, 0, 0.55, 0); add(g, cyl(0.2, 0.22, 0.06), 0xffffff, 0, 0.47, 0); add(g, box(0.5, 0.04, 0.5), 0xff7b00, 0, 0.31, 0); } },
  { name: 'TV Face', build(g) { add(g, box(0.52, 0.4, 0.36), 0x343a40, 0, 0.2, 0); add(g, box(0.4, 0.28, 0.03), 0x9bf6ff, 0, 0.21, -0.185); for (const s of [-1, 1]) { add(g, box(0.06, 0.07, 0.02), 0x111111, s * 0.09, 0.25, -0.2); add(g, cyl(0.012, 0.012, 0.3, 6), 0x868e96, s * 0.1, 0.52, 0, { r: [0, 0, -s * 0.5] }); } add(g, box(0.14, 0.03, 0.02), 0x111111, 0, 0.13, -0.2); } },
  { name: 'Froggo', build(g) { add(g, sph(0.27), 0x51cf66, 0, 0.19, 0, { s: [1.15, 0.72, 1] }); for (const s of [-1, 1]) { add(g, sph(0.1), 0x51cf66, s * 0.15, 0.4, -0.05); add(g, sph(0.065), 0xffffff, s * 0.15, 0.42, -0.11); add(g, sph(0.035), 0x111111, s * 0.15, 0.43, -0.16); } add(g, box(0.3, 0.025, 0.03), 0x2b8a3e, 0, 0.14, -0.262); } },
  { name: 'Cyclops', build(g) { add(g, sph(0.26), 0x9d4edd, 0, 0.25, 0); add(g, sph(0.13), 0xffffff, 0, 0.29, -0.17); add(g, sph(0.065), 0x111111, 0, 0.29, -0.275); add(g, cone(0.05, 0.16, 8), 0xffe066, 0, 0.56, 0); add(g, box(0.16, 0.03, 0.03), 0x3c096c, 0, 0.1, -0.225); } },
  { name: 'Top Hat', build(g) { add(g, sph(0.21), SKIN, 0, 0.2, 0); eyes(g, 0.22, -0.18, 0.085, 0.05); add(g, box(0.2, 0.045, 0.04), 0x5c3d2e, 0, 0.12, -0.2); add(g, cyl(0.3, 0.3, 0.03), 0x212529, 0, 0.37, 0); add(g, cyl(0.19, 0.19, 0.3), 0x212529, 0, 0.53, 0); add(g, cyl(0.195, 0.195, 0.05), 0xe03131, 0, 0.42, 0); } },
  { name: 'Kitty', build(g) { add(g, box(0.46, 0.38, 0.4), 0xffa8d6, 0, 0.19, 0); for (const s of [-1, 1]) { add(g, cone(0.09, 0.17, 4), 0xffa8d6, s * 0.15, 0.46, 0); add(g, box(0.16, 0.012, 0.012), 0x333333, s * 0.2, 0.15, -0.205); } eyes(g, 0.24, -0.2, 0.11, 0.055); add(g, sph(0.03), 0xff5c8a, 0, 0.16, -0.21); } },
  { name: 'Alien', build(g) { add(g, sph(0.24), 0x8ce99a, 0, 0.3, 0, { s: [0.95, 1.3, 0.95] }); for (const s of [-1, 1]) add(g, sph(0.09), 0x111111, s * 0.1, 0.33, -0.17, { s: [0.8, 1.25, 0.6], r: [0, 0, s * 0.45] }); add(g, box(0.07, 0.015, 0.02), 0x2b8a3e, 0, 0.14, -0.2); } },
  { name: 'Donut', build(g) { add(g, tor(0.19, 0.095), 0xf4a261, 0, 0.29, 0); add(g, tor(0.19, 0.075), 0xff7ac3, 0, 0.29, -0.035); eyes(g, 0.31, -0.02, 0.07, 0.05); const sp = [0xffe066, 0x74c0fc, 0xffffff, 0x8ce99a]; for (let i = 0; i < 8; i++) { const a = i * PI / 4 + 0.3; add(g, box(0.05, 0.016, 0.016), sp[i % 4], Math.cos(a) * 0.19, 0.29 + Math.sin(a) * 0.19, -0.115, { r: [0, 0, a * 2] }); } } },
  { name: 'Bucket', build(g) { add(g, cyl(0.19, 0.25, 0.42), 0xced4da, 0, 0.24, 0); add(g, box(0.3, 0.07, 0.03), 0x111111, 0, 0.24, -0.215); for (const s of [-1, 1]) add(g, sph(0.028), 0xffffff, s * 0.07, 0.24, -0.225); add(g, tor(0.2, 0.012), 0x868e96, 0, 0.44, 0, { r: [PI / 2 - 0.5, 0, 0] }); } },
];

export const TORSOS = [
  { name: 'Stripy Tee', arm: 0xff6b6b, build(g) { const c = [0xff6b6b, 0xffffff]; for (let i = 0; i < 4; i++) add(g, box(0.52, 0.15, 0.3), c[i % 2], 0, 0.075 + i * 0.15, 0); } },
  { name: 'Barrel', arm: SKIN, build(g) { add(g, cyl(0.26, 0.26, 0.6), 0x9c6b3f, 0, 0.3, 0); add(g, cyl(0.3, 0.3, 0.42), 0xa97748, 0, 0.3, 0); for (const y of [0.13, 0.47]) add(g, cyl(0.305, 0.305, 0.045), 0x868e96, 0, y, 0); } },
  { name: 'Tuxedo', arm: 0x212529, build(g) { add(g, box(0.5, 0.6, 0.3), 0x212529, 0, 0.3, 0); add(g, box(0.16, 0.46, 0.02), 0xffffff, 0, 0.33, -0.152); for (const s of [-1, 1]) add(g, cone(0.045, 0.09, 4), 0xe03131, s * 0.05, 0.52, -0.17, { r: [0, 0, s * PI / 2] }); for (const y of [0.2, 0.32, 0.44]) add(g, sph(0.016), 0x212529, 0, y, -0.165); } },
  { name: 'Hot Dog', arm: 0xf4a261, build(g) { add(g, cyl(0.15, 0.15, 0.64), 0xe5383b, 0, 0.3, 0); for (const s of [-1, 1]) add(g, box(0.15, 0.56, 0.3), 0xf4a261, s * 0.19, 0.3, 0); add(g, tor(0.07, 0.016), 0xffd60a, 0, 0.42, -0.14, { s: [1, 2.4, 1] }); } },
  { name: 'Robo Chest', arm: 0x868e96, build(g) { add(g, box(0.54, 0.6, 0.32), 0xadb5bd, 0, 0.3, 0); add(g, box(0.3, 0.2, 0.02), 0x343a40, 0, 0.4, -0.165); const c = [0xff3b3b, 0xffe066, 0x51cf66]; for (let i = 0; i < 3; i++) add(g, sph(0.03), c[i], -0.1 + i * 0.1, 0.18, -0.165); } },
  { name: 'Jelly', arm: 0x63e6be, build(g) { add(g, sph(0.3), 0x63e6be, 0, 0.3, 0, { s: [0.95, 1.05, 0.7] }); add(g, sph(0.1), 0xc3fae8, -0.08, 0.42, -0.14); } },
  { name: 'Wizard Robe', arm: 0x5f3dc4, build(g) { add(g, cyl(0.16, 0.34, 0.62), 0x5f3dc4, 0, 0.3, 0); for (const [x, y] of [[-0.1, 0.2], [0.09, 0.36], [-0.03, 0.47], [0.14, 0.14]]) add(g, box(0.05, 0.05, 0.02), 0xffe066, x, y, -0.27 + y * 0.28, { r: [0, 0, PI / 4] }); add(g, cyl(0.345, 0.345, 0.04), 0xffe066, 0, 0.02, 0); } },
  { name: 'Present', arm: 0xe03131, build(g) { add(g, box(0.54, 0.56, 0.36), 0xe03131, 0, 0.28, 0); add(g, box(0.1, 0.57, 0.37), 0xffe066, 0, 0.28, 0); add(g, box(0.55, 0.1, 0.37), 0xffe066, 0, 0.3, 0); for (const s of [-1, 1]) add(g, tor(0.06, 0.02), 0xffe066, s * 0.07, 0.6, 0, { r: [0, PI / 2, 0] }); } },
  { name: 'Cactus', arm: 0x40c057, build(g) { add(g, cyl(0.22, 0.24, 0.64), 0x40c057, 0, 0.32, 0); for (let i = 0; i < 7; i++) { const a = i * 0.9; add(g, cone(0.014, 0.07, 4), 0xf8f9fa, Math.cos(a) * 0.23, 0.12 + i * 0.07, Math.sin(a) * 0.23, { r: [Math.sin(a) * PI / 2, 0, -Math.cos(a) * PI / 2] }); } add(g, sph(0.05), 0xff7ac3, 0.08, 0.66, 0); } },
  { name: 'Hoodie', arm: 0x339af0, build(g) { add(g, box(0.54, 0.6, 0.32), 0x339af0, 0, 0.3, 0); add(g, box(0.28, 0.13, 0.02), 0x1c7ed6, 0, 0.17, -0.165); add(g, sph(0.17), 0x1c7ed6, 0, 0.58, 0.14, { s: [1.2, 0.8, 0.8] }); for (const s of [-1, 1]) add(g, cyl(0.01, 0.01, 0.16, 5), 0xffffff, s * 0.05, 0.48, -0.165); } },
  { name: 'Life Ring', arm: SKIN, build(g) { add(g, box(0.36, 0.6, 0.24), 0x74c0fc, 0, 0.3, 0); add(g, tor(0.3, 0.09), 0xff922b, 0, 0.3, 0, { r: [PI / 2, 0, 0] }); for (let i = 0; i < 4; i++) { const a = i * PI / 2 + PI / 4; add(g, box(0.13, 0.19, 0.13), 0xffffff, Math.cos(a) * 0.3, 0.3, Math.sin(a) * 0.3, { r: [0, -a, 0] }); } } },
  { name: 'Disco', arm: 0xf06595, build(g) { add(g, geo('ico', () => new THREE.IcosahedronGeometry(0.33, 0)), 0xf06595, 0, 0.31, 0, { s: [0.95, 1, 0.75] }); add(g, geo('ico2', () => new THREE.IcosahedronGeometry(0.12, 0)), 0xffe066, 0, 0.36, -0.22); } },
];

// legs: add static parts to g, or put swinging parts in L / R (hip pivots at y = 0.75)
export const LEGS = [
  { name: 'Jeans', build(g, L, R) { for (const p of [L, R]) { add(p, box(0.17, 0.62, 0.19), 0x3b5bdb, 0, -0.34, 0); add(p, box(0.19, 0.11, 0.3), 0xf8f9fa, 0, -0.695, -0.05); } } },
  { name: 'Stilts', build(g, L, R) { for (const p of [L, R]) { add(p, cyl(0.035, 0.035, 0.7, 6), 0x9c6b3f, 0, -0.35, 0); add(p, box(0.14, 0.05, 0.2), 0x5c3d2e, 0, -0.72, -0.03); add(p, box(0.12, 0.04, 0.1), 0x5c3d2e, 0, -0.2, -0.04); } } },
  { name: 'Springs', build(g, L, R) { for (const p of [L, R]) { for (let i = 0; i < 5; i++) add(p, tor(0.075, 0.018), 0xced4da, 0, -0.1 - i * 0.125, 0, { r: [PI / 2 + 0.25, 0, 0] }); add(p, box(0.2, 0.08, 0.28), 0xe03131, 0, -0.71, -0.03); } } },
  { name: 'Chicken', build(g, L, R) { for (const p of [L, R]) { add(p, sph(0.1), 0xfff3bf, 0, -0.1, 0, { s: [1, 1.3, 1] }); add(p, cyl(0.022, 0.022, 0.52, 6), 0xffa94d, 0, -0.46, 0); for (const a of [-0.5, 0, 0.5]) add(p, box(0.03, 0.03, 0.17), 0xffa94d, Math.sin(a) * 0.07, -0.735, -0.07, { r: [0, -a, 0] }); } } },
  { name: 'Wheels', build(g, L, R, ud) { add(g, box(0.2, 0.42, 0.2), 0x495057, 0, 0.52, 0); const w = new THREE.Group(); w.position.y = 0.26; g.add(w); add(w, cyl(0.03, 0.03, 0.62, 6), 0x868e96, 0, 0, 0, { r: [0, 0, PI / 2] }); for (const s of [-1, 1]) { add(w, cyl(0.26, 0.26, 0.1, 16), 0x212529, s * 0.3, 0, 0, { r: [0, 0, PI / 2] }); add(w, box(0.11, 0.4, 0.06), 0xffe066, s * 0.3, 0, 0); add(w, box(0.11, 0.06, 0.4), 0xffe066, s * 0.3, 0, 0); } ud.wheel = w; } },
  { name: 'Rocket Boots', build(g, L, R) { for (const p of [L, R]) { add(p, box(0.15, 0.4, 0.17), 0x748ffc, 0, -0.22, 0); add(p, cyl(0.1, 0.13, 0.24, 10), 0xadb5bd, 0, -0.52, 0); add(p, cone(0.09, 0.2, 8), 0xff922b, 0, -0.69, 0, { r: [PI, 0, 0] }); add(p, cone(0.05, 0.12, 8), 0xffe066, 0, -0.67, 0, { r: [PI, 0, 0] }); } } },
  { name: 'Tentacles', build(g, L, R) { for (const [p, s] of [[L, -1], [R, 1]]) for (const dz of [-0.09, 0.09]) { add(p, cyl(0.07, 0.045, 0.4, 8), 0x9775fa, s * 0.02, -0.2, dz, { r: [dz * 2, 0, s * 0.12] }); add(p, cyl(0.045, 0.015, 0.36, 8), 0x9775fa, s * 0.07, -0.56, dz * 1.6, { r: [dz * 3, 0, s * 0.3] }); } } },
  { name: 'Peg & Boot', build(g, L, R) { add(L, cyl(0.05, 0.03, 0.72, 8), 0x9c6b3f, 0, -0.37, 0); add(L, cyl(0.09, 0.09, 0.06, 8), 0x5c3d2e, 0, -0.03, 0); add(R, box(0.17, 0.5, 0.19), 0x5c3d2e, 0, -0.27, 0); add(R, box(0.2, 0.24, 0.32), 0x212529, 0, -0.63, -0.05); add(R, box(0.21, 0.05, 0.2), 0xffe066, 0, -0.5, 0); } },
  { name: 'Hover Skirt', build(g, L, R, ud) { const h = new THREE.Group(); g.add(h); add(h, cyl(0.2, 0.42, 0.42, 16), 0x22b8cf, 0, 0.56, 0); add(h, tor(0.4, 0.045), 0x99e9f2, 0, 0.34, 0, { r: [PI / 2, 0, 0] }); add(h, cone(0.2, 0.26, 12), 0xfff3bf, 0, 0.16, 0, { r: [PI, 0, 0] }); ud.hover = h; } },
  { name: 'Stubby', build(g, L, R) { add(g, box(0.5, 0.36, 0.3), 0x2f9e44, 0, 0.58, 0); for (const p of [L, R]) { add(p, box(0.16, 0.26, 0.17), 0x2f9e44, 0, -0.47, 0); add(p, box(0.24, 0.16, 0.38), 0xff6b6b, 0, -0.67, -0.07); add(p, box(0.245, 0.05, 0.385), 0xffffff, 0, -0.73, -0.07); } } },
  { name: 'Tank Treads', build(g, L, R) { add(g, box(0.34, 0.4, 0.3), 0x5c940d, 0, 0.55, 0); for (const s of [-1, 1]) { add(g, box(0.2, 0.3, 0.72), 0x343a40, s * 0.27, 0.16, 0); add(g, box(0.21, 0.2, 0.5), 0x5c940d, s * 0.27, 0.21, 0); for (const z of [-0.26, 0, 0.26]) add(g, cyl(0.075, 0.075, 0.215, 10), 0x868e96, s * 0.27, 0.12, z, { r: [0, 0, PI / 2] }); } } },
  { name: 'Flippers', build(g, L, R) { for (const p of [L, R]) { add(p, box(0.15, 0.64, 0.17), 0x20c997, 0, -0.33, 0); add(p, box(0.3, 0.05, 0.5), 0x94d82d, 0, -0.725, -0.2); add(p, box(0.2, 0.06, 0.2), 0x94d82d, 0, -0.72, 0.06); } } },
];

export function gooberTitle(look) {
  return `${HEADS[look.h % HEADS.length].name} + ${TORSOS[look.t % TORSOS.length].name} + ${LEGS[look.l % LEGS.length].name}`;
}

export function buildCharacter(look) {
  const g = new THREE.Group(), ud = g.userData;
  const legs = new THREE.Group(), L = new THREE.Group(), R = new THREE.Group();
  L.position.set(-0.13, 0.75, 0); R.position.set(0.13, 0.75, 0);
  legs.add(L, R); g.add(legs);
  LEGS[look.l % LEGS.length].build(legs, L, R, ud);
  ud.L = L.children.length ? L : null; ud.R = R.children.length ? R : null;

  const torsoDef = TORSOS[look.t % TORSOS.length];
  const torso = new THREE.Group(); torso.position.y = 0.75; torsoDef.build(torso); g.add(torso);
  const head = new THREE.Group(); head.position.y = 1.37; HEADS[look.h % HEADS.length].build(head); g.add(head);

  const armR = new THREE.Group(); armR.position.set(0.36, 1.25, 0);
  add(armR, box(0.11, 0.11, 0.44), torsoDef.arm, 0, 0, -0.2);
  add(armR, sph(0.07), SKIN, 0, 0, -0.44);
  const gunMount = new THREE.Group(); gunMount.position.set(0, 0.03, -0.46); armR.add(gunMount);
  const armL = new THREE.Group(); armL.position.set(-0.36, 1.27, 0);
  add(armL, box(0.11, 0.44, 0.11), torsoDef.arm, 0, -0.2, 0);
  add(armL, sph(0.07), SKIN, 0, -0.44, 0);
  g.add(armR, armL);

  ud.torso = torso; ud.head = head; ud.armR = armR; ud.armL = armL; ud.gunMount = gunMount;
  // fuse it: body + still leg parts are one shape; head, arms and swinging legs are one shape each
  const li = look.l % LEGS.length, ti = look.t % TORSOS.length, hi = look.h % HEADS.length;
  for (const [o, k] of [[L, 'LL' + li], [R, 'LR' + li], [ud.wheel, 'LW' + li], [ud.hover, 'LH' + li], [head, 'H' + hi], [armR, 'AR' + torsoDef.arm], [armL, 'AL' + torsoDef.arm], [gunMount, null]])
    if (o) { o.userData.anim = true; o.userData.key = k; }
  bake(g, 'T' + ti + 'L' + li);
  return g;
}

// animate a character built by buildCharacter. sp = ground speed, ph = walk phase, t = seconds
export function animateCharacter(ud, sp, ph, t, pitch) {
  const sw = Math.sin(ph) * Math.min(1, sp / 5) * 0.75;
  if (ud.L) ud.L.rotation.x = sw;
  if (ud.R) ud.R.rotation.x = -sw;
  if (ud.wheel) ud.wheel.rotation.x = -ph * 1.5;
  if (ud.hover) ud.hover.position.y = Math.sin(t * 4) * 0.04;
  ud.armL.rotation.x = -sw * 0.8;
  ud.armR.rotation.x = pitch;
  ud.head.rotation.x = pitch * 0.5;
}

// A horde gremlin: round body, big eyes, teeth, horns and pointy ears. T = an entry of HORDE (for its colours and kind).
// Each kind gets its own twist: bats have wings, hoppers big springy legs, boomers a fuse, spitters a long snout.
// Returns the fused shapes ({ body, outline }) so a whole crowd can be drawn at once.
export function gremlinGeo(T) {
  const g = new THREE.Group(), fly = T.fly, feetY = fly ? 0.22 : 0;
  add(g, sph(0.4), T.color, 0, 0.52, 0, { s: T.boom ? [1.12, 1.12, 1.12] : [1, 1.05, 0.95] });
  eyes(g, 0.68, -0.31, 0.15, 0.1);
  if (T.spit) { // a tube of a mouth, always ready to spit
    add(g, cyl(0.12, 0.16, 0.34, 10), T.dark, 0, 0.42, -0.48, { r: [PI / 2, 0, 0] });
    add(g, cyl(0.09, 0.09, 0.02, 10), 0x2b1b4b, 0, 0.42, -0.655, { r: [PI / 2, 0, 0] });
  } else add(g, box(0.36, 0.08, 0.05), 0x2b1b4b, 0, 0.4, -0.36);
  if (T.boom) { // a fuse and a spark on top
    add(g, cyl(0.03, 0.03, 0.3, 6), 0x343a40, 0, 1.08, 0, { r: [0, 0, 0.3] });
    add(g, sph(0.07), 0xffe066, -0.05, 1.24, 0);
    for (const y of [0.34, 0.7]) add(g, tor(0.4, 0.035), T.dark, 0, y, 0, { r: [PI / 2, 0, 0] });
  }
  for (const s of [-1, 1]) {
    if (!T.spit) add(g, cone(0.04, 0.1, 4), 0xffffff, s * 0.1, 0.4, -0.39, { r: [PI, 0, 0] });      // teeth
    if (!T.boom) add(g, cone(0.07, 0.26, 6), T.dark, s * 0.2, 0.98, 0, { r: [0, 0, -s * 0.45] });   // horns
    add(g, cone(0.1, 0.32, 4), T.color, s * 0.44, 0.66, 0.02, { r: [0, 0, -s * 1.25] });             // ears
    if (fly) { // wings
      add(g, box(0.62, 0.04, 0.4), T.dark, s * 0.66, 0.66, 0.08, { r: [0, 0, s * 0.35] });
      add(g, box(0.36, 0.04, 0.26), T.color, s * 1.02, 0.84, 0.1, { r: [0, 0, s * 0.7] });
    } else add(g, box(0.1, 0.1, 0.32), T.dark, s * 0.38, 0.46, -0.2);                                // grabby arms
    if (T.hop) { // big springy legs
      add(g, box(0.14, 0.3, 0.16), T.dark, s * 0.24, 0.2, 0.14, { r: [0.6, 0, 0] });
      add(g, box(0.2, 0.1, 0.46), T.dark, s * 0.24, 0.05, -0.08);
    } else add(g, box(0.18, 0.12, fly ? 0.18 : 0.3), T.dark, s * 0.17, 0.06 + feetY, -0.05);        // feet
  }
  bake(g, 'gremlin' + T.key);
  return { body: g.children.find(c => c.userData.baked === 1).geometry, outline: g.children.find(c => c.userData.baked === 2).geometry };
}

// toy guns, pointing -Z, origin at the grip
export function buildGun(w) { return bake(gunParts(w), 'gun' + w); }
function gunParts(w) {
  const g = new THREE.Group();
  if (w === 0) {
    add(g, box(0.07, 0.09, 0.3), 0x29c7ff, 0, 0.04, -0.12); add(g, box(0.06, 0.15, 0.08), 0x1b6fa8, 0, -0.06, 0.0); add(g, box(0.075, 0.095, 0.05), 0xff7b00, 0, 0.04, -0.29);
  } else if (w === 1) {
    for (const s of [-1, 1]) add(g, cyl(0.03, 0.03, 0.62, 8), 0x8d99ae, s * 0.035, 0.05, -0.36, { r: [PI / 2, 0, 0] });
    add(g, box(0.1, 0.1, 0.32), 0xa0522d, 0, 0.02, 0.08); add(g, box(0.12, 0.07, 0.18), 0xff8a1f, 0, 0.005, -0.26); add(g, box(0.06, 0.13, 0.07), 0x6b3a1a, 0, -0.07, 0);
  } else if (w === 2) {
    add(g, cyl(0.09, 0.09, 0.8, 12), 0x5be04a, 0, 0.09, -0.2, { r: [PI / 2, 0, 0] }); add(g, cone(0.085, 0.2, 12), 0xff4d4d, 0, 0.09, -0.68, { r: [-PI / 2, 0, 0] });
    add(g, cyl(0.12, 0.09, 0.1, 12), 0x2d6a4f, 0, 0.09, 0.24, { r: [PI / 2, 0, 0] }); add(g, box(0.06, 0.14, 0.08), 0x2d6a4f, 0, -0.05, -0.08); add(g, box(0.03, 0.07, 0.1), 0xffe066, 0, 0.21, -0.2);
  } else if (w === 4) { // burst rifle: long body, three little barrels, stock and a sight
    add(g, box(0.08, 0.1, 0.5), 0xff3b6b, 0, 0.05, -0.2); add(g, box(0.07, 0.09, 0.22), 0x9d174d, 0, 0.03, 0.16);
    for (const s of [-1, 0, 1]) add(g, cyl(0.016, 0.016, 0.24, 6), 0xf8f9fa, s * 0.026, 0.055 + (s ? 0 : 0.026), -0.56, { r: [PI / 2, 0, 0] });
    add(g, box(0.06, 0.14, 0.07), 0x9d174d, 0, -0.07, 0); add(g, box(0.05, 0.16, 0.07), 0xffe066, 0, -0.08, -0.22); add(g, box(0.03, 0.05, 0.1), 0xffe066, 0, 0.125, -0.12);
  } else {
    add(g, cyl(0.11, 0.11, 0.2, 10), 0xc65bff, 0, 0.04, -0.12, { r: [PI / 2, 0, 0] }); add(g, cyl(0.07, 0.07, 0.36, 10), 0x7b2cbf, 0, 0.07, -0.38, { r: [PI / 2, 0, 0] });
    add(g, cyl(0.08, 0.08, 0.04, 10), 0xffe066, 0, 0.07, -0.56, { r: [PI / 2, 0, 0] }); add(g, box(0.07, 0.14, 0.09), 0x5a189a, 0, -0.07, 0.03); add(g, box(0.09, 0.09, 0.24), 0x5a189a, 0, 0.03, 0.12);
  }
  return g;
}
