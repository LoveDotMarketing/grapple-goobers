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

// Horde gremlins: simple creatures that run at you and bite. r = half-width, h = height, spd = run speed, dmg = one bite.
export const HORDE = [
  { key: 'grunt', name: 'Gremlin', r: 0.45, h: 1.15, hp: 40, spd: 5.4, dmg: 10, scale: 1, color: 0x7bd843, dark: 0x3f8f1f },
  { key: 'brute', name: 'Big Gremlin', r: 0.85, h: 2.1, hp: 260, spd: 3.7, dmg: 26, scale: 1.85, color: 0xb04bd8, dark: 0x6a2391 },
];

export const PART_COUNT = 12; // how many heads / torsos / legs exist
export const MAX_HP = 100;
