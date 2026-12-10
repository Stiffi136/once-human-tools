/**
 * Simulated effects and assumptions: which effects the simulation decides itself, and how the
 * uptime of an assumption and the switch of an effect reach the simulated DPS. Courses of
 * effects over time (Weapon Symphony). Needs gamefiles/, else skipped.
 */
import { describe, expect, it } from "vitest";
import {
  traitViewOf,
  type GameContext,
} from "../src/components/calculator/build-calc";
import { modContext, slotView } from "../src/components/calculator/mod-view";
import {
  modEffectKey,
  runPlan,
  simPlan,
  simSettingsOf,
} from "../src/components/calculator/sim-calc";
import {
  courseSummary,
  effectRows,
} from "../src/components/calculator/effect-rows";
import {
  BuffEvaluator,
  foldCourses,
  type AttrEffect,
} from "../src/lib/buff-effects";
import { defaultBuild, type BuildData } from "../src/lib/builds";
import { loadKeywords } from "../src/lib/keywords";
import { loadMods } from "../src/lib/mods";
import { simulate } from "../src/lib/simulation";
import { loadWeapons } from "../src/lib/weapons";
import { getTable, haveGameData } from "./game-tables";

describe("courses of effects", () => {
  it("folds later changes against the start value into one effect", () => {
    const base = {
      attr: "attack_type_dam_add_rate_remote",
      bucket: "weaponDmg" as const,
      perStack: 0,
      maxStacks: 0,
      duration: 0,
      conditions: [{ id: "state", value: 45 }],
      target: "self" as const,
    };
    const list = foldCourses([
      { ...base, value: 0.25, source: "9:1", at: 0 },
      { ...base, value: -0.025, source: "9:2", at: 1 },
      { ...base, value: -0.025, source: "9:3", at: 2 },
      // another buff: not part of the course
      { ...base, value: -0.025, source: "8:3", at: 2 },
    ]);
    expect(list).toHaveLength(2);
    expect(list[0].course).toEqual([
      { at: 1, delta: -0.025 },
      { at: 2, delta: -0.025 },
    ]);
    expect(list[0].sources).toEqual(["9:1", "9:2", "9:3"]);
    expect(list[0].group).toBe("9@1,2");
  });
});

describe("rows of effects", () => {
  const e = (x: Partial<AttrEffect>): AttrEffect => ({
    attr: "attack_type_dam_add_rate_remote",
    bucket: "weaponDmg",
    value: 0.08,
    perStack: 0,
    maxStacks: 0,
    duration: 0,
    conditions: [],
    target: "self",
    ...x,
  });

  it("marks an effect that adds its value again under one more condition", () => {
    // Starfall Cowhide: +8 % with stamina >= 120, doubled while airborne
    const rows = effectRows(
      [
        e({ conditions: [{ id: "attribute" }] }),
        e({
          conditions: [{ id: "attribute" }, { id: "state", value: 40 }],
        }),
      ],
      (x) => x,
    );
    expect(rows.map((r) => r.extra)).toEqual([false, true]);
  });

  it("puts the effects of one course into one row and sums up the course", () => {
    const course = [1, 2, 3].map((at) => ({ at, delta: -0.01 }));
    const rows = effectRows(
      [
        e({
          attr: "weapon_rpm_add_rate",
          bucket: "fireRate",
          value: 0.1,
          course,
          group: "g",
        }),
        e({
          value: 0.25,
          course: course.map((s) => ({ ...s, delta: -0.025 })),
          group: "g",
        }),
      ],
      (x) => x,
    );
    expect(rows).toHaveLength(1);
    const c = courseSummary(rows[0].items)!;
    expect(c.kind).toBe("steps");
    expect(c.seconds).toBe(1);
    expect(c.count).toBe(3);
    expect(c.finals[0]).toBeCloseTo(0.07, 9);
    expect(c.finals[1]).toBeCloseTo(0.175, 9);
    // a single step to 0: the effect ends
    expect(
      courseSummary([e({ value: 0.1, course: [{ at: 10, delta: -0.1 }] })])
        ?.kind,
    ).toBe("ends");
  });
});

