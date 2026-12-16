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
// Elemental gremlins and giants mark the map as they go: Burning leaves fire in its footsteps, Frosty leaves ice,
// Shocking electrifies any water it stands in (which hurts Goobers in that water). size = how wide (1 gremlin, 2.5 giant)
export function elementSteps(G, m, now, api, size) {
  if (now < (m.stepAt || 0) || !api.fire) return;
  m.stepAt = now + 550;
  const pts = size > 1 ? [[0, 0], [size, 0], [-size, 0], [0, size], [0, -size]] : [[0, 0]];
  for (const [dx, dz] of pts) {
    if (m.aff & A.burning) api.fire(m.x + dx, m.y + 0.3, m.z + dz, 22, m.id);
    if (m.aff & A.frosty) api.ice(m.x + dx, m.y + 0.3, m.z + dz, 20);
  }
  if (m.aff & A.shocking) api.zapped(m, m.id);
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
  if (horde) { /* gremlins take plain damage */ } else if (!m.mini && (w === 2 || w === 3 || w === -20)) amt *= 1.5; // (-20: an ability blast, like a Big Bomb) else if (m.mini && w === 1) amt *= 2;
  const by = G.ents.get(byId);
  if (m.markUntil > Date.now()) amt *= 1.25; // Marked (a Pew Pew modifier)
  if (by && api.preHit) amt = api.preHit(by, m, amt, w); // rogue-like: damage boosts and on-hit powers (guns, rams, abilities)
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
    // a giant who sees nobody burns its way through whatever someone close is hiding behind
    if (!best && !m.mini) for (const e of G.ents.values()) {
      if (!e.alive || now < e.safeUntil) continue;
      const d = Math.hypot(e.x - ex, e.y + 1 - ey, e.z - ez);
      if (d < 35 && d < bd) { bd = d; best = e; }
    }
    if (best) { m.tgt = best; m.laser = 1; m.laserAt = now; m.acc = 0; m.burnAt = 0; }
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
    } else if (!m.mini && api.carve && now >= (m.burnAt || 0)) { // something is in the way: the beam melts a hole in it
      m.burnAt = now + 260;
      const dx = e.x - ex, dy = e.y + 1 - ey, dz = e.z - ez, d = Math.hypot(dx, dy, dz), h = W.raycast(ex, ey, ez, dx / d, dy / d, dz / d, d);
      if (h && h.s >= 0) { const x = h.x - h.nx * 0.5, y = h.y - h.ny * 0.5, z = h.z - h.nz * 0.5; api.carve({ x0: x - 0.75, y0: y - 0.75, z0: z - 0.75, x1: x + 0.75, y1: y + 0.75, z1: z + 0.75 }); }
    }
    if (now - m.laserAt >= P.fire) { m.laser = 0; m.tgt = null; m.nextLaser = now + P.cool; }
  }
}

