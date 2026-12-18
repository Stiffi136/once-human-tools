/**
 * Validation of extracted data (validate.ts): healthy data passes, damaged data gives a report.
 * The checks of the thresholds use injected loaders; the damage tests extract the real game data
 * (skipped without repo/gamefiles) and break it on purpose.
 */
import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { extract, NEEDED_FILES, type InputFile } from "../src/lib/extract";
import { loadWeapons } from "../src/lib/weapons";
import {
  CORE_TABLES,
  LIMITS,
  validateExtract,
  type Loaders,
} from "../src/lib/validate";

const GF = path.resolve(__dirname, "../../gamefiles");
const WASM = path.resolve(__dirname, "../public/zstd.wasm");
const haveGame = fs.existsSync(path.join(GF, "script.npk"));

// Tests that extract all tables and validate damaged copies: about 15-90 s each on a quiet machine, several times that when other agents
// load it. The default of 120 s for a test and 10 s for a hook is too short for them.
vi.setConfig({ testTimeout: 600_000, hookTimeout: 600_000 });

const codes = (r: { critical: { code: string }[] }) =>
  r.critical.map((i) => i.code);

describe("thresholds (injected loaders, no game data)", () => {
  const names = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      id: String(i),
      name: `W${i}`,
      tiers: [1],
      stars: [1],
      rpm: 1,
      magazine: 1,
    }));
  const loaders = (over: Partial<Loaders> = {}): Partial<Loaders> => ({
    weapons: async () => [
      ...names(LIMITS.weapons),
      {
        id: "m",
        name: "M82A1",
        tiers: [1, 2, 3, 4, 5],
        stars: [1],
        rpm: 1,
        magazine: 1,
      },
    ],
    mods: async () => ({ mods: new Array(LIMITS.mods).fill(0), levels: [1] }),
    armor: async () => ({
      parts: new Array(LIMITS.armorParts).fill(0),
      sets: [1],
      hides: { hides: [1] },
    }),
    cradle: async () => ({ overrides: [1] }),
    deviations: async () => ({
      list: [{ skill: [1], attacks: [], skills: [{ hits: 1, effects: [] }] }],
      traits: [1],
    }),
    keywords: async () => ({ list: [1], glossary: new Map([[1, 1]]) }),
    ...over,
  });
  // no tables at all: the table checks fail, the loader checks are what these tests look at
  const run = (over: Partial<Loaders> = {}) =>
    validateExtract({ items: [], loaders: loaders(over) });

  it("accepts counts at the limits", async () => {
    const r = await run();
    expect(
      codes(r).filter(
        (c) => !["table-missing", "loader-failed", "texts-few"].includes(c),
      ),
    ).toEqual([]);
    expect(r.counts).toMatchObject({
      weapons: LIMITS.weapons + 1,
      mods: LIMITS.mods,
      armorParts: LIMITS.armorParts,
    });
  });

  it("too few weapons, mods or armor parts are critical", async () => {
    const r = await run({
      weapons: async () => names(10),
      mods: async () => ({ mods: [1, 2], levels: [1] }),
      armor: async () => ({ parts: [1], sets: [1] }),
    });
    expect(codes(r)).toEqual(
      expect.arrayContaining(["weapons-few", "mods-few", "armorParts-few"]),
    );
  });

  it("weapons without tiers are critical, and a short M82A1", async () => {
    const r = await run({
      weapons: async () =>
        names(LIMITS.weapons).map((w) => ({ ...w, tiers: [] })),
    });
    expect(codes(r)).toContain("weapons-incomplete");
    const r2 = await run({
      weapons: async () => [
        ...names(LIMITS.weapons),
        { id: "m", name: "M82A1", tiers: [1], stars: [1], rpm: 1, magazine: 1 },
      ],
    });
    expect(codes(r2)).toContain("m82a1-tiers");
  });

  it("a missing M82A1 is only a warning", async () => {
    const r = await run({ weapons: async () => names(LIMITS.weapons) });
    expect(codes(r)).not.toContain("m82a1-tiers");
    expect(r.warnings.map((w) => w.code)).toContain("m82a1-missing");
  });

  it("a crashing loader is critical for weapons, mods and armor, a warning for the rest", async () => {
    const boom = async () => {
      throw new Error("boom");
    };
    const r = await run({
      weapons: boom,
      mods: boom,
      armor: boom,
      cradle: boom,
      deviations: boom,
      keywords: boom,
    });
    expect(
      r.critical.filter((i) => i.code === "loader-failed").map((i) => i.target),
    ).toEqual(expect.arrayContaining(["weapons", "mods", "armor"]));
    expect(
      r.warnings.filter((i) => i.code === "loader-failed").map((i) => i.target),
    ).toEqual(["cradle", "deviations", "keywords"]);
  });

  it("icons: many missing is a warning", async () => {
    const r = await validateExtract({
      items: [],
      loaders: loaders(),
      resArchives: 3,
      iconsWanted: 100,
      icons: 10,
    });
    expect(r.warnings.map((w) => w.code)).toContain("icons-few");
    expect(codes(r)).not.toContain("icons-few");
  });

  it("far fewer tables than the active version is critical", async () => {
    const r = await validateExtract({
      items: [],
      loaders: loaders(),
      baselineTables: 100,
    });
    // 0 of 100 tables
    expect(codes(r)).toContain("tables-few");
  });

  it("extraction errors of core tables are critical, others warnings", async () => {
    const r = await validateExtract({
      items: [],
      loaders: loaders(),
      failed: [
        [CORE_TABLES[0], "zstd error"],
        ["data/some_table", "zstd error"],
        ["module/global_params_data", "bad opcode"],
        ["opcode-map", "mapping differs"],
      ],
    });
    expect(
      r.critical.filter((i) => i.code === "table-failed").map((i) => i.target),
    ).toEqual([CORE_TABLES[0]]);
    expect(r.warnings.map((i) => i.target)).toEqual(
      expect.arrayContaining([
        "data/some_table",
        "module/global_params_data",
        "opcode-map",
      ]),
    );
  });
});

