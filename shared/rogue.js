// Rogue-like mode: everything a Goober can collect, and how it changes their numbers.
// Used by BOTH the server (which is the judge) and the browser (so shots and movement feel right at once).
import { WEAPONS, MAX_HP } from './constants.js';

export const RG = {
  rounds: 7, shopMs: 30000, startGold: 200, roundGold: 60,
  price: { gun: 90, wmod: 110, abil: 140, amod: 90, aug: 160, reroll: 25 },
  offers: 6, modsPerGun: 3, modsPerAbility: 3, // slots count DIFFERENT modifiers; getting the same one again stacks it
  cap: { rate: 4, crit: 1, leech: 0.6, speed: 2, cdMin: 0.25 }, // stacking stops here: fire speed x4, 100% lucky, 60% healing, run speed x2, cooldowns never below a quarter
  draft: 3, startRerolls: 1, roundRerolls: 1, // free pick: choose 1 of this many before every round; re-roll tokens you start with and get each round
  // score and gold for bonking things
  player: { score: 100, gold: 50 },
  gremlin: [[10, 5], [50, 25], [12, 6], [12, 6], [15, 8], [12, 6]], // [score, gold] per HORDE kind
  bossPer: 12, bossKill: { score: 400, gold: 150 }, // 1 score per this much damage to a giant (gold is half), plus a bonus for the last hit
};

// Round plan: odd rounds are Goober vs Goober, even rounds are everyone vs the horde, round 7 is everyone vs everyone AND a giant.
export const roundKind = n => n >= RG.rounds ? 'final' : n % 2 ? 'pvp' : 'pve';
export const KIND_NAME = { pvp: '⚔️ Goober vs Goober', pve: '👹 Everyone vs the horde', final: '💥 FINAL: free-for-all with a giant' };

