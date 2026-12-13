// Grapple Goobers game server: serves the web page and runs the match
// (rounds, bots, pickups, rockets, scores, map voting and saved maps).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { generateMap } from './shared/mapgen.js';
import { World, stepProjectile, rayBox, PR, PH, EYE, DUCK_H } from './shared/physics.js';
import { WEAPONS, GUN_COUNT, ALL_GUNS, BOOSTS, SIZES, PART_COUNT, MAX_HP } from './shared/constants.js';
import { NavGrid, initBot, updateBot, BOT_NAMES, SKILLS } from './server/bots.js';
import { spawnBoss, spawnMinis, updateMobs, hurtMob, mobSnap } from './server/monsters.js';
import { startHorde, updateHorde, hordeSnap } from './server/horde.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const MAPS = path.join(DATA, 'maps');
const MAX_HUMANS = 16;  // players per room
const MAX_ROOMS = 40;   // rooms at once (keeps a public server from being flooded)
const MAX_SAVED = 200;  // saved maps kept on disk
const MAX_SOCKETS = 400;
const BOSS_EVERY = Number(process.env.BOSS_EVERY) || 3; // a monster round every this many rounds
const TEST_FX = process.env.TEST_FX || null;           // for testing: give round 1 a twist ('bonus' or 'minis')
const BREAK_REACH = 2.3;                               // an explosion breaks things this close to it (metres)
fs.mkdirSync(MAPS, { recursive: true });

// ---------------- static files ----------------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const ROOTS = [
  ['/shared/', path.join(__dirname, 'shared')],
  ['/vendor/three/', path.join(__dirname, 'node_modules', 'three')],
  ['/', path.join(__dirname, 'public')],
];
const server = http.createServer((req, res) => {
  let p;
  try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400); res.end(); return; }
  if (p === '/') p = '/index.html';
  for (const [prefix, root] of ROOTS) {
    if (!p.startsWith(prefix)) continue;
    const file = path.normalize(path.join(root, p.slice(prefix.length)));
    if (!file.startsWith(root + path.sep)) break;
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404); res.end('Not found'); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(buf);
    });
    return;
  }
  res.writeHead(404); res.end('Not found');
});

// ---------------- game state ----------------
// Every room is its own little game. `G` always points at the room being worked on:
// it is set before any room logic runs (each tick, each message, each join or leave).
const rooms = new Map(); // room code -> room
let G = null;
const SAVED = [];        // saved maps, shared by every room

function newRoom(code, open) {
  return {
    code,
    phase: 'lobby', // lobby | playing | vote | results | final
    settings: { open, map: 'random', size: 'medium', guns: 'random', bots: 3, skill: 'easy', rounds: 5, minutes: 3, monsters: true, horde: 'off' },
    ents: new Map(), nextId: 1, hostId: 0,
    round: 0, map: null, world: null, nav: null, savedId: null,
    pickups: [], projs: [], nextProj: 1, roundGun: -1,
    endsAt: 0, warmUntil: 0, phaseUntil: 0, votes: new Map(), voteOpen: false, snapAcc: 0,
    // modes: 'pvp', 'boss' (monster round) or 'horde' (everyone against waves of gremlins); fx is this round's twist ('bonus' guns or 'minis'), pendingFx the next one's
    mode: 'pvp', mobs: [], nextMob: 10001, fx: null, pendingFx: null, bossRes: null, bossName: '', skips: new Set(),
  };
}
// No vowels, so a random code can never spell a word.
const CODE_CHARS = 'BCDFGHJKMNPQRSTVWXZ';
function newCode() {
  for (;;) {
    let c = '';
    for (let i = 0; i < 4; i++) c += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    if (!rooms.has(c)) return c;
  }
}

function loadSaved() {
  SAVED.length = 0;
  for (const f of fs.readdirSync(MAPS)) {
    if (!f.endsWith('.json')) continue;
    try {
      const m = JSON.parse(fs.readFileSync(path.join(MAPS, f), 'utf8'));
      SAVED.push({ id: m.id, name: m.name, size: m.size, at: m.savedAt || 0 });
    } catch { /* skip broken file */ }
  }
  SAVED.sort((a, b) => a.at - b.at);
}
loadSaved();

const rand = n => Math.floor(Math.random() * n);
const r2 = v => Math.round(v * 100) / 100;
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = rand(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const humans = () => [...G.ents.values()].filter(e => !e.bot);

function send(ws, obj) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); }
function cast(obj, exceptId) {
  const s = JSON.stringify(obj);
  for (const e of G.ents.values()) if (e.ws && e.id !== exceptId && e.ws.readyState === 1) e.ws.send(s);
}
function castAll(obj) { // to every player in every room
  const s = JSON.stringify(obj);
  for (const r of rooms.values()) for (const e of r.ents.values()) if (e.ws && e.ws.readyState === 1) e.ws.send(s);
}
function roomList() { // the open rooms, for the room picker
  const out = [];
  for (const r of rooms.values()) {
    if (!r.settings.open) continue;
    const hs = [...r.ents.values()].filter(e => !e.bot), host = r.ents.get(r.hostId);
    out.push({ code: r.code, host: host ? host.name : '', n: hs.length, max: MAX_HUMANS, playing: r.phase !== 'lobby' });
  }
  return out.sort((a, b) => b.n - a.n).slice(0, 30);
}

