// The horde: lots of simple gremlins that come at the nearest Goober.
// They are cheap on purpose. Nobody works out their own path: once in a while the server works out
// "how many steps to the nearest Goober" for every square of the map (one shared route map), and every
// walking gremlin just walks downhill on it. Kinds (see HORDE in shared/constants.js):
//   plain + big: run up and bite          bat: flies straight at you, over buildings
//   hopper: leaps at you and on to roofs   boomer: runs up and explodes   spitter: spits slow blobs from a distance
import { HORDE, SPIT, GREM_AFFIX, GREM_SIZE, affixBit, gremName } from '../shared/constants.js';
import { SKILLS, LEVELS } from './bots.js';
import { hurtMob, touch, rollAffixes, elementSteps } from './monsters.js';

export const HORDE_MAX_ALIVE = 40; // gremlins on the map at once on wave 1 (4 more each wave, up to 60)
const ELITE_CHANCE = 1 / 7, MINI_KINDS = [0, 1, 3, 5]; // which kinds can be a mini boss: plain, big, hopper, spitter
const A = Object.fromEntries(GREM_AFFIX.map(a => [a.key, affixBit(a.key)]));
const maxAlive = wave => Math.min(60, HORDE_MAX_ALIVE + 4 * Math.max(0, wave - 1));
const PORTAL_MS = 1100; // how long a spawn portal is open before the gremlin steps out
const FLOW_EVERY = 400, SPAWN_EVERY = 350, WAVE_GAP = 4000, BITE_EVERY = 800, FAR = 65535;
// smarter gremlins: lunges, brute charges, digging (shared budget so they do not flatten the whole map)
const LUNGE = { range: 4.5, ms: 350, cd: 2400, mul: 2.3 }, BRUTE = { range: 16, wind: 700, dur: 1000, cd: 6500, mul: 3.2 }, DIG = { per: 6, every: 650 };
const STEP = 0.95, DROP = 9, HOP_GRAV = 22, HOP_RANGE = 12, HOP_EVERY = 1700, FUSE = 600, SPIT_EVERY = 2300, SPIT_RANGE = 20, SPIT_HIT = 0.55;

const skillOf = G => SKILLS[G.settings.skill] || SKILLS.normal;
const fighters = G => { let n = 0; for (const e of G.ents.values()) if (e.ws || e.bot) n++; return Math.max(1, n); };
const r1 = v => Math.round(v * 10) / 10;

// The wave number carries on from the last horde round of this match (G.waveNo), so the horde keeps growing all game.
export function startHorde(G, now) {
  G.horde = { pending: [], wave: G.waveNo || 0, total: 0, toSpawn: 0, brutes: 0, spawnAt: 0, nextWaveAt: G.warmUntil, flowAt: 0, dist: null, nav: null, q: null, snap: 0, spits: [], nextSpit: 1, minis: 0, shockAt: 0 };
}

// how many gremlins a wave has: more each wave, and more when more Goobers are fighting
const waveSize = (G, wave) => Math.min(120, Math.round((8 + wave * 4) * (0.6 + 0.4 * fighters(G)) * 1.2 * (G.ffa ? 0.55 : 1))); // the final round has giants too

// which kind comes next: plain gremlins are the most common, the special kinds join in as the waves go on
function pickType(wave) {
  let sum = 0;
  for (const T of HORDE) if (wave >= T.from) sum += T.share;
  let r = Math.random() * sum;
  for (let i = 0; i < HORDE.length; i++) { const T = HORDE[i]; if (wave < T.from) continue; r -= T.share; if (r < 0) return i; }
  return 0;
}

// "How many steps to the nearest Goober" for every node (square and floor) of the walking grid.
// Worked out backwards from the Goobers: a node gets a number if one of its moves leads to a node that has one.
function buildFlow(G) {
  const H = G.horde, nav = G.nav, N = nav.N * LEVELS;
  if (!H.dist || H.dist.length !== N) { H.dist = new Uint16Array(N); H.q = new Int32Array(N); H.nb = []; }
  const dist = H.dist, q = H.q, nb = H.nb;
  dist.fill(FAR);
  let head = 0, tail = 0;
  for (const e of G.ents.values()) {
    if (!e.alive) continue;
    const k = nav.open(e.x, e.y, e.z);
    if (k >= 0 && dist[k] === FAR) { dist[k] = 0; q[tail++] = k; }
  }
  // moves are not all two-way (you can drop down a hole but not jump back up), so look at the moves INTO each node:
  // from every neighbouring node, see whether one of its moves lands here
  const n = nav.n, NN = nav.N, fl = nav.floor, st = nav.state;
  while (head < tail) {
    const k = q[head++], c = k % NN, cx = c % n, cz = (c / n) | 0, d = dist[k] + 1, fk = fl[k], sk = st[k];
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dz) continue;
      const nx = cx + dx, nz = cz + dz;
      if (nx < 0 || nz < 0 || nx >= n || nz >= n) continue;
      for (let l = 0; l < LEVELS; l++) {
        const j = nx + nz * n + l * NN;
        if (dist[j] !== FAR || st[j] === 2) continue;
        const fj = fl[j], up = fk - fj; // the move j -> k (the same rule as NavGrid.next)
        if (Math.abs(up) <= STEP ? sk !== 0 : !(up < 0 && -up <= DROP)) continue;
        if (dx && dz && (!nav.flat(cx + nz * n, fj) || !nav.flat(nx + cz * n, fj))) continue;
        dist[j] = d; q[tail++] = j;
      }
    }
  }
}

