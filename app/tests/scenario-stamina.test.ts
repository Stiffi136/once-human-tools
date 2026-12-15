/**
 * Stamina in the combat scenario (lib/scenario.ts): the rules of the stamina conditions (thresholds
 * in % and in points, levels per share of lost stamina), the automatic max stamina, older builds,
 * and with the game data the conditions of the trees, the calculator, the simulation and the build
 * optimizer (the second part needs gamefiles/). See docs/research.md, "Combat scenario".
 */
import { beforeAll, describe, expect, it } from "vitest";
import {
  BuffEvaluator,
  effectValue,
  type AttrEffect,
  type Condition,
} from "../src/lib/buff-effects";
import {
  defaultBuild,
  restoreBuild,
  type BuildData,
  type InventoryItem,
} from "../src/lib/builds";
import {
  BASE_MAX_STAMINA,
  DEFAULT_SCENARIO,
  isAutoMaxStamina,
  maxStaminaOf,
  restoreScenarioState,
  scenarioDecides,
  scenarioOf,
  scenarioRule,
  type Scenario,
} from "../src/lib/scenario";
import { MOD_SLOTS } from "../src/lib/mods";
import { ARMOR_SLOTS } from "../src/lib/armor";
import { loadGameContext } from "../src/components/calculator/calc-engine";
import {
  buildMaxStamina,
  evaluateBuild,
  type GameContext,
} from "../src/components/calculator/build-calc";
import { simOfBuild } from "../src/components/calculator/sim-calc";
import { OptEngine } from "../src/components/calculator/optimizer-engine";
import {
  DEFAULT_OPT_SETTINGS,
  NO_AXES,
  searchBuilds,
  sourceForAll,
} from "../src/lib/optimizer";
import { getTable, haveGameData } from "./game-tables";

const effect = (
  conditions: Condition[],
  value = 0.1,
  perStack = 0,
  maxStacks = 0,
): AttrEffect => ({
  attr: "attack_type_dam_add_rate_remote",
  bucket: "weaponDmg",
  value,
  perStack,
  maxStacks,
  duration: 0,
  conditions,
  target: "self",
});
const sc = (s: Partial<Scenario>): Scenario => ({ ...DEFAULT_SCENARIO, ...s });
const ON = { on: true, stacks: 0, uptime: 1 };

