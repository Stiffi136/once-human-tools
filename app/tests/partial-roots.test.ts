/**
 * Package 2 of the assumptions: roots that run in part (unknown nodes and checkers, state that only
 * undecided paths write), a buff cast again counts as added, level variants of a blackboard, the
 * shoot state (StateAction.SHOOT 17), rounds for the other gun, the branches of a keyword's tree
 * behind a check of a weapon mod (Fast Gunner), the debuffs of the deviation's hits. Hand-made trees,
 * and real items with gamefiles/ (else skipped).
 */
import { beforeAll, describe, expect, it } from "vitest";
import { loadGameContext } from "../src/components/calculator/calc-engine";
import type { GameContext } from "../src/components/calculator/build-calc";
import { simOfBuild } from "../src/components/calculator/sim-calc";
import { defaultBuild, type BuildData } from "../src/lib/builds";
import { type DamageInput } from "../src/lib/damage";
import { emptyTotals } from "../src/lib/mods";
import type { SimLog } from "../src/lib/sim-log";
import {
  analyzeBuff,
  buffKey,
  levelVariant,
  SHOOT_STATE,
  type SimBuffDef,
  type SimNode,
  type SimProgram,
} from "../src/lib/sim-tree";
import {
  DEFAULT_SIM_SETTINGS,
  simulate,
  simulateLog,
  type SimInput,
  type SimSettings,
} from "../src/lib/simulation";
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

const BASE: DamageInput = {
  attack: 100,
  pellets: 1,
  rpm: 600,
  magazine: 10,
  reloadSeconds: 2,
  critRate: 0.25,
  critDmg: 0.5,
  weakspotDmg: 0.5,
  weaponDmg: 0,
  enemyDmg: 0,
  vulnerability: 0,
  weakspotHitRate: 0,
};

/** A change of Weapon DMG (+10 % per level). */
const CHANGE: N = {
  type: "NodeChangeAttr",
  params: {
    change_attr: [
      {
        attribute: "attack_type_dam_add_rate_remote",
        value: 0.1,
        extra_value: 0,
        value_type: 1,
      },
    ],
    max_level: 0,
  },
};
const checker = (
  trigger: Record<string, unknown>[],
  extra: Record<string, unknown> = {},
): N => ({
  type: "NodeChecker",
  params: {
    trigger_checker: trigger,
    trigger_op: 1,
    trigger_once: false,
    ...extra,
  },
});
const RELOAD = { type: "reload_once_suc_checker", params: {} };
const HEAL_ITEM = { type: "use_heal_item_pre_effect_check", params: {} };

const run = (
  program: SimProgram,
  roots: number[],
  s: Partial<SimSettings> = {},
) => {
  const input: SimInput = {
    base: { ...BASE },
    totals: emptyTotals(),
    keywordStatus: 0,
    keywordBuffId: 0,
    trigger: "tree",
    program,
    roots: roots.map((buffId) => ({ buffId, level: 1 })),
    track: [],
    weaponType: 0,
  };
  const settings: SimSettings = {
    ...DEFAULT_SIM_SETTINGS,
    duration: 20,
    weakspotRate: 0,
    ...s,
  };
  const r = simulate(input, settings);
  return { r, log: simulateLog(input, settings, r) };
};
/** The highest stacks of a buff in the log. */
const stacksOf = (log: SimLog, id: number): number =>
  Math.max(
    0,
    ...log.buffs
      .filter((b) => b.id === id)
      .flatMap((b) => b.steps.map((s) => s[1])),
  );

