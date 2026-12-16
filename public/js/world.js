// Turns a generated map into Three.js meshes (one big merged mesh so it draws fast),
// plus pickups and name tags.
import * as THREE from 'three';
import { WEAPONS, BOOSTS } from '/shared/constants.js';
import { STATS, SLOTS } from '/shared/rogue.js';
import { buildGun } from './character.js';

let gridTex = null;
function gridTexture() {
  if (gridTex) return gridTex;
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 260; i++) { g.fillStyle = `rgba(0,0,0,${Math.random() * 0.045})`; g.fillRect(Math.random() * 128, Math.random() * 128, 2 + Math.random() * 7, 2 + Math.random() * 7); }
  g.strokeStyle = 'rgba(0,0,0,0.2)'; g.lineWidth = 3; g.strokeRect(0, 0, 128, 128);
  gridTex = new THREE.CanvasTexture(c);
  gridTex.wrapS = gridTex.wrapT = THREE.RepeatWrapping;
  gridTex.colorSpace = THREE.SRGBColorSpace;
  gridTex.anisotropy = 4;
  return gridTex;
}

const newArr = () => ({ pos: [], nor: [], col: [], uv: [], idx: [] });
const tmpC = new THREE.Color();

let BED_Y = 0; // the bottom of the current map
function pushBox(A, b, k) {
  tmpC.setHex(b.c);
  const r = tmpC.r * k, g = tmpC.g * k, bl = tmpC.b * k;
  const { x0, y0, z0, x1, y1, z1 } = b;
  const quad = (v, nx, ny, nz, ua, ub) => {
    const i = A.pos.length / 3;
    for (let q = 0; q < 4; q++) {
      const p = v[q];
      A.pos.push(p[0], p[1], p[2]); A.nor.push(nx, ny, nz); A.col.push(r, g, bl); A.uv.push(p[ua] / 2, p[ub] / 2);
    }
    A.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  };
  quad([[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], 1, 0, 0, 2, 1);
  quad([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], -1, 0, 0, 2, 1);
  quad([[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], 0, 1, 0, 0, 2);
  if (y0 > BED_Y + 0.01) quad([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], 0, -1, 0, 0, 2); // (nobody sees the underside of what sits on bedrock)
  quad([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], 0, 0, 1, 0, 1);
  quad([[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], 0, 0, -1, 0, 1);
}

// every box gets a slightly different shade so walls do not look flat
const shadeK = i => 0.93 + ((i * 2654435761 >>> 0) % 1000) / 1000 * 0.14;
function toGeo(A) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(A.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(A.nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(A.col, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(A.uv, 2));
  g.setIndex(A.idx);
  return g;
}

export function buildWorldMesh(map, world) {
  const group = new THREE.Group(), T = map.theme, trash = [];
  BED_Y = map.bed || 0;
  const keep = o => { trash.push(o); return o; };
  // The map is cut into square chunks, one mesh each (two if it has glowing bits). The browser then only draws the chunks
  // that are on screen, and the shadow pass only the ones near you. (It used to be one mesh for the whole map, so all of
  // it was drawn twice every frame, even what was behind you: the biggest cost on slower graphics chips.)
  const CHUNK = 60, chunks = new Map();
  const chunkOf = (x, z) => { const key = Math.floor(x / CHUNK) + ',' + Math.floor(z / CHUNK); let c = chunks.get(key); if (!c) chunks.set(key, c = { lit: newArr(), glow: newArr(), geo: [null, null] }); return c; };
  const ranges = []; // for each box: [its chunk, glow?, first corner, how many corners] so it can be hidden if it gets blown up
  map.boxes.forEach((b, i) => {
    if (b.f & 4) { ranges.push(null); return; } // already blown up
    const c = chunkOf((b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2), gl = (b.f & 2) ? 1 : 0, A = gl ? c.glow : c.lit, v0 = A.pos.length / 3;
    pushBox(A, b, gl ? 1 : shadeK(i));
    ranges.push([c, gl, v0, A.pos.length / 3 - v0]);
  });
  const nStatic = map.boxes.length;
  const lit = newArr(); // (hills)

  // hills
  const hillC = new THREE.Color(T.hill), grassC = new THREE.Color(T.grass);
  for (const h of map.hills) {
    const n = Math.max(8, Math.ceil(h.r * 2)), st = (h.r * 2) / n, base = lit.pos.length / 3, hs = [];
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
      const x = h.x - h.r + i * st, z = h.z - h.r + j * st, y = world.hillH(x, z), e = 0.3;
      const gx = (world.hillH(x + e, z) - world.hillH(x - e, z)) / (2 * e), gz = (world.hillH(x, z + e) - world.hillH(x, z - e)) / (2 * e), l = Math.hypot(gx, 1, gz);
      hs.push(y);
      lit.pos.push(x, y > 0.001 ? y : -0.06, z); lit.nor.push(-gx / l, 1 / l, -gz / l);
      tmpC.copy(grassC).lerp(hillC, Math.min(1, y / Math.max(1, h.h)));
      const v = 0.94 + (((i * 7 + j * 13) % 10) / 10) * 0.1;
      lit.col.push(tmpC.r * v, tmpC.g * v, tmpC.b * v); lit.uv.push(x / 2, z / 2);
    }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const a = j * (n + 1) + i, b2 = a + 1, c = a + n + 1, d = c + 1;
      if (hs[a] + hs[b2] + hs[c] + hs[d] <= 0.004) continue;
      lit.idx.push(base + a, base + c, base + b2, base + b2, base + c, base + d);
    }
  }

  const tex = gridTexture();
  const litMat = keep(new THREE.MeshLambertMaterial({ vertexColors: true, map: tex })), glowMat0 = keep(new THREE.MeshBasicMaterial({ vertexColors: true }));
  const addMesh = (A, mat, shadow) => {
    const geo = keep(toGeo(A)); geo.computeBoundingSphere(); // (now, before any box is hidden far below: that would make the chunk look huge)
    const m = new THREE.Mesh(geo, mat); m.castShadow = shadow; m.receiveShadow = true; group.add(m); return geo;
  };
  if (lit.idx.length) addMesh(lit, litMat, true); // hills
  for (const c of chunks.values()) {
    if (c.lit.idx.length) c.geo[0] = addMesh(c.lit, litMat, true);
    if (c.glow.idx.length) c.geo[1] = addMesh(c.glow, glowMat0, false);
    c.lit = c.glow = null; // (the corner lists are not needed any more)
  }

  // ground (on newer maps the ground is made of boxes you can blow up; this is the bedrock under all of it)
  const bed = map.bed || 0, size = map.half * 2 + 3, gtex = keep(tex.clone());
  gtex.needsUpdate = true; gtex.repeat.set(size / 2, size / 2);
  const ground = new THREE.Mesh(keep(new THREE.PlaneGeometry(size, size)), keep(new THREE.MeshLambertMaterial({ color: bed < 0 ? 0x3a3440 : T.road, map: gtex })));
  ground.rotation.x = -Math.PI / 2; ground.position.y = bed; ground.receiveShadow = true;
  group.add(ground);
  // the countryside around the map. On maps with an underground it is a frame AROUND the map, not one big sheet under it:
  // a sheet just below the street covered every hole when seen from above (it is one-sided, so from below it vanished).
  const farMat = keep(new THREE.MeshLambertMaterial({ color: new THREE.Color(T.grass).multiplyScalar(0.8) })), F = 1500, H = map.half;
  const farPieces = bed < 0 ? [[-F, -F, F, -H], [-F, H, F, F], [-F, -H, -H, H], [H, -H, F, H]] : [[-F, -F, F, F]]; // [x0, z0, x1, z1]
  for (const [x0, z0, x1, z1] of farPieces) {
    const far = new THREE.Mesh(keep(new THREE.PlaneGeometry(x1 - x0, z1 - z0)), farMat);
    far.rotation.x = -Math.PI / 2; far.position.set((x0 + x1) / 2, -0.12, (z0 + z1) / 2);
    group.add(far);
  }

  // trees and other round props
  const propMat = keep(new THREE.MeshLambertMaterial({ color: 0xffffff }));
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s3 = new THREE.Vector3(), p3 = new THREE.Vector3();
  for (const type of ['cone', 'ball']) {
    const list = map.props.filter(p => p.t === type);
    if (!list.length) continue;
    const geo = keep(type === 'cone' ? new THREE.ConeGeometry(0.62, 1.5, 9) : new THREE.IcosahedronGeometry(0.62, 1));
    const im = new THREE.InstancedMesh(geo, propMat, list.length);
    list.forEach((p, i) => {
      p3.set(p.x, p.y + (type === 'cone' ? p.s * 0.6 : p.s * 0.42), p.z); s3.set(p.s, p.s, p.s);
      m4.compose(p3, q, s3); im.setMatrixAt(i, m4); im.setColorAt(i, tmpC.setHex(p.c));
    });
    im.castShadow = true; im.frustumCulled = false;
    group.add(im);
  }

  // sky dome
  const skyGeo = keep(new THREE.SphereGeometry(1400, 24, 14));
  const top = new THREE.Color(T.skyTop), bot = new THREE.Color(T.skyBot), sp = skyGeo.attributes.position, sc = [];
  for (let i = 0; i < sp.count; i++) { const t = Math.min(1, Math.max(0, sp.getY(i) / 1400 * 1.6 + 0.05)); tmpC.copy(bot).lerp(top, t); sc.push(tmpC.r, tmpC.g, tmpC.b); }
  skyGeo.setAttribute('color', new THREE.Float32BufferAttribute(sc, 3));
  const sky = new THREE.Mesh(skyGeo, keep(new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false })));
  sky.renderOrder = -10;
  group.add(sky);

  // clouds
  const cloudGeo = keep(new THREE.BoxGeometry(1, 1, 1)), cloudMat = keep(new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, fog: false }));
  const clouds = new THREE.InstancedMesh(cloudGeo, cloudMat, 26);
  for (let i = 0; i < 26; i++) {
    const cx = (Math.random() - 0.5) * 700, cz = (Math.random() - 0.5) * 700;
    p3.set(cx, 75 + Math.random() * 60, cz); s3.set(18 + Math.random() * 40, 5 + Math.random() * 6, 12 + Math.random() * 26);
    m4.compose(p3, q, s3); clouds.setMatrixAt(i, m4);
  }
  clouds.frustumCulled = false;
  group.add(clouds);

  // Bits added while playing (what is left when something is blown apart, and rubble) live in tiles of the map,
  // one small mesh per tile, rebuilt when something in that tile changes.
  const glowMat = glowMat0;
  const TILE = 24, tiles = new Map(), tileOf = new Map(), dirtyTiles = new Set();
  const staticDirty = new Set(); // chunk geometries with hidden boxes to upload
  const rebuildTile = key => {
    const T0 = tiles.get(key); if (!T0) return;
    for (const m of T0.meshes) { group.remove(m); m.geometry.dispose(); }
    T0.meshes = [];
    const L = newArr(), Gl = newArr();
    for (const i of T0.list) { const b = map.boxes[i]; if (b && !(b.f & 4)) pushBox((b.f & 2) ? Gl : L, b, (b.f & 2) ? 1 : shadeK(i)); }
    for (const [A, mat] of [[L, litMat], [Gl, glowMat]]) {
      if (!A.idx.length) continue;
      const m = new THREE.Mesh(toGeo(A), mat); m.castShadow = mat === litMat; m.receiveShadow = true;
      group.add(m); T0.meshes.push(m);
    }
  };
  // things falling down: each is a temporary mesh that drops and is then removed
  const falling = [];
  return {
    group, sky,
    update(t) {
      clouds.position.x = (t * 1.5) % 120;
      if (staticDirty.size) { // hidden boxes: upload the changed corners once a frame, not once per box
        for (const geo of staticDirty) geo.attributes.position.needsUpdate = true;
        staticDirty.clear();
      }
      let n = 0;
      for (const key of dirtyTiles) { rebuildTile(key); dirtyTiles.delete(key); if (++n >= 8) break; }
      const now = performance.now();
      for (let k = falling.length - 1; k >= 0; k--) {
        const f = falling[k], s = (now - f.t0) / 1000, d = Math.min(f.drop, 12 * s * s);
        f.mesh.position.y = -d;
        if (s * 1000 >= f.ms + 60) { group.remove(f.mesh); f.mesh.geometry.dispose(); falling.splice(k, 1); }
      }
    },
    // make box i of map.boxes vanish
    hide(i) {
      const key = tileOf.get(i);
      if (key !== undefined) { const T0 = tiles.get(key); if (T0) T0.list.delete(i); dirtyTiles.add(key); tileOf.delete(i); return; }
      const r = i < nStatic ? ranges[i] : null, geo = r && r[0].geo[r[1]];
      if (!geo) return;
      const p = geo.attributes.position, y = -500; // (squashed to one point far below: invisible)
      for (let k = 0; k < r[3]; k++) p.setXYZ(r[2] + k, 0, y, 0);
      ranges[i] = null; staticDirty.add(geo);
    },
    // show box i of map.boxes (just added)
    add(i) {
      const b = map.boxes[i]; if (!b) return;
      const key = Math.floor((b.x0 + b.x1) / 2 / TILE) + ',' + Math.floor((b.z0 + b.z1) / 2 / TILE);
      let T0 = tiles.get(key); if (!T0) { T0 = { list: new Set(), meshes: [] }; tiles.set(key, T0); }
      T0.list.add(i); tileOf.set(i, key); dirtyTiles.add(key);
    },
    // boxes (indices) that broke loose: draw a copy of them falling `drop` metres over `ms` milliseconds
    fall(idx, drop, ms) {
      const L = newArr();
      for (const i of idx) { const b = map.boxes[i]; if (b) pushBox(L, b, shadeK(i)); }
      if (!L.idx.length) return;
      const mesh = new THREE.Mesh(toGeo(L), litMat); mesh.castShadow = true;
      group.add(mesh); falling.push({ mesh, drop, ms, t0: performance.now() });
    },
    dispose() {
      for (const o of trash) o.dispose(); clouds.dispose();
      for (const T0 of tiles.values()) for (const m of T0.meshes) m.geometry.dispose();
      for (const f of falling) f.mesh.geometry.dispose();
    },
  };
}

