// Grapple Goobers - browser game client.
import * as THREE from 'three';
import { World, stepPlayer, stepProjectile, rayBox, EYE, GRAPPLE_RANGE, DUCK_H, DUCK_EYE } from '/shared/physics.js';
import { WEAPONS, GUN_COUNT, BOOSTS, BOOST_MUL, PART_COUNT, MAX_HP, MONSTERS, MINI_SCALE, HORDE, SPIT, GREM_SIZE, affixList, gremName, WEATHER } from '/shared/constants.js';
import { buildMonster, animateMonster, makeBeam, setBeam } from './monsters.js';
import { HordeView } from './horde.js';
import * as RUI from './rogue.js';
import { RG, ABILITIES, STATS, CLASSES, KIND_NAME, smashStats, GOD, bodyStats, gunFor, abilityFor, augCount, SLOTS, slotPrice, WMODS, AUGMENTS, POWERS, MUTATORS } from '/shared/rogue.js';
import { buildCharacter, animateCharacter, buildGun, OUTLINE, setDetail } from './character.js';
import { buildWorldMesh, makePickup, nameSprite } from './world.js';
import { ElemView } from './elements.js';
import { FX, CONFETTI } from './fx.js';
import { sfx, initAudio, setVolume } from './audio.js';
import * as UI from './ui.js';

const $ = UI.$, esc = UI.esc;
const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const angDiff = (a, b) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; };
const rnd = n => (Math.random() * n) | 0;

const opts = Object.assign({ sens: 1, vol: 0.6, shadows: true, outlines: true, gfx: 'auto' }, load('gg_opts', {}));
OUTLINE.visible = !!opts.outlines;
const look = { h: rnd(PART_COUNT), t: rnd(PART_COUNT), l: rnd(PART_COUNT) };
{
  const sv = load('gg_look', null);
  if (sv) for (const k of ['h', 't', 'l']) if (Number.isInteger(sv[k]) && sv[k] >= 0 && sv[k] < PART_COUNT) look[k] = sv[k];
}
setVolume(opts.vol);

// ---------------- renderer ----------------
const canvas = $('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: opts.gfx !== 'low', powerPreference: 'high-performance' }); // (smoothing edges costs a lot on weak chips; Low turns it off from the next page load)
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.autoClear = false;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(80, 1, 0.08, 3000);
camera.rotation.order = 'YXZ';
const hemi = new THREE.HemisphereLight(0xffffff, 0x666666, 1.2);
const sun = new THREE.DirectionalLight(0xffffff, 2);
sun.castShadow = !!opts.shadows;
sun.shadow.mapSize.set(2048, 2048);
{
  const c = sun.shadow.camera; c.left = -75; c.right = 75; c.top = 75; c.bottom = -75; c.near = 1; c.far = 340;
  sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.06;
}
scene.add(hemi, sun, sun.target);
const fx = new FX(scene);
const hordeView = new HordeView(scene);

// the gun you hold is drawn in its own little scene on top, so it never pokes through walls
const vmScene = new THREE.Scene(), vmCam = new THREE.PerspectiveCamera(60, 1, 0.01, 10);
vmScene.add(new THREE.HemisphereLight(0xffffff, 0x777788, 1.7));
{ const l = new THREE.DirectionalLight(0xffffff, 1.6); l.position.set(1, 2, 1); vmScene.add(l); }
const vm = new THREE.Group(); vmScene.add(vm);

const ropeMat = new THREE.LineBasicMaterial({ color: 0xfff3a8 });
const makeRope = () => { const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), ropeMat); l.frustumCulled = false; l.visible = false; scene.add(l); return l; };
const setRope = (l, ax, ay, az, bx, by, bz) => { const p = l.geometry.attributes.position; p.setXYZ(0, ax, ay, az); p.setXYZ(1, bx, by, bz); p.needsUpdate = true; l.visible = true; };
const myRope = makeRope();

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = vmCam.aspect = w / h;
  camera.updateProjectionMatrix(); vmCam.updateProjectionMatrix();
}
window.addEventListener('resize', resize); resize();

// ---------------- state ----------------
const S = {
  ws: null, id: 0, code: '', phase: 'title', host: 0, urls: [], settings: {}, saved: [], roster: new Map(),
  map: null, world: null, wm: null, pickups: [], projs: new Map(), players: new Map(),
  roundEnd: 0, warmEnd: 0, phaseEnd: 0, guns: 'random', roundGun: -1, locked: false, inRound: false,
  stepOff: 0, kick: 0, shake: 0, fov: 80, deathAt: null, respawnAt: 0, lastCount: -1, lastSec: -1,
  canVote: false, voted: false, scoresShown: false, lastSend: 0, frameNo: 0, last: false,
  // monster rounds: mode is 'pvp' or 'boss', fx is this round's twist ('bonus' or 'minis')
  dip: 0, mode: 'pvp', fx: null, mobs: new Map(), mobNames: new Map(), spits: new Map(),
  // rogue-like: rg = my build as the server sent it, st = my numbers worked out from it
  rogue: false, ffa: false, kind: '', rg: null, show: new Map(), status: new Map(), portals: [], holes: [], chillUntil: 0, st: bodyStats(null), shopEnd: 0, shopNext: null, wishX: 0, wishZ: 0, skipN: 0, skipNeed: 0, skipped: false, bossHud: '',
};
const me = {
  x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, onGround: false, grapple: null, grappleT: 0, yaw: 0, pitch: 0,
  hp: MAX_HP, alive: false, inv: 1, cur: 0, boosts: [0, 0, 0], nextFire: 0, burstLeft: 0, burstAt: 0, grappleReady: 0, gHeld: false, jumpHeld: false, safe: false, abilAt: [0, 0], abilCd: [0, 0], frenzyUntil: 0, duck: false, sliding: false, wallT: 0, duckK: 0,
};
const K = {}, mouse = { l: false, r: false };
window.__gg = { S, me, K, mouse, hordeView }; // handy for debugging in the browser console (renderer and scene are added below)

const send = o => { if (S.ws && S.ws.readyState === 1) S.ws.send(JSON.stringify(o)); };
const r2 = v => Math.round(v * 100) / 100;
const nameOf = id => { const p = S.roster.get(id); return p ? p.name : (S.mobNames.get(id) || '???'); };
const volAt = (x, y, z) => { const d = Math.hypot(x - me.x, y - me.y, z - me.z); return Math.pow(clamp(1 - d / 95, 0, 1), 1.5); };
const elemView = new ElemView(scene, fx, sfx, volAt); // fire, water and ice lying on the map

// ---------------- title + lobby ----------------
const title = UI.initTitle(look, load('gg_name', '') || UI.sillyName(), (name, lk) => {
  initAudio();
  store('gg_name', name); store('gg_look', lk);
  title.msg('Connecting…');
  connect(name);
});
UI.initRooms({
  onCreate: open => { initAudio(); send({ t: 'create', open }); },
  onJoin: code => { initAudio(); send({ t: 'join', code }); },
});
UI.initLobby({
  onSet: s => send({ t: 'set', s }),
  onStart: () => { initAudio(); send({ t: 'start' }); lock(); },
  onDel: id => send({ t: 'del', id }),
  onLeave: () => send({ t: 'leave' }),
});
RUI.initShop({
  rg: () => S.rg,
  take: (src, i, to) => send({ t: src === 'draft' ? 'draft' : 'buy', i, to }),
  reroll: what => send({ t: 'reroll', what }),
  ready: () => send({ t: 'ready' }),
  cls: k => send({ t: 'cls', k }),
  cls2: k => send({ t: 'cls2', k }),
  banish: (src, i) => send({ t: 'banish', src, i }),
  dbl: k => send({ t: 'dbl', k }),
  myth: k => send({ t: 'myth', k }),
  redraw: () => RUI.renderShop(S),
});
// the shop countdown ticks even though nothing is being drawn behind it
setInterval(() => {
  if (S.phase !== 'shop') return;
  const left = Math.max(0, Math.ceil((S.shopEnd - performance.now()) / 1000));
  $('shopTimer').textContent = left > 0 ? `⏳ ${left}` : 'Here we go…';
}, 250);
// While the room picker is showing, keep its list of open rooms fresh.
setInterval(() => { if (S.phase === 'rooms') send({ t: 'list' }); }, 3000);

function connect(name) {
  if (S.ws && S.ws.readyState <= 1) return;
  const ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host);
  S.ws = ws;
  // A link like /?room=ABCD drops you straight into that room.
  ws.onopen = () => send({ t: 'hello', name, look, room: new URLSearchParams(location.search).get('room') || '' });
  ws.onmessage = ev => {
    let m; try { m = JSON.parse(ev.data); } catch { return; }
    const h = H[m.t];
    if (h) try { h(m); } catch (err) { console.error('message', m.t, err); } // one bad message must not break the rest
  };
  ws.onclose = () => {
    if (S.id || S.phase === 'rooms') { exitLock(); UI.show('pause', false); UI.show('lost'); }
    else title.msg('Could not reach the game server. Is it running?');
  };
}

// Tidy up after leaving a room, so the room picker starts from a clean slate.
function leaveCleanup() {
  S.id = 0; S.code = ''; S.inRound = false; S.scoresShown = false;
  S.roster.clear();
  for (const id of [...S.players.keys()]) removeRemote(id);
  me.alive = false; me.grapple = null; myRope.visible = false; mouse.l = mouse.r = false;
  clearMobs();
  if (myBody.rag) endRag(myBody);
  exitLock();
  for (const id of ['hud', 'lobby', 'roundEnd', 'final', 'pause', 'dead', 'scores', 'shop']) UI.show(id, false);
}

// ---------------- world + players ----------------
function loadMap(map) {
  if (S.wm) { scene.remove(S.wm.group); S.wm.dispose(); }
  S.map = map; S.world = new World(map);
  S.wm = buildWorldMesh(map, S.world); scene.add(S.wm.group);
  const T = map.theme;
  scene.fog = new THREE.Fog(T.skyBot, 90, 620); applyView();
  scene.background = new THREE.Color(T.skyBot);
  hemi.color.set(0xffffff).lerp(new THREE.Color(T.skyTop), 0.15);
  hemi.groundColor.set(T.walk).lerp(new THREE.Color(0xffffff), 0.3);
  hemi.intensity = T.amb * 1.7; sun.intensity = T.sun * 1.1;
}

function setViewGun(w) {
  vm.clear();
  const g = buildGun(w); g.scale.setScalar(w === 2 ? 0.56 : 0.72); // the rocket launcher is chunky: keep it out of the way
  g.traverse(o => { o.castShadow = false; });
  vm.add(g);
}

function getRemote(id) {
  let r = S.players.get(id);
  if (r) return r;
  const info = S.roster.get(id);
  if (!info) return null;
  const g = buildCharacter(info.look), tag = nameSprite(info.name, info.bot);
  tag.position.y = 2.3; g.add(tag);
  g.visible = false; scene.add(g);
  r = { id, g, ud: g.userData, rope: makeRope(), x: 0, y: 0, z: 0, yaw: 0, pitch: 0, tx: 0, ty: 0, tz: 0, tyaw: 0, tpitch: 0, alive: false, fresh: true, cur: -1, grap: null, phase: 0, flags: 0, hp: MAX_HP };
  r.tag = tag; r.rag = null; r.sq = 0; r.sqV = 0; r.fall = 0; // sq = how stretched (+) or squashed (-) the Goober is
  S.players.set(id, r);
  return r;
}
function removeRemote(id) {
  const r = S.players.get(id);
  if (!r) return;
  scene.remove(r.g); scene.remove(r.rope); r.rope.geometry.dispose();
  S.players.delete(id);
}
function setRemoteGun(r, w) {
  r.cur = w;
  r.ud.gunMount.clear();
  if (w >= 0 && w < GUN_COUNT) { const g = buildGun(w); g.scale.setScalar(1.15); r.ud.gunMount.add(g); }
  r.far = undefined; // re-apply near/far detail to the new gun
}

// ---------------- ragdolls ----------------
// A bonked Goober goes flying: the body tumbles through the air, bounces, and flops down flat.
const ragOff = new THREE.Vector3();
const myBody = { g: null, ud: null, rag: null }; // your own body, seen from the bonk camera
const posOf = id => id === S.id ? me : (S.players.get(id) || S.mobs.get(id) || null);
function startRag(o, x, y, z, from, w) {
  const power = w === 2 || w === 3 ? 12 : w === -1 ? 9 : 7; // explosions and laser eyes throw you further
  let dx = from ? x - from.x : 0, dz = from ? z - from.z : 0;
  const d = Math.hypot(dx, dz);
  if (d < 0.05) { const a = Math.random() * Math.PI * 2; dx = Math.cos(a); dz = Math.sin(a); } else { dx /= d; dz /= d; }
  o.g.scale.set(1, 1, 1);
  o.rag = { x, y: y + 0.9, z, vx: dx * power, vy: power * 0.75 + 2, vz: dz * power, sx: (Math.random() < 0.5 ? -1 : 1) * (6 + Math.random() * 6), sz: (Math.random() - 0.5) * 10, t: 0, rest: false };
}
function stepRag(o, dt, t) {
  const g = o.rag, W = S.world, rot = o.g.rotation;
  g.t += dt;
  if (!g.rest) {
    g.vy -= 24 * dt;
    const nx = g.x + g.vx * dt, nz = g.z + g.vz * dt;
    if (W.hit(nx, g.y - 0.4, nz) >= 0) { g.vx *= -0.3; g.vz *= -0.3; } else { g.x = nx; g.z = nz; }
    const h = g.vy <= 0 ? W.raycast(g.x, g.y, g.z, 0, -1, 0, 0.45 - g.vy * dt) : null;
    if (h) {
      g.y = h.y + 0.42;
      if (g.vy < -5) { g.vy *= -0.35; g.vx *= 0.6; g.vz *= 0.6; g.sx *= 0.6; g.sz *= 0.6; }
      else { g.rest = true; g.vx = g.vy = g.vz = 0; }
    } else g.y += g.vy * dt;
    if (g.y < -30 || g.t > 5) g.rest = true;
    rot.x += g.sx * dt; rot.z += g.sz * dt;
    animateCharacter(o.ud, 9, t * 16, t, 0);
  } else {
    // settle lying flat
    const k = Math.min(1, dt * 10);
    rot.x += ((Math.round(rot.x / Math.PI - 0.5) + 0.5) * Math.PI - rot.x) * k;
    rot.z += (Math.round(rot.z / Math.PI) * Math.PI - rot.z) * k;
    animateCharacter(o.ud, 0, 0, t, 0);
  }
  ragOff.set(0, 0.9, 0).applyEuler(rot);
  o.g.position.set(g.x - ragOff.x, g.y - ragOff.y, g.z - ragOff.z);
  o.g.visible = true;
}
function endRag(o) {
  o.rag = null;
  if (o.g) { o.g.rotation.set(0, 0, 0); if (o === myBody) o.g.visible = false; }
  if (o.tag) o.tag.visible = true;
}

