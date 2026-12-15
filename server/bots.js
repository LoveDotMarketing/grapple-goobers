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
// what a bot notices: within VIEW of straight ahead (cos of about 105 degrees each side), or anything within HEAR metres
const VIEW_COS = -0.26, HEAR = 11, LOW_HP = 35;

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

// Where Goobers, bots and gremlins can walk: a grid of 1 m squares, each with up to two floors (LEVELS):
// level 0 is the highest floor a walker can be on from the street (the street itself, a crater floor, a hill),
// level 1 is a floor underneath it (a sewer or a room under the ground).
// A node = square + level * n * n. state: 0 = clear, 1 = too close to a wall to stand (can still be dropped into),
// 2 = no floor or no room. Walking moves go up or down at most STEP_UP; dropping down a hole can go much lower (one way).
// The grid is updated piece by piece when part of the map gets blown up (update(x0, z0, x1, z1)).
export const LEVELS = 2;
const STEP_UP = 0.95, DROP = 9, INF = 0.42, BODY_LO = 0.62, BODY_HI = 1.7, TOP_MAX = 0.65, GAP = 2.2;
export class NavGrid {
  constructor(world) {
    this.world = world;
    const half = this.half = world.half, n = this.n = Math.ceil(half * 2), N = this.N = n * n;
    this.floor = new Float32Array(N * LEVELS).fill(NaN);
    this.state = new Uint8Array(N * LEVELS).fill(2);
    this.g = new Float32Array(N * LEVELS); this.from = new Int32Array(N * LEVELS);
    this.mark = new Uint32Array(N * LEVELS); this.closed = new Uint32Array(N * LEVELS);
    this.gen = 0; this.heap = new Heap(); this.ver = 0;
    this.update(-half, -half, half, half);
  }
  // work out the floors of every square in this area again (after something there got blown apart)
  update(x0, z0, x1, z1) {
    const n = this.n, half = this.half, W = this.world, b = W.bx, N = this.N;
    const ix0 = Math.max(0, Math.floor(x0 + half) - 1), ix1 = Math.min(n - 1, Math.floor(x1 + half) + 1);
    const iz0 = Math.max(0, Math.floor(z0 + half) - 1), iz1 = Math.min(n - 1, Math.floor(z1 + half) + 1);
    const near = [], tops = [];
    for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) {
      const c = ix + iz * n, px = ix + 0.5 - half, pz = iz + 0.5 - half;
      near.length = 0; W.boxesIn(px - INF, -1e4, pz - INF, px + INF, 1e4, pz + INF, near);
      // floors: the tops of things right under the middle of the square (low enough to walk on from the street), plus the ground
      tops.length = 0;
      const gh = W.groundH(px, pz); tops.push(gh);
      for (const s of near) { const o = s * 6; if (px >= b[o] && px <= b[o + 3] && pz >= b[o + 2] && pz <= b[o + 5] && b[o + 4] <= Math.max(TOP_MAX, gh + TOP_MAX) && b[o + 4] > gh) tops.push(b[o + 4]); }
      tops.sort((p, q) => q - p);
      let lvl = 0, last = Infinity;
      for (let l = 0; l < LEVELS; l++) { this.floor[c + l * N] = NaN; this.state[c + l * N] = 2; }
      for (const f of tops) {
        if (lvl >= LEVELS) break;
        if (f > last - (lvl ? GAP : 0) - 1e-6 && lvl) continue;
        // room to stand right in the middle of the square?
        let hard = false, soft = false;
        for (const s of near) {
          const o = s * 6;
          if (b[o + 1] >= f + BODY_HI || b[o + 4] <= f + 0.05) continue;
          const inside = px >= b[o] && px <= b[o + 3] && pz >= b[o + 2] && pz <= b[o + 5];
          if (inside) { hard = true; break; }
          if (b[o + 4] > f + BODY_LO) soft = true; // a wall within reach of the middle: too close to stand, fine to drop into
        }
        if (hard) continue;
        if (lvl && f > last - GAP) continue;
        this.floor[c + lvl * N] = f; this.state[c + lvl * N] = soft ? 1 : 0;
        last = f; lvl++;
      }
      if (ix === 0 || iz === 0 || ix === n - 1 || iz === n - 1) for (let l = 0; l < LEVELS; l++) this.state[c + l * N] = 2; // the edge of the map
    }
    this.ver++;
  }
  cellOf(x, z) {
    const n = this.n, ix = Math.floor(x + this.half), iz = Math.floor(z + this.half);
    return (ix < 0 || iz < 0 || ix >= n || iz >= n) ? -1 : ix + iz * n;
  }
  // the node under someone at (x, y, z): the highest floor at or below their feet (or -1)
  nodeAt(x, y, z) {
    const c = this.cellOf(x, z); if (c < 0) return -1;
    let best = -1, bf = -Infinity;
    for (let l = 0; l < LEVELS; l++) { const f = this.floor[c + l * this.N]; if (f <= y + 0.7 && f > bf) { bf = f; best = c + l * this.N; } }
    if (best < 0 && this.floor[c] === this.floor[c]) best = c; // above nothing? (should not happen) use the top floor
    return best;
  }
  // the floor height of the node under (x, y, z), or the ground
  floorAt(x, y, z) { const k = this.nodeAt(x, y, z); return k >= 0 ? this.floor[k] : this.world.groundH(x, z); }
  // the nearest clear node to (x, y, z), searching outwards on the same level
  open(x, y, z) {
    if (z === undefined) { z = y; y = 1; } // old callers: (x, z) means "at street level"
    const n = this.n, N = this.N, cx = Math.min(n - 1, Math.max(0, Math.floor(x + this.half))), cz = Math.min(n - 1, Math.max(0, Math.floor(z + this.half)));
    const k0 = this.nodeAt(x, y, z), f0 = k0 >= 0 ? this.floor[k0] : y;
    for (let r = 0; r <= 6; r++) for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
      const ix = cx + dx, iz = cz + dz;
      if (ix < 0 || iz < 0 || ix >= n || iz >= n) continue;
      for (let l = 0; l < LEVELS; l++) { const k = ix + iz * n + l * N; if (this.state[k] === 0 && Math.abs(this.floor[k] - f0) < 1.6) return k; }
    }
    return -1;
  }
  // world position of a node
  pos(k) { const n = this.n, c = k % this.N; return [(c % n) + 0.5 - this.half, ((c / n) | 0) + 0.5 - this.half, this.floor[k]]; }
  // the nodes one step away from node k that a walker can move to, as [node, cost] pairs (into out)
  next(k, out) {
    out.length = 0;
    const n = this.n, N = this.N, c = k % N, cx = c % n, cz = (c / n) | 0, f = this.floor[k], st = this.state, fl = this.floor;
    if (st[k] === 2) return out;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dz) continue;
      const nx = cx + dx, nz = cz + dz;
      if (nx < 0 || nz < 0 || nx >= n || nz >= n) continue;
      for (let l = 0; l < LEVELS; l++) {
        const j = nx + nz * n + l * N, fj = fl[j];
        if (st[j] === 2) continue;
        const up = fj - f;
        let ok = false;
        if (Math.abs(up) <= STEP_UP) ok = st[j] === 0;
        else if (up < 0 && -up <= DROP) ok = true; // drop down
        if (!ok) continue;
        if (dx && dz && (!this.flat(cx + dx + cz * n, f) || !this.flat(cx + nz * n, f))) continue; // no cutting corners
        out.push(j, dx && dz ? 1.414 : 1);
      }
    }
    return out;
  }
  // is there a clear floor near height f in square c?
  flat(c, f) { for (let l = 0; l < LEVELS; l++) { const k = c + l * this.N; if (this.state[k] === 0 && Math.abs(this.floor[k] - f) <= STEP_UP) return true; } return false; }
  // true if a straight walk between two points stays well clear of anything solid (on the floor near height y)
  clear(x0, z0, x1, z1, y = 0) {
    const d = Math.hypot(x1 - x0, z1 - z0), steps = Math.ceil(d / 0.5), n = this.n;
    let f = this.floorAt(x0, y + 0.5, z0);
    for (let s = 0; s <= steps; s++) {
      const t = steps ? s / steps : 0, ix = Math.floor(x0 + (x1 - x0) * t + this.half), iz = Math.floor(z0 + (z1 - z0) * t + this.half);
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        const jx = ix + dx, jz = iz + dz;
        if (jx < 0 || jz < 0 || jx >= n || jz >= n || !this.flat(jx + jz * n, f)) return false;
      }
    }
    return true;
  }
  // A* from (sx, sz) to (tx, tz); sy / ty = heights (leave out for street level). Returns [[x, z], ...] or null.
  path(sx, sz, tx, tz, sy = 1, ty = 1) {
    const N = this.N, n = this.n, s = this.open(sx, sy, sz), t = this.open(tx, ty, tz);
    if (s < 0 || t < 0) return null;
    const toW = k => { const p = this.pos(k); return [p[0], p[1]]; };
    if (s === t) return [toW(t)];
    const gen = ++this.gen, g = this.g, from = this.from, mark = this.mark, closed = this.closed, heap = this.heap, nb = this.nb || (this.nb = []);
    heap.clear();
    const tc = t % N, txi = tc % n, tzi = (tc / n) | 0, tf = this.floor[t];
    const h = k => { const c = k % N, dx = Math.abs((c % n) - txi), dz = Math.abs(((c / n) | 0) - tzi); return Math.max(dx, dz) + 0.414 * Math.min(dx, dz) + Math.abs(this.floor[k] - tf) * 0.5; };
    g[s] = 0; from[s] = -1; mark[s] = gen; heap.push(s, h(s));
    let iter = 0, done = false;
    while (heap.size && iter++ < 40000) {
      const c = heap.pop();
      if (c === t) { done = true; break; }
      if (closed[c] === gen) continue;
      closed[c] = gen;
      this.next(c, nb);
      for (let q = 0; q < nb.length; q += 2) {
        const j = nb[q]; if (closed[j] === gen) continue;
        const ng = g[c] + nb[q + 1];
        if (mark[j] !== gen || ng < g[j]) { mark[j] = gen; g[j] = ng; from[j] = c; heap.push(j, ng + h(j)); }
      }
    }
    if (!done) return null;
    const out = [];
    for (let c = t; c !== -1 && out.length < 4000; c = from[c]) out.push(toW(c));
    out.reverse();
    return out;
  }
}

