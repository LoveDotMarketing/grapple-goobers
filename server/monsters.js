// Monsters: the giant boss of a monster round, and the mini monsters that crash a normal round.
// A giant stomps along the streets towards the nearest player and zaps with laser eyes.
// Minis scurry around the ground after players and give little zaps.
import { PLOT, ROAD } from '../shared/mapgen.js';
import { MONSTERS, MINI_SCALE, SIZES, GREM_AFFIX, affixBit, affixList } from '../shared/constants.js';

const A = Object.fromEntries(GREM_AFFIX.map(a => [a.key, affixBit(a.key)]));
// What an elite's (or a giant's) attack does on top of its damage: Burning sets its victim on fire, Frosty chills it.
// m = the attacker (or its spit blob); needs aff, dmgK and id (or by).
export function touch(G, m, e, now, api) {
  if (m.aff & A.burning) { e.burnUntil = now + 3000; e.burnDps = 6 * (m.dmgK || 1); e.burnBy = m.by || m.id; e.burnAcc = e.burnAcc || 0; api.cast({ t: 'status', id: e.id, k: 'burn', ms: 3000 }); }
  if (m.aff & A.frosty) { e.chillUntil = now + 2500; api.cast({ t: 'status', id: e.id, k: 'chill', ms: 2500 }); }
}
// n different random things from the gremlins' item pool, as a bit mask
export function rollAffixes(n) {
  let mask = 0;
  for (let k = 0; k < 30 && n > 0; k++) { const bit = 1 << Math.floor(Math.random() * GREM_AFFIX.length); if (!(mask & bit)) { mask |= bit; n--; } }
  return mask;
}
import { SKILLS } from './bots.js';

// laser settings: how far it reaches, warm-up, burn time and rest (ms), and damage per second at full difficulty
const BOSS_LASER = { range: 55, charge: 1300, fire: 1600, cool: 2600, dps: 38 };
const MINI_LASER = { range: 16, charge: 700, fire: 600, cool: 1900, dps: 24 };
const MINI_HP = 90, MINI_RESPAWN = 12000;

const skillOf = G => SKILLS[G.settings.skill] || SKILLS.normal;
const turnTo = (a, b, max) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return a + Math.max(-max, Math.min(max, d)); };

function makeMob(G, kind, mini) {
  const M = MONSTERS[kind], k = mini ? MINI_SCALE : 1;
  return {
    mob: true, id: G.nextMob++, kind, mini, name: mini ? `a mini ${M.name}` : M.name,
    x: 0, y: 0, z: 0, yaw: 0, wantYaw: 0, r: Math.max(0.55, M.r * k), h: M.h * k, eyeY: M.eye[1] * k, aimY: M.h * k * 0.55,
    spd: mini ? 4.5 : M.spd, hp: 1, maxHp: 1, alive: true, safeUntil: 0, respawnAt: 0,
    laser: 0, laserAt: 0, nextLaser: 0, tgt: null, acc: 0,
    ni: 0, nj: 0, next: null, thinkAt: 0, path: null, pi: 0, repathAt: 0,
  };
}

function nearestEnt(G, x, z) {
  let best = null, bd = 1e9;
  for (const e of G.ents.values()) {
    if (!e.alive) continue;
    const d = Math.hypot(e.x - x, e.z - z);
    if (d < bd) { bd = d; best = e; }
  }
  return best;
}

// How tough the giant is: about half a round of everyone shooting at it.
function bossHp(G) {
  const sk = skillOf(G);
  let dps = 0;
  for (const e of G.ents.values()) dps += e.bot ? 150 * sk.dmg * sk.rate : 90; // rough damage per second each fighter can do with the big guns
  return Math.max(1500, Math.round(dps * G.settings.minutes * 60 * 0.45 / 50) * 50);
}

const roadC = (G, i) => -G.map.half + ROAD / 2 + i * (PLOT + ROAD);

