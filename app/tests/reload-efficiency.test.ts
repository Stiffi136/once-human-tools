/**
 * Reload Efficiency (weapon_reload_time_reduce): the formula of the game, one sum of all sources in
 * the average model and in the simulation, the moment that counts in the fight (the start of the
 * reload), the calibration. The parts with real items need gamefiles/. See docs/research.md,
 * "Reload efficiency".
 */
import { beforeAll, describe, expect, it } from "vitest";
import { loadGameContext } from "../src/components/calculator/calc-engine";
import {
  evaluateBuild,
  type GameContext,
} from "../src/components/calculator/build-calc";
import { simOfBuild } from "../src/components/calculator/sim-calc";
import { defaultBuild, type BuildData } from "../src/lib/builds";
import { choosePrint } from "../src/lib/calibration";
import {
  computeDamage,
  RELOAD_EFF_MAX,
  RELOAD_EFF_MIN,
  reloadTime,
  type DamageInput,
} from "../src/lib/damage";
import { bucketOf, emptyTotals } from "../src/lib/mods";
import {
  buffKey,
  type SimBuffDef,
  type SimNode,
  type SimProgram,
} from "../src/lib/sim-tree";
import {
  DEFAULT_SIM_SETTINGS,
  simulate,
  type SimInput,
} from "../src/lib/simulation";
import { getTable, haveGameData } from "./game-tables";

