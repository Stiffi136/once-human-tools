# Research notes

Goal: a damage calculator for Once Human, for me and my friends. The game data
(weapons, mods, armor, calibrations) comes from the players' own game installation.

## Extraction

The game data can be read from the installed game without decryption. See
[data-format.md](data-format.md) for the details.

### Weapons

Checked against the Fextralife wiki (datamined values per tier):

| Value | Source |
|---|---|
| list of weapons | `gun_blueprint_data` with `blueprint_template_no` = 10 (20/30/40 are variants) |
| name, quality | `item_data[gun_item_no]` (quality 1 uncommon … 4 legendary) |
| tier 1–5 | items `gun_item_no + tier - 1` in `equip_data` (`art_lv` = tier, `corr_forge_lv` = craftable tiers) |
| damage per tier | `equip_origin_data[equip_origin_id].gun_preset_attack` |
| stars 1–6 | `gun_blueprint_attr_data["(blueprint, star)"]`: `preset_attack_radio` (damage ×1.00 … ×1.25), `E0100` crit rate, `E0200` crit DMG, `E0300` weakspot DMG, `fixed_skill_code` (weapon trait), `perk_slot_calibration_max` |
| fire rate, magazine, range, reload | `gun_base_params_data[gun_no]`: `weapon_rpm_affix_value`, `weapon_magazine_size_affix_value`, `weapon_range_affix_value`, `reload_loop_affix_value` (stat), `reload_loop_time` (s) |
| damage falloff | `dis_damage_value1` = (full damage range, 1.0), `dis_damage_value2` = (min damage range, factor) |
| pellets | `client_data/bullet_pattern_data[bullet_pattern_no].bullet_num` |
| weapon type | `gun_kind_name`; `weapon_prototype_data[prototype_no].weapon_type` |
| trait name | `passive_skill_data[fixed_skill_code].name` |

Example M82A1: tiers 152 / 234 / 374 / 584 / 888, 85 RPM, magazine 8, range 55 m.
(OHDB lists 584 as "T5"; the wiki and the game data give 584 for tier IV.)

### Other tables (first look)

| Table | Content |
|---|---|
| `affix_prototype_data` | affix codes (e.g. `E4200` Weapon DMG) → name, format, `attr_id` |
| `char_property_data` | character attributes (848) with limits |
| `mod_*`, `new_mod_*` | mods, mod levels, entries |
| `gun_calibration_affix_option_data`, `gun_correct_common_terms_data` | calibrations |
| `formula_*`, `specific_formula*` | formula parameters (not checked yet) |
| `buff_*`, `deviation_*`, `cradle_*` | effects, deviations, cradle |

### Earlier work by others

- Dumbrava, *Taking Apart Once Human Game Files* (Nov 2024): the NPK format, step by step.
  https://dumbrava.ca/posts/20241105-taking-apart-once-human-game-files
- DKDave, QuickBMS script for the beta NPK format.
  https://github.com/DKDave/Scripts/blob/master/QuickBMS/Once_Human_Beta_NPK.bms
- SOAR Studios: zstd with a 256 KB dictionary embedded in the client (no code published).
  https://soar-studios.com/projects/once-human-data-extraction
- UnknownCheats thread (2024): data in `game_common/data/*.pyc` as `bindict`; reported
  encryption at that time. The current files are not encrypted.
  https://www.unknowncheats.me/forum/other-mmorpg-and-strategy/649533-human-game-files.html
- NeoX research for other NetEase games: denpk2 (NeoX 2, Python 3.11, marshal format
  unchanged), NeoXResearch, nxpk, neox_tools, NeteaseUnpackTools.

No third-party extraction tool is used in this project.

### Practical notes

- Only read files. Do not touch the running game (no memory reading, no hooking):
  the game has an anti-cheat.
- Game updates change the data. The web app reads the data again from the player's
  installation, so the tool itself does not need an update.
- Legal: the NetEase terms probably forbid reverse engineering. This project does not
  publish game data; each user reads their own installation.

## Existing databases (for cross-checks)

| Source | Content | Terms |
|---|---|---|
| https://oncehumandb.com | datamined weapons, armor, mods, calibrations, deviations, cradle; build planner with DPS | no scraping or bulk download without permission |
| https://oncehuman.world/en/db | detailed: mods, tuning blueprint odds, drop tables | not checked |
| https://oncehuman.wiki.fextralife.com | mods with values per level, weapons per tier, sets | no copying (Valnet) |
| https://once-human.fandom.com | weapon and mod pages | not checked |

