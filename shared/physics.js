// Shared movement + collision code. The browser uses it for your own player and the
// server uses the exact same code for bots, rockets and grenades.

export const PR = 0.4, PH = 1.8, EYE = 1.62, STEP = 0.55;
export const RUN = 8.5, JUMP = 9, GRAV = 26, AIR = 22, ZIP = 30, GRAPPLE_RANGE = 70;
// crouch + slide: DUCK_H = height while ducked, a slide starts above SLIDE_MIN m/s and ends below SLIDE_END
export const DUCK_H = 1.1, DUCK_EYE = 0.62, DUCK_SPEED = 0.5, SLIDE_MIN = 10.5, SLIDE_END = 5, SLIDE_FRIC = 6, SLIDE_STEER = 7;
// wall jump: push away from the wall, speed upwards, seconds before the next one, how close the wall must be
export const WALL_PUSH = 8, WALL_UP = 9.5, WALL_CD = 0.45, WALL_REACH = 0.32;
export const ICE_GRIP = 1.4; // how quickly you can change speed on ice (on ground it is 12)
export const SMASH_FALL = 20; // falling at least this fast (or 1.3 x your smash speed, if more) crashes through a roof or floor
export const MAX_SPEED = 120; // nobody ever moves faster than this (m/s)
// the grapple rope. Swinging: gravity (share of normal), reel-in speed (m/s), pull towards the hook (m/s per s), WASD pump
// (m/s per s) up to what speed, the fastest it draws you in to its length, how quickly a swing settles near the hook.
// Zipping: how much lighter gravity gets, how fast you reach zip speed (per s), how fast sideways speed bleeds off (per s),
// and the look angle (cosine to the hook) where zipping starts (lookOff) and is full (lookOn).
export const ROPE = { grav: 0.6, reel: 8, pull: 8, pump: 8, pumpMax: 20, snap: 10, near: 4, settle: 2.5,
  zipGrav: 0.6, zipRate: 5, zipSide: 1.5, lookOff: 0.45, lookOn: 0.85 };
const EPS = 0.001;

// Box flags (map.boxes[i].f): 1 = decoration (no collision), 2 = glows (unlit), 4 = gone (blown up),
// 8 = can never be broken (a platform a collectible stands on), 16 = ground (dirt and rock: tougher to dig),
// 32 = rubble (left by a collapse), 64 = anchored (floats on purpose: sky pads and the like never fall down),
// 128 = ice (made by frost patching up something that was blown apart; slippery, melts), 256 = wood (burns)
export const F_DECO = 1, F_GLOW = 2, F_GONE = 4, F_SAFE = 8, F_GROUND = 16, F_RUBBLE = 32, F_ANCHOR = 64, F_ICE = 128, F_WOOD = 256;

