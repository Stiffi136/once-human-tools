# Where to look in the game files

Before a mechanic becomes an assumption, search the game files for it. Most of the game's combat
logic is on the client, in `script.npk`; only the AI trees and a few native nodes are not. This page
lists the sources and what they hold (game version svn 2464723). Formats: [data-format.md](data-format.md).

Rules for agents:

- Search these sources first and say in the report which ones you checked.
- An assumption is fine only when the logic is not on the client (see "Not on the client"); name the
  sources you checked in the assumption's text or in [in-game-checks.md](in-game-checks.md).

## Read by the app today

| Source | Content |
|---|---|
| `script.npk` tables (`game_common/data/*`, `client_data/*`, `translate/*`) | all data tables |
| `game_common/data/logic_tree/buff_*` | logic trees of buffs (traits, mods, sets, keywords, …) |
| `behavior_sco_me*`, `behavior_player_me*`, `behavior_player_throw_*`, `behavior/player/me*` | behaviours of deviation skills and thrown items |
| `unit_data/base_npc_data`, enemy tables | enemies |
| `res_normal_pack_*.npk` (icons only) | icons |

## In `script.npk`, not used yet

| Source | Count | Content |
|---|---|---|
| `game_common/data/behavior/<unit>/*.pyc` (bindict, compact format) | 8,304 in 367 folders | behaviours of summons and companions (`sco_meNN/`): cooldown, timeline length, times of the attacks |
| `game_common/data/behavior/ai_behavior_map.pyc` | 2,484 AIs | AI name → sub AIs and the behaviours a summon can use |
| `game_common/data/simple_behavior/sco_me*` | 878 | short behaviours |
| `NodeTaskSummon` in player trees | 35 trees | `summon_data`: unit, AI, lifetime, maximum count, Deviant Power cost |
| `NodeBuffDeviationContainment` | 8 skill trees, ~100 buff trees | changes of Deviant Power (traits, upkeep of summons, ultimates) |
| `dcs_extend/cpp_original_module` | 159 files | Python originals of native parts: missile flight, spell field sweep, hitbox choice, task flow |
| editor docs (`EDITOR_BEGIN` blocks in the scripts, e.g. `sunshine2/Common/LogicEffect/LogicEffectArgs`) | 976 node types, 340 behaviour effects, 485 enums | descriptions and labels of node parameters and enums |
| `col_data` | 2,782 | hitboxes per model (bone, shape, size, part); needs skeletons from the res archives |

## In the res archives (index: `gamefiles/oh-npk-indexes.tar.gz`)

Mostly images, sound, meshes. Data worth a look: `.trackgroup` (event tracks of animations; the
`_custom` tracks of skill animations are empty), `.skeleton` (needed for hitbox positions), `.col`.
Reading them needs files from many archives (all deviations: about 2.5 MB of data in 159 archives,
39.5 GB): a small extract script on the player's PC, like the icon pack.

## Not on the client

- AI trees `bt_*` (only their names are on the client): when a summon or boss picks which behaviour.
- `NodeBuffProbabilityTask` and the pseudo random of probability nodes (the client `.pyc` is a stub).
- `pve_rate` and other server switches; per-scenario HP factors of dungeons.

`ONCE_HUMAN.exe` holds the zstd dictionaries and native classes, but no tables.
