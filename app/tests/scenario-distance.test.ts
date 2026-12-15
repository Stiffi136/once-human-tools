/**
 * The distance to the target as a value of the combat scenario (lib/scenario.ts): the falloff,
 * the distance effects (NodeDistanceDamage: Wild, Distant Strike), "enemies within n m"
 * (NodeGetAoiEntity: Secluded Strike) and the distance checks of the trees (Precision Load), the
 * automatic distance (the full-damage range of the guns), older builds (bonuses.distance), and the
 * same numbers in the calculator and the build optimizer. The second part needs gamefiles/.
 * See docs/research.md, "Combat scenario".
 */
import { beforeAll, describe, expect, it } from "vitest";
import {
  BuffEvaluator,
  effectValue,
  type AttrEffect,
  type Condition,
} from "../src/lib/buff-effects";
import { defaultBuild, restoreBuild, type BuildData } from "../src/lib/builds";
import {
  autoDistance,
  DEFAULT_SCENARIO,
  distanceShare,
  FALLBACK_DISTANCE,
  isAutoDistance,
  nearbyKind,
  nearbyRule,
  scenarioDecides,
  scenarioOf,
  scenarioRule,
  type Scenario,
} from "../src/lib/scenario";
import { modDetails, MOD_SLOTS } from "../src/lib/mods";
import { ARMOR_SLOTS } from "../src/lib/armor";
import { loadGameContext } from "../src/components/calculator/calc-engine";
import {
  buildAutoDistance,
  evaluateBuild,
  type GameContext,
} from "../src/components/calculator/build-calc";
import { simOfBuild } from "../src/components/calculator/sim-calc";
import { OptEngine } from "../src/components/calculator/optimizer-engine";
import { DEFAULT_OPT_SETTINGS, NO_AXES } from "../src/lib/optimizer";
import {
  analyzeBuff,
  buffKey,
  loadSimProgram,
  TreeRuntime,
} from "../src/lib/sim-tree";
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

/** Wild (level 5): beyond 5 m −0.8 % per metre, at most −8 % at 15 m (op 2: greater). */
const WILD: Condition = {
  id: "distance",
  value: 15,
  from: 5,
  op: 2,
  step: -0.008,
  interval: 1,
  base: 0,
};
/** Distant Strike (level 5): from 20 m +20 %, +1 % per metre up to 40 m (op 0: at least). */
const DISTANT: Condition = {
  id: "distance",
  value: 40,
  from: 20,
  op: 0,
  step: 0.01,
  interval: 1,
  base: 0.2,
};

describe("distance rules", () => {
  it("NodeDistanceDamage: the share of the value at max_distance, whole steps", () => {
    expect(distanceShare(WILD, 0)).toBe(0);
    expect(distanceShare(WILD, 5)).toBe(0);
    expect(distanceShare(WILD, 6)).toBeCloseTo(0.1);
    expect(distanceShare(WILD, 10.5)).toBeCloseTo(0.5);
    expect(distanceShare(WILD, 15)).toBe(1);
    expect(distanceShare(WILD, 80)).toBe(1);
    expect(distanceShare(DISTANT, 19.9)).toBe(0);
    expect(distanceShare(DISTANT, 20)).toBeCloseTo(0.5);
    expect(distanceShare(DISTANT, 30)).toBeCloseTo(0.75);
    expect(distanceShare(DISTANT, 55)).toBe(1);
    // the malus of Wild counts only beyond 5 m, decided by the scenario (no uptime)
    const malus = effect([WILD], -0.08);
    expect(effectValue(malus, ON, sc({ distance: 4 }))).toBeCloseTo(0, 9);
    expect(
      effectValue(malus, { ...ON, uptime: 0 }, sc({ distance: 10 })),
    ).toBeCloseTo(-0.04);
    expect(effectValue(malus, ON, sc({ distance: 30 }))).toBeCloseTo(-0.08);
    expect(scenarioDecides(malus, sc({ distance: 10 }))).toBe(true);
  });

  it("enemies within n m: the target is the enemy; a count check is decided, a count as stacks is not", () => {
    // Secluded Strike: the False branch of "count ≥ 1" = no enemy (camp_type 8) within 7 m
    const none: Condition = {
      id: "nearby",
      value: 7,
      camp: 8,
      op: 0,
      count: 1,
      negate: true,
    };
    expect(nearbyKind(none)).toBe("none");
    expect(nearbyRule(none, 7)).toEqual({ share: 0, decided: true });
    expect(nearbyRule(none, 7.5)).toEqual({ share: 1, decided: true });
    // Head-on Conflict: "count > 0" = an enemy within 7 m
    const any: Condition = { id: "nearby", value: 7, camp: 8, op: 2, count: 0 };
    expect(nearbyKind(any)).toBe("any");
    expect(nearbyRule(any, 3)).toEqual({ share: 1, decided: true });
    expect(nearbyRule(any, 20)).toEqual({ share: 0, decided: true });
    // Heavy Duty: stacks per enemy within 10 m (an assumption, off beyond 10 m)
    const per: Condition = { id: "nearby", value: 10, camp: 8 };
    expect(nearbyKind(per)).toBeNull();
    expect(nearbyRule(per, 10)).toEqual({ share: 1, decided: false });
    expect(nearbyRule(per, 25)).toEqual({ share: 0, decided: false });
    // any unit (camp_type 99: Burning Wrath's enemies with Burn, Snow Panther's sentries): not the
    // scenario's, an assumption as before
    const units = effect([{ id: "nearby", value: 20, camp: 99 }], 0.15);
    expect(scenarioRule(units, sc({ distance: 50 }))).toBeNull();
    const e = effect([none], 0.15);
    expect(effectValue(e, ON, sc({ distance: 30 }))).toBeCloseTo(0.15);
    expect(effectValue(e, ON, sc({ distance: 5 }))).toBe(0);
  });

  it("the automatic distance: the shortest full-damage range of the guns", () => {
    const f = (fullRange: number) => ({
      fullRange,
      minRange: fullRange * 2,
      minFactor: 0.3,
    });
    expect(autoDistance([f(24), f(55)])).toBe(24);
    expect(autoDistance([f(55), null])).toBe(55);
    expect(autoDistance([])).toBe(FALLBACK_DISTANCE);
    const auto = { ...defaultBuild().scenario };
    expect(isAutoDistance(auto)).toBe(true);
    expect(scenarioOf(auto, 24).distance).toBe(24);
    expect(scenarioOf({ ...auto, distance: "12,5" }, 24).distance).toBe(12.5);
    expect(isAutoDistance({ ...auto, distance: "12" })).toBe(false);
  });

  it("older builds: the distance of the falloff (bonuses.distance) becomes the scenario's", () => {
    const old = JSON.parse(JSON.stringify(defaultBuild()));
    delete old.scenario;
    old.bonuses.distance = "30";
    expect(restoreBuild(old).scenario.distance).toBe("30");
    old.bonuses.distance = "";
    expect(restoreBuild(old).scenario.distance).toBe("");
    // a scenario with its own distance keeps it
    old.scenario = { ...defaultBuild().scenario, distance: "12" };
    old.bonuses.distance = "30";
    expect(restoreBuild(old).scenario.distance).toBe("12");
  });
});