// where the next gremlin comes in: a spawn spot far from every Goober (best of a few random picks). Returns [x, z] or null.
function pickSpot(G) {
  const sp = G.map.spawns;
  let best = sp[0], bd = -1;
  for (let k = 0; k < 6; k++) {
    const s = sp[Math.floor(Math.random() * sp.length)];
    let d = 1e9;
    for (const e of G.ents.values()) if (e.alive) d = Math.min(d, Math.hypot(e.x - s.x, e.z - s.z));
    if (d > bd) { bd = d; best = s; }
  }
  const k = G.nav.open(best.x + (Math.random() - 0.5) * 3, best.y + 1, best.z + (Math.random() - 0.5) * 3);
  if (k < 0) return null;
  return G.nav.pos(k); // [x, z, floor height]
}
// A gremlin is on its way: a portal opens where it will appear, so everyone can see it coming. It steps out a second later.
function openPortal(G, type, now, big, api) {
  const at = pickSpot(G); if (!at) return false;
  G.horde.pending.push({ at, when: now + PORTAL_MS, type, big });
  api.cast({ t: 'portal', x: r1(at[0]), y: r1(at[2]), z: r1(at[1]), ms: PORTAL_MS, big });
  return true;
}
// big: 0 = an ordinary gremlin (which may still roll elite), 2 = a mini boss. at = [x, z]. small = a little one from a Splitting gremlin.
function spawnOne(G, type, now, big, at, small = false) {
  const T = HORDE[type], H = G.horde, x = at[0], z = at[1];
  // elites: about 1 in 7 gets something from the gremlin item pool (two things on later waves). Mini bosses always get two or three.
  let aff = 0;
  if (big === 2) aff = rollAffixes(H.wave >= 4 ? 3 : 2);
  else if (!small && Math.random() < ELITE_CHANCE) { big = 1; aff = rollAffixes(H.wave >= 4 && Math.random() < 0.4 ? 2 : 1); }
  const size = GREM_SIZE[big];
  let hp = T.hp * (1 + 0.12 * (H.wave - 1)) * (big === 2 ? 9 : big === 1 ? 1.4 : 1) * (small ? 0.5 : 1);
  if (aff & A.tough) hp *= 2.2;
  hp = Math.round(hp);
  const gy = at.length > 2 && at[2] === at[2] ? at[2] : G.nav.floorAt(x, 1, z);
  const m = {
    mob: true, horde: type, id: G.nextMob++, name: 'a ' + gremName(type, aff, big), x, y: T.fly ? gy + 3 : gy, z, yaw: Math.random() * 6.28,
    r: T.r * size, h: T.h * size, aimY: T.h * size * 0.55, spd: T.spd * (0.9 + Math.random() * 0.2) * (aff & A.swift ? 1.5 : 1) * (big === 2 ? 0.9 : 1) * (1 + Math.min(0.35, 0.015 * Math.max(0, H.wave - 1))), // a touch faster every wave
    hp, maxHp: hp, alive: true, safeUntil: 0, biteAt: now + 600,
    air: false, vx: 0, vy: 0, vz: 0, hopAt: now + 1000 + Math.random() * 1000, fuseAt: 0, spitAt: now + 1200 + Math.random() * 1200, losAt: 0, los: false, boomed: false,
    flank: (Math.random() - 0.5) * 2.4, rush: 1, rushUntil: 0, lungeAt: 0, chargeAt: now + 2500, charge: null, digAt: 0, // (see walk)
    aff, big, dmgK: (aff & A.vicious ? 1.8 : 1) * (big === 2 ? 1.6 : 1), armor: aff & A.armored ? 0.5 : 1, split: false, hurtAt: 0, regenAcc: 0, small,
  };
  G.mobs.push(m);
  if (big === 2 && G.hordeCast) G.hordeCast({ t: 'mboss', id: m.id, name: m.name.slice(2) });
  return m;
}
function nearest(G, m) {
  let best = null, bd = 1e9;
  for (const e of G.ents.values()) {
    if (!e.alive) continue;
    const d = Math.hypot(e.x - m.x, e.z - m.z);
    if (d < bd) { bd = d; best = e; }
  }
  m.near = best; m.nearD = bd;
}

