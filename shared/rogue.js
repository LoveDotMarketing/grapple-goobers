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
  price: { gun: 45, wmod: 55, gm2: 75, gm3: 130, abil: 70, amod: 45, aug: 80, pow: 90, reroll: 25 },
  // how likely the rarer gun modifiers are to turn up (a plain one is 1). Tier 2 gets likelier with every item you have banished;
  // tier 3 cannot appear before round 3 and gets likelier every round after.
  tier2: 0.28, tier2PerBan: 0.3, tier3From: 3, tier3PerRound: 0.13,
  offers: 6, modsPerGun: 3, modsPerAbility: 3, // slots count DIFFERENT modifiers; getting the same one again stacks it
  cap: { rate: 4, crit: 1, leech: 0.6, speed: 2, cdMin: 0.25 }, // stacking stops here: fire speed x4, 100% lucky, 60% healing, run speed x2, cooldowns never below a quarter
  letterEvery: 20000, letterFirst: 9000, letterMove: 30000, letterGold: 20, // B-O-N-K letters: how often a new one appears, how often each one hops to a new spot, gold for a letter you already have
  draft: 3, startRerolls: 1, roundRerolls: 1, // free pick: choose 1 of this many before every round; re-roll tokens you start with and get each round
  // score and gold for bonking things
  player: { score: 100, gold: 75 },
  gremlin: [[10, 7.5], [50, 37.5], [12, 9], [12, 9], [15, 12], [12, 9]], // [score, gold] per HORDE kind (elites x2, mini bosses x8)
  slotCost: 10, // a gamble machine's first play; every play doubles it (per Goober, per kind of machine, back to this every round)
  bossPer: 12, bossGold: 0.75, bossKill: { score: 400, gold: 225 }, // 1 score per this much damage to a giant (and bossGold gold), plus a bonus for the last hit
};

// Round plan: odd rounds are Goober vs Goober, even rounds are everyone vs the horde, round 7 is everyone vs everyone AND a giant.
export const roundKind = n => n >= RG.rounds ? 'final' : n % 2 ? 'pvp' : 'pve';
export const KIND_NAME = { pvp: '⚔️ Goober vs Goober', pve: '👹 Everyone vs the horde', final: '💥 FINAL: free-for-all with a giant' };