export class World {
  constructor(map) {
    this.map = map;
    this.half = map.half;
    this.bed = map.bed || 0; // the lowest floor there is: bedrock (0 = the old flat ground of older saved maps)
    this.hills = map.hills || [];
    this.maxHill = this.hills.reduce((m, h) => Math.max(m, h.h), 0);
    const cs = this.cs = 6;
    this.off = map.half + cs;
    const gw = this.gw = Math.ceil((map.half * 2) / cs) + 3;
    this.cells = Array.from({ length: gw * gw }, () => []);
    // slot[i] = where box i of map.boxes sits in the list of solid boxes (-1 = decoration you can walk through, or gone)
    // idx[s] = the other way round. Boxes can be added while playing (bits left over when something gets blown apart).
    this.slot = []; this.idx = []; this.n = 0;
    this.bx = new Float64Array(Math.max(64, map.boxes.length * 2) * 6);
    this.stamp = new Uint32Array(this.bx.length / 6); this.stampN = 0;
    for (let i = 0; i < map.boxes.length; i++) this.addBox(i);
  }
  // Put box i of map.boxes into the world (if it is solid and still there).
  addBox(i) {
    const b = this.map.boxes[i];
    this.slot[i] = -1;
    if (!b || (b.f & (F_DECO | F_GONE))) return -1;
    if (!Number.isFinite(b.x0 + b.y0 + b.z0 + b.x1 + b.y1 + b.z1)) { b.f |= F_GONE; if (World.onBad) World.onBad(['bad box', i, b.x0, b.y0, b.z0, b.x1, b.y1, b.z1]); return -1; } // never a box with broken corners
    if ((this.n + 1) * 6 > this.bx.length) { // room for more
      const nb = new Float64Array(this.bx.length * 2); nb.set(this.bx); this.bx = nb;
      const ns = new Uint32Array(nb.length / 6); ns.set(this.stamp); this.stamp = ns;
    }
    const s = this.n++, o = s * 6, bx = this.bx;
    bx[o] = b.x0; bx[o + 1] = b.y0; bx[o + 2] = b.z0; bx[o + 3] = b.x1; bx[o + 4] = b.y1; bx[o + 5] = b.z1;
    this.slot[i] = s; this.idx[s] = i;
    const ix0 = this.ci(b.x0), ix1 = this.ci(b.x1), iz0 = this.ci(b.z0), iz1 = this.ci(b.z1), gw = this.gw;
    for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) this.cells[ix + iz * gw].push(s);
    return s;
  }
  // Blow box i of map.boxes out of the world: nothing bumps into it or hits it any more, and it is marked gone.
  // Returns false if it was not solid or is already gone.
  removeBox(i) {
    const b = this.map.boxes[i];
    if (b) b.f |= F_GONE;
    const s = i >= 0 && i < this.slot.length ? this.slot[i] : -1;
    if (s < 0) return false;
    const o = s * 6;
    if (this.bx[o + 4] < -9000) return false;
    this.bx[o + 1] = this.bx[o + 4] = -9999; // squashed flat, far underground
    return true;
  }
  ci(v) { const i = Math.floor((v + this.off) / this.cs); return i < 0 ? 0 : i >= this.gw ? this.gw - 1 : i; }

  // the lowest floor at (x, z): a hill's surface, or else bedrock
  groundH(x, z) { const h = this.hillH(x, z); return h > 0 ? h : this.bed; }
  // how high the hills are at (x, z) (0 where there is no hill)
  hillH(x, z) {
    let h = 0;
    const hs = this.hills;
    for (let i = 0; i < hs.length; i++) {
      const hl = hs[i], dx = x - hl.x, dz = z - hl.z, d2 = (dx * dx + dz * dz) / (hl.r * hl.r);
      if (d2 < 1) { const k = 1 - d2, v = hl.h * k * k; if (v > h) h = v; }
    }
    return h;
  }

  // index (slot) of a solid box overlapping a player (h metres tall) standing with feet at (x,y,z), or -1
  hit(x, y, z, h = PH, skip = null) { return this.hitBox(x - PR, y, z - PR, x + PR, y + h, z + PR, skip); }
  // index (slot) of a solid box overlapping the box (x0..x1, y0..y1, z0..z1), or -1. skip = slots to ignore (being smashed through)
  hitBox(x0, y0, z0, x1, y1, z1, skip = null) {
    const b = this.bx, gw = this.gw;
    const ix0 = this.ci(x0), ix1 = this.ci(x1), iz0 = this.ci(z0), iz1 = this.ci(z1);
    for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) {
      const cell = this.cells[ix + iz * gw];
      for (let k = 0; k < cell.length; k++) {
        const o = cell[k] * 6;
        if (x1 > b[o] && x0 < b[o + 3] && y1 > b[o + 1] && y0 < b[o + 4] && z1 > b[o + 2] && z0 < b[o + 5] && !(skip && skip.has(cell[k]))) return cell[k];
      }
    }
    return -1;
  }
  // every solid box (slot) touching the box (x0..x1, ...), into out
  boxesIn(x0, y0, z0, x1, y1, z1, out = []) {
    const b = this.bx, gw = this.gw, st = this.stamp, sn = ++this.stampN;
    const ix0 = this.ci(x0), ix1 = this.ci(x1), iz0 = this.ci(z0), iz1 = this.ci(z1);
    for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) {
      const cell = this.cells[ix + iz * gw];
      for (let k = 0; k < cell.length; k++) {
        const s = cell[k]; if (st[s] === sn) continue; st[s] = sn;
        const o = s * 6;
        if (x1 >= b[o] && x0 <= b[o + 3] && y1 >= b[o + 1] && y0 <= b[o + 4] && z1 >= b[o + 2] && z0 <= b[o + 5]) out.push(s);
      }
    }
    return out;
  }

  // Ray against all solid boxes, the bedrock and the hills. Walks the grid of 6 m columns the ray passes through,
  // so only nearby boxes are tested. Returns null or { t, x, y, z, nx, ny, nz, s } (s = slot of the box hit, -1 = ground).
  raycast(ox, oy, oz, dx, dy, dz, maxT) {
    // a ray with a broken number (NaN, Infinity) hits nothing. (A NaN length used to send the hill check below into an
    // endless loop, which froze the whole server.)
    if (!Number.isFinite(ox + oy + oz + dx + dy + dz) || !(maxT >= 0)) { if (World.onBad) World.onBad([ox, oy, oz, dx, dy, dz, maxT]); return null; }
    if (maxT > 2000) maxT = 2000;
    const b = this.bx, cs = this.cs, gw = this.gw, off = this.off, st = this.stamp, sn = ++this.stampN, cells = this.cells;
    const ix = 1 / (Math.abs(dx) < 1e-9 ? 1e-9 : dx), iy = 1 / (Math.abs(dy) < 1e-9 ? 1e-9 : dy), iz = 1 / (Math.abs(dz) < 1e-9 ? 1e-9 : dz);
    let best = maxT, axis = -1, hitS = -1;
    // grid walk (Amanatides and Woo) in x and z
    let cx = Math.floor((ox + off) / cs), cz = Math.floor((oz + off) / cs);
    const inside = cx >= 0 && cz >= 0 && cx < gw && cz < gw;
    const stepX = dx > 0 ? 1 : -1, stepZ = dz > 0 ? 1 : -1;
    let tMaxX = Math.abs(dx) < 1e-9 ? Infinity : ((cx + (dx > 0 ? 1 : 0)) * cs - off - ox) * ix;
    let tMaxZ = Math.abs(dz) < 1e-9 ? Infinity : ((cz + (dz > 0 ? 1 : 0)) * cs - off - oz) * iz;
    const tDX = Math.abs(cs * ix), tDZ = Math.abs(cs * iz);
    const test = s => {
      const o = s * 6;
      let t0 = (b[o] - ox) * ix, t1 = (b[o + 3] - ox) * ix, tmp;
      if (t0 > t1) { tmp = t0; t0 = t1; t1 = tmp; }
      if (t0 > best || t1 < 0) return;
      let tmin = t0, tmax = t1, ax = 0;
      t0 = (b[o + 1] - oy) * iy; t1 = (b[o + 4] - oy) * iy;
      if (t0 > t1) { tmp = t0; t0 = t1; t1 = tmp; }
      if (t0 > tmin) { tmin = t0; ax = 1; }
      if (t1 < tmax) tmax = t1;
      if (tmin > tmax) return;
      t0 = (b[o + 2] - oz) * iz; t1 = (b[o + 5] - oz) * iz;
      if (t0 > t1) { tmp = t0; t0 = t1; t1 = tmp; }
      if (t0 > tmin) { tmin = t0; ax = 2; }
      if (t1 < tmax) tmax = t1;
      if (tmin > tmax || tmin < 0 || tmin >= best) return;
      best = tmin; axis = ax; hitS = s;
    };
    if (!inside) { for (let s = 0; s < this.n; s++) test(s); } // starts off the map: test everything
    else {
      for (let guard = 0; guard < 4 * gw; guard++) {
        const cell = cells[cx + cz * gw];
        for (let k = 0; k < cell.length; k++) { const s = cell[k]; if (st[s] !== sn) { st[s] = sn; test(s); } }
        const tExit = Math.min(tMaxX, tMaxZ);
        if (best <= tExit) break;
        if (tMaxX < tMaxZ) { cx += stepX; tMaxX += tDX; } else { cz += stepZ; tMaxZ += tDZ; }
        if (cx < 0 || cz < 0 || cx >= gw || cz >= gw) break;
      }
    }
    let nx = 0, ny = 0, nz = 0, found = axis >= 0;
    if (axis === 0) nx = dx > 0 ? -1 : 1; else if (axis === 1) ny = dy > 0 ? -1 : 1; else if (axis === 2) nz = dz > 0 ? -1 : 1;
    if (dy < 0) {
      const t = (this.bed - oy) / dy;
      if (t >= 0 && t < best) { best = t; nx = 0; ny = 1; nz = 0; found = true; hitS = -1; }
    }
    if (this.hills.length && (oy < this.maxHill || oy + dy * best < this.maxHill)) {
      const step = 0.5;
      let prev = 0;
      for (let t = step, guard = 0; guard < 5000; t += step, guard++) {
        if (t > best) t = best;
        const x = ox + dx * t, y = oy + dy * t, z = oz + dz * t;
        if (y < this.groundH(x, z)) {
          let lo = prev, hi = t;
          for (let k = 0; k < 8; k++) { const m = (lo + hi) / 2; if (oy + dy * m < this.groundH(ox + dx * m, oz + dz * m)) hi = m; else lo = m; }
          best = lo; found = true; hitS = -1;
          const hx = ox + dx * lo, hz = oz + dz * lo, e = 0.2;
          const gx = (this.hillH(hx + e, hz) - this.hillH(hx - e, hz)) / (2 * e), gz = (this.hillH(hx, hz + e) - this.hillH(hx, hz - e)) / (2 * e);
          const l = Math.hypot(gx, 1, gz); nx = -gx / l; ny = 1 / l; nz = -gz / l;
          break;
        }
        if (t >= best) break;
        prev = t;
      }
    }
    if (!found) return null;
    return { t: best, x: ox + dx * best, y: oy + dy * best, z: oz + dz * best, nx, ny, nz, s: hitS };
  }
  // the height of the floor under (x, y, z): the top of whatever is below, else the ground
  floorAt(x, y, z) { const h = this.raycast(x, y + 0.4, z, 0, -1, 0, 200); return h ? h.y : this.groundH(x, z); }
}

