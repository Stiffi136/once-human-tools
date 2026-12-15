/**
 * The combat scenario (lib/scenario.ts) and the caps of effects (Fortune's Favor): the rules of the
 * scenario, the conditions that the evaluator reads (player HP, target HP, airborne, height), and
 * with the game data the calculator, the simulation and the build optimizer (the second part needs
 * gamefiles/). See docs/research.md, "Combat scenario".
 */
import { beforeAll, describe, expect, it } from "vitest";
import {
  BuffEvaluator,
  effectValue,
  type AttrEffect,
  type Condition,
} from "../src/lib/buff-effects";
import { defaultBuild, restoreBuild, type BuildData } from "../src/lib/builds";
import { capsOf, computeDamage, type DamageInput } from "../src/lib/damage";
import {
  DEFAULT_SCENARIO,
  DEFAULT_SCENARIO_STATE,
  scenarioDecides,
  scenarioOf,
  scenarioRule,
  type Scenario,
} from "../src/lib/scenario";
import { modDetails, MOD_SLOTS } from "../src/lib/mods";
import { ARMOR_SLOTS } from "../src/lib/armor";
import { loadGameContext } from "../src/components/calculator/calc-engine";
import {
  evaluateBuild,
  type GameContext,
} from "../src/components/calculator/build-calc";
import { simOfBuild } from "../src/components/calculator/sim-calc";
import {
  OptEngine,
  type OptModOption,
} from "../src/components/calculator/optimizer-engine";
import {
  DEFAULT_OPT_SETTINGS,
  NO_AXES,
  fixKeyGear,
  keyCount,
  meetsSetRule,
  searchBuilds,
  sourceForAll,
} from "../src/lib/optimizer";
import { computeArmor } from "../src/components/calculator/armor-view";
import type { InventoryItem } from "../src/lib/builds";
import { getTable, haveGameData } from "./game-tables";

const effect = (conditions: Condition[], value = 0.1): AttrEffect => ({
  attr: "attack_type_dam_add_rate_remote",
  bucket: "weaponDmg",
  value,
  perStack: 0,
  maxStacks: 0,
  duration: 0,
  conditions,
  target: "self",
});
const sc = (s: Partial<Scenario>): Scenario => ({ ...DEFAULT_SCENARIO, ...s });
const ON = { on: true, stacks: 0, uptime: 1 };

