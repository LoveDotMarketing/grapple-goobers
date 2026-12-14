// Procedural map generator. Everything is built from axis-aligned boxes plus smooth hills.
// A map is a little city grid: roads and sidewalks around square plots, and every plot gets
// something different - houses, a warehouse with rafters, a tower, a hill, a park,
// a backrooms maze, or pure weirdness.
import { RNG } from './rng.js';
import { SIZES } from './constants.js';
import { subtractAll, overlaps } from './carve.js';

export const PLOT = 26, ROAD = 8, SLAB = 0.16, FLOOR = 0.2, STORY = 3.6, GEN_VERSION = 3;
// Underground (version 3 on): the ground is solid boxes you can blow up, down to bedrock at BED.
// Sewer tunnels run under every street: floor at TF, ceiling at TC, TW either side of the middle of the street.
export const BED = -10, TF = -6.4, TC = -2.2, TW = 2.2, ROOM_C = -2.6;
const F_GROUND = 16;

const THEMES = [
  { name: 'Candy Day', skyTop: 0x3f9dff, skyBot: 0xcfeaff, road: 0x5b6170, line: 0xffe066, walk: 0xd9d4c8, grass: 0x6fd36b, hill: 0x58c257, floor: 0xc9a27a,
    walls: [0xff7a7a, 0xffc857, 0x7ad3ff, 0xb693ff, 0xff9ad5, 0x8be0a4], trim: 0xf7f3e8, roof: 0x6a4c93, dark: 0x3d405b, leaf: [0x2fa84f, 0x49c46a, 0xff8fc7], sun: 2.2, amb: 1.25 },
  { name: 'Sunset Sherbet', skyTop: 0x5b3fa8, skyBot: 0xffb07a, road: 0x5a4d5e, line: 0xfff1c1, walk: 0xe7cdb5, grass: 0xc9b25b, hill: 0xd98f4e, floor: 0xb98b6b,
    walls: [0xff6b6b, 0xffa94d, 0xf783ac, 0x9775fa, 0xffd43b, 0xe8590c], trim: 0xfff4e6, roof: 0x862e9c, dark: 0x4a2c4f, leaf: [0xe8590c, 0xf59f00, 0x94d82d], sun: 2.0, amb: 1.15 },
  { name: 'Minty Morning', skyTop: 0x38b2ac, skyBot: 0xe6fffa, road: 0x4f6367, line: 0xffffff, walk: 0xdfe7e2, grass: 0x8fd694, hill: 0x6cc5a0, floor: 0xbfa98a,
    walls: [0x7ae7c7, 0x75bba7, 0xffd6a5, 0xa0c4ff, 0xfdffb6, 0xffadad], trim: 0xffffff, roof: 0x2a6f6f, dark: 0x2f4858, leaf: [0x3a9d6e, 0x7bd389, 0xb5e48c], sun: 2.1, amb: 1.25 },
  { name: 'Midnight Neon', skyTop: 0x070b24, skyBot: 0x3b2a78, road: 0x23263a, line: 0x00e5ff, walk: 0x4a4e69, grass: 0x2d6a4f, hill: 0x24806a, floor: 0x5c5470,
    walls: [0xff2e97, 0x00d9ff, 0xf9f871, 0x9d4edd, 0x06d6a0, 0xff7b00], trim: 0xc8c6ff, roof: 0x240046, dark: 0x16182d, leaf: [0x06d6a0, 0x9d4edd, 0x00d9ff], sun: 1.3, amb: 1.2 },
  { name: 'Beige Dimension', skyTop: 0xbfae62, skyBot: 0xf4ecc0, road: 0x8a8266, line: 0xfff8d6, walk: 0xd8cfa4, grass: 0xb5b06a, hill: 0xa3a05c, floor: 0xb39b5e,
    walls: [0xe6d37a, 0xd9c46a, 0xf0e08a, 0xa8c686, 0xe8b96a, 0xc9d6a3], trim: 0xf7f1d0, roof: 0x7d6f3a, dark: 0x5c5433, leaf: [0x8a9a3a, 0xa8b545, 0xcbbf52], sun: 1.9, amb: 1.3 },
];

const ADJ = ['Wobbly', 'Spicy', 'Soggy', 'Turbo', 'Sneaky', 'Cosmic', 'Crunchy', 'Bouncy', 'Grumpy', 'Sparkly', 'Mega', 'Wonky', 'Jiggly', 'Funky', 'Rowdy', 'Dizzy', 'Squishy', 'Fuzzy'];
const NOUN = ['Noodle', 'Pickle', 'Waffle', 'Banana', 'Goblin', 'Llama', 'Donut', 'Penguin', 'Taco', 'Muffin', 'Wizard', 'Potato', 'Nugget', 'Pigeon', 'Walrus', 'Biscuit', 'Meatball', 'Sock'];
const PLACE = ['Plaza', 'Town', 'Heights', 'Junction', 'Yard', 'District', 'Gardens', 'Depot', 'Block', 'Zone', 'Acres', 'Corner', 'Village', 'Station'];
const CRATES = [0xc68642, 0xb5651d, 0xd9a05b, 0x8d6e63];
const CARS = [0xff595e, 0xffca3a, 0x8ac926, 0x1982c4, 0x6a4c93, 0xff924c, 0xf15bb5];
const WOOD = 0x9c6b3f;
export const WOOD_COLORS = new Set([WOOD, ...CRATES]); // boxes in these colours are wood (crates, benches, posts): fire burns them
export const WATER_COLOR = 0x2bd9ff; // glowing see-through boxes in this colour are water (sewer channels, pools)

const shade = (c, k) => {
  const r = Math.min(255, Math.round(((c >> 16) & 255) * k)), g = Math.min(255, Math.round(((c >> 8) & 255) * k)), b = Math.min(255, Math.round((c & 255) * k));
  return (r << 16) | (g << 8) | b;
};

