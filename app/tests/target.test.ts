/**
 * The target of the calculator: which bonuses count (enemy class, species, status), damage
 * reduction and resistances in the formula, the new buckets (final DMG, DMG against a
 * status), the migration of older builds, and a real build against several targets (needs
 * gamefiles/, else skipped).
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { armorContext } from "../src/components/calculator/armor-view";
import {
  computeBuild,
  evaluateBuild,
  targetSpecOf,
  type GameContext,
} from "../src/components/calculator/build-calc";
import { cradleContext } from "../src/components/calculator/cradle-view";
import { deviationContext } from "../src/components/calculator/deviation-view";
import { modContext } from "../src/components/calculator/mod-view";
import { simOfBuild } from "../src/components/calculator/sim-calc";
import { loadArmor } from "../src/lib/armor";
import { BuffEvaluator } from "../src/lib/buff-effects";
import {
  defaultBuild,
  defaultTarget,
  restoreBuild,
  type BuildData,
} from "../src/lib/builds";
import { loadCradle } from "../src/lib/cradle";
import { loadDeviations } from "../src/lib/deviations";
import {
  computeDamage,
  NO_KEYWORD_BONUSES,
  type DamageInput,
} from "../src/lib/damage";
import {
  builtinHit,
  damageFormula,
  hitOutcomes,
  parseFormula,
  TRAINING_DUMMY,
  type HitSpec,
} from "../src/lib/formula";
import { loadKeywords } from "../src/lib/keywords";
import {
  bucketOf,
  emptyTotals,
  loadMods,
  sumBuckets,
  type BucketValue,
} from "../src/lib/mods";
import {
  DEFAULT_SIM_SETTINGS,
  simulate,
  type SimInput,
} from "../src/lib/simulation";
import {
  ANY_TARGET,
  countsAgainst,
  DUMMY_TARGET,
  statusUptime,
  type TargetSpec,
} from "../src/lib/target";
import { loadWeapons, type Weapon } from "../src/lib/weapons";
import { getTable, haveGameData } from "./game-tables";

const v = (attr: string, value: number): BucketValue => ({
  bucket: bucketOf(attr) as BucketValue["bucket"],
  attr,
  value,
});

// bonuses of a build: elite 5 %, boss 8 %, leader 3 %, Deviants 4 %, crit DMG vs Deviants 10 %
const BONUSES: BucketValue[] = [
  v("unit_prototype_dam_add_rate_elite", 0.05),
  v("unit_prototype_dam_add_rate_boss", 0.08),
  v("unit_prototype_dam_add_rate_leader", 0.03),
  v("species_dam_add_rate_alters", 0.04),
  v("species_type_crit_dam_add_rate_alters", 0.1),
  { bucket: "enemyDmg", attr: "custom", value: 0.01 },
];

describe("target: which bonuses count", () => {
  it("maps the attributes to buckets", () => {
    expect(bucketOf("final_dam_add_rate")).toBe("finalDmg");
    expect(bucketOf("debuff_type_dam_add_rate_scorch")).toBe("vs.burn");
    expect(bucketOf("debuff_type_dam_add_rate_mark")).toBe("vs.mark");
    expect(bucketOf("debuff_type_dam_add_rate_bleeding")).toBe("vs.tearer");
    expect(bucketOf("debuff_type_dam_add_rate_all")).toBe("vs.all");
    expect(bucketOf("species_type_crit_dam_add_rate_alters")).toBe("critDmg");
    expect(bucketOf("species_type_crit_rate_add_rate_machina")).toBe(
      "critRate",
    );
    expect(bucketOf("unit_prototype_dam_add_rate_leader")).toBe("enemyDmg");
  });

  it("without a class (training dummy): the highest bonus counts, as before", () => {
    const t = sumBuckets(BONUSES);
    expect(t.enemyDmg).toBeCloseTo(0.08 + 0.01, 9); // boss + own value
    expect(t.critDmg).toBe(0); // crit vs a species: only for that species
  });

  it("with a class and a species: only what fits, class and species add up", () => {
    const elite = sumBuckets(BONUSES, { enemyClass: "elite", species: "none" });
    expect(elite.enemyDmg).toBeCloseTo(0.05 + 0.01, 9);
    const boss = sumBuckets(BONUSES, {
      enemyClass: "boss",
      species: "deviants",
    });
    expect(boss.enemyDmg).toBeCloseTo(0.08 + 0.04 + 0.01, 9);
    expect(boss.critDmg).toBeCloseTo(0.1, 9);
    const leader = sumBuckets(BONUSES, {
      enemyClass: "leader",
      species: "machines",
    });
    expect(leader.enemyDmg).toBeCloseTo(0.03 + 0.01, 9);
    expect(leader.critDmg).toBe(0);
    const normal = sumBuckets(BONUSES, {
      enemyClass: "normal",
      species: "any",
    });
    // no normal-class bonus; species not set: the highest species bonus
    expect(normal.enemyDmg).toBeCloseTo(0.04 + 0.01, 9);
  });

  it("live changes of the trees: only against a fitting target", () => {
    expect(countsAgainst("unit_prototype_dam_add_rate_boss", ANY_TARGET)).toBe(
      true,
    );
    const elite = { enemyClass: "elite", species: "rosetta" } as const;
    expect(countsAgainst("unit_prototype_dam_add_rate_boss", elite)).toBe(
      false,
    );
    expect(countsAgainst("unit_prototype_dam_add_rate_elite", elite)).toBe(
      true,
    );
    expect(countsAgainst("species_dam_add_rate_rosetta", elite)).toBe(true);
    expect(countsAgainst("species_dam_add_rate_alters", elite)).toBe(false);
    expect(
      countsAgainst("species_type_crit_rate_add_rate_rosetta", ANY_TARGET),
    ).toBe(false);
    expect(countsAgainst("crit_rate", elite)).toBe(true);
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
  critDmg: 0.5,
  weakspotDmg: 0.5,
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

const FORMULA_FILE = path.resolve(
  __dirname,
  "../../gamefiles/json/modules/formula_data/damage_formula.json",
);
const graph = fs.existsSync(FORMULA_FILE)
  ? parseFormula(
      JSON.parse(fs.readFileSync(FORMULA_FILE, "utf8")) as Record<
        string,
        unknown
      >,
    )
  : null;

describe("target: damage reduction, resistances and new buckets in the formula", () => {
  const formulas = [
    damageFormula(null),
    ...(graph ? [damageFormula(graph)] : []),
  ];

  it("damage reduction is subtracted from 1 + Vulnerability", () => {
    for (const f of formulas) {
      const o = hitOutcomes(
        f,
        spec({
          target: {
            ...TRAINING_DUMMY,
            vulnerability: 0.1,
            damageReduction: 0.3,
          },
        }),
      );
      expect(o.normal).toBeCloseTo(100 * (1 + 0.1 - 0.3), 9);
    }
  });

  it("resistances: element, attack type, crit and weakspot DMG reduction are factors", () => {
    for (const f of formulas) {
      const o = hitOutcomes(
        f,
        spec({
          target: {
            ...TRAINING_DUMMY,
            elementResist: 0.2,
            attackTypeResist: 0.1,
            critDmgReduction: 0.5,
            weakspotDmgReduction: 0.25,
          },
        }),
      );
      const base = 100 * 0.8 * 0.9;
      expect(o.normal).toBeCloseTo(base, 9);
      expect(o.crit).toBeCloseTo(base * 1.5 * 0.5, 9);
      expect(o.weakspot).toBeCloseTo(base * 1.5 * 0.75, 9);
      expect(o.critWeakspot).toBeCloseTo(base * 2 * 0.5 * 0.75, 9);
    }
  });

  it("final DMG is a factor of its own; DMG against a status adds to DMG vs the target", () => {
    for (const f of formulas) {
      const o = hitOutcomes(
        f,
        spec({
          finalDmg: 0.2,
          enemyDmg: 0.1,
          statusDmg: 0.15,
          statusAllDmg: 0.05,
        }),
      );
      expect(o.normal).toBeCloseTo(100 * 1.2 * (1 + 0.1 + 0.15 + 0.05), 9);
      // no status: the status bonus does not count
      const n = hitOutcomes(f, spec({ finalDmg: 0.2, enemyDmg: 0.1 }));
      expect(n.normal).toBeCloseTo(100 * 1.2 * 1.1, 9);
    }
  });

  it.skipIf(!graph)(
    "the built-in copy follows the graph with the new leaves",
    () => {
      const f = damageFormula(graph);
      const l = {
        attack: 500,
        formula_attack_type: 2,
        element_type: 0,
        keyword_type: 0,
        dis_dam_rate: 1,
        use_final_dam_add_rate: 1,
        use_final_ignore_dam_rate: 1,
        unit_part_weak_dam_rate: 1.2,
        attack_type_crit_enable: 1,
        crit_rate: 0.4,
        weak_dam_rate: 0.6,
        is_weak: 1,
        final_dam_add_rate: 0.1,
        "BB.bound_crit_dam_rate": 0.8,
        "BB.unit_prototype_dam_add_rate": 0.1,
        "BB.debuff_type": 1,
        "BB.debuff_type_dam_add_rate": 0.2,
        debuff_type_dam_add_rate_all: 0.1,
        "BB.ignore_dam_rate": 0.2,
        "BB.attack_type_ignore_dam_rate": 0.1,
        "BB.ignore_crit_dam_rate": 0.3,
        "BB.ignore_weak_dam_rate": 0.2,
        "BB.element_type_ignore_dam_rate": 0.05,
        "BB.pvp_adjust_factor": 1,
      };
      for (const crit of [0, 1])
        expect(f.hit(l, crit).damage).toBeCloseTo(
          builtinHit(l, crit).damage,
          6,
        );
    },
  );
});

const BASE: DamageInput = {
  attack: 100,
  pellets: 1,
  rpm: 600,
  magazine: 10,
  reloadSeconds: 2,
  critRate: 0,
  critDmg: 0,
  weakspotDmg: 0,
  weaponDmg: 0,
  enemyDmg: 0,
  vulnerability: 0,
  weakspotHitRate: 0,
};

const BURN = (duration: number) => ({
  params: {
    id: "burn" as const,
    kind: "dot" as const,
    element: "blaze" as const,
    base: 0.12,
    stacks: 5,
    count: 1,
    critEnable: false,
    duration,
    tick: 0.5,
    statusLife: duration,
  },
  bonuses: { ...NO_KEYWORD_BONUSES },
  chance: 1,
  usesChanceBonus: false,
});

const target = (p: Partial<TargetSpec>): TargetSpec => ({
  ...DUMMY_TARGET,
  ...p,
});

describe("target in the damage model", () => {
  it("damage reduction and the physical resistance lower bullets; Blaze resistance only Burn", () => {
    const base = computeDamage({
      ...BASE,
      psiIntensity: 1000,
      keyword: BURN(6),
    });
    const dr = computeDamage({
      ...BASE,
      psiIntensity: 1000,
      keyword: BURN(6),
      target: target({ damageReduction: 0.2 }),
    });
    expect(dr.normal).toBeCloseTo(base.normal * 0.8, 9);
    expect(dr.keyword!.perTick).toBeCloseTo(base.keyword!.perTick * 0.8, 9);
    const phys = computeDamage({
      ...BASE,
      psiIntensity: 1000,
      keyword: BURN(6),
      target: target({ resist: { ...DUMMY_TARGET.resist, physics: 0.5 } }),
    });
    expect(phys.normal).toBeCloseTo(base.normal * 0.5, 9);
    expect(phys.keyword!.perTick).toBeCloseTo(base.keyword!.perTick, 9);
    const blaze = computeDamage({
      ...BASE,
      psiIntensity: 1000,
      keyword: BURN(6),
      target: target({
        resist: { ...DUMMY_TARGET.resist, blaze: 0.25 },
        statusResist: 0.2,
        partRate: 1.5,
      }),
    });
    // the body part counts for bullets, not for Burn ticks
    expect(blaze.normal).toBeCloseTo(base.normal * 1.5, 9);
    expect(blaze.keyword!.perTick).toBeCloseTo(
      base.keyword!.perTick * 0.75 * 0.8,
      9,
    );
  });

  it("final DMG multiplies every hit", () => {
    const base = computeDamage(BASE);
    expect(computeDamage({ ...BASE, finalDmg: 0.25 }).normal).toBeCloseTo(
      base.normal * 1.25,
      9,
    );
  });

  it("DMG against a status: fixed status, the keyword's uptime, or not at all", () => {
    const vs = { burn: 0.5, mark: 0.3 };
    const none = computeDamage({ ...BASE, vsStatus: vs });
    expect(none.normal).toBeCloseTo(100, 9);
    expect(none.statusBonus).toBe(0);
    const fixed = computeDamage({
      ...BASE,
      vsStatus: vs,
      target: target({ statuses: ["burn", "mark"] }),
    });
    expect(fixed.normal).toBeCloseTo(100 * 1.8, 9);
    // the weapon's Burn: 10 triggers per second, 0.25 s → uptime 1 − e^(−2.5)
    const kw = computeDamage({ ...BASE, vsStatus: vs, keyword: BURN(0.25) });
    const up = statusUptime(10, 0.25);
    expect(kw.statusShare.burn).toBeCloseTo(up, 9);
    expect(kw.normal).toBeCloseTo(100 * (1 + 0.5 * up), 9);
    // a Burn tick: the target burns
    const tick = computeDamage({
      ...BASE,
      psiIntensity: 1000,
      vsStatus: vs,
      keyword: BURN(0.25),
    });
    const plain = computeDamage({
      ...BASE,
      psiIntensity: 1000,
      keyword: BURN(0.25),
    });
    expect(tick.keyword!.perTick).toBeCloseTo(plain.keyword!.perTick * 1.5, 9);
  });
});

describe("target in the simulation", () => {
  const program = {
    buffs: {},
    attrInit: {},
  } as unknown as SimInput["program"];
  const input = (base: DamageInput): SimInput => ({
    base,
    totals: emptyTotals(),
    keywordStatus: 301,
    keywordBuffId: 0,
    trigger: "chance",
    program,
    roots: [],
    track: [],
    weaponType: 0,
  });
  const s = { ...DEFAULT_SIM_SETTINGS, duration: 30 };

  it("DMG vs a burning target counts only while it burns", () => {
    // Burn of 0.25 s on every hit, a shot every 0.1 s, 2 s reload: the first shot of a
    // magazine hits a target that does not burn
    const off = simulate(input({ ...BASE, keyword: BURN(0.25) }), s);
    const on = simulate(
      input({ ...BASE, keyword: BURN(0.25), vsStatus: { burn: 0.5 } }),
      s,
    );
    const ratio = on.split.weapon / off.split.weapon;
    expect(ratio).toBeCloseTo((100 + 9 * 150) / 1000, 2);
    expect(on.statusShare.burn).toBeGreaterThan(0.2);
    expect(on.statusShare.burn).toBeLessThan(0.5);
    // a target that always burns: every shot
    const always = simulate(
      input({
        ...BASE,
        keyword: BURN(0.25),
        vsStatus: { burn: 0.5 },
        target: target({ statuses: ["burn"] }),
      }),
      s,
    );
    expect(always.split.weapon / off.split.weapon).toBeCloseTo(1.5, 9);
    expect(always.statusShare.burn).toBeCloseTo(1, 2);
  });
});

describe("target of a build: migration", () => {
  it("older builds get the training dummy; the old view setting is dropped", () => {
    const b = restoreBuild({
      weaponId: "x",
      sim: { view: "average", mode: "random", runs: "20" },
    });
    expect(b.target).toEqual(defaultTarget());
    expect("view" in b.sim).toBe(false);
    expect(b.sim.mode).toBe("random");
    expect(b.sim.runs).toBe("20");
    expect(targetSpecOf(b.target)).toEqual(DUMMY_TARGET);
  });

  it("restores a stored target and drops unknown values", () => {
    const b = restoreBuild({
      target: {
        enemyClass: "boss",
        species: "metas",
        damageReduction: 20,
        blazeResist: "10",
        statuses: ["burn", "nonsense", "mark"],
        partRate: "",
      },
    });
    expect(b.target.enemyClass).toBe("boss");
    expect(b.target.species).toBe("metas");
    expect(b.target.damageReduction).toBe("20");
    expect(b.target.statuses).toEqual(["burn", "mark"]);
    const t = targetSpecOf(b.target);
    expect(t.damageReduction).toBeCloseTo(0.2, 9);
    expect(t.resist.blaze).toBeCloseTo(0.1, 9);
    expect(t.partRate).toBe(1); // empty: 100 %
    expect(
      restoreBuild({ target: { enemyClass: "king" } }).target.enemyClass,
    ).toBe("any");
  });

  it("an older build gives the same numbers as with the training dummy", () => {
    const w: Weapon = {
      id: "w",
      tiers: [{ tier: 5, attack: 200 }],
      stars: [
        {
          star: 1,
          attackRatio: 1,
          critRate: 0.1,
          critDmg: 0.5,
          weakspotDmg: 0.6,
        },
      ],
      pellets: 1,
      rpm: 600,
      magazine: 30,
      reloadSeconds: 2,
      falloff: null,
    } as unknown as Weapon;
    const old = restoreBuild({
      weaponId: "w",
      bonuses: { weaponDmg: "10", weakspotHitRate: "30" },
      sim: { view: "average" },
    });
    const now: BuildData = {
      ...defaultBuild(),
      ...old,
      target: defaultTarget(),
    };
    const empty = {
      bonuses: [],
      totals: {},
      psiIntensity: 0,
      stats: {},
    } as never;
    const a = computeBuild(w, old, null, BONUSES, empty, null);
    const b = computeBuild(w, now, null, BONUSES, empty, null);
    // and without a target at all (callers of older versions)
    const c = computeBuild(
      w,
      { tier: 5, star: 1, bonuses: old.bonuses },
      null,
      BONUSES,
      empty,
      null,
    );
    expect(a.r.totalSustainedDps).toBe(b.r.totalSustainedDps);
    expect(c.r.totalSustainedDps).toBe(b.r.totalSustainedDps);
    // the old rule: boss 8 % + own value 1 %
    expect(a.eff.enemyDmg).toBeCloseTo(0.09, 9);
    const elite = computeBuild(
      w,
      {
        ...now,
        target: { ...defaultTarget(), enemyClass: "elite", species: "none" },
      },
      null,
      BONUSES,
      empty,
      null,
    );
    expect(elite.eff.enemyDmg).toBeCloseTo(0.06, 9);
    expect(elite.r.normal).toBeLessThan(a.r.normal);
  });
});

describe.skipIf(!haveGameData)("a real build against several targets", () => {
  let g: GameContext;

  it("loads the game data", async () => {
    const ev = new BuffEvaluator(getTable);
    const [weapons, keywords, mods, armor, cradle, deviations] =
      await Promise.all([
        loadWeapons(getTable),
        loadKeywords(getTable),
        loadMods(getTable),
        loadArmor(getTable, ev),
        loadCradle(getTable, ev),
        loadDeviations(getTable, ev, []),
      ]);
    g = {
      weapons: new Map(weapons.map((w) => [w.id, w])),
      weaponNames: new Map(),
      traitNames: new Map(),
      keywords: { data: keywords, ev, tr: null },
      mods: modContext(mods, ev, null, keywords),
      armor: armorContext(armor, null),
      cradle: cradleContext(cradle, null),
      deviation: deviationContext(deviations, null, keywords),
      getTable,
    };
  });

  it("class bonuses of the cradle count only against their class", async () => {
    // ACS12 - Pyroclasm Starter (Burn) with the cradle override 4006 (DMG vs elites, leaders
    // and bosses +50 % "while a Deviation is present": the simulation needs the build's combat
    // deviation)
    const b = restoreBuild({
      weaponId: "13234301",
      tier: 5,
      star: 1,
      bonuses: { psi: "400", weakspotHitRate: "30" },
      cradle: { slots: ["4006"] },
      deviation: { id: "99000001", on: true },
    });
    const at = async (t: Partial<BuildData["target"]>) => {
      const x: BuildData = { ...b, target: { ...defaultTarget(), ...t } };
      const e = (await evaluateBuild(g, x))!;
      const sim = (await simOfBuild(g, x))!;
      return {
        e: e.numbers.eff.enemyDmg,
        hit: e.numbers.r.normal,
        dps: sim.dps,
      };
    };
    const dummy = await at({});
    const normal = await at({ enemyClass: "normal" });
    const elite = await at({ enemyClass: "elite" });
    const boss = await at({ enemyClass: "boss" });
    const bossDr = await at({ enemyClass: "boss", damageReduction: "20" });
    expect(normal.e).toBe(0);
    expect(elite.e).toBeCloseTo(0.5, 9);
    expect(boss.e).toBeCloseTo(0.5, 9);
    expect(normal.hit).toBeCloseTo(elite.hit / 1.5, 6);
    expect(normal.dps).toBeLessThan(elite.dps);
    // the dummy takes the highest bonus (old rule)
    expect(dummy.e).toBeCloseTo(0.5, 9);
    expect(bossDr.hit).toBeCloseTo(boss.hit * 0.8, 6);
    expect(bossDr.dps).toBeLessThan(boss.dps);
  });
});
