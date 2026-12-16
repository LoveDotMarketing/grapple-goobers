// Breaking the map. Almost everything can be blown apart:
//   carve(G, box)          cut a hole (explosions, giants, digging)
//   chip(G, x, y, z, dmg)  bullets wear a spot down until a chunk breaks off
// When something loses everything that held it up (a tower with its legs shot away), it falls down,
// lands as a pile of rubble and squashes whatever is underneath.
// Never broken: platforms that collectibles stand on, the little column of ground under a collectible on a street,
// and bedrock. Things that float on purpose (sky pads) are "anchored" and stay up.
// Changes are collected and sent to everyone once a tick: { t: 'carve', from, rm, add, fall, fx }.
import { subtract, overlaps } from '../shared/carve.js';
import { F_DECO, F_GLOW, F_GONE, F_SAFE, F_GROUND, F_RUBBLE, F_ANCHOR, F_ICE, F_WOOD } from '../shared/physics.js';
import { WOOD_COLORS } from '../shared/mapgen.js';

const TOUCH = 0.04;          // boxes this close count as touching (holding each other up)
const SEARCH = 1800;         // a structure bigger than this many boxes is assumed to be standing
const MAX_BOXES = 12000;     // after this many boxes, little bits are not kept
const CHIP = 1;              // bullets wear down 1 m cubes
const FALL_G = 24;           // how fast falling bits drop (a bit faster than real, it looks better)
const r2 = v => Math.round(v * 100) / 100;
const vol = b => (b.x1 - b.x0) * (b.y1 - b.y0) * (b.z1 - b.z0);

// Set up for a new round (after G.map and G.world exist). spots = where collectibles are: [{ x, y, z }]
export function initDestruct(G, spots) {
  const B = G.map.boxes, W = G.world;
  const D = G.dest = { zones: [], chips: new Map(), deco: [], out: newOut(), later: [], boxesAt: B.length, scars: [] };
  B.forEach((b, i) => { if ((b.f & F_DECO) && !(b.f & F_GONE)) D.deco.push(i); else if (WOOD_COLORS.has(b.c) && !(b.f & F_DECO)) b.f |= F_WOOD; }); // wood burns
  // protect what collectibles stand on: a small platform is safe as a whole; on a big slab (the street, a roof)
  // only a column under the collectible is
  for (const p of spots) {
    const h = W.raycast(p.x, p.y + 0.3, p.z, 0, -1, 0, 60);
    const i = h && h.s >= 0 ? W.idx[h.s] : -1, b = B[i];
    if (b && !(b.f & F_GROUND) && Math.max(b.x1 - b.x0, b.z1 - b.z0) <= 14) b.f |= F_SAFE;
    else D.zones.push({ x0: p.x - 1.3, y0: W.bed - 1, z0: p.z - 1.3, x1: p.x + 1.3, y1: p.y + 0.2, z1: p.z + 1.3 });
  }
  // anything that is not connected to the ground floats on purpose: it stays where it is
  const seen = new Uint8Array(W.n), q = [];
  for (let s = 0; s < W.n; s++) if (rooted(G, B[W.idx[s]])) { seen[s] = 1; q.push(s); }
  while (q.length) {
    const s = q.pop();
    for (const t of near(W, s)) if (!seen[t]) { seen[t] = 1; q.push(t); }
  }
  for (let s = 0; s < W.n; s++) if (!seen[s]) B[W.idx[s]].f |= F_ANCHOR;
}
const newOut = () => ({ rm: [], add: [], fall: [], fx: [], area: [] }); // area: where walking changed (for the path-finding grid)
// stands on bedrock (or the flat ground of an old map), or is made to stay up
const rooted = (G, b) => b.y0 <= G.world.bed + 0.02 || (b.f & (F_SAFE | F_ANCHOR));
// the solid boxes touching slot s
function near(W, s) {
  const b = W.bx, o = s * 6;
  return W.boxesIn(b[o] - TOUCH, b[o + 1] - TOUCH, b[o + 2] - TOUCH, b[o + 3] + TOUCH, b[o + 4] + TOUCH, b[o + 5] + TOUCH).filter(t => t !== s);
}