// Ray vs one box. Returns distance, 0 if the ray starts inside, or -1 for a miss.
export function rayBox(ox, oy, oz, dx, dy, dz, x0, y0, z0, x1, y1, z1) {
  const ix = 1 / (Math.abs(dx) < 1e-9 ? 1e-9 : dx), iy = 1 / (Math.abs(dy) < 1e-9 ? 1e-9 : dy), iz = 1 / (Math.abs(dz) < 1e-9 ? 1e-9 : dz);
  let t0 = (x0 - ox) * ix, t1 = (x1 - ox) * ix, tmp;
  if (t0 > t1) { tmp = t0; t0 = t1; t1 = tmp; }
  let tmin = t0, tmax = t1;
  t0 = (y0 - oy) * iy; t1 = (y1 - oy) * iy;
  if (t0 > t1) { tmp = t0; t0 = t1; t1 = tmp; }
  if (t0 > tmin) tmin = t0;
  if (t1 < tmax) tmax = t1;
  t0 = (z0 - oz) * iz; t1 = (z1 - oz) * iz;
  if (t0 > t1) { tmp = t0; t0 = t1; t1 = tmp; }
  if (t0 > tmin) tmin = t0;
  if (t1 < tmax) tmax = t1;
  if (tmin > tmax || tmax < 0) return -1;
  return tmin < 0 ? 0 : tmin;
}