// A boomer goes off: hurts Goobers and other gremlins around it. byId = who gets the credit (0 = it blew itself up).
function boom(G, m, api, byId) {
  const T = HORDE[m.horde], R = (T.boom || 3.6) * (m.big === 2 ? 1.5 : 1), sk = skillOf(G), cy = m.y + 0.5, power = T.boom ? T.dmg : 30; // a Volatile elite of another kind makes a smaller bang
  m.boomed = true;
  api.cast({ t: 'hboom', x: r1(m.x), y: r1(cy), z: r1(m.z), r: R });
  if (api.hole) api.hole(m.x, cy, m.z, R * 0.42, false, 0); // and a crater
  if (api.blastEl) api.blastEl(m.x, cy, m.z, R, m.aff & A.burning ? m.id : -1); // throws water about, shatters ice (a Burning one leaves fire)
  for (const e of [...G.ents.values()]) {
    if (!e.alive) continue;
    const dx = e.x - m.x, dy = e.y + 0.9 - cy, dz = e.z - m.z, d = Math.hypot(dx, dy, dz);
    if (d >= R) continue;
    if (d > 0.8 && G.world.raycast(m.x, cy, m.z, dx / d, dy / d, dz / d, d - 0.5)) continue; // behind cover
    api.damage(e, m.id, power * m.dmgK * Math.pow(1 - d / R, 0.8) * sk.dmg * (byId ? 0.5 : 1), -4); // a shot-down boomer hurts less
  }
  for (const o of G.mobs) {
    if (o === m || !o.alive) continue;
    const d = Math.hypot(o.x - m.x, o.y + o.h * 0.5 - cy, o.z - m.z);
    if (d < R) hurtMob(G, o, byId || m.id, 80 * Math.pow(1 - d / R, 0.8), -4, api);
  }
}

// walk one step along the shared route map (or straight at the target when right next to it).
// Close to its target a gremlin swings out to one side (its own `flank` angle), so a pack surrounds you instead of queueing.
// One that has no way to reach its target digs: through what is in front of it, or straight down when its target is below.
function walk(G, m, tgt, dt, i, now) {
  const H = G.horde, nav = G.nav, dist = H.dist, mobs = G.mobs, nb = H.nb2 || (H.nb2 = []);
  let wx = 0, wz = 0;
  const k = nav.nodeAt(m.x, m.y, m.z), here = k >= 0 ? dist[k] : FAR;
  const d = tgt ? Math.hypot(tgt.x - m.x, tgt.z - m.z) : 1e9, dy = tgt ? tgt.y - m.y : 0;
  if (tgt && (here <= 1 || here === FAR) && Math.abs(dy) < 2.5) {
    if (d > m.r + 0.5) { wx = (tgt.x - m.x) / d; wz = (tgt.z - m.z) / d; }
  } else if (here !== FAR) { // step to the neighbouring node that is closest to a Goober
    let bd = here, bj = -1;
    nav.next(k, nb);
    for (let t = 0; t < nb.length; t += 2) { const j = nb[t]; if (dist[j] < bd) { bd = dist[j]; bj = j; } }
    if (bj >= 0) {
      const p = nav.pos(bj), dx = p[0] - m.x, dz = p[1] - m.z, l = Math.hypot(dx, dz) || 1;
      wx = dx / l; wz = dz / l;
    }
  } else if (tgt && d < 40) { wx = (tgt.x - m.x) / (d || 1); wz = (tgt.z - m.z) / (d || 1); } // no route: head straight for them and dig
  if (tgt && d < 12 && d > 2.2 && Math.abs(dy) < 2.5 && here !== FAR) { // flank
    const a = m.flank * Math.min(1, (d - 2.2) / 8), c = Math.cos(a), s2 = Math.sin(a);
    [wx, wz] = [wx * c - wz * s2, wx * s2 + wz * c];
  }
  [wx, wz] = spread(mobs, m, i, wx, wz);
  const x0 = m.x, z0 = m.z;
  steer(G, m, wx, wz, dt, false);
  if (here === FAR && tgt && d < 40 && (m.horde === 0 || m.horde === 1)) dig(G, m, tgt, d, dy, now, Math.hypot(m.x - x0, m.z - z0) < 0.02 * m.spd);
}
// a gremlin with no way through makes one (plain and big gremlins only, and only so many holes a second for the whole horde)
function dig(G, m, tgt, d, dy, now, stuck) {
  const H = G.horde;
  if (now < m.digAt || !G.horde.api || !G.horde.api.carve) return;
  H.digTokens = Math.min(DIG.per, (H.digTokens ?? DIG.per) + (now - (H.digT || now)) / 1000 * DIG.per); H.digT = now;
  if (H.digTokens < 1) return;
  let c = null, w = Math.max(0.55, m.r * 1.1);
  if (dy < -2 && d < 3) c = { x0: m.x - w, y0: m.y - 1.6, z0: m.z - w, x1: m.x + w, y1: m.y + 0.2, z1: m.z + w }; // they are below: dig down
  else if (stuck) { const cx = m.x - Math.sin(m.yaw) * (m.r + 0.5), cz = m.z - Math.cos(m.yaw) * (m.r + 0.5); c = { x0: cx - w, y0: m.y + 0.15, z0: cz - w, x1: cx + w, y1: m.y + m.h + 0.4, z1: cz + w }; }
  if (!c) return;
  m.digAt = now + DIG.every;
  if (H.api.carve(c)) H.digTokens--;
}
// move a walking gremlin (wish direction wx, wz) and keep it on the floor: it walks up steps and falls down holes
function steer(G, m, wx, wz, dt, loose) {
  const nav = G.nav, l = Math.hypot(wx, wz);
  if (l > 1) { wx /= l; wz /= l; }
  if (l > 0.05) {
    const step = m.spd * (m.slowK || 1) * (m.rush || 1) * dt, nx = m.x + wx * step, nz = m.z + wz * step;
    // may it go there? a clear floor no higher than a step, or anywhere lower (it drops)
    const ok = (x, z) => { const c = nav.cellOf(x, z); if (c < 0) return false; for (let L = 0; L < LEVELS; L++) { const j = c + L * nav.N, f = nav.floor[j]; if (nav.state[j] === 2) continue; if (f - m.y <= STEP && (nav.state[j] === 0 || f < m.y - 0.7)) return true; } return false; };
    if (loose || ok(nx, m.z)) m.x = nx;
    if (loose || ok(m.x, nz)) m.z = nz;
    m.yaw = Math.atan2(-wx, -wz);
  }
  fall(G, m, dt);
}
// stand on the floor, or fall to it
function fall(G, m, dt) {
  const f = G.nav.floorAt(m.x, m.y, m.z);
  if (f < m.y - 0.05) { m.vy = (m.vy || 0) - HOP_GRAV * dt; m.y = Math.max(f, m.y + m.vy * dt); if (m.y === f) m.vy = 0; }
  else { m.y = f; m.vy = 0; }
}
// don't stand inside each other
function spread(mobs, m, i, wx, wz) {
  for (let j = 0; j < mobs.length; j++) {
    if (j === i) continue;
    const o = mobs[j];
    if (!o.alive || Math.abs(o.y - m.y) > 2) continue;
    const dx = m.x - o.x, dz = m.z - o.z, need = m.r + o.r, d2 = dx * dx + dz * dz;
    if (d2 >= need * need || d2 < 1e-6) continue;
    const d = Math.sqrt(d2), push = (need - d) / need;
    wx += dx / d * push * 1.5; wz += dz / d * push * 1.5;
  }
  return [wx, wz];
}