// ---- weapon modifiers: go on ONE gun (three different ones per gun; the same one again stacks) ----
export const WMODS = {
  rapid: { name: 'Rapid Fire', icon: '⚡', desc: 'Shoots 25% faster' },
  heavy: { name: 'Heavy Rounds', icon: '🏋️', desc: '+30% damage, shoots 10% slower' },
  lucky: { name: 'Lucky Shots', icon: '🍀', desc: '20% of hits do double damage' },
  leech: { name: 'Leech', icon: '🧛', desc: 'Heal for 15% of the damage this gun does' },
  wide: { name: 'Big Bang', icon: '💥', desc: 'Explosions 35% bigger. Other guns: 2 extra pellets or +15% damage' },
  steady: { name: 'Steady Aim', icon: '🎯', desc: 'Half the spread and +40% range. Rockets and grenades fly 30% faster' },
};
// ---- abilities: two slots, Q and E ----
// cd = seconds between uses. where = 'me' (the browser moves you) or 'server' (the server does it).
export const ABILITIES = {
  dash: { name: 'Zoom Dash', icon: '💨', cd: 5, where: 'me', desc: 'A burst of speed the way you are moving (or looking)' },
  blink: { name: 'Blink', icon: '✨', cd: 9, where: 'me', desc: 'Teleport 12 m the way you are looking' },
  leap: { name: 'Mega Leap', icon: '🚀', cd: 6, where: 'me', desc: 'Launch yourself high into the air' },
  snack: { name: 'Snack Break', icon: '🍩', cd: 20, where: 'server', desc: 'Heal 40 health' },
  bubble: { name: 'Bubble', icon: '🫧', cd: 18, where: 'server', desc: 'Nothing can hurt you for 2 seconds' },
  wave: { name: 'Bonk Wave', icon: '🌊', cd: 12, where: 'server', desc: 'A blast around you: up to 70 damage within 6 m (never hurts you)' },
  frenzy: { name: 'Frenzy', icon: '😤', cd: 22, where: 'server', desc: '5 seconds of +40% damage and fire speed' },
  bomb: { name: 'Big Bomb', icon: '🧨', cd: 10, where: 'server', desc: 'Lob a bomb: up to 150 damage in a huge blast' },
};
// ---- ability modifiers: go on ONE ability (three different ones per ability; the same one again stacks) ----
export const AMODS = {
  quick: { name: 'Quick', icon: '⏱️', desc: 'Ready again 30% sooner' },
  mighty: { name: 'Mighty', icon: '💪', desc: '40% stronger (damage, healing, distance or time)' },
  soothing: { name: 'Soothing', icon: '💗', desc: 'Using it also heals 15 health' },
};
// ---- augments: change the Goober itself (buying one again stacks it) ----
export const AUGMENTS = {
  tank: { name: 'Thick Skin', icon: '🛡️', desc: '+35 max health' },
  swift: { name: 'Zoomy Legs', icon: '👟', desc: 'Run 12% faster' },
  regen: { name: 'Regrow', icon: '🌱', desc: 'Heal 4 health a second when not hurt for 4 seconds' },
  thorns: { name: 'Spiky', icon: '🌵', desc: 'Anything that bites you takes 20 damage' },
  greed: { name: 'Gold Magnet', icon: '🧲', desc: '+40% gold from everything' },
  glass: { name: 'Glass Cannon', icon: '🔮', desc: '+35% damage, but -25 max health' },
  vamp: { name: 'Vampire', icon: '🦇', desc: 'Heal for 10% of all damage you do' },
  second: { name: 'Second Wind', icon: '🪽', desc: 'Once per round (per stack): instead of getting bonked you drop to 1 health with a 2 second bubble' },
  hops: { name: 'Air Hop', icon: '🦘', desc: 'One extra jump in mid-air (per stack)' },
  gift: { name: 'Parting Gift', icon: '🎁', desc: 'You explode when you get bonked (bigger with every stack)' },
  ready: { name: 'Fidgety', icon: '🌀', desc: 'All abilities are ready 20% sooner' },
  hunter: { name: 'Gremlin Hunter', icon: '🏹', desc: '+40% damage to gremlins and giants' },
};
// ---- small permanent bonuses found lying around the map ----
export const STATS = [
  { key: 'hp', name: '+6 max health', icon: '❤️', color: 0xff4d6d, label: '+6 HEALTH' },
  { key: 'speed', name: '+2% run speed', icon: '👟', color: 0xffd23f, label: '+2% SPEED' },
  { key: 'dmg', name: '+3% damage', icon: '💪', color: 0xff7b00, label: '+3% DAMAGE' },
  { key: 'rate', name: '+3% fire speed', icon: '⚡', color: 0x3fe0ff, label: '+3% FIRE SPEED' },
  { key: 'jump', name: '+3% jump height', icon: '🦘', color: 0x5be04a, label: '+3% JUMP' },
  { key: 'reroll', name: '+1 re-roll', icon: '🎲', color: 0xc65bff, label: '+1 RE-ROLL' }, // not a stat: a token for new offers in the shop
];

export const newBuild = () => ({ gold: RG.startGold, score: 0, mods: {}, abil: [null, null], amods: {}, augs: [], stats: [0, 0, 0, 0, 0, 0], rerolls: RG.startRerolls, draft: null });
// how many of augment k this Goober has (they stack)
export const augCount = (b, k) => { let n = 0; if (b) for (const a of b.augs) if (a === k) n++; return n; };
// a list like ['rapid', 'rapid', 'lucky'] as [['rapid', 2], ['lucky', 1]] (oldest first)
export function stacks(list) {
  const m = new Map();
  for (const k of list || []) m.set(k, (m.get(k) || 0) + 1);
  return [...m];
}
// Add modifier k to a gun's or ability's list. The same one again just stacks; a new one past the limit pushes out the oldest kind.
export function addMod(list, k, limit) {
  if (!list.includes(k)) { const kinds = stacks(list); if (kinds.length >= limit) { const old = kinds[0][0]; for (let i = list.length - 1; i >= 0; i--) if (list[i] === old) list.splice(i, 1); } }
  list.push(k);
}

