// Shared game numbers used by both the server and the browser.

// Every gun has endless ammo, so each one needs its own job:
//   Pew Pew = weak but always there, Ka-Blammo = one blast up close, Rat-a-Tat = strong at any range,
//   Big Whoosh = a direct hit bonks, Bloop Tube = fast lobbed blasts around corners.
// kind 'hit' = instant shot, 'proj' = flying thing that explodes. burst = shots per trigger pull, gap = seconds between them.
export const WEAPONS = [
  { id: 0, key: 'pistol', name: 'Pistol', silly: 'Pew Pew', icon: '🔫', kind: 'hit', dmg: 14, pellets: 1, spread: 0.008, cd: 0.36, range: 120, color: 0x29c7ff },
  { id: 1, key: 'shotgun', name: 'Shotgun', silly: 'Ka-Blammo', icon: '💥', kind: 'hit', dmg: 11, pellets: 10, spread: 0.062, cd: 0.75, range: 55, color: 0xff8a1f },
  { id: 2, key: 'rocket', name: 'Rocket Launcher', silly: 'Big Whoosh', icon: '🚀', kind: 'proj', speed: 60, radius: 6.5, dmg: 130, cd: 0.95, fuse: 5, grav: 0, color: 0x5be04a },
  { id: 3, key: 'grenade', name: 'Grenade Launcher', silly: 'Bloop Tube', icon: '💣', kind: 'proj', speed: 30, radius: 7, dmg: 130, cd: 0.7, fuse: 1.7, grav: 20, color: 0xc65bff },
  { id: 4, key: 'burst', name: 'Burst Rifle', silly: 'Rat-a-Tat', icon: '🎯', kind: 'hit', dmg: 19.5, pellets: 1, burst: 3, gap: 0.075, spread: 0.005, cd: 0.62, range: 150, color: 0xff3b6b },
];
export const GUN_COUNT = WEAPONS.length;
export const ALL_GUNS = (1 << GUN_COUNT) - 1; // inventory with every gun in it

export const BOOSTS = [
  { key: 'speed', name: 'Zoomies', icon: '👟', color: 0xffd23f, dur: 10 },
  { key: 'jump', name: 'Mega Jump', icon: '🦘', color: 0x3fe0ff, dur: 10 },
  { key: 'grav', name: 'Moon Mode', icon: '🎈', color: 0xff6fd8, dur: 10 },
];

// multipliers while a boost is active: [run speed, jump strength, gravity]
export const BOOST_MUL = [1.65, 1.7, 0.35];

// map size name -> number of city blocks per side
export const SIZES = { small: 2, medium: 3, large: 4 };

// The giant monsters of a monster round. Sizes in metres for the giant; a mini is MINI_SCALE as big.
//   r = half-width of its hit box, h = height, eye = [x, y, z] of one eye (the other is mirrored), spd = walking speed
export const MONSTERS = [
  { key: 'snake', name: 'Sir Hiss-a-Lot', icon: '🐍', r: 2.6, h: 10, eye: [0.65, 9.45, -2.2], spd: 2.6 },
  { key: 'gorilla', name: 'Kong Bonk', icon: '🦍', r: 3.2, h: 9.6, eye: [0.55, 8.5, -1.5], spd: 2.3 },
  { key: 'spider', name: 'Itsy Bitsy', icon: '🕷️', r: 3.6, h: 6, eye: [0.45, 3.6, -3], spd: 3 },
  { key: 'duck', name: 'Quackzilla', icon: '🦆', r: 3, h: 9.2, eye: [0.75, 8, -3], spd: 2.4 },
];
export const MINI_SCALE = 0.2;