// Cut box c ({ x0, y0, z0, x1, y1, z1 }) out of the map. opt: { color: dust colour, noFall: skip the collapse check,
// noScar: do not remember it (scars are what frost can patch back up with ice; see patchScars) }
// Returns how many boxes were changed.
let badCarveAt = 0;
export function carve(G, c, opt = {}) {
  const D = G.dest, W = G.world, B = G.map.boxes;
  if (!D) return 0;
  // a cut with a broken number would make map pieces with broken corners (and anyone touching one gets a broken position)
  if (!Number.isFinite(c.x0 + c.y0 + c.z0 + c.x1 + c.y1 + c.z1)) {
    const now = Date.now(); if (now - badCarveAt > 10000) { badCarveAt = now; console.error('bad carve refused', JSON.stringify(c), new Error().stack.split('\n').slice(2, 7).join(' | ')); }
    return 0;
  }
  // the protected columns are left alone
  let cuts = [c];
  for (const z of D.zones) if (overlaps(c, z)) cuts = cuts.flatMap(k => overlaps(k, z) ? subtract(k, z, true) : [k]);
  if (!cuts.length) return 0;
  const hitS = W.boxesIn(c.x0, c.y0, c.z0, c.x1, c.y1, c.z1);
  const hit = hitS.map(s => W.idx[s]);
  for (const i of D.deco) if (!(B[i].f & F_GONE) && overlaps(B[i], c)) hit.push(i);
  let n = 0, col = null;
  const fresh = [], scar = [];
  const crowded = B.length > MAX_BOXES;
  for (const i of hit) {
    const b = B[i];
    if (!b || (b.f & (F_GONE | F_SAFE)) || !cuts.some(k => overlaps(b, k))) continue;
    let pieces = [b];
    for (const k of cuts) pieces = pieces.flatMap(p => overlaps(p, k) ? subtract(p, k) : [p]);
    if (!opt.noScar && !(b.f & (F_DECO | F_ICE))) for (const k of cuts) { // what was blown away, for frost to fill in later
      const x0 = Math.max(b.x0, k.x0), y0 = Math.max(b.y0, k.y0), z0 = Math.max(b.z0, k.z0), x1 = Math.min(b.x1, k.x1), y1 = Math.min(b.y1, k.y1), z1 = Math.min(b.z1, k.z1);
      if (x1 - x0 > 0.2 && y1 - y0 > 0.2 && z1 - z0 > 0.2 && scar.length < 16) scar.push({ x0, y0, z0, x1, y1, z1 });
    }
    remove(G, i);
    if (col === null && !(b.f & F_DECO)) col = b.c;
    for (const p of pieces) {
      if (crowded && vol(p) < 0.6) continue;
      p.f &= ~F_GONE;
      fresh.push(addBox(G, p));
    }
    n++;
  }
  if (!n) return 0;
  const cx = (c.x0 + c.x1) / 2, cy = (c.y0 + c.y1) / 2, cz = (c.z0 + c.z1) / 2;
  if (scar.length) { D.scars.push({ x: cx, y: cy, z: cz, r: Math.max(c.x1 - c.x0, c.z1 - c.z0) / 2 + 1, at: Date.now(), parts: scar }); if (D.scars.length > 200) D.scars.shift(); }
  D.out.area.push([c.x0, c.z0, c.x1, c.z1]);
  D.out.fx.push([r2(cx), r2(cy), r2(cz), r2(Math.min(4, Math.max(c.x1 - c.x0, c.y1 - c.y0) / 2)), opt.color || col || 0x888888]);
  if (!opt.noFall) settle(G, fresh, c);
  return n;
}
// a hole the shape of an explosion: wide and a bit flat, with a deeper middle. r = half the width in metres
export function crater(G, x, y, z, r, opt = {}) {
  if (!(r > 0.2)) return 0;
  let n = carve(G, { x0: x - r, y0: y - r * 0.55, z0: z - r, x1: x + r, y1: y + r * 0.8, z1: z + r }, { ...opt, noFall: true });
  const k = r * 0.6;
  n += carve(G, { x0: x - k, y0: y - r, z0: z - k, x1: x + k, y1: y + r, z1: z + k }, { ...opt, noFall: true });
  if (n) settle(G, null, { x0: x - r, y0: y - r, z0: z - r, x1: x + r, y1: y + r, z1: z + r });
  return n;
}

