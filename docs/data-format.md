# Once Human game data format

How the game data tables get from the installed game to JSON. Everything here was
found by inspecting the files of the Steam version (game version `svn_no` 2464723,
December 2026). Nothing needs decryption or decompilation.

## Overview

| Layer | What | Notes |
|---|---|---|
| 1. Archive | `.npk` (NeoX engine, magic `NXPK`) | `script.npk` + patch overlays |
| 2. Compression | zstd per file | some files need a dictionary from `ONCE_HUMAN.exe` |
| 3. Module | `.pyc` (CPython 3.11 marshal) | the data is a bytes constant; a few modules are plain code, see "Python modules" |
| 4. Data | `bindict` blob | NetEase binary dict format, decoded here |
| 5. Text | `lan_translate("<Chinese text>")` | translated with `translate/translate_data_<lang>.pyc` |
| 6. Icons | `.pvr` textures in the `res_*.npk` archives | PVR v3, DXT5; see "Icons" |

## Input files

Paths relative to the game folder (`steamapps/common/Once Human`):

| File | Use |
|---|---|
| `script.npk` | all Python modules and data tables (~100,000 files) |
| `Documents/script.npk` | patch overlay (newer versions of some files) |
| `Documents/patch.npk` | patch overlay |
| `ONCE_HUMAN.exe` | holds the zstd dictionaries |
| `package__npk__version__bin` | zlib-compressed JSON with the version (`svn_no`) |
| `res_normal_pack_N.npk`, `res_global-normal_pack_N.npk` | resources; only the icons are used (see "Icons") |

Later archives override earlier ones (same path).

## 1. NPK archive

```
0x00  "NXPK"
0x04  u32  file count
0x14  u32  offset of the index
index: count x 28 bytes = 7 x u32: sign, offset, zsize, size, zcrc, crc, flags
then:  "NXFN" + 12 bytes, then null-terminated file paths in index order
```

All values are little endian. `sign` is a hash of the path (the same in every archive, not
unique). The CRC fields are not plain CRC32. `crc` is a checksum of the unpacked data: the same
content has the same `crc` in every archive, other content another one; `zcrc` covers the stored
bytes and changes with the compression. The extraction does not need them; the snapshot keeps
`crc` to find changed entries from the index alone ([data-snapshot.md](data-snapshot.md), section 8). The low 16 bits of `flags` select the compression:

| flags | Compression |
|---|---|
| 0 | stored |
| 3 | zstd without dictionary (patch archives) |
| 10 | zstd with dictionary (main archive) |

## 2. zstd dictionary

Frames with flag 10 name dictionary id `0x6a4ac76b` in their frame header.
The dictionary (256 KiB, raw zstd dictionary format) is embedded in `ONCE_HUMAN.exe`:
search for the magic `37 a4 30 ec` followed by the id. The exe contains several
dictionaries, packed back to back, 0x40000 bytes each. The patch archives also contain
`lpyc_zstd.dict` (id `0x0d09b18f`), which the main archive does not use.

## 3. Python modules

A `.pyc` file is a 16-byte header (magic `a8 0d 0d 0a`) followed by normal
CPython 3.11 `marshal` data. The opcodes are shuffled, but this does not matter for the
bindict tables: only the constants of the code object are needed. (Modules that are plain
code are read by running their bytecode: see "Python modules".)

A data module `game_common/data/<table>.pyc` is

```python
data = bindict.bindict(b'...')   # names: bindict, bindict_build_flag, data, ...
```

The largest `bytes` constant is the bindict blob.

## 4. bindict

`bindict` is a native module of the NeoX engine (`neox/engine/bindict`). Layout:

```
u32 nstr, u32 0, u32 end_offset[nstr], string bytes (UTF-8, concatenated)
B = start of the body. Every node reference is an offset from B.
u32 root_offset at B
```

### Value types

A value is a type byte followed by the payload (in homogeneous containers the type
byte is given once for all elements).

| Type | Value |
|---|---|
| `0x01` | int, unsigned LEB128 varint |
| `0x11` | signed int, zigzag varint: value = −(v + 1) / 2 for odd v (only odd v occur: negative ints), v / 2 for even v. Until the snapshot of game version 2491297 the app and `tools/bindict.py` read −v (−25 became −49, −500 became −999); the evidence: `global_params_data` was a Python module up to game version 2464723 and is a bindict table from 2491297, and all 13 negative parameters match only with zigzag |
| `0x03` | bool, 1 byte |
| `0x04` | None, no payload |
| `0x05` | string, varint index into the string pool |
| `0x0b` | node reference, varint offset from B (0 = None) |
| `0x12` | float32 |
| `0x22` | float64 |