// ---------- pickups ----------
const iconCache = new Map();
function iconTexture(icon, color) {
  const key = icon + color;
  let t = iconCache.get(key);
  if (t) return t;
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#' + color.toString(16).padStart(6, '0');
  g.beginPath(); g.arc(64, 64, 58, 0, Math.PI * 2); g.fill();
  g.lineWidth = 8; g.strokeStyle = '#2b1b4b'; g.stroke();
  g.font = '70px "Segoe UI Emoji", "Apple Color Emoji", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(icon, 64, 70);
  t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  iconCache.set(key, t);
  return t;
}
// a floating word label, e.g. "+6 HEALTH", in the bonus's own colour
const labelCache = new Map();
function labelTexture(text, color) {
  const key = text + color;
  let t = labelCache.get(key);
  if (t) return t;
  const c = document.createElement('canvas'); c.width = 512; c.height = 96;
  const g = c.getContext('2d');
  g.font = '900 58px "Trebuchet MS", system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 14; g.strokeStyle = '#2b1b4b'; g.lineJoin = 'round';
  g.strokeText(text, 256, 50); g.fillStyle = '#' + color.toString(16).padStart(6, '0'); g.fillText(text, 256, 50);
  t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  labelCache.set(key, t);
  return t;
}
// a big golden letter for the B-O-N-K hunt
const letterCache = new Map();
function letterTexture(ch) {
  let t = letterCache.get(ch);
  if (t) return t;
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  g.font = '900 210px "Trebuchet MS", system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 26; g.strokeStyle = '#2b1b4b'; g.lineJoin = 'round'; g.strokeText(ch, 128, 138);
  const grad = g.createLinearGradient(0, 40, 0, 230); grad.addColorStop(0, '#fff3a8'); grad.addColorStop(0.5, '#ffd23f'); grad.addColorStop(1, '#ff8a1f');
  g.fillStyle = grad; g.fillText(ch, 128, 138);
  t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  letterCache.set(ch, t);
  return t;
}
const tallBeamGeo = new THREE.CylinderGeometry(0.18, 0.5, 40, 10, 1, true).translate(0, 20, 0);
const RAINBOW = [0xff5fa2, 0xffd23f, 0x5be04a, 0x3fe0ff, 0xc65bff];
const gemGeo = new THREE.OctahedronGeometry(0.42, 0), gemRimGeo = new THREE.OctahedronGeometry(0.5, 0);
const gemRimMat = new THREE.MeshBasicMaterial({ color: 0x2b1b4b, side: THREE.BackSide });
const ringGeo = new THREE.TorusGeometry(0.9, 0.06, 6, 28).rotateX(Math.PI / 2);
const beamGeo = new THREE.CylinderGeometry(0.1, 0.3, 11, 8, 1, true).translate(0, 5.5, 0);
const padGeo = new THREE.CylinderGeometry(0.75, 0.75, 0.06, 20);
const beaconGeo = new THREE.CylinderGeometry(0.16, 0.42, 16, 10, 1, true).translate(0, 8, 0);

