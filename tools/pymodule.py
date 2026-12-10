#!/usr/bin/env python3
"""Read game data modules that are plain Python code (no bindict) without running them.

Examples: game_common/data/global_params_data.pyc and game_common/data/formula_data/*.pyc.
A module like this only builds dicts, lists and tuples from constants. This reader
executes the module's bytecode on a small stack machine that knows just the opcodes for
that and a few harmless calls (`INNER_DICT({...})`, `lan_translate("...")`). Anything
else raises PyModuleError; nothing is ever imported or executed for real.

The game's opcode numbers are shuffled; `app/src/lib/opcode-map.json` (made by
tools/opcode_map.py) maps them back to the CPython 3.11 names. See docs/data-format.md,
"Python modules". The TypeScript twin is app/src/lib/pymodule.ts.

Usage: python3 tools/pymodule.py <file.pyc> [name ...]   (JSON on stdout)
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pymarshal  # noqa: E402
from pymarshal import Code  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MAP_FILE = os.path.join(ROOT, "app/src/lib/opcode-map.json")


class PyModuleError(ValueError):
    pass


def load_opcode_names(path=MAP_FILE):
    """game opcode number -> CPython 3.11 opcode name."""
    with open(path) as f:
        return {int(k): v for k, v in json.load(f)["names"].items()}


class Marker:
    """Something a module imports. Only a few names may be called (see CALLABLE)."""

    def __init__(self, module, name):
        self.module, self.name = module, name

    def __repr__(self):
        return "<%s.%s>" % (self.module, self.name)


class Module:
    def __init__(self, name):
        self.name = name


class Call(dict):
    """A call that the module records instead of making, e.g. lan_translate("text")."""

    def __hash__(self):
        return hash(repr(sorted(self.items(), key=lambda kv: kv[0])))


# Imported names that may be called, with what the call gives back.
#   dict wrappers (OUTER_DICT ...): a copy of the dict; tuple wrappers: the tuple;
#   lan_translate, fix_gmt8: a record {"__call__": name, "args": [[arg, ...]]}, as in bindict data.
IDENTITY_CALLS = {"OUTER_DICT", "INNER_DICT", "UNIQ_DICT", "SLIM_TUPLE", "UNIQ_TUPLE"}
RECORD_CALLS = {"lan_translate", "fix_gmt8"}
BUILTIN_CALLS = {"dict": dict, "list": list, "tuple": tuple}


def call(func, args, kwargs):
    if isinstance(func, Marker):
        if func.name in IDENTITY_CALLS and len(args) == 1 and not kwargs:
            a = args[0]
            if isinstance(a, dict):
                return dict(a)
            if isinstance(a, (tuple, list)):
                return tuple(a)
            return a
        if func.name in RECORD_CALLS:
            # same shape as the calls in bindict tables: the arguments come as one tuple
            return Call(__call__=func.name, args=[list(args)] + ([kwargs] if kwargs else []))
        raise PyModuleError("call of %r is not allowed" % func)
    if func in BUILTIN_CALLS.values():
        try:
            return func(*args, **kwargs)
        except TypeError as e:
            raise PyModuleError("bad call: %s" % e) from None
    raise PyModuleError("call of %r is not allowed" % (func,))


def run(co, names, imports=True):
    """Execute module code object `co`; return the module's global names as Python values.

    `names`: game opcode -> CPython 3.11 opcode name (load_opcode_names()).
    """
    code = co.code
    g = {}
    imported = set()
    stack = []
    kw_names = None
    ext = 0
    pc = 0
    consts = co.consts
    nm = co.names
    while pc < len(code):
        op, arg = code[pc], code[pc + 1]
        pc += 2
        if op == 0:
            continue  # inline cache entry
        name = names.get(op)
        if name is None:
            raise PyModuleError("unknown game opcode %d at instruction %d: the opcode mapping does not "
                                "cover it (run tools/opcode_map.py)" % (op, pc // 2 - 1))
        arg |= ext
        if name == "EXTENDED_ARG":
            ext = arg << 8
            continue
        ext = 0
        if name in ("RESUME", "NOP", "PRECALL"):
            pass
        elif name == "LOAD_CONST":
            stack.append(consts[arg])
        elif name == "LOAD_NAME":
            n = nm[arg]
            if n in g:
                stack.append(g[n])
            elif n in BUILTIN_CALLS:
                stack.append(BUILTIN_CALLS[n])
            elif n in ("None", "True", "False"):
                stack.append({"None": None, "True": True, "False": False}[n])
            else:
                raise PyModuleError("name %r is not defined" % n)
        elif name == "STORE_NAME":
            g[nm[arg]] = stack.pop()
        elif name == "POP_TOP":
            stack.pop()
        elif name == "PUSH_NULL":
            stack.append(None)  # the NULL slot below a callable
        elif name == "BUILD_MAP":
            items = stack[len(stack) - 2 * arg:]
            del stack[len(stack) - 2 * arg:]
            stack.append({_key(items[i]): items[i + 1] for i in range(0, len(items), 2)})
        elif name == "BUILD_CONST_KEY_MAP":
            keys = stack.pop()
            vals = stack[len(stack) - arg:]
            del stack[len(stack) - arg:]
            stack.append({_key(k): v for k, v in zip(keys, vals)})
        elif name == "MAP_ADD":
            v, k = stack.pop(), stack.pop()
            stack[-arg][_key(k)] = v
        elif name == "BUILD_LIST":
            items = stack[len(stack) - arg:]
            del stack[len(stack) - arg:]
            stack.append(list(items))
        elif name == "BUILD_TUPLE":
            items = stack[len(stack) - arg:]
            del stack[len(stack) - arg:]
            stack.append(tuple(items))
        elif name == "BUILD_SET":
            items = stack[len(stack) - arg:]
            del stack[len(stack) - arg:]
            stack.append(list(items))  # sets are lists here, as in the TypeScript reader
        elif name == "LIST_APPEND":
            v = stack.pop()
            stack[-arg].append(v)
        elif name == "LIST_EXTEND":
            v = stack.pop()
            stack[-arg].extend(v)
        elif name == "SET_UPDATE":
            v = stack.pop()
            stack[-arg].extend(v)
        elif name in ("DICT_UPDATE", "DICT_MERGE"):
            v = stack.pop()
            stack[-arg].update(v)
        elif name == "LIST_TO_TUPLE":
            stack.append(tuple(stack.pop()))
        elif name == "STORE_SUBSCR":
            key, obj, val = stack.pop(), stack.pop(), stack.pop()
            if isinstance(obj, dict):
                obj[_key(key)] = val
            elif isinstance(obj, list):
                obj[key] = val
            else:
                raise PyModuleError("subscript assignment on %s" % type(obj).__name__)
        elif name == "KW_NAMES":
            kw_names = consts[arg]
        elif name == "CALL":
            args = stack[len(stack) - arg:]
            del stack[len(stack) - arg:]
            func = stack.pop()
            stack.pop()  # NULL
            kwargs = {}
            if kw_names:
                n = len(kw_names)
                kwargs = dict(zip(kw_names, args[len(args) - n:]))
                args = args[: len(args) - n]
            kw_names = None
            stack.append(call(func, args, kwargs))
        elif name == "IMPORT_NAME":
            fromlist, level = stack.pop(), stack.pop()
            if not imports:
                raise PyModuleError("imports are not allowed")
            stack.append(Module(nm[arg]))
            stack[-1].fromlist = fromlist
        elif name == "IMPORT_FROM":
            mod = stack[-1]
            if not isinstance(mod, Module):
                raise PyModuleError("IMPORT_FROM without a module")
            stack.append(Marker(mod.name, nm[arg]))
        elif name == "RETURN_VALUE":
            stack.pop()
            break
        else:
            raise PyModuleError("opcode %s (game %d) is not supported by the module reader" % (name, op))
        # imported names are not data
        if name == "STORE_NAME" and isinstance(g.get(nm[arg]), (Marker, Module)):
            imported.add(nm[arg])
    return {k: v for k, v in g.items() if k not in imported}


def _key(k):
    """Dict keys: lists are not hashable, but tuples are; unhashable values never occur as keys."""
    return k


def load_module(path, names=None):
    names = names or load_opcode_names()
    co = pymarshal.load_pyc(path)
    return run(co, names)


def is_bindict(co):
    return "bindict" in co.names


def to_json(v):
    """JSON-able copy: tuples -> lists, tuple keys -> repr (as bindict.jsonable), bytes -> hex."""
    if isinstance(v, dict):
        out = {}
        for k, x in v.items():
            out[k if isinstance(k, (str, int, float, bool)) or k is None else repr(k)] = to_json(x)
        return out
    if isinstance(v, (list, tuple, set, frozenset)):
        return [to_json(x) for x in v]
    if isinstance(v, bytes):
        return {"__bytes__": v.hex()}
    if isinstance(v, complex):
        return {"__complex__": [v.real, v.imag]}
    if v is Ellipsis:
        return {"__ellipsis__": True}
    return v


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    mod = load_module(sys.argv[1])
    if len(sys.argv) > 2:
        mod = {k: mod[k] for k in sys.argv[2:]}
    print(json.dumps(to_json(mod), ensure_ascii=False, indent=1))