describe("roots that run in part", () => {
  it("an unknown checker never fires; the other path of the tree decides (Bastille Set: reload or heal item)", () => {
    const p: SimProgram = {
      buffs: {
        [buffKey(1, 1)]: buff(1, {
          0: { type: "NodeBuffNone", out: { none_task_out: [1, 2] } },
          1: { ...checker([RELOAD]), out: { trigger: [3] } },
          2: { ...checker([HEAL_ITEM]), out: { trigger: [3] } },
          3: { type: "NodeCastBuffToTarget", params: { buff_id: 2 } },
        }),
        [buffKey(2, 1)]: buff(
          2,
          {
            0: { type: "NodeBuffNone", out: { none_task_out: [1] } },
            1: CHANGE,
          },
          { life: 5 },
        ),
        // only the heal item: an assumption
        [buffKey(3, 1)]: buff(3, {
          0: { type: "NodeBuffNone", out: { none_task_out: [1] } },
          1: { ...checker([HEAL_ITEM]), out: { trigger: [2] } },
          2: { type: "NodeCastBuffToTarget", params: { buff_id: 4 } },
        }),
        [buffKey(4, 1)]: buff(
          4,
          {
            0: { type: "NodeBuffNone", out: { none_task_out: [1] } },
            1: CHANGE,
          },
          { life: 5 },
        ),
      },
      attrInit: {},
    };
    const both = analyzeBuff(p, buffKey(1, 1));
    expect(both.unsupported).toEqual([]);
    expect(both.never).toEqual(["checker:use_heal_item_pre_effect_check"]);
    expect(both.assumed).toEqual([]);
    expect(analyzeBuff(p, buffKey(3, 1)).assumed).toEqual(["4:1"]);
    // the reload path runs: the buff after each reload
    const { r, log } = run(p, [1]);
    // 10 rounds at 600 RPM, the first reload done at 3 s: from then on (5 s, renewed every 3 s)
    expect(r.reloads).toBeGreaterThan(3);
    const spans = log.buffs.filter((b) => b.id === 2);
    expect(spans).toHaveLength(1);
    expect(spans[0].from).toBeCloseTo(3, 6);
  });

  it("what follows an unknown node, or a value it cannot compute, is an assumption", () => {
    const p: SimProgram = {
      buffs: {
        [buffKey(1, 1)]: buff(1, {
          0: { type: "NodeBuffNone", out: { none_task_out: [1, 3] } },
          1: {
            type: "NodeAttrChangeTaskPro",
            params: { attr_name: "hp" },
            out: { trigger: [2] },
          },
          2: CHANGE,
          3: { ...CHANGE, pins: { extra_level: [4, "utility", "data"] } },
          // a value the runtime cannot compute (the durability of the weapon in hand)
          4: { type: "NodeGetHoldWeaponDur" },
          // changes something itself
          5: { type: "NodeRelateAttrChange" },
        }),
      },
      attrInit: {},
    };
    p.buffs[buffKey(1, 1)].tree!.nodes["0"].out.none_task_out.push(5);
    const s = analyzeBuff(p, buffKey(1, 1));
    expect(s.unsupported).toEqual([
      "NodeAttrChangeTaskPro",
      "NodeGetHoldWeaponDur",
      "NodeRelateAttrChange",
    ]);
    // (the unknown nodes themselves too: one of them may change something, NodeRelateAttrChange)
    expect(s.assumed).toEqual(["1:1", "1:2", "1:3", "1:5"]);
  });

  it("a blackboard key or a buff that only an undecided path writes makes its checks undecided", () => {
    const bbCheck = (key: string) => ({
      type: "bb_data_checker",
      params: { key, op: 4, value: 1 },
    });
    const p: SimProgram = {
      buffs: {
        // "kill" is 0 at the start and set behind a kill: its check is undecided (Reload Rampage)
        [buffKey(1, 1)]: buff(1, {
          0: { type: "NodeBuffNone", out: { none_task_out: [1, 3, 5] } },
          1: {
            type: "NodeBBSaveIntData",
            params: { bb_key: "kill" },
            pins: { data: [2, "utility", "data"] },
          },
          2: { type: "NodeConstInt", params: { value: 0 } },
          3: {
            type: "NodeKillEvent",
            params: { check_args: {} },
            out: { trigger: [4] },
          },
          4: {
            type: "NodeBBSaveIntData",
            params: { bb_key: "kill" },
            args: { data: 1 },
          },
          5: { ...checker([bbCheck("kill")]), out: { trigger: [6] } },
          6: CHANGE,
        }),
        // "hit" is set on every hit: its check is decided
        [buffKey(2, 1)]: buff(2, {
          0: { type: "NodeBuffNone", out: { none_task_out: [1, 3] } },
          1: {
            type: "NodeAttackEvent",
            params: { check_args: {} },
            out: { trigger: [2] },
          },
          2: {
            type: "NodeBBSaveIntData",
            params: { bb_key: "hit" },
            args: { data: 1 },
          },
          3: { ...checker([bbCheck("hit")]), out: { trigger: [4] } },
          4: CHANGE,
        }),
        // a buff that only an unknown node gives (a particle to pick up: Snowdrift Top, Fire Rune Boots)
        [buffKey(3, 1)]: buff(3, {
          0: { type: "NodeBuffNone", out: { none_task_out: [1, 2] } },
          1: {
            type: "NodeCreateEngineBall",
            params: { trigger_buff_list: [9] },
          },
          2: {
            ...checker([
              {
                type: "change_buff_checker",
                params: { buff_id: 9, add_buff: true },
              },
            ]),
            out: { trigger: [3] },
          },
          3: CHANGE,
        }),
      },
      attrInit: {},
    };
    expect(analyzeBuff(p, buffKey(1, 1)).assumed).toEqual(["1:6"]);
    expect(analyzeBuff(p, buffKey(2, 1)).assumed).toEqual([]);
    expect(analyzeBuff(p, buffKey(3, 1)).assumed).toEqual(["3:1", "3:3"]);
  });
});

