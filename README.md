# Grapple Goobers 🪝

*Zip it. Bonk it. Vote on it.*

A silly multiplayer first-person shooter that runs in the browser. Every round is a brand-new
randomly built map; vote at the end of the round to keep the good ones forever.

## How to play

1. **On the host PC:** double-click **`Start Game.bat`**. A black window opens (the game server) and
   your browser opens the game. Leave the black window open while you play.
2. **On the other computer (same Wi-Fi):** open a browser and type the address shown in the
   lobby under "Invite someone on the same Wi-Fi" (it looks like `http://192.168.x.x:3000`).
   The first time, Windows may ask whether to allow Node.js through the firewall - choose
   **Allow** for private networks.
3. Spin up a character and press **GO**, then pick a room (see below). The room's host presses **START**.

## Rooms

After GO you land on the room picker:

- **New open room** - shows in the "Open rooms" list, anyone can hop in.
- **New private room** - hidden from the list. Friends join by typing its 4-letter **room code**,
  or by opening the invite link shown in the room (it ends in `?room=ABCD`).
- The host can flip a room between open and private in Game setup, and anyone can **Leave room**
  (from the lobby, or from the Esc menu during a match) to go back to the picker.
- Each room is its own game with its own settings, bots and scores. A room closes when the last
  player leaves. Up to 16 players per room. Saved maps are shared by all rooms.

Needs [Node.js](https://nodejs.org) (LTS) on the host PC only. Players just need a browser
(Chrome or Edge work best).

## Controls

| Key | What it does |
| --- | --- |
| W A S D | Move |
| Space | Jump (also hops you off the grapple). In the air next to a wall, building, prop or the map edge: wall jump (short cooldown, and not off the same wall face twice in a row until you land or grapple) |
| C / Q (hold) | Crouch: you get shorter and slower. If you are moving fast (off a grapple swing, a hill or Zoomies) you slide and keep your speed; jump out of a slide to carry it |
| Mouse | Aim |
| Left click | Shoot (infinite ammo) |
| Right click / E | Grapple zip - hold to fly to the spot, keep holding to hang there |
| 1-5 / mouse wheel | Swap guns |
| Tab | Scores |
| Esc | Menu (mouse speed, volume, shadows, cartoon outlines) |
| K | Vote to skip a monster round |

## Game setup options (host)

- **Map:** brand-new random map every round, shuffle your saved maps, or pick one saved map.
- **Map size:** small (2x2 blocks), medium (3x3), large (4x4), or surprise.
- **Guns:**
  - *Scattered - random:* guns appear in a random set of key spots, random types.
  - *Scattered - fixed:* every key spot always has its own gun.
  - *Roulette:* everybody gets the same random gun for the round; it changes next round.
- **AI bots:** 0-8.
- **Bot difficulty:** Sleepy, Easy (the default), Normal, Hard or Spicy. Easier bots run slower,
  take longer to start shooting, miss more and do less damage.
- **Rounds** and **round length.**

- **Monster rounds:** every 3rd round, or off.

Guns (all with endless ammo): Pistol "Pew Pew" (weak, always with you), Shotgun "Ka-Blammo" (one blast up close),
Rocket Launcher "Big Whoosh" (a direct hit bonks), Grenade Launcher "Bloop Tube" (fast lobbed blasts),
Burst Rifle "Rat-a-Tat" (three quick shots per click, strong at any range).
Every time you spawn you get the Pew Pew plus one random bigger gun; the rest are on the map under
tall glowing beams. Rockets and grenades blow holes in walls, cars, stairs and other small bits of
the map. Bonked Goobers go flying as ragdolls.
Boosts: 👟 Zoomies (run fast), 🦘 Mega Jump, 🎈 Moon Mode (low gravity) - 10 seconds each.

## Horde rounds

Turn on **Horde rounds** in the lobby (every other round, or every round). Everyone - bots too - is on one
team against waves of gremlins. Each wave is bigger and tougher than the last, and at most 40 gremlins are on
the map at once. Every gremlin you bonk counts as a bonk, and the most bonks wins the round.

| Gremlin | What it does |
| --- | --- |
| 🟢 Gremlin | Runs at the nearest Goober and bites. |
| 🟣 Big Gremlin | Slow and tough with a big bite. From wave 2. |
| 🔵 Bat Gremlin | Flies straight at you, over buildings. Weak, but high ground will not save you. |
| 🟠 Hopper Gremlin | Leaps at you, and up on to roofs. |
| 🔴 Boomer Gremlin | Runs up, lights its fuse (it blinks and whistles) and explodes. Bonk it early and it blows up the gremlins around it instead. From wave 2. |
| 🟦 Spitter Gremlin | Stops at a distance and spits slow blobs you can dodge. From wave 2. |

## Monster rounds

Every 3rd round nobody fights each other. Instead a giant monster stomps along the streets:
🐍 Sir Hiss-a-Lot, 🦍 Kong Bonk, 🕷️ Itsy Bitsy or 🦆 Quackzilla.

- Everyone (bots too) is on one team and gets all five guns. Rockets and grenades hurt a giant
  1.5x as much.
- The giant is slow, but if it can see you within about 55 m its eyes warm up for a moment and
  then fire lasers. Break its line of sight - get behind a building.
- Bonk it before the timer runs out to win. The round goes to whoever did the most damage.
- **Won:** the next round is a bonus round with guns and boosts everywhere.
- **Lost:** mini monsters crash the next round and zap everyone during the normal fight. The
  shotgun does double damage to minis, and bonking one counts as a bonk.
- Press **K** to vote to skip a monster round. It is skipped when more than half the players agree.

## Saved maps

At the end of each round everyone votes 💾 or 🗑️. If more people say save, the map is written to
`data/maps/` and shows up in the Map list in the lobby. The host can delete saved maps there.

## Playing with friends over the internet

The game is hosted at **https://fps.love.marketing** - everyone just opens that address, nobody
installs anything. Start a private room and share its code (or invite link) to play with just
your friends, or start an open room that anyone can join.

- Hosting: Railway project `grapple-goobers`, service `game`, built from the GitHub repo
  `LoveDotMarketing/grapple-goobers` (branch `main`). Saved maps live on a Railway volume
  mounted at `/data` (`DATA_DIR=/data`).
- To update the online game: commit, `git push`, then redeploy the `game` service in Railway.
- The online game and the `Start Game.bat` game on your PC are separate: each has its own
  lobby and its own saved maps.

## For tinkerers

- `server.js` - web server + match logic. `server/bots.js` - bot AI.
- `shared/mapgen.js` - the map generator. `shared/physics.js` - movement, collisions, grapple.
- `public/` - the browser game (Three.js).
- `server/monsters.js` - giant and mini monster behaviour. `public/js/monsters.js` - what they look like.
- `npm test` - builds 120 random maps and checks them.
- For testing, start the server with `BOSS_EVERY=1` to make every round a monster round, or
  `TEST_FX=minis` / `TEST_FX=bonus` to give round 1 that twist.
