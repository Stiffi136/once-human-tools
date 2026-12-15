/**
 * Weapon switches in the combat simulation (see docs/research.md, "Weapon swap"): magazines and
 * reloads per weapon, the mark of the secondary weapon on the main weapon's hits, Fortress
 * Warfare of the melee weapon before the fight, buffs that end on a switch, the optimizer. Hand-made
 * trees; the real weapons (Finale B.P. with AWS.338 - Bullseye) need gamefiles/, else skipped.
 */
import { describe, expect, it } from "vitest";
import { armorContext } from "../src/components/calculator/armor-view";
import type { GameContext } from "../src/components/calculator/build-calc";
import { modContext } from "../src/components/calculator/mod-view";
import { simOfBuild } from "../src/components/calculator/sim-calc";
import { loadArmor } from "../src/lib/armor";
import { BuffEvaluator } from "../src/lib/buff-effects";
import { defaultBuild, restoreBuild, type BuildData } from "../src/lib/builds";
import {
  NO_KEYWORD_BONUSES,
  type DamageInput,
  type KeywordInput,
} from "../src/lib/damage";
import type { KeywordParams } from "../src/lib/keywords";
import { loadKeywords } from "../src/lib/keywords";
import { emptyTotals, loadMods } from "../src/lib/mods";
import {
  buffKey,
  WEAPON_SWITCH_STATE,
  type SimBuffDef,
  type SimNode,
  type SimProgram,
} from "../src/lib/sim-tree";
import {
  DEFAULT_SIM_SETTINGS,
  MAIN_ONLY,
  simulate,
  type SimArm,
  type SimInput,
  type SimLoadout,
  type SimMeleeArm,
  type SimSettings,
  type SwapPlan,
} from "../src/lib/simulation";
import { loadMeleeWeapons, loadWeapons, rawText } from "../src/lib/weapons";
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
  critRate: 0,
  critDmg: 0,
  weakspotDmg: 0,
  weaponDmg: 0,
  enemyDmg: 0,
  vulnerability: 0,
  weakspotHitRate: 0,
};

const MARK = 110500000;
const FORTRESS = 110600000;

const kwInput = (
  p: Partial<KeywordParams> & Pick<KeywordParams, "id">,
): KeywordInput => ({
  params: {
    kind: "buff",
    element: null,
    base: 0,
    stacks: 1,
    count: 1,
    critEnable: false,
    duration: 0,
    tick: 0,
    ...p,
  },
  bonuses: { ...NO_KEYWORD_BONUSES },
  chance: 0,
  usesChanceBonus: false,
});
const MARK_KW = kwInput({
  id: "bullseye",
  base: 0.08,
  duration: 12,
  statusLife: 12,
});
const FORTRESS_KW = kwInput({ id: "fortress", base: 0.2, duration: 5.11 });

/** A weapon trait that casts a buff on its first hit after each draw (as AWS.338 - Bullseye). */
const castOnFirstHit = (id: number, cast: number): SimBuffDef =>
  buff(id, {
    0: { type: "NodeBuffNone", out: { none_task_out: [1] } },
    1: {
      type: "NodeChecker",
      params: {
        trigger_checker: [
          {
            type: "enter_state_checker",
            params: { state: WEAPON_SWITCH_STATE, enter_state: false },
          },
        ],
      },
      out: { trigger: [2] },
    },
    2: {
      type: "NodeAttackEvent",
      params: { max_effect_times: 1, check_args: { formula_attack_type: [2] } },
      out: { trigger: [3] },
    },
    3: { type: "NodeCastBuffToTarget", params: { buff_id: cast } },
  });

const arm = (a: Partial<SimArm> = {}): SimArm => ({
  base: BASE,
  totals: emptyTotals(),
  keywordStatus: 0,
  keywordBuffId: 0,
  trigger: "tree",
  roots: [],
  weaponType: 0,
  equipTime: 0.5,
  unequipTime: 0.2,
  recovery: 0,
  ...a,
});

function input(
  program: SimProgram,
  roots: number[],
  loadout: Partial<SimLoadout> | null,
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
    ...(loadout
      ? {
          loadout: {
            mainRoots: [],
            mainEquipTime: 0.5,
            mainUnequipTime: 0.2,
            mainRecovery: 0,
            secondary: null,
            melee: null,
            plan: { mode: "manual", plan: MAIN_ONLY },
            ...loadout,
          },
        }
      : {}),
    ...extra,
  };
}

