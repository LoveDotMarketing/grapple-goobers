// The elements: fire, water and ice lying on the map, and lightning running through water.
//
// The map has a sparse grid of CELL x CELL squares, one per floor (street, roof, tunnel...). A square only exists while
// something is in it, and holds F (fire), W (water) and I (ice), each 0..100. Four times a second:
//   * fire vs cold (water + ice): if there is more fire, ice melts into water and the water boils off as steam (the fire
//     loses some strength doing it). If there is more water and ice, the fire is put out (a little steam).
//   * ice vs water: more ice than water freezes the water; more water than ice melts the ice.
//   * on its own: ice slowly melts into water, water slowly dries up and runs down into anything lower (craters, tunnels),
//     fire dies down - unless it has wood to burn, which keeps it going, spreads it, and burns the wood away.
//     A strong fire also slowly eats into whatever it sits on.
//   * lightning that hits someone standing in water runs through the whole puddle (or sewer channel) and zaps everyone in it.
//   * enough ice right next to fresh damage patches it up with ice blocks (walkable; they melt later, leaving water).
// What it does to Goobers, bots, gremlins: fire sets you alight, water makes you Wet (you cannot burn, lightning hurts 50%
// more), wet and chilled at once freezes you, ice makes you slide (gremlins stumble along at 60% speed).
// The browser gets the squares that changed ({ t: 'elem' }) and draws them.
import { F_ICE, F_WOOD, F_GONE, F_DECO, F_GLOW } from '../shared/physics.js';
import { WATER_COLOR } from '../shared/mapgen.js';
import { chip, patchScars, removeWhole } from './destruct.js';
import { lv } from '../shared/rogue.js';

// Elementalists make bigger fires, floods and freezes
export const elemK = e => (e && e.rg ? lv(e.rg, 'pyro', 1, 1.4, 1.7) : 1);

export const CELL = 2;
const MAX_CELLS = 1600, TICK_MS = 250;
const RATE = { fireFade: 3.5, fireFuel: 12, boil: 55, smother: 120, freeze: 18, thaw: 14, iceMelt: 1.6, waterDry: 1.1, flow: 0.4, wood: 30, eat: 0.12, snowFreeze: 8 };
export const THR = { burn: 14, wet: 15, slip: 20, repair: 55 };
const r1 = v => Math.round(v * 10) / 10;
const q5 = v => Math.round(v / 5) * 5;

export function initElements(G) {
  const B = G.map.boxes;
  G.elem = { cells: new Map(), tickAt: 0, ice: [], wood: new Map(), ev: [], repairAt: 0, nat: [], natShock: [], full: true,
    wx: { fade: 1, melt: 1, dry: 1, snow: false } }; // the round's weather changes how fast fire fades, ice melts and water dries (see hazards.js)
  // the map's own water (sewer channels, pools): never runs out
  B.forEach((b, i) => { if ((b.f & F_DECO) && (b.f & F_GLOW) && b.c === WATER_COLOR && !(b.f & F_GONE)) G.elem.nat.push(i); });
}
// standing in the map's own water at (x, y, z)?
export function inNatWater(G, x, y, z) {
  const E = G.elem, B = G.map.boxes;
  if (!E) return false;
  for (const i of E.nat) { const b = B[i]; if (!(b.f & F_GONE) && x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1 && y > b.y0 - 0.6 && y < b.y1 + 0.35) return true; }
  return false;
}

