// Rogue-like "powers": WHEN something happens, DO something flashy. They are written to feed each other:
// hits start fires and lightning, bonks set off fireworks, fireworks bonk more things, and so on.
// Everything here runs on the server. The browser only gets short messages to draw the show.
import { POWERS, powCount, powMul, bodyStats, lv, srcMul, augCount } from '../shared/rogue.js';
import * as Elem from './elements.js';
import { hurtMob } from './monsters.js';

const POW_W = -6;             // "gun number" used for damage done by a power (so it cannot trigger hit powers again)
const r1 = v => Math.round(v * 10) / 10;
export const lvl = (e, k) => {       // how many copies of power k this Goober has (some classes come with one built in)
  const b = e.rg; if (!b) return 0;
  return powCount(b, k) + (k === 'burn' ? lv(b, 'pyro', 0, 1, 2) : k === 'showoff' ? lv(b, 'wizard', 0, 1, 2) : k === 'soul' ? lv(b, 'reaper', 0, 1, 2) : 0);
};
const mul = (e, k) => powMul(e.rg, k) * bodyStats(e.rg).dmg * srcMul(e.rg, 'pow');
const dur = e => lv(e.rg, 'pyro', 1, 1.5, 2);
// the floor under a point: the first solid thing below it (a roof, a platform), or the ground
const floorUnder = (G, x, y, z) => { const h = G.world.raycast(x, y + 0.4, z, 0, -1, 0, 60); return h ? h.y : G.world.groundH(x, z); };
const isFoe = (G, e, t) => t !== e && t.alive && (t.mob || G.mode === 'pvp' || G.ffa); // may e's powers hurt t?
const mid = t => t.y + (t.mob ? t.h * 0.5 : 0.9);
function foesNear(G, e, x, y, z, R, out = []) {
  for (const t of G.ents.values()) if (isFoe(G, e, t) && Math.hypot(t.x - x, mid(t) - y, t.z - z) < R) out.push(t);
  for (const t of G.mobs) if (t.alive && Math.hypot(t.x - x, mid(t) - y, t.z - z) < R + (t.r || 0)) out.push(t);
  return out;
}
// damage done by a power. Chilled targets take a quarter more.
function pdmg(G, api, e, t, amt, now) {
  if (!t.alive) return;
  if (now < (t.chillUntil || 0)) amt *= 1.25;
  if (t.mob) hurtMob(G, t, e.id, amt, POW_W, api); else api.damage(t, e.id, amt, POW_W);
}
function blast(G, api, e, x, y, z, R, dmg, now, c) {
  api.cast({ t: 'pboom', x: r1(x), y: r1(y), z: r1(z), r: r1(R), c });
  if (c !== 5) Elem.blastElements(G, x, y, z, R); // power blasts throw water about and shatter ice too
  if (c === 1) for (let k = 0; k < 3; k++) { const a = Math.random() * 6.28, d = Math.random() * R * 0.6; Elem.addFire(G, x + Math.cos(a) * d, y, z + Math.sin(a) * d, 30, e.id); } // Fireworks: burning embers rain down
  // power blasts break the map too. One centred on its owner (Show-off, Phoenix) clears the walls around them but keeps their floor.
  if (api.hole && c !== 5) api.hole(x, y, z, c === 2 ? 0.9 : Math.min(3.2, R * (c === 4 ? 0.34 : 0.3)), c === 3 && Math.hypot(e.x - x, e.z - z) < 0.3 && Math.abs(e.y + 0.9 - y) < 0.3, e.id);
  for (const t of foesNear(G, e, x, y, z, R)) {
    const d = Math.hypot(t.x - x, mid(t) - y, t.z - z);
    pdmg(G, api, e, t, Math.max(6, dmg * Math.pow(Math.max(0, 1 - d / (R + (t.r || 0))), 0.7)), now);
  }
}
function setBurn(G, api, e, t, dps, now) {
  Elem.addFire(G, t.x, t.y + 0.3, t.z, 26 * Elem.elemK(e), e.id); // fire lands where they stand (it stays and spreads on wood)
  if (now < (t.wetUntil || 0)) return; // wet: will not catch fire
  const until = now + 3000 * dur(e);
  if (!(t.burnUntil > now) || dps >= (t.burnDps || 0)) { t.burnDps = dps; t.burnBy = e.id; }
  if (!(t.burnUntil > now + 2000)) api.cast({ t: 'status', id: t.id, k: 'burn', ms: until - now });
  t.burnUntil = until; t.burnAcc = t.burnAcc || 0;
}
function setChill(G, api, e, t, ms, now) {
  Elem.addIce(G, t.x, t.y + 0.3, t.z, 30 * Elem.elemK(e), api); // and the floor under them ices over (enough ice patches up damage nearby)
  if (!(t.chillUntil > now + 1000)) api.cast({ t: 'status', id: t.id, k: 'chill', ms });
  t.chillUntil = now + ms;
}

