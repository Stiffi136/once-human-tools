#!/usr/bin/env python3
"""Reconstruct the opcode mapping "game opcode -> CPython 3.11 opcode".

NetEase shuffled the opcode numbers of its CPython 3.11 build. The game ships many modules
of the Python standard library as .pyc files with the shuffled opcodes. Compile the same
sources with a real CPython 3.11 (docstrings and asserts removed, as the game does) and
compare the bytecode instruction by instruction: every instruction is one vote
(game opcode -> real opcode). The winner needs 99 % of the votes.

Output (--write): app/src/lib/opcode-map.json
  names   game opcode -> CPython 3.11 opcode name (what the readers use)
  refs    a few small standard library modules: the .pyc file names in the game and the
          opcodes of the real (3.11) bytecode, without cache entries. The app derives the
          mapping again from these at run time and compares it with `names`.
  extras  game opcodes without a CPython 3.11 counterpart (NeoX additions)

Usage:
  python3 tools/opcode_map.py [scripts_dir] [--stdlib DIR] [--base FILE] [--write [FILE]] [--verify FILE] [--verbose]
  Default scripts_dir: gamefiles/scripts_out; stdlib: the running interpreter's.
  --verify FILE  compare the table in FILE with the game files; exit 1 if it is out of date.
  --base FILE    take the names of FILE for the game opcodes that the compared modules do not show,
                 when every opcode they show agrees with FILE (else exit 1, nothing is taken).
                 From game version 2491297 most standard library modules are no plain .pyc any more
                 (magic "LPY6", see docs/data-format.md): only about 30 modules can be compared, and
                 opcodes such as BUILD_SET and SET_UPDATE of the data modules occur in none of them.
Needs CPython 3.11 (the bytecode of other versions differs). Exit code 1 also if an opcode of
a data module is not mapped.
"""
import argparse
import base64
import collections
import dis
import json
import os
import sys
import sysconfig
import types

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pymarshal  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_OUT = os.path.join(ROOT, "app/src/lib/opcode-map.json")
# The game compiles its Python modules with docstrings and asserts removed (python -OO).
OPTIMIZE = 2
MIN_SHARE = 0.99
SKIP_DIRS = {"__pycache__", "test", "tests", "idlelib", "lib2to3", "turtledemo", "tkinter"}
# Opcodes that the module readers execute (tools/pymodule.py, app/src/lib/pymodule.ts):
# the reference modules must cover them well.
CORE = {
    "LOAD_CONST", "BUILD_MAP", "BUILD_CONST_KEY_MAP", "BUILD_LIST", "BUILD_TUPLE", "LIST_EXTEND",
    "DICT_UPDATE", "STORE_NAME", "LOAD_NAME", "STORE_SUBSCR", "RESUME", "RETURN_VALUE", "NOP",
    "PRECALL", "CALL", "PUSH_NULL", "POP_TOP", "MAP_ADD", "EXTENDED_ARG", "IMPORT_NAME",
    "IMPORT_FROM", "KW_NAMES", "LIST_APPEND", "DICT_MERGE", "BUILD_SET", "SET_UPDATE", "LIST_TO_TUPLE",
}
REF_BUDGET = 120_000  # bytes of game .pyc files that the app has to keep as reference
EXTRAS = {
    222: "LOAD_ATTR and LOAD_METHOD in one opcode (as in CPython 3.12): operand = name index << 1 "
         "| method flag, 9 cache entries",
}


def real_objects(co):
    """All code objects of a real module, depth first (same order as pymarshal.code_objects)."""
    yield co
    for c in co.co_consts:
        if isinstance(c, types.CodeType):
            yield from real_objects(c)


def instructions(code):
    """[(opcode, operand, number of cache entries)] without the inline cache entries.

    CACHE is opcode 0 in the game, as in CPython 3.11.
    """
    out = []
    for i in range(0, len(code), 2):
        if code[i] == 0:
            if out:
                out[-1][2] += 1
        else:
            out.append([code[i], code[i + 1], 0])
    return out