// ---------------- monsters ----------------
function syncMobs(list) {
  const seen = new Set();
  for (const a of list) {
    seen.add(a[0]);
    let o = S.mobs.get(a[0]);
    if (!o) {
      const mini = !!a[2], M = MONSTERS[a[1]] || MONSTERS[0], k = mini ? MINI_SCALE : 1, g = buildMonster(a[1], mini);
      o = { isMob: true, id: a[0], kind: a[1], mini, g, ud: g.userData, x: a[3], y: a[4], z: a[5], yaw: a[6], r: Math.max(0.55, M.r * k), h: M.h * k,
        phase: 0, flash: 0, laser: 0, tgt: 0, hp: a[7], maxHp: a[8], name: M.name, icon: M.icon, beams: [makeBeam(), makeBeam()], afx: affixList(a[11] || 0) };
      if (o.afx.length) o.name = o.afx.map(x => x.name).join(' ') + ' ' + M.name; // giants pick up gremlin items on later waves
      if (!mini && S.mode === 'boss' && S.giants <= 1) $('bossName').textContent = `${M.icon} ${o.name}`;
      scene.add(g, o.beams[0], o.beams[1]);
      S.mobs.set(o.id, o);
      S.mobNames.set(o.id, mini ? `a mini ${M.name}` : o.name);
    }
    o.tx = a[3]; o.ty = a[4]; o.tz = a[5]; o.tyaw = a[6]; o.hp = a[7]; o.maxHp = a[8];
    if (a[9] !== o.laser) {
      const v = volAt(o.x, o.y, o.z) * (o.mini ? 0.5 : 1);
      if (a[9] === 1) { sfx.charge(v); if (a[10] === S.id && me.alive) UI.announce('', '⚠️ Laser eyes on YOU! Get behind something!', 1400); }
      else if (a[9] === 2) sfx.laser(v);
    }
    o.laser = a[9]; o.tgt = a[10];
  }
  for (const o of [...S.mobs.values()]) if (!o.horde && !seen.has(o.id)) removeMob(o); // (gremlins are kept up to date by syncHorde)
}
// Horde gremlins live in S.mobs too (so shots hit them like any monster), but they are light: no model of their own.
function syncHorde(list, hw) {
  const seen = new Set();
  for (const a of list) {
    seen.add(a[0]);
    let o = S.mobs.get(a[0]);
    if (!o) {
      const T = HORDE[a[1]] || HORDE[0];
      // a[8] = which gremlin items it carries, a[9] = size: 1 elite, 2 mini boss, 3 a little one from a Splitting gremlin
      const aff = a[8] || 0, big = a[9] === 3 ? 0 : (a[9] || 0), size = a[9] === 3 ? 0.7 : GREM_SIZE[big], afx = affixList(aff);
      o = { isMob: true, horde: true, type: a[1], id: a[0], x: a[2], y: a[3], z: a[4], yaw: a[5], r: T.r * size, h: T.h * size, hp: a[6], maxHp: a[6], flash: 0, phase: Math.random() * 6, pop: 0.2, st: 0,
        aff, big, size, tint: afx.length ? afx[0].color : 0, tint2: afx.length > 1 ? afx[1].color : 0 };
      S.mobs.set(o.id, o); S.mobNames.set(o.id, 'a ' + gremName(a[1], aff, big));
    }
    o.tx = a[2]; o.ty = a[3]; o.tz = a[4]; o.tyaw = a[5]; o.hp = a[6];
    if (a[7] === 1 && o.st !== 1) sfx.fuse(volAt(o.x, o.y, o.z)); // a boomer just lit its fuse: run!
    o.st = a[7];
  }
  for (const o of [...S.mobs.values()]) if (o.horde && !seen.has(o.id)) S.mobs.delete(o.id);
  if (hw) S.hw = hw;
}
function updateHorde(dt, t) {
  if (S.phase !== 'playing' || (S.mode !== 'horde' && !S.ffa)) { hordeView.clear(); if (S.spits.size) clearSpits(); return; }
  const k = Math.min(1, dt * 9), list = [];
  for (const o of S.mobs.values()) {
    if (!o.horde) continue;
    const px = o.x, pz = o.z;
    o.x += (o.tx - o.x) * k; o.y += (o.ty - o.y) * k; o.z += (o.tz - o.z) * k; o.yaw += angDiff(o.yaw, o.tyaw) * k;
    o.phase += Math.hypot(o.x - px, o.z - pz) * 2.6 + dt * 1.5;
    o.flash = Math.max(0, o.flash - dt * 6); o.pop = Math.min(1, o.pop + dt * 3);
    if (o.tint && Math.random() < dt * (o.big === 2 ? 26 : 9)) { // elites and mini bosses sparkle in the colours of what they carry
      const a = Math.random() * 6.28, rr = o.r * (0.8 + Math.random() * 0.6);
      fx.spark(o.x + Math.cos(a) * rr, o.y + Math.random() * o.h, o.z + Math.sin(a) * rr, 0, 1.4, 0, 0.6, o.big === 2 ? 0.16 : 0.1, -1.5, o.tint2 && Math.random() < 0.5 ? o.tint2 : o.tint);
    }
    list.push(o);
  }
  hordeView.draw(list, t);
  // spit blobs fly on their own between the server's messages
  for (const s of S.spits.values()) {
    s.t += dt; s.vy -= SPIT.grav * dt;
    s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt;
    s.mesh.position.set(s.x, s.y, s.z); s.mesh.scale.setScalar(1 + Math.sin(t * 20 + s.id) * 0.15);
    if (s.t > SPIT.life + 0.5) removeSpit(s);
    else if (Math.random() < dt * 14) fx.spark(s.x, s.y, s.z, 0, 0.5, 0, 0.35, 0.1, 1, 0x38d9a9);
  }
}
// ---- drawing powers: orbs circling Goobers, static-field rings, soul glow, fire and frost on victims, burning trails ----
const ORB_GEO = new THREE.SphereGeometry(0.24, 12, 10), ORB_MAT = new THREE.MeshBasicMaterial({ color: 0x9bf6ff });
const ORB_RIM = new THREE.Mesh(new THREE.SphereGeometry(0.3, 12, 10), new THREE.MeshBasicMaterial({ color: 0x2b1b4b, side: THREE.BackSide }));
const AURA_GEO = new THREE.TorusGeometry(1, 0.035, 6, 48).rotateX(Math.PI / 2);
const orbPool = [], auraPool = [], portalPool = [];
const HOLE_GEO = new THREE.SphereGeometry(1, 20, 16), HOLE_MAT = new THREE.MeshBasicMaterial({ color: 0x0b0714 });
const PORTAL_GEO = new THREE.CylinderGeometry(0.55, 0.9, 12, 12, 1, true).translate(0, 6, 0);
const PORTAL_MAT = new THREE.MeshBasicMaterial({ color: 0x9d4edd, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
const PORTAL_RING = new THREE.MeshBasicMaterial({ color: 0xff5fa2, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending });
function updatePowerFx(dt, t, now) {
  let oi = 0, ai = 0;
  if (S.phase === 'playing') { // (fire and frost also come from elite gremlins in classic horde rounds)
    const a0 = Date.now() / 1000 * 2.4; // the server spins its orbs by the same clock
    for (const [id, sh] of S.show) {
      const o = id === S.id ? (me.alive ? me : null) : S.players.get(id);
      if (!o || !o.alive) continue;
      for (let i = 0; i < sh.orbs; i++) {
        let m = orbPool[oi]; if (!m) { m = orbPool[oi] = new THREE.Mesh(ORB_GEO, ORB_MAT); m.add(ORB_RIM.clone()); scene.add(m); }
        const a = a0 + i * Math.PI * 2 / sh.orbs; m.position.set(o.x + Math.cos(a) * 2.3, o.y + 1 + Math.sin(t * 5 + i) * 0.12, o.z + Math.sin(a) * 2.3); m.visible = true; oi++;
        if (Math.random() < dt * 12) fx.spark(m.position.x, m.position.y, m.position.z, 0, 0.3, 0, 0.3, 0.09, 0, 0x9bf6ff);
      }
      if (sh.god && Math.random() < dt * (sh.god * 18)) { const a = Math.random() * 6.28; fx.spark(o.x + Math.cos(a) * 0.7, o.y + Math.random() * 2, o.z + Math.sin(a) * 0.7, 0, 2.5, 0, 0.6, 0.12, -1, sh.god > 1 ? 0xffd23f : 0xfff3a8); } // gods glow gold
      if (sh.aura) {
        let m = auraPool[ai]; if (!m) { m = auraPool[ai] = new THREE.Mesh(AURA_GEO, new THREE.MeshBasicMaterial({ color: 0xfff3a8, transparent: true, opacity: 0.6, depthWrite: false, blending: THREE.AdditiveBlending })); scene.add(m); }
        const k = (t * 1.3) % 1; m.position.set(o.x, o.y + 0.12, o.z); m.scale.setScalar(sh.aura * (0.75 + 0.25 * k)); m.material.opacity = 0.75 * (1 - k * 0.7); m.visible = true; ai++;
        if (Math.random() < dt * 10) { const a = Math.random() * 6.28, r = Math.random() * sh.aura; fx.spark(o.x + Math.cos(a) * r, o.y + 0.2, o.z + Math.sin(a) * r, 0, 3, 0, 0.25, 0.08, 0, 0xfff3a8); }
      }
      if (sh.souls && Math.random() < dt * (2 + sh.souls * 2.5)) { const a = Math.random() * 6.28; fx.spark(o.x + Math.cos(a) * 0.5, o.y + 0.3 + Math.random() * 1.2, o.z + Math.sin(a) * 0.5, 0, 1.6, 0, 0.8, 0.1 + sh.souls * 0.008, -2, Math.random() < 0.5 ? 0xc65bff : 0xff5fa2); }
    }
    for (const [id, st] of S.status) {
      if (st.burn < now && st.chill < now && !(st.mark > now) && !(st.wet > now) && !(st.frozen > now)) { S.status.delete(id); continue; }
      const o = posOf(id); if (!o || o.alive === false) continue;
      const h = o.isMob ? o.h : 1.8, w = o.isMob ? o.r : 0.4;
      if (st.burn > now && Math.random() < dt * 26) fx.spark(o.x + (Math.random() - 0.5) * w * 2, o.y + Math.random() * h, o.z + (Math.random() - 0.5) * w * 2, 0, 2.2, 0, 0.45, 0.14, -4, Math.random() < 0.5 ? 0xff8a1f : 0xffd23f);
      if (st.wet > now && Math.random() < dt * 14) fx.spark(o.x + (Math.random() - 0.5) * w * 2, o.y + h * (0.4 + Math.random() * 0.6), o.z + (Math.random() - 0.5) * w * 2, 0, -1, 0, 0.5, 0.08, 8, 0x2bd9ff); // dripping
      if (st.frozen > now && Math.random() < dt * 40) fx.spark(o.x + (Math.random() - 0.5) * w * 2.2, o.y + Math.random() * h, o.z + (Math.random() - 0.5) * w * 2.2, 0, 0, 0, 0.3, 0.22, 0, Math.random() < 0.5 ? 0xd2f6ff : 0xffffff); // frozen solid
      if (st.mark > now && Math.random() < dt * 45) { const a = t * 7 + Math.random() * 0.6, rr = w + 0.35; fx.spark(o.x + Math.cos(a) * rr, o.y + h + 0.45, o.z + Math.sin(a) * rr, 0, -0.4, 0, 0.35, 0.17, 0, 0xff2b2b); } // Marked: a red ring spinning over its head
      if (st.chill > now && Math.random() < dt * 30) fx.spark(o.x + (Math.random() - 0.5) * w * 2, o.y + Math.random() * h, o.z + (Math.random() - 0.5) * w * 2, 0, -0.6, 0, 0.6, 0.1, 1, Math.random() < 0.5 ? 0x9bf6ff : 0xffffff);
    }
  }
  // black holes: a swirl of dark sparks falling inwards; if it is an enemy's and I am close, it drags me in too
  for (let i = S.holes.length - 1; i >= 0; i--) {
    const q = S.holes[i];
    if (q.until < now || S.phase !== 'playing') { if (q.mesh) scene.remove(q.mesh); S.holes.splice(i, 1); continue; }
    if (!q.mesh) { q.mesh = new THREE.Mesh(HOLE_GEO, HOLE_MAT); q.rim = new THREE.Mesh(AURA_GEO, PORTAL_RING); q.mesh.add(q.rim); scene.add(q.mesh); } // a black ball with a spinning bright rim
    { const k = 1 - (q.until - now) / 2000; q.mesh.position.set(q.x, q.y, q.z); q.mesh.scale.setScalar(0.5 + k * 1.3 + Math.sin(t * 25) * 0.08); q.rim.scale.setScalar(1.6 + Math.sin(t * 9) * 0.3); q.rim.rotation.set(t * 3, 0, t * 2); }
    for (let k = 0; k < 3; k++) { const a = Math.random() * 6.28, r = 2 + Math.random() * 7; fx.spark(q.x + Math.cos(a) * r, q.y + (Math.random() - 0.5) * 3, q.z + Math.sin(a) * r, -Math.cos(a) * r * 2.2, 0, -Math.sin(a) * r * 2.2, 0.4, 0.13, 0, Math.random() < 0.6 ? 0x2b1b4b : 0xc65bff); }
    if (me.alive && q.by !== S.id && (S.mode === 'pvp' || S.ffa)) { const dx = q.x - me.x, dz = q.z - me.z, d = Math.hypot(dx, dz); if (d < 11 && d > 0.5) { me.vx += dx / d * 55 * dt; me.vz += dz / d * 55 * dt; } }
  }
  // spawn portals: a dark swirling column with a ring on the ground, so you can see where gremlins are about to come from
  let pi = 0;
  for (let i = S.portals.length - 1; i >= 0; i--) {
    const q = S.portals[i];
    if (q.until < now || S.phase !== 'playing') { if (S.phase === 'playing') fx.burst(q.x, q.y + 0.8, q.z, q.big ? 40 : 12, [0x9d4edd, 0xff5fa2, 0x2b1b4b], q.big ? 9 : 5, 0.6, q.big ? 0.16 : 0.1); S.portals.splice(i, 1); continue; }
    let m = portalPool[pi]; if (!m) { m = portalPool[pi] = new THREE.Group(); const col = new THREE.Mesh(PORTAL_GEO, PORTAL_MAT), ring = new THREE.Mesh(AURA_GEO, PORTAL_RING); m.add(col, ring); m.userData = { col, ring }; scene.add(m); }
    const k = (now - q.at) / (q.until - q.at), s = q.big ? 2.4 : 1;
    m.position.set(q.x, q.y + 0.05, q.z); m.visible = true; pi++;
    m.userData.col.scale.set(s * (0.5 + k * 0.6), 0.4 + k * 0.8, s * (0.5 + k * 0.6)); m.userData.col.rotation.y = t * 6;
    m.userData.ring.scale.setScalar(s * (1.6 - k * 0.9)); m.userData.ring.position.y = 0.08;
    if (Math.random() < dt * 30) { const a = Math.random() * 6.28, r = s * 1.1; fx.spark(q.x + Math.cos(a) * r, q.y + 0.1, q.z + Math.sin(a) * r, -Math.cos(a) * 1.5, 3.5, -Math.sin(a) * 1.5, 0.5, 0.11, -2, Math.random() < 0.5 ? 0xc65bff : 0xff5fa2); }
  }
  for (; pi < portalPool.length; pi++) portalPool[pi].visible = false;
  for (; oi < orbPool.length; oi++) orbPool[oi].visible = false;
  for (; ai < auraPool.length; ai++) auraPool[ai].visible = false;
}
const SPIT_GEO = new THREE.SphereGeometry(0.22, 10, 8), SPIT_MAT = new THREE.MeshBasicMaterial({ color: 0x5cf2c0 });
function removeSpit(s) { scene.remove(s.mesh); S.spits.delete(s.id); }
function clearSpits() { for (const s of [...S.spits.values()]) removeSpit(s); }
function removeMob(o) {
  if (o.horde) { S.mobs.delete(o.id); return; }
  scene.remove(o.g, o.beams[0], o.beams[1]);
  for (const b of o.beams) b.material.dispose();
  S.mobs.delete(o.id);
}
function clearMobs() { for (const o of [...S.mobs.values()]) removeMob(o); }

function updateMobs(dt, t) {
  for (const o of S.mobs.values()) {
    if (o.horde) continue; // drawn all together by updateHorde
    if (S.phase !== 'playing') { o.g.visible = false; o.beams[0].visible = o.beams[1].visible = false; continue; }
    const k = Math.min(1, dt * 10), px = o.x, pz = o.z;
    o.x += (o.tx - o.x) * k; o.y += (o.ty - o.y) * k; o.z += (o.tz - o.z) * k; o.yaw += angDiff(o.yaw, o.tyaw) * k;
    const sp = Math.hypot(o.x - px, o.z - pz) / Math.max(dt, 1e-4);
    o.phase += sp * dt * (o.mini ? 3.2 : 1.1);
    const stepN = Math.floor(o.phase / Math.PI);
    if (!o.mini && stepN !== o.stepN) { // a giant foot comes down
      o.stepN = stepN;
      const v = volAt(o.x, o.y, o.z);
      if (v > 0.03) { sfx.stomp(v); if (me.alive) S.shake = Math.min(1, S.shake + v * 0.55); }
    }
    o.flash = Math.max(0, o.flash - dt * 6);
    if (o.afx && o.afx.length && Math.random() < dt * 30) { const x = o.afx[Math.floor(Math.random() * o.afx.length)], a = Math.random() * 6.28, rr = o.r * (0.9 + Math.random() * 0.5); fx.spark(o.x + Math.cos(a) * rr, o.y + Math.random() * o.h, o.z + Math.sin(a) * rr, 0, 2.5, 0, 0.9, 0.3, -1.5, x.color); }
    o.g.visible = true;
    o.g.position.set(o.x, o.y, o.z); o.g.rotation.y = o.yaw;
    o.g.scale.setScalar(o.ud.scale * (1 + o.flash * 0.05));
    animateMonster(o.ud, Math.min(1, sp / (o.mini ? 3 : 1.5)), o.phase, t, o.laser);
    // laser eyes: a thin flickering aim line while warming up, then two fat beams
    let tx = 0, ty = 0, tz = 0, on = false;
    if (o.laser) {
      if (o.tgt === S.id) { if (me.alive) { tx = me.x; ty = me.y + 0.9; tz = me.z; on = true; } }
      else { const r = S.players.get(o.tgt); if (r && r.alive) { tx = r.x; ty = r.y + 1; tz = r.z; on = true; } }
    }
    const sy = Math.sin(o.yaw), cy = Math.cos(o.yaw), e = o.ud.eye, s = o.ud.scale, firing = o.laser === 2;
    for (let i = 0; i < 2; i++) {
      const b = o.beams[i];
      if (!on) { b.visible = false; continue; }
      const lx = (i ? -1 : 1) * e[0] * s, lz = e[2] * s;
      const w = (firing ? 0.38 + Math.sin(t * 50) * 0.08 : 0.07) * (o.mini ? 0.35 : 1);
      setBeam(b, o.x + lx * cy + lz * sy, o.y + e[1] * s, o.z - lx * sy + lz * cy, tx, ty, tz, w, firing ? 0.85 : 0.3 + ((t * 6) % 1) * 0.3);
    }
    if (on && firing && Math.random() < 0.5) fx.burst(tx, ty, tz, 2, [0xff2b2b, 0xffd23f], 4, 0.35, 0.1);
  }
}

function placeMe(y) {
  me.x = y.x; me.y = y.y; me.z = y.z; me.vx = me.vy = me.vz = 0; me.yaw = y.yaw; me.pitch = 0;
  me.alive = true; me.hp = S.rogue ? S.st.maxHp : MAX_HP; me.inv = y.inv; me.cur = y.cur; me.boosts = [0, 0, 0]; me.grapple = null; me.onGround = false;
  S.deathAt = null; S.stepOff = 0;
  myRope.visible = false;
  me.burstLeft = 0; me.duck = me.sliding = false; me.wallT = 0; me.wallK = 0; me.duckK = 0; me.h = undefined;
  setViewGun(me.cur);
  UI.hudWeapons(me.inv, me.cur); UI.hudHealth(me.hp); UI.show('dead', false);
}

// the gamble machine I am standing at, if any (rogue-like)
function nearMachine() {
  let best = null, bd = 2.6;
  for (const p of S.pickups) { if (p.p.k !== 'm') continue; const d = Math.hypot(p.p.x - me.x, p.p.z - me.z); if (d < bd && Math.abs(p.p.y - me.y) < 2.5) { bd = d; best = p; } }
  return best;
}
// the gambling line under the timer: text, look ('spin' | 'win' | 'lose' | 'none'), how long it stays
let gambleTimer = 0;
function gambleHud(txt, kind, ms) {
  const el = $('gambleHud'); el.textContent = txt; el.className = kind;
  clearTimeout(gambleTimer); gambleTimer = setTimeout(() => el.classList.add('hidden'), ms);
}
// the price over every machine is MY price, which changes as I play
function machinePrices() {
  if (!S.rg) return;
  for (const p of S.pickups) if (p.p.k === 'm') p.setPrice('🪙 ' + slotPrice(S.rg.b, p.p.t));
}
const ITEM = { wmod: WMODS, aug: AUGMENTS, pow: POWERS };
function switchGun(w) {
  if (!(me.inv & (1 << w)) || w === me.cur) return;
  me.cur = w; me.burstLeft = 0; setViewGun(w); UI.hudWeapons(me.inv, me.cur);
  me.nextFire = Math.max(me.nextFire, performance.now() + 220);
  sfx.tick();
}
function cycleGun(dir) {
  for (let i = 1; i <= GUN_COUNT; i++) { const w = (me.cur + dir * i + GUN_COUNT * 2) % GUN_COUNT; if (me.inv & (1 << w)) { switchGun(w); return; } }
}

function startRound(m) {
  S.phase = 'playing'; S.inRound = true;
  for (const id of ['lobby', 'roundEnd', 'final', 'dead', 'shop']) UI.show(id, false);
  UI.show('hud');
  S.rogue = !!m.rg; S.ffa = !!m.ffa; S.kind = m.kind || '';
  S.weather = m.weather || ''; // this round's weather: the hazards and weather are set up once the map is built (see below)
  if (!S.rogue) { S.rg = null; S.st = bodyStats(null); }
  UI.setMaxHp(S.st.maxHp); UI.show('rgHud', S.rogue); if (S.rogue) RUI.hudBuild(S);
  me.abilAt = [0, 0]; me.frenzyUntil = 0; S.status.clear(); elemView.clear(); S.wetUntil = 0; S.frozenUntil = 0; S.portals.length = 0; for (const q of S.holes) if (q.mesh) scene.remove(q.mesh); S.holes.length = 0; S.chillUntil = 0;
  loadMap(m.map);
  for (const p of S.pickups) { scene.remove(p.g); p.dispose(); }
  S.pickups = m.pickups.map(a => { const p = makePickup({ k: a[0], t: a[1], x: a[2], y: a[3], z: a[4], on: !!a[5] }); scene.add(p.g); return p; });
  machinePrices();
  for (const pr of S.projs.values()) scene.remove(pr.mesh);
  S.projs.clear();
  for (const r of S.players.values()) { r.alive = false; r.fresh = true; r.g.visible = false; r.rope.visible = false; if (r.rag) endRag(r); }
  if (myBody.rag) endRag(myBody);
  for (const i of m.gone || []) { S.world.removeBox(i); S.wm.hide(i); } // bits already blown up before you joined
  elemView.setHazards(m.hz); elemView.setWeather(m.weather); // fuel barrels, hydrants, cryo tanks; rain, snow or heat
  const WXI = WEATHER[m.weather];
  if (WXI && m.n !== S.wxShown) { S.wxShown = m.n; setTimeout(() => { if (S.weather === m.weather) { UI.announce(`${WXI.icon} ${WXI.name}`, WXI.desc, 4000); UI.addFeed(`${WXI.icon} <b>${WXI.name}</b> this round`); } }, 5500); }
  const now = performance.now();
  S.roundEnd = now + m.ms; S.warmEnd = now + m.warm; S.guns = m.guns; S.roundGun = m.gun; S.lastCount = -1; S.lastSec = -1;
  placeMe(m.you);
  $('roundInfo').textContent = `Round ${m.n} of ${m.of}` + (S.rogue ? ` · ${KIND_NAME[S.kind] || ''}` : '') + (m.gold2 ? ' · 💰 DOUBLE GOLD' : '');
  S.gold2 = !!m.gold2; $('rgGold').classList.toggle('x2', S.gold2);
  const MU = S.rogue && S.rg && MUTATORS[S.rg.b.mut];
  if (MU && m.n === 1) setTimeout(() => { UI.announce(`${MU.icon} THIS MATCH: ${MU.name.toUpperCase()}`, MU.desc, 4500); UI.addFeed(`${MU.icon} <b>${MU.name}</b> this match: ${MU.desc}`); }, 2500);
  if (S.gold2) setTimeout(() => { if (S.inRound && S.gold2) { UI.announce('💰 DOUBLE GOLD ROUND!', 'Everything you earn this round counts twice', 3500); sfx.saved(); } }, 5200);
  $('mapName').textContent = `${m.map.name}${m.saved ? ' 💾' : ''} · ${m.map.theme.name}`;
  S.mode = m.mode || 'pvp'; S.fx = m.fx || null; S.skipN = 0; S.skipNeed = 0; S.skipped = false; S.bossHud = '';
  clearMobs(); clearSpits(); S.mobNames.clear();
  const boss = S.mode === 'boss', B = MONSTERS[m.boss] || MONSTERS[0];
  const horde = S.mode === 'horde'; S.hw = [0, 0, 0]; S.hordeHud = ''; S.giants = m.giants || 1; S.giantMax = 0;
  UI.show('boss', boss || horde); $('hud').classList.toggle('bossOn', boss || horde);
  if (horde) {
    $('bossName').textContent = '👹 Gremlin horde'; $('bossFill').style.width = '100%'; $('bossSkip').textContent = 'Get ready…';
    UI.announce('HORDE ROUND!', S.rogue ? 'Team up! Every gremlin you bonk is score and gold.' : 'Team up! Waves of gremlins are coming. Most bonks wins the round.', 5000);
    sfx.roar();
  } else if (boss) {
    $('bossName').textContent = `${B.icon} ${B.name}`; $('bossFill').style.width = '100%';
    if (S.ffa) UI.announce('FINAL ROUND!', `Free-for-all! Bonk Goobers, ${S.giants > 1 ? 'the ' + S.giants + ' giants' : B.name} AND the gremlin horde for score. Most score wins it all.`, 6000);
    else UI.announce('MONSTER ROUND!', `Team up and bonk ${B.name} before time runs out!`, 5000);
    sfx.roar();
  } else {
    const sub = S.fx === 'bonus' ? '🎁 Bonus round: guns and boosts everywhere!'
      : S.fx === 'minis' ? '👾 Uh oh! Mini monsters are on the loose!'
      : m.guns === 'roulette' ? `Everybody gets: ${WEAPONS[m.gun].icon} ${WEAPONS[m.gun].silly}!`
      : m.guns === 'fixed' ? 'Guns are waiting in their usual spots' : 'Guns are scattered somewhere new!';
    UI.announce(m.map.name, sub, S.fx ? 5000 : 3800);
  }
  UI.show('pause', !S.locked);
}

function die(killerId, w) {
  if (!myBody.g) { myBody.g = buildCharacter(look); myBody.ud = myBody.g.userData; scene.add(myBody.g); }
  myBody.g.rotation.set(0, me.yaw, 0);
  startRag(myBody, me.x, me.y, me.z, killerId === S.id ? null : posOf(killerId), w);
  me.alive = false; me.grapple = null; myRope.visible = false;
  S.deathAt = { x: me.x, y: me.y, z: me.z }; S.respawnAt = performance.now() + 3000;
  S.killer = killerId === S.id ? 'yourself' : nameOf(killerId);
  fx.burst(me.x, me.y + 1, me.z, 70, CONFETTI, 9, 1.7, 0.16);
  sfx.bonk();
  UI.show('dead');
}

// ---------------- messages from the server ----------------
const refresh = () => {
  if (!$('lobby').classList.contains('hidden')) UI.renderLobby(S);
  if (S.scoresShown) $('scores').innerHTML = UI.scoreTable(S);
};
const inGameView = () => S.map && !$('hud').classList.contains('hidden');

const H = {
  rooms(m) { // the room picker: shown after GO, and again after leaving a room
    if (S.id) leaveCleanup();
    S.phase = 'rooms';
    const now = performance.now();
    if (m.err) { S.roomsErr = m.err; S.roomsErrUntil = now + 7000; }
    title.stop(); UI.show('title', false); UI.show('rooms');
    UI.renderRooms(m.list, now < (S.roomsErrUntil || 0) ? S.roomsErr : '');
    if (location.search) history.replaceState(null, '', location.pathname);
  },
  welcome(m) {
    S.id = m.id; S.code = m.code; S.phase = m.phase; S.settings = m.settings; S.saved = m.saved; S.urls = m.urls; S.host = m.host;
    S.roomsErrUntil = 0;
    history.replaceState(null, '', '?room=' + m.code);
    title.stop(); UI.show('title', false); UI.show('rooms', false); UI.show('lobby'); UI.renderLobby(S);
  },
  roster(m) {
    S.host = m.host;
    S.roster.clear();
    for (const p of m.list) S.roster.set(p.id, p);
    for (const id of [...S.players.keys()]) if (!S.roster.has(id)) removeRemote(id);
    refresh();
  },
  settings(m) { S.settings = m.settings; refresh(); },
  saved(m) { S.saved = m.saved; refresh(); },
  score(m) {
    for (const a of m.s) { const p = S.roster.get(a[0]); if (p) { p.kills = a[1]; p.deaths = a[2]; p.wins = a[3]; p.total = a[4]; p.dmg = a[5] || 0; p.score = a[6] || 0; p.gold = a[7] || 0; } }
    refresh();
  },
  round(m) { startRound(m); },
  s(m) {
    for (const a of m.p) {
      if (a[0] === S.id) {
        if (me.alive && a[6] !== me.hp) { if (a[6] > me.hp && me.hp > 0) UI.healFlash(a[6] - me.hp); me.hp = a[6]; UI.hudHealth(me.hp); } // healing shows as a green pulse and a +N
        me.safe = !!(a[8] & 32);
        continue;
      }
      const r = getRemote(a[0]);
      if (!r) continue;
      r.tx = a[1]; r.ty = a[2]; r.tz = a[3]; r.tyaw = a[4]; r.tpitch = a[5]; r.hp = a[6];
      const alive = !!(a[8] & 1);
      if (alive && (!r.alive || r.fresh)) { r.x = r.tx; r.y = r.ty; r.z = r.tz; r.yaw = r.tyaw; r.fresh = false; }
      r.alive = alive; r.flags = a[8];
      if (r.cur !== a[7]) setRemoteGun(r, a[7]);
      r.grap = (a[8] & 2) ? [a[9], a[10], a[11]] : null;
    }
    if (m.h) syncHorde(m.h, m.hw); // the horde (horde rounds, and the rogue-like final)
    if (S.mode !== 'horde') syncMobs(m.m || []);
  },
  dmg(m) {
    if (m.to === S.id) {
      me.hp = m.hp; UI.hudHealth(me.hp); UI.damageFlash(); sfx.hurt(); S.shake = Math.min(1, S.shake + 0.35);
    } else if (m.by === S.id) { UI.hitMarker(m.hp <= 0); sfx.hit(); }
    const o = S.mobs.get(m.to);
    if (o) { o.flash = 1; o.hp = m.hp; }
    const hitR = S.players.get(m.to);
    if (hitR) hitR.sqV -= 2.6; // flinch
  },
  mdead(m) { // a monster got bonked
    const o = S.mobs.get(m.id), name = S.mobNames.get(m.id) || 'a monster';
    if (S.mode === 'horde' || (o && o.horde)) { // gremlins pop quietly: no line in the feed for every one of a crowd (also in the final round)
      if (o) {
        const T = HORDE[o.type] || HORDE[0];
        fx.burst(o.x, o.y + o.h * 0.5, o.z, o.big === 2 ? 120 : o.type ? 40 : 14, [T.color, T.dark, 0xffffff, 0xffe066, o.tint || 0xffffff], o.big === 2 ? 16 : o.type ? 9 : 6, o.big === 2 ? 1.8 : 0.9, o.big === 2 ? 0.2 : 0.13);
        sfx.bonk(volAt(o.x, o.y, o.z) * (o.type ? 0.9 : 0.5));
        if (o.big === 2) { UI.addFeed(`<b>${esc(nameOf(m.by))}</b> bonked the ${esc(name.replace(/^a /, ''))}!`); sfx.win(); S.shake = Math.min(1, S.shake + 0.5); }
        S.mobs.delete(o.id);
      }
      return;
    }
    UI.addFeed(`<b>${esc(nameOf(m.by))}</b> bonked ${esc(name)}!`);
    if (!o) return;
    const cy = o.y + o.h * 0.5;
    if (o.mini) { fx.burst(o.x, cy, o.z, 50, CONFETTI, 9, 1.6, 0.16); sfx.bonk(volAt(o.x, o.y, o.z)); }
    else {
      for (let i = 0; i < 5; i++) fx.burst(o.x, o.y + o.h * (0.15 + i * 0.2), o.z, 60, CONFETTI, 24, 3, 0.45);
      fx.boom(o.x, cy, o.z, 13, 0xffd23f);
      sfx.boom(1); sfx.win(); S.shake = 1;
      UI.announce('MONSTER BONKED!', `${nameOf(m.by)} landed the final hit on ${name}!`, 3300);
    }
    removeMob(o);
  },
  // ---- rogue-like ----
  rg(m) { // my build changed (bought something, found a bonus, earned gold)
    S.rogue = true; S.rg = m; S.st = bodyStats(m.b); UI.setMaxHp(S.st.maxHp);
    const god = m.b.god || 0;
    if (god !== (S.godShown || 0)) { // the last two rounds: you are a god now
      S.godShown = god;
      if (god) setTimeout(() => { UI.announce(`${GOD.icon[god]} YOU ARE ${god > 1 ? 'ALMIGHTY' : 'A DEMIGOD'}!`, god > 1 ? 'Even faster, even stronger: you smash through buildings almost at a run and your rams hit three times as hard' : 'Faster, stronger, an extra air jump, and you smash through walls at lower speed', 4500); sfx.win(); }, 9000);
    }
    if (me.inv !== m.inv) { me.inv = m.inv; UI.hudWeapons(me.inv, me.cur); }
    UI.hudHealth(me.hp); RUI.hudBuild(S); machinePrices();
    if (S.phase === 'shop') RUI.renderShop(S);
  },
  shop(m) { // 30 seconds of shopping before the next round
    S.phase = 'shop'; S.inRound = false; S.rogue = true; S.shopEnd = performance.now() + m.ms; S.shopNext = m;
    me.alive = false; me.grapple = null; myRope.visible = false; mouse.l = mouse.r = false;
    exitLock(); clearMobs(); RUI.resetShop();
    for (const id of ['lobby', 'roundEnd', 'final', 'pause', 'dead', 'scores']) UI.show(id, false);
    S.scoresShown = false;
    UI.show('shop'); if (S.rg) RUI.renderShop(S);
    sfx.saved();
  },
  abil(m) { // somebody used an ability
    const o = m.id === S.id ? me : S.players.get(m.id);
    if (!o) return;
    const A = ABILITIES[m.k], v = m.id === S.id ? 1 : volAt(o.x, o.y, o.z);
    sfx.abil(v);
    fx.burst(o.x, o.y + 1, o.z, m.k === 'wave' ? 40 : 18, m.k === 'snack' ? [0xff8fab, 0xffffff] : m.k === 'bubble' || m.k === 'second' ? [0x9bf6ff, 0xffffff] : m.k === 'frenzy' ? [0xff5a3c, 0xffd23f] : CONFETTI, 7, 0.8, 0.14);
    if (m.k === 'phoenix') { fx.burst(o.x, o.y + 1, o.z, 80, [0xff5a3c, 0xffd23f, 0xffffff], 12, 1.4, 0.15); if (m.id === S.id) UI.announce('🐦‍🔥 PHOENIX!', 'You rise again', 2200); else UI.addFeed(`${esc(nameOf(m.id))} rose again as a 🐦‍🔥 Phoenix!`); return; }
    if (m.id === S.id && m.k === 'second') UI.announce('', '🪽 Second Wind! Run!', 1800);
    else if (m.id !== S.id && A && volAt(o.x, o.y, o.z) > 0.25) UI.addFeed(`${esc(nameOf(m.id))} used ${A.icon} ${esc(A.name)}`);
  },
  // ---- powers: the server tells us what to draw ----
  show(m) { S.show.clear(); for (const a of m.l) { S.show.set(a[0], { orbs: a[1], aura: a[2], souls: a[3], cls: a[4], mul: a[5] || 100, god: a[6] || 0 }); const p = S.roster.get(a[0]);
      if (p) p.clsIcons = String(a[4] || '').split(',').filter(Boolean).map(c => { const k = c.replace('+', ''); return CLASSES[k] ? CLASSES[k].icon + (c.endsWith('+') ? '⬆️' : '') : ''; }).join(''); }
    const mine = S.show.get(S.id); $('rgSoul').textContent = (mine && mine.souls ? `🫙 ${mine.souls} ` : '') + (mine && mine.mul > 100 ? `💥 +${mine.mul - 100}%` : ''); }, // 💥 = how much harder my guns hit right now
  zap(m) { // chain lightning: a jagged bolt through each point
    for (let i = 1; i < m.p.length; i++) {
      const a = m.p[0], b = m.p[i]; let px = a[0], py = a[1], pz = a[2];
      for (let k = 1; k <= 4; k++) {
        const f = k / 4, j = k < 4 ? 0.7 : 0, x = a[0] + (b[0] - a[0]) * f + (Math.random() - 0.5) * j, y = a[1] + (b[1] - a[1]) * f + (Math.random() - 0.5) * j, z = a[2] + (b[2] - a[2]) * f + (Math.random() - 0.5) * j;
        fx.tracer(px, py, pz, x, y, z, 0x9bf6ff); px = x; py = y; pz = z;
      }
      fx.burst(b[0], b[1], b[2], 8, [0x9bf6ff, 0xffffff, 0xfff3a8], 5, 0.35, 0.1);
    }
    sfx.zap(volAt(m.p[0][0], m.p[0][1], m.p[0][2]));
  },
  pboom(m) { // a power went bang. c: 1 fireworks, 2 lucky seven, 3 show-off nova, 4 meteor landing, 5 golden gun, 6 rubble rain
    if (m.c === 6) { fx.burst(m.x, m.y, m.z, 26, [0x8a8070, 0xb0a090, 0x5b5566, 0xd8d0c0], 11, 0.9, 0.22, 16); sfx.crumble(Math.max(0.05, volAt(m.x, m.y, m.z) * 0.8)); return; }
    if (m.c === 5) { fx.boom(m.x, m.y, m.z, m.r, 0xffd23f); for (let i = 0; i < 3; i++) fx.burst(m.x, m.y + i * 0.5, m.z, 40, [0xffd23f, 0xfff3a8, 0xffffff], 11, 1.2, 0.15, 5); sfx.crit(volAt(m.x, m.y, m.z)); sfx.bonk(volAt(m.x, m.y, m.z)); return; } // Golden Gun: a fountain of gold
    const cols = m.c === 1 ? CONFETTI : m.c === 2 ? [0xffd23f, 0xffffff, 0xff5fa2] : m.c === 3 ? [0xc65bff, 0x9bf6ff, 0xffffff] : [0xff8a1f, 0xffd23f, 0x8d6e63];
    const v = volAt(m.x, m.y, m.z);
    fx.boom(m.x, m.y, m.z, m.r * 0.8, cols[0]);
    fx.burst(m.x, m.y, m.z, m.c === 1 ? 70 : 30, cols, m.c === 1 ? 16 : 9, m.c === 1 ? 1.4 : 0.8, m.c === 1 ? 0.1 : 0.13, m.c === 1 ? 9 : 14);
    if (m.c === 1) { sfx.firework(v); for (let i = 0; i < 3; i++) fx.burst(m.x + (Math.random() - 0.5) * 3, m.y + 1.5 + Math.random() * 2.5, m.z + (Math.random() - 0.5) * 3, 22, CONFETTI, 9, 1.1, 0.08, 6); }
    else sfx.boom(Math.max(0.05, v * (m.c === 2 ? 0.45 : 0.8)));
    if (me.alive && m.c === 4) { const d = Math.hypot(me.x - m.x, me.y - m.y, me.z - m.z); if (d < m.r * 2) S.shake = Math.min(1, S.shake + 0.6); }
  },
  status(m) { // someone is on fire or chilled for a while
    const st = S.status.get(m.id) || { burn: 0, chill: 0, mark: 0, wet: 0, frozen: 0 }; st[m.k] = performance.now() + m.ms; S.status.set(m.id, st);
    if (m.id !== S.id || !m.ms) return;
    if (m.k === 'mark') UI.announce('', '🎯 You are marked: you take more damage!', 1200);
    else if (m.k === 'chill') { S.chillUntil = st.chill; UI.announce('', '❄️ Brain freeze! You are slowed', 1200); }
    else if (m.k === 'wet') { if (!(S.wetUntil > performance.now())) UI.announce('', '💧 You are wet: you cannot burn, but lightning hurts more', 1300); S.wetUntil = st.wet; }
    else if (m.k === 'frozen') { S.frozenUntil = st.frozen; UI.announce('', '🧊 FROZEN SOLID!', 1000); sfx.nope(); }
    else UI.announce('', '🔥 You are on fire!', 1200);
  },
  vortex(m) { // a Black Hole grenade: drags enemies in, then goes off
    S.holes.push({ x: m.x, y: m.y, z: m.z, until: performance.now() + m.ms, by: m.by });
    sfx.portal(Math.max(0.1, volAt(m.x, m.y, m.z)));
  },
  portal(m) { // a gremlin is about to step out here
    if (S.portals.length < 80) S.portals.push({ x: m.x, y: m.y, z: m.z, at: performance.now(), until: performance.now() + m.ms, big: m.big });
    const v = volAt(m.x, m.y, m.z); if (v > 0.08) sfx.portal(v * (m.big ? 1 : 0.5));
  },
  hboom(m) { // a boomer gremlin went off
    fx.boom(m.x, m.y, m.z, m.r * 0.85, 0xff5a3c);
    sfx.boom(Math.max(0.08, volAt(m.x, m.y, m.z)));
    if (me.alive) {
      const dx = me.x - m.x, dy = me.y + 0.9 - m.y, dz = me.z - m.z, d = Math.hypot(dx, dy, dz), R = m.r * 1.2;
      if (d < R) { const k = 1 - d / R, inv = 1 / (d || 1); me.vx += dx * inv * k * 12; me.vy += dy * inv * k * 12 + k * 4; me.vz += dz * inv * k * 12; me.onGround = false; S.shake = Math.min(1, S.shake + k); }
    }
  },
  spit(m) {
    if (S.mode !== 'horde' || S.spits.size > 80) return;
    const mesh = new THREE.Mesh(SPIT_GEO, SPIT_MAT); mesh.position.set(m.o[0], m.o[1], m.o[2]); scene.add(mesh);
    S.spits.set(m.id, { id: m.id, x: m.o[0], y: m.o[1], z: m.o[2], vx: m.v[0], vy: m.v[1], vz: m.v[2], t: 0, mesh });
    sfx.spit(volAt(m.o[0], m.o[1], m.o[2]));
  },
  splat(m) {
    const s = S.spits.get(m.id); if (s) removeSpit(s);
    fx.burst(m.x, m.y, m.z, 8, [0x5cf2c0, 0x38d9a9, 0xffffff], 4, 0.5, 0.1);
  },
  wave(m) { S.hw = [m.n, m.total, m.total]; UI.announce(`Wave ${m.n}`, `${m.total} gremlins incoming!` + (m.minis ? ` ⚠️ ${m.minis} mini boss${m.minis > 1 ? 'es' : ''}!` : ''), 2400); sfx.beep(); },
  mboss(m) { UI.announce('⚠️ MINI BOSS!', m.name.replace(/^MINI BOSS /, ''), 3000); sfx.roar(); UI.addFeed(`⚠️ A <b>${esc(m.name)}</b> has arrived!`); },
  skipv(m) { S.skipN = m.n; S.skipNeed = m.need; },
  carve(m) { // part of the map got blown apart: new bits (adds), bits that fall (fall) and bits that are gone (rm)
    if (!S.world || !S.map) return;
    const B = S.map.boxes;
    let at = m.from;
    for (const a of m.add || []) {
      if (at === B.length) { B.push({ x0: a[0], y0: a[1], z0: a[2], x1: a[3], y1: a[4], z1: a[5], c: a[6], f: a[7] }); S.world.addBox(at); S.wm.add(at); }
      at++;
    }
    for (const f of m.fall || []) {
      S.wm.fall(f.i, f.d, f.ms);
      if (f.d > 1.5) { // a big thud when it lands
        const b = B[f.i[0]];
        if (b) setTimeout(() => { const v = volAt(b.x0, b.y0 - f.d, b.z0); sfx.stomp(Math.min(1, v * 1.2)); if (v > 0.25 && me.alive) S.shake = Math.min(1, S.shake + v * 0.6); }, f.ms);
      }
    }
    for (const i of m.rm || []) { const b = B[i]; if (!b) continue; S.world.removeBox(i); S.wm.hide(i); }
    let loud = 0, lx = 0, ly = 0, lz = 0;
    for (const [x, y, z, r, c] of m.fx || []) {
      fx.burst(x, y, z, Math.min(40, 8 + r * 8), [c, c, 0xd8d0c0, 0x8a8070], 5 + r * 2, 0.9 + r * 0.2, 0.25 + r * 0.06);
      const v = volAt(x, y, z) * Math.min(1, 0.4 + r * 0.25); if (v > loud) { loud = v; lx = x; ly = y; lz = z; }
    }
    if (loud > 0.05) sfx.crumble(loud);
  },
  gact(m) { // a giant or a big gremlin is winding up an attack: warn everyone
    const o = S.mobs.get(m.id), v = volAt(m.x, o ? o.y : 0, m.z);
    if (m.k === 'stomp') { // a ring of warning sparks where the stomp will land
      sfx.charge(v);
      const y = S.world ? S.world.floorAt(m.x, (o ? o.y : 0) + 2, m.z) + 0.2 : 0;
      for (let i = 0; i < 28; i++) { const a = i / 28 * Math.PI * 2; fx.spark(m.x + Math.cos(a) * 8, y, m.z + Math.sin(a) * 8, 0, 4, 0, 0.9, 0.18, 0, 0xff3b3b); }
      if (me.alive && Math.hypot(me.x - m.x, me.z - m.z) < 10) UI.announce('', '⚠️ STOMP incoming! Get out of the red ring!', 1100);
    } else if (m.k === 'throw') { sfx.crumble(v); if (o) UI.addFeed(`🪨 <b>${esc(o.name)}</b> rips up a chunk of the city…`); }
    else if (m.k === 'charge') { sfx.roar(); if (o) UI.addFeed(`💢 <b>${esc(o.name)}</b> is CHARGING!`); if (me.alive) UI.announce('', '💢 A giant is charging! Get out of its way!', 1400); }
    else if (m.k === 'bcharge') { sfx.stomp(v * 0.6); fx.burst(m.x, (o ? o.y : 0) + 0.3, m.z, 14, [0x8a8070, 0xb0a090], 4, 0.6, 0.2); }
  },
  elem(m) { elemView.apply(m); }, // fire, water and ice on the map changed
  cdr(m) { for (let s = 0; s < 2; s++) me.abilAt[s] -= m.ms; }, // Recharge: a bonk brought my abilities back sooner
  knock(m) { // something threw me (a ram, a Bonk Wave, a brute's charge, a giant): fast enough, I smash through what is in the way
    me.vx += m.v[0]; me.vz += m.v[2]; me.vy = Math.max(me.vy, m.v[1]); me.onGround = false; me.grapple = null;
    S.knockUntil = performance.now() + 1600; S.shake = Math.min(1, S.shake + 0.5); sfx.hurt();
  },
  smashfx(m) { if (m.id === S.id) return; fx.burst(m.x, m.y, m.z, 30, [0xd8d0c0, 0x8a8070, 0xffffff], 9, 0.9, 0.24); sfx.crumble(Math.max(0.1, volAt(m.x, m.y, m.z))); }, // somebody smashed through something
  ram(m) { fx.burst(m.x, m.y, m.z, 36, [0xffffff, 0xffd23f, 0xff8a1f], 12, 0.6, 0.18); sfx.bonk(Math.max(0.15, volAt(m.x, m.y, m.z))); if (m.id === S.id) { S.shake = Math.min(1, S.shake + 0.4); UI.announce('', `🐏 RAMMED at ${Math.round(m.s)} m/s!`, 800); } },
  hz(m) { elemView.burstHazard(m.i); }, // a fuel barrel, hydrant or cryo tank burst
  bolt(m) { elemView.boltWarn(m.x, m.y, m.z, m.ms); if (me.alive && Math.hypot(me.x - m.x, me.z - m.z) < 4) UI.announce('', '⚡ Lightning! Move!', 900); }, // Rainstorm: lightning strikes here in a moment
  bust(m) { // an explosion smashed some bits of the map
    if (!S.world || !S.map) return;
    let n = 0, x = 0, y = 0, z = 0;
    for (const i of m.i) {
      const b = S.map.boxes[i];
      if (!b || !S.world.removeBox(i)) continue;
      S.wm.hide(i);
      const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, cz = (b.z0 + b.z1) / 2;
      if (n < 8) fx.burst(cx, cy, cz, 12, [b.c, b.c, 0xdddddd, 0x888888], 9, 1.3, 0.3);
      n++; x = cx; y = cy; z = cz;
    }
    if (n) sfx.crumble(Math.max(0.1, volAt(x, y, z)));
  },
  kill(m) {
    const icon = WEAPONS[m.w] ? WEAPONS[m.w].icon : m.w === -13 ? '🧱' : m.w === -14 ? '💥' : m.w === -15 ? '🐏' : m.w === -2 ? '🦷' : m.w === -3 ? '💦' : m.w === -4 ? '🧨' : m.w === -6 ? '✨' : m.w === -7 ? '👹' : m.w === -9 ? '🪨' : m.w === -10 ? '🧱' : '⚡'; // ⚡ laser eyes, 🦷 bite, 💦 spit, 🧨 boomer, ✨ a power, 👹 an elite gremlin's fire or shock
    UI.addFeed(m.w === -8 ? `${esc(nameOf(m.v))} got squashed by falling rubble 🧱` : m.k === m.v ? `${esc(nameOf(m.v))} bonked themselves 🤦` : `<b>${esc(nameOf(m.k))}</b> ${icon} ${esc(nameOf(m.v))}`);
    if (m.v === S.id) die(m.k, m.w);
    else {
      const r = S.players.get(m.v);
      if (r) {
        if (r.alive) {
          fx.burst(r.x, r.y + 1, r.z, 60, CONFETTI, 9, 1.6, 0.16); sfx.bonk(volAt(r.x, r.y, r.z));
          startRag(r, r.x, r.y, r.z, m.k === m.v ? null : posOf(m.k), m.w); r.tag.visible = false;
        }
        r.alive = false;
      }
      if (m.k === S.id) UI.announce('', `You bonked ${nameOf(m.v)}!`, 1500);
    }
  },
  spawn(m) {
    if (m.id === S.id) { placeMe(m); return; }
    const r = getRemote(m.id);
    if (!r) return;
    r.x = r.tx = m.x; r.y = r.ty = m.y; r.z = r.tz = m.z; r.yaw = r.tyaw = m.yaw; r.alive = true; r.fresh = false; r.flags = 33;
    r.sq = -0.45; r.sqV = 0; r.fall = 0; // pop up like a jack-in-the-box
    fx.burst(m.x, m.y + 1, m.z, 14, [0xffffff, 0xfff3a8], 4, 0.6, 0.12, 2);
  },
  proj(m) {
    if (!S.world) return;
    let mesh;
    if (m.w === 2) {
      mesh = new THREE.Group();
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.5, 10), new THREE.MeshLambertMaterial({ color: 0xf8f9fa })); body.rotation.x = Math.PI / 2;
      const nose = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.22, 10), new THREE.MeshLambertMaterial({ color: 0xff4d4d })); nose.rotation.x = Math.PI / 2; nose.position.z = 0.36;
      mesh.add(body, nose);
    } else if (m.k === 'water') { // a Water Balloon
      mesh = new THREE.Mesh(new THREE.SphereGeometry(0.32, 14, 10), new THREE.MeshLambertMaterial({ color: 0x2bd9ff, transparent: true, opacity: 0.8 }));
    } else if (m.k === 'boulder') { // a chunk of building a giant threw
      mesh = new THREE.Mesh(new THREE.BoxGeometry(1.3, 1.1, 1.2), new THREE.MeshLambertMaterial({ color: 0x8a8070 })); mesh.rotation.set(Math.random() * 3, Math.random() * 3, 0);
    } else if (m.k === 'bomblet') mesh = new THREE.Mesh(new THREE.SphereGeometry(0.3, 12, 10), new THREE.MeshBasicMaterial({ color: 0xff8a1f })); // a Cluster Rocket bomblet: big, bright and trailing sparks
    else mesh = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 10), new THREE.MeshLambertMaterial({ color: 0xc65bff }));
    scene.add(mesh);
    S.projs.set(m.id, { id: m.id, w: m.w, by: m.by, x: m.o[0], y: m.o[1], z: m.o[2], vx: m.v[0], vy: m.v[1], vz: m.v[2], grav: WEAPONS[m.w].grav || 0, rest: false, done: false, t: 0, mesh, bomblet: m.k === 'bomblet' });
    if (m.k === 'bomblet') sfx.grenade(volAt(m.o[0], m.o[1], m.o[2]) * 0.6); else if (m.by !== S.id) sfx[WEAPONS[m.w].key](volAt(m.o[0], m.o[1], m.o[2]));
  },
  boom(m) {
    const p = S.projs.get(m.id);
    if (p) { scene.remove(p.mesh); S.projs.delete(m.id); }
    if (m.wet) { fx.burst(m.x, m.y + 0.3, m.z, 60, [0x2bd9ff, 0x9bf6ff, 0xffffff], 10, 1, 0.2); sfx.spit(volAt(m.x, m.y, m.z)); return; } // a Water Balloon bursts
    const W = WEAPONS[m.w];
    const blastR = m.r || W.radius; // rogue-like guns and abilities can have bigger blasts
    if (m.lucky) { fx.burst(m.x, m.y, m.z, 40, [0xffd23f, 0xffffff, 0x5be04a], 12, 1, 0.15); if (m.by === S.id) { sfx.crit(); UI.announce('', '🍀 Lucky shot! Double damage', 900); } } // a lucky rocket or grenade
    fx.boom(m.x, m.y, m.z, blastR * 0.85, W.color);
    sfx.boom(Math.max(0.08, volAt(m.x, m.y, m.z)));
    if (me.alive && S.phase === 'playing') {
      const dx = me.x - m.x, dy = me.y + 0.9 - m.y, dz = me.z - m.z, d = Math.hypot(dx, dy, dz), R = blastR * 1.2;
      if (d < R) {
        const k = 1 - d / R, inv = 1 / (d || 1);
        me.vx += dx * inv * k * 16; me.vy += dy * inv * k * 16 + k * 5; me.vz += dz * inv * k * 16; me.onGround = false;
        S.shake = Math.min(1, S.shake + k);
      }
    }
  },
  shot(m) {
    const W = WEAPONS[m.w];
    if (!W || !Array.isArray(m.e)) return;
    for (const e of m.e) fx.tracer(m.o[0], m.o[1] - 0.25, m.o[2], e[0], e[1], e[2], W.color);
    sfx[W.key](volAt(m.o[0], m.o[1], m.o[2]));
  },
  pick(m) {
    const p = S.pickups[m.i];
    if (p) { p.setOn(false); if (m.id) fx.burst(p.p.x, p.p.y + 0.7, p.p.z, 10, [0xffffff, 0xffe066], 3, 0.5, 0.1, 3); }
    if (m.k === 'l' && m.id) { // somebody grabbed a B-O-N-K letter
      if (m.id !== S.id) { UI.addFeed(`<b>${esc(nameOf(m.id))}</b> grabbed the letter ${'BONK'[m.l]}${m.done ? ' and spelled B-O-N-K!' : ''}`); return; }
      sfx.boost();
      if (m.done) { sfx.win(); UI.announce('B-O-N-K!', m.now ? 'Your reward has been applied!' : ['🎓 You earned a bonus class choice. It is waiting in the next shop', '✖️2 You can DOUBLE one of your powers in the next shop!', '🌟 You earned a MYTHIC power! Choose it in the next shop'][m.done - 1], 4500); fx.burst(me.x, me.y + 1, me.z, 90, CONFETTI, 12, 1.6, 0.14); }
      else UI.announce('', m.had ? `You already had ${'BONK'[m.l]}: 🪙 +${RG.letterGold} gold instead` : `You got the letter ${'BONK'[m.l]}!`, 2000);
      return;
    }
    if (m.id !== S.id) return;
    if (m.k === 'g') {
      me.inv = m.inv; switchGun(m.w); UI.hudWeapons(me.inv, me.cur);
      sfx.pickup(); UI.announce('', `${WEAPONS[m.w].icon} ${WEAPONS[m.w].silly}! (${WEAPONS[m.w].name})`, 1700);
    } else if (m.k === 's') { // a permanent little bonus
      sfx.boost(); UI.announce('', `${STATS[m.s].icon} ${STATS[m.s].name}, for keeps!`, 1700);
    } else {
      me.boosts[m.b] = performance.now() + m.ms;
      sfx.boost(); UI.announce('', `${BOOSTS[m.b].icon} ${BOOSTS[m.b].name}!`, 1700);
    }
  },
  slot(m) { // what my game on a gamble machine did
    if (m.r === 'poor') { sfx.nope(); UI.announce('', `Not enough gold: this machine costs 🪙 ${m.cost}`, 1600); return; }
    sfx.slot();
    const M = SLOTS[m.s], I = m.c && ITEM[m.c][m.k], what = I ? `${I.icon} ${I.name}` : '', on = m.c === 'wmod' ? ` on your ${WEAPONS[m.w].silly}` : '';
    setTimeout(() => {
      if (m.r === 'win') { sfx.win(); UI.announce('🎰 WIN!', `+1 ${what}${on} (now x${m.n})`, 2600); UI.addFeed(`🎰 ${M.name}: you won +1 <b>${esc(what)}</b>${esc(on)}`); }
      else if (m.r === 'lose') { sfx.hurt(); UI.announce('💀 Ouch', `The machine took a stack of ${what}${on}${m.n ? ` (now x${m.n})` : ' (gone)'}`, 2600); UI.addFeed(`💀 ${M.name} took a stack of <b>${esc(what)}</b>`); }
      else if (m.r === 'safe') { sfx.nope(); UI.announce('', '💀 It tried to take something, but you had nothing it could take!', 2000); }
      else { sfx.nope(); UI.announce('', '🎰 Nothing happened. Try again?', 1600); }
    }, 900);
  },
  slotfx(m) { // somebody played a gamble machine: everyone sees it (reels, a light show, coins over the gambler, the HUD and the feed)
    const p = S.pickups[m.i]; if (!p || !p.spin) return;
    p.spin(m.r, performance.now() / 1000);
    const M = SLOTS[m.s] || SLOTS[0], who = m.id === S.id ? 'You' : nameOf(m.id), mine = m.id === S.id;
    if (!mine) sfx.slot(Math.max(0.25, volAt(p.p.x, p.p.y, p.p.z)));
    gambleHud(`🎰 ${who} ${mine ? 'are' : 'is'} spinning the ${M.icon} ${M.name}…`, 'spin', 900);
    const until = performance.now() + 900;
    const coins = () => { const o = posOf(m.id); if (o && o.alive !== false) for (let k = 0; k < 3; k++) fx.spark(o.x + (Math.random() - 0.5), (o.y || 0) + 2.2 + Math.random() * 0.4, o.z + (Math.random() - 0.5), (Math.random() - 0.5) * 2, 3, (Math.random() - 0.5) * 2, 0.7, 0.13, 8, 0xffd23f); if (performance.now() < until) setTimeout(coins, 90); };
    coins();
    setTimeout(() => { // the result, for everyone
      const I = m.c && ({ wmod: WMODS, aug: AUGMENTS, pow: POWERS })[m.c][m.k], what = I ? `${I.icon} ${I.name}` : '';
      const gun = m.c === 'wmod' && WEAPONS[m.w] ? ` on ${mine ? 'your' : 'their'} ${WEAPONS[m.w].silly}` : '';
      if (m.r === 'win') {
        gambleHud(`🎰 ${who} WON +1 ${what}${gun}!`, 'win', 3000);
        if (!mine) UI.addFeed(`🎰 <b>${esc(who)}</b> won +1 <b>${esc(what)}</b> at the ${M.name}`);
        for (let k = 0; k < 4; k++) setTimeout(() => fx.burst(p.p.x, p.p.y + 2.2, p.p.z, 40, [0xffd23f, 0xfff3a8, 0xffffff, 0x5be04a], 12, 1.3, 0.15, 10), k * 180); // a fountain of coins
        const o = posOf(m.id); if (o) fx.burst(o.x, (o.y || 0) + 1.2, o.z, 50, [0xffd23f, 0xfff3a8, 0x5be04a], 9, 1, 0.14);
      } else if (m.r === 'lose') {
        gambleHud(`💀 ${who} lost a stack of ${what}${gun}`, 'lose', 3000);
        if (!mine) UI.addFeed(`💀 The ${M.name} took a stack of <b>${esc(what)}</b> from <b>${esc(who)}</b>`);
        fx.burst(p.p.x, p.p.y + 2, p.p.z, 45, [0x2b1b4b, 0x555555, 0xff3b3b], 6, 1.4, 0.22, -2);
      } else gambleHud(`🎰 ${who} got nothing${m.r === 'safe' ? ' (nothing to lose!)' : ''}`, 'none', 2000);
    }, 900);
  },
  drop(m) { // somebody (maybe you) dropped a gun with R
    if (m.id !== S.id) return;
    me.inv = m.inv; me.cur = -1; switchGun(m.cur); UI.hudWeapons(me.inv, me.cur);
    sfx.tick(); UI.announce('', `Dropped the ${WEAPONS[m.w].name}`, 1200);
  },
  pon(m) {
    const p = S.pickups[m.i]; if (!p) return;
    if (m.x !== undefined) { p.p.x = m.x; p.p.y = m.y; p.p.z = m.z; p.g.position.set(m.x, m.y, m.z); } // a B-O-N-K letter turns up somewhere new each time
    p.setType(m.k); p.setOn(true);
    if (p.p.k === 'l') {
      if (m.mv) { UI.addFeed(`✨ The golden <b>${'BONK'[m.k]}</b> hopped to a new spot`); sfx.tick(); } // letters move every 30 seconds
      else { UI.announce('', `✨ The letter ${'BONK'[m.k]} has appeared! Look for the rainbow beam`, 2600); sfx.saved(); UI.addFeed(`✨ A golden <b>${'BONK'[m.k]}</b> has appeared somewhere high up`); }
    }
  },
  roundEnd(m) {
    if (!inGameView()) return;
    S.phase = 'vote'; S.inRound = false; S.canVote = m.canVote; S.voted = false; S.last = m.last;
    S.phaseEnd = performance.now() + m.ms; $('timer').textContent = '0:00'; $('timer').classList.remove('low'); $('count').textContent = '';
    me.alive = false; me.grapple = null; myRope.visible = false; mouse.l = mouse.r = false;
    exitLock();
    for (const id of ['pause', 'dead', 'scores']) UI.show(id, false);
    S.scoresShown = false;
    const names = m.winners.map(nameOf), b = m.boss;
    clearMobs(); UI.show('boss', false);
    if (b && b.rogue) {
      $('reTitle').textContent = names.length ? `🏆 ${names.join(' & ')} scored the most in round ${m.n}!` : `Round ${m.n} is over!`;
      $('reFx').textContent = (b.kind === 'pve' ? `👹 The horde got to wave ${b.wave}. ` : b.kind === 'final' ? (b.bossRes === 'won' ? `🏆 ${b.name} was bonked! ` : `💀 ${b.name} is still standing. `) : '')
        + (m.last ? 'That was the last round!' : `🪙 +${RG.roundGold} gold for everyone. The shop opens in a moment…`);
    } else if (b && b.horde) {
      $('reTitle').textContent = `👹 You got to wave ${b.wave}! Top gremlin bonker: ${names.join(' & ') || 'nobody'}`;
      $('reFx').textContent = '';
    } else if (b) {
      $('reTitle').textContent = b.res === 'won' ? `🏆 You beat ${b.name}! Top monster masher: ${names.join(' & ') || 'everyone'}`
        : b.res === 'skip' ? `⏭️ Monster round skipped - ${b.name} wanders off` : `💀 ${b.name} won this time…`;
      $('reFx').textContent = b.next === 'bonus' ? '🎁 Reward: next round has guns and boosts everywhere!'
        : b.next === 'minis' ? '👾 Uh oh: mini monsters will crash the next round!' : '';
    } else {
      $('reTitle').textContent = names.length ? `🏆 ${names.join(' & ')} won round ${m.n}!` : `Round ${m.n} is over - nobody bonked anybody!`;
      $('reFx').textContent = '';
    }
    $('reScores').innerHTML = UI.scoreTable(S, m.winners);
    UI.show('voteBox', m.canVote);
    $('voteBox').classList.remove('voted');
    $('voteTally').textContent = '';
    UI.show('roundEnd');
    if (m.winners.includes(S.id) || (b && b.res === 'won')) sfx.win(); else sfx.beep();
  },
  votes(m) { $('voteTally').textContent = `💾 ${m.yes}   ·   🗑️ ${m.no}`; },
  voteResult(m) {
    if (!inGameView()) return;
    $('voteBox').classList.add('voted'); S.voted = true;
    $('voteTally').textContent = m.saved ? `💾 Saved! "${m.name}" is now in your Map list.`
      : m.full ? '📚 The saved-map shelf is full! Delete an old map in the lobby to make room.'
      : `🗑️ ${m.yes} to ${m.no} - this map blows away in the wind.`;
    if (m.saved) sfx.saved();
    S.phaseEnd = 0;
  },
  final(m) {
    if (!inGameView()) return;
    S.phase = 'final'; S.inRound = false;
    UI.show('roundEnd', false);
    const names = m.champs.map(nameOf);
    $('fnTitle').textContent = names.length ? `👑 ${names.join(' & ')} ${names.length > 1 ? 'are' : 'is'} the Grand Goober!` : 'Game over!';
    $('fnScores').innerHTML = UI.scoreTable(S, m.champs, true);
    UI.show('final');
    sfx.win();
    for (let i = 0; i < 6; i++) setTimeout(() => fx.burst(camera.position.x + (Math.random() - 0.5) * 30, camera.position.y - 5, camera.position.z + (Math.random() - 0.5) * 30, 60, CONFETTI, 14, 2.5, 0.4), i * 350);
  },
  lobby() {
    S.phase = 'lobby'; S.inRound = false; S.mode = 'pvp'; S.rogue = false; S.ffa = false; S.rg = null; S.st = bodyStats(null); UI.setMaxHp(100);
    clearMobs();
    exitLock();
    for (const id of ['hud', 'roundEnd', 'final', 'pause', 'shop', 'rgHud']) UI.show(id, false);
    UI.show('lobby'); UI.renderLobby(S);
  },
};

