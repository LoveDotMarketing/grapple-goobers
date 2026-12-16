// Grapple Goobers game server: serves the web page and runs the match
// (rounds, bots, pickups, rockets, scores, map voting and saved maps).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { generateMap } from './shared/mapgen.js';
import { World, stepProjectile, rayBox, PR, PH, EYE, DUCK_H, F_DECO, F_GONE, F_SAFE, F_GROUND } from './shared/physics.js';
import { initDestruct, carve, crater, chip, flushDestruct, navTick } from './server/destruct.js';
import * as Elem from './server/elements.js';
import * as Hz from './server/hazards.js';
import { WEAPONS, GUN_COUNT, ALL_GUNS, BOOSTS, SIZES, PART_COUNT, MAX_HP } from './shared/constants.js';
import { NavGrid, initBot, updateBot, botHurt, BOT_NAMES, SKILLS } from './server/bots.js';
import { spawnBoss, spawnMinis, updateMobs, hurtMob, mobSnap } from './server/monsters.js';
import { startHorde, updateHorde, hordeSnap } from './server/horde.js';
import { RG, roundKind, WMODS, ABILITIES, AMODS, AUGMENTS, STATS, POWERS, CLASSES, GMODS, MYTHICS, BONK, priceOf, lv, newBuild, bodyStats, gunFor, abilityFor, augCount, addMod, SLOTS, slotPrice, slotRoll, smashStats, GOD, MUTATORS, HOT_N, isHot, mut, srcMul, rerollCost } from './shared/rogue.js';
import * as Powers from './server/powers.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const MAPS = path.join(DATA, 'maps');
const MAX_HUMANS = 16;  // players per room
const MAX_ROOMS = 40;   // rooms at once (keeps a public server from being flooded)
const MAX_SAVED = 200;  // saved maps kept on disk
const MAX_SOCKETS = 400;
const BOSS_EVERY = Number(process.env.BOSS_EVERY) || 3; // a monster round every this many rounds
const TEST_FX = process.env.TEST_FX || null;
const TEST_RG_ROUND = Number(process.env.TEST_RG_ROUND) || 1; // for testing: start a rogue-like match at this round
// more switches for testing a rogue-like match (they do nothing unless set on the server): starting guns, gold, tier 2/3 gun modifiers, faster letters
function testBuild(e) {
  const E = process.env, b = e.rg;
  b.pows.push(...TEST_RG_POWS.filter(k => POWERS[k]));
  if (CLASSES[E.TEST_RG_CLS]) b.cls = E.TEST_RG_CLS;
  if (E.TEST_RG_INV) e.inv = Number(E.TEST_RG_INV) | 1;
  if (E.TEST_RG_GOLD) b.gold = Number(E.TEST_RG_GOLD);
  for (const k of (E.TEST_RG_GMODS || '').split(',')) if (GMODS[k]) (b.gmods[GMODS[k].gun] = b.gmods[GMODS[k].gun] || []).push(k);
  if (MYTHICS[E.TEST_RG_MYTH]) b.myth = E.TEST_RG_MYTH;
}
if (process.env.TEST_LETTER_MS) { RG.letterEvery = Number(process.env.TEST_LETTER_MS); RG.letterFirst = 500; }
const TEST_RG_POWS = (process.env.TEST_RG_POWS || '').split(',').filter(Boolean); // for testing: human players start with these powers           // for testing: give round 1 a twist ('bonus' or 'minis')
// how big a hole a blast of radius r makes (half its width, metres); demolition = 1 + 0.5 per Demolisher augment
const holeSize = (r, demo = 1) => Math.min(6, Math.max(0.7, r * 0.34)) * demo;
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
    settings: { open, map: 'random', size: 'medium', guns: 'random', bots: 3, skill: 'easy', rounds: 5, minutes: 3, monsters: true, horde: 'off', mode: 'classic' },
    ents: new Map(), nextId: 1, hostId: 0,
    round: 0, map: null, world: null, nav: null, savedId: null,
    pickups: [], projs: [], nextProj: 1, roundGun: -1,
    endsAt: 0, warmUntil: 0, phaseUntil: 0, votes: new Map(), voteOpen: false, snapAcc: 0,
    // modes: 'pvp', 'boss' (monster round) or 'horde' (everyone against waves of gremlins); fx is this round's twist ('bonus' guns or 'minis'), pendingFx the next one's
    rogue: false, rounds: 5, ffa: false, // rogue = a rogue-like match is running; ffa = a giant is about but Goobers still fight each other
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

// TICK_LOG=1 (testing): also count what goes out over the network, by message type
const NET = { bytes: 0, by: {} };
const netCount = (obj, s, n) => { if (!PROF || !n) return; NET.bytes += s.length * n; const k = obj.t || '?', o = NET.by[k] || (NET.by[k] = [0, 0]); o[0] += n; o[1] += s.length * n; };
// Only big messages (a new map, a round start) are compressed. Compressing the small ones that go out 20 times a second cost
// a lot of server time (once per player per message) and saved little.
const ZIP_OVER = 16384, zip = s => ({ compress: s.length > ZIP_OVER });
function send(ws, obj) { if (ws && ws.readyState === 1) { const s = JSON.stringify(obj); ws.send(s, zip(s)); netCount(obj, s, 1); } }
function cast(obj, exceptId) {
  const s = JSON.stringify(obj), o = zip(s); let n = 0;
  for (const e of G.ents.values()) if (e.ws && e.id !== exceptId && e.ws.readyState === 1) { e.ws.send(s, o); n++; }
  netCount(obj, s, n);
}
function castAll(obj) { // to every player in every room
  const s = JSON.stringify(obj);
  for (const r of rooms.values()) for (const e of r.ents.values()) if (e.ws && e.ws.readyState === 1) e.ws.send(s, zip(s));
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
    rg: G.rogue ? newBuild() : null, rs: 0, abilAt: [0, 0], frenzyUntil: 0, hurtAt: 0, regenAcc: 0, usedSecond: 0, ready: false, rgDirty: false,
  };
}
const roster = () => ({ t: 'roster', host: G.hostId, list: [...G.ents.values()].map(e => ({ id: e.id, name: e.name, look: e.look, bot: e.bot, kills: e.kills, deaths: e.deaths, wins: e.wins, total: e.total, dmg: e.dmg, score: e.rg ? e.rg.score : 0, gold: e.rg ? e.rg.gold : 0 })) });
const scores = () => ({ t: 'score', s: [...G.ents.values()].map(e => [e.id, e.kills, e.deaths, e.wins, e.total, e.dmg, e.rg ? e.rg.score : 0, e.rg ? e.rg.gold : 0]) });

function lanUrls() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) {
    if (a.family === 'IPv4' && !a.internal) out.push(`http://${a.address}:${PORT}`);
  }
  return out;
}

// ---------------- spawning ----------------
function resetForSpawn(e) {
  e.hp = e.rg ? bodyStats(e.rg).maxHp : MAX_HP; e.alive = true; e.duck = 0; e.grapple = null; e.grappleT = 0; e.vx = e.vy = e.vz = 0; e.onGround = false; e.boosts = [0, 0, 0];
  e.frenzyUntil = 0;
  if (G.rogue) { if (!(e.inv & (1 << e.cur))) e.cur = 0; } // rogue-like: you keep the guns you have collected
  else if (G.mode === 'boss') { e.inv = ALL_GUNS; e.cur = 2; } // everybody gets every gun to fight the giant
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
  const h = G.world.raycast(s.x, s.y + 2.6, s.z, 0, -1, 0, 2.6); // rubble on the spot: stand on it
  if (h) e.y = h.y + 0.02;
}
const spawnMsg = e => ({ t: 'spawn', id: e.id, x: e.x, y: e.y, z: e.z, yaw: e.yaw, inv: e.inv, cur: e.cur });

// ---------------- rounds ----------------
const DROP_SLOTS = 8, DROP_MS = Number(process.env.TEST_DROP_MS) || 45000; // dropped guns lie around for 45 seconds
function dropGun(e, w, now) {
  if (!e.alive || G.phase !== 'playing' || !Number.isInteger(w) || w <= 0 || w >= GUN_COUNT || !(e.inv & (1 << w)) || now < (e.dropAt || 0)) return; // the Pew Pew stays with you
  let i = -1, old = Infinity;
  for (let j = 0; j < G.pickups.length; j++) { // a free slot, or else the one that has been lying around longest
    const p = G.pickups[j]; if (!p.drop) continue;
    if (!p.on) { i = j; break; }
    if (p.until < old) { old = p.until; i = j; }
  }
  if (i < 0) return;
  e.dropAt = now + 250;
  e.inv &= ~(1 << w);
  if (e.cur === w) { e.cur = 0; while (e.cur < GUN_COUNT - 1 && !(e.inv & (1 << e.cur))) e.cur++; }
  const h = G.world.raycast(e.x, e.y + 0.4, e.z, 0, -1, 0, 60), p = G.pickups[i];
  p.t = w; p.x = e.x; p.z = e.z; p.y = (h ? h.y : G.world.groundH(e.x, e.z)) + 0.15; p.on = true; p.until = now + DROP_MS; p.by = e.id; // "by": no grabbing it back until you step away
  cast({ t: 'drop', id: e.id, w, inv: e.inv, cur: e.cur });
  cast({ t: 'pon', i, k: w, x: p.x, y: p.y, z: p.z });
  if (e.rg) e.rgDirty = true;
}
// F at a gamble machine (rogue-like)
function playSlot(e, i, now) {
  const p = G.pickups[i], b = e.rg;
  if (!b || !p || p.k !== 'm' || !e.alive || G.phase !== 'playing' || now < G.warmUntil || now < (e.slotAt || 0)) return;
  if (Math.hypot(e.x - p.x, e.z - p.z) > 3 || Math.abs(e.y - p.y) > 2.5) return;
  const s = p.t, cost = slotPrice(b, s);
  if (b.gold < cost) { send(e.ws, { t: 'slot', i, s, r: 'poor', cost }); return; }
  e.slotAt = now + 900;
  b.gold -= cost; if (!b.slot) b.slot = [0, 0]; b.slot[s]++;
  const hp0 = bodyStats(b).maxHp, out = slotRoll(b, s, e.cur);
  const hp1 = bodyStats(b).maxHp; // Thick Skin or Glass Cannon may have come or gone
  if (hp1 > hp0) e.hp += hp1 - hp0; e.hp = Math.min(e.hp, hp1);
  if (out.c === 'pow' || out.c === 'aug') G.showDirty = true;
  send(e.ws, { t: 'slot', i, s, cost, w: e.cur, ...out });
  cast({ t: 'slotfx', i, id: e.id, s, r: out.r, c: out.c, k: out.k, n: out.n, w: e.cur }); // everyone sees who gambled and how it went
  sendRg(e);
}
function buildPickups() {
  G.pickups = [];
  const m = G.map, s = G.settings, bonus = G.fx === 'bonus'; // a bonus round has guns and boosts everywhere
  if (s.guns !== 'roulette' || G.rogue) {
    let spots = m.gunSpots.slice();
    if (s.guns === 'random') shuffle(spots);
    // fixed spots: the map only knows the older guns, so every 4th spot holds the Rat-a-Tat
    spots.forEach((g, i) => G.pickups.push({ k: 'g', t: s.guns === 'random' ? 1 + rand(GUN_COUNT - 1) : i % 4 === 3 ? 4 : g.w, x: g.x, y: g.y, z: g.z, on: true, at: 0 }));
  }
  // empty slots for guns that players drop (R); the pickup list is fixed for the round, so they are made up front
  if (G.roundGun < 0) for (let i = 0; i < DROP_SLOTS; i++) G.pickups.push({ k: 'g', t: 1, x: 0, y: -50, z: 0, on: false, at: Infinity, drop: true, until: 0, by: 0 });
  const bs = shuffle(m.boostSpots.slice()).slice(0, Math.max(3, Math.round(m.boostSpots.length * (bonus ? 0.5 : 0.25))));
  for (const b of bs) G.pickups.push({ k: 'b', t: rand(3), x: b.x, y: b.y, z: b.z, on: true, at: 0 });
  if (G.rogue) { // B-O-N-K letters: two empty slots that the letter timer fills in, up on roofs and other high places
    G.letterSpots = letterSpots(m); G.letterAt = Date.now() + 4000 + RG.letterFirst;
    for (let i = 0; i < 2; i++) G.pickups.push({ k: 'l', t: 0, x: 0, y: -50, z: 0, on: false, at: Infinity, until: 0, guard: -1 });
  }
  if (G.rogue) { // gamble machines: two of each kind, spread out, on spots no boost or gun is using
    const taken = m.gunSpots.concat(bs), spots = [];
    for (const c of shuffle(m.boostSpots.filter(b => !bs.includes(b))).concat(shuffle(m.spawns.slice()))) {
      if (spots.length >= 4) break;
      if (spots.some(q => Math.hypot(q.x - c.x, q.z - c.z) < 14) || taken.some(q => Math.hypot(q.x - c.x, q.z - c.z) < 2.5)) continue;
      spots.push(c);
    }
    spots.forEach((c, i) => G.pickups.push({ k: 'm', t: i % 2, x: c.x, y: c.y, z: c.z, on: true, at: Infinity }));
  }
  if (G.rogue) { // little permanent bonuses lying around the map; each can be grabbed once per round
    const n = Math.min(m.spawns.length, 5 + humans().length * 2);
    shuffle(m.spawns.slice()).slice(0, n).forEach((sp, i) => G.pickups.push({ k: 's', t: i === 0 || Math.random() < 0.15 ? STATS.length - 1 : rand(STATS.length - 1), x: sp.x, y: sp.y + 0.15, z: sp.z, on: true, at: Infinity })); // always at least one re-roll token
  }
}