// Damage sources. A gun hit is its gun number (0 and up); these are the others.
export const RAM_W = -15, ABIL_W = -20;
export const srcOf = w => w >= 0 ? 'gun' : w === RAM_W ? 'ram' : w === ABIL_W ? 'abil' : null;
// How much harder this Goober's guns, rams and abilities hit right now (Double Trouble, Momentum, Last Laugh, Soul Jar,
// Dragon Hoard; Holstered). They used to count for guns only, which left builds without guns nothing to grow into.
export function outMul(e, src = 'gun') {
  const b = e.rg; if (!b) return 1;
  let m = (b.myth === 'twin' ? 2 : 1) * (src === 'gun' ? 1 : srcMul(b, src)), n; // Double Trouble (mythic), Holstered (a gun's share is already in gunFor)
  if ((n = lvl(e, 'momentum'))) m *= 1 + Math.min(1, (e.spd || 0) / 22) * (0.5 + 0.25 * (n - 1)) * lv(b, 'speedster', 1, 2, 3);
  if ((n = lvl(e, 'berserk'))) m *= 1 + (1 - Math.max(0, Math.min(1, e.hp / bodyStats(b).maxHp))) * (0.6 + 0.3 * (n - 1));
  if (lvl(e, 'soul')) m *= 1 + 0.05 * (e.souls || 0);
  if ((n = lvl(e, 'hoard'))) m *= 1 + Math.min(0.6 + 0.3 * (n - 1), b.gold / 25 * 0.01 * n);
  return m;
}
export const gunMul = e => outMul(e, 'gun');
export const soulCap = e => (8 + 4 * Math.max(0, lvl(e, 'soul') - 1)) * lv(e.rg, 'reaper', 1, 2, 3);
// what everyone else needs to know to draw this Goober's powers
export const showOf = e => e.rg ? [e.id, lvl(e, 'orbit'), lvl(e, 'static') ? r1(3 + lvl(e, 'static')) : 0, lvl(e, 'soul') ? (e.souls || 0) : 0, [(e.rg.cls || '') + (e.rg.clsUp ? '+' : ''), ...(e.rg.xcls || [])].filter(Boolean).join(','), Math.round(outMul(e, augCount(e.rg, 'holster') ? 'ram' : 'gun') * 100), e.rg.god || 0] : [e.id, 0, 0, 0, ''];
export const showMsg = G => ({ t: 'show', l: [...G.ents.values()].map(showOf) });