const keyOf = (ix, iz, y) => ix + ',' + iz + ',' + Math.round(y);
// the square at (x, y, z) - on the floor under that point - made if it does not exist yet (and make is true)
function cellAt(G, x, y, z, make) {
  const E = G.elem, ix = Math.floor(x / CELL), iz = Math.floor(z / CELL);
  const fy = G.world.floorAt(x, y + 0.6, z);
  if (fy < G.world.bed - 1) return null;
  const k = keyOf(ix, iz, fy);
  let c = E.cells.get(k);
  if (!c && make) {
    if (E.cells.size >= MAX_CELLS) return null;
    c = { k, ix, iz, x: (ix + 0.5) * CELL, y: fy, z: (iz + 0.5) * CELL, px: x, pz: z, F: 0, W: 0, I: 0, sh: 0, fo: 0, so: 0, nat: false, fuel: null, fuelAt: 0, sent: null };
    c.nat = inNatWater(G, x, fy + 0.1, z);
    E.cells.set(k, c);
  }
  return c;
}
// the square someone standing at (x, y, z) is in (their feet on its floor), or null
function cellUnder(G, x, y, z) {
  const E = G.elem, ix = Math.floor(x / CELL), iz = Math.floor(z / CELL);
  for (const dy of [0, -1, 1]) { const c = E.cells.get(keyOf(ix, iz, y + dy * 0.5)); if (c && Math.abs(c.y - y) < 0.7) return c; }
  return null;
}