// ---- weapon modifiers: go on ONE gun (three different ones per gun; the same one again stacks) ----
export const WMODS = {
  rapid: { name: 'Rapid Fire', icon: '⚡', desc: 'Shoots 25% faster' },
  heavy: { name: 'Heavy Rounds', icon: '🏋️', desc: '+30% damage, shoots 10% slower. Past 3 stacks each one adds half as much' },
  lucky: { name: 'Lucky Shots', icon: '🍀', desc: '20% of hits do double damage' },
  leech: { name: 'Leech', icon: '🧛', desc: 'Heal for 15% of the damage this gun does' },
  wide: { name: 'Big Bang', icon: '💥', desc: 'Explosions 35% bigger. Other guns: 2 extra pellets or +15% damage' },
  steady: { name: 'Steady Aim', icon: '🎯', desc: 'Half the spread and +40% range. Rockets and grenades fly 30% faster' },
};
// ---- tier 2 and tier 3 gun modifiers: each belongs to ONE gun and only turns up if you own that gun ----
// Tier 2 ("signature") changes how that gun plays. Tier 3 ("legendary") gives it something outrageous. You can have each one once.
export const GMODS = {
  p_fan: { gun: 0, tier: 2, name: 'Fan the Hammer', icon: '🤠', desc: 'Pew Pew shoots 60% faster, but sprays' },
  p_mark: { gun: 0, tier: 2, name: 'Marked', icon: '🎯', desc: 'Pew Pew hits mark the target: it takes 25% more damage from everything for 3 seconds' },
  p_golden: { gun: 0, tier: 3, name: 'Golden Gun', icon: '🏆', desc: 'A Pew Pew hit on anything below 40% health bonks it outright (giants take triple damage instead)' },
  s_double: { gun: 1, tier: 2, name: 'Double Barrel', icon: '✌️', desc: 'Ka-Blammo fires two blasts per click' },
  s_fire: { gun: 1, tier: 2, name: "Dragon's Breath", icon: '🐲', desc: 'Ka-Blammo pellets set targets on fire' },
  s_storm: { gun: 1, tier: 3, name: 'Shrapnel Storm', icon: '🌪️', desc: 'Everything a Ka-Blammo blast hits explodes' },
  r_cluster: { gun: 2, tier: 2, name: 'Cluster Rocket', icon: '🎇', desc: 'When a Big Whoosh rocket goes off, three glowing bomblets fly out and explode around it a second later' },
  r_jet: { gun: 2, tier: 2, name: 'Rocket Jumper', icon: '🦵', desc: 'Your own rockets never hurt you (they still launch you)' },
  r_nuke: { gun: 2, tier: 3, name: 'Mini Nuke', icon: '☢️', desc: 'Big Whoosh: double the blast size and 80% more damage, but it reloads slower' },
  g_impact: { gun: 3, tier: 2, name: 'Impact Fuse', icon: '💢', desc: 'Bloop Tube grenades go off the moment they touch anything' },
  g_napalm: { gun: 3, tier: 2, name: 'Napalm', icon: '🔥', desc: 'Bloop Tube blasts leave a patch of fire behind' },
  g_hole: { gun: 3, tier: 3, name: 'Black Hole', icon: '🕳️', desc: 'Bloop Tube grenades open a black hole that drags enemies in for 2 seconds, then blows up huge' },
  b_long: { gun: 4, tier: 2, name: 'Five-Round Burst', icon: '🖐️', desc: 'Rat-a-Tat fires 5 shots per burst' },
  b_chill: { gun: 4, tier: 2, name: 'Cryo Rounds', icon: '🧊', desc: 'Rat-a-Tat hits chill and slow the target' },
  b_laser: { gun: 4, tier: 3, name: 'Lightning Rifle', icon: '⚡', desc: 'Every Rat-a-Tat hit arcs lightning to 3 nearby enemies' },
};
// ---- mythic powers: the third B-O-N-K reward. You get to pick one. ----
export const MYTHICS = {
  phoenix: { name: 'Phoenix', icon: '🐦‍🔥', desc: 'When you would be bonked you rise again on the spot at full health in a burst of fire (once every 45 seconds)' },
  storm: { name: 'Storm Caller', icon: '⛈️', desc: 'Every 4 seconds lightning strikes the 3 nearest enemies within 25 m' },
  midas: { name: 'Midas Touch', icon: '👑', desc: 'Double gold from everything, and every bonk heals you 10' },
  twin: { name: 'Double Trouble', icon: '👯', desc: 'Your guns, rams and abilities all do double damage' },
  ghost: { name: 'Ghost Walk', icon: '👻', desc: 'After every bonk nothing can hurt you for 1.5 seconds' },
};