const manual = (p: Partial<SwapPlan>): SimLoadout["plan"] => ({
  mode: "manual",
  plan: { ...MAIN_ONLY, ...p },
});

const settings = (s: Partial<SimSettings> = {}): SimSettings => ({
  ...DEFAULT_SIM_SETTINGS,
  ...s,
});

describe("weapon switches", () => {
  it("keeps each magazine: the holstered weapon does not reload", () => {
    // secondary: 4 rounds; 2 at the start, the other 2 when the main magazine is empty
    const sec = arm({
      base: { ...BASE, magazine: 4, rpm: 60, reloadSeconds: 3 },
    });
    const r = simulate(
      input({ buffs: {}, attrInit: {} }, [], {
        secondary: sec,
        plan: manual({ openShots: 2, untilStatus: false, onEmpty: true }),
      }),
      settings({ duration: 6 }),
    );
    // secondary 2 shots (1 s apart), switch 0.7 s, 10 main shots, switch, 2 secondary shots, back
    expect(r.swaps.map((x) => `${x.from}>${x.to}`)).toEqual([
      "secondary>main",
      "main>secondary",
      "secondary>main",
    ]);
    expect(r.swaps[0].at).toBeCloseTo(1, 6);
    expect(r.swaps[0].time).toBeCloseTo(0.7, 6);
    // no reload of the secondary: it fired its 4 rounds from one magazine
    expect(r.byWeapon.secondary).toBeCloseTo(4 * 100, 6);
    // the main weapon is still empty after the switch back: it reloads (2 s) before it fires again
    const back = r.swaps[2];
    const mainAgain = r.segments.filter((x) => x.arm === "main")[1];
    expect(mainAgain.from).toBeCloseTo(back.at + back.time, 6);
    expect(r.reloads).toBe(0);
    expect(r.byWeapon.main).toBeCloseTo(10 * 100, 6);
    expect(r.total).toBeCloseTo(r.byWeapon.main + r.byWeapon.secondary, 6);
  });

  it("the mark of the secondary raises the main weapon's damage while it lasts", () => {
    const program: SimProgram = {
      buffs: {
        [buffKey(20, 1)]: castOnFirstHit(20, MARK),
        [buffKey(MARK, 1)]: buff(MARK, null, { keyword: "bullseye", life: 12 }),
      },
      attrInit: {},
    };
    const sec = arm({
      base: { ...BASE, rpm: 60, keyword: MARK_KW },
      keywordStatus: 304,
      keywordBuffId: MARK,
      roots: [{ buffId: 20, level: 1 }],
    });
    const run = (p: Partial<SwapPlan>) =>
      simulate(
        input(program, [], {
          secondary: sec,
          plan: manual(p),
        }),
        settings({ duration: 10 }),
      );
    const marked = run({ openShots: 3, untilStatus: true });
    // the first hit marks: the phase ends after one shot
    expect(marked.swaps[0]).toMatchObject({ from: "secondary", to: "main" });
    const mainShots = marked.shots - 1;
    // the mark (12 s) lasts the whole fight: every main hit +8 % vulnerability
    expect(marked.byWeapon.main / mainShots).toBeCloseTo(108, 6);
    expect(marked.statusShare.mark).toBeGreaterThan(0.95);
    expect(marked.windows.filter((w) => w.kind === "mark")).toHaveLength(1);
    // without the mark: 100 per hit
    const plain = run({ openShots: 0 });
    expect(plain.byWeapon.main / plain.shots).toBeCloseTo(100, 6);
    expect(marked.plan?.baselineDps).toBeCloseTo(plain.dps, 6);
  });

  it("Fortress Warfare of a melee heavy attack before the fight lasts its remaining time", () => {
    // melee trait: a heavy attack creates the Fortress Warfare area (a trap with the keyword)
    const program: SimProgram = {
      buffs: {
        [buffKey(30, 1)]: buff(30, {
          0: { type: "NodeBuffNone", out: { none_task_out: [1] } },
          1: {
            type: "NodeAttackEvent",
            params: {
              check_args: {
                formula_attack_type: [1],
                sub_melee_attack_type: [2],
              },
            },
            out: { trigger: [2] },
          },
          2: { type: "NodeBuffCreateTrap", params: { buff_id: FORTRESS } },
        }),
        [buffKey(FORTRESS, 1)]: buff(FORTRESS, null, {
          keyword: "fortress",
          life: 5.11,
        }),
      },
      attrInit: {},
    };
    const melee: SimMeleeArm = {
      ...arm({
        base: { ...BASE, keyword: FORTRESS_KW },
        keywordStatus: 305,
        keywordBuffId: FORTRESS,
        roots: [{ buffId: 30, level: 1 }],
        weaponType: 9,
      }),
      heavyDamage: 500,
    };
    const r = simulate(
      input(program, [30], { melee, plan: manual({ meleeHeavies: 1 }) }),
      settings({ duration: 10 }),
    );
    // the heavy hit 0.7 s before the fight (switch 0.2 + 0.5 s): 5.11 - 0.7 s are left
    expect(r.swaps[0]).toMatchObject({ from: "melee", to: "main" });
    expect(r.swaps[0].at).toBeCloseTo(-0.7, 6);
    const fw = r.windows.find((w) => w.kind === "fortress")!;
    expect(fw.from).toBe(0);
    expect(fw.to).toBeCloseTo(5.11 - 0.7, 1);
    // the melee hit is not in the fight's damage
    expect(r.preFight).toBeCloseTo(500, 6);
    expect(r.byWeapon.melee).toBe(0);
    // magazines of 10 shots (0.1 s apart) every 3 s: shots before 4.41 s with Weapon DMG +20 %
    const times = Array.from(
      { length: r.shots },
      (_, i) => Math.floor(i / 10) * 3 + (i % 10) * 0.1,
    );
    const boosted = times.filter((t) => t < 5.11 - 0.7).length;
    expect(boosted).toBe(20);
    const plain = r.shots - boosted;
    expect(r.byWeapon.main).toBeCloseTo(boosted * 120 + plain * 100, 6);
  });

  it("ends weapon-bound buffs on a switch; a mark on the target stays", () => {
    // main trait: every hit +1 stack of buff 41 (ends on a switch) and of buff 42 (stays);
    // a weapon switch (state 45) also dispels buff 43 (as Finale's Reverb)
    const program: SimProgram = {
      buffs: {
        [buffKey(40, 1)]: buff(40, {
          0: { type: "NodeBuffNone", out: { none_task_out: [1, 5] } },
          1: {
            type: "NodeAttackEvent",
            params: { check_args: { formula_attack_type: [2] } },
            out: { trigger: [2, 3, 4] },
          },
          2: { type: "NodeCastBuffToTarget", params: { buff_id: 41 } },
          3: { type: "NodeCastBuffToTarget", params: { buff_id: 42 } },
          4: { type: "NodeCastBuffToTarget", params: { buff_id: 43 } },
          5: {
            type: "NodeChecker",
            params: {
              trigger_once: false,
              trigger_checker: [
                {
                  type: "state_checker",
                  params: { state: WEAPON_SWITCH_STATE, in_state: true },
                },
              ],
            },
            out: { trigger: [6] },
          },
          6: {
            type: "NodeDispelBuff",
            params: { dispel_type: 0, dispel_id_list: [43] },
          },
        }),
        [buffKey(41, 1)]: buff(41, null, { maxStack: 99, switchEnds: true }),
        [buffKey(42, 1)]: buff(42, null, { maxStack: 99 }),
        [buffKey(43, 1)]: buff(43, null, { maxStack: 99 }),
        [buffKey(20, 1)]: castOnFirstHit(20, MARK),
        [buffKey(MARK, 1)]: buff(MARK, null, { keyword: "bullseye", life: 12 }),
      },
      attrInit: {},
    };
    const sec = arm({
      base: { ...BASE, rpm: 60, keyword: MARK_KW },
      keywordStatus: 304,
      keywordBuffId: MARK,
      roots: [{ buffId: 20, level: 1 }],
    });
    const r = simulate(
      input(
        program,
        [40],
        {
          mainRoots: [{ buffId: 40, level: 1 }],
          secondary: sec,
          // mark at the start, again when it has less than 11 s left (about 1 s later)
          plan: manual({ openShots: 1, refreshBelow: 11, refreshShots: 1 }),
        },
        {
          track: [
            { key: buffKey(41, 1), id: 41 },
            { key: buffKey(42, 1), id: 42 },
          ],
        },
      ),
      settings({ duration: 4 }),
    );
    const away = r.swaps.find((x) => x.from === "main")!;
    expect(away).toBeTruthy();
    // stacks of 41 and 43 are gone, 42 stays
    const reset = new Map(away.reset.map((x) => [x.id, x]));
    expect(reset.get(41)?.after).toBe(0);
    expect(reset.get(41)!.before).toBeGreaterThan(0);
    expect(reset.get(43)?.after).toBe(0);
    expect(reset.has(42)).toBe(false);
    // the mark on the target lasts over the switches: one window from the first hit on
    const marks = r.windows.filter((w) => w.kind === "mark");
    expect(marks).toHaveLength(1);
    expect(marks[0].to).toBeCloseTo(4, 1);
  });

  it("the optimizer takes the mark when it pays, and only the main weapon when not", () => {
    const program: SimProgram = {
      buffs: {
        [buffKey(20, 1)]: castOnFirstHit(20, MARK),
        [buffKey(MARK, 1)]: buff(MARK, null, { keyword: "bullseye", life: 12 }),
      },
      attrInit: {},
    };
    const sec = (base: number, equipTime: number) =>
      arm({
        base: {
          ...BASE,
          rpm: 60,
          attack: 1,
          keyword: { ...MARK_KW, params: { ...MARK_KW.params, base } },
        },
        keywordStatus: 304,
        keywordBuffId: MARK,
        roots: [{ buffId: 20, level: 1 }],
        equipTime,
      });
    const auto = (s: SimArm) =>
      simulate(
        input(program, [], { secondary: s, plan: { mode: "auto" } }),
        settings({ duration: 60 }),
      );
    // a strong mark and a fast switch: mark at the start and before it ends
    const good = auto(sec(0.5, 0.3));
    expect(good.plan?.mode).toBe("auto");
    expect(good.plan!.plan.openShots).toBeGreaterThan(0);
    expect(good.plan!.plan.refreshBelow).not.toBeNull();
    expect(good.dps).toBeGreaterThan(good.plan!.baselineDps * 1.3);
    expect(good.plan!.tried).toBeLessThanOrEqual(80);
    // a mark without a bonus: the secondary only costs time, only the main weapon
    const bad = auto(sec(0, 5));
    expect(bad.plan!.plan).toEqual(MAIN_ONLY);
    expect(bad.swaps).toHaveLength(0);
    expect(bad.dps).toBeCloseTo(bad.plan!.baselineDps, 6);
  });

  it("without a loadout the fight is the one of older versions", () => {
    const program: SimProgram = { buffs: {}, attrInit: {} };
    const a = simulate(input(program, [], null), settings({ duration: 30 }));
    expect(a.plan).toBeNull();
    expect(a.swaps).toHaveLength(0);
    expect(a.byWeapon.main).toBeCloseTo(a.total, 6);
  });
});

