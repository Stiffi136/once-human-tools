/**
 * The melee kill trigger (see docs/research.md, "Melee kill trigger"): the player breaks an ice cube
 * (Sticky Ice Crystal) with the melee weapon; the kill runs the kill paths of the logic trees
 * (NodeKillEvent, kill_checker) and their buffs work for the gun. Hand-made trees; the real
 * weapons and mods (Kukri, Ferocious Charge) need gamefiles/, else skipped.
 */
import { describe, expect, it } from "vitest";
import { armorContext } from "../src/components/calculator/armor-view";
import type { GameContext } from "../src/components/calculator/build-calc";
import {
  CUBE_HP_PER_PSI,
  killCheck,
} from "../src/components/calculator/kill-calc";
import { modContext } from "../src/components/calculator/mod-view";
import {
  modEffectKey,
  simOfBuild,
} from "../src/components/calculator/sim-calc";
import { loadArmor } from "../src/lib/armor";
import { BuffEvaluator } from "../src/lib/buff-effects";
import { defaultBuild, restoreBuild, type BuildData } from "../src/lib/builds";
import { computeDamage, type DamageInput } from "../src/lib/damage";
import { loadKeywords } from "../src/lib/keywords";
import { emptyTotals, loadMods } from "../src/lib/mods";
import {
  analyzeBuff,
  buffKey,
  killOf,
  type SimBuffDef,
  type SimNode,
  type SimProgram,
} from "../src/lib/sim-tree";
import {
  cleanPlan,
  DEFAULT_SIM_SETTINGS,
  MAIN_ONLY,
  simulate,
  type SimInput,
  type SimKill,
  type SimMeleeArm,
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

/** A trait as Wilderness Hunter: a melee kill casts buff `cast` on the holder. */
const onKill = (id: number, cast: number, args: object): SimBuffDef =>
  buff(id, {
    0: { type: "NodeBuffNone", out: { none_task_out: [1] } },
    1: {
      type: "NodeKillEvent",
      params: { check_args: args },
      out: { trigger: [2] },
    },
    2: {
      type: "NodeCastBuffToTarget",
      params: { buff_id: cast },
      pins: { target_uid: [3, "utility", "holder_uid"] },
    },
    3: { type: "NodeGetHolderUid" },
  });

/** Final DMG +30 % and Crit Rate +15 % for 10 s (as 599002500). */
const killBuff = (id: number): SimBuffDef =>
  buff(
    id,
    {
      0: { type: "NodeBuffNone", out: { none_task_out: [1] } },
      1: {
        type: "NodeChangeAttr",
        params: {
          change_attr: [
            { attribute: "final_dam_add_rate", value: 0.3, value_type: 1 },
            { attribute: "crit_rate", value: 0.15, value_type: 1 },
          ],
        },
      },
    },
    { life: 10 },
  );

const BASE: DamageInput = {
  attack: 100,
  pellets: 1,
  rpm: 600,
  magazine: 1000,
  reloadSeconds: 2,
  critRate: 0,
  critDmg: 0.5,
  weakspotDmg: 0,
  weaponDmg: 0,
  enemyDmg: 0,
  vulnerability: 0,
  weakspotHitRate: 0,
};

const KILL: SimKill = {
  lightTime: 0.5,
  heavyTime: 1,
  lightSwings: 1,
  heavySwings: 1,
  lightHit: 1000,
  heavyHit: 2000,
};

const program: SimProgram = {
  buffs: {
    [buffKey(30, 1)]: onKill(30, 31, {
      formula_attack_type: [1],
      target_type: [98],
      target_negate: true,
    }),
    [buffKey(31, 1)]: killBuff(31),
  },
  attrInit: {},
};

const meleeArm = (kill: SimKill | null): SimMeleeArm => ({
  base: { ...BASE, magazine: 1 },
  totals: emptyTotals(),
  keywordStatus: 0,
  keywordBuffId: 0,
  trigger: "tree",
  roots: [{ buffId: 30, level: 1 }],
  weaponType: 9,
  equipTime: 0.45,
  unequipTime: 0.3,
  recovery: 0,
  heavyDamage: 0,
  kill,
});

const input = (kill: SimKill | null, plan: Partial<SwapPlan>): SimInput => ({
  base: BASE,
  totals: emptyTotals(),
  keywordStatus: 0,
  keywordBuffId: 0,
  trigger: "tree",
  program,
  roots: [],
  track: [],
  weaponType: 0,
  loadout: {
    mainRoots: [],
    mainEquipTime: 0.5,
    mainUnequipTime: 0.2,
    mainRecovery: 0,
    secondary: null,
    melee: meleeArm(kill),
    plan: { mode: "manual", plan: { ...MAIN_ONLY, ...plan } },
  },
});

const settings = (duration: number) => ({ ...DEFAULT_SIM_SETTINGS, duration });

describe("melee kill trigger (hand-made trees)", () => {
  it("a kill path is an assumption without kills and simulated with the melee kills", () => {
    const key = buffKey(30, 1);
    const without = analyzeBuff(program, key, { switching: true });
    expect(without.never).toEqual(["kill"]);
    const kills = [killOf(false), killOf(true)];
    const withKills = analyzeBuff(program, key, { switching: true, kills });
    expect(withKills.never).toEqual([]);
    expect(withKills.unsupported).toEqual([]);
    // a kill check that leaves out destructible objects (target_type 4) stays an assumption
    const noObjects: SimProgram = {
      ...program,
      buffs: {
        ...program.buffs,
        [buffKey(30, 1)]: onKill(30, 31, {
          target_type: [4, 98],
          target_negate: true,
        }),
      },
    };
    expect(
      analyzeBuff(noObjects, key, { switching: true, kills }).never,
    ).toEqual(["kill"]);
    // weapon kills (formula 2) and heavy kills only
    const heavyOnly: SimProgram = {
      ...program,
      buffs: {
        ...program.buffs,
        [buffKey(30, 1)]: onKill(30, 31, {
          formula_attack_type: [1],
          sub_melee_attack_type: [2],
        }),
      },
    };
    expect(
      analyzeBuff(heavyOnly, key, { kills: [killOf(false)] }).never,
    ).toEqual(["kill"]);
    expect(
      analyzeBuff(heavyOnly, key, { kills: [killOf(true)] }).never,
    ).toEqual([]);
  });

  it("a kill before the fight gives the gun Final DMG +30 % and Crit Rate +15 % for 10 s", () => {
    const off = simulate(input(null, { preKills: 1 }), settings(30));
    const on = simulate(input(KILL, { preKills: 1 }), settings(30));
    // the switch off: no melee weapon, no kill, the fight of the main weapon alone
    expect(off.kills).toEqual([]);
    expect(off.segments.map((x) => x.arm)).toEqual(["main"]);
    // one light kill: draw 0.45 s ... the hit 0.5 s after the draw, then the switch (0.3 + 0.5 s)
    expect(on.kills).toHaveLength(1);
    expect(on.kills[0].at).toBeCloseTo(-0.8, 6);
    expect(on.killBuffs.map((x) => x.id)).toEqual([31]);
    const w = on.windows.filter((x) => x.kind === "kill");
    expect(w).toHaveLength(1);
    expect(w[0].to).toBeCloseTo(9.2, 1);
    expect(on.killBuffs[0].uptime).toBeCloseTo(9.2 / 30, 2);
    // the damage of a shot while the buff lasts, and after it
    const shot = computeDamage(BASE).averageShot;
    const buffed = computeDamage({
      ...BASE,
      critRate: 0.15,
      finalDmg: 0.3,
    }).averageShot;
    expect(buffed / shot).toBeCloseTo(1.3 * (1 + 0.15 * 0.5), 6);
    // 10 shots per second; the buff ends at 9.2 s (the shot at exactly 9.2 s may count either way)
    expect(on.timeline[3].weapon).toBeCloseTo(10 * buffed, 6);
    expect(on.timeline[20].weapon).toBeCloseTo(10 * shot, 6);
    expect(off.timeline[3].weapon).toBeCloseTo(10 * shot, 6);
    // the kill hit the cube, not the target: no damage before the fight
    expect(on.preFight).toBe(0);
  });

  it("a kill cycle keeps the time of each step: switch, swing, switch back", () => {
    const r = simulate(
      input(KILL, { killCycle: "every", killEvery: 10 }),
      settings(60),
    );
    expect(r.kills.length).toBeGreaterThanOrEqual(5);
    // kills at least 10 s apart (the next phase starts so that the kill comes 10 s after the last one)
    for (let i = 1; i < r.kills.length; i++)
      expect(r.kills[i].at - r.kills[i - 1].at).toBeGreaterThanOrEqual(
        10 - 1e-6,
      );
    // each phase: main -> melee (0.2 + 0.45 s), one swing (0.5 s), melee -> main (0.3 + 0.5 s)
    const toMelee = r.swaps.filter((x) => x.to === "melee");
    expect(toMelee.length).toBe(r.kills.length);
    for (const [i, sw] of toMelee.entries()) {
      expect(sw.time).toBeCloseTo(0.65, 6);
      expect(r.kills[i].at).toBeCloseTo(sw.at + 0.65 + 0.5, 6);
      const back = r.swaps.find((x) => x.from === "melee" && x.at >= sw.at)!;
      expect(back.at).toBeCloseTo(r.kills[i].at, 6);
      expect(back.time).toBeCloseTo(0.8, 6);
    }
    // the segments fill the fight
    const sum = r.segments.reduce(
      (a, x) => a + (x.to - Math.max(0, x.from)),
      0,
    );
    expect(sum).toBeCloseTo(60, 6);
    // a cube that needs two hits: two swings
    const two = simulate(
      input({ ...KILL, lightSwings: 2 }, { killCycle: "every", killEvery: 10 }),
      settings(60),
    );
    const sw = two.swaps.find((x) => x.to === "melee")!;
    expect(two.kills[0].at).toBeCloseTo(sw.at + 0.65 + 2 * 0.5, 6);
  });

  it("at an empty magazine: the kill first, then the reload", () => {
    const r = simulate(input(KILL, { killCycle: "reload" }), {
      ...settings(20),
    });
    // magazine 1000 at 600 RPM: never empty in 20 s
    expect(r.kills).toEqual([]);
    const small = {
      ...input(KILL, { killCycle: "reload" }),
      base: { ...BASE, magazine: 30 },
    };
    const s = simulate(small, settings(20));
    // 30 shots (3 s), the kill, back, the reload (2 s), 30 shots ...
    expect(s.kills.length).toBeGreaterThanOrEqual(3);
    expect(s.reloads).toBeGreaterThanOrEqual(s.kills.length - 1);
    const first = s.swaps.find((x) => x.to === "melee")!;
    expect(first.at).toBeCloseTo(29 * 0.1, 6);
    // back with the empty magazine: the reload (2 s) before the next shot
    const back = s.swaps.find((x) => x.from === "melee")!;
    const mainAgain = s.segments.filter((x) => x.arm === "main")[1];
    expect(mainAgain.from).toBeCloseTo(back.at + back.time, 6);
    expect(s.shots).toBeLessThanOrEqual(30 * (s.reloads + 1));
  });

  it("the search tries kills only with the switch", () => {
    const auto = (kill: SimKill | null): SimInput => ({
      ...input(kill, {}),
      loadout: { ...input(kill, {}).loadout!, plan: { mode: "auto" } },
    });
    const off = simulate(auto(null), settings(60));
    expect(off.plan!.plan.preKills).toBe(0);
    expect(off.plan!.plan.killCycle).toBe("off");
    const on = simulate(auto(KILL), settings(60));
    expect(on.kills.length).toBeGreaterThan(0);
    expect(on.dps).toBeGreaterThan(off.dps * 1.1);
  });

  it("cleans the kill settings of a plan", () => {
    expect(cleanPlan({})).toMatchObject({
      preKills: 0,
      killHeavy: false,
      killCycle: "off",
      killEvery: 10,
    });
    expect(
      cleanPlan({ preKills: 9, killCycle: "x" as never, killEvery: -1 }),
    ).toMatchObject({
      preKills: 3,
      killCycle: "off",
      killEvery: 1,
    });
  });
});

describe("builds: the melee kill switch", () => {
  it("older builds get the switch off and the default plan of the kills", () => {
    const old = restoreBuild({
      weaponId: "x",
      loadout: {
        melee: { use: true, weaponId: "13910401", tier: 5, star: 2 },
        plan: { mode: "manual", meleeHeavies: "2", openShots: "0" },
      },
    });
    expect(old.loadout.melee).toEqual({
      use: true,
      weaponId: "13910401",
      tier: 5,
      star: 2,
      kill: false,
      lightTime: "",
      heavyTime: "",
    });
    expect(old.loadout.plan).toMatchObject({
      meleeHeavies: "2",
      preKills: "1",
      killHeavy: false,
      killCycle: "every",
      killEvery: "10",
    });
    // stored and read again
    const b = defaultBuild();
    b.loadout.melee = {
      ...b.loadout.melee,
      kill: true,
      lightTime: "0.4",
      heavyTime: 1.2 as never,
    };
    b.loadout.plan = {
      ...b.loadout.plan,
      preKills: "2",
      killHeavy: true,
      killCycle: "reload",
      killEvery: 8 as never,
    };
    const r = restoreBuild(JSON.parse(JSON.stringify(b)));
    expect(r.loadout.melee).toMatchObject({
      kill: true,
      lightTime: "0.4",
      heavyTime: "1.2",
    });
    expect(r.loadout.plan).toMatchObject({
      preKills: "2",
      killHeavy: true,
      killCycle: "reload",
      killEvery: "8",
    });
    expect(
      restoreBuild({ loadout: { plan: { killCycle: "always" } } }).loadout.plan
        .killCycle,
    ).toBe("every");
  });
});

// ---------------------------------------------------------------- real weapons

describe.skipIf(!haveGameData)("melee kill trigger with the game data", () => {
  let g: GameContext;
  const PIONEER = "13421201"; // KAM - Pioneer
  const PYRO = "13234301"; // ACS12 - Pyroclasm Starter (Burn: Psi Intensity)
  const KUKRI = "13910401";
  const HUNTER = 599002500; // Wilderness Hunter: Final DMG +30 %, Crit Rate +15 %
  const HUNTER_PSI = 599003300; // heavy kill: Psi Intensity +20 %
  const FEROCIOUS_CHARGE = "2400746"; // shoes: a kill within 10 m: Weapon / Status DMG +20 % for 8 s
  const FEROCIOUS_BUFF = 589414100;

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
    const k = g.melee!.get(KUKRI)!;
    expect(k.tiers.map((x) => x.attack)).toEqual([202, 311, 498, 778, 1183]);
    expect(k.comboRates).toEqual([1, 1, 1.2]);
    expect(k.heavyRate).toBe(2);
    expect([k.equipTime, k.unequipTime]).toEqual([0.45, 0.3]);
  });

  const build = (
    weaponId: string,
    kill: boolean,
    plan: Partial<BuildData["loadout"]["plan"]> | null,
    patch: (b: BuildData) => void = () => {},
  ): BuildData => {
    const b = defaultBuild();
    b.weaponId = weaponId;
    b.loadout.melee = { ...b.loadout.melee, use: true, weaponId: KUKRI, kill };
    if (plan)
      b.loadout.plan = {
        ...b.loadout.plan,
        mode: "manual",
        meleeHeavies: "0",
        ...plan,
      };
    patch(b);
    return b;
  };

  it("Kukri: a kill gives the gun Final DMG +30 % and Crit Rate +15 % for 10 s", async () => {
    // a fight of 8 s inside the buff of the kill before the fight
    const short = (b: BuildData) => ((b.sim.duration = "8"), b);
    const plan = { preKills: "1", killCycle: "off" as const };
    const off = (await simOfBuild(g, short(build(PIONEER, false, plan))))!;
    const on = (await simOfBuild(g, short(build(PIONEER, true, plan))))!;
    expect(off.kills).toEqual([]);
    expect(on.kills).toHaveLength(1);
    expect(on.killInfo[HUNTER].effects).toEqual([
      { bucket: "finalDmg", value: 0.3 },
      { bucket: "critRate", value: 0.15 },
    ]);
    expect(on.killBuffs.map((x) => x.id)).toEqual([HUNTER]);
    expect(on.killBuffs[0].uptime).toBeCloseTo(1, 6);
    // the gun's shots: Final DMG ×1.3 and +15 % crit rate on the expected damage of a shot
    const w = g.weapons.get(PIONEER)!;
    const star = w.stars[0];
    const crit = (cr: number) => 1 + cr * star.critDmg;
    const ratio = on.split.weapon / off.split.weapon;
    expect(ratio).toBeCloseTo(
      (1.3 * crit(star.critRate + 0.15)) / crit(star.critRate),
      3,
    );
    // the window of the buff: 10 s from the kill
    const kw = on.windows.find((x) => x.kind === "kill" && x.buff === HUNTER)!;
    expect(kw.from).toBe(0);
    const long = (await simOfBuild(g, build(PIONEER, true, plan)))!;
    const lw = long.windows.find(
      (x) => x.kind === "kill" && x.buff === HUNTER,
    )!;
    expect(lw.to - long.kills[0].at).toBeCloseTo(10, 1);
  });

  it("Kukri: a heavy kill adds Psi Intensity +20 % for 10 s", async () => {
    const plan = (heavy: boolean) => ({
      preKills: "1",
      killCycle: "off" as const,
      killHeavy: heavy,
    });
    const psi = (b: BuildData) => {
      b.bonuses.psi = "1000";
      b.sim.duration = "8";
    };
    const light = (await simOfBuild(g, build(PYRO, true, plan(false), psi)))!;
    const heavy = (await simOfBuild(g, build(PYRO, true, plan(true), psi)))!;
    expect(light.killBuffs.map((x) => x.id)).toEqual([HUNTER]);
    expect(heavy.killBuffs.map((x) => x.id).sort()).toEqual([
      HUNTER,
      HUNTER_PSI,
    ]);
    expect(heavy.killInfo[HUNTER_PSI].effects).toEqual([
      { bucket: "psiPct", value: 0.2 },
    ]);
    expect(heavy.kills[0].heavy).toBe(true);
    // Burn deals Psi Intensity × base: +20 % on the damage over time (the gun's hits stay)
    expect(heavy.split.dot / light.split.dot).toBeCloseTo(1.2, 2);
    expect(heavy.split.weapon).toBeCloseTo(light.split.weapon, 6);
  });

  it("Ferocious Charge starts with the kill (simulated, not the uptime of the user)", async () => {
    const withMod = (b: BuildData) => {
      const s = g.mods!.byCode.get(FEROCIOUS_CHARGE)!.slot;
      b.mods.find((x) => x.slot === s)!.code = FEROCIOUS_CHARGE;
    };
    const key = modEffectKey(
      g.mods!.byCode.get(FEROCIOUS_CHARGE)!.slot,
      "core:0",
    );
    const plan = {
      preKills: "1",
      killCycle: "every" as const,
      killEvery: "10",
    };
    const off = (await simOfBuild(g, build(PIONEER, false, plan, withMod)))!;
    expect(off.effectInfo[key].mode).toBe("assumed");
    const on = (await simOfBuild(g, build(PIONEER, true, plan, withMod)))!;
    expect(on.effectInfo[key].mode).toBe("simulated");
    // 8 s after each kill, a kill every 10 s
    const fc = on.killBuffs.find((x) => x.id === FEROCIOUS_BUFF)!;
    expect(fc.uptime).toBeGreaterThan(0.7);
    expect(fc.uptime).toBeLessThan(0.85);
    expect(on.effectInfo[key].active).toBeCloseTo(fc.uptime, 2);
    expect(on.killInfo[FEROCIOUS_BUFF].effects.map((x) => x.bucket)).toContain(
      "weaponDmg",
    );
  });

  it("the switch off changes nothing: the plan's kills are ignored, the numbers stay", async () => {
    const plan = {
      preKills: "2",
      killCycle: "every" as const,
      killEvery: "8",
      killHeavy: true,
    };
    const offKills = (await simOfBuild(g, build(PIONEER, false, plan)))!;
    const plain = (await simOfBuild(
      g,
      build(PIONEER, false, { preKills: "0", killCycle: "off" }),
    ))!;
    expect(offKills.dps).toBe(plain.dps);
    expect(offKills.kills).toEqual([]);
    expect(offKills.killBuffs).toEqual([]);
    // no melee weapon in hand: the fight of the main weapon alone
    const alone = (await simOfBuild(g, restoreBuild({ weaponId: PIONEER })))!;
    expect(offKills.dps).toBeCloseTo(alone.dps, 6);
    // automatic plan without the switch: no kill settings
    const auto = (await simOfBuild(g, build(PIONEER, false, null)))!;
    expect(auto.plan!.plan).toMatchObject({ preKills: 0, killCycle: "off" });
  });

  it("the best plan with the switch: kills in the fight, the buff most of the time", async () => {
    const auto = (await simOfBuild(g, build(PIONEER, true, null)))!;
    const base = auto.plan!.baselineDps;
    expect(auto.kills.length).toBeGreaterThan(3);
    expect(auto.plan!.plan.killCycle).not.toBe("off");
    expect(auto.dps).toBeGreaterThan(base * 1.1);
    expect(auto.killBuffs.find((x) => x.id === HUNTER)!.uptime).toBeGreaterThan(
      0.85,
    );
  });

  it("the cube check: 2.5 × Psi Intensity against the hits of the Kukri", () => {
    const k = g.melee!.get(KUKRI)!;
    const w = g.weapons.get(PIONEER)!;
    const mi: DamageInput = { ...BASE, psiIntensity: 400, psiPct: 0 };
    const c = killCheck(k, { tier: 5, star: 1 }, mi, w.stars[0]);
    expect(c.cubeHp).toBe(CUBE_HP_PER_PSI * 400);
    // tier 5: 1,183 Attack; light ×1.0, heavy ×2.0 (the formula's own factors on top)
    expect(c.heavy / c.light).toBeCloseTo(2, 6);
    expect(c.lightSwings).toBe(c.light >= 1000 ? 1 : Math.ceil(1000 / c.light));
    // a strong build: the cube needs more hits
    const strong = killCheck(
      k,
      { tier: 1, star: 1 },
      { ...mi, psiIntensity: 4000 },
      w.stars[0],
    );
    expect(strong.lightSwings).toBeGreaterThan(1);
    expect(strong.heavySwings).toBeLessThanOrEqual(strong.lightSwings);
  });
});