// ---------------- input ----------------
function lock() { try { const p = canvas.requestPointerLock(); if (p && p.catch) p.catch(() => { }); } catch { /* not allowed right now */ } }
function exitLock() { if (document.pointerLockElement) document.exitPointerLock(); }

function vote(v) {
  if (S.phase !== 'vote' || !S.canVote || S.voted) return;
  S.voted = true; send({ t: 'vote', v });
  $('voteBox').classList.add('voted'); sfx.tick();
}
$('voteYes').onclick = () => vote(true);
$('voteNo').onclick = () => vote(false);

document.addEventListener('keydown', e => {
  if (e.code === 'Tab' && S.inRound) e.preventDefault();
  if (e.repeat) return;
  K[e.code] = true;
  if (S.inRound && e.code.startsWith('Digit')) { const w = Number(e.code.slice(5)) - 1; if (w >= 0 && w < GUN_COUNT) switchGun(w); }
  if (S.phase === 'vote') { if (e.code === 'KeyY') vote(true); else if (e.code === 'KeyN') vote(false); }
  if (S.inRound && e.code === 'KeyF' && me.alive && S.rogue) { const mc = nearMachine(); if (mc) send({ t: 'slot', i: S.pickups.indexOf(mc) }); }
  if (S.inRound && e.code === 'KeyR' && me.alive) { if (me.cur > 0) send({ t: 'drop', w: me.cur }); else UI.announce('', 'You cannot drop the Pew Pew', 1200); }
  if (S.inRound && S.rogue && (e.code === 'KeyQ' || e.code === 'KeyE')) useAbility(e.code === 'KeyQ' ? 0 : 1);
  if (S.inRound && S.mode === 'boss' && !S.rogue && e.code === 'KeyK' && !S.skipped) { S.skipped = true; send({ t: 'skip' }); sfx.tick(); }
});
document.addEventListener('keyup', e => { K[e.code] = false; });
window.addEventListener('blur', () => { for (const k in K) K[k] = false; mouse.l = mouse.r = false; });
canvas.addEventListener('mousedown', e => {
  initAudio();
  if (!S.locked) { if (S.inRound) lock(); return; }
  if (e.button === 0) mouse.l = true; else if (e.button === 2) mouse.r = true;
});
document.addEventListener('mouseup', e => { if (e.button === 0) mouse.l = false; else if (e.button === 2) mouse.r = false; });
document.addEventListener('contextmenu', e => e.preventDefault());
document.addEventListener('mousemove', e => {
  if (!S.locked || !me.alive) return;
  const mx = clamp(e.movementX || 0, -250, 250), my = clamp(e.movementY || 0, -250, 250);
  me.yaw -= mx * 0.0022 * opts.sens;
  me.pitch = clamp(me.pitch - my * 0.0022 * opts.sens, -1.55, 1.55);
});
document.addEventListener('wheel', e => { if (S.locked && S.inRound) cycleGun(e.deltaY > 0 ? 1 : -1); }, { passive: true });
document.addEventListener('pointerlockchange', () => {
  S.locked = document.pointerLockElement === canvas;
  if (S.locked && S.phase === 'shop') { exitLock(); return; } // the shop needs a free mouse
  if (!S.locked) { mouse.l = mouse.r = false; for (const k in K) K[k] = false; }
  UI.show('pause', !S.locked && S.inRound);
});
$('pause').addEventListener('mousedown', e => { if (e.target === $('pause')) lock(); });
$('resumeBtn').onclick = () => { initAudio(); lock(); };
$('oSens').value = opts.sens; $('oVol').value = opts.vol; $('oShadow').checked = !!opts.shadows;
$('oSens').oninput = e => { opts.sens = Number(e.target.value); store('gg_opts', opts); };
$('oVol').oninput = e => { opts.vol = Number(e.target.value); setVolume(opts.vol); store('gg_opts', opts); };
$('oShadow').onchange = e => { opts.shadows = e.target.checked; store('gg_opts', opts); applyGfx(); };
$('oGfx').value = opts.gfx;
$('oGfx').onchange = e => { // Auto, or a fixed level
  opts.gfx = e.target.value; store('gg_opts', opts);
  GFX.auto = opts.gfx === 'auto'; GFX.scale = 1; GFX.drops = [0, 0, 0]; GFX.holdUntil = 0;
  GFX.level = opts.gfx === 'low' ? 0 : opts.gfx === 'high' ? 2 : opts.gfx === 'medium' ? 1 : GFX.level;
  applyGfx();
};
$('oOutline').checked = !!opts.outlines;
$('oOutline').onchange = e => { opts.outlines = e.target.checked; store('gg_opts', opts); applyGfx(); };