describe("scenario rules", () => {
  it("player HP: a threshold holds or not, one value for the whole fight", () => {
    const high = effect([{ id: "hp", value: 90, op: 2 }]); // HP > 90 %
    const low = effect([{ id: "hp", value: 30, op: 3 }]); // HP < 30 %
    for (let hp = 0; hp <= 100; hp += 5) {
      const a = effectValue(high, ON, sc({ playerHp: hp }));
      const b = effectValue(low, ON, sc({ playerHp: hp }));
      expect(a > 0 && b > 0).toBe(false);
      expect(scenarioDecides(high, sc({ playerHp: hp }))).toBe(true);
    }
    expect(effectValue(high, ON, sc({ playerHp: 100 }))).toBeCloseTo(0.1);
    expect(effectValue(low, ON, sc({ playerHp: 20 }))).toBeCloseTo(0.1);
    // the user's uptime does not count for an effect that the scenario decides
    expect(
      effectValue(high, { ...ON, uptime: 0 }, sc({ playerHp: 100 })),
    ).toBeCloseTo(0.1);
  });

  it("lower HP: the steps of lost HP up to the cap", () => {
    // Rush Hour: +4 % per 10 % HP lost, up to +40 %
    const e = effect([{ id: "hpLow", value: 10, step: 0.04 }], 0.4);
    expect(effectValue(e, ON, sc({ playerHp: 100 }))).toBeCloseTo(0);
    expect(effectValue(e, ON, sc({ playerHp: 95 }))).toBeCloseTo(0);
    expect(effectValue(e, ON, sc({ playerHp: 70 }))).toBeCloseTo(0.12);
    expect(effectValue(e, ON, sc({ playerHp: 0 }))).toBeCloseTo(0.4);
  });

  it("airborne, height and hits from behind give shares", () => {
    const air = effect([2, 40, 83].map((s) => ({ id: "state", value: s })));
    expect(effectValue(air, ON, sc({ airborne: 0 }))).toBe(0);
    // the air states of one check count once
    expect(effectValue(air, ON, sc({ airborne: 0.25 }))).toBeCloseTo(0.025);
    const jump = effect([
      { id: "state", value: 2, enter: true },
      { id: "hit" },
    ]);
    // "after a jump": no jump without time in the air; else an assumption with the uptime
    expect(scenarioDecides(jump, sc({ airborne: 0 }))).toBe(true);
    expect(
      effectValue(jump, { ...ON, uptime: 0.5 }, sc({ airborne: 0.2 })),
    ).toBeCloseTo(0.05);
    expect(scenarioDecides(jump, sc({ airborne: 0.2 }))).toBe(false);
    const high = effect([{ id: "height", value: 5 }], 0.03);
    expect(effectValue(high, ON, sc({ height: 0 }))).toBe(0);
    expect(effectValue(high, ON, sc({ height: 2.5 }))).toBeCloseTo(0.015);
    expect(effectValue(high, ON, sc({ height: 9 }))).toBeCloseTo(0.03);
    const behind = effect([{ id: "behind" }]);
    expect(effectValue(behind, ON, sc({ behind: 0.4 }))).toBeCloseTo(0.04);
  });

  it("an assumption with a condition of the scenario: uptime × share; other conditions stay", () => {
    const killLow = effect([{ id: "kill" }, { id: "hp", value: 30, op: 3 }]);
    expect(
      effectValue(killLow, { ...ON, uptime: 0.5 }, sc({ playerHp: 20 })),
    ).toBeCloseTo(0.05);
    expect(scenarioDecides(killLow, sc({ playerHp: 20 }))).toBe(false);
    // it cannot hold at full HP: off, whatever its uptime
    expect(effectValue(killLow, ON, sc({ playerHp: 100 }))).toBe(0);
    expect(scenarioDecides(killLow, sc({ playerHp: 100 }))).toBe(true);
    // no condition of the scenario: the setting as it is
    const kill = effect([{ id: "kill" }]);
    expect(scenarioRule(kill, DEFAULT_SCENARIO)).toBeNull();
    expect(
      effectValue(kill, { ...ON, uptime: 0.3 }, DEFAULT_SCENARIO),
    ).toBeCloseTo(0.03);
    // the target's HP is no quantity of the scenario: an assumption
    const target = effect([{ id: "targetHp", value: 50, op: 0 }]);
    expect(scenarioRule(target, sc({ playerHp: 10 }))).toBeNull();
  });

  it("older builds get the default scenario (full HP, on the ground)", () => {
    const old = JSON.parse(JSON.stringify(defaultBuild()));
    delete old.scenario;
    const b = restoreBuild(old);
    expect(b.scenario).toEqual(DEFAULT_SCENARIO_STATE);
    expect(scenarioOf(b.scenario)).toEqual(DEFAULT_SCENARIO);
    b.scenario.playerHp = "35";
    b.scenario.airborne = "150";
    expect(scenarioOf(restoreBuild(b).scenario)).toMatchObject({
      playerHp: 35,
      airborne: 1,
    });
  });
});

describe("conditions of the logic trees", () => {
  /** A made-up buff: an HP check of the hit target (target_id: the target of the hit) or of the holder. */
  const tables = (onTarget: boolean) => {
    const nodes: Record<string, unknown> = {
      "0": {
        effect_params: { type: "NodeBuffNone", params: {} },
        event_action: { none_task_out: [1] },
      },
      "1": {
        effect_params: { type: "NodeAttackEvent", params: {} },
        event_action: { attack_out: [2] },
      },
      "2": {
        effect_params: {
          type: "NodeBuffCheckerTask",
          params: {
            condition: [
              {
                type: "attr_percent_comp_checker",
                params: {
                  attribute_l: "hp",
                  attribute_r: "max_hp",
                  op: 3,
                  value: 50,
                },
              },
            ],
            condition_op: 1,
          },
        },
        event_action: { True: [3] },
        ...(onTarget
          ? { in_data_pin: { target_id: [1, "trigger", "target_uid"] } }
          : {}),
      },
      "3": {
        effect_params: {
          type: "NodeChangeAttr",
          params: {
            change_attr: [
              { attribute: "attack_type_dam_add_rate_remote", value: 0.3 },
            ],
          },
        },
      },
    };
    return async (key: string) => {
      if (key === "buff/buff_data")
        return {
          "(900000000, 1)": {
            buff_params: { life_time: -1 },
            logic_tree_data: ["t900"],
          },
        };
      if (key === "data/buff_level_data") return {};
      if (key === "tree/t900")
        return { tree_info: { entry_node: 0 }, node_list: nodes };
      throw new Error(`${key} is not in the cache`);
    };
  };

  it("an HP check of the hit target is the target's HP, of the holder the player's", async () => {
    const target = await new BuffEvaluator(tables(true)).evaluate(900000000, 1);
    expect(target.effects[0].conditions).toContainEqual({
      id: "targetHp",
      value: 50,
      op: 3,
    });
    const own = await new BuffEvaluator(tables(false)).evaluate(900000000, 1);
    expect(own.effects[0].conditions).toContainEqual({
      id: "hp",
      value: 50,
      op: 3,
    });
  });
});