// ---- abilities: two slots, Q and E ----
// cd = seconds between uses. where = 'me' (the browser moves you) or 'server' (the server does it).
export const ABILITIES = {
  dash: { name: 'Zoom Dash', icon: '💨', cd: 5, where: 'me', desc: 'A burst of speed the way you are moving (or looking), smashing through walls in the way' },
  blink: { name: 'Blink', icon: '✨', cd: 9, where: 'me', desc: 'Teleport 12 m the way you are looking' },
  leap: { name: 'Mega Leap', icon: '🚀', cd: 6, where: 'me', desc: 'Launch yourself high into the air' },
  snack: { name: 'Snack Break', icon: '🍩', cd: 20, where: 'server', desc: 'Heal 40 health' },
  bubble: { name: 'Bubble', icon: '🫧', cd: 18, where: 'server', desc: 'Nothing can hurt you for 2 seconds' },
  wave: { name: 'Bonk Wave', icon: '🌊', cd: 12, where: 'server', desc: 'A blast around you: up to 70 damage within 6 m (never hurts you), and the walls around you are blown away' },
  frenzy: { name: 'Frenzy', icon: '😤', cd: 22, where: 'server', desc: '5 seconds of +40% damage and fire speed' },
  bomb: { name: 'Big Bomb', icon: '🧨', cd: 10, where: 'server', desc: 'Lob a bomb: up to 150 damage in a huge blast' },
  splash: { name: 'Water Balloon', icon: '💦', cd: 9, where: 'server', desc: 'Lob a balloon that soaks everything where it bursts: fires go out and enemies get Wet (lightning hurts them 50% more; chill a wet enemy and it freezes solid)' },
  freeze: { name: 'Cold Snap', icon: '🧊', cd: 14, where: 'server', desc: 'Everything within 7 m freezes: water turns to slippery ice, fires go out, enemies are chilled, and blown-up bits nearby are patched with ice' },
  dig: { name: 'Burrow', icon: '⛏️', cd: 12, where: 'server', desc: 'Blow a shaft straight down through the floor under you and drop into whatever is below' },
};
// ---- ability modifiers: go on ONE ability (three different ones per ability; the same one again stacks) ----
export const AMODS = {
  quick: { name: 'Quick', icon: '⏱️', desc: 'Ready again 30% sooner' },
  mighty: { name: 'Mighty', icon: '💪', desc: '40% stronger (damage, healing, distance or time). Past 3 stacks each one adds half as much' },
  soothing: { name: 'Soothing', icon: '💗', desc: 'Using it also heals 15 health' },
};
// ---- augments: change the Goober itself (buying one again stacks it) ----
export const AUGMENTS = {
  tank: { name: 'Thick Skin', icon: '🛡️', desc: '+35 max health' },
  swift: { name: 'Zoomy Legs', icon: '👟', desc: 'Run 12% faster' },
  regen: { name: 'Regrow', icon: '🌱', desc: 'Heal 4 health a second when not hurt for 4 seconds' },
  thorns: { name: 'Spiky', icon: '🌵', desc: 'Anything that bites or rams you takes 20 damage (and gets your on-hit powers)' },
  greed: { name: 'Gold Magnet', icon: '🧲', desc: '+40% gold from everything' },
  glass: { name: 'Glass Cannon', icon: '🔮', desc: '+35% damage (all of it), but -25 max health. Past 3 stacks each one adds half as much' },
  vamp: { name: 'Vampire', icon: '🦇', desc: 'Heal for 10% of all damage you do: guns, rams, abilities and powers' },
  second: { name: 'Second Wind', icon: '🪽', desc: 'Once per round (per stack): instead of getting bonked you drop to 1 health with a 2 second bubble' },
  hops: { name: 'Air Hop', icon: '🦘', desc: 'One extra jump in mid-air (per stack)' },
  gift: { name: 'Parting Gift', icon: '🎁', desc: 'You explode when you get bonked (bigger with every stack)' },
  ready: { name: 'Fidgety', icon: '🌀', desc: 'All abilities are ready 20% sooner' },
  hunter: { name: 'Gremlin Hunter', icon: '🏹', desc: '+40% damage to gremlins and giants, from anything you do' },
  ram: { name: 'Battering Ram', icon: '🐏', desc: 'Smashing through walls at speed costs you no health, and every smash or ram knocks out a shockwave: 30 damage within 4 m (+15 per stack). Rams hit 30% harder' },
  demo: { name: 'Demolisher', icon: '🏗️', desc: 'Your bullets wear the map down 50% faster and your blasts dig 40% bigger holes' },
  // made for builds without guns
  bumper: { name: 'Bumper Car', icon: '🚗', desc: 'You ram whatever you run into, even at a jog (6 m/s): it hurts them and bounces them away. Each stack: +12 damage per ram and 25% harder bounces' },
  holster: { name: 'Holstered', icon: '🤜', desc: 'Your guns do half damage, but rams, abilities and powers do +40% (each stack: +40% more). Gun boosts and on-hit powers work on rams and abilities too' },
  recharge: { name: 'Recharge', icon: '🔋', desc: 'Every bonk takes 1.5 seconds off both ability cooldowns (+1.5 s per stack)' },
};
// ---- powers: "WHEN this happens, DO that" ----
// Powers are built to feed each other. They share a few ideas:
//   * triggers: a hit, a bonk, a landing, an ability, moving fast, being close
//   * statuses: Burning (damage over time, spreads when its victim is bonked) and Chilled (slow, and takes +25% power damage)
//   * anything a power bonks counts as a bonk, so explosions can set off more explosions
// Every power stacks: each copy makes it stronger (see `per` text). tag = which class boosts it.
export const POWERS = {
  chain: { name: 'Chain Lightning', icon: '🌩️', tag: 'elem', desc: '25% of your hits (gun, ram or ability) arc lightning to 2 nearby enemies (18 damage)', per: '+1 arc and +6 damage' },
  burn: { name: 'Hot Shots', icon: '🔥', tag: 'elem', desc: 'Your hits (gun, ram or ability) set enemies on fire: 8 damage a second for 3 seconds. Fire spreads when a burning enemy is bonked', per: '+6 damage a second' },
  frost: { name: 'Brain Freeze', icon: '❄️', tag: 'elem', desc: 'Your hits (gun, ram or ability) chill enemies for 2.5 seconds: 35% slower, and they take +25% damage from powers', per: '+1 second' },
  trail: { name: 'Comet Trail', icon: '🌠', tag: 'elem', desc: 'Moving faster than 12 m/s leaves a trail of fire that burns enemies who touch it', per: 'trail lasts longer and burns hotter' },
  fireworks: { name: 'Fireworks', icon: '🎆', tag: 'show', desc: 'Everything you bonk explodes: 45 damage within 4.5 m. Yes, that can chain', per: '+20 damage and a bigger blast' },
  showoff: { name: 'Show-off', icon: '🎇', tag: 'show', desc: 'Using an ability sets off a nova around you: 40 damage within 5 m', per: '+25 damage' },
  seven: { name: 'Lucky Seven', icon: '🎰', tag: 'show', desc: 'Every 7th hit (gun, ram or ability) does triple damage with a bang', per: 'one hit sooner (6th, 5th…)' },
  orbit: { name: 'Orbitals', icon: '🪐', tag: 'body', desc: 'A glowing orb circles you and zaps whatever it touches for 14 damage', per: '+1 orb' },
  meteor: { name: 'Meteor Landing', icon: '☄️', tag: 'body', desc: 'Landing from a big fall makes a shockwave. The harder you land, the bigger it is (up to 120 damage)', per: '+40% damage' },
  static: { name: 'Static Field', icon: '⚡', tag: 'body', desc: 'Enemies within 4 m of you take 10 damage a second', per: '+1 m and +5 damage a second' },
  momentum: { name: 'Momentum', icon: '🏎️', tag: 'body', desc: 'Your guns, rams and abilities do up to +50% damage the faster you are moving (full bonus at 22 m/s). You smash and ram at 1.5 m/s less', per: '+25% more' },
  berserk: { name: 'Last Laugh', icon: '😡', tag: 'body', desc: 'Your guns, rams and abilities do up to +60% damage the lower your health is', per: '+30% more' },
  soul: { name: 'Soul Jar', icon: '🫙', tag: 'show', desc: 'Each bonk adds a charge (up to 8): +5% damage each (guns, rams and abilities). You glow more with every charge. Getting bonked empties the jar', per: '+4 charges' },
  slip: { name: 'Slipstream', icon: '💨', tag: 'body', desc: '+8% top speed and +12% grapple pull, you can smash and ram at 1.5 m/s less, and smashing through things no longer slows you down', per: '+8% speed, +12% pull, 1.5 m/s less' },
  rubble: { name: 'Rubble Rain', icon: '🪨', tag: 'show', desc: 'Whenever you break a piece of the map, chunks fly out and hit enemies within 4 m for 16 damage', per: '+10 damage and +1 m' },
  hoard: { name: 'Dragon Hoard', icon: '🐉', tag: 'show', desc: 'Your guns, rams and abilities do +1% damage for every 25 gold you are holding (up to +60%)', per: '+1% per 25 gold (and +30% cap)' },
};
// ---- classes: picked once, in the shop before round 3 ----
// ---- match mutators: every rogue-like match rolls ONE, so no two matches favour the same builds ----
export const MUTATORS = {
  bumper: { name: 'Bumper Cars', icon: '🚗', desc: 'Everyone rams at 4 m/s less and rams hit 50% harder' },
  arcane: { name: 'Arcane Storm', icon: '🔮', desc: 'Abilities are ready 30% sooner and 20% stronger, and ability modifiers turn up twice as often' },
  wild: { name: 'Wild Elements', icon: '🌪️', desc: 'Fire, frost and lightning powers are 40% stronger and turn up twice as often' },
  guns: { name: 'Gun Show', icon: '🔫', desc: 'Gun modifiers are 30% cheaper, and signature and legendary ones turn up twice as often' },
  glass: { name: 'Glass Houses', icon: '🪟', desc: 'Everyone has 25% less health but does 25% more damage' },
  gold: { name: 'Gold Rush', icon: '💰', desc: '+50% gold from everything and re-rolls cost half' },
  bodies: { name: 'Big Bodies', icon: '💪', desc: 'Body powers (Orbitals, Meteor, Static, Momentum, Last Laugh, Slipstream) are 40% stronger and turn up twice as often' },
};
export const mut = (b, k) => !!b && b.mut === k; // is this match's mutator k?
// ---- hot items: every match, a handful of things are 30% off and turn up twice as often (see the 🔥 on the shop card) ----
export const HOT_N = 8, HOT_OFF = 0.7;
export const isHot = (b, o) => !!b && !!b.hot && b.hot.includes(o.c + ':' + o.k);
// stacking past 3: each extra copy counts half (so piling on one thing is never the only plan)
export const soft = n => n <= 3 ? n : 3 + (n - 3) * 0.5;

