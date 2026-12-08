#!/usr/bin/env python3
"""Extract (decompress) all files of the Once Human script archives.

Usage: python3 tools/extract_scripts.py [out_dir] [path-prefix]
Default out_dir: gamefiles/scripts_out

Order: gamefiles/script.npk first, then the patch overlays
gamefiles/Documents/script.npk and gamefiles/Documents/patch.npk
(newer files overwrite older ones).

Compression flags (low byte of the last index field):
  0  = stored
  3  = zstd, no dictionary
  10 = zstd with dictionary (id 0x6a4ac76b). The dictionary is embedded
       in ONCE_HUMAN.exe: search for the magic 37 a4 30 ec + the id, 256 KiB.
"""
import os
import re
import sys

import zstandard as zs

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from npk import read_index  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GF = os.path.join(ROOT, "gamefiles")
ARCHIVES = ["script.npk", "Documents/script.npk", "Documents/patch.npk"]
DICT_SIZE = 0x40000


def load_dicts():
    """Return {dict_id: ZstdCompressionDict} for all zstd dictionaries in the exe."""
    exe = open(os.path.join(GF, "ONCE_HUMAN.exe"), "rb").read()
    out = {}
    for m in re.finditer(re.escape(bytes.fromhex("37a430ec")), exe):
        did = int.from_bytes(exe[m.start() + 4:m.start() + 8], "little")
        out.setdefault(did, zs.ZstdCompressionDict(exe[m.start():m.start() + DICT_SIZE]))
    return out


def frame_dict_id(raw):
    """Dictionary id from a zstd frame header (0 = none)."""
    if raw[:4] != b"\x28\xb5\x2f\xfd":
        return None
    fhd = raw[4]
    did_size = [0, 1, 2, 4][fhd & 3]
    pos = 5 + (0 if fhd & 0x20 else 1)  # window descriptor unless single segment
    return int.from_bytes(raw[pos:pos + did_size], "little") if did_size else 0


def decompress(raw, size, dicts):
    did = frame_dict_id(raw)
    if did is None:
        return raw
    zd = zs.ZstdDecompressor(dict_data=dicts[did]) if did else zs.ZstdDecompressor()
    return zd.decompress(raw, max_output_size=max(size, 1))


def main(out, prefix=""):
    dicts = load_dicts()
    total = 0
    for name in ARCHIVES:
        path = os.path.join(GF, name)
        if not os.path.exists(path):
            continue
        data = open(path, "rb").read()
        n = 0
        for e in read_index(data):
            p = e.path
            if not p.startswith(prefix) or e.size == 0:
                continue
            raw = data[e.offset:e.offset + e.zsize]
            body = decompress(raw, e.size, dicts) if e.flags else raw
            if len(body) != e.size:
                print("size mismatch:", name, p, len(body), e.size, file=sys.stderr)
            dst = os.path.join(out, p.replace("\\", "/"))
            os.makedirs(os.path.dirname(dst) or out, exist_ok=True)
            with open(dst, "wb") as f:
                f.write(body)
            n += 1
        print(f"{name}: {n} files")
        total += n
    print("total:", total)


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else os.path.join(GF, "scripts_out"),
         sys.argv[2] if len(sys.argv) > 2 else "")
