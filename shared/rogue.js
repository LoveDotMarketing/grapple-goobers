// Rogue-like mode: everything a Goober can collect, and how it changes their numbers.
// Used by BOTH the server (which is the judge) and the browser (so shots and movement feel right at once).
import { WEAPONS, MAX_HP } from './constants.js';

export const RG = {
  // One round before the final is a DOUBLE GOLD round. It is random, but more likely every round, and certain by round 6.
  // goldChance[n - 1] = the chance that round n is the one, if it has not happened yet.
  goldChance: [0.1, 0.18, 0.3, 0.45, 0.65, 1],
  // classRound = the shop before this round is where everyone picks a class
  rounds: 7, shopMs: 45000, classRound: 3, class2Round: 6, // class2Round: power up your class or add a second one
  startGold: 200, roundGold: 60,
  price: { gun: 45, wmod: 55, abil: 70, amod: 45, aug: 80, pow: 90, reroll: 25 },
  offers: 6, modsPerGun: 3, modsPerAbility: 3, // slots count DIFFERENT modifiers; getting the same one again stacks it
  cap: { rate: 4, crit: 1, leech: 0.6, speed: 2, cdMin: 0.25 }, // stacking stops here: fire speed x4, 100% lucky, 60% healing, run speed x2, cooldowns never below a quarter
  letterEvery: 20000, letterFirst: 9000, letterMove: 30000, letterGold: 20, // B-O-N-K letters: how often a new one appears, how often each one hops to a new spot, gold for a letter you already have
  draft: 3, startRerolls: 1, roundRerolls: 1, // free pick: choose 1 of this many before every round; re-roll tokens you start with and get each round
  // score and gold for bonking things
  player: { score: 100, gold: 75 },
  gremlin: [[10, 7.5], [50, 37.5], [12, 9], [12, 9], [15, 12], [12, 9]], // [score, gold] per HORDE kind (elites x2, mini bosses x8)
  bossPer: 12, bossGold: 0.75, bossKill: { score: 400, gold: 225 }, // 1 score per this much damage to a giant (and bossGold gold), plus a bonus for the last hit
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
// ---- powers: "WHEN this happens, DO that" ----
// Powers are built to feed each other. They share a few ideas:
//   * triggers: a hit, a bonk, a landing, an ability, moving fast, being close
//   * statuses: Burning (damage over time, spreads when its victim is bonked) and Chilled (slow, and takes +25% power damage)
//   * anything a power bonks counts as a bonk, so explosions can set off more explosions
// Every power stacks: each copy makes it stronger (see `per` text). tag = which class boosts it.
export const POWERS = {
  chain: { name: 'Chain Lightning', icon: '🌩️', tag: 'elem', desc: '25% of your hits arc lightning to 2 nearby enemies (18 damage)', per: '+1 arc and +6 damage' },
  burn: { name: 'Hot Shots', icon: '🔥', tag: 'elem', desc: 'Your hits set enemies on fire: 8 damage a second for 3 seconds. Fire spreads when a burning enemy is bonked', per: '+6 damage a second' },
  frost: { name: 'Brain Freeze', icon: '❄️', tag: 'elem', desc: 'Your hits chill enemies for 2.5 seconds: 35% slower, and they take +25% damage from powers', per: '+1 second' },
  trail: { name: 'Comet Trail', icon: '🌠', tag: 'elem', desc: 'Moving faster than 12 m/s leaves a trail of fire that burns enemies who touch it', per: 'trail lasts longer and burns hotter' },
  fireworks: { name: 'Fireworks', icon: '🎆', tag: 'show', desc: 'Everything you bonk explodes: 45 damage within 4.5 m. Yes, that can chain', per: '+20 damage and a bigger blast' },
  showoff: { name: 'Show-off', icon: '🎇', tag: 'show', desc: 'Using an ability sets off a nova around you: 40 damage within 5 m', per: '+25 damage' },
  seven: { name: 'Lucky Seven', icon: '🎰', tag: 'show', desc: 'Every 7th hit does triple damage with a bang', per: 'one hit sooner (6th, 5th…)' },
  orbit: { name: 'Orbitals', icon: '🪐', tag: 'body', desc: 'A glowing orb circles you and zaps whatever it touches for 14 damage', per: '+1 orb' },
  meteor: { name: 'Meteor Landing', icon: '☄️', tag: 'body', desc: 'Landing from a big fall makes a shockwave. The harder you land, the bigger it is (up to 120 damage)', per: '+40% damage' },
  static: { name: 'Static Field', icon: '⚡', tag: 'body', desc: 'Enemies within 4 m of you take 10 damage a second', per: '+1 m and +5 damage a second' },
  momentum: { name: 'Momentum', icon: '🏎️', tag: 'body', desc: 'Your guns do up to +50% damage the faster you are moving (full bonus at 22 m/s)', per: '+25% more' },
  berserk: { name: 'Last Laugh', icon: '😡', tag: 'body', desc: 'Your guns do up to +60% damage the lower your health is', per: '+30% more' },
  soul: { name: 'Soul Jar', icon: '🫙', tag: 'show', desc: 'Each bonk adds a charge (up to 8): +5% gun damage each. You glow more with every charge. Getting bonked empties the jar', per: '+4 charges' },
  hoard: { name: 'Dragon Hoard', icon: '🐉', tag: 'show', desc: 'Your guns do +1% damage for every 25 gold you are holding (up to +60%)', per: '+1% per 25 gold (and +30% cap)' },
};
// ---- classes: picked once, in the shop before round 3 ----
export const CLASSES = {
  bruiser: { name: 'Bruiser', icon: '🛡️', desc: '+40 max health and you take 15% less damage. Body powers (Orbitals, Meteor Landing, Static Field) are 50% stronger.' },
  speedster: { name: 'Speedster', icon: '🏃', desc: 'Run 15% faster with one extra air hop. Momentum counts double and your grapple reloads twice as fast.' },
  pyro: { name: 'Elementalist', icon: '🧪', desc: 'Fire, frost and lightning powers are 40% stronger and last 50% longer. Your hits can burn even without Hot Shots.' },
  sharp: { name: 'Sharpshooter', icon: '🎯', desc: '+20% gun damage, +10% lucky hits on every gun, and headshots do double damage instead of 1.5x.' },
  wizard: { name: 'Wizard', icon: '🧙', desc: 'Abilities are ready 25% sooner and 25% stronger, and every ability use sets off a small nova.' },
  tycoon: { name: 'Tycoon', icon: '💰', desc: '+50% gold, everything in the shop is 20% cheaper, and one extra re-roll every round.' },
  reaper: { name: 'Reaper', icon: '💀', desc: 'Every bonk heals 15 health and fills a Soul Jar (which holds twice as much). +10% of gun damage healed.' },
};
// what a class does when it is powered up (the round 6 choice), shown on its card
export const CLASS_UP = {
  bruiser: '+70 max health, 25% less damage taken, body powers 90% stronger',
  speedster: '25% faster, two extra air hops, Momentum counts triple, grapple reloads even faster',
  pyro: 'Element powers 70% stronger and last twice as long, built-in Hot Shots is stronger',
  sharp: '+35% gun damage, +20% lucky hits, headshots do 2.5x',
  wizard: 'Abilities 40% sooner and 45% stronger, a bigger nova on every ability',
  tycoon: '+90% gold, shop 35% cheaper, two extra re-rolls every round',
  reaper: 'Bonks heal 25, Soul Jar holds three times as much, 18% of gun damage healed',
};
// class level: 0 = not this class, 1 = has it (as first or second class), 2 = has it powered up
export const cl = (b, k) => !b ? 0 : b.cls === k ? (b.clsUp ? 2 : 1) : b.xcls && b.xcls.includes(k) ? 1 : 0;
// the number that goes with that level
export const lv = (b, k, none, one, two) => { const n = cl(b, k); return n === 2 ? two : n === 1 ? one : none; };
export const powCount = (b, k) => { let n = 0; if (b && b.pows) for (const a of b.pows) if (a === k) n++; return n; };
// how strong this Goober's power k is: the class bonus for its kind
export const powMul = (b, k) => { const t = POWERS[k].tag; return t === 'body' ? lv(b, 'bruiser', 1, 1.5, 1.9) : t === 'elem' ? lv(b, 'pyro', 1, 1.4, 1.7) : 1; };
export const priceOf = (o, b) => Math.round(RG.price[o.c] * lv(b, 'tycoon', 1, 0.8, 0.65));

// ---- small permanent bonuses found lying around the map ----
export const STATS = [
  { key: 'hp', name: '+6 max health', icon: '❤️', color: 0xff4d6d, label: '+6 HEALTH' },
  { key: 'speed', name: '+2% run speed', icon: '👟', color: 0xffd23f, label: '+2% SPEED' },
  { key: 'dmg', name: '+3% damage', icon: '💪', color: 0xff7b00, label: '+3% DAMAGE' },
  { key: 'rate', name: '+3% fire speed', icon: '⚡', color: 0x3fe0ff, label: '+3% FIRE SPEED' },
  { key: 'jump', name: '+3% jump height', icon: '🦘', color: 0x5be04a, label: '+3% JUMP' },
  { key: 'reroll', name: '+1 re-roll', icon: '🎲', color: 0xc65bff, label: '+1 RE-ROLL' }, // not a stat: a token for new offers in the shop
];

export const newBuild = () => ({ gold: RG.startGold, score: 0, mods: {}, abil: [null, null], amods: {}, augs: [], stats: [0, 0, 0, 0, 0, 0], rerolls: RG.startRerolls, draft: null, pows: [], cls: null, xcls: [], clsUp: false, pend: 0, r6: false, letters: 0, bonk: false });
// xcls = extra classes (at normal strength); clsUp = the first class is powered up (only ever once); pend = class choices waiting for the next shop;
// letters = which of B-O-N-K this Goober has found (bits 1, 2, 4, 8); bonk = the B-O-N-K reward has been given (only ever once)
export const BONK = 'BONK';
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
  if (!b) return { maxHp: MAX_HP, speed: 1, jump: 1, dmg: 1, rate: 1, gold: 1, airJumps: 0, abilCd: 1, taken: 1, head: 1.5, grapple: 1 };
  const s = b.stats, n = k => augCount(b, k);
  return {
    maxHp: Math.max(40, MAX_HP + s[0] * 6 + n('tank') * 35 - n('glass') * 25 + lv(b, 'bruiser', 0, 40, 70)),
    speed: Math.min(RG.cap.speed, (1 + s[1] * 0.02) * Math.pow(1.12, n('swift')) * lv(b, 'speedster', 1, 1.15, 1.25)),
    jump: 1 + s[4] * 0.03,
    dmg: (1 + s[2] * 0.03) * Math.pow(1.35, n('glass')) * lv(b, 'sharp', 1, 1.2, 1.35),
    rate: 1 + s[3] * 0.03,
    gold: 1 + 0.4 * n('greed') + lv(b, 'tycoon', 0, 0.5, 0.9),
    airJumps: n('hops') + lv(b, 'speedster', 0, 1, 2),
    abilCd: Math.pow(0.8, n('ready')) * lv(b, 'wizard', 1, 0.75, 0.6),
    taken: lv(b, 'bruiser', 1, 0.85, 0.75),        // share of damage that gets through
    head: lv(b, 'sharp', 1.5, 2, 2.5),            // headshot multiplier
    grapple: lv(b, 'speedster', 1, 0.5, 0.3),     // grapple reload time
  };
}

