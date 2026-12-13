// Drawing the horde. Every gremlin of one kind is the same shape, so the whole crowd is drawn in one go
// (one body pass + one outline pass per kind) no matter how many there are.
import * as THREE from 'three';
import { gremlinGeo, OUTLINE, BODY } from './character.js';
import { HORDE } from '/shared/constants.js';

const MAX = 64;
const M = new THREE.Matrix4(), P = new THREE.Vector3(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), E = new THREE.Euler(0, 0, 0, 'YXZ');

export class HordeView {
  constructor(scene) {
    this.sets = HORDE.map(T => {
      const geo = gremlinGeo(T);
      const body = new THREE.InstancedMesh(geo.body, BODY, MAX), outl = new THREE.InstancedMesh(geo.outline, OUTLINE, MAX);
      body.castShadow = true; body.frustumCulled = outl.frustumCulled = false; body.count = outl.count = 0;
      scene.add(body, outl);
      return { T, body, outl };
    });
  }
  // list: gremlins { type, x, y, z, yaw, phase, flash, pop }. t = seconds.
  draw(list, t) {
    const n = this.sets.map(() => 0);
    for (const o of list) {
      const set = this.sets[o.type]; if (!set || n[o.type] >= MAX) continue;
      const hop = Math.abs(Math.sin(o.phase)), sq = 1 + (hop - 0.5) * 0.16, s = set.T.scale * o.pop * (1 + o.flash * 0.12);
      P.set(o.x, o.y + hop * 0.16 * set.T.scale, o.z);
      E.set(0, o.yaw, Math.sin(o.phase) * 0.14); Q.setFromEuler(E);
      S.set(s / Math.sqrt(sq), s * sq, s / Math.sqrt(sq));
      M.compose(P, Q, S);
      const i = n[o.type]++;
      set.body.setMatrixAt(i, M); set.outl.setMatrixAt(i, M);
    }
    this.sets.forEach((set, k) => {
      set.body.count = set.outl.count = n[k];
      set.body.instanceMatrix.needsUpdate = set.outl.instanceMatrix.needsUpdate = true;
    });
  }
  clear() { for (const set of this.sets) set.body.count = set.outl.count = 0; }
}