// ---- putting elements down ----
export function addFire(G, x, y, z, amt, owner = 0) {
  if (!G.elem) return null;
  const c = cellAt(G, x, y, z, true); if (!c) return null;
  if (c.nat) { G.elem.ev.push(['steam', r1(c.x), r1(c.y), r1(c.z)]); return c; } // fire on the sewer water: it just hisses
  c.F = Math.min(100, c.F + amt); if (owner) c.fo = owner;
  return c;
}
export function addWater(G, x, y, z, amt) {
  if (!G.elem) return null;
  const c = cellAt(G, x, y, z, true); if (!c) return null;
  c.W = Math.min(100, c.W + amt);
  return c;
}
// api (optional): { occupied } - needed for ice to patch up damage nearby
export function addIce(G, x, y, z, amt, api, repairR = 2.5) {
  const E = G.elem; if (!E) return null;
  const c = cellAt(G, x, y, z, true); if (!c) return null;
  c.I = Math.min(100, c.I + amt);
  const now = Date.now();
  c.cold = now + 3000; // freshly made ice freezes water around it for a while; old ice only melts (and leaves its water)
  if (api && c.I >= THR.repair && now >= E.repairAt) { // a lot of ice right by something that got blown apart: it fills back in with ice
    const made = patchScars(G, x, c.y + 1, z, repairR, api, 8);
    if (made.length) { E.repairAt = now + 350; for (const i of made) E.ice.push({ i, until: now + 45000 + Math.random() * 25000 }); E.ev.push(['freeze', r1(x), r1(c.y), r1(z)]); }
  }
  return c;
}
// Cold Snap: everything within r freezes - water turns to ice, fires go out, and damage around is patched with ice
export function coldSnap(G, x, y, z, r, api, k = 1) {
  const E = G.elem; if (!E) return;
  for (let dx = -r; dx <= r; dx += CELL) for (let dz = -r; dz <= r; dz += CELL) {
    if (dx * dx + dz * dz > r * r) continue;
    const c = cellAt(G, x + dx, y + 1, z + dz, true); if (!c) continue;
    c.I = Math.min(100, c.I + 70 * k + c.W); c.W = 0; c.F = Math.max(0, c.F - 100); c.cold = Date.now() + 3000;
  }
  const made = patchScars(G, x, y + 1, z, r + 2, api, Math.round(30 * k));
  const now = Date.now();
  for (const i of made) E.ice.push({ i, until: now + 50000 + Math.random() * 25000 });
  E.ev.push(['freeze', r1(x), r1(y), r1(z)]);
}
// a splash of water over radius r (Water Balloon; a giant stomping in water)
export function splash(G, x, y, z, r, amt) {
  const E = G.elem; if (!E) return;
  for (let dx = -r; dx <= r; dx += CELL) for (let dz = -r; dz <= r; dz += CELL) {
    if (dx * dx + dz * dz > r * r) continue;
    const c = cellAt(G, x + dx, y + 1, z + dz, true); if (!c) continue;
    c.W = Math.min(100, c.W + amt * (1 - Math.hypot(dx, dz) / (r + 1) * 0.5));
  }
  E.ev.push(['splash', r1(x), r1(y), r1(z)]);
}
// An explosion at (x, y, z), radius r: water is thrown out, ice shatters (into water), small fires are blown out
export function blastElements(G, x, y, z, r) {
  const E = G.elem; if (!E || !E.cells.size) return;
  for (const c of E.cells.values()) {
    const d = Math.hypot(c.x - x, c.y - y, c.z - z); if (d > r) continue;
    const k = 1 - d / r;
    if (c.I > 0) { const m = c.I * 0.7 * k; c.I -= m; c.W += m * 0.6; }
    if (c.W > 0) c.W *= 1 - 0.6 * k;
    if (c.F > 0 && c.F < 50) c.F *= 1 - 0.7 * k;
  }
}
// someone was hit by lightning: if they stand in water, it runs through all of the water they are in
export function zapped(G, t, owner, api) {
  const E = G.elem; if (!E || !t) return 1;
  const now = Date.now(), wetK = now < (t.wetUntil || 0) ? 1.5 : 1;
  if (now < (t.zapSrcAt || 0)) return wetK; // (Static Field hits often: the water is electrified at most twice a second per target)
  t.zapSrcAt = now + 500;
  const c = cellUnder(G, t.x, t.y, t.z);
  if (c && c.W >= THR.wet && now >= c.sh) { // flood-fill the puddle
    const q = [c]; const seen = new Set([c.k]);
    while (q.length && seen.size < 60) {
      const a = q.pop(); a.sh = now + 1300; a.so = owner;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) for (const dy of [0, -1, 1]) {
        const n = E.cells.get(keyOf(a.ix + dx, a.iz + dz, a.y + dy * 0.5));
        if (n && !seen.has(n.k) && n.W >= THR.wet && Math.abs(n.y - a.y) < 0.8) { seen.add(n.k); q.push(n); }
      }
    }
    E.ev.push(['zap', r1(c.x), r1(c.y), r1(c.z)]);
  }
  // the sewer channel / a pool: everyone in it within 12 m
  if (inNatWater(G, t.x, t.y, t.z)) { E.natShock.push({ x: t.x, y: t.y, z: t.z, r: 12, until: now + 1300, owner }); E.ev.push(['zap', r1(t.x), r1(t.y), r1(t.z)]); }
  return wetK; // lightning hurts a wet target 50% more
}
// how much more lightning hurts t (wet: 50% more)
export const zapK = t => Date.now() < (t.wetUntil || 0) ? 1.5 : 1;
// standing on ice? (an icy square, or an ice block)
export function onIce(G, x, y, z) {
  if (!G.elem) return false;
  const c = cellUnder(G, x, y, z);
  if (c && c.I >= THR.slip) return true;
  const h = G.world.raycast(x, y + 0.2, z, 0, -1, 0, 0.5);
  return !!(h && h.s >= 0 && (G.map.boxes[G.world.idx[h.s]].f & F_ICE));
}

