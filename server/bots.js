// AI bots: path-finding on a 1 m grid, wandering to pickups, strafing, aiming with
// skill-based wobble, and the occasional grapple zip.
import { stepPlayer, EYE } from '../shared/physics.js';
import { BOOST_MUL, WEAPONS } from '../shared/constants.js';
import { bodyStats } from '../shared/rogue.js';

// Bot difficulty levels, easiest first.
//   jit   - how wobbly their aim is (bigger = they miss more)
//   react - milliseconds before they start shooting after spotting someone
//   rate  - how fast they shoot (1 = as fast as the gun allows)
//   dmg   - how much of a gun's normal damage their hits do
//   turn  - how quickly they can swing their aim around
//   spd   - how fast they run (a player runs at 1)
export const SKILLS = {
  sleepy: { jit: 0.17, react: 1400, rate: 0.35, dmg: 0.3, turn: 2.2, spd: 0.7 },
  easy: { jit: 0.115, react: 950, rate: 0.5, dmg: 0.45, turn: 3, spd: 0.8 },
  normal: { jit: 0.075, react: 620, rate: 0.7, dmg: 0.65, turn: 4.5, spd: 0.88 },
  hard: { jit: 0.042, react: 380, rate: 0.9, dmg: 0.9, turn: 7, spd: 0.92 },
  spicy: { jit: 0.022, react: 220, rate: 1, dmg: 1, turn: 10, spd: 0.92 },
};

export const BOT_NAMES = ['Sir Bonks-a-Lot', 'Noodle', 'Beep Boop', 'Captain Wobble', 'Pickles', 'Disco Dave', 'Waffles', 'Mr. Zoom',
  'Granny Smash', 'Toast', 'Professor Oops', 'Bubbles', 'Yeet Pete', 'Sprinkles', 'Big Tony', 'Moose'];

// preferred fighting distance per weapon: [too close, comfy]
const PREF = [[6, 22], [2, 8], [10, 26], [9, 22], [7, 30]];

class Heap {
  constructor() { this.i = []; this.f = []; }
  get size() { return this.i.length; }
  clear() { this.i.length = 0; this.f.length = 0; }
  push(i, f) {
    const I = this.i, F = this.f; let k = I.length; I.push(i); F.push(f);
    while (k > 0) { const p = (k - 1) >> 1; if (F[p] <= f) break; I[k] = I[p]; F[k] = F[p]; k = p; }
    I[k] = i; F[k] = f;
  }
  pop() {
    const I = this.i, F = this.f, top = I[0], li = I.pop(), lf = F.pop(), n = I.length;
    if (n) {
      let k = 0;
      for (;;) { let c = 2 * k + 1; if (c >= n) break; if (c + 1 < n && F[c + 1] < F[c]) c++; if (F[c] >= lf) break; I[k] = I[c]; F[k] = F[c]; k = c; }
      I[k] = li; F[k] = lf;
    }
    return top;
  }
}