describe("damage caps", () => {
  it("a cap of the Weakspot DMG at 0: a weakspot hit deals the damage of a normal hit", () => {
    const input: DamageInput = {
      attack: 100,
      pellets: 1,
      rpm: 600,
      magazine: 30,
      reloadSeconds: 2,
      critRate: 0.2,
      critDmg: 0.5,
      weakspotDmg: 0.6,
      weaponDmg: 0,
      enemyDmg: 0,
      vulnerability: 0,
      weakspotHitRate: 1,
    };
    const free = computeDamage(input);
    expect(free.weakspot).toBeGreaterThan(free.normal);
    const capped = computeDamage({
      ...input,
      caps: capsOf([{ attr: "weak_dam_rate", value: 0, priority: 5 }]),
    });
    expect(capped.weakspot).toBeCloseTo(capped.normal);
    expect(capped.critWeakspot).toBeCloseTo(capped.crit);
    // the higher priority wins, equal priorities: the smaller cap
    expect(
      capsOf([
        { attr: "weak_dam_rate", value: 0.5, priority: 1 },
        { attr: "weak_dam_rate", value: 0, priority: 5 },
        { attr: "weak_dam_rate", value: -1, priority: 0 },
      ]),
    ).toEqual({ weakspotDmg: 0 });
  });
});