export const CLASSES = {
  bruiser: { name: 'Bruiser', icon: '🛡️', desc: '+40 max health and you take 15% less damage. Body powers (Orbitals, Meteor Landing, Static Field) are 50% stronger. Smashing through walls costs half the health and your rams hit 40% harder.' },
  speedster: { name: 'Speedster', icon: '🏃', desc: 'Run 15% faster with one extra air hop. Momentum counts double, your grapple reloads twice as fast and pulls 10% harder, and you smash through walls at 3 m/s less with 30% harder rams.' },
  pyro: { name: 'Elementalist', icon: '🧪', desc: 'Fire, frost and lightning powers are 40% stronger and last 50% longer, and the fire, water and ice you leave on the map is 40% more. Your hits can burn even without Hot Shots.' },
  sharp: { name: 'Sharpshooter', icon: '🎯', desc: '+20% gun damage, +10% lucky hits on every gun, and headshots do double damage instead of 1.5x.' },
  wizard: { name: 'Wizard', icon: '🧙', desc: 'Abilities are ready 25% sooner and 25% stronger, and every ability use sets off a small nova.' },
  tycoon: { name: 'Tycoon', icon: '💰', desc: '+50% gold, everything in the shop is 20% cheaper, and one extra re-roll every round.' },
  reaper: { name: 'Reaper', icon: '💀', desc: 'Every bonk heals 15 health and fills a Soul Jar (which holds twice as much). +10% of all damage you do is healed.' },
};
// what a class does when it is powered up (the round 6 choice), shown on its card
export const CLASS_UP = {
  bruiser: '+70 max health, 25% less damage taken, body powers 90% stronger',
  speedster: '25% faster, two extra air hops, Momentum counts triple, grapple reloads even faster',
  pyro: 'Element powers 70% stronger and last twice as long, 70% more fire, water and ice on the map, built-in Hot Shots is stronger',
  sharp: '+35% gun damage, +20% lucky hits, headshots do 2.5x',
  wizard: 'Abilities 40% sooner and 45% stronger, a bigger nova on every ability',
  tycoon: '+90% gold, shop 35% cheaper, two extra re-rolls every round',
  reaper: 'Bonks heal 25, Soul Jar holds three times as much, 18% of all damage healed',
};
// class level: 0 = not this class, 1 = has it (as first or second class), 2 = has it powered up
export const cl = (b, k) => !b ? 0 : b.cls === k ? (b.clsUp ? 2 : 1) : b.xcls && b.xcls.includes(k) ? 1 : 0;
// the number that goes with that level
export const lv = (b, k, none, one, two) => { const n = cl(b, k); return n === 2 ? two : n === 1 ? one : none; };
export const powCount = (b, k) => { let n = 0; if (b && b.pows) for (const a of b.pows) if (a === k) n++; return n; };
// how strong this Goober's power k is: the class bonus for its kind
export const powMul = (b, k) => { const t = POWERS[k].tag; return t === 'body' ? lv(b, 'bruiser', 1, 1.5, 1.9) * (mut(b, 'bodies') ? 1.4 : 1) : t === 'elem' ? lv(b, 'pyro', 1, 1.4, 1.7) * (mut(b, 'wild') ? 1.4 : 1) : 1; };
export const priceOf = (o, b) => Math.round((o.c === 'gmod' ? RG.price[GMODS[o.k].tier === 3 ? 'gm3' : 'gm2'] : RG.price[o.c]) * lv(b, 'tycoon', 1, 0.8, 0.65)
  * (isHot(b, o) ? HOT_OFF : 1) * (mut(b, 'guns') && (o.c === 'wmod' || o.c === 'gmod') ? 0.7 : 1));