describe.skipIf(!haveGameData)("distance with the game data", () => {
  let g: GameContext;
  beforeAll(async () => {
    g = await loadGameContext(getTable, null, async () => []);
    // the numbers here are without the ammunition (Copper, as before it): see tests/ammo.test.ts
    g.ammo = null;
  });
  const PIONEER = "13421201"; // KAM - Pioneer: full damage up to 24 m
  const M82A1 = "13531101"; // full damage up to 55 m
  const modOf = (pred: (d: ReturnType<typeof modDetails>) => boolean) =>
    g.mods!.data.mods.find((m) =>
      pred(modDetails(g.mods!.data, m, 17, false)),
    )!;
  const wild = () => modOf((d) => d.subs.some((s) => s?.buffId === 582401000));
  const distant = () => modOf((d) => d.core?.buffId === 589317000);
  const secluded = () => modOf((d) => d.core?.buffId === 589415000);
  const build = (
    mods: { slot: string; code: string }[],
    distance: string,
    weapon = PIONEER,
  ): BuildData => {
    const b = defaultBuild();
    b.weaponId = weapon;
    b.bonuses.weakspotHitRate = "30";
    b.scenario.distance = distance;
    for (const m of mods) b.mods.find((x) => x.slot === m.slot)!.code = m.code;
    return b;
  };
  /** The optimizer's rating of the build itself (every slot pinned). */
  const rate = async (b: BuildData, assumptions = false) => {
    const e = await OptEngine.create(g, b, {
      ...DEFAULT_OPT_SETTINGS,
      // phase 1: mods and armor (the axes of phase 2 have tests of their own)
      axes: NO_AXES,
      burstTail: 0,
      mode: "sustained",
      assumptions,
      pins: { mods: [...MOD_SLOTS], armor: [...ARMOR_SLOTS] },
    });
    return (await e.score([e.currentGenome()], "final"))[0];
  };

  it("the conditions of the trees: Wild, Distant Strike, Secluded Strike", async () => {
    const ev = new BuffEvaluator(getTable);
    const w = await ev.evaluate(582401000, 5);
    expect(w.effects.map((e) => e.value)).toEqual([0.12, -0.08]);
    expect(w.effects[1].conditions).toEqual([WILD]);
    const d = await ev.evaluate(589317000, 5);
    expect(d.effects[0].value).toBeCloseTo(0.4);
    expect(d.effects[0].conditions).toEqual([DISTANT]);
    const s = await ev.evaluate(589415000, 5);
    expect(s.effects.length).toBe(2);
    for (const e of s.effects)
      expect(e.conditions).toEqual([
        { id: "nearby", value: 7, camp: 8, op: 0, count: 1, negate: true },
      ]);
  });

  it("the Wild malus counts beyond 5 m, the same in the calculator and in the optimizer", async () => {
    const m = wild();
    const at = (d: string) => build([m], d);
    const plain = async (d: string) => (await simOfBuild(g, build([], d)))!.dps;
    const gain = async (d: string) =>
      (await simOfBuild(g, at(d)))!.dps / (await plain(d));
    const close = await gain("5");
    const mid = await gain("10");
    const far = await gain("20");
    expect(close).toBeGreaterThan(mid);
    expect(mid).toBeGreaterThan(far);
    expect(await gain("30")).toBeCloseTo(far, 6);
    // the Weapon DMG of the sub-attribute: +12 % at 5 m, +8 % at 10 m, +4 % from 15 m
    const eff = async (d: string) =>
      (await evaluateBuild(g, at(d)))!.numbers.eff.weaponDmg;
    const base = (await evaluateBuild(g, build([], "5")))!.numbers.eff
      .weaponDmg;
    expect((await eff("5")) - base).toBeCloseTo(0.12, 6);
    expect((await eff("10")) - base).toBeCloseTo(0.08, 6);
    expect((await eff("15")) - base).toBeCloseTo(0.04, 6);
    for (const d of ["5", "10", "20"]) {
      const calc = (await simOfBuild(g, at(d)))!.dps;
      expect(await rate(at(d))).toBeCloseTo(calc, 6);
    }
  }, 60_000);

  it("calculator and optimizer give the same number for the same build (assumptions off and on)", async () => {
    // before: KAM - Pioneer + a Wild top 1,788 DPS in the calculator, 1,945 in the optimizer
    for (const d of ["", "5", "25", "45"])
      for (const mods of [
        [wild()],
        [distant()],
        [secluded()],
        [wild(), distant()],
      ]) {
        const b = build(mods, d);
        const calc = (await simOfBuild(g, b))!.dps;
        expect(await rate(b, false)).toBeCloseTo(calc, 6);
        expect(await rate(b, true)).toBeCloseTo(calc, 6);
      }
  }, 120_000);

  it("the automatic distance keeps the numbers of older builds without a distance", async () => {
    expect(buildAutoDistance(g, build([], "", PIONEER))).toBe(24);
    expect(buildAutoDistance(g, build([], "", M82A1))).toBe(55);
    // a secondary gun in use with a shorter full-damage range sets it
    const two = build([], "", M82A1);
    two.loadout.secondary.use = true;
    two.loadout.secondary.weaponId = PIONEER;
    expect(buildAutoDistance(g, two)).toBe(24);
    const dps = async (b: BuildData) =>
      Math.round((await simOfBuild(g, b))!.dps);
    // an older build (falloff distance empty: full damage) = the automatic distance
    const old = JSON.parse(JSON.stringify(build([], "")));
    delete old.scenario;
    old.bonuses.distance = "";
    expect(await dps(restoreBuild(old))).toBe(1660);
    // the documented numbers (docs/research.md, "Combat scenario"): before / after
    expect(await dps(build([wild()], ""))).toBe(1788); // before 1,788 (−8 % at 100 % uptime)
    expect(await dps(build([distant()], ""))).toBe(2117); // before 2,087 (+40 %), now 24 m: +24 % (2,010; 2,113 with its sub-attribute Reload Efficiency +9 %; 2,117 with the reload of the template)
    expect(await dps(build([secluded()], ""))).toBe(2278); // before 2,162 (on at 100 %); 2,273 with its sub-attribute Reload Efficiency +9 %; 2,278 with the reload of the template
    // with a distance of the falloff the old build keeps its falloff
    old.bonuses.distance = "40";
    expect(await dps(restoreBuild(old))).toBe(1230);
  }, 60_000);

  it("Precision Load: the distance check of a hit runs with the scenario's distance", async () => {
    const ev = new BuffEvaluator(getTable);
    const PRECISION_LOAD = 589330000;
    const program = await loadSimProgram(
      ev,
      [{ buffId: PRECISION_LOAD, level: 5 }],
      new Map(),
      () => 0,
    );
    const support = analyzeBuff(program, buffKey(PRECISION_LOAD, 5));
    expect(support.unsupported).not.toContain("NodeCompareVector");
    const refills = (distance: number) => {
      const ammo: number[] = [];
      const rt = new TreeRuntime(program, {
        now: () => 0,
        chance: () => false,
        pick: () => 0,
        attr: (_u, a) => (a === "weapon_magazine_size" ? 8 : 0),
        // the check of the event: ammunition left in the magazine
        property: (name) => (name === "cur_clip_left" ? 4 : undefined),
        addAmmo: (n) => ammo.push(n),
        keywordProc: () => {},
        schedule: () => {},
        weaponType: 5,
        switching: false,
        distance,
      });
      rt.addBuff(rt.def(PRECISION_LOAD, 5)!, "self", "self", 1, -1);
      rt.emit({
        kind: "attack",
        attacker: "self",
        victim: "enemy",
        weak: true,
        crit: false,
        keyword: 0,
        formula: 1,
        damage: 100,
        falloff: 1,
      });
      return ammo.length;
    };
    expect(refills(60)).toBe(1);
    expect(refills(30)).toBe(0);
  });
});