describe.skipIf(!haveGameData)("combat scenario with the game data", () => {
  let g: GameContext;
  beforeAll(async () => {
    g = await loadGameContext(getTable, null, async () => []);
    // the numbers here are without the ammunition (Copper, as before it): see tests/ammo.test.ts
    g.ammo = null;
  });
  const PIONEER = "13421201"; // KAM - Pioneer
  const LUNAR_HELMET = "2400345"; // a helmet mod with the Lunar sub-attributes ("the lower your HP …")
  const SLOW_AND_STEADY = "2400072"; // shoes: +2 % more DMG with HP above 90 %
  const AERO_GLOVES = "2400788"; // gloves with the Aero sub-attributes (aerial hits)
  const DOWNSTAR_BOTTOMS = "2400264"; // bottoms with the Downstar sub-attributes (height)
  const ffMod = () =>
    g.mods!.data.mods.find(
      (m) => modDetails(g.mods!.data, m, 17, false).core?.buffId === 589116000,
    )!;
  const build = (
    mods: [string, string][],
    patch: (b: BuildData) => void = () => {},
  ) => {
    const b = defaultBuild();
    b.weaponId = PIONEER;
    b.bonuses.weakspotHitRate = "30";
    for (const [slot, code] of mods)
      b.mods.find((m) => m.slot === slot)!.code = code;
    patch(b);
    return b;
  };
  const infoOf = async (b: BuildData, prefix: string) => {
    const v = (await simOfBuild(g, b))!;
    return Object.entries(v.effectInfo).filter(([k]) => k.startsWith(prefix));
  };

  it("Fortune's Favor caps the Weakspot DMG at 0 (data: NodeLimitAttr weak_dam_rate ≤ 0, priority 5)", async () => {
    const r = await g.keywords!.ev.evaluate(589116000, 5);
    expect(r.limits).toContainEqual({
      attr: "weak_dam_rate",
      value: 0,
      priority: 5,
    });
    const ff = ffMod();
    const plain = (await evaluateBuild(g, build([])))!.numbers.r;
    const with_ = (await evaluateBuild(g, build([[ff.slot, ff.code]])))!
      .numbers;
    expect(plain.weakspot).toBeGreaterThan(plain.normal * 1.2);
    expect(with_.r.weakspot).toBeCloseTo(with_.r.normal, 6);
    expect(with_.r.critWeakspot).toBeCloseTo(with_.r.crit, 6);
    expect(with_.eff.weakspotDmg).toBe(0);
    // the simulation: with every hit on a weakspot the mod loses more than at 0 % weakspot hits
    const sim = async (ws: string, on: boolean) =>
      (await simOfBuild(
        g,
        build(
          on ? [[ff.slot, ff.code]] : [],
          (b) => (b.bonuses.weakspotHitRate = ws),
        ),
      ))!.dps;
    const gain0 = (await sim("0", true)) / (await sim("0", false));
    const gain100 = (await sim("100", true)) / (await sim("100", false));
    expect(gain0).toBeGreaterThan(1);
    expect(gain100).toBeLessThan(1);
  });

  it("the optimizer no longer picks Fortune's Favor for its weakspot hits", async () => {
    const ff = ffMod();
    const i = MOD_SLOTS.indexOf(ff.slot);
    /** The engine with one free slot (the mod's), its rating of the mod and the search. */
    const run = async (ws: string) => {
      const e = await OptEngine.create(
        g,
        build([], (x) => (x.bonuses.weakspotHitRate = ws)),
        {
          ...DEFAULT_OPT_SETTINGS,
          // phase 1: mods and armor (the axes of phase 2 have tests of their own)
          axes: NO_AXES,
          burstTail: 0,
          mode: "sustained",
          pins: {
            mods: MOD_SLOTS.filter((s) => s !== ff.slot),
            armor: [...ARMOR_SLOTS],
          },
        },
      );
      const genome = e.currentGenome();
      genome[i] = e.space.options[i].findIndex(
        (x) => x.kind === "mod" && x.code === ff.code,
      );
      const [score] = await e.score([genome], "final");
      // a small space: rated completely at the final level
      const r = await searchBuilds(e.space, e, { coarse: "sim" });
      return {
        score,
        best: e.space.options[i][r.ranked[0].genome[i]] as OptModOption,
        top: r.ranked[0].final,
      };
    };
    const low = await run("30");
    const high = await run("100");
    // without Weakspot DMG the weakspot hits bring the mod nothing (KAM - Pioneer has no weakspot
    // trigger): the same rating at 30 % and 100 % (before the cap: 2,024 and 2,641 DPS)
    expect(high.score).toBeCloseTo(low.score, 6);
    // the best mod of the slot gains from the weakspot hits; Fortune's Favor is not chosen
    expect(high.top).toBeGreaterThan(low.top * 1.1);
    expect(high.best.code).not.toBe(ff.code);
    expect(high.score).toBeLessThan(high.top * 0.7);
  }, 120_000);

  it("player HP: the Lunar low-HP effects and Slow and Steady's full-HP effect are never active together", async () => {
    for (const hp of [100, 95, 90, 70, 50, 30, 10, 0]) {
      const info = await infoOf(
        build(
          [
            ["helmet", LUNAR_HELMET],
            ["shoes", SLOW_AND_STEADY],
          ],
          (b) => (b.scenario.playerHp = String(hp)),
        ),
        "mod:",
      );
      const active = (k: [string, { mode: string; active?: number }][]) =>
        k.some(([, x]) => (x.active ?? 0) > 0);
      // Lunar (helmet sub-attributes with "lower HP"): determined by the scenario
      const lunar = info.filter(
        ([k, x]) => k.startsWith("mod:helmet:sub") && x.mode === "scenario",
      );
      // Slow and Steady: the HP check runs in the simulation with the scenario's HP
      const full = info.filter(
        ([k, x]) =>
          k.startsWith("mod:shoes:core") &&
          x.mode === "simulated" &&
          x.active !== undefined,
      );
      expect(lunar.length).toBeGreaterThan(0);
      expect(full.length).toBeGreaterThan(0);
      expect(active(lunar) && active(full)).toBe(false);
      if (hp === 100) expect(active(full)).toBe(true);
      if (hp <= 30) expect(active(lunar)).toBe(true);
    }
  });

  it("airborne off: the Aero effects do not count; with time in the air they count with its share", async () => {
    const dps = async (air: string) =>
      (await simOfBuild(
        g,
        build([["gloves", AERO_GLOVES]], (b) => (b.scenario.airborne = air)),
      ))!;
    const off = await dps("0");
    const aero = Object.entries(off.effectInfo).filter(
      ([k, x]) => k.startsWith("mod:gloves:sub") && x.mode === "scenario",
    );
    expect(aero.length).toBeGreaterThan(0);
    expect(aero.every(([, x]) => x.active === 0)).toBe(true);
    const half = await dps("50");
    const full = await dps("100");
    expect(half.dps).toBeGreaterThan(off.dps);
    expect(full.dps).toBeGreaterThan(half.dps);
    // linear in the share (static values): half way, within 1 %
    expect((half.dps - off.dps) / (full.dps - off.dps)).toBeCloseTo(0.5, 1);
  });

  it("Downstar: the height rule holds in the calculator and in the optimizer (0 m: the extra does not count, at most 5 m)", async () => {
    const at = (h: string) =>
      build([["bottoms", DOWNSTAR_BOTTOMS]], (b) => (b.scenario.height = h));
    const s0 = (await simOfBuild(g, at("0")))!;
    const s5 = (await simOfBuild(g, at("5")))!;
    const s9 = (await simOfBuild(g, at("9")))!;
    expect(s5.dps).toBeGreaterThan(s0.dps);
    expect(s9.dps).toBeCloseTo(s5.dps, 6);
    const extra = Object.entries(s0.effectInfo).filter(
      ([k, x]) => k.startsWith("mod:bottoms:sub") && x.mode === "scenario",
    );
    expect(extra.length).toBe(2);
    // the optimizer rates the Downstar mod with the scenario's height: at 0 m as if its extra were off
    const rate = async (b: BuildData) => {
      const e = await OptEngine.create(g, b, {
        ...DEFAULT_OPT_SETTINGS,
        // phase 1: mods and armor (the axes of phase 2 have tests of their own)
        axes: NO_AXES,
        burstTail: 0,
        pins: { mods: [...MOD_SLOTS], armor: [...ARMOR_SLOTS] },
      });
      return (await e.score([e.currentGenome()], "final"))[0];
    };
    const offExtra = at("0");
    for (const [k] of extra)
      offExtra.mods.find((m) => m.slot === "bottoms")!.effects[
        k.split(":").slice(2).join(":")
      ] = { on: false, stacks: 0, uptime: 1 };
    expect(await rate(at("0"))).toBeCloseTo(await rate(offExtra), 6);
    expect(await rate(at("5"))).toBeGreaterThan(await rate(at("0")));
  }, 60_000);

  it("older builds: the same numbers without effects of the scenario; documented changes with them", async () => {
    // a build without a scenario field = the default scenario
    const plain = build([["shoes", SLOW_AND_STEADY]]);
    const old = JSON.parse(JSON.stringify(plain));
    delete old.scenario;
    expect((await simOfBuild(g, restoreBuild(old)))!.dps).toBeCloseTo(
      (await simOfBuild(g, plain))!.dps,
      6,
    );
    // the numbers of docs/research.md, "Combat scenario" (before: the version without the scenario)
    const dps = async (mods: [string, string][]) =>
      Math.round((await simOfBuild(g, build(mods)))!.dps);
    expect(await dps([])).toBe(1660);
    expect(await dps([["shoes", SLOW_AND_STEADY]])).toBe(2372); // before 2252: HP > 90 % at full HP; 2367 with the sub-attribute Reload Efficiency +9 %, 2372 with the reload of the template
    expect(await dps([["bottoms", DOWNSTAR_BOTTOMS]])).toBe(1906); // before 1906: height 0 m
    expect(await dps([["gloves", AERO_GLOVES]])).toBe(2014); // before 2097: the aerial extra at 100 %
    expect(
      await dps([
        ["helmet", LUNAR_HELMET],
        ["shoes", SLOW_AND_STEADY],
      ]),
    ).toBe(2356); // before 2808; 2237 before Reload Efficiency (sub-attribute +9 %), 2352 before the reload of the template
    expect(await dps([[ffMod().slot, ffMod().code]])).toBe(1849); // before 2019: weakspot hits counted; 1755 before Reload Efficiency (sub-attribute +9 %), 1845 before the reload of the template
  }, 60_000);
});