describe("the formula", () => {
  it("reload time / (1 + Reload Efficiency): the dev blog's +15 % takes 3.634 s to 3.16 s", () => {
    expect(bucketOf("weapon_reload_time_reduce")).toBe("reloadEff");
    expect(reloadTime(3.634, 0.15)).toBeCloseTo(3.16, 2);
    expect(reloadTime(3.6, 0)).toBe(3.6);
    expect(reloadTime(3.6, 1)).toBeCloseTo(1.8, 9); // Glide Pants: +100 % halves it
    // the sources add up (one attribute): +15 % and +10 % = +25 %, not two divisions
    expect(reloadTime(2, 0.15 + 0.1)).toBeCloseTo(1.6, 9);
    // a malus lengthens it (Heavy Style −10 %)
    expect(reloadTime(2, -0.1)).toBeCloseTo(2 / 0.9, 9);
    // the bounds of the attribute (char_property_data min_val −0.9, max_val 10)
    expect(RELOAD_EFF_MIN).toBe(-0.9);
    expect(RELOAD_EFF_MAX).toBe(10);
    expect(reloadTime(2, -5)).toBeCloseTo(2 / 0.1, 9);
    expect(reloadTime(2, 50)).toBeCloseTo(2 / 11, 9);
  });

  it("the average model: magazine time + the shorter reload", () => {
    const i: DamageInput = {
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
    const plain = computeDamage(i);
    const fast = computeDamage({ ...i, reloadEff: 0.25 });
    expect(plain.reloadSeconds).toBe(2);
    expect(fast.reloadSeconds).toBeCloseTo(1.6, 9);
    expect(fast.cycleTime).toBeCloseTo(1 + 1.6, 9);
    expect(fast.sustainedDps / plain.sustainedDps).toBeCloseTo(3 / 2.6, 9);
    expect(fast.burstDps).toBe(plain.burstDps);
  });
});

describe.skipIf(!haveGameData)("the formula in the game data", () => {
  it("the reload time of the reload speed (gun_reload_formula_template_data): the dev blog's 3.634 s", async () => {
    // SubCompGunParamsServer._update_reload_loop_time: a·s² + b·s + c with the reload speed s
    // (reload_loop_affix_value × (1 + weapon_reload_speed_add_rate)), then / (1 + Reload Efficiency)
    const t = (await getTable(
      "data/gun_reload_formula_template_data",
    )) as Record<
      string,
      {
        reload_loop_time_a: number;
        reload_loop_time_b: number;
        reload_loop_time_c: number;
      }
    >;
    const sr = t.reload_sr;
    const s = 42; // the snipers SR-? (gun_base_params_data 10520011: reload_loop_affix_value 42)
    const time =
      sr.reload_loop_time_a * s * s +
      sr.reload_loop_time_b * s +
      sr.reload_loop_time_c;
    expect(time).toBeCloseTo(3.634, 3);
    expect(reloadTime(time, 0.15)).toBeCloseTo(3.16, 2);
  });
});

// ---------------------------------------------------------------- the moment of the reload

type N = Partial<SimNode> & { type: string };
const node = (n: N): SimNode => ({
  params: {},
  out: {},
  pins: {},
  args: {},
  ...n,
});
const buff = (
  id: number,
  nodes: Record<number, N>,
  extra: Partial<SimBuffDef> = {},
): SimBuffDef => ({
  key: buffKey(id, 1),
  id,
  level: 1,
  life: 0,
  maxStack: -1,
  multi: 1,
  degradeStack: 0,
  tags: [],
  tree: {
    entry: 0,
    nodes: Object.fromEntries(
      Object.entries(nodes).map(([k, v]) => [k, node(v)]),
    ),
  },
  keyword: null,
  ...extra,
});
const WEAPON = {
  attack_type: [],
  keyword: [312],
  keyword_negate: true,
  formula_attack_type: [2],
};
const BASE: DamageInput = {
  attack: 100,
  pellets: 1,
  rpm: 600, // a shot every 0.1 s: the magazine of 10 lasts 1 s, the reload begins at 1 s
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

/** Root 1: every weapon hit casts buff 2 (life `life` s); buff 2: Reload Efficiency +100 %. */
function hitBuff(life: number): SimProgram {
  return {
    attrInit: {},
    buffs: {
      [buffKey(1, 1)]: buff(1, {
        0: { type: "NodeBuffNone", out: { none_task_out: [1] } },
        1: {
          type: "NodeAttackEvent",
          params: { check_args: WEAPON },
          out: { trigger: [2] },
        },
        2: {
          type: "NodeCastBuffToTarget",
          params: { buff_id: 2 },
          args: { buff_stack: 1 },
        },
      }),
      [buffKey(2, 1)]: buff(
        2,
        {
          0: { type: "NodeBuffNone", out: { none_task_out: [1] } },
          1: {
            type: "NodeChangeAttr",
            params: {
              change_attr: [
                {
                  attribute: "weapon_reload_time_reduce",
                  value: 1,
                  extra_value: 0,
                  value_type: 1,
                },
              ],
              max_level: 0,
            },
          },
        },
        { life },
      ),
    },
  };
}

const run = (program: SimProgram, base: DamageInput = BASE, duration = 30) => {
  const input: SimInput = {
    base,
    totals: emptyTotals(),
    keywordStatus: 0,
    keywordBuffId: 0,
    trigger: "tree",
    program,
    roots: [{ buffId: 1, level: 1 }],
    track: [],
    weaponType: 0,
  };
  return simulate(input, { ...DEFAULT_SIM_SETTINGS, duration });
};

describe("the simulation: the Reload Efficiency at the start of the reload", () => {
  it("a buff that is active when the reload begins halves it", () => {
    // the last hit at 0.9 s: the buff lasts to 1.4 s, the reload begins at 1.0 s
    const r = run(hitBuff(0.5));
    expect(r.reloadSeconds).toBeCloseTo(1, 9);
    // cycles of 1 s + 1 s: 15 magazines in 30 s
    expect(r.shots).toBe(150);
  });

  it("a buff that ends before the reload begins does not count (also not for the reload under way)", () => {
    // the last hit at 0.9 s: the buff ends at 0.95 s, before the interval of the shot is over
    const r = run(hitBuff(0.05));
    expect(r.reloadSeconds).toBeCloseTo(2, 9);
    const none = run({ attrInit: {}, buffs: {} });
    expect(r.dps).toBeCloseTo(none.dps, 9);
    expect(r.shots).toBe(none.shots);
  });

  it("the static Reload Efficiency of the build counts too, in one sum with the trees", () => {
    const r = run(hitBuff(0.5), { ...BASE, reloadEff: 0.25 });
    expect(r.reloadSeconds).toBeCloseTo(2 / 2.25, 9);
    // 10 full cycles of 1 s + 1.6 s
    const s = run(
      { attrInit: {}, buffs: {} },
      { ...BASE, reloadEff: 0.25 },
      26,
    );
    expect(s.reloadSeconds).toBeCloseTo(1.6, 9);
    // the simulation and the average model agree without special mechanics
    expect(s.dps).toBeCloseTo(
      computeDamage({ ...BASE, reloadEff: 0.25 }).sustainedDps,
      6,
    );
  });
});

// ---------------------------------------------------------------- real items

describe.skipIf(!haveGameData)("Reload Efficiency of real items", () => {
  let g: GameContext;
  beforeAll(async () => {
    g = await loadGameContext(getTable, null, async () => []);
  });
  const FINALE = "13512301"; // SN700 - Finale: a sniper rifle, reload 3.682 s (the template; the table: 3.6 s)
  /** The Finale's reload time without Reload Efficiency. */
  const T = () => g.weapons.get(FINALE)!.reloadSeconds;
  const RAPID_SNIPER = "30399160"; // Calibration Blueprint - Rapid Sniper (legendary): Reload Efficiency +15 %
  const GHOST_LINK = 1039; // Ghost Link Set (2): Reload Efficiency +15 %
  const build = (patch: (b: BuildData) => void = () => {}) => {
    const b = defaultBuild();
    b.weaponId = FINALE;
    b.bonuses.weakspotHitRate = "30";
    patch(b);
    return b;
  };
  const ghostLink = (b: BuildData) => {
    const set = g.armor!.data.setById.get(GHOST_LINK)!;
    for (const [slot, id] of Object.entries(set.parts).slice(0, 2))
      b.armor.slots.find((x) => x.slot === slot)!.id = id!;
  };
  const rapid = (b: BuildData) =>
    choosePrint(b.calib, g.calibration!.data.byId.get(RAPID_SNIPER)!);

  it("a set bonus shortens the reload in the calculator and in the simulation", async () => {
    expect(T()).toBeCloseTo(3.682, 9);
    const plain = (await evaluateBuild(g, build()))!;
    const set = (await evaluateBuild(g, build(ghostLink)))!;
    expect(plain.numbers.r.reloadSeconds).toBeCloseTo(T(), 9);
    expect(set.numbers.input.reloadEff).toBeCloseTo(0.15, 9);
    expect(set.numbers.r.reloadSeconds).toBeCloseTo(T() / 1.15, 9);
    const s0 = (await simOfBuild(g, build()))!;
    const s1 = (await simOfBuild(g, build(ghostLink)))!;
    expect(s0.reloadSeconds).toBeCloseTo(T(), 9);
    expect(s1.reloadSeconds).toBeCloseTo(T() / 1.15, 9);
    expect(s1.shots).toBeGreaterThan(s0.shots);
    expect(s1.dps).toBeGreaterThan(s0.dps * 1.03); // 1,535 vs 1,470 DPS
  }, 60_000);

  it("Rapid Shot Style: +15 % in the calculator and in the simulation, one sum with a set", async () => {
    const c = (await evaluateBuild(g, build(rapid)))!;
    expect(c.numbers.input.reloadEff).toBeCloseTo(0.15, 9);
    expect(c.numbers.r.reloadSeconds).toBeCloseTo(T() / 1.15, 9);
    const s = (await simOfBuild(g, build(rapid)))!;
    expect(s.reloadSeconds).toBeCloseTo(T() / 1.15, 9);
    // with the Ghost Link Set: +30 % (not / 1.15 / 1.15)
    const both = (b: BuildData) => {
      rapid(b);
      ghostLink(b);
    };
    const cb = (await evaluateBuild(g, build(both)))!;
    expect(cb.numbers.r.reloadSeconds).toBeCloseTo(T() / 1.3, 9);
    const sb = (await simOfBuild(g, build(both)))!;
    expect(sb.reloadSeconds).toBeCloseTo(T() / 1.3, 9);
  }, 60_000);

  it("the secondary weapon: its own calibration, the build's sum", async () => {
    const b = build(ghostLink);
    b.loadout.secondary.use = true;
    b.loadout.secondary.weaponId = FINALE;
    rapid(b);
    // the main weapon has the calibration, the secondary one not: its reloads take T() / 1.15
    const s = (await simOfBuild(g, b))!;
    expect(s.reloadSeconds).toBeGreaterThan(T() / 1.3 - 1e-9);
    expect(s.reloadSeconds).toBeLessThan(T() / 1.15 + 1e-9);
  }, 60_000);
});
