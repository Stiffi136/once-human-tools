/**
 * Runs the browser extraction code on the local game files (repo/gamefiles) and
 * compares every decoded table with the Python reference output (gamefiles/json,
 * written by tools/dump_json.py). Skipped when the game files are missing.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { extract, NEEDED_FILES, type InputFile } from "../src/lib/extract";
import { decode, type Value } from "../src/lib/bindict";
import {
  readModule,
  REFERENCE_MODULES,
  resolveOpcodes,
} from "../src/lib/pymodule";

const GF = path.resolve(__dirname, "../../gamefiles");
const WASM = path.resolve(__dirname, "../public/zstd.wasm");
const haveGame = fs.existsSync(path.join(GF, "script.npk"));

function same(a: unknown, b: unknown, where: string): string | null {
  if (typeof a === "number" && typeof b === "number") {
    return a === b || Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b))
      ? null
      : `${where}: ${a} != ${b}`;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length)
      return `${where}: length ${a.length} != ${b.length}`;
    for (let i = 0; i < a.length; i++) {
      const d = same(a[i], b[i], `${where}[${i}]`);
      if (d) return d;
    }
    return null;
  }
  if (a && b && typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length)
      return `${where}: ${ka.length} keys != ${kb.length}`;
    for (const k of kb) {
      if (!(k in a)) return `${where}: missing key ${k}`;
      const d = same(
        (a as Record<string, unknown>)[k],
        (b as Record<string, unknown>)[k],
        `${where}.${k}`,
      );
      if (d) return d;
    }
    return null;
  }
  return a === b
    ? null
    : `${where}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`;
}

describe.skipIf(!haveGame)("extraction from the game files", () => {
  it("extracts and decodes all tables like the Python tools", async () => {
    const files = new Map<string, InputFile>();
    for (const rel of NEEDED_FILES) {
      const p = path.join(GF, rel);
      if (!fs.existsSync(p)) continue;
      const blob = await fs.openAsBlob(p);
      files.set(rel, {
        size: blob.size,
        lastModified: fs.statSync(p).mtimeMs,
        slice: (a, b) => blob.slice(a, b),
      });
    }
    const { meta, items } = await extract({
      getFile: (p) => files.get(p) ?? null,
      wasm: fs.readFileSync(WASM),
    });
    expect(meta.failed).toEqual([]);
    expect(meta.tables).toBeGreaterThan(2600);

    // Python data modules (not bindict) and the reference modules of the opcode mapping
    const keys = new Set(items.map(([k]) => k));
    for (const k of [
      "module/formula_data/damage_formula",
      "module/formula_data/cure_formula",
      "module/formula_data/building_damage_formula",
      "module/formula_data/vehicle_damage_formula",
    ]) {
      expect(keys.has(k), k).toBe(true);
    }
    // global_params_data is a bindict table from game version 2491297 (a module before)
    expect(keys.has("module/global_params_data")).toBe(false);
    expect(keys.has("data/global_params_data")).toBe(true);
    expect(meta.modules).toBe(7);
    for (const r of REFERENCE_MODULES)
      expect(keys.has("pyref/" + r.key), r.key).toBe(true);
    const refs = new Map(
      items
        .filter(([k]) => k.startsWith("pyref/"))
        .map(([k, v]) => [k.slice(6), v]),
    );
    const map = resolveOpcodes(refs);
    expect(map.status.problem).toBe("");
    const df = readModule(
      items.find(([k]) => k === "module/formula_data/damage_formula")![1],
      map.names,
    );
    expect((df.Leaves as unknown[]).length).toBeGreaterThan(100);
    const gp = decode(
      items.find(([k]) => k === "data/global_params_data")![1],
    ) as Record<string, { value: number }>;
    expect(gp.craft_make_basic_attribute_hp_bonus_4.value).toBe(0.4);
    expect(meta.svn).toBeTypeOf("number");

    const diffs: string[] = [];
    let compared = 0;
    for (const [key, blob] of items) {
      const [kind, name] = key.split("/");
      const dir = {
        data: "game_common/data",
        client: "client_data",
        buff: "game_common/data/buff",
        translate: "translate",
      }[kind];
      if (!dir) continue; // logic trees have no JSON reference
      const ref = path.join(GF, "json", dir, name + ".json");
      if (!fs.existsSync(ref)) continue; // the Python tools could not decode it either
      let got: Value;
      try {
        got = decode(blob, { exactFloat32: true });
      } catch (e) {
        diffs.push(`${key}: ${(e as Error).message}`);
        continue;
      }
      const d = same(got, JSON.parse(fs.readFileSync(ref, "utf8")), key);
      if (d) diffs.push(d.slice(0, 300));
      compared++;
    }
    expect(diffs).toEqual([]);
    expect(compared).toBeGreaterThan(2600);
  });
});