function slide(w, p, axis, d, sm) {
  if (d === 0) return;
  const b = w.bx;
  if (axis === 0) p.x += d; else if (axis === 2) p.z += d; else p.y += d;
  const h = p.h || PH;
  for (let it = 0; it < 6; it++) {
    const i = w.hit(p.x, p.y, p.z, h, p.ghost);
    if (i < 0) return;
    const o = i * 6;
    // SMASH: fast enough, and it is not something you would just step up on: go straight through it (the server breaks it)
    if (sm) {
      const sp = Math.hypot(p.vx, p.vy, p.vz), lip = b[o + 4] - p.y;
      const fast = axis === 1 ? (d < 0 ? -p.vy >= Math.max(SMASH_FALL, sm.min * 1.3) : p.vy >= sm.min) : sp >= sm.min && lip > STEP;
      if (fast && sm.can(i)) {
        (p.ghost || (p.ghost = new Set())).add(i); p.ghostT = 0.45;
        sm.hit(i, sp);
        const k = sm.keep; p.vx *= k; p.vy *= k; p.vz *= k;
        continue;
      }
    }
    if (axis === 1) {
      if (d < 0) { p.y = b[o + 4] + EPS; p.onGround = true; } else p.y = b[o + 1] - h - EPS;
      p.vy = 0;
    } else {
      const top = b[o + 4];
      // walk up small ledges (stairs, curbs) instead of stopping
      if (top - p.y <= STEP && p.vy <= 3 && w.hit(p.x, top + EPS, p.z, h) < 0) {
        p.y = top + EPS;
        if (p.vy < 0) p.vy = 0;
        return;
      }
      if (axis === 0) { p.x = d > 0 ? b[o] - PR - EPS : b[o + 3] + PR + EPS; p.vx = 0; }
      else { p.z = d > 0 ? b[o + 2] - PR - EPS : b[o + 5] + PR + EPS; p.vz = 0; }
    }
  }
}

