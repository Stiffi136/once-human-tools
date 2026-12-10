/**
 * Reader for game data modules that are plain Python code, not bindict tables
 * (game_common/data/global_params_data.pyc, game_common/data/formula_data/*.pyc, ...).
 * Port of tools/pymodule.py; the procedure is described in docs/data-format.md, "Python modules".
 *
 * A module of this kind only builds dicts, lists and tuples from constants:
 *   data = {"key": INNER_DICT({"value": 0.16}), ...}
 * `readModule` runs its bytecode on a small stack machine that knows only the opcodes for
 * that and a few harmless calls (INNER_DICT(...), lan_translate(...)). Everything else
 * throws a PyModuleError. Nothing is imported or executed for real.
 *
 * The game's opcode numbers are shuffled (NetEase). `opcode-map.json` (made by
 * tools/opcode_map.py) holds the mapping to the CPython 3.11 names and a few small standard
 * library modules as reference: `resolveOpcodes` derives the mapping again from the game's
 * copies of these modules, compares it with the table and reports a difference.
 *
 * Result values are like the decoded bindict tables (see bindict.ts): dicts -> objects (keys as
 * strings), tuples and lists -> arrays, calls -> {__call__, args: [[arg, ...]]}.
 */
import { loads, type CodeObject } from "./marshal";
import MAP from "./opcode-map.json";

export class PyModuleError extends Error {}

/** Magic number and header size of the game's .pyc files. */
const MAGIC = [0xa8, 0x0d, 0x0d, 0x0a];
const HEADER = 16;

/** Opcode table of the repository (tools/opcode_map.py): game opcode -> CPython 3.11 name. */
export const OPCODE_TABLE: ReadonlyMap<number, string> = new Map(
  Object.entries(MAP.names).map(([k, v]) => [Number(k), v]),
);
/** Game opcodes without a CPython 3.11 counterpart (NeoX additions). */
export const OPCODE_EXTRAS: Readonly<Record<string, string>> = MAP.extras;

/**
 * A reference module: key (cache key "pyref/<key>"), file path in the game and, per code object,
 * the real CPython 3.11 opcodes (base64, without cache entries; "" if the code object is not used).
 */
export interface ReferenceModule {
  key: string;
  file: string;
  ops: string[];
}
export const REFERENCE_MODULES: readonly ReferenceModule[] = Object.entries(MAP.refs).map(([key, r]) => ({
  key,
  file: r.file.replaceAll("\\", "/"),
  ops: r.ops,
}));

/** Votes needed for a derived opcode, and the share the winner needs. */
const MIN_VOTES = 3;
const MIN_SHARE = 0.99;

export interface OpcodeChange {
  game: number;
  /** Name in the table of the repository (undefined: not in the table). */
  table?: string;
  /** Name derived from the game's reference modules. */
  derived: string;
}

/** How the opcode mapping was found and whether it still fits the game. */
export interface OpcodeStatus {
  /** "table": no usable reference modules, the repository table is used unchecked. */
  source: "derived" | "table";
  /** Reference modules in the cache, and code objects that matched the reference. */
  refs: number;
  codeObjects: number;
  /** Game opcodes derived with enough votes, and how many of them agree with the table. */
  derived: number;
  agree: number;
  /** Opcodes where the derived name differs from the table: the engine changed. */
  changes: OpcodeChange[];
  /** Human readable summary of a problem (empty: all fine). */
  problem: string;
}

export interface OpcodeMap {
  names: ReadonlyMap<number, string>;
  status: OpcodeStatus;
}

function codeOf(pyc: Uint8Array): CodeObject {
  if (pyc.length < HEADER || MAGIC.some((b, i) => pyc[i] !== b)) throw new PyModuleError("not a game .pyc file (magic number)");
  const co = loads(pyc.subarray(HEADER)) as CodeObject | null;
  if (!co || co.$ !== "code") throw new PyModuleError("the .pyc file holds no code object");
  return co;
}

/** All code objects of a module, depth first. */
function codeObjects(co: CodeObject): CodeObject[] {
  const out = [co];
  for (const c of co.consts) {
    if (c && typeof c === "object" && (c as CodeObject).$ === "code") out.push(...codeObjects(c as CodeObject));
  }
  return out;
}

