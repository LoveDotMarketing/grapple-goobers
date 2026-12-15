// Things that keep the elements going all match, whatever anyone has bought:
//
// WEATHER - every round has one, announced at the start:
//   rain  🌧️ Rainstorm: rain leaves puddles on streets and roofs (they run into craters), fire dies faster,
//                       and lightning strikes near someone every few seconds (a flash of warning first) - right into the puddles
//   heat  🔥 Heatwave:  wooden things around the map catch fire, explosions leave bigger flames, ice melts and water dries fast
//   snow  ❄️ Blizzard:  snow ices over the streets (everyone slides), puddles freeze solid, fire struggles
//
// HAZARDS - objects placed around every map that burst when shot or blown up:
//   0 fuel barrel (red):   explodes and leaves a pool of fire (barrels next to it go off too)
//   1 fire hydrant (red/white): gushes water for 9 seconds - puts fires out, floods the street, conducts lightning
//   2 cryo tank (blue):    bursts into ice: freezes the ground, chills anyone close, patches up damage nearby
import * as Elem from './elements.js';
import { F_WOOD, F_GONE, rayBox } from '../shared/physics.js';
import { WEATHER } from '../shared/constants.js';

const WX = { rain: { fade: 1.8, melt: 1.5, dry: 0.4, snow: false }, heat: { fade: 0.6, melt: 4, dry: 3, snow: false }, snow: { fade: 1.6, melt: 0.1, dry: 0.5, snow: true } };
export const HAZARD = [{ key: 'barrel', hp: 25 }, { key: 'hydrant', hp: 30 }, { key: 'cryo', hp: 25 }];
const BOLT_WARN = 1000, GUSH_MS = 9000;
const r1 = v => Math.round(v * 10) / 10;
const rnd = (a, b) => a + Math.random() * (b - a);

// pick this round's weather and set out the hazards. avoid = spots to keep clear of (collectibles)
export function startHazards(G, avoid, now) {
  const keys = Object.keys(WEATHER);
  G.weather = process.env.TEST_WEATHER && WEATHER[process.env.TEST_WEATHER] ? process.env.TEST_WEATHER : keys[Math.floor(Math.random() * keys.length)];
  if (G.elem) G.elem.wx = { ...WX[G.weather] };
  G.wxAt = now + 3000; G.boltAt = now + 7000; G.bolts = [];
  G.woods = G.map.boxes.map((b, i) => i).filter(i => G.map.boxes[i].f & F_WOOD);
  // hazards: on streets beside spawn spots and on spare boost spots, spread out
  const W = G.world, m = G.map, n = { small: 9, medium: 15, large: 24 }[m.size] || 14, spots = [];
  const cand = [];
  for (const s of m.spawns) for (const a of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) cand.push({ x: s.x + Math.cos(a) * 3, y: s.y, z: s.z + Math.sin(a) * 3 });
  for (const b of m.boostSpots) cand.push({ x: b.x + 1.5, y: b.y - 0.3, z: b.z });
  for (const c of cand.sort(() => Math.random() - 0.5)) {
    if (spots.length >= n) break;
    if (Math.abs(c.x) > m.half - 3 || Math.abs(c.z) > m.half - 3) continue;
    const h = W.raycast(c.x, c.y + 1, c.z, 0, -1, 0, 3); if (!h) continue;
    const y = h.y;
    if (W.hit(c.x, y + 0.05, c.z, 1.4) >= 0) continue;
    if (spots.some(o => Math.hypot(o.x - c.x, o.z - c.z) < 9) || avoid.some(o => Math.hypot(o.x - c.x, o.z - c.z) < 3 && Math.abs(o.y - y) < 3)) continue;
    spots.push({ x: c.x, y, z: c.z });
  }
  G.hz = spots.map((s, i) => { const k = i % 4 === 1 ? 1 : i % 4 === 3 ? 2 : 0; return { i, k, x: s.x, y: s.y, z: s.z, hp: HAZARD[k].hp, boomAt: 0, gushUntil: 0, by: 0 }; });
}
export const hazardList = G => (G.hz || []).map(h => [h.k, r1(h.x), r1(h.y), r1(h.z), h.hp > 0 ? 1 : 0]);

// a bullet from o going d (unit) for up to len metres: did it pass through a hazard? (dmg = how hard, by = who shot)
export function shootHazard(G, o, d, len, dmg, by, now, api) {
  for (const h of G.hz || []) {
    if (h.hp <= 0) continue;
    const t = rayBox(o[0], o[1], o[2], d[0], d[1], d[2], h.x - 0.45, h.y, h.z - 0.45, h.x + 0.45, h.y + 1.3, h.z + 0.45);
    if (t < 0 || t > len + 0.3) continue;
    h.hp -= dmg; if (h.hp <= 0) burst(G, h, by, now, api);
    return true;
  }
  return false;
}
// an explosion at (x, y, z) of radius r sets off hazards in reach (a moment later, so chains ripple outwards)
export function blastHazards(G, x, y, z, r, by, now) {
  for (const h of G.hz || []) if (h.hp > 0 && Math.hypot(h.x - x, h.y + 0.6 - y, h.z - z) < r + 0.6) { h.hp = 0; h.by = by; h.boomAt = now + 160; }
}
function burst(G, h, by, now, api) {
  h.hp = 0; h.by = by;
  api.cast({ t: 'hz', i: h.i, k: h.k });
  if (h.k === 0) { // fuel barrel: bang, and a pool of fire that spreads to anything wooden
    api.explode({ id: 0, by, w: 3, x: h.x, y: h.y + 0.6, z: h.z, dmg: 50, radius: 4.5, crater: 0.9 });
    Elem.addFire(G, h.x, h.y + 0.3, h.z, 100, by);
    for (let a = 0; a < 6; a++) Elem.addFire(G, h.x + Math.cos(a) * 2.2, h.y + 0.5, h.z + Math.sin(a) * 2.2, 75, by);
  } else if (h.k === 1) h.gushUntil = now + GUSH_MS; // hydrant: gushes for a while (see tickHazards)
  else { // cryo tank: everything around freezes
    Elem.coldSnap(G, h.x, h.y, h.z, 4.5, api, 0.9);
    for (const t of [...G.ents.values(), ...G.mobs]) if (t.alive && Math.hypot(t.x - h.x, t.z - h.z) < 5 && api.hits(by, t)) { t.chillUntil = now + 3000; api.cast({ t: 'status', id: t.id, k: 'chill', ms: 3000 }); }
  }
}

