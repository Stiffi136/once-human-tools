/**
 * The reload as a state of the player (StateAction.RELOAD 18) and the Resonance sub-attributes:
 * NodeSetBuffMaxStack / NodeGetTargetBBIntData, the element of a hit, the ticks of damage over time as
 * hits (only for checks that ask for an element, status damage or the keyword). Hand-made trees, and
 * real items with gamefiles/ (else skipped).
 */
import { beforeAll, describe, expect, it } from "vitest";
import { loadGameContext } from "../src/components/calculator/calc-engine";
import type { GameContext } from "../src/components/calculator/build-calc";
import { simOfBuild } from "../src/components/calculator/sim-calc";
import { BuffEvaluator } from "../src/lib/buff-effects";
import { defaultBuild, type BuildData } from "../src/lib/builds";
import { NO_KEYWORD_BONUSES, type DamageInput } from "../src/lib/damage";
import { emptyTotals } from "../src/lib/mods";
import type { SimLog } from "../src/lib/sim-log";
import { eventsOf } from "../src/lib/sim-replay";
import {
  analyzeBuff,
  buffKey,
  matchAttack,
  RELOAD_STATE,
  type AttackInfo,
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
  psiIntensity: 100,
};

const BURN = 110200000;
const WEAPON_HIT = {
  keyword: [311, 312],
  keyword_negate: true,
  formula_attack_type: [2],
};

/** A root whose hits (or a checker) add a stack to a counter buff (no limit, no duration). */
const counter = (id: number, task: N): Record<string, SimBuffDef> => ({
  [buffKey(id, 1)]: buff(id, {
    0: { type: "NodeBuffNone", out: { none_task_out: [1] } },
    1: { ...task, out: { trigger: [2] } },
    2: { type: "NodeCastBuffToTarget", params: { buff_id: id + 900 } },
  }),
  [buffKey(id + 900, 1)]: buff(id + 900, null, { maxStack: 100000 }),
});
const attack = (check_args: Record<string, unknown>): N => ({
  type: "NodeAttackEvent",
  params: { check_args },
});
/** A NodeChecker that fires when all its checkers hold (an event and states). */
const checker = (trigger: Record<string, unknown>[]): N => ({
  type: "NodeChecker",
  params: { trigger_checker: trigger, trigger_op: 1, trigger_once: false },
});
const enterReload = (enter: boolean) => ({
  type: "enter_state_checker",
  params: { state: RELOAD_STATE, enter_state: enter, role: 0 },
});

/** Counters of the trees below (id → what it counts). */
const ELEMENT = 10;
const UNFILTERED = 11;
const NOT_SHRAPNEL = 12;
const STATUS = 13;
const BURN_KEYWORD = 14;
const RELOAD_ENTER = 20;
const RELOAD_LEAVE = 21;
const SHOT_IN_RELOAD = 22;
const SHOT_OUT_OF_RELOAD = 23;

const program = (): SimProgram => ({
  buffs: {
    // the trait: every weapon hit applies Burn (a proc of the keyword)
    [buffKey(1, 1)]: buff(1, {
      0: { type: "NodeBuffNone", out: { none_task_out: [1] } },
      1: {
        type: "NodeAttackEvent",
        params: { check_args: WEAPON_HIT },
        out: { trigger: [2] },
      },
      2: { type: "NodeCastBuffToTarget", params: { buff_id: BURN } },
    }),
    [buffKey(BURN, 1)]: buff(BURN, null, { keyword: "burn" }),
    // an "instance of Elemental DMG" (Resonance)
    ...counter(ELEMENT, attack({ element_type: [1, 2, 3, 6] })),
    // plain "on hit" checks: no ticks
    ...counter(UNFILTERED, attack({})),
    ...counter(
      NOT_SHRAPNEL,
      attack({ keyword: [311, 312], keyword_negate: true }),
    ),
    // checks that ask for status damage or for Burn
    ...counter(STATUS, attack({ formula_attack_type: [4] })),
    ...counter(BURN_KEYWORD, attack({ keyword: [301] })),
    // the reload: enter, leave with a full magazine, a shot in the reload state
    ...counter(RELOAD_ENTER, checker([enterReload(true)])),
    ...counter(
      RELOAD_LEAVE,
      checker([
        enterReload(false),
        {
          type: "define_property_value_checker",
          params: { check_property: "cur_clip_left", op: 2, value: 0 },
        },
      ]),
    ),
    ...counter(
      SHOT_IN_RELOAD,
      checker([
        { type: "shoot_once_checker", params: {} },
        {
          type: "state_checker",
          params: { state: RELOAD_STATE, in_state: true },
        },
      ]),
    ),
    ...counter(
      SHOT_OUT_OF_RELOAD,
      checker([
        { type: "shoot_once_checker", params: {} },
        {
          type: "state_checker",
          params: { state: RELOAD_STATE, in_state: false },
        },
      ]),
    ),
  },
  attrInit: {},
});

