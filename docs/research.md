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
| fire rate, magazine, range, reload | `gun_base_params_data[gun_no]`: `weapon_rpm_affix_value`, `weapon_magazine_size_affix_value`, `weapon_range_affix_value`, `reload_loop_affix_value` (the reload speed v), `reload_loop_template_no` → `gun_reload_formula_template_data` (reload time a·v² + b·v + c), swing times, `reload_time_rate_empty`, `clip_reload_mode`; `reload_loop_time` (s) is only the weapon card's text (see "Reload time") |
| shot cycle | `gun_base_params_data`: `single_time_interval` / `auto_time_interval` (by `default_shoot_mode`), `plug_time`, `shoot_time_to_trigger_plug` (bolt pull after every n-th shot); `weapon_rpm_affix_value` = 60 / (interval + plug_time / n) is the card's value (see "Shot cycle") |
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
| `gun_correct_print_data`, `gun_correct_common_terms_data` | calibration blueprints (see "Calibrations"); `gun_calibration_affix_option_data` (2 rows) is an option list of the removed calibration |
| `formula_*`, `specific_formula*` | formula parameters (PvP adjustment, global factors); the damage formula itself: see "Damage formula (game data)" |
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
- Legal: the NetEase terms probably forbid reverse engineering. The repository holds no game
  data on `main`; each user can read their own installation. The site ships a snapshot of the
  game data that the app reads (tables, logic trees, the game texts it uses; branch
  `data-snapshot`, see [data-snapshot.md](data-snapshot.md)) as a fallback: this is a decision of
  the project owner and publishes that part of the game data.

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

## Damage formula (game data)

Source: `game_common/data/formula_data/damage_formula.pyc`, a plain Python module (no bindict,
read by `pymodule.ts`, cache key `module/formula_data/damage_formula`). Code: `app/src/lib/formula.ts`
(graph evaluation, built-in copy, mapping of a hit), `app/src/lib/damage.ts` (weapon and keyword
hits), tests in `app/tests/formula.test.ts` and `formula-compare.test.ts`.

### Structure

The module only defines data (version 14):

| Name | Content |
|---|---|
| `Leaves` (118) | `(name, expr id, dependent ids)`: the inputs. Names without a prefix are attacker values (`AttackerLeaves`, 78); `BB.<name>` are values that the game binds per target (`TargetLeaves`, 39). |
| `Exprs` (318) | `(id, dependent ids, expression, initial value)`. Expressions: `("NumberExpr", n)`, `("NameExpr", name, source id)` (source −1 = leaf, else a named copy of another node), `("BinopListExpr", a, op, b, op, c …)` with `+ - * == != <`, `("FunctionExpr", fn, args …)` with `max`, `clamp`, `random`, `get_expect_rate`, `get_final_is_crit`. Operands and arguments are expr ids; ids only refer to lower ids (the list is in evaluation order). |
| `Targets` (119) | `(name, expr id)`: the named results; the damage of a hit is `final_attack` (id 317). |
| `SkillLeaves`, `BuffLeaves`, `ExtraLeaves` | empty. |

The initial values are one evaluation of the graph with the leaf defaults: the test
"initial values" evaluates the graph without leaves and gets all 318 stored values (except
the random number); this checks the operator semantics (Python precedence) of `evaluate()`.

The game fills the leaves in `dcs_extend/component_server/CompFormulaAdapter.pyc` (names and
constants read, the bytecode not decompiled): the getters pick the attribute of the attack
type, element, keyword, target class or body part of the hit, e.g.
`get_bound_attack_type_dam_add_rate` = `attack_type_dam_add_rate_<melee|remote|bomb|dot|item|facility>`
(+ `attack_type_position_dam_add_rate` × height difference), `get_bound_crit_dam_rate` =
`crit_dam_rate` (+ `highland_` / `lowland_crit_dam_rate` × height),
`get_bound_element_type_dam_add_rate` = `element_type_dam_add_rate_<element>`,
`get_keyword_proc_*` = `keyword_proc_*_<keyword>`, `get_unit_prototype_dam_add_rate` =
`unit_prototype_dam_add_rate_<prototype of the target>`, `get_species_dam_add_rate` =
`species_dam_add_rate_<species of the target>`. Per hit (`CompBeHitCommon._calc_damage`):
`unit_part_weak_dam_rate` = `dam_rate` of the hit body part, `dis_dam_rate` = falloff,
`is_weak` from the body part type. Constants (`dcs_extend/const/formula_const.pyc`):
`FormulaAttackType` 1 melee, 2 remote, 3 bomb, 4 dot, 5 skill, 6 item, 7 facility; element
types (`element_type_data.suffix_element_name`): 0 physics, 1 fire, 2 ice, 3 lightning, 6 explode.

The attack nodes of the keyword trees (`NodeAttack` / `NodeDurativeAttack` params) set the hit:

| Keyword (status) | `formula_attack_type` | `element_type` | Note |
|---|---|---|---|
| Shrapnel 312 (110100000) | 2 remote | weapon element (pin) | `use_final_dam_add_rate`, `use_final_ignore_dam_rate` true |
| Bounce 311 (110700000) | 2 remote | 0 | |
| Burn 301 (110200000) | 4 dot | 1 fire | `is_buff_damage` |
| Power Surge 302 (110300000) | 4 dot | 3 lightning | `NodeDurativeAttack` |
| Frost Vortex 303 (110400000) | 4 dot | 2 ice | |
| Unstable Bomber 306 (110800001) | 4 dot | 6 explode | |

### The formula

```
final_attack = max(0, attack × A × I × BB.pvp_adjust_factor)

attack = round((base × (1 + roll)) × (1 + Σ Attack %))   the player's attribute (see "Calibrations")

A = use_final_dam_add_rate ? Π : 1
Π = (1 + BB.bound_attack_type_dam_add_rate)         Weapon DMG (remote) / Status DMG (dot)
  × (1 + [keyword] × BB.keyword_proc_dam_add_rate   keyword DMG
       + [melee tag] × tag_melee_dam_add_rate)
  × unit_part_weak_dam_rate                         body part
  × (1 + [crit] × CD + [weak] × WD)                 crit and weakspot: one bucket
  × max(0, 1 + BB.bound_element_type_dam_add_rate)  Elemental DMG
  × (1 + other_dam_rate)                            DMG vs the target, one sum:
        other_dam_rate = [target has the status] × (BB.debuff_type_dam_add_rate + debuff_type_dam_add_rate_all)
                       + BB.species_dam_add_rate + part_dam_add_rate
                       + [melee] × melee_type_dam_add_rate + BB.unit_prototype_dam_add_rate
  × max(0, 1 + [target has a field] × (BB.species_field_dam_add_rate + BB.attack_type_field_dam_add_rate))
  × dis_dam_rate                                    falloff
  × (1 + final_dam_add_rate)                        final DMG (E98)
  × (1 + gameplay_dam_add_rate)                     tower gameplay

I = use_final_ignore_dam_rate ? Ψ : 1
Ψ = (1 + BB.hurt_deepen_rate − max(0, BB.ignore_dam_rate − ignore_dam_penetration_rate))
                                                    Vulnerability − damage reduction
  × (1 − BB.element_type_ignore_dam_rate) × (1 − BB.element_type_ignore_dam)
  × (1 − BB.attack_type_ignore_dam_rate) × (1 − BB.species_dam_ignore_rate) × (1 − BB.part_dam_ignore_rate)
  × (1 − [crit] × BB.ignore_crit_dam_rate)
  × (1 − [weak] × BB.ignore_weak_dam_rate − [not weak] × BB.non_weak_ignore_dam_rate)
  × (1 − [has field] × (1 − (1 − BB.species_field_dam_ignore_rate)(1 − BB.attack_type_field_dam_ignore_rate)))

CD = max(0, BB.bound_crit_dam_rate + [status] × debuff crit DMG + BB.species_type_crit_dam_add_rate
            + attack_type_crit_enable × attack_type_crit_dam_add_rate
            + [keyword] × BB.keyword_proc_crit_enable × BB.keyword_proc_crit_dam_add_rate + tag / melee terms)
WD = max(0, weak_dam_rate + [status] × debuff weakspot DMG + [keyword] × BB.keyword_proc_weak_dam_add_rate)

crit chance = max(0, crit_rate + [status] × debuff crit rate + attack_type_crit_enable × attack_type_crit_rate_add_rate
                     + [keyword] × BB.keyword_proc_crit_enable × BB.keyword_proc_crit_rate_add_rate
                     + BB.species_type_crit_rate_add_rate + tag / melee terms − BB.ignore_crit_rate)
[crit] = clamp(use_crit × get_final_is_crit(BB.defined_fixed_crit, random < get_expect_rate(chance, …)), 0, 1)
use_crit = (not an item) × (dot: only with a keyword) × attack_type_crit_enable
         × ([keyword] ? BB.keyword_proc_crit_enable : 1) × melee / special bullet rules
[weak] = use_weak × max(is_weak, random < get_expect_rate(non_weak_convert_to_weak_rate, …))
use_weak = 1, for dot: BB.attack_buff_use_weak
```

Additive: crit and weakspot DMG (one bucket; inside each, all crit DMG sources add up); all
"DMG vs the target" values (enemy class, species, status of the target, body part, melee type).
Multiplicative: attack-type DMG, keyword DMG, Elemental DMG, the target bucket, falloff,
final DMG, Vulnerability − damage reduction, every resistance.

### Leaves, attributes, buckets

| Leaf | `char_property_data` attribute (attr_id) | Bucket (`mods.ts` `bucketOf`) |
|---|---|---|
| `attack` | `attack` D01 = round(weapon Attack × (1 + calibration roll) × (1 + Σ Attack %)), see "Calibrations", "Attack: two levels"; status: `skill_power` D41 × keyword base | damage × (1 + roll), `attackPct`; `psiIntensity`, `psiPct`, `kw.<id>.base` |
| `BB.bound_attack_type_dam_add_rate` | `attack_type_dam_add_rate_remote` E42 / `_dot` E43 / `_melee` E41 … | `weaponDmg` / `statusDmg` |
| `BB.bound_element_type_dam_add_rate` | `element_type_dam_add_rate_physics` E31, `_fire` E32, `_ice` E33, `_lightning` E34, `_explode` E38 | — / `blazeDmg`, `frostDmg`, `shockDmg`, `blastDmg` |
| `BB.keyword_proc_dam_add_rate`, `_crit_enable`, `_crit_rate_add_rate`, `_crit_dam_add_rate`, `_weak_dam_add_rate` | `keyword_proc_*_<shrap, proj, scorch, surge, vortex, blast …>` (e.g. J12, E111, J41, J51, J61, J81) | `kw.<id>.dmg`, `critEnable`, `critRate`, `critDmg`, `weakspotDmg` |
| `crit_rate`, `attack_type_crit_rate_add_rate` | `crit_rate` E01, `attack_type_crit_rate_add_rate_remote` E146 … | `critRate` |
| `BB.bound_crit_dam_rate`, `attack_type_crit_dam_add_rate` | `crit_dam_rate` E02, `attack_type_crit_dam_add_rate_remote` E151 … | `critDmg` |
| `weak_dam_rate` | `weak_dam_rate` E03 | `weakspotDmg` |
| `BB.unit_prototype_dam_add_rate`, `BB.species_dam_add_rate` | `unit_prototype_dam_add_rate_<elite E99, boss E100, creeps E101, leader E102>`, `species_dam_add_rate_<…>` E54–E61 | `enemyDmg`, only against a fitting target (see "Target") |
| `BB.species_type_crit_rate_add_rate`, `BB.species_type_crit_dam_add_rate` | `species_type_crit_rate_add_rate_<species>` E80–E87, `species_type_crit_dam_add_rate_<species>` E88–E95 | `critRate`, `critDmg`, only against that species |
| `BB.debuff_type`, `BB.debuff_type_dam_add_rate`, `debuff_type_dam_add_rate_all` | `debuff_type_dam_add_rate_<status>` F71–F76, `_all` F11 | `vs.<status>` (`vs.burn`, `vs.surge`, `vs.vortex`, `vs.mark`, `vs.frozen`, `vs.tearer`, `vs.all`): only while the target has the status |
| `BB.debuff_type_*` (crit, weakspot), `debuff_type_*_all` | crit rate F81–F86 / F15; crit DMG F91–F96 / F19; weakspot F101–F106 / F23 | `critRate`, `critDmg`, `weakspotDmg` with the effect condition "target status" (as before) |
| `part_dam_add_rate` | `part_dam_add_rate_<head E71, body E72, limbs E73>` | `other` |
| `final_dam_add_rate` | `final_dam_add_rate` E98 (game text "Last-hit Bonus") | `finalDmg` |
| `BB.hurt_deepen_rate` | `hurt_deepen_rate` G13 (of the target, 0..1) | `vulnerability` |
| `BB.ignore_dam_rate`, `ignore_dam_penetration_rate` | `ignore_dam_rate` G11 (target, −1..0.9), `ignore_dam_penetration_rate` G12 | target: DMG reduction; penetration: `other` |
| resistances | `element_type_ignore_dam_rate_*` G41–G45, `attack_type_ignore_dam_rate_*` G51–G55, `ignore_crit_dam_rate` E05, `ignore_weak_dam_rate` E06 | target section |
| other resistances | `species_dam_ignore_rate_*` G61–G68 (DMG from an attacker species), `part_dam_ignore_rate_*` G81–G83, `ignore_crit_rate` E04, `non_weak_ignore_dam_rate` G14, `element_type_ignore_dam_*` G101–G105 | 0 |
| `dis_dam_rate` | falloff (`gun_base_params_data`) | falloff |
| `unit_part_weak_dam_rate` | `dam_rate` of the hit body part (model data, not in the tables) | target: body part (default 100 %) |

The attributes have limits (`min_val`, `max_val`): e.g. `crit_rate` 0..1, `crit_dam_rate` and
`weak_dam_rate` 0..5, DMG bonuses −0.9..10, `hurt_deepen_rate` 0..1. `hitLeaves` clamps the
bucket sums to these limits.

### In the calculator

- `formula.ts` parses the module (`parseFormula`), evaluates the graph (`evaluate`) and knows
  the leaves that the calculator sets (`FED_LEAVES`). A graph without one of them, or
  without a module (older extraction), falls back to the built-in copy `builtinHit`
  (version 14); a test checks both on random inputs. The result panel says which one is used.
- `loadKeywords` loads the graph (`KeywordData.formula`) and makes it the active formula;
  `computeBuild` puts it into `DamageInput.formula` (plain data, it goes to the simulation
  worker too).
- One hit = four evaluations (crit on / off via the node `is_crit`, weakspot via the leaf
  `is_weak`). Average = the four outcomes weighted with the crit chance of the graph
  (`final_crit_rate`, 0 if `use_crit` is 0) and the weakspot share. The simulation draws
  crit and weakspot and takes the outcome.
- Weapon bullet: attack type remote, element physics, no keyword. Shrapnel, Bounce: remote,
  keyword status id, attack value = Attack × base. Status keywords: dot, their element,
  attack value = Psi Intensity × base.
- Functions: `random` = lo + (hi − lo) × `_RANDOM`; `get_expect_rate` = the rate itself (the
  game's pseudo-random correction, see below); `get_final_is_crit` = a fixed crit wins.

The target comes from the target section of the build (see "Target"): DMG reduction,
resistances of the element and the attack type, crit / weakspot DMG reduction and the body
part go into the `BB.*` leaves of the hit; class, species and status decide which bonuses
count. Never in a field (shield). Vulnerability: the user's value + The Bull's Eye. Leaves
that the calculator sets since this change: `BB.attack_type_ignore_dam_rate`,
`BB.ignore_crit_dam_rate`, `BB.ignore_weak_dam_rate`, `BB.debuff_type`,
`BB.debuff_type_dam_add_rate`, `debuff_type_dam_add_rate_all` (`FED_LEAVES`; the built-in copy
follows them).

### Differences to the earlier model (community)

Only one: Vulnerability was a part of the crit / weakspot bucket of weapon hits
(`1 + CD·[crit] + WD·[weak] + V`); in the game it is its own factor `(1 + V − DR)`. Status
damage had it as a factor already. Without Vulnerability the numbers are the same. Examples
(`formula-compare.test.ts`, tier 5, 10 % Vulnerability, 30 % weakspot hits):

| Build | Normal hit | Crit + weakspot | Average hit | Keyword |
|---|---|---|---|---|
| AKM | 200 → 200 | 355 → 370 | 233.5 → 236.8 (+1.4 %) | — |
| SN700 - Finale (Shrapnel) | 1,170 → 1,170 | 1,968 → 2,048 | 1,346.0 → 1,363.5 (+1.3 %) | Shrapnel hit 807.6 → 818.1 (+1.3 %) |
| ACS12 - Pyroclasm Starter, Bastille set (Burn) | 309 → 309 | 427 → 439 | 328.0 → 329.9 (+0.6 %) | Burn tick 97.7 → 97.7 (±0) |
| ACS12, same build, no Vulnerability | 281 → 281 | 399 → 399 | 287.3 → 287.3 | 88.8 → 88.8 |

Confirmed by the graph: crit and weakspot DMG add up in one bucket; Weapon DMG and Status DMG
are the same attribute family (per attack type); Elemental DMG, keyword DMG and DMG vs enemy
type are separate factors; status damage has no weakspot and crits only with the keyword's
crit enable; Shrapnel and Bounce are remote damage (Weapon DMG). Since then in buckets:
final DMG (E98, `finalDmg`), DMG against a target with a status (`vs.<status>`, in the same
sum as DMG vs enemy class), crit against a species; the attribute limits. Not in buckets:
part DMG (E71–E73), DMG reduction penetration (G12), shield DMG (`*_field_dam_add_rate`,
E46–E53, E62–E66), tower gameplay DMG (E124), height crit DMG (`highland_` / `lowland_crit_dam_rate`),
position DMG, melee and special-bullet terms, `non_weak_convert_to_weak_rate` (D57).

### Assumptions and open points

- `get_expect_rate` (game_common/utility) is a pseudo-random correction with
  `crit_rate_dis_count` and `random_speed_factor_*`; its bytecode is not decoded. The
  calculator assumes that its average is the nominal rate.
- `get_final_is_crit`: assumed "fixed crit > 0: crit, < 0: no crit, else the roll".
- `unit_part_weak_dam_rate`: the `dam_rate` of body parts is in the hit box data, not in
  the tables; 1 assumed. The player table `combat_property_inner_player` has
  `weak_dam_rate` 0.5 in some rows (players as targets?); not used.
- Keyword hits: `keyword_type` = the keyword's status id (the game takes it from the buff
  tag of the source buff); Shrapnel uses the weapon element (physics for all weapons in
  the data) and the falloff of the weapon (as before; not checked).
- The game binds the attribute of the attack type; the calculator's buckets merge some of
  them (e.g. `attack_type_crit_rate_add_rate_remote` E146 is in `critRate` and so also
  counts for status damage that can crit).
- Not verified in the game.

## Target

Code: `app/src/lib/target.ts` (classes, species, statuses, presets, which bonus counts),
`app/src/lib/mods.ts` (`sumBuckets` with a target), `app/src/lib/damage.ts` (target values of
a hit, status shares), `app/src/components/calculator/target-panel.tsx` (UI), tests in
`app/tests/target.test.ts`.

An enemy of the game data can be the target: it sets the class, the species, the defense of its init
buffs, its body parts, its HP and its immunity phases (see "Enemies"). Without one the target is the
training dummy as below.

### Inputs (leaves of the formula)

| Input | Leaf | Note |
|---|---|---|
| enemy class | `BB.unit_prototype_dam_add_rate` (the bonus of the target's class) | normal, elite, leader, boss; "not set" |
| species | `BB.species_dam_add_rate`, `BB.species_type_crit_*` | 8 species; "none"; "not set" |
| status | `BB.debuff_type` (≠ 0: the target has a status), `BB.debuff_type_dam_add_rate`, `debuff_type_dam_add_rate_all` | Burn, Power Surge, Frost Vortex, The Bull's Eye, frozen, Tearer |
| DMG reduction | `BB.ignore_dam_rate` (G11) | in `(1 + Vulnerability − max(0, DR − penetration))` |
| resistance per element | `BB.element_type_ignore_dam_rate` (G41–G45) | physical (bullets, Shrapnel, Bounce), Blaze, Frost, Shock, Blast |
| weapon / status DMG reduction | `BB.attack_type_ignore_dam_rate` (G52 remote, G53 dot) | |
| crit / weakspot DMG reduction | `BB.ignore_crit_dam_rate` (E05), `BB.ignore_weak_dam_rate` (E06) | |
| body part | `unit_part_weak_dam_rate` | bullets, Shrapnel, Bounce; not status damage (assumption) |

Not offered: fields (shields), `BB.species_dam_ignore_rate` (DMG from the attacker's species:
players have none), `BB.part_dam_ignore_rate`, `BB.ignore_crit_rate`, `BB.non_weak_ignore_dam_rate`.

### Classes and species in the game data

| Value | Source |
|---|---|
| class of an enemy | `combat_prototype_data[unit].unit_prototype`: 1 normal (777 units), 2 elite (291), 3 boss (106), 5 leader (139); also 0, 4, 9 (player, destructible, logic objects) |
| class names | `dcs_extend/const/unit_const.pyc`: `MONSTER_S` 1, `MONSTER_M` 2, `MONSTER_BOSS` 3, `DESTRUCTIBLE` 4, `MONSTER_LEADER` 5; `UNIT_PROTOTYPE_INDEX_TYPE_NAME` = {1: creeps, 2: elite, 3: boss, 5: leader} (read from the constants and the bytecode of the module) |
| attribute per class | `unit_prototype_dam_add_rate_<creeps E101, elite E99, boss E100, leader E102>` |
| species of an enemy | `combat_prototype_data[unit].unit_species`, `UnitSpeciesType`: 0 default, 1 ascender (Metas), 2 alters (Deviants), 3 rosetta, 4 vulcher (Vultures), 5 creatures (Animals), 6 machina (Machines), 7 master (Great Ones), 8 deviation (Deviations) |
| attribute per species | `species_dam_add_rate_<suffix>` E54–E61, crit E80–E95 |
| statuses | `debuff_type_dam_add_rate_<scorch F71, vortex F72, mark F73, frozen F74, bleeding F75 (Tearer), surge F76>`, `_all` F11 |

The ambiguity "Boss" twice: the English game text names both E100 and E102 "DMG Bonus to
Boss Enemies" (German "SDN-Bonus an Bossgegnern"). The Chinese names differ: E100 对boss伤害加成
(boss), E102 对首领伤害加成 (leader, "chief"). Class 5 units are the enemies of
`combat_property_inner_chief_elite` (`combat_unit_type` 5: between elite and boss in HP), class 3
those of `combat_property_inner_boss` (`combat_unit_type` 3). The calculator calls them "Leader"
(German "Anführer") and "Boss". The mod sub-attribute "DMG against Enemies" (entry 7405, buff
589719000) raises all four classes; entry 4402 raises elite and leader together.

The training dummies of the game (`combat_prototype_data` 9000 木桩, 700009 测试假人) are class 1
(normal), species 0.

### Presets and their values

The enemy tables `combat_property_inner_boss`, `_chief_elite`, `_elite`, `_mob` have attack, HP,
shield, stun, `weak_dam_rate` 0.5 (of the enemy's own attacks), but no DMG reduction and no
resistance. Single enemies get them from their own buffs (`combat_prototype_data.init_buff_dict`,
e.g. 530032015 on 18 normal enemies changes `ignore_dam_rate`; 413002100 resistances of an ore
monster); there is no value per class. So the presets (training dummy, normal, elite, leader,
boss) set the class and reset reduction and resistances to 0; the user enters known values.

Training dummy (default, and the target of builds of older versions): class and species "not
set". Then the highest DMG bonus of all classes and species counts, the rule of the older
versions, so older builds give the same numbers. With a class set: only the bonus of that
class counts; with a species set: that species' DMG and crit bonuses; class and species add
up (one sum in the formula). With only one of them "not set", the highest bonus of that family
counts. Crit bonuses against a species only count with that species set. The manual input
"DMG vs this target" always counts (it is meant for the chosen target).

### Status of the target

The bonus `vs.<status>` counts only while the target has the status:

- statuses checked in the target section: always (a team mate keeps the target burning);
- the status of the weapon's keyword (Burn, Power Surge, Frost Vortex, The Bull's Eye):
  - simulation: while it lasts after a proc (Burn and Frost Vortex: the keyword duration; Power
    Surge: the life time of the keyword buff 110300000, 3 s; mark: 12 s); the result shows the
    share of the fight;
  - average model: its share of time `1 − e^(−triggers per second while firing × duration)`;
    the expected bonus is share × bonus (the damage is linear in the bonus); `vs.all` with the
    chance of at least one status (independent shares);
  - a tick of Burn / Frost Vortex always hits a target with that status.

Assumptions: with several statuses the game binds one `BB.debuff_type_dam_add_rate`; the
calculator adds the bonuses of all statuses the target has. Not verified in the game.

**Crit rate, crit DMG and weakspot DMG against a status** (`debuff_type_crit_rate_add_rate_<status>`,
`…_crit_dam_…`, `…_weak_dam_…`, F81–F106; `_all`: any status) have buckets of their own,
`vs.<status>.critRate|critDmg|weakspotDmg` (`StatusStatBucket`, `statusStatsOf`), gated like
`vs.<status>`: the simulation adds them to the hit while the target has the status (at each hit:
the main weapon's keyword, the secondary weapon's mark that stays on the target over the switch,
a keyword buff that a tree puts on the target, `rt.stacks("enemy", keyword buff)`), the average
model with the status's share; without a source of the status they never count, a status of the
target section always. Before they were plain crit and weakspot buckets with the condition "target
status": an assumption at 100 % (cradle Steady Hand and Marked Strike, food), or, in a tree that runs,
"simulated" without any status (Targeted Strike: the tree sets the attribute, the status decides in
the game). The condition now names the status (`{ id: "targetStatus", status }`) and is decided (no
uptime of its own, also in the optimizer without assumptions: the bucket gates it); the effect list
shows such an effect as simulated with the share of the fight with the status (0 % without a
source). The same for the DMG against a status (`vs.<status>`): it was gated already but counted
as an assumption (uptime × share; 0 in the optimizer without assumptions).

**Checks of a keyword's buff** (`buff_checker` or `buff_sub_tag_type_checker` on a buff of the
families 1101–1109: the keyword buffs and their states, e.g. 110600100 Fortress Warfare,
110900100 Fast Gunner; sub tag 101 = these states; the sub-buffs of an event buff are left out):
the keyword of the weapon in hand gives them (`traitBuffsOf` now also has the keyword buff,
`keywordFamily`, rule "keyword" in `scenarioRule`). Without it the check fails, decided ("off"): no
item of the build gives a keyword buff of another keyword (a limit: a calibration style or a mod
that casts one). With it, as before: simulated when the tree runs, else an assumption.

Effects of the items (each buff once): 7 crit / weakspot effects against a status (4 mod buffs of
Targeted Strike, cradle Steady Hand and Marked Strike, 1 food), 5 DMG effects against a status
(3 mod buffs, Earthly Boots, 1 food), 14 checks of a keyword's buff (11 mod buffs, Tactical Combat
Boots, cradle Steady Hand, 1 food). Assumptions of the items alone on KAM - Pioneer (as in
"Stamina", now with the 112 food items): 547 → 542 (cradle 30 → 28, food 9 → 6).

Numbers (T5 ★1, 30 % weakspot hits, 60 s; simulation, average model in brackets; test
`target-status.test.ts`):

| Build | before | after | why |
|---|---|---|---|
| KAM - Pioneer + Targeted Strike (mask 2400090) | 2,113 (2,044) | 1,995 (1,929) | no mark: crit +10 % / +25 % never; the rest are the sub-attributes |
| KAM - Pioneer + cradle Steady Hand (4016) | 1,913 (1,882) | 1,660 (1,633) | neither Fortress Warfare nor Fast Gunner, no mark |
| KAM - Pioneer + Earthly Boots | 1,660 | 1,660 | gated before too |
| DE.50 - Wildfire (The Bull's Eye) + Targeted Strike | 2,302 | 2,300 | the mark 99.5 % of the fight |
| DE.50 - Wildfire + Earthly Boots | 2,450 | 2,450 | |
| DE.50 - Wildfire + Steady Hand | 2,176 | 1,985 | its Weakspot DMG +40 % needs Fortress Warfare or Fast Gunner |
| KAM - Pioneer + Targeted Strike, AWS.338 - Bullseye as secondary weapon (one opening shot) | 2,141 | 2,050 | the mark of the secondary weapon (20 % of the fight, 12 s) counts for the main weapon; before the crit counted all the time |

Build optimizer (sustained, "Count assumptions" on, every slot free, best items): KAM - Pioneer took
Targeted Strike <Violent> in the mask before (54,883), now Shrapnel Carnage (47,364; the old number
counted the mark's crit); DE.50 - Wildfire takes Targeted Strike and Earthly Boots before and after
(34,761 → 35,740). Without the assumptions Earthly Boots counted 0 before; now with the mark.

## Damage formulas (community knowledge, historical)

> Historical: the model of the earlier app versions, from community tests. The calculator
> now uses the formula of the game data (section above); the only difference that
> changes numbers is the place of Vulnerability.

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
DMG vs enemy type (only against a fitting target, see "Target"; with the target's class not set
the highest bonus counts); `species_type_crit_*` (E80–E95) → crit rate / crit DMG against that
species; `debuff_type_dam_add_rate_*` (F71–F76, F11) → DMG against a target with a status
(`vs.<status>`); `final_dam_add_rate` (E98) → final DMG;
`debuff_type_{crit_rate,crit_dam,weak_dam}_add_rate_*` (against targets with Burn, The
Bull's Eye, ...) → crit rate / crit DMG / weakspot DMG with the condition "target status";
`attack_type_dam_add_rate_dot` (E43) → Status DMG; `element_type_dam_add_rate_{fire,ice,
lightning,explode}` → Blaze / Frost / Shock / Blast DMG; `weapon_rpm_add_rate` → fire rate;
`skill_power` → Psi Intensity; percent of the base value (affix type 2, `value_type` 2):
`attack` → Attack %, `weapon_magazine_size` → magazine %, `skill_power` → Psi Intensity %;
keyword attributes → keyword buckets `kw.<keyword>.<stat>` (see "Keywords and status
damage"). Everything else (DMG reduction, HP, movement, ...) is shown but not calculated.

Result (game version svn 2464723), counted at core effect level 5:

| | evaluated into the damage model | text only |
|---|---|---|
| core effects, armor | 41 of 66 (before the keyword buckets: 25) | 25 |
| core effects, weapon | 19 of 36 (before the keywords: 1, Shooting Blitz) | 17 (HP, ammo refill, spreading, area size, ...) |
| sub-attribute entries | 71 of 83 entries (highest level; before: 32 of 88, counted differently) | 12 (HP, DMG reduction, ...) |

**Courses and duplicates.** The walk keeps the time of each node after the start of the buff
(`NodeBuffDelayTask` `delay_time`, the first run of `NodeBuffLoopTask` after `loop_time`
unless `start_trigger`). Changes of the same attribute by the same buff with the same
conditions that come later and work against the start value are folded into one effect with a
course (`AttrEffect.course`: steps `{at, delta}`; `sources` lists every change node). Effects of
one buff with the same step times share a `group`: one row in the calculator. Found in the
game data (svn 2464723):

| Effect | Course | Shown as |
|---|---|---|
| Weapon Symphony (helmet core, buff 589119000 → 589119100) | after a weapon switch Fire Rate +10 %, Weapon DMG +25 %; a chain of 6 delays of 1 s adds −1 % / −2.5 % each; stays at +4 % / +10 % until the next switch | "Fire rate +10 %, Weapon DMG +25 % · after a weapon switch · −1 % / −2.5 % every 1 s, 6×, to +4 % / +10 %" |
| Healing Fortification / Ruthless Reaper ⟨Phantasmal⟩ and ⟨Phantasmal Deviant Energy⟩ sub-attributes (4 entries) | after a weapon switch +X %; a loop of 10 s adds −X % | "… · ends after 10 s" |

`buff_params.degrade_*` (`degrade_stack`, `degrade_time`, `degrade_stack_percent`) are the stack
decay of a buff, not a course: 1 is the default of `degrade_stack` (2,911 buffs). Effects with
stacks and a duration show it ("then −1 stack every 8 s"): Heavy Duty set 3 (−1 per 8 s),
Stormweaver set 3 (−1 per 10 s), Ghost Link set 3 (`degrade_stack` 2, `degrade_time` 1: after
5 s −2 stacks every second), Renegade set 3 (`degrade_stack_percent` 0.5: "switching the target
halves the stacks"; Protector set 3, 370103200: "reload removes half the stacks").

The same change node reached on several paths (Cryo Catalyst: after a keyword proc and while a
buff exists) is one effect (the path with the fewest conditions). Two nodes that add the same
value, one with an extra condition ("doubles while airborne": Starfall hides, Elemental Havoc,
Slow and Steady with an HP threshold), stay two effects: both count; the calculator marks the
second one "additional". States of `enter_state_checker` / `state_checker` keep their id
(`StateAction` of `dcs_extend/const/state_const`: 45 weapon switch, 2/29/40/83/95/110/111
airborne, 11 roll, 13 swim, 18 reload, 21 scope, 68 throw); "not in state X" is no condition.

Checked against the English texts (tests in `app/tests/buff-effects.test.ts`, more by
hand): Bullet Siphon, Precise Strike, First-Move Advantage, Fortune's Favor, Momentum Up,
Three Strikes, Deadshot, Distant Strike, Critical Surge, Covered Advance, Rush Hour,
Ferocious Charge, Secluded Strike, Slow and Steady, Against All Odds, Power of Striving,
Explosive Barrage, Targeted Strike, Retrusion Explosion, Quick Toss, Head-on Conflict,
the gloves (static) and the sub-attributes DMG Boost, DMG against Enemies, Lunar,
Crescent, Mirror, Rhythm, Aero.

### Mod collection and quick add

The game shows the mods of mod system v2 as a collection (backpack, page "Mods"): tabs per slot,
a group per core effect with its name on a big icon, and a grid of tiles, one per mod. The
inventory has the same view to enter the own mods quickly ("Quick add mods" in the inventory
dialog). Code: `app/src/lib/mod-collection.ts` (arrangement, the mods of the inventory),
`app/src/components/calculator/mod-quickadd-view.ts` (view model),
`mod-quickadd-dialog.tsx` (the view); tests in `app/tests/mod-collection.test.ts`, the step
"quickadd" of the browser check.

**What is what.** A group is a main entry (`main_entry_no`, the core effect: "Precise Strike"); a
tile is a mod of this core effect (the frame: General, Violent, Precision …; 5 to 16 tiles per
group). A shiny mod is not a tile of its own: the game replaces the code of a mod that the player
has as shiny (`convert_mod_v2_codes_to_shiny`), so shiny is a state of the tile.

| Part of the view | Source |
|---|---|
| tabs | `client_data/ui_template_panel_tab_data`: `equip_mod_v2_ui_tab_group` (7 tabs: the weapon, then the armor slots), `equip_mod_v2_ui_gear_all` (`tab_id_list` 4422021 … 4422027: tab id % 100 = the armor item type 21 helmet, 22 top, 23 bottoms, 24 shoes, 25 gloves, 27 mask), `equip_mod_v2_ui_weapon_genre` (4421301 … 4421312: tab id % 1000 = `genre_lib` 301 Burn … 307, 311 Bounce, 312 Shrapnel; the sub tabs of the weapon tab). `ModDataTools.get_mod_v2_tab_group_and_hierarchy_dict`, `strip_genre_no_from_tab_id` (% 10³), `stripped_apply_range_from_tab_id` (% 10²) |
| groups of a tab | `new_mod_sort_entries__armor_apply_range[item type].entry_no` and `new_mod_sort_entries__weapon_genre[genre].entry_no` (`ModDataHelper.get_armor_mod_v2_apply_range_hierarchy_data`, `get_weapon_mod_v2_entry_hierarchy_data`) |
| tiles of a group | `new_mod_sort__mod_codes_under_entry[entry].mod_codes` (normal and shiny codes; `get_mod_sort_entry_sub_mod_codes`) |
| group name and big icon | `mod_entry_data["(entry, 5)"]`: `name`, `icon_path` (`EquipModV2ListGenreEntryLine.update_info`, entry level 5; the levels of an entry have the same icon). 91 icon names for 102 core effects, e.g. `icon_mods_cbt2_jzdj_d.png`, in `all_icon_res/mods_icon_cbt2/mod_jingxiu/` (88) and `…/chaokong_linshi/` (3), 300x300 px |
| tile icon | `new_mod_property_data[code].icon_path` (the icon of the frame, 34 names, 300x300 px; `EquipModV2ListItem._update_visuals_by_mod_code`) |
| tile background by rarity | the prefab `node_mods_list_item_new` (script `ui_auto/ui_ui_3d_pc_equipment_pack_ui_equipment_mods_pack_node_mods_list_item_new`), states `rarity_1` … `rarity_7`: node `bg_armor_mod_icon` = `all_icon_res/mods_icon_cbt2/mod_rarity_bg/memo_cbt2_module_bg_{black,green,blue,purple,yellow,red}.png` and `module_img_bg_grade_twinkle.png` (7 = shiny; 180x180 px), nodes `img_grade_bg` / `rarity_bg` = `package_craft_ui_v2/package_grade_<colour>.png`, and colours (`Color32`, ARGB) of the frame (`b6b6b6`, `bbd8c2`, `c0c3e8`, `c7afd6`, `efeac2`, `e77e80`, `ffffff`) and the glow (`a1a1a1`, `88b692`, `8d91c2`, `ba8ed1`, `dcc48b`, `ff5e61`, `ffc2ef`). The rarity is the mod quality of the level (1–2 → 1 … 9–17 → 5), 7 for a shiny mod (`get_mod_v2_quality_by_code`). The rhombus frame is a fixed part of the prefab (not in the scripts) |

**The order.** The three sort tables are the mod list in another shape (game version 2464723,
checked by a test): the main entries of a slot or genre ascending, the codes of an entry
ascending. `buildModCollection` takes the order from the tables and derives the same
arrangement from `new_mod_property_data` (`main_entry_no`, `apply_range`, `genre_lib`) when a
table is missing; what a table does not name comes last. The tables are optional data (like the
keyword table of the replay): a snapshot made before the app read them, and own data read
incrementally from it, lacks them (`data-derived` of the view names the derived parts); the key
selection keeps them from the next `snapshot:update` on. No `SNAPSHOT_SCHEMA` change: the app does
not need them.

On top of the tables the game sorts by the player's state, which is no game data:

- the groups by an own order of the player (the "manage" panel `PanelModV2SortManage`, a UI
  setting of the client; default: the order of the table). The app shows the order of the table;
- the tiles by `(−quality, −level, code)` (`EquipModV2ListGenreEntryLine._hook_sort_mod_codes`; a
  shiny mod has the quality 7 and its shiny code; a mod the player does not have has the level 0):
  the player's mods first, the best first, the others in the order of the table. The app shows the
  order of the table, and "Sort as in the game" applies this rule to the inventory (`gameTileOrder`).
  The order then stays while levels are entered (it is made from the state at the click), so that a
  tile does not move away under the pointer; another click sorts again. With it the view equals
  the game's screen tile by tile (6 columns, as in the game).

**Icons.** The tile icons are the mod icons the app already has. The group icons and the tile
backgrounds are new wanted icons (`modEntryIconNames`, `MOD_RARITY_BACKGROUNDS` in `icons.ts`;
`ICON_TABLES` got `mod_entry_data`): 98 more names (91 + 7), all in sub folders of the mod icon
folder (found in the index collection; `collectIconNames` 1,519 instead of 1,421 names). The icon
pack `oh-icons-2464723.tar` (1,413 of 1,421) lacks them: they come with a new export (then 1,511 of
1,519)
([data snapshot](data-snapshot.md), section 10). Until then a group shows its name without the
picture. The tiles are drawn with CSS after the game's tile (`.mod-tile` in `global.css`: a striped
background that gets lighter to the bottom in the rarity colour, a line at the bottom, a dark
rhombus, the level in a small rhombus at the top left, a lock for a mod that is not in the
inventory), with the rarity tokens `quality-frame-N` and the new token `quality-shiny` (`ffc2ef`,
the glow of `rarity_7`). The background pictures are wanted so that one export brings them, but the
view does not use them yet: the resource archives were not at hand, so how the layers of the prefab
look together was not checked.

**The inventory.** In the game a mod exists once per player (a level and a shiny state per mod
code). The inventory (`oh-inventory-v1`, `ModItem`: code, level, shiny) can hold several entries
of a mod (its key has the level and the shine: the items of different builds). A tile stands for
the best entry (`ownedMods`: the highest level, shiny first at the same level; a mark "×2" shows
that there are more). An input on a tile sets this entry (it keeps its id and note) and removes
the other entries of the same mod (`setOwnedMod`), so that after an input the mod is there once,
as in the game; "not in my inventory" removes all of them. The data model did not change (no
migration). Input: a click on a tile opens the levels 1–17 (in the colour of their quality), the
shiny switch and the remove button; on the tile with the focus the digits set the level ("1", "3"
within 1.5 s is 13; `typedLevel`), S the shine, Del removes, the arrows move, Escape closes the
levels (not the dialog). Every input is stored at once.

### Assumptions and open points

- Damage formula: mod bonuses go into the same buckets as the manual bonuses (additive).
  Not verified in game.
- Calculator defaults: every effect is on with all stacks and 100 % uptime. Stacks and uptime
  are settings only for assumptions; simulated effects get their activity from the fight (see
  "Simulation", "Simulated effects and assumptions").
- Courses: Weapon Symphony and the Phantasmal sub-attributes are folded into one effect each
  (see "Courses and duplicates" below); other time patterns (a loop that adds and removes) are
  not folded.
- Text and data differ sometimes; the calculator uses the data: Deadshot levels 1–3
  (params 0.8/1.6/2.4 % per crit, text 4 %), Wild sub-attributes (level 5 data: +12 % at
  ≤ 5 m, −0.8 %/m to 15 m; text: +4 % … +8 %). Stack limits set at runtime (`NodeSetBuffMaxStack`,
  Resonance: the level on the mod buff's blackboard) are read from the tree (see "Reload state and
  elemental hits").
- Weapon mods: all fit every weapon (`apply_list` = all weapon types). `genre_lib` equals
  the trait's `keyword_status_id`; the picker does not filter by the weapon's keyword yet.
- Not in the model: effects on allies (Fortress Warfare area buffs). Final DMG and DMG
  against a target with a status have buckets now (see "Target").
- The calculator has one slot per equipment piece (weapon + 6 armor). A second weapon
  mod slot is not covered (the cradle and the combat deviation are: see "Cradle", "Combat
  deviations").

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

## Hides

Code: `app/src/lib/hides.ts` (data), `app/src/lib/armor.ts` (`armorBonuses`, `partStatsWithHide`),
`armor-view.ts` / `armor-panel.tsx` (the hide row of a part and its picker). A hide (fur,
skin, also a few fabrics and items) is the material the player puts into an armor part when
crafting it. The part gets one effect; the effect depends on the slot.

### Table chain

| Value | Source |
|---|---|
| choice group of a recipe | `forge_data[recipe].cost_item_list`: a number 8000–8999 is a choice group ("identity"), not an item; the crafted item is `item_no` |
| slot of a group | the crafted items of the group: `equip_data[item_no].equip_type` (only normal blueprints, `blueprint_template_no` 10). Groups 80XY: X = 1 helmet, 2 top, 3 bottoms, 4 shoes, 5 gloves, 6 mask; Y = tier (0–5). Every normal armor part uses the 80X group; the 81XY groups (no effects) belong to the template 30 variants |
| hides of a group | `forge_choice_material_data` rows with this `identity`: `item_id`, `item_num` (pieces), `effect_type_list` (4016 = buff, 4002 = durability), `effect_params_list` ([[buff id]]), `effect_desc` (title), `describe` (text with the real numbers), `text_label` ("DMG ↑") |
| name, quality, kind | `item_data[item_id]`: `name`, `quality` (1–4), `sub_type` (31 hide/fur, 36 fabric, 42 item), `icon` |
| effect | the buff with `BuffEvaluator` (as mods and armor); random trees (`NodeBuffRandomSelectTask`, `NodeBuffRandomTask`) count with the share of each branch (expected value) |

The effect of a hide does not depend on the tier (checked: the same buff in all tier groups
for the 325 hide/slot pairs of 8010–8066). Only the mask group has damage effects ("DMG ↑"); helmet: damage
reduction, top and bottoms: temperature, shoes: movement, gloves: yield.

Result (svn 2464723): 71 materials with an effect, 51 of them hides and furs (`sub_type` 31;
quality 1: 8, 2: 5, 3: 11, 4: 27); 366 hide/slot effects, 41 evaluated into the damage model
(mask 40 of 60, top 1), the rest text only (damage reduction, resistances, movement, yield).
Checked against the English texts (`tests/hides.test.ts`): Mountain Cowhide (mask: Weapon DMG
+8 % at Stamina ≥ 120; helmet: Crit DMG Reduction +10 %, text only), Golden Wool (Weapon and
Status DMG +12 % "in total, changing every second": 7 branches, 6 % + 6 % on average), Polar
Fox Skin (Crit Rate +5 % out of combat).

### HP and Psi Intensity of the part

The item texts say that a hide raises the HP and the Psi Intensity of the crafted part by its
quality ("Basic … fundamental boost", "Lore-quality … Epic-level HP"). The numbers are not in a
bindict table (searched: `forge_choice_material_data`, `forge_data`, `equip_data`,
`equip_origin_data`, `equip_blueprint_attr_data`, `affix_rand_*`, `armor_star_param`,
`equip_global_params_data`), but in the global parameters `game_common/data/global_params_data.pyc`:
a plain Python module up to game version 2464723 (read by `pymodule.ts`, see `data-format.md`,
"Python modules"; cache key `module/global_params_data`), a bindict table from 2491297 (cache key
`data/global_params_data`; `lib/global-params.ts` reads both; the values did not change). The game reads them in
`ui/data_model/UIEquipCraftPCDataModel._craft_make_get_equip_affix_val_by_quality` (also
`UICarryWithProduceDataModel`; caller `EquipMakeRightPartPC.refresh_base_info`, affixes A02 and
D41), per `item_data.quality` of the hide:

| Parameter (`data[<name>]["value"]`) | Quality 1 | 2 | 3 | 4 |
|---|---|---|---|---|
| `craft_make_basic_attribute_hp_bonus_<q>` (HP, A0200) | 0.16 | 0.25 | 0.33 | 0.40 |
| `craft_make_basic_attribute_chaogan_bonus_<q>` (Psi Intensity, D4100) | 0.16 | 0.25 | 0.33 | 0.40 |

```
part HP  = HP(tier, star)  × (1 + b)      part Psi = Psi(tier, star) × (1 + b)
b = the parameter of the hide's quality, only hides and furs (sub_type 31)
```

(The values that players reported, +15 / +30 / +40 % for Basic / Epic / Legendary, were close
but not exact; the Rare value was a guess.) HP and Psi Intensity have separate parameters;
the app uses one factor for both because the values are equal (`tests/hides.test.ts` checks it;
`hideBonusFromParams` lists a quality where they differ in `split`). The Psi Intensity goes into
the sum of the parts (the base of status damage) like the Psi Intensity of the parts; the HP is
shown at the part and in the sum (for HP conditions later).

Without the module in the cache (data read by an older version, or the module cannot be read)
`HIDE_QUALITY_BONUS_FALLBACK` ({1: 0.15, 2: 0.20, 3: 0.30, 4: 0.40}) is used, and the panel marks
the values as an assumption (`HideData.bonusAssumed`); reading the game data again fixes it.

### Hide set bonuses

Hides of one family give a set bonus, like armor sets. Code: `hideSetRules`, `HideSet`,
`HideData.sets` in `hides.ts`; `armorBonuses` (source `hideSet`, key `hideset:<tag>:<need>:<i>`);
`HideSetView` in `armor-view.ts`; the section "Hide set bonuses" in `armor-panel.tsx`; the
simulation takes the bonus as a root like a hide effect (`sim-calc.ts`).

| Value | Source |
|---|---|
| family of a hide effect | `buff_data[effect buff].buff_params.buff_sub_tags`: 201 deer, 202 wolf, 203 rabbit, 204 sheep, 205 bear, 206 crocodile, 207 fox, 208 cow (`buff_sub_tag_data[tag].tag_name`, e.g. "Rabbit Selectable Material"). The tag belongs to the effect buff, i.e. to the hide **and the slot** (Starfall Cowhide: 208 in five slots, 207 in the gloves). 125 of the 366 hide/slot effects have no tag (Sealskin, Reindeer Hide, …): no set |
| rule | logic tree `buff_414000000_1` (master buff 414000000, flag 2048). One checker per family: `buff_sub_tag_type_checker` (`check_buff_tag` = tag, `check_total_stack`, `check_num` 4, `op` 0 = at least) casts the set buff with `NodeCastBuffToTarget`; `op` 3 (fewer) dispels it. There is one tier only: 4 hides |
| count | the stacks of the sub tag over all worn effect buffs: one per part with a hide of the family, over all 6 slots, hides of the family can differ (Rabbit Fur + Lunar Rabbit Fur + …); other families do not add up |
| bonus | the set buff 4140X0100 (level 1), evaluated with `BuffEvaluator`; name and text from `buff_level_data` (`buff_name`, `buff_desc`) |

The eight set buffs (svn 2464723): Stag (deer) Crit DMG +15 % for 5 s after Impact DMG; Wolf
Pack Weakspot DMG +6 % in a team; Soaring Leap (rabbit) Weakspot DMG +20 % while airborne (states
2, 29, 83, 90); Herd Effect (sheep) Status DMG +2 % per ally; Power of Bears Frost and Shock DMG
+6 % below 10 °C; Driftwood in the Water (crocodile) Weakspot DMG +12 % while invisible; Fox
Shadow (fox) Physical DMG +8 % out of combat. Seven are read by the calculator; Impacter (cow,
"Impact attacks consume all Stamina, DMG +1 % per Stamina point") is text only (own bonus
possible). Condition effects have the uptime slider like other effects.

Example: 4 Rabbit Fur in 4 parts (any slots): Soaring Leap, Weakspot DMG +20 % while airborne
(the English game text says +20 %, not +40 %); with 3 hides the bonus is listed but not active.
`tests/hide-sets.test.ts`. The effect `effect_type_list` 4015 with `["30310000", n]` in
`forge_choice_material_data` is not this rule (n = 2–4 differs per item; the meaning is not
clear, not used).

### Assumptions and open points

- The HP / Psi Intensity bonus (above) comes from the game data; not compared with the in-game
  craft screen. Fabrics (Velvet, Starfall Down) and items (Blanket, Machine Core …) get no bonus
  (assumed from the item texts: only `sub_type` 31 gets it).
- A hide belongs to the part: the build keeps it per armor slot (`hide`), the inventory per armor
  item. A hide without an effect for the slot does not count.
- Same as for armor: all effects on by default (also "in the Dream Zone" and "HP below 30 %"
  doublings: switch them off for other situations).
- Icons: the hide icons are in `all_icon_res/item_icon_new/` (56), `item_icon_rubbish_new/` (5),
  `item_icon_sea/` (1), `item_icon/` (1) and `armor_icon/male/` (1), checked with
  `oh-npk-indexes.tar.gz`; real images were not tested. An icon cache from before has no hide
  icons until the game data is read again.

## Cradle

Code: `app/src/lib/cradle.ts` (data, lists, `cradleBonuses`),
`components/calculator/cradle-view.ts` (view, lists, result), `cradle-panel.tsx` (section 3b),
state `build.cradle` in `lib/builds.ts`.
The cradle has 8 override slots (1 at the start, 7 unlocked by bosses or levels); each
override is a buff.

### Table chain

| Value | Source |
|---|---|
| offered overrides | `cradle_override_config_new_data[cfg]`: `season_no` (the override key of the scenarios), `override_unlock_lst` (5 unlock stages, each with the override numbers in the order of the game), `override_unlock_text` (heading of each stage), `unlock_params` (character level of each stage: 0, 15, 25, 35, 35) and `season_unlock_params` (scenario phase: 101..104), `init_unlock_slot_num` 1 + 7 `slot_unlock_conditions` = 8 slots, `pre_unlock_text` (how the cradle is unlocked). Key `extra_info.group_dict` maps the override keys to configs |
| scenario of a config | `client/season_template_data[template].override_key` = `season_no` of the config (0 = no cradle: Isles of Abyss); `season_script_data[template].script_name` = name of the scenario |
| override | `cradle_override_entry_data[no]`: `name`, `buff_id`, `style_no`, `key_word_no`, `icon_path` (+ `_sel`, `_dis`, `equip_`) |
| text | `desc` with `desc_replace` (older entries: the real numbers), else `buff_level_data[(buff, 1)]`: `buff_desc` + `desc_value` |
| style | `client/cradle_override_style_data[style_no]`: `override_type` (ordinary, season, core), `label` ("Season Tags", "Rosetta Faction") |
| effect | the buff with `BuffEvaluator`, level 1 |

The older tables `cradle_attr_data`, `cradle_skill_*`, `cradle_train_*`, `cradle_prototype_data`
belong to the former cradle (skills, training) and are not read.

`hold_item_check` (the held weapon) becomes the condition `weaponType` with the weapon type
(`hold_sub_type` = `weapon_prototype_data.weapon_type`: 1 pistol, 2 shotgun, 3 SMG, 4 rifle,
5 sniper, 6 LMG, 7 crossbow, 8 heavy; `hold_type` 2 = melee). Effects for another weapon type
than the build's weapon count 0 (`weaponTypeOk`); several weapon checks of one checker are
alternatives (Light Weapon Mastery: pistol or LMG).

Result (svn 2464723): 87 of 170 entries are offered by a config (78 different buffs; no buff
twice in a list); 41 (47 %)
are evaluated into the damage model, 8 of them for certain weapon types; 46 are text only
(healing, shields, DMG reduction, movement, Deviant Power, effects on enemies). Checked
(`tests/cradle.test.ts`): Steady Hand (5014: Weapon DMG +10 %, Weakspot DMG +25 % with a buff),
Status Enhancement (5018: Status DMG +15 % for 3 s), Light Weapon Mastery (5008: +15 % for
pistols and LMGs), Ammo Cascade (3008, text from `desc_replace`).

In the calculator the cradle bonuses go with the mod bonuses into `computeBuild` (one
`sumBuckets` call); the simulation runs an override's tree like an armor buff when it is fully
supported (`hold_item_check` is not: weapon-type overrides stay averages). The same override or
buff in two slots counts once.

### Lists of the scenarios

The game's override page shows the overrides of the scenario: one row per unlock stage (the
first without a heading, then "Unlock when your character reaches Lv. 15 or when it is scenario
phase 2." and so on), the overrides of a stage from left to right. Order, rows and headings are
the config: `override_unlock_lst[stage]` and `override_unlock_text[stage]`. Checked against a
screenshot of the game (Manibus): 5 rows of 5, headings Lv. 15 / phase 2, Lv. 25 / phase 3 and
twice phase 4, Bounty Hunter (5118) third in the last row, as config 14 says.

The other cradle tables have no order or group of the overrides: `cradle_skill_config_data`
(`sort_seq` of the 8 skills 10xx of the former cradle), `cradle_skill_point_data`,
`cradle_train_skill_data` and `cradle_params_data` (ranks, levels, transmitter slots) do not name
an override; the module `global_params_data` has no cradle value.

Configs with the same stages are one list (`cradleLists`): 14 configs give 7 lists in
svn 2464723. A scenario offers 25 overrides (the first lists: 20), not all 87.

| List (configs) | Override keys | Scenarios (season templates) | Note |
|---|---|---|---|
| 13, 14 | 6001, 6002 | The Way of Winter, Manibus, Endless Dream, Evolution's Call, Prismverse's Clash (178) | default |
| 8, 9, 10 | 4001–4003 | only 4003 is used: Deviation: Survive, Capture, Preserve; RaidZone; Casual … (78) | `pre_unlock_text`: "Cradle Override not available in this scenario." |
| 1, 4 | 1001, 2001 | the novice scenarios, an early Prismverse's Clash (23) | 4 overrides per stage |
| 5, 6, 7 | 3011–3013 | earlier templates of Manibus, The Way of Winter, Evolution's Call (18) | |
| 3 | 1012 | earlier templates of Manibus, Evolution's Call (8) | season overrides 9xxx |
| 2 | 1011 | earlier templates of Manibus, Evolution's Call (8) | season overrides 9xxx |
| 11, 12 | 5001, 5002 | no season template | |

The default is the list that the most season templates use; the other lists lack 2 to 24 of
its 25 overrides. The panel shows the list that has the most of the build's overrides, or the one the
user chooses (not stored in the build). Variants of a scenario ("Manibus (Gravity Abyss)")
count for the scenario; a list whose scenarios are all in a list with more templates is marked
"earlier version".

### Panel

Left: the list of the scenario as in the game (stages with headings on a line, rows of round
icons). A click equips an override in the first free slot or takes it off; equipped ones have
the mark "E" and a border in the accent color, overrides for another weapon type than the
build's weapon are dimmed. The tooltip has the name, the text and the mark "Calculated / Text
only". Right: a card per equipped override with the effect controls and the own bonuses.
Without the icons from the resource archives, the round boxes show two letters of the name
(`uniqueInitials`). The game's ring of the 8 slots is not shown: the order of the slots has no
effect (`build.cradle.slots` keeps it).

The switch "Use cradle" (`build.cradle.on`, missing in older builds = on) is for scenarios
without the cradle: off keeps the overrides, but `computeCradle` and `cradleResult` give no
bonus, so the result, the simulation and the comparison count none (the comparison marks the
build "off").

### Assumptions and open points

- Which scenario a build is for is not stored: the list is chosen in the panel.
- The mapping of the 8 slots to the places of the game's ring is not in the tables that were
  read (the panel has no ring).
- Whether a season template is still in use (current or earlier version of a scenario) is not
  read: the number of templates decides the default list.
- Default: on with all stacks and 100 % uptime, as mods and armor.
- `gun_type_dam_add_rate_*` (Rifle Amplify, Precise Shot) has no row in `char_property_data`:
  text only.
- Icons: `all_icon_res/cradle_override/80/` has all 170 `icon_path` icons (128/ only some
  selected/equipped variants); real images were not tested (the panel was checked with the
  letter placeholders).

## Combat deviations

Code: `app/src/lib/deviations.ts` (data, evaluation, `deviationBonuses`),
`components/calculator/deviation-view.ts` (view, result), `deviation-panel.tsx` (section 3c),
`deviation-picker.tsx` (the dialogs), state `build.deviation` in `lib/builds.ts`, tests in
`app/tests/deviations.test.ts`. A combat deviation fights at the player's side; the game allows
one at a time, so a build has one slot (with a switch "Use deviation").

### Which deviations fight

`deviation_combat_config_data` has 56 rows; `deviation_base_data.deviation_type` 3 ("Combat",
`deviation_type_data`) marks all of them. The calculator keeps one deviation per name (the 990xxxxx
id first): **35 combat deviations** in svn 2464723 (Shadow Hound is not one of them: the wolf of the
game is Lonewolf's Whisper). The other ids are variants (`CombatDeviation.variants`):

| Ids | What they are (svn 2464723) |
|---|---|
| 990xxxxx (and 920…, 930…, 992…) | the deviations of the calculator. Butterfly's Emissary 99000001 is a bound item (`item_data.is_bind` 1, `can_drop` 0) |
| 99900001 | Butterfly's Emissary as found in the world: the first entry of every scenario's `season_script_data.containment_lst`, tradeable; the same battle skill and ultimate (`deviation_combat_skill_data`, `combat_skill_id` 99000001), older texts of the automatic attack ("15 + 5 × rating", `per_cost` 1) |
| 991xxxxx (19 rows) | copies without a row in `deviation_combat_skill_data` (no battle skill and ultimate), mostly `power` 0; only Polar Jelly 99100003 and Festering Gel 99100008 are items, no scenario's `containment_lst` names any of them: leftovers of the system before December 2025 (in a scenario with skills they would still fight on their own: `is_deviation_combat_2_0` needs the skill row) |
| 99910001 | Butterfly's Emissary of the wild deviations of "Deviation: Survive, Capture, Preserve" (`pal_server_data` drop) |

All Butterfly variants use the same companion unit `base|6000000001` (`base_npc_data`: AI
`bt_sco_butterfly`, combat unit 92000600501 "远归之蝶·单人", "Butterfly's Emissary · solo").

### Game scenarios: two ways to fight

The game has two combat systems for a combat deviation; the scenario decides which one holds.

| | "skills" (since the update of 23 December 2025) | "summon" (the older system) |
|---|---|---|
| where | every scenario except "Deviation: Survive, Capture, Preserve" (Manibus, The Way of Winter, Endless Dream, Evolution's Call, Prismverse's Clash, RaidZone and its modes, Isles of Abyss, Manibus Complete Edition) | "Deviation: Survive, Capture, Preserve" (and every scenario before December 2025) |
| the player | casts the battle skill (`a_skill_behavior_name`) and the ultimate (`b_skill_behavior_name`) | summons the deviation, picks a target with the command skill (`control_skill_*`, "Designated Target") |
| the deviation | does not follow; an ultimate of some deviations summons it for its duration (Pyro Dino, Lonewolf's Whisper, Soul Summoner …: `b_replace_skill_type`, "Summon an autonomous …") | follows and attacks on its own (`normal_skill_*`, "Autonomous Attack"): its debuff on the target and its own hits |
| UI of the game | `DeviationDataModel.get_fight_deviation_ability_list`: the a/b skills | the same function: `control_skill_*` and `normal_skill_*` |

How the game decides (bytecode, svn 2464723):

- `ui/uihelper/DeviationUIHelper.is_battle_2_version` (the UI): the code switch
  `CodeSwitchMgr.enable_new_deviation_tips`, a RaidZone server (`script_mark` RUST), or
  `DeviationHelper.is_deviation_cradle_2_0_open`: `client/season_template_data[template].deviation_cradle_key == 1`.
- `dcs_extend/common/deviation_utility.is_deviation_combat_2_0` (the server): the server switch
  `ENABLE_DEVIATION_COMBAT_SKILL_2_0`, the play module `combat_2_0` of the scenario
  (`season_script_data.play_module_switch_no` → `player_module_script_switch_data`: true for every
  switch but 8, the one of "Deviation: Survive, Capture, Preserve") and a row of
  `deviation_combat_skill_data` for the item (so the 991xxxxx copies never have skills).
- In the new system the wheel's "summon" is the ultimate (`get_deviation_2_0_op_skill_name`:
  `DeviationActiveState2_0.SUMMON` → `b_skill_behavior_name`); RaidZone servers read the `*_pvp`
  columns: 14 deviations have other skills there (Pyro Dino `me30_skill01` instead of
  `me30_skill01_pve`, Polar Jelly, ZapCam, Mini Wonder …; Butterfly's Emissary the same).
- The developers' blog of 19 December 2025: "These changes will apply to all scenarios except
  'Deviation: Survive, Capture, Preserve' (note: some Deviation skills may differ in RaidZone mode)".

Scenarios in the data: `season_script_data[template].script_mark` (`SeasonScriptMarkType` of
`game_common/const`): 1000 MANIBUS, 1001 EVOLUTIONS_CALL, 1002 BLACK_PLAIN (Prismverse's Clash),
1003 and 1006 SNOW_LIFE (The Way of Winter), 1004 RUST (RaidZone, Casual, Standard, Hardcore, Hyper
Brawl, Crimson Revelry), 1005 ENDLESS_DREAM, 1007 DEVIATION, 1008 SEA_ISLAND (Isles of Abyss), 1009
MANIBUS_COMPLETE; scenario variants ("Manibus (Gravity Abyss)") and novice servers have the mark of
their scenario. `deviation_cradle_key` is 1 for every template but those of mark 1007 and "Rebecca
(Novice)" (mark 0). Other columns: `deviation_lib` (1 novice, 2 most, 3 Prismverse's Clash) filters
the trait pools by `deviation_quality_data.deviation_lib`, but every combat and skill trait has lib 0
(common): no trait depends on the scenario; `deviation_combat_lib` (1 only Isles of Abyss) picks rows
of `deviation_entity_combat_data` (the deviation battles below), not the player's fight.

**The calculator** (`gameScenarios`, `deviationModeOf` in `lib/deviations.ts`): the combat scenario
has a value "Game scenario" (`ScenarioState.game` = script mark, empty = 1000 Manibus; the select
lists the scenarios of the data, one per mark, marks of the same name are one: The Way of Winter).
"skills": the battle skill and the ultimate count, the automatic attack's debuff, the own hits and
the command skill are hidden and do not count. "summon": the reverse (no skills, no Activity
Rating). Traits count in both. A deviation without a skill row is always "summon". RaidZone: the
panel notes that 14 deviations have other skills there; the calculator keeps the PvE skills (the
`*_pvp` behaviour trees are not in the snapshot).

**Older builds** have no game scenario: Manibus. Their automatic attack and own hits no longer
count (the old model was wrong for every scenario but the Deviation one). Example (SN700 - Finale
T5 ★1, 30 % weakspot hits, Psi Intensity 500, 60 s, simulation): without deviation 1,470 DPS;
Butterfly's Emissary rating 5, skills off (an older build): 4,217 → 1,470 DPS; with both skills and
everything on: 11,163 → 6,375 DPS (the battle skill and the ultimate only). With the game scenario
"Deviation: Survive, Capture, Preserve" the numbers of before come back without the skills
(4,217 DPS).

### Deviation battles (creature-collection mode, not in the calculator)

"Deviation: Survive, Capture, Preserve" also has battles of deviation teams against each other
(arenas, Peak Duel). They use their own units and tables, none of which the calculator reads:

- `deviation_entity_combat_data[(deviation_combat_lib, entity_combat_skill_id)]`: the battle unit
  (Butterfly's Emissary `base|6000900001`, "异常物—远归之蝶-pvp", combat unit 93000000501), AI files
  `bt_sco_01_pvp_follow` / `_pvp_battle` / `_wild` (`ai_behavior_map`: `bt_palu_*`), passive skill
  ("Dodge Stance") and super skill ("Butterfly Storm": "6 butterflies, 248.9 % P.ATK"),
  `property_rules` by level.
- `deviation_skills_data` (264 skills, `behavior_name` `sco_meNN_devskill_*`, texts with P.ATK /
  SP.ATK), `deviation_lineup_data`, `lineup_deviation_data`, `deviation_arena_dun_parameter_data`,
  `deviation_level_*` (levels 1–50, `att_p`, `hp_p`), the trees `sco_cs_*`, `*_devskill*`,
  `*_devbigskill*`, `*pvp*`, `*wild*` (left out by `NOT_AUTO_ATTACK`).

The automatic attack and the own hits of the calculator are **not** from this mode: they are the
companion unit `base|6000000001` (AI `bt_sco_butterfly`: `teleport`, `born`, `attack` →
`behavior_sco_me01_attack_attack`) and its attack table 920006 of `combat_inherit_property_data`
("k × skill_power", the player's Psi Intensity, by the player's level 1–60). The battle units have
other tables (930…, no "skill_power" row for 93000000501).

| Role (from the data) | Deviations |
|---|---|
| debuff on the target **and** own hits (11) | Butterfly's Emissary, Polar Jelly, Invincible Sun, Pyro Dino, Shattered Maiden, Snowsprite, Zapamander, Chaosaurus, Chaos Snowsprite, ZapCam, Crimson Insight: ZapCam (the ZapCams without a readable attack table) |
| debuff on the target, own hits not readable (3) | Lonewolf's Whisper, Whalepup, Soul Summoner |
| own hits only (8) | Zeno-Purifier, Chaos Zeno-Purifier, Mini Feaster, Mr. Wish, Chaos Mr. Wish, Strange Goose: Mr. Wish, Grumpy Bulb, Behemoth |
| control / support (13) | Festering Gel (shelter, healing), Dr. Teddy (healing), By-the-Wind, Radiant One, Brave George, Chuckles, Watcher (floating area), Enchanting Void, Voodoo Doll, Mini Wonder, Chaos - Mini Wonder, Blackblade, Silent Statue |

"Damage" = a behaviour tree of its automatic attack has a `NodeAttack`; "buff" = the attack puts a
rated change on the target or the player (below); "control / support" = neither.

### Table chain

| Value | Source |
|---|---|
| name, icon, unit | `deviation_base_data[id]`: `name`, `pal_icon` (folder `ui/dynamic_texpack/contain_system_ui/containment_icon/`, all 56 found in the index collection), `unit_id` |
| automatic attack | `deviation_combat_config_data[id]`: `normal_skill_name`, `normal_skill_desc` with `{0}`, `{1}` … and `normal_skill_val_desc` (formulas, e.g. `"18.9+deviation_degree*6.3"`, `"5"`) |
| command skill | `control_skill_name`, `control_skill_desc` (text only) |
| battle skill and ultimate of the player | `deviation_combat_skill_data[id].a_skill_behavior_name` / `b_skill_behavior_name` → `character_active_skill_data` (`skill_name`, `skill_desc`, `skill_value_desc`): the skills that the player casts with the deviation since the combat update of December 2025 (text only) |
| model number | `a_skill_behavior_name` "me30_skill01_pve" → "30" (else `pal_icon` "…sco_me30…") |
| behaviour trees | `game_common/data/logic_tree/behavior_sco_me<NN>_*.pyc` (1,452 trees; extracted as `tree/behavior_sco_me…`, about 8 MB): the trees of the automatic attack are those without `sco_cs`, `pvp`, `devskill`, `bigskill`, `anniv`, `guide`, `wild`, `kol_`, `dead`, `born`, `teleport` … in the name (the deviation battles, skins, events, skills) |
| combat unit | `game_common/data/unit_data/base_npc_data.pyc` (`data/unit_data/base_npc_data`, 1 MB) `[unit_id].combat_unit_no`, e.g. 92000600501 |
| attack of the deviation | `combat_inherit_property_data[<first 6 digits><level 3 digits>01].attack` = `"k*skill_power"`: levels 1, 5, 10 … 60 give k = 2.5, 2.5, 3.125, 3.125, 3.75, 3.75, 4.375, 4.375, 5, 5.625, 6.25 (the same for all deviations) |
| traits | `deviation_quality_data` rows of `type` 3 ("Combat", 42) and 7 ("Skill", 60) with a `buff_id` → `BuffEvaluator`; `group` = mutex group (`extra_info.mutex_groups`); `quality_name`, `effect_str_format` (text with the real numbers) |

**Skill Rating.** `deviation_degree` (异能评级, English "Skill Rating", German "Fertigkeitswertung")
is 1–5; the formulas of the texts and the trees use it. `NodeGetDeviationDegree` (or
`NodeGetDeviationAttr` with `attr_type` 1 = `DeviationAttrType.deviation_degree`) is the level of a
change. The deviation's own level 1–50 (`deviation_level_data`, `deviation_level_race_data`,
`deviation_level_attr_coe_data`) and the traits of type 13 ("When this Deviation is summoned in
Deviation: Survive, Capture, Preserve …") belong to the deviation battles and are not read.

### The debuff of the automatic attack

Only where the deviation fights on its own ("summon", the game scenario "Deviation: Survive,
Capture, Preserve"; see "Game scenarios").

The trees cast buffs on the hit target (`NodeBreakHitInfo` → `target_uid`) or on the summon's
owner (`NodeGetSummonOwnerID`); buffs that the deviation casts on itself are followed (some cast
the debuff, some attack). A change counts if its level is the rating: `NodeChangeAttr` with
`extra_level` ← `NodeGetDeviationDegree` (value + extra × rating), or `NodeChangeAttrInputValue`
whose value is linear in the rating. Then it is checked against the formulas of the text:

| Deviation | Tree | Text | Calculator |
|---|---|---|---|
| Butterfly's Emissary | buff 550000001 (5 s): `ignore_weak_dam_rate` −0.189 − 0.063 × rating | +18.9 % + 6.3 % × rating Weakspot DMG | weakspot DMG reduction of the target −25.2 % … −50.4 % |
| Polar Jelly | 550000301: `element_type_ignore_dam_rate_ice` −0.147 − 0.049 × r | 14.7 + 4.9 × r Frost DMG | frost resistance |
| Pyro Dino, Chaosaurus | 550000026: `_fire` −0.147 − 0.049 × r (the `_pve` trees: 5500105802 `attack_type_ignore_dam_rate_dot` −0.18 − 0.06 × r, 10 s: not the text, left out) | 14.7 + 4.9 × r Blaze DMG | blaze resistance |
| Invincible Sun | 550002604 (3 s): `_fire` −0.15 − 0.05 × r | 15 + 5 × r | blaze resistance |
| Shattered Maiden | 550000033: `_explode` −0.3 − 0.1 × r | 30 + 10 × r Explosion DMG | blast resistance |
| Snowsprite, Chaos Snowsprite | 550005807 (4 s): `_ice` −0.18 − 0.06 × r | 18 + 6 × r | frost resistance |
| ZapCam, Crimson Insight: ZapCam | 550004020 (3 s): `attack_type_ignore_dam_rate_remote` −0.162 − 0.054 × r | 16.2 + 5.4 × r Weapon DMG | weapon DMG reduction |
| Lonewolf's Whisper, Soul Summoner | 550001103 / 550006651: `attack_type_ignore_dam_rate_remote` (and `_melee`) = `NodeCustomCalculate` "pve_rate·(deviation_degree + 5)/10·hurt_deepen_rate" | 18.75 + 6.25 × r Weapon DMG | the text's numbers (from "text") |
| Zapamander, Whalepup | `attack_type_ignore_dam_rate_dot` by a battle formula (Zapamander's other tree: `_lightning` −0.18 − 0.05 × r, not the text) | 16.2 + 5.4 × r / 16.875 + 5.625 × r | status DMG reduction, the text's numbers |

Rules: a change of the trees with the numbers of the text wins (the others belong to other modes
and are left out); without one, a battle formula (`pve_rate` comes from
`NodeGetCombat20FloatData`, not in the tables) takes the numbers of the only rated formula of the
text; a reduction cast on the summon's owner (Snowsprite's ice summons, ZapCam's attachment) does
not count for the player. 14 of 35 deviations have such an effect in the model.

The debuffs lower the numbers of the target (section "Target"): `ignore_weak_dam_rate` (E06),
`element_type_ignore_dam_rate_<element>` (G41–G45), `attack_type_ignore_dam_rate_remote` / `_dot`
(G52 / G53), `ignore_dam_rate` (G11), `ignore_crit_dam_rate` (E05) (`targetWith`, values below 0 =
more damage; the formula clamps at −100 %). `hurt_deepen_rate` goes to Vulnerability. Melee DMG
taken is not in the model. The value is an expected value: debuff × uptime (the damage is linear
in it). Example (SN700 - Finale, T5 ★1, 30 % weakspot hits, Psi Intensity 500, 60 s, expected
values): 1,197 DPS without a deviation; Butterfly's Emissary at rating 5 without its own hits
1,427 DPS (+19 %; weakspot hit 1,543 → 2,320); Lonewolf's Whisper at rating 5 (Weapon DMG
taken +50 %) 1,796 DPS (+50 %).

### Own hits

`NodeAttack` of the attack trees (and of the buffs the deviation holds): attack value = the
deviation's `attack` (`NodeGetTargetFloatAttr` / `NodeGetSnapshotProperty` of the holder) × a
constant; the attacker snapshot is the summon's owner: the hit has the player's bonuses.
`attack` = k(level) × `skill_power` of the owner (`combat_inherit_property_data`), so

```
hit = formula(attack value = Psi Intensity × k(level) × constant, formula_attack_type, element_type)
      with the player's buckets: dot (4) → Status DMG, remote (2) → Weapon DMG and crits,
      skill (5) → no attack-type bonus and no attack-type resistance; the element's DMG; no weakspot
```

Butterfly's Emissary (behavior_sco_me01_attack_attack): attack × 1.58, dot, physical → at level 60
9.875 × Psi Intensity per hit. Readable for 11 deviations (Butterfly's Emissary, Polar Jelly ×1.8
skill/frost, Invincible Sun ×1 skill/blaze, Pyro Dino and Chaosaurus ×1.057, Zeno-Purifier and
Chaos Zeno-Purifier ×1.9, Shattered Maiden ×0.137, Snowsprite and Chaos Snowsprite ×1 dot/frost,
Zapamander ×1 dot/shock); blackboard values that the AI sets ("factor",
"sco_me58_ice_mult") count 1, buff stacks (Invincible Sun's Burn stacks) 0: shown as assumptions.
The others use battle formulas (`NodeCustomCalculate` with `pve_rate`) or attack types 0: "not
readable" (own bonus possible).

**Rhythm.** The tables have no attack interval (the AI files `bt_sco_*` are not in the scripts):
the user sets the seconds per hit, default 2 s (`DEFAULT_HIT_INTERVAL`), and an on/off switch with
an uptime (the share of the fight in which it attacks; fewer hits). The simulation deals one hit
every interval, the first after half an interval (60 s / 2 s = 30 hits), with the player's values of
that moment (`values(arm).other.deviation`), as the source "Combat deviation" (teal in the chart,
legend, table, comparison). Its hits are no hit events of the player's trees. The average model
adds the deviation DPS to the total DPS. Example as above, Butterfly's Emissary with its own hits:
4,938 per hit, 2,469 DPS, 3,896 DPS in total: the own hits are an estimate (see below).

### Traits

102 traits of the types "Combat" (42) and "Skill" (60); 20 have an effect in the model. Crack Shot
(300010) Weapon DMG +5 %, Psychic Kid (300011) Status DMG +5 % ("while it fights alongside":
`summer_checker`, which holds while the deviation is used, so the calculator drops the condition),
the appearance traits "X - Lunar Oracle" / "Starfall Inversion" (only for that deviation: the name
starts with the deviation's name) with +5 % and an extra +2.5 % under 30 % sanity or airborne,
Starry Night (day/night), Marine Star (after a reload, random). The "Skill" traits are Deviant
Power traits of the new combat system (Deviant Energy Enhancement: Weapon and Status DMG +0.5 % per
point above 100 up to +25 %; Berserker, Heavy Shield Enhancement, Twin Butterflies …); exclusive
ones (buff 385MM0xxx) belong to the deviation with model MM. A build keeps up to 3 traits, one per
mutex group (assumption: the game data has the groups, not the number per deviation). Trait buffs
on the player run in the simulation like cradle overrides (roots with a conditional effect: simulated
or an assumption); the skill debuff and the own hits are assumptions with the user's uptime.

### In the calculator

Section 3c (after the cradle): the chosen deviation (round icon, name, roles), Skill Rating 1–5
(`Segmented`), a line with the game scenario and its way to fight (see "Game scenarios"), then by
that way: "skills": the Activity Rating, traits and the player's battle skill and ultimate (see
"Battle skill and ultimate" below); "summon" ("Deviation: Survive, Capture, Preserve"): the
automatic attack (text with the numbers of the rating, effect rows with switch and uptime, own
bonuses), own damage (formula with the build's Psi Intensity, level of the attack table, seconds per
hit, switch and uptime), traits and the command skill as text. The roles of the card and the picker
follow the way to fight (`skillRoles` for the skills). The picker lists the battle skill and the
ultimate. The switch "Use deviation" (`build.deviation.on`; off keeps the deviation dimmed; nothing
counts). Choosing another deviation clears the traits and settings (another creature); the
inventory keeps deviations with rating and traits (`DeviationItem`) and the picker shows them
first. Older builds get `defaultDeviationState()` (none, off): their numbers stay the same.
The comparison names the deviation (with "off") and has the rows "Combat deviation" (simulation)
and "Combat deviation DPS" (average model).

### Assumptions and open points

- **Only in "Deviation: Survive, Capture, Preserve".** The automatic attack, its debuff and the own
  hits below count only with that game scenario (see "Game scenarios").
- **Own hits are an estimate.** `skill_power` in `combat_inherit_property_data` is taken as the
  player's Psi Intensity (the summon inherits it), the level of the table as the player's level
  (default 60, the highest row), the "factor" of the AI as 1, the rhythm as 2 s. The
  `DeviationCalculator` of the scripts has a `damage_factor` from the rating and the containment
  (not decompiled): not used. Not verified in the game; switch the own hits off or lower their
  uptime if they do not fit.
- Debuffs of the automatic attack ("marks the weakspot upon hit … for 5 s") are simulated: a window
  of their duration after each own hit of the fight (see "Roots in part, keyword branches, shooting
  and the deviation's debuffs"); the rhythm of the hits stays the assumption above. The "Battle
  formula" values (from the text) may differ in the game.
- Containment (Deviant Power cost per second, `per_cost`) and mood are not modelled.
- Trait limit of 3 and one per group: assumption.

### Battle skill and ultimate

With a combat deviation the player has two active skills. The game's key settings
(`client/pc_input_map_config`) call them "Deviation Battle Skill" (row 11126, `normal_key`
`VK_E`) and "Deviation Ultimate" (row 11127, `VK_X`); the app shows these names (from
`attr_detail`, rows found by the text "异常物战技" / "异常物绝招") and the default key as a hint only:
the player can change the keys.

**Table chain.**

```
deviation_combat_skill_data[id].a_skill_behavior_name   battle skill  ("me01_skill01")
                               .b_skill_behavior_name   ultimate      ("me01_bigskill01")
  -> character_active_skill_data[name]   skill_name, skill_desc, skill_value_desc,
                                         skill_cd_type (1/2: cooldown, 3: Deviant Power)
  -> behavior/player/<name>               (game_common/data/behavior/player/<name>.pyc,
                                         compact bindict, see data-format.md)
       base_info        cd, max_reuse_times, can_reuse (charges)
       timeline length  seconds of the animation
       effect_list      EffectShootDisable / EffectHandHoldVisible: from the cast to the last
                        "enable" / "visible" the player cannot shoot (busy hands)
       logic_tree_data  -> tree/behavior_player_<name>_*: NodeAttack (hits: attack_value with
                        Psi Intensity, formula_attack_type, element), NodeCastBuffToTarget (buffs
                        on the player; their trees give the effects by Skill Rating),
                        NodeAddAmmunition (magazine refill)
```

The extraction also reads the `logic_tree/behavior_player_me*` trees (541 files). Values with
the Skill Rating come from `NodeGetDeviationDegree`, `NodeBBLoadFloatData` and
`NodeCustomCalculate` (a formula such as `(deviation_degree+deviation_degree_corr)/10*…`,
`evalFormula` in `buff-effects.ts`).

**Butterfly's Emissary (99000001).**

| | Battle skill "Butterfly Swarm" (`me01_skill01`) | Ultimate "Mitsuko's Guidance" (`me01_bigskill01`) |
|---|---|---|
| Resource | cooldown 15 s, 1 charge | all Deviant Power (a full bar of 100) |
| Busy hands | 0.46 s of 1.0 s, then the weapon is drawn again (take-out, state 45; SN700 - Finale: 1.01 s in all, see "The cast and the weapon switch state") | 1.2 s of 2.0 s (no take-out) |
| Hits | 5 × 120 % Psi Intensity as Weapon DMG, up to 3 targets within 40 m | none |
| Buff | none | 18 s (buff 550000181): every hit is a weakspot hit (`non_weak_convert_to_weak_rate` 100), Weapon DMG +(rating + 5) / 10 × 30 % (rating 5: +30 %), 100 % magazine refill |
| On the target | none | 550000184 for 10 s: Weapon DMG taken +(rating + 5) / 10 × 34 % |

`skill_param_extra_data ('me01_skill01', 'player')` has `{"6": {cd 5.5, max_reuse_times 3}}`:
probably another mode (not used). The ultimate's duration grows with the max Deviant Power
(`NodeExtendBuffTime` with `deviationAttr(8) / 100 × 18`): the app takes 100 (18 s).

**Activity Rating.** The "Activity Rating" (活性评级, `balance_degree` 1–5) of a deviation changes
its cooldowns. `dcs_extend/common/deviation_utility.pyc`, `DeviationCalculator`:

```
_calc_cd_time_factor(balance_degree) = balance_degree / 10 + 0.5     (1: 0.6 … 5: 1.0)
```

`CompBehavior.get_cd` multiplies the cooldown with the player's `cd_factor`; `CompSkillMgr`
leaves skills with Deviant Power (`SKILL_CD_ENERGY`) out. The direction is not certain from the
bytecode: the app takes the factor as a speed (cooldown ÷ factor: Activity 5 = the table value,
Activity 1 = × 1.67, Butterfly Swarm 25 s), because a higher rating should be better. It is a
setting of the build (`build.deviation.activity`, default 5) and of the inventory item.
`deviation_base_data.balance_degree_coe` ({1: 0, 2: 0.1, 3: 0.18, 4: 0.25, 5: 0.33}) is another
table of the same rating; its use is not known.

**In the simulation** (`SimInput.skills`, `simSkillOf` in `deviations.ts`):

- A cast needs a charge (cooldown ÷ Activity factor; charges refill one by one) or a full Deviant
  Power bar (the cast uses it all), and free hands. Casts happen at a shot or a reload, never
  while the hands are busy.
- Busy hands delay the next shot. A refill fills the magazine (a full magazine ends a reload).
- Hits: attack events of the player (`formula` = the attack type; a hit of Weapon DMG counts as a hit
  of the weapon in hand, never as a bullet, see "Skill hits and the weapon's triggers" below) with the
  player's values at that moment, at the time of the skill's trees and missiles (see "Timing of the
  hits" below). Source "Deviation skills" in the result. Each hit is a weakspot hit with the simulation's
  weakspot rate (the swarm's position to the target), always under a skill buff that forces it (the ultimate);
  only the weakspot hits of Butterfly Swarm fire weapon triggers (see "Stacking").
- Buff window: the buckets of the buff on the player, the weakspot rate (100 %: every hit), the
  target deltas for their own duration.
- Timing per skill: "as soon as ready", "before the last bullet", "at a reload", or automatic:
  the simulation runs every combination with the expected values and keeps the best (the result
  names it).
- Deviant Power per second: not in the tables the app reads. Default:
  `deviation_base_data.containment_recover_base` (Butterfly 1.1 per s: the second ultimate
  after 91 s, so one per minute); setting "Deviant Power per second" and "Full Deviant Power at
  the start" (default on). Traits whose trees give Deviant Power add to it (see "Deviant Power from
  the trees").
- Old builds have both skills off (their numbers stay the same); a newly chosen deviation has
  both on.
- Not counted: summons without known trees, areas and effects without a known model (the card says
  "parts are not in the simulation" and the reason), the 3 targets of Butterfly Swarm (one target).
  Summons with known trees (Voodoo Doll, Snowsprite): see "Summons of the skills".
- A cast that hides the weapon with the take-out flag draws it again: the weapon switch state for the
  trees (see "The cast and the weapon switch state").

**Example** (SN700 - Finale T5 ★1, weakspot hit rate 30 %, Psi Intensity 500, 60 s,
Butterfly's Emissary rating 5 without own hits, automatic timing; measured before the game scenarios, with
the debuff of the automatic attack, which Manibus does not have, see "Game scenarios"): without skills 1,678 DPS; with
the battle skill 1,946 DPS; with both skills 4,779 DPS (battle skill as soon as ready, ultimate at a
reload); Activity 1: 4,654 DPS. Before the item check (below): 3,385 / 7,253 / 6,234 DPS. The
numbers with the timing of the trees and the weapon in hand: see "Numbers" below.

**Timing of the hits** (`DeviationActive.hits`: `start`, `flight`, `range`; `simSkillOf`,
`flightTime`). Butterfly Swarm (`behavior/player/me01_skill01`, `behavior_player_me01_skill01_shoot`):

- The behaviour starts the tree at 0.13 of its 1 s animation (`EffectCreateLogicTree`, `time_rate`
  0.13): `start` = 0.13 s.
- The tree looks for up to 3 targets within 40 m (`NodeViewTargetCheckTask`, `target_distance` 40):
  `range` = 40 m. Without a target the cooldown is cut by 80 % (`NodeReduceBehaviorCD`) and the buff
  550000183 is cast; the simulation then deals no hits (the cooldown cut is not modelled).
- With a target, its output starts 5 equal `NodeMonsterMissile` at once (a 6th without "trigger" is
  only a look): a random launch direction (yaw −60°…60°, pitch 0°…45°) for 0.2 s (`track_timing`),
  then they track the target at 8 m/s + 8 m/s² (`bullet_speed`, `bullet_acc`; Brownian wobble up to
  0.3 s while farther than 15 m). At the target each sends "trigger": a `NodeSpellFieldMissile`
  (15 m/s, a 3.2 m box, checked at once) whose `OnMissileHit` runs the `NodeAttack`. So the 5 hits come
  together, `start` + the flight over the distance: 8 t + 4 t² = distance (`flightTime`; 20 m: 1.45 s,
  first hit 1.58 s after the cast; 40 m: 2.32 s). The distance is the one of the combat scenario
  (settable; `SKILL_FLIGHT_DISTANCE` 20 m without one). The 5 missiles start together with the same
  numbers, so the simulation deals the 5 hits at one moment (spacing 0). The random launch direction
  and the wobble scatter them in the game by an amount that the data do not give (a few hundredths
  of a second by the speeds above): no spread is invented; in-game check.
- Skills of other deviations with hits: Polar Jelly (0.26 s), Snowsprite (0.35 s), Invincible Sun
  (battle skill 0.27 s, a field that stays; ultimate 0 s + a missile at 30 m/s). Data without these
  fields (older extractions) keep the assumption 0.5 s, then every 0.1 s.

**Skill hits and the weapon's triggers.** A skill hit is a `NodeAttack` of the skill's behaviour
(`behavior_player_me01_skill01_shoot`: `formula_attack_type` 2, `keyword` 0, `source_behavior`
"me01_skill01"), not a bullet of a weapon item. The attack checks of the trees have two fields for
this (editor docs in `sunshine2/Common/LogicEffect/LogicEffectArgs`; the checks in
`buff_utility.common_base_attack_checker` / `common_attack_checker`):

- `check_weapon_no` + `weapon_no` ("check the weapon item id"): only hits whose event has one of these
  items (`kwargs.weapon_no`). 3 checks of 677 in the buff trees use it, all in the trait of SN700 -
  Finale (354508000: "When the weapon hits … Shrapnel", items 10512301–10512305 = its 5 tiers).
- `check_hit_source` + `bullet_hit_source` ("check the source: bullet hit"): `kwargs.bullet_hit_source`
  must equal the flag. 23 checks (traits such as 354204000, 354405000, 354603000, sets, mods).

What the scripts give a skill hit (bytecode, svn 2464723): the event of a hit is built by
`be_hit_utility.get_attack_info_common` from the hit info: `weapon_no` = `hit_info.weapon_no` or 0,
`bullet_hit_source` = `hit_info.bullet_hit_source` or False, `is_final_bullet` True without a shot
(so `multi_bullet_one_attack` passes). The hit info of the swarm starts as the missile's
(`CompSpellField` on the client: target, part, position; `CompSpellFieldServer.on_spell_field_event`;
`weapon_no` 0) plus `buff_utility.get_be_hit_info` (attack level, direction, `formula_attack_type`, …).
**But the weapon in hand is merged in afterwards:** `NodeAttack._handle_non_building_damage`
(`dcs_extend/command/logic_tree/Effect/NodeAttack.pyc`, offsets 2086–2126) calls
`be_hit_info.update(attacker_snapshot['base_info'])` after `get_be_hit_info` (offsets 172–204) and
overwrites the 0. The pin `attacker_snapshot` of the swarm's `NodeAttack` nodes (72, 190, 198, 209, 217 of
`behavior_player_me01_skill01_shoot`) comes from node 205 `NodeGetTargetInfo` (the player,
`NodeGetHolderUid`), whose `_do` calls `buff_utility.get_holder_snapshot(player)`; that sets
`base_info['weapon_no']` = `AttrHandHold.hold_item_no` (and `weapon_id`). The snapshot is read when the node
runs, i.e. at the hit (probably; not tested in the game), not at the cast. On the target
`be_hit_utility.get_attack_info_common` reads `hit_info.get('weapon_no')` (offsets 2086–2170);
`assemble_attack_extra_info` and `multi_bullet_hit_info_convert_decoder` do not reset it. So by the scripts
the Finale's check (`common_base_attack_checker`: `kwargs['weapon_no']` in 10512301–10512305) passes with
the Finale in hand; `bullet_hit_source` and `check_hit_source` are off in both of its nodes, `gun_no` stays 0
(no check needs it). Behaviour effects set it too (`EffectHitTarget`, `EffectOperaDamage`: `weapon_no` =
`holder.hold_item_no`). Other paths (`CompSpellFieldServer._sim_spell_field_hit_info_imp`,
`SubCompDetectionBase`) give 0, but the merge overwrites it. An earlier version of this note read only
`hit_info.weapon_no` and wrongly concluded that the swarm has no item (and no fallback to the weapon in
hand).

Web (all 2025–2026; player observations agree with the bytecode): the developers' announcement of
25 December 2025 (Steam, quoted by ConsolePCGaming): "We intended for Deviation skills to trigger Meta's
firearm Crit Hits and additional Keyword Effects … retain the mechanic" (intent); Anestic (video, 14
October 2026, 5:51): the battle skill triggers on-hit effects including Shrapnel, every hit guarantees
Shrapnel and builds Reverb quickly, a one-bullet setup triggers last-bullet effects without a shot;
WhiteZero (9 October 2026, 1:41): the swarm builds Reverb stacks quickly; allthings.how (October 2026,
secondary): "every strike as a hit from your equipped weapon". No patch note says it in so many words.

**Rule (bytecode, community reports and our own test of 2026-12-15):** a skill hit of Weapon
DMG (`formula_attack_type` 2) carries the item of the weapon in hand **at the moment of the hit**
(`AttackInfo.weaponNo`, the simulation reads `handArm()` in the hit's timer; test
`skill-hit-time.test.ts`); other
attack types have none (`null`). Every skill hit has `AttackInfo.source` "deviation": it fails the
bullet source check (the scripts set `bullet_hit_source` only on bullets), as do melee hits, ticks
and the own hits of trees ("tree"). Bullets,
keyword hits and melee heavies carry their weapon's item (`SimInput.weaponNo`, `SimArm.weaponNo`); a
hit whose item is not known (older inputs) passes the item check. Keyword hits pass the source check
(assumption: their hit info comes from the bullet's hit, `hit_id`). In-game check: see
in-game-checks.md.

**The ultimate and the swarm.** `non_weak_convert_to_weak_rate` 100 (buff 550000181, `NodeChangeAttr`, node
47) is an attribute of the player; the damage formula reads it for every hit
(`[weak] = use_weak × max(is_weak, random < rate)`), whatever the formula, so swarm hits (Weapon DMG) count
as weakspot hits under the ultimate (`CompBeHitCommon._calc_post_damage_hit_info` sets `weak_attack` from
`damage_info.is_weak`). Then the Finale's weakspot branch (node 2) fires, so the Shrapnel is sure (not tested
against the `attack_type` enum). The simulation does it: `skillState().weak` is the weakspot share of the skill
hits (`skillWeakNow`; tests `skill-hit-source.test.ts`). The ultimate's Weapon vulnerability (node 44,
`formula_attack_type` [2], `check_weapon_no` false) also hits every Weapon DMG hit.

**Stacking (what the scripts show, and the observed rule).** The tree
(`behavior_player_me01_skill01_shoot`): `NodeViewTargetCheckTask` (180, `max_target_cnt` 3, `max_effect_times` 1)
sends its `output` once per target to 5 `NodeMonsterMissile` with a trigger (81, 188, 196, 211, 216; the 6th,
296, has none: a look) and each missile to its own `NodeSpellFieldMissile` → `NodeAttack` (72, 190, 198, 209,
217). So the "5 instances of damage to each enemy" are 5 missiles with 5 attacks, not 5 damage packets of one
attack. Each field hits a target once (`multi_hit_target` false; `max_count_once_check` 5; the hit part is the
first one that the native sweep returns, one hit per target: `CompSpellField._handle_client_sim_spell_field_hits`
and `_spell_field_sweep_attack_check_imp`), and each `NodeAttack` pushes one `BE_HIT` with `damage_amount` 1.
Checked in the scripts, and nothing in them merges or limits the 5 hit events on the way to the Finale's trigger:

- `multi_bullet_hit_info_convert_decoder`: `shoot_id` 0 and `target_num` 0 (no shot): no accumulation of several
  hits, `is_final_bullet` True for every hit (so `multi_bullet_one_attack` passes each time);
- `common_base_attack_checker`, `check_all_hit_same_one` of the Finale's nodes: `total_hit` (0) equals
  `total_shoot_num` (0): passes; `hit_uid` (the tree's `event_ack_uid`) is not read by any check;
- the "same attack" locks: `CompAttackBoxServer.check_and_modify_attack_box_group_id` (a group id per attack
  box and target: the swarm's hit info has `group_id` None, so it passes; `CmdBeHit` is the client's
  prediction path), `check_hit_info_not_in_last_hits` (`logic_id` of attack boxes, not of these hits);
- `CompBeHitServer._try_merge_be_hit_event` returns at once without `bullet_hit_source` (the swarm has none),
  `merge_attacked_event` is false, `damage_amount` 1: `_event_trigger` emits one `on_attacked` per hit;
- the task framework: `CompLogicTreeSupport._trigger_pre_check` has only `cd` (0 in the Finale's nodes) and
  `max_effect_times` (0); the task merge conditions (`register_task_merge_condition`) are not registered by
  `NodeAttackEvent`; `register_children_limit` 20 is above the 5 hits; the probability node 14 has no cooldown
  (its code is native, `NodeBuffProbabilityTask` has only `process` and `finish`); the keyword buff deals its
  hits at each "hit_shrap" event (its 2 s life does not block a second proc); Reverb (354508010) stacks up to
  `buff_max_stack` 4 with `multi_buff_limit` 1.

So by the scripts 5 events per target reach the trigger, each swarm hit is its own event. Player tests
(2026-12-15, game version 2464723, training dummy, no shots):

- **Ultimate, then at once the battle skill: 4 Reverb stacks (the maximum) and 10 stacks of Invincible
  Strike.** Under the ultimate every hit is a weakspot hit and fires the Finale's weakspot branch (node 2:
  Shrapnel and Reverb per event, no probability); the 5th is wasted at 4 stacks. Invincible Strike (cradle, buff
  380071000 → stack buff 380071010: `NodeAttackEvent` 27 with `attack_type` WEAK and no other filter, so every
  weakspot hit event of any source: bullet, swarm hit, Shrapnel part; one cast = one stack (`refresh_buff_stack`
  1), max 10, 6 s) needs 10 weakspot events: the 5 swarm hits and the Shrapnel parts of the procs (under the
  ultimate every part is a weakspot hit too: proc k has k parts, with the Cage Helmet twice as many hits) give 20
  (35 with the helmet) in the model, 11 from 2 procs with the helmet. So the 10 stacks show "at least 2 procs",
  not the number of swarm hits (5 per target from the tree).
- **Cage Helmet** (buff 361003000, passive AS21001): `keyword_proc_time_shrap` +1, "when triggering Shrapnel,
  triggers 1 more time": each proc deals its hits twice (`count` 2); it changes neither the Reverb gain (1 per
  event, node 33) nor the stack gain or maximum of Invincible Strike. The calculator has it (`countAttr`
  `keyword_proc_time_shrap`; checked: with the helmet the 5th proc deals 10 hits instead of 5).
- **Without the ultimate: always exactly 1 Reverb stack per cast on level ground, 4 stacks from a raised
  position.** The player's own reading: on level ground 1 of the 5 butterflies hit the head (a weakspot hit), the
  4 others the body; raised, several hit the head. So the butterflies' part depends on the position to the target,
  not on aiming, and **the body hits gave no Shrapnel and no Reverb at all** (4 body hits, 0 procs, every time).

What the tree 354508000 says about that: the two NodeAttackEvents (node 1: not a weakspot hit, node 2: a weakspot
hit) have **identical checks** (`attack_negate` is the only difference of their parameters: both `check_weapon_no`
with the five items, `formula_attack_type` [2], no keyword hit, `bullet_hit_source` and `check_hit_source` false,
`cd` 0, `max_effect_times` 0), and after them the same nodes (cast of the Shrapnel buff, the custom events, the
Reverb cast, the aim hints; only the probability node 14 sits in front of the body branch). So a hypothesis
"the 40 % branch checks the bullet source, the weakspot branch only the item" is **not in the tree**: a body hit of
the swarm reaches node 14 as well. There 4 checks of 40 % would give no proc in 13 % (plain chances) and 15–74 % (the
pseudo-random rule below, by its state); "never" in several casts is more than that, but the state of that native
node is unknown. A cause in native code (the dispatch of the events, the probability node) cannot be excluded.

**Rule (observation, `OBSERVED_SKILL_PROCS` in `deviations.ts`): every swarm hit is an event and deals its damage;
only its weakspot hits fire the Finale (and any other keyword trigger of the weapon); the body hits cause no
proc** (`SimSkill.hits.procs` 0: procs of non-weakspot hits are dropped in `proc()`, `skillProcCap`). The weakspot
share of the swarm's hits (below) decides how many fire: under the ultimate all 5 (Reverb at 4, the 5th wasted),
otherwise `weakspotRate` of the simulation per hit (30 % by default: 1.5 of 5 hits, so 1.5 procs per cast).
Limits: KAM - Pioneer ("On hit", 30 %, the same kind of probability node) gets the same rule though it is not
tested; other skills have no limit; the model has one target. Tests: `skill-hit-source.test.ts` (30 %, 20 % =
1 of 5, 80 % = 4 of 5, ultimate).

**Weakspot share of a skill hit (assumption).** A skill hit is not aimed: the missile flies to the target's aim
bone (`throw_aim_bone_type` 1 = `BASE_ON_TABLE`: the first valid bone of the target's `aim_bone_list`,
`CompModelFly._cal_aim_bone_name`), its field of 3.2 m returns the parts it touches and the script takes the
first part per target. The damage formula makes a hit a weakspot hit when its part has the body type Weak
(`_calc_damage`: `part_name` in `part_info`) or a buff converts it (`non_weak_convert_to_weak_rate`). Which part
is the first is in the native sweep and, by the player's test, **depends on the position to the target** (level
ground with the training dummy: 1 of 5; raised: 4 of 5). The calculator has no own value for it: it takes the
simulation's weakspot rate (the player's weakspot hit rate by default, 30 %) for each hit, 100 % under the
ultimate; set the weakspot rate of the simulation (20 % level, 80 % raised in the tests) to follow a position.
(An earlier version of this section took 0 % without the ultimate; the 4 stacks from a raised position
disprove it.) The Finale's 40 % is the body branch (node 14, `probability` 40 ×
(1 + `keyword_proc_chance_add_rate_shrap`)).

**Pseudo-random chance (not modelled).** `NodeBuffProbabilityTask` has `use_expect_rate` and `speed_factor` 0.8
(the node's code is native; the Finale uses both). The scripts have the rule for crits:
`utility.common_crit_calc` draws `random < get_expect_rate(rate, dis_count, 0.8)` and then
`dis_count += rate − (1 if hit else 0)`; `get_expect_rate` (`game_common/utility`) with `A = 1 / rate`: for
`dis_count` < 1 `(1 − s) / (A − s · dis_count)` (0.08 … 0.12 at rate 0.4), from 1 up
`(1 + s (d − 1)) / (A + s (d − A))` (0.77 and more). The long-run rate is exactly the rate (0.4), but hits come
in a regular rhythm (about every 2.5th check), so a few checks in a row give a count that depends on the state
(5 checks: from `dis_count` −0.2 … 0.2 exactly 1 in 81–86 %, 0.4 … 1: 2 in 76–88 %, stationary: 2 in 77 %; 4
checks: no proc in 71–74 % from −1 … −0.6, 15 % from 0, 3 % from 0.4). If the probability node uses the same rule
(not shown), the state would have to be low at every cast to explain "no proc from 4 body hits" every time; the
scripts cannot confirm that. The calculator draws plain chances (the mean is the same; the spread is wider than the
game's).
Not followed: the server may merge Shrapnel hits of one
proc on the same part into one event (`NodeCreateHitInfoEx` `merge_same_part_threshold` 3,
`merge_attacked_event`, behind the server switches `ENABLE_SHRAP_HIT_MERGE` and
`_attacked_merge_enabled`, values not in the client): the simulation sends one event per hit part
(the mod buff 580103100 counts each).

The damage of a Shrapnel part is 60 % of the gun's hit (the same Attack, the keyword's bonuses; Finale
without mods: 855 per part of a weakspot shot of 1,425 in expected values), not of the skill's hit: a
part can be larger than a skill hit (1.2 × Psi Intensity).

Triggers without these checks see a skill hit of Weapon DMG as a hit: KAM - Pioneer (352401000: "On
hit, 30 % chance … Shrapnel", `formula_attack_type` [2]). Chains stay bounded: the Shrapnel triggers
leave out keyword hits (`keyword` [311, 312] negated), and the runtime stops events after 16 levels
(`EMIT_LIMIT`). Other hits without a weapon: the deviation's own hits are no hit events; melee heavies
carry the melee item (`formula_attack_type` 1: no Shrapnel trigger); ticks match only checks that ask
for them.

**Numbers** (DPS, expected mode, 60 s, weakspot rate 30 %, Psi Intensity 500, Finale and Pioneer T5 ★1;
battle skill alone / battle skill + ultimate "ready" / the same with the weapon mod 2400003 (580103000: "after
triggering Shrapnel, Shrapnel crit rate +2 %, 15 stacks") and Deadly Combo, cradle 4015 in slot 1). Three
states: "Before" = every swarm hit a check and the player's weakspot rate (30 %) for the skill hits; "Weakspot"
= only the ultimate makes a skill hit a weakspot hit (an intermediate state, dropped again); "Now" = the weakspot
share of the player's rate again, but only weakspot hits of the swarm fire the Finale (body hits: no proc). (The
table of the first version of this section, with the swarm without an item, is dropped: 1,946 / 4,779 / 6,906
for all.) The Finale's automatic distance is 60 m: beyond the 40 m of the swarm (no hit).

| Build | Before | Weakspot | Now |
|---|---|---|---|
| Finale 60 m (no target for the swarm) | 1,678 / 4,123 / 5,671 | the same | the same |
| Finale 20 m | 3,367 / 7,308 / 9,013 | 3,297 / 6,947 / 8,802 | 3,064 / 7,248 / 8,852 |
| Pioneer 24 m | 2,201 / 3,177 / 3,752 | 2,163 / 3,158 / 3,731 | 2,185 / 3,173 / 3,741 |

On the Finale at 20 m the swarm now causes 1.5 procs per cast without the ultimate (the weakspot hits among
5 at 30 %; Before 3.0 per cast) and 5 under it; without any skill 1,678.

Code: `sim-tree.ts` (`matchAttack`, `AttackInfo.weaponNo`, `AttackInfo.source`), `simulation.ts`
(`flightTime`, `SKILL_FLIGHT_DISTANCE`), `deviations.ts` (`treeStart`, `missileFlight`, `targetRange`,
`SKILL_HIT_DELAY` / `SKILL_HIT_SPACING` for data without a timing), `sim-calc.ts` (`itemNoOf`); tests in `app/tests/skill-hit-source.test.ts`,
`app/tests/deviation-skills.test.ts`.

### The cast and the weapon switch state

**Finding (bytecode, svn 2464723): the cast of Butterfly Swarm puts the player in the weapon switch state, so it
ends Reverb of SN700 - Finale; the ultimate does not.** The chain:

1. The behaviour `behavior/player/me01_skill01` hides the weapon at 0 (`EffectHandHoldVisible`, `visible`
   false, `use_take_out_behavior` true, `reset` true) and shows it at 0.46 s (`visible` true,
   `use_take_out_behavior` true).
2. `EffectHandHoldVisible._do` (`dcs_extend/behavior_effect/EffectHandHoldVisible.pyc`) sends
   `Cmd.SET_HAND_HOLD_VISIBLE` with `use_take_out_behavior` (default True); `CmdSetHandHoldVisible.CmdClient._do`
   calls `show_hand_with_behavior` when it is set (else `show_main_hand`).
3. `CompHandHoldAvatar.show_hand_with_behavior` (`dcs_extend/component/CompHandHold.pyc`): when the slot was
   hidden, the item in hand is the hidden one and `cast_check(player, take_out)` passes, it calls
   `take_out_hide_slot_with_behavior`. `CompHandHoldPlayer.take_out_hide_slot_with_behavior` sends
   `_sync_server_hold_change` with `hold_change_behavior` "take_out", `force_change` True and the same item.
4. The server (`CompHandHold.cast_hold_change_behavior`, `CompHandHoldServer.pyc`) casts the behaviour
   `behavior/player/take_out`, whose `base_info.action_type` is 45 = `StateAction.HOLD_CHANGE` (as
   `hold_change`, `take_in`, `take_out_gun_nml`: all 45). The player enters the weapon switch state.
5. The Finale's tree 354508000, node 92: `state_checker` (`on_state_change::45`, `in_state` true) → node 93
   `NodeDispelBuff` 354508010/020/030 (Reverb and the last-bullet buffs).
6. **No `on_switch_gun`:** `CompHandHold.take_out` (server) returns at once when `hold_item_id` equals
   `pending_item_id` (offsets 378–484), before `_set_hold_item`, which is the only place that bubbles
   `EventType.on_switch_gun` (offsets 686–850, only for a firearm). So buffs with `destroy_condition_list` 9
   (`SWITCH_GUN`) do **not** end by the cast; trees on state 45 (enter, leave, `state_checker`) do react.

The ultimate "Mitsuko's Guidance" (`me01_bigskill01`) hides and shows the weapon with `use_take_out_behavior`
**false**: `show_main_hand`, no take-out, no state 45, Reverb stays. Players report the same (Anestic: "a cast
counts as a weapon switch"; WhiteZero: a charged shot vanishes at the swarm). The confirmed player tests fit: with
the ultimate 4 Reverb after the swarm (the cast ends the stacks, then the 5 weakspot hits build 4), level ground
exactly 1 per cast **every time** (without the reset, Reverb, which has no life time, would grow by 1 per cast).

Open (native code): the default `reason` of the two effects is `behavior_effect_<effect_uid>` and differs per
effect, so the show at 0.46 s may only end its own entry and the take-out may come with the `reset` of the hide at
the end of the behaviour (1.0 s). Both are before the swarm's hits at 20 m (1.58 s); below about 10 m the hits could
come first. The calculator takes the show effect (0.46 s).

**Which skills draw again** (`DeviationActive.redraw`, `activeSkills` in `deviations.ts`): the first `visible`
effect with `use_take_out_behavior` (default true) after a hide; else, a hide with it and `reset`: the end of the
behaviour. 47 of the 68 skills of 34 deviations (Watcher has none; "[redraw]" below); not the ultimates of
Butterfly's Emissary, Polar Jelly, Snowsprite, Chaos Snowsprite, Whalepup, Chuckles and Silent Statue, nor the
battle skills of ZapCam (both), Mr. Wish (all three), Voodoo Doll, Blackblade, Silent Statue, Festering Gel,
Enchanting Void, Zeno-Purifier (both), Zapamander and Whalepup. A general rule: a skill that hides the weapon with the take-out flag is a
weapon switch for the trees of state 45 (Reverb of the Finale, Hit Bonus of AWS.338 - Bullseye: "switching weapons
removes half the stacks", Weapon Symphony, Momentum Up, Deadshot, …), but not for `SWITCH_GUN` buffs.

**In the simulation** (`SimSkill.redraw`, `cast` in `simulation.ts`): at `redraw` s after the cast the runtime
gets "enter state 45", after the weapon's draw time (`equip_gun_time` ÷ (1 + `weapon_draw_speed_add_rate`);
`SimInput.equipTime`) "leave". No `switch` event, no `endOnSwitch`. The hands are busy until the weapon is drawn
(the take-out is a hold change; SN700 - Finale: 0.46 + 0.553 = 1.01 s instead of 0.46 s). The runtime follows
state 45 in such a fight (`followSwitch`: the first draw at 0 s leaves the state too), and the tree analysis of the
build counts it (`switching` in `sim-calc.ts`, `replay-calc.ts`). The automatic timing runs every combination with
the reset, so it avoids a cast right before the last bullet with full stacks (Butterfly battle skill alone:
"ready" 2,759, "before the last bullet" 1,795, "at a reload" 1,827 DPS). Tests: `skill-hit-source.test.ts`
("the cast draws the weapon again"), `deviation-summons.test.ts`.

**Numbers** (SN700 - Finale T5 ★1, 30 % weakspot hits, Psi Intensity 500, 60 s, 20 m, Butterfly rating 5,
expected values, automatic timing): battle skill 3,064 → 2,786 (reset only) → 2,759 DPS (reset and draw, −10 %);
both skills 7,248 → 6,590 → 5,747 DPS (−21 %); KAM - Pioneer at 24 m, both: 3,173 → 3,141. Without skills: 1,678.

### Hits of the skills: rhythm, fields, debuffs

`treeHits` (`deviations.ts`) reads a tree's hits and what starts them:

- The value: `NodeAttack.attack_value` per point of Psi Intensity, as the slope between Psi Intensity 1 and 2
  (a flat part such as `pvp_rate × pvp_damage` drops out). `NodeGetTargetFloatAttr` with its `percent`
  (250 % of the doll), blackboard keys that the same tree saves (`NodeBBSaveFloatData`: "powerlevel" = the
  rating), `NodeGetCombat20FloatData` and `pve_rate` = 1 (assumption, note `pveRate`).
- Several hits of one cast: `NodeAttack`s with the same value, each carried by its own missile or field
  (Butterfly Swarm: 5). Other `NodeAttack`s are branches (Silent Statue: one per element): 1 hit, "parts not in the
  simulation".
- Repeats: a `NodeSpellFieldMissile` with `multi_hit_target` checks every `collision_check_interval` s for
  `max_fly_time` s; a `NodeAttackBox` in a `NodeBuffLoopTask` / `NodeLoopTask` comes every `loop_time` s.
- A field that moves (`bullet_speed` ≥ 1, TerrainFollow): it starts at the `NodeCalculateOffsetPos` of its
  `init_pos` and hits a target at the scenario's distance only when it is within half its box of the centre
  (`SimSkillHits.zone`; assumption: the target stands straight ahead).
- A box around the holder (a summon at the player): `range` = its size (`scale[0]`, at most
  `simple_check.distance_data.max_distance`). A box at a missile's arrival: the missile's flight; a field that
  waits before the missile (`OnMissileFinish`): its `max_fly_time` is added to the start.
- Debuffs: `NodeCastBuffToTarget` next to the `NodeAttack` onto the hit unit (`NodeBreakHitInfo`), and those behind a
  `buff_checker` of the summon's owner (`ifPlayerBuff`). Their changes come from `evaluateDeviation` (the buff's own
  nodes; the evaluator now reads saved blackboard keys and `NodeMathFloor`); the simulation renews them at each hit
  for their life time (`SimSkillHits.debuffs`).

### Summons of the skills

The player's skill trees summon units with `NodeTaskSummon` (`summon_data`: `ai_file`, `summon_prefab_id`,
`combat_unit_no`, `duration`, `max_summon`, `deviation_consume_containment_once`, `deviation_containment_auto_delete`).
The AI trees (`bt_sco_*`) are only on the server; `game_common/data/behavior/ai_behavior_map.pyc` names the
behaviours of each AI (`behavior/sco_meNN/*.pyc`: timeline, `cd`, `EffectCreateLogicTreeNPC`), whose logic trees
(`behavior_sco_meNN_*`, in the snapshot) carry the hits. The attacker snapshot of these hits is the owner's
(`NodeGetTargetInfo` of `NodeGetSummonOwnerID`): the player's values; the units' own attack is "0"
(`combat_inherit_property_data` 940581…). The summon's life: `summon_data.duration` (at most 3,600 s). Its Deviant
Power use (`deviation_consume_containment_once` 20 and a cost per second behind the server switch
`EnABLE_DEVIATION_COMBAT_CONTAINMENT_CONSUME`, `CompSummonDeviationServer._start_containment_cost_cb`) is not
counted (note `summonLife`), nor is `max_summon` (10 for both counted summons).

**From the game files (`summonRuns`, `deviations.ts`).** The chain:

```
NodeTaskSummon.summon_data   ai_file ("bt_sco_me58_snow_bigskill_pve"), duration,
                             anim_graph_path / model_path -> the behaviour folder ("sco_me58";
                             the animation graph first: me03's ultimate uses "sco_me03_bigskill")
  -> behavior/ai_behavior_map[ai_file]   behavior_list (+ those of the sub AIs in ai_file_list)
  -> behavior/<folder>/<behaviour>       steps from base_info.start_step along their transitions, each with its
                                         timeline (length); effect EffectCreateLogicTreeNPC (tree_name) at the
                                         start of its step + time_rate × the timeline's length; cd
  -> tree/behavior_<folder>_<behaviour>_<tree_name>   the hits (treeHits, summonHits)
```

Only the choice of the server AI is an assumption: `SUMMON_AI` (`deviations.ts`) names per AI the behaviours that
run, in order: once when the summon appears, or from the end of another behaviour (the length of all its steps)
on, every `everyValue` s (the text value with the seconds; else the behaviour's `cd`). An AI without an entry,
a planned behaviour that the AI map or the folder lacks, or another behaviour of the AI with a `NodeAttack`:
the skill is partial. Before (`SUMMON_RUNS`, until this version) the tree names, starts and rhythms were
constants; the derived values are the same (the same skill data and DPS for all 34 deviations with skills, 5 m and
20 m, rating 1 and 5, `app/tests/deviation-summons.test.ts`). One comment of the old constant was wrong but not its
value: `me58_bigskill_attack_bigice_pve` has two steps, "start" (4.0 s, the tree "throw" at 0) and "send"
(2.5 s); the constant named 2.5 s. The other summons of the 35 `NodeTaskSummon` trees have no `SUMMON_AI` entry
(AIs with behaviours that hit: me11, me38, me49, me59, me64, me66, me67, me69); they stay "text (summon)".

**Voodoo Doll (99000047)**

| | Battle skill "Cursed Haven" (`me47_skill01_pve`) | Ultimate "Life-Stealing Light" (`me47_bigskill01_pve`) |
|---|---|---|
| Resource | cooldown 10 s | all Deviant Power |
| Busy hands / redraw | none (action 59, no hand effects) | 0.65 s; redraw at 0.27 s |
| Effect | buff 5500104701 on the player, 10 s: Weapon, Status and Melee DMG +18 % (not rated); 5500104702 on the player, 10 s: Weapon, Status, Melee DMG taken +18 % (a downside) | summon 94047100501 (`base|6000000012`, AI `bt_sco_me47_curse_bigskill_pve`), 180 s; behaviour `sco_me47/born_bigskil_pve` (1.4 s) → tree `behavior_sco_me47_born_bigskil_pve_attach`: the doll attaches to the player (`socket_me47`) and casts buff 5500104703 on itself |
| Hits | none | buff 5500104703: `NodeBuffLoopTask` 1 s (at once) → `NodeAttackBox` around the doll (scale 20, `max_distance` 20, 5 targets) → `NodeAttack` 2.5 × Psi Intensity × (rating + 5) / 10, `formula_attack_type` 4 (Status DMG), element 0 |
| On the target | – | each hit: 5500104704 (1 s, renewed every second): `attack_type_ignore_dam_rate_remote` / `_dot` / `_melee` −0.3 − 0.06 × rating (rating 5: Weapon and Status DMG taken +60 %); if the player has 5500104702 (the battle skill): 5500104702 on the target too (+18 %, 10 s) |
| Text | "+18 %, 18 %, 10 s" | "{2} = (rating + 5)/10 × 250 % … within 20 m, up to 5 enemies … (rating × 6 + 30) % Vulnerability to both the Metas and enemies; HP 100 % of the Meta's, shares 50 % of the damage" |

The simulation: battle skill: the 18 % window (simulated, as before); ultimate: 1 hit per second for 180 s within
20 m of the player and the vulnerability on the target (assumption: the doll stays its 180 s; nothing kills it).
Example (Finale as above, 20 m): ultimate 1,678 → 4,525 DPS, both skills 1,980 → 5,986; at 25 m nothing (the area).
Player video (youtube.com/watch?v=89nYWjNbQkA, 4:22, date not noted): "damage jumps from 177 to 297 per tick" with the ultimate (× 1.68); a Reddit post (r/OnceHumanOfficial 1xcokp6) calls its range "very limited".

**Snow Sprite (Snowsprite, 99000058)**

| | Battle skill "Frostblight Zone" (`me58_skill01_pve`) | Ultimate "Fairy Summon" (`me58_bigskill01_pve`) |
|---|---|---|
| Resource | cooldown 15 s; −2 s per Ice Crystal it detonates (not counted) | all Deviant Power |
| Busy hands / redraw | 1.0 s (hidden at 0.023, no show): redraw at the end, 1.0 s | none |
| Hits | tree `…_dream` at 0.35 s: `NodeSpellFieldMissile` (TerrainFollow, 5 m/s, from 5 m ahead, box 5 m, `multi_hit_target`, a check every 0.5 s, 3.5 s: 7 checks) → `NodeAttack` 1.2 × Psi Intensity, Status DMG, Frost; a target at 20 m is in the box at 2 checks (2.5 s, 3.0 s), at 10 m at 3 | summon 94058100501 (AI `bt_sco_me58_snow_bigskill_pve`, `duration` 2222 s): behaviour `sco_me58/me58_bigskill_attack_ice_pve` (1.5 s, tree at 0.327): `NodeAttackBox` around the sprite (5 m) → 20 × Psi Intensity × (rating + 5) / 10 (Status, Frost); `sco_me58/me58_bigskill_attack_bigice_pve` every 5 s (text value {4}): a field that waits 5 s, then an ice orb (8 m/s) → box of 8 m → 15 × Psi Intensity × (rating + 5) / 10 |
| On the target | 5500105801: move speed −(18 + 6 × rating) % (not in the model) | each hit: 5500105802, 10 s: `attack_type_ignore_dam_rate_dot` −0.18 − 0.06 × rating (Status DMG taken +48 % at rating 5) |
| Not counted | the Ice Crystals in the zone (detonation, cooldown cut) | the Ice Crystals ({6} every 3 s within 10 m: own summons with Frost Vortex hits, each costs 4.5 Deviant Power, buff 550005808) |

The simulation: battle skill: 7 checks of the moving field, hits only where it passes the target (assumption: the
target straight ahead at the scenario's distance); ultimate: the arrival (only within 5 m), then an orb every 5 s
from 6.95 s after the cast plus the flight; each hit renews the vulnerability. Example (Finale, 20 m): battle skill
1,713 → 1,747 DPS, ultimate 1,678 → 3,949, both 4,046; at 5 m: ultimate 4,210 (the arrival hits).

### Deviant Power from the trees

`NodeBuffDeviationContainment` (修改玩家异常物收容度, "change the player's Deviant Power") is in 8 skill trees and
102 buff trees: ultimates −9999 (Butterfly `behavior_player_me01_bigskill01_up` node 48: the whole bar, as the
calculator does), the upkeep of summons −0.5 … −10.5 (Snowsprite's crystals −4.5), the traits +1 … +25 (e.g.
700001 "Energy Reflux" +25 at each skill cast: `keyword_event_checker` on 2001010, 2058010 …; 700043 +10 at an empty
reload of a pistol; 700047 +10 per Weapon DMG hit beyond 15 m, `NodeCompareVector`, not run). The texts give other
numbers (700001: 10; 700043: 5): the trees count. The simulation runs this node (`RuntimeHost.deviationPower`:
into the bar of the skills that need Deviant Power, 0 … 100); traits whose tree has it run as roots when such a
skill is used (`DeviationTrait.power`). The skill casts send the keyword events of their trees
(`SimSkill.keywordEvents`, at the start of the tree). The regeneration per second stays
`containment_recover_base` (no tree gives it).

### Which deviations' skills count

Svn 2464723, the 35 combat deviations, rating 5 (`activeSkills`; `DeviationActive.status`, `notes`). "simulated":
from the trees; "assumption": simulated with the noted assumptions; "text": not in the simulation, with the reason.
Notes: `pveRate` (the battle formula's PvE rate taken as 1: the value then matches the text), `zone`, `summonTrees`,
`summonLife`, `aiRhythm`, `range`; reasons: `summon` (a summon without known trees), `area` (areas or fields without a
readable hit), `defence`, `movement`, `noEffect`. "[redraw]": the cast draws the weapon again (state 45).

| Deviation | Battle skill | Ultimate |
|---|---|---|
| Radiant One | text (summon) [redraw] | text (summon) [redraw] |
| Crimson Insight: ZapCam | assumption: 1× 800 % Psi Weapon (pveRate) | simulated: buff all weakspot, attack, debuff_type_weak_dam_add_rate_mark, remote, species_dam_add_rate_ascender, weak_dam_rate [redraw] |
| Butterfly's Emissary | simulated: 5× 120 % Psi Weapon [redraw] | simulated: buff all weakspot, remote; refill 100 % |
| Polar Jelly | simulated: 1× 1300 % Psi Status [redraw] | text (summon) |
| Festering Gel | text (noEffect) | text (summon) [redraw] |
| Lonewolf's Whisper | assumption: 1× 800 % Psi Weapon (pveRate) [redraw] | text (summon) [redraw] |
| Dr. Teddy | text (defence) [redraw] | text (summon) [redraw] |
| Enchanting Void | text (defence) | text (noEffect) [redraw] |
| Invincible Sun | simulated: 1× 1200 % Psi Status [redraw] | simulated: 1× 200 % Psi skill [redraw] |
| Pyro Dino | assumption: 1× 900 % Psi Status (pveRate) [redraw] | text (summon) [redraw] |
| By-the-Wind | text (summon) [redraw] | text (summon) [redraw] |
| Mr. Wish | simulated: buff remote | simulated: buff attack, remote, skill_power [redraw] |
| Grumpy Bulb | assumption: 1× 1400 % Psi Status (pveRate) [redraw] | text (summon) [redraw] |
| Zeno-Purifier | text (area) | text (summon) [redraw] |
| ZapCam | assumption: 1× 800 % Psi Weapon (pveRate) | simulated: buff all weakspot, attack, debuff_type_weak_dam_add_rate_mark, remote, species_dam_add_rate_ascender, weak_dam_rate [redraw] |
| Voodoo Doll | simulated: buff dot, remote | assumption: summon: 1× 250 % Psi Status every 1 s (summonTrees, summonLife, range) [redraw] |
| Shattered Maiden | text (noEffect) [redraw] | text (summon) [redraw] |
| Mini Wonder | text (summon) [redraw] | text (summon) [redraw] |
| Mini Feaster | text (summon) [redraw] | simulated: Status DMG taken +40 % on the target [redraw] |
| Snowsprite | assumption: 1× 120 % Psi Status every 0.5 s (zone) [redraw] | assumption: summon: 1× 2000 % Psi Status; summon: 1× 1500 % Psi Status every 5 s (aiRhythm, summonTrees, summonLife, range) |
| Zapamander | text (movement) | text (summon) [redraw] |
| Whalepup | text (noEffect) | text (summon) |
| Soul Summoner | assumption: 1× 600 % Psi Weapon (pveRate) [redraw] | text (summon) [redraw] |
| Brave George | text (noEffect) [redraw] | text (summon) [redraw] |
| Chuckles | text (noEffect) [redraw] | text (noEffect) |
| Behemoth | assumption: 1× 3000 % Psi Status (pveRate) [redraw] | text (summon) [redraw] |
| Watcher | – (no row in `deviation_combat_skill_data`) | – |
| Strange Goose: Mr. Wish | simulated: buff remote | simulated: buff attack, remote, skill_power [redraw] |
| Blackblade | assumption: 2× 1500 % Psi Status (pveRate); from 2491297 Melee DMG (attack type 1, counted like skill DMG: no melee bonus) | text (summon) [redraw]; from 2491297: uses Deviant Power, no redraw |
| Silent Statue | assumption: 1× 1500 % Psi Status (pveRate) | text (summon) |
| Chaosaurus | assumption: 1× 500 % Psi Status (pveRate) [redraw] | text (summon) [redraw] |
| Chaos Mr. Wish | text (noEffect) | text (summon) [redraw] |
| Chaos Zeno-Purifier | text (area) | text (summon) [redraw] |
| Chaos - Mini Wonder | text (summon) [redraw] | text (summon) [redraw] |
| Chaos Snowsprite | text (summon) [redraw] | text (summon) |
Before this version only Butterfly's Emissary, Polar Jelly, Invincible Sun, Mr. Wish (buffs), Voodoo Doll's battle
skill, Mini Feaster's ultimate (debuff), ZapCam's ultimate and Snowsprite's battle skill (one hit) counted; the hits
with a battle formula (Lonewolf's Whisper, ZapCam, Pyro Dino, Grumpy Bulb, Soul Summoner, Behemoth, Blackblade,
Silent Statue, Chaosaurus) were "not readable". Code: `deviations.ts` (`treeHits`, `rhythmOf`, `debuffCastsOf`,
`summonHits`, `summonRuns`, `SUMMON_AI`, `summonBehavior`, `simHitsOf`, `textReasons`), `simulation.ts` (`SimSkillHits`, `cast`, `addPower`),
`sim-tree.ts` (`NodeBuffDeviationContainment`), `buff-effects.ts` (saved blackboard keys, `NodeMathFloor`),
`deviation-panel.tsx` (status line, groups of hits, debuffs); tests `app/tests/deviation-summons.test.ts`.

**Data pipeline.** The extraction keeps the summons' behaviours (`game_common/data/behavior/sco_me*/*.pyc`,
1,246 files in 82 folders) and `behavior/ai_behavior_map.pyc` (`wanted` in `extract.ts`, `EXTRACT_SCHEMA` 5,
`SNAPSHOT_SCHEMA` 6: the snapshot keeps `behavior/` in full, +1.8 MB packed); see data-snapshot.md, "Schema 6".
`simple_behavior/sco_me*` is not needed (the behaviours of the counted AIs are all in `behavior/`).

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
every hit: the game's damage formula (see "Damage formula (game data)")
Shrapnel, Bounce (attack type remote: Weapon DMG, can crit, weakspot, falloff):
  hit = Attack × (1 + Attack %) × falloff × base × (1 + Weapon DMG) × (1 + enemy DMG)
        × (1 + keyword DMG) × (1 + crit rate·crit DMG + weakspot share·weakspot DMG) × (1 + Vulnerability)
  crit rate/DMG and weakspot DMG = weapon values + keyword bonuses
status (Burn, Power Surge, Frost Vortex, Unstable Bomber; attack type dot):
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
  other `k=bNN`: plain highlights (words, numbers, element type); rarity styles are `bb30`–`bb35`
  (`ChatHelper`, not used by any text of the data; see knowledge-base.md 4.3); `#c2bfba4…#n`: colour (2bfba4 turquoise, d1356a red, c4aa80 sand;
  the app shows coloured words in its own highlight colours, see knowledge-base.md 4.3);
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

- The formulas follow the internal descriptions and the damage formula of the game data
  (see "Damage formula (game data)"). Not verified in game.
- "Coefficient bonus" of the descriptions = changes of the base attribute (absolute:
  0.12 + 0.03); "final DMG bonus" = `keyword_proc_dam_add_rate_*`. Status DMG, Elemental
  DMG, enemy DMG and Vulnerability are separate factors on status damage (game formula).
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

## Simulation

Code: `app/src/lib/sim-tree.ts` (logic tree interpreter), `app/src/lib/simulation.ts` (fight,
damage, random modes), `app/src/components/calculator/calc.worker.ts` (the calculation worker,
see "Main thread and worker"), `app/src/components/calculator/sim-calc.ts` (which buffs of a build run, static
input without them, effect list, simulated effects and assumptions), `sim-result.tsx` (UI),
`effect-controls.tsx` + `effect-rows.ts` + `effect-texts.ts` (effect rows of the panels), tests in
`app/tests/simulation.test.ts` and `app/tests/effect-modes.test.ts`.

The result of the calculator is the simulation: the large DPS numbers, the split by source
and the comparison A/B come from it (expected values by default; the random mode with N runs
is a setting). The damage per hit (normal, crit, weakspot, both; per bullet or pellet) is a
table from the formula. The average model is in the details as "without special mechanics",
with the difference "special mechanics bring +X %" = simulated DPS / average sustained DPS − 1.
Older builds stored a view setting (`sim.view`: "average" or "sim"); it is dropped.

The average model (above) gives values per shot. The simulation plays a fight shot by shot
over a time span (default 60 s) and runs the logic trees of the weapon trait, the mods and
the armor. Effects that depend on the course of the fight come from the trees: stacks and
their limits, durations, "last bullet in the magazine", "until the next reload", "every n-th
hit", cooldowns, "a weakspot hit always triggers", extra triggers.

### Course of the fight

1. Start: full magazine (`computeDamage` magazine with bonuses); the root buffs (trait buff,
   mod and armor buffs) are added to the player and run their entry flow. Then the player
   enters the state "weapon switch" once (`StateAction.HOLD_CHANGE` 45: the player draws the
   weapon; assumption): Weapon Symphony and the Phantasmal sub-attributes start their course.
   With a secondary or melee weapon the fight has real switches (see "Weapon swap").
2. Shot: the magazine loses a bullet (event `cur_clip_left` changed), then "shot fired"
   (`shoot_once_checker`). Hit or miss (hit rate), weakspot (weakspot rate), crit.
3. Weapon damage of the shot with the values of this moment (`computeDamage` with the bucket
   changes of the trees), then the hit event (`NodeAttackEvent`, `attack_checker`): on-hit
   effects count from the next shot. Changes made by the magazine or shot events count for
   this shot (Finale B.P. delays its last-bullet bonus by 0.2 s for this reason).
4. Next shot after the shot cycle of this moment (see "Shot cycle"): the interval I = I0 / (1 + fire
   rate), after a shot with a bolt pull max(I, I × (1 − Post-Fire Delay) + bolt pull). After the last
   bullet: the interval (no bolt pull), then the reload with the Reload Efficiency of the moment it begins (see "Reload
   efficiency"), then "reload done" (`NodeReloadSucEvent`) and a full magazine.
5. Timers (delays, loops, end of buff durations, DoT ticks) run in time order between shots.

Keyword procs: a tree casts the keyword buff (`NodeCastBuffToTarget` with 110100000 …). The
damage comes from the average model (`damage.ts`, values of this moment): Shrapnel and Bounce
hits, Power Surge and Unstable Bomber at once; Shrapnel hits = `keyword_proc_time_shrap` ×
`tag_bullet_body_type_num_shrap` (the keyword tree: `NodeCreateHitInfoEx` `repeat_times` ×
`select_count`). Burn stacks and Frost Vortex traps: each has its own duration (as in the
average model), ticks every `tick` s with the damage per tick of this moment. Mark, Fortress
Warfare and Fast Gunner: active while their duration runs (Fast Gunner: stacks). Each keyword
hit is a hit event with its keyword id (Finale: "removed on the next Shrapnel hit") and its
element (Power Surge lightning, Unstable Bomber explosion; Shrapnel and Bounce physical). DoT ticks
are hit events for the checks that ask for them only (see "Reload state and elemental hits"). A proc also sends the keyword event `1000000 + n·1000` (110**n**00000; e.g. 1003000
Power Surge) and adds the keyword buff to its holder (checks "target has Burn"). If the trait
tree cannot cast the keyword on a supported path, or the user typed a trigger chance, the
procs use the chance per shot of the average model ("average" in the effect list).

Hits beyond the base count per proc (more parts or more triggers from the trees) are "extra
triggers" in the split by source.

**Hit parts and caps (`NodeLimitAttr`).** One Shrapnel proc is `keyword_proc_time_shrap` triggers ×
`tag_bullet_body_type_num_shrap` hit parts (the attribute grows with Reverb of the SN700 - Finale B.P.;
the last bullet with Reverb 4: 5 triggers × 5 parts = 25 hits). `NodeLimitAttr` (`cost_attr`: list of
`attribute`, `value`, `priority`) caps an attribute: its value is at most `value`. Several caps on
one attribute: the highest `priority` wins, equal priorities: the smaller cap (assumption; the data
has no case where this decides; `limitOf` in `sim-tree.ts`). 136 trees have the node. Almost all
cap flags and rates at 1 (`keyword_proc_crit_enable_*`, `keyword_proc_crit_rate_add_rate_shrap` /
`_proj` in the counter buffs 110120000 / 110710000 of the keyword trees), `hp` / `max_hp`, movement and
vehicle values. The editor docs of the node (`NodeLimitAttr`, "属性设值修改", attribute set-value
modification) say that it **sets** the value (without a min/max declaration: the highest priority, then
the newest); for the hit parts a set and a cap of 1 are the same. On the crit rate bonus of a keyword the
calculator now sets it (`inputWith`): Explosive Shrapnel's counter sets
`keyword_proc_crit_rate_add_rate_shrap` to 1, a guaranteed crit (see "Keyword counters of the mask mods").
The flags `keyword_proc_crit_enable_<status keyword>` at 1 in item trees (344201000, 344502000,
353501000, 354102000, 354201000, 364005000, 347314300: crits of Power Surge, Unstable Bomber, Burn) are
still read as caps (no effect): open. The only cap on the hit parts is the Gas-tight Helmet (AS21002, buff 361002000:
"Limit the maximum hit parts of Shrapnel to 1", with +150 % `skill_dam_base_dam_shrap`, priority 5).
- In the interpreter the node adds a cap while its buff or task lives (`TreeRuntime.attrLimit`);
  `attrValue` (the attributes that the trees and the proc read) takes the smaller of value and cap.
  `analyzeBuff` counts the node as supported.
- Effects that are static in the calculator (no condition: armor part, set bonus, hide, mod, cradle,
  switched on) set their caps from the entry flow of their buff (`staticLimits`, only
  `NodeBuffNone` before the node); `simPlan` puts them into `SimInput.limits`. The static values
  still count the +150 % (the tree of the Gas-tight Helmet does not run).
- A cap on a keyword attribute with a bucket (`keyword_proc_crit_rate_add_rate_<kw>`) cuts the
  keyword's crit rate bonus of the damage values (`inputWith`).
- The average model has no hit parts (1 hit per trigger), so it already agrees with a cap of 1.
- `SimResult.procHits`: the largest proc (hits, triggers, parts, parts without the cap, the cap, the
  second). The result shows "Hits per trigger: 1 up to 25" and the cap. Numbers (SN700 - Finale,
  weapon DMG +50 %, crit 50 % / 100 %, weakspot DMG +50 %, keyword DMG +100 %, every hit on a
  weakspot, Gas-tight Helmet): without the cap 64,935 DPS, highest second 554,221; with it 18,271 DPS,
  115,027 (last bullet 5 hits). The Finale without the helmet is unchanged: the last bullet is a
  real mechanic of the game.

**Chart "DPS over time".** The scale goes to the real peak (equal heights are equal values). A switch
"Bend peaks" (kept in the browser, localStorage `oh-chart-scale-v1`, not in the build) bends the
bars above the knee (the larger of the 90th percentile and 3 × the mean DPS) with a logarithm:
the height rises with every value, the order stays, the knee is drawn and the values of the highest
bars are written on them; a line says that the axis is not linear. The legend names the sources
(weapon, keyword, damage over time, extra triggers). A note under the chart explains the peaks
("up to 25 hits at once: 5 triggers × 5 parts") when the highest second is at least 4 × the mean
DPS, extra hits are at least 30 % of the damage and one trigger brings 4 or more hits
(`sim-chart.ts`: the note is no warning; the thresholds keep it away from builds without such a
mechanic). Code: `sim-chart.ts`, tests in `tests/sim-chart.test.ts`, `tests/shrapnel-limit.test.ts`.

### Interpreter

Node classes (semantics from the editor docs in `dcs_extend/command/logic_tree/**`, constants
of the code objects; the bytecode was not decompiled):

| Class | Nodes |
|---|---|
| flow (run at once) | `NodeBuffNone`, `NodeBuffIfTask` (Condition pin), `NodeBuffCheckerTask` (`condition`, `condition_op`), `NodeBuffProbabilityTask` (`probability` %, or `use_input`: `input_rate` × `input_factor`), `NodeBuffRandomTask` (weights → `process_<k>`) |
| task (register, run later) | `NodeAttackEvent`, `NodeAttackEventWithCount` (`attack_cnt_limit`, `*_add_cnt`), `NodeAttackEmptyEvent`, `NodeKillEvent`, `NodeReloadSucEvent`, `NodeCustomEvent`, `NodeKeywordEvent`, `NodeChecker`, `NodeBuffDelayTask`, `NodeBuffLoopTask` (`start_trigger`, `loop_max_times`), `NodeCreateHitInfoEx` of a linked branch (only its port "repeat": once per trigger of the proc, `TreeRuntime.hitRound`) |
| effect | `NodeChangeAttr` (`value` + `extra_value` × `extra_level`, up to `max_level`; `value_type` 2 = percent of the base), `NodeChangeAttrInputValue`, `NodeWeaponEffect` (weapon hits only, `weapon_max_times`), `NodeLimitAttr` (caps, see below), `NodeCastBuffToTarget` (target, caster, `buff_stack`, `buff_life_time`, blackboard params, `reset`), `NodeDispelBuff` (`dispel_type` 0 by id, 2 itself; `degrade`), `NodeChangeBuffStack`, `NodeSetBuffStack`, `NodeExtendBuffTime`, `NodeBB*` (blackboard of the buff), `NodeTriggerCustomEvent`, `NodeTriggerKeywordEvent`, `NodeAddAmmunition` |
| utility (data pins) | constants, `NodeGetHolderUid`, `NodeGetCasterID`, `NodeGet(Target)FloatAttr`, `NodeGetIntAttr`, `NodeIntToFloat`, `NodeCast`, `NodeMathFloor`, `NodeBB{Float,Int}Calculation`, `NodeCompare{Int,Float,Id}`, `NodeGetBuffStack`, `NodeGetTargetBuffStack`, `NodeBBLoad*`, `NodeGetTargetBBFloatData`, `NodePack/UnpackParams` |
| skipped (no damage) | effects, materials, mounts, sounds, UI hints, positions and vectors, healing, physics on the target (`NodeExtraVelocity`, `NodeForcedPull`) |

Checkers: `attack_checker` and the hit nodes (`check_args`: `keyword` + `keyword_negate`,
`formula_attack_type` 2 weapon / 4 status, `attack_type` with `AttackDamageType` 0 normal,
1 weakspot, 2 crit (`dcs_extend/const/shoot_const`), `crit_attack`, `weak_attack`,
`target_type`, `check_weapon_no` + `weapon_no` and `check_hit_source` + `bullet_hit_source`: see
"Battle skill and ultimate"), `shoot_once_checker`, `reload_once_suc_checker`, `define_property_value_checker`
(`cur_clip_left`), `buff_checker`, `attacker_buff_checker`, `change_buff_checker` (`add_buff`),
`buff_stack_checker`, `bb_data_checker`, `keyword_event_checker`, `custom_event_checker`,
`unit_prototype_checker`, `target_buff_tag_checker`, `buff_tag_type_checker`, `state_checker`
(a cast of a buff that the unit has already counts as added for `change_buff_checker`: see "Roots
in part …"),
`attr_value_checker` / `attr_percent_comp_checker` (assumed character state, see below);
`kill_checker` and `NodeKillEvent` fire only for the kills of the melee kill cycle (see "Melee kill
trigger"; the target does not die), `enter_state_checker` only for the reload (state 18: enter and
leave, and `state_checker` of state 18, in every fight) and the weapon switch (state 45; "leave" and
`state_checker` of state 45 and `switch_gun_checker` only in a fight with switches).

Enums from the scripts: `OpType` (`dcs_extend/checker/common`) GE 0, LE 1, GREATER 2, LESS 3,
EQUAL 4, NE 5 (Finale: `cur_clip_left` LESS 1 = the last bullet was fired, EQUAL 1 = one
bullet left; `NodeCompareInt` GE 3). `CalculateOpType` 0 add, 1 multiply, 2 subtract, 3
divide. `trigger_op` / `condition_op` 1 = all (AND), 0 = any (OR).

Runtime rules:

- Effects belong to the task that ran them. With `reset_last_effect` (default true) a task
  removes the effects of its last run before it runs again; a `NodeChecker` removes them on
  its `reset_checker`, or when its condition fails with `auto_reset_trigger`. `trigger_once`:
  once until a reset. A checker of states only (no event checker) is checked when it
  registers. Effects of the entry flow last as long as the buff; casts with `reset` end with
  the effect that made them.
- A `NodeChecker` reacts to the events of its checkers (`on_define_property_changed`,
  `on_buff_change`, `on_buff_stack_change`, `on_save_data_to_bb`, shots, hits, reloads, ...);
  event checkers are true only at their event, state checkers are evaluated.
- Buffs: a second cast adds `buff_stack` (default 1) up to `buff_max_stack` (≤ 0: 1) and
  restarts the life time; `multi_buff_limit` > 1 gives independent copies (the oldest one
  ends). At the end of the life time a buff with `degrade_stack` loses that many stacks (with
  `degrade_stack_percent` > 0 that share of its stacks, rounded, at least 1) and runs again for
  `degrade_time` (if > 0) or its life time (assumption), else it ends. A degrading
  `NodeDispelBuff` removes 1 stack, or the share `degrade_stack_percent` (Protector set: half
  on reload). 0 stacks end a buff (assumption).
- `NodeGetTargetBuffStack` without the buff "fails": the nodes that need the value do nothing.
- Random sources are per node (`buff:level#node`), so evenly spread outcomes do not interfere.

Attributes: the trees' changes go into the same buckets as the static values (`bucketOf`,
`bucketOfBase`; changes against another enemy class or species than the target's do not count,
`countsAgainst`; `value_type` 2 of a keyword base multiplier: percent of its `init_val`, e.g.
Kumawink Bounce base 0.4 × 1.75). `hurt_deepen_rate` on the target = vulnerability. The
trees read attributes as `init_val` + build bucket + changes; `cur_clip_left` and
`weapon_magazine_size` come from the fight.

### What runs, what stays an average

- Weapon trait: its tree always runs (the supported branches); the static trait bonuses of
  the average model are left out (the entry flow adds them again).
- Mod entries, armor set bonuses / part effects, hides, hide set bonuses, cradle overrides,
  food, deviation traits and calibration styles with a buff and a conditional effect (a condition,
  a duration, stacks or a course): the tree runs unless all its effects are switched off, in part
  when the runtime cannot do some of its nodes (as a weapon trait; the effect list says "partial").
  Which of its effects the simulation decides is a rule per effect (next section). A root that runs
  but has only assumptions shows "average" in the effect list.
- The keyword trees themselves are not run (the damage model does the keyword), except their
  branches behind a check of another item's buff that the entry reaches through flow and timer
  nodes (Fast Gunner: Shoot Out, Precise Rush; see "Roots in part …"). Other branches (behind an
  event of the keyword logic: Cryo Blast, Boomerang Bullet, Super Charged) and keyword sub-buffs
  without such branches stay assumptions / "keyword effect".

### Simulated effects and assumptions

Every effect row of the calculator (mods, armor, hides, cradle, combat deviation) is one of three
kinds; the rule is the same everywhere (`sim-calc.ts` `classify`, `EffectMode`; the third kind,
"determined by the scenario", is in "Combat scenario" below):

- **Simulated**: the simulation runs the effect from the logic tree: trigger, stacks, duration,
  course. Its root runs, every change node of the effect (`AttrEffect.sources`) is in the
  closure of the root, and it is reached on a path that the simulation can decide. The static
  values leave it out; the stacks and uptime settings do not exist for it. The row shows the
  activity of the last run instead (`SimResult.effectStats`, sampled every 0.1 s): "Ø 3.2
  stacks · 78 % active", for a course the mean value ("Ø +4.4 % / +10.9 % · 100 % active").
  The switch stays: "off" mutes the change nodes of the effect in the simulation
  (`SimInput.muted`, "buff:node|attribute"), the rest of the tree runs on.
  **Events instead of uptime:** an effect bound to a shot or hit gets its events, because the
  0.1 s samples do not see it or show a stand-by time (SN700 - Finale, "the last bullet triggers
  again": set on the last bullet, used up by the next Shrapnel hit, 0 % to 17 % active but +30 %
  damage on its hits). `EffectStat` also counts, per run, the activations (off → on; a new record
  of a stacked change at the same moment is the same activation), the stacks and the value at the
  start, the activations on the last bullet of a magazine, on the shot before it (a tree that checks the magazine after the shot arms the last bullet there) or up to 0.5 s after one of them (`onLastBullet` of `lastBullets`), the
  activations that a shot or hit used up (`consumed`) and their mean life. The rule
  `isEventBound` (`simulation.ts`): the effect has the condition "on a shot" (`shoot_once_checker`, `SimWatch.shot`: also with 0 activations), **or** the mean life is below 0.5 s, **or** half of the activations
  or more end by a shot or hit (the tree removed the buff or its weapon hits ran out while a shot
  ran) and the stacks do not grow after the start (Reverb builds up: lasting). Those effects show
  "Activations: 2 (on 2 of 6 last bullets), Ø 3 stacks" (`effect-texts.ts`, all rows through
  `texts.simulated`); the rest keeps "Ø stacks · % active". Buffs that only the clock, a reload, a
  weapon switch or the end of the fight ends stay lasting. The fight is the same as before (the
  counting only reads the changes: the damage, the uptime and the stacks of all 99 guns are equal);
  the damage share of an effect (a run without it) is not shown.
- **Assumption**: the simulation cannot decide when the effect holds. Paths behind
  `kill_checker` / `NodeKillEvent` (the target does not die; with the melee kill switch a kill
  check that accepts the kill of an ice cube is simulated, see "Melee kill trigger"), `enter_state_checker` (every
  state but the reload and the weapon switch), `state_checker` with `in_state` (airborne,
  rolling, aiming, …; not the reload) and `attr_value_checker` / `attr_percent_comp_checker` (stamina, sanity,
  the target's HP; an HP check of the player runs with the HP of the combat scenario; a stamina
  check is decided by the scenario's stamina, never simulated) are
  assumptions (`analyzeBuff` → `TreeSupport.assumed`); so are all
  conditional effects behind a node the runtime cannot do (an unknown node, a value it cannot
  compute, an unknown checker, a `NodeRelateAttrChange` that grows with an attribute), behind state
  that only such paths write (a key of the blackboard, a buff, extra rounds), and of a keyword
  branch the simulation does not run. The static input of the simulation
  counts the effect with the user's setting: (value + per stack × stacks) × uptime, an
  expected value in both modes (also in the random mode: no random on/off phases). If its root
  runs, the simulation mutes its change nodes, so it does not count twice. An assumption with a
  condition of the combat scenario counts with uptime × the scenario's share (0: off).
- Without a condition, duration, stacks or course an effect is static (no control).

Example (KAM - Pioneer, Shatter Them All in the weapon slot, an assumption: "Shrapnel DMG
+45 %" grows with the hit parts; 60 s, expected values): uptime 0 % → 2,079 DPS, 50 % →
2,145, 100 % → 2,210: the gain is linear in the uptime (test `tests/effect-modes.test.ts`:
Ferocious Charge, "after a kill", gain at 50 % = half the gain at 100 %, within 0.1 %).
Weapon Symphony in the helmet of the same build: simulated, Weapon DMG 25 % → 10 % over the
first 6 s, mean 10.9 % over 60 s; switched off 2,007 DPS, on 2,210 DPS.

Effect rows of one course are one row with one setting (the switch sets all members). Mode and
activity reach the panels through `SimView.effectInfo` (keys `mod:<slot>:<effect key>`,
`armor:<effect key>`, `cradle:…`); before the first run the rows show the controls of an
assumption.

Result (game version svn 2464723, test "runs most weapon traits completely"):

| | completely | partly | note |
|---|---|---|---|
| weapon traits with a tree | 46 of 58 | 12 | 56 of 56 keyword traits trigger their keyword in the tree (before 27 / 31 / 48: see "Weapon traits that ran in part" and "Own hits of the trees") |
| mod core effects with a conditional effect, own tree | weapon 6 of 10, armor 23 of 30 | 4, 7 | weapon core effects in the keyword trees stay averages |
| armor set bonuses with a buff and a conditional effect | 15 of 27 | 12 | temperature, shields, turrets, ... |

Most traits that run only partly have own damage nodes (`NodeAttack`: explosions, chain
lightning, projectiles), summons and zones, or orbs to pick up (`NodeCreateEngineBall`); see
"Weapon traits that ran in part".

Example SN700 - Finale (tier 5, star 1, magazine 5, 40 RPM, reload 3.6 s, no mods or armor,
30 % weakspot hits, 60 s, expected values; numbers before the shot cycle and the reload of the
template, now 755 / 1,470 DPS, see "Shot cycle"): average model 692 sustained DPS (40 % per shot,
1 Shrapnel hit); simulation 1,197 DPS: weapon 589, Shrapnel 216, extra triggers 393. Procs
58 % of the shots (40 % + weakspot hits always), Reverb 0–4 per magazine (reset by the
reload), more hit parts per Reverb stack, +5 % Attack per stack on the last bullet, and on
the last bullet with Reverb ≥ 3 (1 + Reverb) triggers × (1 + Reverb) parts. Random mode (50
runs): 1,349 ± 311 DPS. With every hit on a weakspot: 4,005 DPS (25 Shrapnel hits on each last
bullet).

Tests (`app/tests/simulation.test.ts`): interpreter cases with hand-made trees (stacks up to
the limit and removed by the reload, last-bullet bonus, every 3rd hit with the blackboard,
delay and cooldown, seeded random runs); Finale (procs, extra hits, Reverb limit and reset);
Bullet Siphon (Weapon DMG per missing rounds, against a formula, 0.1 %); Pyroclasm Starter
(weapon 1 %, Burn 3 % of the average model over 60 full cycles); KAM - Pioneer without special
mechanics (total within 1 % of the average model over 30 full cycles); 60 s of Finale in less
than 50 ms (about 5 ms in Node).

### Weapon features in the calculator

Code: `app/src/components/calculator/feature-modes.ts` (how an effect counts), `feature-view.ts`
(sections and the assignment), `trait-info.tsx` (the section "Weapon features" of each weapon tab),
`sim-calc.ts` (`traitSupportOf`, `SimPlan.features`, `SimView.featureInfo`); tests in
`app/tests/weapon-features.test.ts`, browser check step "features".

The trait text is shown in sections: the keyword title (`[Shrapnel]` and its line) and each
paragraph. Each section has the rows of its effects in the style of the mod cards (attribute or
bucket, the value in turquoise, conditions, a status), or one line with the reason: "Text only" when
the paragraph is not in the model, or the neutral mark "Effect in the list below" (with the status of
the list: simulated, calculated) when the list "Effects of this mechanic" has effects. The
effects come from `BuffEvaluator.evaluate` of the trait buff (the trait's trees and the keyword tree):

- **trait**: a change of the trait's trees. Simulated when the trait's tree runs and every change node
  is in the closure of the root and not undecided (`analyzeBuff`); the simulation follows it
  (`SimWatch` with the key `feat:<arm>:<buff:node>|<attr>`) and the row shows its activity (Ø stacks,
  % active; against a status: while the target has it). Calculated: no condition, duration, stacks
  or course ("always active"). Undecided: behind a kill, a state, a character value, an unknown
  checker or a node the runtime cannot do. The tree runs, so these branches are no assumption with
  an uptime: they never fire and count 0 ("not counted"). If one fires with the fixed character of
  the simulation (full stamina, sanity), the row says so as an assumption.
- **keyword**: the keyword's own buffs (1100xxxxx–1119xxxxx): part of the keyword formula
  (Calculated), or text only (temperature, accuracy of Power Surge).
- **item**: a branch behind a check of a buff of another item (a weapon mod such as Shoot Out, a
  cradle or event buff) or of another weapon's trait. With the mod in the build, the header shows the
  mod's row with the mod's status (`effectInfo` of its key); so does the core effect of the weapon
  mod of the keyword's family (Shoot Out with Fast Gunner: its effect is on a buff that the branch
  casts, not in the trait's evaluation); the rest is one line ("n more branches …").

The panel analyses the trait's tree as the plan of the fight does (`traitSupportOf`: weapon switches
with a secondary or melee weapon, the kills of the kill switch, and for a gun its keyword buff as a
proc, so the keyword's branches behind a check of the trait run); a followed effect shows the mode of
the last run (test: the panel and the plan agree for every gun).

Keyword rows: the trigger (Simulated when the trait's tree casts the keyword; Calculated with the
chance of the game data; an Assumption with a slider for the chance per shot when the trait triggers
outside the tree: counters, cooldowns; the slider writes "Trigger chance per shot" of the bonuses),
the formula (Calculated, the values after the build's bonuses) and the keyword in the fight
(Simulated: triggers and share of the shots, share of the damage, Ø damage per trigger, Ø stacks,
share of the fight with the status; with a loadout the weapon's share of the damage).

Text only, with a reason: an attribute outside the damage model ("not in the damage model: Stability"),
a change on the target the model does not have, an event buff, a buff of no item, a conditional
effect of a trait without a tree, an undecided branch. A section without a row: the list below may
hold its effects; the trait has nodes the simulation cannot run (own damage hits, areas, orbs; the
node types are listed under the text); no value of the damage model (the text says how the game
behaves); a keyword without a formula (melee Blunt DMG).

**Assignment rule** (generic): the keyword's formula and own buffs belong to the title; the trigger to
the first paragraph that names the keyword. An effect of the trait goes to the paragraph whose
numbers match its numbers: its value in percent ("+25%", 3 points; a keyword base multiplier as a
factor, "+30"), the same number without the unit (1), its duration and its stack limit (1 each).
The effects of one change node go together with the points of their best member; the paragraph with
the most points takes them if it has at least 2 and no other has as many. On a tie, each effect of
the damage model by its own points, then by the words of its name in the paragraph (this tie-break
depends on the language). A number in percent belongs to one effect: more effects on it than the
paragraph has of it keep only those whose name the paragraph has. Everything else goes to the list
"Effects of this mechanic" under the text: no guess.

Numbers (svn 2464723; main weapon, no loadout; a section can have rows of several statuses):

| | guns | melee |
|---|---|---|
| weapons / with a trait text | 99 / 59 | 22 / 19 |
| sections (titles and paragraphs) | 250 | 48 |
| sections with a simulated / calculated / assumed / text-only row | 128 / 80 / 8 / 50 | 11 / 5 / 0 / 16 |
| sections without a row: see the list / not run / no value / no formula | 31 / 34 / 14 / 0 | 8 / 12 / 2 / 5 |
| effect rows in sections: simulated / calculated / undecided / text only | 26 / 32 / 17 / 55 | 5 / 0 / 6 / 14 |
| effects in the list of the mechanic (weapons with a list) | 50 (18) | 7 (5) |
| traits with undecided branches ("silent zeros") | 15 of 59 | 4 of 19 |

No section is set by the scenario: the trait trees run their HP checks with the scenario's HP
(simulated). Examples: SN700 - Finale (the trigger: simulated, 17 triggers in 28 shots with 30 % weakspot
hits; Reverb's hit parts and "+5 % per stack on the last bullet": simulated; stability and accuracy:
text only; "the last bullet triggers again": in the list, its change lasts only for the hit and the
samples every 0.1 s show 0 % active: the extra hits of the result show it); Old Huntsman (DMG +20 %
against the mark: simulated, active while the target has the mark); ACS12 - Pyroclasm Starter (Burn:
Ø stacks and the share with the status; Deviant Particles: text only; "+8 % per charge": undecided);
the Kukri (kill effects undecided, simulated with the kill switch).

Limits: the matching knows numbers, not meaning (R500 - Hunter's "weapon DMG +30%" is 20 % in the tree:
the list); triggers, damage per trigger and stacks of the keyword come from a fight with one weapon
(with a loadout: the weapon's share of the damage and the status); undecided trait branches count 0
as before (an assumption with an uptime would change the numbers: open).

### Reload state and elemental hits

Code: `app/src/lib/sim-tree.ts` (`RELOAD_STATE`, `followedState`, `AttackInfo.element` / `tick`,
`matchAttack`, `NodeSetBuffMaxStack`, `NodeGetTargetBBIntData`), `app/src/lib/simulation.ts`
(`startReload`, `leaveReload`, `dotTick`, `elementOf`), `app/src/lib/buff-effects.ts`
(`setMaxStack`); tests in `app/tests/reload-resonance.test.ts`.

**The reload is a state** (`StateAction.RELOAD` 18 of `dcs_extend/const/state_const`). The player
enters it when a reload begins (after the interval of the last shot, the moment at which the reload
time is fixed) and leaves it when the magazine is full again (after `NodeReloadSucEvent` and the
change of `cur_clip_left`), or when a weapon switch or a skill's refill ends the reload.
`enter_state_checker` (enter and leave) and `state_checker` of state 18 run in every fight; the
analysis no longer counts them as "never". Before, 72 effects of the items were assumptions behind
them (at 100 % uptime in the calculator, 50 % or 0 in the optimizer):

| Effect | Text | Before | Now (simulated) |
|---|---|---|---|
| Tactical Combo (cradle 4010) | "Weapon DMG +25 % for 4 s after switching weapons or reloading" | +25 % DPS (SN700 - Finale) | +10.1 % (active 33 %); KAM - Pioneer +25 % → +22.3 % (53 %), ACS12 - Pyroclasm Starter +20.6 % → +18.8 % (71 %) |
| Abnormal Increase (2400061) | "When the magazine is empty, Status DMG +10 % for 12 s, 3 stacks" | +5.1 % (Pyroclasm Starter) | +3.4 % (91 % active: the stacks build up) |
| Work of Proficiency (2400041) | "When reloading with an empty magazine … Elemental DMG +20 %. Resets with the next reload" | +6.6 % | +6.5 % (95 % active: from the first reload on) |
| Overflow and its 盈律 variants | "When reloading an empty magazine, Magazine Capacity +30 %" | always | from the first reload on |

The order matters: Abnormal Increase notes an empty reload on "enter" and casts its buff on "leave"
with `cur_clip_left` > 0, so the state ends after the refill.

Weapon traits: their branches behind the reload ran never before (no assumption either, they counted
0). Guns without mods (T5 ★1, 30 % weakspot hits, Psi Intensity 550, 60 s), the only changes of the
99 guns: DB12 - Raining Cash 1,714 → 2,806 DPS ("for every bullet consecutively loaded, final damage
+8 %, up to 10": the bonus of its reload branch), ACS12 - Netherworld 1,633 → 1,927, KVD - Icebreaker
1,509 → 1,652 ("the first weapon hit after reloading triggers Frost Vortex": one proc per reload),
R500 - Hammerhead Shark 1,323 → 1,381.

**Elemental hits.** A hit has the element of `element_type_data` (`AttackInfo.element`: 0 physics, 1
fire, 2 ice, 3 lightning, 6 explode): bullets, melee hits, Shrapnel and Bounce are physical, Power
Surge lightning, Unstable Bomber explosion. `matchAttack` compares it with `element_type` (before it
compared 0, so no element check ever held).

**Ticks of damage over time are hits**: each Burn tick is one hit (Burn's stacks add to one
coefficient; the keyword tree deals it with one `NodeAttack` per loop), each Frost Vortex trap one
hit per tick; status damage (formula 4) with the element and the keyword id, `tick: true`. The game
data say that such damage is a normal hit: `NodeAttack` (editor docs in `dcs_extend/command/
logic_tree/Effect/NodeAttack`) has `is_buff_damage` "buff damage has no hit reaction and no sound".
Whether the plain "on hit" checks of weapons and mods react to it in the game is not known: ACS12 -
Pyroclasm Starter ("On hit, 27 % chance to apply Burn", `keyword` [311, 312] negated) would apply Burn
from its own ticks (+17 % DPS), SKS - Pathfinder +11 %. **Rule (decision):** a tick matches only a
check that asks for it: an `element_type` list, `formula_attack_type` with 4, or its keyword
(`keyword` [301]). Plain "on hit" checks get the bullets as before; no gun without mods changes.

**Resonance** (sub-attributes of the suffixes Resonance and Resonant Deviant Energy, lower body and
gloves; buffs 581701000–581704000, 200 effects of the mods): the mod buff keeps its level on its
blackboard (`NodeBBSaveIntData` "level": 5 / 6 / 8 at level 5), a hit casts the stack buff, which sets
its own stack limit (`NodeSetBuffMaxStack` ← `NodeGetTargetBBIntData` of the mod buff on the holder).
The stack buffs have `multi_buff_limit` = the limit: independent copies of 1 stack each with their own
6 s (8 s), so the limit holds both ways. `BuffInst.maxStack` keeps the limit of an instance; the
effect statistics add the stacks of copies that change through the same node.

| Buff | Trigger (`NodeAttackEvent`) | Effect per stack | Limit, duration |
|---|---|---|---|
| 581701 | an elemental hit (`element_type` 1, 2, 3, 6) | Crit DMG +4 % | 5, 6 s |
| 581702 | an elemental hit, one per shot | Weakspot DMG +2 % | 6, 8 s |
| 581703 | a crit (`attack_type` 2) | Elemental DMG +1 % (4 elements) | 8, 6 s |
| 581704 | a weakspot hit (`attack_type` 1) | Elemental DMG +1 % | 8, 6 s |

Before, the root did not run (`NodeSetBuffMaxStack`, `NodeGetTargetBBIntData` unknown), the effects
were assumptions with 100 % uptime, and the static stack limit was wrong (10 for 581701: Crit DMG
+40 % on every gun; 1 for the others). The evaluator reads the limit now (`setMaxStack`: a constant
or the blackboard value of the buff it names). Numbers (60 s, T5 ★1, 30 % weakspot hits, Psi
Intensity 550, the mod alone in the bottoms; gain against the mod without these effects):

| Weapon | Resonant Deviant Energy (581701 + 581703) before → now | Resonance (581704 + 581702) before → now |
|---|---|---|
| KAM - Pioneer (Shrapnel, physical) | +2.0 % → 0 (1,694 → 1,660 DPS) | +0.5 % → 0 |
| ACS12 - Pyroclasm Starter (Burn) | +2.6 % → +1.3 % | +0.6 % → +3.0 % |
| ACS12 - Corrosion (Power Surge) | +2.6 % → +1.3 % | +0.7 % → +3.1 % |
| KV-SBR - Icy Rain (Frost Vortex) | +2.5 % → +2.6 % | +0.6 % → +4.7 % |
| DE.50 - Jaws (Unstable Bomber) | +1.8 % → +0.8 % | +0.6 % → +2.5 % |

Simulated: Crit DMG 4.9 of 5 stacks while Burn, Frost Vortex or Power Surge is on the target, Weakspot
DMG 5.9 of 6; the Elemental DMG of weakspot hits 7.9 of 8 stacks with fast guns, 2.6 with shotguns
(one hit per shot).

**Assumptions before and after** (every item alone on KAM - Pioneer, T5 ★1, 30 % weakspot hits, 10
s; mods at level 17 with their shiny effect): mods, armor parts, sets, hides and cradle 538 → 268
(armor mods 377 → 111, cradle 28 → 24); with hide sets, food, deviation traits and skills and
calibration styles 634 → 362 (deviation traits 21 → 19; the calibration styles counted from their
effect list, before their trees ran: see "Hit rate"). What was left that the fight could decide:
see "Roots in part, keyword branches, shooting and the deviation's debuffs".

Limits: the reload of the secondary weapon in the background does not exist (a switch ends the
reload); `multi_bullet_one_attack` (one hit per shot or per pellet) is not read; deviation hits are
no hit events; a tick has no weakspot and no falloff.

### Roots in part, keyword branches, shooting and the deviation's debuffs

Code: `app/src/lib/sim-tree.ts` (`analyzeBuff`: `walk`, `stateReads`, `buffIdsOf`,
`isDeviationBuff`; `linkedTree`, `LINKED_SUFFIX`, `levelVariant`, `SHOOT_STATE`;
`change_buff_checker`, `NodeAddAmmunition`), `app/src/lib/simulation.ts` (`proc`, `leaveShoot`,
`devDebuffs`), `app/src/lib/buff-effects.ts` (`evaluateLinked`),
`app/src/components/calculator/sim-calc.ts` (`blockedOf`, `procs`, `devDebuffs`),
`calibration-panel.tsx`; tests in `app/tests/partial-roots.test.ts`.

**Roots in part.** Before, a root ran only when the runtime knew every node of its trees; one unknown
node (a heal item checker, a damage node, a particle) made all its conditional effects assumptions.
Now every root runs, as the weapon traits do, and the analysis marks what the runtime cannot decide:

- a node it does not know, a value it cannot compute (a data pin of an unknown node), a reset by an
  unknown checker, a damage type or body part of a hit: the node and what follows it;
- an unknown checker (`use_heal_item_pre_effect_check`, `turret_control_checker`, water, Dream Zone
  …): it never fires; behind "any of" with a known checker the known one decides (Bastille Set (3):
  "after a reload or a heal item" runs from the reload);
- **state that only undecided paths write**: a key of the blackboard (`bb_data_checker`, a value
  read from it), a buff (`buff_checker`, `change_buff_checker`: a buff that only an undecided path
  casts, or that an unknown node gives, as the particles of `NodeCreateEngineBall`), the magazine
  above its capacity (`NodeAddAmmunition` with a value the runtime cannot compute: Overflow Style).
  A start value on the entry flow decides nothing, and a write behind a check of the same state does
  not free it. The analysis walks again until no state is new. Examples: Against All Odds ("for every
  5 % Max HP consumed", the key written behind an HP change) and Reload Rampage ("after a kill …
  until the next reload") stay assumptions; Covered Advance (its keys written by timers from the
  start) stays simulated;
- a check of a buff of a deviation skill (55xxxxxxx, e.g. Mitsuko's Guidance of Twin Butterflies):
  their trees do not run in the fight.

A check of a buff that no tree of the program casts is decided (the build does not have it: the 4-piece
bonus of Gravity Tide with 3 pieces), as before.

**A buff cast again counts as added.** `CompBuffBase.refresh_buff` (the cast of a buff that the unit
has) sends `on_buff_change` with `create` True, which `change_buff_checker` with `add_buff` reads
(constants of the scripts). Many trees compute their value there from the stacks (`NodeChangeAttr`
with `extra_level` = `buff_stack`): before, the value stayed at the first stack. Guns without mods
that change (T5 ★1, 30 % weakspot hits, Psi Intensity 550, 60 s): DBSG - Doombringer 2,604 →
3,391 DPS ("Attack +12 %, Reload Efficiency +8 %, up to 3 layers"), G17 - Hazardous Object 1,809 →
1,961, DE.50 - Wildfire 1,891 → 1,993, Critical Pulse 850 → 874. Items alone on KAM - Pioneer: Ghost
Link Set (3) (Sync up to 10 stacks), Shrapnel Smash (up to 15), Tracking Bullet (cradle, +3.3 %).
SN700 - Finale with AWS.338 - Bullseye and the Long Axe 1,396.9 → 1,413.4 (Bounty Hunter up to 5).

**Keyword branches.** Weapon mods (and some armor parts and cradle overrides) work inside the
keyword's tree: Fast Gunner (110900000) checks "buff 580901000 exists" and casts Shoot Out's stack
buff. `linkedTree` keeps of a keyword's tree (and of its sub-buffs) the branches behind a check of a
buff outside the keyword families that the entry reaches through flow and timer nodes, with the data
they read; the program holds them as a copy of the keyword buff (`<key>#linked`, its own instance at
each proc, as long as the keyword buff's data says; 0 s: a moment) and as the trees of the sub-buffs
(110900100: Precise Rush, Precision Rush). The analysis adds a linked branch to the closure of a root
whose buff it checks when the weapon procs that keyword (`procs`). A value read from a level variant
of the mod's buff (`(B + L) × 100`: 58090100500 is 580901000 at level 5) comes from the instance of
that level; another level gives 0 (the trees add the variants).

Rule for another weapon: the evaluator adds the keyword's buff to the conditions of a linked effect,
so the scenario decides it off when the weapon has no such keyword (Shoot Out on ACS12 - Pyroclasm
Starter: "Scenario: off", before an assumption at 100 % in the calculator and 50 % in the optimizer).

| Mod | Weapon | Before | Now |
|---|---|---|---|
| Shoot Out (2400017) | R500 - Hunter (Fast Gunner) | +25.1 % (20 stacks at 100 %) | +14.4 % (Ø 11.9 stacks, active 100 %) |
| Precise Rush (2400018) | R500 - Hunter | +11.2 % | +9.8 % |
| Shoot Out | KAM - Pioneer, ACS12 - Pyroclasm Starter | +22 % | 0 (off) |

Branches behind the hit events of the keyword (a custom event at each bounce, at the explosion of
Unstable Bomber, at a Frost Vortex) are linked since package 3 (see "Turrets, weapon type, hit events
…"), the Shrapnel hit event and the rounds of its triggers since Explosive Shrapnel (see "Keyword
counters of the mask mods"). Trait buffs are gates too: R500 - Memento ("When Fast
Gunner is triggered, 1 round is reloaded", 354101000 in the Fast Gunner tree) 1,463 → 2,329 DPS. MG4
- Wrath of Hades loads the secondary weapon in the same way (`NodeGetHoldItemAttr` `hand_hold_type`
1): rounds for the other gun do not go into the magazine in hand (no change, 1,485).

**Shooting** (`StateAction.SHOOT` 17): the player enters it with the first shot of a gun and stays in
it until a reload begins or the weapon is switched (continuous fire; an assumption: the game's own
end of the state between shots is not known). Rapid Shot Style ("Fire Rate +5 % after continuous
fire for 2 s") on a BAR: +8.9 % → +5.8 % DPS (active 22 %: 2 s into each magazine).

**Calibration styles** run with their weapon (see "Hit rate"); their rows show the mode and the
activity of the result now (keys `calib:<i>`, secondary weapon `calib2:<i>`).

**The deviation's debuffs.** A debuff of the automatic attack with a duration and only the condition
"after a hit of the deviation" (`deviationHit`) is simulated when the deviation has own hits: each
hit puts its change of the target's numbers on for the duration (`SimInput.devDebuffs`, the target
values of the hits after it; the static target leaves it out). Butterfly's Emissary (+50.4 %
Weakspot DMG taken, 5 s, a hit every 2 s from 1 s on): active 98 %.

**Assumptions before and after** (every item alone on KAM - Pioneer as above; the calibration styles
on a gun of their type, counted from the modes of the result): mods, armor parts, sets, hides and
cradle 268 → 224; all items 320 → 263 (weapon mods 56 → 20, sets 45 → 40, hides 27 → 25, cradle 24
→ 23, deviation skills 14 → 5, calibrations 8 → 4). On KAM - Pioneer 36 weapon mods of other keywords
are off now ("Scenario: off"); on a weapon of their own keyword 36 of 56 weapon mod effects stay
assumptions (before 56).

Limits: a buff that another root casts is not
seen by the analysis of a root (its checks count as decided); the shoot state has no pauses; the
deviation's own hits are no hit events for the trees.

### Turrets, weapon type, hit events and other decided conditions (package 3)

Code: `app/src/lib/buff-effects.ts` (`facility`, `ownStaticValue`, `airDistParams`),
`app/src/lib/sim-tree.ts` (`hold_item_check`, `summer_checker`, `DEVIATION_SUMMON`,
`KEYWORD_HIT_EVENTS`, `linkedTree`), `app/src/lib/simulation.ts` (`proc`, `bucketDeltas`),
`app/src/lib/scenario.ts` (`airDistStacks`), `app/src/lib/armor.ts` (`withoutBonus`),
`cond-labels.ts`; tests in `app/tests/package3.test.ts`.

**Turret Enhancement** ("Facilities DMG +10 %", core effect of 11 glove mods; the shiny effect
589838000 "+2 %"): the tree casts its buff (589520100) on `NodeGetHolderTurretUid`, the turret that
the player controls, while the player is on it (`turret_control_checker`). The evaluator took that
target as the holder: Attack +10 % of the player, an assumption at 100 % in the calculator (KAM -
Pioneer with the mod: −10.7 % DPS now). A cast on the turret makes the effects text only
(`AttrEffect.facility`, "applies to turrets and facilities", German "gilt für Geschütztürme und
Anlagen"); they never reach a bucket of the player, also not in the optimizer. Other casts on other
units (all trees, `target_uid` of `NodeCastBuffToTarget`): only these two buffs use the turret; the
Snow Panther Set's sentries ("sentry turrets deal +50 % more DMG") are on the target side and text
only already; Breaker Style's "Building DMG" is outside the model.

**The weapon in hand** (`hold_item_check`: `hold_type` 1 a gun with `weapon_type` = `hold_sub_type`,
2 a melee weapon; `check_negate`): decided by the runtime with the weapon in hand (a switch
re-checks it). Heavy Weapon Mastery and Automatic Weapon Enhancement (cradle: "+15 % / +20 % when
holding …") are simulated now (the same numbers; with a secondary weapon of another type only while
the right gun is in hand).

**Viper Mask** ("Unstable Bomber's range +50 %. For every 2 % range bonus, coefficient +1 %"):
`NodeRelateAttrChange` with the mask's own range as the source. Before an assumption with the cap
(+200 %: DE.50 - Jaws +42.1 % DPS); now a static +25 % (`ownStaticValue`: the source that the same
tree gives without a condition; DE.50 - Jaws +5.3 %). More range from other items is not counted.

**Gravity Tide Set (3) in the average model**: `airDistParams` reads the metres per stack
(`NodeSetAirDistParam` 5 m) and the seconds per lost stack (the loop of the degrading dispel, 5 s)
into the condition; `airDistStacks` gives the mean stacks of a fight of 60 s from 0 (a stack every
5 m at the time in the air × 3.75 m/s, one lost every 5 s, at most 12; rounded). KAM - Pioneer, T5
★1, 30 % weakspot hits (average model / simulation): 25 % in the air 2,399 → 1,760 / 1,761, 50 %
2,399 → 1,898 / 1,919, 100 % 2,399 → 2,071 / 2,073. The 4-piece "+15 % above 8 stacks" checks the
buff of the 4-piece bonus: with 3 pieces it is text only now (`withoutBonus`: a check of the buff of
a bonus that the pieces do not reach); with 4 pieces it stays an assumption × (share > 0).

**Hit events of the keywords**: the keyword's buff gets an event from its hits ("hit_blast": the
Unstable Bomber explodes, "hit_proj": a Bounce hit, "hit_frost": a Frost Vortex). The simulation sends
it at the proc (Bounce: at each of its hits) to the linked copy, which is on the player now (the
branches check the player's buffs on their holder). Weapon mods on a weapon of their keyword:

| Mod | Weapon | Before (assumption) | Now |
|---|---|---|---|
| Super Charged | DE.50 - Jaws | +6.5 % | +4.3 % (Ø 5.5 of 6 stacks) |
| Cryo Blast | KV-SBR - Icy Rain | +6.7 % | +4.4 % (Ø 3.1 of 5, active 85 %) |
| Boomerang Bullet | MPS5 - Blue Tiger | +2.7 % | +2.7 % (Ø 9.9 of 10) |

In a linked tree a check of a buff keeps the branch where it holds, and inside a kept branch every
branch (Cryo Blast: "without Snowline Elite Vest" is the other branch of the vest's check).

Since Explosive Shrapnel the hit event of a proc reaches only the copy of the keyword buff of that proc
(`TreeRuntime.emitHit`; the copies of earlier procs live on, Bounce 2 s): before, every live copy heard
it, and a stack buff got one stack per copy. Ø stacks now: Super Charged 3.7 (before 5.5), Cryo Blast
1.6 (3.1), Boomerang Bullet 9.9 (10.0); the DPS of the three builds above is the same (Super Charged and
Cryo Blast change no DPS of these guns with or without the fix: open).

**Deviation present** (`summer_checker` with `summer_entity_type` 4): the build's combat deviation
(`SimInput.summons`). Deviation Master (cradle 4006, 4023: "while a Deviation is present, DMG against
bosses and elites +50 %"): simulated; without a deviation in the build off (KAM - Pioneer −33.3 %
against the training dummy). With the target's class not set, the fight took the sum of the class
bonuses (+150 %); `bucketDeltas` now takes the highest one, as `sumBuckets` does.

**Not done**: the target's shield (Shield Breaker) needs a value of the target section; energy, sanity
and carry weight (hides, food, Raid Set) need values of the scenario; Shatter Them All scales with the
hit parts of the keyword model (Multi-Bounce and Bounce Rampage: see "Own hits of the trees"). The weapon traits' branches behind undecided checks ("silent zeros": 15 guns, 4 melee
weapons) show as "undecided, not counted" in the weapon features (see "Weapon features in the
calculator"); their numbers stay (0).

**Assumptions before and after** (every item alone on KAM - Pioneer as above): mods, armor parts,
sets, hides and cradle 224 → 191 (armor mods 111 → 89: Turret Enhancement; armor parts 5 → 4: Viper
Mask; cradle 23 → 13: Deviation Master, the weapon-type overrides); all items 263 → 230. Weapon mods
on a weapon of their own keyword: 36 → 20 of 56 (left: Shatter Them All, Shield Breaker,
Multi-Bounce, Bounce Rampage). No gun without mods changes.

### Weapon traits that ran in part (package A)

Code: `app/src/lib/sim-tree.ts` (`HIT_TASKS`, `keywordCopyOf`, `KEYWORD_AREA_STATE`, `absentBuffs`,
`deadPort`, `vecLenKnown`, `boxCamp`, `analyzeBuff`, `TreeRuntime`), `app/src/lib/simulation.ts`
(`trapKeyword`), `app/src/lib/buff-effects.ts` (`selfStatusTraits`, condition `selfStatus`),
`app/src/lib/scenario.ts` (axis `selfStatus`), `sim-calc.ts` (`classifyOne`), `cond-labels.ts`
(`selfStatusOffNoter`), `armor-panel.tsx`; tests in `app/tests/partial-traits.test.ts`.

A trait is "Partly simulated" (`sim-calc.ts` `statusOf`) when `analyzeBuff` finds a node the runtime
does not know, an unknown checker or property (`blockedOf`). Before this package (main a501724) 34 of
59 guns and 12 of 19 melee weapons were partial; now **18 guns** and 12 melee weapons (their own
damage nodes: package B). The causes that are done:

| Cause | Nodes | Guns | What the simulation does now |
|---|---|---|---|
| Enhanced hit event | `NodeAttackEventPro` (`merge_attack_checker`) | SOCR - The Last Valor | a hit event with the counts of the attack's hits (`damage_amount` 1, `crit_attack_cnt`, `weak_attack_cnt`, `nml_attack_cnt`; one attack per shot) |
| Copy of a keyword buff | cast of 110130000 ("keyword effect") | MG4 - Conflicting Memories | a buff of the keyword's family with its tags and sub-tags and nearly the same tree (`COPY_SIMILARITY` 0.8 of the node types) is the keyword: its cast is a proc |
| Fortress Warfare area | `NodeBuffCreateTrap` with 110600000 | DB12 - Raining Cash, S870 - Sandstorm, FP9 - Additional Rules, M416 - Autumn Equinox, AWS.338 - Black Panther, MGL | a proc of the weapon (as the Long Axe's area); the area's state 110600100 (tag 305) on the player for the keyword's duration |
| Branches of other items | anything behind a check that a buff exists which no tree of the program has | R500 - Memento, MG4 - Wrath Of Hades (Fast Pursuit's branch in the Fast Gunner tree), ACS12 - Corrosion, SOCR - Outsider (Magnetic Moment Top's pull in the Power Surge buff 110305000), parts of others | not followed by the analysis; the runtime never ran them either (no DPS change) |
| Value and cosmetic nodes | `NodeCalcVecLen`, `NodeRandomNumber`, `NodeBreakHitInfo`, `NodeGetTargetBBIdData`, `NodeHeatSourceActive`, `NodeSetupDisability`, `NodeAttack` on the player, `NodeAttackBox` | DBSG - Doombringer, DE.50 - Jaws, KV-SBR - Little Jaws, Flamethrower, Dual Fury, DE.50 - Wildfire | distance of a hit to the holder (the scenario's), the mean of a random position, the unit of a box's hit, the keyword's victim ("hit_id"); temperature and freezing skipped; HP loss of the player skipped (fixed HP) |

**The box of one target** (`NodeAttackBox`, `label_camp_rule` 0: the attacker's enemies): the fight
has one target, which is in every box on a hit position or on the target, and in a box on the player
within its size at the scenario's distance; "process" runs once with its `hit_info`, "hit" once
(`len_hit_list` 1), else "miss". An assumption: in the game the box may hit more units (Memory Storm,
the spread of The Bull's Eye). Boxes of other camps stay unknown nodes.

**Branches of other items** (`absentBuffs`): a buff that no tree of the program casts, that no unknown
node gives (a particle, `buffIdsOf`), outside the keyword families and not of a deviation skill. With
the item in the fight (its buff in the program) the branch counts again (Corrosion with Magnetic
Moment Top's buff: `NodeAttackBox` of camp 4, partial).

**Assumptions** (also in docs/in-game-checks.md): the player stays in the Fortress Warfare area, and
its state lasts the keyword's 5.11 s, not the trap's `duration` (10 s for Raining Cash, Autumn
Equinox, Additional Rules, Black Panther and the Long Axe; 20 s for Sandstorm; MGL: 1 s with
`duration_with_buff`); `NodeAttackEventPro` merges the pellets of a shot into one attack.

Guns without mods (T5 ★1, 30 % weakspot hits, Psi Intensity 550, 60 s, expected values), the only
changes of the 99 guns:

| Gun | Before → now (DPS) | Why |
|---|---|---|
| SOCR - The Last Valor | 1,611 → 2,008 (+24.6 %) | Shrapnel every 4 hits (before never), 81 procs in 306 shots |
| MG4 - Conflicting Memories | 1,592 → 2,246 (+41.1 %) | Shrapnel every 6 hits (before never), 77 procs in 450 shots |
| MGL | 905 → 1,484 (+64.0 %) | Fortress Warfare after 6 hits, "refill 1 grenade every 1 s" in the area |
| DB12 - Raining Cash | 2,858 → 3,410 (+19.3 %) | Fortress Warfare after a reload (CD 10 s): Crit Rate +30 % active 34 % |
| FP9 - Additional Rules | 1,889 → 2,093 (+10.8 %) | Fortress Warfare on hit (CD 10 s), Crit Rate +15 % |
| M416 - Autumn Equinox | 1,781 → 1,872 (+5.1 %) | Fortress Warfare after 7 hits (CD 15 s) |
| KVD - Boom! Boom! | 2,632 → 2,676 (+1.7 %) | the explosion's box applies Burn (its damage: package B) |

DBSG - Doombringer: 16 → 44 procs of The Bull's Eye within 8 m, the same DPS (its uptime was full).
With the Long Axe as melee weapon: KAM - Pioneer the same (1,774), DB12 - Raining Cash 3,791 → 4,015.
Item effects (every item alone on KAM - Pioneer): no mode changes but Drifter Gauntlets (below).

**A status on the player** (condition `selfStatus`): `debuff_type_checker` on the holder (its buffs
with the tag `debuff_type`, 301 Burn). The runtime follows the tags of the player's buffs. Of the
calculator's items only Drifter Gauntlets ("When you are affected by Burn, gain Weapon DMG +15 % and
Crit Rate +15 %", buff 364003000, 2 effects) checks it; the other 13 trees with the checker belong
to no item (dungeon and monster buffs, debuff types 151, 161, 162, 171). The only item that puts a
status on the player is a weapon trait: Dual Fury's Burn state 353202100 (tag 301, "continuously
losing HP, Attack +20 %, Vulnerability +10 %, lasting 8 s"; 6 s in the data), cast on the holder (`selfStatusTraits`: casts on
the holder of buffs outside the keyword families with a status tag, of all traits). Enemies can burn
the player in the game, but the target of the calculator does not attack: no source.

- With Dual Fury in hand: simulated from the Burn state (active 95 %; Dual Fury 3,663 → 4,321 DPS
  with the gauntlets).
- Without a source: off by the scenario (`scenarioRule` share 0, also where the root runs), the row
  says "off: needs Burn on you; no source in the build". Before an assumption at 100 % (KAM - Pioneer
  with the gauntlets 1,982 → 1,660 DPS, the gloves' own stats only).
- The weapon in hand decides (`Scenario.traits`): Dual Fury as the secondary weapon does not count
  (a limit).

### Own hits of the trees (package B)

Code: `app/src/lib/sim-tree.ts` (`OwnHit`, `HitSource`, `AttackInfo.source`, `matchAttack`,
`ownSubTree`, `customFormula`, `TreeRuntime`: `NodeAttack`, `NodeMonsterMissile`,
`NodeSpellFieldMissile`, `NodeGetTargetSnapshot`, `NodeGetSnapshotProperty`, `NodeCustomCalculate`),
`app/src/lib/simulation.ts` (`ownHit`, `playerStat`, `SourceSplit.tree`, `treeHits`),
`app/src/lib/damage.ts` (`DeviationHitInput.attack`, `.keyword`), the source "Effect hits" in
`sim-result.tsx`, `compare-dialog.tsx`, `optimizer-dialog.tsx` and the replay; tests in
`app/tests/tree-hits.test.ts`.

**`NodeAttack`** (the editor docs: a hit with `attack_value`, `formula_attack_type`, `element_type`,
`keyword`, `is_keyword_damage`): on the target the runtime asks the host for an own hit
(`RuntimeHost.ownHit`); on the player (Dual Fury's Burn state) or on the object of a kill nothing.
The host computes it with the damage formula as a hit of a deviation skill (`computeDamage` with
`deviation`, the attack value itself): the build's and the trees' values of this moment, the bonuses of
its attack type (2 Weapon DMG, 4 Status DMG) and element; the keyword's bonuses when it is keyword
damage of the weapon's keyword (Cosmic Visitor's Ice Spear: Frost Vortex 303). No weakspot; a crit only
where the formula allows one (the crit rate of the attack type). The attack values come from the trees:
`skill_power` and `attack` of the player are Psi Intensity and Attack of the damage input of this
moment (`playerStat`), also through snapshots (`NodeGetTargetSnapshot`, `NodeGetSnapshotProperty`,
`NodeGetTargetInfo`'s snapshot: the values of the moment of the hit, no stored snapshot).

**The hit source** (`AttackInfo.source`: "weapon", "keyword", "status", "tree", "deviation"): an own hit
is a hit event with the source "tree". As a tick it matches only checks that ask for its element,
status damage or keyword, never the plain "on hit" checks of weapons and mods (Pyroclasm's Burn,
Shrapnel on hit), and it has no weapon item (`AttackInfo.weaponNo` null, as a deviation skill's hit):
the item check (`check_weapon_no`) and the bullet source check (`bullet_hit_source`) fail. Its damage counts as "Effect hits" (`SourceSplit.tree`,
`SimResult.treeHits`).

**Sub-buffs of a keyword with an own hit** (`ownSubTree`): a sub-buff of a keyword family that an item's
tree casts (not the keyword's own logic) runs as a whole when it deals an own hit (R500 - Hammerhead
Shark: 110300400, 150 % Psi Intensity Shock DMG on the main target) or changes nothing (a picture:
110300100); `life_time` 0 is an instant buff there (a moment), so every cast deals its hit. The
others stay keyword logic (the damage model has them: no double count).

**Missiles and fields** (one target): `NodeMonsterMissile` (a homing missile: Cosmic Visitor's Ice
Spear, QBJ97's missiles) arrives after the scenario's distance ÷ `bullet_speed` (at most
`max_fly_time`) and hits the target ("trigger" at its position; an assumption: it never misses;
`missile_count` missiles); `NodeSpellFieldMissile` that follows a unit (`follow_target_uid`: Critical
Pulse) hits it at once and every `collision_check_interval` s while `max_fly_time` lasts (0.5 s for 3 s:
6 hits); a field at a position stays unknown (Abyss Glance's field at the Frost Vortex).
`NodeCustomCalculate` runs its formula (`customFormula`: numbers, its float params and pins, + − × ÷,
brackets, min, max, abs, floor, ceil, sqrt, pow; never as code): QBJ97's missile chance
8 + 8 × t² ÷ (t² + 30) after t s of fire, the missile's 500 % Psi Intensity.

Guns without mods (T5 ★1, 30 % weakspot hits, Psi Intensity 550, 60 s, expected values), the only
changes of the 99 guns:

| Gun | Before → now (DPS) | Own hits |
|---|---|---|
| R500 - Hammerhead Shark | 1,589 → 3,128 (+96.9 %) | 79 × 150 % Psi Intensity (Shock) on the target with Power Surge; more Shock hits load more rounds |
| MPS7 - Outer Space | 3,000 → 5,330 (+77.7 %) | a lightning of 500 % Psi Intensity after 12 hits on a target with Power Surge |
| PDW90 - Holographic Resonance | 1,708 → 2,858 (+67.3 %) | 800 % Attack (Weapon DMG) every 11 hits |
| KVD - Boom! Boom! | 3,077 → 4,064 (+32.1 %) | an explosion of 300 % Psi Intensity (Blaze) at most every 2 s |
| SOCR - Cosmic Visitor | 3,064 → 3,887 (+26.9 %) | an Ice Spear (130 % Frost Vortex DMG) every 5 hits; the 2 spears of each Frost Vortex: not yet |
| QBJ97 - Firey Trees and Silver Flowers | 2,246 → 6,083 (+170.8 %) | 62 missiles of 500 % Psi Intensity (Unstable Bomber DMG) in 473 shots |

Melee weapons (in a loadout with KAM - Pioneer): Broken Bottle +0.7 % (Tearer in the fight); the Blunt
DMG of the heavy attacks and the other melee hits are before the fight (not in the DPS). Partial weapon
traits: guns 18 → 14, melee weapons 12 → 3.

**Snapshot values of the weapon mods**: Multi-Bounce ("Bounce DMG +7.5 % per Bounce part", up to 6)
and Bounce Rampage ("+15 % per Bounce target", up to 3) read the player's attributes
`tag_bullet_reflect_part_proj` (init 2) and `tag_bullet_reflect_num_proj` (init 1): simulated now
(before an assumption at 100 %). On the Bounce guns (mod at level 17; without the mod / before / now):

| Gun | Multi-Bounce | Bounce Rampage |
|---|---|---|
| MPS5 - Blue Tiger | 1,695 / 2,116 / 2,064 (2 parts) | 2,116 / 2,064 (1 target) |
| MPS5 - Kumawink | 2,443 / 3,273 / 3,049 (2) | 3,273 / 3,273 (3) |
| HAMR - Brahminy | 1,976 / 2,570 / 2,491 (4) | 2,570 / 2,411 (1) |
| MG4 - Mr. Squid | 1,813 / 2,217 / 2,202 (2) | 2,217 / 2,202 (1) |
| Compound Bow - The Burden of Betrayal | 753 / 956 / 902 (3) | 956 / 956 (3) |

Item effects (every item alone on KAM - Pioneer): assumptions 189 → 179 (Multi-Bounce and Bounce
Rampage, 5 variants each); no other mode changes.

**Still partial** (14 guns, 3 melee weapons): particles to pick up (`NodeCreateEngineBall`: Pyroclasm
Starter, Pathfinder, Critical Pulse; the damage type of Dragon's Breath), the targets in view
(`NodeViewTargetCheckTask` and its lists: the 2 Ice Spears of each Frost Vortex of Cosmic Visitor),
summons and zones (Silent Anabasis's Ice Crystals, Electron Cloud's orbs), a field at a position (Abyss
Glance), other units around (`NodeGetAoiEntity`: Hammerhead's 80 % on other targets, Stun Baton),
mechanics outside the trees (Hazardous Object's throw, Primal Rage's HP and reserve rounds), states and
character values (Black Panther's aiming, the bow's charge, the Masamune's durability, Scourge's heal
items), the deviation (Additional Rules), `NodeRelateAttrChange` (Gulped Lore).

### Keyword counters of the mask mods (Explosive Shrapnel)

Code: `app/src/components/calculator/mod-view.ts` (`slotView`: the keyword host),
`app/src/lib/sim-tree.ts` (`KEYWORD_HIT_EVENTS`, `linkPorts`, `roundsOnly`, `LinkedTree.whole`,
`itemSubTree`, `TreeRuntime.emitHit`, `beginRounds` / `hitRound` / `endRounds`),
`app/src/lib/simulation.ts` (`proc`: the rounds and the Blast Shrapnel, `KEYWORD_CRIT_RATE_ATTR`,
`inputWith`: the crit rate set, `SimResult.blastHits` / `blastDamage`), `app/src/lib/sim-log.ts`
(`LogHit.blast`), `replay-rows.ts`; tests in `app/tests/explosive-shrapnel.test.ts`.

**The mod.** Explosive Shrapnel is a mask mod (`apply_range` 2206) of the Shrapnel family (`genre_lib`
312): 2400086 ⟨General⟩, 2400187 ⟨Violent⟩, 2400288 ⟨Precision⟩, 2400389 ⟨Shrapnel⟩, 2400490 ⟨Survival⟩,
shiny 241xxxx ("Shrapnel DMG +2 %"). Core effect `mod_entry_data` 9613 → buff 589613000 ("The 20th
Shrapnel is explosive and deals +{1}% DMG as a critical hit"; internal text "第20次触发的碎弹为炸裂碎弹，
碎弹伤害系数+{1}%，必定暴击": the 20th *triggered* Shrapnel, Shrapnel DMG *coefficient* +{1} %, always a
crit; levels 1–5: 60 / 120 / 180 / 240 / 300). The item text: "Every 20th shard of Shrapnel becomes a
Blast Shrapnel, enjoys a DMG boost, and is guaranteed to Crit" (German "Sprenger-Splitter").

**The logic tree.**

| Tree | Nodes | What they do |
|---|---|---|
| 589613000 (level variant 58961300500) | `NodeBBSaveFloatData` `boom_rate` ← 300 | only a value on the mod's blackboard |
| 110100000 (Shrapnel) | `NodeCustomEvent` "hit_shrap" → `NodeCreateHitInfoEx` (`repeat_times` = `keyword_proc_time_shrap`, `select_count` = `tag_bullet_body_type_num_shrap`); port "repeat" → `buff_checker` 589613000 on the caster → `NodeGetTargetBuffStack` 110120000 = 20 ? `NodeDispelBuff` 110120000; then `NodeCastBuffToTarget` 110120000 on the caster; port "hit" → `NodeAttack` (the Shrapnel damage) | the counter: one cast per **round** |
| 110120000 (counter on the player; `buff_max_stack` 20, `life_time` 60 s, `refresh_buff_stack` 1) | `change_buff_checker` (each cast) → `buff_stack_checker` = 20 → `NodeLimitAttr` `keyword_proc_crit_rate_add_rate_shrap` 1, `NodeChangeAttrInputValue` `skill_dam_base_dam_shrap` `value_type` 2 ← `boom_rate` of 589613000, `NodeAttackEvent` (keyword 312) → `NodeDispelBuff` itself; a check "589613000 is gone" → dispel itself | at 20 stacks: the next Shrapnel hit with +300 % base and a set crit rate bonus, then the counter ends |

The editor docs of `NodeCreateHitInfoEx`: "the server repeats `repeat_times` times; each round first
outputs the repeat port once, then the hits of the round". So the counter counts the **triggers**
(`keyword_proc_time_shrap`: the Cage Helmet's +1, the Finale's Reverb triggers), not the hit parts.
The hit parts of a round (Reverb, the 4 or 5 parts of the Finale) do not count. The first hit of the
20th round is the Blast Shrapnel: its hit event ends the counter, the other parts of that round are
normal hits (assumption, see "Assumptions").

**Why it was text only.** Three gaps:

1. The keyword host (the keyword tree's branches behind a check of the mod's buff,
   `BuffEvaluator.evaluateLinked`) was only given to the weapon slot. The mask mods with a keyword
   family had no effect at all ("text"), so their root did not run in the simulation either.
2. The simulation never sent the Shrapnel hit event "hit_shrap", and `NodeCreateHitInfoEx` was not on
   the path of a linked branch (`LINK_PATH`): the branch behind 122 was not linked.
3. The counter 110120000 is a sub-buff of the keyword family: those only ran their own linked branches
   ("keyword logic", `keywordSub`), not their changes.

**In the calculator now.**

- Every mod with a keyword family (`genre_lib`) gets the keyword host, also in the armor slots
  (18 mask mods). The core effect is "Shrapnel base +300 % · keyword trigger · buff active · counter at
  20" (`buff_stack_checker` EQUAL n ≥ 2 on the buff itself: condition "counter" with the number).
- "hit_shrap" is a hit event of Shrapnel (`KEYWORD_HIT_EVENTS`); the linked path follows only the port
  "repeat" of `NodeCreateHitInfoEx` (its port "hit" is the keyword's own damage). At a proc of a hit
  keyword the simulation opens the rounds (`beginRounds`), sends the hit event, and before the hits of
  each trigger runs the port "repeat" of the waiting nodes once (`hitRound`); `endRounds` after the
  proc. A node waits once per proc: the trait's own `NodeTriggerCustomEvent` "hit_shrap" after its cast
  (KAM - Pioneer, 352401000) is the same event and opens no new round.
- A sub-buff of a keyword that a linked branch casts behind the check of an item's buff, and whose
  tree checks that buff or reads its blackboard (`itemSubTree`), runs as a whole (the item's
  mechanic). With the game data (svn 2464723) only 110120000 (and 110710000, see below).
- The hit event of a proc goes to the copy of the keyword buff of that proc only (`emitHit`), and the
  copies do not hear a trait's own hit event: in the first version the counter of KAM - Pioneer got 2
  to 6 stacks per trigger (the live copies of 2 s and the trait's event). The same fix changes the Ø
  stacks of Super Charged, Cryo Blast and Boomerang Bullet (see "Turrets, weapon type, hit events …").
- `NodeLimitAttr` on a keyword's crit rate bonus sets it (see "Hit parts and caps"): with the bonus 1
  the keyword's crit rate is `crit_rate + 1` ≥ 100 % (formula: `crit_rate + crit_enable ×
  keyword_proc_crit_rate_add_rate`).
- The init value of an attribute that a `NodeChangeAttrInputValue` changes is in the program now
  (`attrInit`): a percent of a keyword's base needs it (before: +300 % of 0).
- The Blast Shrapnel is the hit while a tree sets the keyword's crit rate (`KEYWORD_CRIT_RATE_ATTR`):
  it takes the values of that moment (base and crit), the other hits keep the values of the proc's
  start. Its damage is in the keyword or extra hits of the split; `SimResult.blastHits` and
  `blastDamage` count it; the replay shows it as "Blast Shrapnel" (`LogHit.blast`, its own event).
- The effect row is simulated and event-bound (life 0 s): "Activations: n", n = the Blast Shrapnels.
  The optimizer rates it with the simulation (no own setting).
- The condition "counter at n" (`counterAt` in `buff-effects.ts`): a check "exactly n stacks" (n ≥ 2)
  of the buff itself whose branch waits for the next hit and removes the buff. Of all mods only Explosive
  Shrapnel has it. The static values (the average model, the keyword's line in the weapon features)
  count such an effect with the default uptime 1 / n (`counterShare`): Shrapnel base +15 % on average
  (KAM - Pioneer: "Hit 75 % of Attack" instead of 360 % with the default uptime 100 %).
- The replay names a buff without `buff_name` by a short description without numbers (at most 32
  characters): the counter is "Shrapnel Trigger Count" / "Auslösezahl von Splitter".

**+300 %: which bucket.** `NodeChangeAttrInputValue` with `value_type` 2 is a percent of the attribute's
`init_val`: `skill_dam_base_dam_shrap` 0.6 + 0.6 × 300 % = 2.4 (× 4). It is the Shrapnel base
multiplier (the `attack × base` of the hit), additive with other percent changes of the base (the
Gas-tight Helmet's +150 %: 0.6 × (1 + 1.5 + 3)) and with absolute changes; no bucket of its own, no
Final DMG. Weapon DMG, Shrapnel DMG, crit DMG, weakspot DMG and vulnerability multiply it as every
Shrapnel hit: the crit DMG makes it bigger (the crit is always on).

**Reset.** The counter is a buff on the player with 60 s life (each cast restarts it) and no
`destroy_condition_list`; nothing in its tree reacts to a reload or a weapon switch. So it goes on over
reloads and switches (a Shrapnel secondary weapon counts into the same counter); only 60 s without a
Shrapnel trigger or a mask without the mod end it.

**Numbers** (T5 ★1, 30 % weakspot hits, mod at level 17, 60 s, expected values; "before" = the mod with
its core effect as text, i.e. only its sub-attributes):

| Gun | without the mod | before | now | Blast Shrapnels |
|---|---|---|---|---|
| KAM - Pioneer (⟨General⟩) | 1,909.5 | 2,294.6 | 2,380.1 (+3.7 %) | 5 of 118 triggers, 1,286 damage each (a normal Shrapnel hit Ø 260) |
| SN700 - Finale (⟨General⟩) | 1,678.2 | 2,249.5 | 2,318.6 (+3.1 %) | 1 (about 34 triggers: Reverb), 5,201 damage |
| SN700 - Finale (⟨Violent⟩) | 1,678.2 | 2,252.2 | 2,330.1 (+3.5 %) | 1 |

**The other keyword mask mods** (the same host; every mod on a gun of its keyword, before → now):

| Mod (core buff) | Before | Now | Cause |
|---|---|---|---|
| Precision Bounce (589614000, "after 6 Bounce triggers the next bullet's Bounce coefficient +125 %") | text, MPS5 - Blue Tiger 2,037 | simulated, 2,151 (34 activations in 102 Bounce hits) | the same (host); counter 589614100 in the Bounce tree |
| Most Wanted (589625000, "each mark: Attack +5 %, 3 stacks, 8 s") | text, DE.50 - Wildfire 2,269 | assumption at 100 %, 2,722 | the host; the branch is behind a `NodeChecker` "the mark is added again" (node 55 of 110500000), which the linked path does not follow (a task, not flow): open |
| Thunderclap (589618000, "after 20 Power Surges the next weapon hit calls a thunder") | text | text | its own counter of the keyword event 1003001, which the simulation does not send (only 100n000) |
| Delayed Blast (589628000, "+25 % per 4 hits on the bomb before it explodes") | text | text | the bomb is a hit at once in the model (no hits on it) |
| Frost Construct, Pinpoint Strike, First Electrocution, Frostwave Wither, Break Bounce | text | text | other mechanics (summons, a target without a status, a course, the target's HP) |

Precision Bounce counts 2 stacks per Bounce hit in the simulation (the cast adds a stack and the tree
adds `keyword_proc_time_proj`), so the +125 % comes after 3 hits, not 6. The buff 589614100 has
`refresh_buff_stack` 0: probably a cast of a buff that the player has does not add a stack in the game
(Explosive Shrapnel's counter has 1). The runtime adds a stack at each cast for all buffs (299 buffs with
`refresh_buff_stack` 0 and more than 1 stack): open (docs/in-game-checks.md). The Bounce copies
110700001 / 110700006 have a counter like Explosive Shrapnel's (110710000, Precision Bounce: 6 stacks,
`keyword_proc_crit_rate_add_rate_proj` 1); it runs as a whole there too.

**Assumptions** (also in docs/in-game-checks.md): only the first hit of the 20th trigger explodes (the
text: "every 20th shard"; the counter's attack event ends it at the first Shrapnel hit, if the game sends
the hit events of a round between its hits); the same-part merge of the hits
(`merge_same_part_threshold`, `ENABLE_SHRAP_HIT_MERGE`) is ignored; the counter goes on over reloads and
weapon switches.

### Target and status

The simulation takes the target of the build (see "Target"): reduction and resistances are in
every hit. The status of the weapon's keyword lasts from a proc for its duration; while it
lasts, `vs.<status>` counts for the hits (the damage values are recomputed when the status
starts or ends). Statuses of the target section count all the time. `SimResult.statusShare`:
the share of the fight with each status.

### Performance

A run of 60 s takes a few milliseconds (Finale: about 5 ms in Node); the search for the best plan
of the switches 50–200 ms, random runs up to seconds. All of it runs in the calculation worker
(next section); the main thread only sends the build.

### Main thread and worker

Code: `app/src/lib/calc-jobs.ts` (requests and jobs, pure), `app/src/components/calculator/`
`calc-engine.ts` (game data and jobs of the worker), `calc.worker.ts`, `calc-client.ts` (the page's
side), `calc-status.tsx` (the label in the result panel); tests in `app/tests/calc-jobs.test.ts`.

- One long-lived worker per page. It makes the game context itself (`data.ts` works in a worker),
  from the precomputed game context of the build or of IndexedDB (`calc-source.ts`, `calc-pack.ts`; see
  [development guide, "Main thread and worker"](development.md#main-thread-and-worker)): weapons, melee
  weapons, keywords with the formula, mods, armor, cradle and, on demand, the logic trees (the chunks
  of the build's items before a job). The page sends `init` with a stamp of the active version (fingerprint and date
  of the extraction) and the language; a new stamp makes the worker drop its decoded data and read
  it again (a game update, another version, a new extraction).
- The page sends only the build (settings and ids, as JSON) with a channel ("main": the build on
  screen, "b": build B of the comparison, "a": build A of the comparison dialog) and a running
  number. An older request of a channel is answered "stale" at once; a late answer to it is
  dropped.
- The worker keeps the newest job per channel and runs one at a time, "main" first. The
  simulation runs step by step (`simulateSteps`: a generator that yields after each plan of the
  search and each run); at each step the job reports its progress (at most every 40 ms) and, at
  least every 12 ms, gives the event loop a turn: then a newer job of the same channel stops it,
  and a job of a channel with a higher priority stops it and runs first (the stopped one runs
  again after it).
- The last 24 simulations stay in the worker by build: back to an earlier setting answers at once.
- An error of a job (for example a table that cannot be decoded) is a message in the result
  panel; the inputs keep working, and the next input tries again. A crashed worker is replaced on
  the next request.
- On the main thread stay what the inputs need at once and is cheap: the panels' views (texts,
  effects, controls), the trait text, and `computeBuild` of the build on screen (base values,
  damage per hit, magazine: about 0.2 ms in Node). A store change re-renders the inputs at once; the
  request leaves 60 ms after the last change (a slider or fast typing sends one job). The result
  panel shows "Calculating …" with the progress and dims the numbers of the simulation (also the
  "Simulated · Ø stacks" of the effect rows and the plan of the switches) after 150 ms, so a fast
  answer does not flicker. The build is written to `localStorage` after a pause of 250 ms, in an
  idle moment.

Measured in the production build (Chrome, `app/tests/browser/calc-perf.js`; SN700 - Finale with a
weapon mod, five armor parts, AWS.338 - Bullseye and the Long Axe, automatic plan, B = KAM -
Pioneer):

| Input | before: answer / long tasks | worker: answer / long tasks | worker: new result |
|---|---|---|---|
| tier, stars, target preset | 265–300 ms / 1 × 130–160 ms | 15–25 ms / none | 210–225 ms (60 ms pause + search) |
| mod level, effect switch | 510–525 ms / 2 × 130 ms | 20–30 ms / none | 210–215 ms |
| uptime slider (8 steps, 30 ms apart) | about 280 ms per step / 8 × 140 ms | about 20 ms per step / none | 440–560 ms after the first step |
| secondary weapon off / on | 185 / 290 ms / 0–1 × 140 ms | about 20 ms / none | 75–115 ms |
| weapon change | 44 ms / 2 × 65–135 ms | 40–45 ms / none | about 140 ms |

"Answer": from the input to the first frame that shows it (the mark, the value). Before, a Qwik
task awaited the 120 ms pause and the simulation, which held back the render of the input itself.
Back to the setting before takes about 75 ms (the worker's cache).

### Modes

- Expected values (default): chances use a low-discrepancy sequence per random source
  (u = frac(offset + n·φ)): the share equals the chance, evenly spread, the same every time.
  The damage of a hit is its expected value (crit rate, weakspot share). Reproducible.
- Random (Monte Carlo): every hit, weakspot, crit and chance is drawn (seeded mulberry32),
  N runs give mean, standard deviation, min and max. The result panel shows the runs done.

### Assumptions and open points

- Without an enemy of the game data (see "Enemies") a training dummy: one target that does not die (no kill events except the ice cubes of the melee
  kill switch), no character states
  (aiming, airborne) except one weapon switch at the start, the player's HP of the combat
  scenario (fixed), full stamina / sanity, no shield, no diseases. Effects behind these are
  assumptions with the user's uptime (airborne, height and hits from behind: the share of the
  scenario; stamina and shield: decided by the scenario, see "Combat scenario").
- Without a secondary or melee weapon the weapon switch at the start is the only one: Weapon
  Symphony stays at its end value (+4 % / +10 %) after 6 s. With them the simulation switches
  weapons as the plan says (see "Weapon swap").
- The evenly spread outcomes of the expected mode are not the mean of random fights when an
  effect needs several triggers in a row: Finale 1,197 (expected) vs 1,349 (random mean).
  Use the random mode for such traits.
- `use_expect_rate` of `NodeBuffProbabilityTask` is a pseudo-random rule of the game
  (`speed_factor`); its rule is not in the scripts: the random mode draws plain chances.
- Burn stacks / Frost Vortex traps have their own duration (as the average model). The Burn
  buff data has `refresh_buff_stack` 1 and `degrade_stack` 1, which suggests "refresh on
  each proc, lose one stack per 6 s"; not used, not verified.
- Shrapnel: all parts × repeats hit (`merge_same_part_threshold` 3 is ignored); the weakspot
  share of the weapon is used for every Shrapnel hit.
- DoT ticks are hit events only for checks with an element, status damage or the keyword (see
  "Reload state and elemental hits"); the keyword event `100n000` of a proc is sent, not the other
  keyword events of the trees (Burn has more: 1002002, 1002011).
- Own damage nodes of trait trees (`NodeAttack`), traps, summons, orbs and keyword sub-buffs
  are not simulated; the effect list shows them.
- A 60 s fight is not a whole number of magazine cycles: the simulation counts the shots in
  the window (Finale: 28 shots instead of 27.0 on average).
- `NodeWeaponEffect` counts per weapon type (`weapon_max_times` keys 0, 2, 5) with the
  weapon's `weapon_type`; the mapping is not checked.

## Simulation replay

Code: `app/src/lib/sim-log.ts` (the event log), `app/src/lib/sim-replay.ts` (reading it),
`app/src/components/replay/` (`replay-calc.ts`: the job of the calculation worker; `replay-dialog.tsx`,
`replay-view.tsx`: the dialog; `replay-player.ts`: clock and display; `replay-scene.ts`,
`replay-numbers.ts`: the scene; `replay-timeline.ts`, `replay-rows.ts`, `replay-target.tsx`), tests in
`app/tests/sim-replay.test.ts`, step "replay" of `app/tests/browser/slot-panels-check.js`.

The button "Replay" of the result (next to "DPS over time"; with a comparison also a button for
build B) opens a dialog that plays the simulated fight: the shots, the hits with their damage, the
triggers, the buffs on the player and the target, the magazine and the reloads.

### The event log

A normal simulation writes no log: `runOnce` gets a `LogSink` only from `simulateLog(input, settings,
result)`. The hooks are `log?.x(...)` calls; measured in Node (median of 7 × 300 simulations of 60 s):
SN700 - Finale 0.71 ms before and 0.73 ms after, KAM - Pioneer 1.10 / 1.10 ms, ACS12 - Pyroclasm
Starter with a mod and armor 1.01 / 1.06 ms (within the noise of the measurement). A logged run takes
about 0.5 ms more (1.2 to 1.6 ms). The optimizer and the calculator never ask for a log.

`simulateLog` runs one fight with the plan of the weapon switches and the skill timings of a result
(no search): in the expected mode this is the fight of the result, so the sum of the logged hits is
the total damage; in the random mode it is run 1 of the result (seed of the settings). The page asks
the calculation worker (job kind "replay", channel "replay", after "main" in the priority); the worker
takes the result from its cache of the last simulations, builds the plan of the build again (it holds
the input of the run) and logs one run. "One random fight" logs a run in the random mode instead
(real crits and weakspot hits; its total is not the result).

`SimLog` (plain JSON; a fight of 60 s is 10 to 100 kB):

| Part | Content |
|---|---|
| `events` | in time order: `shot` (weapon, rounds left, magazine, `miss`), `hit` (source of the damage split, weapon, `dmg`, `n` equal parts, `crit`, `weak`, `off`: before the fight, `blast`: a Blast Shrapnel of Explosive Shrapnel, its own row "Blast Shrapnel" / "Sprenger-Splitter" in the log of the replay), `proc` (weapon, hits = triggers × parts), `swap`, `cast` (deviation skill), `kill` |
| `hand` | the weapon in hand ("switch" between two) with its magazine, a step at each change |
| `reloads` | from, to, `done` (false: a weapon switch or a refill ended it, or the fight ended) |
| `plugs` | the bolt pulls (see "Shot cycle"): weapon, from, to, `done` (false: a switch broke it) |
| `buffs` | spans of a buff on the player or the target; `steps`: [time, stacks, end of the duration] |
| `bonuses` | per bucket of the damage model: [time, value] of what the trees and skill buffs add |
| `summary` | total, split by source and weapon, shots, hits, reloads, procs of the run |
| `truncatedAt` | the second at which the log reached its limit (60,000 entries), else null |

- Hits of one moment with the same source and outcome are one event with `n` parts (the pellets of
  a shot, 23 of the 25 Shrapnel hits of a last bullet); `dmg` is their sum.
- The tracks (`hand`, `reloads`, `buffs`, `bonuses`) are not hooks: after each step of the fight the
  log reads the state (`LogProbe`) and writes a step where it changed.
- Buffs: the buffs of the logic trees by buff id (copies add up), without the keyword buffs and
  without the permanent buffs that only carry the effects of an item (the roots). The keywords of
  the weapons have their own entries (kind "keyword": Burn stacks, Frost Vortex traps and the mark on
  the target; Fast Gunner and Fortress Warfare on the player), the other statuses of the target kind
  "status" (Power Surge, a status of the target section), the buffs of the deviation skills "skill".
- Names: `buff_level_data` `buff_name` of the buff, and the name of the root whose tree casts it
  (`analyzeBuff(...).buffs`).
- Icons of the tiles (`replay-tiles.ts`; `replay-view.tsx` renders the tiles once with `GameIcon`,
  the glyph of the kind is its fallback): a buff its `buff_level_data` `icon_path`; a keyword or a
  status the icon of the game's buff column, then the keyword icon of the mod screen
  (`client_data/effect_keyword_tab_config_data` `icon_path` per `buff_tag_id`). The buff column icon
  (`columnIcon` in `replay-calc.ts`): the icon of the keyword buff, else the first buff of its
  family (1102xxxxx …) with an icon that the column of the unit shows: Burn `debuff_fire.png`
  (110200000), Power Surge `debuff_lightning.png` (110305000), Frost Vortex `debuff_ice.png`
  (110401000), The Bull's Eye `debuff_weakness_down.png` (110500000), Fortress Warfare
  `skill_buff_bcdy_m.png` (110600100), Fast Gunner `skill_buff_dyxhddx_d.png` (110900100); Unstable
  Bomber has none (only the keyword icon). Statuses without a keyword: frozen `debuff_ice.png`
  (110403100, the frozen state of Frost Vortex), Tearer `buff_boss_affix_23.png` (111000000 = the
  `buff` of tag 308 bleeding). The skill buffs of the deviations keep the glyph.
- Counts (game version 2464723): 1,185 buffs have an `icon_path` (206 different files); the knowledge
  base lists 1,666 buffs, 1,156 of them with an icon (194 files). The closure of the snapshot reaches
  688 buffs with an icon (140 files): the upper bound of what a replay can show. All of them are
  in the icon pack (`collectIconNames`: every level of `buff_level_data`).
- Without an icon (an older snapshot or icon pack, a buff without `icon_path`) a tile shows the glyph
  of its kind; GameIcon loads an icon only when the tile becomes visible.

Tests: a run with the log has the numbers of the run without it; the sum of the hits is the total
damage (also by source and by weapon); the stacks and spans of the log agree with the samples of the
result (Reverb of the Finale, Burn, the mark of the secondary weapon, the buffs of a kill: within 1 %
or 2 %); `simulate` never calls the log.

### The damage numbers of the game

Scripts: `ui/PanelFlapNumber` (the numbers, "flap numbers" or "jump words" in the code),
`ui_auto/ui_ui_3d_pc_hurt_font_ui_dm_hurt_font` (the states of the number prefab),
`ui/scene_ui_part/head_bar/UIDamageStackMgr` (the merged number), tables
`client_data/flap_number_data` and `flap_number_shotgun_data`.

- **State of a number** (`FlapNode._init_ori`): `nml` first; an element (`element_type` FIRE, ICE,
  LIGHTNING, EXPLODE) switches to `fire` / `ice` / `electric` / `explosion` and shows the icon of the
  element; `low_attack` (reduced damage) to `reduce` with its icon; then `crit_attack` switches to
  `strike`, else `weak_attack` to `weakness`. So **a crit wins over a weakspot hit** (a crit on a
  weakspot looks like a crit), and status damage that crits has the crit style and keeps the icon of
  its element.
- **Styles**: each state sets a font style of the prefab: `nml` → `bb3`, `strike` → `b30`,
  `weakness` → `b31`, the elements and `reduce` → `b112` (with `common_v4_icon_fire_1.png`,
  `…_ice_1`, `…_radiation_1`, `…_explosion_1`, `…_injuryreduction_1`), font size 34. **The colours of
  these font styles are in the UI resources, not in the script data** (the scripts only name the
  keys). The replay uses the colours as players describe them: white normal, orange crit, red
  weakspot, a light blue with the icon of the element for status damage (`DAMAGE_COLOURS` in
  `replay-numbers.ts`; sky blue, because turquoise means "value of the game data" in the app). The
  element icon is the game's (`ELEMENT_ICONS` in `icons.ts`: `common_v4_icon_fire_1.png`, `…_ice_1`,
  `…_radiation_1` for electric, `…_explosion_1`; the player loads the ones of the fight and the scene
  draws them with `drawImage`), else a glyph of the scene in the colour of the element.
- **Movement** (`flap_number_data`, key (jump_word_sub_no, is_crit); `shoot_const.
  WEAPON_TYPE_JUMP_WORD_MAP`: damage over time 97, a status burst 98, melee 99, the guns 100 to 105):
  a pop from `S1` to `S2` in `T_SCALE` s (crit: larger), `T1` ≈ 0.7 s until the fade, `T5` = 0.2 s of
  fade, the offset `DELTA_X` / `DELTA_Y` from the hit (guns +75 / −30 px: to the right; damage over
  time −75: to the left). The replay uses the rows 100, 97, 98 and 99 (`FLAP`).
- **Many hits**: the game shows at most 80 numbers at once on the PC (`FLAP_CULL_PARAMS`: pc and
  console 80, mobile 40) and adds up the hits of a target in one number above its head bar
  (`UIDamageStackMgr`: a hit at most `MERGE_TIME` 0.3 s after the one before adds to the number; then
  it fades for `MERGE_FADE_TIME` 0.7 s and rises up to 36 px; size from `MERGE_S1` 1.55 to `MERGE_S2`
  2.015). The replay does both: at most 80 numbers (the newest), at most 30 per event, the numbers of
  one moment on a spiral around the hit point, keyword hits 12 ms apart, and the merged number at the
  top of the scene (its size grows up to the highest merged number of the fight).

### The view

- The scene is a canvas above the target. Everything in it is a function of the time of the fight
  (no animation state): a pause, a jump or a single step shows the frame of that moment. The numbers
  live in display time (at 4 × a number covers 4 × the fight time), so the speed does not change how
  long a number is readable.
- The target is the component `ReplayTarget` (`type`: "dummy", or "enemy" for an enemy of the game
  data: its codex icon, HP bar, phases and kill, see "Enemies"). A new target is an entry in
  `REPLAY_TARGETS` (size of its picture, the points of head and body) and its picture; the player
  moves it with CSS variables (shake, flash at the body or, for a weakspot hit, at the head).
- The player (`ReplayPlayer`) changes the elements of the view directly, once per animation frame,
  without a render of the page framework; texts and styles are written only when they change, and no
  size is read in a frame. Measured in the production build (Chromium without a GPU, 1600 × 1000,
  5 s each at 1 × and 4 ×; SN700 - Finale with 25 Shrapnel hits, KAM - Pioneer, ACS12 - Pyroclasm
  Starter with Burn, a build with weapon switches and deviation skills): 60.0 frames per second
  (16.7 ms per frame, no frame over 20 ms), 0.15 to 0.9 ms of script per frame, up to 48 numbers at
  once. The dialog has a plain dark backdrop: the blur of the other dialogs is painted again with
  every frame of the scene (45 frames per second without a GPU).
- Keys: space play / pause, ← → single step (the next or last time with an event), Shift + ← → 5 s,
  Home / End, ↑ ↓ speed (0.25 × to 4 ×). A click or drag on the timeline jumps; a click on a row of
  the event log jumps to its time. With `prefers-reduced-motion` the replay does not start by itself,
  the numbers stand still and fade, the target does not shake and the shots have no tracers.

### Assumptions and open points

- In the expected mode a hit has the mean damage of its outcomes; the colour of its number is the
  outcome that the simulation drew for the triggers (evenly spread), not what the number is made of.
  "One random fight" shows real outcomes.
- Every weakspot hit goes to the head of the target, every other hit to the body; keyword hits use
  the weakspot share of the weapon (as the simulation).
- The pellets of a shot are equal parts of the shot's damage in the log (in the random mode a shot's
  pellets can have different outcomes; the log has their sum and "crit" if one of them crits).
- The colours of the numbers are not the game's font styles (see above). The buff, keyword and
  element icons were checked only by name in the index collection (`oh-npk-indexes.tar.gz`) and with
  synthetic archives: the real pictures come with the next icon pack.
- The replay of a result of the build optimizer: take the result as build B ("Compare as B"), then
  the replay button of B. The optimizer's burst rating (first magazine) has no replay of its own.

## Weapon swap

Code: `app/src/lib/simulation.ts` (`SimLoadout`, `SwapPlan`, `searchPlans`, the fight in
`runOnce`), `app/src/lib/sim-tree.ts` (switch state, `switchEnds`, `switch_gun_checker`, traps of
the melee keyword), `app/src/components/calculator/sim-calc.ts` (`loadoutPlan`),
`loadout-panel.tsx` + `swap-texts.ts` (UI), `sim-result.tsx` (plan strip, damage by weapon), tests
in `app/tests/weapon-swap.test.ts`.

A build can have a secondary weapon (any gun, with its own weapon mod) and a melee weapon, each
with a switch "use". Both off (the default, and every build of older versions): the fight is the
one of older versions, the numbers do not change (checked for all 99 guns with a weapon mod).

### Data

| Value | Source |
|---|---|
| time of a switch | `hand_hold_utility.get_hold_change_behavior_runtime_dict`: `unequip_gun_time` of the old gun (TakeBack) + `equip_gun_time` of the new one (TakeOut), each divided by (1 + `weapon_holster_speed_add_rate` / `weapon_draw_speed_add_rate`); the `independent_*` times (1.2 × longer) are used for a draw from empty hands. Melee: `equip_posture_data[item_data.posture]` `change_take_in_time` / `change_take_out_time` (Long Axe 0.36 / 0.5 s) |
| example | SN700 - Finale 0.2271 s put away, 0.55265 s draw; AWS.338 - Bullseye 0.22 / 0.53 s: a switch Finale → AWS 0.76 s |
| a shot before a switch | `shoot_back_swing_time` (Finale 0.3 s, AWS 0.26 s), at most the shot interval |
| the switch state | `StateAction.HOLD_CHANGE` 45: `enter_state_checker` with `enter_state` true fires when a switch starts, false when the next weapon is drawn; `state_checker` (`in_state`) is true during the switch |
| buffs that end on a switch | `buff_data.buff_params.destroy_condition_list` with `DestroyCondition.SWITCH_GUN` 9 (`dcs_extend/component/buff/buff_const`: DYING 1, DIE 2, BE_HIT 3, HURT 4, SHOOT 5, STEALTH 6, ATTACK 7, ATTACK_EMPTY 8, SWITCH_GUN 9, REVIVE 10, EXIT_COSPLAY 11; event `on_switch_gun`): 39 buff records, e.g. Reverb 354508010 (Finale), 354508020/030, Shield Breaker and Brutal Strike sub-buffs, Rifle / Shotgun DMG Transformation |
| trees that react to a switch | `enter_state_checker` state 45: 37 trees on "enter" (Weapon Symphony, Momentum Up, Three Strikes, Deadshot, Precision Charge, Elemental Resonance, the Phantasmal top and shoe mods, Hit Bonus 354503100 of AWS.338 - Bullseye: "switching weapons removes half the stacks"), 16 on "leave" (AWS.338 - Bullseye: the first hit after the draw marks; Raining Cash; Sandstorm); `state_checker` state 45: Finale (dispels Reverb 354508010/020/030); `switch_gun_checker`: 9 trees (Fateful Strike and non-player buffs; params `hold_gun_type`, `is_cur_gun`, `take_gun_time_type`, `time` not decoded: true at the switch) |
| bound to the held weapon | `CompSkillMgrPlayer._on_hold_item_change` → `equip_skills` / `unload_skills`: the passive skills (trait buffs) of the item in hand are cast with its `hold_item_id` and destroyed when it is put away (`_remove_buff_imp`; `passive_skill_data.buff_switch_type` 2 pauses instead, only Pyroclasm Starter) |

Counted with the trees of the game version svn 2464723: 5 weapon traits react to a switch
(Finale: state + destroy; AWS.338 - Bullseye: enter + leave; Raining Cash, Sandstorm: leave;
Firey Trees and Silver Flowers: destroy) and 102 mods (26 effects in their variants: Weapon
Symphony, Momentum Up, Three Strikes, Deadshot, Precision Charge, Elemental Resonance, 10 top and
8 shoe Phantasmal mods; all "enter").

### Course of a fight with switches

1. Before the fight (melee, if the plan has heavy attacks): the melee weapon is drawn, its trait
   runs; each heavy attack is a melee hit (`formula_attack_type` 1, `sub_melee_attack_type` 2) and
   the custom event `axe_field` (the heavy attack behaviour sends it, `melee_heavy_attack`); then the
   switch to the first gun, which ends at t = 0. Damage before t = 0 is `SimResult.preFight`, not in
   the total or the DPS.
2. The first gun is drawn at t = 0 (switch state enter and leave): the main weapon, or the
   secondary if the plan opens with it. Common roots (armor, armor mods, cradle, hides) run from
   the start; the roots of a weapon (its trait and its weapon mod) run only while it is in hand.
3. A switch: enter the switch state (trees react), event `switch`, the buffs with SWITCH_GUN end,
   the roots of the old weapon end (their tasks and changes; buffs they cast stay unless the data
   ends them); a reload in progress is cancelled. After the switch time the new weapon's roots
   start and the switch state ends.
4. Each gun keeps its magazine; a holstered gun does not reload. Back with an empty magazine:
   the reload starts then.
5. Statuses on the target (Burn stacks, Frost Vortex traps, the mark) and Fortress Warfare stay
   over a switch and tick with the values of the weapon that made them. The mark of any weapon
   raises the vulnerability of every hit; Fortress Warfare (an area on the player) gives every
   gun its Weapon DMG.

The result shows the weapons in hand, the switches, the windows of the statuses and Fortress
Warfare (strip below the DPS chart), the damage by weapon, the DPS with only the main weapon, and
which switches ended buffs (`SimSwap.reset`: buff, stacks before and after).

### The plan

`SwapPlan`: heavy attacks before the fight (0–3), shots of the secondary at the start, "until the
status of its keyword is on the target", again when that status ends in less than x s (or never),
shots per phase, and "the secondary's magazine first when the main magazine is empty". After a
phase that did not put the status on the target, no new phase for 3 s (`REFRESH_RETRY`). With the
melee kill switch also the kills (see "Melee kill trigger"): kills before the fight (0–3), a kill
cycle in the fight (off, every x s, at an empty magazine) and light or heavy attacks.

Manual: the user's plan. Automatic: `searchPlans` runs plans with expected values (one run each)
and takes the one with the most damage: a few starting plans (main only; mark at the start and
1 s before it ends; one heavy attack), then one setting after the other (coordinate search:
heavy attacks 0–3, opening shots 0–3, refresh never / 0 / 1 / 2 / 4 s, shots 1–3, until status
yes/no, instead of reloading yes/no) until nothing improves, at most 80 plans; a plan must be 0.01 %
better (ties keep the simpler one). Deterministic. Typical: 13–23 plans, 50–200 ms in Node for
60 s; the browser runs it in the calculation worker (the result panel shows the plans tried). The DPS with only the main weapon is a run of the
same fight without switches (`SimPlanResult.baselineDps`).

Examples (T5, ★1, no mods or armor, 30 % weakspot hits, 60 s, expected values; secondary
AWS.338 - Bullseye, melee Long Axe; automatic plan):

| Main weapon | only main | + Bullseye mark | + Long Axe | both |
|---|---|---|---|---|
| KAM - Pioneer | 1,660 | 1,764 (+6.3 %) | 1,747 (+5.2 %) | 1,855 (+11.7 %) |
| SN700 - Finale | 1,197 | 1,344 (+12.3 %) | 1,251 (+4.5 %) | 1,397 (+16.7 %) |
| ACS12 - Pyroclasm Starter (+1,000 Psi Intensity) | 2,502 | 2,569 (+2.7 %) | 2,588 (+3.4 %) | 2,668 (+6.6 %) |

The mark plan: one AWS shot at the start (the first hit after the draw always marks), again when
the mark has less than 1 s left. The Long Axe plan: 2 heavy attacks (2 stacks of Crit Rate +8 %,
15 s; the first one makes the Fortress Warfare area 1 s later, 5.11 s, about 3.7 s of it in the
fight); one heavy attack gives Fortress Warfare until about 5.2 s but one Crit stack. Finale with
every hit on a weakspot: 4,005 DPS only main, 4,439 with the automatic plan; a manual plan that
marks again 6 s before the mark ends switches in the middle of the magazine, loses the Reverb
stacks every time and falls to 1,831 DPS.

### Assumptions and open points

- Weapon mods (the weapon slot) and their sub-attributes belong to their gun: the static values
  of a gun are the build with its own weapon mod; armor, armor mods, cradle, hides and the manual
  bonuses count for every gun. The cradle is checked with each gun's weapon type.
- The roots of a weapon are removed and added again (a new entry flow) on each switch; only
  Pyroclasm Starter (`buff_switch_type` 2) would be paused in the game.
- `switch_gun_checker` is true at each switch; its parameters are not decoded.
- No reload while holstered, a switch cancels a reload, the magazine stays (not checked in
  the game).
- A shot can be followed by a switch after `shoot_back_swing_time`.
- The melee weapon hits the target only before the fight (a heavy attack during the fight costs
  about 2–3 s of switching and attacking for 5 s of +20 %: not offered); in the fight it only breaks
  ice cubes of the kill cycle (see "Melee kill trigger"). The time between heavy attacks
  (1.5 s) and from the draw to the first hit (1 s) are assumptions (the animations are not in the
  tables).
- The player stands in the Fortress Warfare area (2 m) for its whole duration.
- The first gun is drawn at t = 0 without a switch time.

## Melee weapons

Code: `app/src/lib/weapons.ts` (`loadMeleeWeapons`), tests in `app/tests/weapons.test.ts`.

| Value | Source |
|---|---|
| list | `gun_blueprint_data` with `blueprint_template_no` 10 and `weapon_prototype_data[prototype_no].weapon_type` 9, no `gun_base_params_data` record; test items (no `corr_forge_lv`, or 测试 "test" in the name) left out: 22 weapons |
| damage per tier | `equip_origin_data[equip_origin_id].gun_preset_attack` (Long Axe 216 / 332 / 531 / 830 / 1,262) |
| stars | `gun_blueprint_attr_data[(bp, star)]`: `preset_attack_radio` (×1.0 … ×1.223), crit rate 5 %, crit DMG 25 %, weakspot DMG 20 % |
| attack factors | `close_weapon_data[item].close_weapon_type` → `melee_skill_rate_index_data[(type, step)].skill_rate`: `atk_01`… light combo, `atk_h` heavy, `atk_d` dash (Long Axe, type 4: 1.2 / 1.2 / 1.3 / 1.5, heavy 2.5) |
| attack types | `melee_type_data`: 1 combo, 2 heavy, 3 dash, 4 backstab (`sub_melee_attack_type` of the hit checkers); `tag_melee_data`: 1 cut, 2 blunt |
| speed, reach | `equip_origin_data` `melee_attack_speed`, `melee_attack_range` (texts: "Slow", "Far"); no times in the tables |
| trait | `passive_skill_data[fixed_skill_code]` as for guns: Long Axe "Hack Rage" (Fortress Warfare 305), Warning Sign "Avalanche" (The Bull's Eye 304, light combos 2 and 3), Torch (Burn), Stun Baton (Power Surge), Frozen Northern Pike (Frost Vortex), several Blunt DMG (310) |
| mods | the general weapon mods (`mod_apply_range_data` 14xx) list type 10 (melee) too, 1109 / 1112 are melee-only ranges without mods; the calculator offers no melee mod |

Fortress Warfare of the Long Axe (tree `buff_590001900`): a heavy hit casts 599002200 on the
player (Crit Rate +8 % × stacks, Melee Swing Speed +5 %, up to 3 stacks, 15 s, one stack less at
the end), and the custom event `axe_field` with no cooldown buff 599003700 (10 s) casts 599000200:
after 1 s `NodeBuffCreateTrap` with 110600000 (the Fortress Warfare area, 5.11 s). Allies inside
get 110600100 every 0.5 s (0.6 s life): `attack_type_dam_add_rate_remote` (Weapon DMG of guns) and
`_melee` = `keyword_base_multiplier_armed` (0.2) × stacks. The simulation takes the trap of a
melee keyword as a proc (Weapon DMG +20 % for 5.11 s for every gun), and so are the traps of gun
traits; the area's state 110600100 is on the player for the keyword's duration (see "Weapon traits
that ran in part").

The melee damage is rough: Attack of the tier × star × heavy factor, with the weapon's crit values
and the build's crit bonuses, through the damage formula as a bullet (attack type remote, no
Weapon DMG); melee DMG bonuses are not counted. It is shown apart (before the fight).

## Melee kill trigger

Code: `app/src/lib/sim-tree.ts` (kill event, `killOf`, `killFires`, `analyzeBuff` with `kills`),
`app/src/lib/simulation.ts` (`SimKill`, `KillCycle`, the kill phases in `runOnce`, `searchPlanSteps`),
`app/src/components/calculator/kill-calc.ts` (melee input, the ice cube check), `sim-calc.ts`
(`loadoutPlan`: the kills, `killInfo`), `loadout-panel.tsx` (switch, swing times, cube check, plan),
`sim-result.tsx` and `compare-dialog.tsx` (result); tests in `app/tests/melee-kill.test.ts`.

Many effects start "after a kill" (weapon traits, mods, sets). The target of the simulation does not
die, so these effects are assumptions with the user's uptime. Players trigger them on purpose: they
place their own ice cubes (item "Sticky Ice Crystal" 30152190) and break them with the melee weapon.
That is a kill: the kill effects start and also work for the gun. A switch on the melee weapon
("Trigger the kill effects (e.g. ice cubes)", `MeleeState.kill`, off by default and in older builds)
makes these kills part of the simulation.

### Data

| Value | Source |
|---|---|
| Kukri | blueprint 13910401, items 10910401–05 (T1–T5); Attack 202 / 311 / 498 / 778 / 1,183 (`equip_origin_data`), stars ×1.00–1.25; `close_weapon_type` 1: light combo 1.0 / 1.0 / 1.2, heavy 2.0, dash 1.1; draw / put away 0.45 / 0.3 s (posture "broadsword") |
| Wilderness Hunter | trait WS47007 (`passive_skill_data`: its name is the weapon's, "Kukri"; the name "Wilderness Hunter" is the one of buff 590002400), tree `buff_590002400`: `NodeKillEvent` (`formula_attack_type` [1], `target_type` [98] negated: no vehicles) → 599002500 on the holder: `final_dam_add_rate` +0.3 and `crit_rate` +0.15, 10 s, no stacks (a new kill restarts the time), no cooldown, no `destroy_condition_list` (stays over a switch); a second `NodeKillEvent` with `sub_melee_attack_type` [2] (heavy attack) → 599003300: `skill_power` +20 % (`value_type` 2), 10 s, and a heal (`NodeHeal`, skipped) |
| ice cube | item 30152190 makes unit 700011 (`unit_prototype` 4 = `DESTRUCTIBLE` of `dcs_extend/const/unit_const`); HP = 2.5 × the player's Psi Intensity (`skill_power`), 20 s life, at most 10 at once, no cooldown (`cd_id` 0) |
| Ferocious Charge (shoes, 2400746; also 2400070) | tree `buff_589414000`: `NodeKillEvent` (no restriction) → `NodeCompareVector` (`operation` 1 = LE) of the positions of the killer and the victim (`NodeGetTargetPos` of the event's `attacker` and `victim`) with 10 m → 589414100 (the text: Melee, Weapon and Status DMG +20 % for 8 s) |
| Reload Rampage (2203, buff 589311000) | a kill sets the blackboard key `kill`: `NodeAddAmmunition` into the weapon `hold_item_id` (the weapon in hand: the melee weapon, no magazine) — useless with a melee kill; but its Weapon and Status DMG +10 % (`attack_type_dam_add_rate_remote` / `_dot`) is a player attribute until `enter_state_checker` state 18 (`StateAction.RELOAD`): it would work for the gun until its next reload. The tree has `NodeGetStrAttr`, so it does not run: the DMG stays an assumption with the user's uptime |
| Ruthless Reaper (2204, buff 589412000) | `kill_checker` counts kills (blackboard `head_count`); at 2 it refills the magazine of `hold_item_id` (the melee weapon): useless with a melee kill. No damage effect |

Kill checks in the trees (game version svn 2464723, 238 trees with a kill check): most have no
restriction; 29 + 13 need a weapon kill (`formula_attack_type` [2]: a melee kill does not count), 16
need a species (`unit_species`: a cube has none), a few leave out destructible objects (`target_type`
[4, 98] negated). The check of the kill is the one of the hits (`matchAttack`), with the prototype of
the victim (4) instead of the enemy's (1).

### In the simulation

- The kill of a cube is an event `kill` (attacker the player, `formula_attack_type` 1,
  `sub_melee_attack_type` 1 light / 2 heavy, victim prototype 4, no crit, no weakspot). Before it
  every swing is a hit event on the cube (a heavy one also sends `axe_field`, as the heavy attacks
  before the fight); the cube is not the target: no damage on the target, no buffs on it, casts on the
  victim are dropped (`HIT_OBJECT`).
- `NodeKillEvent` and `kill_checker` fire when their check accepts the kill. The analysis of the trees
  (`analyzeBuff` with `kills`: a light and a heavy kill) takes a kill path as simulated if its check
  accepts one of them; else it stays an assumption. `NodeCompareVector` of the killer's and the
  victim's position (only this shape) is supported with the switch: the cube lies at the player's feet
  (2 m, `KILL_DISTANCE`). Without the switch nothing changes (the analysis and the fight of older
  versions).
- Hits per kill: HP of a cube = 2.5 × Psi Intensity of the build (with percent bonuses, static
  values); the damage of a hit: Attack of the melee weapon (tier × star × combo or heavy factor)
  through the formula, no crit, no target bonuses or reductions (`killCheck`). Hits until the sum
  reaches the HP (at most 5). The melee tab shows the check and warns when one hit is not enough.
- A kill phase: the switch from the main weapon to the melee weapon (the switch time of "Weapon swap":
  put away the gun, draw the melee weapon from `equip_posture_data`), the swings (each takes the
  user's time until it hits: light 0.5 s, heavy 1 s by default; `MeleeState.lightTime`, `heavyTime`),
  the kill, the switch back. The trait of the melee weapon runs while it is in hand; its kill buff
  stays (no SWITCH_GUN). The switches do what every switch does: buffs with SWITCH_GUN end (Reverb of
  Finale), the gun's trait and weapon mod start again, Weapon Symphony and the other "after a switch"
  effects start.
- Before the fight: after the heavy attacks on the target, `preKills` kills (each the swings of one
  cube), then the switch to the first gun ends at t = 0.
- In the fight (`killCycle`): "every": a phase starts when the main weapon is ready and the kill would
  come `killEvery` s after the last one (switch time and swings counted ahead); "reload": when the
  main magazine is empty, first the kill, then the reload (a switch cancels a reload; the reload starts
  when the gun is back). Kill phases start only from the main weapon, never in a phase of the secondary
  weapon; its refresh and "instead of reloading" come first. No phase that would end after the fight.
- The deviation skills are cast only with a gun in hand; their busy time delays a kill phase. The
  combat deviation's own hits go on during a kill phase (with the values of the weapon in hand).
- Result: the kills (`SimResult.kills`, before and in the fight), the buffs that the kills cast on the
  player (`killBuffs`: id and share of the fight; windows of kind "kill" in the strip of the
  switches) with the name of the effect whose tree casts them and their changes (`SimView.killInfo`:
  "Wilderness Hunter: Final DMG +30 %, Crit rate +15 %"). The comparison shows the kills in the fight
  and the uptime of the longest kill buff.
- Search (automatic plan, with the switch): kills before the fight 0–3, cycle off / every / reload,
  interval 6, 8, 10, 12, 15, 20, 30 s, light or heavy; a starting plan "1 kill before the fight, one
  every 10 s". Settings that do nothing (an interval without the cycle "every", heavy without kills)
  are one plan (`plainPlan`).

Example (KAM - Pioneer T5 ★1, 30 % weakspot hits, Kukri T5 ★1, no mods or armor, 60 s, expected
values): without the switch 1,660 DPS; with it 1,905 DPS (+14.7 %): the best plan is 1 light kill
before the fight and one every 10 s (5 kills in the fight); Wilderness Hunter is active 96.7 % of
the fight. Ferocious Charge (shoes) with the switch: simulated, active about 78 % (8 s per 10 s).

### Assumptions and open points

- The swing times (light 0.5 s, heavy 1 s until the hit) are assumptions (the animations are not in
  the tables); the user can set them.
- A cube is placed in advance and in reach; placing it costs no time (it lives 20 s, up to 10 at
  once). The kill check of the trees is the one of the hits; `check_all_hit_same_one` and
  `multi_bullet_one_attack` are not decoded.
- The HP of a cube uses the static Psi Intensity of the build (a heavy kill's +20 % makes the next
  cube stronger in the game); the hit on the cube ignores crit and melee DMG bonuses.
- Effects whose trees do not run (unsupported nodes, e.g. Reload Rampage with `NodeGetStrAttr`) stay
  assumptions with the user's uptime, also with the switch.
- `NodeCompareVector` is supported only for the positions of a kill's killer and victim.

## Calibrations

Code: `app/src/lib/calibration.ts` (data, state, `calibResult`, `calibratedWeapon`, `weaponAttackOf`),
`app/src/components/calculator/calibration-view.ts` (blueprints of a weapon type, view, names),
`calibration-panel.tsx` (the panel in the tabs "Main weapon" and "Secondary weapon"), state
`build.calib` and `build.loadout.secondary.calib` in `lib/builds.ts`, tests in
`app/tests/calibration.test.ts`.

Since game version 2.3.1 (January 2026) a weapon is calibrated when it is crafted: the blueprint
goes into the optional slot of the recipe, one per weapon, and cannot be changed later (dev blog
"Comprehensive Optimization of Calibration & Accessories"; weapons calibrated before keep their
values). The data has this state: the blueprints of the old system have `is_valid` 0.

### Table chain

| Value | Source |
|---|---|
| blueprint | `gun_correct_print_data[item]` with `is_valid` 1 (94 in svn 2464723; keys `style_dict` and `type_dict` are indexes) |
| name, quality, icon | `item_data[item]`: `name` ("Calibration Blueprint - Rapid Assault Rifle"), `quality` 2 rare, 3 epic, 4 legendary, `icon` (`all_icon_res/drawing_icon/`, checked with `oh-npk-indexes.tar.gz`) |
| style | `correct_style` (name), `correct_style_id` (15 styles: 1 Precision, 2 Rapid Shot, 3 Portable, 4 Frugal, 5 Boost, 6 Overflow, 7 Heavy, 8 Lightweight, 9 Assault, 10 Vanguard, 11 Energy, 12 Stabilized, 13 Breaker, 14 Hard-striker, 15 Light-striker), `group_id` (101 general, 102–106 seasonal), `season_state` |
| effect of the style | `buff_id` [buff, level] (level = quality − 1) → `buff_level_data` text, the logic tree with `BuffEvaluator` |
| weapon types | `weapon_type_lst` (`weapon_prototype_data.weapon_type`: 1 pistol … 8 heavy; 9 melee, 10/11 other heavy weapons) |
| Attack roll | `affix_val_range` [min, max]: `GunCoreHelper.generate_gun_correct_print_info` rolls `round(uniform(min, max), 3)` into `gun_correct_affix_val`; the UI shows it as affix `D0102` "Weapon DMG Bonus" (`affix_prototype_data`: attribute D01 `attack`, `type` 2 = percent of the base value). Rare 18–25 %, epic 26–33 %, legendary 34–50 % |
| sub-attribute | `affix_ids` (+ `affix_ids_weight`, 200 each): one term of `gun_correct_common_terms_data` (5001–5004 rare, 6001–6004 epic, 7001–7004 legendary); `terms[0]` has `affix_ids`, `min_val`, `max_val` (`generate_correct_term_data`: one `uniform(min, max)` for all affixes of the term), `terms[1]` is empty |

The sub-attribute pool: Weakspot DMG (E0300), Crit Rate (E0100), Elemental DMG (E3200, E3300, E3400,
E3800: one value for the four elements) and Crit DMG (E0200). Legendary: 18–24 %, 12–16 %, 15–20 %,
30–40 %. The old blueprints had two sub-attributes (`gun_correct_common_terms_data` 1001–4012, e.g.
4008: Elemental DMG 6–8 % and Crit DMG 18–24 %); the new ones have one with the sum of the two
maximums (the dev blog's example: Elemental DMG 6–8 % + 9–12 % became 15–20 %).

`gun_blueprint_attr_data.perk_slot_calibration_max` (2 at star 1 … 7 at star 6) is still read into
`WeaponStar.calibrationSlots`, but no game script reads the field any more (searched in
`scripts_out`): it belonged to the calibration of the accessory (perk) slots at the gear
workbench, which 2.3.1 removed. A weapon has one blueprint, whatever its stars.

Examples (legendary): Rapid Shot Style for pistols (30399109, buff 303100200 level 3) "Fire Rate
+25%, Magazine Capacity +40%, Attack -15%"; for rifles (30399147, 303400100) Fire Rate +20 %,
Reload Efficiency +10 %, Attack −10 %; Lightweight Style for SMGs (30399136) Reload Efficiency
+40 %, Magazine −25 %.

### Attack: two levels

The player's attribute `attack` (the "Attack" of the character attributes) has two levels. The roll of the
calibration is on the first, all other Attack % are one sum on the second:

```
attack = round(W × (1 + Σ Attack %))
W      = base × (1 + roll)          base = gun_preset_attack (tier) × preset_attack_radio (star)
Σ      = bullet (D0101) + style + mods, sets, hides, cradle, food, deviation and weapon traits (value_type 2)
```

Evidence (svn 2464723, bytecode read with `tools/pymarshal.py` and `opcode-map.json`):

- `dcs_extend/component/CompPropertyFormula._calc_attr_default` / `_calc_attr_by_base_formula`: an
  attribute is `(c_init + abs_other) × (1 + rate_other)`, with `c_init = (init_val + abs_init) × (1 +
  rate_init)` (`calc_attr_init_val`). Then `AffixUtils.adjust_attr_val`: clamp to `min_val` / `max_val`,
  `int(round(x))` for an absolute attribute (`val_type` 1 = `ATTR_VAL_ABS`: `attack`), `round(x, 3)` for a
  rate (Python's round: halves to the even neighbour).
- `CompPropertyChangeSources.add_source_change` / `_change_attr_changed_values`: a change goes to the
  "init" level only if its source type is in `attr_const.INIT_SOURCE_TYPE_LIST` (INIT, EQUIP, SUMMON,
  TRANS, DUNGEON, SEASON_STAGE_ADJUST, DEVIATION_AGE_INIT, DUNGEON_MULTI_SCRIPT); all others (BUFF 4,
  GUN_CORE 13, GUN_ACCESSORY, MOD 26, CRADLE …) go to the "other" level. `calc_type` 1 = absolute, 2 = rate
  (`AP_CALC_TYPE_ABS` / `_RATE`).
- `AffixUtils.convert_affix_infos_to_ability_change` / `sum_ability_change_by_affix_prototype`: an affix of
  effect range 1 (`AP_EFFECT_ALL`) is a plain change (type 2: a rate); an affix of effect range 2
  (`AP_EFFECT_EQUIP`) multiplies the absolute value of the same affix set
  (`add_effect_equip_ability_change`: `inc_abs = abs × Σ val`) and becomes an absolute change. The roll D0102
  ("current weapon Attack bonus", `affix_prototype_data`: `effect_range` 2) is such an affix; the bullet's
  D0101 ("Attack bonus") has `effect_range` 1.
- `ui/data_tools/ItemDataTools.get_gun_calc_affix_add` (the preview of the character attributes for
  another gun): source GUN_CORE gets D0100 = base × `attack_radio`, `attack_radio` = 1 + the item's rolls
  D0101 / D0102; the bullet's affixes stay a rate of GUN_CORE. The server code of the gun core is not in
  the client scripts; the bullet's own server code (`SubCompGunAccessoryServer._add_accessory_affix_imp`)
  adds its affixes with source GUN_ACCESSORY: a rate on the "other" level.
- Buffs: the attribute changes of the logic trees have source BUFF (`CompLogicTreeLibrary._handle_relate_attr_change`:
  `add_source_change(SOURCE_TYPE_BUFF, …, calc_type)`; `NodeChangeAttr` is native, `value_type` 2 is the
  rate). The style is a buff (`gun_correct_affix_skill`), so are the Attack % of mods (no mod sub-attribute
  has an Attack affix: `mod_entry_data`), sets, hides, the cradle, food and traits. The only Attack affixes
  of the tables are the bullets' D0101 (`gun_accessory_attr_data`) and the roll.

Which source of "Attack +x %" is on which level:

| Source | Change | Level |
|---|---|---|
| base of tier and star (`gun_preset_attack` × `preset_attack_radio`) | absolute (D0100) | W |
| calibration roll (D0102) | × base, absolute | W: × (1 + roll) |
| bullet (D0101, GUN_ACCESSORY) | rate | Σ |
| calibration style (buff, `value_type` 2) | rate | Σ |
| mods, sets, hides, cradle, food, deviation traits, weapon traits, keyword buffs (Fast Gunner) | rate (BUFF) | Σ |

Check in the game (2026-12-15, svn 2464723): SN700 - Finale T5 ★6, legendary Rapid Shot Style (Attack
−10 %), Copper Ammo, card DMG 1883 (roll 41.6 %, see "The weapon card"): the character shows Attack 1695 =
1,330 × 1.416 × 0.9 = 1,694.95. The earlier model (one sum: 1,330 × (1 + 0.416 − 0.1)) gave 1,750. The
weapon card is a UI number: base × (1 + roll) × (1 + bullet) (`convert_affix_infos_to_affix_change_with_base`
turns the bullet's rate into a flat change), so with AP Ammo the card shows 2,166 but the attribute is
1,883.28 × (1 + 0.15 − 0.1) = 1,977 (expected, not seen in the game).

Consequences: the roll multiplies everything else (also the malus of a style); the other Attack % add up,
e.g. a style's −10 % and a mod's +15 % are × 1.05. Builds without a calibration do not change.

### In the calculator

- `calibratedWeapon(w, data, state)` gives the weapon with its calibration: the roll in
  `calibAttack` (`weaponAttackOf`: `computeBuild` takes the weapon's Attack as tier × star × (1 + roll),
  `BuildNumbers.attack`; see "Attack: two levels"), the bucket values (sub-attribute, the style's
  bucket effects, its Attack in `attackPct`) in `calibBonuses`, which `computeBuild` adds to the sum of
  the build (the style's Reload Efficiency too: one sum with the
  build's, see "Reload efficiency"); and the weapon's own values: the falloff distances × (1 + `weapon_range_add_rate` / `weapon_range`), draw and holster times
  / (1 + `weapon_draw_speed_add_rate` / `weapon_holster_speed_add_rate`) (see "Weapon swap").
- The calibration belongs to its weapon: the main weapon's in `build.calib`, the secondary
  weapon's in `loadout.secondary.calib`. `simOfBuild` calibrates both guns, so in a fight with
  switches each gun has its own values. A blueprint for another weapon type counts nothing (the
  panel says so); choosing another weapon keeps the calibration only if it fits its type.
- The style's effects with a condition (Overflow: Attack for the extra rounds, Vanguard: Final DMG
  −10 % after an empty reload, Frugal: Attack after a miss) are assumptions with the uptime setting;
  the trees of the styles do not run in the simulation. The style's own changes only: Vanguard
  casts the keyword, and the keyword's own buffs are not the style's.
- Rolls: sliders in the range of the data, default the maximum. Sub-attribute: the first of the
  pool when a blueprint is chosen.
- Inventory: a weapon item has its calibration (`WeaponItem.calib`); another roll is another item.
  Choosing a weapon from the inventory takes its calibration.

- The result shows the player's Attack ("Values in the calculation", row "Attack"): W × (1 + Σ Attack %)
  of the average model, the number of the character attributes (the game rounds it; the model does not).
  The panel's line under the rolls shows both levels with the card's base: "1,330 × (1 + 41.6 % roll) =
  1,883 … 1,883 × (1 − 10 %) = 1,695".
- Every Attack of the player follows: the bullets, the keyword hits (Shrapnel = Attack × base) and the
  own hits of the trees (`playerStat("attack")`). The melee weapon takes no roll (D0102 is the current
  weapon's) but, as before, the build's Attack %.

Example (KAM - Pioneer, T5 ★1, Copper Ammo, no mods or armor, 30 % weakspot hits, 60 s, simulation):
1,660 DPS; with Rapid Shot Style (rifle, legendary, roll +50 %, Crit DMG +40 %): Attack 182 × 1.5 × 0.9,
fire rate +20 %, 2,645 DPS (roll at its minimum, 34 %: 2,362 DPS). Before "Attack: two levels" (one sum
1 + 0.5 − 0.1): 2,743 and 2,429 DPS.

Numbers before / after "Attack: two levels" (svn 2464723, T5, 30 % weakspot hits, 60 s, no armor; the
average model's Attack and the simulation's DPS):

| Build | Attack before → after | DPS before → after |
|---|---|---|
| SN700 - Finale ★6, Rapid Shot 41.6 %, Copper Ammo | 1,750 → 1,695 | 3,385 → 3,330 (−1.6 %) |
| SN700 - Finale ★6, Rapid Shot 41.6 %, AP Ammo | 1,950 → 1,977 | 3,758 → 3,858 (+2.7 %) |
| KAM - Pioneer ★1, Rapid Shot 50 %, Crit DMG 40 %, Copper Ammo | 254.8 → 245.7 | 2,743 → 2,645 (−3.6 %) |
| KAM - Pioneer ★1, Rapid Shot 50 %, Crit DMG 40 %, AP Ammo | 282.1 → 286.7 | 3,036 → 3,085 (+1.6 %) |
| KAM - Pioneer ★1, Rapid Shot 34 %, AP Ammo | 253.0 → 256.1 | 2,723 → 2,756 (+1.2 %) |
| DE.50 - Wildfire ★1, Rapid Shot (pistol, −15 %) 50 %, AP Ammo | 1,012.5 → 1,012.5 | 4,005 → 4,113 (+2.7 %: the Attack buffs of the simulated fight now × 1.5) |
| AWS.338 - Black Panther ★6, Rapid Shot 41.6 %, Light Cannon mask, Copper Ammo | 2,438 → 2,473 | 2,743 → 2,657 (−3.2 %: Light Cannon only with Fortress Warfare) |
| AWS.338 - Black Panther ★6, the same, AP Ammo | 2,687 → 2,826 | 3,056 → 3,099 (+1.4 %) |
| builds without a calibration | unchanged | unchanged |

The roll now multiplies the other Attack %: a build with Σ > 0 (AP Ammo +15 %, mods, sets) gains, a build
whose Σ is the style's malus alone (Copper Ammo) loses. The change is at most a few percent.

### The weapon card

The game shows the rolls of a calibration only while the blueprint is crafted; later the player sees the
weapon card. The card (the tooltip `PanelWeaponTipsFolded`, part "combat property") takes its numbers from
`ui/data_tools/ItemDataTools` (`VM_GUN_FORMULAS`): "DMG / Fire Rate / MAG" are `item_base_attr_data`
(`calc_gun_attr_data(get_gun_base_attr_list(item_no, all_affix_add))`), the rows below
`item_base_blueprint_attr_data` (`get_gun_base_blueprint_attr_list(blueprint_no, star, all_affix_add)`).
`all_affix_add` is `get_gun_affix_add` of the item's own affixes:

| Part | Source | On the card |
|---|---|---|
| base Attack | `get_gun_attack_base`: `gun_preset_attack` (tier) × `preset_attack_radio` (star) | yes |
| Attack roll D0102 | `gun_affix_list` of the item (`convert_gun_correct_affix_val_to_affix_list`: the blueprint's `gun_correct_affix_val`); `attack_radio += val` | yes, × (1 + roll) |
| sub-attribute | `gun_correct_affix_list` (E0100, E0200, E0300; the four elements become one row, `SPECIAL_GUN_ELEMENT_ID`) | added to the blueprint's value of the star |
| loaded bullet | accessory of slot 8 (`get_gun_accessory_list`: `select_item_no`); `convert_affix_infos_to_affix_change_with_base` turns its Attack +15 % (D0101, effect range "all") into a flat change of the gun-core Attack | yes, × (1 + bullet Attack %) |
| style | `gun_correct_affix_skill`: a buff, no affix of the item | no |
| mods, armor, sets, cradle | no accessory slot (`GunSlotType`: Sights … Ammunition) | no |

So: DMG = base × (1 + roll) × (1 + bullet Attack %), shown with "{:.0f}" (the nearest integer);
Crit Rate, Crit DMG, Weakspot DMG = value of the star + sub-attribute, "{:.1%}" (whole percents
"{:.0%}"); Elemental DMG = the sub-attribute alone. The Fire Rate is the table's value (the style is a
buff). The rolls have 3 decimals (`round(uniform(min, max), 3)`), so a card value gives the roll back:
one step of 0.001 is base × 0.001 DMG (1.33 at 1,330); at a low tier several rolls give one card value,
at a high base (more than 1,000) some card values have no roll.

Example (player screenshot): SN700 - Finale T5 ★6, legendary Rapid Shot Style, Copper Ammo: DMG 1883,
Crit Rate 23.3 %, Crit DMG 30 %, Weakspot DMG 45 %. Base 1,064 × 1.25 = 1,330; 1,330 × 1.416 = 1,883.3
(1.415: 1,882; 1.417: 1,885), so the roll is 41.6 % (range 34–50 %). With the style's −10 % on the card
the roll would be 51.6 %, outside the range: the card has no style. Crit Rate: the Finale's base is 10 %
(not 5 %), so the sub-attribute is Crit Rate 13.3 % (legendary 12–16 %); Crit DMG and Weakspot DMG are the
base values of the star.

In the calculator: `cardBaseOf`, `cardDamage`, `rollFromCard`, `subFromCard` in `lib/calibration.ts`; the
panel has the fields "DMG on card" and "<sub-attribute> on card" (main and secondary weapon). A field
shows the card value of the slider at the weapon's tier, star and bullet; an input sets the slider (the
middle of the rolls that give the value, in the range). A value outside the range sets the bound and
shows a note (wrong tier, star or bullet). Another tier, star or bullet keeps the slider and shows its
card value. The inventory keeps the calibration as before.

### Assumptions and open points

- The card formula comes from the UI scripts and one screenshot; the bullet's factor (AP Ammo: × 1.15 on
  the card, while the fight adds +15 % to the Attack sum) is not seen in the game (in-game-checks.md).
- The old calibration (two sub-attributes, calibration levels, dropped weapons with a calibration
  from `gun_blueprint_terms_map_data`) is not offered: weapons calibrated before 2.3.1 can be
  entered with own bonuses.
- Range: the falloff distances grow with the range rate (assumption; the game's use of
  `weapon_range_add_rate` was not decoded). Mobility, stability, accuracy, aiming speed, building DMG:
  text only. Bolt-pulling Speed and Reduced Post-Fire Delay (Rapid Sniper) count (see "Shot cycle").
- The roll D0102 multiplies the weapon's own Attack (its UI name is "Weapon DMG Bonus", its attribute is D01
  `attack` with type 2 and effect range "equip", not E42 Weapon DMG). Checked with one weapon (the Finale,
  1695). The levels of the bullet, the mods and the other buffs come from the scripts (the server code of
  the gun core is not in the client): in-game-checks.md.
- Rounding: the game rounds the attribute to an integer at every change; the calculator keeps the exact
  value (at most 0.5 Attack, below 0.05 % at T5).
- The melee styles (Hard-striker, Light-striker) are not offered: the calculator has no calibration
  for the melee weapon.

## Ammunition

Code: `app/src/lib/ammo.ts` (data, state, `ammoResult`, `ammoWeapon`, `withAmmo`), `app/src/lib/ammo-chain.ts`
(caliber of a gun, shared with the icon names), `app/src/components/calculator/ammo-view.ts` (list, view,
names), `ammo-panel.tsx` (the panel in the tabs "Main weapon" and "Secondary weapon"), state `build.ammo`
and `build.loadout.secondary.ammo` in `lib/builds.ts`, tests in `app/tests/ammo.test.ts`.

### Table chain

A gun has an ammo slot (accessory slot 8, `GunSlotType` BULLET). Its accessory is fixed (the slot's
default, `not_removable`); the player chooses the bullet item that it loads ("Can be modified in the
Backpack to change Weapon Accessory and Ammunition types").

| Value | Source |
|---|---|
| ammo slot of a gun | `weapon_accessory_data[gun_no].accessory_seq_no` → `gun_accessory_slot_params_data[(seq, 8)]`: `slot_default_accessory_no` (e.g. `810_ar_ammo_lv1`), `accessory_res_map_no` |
| caliber | `gun_accessory_bullet_params_data[(res, accessory)].use_bullet_no` (`pt_ammo_pack`, `ar_ammo_pack`, `smg_ammo_pack`, `lmg_ammo_pack`, `sr_ammo_pack`, `sg_ammo_pack`, `bow_ammo_pack`, `crossbow_ammo_pack`, heavy weapons: `gl_`, `rpg_`, `ft_`, `nail_ammo_pack`) |
| bullets of a caliber | `gun_accessory_bullet_map_data[use_bullet_no].item_no_lst` |
| accessory of a bullet | `gun_accessory_item_to_accessory_map_ex_data[(item, slot accessory)]`, else `gun_accessory_item_to_accessory_map_data[item]` |
| affixes, buff | `gun_accessory_base_params_data[accessory].affix_name` → `gun_accessory_attr_data[affix_name]`: `affix_list` [[affix, value]], `passive_buff_id` |
| name, quality, icon, text | `item_data[item]` (`icon` in `item_icon_new/`; the arrow `icon_bolt` in `bullet_icon/`) |

Scripts: `game_common/guncore/GunAccessoryHelper.get_use_bullet_item_lst` (the chain up to the item list),
`dcs_extend/component/shoot/SubCompGunAccessoryServer` (`switch_ammo_bullet_no`: the slot keeps its accessory,
`select_item_no` is the bullet; `_get_single_accessory_relate_affix`: the ex map first, then the item map,
`affix_list` and `passive_buff_id`; `_add_accessory_affix_imp`: the affixes go to the attributes with the
gun's item id as the source, the buff is cast at level 1; `on_shoot_gun_add` / `on_shoot_gun_remove`: while
the gun is the gun in hand).

### The bullets (svn 2464723)

Every caliber of the guns has the same four bullets (one accessory per kind, `810_ammo_new_*`), all
crafted at the workbenches:

| Bullet (medium caliber; pistol, sniper rifle, shotgun alike) | Quality | Affixes | Passive buff |
|---|---|---|---|
| Copper Ammo (`810_ammo_new_lv0`) | 1 fine | – | – |
| Steel-Core Ammo (`810_ammo_new_lv1`) | 2 rare | Attack +8 % (D0101), Psi Intensity +8 % (D4101) | – |
| AP Ammo (`810_ammo_new_lv2`) | 3 epic | Attack +15 %, Psi Intensity +15 % | 290000810: DMG against shields +20 % (`species_field_dam_add_rate_*` of 8 species; not in the model) |
| Demolition Ammo (`810_ammo_new_boom`) | 3 epic | Attack +15 %, Psi Intensity +15 % | 290000800: the structure DMG type (`destruction_type` 14; not in the model) |

Bows and crossbows: Arrow (0), Steel-Tip Arrow (2, +8 % / +8 %), Armor-Piercing Arrow (3, +15 % / +15 %,
shields), Demolition Arrow (3); bows also the Toilet Plunger (1, no bonus, buff 290000820: the target's
move speed −30 % for 10 s on hit). Heavy weapons: MGL Grenade (2) and Red Plasma Grenade (4), RPG7 Rocket
Shell (2) and Red Plasma Rocket Warhead (4): structure and vehicle DMG +30 % (D1101, D5200; not in the
model); Flamethrower and Nail Gun: one bullet without a bonus. G17 - Water Gun: Purified Water (1, no bonus)
or Sea, Dirty and Polluted Water (0, Attack +25 %).

The other bullets of the tables are not loaded by a gun of the calculator: the calibers `*_ammo_pack_rust`
(guns of another mode: Crude, HV, Incendiary Ammo), and the old bullets in the calibers of the turrets
(`ar_ammo_turret`, `sg_ammo_turret`, gun_no 12000004–12000009): Copper, Steel and Tungsten Ammo and the
nine special AP bullets of tier 5 (Precision, Smart, Disintegrating, Blasting, Illusion, Phantasmal,
Suppression, Penetration, Peregrine; `ammo_lv5_a` … `_i`). **Smart AP Ammo** (290000200: "Attack +10 % for
3 s when Shrapnel, Bounce or The Bull's Eye triggers") is one of them: no gun of the calculator can load it,
so the 8 effects that check it (the keyword trees, e.g. `buff_110500000_1`) stay "not available in the
build", as before. The ammunition is no source of `buff-sources.ts`: `gun_accessory_attr_data` holds the
Smart AP buff too, and no tree checks the buffs of the current bullets.

### Formula

The Attack affix D0101 is attribute D01 `attack` of type 2 with effect range 1 ("all"): a rate change of
the player's attribute with source GUN_ACCESSORY, on the same level as the style and the Attack of the
mods and other buffs: one sum, attack = W × (1 + Σ Attack %), W = base × (1 + calibration roll) (see
"Calibrations", "Attack: two levels"); the calculator's bucket `attackPct`. Only the roll (D0102, effect
range "equip") multiplies the base. The Psi Intensity affix D4101 is D41
`skill_power` of type 2: the bucket `psiPct`, one sum with the build's Psi Intensity %. Both count only for
the gun that loads the bullet (`ammoBonuses`, added by `computeBuild` like `calibBonuses`). Example: a
calibration roll of +50 % with AP Ammo: × 1.5 × 1.15 (the roll multiplies); with Rapid Shot (−10 %) too:
× 1.5 × (1 + 0.15 − 0.1) = × 1.575, not × 1.5 × 1.15 × 0.9 (until "Attack: two levels" the calculator
took × (1 + 0.5 + 0.15 − 0.1)). The weapon card shows × (1 + bullet) on its DMG (a UI number), the
attribute has the bullet in the sum. Static effects of the passive buff on
the player would count too (`ammoEffectInModel`); the bullets of the guns have none.

### In the calculator

- Per gun one choice, the main weapon's in `build.ammo`, the secondary weapon's in
  `loadout.secondary.ammo` (`{ item }`). `item` "" is the default: the best bullet of the caliber, by
  quality, then by the sum of the affixes in the model, then in the game's order (AP before Demolition: the
  same values, AP also hits shields harder). The user can choose a lower one (the select lists the
  caliber's bullets); special bullets have no own rarity scale: Demolition is a bullet of the same quality,
  the Toilet Plunger one of quality 1, so the select is enough.
- Another weapon: the same kind (e.g. Steel-Core of the new caliber), else the best one of at most the
  chosen quality, else the best (`ammoOf`).
- `withAmmo(g, build)` puts the bullets into the guns of the game data at the start of `evaluateBuild`,
  `simOfBuild` and `OptEngine.create`; the screen calls `ammoWeapon` for the main weapon. The comparison
  shows the bullets of both guns.
- The inventory keeps no ammunition: it belongs to the build. The optimizer has no ammo axis: it keeps the
  build's bullet like the other fixed parts.
- Without the ammo tables (an older snapshot or own data of an older app) no bullet counts, as before.

### Data

The eight tables of the chain are new for the app (`AMMO_TABLES`, literal keys: the snapshot keeps
them), so `SNAPSHOT_SCHEMA` is 5: an older snapshot is incompatible until `npm run snapshot:update`. The
trees of the passive buffs come with the closure (their ids are numbers of `gun_accessory_attr_data`).
The icons of the bullets (`ammoIconNames`: the calibers of the guns of the calculator, not the turrets';
`ICON_TABLES` has `equip_data` and the tables of the ammo slot; the arrow `icon_bolt` is in the new icon
folder `bullet_icon/`) are not in the icon pack of svn 2464723: they need a new export (data-snapshot.md,
section 10); until then the panel shows its glyph.

### Numbers before / after

Before, the calculator counted no ammunition (as Copper Ammo). Older builds get the best bullet now (AP
Ammo, Attack and Psi Intensity +15 %); the numbers rise by 15 % when the build has no other Attack %, less
with other Attack % (one sum). (Since "Attack: two levels" the calibration roll is no part of that sum: the
bullet's +15 % weighs × (1 + roll) more; see "Calibrations".) Simulation, 30 % weakspot hits, no mods or armor (Copper → AP):

| Weapon | DPS before | DPS now |
|---|---|---|
| KAM - Pioneer | 1,660 | 1,910 (+15.0 %) |
| ACS12 - Pyroclasm Starter | 1,773 | 2,039 (+15.0 %) |
| DE.50 - Wildfire | 1,993 | 2,269 (+13.8 %) |
| DBSG - Doombringer (Attack stacks) | 3,391 | 3,768 (+11.1 %) |
| SN700 - Finale | 1,470 | 1,678 (+14.2 %) |
| Recurve Bow | 506 | 582 (+15.0 %) |
| MGL, Flamethrower, G17 - Water Gun | unchanged | (the best bullet has no bonus in the model) |

The tests of other features that compare fixed numbers (`calc-jobs`, `scenario*`, `buff-sources`,
`weapon-trait`) run without the ammunition (`g.ammo = null`, the old Copper numbers).

### Assumptions and open points

- The weapon's base damage (`gun_preset_attack`) is taken without a bullet: the bonus comes from the
  loaded bullet. The weapon card itself shows the damage with the bullet: × (1 + its Attack %), see
  "Calibrations", "The weapon card"; the attribute has it in the sum with the style and the buffs (SN700 -
  Finale with Rapid Shot and AP Ammo: Attack 1,977, card 2,166; in-game-checks.md).
- The Psi Intensity of the bullet counts for the gun in hand only, like the calibration: the deviation's own
  hits get it too while the gun is in hand (the attribute is the player's).
- The passive buffs (shield DMG, structure DMG, the plunger's slow) are text only. Bullets are not
  consumed: the magazine and the reload do not depend on the stock.
- The best bullet is chosen by quality: for the G17 - Water Gun that is Purified Water (no bonus).

## Reload efficiency

Code: `app/src/lib/damage.ts` (`reloadTime`, `reloadTimeOf`, `ReloadSpec`, `RELOAD_EFF_MIN` / `_MAX`,
`DamageInput.reloadEff` / `.reload`, `DamageResult.reloadSeconds` / `.reloadBase`, `roundHalfEven`),
`app/src/lib/weapons.ts` (`reloadSpecOf`), `app/src/lib/mods.ts` (bucket `reloadEff` of
`weapon_reload_time_reduce`), `app/src/lib/simulation.ts` (`startReload`, `SimResult.reloadSeconds`),
`app/src/lib/calibration.ts` (the style's value is a bucket value of its weapon); tests in
`app/tests/reload-efficiency.test.ts` and `app/tests/reload-time.test.ts`.

### Formula (game scripts)

`dcs_extend/component/shoot/SubCompGunParamsServer._update_reload_loop_time` (bytecode read with
`tools/opcode_map.py`; the same code is `dcs_extend/common/shoot_utility.get_reload_add_bullet_time_value`):

```
init   = a · v0² + b · v0 + c                 v0 = gun_base_params_data.reload_loop_affix_value
s      = weapon_reload_speed × (1 + weapon_reload_speed_add_rate)
server = (a · s² + b · s + c) / (1 + weapon_reload_time_reduce)      → reload_loop_time_server
reload_loop_time_add_rate_server = (init − server) / init
reload_add_bullet_time_server    = server × reload_loop_time_rate   (the moment the rounds go in)
```

a, b, c: `gun_reload_formula_template_data[reload_loop_template_no]` (`reload_sr`: 0.00012, −0.034,
4.85). The client takes the reload time as front swing + `reload_loop_time_server` + back swing
(`shoot_new/pawn/reload/SubCompReloadBase.get_reload_total_time`).

- **Division**, not × (1 − x): the dev blog of 2.3.1 ("Reload Efficiency +15 %: 3.634 s → 3.16 s") is
  the sniper template with v0 = 42: 3.634 s, / 1.15 = 3.160 s.
- **Sources add up**: every source changes the one attribute `weapon_reload_time_reduce` (Q24,
  `value_type` 1, a rate); the calculator sums them in the bucket `reloadEff` (mods, armor and set
  bonuses, hides, cradle, food, deviation traits, weapon traits, the calibration of the weapon in hand).
  A calibration's +15 % and a set's +15 % are / 1.30, not / 1.15 / 1.15.
- **Bounds and rounding**: every attribute ends in `AffixUtils.adjust_attr_val`
  (`CompPropertyFormula._base_calc_attr_imp`): clamped to `char_property_data` min / max (here −0.9 …
  10), then `round(x, 3)` for a rate and `int(round(x))` for an absolute value (Python's round: halves
  to the even neighbour). The value itself is (init + absolute changes) × (1 + rate changes)
  (`_calc_attr_by_base_formula`).
- **Reload speed** (`weapon_reload_speed_add_rate`, Q12, min −10, max 99; `weapon_reload_speed`, Q19)
  goes through the quadratic formula. No item of the calculator has it (census below): not modelled.
- The swing times: `_update_reload_front_swing_time` sets front × (1 − add_rate) / (1 + x) and
  `_update_reload_back_swing_time` back × (1 − add_rate) × (1 − x), with 1 − add_rate = server / init
  = 1 / (1 + x) without a reload speed: the front swing / (1 + x)², the back swing × (1 − x) / (1 + x)
  (at least 0). Only 22 guns have swing times (pump shotguns, grenade launchers). See "Reload time".

### In the calculator

- Average model: cycle = magazine time + `reloadTimeOf(reload, reloadEff, magazine)` (`computeDamage`;
  hand-made inputs without the parts: `reloadTime(reloadSeconds, reloadEff)`); the result shows
  "Magazine + reload" with the shorter time and a row "Reload Efficiency +x %: 3.68 s → 3.2 s".
- Simulation: the reload of each weapon (main and secondary) takes the time with the Reload Efficiency
  of the moment it **begins** (after the interval of the last shot): the static value of the build plus
  the changes of the trees at that moment (`values(arm).weapon.reloadSeconds`). A buff that ends before
  the reload begins does not count; one that starts during the reload does not shorten it; one that a
  reload removes ("until you reload") still counts for that reload. The result line gives the mean time of a
  reload ("A reload takes 3.13 s on average").
- Effect modes as everywhere (see "Simulated effects and assumptions"): static values count in both
  models; effects of a tree that runs are simulated; events without a simulation are assumptions with
  uptime (Glide Pants).
- The calibration: before its own division of the weapon's reload time, now a bucket value of the
  weapon (`calibBonuses`), so it adds up with the build; alone the numbers are the same (Rapid Sniper
  +15 %: 3.682 s / 1.15 = 3.2 s). Each weapon keeps its own calibration.

### Census (svn 2464723, all items of the calculator)

`weapon_reload_time_reduce` in the effects of 871 mods (level 17, with shiny), 23 sets, 174 parts,
71 hides, 8 hide sets, 87 cradle overrides, 112 foods, 102 deviation traits, 94 calibrations, the
weapon traits:

| Kind | Effects | Examples (game text) | Mode |
|---|---|---|---|
| state, always | mod sub-attribute "Reload Efficiency +9 %" (100 mods); set bonuses Renegade Set (1) +10 %, Bastille Set (2) +15 %, Ghost Link Set (2) +15 %; Compound Bow - The Burden of Betrayal "Reload Efficiency +100 %"; 18 calibration effects (Rapid Assault Rifle +7.5 / +10 %, Rapid Sniper +10 / +15 %, Light SMG and 16-Gauge (Lightweight) +24 / +32 / +40 %, Heavy SMG, Heavy Assault Rifle, 20-Gauge −7 / −10 %, Precision Crossbow −12 / −15 %) | static |
| state with stacks | Phantom Hand (deviation trait): "The higher your Deviant Power, the faster you reload, up to +15 %" (+1.5 % × 10) | assumption (stacks, default 10) |
| state of the fight | Work of Proficiency (helmet): "When reloading with an empty magazine, Reload Efficiency +5 % … Resets with the next reload"; DBSG - Doombringer: "When all bullets hit a non-Metas unit under The Bull's Eye … Reload Efficiency +8 % for 15 s, up to 3 stacks" | simulated |
| event | Glide Pants: "After sliding, Reload Efficiency +100 % … for 2 s" (`skill_checker`); Agent Set (4): "After killing an enemy, gain Reload Efficiency +20 % … Lasts until you reload" | assumption (Glide Pants); simulated (Agent Set: its tree runs, without kills of the melee cycle it is off) |
| keyword tree | Precision-shooting mask (AS16001, buff 366001000) in the tree of Fast Gunner (6 traits: R500 - Memento, ACS12 - Netherworld, MPS5 - Primal Rage, MG4 - Wrath Of Hades, MG4 - Predator, R500 - Hunter): "each Fast Gunner: Reload Efficiency +8 %, up to 10 stacks, removed on reload or switch" | not modelled (keyword trees do not run) |

Total: 125 effects (100 + 3 + 1 + 18 static, 1 with stacks, 2 simulated states, 2 events) and 1 branch of a
keyword tree. Hides, hide sets, cradle and food have none.

Related attributes (see "Magazine" below for what changed):

- "Magazine Capacity +x %" of Lonewolf Set (1), Stormweaver Set (2), Gravity Tide Set (2): count now.
- The shiny effects of Overflow, Quick Toss and Quick Comeback ("Magazine Capacity +5 %"): text only;
  their trees add 0.05 rounds (see "Magazine").
- Renegade Set (4): runs in the simulation now (see "Magazine").
- `weapon_reload_speed_add_rate`: in 309 logic trees, none of an item of the calculator (e.g. buff
  499006360 "+20 % for 10 s", buff 302151800 "−50 %").

### Numbers before / after

T5 ★1, 30 % weakspot hits, 60 s, expected values (sim DPS; tests `reload-efficiency.test.ts` and the
"older builds" tests):

| Build | before | after | why |
|---|---|---|---|
| KAM - Pioneer, Slow and Steady (shoes) | 2,252 | 2,367 | its sub-attribute Reload Efficiency +9 % |
| KAM - Pioneer, Fortune's Favor | 1,755 | 1,845 | the same |
| KAM - Pioneer, Work of Proficiency | 1,894 | 2,038 | +9 % static, +5 % at each empty reload (simulated): 2.8 s → 2.46 s |
| KAM - Pioneer, Glide Pants | 1,660 | 2,062 | +100 % at 100 % uptime: 2.8 s → 1.4 s |
| KAM - Pioneer, Agent Set (4) | 1,892 | 1,892 | simulated: no kills (average model 1,964 → 2,117) |
| SN700 - Finale, Glide Pants | 1,197 | 1,544 | 3.6 s → 1.8 s (optimizer with 50 %: 1,503; before it did not pick the pants, now they rate above the plain bottoms) |
| SN700 - Finale, Ghost Link Set (2) | — | 3.6 s → 3.13 s | (3.682 s → 3.2 s with the reload of the template) |
| SN700 - Finale, Rapid Sniper + Ghost Link Set (2) | 3.6 s / 1.15 | 3.6 s / 1.30 | one sum |
| DBSG - Doombringer, no mods | 2,293 | 2,398 | the trait's stacks: mean reload 2.1 s → 1.94 s |
| ACS12 - Pyroclasm Starter, Bastille Set (4) | 2,803 (average 2,791) | 3,029 (2,974) | Bastille Set (2) +15 % |

The numbers of this table are before the reload of the template ("Reload time" below; e.g. the
"older builds" tests: Slow and Steady 2,367 → 2,372).

### Reload time

**What the game uses.** The server and the client time a reload with `reload_loop_time_server` (the
template, above): `SubCompReloadPlayer._start_reload_normal` (client) registers the end of the reload at
front swing + loop × `reload_time_rate_empty` (an empty magazine) + back swing;
`SubCompReloadServerPlayer.reload_add_clip` (server) puts the rounds in at the loop ×
`reload_time_rate_empty` × `reload_loop_time_rate_empty` (an empty magazine) or ×
`reload_loop_time_rate`; a gun with `clip_reload_mode` 2 (`GunReloadType.RELOAD_ONE_BY_ONE`: 21 of 352
guns, pump shotguns and grenade launchers) loads one round per loop. The table's `reload_loop_time` is
read only by `GunCoreHelper.get_weapon_other_attr`: the reload time of the weapon card of the game
(front + `reload_loop_time` + back), a text. The reload speed `weapon_reload_speed` is the gun's affix
`reload_loop_affix` with `reload_loop_affix_value` (`SubCompGunAttr._add_weapon_reload_speed_affix_and_value`).

**In the calculator** (`weapons.ts reloadSpecOf`, `damage.ts reloadTimeOf`): the reload of an empty
magazine (the fight always empties it): full reload = front + loop × `reload_time_rate_empty` + back;
one by one = front + rounds × loop + back (rounds: the magazine with its bonuses). Without the template
the table's `reload_loop_time` (fallback). The weapon panels show this time (not the card's). The
simulation takes the same time (`DamageResult.reloadSeconds`). The snapshot of the site needs the template table:
`SNAPSHOT_SCHEMA` 3 (see data-snapshot.md).

**Differences** (99 guns of the calculator, T5 ★1, 30 % weakspot hits, 60 s, expected values; the
table's time → the game's time; sim DPS):

| Change of the reload time | Guns |
|---|---|
| shorter by more than 10 % | 5 (Compound Bow, Critical Pulse −21 %, RPD −13 %, KAM - Abyss Glance, KVD - Icebreaker −10 %) |
| −10 … −2 % | 9 |
| ±2 % | 11 (KAM - Pioneer 2.8 → 2.79 s, AWS.338 3.6 → 3.63 s) |
| +2 … +10 % | 34 (SN700 - Finale 3.6 → 3.68 s, M416 2.34 → 2.46 s, MPS5 2.34 → 2.53 s) |
| +10 … +50 % | 34 (AUG 2.34 → 3.0 s with `reload_time_rate_empty` 1.15, DE.50 1.78 → 2.34 s, P90 2.16 → 3.0 s, Flamethrower 2.6 → 3.64 s) |
| more than +50 % | 5 one by one: MGL 7.0 → 10.6 s, S870 - Sandstorm 2.1 → 4.87 s, DP12 / DB12 0.54 → 6.62 s (the table: one loop; 12 rounds × 0.46 s + swings) |
| no table time | QBJ97 (0 → 2.34 s) |

Median +7.5 %. Sim DPS: median −3.1 %, 73 guns change by more than 1 %, 44 by more than 5 %. Examples:
M416 1,335 → 1,335 (the last reload ends after the fight either way), MPS5 1,345 → 1,280, AUG 1,408 →
1,270, DE.50 1,265 → 1,121, KV-SBR 1,407 → 1,298, DBSG - Doombringer 2,398 → 2,607, Compound Bow 795 →
992, DP12 2,287 → 1,377, MGL 1,267 → 905; SN700 - Finale 1,197 → 1,197 (average 692 → 687), KAM -
Pioneer 1,660 → 1,660 (average 1,631 → 1,633).

### Magazine

- **Size**: (base + absolute changes) × (1 + Magazine %), within 1 … 9999, `int(round(x))` with
  Python's round (above): 10 × 1.25 = 12.5 → 12 (before `Math.round`: 13), 8 × 1.1 = 8.8 → 9
  (`damage.ts roundHalfEven`).
- **Set bonuses** with the affix Q1101 (`weapon_magazine_size`, affix type 2: percent of the base):
  Lonewolf Set (1) +10 %, Stormweaver Set (2) +15 %, Gravity Tide Set (2) +15 %. `armor.ts` took the
  bucket of `bucketOf` for every affix (type 2 too), so they were "other"; now `bucketOfBase` as for the
  mods: `magazinePct`. KAM - Pioneer with Lonewolf Set (1): 40 → 44 rounds, 1,660 → 1,742 sim DPS;
  ACS12 - Pyroclasm Starter with Bastille (4) + Lonewolf (1): 8 → 9 rounds (sim 3,029 → 3,082, with the
  reload of the template).
- **Shiny effects** of Overflow, Quick Toss and Quick Comeback ("Magazine Capacity +5 %", buffs
  589803000, 589809000, 589811000): `NodeChangeAttr` `weapon_magazine_size` `value_type` 1, value 0.05.
  `value_type` 1 is an absolute value (enum `LostSanValueType` of `sunshine2/.../LogicEffecEnum`:
  1 绝对值, 2 百分比 "1 = 1 %"): +0.05 rounds, rounded away. They stay text (not checked in the game).
- **Renegade Set (4)** (buff 370083200): after a reload `NodeAddAmmunition` (beyond the magazine) of
  floor(magazine) × load, load = 0.6 × weakspot hits / rounds of the last magazine (at most 0.3); the
  counter restarts with the reload, the rounds of the last magazine are the magazine after the reload
  (with the extra rounds). The set bonus has no effect of the damage model, so it was no root of the
  simulation; now a set bonus whose tree has `NodeAddAmmunition` runs (`sim-calc.ts addsAmmunition`).
  The extra rounds are whole rounds (`Math.trunc`, an assumption). KAM - Pioneer, Renegade Set (4),
  30 % weakspot hits: 1,761 → 1,878 sim DPS (397 instead of 372 shots); every hit a weakspot: 40, then
  52 rounds per magazine. The average model does not count it.

### Assumptions and open points

- The reload time is that of an empty magazine (the fight always empties it); one by one: a loop per
  round, the last round's `reload_last_bullet_rate` (2 guns) and a break of the reload by a shot are
  not modelled.
- The rounds go in before the end of the reload (`reload_add_bullet_time_server`, × 0.75 … 0.93);
  the simulation fills the magazine at the end of the reload and fires after it.
- The reload speed (`weapon_reload_speed_add_rate`) is not modelled (no item of the calculator).
- An assumption with an uptime counts linearly in the sum: T / (1 + x + u · y), not the mean of
  T / (1 + x + y) and T / (1 + x).

## Shot cycle

Code: `app/src/lib/damage.ts` (`shotCycle`, `magazineSeconds`, `shotSpecOf`, `ShotCycle`,
`DamageInput.shotCycle` / `.plugSpeed` / `.postFireReduce` / `.cancelDelay`, `DamageResult.shot`, the
bounds `FIRE_RATE_*`, `PLUG_SPEED_*`, `POST_FIRE_*`), `app/src/lib/weapons.ts` (`shotInterval`,
`plugTime`, `shotsPerPlug`, `shotIntervalOf`), `app/src/lib/mods.ts` (buckets `plugSpeed`,
`postFireReduce`), `app/src/lib/scenario.ts` (`cancel`, `cancelDelay`), `app/src/lib/simulation.ts`
(`shoot`: the interval of each shot; `Arm.plugShots` / `.plugUntil` / `.plugBroken`),
`app/src/lib/sim-log.ts` (`LogPlug`, `SimLog.plugs`); tests in `app/tests/shot-cycle.test.ts`.

Weapons with a bolt pull (拉栓, `plug`): the bolt-action sniper rifles (SN700, AWM, AWS.338) and the
pump shotguns (S870, DP12 / DB12). All other guns (semi-automatic sniper rifles HAMR, M82A1, SR2000,
WA2000, SKS, EBR-14; bows and crossbows; the automatic and semi-automatic guns) have none.

### Formula (game scripts)

Fields of `gun_base_params_data[gun_no]`:

| Field | Meaning |
|---|---|
| `single_time_interval`, `auto_time_interval`, `burst_time_interval` | I0, the seconds between two shots of the fire mode (`default_shoot_mode` 1 single, 3 auto; no gun of the calculator has 2 burst) |
| `plug_time` | P0, the seconds of a bolt pull or pump |
| `shoot_time_to_trigger_plug` | n: a bolt pull after every n-th shot (bolt-action and S870: 1, DP12 / DB12: 2, 0: none) |
| `shoot_back_swing_time(_plug)` | the way back to idle after a shot; it does not block the next shot (the calculator uses it only for the moment a switch can start) |
| `weapon_rpm_affix_value` | the card's RPM = 60 / (I0 + P0 / n) |

Bytecode (read with `tools/opcode_map.py`; disassemblies of the research kept outside of the repo):

```
SubCompGunParamsServer.update_shoot_interval:    I = I0 / (1 + weapon_rpm_add_rate)        (shoot_loop_time_server)
SubCompGunParamsServer._update_shoot_plug_time:  P = P0 × (1 − weapon_plug_speed_add_rate)
CompShootBase.on_fire_imp:  the fire step takes I; with IS_PLUG_GUN_BIT and a bolt pull due
                            (shoot_gun_plug_map[item]): I × (1 − weapon_shootbackswing_plug_time_reduce)
CompShootBase.on_plug_imp:  then a timer of P (_on_plug_end_cb clears the bolt pull)
CompShootPlayerClient._check_base_condition_valid: no shot while a bolt pull is due, none before
                            now − last_shoot_time + 0.01 ≥ I, none in the steps ShootFrontWing and ShootPlug
SubCompGunRuntimeParamsBase._update_shoot_num_to_trigger_plug: after each shot the counter + 1 (mod n);
                            at n and with rounds left (cur_clip_left_client > 0) a bolt pull is due;
                            the reload resets the counter (update_runtime_data_when_reload_finish)
dcs_extend/common/shoot_utility.get_gun_shoot_interval: I0 + P0 / n (the card)
```

So, with I = I0 / (1 + fire rate), P = P0 × (1 − Bolt-pulling Speed), r = Reduced Post-Fire Delay:

```
a shot with a bolt pull after it:   T = max(I, I × (1 − r) + P)
a shot without (n > 1, the others): T = I
the magazine of m rounds:           m × I + floor((m − 1) / n) × (T − I)   (no bolt pull after the last round)
then the reload                     (see "Reload efficiency")
```

Bounds (`char_property_data`, `AffixUtils.adjust_attr_val`: clamped, then `round(x, 3)`):
`weapon_plug_speed_add_rate` (Q22) −10 … 0.999, `weapon_shootbackswing_plug_time_reduce` (Q23) 0 … 0.8,
`weapon_rpm_add_rate` (Q09) −0.9 … 5 (the calculator clamps the fire rate but does not round it).

**The fire rate shortens only I**, not the bolt pull. The weapon card of the game
(`get_gun_shoot_attr_weapon_rpm`: 60 / ((I0 + P0 / n) / (1 + fire rate))) scales the whole cycle, so it
shows more than the fight has: SN700 with fire rate +20 %: card 48 RPM, fight 60 / (0.5 / 1.2 + 1.0) =
42.4 RPM.

Check of the formula: 60 / (I0 + P0 / n) rounds to the card's RPM for all 105 guns of the blueprints
(SN700 0.5 + 1.0 = 1.5 s = 40 RPM; AWS.338 0.54 + 0.95 = 40.3; S870 0.37 + 0.38 = 80; DP12 0.355 +
0.4333 / 2 = 105; SOCR 0.1166 s auto = 515; G17 - Water Gun 0.1465 s single = 410), test
`shot-cycle.test.ts`.

### In the calculator

- **Weapon** (`weapons.ts`): `shotInterval` (I0 of the default fire mode), `plugTime`, `shotsPerPlug`.
  `rpm` stays the card's value (weapon panels, knowledge base). A hand-made weapon without the fields:
  60 / rpm, no bolt pull.
- **Average model** (`computeDamage`): `shotCycle` with the fire rate, the bolt speed, the Post-Fire
  Delay and animation canceling of the scenario; the fire rate of the result is 60 / the mean seconds
  per shot ((n − 1) × I + T) / n; the burst DPS uses that mean; the magazine time has no bolt pull
  after the last round; the keyword gets one chance per shot of the magazine (firing share = magazine
  × mean / cycle). Fast Gunner's fire rate (a factor of its own) also shortens only I. The result
  shows a row "Bolt pull: 0.25 s + 0.5 s → 0.75 s" (the fire step, the bolt pull, the time to the next
  shot) for a gun with a bolt pull.
- **Simulation** (`shoot`): the interval of each shot with the values of that moment: T after a shot
  with a bolt pull (every n-th, with rounds left), else I; after the last round I, then the reload. A
  weapon switch during a due or running bolt pull breaks it: when the gun is drawn again, the full P
  runs before its next shot (`_break_relate_state_plugging` keeps `shoot_gun_plug_map`; the timer
  starts again with the whole `shoot_plug_time_server`). A switch can start after
  `shoot_back_swing_time` as before.
- **Replay**: the log has the bolt pulls (`SimLog.plugs`: from the end of the fire step to the end of
  the bolt pull; `done` false: broken by a switch). The event log shows "Bolt pull SN700 · 0.5 s", the
  timeline darkens them lighter than the reloads, the magazine card shows a bar while one runs.
- **Buckets** `plugSpeed` and `postFireReduce`: one sum of all sources each, like every bucket (the
  calibration of the weapon in hand, mods, armor, cradle, food, deviation, own bonuses); they are no
  longer "Not in the damage model". On a gun without a bolt pull they count but change nothing.

### Census (svn 2464723, all items of the calculator)

- `weapon_plug_speed_add_rate` in 7 logic trees: 303500100 (the style Rapid Sniper), 30350010100,
  30350010300, 342202000 (+10 % with fire rate +10 % and Crit DMG +40 %), 342301200, 343501000
  (+50 %), 499006360 (+20 % with reload, ADS, draw); `weapon_shootbackswing_plug_time_reduce` in 3:
  303500100, 30350010100, 30350010200. Only 303500100 belongs to an item of the calculator; no table
  refers to the others (`kb:find` finds none of them).
- The affixes Q2200 ("Bolt-pulling Speed +x %") and Q2300 ("Reduced Post-Fire Delay +x %") exist in
  `affix_prototype_data`, but no item rolls them (no mod, armor part, hide, cradle override, food or
  calibration pool refers to them).
- **Sources: 3 calibration blueprints, 6 effects**: Rapid Sniper rare (30399154, buff 303500100 level 1),
  epic (30399157, level 2), legendary (30399160, level 3), each with Bolt-pulling Speed and Reduced
  Post-Fire Delay. Mods, sets, armor parts, hides, cradle, food, deviation traits and weapon traits:
  none.

### Rapid Shot Style

`gun_correct_print_data` `correct_style_id` 2, values from `buff_level_data` and the trees
(`NodeChangeAttr`):

| Blueprint (weapon type) | Buff | Rare | Epic | Legendary |
|---|---|---|---|---|
| Rapid Sniper (5, all sniper rifles) | 303500100 | Bolt +30 %, Post-Fire Delay −30 %, Reload Efficiency +10 %, Attack −7.5 % | +40 / −40 / +15 / −10 | +50 / −50 / +15 / −10 |
| 12-Gauge (2, shotguns) | 303200300 | fire rate +15 %, aiming speed +35 %, Attack −7.5 % | +20 / +50 / −10 | +25 / +50 / −10 |
| Rapid Assault Rifle (4) | 303400100 | fire rate +10 %, Reload Efficiency +7.5 %, Attack −7.5 % | +15 / +10 / −10 | +20 / +10 / −10 |
| P22 (1, pistols) | 303100200 | fire rate +15 %, Magazine +24 %, Attack −10 % | +20 / +32 / −15 | +25 / +40 / −15 |
| Rapid Machine Gun (6) | 303600200 | fire rate +5 %, accuracy −35, after 2 s of fire +5 % | +7.5 / −50 / +7.5 | +10 / −50 / +10 |

All of them count now except the aiming speed (`aiming_speed_add_rate`: the ADS time, not in the
damage model) and the accuracy. On a semi-automatic sniper rifle Rapid Sniper gives only Reload
Efficiency and the Attack malus (no bolt pull: the Post-Fire factor works only when a bolt pull is due).
On a pump shotgun the 12-Gauge fire rate shortens only I: S870 +25 % gives 88.8 RPM (+11 %), not 100.

### Animation canceling (combat scenario)

A community technique, no official value, not measured in the game (sources: Reddit "Any way to
animation cancel while sniping?" and "Small issue with sprint to interrupt gun cocking", both about
September 2024; Devs Talk June 2025 on the Post-Fire Delay; videos 2024–2026): right after a shot the
player taps a movement key, rolls or leaves and re-enters the scope. In the scripts:
`CompShootPlayerClient.exit_relate_state` calls `_recover_broken_plug_when_relate_state_exit` when the
player leaves shooting, aiming, scoping, reloading, plugging or the over-the-shoulder view; with a bolt
pull due that does not run yet, the flow jumps to ShootPlug at once (`jump_flow_action`), so the rest of
the fire step (the Post-Fire Delay) is skipped. The bolt pull itself cannot be skipped, and the shot
interval I stays a lower bound:

```
canceling on:  T = max(I, δ + P)        δ = the reaction time from the shot to the cancel
```

- Scenario values: "Animation canceling" on / off (default off) and the reaction time δ in s (default
  0.1, 0 … 1). Off: the formula above. In the shared editor of the calculator and the optimizer dialog,
  with the note "Community technique, no official value; not measured in the game".
- Only guns with a bolt pull; the last round of a magazine has no bolt pull, so nothing to cancel.
- **Decision**: one switch, no separate zoom cancel. The cancel by scope (leave and re-enter the ADS)
  may cost the front swing of the re-aim (`ads_time` ≈ 0.25 s; the step ShootFrontWing blocks a shot),
  but how the flow orders it with the bolt pull is not decoded; which state a short movement tap ends
  is not decoded either. A player who cancels by scope can set a larger δ (e.g. 0.35 s).
- Assumptions: the cancel always works, after every shot with a bolt pull, with the same δ; server
  latency is not counted.

### Numbers before / after

T5 ★1, 30 % weakspot hits, 60 s, expected values, no mods or armor; "Rapid": the style's legendary
blueprint with the Attack roll at its maximum (+50 %, style −10 %); canceling δ = 0.1 s. RPM of the
result / average model sustained DPS / simulation DPS:

| Build | before | after |
|---|---|---|
| SN700 - Finale | 40 / 687 / 1,197 | 40 / 755 / 1,470 (no bolt pull after the last round: 6 instead of 5 magazines and 3 shots) |
| SN700 - Finale, Rapid | 40 / 1,068 / 2,150 | 80 / 1,705 / 2,952 |
| SN700 - Finale, canceling | — | 54.5 / 896 / 1,612 |
| SN700 - Finale, Rapid + canceling | — | 100 / 1,872 / 3,274 |
| AWS.338 - Bullseye | 40 / 1,153 / 1,438 | 40.3 / 1,267 / 1,544 |
| AWS.338 - Bullseye, Rapid | 40 / 1,780 / 2,261 | 80.5 / 2,849 / 3,422 |
| AWS.338 - Bullseye, Rapid + canceling | — | 104.3 / 3,172 / 3,887 |
| S870 - Sandstorm | 80 / 1,366 / 1,485 | 80 / 1,416 / 1,485 |
| S870 - Sandstorm, 12-Gauge | 100 / 2,290 / 2,399 | 88.8 / 2,237 / 2,261 |
| S870 - Sandstorm, canceling | — | 125 / 1,727 / 1,733 |
| DB12 - Raining Cash | 105 / 1,552 / 2,806 | 105 / 1,603 / 2,858 |
| DB12 - Raining Cash, 12-Gauge | 131.3 / 2,579 / 4,267 | 119.8 / 2,560 / 4,267 |
| DB12 - Raining Cash, canceling | — | 135.1 / 1,776 / 3,015 |
| M82A1 (semi-automatic) | 85 / 729 / 755 | 84.5 / 726 / 740 (I0 = 0.71 s: 84.5 RPM, the card rounds to 85) |
| M82A1, Rapid Sniper | 85 / 1,157 / 1,222 | 84.5 / 1,153 / 1,222 (only Reload Efficiency and Attack) |

Other guns change only by the interval of the data instead of the card's rounded RPM (ACS12 0.333 s:
180.2 instead of 180 RPM, +0.1 %). The Finale B.P. reference number of the other sections (1,197 sim
DPS) is 1,470 now; their tables keep the numbers of their time. The optimizer with the calibrations as
its only axis (sustained) picks Rapid Sniper legendary for the Finale (test).

### Assumptions and open points

- The default fire mode of each gun (`default_shoot_mode`); other modes are not offered.
- After the last round the reload begins after I (the fire step), as before after the interval.
- The bolt pull is the same with and without aiming; sprinting ("Sprint to Interrupt Gun Cocking",
  `SPRINT_BREAK_PLUG`) is not modelled.
- Bows (`IS_ACC_STRENGTH`: drawing the string) and crossbows: interval and reload as before.
- Animation canceling: see above (reaction time, no zoom cost, always successful).

## Food and drinks

Code: `app/src/lib/food.ts` (data, rules, state, `foodBonuses`), `components/calculator/food-view.ts`
(list, view, result), `food-panel.tsx` (section 3d), state `build.food` in `lib/builds.ts`, tests in
`app/tests/food.test.ts`.

### Table chain

| Value | Source |
|---|---|
| items | `item_use_para_data[item]` with `related_func` "food" and `buff_effect_list` (888 food items, 390 with buffs) |
| food or drink | the buff's `buff_params.unique_tag`: "2" (`buff_unique_tag`: 食物-生存类效果, the food effect), "3" (食物-行动类效果, the drink effect); `cuisine_common_data[item].cuisine_type` 1 food, 2 drink agrees for the regular dishes |
| name, quality, icon | `item_data[item]` (icons in `item_icon_new/`, `item_icon_sea/`, `item_icon/`, `item_icon_rubbish_new/`) |
| text | `buff_level_data[(buff, 1)]`: `buff_name`, `buff_desc` + `desc_value` |
| duration | `buff_params.life_time` (1800 s for most, 3600 s for a few resistance dishes, 300–1200 s for some) |
| effect | the logic tree with `BuffEvaluator`: the value is `(effect_rate + 1) × value` (`NodeGetBuffRate`: the extra rate of a Creative Cooking dish, 0 for a normal dish) |

Only buffs with unique tag 2 or 3 are offered (other buffs of the items: "Canned", "Iceshake",
"Gastric Discomfort", raw ingredients). One entry per buff: other items with the same buff
("Customize" variants, other recipes) are named in the entry and found by the search. 112 entries
in svn 2464723 (80 food, 32 drinks), 26 with effects in the damage model, the rest text only (HP,
resistances, movement, gathering).

### Rules

- `CompBuffMgrBase._unique_check` (dcs_extend): one buff per `unique_tag`; a new buff with the tag
  destroys the old one (`destroy_buff_by_index`). So one food effect and one drink effect; a new
  dish replaces the old dish effect.
- Chef class: `cast_buff` skips the unique check when `is_prof_food_hunter()` and the item is food or
  a drink (`_is_food_hunter_buff`: `cuisine_type` 1 or 2). The class text ("Glutton") says: up to two
  food effects and two drink effects; the limit of two is not in the tables that were read
  (`food_hunter_external`), it is taken from the text and the guides.
- The same buff twice is one buff (`_get_exist_buff_index`: refreshed, `buff_max_stack` −1).
- The panel: a click eats a dish; with full slots of its kind the oldest one is replaced, the same
  buff gives a note. The switch "Chef" allows two of each; off keeps the newest.

### In the calculator

The effects are counted like the cradle: `computeFood` gives the view and the bucket values
(`foodBonuses`), the own bonuses included; the switch "Use food" (`build.food.on`, missing = on)
leaves the items chosen but counts none (result, simulation, comparison; the comparison marks it
"off"). The buff's own life time is the time of the dish, not a condition: an effect that lasts as
long as the buff has no duration of its own (Weapon Pro: static). In the simulation a dish whose
buff has a conditional effect runs as a root, like a cradle override (Weakening Hex: Vulnerability
+5 % for 10 s on hit), the rest are static values or assumptions (Cool Head: Sanity above 80 %).

Examples: Crumbly Bread (Weapon Pro, Weapon DMG +25 %), Whimsical Drink (Weapon Amplifier, Weapon DMG
+10 %; another Whimsical Drink item has Status Enhancement, Status DMG +25 %), Bone-in Deviated
Sausage (Boss Scourge, DMG against bosses +15 %). KAM - Pioneer with the calibration above: 2,732
DPS, with Crumbly Bread 3,416, with the drink too 3,689.

### Assumptions and open points

- The Creative Cooking of the Chef (ingredient buffs of `diy_forge_choice_material_data` with the
  sub tags 300–308, "Success Bonus" buffs 404001300–404002600, `effect_rate` of the dish) is not
  offered: their effects can be entered as own bonuses.
- Food buffs with an effect that the evaluator cannot read (Build Smash: Crit DMG per keyword
  trigger; Delicious Mix: a random range) are text only.
- The food lasts the whole fight (30 min against 60 s).

## Combat scenario

Code: `app/src/lib/scenario.ts` (the scenario, its rules per condition, the automatic distance,
`maxStaminaOf`), `app/src/lib/buff-effects.ts` (the conditions of the trees: HP thresholds of the
player and the target, HP scaling, stamina thresholds and levels, airborne, height, distance,
enemies nearby; `effectValue` with the scenario; the caps `BuffEffect.limits`),
`app/src/lib/damage.ts` (`capsOf`, `cappedInput`, the falloff), `app/src/lib/sim-tree.ts` (HP
checks with the scenario's HP, distance checks with its distance),
`app/src/components/calculator/build-calc.ts` (`buildAutoDistance`, `buildMaxStamina`,
`resolveScenario`), `app/src/components/calculator/sim-calc.ts` (mode "scenario"),
`scenario-panel.tsx` (UI: the section in the calculator after the target, and `ScenarioEditor`, the
inputs that the optimizer dialog shares); tests in `app/tests/scenario.test.ts`,
`app/tests/scenario-distance.test.ts` and `app/tests/scenario-stamina.test.ts`.

The scenario of a build (`BuildData.scenario`, strings as typed) holds one value per quantity that
effects depend on and that the fight itself does not have. The calculator, the simulation, the
comparison and the build optimizer use the same values, so two effects for contradicting states
(Lunar "the lower your HP …" and Slow and Steady "HP above 90 %", or the Falcon Set "Stamina over
90" and a Jungle Wolf mask "Stamina below 60") never count together.

| Value | Default | Decides |
|---|---|---|
| Player HP (%) | 100 | HP thresholds of the player (`attr_percent_comp_checker` hp / max_hp or real_max_hp, `attr_value_checker` hp), and "the lower your HP" (`NodeRelateAttrChange` with `src_attr` hp, `src_check_type` 3: `tar_standard_value` per `src_standard_value` % of lost HP, up to `tar_value_restriction`; whole steps, an assumption) |
| Time in the air (%) | 0 | `state_checker` in the air states 2, 29, 40, 83, 95, 110, 111 (one check counts once); `enter_state_checker` of a jump: off at 0 %, else an assumption |
| Height above the target (m) | 0 | the Downstar sub-attributes (below) |
| Hits from behind (%) | 0 | `attacker_hit_angle_checker` (the Mirror sub-attributes) |
| Shield (% of max HP) | 0 | the player's shield: `attr_percent_comp_checker` sum_field / field / temp_field to max_hp (a threshold in %), `attr_value_checker` and `field_value_checker` on a shield attribute (an absolute value: any shield is above the small thresholds of the data, 0 and 1,000), and levels per share of the shield (`NodeChangeAttr` whose `extra_level` is floor(sum_field / (max_hp × p %)): Crescent, a level per 4 %, full at 40 %) |
| Distance to the target (m) | empty: automatic, the full-damage range of the guns | the falloff of the guns, `NodeDistanceDamage` (Wild, Distant Strike), `NodeGetAoiEntity` of enemy units with a count check (Secluded Strike, Head-on Conflict), `NodeCompareVector` of a hit's attacker and victim in a tree that runs (Precision Load); see "Distance to the target" |
| Stamina (% of the max) | 100 | the player's stamina: `attr_value_checker` sp (points: stamina / 100 × max stamina), `attr_percent_comp_checker` sp / max_sp (a threshold in %), levels per share of lost stamina (`NodeChangeAttr` whose `extra_level` falls with sp / max_sp: Power of Striving); see "Stamina" |
| Max stamina (points) | empty: automatic, 100 + the Max Stamina of the hides, food and deviation traits | the absolute stamina thresholds ("at least 120"); see "Stamina" |
| Animation canceling (on / off, reaction time in s) | off, 0.1 s | the time of a shot with a bolt pull: max(I, δ + P) instead of max(I, I × (1 − r) + P); only guns with a bolt pull; a community technique, no official value (see "Shot cycle") |

The defaults are the character that the simulation assumed before (full HP and stamina, on the
ground, the same height, hits from the front, no shield, no falloff). Older builds get them.

**Rule per effect** (`scenarioRule`): the share of every condition of the scenario (a threshold: 1 or
0; airborne, behind: the share; height: min(height, cap) / cap; HP scaling: the steps reached / the
cap; distance: the value at the distance / the value at `max_distance`; enemies nearby: 1 or 0),
multiplied. "Decided": every other condition is neutral (the weapon type). Then the effect is
**determined by the scenario** (mode `scenario`): it counts with the share, the user's uptime does not
count, and the row shows "Scenario: on / off / 40 %" instead of the uptime control (stacks stay). An
effect with other conditions too (a kill, a trigger with a duration) stays an assumption with
uptime × share; at a share of 0 it is off and shown as determined by the scenario. In a tree that
runs, an HP check of the player is simulated: the interpreter reads the scenario's HP
(`RuntimeHost.playerHp`, `SimInput.scenario`), `analyzeBuff` no longer marks it as an assumption
(`hpChecker`; a check with a `target_id` pin of another unit stays one). Effects with a height, a
direction or an HP scaling are never "simulated" (the fight has no such quantity): the static values
count them with their share.

**Shields.** One value, fixed for the fight, because the data has thresholds ("Shield above 30 % of Max
HP", "at least 40 %"), levels per 4 % and "while you have a shield" (a switch or a share of time would not
decide the thresholds). The simulation has no shield (`field` and `sum_field` are 0 in the
interpreter): effects with a shield condition are never "simulated", the static values count them with
the scenario (`NOT_IN_FIGHT`). Effects that create a shield (Savior Set, Rejuvenating, the deviation
traits Shield Charge, Chrono Shield …, food) do not change the value: the user sets the shield that the
build keeps. A check of the target's shield (Shield Breaker: `field_type_1` of the hit target) is the
condition `targetShield` and stays an assumption.

In the list "Effects in the simulation" a buff whose conditional effects the scenario decides is
"Set by the scenario" (instead of "Average").

**Limits** (documented in the UI): the player's HP, shield and stamina are fixed. The simulation follows no healing, no HP
costs (e.g. Blood Frenzy, HP loss of effects) and no damage taken: an effect that changes the HP does
not change the scenario. "When HP changes" events (`NodeAttrChangeTask` on hp: Against All Odds,
Savior Set) stay assumptions. Airborne is a share of time, not phases of the fight: the static values
count it as an expected value (as an assumption with an uptime).

### Fortune's Favor (and other effects on hit properties)

Data: buff 589116000 (helmet core, "Cannot deal Weakspot DMG. Crit Rate +10 % and Crit DMG +30 %")
has on its entry flow a `NodeLimitAttr` `weak_dam_rate` ≤ 0 (priority 5) and the change of crit
rate and crit DMG. So the game does not stop weakspot hits: it caps the attribute Weakspot DMG at 0 %.
In the formula a weakspot hit is (1 + crit × Crit DMG + weak × Weakspot DMG): with the cap it deals
the damage of a normal hit (`unit_part_weak_dam_rate` of the body part and the keyword's own
`keyword_proc_weak_dam_add_rate` stay: other attributes). The hit info of the game sets `is_weak` /
`weak_attack` from the body part (`CompBeHitCommon._calc_damage`, names of the code), so "on a
weakspot hit" triggers still fire. Effective weakspot rate for the damage: 0.

In the calculator: `BuffEffect.limits` (caps of the entry flow without a condition), `slotCaps` of the
mods for the average model, `staticLimits` of every limit root for the simulation; `DamageInput.caps`
(`capsOf`: weak_dam_rate, crit_rate, crit_dam_rate, attack_type_dam_add_rate_remote; the highest
priority wins, equal priorities the smaller cap); `computeDamage` applies them, also after the changes
of the trees (the simulation adds them to the input). The result says "Weakspot DMG is capped at 0 %".
Numbers (KAM - Pioneer, no other mods, T5 ★1): normal hit 198.7, weakspot 198.7 (without the mod
182.0 / 282.1); DPS at 30 % weakspot hits 1,755 (before the cap 2,019); in the optimizer the mod's
rating at 30 % and 100 % weakspot hits is the same (1,760; before 2,024 and 2,641).

Other effects that force or forbid a hit property (all trees of the calculator's items):

| Effect | Data | In the calculator |
|---|---|---|
| Fortune's Favor | `NodeLimitAttr` weak_dam_rate ≤ 0 | cap (above) |
| "next shot(s) count as weakspot hits" (Old Huntsman Boots 365005000/365005100, 300400100, 550000181) | `NodeWeaponEffect` `non_weak_convert_to_weak_rate` 1 | not in the damage model (3 trees, no optimizable item) |
| deviation skills (Butterfly's Emissary …: every hit a weakspot hit) | `non_weak_convert_to_weak_rate` in the skill's buff | simulated: the skill window (`SimSkill.window.weakspot`); with Fortune's Favor such hits deal normal damage |
| SN700 - Gulped Lore | `NodeRelateAttrChange` weak_dam_rate → Blast keyword crit DMG | the conversion reads the capped attribute |
| keyword crit enables (`keyword_proc_crit_enable_*` ≤ 1), Gas-tight Helmet (1 Shrapnel hit part) | `NodeLimitAttr` | flags; the hit parts as before |
| "cannot crit, cannot strike weakspots" of status damage | text of the keywords | the formula (status damage has no weakspot) |

### Conditions of the effects

Counted over the logic trees (with the buffs they cast) of every item the calculator knows (svn
2464723): 871 mods (core, sub-attributes, shiny), armor sets and parts, hides and hide sets, cradle
overrides, food, deviation traits, weapon traits and the keyword trees: number of buffs with the
condition anywhere in their trees (also defensive effects). Mod = mod buff (a sub-attribute buff is
one buff for all mods of its suffix).

| Condition | Buffs (mod / set / part / hide / cradle / food / deviation / trait / keyword) | Mapping |
|---|---|---|
| player HP threshold | 48 (10 / 6 / 1 / 22 / 3 / 1 / 3 / 2 / 0) | scenario: player HP |
| player HP scaling ("the lower your HP") | 9 (6 / 1 / 0 / 2 / 0 …) | scenario: player HP |
| HP change event | 3 (Against All Odds, Savior Set, MPS5 - Primal Rage) | stays an assumption |
| target HP | 4 (MPS5 - Primal Rage, keyword trees: Break Bounce in the Bounce tree); `NodeBuffIfTask` with `NodeCompareFloat` of hp / max_hp: 10 effects (320000301, Overclock: Power Surge, in the Power Surge tree of 8 traits, 2 calibrations and the Yellow Painted Mask) | stays an assumption, start uptime = the share of the HP range ("below 30 %": 30 %; see "Checks of other buffs") |
| airborne (states, jump, `on_air_dist_trigger`, `check_avatar_is_ground`) | 46 (4 / 1 / 0 / 26 / 4 / 3 / 8 / 0 / 0) | scenario: time in the air; metres in the air (Gravity Tide Set) and stacks of the time in the air (cradle Tactical Leap): see "Combat and metres in the air" |
| height (Downstar) | 4 mod buffs (582100000–582103000) | scenario: height |
| from behind (Mirror) | 4 mod buffs | scenario: hits from behind |
| weapon switch (state 45) | 18 | simulation |
| magazine (`cur_clip_left`) | 17 | simulation |
| enemy class (`unit_prototype_checker`), target status | 16, 12 | the class of the target section (see "Checks of other buffs"; not set: decided only when every enemy class answers alike, else an assumption); the simulation reads the same class; target status: the status buckets, the target section and the simulation (see "Status of the target"; a check of a keyword's buff: off without the keyword) |
| buff of another item (`buff_checker` on a buff that no build can have) | 46 effects (25 in the damage model) | off, text only with "event buff" or "not available in the build" (see "Checks of other buffs") |
| kill | 13 | assumption (melee kill switch: simulation) |
| shield of the player (`field_value_checker`, sum_field, field, temp_field) | 23 (8 / 2 / 0 / 2 / 4 / 1 / 5 / 0 / 1): Crescent and Crescent Deviant Energy sub-attributes, Ardent Shield, Enduring Shield, Rejuvenating, Savior Set, Shield Protection, Advantage Barrier, Deviant Energy Defense, Starry Bubble Tea, Shield Charge … (damage effects: only Crescent; the others are defensive) | scenario: shield |
| shield of the target | 1 (Shield Breaker) | stays an assumption |
| combat state (`fight_status_checker`) | 20: 19 "out of combat" (2 mods, Scout Set, 14 hides, 1 cradle override, 1 food; 6 effects in the damage model: Scout Set (3), Starfall Fox Skin ×2, 3 more hide masks), 1 "in combat" (a hide) | simulated: combat from the first hit, out after 6 s without one; static values: in combat always, out of combat never (see "Combat and metres in the air") |
| stamina: a state (threshold in points or %, levels per stamina lost, a share of the stamina) | 16 (1 / 1 / 0 / 13 / 0 / 0 / 0 / 1 / 0): Power of Striving, Falcon Set, 12 hides, the hide set Impacter, Wrench | scenario: stamina (see "Stamina"); Impacter and Wrench: text only |
| stamina: an event (sprinting, rolling / vaulting, a sidestep, a dash) | 14 (0 / 1 / 1 / 6 / 2 / 1 / 2 / 1 / 0) | assumption (see "Stamina") |
| sanity, temperature, food / water, carry weight | 12, 17, 11, 6 | assumption |
| dream zone, survival values, scene, weather, day / night, team, Deviant Power | 28, 13, 6, 3, 4, 8, 7 | assumption (no optimizable mod or part) |
| deviation summoned (`summer_checker`, entity type 4) | 8 | simulated: the build's combat deviation (Deviation Master) |
| reload state (`enter_state_checker` / `state_checker` 18) | 10 | simulated (see "Reload state and elemental hits") |
| throw (`enter_state` 68), shooting, dying | 2, 3, 4 | assumption |
| a miss (`NodeBulletMissEvent` / `bullet_miss_checker`, `NodeAttackEmptyEvent`) | 5 (0 / 0 / 0 / 0 / 0 / 0 / 1 / 2 / 0; calibrations 2): Frugal Style (pistol, sniper rifle), the traits of Memento and Brahminy (a shot that hits no enemy), the deviation trait Efficient Rapid Fire (Deviant Power) | scenario: hit rate (see "Hit rate"); simulated |
| moving, crouching, rolling, swimming, aiming (scope), sprinting, dash | 6, 3, 6, 10, 3, 5, 1 | assumption (hides, traits, deviations; no mod) |
| enemies nearby (`NodeGetAoiEntity`) | 7 (2 / 2 / 1 / 0 / 1 / 0 / 0 / 1 / 0) | enemy units (`camp_type` 8) with a check of the count (Secluded Strike: none within 7 m, Head-on Conflict: one within 7 m): scenario, distance; the count as stacks (Heavy Duty Set, per enemy within 10 m, defensive: `NodeSetBuffStack`, the stacks stay an assumption); any unit (`camp_type` 99: Burning Wrath "enemies with Burn within 20 m", Fire Rune Boots, Snow Panther Set's sentries, R500 - Hammerhead Shark's chain around the target): an assumption as before |
| distance (`NodeDistanceDamage`) | 5 mod buffs (Distant Strike core 589317000; Wild 582401000, 582402000, 582404000, 582405000) | scenario: distance |
| distance of damage taken (`NodeDistanceDamageReduce`) | 1 (Wild 582403000, "non-player DMG taken from beyond 15 m −12 %") | text only (defensive) |
| distance of two positions (`NodeCompareVector`) | 4 (Precision Load 589330000 "a weakspot beyond 50 m"; Ferocious Charge 589414000 "a kill within 10 m"; the deviation trait Distant Strike 384010500 "a hit beyond 15 m": Deviant Power; Blast 110800001 compares its own blackboard positions) | a hit's attacker and victim: the scenario's distance in the simulation; a kill: the distance of the kill (below); others: not run |
| falloff (`dis_dam_rate`, `dis_damage_value1/2` of every gun) | every gun | scenario: distance |
| buff of a weapon trait (`buff_checker` on the `buff_id` of a weapon's `fixed_skill_code`) | 15 (0 / 0 / 1 / 0 / 0 / 0 / 0 / 6 / 8): Glide Pants (the two bow traits); 8 keyword trees (13 trait buffs: their branches for one weapon); 6 weapon traits (their own buffs) | the weapon in hand (below); in the damage model: 1 effect (Glide Pants, Fire Rate) |

Decisions: the scenario has the quantities that optimizable items (mods, armor parts) depend on and
that one number decides: the player's HP, shield and stamina (Crescent; Power of Striving, the Falcon Set; Elemental Havoc, Slow and Steady, Rush Hour, Lunar, the
盈律 sub-attributes, Bastille and Treacherous Tides Set), the time in the air (Aero), the height
(Downstar), the hits from behind (Mirror), the distance to the target (the falloff, Wild, Distant
Strike, Secluded Strike). More enemies than the target and the target's HP stay assumptions. **The target's HP** gets no value: the effects in the game texts are a pet's traits
(`live_stock_trait_data`: "after attacking a target with HP above 80 % / below 50 %"), enemy affixes
(`combat_affix_data`: "the lower the enemy's HP …"), the mark of the deviation Lethal Rabbit
(`deviation_skills_data`, its own skill), Overclock: Power Surge (entry 9903, no item of the
calculator), MPS5 - Primal Rage (a weapon trait) and Break Bounce (mod, "a bullet hits an enemy above
50 % HP: final DMG +X %": the mod stores a blackboard value that the Bounce keyword tree reads, which
the calculator cannot evaluate). None is in the damage model of an optimizable item, so a value for
the target's HP would change nothing. The evaluator still tells the target's HP from the player's (a
check with a `target_id` pin of the hit target: condition `targetHp`), so such an effect never
follows the player's HP.

### Downstar

"Downfall" is no name in the game data (the English text 陨落 "Downfall" is a UI word). The suffix
family of mods is **Downstar** (坠星; frames 11 Downstar and 17 Downstar Deviant Energy, lower body
and shoes; `activation_mapping` [11, 17]). Its sub-attributes (entries 2200–2203, buffs
582100000–582103000) give a base value (Weapon DMG +6 %, Crit DMG +15 %, …) and "increased by up to
3 % / 7.5 % … against enemies standing at a lower level than yourself (max at 5 meters)": a
`NodeChangeAttr` of a highland attribute (`attack_type_highland_dam_add_rate_remote` 0.6,
`highland_crit_dam_rate` 1.5, `element_type_highland_dam_add_rate_*`, `attack_type_highland_dam_add_rate_dot`:
percent per metre of height) and a `NodeLimitAttr` `max_dam_add_height` ≤ 5 (priority 0). The formula
graph has the leaves `attack_delta_position_height` and `max_dam_add_height` only as outputs: the game
code adds the bonus. The rule: the extra counts only with a height advantage, per metre up to 5 m.
There is no rule "only one active" (`multi_buff_limit` 7: every Downstar mod adds its part, as the
other sub-attributes; `unique_tag` is only set on food and a few other buffs, not on mods or armor).

In the calculator the highland attribute goes into its bucket (Weapon DMG, Crit DMG, Elemental DMG,
Status DMG) with value = rate / 100 × cap and the condition "height" (`highlandBucket`): at 0 m (the
default) the extra is off, so older builds keep their numbers (the highland attributes were not in
the damage model before). The optimizer rates it with the build's height (a hard rule: at 0 m a
Downstar mod rates as without its extra; test "Downstar …").

Other rules of the data that the optimizer keeps: one mod and one armor part per slot; a core effect
exists for one slot only (`main_entry_no` of the 102 core effects: never in two slots), so a core
buff (`multi_buff_limit` 1) cannot count twice; deviation traits one per group, food one per
`unique_tag` and kind, a cradle override once (all as in the calculator; they are not optimized).

### Distance to the target

One value for the fight, in m (`Scenario.distance`, `ScenarioState.distance`). It replaces the
field "Distance" of the bonuses (the falloff only): one quantity, one control. Everything that
depends on the distance to the target uses it:

- **Falloff** of every gun (`falloffFactor`: 1 up to `fullRange`, linear to `minFactor` at
  `minRange`; the calibration's range rate scales both).
- **`NodeDistanceDamage`** (Wild, Distant Strike): `value` + `increase` per whole `interval` m
  beyond `distance`, while the threshold `op` of `distance` holds, up to `max_distance` (beyond it
  the value at `max_distance`). The effect's value stays the one at `max_distance` (as before); the
  rule gives the share `f(d) / f(max_distance)` (`distanceShare`), decided by the scenario. Wild
  (level 5): a static +12 % Weapon DMG (+30 % Crit DMG) and −0.8 % (−2 %) per metre beyond 5 m
  (`op` 2, greater), at most −8 % (−20 %) from 15 m: +12 % at 5 m, +8 % at 10 m, +4 % from 15 m.
  This reads the negative `increase` as the data says (the text "+4 % … per metre closer" describes
  the same numbers from the other side). Distant Strike: from 20 m (`op` 0) +20 % Weakspot DMG and
  +1 % per metre, +40 % from 40 m. Whole steps: an assumption (the game's rounding is not known).
- **Enemies within n m** (`NodeGetAoiEntity` of enemy units, `camp_type` 8): the target is the enemy
  of the fight, so the count is 1 at a distance of at most n m, else 0. A check of the count in a
  `NodeBuffIfTask` (`NodeCompareInt` on `entity_count`; the "False" branch negates it) is decided:
  Secluded Strike ("no enemy within 7 m": on beyond 7 m), Head-on Conflict ("an enemy within 7 m",
  defensive). Other enemies than the target are not in the scenario: a crowd around a sniper is an
  assumption the user cannot set (a limit). AOI nodes of any unit (`camp_type` 99, usually with a
  filter) stay assumptions.
- **`NodeCompareVector` of a hit** (Precision Load: "a weakspot hit on a target beyond 50 m refills
  40 % of the magazine"): the interpreter knows the positions of the player, the target and the
  object of a kill (`NodeGetTargetPos`, the hit position `hit_pos` of a hit = the victim's); the
  player–target distance is the scenario's (`RuntimeHost.distance`), so the analysis no longer marks
  such a check as unsupported. Precision Load itself does not run in the fight yet: the simulation
  runs a mod's tree only when it has an effect of the damage model (an ammo refill has none; a limit
  of the simulation, as before). Test: the tree with the scenario's distance (60 m: a refill, 30 m:
  none).

**Kills keep their own distance** (decision). Ferocious Charge ("kill a target within 10 m") compares
the killer and the victim of its `NodeKillEvent`. The kills of the simulation are the melee kill
cycle (the ice cube of Sticky Ice Crystal at the player's feet, `KILL_DISTANCE` 2 m); the target
does not die in the fight. So the victim of a kill is never the target at the scenario's distance:
the kill check uses the distance of the kill, and without the melee kill switch Ferocious Charge
stays an assumption (a kill of another enemy, at a distance the scenario does not know).

**The automatic distance** (default, the field is empty): the farthest distance at which every gun
of the build deals full damage, the shortest `fullRange` of the main weapon and the secondary
weapon in use, after their calibration (`autoDistance`, `buildAutoDistance`; 7 m without a gun,
`FALLBACK_DISTANCE`). Why: before, an empty distance meant "no falloff", so at this distance no
build changes its falloff; and the distance effects get a distance that fits the weapon (KAM -
Pioneer 24 m, M82A1 55 m, shotguns 7 m). The calculator shows it as the field's placeholder and in
the line below ("Automatic: 24 m …"). Resolved once per build (`resolveDistance` in
`evaluateBuild`, `simOfBuild`, `OptEngine.create`; the panels get it from the calculator), so the
secondary weapon's plan uses the same distance as the main weapon's. A fixed default (for example
10 m) would have changed the falloff of every shotgun and the Wild numbers of every rifle build.

**Older builds:** `bonuses.distance` (the falloff field) becomes the scenario's distance when the
scenario has none (`restoreScenarioState(raw, legacyDistance)`); empty stays empty (automatic). Their
falloff does not change. Numbers (KAM - Pioneer, T5 ★1, 30 % weakspot hits, 60 s; test "the
automatic distance keeps the numbers …"):

| Build | before (calculator / optimizer, assumptions off) | after (both; automatic 24 m) | why |
|---|---|---|---|
| no mods | 1,660 / 1,660 | 1,660 | no falloff at 24 m |
| Wild top (2400684) | 1,788 / 1,945 | 1,788 | before: the −8 % an assumption at 100 % uptime in the calculator, 0 in the optimizer (as at 5 m) |
| Distant Strike | 2,087 / 1,894 | 2,010 | before: +40 % at 100 % uptime (as at 40 m) with no falloff; now 24 m: +24 % |
| Secluded Strike | 2,162 / 1,894 | 2,162 | on beyond 7 m (before: an assumption at 100 %) |
| no mods, falloff distance 40 m | 1,230 / 1,230 | 1,230 | the old distance is the scenario's |

At a set distance the calculator and the optimizer give the same number in both modes of the
assumptions (5 / 10 / 15 / 25 / 40 m: Wild 1,945 / 1,866 / 1,788 / 1,759 / 1,324). A build that wants
an old number of Distant Strike sets 40 m (then with the falloff of 40 m).

### Stamina

**Census** (svn 2464723; every root buff of the calculator's items with the buffs that its trees
cast: 216 mod buffs, 63 set buffs, 41 part effects, 340 hide and hide set buffs, 78 cradle
overrides, 112 food buffs, 99 deviation traits, 35 calibrations, 88 weapon trait buffs). The
stamina attributes are `sp` and `max_sp` (`char_property_data`: init 100, max 300). Conditions only
(effects that change the stamina, its costs or its recovery are no conditions: Recover Mark and
Melee Momentum restore stamina, the Falcon and Blast Sets after a kill, Valley Cowhide below 30,
several hides "Max Stamina +20").

(a) **A state: the stamina value** (16 buffs; 9 in the damage model, marked ✓):

| Kind | Buffs | Examples (game text) |
|---|---|---|
| threshold in points (`attr_value_checker` sp) | 12: Falcon Set ✓, 11 hides (7 ✓) | Falcon Set (3) "When Stamina is over 90 %, increase Crit Rate by 5 % and Crit DMG by 20 %" (the data: sp ≥ 90 points); Mountain Cowhide mask "Weapon DMG +8 % when Stamina is at least 120"; Wasteland Wolf Skin mask "Weakspot DMG +6 % when Stamina exceeds 90"; Jungle Wolf Skin mask "Weapon DMG +6 % when Stamina is below 60"; Starfall Cowhide mask "… at 120 or higher. The effect doubles while airborne"; Mountain Wool mask "Status DMG +6 % when Stamina exceeds 90"; Beach Crocodile Skin shoes "Roll Speed +20 % when Stamina exceeds 80" (text only) |
| threshold in % (`attr_percent_comp_checker` sp / max_sp) | 1 hide (text only) | Machine Core (30341103) "below 50 % of the max: Stamina Recovery +10 %; otherwise Stamina consumption −10 %" |
| scaling with the stamina | 3: Power of Striving ✓, Impacter (hide set), Wrench (trait) | Power of Striving "Weapon and Status DMG +10 %. Stamina loss grants an additional DMG boost, up to +20 %" (`extra_level` = floor(10 − sp / max_sp × 10): +2 % per 10 % lost); Impacter "Impact attacks consume all Stamina, DMG +1 % per Stamina point" and the Wrench's blunt DMG × sp / max_sp: not in the damage model |

(b) **An event: stamina is used** (14 buffs; 1 in the damage model): sprinting (`sprint_checker`:
Deer Hide, Lunar Deer Hide and Highland Deer Hide "DMG Reduction +3 / +4 / +5 % while sprinting", the
deviation trait 300017), rolling and vaulting (state 11: the Stormweaver Set (4) explosion,
Lucky Rabbit Fur "Status DMG Reduction +10 % while rolling", Dreamy Rabbit Fur "DMG Reduction +8 %
while vaulting", Propeller "Movement Speed +15 % for 3 s after rolling",
cradle 4007 and 9013, Ice Tea, the deviation trait 700006), the sidestep of Glide Pants
(`skill_checker` 304: Fire Rate +300 % with a bow ✓) and the "dash" event of Warning Sign (a
custom event of the melee weapon, not a dodge). `sp_exhausted_checker` and `NodeAttrChangeTask` on
sp occur in no item; the `on_attr_changed::sp` events of Power of Striving and Impacter only
recompute their value (the check "sp ≥ 0" always holds: no condition).

**Mapping.** (a) One value for the fight, as the player's HP: the stamina in % of the max.
A threshold in % compares it; a threshold in points (12 of the 13 thresholds are in points)
compares stamina / 100 × max stamina; a level per share of lost stamina
(`staminaLostStep`: the `extra_level` chain evaluated at 0, 50 and 100 % stamina, linear, 0 at
full stamina) gives the stacks, floor((100 − stamina) / 10) for Power of Striving (5 levels at
50 %: +10 %). The conditions `stamina` (op, value, abs) and `staminaLost` (value: % per level) are
decided by the scenario (mode `scenario`, the uptime does not count) and never simulated
(`NOT_IN_FIGHT`: the fight has no stamina; the interpreter keeps its full bar for other checks).
Thresholds for full and for low stamina exclude each other at every value.

The **max stamina** decides the points: 100 (base) plus the Max Stamina bonuses without a condition
of the hides in the build's parts, of its food (when on) and of its deviation's traits (when on);
a value below 1 is a share of the base (value_type 2: Stardust Mushroom Soup +30 %), a larger
one points (`buildMaxStamina`, `maxStaminaOf`). A bonus with a condition (Dreamfused hides in the
Dream Zone, Sealskin with a fishing rod, Lunar Wolf Skin below 30 % HP) does not count: the field
"Max stamina" overrides the automatic value (empty: automatic, as the distance). Resolved once per
build (`resolveScenario` in `evaluateBuild`, `simOfBuild`, `OptEngine.create`); the optimizer sets
it again for each genome (`buildOf`): in the inventory mode the hides follow the parts (test
"inventory mode: each genome gets the max stamina of its own hides"). Results keep the field as
typed. Falcon Set: its text says "over 90 %", the data checks 90 points; the calculator follows the
data (the same at a max of 100).

(b) **Events stay assumptions** (decision). A scenario value "sidesteps / sprints per minute" or a
share of the time would decide 1 effect of the damage model (Glide Pants with a bow, already an
assumption with its uptime, see "Buffs of weapon traits"); the other 13 are damage reduction,
movement, recovery or a melee weapon's own move. A control for one effect is not worth it, and the
fixed stamina of the scenario says nothing about the events (stamina regenerates; full stamina does
not mean "never sprints"). So, unlike "after a jump" (off at 0 % in the air), no stamina value turns
an event off. As with the shield: effects that change the stamina (restore, costs) do not change
the scenario's value.

**Default 100 %** (full stamina): the character that the simulation assumed before
(`CHARACTER_PERCENT` sp 100) and the state of 7 of the 9 stamina buffs of the damage model (the
thresholds "over 90", "at least 100 / 120"; the other two: Power of Striving and the Jungle Wolf
mask). The automatic max stamina keeps the "at least
120" hides on in builds whose hides give 20 or more Max Stamina. Builds before / after (KAM -
Pioneer, T5 ★1, 30 % weakspot hits, 60 s; test "older builds …" in `scenario-stamina.test.ts`):

| Build | before | after | why |
|---|---|---|---|
| no mods | 1,660 | 1,660 | |
| Power of Striving (shoes) | 2,430 | 2,073 | the extra counted at all 10 levels (an assumption at 100 %); full stamina: 0 levels (2,430 at 0 %) |
| Falcon Set (6) | 1,731 | 1,731 | over 90 at full stamina |
| Wasteland Wolf Skin mask (> 90) | 1,686 | 1,686 | |
| Jungle Wolf Skin mask (< 60) | 1,760 | 1,660 | counted at 100 % uptime before (a contradiction with the "over 90" effects); off at full stamina |
| Mountain Cowhide mask (≥ 120) alone | 1,793 | 1,660 | max stamina 100: 120 points cannot be reached |
| Mountain Cowhide mask and shoes, Wasteland Wolf Skin top | 1,793 | 1,793 | automatic max stamina 135 |

A build that wants an old number sets the scenario (stamina 0 % for Power of Striving, below 60 %
for the Jungle Wolf mask, a max stamina for the "at least 120" hides).

**Assumptions before and after** (every mod at level 17, armor part, whole set, cradle override and
hide in a plain part of its slot alone on KAM - Pioneer, T5 ★1, 30 % weakspot hits, 10 s; the modes
of the result, the code before and after this change):

| | assumptions before | after | to "scenario" |
|---|---|---|---|
| weapon mods | 56 | 56 | 0 |
| armor mods | 394 | 366 | 28 (Power of Striving: 2 effects of 14 mods) |
| armor parts | 5 | 5 | 0 |
| set bonuses | 52 | 50 | 2 (Falcon Set) |
| cradle | 30 | 30 | 0 |
| hides | 38 | 31 | 7 (the stamina thresholds of the masks; the Dreamfused Cowhide's Dream Zone part stays an assumption × share) |
| total | 575 | 538 | 37 |

The numbers differ from the table "Assumptions before and after" above (1,610 → 739): that one was
counted at the version of the combat scenario; the effects of later changes (weapon trait buffs,
armor bonuses that ran twice) and the hides (not in that table) change the base.

### Hit rate

One value of the combat scenario (`Scenario.hitRate`, `ScenarioState.hitRate`, default 100 %): the
share of the shots that hit. It was a setting of the simulation (`sim.hitRate`); `restoreBuild`
takes an older build's value along, so older builds keep their numbers in the simulation. The
optimizer dialog's scenario has it too.

- **Simulation**: the misses are spread deterministically (the "hit" stream of the expected mode,
  steps of the golden ratio; random in the random mode). A miss deals no damage, sends no "attack"
  event (no effect "on hit", no keyword trigger) and sends "miss": `NodeAttackEmptyEvent`,
  `attack_empty_checker` and now `NodeBulletMissEvent` (`bullet_miss_checker`) fire.
- **Average model**: the damage per shot fired is the damage of a hit × the hit rate; the keyword
  triggers (on hit) × the hit rate. Before it ignored the hit rate (the average numbers of a build
  with a hit rate below 100 % fall: DE.50 - Wildfire at 80 % 1,432 → 1,146).
- **Weakspot hits** are a share of the hits (both models): the simulation draws weakspot only for a
  hit, the average model weights the hit with it. The field "Weakspot hits" of the simulation and
  the bonus "Weakspot hits" mean the same.
- **Frugal Style** (calibration style 303110100 pistol, 303510100 sniper rifle: "After missing a
  shot, automatically reload 1 ammo. The next shot that hits gains Attack +15 %"): `NodeBulletMissEvent`
  → `NodeAddAmmunition` 1 and `NodeWeaponEffect` Attack +15 % (value_type 2) for one hit
  (`weapon_max_times` 1). Before: the evaluator did not read the event, the Attack counted always
  (static, 100 %). Now the style buff is a root of the simulation (bound to its weapon, like a weapon
  mod; `CalibratedWeapon.calibStyle`): the tree runs, the round comes back, the next hit gets the
  Attack; the static values leave the simulated effect out. Static values and the average model:
  the condition "miss" counts with the share of the misses (1 − hit rate; `calibResult` with the
  scenario).

Numbers (DE.50 - Wildfire, T5 ★1, 30 % weakspot hits, 60 s; simulation, average model in
brackets; test `hit-rate.test.ts`):

| Build | before | after |
|---|---|---|
| no calibration, 100 % hits | 1,891 (1,432) | 1,891 (1,432) |
| no calibration, 80 % hits | 1,498 (1,432) | 1,498 (1,146) |
| Frugal Pistol (★3), 100 % hits | 3,086 (2,363) | 2,810 (2,148): no miss, no Attack |
| Frugal Pistol, 80 % hits | 2,445 (2,363) | 2,483 (1,753): 111 shots instead of 102, Attack on 12 % of the fight |

### Combat and metres in the air

**Combat** (`fight_status_checker`, `state` 1 in combat, 2 out of combat; `util_const`
FIGHT_STATUS_IN_FIGHT / FIGHT_STATUS_OUT_OF_FIGHT). The game (`CompBattleInfoServer`): every hit
(`update_attack_info`, attacker and victim) calls `on_enter_fight_status` and restarts
`start_exit_fight_status`, which ends combat after `out_of_fight_time` seconds without one
(`char_property_data` init 6, polled every 0.5 s); for a player also the aggro of an enemy and a
skill of the deviation. So "out of combat" holds until the first hit and again 6 s after the last
one. The simulation follows it: the interpreter supports `fight_status_checker`
(`RuntimeHost.inFight`, event "fight" on each change), every damage of the fight (also the
preparation before t = 0: the melee weapon's heavy attacks and kills, opening shots of the secondary
weapon, the deviation's hits) is a hit. The first shot is computed before its hit lands, so it is out
of combat; the next ones are in combat (the fight has no pause of 6 s). Burst: with a cold start the
magazine's first shot gets it; with preparation the first hit of the preparation (not part of the
burst), and the search of the plan takes the better of both (decision: the game's rule, no special
case). Static values and the average model: "in combat" always, "out of combat" never (rule
"combat"); an effect whose tree does not run (Starfall Fox Skin's doubling "while airborne": the
airborne checks are assumptions) is off. The training dummy does not attack: no aggro.

Effects: 20 buffs with the check (above); 6 effects in the damage model, all "out of combat":
Starfall Fox Skin (mask: Crit Rate +10 %, doubled in the air), Scout Set (3) ("Weapon and Tactical
Item DMG +20 % when not spotted": the data checks the fight status), three more hide masks. Before:
assumptions at 100 %. KAM - Pioneer (as below): a plain mask 1,660; with Starfall Fox Skin 1,703 →
1,661 (1,724 → 1,661 at 50 % in the air); Scout Set (6) 2,125 → 1,794.

**Metres in the air** (Gravity Tide Set (3): `NodeSetAirDistParam` min_dist 5 → `on_air_dist_trigger`
casts a stack of Upper Hand 370163100, +2 % Weapon and Status DMG per stack, at most 12; a loop
removes one every 5 s; (4): +15 % above 8 stacks, 370164100). The interpreter supports the node and
the checkers: every `min_dist` metres it sends "airDist". Metres per second = the scenario's time in
the air × the run speed (`char_property_data` run_speed, 3.75 m/s; decision: no field of its own,
the scenario's share is the only quantity of the time in the air, and the run speed is the
horizontal speed of a jump while moving; gliding is faster, a limit). 0 % in the air: no stacks.
Air phases: the scenario has a share of time, no phases; after each step the simulation sends a
landing (`check_avatar_is_ground`), so the 4-piece "stop decaying after 30 m in one stay in the air"
never holds (assumption, the low side). The 4-piece buff 370164000 has an empty tree: the plan now
puts such marks of the build on the player (`isMarker`), so the 3-piece tree finds it. Static values
and the average model: the mean stacks of a fight of 60 s (`airDistStacks`, see "Turrets, weapon
type, hit events …"); the 4-piece bonus as an assumption with uptime × (share > 0).

Equilibrium (KAM - Pioneer, T5 ★1, 30 % weakspot hits, 60 s; stacks while active):

| Time in the air | m/s | (3) stacks | (3) DPS | (4) DPS |
|---|---|---|---|---|
| 0 % | 0 | 0 | 1,742 | 1,742 |
| 25 % | 0.94 | ≤ 1 (a stack every 5.3 s, one lost every 5 s) | 1,761 | 1,761 |
| 50 % | 1.9 | 5.5 | 1,919 | 1,964 |
| 100 % | 3.75 | 10 | 2,073 | 2,264 |

Before: 2,422 at every share (12 stacks at 100 % uptime; the 4-piece bonus was not counted).

**Stacks of the time in the air** (cradle 5021 Tactical Leap: +3 stacks per second in an airborne
state, −1 per second on the ground, DMG against Rosetta, Vultures and Deviants +20 % while there are
stacks). The effect hangs on "the buff has stacks" (`buff_stack_checker`), the evaluator saw no
condition: static, always on. Now `airStackRatio` finds the loops (gained / lost per second, 3) and
the effect gets the airborne condition with `linger` 3: the stacks last (1 + 3) × the time in the air,
share min(1, 4 × time in the air), decided; not simulated (the fight has no air phases). KAM - Pioneer:
1,993 at every share before; now 1,660 at 0 %, 1,793 at 10 %, 1,993 from 25 %.

Other movement: "while moving" (state 1, 6 buffs), sprinting (`sprint_checker`, 4), landing (3) have
no effect of the damage model that the scenario could decide; they stay assumptions. A check of the
other scenario quantities in other forms (stack builders instead of states, readings of hp, sp,
shields, distances in the trees of the items with an effect of the damage model): only Tactical Leap
was missed; Against All Odds (HP lost, an event) and Ferocious Charge (a kill's distance) stay as
documented.

### Checks of other buffs, the class and the HP of the target

**The finding** (Yellow Painted Mask, armor part 21012001, buff 361005000): the calculator showed
"Vulnerability +50 %" as an assumption at 100 % (ACS12 - Pyroclasm Starter, T5 ★1, 30 % weakspot hits:
1,768 → 2,754 DPS in the average model, 2,786 in the simulation). The real effect of the mask: a
kill with weapon DMG (`formula_attack_type` 2, not Bounce or Shrapnel) or with Shock status DMG
(type 4, element 3) makes an EMP at the killed enemy (`NodeAttackBox`, scale 5, at most 3 targets)
that casts Power Surge (110300000, 3 s, one hit) on what it hits; melee kills (type 1, also the ice
cube of the melee kill cycle) do not count. The 50 % come from a branch of the Power Surge tree: when
the caster has 320000300 ("Overclock: Power Surge", `mod_entry_data` (9903, 6), an entry of the
anniversary rift pool, `anniv_rift_bd_pool_data`: event mode only), 320000301 is put on the target:
`hurt_deepen_rate` +0.5 for 3 s against a boss or leader (prototypes 3, 5) below 30 % HP; minions
below 30 % are executed. Four faults of the evaluator made it count: a `buff_checker` on another buff
was a plain condition `buff` (neutral for the merge of alternatives), the HP check of the target
(`NodeBuffIfTask` with `NodeCompareFloat`) was not read, `unit_prototype_checker` was only a label,
and the default uptime is 100 %.

**Checks of other buffs** (`lib/buff-sources.ts`, `BuffEvaluator.sources`). A check "buff X exists"
holds only when something gives X. The sources: every buff id in the item tables of the calculator
(`suit_data`, `forge_choice_material_data` (hides, ids as strings), `cradle_override_entry_data`,
`item_use_para_data`, `cuisine_common_data`, `deviation_quality_data`, `deviation_combat_skill_data`,
`deviation_combat_config_data`, `gun_correct_print_data`), the passive skills of the armor and weapon
blueprints (`fixed_skill_code` → `passive_skill_data`: buff and keyword buff), the mods' entries
(`loadMods`: core effects and sub-attributes at every level, shiny effects), the keyword buffs, the
hide set master buff, and the behaviour trees of the deviations (their skills cast buffs; the
calculator gives their keys, `useSourceTrees`). Closed over the trees: every buff id in the params of
a node that is no checker (casts, traps, mounts: Frost Vortex 384160201). svn 2464723: about 2,740
buffs from about 5,900 trees (0.36 s in Node, read once per page or worker; without the deviation
trees 2,260 from 3,850). `mod_entry_data` is no source table: it also holds the Overclock entries.

An effect behind a check of X (`{ id: "buff", buffs, negate }`; "any of" lists merged; the "False"
branch of a `NodeBuffCheckerTask` negates its buff check) whose X no source gives is **off and text
only** (`AttrEffect.unavailable`, bucket "other"): never an assumption, also not in the optimizer.
The panels list it under "Not in the damage model" with "(event buff)" when X is a buff of
`mod_entry_data` (18 buffs: the Overclock entries), else "(not available in the build)". Without the
deviation trees (`useSourceTrees` not called, e.g. a bare evaluator in a test) only event buffs are
decided. A buff that a build can give stays as before: the simulation runs its tree (the interpreter
knows which buffs exist), the static values count the effect with its uptime.

Effects that are off now (all items, each buff once): 46, 25 of them in the damage model before:

| Checked buff | Effects (in the model) | Where |
|---|---|---|
| 320000300 Overclock: Power Surge (event) | 10 (10) | the Yellow Painted Mask, the Power Surge tree in 7 traits and 2 calibration styles (Vulnerability +50 %) |
| 320000400 Overclock: Frost Vortex (event) | 11 (11) | the Frost Vortex tree in traits and calibration styles (Frost Vortex DMG) |
| 320000900 Overclock (event) | 8 (0) | Fast Gunner tree (Attack, text before) |
| 290000200 Smart AP Ammo (an old bullet of the turrets: no gun of the calculator loads it, see "Ammunition") | 8 (0) | traits (Attack, text before) |
| 420101100 … 420110100 Whims (`fantasy_data`: the hallucinations of low Sanity, e.g. Magic Mushroom) | 7 (4) | cradle 5012 Chaotic Thoughts "when you have a Whim due to low Sanity" (DMG vs enemy classes); Sanity is no part of a build (a limit: in the game the effect can hold) |
| 413000200 (`new_bag_life_data`) | 2 (0) | hides, Hunger |

The traits' and calibrations' keyword branches were not counted in their numbers before (no weapon
changes: Power Surge weapons 1,463 / 1,230 / 1,768 DPS before and after); the mask and Chaotic
Thoughts were. Assumptions of the items alone on KAM - Pioneer (as in "Stamina"): armor parts 5 → 4
(the mask), cradle "simulated" 26 → 22 (Chaotic Thoughts, text now), total 538 → 537.

**The class of a unit** (`unit_prototype_checker`: `target_type`, `target_negate`): condition
`enemyClass` (`classes`, `negate`; `self` when the check is on the player: the holder or a pin to the
player, prototype 0). The target section decides (`Scenario.targetClass`, from
`TargetState.enemyClass` through `scenarioOf`): the class fits → on, else off, decided (no uptime).
Not set (the training dummy, the rule of "Target"): decided only when every enemy class (1, 2, 3, 5)
gives the same answer ("not a player": on, "a player": off), else an assumption with the uptime as
before. The simulation reads the same class (`RuntimeHost.targetClass`, also for the `target_type`
of attack checks on the target; not set: a normal enemy as before). 20 effects of the items have the
check (4 in the damage model, all "not a player" in weapon traits: decided on now, before an
assumption at 100 %).

**The target's HP** (NodeBuffIfTask whose `NodeCompareFloat` compares hp / max_hp of a unit with a
number: `hpCompare`; the "False" branch inverts the operation): `targetHp` when the unit is the
enemy, `hp` when it is the player (then the scenario's HP decides). The target's HP stays no quantity
of the scenario (the training dummy does not die; see "Conditions of the effects"): an assumption,
but its start uptime (`defaultSetting`, `targetHpShare`) is the share of the HP range in which it
holds, as if the target lost its HP evenly ("below 30 %": 30 %, "above 80 %": 20 %); the optimizer
uses it for an effect without an own setting too (instead of its 50 %).

**The mask's real effect** (decision): text only. A scenario value "kills with the weapon per
minute" that sends kill events of type 2 was checked and left out: the EMP casts Power Surge, whose
damage the calculator computes in the keyword model of a weapon with that keyword, not from a tree
cast by armor; whether the EMP at the killed enemy reaches the target is another assumption (scale
5, at most 3 targets, the distance between two enemies); and kills of other enemies would change all
kill effects (13 buffs, now assumptions with their uptime) in one step. The melee kill cycle (ice
cubes, type 1) stays as it is and does not fire the mask (`formula_attack_type` 2 or 4).
Mask after the change: 1,836 DPS (1,857 in the simulation); the rest over 1,768 is the part's stats.

### Buffs of weapon traits

A `buff_checker` on the buff of a weapon trait (`passive_skill_data[fixed_skill_code].buff_id` of
`gun_blueprint_attr_data`, guns and melee weapons, every star; `BuffEvaluator.traitBuffs`) holds only
while a weapon with that trait is in hand: the condition `weaponTrait` (`traits`: the buffs, one is
enough when the checks are "any of"; `negate`: `exist` false). The rule (`Scenario.traits`, the trait
buff of the weapon of the plan, `traitBuffsOf`): another weapon → share 0, decided, the effect is off
(no assumption); a weapon with the trait → neutral (the other conditions decide: an assumption or
simulated); weapon not known → no rule (an assumption, as before). Only the trait's own buff counts:
the buffs that trait trees cast are cast by other trees too (keyword buffs, `380070910`, `589614100`),
so "only from a trait" holds for the root buff only.

Each weapon's plan uses its own trait: the main weapon's static values, and for the secondary weapon
`LoadoutContext.armorFor` (the armor with the secondary's trait; mods are per plan already). The
calculator's panels use the main weapon's trait. Food, deviation and cradle have no such check.

**Glide Pants** (armor part 23013201, buff 363004000): after a sidestep (`skill_checker` 304,
an assumption) +100 % Reload Efficiency and +30 % movement speed; with a bow (the buffs 354702000 of
Compound Bow - The Burden of Betrayal, WS15703, and 347412000 of Recurve Bow, WS2010741200; condition
"any of") also buff 363004001: Fire Rate +300 %, bow charge time −80 %, aiming speed +10, 3 s. Before,
the bow check was "buff active" (an assumption for every weapon). Numbers (T5 ★1, 30 % weakspot hits,
60 s, sustained; the optimizer with "Count assumptions" on, 50 % uptime without an own setting, only
the bottoms free; test `weapon-trait.test.ts`):

| Weapon | without the pants | with: before (calculator / optimizer) | with: after | optimizer's best bottoms before → after |
|---|---|---|---|---|
| SN700 - Finale | 1,197 | 2,450 / 2,081 | 1,197 / 1,197 (Scenario: off) | Glide Pants (2,081) → Bastille bottoms 23001201 (1,317; 1,437 with the double count below) |
| Recurve Bow | 506 | 690 / 644 | 690 / 644 (an assumption) | Glide Pants (644), unchanged |
| Compound Bow - The Burden of Betrayal | 437 | 595 / 556 | 595 / 556 | 23010601 (561), unchanged |

Bows: guns of `weapon_type` 7 like the crossbows (Crude, Recurve and Compound Crossbow; Recurve Bow
13741201, Compound Bow 13742201), so a weapon type cannot tell them apart; the trait can. With a bow
the effect stays an assumption: the simulation knows the trait buff, but not the sidestep. No other
weapon's baseline changes (99 guns without mods, before = after).

**Found on the way: armor bonuses that run counted twice.** The simulation plan made two root
objects for a set bonus and for the effect of an armor part (one for the list of roots, one for the
effects), so the closure of the root was not found: an effect whose tree runs was not "simulated"
but static (an assumption or set by the scenario), and the tree ran in the fight too (nothing muted
it). Now one object. Example: Bastille Set (1), "HP above …: +10 %", 1,437 → 1,317 DPS on SN700 -
Finale (+10 % instead of +20 %); ACS12 - Pyroclasm Starter with the Bastille parts of
`calc-jobs.test.ts` 3,018.7 → 2,803.1 DPS. The measurements of the build optimizer above are from
before.

**Reload Efficiency** of the pants ("after sliding, +100 % for 2 s") counts for every weapon: an
assumption with its uptime (default 100 %: a slide right before each reload); see "Reload efficiency".
The numbers of the table above are without it (SN700 - Finale with the pants now 1,544 DPS).
No scenario value: the slide is an event of one part, and the uptime says the same.

### Assumptions before and after

Each mod (all 871 at level 17), armor part, whole set and cradle override alone on KAM - Pioneer
(T5 ★1, 30 % weakspot hits, 10 s), counted by the modes of the result:

| | assumptions before | after | to "scenario" | to "simulated" |
|---|---|---|---|---|
| weapon mods | 56 | 56 | 0 | 0 |
| armor mods | 1,414 | 559 | 643 | 212 (HP checks in trees that run) |
| armor parts | 14 | 14 | 0 | 0 |
| set bonuses | 88 | 80 | 8 | 0 |
| cradle | 38 | 30 | 8 | 0 |
| total | 1,610 | 739 | 659 | 212 |

133 effects more are in the damage model, determined by the scenario (the Downstar highland
attributes; before "other", not counted).

Reload Efficiency (see "Reload efficiency") adds: armor parts 14 → 15 assumptions (Glide Pants),
total 739 → 740; 2 more simulated effects (Work of Proficiency, Agent Set (4)); the static ones (mod
sub-attribute, set bonuses, calibrations) are no assumptions. Counted from the census of the effects
with `weapon_reload_time_reduce`, not with a new run of the table.

### Older builds (numbers before / after)

KAM - Pioneer, T5 ★1, 30 % weakspot hits, 60 s, default scenario (test "older builds …"):

| Build | before | after | why |
|---|---|---|---|
| no mods | 1,660 | 1,660 | |
| Slow and Steady | 2,252 | 2,252 | HP > 90 %: before an assumption at 100 %, now simulated at 100 % HP |
| Downstar bottoms | 1,906 | 1,906 | height 0 m (the extra was not counted before) |
| Aero gloves | 2,097 | 2,014 | the aerial extra counted at 100 % uptime before; 0 % in the air |
| Lunar helmet + Slow and Steady | 2,808 | 2,237 | both counted before (contradiction); at 100 % HP Lunar's extra is 0 |
| Rush Hour | 2,609 | 1,894 | "per 10 % HP lost" counted at its cap before |
| Fortune's Favor | 2,019 | 1,755 | weakspot hits deal normal damage |
| Crescent gloves | 1,988 | 1,866 | the shield levels counted with all 10 stacks before; no shield now (4 % base only) |

A build that wants the old numbers sets the scenario (HP 30 %, 100 % in the air, shield 40 % …): then
the contradicting effect is off.

### Key Gear

Data: `equip_origin_data.suit_type` of an armor part (constants of `game_common/item/EquipConst`:
`EQUIP_SUIT_FULL_TYPE`, `EQUIP_SUIT_PART_TYPE`, `EQUIP_SUIT_GOLDEN_TYPE`; the armor filter of the UI,
`ui_template_sub_filter_data` 4, has the keys 1 set, 2 single part, 3 key armor). 41 parts have
suit_type 3: the parts without a set with a fixed key effect (Cage Helmet, Gas-tight Helmet, Fire Rune
Boots, Frost Tactical Vest …). The game checks the rule when a part is equipped
(`ArmorListPanel.can_equip_suit_type`: `suit_type` against `EQUIP_SUIT_GOLDEN_TYPE` among the worn
parts, else the hint `TEXT_SPACIAL_EQUIP_HINT` "Only one key armor item can be equipped at the same
time"); the help text says "Only one key effect can be active at a time, so you can only equip one
piece of Key Gear". `ArmorPart.key`, `KEY_GEAR_LIMIT` 1 (`lib/armor.ts`).

- **Optimizer**: a hard rule (`meetsSetRule` checks it with the set rule; `fixKeyGear` repairs a genome:
  a move that puts Key Gear into a slot takes it off the other slot, which gets an option without Key
  Gear, of the set with the most pieces). The start (an older build with two) is repaired; in the
  inventory mode a slot whose items are all Key Gear also gets the empty option. Test: the search on a
  made-up space whose scorer rewards two pieces, and with the game data in both modes.
- **Calculator**: choosing Key Gear for a slot while another slot has Key Gear takes the other part off
  (its slot is emptied) and says so, as a new food replaces the oldest one; the picker marks Key Gear
  ("Key Gear · replaces …"). An older build with two keeps both parts: their stats count, only the key
  effect of the first one in slot order counts (as the game's text: one key effect at a time), and a
  warning names both. Why not refuse the choice like the game: the calculator is used to try parts, and
  the food panel already replaces; why not drop the second part of an older build: its numbers would
  change without the user's choice, the warning lets the user decide.

Other limits checked in the data: a core effect of a mod exists for one slot only (no duplicates
possible); the sub-attributes of a suffix family stack (`multi_buff_limit` 7, no "one per build");
`unique_tag` only on food (one per tag and kind, as in the calculator) and a few other buffs; deviation
traits one per group; a cradle override and a cradle buff count once; sets by pieces. The weapons (main,
secondary, melee) were not checked for a "unique" rule.

## Build optimizer

Code: `app/src/lib/optimizer.ts` (settings, search, rank check; no framework code),
`app/src/components/calculator/optimizer-engine.ts` (options, prefilter, builds, ratings with the game
data), `opt.worker.ts` + `opt-client.ts` (worker pool), `optimizer-dialog.tsx` (UI, button "Optimize" in
the build bar), `optimizer-axes.ts` (the part of a build that a gene holds, the food places) and
`optimizer-labels.ts` (names, rarity and icons of the changes); tests in `app/tests/optimizer.test.ts`
(phase 1) and `app/tests/optimizer-p2.test.ts` (phase 2, the burst's damage over time). Settings in
`localStorage` `oh-optimizer-v1`.

Phase 1 finds the 7 mods (weapon mod and 6 armor mods) and the 6 armor parts of a build (with the set
bonuses: whole sets, 4 + 2, 3 + 3, 4 + 1 + 1, no set, …). Phase 2 adds, each with a switch "optimize
too" (`OptSettings.axes`, default on; off: as in the build), the hides, the cradle overrides, the
calibrations, the food and the secondary weapon's mod (see "Phase 2: the axes"). Everything else stays
as in the build: the weapons (main, secondary, melee), the deviation, the target, manual bonuses, the
combat scenario, the simulation settings and the settings of the effects.

**Combat scenario** (see "Combat scenario"): every rating uses the scenario of the search (player HP,
shield and stamina, time in the air, height, hits from behind, distance; at first the build's). An effect that the scenario decides counts with its share
whatever the switch "Count assumptions" says (it is no assumption); an assumption with a condition of
the scenario counts with uptime × share. So a result can only use effects that the scenario allows: at
100 % HP no low-HP effect counts, at full stamina no Power of Striving extra and no "below 60"
hide, at 0 m no Downstar extra, at 0 % in the air no Aero extra (hard rules, not a penalty). An
automatic max stamina is the genome's own (its hides; see "Stamina").

The dialog has the scenario at the top as inputs (`ScenarioEditor`, the same component as the
calculator's section; a copy of the build's scenario when the dialog opens). Decision: a change in
the dialog counts only for the next search (option b), not for the build (option a). Why: the
point is to compare scenarios ("which mods at 30 % HP, which at full HP; at 10 m or at 40 m")
without changing the build each time, and a result must say which scenario it was rated with. So:

- a badge "differs from the build", "Use in the build" (copies the dialog's scenario into the build)
  and "Back to the build's";
- the results show the scenario of their search ("Scenario of this search: HP … · 25 m to the
  target", "(automatic)", "not the build's scenario: taking a result over takes this scenario
  along"); "Current build" is rated with the same scenario;
- "Take over", "Compare as B" and "Save as build" take the result with the scenario of its search
  (`OptEngine.cleanBuild` keeps the scenario as typed: an automatic distance stays automatic);
- "The build was changed since this search" also compares the dialog's scenario. Caps of effects (Fortune's Favor: Weakspot DMG ≤ 0) count at every level (the average
model through `slotCaps`, the simulation through `staticLimits`). Before the cap the optimizer rated
Fortune's Favor with its crit bonuses and the full weakspot damage (KAM - Pioneer, helmet slot free:
2,024 DPS at 30 % and 2,641 at 100 % weakspot hits; now 1,760 at both).

### Rating

- **Sustained**: the DPS of the simulation over the duration of the build (with reloads).
- **Time to kill** (only with an enemy of the game data in the target, see "Enemies"): every fight
  ends with the kill (at most 600 s); the score is the enemy's HP per second to the kill (a fight that
  does not kill: its DPS), the results show the seconds. The rank check does not try the short level.
- **Burst**: the damage of the first magazine of the main weapon (`SimSettings.burst`): the fight ends
  with its last shot; damage up to that moment counts (also keyword hits and DoT ticks until then, the
  deviation's own hits and skill hits), not the secondary weapon's (it prepares: the mark), not the melee
  damage before the fight. A bigger magazine is more burst damage (by definition). "Preparation
  allowed" (default on): what the simulation does before the first shot runs as in the calculator
  (heavy attacks and kills with the melee weapon, opening shots of the secondary weapon, deviation
  skills; the plan and the skill timings are searched for the most burst damage). Off: a cold start
  (main weapon only, plan `MAIN_ONLY`, no deviation skills). The result shows the seconds of the burst
  (last shot + one shot interval, or the last tick of the damage over time).
- **Burst with its damage over time** (`OptSettings.burstTail`, default 10 s, 0 = off; the simulation's
  `BurstSettings.tail`): the ticks of the main weapon's damage over time that the magazine put on the
  target (Burn stacks, Frost Vortex traps; Pyroclasm Starter) still count after the last shot, until they
  end, at most `burstTail` s. In this tail there are no new shots, no switches, no new keyword procs and
  no other damage (deviation hits, delayed hits, the secondary weapon); the loop ends when the main
  weapon has no stacks left. The details show the part of the tail (the same fight without it).
- **Cradle** switch (default on): off rates the build with `cradle.on = false` (and the cradle axis is
  off); "Take over" keeps the user's cradle then.
- **Assumptions** (see "Simulated effects and assumptions"): by default only what the simulation
  and the combat scenario decide counts: every conditional effect (a condition, a duration, stacks or a
  course) gets uptime 0; a simulated effect and one that the scenario decides ignore the uptime, so only
  the assumptions fall out. A condition on the weapon
  type is no assumption (the calculator decides it with the weapon: the cradle's "for shotguns").
  With the switch on, an assumption counts with the user's setting; an effect without an own setting
  (a new mod or part) gets the optimizer's "uptime without an own setting" (default 50 %), never a
  silent 100 %. A result is marked "depends on assumptions" when its lead over the current build is
  gone or less than half without the assumptions (the details rate both builds again without them).
  The deviation's own hits are a damage source, not an assumption with an uptime: they count as set.
- All levels use expected values (reproducible); the random mode of the build is not used.

Levels of a rating (`OptLevel`): `fast` the average model (`computeBuild`, about 0.15 ms per build in
Node), `short` the simulation over a third of the fight (at least 10 s; sustained only, about 1 ms),
`sim` the simulation with the plan of the switches and the skill timings of the current build fixed
(about 2 ms; each rating would else search them again), `final` the simulation as the calculator runs
it (the user's plan, "auto" searches it).

### Items

- **Source per category** (`OptSettings.itemSource`, one value per category in `OPT_CATEGORIES`;
  dialog: a switch "Inventory | Best possible" for each of **Armor** and **Mods**; stored in
  `oh-optimizer-v1`). Decision: the source is chosen per category because the inventory of a player is
  often uneven (many mods, few good parts, or the reverse), and a mixed search ("my parts, the best
  mods") shows what the next mod farm would bring. The engine reads the source of a category where it
  builds the options (`buildSpace`: `invMods`, `invArmor`); the search itself does not know it (every
  gene has its own start, -1 or an option).
  - **Armor**: the 6 parts with their hide. **Mods**: the 6 armor mods, the weapon mod, and the mod of
    the secondary weapon (axis `secMod`; it follows the mods switch).
  - **Best possible**: every mod of the slot at the mod level limit (default 17) and shiny where the
    mod has a shiny version (switch); every armor part of the slot at the highest tier and star within
    the limits (default T5, ★6). The limits belong to the category that is "best possible": the dialog
    shows the mod limits only while Mods is "Best possible", the armor limits only while Armor is.
  - **Inventory**: the mods resp. armor parts of `oh-inventory-v1` with their own level, shine, tier,
    stars and hide. A slot without an inventory item stays empty (the current item is no option); the
    dialog says so when a category has no item at all. Rules as before: one mod item sits in one
    weapon only (group `weaponMod`: the main weapon's and the secondary weapon's mod, only when Mods is
    "inventory"), one piece of Key Gear.
  - **Mixed**: the genes of an inventory category start on an inventory item, the others on the
    build's item (-1); the exclusion groups only exist where the category is the inventory.
  - **Calibrations** (decision: no category of their own, as before): the copies of the gun (with
    their tier and stars) are used only when every category is "inventory" (`calibFromInventory`: the
    former "Inventory only"); otherwise the blueprints at the roll limit are tried (the former "Best
    possible"). Why: a calibration is a part of a gun's copy, no mod and no armor part; a switch of its
    own would be a third switch for a thing that the axis switch "Calibrations" already controls.
  - **Stored settings**: an older `source` (one switch for all) is read as the value of every
    category without an own value (`restoreOptSettings`); the same for a category that is added later.
  - **Later: the deviation** is meant to be one more category: add it to `OptCategory` /
    `OPT_CATEGORIES`, to `DEFAULT_OPT_SETTINGS.itemSource` and read its source in `buildSpace`; the
    dialog and the summary list `OPT_CATEGORIES`, storage and migration need nothing else. It is not
    built yet (the deviation stays as in the build).
  - The results show the sources of the search ("Items of this search: Armor: … · Mods: …").
- **Hides** (decision): a hide is crafted into its part (`ArmorItem.hide`: the inventory keeps it with
  the part). Armor best possible: with the hide axis on, the hide of each part is a gene of its own (phase 2);
  off, it stays as in the build (the new part is assumed to be crafted with it). Armor inventory: the part
  comes with its own hide, so the hide is no axis of its own; the hide set bonuses follow the chosen
  parts and count.
- **Pins**: a pinned slot has one option, the item of the build. **Set rule**: "set X with at least N
  pieces"; the starts are repaired to meet it, moves that break it are not rated; an impossible rule is
  an error before the search.
- A changed slot starts with the default settings of its effects (as in the calculator: a new mod
  clears the settings of the slot, a new part those of `part:<slot>` and `hide:<slot>`; set settings
  stay by set).

### Phase 2: the axes

| Axis (gene kind) | Genes | Options (best possible) | Inventory | Rules |
|---|---|---|---|---|
| hides (`hide`) | one per armor slot that is not pinned | every hide with an effect for the slot (svn 2464723: 60–62); prefilter: one per family and effect signature, the highest stat bonus (HP and Psi Intensity of the part): helmet 8, mask 40, top 9, gloves 8, bottoms 8, shoes 8 | no gene (the hide belongs to its part) | the family of the hide in this slot (`buff_sub_tags`), only families whose set bonus has an effect of the damage model (cow: text only); a set needs 4 hides |
| cradle (`cradle`) | one per slot of the list (8) | the overrides of the scenario list of the build (`cradleListOf`: the list with the most of the build's overrides, else the default list; 25 overrides), all unlock stages (an end-game character), without the overrides that have no effect of the damage model for one of the guns (weapon type of the main and the secondary weapon): 12 for SN700 - Finale, 13 for KAM - Pioneer, plus "empty" | the same (overrides are unlocked, not items) | an override and a buff once (exclusion group `cradle`); the order of the slots does not count (see Search) |
| calibrations (`calib`) | main weapon; the secondary weapon when it is used | "none" and every blueprint of the gun's weapon type × every sub-attribute, the rolls at the limit `caps.calibRoll` (1 = maximum; 0.75, 0.5, 0.25, 0 = minimum): 45 for snipers, 53 for rifles, 61 for pistols | the calibrations of the inventory's copies of the gun, with their tier and stars (no copy: no gene, the build's calibration stays); one copy for one gun (group `weaponItem`) | the blueprint must fit the weapon type (`printsFor`) |
| food (`food`) | one food and one drink place; the Chef of the build (`food.chef`): two of each | "none" and the dishes / drinks with an effect of the damage model (prefilter by dominance): 22 food, 4 drinks | the same (food is no inventory item) | a buff once (group `food`, `_unique_check`); "Use food" off: no gene |
| secondary weapon's mod (`secMod`) | when the secondary weapon is used and the burst is not a cold start | "empty" and every weapon mod (as the main weapon's) | "empty" and the inventory's weapon mods; one item in one weapon (group `weaponMod` with the main weapon's mod) | it counts only when the plan uses the weapon (the build's plan below `final`, the user's or the automatic plan at `final`) |

The column "Inventory" holds when the category of the axis is the inventory: `hides` (none) with Armor,
`secMod` with Mods, `calib` only with every category (see "Source per category"); `cradle` and `food`
are no items.

The rules of the assumptions (see Rating) hold for the new items: a new override, dish, calibration
style or secondary weapon mod gets the uptime of the switch "Count assumptions" (off: 0 for an
assumption), as the mods. Since phase 2 they also hold for the build's own calibrations and the
secondary weapon's mod (phase 1 counted a conditional calibration style with its setting). A
calibration changes the gun: each genome gets its calibrated guns (cached by calibration) and, with an
automatic distance, its own distance (a range style changes the full-damage range). "Take over" takes
the result with the settings of the calculator: a new item starts with its default settings, so an
assumption that the search rated at 0 % counts at 100 % in the calculator until it is set (example:
Finale with the inventory, 13,916 DPS in the optimizer without assumptions, 15,366 in the calculator;
the optimizer with every assumption at 100 % gives 15,366 too).

### Prefilter

Only what cannot change the damage leaves, in doubt an option stays:

- a mod without an effect of the damage model and without a buff (only HP, resistances, …) is the same
  as any other such mod: the first one stays;
- dominance: two mods with the same buffs (core effect, buff sub-attributes, shiny effect, the
  conditional effects with their numbers) where every static attribute of one is at most the other's;
  two parts of the same set with the same own effect and hide where every base stat of one is at most
  the other's (assumption: more of an attribute never lowers the damage). Everything with a buff stays
  (its tree can work through triggers).

With the game data (svn 2464723) the rule removes nothing in the best mode: every mod has a core effect
with a buff and its own sub-attributes (184 · 109 · 92 · 160 · 96 · 118 · 112 mods, 29 · 26 · 33 · 27 ·
28 · 31 parts). It works on inventory duplicates (the same mod at a lower level and the same shine).

### Search

Genes: 7 mod slots and 6 armor slots and the genes of phase 2, one option index each (-1 = the item
of the current build: the start in the best mode, "keep" in the explanation). Deterministic: fixed
orders, ties keep the earlier option, the samples come from a seeded generator (`seededRandom`).
Rules of a genome (`validGenome`): Key Gear, the set rule and the exclusions (`OptGene.group`,
`excl`: two genes of a group never hold the same key: an override or its buff, a dish buff, an
inventory item).

1. **Rank check**: a greedy pass of the average model gives a good build; per slot up to 16 of its
   options in that build (seeded sample) are rated at `fast`, `short` and `sim`. Spearman's rho per
   slot; the search uses the cheapest level whose mean rho is at least 0.95 and no slot below 0.8, else
   `sim`. Per slot, because the local search picks the best option of one slot: a random sample of
   whole builds ranks well (rho 0.93–0.98) even when the average model misses the special mechanics
   that decide among the good builds.
   The rank check reports rho per kind of gene too (`RankCheck.byKind`); the rule is the same for all
   genes, so a new axis that the cheap level orders badly (one cradle slot: rho 0.34) keeps the search
   at `sim`.
2. **Starts**: the current build, every set in all its slots, for the 6 best sets the pairs 4 + 2
   and 3 + 3 (slots that only the first set has, then the shared ones), every hide family in all slots
   that have one, and the **greedy cradle**: from the best start the cradle slots emptied and filled
   one after the other with their best override (it is a start of its own; the local search swaps).
3. **Local search** from the 4 best distinct starts: one gene at a time (every option), then pairs of
   armor slots into one of the 8 best sets (a set bonus needs 2 or more pieces: one move of a single
   part cannot reach it) and 4 hides into one family (every 4 of the hide slots that have one: a hide
   set needs 4), until nothing improves (at most 6 full passes). **Candidate passes**: after a full
   pass each gene keeps its 12 best options of that scan (none when all were equal, e.g. a hide whose
   stat bonus does not count); the next passes try only these (at most 4 in a row), and a full pass
   checks the whole neighbourhood again when they find nothing. Ratings are kept by genome; the cradle
   slots are a set: a permutation of the same overrides is the same build (one key, one rating).
4. **Finalists**: the 30 best builds of everything rated, at `final`. Builds with the same coarse score
   differ in parts that do not count (a hide without effect, the mod of an unused weapon): the one with
   the fewest changes from the start is the finalist, the others are its variants.
5. **Polish**: the best final build, gene by gene, its 3 best options of the coarse level at `final`.
6. Results: the 5 best; builds with the same score (the same set pieces in other slots, an armor star
   that changes nothing, the variants of 4.) are variants of one result. "Take over" keeps the
   overrides that stay in their cradle slots.
7. Wildcards: per result and place, does the choice make a difference (see "Wildcards")?

A space of at most 256 builds (pins, a small inventory) is rated completely at `final`: the exact
optimum. The time limit (default 30 s) holds for the whole run: the search gets 70 % of it, the wildcard check
of its results and the shares of their changed slots the rest (`optimizerDeadlines`, `WILDCARD_SHARE`). The time limit and "Stop" cut the
search; the coarse search ends at 80 % of the search's share, the rest is for the finalists at `final` (30; a stop: at least 8; the polish only after a
search that ended by itself). The search then depends on the speed of the computer: only a search that
ends by itself is reproducible.

The dialog lists the changes per gene with the icons of the calculator (mods tinted, armor, hides,
calibration blueprints, food; the cradle as one change: the overrides that leave and the ones that
come, with their round icons or letters) and the share of each change (the score with the build's part
instead); the cradle's share is that of all its slots. "Why it wins" has the damage by source, the
static values, and in the burst the damage over time after the last shot.

### Workers

`OptPool`: one worker per core but one, at most 6, and one per 2 GB of `navigator.deviceMemory`: each
worker makes its own copy of the game context from the precomputed one (the same source as the page; about
43 MB of heap instead of 181 MB) and keeps a shared program of
the logic trees that grows with the builds (`sharedPrograms`; one program per set of roots would hold
thousands). A list of builds is cut into small chunks; a free worker takes the next one. The scores do
not depend on the worker. The workers end when the dialog closes.

Simulation speed (for the optimizer, the calculator gains too): the hit of the formula graph is
compiled once (`compileHits`: only the nodes the results need, operator lists as postfix programs, the
same operations in the same order), and the damage values of a fight are kept by their inputs (stacks
that come and go need no new formula run): a full build of the Finale for 60 s from 8.8 ms to 1.9 ms in
Node.

Measured (production build, Chrome headless, 16 cores: 6 workers; T5 ★1 weapons, 30 % weakspot hits,
a build with four mods and six parts; best items, default settings):

| Build, mode | rank check (rho mean / lowest) | search level | builds rated | time | current → #1 |
|---|---|---|---|---|---|
| SN700 - Finale, sustained | fast 0.86 / 0.27, short 0.95 / 0.74 | sim | 10,287 | 10.9 s | 3,188 → 13,938 DPS |
| SN700 - Finale, burst | fast 0.59 / −0.47 | sim | 10,287 | 6.2 s | 46,892 → 253,998 |
| KAM - Pioneer, sustained | fast 0.87 / 0.60, short 0.96 / 0.82 | short (finalists rho 0.95) | 11,543 | 12.9 s | 3,975 → 16,811 DPS |
| KAM - Pioneer, burst | fast 0.94 / 0.73 | sim | 11,077 | 7.9 s | 31,264 → 149,495 |
| Finale, inventory (16 builds) | – | complete | 16 | 0.1 s | 3,188 → 5,222 DPS |

Phase 2 (production build, Chrome headless with a fresh profile and the browser of the session,
16 cores: 6 workers; T5 ★1 weapons, 30 % weakspot hits, a build with four mods, six parts, HAMR -
Hannya as the secondary weapon, two overrides and one dish; best items; time limit 30 s). "Phase 1" is
the same search with every axis off (and no damage over time after the burst):

| Build, mode | phase 1: level, rated, time, current → #1 | phase 2 (all axes): rank check (rho mean / lowest) | level | rated | time | current → #1 | Δ to phase 1 |
|---|---|---|---|---|---|---|---|
| SN700 - Finale, sustained | sim, 11,643, 21.5 s, 2,848 → 15,303 DPS | fast 0.94 / 0.34, short 0.98 / 0.78 | sim | 9,084 | 26.5 s (limit) | 2,848 → 41,269 DPS | +170 % |
| SN700 - Finale, burst | sim, 9,917, 13.5 s, 38,261 → 252,557 | fast 0.61 / −0.73 | sim | 14,646 | 18.6 s | 38,261 → 837,973 | +232 % |
| KAM - Pioneer, sustained | short, 12,977, 27.6 s, 2,958 → 15,648 DPS | fast 0.93 / 0.35, short 0.99 / 0.93 | short | 9,149 | 27.3 s (limit) | 2,958 → 48,108 DPS | +207 % |
| KAM - Pioneer, burst | fast, 11,352, 2.1 s, 24,387 → 123,513 | fast 0.95 / 0.35 | sim | 15,822 | 25.0 s (limit) | 24,387 → 561,138 | +354 % |
| Finale, inventory (52 items), sustained / burst | – | – | sim | 1,067 / 1,058 | 7.6 s / 2.0 s | 2,848 → 13,916 DPS / 38,261 → 252,723 | |
| KAM, inventory, sustained / burst | – | – | sim | 1,598 / 1,230 | 7.5 s / 2.1 s | 2,958 → 12,474 DPS / 24,387 → 106,873 | |

Rho per kind (Finale, sustained; average model, lowest; short simulation): mods 0.88 (0.61) / 0.95,
armor 1 (0.99) / 0.95, hides 1 / 1, cradle 0.92 (0.34) / 1, calibrations 0.99 (0.98) / 1, food 0.99
(0.98) / 0.99, secondary mod 1 / 1. The cradle has one slot that the average model orders badly; with
it every search of phase 2 runs at `sim` (KAM burst: phase 1 at `fast` in 2.1 s). "Limit": the coarse
search stopped at 80 % of the time limit; KAM burst with 60 s ends by itself after 35 s with the same
#1 (561,138). A rating takes about 5 ms (Finale) or 1.4 ms (KAM) per worker in Node; the candidate
passes cut phase 1's Finale search from 25.9 s to 21.5 s with the same result.

Burst with its damage over time (ACS12 - Pyroclasm Starter, the same build, all axes): current build
21,684 without and 23,589 with 10 s (+8.8 %); #1 261,107 without and 279,314 with (+7.0 %), of it
20,853 Burn ticks after the last shot; phase 1 (no axes, no tail): 82,639. Finale and KAM have no
damage over time: the tail changes nothing (test).

In Node (one thread) the Finale search with the average model as the search level found 11,323 DPS,
with the 20 s simulation 12,363, with the simulation 13,419 (empty start build): the average model
misses the Finale's mechanics (finalists rho 0.48), which the rank check per slot detects. The
workers use about 400 MB each in Chrome (6 workers: about 2.5 GB more).

### Wildcards

Code: `findWildcards` in `app/src/lib/optimizer.ts` (the check), `app/src/lib/wildcards.ts` (the marks of a
build), `stripWildcards` / `applyWildcards` in `optimizer-axes.ts` (the input of a search, the build to take
over), `optimizer-dialog.tsx`, the panels (`wildcard-badge.tsx`); tests in `app/tests/optimizer-wildcards.test.ts`,
step "wildcards" of `app/tests/browser/slot-panels-check.js`.

Why: many genes tie (a hide whose stat bonus does not count, an empty cradle slot, a mod without an effect
for this weapon). The search keeps the earlier option of a tie, so a result named an arbitrary item there,
and "Take over" replaced the player's own item with it. The "equal variants" of a result (builds with the
same score at the coarse level) say that such ties exist, not where: they count whole builds, and a variant
can differ in several places at once. So the check is a step of its own, per place, at the final level.

**Criterion.** For each of the (at most 5) results and each gene that is not pinned, at `final` (the full
simulation with expected values, reproducible):

1. the empty place (gene value `EMPTY_GENE` = -2: no mod, part, hide, override, calibration, dish or drink;
   the search never sets it) and the current build's item (-1);
2. when both keep the score: every option of the gene.

The place is a wildcard ("free") when all of them give the result's score within **0.1 %**
(`WILDCARD_TOLERANCE`). Why 0.1 %: at `final` an option without an effect gives the same score to the last
digit; small effects that a player cannot see (the HP bonus of a hide, a stack that rounds) stay below
0.1 % (measured: 0 to 0.04 %), and 0.1 % is far below the precision of the model (its assumptions). An
option that breaks a rule (Key Gear, the set rule, the exclusions) is no choice and is not rated. A current
item that makes a difference ends it: the place is no wildcard (the result shows the change as before).
**Together**: the build with all wildcards must keep the score within the tolerance too; while it does not,
the wildcard with the largest own difference leaves (ties: the later gene). Example: two mods with the
same buff (it counts once): alone each one can go, together not, so one stays a normal change.

**Armor and its set (decision).** A part is free only when the empty slot gives the same score: then
neither its set piece nor its own effects count. Else it is "any part of set X" when every other part of
that set in this slot (and the current build's part, if it is of the set) gives the same score, and such
another part exists (another part, tier or star; `OptGene.currentOption` is the current part itself, which
is no choice). Then only the set counts. Not built: a wildcard across slots (moving the pieces of a set to
other slots) or "any N pieces of set X": many more builds to rate, and "Take over" needs a concrete part
per slot. The best items have one part per set and slot (svn 2464723: no set has two parts for one slot), so the set case shows up with the current part of the set at another tier or star, or with
copies in the inventory. Example (SN700 - Finale, sustained, armor from the inventory with every part of
set 1039 at ★1 and ★6, the build at ★1): top, gloves and shoes "any part of the set" (0.02 % to 0.04 %), the
★1 parts stay; the other three parts count with their stars.

**Take over, compare, save.** The build of a result gets per wildcard: the item of the build on screen
(value -1; also an item that was marked before, see below), a placeholder (an empty place, when the build
had none there or its item may not stay: a second piece of Key Gear), or for a set the result's part when
the build has no part of the set there. Each wildcard is marked. The cradle slots have no order
(`OptEngine.cleanBuild`): a kept override goes back into its slot when it is free, else into a free one; a
placeholder marks a free slot. Results that are the same build after their wildcards are one result
(the others count as its variants).

**Marks in the build** (`BuildData.wildcards`, by the key of the place: "mod:helmet", "secMod:weapon",
"armor:top", "hide:mask", "cradle:3", "calib:main", "food:drink:0"): `{ item, set? }`, the item at the place
when it was marked ("" = placeholder). A mark holds while the place has this item; another item ends it
(`activeWildcards`; `restoreBuild` drops it, so a copy, a save or a load has only marks that hold). A food
mark holds while the food list is the same (a food place needs the game data). Older builds have none
(missing: `{}`); the export and import carry them. A mark changes no number: a kept item counts as it is (it
made no difference when it was marked), a placeholder is an empty place (test: the same DPS with and
without marks).

**The next search** reads a free mark as an empty place (`stripWildcards` in `OptEngine.create`): the
current build of the search is rated without the item, and the place is free. A set mark keeps its part
(it carries the set). When the place is a wildcard again, "Take over" keeps the item of the build on
screen there.

**Display.** The result: a badge "N × any" in its header and a list "Any item: no damage difference" (badge
"Any" or "Any of the set", the item that stays or "placeholder", a tooltip with the tolerance). The
calculator: the mod tiles (and the secondary weapon's mod), the armor tiles and the hide row of a part (badge
"Any", an empty marked slot says "Any" instead of "Empty"), the cradle and the food with "N × any" in the
section header. A marked calibration is shown in the result only (open point: the calibration panel).

**Cost.** The results one after the other, the best first; each step rates the builds of all genes of a
result as one list (the workers share it); a permutation of the cradle slots is one rating (`ratingKey`, as
in the search). Time limit: the end of the run's time limit less the time of the shares of the changed slots that follow
it (30 % of the limit after the search, plus what the search did not use; `optimize`, `followUp`). The time
per build at `final` is measured from the search's finalists on; the check starts no call of the scorer that
would end after its limit (a smaller call near the end), so the run ends at its limit (before: a 30 s run
took about 51 s: the check had its own limit of half the search's, and the shares of the slots came on top). A result whose check is cut shows no wildcards (the dialog says so). Measured: SN700 - Finale, sustained, best items, hides, cradle and food
(mods pinned), Node with one thread: about 100 builds in less than 1 s; the browser (6 workers, a build with a main weapon,
a search of 20 s): 600 to 2,100 builds. A heavy build (secondary and melee weapon, the automatic plan, which
every final rating searches, the rating "Time to kill") can need more than its limit: then it shows none.

Examples (SN700 - Finale as above): the hides of helmet, top, gloves, bottoms and shoes (0 and 0.03 %: the
stat bonus counts a little), cradle slots 4–7 (empty: without assumptions only four overrides add damage).
In the browser (AUG, best items): five hides and six cradle slots, among them a kept Light Weapon Mastery
(for other weapon types: no effect).

### Assumptions and open points

- Not optimized: the weapons, the deviation and its traits, the effect settings (uptimes, stacks), the
  Chef switch, the scenario.
- Burst tail: only the damage over time of the main weapon's keyword counts after the last shot; trees
  that deal damage later (own `NodeAttack` hits, traps) are not simulated anyway. A tree that would
  proc again in the tail does not (no new procs).
- The cradle: all unlock stages are assumed (an end-game character); the list is the one of the
  build's overrides (as the panel); no other limits than "once" were found in the client
  (`impCradleOverride`, `CradleUIDataModel`: slots, unlock, equip; a limit of core overrides is not in
  the tables that were read).
- Hide sets with conditions (Soaring Leap while airborne, Driftwood while invisible, Stag after Impact
  DMG …) are assumptions: without "Count assumptions" no set bonus of a hide family counts (the
  airborne share of the scenario does not decide Soaring Leap's states); the family moves only pay
  with assumptions or the stat bonus.
- Inventory: a gun's copy brings its tier and stars with its calibration; a gun without a copy keeps
  the build's calibration. The current item is no option (as phase 1): the secondary weapon's
  calibration can change with a share of 0 %.
- Many genes tie in a mode (hides whose stat bonus does not count, the mod of an unused weapon): the
  results then name hundreds of "equal variants".
- With all axes the default 30 s are often reached (the coarse search stops at 80 %); a longer time
  limit lets the search end by itself.
- The prefilter assumes that more of an attribute never lowers the damage.
- The rank check sees the region of the greedy build of the average model; a level that orders that
  region well can still miss a far region (the polish at `final` softens it).
- 2- and 3-piece moves are limited to the 8 best sets of the starts; a set that is weak as a whole but
  strong as 2 pieces next to another can be missed.
- The result is as good as the simulation: effects it cannot decide stay assumptions.
- The scenario is not optimized: the optimizer finds the best build for the scenario of the search
  (to compare scenarios, change it in the dialog and search again). Before the distance was a value
  of the scenario, the Wild sub-attributes had a static +12 % Weapon DMG (+30 % Crit DMG) and an
  assumption of −8 % (−20 %) "at 15 m": with "Count assumptions" off the minus fell out, so the
  optimizer rated Wild as at 5 m or closer (browser check: 14,725 DPS in the calculator, 15,953 in the
  optimizer for the same build; KAM - Pioneer with a Wild top: 1,788 / 1,945). Now both use the
  scenario's distance (1,788 / 1,788 at the automatic 24 m). More enemies than the target stay an
  assumption.

## Enemies

Code: `app/src/lib/enemies.ts` (the catalog: made from the tables, its numbers: HP, grade, players,
scenario difficulty, body parts, phases), `app/src/lib/enemy-target.ts` (an enemy as the target of a
build: what choosing it sets, its HP with the choices, the enemy of the simulation),
`app/src/lib/simulation.ts` (`SimInput.enemy`: the HP pool, the phases, the kill),
`app/src/components/calculator/enemy-view.ts`, `enemy-panel.tsx` (UI in the target section),
`sim-result.tsx` (time to kill), `components/replay/` (the enemy in the scene), the rating "kill" of the
optimizer; tests in `app/tests/enemies.test.ts`, step "enemy" of `app/tests/browser/slot-panels-check.js`.
The research of the tables (svn 2464723) was done with Python scripts outside the repository; this
section has its results.

### Tables

| Table | Key | What the catalog takes |
|---|---|---|
| `combat_prototype_data` | prototype (6 digits) | `name`, `unit_prototype` (class: 1 normal, 2 elite, 3 boss, 5 leader; 0, 4, 9 are no enemies), `unit_species`, `init_buff_dict`, `unit_trigger_file` |
| `combat_property_data` | combat unit no (11 digits: prototype · level (3) · mode (2)) | the row whose attributes a missing one takes (`no`, `CombatPropertyDataHelper.get_prop_val`); `extra_info.shards`: the shards |
| `combat_property_inner_<mob, elite, chief_elite, boss, …>` | unit no | `max_hp` only (116,195 rows; the catalog keeps HP curves) |
| `combat_difficulty_prototype_data` | prototype + grade (`01`–`09`, `99`) | `max_hp` factor: 1.00, 1.03 … 1.24 (grade 9), 1.36 (99) for 360 of 463 prototypes; 4 distinct lists |
| `combat_unit_property_auto_adjust_data` | (class, players 1–4) | `max_hp` factor of the open world: normal, elite, leader 1 / 1.6 / 1.8 / 2.0, boss 1 / 1.7 / 2.1 / 2.4 |
| `season_monster_difficulty_adjustment_data` | (difficulty_no, index) | `max_hp` per class and level range; `effect_range` 1 everywhere, 2 outside dungeons, 3 dungeons only; difficulties 1001, 1002, 1003, 1009, 1010, 1099 |
| `unit_triggers/<unit_trigger_file>` (bindict, `game_common/data/unit_triggers/`, 784 files) | file | `body_params.body_list`: `body_name`, `body_part_type` (0 normal, 1 weak, 2 hard), `dam_rate`; without a list `default_body_part_type` / `default_dam_rate` |
| `book_collect_model_unit_2_no_data` + `unit_data/base_npc_data` | unit id | `icon_path` (`boss_icon_*.png`, folder `ui/dynamic_texpack/book_ui/boss_head/`) by the unit's `combat_prototype_no` |
| `buff/buff_data`, the logic trees of the init buffs | buff | the defense (BuffEvaluator) and the phases (below) |

Modes (the last two digits of the unit no; names in `client_data/combat_property_editor_data`): `00`
novice (levels 1–5), `01` solo, `02` squad (a boss about 7 ×, a normal enemy about 2 × the solo HP),
`03` base raid; `96`–`99` damage tests (left out).

### The catalog

The extraction makes one item `derived/enemies` (JSON, `buildEnemyCatalog`) from these tables; the
app reads only it, the snapshot keeps it instead of the tables (the tables stay in the own data).
svn 2464723: 775 enemies (428 normal, 173 elite, 71 boss, 103 leader) with HP rows; per prototype and
mode the HP of every level as a curve (first level and the differences; 741 distinct curves for 1,677
prototype × mode pairs), 129 with a codex icon, 579 with body parts (463 with a weak part), 8 with a
defense of their init buffs, 29 with phases (4 that the simulation runs), 12 with an HP floor; 538 KB
JSON (64 KB gzip) instead of the 2.2 MB of `combat_property_data` and 3.5 MB of the shards. The
catalog lists the keys it read (`inputs`): the incremental reading takes the snapshot's catalog when
none of them changed, else it makes it again (see data-snapshot.md, section 8).

### HP

From `CompPropertyAutoAdjust`, `CompPropertyDifficultyGrade`, `combat_utility` (bytecode):

```
base = max_hp of (prototype, level, mode)        (a missing level: the nearest one)
A    = max(round(grade factor × players factor, 3), 0.001)
S    = factor of the scenario difficulty for the class and the level (none: 1)
HP   = round(base × (1 + (A − 1) + (S − 1) + max_hp % of the init buffs))
```

Checked (test `enemies.test.ts`, level 50): Gnawer (210111) solo 12,480, squad 24,710, solo with 4
players 24,960; Shadow Hound (420110) solo 843,550, squad 5,904,840, grade 7 995,389, 4 players
2,024,520. Assumption: A and S add up (both are rate sources of `CompPropertyChangeSources`; its formula
was not decompiled; multiplied the difference is small, e.g. 1.12 × 1.63 = 1.83 instead of 1.75). The
players factor needs an NPC with `property_adjust_id` (the open world); the UI says "open world". The
user can type an own HP.

### Defense of the init buffs

`BuffEvaluator` on every init buff (with the buffs it casts): changes without a condition and without a
duration on the enemy itself count: `ignore_dam_rate` (DMG reduction; ≥ 1: immune to all),
`hurt_deepen_rate` (the enemy's own Vulnerability, a new field of the target: added to the build's),
`element_type_ignore_dam_rate_<element>`, `attack_type_ignore_dam_rate_remote` / `_dot`,
`ignore_crit_dam_rate`, `ignore_weak_dam_rate`, `max_hp` in % (a value of 5 or more is absolute: Lord
of Moonlight's 100,000 … 130,000 are alternative branches, left out), and the immunity flags
`attack_type_ignore_dam_<type>` / `element_type_ignore_dam_<element>` = 1 (a new target field
`immune`: the hit deals 0). Changes with a condition (stacks of Lord of Moonlight, the Vultures'
`hurt_deepen_rate` +0.3 behind `alert_state_checker`, …) are listed as "not counted". Choosing an enemy
writes these values into the fields of the target (the user can change them): Hot Rock Ore 90 %
elemental resistances, Lighthouse 100 % DMG reduction (immune). `NodeFinalDamageRate` (final DR of
some elites, with conditions) and shields are not in the model.

### Body parts

The weakspot hit rate of the build is the share of the hits on the chosen weak part, the other hits go
to the chosen body part (a normal or hard part). The formula multiplies `unit_part_weak_dam_rate`; the
calculator gives the weak part's `dam_rate` to the weakspot outcomes (`TargetValues.weakPartRate`, the
field "Weakspot part") and the body part's to the others ("Body part"). Defaults: the weak part and the
normal part with the highest factor. An enemy without a weak part (or "None") has no weakspot hits
(`TargetSpec.weakspot` false: the weakspot rate counts 0 in the model and the simulation). Status damage
hits no part (as before). Examples: Shadow Hound 420111 arms weak ×10, teeth hard ×0.5; Manibus 440112
flowers weak ×2, body ×0.1; Chaosweaver 460110 all parts ×0.01 (it takes damage through mechanics).
The jump is real: a weak head ×2 (Shadow Hound 420110) gives DE.50 - Wildfire 2,749 instead of 1,993
DPS and KAM - Pioneer 2,289 instead of 1,660 (30 % weakspot hits; see docs/in-game-checks.md).

### Immunity phases

Nodes (editor docs of `dcs_extend/command/logic_tree`): `NodeLockHp` (the HP never falls below a share
while the node's buff lives), `NodeSwitchInvincible` (`invincible_state` 1 LOW, 2 FULL). What the game
does with a hit (`CompBeHitServer.entity_be_hit`, `IBeHitCalcDamageCommonBase._get_entity_be_hit_check_ret`,
bytecode): FULL invincibility returns before the hit is processed (no be-hit, no damage, the record
"invincible"); LOW lets the hit through with 0 damage (`get_damage_hp_without_apply`); an HP lock
processes the hit and keeps the HP. So in the simulation a hit in a LOW phase or at a lock deals 0 and
its triggers run; in a FULL phase there is no hit event for the trees.

The catalog reads the phases from the trees of the init buffs and their casts (depth 4):

| Pattern | Catalog | Simulation |
|---|---|---|
| `NodeLockHp` (value_type 2, %) + a `NodeChecker` hp / max_hp ≤ t (trigger_once) → delay d → dispel | `lock`, at t, lock v, d s | the lock holds from the start until d s after the HP reached t |
| `NodeSwitchInvincible` + the same checker | `invincible`, at t, d s | invincible from t for d s |
| a lock or invincibility without a checker in a buff with a life time | at null, d = life time | not run: a value for the manual skill phases ("Durations in the data") |
| a lock without a checker and without an end | `floor` | the HP never falls below it (dies only by a script) |
| an end that is not in the tree (an AI event, adds killed) | seconds null | listed only |

svn 2464723: Calamity Owl (911730, 911772: at 50 % locked at 49 % for 40 s; its LOW invincibility from
the spawn ends with a mechanic: listed only), Omen: Manibus (440114: at 51 % locked at 50 % for 5 s), Sky
Dragon (911767: at 50 %, 6 s; and a floor at 1 %), Nian Beast (at 50 %, end not in the data), Rose
Bride (952001: 69.9 % and 29.9 % for 10 s, cast by a skill), the Manikin (700009: floor 100 %, the
game's dummy never dies).

**Skill phases** (an assumption): when and how often a boss's AI uses a skill with an invincibility
is in the server's AI trees (`bt_*`), not in the client. The user can set a count and seconds; the
simulation puts them at evenly spaced HP shares (n phases at 1 − i / (n + 1)), "Full" without hit
events. Durations of the behaviour timelines (Shadow Hound `star_fall` about 2.3 s, Lady Sea Nettle
`xishui` about 3.9 s, Secret Servitor about 20 s) are not read: the behaviour files of the enemies are
not extracted (thousands of files) and their link to a prototype is only by name.

### In the simulation

`SimInput.enemy` (`simEnemyOf`): max HP, the phases (switch "Simulate the phases of the game data"),
the skill phases, the floor, `endOnKill`. `deal` takes the hit off the HP pool (`hurt`): 0 in a phase,
the rest above a lock, the last hit up to 0 HP; the damage of the result is the HP the enemy lost
(the overkill of the last hit does not count; with the kill the total is the HP). After the kill no hit
counts. **The fight ends with the kill** (default for a new enemy, at most `KILL_LIMIT` 600 s; the user's
duration does not count then): the DPS is the damage up to the kill per second, the shares of the
result are of this time (`settings.duration` of the result is the kill time), the timeline ends there.
Off: the fight runs its duration and the kill is reported. The searches of the plan and the skill
timings rate a run by its damage per second up to the kill (a faster kill wins). Older builds (no
enemy) are not touched: `SimInput.enemy` is missing, `TargetSpec` has the fields of before (test).

The target's HP for the trees: with an enemy, `RuntimeHost.targetHp` gives its HP share (the checkers
`attr_percent_comp_checker` hp / max_hp on the target, `NodeGetFloatAttr` hp and max_hp of the enemy),
and `analyzeBuff(…, { targetHp: true })` counts such checks as simulated (an effect "target HP below
30 %" follows the real HP). Without an enemy it stays an assumption with the share of the HP range as
before. No item of the damage model has such a check today that runs (MPS5 - Primal Rage stops at
`NodeAttrChangeTaskPro`); the weapon features (`traitSupportOf`) do not pass the enemy.

**Level adapter** (not in the model): `IBeHitNonAvatarCommon._get_level_adapter_damage_hp` scales the
weapon damage (not DoT) by HP(R) / HP(L_adapt) with L_adapt = int(R + (R_a − R + 19) × c + 0.5),
c 0.5–0.6 by `scene_type` (`dynamic_level_args_data`), R_a the gear level of the weapon. It would make
every hit against an enemy of the same level count against the HP of 10 levels higher (×0.58 for the
Gnawer at 50). The scene type and the gear level of a weapon are not known to the calculator and the
effect was never seen in the game: documented, not simulated (docs/in-game-checks.md).

### The view

Target section: "Enemy of the game data" with a picker (search over name and number, class filter, a
filter "With immunity phases", the codex icon or the first letters, class, species, number), the card
of the chosen enemy (Change, back to the training dummy), mode, level (the nearest level with HP),
grade (only when the enemy has grades), players, scenario difficulty (with its factor for the class
and level), HP (turquoise, with the formula; "Own HP"), body hits and weakspot hits (parts with their
factor), the phases (listed; the ones that run with a switch), skill phases, "The fight ends with the
kill", the conditional effects. A preset (dummy, normal, …) removes the enemy. Result: a card "Time to
kill" (seconds, HP, seconds in phases, damage without effect; with B: B's time). Replay: the target
"enemy" (`REPLAY_TARGETS.enemy`: a frame with the codex icon as the head, a dark body), its name, an HP
bar (light in a phase, "immune"), a shield over the body in a phase, the hits of a phase as "0", "Killed
at … s" and a faded target after the kill; the timeline draws the HP as a line, the phases as bands and
the kill as a red mark. Optimizer: the rating "Time to kill" (only with an enemy; every fight ends with
the kill; the score is the HP per second to the kill, the results show the seconds and the difference
in seconds).

Knowledge base: the kind `enemy` (`lib/kb/registry.ts`, the same catalog): a list with class and species
filters, an automatic page per prototype (HP by level and mode, the factors of grade, players and
scenario difficulty, body parts, the defense of the start buffs with their buffs, the phases, the codex
text), the article `articles/enemy-mechanics` and the texts of Calamity Owl and Shadow Hound
(docs/knowledge-base.md, `enemy`).

Examples (T5 ★1, no mods, 30 % weakspot hits, level 50 solo, the fight ends with the kill):

| Build | Gnawer (12,480 HP) | Shadow Hound 420110 (843,550 HP) | Calamity Owl (2,277,580 HP) |
|---|---|---|---|
| DE.50 - Wildfire | 5.8 s | 306.8 s | not killed in 600 s (49 % left: the lock) |
| KAM - Pioneer | 7.3 s | 368.5 s | not killed in 600 s |

### Assumptions and open points

- A and S add up (see HP); `effect_range` of a scenario difficulty is shown, not checked against the
  place of the fight.
- Which prototype spawns where (dungeon, Prime War, open world) and at which level: not read (map data);
  several prototypes share a name (Secret Servitor about 10).
- Skill phases: no trigger, no duration from the data (above); phases that end with a mechanic are not
  run; Calamity Owl's invincibility from the spawn is left out.
- The level adapter is not in the model (above).
- Shields (`max_field`, `NodeAddShield`), `NodeFinalDamageRate`, dungeon affixes (`combat_affix_data`,
  73 for enemies) and part HP (`hp_rate`, breakable parts) are not in the model.
- In a FULL phase no hit event: a hit that the game would not process; in LOW and at a lock every
  trigger runs (from the bytecode, not checked in the game).
- The codex icons come with the next icon pack (`book_ui/boss_head/`); until then the first letters.

## Next steps

1. The battle skills of the combat deviations (cooldowns, Deviant Power) in the simulation;
   the Chef's Creative Cooking (ingredient buffs) and the calibration of older weapons.
2. The HP / Psi Intensity bonus of hides: find the numbers (server side?) or check in game.
3. Simulation: own damage nodes of the traits (`NodeAttack`), traps of gun traits (Fortress
   Warfare), kills and target switches as options; melee attacks during the fight.
4. Target: shields (fields), final DR (`NodeFinalDamageRate`), dungeon affixes, part DMG (E71–E73) and
   breakable parts; the triggers of the skill phases (server AI); where each enemy spawns (see "Enemies").