describe("stamina rules", () => {
  it("a threshold for full and one for low stamina are never active together", () => {
    // Falcon Set: stamina ≥ 90 (points); Jungle Wolf Skin: stamina < 60 (points); a check in %
    const full = effect([{ id: "stamina", value: 90, op: 0, abs: true }]);
    const low = effect([{ id: "stamina", value: 60, op: 3, abs: true }]);
    const pct = effect([{ id: "stamina", value: 50, op: 3 }]);
    for (const max of [100, 135, 200])
      for (let st = 0; st <= 100; st += 5) {
        const s = sc({ stamina: st, maxStamina: max });
        const a = effectValue(full, ON, s);
        const b = effectValue(low, ON, s);
        expect(a > 0 && b > 0).toBe(false);
        expect(scenarioDecides(full, s)).toBe(true);
        expect(scenarioDecides(low, s)).toBe(true);
        // the points are the share of the max stamina
        expect(a > 0).toBe((st / 100) * max >= 90 - 1e-9);
        expect(effectValue(pct, ON, s) > 0).toBe(st < 50);
      }
    // the user's uptime does not count for an effect that the scenario decides
    expect(
      effectValue(full, { ...ON, uptime: 0 }, sc({ stamina: 100 })),
    ).toBeCloseTo(0.1);
  });

  it("points need the max stamina: “at least 120” never holds at a max of 100", () => {
    const e = effect([{ id: "stamina", value: 120, op: 0, abs: true }], 0.08);
    expect(effectValue(e, ON, sc({ stamina: 100, maxStamina: 100 }))).toBe(0);
    expect(
      effectValue(e, ON, sc({ stamina: 100, maxStamina: 135 })),
    ).toBeCloseTo(0.08);
    expect(effectValue(e, ON, sc({ stamina: 85, maxStamina: 135 }))).toBe(0);
  });

  it("levels per share of lost stamina: Power of Striving at 50 % has half its extra", () => {
    // +2 % per 10 % stamina lost, up to 10 levels (+20 %)
    const e = effect([{ id: "staminaLost", value: 10 }], 0, 0.02, 10);
    const at = (st: number) => effectValue(e, ON, sc({ stamina: st }));
    expect(at(100)).toBeCloseTo(0);
    expect(at(95)).toBeCloseTo(0);
    expect(at(50)).toBeCloseTo(0.1);
    expect(at(45)).toBeCloseTo(0.1);
    expect(at(0)).toBeCloseTo(0.2);
    expect(scenarioRule(e, sc({ stamina: 50 }))).toEqual({
      share: 1,
      decided: true,
      stacks: 5,
    });
  });

  it("the max stamina of the effects: points and shares of the base, conditions do not count", () => {
    const e = (value: number, conditions: Condition[] = []) => ({
      attr: "max_sp",
      value,
      conditions,
    });
    expect(maxStaminaOf([])).toBe(BASE_MAX_STAMINA);
    // two hides (+20, +15), a soup (+30 %: value_type 2), a bonus in the Dream Zone (not counted)
    expect(
      maxStaminaOf([
        e(20),
        e(15),
        e(0.3),
        e(15, [{ id: "check_yihua_area" }]),
        { attr: "sp_recover_speed", value: 0.2, conditions: [] },
      ]),
    ).toBeCloseTo(165);
  });

  it("older builds get full stamina and the automatic max stamina", () => {
    const old = restoreScenarioState({ playerHp: "50", shield: "10" });
    expect(old.stamina).toBe("100");
    expect(old.maxStamina).toBe("");
    expect(isAutoMaxStamina(old)).toBe(true);
    const s = scenarioOf(old, 24, undefined, 135);
    expect(s.stamina).toBe(100);
    expect(s.maxStamina).toBe(135);
    expect(scenarioOf(null).maxStamina).toBe(BASE_MAX_STAMINA);
    // a typed max stamina wins over the automatic one
    expect(
      scenarioOf({ ...old, maxStamina: "150" }, 24, undefined, 135).maxStamina,
    ).toBe(150);
  });
});