// ---- the world turning ----
// api: { cast, damage(e, by, amt, w), hurtMob(m, by, amt, w), occupied(box), hits(ownerId, target): may this owner's element hurt target? }
export function tickElements(G, now, api) {
  const E = G.elem;
  if (!E || now < E.tickAt) return;
  const dt = Math.min(0.5, (now - (E.tickAt - TICK_MS)) / 1000) || 0.25;
  E.tickAt = now + TICK_MS;
  const W = G.world, B = G.map.boxes;
  // ice blocks melt (fire nearby melts them much faster); they leave water behind
  for (let k = E.ice.length - 1; k >= 0; k--) {
    const ib = E.ice[k], b = B[ib.i];
    if (!b || (b.f & F_GONE)) { E.ice.splice(k, 1); continue; }
    const hot = cellUnder(G, (b.x0 + b.x1) / 2, b.y1, (b.z0 + b.z1) / 2) || cellUnder(G, (b.x0 + b.x1) / 2, b.y0, (b.z0 + b.z1) / 2);
    if (hot && hot.F > 25) ib.until -= hot.F * 120 * dt;
    if (now < ib.until) continue;
    E.ice.splice(k, 1);
    if (removeWhole(G, ib.i)) addWater(G, (b.x0 + b.x1) / 2, b.y0 + 0.5, (b.z0 + b.z1) / 2, Math.min(100, (b.x1 - b.x0) * (b.y1 - b.y0) * (b.z1 - b.z0) * 12 + 20));
  }
  const nb = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (const c of [...E.cells.values()]) {
    // has the floor under it gone (blown away) or changed? then it drops (water and fire fall into the hole)
    if (now >= (c.floorAt || 0)) {
      c.floorAt = now + 900;
      const fy = W.floorAt(c.px, c.y + 0.6, c.pz);
      if (Math.abs(fy - c.y) > 0.25) { moveCell(G, c, fy); if (!E.cells.has(c.k)) continue; }
    }
    // ---- fire against water and ice ----
    const cold = c.W + c.I + (c.nat ? 100 : 0);
    if (c.F > 0 && cold > 0) {
      if (c.F > cold) { // fire wins: ice melts, water boils away
        const m = Math.min(c.I, RATE.boil * dt); c.I -= m; c.W += m;
        const e = Math.min(c.W, RATE.boil * dt); c.W -= e; c.F -= (e + m) * 0.45;
        if (e > 3) E.ev.push(['steam', r1(c.x), r1(c.y), r1(c.z)]);
      } else { // water and ice win: the fire goes out
        const f = Math.min(c.F, RATE.smother * dt); c.F -= f; c.W = Math.max(0, c.W - f * 0.25); c.I = Math.max(0, c.I - f * 0.15);
        if (f > 3) E.ev.push(['steam', r1(c.x), r1(c.y), r1(c.z)]);
      }
    }
    // ---- ice against water: fresh ice freezes water when there is more ice; more water than ice melts the ice ----
    if (c.I > 0 && c.W > 0) {
      if (c.I > c.W) { if (now < (c.cold || 0)) { const f = Math.min(c.W, RATE.freeze * dt); c.W -= f; c.I = Math.min(100, c.I + f); } }
      else { const m = Math.min(c.I, RATE.thaw * dt); c.I -= m; c.W = Math.min(100, c.W + m); }
    }
    // ---- on their own ----
    const wx = E.wx;
    if (c.I > 0) { const m = Math.min(c.I, RATE.iceMelt * wx.melt * dt); c.I -= m; c.W = Math.min(100, c.W + m); } // ice melts into water
    if (c.W > 0) c.W = Math.max(0, c.W - RATE.waterDry * wx.dry * dt);
    if (wx.snow && c.W > 0 && !c.nat && c.F < 5) { const f = Math.min(c.W, RATE.snowFreeze * dt); c.W -= f; c.I = Math.min(100, c.I + f); } // a blizzard freezes puddles
    if (c.F > 0) {
      if (now >= c.fuelAt) { c.fuelAt = now + 1200 + Math.random() * 600; c.fuel = W.boxesIn(c.x - CELL / 2, c.y - 0.4, c.z - CELL / 2, c.x + CELL / 2, c.y + 2.2, c.z + CELL / 2).map(s => W.idx[s]).filter(i => (B[i].f & F_WOOD) && !(B[i].f & F_GONE)); }
      const fuel = c.fuel && c.fuel.filter(i => !(B[i].f & F_GONE));
      if (fuel && fuel.length) { // wood: keeps burning, spreads, and burns away
        c.F = Math.min(100, c.F + RATE.fireFuel * dt);
        for (const i of fuel) {
          const b = B[i], burnt = (E.wood.get(i) || 0) + c.F * RATE.wood / 100 * dt, hp = 6 + (b.x1 - b.x0) * (b.y1 - b.y0) * (b.z1 - b.z0) * 3;
          if (burnt >= hp) { E.wood.delete(i); removeWhole(G, i); E.ev.push(['burnt', r1((b.x0 + b.x1) / 2), r1(b.y0), r1((b.z0 + b.z1) / 2)]); } else E.wood.set(i, burnt);
        }
        if (c.F > 45) for (const [dx, dz] of nb) { // catch the wood next door
          const x = c.x + dx * CELL, z = c.z + dz * CELL;
          if (W.boxesIn(x - 0.9, c.y - 0.3, z - 0.9, x + 0.9, c.y + 2, z + 0.9).some(s => (B[W.idx[s]].f & F_WOOD))) addFire(G, x, c.y + 0.5, z, 16 * dt, c.fo);
        }
      } else c.F = Math.max(0, c.F - RATE.fireFade * E.wx.fade * dt);
      if (c.F > 40) chip(G, c.px, c.y - 0.3, c.pz, c.F * RATE.eat * dt * 4); // a hot fire slowly eats the floor under it
      if (c.F > 75 && Math.random() < dt) { const [dx, dz] = nb[Math.floor(Math.random() * 4)]; addFire(G, c.x + dx * CELL, c.y + 0.5, c.z + dz * CELL, 12, c.fo); } // a big fire creeps outwards
    }
    // ---- water runs downhill (into craters, holes and tunnels) and spreads out when deep ----
    if (c.W > 22 && !c.nat) {
      // where it runs to (the lowest neighbour) is worked out once every 1.5 s, not every tick: in a long Rainstorm there are
      // over a thousand wet squares and checking all four sides of each, four times a second, made the server stutter
      if (now >= (c.lowAt || 0)) {
        c.lowAt = now + 1200 + Math.random() * 600; c.low = null; // (spread out, so squares do not all re-check in the same tick)
        let lf = c.y - 0.35;
        for (const [dx, dz] of nb) { const x = c.px + dx * CELL, z = c.pz + dz * CELL, f = W.floorAt(x, c.y + 0.6, z); if (f < lf) { lf = f; c.low = [x, z, f]; } }
      }
      const low = c.low;
      if (low) { const m = c.W * RATE.flow; c.W -= m; addWater(G, low[0], low[2] + 0.3, low[1], m); }
      else if (c.W > 70) { const [dx, dz] = nb[Math.floor(Math.random() * 4)]; const m = c.W * 0.12; c.W -= m; addWater(G, c.px + dx * CELL, c.y + 0.5, c.pz + dz * CELL, m); }
    }
    c.F = Math.max(0, c.F); c.W = Math.max(0, c.W); c.I = Math.max(0, c.I);
    if (c.F < 1 && c.W < 1 && c.I < 1 && now >= c.sh) { E.cells.delete(c.k); if (c.sent) (E.gone = E.gone || []).push(c.k); }
  }
  E.natShock = E.natShock.filter(s => now < s.until);
  affect(G, now, dt, api);
  send(G, api);
}
// move a square to a new floor height (its floor was blown away), merging with whatever is there
function moveCell(G, c, fy) {
  const E = G.elem;
  E.cells.delete(c.k); if (c.sent) (E.gone = E.gone || []).push(c.k);
  if (fy < G.world.bed - 1) return;
  const k = keyOf(c.ix, c.iz, fy), o = E.cells.get(k);
  if (o) { o.F = Math.min(100, o.F + c.F); o.W = Math.min(100, o.W + c.W); o.I = Math.min(100, o.I + c.I); return; }
  c.k = k; c.y = fy; c.sent = null; c.nat = inNatWater(G, c.px, fy + 0.1, c.pz); E.cells.set(k, c);
}