// ---------------- my player ----------------
const aim = { x: 0, y: 0, z: -1 };
function aimDir() {
  const cp = Math.cos(me.pitch);
  aim.x = -Math.sin(me.yaw) * cp; aim.y = Math.sin(me.pitch); aim.z = -Math.cos(me.yaw) * cp;
  return aim;
}
const eyeY = () => me.y + EYE - me.duckK * DUCK_EYE; // your eyes drop when you crouch or slide
const muzzle = new THREE.Vector3();
function muzzlePos() { return camera.localToWorld(muzzle.set(0.24, -0.2, -0.85)); }

function updateMe(dt, now) {
  if (!me.alive) return;
  const f = (K.KeyW || K.ArrowUp ? 1 : 0) - (K.KeyS || K.ArrowDown ? 1 : 0), r = (K.KeyD || K.ArrowRight ? 1 : 0) - (K.KeyA || K.ArrowLeft ? 1 : 0);
  const sy = Math.sin(me.yaw), cy = Math.cos(me.yaw);
  let wx = -sy * f + cy * r, wz = -cy * f - sy * r;
  const l = Math.hypot(wx, wz);
  if (l > 1) { wx /= l; wz /= l; }

  // grapple: hold to ride the rope. Look at the hook to zip along it; look away (or hold crouch) to swing on it, with WASD
  // pumping the swing; anything in between mixes the two. Let go to fly off with the speed, jump to hop off
  const wantG = S.locked && (mouse.r || K.ShiftLeft || (!S.rogue && K.KeyE)); // in rogue-like mode E is an ability key
  const gStart = !!me.grapple; S.wishX = wx; S.wishZ = wz;
  if (wantG && !me.grapple && !me.gHeld && now >= me.grappleReady) {
    me.gHeld = true;
    const d = aimDir(), h = S.world.raycast(me.x, eyeY(), me.z, d.x, d.y, d.z, GRAPPLE_RANGE);
    if (h && h.t > 2.5) { me.grapple = { x: h.x, y: h.y, z: h.z }; me.grappleT = 0; sfx.grapple(); }
    else sfx.nope();
  }
  if (!wantG) { me.gHeld = false; if (me.grapple) { me.grapple = null; me.grappleReady = now + 350 * S.st.grapple; } }
  if (me.grapple && K.Space && !me.jumpHeld) { me.grapple = null; me.grappleReady = now + 350 * S.st.grapple; me.vy += 6; }

  const had = !!me.grapple, wasGround = me.onGround, py = me.y, pvy = me.vy, wasSlide = me.sliding, wallT0 = me.wallT, hop0 = me.airHop || 0;
  stepPlayer(S.world, me, {
    wx, wz, jump: !!K.Space, jumpPress: !!K.Space && !me.jumpHeld, crouch: S.locked && !!(K.KeyC || (!S.rogue && K.KeyQ)),
    airJumps: S.st.airJumps, airOk: !gStart,
    speed: (now < me.boosts[0] ? BOOST_MUL[0] : 1) * S.st.speed * (now < S.chillUntil ? 0.65 : 1) * (now < S.frozenUntil ? 0.3 : 1), // chilled = slowed by Brain Freeze; frozen = barely moving
    jumpMul: (now < me.boosts[1] ? BOOST_MUL[1] : 1) * S.st.jump * (now < S.frozenUntil ? 0.4 : 1),
    grav: now < me.boosts[2] ? BOOST_MUL[2] : 1,
    hang: true,
    look: me.grapple ? aimDir() : null, slack: !!me.grapple && S.locked && !!(K.KeyC || (!S.rogue && K.KeyQ)), // zip or swing (see above)
    ice: me.onGround && elemView.iceAt(me.x, me.y, me.z, S.world, S.map), // on ice: you slide
    zip: S.st.zip || 1,
    smash: mySmash(now), // fast enough: straight through walls, props, roofs and floors
  }, dt);
  // launched by somebody and slammed into the ground: a crater
  if (!wasGround && me.onGround && pvy < -18 && now < S.knockUntil) send({ t: 'smash', p: [r2(me.x), r2(me.y), r2(me.z)], v: [r2(me.vx), r2(pvy), r2(me.vz)], g: 1 });
  if (had && !me.grapple) me.grappleReady = now + 350 * S.st.grapple;
  if (wasGround && K.Space && me.vy > 4 && !had) sfx.jump();
  me.duckK += ((me.duck ? 1 : 0) - me.duckK) * Math.min(1, dt * 14);
  if (me.wallT > wallT0) { // just kicked off a wall
    sfx.wallJump(); S.dip = 0.35;
    fx.burst(me.x - me.wallN[0] * 0.4, me.y + 0.5, me.z - me.wallN[1] * 0.4, 10, [0xffffff, 0xdddddd, 0xffe066], 4, 0.5, 0.1);
  }
  if ((me.airHop || 0) > hop0) { sfx.jump(); fx.burst(me.x, me.y, me.z, 8, [0xffffff, 0x9bf6ff], 3, 0.4, 0.1); } // Air Hop
  if (me.sliding && !wasSlide) sfx.slide();
  if (me.sliding && me.onGround && Math.random() < dt * 40) // dust kicked up behind a slide
    fx.spark(me.x + (Math.random() - 0.5) * 0.5, me.y + 0.1, me.z + (Math.random() - 0.5) * 0.5, -me.vx * 0.1, 1.5 + Math.random(), -me.vz * 0.1, 0.4, 0.14, 1, Math.random() < 0.5 ? 0xffffff : 0xffe066);
  if (!wasGround && me.onGround && pvy < -7) { S.dip = Math.min(1, -pvy / 20); sfx.land(S.dip); } // thump down
  // smooth out the camera when walking up steps
  const rise = me.y - py;
  if (wasGround && me.onGround && rise > 0.07 && rise < 0.7) S.stepOff -= rise;
  me.jumpHeld = !!K.Space;
}