// ---------------------------------------------------------------- real weapons

describe.skipIf(!haveGameData)("weapon switches with real weapons", () => {
  let g: GameContext;

  it("loads the game data", async () => {
    const ev = new BuffEvaluator(getTable);
    const [weapons, melee, keywords, mods, armor] = await Promise.all([
      loadWeapons(getTable),
      loadMeleeWeapons(getTable),
      loadKeywords(getTable),
      loadMods(getTable),
      loadArmor(getTable, ev),
    ]);
    g = {
      weapons: new Map(weapons.map((w) => [w.id, w])),
      weaponNames: new Map(weapons.map((w) => [w.id, rawText(w.name)])),
      traitNames: new Map(),
      keywords: { data: keywords, ev, tr: null },
      mods: modContext(mods, ev, null, keywords),
      armor: armorContext(armor, null),
      melee: new Map(melee.map((m) => [m.id, m])),
      meleeNames: new Map(melee.map((m) => [m.id, rawText(m.name)])),
      getTable,
    };
  });

  const FINALE = "13512301";
  const BULLSEYE = "13521401";
  const LONG_AXE = "13931301";
  const PIONEER = "13421201";
  const REVERB = 354508010;

  const build = (patch: (b: BuildData) => void): BuildData => {
    const b = defaultBuild();
    patch(b);
    return b;
  };

  it("keeps the numbers of older builds (no loadout: the fight of older versions)", async () => {
    // a build stored before the loadout existed
    const old = { weaponId: FINALE, bonuses: { weakspotHitRate: "30" } };
    const s = (await simOfBuild(g, restoreBuild(old)))!;
    expect(s.plan).toBeNull();
    expect(s.swaps).toHaveLength(0);
    // the number of the research notes (Finale B.P., 30 % weakspot hits, 60 s; before the shot cycle
    // 1,197: a bolt pull after the last round too)
    expect(Math.round(s.dps)).toBe(1470);
    // chosen but switched off: the same fight
    const off = restoreBuild({
      ...old,
      loadout: {
        secondary: { use: false, weaponId: BULLSEYE },
        melee: { use: false, weaponId: LONG_AXE },
      },
    });
    expect((await simOfBuild(g, off))!.dps).toBe(s.dps);
  });

  it("Finale B.P.: a switch removes the Reverb stacks; the last bullet needs 3 stacks again", async () => {
    const plain = build((b) => {
      b.weaponId = FINALE;
      b.bonuses.weakspotHitRate = "100";
    });
    const withSwitch = build((b) => {
      b.weaponId = FINALE;
      b.bonuses.weakspotHitRate = "100";
      b.loadout.secondary = {
        ...b.loadout.secondary,
        use: true,
        weaponId: BULLSEYE,
      };
      // mark again 6 s after each mark: switches in the middle of the Finale magazine
      b.loadout.plan = {
        ...b.loadout.plan,
        mode: "manual",
        openShots: "0",
        refreshBelow: "6",
        refreshShots: "1",
      };
    });
    const a = (await simOfBuild(g, plain))!;
    const s = (await simOfBuild(g, withSwitch))!;
    const away = s.swaps.filter((x) => x.from === "main");
    expect(away.length).toBeGreaterThan(2);
    // at least one switch took Reverb stacks: they fall to 0
    const lost = away.flatMap((x) => x.reset.filter((r) => r.id === REVERB));
    expect(lost.length).toBeGreaterThan(0);
    expect(lost.every((r) => r.after === 0 && r.before > 0)).toBe(true);
    expect(s.buffNames[REVERB]).toBeTruthy();
    // fewer last bullets with Reverb ≥ 3: fewer extra Shrapnel hits per Finale shot
    // one AWS shot per phase (its first hit marks)
    const mainShots =
      s.shots - s.swaps.filter((w) => w.from === "secondary").length;
    expect(s.extraHits / mainShots).toBeLessThan(a.extraHits / a.shots);
  });

  it("the mark of AWS.338 - Bullseye stays on the target over the switch (counterexample)", async () => {
    const b = build((x) => {
      x.weaponId = PIONEER;
      x.bonuses.weakspotHitRate = "30";
      x.loadout.secondary = {
        ...x.loadout.secondary,
        use: true,
        weaponId: BULLSEYE,
      };
      x.loadout.plan = {
        ...x.loadout.plan,
        mode: "manual",
        openShots: "1",
        refreshBelow: "",
        untilStatus: true,
      };
    });
    const s = (await simOfBuild(g, b))!;
    // one shot of the AWS (the first hit after the draw marks), then the main weapon
    expect(s.swaps).toHaveLength(1);
    const mark = s.windows.find((w) => w.kind === "mark")!;
    expect(mark.from).toBeLessThan(0.5);
    // 12 s from the hit, over the switch at about 0.3 s
    expect(mark.to).toBeGreaterThan(11.5);
    expect(s.byWeapon.secondary).toBeGreaterThan(0);
    expect(s.dps).toBeGreaterThan(s.plan!.baselineDps);
  });

  it("Long Axe before the fight: Fortress Warfare and Crit Rate from its trait tree", async () => {
    const b = build((x) => {
      x.weaponId = PIONEER;
      x.loadout.melee = { ...x.loadout.melee, use: true, weaponId: LONG_AXE };
      x.loadout.plan = { ...x.loadout.plan, mode: "manual", meleeHeavies: "1" };
    });
    const s = (await simOfBuild(g, b))!;
    expect(s.swaps[0]).toMatchObject({ from: "melee", to: "main" });
    const fw = s.windows.find((w) => w.kind === "fortress")!;
    // the area comes 1 s after the heavy hit (tree: delay 1 s) and lasts 5.11 s
    expect(fw.from).toBeLessThan(0.3);
    expect(fw.to).toBeGreaterThan(4.5);
    expect(fw.to).toBeLessThan(5.5);
    expect(s.preFight).toBeGreaterThan(0);
    expect(s.dps).toBeGreaterThan(s.plan!.baselineDps);
  });
});
