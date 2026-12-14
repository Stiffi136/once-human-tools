/**
 * Checks of a weapon trait's buff (buff_checker on passive_skill_data.buff_id of a weapon's
 * fixed_skill_code): only the weapons with that trait give the buff, so with another weapon in
 * hand such an effect is off (no assumption). Glide Pants: Fire Rate +300 % after a sidestep, only
 * with the bow traits. The second part needs gamefiles/. See docs/research.md, "Combat scenario".
 */
import { beforeAll, describe, expect, it } from "vitest";
import {
  BuffEvaluator,
  effectValue,
  type AttrEffect,
  type Condition,
} from "../src/lib/buff-effects";
import { defaultBuild, type BuildData } from "../src/lib/builds";
import {
  DEFAULT_SCENARIO,
  scenarioDecides,
  scenarioRule,
  traitBuffsOf,
  type Scenario,
} from "../src/lib/scenario";
import { MOD_SLOTS } from "../src/lib/mods";
import { ARMOR_SLOTS } from "../src/lib/armor";
import { loadGameContext } from "../src/components/calculator/calc-engine";
import type { GameContext } from "../src/components/calculator/build-calc";
import { simOfBuild } from "../src/components/calculator/sim-calc";
import { OptEngine } from "../src/components/calculator/optimizer-engine";
import { DEFAULT_OPT_SETTINGS, searchBuilds } from "../src/lib/optimizer";
import { getTable, haveGameData } from "./game-tables";

const BOW_TRAITS = [354702000, 347412000];
const sc = (s: Partial<Scenario>): Scenario => ({ ...DEFAULT_SCENARIO, ...s });
const effect = (conditions: Condition[], value = 3): AttrEffect => ({
  attr: "weapon_rpm_add_rate",
  bucket: "fireRate",
  value,
  perStack: 0,
  maxStacks: 0,
  duration: 3,
  conditions,
  target: "self",
});
const ON = { on: true, stacks: 0, uptime: 1 };

describe("weapon trait rules", () => {
  it("held: neutral; another weapon: off and decided; unknown weapon: an assumption as before", () => {
    const trait: Condition = { id: "weaponTrait", traits: BOW_TRAITS };
    const e = effect([{ id: "skill_checker" }, trait]);
    // a bow in hand: the sidestep stays an assumption with the user's uptime
    expect(scenarioRule(e, sc({ traits: [347412000] }))).toEqual({
      share: 1,
      decided: false,
    });
    expect(
      effectValue(e, { ...ON, uptime: 0.5 }, sc({ traits: [347412000] })),
    ).toBeCloseTo(1.5);
    // another weapon: off, whatever the uptime
    expect(effectValue(e, ON, sc({ traits: [354607000] }))).toBe(0);
    expect(scenarioDecides(e, sc({ traits: [] }))).toBe(true);
    // the weapon is not known: no rule of the scenario for it
    expect(scenarioRule(effect([trait]), sc({}))).toBeNull();
    // "the trait buff is absent"
    const not = effect([
      { id: "weaponTrait", traits: [347412000], negate: true },
    ]);
    expect(effectValue(not, ON, sc({ traits: [347412000] }))).toBe(0);
    expect(effectValue(not, ON, sc({ traits: [1] }))).toBeCloseTo(3);
    expect(traitBuffsOf({ trait: { buffId: 347412000 } })).toEqual([347412000]);
    expect(traitBuffsOf(null)).toEqual([]);
  });
});

