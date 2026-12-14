// Shared movement + collision code. The browser uses it for your own player and the
// server uses the exact same code for bots, rockets and grenades.

export const PR = 0.4, PH = 1.8, EYE = 1.62, STEP = 0.55;
export const RUN = 8.5, JUMP = 9, GRAV = 26, AIR = 22, ZIP = 30, GRAPPLE_RANGE = 70;
// crouch + slide: DUCK_H = height while ducked, a slide starts above SLIDE_MIN m/s and ends below SLIDE_END
export const DUCK_H = 1.1, DUCK_EYE = 0.62, DUCK_SPEED = 0.5, SLIDE_MIN = 10.5, SLIDE_END = 5, SLIDE_FRIC = 6, SLIDE_STEER = 7;
// wall jump: push away from the wall, speed upwards, seconds before the next one, how close the wall must be
export const WALL_PUSH = 8, WALL_UP = 9.5, WALL_CD = 0.45, WALL_REACH = 0.32;
const EPS = 0.001;

export class World {
  constructor(map) {
    this.map = map;
    this.half = map.half;
    this.hills = map.hills || [];
    this.maxHill = this.hills.reduce((m, h) => Math.max(m, h.h), 0);
    // slot[i] = where box i of map.boxes sits in the list of solid boxes (-1 for decoration you can walk through)
    const solid = [], slot = this.slot = new Int32Array(map.boxes.length).fill(-1);
    map.boxes.forEach((b, i) => { if (!(b.f & 1)) { slot[i] = solid.length; solid.push(b); } });
    const n = this.n = solid.length;
    const bx = this.bx = new Float64Array(n * 6);
    solid.forEach((b, i) => { const o = i * 6; bx[o] = b.x0; bx[o + 1] = b.y0; bx[o + 2] = b.z0; bx[o + 3] = b.x1; bx[o + 4] = b.y1; bx[o + 5] = b.z1; });
    const cs = this.cs = 6;
    this.off = map.half + cs;
    const gw = this.gw = Math.ceil((map.half * 2) / cs) + 3;
    this.cells = Array.from({ length: gw * gw }, () => []);
    for (let i = 0; i < n; i++) {
      const o = i * 6;
      const ix0 = this.ci(bx[o]), ix1 = this.ci(bx[o + 3]), iz0 = this.ci(bx[o + 2]), iz1 = this.ci(bx[o + 5]);
      for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) this.cells[ix + iz * gw].push(i);
    }
  }
  // Blow box i of map.boxes out of the world: nothing bumps into it or hits it any more.
  // Returns false if it was not solid or is already gone.
  removeBox(i) {
    const s = i >= 0 && i < this.slot.length ? this.slot[i] : -1;
    if (s < 0) return false;
    const o = s * 6;
    if (this.bx[o + 4] < -9000) return false;
    this.bx[o + 1] = this.bx[o + 4] = -9999; // squashed flat, far underground
    return true;
  }
  ci(v) { const i = Math.floor((v + this.off) / this.cs); return i < 0 ? 0 : i >= this.gw ? this.gw - 1 : i; }

  groundH(x, z) {
    let h = 0;
    const hs = this.hills;
    for (let i = 0; i < hs.length; i++) {
      const hl = hs[i], dx = x - hl.x, dz = z - hl.z, d2 = (dx * dx + dz * dz) / (hl.r * hl.r);
      if (d2 < 1) { const k = 1 - d2, v = hl.h * k * k; if (v > h) h = v; }
    }
    return h;
  }

  // index of a solid box overlapping a player (h metres tall) standing with feet at (x,y,z), or -1
  hit(x, y, z, h = PH) {
    const x0 = x - PR, x1 = x + PR, y1 = y + h, z0 = z - PR, z1 = z + PR, b = this.bx, gw = this.gw;
    const ix0 = this.ci(x0), ix1 = this.ci(x1), iz0 = this.ci(z0), iz1 = this.ci(z1);
    for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) {
      const cell = this.cells[ix + iz * gw];
      for (let k = 0; k < cell.length; k++) {
        const o = cell[k] * 6;
        if (x1 > b[o] && x0 < b[o + 3] && y1 > b[o + 1] && y < b[o + 4] && z1 > b[o + 2] && z0 < b[o + 5]) return cell[k];
      }
    }
    return -1;
  }

  // Ray against all solid boxes, the flat ground and the hills.
  // Returns null or { t, x, y, z, nx, ny, nz }.
  raycast(ox, oy, oz, dx, dy, dz, maxT) {
    const b = this.bx, n = this.n;
    const ix = 1 / (Math.abs(dx) < 1e-9 ? 1e-9 : dx), iy = 1 / (Math.abs(dy) < 1e-9 ? 1e-9 : dy), iz = 1 / (Math.abs(dz) < 1e-9 ? 1e-9 : dz);
    let best = maxT, axis = -1;
    for (let i = 0, o = 0; i < n; i++, o += 6) {
      let t0 = (b[o] - ox) * ix, t1 = (b[o + 3] - ox) * ix, tmp;
      if (t0 > t1) { tmp = t0; t0 = t1; t1 = tmp; }
      if (t0 > best || t1 < 0) continue;
      let tmin = t0, tmax = t1, ax = 0;
      t0 = (b[o + 1] - oy) * iy; t1 = (b[o + 4] - oy) * iy;
      if (t0 > t1) { tmp = t0; t0 = t1; t1 = tmp; }
      if (t0 > tmin) { tmin = t0; ax = 1; }
      if (t1 < tmax) tmax = t1;
      if (tmin > tmax) continue;
      t0 = (b[o + 2] - oz) * iz; t1 = (b[o + 5] - oz) * iz;
      if (t0 > t1) { tmp = t0; t0 = t1; t1 = tmp; }
      if (t0 > tmin) { tmin = t0; ax = 2; }
      if (t1 < tmax) tmax = t1;
      if (tmin > tmax || tmin < 0 || tmin >= best) continue;
      best = tmin; axis = ax;
    }
    let nx = 0, ny = 0, nz = 0, found = axis >= 0;
    if (axis === 0) nx = dx > 0 ? -1 : 1; else if (axis === 1) ny = dy > 0 ? -1 : 1; else if (axis === 2) nz = dz > 0 ? -1 : 1;
    if (dy < 0) {
      const t = -oy / dy;
      if (t >= 0 && t < best) { best = t; nx = 0; ny = 1; nz = 0; found = true; }
    }
    if (this.hills.length && (oy < this.maxHill || oy + dy * best < this.maxHill)) {
      const step = 0.5;
      let prev = 0;
      for (let t = step; ; t += step) {
        if (t > best) t = best;
        const x = ox + dx * t, y = oy + dy * t, z = oz + dz * t;
        if (y < this.groundH(x, z)) {
          let lo = prev, hi = t;
          for (let k = 0; k < 8; k++) { const m = (lo + hi) / 2; if (oy + dy * m < this.groundH(ox + dx * m, oz + dz * m)) hi = m; else lo = m; }
          best = lo; found = true;
          const hx = ox + dx * lo, hz = oz + dz * lo, e = 0.2;
          const gx = (this.groundH(hx + e, hz) - this.groundH(hx - e, hz)) / (2 * e), gz = (this.groundH(hx, hz + e) - this.groundH(hx, hz - e)) / (2 * e);
          const l = Math.hypot(gx, 1, gz); nx = -gx / l; ny = 1 / l; nz = -gz / l;
          break;
        }
        if (t >= best) break;
        prev = t;
      }
    }
    if (!found) return null;
    return { t: best, x: ox + dx * best, y: oy + dy * best, z: oz + dz * best, nx, ny, nz };
  }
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