const basisR = new THREE.Vector3(), basisU = new THREE.Vector3(), dirV = new THREE.Vector3();
// the gun in my hand as I fire it right now (rogue-like modifiers, augments and Frenzy change its numbers)
const gunNow = now => S.rogue && S.rg ? gunFor(me.cur, S.rg.b, now < me.frenzyUntil) : WEAPONS[me.cur];

// What my smashing looks like right now (see smashStats): the browser goes straight through and tells the server, which breaks it.
// Launched by somebody, I smash at a lower speed (and it is their hit).
function mySmash(now) {
  const st = smashStats(S.rogue && S.rg ? S.rg.b : null), launched = now < S.knockUntil;
  S.smashMin = launched ? Math.min(st.min, 10) : st.min;
  return { min: S.smashMin, keep: st.keep,
    can: s => { const b = S.map.boxes[S.world.idx[s]]; return !!b && !(b.f & 8) && !(b.f & 16); }, // not protected, not the ground
    hit: (s, sp) => {
      if (now - (S.smashSent || 0) > 90) { S.smashSent = now; send({ t: 'smash', p: [r2(me.x), r2(me.y), r2(me.z)], v: [r2(me.vx), r2(me.vy), r2(me.vz)] }); }
      fx.burst(me.x + me.vx * 0.05, me.y + 1, me.z + me.vz * 0.05, 26, [0xd8d0c0, 0x8a8070, 0xffffff], 9, 0.8, 0.22); sfx.crumble(0.8); S.shake = Math.min(1, S.shake + 0.35);
    } };
}
// Rogue-like: use the ability on Q (slot 0) or E (slot 1). The server does the ones that touch other Goobers;
// the ones that only move me (dash, blink, leap) happen right here so they feel instant.
function useAbility(s) {
  const now = performance.now();
  if (!me.alive || !S.locked || !S.rg || now < S.warmEnd) return;
  const k = S.rg.b.abil[s];
  if (!k) return;
  if (now < me.abilAt[s]) { sfx.nope(); return; }
  const A = abilityFor(k, S.rg.b), d = aimDir(), P = A.power;
  me.abilAt[s] = now + A.cd * 1000; me.abilCd[s] = A.cd * 1000;
  let dx = S.wishX, dz = S.wishZ; // a dash goes the way you are moving (the server smashes a way through in that direction)
  if (Math.hypot(dx, dz) < 0.1) { dx = d.x; dz = d.z; }
  const l = Math.hypot(dx, dz) || 1;
  send({ t: 'abil', s, d: k === 'dash' ? [dx / l, 0, dz / l] : [d.x, d.y, d.z] });
  if (k === 'dash') {
    me.vx = dx / l * 24 * P; me.vz = dz / l * 24 * P; me.vy = Math.max(me.vy, 3.5); me.onGround = false;
  } else if (k === 'leap') { me.vy = 19 * Math.sqrt(P); me.onGround = false; me.grapple = null; }
  else if (k === 'blink') {
    const max = 12 * P, h = S.world.raycast(me.x, eyeY(), me.z, d.x, d.y, d.z, max);
    for (let dist = h ? Math.max(0, h.t - 0.8) : max; dist > 0.5; dist -= 0.5) { // step back until there is room to stand
      const nx = me.x + d.x * dist, nz = me.z + d.z * dist, ny = Math.max(S.world.groundH(nx, nz), me.y + d.y * dist);
      if (Math.abs(nx) > S.world.half - 0.5 || Math.abs(nz) > S.world.half - 0.5 || S.world.hit(nx, ny, nz) >= 0) continue;
      fx.burst(me.x, me.y + 1, me.z, 20, [0xc65bff, 0xffffff], 6, 0.6, 0.12);
      me.x = nx; me.y = ny; me.z = nz; me.vy = Math.max(me.vy, 0); me.grapple = null;
      break;
    }
  } else if (k === 'frenzy') me.frenzyUntil = now + 5000 * P;
}
function tryFire(now) {
  if (!me.alive) { me.burstLeft = 0; return; }
  const W = gunNow(now);
  if (me.burstLeft > 0) { // the rest of a burst fires by itself, even if you let go
    if (now < me.burstAt) return;
    me.burstLeft--; me.burstAt = now + W.gap * 1000;
  } else {
    if (!S.locked || !mouse.l || now < S.warmEnd || now < me.nextFire) return;
    me.nextFire = now + W.cd * 1000;
    if (W.burst) { me.burstLeft = W.burst - 1; me.burstAt = now + W.gap * 1000; }
  }
  S.kick = 1;
  const d = aimDir(), ox = me.x, oy = eyeY(), oz = me.z;
  sfx[W.key]();
  if (W.kind === 'proj') {
    send({ t: 'fire', w: me.cur, o: [r2(ox + d.x * 0.6), r2(oy + d.y * 0.6 - 0.12), r2(oz + d.z * 0.6)], d: [d.x, d.y, d.z] });
    return;
  }
  basisR.set(Math.cos(me.yaw), 0, -Math.sin(me.yaw));
  dirV.set(d.x, d.y, d.z);
  basisU.crossVectors(basisR, dirV);
  const mz = muzzlePos(), ends = [], hits = new Map();
  for (let i = 0; i < W.pellets; i++) {
    const a = Math.random() * Math.PI * 2, rr = Math.sqrt(Math.random()) * W.spread;
    const sx = Math.cos(a) * rr, sy = Math.sin(a) * rr;
    let dx = d.x + basisR.x * sx + basisU.x * sy, dy = d.y + basisR.y * sx + basisU.y * sy, dz = d.z + basisR.z * sx + basisU.z * sy;
    const dl = Math.hypot(dx, dy, dz); dx /= dl; dy /= dl; dz /= dl;
    const wall = S.world.raycast(ox, oy, oz, dx, dy, dz, W.range);
    let tb = wall ? wall.t : W.range, target = null;
    if (S.mode === 'pvp' || S.ffa) for (const r of S.players.values()) { // in monster and horde rounds shots pass through team-mates
      if (!r.alive) continue;
      const t = rayBox(ox, oy, oz, dx, dy, dz, r.x - 0.45, r.y, r.z - 0.45, r.x + 0.45, r.y + (r.flags & 64 ? DUCK_H + 0.05 : 1.85), r.z + 0.45);
      if (t >= 0 && t < tb) { tb = t; target = r; }
    }
    for (const o of S.mobs.values()) {
      const t = rayBox(ox, oy, oz, dx, dy, dz, o.x - o.r, o.y, o.z - o.r, o.x + o.r, o.y + o.h, o.z + o.r);
      if (t >= 0 && t < tb) { tb = t; target = o; }
    }
    const ex = ox + dx * tb, ey = oy + dy * tb, ez = oz + dz * tb;
    ends.push([r2(ex), r2(ey), r2(ez)]);
    fx.tracer(mz.x, mz.y, mz.z, ex, ey, ez, W.color);
    if (target) {
      const head = !target.isMob && ey > target.y + (target.flags & 64 ? 0.72 : 1.37);
      const lucky = W.crit && Math.random() < W.crit ? 2 : 1, hunt = target.isMob && S.rg ? Math.pow(1.4, augCount(S.rg.b, 'hunter')) : 1;
      hits.set(target.id, (hits.get(target.id) || 0) + W.dmg * (head ? S.st.head : 1) * lucky * hunt);
      if (lucky > 1) { fx.burst(ex, ey, ez, 14, [0xffd23f, 0xffffff, 0x5be04a], 6, 0.5, 0.12); S.critAt = now; } // a Lucky Shot: gold-and-green burst and a ping
      fx.burst(ex, ey, ez, 4, CONFETTI, 3, 0.4, 0.08);
    } else if (wall) fx.burst(ex, ey, ez, 3, [0xffffff, 0xdddddd], 2.5, 0.3, 0.07);
  }
  if (S.critAt === now) { sfx.crit(); UI.announce('', '🍀 Lucky shot! Double damage', 700); }
  send({ t: 'shot', w: me.cur, o: [r2(ox), r2(oy), r2(oz)], e: ends, h: [...hits].map(([id, dm]) => [id, Math.round(dm)]) });
}