### Node tags

The first byte of a referenced node:

| Tag | Node |
|---|---|
| `0x07` / `0x08` | tuple / list, mixed: count, count x (type, value) |
| `0x27` / `0x28` | tuple / list, one type: type, count, count x value |
| `0x0c` | function call: count, count x (type, value) = (function name, args...) |
| `0x?6` | map (low nibble 6, bit 0x80 clear) |
| `0x96` | struct instance, mask inline |
| `0xd6` | struct instance, mask by reference |
| `0x86` | struct instance, only the mandatory slots (not fully verified) |

**Map:** bit `0x10` = one key type byte follows, bit `0x20` = one value type byte
follows (otherwise every key or value has its own type byte). Then the count and the
pairs (key, value). Only the root map has a hash table between the count and the
pairs: count x (u32 hash, u32 pair offset from B). Bit `0x40` is not understood yet.

**Struct:** a struct instance starts with a varint offset to its definition:

```
def = nslots, nopt, nslots x (name: string index varint, type byte)
```

The first `nopt` slots are optional. A bit mask of `ceil(nopt / 8)` bytes (little
endian, bit i = slot i) says which ones are present: inline after the definition
offset (`0x96`) or as a varint offset from B to mask bytes stored earlier (`0xd6`).
One field name can have several slots with different types (e.g. float32 and
float64); exactly one of them is present. The mandatory slots follow in order.

### Compact layout (behaviour files)

The behaviour files of the player's skills (`game_common/data/behavior/player/*.pyc`, with
`bindict_build_flag` 2) use a variant of the layout. The root tag does not tell them apart (the
check flagged all tables), so the reader takes the layout from the path:
`DecodeOptions.compact` (`app/src/lib/bindict.ts`, `isCompactKey`: cache keys `behavior/…`) and
`load(path, compact=None)` in `tools/bindict.py` (on for paths with `/behavior/`).

| Part | Normal layout | Compact layout |
|---|---|---|
| Map with bit `0x40` | hash table only in the root map | hash table in every map with the bit: count x (u32 hash, u32 pair offset from B) |
| Struct `0x86` | mandatory slots only | mask inline (like `0x96`) |
| Struct `0xc6` | not used | mask by reference (like `0xd6`) |

All 148 `me*.pyc` files of the deviation skills decode. The extraction stores them under
`behavior/player/<name>`. The behaviours of the deviations' summons (`behavior/sco_me*/*.pyc`, 1,246 files in
82 folders) and `behavior/ai_behavior_map.pyc` use the same layout (all 1,247 decode); the extraction stores them
under `behavior/<folder>/<name>` and `behavior/ai_behavior_map` (`EXTRACT_SCHEMA` 5).

