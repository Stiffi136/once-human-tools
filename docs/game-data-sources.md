# Where to look in the game files

Before a mechanic becomes an assumption, search the game files for it. Most of the game's combat
logic is on the client, in `script.npk`; only the AI trees and a few native nodes are not. This page
lists the sources and what they hold (game version svn 2464723; the paths are the same in 2491297).
Formats: [data-format.md](data-format.md).

From game version 2491297 most code modules are **LPY6 files** (data-format.md, "Python modules"): the
tools cannot read them. That concerns `dcs_*/cpp_original_module` (206 of 244) and the editor docs
under `sunshine2/` (329 of 440; `LogicEffectArgs` is still plain). Their readable originals of game
version 2464723 are in `work/gamefiles-2464723/scripts_out` (agent host). The tables, trees, behaviours,
`unit_triggers`, `col_data` and the 7 Python data modules are plain as before.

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
| `game_common/data/behavior/sco_me*/*.pyc` (bindict, compact format) | behaviours of the deviations' summons (1,246 in 82 folders): steps, timeline lengths, `cd`, the trees they start (`EffectCreateLogicTreeNPC`) |
| `game_common/data/behavior/ai_behavior_map.pyc` | 2,484 AIs: AI name → sub AIs and the behaviours a summon can use |
| `NodeTaskSummon` in player trees | `summon_data`: AI, behaviour folder (`anim_graph_path`, else `model_path`), life (`duration`) |
| `NodeBuffDeviationContainment` | changes of Deviant Power (traits, ultimates; run by the simulation) |
| `unit_data/base_npc_data`, enemy tables | enemies |
| `res_normal_pack_*.npk` (icons only) | icons |

## In `script.npk`, not used yet

| Source | Count | Content |
|---|---|---|
| `game_common/data/behavior/<unit>/*.pyc` other than `sco_me*` (bindict, compact format) | 6,690 in 274 folders | behaviours of enemies, animals and companions (and `player/` beyond `me*`): cooldown, timeline length, times of the attacks |
| `game_common/data/simple_behavior/sco_me*` | 143 in 36 folders | short behaviours (e.g. `born`, `ghost_*`; the counted summons need none: their behaviours are all in `behavior/`) |
| `summon_data` of `NodeTaskSummon`: `max_summon`, `deviation_consume_containment_once` | 35 trees | maximum count and Deviant Power cost of a summon (not counted) |
| `dcs_extend/cpp_original_module` | 159 files | Python originals of native parts: missile flight, spell field sweep, hitbox choice, task flow |
| editor docs (`EDITOR_BEGIN` blocks in the scripts, e.g. `sunshine2/Common/LogicEffect/LogicEffectArgs`) | 976 node types, 340 behaviour effects, 485 enums | descriptions and labels of node parameters and enums |
| `unit_triggers/*` `body_params.body_list[].part_hp_bar_name` | 23 of 1,650 parts | the name on the HP bar of a body part with its own HP (a game text: "Terminal", "Gatling Gun"); the other parts have only the identifier `body_name`, which the app turns into a readable name (`lib/enemy-parts.ts`). Needs the enemy catalog of the extraction (`derived/enemies`) and a new snapshot |
| `col_data` | 2,782 | hitboxes per model (bone, shape, size, part); needs skeletons from the res archives |

## In the res archives (index: `gamefiles/oh-npk-indexes.tar.gz`)

Mostly images, sound, meshes. Data worth a look: `.trackgroup` (event tracks of animations; the
`_custom` tracks of skill animations are empty), `.skeleton` (needed for hitbox positions), `.col`.
Reading them needs files from many archives (all deviations: about 2.5 MB of data in 159 archives,
39.5 GB): a small extract script on the player's PC, like the icon pack.

## Not on the client

- AI trees `bt_*` (only their names are on the client): when a summon or boss picks which behaviour.
  The calculator takes this choice as an assumption (`SUMMON_AI` in `deviations.ts`).
- `NodeBuffProbabilityTask` and the pseudo random of probability nodes (the client `.pyc` is a stub).
- `pve_rate` and other server switches; per-scenario HP factors of dungeons.

`ONCE_HUMAN.exe` holds the zstd dictionaries and native classes, but no tables.