/** Opcodes of the instructions without the cache entries (game opcode 0 is CACHE). */
function opcodesOf(code: Uint8Array): number[] {
  const out: number[] = [];
  for (let i = 0; i < code.length; i += 2) if (code[i] !== 0) out.push(code[i]);
  return out;
}

function fromBase64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Find the opcode mapping from the game's copies of the reference modules, compare it with the
 * table of the repository and report the result. `refs`: .pyc bytes by reference key
 * (`REFERENCE_MODULES[i].key`). Without usable references the table is used and the status
 * says so. With references the derived names win where they are clear; a difference means
 * that NetEase changed the opcodes (the table is out of date: run tools/opcode_map.py).
 */
export function resolveOpcodes(
  refs: ReadonlyMap<string, Uint8Array>,
  reference: readonly ReferenceModule[] = REFERENCE_MODULES,
): OpcodeMap {
  const votes = new Map<number, Map<number, number>>();
  let used = 0;
  let matched = 0;
  for (const ref of reference) {
    const pyc = refs.get(ref.key);
    if (!pyc) continue;
    used++;
    let objs: CodeObject[];
    try {
      objs = codeObjects(codeOf(pyc));
    } catch {
      continue;
    }
    if (objs.length !== ref.ops.length) continue; // other version of the module
    objs.forEach((co, i) => {
      if (!ref.ops[i]) return;
      const real = fromBase64(ref.ops[i]);
      const game = opcodesOf(co.code as Uint8Array);
      if (game.length !== real.length) return;
      matched++;
      for (let k = 0; k < game.length; k++) {
        let m = votes.get(game[k]);
        if (!m) votes.set(game[k], (m = new Map()));
        m.set(real[k], (m.get(real[k]) ?? 0) + 1);
      }
    });
  }
  const names = new Map(OPCODE_TABLE);
  const status: OpcodeStatus = { source: "table", refs: used, codeObjects: matched, derived: 0, agree: 0, changes: [], problem: "" };
  for (const [game, m] of votes) {
    let best = -1;
    let n = 0;
    let total = 0;
    for (const [real, c] of m) {
      total += c;
      if (c > n) [best, n] = [real, c];
    }
    if (n < MIN_VOTES || n / total < MIN_SHARE) continue; // not clear: e.g. the NeoX extra opcodes
    const derived = MAP.opnames[best];
    if (!derived) continue;
    status.derived++;
    const table = OPCODE_TABLE.get(game);
    if (table === derived) status.agree++;
    else {
      status.changes.push({ game, table, derived });
      names.set(game, derived);
    }
  }
  if (status.derived > 0) status.source = "derived";
  if (status.changes.length) {
    status.problem =
      `The opcode mapping of the game engine has changed: ` +
      status.changes.map((c) => `${c.game}: ${c.table ?? "-"} -> ${c.derived}`).join(", ") +
      ". The derived mapping is used; run tools/opcode_map.py and commit the new opcode-map.json.";
  } else if (!status.derived) {
    status.problem = used
      ? "None of the reference modules of the game matched (the standard library of the game changed?); the opcode table of the repository is used unchecked."
      : "The reference modules are not in the cache (extract the game data again); the opcode table of the repository is used unchecked.";
  }
  return { names, status };
}

// -- the module reader ---------------------------------------------------------------------------

type Val = unknown;
const NULL = Symbol("NULL");

/** An imported module (IMPORT_NAME) and a name taken from it (IMPORT_FROM): only a few may be called. */
class Module {
  constructor(readonly name: string) {}
}
class Marker {
  constructor(
    readonly module: string,
    readonly name: string,
  ) {}
}
class Builtin {
  constructor(readonly name: string) {}
}

/** Imported names that may be called: they return their (copied) argument. */
const IDENTITY_CALLS = new Set(["OUTER_DICT", "INNER_DICT", "UNIQ_DICT", "SLIM_TUPLE", "UNIQ_TUPLE"]);
/** Imported names whose call is recorded as {__call__, args} (the call is not made). */
const RECORD_CALLS = new Set(["lan_translate", "fix_gmt8"]);
const BUILTINS = new Set(["dict", "list", "tuple"]);

function isObject(v: Val): v is Record<string, Val> {
  return !!v && typeof v === "object" && !Array.isArray(v) && !(v instanceof Uint8Array);
}

