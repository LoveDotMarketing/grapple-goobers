// Monster models: giant silly beasts built from simple shapes, like the Goobers.
// They face -Z with their feet at y = 0 and are modelled at full giant size (minis are scaled down).
import * as THREE from 'three';
import { mat, outline, bake } from './character.js';
import { MONSTERS, MINI_SCALE } from '/shared/constants.js';

const BOX = new THREE.BoxGeometry(1, 1, 1), SPH = new THREE.SphereGeometry(1, 18, 14), CYL = new THREE.CylinderGeometry(1, 1, 1, 16), CONE = new THREE.ConeGeometry(1, 1, 14);
const EYE_MAT = new THREE.MeshBasicMaterial({ color: 0xff2b2b });
const V = new THREE.Vector3();

// add a shape: s = [sx, sy, sz] size, p = [x, y, z] middle, r = [rx, ry, rz] tilt
function part(parent, geo, color, s, p, r) {
  const m = new THREE.Mesh(geo, typeof color === 'number' ? mat(color) : color);
  m.scale.set(s[0], s[1], s[2]); m.position.set(p[0], p[1], p[2]);
  if (r) m.rotation.set(r[0], r[1], r[2]);
  m.castShadow = true;
  if (typeof color === 'number') outline(m, 0.11); // not the glowing eyes
  parent.add(m);
  return m;
}
// a straight limb between two points
function limb(parent, a, b, thick, color) {
  const m = new THREE.Mesh(BOX, mat(color));
  const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  m.position.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
  m.lookAt(V.set(b[0], b[1], b[2]).add(parent.getWorldPosition(new THREE.Vector3())));
  m.scale.set(thick, thick, len);
  m.castShadow = true;
  outline(m, 0.11);
  parent.add(m);
  return m;
}
// a body part that swings while walking: pivot group at p
function swinger(g, p, ud, axis, amp, phase) {
  const s = new THREE.Group(); s.position.set(p[0], p[1], p[2]); g.add(s); s.userData.anim = true;
  ud.swing.push({ o: s, axis, amp, phase });
  return s;
}
function eyes(g, ud, e, size) {
  for (const s of [-1, 1]) ud.eyes.push(part(g, SPH, EYE_MAT, [size, size, size], [s * e[0], e[1], e[2]]));
}

const BUILD = {
  snake(g, ud, e) {
    const G1 = 0x37b24d, G2 = 0x2b8a3e, BELLY = 0xffe066;
    part(g, CYL, G2, [2.6, 1.2, 2.6], [0, 0.6, 0.3]);
    part(g, CYL, G1, [2.1, 1.1, 2.1], [0.2, 1.7, 0.3]);
    part(g, CYL, G2, [1.6, 1.0, 1.6], [0, 2.7, 0.2]);
    part(g, CONE, G1, [0.7, 2.6, 0.7], [2.6, 0.6, 1.6], [0, 0, -1.3]); // tail tip
    const up = swinger(g, [0, 3, 0], ud, 'z', 0.07, 0);
    part(up, CYL, G1, [1.05, 5.2, 1.05], [0, 2.4, -0.2], [0.08, 0, 0]);
    part(up, BOX, BELLY, [1.2, 5, 0.3], [0, 2.4, -1.15], [0.08, 0, 0]);
    part(up, BOX, G2, [4.6, 2.8, 0.5], [0, 4.6, 0.1]); // hood
    part(up, BOX, BELLY, [2.2, 1.6, 0.2], [0, 4.5, -0.2]);
    part(up, BOX, G1, [2.3, 1.6, 2.8], [0, 6.1, -0.8]); // head
    part(up, BOX, G2, [2.0, 0.5, 2.4], [0, 5.35, -1.0]); // jaw
    part(up, BOX, 0xff4d6d, [0.25, 0.1, 1.6], [0, 5.5, -2.9]); // tongue
    for (const s of [-1, 1]) part(up, CONE, 0xffffff, [0.14, 0.6, 0.14], [s * 0.6, 5.2, -2.0], [Math.PI, 0, 0]); // fangs
    eyes(up, ud, [e[0], e[1] - 3, e[2]], 0.32);
  },
  gorilla(g, ud, e) {
    const FUR = 0x3d3d46, DARK = 0x2a2a31, SKIN = 0x8d8d99;
    for (const s of [-1, 1]) {
      const leg = swinger(g, [s * 1.3, 3.2, 0], ud, 'x', 0.35, s > 0 ? 0 : Math.PI);
      part(leg, BOX, FUR, [1.7, 3.2, 1.9], [0, -1.6, 0]);
      part(leg, BOX, DARK, [1.9, 0.6, 2.4], [0, -2.9, -0.3]);
      const arm = swinger(g, [s * 3.2, 7.2, 0], ud, 'x', 0.3, s > 0 ? Math.PI : 0);
      part(arm, BOX, FUR, [1.5, 5.4, 1.6], [0, -2.5, 0]);
      part(arm, BOX, DARK, [1.8, 1.3, 1.9], [0, -5.6, 0]); // fist
    }
    part(g, BOX, FUR, [5.2, 4.4, 3], [0, 5.3, 0]);
    part(g, BOX, SKIN, [3.4, 2.4, 0.4], [0, 5.9, -1.45]); // chest
    part(g, BOX, FUR, [2.7, 2.3, 2.5], [0, 8.4, -0.2]); // head
    part(g, BOX, DARK, [2.9, 0.5, 0.7], [0, 9.0, -1.3]); // brow
    part(g, BOX, SKIN, [1.7, 1.1, 0.8], [0, 7.8, -1.5]); // muzzle
    part(g, BOX, DARK, [1.1, 0.16, 0.2], [0, 7.6, -1.92]);
    eyes(g, ud, e, 0.26);
  },
  spider(g, ud, e) {
    const BODY = 0x2b2140, LEG = 0x40305f;
    part(g, SPH, BODY, [2.5, 2.2, 3], [0, 3.6, 1.9]);
    part(g, BOX, 0xff4d6d, [0.9, 0.3, 1.6], [0, 5.72, 1.9]); // red mark
    part(g, SPH, LEG, [1.6, 1.4, 1.7], [0, 3.2, -1.5]);
    for (const s of [-1, 1]) {
      part(g, CONE, 0xffffff, [0.2, 0.9, 0.2], [s * 0.5, 2.4, -2.8], [Math.PI, 0, 0]); // fangs
      for (let k = 0; k < 4; k++) {
        const a = (-0.95 + k * 0.62), leg = swinger(g, [s * 1.1, 3.3, -1.2 + k * 0.5], ud, 'y', 0.16, k * 1.6 + (s > 0 ? 0 : Math.PI));
        const ox = s * Math.cos(a), oz = Math.sin(a);
        limb(leg, [0, 0, 0], [ox * 2.4, 1.5, oz * 2.4], 0.38, LEG);
        limb(leg, [ox * 2.4, 1.5, oz * 2.4], [ox * 3.4, -3.3, oz * 3.4], 0.3, BODY);
      }
      part(g, SPH, EYE_MAT, [0.16, 0.16, 0.16], [s * 0.95, 3.75, -2.55]); // little extra eyes
    }
    eyes(g, ud, e, 0.24);
  },
  duck(g, ud, e) {
    const Y = 0xffd43b, Y2 = 0xfcc419, O = 0xff922b;
    for (const s of [-1, 1]) {
      const leg = swinger(g, [s * 1.1, 1.5, 0.2], ud, 'x', 0.4, s > 0 ? 0 : Math.PI);
      part(leg, CYL, O, [0.32, 1.5, 0.32], [0, -0.75, 0]);
      part(leg, BOX, O, [1.5, 0.25, 2], [0, -1.4, -0.5]);
      const wing = swinger(g, [s * 2.7, 4.2, 0.3], ud, 'z', 0.12, s > 0 ? 0 : Math.PI);
      part(wing, SPH, Y2, [0.5, 1.5, 2.2], [0, 0, 0], [0, 0, s * 0.2]);
      part(g, BOX, 0x2b1b4b, [0.9, 0.2, 0.25], [s * 0.75, 8.5, -3.05], [0, 0, s * 0.45]); // angry brow
    }
    part(g, SPH, Y, [3, 2.5, 3.6], [0, 3.9, 0.3]);
    part(g, CONE, Y2, [1.1, 2.2, 1.1], [0, 5.3, 3.4], [-0.9, 0, 0]); // tail
    part(g, CYL, Y, [1.1, 2.6, 1.1], [0, 6.2, -1.5], [0.2, 0, 0]);
    part(g, SPH, Y, [1.75, 1.7, 1.75], [0, 7.6, -1.5]);
    part(g, BOX, O, [1.7, 0.4, 1.7], [0, 7.3, -3.2]);
    part(g, BOX, 0xf76707, [1.5, 0.3, 1.5], [0, 6.95, -3.05]);
    eyes(g, ud, e, 0.28);
  },
};