export const rerollCost = b => Math.round(RG.price.reroll * (mut(b, 'gold') ? 0.5 : 1)); // a re-roll bought with gold
// How hard this Goober's damage from a source hits, from what they own (not counting powers that change during play, see
// server/powers.js outMul). src = 'gun' | 'ram' | 'abil' | 'pow'. Holstered: guns at half, everything else stronger.
export const srcMul = (b, src) => { const h = augCount(b, 'holster'); return !h ? 1 : src === 'gun' ? 0.5 : 1 + 0.4 * soft(h); };

// ---- small permanent bonuses found lying around the map ----
export const STATS = [
  { key: 'hp', name: '+6 max health', icon: '❤️', color: 0xff4d6d, label: '+6 HEALTH' },
  { key: 'speed', name: '+2% run speed', icon: '👟', color: 0xffd23f, label: '+2% SPEED' },
  { key: 'dmg', name: '+3% damage', icon: '💪', color: 0xff7b00, label: '+3% DAMAGE' },
  { key: 'rate', name: '+3% fire speed', icon: '⚡', color: 0x3fe0ff, label: '+3% FIRE SPEED' },
  { key: 'jump', name: '+3% jump height', icon: '🦘', color: 0x5be04a, label: '+3% JUMP' },
  { key: 'reroll', name: '+1 re-roll', icon: '🎲', color: 0xc65bff, label: '+1 RE-ROLL' }, // not a stat: a token for new offers in the shop
];