// bats: fly straight at the target; when something is in the way, climb over it
function fly(G, m, tgt, dt, i) {
  if (!tgt) return;
  const W = G.world, ax = tgt.x - m.x, ay = tgt.y + 1.2 - (m.y + 0.4), az = tgt.z - m.z, d = Math.hypot(ax, ay, az);
  if (d < 0.9) return;
  // its target is down below (in a tunnel or a room) and it cannot fly straight there: follow the walkers' route, low down
  if (ay < -2.5 && (m.blockedAt || 0) > Date.now() - 1500) {
    const nav = G.nav, H = G.horde, nb = H.nb2 || (H.nb2 = []), k = nav.nodeAt(m.x, m.y, m.z);
    if (k >= 0 && H.dist[k] !== FAR) {
      let bd = H.dist[k], bj = -1;
      nav.next(k, nb);
      for (let t = 0; t < nb.length; t += 2) if (H.dist[nb[t]] < bd) { bd = H.dist[nb[t]]; bj = nb[t]; }
      if (bj >= 0) {
        const p = nav.pos(bj), dx = p[0] - m.x, dz = p[1] - m.z, l = Math.hypot(dx, dz) || 1, step = m.spd * (m.slowK || 1) * dt;
        m.x += dx / l * step; m.z += dz / l * step; m.y += (p[2] + 1.3 - m.y) * Math.min(1, dt * 4); m.yaw = Math.atan2(-dx, -dz);
        return;
      }
    }
  }
  let dx = ax / d, dy = ay / d, dz = az / d;
  const hit = W.raycast(m.x, m.y + 0.4, m.z, dx, dy, dz, Math.min(d, 2.2));
  if (hit && hit.t < d - 0.5) {
    m.blockedAt = Date.now();
    if (hit.ny < -0.5) { dy = -0.2; } // under a roof: keep going sideways
    else { dx *= 0.15; dz *= 0.15; dy = 1; }
    const l = Math.hypot(dx, dy, dz); dx /= l; dy /= l; dz /= l;
  }
  const [sx, sz] = spread(G.mobs, m, i, 0, 0), step = m.spd * (m.slowK || 1) * (m.rush || 1) * dt;
  m.x += (dx + sx * 0.5) * step; m.y += dy * step; m.z += (dz + sz * 0.5) * step;
  m.y = Math.max(G.nav.floorAt(m.x, m.y, m.z) + 0.8, Math.min(70, m.y));
  m.yaw = Math.atan2(-ax, -az);
}