function makeEnt(name, look, bot, ws) {
  return {
    id: G.nextId++, name, look, bot, ws,
    x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, onGround: false, grapple: null, grappleT: 0,
    hp: MAX_HP, alive: false, inv: 1, cur: 0, boosts: [0, 0, 0],
    kills: 0, deaths: 0, wins: 0, total: 0, dmg: 0, respawnAt: 0, safeUntil: 0, lastFire: 0, nextFire: 0, ai: null,
  };
}
const roster = () => ({ t: 'roster', host: G.hostId, list: [...G.ents.values()].map(e => ({ id: e.id, name: e.name, look: e.look, bot: e.bot, kills: e.kills, deaths: e.deaths, wins: e.wins, total: e.total, dmg: e.dmg })) });
const scores = () => ({ t: 'score', s: [...G.ents.values()].map(e => [e.id, e.kills, e.deaths, e.wins, e.total, e.dmg]) });

function lanUrls() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) {
    if (a.family === 'IPv4' && !a.internal) out.push(`http://${a.address}:${PORT}`);
  }
  return out;
}

// ---------------- spawning ----------------
function resetForSpawn(e) {
  e.hp = MAX_HP; e.alive = true; e.duck = 0; e.grapple = null; e.grappleT = 0; e.vx = e.vy = e.vz = 0; e.onGround = false; e.boosts = [0, 0, 0];
  if (G.mode === 'boss') { e.inv = ALL_GUNS; e.cur = 2; } // everybody gets every gun to fight the giant
  else if (G.roundGun >= 0) { e.inv = G.fx === 'bonus' ? ALL_GUNS : 1 << G.roundGun; e.cur = G.roundGun; }
  else { const g = 1 + rand(GUN_COUNT - 1); e.inv = 1 | (1 << g); e.cur = g; } // the Pew Pew plus one random bigger gun
  e.safeUntil = Date.now() + 2000; e.pitch = 0;
  if (e.ai) initBot(e);
}
function placeAtSpawn(e) {
  const sp = G.map.spawns, scored = sp.map(s => {
    let m = 1e9;
    for (const o of G.ents.values()) { if (o === e || !o.alive) continue; const d = Math.hypot(o.x - s.x, o.z - s.z); if (d < m) m = d; }
    return { s, m: Math.min(m, 60) + Math.random() * 8 };
  }).sort((a, b) => b.m - a.m);
  const s = scored[rand(Math.min(3, scored.length))].s;
  e.x = s.x; e.y = s.y; e.z = s.z; e.yaw = Math.atan2(s.x, s.z);
}
const spawnMsg = e => ({ t: 'spawn', id: e.id, x: e.x, y: e.y, z: e.z, yaw: e.yaw, inv: e.inv, cur: e.cur });

// ---------------- rounds ----------------
function buildPickups() {
  G.pickups = [];
  const m = G.map, s = G.settings, bonus = G.fx === 'bonus'; // a bonus round has guns and boosts everywhere
  if (s.guns !== 'roulette') {
    let spots = m.gunSpots.slice();
    if (s.guns === 'random') shuffle(spots);
    // fixed spots: the map only knows the older guns, so every 4th spot holds the Rat-a-Tat
    spots.forEach((g, i) => G.pickups.push({ k: 'g', t: s.guns === 'random' ? 1 + rand(GUN_COUNT - 1) : i % 4 === 3 ? 4 : g.w, x: g.x, y: g.y, z: g.z, on: true, at: 0 }));
  }
  const bs = shuffle(m.boostSpots.slice()).slice(0, Math.max(3, Math.round(m.boostSpots.length * (bonus ? 0.5 : 0.25))));
  for (const b of bs) G.pickups.push({ k: 'b', t: rand(3), x: b.x, y: b.y, z: b.z, on: true, at: 0 });
}

function roundMsg(e) {
  const now = Date.now();
  return {
    t: 'round', n: G.round, of: G.settings.rounds, map: G.map, guns: G.settings.guns, gun: G.roundGun, saved: !!G.savedId,
    gone: G.gone, mode: G.mode, fx: G.fx, boss: G.mode === 'boss' && G.mobs[0] ? G.mobs[0].kind : -1,
    ms: Math.max(0, G.endsAt - now), warm: Math.max(0, G.warmUntil - now),
    pickups: G.pickups.map(p => [p.k, p.t, p.x, p.y, p.z, p.on ? 1 : 0]),
    you: { x: e.x, y: e.y, z: e.z, yaw: e.yaw, inv: e.inv, cur: e.cur },
  };
}