// what a bot needs to smash through things at speed (like a Goober in the browser)
function botSmash(G, b, api, now) {
  const st = api.smashStats(b), launched = now - (b.knockAt || 0) < 1600;
  return { min: launched ? Math.min(st.min, 10) : st.min, keep: st.keep,
    can: s => { const B = G.map.boxes[G.world.idx[s]]; return !!B && !(B.f & 8) && !(B.f & 16); }, // not protected, not the ground
    hit: (s, sp) => api.smash(b, [b.x, b.y, b.z], [b.vx, b.vy, b.vz], false) };
}
export function initBot(e) {
  e.ai = {
    nextThink: 0, target: null, visible: false, seenAt: 0, lastSeen: null, lastSeenT: 0,
    path: null, pi: 0, repathAt: 0, goalUntil: 0, highGoal: null,
    strafe: 1, strafeUntil: 0, sx: 0, sz: 0, stuckAt: 0, stuck: 0, sideUntil: 0, sideDir: 1, jump: false,
    err: [0, 0, 0], errAt: 0, nextGrapple: 0, grappleEnd: 0, dyaw: 0, dpitch: 0, dist: 0,
    hurtBy: null, hurtAt: 0, hurtPos: null, glance: 0, glanceUntil: 0, nextGlance: 0, grab: null, fleeUntil: 0, fleeFrom: null,
  };
}