export class NavGrid {
  constructor(world) {
    const half = this.half = world.half, n = this.n = Math.ceil(half * 2), b = world.bx, INF = 0.42;
    this.blocked = new Uint8Array(n * n);
    for (let i = 0, o = 0; i < world.n; i++, o += 6) {
      if (b[o + 4] < 0.6) continue;
      const ix0 = Math.max(0, Math.ceil(b[o] - INF + half - 0.5)), ix1 = Math.min(n - 1, Math.floor(b[o + 3] + INF + half - 0.5));
      const iz0 = Math.max(0, Math.ceil(b[o + 2] - INF + half - 0.5)), iz1 = Math.min(n - 1, Math.floor(b[o + 5] + INF + half - 0.5));
      for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) {
        const gh = world.groundH(ix + 0.5 - half, iz + 0.5 - half);
        if (b[o + 1] < gh + 1.7 && b[o + 4] > gh + 0.62) this.blocked[ix + iz * n] = 1;
      }
    }
    for (let k = 0; k < n; k++) { this.blocked[k] = this.blocked[k + (n - 1) * n] = this.blocked[k * n] = this.blocked[n - 1 + k * n] = 1; }
    this.g = new Float32Array(n * n); this.from = new Int32Array(n * n);
    this.mark = new Uint32Array(n * n); this.closed = new Uint32Array(n * n);
    this.gen = 0; this.heap = new Heap();
  }
  cellOf(x, z) {
    const n = this.n, ix = Math.floor(x + this.half), iz = Math.floor(z + this.half);
    return (ix < 0 || iz < 0 || ix >= n || iz >= n) ? -1 : ix + iz * n;
  }
  // nearest walkable cell to (x,z)
  open(x, z) {
    const n = this.n, cx = Math.min(n - 1, Math.max(0, Math.floor(x + this.half))), cz = Math.min(n - 1, Math.max(0, Math.floor(z + this.half)));
    for (let r = 0; r <= 6; r++) for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
      const ix = cx + dx, iz = cz + dz;
      if (ix < 0 || iz < 0 || ix >= n || iz >= n) continue;
      if (!this.blocked[ix + iz * n]) return ix + iz * n;
    }
    return -1;
  }
  // true if a straight walk between two points stays well clear of anything solid
  clear(x0, z0, x1, z1) {
    const d = Math.hypot(x1 - x0, z1 - z0), steps = Math.ceil(d / 0.5), n = this.n, bl = this.blocked;
    for (let s = 0; s <= steps; s++) {
      const t = steps ? s / steps : 0, ix = Math.floor(x0 + (x1 - x0) * t + this.half), iz = Math.floor(z0 + (z1 - z0) * t + this.half);
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        const jx = ix + dx, jz = iz + dz;
        if (jx < 0 || jz < 0 || jx >= n || jz >= n || bl[jx + jz * n]) return false;
      }
    }
    return true;
  }
  path(sx, sz, tx, tz) {
    const n = this.n, s = this.open(sx, sz), t = this.open(tx, tz);
    if (s < 0 || t < 0) return null;
    const half = this.half, toW = c => [(c % n) + 0.5 - half, ((c / n) | 0) + 0.5 - half];
    if (s === t) return [toW(t)];
    const gen = ++this.gen, g = this.g, from = this.from, mark = this.mark, closed = this.closed, bl = this.blocked, heap = this.heap;
    heap.clear();
    const txi = t % n, tzi = (t / n) | 0;
    const h = c => { const dx = Math.abs((c % n) - txi), dz = Math.abs(((c / n) | 0) - tzi); return Math.max(dx, dz) + 0.414 * Math.min(dx, dz); };
    g[s] = 0; from[s] = -1; mark[s] = gen; heap.push(s, h(s));
    let iter = 0, done = false;
    while (heap.size && iter++ < 30000) {
      const c = heap.pop();
      if (c === t) { done = true; break; }
      if (closed[c] === gen) continue;
      closed[c] = gen;
      const cx = c % n, cz = (c / n) | 0;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dz) continue;
        const nx = cx + dx, nz = cz + dz;
        if (nx < 0 || nz < 0 || nx >= n || nz >= n) continue;
        const ni = nx + nz * n;
        if (bl[ni] || closed[ni] === gen) continue;
        if (dx && dz && (bl[cx + dx + cz * n] || bl[cx + nz * n])) continue;
        const ng = g[c] + (dx && dz ? 1.414 : 1);
        if (mark[ni] !== gen || ng < g[ni]) { mark[ni] = gen; g[ni] = ng; from[ni] = c; heap.push(ni, ng + h(ni)); }
      }
    }
    if (!done) return null;
    const out = [];
    for (let c = t; c !== -1 && out.length < 4000; c = from[c]) out.push(toW(c));
    out.reverse();
    return out;
  }
}

export function initBot(e) {
  e.ai = {
    nextThink: 0, target: null, visible: false, seenAt: 0, lastSeen: null, lastSeenT: 0,
    path: null, pi: 0, repathAt: 0, goalUntil: 0, highGoal: null,
    strafe: 1, strafeUntil: 0, sx: 0, sz: 0, stuckAt: 0, stuck: 0, sideUntil: 0, sideDir: 1, jump: false,
    err: [0, 0, 0], errAt: 0, nextGrapple: 0, grappleEnd: 0, dyaw: 0, dpitch: 0, dist: 0,
  };
}

const angDiff = (a, b) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; };
const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;

function setPath(ai, p) { ai.path = p; ai.pi = 0; }

function pickGoal(b, G) {
  const ai = b.ai, r = Math.random(), ps = G.pickups, W = G.world;
  ai.highGoal = null;
  const want = p => p.on && (p.k === 'b' || !(b.inv & (1 << p.t)));
  if (r < 0.6) {
    const c = ps.filter(p => want(p) && p.y - W.groundH(p.x, p.z) < 1.5);
    if (c.length) { const p = c[Math.floor(Math.random() * c.length)]; return [p.x, p.z]; }
  } else if (r < 0.8) {
    const c = ps.filter(p => want(p) && p.y - W.groundH(p.x, p.z) >= 1.5);
    if (c.length) { const p = c[Math.floor(Math.random() * c.length)]; ai.highGoal = p; return [p.x, p.z]; }
  }
  const sp = G.map.spawns[Math.floor(Math.random() * G.map.spawns.length)];
  return [sp.x, sp.z];
}

