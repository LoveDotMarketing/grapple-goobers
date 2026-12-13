// The horde: lots of simple gremlins that run at the nearest Goober and bite.
// They are cheap on purpose. Nobody works out their own path: once in a while the server works out
// "how many steps to the nearest Goober" for every square of the map (one shared route map), and every
// gremlin just walks downhill on it.
import { HORDE } from '../shared/constants.js';
import { SKILLS } from './bots.js';

export const HORDE_MAX_ALIVE = 40; // gremlins on the map at once
const FLOW_EVERY = 400, SPAWN_EVERY = 350, WAVE_GAP = 4000, BITE_EVERY = 900, FAR = 65535;

const skillOf = G => SKILLS[G.settings.skill] || SKILLS.normal;
const fighters = G => { let n = 0; for (const e of G.ents.values()) if (e.ws || e.bot) n++; return Math.max(1, n); };

export function startHorde(G, now) {
  G.horde = { wave: 0, total: 0, toSpawn: 0, brutes: 0, spawnAt: 0, nextWaveAt: G.warmUntil, flowAt: 0, dist: null, nav: null, q: null, snap: 0 };
}

// how many gremlins a wave has: more each wave, and more when more Goobers are fighting
const waveSize = (G, wave) => Math.min(120, Math.round((8 + wave * 4) * (0.6 + 0.4 * fighters(G))));

function buildFlow(G) {
  const H = G.horde, nav = G.nav, n = nav.n, bl = nav.blocked;
  if (H.nav !== nav) { H.nav = nav; H.dist = new Uint16Array(n * n); H.q = new Int32Array(n * n); }
  const dist = H.dist, q = H.q;
  dist.fill(FAR);
  let head = 0, tail = 0;
  for (const e of G.ents.values()) {
    if (!e.alive) continue;
    const c = nav.open(e.x, e.z);
    if (c >= 0 && dist[c] === FAR) { dist[c] = 0; q[tail++] = c; }
  }
  while (head < tail) {
    const c = q[head++], cx = c % n, cz = (c / n) | 0, d = dist[c] + 1;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dz) continue;
      const nx = cx + dx, nz = cz + dz;
      if (nx < 0 || nz < 0 || nx >= n || nz >= n) continue;
      const ni = nx + nz * n;
      if (bl[ni] || dist[ni] !== FAR) continue;
      if (dx && dz && (bl[nx + cz * n] || bl[cx + nz * n])) continue; // no squeezing diagonally past corners
      dist[ni] = d; q[tail++] = ni;
    }
  }
}

function spawnOne(G, type, now) {
  const T = HORDE[type], H = G.horde, sp = G.map.spawns;
  // a spawn spot far from every Goober (best of a few random picks)
  let best = sp[0], bd = -1;
  for (let k = 0; k < 6; k++) {
    const s = sp[Math.floor(Math.random() * sp.length)];
    let d = 1e9;
    for (const e of G.ents.values()) if (e.alive) d = Math.min(d, Math.hypot(e.x - s.x, e.z - s.z));
    if (d > bd) { bd = d; best = s; }
  }
  const c = G.nav.open(best.x + (Math.random() - 0.5) * 3, best.z + (Math.random() - 0.5) * 3);
  if (c < 0) return false;
  const n = G.nav.n, x = (c % n) + 0.5 - G.nav.half, z = ((c / n) | 0) + 0.5 - G.nav.half;
  const hp = Math.round(T.hp * (1 + 0.12 * (H.wave - 1)));
  G.mobs.push({
    mob: true, horde: type, id: G.nextMob++, name: 'a ' + T.name, x, y: G.world.groundH(x, z), z, yaw: Math.random() * 6.28,
    r: T.r, h: T.h, aimY: T.h * 0.55, spd: T.spd * (0.9 + Math.random() * 0.2), hp, maxHp: hp, alive: true, safeUntil: 0, biteAt: now + 600,
  });
  return true;
}

function nearest(G, m, now) {
  let best = null, bd = 1e9;
  for (const e of G.ents.values()) {
    if (!e.alive) continue;
    const d = Math.hypot(e.x - m.x, e.z - m.z);
    if (d < bd) { bd = d; best = e; }
  }
  m.near = best; m.nearD = bd;
}

