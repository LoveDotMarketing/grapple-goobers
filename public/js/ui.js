// Menus and HUD: title screen with the character roulette, the lobby, scoreboards.
import * as THREE from 'three';
import { buildCharacter, animateCharacter, HEADS, TORSOS, LEGS } from './character.js';
import { WEAPONS, BOOSTS, PART_COUNT } from '/shared/constants.js';
import { sfx } from './audio.js';
import { CLASSES } from '/shared/rogue.js';
const CLS_ICON = Object.fromEntries(Object.entries(CLASSES).map(([k, C]) => [k, C.icon]));

export const $ = id => document.getElementById(id);
export const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export function show(id, on = true) { $(id).classList.toggle('hidden', !on); }

// ---------------- title screen + roulette ----------------
const SILLY_A = ['Captain', 'Sir', 'Lady', 'Doctor', 'Mega', 'Tiny', 'Turbo', 'Uncle', 'Princess', 'Agent', 'Sneaky', 'Big'];
const SILLY_B = ['Noodle', 'Pickle', 'Wobble', 'Bonk', 'Waffle', 'Zoom', 'Giggles', 'Nugget', 'Sprout', 'Biscuit', 'Yeet', 'Bean'];
export const sillyName = () => `${SILLY_A[(Math.random() * SILLY_A.length) | 0]} ${SILLY_B[(Math.random() * SILLY_B.length) | 0]}`;

export function initTitle(look, name, onGo) {
  const cv = $('preview');
  const r = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: true });
  r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  r.setSize(340, 400, false);
  const scene = new THREE.Scene();
  const cam = new THREE.PerspectiveCamera(34, 340 / 400, 0.1, 50);
  cam.position.set(0, 1.35, -4.9); cam.lookAt(0, 0.98, 0);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8877aa, 1.5));
  const sun = new THREE.DirectionalLight(0xffffff, 1.8); sun.position.set(-2, 4, -4); scene.add(sun);
  const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.05, 0.12, 28), new THREE.MeshLambertMaterial({ color: 0x7b4dff }));
  ped.position.y = -0.06; scene.add(ped);

  const KEYS = ['h', 't', 'l'], LABS = ['rHead', 'rTorso', 'rLegs'], PARTS = [HEADS, TORSOS, LEGS];
  let g = null, active = true, timer = null;
  const ends = [0, 0, 0];

  function rebuild() {
    if (g) scene.remove(g);
    g = buildCharacter(look); scene.add(g);
    KEYS.forEach((k, i) => { $(LABS[i]).textContent = PARTS[i][look[k] % PARTS[i].length].name; });
    $('gooberName').textContent = `"${HEADS[look.h].name} ${LEGS[look.l].name}"`;
  }
  function stepSpin() {
    const now = performance.now(); let any = false;
    for (let s = 0; s < 3; s++) {
      if (!ends[s]) continue;
      let v; do { v = (Math.random() * PART_COUNT) | 0; } while (v === look[KEYS[s]]);
      look[KEYS[s]] = v;
      if (now >= ends[s]) { ends[s] = 0; $(LABS[s]).parentElement.classList.remove('spin'); sfx.pickup(); } else any = true;
    }
    sfx.tick(); rebuild();
    if (!any) { clearInterval(timer); timer = null; }
  }
  function spin(slots) {
    const now = performance.now();
    slots.forEach((s, i) => { ends[s] = now + 420 + i * 330; $(LABS[s]).parentElement.classList.add('spin'); });
    if (!timer) timer = setInterval(stepSpin, 70);
  }
  function go() {
    if (timer) return;
    onGo(($('nameIn').value || '').trim() || sillyName(), look);
  }

  $('nameIn').value = name;
  $('spin1').onclick = () => spin([0]);
  $('spin2').onclick = () => spin([1]);
  $('spin3').onclick = () => spin([2]);
  $('spinAll').onclick = () => spin([0, 1, 2]);
  $('goBtn').onclick = go;
  window.addEventListener('keydown', e => {
    if (!active || $('title').classList.contains('hidden')) return;
    if (e.code === 'Enter') { go(); return; }
    if (document.activeElement === $('nameIn')) return;
    if (e.code === 'Digit1') spin([0]); else if (e.code === 'Digit2') spin([1]); else if (e.code === 'Digit3') spin([2]); else if (e.code === 'KeyR') spin([0, 1, 2]);
  });

  rebuild();
  function frame(ms) {
    if (!active) return;
    const t = ms / 1000;
    if (g) { g.rotation.y = Math.sin(t * 0.8) * 0.7; animateCharacter(g.userData, 3, t * 6, t, Math.sin(t * 1.3) * 0.15); g.position.y = Math.abs(Math.sin(t * 3)) * 0.05; }
    r.render(scene, cam);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  return { stop() { active = false; }, msg(t) { $('titleMsg').textContent = t; } };
}

