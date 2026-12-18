/**
 * Module reader (pymodule.ts): the opcode mapping and the stack machine on synthetic code
 * objects, and the real game modules (skipped without the game files in repo/gamefiles).
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import MAP from "../src/lib/opcode-map.json";
import {
  OPCODE_TABLE,
  PyModuleError,
  REFERENCE_MODULES,
  readModule,
  resolveOpcodes,
  type ReferenceModule,
} from "../src/lib/pymodule";

// -- a tiny assembler and marshal writer for synthetic modules ------------------------------------

type K = null | boolean | number | string | K[];
type Ins = [string, (string | K)?];
/** CPython 3.11 opcode name -> game opcode (the table of the repository). */
const GAME_OPS = new Map([...OPCODE_TABLE].map(([g, n]) => [n, g]));
const REAL_OPS = new Map(MAP.opnames.map((n, i) => [n, i]));
const NAME_OPS = new Set([
  "LOAD_NAME",
  "STORE_NAME",
  "IMPORT_NAME",
  "IMPORT_FROM",
]);
const NUM_OPS = new Set([
  "BUILD_MAP",
  "BUILD_LIST",
  "BUILD_TUPLE",
  "LIST_EXTEND",
  "MAP_ADD",
  "PRECALL",
  "CALL",
  "BUILD_CONST_KEY_MAP",
  "DICT_UPDATE",
]);