A behaviour: `base_info` (`cd`, `start_step`, `max_reuse_times`, `can_reuse`), `step_list` (per step its
`timeline` and `transition` to the next step), `timeline_list` (per timeline `length` and the `effect_keys` of
its effects), `effect_list` (per effect `type`, `time_rate` = share of its timeline's length, `params`) and
`logic_tree_data` (the full names of its trees: `behavior_<folder>_<behaviour>_<tree_name>`). An effect comes at
the start of its step plus `time_rate` × the length of its timeline (`summonBehavior` in `deviations.ts`).

### Status

1,881 of 1,888 tables decode. The 7 failing tables are base building tables
(`build_part_data`, `build_outward_data`, ...), probably because of the `0x86` variant.

### Body parts and derived items

`game_common/data/unit_triggers/<name>.pyc` (784 files, bindict like the tables) are the unit triggers
of the enemies; the extraction keeps them as `data/unit_triggers/<name>` (`EXTRACT_SCHEMA` 4).
`body_params.body_list` lists the body parts: `body_name`, `body_part_type` (0 normal, 1 weak, 2 hard),
`dam_rate` (the leaf `unit_part_weak_dam_rate` of the formula), `hp_rate`, `can_destory`,
`hit_boxes`. The extraction also makes **derived items** that are no file of the game: `derived/enemies`
is the enemy catalog (JSON, `app/src/lib/enemies.ts`, made from `combat_prototype_data`,
`combat_property_data` and its shards, the grade, players and scenario tables, the body parts, the init
buffs and the codex; see research.md, "Enemies"). `tableByKey` reads a `derived/` key as JSON; the
validation does not decode it as a bindict but reads the catalog (warning below 300 enemies).

## 5. Text

Names and descriptions are calls like

```
{"__call__": "lan_translate", "args": [["狙击枪-M82A1_$S@TIDS$_cu1|0"]]}
```

`translate/translate_data_<lang>.pyc` is a bindict map from the Chinese text (with or
without the `_$S@...` suffix) to the translation. `translate_data_<lang>_v1` ... `_v4`
override the base file. Languages: `en`, `de`, `fr`, `ru`, `pt`, `la_es`, `jp`, `kr`,
`hk_zh`, `cn_zh`.

## 6. Icons

Weapon and mod pictures are not in `script.npk` but in the resource archives next to
it: `res_normal_pack_N.npk` and `res_global-normal_pack_N.npk` (519 files, more than
100 GB in total). The other `res_*` archives (`shadercache`, `mtlgen`, `unwpk`, `video`)
hold no icons. The archives have the same NPK layout as in section 1; an icon search
needs only the indexes (about 215 MB for all archives), not the 100 GB.

**Names.** The tables hold file names, not paths:

| Table | Field | Icon |
|---|---|---|
| `item_data[item]` (item = `gun_blueprint_data[bp].gun_item_no`) | `icon` | picture, e.g. `icon_source_sniper_m82.png` |
| | `icon_equip` | HUD silhouette, e.g. `icon_memory_pipe_wp.png` |
| | `forge_icon` | forge list, e.g. `icon_pipe_new.png` |
| `new_mod_property_data[mod_code]` | `icon_path` | mod, e.g. `icon_mods_cbt2_bl2.png` (only about 35 different ones) |
| `mod_entry_data[(main entry, level)]` (main entry = `new_mod_property_data[mod_code].main_entry_no`) | `icon_path` | big icon of a core effect (the group picture of the mod collection), e.g. `icon_mods_cbt2_jzdj_d.png` (91 names; sub folders `mod_jingxiu/` and `chaokong_linshi/` of the mod icon folder) |
| (script `ui_auto/ui_ui_3d_pc_equipment_pack_ui_equipment_mods_pack_node_mods_list_item_new`) | `sprite_path` | background of a mod tile by rarity: `all_icon_res/mods_icon_cbt2/mod_rarity_bg/memo_cbt2_module_bg_{black,green,blue,purple,yellow,red}.png`, `module_img_bg_grade_twinkle.png` (`MOD_RARITY_BACKGROUNDS`) |
| `buff_level_data[(buff, level)]` | `icon_path` | buff, e.g. `debuff_fire.png` (206 different names; 3 rows without `.png`) |
| `client_data/effect_keyword_tab_config_data[n]` | `icon_path` | keyword per `buff_tag_id` (301 Burn … 312 Shrapnel), a full path, e.g. `ui/dynamic_texpack/control_library_v2/meme_cbt2_tab_icon_burn.png` |
| (script `ui_auto/ui_ui_3d_pc_hurt_font_ui_dm_hurt_font`) | `sprite_path` | element of a damage number: `card_new_ui_v2/common_v4_icon_{fire,ice,radiation,explosion}_1.png` (`ELEMENT_ICONS`) |
| `book_collect_model_unit_2_no_data["base\|<unit>"]` | `icon_path` | enemy of the codex, e.g. `boss_icon_oceansong_01.png` (folder `book_ui/boss_head/`); the unit's prototype is `unit_data/base_npc_data[unit].combat_prototype_no` |

The tier items of a weapon share the icons of the blueprint's first item (one exception
in 1,157 items). The archive entry for `<name>.png` is `<folder>/<name>.pvr` (path with
backslashes in the `NXFN` block) plus `<name>.pvr.meta`. The game maps names to folders
with `client_data/ui/texture_map`; the app does not need it: it looks for the name in a
fixed list of folders below `ui/dynamic_texpack/`, best first:

```
all_icon_res/weapon_icon_v3/      all_icon_res/item_icon_new/
all_icon_res/weapon_icon_v2/      all_icon_res/mods_icon_cbt2/ (and sub folders)
all_icon_res/weapon_icon/         gun_skin/gun_skin/
hud_main_ui/hud_firearms_silhouette_icon/
```

(and the folders of armor, hides, cradle overrides and combat deviations, see `ICON_FOLDERS` in
`icons.ts`; the deviations' `deviation_base_data.pal_icon` are in
`contain_system_ui/containment_icon/`.)

**Buffs, keywords, elements** (checked with the index collection `oh-npk-indexes.tar.gz`, game
version 2464723): all 206 buff icon names are found, each in one folder only, after the older
folders: `hud_main_ui/buff_hud_icon/` (75), `all_icon_res/sub_icon/` (33), `hud_main_ui/buff_ui/`
(25), `all_icon_res/mods_icon_cbt2/` (18, already a folder) and its `skill_buff_icon/` (15),
`hud_main_ui/buff_cizhui_hud_icon/` (17), `hive_ui_v3/tactics_squad_skill/` (9),
`hud_main_ui/buff_tower_sky/tower_sky_boss/`, `node_hud_island_ui/`, `lifestage_hud_area_res/` (4
each), `all_icon_res/abnormal_skill_icon/`, `all_icon_res/skill_icon/neck_passive_skill/`,
`all_icon_res/mods_icon/` (1 each). The 9 keyword icons are in `control_library_v2/` (copies in
`ui/texpack/fx_vx_pc/fx_common/keyword/` are no icon folder), the 4 element icons in
`card_new_ui_v2/`. The 219 new icons are in 14 archives; 11 of them hold icons already, 3 are new:
`res_normal_pack_137.npk`, `res_normal_pack_232.npk`, `res_normal_pack_255.npk` (1 icon each). Most
are 64x64 px (PVR 4,676 bytes); all 219 together are 1.25 MB of PVR data, about 0.4 MB of PNG
(estimate with the ratio PNG / PVR of the 965 icons of the pack: 0.31).

**Compression.** All icon entries have `flags` 3 (zstd without a dictionary).

**PVR v3.** Header of 52 bytes (little endian): `u32` version `0x03525650`, `u32` flags,
`u64` pixel format (11 = DXT5/BC3), `u32` colour space, `u32` channel type, `u32` height,
`u32` width, `u32` depth, `u32` surfaces, `u32` faces, `u32` mipmaps, `u32` meta data size
(0). Then the DXT5 blocks of the first mipmap: `ceil(w/4) * ceil(h/4)` blocks of 16 bytes
(8 bytes alpha: two end points and 16 3-bit indices; 8 bytes colour: two RGB565 end points
and 16 2-bit indices).

**Border.** The cooked texture has a border (e.g. 520x220 for a picture of 518x216). The
`.pvr.meta` file (XML) gives the real size in `<Origin Width Height>` and the border in
`<Cook BorderHLeft BorderVUp ...>`. The picture is the rectangle that starts at
(`BorderHLeft`, `BorderVUp`).

**Kinds.** Weapon icons are normal pictures (for example 518x216 px, transparent
background, dark grey weapons). Mod icons are white silhouettes with alpha: the UI colours
them (`GameIcon` with `tint`).

**In the app.** `app/src/lib/icons.ts` collects the names from the tables (973 names for
game version 2464723 before the buff icons; 965 of them exist, in 48 of the `res_normal_pack_N.npk`
archives; with the 206 buff, 9 keyword and 4 element icons about 1,192 names, 1,184 of them in 51
archives), reads the
archive indexes (a few at a time, only entries in the icon folders with a wanted name), unpacks
and decodes the icons, and encodes PNG (own encoder, no canvas needed). The PNG bytes go into the
IndexedDB store `icons` under `icon/<name without extension>`, e.g. `icon/icon_source_sniper_m82`;
the record `sources` of the same store holds the `.pvr` and `.pvr.meta` entries (archive, path,
`crc`, size) each icon was made from. All icons together are about 15 MB (14.8 MB for the 965
icons of game version 2464723; the buff, keyword and element icons add about 0.4 MB). A new extraction
replaces the stored icons; without resource archives in the chosen folder the old icons (and their
sources) stay. An icon whose `.pvr` and `.pvr.meta` entries have the same path, `crc` and size as
before is not decoded again (`icon-cache.ts`: from the active own version or the snapshot). The
fingerprint of the input files contains the number, total size and newest modification time of
the resource archives (not every archive one by one).