function syncBots() {
  for (const e of [...G.ents.values()]) if (e.bot) G.ents.delete(e.id);
  const names = shuffle(BOT_NAMES.slice());
  for (let i = 0; i < G.settings.bots; i++) {
    const b = makeEnt(names[i % names.length], { h: rand(PART_COUNT), t: rand(PART_COUNT), l: rand(PART_COUNT) }, true, null);
    initBot(b);
    G.ents.set(b.id, b);
  }
}

function startMatch() {
  for (const e of G.ents.values()) { e.wins = 0; e.total = 0; }
  syncBots();
  G.round = 0; G.roundGun = -1; G.pendingFx = null;
  nextRound();
}

function nextRound() {
  G.round++;
  const s = G.settings;
  let map = null; G.savedId = null;
  if (s.map !== 'random') {
    const pool = s.map === 'shuffle' ? SAVED : SAVED.filter(m => m.id === s.map);
    if (pool.length) {
      const m = pool[rand(pool.length)];
      try { map = JSON.parse(fs.readFileSync(path.join(MAPS, m.id + '.json'), 'utf8')).map; G.savedId = m.id; } catch { map = null; }
    }
  }
  if (!map) {
    const size = SIZES[s.size] ? s.size : ['small', 'medium', 'large'][rand(3)];
    map = generateMap((Math.random() * 4294967296) >>> 0, size);
  }
  G.map = map; G.world = new World(map); G.nav = new NavGrid(G.world);
  // which boxes an explosion can break: small solid bits (wall pieces, crates, cars, stairs, beams), not the ground or big slabs
  G.gone = []; G.navDirty = 0;
  G.breakable = [];
  map.boxes.forEach((b, i) => {
    if (b.f & 1) return;
    const w = b.x1 - b.x0, h = b.y1 - b.y0, d = b.z1 - b.z0;
    if (b.y1 > 0.45 && Math.max(w, d) <= 10 && h <= 5 && w * h * d <= 40) G.breakable.push(i);
  });
  if (s.guns === 'roulette') { let g; do { g = rand(GUN_COUNT); } while (g === G.roundGun); G.roundGun = g; } else G.roundGun = -1;
  // every 3rd round is a monster round; the round after one gets a twist that depends on how it went
  G.mode = s.monsters && G.round % BOSS_EVERY === 0 ? 'boss' : 'pvp';
  // horde rounds: everyone teams up against waves of gremlins (every round, or every other round)
  if (G.mode === 'pvp' && (s.horde === 'all' || (s.horde === 'some' && G.round % 2 === 0))) G.mode = 'horde';
  if (G.mode === 'pvp') { G.fx = G.pendingFx; G.pendingFx = null; } else G.fx = null;
  if (TEST_FX && G.round === 1 && G.mode === 'pvp') G.fx = TEST_FX;
  G.mobs = []; G.bossRes = null; G.skips = new Set();
  buildPickups();
  G.projs = []; G.votes = new Map();
  const now = Date.now();
  G.warmUntil = now + 4000; G.endsAt = G.warmUntil + s.minutes * 60000;
  G.phase = 'playing';
  for (const e of G.ents.values()) { e.alive = false; e.kills = 0; e.deaths = 0; e.dmg = 0; }
  for (const e of G.ents.values()) { resetForSpawn(e); placeAtSpawn(e); e.safeUntil = G.warmUntil + 1500; }
  if (G.mode === 'boss') G.bossName = spawnBoss(G).name;
  else if (G.mode === 'horde') startHorde(G, now);
  else if (G.fx === 'minis') spawnMinis(G);
  cast(roster());
  for (const e of G.ents.values()) if (e.ws) send(e.ws, roundMsg(e));
  console.log(`Round ${G.round}/${s.rounds}: "${map.name}" (${map.size}, ${map.boxes.length} boxes)${G.mode === 'boss' ? ' MONSTER ROUND: ' + G.bossName : G.mode === 'horde' ? ' HORDE ROUND' : G.fx ? ' twist: ' + G.fx : ''}`);
}

function endRound() {
  let winners, boss = null;
  if (G.mode === 'boss') {
    // won = the giant was beaten in time. The round goes to whoever hurt it the most.
    const res = G.bossRes || 'lost', last = G.round >= G.settings.rounds;
    const list = [...G.ents.values()].sort((a, b) => b.dmg - a.dmg);
    const top = list.length ? list[0].dmg : 0;
    winners = res === 'won' && top > 0 ? list.filter(e => e.dmg === top) : [];
    G.pendingFx = last ? null : res === 'won' ? 'bonus' : res === 'lost' ? 'minis' : null;
    boss = { res, name: G.bossName, next: G.pendingFx };
  } else {
    const list = [...G.ents.values()].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
    const top = list.length ? list[0].kills : 0;
    winners = top > 0 ? list.filter(e => e.kills === top) : [];
    if (G.mode === 'horde' && G.horde) boss = { horde: true, wave: G.horde.wave };
  }
  for (const e of winners) e.wins++;
  for (const e of G.ents.values()) { e.alive = false; e.grapple = null; }
  G.projs = []; G.mobs = [];
  G.voteOpen = !G.savedId; G.votes = new Map();
  G.phase = 'vote'; G.phaseUntil = Date.now() + (G.voteOpen ? 15000 : 8000);
  cast(scores());
  cast({ t: 'roundEnd', n: G.round, of: G.settings.rounds, winners: winners.map(e => e.id), canVote: G.voteOpen, ms: G.phaseUntil - Date.now(), last: G.round >= G.settings.rounds, name: G.map.name, boss });
}