describe.skipIf(!haveGameData)("simulated effects and assumptions", () => {
  let g: GameContext;
  // KAM - Pioneer: no special mechanics of its own
  const WEAPON = "13421201";
  const WEAPON_SYMPHONY = "2400045"; // core: after a weapon switch
  const FEROCIOUS_CHARGE = "2400070"; // core: after a kill (an assumption)
  const BULLET_SIPHON = "2400059"; // core: magazine (simulated)

  it("loads the game data", async () => {
    const ev = new BuffEvaluator(getTable);
    const [weapons, keywords, mods] = await Promise.all([
      loadWeapons(getTable),
      loadKeywords(getTable),
      loadMods(getTable),
    ]);
    g = {
      weapons: new Map(weapons.map((w) => [w.id, w])),
      weaponNames: new Map(),
      traitNames: new Map(),
      keywords: { data: keywords, ev, tr: null },
      mods: modContext(mods, ev, null, keywords),
      getTable,
    };
  });

  /** Slot of a mod in the build (the mod's own slot). */
  const slot = (b: BuildData) => b.mods.find((x) => x.code) ?? b.mods[0];
  const build = (code: string, patch: (b: BuildData) => void = () => {}) => {
    const b = defaultBuild();
    b.weaponId = WEAPON;
    const s = g.mods!.byCode.get(code)!.slot;
    b.mods.find((x) => x.slot === s)!.code = code;
    patch(b);
    return b;
  };
  const keyOf = (code: string, key: string) =>
    modEffectKey(g.mods!.byCode.get(code)!.slot, key);
  const plan = async (b: BuildData) => {
    const w = g.weapons.get(b.weaponId!)!;
    const tv = await traitViewOf(w, g.keywords!, "", getTable);
    const views = await Promise.all(b.mods.map((x) => slotView(g.mods!, x)));
    return {
      views,
      plan: await simPlan(
        { keywords: g.keywords!, mods: g.mods, getTable },
        w,
        b,
        tv,
        views,
        null,
      ),
    };
  };
  const dps = async (b: BuildData) => {
    const { plan: p } = await plan(b);
    return simulate(p.input, simSettingsOf(b)).dps;
  };
  const set =
    (key: string, s: { on?: boolean; uptime?: number; stacks?: number }) =>
    (b: BuildData) => {
      slot(b).effects[key] = { on: true, stacks: 5, uptime: 1, ...s };
    };

  /** DPS with every effect of the mod switched off (core and sub-attributes). */
  const everythingOff = async (code: string) => {
    const b = build(code);
    const { views } = await plan(b);
    for (const v of views)
      for (const e of v?.entries ?? [])
        for (const x of e.effects) set(x.key, { on: false })(b);
    return dps(b);
  };

  it("the uptime of an assumption changes the simulated DPS in proportion", async () => {
    const base = await dps(
      build(FEROCIOUS_CHARGE, set("core:0", { on: false })),
    );
    const half = await dps(
      build(FEROCIOUS_CHARGE, set("core:0", { uptime: 0.5 })),
    );
    const full = await dps(
      build(FEROCIOUS_CHARGE, set("core:0", { uptime: 1 })),
    );
    const { plan: p } = await plan(build(FEROCIOUS_CHARGE));
    expect(p.modes[keyOf(FEROCIOUS_CHARGE, "core:0")]).toBe("assumed");
    expect(full).toBeGreaterThan(base * 1.05);
    // Weapon DMG is one additive bucket: the gain is linear in the uptime
    expect((half - base) / (full - base)).toBeCloseTo(0.5, 3);
  });

  it("a simulated effect does not use the uptime or the stacks setting", async () => {
    const { plan: p } = await plan(build(BULLET_SIPHON));
    expect(p.modes[keyOf(BULLET_SIPHON, "core:1")]).toBe("simulated");
    const a = await dps(build(BULLET_SIPHON));
    const b = await dps(
      build(BULLET_SIPHON, set("core:1", { uptime: 0.1, stacks: 1 })),
    );
    expect(b).toBe(a);
  });

  it("switching an effect off takes it out of the simulation", async () => {
    const plain = await dps(build(BULLET_SIPHON, (b) => (slot(b).code = null)));
    const on = await dps(build(BULLET_SIPHON));
    const off = await dps(build(BULLET_SIPHON, set("core:1", { on: false })));
    expect(on).toBeGreaterThan(off);
    expect(off).toBeGreaterThan(plain);
    // every effect off: as without the mod (simulated and assumed effects)
    expect(await everythingOff(BULLET_SIPHON)).toBeCloseTo(plain, 6);
    expect(await everythingOff(FEROCIOUS_CHARGE)).toBeCloseTo(plain, 6);
  });

  it("Weapon Symphony: one effect with a course, decayed over time in the simulation", async () => {
    const { views, plan: p } = await plan(build(WEAPON_SYMPHONY));
    const core = views
      .find((v) => v?.code === WEAPON_SYMPHONY)!
      .entries.find((e) => e.key === "core")!;
    // two rows of one group: Fire Rate +10 % and Weapon DMG +25 %, −10 % of the value per second for 6 s
    expect(core.effects).toHaveLength(2);
    const [rpm, dmg] = core.effects;
    expect(rpm.bucket).toBe("fireRate");
    expect(rpm.value).toBeCloseTo(0.1, 6);
    expect(dmg.value).toBeCloseTo(0.25, 6);
    expect(dmg.course?.map((s) => s.at)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(dmg.course?.every((s) => Math.abs(s.delta + 0.025) < 1e-9)).toBe(
      true,
    );
    expect(rpm.group).toBe(dmg.group);
    expect(p.modes[keyOf(WEAPON_SYMPHONY, "core:1")]).toBe("simulated");

    // the weapon switch at the start: 25, 22.5, 20, 17.5, 15, 12.5 % in the first 6 s, then 10 %
    const r = await runPlan(
      p,
      { ...simSettingsOf(build(WEAPON_SYMPHONY)) },
      async (i, s) => simulate(i, s),
    );
    const info = r.effectInfo[keyOf(WEAPON_SYMPHONY, "core:1")];
    expect(info.mode).toBe("simulated");
    expect(info.active).toBeCloseTo(1, 2);
    const expected = (25 + 22.5 + 20 + 17.5 + 15 + 12.5 + 54 * 10) / 100 / 60;
    expect(info.value).toBeCloseTo(expected, 2);
    // the DPS: more than without the mod, less than with +25 % all the time
    const plain = await dps(
      build(WEAPON_SYMPHONY, (b) => (slot(b).code = null)),
    );
    const sim = r.dps;
    expect(sim).toBeGreaterThan(plain * 1.1);
    expect(sim).toBeLessThan(plain * 1.25 * 1.1);
    // switched off: no effect
    const coreOff = await dps(
      build(WEAPON_SYMPHONY, (b) => {
        set("core:0", { on: false })(b);
        set("core:1", { on: false })(b);
      }),
    );
    expect(coreOff).toBeLessThan(sim);
    expect(await everythingOff(WEAPON_SYMPHONY)).toBeCloseTo(plain, 6);
  });
});