// Where B-O-N-K letters can appear: their own pool of spots, up high. Flat tops of solid things at least 4 m up with room to stand.
function letterSpots(m) {
  const out = [], lim = m.half - 2;
  const free = (x, y, z) => !m.boxes.some(b => !(b.f & (F_DECO | F_GONE)) && x + 0.4 > b.x0 && x - 0.4 < b.x1 && z + 0.4 > b.z0 && z - 0.4 < b.z1 && y + 1.9 > b.y0 && y + 0.05 < b.y1);
  for (const b of m.boxes) {
    if ((b.f & (F_DECO | F_GONE)) || b.y1 < 4 || b.y1 > 45 || b.x1 - b.x0 < 1.6 || b.z1 - b.z0 < 1.6) continue;
    const x = (b.x0 + b.x1) / 2, z = (b.z0 + b.z1) / 2;
    if (Math.abs(x) > lim || Math.abs(z) > lim || !free(x, b.y1, z)) continue;
    out.push({ x, y: b.y1 + 0.15, z });
  }
  return out.length >= 4 ? out : m.spawns.map(s => ({ x: s.x, y: s.y + 0.15, z: s.z }));
}
// Every so often a letter appears at one of those spots (two at most). A letter nobody fetches hops to a new spot every 30 seconds.
// while a letter sits somewhere, what it stands on cannot be broken
function guardUnder(p, on) {
  const B = G.map.boxes;
  if (p.guard >= 0 && B[p.guard]) { B[p.guard].f &= ~F_SAFE; p.guard = -1; }
  if (!on) return;
  const h = G.world.raycast(p.x, p.y + 0.3, p.z, 0, -1, 0, 3), i = h && h.s >= 0 ? G.world.idx[h.s] : -1;
  if (i >= 0 && !(B[i].f & F_SAFE)) { B[i].f |= F_SAFE; p.guard = i; }
}
function letterTick(now) {
  const slots = G.pickups.map((p, i) => [p, i]).filter(([p]) => p.k === 'l');
  const okSpot = sp => G.world.hit(sp.x, sp.y + 0.05, sp.z) < 0 && !!G.world.raycast(sp.x, sp.y + 0.3, sp.z, 0, -1, 0, 3); // not blown up or blocked since the round began
  const freshSpot = p => { for (let k = 0; k < 8; k++) { const sp = G.letterSpots[rand(G.letterSpots.length)]; if (okSpot(sp) && Math.hypot(sp.x - p.x, sp.z - p.z) > 8) return sp; } return null; };
  for (const [p, i] of slots) if (p.on && now >= p.until) { // time to move
    const sp = freshSpot(p); p.until = now + RG.letterMove;
    if (sp) { p.x = sp.x; p.y = sp.y; p.z = sp.z; guardUnder(p, true); cast({ t: 'pon', i, k: p.t, x: r2(p.x), y: r2(p.y), z: r2(p.z), mv: 1 }); }
  }
  if (now < G.letterAt) return;
  G.letterAt = now + RG.letterEvery;
  const slot = slots.find(([p]) => !p.on); if (!slot || !G.letterSpots.length) return;
  const [p, i] = slot, sp = freshSpot({ x: 1e6, z: 1e6 });
  if (!sp) return; // no usable spot right now: try again next time
  // a letter somebody still needs, if there is one
  let need = 0; for (const h of humans()) if (h.rg && !h.rg.bonk) need |= ~h.rg.letters & 15;
  const opts = [0, 1, 2, 3].filter(l => need & (1 << l));
  p.t = opts.length ? opts[rand(opts.length)] : rand(4); p.x = sp.x; p.y = sp.y; p.z = sp.z; p.on = true; p.until = now + RG.letterMove; guardUnder(p, true);
  cast({ t: 'pon', i, k: p.t, x: r2(p.x), y: r2(p.y), z: r2(p.z) });
}
function roundMsg(e) {
  const now = Date.now();
  return {
    t: 'round', n: G.round, of: G.rounds, map: G.map, guns: G.settings.guns, gun: G.roundGun, saved: !!G.savedId,
    gone: G.gone, weather: G.weather, hz: Hz.hazardList(G), mode: G.mode, fx: G.fx, rg: G.rogue, gold2: G.rogue && G.gold2, ffa: G.ffa, kind: G.rogue ? roundKind(G.round) : '', boss: G.mode === 'boss' && G.mobs[0] ? G.mobs[0].kind : -1, giants: G.mode === 'boss' ? G.mobs.filter(o => !o.mini && o.horde === undefined).length : 0,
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
  G.rogue = G.settings.mode === 'rogue'; G.rounds = G.rogue ? RG.rounds : G.settings.rounds; G.ffa = false;
  G.goldDone = false; G.gold2 = false; G.gold2Next = false; // rogue-like: has the double gold round happened / is it this round / is it the next one
  G.waveNo = Number(process.env.TEST_WAVE) || 0; // the horde's wave number carries on from one horde round to the next for the whole match
  syncBots();
  G.round = 0; G.roundGun = -1; G.pendingFx = null;
  if (G.rogue) { // everyone starts with just the Pew Pew and some pocket money, then goes shopping
    rollMatchTwists();
    for (const e of G.ents.values()) { e.rg = newBuild(); e.inv = 1; e.cur = 0; if (!e.bot) testBuild(e); }
    G.round = TEST_RG_ROUND - 1;
    cast(roster());
    toShop();
  } else { for (const e of G.ents.values()) e.rg = null; nextRound(); }
}

// Every rogue-like match: one mutator that favours some kind of build, and a handful of hot items (30% off, twice as likely).
// Both change from match to match, so no single build is always the best plan. TEST_MUT=<key> picks the mutator.
function rollMatchTwists() {
  const keys = Object.keys(MUTATORS);
  G.mut = MUTATORS[process.env.TEST_MUT] ? process.env.TEST_MUT : keys[rand(keys.length)];
  const all = [...Object.keys(WMODS).map(k => 'wmod:' + k), ...Object.keys(AMODS).map(k => 'amod:' + k), ...Object.keys(ABILITIES).map(k => 'abil:' + k), ...Object.keys(AUGMENTS).map(k => 'aug:' + k), ...Object.keys(POWERS).map(k => 'pow:' + k)];
  G.hot = [];
  while (G.hot.length < HOT_N && all.length) G.hot.push(all.splice(rand(all.length), 1)[0]);
}
const twists = e => { if (e.rg) { e.rg.mut = G.mut || null; e.rg.hot = G.hot || []; } }; // every build knows the match's twists (the browser does the sums too)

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
    map = generateMap(Number(process.env.TEST_SEED) || ((Math.random() * 4294967296) >>> 0), size); // (TEST_SEED: the same map every time, for measuring)
  }
  G.mapJson = JSON.stringify(map); // the map as it was before anything got broken (this is what "save this map" keeps)
  G.map = map; G.world = new World(map); G.nav = new NavGrid(G.world);
  G.gone = []; G.navTiles = new Set();
  if (s.guns === 'roulette' && !G.rogue) { let g; do { g = rand(GUN_COUNT); } while (g === G.roundGun); G.roundGun = g; } else G.roundGun = -1;
  // every 3rd round is a monster round; the round after one gets a twist that depends on how it went
  G.mode = s.monsters && G.round % BOSS_EVERY === 0 ? 'boss' : 'pvp';
  // horde rounds: everyone teams up against waves of gremlins (every round, or every other round)
  if (G.mode === 'pvp' && (s.horde === 'all' || (s.horde === 'some' && G.round % 2 === 0))) G.mode = 'horde';
  G.ffa = false;
  if (G.rogue) { // rogue-like: odd rounds Goober vs Goober, even rounds the horde, the last round a free-for-all with a giant
    const kind = roundKind(G.round);
    G.mode = kind === 'pvp' ? 'pvp' : kind === 'pve' ? 'horde' : 'boss';
    G.ffa = kind === 'final'; G.pendingFx = null;
    G.gold2 = G.gold2Next; G.gold2Next = false;
  }
  if (G.mode === 'pvp') { G.fx = G.pendingFx; G.pendingFx = null; } else G.fx = null;
  if (TEST_FX && G.round === 1 && G.mode === 'pvp') G.fx = TEST_FX;
  G.mobs = []; G.bossRes = null; G.skips = new Set();
  buildPickups();
  // the map can be broken now; what collectibles stand on (and where letters turn up) cannot
  initDestruct(G, G.pickups.filter(p => p.y > -40 && !p.drop).map(p => ({ x: p.x, y: p.y, z: p.z })));
  Elem.initElements(G); // fire, water and ice on the map
  Hz.startHazards(G, G.pickups.filter(p => p.y > -40), Date.now()); // this round's weather, and barrels / hydrants / cryo tanks
  G.projs = []; G.votes = new Map();
  const now = Date.now();
  G.warmUntil = now + 4000; G.endsAt = G.warmUntil + s.minutes * 60000;
  G.phase = 'playing';
  for (const e of G.ents.values()) { e.ramHit = {}; e.knockAt = 0; e.alive = false; e.kills = 0; e.deaths = 0; e.dmg = 0; e.rs = 0; e.usedSecond = 0; e.abilAt = [0, 0]; }
  for (const e of G.ents.values()) { resetForSpawn(e); placeAtSpawn(e); e.safeUntil = G.warmUntil + 1500; }
  if (G.mode === 'boss') {
    const b = spawnBoss(G); G.bossName = b.name;
    if (G.ffa) { // the rogue-like final: one more giant for every 3 Goobers in the room (up to 4), each with less health as Goobers are busy with each other too
      const n = Math.min(4, 1 + Math.floor(G.ents.size / 3)), all = [b];
      while (all.length < n) all.push(spawnBoss(G, all.map(o => o.kind)));
      for (const o of all) o.hp = o.maxHp = Math.round(o.maxHp * (n > 1 ? 0.4 : 0.5));
      if (n > 1) G.bossName = all.map(o => o.name).join(', ');
    }
  }
  else if (G.mode === 'horde') startHorde(G, now); // picks up at the wave the last horde round got to
  G.horde = G.mode === 'horde' ? G.horde : null;
  if (G.ffa) startHorde(G, now); // the rogue-like final: the giants AND the horde (smaller waves)
  else if (G.fx === 'minis') spawnMinis(G);
  cast(roster());
  if (G.rogue) { // anyone who did not choose a class in time gets a random one
    const keys = Object.keys(CLASSES);
    for (const e of G.ents.values()) {
      if (!e.rg) continue;
      if (!e.rg.cls && G.round >= RG.classRound) e.rg.cls = keys[rand(keys.length)];
      while (e.rg.cls && e.rg.pend > 0) autoClass(e); // class choices nobody made: power up first, then a random extra class
      autoBonk(e);
      e.rg.god = G.round >= RG.rounds ? 2 : G.round >= RG.rounds - 1 ? 1 : 0; // the last two rounds: everyone becomes a god (see GOD)
      e.rg.need = e.rg.need2 = false; e.hp = bodyStats(e.rg).maxHp;
    }
    Powers.resetRound(G);
  }
  for (const e of G.ents.values()) if (e.ws) { send(e.ws, roundMsg(e)); if (e.rg) sendRg(e); }
  if (G.rogue) cast(Powers.showMsg(G));
  console.log(`Round ${G.round}/${G.rounds}: "${map.name}" (${map.size}, ${map.boxes.length} boxes)${G.mode === 'boss' ? ' MONSTER ROUND: ' + G.bossName : G.mode === 'horde' ? ' HORDE ROUND' : G.fx ? ' twist: ' + G.fx : ''}`);
}