**Icon pack.** The data page of the dev server exports the stored icons with their entries as
`oh-icons-<svn>.tar` (`icon-pack.ts`: an uncompressed tar with `manifest.json` and
`icons/<name>.png`); the snapshot generator takes it instead of the resource archives
([data snapshot](data-snapshot.md), section 10).

## 7. Python modules

A few data modules are not bindict tables but normal Python code that builds dicts and lists
from constants. The important ones: `game_common/data/formula_data/{damage,cure,
building_damage,vehicle_damage}_formula.pyc` (the formula graph: `Targets`, `Leaves`, `Exprs`,
`AttackerLeaves` ...). Other modules directly in `game_common/data/` that are not bindict:
`build_livestock_attrs_data`, `private_server_popup_setting_data`,
`deviation_fusion_additive_priority_data` (7 modules in total with the 4 formula modules;
the `__init__` files are empty and skipped). The many small modules in sub folders (weather chunks,
`indicator/preset`, `col_data`, ...) are not data of this kind and are not read.

`game_common/data/global_params_data.pyc` (the global parameters, e.g. the hide bonus per quality)
was such a module up to game version 2464723 (1,218 parameters, 8 modules in total). From game
version 2491297 it is a bindict table (1,224 rows `{<param>: {value}}`, cache key
`data/global_params_data`); the app reads the table and else the module
(`lib/global-params.ts`).

**LPY6 files** (from game version 2491297): about 14,700 `.pyc` files of `script.npk` are no
CPython `.pyc` any more but start with the magic `LPY6`: most code modules, the standard library,
most of `dcs_*/cpp_original_module` and of the editor docs under `sunshine2/`. Header: `LPY6`, u32 2,
u32 72, u32 `0x0d09b18f` (the id of `lpyc_zstd.dict`), then sections that unpack with zstd and that
dictionary (format not known yet). The data tables (bindict), the trees, the behaviours and the 7
Python data modules stay plain `.pyc`. The tools and the app do not read LPY6 files; for the code
the readable originals of game version 2464723 are kept in `work/gamefiles-2464723/scripts_out`
(on the agent host).

```python
# global_params_data up to game version 2464723 (decompiled by hand)
from translate.translate_utility import lan_translate
from DataDictType import OUTER_DICT, INNER_DICT, SLIM_TUPLE, UNIQ_DICT, UNIQ_TUPLE, fix_gmt8
data = {
    "craft_make_basic_attribute_hp_bonus_1": INNER_DICT({"value": 0.16}),
    "H5_start_time": INNER_DICT({"time": fix_gmt8(1712095200), "value": 1712095200.0}),
    ...}   # built in chunks (BUILD_MAP, DICT_UPDATE)
timezone_related = True; _reload_all = True
```

### Opcode mapping

NetEase shuffled the opcode numbers of its CPython 3.11 build, so `marshal` data is normal but
the bytecode of the module code cannot be read with the standard tools. The mapping "game
opcode -> CPython 3.11 opcode" is rebuilt from the game itself: it ships about 450 modules of
the Python standard library as `.pyc` (compiled like `python -OO`: no docstrings, no asserts).
`tools/opcode_map.py` compiles the same sources with a real CPython 3.11
(`/usr/lib/python3.11`, 3.11.2) and compares the bytecode instruction by instruction (without
the inline cache entries). Every instruction is a vote; a game opcode is mapped if 99 % of its
votes name one real opcode. Result (svn 2464723):

| | |
|---|---|
| modules compared | 453 (26 skipped: the sources differ between the game and 3.11.2) |
| code objects / instructions | 11,830 (172 differ) / 512,918 |
| game opcodes seen | 96; 95 mapped, one to one, with at least 99.99 % of the votes |
| operands | identical (only the opcode numbers are shuffled) |
| CACHE | opcode 0 as in CPython 3.11 |

The compiled bytecode of 3.11.2 and the game (3.11.6 according to the engine) is identical
wherever the source is identical; the 26 skipped modules differ in the source (e.g. `argparse`,
`typing`, `enum`: changes between the patch releases). Example: game `202` = `LOAD_CONST`,
`90` = `STORE_NAME`, `196` = `LOAD_NAME`, `204` = `BUILD_MAP`, `155` = `MAP_ADD`, `214` =
`RESUME`, `226` = `CALL`, `172` = `PRECALL`, `73` = `PUSH_NULL`, `13` = `RETURN_VALUE`.
The table is `app/src/lib/opcode-map.json` (`names`).