const ROOTS = [
  1,
  ELEMENT,
  UNFILTERED,
  NOT_SHRAPNEL,
  STATUS,
  BURN_KEYWORD,
  RELOAD_ENTER,
  RELOAD_LEAVE,
  SHOT_IN_RELOAD,
  SHOT_OUT_OF_RELOAD,
];

const input = (): SimInput => ({
  base: {
    ...BASE,
    keyword: {
      params: {
        id: "burn",
        kind: "dot",
        element: "blaze",
        base: 0.1,
        stacks: 5,
        count: 1,
        critEnable: false,
        duration: 6,
        tick: 0.5,
      },
      bonuses: { ...NO_KEYWORD_BONUSES },
      chance: 0,
      usesChanceBonus: false,
    },
  },
  totals: emptyTotals(),
  keywordStatus: 301,
  keywordBuffId: BURN,
  trigger: "tree",
  program: program(),
  roots: ROOTS.map((buffId) => ({ buffId, level: 1 })),
  track: [],
  weaponType: 0,
});

const settings = (s: Partial<SimSettings> = {}): SimSettings => ({
  ...DEFAULT_SIM_SETTINGS,
  duration: 20,
  weakspotRate: 0,
  ...s,
});

/** The count of a counter at the end of the logged fight. */
const countOf = (log: SimLog, id: number): number =>
  Math.max(
    0,
    ...log.buffs
      .filter((b) => b.id === id + 900)
      .flatMap((b) => b.steps.map((s) => s[1])),
  );

const hit = (x: Partial<AttackInfo>): AttackInfo => ({
  attacker: "self",
  victim: "enemy",
  weak: false,
  crit: false,
  keyword: 0,
  formula: 2,
  damage: 1,
  falloff: 1,
  ...x,
});

describe("elements of hits and ticks of damage over time", () => {
  it("compares the element of the hit; a tick matches only checks that ask for it", () => {
    const elemental = { element_type: [1, 2, 3, 6] };
    // a bullet and a Shrapnel hit are physical, Power Surge is lightning
    expect(matchAttack(elemental, hit({}))).toBe(false);
    expect(matchAttack(elemental, hit({ keyword: 312 }))).toBe(false);
    expect(
      matchAttack(elemental, hit({ keyword: 302, formula: 4, element: 3 })),
    ).toBe(true);
    expect(
      matchAttack(
        { element_type: [1], element_negate: true },
        hit({ formula: 4, element: 3 }),
      ),
    ).toBe(true);
    // a Burn tick
    const tick = hit({ keyword: 301, formula: 4, element: 1, tick: true });
    expect(matchAttack(elemental, tick)).toBe(true);
    expect(matchAttack({ formula_attack_type: [4] }, tick)).toBe(true);
    expect(matchAttack({ keyword: [301] }, tick)).toBe(true);
    expect(matchAttack({}, tick)).toBe(false);
    expect(
      matchAttack({ keyword: [311, 312], keyword_negate: true }, tick),
    ).toBe(false);
    expect(
      matchAttack({ formula_attack_type: [4], formula_negate: true }, tick),
    ).toBe(false);
    expect(matchAttack({ element_type: [2] }, tick)).toBe(false);
  });

  it("each Burn tick is one hit for elemental and status checks, none for plain on-hit checks", () => {
    const r = simulate(input(), settings());
    const log = simulateLog(input(), settings(), r);
    const ticks = eventsOf(log, "hit").filter((h) => h.src === "dot").length;
    const weapon = eventsOf(log, "hit").filter(
      (h) => h.src === "weapon",
    ).length;
    // Burn from the first hit on: a tick every 0.5 s
    expect(ticks).toBeGreaterThanOrEqual(38);
    expect(ticks).toBeLessThanOrEqual(40);
    expect(weapon).toBe(r.hits);
    expect(countOf(log, ELEMENT)).toBe(ticks);
    expect(countOf(log, STATUS)).toBe(ticks);
    expect(countOf(log, BURN_KEYWORD)).toBe(ticks);
    expect(countOf(log, UNFILTERED)).toBe(r.hits);
    expect(countOf(log, NOT_SHRAPNEL)).toBe(r.hits);
  });
});

