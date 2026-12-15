/**
 * Combat simulation: the interpreter of the logic trees with small trees made by hand, and the
 * simulation of real weapons (needs gamefiles/, else skipped).
 */
import { describe, expect, it } from "vitest";
import { armorContext } from "../src/components/calculator/armor-view";
import {
  evaluateBuild,
  traitViewOf,
  type GameContext,
} from "../src/components/calculator/build-calc";
import { modContext, slotView } from "../src/components/calculator/mod-view";
import { simPlan, simSettingsOf } from "../src/components/calculator/sim-calc";
import { loadArmor } from "../src/lib/armor";
import { BuffEvaluator } from "../src/lib/buff-effects";
import { defaultBuild, restoreBuild, type BuildData } from "../src/lib/builds";
import {
  computeDamage,
  NO_KEYWORD_BONUSES,
  type DamageInput,
} from "../src/lib/damage";
import { loadKeywords } from "../src/lib/keywords";
import { emptyTotals, loadMods } from "../src/lib/mods";
import {
  analyzeBuff,
  buffKey,
  compare,
  type SimBuffDef,
  type SimNode,
  type SimProgram,
} from "../src/lib/sim-tree";
import {
  DEFAULT_SIM_SETTINGS,
  keywordEventId,
  simulate,
  type SimInput,
  type SimSettings,
} from "../src/lib/simulation";
import { loadWeapons } from "../src/lib/weapons";
import { getTable, haveGameData } from "./game-tables";

// ---------------------------------------------------------------- hand-made trees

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
  nodes: Record<number, N> | null,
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
  tree: nodes
    ? {
        entry: 0,
        nodes: Object.fromEntries(
          Object.entries(nodes).map(([k, v]) => [k, node(v)]),
        ),
      }
    : null,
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

const SHRAPNEL_KW = {
  params: {
    id: "shrapnel" as const,
    kind: "hit" as const,
    element: null,
    base: 0.5,
    stacks: 1,
    count: 1,
    critEnable: false,
    duration: 0,
    tick: 0,
  },
  bonuses: { ...NO_KEYWORD_BONUSES },
  chance: 0,
  usesChanceBonus: false,
};

function input(
  program: SimProgram,
  roots: number[],
  extra: Partial<SimInput> = {},
): SimInput {
  return {
    base: BASE,
    totals: emptyTotals(),
    keywordStatus: 0,
    keywordBuffId: 0,
    trigger: "tree",
    program,
    roots: roots.map((buffId) => ({ buffId, level: 1 })),
    track: [],
    weaponType: 0,
    ...extra,
  };
}

const settings = (s: Partial<SimSettings> = {}): SimSettings => ({
  ...DEFAULT_SIM_SETTINGS,
  ...s,
});