function endRound() {
  let winners, boss = null;
  if (G.rogue) { // the round goes to whoever scored the most in it; everyone gets some gold to spend
    const list = [...G.ents.values()].sort((a, b) => b.rs - a.rs);
    const top = list.length ? list[0].rs : 0;
    winners = top > 0 ? list.filter(e => e.rs === top) : [];
    for (const e of G.ents.values()) if (e.rg) e.rg.gold += RG.roundGold;
    boss = { rogue: true, kind: roundKind(G.round), wave: G.horde && G.mode === 'horde' ? G.horde.wave : 0, bossRes: G.bossRes, name: G.bossName };
  } else if (G.mode === 'boss') {
    // won = the giant was beaten in time. The round goes to whoever hurt it the most.
    const res = G.bossRes || 'lost', last = G.round >= G.rounds;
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
  G.voteOpen = !G.savedId && !G.rogue; G.votes = new Map(); // rogue-like has a shop between rounds instead of the map vote
  G.phase = 'vote'; G.phaseUntil = Date.now() + (G.voteOpen ? 15000 : 8000);
  cast(scores());
  cast({ t: 'roundEnd', n: G.round, of: G.rounds, winners: winners.map(e => e.id), canVote: G.voteOpen, ms: G.phaseUntil - Date.now(), last: G.round >= G.rounds, name: G.map.name, boss });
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
        const rec = { id, name: G.map.name, size: G.map.size, savedAt: Date.now(), map: JSON.parse(G.mapJson) };
        fs.writeFileSync(path.join(MAPS, id + '.json'), JSON.stringify(rec));
        SAVED.push({ id, name: rec.name, size: rec.size, at: rec.savedAt });
        saved = true;
        castAll({ t: 'saved', saved: SAVED });
      } catch (err) { console.error('Could not save map:', err.message); }
    }
    cast({ t: 'voteResult', saved, full, name: G.map.name, yes, no });
  }
  G.voteOpen = false;
  if (G.round >= G.rounds) {
    const sc = e => e.rg ? e.rg.score : 0;
    const list = [...G.ents.values()].sort((a, b) => G.rogue ? sc(b) - sc(a) : (b.wins - a.wins || b.total - a.total));
    const champs = !list.length ? [] : G.rogue ? list.filter(e => sc(e) === sc(list[0])).map(e => e.id) : list.filter(e => e.wins === list[0].wins && e.total === list[0].total).map(e => e.id);
    G.phase = 'final'; G.phaseUntil = Date.now() + 15000;
    cast(scores());
    cast({ t: 'final', champs, ms: 15000 });
  } else {
    G.phase = 'results'; G.phaseUntil = Date.now() + 3500;
  }
}

function toLobby() {
  G.phase = 'lobby'; G.round = 0; G.rogue = false; G.ffa = false;
  for (const e of [...G.ents.values()]) if (e.bot) G.ents.delete(e.id);
  for (const e of G.ents.values()) e.alive = false;
  cast({ t: 'lobby' });
  cast(roster());
}

// ---------------- combat ----------------
function damage(e, byId, amt, w) {
  if (!e || !e.alive || G.phase !== 'playing') return;
  if (G.mode !== 'pvp' && !G.ffa && byId !== e.id && G.ents.has(byId)) return; // in monster and horde rounds everyone is on the same team
  const now = Date.now();
  if (now < e.safeUntil) return;
  const k0 = G.ents.get(byId);
  if (e.rg) amt *= bodyStats(e.rg).taken; // Bruisers shrug some of it off
  if (e.markUntil > now) amt *= 1.25;     // Marked (a Pew Pew modifier)
  const src = Powers.srcOf(w); // gun, ram or ability: the attacker's damage boosts and on-hit powers ride on all three
  if (k0 && k0 !== e && k0.rg && src) { amt *= Powers.outMul(k0, src); amt += Powers.onHit(G, mobApi, k0, e, amt, now, w); }
  amt = Math.round(amt);
  if (!(amt > 0) || !e.alive) return;
  e.hp -= amt; e.hurtAt = now;
  if (e.bot) botHurt(e, k0 || G.mobs.find(o => o.id === byId), now); // a bot notices what hurt it
  if (e.rg) {
    if (w === -2 && augCount(e.rg, 'thorns')) { const mob = G.mobs.find(o => o.id === byId); if (mob) hurtMob(G, mob, e.id, 20 * augCount(e.rg, 'thorns'), -5, mobApi); } // Spiky
    if (w === Powers.RAM_W && k0 && k0 !== e && k0.alive && augCount(e.rg, 'thorns') && now - (e.thornAt || 0) > 300) { // Spiky vs a rammer: it hurts them, with your on-hit powers
      e.thornAt = now; const t = 20 * augCount(e.rg, 'thorns'); damage(k0, e.id, t + Powers.onHit(G, mobApi, e, k0, t, now, -5), -5);
    }
    if (e.hp <= 0 && e.rg.myth === 'phoenix' && now >= (e.phoenixAt || 0)) { // Phoenix (mythic): up again at full health in a burst of fire
      e.phoenixAt = now + 45000; e.hp = bodyStats(e.rg).maxHp; e.safeUntil = now + 1500; e.burnUntil = 0;
      cast({ t: 'abil', id: e.id, k: 'phoenix' });
      Powers.publicBlast(G, mobApi, e, e.x, e.y + 0.9, e.z, 7, 90, now, 4);
      for (let k = 0; k < 8; k++) { const a = k * 0.785; Elem.addFire(G, e.x + Math.cos(a) * 3.2, e.y + 0.5, e.z + Math.sin(a) * 3.2, 80, e.id); } // a ring of fire around the reborn Phoenix
    }
    if (e.hp <= 0 && e.usedSecond < augCount(e.rg, 'second')) { e.usedSecond++; e.hp = 1; e.safeUntil = now + 2000; cast({ t: 'abil', id: e.id, k: 'second' }); } // Second Wind
  }
  if (k0 && k0 !== e && k0.rg) onDealt(k0, amt, w);
  cast({ t: 'dmg', to: e.id, by: byId, a: amt, hp: Math.max(0, e.hp) });
  if (e.hp <= 0) {
    e.hp = 0; e.alive = false; e.grapple = null; e.deaths++; e.respawnAt = now + 3000;
    const k = G.ents.get(byId);
    if (k && k !== e) { k.kills++; k.total++; award(k, RG.player.score, RG.player.gold); }
    Powers.onDeath(e); G.showDirty = true; // (an emptied Soul Jar must show as empty)
    if (k && k !== e && k.rg) Powers.onBonk(G, mobApi, k, e, now);
    cast({ t: 'kill', k: byId, v: e.id, w });
    cast(scores());
    const gifts = augCount(e.rg, 'gift');
    if (gifts) explode({ id: 0, by: e.id, w: 3, x: e.x, y: e.y + 0.9, z: e.z, dmg: 90 * gifts, radius: Math.min(12, 5 + gifts), noSelf: true }); // Parting Gift
  }
}

// E (optional) = the gun as this Goober fires it in a rogue-like match (see gunFor)
function spawnProj(owner, w, o, d, E) {
  const W = E || WEAPONS[w];
  const p = { id: G.nextProj++, by: owner.id, w, x: o[0], y: o[1], z: o[2], vx: d[0] * W.speed, vy: d[1] * W.speed + (W.grav ? 3 : 0), vz: d[2] * W.speed, t: 0, grav: W.grav || 0, fuse: W.fuse, rest: false };
  if (E) { p.water = E.water; p.dmg = E.dmg; p.radius = E.radius; p.crit = E.crit; p.leech = E.leech; p.gm = E.gm || []; p.impact = p.gm.includes('g_impact'); p.noSelf = p.gm.includes('r_jet'); p.abil = !!E.abil; p.hunter = p.abil ? 1 : Math.pow(1.4, augCount(owner.rg, 'hunter')); }
  G.projs.push(p);
  cast({ t: 'proj', id: p.id, by: p.by, w, o: [r2(p.x), r2(p.y), r2(p.z)], v: [r2(p.vx), r2(p.vy), r2(p.vz)], k: E && E.look });
}