// Builds a monster. Returns a Group whose userData holds what the game needs to animate it.
export function buildMonster(kind, mini) {
  const M = MONSTERS[kind] || MONSTERS[0], g = new THREE.Group(), body = new THREE.Group();
  const ud = g.userData = { body, swing: [], eyes: [], eye: M.eye, scale: mini ? MINI_SCALE : 1, M };
  g.add(body);
  BUILD[M.key](body, ud, M.eye);
  body.userData.anim = true;
  bake(g, 'mon' + M.key); // fuse the body and each swinging limb into one shape each
  g.scale.setScalar(ud.scale);
  return g;
}

// walk = how much it is moving (0..1), laser = 0 idle / 1 warming up / 2 firing
export function animateMonster(ud, walk, phase, t, laser) {
  for (const s of ud.swing) s.o.rotation[s.axis] = Math.sin(phase + s.phase) * s.amp * (0.25 + walk * 0.75);
  ud.body.position.y = Math.abs(Math.sin(phase)) * 0.25 * walk + Math.sin(t * 1.7) * 0.06;
  ud.body.rotation.z = Math.sin(phase) * 0.03 * walk;
  const sq = Math.pow(1 - Math.abs(Math.sin(phase)), 2) * 0.07 * walk; // squash a little on every footfall
  ud.body.scale.set(1 + sq * 0.5, 1 - sq, 1 + sq * 0.5);
  const k = laser === 2 ? 1.7 + Math.sin(t * 40) * 0.2 : laser === 1 ? 1 + ((t * 5) % 1) * 0.8 : 1;
  for (const e of ud.eyes) { const b = e.userData.b || (e.userData.b = e.scale.x); e.scale.setScalar(b * k); }
}

// A laser beam: a long thin glowing box from an eye to whoever is being zapped.
const BEAM_GEO = new THREE.BoxGeometry(1, 1, 1).translate(0, 0, 0.5);
export function makeBeam() {
  const m = new THREE.Mesh(BEAM_GEO, new THREE.MeshBasicMaterial({ color: 0xff2b2b, transparent: true, opacity: 0.8, fog: false, depthWrite: false, blending: THREE.AdditiveBlending }));
  m.frustumCulled = false; m.visible = false;
  return m;
}
export function setBeam(m, ax, ay, az, bx, by, bz, width, opacity) {
  m.position.set(ax, ay, az);
  m.lookAt(bx, by, bz);
  m.scale.set(width, width, Math.hypot(bx - ax, by - ay, bz - az));
  m.material.opacity = opacity;
  m.visible = true;
}