**Differences from CPython 3.11 (NeoX additions).** Only one: game opcode `222` is
`LOAD_ATTR` and `LOAD_METHOD` in one opcode, as in CPython 3.12 (operand = name index << 1 |
method flag, 9 cache entries instead of 4 and 10). It is not mapped. The jump operands differ
too (they count the cache entries). Seven more game opcodes (46, 54, 63, 64, 88, 25, 26: 53
instructions in 100,972 `.pyc` files, only in `specialist`, `LiveStockMaterialHelper` and the
async test of `unittest`) are rare real opcodes that the compared modules do not use
(`GET_LEN`, `MATCH_*`, `GET_AITER` ...); they are not needed and not mapped. The 21 opcodes of
the data and formula modules (`RESUME`, `LOAD_CONST`, `BUILD_MAP`, `MAP_ADD`, `BUILD_CONST_KEY_MAP`,
`BUILD_LIST`, `BUILD_TUPLE`, `BUILD_SET`, `LIST_EXTEND`, `SET_UPDATE`, `DICT_UPDATE`,
`STORE_NAME`, `LOAD_NAME`, `PUSH_NULL`, `PRECALL`, `CALL`, `POP_TOP`, `EXTENDED_ARG`,
`IMPORT_NAME`, `IMPORT_FROM`, `RETURN_VALUE`) are all mapped; `python tools/opcode_map.py`
checks this and exits with 1 otherwise.

### Decision: table in the repository, checked and re-derived at run time

The app needs the mapping without the Python tools. Options were (a) a fixed table made by the
script, or (b) deriving it in the browser from the game's standard library modules, which needs
the real bytecode as reference. The app uses both:

- `opcode-map.json` holds the table (`names`) **and** a small reference: for 17 standard library
  modules (107 KB of `.pyc` in the game) the opcodes of the real 3.11 bytecode, without the
  cache entries (`refs`, written by `tools/opcode_map.py` from the same compilation).
- Extraction stores the game's copies of these modules under `pyref/<name>` (next to
  `module/<name>`, see below).
- `resolveOpcodes` (`pymodule.ts`) compares the game modules with the reference
  instruction by instruction (code objects of equal length only), derives the mapping by the same
  vote and compares it with the table. All game opcodes that are clear (at least 3 votes, 99 %)
  are checked.
- Table and game agree: nothing to report (`status.problem` empty). They differ (NetEase
  renumbered the opcodes in an engine update): the **derived mapping is used**, and the
  difference is reported clearly: on the console, in `ExtractMeta.failed` (key `opcode-map`) and
  in `OpcodeStatus.changes`. The table in the repository should then be renewed with
  `python tools/opcode_map.py --write`. No reference in the cache or none matches (the standard
  library of the game changed): the table is used unchecked, with a note.

So game updates do not need code changes as long as the engine does not change; an engine
change that only renumbers the opcodes does not even need a new table. If the engine changes
what the opcodes do (e.g. a 3.12 interpreter), the reader refuses unknown opcodes (see below);
then `tools/opcode_map.py` shows what changed (`--verify app/src/lib/opcode-map.json` checks that
the table is current; exit code 1 if not).

### Reader

`tools/pymodule.py` (Python) and `app/src/lib/pymodule.ts` (TypeScript) run the bytecode of
the module on a small stack machine that supports exactly what is needed to build data:
`LOAD_CONST`, `LOAD_NAME`, `STORE_NAME`, `BUILD_MAP`, `BUILD_CONST_KEY_MAP`, `MAP_ADD`,
`BUILD_LIST/TUPLE/SET`, `LIST_APPEND`, `LIST_EXTEND`, `SET_UPDATE`, `DICT_UPDATE`,
`DICT_MERGE`, `LIST_TO_TUPLE`, `STORE_SUBSCR`, `PUSH_NULL`, `PRECALL`, `CALL`, `KW_NAMES`,
`IMPORT_NAME`, `IMPORT_FROM`, `POP_TOP`, `EXTENDED_ARG`, `RESUME`, `NOP`, `RETURN_VALUE`, and
skips cache entries (opcode 0). Calls are limited: `OUTER_DICT`, `INNER_DICT`, `UNIQ_DICT`
(copy of the dict), `SLIM_TUPLE`, `UNIQ_TUPLE` (the tuple), `dict`, `list`, `tuple`;
`lan_translate(...)` and `fix_gmt8(...)` are recorded as `{"__call__": name, "args": [[arg, ...]]}`
exactly like the calls in bindict tables, so `localize` and `gameText` work on them (the call
is not made). Imports are only markers; imported names are not part of the result. Everything
else (a function or class definition, attribute access, loops, an unknown opcode number, a call
of any other name) raises `PyModuleError` with the opcode and its place. The module is never
imported or run for real.