const angDiff = (a, b) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; };
const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;

function setPath(ai, p) { ai.path = p; ai.pi = 0; }

// Is pickup p worth a bot's while? Boosts always, guns it does not have, permanent bonuses in a rogue-like match. Never the B-O-N-K letters.
const wants = (b, p) => p.on && (p.k === 'b' || (p.k === 'g' && !(b.inv & (1 << p.t))) || (p.k === 's' && !!b.rg));

// The server tells a bot when something hurts it, so it can turn round and look instead of standing there.
export function botHurt(b, src, now) {
  if (!b.ai || !src || src === b) return;
  b.ai.hurtBy = src; b.ai.hurtAt = now; b.ai.hurtPos = [src.x, src.z];
}

function pickGoal(b, G) {
  const ai = b.ai, r = Math.random(), ps = G.pickups, W = G.world;
  ai.highGoal = null;
  const want = p => wants(b, p);
  if (r < 0.6) {
    const c = ps.filter(p => want(p) && p.y < 1.5); // on the street, or down below it
    if (c.length) { const p = c[Math.floor(Math.random() * c.length)]; return [p.x, p.z, p.y]; }
  } else if (r < 0.8) {
    const c = ps.filter(p => want(p) && p.y >= 1.5); // up on something
    if (c.length) { const p = c[Math.floor(Math.random() * c.length)]; ai.highGoal = p; return [p.x, p.z, p.y]; }
  }
  const sp = G.map.spawns[Math.floor(Math.random() * G.map.spawns.length)];
  return [sp.x, sp.z, sp.y];
}