function tally() { let yes = 0, no = 0; for (const v of G.votes.values()) v ? yes++ : no++; return { yes, no }; }

function finishVote() {
  if (G.voteOpen) {
    const { yes, no } = tally();
    let saved = false;
    const full = yes > no && SAVED.length >= MAX_SAVED;
    if (yes > no && !full) {
      try {
        const id = Date.now().toString(36) + rand(1296).toString(36);
        const rec = { id, name: G.map.name, size: G.map.size, savedAt: Date.now(), map: G.map };
        fs.writeFileSync(path.join(MAPS, id + '.json'), JSON.stringify(rec));
        SAVED.push({ id, name: rec.name, size: rec.size, at: rec.savedAt });
        saved = true;
        castAll({ t: 'saved', saved: SAVED });
      } catch (err) { console.error('Could not save map:', err.message); }
    }
    cast({ t: 'voteResult', saved, full, name: G.map.name, yes, no });
  }
  G.voteOpen = false;
  if (G.round >= G.settings.rounds) {
    const list = [...G.ents.values()].sort((a, b) => b.wins - a.wins || b.total - a.total);
    const champs = list.length ? list.filter(e => e.wins === list[0].wins && e.total === list[0].total).map(e => e.id) : [];
    G.phase = 'final'; G.phaseUntil = Date.now() + 15000;
    cast(scores());
    cast({ t: 'final', champs, ms: 15000 });
  } else {
    G.phase = 'results'; G.phaseUntil = Date.now() + 3500;
  }
}

function toLobby() {
  G.phase = 'lobby'; G.round = 0;
  for (const e of [...G.ents.values()]) if (e.bot) G.ents.delete(e.id);
  for (const e of G.ents.values()) e.alive = false;
  cast({ t: 'lobby' });
  cast(roster());
}

// ---------------- combat ----------------
function damage(e, byId, amt, w) {
  if (!e || !e.alive || G.phase !== 'playing') return;
  if (G.mode !== 'pvp' && byId !== e.id && G.ents.has(byId)) return; // in monster and horde rounds everyone is on the same team
  const now = Date.now();
  if (now < e.safeUntil) return;
  amt = Math.round(amt);
  if (!(amt > 0)) return;
  e.hp -= amt;
  cast({ t: 'dmg', to: e.id, by: byId, a: amt, hp: Math.max(0, e.hp) });
  if (e.hp <= 0) {
    e.hp = 0; e.alive = false; e.grapple = null; e.deaths++; e.respawnAt = now + 3000;
    const k = G.ents.get(byId);
    if (k && k !== e) { k.kills++; k.total++; }
    cast({ t: 'kill', k: byId, v: e.id, w });
    cast(scores());
  }
}

function spawnProj(owner, w, o, d) {
  const W = WEAPONS[w];
  const p = { id: G.nextProj++, by: owner.id, w, x: o[0], y: o[1], z: o[2], vx: d[0] * W.speed, vy: d[1] * W.speed + (W.grav ? 3 : 0), vz: d[2] * W.speed, t: 0, grav: W.grav || 0, fuse: W.fuse, rest: false };
  G.projs.push(p);
  cast({ t: 'proj', id: p.id, by: p.by, w, o: [r2(p.x), r2(p.y), r2(p.z)], v: [r2(p.vx), r2(p.vy), r2(p.vz)] });
}

function explode(p) {
  const W = WEAPONS[p.w];
  cast({ t: 'boom', id: p.id, x: r2(p.x), y: r2(p.y), z: r2(p.z), w: p.w, by: p.by });
  // smash whatever small bits of the map are right next to the blast
  const bust = [], B = G.map.boxes;
  for (const i of G.breakable) {
    const b = B[i];
    const cx = Math.max(b.x0, Math.min(b.x1, p.x)), cy = Math.max(b.y0, Math.min(b.y1, p.y)), cz = Math.max(b.z0, Math.min(b.z1, p.z));
    if (Math.hypot(cx - p.x, cy - p.y, cz - p.z) < BREAK_REACH && G.world.removeBox(i)) bust.push(i);
  }
  if (bust.length) { G.gone.push(...bust); G.navDirty = Date.now(); cast({ t: 'bust', i: bust }); }
  const owner = G.ents.get(p.by); // a bot's rockets and grenades hit as softly as its difficulty says
  const botMul = owner && owner.bot ? (SKILLS[G.settings.skill] || SKILLS.normal).dmg : 1;
  for (const e of [...G.ents.values()]) {
    if (!e.alive) continue;
    const dx = e.x - p.x, dy = e.y + 0.9 - p.y, dz = e.z - p.z, d = Math.hypot(dx, dy, dz);
    if (d >= W.radius) continue;
    if (d > 0.8 && G.world.raycast(p.x, p.y, p.z, dx / d, dy / d, dz / d, d - 0.5)) continue; // behind cover
    const k = 1 - d / W.radius;
    if (e.bot) { const inv = 1 / (d || 1); e.vx += dx * inv * k * 14; e.vy += dy * inv * k * 14 + k * 5; e.vz += dz * inv * k * 14; e.onGround = false; }
    damage(e, p.by, Math.max(8, W.dmg * Math.pow(k, 0.8)) * (e.id === p.by ? 0.35 : botMul), p.w);
  }
  for (const m of G.mobs) { // monsters are big, so measure to the nearest point of their body
    if (!m.alive) continue;
    const cx = Math.max(m.x - m.r, Math.min(m.x + m.r, p.x)), cy = Math.max(m.y, Math.min(m.y + m.h, p.y)), cz = Math.max(m.z - m.r, Math.min(m.z + m.r, p.z));
    const d = Math.hypot(cx - p.x, cy - p.y, cz - p.z);
    if (d < W.radius) hurtMob(G, m, p.by, Math.max(8, W.dmg * Math.pow(1 - d / W.radius, 0.8)) * botMul, p.w, mobApi);
  }
}

