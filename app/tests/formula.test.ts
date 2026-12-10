import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  averageOf,
  builtinHit,
  damageFormula,
  evaluate,
  FED_LEAVES,
  hitLeaves,
  hitOutcomes,
  missingLeaves,
  parseFormula,
  TRAINING_DUMMY,
  valueOf,
  type HitSpec,
  type Leaves,
} from "../src/lib/formula";

// a small graph in the format of the game module (tuples as arrays)
const tiny = {
  Targets: [["final_attack", 6]],
  Leaves: [
    ["attack", 2, [6]],
    ["rate", 3, [5]],
  ],
  Exprs: [
    [0, [], ["NumberExpr", 0], 0],
    [1, [], ["NumberExpr", 1], 1],
    [2, [6], ["NameExpr", "attack", -1], 0],
    [3, [5], ["NameExpr", "rate", -1], 0],
    [4, [], ["NumberExpr", 2], 2],
    // 1 + rate * 2 - 1 * rate  (precedence: 1 + 2·rate − rate)
    [5, [6], ["BinopListExpr", 1, "+", 3, "*", 4, "-", 1, "*", 3], 1],
    [6, [], ["FunctionExpr", "max", 7, 0], 0],
    [7, [], ["BinopListExpr", 2, "*", 5], 0],
  ],
  version: 1,
};

describe("parseFormula / evaluate", () => {
  it("rejects forward references and unknown parts", () => {
    expect(parseFormula(tiny)).toBeNull(); // expr 6 refers to 7
    expect(parseFormula(null)).toBeNull();
    expect(
      parseFormula({ Exprs: [[0, [], ["Lambda"], 0]], Targets: [] }),
    ).toBeNull();
  });

  const ok = {
    ...tiny,
    Targets: [["final_attack", 7]],
    Exprs: [
      ...tiny.Exprs.slice(0, 6),
      [6, [], ["BinopListExpr", 2, "*", 5], 0],
      [7, [], ["FunctionExpr", "max", 6, 0], 0],
    ],
  };

  it("evaluates with Python precedence, leaves and overrides", () => {
    const g = parseFormula(ok)!;
    expect(g.version).toBe(1);
    const v = evaluate(g, { attack: 100, rate: 0.5 });
    expect(valueOf(g, v, "final_attack")).toBeCloseTo(
      100 * (1 + 2 * 0.5 - 0.5),
    );
    expect(
      valueOf(g, evaluate(g, { attack: -5, rate: 0 }), "final_attack"),
    ).toBe(0); // max(…, 0)
    expect(
      valueOf(g, evaluate(g, { attack: 10 }, { rate: 1 }), "final_attack"),
    ).toBeCloseTo(20);
    // a graph without the leaves of the calculator: the built-in copy is used
    expect(missingLeaves(g).length).toBeGreaterThan(0);
    expect(damageFormula(g).source).toBe("builtin");
  });
});

const spec = (p: Partial<HitSpec> = {}): HitSpec => ({
  attack: 100,
  attackType: 2,
  element: 0,
  keyword: 0,
  falloff: 1,
  typeDmg: 0,
  elementDmg: 0,
  critRate: 0,
  critDmg: 0,
  weakspotDmg: 0,
  enemyDmg: 0,
  finalDmg: 0,
  keywordDmg: 0,
  keywordCritEnable: false,
  keywordCritRate: 0,
  keywordCritDmg: 0,
  keywordWeakspotDmg: 0,
  target: TRAINING_DUMMY,
  ...p,
});