Note: the mod overhaul in v2.3.1 (December 2025) changed mods (fixed sub-attributes,
mod level up to 17, shiny mods) and calibration blueprints. Older guides are outdated.

## Existing calculators

- meta-builds.net/damage-calculator: basic/advanced mode, crit, weakspot, status procs,
  DoT stacks, 60 s simulation, A/B comparison. No game data; values are typed in.
- Build planners with DPS: oncehumandb.com, wikily.gg, ohdex.gg, oncehumanwiki.com.

## Damage formulas (community knowledge, not official)

### Physical

```
Hit = Base × (1 + Weapon DMG%) × (1 + Crit DMG%·[crit] + Weakspot DMG%·[weakspot] + Vulnerability%)
```

- Crit and weakspot damage are additive in the same bucket.
- Average crit part: `Crit Rate × Crit DMG`.
- Modifiers of "Attack" are additive with each other (e.g. ammo bonus and the
  "Rapid Shot" calibration, −10 %).

### Elemental / status (Burn, Unstable Bomber, Frost Vortex, Power Surge, ...)

```
Tick = Psi Intensity × keyword coefficient × (1 + Elemental DMG%) × (1 + Status DMG%) × (1 + specific, e.g. Burn DMG%)
```

- Coefficients (examples): Unstable Bomber 120 %, Frost Vortex 50 %.
- Elemental DMG and Status DMG are separate multipliers.
- Hybrid with crit: `average = elemental damage × (1 + crit rate × crit DMG)`.

Other buckets mentioned in guides (order to be checked): enemy type (normal, elite,
great one), vulnerability, set bonuses, cradle, deviations, food.

Sources:

- https://reddit.com/r/OnceHumanOfficial/comments/1wfkhl0/how_damage_calculations_actually_work_for
- https://reddit.com/r/OnceHumanOfficial/comments/1uv437x/help_damage_calculations
- https://reddit.com/r/OnceHumanOfficial/comments/1mczwj3/crit_vs_weakspot
- https://reddit.com/r/OnceHumanOfficial/comments/1fmxhsx/bingo_rapid_damage_doesnt_math_properly
- Google Sheet "Terminology / Formulas" (Meowzrz/Farmerzez, May 2025)
- YouTube: Myelin Games, "Every Shrapnel Mod explained and tested"

## Mods

Mod system v2 (since 2.3.1). Code: `app/src/lib/mods.ts`, `app/src/lib/buff-effects.ts`,
UI in `app/src/components/calculator/mod-panel.tsx`.

### Table chain

| Value | Source |
|---|---|
| list of mods | `new_mod_property_data[mod_code]`: 871 normal (`24000xx`–`24008xx`) + 871 shiny (`241xxxx`); key `"0"` holds `extra_map_shiny_to_base` |
| name | `mod_name`, e.g. `Bullet Siphon <Violent>`; the suffix is the frame. German texts sometimes keep the English suffix or `&lt;…&gt;`: the UI shows the translated `frame_name` instead |
| slot | `apply_range` → `mod_apply_range_data`: `mod_type` 1 = weapon (1401–1409, all "weapon general", one per keyword family), 2 = armor; `apply_list` 21 helmet, 22 top, 23 bottoms, 24 shoes, 25 gloves, 27 mask (2201–2206) |
| keyword family | `genre_lib` 301 Burn, 302 Power Surge, 303 Frost Vortex, 304 The Bull's Eye, 305 Fortress Warfare, 306 Unstable Bomber, 307 Fast Gunner, 311 Bounce, 312 Shrapnel |
| shiny | normal mod → `shiny_replace_mod_code`; the shiny mod is identical except `shiny_buff_id` (one extra effect, one level, e.g. "Weapon DMG +2%") |
| level 1–17 | `new_mod_level_data[level]`: `mod_quality` 1–5, `frame_lv_1..4` = levels of the 4 sub-attributes (0 = locked; level 17 → 5/5/5/2, level 9 → 3/2/2/2) |
| sub-attributes | `new_mod_frame_lib_data[frame].sub_entry_item_no` (4 entries) → `mod_entry_data["(entry, level)"]`: `attr_no_list` (affix codes) + `attr_value_list`, or `buff_id` |
| affix → attribute | `affix_prototype_data[affix].attr_id` (e.g. `E4200` → `E42`) → `char_property_data` key with that `attr_id` (`attack_type_dam_add_rate_remote`); affix `type` 2 = percent of the base value (magazine, HP) |
| core effect | `main_entry_no` → `mod_entry_data["(main, level)"].buff_id` → `buff_level_data["(buff, level)"]`: `buff_desc` with `{n}`, `desc_value` (display values), `params` |