function stepProjs(dt) {
  for (let i = G.projs.length - 1; i >= 0; i--) {
    const p = G.projs[i];
    p.t += dt;
    const px = p.x, py = p.y, pz = p.z;
    const hit = stepProjectile(G.world, p, dt);
    let boom = p.t >= p.fuse || (hit && !p.grav);
    const dx = p.x - px, dy = p.y - py, dz = p.z - pz, len = Math.hypot(dx, dy, dz);
    if (len > 1e-6) {
      let bt = len + 1e-6, found = false;
      for (const e of G.ents.values()) {
        if (!e.alive || e.id === p.by) continue;
        const t = rayBox(px, py, pz, dx / len, dy / len, dz / len, e.x - PR - 0.15, e.y - 0.1, e.z - PR - 0.15, e.x + PR + 0.15, e.y + (e.duck ? DUCK_H : PH) + 0.1, e.z + PR + 0.15);
        if (t >= 0 && t < bt) { bt = t; found = true; }
      }
      for (const m of G.mobs) {
        if (!m.alive) continue;
        const t = rayBox(px, py, pz, dx / len, dy / len, dz / len, m.x - m.r, m.y, m.z - m.r, m.x + m.r, m.y + m.h, m.z + m.r);
        if (t >= 0 && t < bt) { bt = t; found = true; }
      }
      if (found) { p.x = px + dx / len * bt; p.y = py + dy / len * bt; p.z = pz + dz / len * bt; boom = true; }
    }
    if (boom) { G.projs.splice(i, 1); explode(p); }
  }
}

function botFire(b, sk, now) {
  const W = WEAPONS[b.cur];
  b.nextFire = now + W.cd * 1000 / sk.rate;
  if (W.burst) { // quick shots inside a burst, then the normal wait
    b.burstN = (b.burstN || 0) + 1;
    if (b.burstN < W.burst) b.nextFire = now + W.gap * 1000; else b.burstN = 0;
  } else b.burstN = 0;
  const ox = b.x, oy = b.y + EYE, oz = b.z;
  const dirFor = sp => {
    const yaw = b.yaw + (Math.random() - 0.5) * 2 * sp, pitch = b.pitch + (Math.random() - 0.5) * 2 * sp, cp = Math.cos(pitch);
    return [-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp];
  };
  if (W.kind === 'proj') {
    const d = dirFor(0.01);
    spawnProj(b, b.cur, [ox + d[0] * 0.6, oy + d[1] * 0.6 - 0.1, oz + d[2] * 0.6], d);
    return;
  }
  const ends = [], hits = new Map();
  for (let i = 0; i < W.pellets; i++) {
    const d = dirFor(W.spread), wall = G.world.raycast(ox, oy, oz, d[0], d[1], d[2], W.range);
    let tb = wall ? wall.t : W.range, he = null;
    for (const e of G.ents.values()) {
      if (e === b || !e.alive) continue;
      const t = rayBox(ox, oy, oz, d[0], d[1], d[2], e.x - PR, e.y, e.z - PR, e.x + PR, e.y + (e.duck ? DUCK_H : PH), e.z + PR);
      if (t >= 0 && t < tb) { tb = t; he = e; }
    }
    for (const m of G.mobs) {
      if (!m.alive) continue;
      const t = rayBox(ox, oy, oz, d[0], d[1], d[2], m.x - m.r, m.y, m.z - m.r, m.x + m.r, m.y + m.h, m.z + m.r);
      if (t >= 0 && t < tb) { tb = t; he = m; }
    }
    ends.push([r2(ox + d[0] * tb), r2(oy + d[1] * tb), r2(oz + d[2] * tb)]);
    if (he) hits.set(he, (hits.get(he) || 0) + W.dmg * sk.dmg);
  }
  cast({ t: 'shot', id: b.id, w: b.cur, o: [r2(ox), r2(oy), r2(oz)], e: ends });
  for (const [e, d] of hits) { if (e.mob) hurtMob(G, e, b.id, d, b.cur, mobApi); else damage(e, b.id, d, b.cur); }
}
const botApi = { botFire };
// what the monster code may call back into
const mobApi = {
  cast, damage, scores,
  onBossDead() { G.bossRes = 'won'; G.endsAt = Math.min(G.endsAt, Date.now() + 3500); }, // a moment to celebrate, then the round ends
};