function netSend(now) {
  if (!me.alive || now - S.lastSend < 50) return;
  S.lastSend = now;
  const g = me.grapple;
  send({ t: 'st', d: [r2(me.x), r2(me.y), r2(me.z), r2(me.yaw), r2(me.pitch), me.cur, (g ? 1 : 0) | (me.duck ? 2 : 0) | (me.sliding ? 4 : 0), g ? r2(g.x) : 0, g ? r2(g.y) : 0, g ? r2(g.z) : 0] });
}

// ---------------- everyone else ----------------
const FAR_DETAIL = 32; // metres: beyond this, other Goobers lose their outline and shadow
function updateRemotes(dt, t) {
  for (const r of S.players.values()) {
    if (S.phase !== 'playing') { r.g.visible = false; r.rope.visible = false; continue; }
    if (!r.alive) { r.rope.visible = false; if (r.rag) stepRag(r, dt, t); else r.g.visible = false; continue; }
    if (r.rag) endRag(r);
    const k = Math.min(1, dt * 14), ox = r.x, oz = r.z, oy = r.y;
    r.x += (r.tx - r.x) * k; r.y += (r.ty - r.y) * k; r.z += (r.tz - r.z) * k;
    // squash and stretch: a springy value that stretches while flying or falling and squashes on landing
    const vy = (r.y - oy) / Math.max(dt, 1e-4);
    if (vy < -3) r.fall = Math.max(r.fall, -vy);
    else if (vy > -1.5 && r.fall > 0) { if (r.fall > 6) r.sqV -= Math.min(5, r.fall * 0.3); r.fall = 0; }
    const want = Math.abs(vy) > 2 ? Math.min(0.22, Math.abs(vy) * 0.012) : 0;
    r.sqV += ((want - r.sq) * 160 - r.sqV * 13) * dt;
    r.sq = clamp(r.sq + r.sqV * dt, -0.45, 0.35);
    r.dk = (r.dk || 0) + ((r.flags & 64 ? 1 : 0) - (r.dk || 0)) * Math.min(1, dt * 14); // 0 = standing, 1 = crouched
    const sy = (1 + r.sq) * (1 - r.dk * 0.38), sxz = 1 / Math.sqrt(1 + r.sq);
    r.g.scale.set(sxz, sy, sxz);
    r.yaw += angDiff(r.yaw, r.tyaw) * k; r.pitch += (r.tpitch - r.pitch) * k;
    const sp = Math.hypot(r.x - ox, r.z - oz) / Math.max(dt, 1e-4);
    r.phase += sp * dt * 2.4;
    r.g.position.set(r.x, r.y, r.z); r.g.rotation.y = r.yaw;
    animateCharacter(r.ud, sp, r.phase, t, r.pitch);
    // far-away Goobers are drawn without outline and shadow: a big saving when there is a crowd
    const far = (r.x - camera.position.x) ** 2 + (r.z - camera.position.z) ** 2 > FAR_DETAIL * FAR_DETAIL;
    if (far !== r.far) { r.far = far; setDetail(r.g, !far); }
    r.g.visible = !(r.flags & 32) || (Math.floor(t * 10) % 2 === 0);
    if (r.grap) {
      const sy = Math.sin(r.yaw), cy = Math.cos(r.yaw);
      setRope(r.rope, r.x + cy * 0.36 - sy * 0.45, r.y + 1.25, r.z - sy * 0.36 - cy * 0.45, r.grap[0], r.grap[1], r.grap[2]);
    } else r.rope.visible = false;
  }
}