describe("the reload as a state", () => {
  it("enters at the start of each reload, leaves with the full magazine; no shot in the state", () => {
    const r = simulate(input(), settings());
    const log = simulateLog(input(), settings(), r);
    // 10 rounds at 600 RPM and 2 s of reload: a cycle of 3 s, the reload from 1 s, 4 s, …, 19 s
    expect(countOf(log, RELOAD_ENTER)).toBe(7);
    expect(r.reloads).toBe(6);
    // left with cur_clip_left > 0 (after the refill), the last one is cut by the end of the fight
    expect(countOf(log, RELOAD_LEAVE)).toBe(r.reloads);
    expect(countOf(log, SHOT_IN_RELOAD)).toBe(0);
    expect(countOf(log, SHOT_OUT_OF_RELOAD)).toBe(r.shots);
  });

  it("the analysis decides the reload checks (no assumption)", () => {
    const p = program();
    for (const id of [RELOAD_ENTER, RELOAD_LEAVE, SHOT_IN_RELOAD]) {
      const s = analyzeBuff(p, buffKey(id, 1));
      expect(s.unsupported).toEqual([]);
      expect(s.never).toEqual([]);
      expect(s.assumed).toEqual([]);
    }
  });
});

describe("NodeSetBuffMaxStack and NodeGetTargetBBIntData", () => {
  /** A mod buff (2) keeps its level on the blackboard; each weapon hit casts a stack buff (3) whose
   * max stack is that level. */
  const stackProgram = (copies: number): SimProgram => ({
    buffs: {
      [buffKey(2, 1)]: buff(2, {
        0: { type: "NodeBuffNone", out: { none_task_out: [1, 3] } },
        1: {
          type: "NodeBBSaveIntData",
          params: { bb_key: "level" },
          pins: { data: [2, "utility", "data"] },
        },
        2: { type: "NodeConstInt", params: { value: 4 } },
        3: {
          type: "NodeAttackEvent",
          params: { check_args: {} },
          out: { trigger: [4] },
        },
        4: { type: "NodeCastBuffToTarget", params: { buff_id: 3 } },
      }),
      [buffKey(3, 1)]: buff(
        3,
        {
          0: { type: "NodeBuffNone", out: { none_task_out: [1] } },
          1: {
            type: "NodeSetBuffMaxStack",
            pins: { data: [2, "utility", "data"] },
          },
          2: {
            type: "NodeGetTargetBBIntData",
            params: { bb_key: "level", buff_id: 2 },
            pins: { target_id: [3, "utility", "holder_uid"] },
          },
          3: { type: "NodeGetHolderUid" },
        },
        { life: 6, multi: copies, maxStack: copies > 1 ? -1 : 10 },
      ),
    },
    attrInit: {},
  });
  const run = (copies: number) => {
    const inp: SimInput = {
      base: { ...BASE },
      totals: emptyTotals(),
      keywordStatus: 0,
      keywordBuffId: 0,
      trigger: "tree",
      program: stackProgram(copies),
      roots: [{ buffId: 2, level: 1 }],
      track: [{ key: buffKey(3, 1), id: 3 }],
      weaponType: 0,
    };
    return simulate(inp, settings({ duration: 5 }));
  };

  it("caps the stacks of one buff at the value of the blackboard", () => {
    expect(analyzeBuff(stackProgram(1), buffKey(2, 1)).unsupported).toEqual([]);
    // buff_max_stack 10, but the tree sets 4: 4 stacks after the 4th hit, for the rest of the fight
    const r = run(1);
    expect(Math.max(...r.stacks[0].values)).toBeCloseTo(4, 6);
  });
});