def same_shape(a, b):
    """Real code object `a` and game code `b` come from the same source (bytecode ignored)."""
    return (
        a.co_name == b.name
        and a.co_names == b.names
        and len(a.co_consts) == len(b.consts)
        and all(
            (isinstance(x, types.CodeType) and isinstance(y, pymarshal.Code))
            or (isinstance(x, (set, frozenset)) and isinstance(y, pymarshal.PySet) and x == y)
            or (type(x) is type(y) and x == y)
            for x, y in zip(a.co_consts, b.consts)
        )
    )


def stdlib_dir(override=None):
    return override or sysconfig.get_paths()["stdlib"]


def candidates(scripts, stdlib):
    """(module path relative to the stdlib, game .pyc, source .py) for shared modules."""
    for dirpath, dirs, files in os.walk(scripts):
        rel = os.path.relpath(dirpath, scripts)
        parts = [] if rel == "." else rel.split(os.sep)
        if any(p in SKIP_DIRS for p in parts):
            dirs[:] = []
            continue
        for f in sorted(files):
            if f.endswith(".pyc"):
                src = os.path.join(stdlib, *parts, f[:-1])
                if os.path.isfile(src):
                    yield "/".join(parts + [f[:-1]]), os.path.join(dirpath, f), src


class Result:
    def __init__(self):
        self.votes = collections.defaultdict(collections.Counter)  # game op -> Counter(real op)
        self.arg_diff = collections.Counter()  # (game op, real op) -> instructions with other operand
        self.cache_diff = collections.Counter()  # (real op, real caches, game caches) -> n
        self.stats = collections.Counter()
        self.per_module = {}  # rel -> dict(path, size, ops=Counter(game op), streams, clean)


def compare(scripts, stdlib, verbose=False):
    res = Result()
    for rel, pyc, src in candidates(scripts, stdlib):
        try:
            with open(src, "rb") as f:
                real = compile(f.read(), rel, "exec", dont_inherit=True, optimize=OPTIMIZE)
            game = pymarshal.load_pyc(pyc)
        except Exception as e:  # noqa: BLE001
            res.stats["skipped"] += 1
            if verbose:
                print("skip", rel, type(e).__name__, e, file=sys.stderr)
            continue
        A, B = list(real_objects(real)), list(pymarshal.code_objects(game))
        if len(A) != len(B):
            res.stats["skipped"] += 1
            if verbose:
                print("skip", rel, "code objects", len(A), len(B), file=sys.stderr)
            continue
        res.stats["modules"] += 1
        mod = {"path": os.path.relpath(pyc, scripts), "size": os.path.getsize(pyc),
               "ops": collections.Counter(), "streams": [], "clean": True}
        for x, y in zip(A, B):
            res.stats["code_objects"] += 1
            ix, iy = instructions(x.co_code), instructions(y.code)
            if not same_shape(x, y) or len(ix) != len(iy):
                res.stats["code_objects_mismatch"] += 1
                mod["streams"].append(None)
                continue
            mod["streams"].append(bytes(i[0] for i in ix))
            for (rop, rarg, rc), (gop, garg, gc) in zip(ix, iy):
                res.votes[gop][rop] += 1
                mod["ops"][gop] += 1
                if rarg != garg:
                    res.arg_diff[(gop, rop)] += 1
                if rc != gc:
                    res.cache_diff[(rop, rc, gc)] += 1
                res.stats["instructions"] += 1
        mod["clean"] = sum(x is None for x in mod["streams"]) <= 0.05 * len(mod["streams"])
        res.per_module[rel] = mod
    return res


def build_map(votes):
    """game opcode -> real opcode (winner with MIN_SHARE of the votes); the rest are conflicts."""
    mapping, conflicts = {}, {}
    for g, c in votes.items():
        real, n = c.most_common(1)[0]
        if n / sum(c.values()) >= MIN_SHARE:
            mapping[g] = real
        else:
            conflicts[g] = c.most_common(4)
    return mapping, conflicts