const lookV = new THREE.Vector3();
function updateProjs(dt) {
  for (const p of S.projs.values()) {
    p.t += dt;
    if (p.t > 8) { scene.remove(p.mesh); S.projs.delete(p.id); continue; }
    if (p.done) continue;
    const hit = stepProjectile(S.world, p, dt);
    p.mesh.position.set(p.x, p.y, p.z);
    if (p.w === 2) {
      p.mesh.lookAt(lookV.set(p.x + p.vx, p.y + p.vy, p.z + p.vz));
      fx.spark(p.x, p.y, p.z, (Math.random() - 0.5) * 1.5, (Math.random() - 0.5) * 1.5, (Math.random() - 0.5) * 1.5, 0.45, 0.22, -1, Math.random() < 0.5 ? 0xffb347 : 0xdddddd);
      if (hit) { p.done = true; p.mesh.visible = false; }
    } else {
      p.mesh.rotation.x += dt * 9; p.mesh.rotation.z += dt * 6;
      if (p.bomblet) { p.mesh.scale.setScalar(1 + Math.sin(p.t * 30) * 0.25); if (Math.random() < dt * 50) fx.spark(p.x, p.y, p.z, (Math.random() - 0.5) * 2, 1 + Math.random() * 2, (Math.random() - 0.5) * 2, 0.5, 0.16, 4, Math.random() < 0.5 ? 0xffd23f : 0xff5a3c); }
    }
  }
}