The result is the global names of the module as plain values, like a decoded bindict table:
dict -> object (keys as strings; a key that is not a string is written as Python's `repr`),
tuple, list and set -> array, `None` -> `null`. Limits: a float with an integer value
(`1.0`) is not distinguishable from an int in JS (the JSON of the Python reader has `1.0`);
integers above 2^53 lose precision; `bytes` become `{"__bytes__": hex}`, complex numbers
`{"__complex__": [re, im]}`; sets keep the order of the file.

### Cache and API

Extraction (`extract.ts`) stores the `.pyc` bytes: `module/<name>` for the modules in
`game_common/data/*.pyc` that are not bindict, and for `game_common/data/formula_data/*.pyc`
(`module/formula_data/damage_formula`, ...; `module/global_params_data` up to game version
2464723), `pyref/<name>` for the reference modules (standard library modules that are still plain
`.pyc`: `tools/opcode_map.py`, see below). It reads each module once while extracting; problems go to `meta.failed`.

```ts
const m = await moduleByKey("formula_data/damage_formula"); // data.ts: Record<string, unknown>
(m.Leaves as unknown[]).length; // 118
await tableByKey("module/formula_data/damage_formula"); // the same through the table API
```

`tools/dump_json.py` writes the same values to `gamefiles/json/modules/<name>.json` (e.g.
`modules/formula_data/damage_formula.json`);
`python tools/pymodule.py <file.pyc> [name ...]` prints one module as JSON. The tests compare
the TypeScript reader with this JSON for all 7 modules (`tests/pymodule.test.ts`); the hide bonus
(0.16 / 0.25 / 0.33 / 0.40 for quality 1 to 4, HP and Psi Intensity) is checked in `tests/hides.test.ts`.

**Opcode references from game version 2491297.** The standard library modules are LPY6 files now:
only about 30 of them are plain `.pyc` and can be compared with CPython 3.11, and some opcodes of the
data modules (`BUILD_SET`, `SET_UPDATE`) occur in none of them. `tools/opcode_map.py --base
app/src/lib/opcode-map.json --write` keeps the names of the table for the opcodes that the
comparable modules do not show (only when every opcode that they show agrees) and chooses new
reference modules among the plain ones. The mapping itself did not change in 2491297 (all 76
derived opcodes agree).

## 8. Updates and fallback

A game update must not break the app. The app keeps **two versions** of the data in the browser
(IndexedDB `once-human-data`, version 3) and only uses a new one when it can work with it. Besides,
the site can ship a fixed version, the snapshot ([data-snapshot.md](data-snapshot.md)): without own
data, or when it is the newer game version, `data.ts` reads the snapshot instead of the active slot.

### Versions and slots

| Term | Meaning |
|---|---|
| active | the version that `data.ts` and all loaders read |
| previous | the version before it (kept as fallback), or none |
| failed update | a game update that was read but not taken over: only a record, no data |

Each version lives in a **slot** with its blobs, its icons and its meta data. Slot `a` is the
layout of database version 2 (stores `blobs`, `icons`, key `meta` in `kv`); slot `b` has the stores
`blobs_b`, `icons_b` and the key `meta_b`. The key `slots` in `kv` holds the state
`{active, previous, failed}`. The upgrade from version 2 only adds the stores and the state: the
data that was there stays in slot `a` and becomes the active version, nothing is copied.

`store.ts` reads only the active slot (`getBlob`, `getBlobs`, `getIcons`, `loadMeta`). The logic
(which slot, what happens after an update, a switch or a delete) is in `versions.ts` as pure
functions with tests; `store.ts` applies it.

### Reading an update

1. **Fingerprint** (content based: per wanted entry the `crc` and size of the NPK index, the version
   file and `EXTRACT_SCHEMA`, see `contentFingerprint` in `extract.ts`): files that match the active
   or the previous version are not read again; this keeps a switch to the older version in place.
   Files of a failed update are not tried again with the same app build (`failed.appBuild`); a new
   app build tries them again, because the fix may be in the app. "Try again" forces a new reading.
2. **Extraction** in the worker: with a usable snapshot of the site only what differs from it is
   unpacked ([data-snapshot.md](data-snapshot.md), "Incremental reading"), else everything; nothing
   is stored when it throws.
3. **Validation** (`validate.ts`, in the worker, before anything is stored), see below.
4. **Saving** (`saveExtract`):
   - no critical problem: the slot that is not active is emptied (the old previous version is
     deleted), the new version is written to it, and the state changes in the same transaction,
     so the version becomes active completely or not at all. The version so far becomes the
     previous one (not when it had critical problems itself);
   - critical problems and an active version exists: nothing is written except the record of the
     failed update (report, game version, fingerprint, app build). The active version stays;
   - critical problems and no other version: the data is stored as the active version, with the
     report, so that the table browser works and the page can explain the problem.

Size: one version is about 150 MB of tables plus the icons (a few MB); two versions are about
300 MB. The page shows the size of each version and `navigator.storage.estimate()`. The previous
version can be deleted. The old previous version is deleted before the new one is written, so the browser never holds
three versions. If writing fails (for example the storage is full), the active version stays, but
the old previous version is gone.

### Validation

`validateExtract` does what the calculator does, once, on the new data in memory:

1. decodes every bindict blob (about 14,000; a format change such as a new tag throws here);
2. reads the Python modules (opcode mapping, `module/...`);
3. runs `loadWeapons`, `loadMods`, `loadArmor` (with hides), `loadCradle`, `loadDeviations` (with
   the behaviour trees `tree/behavior_sco_me*` of the new data), `loadKeywords` with a `getTable`
   that points to the new data;
4. checks loose minimums (`LIMITS`): at least 80 weapons, 500 mods, 100 armor parts, 90 % of the
   weapons complete (tiers, stars, fire rate, magazine), M82A1 with at least 3 tiers (the game
   has 99, 871, 174 and 5), 1,000 English texts, not less than half of the tables of the active
   version, not more than 5 % of the tables unreadable.

It takes about 3 s on a desktop PC (decoding 2.6 s, loaders 0.6 s) and runs while the progress bar
shows the step "Check". The report has **critical** problems (the calculator cannot work: a core
table in `CORE_TABLES` is unreadable or missing, a loader fails or finds too little) and
**warnings** (other tables, Python modules, the damage formula, icons). Eight tables that this
reader cannot decode are known (`KNOWN_UNDECODABLE`) and give no warning.

### What the user sees

- Data page: the active and the previous version (game version, date, size), the buttons "Switch to
  the previous / newer version" (with a question) and "Delete previous version". After a failed
  update a calm notice: the app keeps using version X from date Y; details (critical problems,
  warnings, unreadable files) can be opened and copied for a bug report; "Try again".
- Calculator: a small notice when a fallback version is active (failed update, or the older
  version was chosen). Tables that exist but cannot be decoded at run time are reported with a
  link to the data page; the calculator keeps working with the rest.
- Texts: asset `data` (page) and `datastatus` (calculator), in both languages.

### Tests

- `tests/versions.test.ts`: the version logic (pure functions).
- `tests/validate.test.ts`: thresholds with injected loaders; with the game files, healthy data
  and data damaged on purpose (cut-off table, missing table, unknown tag, too few weapons, a
  format change in many tables).
- `tests/browser/store-check.js`: the database layer (migration of a version 2 database,
  versions, switch, rejected update, icons per version). Node has no IndexedDB and the project
  does not use a fake, so it runs in the browser: open a build with `?devtest` (this exposes
  `window.__ohStore`) and run the script in the page. `window.__ohRun(files, {corrupt, remove},
  force)` reads game files given as `File` objects; `corrupt` and `remove` list table keys to
  damage after the extraction, to try the failure path.

## Implementations

- Python: `tools/` (reference, writes JSON; `pymarshal.py`, `pymodule.py`, `opcode_map.py` for the Python modules)
- TypeScript: `app/src/lib/` (runs in the browser)