// Horde gremlins. r = half-width, h = height, spd = speed, dmg = damage of its attack, scale/color/dark = looks.
// What makes each kind different:
//   fly  = flies straight at you, over buildings        hop  = leaps at you, and up on to roofs
//   boom = runs up, lights its fuse and explodes (boom = blast size in metres); also explodes when bonked
//   spit = stops at a distance and spits slow blobs you can dodge
// from = first wave it can appear in, share = how common it is next to the plain gremlin (10)
export const HORDE = [
  { key: 'grunt', name: 'Gremlin', r: 0.45, h: 1.15, hp: 40, spd: 5.4, dmg: 12, scale: 1, color: 0x7bd843, dark: 0x3f8f1f, from: 1, share: 10 },
  { key: 'brute', name: 'Big Gremlin', r: 0.85, h: 2.1, hp: 260, spd: 3.7, dmg: 26, scale: 1.85, color: 0xb04bd8, dark: 0x6a2391, from: 2, share: 0 },
  { key: 'flyer', name: 'Bat Gremlin', r: 0.45, h: 0.95, hp: 24, spd: 6.6, dmg: 8, scale: 0.9, color: 0x4dabf7, dark: 0x1c5d99, from: 1, share: 3, fly: true },
  { key: 'hopper', name: 'Hopper Gremlin', r: 0.45, h: 1.1, hp: 34, spd: 5, dmg: 14, scale: 0.95, color: 0xffa94d, dark: 0xc25e00, from: 1, share: 3, hop: true },
  { key: 'boomer', name: 'Boomer Gremlin', r: 0.5, h: 1.25, hp: 45, spd: 6.2, dmg: 45, scale: 1.1, color: 0xff5a3c, dark: 0x8a1c0a, from: 2, share: 2, boom: 4.5 },
  { key: 'spitter', name: 'Spitter Gremlin', r: 0.45, h: 1.2, hp: 30, spd: 4.6, dmg: 14, scale: 1, color: 0x38d9a9, dark: 0x0b7a5c, from: 2, share: 2, spit: true },
];
// The gremlins' own item pool. About 1 gremlin in 7 is an ELITE with one of these (two on later waves);
// a MINI BOSS always has two or three. kind: 'mod' = a plain number change, 'aug' = changes the gremlin, 'pow' = it does something to you.
export const GREM_AFFIX = [
  { key: 'tough', name: 'Tough', kind: 'mod', color: 0x868e96, desc: 'more than double the health' },
  { key: 'swift', name: 'Swift', kind: 'mod', color: 0xffe066, desc: '50% faster' },
  { key: 'vicious', name: 'Vicious', kind: 'mod', color: 0xe03131, desc: 'hits 80% harder' },
  { key: 'armored', name: 'Armoured', kind: 'aug', color: 0x74c0fc, desc: 'takes half damage' },
  { key: 'regen', name: 'Regrowing', kind: 'aug', color: 0x51cf66, desc: 'heals quickly when left alone' },
  { key: 'splitter', name: 'Splitting', kind: 'aug', color: 0xf783ac, desc: 'splits into two little gremlins when bonked' },
  { key: 'burning', name: 'Burning', kind: 'pow', color: 0xff922b, desc: 'its attacks set you on fire' },
  { key: 'frosty', name: 'Frosty', kind: 'pow', color: 0x99e9f2, desc: 'its attacks chill and slow you' },
  { key: 'shocking', name: 'Shocking', kind: 'pow', color: 0xfff3bf, desc: 'zaps anyone standing close' },
  { key: 'volatile', name: 'Volatile', kind: 'pow', color: 0xff6b6b, desc: 'explodes when bonked' },
];
export const affixBit = key => 1 << GREM_AFFIX.findIndex(a => a.key === key);
export const affixList = mask => GREM_AFFIX.filter((a, i) => mask & (1 << i));
// how big a gremlin is drawn and how big its hit box is: 0 plain, 1 elite, 2 mini boss
export const GREM_SIZE = [1, 1.25, 2.2];
export const gremName = (kind, mask, big) => (big === 2 ? 'MINI BOSS ' : '') + affixList(mask).map(a => a.name).join(' ') + (mask ? ' ' : '') + (HORDE[kind] || HORDE[0]).name;

// spit blobs: speed, how hard they drop, how long they last (seconds)
export const SPIT = { speed: 13, grav: 5, life: 4 };

export const PART_COUNT = 12; // how many heads / torsos / legs exist
export const MAX_HP = 100;

// Every round has weather (see server/hazards.js): it changes how fire, water and ice behave all round.
export const WEATHER = {
  rain: { name: 'Rainstorm', icon: '🌧️', desc: 'Puddles everywhere, and lightning strikes near you every few seconds. Stay out of the water!' },
  heat: { name: 'Heatwave', icon: '🔥', desc: 'Wooden things catch fire, explosions leave flames, and ice melts fast.' },
  snow: { name: 'Blizzard', icon: '❄️', desc: 'Snow ices the streets over (you slide!) and puddles freeze solid.' },
};
