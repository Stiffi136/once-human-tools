/**
 * The hit rate of the combat scenario: misses deal no damage and trigger no effect "on hit", the
 * effects "after a miss" run (Frugal Style: a round back into the magazine, Attack on the next hit).
 * Older builds take their simulation's hit rate along. See docs/research.md, "Hit rate".
 */
import { beforeAll, describe, expect, it } from "vitest";
import { effectValue, type AttrEffect } from "../src/lib/buff-effects";
import { defaultBuild, restoreBuild, type BuildData } from "../src/lib/builds";
import { computeDamage, type DamageInput } from "../src/lib/damage";
import { DEFAULT_SCENARIO, scenarioOf } from "../src/lib/scenario";
import { MOD_SLOTS } from "../src/lib/mods";
import { ARMOR_SLOTS } from "../src/lib/armor";
import { loadGameContext } from "../src/components/calculator/calc-engine";
import {
  evaluateBuild,
  type GameContext,
} from "../src/components/calculator/build-calc";
import { simOfBuild } from "../src/components/calculator/sim-calc";
import { OptEngine } from "../src/components/calculator/optimizer-engine";
import { DEFAULT_OPT_SETTINGS } from "../src/lib/optimizer";
import { getTable, haveGameData, treeKeys } from "./game-tables";

describe("hit rate: rules", () => {
  it("after a miss: the share of the misses; older builds take sim.hitRate along", () => {
    const frugal: AttrEffect = {
      attr: "attack",
      bucket: "attackPct",
      value: 0.15,
      perStack: 0,
      maxStacks: 0,
      duration: 0,
      conditions: [{ id: "miss" }],
      target: "self",
    };
    const on = { on: true, stacks: 0, uptime: 1 };
    expect(effectValue(frugal, on, DEFAULT_SCENARIO)).toBe(0);
    expect(
      effectValue(frugal, on, { ...DEFAULT_SCENARIO, hitRate: 0.8 }),
    ).toBeCloseTo(0.03);
    const old = restoreBuild({ sim: { duration: "60", hitRate: "80" } });
    expect(old.scenario.hitRate).toBe("80");
    expect(scenarioOf(old.scenario).hitRate).toBeCloseTo(0.8);
    expect(restoreBuild({}).scenario.hitRate).toBe("100");
  });

  it("the average model: a miss deals no damage", () => {
    const base: DamageInput = {
      attack: 100,
      pellets: 1,
      rpm: 600,
      magazine: 30,
      reloadSeconds: 2,
      critRate: 0.1,
      critDmg: 0.5,
      weakspotDmg: 0.5,
      weaponDmg: 0,
      enemyDmg: 0,
      vulnerability: 0,
      weakspotHitRate: 0.3,
    };
    const all = computeDamage(base);
    const most = computeDamage({ ...base, hitRate: 0.8 });
    expect(most.sustainedDps).toBeCloseTo(all.sustainedDps * 0.8, 6);
    // the damage of a hit stays (the weakspot share is a share of the hits)
    expect(most.averageHit).toBeCloseTo(all.averageHit, 9);
  });
});

describe.skipIf(!haveGameData)("hit rate with the game data", () => {
  let g: GameContext;
  beforeAll(async () => {
    g = await loadGameContext(getTable, null, async () =>
      treeKeys("behavior_sco_me"),
    );
  });
  const PISTOL = "13111301"; // DE.50 - Wildfire
  const FRUGAL = "30399114"; // Calibration Blueprint - Frugal Pistol (Frugal Style, Attack +15 %)
  const build = (hit: string, patch: (b: BuildData) => void = () => {}) => {
    const b = defaultBuild();
    b.weaponId = PISTOL;
    b.bonuses.weakspotHitRate = "30";
    b.scenario.hitRate = hit;
    patch(b);
    return b;
  };
  const frugal = (b: BuildData) => (b.calib = { ...b.calib, print: FRUGAL });
  const frugalOff = (b: BuildData) => {
    frugal(b);
    b.calib.effects["calib:0"] = { on: false, stacks: 0, uptime: 1 };
  };

  it("100 % hits: Frugal Style does nothing (in the simulation and the average model)", async () => {
    const on = (await simOfBuild(g, build("100", frugal)))!;
    const off = (await simOfBuild(g, build("100", frugalOff)))!;
    expect(on.effectInfo["calib:0"].mode).toBe("simulated");
    expect(on.effectInfo["calib:0"].active).toBe(0);
    expect(on.dps).toBeCloseTo(off.dps, 6);
    expect(
      (await evaluateBuild(g, build("100", frugal)))!.numbers.r
        .totalSustainedDps,
    ).toBeCloseTo(
      (await evaluateBuild(g, build("100", frugalOff)))!.numbers.r
        .totalSustainedDps,
      6,
    );
  });

  it("80 % hits: less damage; Frugal Style gives a round back and Attack to the next hit", async () => {
    const all = (await simOfBuild(g, build("100")))!;
    const most = (await simOfBuild(g, build("80")))!;
    expect(most.hits / most.shots).toBeCloseTo(0.8, 1);
    expect(most.dps).toBeLessThan(all.dps * 0.85);
    expect(
      (await evaluateBuild(g, build("80")))!.numbers.r.totalSustainedDps,
    ).toBeLessThan(
      (await evaluateBuild(g, build("100")))!.numbers.r.totalSustainedDps *
        0.85,
    );
    const on = (await simOfBuild(g, build("80", frugal)))!;
    const off = (await simOfBuild(g, build("80", frugalOff)))!;
    // a round back after each miss: more shots in the same time (fewer reloads)
    expect(on.shots).toBeGreaterThan(off.shots);
    // Attack +15 % on the hit after a miss: active for a part of the fight
    expect(on.effectInfo["calib:0"].active!).toBeGreaterThan(0);
    expect(on.dps).toBeGreaterThan(off.dps);
  });

  it("the optimizer: rates Frugal Style as the calculator, at 100 % without its Attack", async () => {
    const rate = async (b: BuildData, level: "fast" | "final") => {
      const e = await OptEngine.create(g, b, {
        ...DEFAULT_OPT_SETTINGS,
        assumptions: false,
        pins: { mods: [...MOD_SLOTS], armor: [...ARMOR_SLOTS] },
      });
      return (await e.score([e.currentGenome()], level))[0];
    };
    for (const hit of ["100", "80"])
      expect(await rate(build(hit, frugal), "final")).toBeCloseTo(
        (await simOfBuild(g, build(hit, frugal)))!.dps,
        0,
      );
    expect(await rate(build("100", frugal), "fast")).toBeCloseTo(
      await rate(build("100", frugalOff), "fast"),
      6,
    );
  }, 60_000);
});