function think(b, G, now, live) {
  const ai = b.ai, W = G.world, nav = G.nav;
  ai.nextThink = now + 170 + Math.random() * 130;

  // who can I see?
  // In a monster round everyone is on one team, so only monsters are enemies.
  // In a normal round with mini monsters about, they are fair game too.
  let best = null, bd = 85;
  const mobs = G.mobs || [], boss = (G.mode === 'boss' || G.mode === 'horde') && !G.ffa; // team rounds: only monsters are enemies
  const foes = boss ? mobs : mobs.length ? [...G.ents.values(), ...mobs] : G.ents.values();
  for (const e of foes) {
    if (e === b || !e.alive) continue;
    const dx = e.x - b.x, dy = (e.y + (e.aimY || 1)) - (b.y + EYE), dz = e.z - b.z, d = Math.hypot(dx, dy, dz);
    if (d >= bd) continue;
    if (d < 0.6 || !W.raycast(b.x, b.y + EYE, b.z, dx / d, dy / d, dz / d, d - (e.r || 0) - 0.3)) { best = e; bd = d; }
  }
  if (best) {
    if (ai.target !== best || !ai.visible) ai.seenAt = now;
    ai.target = best; ai.visible = true; ai.lastSeen = [best.x, best.z]; ai.lastSeenT = now;
    // pick the best gun I own for this distance
    let bw = b.cur, bs = -1;
    for (let w = 0; w < WEAPONS.length; w++) {
      if (!(b.inv & (1 << w))) continue;
      const s = w === 1 ? (bd < 11 ? 5 : 0.5) : w === 2 ? (bd > 8 ? 4 : 0.2) : w === 3 ? (bd > 8 && bd < 30 ? 3.5 : 0.3) : w === 4 ? 3 : 2;
      if (s > bs) { bs = s; bw = w; }
    }
    b.cur = bw;
  } else {
    ai.visible = false;
    if (ai.target && (!ai.target.alive || now - ai.lastSeenT > 3500)) ai.target = null;
  }

  // where am I going?
  if (ai.visible) {
    if (bd - (best.r || 0) <= PREF[b.cur][1]) ai.path = null;
    else if (now > ai.repathAt) { setPath(ai, nav.path(b.x, b.z, best.x, best.z)); ai.repathAt = now + 800; }
  } else if (boss && mobs.some(m => m.alive)) {
    // can't see a monster: go and find one
    if (now > ai.repathAt) { const m = mobs.find(o => o.alive); setPath(ai, nav.path(b.x, b.z, m.x, m.z)); ai.repathAt = now + 2500; }
  } else if (ai.target && ai.lastSeen) {
    if (now > ai.repathAt) { setPath(ai, nav.path(b.x, b.z, ai.lastSeen[0], ai.lastSeen[1])); ai.repathAt = now + 2500; }
  } else if (!ai.path || ai.pi >= ai.path.length || now > ai.goalUntil) {
    const g = pickGoal(b, G);
    setPath(ai, nav.path(b.x, b.z, g[0], g[1]));
    ai.goalUntil = now + 15000;
  }
  while (ai.path && ai.pi + 1 < ai.path.length && nav.clear(b.x, b.z, ai.path[ai.pi + 1][0], ai.path[ai.pi + 1][1])) ai.pi++;

  // am I stuck?
  if (now - ai.stuckAt > 600) {
    const moved = Math.hypot(b.x - ai.sx, b.z - ai.sz);
    ai.sx = b.x; ai.sz = b.z; ai.stuckAt = now;
    if (ai.path && ai.pi < ai.path.length && moved < 0.35 && !b.grapple) {
      ai.stuck++; ai.jump = true; ai.sideUntil = now + 450; ai.sideDir = Math.random() < 0.5 ? -1 : 1;
      if (ai.stuck >= 3) { ai.path = null; ai.goalUntil = 0; ai.stuck = 0; }
    } else ai.stuck = 0;
  }

  // zip somewhere?
  if (live && !b.grapple && now > ai.nextGrapple) {
    let A = null;
    if (ai.visible && (best.y - b.y > 2.5 || bd > 24) && Math.random() < 0.35) A = [best.x, best.y + 2.2, best.z];
    else if (ai.highGoal && ai.highGoal.on && Math.hypot(ai.highGoal.x - b.x, ai.highGoal.z - b.z) < 34 && Math.random() < 0.5) A = [ai.highGoal.x, ai.highGoal.y + 0.6, ai.highGoal.z];
    else if (!ai.visible && Math.random() < 0.04) {
      const a = b.yaw + (Math.random() - 0.5) * 1.2, pt = 0.25 + Math.random() * 0.6;
      A = [b.x - Math.sin(a) * Math.cos(pt) * 30, b.y + EYE + Math.sin(pt) * 30, b.z - Math.cos(a) * Math.cos(pt) * 30];
    }
    if (A) {
      const dx = A[0] - b.x, dy = A[1] - (b.y + EYE), dz = A[2] - b.z, d = Math.hypot(dx, dy, dz) || 1;
      const h = W.raycast(b.x, b.y + EYE, b.z, dx / d, dy / d, dz / d, 60);
      if (h && h.t > 7) {
        b.grapple = { x: h.x, y: h.y, z: h.z }; b.grappleT = 0;
        ai.grappleEnd = now + 900 + Math.random() * 1500; ai.nextGrapple = now + 3500 + Math.random() * 4000;
      } else ai.nextGrapple = now + 700;
    }
  }
}