function explode(p) {
  if (p.water) { // a Water Balloon: no bang, it soaks everything around (fires go out, enemies standing in it get Wet)
    cast({ t: 'boom', id: p.id, x: r2(p.x), y: r2(p.y), z: r2(p.z), w: p.w, by: p.by, r: p.water, wet: 1 });
    Elem.splash(G, p.x, p.y, p.z, p.water, 100); return;
  }
  if (p.gm && p.gm.length) {
    const owner0 = G.ents.get(p.by);
    if (Powers.onBlast(G, mobApi, p, Date.now())) { cast({ t: 'boom', id: p.id, x: r2(p.x), y: r2(p.y), z: r2(p.z), w: p.w, by: p.by, r: 0.6 }); return; } // a black hole opens instead of a bang
    if (p.gm.includes('r_cluster') && owner0) { // Cluster Rocket: three bomblets fly out in different directions and go off a moment later
      // They start a step back along the way the rocket came (so they are never inside the wall it hit), and are thrown far
      // high enough to be seen arcing over the fireball. Before, they hopped low and went off inside it, where nobody could see them.
      const sp = Math.hypot(p.vx, p.vy, p.vz) || 1, bx = p.x - p.vx / sp * 0.7, by = p.y - p.vy / sp * 0.7 + 0.5, bz = p.z - p.vz / sp * 0.7, a0 = Math.random() * 6.28;
      for (let i = 0; i < 3; i++) {
        const a = a0 + i * 2.094 + (Math.random() - 0.5) * 0.6;
        spawnProj(owner0, 3, [bx, by, bz], [Math.cos(a) * 0.5, 0.86, Math.sin(a) * 0.5], { ...WEAPONS[3], dmg: 50, radius: 4.5, speed: 9.5, fuse: 1.05 + i * 0.18 + Math.random() * 0.15, crit: 0, leech: 0, look: 'bomblet' }); // up and out: they arc over the fireball and come down about 5 m away
      }
    }
  }
  const W0 = WEAPONS[p.w], lucky = p.crit && Math.random() < p.crit ? 2 : 1, hw = p.abil ? Powers.ABIL_W : p.w; // ability blasts (Big Bomb, Bonk Wave) count as abilities
  const W = { radius: p.radius || W0.radius, dmg: (p.dmg || W0.dmg) * lucky };
  cast({ t: 'boom', id: p.id, x: r2(p.x), y: r2(p.y), z: r2(p.z), w: p.w, by: p.by, r: r2(W.radius), lucky: lucky > 1 ? 1 : undefined });
  // blow a crater in whatever is there (the bigger the blast, the bigger the hole); Bonk Wave only clears walls around you
  Elem.blastElements(G, p.x, p.y, p.z, W.radius); // water is thrown out, ice shatters, small fires are blown out
  blastHole(p.x, p.y, p.z, W.radius, p.by, p.crater, p.ring);
  if (!p.ring) Elem.addFire(G, p.x, p.y, p.z, G.weather === 'heat' ? 70 : 38, p.by); // scorch: a blast leaves flames (wood nearby catches)
  Hz.blastHazards(G, p.x, p.y, p.z, W.radius, p.by, Date.now()); // barrels, hydrants and cryo tanks in reach go off
  const owner = G.ents.get(p.by); // a bot's rockets and grenades hit as softly as its difficulty says
  const botMul = owner && owner.bot ? (SKILLS[G.settings.skill] || SKILLS.normal).dmg : 1;
  for (const e of [...G.ents.values()]) {
    if (!e.alive || (p.noSelf && e.id === p.by)) continue;
    const dx = e.x - p.x, dy = e.y + 0.9 - p.y, dz = e.z - p.z, d = Math.hypot(dx, dy, dz);
    if (d >= W.radius) continue;
    if (d > 0.8 && G.world.raycast(p.x, p.y, p.z, dx / d, dy / d, dz / d, d - 0.5)) continue; // behind cover
    const k = 1 - d / W.radius;
    if (e.bot) { const inv = 1 / (d || 1); e.vx += dx * inv * k * 14; e.vy += dy * inv * k * 14 + k * 5; e.vz += dz * inv * k * 14; e.onGround = false; }
    damage(e, p.by, Math.max(8, W.dmg * Math.pow(k, 0.8)) * (e.id === p.by ? 0.35 : botMul), hw);
  }
  const fromMob = !G.ents.has(p.by) && G.mobs.some(o => o.id === p.by); // a giant's stomp, boulder or charge
  for (const m of G.mobs) { // monsters are big, so measure to the nearest point of their body
    if (!m.alive || m.id === p.by || (fromMob && m.horde === undefined && !m.mini)) continue; // giants never hurt themselves or each other
    const cx = Math.max(m.x - m.r, Math.min(m.x + m.r, p.x)), cy = Math.max(m.y, Math.min(m.y + m.h, p.y)), cz = Math.max(m.z - m.r, Math.min(m.z + m.r, p.z));
    const d = Math.hypot(cx - p.x, cy - p.y, cz - p.z);
    if (d < W.radius) hurtMob(G, m, p.by, Math.max(8, W.dmg * Math.pow(1 - d / W.radius, 0.8)) * botMul * (p.hunter || 1), hw, mobApi);
  }
}