// The Goober's own numbers after augments and map bonuses.
export function bodyStats(b) {
  if (!b) return { maxHp: MAX_HP, speed: 1, jump: 1, dmg: 1, rate: 1, gold: 1, airJumps: 0, abilCd: 1 };
  const s = b.stats, n = k => augCount(b, k);
  return {
    maxHp: Math.max(40, MAX_HP + s[0] * 6 + n('tank') * 35 - n('glass') * 25),
    speed: Math.min(RG.cap.speed, (1 + s[1] * 0.02) * Math.pow(1.12, n('swift'))),
    jump: 1 + s[4] * 0.03,
    dmg: (1 + s[2] * 0.03) * Math.pow(1.35, n('glass')),
    rate: 1 + s[3] * 0.03,
    gold: 1 + 0.4 * n('greed'),
    airJumps: n('hops'),
    abilCd: Math.pow(0.8, n('ready')),
  };
}

// Gun number w as this Goober actually fires it. frenzy = the Frenzy ability is running.
// Returns a copy of the gun with changed numbers, plus crit (chance of double damage) and leech (share healed).
// Every copy of a modifier counts again, so three Rapid Fires is 1.25 x 1.25 x 1.25.
export function gunFor(w, b, frenzy) {
  const W = WEAPONS[w];
  if (!b) return W;
  const m = b.mods[w] || [], st = bodyStats(b), G = { ...W, crit: 0, leech: 0.1 * augCount(b, 'vamp') };
  let dmg = st.dmg, rate = st.rate;
  for (const k of m) {
    if (k === 'rapid') rate *= 1.25;
    else if (k === 'heavy') { dmg *= 1.3; rate *= 0.9; }
    else if (k === 'lucky') G.crit += 0.2;
    else if (k === 'leech') G.leech += 0.15;
    else if (k === 'wide') { if (W.kind === 'proj') G.radius *= 1.35; else if (W.pellets > 1) G.pellets += 2; else dmg *= 1.15; }
    else if (k === 'steady') { if (W.kind === 'proj') G.speed *= 1.3; else { G.spread *= 0.5; G.range *= 1.4; } }
  }
  if (frenzy) { dmg *= 1.4; rate *= 1.4; }
  G.crit = Math.min(RG.cap.crit, G.crit); G.leech = Math.min(RG.cap.leech, G.leech);
  if (W.kind === 'proj') { G.radius = Math.min(G.radius, 16); G.speed = Math.min(G.speed, 110); } else G.pellets = Math.min(G.pellets, 20);
  G.dmg = W.dmg * dmg; G.cd = W.cd / Math.min(RG.cap.rate, rate);
  return G;
}

// How strong an ability is and how long until it is ready again, in seconds. Modifiers stack: Mighty x1.4 each, Quick -30% each.
export function abilityFor(k, b) {
  const A = ABILITIES[k], m = (b && b.amods[k]) || [], n = x => m.filter(y => y === x).length;
  return { ...A, power: Math.pow(1.4, n('mighty')), cd: A.cd * Math.max(RG.cap.cdMin, Math.pow(0.7, n('quick')) * bodyStats(b).abilCd), heal: 15 * n('soothing') };
}

// What a shop offer is: { c: 'gun' | 'wmod' | 'abil' | 'amod' | 'aug', k: key or gun number }
export function offerInfo(o) {
  if (o.c === 'gun') { const W = WEAPONS[o.k]; return { name: W.silly, icon: W.icon, desc: W.name, tag: 'Gun' }; }
  const T = { wmod: [WMODS, 'Gun modifier'], abil: [ABILITIES, 'Ability'], amod: [AMODS, 'Ability modifier'], aug: [AUGMENTS, 'Augment'] }[o.c];
  const I = T[0][o.k];
  return { name: I.name, icon: I.icon, desc: I.desc, tag: T[1] };
}