def choose_refs(res, mapping):
    """Pick small, (almost) fully matching modules that cover the opcodes well (greedy)."""
    target = {g: (10 if dis.opname[r] in CORE else 3) for g, r in mapping.items()}
    have = collections.Counter()
    chosen = []
    pool = {k: m for k, m in res.per_module.items() if m["clean"] and m["size"] <= 80_000}
    total = 0
    while pool:
        def gain(m):
            return sum(max(0, min(target[g], have[g] + n) - min(target[g], have[g]))
                       for g, n in m["ops"].items() if g in target)
        useful = {k: m for k, m in pool.items() if gain(m) >= 5 and total + m["size"] <= REF_BUDGET}
        if not useful:
            break
        best = max(useful, key=lambda k: gain(useful[k]) / (useful[k]["size"] + 2000))
        m = pool.pop(best)
        chosen.append(best)
        total += m["size"]
        for g, n in m["ops"].items():
            have[g] += n
    return chosen, have, total


def used_opcodes(scripts):
    """Game opcodes in the data modules that are plain Python code: game_common/data/*.pyc without
    bindict, and game_common/data/formula_data/*.pyc. Returns (Counter, module count)."""
    used = collections.Counter()
    n = 0
    base = os.path.join(scripts, "game_common/data")
    for sub in ("", "formula_data"):
        d = os.path.join(base, sub)
        for f in sorted(os.listdir(d)) if os.path.isdir(d) else []:
            if not f.endswith(".pyc"):
                continue
            try:
                co = pymarshal.load_pyc(os.path.join(d, f))
            except Exception:  # noqa: BLE001
                continue
            if "bindict" in co.names:
                continue
            n += 1
            for c in pymarshal.code_objects(co):
                for i in range(0, len(c.code), 2):
                    used[c.code[i]] += 1
    return used, n