export const newBuild = () => ({ gold: RG.startGold, score: 0, mods: {}, abil: [null, null], amods: {}, augs: [], stats: [0, 0, 0, 0, 0, 0], rerolls: RG.startRerolls, draft: null, pows: [], cls: null, xcls: [], clsUp: false, pend: 0, r6: false, letters: 0, bonk: false,
  gmods: {}, banish: 0, banned: [], bonkN: 0, pendDouble: 0, pendMyth: null, myth: null, slot: [0, 0], mut: null, hot: [] });
// xcls = extra classes (at normal strength); clsUp = the first class is powered up (only ever once); pend = class choices waiting for the next shop;
// letters = which of B-O-N-K this Goober has found (bits 1, 2, 4, 8); bonkN = how many times they have spelled it (rewards: 1 a class choice,
// 2 double a power, 3 a mythic power); bonk = all three rewards are done. gmods = tier 2 and 3 gun modifiers per gun; banish = banish tokens;
// banned = things banished from this Goober's shop ('kind:key'); pendDouble / pendMyth = B-O-N-K choices waiting for the next shop; myth = the mythic power;
// mut = this match's mutator, hot = this match's hot items ('kind:key'), both set by the server
export const BONK = 'BONK';

// ---- gamble machines on the map (rogue-like; walk up and press F) ----
// odds = [win, power win, nothing, lose]: they add up to 1.
export const SLOTS = [
  { key: 'gun', name: 'Gun Gamble', icon: '🔫', color: 0xff5fa2, desc: 'Plays for a gun modifier stack on the gun you are holding', odds: [0.5, 0, 0.35, 0.15] },
  { key: 'body', name: 'Power Gamble', icon: '🔮', color: 0x3fe0ff, desc: 'Plays for an augment or power stack', odds: [0.3, 0.2, 0.35, 0.15] },
];
export const slotPrice = (b, s) => RG.slotCost * Math.pow(2, (b && b.slot && b.slot[s]) || 0);
const kindsOf = list => [...new Set(list || [])];
const countOf = (list, k) => (list || []).filter(x => x === k).length;
// Play machine s (0 gun, 1 augment/power) for build b while holding gun w. Changes b and says what happened:
// r = 'win' | 'none' | 'lose' | 'safe' (it tried to take something, but there was nothing to take); c = 'wmod' | 'aug' | 'pow'; k = which one; n = stacks now.
// A win stacks something you already have; if you have nothing of that sort yet, you get a random new one (never one you banished).
export function slotRoll(b, s, w, rnd = Math.random) {
  const O = SLOTS[s].odds, r = rnd(), pick = a => a[Math.floor(rnd() * a.length)];
  const fresh = (c, all) => Object.keys(all).filter(k => !(b.banned || []).includes(c + ':' + k));
  const listOf = c => c === 'wmod' ? (b.mods[w] || (b.mods[w] = [])) : c === 'aug' ? b.augs : b.pows;
  const gain = (c, all) => {
    const list = listOf(c), have = kindsOf(list), f = fresh(c, all), k = have.length ? pick(have) : f.length ? pick(f) : null;
    if (!k) return { r: 'none' };
    list.push(k); return { r: 'win', c, k, n: countOf(list, k) };
  };
  if (r >= 1 - O[3]) { // lose a stack
    const pool = s === 0 ? kindsOf(b.mods[w]).map(k => ['wmod', k]) : [...kindsOf(b.augs).map(k => ['aug', k]), ...kindsOf(b.pows).map(k => ['pow', k])];
    if (!pool.length) return { r: 'safe' };
    const [c, k] = pick(pool), list = listOf(c);
    list.splice(list.lastIndexOf(k), 1);
    return { r: 'lose', c, k, n: countOf(list, k) };
  }
  if (r < O[0]) return s === 0 ? gain('wmod', WMODS) : gain('aug', AUGMENTS);
  if (r < O[0] + O[1]) return gain('pow', POWERS);
  return { r: 'none' };
}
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
  if (!b) return { maxHp: MAX_HP, speed: 1, jump: 1, dmg: 1, rate: 1, gold: 1, airJumps: 0, abilCd: 1, taken: 1, head: 1.5, grapple: 1, zip: 1 };
  const s = b.stats, n = k => augCount(b, k), god = b.god || 0, slip = powCount(b, 'slip');
  return {
    maxHp: Math.max(40, Math.round((MAX_HP + s[0] * 6 + n('tank') * 35 - n('glass') * 25 + lv(b, 'bruiser', 0, 40, 70) + GOD.hp[god]) * (mut(b, 'glass') ? 0.75 : 1))),
    speed: Math.min(RG.cap.speed * GOD.cap[god], (1 + s[1] * 0.02) * Math.pow(1.12, n('swift')) * lv(b, 'speedster', 1, 1.15, 1.25) * (1 + 0.08 * slip) * GOD.speed[god]),
    jump: (1 + s[4] * 0.03) * GOD.jump[god],
    dmg: (1 + s[2] * 0.03) * Math.pow(1.35, soft(n('glass'))) * GOD.dmg[god] * (mut(b, 'glass') ? 1.25 : 1), // everything you do (Sharpshooter's bonus is in gunFor: guns only)
    rate: 1 + s[3] * 0.03,
    gold: (1 + 0.4 * n('greed') + lv(b, 'tycoon', 0, 0.5, 0.9) + (b.myth === 'midas' ? 1 : 0)) * (mut(b, 'gold') ? 1.5 : 1),
    airJumps: n('hops') + lv(b, 'speedster', 0, 1, 2) + god,
    abilCd: Math.pow(0.8, n('ready')) * lv(b, 'wizard', 1, 0.75, 0.6) * (mut(b, 'arcane') ? 0.7 : 1),
    taken: lv(b, 'bruiser', 1, 0.85, 0.75),        // share of damage that gets through
    head: lv(b, 'sharp', 1.5, 2, 2.5),            // headshot multiplier
    grapple: lv(b, 'speedster', 1, 0.5, 0.3),     // grapple reload time
    zip: (1 + 0.12 * slip) * lv(b, 'speedster', 1, 1.1, 1.2) * GOD.zip[god], // how hard the grapple pulls (top zip speed)
  };
}
// The last two rounds of a rogue-like match make everyone a god: round 6 DEMIGOD (god 1), round 7 ALMIGHTY (god 2).
export const GOD = {
  name: ['', 'DEMIGOD', 'ALMIGHTY'], icon: ['', '⚡', '👑'],
  hp: [0, 40, 80], speed: [1, 1.2, 1.35], cap: [1, 1.2, 1.35], jump: [1, 1.3, 1.5], dmg: [1, 1.15, 1.3], zip: [1, 1.15, 1.3],
};
// Smashing and ramming: moving at least `min` m/s you smash through walls, roofs and floors (losing `self` health and keeping
// `keep` of your speed each time) and ram anything you run into (damage times `ram`). wave = a Battering Ram shockwave's damage.
export function smashStats(b) {
  const n = k => (b ? augCount(b, k) : 0), p = k => (b ? powCount(b, k) : 0), god = b ? b.god || 0 : 0, L = (k, a, c, d) => (b ? lv(b, k, a, c, d) : a);
  const min = Math.max(8, 17 - n('swift') - 1.5 * p('momentum') - 1.5 * p('slip') - L('speedster', 0, 3, 5) - [0, 4, 7][god]);
  const self = n('ram') ? 0 : 10 * Math.pow(0.75, n('tank')) * L('bruiser', 1, 0.5, 0.25) * [1, 0.3, 0][god];
  // (Momentum's damage bonus reaches rams through outMul now, so it is not counted here as well)
  const ram = L('bruiser', 1, 1.4, 1.8) * L('speedster', 1, 1.3, 1.6) * [1, 2, 3][god] * (1 + 0.3 * n('ram')) * (b && mut(b, 'bumper') ? 1.5 : 1);
  // ramMin: rams (into enemies, not walls) start here. Bumper Car: at a jog. bump = extra damage per ram, push = how hard it throws them
  const bump = n('bumper'), ramMin = bump ? 6 : Math.max(6, min - (b && mut(b, 'bumper') ? 4 : 0));
  return { min, self, ram, keep: p('slip') ? 1 : 0.8, wave: n('ram') ? 30 + 15 * (n('ram') - 1) : 0, ramMin, bump: 12 * bump, push: 1 + 0.25 * bump };
}