function slide(w, p, axis, d) {
  if (d === 0) return;
  const b = w.bx;
  if (axis === 0) p.x += d; else if (axis === 2) p.z += d; else p.y += d;
  const h = p.h || PH;
  for (let it = 0; it < 4; it++) {
    const i = w.hit(p.x, p.y, p.z, h);
    if (i < 0) return;
    const o = i * 6;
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
//        airJumps (extra jumps allowed in mid-air), airOk (false = this press may not be an air hop) }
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
    if (p.grappleT > 7) p.grapple = null;
    else if (d < 1.4) {
      if (inp.hang) { p.vx = p.vy = p.vz = 0; } else p.grapple = null;
    } else {
      const k = Math.min(1, 7 * dt), s = Math.min(ZIP, 6 + d * 6);
      p.vx += (dx / d * s - p.vx) * k; p.vy += (dy / d * s - p.vy) * k; p.vz += (dz / d * s - p.vz) * k;
    }
  }
  if (!p.grapple) {
    if (p.onGround) {
      let sp = Math.hypot(p.vx, p.vz);
      if (p.duck && !p.sliding && sp > SLIDE_MIN) p.sliding = true; // fast enough: crouching turns into a slide
      if (p.sliding) {
        // keep the speed, steer a little, lose it slowly, and pick up speed down hills
        p.vx += inp.wx * SLIDE_STEER * dt; p.vz += inp.wz * SLIDE_STEER * dt;
        const s2 = Math.hypot(p.vx, p.vz) || 1; p.vx *= sp / s2; p.vz *= sp / s2;
        if (w.hills.length) {
          const e = 0.3, gx = (w.groundH(p.x + e, p.z) - w.groundH(p.x - e, p.z)) / (2 * e), gz = (w.groundH(p.x, p.z + e) - w.groundH(p.x, p.z - e)) / (2 * e);
          p.vx -= gx * GRAV * 0.6 * dt; p.vz -= gz * GRAV * 0.6 * dt;
        }
        sp = Math.hypot(p.vx, p.vz);
        const k = sp > 0 ? Math.max(0, sp - SLIDE_FRIC * dt) / sp : 0;
        p.vx *= k; p.vz *= k;
        if (sp * k < SLIDE_END) p.sliding = false;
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
  const dist = Math.hypot(p.vx, p.vy, p.vz) * dt, n = Math.max(1, Math.ceil(dist / 0.2)), sdt = dt / n;
  p.onGround = false;
  for (let i = 0; i < n; i++) {
    slide(w, p, 0, p.vx * sdt);
    slide(w, p, 2, p.vz * sdt);
    slide(w, p, 1, p.vy * sdt);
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
