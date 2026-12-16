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
| Right click / E | Grapple - hold to ride the rope. **Look at the hook to ZIP** straight to it at full speed (like a zip line). **Look away, or hold crouch, to SWING**: gravity swings you round the hook (under it, round corners and pillars), the rope slowly reels in and WASD pumps the swing. In between mixes the two, so you can zip in, turn your head and whip round. The bar shows ZIP (yellow) or SWING (blue). Let go to fly off with all the speed, keep holding to hang at the hook |
| 1-5 / mouse wheel | Swap guns |
| R | Drop the gun you are holding (not the pistol). It lies there for 45 seconds for anyone to grab |
| F | Rogue-like: play a gamble machine you are standing at |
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

## Rogue-like mode

Pick **Game mode: Rogue-like** in the lobby. It always has 7 rounds and its own rules:

- **Round plan:** odd rounds are Goober vs Goober, even rounds are everyone vs the gremlin horde, and round 7 is a
  free-for-all with giants stomping about: one, plus one more for every 3 Goobers in the room (bots count), up to four.
- **Score wins**, not bonks. Bonking a Goober is 100 score, a gremlin 10 to 50, and hurting a giant gives score as you go
  (plus 400 for the last hit). Most score after round 7 is the Grand Goober.
- **Gold** comes from the same things (a Goober 75, a gremlin 7.5 to 37.5, giants as you hurt them) plus 60 for everyone after each round.
- **One double gold round** happens somewhere in rounds 1 to 6. It is random, more likely each round, and certain by round 6.
  Everything earned in it counts twice. The shop before it tells you it is coming.
- **You start with only the Pew Pew** and keep every gun you find, through bonks and rounds.
- **A free pick** before every round: choose one of three things, for nothing.
- **Banish** (🚫): from round 2 you get one banish each shop. Click the 🚫 on a card and that item never comes up for you
  again this match (other players are not affected); a new offer takes its place. Unused banishes carry over.
- **Re-rolls** (🎲) swap the free picks or the shop offers for new ones. You start with one, get one more each round,
  and can find more as glowing 🎲 icons on the map. With none left, new shop offers cost 25 gold.
- **The shop** opens for 45 seconds before every round (press "I am ready" to skip the wait when everyone is done).
  It offers six things, different for each Goober, and new offers cost 25 gold. Guns are not sold: find them on the map.
  - **Gun modifiers** (55): go on one gun, three different ones per gun, and the same one again stacks. Rapid Fire, Heavy Rounds, Lucky Shots, Leech, Big Bang, Steady Aim.
  - **Signature gun modifiers** (75, tier 2): each belongs to one gun and only turns up if you own that gun. Rarer than the
    plain ones, and likelier for every item you have banished. Fan the Hammer, Marked (Pew Pew); Double Barrel, Dragon's Breath
    (Ka-Blammo); Cluster Rocket, Rocket Jumper (Big Whoosh); Impact Fuse, Napalm (Bloop Tube); Five-Round Burst, Cryo Rounds (Rat-a-Tat).
  - **Legendary gun modifiers** (130, tier 3): one outrageous one per gun, from round 3 and likelier every round after.
    Golden Gun, Shrapnel Storm, Mini Nuke, Black Hole, Lightning Rifle.
  - **Abilities** (70): two slots, **Q** and **E**. Zoom Dash, Blink, Mega Leap, Snack Break, Bubble, Bonk Wave, Frenzy, Big Bomb.
    Buying one for a full slot replaces what was there.
  - **Ability modifiers** (45): go on one ability, three different ones per ability, and the same one again stacks. Quick, Mighty, Soothing.
  - **Augments** (80): change your Goober, and stack when you get one again. Thick Skin, Zoomy Legs, Regrow, Spiky, Gold Magnet, Glass Cannon, Vampire,
    Second Wind, Air Hop, Parting Gift, Fidgety, Gremlin Hunter.
- **Powers** (90 gold, or a free pick): "when this happens, do that" effects that are built to feed each other, and they stack.
  Hits can start fires (Hot Shots), chill (Brain Freeze) and arc lightning (Chain Lightning). Bonks set off Fireworks, which
  can bonk more things. Moving fast leaves a Comet Trail, big falls make a Meteor Landing, abilities trigger Show-off novas.
  Orbitals and Static Field hurt whatever gets close. Momentum, Last Laugh, Soul Jar and Dragon Hoard make your guns hit harder
  for going fast, being hurt, bonking a lot, or hoarding gold. Lucky Seven makes every 7th hit a triple.
  Burning spreads when its victim is bonked; chilled enemies are slower and take a quarter more damage from powers.