describe.skipIf(!haveGameData)("stamina with the game data", () => {
  let g: GameContext;
  beforeAll(async () => {
    g = await loadGameContext(getTable, null, async () => []);
    // the numbers here are without the ammunition (Copper, as before it): see tests/ammo.test.ts
    g.ammo = null;
  });
  const PIONEER = "13421201"; // KAM - Pioneer
  const POWER_OF_STRIVING = "2400075"; // shoes: Weapon and Status DMG +10 %, +2 % per 10 % stamina lost
  const FALCON = 1002; // Falcon Set: stamina ≥ 90, Crit Rate +5 %, Crit DMG +20 % (3 pieces)
  const JUNGLE_WOLF = "30310106"; // mask: Weapon DMG +6 % when stamina is below 60
  const WASTELAND_WOLF = "30310104"; // mask: Weakspot DMG +6 % above 90; top: Max Stamina +20
  const MOUNTAIN_COW = "30310119"; // mask: Weapon DMG +8 % at 120 or more; shoes: Max Stamina +15
  const plain = (slot: string) =>
    g.armor!.data.parts.find((x) => x.slot === slot && !x.skill)!.id;
  const build = (patch: (b: BuildData) => void = () => {}) => {
    const b = defaultBuild();
    b.weaponId = PIONEER;
    b.bonuses.weakspotHitRate = "30";
    patch(b);
    return b;
  };
  const hide = (b: BuildData, slot: string, id: string) => {
    const x = b.armor.slots.find((y) => y.slot === slot)!;
    x.id = plain(slot);
    x.hide = id;
  };
  const falcon = (b: BuildData) => {
    const set = g.armor!.data.sets.find((s) => s.id === FALCON)!;
    for (const [slot, id] of Object.entries(set.parts))
      b.armor.slots.find((x) => x.slot === slot)!.id = id!;
  };
  const pos = (b: BuildData) =>
    (b.mods.find((m) => m.slot === "shoes")!.code = POWER_OF_STRIVING);

  it("the conditions of the trees: thresholds in points and in %, levels per 10 % lost", async () => {
    const ev = new BuffEvaluator(getTable);
    // Power of Striving (level 5): the "≥ 0" check is a trigger on every change, no condition
    const p = await ev.evaluate(589419000, 5);
    const extra = p.effects.filter((e) => e.perStack > 0);
    expect(extra).toHaveLength(2);
    for (const e of extra) {
      expect(e.perStack).toBeCloseTo(0.02, 6);
      expect(e.maxStacks).toBe(10);
      expect(e.conditions).toEqual([{ id: "staminaLost", value: 10 }]);
    }
    expect(p.effects.filter((e) => !e.conditions.length)).toHaveLength(2);
    // Falcon Set: "When Stamina is over 90 %" is stamina ≥ 90 points in the data
    const f = await ev.evaluate(370024100, 1);
    expect(f.effects.map((e) => e.conditions)).toEqual([
      [{ id: "stamina", value: 90, op: 0, abs: true }],
      [{ id: "stamina", value: 90, op: 0, abs: true }],
    ]);
    // Hide 30341103: below 50 % of the max stamina (attr_percent_comp_checker sp / max_sp)
    const h = await ev.evaluate(499006130, 1);
    expect(h.effects.flatMap((e) => e.conditions)).toContainEqual({
      id: "stamina",
      value: 50,
      op: 1,
    });
  });

  it("full and low stamina: the Falcon Set and the Jungle Wolf mask are never active together", async () => {
    for (const st of [100, 95, 90, 85, 70, 60, 55, 30, 0]) {
      const v = (await simOfBuild(
        g,
        build((b) => {
          falcon(b);
          hide(b, "mask", JUNGLE_WOLF);
          b.scenario.stamina = String(st);
        }),
      ))!;
      const full = v.effectInfo["armor:set:1002:3:0"];
      const low = v.effectInfo["armor:hide:mask:0"];
      expect(full.mode).toBe("scenario");
      expect(low.mode).toBe("scenario");
      expect((full.active ?? 0) > 0 && (low.active ?? 0) > 0).toBe(false);
      // the Falcon parts have no Max Stamina: the max is 100
      expect(full.active).toBe(st >= 90 ? 1 : 0);
      expect(low.active).toBe(st < 60 ? 1 : 0);
    }
  });

  it("Power of Striving at 50 % stamina: 5 levels, half the extra, between full and no stamina", async () => {
    const dps = async (st: string) =>
      (await simOfBuild(
        g,
        build((b) => {
          pos(b);
          b.scenario.stamina = st;
        }),
      ))!;
    const full = await dps("100");
    const half = await dps("50");
    const none = await dps("0");
    const rows = (v: typeof half) =>
      Object.entries(v.effectInfo).filter(
        ([k, x]) => k.startsWith("mod:shoes:core") && x.mode === "scenario",
      );
    expect(rows(half)).toHaveLength(2);
    expect(rows(half).every(([, x]) => x.stacks === 5)).toBe(true);
    expect(rows(full).every(([, x]) => x.stacks === 0)).toBe(true);
    expect(half.dps).toBeGreaterThan(full.dps);
    expect(none.dps).toBeGreaterThan(half.dps);
    // linear in the levels (static values): half way, within 1 %
    expect((half.dps - full.dps) / (none.dps - full.dps)).toBeCloseTo(0.5, 1);
  });

  it("the automatic max stamina: the hides of the parts, “at least 120” with 135", async () => {
    const b = build((x) => {
      hide(x, "mask", MOUNTAIN_COW);
      hide(x, "shoes", MOUNTAIN_COW);
      hide(x, "top", WASTELAND_WOLF);
    });
    expect(buildMaxStamina(g, b)).toBe(135);
    // a hide without a part does not count
    const loose = build((x) => {
      hide(x, "mask", MOUNTAIN_COW);
      x.armor.slots.find((y) => y.slot === "top")!.hide = WASTELAND_WOLF;
    });
    expect(buildMaxStamina(g, loose)).toBe(100);
    const at = async (st: string, max = "") =>
      (await simOfBuild(
        g,
        build((x) => {
          hide(x, "mask", MOUNTAIN_COW);
          hide(x, "shoes", MOUNTAIN_COW);
          hide(x, "top", WASTELAND_WOLF);
          x.scenario.stamina = st;
          x.scenario.maxStamina = max;
        }),
      ))!.effectInfo["armor:hide:mask:0"].active;
    expect(await at("100")).toBe(1); // 135
    expect(await at("90")).toBe(1); // 121.5
    expect(await at("85")).toBe(0); // 114.75
    expect(await at("100", "100")).toBe(0); // the typed max stamina
  });

  it("the optimizer holds the scenario: at full stamina Power of Striving rates without its extra", async () => {
    const rate = async (b: BuildData, assumptions = false) => {
      const e = await OptEngine.create(g, b, {
        ...DEFAULT_OPT_SETTINGS,
        // phase 1: mods and armor (the axes of phase 2 have tests of their own)
        axes: NO_AXES,
        burstTail: 0,
        assumptions,
        pins: { mods: [...MOD_SLOTS], armor: [...ARMOR_SLOTS] },
      });
      return (await e.score([e.currentGenome()], "final"))[0];
    };
    const at = (st: string) =>
      build((b) => {
        pos(b);
        b.scenario.stamina = st;
      });
    // the extra off by hand: the same rating as at full stamina
    const off = at("100");
    for (const k of ["core:2", "core:3"])
      off.mods.find((m) => m.slot === "shoes")!.effects[k] = {
        on: false,
        stacks: 0,
        uptime: 1,
      };
    for (const assumptions of [false, true]) {
      expect(await rate(at("100"), assumptions)).toBeCloseTo(
        await rate(off, assumptions),
        6,
      );
      expect(await rate(at("0"), assumptions)).toBeGreaterThan(
        (await rate(at("100"), assumptions)) * 1.1,
      );
    }
    // the calculator and the optimizer give the same number for the same scenario
    for (const st of ["100", "50", "0"]) {
      const calc = (await simOfBuild(g, at(st)))!.dps;
      expect(await rate(at(st))).toBeCloseTo(calc, 0);
    }
  }, 60_000);

  it("the optimizer's search: its result counts only what the scenario allows", async () => {
    // the shoes mod free (Power of Striving among the options), the Falcon Set (over 90) and the
    // Jungle Wolf mask (below 60) in the build; assumptions on (they cannot bring the stamina back)
    const run = async (st: string) => {
      const b = build((x) => {
        falcon(x);
        x.armor.slots.find((y) => y.slot === "mask")!.hide = JUNGLE_WOLF;
        x.scenario.stamina = st;
      });
      const e = await OptEngine.create(g, b, {
        ...DEFAULT_OPT_SETTINGS,
        // phase 1: mods and armor (the axes of phase 2 have tests of their own)
        axes: NO_AXES,
        burstTail: 0,
        assumptions: true,
        pins: {
          mods: MOD_SLOTS.filter((m) => m !== "shoes"),
          armor: [...ARMOR_SLOTS],
        },
      });
      const r = await searchBuilds(e.space, e, {
        coarse: "fast",
        passes: 1,
        finalists: 5,
      });
      const best = e.cleanBuild(r.ranked[0].genome);
      return {
        best,
        final: r.ranked[0].final,
        v: (await simOfBuild(g, best))!,
      };
    };
    for (const st of ["100", "30"]) {
      const { best, final, v } = await run(st);
      // the result keeps the search's scenario as typed and rates as the calculator
      expect(best.scenario.stamina).toBe(st);
      expect(final).toBeCloseTo(v.dps, 0);
      const active = (k: string) => (v.effectInfo[k]?.active ?? 0) > 0;
      expect(active("armor:set:1002:3:0")).toBe(st === "100");
      expect(active("armor:hide:mask:0")).toBe(st === "30");
    }
  }, 120_000);

  it("inventory mode: each genome gets the max stamina of its own hides", async () => {
    // the top from the inventory, with or without the Wasteland Wolf Skin (+20 Max Stamina); the
    // Mountain Cowhide mask (at least 120) and shoes (+15) stay: 135 or 115
    const top = plain("top");
    const inv: InventoryItem[] = [
      {
        id: "a",
        kind: "armor",
        partId: top,
        tier: 5,
        star: 1,
        note: "",
        hide: WASTELAND_WOLF,
      },
      { id: "b", kind: "armor", partId: top, tier: 5, star: 1, note: "" },
    ];
    const b = build((x) => {
      hide(x, "mask", MOUNTAIN_COW);
      hide(x, "shoes", MOUNTAIN_COW);
    });
    const e = await OptEngine.create(
      g,
      b,
      {
        ...DEFAULT_OPT_SETTINGS,
        // phase 1: mods and armor (the axes of phase 2 have tests of their own)
        axes: NO_AXES,
        burstTail: 0,
        itemSource: sourceForAll("inventory"),
        pins: {
          mods: [...MOD_SLOTS],
          armor: ARMOR_SLOTS.filter((s) => s !== "top"),
        },
      },
      inv,
    );
    const i = e.space.genes.findIndex(
      (x) => x.kind === "armor" && x.slot === "top",
    );
    const opts = e.space.options[i];
    const withHide = opts.findIndex(
      (o) => o.kind === "armor" && o.hide === WASTELAND_WOLF,
    );
    const without = opts.findIndex(
      (o) => o.kind === "armor" && o.id === top && !o.hide,
    );
    expect(withHide).toBeGreaterThanOrEqual(0);
    expect(without).toBeGreaterThanOrEqual(0);
    const genome = (k: number) =>
      e.space.genes.map((_, j) => (j === i ? k : -1));
    expect(e.buildOf(genome(withHide), "final").scenario.maxStamina).toBe(
      "135",
    );
    expect(e.buildOf(genome(without), "final").scenario.maxStamina).toBe("115");
    const [a, c] = await e.score([genome(withHide), genome(without)], "final");
    expect(a).toBeGreaterThan(c * 1.03);
    // the result keeps the automatic max stamina as typed (empty)
    expect(e.cleanBuild(genome(withHide)).scenario.maxStamina).toBe("");
  }, 60_000);

  it("older builds: the same numbers without stamina effects; documented changes with them", async () => {
    // a build without the stamina fields = full stamina, automatic max stamina
    const plainBuild = build(pos);
    const old = JSON.parse(JSON.stringify(plainBuild));
    delete old.scenario.stamina;
    delete old.scenario.maxStamina;
    expect((await simOfBuild(g, restoreBuild(old)))!.dps).toBeCloseTo(
      (await simOfBuild(g, plainBuild))!.dps,
      6,
    );
    // the numbers of docs/research.md, "Stamina" (before: the version without stamina)
    const dps = async (patch: (b: BuildData) => void) =>
      Math.round((await simOfBuild(g, build(patch)))!.dps);
    expect(await dps(() => {})).toBe(1660);
    expect(await dps(pos)).toBe(2184); // before 2430: the extra at all 10 levels; 2073 before Reload Efficiency (sub-attribute +9 %), 2179 before the reload of the template
    expect(await dps(falcon)).toBe(1731); // before 1731: over 90 at full stamina
    expect(await dps((b) => hide(b, "mask", JUNGLE_WOLF))).toBe(1660); // before 1760: below 60
    expect(await dps((b) => hide(b, "mask", WASTELAND_WOLF))).toBe(1686); // before 1686
    expect(await dps((b) => hide(b, "mask", MOUNTAIN_COW))).toBe(1660); // before 1793: max 100 < 120
    expect(
      await dps((b) => {
        hide(b, "mask", MOUNTAIN_COW);
        hide(b, "shoes", MOUNTAIN_COW);
        hide(b, "top", WASTELAND_WOLF);
      }),
    ).toBe(1793); // before 1793: max 135
    // the calculator's average model follows the same scenario
    const e100 = (await evaluateBuild(g, build(pos)))!.numbers.r;
    const e0 = (await evaluateBuild(
      g,
      build((b) => {
        pos(b);
        b.scenario.stamina = "0";
      }),
    ))!.numbers.r;
    expect(e0.totalSustainedDps).toBeGreaterThan(e100.totalSustainedDps);
  }, 60_000);
});