describe("tree interpreter", () => {
  it("compares like the game (GE, LE, GREATER, LESS, EQUAL, NE)", () => {
    expect([0, 1, 2, 3, 4, 5].map((op) => compare(op, 2, 2))).toEqual([
      true,
      true,
      false,
      false,
      true,
      false,
    ]);
    expect(keywordEventId(110100000)).toBe(1001000);
    expect(keywordEventId(110900000)).toBe(1009000);
  });

  it("deals the weapon damage of the average model without trees", () => {
    const r = simulate(
      input({ buffs: {}, attrInit: {} }, []),
      settings({ duration: 30 }),
    );
    const avg = computeDamage(BASE);
    // cycle 1 s + 2 s reload: 10 cycles in 30 s
    expect(r.dps).toBeCloseTo(avg.sustainedDps, 6);
    expect(r.shots).toBe(100);
    // the 10th reload ends at 30 s: after the end
    expect(r.reloads).toBe(9);
  });

  it("adds stacks up to the limit and removes them on reload", () => {
    // trait: every hit +1 stack of buff 2 (max 3); buff 2: Weapon DMG +10 % per stack; reload removes it
    const program: SimProgram = {
      attrInit: {},
      buffs: {
        [buffKey(1, 1)]: buff(1, {
          0: { type: "NodeBuffNone", out: { none_task_out: [1, 3] } },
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
          3: { type: "NodeReloadSucEvent", out: { trigger: [4] } },
          4: {
            type: "NodeDispelBuff",
            params: { dispel_type: 0, dispel_id_list: [2] },
          },
        }),
        [buffKey(2, 1)]: buff(
          2,
          {
            0: { type: "NodeBuffNone", out: { none_task_out: [1] } },
            1: {
              type: "NodeChecker",
              params: {
                trigger_checker: [
                  { type: "buff_stack_checker", params: { op: 0, value: 0 } },
                ],
                trigger_op: 1,
                trigger_once: false,
              },
              out: { trigger: [2] },
            },
            2: {
              type: "NodeChangeAttr",
              params: {
                change_attr: [
                  {
                    attribute: "attack_type_dam_add_rate_remote",
                    value: 0,
                    extra_value: 0.1,
                    value_type: 1,
                  },
                ],
                max_level: 0,
              },
              pins: { extra_level: [3, "utility", "buff_stack"] },
            },
            3: { type: "NodeGetBuffStack" },
          },
          { maxStack: 3 },
        ),
      },
    };
    const r = simulate(
      {
        ...input(program, [1]),
        track: [{ key: buffKey(2, 1), id: 2 }],
        watch: [
          {
            id: "stacks",
            attr: "attack_type_dam_add_rate_remote",
            sources: ["2:2"],
          },
        ],
      },
      settings({ duration: 3 }),
    );
    // stacks that build up and stay until the reload: one lasting activation (uptime), no events
    const st = r.effectStats.stacks;
    expect(st.activations).toBe(1);
    expect(st.eventBound).toBe(false);
    expect(st.active).toBeGreaterThan(0.5);
    expect(st.startStacks).toBe(1);
    // shots 1..10 in the first second: bonus 0, +10 %, +20 %, +30 % … (the hit adds the stack after its damage)
    const avg = computeDamage(BASE).averageShot;
    const first = avg * (1 + 1.1 + 1.2 + 1.3 * 7);
    expect(r.timeline[0].weapon).toBeCloseTo(first, 6);
    expect(Math.max(...r.stacks[0].values)).toBeLessThanOrEqual(3);
    // reload ends at 3 s: during the reload (second 2) the stacks are still there, then gone
    expect(r.stacks[0].values[1]).toBeCloseTo(3, 6);
    expect(analyzeBuff(program, buffKey(1, 1)).unsupported).toEqual([]);
  });

  it("gives the last bullet a bonus (magazine checker) and counts every 3rd hit (blackboard)", () => {
    const program: SimProgram = {
      attrInit: {},
      buffs: {
        [buffKey(1, 1)]: buff(1, {
          0: { type: "NodeBuffNone", out: { none_task_out: [1, 4] } },
          // cur_clip_left < 1 and a shot: Attack +100 % (value_type 2) until the next change of the magazine
          1: {
            type: "NodeChecker",
            params: {
              trigger_checker: [
                {
                  type: "define_property_value_checker",
                  params: { check_property: "cur_clip_left", op: 3, value: 1 },
                },
              ],
              trigger_op: 1,
              trigger_once: false,
              auto_reset_trigger: true,
            },
            out: { trigger: [2] },
          },
          2: {
            type: "NodeChangeAttr",
            params: {
              change_attr: [
                {
                  attribute: "attack",
                  value: 100,
                  extra_value: 0,
                  value_type: 2,
                },
              ],
            },
          },
          // every 3rd hit: a keyword proc
          4: {
            type: "NodeAttackEvent",
            params: { check_args: WEAPON },
            out: { trigger: [5] },
          },
          5: {
            type: "NodeBuffCheckerTask",
            params: {
              condition: [
                {
                  type: "bb_data_checker",
                  params: { key: "n", op: 0, value: 2 },
                },
              ],
              condition_op: 1,
            },
            out: { True: [6, 7], False: [8] },
          },
          6: { type: "NodeCastBuffToTarget", params: { buff_id: 9 } },
          7: {
            type: "NodeBBSaveIntData",
            params: { bb_key: "n" },
            args: { data: 0 },
          },
          8: {
            type: "NodeBBChangeIntData",
            params: { bb_key: "n", operation: 0 },
            args: { data: 1 },
          },
        }),
        [buffKey(9, 1)]: buff(9, null, { keyword: "shrapnel", life: 2 }),
      },
    };
    const r = simulate(
      input(program, [1], {
        base: { ...BASE, keyword: SHRAPNEL_KW },
        keywordBuffId: 9,
        keywordStatus: 312,
        watch: [{ id: "last", attr: "attack", sources: ["1:2"] }],
      }),
      settings({ duration: 9 }),
    );
    const avg = computeDamage(BASE).averageShot;
    // the statistics of the followed effect: 3 activations on the 3 last bullets; the reload ends
    // the bonus (no shot or hit uses it up), so it stays a lasting buff with an uptime
    const last = r.effectStats.last;
    expect(last.activations).toBe(3);
    expect(last.onLastBullet).toBe(3);
    expect(last.lastBullets).toBe(3);
    expect(last.eventBound).toBe(false);
    expect(last.active).toBeGreaterThan(0.5);
    // 3 magazines in 9 s, 30 shots: 3 last bullets with double damage
    expect(r.split.weapon).toBeCloseTo(avg * 33, 6);
    expect(r.procs).toBe(10);
    // keyword hit: Attack × 0.5 (the last bullet's bonus counts for its hit, too)
    expect(r.split.keyword).toBeCloseTo(50 * 9 + 100 * 1, 6);
  });

  it("runs delays and cooldowns", () => {
    const program: SimProgram = {
      attrInit: {},
      buffs: {
        [buffKey(1, 1)]: buff(1, {
          0: { type: "NodeBuffNone", out: { none_task_out: [1] } },
          // a hit with a cooldown of 1 s casts buff 2 after 0.5 s
          1: {
            type: "NodeAttackEvent",
            params: { check_args: WEAPON, cd: 1 },
            out: { trigger: [2] },
          },
          2: {
            type: "NodeBuffDelayTask",
            params: { delay_time: 0.5 },
            out: { time_trigger: [3] },
          },
          3: { type: "NodeCastBuffToTarget", params: { buff_id: 2 } },
        }),
        [buffKey(2, 1)]: buff(
          2,
          {
            0: { type: "NodeBuffNone", out: { none_task_out: [1] } },
            1: {
              type: "NodeChangeAttr",
              params: {
                change_attr: [
                  { attribute: "crit_dam_rate", value: 1, value_type: 1 },
                ],
              },
            },
          },
          { life: 0.25 },
        ),
      },
    };
    const r = simulate(
      {
        ...input(program, [1], { base: { ...BASE, critRate: 1 } }),
        track: [{ key: buffKey(2, 1), id: 2 }],
        watch: [{ id: "short", attr: "crit_dam_rate", sources: ["2:1"] }],
      },
      settings({ duration: 1 }),
    );
    // a buff of 0.25 s is shown by its activation, not by the share of the 0.1 s samples
    expect(r.effectStats.short.activations).toBe(1);
    expect(r.effectStats.short.lifetime).toBeCloseTo(0.25, 6);
    expect(r.effectStats.short.eventBound).toBe(true);
    // hit at 0 s -> buff 2 from 0.5 s to 0.75 s: the shots at 0.5, 0.6, 0.7 crit for +100 %
    const avg = computeDamage({ ...BASE, critRate: 1 }).averageShot;
    expect(r.split.weapon).toBeCloseTo(avg * 7 + avg * 2 * 3, 6);
    // samples every 0.1 s: 2 or 3 of 10 see the buff (0.25 s)
    expect(r.stacks[0].values[0]).toBeGreaterThan(0.15);
    expect(r.stacks[0].values[0]).toBeLessThan(0.35);
  });

  it("is reproducible and spreads in the random mode", () => {
    const program: SimProgram = {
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
            type: "NodeBuffProbabilityTask",
            params: { probability: 30 },
            out: { process: [3] },
          },
          3: { type: "NodeCastBuffToTarget", params: { buff_id: 9 } },
        }),
        [buffKey(9, 1)]: buff(9, null, { keyword: "shrapnel", life: 2 }),
      },
    };
    const inp = input(program, [1], {
      base: { ...BASE, critRate: 0.5, critDmg: 1, keyword: SHRAPNEL_KW },
      keywordBuffId: 9,
      keywordStatus: 312,
    });
    const exp = simulate(inp, settings({ duration: 60 }));
    // expected mode: 30 % of 200 shots (20 magazines), evenly spread
    expect(exp.shots).toBe(200);
    expect(Math.abs(exp.procs - 60)).toBeLessThanOrEqual(1);
    const a = simulate(
      inp,
      settings({ duration: 60, mode: "random", runs: 40, seed: 5 }),
    );
    const b = simulate(
      inp,
      settings({ duration: 60, mode: "random", runs: 40, seed: 5 }),
    );
    expect(a.dps).toBe(b.dps);
    expect(a.dpsStd).toBeGreaterThan(0);
    expect(a.runs).toBe(40);
    // the mean of the runs is near the expected value (within 3 standard errors)
    expect(Math.abs(a.dps - exp.dps)).toBeLessThan(
      (3 * a.dpsStd) / Math.sqrt(40) + 1,
    );
  });
});