describe.skipIf(!haveGame)("game data, damaged on purpose", () => {
  let items: [string, Uint8Array][] = [];
  let failed: [string, string][] = [];
  beforeAll(async () => {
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
    const r = await extract({
      getFile: (p) => files.get(p) ?? null,
      wasm: fs.readFileSync(WASM),
    });
    items = r.items;
    failed = r.meta.failed;
  }, 600_000);

  const damaged = (mut: (key: string, blob: Uint8Array) => Uint8Array | null) =>
    items.flatMap(([k, v]) => {
      const out = mut(k, v);
      return out ? ([[k, out]] as [string, Uint8Array][]) : [];
    });

  it("healthy data has no problems and is fast", async () => {
    const r = await validateExtract({ items, failed });
    expect(r.critical).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.counts.weapons).toBeGreaterThanOrEqual(LIMITS.weapons);
    expect(r.counts.mods).toBeGreaterThanOrEqual(LIMITS.mods);
    expect(r.counts.armorParts).toBeGreaterThanOrEqual(LIMITS.armorParts);
    expect(r.counts.decoded).toBeGreaterThan(2600);
    // a performance indicator, not a benchmark: about 6 s on a quiet machine; the limit only catches a hang
    expect(r.seconds).toBeLessThan(240);
    console.log(
      `validation of ${r.counts.tables} tables: ${r.seconds} s`,
      r.phases,
    );
  });

  it("a cut-off core table is critical and shows in the loaders", async () => {
    const r = await validateExtract({
      items: damaged((k, v) =>
        k === "data/gun_blueprint_data" ? v.slice(0, 100) : v,
      ),
      failed,
    });
    expect(codes(r)).toEqual(
      expect.arrayContaining(["table-unreadable", "weapons-few"]),
    );
    expect(r.critical.find((i) => i.code === "table-unreadable")?.target).toBe(
      "data/gun_blueprint_data",
    );
  });

  it("a missing core table is critical", async () => {
    const r = await validateExtract({
      items: damaged((k, v) => (k === "data/new_mod_property_data" ? null : v)),
      failed,
    });
    expect(codes(r)).toEqual(
      expect.arrayContaining(["table-missing", "mods-few"]),
    );
  });

  it("a new format in a core table (unknown tag) is critical", async () => {
    // the first bytes of the data carry the structure: garbage there gives a decode error
    const r = await validateExtract({
      items: damaged((k, v) =>
        k === "data/equip_blueprint_data"
          ? new Uint8Array(v.length).fill(0x7f)
          : v,
      ),
      failed,
    });
    expect(codes(r)).toContain("table-unreadable");
    expect(codes(r)).toContain("armorParts-few");
  });

  it("many unreadable tables mean a format change: critical", async () => {
    let n = 0;
    const r = await validateExtract({
      items: damaged((k, v) =>
        !CORE_TABLES.includes(k) &&
        /^(data|client|tree|buff)\//.test(k) &&
        n++ % 8 === 0
          ? v.slice(0, 60)
          : v,
      ),
      failed,
    });
    expect(codes(r)).toContain("format-changed");
    expect(codes(r)).not.toContain("table-unreadable"); // the broken tables are not core tables
    expect(
      r.warnings.filter((w) => w.code === "table-unreadable").length,
    ).toBeGreaterThan(100);
  });

  it("too few weapons are critical", async () => {
    const r = await validateExtract({
      items,
      failed,
      loaders: { weapons: async (g) => (await loadWeapons(g)).slice(0, 20) },
    });
    expect(codes(r)).toEqual(["weapons-few"]);
  });

  it("a broken table that the calculator does not need is only a warning", async () => {
    const r = await validateExtract({
      items: damaged((k, v) =>
        k === "data/achievement_data" || k === "data/buff_tag_data"
          ? v.slice(0, 50)
          : v,
      ),
      failed,
    });
    expect(r.critical).toEqual([]);
    expect(r.warnings.map((w) => w.code)).toContain("table-unreadable");
  });

  it("an unreadable Python module is a warning", async () => {
    const r = await validateExtract({
      items: damaged((k, v) =>
        k === "module/formula_data/damage_formula" ? v.slice(0, 40) : v,
      ),
      failed,
    });
    expect(r.critical).toEqual([]);
    expect(r.warnings.map((w) => w.target)).toContain(
      "module/formula_data/damage_formula",
    );
  });
});
