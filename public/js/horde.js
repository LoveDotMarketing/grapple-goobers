// Drawing the horde. Every gremlin of one kind is the same shape, so the whole crowd is drawn in one go
// (one body pass + one outline pass per kind) no matter how many there are.
import * as THREE from 'three';
import { gremlinGeo, OUTLINE, BODY } from './character.js';
import { HORDE } from '/shared/constants.js';

const MAX = 64;
const TINT = new THREE.Color();
const PLAIN = new THREE.Color(1, 1, 1), LIT = new THREE.Color(1.6, 1.6, 1.6), HOT = new THREE.Color(2.2, 1.6, 0.9); // tints: normal, just hit, fuse blink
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
  // list: gremlins { type, x, y, z, yaw, phase, flash, pop, st }. t = seconds. st 1 = fuse lit, 2 = leaping.
  draw(list, t) {
    const n = this.sets.map(() => 0), C = this.cam, F2 = this.far ? this.far * this.far : 0; // (cam, far: set by the graphics level; past the fog nothing is drawn)
    for (const o of list) {
      const set = this.sets[o.type]; if (!set || n[o.type] >= MAX) continue;
      if (F2 && C && (o.x - C.x) ** 2 + (o.z - C.z) ** 2 > F2) continue;
      const T = set.T, fuse = o.st === 1, air = o.st === 2;
      // walkers waddle and hop, bats bob and flap-wobble, leapers stretch, a lit boomer swells and blinks
      const hop = T.fly ? 0.5 + Math.sin(t * 9 + o.phase) * 0.5 : air ? 1 : Math.abs(Math.sin(o.phase));
      const sq = fuse ? 1 : 1 + (hop - 0.5) * (air ? 0.4 : 0.16);
      const s = T.scale * (o.size || 1) * o.pop * (1 + o.flash * 0.12) * (fuse ? 1.15 + Math.sin(t * 40) * 0.1 : 1);
      P.set(o.x, o.y + (air ? 0 : hop * 0.16 * T.scale * (o.size || 1)), o.z);
      E.set(air ? -0.5 : 0, o.yaw, T.fly ? Math.sin(t * 9 + o.phase) * 0.3 : Math.sin(o.phase) * 0.14); Q.setFromEuler(E);
      S.set(s / Math.sqrt(sq), s * sq, s / Math.sqrt(sq));
      M.compose(P, Q, S);
      const i = n[o.type]++;
      set.body.setMatrixAt(i, M); set.outl.setMatrixAt(i, M);
      // elites are washed in the colour of what they carry (a second colour pulses in when they carry two things)
      set.body.setColorAt(i, fuse && Math.sin(t * 40) > 0 ? HOT : o.flash > 0.5 ? LIT : o.tint ? TINT.setHex(o.tint2 && Math.sin(t * 5 + o.phase) > 0 ? o.tint2 : o.tint).lerp(PLAIN, 0.12).multiplyScalar(1.8) : PLAIN);
    }
    this.sets.forEach((set, k) => {
      set.body.count = set.outl.count = n[k];
      set.body.instanceMatrix.needsUpdate = set.outl.instanceMatrix.needsUpdate = true;
      if (set.body.instanceColor) set.body.instanceColor.needsUpdate = true;
    });
  }
  clear() { for (const set of this.sets) set.body.count = set.outl.count = 0; }
}