// Gun number w as this Goober actually fires it. frenzy = the Frenzy ability is running.
// Returns a copy of the gun with changed numbers, plus crit (chance of double damage) and leech (share healed).
// Every copy of a modifier counts again, so three Rapid Fires is 1.25 x 1.25 x 1.25.
export function gunFor(w, b, frenzy) {
  const W = WEAPONS[w];
  if (!b) return W;
  const m = b.mods[w] || [], st = bodyStats(b), G = { ...W, crit: lv(b, 'sharp', 0, 0.1, 0.2), leech: 0.1 * augCount(b, 'vamp') + lv(b, 'reaper', 0, 0.1, 0.18) };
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
  return { ...A, power: Math.pow(1.4, n('mighty')) * lv(b, 'wizard', 1, 1.25, 1.45), cd: A.cd * Math.max(RG.cap.cdMin, Math.pow(0.7, n('quick')) * bodyStats(b).abilCd), heal: 15 * n('soothing') };
}

// What a shop offer is: { c: 'gun' | 'wmod' | 'abil' | 'amod' | 'aug' | 'pow', k: key or gun number }
export function offerInfo(o) {
  if (o.c === 'gun') { const W = WEAPONS[o.k]; return { name: W.silly, icon: W.icon, desc: W.name, tag: 'Gun' }; }
  const T = { wmod: [WMODS, 'Gun modifier'], abil: [ABILITIES, 'Ability'], amod: [AMODS, 'Ability modifier'], aug: [AUGMENTS, 'Augment'], pow: [POWERS, 'Power'] }[o.c];
  const I = T[0][o.k];
  return { name: I.name, icon: I.icon, desc: I.desc, tag: T[1] };
}