function doPickups(now) {
  for (let i = 0; i < G.pickups.length; i++) {
    const p = G.pickups[i];
    if (!p.on) {
      if (now >= p.at) {
        p.on = true;
        if (p.k === 'b') p.t = rand(3); else if (G.settings.guns === 'random') p.t = 1 + rand(GUN_COUNT - 1);
        cast({ t: 'pon', i, k: p.t });
      }
      continue;
    }
    for (const e of G.ents.values()) {
      if (!e.alive) continue;
      const dx = e.x - p.x, dz = e.z - p.z, dy = e.y + 0.9 - p.y;
      if (dx * dx + dz * dz > 1.7 || Math.abs(dy) > 1.8) continue;
      if (p.k === 'g') {
        if (e.inv & (1 << p.t)) continue;
        e.inv |= 1 << p.t; e.cur = p.t; p.on = false; p.at = now + (G.fx === 'bonus' ? 3000 : 6000);
        cast({ t: 'pick', i, id: e.id, k: 'g', w: p.t, inv: e.inv });
      } else {
        const ms = BOOSTS[p.t].dur * 1000;
        e.boosts[p.t] = now + ms; p.on = false; p.at = now + (G.fx === 'bonus' ? 8000 : 18000);
        cast({ t: 'pick', i, id: e.id, k: 'b', b: p.t, ms });
      }
      break;
    }
  }
}

function respawn(e) {
  resetForSpawn(e); placeAtSpawn(e);
  cast(spawnMsg(e));
}

// ---------------- main loop ----------------
let lastTick = Date.now();
function tick() {
  const now = Date.now(), dt = Math.min(0.1, (now - lastTick) / 1000);
  lastTick = now;
  for (const room of [...rooms.values()]) {
    G = room;
    try { tickRoom(now, dt); } catch (err) { console.error('tick error', err); }
  }
}
function tickRoom(now, dt) {
  if (G.phase === 'playing') {
    const live = now >= G.warmUntil;
    for (const e of [...G.ents.values()]) {
      if (!e.alive) { if (now >= e.respawnAt) respawn(e); continue; }
      if (e.bot) {
        try { updateBot(e, G, dt, now, live, botApi); } catch (err) { console.error('bot error', err); }
      }
    }
    if (G.navDirty && now - G.navDirty > 1200) { G.nav = new NavGrid(G.world); G.navDirty = 0; } // bots learn about new holes in walls
    if (G.mode === 'horde') updateHorde(G, dt, now, live, mobApi);
    else if (G.mobs.length) updateMobs(G, dt, now, live, mobApi);
    if (G.mode === 'boss' && now - (G.scoreAt || 0) > 2000) { G.scoreAt = now; cast(scores()); } // keep the monster-damage scoreboard fresh
    stepProjs(dt);
    doPickups(now);
    G.snapAcc += dt;
    if (G.snapAcc >= 0.05) {
      G.snapAcc = 0;
      const p = [];
      for (const e of G.ents.values()) {
        let fl = (e.alive ? 1 : 0) | (e.grapple ? 2 : 0) | (now < e.safeUntil ? 32 : 0) | (e.duck & 2 ? 64 : 0) | (e.duck & 4 ? 128 : 0);
        for (let k = 0; k < 3; k++) if (now < e.boosts[k]) fl |= 4 << k;
        const g = e.grapple;
        p.push([e.id, r2(e.x), r2(e.y), r2(e.z), r2(e.yaw), r2(e.pitch), e.hp, e.cur, fl, g ? r2(g.x) : 0, g ? r2(g.y) : 0, g ? r2(g.z) : 0]);
      }
      if (G.mode === 'horde') { // gremlins move slowly enough to send them every other update
        G.horde.snap ^= 1;
        cast(G.horde.snap ? { t: 's', p, ...hordeSnap(G) } : { t: 's', p });
      } else cast(G.mobs.length ? { t: 's', p, m: mobSnap(G) } : { t: 's', p });
    }
    if (now >= G.endsAt) endRound();
  } else if (G.phase === 'vote') {
    if (now >= G.phaseUntil) finishVote();
  } else if (G.phase === 'results') {
    if (now >= G.phaseUntil) nextRound();
  } else if (G.phase === 'final') {
    if (now >= G.phaseUntil) toLobby();
  }
}
setInterval(tick, 33);

// ---------------- network ----------------
const num = v => typeof v === 'number' && Number.isFinite(v);
const vec3 = a => Array.isArray(a) && a.length >= 3 && num(a[0]) && num(a[1]) && num(a[2]);
const cleanLook = l => {
  const c = v => (Number.isInteger(v) && v >= 0 && v < PART_COUNT) ? v : 0;
  return { h: c(l && l.h), t: c(l && l.t), l: c(l && l.l) };
};