// hoppers: walk like the others, but every so often leap at the target, even up on to a roof
function hop(G, m, tgt, dt, now, i) {
  const W = G.world, nav = G.nav;
  if (m.air) {
    m.vy -= HOP_GRAV * dt;
    const sp = Math.hypot(m.vx, m.vy, m.vz), len = sp * dt;
    const hit = len > 1e-4 ? W.raycast(m.x, m.y + 0.05, m.z, m.vx / sp, m.vy / sp, m.vz / sp, len) : null;
    if (!hit) { m.x += m.vx * dt; m.y += m.vy * dt; m.z += m.vz * dt; }
    else if (hit.ny > 0.5) { m.x = hit.x; m.y = hit.y + 0.001; m.z = hit.z; m.air = false; m.vx = m.vy = m.vz = 0; m.hopAt = now + HOP_EVERY * (0.7 + Math.random() * 0.6); }
    else { // bumped a wall or a ceiling: drop straight down from here
      m.x = hit.x + hit.nx * 0.3; m.y = hit.y + hit.ny * 0.3 - 0.05; m.z = hit.z + hit.nz * 0.3;
      m.vx = m.vz = 0; if (m.vy > 0) m.vy = 0;
    }
    const lim = W.half - 1;
    m.x = Math.max(-lim, Math.min(lim, m.x)); m.z = Math.max(-lim, Math.min(lim, m.z));
    const fl = W.floorAt(m.x, m.y + 0.3, m.z);
    if (m.y < fl) { m.y = fl; m.air = false; m.vx = m.vy = m.vz = 0; }
    return;
  }
  const k = nav.nodeAt(m.x, m.y, m.z), perched = k < 0 || m.y > nav.floor[k] + 0.3 || nav.state[k] === 2; // on a roof or a prop: can only leap from here
  const up = tgt ? tgt.y - m.y : 0;
  if (tgt && now >= m.hopAt && up > -3 && (perched || (m.nearD < HOP_RANGE && (m.nearD > 3.5 || up > 1.2)))) { // (not at someone far below it: it walks down to them)
    const lead = Math.min(0.8, Math.hypot(tgt.x - m.x, tgt.z - m.z) / 14), dx = tgt.x + (tgt.hvx || 0) * lead - m.x, dz = tgt.z + (tgt.hvz || 0) * lead - m.z, d = Math.hypot(dx, dz) || 1, reach = Math.min(d, HOP_RANGE); // aims where you are going
    const T = 0.5 + reach / 14, dy = d <= HOP_RANGE ? Math.max(-12, Math.min(14, up)) : 0;
    m.vx = dx / d * reach / T; m.vz = dz / d * reach / T; m.vy = Math.min(19, (dy + 0.5 * HOP_GRAV * T * T) / T);
    m.air = true; m.yaw = Math.atan2(-dx, -dz);
    return;
  }
  if (!perched) walk(G, m, tgt, dt, i, now);
}

function spitAt(G, m, tgt, api) {
  const H = G.horde, ox = m.x, oy = m.y + 0.8, oz = m.z, d0 = Math.hypot(tgt.x - ox, tgt.z - oz), lead = d0 / SPIT.speed * 0.8; // aims where you will be
  const dx = tgt.x + (tgt.hvx || 0) * lead - ox, dy = tgt.y + 1 - oy, dz = tgt.z + (tgt.hvz || 0) * lead - oz, d = Math.hypot(dx, dy, dz) || 1;
  const T = d / SPIT.speed, s = { id: H.nextSpit++, by: m.id, dmgK: m.dmgK, aff: m.aff, x: ox, y: oy, z: oz, vx: dx / T, vy: dy / T + 0.5 * SPIT.grav * T, vz: dz / T, t: 0 };
  H.spits.push(s);
  api.cast({ t: 'spit', id: s.id, o: [r1(ox), r1(oy), r1(oz)], v: [r1(s.vx), r1(s.vy), r1(s.vz)] });
}
function stepSpits(G, dt, api) {
  const H = G.horde, W = G.world, sk = skillOf(G);
  for (let i = H.spits.length - 1; i >= 0; i--) {
    const s = H.spits[i];
    s.t += dt; s.vy -= SPIT.grav * dt;
    const sp = Math.hypot(s.vx, s.vy, s.vz), len = sp * dt, hit = W.raycast(s.x, s.y, s.z, s.vx / sp, s.vy / sp, s.vz / sp, len);
    let done = s.t > SPIT.life || !!hit, who = null;
    if (hit) { s.x = hit.x; s.y = hit.y; s.z = hit.z; if (api.chip && hit.s >= 0) api.chip(hit.x - hit.nx * 0.1, hit.y - hit.ny * 0.1, hit.z - hit.nz * 0.1, 45 * s.dmgK); } // acid eats into what it hits
    else { s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt; }
    for (const e of G.ents.values()) {
      if (!e.alive) continue;
      if (Math.abs(e.x - s.x) < SPIT_HIT && Math.abs(e.z - s.z) < SPIT_HIT && s.y > e.y - 0.15 && s.y < e.y + (e.duck ? 1.1 : 1.8) + 0.15) { who = e; break; }
    }
    if (who) { done = true; api.damage(who, s.by, HORDE[5].dmg * s.dmgK * sk.dmg, -3); if (s.aff) touch(G, s, who, Date.now(), api); }
    if (done) { H.spits.splice(i, 1); api.cast({ t: 'splat', id: s.id, x: r1(s.x), y: r1(s.y), z: r1(s.z) }); }
  }
}

