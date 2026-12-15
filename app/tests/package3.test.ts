/**
 * Package 3 of the assumptions: effects on a turret (Facilities DMG) are text only, effects that
 * only depend on the weapon type, the Viper Mask, Gravity Tide in the average model, the weapon
 * traits' branches that never run in the fight. Needs gamefiles/ (else skipped).
 */
import { beforeAll, describe, expect, it } from "vitest";
import { loadGameContext } from "../src/components/calculator/calc-engine";
import {
  evaluateBuild,
  type GameContext,
} from "../src/components/calculator/build-calc";
import { simOfBuild } from "../src/components/calculator/sim-calc";
import { computeArmor } from "../src/components/calculator/armor-view";
import { BuffEvaluator } from "../src/lib/buff-effects";
import { airDistStacks } from "../src/lib/scenario";
import { defaultBuild, type BuildData } from "../src/lib/builds";
import { getTable, haveGameData } from "./game-tables";

describe.skipIf(!haveGameData)("package 3 with the game data", () => {
  let g: GameContext;
  const PIONEER = "13421201";
  // Turret Enhancement (General), gloves: core "Facilities DMG +10 %", shiny "+2 %"
  const TURRET = "2400835";

  beforeAll(async () => {
    g = await loadGameContext(getTable, null, async () => []);
  });
  const build = (weapon: string, patch: (b: BuildData) => void = () => {}) => {
    const b = defaultBuild();
    b.weaponId = weapon;
    b.bonuses.weakspotHitRate = "30";
    patch(b);
    return b;
  };

  it("Turret Enhancement: the buff goes on the turret (NodeGetHolderTurretUid), never into the player's damage", async () => {
    const ev = new BuffEvaluator(getTable);
    for (const [id, level] of [
      [589520000, 5],
      [589838000, 1],
    ]) {
      const e = await ev.evaluate(id, level);
      expect(e.kind).toBe("text");
      expect(e.effects.length).toBeGreaterThan(0);
      for (const x of e.effects) {
        expect(x.bucket).toBe("other");
        expect(x.facility).toBe(true);
      }
    }
    // the calculator (static values with every assumption at 100 %) and the simulation: as without
    // the core and shiny effects
    const mod = (on: boolean) => (b: BuildData) => {
      const s = b.mods.find((x) => x.slot === "gloves")!;
      s.code = TURRET;
      s.shiny = true;
      if (!on)
        for (const k of [
          "core:0",
          "core:1",
          "core:2",
          "shiny:0",
          "shiny:1",
          "shiny:2",
        ])
          s.effects[k] = { on: false, stacks: 0, uptime: 1 };
    };
    const on = (await evaluateBuild(g, build(PIONEER, mod(true))))!;
    const off = (await evaluateBuild(g, build(PIONEER, mod(false))))!;
    expect(on.numbers.r.totalSustainedDps).toBeCloseTo(
      off.numbers.r.totalSustainedDps,
      9,
    );
    const v = (await simOfBuild(g, build(PIONEER, mod(true))))!;
    expect(
      Object.keys(v.effectInfo).filter(
        (k) => k.includes(":core:") || k.includes(":shiny:"),
      ),
    ).toEqual([]);
    expect(v.dps).toBeCloseTo(
      (await simOfBuild(g, build(PIONEER, mod(false))))!.dps,
      9,
    );
  });

  it("Heavy Weapon Mastery: the weapon in hand decides (hold_item_check), simulated, the same numbers", async () => {
    const cradle = (on: boolean) => (b: BuildData) => {
      b.cradle.slots[0] = "5002";
      if (!on)
        for (const k of ["cradle:5002:0", "cradle:5002:1"])
          b.cradle.effects[k] = { on: false, stacks: 0, uptime: 1 };
    };
    const v = (await simOfBuild(g, build(PIONEER, cradle(true))))!;
    // "Damage +15 % when wielding assault rifles, shotguns or heavy weapons": KAM - Pioneer is a rifle
    expect(v.effectInfo["cradle:5002:0"]).toMatchObject({
      mode: "simulated",
      active: 1,
    });
    const off = (await simOfBuild(g, build(PIONEER, cradle(false))))!;
    expect(v.dps / off.dps).toBeCloseTo(1.15, 2);
  });

  it("Gravity Tide Set (3) in the average model: the mean stacks of the metres in the air, as the simulation", async () => {
    const set = g.armor!.data.sets.find((x) => x.id === 1036)!;
    const gravity = (air: string) => (b: BuildData) => {
      for (const [slot, id] of Object.entries(set.parts).slice(0, 3))
        b.armor.slots.find((x) => x.slot === slot)!.id = id!;
      b.scenario.airborne = air;
    };
    expect(airDistStacks(0, 5, 5, 12)).toBe(0);
    // 25 %: 0.94 m/s, a stack every 5.3 s and one lost every 5 s; 100 %: 0.75 stacks per second
    // gained, 0.2 lost, 12 after 21.8 s: 9.8 on average over 60 s
    expect(airDistStacks(0.25, 5, 5, 12)).toBeCloseTo(0.9375, 9);
    expect(airDistStacks(1, 5, 5, 12)).toBeCloseTo(9.82, 2);
    for (const air of ["25", "50", "100"]) {
      const e = (await evaluateBuild(g, build(PIONEER, gravity(air))))!;
      const v = (await simOfBuild(g, build(PIONEER, gravity(air))))!;
      expect(e.numbers.r.totalSustainedDps / v.dps).toBeGreaterThan(0.97);
      expect(e.numbers.r.totalSustainedDps / v.dps).toBeLessThan(1.03);
      // the 4-piece bonus ("+15 % above 8 stacks") checks the buff of the 4 pieces: not with 3
      const four = computeArmor(g.armor!, build(PIONEER, gravity(air)).armor)
        .view.sets.flatMap((x) => x.bonuses.flatMap((y) => y.effects))
        .find(
          (x) =>
            x.effect.attr === "attack_type_dam_add_rate_remote" &&
            x.effect.value === 0.15,
        );
      expect(four?.inModel).toBe(false);
      expect(four?.effect.unavailable?.buff).toBe(370164000);
    }
  });

  it("the hit events of a keyword (explosion, Bounce hit, Frost Vortex) run the linked branches of weapon mods", async () => {
    const weaponMod = (code: string) => (b: BuildData) => {
      b.mods.find((x) => x.slot === "weapon")!.code = code;
    };
    for (const [weapon, code, min] of [
      // (each hit event once: the copies of earlier procs do not hear it, see TreeRuntime.emitHit)
      ["13112301", "2400021", 3], // DE.50 - Jaws, Super Charged: "+5 % for 3 s, up to 6"
      ["13311201", "2400006", 1], // KV-SBR - Icy Rain, Cryo Blast: "+4 %, up to 5, 4 s"
      ["13321201", "2400015", 8], // MPS5 - Blue Tiger, Boomerang Bullet: "+2 % chance, up to 10, 5 s"
    ] as const) {
      const v = (await simOfBuild(g, build(weapon, weaponMod(code))))!;
      const info = v.effectInfo["mod:weapon:core:0"];
      expect(info.mode).toBe("simulated");
      expect(info.active).toBeGreaterThan(0.5);
      expect(info.stacks).toBeGreaterThan(min);
    }
  });

  it("Deviation Master: on while the build's combat deviation is out; the highest class bonus against an unset class", async () => {
    const master = (dev: boolean, cls: "any" | "boss") => (b: BuildData) => {
      b.cradle.slots[0] = "4006";
      b.target.enemyClass = cls;
      if (dev)
        b.deviation = { ...b.deviation, id: "99000001", on: true, traits: [] };
    };
    const none = (await simOfBuild(g, build(PIONEER, master(false, "boss"))))!;
    expect(none.effectInfo["cradle:4006:0"]).toMatchObject({
      mode: "simulated",
      active: 0,
    });
    const boss = (await simOfBuild(g, build(PIONEER, master(true, "boss"))))!;
    expect(boss.effectInfo["cradle:4006:0"]).toMatchObject({
      mode: "simulated",
      active: 1,
    });
    // +50 % against bosses, elites and leaders: against the training dummy (class not set) once
    const any = (await simOfBuild(g, build(PIONEER, master(true, "any"))))!;
    expect(any.dps).toBeCloseTo(boss.dps, 6);
    expect(boss.dps / none.dps).toBeCloseTo(1.5, 2);
  });

  it("Viper Mask: its own Unstable Bomber range +50 % gives +25 % coefficient (static), not the cap of +200 %", async () => {
    const e = await new BuffEvaluator(getTable).evaluate(362008000, 1);
    const coef = e.effects.find((x) => x.attr === "skill_dam_base_dam_blast")!;
    expect(coef.value).toBeCloseTo(0.25, 9);
    expect(coef.conditions).toEqual([]);
  });
});