// ---------------- room picker ----------------
export function initRooms(h) {
  const join = () => h.onJoin($('codeIn').value);
  $('mkOpen').onclick = () => h.onCreate(true);
  $('mkPriv').onclick = () => h.onCreate(false);
  $('codeGo').onclick = join;
  $('codeIn').addEventListener('keydown', e => { if (e.code === 'Enter') join(); });
  $('codeIn').addEventListener('input', e => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z]/g, ''); });
  $('rlist').addEventListener('click', e => { const b = e.target.closest('button[data-code]'); if (b) h.onJoin(b.dataset.code); });
}

export function renderRooms(list, err) {
  $('roomsMsg').textContent = err || 'Start a room, or hop into one!';
  const html = list.length
    ? list.map(r => `<li><span>${r.playing ? '⚔️' : '🛋️'} ${esc(r.host || 'Somebody')}'s room</span><em>${r.n}/${r.max} · ${r.playing ? 'playing' : 'in lobby'}</em>` +
      `<button class="mini" data-code="${esc(r.code)}" ${r.n >= r.max ? 'disabled' : ''}>${r.n >= r.max ? 'Full' : 'Join'}</button></li>`).join('')
    : `<li class="none">No open rooms right now. Start one and your friends will see it here!</li>`;
  const el = $('rlist'); if (el.dataset.h !== html) { el.innerHTML = html; el.dataset.h = html; }
}

// ---------------- lobby ----------------
export function initLobby(h) {
  $('sOpen').onchange = e => h.onSet({ open: e.target.value === '1' });
  $('sMon').onchange = e => h.onSet({ monsters: e.target.value === '1' });
  $('sHorde').onchange = e => h.onSet({ horde: e.target.value });
  $('sMode').onchange = e => h.onSet({ mode: e.target.value });
  $('leaveBtn').onclick = () => h.onLeave();
  $('leaveBtn2').onclick = () => h.onLeave();
  const fill = (id, a, b) => { const s = $(id); for (let i = a; i <= b; i++) { const o = document.createElement('option'); o.value = i; o.textContent = i; s.appendChild(o); } };
  fill('sBots', 0, 16); fill('sRounds', 1, 10);
  const bind = (id, key, numeric) => { $(id).onchange = e => h.onSet({ [key]: numeric ? Number(e.target.value) : e.target.value }); };
  bind('sMap', 'map'); bind('sSize', 'size'); bind('sGuns', 'guns'); bind('sBots', 'bots', true); bind('sSkill', 'skill'); bind('sRounds', 'rounds', true); bind('sMin', 'minutes', true);
  $('startBtn').onclick = () => h.onStart();
  $('delMap').onclick = () => { const v = $('sMap').value; if (v !== 'random' && v !== 'shuffle') h.onDel(v); };
}

export function renderLobby(S) {
  const isHost = S.id === S.host, st = S.settings;
  $('plist').innerHTML = [...S.roster.values()].map(p =>
    `<li class="${p.id === S.id ? 'me' : ''}">${p.bot ? '🤖' : (p.id === S.host ? '👑' : '🙂')} ${esc(p.name)}<em>${esc(HEADS[p.look.h % HEADS.length].name)} / ${esc(LEGS[p.look.l % LEGS.length].name)}</em></li>`).join('');
  const urls = S.urls || [], q = `/?room=${S.code}`;
  const local = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1)/.test(location.hostname);
  $('roomTag').innerHTML = `Room code <b>${esc(S.code)}</b> ${st.open ? '🌍 Open room' : '🔒 Private room'}`;
  $('pauseCode').textContent = `Room code: ${S.code}`;
  $('invite').innerHTML = !local
    ? `📣 <b>Invite friends from anywhere</b> - tell them the room code, or send this link:<code>${esc(location.origin + q)}</code>`
    : urls.length
    ? `📣 <b>Invite someone on the same Wi-Fi</b> - have them open this in their browser:${urls.map(u => `<code>${esc(u + q)}</code>`).join('')}`
    : `📣 Tell your friends the room code to let them join.`;
  $('sOpen').value = st.open ? '1' : '0'; $('sOpen').disabled = !isHost;
  $('sMon').value = st.monsters ? '1' : '0'; $('sMon').disabled = !isHost;
  $('sHorde').value = st.horde || 'off'; $('sHorde').disabled = !isHost;
  $('sMode').value = st.mode || 'classic'; $('sMode').disabled = !isHost;
  const sm = $('sMap');
  sm.innerHTML = `<option value="random">🎲 Brand-new random map every round</option>` +
    (S.saved.length ? `<option value="shuffle">🔀 Shuffle our saved maps</option>` : '') +
    S.saved.map(m => `<option value="${esc(m.id)}">💾 ${esc(m.name)} (${esc(m.size)})</option>`).join('');
  sm.value = st.map; if (sm.value !== st.map) sm.value = 'random';
  $('sSize').value = st.size; $('sGuns').value = st.guns; $('sBots').value = st.bots; $('sSkill').value = st.skill; $('sRounds').value = st.rounds; $('sMin').value = st.minutes;
  for (const id of ['sMap', 'sSize', 'sGuns', 'sBots', 'sSkill', 'sRounds', 'sMin']) $(id).disabled = !isHost;
  if (st.mode === 'rogue') for (const id of ['sRounds', 'sMon', 'sHorde']) $(id).disabled = true; // rogue-like has its own round plan
  $('sSize').disabled = !isHost || st.map !== 'random';
  show('delMap', isHost && st.map !== 'random' && st.map !== 'shuffle');
  const hostName = S.roster.get(S.host) ? S.roster.get(S.host).name : 'the host';
  $('hostNote').textContent = isHost ? '(you are the host)' : `(${hostName} is the host)`;
  $('startBtn').disabled = !isHost || S.phase !== 'lobby';
  $('startBtn').textContent = isHost ? 'START!' : `Waiting for ${hostName}…`;
  $('lobbyNote').textContent = S.phase !== 'lobby' ? 'A match is in progress - you will hop in when the next round starts!' : '';
}