// A bullet hit the map at (x, y, z). Every 1 m block keeps count; when it has taken enough, it breaks.
// Returns true if a chunk broke off.
export function chip(G, x, y, z, dmg) {
  const D = G.dest, W = G.world, B = G.map.boxes;
  if (!D || !(dmg > 0) || !Number.isFinite(x + y + z)) return false;
  const s = W.hitBox(x - 0.04, y - 0.04, z - 0.04, x + 0.04, y + 0.04, z + 0.04);
  if (s < 0) return false;
  const b = B[W.idx[s]];
  if (!b || (b.f & F_SAFE)) return false;
  const kx = Math.floor(x / CHIP), ky = Math.floor(y / CHIP), kz = Math.floor(z / CHIP), key = kx + ',' + ky + ',' + kz;
  const need = b.f & F_GROUND ? 170 : b.f & (F_RUBBLE | F_ICE) ? 35 : b.f & F_WOOD ? 45 : 75;
  const got = (D.chips.get(key) || 0) + dmg;
  if (got < need) { D.chips.set(key, got); if (D.chips.size > 6000) D.chips.delete(D.chips.keys().next().value); return false; }
  D.chips.delete(key);
  return carve(G, { x0: kx * CHIP - 0.01, y0: ky * CHIP - 0.01, z0: kz * CHIP - 0.01, x1: (kx + 1) * CHIP + 0.01, y1: (ky + 1) * CHIP + 0.01, z1: (kz + 1) * CHIP + 0.01 }) > 0;
}

// Everything solid touching the volume v that has nothing holding it up any more falls down.
// fresh = new bits to check as well (or null)
function settle(G, fresh, v) {
  const W = G.world, B = G.map.boxes;
  const start = W.boxesIn(v.x0 - 0.6, v.y0 - 0.6, v.z0 - 0.6, v.x1 + 0.6, v.y1 + 0.6, v.z1 + 0.6);
  if (fresh) for (const i of fresh) { const s = W.slot[i]; if (s >= 0) start.push(s); }
  const ok = new Set();
  for (const s0 of start) {
    if (ok.has(s0) || W.bx[s0 * 6 + 4] < -9000) continue;
    // Depth first, lowest piece first: whatever holds a piece up is nearly always below it, so this reaches the ground in a
    // few steps instead of searching the whole building outwards (this check was the server's biggest cost in a busy final)
    const comp = [s0], seen = new Set([s0]), stack = [s0];
    let held = false;
    while (stack.length) {
      const s = stack.pop();
      if (ok.has(s) || rooted(G, B[W.idx[s]]) || comp.length > SEARCH) { held = true; break; }
      const nb = near(W, s).filter(t => !seen.has(t));
      nb.sort((p, q) => W.bx[q * 6 + 1] - W.bx[p * 6 + 1]); // highest first on the stack, so the lowest is taken next
      for (const t of nb) { seen.add(t); comp.push(t); stack.push(t); }
    }
    if (held) { for (const s of comp) ok.add(s); continue; }
    collapse(G, comp);
  }
}

