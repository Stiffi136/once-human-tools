/**
 * Checks of other buffs (lib/buff-sources.ts: an effect that needs a buff no build can have is text
 * only), checks of a unit's class against the target section, HP checks of the target
 * (NodeBuffIfTask with NodeCompareFloat), and the Yellow Painted Mask (armor 21012001), whose
 * "Vulnerability +50 %" came from the event buff "Overclock: Power Surge" (320000300). The second
 * part needs gamefiles/. See docs/research.md, "Checks of other buffs".
 */
import { beforeAll, describe, expect, it } from "vitest";
import {
  BuffEvaluator,
  defaultSetting,
  effectValue,
  invertOp,
  targetHpShare,
  type AttrEffect,
  type Condition,
} from "../src/lib/buff-effects";
import { defaultBuild, type BuildData } from "../src/lib/builds";
import {
  DEFAULT_SCENARIO,
  scenarioOf,
  scenarioRule,
  type Scenario,
} from "../src/lib/scenario";
import { loadGameContext } from "../src/components/calculator/calc-engine";
import {
  evaluateBuild,
  type GameContext,
} from "../src/components/calculator/build-calc";
import { computeArmor } from "../src/components/calculator/armor-view";
import { simOfBuild } from "../src/components/calculator/sim-calc";
import { OptEngine } from "../src/components/calculator/optimizer-engine";
import { DEFAULT_OPT_SETTINGS, NO_AXES } from "../src/lib/optimizer";
import { MOD_SLOTS } from "../src/lib/mods";
import { ARMOR_SLOTS } from "../src/lib/armor";
import { getTable, haveGameData, treeKeys } from "./game-tables";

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