// e hit t with a gun, a ram or an ability (w, see srcOf) for amt. Returns extra damage to add to this hit (Lucky Seven).
export function onHit(G, api, e, t, amt, now, w) {
  const b = e.rg; if (!b) return 0;
  let extra = 0, n;
  // this gun's own tier 2 and tier 3 modifiers (w is a gun number; rams and abilities have none)
  const gm = (w >= 0 && b.gmods && b.gmods[w]) || [];
  if (gm.length) {
    if (gm.includes('p_mark')) { if (!(t.markUntil > now + 1500)) api.cast({ t: 'status', id: t.id, k: 'mark', ms: 3000 }); t.markUntil = now + 3000; }
    if (gm.includes('p_golden')) { const giant = t.mob && t.horde === undefined && !t.mini; if (giant) extra += amt * 2; else if (t.hp - amt < (t.maxHp || bodyStats(t.rg).maxHp) * 0.4) { extra += t.hp; api.cast({ t: 'pboom', x: r1(t.x), y: r1(mid(t)), z: r1(t.z), r: 2.6, c: 5 }); } }
    if (gm.includes('s_fire')) setBurn(G, api, e, t, 10 * bodyStats(b).dmg, now);
    if (gm.includes('b_chill')) setChill(G, api, e, t, 2500, now);
    if (gm.includes('s_storm') && now - (t.shardAt || 0) > 200) { t.shardAt = now; const x = t.x, y = mid(t), z = t.z; (G.later = G.later || []).push({ at: now + 60, run: () => blast(G, api, e, x, y, z, 3.6, 38 * bodyStats(b).dmg, Date.now(), 4) }); }
    if (gm.includes('b_laser') && now - (e.arcAt || 0) > 90) {
      e.arcAt = now;
      const near = foesNear(G, e, t.x, mid(t), t.z, 10).filter(o => o !== t).sort((p, q) => Math.hypot(p.x - t.x, p.z - t.z) - Math.hypot(q.x - t.x, q.z - t.z)).slice(0, 3);
      if (near.length) { api.cast({ t: 'zap', p: [[r1(t.x), r1(mid(t)), r1(t.z)], ...near.map(o => [r1(o.x), r1(mid(o)), r1(o.z)])] }); for (const o of near) pdmg(G, api, e, o, 22 * bodyStats(b).dmg * Elem.zapped(G, o, e.id, api), now); }
      else { api.cast({ t: 'zap', p: [[r1(t.x), r1(mid(t) + 7), r1(t.z)], [r1(t.x), r1(mid(t)), r1(t.z)]] }); extra += 11 * bodyStats(b).dmg * Elem.zapped(G, t, e.id, api); } // a lone target takes the bolt itself, at half strength
    }
  }
  if (!b.pows.length && !b.cls) return extra;
  if ((n = lvl(e, 'burn'))) { if (powCount(b, 'burn') || Math.random() < 0.35) setBurn(G, api, e, t, (8 + 6 * (n - 1)) * mul(e, 'burn'), now); }
  if ((n = lvl(e, 'frost'))) setChill(G, api, e, t, (2500 + 1000 * (n - 1)) * dur(e), now);
  if ((n = lvl(e, 'chain')) && Math.random() < 0.25 && now - (e.chainAt || 0) > 150) {
    e.chainAt = now;
    const near = foesNear(G, e, t.x, mid(t), t.z, 9).filter(o => o !== t).sort((p, q) => Math.hypot(p.x - t.x, p.z - t.z) - Math.hypot(q.x - t.x, q.z - t.z)).slice(0, 1 + n);
    if (near.length) {
      api.cast({ t: 'zap', p: [[r1(t.x), r1(mid(t)), r1(t.z)], ...near.map(o => [r1(o.x), r1(mid(o)), r1(o.z)])] });
      for (const o of near) pdmg(G, api, e, o, (18 + 6 * (n - 1)) * mul(e, 'chain') * Elem.zapped(G, o, e.id, api), now); // (wet: +50%, and their puddle is electrified)
    } else { // nobody else to arc to: the bolt comes down on the target itself, at half strength (so the power is never a dud in a duel)
      api.cast({ t: 'zap', p: [[r1(t.x), r1(mid(t) + 7), r1(t.z)], [r1(t.x), r1(mid(t)), r1(t.z)]] });
      extra += (18 + 6 * (n - 1)) * mul(e, 'chain') * 0.5 * Elem.zapped(G, t, e.id, api);
    }
  }
  if ((n = lvl(e, 'seven'))) {
    e.hitN = (e.hitN || 0) + 1;
    if (e.hitN >= Math.max(3, 8 - n)) { e.hitN = 0; extra += amt * 2; api.cast({ t: 'pboom', x: r1(t.x), y: r1(mid(t)), z: r1(t.z), r: 2.2, c: 2 }); }
  }
  return extra;
}
// e bonked t (with anything, a power included)
export function onBonk(G, api, e, t, now) {
  const b = e.rg; if (!b) return;
  let n;
  if (b.myth === 'midas') api.heal(e, 10);
  const rc = augCount(b, 'recharge'); if (rc && api.cdr) api.cdr(e, 1500 * rc); // Recharge: abilities come back sooner
  if (b.myth === 'ghost') e.safeUntil = Math.max(e.safeUntil || 0, now + 1500);
  const rh = lv(b, 'reaper', 0, 15, 25); if (rh) api.heal(e, rh);
  if (lvl(e, 'soul') && (e.souls || 0) < soulCap(e)) { e.souls = (e.souls || 0) + 1; G.showDirty = true; }
  if (t.burnUntil > now && t.burnBy === e.id) for (const o of foesNear(G, e, t.x, mid(t), t.z, 5)) if (o !== t) setBurn(G, api, e, o, t.burnDps, now); // fire spreads
  if ((n = lvl(e, 'fireworks'))) {
    const x = t.x, y = mid(t), z = t.z, dmg = (45 + 20 * (n - 1)) * mul(e, 'fireworks'), R = 4.5 + 0.7 * (n - 1);
    (G.later = G.later || []).push({ at: now + 140, run: () => blast(G, api, e, x, y, z, R, dmg, Date.now(), 1) }); // a beat later, so chains ripple outwards
  }
}
export function onAbility(G, api, e, now) {
  const n = lvl(e, 'showoff');
  if (n) blast(G, api, e, e.x, e.y + 0.9, e.z, 5, (40 + 25 * (n - 1)) * (powCount(e.rg, 'showoff') ? 1 : 0.6) * mul(e, 'showoff'), now, 3);
}
export function onDeath(e) { if (e.souls) e.souls = 0; e.burnUntil = 0; e.chillUntil = 0; }

