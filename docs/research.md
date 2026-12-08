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

- Coefficients (examples): Unstable Bomber 120 %, Frost Vortex 50 %. The game data has the
  same values (see "Keywords and status damage").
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
Bull's Eye, ...) → crit rate / crit DMG / weakspot DMG with the condition "target status";
`attack_type_dam_add_rate_dot` (E43) → Status DMG; `element_type_dam_add_rate_{fire,ice,
lightning,explode}` → Blaze / Frost / Shock / Blast DMG; `weapon_rpm_add_rate` → fire rate;
`skill_power` → Psi Intensity; percent of the base value (affix type 2, `value_type` 2):
`attack` → Attack %, `weapon_magazine_size` → magazine %, `skill_power` → Psi Intensity %;
keyword attributes → keyword buckets `kw.<keyword>.<stat>` (see "Keywords and status
damage"). Everything else (DMG reduction, HP, movement, final DMG, ...) is shown but not
calculated.

Result (game version svn 2464723), counted at core effect level 5:

| | evaluated into the damage model | text only |
|---|---|---|
| core effects, armor | 41 of 66 (before the keyword buckets: 25) | 25 |
| core effects, weapon | 19 of 36 (before the keywords: 1, Shooting Blitz) | 17 (HP, ammo refill, spreading, area size, ...) |
| sub-attribute entries | 71 of 83 entries (highest level; before: 32 of 88, counted differently) | 12 (HP, DMG reduction, ...) |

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
- Weapon mods: all fit every weapon (`apply_list` = all weapon types). `genre_lib` equals
  the trait's `keyword_status_id`; the picker does not filter by the weapon's keyword yet.
- Not in the model: final-DMG effects, DMG against targets with a status
  (`debuff_type_dam_add_rate_*`), effects on allies (Fortress Warfare area buffs).
- The calculator has one slot per equipment piece (weapon + 6 armor). A second weapon
  mod slot and the deviation/cradle bonuses are not covered.

## Armor

Code: `app/src/lib/armor.ts` (data, calculation), `app/src/components/calculator/armor-view.ts`
(view model, result), `app/src/lib/builds.ts` (state), `armor-panel.tsx` (UI). Armor effects use the same evaluation as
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

### In the calculator

`calculator.tsx` loads keywords, mods and armor in the background (the armor in parallel
to the mods, with the same `BuffEvaluator`) and adds the armor bonuses (`ArmorResult.bonuses`,
own bonuses included) to the mod bonuses and the weapon trait in one `sumBuckets` call, so
"DMG vs enemy type" counts only the highest class over all sources. The Psi Intensity
of the parts (`ArmorResult.psiIntensity`) is added to the Psi Intensity from effects and to
the field "More Psi Intensity" (weapon, character, buffs); the percent bonus applies to
the sum. Bucket names come from one place (`bucket-labels.ts`); the own bonuses of mods and
armor offer the same buckets. Own bonuses of absolute buckets (Psi Intensity, stacks) are
plain numbers, all others percent (`customValue`). The formula for a whole build is in one
place, `build-calc.ts` (`computeBuild`; `evaluateBuild` for a stored build): the calculator
and the comparison of builds use it. Settings: one build object (`lib/builds.ts`) in
`oh-current-v2`; saved builds in `oh-builds-v1`, the inventory in `oh-inventory-v1`. The older
keys `oh-calculator-v1` (weapon, bonuses, mods) and `oh-armor-v1` (armor) are read once and
taken over. Checked in the browser with the ACS12 - Pyroclasm
Starter (Burn): 4 pieces of the Blackstone Set (Heat) give Psi Intensity 340; the keyword
DPS rises from 0 to 793 (burst).

### Assumptions and open points

- The 2-piece text of the Blackstone sets has a placeholder without a value in the game
  data ("gain {1} stack(s)"); it is shown as "?".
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

## Keywords and status damage

Code: `app/src/lib/keywords.ts` (data), `app/src/lib/damage.ts` (formulas),
`app/src/components/calculator/build-calc.ts` (trait of a weapon), `trait-info.tsx` and
`result-panel.tsx` (UI).

### Table chain

| Value | Source |
|---|---|
| keyword of a weapon | `gun_blueprint_attr_data[(bp, star)].fixed_skill_code` → `passive_skill_data[code]`: `keyword_status_id` (301 Burn, 302 Power Surge, 303 Frost Vortex, 304 The Bull's Eye, 305 Fortress Warfare, 306 Unstable Bomber, 307 Fast Gunner, 310 Blunt DMG (melee), 311 Bounce, 312 Shrapnel; the same numbers as the mod families `genre_lib`), `keyword_buff_id` (110100000 Shrapnel … 110900000 Fast Gunner), `buff_id` (trait buff) |
| keyword name | `buff_level_data[(keyword buff, 1)].buff_name` (EN "Burn", DE "Verbrennung") |
| how it works | `buff_level_data[(keyword buff, 1)].buff_desc`: an internal formula text, e.g. Burn "every 0.5 s {1} % Psi Intensity status DMG, {2} s, up to {3} stacks; Blaze element, no crit, no weakspot, no falloff; coefficient = {1} % Psi Intensity × stacks × (1 + Burn DMG coefficient bonus) × (1 + Burn final DMG bonus)" |
| base values | `char_property_data[attr].init_val` (the trees read these attributes): `skill_dam_base_dam_shrap` 0.6, `_proj` 0.4, `_surge` 0.5, `_vortex` 0.5, `_blast` 1.2, `dot_dam_base_dam_scorch` 0.12, `keyword_base_multiplier_mark` 0.08, `_armed` 0.2, `_draw` 0.01; `tag_buff_layers_scorch` 5, `tag_buff_layers_quick_draw` 5, `keyword_trap_num_vortex` 2; `keyword_proc_crit_enable_shrap` / `_proj` 1, others 0; `keyword_proc_time_*` 1 |
| duration | `buff/buff_data[(keyword buff, 1)].buff_params.life_time`: Burn 6, Frost Vortex 4.1, mark 12, Fortress Warfare 5.11, Fast Gunner stack buff 110900100: 2 |
| tick | tree constants: `NodeBuffLoopTask` 0.5 s (Frost Vortex); Burn: loop time 0.5 / (1 + `dot_dam_frequency_add_rate_scorch`) |
| Psi Intensity | `skill_power` (D41); comes from armor (`equip_origin_data` `base_attr_name_list` `D4100`), see "Armor". Not on weapons |
| trigger | trait buff tree: `NodeAttackEvent` (on hit, `multi_bullet_one_attack`: one check per shot) → `NodeBuffProbabilityTask` (`probability` %, `use_input`: × (1 + `keyword_proc_chance_add_rate_<kw>`)) → `NodeCastBuffToTarget` keyword buff |
| trait bonuses | the trait buff's own `NodeChangeAttr` (e.g. Pioneer: Shrapnel DMG +60 %, Pyroclasm Starter: Blaze DMG +20 %) |

Attribute suffixes: `shrap` Shrapnel, `proj` Bounce, `scorch` Burn, `surge` Power Surge,
`vortex` Frost Vortex, `blast` Unstable Bomber, `mark` The Bull's Eye, `armed` Fortress
Warfare, `draw` / `quick_draw` Fast Gunner, `all` every keyword. Stats: `keyword_proc_dam_add_rate_*`
(keyword DMG), `keyword_proc_chance_add_rate_*`, `keyword_proc_crit_rate_add_rate_*`,
`keyword_proc_crit_dam_add_rate_*`, `keyword_proc_weak_dam_add_rate_*`,
`keyword_proc_crit_enable_*`, `keyword_proc_time_*` (triggers per proc),
`skill_dam_base_dam_*` / `dot_dam_base_dam_*` / `keyword_base_multiplier_*` (base),
`tag_buff_layers_*` (max stacks), `tag_(de)buff_time_extend_add_rate_*` (duration),
`dot_dam_frequency_add_rate_*` (tick rate).

### Formulas in the calculator

```
triggers/s = shots/s × min(1, chance × (1 + trigger chance bonus)) × trigger count
Shrapnel, Bounce (weapon DMG, can crit, weakspot, falloff):
  hit = Attack × (1 + Attack %) × falloff × base × (1 + Weapon DMG) × (1 + enemy DMG)
        × (1 + keyword DMG) × (1 + crit rate·crit DMG + weakspot share·weakspot DMG + Vulnerability)
  crit rate/DMG and weakspot DMG = weapon values + keyword bonuses
status (Burn, Power Surge, Frost Vortex, Unstable Bomber):
  tick = Psi Intensity × (1 + Psi %) × base × (1 + Status DMG) × (1 + Elemental DMG)
         × (1 + keyword DMG) × (1 + enemy DMG) × (1 + Vulnerability) [× crit if enabled]
Burn DPS     = tick / interval × stacks,   stacks = min(max stacks, triggers/s × duration)
Vortex DPS   = tick / 0.5 s × vortices,    vortices = min(max, triggers/s × 4.1 s)
Surge/Bomber = triggers/s × tick
mark         = Vulnerability + 8 % × uptime,   uptime = 1 − e^(−triggers/s × 12 s)
Fortress     = Weapon DMG + 20 % × uptime
Fast Gunner  = per stack fire rate + 1 % (L99) and Attack + 1 % (tree constant)
sustained    = the same with triggers/s × magazine time / (magazine time + reload)
```

Weapon mod core effects that live in the keyword trees: many weapon mod buffs only save a
value (`NodeBBSaveFloatData`) or exist as a flag; the keyword tree checks
`buff_checker(mod buff)` and casts a sub-buff (Shoot Out: Fast Gunner casts 580901100 when
580901000 exists; its value `rate` comes from the mod's blackboard). The evaluator walks
the keyword tree behind such checks (`BuffEvaluator.evaluateLinked`) and reads the
blackboard values of the mod at its level (level variant `(B + L) × 100`).

Result: 19 of 36 weapon core effects in the model (Shatter Them All, Shrapnel Smash,
Shield Breaker, Cryo Blast, Cryo Catalyst, Flame Resonance, Super Bullet, Multi-Bounce,
Boomerang Bullet, Bounce Rampage, Shoot Out, Precision Rush, Shooting Blitz, Cowboy,
Super Charged, Vulnerability Amplifier, Shock Rampage, Static Shock, Surge Amplifier).
Text only: Shrapnel Souvenir, Embers, Blaze Blessing, Burning Wrath (chance for +1 stack),
Shattering Ice, Frosty Blessing, Recover Mark, Hunter's Perk (debuff on the enemy),
Spreading Marks, United We Stand, Durable / Portable / Final Territory (area buffs on
allies), Reckless Bomber (crit rate → bomber DMG, computed at runtime), Bombardier Souvenir,
Heavy Explosives, Shock Diffusion.

### Game text markup (weapon traits, mod and armor effects)

The text of a trait is `buff_level_data[(trait buff, 1)].buff_desc` with `desc_value` for `{n}`.
Structure in the raw text (parsed by `lib/rich-text.ts`, shown by `game-text.tsx`):

- `\n` = one paragraph = one bullet in the game's item panel (some texts begin with `▪` or a space).
- `#[k=b4]40%#l`: number or stat highlight (turquoise); `#[k=b5]…#l`: keyword colour (gold);
  other `k=bNN`: item quality, element type; `#c2bfba4…#n`: colour (2bfba4 turquoise, d1356a red);
  `#7#+5%#7#`, `#12#…#12#`: highlight between two equal marks.
- `#[u]#[k=b5]#E(KEYWORD:{param})Shrapnel#e#l#[/u]`: keyword (gold, underlined, with an explanation
  in the game). `{param}` is filled by the game; the tag name is translated (`STICHWORT`,
  `SCHLÜSSELWORT` …). The app finds the keyword by its name. A few texts have `#E(…)#l` without `#e`
  and the German text has the variant name "Brand" for Burn.
- `[Reverb]` / `【残响】`: a status the trait defines itself (plain text in brackets).
- Panel title and description of the keyword: `buff_tag_data[keyword_status_id]` (`is_keyword` 1):
  `chs_name`, `simp_desc` ("Deals DMG to extra parts of the enemy."), `buff` (keyword buff, its
  `buff_desc` is the explanation in the tooltip).
- Armor set effects (`suit_data.affix_suit_value_list`) have no markup, the numbers are plain text.

### Assumptions and open points

- The formulas follow the internal descriptions and the community model; the damage code
  itself is native (not in the scripts) and was not seen. Not verified in game.
- "Coefficient bonus" of the descriptions = changes of the base attribute (absolute:
  0.12 + 0.03); "final DMG bonus" = `keyword_proc_dam_add_rate_*`. Status DMG, Elemental
  DMG, enemy DMG and Vulnerability as separate factors on status damage: community model.
- Weapon DMG applies to Shrapnel and Bounce ("weapon DMG" in the descriptions), not to
  status damage. Shrapnel hits another part: the user's weakspot share is used.
- Stacks and uptime are averages (min(max, rate × duration), 1 − e^(−rate × duration)); the
  game refreshes the duration on each trigger. Buff keywords use the fire rate without
  their own bonus (no feedback loop).
- Triggers: the lowest chance of the plain "on hit → probability → cast" paths; a higher
  weakspot chance is ignored. Counters ("every 3 hits"), reloads, crit-only and cooldown
  triggers are "special": the user enters the chance per shot. Some trait texts show other
  chances than the tree (Wildfire text 60 %, tree 40 %; Bullseye text 70 % on weakspot,
  tree 40 %): perhaps star levels; open.
- Bounce: one hit per trigger; the second bounce and more targets are not counted. Frost
  Vortex: the target stands in all vortices. Unstable Bomber: centre damage (no edge loss).
- Trait bonuses: only static ones (no condition, no duration) count; conditional ones are
  listed and can be typed in.
- Psi Intensity is typed in (the armor panel computes it from the armor; not connected yet).
- Keyword attributes in linked keyword trees count for the player (the holder of a keyword
  sub-buff is not always clear from the tree, e.g. Unstable Bomber).

## Next steps

1. Connect the armor panel (Psi Intensity, set bonuses) to the calculator.
2. Calibrations, deviations from the game data instead of manual bonuses; conditional
   trait effects and special triggers (counters, reloads, cooldowns).
3. Look for the damage formula parameters (`formula_*`, `specific_formula*`).