// Gun number w as this Goober actually fires it. frenzy = the Frenzy ability is running.
// Returns a copy of the gun with changed numbers, plus crit (chance of double damage) and leech (share healed).
// Every copy of a modifier counts again, so three Rapid Fires is 1.25 x 1.25 x 1.25.
export function gunFor(w, b, frenzy) {
  const W = WEAPONS[w];
  if (!b) return W;
  const m = b.mods[w] || [], st = bodyStats(b), G = { ...W, crit: lv(b, 'sharp', 0, 0.1, 0.2), leech: 0.1 * augCount(b, 'vamp') + lv(b, 'reaper', 0, 0.1, 0.18) };
  let dmg = st.dmg * lv(b, 'sharp', 1, 1.2, 1.35) * srcMul(b, 'gun'), rate = st.rate, heavy = 0;
  for (const k of m) {
    if (k === 'rapid') rate *= 1.25;
    else if (k === 'heavy') { heavy++; rate *= 0.9; }
    else if (k === 'lucky') G.crit += 0.2;
    else if (k === 'leech') G.leech += 0.15;
    else if (k === 'wide') { if (W.kind === 'proj') G.radius *= 1.35; else if (W.pellets > 1) G.pellets += 2; else dmg *= 1.15; }
    else if (k === 'steady') { if (W.kind === 'proj') G.speed *= 1.3; else { G.spread *= 0.5; G.range *= 1.4; } }
  }
  dmg *= Math.pow(1.3, soft(heavy));
  const gm = (b.gmods && b.gmods[w]) || [];
  for (const k of gm) { // tier 2 and 3: this gun's own modifiers (the ones that are not plain numbers are handled by the server, see G.gm)
    if (k === 'p_fan') { rate *= 1.6; G.spread *= 2.4; }
    else if (k === 's_double') { G.burst = 2; G.gap = 0.14; }
    else if (k === 'b_long') G.burst = 5;
    else if (k === 'r_nuke') { G.radius *= 2; dmg *= 1.8; rate *= 0.67; }
  }
  G.gm = gm;
  if (frenzy) { dmg *= 1.4; rate *= 1.4; }
  G.crit = Math.min(RG.cap.crit, G.crit); G.leech = Math.min(RG.cap.leech, G.leech);
  if (W.kind === 'proj') { G.radius = Math.min(G.radius, 26); G.speed = Math.min(G.speed, 110); } else G.pellets = Math.min(G.pellets, 20);
  G.dmg = W.dmg * dmg; G.cd = W.cd / Math.min(RG.cap.rate, rate);
  return G;
}