// A launched gremlin flies (and falls); whatever it hits hard enough breaks, and it gets hurt (credited to whoever threw it)
function flung(G, m, dt, now, api) {
  const v = m.kv, W = G.world;
  v[1] -= HOP_GRAV * dt;
  const sp = Math.hypot(v[0], v[1], v[2]), len = sp * dt;
  const h = len > 1e-4 ? W.raycast(m.x, m.y + m.h * 0.5, m.z, v[0] / sp, v[1] / sp, v[2] / sp, len + m.r) : null;
  if (h && h.s >= 0 && sp > 11 && api.carve) { // through it
    api.carve({ x0: h.x - 0.9, y0: h.y - 0.9, z0: h.z - 0.9, x1: h.x + 0.9, y1: h.y + 0.9, z1: h.z + 0.9 });
    hurtMob(G, m, m.kBy, 10 + sp * 0.9, -14, api);
    v[0] *= 0.75; v[1] *= 0.75; v[2] *= 0.75;
  } else if (h) { // stopped by it (the ground, or too slow)
    if (h.ny > 0.5) { if (v[1] < -14 && api.hole) { api.hole(h.x, h.y, h.z, 1.1, false, 0); hurtMob(G, m, m.kBy, 8 - v[1] * 0.8, -14, api); } m.kv = null; m.y = h.y; m.vy = 0; return; }
    v[0] = v[2] = 0;
  }
  m.x += v[0] * dt; m.y += v[1] * dt; m.z += v[2] * dt;
  const lim = W.half - 1; m.x = Math.max(-lim, Math.min(lim, m.x)); m.z = Math.max(-lim, Math.min(lim, m.z));
  const fl = W.floorAt(m.x, m.y + 0.5, m.z);
  if (m.y <= fl && v[1] <= 0) { m.y = fl; m.kv = null; }
  if (now > m.kUntil + 1500) m.kv = null; // (never fly forever)
}
// Big gremlins charge: they stop, rear up for a moment (gact), then barrel straight at you, smashing through walls.
// Returns true while busy with a charge.
function brute(G, m, tgt, dt, now, api, sk) {
  const c = m.charge;
  if (!c) {
    if (!tgt || now < m.chargeAt || m.nearD > BRUTE.range || m.nearD < 3.5 || Math.abs(tgt.y - m.y) > 2.5) return false;
    const d = m.nearD || 1;
    m.charge = { at: now + BRUTE.wind, end: now + BRUTE.wind + BRUTE.dur, dx: (tgt.x - m.x) / d, dz: (tgt.z - m.z) / d, hit: false };
    m.chargeAt = now + BRUTE.cd * (0.8 + Math.random() * 0.4); m.yaw = Math.atan2(-(tgt.x - m.x), -(tgt.z - m.z));
    api.cast({ t: 'gact', id: m.id, k: 'bcharge', ms: BRUTE.wind, x: r1(m.x), z: r1(m.z) });
    return true;
  }
  if (now < c.at) return true; // rearing up
  if (now >= c.end) { m.charge = null; return false; }
  const step = m.spd * BRUTE.mul * (m.slowK || 1) * dt, lim = G.world.half - 1;
  m.x = Math.max(-lim, Math.min(lim, m.x + c.dx * step)); m.z = Math.max(-lim, Math.min(lim, m.z + c.dz * step));
  if (api.carve && now >= (m.smashAt || 0)) { m.smashAt = now + 180; const cx = m.x + c.dx * (m.r + 0.4), cz = m.z + c.dz * (m.r + 0.4); api.carve({ x0: cx - 1, y0: m.y + 0.3, z0: cz - 1, x1: cx + 1, y1: m.y + m.h + 0.2, z1: cz + 1 }); }
  fall(G, m, dt);
  for (const e of G.ents.values()) if (!c.hit && e.alive && now >= e.safeUntil && Math.hypot(e.x - m.x, e.z - m.z) < m.r + 0.9 && Math.abs(e.y - m.y) < 2) { c.hit = true; api.damage(e, m.id, 34 * m.dmgK * sk.dmg, -2); if (m.aff) touch(G, m, e, now, api); if (api.knock) api.knock(e, c.dx * 22, 8, c.dz * 22, m.id); } // and sends them flying
  return true;
}

