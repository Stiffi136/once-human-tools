# Once Human game data format

How the game data tables get from the installed game to JSON. Everything here was
found by inspecting the files of the Steam version (game version `svn_no` 2464723,
December 2026). Nothing needs decryption or decompilation.

## Overview

| Layer | What | Notes |
|---|---|---|
| 1. Archive | `.npk` (NeoX engine, magic `NXPK`) | `script.npk` + patch overlays |
| 2. Compression | zstd per file | some files need a dictionary from `ONCE_HUMAN.exe` |
| 3. Module | `.pyc` (CPython 3.11 marshal) | the code is irrelevant; the data is a bytes constant |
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

All values are little endian. `sign` is a hash of the path. The CRC fields are not
plain CRC32 and are not needed. The low 16 bits of `flags` select the compression:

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
CPython 3.11 `marshal` data. The opcodes are shuffled, but this does not matter:
only the constants of the code object are needed.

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
| `0x11` | negative int, varint (value = -v) |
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

### Status

1,881 of 1,888 tables decode. The 7 failing tables are base building tables
(`build_part_data`, `build_outward_data`, ...), probably because of the `0x86` variant.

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

**In the app.** `app/src/lib/icons.ts` collects the names from the tables (281 names for
the current game), reads the archive indexes (a few at a time, only entries in the icon
folders with a wanted name), unpacks and decodes the icons, and encodes PNG (own encoder,
no canvas needed). The PNG bytes go into the IndexedDB store `icons` under `icon/<name
without extension>`, e.g. `icon/icon_source_sniper_m82`. All icons together are about
4 MB. A new extraction replaces the stored icons; without resource archives in the
chosen folder the old icons stay. The fingerprint of the input files contains the number,
total size and newest modification time of the resource archives (not every archive one by
one).

## Implementations

- Python: `tools/` (reference, writes JSON)
- TypeScript: `app/src/lib/` (runs in the browser)