function applySettings(s) {
  const S = G.settings;
  if (typeof s.open === 'boolean') S.open = s.open;
  if (typeof s.monsters === 'boolean') S.monsters = s.monsters;
  if (['off', 'some', 'all'].includes(s.horde)) S.horde = s.horde;
  if (s.map === 'random' || s.map === 'shuffle' || SAVED.some(m => m.id === s.map)) S.map = s.map;
  if (['small', 'medium', 'large', 'random'].includes(s.size)) S.size = s.size;
  if (['random', 'fixed', 'roulette'].includes(s.guns)) S.guns = s.guns;
  if (Number.isInteger(s.bots) && s.bots >= 0 && s.bots <= 16) S.bots = s.bots;
  if (typeof s.skill === 'string' && Object.hasOwn(SKILLS, s.skill)) S.skill = s.skill;
  if (Number.isInteger(s.rounds) && s.rounds >= 1 && s.rounds <= 15) S.rounds = s.rounds;
  if (num(s.minutes) && s.minutes >= 1 && s.minutes <= 15) S.minutes = s.minutes;
}

const cleanCode = c => String(c || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
const sendRooms = (ws, err) => send(ws, { t: 'rooms', list: roomList(), err: err || '' });

function joinRoom(ws, room) {
  G = room;
  if (humans().length >= MAX_HUMANS) { sendRooms(ws, `Room ${room.code} is full (${MAX_HUMANS} Goobers). Try another one!`); return; }
  const ent = makeEnt(ws.who.name, ws.who.look, false, ws);
  G.ents.set(ent.id, ent); ws.ent = ent; ws.room = room;
  if (!G.hostId) G.hostId = ent.id;
  send(ws, { t: 'welcome', id: ent.id, code: G.code, phase: G.phase, settings: G.settings, saved: SAVED, urls: lanUrls(), host: G.hostId });
  cast(roster());
  if (G.phase === 'playing') {
    resetForSpawn(ent); placeAtSpawn(ent);
    send(ws, roundMsg(ent));
    cast(spawnMsg(ent), ent.id);
  }
  console.log(`${ent.name} joined room ${G.code} (${humans().length} player(s), ${rooms.size} room(s))`);
}

function leaveRoom(ws) {
  const e = ws.ent, room = ws.room;
  ws.ent = null; ws.room = null;
  if (!e || !room) return;
  G = room;
  G.ents.delete(e.id); G.votes.delete(e.id); G.skips.delete(e.id);
  const hs = humans();
  console.log(`${e.name} left room ${G.code} (${hs.length} player(s))`);
  if (!hs.length) { rooms.delete(G.code); return; } // an empty room closes
  if (G.hostId === e.id) G.hostId = hs[0].id;
  cast(roster());
}

function onMessage(ws, m) {
  if (m.t === 'hello') {
    if (ws.who) return;
    const name = String(m.name || 'Goober').replace(/[<>&]/g, '').trim().slice(0, 16) || 'Goober';
    ws.who = { name, look: cleanLook(m.look) };
    const code = cleanCode(m.room);
    if (code) {
      const room = rooms.get(code);
      if (room) joinRoom(ws, room);
      else sendRooms(ws, `Room ${code} is not around any more. Start a new one or pick one from the list.`);
    } else sendRooms(ws);
    return;
  }
  if (!ws.who) return;
  if (!ws.ent) { // on the room picker screen
    if (m.t === 'list') sendRooms(ws);
    else if (m.t === 'create') {
      if (rooms.size >= MAX_ROOMS) { sendRooms(ws, 'Wow, every room is taken right now! Join an open one or try again soon.'); return; }
      const room = newRoom(newCode(), m.open !== false);
      rooms.set(room.code, room);
      joinRoom(ws, room);
    } else if (m.t === 'join') {
      const code = cleanCode(m.code), room = rooms.get(code);
      if (room) joinRoom(ws, room);
      else sendRooms(ws, code ? `No room with the code ${code}. Check the letters and try again.` : 'Type the 4 letters of the room code first.');
    }
    return;
  }
  if (m.t === 'leave') { leaveRoom(ws); sendRooms(ws); return; }
  const e = ws.ent;
  G = ws.room;
  const now = Date.now();
  switch (m.t) {
    case 'st': {
      const d = m.d;
      if (!e.alive || G.phase !== 'playing' || !Array.isArray(d) || d.length < 10 || !d.every(num)) return;
      e.x = d[0]; e.y = d[1]; e.z = d[2]; e.yaw = d[3]; e.pitch = d[4];
      if (d[5] >= 0 && d[5] < GUN_COUNT && (e.inv & (1 << d[5]))) e.cur = d[5];
      e.grapple = d[6] & 1 ? { x: d[7], y: d[8], z: d[9] } : null;
      e.duck = d[6] & 6; // 2 = crouching, 4 = sliding
      break;
    }
    case 'shot': {
      const W = WEAPONS[m.w];
      if (!e.alive || G.phase !== 'playing' || now < G.warmUntil || !W || W.kind !== 'hit' || !(e.inv & (1 << m.w))) return;
      if (now - e.lastFire < W.cd * 700) { // too soon for a new trigger pull: only the rest of a burst may pass
        if (!W.burst || e.burstW !== m.w || e.burstN >= W.burst) return;
        e.burstN++;
      } else { e.lastFire = now; e.burstW = m.w; e.burstN = 1; }
      if (vec3(m.o) && Array.isArray(m.e)) cast({ t: 'shot', id: e.id, w: m.w, o: m.o.slice(0, 3), e: m.e.slice(0, 12).filter(vec3) }, e.id);
      if (Array.isArray(m.h)) for (const h of m.h.slice(0, 8)) {
        if (!Array.isArray(h) || !num(h[1])) continue;
        const target = G.ents.get(h[0]), dm = Math.min(h[1], W.dmg * W.pellets * 1.6);
        if (target) { if (target !== e) damage(target, e.id, dm, m.w); continue; }
        const mob = G.mobs.find(o => o.id === h[0]);
        if (mob) hurtMob(G, mob, e.id, dm, m.w, mobApi);
      }
      break;
    }
    case 'fire': {
      const W = WEAPONS[m.w];
      if (!e.alive || G.phase !== 'playing' || now < G.warmUntil || !W || W.kind !== 'proj' || !(e.inv & (1 << m.w))) return;
      if (now - e.lastFire < W.cd * 700 || !vec3(m.o) || !vec3(m.d)) return;
      const l = Math.hypot(m.d[0], m.d[1], m.d[2]);
      if (l < 0.5) return;
      e.lastFire = now;
      spawnProj(e, m.w, m.o, [m.d[0] / l, m.d[1] / l, m.d[2] / l]);
      break;
    }
    case 'vote': {
      if (G.phase !== 'vote' || !G.voteOpen) return;
      G.votes.set(e.id, !!m.v);
      cast({ t: 'votes', ...tally() });
      if (humans().every(h => G.votes.has(h.id))) G.phaseUntil = Math.min(G.phaseUntil, now + 1500);
      break;
    }
    case 'skip': { // vote to skip a monster round: more than half of the players must agree
      if (G.phase !== 'playing' || G.mode !== 'boss' || G.bossRes) return;
      G.skips.add(e.id);
      const need = Math.floor(humans().length / 2) + 1;
      cast({ t: 'skipv', n: G.skips.size, need });
      if (G.skips.size >= need) { G.bossRes = 'skip'; endRound(); }
      break;
    }
    case 'set': {
      if (e.id !== G.hostId || G.phase !== 'lobby' || !m.s || typeof m.s !== 'object') return;
      applySettings(m.s);
      cast({ t: 'settings', settings: G.settings });
      break;
    }
    case 'start': {
      if (e.id === G.hostId && G.phase === 'lobby') startMatch();
      break;
    }
    case 'del': {
      if (e.id !== G.hostId || G.phase !== 'lobby') return;
      const i = SAVED.findIndex(s => s.id === m.id);
      if (i < 0) return;
      try { fs.unlinkSync(path.join(MAPS, SAVED[i].id + '.json')); } catch { /* already gone */ }
      SAVED.splice(i, 1);
      castAll({ t: 'saved', saved: SAVED });
      for (const r of rooms.values()) { // any room that had this map picked goes back to random
        if (r.settings.map !== m.id) continue;
        r.settings.map = 'random';
        G = r; cast({ t: 'settings', settings: r.settings });
      }
      G = ws.room;
      break;
    }
  }
}

const wss = new WebSocketServer({ server, perMessageDeflate: { threshold: 2048 }, maxPayload: 64 * 1024 });
wss.on('connection', ws => {
  if (wss.clients.size > MAX_SOCKETS) { ws.close(); return; }
  ws.on('message', data => {
    let m;
    try { m = JSON.parse(data.toString()); } catch { return; }
    if (!m || typeof m !== 'object') return;
    try { onMessage(ws, m); } catch (err) { console.error('message error', err); }
  });
  ws.on('close', () => { try { leaveRoom(ws); } catch (err) { console.error('leave error', err); } });
  ws.on('error', () => { });
});
// A little ping keeps quiet connections (someone waiting in a lobby) from being dropped.
setInterval(() => { for (const c of wss.clients) if (c.readyState === 1) c.ping(); }, 25000);

// When the host stops the server (a new version going live, or Ctrl+C), shut down politely
// with a normal exit, so it is not reported as a crash.
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    console.log(`Got ${sig}, shutting down.`);
    for (const c of wss.clients) c.close(1001);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500).unref();
  });
}

server.listen(PORT, () => {
  console.log('\n  GRAPPLE GOOBERS server is running!\n');
  console.log(`  On this PC:        http://localhost:${PORT}`);
  for (const u of lanUrls()) console.log(`  On the same Wi-Fi: ${u}`);
  console.log('\n  Leave this window open while you play. Close it to stop the game.\n');
});