// How strong an ability is and how long until it is ready again, in seconds. Modifiers stack: Mighty x1.4 each, Quick -30% each.
export function abilityFor(k, b) {
  const A = ABILITIES[k], m = (b && b.amods[k]) || [], n = x => m.filter(y => y === x).length;
  return { ...A, power: Math.pow(1.4, soft(n('mighty'))) * lv(b, 'wizard', 1, 1.25, 1.45) * (mut(b, 'arcane') ? 1.2 : 1), cd: A.cd * Math.max(RG.cap.cdMin, Math.pow(0.7, n('quick')) * bodyStats(b).abilCd), heal: 15 * n('soothing') };
}

// What a shop offer is: { c: 'gun' | 'wmod' | 'abil' | 'amod' | 'aug' | 'pow', k: key or gun number }
export function offerInfo(o) {
  if (o.c === 'gun') { const W = WEAPONS[o.k]; return { name: W.silly, icon: W.icon, desc: W.name, tag: 'Gun' }; }
  if (o.c === 'gmod') { const M = GMODS[o.k], W = WEAPONS[M.gun]; return { name: M.name, icon: M.icon, desc: M.desc, tag: (M.tier === 3 ? '★ LEGENDARY · ' : 'Signature · ') + W.silly, tier: M.tier }; }
  const T = { wmod: [WMODS, 'Gun modifier'], abil: [ABILITIES, 'Ability'], amod: [AMODS, 'Ability modifier'], aug: [AUGMENTS, 'Augment'], pow: [POWERS, 'Power'] }[o.c];
  const I = T[0][o.k];
  return { name: I.name, icon: I.icon, desc: I.desc, tag: T[1] };
}