// Giants (boss). They no longer keep to the streets: a giant walks straight at its target and smashes through
// whatever is in the way. Up close it STOMPS (a shockwave that blows a crater, also over someone hiding underground),
// from a distance it rips a chunk out of a building and THROWS it, and across the map it CHARGES. Every attack is
// announced first (gact) so there is time to get out of the way.
const STOMP = { range: 9, wind: 900, cd: 6500, radius: 9, dmg: 55 };
const THROW = { min: 13, max: 55, wind: 650, cd: 6500 };
const CHARGE = { min: 24, wind: 1100, dur: 2200, cd: 14000, mul: 3.2 };
function bossMove(G, m, dt, now, api) {
  const W = G.world, sk = skillOf(G);
  if (m.laser === 2 && !m.act) return; // plants its feet to use the laser
  const tgt = nearestEnt(G, m.x, m.z);
  if (m.act) return bossAct(G, m, dt, now, api, tgt);
  if (!tgt) return;
  const dx = tgt.x - m.x, dz = tgt.z - m.z, d = Math.hypot(dx, dz), below = tgt.y < m.y - 3;
  m.wantYaw = Math.atan2(-dx, -dz);
  const begin = (k, ms, extra = {}) => { Object.assign(m, { act: k, actAt: now + ms, actEnd: 0, ...extra }); m.laser = 0; m.tgt = null; api.cast({ t: 'gact', id: m.id, k, ms, x: r2(extra.ax ?? m.x), z: r2(extra.az ?? m.z) }); };
  if (now >= (m.stompCd || 0) && (d < STOMP.range || (below && d < 14))) { // close, or hiding underground: STOMP right over them
    const k = Math.min(1, (d < STOMP.range ? Math.max(0, d - m.r) : d) / Math.max(1, d));
    begin('stomp', STOMP.wind / Math.sqrt(sk.spd), { ax: m.x + dx * k, az: m.z + dz * k }); m.stompCd = now + STOMP.cd; return;
  }
  if (d > CHARGE.min && d < 80 && now >= (m.chargeCd || 0) && Math.random() < 0.3 * dt) { begin('charge', CHARGE.wind, { cdx: dx / d, cdz: dz / d, hitIds: [] }); m.chargeCd = now + CHARGE.cd; return; }
  if (d > THROW.min && d < THROW.max && now >= (m.throwCd || 0)) { begin('throw', THROW.wind, { tid: tgt.id }); m.throwCd = now + THROW.cd * (0.8 + Math.random() * 0.4); return; }
  if (m.laser) return;
  if (d < m.r + 1.5) return; // close enough
  step(G, m, dx / d, dz / d, m.spd * 1.25 * (m.slowK || 1) * dt, now, api);
}
// walk forward by `len`, smashing what is in front, and stand on the floor (big holes are stepped down into)
function step(G, m, fx, fz, len, now, api) {
  const lim = G.world.half - m.r - 0.5;
  m.x = Math.max(-lim, Math.min(lim, m.x + fx * len)); m.z = Math.max(-lim, Math.min(lim, m.z + fz * len));
  if (api.carve && now >= (m.smashAt || 0)) { // everything at body height in front of it goes
    m.smashAt = now + 280;
    const cx = m.x + fx * (m.r * 0.7 + 1.2), cz = m.z + fz * (m.r * 0.7 + 1.2), w = m.r * 1.05;
    api.carve({ x0: cx - w, y0: m.y + 0.45, z0: cz - w, x1: cx + w, y1: m.y + m.h * 0.95, z1: cz + w });
  }
  const W = G.world, k = m.r * 0.6;
  let f = -1e9;
  for (const [ox, oz] of [[0, 0], [k, 0], [-k, 0], [0, k], [0, -k]]) f = Math.max(f, W.floorAt(m.x + ox, m.y + 1.2, m.z + oz));
  m.y = f;
}
function bossAct(G, m, dt, now, api, tgt) {
  const sk = skillOf(G);
  if (m.act === 'stomp') {
    if (now < m.actAt) return;
    api.explode({ id: 0, by: m.id, w: 3, x: m.ax, y: G.world.floorAt(m.ax, m.y + 2, m.az) + 0.5, z: m.az, dmg: STOMP.dmg * sk.dmg * (m.dmgK || 1), radius: STOMP.radius, crater: 2.8 });
    if (api.knock) for (const e of G.ents.values()) { // the shockwave throws people up and away
      const dx = e.x - m.ax, dz = e.z - m.az, d = Math.hypot(dx, dz);
      if (e.alive && d < STOMP.radius + 1 && d > 0.01) { const k = 22 * (1 - d / (STOMP.radius + 2)); api.knock(e, dx / d * k, 12, dz / d * k, m.id); }
    }
    m.act = null; return;
  }
  if (m.act === 'throw') {
    if (now < m.actAt) return;
    m.act = null;
    const t = G.ents.get(m.tid) || tgt; if (!t || !t.alive) return;
    // rip a chunk out of whatever is beside it (or the street at its feet)
    const fx = Math.sin(-m.yaw), fz = Math.cos(-m.yaw), hx = m.x - Math.sin(m.yaw) * (m.r + 1.4), hz = m.z - Math.cos(m.yaw) * (m.r + 1.4);
    if (!api.carve({ x0: hx - 1.2, y0: m.y + 0.6, z0: hz - 1.2, x1: hx + 1.2, y1: m.y + 3, z1: hz + 1.2 })) api.carve({ x0: hx - 1, y0: m.y - 1.4, z0: hz - 1, x1: hx + 1, y1: m.y + 0.6, z1: hz + 1 });
    // aim where they are heading (it watches how they move), lob it
    const lead = 0.9, tx = t.x + (t.hvx || 0) * lead, tz = t.z + (t.hvz || 0) * lead;
    if (api.throwRock) api.throwRock(m, hx, m.y + m.h * 0.75, hz, tx, t.y + 0.5, tz);
    return;
  }
  if (m.act === 'charge') {
    if (now < m.actAt) return;
    if (!m.actEnd) m.actEnd = now + CHARGE.dur;
    m.wantYaw = Math.atan2(-m.cdx, -m.cdz);
    step(G, m, m.cdx, m.cdz, m.spd * CHARGE.mul * dt, now, api);
    for (const e of G.ents.values()) { // anyone in the way gets flattened
      if (!e.alive || m.hitIds.includes(e.id) || Math.hypot(e.x - m.x, e.z - m.z) > m.r + 1.2 || e.y > m.y + m.h) continue;
      m.hitIds.push(e.id);
      api.explode({ id: 0, by: m.id, w: 3, x: e.x, y: e.y + 0.6, z: e.z, dmg: 45 * sk.dmg * (m.dmgK || 1), radius: 3, crater: 1.2 });
      if (api.knock) api.knock(e, m.cdx * 32, 10, m.cdz * 32, m.id); // swatted across the map (through whatever is in the way)
    }
    const lim = G.world.half - m.r - 1;
    if (now >= m.actEnd || Math.abs(m.x) >= lim || Math.abs(m.z) >= lim) m.act = null;
  }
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
    if (m.horde !== undefined) continue; // gremlins (the final round has both) are moved by the horde code
    if (!m.alive) {
      if (m.mini && now >= m.respawnAt) placeMini(G, m);
      continue;
    }
    if (m.mini) { if (live) miniMove(G, m, dt, now); laserStep(G, m, dt, now, live, api, MINI_LASER); }
    else {
      if (live) bossMove(G, m, dt, now, api); if (!m.act) laserStep(G, m, dt, now, live, api, BOSS_LASER);
      if ((m.aff & A.regen) && m.hp < m.maxHp && now - (m.hurtAt || 0) > 4000) { m.regenAcc += m.maxHp * 0.012 * dt; if (m.regenAcc >= 1) { const n = Math.floor(m.regenAcc); m.regenAcc -= n; m.hp = Math.min(m.maxHp, m.hp + n); } }
      if (m.aff && live) elementSteps(G, m, now, api, 2.5); // a Burning giant leaves fire in its footsteps, a Frosty one ice
      if ((m.aff & A.shocking) && live && now >= m.shockAt) { m.shockAt = now + 500; for (const e of G.ents.values()) if (e.alive && now >= e.safeUntil && Math.hypot(e.x - m.x, e.z - m.z) < m.r + 5 && e.y - m.y < m.h + 2) api.damage(e, m.id, 5 * api.zapped(e, m.id) * skillOf(G).dmg, -7); }
    }
    m.yaw = turnTo(m.yaw, m.wantYaw, (m.mini ? 6 : 1.6) * dt);
  }
}

const r2 = v => Math.round(v * 100) / 100;
// one line per living monster for the 20-times-a-second update sent to players
export const mobSnap = G => G.mobs.filter(m => m.alive && m.horde === undefined).map(m => [m.id, m.kind, m.mini ? 1 : 0, r2(m.x), r2(m.y), r2(m.z), r2(m.yaw), m.hp, m.maxHp, m.laser, m.tgt ? m.tgt.id : 0, m.aff || 0]);