// What the squares do to whoever stands in them
function affect(G, now, dt, api) {
  const E = G.elem;
  const each = (t, mob) => {
    if (!t.alive) return;
    const giant = mob && t.horde === undefined && !t.mini;
    const c = cellUnder(G, t.x, t.y, t.z), nat = inNatWater(G, t.x, t.y + 0.1, t.z);
    if (c && c.F >= THR.burn && !(now < (t.wetUntil || 0)) && api.hits(c.fo, t)) { // standing in fire
      const dps = 4 + c.F * 0.07, burning = t.burnUntil > now;
      if (!(t.burnUntil > now + 1500)) api.cast({ t: 'status', id: t.id, k: 'burn', ms: 3000 });
      t.burnDps = burning ? Math.max(dps, t.burnDps || 0) : dps; t.burnUntil = now + 3000; t.burnBy = c.fo; t.burnAcc = t.burnAcc || 0;
    }
    if ((c && c.W >= THR.wet) || nat) { // standing in water: wet (and any fire on you goes out)
      if (!(t.wetUntil > now + 2000)) api.cast({ t: 'status', id: t.id, k: 'wet', ms: 4000 });
      t.wetUntil = now + 4000;
      if (t.burnUntil > now) { t.burnUntil = 0; api.cast({ t: 'status', id: t.id, k: 'burn', ms: 0 }); }
    }
    if (onIce(G, t.x, t.y, t.z)) t.slipUntil = now + 400; // on an icy square or an ice block
    if (!giant && now < (t.wetUntil || 0) && now < (t.chillUntil || 0) && now >= (t.frozenCd || 0)) { // wet AND chilled: frozen solid for a moment
      t.frozenUntil = now + (mob ? 1600 : 1100); t.frozenCd = now + 5000;
      api.cast({ t: 'status', id: t.id, k: 'frozen', ms: t.frozenUntil - now });
      addIce(G, t.x, t.y + 0.5, t.z, 30, api);
    }
    // electrified water
    let zap = null;
    if (c && now < c.sh) zap = c.so;
    if (zap === null && nat) for (const s of E.natShock) if (Math.hypot(s.x - t.x, s.z - t.z) < s.r && Math.abs(s.y - t.y) < 2) { zap = s.owner; break; }
    if (zap !== null && api.hits(zap, t) && now >= (t.zapAt || 0)) {
      t.zapAt = now + 400;
      const amt = 7 * (now < (t.wetUntil || 0) ? 1.5 : 1);
      if (mob) api.hurtMob(t, zap, amt, -12); else api.damage(t, zap, amt, -12);
    }
  };
  for (const e of G.ents.values()) each(e, false);
  for (const m of G.mobs) each(m, true);
}

// tell everyone which squares changed (and little events: steam, splashes, zaps)
function send(G, api) {
  const E = G.elem, out = [];
  for (const c of E.cells.values()) {
    const s = [q5(c.F), q5(c.W), q5(c.I), Date.now() < c.sh ? 1 : 0];
    if (!E.full && c.sent && c.sent[0] === s[0] && c.sent[1] === s[1] && c.sent[2] === s[2] && c.sent[3] === s[3]) continue;
    c.sent = s;
    out.push([c.k, r1(c.x), r1(c.y), r1(c.z), ...s]);
  }
  const gone = E.gone || [];
  if (!out.length && !gone.length && !E.ev.length) return;
  api.cast({ t: 'elem', c: out, rm: gone, ev: E.ev.slice(0, 40), full: E.full || undefined });
  E.gone = []; E.ev = []; E.full = false;
}
// everything as it is now (for someone who just joined)
export function elemState(G) {
  const E = G.elem; if (!E) return null;
  return { t: 'elem', full: true, c: [...E.cells.values()].map(c => [c.k, r1(c.x), r1(c.y), r1(c.z), q5(c.F), q5(c.W), q5(c.I), Date.now() < c.sh ? 1 : 0]), rm: [], ev: [] };
}