// ---------------- camera + HUD ----------------
function updateCamera(dt, now, t) {
  let cx = 0, cz = 0;
  if (S.phase === 'playing' && me.alive) {
    S.stepOff *= Math.exp(-dt * 14);
    S.shake = Math.max(0, S.shake - dt * 2.5);
    S.dip *= Math.exp(-dt * 8);
    const sh = S.shake * 0.12;
    camera.position.set(me.x + (Math.random() - 0.5) * sh, eyeY() + S.stepOff - S.dip * 0.24 + (Math.random() - 0.5) * sh, me.z + (Math.random() - 0.5) * sh);
    S.roll = (S.roll || 0) + ((me.sliding && me.onGround ? 0.07 : 0) - (S.roll || 0)) * Math.min(1, dt * 10); // tip the view during a slide
    camera.rotation.set(me.pitch, me.yaw, S.roll);
    const sp = Math.hypot(me.vx, me.vz);
    const tf = 80 + (now < me.boosts[0] ? 6 : 0) + (me.grapple ? 6 : 0) + clamp((sp - 10) * 0.5, 0, 8);
    S.fov += (tf - S.fov) * Math.min(1, dt * 6);
    if (Math.abs(camera.fov - S.fov) > 0.05) { camera.fov = S.fov; camera.updateProjectionMatrix(); }
    cx = me.x; cz = me.z;
    // gun in hand
    S.kick = Math.max(0, S.kick - dt * 7);
    const bob = me.onGround ? Math.sin(t * 11) * Math.min(1, sp / 8) * 0.012 : 0;
    vm.position.set(0.23, -0.2 + bob - S.kick * 0.015 - S.dip * 0.07, -0.7 + S.kick * 0.08);
    vm.rotation.set(S.kick * 0.22, 0, 0);
    if (me.grapple) { const m = muzzlePos(); setRope(myRope, m.x, m.y, m.z, me.grapple.x, me.grapple.y, me.grapple.z); } else myRope.visible = false;
  } else if (S.phase === 'playing' && S.deathAt) {
    const d = S.deathAt;
    camera.position.set(d.x + Math.sin(t * 0.8) * 5.5, d.y + 4, d.z + Math.cos(t * 0.8) * 5.5);
    camera.lookAt(d.x, d.y + 1, d.z);
    cx = d.x; cz = d.z;
  } else {
    const R = S.map.half * 1.15;
    camera.position.set(Math.sin(t * 0.15) * R, 34, Math.cos(t * 0.15) * R);
    camera.lookAt(0, 3, 0);
  }
  sun.target.position.set(cx, 0, cz);
  sun.position.set(cx + 70, 120, cz + 45);
}

function fmtTime(ms) { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }

function updateHud(now) {
  if (S.phase === 'playing') {
    const left = S.roundEnd - now, sec = Math.ceil(left / 1000);
    if (sec !== S.lastSec) {
      S.lastSec = sec; $('timer').textContent = fmtTime(left); $('timer').classList.toggle('low', sec <= 10);
      if (sec <= 10 && sec > 0) sfx.tick();
    }
    const warm = S.warmEnd - now, c = warm > 0 ? Math.ceil(warm / 1000) : (warm > -800 ? 0 : -1);
    if (c !== S.lastCount) {
      S.lastCount = c;
      $('count').textContent = c > 0 ? (c > 3 ? '' : c) : c === 0 ? 'GO!' : '';
      if (c > 0 && c <= 3) sfx.beep(); else if (c === 0) sfx.go();
    }
    UI.hudBoosts(now, me.boosts);
    if (S.mode === 'boss') {
      let hp = 0, max = 0, n = 0; // every giant in the round shares the bar
      for (const o of S.mobs.values()) if (!o.mini && !o.horde) { hp += o.hp; max += o.maxHp; n++; }
      S.giantMax = Math.max(S.giantMax || 0, max);
      const pct = n ? Math.max(0, Math.round(hp / S.giantMax * 100)) : (S.mobNames.size ? 0 : 100);
      if (S.giants > 1) { const nm = `👾 ${n} of ${S.giants} giants left`; if ($('bossName').textContent !== nm) $('bossName').textContent = nm; }
      const tally = S.skipNeed ? ` (${S.skipN}/${S.skipNeed})` : '';
      const txt = pct + '|' + (S.rogue ? 'Bonk it for score' : S.skipped ? `You voted to skip${tally}` : `Press K to vote to skip${tally}`);
      if (txt !== S.bossHud) { S.bossHud = txt; $('bossFill').style.width = pct + '%'; $('bossSkip').textContent = txt.split('|')[1]; }
    }
    if (S.mode === 'horde') {
      const [wave, left, total] = S.hw, txt = wave + '|' + left + '|' + total;
      if (txt !== S.hordeHud) {
        S.hordeHud = txt;
        $('bossName').textContent = wave ? `👹 Gremlin horde: wave ${wave}` : '👹 Gremlin horde';
        $('bossFill').style.width = (total ? Math.round(left / total * 100) : 100) + '%';
        $('bossSkip').textContent = !wave ? 'Get ready…' : left ? `${left} left` : 'Wave cleared! Next one is coming…';
      }
    }
    if (S.rogue) RUI.hudCooldowns(now, me.abilAt, me.abilCd);
    { // what is protecting or boosting me right now
      const god = S.rogue && S.rg ? S.rg.b.god || 0 : 0;
      const tag = (god ? GOD.icon[god] + ' ' + GOD.name[god] + ' ' : '') + (WEATHER[S.weather] ? WEATHER[S.weather].icon + ' ' : '') + (now < S.frozenUntil ? '🧊 FROZEN ' : '') + (now < S.wetUntil ? '💧 Wet ' : '') + (me.onGround && S.world && elemView.iceAt(me.x, me.y, me.z, S.world, S.map) ? '⛸️ Slippery ' : '') + (me.safe && now > S.warmEnd + 1600 ? '🛡️ Nothing can hurt you ' : '') + (now < me.frenzyUntil ? `😤 FRENZY ${Math.ceil((me.frenzyUntil - now) / 1000)}s ` : '') + (now < S.chillUntil ? '❄️ Slowed ' : '');
      if (tag !== S.buffHud) { S.buffHud = tag; $('buffs').textContent = tag; }
    }
    { // how fast I am going, and whether that is fast enough to smash through things
      const sp = Math.hypot(me.vx, me.vz, Math.min(0, me.vy)), ok = me.alive && sp >= (S.smashMin || 17);
      const txt = me.alive && sp > 4 ? (ok ? `💥 SMASH ${Math.round(sp)} m/s` : `💨 ${Math.round(sp)} m/s`) : '';
      if (txt !== S.speedHud) { S.speedHud = txt; $('speedo').textContent = txt; $('speedo').classList.toggle('hidden', !txt); $('speedo').classList.toggle('smash', ok); }
    }
    { // standing at a gamble machine: say what F does and what it costs
      const mc = S.rogue && me.alive && S.rg ? nearMachine() : null;
      const txt = mc ? `Press F: ${SLOTS[mc.p.t].icon} ${SLOTS[mc.p.t].name} for 🪙 ${slotPrice(S.rg.b, mc.p.t)}` + (mc.p.t === 0 ? ` on your ${WEAPONS[me.cur].silly}` : '') : '';
      if (txt !== S.useHud) { S.useHud = txt; $('useHint').textContent = txt; $('useHint').classList.toggle('hidden', !txt); }
      if (now < me.frenzyUntil && Math.random() < 0.3) fx.spark(me.x + (Math.random() - 0.5), me.y + 0.3, me.z + (Math.random() - 0.5), 0, 3, 0, 0.5, 0.1, -2, 0xff5a3c);
    }
    $('grapFill').style.width = (me.grapple ? 100 : clamp(1 - (me.grappleReady - now) / (350 * S.st.grapple), 0, 1) * 100) + '%';
    $('grapFill').style.background = me.grapple ? `hsl(${Math.round(190 - (me.ropeZ ?? 1) * 140)}, 90%, 58%)` : ''; // hooked: yellow = zipping, blue = swinging
    $('grapMode').textContent = me.grapple ? ((me.ropeZ ?? 1) > 0.6 ? 'ZIP' : (me.ropeZ ?? 1) > 0.15 ? 'ZIP + SWING' : 'SWING') : '';
    if (!me.alive && S.deathAt) $('dead').innerHTML = `💫 BONKED by ${esc(S.killer || '???')}!<br><small>Back in ${Math.max(0, Math.ceil((S.respawnAt - now) / 1000))}…</small>`;
    $('cross').style.display = me.alive ? '' : 'none';
    if (me.alive && (S.frameNo % 4) === 0) {
      const d = aimDir(), h = S.world.raycast(me.x, eyeY(), me.z, d.x, d.y, d.z, GRAPPLE_RANGE);
      $('cross').classList.toggle('grab', !!(h && h.t > 2.5));
    }
    const want = !!K.Tab;
    if (want !== S.scoresShown) { S.scoresShown = want; UI.show('scores', want); if (want) $('scores').innerHTML = UI.scoreTable(S) + (S.rogue && S.rg ? `<div class="tabBuild">${RUI.buildHtml(S.rg)}</div>` : ''); }
  } else if (S.phase === 'vote') {
    const left = S.phaseEnd - now;
    $('reNext').textContent = S.phaseEnd && left > 0
      ? (S.canVote ? `Voting closes in ${Math.ceil(left / 1000)}…` : `${S.last ? 'Final results' : 'Next round'} in ${Math.ceil(left / 1000)}…`)
      : (S.last ? 'Final results coming up…' : 'Next round loading…');
  }
}


// ---------------- graphics quality ----------------
// Three levels (0 low, 1 medium, 2 high) and a render scale (share of the screen's pixels drawn). "Auto" (the default) starts
// at medium and watches how long frames take: too slow and it draws fewer pixels, then drops a level (shadows go first);
// smooth for a while and it steps back up. The busiest round (the final) is where this matters most.
const LEVELS = [
  // shadowEvery: redraw the shadows every this many frames (things move little in one frame, and it halves the shadow work)
  { name: 'Low', scale: 0.7, shadows: 0, shadowEvery: 1, fog: [55, 230], far: 300, pickFar: 38, outlines: false, wx: 0.35, fx: 0.5 },
  { name: 'Medium', scale: 1, shadows: 1024, shadowEvery: 2, fog: [80, 420], far: 650, pickFar: 55, outlines: true, wx: 0.7, fx: 0.8 },
  { name: 'High', scale: 1.5, shadows: 2048, shadowEvery: 1, fog: [90, 620], far: 3000, pickFar: 80, outlines: true, wx: 1, fx: 1 },
];
const GFX = { level: opts.gfx === 'low' ? 0 : opts.gfx === 'high' ? 2 : 1, scale: 1, auto: opts.gfx === 'auto', frames: 0, ms: 0, at: performance.now(), good: 0, holdUntil: 0, drops: [0, 0, 0] };
function applyGfx() {
  const L = LEVELS[GFX.level], dpr = window.devicePixelRatio || 1;
  renderer.setPixelRatio(Math.max(0.5, Math.min(dpr, L.scale) * GFX.scale));
  const sh = opts.shadows && L.shadows > 0;
  if (sun.castShadow !== sh || (sh && sun.shadow.mapSize.x !== L.shadows)) {
    sun.castShadow = sh;
    if (sh && sun.shadow.mapSize.x !== L.shadows) { sun.shadow.mapSize.set(L.shadows, L.shadows); if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; } }
    const type = L.shadows >= 2048 ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    if (renderer.shadowMap.type !== type) { renderer.shadowMap.type = type; scene.traverse(o => { if (o.material) for (const m of [].concat(o.material)) m.needsUpdate = true; }); }
  }
  OUTLINE.visible = opts.outlines && L.outlines;
  elemView.wxScale = L.wx; if (elemView.wx) elemView.setWeather(elemView.wx);
  fx.lod = L.fx;
  applyView();
  const el = $('oGfxNow'); if (el) el.textContent = GFX.auto ? `(now ${L.name}${GFX.scale < 1 ? `, ${Math.round(GFX.scale * 100)}% resolution` : ''})` : '';
}
// how far you can see: the fog, and the camera stops drawing just past it (so far-off chunks of the map are skipped)
function applyView() {
  const L = LEVELS[GFX.level];
  if (scene.fog) { scene.fog.near = L.fog[0]; scene.fog.far = L.fog[1]; }
  camera.far = L.far; camera.updateProjectionMatrix();
  hordeView.cam = camera.position; hordeView.far = L.fog[1] + 10;
  if (S.wm && S.wm.sky) S.wm.sky.scale.setScalar(Math.min(1, L.far * 0.9 / 1400)); // the sky dome has to stay inside what the camera draws
}
// Auto: called every frame while playing. Looks at the last 2 seconds of frame times.
function autoGfx(dtMs, now) {
  if (!GFX.auto || document.hidden) return;
  GFX.frames++; GFX.ms += Math.min(100, dtMs);
  if (now - GFX.at < 2000) return;
  const avg = GFX.ms / GFX.frames; GFX.frames = 0; GFX.ms = 0; GFX.at = now;
  if (avg > 25) { // under about 40 frames a second: draw fewer pixels first, then drop a level
    GFX.good = 0; GFX.holdUntil = now + 30000;
    if (GFX.scale > 0.75) GFX.scale = Math.max(0.7, GFX.scale - 0.15);
    else if (GFX.level > 0) { GFX.drops[GFX.level]++; GFX.level--; GFX.scale = 1; }
    else if (GFX.scale > 0.55) GFX.scale = Math.max(0.55, GFX.scale - 0.1);
    else return;
    applyGfx();
  } else if (avg < 18.5 && now > GFX.holdUntil) { // smooth (about 55+ frames a second) for 3 checks in a row: step back up
    if (++GFX.good < 3) return;
    GFX.good = 0;
    if (GFX.scale < 1) GFX.scale = Math.min(1, GFX.scale + 0.15);
    else if (GFX.level < 2 && GFX.drops[GFX.level + 1] < 2) { GFX.level++; GFX.scale = 0.85; } // (a level that was too slow twice is not tried again)
    else return;
    applyGfx();
  } else GFX.good = 0;
}
// pickups far away show only their light beam (checked a few times a second, not every frame)
function farPickups() {
  if (S.frameNo % 8 || !S.pickups) return;
  const R = LEVELS[GFX.level].pickFar, cx = camera.position.x, cz = camera.position.z;
  for (const p of S.pickups) p.setFar(Math.hypot(p.p.x - cx, p.p.z - cz) > R);
}
applyGfx();
let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (!inGameView()) return;
  S.frameNo++;
  const t = now / 1000;
  if (S.phase === 'playing') { updateMe(dt, now); tryFire(now); netSend(now); autoGfx(dt * 1000, now); }
  farPickups();
  updateRemotes(dt, t);
  if (myBody.rag) {
    if (me.alive || S.phase !== 'playing') endRag(myBody);
    else { stepRag(myBody, dt, t); if (S.deathAt) { S.deathAt.x = myBody.rag.x; S.deathAt.y = myBody.rag.y - 0.9; S.deathAt.z = myBody.rag.z; } }
  }
  updateMobs(dt, t);
  updateHorde(dt, t);
  updatePowerFx(dt, t, now);
  updateProjs(dt);
  for (const p of S.pickups) p.update(t);
  elemView.update(dt, t);
  elemView.updateWeather(dt, camera.position.x, camera.position.y, camera.position.z);
  fx.update(dt);
  S.wm.update(t);
  updateCamera(dt, now, t);
  updateHud(now);
  renderer.shadowMap.autoUpdate = false; if (S.frameNo % LEVELS[GFX.level].shadowEvery === 0) renderer.shadowMap.needsUpdate = true;
  renderer.clear();
  renderer.render(scene, camera);
  if (S.phase === 'playing' && me.alive) { renderer.clearDepth(); renderer.render(vmScene, vmCam); }
}
requestAnimationFrame(frame);
Object.assign(window.__gg, { renderer, scene, fx, elemView, GFX });