// ---------------- scoreboards + HUD ----------------
export function scoreTable(S, winners = [], final = false) {
  const row = (p, cells) => `<tr class="${p.id === S.id ? 'me' : ''} ${winners.includes(p.id) ? 'win' : ''}"><td>${p.bot ? '🤖 ' : ''}${S.rogue && p.clsIcons ? p.clsIcons + ' ' : ''}${esc(p.name)}</td>${cells.map(c => `<td>${c}</td>`).join('')}</tr>`;
  if (S.rogue) { // rogue-like: score decides everything
    const list = [...S.roster.values()].sort((a, b) => (b.score || 0) - (a.score || 0));
    return `<table class="sc"><tr><th>Goober</th><th>⭐ Score</th><th>Bonks this round</th><th>Oopsies</th><th>🪙 Gold</th></tr>` +
      list.map(p => row(p, [p.score || 0, p.kills, p.deaths, p.gold || 0])).join('') + `</table>`;
  }
  const boss = S.mode === 'boss' && !final; // a monster round ranks everyone by damage done to the giant
  const list = [...S.roster.values()].sort((a, b) => final ? (b.wins - a.wins || b.total - a.total) : boss ? ((b.dmg || 0) - (a.dmg || 0)) : (b.kills - a.kills || a.deaths - b.deaths));
  return `<table class="sc"><tr><th>Goober</th><th>${boss ? 'Monster damage' : 'Bonks'}</th><th>Oopsies</th><th>Rounds won</th><th>All bonks</th></tr>` +
    list.map(p => row(p, [boss ? (p.dmg || 0) : p.kills, p.deaths, p.wins, p.total])).join('') + `</table>`;
}

export function hudWeapons(inv, cur) {
  $('weapons').innerHTML = WEAPONS.map((w, i) =>
    `<div class="wslot ${inv & (1 << i) ? 'own' : ''} ${i === cur ? 'cur' : ''}"><span>${w.icon}</span>${i + 1} ${esc(w.silly)}</div>`).join('');
}
let hpMax = 100;
export function setMaxHp(v) { hpMax = v || 100; }
export function hudHealth(hp) {
  hp = Math.max(0, Math.round(hp));
  $('hpFill').style.width = Math.min(100, hp / hpMax * 100) + '%'; $('hpFill').classList.toggle('low', hp <= hpMax * 0.35); $('hpNum').textContent = hp;
}
export function hudBoosts(now, ends) {
  let html = '';
  for (let i = 0; i < 3; i++) {
    const left = ends[i] - now;
    if (left > 0) html += `<div class="boost"><i style="width:${Math.min(100, left / (BOOSTS[i].dur * 10))}%"></i>${BOOSTS[i].icon} ${BOOSTS[i].name}</div>`;
  }
  const el = $('boosts'); if (el.dataset.h !== html) { el.innerHTML = html; el.dataset.h = html; }
}
export function addFeed(html) {
  const d = document.createElement('div'); d.innerHTML = html;
  const f = $('feed'); f.appendChild(d);
  while (f.children.length > 6) f.removeChild(f.firstChild);
  setTimeout(() => d.remove(), 5200);
}
let annT = 0;
export function announce(main, sub = '', ms = 2600) {
  $('annMain').textContent = main; $('annSub').textContent = sub;
  $('announce').classList.add('on');
  clearTimeout(annT); annT = setTimeout(() => $('announce').classList.remove('on'), ms);
}
// a green pulse on the health bar and a floating +N whenever something heals you (Leech, Vampire, Regrow, Snack, Reaper, Midas...)
let healT = 0, healSum = 0;
export function healFlash(n) {
  const h = $('health'), tag = $('healTag');
  healSum = performance.now() - healT < 1200 ? healSum + n : n; healT = performance.now();
  tag.textContent = '+' + Math.round(healSum); tag.classList.remove('on'); h.classList.remove('heal'); void h.offsetWidth; tag.classList.add('on'); h.classList.add('heal');
}
export function hitMarker(kill) {
  const h = $('hitm'); h.classList.remove('on'); h.classList.toggle('kill', !!kill); void h.offsetWidth; h.classList.add('on');
}
let flashT = 0;
export function damageFlash() {
  const f = $('dmgFlash'); f.style.transition = 'none'; f.style.opacity = '1';
  clearTimeout(flashT); flashT = setTimeout(() => { f.style.transition = 'opacity .5s'; f.style.opacity = '0'; }, 60);
}