**Core effect level = mod quality of the mod level** (levels 1–2 → 1, 3–4 → 2, 5–6 → 3,
7–8 → 4, 9–17 → 5). Source: the game function `generate_mod_detail_v2`
(`game_common/Mod/ModDataHelper.pyc`) builds the main entry as
`{entry_no: main_entry_no, entry_level: get_mod_v2_quality_by_total(total_level)}`, and
`get_mod_v2_quality_by_total` reads `new_mod_level_data[total].mod_quality` (read from the
constants and names of the code objects; the bytecode itself was not decompiled).
`get_mod_v2_quality_by_code` returns 7 for shiny mods: a display rarity only.

The buff level of an entry is the entry level. Single-level buffs (e.g. weapon core
effect 580102000) only have level 1: use the highest level ≤ the entry level.

### Buff behaviour

| Value | Source |
|---|---|
| life time, stacks | `buff/buff_data["(buff, 1)"].buff_params`: `life_time` (−1 = permanent), `buff_max_stack`, `multi_buff_limit` (independent copies, e.g. "stacks 3 times" with 3 s each) |
| tree of level L | buff `(B + L) × 100` (e.g. 589720000 level 5 → 58972000500) if it exists in `buff_data`, else B. A level variant has `base_tree_name` + `dynamic_node_list` (replaces nodes of the base tree, values baked in) |
| level values | `tree_info.dynamic_params {node: [[field path, i]]}` → `buff_level_data["(B, L)"].params[i + 1]` |

`buff_data` is the union of the shards `buff_data_0` … `buff_data_6`.

Evaluation (no table per mod, only node types): walk the tree from `entry_node` along
`event_action`. Attribute changes: `NodeChangeAttr` (`change_attr[]`: `value` fixed,
`extra_value` per level, `max_level`; an `extra_level` input pin = stacks at runtime),
`NodeChangeAttrInputValue` (value from a constant or `in_data_args`), `NodeRelateAttrChange`
(grows with another attribute, e.g. lower HP, up to `tar_value_restriction`),
`NodeDistanceDamage` (changes per metre between `distance` and `max_distance`),
`NodeBuffTargetEffect`, `NodeWeaponEffect`. `NodeCastBuffToTarget` evaluates the cast
buff (its life time = duration, its stack limit caps the stacks). The target pin tells
whether the cast buff is on the player or on the enemy. The sub-buff level is the level
of the casting buff when the sub-buff has data for it, else `buff_lv`. Checkers and event
nodes on the path become conditions (`attack_checker` → on hit, `kill_checker` → on kill,
`define_property_value_checker` on `cur_clip_left` → magazine, `NodeGetAoiEntity` →
enemies within n m, `attacker_hit_angle_checker` → from behind, …).