describe("Key Gear: one piece at a time", () => {
  /** 2 armor genes with Key Gear options and a mod gene; the scorer loves Key Gear. */
  const SPACE = {
    genes: [
      {
        key: "mod:weapon",
        kind: "mod" as const,
        slot: "weapon" as const,
        size: 2,
      },
      {
        key: "armor:helmet",
        kind: "armor" as const,
        slot: "helmet" as const,
        size: 3,
        sets: [0, 1, 0],
        keys: [true, false, false],
        currentSet: 0,
      },
      {
        key: "armor:top",
        kind: "armor" as const,
        slot: "top" as const,
        size: 3,
        sets: [0, 1, 0],
        keys: [true, false, false],
        currentSet: 0,
      },
    ],
    start: [0, 2, 2],
  };
  const score = (g: number[]) =>
    100 + g[0] + (g[1] === 0 ? 50 : g[1]) + (g[2] === 0 ? 60 : g[2]);

  it("the search never returns two pieces of Key Gear (a scorer that rewards both)", async () => {
    const scorer = { score: async (list: number[][]) => list.map(score) };
    const r = await searchBuilds(SPACE, scorer, { coarse: "sim" });
    for (const x of r.ranked)
      expect(keyCount(SPACE, x.genome)).toBeLessThanOrEqual(1);
    // the best valid build: Key Gear in the top (60 > 50), the helmet without
    expect(r.ranked[0].genome).toEqual([1, 2, 0]);
    // a genome with two is repaired: the kept gene stays, the other gets an option without Key Gear
    expect(fixKeyGear(SPACE, [0, 0, 0], 1)).toEqual([0, 0, 1]);
    expect(meetsSetRule(SPACE, [0, 0, 0], null)).toBe(false);
  });
});