- **Classes:** in the shop before round 3 everyone chooses one, for keeps (no choice = a random one). In the shop before round 6
  everyone gets another class choice: power up the class they have (this can only ever be done once), or add another class
  at normal strength (no choice = power up).
- **B-O-N-K letters:** every 20 seconds or so a big golden letter appears somewhere high up, under a rainbow beam. A letter
  nobody fetches hops to a new spot every 30 seconds (two at most are out at once). Letters carry over between rounds.
  Spell B-O-N-K and the letters start over with a better prize each time, claimed in the next shop:
  1. a bonus class choice;
  2. double the stacks of one power you have;
  3. a mythic power, one of three offered: Phoenix (rise again when bonked), Storm Caller (lightning on the 3 nearest
     enemies every 4 seconds), Midas Touch (double gold, bonks heal), Double Trouble (double gun damage), Ghost Walk
     (untouchable for 1.5 seconds after every bonk).
  After the third, or for a letter you already have, a letter is worth 20 gold.
  stronger), Speedster (fast, extra air hop), Elementalist (fire, frost and lightning stronger), Sharpshooter (gun damage and
  headshots), Wizard (better abilities), Tycoon (gold, cheaper shop, re-rolls), Reaper (heals on bonks, built-in Soul Jar).
- **Gamble machines** (two of each kind on every map): walk up and press **F**. The first play costs 10 gold and every play
  doubles that machine's price for you (10, 20, 40, 80...), back to 10 every round.
  - 🔫 **Gun Gamble** plays for the gun you are holding: 50% it stacks one of that gun's modifiers (a random new one if the
    gun has none), 35% nothing, 15% it takes a modifier stack away.
  - **Everyone sees it:** a banner above the weapon bar says who is spinning which machine and what they won or lost (also in
    the feed), the machine's light beam shoots up and flashes, coins sparkle over the gambler, and the machine shows JACKPOT! or BUST!
  - 🔮 **Power Gamble**: 30% it stacks one of your augments, 20% one of your powers (a random new one if you have none of
    that sort), 35% nothing, 15% it takes away a stack of an augment or power.
- **Little permanent bonuses** (glowing icons on the map): +6 max health, +2% speed, +3% damage, +3% fire speed, +3% jump.
- **Your build** is shown next to the shop, and under the scores when you hold **Tab** in a round. The corner of the
  screen shows your gold, score and the two ability keys with their cooldowns.
- **Keys change a little:** Q and E are abilities, so crouch is **C** only and grapple is **right click** or **Shift**.
- Bots shop too (guns, gun modifiers and augments; they do not use abilities).

All the numbers live in `shared/rogue.js`.

## Builds: many ways to win

Every damage source counts. Guns, **rams** (running into somebody fast enough) and **abilities** (Bonk Wave, Big Bomb) are
treated the same way by the things that make you stronger:

- Damage boosts work on all three: Double Trouble, Momentum, Last Laugh, Soul Jar, Dragon Hoard, Glass Cannon.
- On-hit powers fire on all three: Hot Shots, Brain Freeze, Chain Lightning, Lucky Seven. A ram can set somebody on fire.
- Healing works on all of it: Vampire and Reaper heal from rams, abilities and powers too (a gun's own Leech only from that gun).
- Gremlin Hunter counts for everything you do to gremlins and giants.
- Spiky also hurts anybody who rams you, and hits them with your on-hit powers.

Items made for playing without guns:

| Augment | What it does |
|---|---|
| 🚗 Bumper Car | You ram whatever you run into even at a jog (6 m/s), and bounce it away. +12 ram damage and harder bounces per stack |
| 🤜 Holstered | Guns do half damage; rams, abilities and powers do +40% per stack |
| 🔋 Recharge | Every bonk takes 1.5 s off both ability cooldowns (per stack) |

Some builds that work: **Bumper brawler** (Bumper Car, Battering Ram, Bruiser, Hot Shots, Spiky, Vampire),
**Wizard bomber** (Bonk Wave or Big Bomb, Mighty/Quick, Show-off, Recharge, Fireworks, Holstered),
**Speed demon** (Speedster, Momentum, Slipstream, grapple swings, Comet Trail), **Elementalist** (frost + Water Balloon +
Chain Lightning), and of course every gun build.

**No two matches play the same.** Every rogue-like match rolls one **mutator**, shown in the shop and announced at the
start of round 1:

| Mutator | Effect |
|---|---|
| 🚗 Bumper Cars | Everyone rams at 4 m/s less, rams hit 50% harder |
| 🔮 Arcane Storm | Abilities 30% sooner and 20% stronger; ability items turn up twice as often |
| 🌪️ Wild Elements | Fire, frost and lightning powers 40% stronger and twice as common |
| 🔫 Gun Show | Gun modifiers 30% cheaper; signature and legendary ones twice as common |
| 🪟 Glass Houses | Everyone has 25% less health and does 25% more damage |
| 💰 Gold Rush | +50% gold, re-rolls half price |
| 💪 Big Bodies | Body powers 40% stronger and twice as common |

Each match also has **8 hot items** (🔥 on the card): 30% off and twice as likely to be offered. And piling one thing on
forever pays less: past 3 stacks, each extra Glass Cannon, Heavy Rounds or Mighty counts half.

## The map breaks (and there is a lot under it)

Almost everything can be blown apart: walls, floors, towers, cars, the street and the ground under it.

- **Explosions blow craters.** The bigger the blast, the bigger the hole: rockets and grenades dig into the street, a Mini Nuke
  digs a pit.
- **Bullets wear things down.** Keep shooting the same spot and a 1 m chunk breaks off. Buildings give way fastest; the ground
  takes the longest.
- **Things fall down.** Shoot or blast away what holds something up (a tower's legs, a skyway's pylons) and the rest drops,
  squashes whatever is underneath and leaves a pile of rubble.
- **What never breaks:** the platform a gun, boost, bonus, re-roll gem, gamble machine or B-O-N-K letter stands on (on a street
  only the bit right under it), and bedrock 10 m down. Things that float on purpose (sky pads) stay up.
- **Under the ground:** sewer tunnels run under every street, with a glowing water channel. Get down by a **stairwell** in the
  street, drop through a **manhole**, fall through a **sinkhole** in a park, or just blast your own way down. About half the
  blocks have a **vault**, **cavern** or **pool room** underneath with a gun or a boost in it. Grapple back out, or take the stairs.
- Bots and gremlins know about holes and the underground: they take the stairs, drop down holes, and follow you below.

What breaks the map in Rogue-like mode:

| Item | What it does to the map |
| --- | --- |
| Rockets, grenades, Big Bomb, Cluster Rocket bomblets, Parting Gift | Craters (Big Bang makes them bigger) |
| Heavy Rounds (gun modifier) | Bullets wear the map down 50% faster |
| 💨 Zoom Dash | Smashes a way through walls in the direction you dash |
| 🌊 Bonk Wave | Blows away the walls around you (your floor stays) |
| ⛏️ Burrow (new ability) | Blows a shaft straight down under you |
| 🏗️ Demolisher (new augment) | Bullets wear the map down 50% faster, blasts dig 40% bigger holes (per stack) |
| 🪨 Rubble Rain (new power) | Whenever you break part of the map, chunks fly out and hit enemies within 4 m |
| Fireworks, Lucky Seven, Shrapnel Storm, Black Hole | Their blasts dig craters too |
| Show-off, Phoenix | Blow away the walls around you |
| ☄️ Meteor Landing | Lands with a crater |
| ⛈️ Storm Caller | Every strike leaves a scorched pit |

## Speed: smash, ram and launch

How fast you are going matters in a fight. The **speed meter** under the crosshair turns gold and says **SMASH** once you are fast
enough (normally 17 m/s: a grapple zip or swing, a Zoom Dash, a long fall).

- **Smash:** at smash speed you go straight through walls, props, roofs and floors (never the ground, bedrock, or what a
  collectible stands on). Smashing never costs you health, only a fifth of your speed, so you can chain a few.
- **Ram:** run into a gremlin, a giant or (in a fight between Goobers) another Goober at smash speed and you hurt it - the faster,
  the harder - and launch it the way you were going. Giants are too heavy to launch.
- **Launch:** launched Goobers fly fast enough to smash through walls and props, and slammed into the ground they leave a crater.
  The damage from what they crash through counts as a hit from whoever launched them. Launched gremlins fly and break what they hit.
  **Bonk Wave** flings everyone close away hard; brute charges, giant stomps and giant charges throw you too.

What changes it (rogue-like):

| Item | Effect on speed and smashing |
| --- | --- |
| 🏃 Speedster | Smash at 3 m/s less (5 upgraded), rams 30% harder, grapple pulls 10% harder |
| 🛡️ Bruiser | Rams 40% harder |
| 👟 Zoomy Legs | Each stack: smash at 1 m/s less (and run 12% faster) |
| 🏎️ Momentum | Each stack: smash at 1.5 m/s less, rams 40% harder |
| 🐏 Battering Ram (new augment) | Every smash or ram knocks out a shockwave (30 damage within 4 m, +15 a stack); rams 30% harder |
| 💨 Slipstream (new power) | +8% top speed and +12% grapple pull a stack, smash at 1.5 m/s less, and smashing no longer slows you down |

**Gods at the end of a rogue-like match.** Round 6 makes everyone a ⚡ **DEMIGOD**: 20% faster, 30% higher jumps, an extra air
jump, +40 health, 15% more damage, a stronger grapple, smash at 13 m/s, rams twice as hard.
Round 7 makes everyone 👑 **ALMIGHTY**: 35% faster, 50% higher jumps, two extra air jumps, +80 health, 30% more damage,
smash at 10 m/s, rams three times as hard. Gods glow gold.

## Fire, water and ice

Fire, water and ice lie on the map in 2 m squares (on any floor: streets, roofs, tunnels) and fight each other:

| When... | ...then |
| --- | --- |
| There is more fire than water and ice | Ice melts into water and the water boils away as steam; the fire is weakened doing it |
| There is more water and ice than fire | The fire goes out (a puff of steam) |
| Fresh ice meets less water | The water freezes |
| Water meets less ice | The ice melts faster |
| Left alone | Ice melts into water, water dries up slowly and runs down into craters, holes and the sewers, fire dies down |
| Fire reaches wood (crates, benches, beams) | It keeps burning, spreads to wood next to it and burns the wood away |
| A strong fire sits somewhere | It slowly eats a hole in the floor under it |
| Lightning hits someone standing in water | The whole puddle (or the sewer channel) is electrified for a moment and zaps everyone in it |
| Enough ice lands right by something that was blown up | The broken bits are patched back with ice blocks: walk on them, they melt later into water |
| An explosion goes off | It throws water out, shatters ice, and blows small fires out |

**Every round has weather** (announced a few seconds in, and shown by the icon above your health):

| Weather | What happens all round |
| --- | --- |
| 🌧️ Rainstorm | Rain leaves puddles on streets and roofs (they run into craters), fire dies faster, and every few seconds lightning strikes near someone - a ring of sparks warns you a second before. It electrifies any puddle it hits |
| 🔥 Heatwave | Wooden things around the map catch fire, explosions leave bigger flames, ice melts and water dries fast |
| ❄️ Blizzard | Snow ices the streets over (everyone slides), puddles freeze solid, fire struggles |

**Hazards on every map** - shoot them or blow them up:

| Hazard | What it does |
| --- | --- |
| 🛢️ Fuel barrel (red with yellow bands) | Explodes and leaves a pool of fire; barrels next to it go off too |
| 🚒 Fire hydrant | Gushes water for 9 seconds: puts fires out, floods the street, and the water conducts lightning |
| 🧊 Cryo tank (glowing blue) | Bursts into ice: freezes the ground, chills anyone close, patches up damage nearby |

Every explosion also leaves scorch flames behind (wood nearby catches), and power blasts throw water about and shatter ice.

What it does to you (and bots and gremlins):

- **Fire** sets you alight.
- **Water** makes you **Wet** for a few seconds: you cannot catch fire, but lightning hurts you 50% more.
- **Wet and chilled at once: Frozen solid** for a moment. Goobers can barely move; gremlins stop dead.
- **Ice is slippery:** Goobers and bots slide (slow to get going, slow to stop); gremlins stumble along at 60% speed.
- **Electrified water** zaps anyone standing in it.

Where else it comes from: Hot Shots, Dragon's Breath, Napalm and Comet Trail leave real fire; Fireworks rains burning embers;
a Phoenix rises in a ring of fire; Brain Freeze and Cryo Rounds ice the
floor where they hit; every kind of lightning runs through water; Burning and Frosty gremlins and giants leave fire or ice in
their footsteps and Shocking ones electrify water they stand in; the sewer channels and pools are real water. Elementalists
leave 40% more (70% once upgraded). Two new abilities:

| Ability | What it does |
| --- | --- |
| 💦 Water Balloon | Lob a balloon that soaks everything where it bursts: fires go out, enemies get Wet |
| 🧊 Cold Snap | Everything within 7 m freezes: water turns to ice, fires go out, enemies are chilled, and blown-up bits nearby are patched with ice |

## Horde rounds

Turn on **Horde rounds** in the lobby (every other round, or every round). Everyone - bots too - is on one
team against waves of gremlins. Each wave is bigger and tougher than the last, and at most 40 gremlins are on
the map at once. Every gremlin you bonk counts as a bonk, and the most bonks wins the round.

| Gremlin | What it does |
| --- | --- |
| 🟢 Gremlin | Runs at the nearest Goober, spreads out to surround you, lunges when close, and bites. |
| 🟣 Big Gremlin | Slow and tough with a big bite. Rears up, then **charges** straight at you, smashing through walls. From wave 2. |
| 🔵 Bat Gremlin | Flies straight at you, over buildings, and swoops when close. If you are underground it follows the tunnels down. |
| 🟠 Hopper Gremlin | Leaps at you (aiming where you are running to), and up on to roofs. |
| 🔴 Boomer Gremlin | Runs up, lights its fuse (it blinks and whistles) and explodes, leaving a crater. Hide behind a wall and it blows the wall open. Bonk it early and it blows up the gremlins around it instead. From wave 2. |
| 🟦 Spitter Gremlin | Keeps its distance (backs off if you rush it) and spits slow blobs aimed where you are going. The acid eats into walls. From wave 2. |

**Nowhere to hide.** Gremlins follow you down stairwells and holes. If there is no way to reach you, plain and big gremlins
dig: through the wall in front of them, or straight down when you are underneath them.

**The wave number carries on through the whole match.** If one horde round ends on wave 4, the next horde round starts on
wave 5. Every wave gremlins get 12% more health and a touch (1.5%) more speed.

**You can see them coming.** A purple portal with a ring on the ground opens about a second before each gremlin steps out
(a much bigger one for a mini boss).

**Waves get nastier as well as bigger.** More gremlins can be on the map at once as waves go on (40 on wave 1, 4 more
each wave, up to 60), and the gremlins have an item pool of their own:

- **Elites:** about 1 gremlin in 7 is bigger, sparkles, and carries one gremlin item (two on wave 4 and later).
- **Mini bosses:** one from wave 2, two from wave 5, three from wave 8. Huge, lots of health, and always two or three items.
- **Gremlin items:** Tough, Swift, Vicious (plain number boosts); Armoured, Regrowing, Splitting (change the gremlin);
  Burning, Frosty, Shocking, Volatile (do something to you). The name tells you what it has, e.g. "Burning Swift Hopper Gremlin".
- In Rogue-like mode an elite is worth double score and gold, and a mini boss eight times.
- **Giants grow with the wave number too:** more health and speed each wave, and they carry gremlin items (one from wave 2,
  two from wave 5, three from wave 8), so you can meet a "Swift Armoured Kong Bonk".

## Monster rounds

Every 3rd round nobody fights each other. Instead a giant monster comes for you, flattening the city on the way:
🐍 Sir Hiss-a-Lot, 🦍 Kong Bonk, 🕷️ Itsy Bitsy or 🦆 Quackzilla.

- **It walks straight through buildings.** Whatever is in its way is smashed.
- **Stomp:** get close and it stomps. A red ring of sparks shows where, about a second before the shockwave hits; it also
  leaves a crater. Hiding underground? It stomps right over you to break in.
- **Throw:** from further away it rips a chunk out of a building and lobs it at where you are running to.
- **Charge:** from across the map it roars and charges, flattening everything (and everyone) in its path.
- **Laser eyes burn through cover:** behind a wall, the beam melts a hole in it until it can see you.

- Everyone (bots too) is on one team and gets all five guns. Rockets and grenades hurt a giant
  1.5x as much.
- The giant is slow, but if it can see you within about 55 m its eyes warm up for a moment and
  then fire lasers. Break its line of sight - but cover does not last long.
- Bonk it before the timer runs out to win. The round goes to whoever did the most damage.
- **Won:** the next round is a bonus round with guns and boosts everywhere.
- **Lost:** mini monsters crash the next round and zap everyone during the normal fight. The
  shotgun does double damage to minis, and bonking one counts as a bonk.
- Press **K** to vote to skip a monster round. It is skipped when more than half the players agree.

## Graphics settings (Esc menu)

**Graphics: Auto** (the default) starts at Medium and watches how smoothly the game runs. If frames get slow (under about
40 a second) it first draws fewer pixels, then drops a level; when things are smooth again it steps back up. The menu shows
what it is using right now. You can also pick a fixed level:

| Level | What it does |
|---|---|
| High | Full resolution (up to 1.5x on sharp screens), sharp soft shadows, you see the whole map |
| Medium | Normal resolution, lighter shadows redrawn every other frame, view distance 420 m |
| Low (fastest) | 70% resolution, no shadows, no outlines, no edge smoothing (from the next page load), fewer particles and less rain or snow, view distance 230 m |

Always on: the map is drawn in chunks so only what is in view is drawn, far-away pickups show just their light beam,
gremlins past the fog are not drawn, and only live particles are drawn.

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