export function generateMap(seed, size) {
  seed = seed >>> 0;
  if (!SIZES[size]) size = 'medium';
  const R = new RNG(seed ^ 0x9e3779b9);
  const N = SIZES[size];
  const total = N * PLOT + (N + 1) * ROAD, half = total / 2;
  const T = R.pick(THEMES);
  const name = `${R.pick(ADJ)} ${R.pick(NOUN)} ${R.pick(PLACE)}`;
  const boxes = [], hills = [], props = [], spawns = [], gunSpots = [], boostSpots = [];
  const r3 = v => Math.round(v * 1000) / 1000;

  // f flags: 1 = decoration (no collision), 2 = glows (unlit)
  function B(x0, y0, z0, x1, y1, z1, c, f = 0) {
    if (x0 > x1) [x0, x1] = [x1, x0];
    if (y0 > y1) [y0, y1] = [y1, y0];
    if (z0 > z1) [z0, z1] = [z1, z0];
    if (x1 - x0 < 0.01 || y1 - y0 < 0.01 || z1 - z0 < 0.01) return;
    boxes.push({ x0: r3(x0), y0: r3(y0), z0: r3(z0), x1: r3(x1), y1: r3(y1), z1: r3(z1), c, f });
  }
  const hillH = (x, z) => {
    let h = 0;
    for (const hl of hills) {
      const dx = x - hl.x, dz = z - hl.z, d2 = (dx * dx + dz * dz) / (hl.r * hl.r);
      if (d2 < 1) { const k = 1 - d2, v = hl.h * k * k; if (v > h) h = v; }
    }
    return h;
  };
  const gun = (x, y, z, w) => gunSpots.push({ x: r3(x), y: r3(y), z: r3(z), w });
  const boost = (x, y, z) => boostSpots.push({ x: r3(x), y: r3(y), z: r3(z) });
  const addSpawn = (x, z) => spawns.push({ x: r3(x), y: 0.05, z: r3(z) });

  // A wall with door/window openings. axis 'x': runs along x at z=c0. axis 'z': runs along z at x=c0.
  // openings: { p: centre along the wall, w: width, b: bottom above y0, h: height }
  function wall(axis, a, b, c0, y0, y1, color, ops = [], t = 0.3) {
    const seg = (u0, u1, ya, yb) => {
      if (u1 - u0 < 0.02 || yb - ya < 0.02) return;
      if (axis === 'x') B(u0, ya, c0 - t / 2, u1, yb, c0 + t / 2, color);
      else B(c0 - t / 2, ya, u0, c0 + t / 2, yb, u1, color);
    };
    let cur = a;
    ops = ops.filter(o => o.p - o.w / 2 > a + 0.2 && o.p + o.w / 2 < b - 0.2).sort((p, q) => p.p - q.p);
    for (const o of ops) {
      const s = o.p - o.w / 2, e = o.p + o.w / 2;
      if (s < cur) continue;
      seg(cur, s, y0, y1);
      if (o.b > 0) seg(s, e, y0, y0 + o.b);
      seg(s, e, y0 + o.b + o.h, y1);
      cur = e;
    }
    seg(cur, b, y0, y1);
  }

  function slab(x0, z0, x1, z1, y0, y1, c, h) {
    if (!h) { B(x0, y0, z0, x1, y1, z1, c); return; }
    B(x0, y0, z0, h.x0, y1, z1, c);
    B(h.x1, y0, z0, x1, y1, z1, c);
    B(h.x0, y0, z0, h.x1, y1, h.z0, c);
    B(h.x0, y0, h.z1, h.x1, y1, z1, c);
  }

  // axis 'z': steps climb along z and span x in [a0,a1]. axis 'x': climb along x, span z in [a0,a1].
  function stairs(axis, a0, a1, s, dir, y0, H, c, solid = true) {
    const n = Math.ceil(H / 0.3), sh = H / n, sd = 0.45;
    for (let k = 0; k < n; k++) {
      const u0 = s + dir * k * sd, u1 = s + dir * (k + 1) * sd, top = y0 + (k + 1) * sh, bot = solid ? y0 : top - 0.25;
      if (axis === 'z') B(a0, bot, u0, a1, top, u1, c); else B(u0, bot, a0, u1, top, a1, c);
    }
    return s + dir * n * sd;
  }

  function openingsFor(a, b, door) {
    const L = b - a, ops = [], n = Math.max(1, Math.floor((L - 2.4) / 3.6)), gap = L / n;
    const di = door ? R.i(0, n - 1) : -1;
    for (let k = 0; k < n; k++) {
      const p = a + gap * (k + 0.5);
      if (k === di) ops.push({ p, w: 1.9, b: 0, h: 2.5 });
      else if (R.chance(0.8)) ops.push(R.chance(0.25) ? { p, w: 2.6, b: 0.5, h: 2.3 } : { p, w: 1.7, b: 0.95, h: 1.4 });
    }
    return ops;
  }

  // exposed roof beams (rafters) you can stand on or grapple to
  function beams(x0, z0, x1, z1, y0, y1, c) {
    if (x1 - x0 <= z1 - z0) {
      for (let z = z0 + 1.6; z < z1 - 1; z += 2.4) B(x0, y0, z - 0.15, x1, y1, z + 0.15, c);
      B((x0 + x1) / 2 - 0.15, y0, z0, (x0 + x1) / 2 + 0.15, y1, z1, c);
    } else {
      for (let x = x0 + 1.6; x < x1 - 1; x += 2.4) B(x - 0.15, y0, z0, x + 0.15, y1, z1, c);
      B(x0, y0, (z0 + z1) / 2 - 0.15, x1, y1, (z0 + z1) / 2 + 0.15, c);
    }
  }

  // a pitched roof made of stair-stepped strips, hollow inside so you can see up into it
  function steppedRoof(x0, z0, x1, z1, y, c, wc) {
    const alongZ = (x1 - x0) <= (z1 - z0);
    const a0 = alongZ ? x0 : z0, a1 = alongZ ? x1 : z1, b0 = alongZ ? z0 : x0, b1 = alongZ ? z1 : x1;
    const put = (u0, u1, v0, v1, ya, yb, col) => { if (alongZ) B(u0, ya, v0, u1, yb, v1, col); else B(v0, ya, u0, v1, yb, u1, col); };
    const sw = 1.3, sh = 0.7, o = 0.4;
    const m = Math.max(1, Math.floor((a1 - a0 + 2 * o) / 2 / sw));
    for (let k = 0; k < m; k++) {
      const l0 = a0 - o + k * sw, r1 = a1 + o - k * sw, ya = y + k * sh, yb = ya + sh;
      put(l0, l0 + sw + 0.05, b0 - o, b1 + o, ya, yb, c);
      put(r1 - sw - 0.05, r1, b0 - o, b1 + o, ya, yb, c);
      put(l0 + sw, r1 - sw, b0, b0 + 0.3, ya, yb, wc);
      put(l0 + sw, r1 - sw, b1 - 0.3, b1, ya, yb, wc);
    }
    const l = a0 - o + m * sw, r = a1 + o - m * sw;
    if (r - l > 0.02) put(l - 0.05, r + 0.05, b0 - o, b1 + o, y + m * sh - 0.3, y + m * sh, c);
    return y + m * sh;
  }

  function tree(x, z) {
    const g = hillH(x, z), base = g > 0.2 ? g - 0.2 : SLAB;
    const th = R.f(1.6, 2.6), s = R.f(1.6, 2.6);
    B(x - 0.22, base - 0.05, z - 0.22, x + 0.22, base + th, z + 0.22, 0x8a5a3c);
    props.push({ t: R.chance(0.5) ? 'cone' : 'ball', x: r3(x), y: r3(base + th), z: r3(z), s: r3(s), c: R.pick(T.leaf) });
  }
  function crate(x, z, y, s) {
    B(x - s / 2, y, z - s / 2, x + s / 2, y + s, z + s / 2, R.pick(CRATES));
    if (R.chance(0.3)) { const s2 = s * 0.8; B(x - s2 / 2, y + s, z - s2 / 2, x + s2 / 2, y + s + s2, z + s2 / 2, R.pick(CRATES)); }
  }
  function arch(x, z, alongX, c) {
    const put = (u0, v0, u1, v1, y0, y1) => { if (alongX) B(x + u0, y0, z + v0, x + u1, y1, z + v1, c); else B(x + v0, y0, z + u0, x + v1, y1, z + u1, c); };
    put(-2.7, -0.45, -1.8, 0.45, SLAB, SLAB + 4.2);
    put(1.8, -0.45, 2.7, 0.45, SLAB, SLAB + 4.2);
    put(-2.7, -0.45, 2.7, 0.45, SLAB + 4.2, SLAB + 5.1);
  }
  function lowWall(x, z, alongX, len, c) {
    if (alongX) B(x - len / 2, SLAB, z - 0.22, x + len / 2, SLAB + 1.15, z + 0.22, c);
    else B(x - 0.22, SLAB, z - len / 2, x + 0.22, SLAB + 1.15, z + len / 2, c);
  }

  // ---------- buildings ----------
  function building(x0, z0, x1, z1, floors, o = {}) {
    const t = 0.3, wc = o.wall ?? R.pick(T.walls), fc = shade(wc, 0.7), sc = shade(wc, 0.55), base = FLOOR;
    const w = x1 - x0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const style = o.open ? 'open' : (o.roof ?? (R.chance(0.5) ? 'flat' : 'rafters'));
    const roofAccess = style === 'flat' && R.chance(0.6);
    const multi = floors > 1 || roofAccess;
    B(x0, 0.1, z0, x1, base, z1, T.floor);
    const doorSides = R.shuffle(multi ? ['N', 'S', 'E'] : ['N', 'S', 'E', 'W']).slice(0, R.i(2, 3));
    let topHole = null;
    for (let s = 0; s < floors; s++) {
      const y0 = base + s * STORY, yT = y0 + STORY - 0.3;
      const hasStairs = s < floors - 1 || roofAccess;
      let hole = null;
      if (hasStairs) {
        const west = s % 2 === 0, sw = 1.3;
        const sx0 = west ? x0 + t : x1 - t - sw, sx1 = sx0 + sw;
        const dir = west ? 1 : -1, zs = west ? z0 + t + 1.2 : z1 - t - 1.2;
        const ze = stairs('z', sx0, sx1, zs, dir, y0, STORY, sc);
        hole = { x0: sx0 - 0.05, x1: sx1 + 0.05, z0: Math.min(zs, ze) - (dir > 0 ? 0.1 : 0), z1: Math.max(zs, ze) + (dir < 0 ? 0.1 : 0) };
      }
      if (s < floors - 1) slab(x0, z0, x1, z1, yT, y0 + STORY, fc, hole); else topHole = hole;
      if (o.open) {
        if (s > 0) {
          const rc = T.trim, rh = 0.9;
          wall('x', x0, x1, z0 + 0.12, y0, y0 + rh, rc, [{ p: cx, w: 2.2, b: 0, h: rh }], 0.24);
          wall('x', x0, x1, z1 - 0.12, y0, y0 + rh, rc, [{ p: cx, w: 2.2, b: 0, h: rh }], 0.24);
          wall('z', z0, z1, x0 + 0.12, y0, y0 + rh, rc, [], 0.24);
          wall('z', z0, z1, x1 - 0.12, y0, y0 + rh, rc, [], 0.24);
        }
      } else {
        wall('x', x0, x1, z0 + t / 2, y0, yT, wc, openingsFor(x0, x1, s === 0 && doorSides.includes('N')));
        wall('x', x0, x1, z1 - t / 2, y0, yT, wc, openingsFor(x0, x1, s === 0 && doorSides.includes('S')));
        wall('z', z0 + t, z1 - t, x0 + t / 2, y0, yT, wc, openingsFor(z0 + t, z1 - t, s === 0 && doorSides.includes('W')));
        wall('z', z0 + t, z1 - t, x1 - t / 2, y0, yT, wc, openingsFor(z0 + t, z1 - t, s === 0 && doorSides.includes('E')));
        if (w > 13 && R.chance(0.6)) wall('z', z0 + t, z1 - t, x0 + w * 0.42, y0, yT, shade(wc, 0.85), [{ p: R.f(z0 + 3, z1 - 3), w: 1.9, b: 0, h: 2.5 }], 0.2);
      }
    }
    const topY = base + floors * STORY, deckY = base + (floors - 1) * STORY;
    if (style === 'open') {
      for (const px of [x0, x1 - 0.5]) for (const pz of [z0, z1 - 0.5]) B(px, base, pz, px + 0.5, deckY + 1.1, pz + 0.5, T.dark);
      gun(cx, deckY + 0.15, cz, 2);
      boost(cx, base + 0.3, cz);
    } else if (style === 'flat') {
      slab(x0 - 0.3, z0 - 0.3, x1 + 0.3, z1 + 0.3, topY - 0.3, topY, T.roof, topHole);
      const pc = shade(wc, 0.9);
      wall('x', x0 - 0.3, x1 + 0.3, z0 - 0.15, topY, topY + 0.9, pc);
      wall('x', x0 - 0.3, x1 + 0.3, z1 + 0.15, topY, topY + 0.9, pc);
      wall('z', z0, z1, x0 - 0.15, topY, topY + 0.9, pc);
      wall('z', z0, z1, x1 + 0.15, topY, topY + 0.9, pc);
      B(x0 + w * 0.27 - 0.8, topY, cz - 0.8, x0 + w * 0.27 + 0.8, topY + 1.1, cz + 0.8, 0x9aa5b1);
      B(x1 - 1.4, topY, z0 + 1.2, x1 - 1.2, topY + 5, z0 + 1.4, T.dark);
      if (roofAccess) gun(x0 + w * 0.68, topY + 0.15, cz, 2); else boost(x0 + w * 0.68, topY + 0.3, cz);
    } else {
      beams(x0, z0, x1, z1, topY - 0.35, topY, WOOD);
      steppedRoof(x0, z0, x1, z1, topY, T.roof, wc);
    }
    if (style !== 'open') {
      gun(x0 + w * 0.68, deckY + 0.15, cz, floors === 1 ? 1 : R.pick([1, 3]));
      const cxa = x0 + 2.6, cxb = Math.max(cxa + 0.2, x0 + w * 0.42 - 1.2);
      for (let k = 0; k < 2; k++) crate(R.f(cxa, cxb), R.f(z0 + 2.6, z1 - 2.6), base, R.f(0.9, 1.2));
    }
    return { topY, deckY };
  }

  // ---------- plots ----------
  function pHouse(P) {
    const w = R.f(11, 17), d = R.f(11, 17);
    const bx = R.f(P.x0 + 2.6, P.x1 - 2.6 - w), bz = R.f(P.z0 + 2.6, P.z1 - 2.6 - d);
    building(bx, bz, bx + w, bz + d, R.i(1, 3));
    for (let k = 0; k < 4; k++) {
      const x = R.f(P.x0 + 2.4, P.x1 - 2.4), z = R.f(P.z0 + 2.4, P.z1 - 2.4);
      if (x > bx - 1.4 && x < bx + w + 1.4 && z > bz - 1.4 && z < bz + d + 1.4) continue;
      if (R.chance(0.6)) tree(x, z); else crate(x, z, SLAB, R.f(0.9, 1.3));
    }
  }

  function pWarehouse(P) {
    const w = R.f(17, 20), d = R.f(16, 20), x0 = P.cx - w / 2, z0 = P.cz - d / 2, x1 = x0 + w, z1 = z0 + d;
    const t = 0.4, H = 8, wc = R.pick(T.walls), base = FLOOR, metal = 0x8d99ae;
    B(x0, 0.1, z0, x1, base, z1, 0x8a9099);
    const big = [{ p: P.cx, w: 5, b: 0, h: 4.4 }];
    wall('x', x0, x1, z0 + t / 2, base, base + H, wc, big, t);
    wall('x', x0, x1, z1 - t / 2, base, base + H, wc, big, t);
    const hi = [{ p: P.cz - 4.5, w: 3, b: 4.6, h: 2 }, { p: P.cz + 4.5, w: 3, b: 4.6, h: 2 }];
    wall('z', z0 + t, z1 - t, x0 + t / 2, base, base + H, wc, [...hi, { p: P.cz, w: 1.9, b: 0, h: 2.5 }], t);
    wall('z', z0 + t, z1 - t, x1 - t / 2, base, base + H, wc, hi, t);
    beams(x0, z0, x1, z1, base + 6, base + 6.4, WOOD);
    steppedRoof(x0, z0, x1, z1, base + H, T.roof, wc);
    // catwalk along the east wall with floating steps up to it
    const cw = 2, cy = base + 3.6;
    B(x1 - t - cw, cy - 0.2, z0 + t, x1 - t, cy, z1 - t, metal);
    stairs('z', x1 - t - cw - 1.3, x1 - t - cw, z0 + t + 1, 1, base, 3.6, shade(metal, 0.8), false);
    gun(x1 - t - 1, cy + 0.15, z1 - t - 1.6, 1);
    gun(P.cx, base + 0.15, P.cz, 3);
    for (let k = 0; k < 9; k++) {
      const x = R.f(x0 + 2, x1 - t - cw - 2.4), z = R.f(z0 + 2.4, z1 - 2.4);
      if (Math.abs(x - P.cx) < 3 || Math.hypot(x - P.cx, z - P.cz) < 3) continue;
      crate(x, z, base, R.f(1, 1.3));
    }
    for (let z = z0 + 3; z < z1 - 2; z += 4.8) B(P.cx - 0.7, base + 5.88, z - 0.2, P.cx + 0.7, base + 5.98, z + 0.2, 0xfff3b0, 3);
  }

  function pTower(P) {
    const s = 4;
    building(P.cx - s, P.cz - s, P.cx + s, P.cz + s, R.i(3, 5), { open: true });
    const c = R.pick(T.walls);
    for (const [dx, dz] of [[-9, -6], [9, 6], [-6, 9], [6, -9]]) {
      const k = R.i(0, 2);
      if (k === 0) lowWall(P.cx + dx, P.cz + dz, R.chance(0.5), R.f(3, 4.5), c);
      else if (k === 1) crate(P.cx + dx, P.cz + dz, SLAB, R.f(1, 1.3));
      else tree(P.cx + dx, P.cz + dz);
    }
  }

  function pHill(P) {
    const r = R.f(10.5, 12.5), h = R.f(4.5, 8);
    hills.push({ x: P.cx, z: P.cz, r: r3(r), h: r3(h) });
    B(P.cx - 2.2, h - 0.7, P.cz - 2.2, P.cx + 2.2, h + 0.05, P.cz + 2.2, T.trim);
    for (const dx of [-1.9, 1.6]) for (const dz of [-1.9, 1.6]) B(P.cx + dx, h, P.cz + dz, P.cx + dx + 0.3, h + 3, P.cz + dz + 0.3, T.dark);
    B(P.cx - 2.5, h + 3, P.cz - 2.5, P.cx + 2.5, h + 3.3, P.cz + 2.5, T.roof);
    gun(P.cx, h + 0.2, P.cz, R.pick([2, 3]));
    for (let k = 0; k < 5; k++) { const a = R.f(0, Math.PI * 2), d = R.f(4.5, r - 1.5); tree(P.cx + Math.cos(a) * d, P.cz + Math.sin(a) * d); }
  }

  function pPark(P) {
    const { cx, cz } = P;
    B(cx - 2.6, SLAB, cz - 2.6, cx + 2.6, SLAB + 0.3, cz + 2.6, T.trim);
    for (const dx of [-2.5, 2.2]) for (const dz of [-2.5, 2.2]) B(cx + dx, SLAB + 0.3, cz + dz, cx + dx + 0.3, SLAB + 3.2, cz + dz + 0.3, WOOD);
    steppedRoof(cx - 2.6, cz - 2.6, cx + 2.6, cz + 2.6, SLAB + 3.2, T.roof, T.trim);
    gun(cx, SLAB + 0.45, cz, 1);
    const sx = R.pick([-1, 1]), sz = R.pick([-1, 1]), mx = cx + sx * 7.2, mz = cz + sz * 7.2, mh = R.f(1.4, 2.2);
    hills.push({ x: r3(mx), z: r3(mz), r: 5.2, h: r3(mh) });
    boost(mx, mh + 0.35, mz);
    const px = cx - sx * 7, pz = cz - sz * 7;
    if (P.room) UG.sink = (UG.sink || []).concat([{ x: px, z: pz }]); // the pond has drained into the room below: a sinkhole
    else B(px - 2.6, SLAB, pz - 2.2, px + 2.6, SLAB + 0.03, pz + 2.2, 0x4cc9f0, 1);
    for (let k = 0; k < 9; k++) {
      const x = R.f(P.x0 + 2.4, P.x1 - 2.4), z = R.f(P.z0 + 2.4, P.z1 - 2.4);
      if (Math.hypot(x - cx, z - cz) < 4.2 || Math.hypot(x - mx, z - mz) < 3 || (Math.abs(x - px) < 3.2 && Math.abs(z - pz) < 2.8)) continue;
      tree(x, z);
    }
    for (const dz of [-4.6, 4.6]) B(cx - 0.9, SLAB, cz + dz - 0.25, cx + 0.9, SLAB + 0.5, cz + dz + 0.25, WOOD);
  }

  function pBackrooms(P) {
    const x0 = P.x0 + 2.4, z0 = P.z0 + 2.4, x1 = P.x1 - 2.4, z1 = P.z1 - 2.4;
    const C = 5, cs = (x1 - x0) / C, t = 0.3, base = FLOOR, yT = base + 3.1, wc = 0xd9c65a, wc2 = 0xcbb84f;
    B(x0, 0.1, z0, x1, base, z1, 0xb39b5e);
    const cc = (o, k) => o + cs * (k + 0.5);
    const doors = (o, ks) => R.shuffle(ks.slice()).slice(0, 2).map(k => ({ p: cc(o, k), w: 1.9, b: 0, h: 2.5 }));
    wall('x', x0, x1, z0 + t / 2, base, yT, wc, doors(x0, [0, 1, 2, 3, 4]));
    wall('x', x0, x1, z1 - t / 2, base, yT, wc, doors(x0, [0, 1, 2, 3, 4]));
    wall('z', z0 + t, z1 - t, x0 + t / 2, base, yT, wc, doors(z0, [2, 3, 4]));
    wall('z', z0 + t, z1 - t, x1 - t / 2, base, yT, wc, doors(z0, [0, 1, 2, 3, 4]));
    const door = (o, k) => [{ p: cc(o, k), w: 1.9, b: 0, h: 2.5 }];
    for (let i = 1; i < C; i++) for (let j = 0; j < C; j++) {
      // wall on the grid line x = x0 + cs*i between cells (i-1,j) and (i,j)
      if (R.chance(0.62)) {
        const mid = j === 2 && (i === 2 || i === 3);
        wall('z', z0 + cs * j, z0 + cs * (j + 1), x0 + cs * i, base, yT, wc2, (mid || R.chance(0.7)) ? door(z0, j) : [], 0.2);
      }
      // wall on the grid line z = z0 + cs*i between cells (j,i-1) and (j,i)
      if (!(j === 0 && i === 1) && R.chance(0.62)) {
        const mid = j === 2 && (i === 2 || i === 3);
        wall('x', x0 + cs * j, x0 + cs * (j + 1), z0 + cs * i, base, yT, wc2, (mid || R.chance(0.7)) ? door(x0, j) : [], 0.2);
      }
    }
    const ze = stairs('z', x0 + t, x0 + t + 1.3, z0 + t + 0.8, 1, base, yT + 0.3 - base, wc2);
    slab(x0, z0, x1, z1, yT, yT + 0.3, 0xe9e3bf, { x0: x0 + t - 0.05, x1: x0 + t + 1.35, z0: z0 + t + 0.7, z1: ze });
    for (let i = 0; i < C; i++) for (let j = 0; j < C; j++) B(cc(x0, i) - 0.6, yT - 0.07, cc(z0, j) - 0.3, cc(x0, i) + 0.6, yT, cc(z0, j) + 0.3, 0xfff8d0, 3);
    gun(cc(x0, 2), base + 0.15, cc(z0, 2), 1);
    gun(cc(x0, 3), yT + 0.45, cc(z0, 3), R.pick([2, 3]));
    boost(cc(x0, 1), yT + 0.6, cc(z0, 3));
    B(cc(x0, 3) + 2, yT + 0.3, cc(z0, 1) - 0.8, cc(x0, 3) + 3.6, yT + 1.3, cc(z0, 1) + 0.8, 0xb8b08a);
  }

  // --- weird stuff ---
  function stairsToNowhere(P, zb) {
    const n = R.i(22, 30), xs = P.x0 + 3, c = R.pick(T.walls);
    for (let k = 0; k < n; k++) { const top = SLAB + (k + 1) * 0.3; B(xs + k * 0.45, top - 0.25, zb - 0.9, xs + (k + 1) * 0.45, top, zb + 0.9, k % 2 ? c : T.trim); }
    const xe = xs + n * 0.45, H = SLAB + n * 0.3;
    B(xe, H - 0.25, zb - 1.3, xe + 2.6, H, zb + 1.3, c);
    gun(xe + 1.3, H + 0.15, zb, 2);
  }
  function doorRow(P, zb) {
    const fl = R.i(0, 5);
    for (let k = 0; k < 6; k++) {
      const x = P.x0 + 4.2 + k * 3.5, y = k === fl ? SLAB + 3.2 : SLAB;
      B(x - 0.9, y, zb - 0.13, x - 0.7, y + 2.5, zb + 0.13, T.trim);
      B(x + 0.7, y, zb - 0.13, x + 0.9, y + 2.5, zb + 0.13, T.trim);
      B(x - 0.9, y + 2.5, zb - 0.13, x + 0.9, y + 2.72, zb + 0.13, T.trim);
      if (R.chance(0.6)) B(x - 0.7, y, zb - 0.04, x + 0.7, y + 2.5, zb + 0.04, R.pick(T.walls), 1);
    }
  }
  function skyWalk(P, zb) {
    const c = R.pick(T.walls);
    let y = SLAB;
    for (let k = 0; k < 6; k++) {
      y += 1.3;
      const x = P.x0 + 4 + k * 3.3, z = zb + (k % 2 ? 0.9 : -0.9);
      B(x - 1.5, y - 0.3, z - 1.2, x + 1.5, y, z + 1.2, k % 2 ? c : T.walk);
    }
    boost(P.x0 + 4 + 5 * 3.3, y + 0.35, zb + 0.9);
  }
  function giantFurniture(x, z) {
    for (const dx of [-3, 2.3]) for (const dz of [-3, 2.3]) B(x + dx, SLAB, z + dz, x + dx + 0.7, 4.6, z + dz + 0.7, WOOD);
    B(x - 3.5, 4.6, z - 3.5, x + 3.5, 5.1, z + 3.5, shade(WOOD, 1.2));
    B(x - 2.2, 5.1, z - 2, x - 1, 6.5, z - 0.8, 0xf7f3e8);
    B(x - 1, 5.5, z - 1.6, x - 0.6, 6.1, z - 1.2, 0xf7f3e8);
    gun(x + 0.8, 5.25, z + 1.2, 3);
  }
  function giantDuck(x, z) {
    const yc = 0xffd93d;
    B(x - 2.2, SLAB, z - 3, x + 2.2, 3.2, z + 3, yc);
    B(x - 1.4, 3.2, z - 3.2, x + 1.4, 5.6, z - 0.6, yc);
    B(x - 0.8, 3.7, z - 4.2, x + 0.8, 4.4, z - 3.2, 0xff8c1a);
    B(x - 1.2, 3.2, z + 2.2, x + 1.2, 4, z + 3.4, yc);
    B(x - 1.45, 4.6, z - 2.7, x - 1.4, 5, z - 2.3, 0x111111, 1);
    B(x + 1.4, 4.6, z - 2.7, x + 1.45, 5, z - 2.3, 0x111111, 1);
    boost(x, 5.95, z - 1.9);
  }
  function cubeLattice(x, z) {
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) for (let c = 0; c < 3; c++) {
      if (!R.chance(0.7)) continue;
      const px = x + (a - 1) * 2.8, py = 2.5 + b * 2.8, pz = z + (c - 1) * 2.8;
      B(px - 0.65, py, pz - 0.65, px + 0.65, py + 1.3, pz + 0.65, R.pick(T.walls), R.chance(0.15) ? 2 : 0);
    }
    boost(x, 0.5, z);
  }
  function invertedPyramid(x, z) {
    let top = SLAB;
    for (let k = 0; k < 5; k++) { const hs = 0.8 + k * 0.95; B(x - hs, SLAB + k * 1.1, z - hs, x + hs, SLAB + (k + 1) * 1.1, z + hs, T.walls[k % T.walls.length]); top = SLAB + (k + 1) * 1.1; }
    boost(x, top + 0.35, z);
  }
  function pillarForest(x, z) {
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      const px = x + a * 2.9, pz = z + b * 2.9, h = R.f(2, 8), c = R.pick(T.walls);
      B(px - 0.35, SLAB, pz - 0.35, px + 0.35, h, pz + 0.35, c);
      if (R.chance(0.4)) B(px - 1, h, pz - 1, px + 1, h + 0.3, pz + 1, T.trim);
    }
  }
  function floatingRoom(x, z) {
    const fy = 5.5, c = R.pick(T.walls);
    B(x - 3, fy - 0.3, z - 3, x + 3, fy, z + 3, shade(c, 0.7));
    wall('x', x - 3, x + 3, z - 2.85, fy, fy + 2.9, c, [{ p: x, w: 2.2, b: 0.9, h: 1.3 }]);
    wall('x', x - 3, x + 3, z + 2.85, fy, fy + 2.9, c, [{ p: x + 1.8, w: 1.7, b: 0, h: 2.4 }, { p: x - 1.2, w: 1.6, b: 0.9, h: 1.3 }]);
    wall('z', z - 2.7, z + 2.7, x - 2.85, fy, fy + 2.9, c, [{ p: z, w: 2.2, b: 0.9, h: 1.3 }]);
    wall('z', z - 2.7, z + 2.7, x + 2.85, fy, fy + 2.9, c, [{ p: z, w: 2.2, b: 0.9, h: 1.3 }]);
    B(x - 3.2, fy + 2.9, z - 3.2, x + 3.2, fy + 3.2, z + 3.2, T.roof);
    const n = 11, sh = (fy - SLAB) / n;
    for (let k = 0; k < n; k++) { const top = SLAB + (k + 1) * sh; B(x - 8 + k * 0.8, top - 0.25, z + 3.05, x - 7.2 + k * 0.8, top, z + 4.5, k % 2 ? c : T.trim); }
    B(x + 0.8, fy - 0.25, z + 3.0, x + 3, fy, z + 4.5, T.trim);
    gun(x - 0.5, fy + 0.15, z, R.pick([1, 3]));
  }

  function pWeird(P) {
    const zb = P.z0 + 5;
    R.pick([stairsToNowhere, doorRow, skyWalk])(P, zb);
    if (R.chance(0.4)) floatingRoom(P.cx + 3, P.cz + 5);
    else {
      const feats = R.shuffle([giantFurniture, giantDuck, cubeLattice, invertedPyramid, pillarForest]);
      feats[0](P.cx - 6.2, P.cz + 5.6);
      feats[1](P.cx + 6.2, P.cz + 5.6);
    }
    for (let k = 0; k < 4; k++) {
      const x = R.f(P.x0 + 4, P.x1 - 4), z = R.f(P.z0 + 4, P.z1 - 4), y = R.f(10, 16), s = R.f(0.6, 1.2);
      B(x - s, y, z - s, x + s, y + 2 * s, z + s, R.pick(T.walls), R.chance(0.3) ? 2 : 0);
    }
  }

  function pPlaza(P) {
    const { cx, cz } = P, c = R.pick(T.walls);
    B(cx - 2.6, SLAB, cz - 2.6, cx + 2.6, SLAB + 0.5, cz + 2.6, T.trim);
    B(cx - 2.1, SLAB + 0.5, cz - 2.1, cx + 2.1, SLAB + 0.56, cz + 2.1, 0x4cc9f0, 1);
    B(cx - 0.9, SLAB + 0.5, cz - 0.9, cx + 0.9, SLAB + 1.8, cz + 0.9, T.trim);
    B(cx - 0.4, SLAB + 1.8, cz - 0.4, cx + 0.4, SLAB + 3.4, cz + 0.4, c);
    props.push({ t: 'ball', x: r3(cx), y: SLAB + 3.1, z: r3(cz), s: 1.3, c: 0x4cc9f0 });
    gun(cx, SLAB + 0.7, cz + 1.8, 3);
    arch(cx, cz - 8.6, true, T.trim);
    arch(cx, cz + 8.6, true, T.trim);
    let y = SLAB;
    for (let k = 0; k < 5; k++) { y += 1.3; const z = cz - 7 + k * 3.4; B(cx - 10.6, y - 0.3, z - 1.3, cx - 8, y, z + 1.3, k % 2 ? c : T.walk); }
    boost(cx - 9.3, y + 0.35, cz - 7 + 4 * 3.4);
    for (let k = 0; k < 3; k++) lowWall(cx + R.f(6.5, 9.5), cz - 6 + k * 6 + R.f(-1, 1), R.chance(0.5), R.f(2.6, 4), c);
  }

  // ---------- tall things (lots of up and down) ----------
  // A very tall pillar with a spiral of ledges all the way up. Each ledge is one hop above the last.
  function pSpire(P) {
    const s = 2.2, n = R.i(16, 24), H = 1.2 + n * 1.25, c = R.pick(T.walls), c2 = shade(c, 0.75), cx = P.cx, cz = P.cz;
    B(cx - s, SLAB, cz - s, cx + s, H, cz + s, c);
    for (let y = 6; y < H - 1; y += 6) B(cx - s - 0.12, y, cz - s - 0.12, cx + s + 0.12, y + 0.35, cz + s + 0.12, T.trim, 1); // bands
    const ring = [[1, -0.5], [1, 0.5], [0.5, 1], [-0.5, 1], [-1, 0.5], [-1, -0.5], [-0.5, -1], [0.5, -1]], dir = R.chance(0.5) ? 1 : -1;
    for (let k = 0; k < n; k++) {
      const [ox, oz] = ring[((k * dir) % 8 + 8) % 8], y = 1.2 + k * 1.25;
      const lx = Math.abs(ox) === 1 ? cx + ox * (s + 0.95) : cx + ox * s, lz = Math.abs(oz) === 1 ? cz + oz * (s + 0.95) : cz + oz * s;
      const hx = Math.abs(ox) === 1 ? 0.95 : s / 2, hz = Math.abs(oz) === 1 ? 0.95 : s / 2;
      B(lx - hx, y - 0.3, lz - hz, lx + hx, y, lz + hz, k % 2 ? c2 : T.trim);
      if (k === Math.floor(n / 2)) boost(lx, y + 0.35, lz);
    }
    B(cx - 0.12, H, cz - 0.12, cx + 0.12, H + 4, cz + 0.12, T.dark); B(cx - 0.3, H + 4, cz - 0.3, cx + 0.3, H + 4.5, cz + 0.3, 0xff5a5a, 3); // beacon
    gun(cx + 1.2, H + 0.15, cz + 1.2, R.pick([2, 3, 4]));
    for (const [dx, dz] of [[-8, -8], [8, 8], [-8, 7], [7, -8]]) { if (R.chance(0.5)) tree(cx + dx, cz + dz); else crate(cx + dx, cz + dz, SLAB, R.f(1, 1.3)); }
  }

  // A stepped pyramid you can hop up, with a little temple on top.
  function pZiggurat(P) {
    const tiers = R.i(4, 6), th = 1.3, shrink = 9.2 / tiers, c = R.pick(T.walls), cx = P.cx, cz = P.cz;
    let h = 10.6;
    for (let t = 0; t < tiers; t++, h -= shrink) B(cx - h, t ? t * th : SLAB, cz - h, cx + h, (t + 1) * th, cz + h, t % 2 ? shade(c, 0.8) : c);
    h += shrink; const top = tiers * th, q = Math.min(h - 0.5, 2.2);
    for (const dx of [-q, q - 0.35]) for (const dz of [-q, q - 0.35]) B(cx + dx, top, cz + dz, cx + dx + 0.35, top + 3, cz + dz + 0.35, T.trim);
    B(cx - q - 0.3, top + 3, cz - q - 0.3, cx + q + 0.3, top + 3.35, cz + q + 0.3, T.roof);
    gun(cx, top + 0.15, cz, R.pick([2, 3]));
    boost(cx, top + 3.7, cz);
    for (const sx of [-1, 1]) B(cx + sx * 9.6 - 0.5, th, cz - 0.5, cx + sx * 9.6 + 0.5, th + 1.6, cz + 0.5, 0xffd23f, 2); // glowing corner stones
  }

  // Floating islands that climb in a spiral to a big one in the middle.
  function pIsles(P) {
    const n = R.i(8, 11), a0 = R.f(0, Math.PI * 2), dir = R.chance(0.5) ? 1 : -1, rad = 8.1, cx = P.cx, cz = P.cz;
    const isle = (x, z, y, half, treeOn) => {
      B(x - half, y - 0.25, z - half, x + half, y, z + half, T.grass);
      B(x - half + 0.25, y - 0.8, z - half + 0.25, x + half - 0.25, y - 0.25, z + half - 0.25, 0x8d6e63);
      B(x - half * 0.5, y - 1.5, z - half * 0.5, x + half * 0.5, y - 0.8, z + half * 0.5, 0x6d4c41, 1);
      if (treeOn) { const th = R.f(1.4, 2.2); B(x - 0.18, y, z - 0.18, x + 0.18, y + th, z + 0.18, 0x8a5a3c); props.push({ t: R.chance(0.5) ? 'cone' : 'ball', x: r3(x), y: r3(y + th), z: r3(z), s: r3(R.f(1.3, 2)), c: R.pick(T.leaf) }); }
    };
    let y = 0;
    for (let k = 0; k < n; k++) {
      const a = a0 + dir * k * 0.7; y = 1.25 + k * 1.3;
      const x = cx + Math.cos(a) * rad, z = cz + Math.sin(a) * rad;
      isle(x, z, y, R.f(1.7, 2.1), false);
      if (k === Math.floor(n / 2)) boost(x, y + 0.35, z);
    }
    const top = y + 1.3;
    isle(cx, cz, top, 3.6, true);
    gun(cx + 1.6, top + 0.15, cz - 1.4, R.pick([2, 3, 4]));
    for (let k = 0; k < 3; k++) { const a = R.f(0, Math.PI * 2); tree(cx + Math.cos(a) * 4.5, cz + Math.sin(a) * 4.5); }
  }

  // A half-built tower: open floors, zig-zag stairs, and a crane arm sticking out over the street.
  function pScaffold(P) {
    const x0 = P.cx - 9.5, x1 = P.cx + 9.5, z0 = P.cz - 7.5, z1 = P.cz + 7.5, F = R.i(3, 5), fh = 3.4, c = 0xb0b7c0, deck = R.pick(T.walls);
    const top = SLAB + F * fh;
    for (const x of [x0, P.cx - 0.2, x1 - 0.4]) for (const z of [z0, z1 - 0.4]) B(x, SLAB, z, x + 0.4, top + 1.1, z + 0.4, T.dark);
    for (let f = 1; f <= F; f++) {
      const y = SLAB + f * fh, far = f % 2 === 1, za = far ? z1 - 2.6 : z0 + 0.9, sx = far ? x0 + 2 : x1 - 2, d = far ? 1 : -1;
      const end = stairs('x', za, za + 1.7, sx, d, y - fh, fh, shade(deck, 0.8), false);
      const hx0 = Math.min(sx, end) - 0.1, hx1 = Math.max(sx, end) + 0.1;
      slab(x0, z0, x1, z1, y - 0.25, y, f % 2 ? deck : shade(deck, 1.15), { x0: hx0, x1: hx1, z0: za - 0.1, z1: za + 1.8 });
      if (R.chance(0.7)) B(x0, y, z0, x0 + 0.2, y + 1, z0 + R.f(5, 12), c);
      if (R.chance(0.7)) B(x1 - 0.2, y, z1 - R.f(5, 12), x1, y + 1, z1, c);
      if (f < F && R.chance(0.6)) crate(R.f(x0 + 2, x1 - 2), P.cz + R.f(-1.5, 1.5), y, R.f(0.9, 1.3));
      if (f === 1) gun(P.cx, y + 0.15, P.cz - 3.6, 1);
    }
    gun(P.cx - 3, top + 0.15, P.cz, R.pick([2, 3, 4]));
    // crane: a mast on the top deck and a long arm reaching out over the road, with a platform hanging from it
    const mx = P.cx + 5, mz = P.cz, arm = top + 6, side = R.chance(0.5) ? 1 : -1, reach = 17;
    B(mx - 0.3, top, mz - 0.3, mx + 0.3, arm + 0.5, mz + 0.3, 0xffca3a);
    B(mx - 0.4, arm, Math.min(mz - 4 * side, mz + reach * side), mx + 0.4, arm + 0.5, Math.max(mz - 4 * side, mz + reach * side), 0xffca3a);
    const hz = mz + (reach - 1.5) * side;
    B(mx - 0.06, arm - 4.2, hz - 0.06, mx + 0.06, arm, hz + 0.06, T.dark, 1);
    B(mx - 1.5, arm - 4.5, hz - 1.5, mx + 1.5, arm - 4.2, hz + 1.5, T.trim);
    boost(mx, arm - 3.85, hz);
  }

  // Two steep hills with a plank bridge between their tops.
  function pMesa(P) {
    const flip = R.chance(0.5) ? 1 : -1, d = 5.6, ha = R.f(8, 12), hb = R.f(7, 11), r = 7.2;
    const ax = P.cx - d, az = P.cz - d * flip, bx = P.cx + d, bz = P.cz + d * flip;
    hills.push({ x: r3(ax), z: r3(az), r: r3(r), h: r3(ha) }, { x: r3(bx), z: r3(bz), r: r3(r), h: r3(hb) });
    const y = Math.min(ha, hb) - 0.6, steps = 9;
    for (let k = 0; k <= steps; k++) { // planks, leaning a little so it reads as a rope bridge
      const t = k / steps, x = ax + (bx - ax) * t, z = az + (bz - az) * t, sag = Math.sin(t * Math.PI) * 0.5;
      B(x - 1.0, y - sag - 0.2, z - 1.0, x + 1.0, y - sag, z + 1.0, k % 2 ? WOOD : shade(WOOD, 1.2));
    }
    B(ax - 0.9, ha - 0.5, az - 0.9, ax + 0.9, ha + 0.05, az + 0.9, T.trim); B(bx - 0.9, hb - 0.5, bz - 0.9, bx + 0.9, hb + 0.05, bz + 0.9, T.trim);
    gun(ax, ha + 0.2, az, R.pick([2, 3])); gun(bx, hb + 0.2, bz, R.pick([1, 4]));
    boost((ax + bx) / 2, y - 0.5 + 0.35, (az + bz) / 2);
    for (let k = 0; k < 4; k++) { const a = R.f(0, Math.PI * 2), q = R.f(3, 6); tree((k % 2 ? ax : bx) + Math.cos(a) * q, (k % 2 ? az : bz) + Math.sin(a) * q); }
  }

  // ---------- city layout ----------
  const plotMin = i => -half + ROAD + i * (PLOT + ROAD);
  const roadC = i => -half + ROAD / 2 + i * (PLOT + ROAD);

  const WH = 9;
  B(-half - 1.5, 0, -half - 1.5, half + 1.5, WH, -half, T.dark);
  B(-half - 1.5, 0, half, half + 1.5, WH, half + 1.5, T.dark);
  B(-half - 1.5, 0, -half, -half, WH, half, T.dark);
  B(half, 0, -half, half + 1.5, WH, half, T.dark);
  for (let k = 0; k < 30; k++) {
    const a = R.f(0, Math.PI * 2), d = half * 1.45 + R.f(22, 90), w = R.f(8, 22), h = R.f(12, 55), x = Math.cos(a) * d, z = Math.sin(a) * d;
    B(x - w / 2, 0, z - w / 2, x + w / 2, h, z + w / 2, shade(R.pick(T.walls), 0.55), 1);
  }

  function car(Pt, u, v) {
    const c = R.pick(CARS);
    const bx = (u0, v0, u1, v1, y0, y1, col, f) => { const [xa, za] = Pt(u0, v0), [xb, zb] = Pt(u1, v1); B(xa, y0, za, xb, y1, zb, col, f); };
    bx(u - 2.1, v - 0.9, u + 2.1, v + 0.9, 0.3, 1.0, c);
    bx(u - 1.1, v - 0.8, u + 1.3, v + 0.8, 1.0, 1.6, shade(c, 1.25));
    for (const du of [-1.4, 1.4]) for (const dv of [-0.95, 0.95]) bx(u + du - 0.35, v + dv - 0.12, u + du + 0.35, v + dv + 0.12, 0, 0.7, 0x222222, 1);
  }

  const UG = { wells: [], holes: [], rooms: [] }; // what the underground needs to know about the streets and plots above it
  for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) addSpawn(roadC(i), roadC(j));
  for (let i = 0; i <= N; i++) for (let j = 0; j < N; j++) {
    const c = roadC(i), a = plotMin(j), mid = a + PLOT / 2;
    for (const vert of [true, false]) {
      const Pt = (u, v) => vert ? [c + v, u] : [u, c + v];
      for (let s = a + 1; s < a + PLOT - 1; s += 3) { const [xa, za] = Pt(s, -0.08), [xb, zb] = Pt(s + 1.5, 0.08); B(xa, 0, za, xb, 0.03, zb, T.line, 1); }
      const [sx, sz] = Pt(mid, 0); addSpawn(sx, sz);
      const well = R.chance(0.3), hole = R.chance(0.35); // a stairwell down to the sewer, and a manhole you can drop through
      if (well) UG.wells.push({ Pt, a }); if (hole) UG.holes.push({ Pt, a });
      for (const q of well ? [0.25] : [0.25, 0.75]) { const [bx, bz] = Pt(a + PLOT * q, 0); boost(bx, 0.35, bz); }
      if (!well && R.chance(0.45)) { const side = R.chance(0.5) ? 2.4 : -2.4; car(Pt, R.f(hole && side < 0 ? a + 7.5 : a + 6, a + PLOT - 6), side); }
      if (i > 0 && i < N && R.chance(0.3)) {
        const y = R.pick([4.2, 7.8]), u = R.f(a + 5, a + PLOT - 5);
        const [xa, za] = Pt(u - 1.2, -ROAD / 2 - 2.4), [xb, zb] = Pt(u + 1.2, ROAD / 2 + 2.4);
        B(xa, y - 0.3, za, xb, y, zb, T.trim);
        if (R.chance(0.6)) { const [bx, bz] = Pt(u, 0); boost(bx, y + 0.35, bz); }
      }
    }
  }

  const kinds = []; let bag = [];
  for (let k = 0; k < N * N; k++) {
    if (!bag.length) bag = R.shuffle(['house', 'house', 'warehouse', 'tower', 'hill', 'park', 'backrooms', 'weird', 'plaza', 'spire', 'ziggurat', 'isles', 'scaffold', 'mesa']);
    kinds.push(bag.pop());
  }
  if (!kinds.some(k => k === 'house' || k === 'warehouse')) kinds[0] = 'house';
  if (!kinds.some(k => k === 'weird' || k === 'backrooms')) kinds[kinds.length - 1] = 'weird';
  const TALL = ['spire', 'isles', 'scaffold', 'mesa', 'ziggurat', 'tower'];
  if (!kinds.some(k => TALL.includes(k))) kinds[kinds.length > 2 ? 1 : 0] = R.pick(['spire', 'isles', 'scaffold']); // every map gets at least one really tall thing

  const GEN = { house: pHouse, warehouse: pWarehouse, tower: pTower, hill: pHill, park: pPark, backrooms: pBackrooms, weird: pWeird, plaza: pPlaza, spire: pSpire, ziggurat: pZiggurat, isles: pIsles, scaffold: pScaffold, mesa: pMesa };
  const INNER = { house: T.grass, warehouse: 0x9aa0a8, tower: shade(T.walk, 0.85), hill: T.grass, park: T.grass, backrooms: 0xc9b458, weird: shade(R.pick(T.walls), 0.8), plaza: 0xcfc6b8,
    spire: shade(T.walk, 0.85), ziggurat: 0xd9c9a3, isles: T.grass, scaffold: 0x9aa0a8, mesa: T.grass };
  let k = 0;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x0 = plotMin(i), z0 = plotMin(j), P = { x0, z0, x1: x0 + PLOT, z1: z0 + PLOT, cx: x0 + PLOT / 2, cz: z0 + PLOT / 2 };
    const kind = kinds[k++];
    if (kind === 'backrooms' || R.chance(0.5)) UG.rooms.push({ P, kind, i, j, type: kind === 'backrooms' ? 'vault' : kind === 'park' ? R.pick(['vault', 'pool']) : R.pick(['vault', 'cavern', 'cavern', 'pool']) });
    P.room = UG.rooms.length && UG.rooms[UG.rooms.length - 1].P === P;
    B(P.x0, 0, P.z0, P.x1, 0.15, P.z1, T.walk);
    B(P.x0 + 1.6, 0, P.z0 + 1.6, P.x1 - 1.6, SLAB, P.z1 - 1.6, INNER[kind]);
    for (const [lx, lz] of [[P.x0 + 0.7, P.z0 + 0.7], [P.x1 - 0.7, P.z1 - 0.7]]) {
      B(lx - 0.1, 0.15, lz - 0.1, lx + 0.1, 4.4, lz + 0.1, T.dark);
      B(lx - 0.3, 4.4, lz - 0.3, lx + 0.3, 4.62, lz + 0.3, 0xfff3b0, 3);
    }
    GEN[kind](P);
  }

  // ---------- the sky layer: walkways and floating pads high above the streets ----------
  // Long skyways run the whole length of a street, with floating pads at the crossroads to hop between them.
  const lanes = R.shuffle([...Array(N + 1).keys()]).slice(0, Math.max(1, Math.round((N + 1) * 0.5)));
  const skyC = R.pick(T.walls);
  lanes.forEach((i, n) => {
    const c = roadC(i), y = R.pick([12.5, 15.5, 18.5]) + n * 0.01, vert = R.chance(0.5), from = -half + 3, to = half - 3;
    const gapAt = R.f(-half * 0.4, half * 0.4); // one gap to jump or zip across
    for (const [a, b] of [[from, gapAt - 2.2], [gapAt + 2.2, to]]) { if (vert) B(c - 0.9, y - 0.3, a, c + 0.9, y, b, skyC); else B(a, y - 0.3, c - 0.9, b, y, c + 0.9, skyC); }
    for (let j = 0; j < N; j++) { // thin pylons on the pavement hold it up
      const m = plotMin(j) + PLOT / 2 + R.f(-3, 3), off = ROAD / 2 + 0.75, side = j % 2 ? 1 : -1;
      if (Math.abs(m - gapAt) < 3) continue;
      if (vert) { B(c + side * off - 0.2, 0.15, m - 0.2, c + side * off + 0.2, y - 0.3, m + 0.2, T.dark); B(Math.min(c, c + side * off), y - 0.6, m - 0.2, Math.max(c, c + side * off), y - 0.3, m + 0.2, T.dark, 1); }
      else { B(m - 0.2, 0.15, c + side * off - 0.2, m + 0.2, y - 0.3, c + side * off + 0.2, T.dark); B(m - 0.2, y - 0.6, Math.min(c, c + side * off), m + 0.2, y - 0.3, Math.max(c, c + side * off), T.dark, 1); }
    }
    const bq = R.f(from + 6, to - 6); if (Math.abs(bq - gapAt) > 4) { if (vert) boost(c, y + 0.35, bq); else boost(bq, y + 0.35, c); }
  });
  for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) {
    if (!R.chance(0.45)) continue;
    const x = roadC(i), z = roadC(j), y = R.pick([7, 9.5, 21.5, 24.5]), h = R.f(1.6, 2.4); // below or above the skyways, never in them
    B(x - h, y - 0.35, z - h, x + h, y, z + h, T.trim);
    B(x - h * 0.6, y - 0.9, z - h * 0.6, x + h * 0.6, y - 0.35, z + h * 0.6, shade(skyC, 0.8), 1);
    if (R.chance(0.5)) boost(x, y + 0.35, z); else if (R.chance(0.35)) gun(x, y + 0.15, z, R.pick([1, 2, 3, 4]));
  }

  underground();

  // Safety net: with this many random things stacked up, now and then something ends up hanging right over a pickup.
  // Drop any pickup a Goober could not stand at.
  const roomAt = g => !boxes.some(b => !(b.f & 1) && g.x + 0.4 > b.x0 && g.x - 0.4 < b.x1 && g.z + 0.4 > b.z0 && g.z - 0.4 < b.z1 && g.y + 1.85 > b.y0 && g.y + 0.05 < b.y1);
  for (const list of [gunSpots, boostSpots]) for (let i = list.length - 1; i >= 0; i--) if (!roomAt(list[i])) list.splice(i, 1);

  return { v: GEN_VERSION, seed, size, name, half, bed: BED, theme: T, kinds, boxes, hills, props, spawns, gunSpots, boostSpots };

  // ---------- the underground ----------
  // Solid ground in three layers (road surface, dirt, rock) with tunnels, rooms and ways down cut out of it.
  function underground() {
    const dirt = shade(T.floor, 0.72), rock = 0x5b5566, conc = shade(T.walk, 0.8), lamp = 0xfff3b0, water = WATER_COLOR;
    let ground = [[-0.6, 0, T.road], [-4, -0.6, dirt], [BED, -4, rock]].map(([y0, y1, c]) => ({ x0: -half, y0, z0: -half, x1: half, y1, z1: half, c, f: F_GROUND }));
    const voids = [], cuts = []; // voids: dug out of the ground; cuts: also cut out of whatever stands on top (holes to the surface)
    const V = (x0, y0, z0, x1, y1, z1, list = voids) => list.push({ x0: Math.min(x0, x1), y0: Math.min(y0, y1), z0: Math.min(z0, z1), x1: Math.max(x0, x1), y1: Math.max(y0, y1), z1: Math.max(z0, z1) });
    const lim = half - 1;
    // sewers under every street, with a glowing water channel down the middle, lamps and a pipe
    for (let i = 0; i <= N; i++) {
      const c = roadC(i);
      for (const vert of [false, true]) {
        const Q = (u0, y0, v0, u1, y1, v1) => vert ? [c + v0, y0, u0, c + v1, y1, u1] : [u0, y0, c + v0, u1, y1, c + v1];
        V(...Q(-lim, TF, -TW, lim, TC, TW));
        V(...Q(-lim, TF - 0.5, -0.6, lim, TF, 0.6));
        B(...Q(-lim, TF - 0.45, -0.6, lim, TF - 0.12, 0.6), water, 3);
        B(...Q(-lim, TC - 0.75, TW - 0.4, lim, TC - 0.45, TW - 0.1), T.dark, 1);
        for (let u = -lim + 5; u < lim; u += 10) if (Math.abs(((u + half) % (PLOT + ROAD)) - ROAD / 2) > 3) B(...Q(u - 0.35, TC - 0.08, -0.35, u + 0.35, TC, 0.35), lamp, 3);
      }
    }
    // stairwells: steps down from the street into the sewer, on one side of the tunnel
    const n = 14, d = 0.55, rise = -TF / n;
    for (const { Pt, a } of UG.wells) {
      const u0 = a + 14.5, [xa, za] = Pt(u0, 0.25), [xb, zb] = Pt(u0 + n * d, TW);
      V(xa, TC - 0.05, za, xb, 0.05, zb);
      for (let k = 0; k < n; k++) { const [x0, z0] = Pt(u0 + k * d, 0.25), [x1, z1] = Pt(u0 + (k + 1) * d, TW); B(x0, TF, z0, x1, -(k + 1) * rise, z1, conc); }
      const [rx0, rz0] = Pt(u0 - 0.1, 0.1), [rx1, rz1] = Pt(u0 + n * d, 0.25); B(rx0, 0, rz0, rx1, 0.9, rz1, T.trim); // a little rail on the street side
    }
    // manholes: a square hole in the street; drop in (grapple back out)
    for (const { Pt, a } of UG.holes) { const [xa, za] = Pt(a + 3.3, -2.0), [xb, zb] = Pt(a + 4.7, -0.7); V(xa, TC - 0.05, za, xb, 0.05, zb); }
    // rooms under some plots, each with a corridor to the nearest sewer and something worth the trip
    for (const Rm of UG.rooms) {
      const { P } = Rm, x0 = P.x0 + 3, z0 = P.z0 + 3, x1 = P.x1 - 3, z1 = P.z1 - 3, cx = P.cx, cz = P.cz;
      const side = R.i(0, 3); // which street the corridor goes to: 0 west, 1 east, 2 north, 3 south
      // the corridor runs from the sewer all the way to the middle of the room (so it always meets a cavern's chambers)
      if (side === 0) V(P.x0 - 4 + TW - 0.1, TF, cz - 1.3, cx, TF + 3, cz + 1.3);
      else if (side === 1) V(cx, TF, cz - 1.3, P.x1 + 4 - TW + 0.1, TF + 3, cz + 1.3);
      else if (side === 2) V(cx - 1.3, TF, P.z0 - 4 + TW - 0.1, cx + 1.3, TF + 3, cz);
      else V(cx - 1.3, TF, cz, cx + 1.3, TF + 3, P.z1 + 4 - TW + 0.1);
      if (Rm.type === 'cavern') {
        // a few overlapping chambers: uneven ceilings, rock spikes and glowing crystals
        const ch = [{ x0: cx - 5, z0: cz - 5, x1: cx + 5, z1: cz + 5 }];
        for (let k = 0; k < 4; k++) { const w = R.f(5, 9), h = R.f(5, 9), x = R.f(x0 + w / 2, x1 - w / 2), z = R.f(z0 + h / 2, z1 - h / 2); ch.push({ x0: x - w / 2, z0: z - h / 2, x1: x + w / 2, z1: z + h / 2 }); }
        for (const c of ch) V(c.x0, TF, c.z0, c.x1, R.f(-4.2, ROOM_C), c.z1);
        for (let k = 0; k < 9; k++) {
          const c = R.pick(ch), x = R.f(c.x0 + 0.8, c.x1 - 0.8), z = R.f(c.z0 + 0.8, c.z1 - 0.8);
          if (Math.hypot(x - cx, z - cz) < 2.5) continue;
          if (R.chance(0.5)) B(x - 0.35, TF, z - 0.35, x + 0.35, TF + R.f(1, 2.4), z + 0.35, shade(rock, 1.2));
          else B(x - 0.25, TF, z - 0.25, x + 0.25, TF + R.f(0.5, 1.4), z + 0.25, R.pick(T.walls), 3);
        }
        gun(cx, TF + 0.15, cz, R.pick([2, 3, 4]));
      } else {
        V(x0, TF, z0, x1, ROOM_C, z1);
        for (const px of [x0 + 6, x1 - 6]) for (const pz of [z0 + 6, z1 - 6]) B(px - 0.5, TF, pz - 0.5, px + 0.5, ROOM_C, pz + 0.5, conc); // pillars hold up the roof
        for (let px = x0 + 3; px < x1; px += 7) for (let pz = z0 + 3; pz < z1; pz += 7) B(px - 0.3, ROOM_C - 0.08, pz - 0.3, px + 0.3, ROOM_C, pz + 0.3, lamp, 3);
        if (Rm.type === 'pool') { // a sunken glowing pool in the middle, with stepping stones
          V(cx - 5, TF - 1.2, cz - 4, cx + 5, TF, cz + 4);
          B(cx - 5, TF - 1.1, cz - 4, cx + 5, TF - 0.3, cz + 4, water, 3);
          for (const sx of [-2.6, 0, 2.6]) B(cx + sx - 0.6, TF - 1.2, cz - 0.6, cx + sx + 0.6, TF - 0.05, cz + 0.6, conc);
          boost(cx, TF + 0.3, cz);
          gun(x0 + 2, TF + 0.15, z0 + 2, R.pick([1, 2, 3, 4]));
        } else {
          for (let k = 0; k < 6; k++) crate(R.f(x0 + 1.5, x1 - 1.5), R.f(z0 + 1.5, z1 - 1.5), TF, R.f(0.9, 1.5));
          gun(cx, TF + 0.15, cz, R.pick([1, 2, 3, 4]));
          boost(x1 - 2, TF + 0.35, z1 - 2);
        }
      }
    }
    // sinkholes: where a park pond used to be, a hole goes straight down into the room below
    for (const h of UG.sink || []) { V(h.x - 2.2, ROOM_C - 0.05, h.z - 2.2, h.x + 2.2, 6, h.z + 2.2, cuts); boost(h.x, TF + 0.35, h.z); }
    // a few things to grab down in the sewers too
    for (let i = 0; i <= N; i++) for (let j = 0; j < N; j++) if (R.chance(0.3)) {
      const c = roadC(i), u = plotMin(j) + PLOT * 0.5, v = -1.4;
      if (R.chance(0.5)) boost(c + v, TF + 0.35, u); else boost(u, TF + 0.35, c + v);
    }
    ground = subtractAll(ground, voids.concat(cuts), true);
    // holes to the surface take whatever was standing there with them
    if (cuts.length) {
      const keep = subtractAll(boxes.splice(0), cuts);
      boxes.push(...keep);
      for (let k = props.length - 1; k >= 0; k--) if (cuts.some(c => props[k].x > c.x0 - 0.8 && props[k].x < c.x1 + 0.8 && props[k].z > c.z0 - 0.8 && props[k].z < c.z1 + 0.8)) props.splice(k, 1);
    }
    // and nothing may hang inside the holes we just dug (crates and steps are added after, so they stay)
    for (const g of ground) boxes.push({ ...g, x0: r3(g.x0), y0: r3(g.y0), z0: r3(g.z0), x1: r3(g.x1), y1: r3(g.y1), z1: r3(g.z1) });
  }
}