function i32(n: number): number[] {
  return [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
}
function mStr(s: string): number[] {
  const b = [...new TextEncoder().encode(s)];
  return [0x75, ...i32(b.length), ...b];
}
function mBytes(b: number[]): number[] {
  return [0x73, ...i32(b.length), ...b];
}
function mVal(v: K): number[] {
  if (v === null) return [0x4e];
  if (v === true) return [0x54];
  if (v === false) return [0x46];
  if (typeof v === "string") return mStr(v);
  if (typeof v === "number") {
    if (Number.isInteger(v)) return [0x69, ...i32(v)];
    const f = new Uint8Array(8);
    new DataView(f.buffer).setFloat64(0, v, true);
    return [0x67, ...f];
  }
  return [0x28, ...i32(v.length), ...v.flatMap(mVal)];
}

function codeObject(bytes: number[], consts: K[], names: string[]): number[] {
  return [
    0x63,
    ...i32(0),
    ...i32(0),
    ...i32(0),
    ...i32(4),
    ...i32(0),
    ...mBytes(bytes),
    ...mVal(consts),
    ...mVal(names),
    ...mVal([]),
    ...mBytes([]),
    ...mStr("m.py"),
    ...mStr("<module>"),
    ...mStr("<module>"),
    ...i32(1),
    ...mBytes([]),
    ...mBytes([]),
  ];
}

const PYC_HEADER = [0xa8, 0x0d, 0x0d, 0x0a, ...new Array<number>(12).fill(0)];

/** Instructions with symbolic operands -> operand-resolved bytes (+ constant and name pools). */
function assemble(ins: Ins[], table: ReadonlyMap<string, number>) {
  const consts: K[] = [];
  const names: string[] = [];
  const bytes = ins.flatMap(([n, a]) => {
    const op = table.get(n);
    if (op === undefined) throw new Error("no opcode " + n);
    let arg = 0;
    if (n === "LOAD_CONST") {
      const k = JSON.stringify(a);
      let i = consts.findIndex((c) => JSON.stringify(c) === k);
      if (i < 0) i = consts.push(a as K) - 1;
      arg = i;
    } else if (NAME_OPS.has(n)) {
      let i = names.indexOf(a as string);
      if (i < 0) i = names.push(a as string) - 1;
      arg = i;
    } else if (NUM_OPS.has(n)) arg = a as number;
    // CACHE is opcode 0: two entries after CALL, as in CPython 3.11 (the game has other counts)
    return n === "CALL" ? [op, arg, 0, 0, 0, 0] : [op, arg];
  });
  return { bytes, consts, names };
}

/** A game .pyc with one module code object; `table`: opcode name -> game opcode. */
function pyc(
  ins: Ins[],
  table: ReadonlyMap<string, number> = GAME_OPS,
): Uint8Array {
  const { bytes, consts, names } = assemble(ins, table);
  return new Uint8Array([...PYC_HEADER, ...codeObject(bytes, consts, names)]);
}

const header: Ins[] = [
  ["RESUME"],
  ["LOAD_CONST", 0],
  ["LOAD_CONST", ["INNER_DICT", "lan_translate"]],
  ["IMPORT_NAME", "DataDictType"],
  ["IMPORT_FROM", "INNER_DICT"],
  ["STORE_NAME", "INNER_DICT"],
  ["IMPORT_FROM", "lan_translate"],
  ["STORE_NAME", "lan_translate"],
  ["POP_TOP"],
];
const end: Ins[] = [["LOAD_CONST", null], ["RETURN_VALUE"]];

describe("module reader on synthetic modules", () => {
  it("builds dicts, lists and tuples from constants", () => {
    const m = readModule(
      pyc([
        ...header,
        // data = INNER_DICT({"a": 1, "b": (2, 3)})
        ["PUSH_NULL"],
        ["LOAD_NAME", "INNER_DICT"],
        ["LOAD_CONST", 1],
        ["LOAD_CONST", [2, 3]],
        ["LOAD_CONST", ["a", "b"]],
        ["BUILD_CONST_KEY_MAP", 2],
        ["PRECALL", 1],
        ["CALL", 1],
        ["STORE_NAME", "data"],
        // xs = [*(1, 2), *(3,)]
        ["BUILD_LIST", 0],
        ["LOAD_CONST", [1, 2]],
        ["LIST_EXTEND", 1],
        ["LOAD_CONST", [3]],
        ["LIST_EXTEND", 1],
        ["STORE_NAME", "xs"],
        // d = {"x": 1.5}; d["y"] = None
        ["LOAD_CONST", "x"],
        ["LOAD_CONST", 1.5],
        ["BUILD_MAP", 1],
        ["STORE_NAME", "d"],
        ["LOAD_CONST", null],
        ["LOAD_NAME", "d"],
        ["LOAD_CONST", "y"],
        ["STORE_SUBSCR"],
        // e = {"z": True, **d}  (MAP_ADD and DICT_UPDATE)
        ["BUILD_MAP", 0],
        ["LOAD_CONST", "z"],
        ["LOAD_CONST", true],
        ["MAP_ADD", 1],
        ["LOAD_NAME", "d"],
        ["DICT_UPDATE", 1],
        ["STORE_NAME", "e"],
        ["LOAD_CONST", "t"],
        ["LOAD_CONST", "u"],
        ["BUILD_TUPLE", 2],
        ["STORE_NAME", "t"],
        ["NOP"],
        ...end,
      ]),
    );
    expect(m).toEqual({
      data: { a: 1, b: [2, 3] },
      xs: [1, 2, 3],
      d: { x: 1.5, y: null },
      e: { z: true, x: 1.5, y: null },
      t: ["t", "u"],
    });
  });

  it("copies the argument of the dict wrappers and records lan_translate like the bindict tables", () => {
    const m = readModule(
      pyc([
        ...header,
        ["PUSH_NULL"],
        ["LOAD_NAME", "lan_translate"],
        ["LOAD_CONST", "Text_$S@TIDS$_x|1"],
        ["PRECALL", 1],
        ["CALL", 1],
        ["STORE_NAME", "name"],
        ...end,
      ]),
    );
    // imported names (INNER_DICT, lan_translate) are not part of the result
    expect(m).toEqual({
      name: { __call__: "lan_translate", args: [["Text_$S@TIDS$_x|1"]] },
    });
  });

  it("skips cache entries whatever their number", () => {
    const m = readModule(
      pyc([["RESUME"], ["LOAD_CONST", 7], ["STORE_NAME", "n"], ...end]),
    );
    expect(m).toEqual({ n: 7 });
  });

  it("refuses everything that is not data", () => {
    // unknown name
    expect(() =>
      readModule(
        pyc([
          ["PUSH_NULL"],
          ["LOAD_NAME", "os"],
          ["PRECALL", 0],
          ["CALL", 0],
          ...end,
        ]),
      ),
    ).toThrow(/name os is not defined/);
    // call of an imported name that is not allowed
    const bad = pyc([
      ["LOAD_CONST", 0],
      ["LOAD_CONST", ["system"]],
      ["IMPORT_NAME", "os"],
      ["IMPORT_FROM", "system"],
      ["STORE_NAME", "system"],
      ["POP_TOP"],
      ["PUSH_NULL"],
      ["LOAD_NAME", "system"],
      ["LOAD_CONST", "rm -rf /"],
      ["PRECALL", 1],
      ["CALL", 1],
      ...end,
    ]);
    expect(() => readModule(bad)).toThrow(/os\.system is not allowed/);
    // an opcode that is no data building (function definition)
    expect(() => readModule(pyc([["MAKE_FUNCTION"], ...end]))).toThrow(
      /MAKE_FUNCTION/,
    );
    // an opcode number that is not in the mapping: clear message
    const unknown = new Uint8Array([
      ...PYC_HEADER,
      ...codeObject([250, 0], [], []),
    ]);
    expect(() => readModule(unknown)).toThrow(/unknown game opcode 250/);
    // the NeoX extra opcode (attribute access) is named
    const attr = new Uint8Array([
      ...PYC_HEADER,
      ...codeObject([222, 0], [], []),
    ]);
    expect(() => readModule(attr)).toThrow(
      /LOAD_ATTR and LOAD_METHOD in one opcode/,
    );
    // no .pyc
    expect(() => readModule(new Uint8Array(40))).toThrow(PyModuleError);
  });
});

// -- opcode mapping ------------------------------------------------------------------------------

/** Real CPython 3.11 opcode numbers (without caches) -> reference module with one code object. */
function reference(
  key: string,
  names: string[],
  codeObjects = 1,
): ReferenceModule {
  const ops = Buffer.from(names.map((n) => REAL_OPS.get(n)!)).toString(
    "base64",
  );
  return {
    key,
    file: key + ".pyc",
    ops: new Array<string>(codeObjects).fill(ops),
  };
}

/** The game's copy of a reference: the same instructions with the opcodes of `table`. */
function gameCopy(
  ref: ReferenceModule,
  table: ReadonlyMap<string, number>,
): Uint8Array {
  const real = [...Buffer.from(ref.ops[0], "base64")].map(
    (o) => MAP.opnames[o],
  );
  return pyc(
    real.map(
      (n) =>
        [n, NAME_OPS.has(n) ? "n" : n === "LOAD_CONST" ? 1 : undefined] as Ins,
    ),
    table,
  );
}

const SAMPLE = [
  "RESUME",
  "LOAD_CONST",
  "STORE_NAME",
  "LOAD_NAME",
  "BUILD_MAP",
  "MAP_ADD",
  "RETURN_VALUE",
];
const refs: ReferenceModule[] = [
  reference("a", [...SAMPLE, ...SAMPLE]),
  reference("b", [...SAMPLE, ...SAMPLE]),
];

describe("opcode mapping", () => {
  it("reference modules of the repository are consistent with its table", () => {
    expect(REFERENCE_MODULES.length).toBeGreaterThan(5);
    for (const r of REFERENCE_MODULES) {
      expect(r.file.endsWith(".pyc")).toBe(true);
      for (const o of r.ops) {
        for (const b of Buffer.from(o, "base64"))
          expect(MAP.opnames[b]).not.toBe("");
      }
    }
    // one to one and plausible numbers
    expect(new Set(OPCODE_TABLE.values()).size).toBe(OPCODE_TABLE.size);
    expect(OPCODE_TABLE.get(0)).toBeUndefined(); // CACHE
    expect(OPCODE_TABLE.get(202)).toBe("LOAD_CONST");
    expect(OPCODE_TABLE.get(90)).toBe("STORE_NAME");
    expect(OPCODE_TABLE.get(214)).toBe("RESUME");
  });

  it("derives the table from the game's reference modules and finds nothing to report", () => {
    const m = resolveOpcodes(
      new Map(refs.map((r) => [r.key, gameCopy(r, GAME_OPS)])),
      refs,
    );
    expect(m.status.source).toBe("derived");
    expect(m.status.changes).toEqual([]);
    expect(m.status.problem).toBe("");
    expect(m.status.codeObjects).toBe(2);
    expect(m.status.derived).toBe(m.status.agree);
    expect(m.status.derived).toBe(new Set(SAMPLE).size);
  });

  it("detects shuffled opcodes, reports them and reads with the derived mapping", () => {
    // a new engine: LOAD_CONST and LOAD_NAME swap their numbers
    const shuffled = new Map(GAME_OPS);
    shuffled.set("LOAD_CONST", GAME_OPS.get("LOAD_NAME")!);
    shuffled.set("LOAD_NAME", GAME_OPS.get("LOAD_CONST")!);
    const m = resolveOpcodes(
      new Map(refs.map((r) => [r.key, gameCopy(r, shuffled)])),
      refs,
    );
    expect(m.status.changes.map((c) => c.derived).sort()).toEqual([
      "LOAD_CONST",
      "LOAD_NAME",
    ]);
    expect(m.status.problem).toMatch(
      /opcode mapping of the game engine has changed/,
    );
    expect(m.status.problem).toMatch(/tools\/opcode_map\.py/);
    // a module with the new numbers: wrong with the old table, right with the derived mapping
    const mod = pyc(
      [["RESUME"], ["LOAD_CONST", 5], ["STORE_NAME", "x"], ...end],
      shuffled,
    );
    expect(() => readModule(mod, OPCODE_TABLE)).toThrow(PyModuleError);
    expect(readModule(mod, m.names)).toEqual({ x: 5 });
  });

  it("falls back to the table with a clear note if there is no usable reference", () => {
    const none = resolveOpcodes(new Map(), refs);
    expect(none.status.source).toBe("table");
    expect(none.status.problem).toMatch(/not in the cache/);
    expect(none.names.get(202)).toBe("LOAD_CONST");
    // other version of the module: different number of code objects, nothing matches
    const other = resolveOpcodes(
      new Map([["a", gameCopy(refs[0], GAME_OPS)]]),
      [reference("a", SAMPLE, 3)],
    );
    expect(other.status.source).toBe("table");
    expect(other.status.problem).toMatch(/None of the reference modules/);
  });

  it("does not map an opcode with unclear votes (NeoX additions)", () => {
    // game opcode 222 stands for two real opcodes (like LOAD_ATTR and LOAD_METHOD)
    const r = reference("x", [
      "LOAD_ATTR",
      "LOAD_METHOD",
      "LOAD_ATTR",
      "LOAD_METHOD",
      "LOAD_ATTR",
      "LOAD_METHOD",
    ]);
    const merged = new Map(GAME_OPS);
    merged.set("LOAD_ATTR", 222);
    merged.set("LOAD_METHOD", 222);
    const m = resolveOpcodes(new Map([["x", gameCopy(r, merged)]]), [r]);
    expect(m.status.derived).toBe(0);
    expect(m.status.changes).toEqual([]);
    expect(m.names.has(222)).toBe(false);
  });
});

// -- the real game modules -----------------------------------------------------------------------

const GF = path.resolve(__dirname, "../../gamefiles");
const SCRIPTS = path.join(GF, "scripts_out");
const DATA = path.join(SCRIPTS, "game_common/data");
const MODULES_JSON = path.join(GF, "json/modules");
const haveGame =
  fs.existsSync(path.join(DATA, "private_server_popup_setting_data.pyc")) &&
  fs.existsSync(MODULES_JSON);

const readPyc = (rel: string) =>
  new Uint8Array(fs.readFileSync(path.join(SCRIPTS, rel)));

describe.skipIf(!haveGame)("game modules", () => {
  const refFiles = new Map<string, Uint8Array>();
  for (const r of REFERENCE_MODULES) {
    const p = path.join(SCRIPTS, r.file);
    if (fs.existsSync(p))
      refFiles.set(r.key, new Uint8Array(fs.readFileSync(p)));
  }
  const opcodes = resolveOpcodes(refFiles);

  it("the opcode table of the repository matches the game's standard library modules", () => {
    expect(refFiles.size).toBe(REFERENCE_MODULES.length);
    expect(opcodes.status.problem).toBe("");
    expect(opcodes.status.changes).toEqual([]);
    expect(opcodes.status.source).toBe("derived");
    expect(opcodes.status.derived).toBeGreaterThan(60);
    expect(opcodes.status.agree).toBe(opcodes.status.derived);
  });

  it("private_server_popup_setting_data: reads completely, calls are recorded", () => {
    // global_params_data was the large plain module up to game version 2464723; from 2491297 it
    // is a bindict table (lib/global-params.ts)
    const m = readModule(
      readPyc("game_common/data/private_server_popup_setting_data.pyc"),
      opcodes.names,
    );
    const data = m.data as Record<string, Record<string, unknown>>;
    expect(Object.keys(data).length).toBeGreaterThan(50);
    // calls are recorded, not made
    expect(data["3001"].sub_tab_name).toEqual({
      __call__: "lan_translate",
      args: [
        [
          "灭绝者刷新坐标_$S@TIDS$_script/game_common/data/private_server_popup_setting_data|(10,1)",
        ],
      ],
    });
    expect(m).not.toHaveProperty("lan_translate");
  });

  it("formula_data/damage_formula: reads completely", () => {
    const m = readModule(
      readPyc("game_common/data/formula_data/damage_formula.pyc"),
      opcodes.names,
    );
    expect((m.Leaves as unknown[]).length).toBe(118);
    expect((m.Exprs as unknown[]).length).toBe(318);
    expect((m.Targets as unknown[]).length).toBe(119);
    expect(m.version).toBe(14);
    const targets = (m.Targets as [string, number][]).map((t) => t[0]);
    expect(targets).toContain("final_species_dam_ignore_rate");
    const leaves = (m.Leaves as [string, ...unknown[]][]).map((t) => t[0]);
    expect(leaves).toContain("melee_type_crit_dam_add_rate");
  });

  it("all plain Python data modules equal the Python reader (tools/dump_json.py)", () => {
    const files: string[] = [];
    for (const sub of ["", "formula_data"]) {
      const dir = path.join(MODULES_JSON, sub);
      if (!fs.existsSync(dir)) continue;
      for (const f of fs.readdirSync(dir))
        if (f.endsWith(".json")) files.push(path.join(sub, f));
    }
    // 7 from game version 2491297 (global_params_data became a bindict table)
    expect(files.length).toBeGreaterThanOrEqual(7);
    for (const f of files) {
      const pycFile = path.join(
        "game_common/data",
        f.replace(/\.json$/, ".pyc"),
      );
      const got = readModule(readPyc(pycFile), opcodes.names);
      expect(got, f).toEqual(
        JSON.parse(fs.readFileSync(path.join(MODULES_JSON, f), "utf8")),
      );
    }
  });
});