// a few times a second: weather, hydrants gushing, hazards set off by explosions
export function tickHazards(G, now, api) {
  if (!G.elem || !(now >= (G.hzAt || 0))) return;
  G.hzAt = now + 250;
  for (const h of G.hz || []) {
    if (h.boomAt && now >= h.boomAt) { h.boomAt = 0; burst(G, h, h.by, now, api); }
    if (h.gushUntil > now) { // water everywhere around the hydrant
      Elem.addWater(G, h.x, h.y + 0.4, h.z, 45);
      const a = Math.random() * 6.28, d = rnd(1.5, 4.5); Elem.addWater(G, h.x + Math.cos(a) * d, h.y + 0.6, h.z + Math.sin(a) * d, 35);
    }
  }
  const people = [...G.ents.values()].filter(e => e.alive);
  if (!people.length) return;
  const near = (e, r) => { const a = Math.random() * 6.28, d = Math.sqrt(Math.random()) * r; return [e.x + Math.cos(a) * d, e.z + Math.sin(a) * d]; };
  const sky = (x, z) => { const lim = G.world.half - 1; if (Math.abs(x) > lim || Math.abs(z) > lim) return null; const h = G.world.raycast(x, 60, z, 0, -1, 0, 80); return h ? h.y : null; }; // where rain or snow lands (roofs, streets; never in a tunnel)
  const w = G.weather;
  if (now >= G.wxAt) {
    if (w === 'rain') { G.wxAt = now + 700; for (let k = 0; k < 3; k++) { const [x, z] = near(people[Math.floor(Math.random() * people.length)], 26), y = sky(x, z); if (y !== null) Elem.addWater(G, x, y + 0.3, z, 55); } }
    else if (w === 'snow') { G.wxAt = now + 700; for (let k = 0; k < 3; k++) { const [x, z] = near(people[Math.floor(Math.random() * people.length)], 26), y = sky(x, z); if (y !== null) Elem.addIce(G, x, y + 0.3, z, 50); } }
    else if (w === 'heat') { // something wooden near somebody bursts into flame
      G.wxAt = now + 3500;
      const B = G.map.boxes, e = people[Math.floor(Math.random() * people.length)];
      const list = G.woods.filter(i => !(B[i].f & F_GONE) && Math.hypot((B[i].x0 + B[i].x1) / 2 - e.x, (B[i].z0 + B[i].z1) / 2 - e.z) < 45);
      if (list.length) { const b = B[list[Math.floor(Math.random() * list.length)]]; Elem.addFire(G, (b.x0 + b.x1) / 2, b.y1 + 0.2, (b.z0 + b.z1) / 2, 90, 0); }
    }
  }
  // Rainstorm lightning: a flash of warning, then a strike
  if (w === 'rain' && now >= G.boltAt) {
    G.boltAt = now + rnd(6000, 10000);
    const [x, z] = near(people[Math.floor(Math.random() * people.length)], 7), y = sky(x, z);
    if (y !== null) { G.bolts.push({ x, y, z, at: now + BOLT_WARN }); api.cast({ t: 'bolt', x: r1(x), y: r1(y), z: r1(z), ms: BOLT_WARN }); }
  }
  for (let k = G.bolts.length - 1; k >= 0; k--) {
    const b = G.bolts[k]; if (now < b.at) continue;
    G.bolts.splice(k, 1);
    api.cast({ t: 'zap', p: [[r1(b.x), r1(b.y + 40), r1(b.z)], [r1(b.x), r1(b.y), r1(b.z)]], big: 1 });
    for (const t of [...G.ents.values(), ...G.mobs]) {
      if (!t.alive || Math.hypot(t.x - b.x, t.z - b.z) > 2.8 || Math.abs(t.y - b.y) > 3) continue;
      const k2 = Elem.zapped(G, t, 0, api), dmg = 32 * k2;
      if (t.mob) api.hurtMob(t, 0, dmg * 1.5, -12); else api.damage(t, 0, dmg, -12);
    }
    Elem.zapped(G, { id: -1, x: b.x, y: b.y, z: b.z }, 0, api); // the puddle it hit is electrified
    if (api.hole) api.hole(b.x, b.y, b.z, 0.7, false, 0);
    Elem.addFire(G, b.x, b.y + 0.3, b.z, 35, 0);
  }
}