describe("runtime rules", () => {
  it("a buff cast again (one more stack) counts as added: the value follows the stacks", () => {
    // each hit casts buff 2 (up to 3 stacks); on its addition the change of 10 % per stack is made again
    const p: SimProgram = {
      buffs: {
        [buffKey(1, 1)]: buff(1, {
          0: { type: "NodeBuffNone", out: { none_task_out: [1] } },
          1: {
            type: "NodeAttackEvent",
            params: { check_args: {} },
            out: { trigger: [2] },
          },
          2: { type: "NodeCastBuffToTarget", params: { buff_id: 2 } },
        }),
        [buffKey(2, 1)]: buff(
          2,
          {
            0: { type: "NodeBuffNone", out: { none_task_out: [1] } },
            1: {
              ...checker([
                {
                  type: "change_buff_checker",
                  params: { buff_id: 2, add_buff: true },
                },
              ]),
              out: { trigger: [2] },
            },
            2: {
              ...CHANGE,
              params: {
                ...CHANGE.params,
                change_attr: [
                  {
                    attribute: "attack_type_dam_add_rate_remote",
                    value: 0,
                    extra_value: 0.1,
                    value_type: 1,
                  },
                ],
              },
              pins: { extra_level: [3, "utility", "buff_stack"] },
            },
            3: { type: "NodeGetBuffStack" },
          },
          { life: 5, maxStack: 3 },
        ),
      },
      attrInit: {},
    };
    const { log } = run(p, [1], { duration: 3 });
    expect(stacksOf(log, 2)).toBe(3);
    // the bonus of the stacks: +30 %, not +10 % of the first stack
    const steps = log.bonuses.find((b) => b.bucket === "weaponDmg")!.steps;
    expect(Math.max(...steps.map((x) => x[1]))).toBeCloseTo(0.3, 9);
  });

  it("level variants of a buff id: (B + L) × 100", () => {
    expect(levelVariant(58090100500)).toEqual({ id: 580901000, level: 5 });
    expect(levelVariant(580901000)).toBeNull();
    expect(levelVariant(58090100000)).toBeNull();
  });

  it("the shoot state: from the first shot of a magazine until the reload", () => {
    const state = (enter: boolean) => ({
      type: "enter_state_checker",
      params: { state: SHOOT_STATE, enter_state: enter },
    });
    const p: SimProgram = {
      buffs: {
        [buffKey(1, 1)]: buff(1, {
          0: { type: "NodeBuffNone", out: { none_task_out: [1, 3] } },
          1: { ...checker([state(true)]), out: { trigger: [2] } },
          2: { type: "NodeCastBuffToTarget", params: { buff_id: 2 } },
          3: { ...checker([state(false)]), out: { trigger: [4] } },
          4: { type: "NodeCastBuffToTarget", params: { buff_id: 3 } },
        }),
        [buffKey(2, 1)]: buff(2, null, { maxStack: 1000 }),
        [buffKey(3, 1)]: buff(3, null, { maxStack: 1000 }),
      },
      attrInit: {},
    };
    expect(analyzeBuff(p, buffKey(1, 1)).never).toEqual([]);
    const { r, log } = run(p, [1]);
    // 10 rounds and 2 s of reload: a magazine every 3 s, 7 in 20 s; it leaves at each reload
    expect(stacksOf(log, 2)).toBe(7);
    expect(stacksOf(log, 3)).toBe(r.reloads + 1);
  });

  it("rounds for the other gun do not go into the magazine in hand", () => {
    const tree = (hand: number) => ({
      [buffKey(1, 1)]: buff(1, {
        0: { type: "NodeBuffNone", out: { none_task_out: [1] } },
        1: {
          type: "NodeAttackEvent",
          params: { check_args: {} },
          out: { trigger: [2] },
        },
        2: {
          type: "NodeAddAmmunition",
          params: { type: true, value: 1, value_type: 1 },
          pins: { gun_id: [3, "utility", "item_id"] },
        },
        3: { type: "NodeGetHoldItemAttr", params: { hand_hold_type: hand } },
      }),
    });
    const inHand = run({ buffs: tree(0), attrInit: {} }, [1]).r;
    const other = run({ buffs: tree(1), attrInit: {} }, [1]).r;
    const none = run({ buffs: {}, attrInit: {} }, []).r;
    // a round back with every hit: no reload; for the other gun: as without the tree
    expect(inHand.reloads).toBe(0);
    expect(other.shots).toBe(none.shots);
    expect(other.reloads).toBe(none.reloads);
  });
});