// ---------------------------------------------------------------- real items

describe.skipIf(!haveGameData)(
  "Resonance and the reload with the game data",
  () => {
    let g: GameContext;
    const PIONEER = "13421201"; // KAM - Pioneer: Shrapnel, physical
    const PYROCLASM = "13234301"; // ACS12 - Pyroclasm Starter: Burn
    const ICY_RAIN = "13311201"; // KV-SBR - Icy Rain: Frost Vortex
    const ICEBREAKER = "13631201"; // KVD - Icebreaker: "the first hit after reloading triggers Frost Vortex"
    const FINALE = "13512301";
    // Melee Momentum (Resonant Deviant Energy): sub0 581701 (Elemental DMG instance → Crit DMG +4 %,
    // 5 stacks), sub1 581703 (Crit instance → Elemental DMG +1 %, 8 stacks)
    const RDE = "2400365";
    // Melee Momentum (Resonance): sub0 581704 (Weakspot instance → Elemental DMG), sub1 581702
    // (Elemental DMG instance → Weakspot DMG +2 %, 6 stacks)
    const RESONANCE = "2400163";
    const TACTICAL_COMBO = "4010"; // cradle: "Weapon DMG +25 % for 4 s after switching weapons or reloading"

    beforeAll(async () => {
      g = await loadGameContext(getTable, null, async () => []);
    });

    const build = (
      weapon: string,
      patch: (b: BuildData) => void = () => {},
    ) => {
      const b = defaultBuild();
      b.weaponId = weapon;
      b.bonuses.weakspotHitRate = "30";
      b.bonuses.psi = "550";
      patch(b);
      return b;
    };
    /** The mod in the bottoms with every effect off except those of one sub-attribute. */
    const withSub = (code: string, sub: string | null) => (b: BuildData) => {
      const s = b.mods.find((x) => x.slot === "bottoms")!;
      s.code = code;
      for (const k of [
        "core:0",
        "core:1",
        "core:2",
        "sub0:0",
        "sub1:0",
        "sub1:1",
        "sub1:2",
        "sub1:3",
        "sub0:1",
        "sub0:2",
        "sub0:3",
        "sub2:0",
        "sub3:0",
      ])
        if (!sub || !k.startsWith(sub + ":"))
          s.effects[k] = { on: false, stacks: 0, uptime: 1 };
    };
    const info = async (b: BuildData, key: string) =>
      (await simOfBuild(g, b))!.effectInfo[key];

    it("the static stack limits of the four Resonance buffs come from the mod's blackboard", async () => {
      const ev = new BuffEvaluator(getTable);
      const limits = async (id: number) => [
        ...new Set(
          (await ev.evaluate(id, 5)).effects.map(
            (e) => `${e.perStack}x${e.maxStacks}`,
          ),
        ),
      ];
      // the texts: Crit DMG +4 % up to 5, Weakspot DMG +2 % up to 6, Elemental DMG +1 % up to 8
      expect(await limits(581701000)).toEqual(["0.04x5"]);
      expect(await limits(581702000)).toEqual(["0.02x6"]);
      expect(await limits(581703000)).toEqual(["0.01x8"]);
      expect(await limits(581704000)).toEqual(["0.01x8"]);
    });

    it("an Elemental DMG instance: never with a physical weapon, Burn ticks keep the stacks up", async () => {
      // KAM - Pioneer: no elemental hit, the Crit DMG and Weakspot DMG stacks never start
      const crit = await info(
        build(PIONEER, withSub(RDE, "sub0")),
        "mod:bottoms:sub0:0",
      );
      expect(crit).toMatchObject({ mode: "simulated", active: 0 });
      const weak = await info(
        build(PIONEER, withSub(RESONANCE, "sub1")),
        "mod:bottoms:sub1:0",
      );
      expect(weak).toMatchObject({ mode: "simulated", active: 0 });
      const plain = (await simOfBuild(g, build(PIONEER, withSub(RDE, null))))!
        .dps;
      expect(
        (await simOfBuild(g, build(PIONEER, withSub(RDE, "sub0"))))!.dps,
      ).toBeCloseTo(plain, 6);
      // ACS12 - Pyroclasm Starter: Burn on the target almost all the time, a tick every 0.5 s
      const burn = (await info(
        build(PYROCLASM, withSub(RDE, "sub0")),
        "mod:bottoms:sub0:0",
      ))!;
      expect(burn.mode).toBe("simulated");
      expect(burn.active).toBeGreaterThan(0.95);
      expect(burn.stacks).toBeGreaterThan(4.7);
      expect(burn.stacks).toBeLessThanOrEqual(5);
      expect(burn.value).toBeCloseTo(0.04 * burn.stacks! * burn.active!, 2);
      const ice = (await info(
        build(ICY_RAIN, withSub(RESONANCE, "sub1")),
        "mod:bottoms:sub1:0",
      ))!;
      expect(ice.stacks).toBeGreaterThan(5.5);
      expect(ice.stacks).toBeLessThanOrEqual(6);
    });

    it("a Weakspot instance gives Elemental DMG: stacks on every gun, damage only with elemental damage", async () => {
      const pioneer = (await info(
        build(PIONEER, withSub(RESONANCE, "sub0")),
        "mod:bottoms:sub0:0",
      ))!;
      expect(pioneer.mode).toBe("simulated");
      expect(pioneer.stacks).toBeGreaterThan(7);
      const plain = (await simOfBuild(
        g,
        build(PIONEER, withSub(RESONANCE, null)),
      ))!.dps;
      expect(
        (await simOfBuild(g, build(PIONEER, withSub(RESONANCE, "sub0"))))!.dps,
      ).toBeCloseTo(plain, 6);
      const icy = (await simOfBuild(
        g,
        build(ICY_RAIN, withSub(RESONANCE, "sub0")),
      ))!.dps;
      const icyPlain = (await simOfBuild(
        g,
        build(ICY_RAIN, withSub(RESONANCE, null)),
      ))!.dps;
      expect(icy).toBeGreaterThan(icyPlain * 1.015);
    });

    it("Burn ticks do not trigger the plain on-hit chance of a trait", async () => {
      // Pyroclasm Starter: "On hit, 27 % chance to apply Burn" (keyword [311, 312] negated): only weapon hits
      const v = (await simOfBuild(g, build(PYROCLASM)))!;
      expect(v.procs / v.hits).toBeCloseTo(0.27, 1);
    });

    it("the reload state: Icebreaker's Frost Vortex after each reload, Tactical Combo for 4 s", async () => {
      const v = (await simOfBuild(g, build(ICEBREAKER)))!;
      // the first hit after each reload (the reloads that are done; a proc from the trait's other branch is none)
      expect(v.procs).toBeGreaterThanOrEqual(v.reloads);
      expect(v.procs).toBeLessThanOrEqual(v.reloads + 1);
      const combo = (await simOfBuild(
        g,
        build(FINALE, (b) => {
          b.cradle.slots[0] = TACTICAL_COMBO;
        }),
      ))!.effectInfo[`cradle:${TACTICAL_COMBO}:0`];
      // SN700 - Finale: 5 rounds at 40 RPM and 3.6 s of reload, about 12 s per cycle
      expect(combo.mode).toBe("simulated");
      expect(combo.active).toBeGreaterThan(0.25);
      expect(combo.active).toBeLessThan(0.45);
    });
  },
);