describe.skipIf(!haveGameData)(
  "Key Gear and shields with the game data",
  () => {
    let g: GameContext;
    beforeAll(async () => {
      g = await loadGameContext(getTable, null, async () => []);
    });
    const GAS_TIGHT = "21011901"; // Gas-tight Helmet, Key Gear
    const FROST_VEST = "22012601"; // Frost Tactical Vest, Key Gear

    it("Key Gear in the data: equip_origin_data.suit_type 3, parts without a set and with a key effect", () => {
      const keys = g.armor!.data.parts.filter((p) => p.key);
      expect(keys.length).toBeGreaterThanOrEqual(40);
      expect(keys.every((p) => !p.suit && !!p.skill)).toBe(true);
      expect(g.armor!.data.partById.get(GAS_TIGHT)?.key).toBe(true);
      expect(g.armor!.data.parts.filter((p) => p.suit).some((p) => p.key)).toBe(
        false,
      );
    });

    it("the calculator counts one key effect: a second piece keeps its stats, not its effect, and is marked", async () => {
      const b = defaultBuild();
      b.armor.slots.find((x) => x.slot === "helmet")!.id = GAS_TIGHT;
      b.armor.slots.find((x) => x.slot === "top")!.id = FROST_VEST;
      const { view, result } = computeArmor(g.armor!, b.armor);
      expect(view.inactiveKeys).toEqual([FROST_VEST]);
      const top = view.parts.find((p) => p?.slot === "top")!;
      expect(top.keyInactive).toBe(true);
      expect(top.skill?.effects.length).toBe(0);
      expect(top.stats.length).toBeGreaterThan(0);
      expect(
        view.parts.find((p) => p?.slot === "helmet")!.skill?.effects.length,
      ).toBeGreaterThan(0);
      // its HP still counts
      const one = defaultBuild();
      one.armor.slots.find((x) => x.slot === "helmet")!.id = GAS_TIGHT;
      expect(result.stats["A0200"] ?? 0).toBeGreaterThan(
        computeArmor(g.armor!, one.armor).result.stats["A0200"] ?? 0,
      );
    });

    it("the optimizer: never two pieces of Key Gear, in the best and in the inventory mode", async () => {
      const b = defaultBuild();
      b.weaponId = "13421201";
      b.bonuses.weakspotHitRate = "30";
      // the build itself has two (an older build): the search repairs its start
      b.armor.slots.find((x) => x.slot === "helmet")!.id = GAS_TIGHT;
      b.armor.slots.find((x) => x.slot === "top")!.id = FROST_VEST;
      const best = await OptEngine.create(g, b, {
        ...DEFAULT_OPT_SETTINGS,
        // phase 1: mods and armor (the axes of phase 2 have tests of their own)
        axes: NO_AXES,
        burstTail: 0,
        pins: {
          mods: [...MOD_SLOTS],
          armor: ARMOR_SLOTS.filter(
            (s) => s !== "helmet" && s !== "top" && s !== "shoes",
          ),
        },
      });
      const r = await searchBuilds(best.space, best, {
        coarse: "fast",
        passes: 1,
        finalists: 5,
      });
      for (const x of r.ranked)
        expect(keyCount(best.space, x.genome)).toBeLessThanOrEqual(1);
      const inv: InventoryItem[] = [
        {
          id: "a",
          kind: "armor",
          partId: GAS_TIGHT,
          tier: 5,
          star: 1,
          note: "",
        },
        {
          id: "b",
          kind: "armor",
          partId: FROST_VEST,
          tier: 5,
          star: 1,
          note: "",
        },
        {
          id: "c",
          kind: "armor",
          partId: "24011201",
          tier: 5,
          star: 1,
          note: "",
        }, // Fire Rune Boots, Key Gear
      ];
      const own = await OptEngine.create(
        g,
        b,
        {
          ...DEFAULT_OPT_SETTINGS,
          // phase 1: mods and armor (the axes of phase 2 have tests of their own)
          axes: NO_AXES,
          burstTail: 0,
          itemSource: sourceForAll("inventory"),
          pins: { mods: [...MOD_SLOTS], armor: [] },
        },
        inv,
      );
      const ri = await searchBuilds(own.space, own, { coarse: "sim" });
      expect(ri.ranked.length).toBeGreaterThan(0);
      for (const x of ri.ranked)
        expect(keyCount(own.space, x.genome)).toBeLessThanOrEqual(1);
    }, 120_000);

    it("shield: Crescent grows with the scenario's shield (a level per 4 % of max HP, full at 40 %)", async () => {
      const r = await g.keywords!.ev.evaluate(582105000, 5);
      const e = r.effects.find((x) =>
        x.conditions.some((c) => c.id === "shieldStacks"),
      )!;
      expect(e.conditions).toContainEqual({ id: "shieldStacks", value: 4 });
      const at = (shield: number) =>
        effectValue(
          e,
          { on: true, stacks: e.maxStacks, uptime: 1 },
          sc({ shield }),
        );
      expect(at(0)).toBeCloseTo(0.04);
      expect(at(20)).toBeCloseTo(0.07);
      expect(at(40)).toBeCloseTo(0.1);
      expect(at(90)).toBeCloseTo(0.1);
      // "while you have a shield" (attr_value_checker sum_field > 0): off at 0 %, on with a shield
      const has = effect([{ id: "shield", value: 0, op: 2, abs: true }]);
      expect(effectValue(has, ON, sc({ shield: 0 }))).toBe(0);
      expect(effectValue(has, ON, sc({ shield: 10 }))).toBeCloseTo(0.1);
      const above30 = effect([{ id: "shield", value: 30, op: 2 }]);
      expect(effectValue(above30, ON, sc({ shield: 20 }))).toBe(0);
      expect(effectValue(above30, ON, sc({ shield: 40 }))).toBeCloseTo(0.1);
    });

    it("shield in the simulation: the Crescent rows are set by the scenario with its stacks", async () => {
      const crescent = g.mods!.data.mods.find((m) =>
        modDetails(g.mods!.data, m, 17, false).subs.some(
          (x) => x?.buffId === 582105000,
        ),
      )!;
      const run = async (shield: string) => {
        const b = defaultBuild();
        b.weaponId = "13421201";
        b.mods.find((m) => m.slot === crescent.slot)!.code = crescent.code;
        b.scenario.shield = shield;
        return (await simOfBuild(g, b))!;
      };
      const none = await run("0");
      const full = await run("40");
      const rows = Object.entries(full.effectInfo).filter(
        ([, x]) => x.mode === "scenario" && x.stacks !== undefined,
      );
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every(([, x]) => x.stacks === 10)).toBe(true);
      expect(full.dps).toBeGreaterThan(none.dps);
    });
  },
);