// Which way is "away from the wall" for a player in the air right next to one? Returns [nx, nz] or null.
// Walls are the sides of buildings and props, plus the outer edge of the map.
const WALL_DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
function wallNormal(w, p, inp) {
  const lim = w.half - PR - 0.01 - WALL_REACH, sp = Math.hypot(p.vx, p.vz) || 1;
  let best = null, bs = -9;
  for (const [dx, dz] of WALL_DIRS) {
    const edge = dx ? p.x * dx > lim : p.z * dz > lim;
    if (p.wallK === dx + dz * 2) continue; // not the same wall face twice in a row: no climbing one wall forever
    if (!edge && w.hit(p.x + dx * WALL_REACH, p.y + 0.4, p.z + dz * WALL_REACH, 1) < 0) continue;
    // prefer the wall you are steering or flying into
    const s = (inp.wx * dx + inp.wz * dz) + 0.5 * (p.vx * dx + p.vz * dz) / sp;
    if (s > bs) { bs = s; best = [-dx, -dz]; }
  }
  return best;
}

// p: { x, y, z (feet), vx, vy, vz, onGround, grapple: null | {x,y,z}, grappleT }
//    stepPlayer also keeps: duck (crouched), sliding, h (current height), wallT (seconds until the next wall jump),
//    wallN / wallK (the last wall kicked off)
// inp: { wx, wz (wish direction, length <= 1), jump, speed, jumpMul, grav, hang, crouch, jumpPress (jump was just pressed),
//        airJumps (extra jumps allowed in mid-air), airOk (false = this press may not be an air hop), ice (standing on ice: you slide),
//        zip (grapple pull strength, 1 = normal), smash: null | { min (m/s), keep (share of speed kept), can(slot), hit(slot, speed) } }
export function stepPlayer(w, p, inp, dt) {
  const maxSp = RUN * (inp.speed || 1);
  // crouching makes you shorter; you only stand back up when there is room for your head
  if (inp.crouch) p.duck = true;
  else if (p.duck && w.hit(p.x, p.y, p.z, PH) < 0) p.duck = false;
  if (!p.duck) p.sliding = false;
  p.h = p.duck ? DUCK_H : PH;
  if (p.wallT > 0) p.wallT -= dt;
  if (p.onGround || p.grapple) { p.wallK = 0; p.airLeft = inp.airJumps || 0; } // touching the ground or grappling lets you use any wall again (and refills air hops)
  if (p.grapple) {
    const g = p.grapple, dx = g.x - p.x, dy = g.y - (p.y + 1.1), dz = g.z - p.z, d = Math.hypot(dx, dy, dz);
    p.grappleT += dt;
    if (p.grappleT > 10) p.grapple = null; // (long enough for a good swing)
    else if (d < 1.4) {
      if (inp.hang) { p.vx = p.vy = p.vz = 0; } else p.grapple = null;
    } else {
      // A ROPE THAT CAN ZIP. How much it zips is up to you: looking at the hook (or a bot, or no look given) = ZIP, which
      // drives you along the rope at full grapple speed like a zip line; looking away from it, or holding crouch = SWING,
      // where gravity and the rope's length do the work and WASD pumps it. Anything in between mixes the two, so you can
      // zip in, turn your head to curve round a corner, and let go with all the speed. The rope never gets longer.
      const zip = inp.zip || 1, ux = dx / d, uy = dy / d, uz = dz / d; // towards the hook
      let z = 1;
      if (inp.slack) z = 0;
      else if (inp.look) { const dot = inp.look.x * ux + inp.look.y * uy + inp.look.z * uz; z = Math.max(0, Math.min(1, (dot - ROPE.lookOff) / (ROPE.lookOn - ROPE.lookOff))); }
      p.ropeZ = z;
      if (p.ropeG !== g) { p.ropeG = g; p.ropeL = d; if (p.onGround && dy > 2) { p.vy = Math.max(p.vy, 6); p.onGround = false; } } // just hooked on (from the ground: a hop up into it)
      p.ropeL = Math.max(1.2, Math.min(p.ropeL, d) - ROPE.reel * zip * (1 - z) * dt); // swinging: it slowly reels in
      p.vy -= GRAV * ROPE.grav * (1 - ROPE.zipGrav * z) * (inp.grav || 1) * dt; // lighter still while zipping
      if (p.vx * inp.wx + p.vz * inp.wz < ROPE.pumpMax) { p.vx += inp.wx * ROPE.pump * dt; p.vz += inp.wz * ROPE.pump * dt; } // WASD pumps / steers
      const vr = p.vx * ux + p.vy * uy + p.vz * uz; // speed along the rope (+ = towards the hook)
      if (z > 0) { // zip: speed along the rope heads for full grapple speed, sideways speed bleeds off a little
        const want = Math.min(ZIP * zip, 6 + d * 6), k = Math.min(1, ROPE.zipRate * z * dt), add = (want - vr) * k;
        if (add > 0) { p.vx += ux * add; p.vy += uy * add; p.vz += uz * add; }
        const side = Math.min(1, ROPE.zipSide * z * dt), vr2 = p.vx * ux + p.vy * uy + p.vz * uz;
        p.vx -= (p.vx - ux * vr2) * side; p.vy -= (p.vy - uy * vr2) * side; p.vz -= (p.vz - uz * vr2) * side;
      } else { p.vx += ux * ROPE.pull * zip * dt; p.vy += uy * ROPE.pull * zip * dt; p.vz += uz * ROPE.pull * zip * dt; }
      const toward = p.vx * ux + p.vy * uy + p.vz * uz;
      if (d >= p.ropeL - 0.02 && toward < 0) { p.vx -= ux * toward; p.vy -= uy * toward; p.vz -= uz * toward; } // taut: no moving away, only round
      if (d > p.ropeL) { // reeled in: drawn up to the new length
        const want = Math.min(ROPE.snap * zip, (d - p.ropeL) * 6), now2 = p.vx * ux + p.vy * uy + p.vz * uz;
        if (now2 < want) { p.vx += ux * (want - now2); p.vy += uy * (want - now2); p.vz += uz * (want - now2); }
      }
      if (d < ROPE.near) { const k = Math.max(0, 1 - (ROPE.near - d) * ROPE.settle * (1 - z) * dt); p.vx *= k; p.vy *= k; p.vz *= k; } // swinging close in: calm down
      const sp = Math.hypot(p.vx, p.vy, p.vz), cap = ZIP * zip * 1.3;
      if (sp > cap) { const k = cap / sp; p.vx *= k; p.vy *= k; p.vz *= k; }
    }
  } else p.ropeG = null;
  if (!p.grapple) {
    if (p.onGround) {
      let sp = Math.hypot(p.vx, p.vz);
      if (p.duck && !p.sliding && sp > SLIDE_MIN) p.sliding = true; // fast enough: crouching turns into a slide
      if (p.sliding) {
        // keep the speed, steer a little, lose it slowly, and pick up speed down hills
        p.vx += inp.wx * SLIDE_STEER * dt; p.vz += inp.wz * SLIDE_STEER * dt;
        const s2 = Math.hypot(p.vx, p.vz) || 1; p.vx *= sp / s2; p.vz *= sp / s2;
        if (w.hills.length) {
          const e = 0.3, gx = (w.hillH(p.x + e, p.z) - w.hillH(p.x - e, p.z)) / (2 * e), gz = (w.hillH(p.x, p.z + e) - w.hillH(p.x, p.z - e)) / (2 * e);
          p.vx -= gx * GRAV * 0.6 * dt; p.vz -= gz * GRAV * 0.6 * dt;
        }
        sp = Math.hypot(p.vx, p.vz);
        const k = sp > 0 ? Math.max(0, sp - SLIDE_FRIC * dt) / sp : 0;
        p.vx *= k; p.vz *= k;
        if (sp * k < SLIDE_END) p.sliding = false;
      } else if (inp.ice) { // on ice: hardly any grip, so you keep sliding and turn slowly (speed is kept, not capped)
        const k = Math.min(1, ICE_GRIP * dt), sp0 = Math.hypot(p.vx, p.vz), top = Math.max(maxSp * (p.duck ? DUCK_SPEED : 1), sp0 * Math.pow(0.75, dt));
        p.vx += (inp.wx * top - p.vx) * k; p.vz += (inp.wz * top - p.vz) * k;
      } else {
        const k = Math.min(1, 12 * dt), top = maxSp * (p.duck ? DUCK_SPEED : 1);
        p.vx += (inp.wx * top - p.vx) * k; p.vz += (inp.wz * top - p.vz) * k;
      }
      if (inp.jump) { p.vy = JUMP * (inp.jumpMul || 1); p.onGround = false; }
    } else {
      if (inp.jumpPress && !(p.wallT > 0)) {
        const n = wallNormal(w, p, inp);
        if (n) { // kick off the wall: lose the speed going into it, get pushed away and up
          const into = p.vx * n[0] + p.vz * n[1];
          if (into < 0) { p.vx -= n[0] * into; p.vz -= n[1] * into; }
          p.vx += n[0] * WALL_PUSH; p.vz += n[1] * WALL_PUSH;
          if (inp.wx * n[0] + inp.wz * n[1] >= 0) { p.vx += inp.wx * 2; p.vz += inp.wz * 2; } // steer the kick a little
          p.vy = WALL_UP * (inp.jumpMul || 1);
          p.wallT = WALL_CD; p.wallN = n; p.wallK = -n[0] - n[1] * 2;
        } else if (p.airLeft > 0 && inp.airOk !== false) { p.airLeft--; p.vy = JUMP * (inp.jumpMul || 1); p.airHop = (p.airHop || 0) + 1; } // Air Hop (rogue-like augment)
      }
      const cur = Math.hypot(p.vx, p.vz), lim = Math.max(cur, maxSp);
      let nvx = p.vx + inp.wx * AIR * dt, nvz = p.vz + inp.wz * AIR * dt;
      const sp = Math.hypot(nvx, nvz);
      if (sp > lim) { nvx *= lim / sp; nvz *= lim / sp; }
      if (cur > maxSp) { const dr = 1 - 0.4 * dt; nvx *= dr; nvz *= dr; }
      p.vx = nvx; p.vz = nvz;
    }
    p.vy -= GRAV * (inp.grav || 1) * dt;
    if (p.vy < -55) p.vy = -55;
  }

  const wasGround = p.onGround;
  // never let a broken or absurd speed through (it would mean endless sub-steps)
  if (!Number.isFinite(p.vx + p.vy + p.vz)) { p.vx = p.vy = p.vz = 0; }
  const sp0 = Math.hypot(p.vx, p.vy, p.vz); if (sp0 > MAX_SPEED) { const k = MAX_SPEED / sp0; p.vx *= k; p.vy *= k; p.vz *= k; }
  const dist = Math.hypot(p.vx, p.vy, p.vz) * dt, n = Math.min(200, Math.max(1, Math.ceil(dist / 0.2))), sdt = dt / n;
  p.onGround = false;
  if (p.ghostT > 0) { p.ghostT -= dt; if (p.ghostT <= 0 && p.ghost) p.ghost.clear(); } // bits being smashed through stop being ignored
  const sm = inp.smash || null;
  for (let i = 0; i < n; i++) {
    slide(w, p, 0, p.vx * sdt, sm);
    slide(w, p, 2, p.vz * sdt, sm);
    slide(w, p, 1, p.vy * sdt, sm);
  }

  const gh = w.groundH(p.x, p.z);
  if (p.y <= gh) {
    p.y = gh; if (p.vy < 0) p.vy = 0; p.onGround = true;
  } else if (wasGround && !p.onGround && !p.grapple && p.vy <= 0 && p.y - gh < 0.35 && w.hit(p.x, gh + EPS, p.z) < 0) {
    p.y = gh; p.vy = 0; p.onGround = true; // stay glued to the ground when running downhill
  }

  const lim = w.half - PR - 0.01;
  if (p.x < -lim) { p.x = -lim; p.vx = 0; } else if (p.x > lim) { p.x = lim; p.vx = 0; }
  if (p.z < -lim) { p.z = -lim; p.vz = 0; } else if (p.z > lim) { p.z = lim; p.vz = 0; }
  if (p.y > 90) { p.y = 90; if (p.vy > 0) p.vy = 0; }
}

