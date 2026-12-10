#!/usr/bin/env python3
"""Decode all bindict data modules to JSON.

Usage: python3 tools/dump_json.py [src_dir] [out_dir]
Default: gamefiles/scripts_out -> gamefiles/json
Decodes game_common/data/*.pyc, game_common/data/buff/*.pyc, client_data/*.pyc
and translate/*.pyc. Logic trees (game_common/data/logic_tree) are not dumped; decode
them on demand with bindict.load().

Modules of game_common/data that are plain Python code (no bindict: global_params_data,
formula_data/*, ...) are read by tools/pymodule.py and written to
<out>/modules/<name>.json (name relative to game_common/data, e.g. modules/global_params_data.json,
modules/formula_data/damage_formula.json): {"<global name>": value, ...}, the same values
that app/src/lib/pymodule.ts gives for the cache key "module/<name>".
"""
import glob
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bindict  # noqa: E402
import pymarshal  # noqa: E402
import pymodule  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def dump_modules(src, out):
    """Plain-Python data modules -> <out>/modules/<name>.json; returns (ok, failed)."""
    names = pymodule.load_opcode_names()
    base = os.path.join(src, "game_common/data")
    ok = fail = 0
    for sub in ["", "formula_data"]:
        for f in sorted(glob.glob(os.path.join(base, sub, "*.pyc"))):
            name = (sub + "/" if sub else "") + os.path.basename(f)[:-4]
            if name.endswith("__init__"):
                continue
            try:
                co = pymarshal.load_pyc(f)
                if pymodule.is_bindict(co):
                    continue
                data = pymodule.run(co, names)
            except Exception as e:  # noqa: BLE001
                print("FAIL module", name, e, file=sys.stderr)
                fail += 1
                continue
            path = os.path.join(out, "modules", name + ".json")
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w", encoding="utf-8") as fh:
                json.dump(pymodule.to_json(data), fh, ensure_ascii=False, indent=1)
            ok += 1
    return ok, fail


def main(src, out):
    ok = fail = 0
    modules = dump_modules(src, out)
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
    print("ok", ok, "failed", fail, "python modules", modules[0], "failed", modules[1])


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "gamefiles/scripts_out"),
         sys.argv[2] if len(sys.argv) > 2 else os.path.join(ROOT, "gamefiles/json"))