/** Constants as plain values (marshal gives special objects for complex numbers, bytes ...). */
function plain(v: Val): Val {
  if (v === null || typeof v !== "object") return v;
  if (v instanceof Uint8Array) return { __bytes__: Array.from(v, (b) => b.toString(16).padStart(2, "0")).join("") };
  if (Array.isArray(v)) return v;
  const o = v as { $?: string; re?: number; im?: number };
  if (o.$ === "complex") return { __complex__: [o.re, o.im] };
  if (o.$ === "Ellipsis") return { __ellipsis__: true };
  if (o.$ === "StopIteration") return { __stopiteration__: true };
  if (o.$ === "code") throw new PyModuleError("a code object is a constant (function or class definition)");
  return v;
}

/** Python repr of a key value, as bindict.ts does for tuple keys (arrays inside a dict are lists). */
function pyRepr(v: Val, inDict = false): string {
  if (Array.isArray(v)) {
    const items = v.map((x) => pyRepr(x, inDict));
    return inDict ? `[${items.join(", ")}]` : v.length === 1 ? `(${items[0]},)` : `(${items.join(", ")})`;
  }
  if (typeof v === "string") return `'${v.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`;
  if (v === null) return "None";
  if (v === true) return "True";
  if (v === false) return "False";
  if (isObject(v)) return `{${Object.entries(v).map(([k, x]) => `${pyRepr(k)}: ${pyRepr(x, true)}`).join(", ")}}`;
  return String(v);
}

/** A dict key as a string (like the decoded bindict tables). */
function keyString(k: Val): string {
  if (typeof k === "string") return k;
  if (typeof k === "number") return String(k);
  if (k === null) return "null";
  if (k === true) return "true";
  if (k === false) return "false";
  return pyRepr(k);
}

function call(func: Val, args: Val[], kwargs: Record<string, Val>): Val {
  const hasKw = Object.keys(kwargs).length > 0;
  if (func instanceof Marker) {
    if (IDENTITY_CALLS.has(func.name) && args.length === 1 && !hasKw) {
      const a = args[0];
      if (Array.isArray(a)) return [...a];
      if (isObject(a)) return { ...a };
      return a;
    }
    if (RECORD_CALLS.has(func.name)) {
      return { __call__: func.name, args: hasKw ? [[...args], kwargs] : [[...args]] };
    }
    throw new PyModuleError(`call of ${func.module}.${func.name} is not allowed`);
  }
  if (func instanceof Builtin) {
    if (func.name === "dict" && !args.length) return { ...kwargs };
    if (func.name === "dict" && args.length === 1 && isObject(args[0]) && !hasKw) return { ...args[0] };
    if ((func.name === "list" || func.name === "tuple") && !hasKw) {
      if (!args.length) return [];
      if (args.length === 1 && Array.isArray(args[0])) return [...args[0]];
    }
    throw new PyModuleError(`call of ${func.name}(...) with these arguments is not allowed`);
  }
  throw new PyModuleError("call of something that is not a known function");
}

/**
 * Run the module code of a game .pyc file and return its global names as plain values.
 * `names`: opcode mapping (`resolveOpcodes(...).names`). Imported names are not part of the result.
 */