describe("built-in formula", () => {
  const f = damageFormula(null);
  it("crit and weakspot in one bucket, vulnerability as its own factor", () => {
    const o = hitOutcomes(
      f,
      spec({
        critRate: 0.5,
        critDmg: 0.5,
        weakspotDmg: 0.6,
        typeDmg: 0.2,
        enemyDmg: 0.1,
        target: { ...TRAINING_DUMMY, vulnerability: 0.2 },
      }),
    );
    const base = 100 * 1.2 * 1.1 * 1.2;
    expect(o.normal).toBeCloseTo(base);
    expect(o.crit).toBeCloseTo(base * 1.5);
    expect(o.weakspot).toBeCloseTo(base * 1.6);
    expect(o.critWeakspot).toBeCloseTo(base * 2.1);
    expect(averageOf(o, 0.5)).toBeCloseTo(base * (1 + 0.5 * 0.5 + 0.5 * 0.6));
  });

  it("status damage: no weakspot, crit only with the keyword's crit enable", () => {
    const burn = spec({
      attackType: 4,
      element: 1,
      keyword: 301,
      critRate: 0.5,
      critDmg: 1,
      weakspotDmg: 1,
    });
    const o = hitOutcomes(f, burn);
    expect(o.critRate).toBe(0);
    expect(o.weakspot).toBeCloseTo(o.normal);
    expect(hitOutcomes(f, { ...burn, keywordCritEnable: true }).critRate).toBe(
      0.5,
    );
    // status damage without a keyword (attack type 4) cannot crit
    expect(
      hitOutcomes(f, { ...burn, keyword: 0, keywordCritEnable: true }).critRate,
    ).toBe(0);
  });

  it("clamps the attribute limits (vulnerability ≤ 100 %, crit DMG ≤ 500 %)", () => {
    const l = hitLeaves(
      spec({ critDmg: 9, target: { ...TRAINING_DUMMY, vulnerability: 3 } }),
    );
    expect(l["BB.hurt_deepen_rate"]).toBe(1);
    expect(l["BB.bound_crit_dam_rate"]).toBe(5);
  });
});

// the graph of the game data (reference JSON of tools/pymodule.py)
const FILE = path.resolve(
  __dirname,
  "../../gamefiles/json/modules/formula_data/damage_formula.json",
);
const haveFormula = fs.existsSync(FILE);

describe.skipIf(!haveFormula)("damage formula of the game data", () => {
  const mod = haveFormula
    ? (JSON.parse(fs.readFileSync(FILE, "utf8")) as Record<string, unknown>)
    : {};
  const g = parseFormula(mod);

  it("parses the graph and has every leaf the calculator sets", () => {
    expect(g).not.toBeNull();
    expect(g!.exprs.length).toBeGreaterThan(300);
    expect(missingLeaves(g!)).toEqual([]);
    expect(damageFormula(g).source).toBe("game");
  });

  it("the initial values of the module are what the graph computes from its leaves", () => {
    // without leaves the graph gives its stored values (except the random number)
    const v = evaluate(g!, {});
    const rows = mod.Exprs as [number, number[], unknown[], number][];
    const bad = rows.filter(
      ([id, , e, init]) =>
        !(e[0] === "FunctionExpr" && e[1] === "random") &&
        Math.abs(v[id] - Number(init)) > 1e-9,
    );
    expect(bad.map((r) => r[0])).toEqual([]);
  });

  it("the built-in copy gives the same numbers as the graph", () => {
    const f = damageFormula(g);
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let n = 0; n < 400; n++) {
      const l: Leaves = {};
      for (const name of FED_LEAVES) l[name] = rnd() * 2 - 0.5;
      l.attack = 1000 * rnd();
      l.formula_attack_type = [2, 4, 6, 3][n % 4];
      l.keyword_type = n % 3 ? [301, 312, 311][n % 3] : 0;
      l.element_type = [0, 1, 2, 3, 6][n % 5];
      l.is_weak = n % 2;
      l["BB.keyword_proc_crit_enable"] = (n >> 1) % 2;
      l.attack_type_crit_enable = (n >> 2) % 2 ? 1 : 0;
      l.use_final_dam_add_rate = n % 7 ? 1 : 0;
      l.use_final_ignore_dam_rate = n % 5 ? 1 : 0;
      for (const crit of [0, 1]) {
        const a = f.hit(l, crit);
        const b = builtinHit(l, crit);
        expect(a.damage).toBeCloseTo(b.damage, 6);
        expect(a.critRate).toBeCloseTo(b.critRate, 9);
        expect(a.canCrit).toBe(b.canCrit);
      }
    }
  });

  it("a hit through the graph: Weapon DMG, crit + weakspot bucket, vulnerability factor", () => {
    const o = hitOutcomes(
      damageFormula(g),
      spec({
        critRate: 0.3,
        critDmg: 0.6,
        weakspotDmg: 0.8,
        typeDmg: 0.5,
        enemyDmg: 0.2,
        target: { ...TRAINING_DUMMY, vulnerability: 0.1 },
      }),
    );
    expect(o.critWeakspot).toBeCloseTo(100 * 1.5 * 1.2 * (1 + 0.6 + 0.8) * 1.1);
    expect(o.critRate).toBeCloseTo(0.3);
  });
});