// api: { cast, damage, scores }
export function updateHorde(G, dt, now, live, api) {
  G.hordeCast = api.cast;
  const H = G.horde, nav = G.nav, sk = skillOf(G);
  // boomers that were bonked go off (this can set off their neighbours, which then go off next tick)
  const goesBoom = m => HORDE[m.horde].boom || (m.aff & A.volatile);
  for (const m of [...G.mobs]) {
    if (m.alive || m.horde === undefined) continue;
    if (!m.boomed && goesBoom(m)) boom(G, m, api, m.killer || 0);
    if ((m.aff & A.splitter) && !m.split && m.killer) { m.split = true; for (const dx of [-0.7, 0.7]) spawnOne(G, m.horde === 1 ? 0 : m.horde, now, 0, [m.x + dx, m.z + dx * 0.5], true); } // Splitting: two little ones pop out
  }
  if (G.mobs.some(m => !m.alive && m.horde !== undefined)) G.mobs = G.mobs.filter(m => m.alive || m.horde === undefined || (goesBoom(m) && !m.boomed));
  const mobs = G.mobs;
  if (!live) return;

  // waves: when the last gremlin of a wave is bonked, the next (bigger) wave is on its way
  for (let i = H.pending.length - 1; i >= 0; i--) { const p = H.pending[i]; if (now >= p.when) { H.pending.splice(i, 1); spawnOne(G, p.type, now, p.big, p.at); } } // portals that are due
  const grems = mobs.reduce((n, m) => n + (m.horde !== undefined ? 1 : 0), 0); // (giants in the final round do not count)
  if (!H.toSpawn && !grems && !H.pending.length) {
    if (!H.nextWaveAt) H.nextWaveAt = now + WAVE_GAP;
    else if (now >= H.nextWaveAt) {
      H.wave++; H.nextWaveAt = 0; G.waveNo = H.wave;
      H.total = H.toSpawn = waveSize(G, H.wave);
      H.brutes = H.wave >= HORDE[1].from ? Math.min(6, Math.floor(H.wave / 2)) : 0;
      H.minis = H.wave >= 2 ? 1 + Math.floor((H.wave - 2) / 3) : 0; // a mini boss from wave 2, two from wave 5, three from wave 8
      api.cast({ t: 'wave', n: H.wave, total: H.total, minis: H.minis });
    }
  }
  if (H.minis && H.toSpawn <= H.total * 0.6 && now >= H.spawnAt) { // mini bosses turn up once the wave is under way
    if (openPortal(G, MINI_KINDS[Math.floor(Math.random() * MINI_KINDS.length)], now, 2, api)) { H.minis--; H.spawnAt = now + SPAWN_EVERY; }
  }
  if (H.toSpawn && now >= H.spawnAt && grems + H.pending.length < maxAlive(H.wave) * (G.ffa ? 0.6 : 1)) {
    H.spawnAt = now + SPAWN_EVERY;
    let type = pickType(H.wave);
    if (H.brutes && Math.random() < H.brutes / H.toSpawn + 0.05) { type = 1; H.brutes--; }
    if (openPortal(G, type, now, 0, api)) H.toSpawn--;
  }

  // (H.nav was never set before, so this rebuilt the whole route map every tick, 30 times a second: half the server's work in the final)
  if (now >= H.flowAt || H.nav !== nav) { H.flowAt = now + FLOW_EVERY; H.nav = nav; buildFlow(G); }
  const shock = now >= H.shockAt; if (shock) H.shockAt = now + 500; // Shocking elites zap twice a second

  H.api = api;
  for (let i = 0; i < mobs.length; i++) {
    const m = mobs[i], T = HORDE[m.horde];
    if (!m.alive || m.horde === undefined) continue; // (giants in the final round are moved by the monster code)
    nearest(G, m);
    const tgt = m.near, dyT = tgt ? tgt.y - m.y : 0;
    if (m.rushUntil && now >= m.rushUntil) { m.rush = 1; m.rushUntil = 0; }
    if (m.horde === 1 && brute(G, m, tgt, dt, now, api, sk)) continue; // a brute in the middle of a charge
    if ((m.aff & A.regen) && m.hp < m.maxHp && now - (m.hurtAt || 0) > 2500) { m.regenAcc += m.maxHp * 0.08 * dt; if (m.regenAcc >= 1) { const n = Math.floor(m.regenAcc); m.regenAcc -= n; m.hp = Math.min(m.maxHp, m.hp + n); } }
    if ((m.aff & A.shocking) && shock) for (const e of G.ents.values()) if (e.alive && now >= e.safeUntil && Math.hypot(e.x - m.x, e.y - m.y, e.z - m.z) < m.r + 3) api.damage(e, m.id, 4 * m.dmgK * sk.dmg * api.zapped(e, m.id), -7);
    if (m.aff) elementSteps(G, m, now, api, 1); // Burning / Frosty / Shocking elites leave fire or ice behind, or electrify water
    if (now < (m.frozenUntil || 0)) continue; // frozen solid: it cannot move, bite or spit
    if (m.kv) { flung(G, m, dt, now, api); continue; } // launched (rammed, flung by a Bonk Wave): flying, not walking

    if (T.boom) {
      if (m.fuseAt) { if (now >= m.fuseAt) { m.alive = false; boom(G, m, api, 0); } continue; } // fuse lit: it stands still, then bang
      if (tgt && m.nearD < 2.3 && Math.abs(dyT) < 2.5 && now >= tgt.safeUntil) { m.fuseAt = now + FUSE; continue; }
      // a wall between it and someone close: it goes up against the wall and blows it open
      if (tgt && m.nearD < 8 && now >= m.losAt) {
        m.losAt = now + 300;
        const dx = tgt.x - m.x, dy = tgt.y + 0.8 - (m.y + 0.6), dz = tgt.z - m.z, d = Math.hypot(dx, dy, dz) || 1, h = G.world.raycast(m.x, m.y + 0.6, m.z, dx / d, dy / d, dz / d, d);
        if (h && h.s >= 0 && h.t < 1.1) { m.fuseAt = now + FUSE; continue; }
      }
      walk(G, m, tgt, dt, i, now);
      continue;
    }
    if (T.spit) {
      if (tgt && now >= m.losAt) { // can it see its target? (checked a few times a second, not every tick)
        m.losAt = now + 300;
        const ox = m.x, oy = m.y + 0.8, oz = m.z, dx = tgt.x - ox, dy = tgt.y + 1 - oy, dz = tgt.z - oz, d = Math.hypot(dx, dy, dz) || 1;
        m.los = d < SPIT_RANGE && !G.world.raycast(ox, oy, oz, dx / d, dy / d, dz / d, d - 0.5);
      }
      if (tgt && m.los) {
        m.yaw = Math.atan2(-(tgt.x - m.x), -(tgt.z - m.z));
        if (now >= m.spitAt && now >= tgt.safeUntil) { m.spitAt = now + SPIT_EVERY * (0.8 + Math.random() * 0.4); spitAt(G, m, tgt, api); }
        if (m.nearD < 6) { const d = m.nearD || 1; steer(G, m, -(tgt.x - m.x) / d, -(tgt.z - m.z) / d, dt * 0.8, false); m.yaw = Math.atan2(-(tgt.x - m.x), -(tgt.z - m.z)); } // too close: back off while spitting
      } else walk(G, m, tgt, dt, i, now);
      continue;
    }
    if (tgt && !m.rushUntil && now >= m.lungeAt && m.nearD < LUNGE.range && m.nearD > 1.2 && Math.abs(dyT) < 1.5 && (m.horde === 0 || T.fly)) { m.rush = T.fly ? 1.7 : LUNGE.mul; m.rushUntil = now + LUNGE.ms * (T.fly ? 2 : 1); m.lungeAt = now + LUNGE.cd * (0.7 + Math.random() * 0.6); } // a quick lunge (bats: a swoop)
    if (T.fly) fly(G, m, tgt, dt, i);
    else if (T.hop) hop(G, m, tgt, dt, now, i);
    else walk(G, m, tgt, dt, i, now);
    // chomp
    if (tgt && now >= m.biteAt && m.nearD < m.r + 0.95 && now >= tgt.safeUntil && (T.fly ? Math.abs(tgt.y + 0.9 - m.y) < 1.5 : Math.abs(dyT) < 2)) {
      m.biteAt = now + BITE_EVERY;
      api.damage(tgt, m.id, T.dmg * m.dmgK * sk.dmg, -2);
      if (m.aff) touch(G, m, tgt, now, api);
    }
  }
  const lim = G.world.half - 1;
  for (const m of mobs) if (m.horde !== undefined) { m.x = Math.max(-lim, Math.min(lim, m.x)); m.z = Math.max(-lim, Math.min(lim, m.z)); }
  if (H.spits.length) stepSpits(G, dt, api);
  if (G.scoreDirty && now - (G.scoreAt || 0) > 1000) { G.scoreDirty = false; G.scoreAt = now; api.cast(api.scores()); }
}

// The horde part of the regular update sent to players: one short line per gremlin, plus the wave counter.
// line = [id, kind, x, y, z, facing, health, state] (state 1 = a boomer with its fuse lit, 2 = a hopper in the air)
export function hordeSnap(G) {
  const H = G.horde, alive = G.mobs.filter(m => m.alive && m.horde !== undefined);
  // line = [..., state, item mask, size] (size 0 plain, 1 elite, 2 mini boss); the last two are left off for plain gremlins
  return { h: alive.map(m => { const l = [m.id, m.horde, r1(m.x), r1(m.y), r1(m.z), r1(m.yaw), m.hp, m.fuseAt ? 1 : m.air ? 2 : 0]; if (m.aff || m.big || m.small) l.push(m.aff, m.small ? 3 : m.big); return l; }), hw: [H.wave, H.toSpawn + H.pending.length + alive.length, H.total] };
}
