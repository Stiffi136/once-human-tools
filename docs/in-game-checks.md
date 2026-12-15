# In-game checks

Values and mechanics of the calculator that come from game data, scripts or assumptions, but were never
measured in the game. Check them in the game when there is a chance; record the result here.

Rules for agents:

- When a change makes a number jump (about 10 % or more for a weapon or build), or rests on an assumption
  that only the game can settle, add a row here in the same commit.
- One row per check: what to do in the game, what the calculator expects, where it comes from.
- Do not delete a row; set its status (`open`, `confirmed`, `wrong: …`) and add the date and the game version.

Status of all rows below: `open` (game version 2464723).

## Weapons and the shot cycle

| Check | Expected | Source |
|---|---|---|
| SN700 - Finale with legendary Rapid Shot Style: shots per minute without animation canceling | 80 RPM (40 without the style) | research.md "Shot cycle" |
| SN700 - Finale with +20 % fire rate (no Rapid Shot) | 42.4 RPM, not 48 | research.md "Shot cycle" |
| Animation canceling with SN700/AWS.338: leave ADS and aim again right after the shot; roll; A/D tap; crouch; jump | ADS release and roll cancel the Post-Fire Delay; A/D tap and crouch only per players; jump does not cancel | research.md "Shot cycle", KB article "fire cycle" |
| Base reload time of shotguns that load single shells, e.g. DP12 | about 6.6 s for a full magazine (the card shows a much shorter time) | research.md "Reload efficiency" |
| Reload efficiency: SN700 3.634 s with +15 % | 3.16 s (time / (1 + sum)) | research.md "Reload efficiency" |
| DB12 - Raining Cash without mods | about +64 % DPS against the old model (+8 % Final DMG per reloaded round, up to 10) | research.md "Reload state" |
| ACS12 - Netherworld without mods | about +18 % | research.md "Reload state" |
| R500 - Memento without mods | about +59 % (1 round per Fast Gunner proc) | research.md (assumption package 2) |
| DBSG - Doombringer without mods | about +30 % (Attack up to 3 stacks) | research.md (assumption package 2) |
| G17 - Hazardous Object, DE.50 - Wildfire | +8.4 % / +5.4 % (a buff cast again counts as added) | research.md (assumption package 2) |
| SOCR - The Last Valor | Shrapnel every 4 hits, a crit counts as 2 hits, after a crit 2 Shrapnel triggers for 1 s; about +25 % DPS without mods (before: no Shrapnel) | research.md "Weapon traits that ran in part" |
| MG4 - Conflicting Memories without mods | Shrapnel every 6 weapon hits (buff 110130000 counts as a Shrapnel proc), +2 body parts; about +41 % DPS | research.md "Weapon traits that ran in part" |
| Fortress Warfare of gun traits (DB12 - Raining Cash, MGL, FP9 - Additional Rules, M416 - Autumn Equinox) | the area is a proc; the player stays in it; the state lasts the keyword's 5.11 s, not the trap's 10 s (Sandstorm 20 s); about +19 / +64 / +11 / +5 % DPS | research.md "Weapon traits that ran in part" |
| DBSG - Doombringer: chance of The Bull's Eye by distance | 80 % within 8 m (distance hit – player), 30 % beyond | research.md "Weapon traits that ran in part" |
| DE.50 - Wildfire on one target without The Bull's Eye | the spread box finds the main target: it gets The Bull's Eye and the "+25 % Weapon DMG if no target" buff does not start | research.md "Weapon traits that ran in part" |
| Dual Fury with Drifter Gauntlets: how long Burn lies on you | the Burn state (353202100: 6 s in the data, 8 s in the text, after 4 full hits) counts as "affected by Burn": the gauntlets' +15 % active about 95 % of a fight | research.md "Weapon traits that ran in part" |
| Drifter Gauntlets without Dual Fury | no item of the build puts Burn on you: off (enemies' Burn on you is not modelled) | research.md "Weapon traits that ran in part" |
| MPS7 - Outer Space without mods | a lightning of 500 % Psi Intensity (Shock) after 12 hits on a target with Power Surge; about +78 % DPS | research.md "Own hits of the trees" |
| PDW90 - Holographic Resonance without mods | an area hit of 800 % Attack (Weapon DMG, can crit) every 11 hits on the main target; about +67 % DPS | research.md "Own hits of the trees" |
| KVD - Boom! Boom! without mods | an explosion of 300 % Psi Intensity (Blaze) at most every 2 s on the main target, it applies Burn; about +32 % DPS | research.md "Own hits of the trees" |
| R500 - Hammerhead Shark without mods | each hit on a target with Power Surge deals 150 % Psi Intensity Shock DMG to it (110300400); about +97 % DPS | research.md "Own hits of the trees" |
| QBJ97 - Firey Trees and Silver Flowers without mods | a missile of 500 % Psi Intensity (Unstable Bomber DMG) at 8 % of the hits, up to 16 % in long fire (8 + 8·t²/(t²+30)); it never misses; about +171 % DPS | research.md "Own hits of the trees" |
| SOCR - Cosmic Visitor without mods | an Ice Spear (130 % Frost Vortex DMG) every 5 hits; about +27 % DPS (the 2 spears of each Frost Vortex not counted) | research.md "Own hits of the trees" |
| Own hits of trait trees (NodeAttack) | they trigger "on hit" effects only with an element, status damage or keyword filter (as DoT ticks), never weapon-item or bullet checks; no weakspot | research.md "Own hits of the trees" |
| Multi-Bounce, Bounce Rampage | +7.5 % per Bounce part (2 at the start) and +15 % per Bounce target (1 at the start), from the player's attributes, on one target too | research.md "Own hits of the trees" |
| SN700 - Finale: last bullet with 3 or 4 Reverb stacks | 3 or 4 extra Shrapnel triggers | research.md "Weapon features" |

## Mods, armor, calibrations

| Check | Expected | Source |
|---|---|---|
| Calibration roll "Weapon DMG bonus" | counts as Attack % (one sum with other Attack %) | research.md "Calibrations" |
| Weapon card DMG and the calibration fields "on card": check with 2 more weapons (another tier or star, another style), read DMG, Crit Rate (or the sub-attribute's row) and the roll shown while crafting | DMG = round(gun_preset_attack × preset_attack_radio × (1 + roll) × (1 + bullet Attack %)); no style, mods or armor on the card; sub rows = base of the star + sub-attribute. SN700 - Finale T5 ★6, Rapid Shot (legendary), Copper Ammo: 1883 = 1,330 × 1.416, Crit Rate 23.3 % = 10 % + 13.3 % (player screenshot 2026-12-15); open: the same weapon with AP Ammo (expected 2,166) | research.md "Calibrations" (the weapon card) |
| Three shiny mods with "Magazine Capacity" | +0.05 rounds in the data, so probably no effect | research.md "Reload efficiency" |
| Fortune's Favor | weakspot hits deal normal damage; weakspot triggers still fire | research.md "Combat scenario" |
| Resonance mods | each Burn or Frost Vortex tick counts as one instance of elemental DMG | research.md (assumption package 1) |
| Gravity Tide set | stacks per 5 m in the air; the 4-piece "no decay after 30 m" never applies in the model | research.md "Combat scenario" |
| Starfall Fox Skin and other "not in combat" effects | only the first shot; combat ends 6 s after the last hit | research.md "Combat scenario" |
| Glide Pants | Reload efficiency +100 % for 2 s after a slide, with every weapon | research.md "Reload efficiency" |
| Turret Enhancement (gloves, "Facilities DMG +10 %") | no change of the gun's damage; only the turret that the player controls gets the Attack | research.md "Turrets, weapon type, hit events" (package 3) |
| Viper Mask with DE.50 - Jaws | Unstable Bomber coefficient +25 % from the mask's own +50 % range (before: the cap +200 %), about +5 % DPS instead of +42 % | research.md "Turrets, weapon type, hit events" (package 3) |
| Gravity Tide Set (3) in the average model | Upper Hand stacks on average over 60 s: about 1 at 25 % in the air, 5 at 50 %, 10 at 100 % (before 12); the 4-piece +15 % only with 4 pieces | research.md "Turrets, weapon type, hit events" (package 3) |
| Super Charged, Cryo Blast, Boomerang Bullet | the keyword's hit event at each proc (Bounce: each hit) builds the stacks, each event once (since Explosive Shrapnel; before every live copy of the keyword buff heard it: Ø 5.5, 3.1, 10.0): Ø 3.7 of 6, 1.6 of 5, 9.9 of 10 | research.md "Turrets, weapon type, hit events" (package 3), "Keyword counters of the mask mods" |
| Explosive Shrapnel (mask mod, e.g. 2400086): what explodes | every 20th Shrapnel **trigger** (not hit part) makes one Blast Shrapnel: the first hit of that trigger, Shrapnel base +300 % (4 × a normal Shrapnel hit with the same values) and always a crit (crit DMG on top); the other parts of that trigger are normal. KAM - Pioneer: 5 Blast Shrapnels in 60 s (118 triggers), +3.7 % DPS against the mod without its core effect; SN700 - Finale: Reverb triggers count, the 5 parts of the last bullet do not, +3.1 % | research.md "Keyword counters of the mask mods" |
| Explosive Shrapnel: does the counter reset? | no reset at a reload or a weapon switch (a Shrapnel secondary weapon counts into the same counter); it ends only after 60 s without a Shrapnel trigger. Test: count 19 triggers, reload or switch, then 1 more: it should explode | research.md "Keyword counters of the mask mods" |
| Precision Bounce (mask mod 2400087) with MPS5 - Blue Tiger | +125 % Bounce coefficient on the next bullet's Bounce after 6 Bounce triggers; the calculator reaches it after 3 Bounce hits (a cast of the counter 589614100 adds a stack and the tree adds 1 more; `refresh_buff_stack` 0 suggests that the game adds only 1), +5.6 % DPS (before: text only). Count the Bounces until the big one | research.md "Keyword counters of the mask mods" |
| Most Wanted (mask mod 2400401, "each mark: Attack +5 %, 3 stacks, 8 s") | an assumption at 100 % now (before text only): DE.50 - Wildfire +20 % DPS; the simulation does not run the branch of the mark | research.md "Keyword counters of the mask mods" |
| Ammunition: KAM - Pioneer without mods, AP Ammo against Copper Ammo | damage per hit × 1.15 (Attack +15 %, one sum with the other Attack %); 1,660 → 1,910 DPS; Steel-Core × 1.08 | research.md "Ammunition" |
| Ammunition: a keyword weapon (e.g. Burn) with AP Ammo | the keyword's damage × 1.15 (Psi Intensity +15 % of the gun in hand) | research.md "Ammunition" |
| Ammunition: weapon card damage | the card shows the damage without the bullet's bonus (the bonus comes from the loaded bullet). **Update 2026-12-15: the UI scripts say the opposite: the card shows base × (1 + roll) × (1 + the bullet's Attack %), e.g. SN700 - Finale T5 ★6, roll 41.6 %: Copper 1,883, AP 2,166; see the row "Weapon card DMG".** | research.md "Ammunition", "Calibrations" (the weapon card) |

## Deviations and melee

| Check | Expected | Source |
|---|---|---|
| Own damage of combat deviations | the model gives high values (e.g. about 4,900 per hit of Butterfly's Emissary at Psi 500) | research.md "Combat deviations" |
| Combat deviation in Manibus (or any scenario but "Deviation: Survive, Capture, Preserve"): does it follow you and attack on its own? | no: only the battle skill and the ultimate; no automatic attack, no weakspot mark ("Weakspot DMG taken"), no own hits, no command skill "Designated Target" (the calculator counts none of them there; before: Butterfly's Emissary +50.4 % Weakspot DMG taken and own hits, SN700 - Finale test build 11,163 → 6,375 simulated DPS) | research.md "Combat deviations", "Game scenarios" |
| "Deviation: Survive, Capture, Preserve": a combat deviation at your side | it follows and attacks on its own (automatic attack with its debuff, own hits); no battle skill and ultimate; Butterfly's Emissary found in the world (99900001) marks +40 % at Skill Rating 5 (15 + 5 × rating), not +50.4 % | research.md "Combat deviations", "Game scenarios" |
| RaidZone: skills of Pyro Dino, Polar Jelly, ZapCam … (14 deviations) | other skills than in Manibus (the `_pvp` behaviours); the calculator shows the Manibus skills | research.md "Combat deviations", "Game scenarios" |
| Mutation power regeneration | 1.1 per second (one signature move per 60 s) | research.md "Combat deviations" |
| Does Butterfly Swarm (battle skill of Butterfly's Emissary, Weapon DMG) trigger Shrapnel? SN700 - Finale and KAM - Pioneer, watch the Shrapnel numbers while only the butterflies hit | Finale: yes (the hit carries the weapon in hand, the trigger checks the item); Pioneer: yes, 30 % per hit ("On hit", Weapon DMG only), in the calculator only for the swarm's weakspot hits like the Finale (untested). Earlier versions of the calculator said "Finale never" (4,779 DPS with both skills instead of 7,253). **Status: confirmed 2026-12-15 (player test, game version 2464723: ultimate, then battle skill, no shots: 4 Reverb stacks, so the swarm's hits trigger the Finale's Shrapnel; also community reports 2025-12-25 developers' announcement, Anestic 2026-10-14, WhiteZero 2026-10-09 and the bytecode, `NodeAttack` merges the holder snapshot with `weapon_no`). KAM - Pioneer is not tested.** | research.md "Battle skill and ultimate" (skill hits and the weapon's triggers) |
| Butterfly Swarm with SN700 - Finale on one target, **ultimate first, then the battle skill, no shots**: Reverb stacks and Invincible Strike (cradle) stacks | every swarm hit is an event and, under the ultimate, a weakspot hit that fires the Finale (5 procs, Reverb at its maximum 4, the 5th wasted); Invincible Strike: 1 stack per weakspot hit event (swarm hits and Shrapnel parts), at most 10. **Status: confirmed 2026-12-15 (player test, game version 2464723, training dummy): 4 Reverb stacks and 10 Invincible Strike stacks.** The 10 stacks show at least 2 procs (the Cage Helmet, `keyword_proc_time_shrap` +1, doubles the Shrapnel hits of a proc but not the stack gain), not the number of swarm hits | research.md "Battle skill and ultimate" (stacking) |
| Butterfly Swarm with SN700 - Finale on one target, **without the ultimate, on level ground** (training dummy), no shots: Reverb stacks per cast | 1 of the 5 butterflies hits the head (a weakspot hit) and fires the Finale, the 4 body hits do not: exactly 1 Reverb stack per cast (the calculator: weakspot rate 20 % of the simulation; body hits of the swarm cause no proc, `OBSERVED_SKILL_PROCS`). **Status: confirmed 2026-12-15 (player test, game version 2464723): always exactly 1 Reverb stack; the player saw that exactly 1 butterfly hit the head.** The tree 354508000 has the same checks on the weakspot and the body branch (only the 40 % node 14 differs), so why body hits never fire is open (the state of the pseudo-random node, a native limit); open: also KAM - Pioneer (same kind of node), a real enemy, 2–3 targets | research.md "Battle skill and ultimate" (stacking) |
| Butterfly Swarm with SN700 - Finale on one target, **without the ultimate, from a raised position**: Reverb stacks per cast | several butterflies hit the head: 4 of 5 at the weakspot rate 80 % give 4 Reverb stacks. **Status: confirmed 2026-12-15 (player test, game version 2464723, training dummy): 4 Reverb stacks, the butterflies hit the head several times.** The share of weakspot hits of the swarm depends on the position to the target (not on aiming), and on the target's parts | research.md "Weakspot share of a skill hit" |
| Weakspot share of Butterfly Swarm's hits without the ultimate on a real enemy (different parts and sizes than the dummy): how many of the 5 hit the head, by distance, height and enemy | the calculator takes the simulation's weakspot rate (30 % by default: 1.5 of 5) for every skill hit; set the rate in the simulation settings to follow your position (level ground with the dummy: 20 %, raised: 80 %). If it is far off for common enemies, a separate value in the scenario ("weakspot share of the deviation skills' hits") is needed | research.md "Weakspot share of a skill hit" |
| Finale's 40 % branch (body hits) as a pseudo-random rule: why do the swarm's body hits never fire it, and do the Finale's own body shots (no weakspot) fire at about 40 %? | the calculator: body hits of the swarm never fire (observed), the Finale's shots 40 % (plain chances). If the game uses the pseudo-random rule that the scripts have for crits (`get_expect_rate`, `dis_count`, 0.8), the count depends on a state: 4 checks give no proc in 71–74 % from a low state, 15 % from 0. Test: body shots only (no head) on the dummy, count the Reverb stacks per magazine; then a swarm cast right after reloading and after some shots | research.md "Battle skill and ultimate" (pseudo-random chance) |
| Butterfly Swarm: spacing of the 5 hits, when they come, a target beyond 40 m? | all 5 at one moment in the calculator (they start together with the same flight; the random launch scatters them by an amount the data do not give), 0.13 s + the flight (8 m/s + 8 m/s²) after the cast: about 1.6 s at 20 m, 2.3 s at 40 m; beyond 40 m no target and no hit (the cooldown is cut by 80 %, not modelled) | research.md "Battle skill and ultimate" (timing of the hits) |
| Weapon switch before the swarm's hit (the "Bingo trick"): cast Butterfly Swarm with SN700 - Finale, switch weapon before the butterflies land | the hit carries the weapon in hand at the moment of the hit (the snapshot is read when `NodeAttack` runs): with the other weapon no Finale Shrapnel and no Reverb; the calculator does that. If the hit carries the weapon of the cast, the snapshot is taken earlier | research.md "Battle skill and ultimate" (skill hits and the weapon's triggers) |
| Does the cast of Butterfly Swarm count as a weapon switch and reset the Finale's Reverb? Reverb stacks right before and right after the cast | the Finale removes Reverb (buffs 354508010/020/030, node 92) in state 45 (weapon switch); Anestic says that a cast counts as a switch, WhiteZero sees a Charge shot vanish. The calculator does not reset Reverb at a cast (unknown); if it does, the swarm builds Reverb only after the cast | research.md "Battle skill and ultimate" (stacking) |
| Activity rating and the cooldown of the battle skill | cooldown / (rating / 10 + 0.5): rating 5 gives 15 s, rating 1 gives 25 s | research.md "Combat deviations" |
| Kukri kill with an ice cube | the kill counts and gives the trait buff; the cube has 2.5 × Psi Intensity HP | research.md "Melee kill trigger" |
| Melee swing to hit | light about 0.5 s, heavy about 1 s | research.md "Melee kill trigger" |
| Deviation Master (cradle 4006, 4023) | +50 % against bosses and elites only while the combat deviation is out (without one: −33 % DPS against the old model); against an unset class once | research.md "Turrets, weapon type, hit events" (package 3) |

## Enemies

| Check | Expected | Source |
|---|---|---|
| Enemy HP with grade and scenario level | the factors of grade/players (A) and season level (S) add up: base × (1 + (A−1) + (S−1)) | research.md "Enemies" |
| Enemy HP at level 50 solo | Gnawer 12,480, Shadow Hound (420110) 843,550; squad 24,710 / 5,904,840; Shadow Hound grade 7: 995,389; 4 players in the open world: Gnawer 24,960, Shadow Hound 2,024,520 | research.md "Enemies" |
| Weak part with its own factor: Shadow Hound 420110 (head weak ×2), 30 % weakspot hits | DE.50 - Wildfire 2,749 DPS instead of 1,993 on the dummy, KAM - Pioneer 2,289 instead of 1,660 (+38 %); Shadow Hound 420111: arms ×10, teeth ×0.5 | research.md "Enemies", body parts |
| Enemy without a weak part | no weakspot hits at all (no weakspot damage, no "on weakspot hit" triggers) | research.md "Enemies", body parts |
| Calamity Owl at 50 % HP | HP locked at 49 % for 40 s from the moment it reaches 50 %; hits show numbers but take no HP; on-hit effects still trigger | research.md "Enemies", immunity phases |
| Omen: Manibus at 51 % HP | HP locked at 50 % for 5 s | research.md "Enemies", immunity phases |
| FULL invincibility of a boss skill (Shadow Hound `star_fall`, Lady Sea Nettle `xishui`) | hits are not processed: no damage number, no on-hit effect; LOW invincibility (Secret Servitor's shield): 0 damage, effects trigger | research.md "Enemies" (bytecode of `CompBeHitServer`) |
| Level adapter: weapon damage against an enemy of your level | the game would count it against the HP of about 10 levels higher (×0.58 for the Gnawer at 50); DoT not; not in the calculator | research.md "Enemies" |
| Hot Rock / Cold Crystal Ore | 90 % resistance to Blaze, Frost, Shock and Blast | research.md "Enemies", defense |