// notKinds: giants already in this round, so a second one is a different beast and starts somewhere else
export function spawnBoss(G, notKinds = []) {
  let kind = Math.floor(Math.random() * MONSTERS.length);
  for (let k = 0; k < 12 && notKinds.includes(kind); k++) kind = Math.floor(Math.random() * MONSTERS.length);
  const m = makeMob(G, kind, false);
  const N = SIZES[G.map.size] || 3;
  // start at the street corner farthest from where the players are
  let bd = -1;
  for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) {
    const x = roadC(G, i), z = roadC(G, j);
    let d = 1e9;
    for (const e of G.ents.values()) d = Math.min(d, Math.hypot(e.x - x, e.z - z));
    for (const o of G.mobs) if (!o.mini && o.horde === undefined) d = Math.min(d, Math.hypot(o.x - x, o.z - z)); // and away from other giants
    d += Math.random() * 6;
    if (d > bd) { bd = d; m.ni = i; m.nj = j; }
  }
  m.x = roadC(G, m.ni); m.z = roadC(G, m.nj); m.y = G.nav.floorAt(m.x, 1, m.z);
  m.yaw = m.wantYaw = Math.atan2(m.x, m.z); // face the middle of the map
  // Giants grow with the horde's wave number: more health and a little more speed every wave, and from wave 2 they
  // carry things from the gremlins' item pool (one from wave 2, two from wave 5, three from wave 8).
  const wave = G.waveNo || 0;
  m.aff = rollAffixes(wave >= 8 ? 3 : wave >= 5 ? 2 : wave >= 2 ? 1 : 0);
  m.dmgK = m.aff & A.vicious ? 1.5 : 1; m.armor = m.aff & A.armored ? 0.65 : 1;
  m.spd *= (1 + Math.min(0.3, 0.02 * wave)) * (m.aff & A.swift ? 1.35 : 1);
  m.hp = m.maxHp = Math.round(bossHp(G) * (1 + 0.06 * wave) * (m.aff & A.tough ? 1.5 : 1));
  if (m.aff) m.name = affixList(m.aff).map(a => a.name).join(' ') + ' ' + m.name;
  m.hurtAt = 0; m.regenAcc = 0; m.shockAt = 0;
  G.mobs.push(m);
  return m;
}

function placeMini(G, m) {
  const sp = G.map.spawns;
  let best = sp[0], bd = -1;
  for (let k = 0; k < 6; k++) {
    const s = sp[Math.floor(Math.random() * sp.length)];
    let d = 1e9;
    for (const e of G.ents.values()) if (e.alive) d = Math.min(d, Math.hypot(e.x - s.x, e.z - s.z));
    if (d > bd) { bd = d; best = s; }
  }
  m.x = best.x; m.z = best.z; m.y = G.nav.floorAt(m.x, best.y + 1, m.z);
  m.hp = m.maxHp = MINI_HP; m.alive = true; m.laser = 0; m.tgt = null; m.path = null; m.nextLaser = Date.now() + 2500;
}

export function spawnMinis(G) {
  const n = Math.max(2, Math.min(6, 2 + Math.floor(G.ents.size / 2)));
  const kind = Math.floor(Math.random() * MONSTERS.length);
  for (let i = 0; i < n; i++) { const m = makeMob(G, kind, true); placeMini(G, m); G.mobs.push(m); }
}