def build_table(res, mapping, refs):
    ops_table = {g: dis.opname[r] for g, r in mapping.items()}
    return {
        "python": "%d.%d.%d" % sys.version_info[:3],
        "optimize": OPTIMIZE,
        "magic": pymarshal.MAGIC.hex(),
        "names": {str(g): ops_table[g] for g in sorted(ops_table)},
        "extras": {str(g): v for g, v in EXTRAS.items()},
        "opnames": [dis.opname[i] if dis.opname[i][0] != "<" else "" for i in range(256)],
        "refs": {
            k.replace("/", "_").removesuffix(".py"): {
                "file": res.per_module[k]["path"],
                "ops": [base64.b64encode(s).decode() if s is not None else "" for s in res.per_module[k]["streams"]],
            }
            for k in refs
        },
    }


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("scripts", nargs="?", default=os.path.join(ROOT, "gamefiles/scripts_out"))
    ap.add_argument("--stdlib")
    ap.add_argument("--write", nargs="?", const=DEFAULT_OUT, metavar="FILE")
    ap.add_argument("--verify", metavar="FILE")
    ap.add_argument("--base", metavar="FILE")
    ap.add_argument("--verbose", action="store_true")
    a = ap.parse_args()
    if sys.version_info[:2] != (3, 11):
        sys.exit("needs CPython 3.11, running %s" % sys.version.split()[0])

    res = compare(a.scripts, stdlib_dir(a.stdlib), a.verbose)
    s = res.stats
    mapping, conflicts = build_map(res.votes)
    print("compared %d modules (%d skipped: other source version), %d code objects (%d differ), %d instructions"
          % (s["modules"], s["skipped"], s["code_objects"], s["code_objects_mismatch"], s["instructions"]))
    print("game opcodes seen: %d, mapped: %d, conflicts: %d" % (len(res.votes), len(mapping), len(conflicts)))
    for g, c in sorted(conflicts.items()):
        print("  game %d is not clear: %s%s" % (g, [(dis.opname[r], n) for r, n in c],
                                                  "  [known NeoX extra]" if g in EXTRAS else ""))
    inv = collections.defaultdict(list)
    for g, r in mapping.items():
        inv[r].append(g)
    dup = {dis.opname[r]: gs for r, gs in inv.items() if len(gs) > 1}
    print("one to one:" , "yes" if not dup else "NO %s" % dup)
    other_args = [(g, dis.opname[r], n) for (g, r), n in res.arg_diff.items() if r not in dis.hasjrel and r not in dis.hasjabs
                  and dis.opname[r] not in ("LOAD_ATTR", "LOAD_METHOD")]
    print("operands that differ (not jumps, not attribute access):", other_args or "none")
    caches = sorted({(dis.opname[r], rc, gc) for (r, rc, gc) in res.cache_diff})
    print("cache entries that differ from CPython 3.11 (opcode, 3.11, game):", caches)
    unseen = [dis.opname[r] for r in sorted(set(dis.opmap.values()) - set(mapping.values()))
              if dis.opname[r][0] != "<" and dis.opname[r] != "CACHE"]
    print("CPython 3.11 opcodes not seen in the compared modules (cannot be mapped):", ", ".join(unseen))
    rc = 0
    if a.base:
        with open(a.base) as f:
            base = json.load(f)["names"]
        differ = {g: (base[str(g)], dis.opname[r]) for g, r in mapping.items()
                  if str(g) in base and base[str(g)] != dis.opname[r]}
        if differ:
            print("the compared modules disagree with %s (game opcode: base, derived): %s" % (a.base, differ))
            rc = 1
        else:
            kept = {int(k): nm for k, nm in base.items() if int(k) not in mapping and nm in dis.opmap}
            for g, nm in kept.items():
                mapping[g] = dis.opmap[nm]
            print("all %d derived opcodes agree with %s; %d names taken from it: %s"
                  % (len(mapping) - len(kept), a.base, len(kept), ", ".join(sorted(kept.values()))))
    if a.verbose:
        for g in sorted(mapping):
            print("  %3d -> %3d %-26s %d votes" % (g, mapping[g], dis.opname[mapping[g]], sum(res.votes[g].values())))

    used, nmod = used_opcodes(a.scripts)
    print("opcodes in the %d plain-Python data modules (game numbering):" % nmod)
    unmapped = []
    for g, n in sorted(used.items()):
        nm = "CACHE" if g == 0 else dis.opname[mapping[g]] if g in mapping else "UNMAPPED"
        if nm == "UNMAPPED":
            unmapped.append(g)
        print("  %3d x%-6d %s%s" % (g, n, nm, "" if g == 0 or nm == "UNMAPPED" or res.votes[g] else ""))

    refs, have, size = choose_refs(res, mapping)
    print("reference modules (%d bytes in the game): %s" % (size, ", ".join(refs)))
    weak = [dis.opname[mapping[g]] for g in mapping if dis.opname[mapping[g]] in CORE and have[g] < 10]
    if weak:
        print("core opcodes with fewer than 10 reference instructions:", weak)

    table = build_table(res, mapping, refs)
    if a.write and rc:
        print("not written: the mapping is not clear")
    elif a.write:
        with open(a.write, "w") as f:
            json.dump(table, f, indent=1)
            f.write("\n")
        print("wrote", a.write)
    if a.verify:
        with open(a.verify) as f:
            old = json.load(f)
        if old["names"] != table["names"]:
            diff = {k: (old["names"].get(k), table["names"].get(k)) for k in set(old["names"]) | set(table["names"])
                    if old["names"].get(k) != table["names"].get(k)}
            print("OUT OF DATE: the opcode mapping in %s differs from the game files: %s" % (a.verify, diff))
            rc = 1
        else:
            print("%s matches the game files" % a.verify)
    if unmapped:
        print("ERROR: opcodes of the data modules are not mapped:", unmapped)
        rc = 1
    sys.exit(rc)


if __name__ == "__main__":
    main()
