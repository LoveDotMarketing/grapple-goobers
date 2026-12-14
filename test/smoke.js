// Quick health check: builds lots of random maps and makes sure spawns are clear,
// pickups are reachable-looking, path-finding works and bots can run around without errors.
import { generateMap } from '../shared/mapgen.js';
import { World, stepPlayer, EYE } from '../shared/physics.js';
import { NavGrid, initBot, updateBot } from '../server/bots.js';

let problems = 0;
const bad = msg => { problems++; console.log('  PROBLEM: ' + msg); };

for (const size of ['small', 'medium', 'large']) {
  let boxes = 0, guns = 0, boosts = 0, noPath = 0, paths = 0, t0 = Date.now();
  const kinds = {};
  for (let seed = 1; seed <= 40; seed++) {
    const map = generateMap(seed * 7919, size), world = new World(map), nav = new NavGrid(world);
    boxes += map.boxes.length; guns += map.gunSpots.length; boosts += map.boostSpots.length;
    for (const k of map.kinds) kinds[k] = (kinds[k] || 0) + 1;
    for (const b of map.boxes) for (const v of [b.x0, b.y0, b.z0, b.x1, b.y1, b.z1]) if (!Number.isFinite(v)) bad(`seed ${seed}: box has a bad number`);
    for (const s of map.spawns) if (world.hit(s.x, s.y, s.z) >= 0) bad(`seed ${seed} ${size}: spawn inside a wall at ${s.x},${s.z}`);
    for (const g of [...map.gunSpots, ...map.boostSpots]) {
      if (world.hit(g.x, g.y + 0.05, g.z) >= 0) bad(`seed ${seed} ${size}: pickup blocked at ${g.x},${g.y},${g.z}`);
      const below = world.raycast(g.x, g.y + 0.3, g.z, 0, -1, 0, 3);
      if (!below) bad(`seed ${seed} ${size}: pickup floating with no floor at ${g.x},${g.y},${g.z}`);
    }
    const a = map.spawns[0];
    for (const s of map.spawns) { paths++; if (!nav.path(a.x, a.z, s.x, s.z)) noPath++; }

    // a player sprinting and jumping around
    const p = { x: a.x, y: a.y, z: a.z, vx: 0, vy: 0, vz: 0, onGround: false, grapple: null, grappleT: 0 };
    for (let i = 0; i < 600; i++) {
      const ang = i * 0.02;
      if (i % 120 === 60) { const h = world.raycast(p.x, p.y + EYE, p.z, Math.cos(ang) * 0.8, 0.6, Math.sin(ang) * 0.8, 60); if (h) { p.grapple = { x: h.x, y: h.y, z: h.z }; p.grappleT = 0; } }
      if (i % 120 === 110) p.grapple = null;
      stepPlayer(world, p, { wx: Math.cos(ang), wz: Math.sin(ang), jump: i % 40 === 0, speed: 1, jumpMul: 1, grav: 1, hang: true }, 1 / 60);
      if (![p.x, p.y, p.z].every(Number.isFinite) || p.y < (map.bed || 0) - 0.01) { bad(`seed ${seed} ${size}: player position went wrong (${p.x},${p.y},${p.z})`); break; }
      if (!p.grapple && world.hit(p.x, p.y, p.z) >= 0) { bad(`seed ${seed} ${size}: player ended up inside a wall`); break; }
    }

    // bots for 20 simulated seconds
    if (seed <= 6) {
      const G = { world, nav, map, settings: { skill: 'hard' }, ents: new Map(), pickups: map.gunSpots.map(g => ({ k: 'g', t: g.w, x: g.x, y: g.y, z: g.z, on: true })) };
      let shots = 0;
      for (let i = 0; i < 6; i++) {
        const s = map.spawns[i % map.spawns.length];
        const b = { id: i + 1, bot: true, x: s.x, y: s.y, z: s.z, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, onGround: false, grapple: null, grappleT: 0, alive: true, inv: 15, cur: 0, boosts: [0, 0, 0], nextFire: 0, safeUntil: 0 };
        initBot(b); G.ents.set(b.id, b);
      }
      let now = 1000, moved = 0;
      const start = [...G.ents.values()].map(b => [b.x, b.z]);
      for (let i = 0; i < 600; i++) {
        now += 33;
        for (const b of G.ents.values()) {
          updateBot(b, G, 0.033, now, true, { botFire(bt, sk, n) { bt.nextFire = n + 500; shots++; } });
          if (![b.x, b.y, b.z, b.yaw, b.pitch].every(Number.isFinite)) { bad(`seed ${seed} ${size}: bot went NaN`); i = 1e9; break; }
        }
      }
      [...G.ents.values()].forEach((b, i) => { moved += Math.hypot(b.x - start[i][0], b.z - start[i][1]); });
      if (moved < 10) bad(`seed ${seed} ${size}: bots barely moved (${moved.toFixed(1)} m total)`);
      if (seed === 1) console.log(`  bots on ${size}: moved ${moved.toFixed(0)} m total, fired ${shots} times`);
    }
  }
  console.log(`${size}: avg ${Math.round(boxes / 40)} boxes, ${(guns / 40).toFixed(1)} gun spots, ${(boosts / 40).toFixed(1)} boost spots, ` +
    `${noPath}/${paths} spawn paths missing, ${Date.now() - t0} ms  | plots: ${JSON.stringify(kinds)}`);
}
console.log(problems ? `\n${problems} problem(s) found.` : '\nAll good!');
process.exit(problems ? 1 : 0);