function stepProjs(dt) {
  for (let i = G.projs.length - 1; i >= 0; i--) {
    const p = G.projs[i];
    p.t += dt;
    const px = p.x, py = p.y, pz = p.z;
    const hit = stepProjectile(G.world, p, dt);
    let boom = p.t >= p.fuse || (hit && (!p.grav || p.impact)); // rockets go off on touch; so do grenades with an Impact Fuse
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
  const W = b.rg ? gunFor(b.cur, b.rg, false) : WEAPONS[b.cur];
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
    spawnProj(b, b.cur, [ox + d[0] * 0.6, oy + d[1] * 0.6 - 0.1, oz + d[2] * 0.6], d, b.rg ? W : null);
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
    if (!he && Hz.shootHazard(G, [ox, oy, oz], d, tb, W.dmg * sk.dmg, b.id, Date.now(), elemApi)) continue;
    if (!he && wall && wall.t < W.range) chip(G, wall.x + d[0] * 0.08, wall.y + d[1] * 0.08, wall.z + d[2] * 0.08, W.dmg * sk.dmg);
    if (he) hits.set(he, (hits.get(he) || 0) + W.dmg * sk.dmg * (W.crit && Math.random() < W.crit ? 2 : 1));
  }
  cast({ t: 'shot', id: b.id, w: b.cur, o: [r2(ox), r2(oy), r2(oz)], e: ends });
  for (const [e, d] of hits) { if (e.mob) hurtMob(G, e, b.id, d, b.cur, mobApi); else damage(e, b.id, d, b.cur); }
}
const botApi = { botFire, smash: (e, p, v, g) => smashAt(e, p, v, g, Date.now()), smashStats: e => smashStats(e.rg) }; // bots smash through things too
// a raycast was asked something broken (NaN or Infinity): log where from (at most every 10 s), so the cause can be found
let badRayAt = 0;
World.onBad = args => { const now = Date.now(); if (now - badRayAt < 10000) return; badRayAt = now; console.error('bad raycast', JSON.stringify(args), new Error().stack.split('\n').slice(2, 7).join(' | ')); };
// Safety net: a NaN or Infinity in someone's position or speed must never reach the rest of the game. Put them back on a
// spawn spot (projectiles are dropped) and log who it was, so the cause can be tracked down.
function saneTick(now) {
  const ok = v => Number.isFinite(v);
  const fix = (o, what) => {
    if (ok(o.x) && ok(o.y) && ok(o.z) && ok(o.vx ?? 0) && ok(o.vy ?? 0) && ok(o.vz ?? 0)) return false;
    if (now - (G.saneLogAt || 0) > 2000) { G.saneLogAt = now; console.error(`bad position fixed: ${what} x=${o.x} y=${o.y} z=${o.z} v=${o.vx},${o.vy},${o.vz} round ${G.round} mode ${G.mode}`); }
    const s = G.map.spawns[rand(G.map.spawns.length)];
    o.x = s.x; o.y = s.y + 0.5; o.z = s.z; if ('vx' in o) { o.vx = o.vy = o.vz = 0; }
    if (o.kv) o.kv = null;
    return true;
  };
  for (const e of G.ents.values()) if (e.alive) fix(e, (e.bot ? 'bot ' : 'player ') + e.name);
  for (const m of G.mobs) if (m.alive) fix(m, 'monster ' + m.name);
  if (G.projs.some(p => !(ok(p.x) && ok(p.y) && ok(p.z) && ok(p.vx) && ok(p.vy) && ok(p.vz)))) {
    if (now - (G.saneLogAt || 0) > 2000) { G.saneLogAt = now; console.error(`bad projectile dropped: round ${G.round} mode ${G.mode}`, JSON.stringify(G.projs.find(p => !ok(p.x + p.y + p.z + p.vx + p.vy + p.vz)))); }
    G.projs = G.projs.filter(p => ok(p.x) && ok(p.y) && ok(p.z) && ok(p.vx) && ok(p.vy) && ok(p.vz));
  }
}
// ---------------- velocity: smashing through things, ramming, being launched ----------------
// e hit the map at p moving at v (fast enough: see smashStats). It goes through: a body-sized tunnel is broken ahead of it
// (or, crashing down, a hole in the roof or floor). ground = slammed into the ground: a crater instead.
// It costs e some health - unless someone launched e into it, then it hurts more and counts as that someone's hit.
function smashAt(e, p, v, ground, now) {
  if (!e.alive || G.phase !== 'playing' || now < (e.smashAt || 0) || Math.hypot(p[0] - e.x, p[1] - e.y, p[2] - e.z) > 7) return;
  const sp = Math.min(70, Math.hypot(v[0], v[1], v[2])), st = smashStats(e.rg), launched = now - (e.knockAt || 0) < 1600 && e.knockBy;
  if (sp < Math.min(st.min, launched ? 10 : st.min) * 0.9) return;
  e.smashAt = now + 120;
  const dx = v[0] / sp, dy = v[1] / sp, dz = v[2] / sp;
  let n = 0;
  if (ground) n = crater(G, p[0], p[1], p[2], Math.min(2.6, 0.8 + sp * 0.05));
  else if (Math.abs(dy) > 0.7) { const y0 = dy < 0 ? p[1] - 3 : p[1] + 0.5, y1 = dy < 0 ? p[1] + 0.3 : p[1] + 4.5; n = carve(G, { x0: p[0] - 0.95, y0, z0: p[2] - 0.95, x1: p[0] + 0.95, y1, z1: p[2] + 0.95 }); }
  else for (let s = -0.3; s < 3.6; s += 1.1) { const x = p[0] + dx * s, z = p[2] + dz * s; n += carve(G, { x0: x - 0.85, y0: p[1] + 0.12, z0: z - 0.85, x1: x + 0.85, y1: p[1] + 2.15, z1: z + 0.85 }); }
  if (!n) return;
  cast({ t: 'smashfx', id: e.id, x: r2(p[0]), y: r2(p[1] + 1), z: r2(p[2]), s: r2(sp) });
  if (launched && e.slamAt !== e.knockAt) { e.slamAt = e.knockAt; damage(e, e.knockBy, Math.min(25, 6 + sp * 0.35), -14); } // slammed through it by somebody: their hit (once per throw, not every wall)
  else if (st.self > 0) damage(e, e.id, st.self, -13);
  if (st.wave && e.alive) ramWave(e, p[0], p[1] + 1, p[2], st.wave, now); // Battering Ram
}
// Battering Ram: a shockwave where you smash or ram
function ramWave(e, x, y, z, dmg, now) {
  cast({ t: 'pboom', x: r2(x), y: r2(y), z: r2(z), r: 4, c: 6 });
  for (const t of [...G.ents.values(), ...G.mobs]) {
    if (!t.alive || t === e || Math.hypot(t.x - x, t.z - z) > 4 + (t.r || 0) || Math.abs(t.y - y) > 3) continue;
    if (t.mob) hurtMob(G, t, e.id, dmg * bodyStats(e.rg).dmg, -15, mobApi); else if (G.mode === 'pvp' || G.ffa) damage(t, e.id, dmg * bodyStats(e.rg).dmg, -15);
  }
}
// Throw t (a Goober, a bot or a gremlin) with velocity (vx, vy, vz). by = who did it (it gets the credit if t smashes into things).
// Fast enough, a Goober smashes through walls and props (and craters the ground); a gremlin flies and breaks what it hits.
function knock(t, vx, vy, vz, by, now) {
  if (!t || !t.alive) return;
  if (t.mob) { if (t.horde === undefined && !t.mini) return; t.kv = [vx, vy, vz]; t.kUntil = now + 1100; t.kBy = by; return; } // (giants are too heavy)
  t.knockAt = now; t.knockBy = by && by !== t.id ? by : 0;
  if (t.bot) { t.vx += vx; t.vy = Math.max(t.vy, vy); t.vz += vz; t.onGround = false; t.grapple = null; }
  else if (t.ws) send(t.ws, { t: 'knock', v: [r2(vx), r2(vy), r2(vz)] });
}
// Ramming: a Goober moving at smash speed into a gremlin, a giant or (in a fight between Goobers) another Goober hurts it and
// launches it the way they were going. A giant just takes the hit.
const RAM_CD = 600;
function ramTick(now) {
  for (const e of G.ents.values()) {
    if (!e.alive) continue;
    const sp = Math.hypot(e.hvx || 0, e.hvz || 0), st = smashStats(e.rg);
    if (sp < st.ramMin) continue;
    const dx = e.hvx / sp, dz = e.hvz / sp, hits = e.ramHit || (e.ramHit = {});
    const targets = [...G.mobs, ...(G.mode === 'pvp' || G.ffa ? [...G.ents.values()] : [])];
    for (const t of targets) {
      if (t === e || !t.alive || now - (hits[t.id] || 0) < RAM_CD) continue;
      const r = (t.r || PR) + 0.9;
      if (Math.hypot(t.x - e.x, t.z - e.z) > r || t.y > e.y + 1.8 || t.y + (t.h || PH) < e.y) continue;
      if ((t.x - e.x) * dx + (t.z - e.z) * dz < -0.3) continue; // only what is in front
      hits[t.id] = now;
      const dmg = ((sp - st.ramMin * 0.5) * 1.6 * st.ram + st.bump) * bodyStats(e.rg).dmg;
      cast({ t: 'ram', id: e.id, x: r2(t.x), y: r2(t.y + 1), z: r2(t.z), s: r2(sp) });
      if (t.mob) hurtMob(G, t, e.id, dmg, -15, mobApi); else damage(t, e.id, dmg, -15);
      const k = Math.min(45, Math.max(sp, st.bump ? 14 : 0) * 0.95 * Math.pow(st.ram, 0.25) * st.push); // a Bumper Car bounces them away even at a jog
      knock(t, dx * k, 5 + k * 0.15, dz * k, e.id, now);
      if (st.wave) ramWave(e, t.x, t.y + 1, t.z, st.wave, now);
    }
  }
}
// A Goober's bullets wear down whatever they hit (the browser says where each one ended)
function chipShots(e, W, o, ends) {
  const k = W.dmg * (1 + 0.5 * augCount(e.rg, 'demo')) * (e.rg && (e.rg.mods[e.cur] || []).includes('heavy') ? 1.5 : 1);
  for (const p of ends) {
    const dx = p[0] - o[0], dy = p[1] - o[1], dz = p[2] - o[2], d = Math.hypot(dx, dy, dz);
    if (!(d > 0.2) || d > (W.range || 120) + 2) continue;
    if (Hz.shootHazard(G, o, [dx / d, dy / d, dz / d], d, W.dmg, e.id, Date.now(), elemApi)) continue; // shot a barrel, hydrant or cryo tank
    if (chip(G, p[0] + dx / d * 0.08, p[1] + dy / d * 0.08, p[2] + dz / d * 0.08, k)) rubbleRain(e, p[0], p[1], p[2], 1);
  }
}
// a blast at (x, y, z) of radius r blows a hole; by = who set it off (their Demolisher augments make it bigger)
function blastHole(x, y, z, r, by, size, ring) { mapHole(x, y, z, size || holeSize(r), ring, by); }
// a hole of half-width r at (x, y, z) made by Goober `by` (their Demolisher augments make it bigger). ring = clear the walls around
// a point but leave the floor under it (for blasts centred on the Goober who made them)
function mapHole(x, y, z, r, ring, by) {
  const o = G.ents.get(by), demo = 1 + 0.4 * augCount(o && o.rg, 'demo');
  r *= demo;
  const n = ring ? carve(G, { x0: x - r * 1.4, y0: y - 0.65, z0: z - r * 1.4, x1: x + r * 1.4, y1: y + 1.8, z1: z + r * 1.4 }) : crater(G, x, y, z, r);
  if (n && o) rubbleRain(o, x, y, z, Math.min(3, n));
}
// Rubble Rain (power): chunks of whatever just broke fly out and hit enemies nearby. pieces = how many bits broke (up to 3)
function rubbleRain(e, x, y, z, pieces) {
  const n = e && e.rg ? Powers.lvl(e, 'rubble') : 0;
  if (!n || !e.alive) return;
  const now = Date.now();
  if (now - (e.rubbleAt || 0) < 150) return; // not more than a few times a second
  e.rubbleAt = now;
  const R = 4 + (n - 1), dmg = (16 + 10 * (n - 1)) * bodyStats(e.rg).dmg * srcMul(e.rg, 'pow') * (0.7 + 0.15 * pieces);
  cast({ t: 'pboom', x: r2(x), y: r2(y), z: r2(z), r: R, c: 6 });
  for (const t of [...G.ents.values()]) if (t !== e && t.alive && (G.mode === 'pvp' || G.ffa) && Math.hypot(t.x - x, t.y + 0.9 - y, t.z - z) < R) damage(t, e.id, dmg, -9);
  for (const m of G.mobs) if (m.alive && Math.hypot(m.x - x, m.y + m.h * 0.5 - y, m.z - z) < R + m.r) hurtMob(G, m, e.id, dmg, -9, mobApi);
}
// what the elements may do to people and gremlins
const elemApi = {
  cast: m => cast(m),
  damage: (e, by, amt, w) => damage(e, by, amt, w),
  hurtMob: (m, by, amt, w) => hurtMob(G, m, by, amt, w, mobApi),
  occupied: r => destructApi.occupied(r),
  explode: p => explode(p),
  hole: (x, y, z, r, ring, by) => mapHole(x, y, z, r, ring, by),
  // may fire / electrified water made by `owner` hurt t? Your own never hurts you; Goobers' hurts gremlins (and other Goobers in
  // a fight between Goobers); gremlins' and giants' hurt Goobers only; nobody's (0) hurts everyone
  hits(owner, t) {
    if (!owner) return true;
    const o = G.ents.get(owner);
    if (o) return t !== o && (!!t.mob || G.mode === 'pvp' || G.ffa);
    return !t.mob;
  },
};
// Falling rubble lands: anything underneath gets squashed
const destructApi = {
  cast: m => cast(m),
  crush(x0, z0, x1, z1, y0, y1, dmg) {
    for (const e of [...G.ents.values()]) if (e.alive && e.x > x0 && e.x < x1 && e.z > z0 && e.z < z1 && e.y + 1.6 > y0 && e.y < y1) damage(e, 0, dmg, -8);
    for (const m of G.mobs) if (m.alive && (m.horde !== undefined || m.mini) && m.x > x0 && m.x < x1 && m.z > z0 && m.z < z1 && m.y + m.h > y0 && m.y < y1) hurtMob(G, m, 0, dmg * 2, -8, mobApi);
  },
  occupied(r) {
    for (const e of G.ents.values()) if (e.alive && e.x + PR > r.x0 && e.x - PR < r.x1 && e.z + PR > r.z0 && e.z - PR < r.z1 && e.y < r.y1 && e.y + 1.8 > r.y0) return true;
    for (const m of G.mobs) if (m.alive && m.x + m.r > r.x0 && m.x - m.r < r.x1 && m.z + m.r > r.z0 && m.z - m.r < r.z1 && m.y < r.y1 && m.y + m.h > r.y0) return true;
    return false;
  },
};
// what the monster code may call back into
const mobApi = {
  cast, damage, scores,
  hole: (x, y, z, r, ring, by) => mapHole(x, y, z, r, ring, by), // break the map (power blasts, lightning, giants, gremlins)
  occupied: r => destructApi.occupied(r), // is anyone standing in this box? (ice never freezes somebody inside)
  knock: (t, vx, vy, vz, by) => knock(t, vx, vy, vz, by, Date.now()), // throw someone (brute charges, giant stomps)
  smash: (e, p, v, ground) => smashAt(e, p, v, ground, Date.now()), // a bot went through something
  smashStats: e => smashStats(e.rg),
  fire: (x, y, z, amt, by) => Elem.addFire(G, x, y, z, amt, by),
  blastEl: (x, y, z, r, fireBy) => { Elem.blastElements(G, x, y, z, r); if (fireBy >= 0) Elem.addFire(G, x, y, z, 80, fireBy); Hz.blastHazards(G, x, y, z, r, 0, Date.now()); },
  ice: (x, y, z, amt) => Elem.addIce(G, x, y, z, amt, mobApi),
  zapped: (t, by) => Elem.zapped(G, t, by, elemApi), // lightning hit t: electrify their water; returns the damage multiplier (wet: 1.5)
  // a giant throws a chunk of building from (x, y, z) to land at (tx, ty, tz): it bursts on whatever it touches
  throwRock(m, x, y, z, tx, ty, tz) {
    const W3 = WEAPONS[3], g = W3.grav, dx = tx - x, dz = tz - z, d = Math.hypot(dx, dz), T = Math.min(1.9, Math.max(0.8, d / 24));
    const vx = dx / T, vz = dz / T, vy = (ty - y) / T + 0.5 * g * T - 3, sp = Math.hypot(vx, vy, vz); // (spawnProj adds 3 upwards for lobbed guns)
    const sk = SKILLS[G.settings.skill] || SKILLS.normal;
    spawnProj(m, 3, [x, y, z], [vx / sp, vy / sp, vz / sp], { ...W3, speed: sp, dmg: 70 * sk.dmg * (m.dmgK || 1), radius: 5, fuse: 6, crit: 0, leech: 0, gm: ['g_impact'], look: 'boulder' });
  },
  chip: (x, y, z, dmg) => chip(G, x, y, z, dmg),
  carve: c => carve(G, c),
  explode: p => explode(p),
  heal: (e, amt) => heal(e, amt),
  // rogue-like: a gun hit on a monster goes through the attacker's powers first (returns the damage to do)
  preHit(by, m, amt, w) { // (guns already counted Gremlin Hunter in the shot; everything else gets it here)
    if (!by.rg) return amt;
    const src = Powers.srcOf(w), h = src === 'gun' ? 1 : Math.pow(1.4, augCount(by.rg, 'hunter'));
    return src ? amt * h * Powers.outMul(by, src) + Powers.onHit(G, mobApi, by, m, amt * h, Date.now(), w) : amt * h;
  },
  cdr(e, ms) { e.abilAt = e.abilAt.map(t => Math.max(0, t - ms)); if (e.ws) send(e.ws, { t: 'cdr', ms }); }, // Recharge
  onMobBonk(by, m) { if (by.rg) Powers.onBonk(G, mobApi, by, m, Date.now()); },
  onBossDead(m, by) { // a moment to celebrate, then the round ends (in the rogue-like final the fight goes on)
    if (G.ffa) { if (by) award(by, RG.bossKill.score, RG.bossKill.gold); if (!G.mobs.some(o => o.alive && !o.mini && o.horde === undefined)) G.bossRes = 'won'; return; } // every giant must fall
    G.bossRes = 'won';
    if (G.ffa) { } else G.endsAt = Math.min(G.endsAt, Date.now() + 3500);
  },
  // rogue-like: score and gold for hurting and bonking monsters, and healing from leech
  onMobHurt(by, m, amt, w) {
    if (!by.rg) return;
    onDealt(by, amt, w);
    if (m.horde === undefined && !m.mini) { by.bossAcc = (by.bossAcc || 0) + amt; const n = Math.floor(by.bossAcc / RG.bossPer); if (n) { by.bossAcc -= n * RG.bossPer; award(by, n, n * RG.bossGold); } }
  },
  onMobKill(by, m) { // elites are worth double, mini bosses eight times, the little ones from a Splitting gremlin a third
    if (m.horde !== undefined) { const g = RG.gremlin[m.horde] || RG.gremlin[0], k = m.big === 2 ? 8 : m.big === 1 ? 2 : m.small ? 0.34 : 1; award(by, g[0] * k, g[1] * k); }
  },
};