function think(b, G, now, live) {
  const ai = b.ai, W = G.world, nav = G.nav;
  ai.nextThink = now + 170 + Math.random() * 130;

  // who can I see?
  // In a monster round everyone is on one team, so only monsters are enemies.
  // In a normal round with mini monsters about, they are fair game too.
  // A bot does not have eyes in the back of its head: it notices what is in front of it (a wide view), anything close by
  // (it "hears" it), and whoever just hurt it. Among those it goes for the nearest, leaning towards whoever is hurting it.
  let best = null, bd = 85, bs = 1e9;
  const mobs = G.mobs || [], boss = (G.mode === 'boss' || G.mode === 'horde') && !G.ffa; // team rounds: only monsters are enemies
  const foes = boss ? mobs : mobs.length ? [...G.ents.values(), ...mobs] : G.ents.values();
  const fx = -Math.sin(b.yaw), fz = -Math.cos(b.yaw), stung = now - ai.hurtAt < 4000 ? ai.hurtBy : null;
  for (const e of foes) {
    if (e === b || !e.alive) continue;
    const dx = e.x - b.x, dy = (e.y + (e.aimY || 1)) - (b.y + EYE), dz = e.z - b.z, d = Math.hypot(dx, dy, dz);
    if (d >= 85) continue;
    const s = d - (e === stung ? 18 : 0) - (e === ai.target ? 3 : 0); // a little loyalty to the current target stops it flip-flopping
    if (s >= bs) continue;
    const hd = Math.hypot(dx, dz) || 1, facing = (dx * fx + dz * fz) / hd; // 1 = dead ahead, -1 = right behind
    if (facing < VIEW_COS && d > HEAR && e !== stung && e !== ai.target && !(e.r > 2)) continue; // behind me and far away: not noticed (giants are too big to miss)
    if (d < 0.6 || !W.raycast(b.x, b.y + EYE, b.z, dx / d, dy / d, dz / d, Math.max(0, d - (e.r || 0) - 0.3))) { best = e; bd = d; bs = s; } // (right up against a giant: nothing in between)
  }
  if (best) {
    if (ai.target !== best || !ai.visible) ai.seenAt = now;
    ai.target = best; ai.visible = true; ai.lastSeen = [best.x, best.z, best.y]; ai.lastSeenT = now;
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
    // Ouch, where did that come from? Go and look where the hit came from.
    if (!ai.target && ai.hurtPos && now - ai.hurtAt < 3000 && ai.hurtBy && ai.hurtBy.alive) { ai.target = ai.hurtBy; ai.lastSeen = ai.hurtPos; ai.lastSeenT = ai.hurtAt; ai.repathAt = 0; }
  }
  // Danger nearby? A boomer with its fuse lit, or a giant warming up its laser at me.
  ai.fleeFrom = null;
  for (const m of mobs) {
    if (!m.alive) continue;
    if (m.fuseAt && Math.hypot(m.x - b.x, m.z - b.z) < 7) { ai.fleeFrom = m; ai.fleeUntil = now + 900; break; }
    if (m.laser === 1 && m.tgt === b && now > ai.sideUntil) { ai.sideUntil = now + 900; ai.sideDir = Math.random() < 0.5 ? -1 : 1; ai.jump = Math.random() < 0.5; } // dodge sideways
  }
  // Something handy right here? Pop over and grab it (only when not in a fight).
  if (!ai.visible && !ai.target && now > (ai.grabAt || 0)) {
    ai.grabAt = now + 900;
    if (ai.grab && !ai.grab.on) ai.grab = null;
    if (!ai.grab) {
      let gp = null, gd = 15;
      for (const p of G.pickups) { if (!wants(b, p) || Math.abs(p.y - b.y) > 1.6) continue; const d = Math.hypot(p.x - b.x, p.z - b.z); if (d < gd) { gd = d; gp = p; } }
      if (gp) { const path = nav.path(b.x, b.z, gp.x, gp.z, b.y, gp.y); if (path && path.length < 40) { ai.grab = gp; setPath(ai, path); ai.goalUntil = now + 7000; ai.highGoal = null; } }
    }
  }

  // where am I going?
  if (ai.visible) {
    if (bd - (best.r || 0) <= PREF[b.cur][1]) ai.path = null;
    else if (now > ai.repathAt) { setPath(ai, nav.path(b.x, b.z, best.x, best.z, b.y, best.y)); ai.repathAt = now + 800; }
  } else if (boss && mobs.some(m => m.alive)) {
    // can't see a monster: go and find one
    if (now > ai.repathAt) { const m = mobs.find(o => o.alive); setPath(ai, nav.path(b.x, b.z, m.x, m.z, b.y, m.y)); ai.repathAt = now + 2500; }
  } else if (ai.target && ai.lastSeen) {
    if (now > ai.repathAt) { setPath(ai, nav.path(b.x, b.z, ai.lastSeen[0], ai.lastSeen[1], b.y, ai.lastSeen[2] === undefined ? b.y : ai.lastSeen[2])); ai.repathAt = now + 2500; }
  } else if (!ai.path || ai.pi >= ai.path.length || now > ai.goalUntil) {
    const g = pickGoal(b, G);
    setPath(ai, nav.path(b.x, b.z, g[0], g[1], b.y, g[2]));
    ai.goalUntil = now + 15000;
  }
  while (ai.path && ai.pi + 1 < ai.path.length && nav.clear(b.x, b.z, ai.path[ai.pi + 1][0], ai.path[ai.pi + 1][1], b.y)) ai.pi++;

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
        ai.grappleEnd = now + 1400 + Math.random() * 2000; ai.nextGrapple = now + 3500 + Math.random() * 4000; // (the rope swings rather than zips, so hang on a little longer)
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
  else if (ai.grab && ai.grab.on) { // the last few steps on to the thing it came to grab
    const dx = ai.grab.x - b.x, dz = ai.grab.z - b.z, d = Math.hypot(dx, dz);
    if (d > 0.3 && d < 4) { wx = dx / d; wz = dz / d; } else if (d >= 4) ai.grab = null;
  }
  let dist = 0;
  if (tgt) {
    const dx = tgt.x - b.x, dz = tgt.z - b.z; dist = Math.hypot(dx, dz) || 1;
    const gap = dist - (tgt.r || 0); // a giant is wide: keep distance from its skin, not its middle
    let pref = PREF[b.cur] || PREF[0];
    if (b.hp < LOW_HP && !tgt.r) pref = [pref[0] + 9, pref[1] + 12]; // badly hurt: keep more distance
    if (now > ai.strafeUntil) { ai.strafe = Math.random() < 0.5 ? -1 : 1; ai.strafeUntil = now + 600 + Math.random() * 1400; }
    const sxv = -dz / dist * ai.strafe, szv = dx / dist * ai.strafe;
    if (gap < pref[0]) { wx = -dx / dist * 0.8 + sxv * 0.6; wz = -dz / dist * 0.8 + szv * 0.6; }
    else if (gap < pref[1]) { wx = sxv; wz = szv; }
    else { wx += sxv * 0.5; wz += szv * 0.5; }
  }
  if (ai.fleeFrom && now < ai.fleeUntil) { // run straight away from the thing that is about to go bang
    const dx = b.x - ai.fleeFrom.x, dz = b.z - ai.fleeFrom.z, d = Math.hypot(dx, dz) || 1; wx = dx / d; wz = dz / d;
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
  } else {
    if (l > 0.1) dyaw = Math.atan2(-wx, -wz);
    // nobody about: have a look round now and then (and straight at where a hit came from)
    if (ai.hurtPos && now - ai.hurtAt < 1500) dyaw = Math.atan2(-(ai.hurtPos[0] - b.x), -(ai.hurtPos[1] - b.z));
    else {
      if (now > ai.nextGlance) { ai.nextGlance = now + 2200 + Math.random() * 3000; ai.glance = (Math.random() < 0.5 ? -1 : 1) * (0.7 + Math.random() * 1.1); ai.glanceUntil = now + 650; }
      if (now < ai.glanceUntil) dyaw += ai.glance;
    }
  }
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
    ice: now < (b.slipUntil || 0), // on ice: slides
    zip: b.rg ? bodyStats(b.rg).zip : 1,
    smash: api.smash ? botSmash(G, b, api, now) : null, // fast enough: through walls
  }, dt);
  if (had && !b.grapple) ai.path = null;

  if (live && tgt && now >= b.nextFire && now - ai.seenAt > sk.react && now >= tgt.safeUntil) {
    if (Math.abs(angDiff(b.yaw, dyaw)) < 0.2 && Math.abs(b.pitch - dpitch) < 0.25) api.botFire(b, sk, now);
  }
}