export function readModule(pyc: Uint8Array, names: ReadonlyMap<number, string> = OPCODE_TABLE): Record<string, unknown> {
  const co = codeOf(pyc);
  const code = co.code as Uint8Array;
  const consts = co.consts;
  const nm = co.names;
  const globals: Record<string, Val> = {};
  const imported = new Set<string>();
  const stack: Val[] = [];
  const pop = (): Val => {
    if (!stack.length) throw new PyModuleError("stack underflow");
    return stack.pop();
  };
  /** Remove and return the top n values. */
  const popN = (n: number): Val[] => {
    if (n > stack.length) throw new PyModuleError("stack underflow");
    return stack.splice(stack.length - n, n);
  };
  const at = (i: number): Val => {
    const v = stack[stack.length - i];
    if (v === undefined) throw new PyModuleError("stack underflow");
    return v;
  };
  let kwNames: string[] | null = null;
  let ext = 0;

  for (let pc = 0; pc < code.length; pc += 2) {
    const op = code[pc];
    if (op === 0) continue; // inline cache entry
    const name = names.get(op);
    if (name === undefined) {
      const extra = OPCODE_EXTRAS[String(op)];
      throw new PyModuleError(
        `unknown game opcode ${op}${extra ? ` (${extra})` : ""} at instruction ${pc / 2}: ` +
          `the module is not plain data or the opcode mapping is incomplete (tools/opcode_map.py)`,
      );
    }
    const arg = code[pc + 1] | ext;
    if (name === "EXTENDED_ARG") {
      ext = arg << 8;
      continue;
    }
    ext = 0;
    switch (name) {
      case "RESUME":
      case "NOP":
      case "PRECALL":
        break;
      case "LOAD_CONST":
        stack.push(plain(consts[arg]));
        break;
      case "LOAD_NAME": {
        const n = nm[arg];
        if (n in globals) stack.push(globals[n]);
        else if (BUILTINS.has(n)) stack.push(new Builtin(n));
        else if (n === "None") stack.push(null);
        else if (n === "True") stack.push(true);
        else if (n === "False") stack.push(false);
        else throw new PyModuleError(`name ${n} is not defined`);
        break;
      }
      case "STORE_NAME": {
        const v = pop();
        globals[nm[arg]] = v;
        if (v instanceof Marker || v instanceof Module) imported.add(nm[arg]);
        break;
      }
      case "POP_TOP":
        pop();
        break;
      case "PUSH_NULL":
        stack.push(NULL);
        break;
      case "BUILD_MAP": {
        const items = popN(2 * arg);
        const d: Record<string, Val> = {};
        for (let i = 0; i < items.length; i += 2) d[keyString(items[i])] = items[i + 1];
        stack.push(d);
        break;
      }
      case "BUILD_CONST_KEY_MAP": {
        const keys = pop() as Val[];
        const vals = popN(arg);
        const d: Record<string, Val> = {};
        keys.forEach((k, i) => (d[keyString(k)] = vals[i]));
        stack.push(d);
        break;
      }
      case "MAP_ADD": {
        const v = pop();
        const k = pop();
        (at(arg) as Record<string, Val>)[keyString(k)] = v;
        break;
      }
      case "BUILD_LIST":
      case "BUILD_TUPLE":
      case "BUILD_SET":
        stack.push(popN(arg));
        break;
      case "LIST_APPEND": {
        const v = pop();
        (at(arg) as Val[]).push(v);
        break;
      }
      case "LIST_EXTEND":
      case "SET_UPDATE": {
        const v = pop();
        if (!Array.isArray(v)) throw new PyModuleError(`${name} with something that is not a list or tuple`);
        (at(arg) as Val[]).push(...v);
        break;
      }
      case "DICT_UPDATE":
      case "DICT_MERGE": {
        const v = pop();
        if (!isObject(v)) throw new PyModuleError(`${name} with something that is not a dict`);
        Object.assign(at(arg) as Record<string, Val>, v);
        break;
      }
      case "LIST_TO_TUPLE":
        break; // lists and tuples are both arrays
      case "STORE_SUBSCR": {
        const key = pop();
        const obj = pop();
        const val = pop();
        if (Array.isArray(obj) && typeof key === "number") obj[key < 0 ? obj.length + key : key] = val;
        else if (isObject(obj)) obj[keyString(key)] = val;
        else throw new PyModuleError("subscript assignment on something that is not a dict or list");
        break;
      }
      case "KW_NAMES":
        kwNames = consts[arg] as string[];
        break;
      case "CALL": {
        let args = popN(arg);
        const func = pop();
        if (pop() !== NULL) throw new PyModuleError("call without the NULL slot (method call or other code)");
        const kwargs: Record<string, Val> = {};
        if (kwNames) {
          const n = kwNames.length;
          kwNames.forEach((k, i) => (kwargs[k] = args[args.length - n + i]));
          args = args.slice(0, args.length - n);
        }
        kwNames = null;
        stack.push(call(func, args, kwargs));
        break;
      }
      case "IMPORT_NAME": {
        pop(); // from list
        pop(); // level
        stack.push(new Module(nm[arg]));
        break;
      }
      case "IMPORT_FROM": {
        const mod = at(1);
        if (!(mod instanceof Module)) throw new PyModuleError("IMPORT_FROM without a module");
        stack.push(new Marker(mod.name, nm[arg]));
        break;
      }
      case "RETURN_VALUE": {
        pop();
        const out: Record<string, unknown> = {};
        for (const k in globals) if (!imported.has(k)) out[k] = globals[k];
        return out;
      }
      default:
        throw new PyModuleError(`opcode ${name} (game ${op}) is not supported by the module reader`);
    }
  }
  throw new PyModuleError("the module code has no RETURN_VALUE");
}
