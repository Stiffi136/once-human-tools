#!/usr/bin/env python3
"""Decode all bindict data modules to JSON.

Usage: python3 tools/dump_json.py [src_dir] [out_dir]
Default: gamefiles/scripts_out -> gamefiles/json
Decodes game_common/data/*.pyc, game_common/data/buff/*.pyc, client_data/*.pyc
and translate/*.pyc. Logic trees (game_common/data/logic_tree) are not dumped; decode
them on demand with bindict.load().
"""
import glob
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bindict  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def main(src, out):
    ok = fail = 0
    for sub in ["game_common/data", "game_common/data/buff", "client_data", "translate"]:
        os.makedirs(os.path.join(out, sub), exist_ok=True)
        for f in sorted(glob.glob(os.path.join(src, sub, "*.pyc"))):
            name = os.path.basename(f)[:-4]
            try:
                data = bindict.load(f)
            except ValueError:
                continue  # not a bindict module
            except Exception as e:  # noqa: BLE001
                print("FAIL", sub, name, e, file=sys.stderr)
                fail += 1
                continue
            with open(os.path.join(out, sub, name + ".json"), "w", encoding="utf-8") as fh:
                json.dump(bindict.jsonable(data), fh, ensure_ascii=False, indent=1, default=str)
            ok += 1
    print("ok", ok, "failed", fail)


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "gamefiles/scripts_out"),
         sys.argv[2] if len(sys.argv) > 2 else os.path.join(ROOT, "gamefiles/json"))