// ---------------------------------------------------------------- real items

describe.skipIf(!haveGameData)("package 2 with the game data", () => {
  let g: GameContext;
  const HUNTER = "13121201"; // R500 - Hunter: Fast Gunner
  const PYROCLASM = "13234301"; // ACS12 - Pyroclasm Starter: Burn
  const SHOOT_OUT = "2400017"; // "When triggering Fast Gunner, Weapon DMG +1.5 % for 10 s, up to 20 stacks"
  const PRECISE_RUSH = "2400018"; // "When Fast Gunner is active, Weakspot DMG …"
  const BASTILLE = 1012;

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
  const weaponMod = (code: string) => (b: BuildData) => {
    b.mods.find((x) => x.slot === "weapon")!.code = code;
  };

  it("Shoot Out: the branch of the Fast Gunner tree runs at each proc, its stacks build up", async () => {
    const v = (await simOfBuild(g, build(HUNTER, weaponMod(SHOOT_OUT))))!;
    const info = v.effectInfo["mod:weapon:core:0"];
    expect(info.mode).toBe("simulated");
    expect(info.active).toBeGreaterThan(0.9);
    expect(info.stacks).toBeGreaterThan(5);
    expect(info.stacks).toBeLessThanOrEqual(20);
    const rush = (await simOfBuild(g, build(HUNTER, weaponMod(PRECISE_RUSH))))!;
    expect(rush.effectInfo["mod:weapon:core:0"].mode).toBe("simulated");
  });

  it("Shoot Out without Fast Gunner: off (the weapon has another keyword)", async () => {
    const v = (await simOfBuild(g, build(PYROCLASM, weaponMod(SHOOT_OUT))))!;
    expect(v.effectInfo["mod:weapon:core:0"]).toEqual({
      mode: "scenario",
      active: 0,
    });
    // as with the core effect switched off (the mod's sub-attributes count)
    const off = (await simOfBuild(
      g,
      build(PYROCLASM, (b) => {
        weaponMod(SHOOT_OUT)(b);
        b.mods.find((x) => x.slot === "weapon")!.effects["core:0"] = {
          on: false,
          stacks: 0,
          uptime: 1,
        };
      }),
    ))!;
    expect(v.dps).toBeCloseTo(off.dps, 6);
  });

  it("Bastille Set (3): the state after each reload runs, the heal items do not", async () => {
    const v = (await simOfBuild(
      g,
      build(PYROCLASM, (b) => {
        const set = g.armor!.data.sets.find((s) => s.id === BASTILLE)!;
        for (const [slot, id] of Object.entries(set.parts).slice(0, 3))
          b.armor.slots.find((x) => x.slot === slot)!.id = id!;
      }),
    ))!;
    const info = v.effectInfo[`armor:set:${BASTILLE}:3:1`];
    expect(info.mode).toBe("simulated");
    // from the first reload on, kept up by the hits
    expect(info.active).toBeGreaterThan(0.7);
    expect(info.active).toBeLessThan(1);
    expect(v.effects.find((e) => e.name.includes("(3)"))?.status).toBe(
      "partial",
    );
  });
});
