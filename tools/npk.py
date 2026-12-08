#!/usr/bin/env python3
"""Read NeoX NPK archives (magic NXPK) from Once Human.

Format (see RESEARCH.md):
  0x00  "NXPK"
  0x04  uint32 file count
  0x14  uint32 offset of the index
  index: count x 28 bytes = 7 x uint32
         (sign, offset, zsize, size, zcrc, crc, flags)
  then:  b"NXFN" + 12 bytes, then null-terminated file paths (same order)

Usage:
  python3 tools/npk.py list <file.npk>            # paths, sizes, flags
  python3 tools/npk.py stats <file.npk>           # counts per flag / folder
  python3 tools/npk.py raw <file.npk> <out_dir> [path-prefix]
        # write the raw (still compressed) data of each entry
"""
import os
import struct
import sys
from collections import Counter
from dataclasses import dataclass

ENTRY = struct.Struct("<7I")


@dataclass
class Entry:
    sign: int
    offset: int
    zsize: int
    size: int
    zcrc: int
    crc: int
    flags: int
    path: str


def read_index(data):
    if data[:4] != b"NXPK":
        raise ValueError("not an NXPK archive")
    count, = struct.unpack_from("<I", data, 4)
    idx, = struct.unpack_from("<I", data, 0x14)
    nxfn = idx + count * ENTRY.size
    if data[nxfn:nxfn + 4] != b"NXFN":
        raise ValueError(f"NXFN block not found at {nxfn:#x}")
    names = data[nxfn + 16:].split(b"\0")
    entries = []
    for i in range(count):
        f = ENTRY.unpack_from(data, idx + i * ENTRY.size)
        entries.append(Entry(*f, names[i].decode("utf-8", "replace")))
    return entries


def main(argv):
    if len(argv) < 3:
        sys.exit(__doc__)
    cmd, fn = argv[1], argv[2]
    data = open(fn, "rb").read()
    entries = read_index(data)
    if cmd == "list":
        for e in entries:
            print(f"{e.flags:3d}\t{e.zsize}\t{e.size}\t{e.path}")
    elif cmd == "stats":
        print("files:", len(entries))
        print("flags:", Counter(e.flags for e in entries).most_common())
        top = Counter(e.path.replace("\\", "/").split("/")[0] for e in entries)
        print("top folders:", top.most_common(30))
    elif cmd == "raw":
        out, prefix = argv[3], (argv[4] if len(argv) > 4 else "")
        n = 0
        for e in entries:
            if not e.path.startswith(prefix):
                continue
            p = os.path.join(out, e.path.replace("\\", "/"))
            os.makedirs(os.path.dirname(p), exist_ok=True)
            with open(p, "wb") as f:
                f.write(data[e.offset:e.offset + e.zsize])
            n += 1
        print("written:", n)
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main(sys.argv)