// Someone hurt a monster. api: { cast, onBossDead }
export function hurtMob(G, m, byId, amt, w, api) {
  if (!m.alive || G.phase !== 'playing') return;
  // each gun has a job: rockets and grenades hurt giants more, the shotgun shreds minis
  const horde = m.horde !== undefined;
  amt *= m.armor || 1; m.hurtAt = Date.now(); // Armoured elites (and giants) take less
  if (horde) { /* gremlins take plain damage */ } else if (!m.mini && (w === 2 || w === 3)) amt *= 1.5; else if (m.mini && w === 1) amt *= 2;
  const by = G.ents.get(byId);
  if (m.markUntil > Date.now()) amt *= 1.25; // Marked (a Pew Pew modifier)
  if (by && w >= 0 && api.preHit) amt = api.preHit(by, m, amt, w); // rogue-like powers that ride on gun hits
  if (!m.alive) return;
  amt = Math.min(Math.round(amt), m.hp);
  if (!(amt > 0)) return;
  m.hp -= amt;
  if (by && !m.mini) by.dmg += amt;
  if (by && api.onMobHurt) api.onMobHurt(by, m, amt, w);
  api.cast({ t: 'dmg', to: m.id, by: byId, a: amt, hp: m.hp });
  if (m.hp > 0) return;
  m.alive = false; m.laser = 0; m.tgt = null; m.killer = byId;
  api.cast({ t: 'mdead', id: m.id, by: byId, w });
  if (by && api.onMobBonk) api.onMobBonk(by, m);
  if (horde) { if (by) { by.kills++; by.total++; G.scoreDirty = true; if (api.onMobKill) api.onMobKill(by, m); } } // a gremlin counts as a bonk
  else if (m.mini) {
    m.respawnAt = Date.now() + MINI_RESPAWN;
    if (by) { by.kills++; by.total++; api.cast(api.scores()); } // a mini counts as a bonk
  } else {
    // a giant with Splitting leaves mini monsters behind; one with Volatile goes off like a bomb
    if (m.aff & A.splitter) for (let i = 0; i < 3; i++) { const k = makeMob(G, m.kind, true); k.x = m.x + (i - 1) * 2.5; k.z = m.z + (i % 2 ? 2 : -2); k.y = G.nav.floorAt(k.x, m.y + 1, k.z); k.hp = k.maxHp = MINI_HP; k.nextLaser = Date.now() + 2500; G.mobs.push(k); }
    if ((m.aff & A.volatile) && api.explode) api.explode({ id: 0, by: m.id, w: 3, x: m.x, y: m.y + m.h * 0.4, z: m.z, dmg: 90, radius: 11 });
    api.onBossDead(m, by);
  }
}

// laser eyes: pick someone in range and in view, warm up (so they can run for cover), then burn
function laserStep(G, m, dt, now, live, api, P) {
  const W = G.world, ex = m.x, ey = m.y + m.eyeY, ez = m.z;
  const see = e => {
    const dx = e.x - ex, dy = e.y + 1 - ey, dz = e.z - ez, d = Math.hypot(dx, dy, dz);
    if (d > P.range) return 0;
    return (d < 1 || !W.raycast(ex, ey, ez, dx / d, dy / d, dz / d, d - 0.4)) ? d : 0;
  };
  if (m.laser === 0) {
    if (!live || now < m.nextLaser) return;
    m.nextLaser = now + 350;
    let best = null, bd = 1e9;
    for (const e of G.ents.values()) {
      if (!e.alive || now < e.safeUntil) continue;
      const d = see(e);
      if (d && d < bd) { bd = d; best = e; }
    }
    if (best) { m.tgt = best; m.laser = 1; m.laserAt = now; m.acc = 0; }
    return;
  }
  const e = m.tgt;
  if (!e || !e.alive || G.ents.get(e.id) !== e) { m.laser = 0; m.tgt = null; m.nextLaser = now + 900; return; }
  m.wantYaw = Math.atan2(-(e.x - m.x), -(e.z - m.z));
  if (m.laser === 1) {
    if (now - m.laserAt >= P.charge) { m.laser = 2; m.laserAt = now; }
  } else {
    if (see(e)) {
      m.acc += P.dps * skillOf(G).dmg * (m.dmgK || 1) * dt;
      if (m.acc >= 4) { api.damage(e, m.id, m.acc, -1); m.acc = 0; if (m.aff && e.alive) touch(G, m, e, now, api); }
    }
    if (now - m.laserAt >= P.fire) { m.laser = 0; m.tgt = null; m.nextLaser = now + P.cool; }
  }
}