// pr: { x, y, z, vx, vy, vz, grav, rest }. Returns the surface hit (or null).
// Rockets (grav 0) stop at the hit; grenades bounce.
export function stepProjectile(w, pr, dt) {
  if (pr.rest) return null;
  if (pr.grav) pr.vy -= pr.grav * dt;
  const sp = Math.hypot(pr.vx, pr.vy, pr.vz);
  if (sp < 1e-6) return null;
  const len = sp * dt, dx = pr.vx / sp, dy = pr.vy / sp, dz = pr.vz / sp;
  const h = w.raycast(pr.x, pr.y, pr.z, dx, dy, dz, len);
  if (!h) { pr.x += dx * len; pr.y += dy * len; pr.z += dz * len; return null; }
  pr.x = h.x + h.nx * 0.06; pr.y = h.y + h.ny * 0.06; pr.z = h.z + h.nz * 0.06;
  if (pr.grav) {
    const dot = pr.vx * h.nx + pr.vy * h.ny + pr.vz * h.nz;
    const nxv = dot * h.nx, nyv = dot * h.ny, nzv = dot * h.nz;
    pr.vx = (pr.vx - nxv) * 0.75 - nxv * 0.45;
    pr.vy = (pr.vy - nyv) * 0.75 - nyv * 0.45;
    pr.vz = (pr.vz - nzv) * 0.75 - nzv * 0.45;
    if (h.ny > 0.5 && Math.hypot(pr.vx, pr.vy, pr.vz) < 1.5) { pr.rest = true; pr.vx = pr.vy = pr.vz = 0; }
  }
  return h;
}