// ---------------- rogue-like mode ----------------
const heal = (e, amt) => { if (e.alive && amt > 0) e.hp = Math.min(bodyStats(e.rg).maxHp, Math.round(e.hp + amt)); };
function award(e, score, gold) {
  if (!G.rogue || !e.rg) return;
  e.rg.score += Math.round(score); e.rs += Math.round(score);
  e.rg.goldAcc = (e.rg.goldAcc || 0) + gold * bodyStats(e.rg).gold * (G.gold2 ? 2 : 1); // everything earned in the double gold round counts twice
  const whole = Math.floor(e.rg.goldAcc); e.rg.goldAcc -= whole; e.rg.gold += whole;
  e.rgDirty = true; G.scoreDirty = true;
}
// e just did amt damage with w (a gun, a ram, an ability or a power): a gun's Leech heals from that gun's hits,
// Vampire and Reaper heal from everything
function onDealt(e, amt, w) {
  if (!e.rg) return;
  const L = w >= 0 ? gunFor(w, e.rg, false).leech : Math.min(RG.cap.leech, 0.1 * augCount(e.rg, 'vamp') + lv(e.rg, 'reaper', 0, 0.1, 0.18));
  if (L) { e.leechAcc = (e.leechAcc || 0) + amt * L; if (e.leechAcc >= 1) { const n = Math.floor(e.leechAcc); e.leechAcc -= n; heal(e, n); } }
}
const rgMsg = e => ({ t: 'rg', b: { god: e.rg.god || 0, gold: e.rg.gold, score: e.rg.score, mods: e.rg.mods, abil: e.rg.abil, amods: e.rg.amods, augs: e.rg.augs, stats: e.rg.stats, rerolls: e.rg.rerolls, gmods: e.rg.gmods, banish: e.rg.banish, banned: e.rg.banned, bonkN: e.rg.bonkN, pendDouble: e.rg.pendDouble, pendMyth: e.rg.pendMyth, myth: e.rg.myth, pows: e.rg.pows, cls: e.rg.cls, xcls: e.rg.xcls, clsUp: e.rg.clsUp, letters: e.rg.letters, bonk: e.rg.bonk, pend: e.rg.pend, slot: e.rg.slot, mut: e.rg.mut, hot: e.rg.hot }, need: !!e.rg.need, need2: !!e.rg.need2, inv: e.inv, offers: e.rg.offers || [], draft: e.rg.draft || [], ready: e.ready });
const sendRg = e => { e.rgDirty = false; if (e.ws) send(e.ws, rgMsg(e)); };