Attribute → calculator bucket: `attack_type_dam_add_rate_remote` (E42) → Weapon DMG;
`crit_rate` (E01), `attack_type_crit_rate_add_rate_remote` → crit rate; `crit_dam_rate`
(E02), `attack_type_crit_dam_add_rate_remote` → crit DMG; `weak_dam_rate` (E03) →
weakspot DMG; `unit_prototype_dam_add_rate_*` (E99–E102), `species_dam_add_rate_*` →
DMG vs enemy type (only the highest enemy class counts: one target is one class);
`debuff_type_{crit_rate,crit_dam,weak_dam}_add_rate_*` (against targets with Burn, The
Bull's Eye, ...) → crit rate / crit DMG / weakspot DMG with the condition "target status".
Everything else (Status DMG, elemental DMG, keyword DMG, fire rate, magazine, DMG
reduction, "Attack") is shown but not calculated.

Result (game version svn 2464723), counted at core effect level 5:

| | evaluated into the damage model | text only |
|---|---|---|
| core effects, armor | 25 of 66 | 41 |
| core effects, weapon | 1 of 36 (Shooting Blitz) | 35 (keyword effects: Shrapnel, Burn, ... not in the model) |
| sub-attribute entries | 32 of 88 | 56 (Status, elemental, keyword, magazine, HP, ...) |

Checked against the English texts (tests in `app/tests/buff-effects.test.ts`, more by
hand): Bullet Siphon, Precise Strike, First-Move Advantage, Fortune's Favor, Momentum Up,
Three Strikes, Deadshot, Distant Strike, Critical Surge, Covered Advance, Rush Hour,
Ferocious Charge, Secluded Strike, Slow and Steady, Against All Odds, Power of Striving,
Explosive Barrage, Targeted Strike, Retrusion Explosion, Quick Toss, Head-on Conflict,
the gloves (static) and the sub-attributes DMG Boost, DMG against Enemies, Lunar,
Crescent, Mirror, Rhythm, Aero.

### Assumptions and open points

- Damage formula: mod bonuses go into the same buckets as the manual bonuses (additive).
  Not verified in game.
- Calculator defaults: every effect is on with all stacks and 100 % uptime; the user sets
  stacks and uptime. Effects with a cooldown or a decay (Weapon Symphony: −10 %/s) are
  not modelled.
- Text and data differ sometimes; the calculator uses the data: Deadshot levels 1–3
  (params 0.8/1.6/2.4 % per crit, text 4 %), Wild sub-attributes (level 5 data: +12 % at
  ≤ 5 m, −0.8 %/m to 15 m; text: +4 % … +8 %), stack limits set at runtime (Resonance: tree
  `max_level` 10, text 5).
- Weapon mods: all fit every weapon (`apply_list` = all weapon types). The weapon's own
  keyword is not linked to `genre_lib` yet, so the picker does not filter by weapon.
- Not in the model: Status DMG, elemental and keyword DMG, "Attack +x %", fire rate and
  magazine changes, final-DMG effects, vulnerability debuffs on the target.
- The calculator has one slot per equipment piece (weapon + 6 armor). A second weapon
  mod slot and the deviation/cradle bonuses are not covered.

## Armor

Code: `app/src/lib/armor.ts` (data, calculation), `app/src/components/calculator/armor-view.ts`
(state, view model, result), `armor-panel.tsx` (UI). Armor effects use the same evaluation as
the mod effects (`BuffEvaluator`, `AttrEffect`, `EffectSetting`, `bucketOf`).

### Table chain

| Value | Source |
|---|---|
| list of parts | `equip_blueprint_data` with `blueprint_template_no` = 10 (20 = low-level copies of sets, 30/40 = variants, e.g. level-locked or renamed; 90 = one Falcon variant); `equip_type` of `equip_data`: 21 helmet, 27 mask, 22 top, 25 gloves, 23 bottoms, 24 shoes |
| tier 1–5 | `corr_forge_lv`; the item of a tier is the item of `equip_data` with the blueprint, the suit and `art_lv` = tier (lowest item number: "Customize" skins have the same stats). `art_lv` 0 and 6 exist but cannot be crafted |
| set of a part | `equip_data[item].suit_id` (not `suit_no` of the blueprint: it is wrong for Dark Resonance, 1038 instead of 1037). One blueprint can have several suits (Blackstone: base, Heat, Cold; Rustic: Rustic, Snowland Rustic): a part is one (blueprint, suit) |
| name, quality, icons | `item_data[item]`: `name`, `quality` (1–4), `icon`, `forge_icon`, `icon_female` |
| base stats | `equip_origin_data[equip_origin_id]`: `base_attr_name_list` / `base_attr_val_list` at star 1, e.g. Lonewolf Pants tier 5: `A0200` HP 1776, `R3600` pollution resistance 12, `D4100` Psi Intensity 74 |
| stars 1–6 | `equip_blueprint_attr_data["(blueprint, star)"]`: `base_attr_name{i}` + `base_attr_radio{i}` = multiplier of that stat (HP and Psi Intensity ×1.0, 1.05, 1.1, 1.15, 1.2, 1.25; resistances ×1) |
| legendary single part | `fixed_skill_code` of the blueprint (same for all stars) → `passive_skill_data[code]` (`name`, `buff_id`) → `buff_level_data["(buff, 1)"]` text and tree. all 41 normal blueprints without a set have one (more rows exist for the template 20–40 copies) |
| set bonuses | `suit_data[suit]`: lists with 5 slots: `affix_need_num_list` (1–4 pieces), `affix_name_list` + `affix_val_list` (direct attribute, e.g. `E0100` +5 %), `buff_info_list` ([buff, level]), `affix_suit_value_list` (text with the real numbers) |
| attribute names | `affix_prototype_data[affix].affix_name`, `char_property_data[attr].attr_chs_name` (as for mods) |

Set bonuses add up: with 4 pieces the bonuses of 1, 2, 3 and 4 pieces are active. The
pieces are counted per set (suit), one part per slot. Texts: `affix_suit_value_list` has
the real numbers; where it is empty or `"0"` (Snow Panther, parts of Gravity Tide and
Dark Resonance) the `buff_desc` of the buff with its `desc_value` is used.

Psi Intensity (`D4100`, the base of status damage) is the sum of the `D4100` of the worn
parts (with tier and star); `armorBonuses().psiIntensity`. Flat set bonuses of base stats
(e.g. Rustic Set 3 pieces: HP +600) are added to `stats`.

### Evaluation

Every set bonus and every part effect becomes a list of `AttrEffect`s: a direct attribute
through `entryEffect`, a buff through `BuffEvaluator.evaluate`. The evaluator reports one
effect per start path of a buff (e.g. Bastille: "after a reload" and "after using a
syringe" give the same +10 %); `dedupeAlternatives` merges effects with the same numbers
and the same non-trigger conditions, so they are not added up. Effect keys:
`set:<suit>:<pieces>:<i>` and `part:<slot>:<i>`.

Result (game version svn 2464723): 23 sets, 174 parts (157 with an icon in the folders
below), 41 parts with an own effect. Of 132 effects (91 set bonuses + 41 part effects)
54 are evaluated into the damage model (37 + 17, 41 %); the rest is text only (movement
speed, stamina, resistances, melee, magazine and reload, elemental damage, keyword
effects: not in the damage model yet). Checked against the English texts: Lonewolf (crit
rate +5 %, Lone Shadow +6 % per stack, crit rate after reload), Renegade (weakspot DMG
+10 %, Archer's Focus +4 % × 10), Scout (weapon DMG +8 %, +20 % when not spotted), Falcon
(crit DMG +12 %, stamina > 90 %: crit rate +5 %, crit DMG +20 %), Bastille, Drifter
Gauntlets, Cage Helmet; stats against the raw tables (`tests/armor.test.ts`).

### Icons

Armor icons are in `ui/dynamic_texpack/all_icon_res/armor_icon/{male,female}/` and
`fashion_icon/{male,female}/` (checked with the index collection `oh-npk-indexes.tar.gz`:
all 157 blueprints with an item have `icon` or `forge_icon` in one of the four folders; 108
in `armor_icon` alone). `icons.ts` has the folders in `ICON_FOLDERS` and reads
`icon` and `forge_icon` of the first item of each blueprint (`armorIconNames`,
`collectIconNames({ armorBlueprints })`; `extract.ts` passes `equip_blueprint_data`).
The set logos (`common_v4_icon_suitlogo_*`) are in `equipment_pack_ui_v2/equipment_armor/`
and `ui/texpack/equipment_pack_ui_v4/` (not read). Real images were not tested (only the
index paths). An existing icon cache has no armor icons until the game data is read again
(the fingerprint of the files does not change).

### Assumptions and open points

- Same as for mods: the bonuses go into the same additive buckets as the manual bonuses;
  every effect is on with all stacks and 100 % uptime by default.
- Data and text differ in a few effects; the calculator uses the data: Raid 3 pieces
  (data Weapon DMG +20 %, text +15 %), Lonewolf 3 pieces (data 10 stacks and 30 s, text 8
  stacks and 20 s: the 10 stacks belong to the 4-piece bonus), Lonewolf 4 pieces (data
  crit rate +8 %, text +10 %), Savior 3 pieces (data Weapon DMG +5 % × 4 stacks, text only
  mentions a shield), Gravity Tide 3 pieces, Treacherous Tides 3 pieces (scaling with HP:
  both the minimum and the maximum are read).
- Not in the model: effects that depend on temperature, on the position (allied
  territory), on resources (Energy, Deviant Power) or that act on the target, the sanity
  based HP reduction (`san_hp_ratio`), keyword effects of the legendary parts.
- The sets 1900–1908 (template 20 copies with 2–4 piece bonuses, quality 1–3, tier 1 only)
  and the template 30/40/90 variants are not read. Whether the 19xx sets are obtainable
  is not known.
- The "Customize" items (same stats as tier 5) and tier 0 / 6 are not offered.
- Armor mods (the `ModSlot` slots) are separate (mods.ts); armor mods and armor parts share
  the six slots only by name.
- The legendary parts have only one fixed effect (stars do not change it); `star_buff_id`
  of `passive_skill_data` is 0 for all parts.

## Next steps

1. Weapon traits (keywords such as Shrapnel, Bounce, Burn) and status damage.
2. Calibrations, armor sets, deviations from the game data instead of manual bonuses;
   status and keyword damage for the mod effects that are text only now.
3. Look for the damage formula parameters (`formula_*`, `specific_formula*`).