describe.skipIf(!haveGameData)("weapon trait buffs with the game data", () => {
  let g: GameContext;
  beforeAll(async () => {
    g = await loadGameContext(getTable, null, async () => []);
  });
  const FINALE = "13512301"; // SN700 - Finale
  const RECURVE_BOW = "13741201"; // trait buff 347412000
  const GLIDE = "23013201"; // Glide Pants (buff 363004000)
  const build = (weapon: string, glide: boolean): BuildData => {
    const b = defaultBuild();
    b.weaponId = weapon;
    b.bonuses.weakspotHitRate = "30";
    if (glide) b.armor.slots.find((s) => s.slot === "bottoms")!.id = GLIDE;
    return b;
  };
  /** The optimizer with assumptions on and only the bottoms free. */
  const engine = (b: BuildData) =>
    OptEngine.create(g, b, {
      ...DEFAULT_OPT_SETTINGS,
      mode: "sustained",
      assumptions: true,
      pins: {
        mods: [...MOD_SLOTS],
        armor: ARMOR_SLOTS.filter((s) => s !== "bottoms"),
      },
    });
  const rate = async (b: BuildData) => {
    const e = await engine(b);
    return (await e.score([e.currentGenome()], "final"))[0];
  };

  it("the trait buffs come from the weapons (gun_blueprint_attr_data → passive_skill_data)", async () => {
    const traits = await new BuffEvaluator(getTable).traitBuffs();
    expect(traits.get(347412000)).toContain(RECURVE_BOW);
    expect(traits.get(354702000)).toContain("13742201"); // Compound Bow - The Burden of Betrayal
    expect(g.weapons.get(RECURVE_BOW)!.weaponType).toBe(7); // bows share the type of the crossbows
    const r = await new BuffEvaluator(getTable).evaluate(363004000, 1);
    const rpm = r.effects.find((e) => e.attr === "weapon_rpm_add_rate")!;
    expect(rpm.value).toBe(3);
    expect(rpm.conditions).toContainEqual({
      id: "weaponTrait",
      traits: BOW_TRAITS,
    });
  });

  it("Finale with Glide Pants, assumptions on: no fire rate gain; the optimizer does not pick them", async () => {
    // before: 1,197 → 2,450 DPS in the calculator, 2,081 in the optimizer (its best bottoms)
    const plain = (await simOfBuild(g, build(FINALE, false)))!;
    const glide = (await simOfBuild(g, build(FINALE, true)))!;
    expect(glide.dps).toBeCloseTo(plain.dps, 6);
    const info = Object.entries(glide.effectInfo).filter(([k]) =>
      k.startsWith("armor:part:bottoms"),
    );
    expect(info.length).toBeGreaterThan(0);
    expect(info.every(([, x]) => x.mode === "scenario" && x.active === 0)).toBe(
      true,
    );
    expect(await rate(build(FINALE, true))).toBeCloseTo(
      await rate(build(FINALE, false)),
      6,
    );
    const e = await engine(build(FINALE, false));
    const r = await searchBuilds(e.space, e, { coarse: "sim" });
    const i = ARMOR_SLOTS.indexOf("bottoms");
    expect(
      e.space.armor[i][r.ranked[0].genome[MOD_SLOTS.length + i]].id,
    ).not.toBe(GLIDE);
  }, 120_000);

  it("a bow: the effect counts as an assumption (the sidestep), with its uptime", async () => {
    const glide = (await simOfBuild(g, build(RECURVE_BOW, true)))!;
    const plain = (await simOfBuild(g, build(RECURVE_BOW, false)))!;
    const info = Object.entries(glide.effectInfo).filter(([k]) =>
      k.startsWith("armor:part:bottoms"),
    );
    expect(info.some(([, x]) => x.mode === "assumed")).toBe(true);
    expect(glide.dps).toBeGreaterThan(plain.dps * 1.2);
    expect(await rate(build(RECURVE_BOW, true))).toBeGreaterThan(
      await rate(build(RECURVE_BOW, false)),
    );
  }, 60_000);

  it("each weapon's plan counts the effect with its own trait (main and secondary weapon)", async () => {
    const withSecondary = (main: string, second: string, glide: boolean) => {
      const b = build(main, glide);
      b.loadout.secondary.use = true;
      b.loadout.secondary.weaponId = second;
      return b;
    };
    // the Finale in hand: its damage does not change with a bow as the secondary weapon
    const f0 = (await simOfBuild(
      g,
      withSecondary(FINALE, RECURVE_BOW, false),
    ))!;
    const f1 = (await simOfBuild(g, withSecondary(FINALE, RECURVE_BOW, true)))!;
    expect(f1.byWeapon.main).toBeCloseTo(f0.byWeapon.main, 0);
    // the bow in hand gains, also with the Finale as the secondary weapon
    const b0 = (await simOfBuild(
      g,
      withSecondary(RECURVE_BOW, FINALE, false),
    ))!;
    const b1 = (await simOfBuild(g, withSecondary(RECURVE_BOW, FINALE, true)))!;
    expect(b1.byWeapon.main).toBeGreaterThan(b0.byWeapon.main * 1.1);
  }, 60_000);

  it("a set bonus whose tree runs counts once (Bastille Set (1): simulated, not also static)", async () => {
    // before: 1,437 DPS with the bottoms (the +10 % counted in the simulation and in the static values)
    const b = build(FINALE, false);
    b.armor.slots.find((s) => s.slot === "bottoms")!.id = "23001201";
    const v = (await simOfBuild(g, b))!;
    expect(v.effectInfo["armor:set:1012:1:0"]).toMatchObject({
      mode: "simulated",
    });
    const plain = (await simOfBuild(g, build(FINALE, false)))!;
    expect(v.dps / plain.dps).toBeLessThan(1.15);
    expect(v.dps / plain.dps).toBeGreaterThan(1.05);
  });
});