// api: { botFire(bot, skill, now) }
export function updateBot(b, G, dt, now, live, api) {
  const ai = b.ai, sk = SKILLS[G.settings.skill] || SKILLS.normal;
  if (now >= ai.nextThink) think(b, G, now, live);
  const tgt = ai.visible && ai.target && ai.target.alive ? ai.target : null;

  let wx = 0, wz = 0;
  if (ai.path && ai.pi < ai.path.length) {
    const p = ai.path[ai.pi], dx = p[0] - b.x, dz = p[1] - b.z, d = Math.hypot(dx, dz);
    if (d < 0.7) ai.pi++; else { wx = dx / d; wz = dz / d; }
  }
  let dist = 0;
  if (tgt) {
    const dx = tgt.x - b.x, dz = tgt.z - b.z; dist = Math.hypot(dx, dz) || 1;
    const gap = dist - (tgt.r || 0); // a giant is wide: keep distance from its skin, not its middle
    const pref = PREF[b.cur] || PREF[0];
    if (now > ai.strafeUntil) { ai.strafe = Math.random() < 0.5 ? -1 : 1; ai.strafeUntil = now + 600 + Math.random() * 1400; }
    const sxv = -dz / dist * ai.strafe, szv = dx / dist * ai.strafe;
    if (gap < pref[0]) { wx = -dx / dist * 0.8 + sxv * 0.6; wz = -dz / dist * 0.8 + szv * 0.6; }
    else if (gap < pref[1]) { wx = sxv; wz = szv; }
    else { wx += sxv * 0.5; wz += szv * 0.5; }
  }
  if (now < ai.sideUntil) { const px = -wz, pz = wx; wx = wx * 0.3 + px * ai.sideDir; wz = wz * 0.3 + pz * ai.sideDir; }
  const l = Math.hypot(wx, wz);
  if (l > 1) { wx /= l; wz /= l; }
  let jump = ai.jump; ai.jump = false;
  if (tgt && b.onGround && Math.random() < 0.5 * dt) jump = true;

  // aim
  let dyaw = b.yaw, dpitch = 0;
  if (tgt) {
    if (now > ai.errAt) { ai.errAt = now + 350; const m = sk.jit * Math.max(4, dist); ai.err = [gauss() * m, gauss() * m * 0.6, gauss() * m]; }
    const ax = tgt.x + ai.err[0] - b.x, ay = tgt.y + (tgt.aimY || (tgt.duck ? 0.6 : 1.0)) + ai.err[1] - (b.y + EYE), az = tgt.z + ai.err[2] - b.z, ah = Math.hypot(ax, az);
    dyaw = Math.atan2(-ax, -az); dpitch = Math.atan2(ay, ah);
    if (b.cur === 3) dpitch += 0.5 * Math.asin(Math.min(0.95, WEAPONS[3].grav * ah / (WEAPONS[3].speed * WEAPONS[3].speed))); // lob grenades
    else if (b.cur === 2) dpitch -= Math.min(0.2, 0.9 / Math.max(3, ah));      // rockets at the feet
  } else if (l > 0.1) dyaw = Math.atan2(-wx, -wz);
  const maxTurn = sk.turn * dt;
  b.yaw += Math.max(-maxTurn, Math.min(maxTurn, angDiff(b.yaw, dyaw)));
  b.pitch += Math.max(-maxTurn, Math.min(maxTurn, dpitch - b.pitch));

  if (b.grapple && now > ai.grappleEnd) b.grapple = null;
  const had = !!b.grapple;
  stepPlayer(G.world, b, {
    wx, wz, jump,
    speed: (now < b.boosts[0] ? BOOST_MUL[0] : 1) * sk.spd * (b.slowK || 1) * (b.rg ? bodyStats(b.rg).speed : 1),
    jumpMul: now < b.boosts[1] ? BOOST_MUL[1] : 1,
    grav: now < b.boosts[2] ? BOOST_MUL[2] : 1,
    hang: false,
  }, dt);
  if (had && !b.grapple) ai.path = null;

  if (live && tgt && now >= b.nextFire && now - ai.seenAt > sk.react && now >= tgt.safeUntil) {
    if (Math.abs(angDiff(b.yaw, dyaw)) < 0.2 && Math.abs(b.pitch - dpitch) < 0.25) api.botFire(b, sk, now);
  }
}