// Keep track of how fast a Goober is moving and falling (from where it was last time), for Momentum, Comet Trail and Meteor Landing.
export function track(G, api, e, now) {
  const t0 = e.trkAt || 0, dt = (now - t0) / 1000;
  if (dt < 0.03) return;
  if (dt < 0.5 && e.trkX !== undefined) {
    const sp = Math.hypot(e.x - e.trkX, e.z - e.trkZ) / dt, vy = (e.y - e.trkY) / dt;
    e.spd = (e.spd || 0) * 0.6 + Math.min(60, sp) * 0.4;
    if (vy < -3) e.fall = Math.max(e.fall || 0, -vy);
    else if (vy > -1.5 && e.fall > 0) { const f = e.fall; e.fall = 0; if (f > 13) onLand(G, api, e, f, now); }
  } else { e.spd = 0; e.fall = 0; }
  e.trkAt = now; e.trkX = e.x; e.trkY = e.y; e.trkZ = e.z;
}
function onLand(G, api, e, fall, now) {
  const n = lvl(e, 'meteor');
  if (!n || !e.alive || now - (e.metAt || 0) < 700) return;
  e.metAt = now;
  const k = Math.min(1, (fall - 13) / 22); // 13 m/s is a decent drop, 35 m/s is a huge one
  blast(G, api, e, e.x, e.y + 0.3, e.z, 4 + 5 * k, (30 + 90 * k) * (1 + 0.4 * (n - 1)) * mul(e, 'meteor'), now, 4);
}

