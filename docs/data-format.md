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

## Input files

Paths relative to the game folder (`steamapps/common/Once Human`):

| File | Use |
|---|---|
| `script.npk` | all Python modules and data tables (~100,000 files) |
| `Documents/script.npk` | patch overlay (newer versions of some files) |
| `Documents/patch.npk` | patch overlay |
| `ONCE_HUMAN.exe` | holds the zstd dictionaries |
| `package__npk__version__bin` | zlib-compressed JSON with the version (`svn_no`) |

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

## Implementations

- Python: `tools/` (reference, writes JSON)
- TypeScript: `app/src/lib/` (runs in the browser)