describe("class of the target and HP of the target", () => {
  it("a class check: the target section decides; not set: only a check that every enemy class answers alike", () => {
    const bossLeader = effect([{ id: "enemyClass", classes: [5, 3] }]);
    const notPlayer = effect([
      { id: "enemyClass", classes: [0], negate: true },
    ]);
    const player = effect([{ id: "enemyClass", classes: [0] }]);
    // a boss (3) or a leader (5) as the target: on; a normal enemy: off (decided either way)
    expect(scenarioRule(bossLeader, sc({ targetClass: 3 }))).toEqual({
      share: 1,
      decided: true,
    });
    expect(scenarioRule(bossLeader, sc({ targetClass: 1 }))).toEqual({
      share: 0,
      decided: true,
    });
    expect(effectValue(bossLeader, ON, sc({ targetClass: 1 }))).toBe(0);
    // the training dummy (class not set): "boss or leader" stays an assumption with its uptime
    expect(scenarioRule(bossLeader, sc({}))).toBeNull();
    expect(effectValue(bossLeader, { ...ON, uptime: 0.4 }, sc({}))).toBeCloseTo(
      0.04,
    );
    // "not a player" holds for every enemy, "a player" for none
    expect(scenarioRule(notPlayer, sc({}))).toEqual({
      share: 1,
      decided: true,
    });
    expect(scenarioRule(player, sc({}))).toEqual({ share: 0, decided: true });
    // a check on the player itself (the holder): the player is prototype 0
    const self = effect([{ id: "enemyClass", classes: [0], self: true }]);
    expect(scenarioRule(self, sc({ targetClass: 3 }))).toEqual({
      share: 1,
      decided: true,
    });
    // the target section's class goes into the scenario
    expect(scenarioOf(null, 7, undefined, 100, "boss").targetClass).toBe(3);
    expect(scenarioOf(null, 7, undefined, 100, "leader").targetClass).toBe(5);
    expect(scenarioOf(null, 7, undefined, 100, "any").targetClass).toBe(
      undefined,
    );
  });

  it("the target's HP: an assumption whose start uptime is the share of the HP range", () => {
    const below30 = effect([{ id: "targetHp", op: 1, value: 30 }]);
    const above80 = effect([{ id: "targetHp", op: 2, value: 80 }]);
    expect(targetHpShare(below30)).toBeCloseTo(0.3);
    expect(targetHpShare(above80)).toBeCloseTo(0.2);
    expect(targetHpShare(effect([]))).toBeNull();
    expect(defaultSetting(below30).uptime).toBeCloseTo(0.3);
    expect(defaultSetting(effect([{ id: "hit" }])).uptime).toBe(1);
    // not decided by the scenario
    expect(scenarioRule(below30, sc({}))).toBeNull();
    expect(invertOp(1)).toBe(2); // ≤ → >
    expect(invertOp(0)).toBe(3); // ≥ → <
  });

  /** A made-up debuff: a hit on a boss below 30 % HP, behind "buff 777000001 exists". */
  const tables = (checked: number) => {
    const nodes: Record<string, unknown> = {
      "0": {
        effect_params: { type: "NodeBuffNone", params: {} },
        event_action: { none_task_out: [1] },
      },
      "1": {
        effect_params: {
          type: "NodeBuffCheckerTask",
          params: {
            condition: [
              {
                type: "buff_checker",
                params: { buff_id: checked, exist: true },
              },
            ],
            condition_op: 1,
          },
        },
        event_action: { True: [2], False: [10] },
      },
      "2": {
        effect_params: {
          type: "NodeBuffCheckerTask",
          params: {
            condition: [
              {
                type: "unit_prototype_checker",
                params: { target_type: [5, 3], target_negate: false },
              },
            ],
            condition_op: 1,
          },
        },
        event_action: { True: [3] },
        in_data_pin: { target_id: [6, "utility", "holder_uid"] },
      },
      "3": {
        effect_params: { type: "NodeBuffIfTask", params: {} },
        event_action: { True: [9], False: [11] },
        in_data_pin: { Condition: [4, "utility", "result"] },
      },
      "4": {
        effect_params: { type: "NodeCompareFloat", params: { operation: 1 } },
        in_data_pin: { data1: [5, "utility", "result"] },
        in_data_args: { data2: 0.3 },
      },
      "5": {
        effect_params: {
          type: "NodeBBFloatCalculation",
          params: { operation: 3 },
        },
        in_data_pin: {
          data1: [7, "utility", "data"],
          data2: [8, "utility", "data"],
        },
      },
      "6": { effect_params: { type: "NodeGetHolderUid", params: {} } },
      "7": {
        effect_params: {
          type: "NodeGetTargetFloatAttr",
          params: { attr_name: "hp" },
        },
        in_data_pin: { target_id: [6, "utility", "holder_uid"] },
      },
      "8": {
        effect_params: {
          type: "NodeGetTargetFloatAttr",
          params: { attr_name: "max_hp" },
        },
        in_data_pin: { target_id: [6, "utility", "holder_uid"] },
      },
      "9": {
        effect_params: {
          type: "NodeChangeAttr",
          params: {
            change_attr: [{ attribute: "hurt_deepen_rate", value: 0.5 }],
          },
        },
      },
      "10": {
        effect_params: {
          type: "NodeChangeAttr",
          params: {
            change_attr: [{ attribute: "crit_rate", value: 0.05 }],
          },
        },
      },
      "11": {
        effect_params: {
          type: "NodeChangeAttr",
          params: {
            change_attr: [{ attribute: "hurt_deepen_rate", value: 0.1 }],
          },
        },
      },
    };
    return async (key: string) => {
      if (key === "buff/buff_data")
        return {
          "(900000001, 1)": {
            buff_params: { life_time: 3 },
            logic_tree_data: ["t901"],
          },
        };
      if (key === "data/buff_level_data") return {};
      if (key === "tree/t901")
        return { tree_info: { entry_node: 0 }, node_list: nodes };
      throw new Error(`${key} is not in the cache`);
    };
  };

  it("the conditions of the trees: the buff, the class of the holder, the HP check and its False branch", async () => {
    // evaluated as a root, the holder is the player: the class and the HP checks are its own
    const ev = new BuffEvaluator(tables(777000001));
    const r = await ev.evaluate(900000001, 1);
    const byValue = (v: number) =>
      r.effects.find((e) => Math.abs(e.value - v) < 1e-9)!;
    const vuln = byValue(0.5);
    expect(vuln.conditions).toContainEqual({ id: "buff", buffs: [777000001] });
    expect(vuln.conditions).toContainEqual({
      id: "enemyClass",
      classes: [5, 3],
      self: true,
    });
    expect(vuln.conditions).toContainEqual({ id: "hp", op: 1, value: 30 });
    // the False branch of the HP check: HP above 30 %
    expect(byValue(0.1).conditions).toContainEqual({
      id: "hp",
      op: 2,
      value: 30,
    });
    // the False branch of the buff check: the buff must be absent
    expect(byValue(0.05).conditions).toContainEqual({
      id: "buff",
      buffs: [777000001],
      negate: true,
    });
  });
});