// the giant walks from street corner to street corner, always towards the nearest player
function bossMove(G, m, dt, now) {
  if (m.laser) return; // it plants its feet to use the laser
  const N = SIZES[G.map.size] || 3;
  if (!m.next) {
    if (now < m.thinkAt) return;
    m.thinkAt = now + 700;
    const tgt = nearestEnt(G, m.x, m.z);
    if (!tgt) return;
    let best = null, bd = Math.hypot(tgt.x - m.x, tgt.z - m.z) - 4;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const i = m.ni + di, j = m.nj + dj;
      if (i < 0 || j < 0 || i > N || j > N) continue;
      const d = Math.hypot(tgt.x - roadC(G, i), tgt.z - roadC(G, j));
      if (d < bd) { bd = d; best = [i, j]; }
    }
    if (!best) { m.wantYaw = Math.atan2(-(tgt.x - m.x), -(tgt.z - m.z)); return; }
    m.next = best;
  }
  const tx = roadC(G, m.next[0]), tz = roadC(G, m.next[1]), dx = tx - m.x, dz = tz - m.z, d = Math.hypot(dx, dz), step = m.spd * (m.slowK || 1) * dt;
  if (d <= step) { m.x = tx; m.z = tz; m.ni = m.next[0]; m.nj = m.next[1]; m.next = null; }
  else { m.x += dx / d * step; m.z += dz / d * step; m.wantYaw = Math.atan2(-dx, -dz); }
  m.y = G.nav.floorAt(m.x, m.y + 1, m.z);
}

function miniMove(G, m, dt, now) {
  if (m.laser === 2) return;
  if (now > m.repathAt) {
    m.repathAt = now + 900 + Math.random() * 500;
    const tgt = nearestEnt(G, m.x, m.z);
    m.path = tgt && Math.hypot(tgt.x - m.x, tgt.z - m.z) > 6 ? G.nav.path(m.x, m.z, tgt.x, tgt.z, m.y, tgt.y) : null;
    m.pi = m.path && m.path.length > 1 ? 1 : 0;
  }
  if (!m.path || m.pi >= m.path.length) return;
  const p = m.path[m.pi], dx = p[0] - m.x, dz = p[1] - m.z, d = Math.hypot(dx, dz), step = m.spd * (m.slowK || 1) * dt;
  if (d < 0.4) { m.pi++; return; }
  m.x += dx / d * Math.min(step, d); m.z += dz / d * Math.min(step, d);
  if (!m.laser) m.wantYaw = Math.atan2(-dx, -dz);
  m.y = G.nav.floorAt(m.x, m.y, m.z);
}

export function updateMobs(G, dt, now, live, api) {
  for (const m of G.mobs) {
    if (!m.alive) {
      if (m.mini && now >= m.respawnAt) placeMini(G, m);
      continue;
    }
    if (m.mini) { if (live) miniMove(G, m, dt, now); laserStep(G, m, dt, now, live, api, MINI_LASER); }
    else {
      if (live) bossMove(G, m, dt, now); laserStep(G, m, dt, now, live, api, BOSS_LASER);
      if ((m.aff & A.regen) && m.hp < m.maxHp && now - (m.hurtAt || 0) > 4000) { m.regenAcc += m.maxHp * 0.012 * dt; if (m.regenAcc >= 1) { const n = Math.floor(m.regenAcc); m.regenAcc -= n; m.hp = Math.min(m.maxHp, m.hp + n); } }
      if ((m.aff & A.shocking) && live && now >= m.shockAt) { m.shockAt = now + 500; for (const e of G.ents.values()) if (e.alive && now >= e.safeUntil && Math.hypot(e.x - m.x, e.z - m.z) < m.r + 5 && e.y - m.y < m.h + 2) api.damage(e, m.id, 5 * skillOf(G).dmg, -7); }
    }
    m.yaw = turnTo(m.yaw, m.wantYaw, (m.mini ? 6 : 1.6) * dt);
  }
}

const r2 = v => Math.round(v * 100) / 100;
// one line per living monster for the 20-times-a-second update sent to players
export const mobSnap = G => G.mobs.filter(m => m.alive).map(m => [m.id, m.kind, m.mini ? 1 : 0, r2(m.x), r2(m.y), r2(m.z), r2(m.yaw), m.hp, m.maxHp, m.laser, m.tgt ? m.tgt.id : 0, m.aff || 0]);