// Things that happen all the time: fire and frost wearing on their victims, orbs, static fields, fire trails.
export function tick(G, api, dt, now) {
  if (G.later && G.later.length) { const due = G.later.filter(l => now >= l.at); if (due.length) { G.later = G.later.filter(l => now < l.at); for (const l of due) l.run(); } }
  const burnStep = t => {
    // chilled 35% slower; frozen solid (wet and chilled) gremlins stop dead and Goobers barely move; on ice gremlins stumble along
    t.slowK = (now < (t.chillUntil || 0) ? 0.65 : 1) * (now < (t.frozenUntil || 0) ? (t.mob ? 0 : 0.3) : 1) * (t.mob && now < (t.slipUntil || 0) ? 0.6 : 1);
    if (!(t.burnUntil > now) || !t.alive) return;
    t.burnAcc += t.burnDps * dt;
    if (t.burnAcc >= 3) { const by = G.ents.get(t.burnBy), a = t.burnAcc; t.burnAcc = 0; if (by) pdmg(G, api, by, t, a, now); else if (!t.mob) api.damage(t, t.burnBy, a, -7); } // -7: set alight by a gremlin
  };
  for (const t of G.ents.values()) burnStep(t);
  for (const t of G.mobs) burnStep(t);
  const slow = now - (G.powAt || 0) >= 100; // the area effects are checked ten times a second
  if (slow) G.powAt = now;
  for (const e of G.ents.values()) {
    if (!e.alive || !e.rg) continue;
    if (e.rg.myth === 'storm' && now - (e.stormAt || 0) > 4000) { // Storm Caller (mythic): lightning from the sky on the three nearest enemies
      e.stormAt = now;
      const near = foesNear(G, e, e.x, e.y + 1, e.z, 25).sort((p, q) => Math.hypot(p.x - e.x, p.z - e.z) - Math.hypot(q.x - e.x, q.z - e.z)).slice(0, 3);
      for (const o of near) { api.cast({ t: 'zap', p: [[r1(o.x), r1(o.y + 26), r1(o.z)], [r1(o.x), r1(mid(o)), r1(o.z)]] }); pdmg(G, api, e, o, 45 * bodyStats(e.rg).dmg * Elem.zapped(G, o, e.id, api), now); if (api.hole) api.hole(o.x, o.y, o.z, 0.8, false, e.id); } // and a scorched pit where it strikes
    }
    if (!e.rg.pows.length && !e.rg.cls) continue;
    if (e.bot) track(G, api, e, now);
    let n;
    if (slow && (n = lvl(e, 'static'))) {
      // Saved up and dealt a few points at a time. Dealing it in tenths of a second lost every bonus to rounding
      // (25% more of 1 point is still 1 point), and let 1-point ticks ignore an Armoured gremlin's armour.
      for (const t of foesNear(G, e, e.x, e.y + 0.9, e.z, 3 + n)) {
        const acc = t.staticAcc || (t.staticAcc = {});
        acc[e.id] = (acc[e.id] || 0) + (10 + 5 * (n - 1)) * 0.1 * mul(e, 'static');
        if (acc[e.id] >= 4) { const a = acc[e.id]; acc[e.id] = 0; pdmg(G, api, e, t, a * Elem.zapped(G, t, e.id, api), now); }
      }
    }
    if (slow && (n = lvl(e, 'orbit'))) { // same sum as the browser uses to draw them
      const a0 = now / 1000 * 2.4;
      for (let i = 0; i < n; i++) {
        const a = a0 + i * Math.PI * 2 / n, ox = e.x + Math.cos(a) * 2.3, oz = e.z + Math.sin(a) * 2.3;
        for (const t of foesNear(G, e, ox, e.y + 1, oz, 1.1)) {
          t.orbHit = t.orbHit || {};
          if (now - (t.orbHit[e.id] || 0) < 450) continue;
          t.orbHit[e.id] = now; pdmg(G, api, e, t, 14 * mul(e, 'orbit'), now);
        }
      }
    }
    if (slow && (n = lvl(e, 'trail')) && (e.spd || 0) > 12 && now - (e.trailAt || 0) > 220) {
      e.trailAt = now;
      // The fire lands on whatever is BELOW the Goober. Before, it was left hanging in the air at the Goober's own height,
      // so a trail made while swinging on the grapple (the usual way to go this fast) burned nobody.
      Elem.addFire(G, e.x, floorUnder(G, e.x, e.y, e.z) + 0.3, e.z, (40 + 12 * (n - 1)) * Elem.elemK(e), e.id); // real fire, on the floor below
    }
  }
  // Black Hole grenades: drag enemies towards the middle, then go off
  if (G.holes && G.holes.length) {
    for (const h of G.holes) {
      const by = G.ents.get(h.by); if (!by) { h.until = 0; continue; }
      for (const t of foesNear(G, by, h.x, h.y, h.z, 11)) {
        if (!t.mob && !t.bot) continue; // people are pulled by their own browser (see the 'vortex' message)
        const dx = h.x - t.x, dz = h.z - t.z, d = Math.hypot(dx, dz);
        if (d > 0.6 && !(t.mob && t.horde === undefined && !t.mini)) { const st = Math.min(d, 7 * dt); t.x += dx / d * st; t.z += dz / d * st; if (t.bot) { t.vx = dx / d * 7; t.vz = dz / d * 7; } }
      }
      if (now >= h.until) blast(G, api, by, h.x, h.y, h.z, 8.5, h.dmg, now, 3);
    }
    G.holes = G.holes.filter(h => now < h.until);
  }
  // keep everyone's "gun damage bonus" readout fresh while anybody has a power that moves it about (speed, health, gold, bonks)
  if (slow && now - (G.showAt || 0) > 450) for (const e of G.ents.values()) if (e.rg && (e.rg.myth === 'twin' || e.rg.pows.some(k => k === 'momentum' || k === 'berserk' || k === 'soul' || k === 'hoard') || e.rg.cls === 'reaper' || (e.rg.xcls || []).includes('reaper'))) { G.showDirty = true; break; }
  if (G.showDirty && now - (G.showAt || 0) > 300) { G.showDirty = false; G.showAt = now; api.cast(showMsg(G)); }
}
// what a rocket or grenade with special modifiers does when it goes off. Returns true if the normal explosion should be skipped.
export function onBlast(G, api, p, now) {
  const gm = p.gm || [], e = G.ents.get(p.by);
  if (!gm.length || !e || !e.rg) return false;
  if (gm.includes('g_napalm')) for (let i = 0; i < 5; i++) {
    const a = i * 1.26, r = i ? 2.2 : 0, x = p.x + Math.cos(a) * r, z = p.z + Math.sin(a) * r, y = floorUnder(G, x, p.y + 0.6, z); // on the floor it went off on (a roof stays a roof)
    Elem.addFire(G, x, y + 0.3, z, 70 * Elem.elemK(e), e.id); // real fire: burns whoever walks in, catches wood, boils off water
  }
  if (gm.includes('g_hole')) { // no bang yet: open a black hole here
    (G.holes = G.holes || []).push({ x: p.x, y: p.y + 0.8, z: p.z, until: now + 2000, by: e.id, dmg: (p.dmg || 130) * 1.2 });
    api.cast({ t: 'vortex', x: r1(p.x), y: r1(p.y + 0.8), z: r1(p.z), ms: 2000, by: e.id });
    return true;
  }
  return false;
}
export function publicBlast(G, api, e, x, y, z, R, dmg, now, c) { blast(G, api, e, x, y, z, R, dmg, now, c); }
export function resetRound(G) { G.later = []; G.holes = []; for (const e of G.ents.values()) { e.souls = 0; e.burnUntil = 0; e.chillUntil = 0; e.hitN = 0; e.slowK = 1; } G.showDirty = true; }