describe.skipIf(!haveGameData)(
  "checks of other buffs with the game data",
  () => {
    let g: GameContext;
    beforeAll(async () => {
      g = await loadGameContext(getTable, null, async () =>
        treeKeys("behavior_sco_me"),
      );
      // the numbers here are without the ammunition (Copper, as before it): see tests/ammo.test.ts
      g.ammo = null;
    });
    const ACS12 = "13234301"; // ACS12 - Pyroclasm Starter (the weapon of the finding)
    const PIONEER = "13421201";
    const MASK = "21012001"; // Yellow Painted Mask (helmet slot), buff 361005000
    const build = (
      weapon: string,
      patch: (b: BuildData) => void = () => {},
    ) => {
      const b = defaultBuild();
      b.weaponId = weapon;
      b.bonuses.weakspotHitRate = "30";
      patch(b);
      return b;
    };
    const withMask = (b: BuildData) =>
      (b.armor.slots.find((x) => x.slot === "helmet")!.id = MASK);

    it("the sources: Power Surge is a buff of the builds, Overclock: Power Surge an event buff", async () => {
      const s = (await g.keywords!.ev.sources())!;
      expect(s.complete).toBe(true);
      expect(s.buffs.has(110300000)).toBe(true); // the keyword
      expect(s.buffs.has(361005000)).toBe(true); // the mask
      expect(s.event.has(320000300)).toBe(true); // mod_entry_data (9903, 6)
      expect(s.buffs.has(320000300)).toBe(false);
      // a buff of a deviation's skill (Burn checks it): given by the behaviour trees
      expect(s.buffs.has(550003001)).toBe(true);
    });

    it("the mask without the event buff: no Vulnerability, the effect is text with the event note", async () => {
      const part = g.armor!.data.parts.find((p) => p.id === MASK)!;
      expect(part.skill!.effect.kind).toBe("text");
      const vuln = part.skill!.effect.effects.find(
        (e) => e.attr === "hurt_deepen_rate",
      )!;
      expect(vuln.bucket).toBe("other");
      expect(vuln.unavailable).toEqual({ buff: 320000300, event: true });
      // the conditions read now: a boss or leader below 30 % HP (and the kill of the mask)
      expect(vuln.conditions).toContainEqual({
        id: "enemyClass",
        classes: [5, 3],
      });
      expect(vuln.conditions).toContainEqual({
        id: "targetHp",
        op: 1,
        value: 30,
      });
      for (const cls of ["any", "boss"] as const) {
        const b = build(ACS12, (x) => {
          withMask(x);
          x.target.enemyClass = cls;
        });
        const e = (await evaluateBuild(g, b))!;
        expect(e.numbers.input.vulnerability).toBe(0);
        const view = computeArmor(g.armor!, b.armor).view;
        const skill = view.parts.find((p) => p?.id === MASK)!.skill!;
        expect(skill.effects.every((x) => !x.inModel)).toBe(true);
        const sim = (await simOfBuild(g, b))!;
        expect(
          Object.keys(sim.effectInfo).some((k) => k.startsWith("armor:part")),
        ).toBe(false);
      }
      // the optimizer does not rate the mask with it either (assumptions on, the helmet free)
      const e = await OptEngine.create(g, build(ACS12), {
        ...DEFAULT_OPT_SETTINGS,
        // phase 1: mods and armor (the axes of phase 2 have tests of their own)
        axes: NO_AXES,
        burstTail: 0,
        assumptions: true,
        pins: {
          mods: [...MOD_SLOTS],
          armor: ARMOR_SLOTS.filter((s) => s !== "helmet"),
        },
      });
      const i = e.space.genes.findIndex(
        (x) => x.kind === "armor" && x.slot === "helmet",
      );
      const k = e.space.options[i].findIndex(
        (o) => o.kind === "armor" && o.id === MASK,
      );
      const genome = e.space.genes.map((_, j) => (j === i ? k : -1));
      const [rated] = await e.score([genome], "final");
      const calc = (await simOfBuild(g, e.cleanBuild(genome)))!.dps;
      expect(rated).toBeCloseTo(calc, 0);
    }, 120_000);

    it("event buffs of the keyword trees: their effects are text, also in calibrations and traits", async () => {
      const ev = g.keywords!.ev;
      const surge = await ev.evaluate(110300000, 1);
      const v = surge.effects.find((x) => x.attr === "hurt_deepen_rate")!;
      expect(v.unavailable).toEqual({ buff: 320000300, event: true });
      // Frost Vortex: Overclock: Frost Vortex (320000400)
      const vortex = await ev.evaluate(110400000, 1);
      expect(
        vortex.effects.some((x) => x.unavailable?.buff === 320000400),
      ).toBe(true);
    });

    it('a buff that no source gives: off as text ("not available in the build"); without the sources\' trees only event buffs are decided', async () => {
      // cradle 5012 Chaotic Thoughts (380061100): the Magic Mushroom buffs of fantasy_data
      const chaotic = g.cradle!.data.overrides.find((o) => o.id === "5012")!;
      const marked = chaotic.effect.effects.filter((e) => e.unavailable);
      expect(marked.length).toBeGreaterThan(0);
      expect(
        marked.every((e) => !e.unavailable!.event && e.bucket === "other"),
      ).toBe(true);
      const plain = new BuffEvaluator(getTable);
      const r = await plain.evaluate(380061100, 1);
      expect(r.effects.some((e) => e.unavailable)).toBe(false);
      expect(
        (await plain.evaluate(361005000, 1)).effects[0].unavailable,
      ).toEqual({
        buff: 320000300,
        event: true,
      });
    });

    it('a class check in a weapon trait: "not a player" holds for every target, decided', async () => {
      const r = await g.keywords!.ev.evaluate(354503000, 1); // its weakspot and Attack stacks
      const e = r.effects.find((x) => x.attr === "attack")!;
      expect(e.conditions).toContainEqual({
        id: "enemyClass",
        classes: [0],
        negate: true,
      });
      for (const t of [undefined, 1, 3])
        expect(
          scenarioRule(
            {
              ...e,
              conditions: e.conditions.filter((c) => c.id === "enemyClass"),
            },
            sc(t === undefined ? {} : { targetClass: t }),
          ),
        ).toEqual({ share: 1, decided: true });
    });

    it("older builds without the mask keep their numbers", async () => {
      expect(Math.round((await simOfBuild(g, build(PIONEER)))!.dps)).toBe(1660);
    });
  },
);
