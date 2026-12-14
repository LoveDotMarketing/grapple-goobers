// Cutting boxes apart. Everything in a map is an axis-aligned box, so "blow a hole in it" means
// "take box A, remove the part inside box C, and keep what is left as up to six smaller boxes".
// Used by the map generator (to dig the underground) and by the server (explosions, bullets, giants).

const MIN = 0.12; // bits thinner than this are thrown away

export const overlaps = (a, c) => a.x1 > c.x0 && a.x0 < c.x1 && a.y1 > c.y0 && a.y0 < c.y1 && a.z1 > c.z0 && a.z0 < c.z1;
const r3 = v => Math.round(v * 1000) / 1000;

// What is left of box a after cutting box c out of it: a list of boxes (same colour and flags as a).
// keepThin = keep slivers too (used when the result must stay watertight, like the ground).
export function subtract(a, c, keepThin = false) {
  if (!overlaps(a, c)) return [a];
  const out = [], min = keepThin ? 0.01 : MIN;
  const push = (x0, y0, z0, x1, y1, z1) => {
    if (x1 - x0 < min || y1 - y0 < min || z1 - z0 < min) return;
    out.push({ x0: r3(x0), y0: r3(y0), z0: r3(z0), x1: r3(x1), y1: r3(y1), z1: r3(z1), c: a.c, f: a.f });
  };
  const cy0 = Math.max(a.y0, c.y0), cy1 = Math.min(a.y1, c.y1);
  const cx0 = Math.max(a.x0, c.x0), cx1 = Math.min(a.x1, c.x1);
  // below and above the cut: full width
  push(a.x0, a.y0, a.z0, a.x1, cy0, a.z1);
  push(a.x0, cy1, a.z0, a.x1, a.y1, a.z1);
  // the cut's own height band: left and right of it (full depth)
  push(a.x0, cy0, a.z0, cx0, cy1, a.z1);
  push(cx1, cy0, a.z0, a.x1, cy1, a.z1);
  // and in front and behind it (only as wide as the cut)
  push(cx0, cy0, a.z0, cx1, cy1, Math.max(a.z0, c.z0));
  push(cx0, cy0, Math.min(a.z1, c.z1), cx1, cy1, a.z1);
  return out;
}
// cut every box in cuts out of every box in list (generator use: returns a new list)
export function subtractAll(list, cuts, keepThin = false) {
  let cur = list;
  for (const c of cuts) {
    const next = [];
    for (const a of cur) { if (overlaps(a, c)) next.push(...subtract(a, c, keepThin)); else next.push(a); }
    cur = next;
  }
  return cur;
}