// a bunch of boxes (slots) with nothing under them: they drop as one piece and land as rubble
function collapse(G, comp) {
  const W = G.world, B = G.map.boxes, D = G.dest;
  const idx = comp.map(s => W.idx[s]);
  for (const i of idx) W.removeBox(i);
  let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9, vsum = 0;
  for (const i of idx) { const b = B[i]; x0 = Math.min(x0, b.x0); y0 = Math.min(y0, b.y0); z0 = Math.min(z0, b.z0); x1 = Math.max(x1, b.x1); y1 = Math.max(y1, b.y1); z1 = Math.max(z1, b.z1); vsum += vol(b); }
  // how far it drops: until its lowest point would touch something
  let drop = 1e9;
  const big = idx.slice().sort((a, b) => vol(B[b]) - vol(B[a])).slice(0, 24);
  for (const i of big) {
    const b = B[i];
    for (const [px, pz] of [[(b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2], [b.x0 + 0.1, b.z0 + 0.1], [b.x1 - 0.1, b.z1 - 0.1]]) {
      const h = W.raycast(px, b.y0 - 0.01, pz, 0, -1, 0, 200);
      const land = h ? h.y : W.groundH(px, pz);
      drop = Math.min(drop, b.y0 - land);
    }
  }
  drop = Math.max(0, Math.min(drop, y0 - W.bed));
  // decorations stuck to it go with it
  const all = idx.slice();
  for (const i of D.deco) {
    const d = B[i];
    if ((d.f & F_GONE) || d.x1 < x0 - TOUCH || d.x0 > x1 + TOUCH || d.y1 < y0 - TOUCH || d.y0 > y1 + TOUCH || d.z1 < z0 - TOUCH || d.z0 > z1 + TOUCH) continue;
    if (idx.some(j => { const b = B[j]; return d.x1 >= b.x0 - TOUCH && d.x0 <= b.x1 + TOUCH && d.y1 >= b.y0 - TOUCH && d.y0 <= b.y1 + TOUCH && d.z1 >= b.z0 - TOUCH && d.z0 <= b.z1 + TOUCH; })) { d.f |= F_GONE; all.push(i); }
  }
  for (const i of all) D.out.rm.push(i);
  D.out.area.push([x0, z0, x1, z1]);
  const ms = Math.round(Math.sqrt(2 * Math.max(0.05, drop) / FALL_G) * 1000);
  D.out.fall.push({ i: all, d: r2(drop), ms });
  D.later.push({ at: Date.now() + ms, x0, z0, x1, z1, yTop: y1 - drop, yBot: y0 - drop, vsum, big: big.map(i => B[i]) });
}

// Frost patches up recent damage near (x, y, z): what explosions blew away comes back as ice (walkable; it melts later).
// Only the bits nobody is standing in and nothing else has filled. Returns the indices of the new ice boxes.
const SCAR_MS = 150000;
export function patchScars(G, x, y, z, r, api, max = 12) {
  const D = G.dest, W = G.world, now = Date.now(), made = [];
  if (!D) return made;
  for (let k = D.scars.length - 1; k >= 0 && made.length < max; k--) {
    const s = D.scars[k];
    if (now - s.at > SCAR_MS) { D.scars.splice(k, 1); continue; }
    if (Math.hypot(s.x - x, s.z - z) > r + s.r || Math.abs(s.y - y) > r + s.r) continue;
    D.scars.splice(k, 1);
    for (const p of s.parts) {
      if (made.length >= max) break;
      if (W.hitBox(p.x0 + 0.05, p.y0 + 0.05, p.z0 + 0.05, p.x1 - 0.05, p.y1 - 0.05, p.z1 - 0.05) >= 0) continue; // something is there already
      if (api.occupied(p)) continue; // never freeze somebody inside
      const ice = { x0: r2(p.x0), y0: r2(p.y0), z0: r2(p.z0), x1: r2(p.x1), y1: r2(p.y1), z1: r2(p.z1), c: ICE_C, f: F_ICE };
      made.push(addBox(G, ice));
      D.out.area.push([ice.x0, ice.z0, ice.x1, ice.z1]);
    }
  }
  if (made.length) D.out.fx.push([r2(x), r2(y), r2(z), r2(Math.min(4, r)), ICE_C]);
  return made;
}
export const ICE_C = 0xb8ecff;
// take a box out of the map on purpose (melted ice, burnt-up wood): like a carve of exactly that box, with no scar
export function removeWhole(G, i) {
  const b = G.map.boxes[i];
  if (!b || (b.f & F_GONE)) return false;
  return carve(G, { x0: b.x0, y0: b.y0, z0: b.z0, x1: b.x1, y1: b.y1, z1: b.z1 }, { noScar: true, color: b.c }) > 0; // (exactly its size: neighbours only touching it are left alone)
}
// remove map box i (solid or decoration) and note it for the next update
function remove(G, i) {
  const B = G.map.boxes;
  if (B[i].f & F_DECO) B[i].f |= F_GONE; else G.world.removeBox(i);
  G.dest.out.rm.push(i);
}
// add a new box to the map; returns its index
function addBox(G, b) {
  const B = G.map.boxes, i = B.length;
  B.push(b); G.world.addBox(i);
  if (b.f & F_DECO) G.dest.deco.push(i);
  G.dest.out.add.push(i);
  return i;
}

// Keep the path-finding grid up to date: a few changed tiles per tick (so a giant flattening a street never stalls the server)
const NAV_TILE = 8;
export function navTick(G, budget = 12) {
  const T = G.navTiles;
  if (!T || !T.size || !G.nav) return;
  for (const k of T) {
    T.delete(k);
    const [tx, tz] = k.split(',').map(Number);
    G.nav.update(tx * NAV_TILE, tz * NAV_TILE, (tx + 1) * NAV_TILE, (tz + 1) * NAV_TILE);
    if (--budget <= 0) break;
  }
}
// Once a tick: falling things that have landed squash what is under them and leave rubble; then tell everyone.
// api: { cast, crush(x0, z0, x1, z1, yBot, yTop, dmg) }
export function flushDestruct(G, now, api) {
  const D = G.dest;
  if (!D) return;
  for (let k = D.later.length - 1; k >= 0; k--) {
    const L = D.later[k];
    if (now < L.at) continue;
    D.later.splice(k, 1);
    land(G, L, api);
  }
  const o = D.out;
  if (!o.rm.length && !o.add.length && !o.fx.length) return;
  const B = G.map.boxes;
  const from = o.add.length ? o.add[0] : B.length;
  // the walking grid needs to know where things changed: in tiles of NAV_TILE metres, worked through a few per tick (see navTick)
  const T = G.navTiles || (G.navTiles = new Set());
  for (const [x0, z0, x1, z1] of o.area) {
    for (let tx = Math.floor(x0 / NAV_TILE); tx <= Math.floor(x1 / NAV_TILE); tx++) for (let tz = Math.floor(z0 / NAV_TILE); tz <= Math.floor(z1 / NAV_TILE); tz++) T.add(tx + ',' + tz);
  }
  api.cast({ t: 'carve', from, rm: o.rm, add: o.add.map(i => { const b = B[i]; return [b.x0, b.y0, b.z0, b.x1, b.y1, b.z1, b.c, b.f]; }), fall: o.fall, fx: o.fx });
  D.out = newOut();
}
// something that fell has hit the ground
function land(G, L, api) {
  const W = G.world;
  const dmg = Math.min(90, 25 + L.vsum * 1.5); // the bigger it is, the more it hurts
  api.crush(L.x0 - 0.3, L.z0 - 0.3, L.x1 + 0.3, L.z1 + 0.3, L.yBot - 0.5, L.yTop, dmg);
  // a pile of rubble: flattened copies of the biggest bits, where they came down
  let made = 0;
  for (const b of L.big) {
    if (made >= 8) break;
    const w = Math.min(6, (b.x1 - b.x0) * 0.8), d = Math.min(6, (b.z1 - b.z0) * 0.8);
    if (w < 0.5 || d < 0.5) continue;
    const cx = (b.x0 + b.x1) / 2 + (Math.random() - 0.5) * 0.8, cz = (b.z0 + b.z1) / 2 + (Math.random() - 0.5) * 0.8;
    const floor = W.floorAt(cx, L.yTop + 1, cz), h = Math.min(1.3, Math.max(0.35, (b.y1 - b.y0) * 0.3));
    const r = { x0: cx - w / 2, y0: floor, z0: cz - d / 2, x1: cx + w / 2, y1: floor + h, z1: cz + d / 2 };
    if (W.hitBox(r.x0 + 0.05, r.y0 + 0.05, r.z0 + 0.05, r.x1 - 0.05, r.y1, r.z1 - 0.05) >= 0) continue; // something is already there
    if (api.occupied(r)) continue; // never drop rubble on top of somebody
    const rb = { x0: r2(r.x0), y0: r2(r.y0), z0: r2(r.z0), x1: r2(r.x1), y1: r2(r.y1), z1: r2(r.z1), c: shade(b.c, 0.78), f: F_RUBBLE };
    addBox(G, rb); made++; G.dest.out.area.push([rb.x0, rb.z0, rb.x1, rb.z1]);
  }
  G.dest.out.fx.push([r2((L.x0 + L.x1) / 2), r2(L.yBot + 0.5), r2((L.z0 + L.z1) / 2), r2(Math.min(8, Math.max(L.x1 - L.x0, L.z1 - L.z0) / 2)), 0xb0a090]);
}
const shade = (c, k) => {
  const r = Math.min(255, Math.round(((c >> 16) & 255) * k)), g = Math.min(255, Math.round(((c >> 8) & 255) * k)), b = Math.min(255, Math.round((c & 255) * k));
  return (r << 16) | (g << 8) | b;
};