// gamble machine parts
const REEL = ['🍒', '🔔', '💎', '⭐', '💀'];
const macBodyGeo = new THREE.BoxGeometry(1.1, 2, 0.8), macRimGeo = new THREE.BoxGeometry(1.22, 2.12, 0.92), macFaceGeo = new THREE.PlaneGeometry(0.95, 0.5);
const macFaceMat = new THREE.MeshBasicMaterial({ color: 0x2b1b4b }), macTopGeo = new THREE.SphereGeometry(0.22, 12, 8), macStickGeo = new THREE.CylinderGeometry(0.05, 0.05, 0.8, 6);
const macStickMat = new THREE.MeshBasicMaterial({ color: 0x9aa0b4 }), macKnobGeo = new THREE.SphereGeometry(0.13, 10, 8);

// p: { k: 'g' | 'b', t: type, x, y, z, on }
export function makePickup(p) {
  const g = new THREE.Group();
  g.position.set(p.x, p.y, p.z);
  const pad = new THREE.Mesh(padGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.75 }));
  pad.position.y = -0.1;
  const item = new THREE.Group(); item.position.y = 0.75;
  g.add(pad, item);
  let beacon = null;
  if (p.k === 'g') {
    beacon = new THREE.Mesh(beaconGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
    g.add(beacon);
  }
  // A B-O-N-K letter: a huge golden letter, a very tall colour-changing beam you can see across the map, and ripple rings.
  let ltr = null;
  if (p.k === 'l') {
    const glow = () => new THREE.MeshBasicMaterial({ color: 0xffd23f, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: letterTexture('BONK'[p.t] || 'B'), transparent: true })); sp.scale.set(2.2, 2.2, 1); sp.position.y = 1.5;
    const beam = new THREE.Mesh(tallBeamGeo, glow()), rings = [new THREE.Mesh(ringGeo, glow()), new THREE.Mesh(ringGeo, glow()), new THREE.Mesh(ringGeo, glow())];
    g.add(sp, beam, ...rings);
    pad.material.color.setHex(0xffd23f); pad.material.opacity = 0.95;
    ltr = { sp, beam, rings };
  }
  // A permanent bonus (rogue-like) is made to stand out: a spinning gem in its own colour, its icon and a word label
  // floating above, a bright pulsing beam, and rings that ripple out along the ground.
  let bonus = null;
  if (p.k === 's') {
    const B = STATS[p.t], glow = () => new THREE.MeshBasicMaterial({ color: B.color, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
    const gem = new THREE.Mesh(gemGeo, new THREE.MeshBasicMaterial({ color: B.color })); gem.add(new THREE.Mesh(gemRimGeo, gemRimMat)); gem.position.y = 0.85;
    const icon = new THREE.Sprite(new THREE.SpriteMaterial({ map: iconTexture(B.icon, B.color) })); icon.scale.set(0.95, 0.95, 1); icon.position.y = 1.95;
    const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: labelTexture(B.label, B.color), depthTest: true, transparent: true })); label.scale.set(3.2, 0.6, 1); label.position.y = 2.75;
    const beam = new THREE.Mesh(beamGeo, glow()), rings = [new THREE.Mesh(ringGeo, glow()), new THREE.Mesh(ringGeo, glow())];
    g.add(gem, icon, label, beam, ...rings);
    pad.material.color.setHex(B.color); pad.material.opacity = 0.95;
    bonus = { gem, icon, label, beam, rings };
  }
  // A gamble machine (rogue-like): a chunky cabinet in its own colour, three reels that spin when someone plays,
  // a lever, its name on top, and the price for YOU floating over it.
  let mac = null;
  if (p.k === 'm') {
    const M = SLOTS[p.t] || SLOTS[0], glow = () => new THREE.MeshBasicMaterial({ color: M.color, transparent: true, opacity: 0.4, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
    const body = new THREE.Mesh(macBodyGeo, new THREE.MeshBasicMaterial({ color: M.color })); body.position.y = 1.0;
    const rim = new THREE.Mesh(macRimGeo, gemRimMat); rim.position.y = 1.0;
    const face = new THREE.Mesh(macFaceGeo, macFaceMat); face.position.set(0, 1.35, 0.42);
    const top = new THREE.Mesh(macTopGeo, new THREE.MeshBasicMaterial({ color: 0xffd23f })); top.position.y = 2.08;
    const stick = new THREE.Mesh(macStickGeo, macStickMat); stick.position.set(0.68, 1.35, 0);
    const knob = new THREE.Mesh(macKnobGeo, new THREE.MeshBasicMaterial({ color: 0xff3b3b })); knob.position.set(0.68, 1.75, 0);
    const reels = [-0.3, 0, 0.3].map(x => { const r = new THREE.Sprite(new THREE.SpriteMaterial({ map: iconTexture(REEL[0], 0xffffff) })); r.scale.set(0.28, 0.28, 1); r.position.set(x, 1.35, 0.47); return r; });
    const name = new THREE.Sprite(new THREE.SpriteMaterial({ map: labelTexture(M.icon + ' ' + M.name.toUpperCase(), M.color), transparent: true })); name.scale.set(3.4, 0.64, 1); name.position.y = 2.75;
    const price = new THREE.Sprite(new THREE.SpriteMaterial({ map: labelTexture('🪙 ?', 0xffd23f), transparent: true })); price.scale.set(2.2, 0.42, 1); price.position.y = 3.3;
    const beam = new THREE.Mesh(beamGeo, glow());
    const shout = new THREE.Sprite(new THREE.SpriteMaterial({ map: labelTexture('JACKPOT!', 0x5be04a), transparent: true, depthTest: false })); shout.scale.set(4.6, 0.9, 1); shout.position.y = 4.1; shout.visible = false; shout.renderOrder = 5;
    g.add(body, rim, face, top, stick, knob, ...reels, name, price, beam, shout);
    g.rotation.y = Math.random() * Math.PI * 2;
    pad.material.color.setHex(M.color); pad.material.opacity = 0.95; pad.scale.setScalar(1.4);
    mac = { body, top, knob, reels, name, price, beam, shout, spinT: -1, spinEnd: 0, res: null, priceTxt: '', shoutUntil: 0 };
  }
  const obj = {
    g, item, pad, p,
    // gamble machines: the price shown is the one for this player
    setPrice(txt) { if (!mac || txt === mac.priceTxt) return; mac.priceTxt = txt; mac.price.material.map = labelTexture(txt, 0xffd23f); mac.price.material.needsUpdate = true; },
    // somebody played it: spin the reels, then stop on the result
    spin(r, t) { if (!mac) return; mac.spinT = t; mac.spinEnd = t + 0.9; mac.res = r; },
    setType(t) {
      p.t = t;
      item.clear();
      if (ltr) { ltr.sp.material.map = letterTexture('BONK'[t] || 'B'); ltr.sp.material.needsUpdate = true; return; }
      if (bonus || mac) return; // a bonus or machine keeps the look it was built with
      if (p.k === 'g') {
        const gun = buildGun(t); gun.scale.setScalar(2.3); gun.position.z = 0.2; item.add(gun);
        pad.material.color.setHex(WEAPONS[t].color); beacon.material.color.setHex(WEAPONS[t].color);
      } else {
        const B = p.k === 's' ? STATS[t] : BOOSTS[t]; // 's' = a permanent bonus (rogue-like)
        const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: iconTexture(B.icon, B.color) }));
        sp.scale.set(p.k === 's' ? 0.8 : 1.1, p.k === 's' ? 0.8 : 1.1, 1); item.add(sp);
        pad.material.color.setHex(B.color);
      }
    },
    setOn(on) { p.on = on; g.visible = on; },
    // far away: only the light beam (what you see across the map anyway) is drawn, and nothing is animated
    setFar(far) {
      if (far === this.far) return;
      this.far = far;
      const keep = new Set([beacon, ltr && ltr.beam, ltr && ltr.sp, bonus && bonus.beam, mac && mac.beam]);
      for (const ch of g.children) if (!keep.has(ch)) ch.visible = !far && (!mac || ch !== mac.shout || mac.shoutUntil > 0);
    },
    update(t) {
      if (this.far && !ltr) return;
      if (mac) {
        const spinning = t < mac.spinEnd;
        if (spinning) { // reels flick through faces, the lever is down
          if (Math.floor(t * 18) !== mac.lastFlick) { mac.lastFlick = Math.floor(t * 18); for (const r of mac.reels) r.material.map = iconTexture(REEL[Math.floor(Math.random() * REEL.length)], 0xffffff); }
          mac.knob.position.y = 1.15; mac.top.material.color.setHex(Math.floor(t * 10) % 2 ? 0xffffff : 0xffd23f);
        } else if (mac.res) { // stop on the result: three diamonds, three skulls, or a mixed bag
          const r = mac.res; mac.res = null; mac.knob.position.y = 1.75;
          const face = r === 'win' ? [2, 2, 2] : r === 'lose' ? [4, 4, 4] : [0, 1, 3];
          mac.reels.forEach((s, i) => { s.material.map = iconTexture(REEL[face[i]], 0xffffff); });
          mac.flash = t + 1.2; mac.flashC = r === 'win' ? 0x5be04a : r === 'lose' ? 0xff3b3b : 0xffd23f;
          // a big word over the machine everyone can read: JACKPOT! / BUST! / nothing...
          const txt = r === 'win' ? 'JACKPOT!' : r === 'lose' ? 'BUST!' : r === 'safe' ? 'PHEW!' : 'NOTHING...';
          mac.shout.material.map = labelTexture(txt, r === 'win' ? 0x5be04a : r === 'lose' ? 0xff3b3b : 0xffd23f); mac.shout.material.needsUpdate = true;
          mac.shout.visible = true; mac.shoutUntil = t + 2.6;
        }
        if (mac.shout.visible) { const k = mac.shoutUntil - t; mac.shout.visible = k > 0; mac.shout.position.y = 4.1 + (2.6 - k) * 0.35; mac.shout.material.opacity = Math.min(1, k); }
        // while it spins the light beam shoots up tall and flashes through the rainbow (seen across the map)
        const hot = spinning || t < (mac.flash || 0);
        mac.beam.scale.set(hot ? 2.2 : 1, hot ? 4 : 1, hot ? 2.2 : 1);
        if (hot) mac.beam.material.color.setHex(spinning ? RAINBOW[Math.floor(t * 12) % RAINBOW.length] : mac.flashC);
        if (!spinning) mac.top.material.color.setHex(t < (mac.flash || 0) && Math.floor(t * 8) % 2 ? mac.flashC : 0xffd23f);
        mac.name.position.y = 2.75 + Math.sin(t * 2 + p.x) * 0.08; mac.price.position.y = 3.3 + Math.sin(t * 2 + p.x) * 0.08;
        mac.beam.material.opacity = hot ? 0.75 : 0.3 + Math.sin(t * 3 + p.z) * 0.12;
        if (!hot && mac.beamC !== undefined) mac.beam.material.color.setHex(mac.beamC);
        if (mac.beamC === undefined) mac.beamC = mac.beam.material.color.getHex();
        return;
      }
      if (ltr) {
        const c = RAINBOW[Math.floor(t * 2) % RAINBOW.length];
        ltr.sp.position.y = 1.5 + Math.sin(t * 2.5) * 0.2; ltr.sp.material.rotation = Math.sin(t * 2) * 0.15;
        ltr.beam.material.color.setHex(c); ltr.beam.material.opacity = 0.45 + Math.sin(t * 5) * 0.15;
        ltr.rings.forEach((r, i) => { const k = (t * 0.8 + i / 3) % 1; r.scale.setScalar(0.5 + k * 2.4); r.position.y = 0.05; r.material.color.setHex(c); r.material.opacity = 0.8 * (1 - k); });
        return;
      }
      if (bonus) {
        const bob = Math.sin(t * 3 + p.x) * 0.12;
        bonus.gem.rotation.y = t * 2.5; bonus.gem.position.y = 0.85 + bob; bonus.gem.scale.setScalar(1 + Math.sin(t * 6 + p.z) * 0.08);
        bonus.icon.position.y = 1.95 + bob; bonus.label.position.y = 2.75 + bob;
        bonus.beam.material.opacity = 0.35 + Math.sin(t * 4 + p.x) * 0.15;
        bonus.rings.forEach((r, i) => { const k = (t * 0.7 + i * 0.5) % 1; r.scale.setScalar(0.4 + k * 1.5); r.position.y = 0.05; r.material.opacity = 0.7 * (1 - k); });
        return;
      }
      item.rotation.y = t * 2; item.position.y = 0.75 + Math.sin(t * 3 + p.x) * 0.12;
    },
    dispose() {
      pad.material.dispose(); if (beacon) beacon.material.dispose();
      if (ltr) { ltr.sp.material.dispose(); ltr.beam.material.dispose(); for (const r of ltr.rings) r.material.dispose(); }
      if (mac) { for (const m of [mac.body.material, mac.top.material, mac.knob.material, mac.name.material, mac.price.material, mac.beam.material, ...mac.reels.map(r => r.material)]) m.dispose(); }
      if (bonus) { bonus.gem.material.dispose(); bonus.icon.material.dispose(); bonus.label.material.dispose(); bonus.beam.material.dispose(); for (const r of bonus.rings) r.material.dispose(); }
    },
  };
  obj.setType(p.t); obj.setOn(p.on);
  return obj;
}

export function nameSprite(name, bot) {
  const c = document.createElement('canvas'); c.width = 320; c.height = 72;
  const g = c.getContext('2d');
  g.font = '900 40px "Trebuchet MS", system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 9; g.strokeStyle = '#2b1b4b'; g.lineJoin = 'round';
  const text = (bot ? '🤖 ' : '') + name;
  g.strokeText(text, 160, 38); g.fillStyle = bot ? '#c5f6fa' : '#fff3a8'; g.fillText(text, 160, 38);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: true, transparent: true }));
  sp.scale.set(1.7, 0.38, 1);
  return sp;
}
