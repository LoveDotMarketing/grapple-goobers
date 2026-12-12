// Shared game numbers used by both the server and the browser.

export const WEAPONS = [
  { id: 0, key: 'pistol', name: 'Pistol', silly: 'Pew Pew', icon: '🔫', kind: 'hit', dmg: 24, pellets: 1, spread: 0.006, cd: 0.26, range: 140, color: 0x29c7ff },
  { id: 1, key: 'shotgun', name: 'Shotgun', silly: 'Ka-Blammo', icon: '💥', kind: 'hit', dmg: 10, pellets: 9, spread: 0.075, cd: 0.85, range: 50, color: 0xff8a1f },
  { id: 2, key: 'rocket', name: 'Rocket Launcher', silly: 'Big Whoosh', icon: '🚀', kind: 'proj', speed: 38, radius: 5.5, dmg: 95, cd: 1.1, fuse: 5, grav: 0, color: 0x5be04a },
  { id: 3, key: 'grenade', name: 'Grenade Launcher', silly: 'Bloop Tube', icon: '💣', kind: 'proj', speed: 25, radius: 6, dmg: 100, cd: 0.9, fuse: 1.9, grav: 20, color: 0xc65bff },
];

export const BOOSTS = [
  { key: 'speed', name: 'Zoomies', icon: '👟', color: 0xffd23f, dur: 10 },
  { key: 'jump', name: 'Mega Jump', icon: '🦘', color: 0x3fe0ff, dur: 10 },
  { key: 'grav', name: 'Moon Mode', icon: '🎈', color: 0xff6fd8, dur: 10 },
];

// multipliers while a boost is active: [run speed, jump strength, gravity]
export const BOOST_MUL = [1.65, 1.7, 0.35];

// map size name -> number of city blocks per side
export const SIZES = { small: 2, medium: 3, large: 4 };

export const PART_COUNT = 12; // how many heads / torsos / legs exist
export const MAX_HP = 100;