// ---------------------------------------------------------------- real weapons

describe.skipIf(!haveGameData)("simulation of real weapons", () => {
  let g: GameContext;

  it("loads the game data", async () => {
    const ev = new BuffEvaluator(getTable);
    const [weapons, keywords, mods, armor] = await Promise.all([
      loadWeapons(getTable),
      loadKeywords(getTable),
      loadMods(getTable),
      loadArmor(getTable, ev),
    ]);
    g = {
      weapons: new Map(weapons.map((w) => [w.id, w])),
      weaponNames: new Map(),
      traitNames: new Map(),
      keywords: { data: keywords, ev, tr: null },
      mods: modContext(mods, ev, null, keywords),
      armor: armorContext(armor, null),
      getTable,
    };
  });

  const run = async (b: BuildData, s: Partial<SimSettings> = {}) => {
    const w = g.weapons.get(b.weaponId!)!;
    const tv = await traitViewOf(w, g.keywords!, "", getTable);
    const views = await Promise.all(b.mods.map((x) => slotView(g.mods!, x)));
    const avg = (await evaluateBuild(g, b))!.numbers;
    const plan = await simPlan(
      { keywords: g.keywords!, mods: g.mods, getTable },
      w,
      b,
      tv,
      views,
      null,
    );
    const r = simulate(plan.input, { ...simSettingsOf(b), ...s });
    return { w, avg, plan, r };
  };
  const build = (
    weaponId: string,
    patch: (b: BuildData) => void = () => {},
  ) => {
    const b = defaultBuild();
    b.weaponId = weaponId;
    patch(b);
    return b;
  };
  /** Seconds of n full cycles of magazine and reload. */
  const cycles = (avg: { r: { cycleTime: number } }, n: number) =>
    avg.r.cycleTime * n;

  it("Finale B.P.: Reverb stacks, the last bullet and the extra triggers", async () => {
    // every hit on a weakspot: every shot triggers Shrapnel
    const { avg, plan, r } = await run(
      build("13512301", (b) => (b.bonuses.weakspotHitRate = "100")),
    );
    expect(plan.input.trigger).toBe("tree");
    expect(plan.effects.find((e) => e.source === "trait")?.status).toBe(
      "simulated",
    );
    // magazine 5: Shrapnel hits 1 + 2 + 3 + 4 (one more part per Reverb stack) + 25 on the last
    // bullet (Reverb 4: 5 parts × 5 triggers); 6 full magazines in 60 s (cycles of 6.5 s + 3.68 s: no
    // bolt pull after the last round; before 5 magazines and 3 shots)
    expect(r.shots).toBe(30);
    expect(r.procs).toBe(30);
    expect(r.extraHits).toBe(6 * 30);
    const reverb = r.stacks.find((s) => s.key === buffKey(354508010, 1))!;
    expect(reverb.max).toBeLessThanOrEqual(4);
    // the reload removes Reverb: the second after the reload (11.1 s) starts low again
    expect(reverb.values[11]).toBeLessThan(2);
    expect(r.dps).toBeGreaterThan(avg.r.totalSustainedDps);
  });

  it("Finale B.P. with 30 % weakspot hits: sim vs average", async () => {
    const { avg, r } = await run(
      build("13512301", (b) => (b.bonuses.weakspotHitRate = "30")),
    );
    // 40 % on normal hits, always on weakspot hits: 0.3 + 0.7 × 0.4 = 58 % of the shots
    expect(r.procs / r.hits).toBeCloseTo(0.58, 1);
    expect(r.split.extra).toBeGreaterThan(0);
    expect(avg.r.keyword!.chancePerShot).toBeCloseTo(0.4, 6);
  });

  it("Bullet Siphon: Weapon DMG grows as the magazine empties", async () => {
    // KAM - Pioneer (magazine 40) with Bullet Siphon <General> at level 17 (core level 5)
    const b = build("13421201", (x) => (x.mods[0].code = "2400059"));
    const plain = build("13421201");
    const n = 10;
    const a = await run(b);
    const p = await run(plain);
    const dur = cycles(a.avg, n);
    const durPlain = cycles(p.avg, n);
    const withMod = simulate(a.plan.input, {
      ...simSettingsOf(b),
      duration: dur,
    });
    const without = simulate(p.plan.input, {
      ...simSettingsOf(plain),
      duration: durPlain,
    });
    expect(a.plan.effects.find((e) => e.source === "mod")?.status).toBe(
      "simulated",
    );
    // +5 %, and +4 % per 5 missing rounds (up to 20 %). The magazine loses the bullet before
    // the damage: shot k (0-based) has floor((k + 1) / 5) × 4 %
    const m = a.avg.r.magazine;
    let sum = 0;
    for (let k = 0; k < m; k++)
      sum += 0.05 + Math.min(5, Math.floor((k + 1) / 5)) * 0.04;
    // the average model counts all stacks (+25 %); the sub-attributes of the mod stay static
    const w0 = a.avg.eff.weaponDmg - 0.25;
    const expected =
      (a.avg.r.sustainedDps * (1 + w0 + sum / m)) / (1 + w0 + 0.25);
    expect(withMod.split.weapon / dur / expected).toBeCloseTo(1, 3);
    expect(without.split.weapon / durPlain / p.avg.r.sustainedDps).toBeCloseTo(
      1,
      2,
    );
  });

  it("Pyroclasm Starter (Burn): matches the average model", async () => {
    const b = build("13234301", (x) => (x.bonuses.psi = "600"));
    const { avg, plan } = await run(b);
    const dur = cycles(avg, 60);
    const r = simulate(plan.input, { ...simSettingsOf(b), duration: dur });
    expect(plan.input.trigger).toBe("tree");
    // weapon: exact over full cycles; Burn: the same stacks rule, a tolerance of 3 %
    expect(r.split.weapon / dur / avg.r.sustainedDps).toBeCloseTo(1, 2);
    expect(
      Math.abs(r.split.dot / dur / avg.r.keyword!.sustainedDps - 1),
    ).toBeLessThan(0.03);
    expect(r.procs / r.hits).toBeCloseTo(0.27, 2);
  });

  it("a weapon without special mechanics matches the average model (KAM - Pioneer)", async () => {
    const b = build("13421201", (x) => (x.bonuses.weakspotHitRate = "20"));
    const { avg, plan } = await run(b);
    const dur = cycles(avg, 30);
    const r = simulate(plan.input, { ...simSettingsOf(b), duration: dur });
    expect(plan.effects.find((e) => e.source === "trait")?.status).toBe(
      "simulated",
    );
    // within 1 %: the expected mode spreads the procs evenly
    expect(Math.abs(r.dps / avg.r.totalSustainedDps - 1)).toBeLessThan(0.01);
    expect(r.split.weapon / dur / avg.r.sustainedDps).toBeCloseTo(1, 2);
  });

  it("is fast enough: 60 s in less than 50 ms", async () => {
    const { plan } = await run(
      build("13512301", (b) => (b.bonuses.weakspotHitRate = "30")),
    );
    simulate(plan.input, settings());
    const t0 = performance.now();
    const r = simulate(plan.input, settings());
    expect(performance.now() - t0).toBeLessThan(50);
    expect(r.ms).toBeLessThan(50);
  });

  it("runs most weapon traits completely", async () => {
    const kw = g.keywords!;
    const map = new Map<number, string>(
      kw.data.list.map((k) => [k.buffId, k.spec.id]),
    );
    const { loadSimProgram } = await import("../src/lib/sim-tree");
    let full = 0;
    let withTree = 0;
    let keywordByTree = 0;
    for (const w of g.weapons.values()) {
      if (!w.trait?.buffId) continue;
      const p = await loadSimProgram(
        kw.ev,
        [{ buffId: w.trait.buffId, level: 1 }],
        map,
        () => 0,
      );
      if (!p.buffs[buffKey(w.trait.buffId, 1)]?.tree) continue;
      withTree++;
      const s = analyzeBuff(p, buffKey(w.trait.buffId, 1));
      if (!s.unsupported.length) full++;
      if (s.castsKeyword) keywordByTree++;
    }
    // game version svn 2464723: 42 of 58 traits completely, 56 trigger their keyword in a tree
    // (before package A of the partial simulation: 27 and 48)
    expect(withTree).toBeGreaterThanOrEqual(50);
    expect(full).toBeGreaterThanOrEqual(40);
    expect(keywordByTree).toBeGreaterThanOrEqual(54);
  });

  it("keeps old builds: the simulation settings get defaults", () => {
    const b = restoreBuild({ weaponId: "13512301" });
    expect("view" in b.sim).toBe(false);
    expect(b.sim.mode).toBe("expected");
    expect(simSettingsOf(b).duration).toBe(60);
  });
});