// Everything this Goober could be offered right now: guns, gun modifiers, abilities, ability modifiers and augments they do not have yet.
function offerPool(e) {
  const b = e.rg, pool = [];
  // (guns are not sold or given as free picks: they are found on the map)
  for (const k in WMODS) pool.push({ c: 'wmod', k, wt: 1 });
  // tier 2 and 3 gun modifiers: only for guns you own, each only once. Tier 2 gets likelier with every thing you have banished;
  // tier 3 cannot turn up before round 3 and gets likelier each round after that.
  const next = G.round + 1, t2 = RG.tier2 * (1 + RG.tier2PerBan * b.banned.length), t3 = next < RG.tier3From ? 0 : RG.tier3PerRound * (next - RG.tier3From + 1) * (1 + 0.1 * b.banned.length);
  for (const k in GMODS) { const M = GMODS[k]; if (!(e.inv & (1 << M.gun)) || ((b.gmods[M.gun] || []).includes(k))) continue; const wt = M.tier === 3 ? t3 : t2; if (wt > 0) pool.push({ c: 'gmod', k, wt }); }
  for (const k in ABILITIES) if (!b.abil.includes(k)) pool.push({ c: 'abil', k, wt: b.abil.includes(null) ? 1.3 : 0.6 });
  if (b.abil.some(a => a)) for (const k in AMODS) pool.push({ c: 'amod', k, wt: 1.2 });
  for (const k in AUGMENTS) pool.push({ c: 'aug', k, wt: b.augs.includes(k) ? 0.6 : 0.9 }); // one you already have can turn up again: it stacks
  for (const k in POWERS) pool.push({ c: 'pow', k, wt: b.pows.includes(k) ? 1 : 0.8 });
  // this match's twists: hot items, and whatever the mutator favours, turn up twice as often
  const tag = o => o.c === 'pow' ? POWERS[o.k].tag : null;
  for (const o of pool) {
    if (isHot(b, o)) o.wt *= 2;
    if ((mut(b, 'arcane') && (o.c === 'amod' || o.c === 'abil')) || (mut(b, 'wild') && tag(o) === 'elem') || (mut(b, 'bodies') && tag(o) === 'body') || (mut(b, 'guns') && o.c === 'gmod')) o.wt *= 2;
    if (mut(b, 'bumper') && o.c === 'aug' && (o.k === 'bumper' || o.k === 'ram')) o.wt *= 2;
  }
  return pool.filter(o => !b.banned.includes(o.c + ':' + o.k)); // never anything this Goober has banished
}
// n different things from the pool, skipping anything in `not`
function drawOffers(e, n, not = []) {
  const pool = offerPool(e).filter(o => !not.some(x => x.c === o.c && x.k === o.k)), out = [];
  while (out.length < n && pool.length) {
    let r = Math.random() * pool.reduce((a, o) => a + o.wt, 0), i = 0;
    while (i < pool.length - 1 && (r -= pool[i].wt) > 0) i++;
    const o = pool.splice(i, 1)[0];
    out.push({ c: o.c, k: o.k, sold: false });
  }
  return out;
}
const rollOffers = e => { e.rg.offers = drawOffers(e, RG.offers, e.rg.draft || []); };     // the six things in the shop
const rollDraft = e => { e.rg.draft = drawOffers(e, RG.draft, e.rg.offers || []); };       // the free pick: take one of three
// Give this Goober the thing o. to = which gun / ability slot / ability it goes on (when that matters). False if it cannot be done.
function grant(e, o, to) {
  const b = e.rg;
  if (o.c === 'gun') { if (e.inv & (1 << o.k)) return false; e.inv |= 1 << o.k; }
  else if (o.c === 'wmod') {
    if (!Number.isInteger(to) || to < 0 || to >= GUN_COUNT || !(e.inv & (1 << to))) return false;
    addMod(b.mods[to] || (b.mods[to] = []), o.k, RG.modsPerGun); // the same one again stacks; a 4th kind pushes out the oldest
  } else if (o.c === 'abil') {
    if ((to !== 0 && to !== 1) || b.abil.includes(o.k)) return false;
    if (b.abil[to]) delete b.amods[b.abil[to]]; // the old ability and its modifiers are gone
    b.abil[to] = o.k;
  } else if (o.c === 'amod') {
    if (typeof to !== 'string' || !b.abil.includes(to)) return false;
    addMod(b.amods[to] || (b.amods[to] = []), o.k, RG.modsPerAbility);
  } else if (o.c === 'aug') b.augs.push(o.k); // augments stack
  else if (o.c === 'pow') b.pows.push(o.k);    // so do powers
  else if (o.c === 'gmod') { const M = GMODS[o.k]; if (!M || !(e.inv & (1 << M.gun))) return false; const l = b.gmods[M.gun] || (b.gmods[M.gun] = []); if (l.includes(o.k)) return false; l.push(o.k); }
  else return false;
  return true;
}
// Buy shop offer i.
function buy(e, i, to) {
  const b = e.rg, o = b.offers && b.offers[i];
  if (!o) return false;
  const cost = priceOf(o, b);
  if ( o.sold || b.gold < cost || !grant(e, o, to)) return false;
  b.gold -= cost; o.sold = true;
  return true;
}
// Take free pick i (one per shop visit).
function takeDraft(e, i, to) {
  const b = e.rg, o = b.draft && b.draft[i];
  if (!o || b.draft.some(d => d.sold) || !grant(e, o, to)) return false;
  o.sold = true;
  return true;
}
// Use up one waiting class choice without asking: power up the first class if that has not been done, else add a random new class.
// coin = toss a coin between the two instead (bots do this).
function autoClass(e, coin) {
  const b = e.rg, free = Object.keys(CLASSES).filter(k => k !== b.cls && !b.xcls.includes(k));
  b.pend--;
  if (!b.clsUp && (!coin || Math.random() < 0.5 || !free.length)) b.clsUp = true;
  else if (free.length) b.xcls.push(free[rand(free.length)]);
}
// B-O-N-K rewards 2 and 3 that are still waiting, settled without asking: double the power you have most of, take a random mythic.
function autoBonk(e) {
  const b = e.rg;
  while (b.pendDouble > 0) {
    b.pendDouble--;
    const counts = {}; for (const k of b.pows) counts[k] = (counts[k] || 0) + 1;
    const top = Object.keys(counts).sort((x, y) => counts[y] - counts[x])[0];
    if (top) for (let i = 0; i < counts[top]; i++) b.pows.push(top); else b.gold += 150; // no powers to double: gold instead
  }
  if (b.pendMyth) { if (!b.myth) b.myth = b.pendMyth[rand(b.pendMyth.length)]; b.pendMyth = null; }
}
// bots go shopping too: guns, gun modifiers and augments (they do not use abilities)
function botShop(e) {
  for (let n = 0; n < 3; n++) {
    const picks = e.rg.offers.map((o, i) => [o, i]).filter(([o]) => !o.sold && ['gun', 'wmod', 'gmod', 'aug', 'pow'].includes(o.c) && !BOT_SKIP.includes(o.c + ':' + o.k) && priceOf(o, e.rg) <= e.rg.gold);
    if (!picks.length) return;
    const [o, i] = picks[rand(picks.length)], guns = [];
    for (let w = 0; w < GUN_COUNT; w++) if (e.inv & (1 << w)) guns.push(w);
    if (!buy(e, i, o.c === 'wmod' ? guns[rand(guns.length)] : undefined)) o.sold = true;
  }
}
const BOT_SKIP = ['aug:holster', 'aug:recharge', 'aug:ready', 'pow:showoff']; // no use to a bot (bots fight with guns and have no abilities)
function botDraft(e) { // bots take a free pick they can use (they have no abilities)
  const guns = [];
  for (let w = 0; w < GUN_COUNT; w++) if (e.inv & (1 << w)) guns.push(w);
  for (let i = 0; i < e.rg.draft.length; i++) { const o = e.rg.draft[i]; if (['gun', 'wmod', 'gmod', 'aug', 'pow'].includes(o.c) && !BOT_SKIP.includes(o.c + ':' + o.k) && takeDraft(e, i, o.c === 'wmod' ? guns[rand(guns.length)] : undefined)) return; }
}
function toShop() {
  G.phase = 'shop'; G.phaseUntil = Date.now() + RG.shopMs;
  for (const e of G.ents.values()) {
    if (!e.rg) e.rg = newBuild();
    twists(e);
    e.alive = false; e.ready = false; e.rg.draft = null; e.rg.slot = [0, 0]; rollOffers(e); rollDraft(e); // gamble machines go back to their first price
    if (G.round > 0) { e.rg.rerolls += RG.roundRerolls + lv(e.rg, 'tycoon', 0, 1, 2); e.rg.banish++; } // from round 2 on: one banish to use each shop
    e.rg.need = !e.rg.cls && G.round + 1 >= RG.classRound; // time to choose a class
    if (e.rg.cls && !e.rg.r6 && G.round + 1 >= RG.class2Round) { e.rg.r6 = true; e.rg.pend++; } // round 6: one more class choice
    e.rg.need2 = !!e.rg.cls && e.rg.pend > 0; // power up your class (once only), or add another class
    if (e.bot) {
      const keys = Object.keys(CLASSES);
      if (e.rg.need) { e.rg.cls = keys[rand(keys.length)]; e.rg.need = false; }
      while (e.rg.cls && e.rg.pend > 0) autoClass(e, true);
      e.rg.need2 = false; autoBonk(e);
      botDraft(e); botShop(e);
    }
  }
  cast(scores());
  const next = G.round + 1;
  // is the coming round the double gold round? (decided now, so the shop can say so)
  G.gold2Next = !G.goldDone && next < G.rounds && Math.random() < (RG.goldChance[next - 1] ?? 1);
  if (G.gold2Next) G.goldDone = true;
  for (const e of G.ents.values()) if (e.ws) { send(e.ws, { t: 'shop', ms: RG.shopMs, next, of: G.rounds, kind: roundKind(next), gold2: G.gold2Next, mut: G.mut }); sendRg(e); }
}
// A Goober uses the ability in slot s (0 = Q, 1 = E), looking along d.
function useAbility(e, s, d, now) {
  const k = e.rg.abil[s];
  if (!k || now < e.abilAt[s] - 200) return;
  const A = abilityFor(k, e.rg), P = A.power;
  e.abilAt[s] = now + A.cd * 1000;
  if (A.heal) heal(e, A.heal);
  if (k === 'snack') heal(e, 40 * P);
  else if (k === 'bubble') e.safeUntil = Math.max(e.safeUntil, now + 2000 * P);
  else if (k === 'frenzy') e.frenzyUntil = now + 5000 * P;
  else if (k === 'wave') {
    explode({ id: 0, by: e.id, w: 3, x: e.x, y: e.y + 0.9, z: e.z, dmg: 70 * P, radius: 6, noSelf: true, ring: true, abil: true });
    for (const t of [...G.ents.values(), ...G.mobs]) { // and flings everyone close away, hard enough to go through walls
      if (t === e || !t.alive || (!t.mob && G.mode !== 'pvp' && !G.ffa)) continue;
      const dx = t.x - e.x, dz = t.z - e.z, d = Math.hypot(dx, dz);
      if (d > 6.5 || d < 0.01) continue;
      const k = (26 - d * 2) * Math.sqrt(P); knock(t, dx / d * k, 7, dz / d * k, e.id, now);
    }
  }
  else if (k === 'dash') { // smash a way through whatever is in front, at body height (never the floor)
    const l = Math.hypot(d[0], d[2]) || 1, dx = d[0] / l, dz = d[2] / l, len = 7 * Math.sqrt(P);
    for (let s = 0.4; s < len; s += 1.2) { const x = e.x + dx * s, z = e.z + dz * s; carve(G, { x0: x - 0.85, y0: e.y + 0.25, z0: z - 0.85, x1: x + 0.85, y1: e.y + 2.3, z1: z + 0.85 }); }
  } else if (k === 'splash') { // a water balloon: lobbed, it bursts and soaks everything around (puts fires out, makes enemies Wet)
    spawnProj(e, 3, [e.x + d[0] * 0.6, e.y + EYE + d[1] * 0.6 - 0.1, e.z + d[2] * 0.6], d, { ...WEAPONS[3], dmg: 0, radius: 0.5, speed: 24, fuse: 3, crit: 0, leech: 0, gm: ['g_impact'], look: 'water', water: 5 * Math.sqrt(P) * Elem.elemK(e) });
  } else if (k === 'freeze') { // Cold Snap: everything around you freezes, enemies are chilled, and nearby damage is patched with ice
    Elem.coldSnap(G, e.x, e.y, e.z, 7 * Math.sqrt(P), elemApi, P * Elem.elemK(e));
    for (const t of [...G.ents.values(), ...G.mobs]) if (t !== e && t.alive && Math.hypot(t.x - e.x, t.z - e.z) < 8 && elemApi.hits(e.id, t)) { t.chillUntil = now + 3000; cast({ t: 'status', id: t.id, k: 'chill', ms: 3000 }); }
  } else if (k === 'dig') { // a shaft straight down
    const r = 1.1 * Math.sqrt(P), depth = 9 * P;
    const n = carve(G, { x0: e.x - r, y0: e.y - depth, z0: e.z - r, x1: e.x + r, y1: e.y + 0.3, z1: e.z + r });
    if (n) rubbleRain(e, e.x, e.y, e.z, Math.min(3, n));
  }
  else if (k === 'bomb') spawnProj(e, 3, [e.x + d[0] * 0.6, e.y + EYE + d[1] * 0.6 - 0.1, e.z + d[2] * 0.6], d, { ...WEAPONS[3], dmg: 150 * P, radius: 8, speed: 21, fuse: 1.6, crit: 0, leech: 0, abil: true }); // a lob, not a cannon
  cast({ t: 'abil', id: e.id, k, ms: k === 'frenzy' ? 5000 * P : k === 'bubble' ? 2000 * P : 0 });
  Powers.onAbility(G, mobApi, e, now);
}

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
    if (p.k === 'm') continue; // gamble machines are played with F, not walked into
    if (p.drop && now >= p.until) { p.on = false; cast({ t: 'pick', i, id: 0 }); continue; } // a dropped gun nobody wanted fades away
    for (const e of G.ents.values()) {
      if (!e.alive) continue;
      const dx = e.x - p.x, dz = e.z - p.z, dy = e.y + 0.9 - p.y;
      if (p.by === e.id) { if (dx * dx + dz * dz > 5 || Math.abs(dy) > 2.5) p.by = 0; continue; }
      if (dx * dx + dz * dz > 1.7 || Math.abs(dy) > 1.8) continue;
      if (p.k === 'l') { // a B-O-N-K letter
        if (!e.rg) continue;
        const bit = 1 << p.t, had = !!(e.rg.letters & bit);
        if (had || e.rg.bonk) e.rg.gold += RG.letterGold; else e.rg.letters |= bit;
        let done = false;
        if (e.rg.letters === 15 && !e.rg.bonk) { // all four! The letters start over, and each time the prize is better:
          const b = e.rg; b.letters = 0; b.bonkN++; done = b.bonkN;
          if (b.bonkN === 1) b.pend++;                 // 1st: a bonus class choice
          else if (b.bonkN === 2) b.pendDouble++;       // 2nd: double the stacks of one of your powers
          else { b.pendMyth = shuffle(Object.keys(MYTHICS)).slice(0, 3); b.bonk = true; } // 3rd and last: a mythic power (pick 1 of 3)
          if (e.bot || G.round >= G.rounds) { if (b.cls && b.pend > 0) autoClass(e, e.bot); autoBonk(e); e.hp = Math.min(e.hp + 20, bodyStats(b).maxHp); G.showDirty = true; } // no shop left (or a bot): it happens right away
        }
        p.on = false; guardUnder(p, false);
        cast({ t: 'pick', i, id: e.id, k: 'l', l: p.t, had, got: e.rg.letters, done, now: !!done && (e.bot || G.round >= G.rounds) });
        sendRg(e);
      } else if (p.k === 's') { // a permanent little bonus (rogue-like)
        if (!e.rg) continue;
        e.rg.stats[p.t]++; if (STATS[p.t].key === 'hp') e.hp += 6; else if (STATS[p.t].key === 'reroll') e.rg.rerolls++;
        p.on = false;
        cast({ t: 'pick', i, id: e.id, k: 's', s: p.t });
        sendRg(e);
      } else if (p.k === 'g') {
        if (e.inv & (1 << p.t)) continue;
        e.inv |= 1 << p.t; e.cur = p.t; p.on = false; p.at = p.drop ? Infinity : now + (G.fx === 'bonus' ? 3000 : 6000);
        cast({ t: 'pick', i, id: e.id, k: 'g', w: p.t, inv: e.inv });
        if (e.rg) e.rgDirty = true;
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
const TICK_LOG = !!process.env.TICK_LOG; // testing: print how long server ticks take, part by part, and what goes over the network
const PROF = TICK_LOG, PART_MS = {};
function tick() {
  const now = Date.now(), dt = Math.min(0.1, (now - lastTick) / 1000);
  lastTick = now;
  for (const room of [...rooms.values()]) {
    G = room;
    const t0 = TICK_LOG ? performance.now() : 0;
    try { tickRoom(now, dt); } catch (err) { console.error('tick error', err); }
    if (TICK_LOG) { const ms = performance.now() - t0; room.tickMax = Math.max(room.tickMax || 0, ms); room.tickSum = (room.tickSum || 0) + ms; room.tickN = (room.tickN || 0) + 1; if (room.tickN % 150 === 0) {
      console.log(`tick avg ${(room.tickSum / room.tickN).toFixed(2)} ms, worst ${room.tickMax.toFixed(1)} ms, boxes ${room.map ? room.map.boxes.length : 0}, round ${room.round} ${room.mode}${room.ffa ? ' ffa' : ''}, mobs ${room.mobs ? room.mobs.filter(m => m.alive).length : 0}, projs ${room.projs ? room.projs.length : 0}`);
      console.log('  parts ms/tick: ' + Object.entries(PART_MS).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${(v / 150).toFixed(2)}`).join(', '));
      console.log(`  net ${(NET.bytes / 5 / 1024).toFixed(1)} KB/s out: ` + Object.entries(NET.by).sort((a, b) => b[1][1] - a[1][1]).slice(0, 10).map(([k, v]) => `${k} ${v[0]}x ${(v[1] / 5 / 1024).toFixed(1)}KB/s`).join(', '));
      room.tickMax = 0; for (const k in PART_MS) PART_MS[k] = 0; NET.bytes = 0; NET.by = {};
    } }
  }
}
// Run one part of a room's update. If it throws, the error is logged (at most every 10 s per part) and the rest of the
// update still runs - above all the check that ends the round. (One part failing every tick used to stop the whole
// update before it got that far, so the round could never end.)
const partErrAt = {};
const TEST_BREAK = process.env.TEST_BREAK || ''; // testing only: make this part throw every tick, to prove the round still ends
function part(name, fn) {
  const t0 = PROF ? performance.now() : 0;
  try { if (name === TEST_BREAK) throw new Error('test break'); fn(); } catch (err) {
    const now = Date.now();
    if (now - (partErrAt[name] || 0) > 10000) { partErrAt[name] = now; console.error(`error in ${name} (round ${G.round}, ${G.mode}):`, err && err.stack ? err.stack.split('\n').slice(0, 5).join(' | ') : err); }
  }
  if (PROF) PART_MS[name] = (PART_MS[name] || 0) + performance.now() - t0;
}
function tickRoom(now, dt) {
  if (G.phase === 'playing') {
    const live = now >= G.warmUntil;
    const tb = PROF ? performance.now() : 0;
    for (const e of [...G.ents.values()]) {
      if (!e.alive) { if (now >= e.respawnAt) respawn(e); continue; }
      if (e.bot) {
        try { updateBot(e, G, dt, now, live, botApi); } catch (err) { console.error('bot error', err); }
      }
      if (e.rg) {
        if (augCount(e.rg, 'regen') && now - e.hurtAt > 4000) { e.regenAcc += 4 * augCount(e.rg, 'regen') * dt; if (e.regenAcc >= 1) { e.regenAcc -= 1; heal(e, 1); } } // Regrow
        if (e.rgDirty && now - (e.rgAt || 0) > 400) { e.rgAt = now; sendRg(e); }
      }
    }
    if (PROF) PART_MS.bots = (PART_MS.bots || 0) + performance.now() - tb;
    if (G.elem && live) part('hazards', () => Hz.tickHazards(G, now, elemApi)); // weather, gushing hydrants, hazards set off by blasts
    if (G.elem) part('elements', () => Elem.tickElements(G, now, elemApi)); // fire, water and ice (a few times a second)
    part('destruct', () => flushDestruct(G, now, destructApi)); // send what got broken this tick, land what has been falling
    part('nav', () => navTick(G)); // bots and gremlins learn about new holes (only where something changed, a few tiles a tick)
    part('powers', () => Powers.tick(G, mobApi, dt, now)); // every round: fire and frost can also come from elite gremlins and giants in classic rounds
    if (G.rogue && live) part('letters', () => letterTick(now)); // also runs fire and frost from elite gremlins in classic horde rounds
    if (G.rogue && G.scoreDirty && now - (G.scoreAt || 0) > 1000) { G.scoreDirty = false; G.scoreAt = now; cast(scores()); }
    for (const e of G.ents.values()) { // how fast everyone is moving (gremlins and giants aim where you are going)
      if (!e.alive || !(dt > 0)) { e.hpx = e.x; e.hpz = e.z; continue; }
      const k = Math.min(1, dt * 5);
      e.hvx = (e.hvx || 0) + (((e.x - (e.hpx ?? e.x)) / dt) - (e.hvx || 0)) * k; e.hvz = (e.hvz || 0) + (((e.z - (e.hpz ?? e.z)) / dt) - (e.hvz || 0)) * k;
      if (Math.abs(e.hvx) > 80 || Math.abs(e.hvz) > 80) e.hvx = e.hvz = 0; // a teleport (respawn, Blink), not speed (gods really do go past 40)
      e.hpx = e.x; e.hpz = e.z;
    }
    if (live) part('ram', () => ramTick(now)); // Goobers going fast enough ram what they run into
    if (G.horde && (G.mode === 'horde' || G.ffa)) part('horde', () => updateHorde(G, dt, now, live, mobApi)); // the rogue-like final has the horde too
    if (G.mode !== 'horde' && G.mobs.length) part('monsters', () => updateMobs(G, dt, now, live, mobApi));
    if (G.mode === 'boss' && now - (G.scoreAt || 0) > 2000) { G.scoreAt = now; cast(scores()); } // keep the monster-damage scoreboard fresh
    part('projectiles', () => stepProjs(dt));
    part('pickups', () => doPickups(now));
    G.snapAcc += dt;
    if (G.snapAcc >= 0.05) part('snapshot', () => {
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
      } else if (G.ffa && G.horde) { // the final: giants every update, gremlins every other one
        G.horde.snap ^= 1;
        cast(G.horde.snap ? { t: 's', p, m: mobSnap(G), ...hordeSnap(G) } : { t: 's', p, m: mobSnap(G) });
      } else cast(G.mobs.length ? { t: 's', p, m: mobSnap(G) } : { t: 's', p });
    });
    part('sanity', () => saneTick(now)); // anything with a broken position is put somewhere sane (and logged, so the cause can be found)
    if (now >= G.endsAt) endRound();
  } else if (G.phase === 'vote') {
    if (now >= G.phaseUntil) finishVote();
  } else if (G.phase === 'results') {
    if (now >= G.phaseUntil) { if (G.rogue) toShop(); else nextRound(); }
  } else if (G.phase === 'shop') {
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
  if (s.mode === 'classic' || s.mode === 'rogue') S.mode = s.mode;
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
  if (G.rogue) twists(ent); // this match's mutator and hot items
  if (!G.hostId) G.hostId = ent.id;
  send(ws, { t: 'welcome', id: ent.id, code: G.code, phase: G.phase, settings: G.settings, saved: SAVED, urls: lanUrls(), host: G.hostId });
  cast(roster());
  if (G.phase === 'shop') { ent.rg.need = G.round + 1 >= RG.classRound; rollOffers(ent); rollDraft(ent); send(ws, { t: 'shop', ms: Math.max(0, G.phaseUntil - Date.now()), next: G.round + 1, of: G.rounds, kind: roundKind(G.round + 1), gold2: G.gold2Next, mut: G.mut }); sendRg(ent); }
  if (G.phase === 'playing') {
    resetForSpawn(ent); placeAtSpawn(ent);
    send(ws, roundMsg(ent));
    if (G.elem) send(ws, Elem.elemState(G)); // the fire, water and ice already lying around
    if (ent.rg) sendRg(ent);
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
      if (e.rg) Powers.track(G, mobApi, e, now);
      break;
    }
    case 'shot': {
      const W = WEAPONS[m.w] && e.rg ? gunFor(m.w, e.rg, now < e.frenzyUntil + 300) : WEAPONS[m.w];
      if (!e.alive || G.phase !== 'playing' || now < G.warmUntil || !W || W.kind !== 'hit' || !(e.inv & (1 << m.w))) return;
      const hunter = Math.pow(1.4, augCount(e.rg, 'hunter'));
      if (now - e.lastFire < W.cd * 700) { // too soon for a new trigger pull: only the rest of a burst may pass
        if (!W.burst || e.burstW !== m.w || e.burstN >= W.burst) return;
        e.burstN++;
      } else { e.lastFire = now; e.burstW = m.w; e.burstN = 1; }
      if (vec3(m.o) && Array.isArray(m.e)) {
        const ends = m.e.slice(0, 12).filter(vec3);
        cast({ t: 'shot', id: e.id, w: m.w, o: m.o.slice(0, 3), e: ends }, e.id);
        chipShots(e, W, m.o, ends);
      }
      if (Array.isArray(m.h)) for (const h of m.h.slice(0, 8)) {
        if (!Array.isArray(h) || !num(h[1])) continue;
        const target = G.ents.get(h[0]), dm = Math.min(h[1], W.dmg * W.pellets * (bodyStats(e.rg).head + 0.1) * (W.crit ? 2 : 1) * (target ? 1 : hunter)); // the most this gun could honestly do
        if (target) { if (target !== e) damage(target, e.id, dm, m.w); continue; }
        const mob = G.mobs.find(o => o.id === h[0]);
        if (mob) hurtMob(G, mob, e.id, dm, m.w, mobApi);
      }
      break;
    }
    case 'fire': {
      const W = WEAPONS[m.w] && e.rg ? gunFor(m.w, e.rg, now < e.frenzyUntil + 300) : WEAPONS[m.w];
      if (!e.alive || G.phase !== 'playing' || now < G.warmUntil || !W || W.kind !== 'proj' || !(e.inv & (1 << m.w))) return;
      if (now - e.lastFire < W.cd * 700 || !vec3(m.o) || !vec3(m.d)) return;
      const l = Math.hypot(m.d[0], m.d[1], m.d[2]);
      if (l < 0.5) return;
      e.lastFire = now;
      spawnProj(e, m.w, m.o, [m.d[0] / l, m.d[1] / l, m.d[2] / l], e.rg ? W : null);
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
    case 'test': { // testing only (needs TEST_CMDS=1 on the server): set my build, or anyone's health and place, mid-round
      if (!process.env.TEST_CMDS || !e.rg) return;
      if (m.b) Object.assign(e.rg, m.b);
      if (m.inv) e.inv = m.inv;
      for (const [id, v] of Object.entries(m.set || {})) { const o = G.ents.get(Number(id)); if (o) Object.assign(o, v); }
      if (m.clear) for (const o of G.mobs) if (o.name === 'a test gremlin') { o.alive = false; o.boomed = true; o.split = true; }
      if (m.mob) { const T = m.mob; G.mobs.push({ mob: true, horde: 0, id: G.nextMob++, name: 'a test gremlin', x: T.x, y: T.y || 0, z: T.z, yaw: 0, r: 0.45, h: 1.15, aimY: 0.6, spd: 0, hp: T.hp || 100, maxHp: T.max || T.hp || 100, alive: true, safeUntil: 0, biteAt: T.bite ? 0 : 1e18, aff: T.aff || 0, big: T.aff ? 1 : 0, dmgK: 1, armor: T.armor || 1, hurtAt: 0, regenAcc: 0, small: false, split: false, boomed: false }); }
      e.abilAt = [0, 0]; e.lastFire = 0; e.phoenixAt = 0; e.usedSecond = 0; e.souls = m.souls || 0; e.hitN = 0;
      sendRg(e); cast(scores());
      break;
    }
    case 'drop': dropGun(e, m.w, now); break;
    case 'smash': if (vec3(m.p) && vec3(m.v)) smashAt(e, m.p, m.v, !!m.g, now); break; // the browser hit something fast enough to go through it
    case 'slot': if (Number.isInteger(m.i)) playSlot(e, m.i, now); break; // F at a gamble machine // R: leave a gun on the floor for somebody else
    case 'abil': { // rogue-like: use the ability on Q (0) or E (1)
      if (!e.rg || !e.alive || G.phase !== 'playing' || now < G.warmUntil || (m.s !== 0 && m.s !== 1)) return;
      let d = vec3(m.d) ? m.d : [0, 0, -1];
      const l = Math.hypot(d[0], d[1], d[2]);
      d = l > 0.5 ? [d[0] / l, d[1] / l, d[2] / l] : [0, 0, -1];
      useAbility(e, m.s, d, now);
      break;
    }
    case 'buy': case 'draft': case 'reroll': case 'ready': case 'cls': case 'cls2': case 'banish': case 'dbl': case 'myth': { // rogue-like shop
      if (!e.rg || G.phase !== 'shop') return;
      if (m.t === 'buy') { if (buy(e, m.i, m.to)) cast(scores()); }
      else if (m.t === 'draft') takeDraft(e, m.i, m.to);
      else if (m.t === 'banish') { // never show me this again this match (uses a banish token); a new offer takes its place
        const list = m.src === 'draft' ? e.rg.draft : e.rg.offers, o = list && list[m.i];
        if (!o || o.sold || e.rg.banish < 1 || (m.src === 'draft' && list.some(d => d.sold))) return;
        e.rg.banish--; e.rg.banned.push(o.c + ':' + o.k);
        const fresh = drawOffers(e, 1, [...(e.rg.offers || []), ...(e.rg.draft || [])])[0];
        if (fresh) list[m.i] = fresh; else list.splice(m.i, 1);
      }
      else if (m.t === 'dbl') { // B-O-N-K reward 2: double the stacks of one power you have
        const n = e.rg.pows.filter(k => k === m.k).length;
        if (e.rg.pendDouble < 1 || !n) return;
        e.rg.pendDouble--; for (let i = 0; i < n; i++) e.rg.pows.push(m.k);
      }
      else if (m.t === 'myth') { // B-O-N-K reward 3: take one of the mythic powers on offer
        if (!e.rg.pendMyth || !e.rg.pendMyth.includes(m.k) || e.rg.myth) return;
        e.rg.myth = m.k; e.rg.pendMyth = null;
      }
      else if (m.t === 'cls2') { // round 6: 'up' powers up your class, a class name adds it as a second class
        if (!e.rg.need2 || e.rg.pend < 1) return;
        if (m.k === 'up') { if (e.rg.clsUp) return; e.rg.clsUp = true; } // a class can only be powered up once
        else if (Object.hasOwn(CLASSES, m.k) && m.k !== e.rg.cls && !e.rg.xcls.includes(m.k)) e.rg.xcls.push(m.k); else return;
        e.rg.pend--; e.rg.need2 = e.rg.pend > 0;
      }
      else if (m.t === 'cls') { // choose a first class (once). Any class choice already earned (say from B-O-N-K) comes up straight after it.
        if (e.rg.need && !e.rg.cls && Object.hasOwn(CLASSES, m.k)) { e.rg.cls = m.k; e.rg.need = false; e.rg.need2 = e.rg.pend > 0; }
      }
      else if (m.t === 'reroll') { // new offers: a re-roll token if you have one, gold if not. The free pick only takes tokens.
        const draft = m.what === 'draft';
        if (draft && (!e.rg.draft || e.rg.draft.some(d => d.sold))) return;
        if (e.rg.rerolls > 0) e.rg.rerolls--; else if (!draft && e.rg.gold >= rerollCost(e.rg)) e.rg.gold -= rerollCost(e.rg); else return;
        if (draft) rollDraft(e); else rollOffers(e);
      }
      else {
        e.ready = true;
        if (humans().every(h => h.ready)) G.phaseUntil = Math.min(G.phaseUntil, now + 1500); // everyone is done shopping: start early
      }
      sendRg(e);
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
