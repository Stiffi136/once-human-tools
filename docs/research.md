# Research notes

Goal: a damage calculator for Once Human, for me and my friends. The game data
(weapons, mods, armor, calibrations) comes from the players' own game installation.

## Extraction

The game data can be read from the installed game without decryption. See
[data-format.md](data-format.md) for the details.

### Important tables (first look)

| Table | Content |
|---|---|
| `item_data` | all items (34,865): name, quality, type |
| `equip_data` | weapon/armor → `gun_no`, `art_lv` (tier), `blueprint_no`, `equip_origin_id` |
| `equip_origin_data` | `gun_preset_attack`, base affixes (`base_attr_name_list` / `_val_list`) |
| `gun_base_params_data` | fire intervals, reload, damage falloff (`dis_damage_value1/2`), bullet |
| `affix_prototype_data` | affix codes (e.g. `O1100`) → name, format, `attr_id` |
| `char_property_data` | character attributes (848) |
| `mod_*`, `new_mod_*` | mods, mod levels, entries |
| `gun_calibration_affix_option_data`, `gun_blueprint_*` | calibrations, blueprints |
| `formula_*`, `specific_formula*` | formula parameters (not checked yet) |
| `passive_skill_data`, `buff_*`, `deviation_*`, `cradle_*` | effects, deviations, cradle |

Open question: the M82A1 at tier 5 has `gun_preset_attack` = 888, but OHDB shows 584
damage. The relation (tier or star factor, another table?) is still unknown.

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

## Next steps

1. Weapon chain: item → equip → origin → gun_base_params; find the damage per tier and
   star; compare with OHDB.
2. Mods, calibrations, armor sets, deviations in the same way.
3. Look for the damage formula parameters (`formula_*`, `specific_formula*`).
4. Formula engine and calculator UI.