// api: { cast, damage, scores }
export function updateHorde(G, dt, now, live, api) {
  const H = G.horde, nav = G.nav, n = nav.n, half = nav.half, bl = nav.blocked, sk = skillOf(G);
  if (G.mobs.some(m => !m.alive)) G.mobs = G.mobs.filter(m => m.alive);
  const mobs = G.mobs;
  if (!live) return;

  // waves: when the last gremlin of a wave is bonked, the next (bigger) wave is on its way
  if (!H.toSpawn && !mobs.length) {
    if (!H.nextWaveAt) H.nextWaveAt = now + WAVE_GAP;
    else if (now >= H.nextWaveAt) {
      H.wave++; H.nextWaveAt = 0;
      H.total = H.toSpawn = waveSize(G, H.wave);
      H.brutes = H.wave >= 2 ? Math.min(6, Math.floor(H.wave / 2)) : 0;
      api.cast({ t: 'wave', n: H.wave, total: H.total });
    }
  }
  if (H.toSpawn && now >= H.spawnAt && mobs.length < HORDE_MAX_ALIVE) {
    H.spawnAt = now + SPAWN_EVERY;
    let type = 0;
    if (H.brutes && Math.random() < H.brutes / H.toSpawn + 0.05) { type = 1; H.brutes--; }
    if (spawnOne(G, type, now)) H.toSpawn--;
  }

  if (now >= H.flowAt || H.nav !== nav) { H.flowAt = now + FLOW_EVERY; buildFlow(G); }
  const dist = H.dist;

  for (let i = 0; i < mobs.length; i++) {
    const m = mobs[i], T = HORDE[m.horde];
    nearest(G, m, now);
    const tgt = m.near;
    let wx = 0, wz = 0;
    const cx = Math.floor(m.x + half), cz = Math.floor(m.z + half), c = cx + cz * n;
    const here = cx >= 0 && cz >= 0 && cx < n && cz < n ? dist[c] : FAR;
    if (tgt && (here <= 1 || here === FAR)) { // next to its target (or lost): just run straight at it
      const dx = tgt.x - m.x, dz = tgt.z - m.z, d = Math.hypot(dx, dz);
      if (d > m.r + 0.5) { wx = dx / d; wz = dz / d; }
    } else if (here !== FAR) { // step to the neighbour square that is closest to a Goober
      let bd = here, bx = 0, bz = 0;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dz) continue;
        const nx = cx + dx, nz = cz + dz;
        if (nx < 0 || nz < 0 || nx >= n || nz >= n) continue;
        const ni = nx + nz * n;
        if (dist[ni] >= bd) continue;
        if (dx && dz && (bl[nx + cz * n] || bl[cx + nz * n])) continue;
        bd = dist[ni]; bx = dx; bz = dz;
      }
      if (bx || bz) {
        const tx = cx + bx + 0.5 - half, tz = cz + bz + 0.5 - half, dx = tx - m.x, dz = tz - m.z, d = Math.hypot(dx, dz) || 1;
        wx = dx / d; wz = dz / d;
      }
    }
    // don't stand inside each other
    for (let j = 0; j < mobs.length; j++) {
      if (j === i) continue;
      const o = mobs[j], dx = m.x - o.x, dz = m.z - o.z, need = m.r + o.r, d2 = dx * dx + dz * dz;
      if (d2 >= need * need || d2 < 1e-6) continue;
      const d = Math.sqrt(d2), push = (need - d) / need;
      wx += dx / d * push * 1.5; wz += dz / d * push * 1.5;
    }
    const l = Math.hypot(wx, wz);
    if (l > 1) { wx /= l; wz /= l; }
    if (l > 0.05) {
      const step = m.spd * dt, nx = m.x + wx * step, nz = m.z + wz * step;
      const free = (x, z) => { const ix = Math.floor(x + half), iz = Math.floor(z + half); return ix >= 0 && iz >= 0 && ix < n && iz < n && !bl[ix + iz * n]; };
      if (here === FAR || free(nx, m.z)) m.x = nx;
      if (here === FAR || free(m.x, nz)) m.z = nz;
      const lim = G.world.half - 1;
      m.x = Math.max(-lim, Math.min(lim, m.x)); m.z = Math.max(-lim, Math.min(lim, m.z));
      m.yaw = Math.atan2(-wx, -wz);
    }
    m.y = G.world.groundH(m.x, m.z);
    // chomp
    if (tgt && now >= m.biteAt && m.nearD < m.r + 0.95 && Math.abs(tgt.y - m.y) < 2 && now >= tgt.safeUntil) {
      m.biteAt = now + BITE_EVERY;
      api.damage(tgt, m.id, T.dmg * sk.dmg, -2);
    }
  }
  if (G.scoreDirty && now - (G.scoreAt || 0) > 1000) { G.scoreDirty = false; G.scoreAt = now; api.cast(api.scores()); }
}

const r1 = v => Math.round(v * 10) / 10;
// The horde part of the regular update sent to players: one short line per gremlin, plus the wave counter.
export function hordeSnap(G) {
  const H = G.horde;
  return { h: G.mobs.filter(m => m.alive).map(m => [m.id, m.horde, r1(m.x), r1(m.z), r1(m.yaw), m.hp]), hw: [H.wave, H.toSpawn + G.mobs.length, H.total] };
}
