/**
 * The enemies of the game data as the target (lib/enemies.ts, lib/enemy-target.ts; see
 * docs/research.md, "Enemies"): the catalog, the HP formula against the numbers of the research,
 * the body parts, the immunity phases in the simulation, the replay log, older builds and the
 * optimizer's rating "Time to kill". The parts with the game data need gamefiles/.
 */
import { beforeAll, describe, expect, it } from "vitest";
import {
  defaultBuild,
  defaultEnemyState,
  defaultTarget,
  restoreBuild,
  type BuildData,
} from "../src/lib/builds";
import {
  buildEnemyCatalog,
  decodeCatalog,
  deltaCode,
  deltaDecode,
  encodeCatalog,
  enemyHp,
  simPhases,
  type EnemyCatalog,
  type EnemyEntry,
} from "../src/lib/enemies";
import { applyEnemy, simEnemyOf, skillPhasesOf } from "../src/lib/enemy-target";
import { computeDamage, type DamageInput } from "../src/lib/damage";
import {
  simulate,
  simulateLog,
  type SimInput,
  type SimSettings,
} from "../src/lib/simulation";
import { enemyHpAt, indexLog, logTotal } from "../src/lib/sim-replay";
import { BuffEvaluator } from "../src/lib/buff-effects";
import {
  analyzeBuff,
  buffKey,
  loadSimProgram,
  TreeRuntime,
} from "../src/lib/sim-tree";
import { loadGameContext } from "../src/components/calculator/calc-engine";
import {
  targetSpecOf,
  type GameContext,
} from "../src/components/calculator/build-calc";
import { simOfBuild } from "../src/components/calculator/sim-calc";
import { OptEngine } from "../src/components/calculator/optimizer-engine";
import { DEFAULT_OPT_SETTINGS } from "../src/lib/optimizer";
import { ARMOR_SLOTS } from "../src/lib/armor";
import { MOD_SLOTS } from "../src/lib/mods";
import { DUMMY_TARGET } from "../src/lib/target";
import { getTable, haveGameData, treeKeys } from "./game-tables";

describe("enemies: rules without the game data", () => {
  it("HP curves: delta coding round trip", () => {
    const hp = [350, 380, 0, 3120, 3120, 12480];
    expect(deltaDecode(deltaCode(hp))).toEqual(hp);
  });

  it("the weak part's factor counts only for weakspot hits, the body part's for the others", () => {
    const base: DamageInput = {
      attack: 1000,
      pellets: 1,
      rpm: 600,
      magazine: 30,
      reloadSeconds: 2,
      critRate: 0,
      critDmg: 0.5,
      weakspotDmg: 0.5,
      weaponDmg: 0,
      enemyDmg: 0,
      vulnerability: 0,
      weakspotHitRate: 0.3,
    };
    const plain = computeDamage(base);
    // Shadow Hound 420111: arms are weak parts ×10, the teeth are hard ×0.5
    const hound = computeDamage({
      ...base,
      target: { ...DUMMY_TARGET, partRate: 0.5, weakPartRate: 10 },
    });
    expect(hound.normal).toBeCloseTo(plain.normal * 0.5, 6);
    expect(hound.weakspot).toBeCloseTo(plain.weakspot * 10, 6);
    expect(hound.averageHit).toBeCloseTo(
      0.7 * plain.normal * 0.5 + 0.3 * plain.weakspot * 10,
      6,
    );
    // no weak part: no weakspot hits
    const none = computeDamage({
      ...base,
      target: { ...DUMMY_TARGET, weakspot: false },
    });
    expect(none.averageHit).toBeCloseTo(plain.normal, 6);
    // immune to weapon damage: the bullets deal nothing
    const immune = computeDamage({
      ...base,
      target: { ...DUMMY_TARGET, immune: ["weapon"] },
    });
    expect(immune.averageHit).toBe(0);
    // the enemy's own vulnerability adds to the build's
    const vuln = computeDamage({
      ...base,
      vulnerability: 0.1,
      target: { ...DUMMY_TARGET, vulnerability: 0.2 },
    });
    expect(vuln.normal).toBeCloseTo(
      computeDamage({ ...base, vulnerability: 0.3 }).normal,
      6,
    );
  });

  it("older builds: the target of a stored build is the training dummy with the same numbers", () => {
    const old = restoreBuild({
      target: { enemyClass: "elite", damageReduction: "20", partRate: "100" },
    });
    expect(old.target.enemy).toBeNull();
    expect(old.target.immune).toEqual([]);
    expect(old.target.vulnerability).toBe("0");
    expect(old.target.weakPartRate).toBe("");
    // the spec has no new fields: the damage model gets the object of older versions
    expect(Object.keys(targetSpecOf(old.target)).sort()).toEqual(
      Object.keys(DUMMY_TARGET).sort(),
    );
    expect(targetSpecOf(defaultTarget())).toEqual(DUMMY_TARGET);
    // no enemy: no enemy in the simulation
    expect(simEnemyOf(null, old.target)).toBeNull();
  });

  it("an HP check of the target: an assumption on the dummy, simulated with an enemy's HP", async () => {
    // a made-up buff: on a hit, Weapon DMG +30 % while the hit target has less than 50 % HP
    const nodes = {
      "0": {
        effect_params: { type: "NodeBuffNone", params: {} },
        event_action: { none_task_out: [1] },
      },
      "1": {
        effect_params: { type: "NodeAttackEvent", params: {} },
        event_action: { trigger: [2] },
      },
      "2": {
        effect_params: {
          type: "NodeBuffCheckerTask",
          params: {
            condition: [
              {
                type: "attr_percent_comp_checker",
                params: {
                  attribute_l: "hp",
                  attribute_r: "max_hp",
                  op: 3,
                  value: 50,
                },
              },
            ],
            condition_op: 1,
          },
        },
        event_action: { True: [3] },
        in_data_pin: { target_id: [1, "trigger", "victim"] },
      },
      "3": {
        effect_params: {
          type: "NodeChangeAttr",
          params: {
            change_attr: [
              { attribute: "attack_type_dam_add_rate_remote", value: 0.3 },
            ],
          },
        },
      },
    };
    const getTable = async (key: string) => {
      if (key === "buff/buff_data")
        return {
          "(900000000, 1)": {
            buff_params: { life_time: -1 },
            logic_tree_data: ["t900"],
          },
        };
      if (key === "data/buff_level_data") return {};
      if (key === "tree/t900")
        return { tree_info: { entry_node: 0 }, node_list: nodes };
      throw new Error(`${key} is not in the cache`);
    };
    const program = await loadSimProgram(
      new BuffEvaluator(getTable),
      [{ buffId: 900000000, level: 1 }],
      new Map(),
      () => 0,
    );
    const key = buffKey(900000000, 1);
    expect(analyzeBuff(program, key).assumed.length).toBeGreaterThan(0);
    expect(analyzeBuff(program, key, { targetHp: true }).assumed).toEqual([]);
    const changes = (hp: number | undefined) => {
      const rt = new TreeRuntime(program, {
        now: () => 0,
        chance: () => false,
        pick: () => 0,
        attr: () => 0,
        property: () => undefined,
        addAmmo: () => {},
        keywordProc: () => {},
        schedule: () => {},
        weaponType: 1,
        ...(hp !== undefined ? { targetHp: () => hp } : {}),
      });
      rt.addBuff(rt.def(900000000, 1)!, "self", "self", 1, -1);
      rt.emit({
        kind: "attack",
        attacker: "self",
        victim: "enemy",
        weak: false,
        crit: false,
        keyword: 0,
        formula: 2,
        damage: 100,
        falloff: 1,
      });
      return rt
        .attrChanges("self", true)
        .filter((c) => c.attr === "attack_type_dam_add_rate_remote").length;
    };
    expect(changes(40)).toBe(1);
    expect(changes(80)).toBe(0);
    // the dummy: full HP (as before)
    expect(changes(undefined)).toBe(0);
  });

  it("skill phases of the user: evenly spaced HP shares", () => {
    const s = {
      ...defaultEnemyState("1"),
      skillPhases: "2",
      skillSeconds: "5",
    };
    expect(skillPhasesOf(s).map((p) => p.at)).toEqual([0.6667, 0.3333]);
    expect(skillPhasesOf({ ...s, skillSeconds: "" })).toEqual([]);
  });

  it("the HP pool and a phase in a plain fight (synthetic input)", () => {
    // 100 damage per shot, 10 shots per second, no reload: 1,000 HP die at 0.9 s (10th shot at 0.9 s)
    const input = (enemy: SimInput["enemy"]): SimInput => ({
      base: {
        attack: 100,
        pellets: 1,
        rpm: 600,
        magazine: 1000,
        reloadSeconds: 2,
        critRate: 0,
        critDmg: 0,
        weakspotDmg: 0,
        weaponDmg: 0,
        enemyDmg: 0,
        vulnerability: 0,
        weakspotHitRate: 0,
      },
      totals: {} as SimInput["totals"],
      keywordStatus: 0,
      keywordBuffId: 0,
      trigger: "chance",
      program: { buffs: {}, attrInit: {} } as unknown as SimInput["program"],
      roots: [],
      track: [],
      weaponType: 1,
      ...(enemy ? { enemy } : {}),
    });
    const s: SimSettings = {
      duration: 60,
      hitRate: 1,
      weakspotRate: 0,
      mode: "expected",
      runs: 1,
      seed: 1,
    };
    const dummy = simulate(input(undefined), s);
    expect(dummy.kill).toBeUndefined();
    const perShot = dummy.total / dummy.shots;
    const hp = perShot * 10;
    const r = simulate(input({ hp, phases: [], endOnKill: true }), s);
    expect(r.kill!.at).toBeCloseTo(0.9, 6);
    expect(r.total).toBeCloseTo(hp, 6);
    expect(r.settings.duration).toBeCloseTo(0.9, 6);
    expect(r.dps).toBeCloseTo(hp / 0.9, 6);
    // an HP lock at 50 % for 2 s from 50 % (the 5th shot at 0.4 s): the 19 shots of 0.5 … 2.3 s deal
    // 0, the 5 shots from 2.4 s kill
    const p = simulate(
      input({
        hp,
        phases: [{ kind: "lock", at: 0.5, lock: 0.5, seconds: 2 }],
        endOnKill: true,
      }),
      s,
    );
    expect(p.kill!.at).toBeCloseTo(2.8, 6);
    expect(p.total).toBeCloseTo(hp, 6);
    expect(p.kill!.lost).toBeCloseTo(perShot * 19, 6);
    expect(p.kill!.immune).toBeCloseTo(2, 1);
    expect(p.kill!.phases).toHaveLength(1);
    // the fight runs its duration: the same kill, the DPS over 60 s
    const on = simulate(input({ hp, phases: [], endOnKill: false }), s);
    expect(on.kill!.at).toBeCloseTo(0.9, 6);
    expect(on.settings.duration).toBe(60);
    expect(on.total).toBeCloseTo(hp, 6);
    // the floor: an enemy that never dies
    const floor = simulate(
      input({ hp, phases: [], floor: 1, endOnKill: true }),
      s,
    );
    expect(floor.kill!.at).toBeNull();
    expect(floor.total).toBe(0);
  });
});

describe.skipIf(!haveGameData)("enemies with the game data", () => {
  let c: EnemyCatalog;
  let g: GameContext;
  const by = (id: string) => c.enemies.find((e) => e.id === id)!;
  const hp = (
    e: EnemyEntry,
    mode: string,
    over: Partial<{ grade: number; players: number; stage: number }> = {},
  ) =>
    enemyHp(c, e, {
      id: e.id,
      mode,
      level: 50,
      grade: 0,
      players: 1,
      stage: 0,
      ...over,
    }).total;
  beforeAll(async () => {
    c = await buildEnemyCatalog((k) => getTable(k).catch(() => null));
    g = await loadGameContext(getTable, null, async () =>
      treeKeys("behavior_sco_me"),
    );
  });

  it("the catalog: every enemy class, HP curves, a compact blob", () => {
    expect(c.enemies.length).toBeGreaterThan(700);
    expect(new Set(c.enemies.map((e) => e.cls))).toEqual(new Set([1, 2, 3, 5]));
    const blob = encodeCatalog(c);
    // the HP rows (116,000 rows of combat_property_inner_*) as curves: well below 1 MB
    expect(blob.length).toBeLessThan(1_000_000);
    expect(decodeCatalog(blob)!.enemies.length).toBe(c.enemies.length);
    expect(c.inputs).toContain("data/combat_property_inner_boss");
    expect(c.inputs).toContain("data/unit_triggers/infected");
    // codex icons (boss_icon_*.png) by prototype
    expect(by("911730").icon).toMatch(/^boss_icon_/);
    expect(c.enemies.filter((e) => e.icon).length).toBeGreaterThan(100);
  });

  it("HP: the numbers of the research (level 50)", () => {
    const gnawer = by("210111");
    expect(hp(gnawer, "01")).toBe(12_480);
    expect(hp(gnawer, "02")).toBe(24_710);
    expect(hp(gnawer, "01", { players: 4 })).toBe(24_960);
    const hound = by("420110");
    expect(hp(hound, "01")).toBe(843_550);
    expect(hp(hound, "02")).toBe(5_904_840);
    // grade 7 (×1.18) and four players of the open world (boss ×2.4)
    expect(hp(hound, "01", { grade: 7 })).toBe(995_389);
    expect(hp(hound, "01", { players: 4 })).toBe(2_024_520);
    // a scenario difficulty adds its factor (S − 1): 1009 ×1.63 for a boss of level 50 (assumption: the sum)
    const s = c.stages.find((x) => x.id === 1009)!;
    const row = s.rows.find(([t, lo, hi]) => t === 3 && lo <= 50 && hi >= 50)!;
    expect(hp(hound, "01", { stage: 1009 })).toBe(
      Math.round(843_550 * (1 + (row[3] - 1))),
    );
  });

  it("body parts and the defense of the init buffs", () => {
    // Shadow Hound 420111: arms weak ×10, teeth hard ×0.5
    expect(by("420111").parts).toEqual(
      expect.arrayContaining([
        ["l_arm", 1, 10],
        ["tooth", 2, 0.5],
      ]),
    );
    // Manibus 440112: the flowers weak ×2, the body ×0.1
    const manibus = by("440112");
    expect(manibus.parts).toEqual(
      expect.arrayContaining([
        ["flower_1", 1, 2],
        ["new_body", 0, 0.1],
      ]),
    );
    // Hot Rock Ore 613035: 90 % elemental resistances
    expect(by("613035").defense?.resist).toEqual({
      blaze: 0.9,
      frost: 0.9,
      shock: 0.9,
      blast: 0.9,
    });
    // choosing it sets the target section
    const b = defaultBuild();
    applyEnemy(b.target, g.enemies!, defaultEnemyState("440112"));
    expect(b.target.enemyClass).toBe("boss");
    expect(b.target.species).toBe("greatOnes");
    expect(b.target.partRate).toBe("10");
    expect(b.target.weakPartRate).toBe("200");
    applyEnemy(b.target, g.enemies!, defaultEnemyState("613035"));
    expect(b.target.blazeResist).toBe("90");
    // the Manikin of the game (700009): an HP lock at 100 %, it never dies
    expect(by("700009").floor).toBe(1);
  });

  it("immunity phases: Calamity Owl locks its HP at 49 % for 40 s from 50 %", () => {
    const owl = by("911730");
    expect(simPhases(owl)).toEqual([
      { kind: "lock", at: 0.5, lock: 0.49, seconds: 40, buff: "530032137" },
    ]);
    // Manibus 440114: 50 % for 5 s after 51 %
    expect(simPhases(by("440114"))).toEqual([
      { kind: "lock", at: 0.51, lock: 0.5, seconds: 5, buff: "5600043049" },
    ]);
  });

  const OWL_HP = "60000";
  const build = (patch: (b: BuildData) => void = () => {}) => {
    const b = defaultBuild();
    b.weaponId = "13111301"; // DE.50 - Wildfire
    b.bonuses.weakspotHitRate = "30";
    patch(b);
    return b;
  };
  const owl = (phases: boolean) =>
    build((b) => {
      applyEnemy(b.target, g.enemies!, {
        ...defaultEnemyState("911730"),
        hp: OWL_HP,
        phases,
      });
    });

  it("the simulation: the lock of Calamity Owl adds its time to the kill, the triggers run in it", async () => {
    const off = (await simOfBuild(g, owl(false)))!;
    const on = (await simOfBuild(g, owl(true)))!;
    expect(off.kill!.hp).toBe(60_000);
    expect(off.kill!.at).not.toBeNull();
    expect(on.kill!.at).not.toBeNull();
    // the lock holds the HP at 49 % until 40 s after 50 %: about 40 s more (less the time from 50 to 49 %)
    const extra = on.kill!.at! - off.kill!.at!;
    expect(extra).toBeGreaterThan(38);
    expect(extra).toBeLessThan(40.5);
    expect(on.kill!.immune).toBeGreaterThan(35);
    expect(on.kill!.lost).toBeGreaterThan(0);
    // the damage up to the kill is the HP (the last hit counts the rest)
    expect(on.total).toBeCloseTo(60_000, 0);
    // the gun keeps shooting in the lock: shots of the 40 s
    expect(on.shots).toBeGreaterThan(off.shots + 40);
    expect(on.settings.duration).toBeCloseTo(on.kill!.at!, 6);
    expect(on.timeline.length).toBe(Math.ceil(on.kill!.at!));
  });

  it("the replay log: the HP falls to 0 at the kill, the hits of the lock deal 0", async () => {
    const b = owl(true);
    const view = (await simOfBuild(g, b))!;
    let captured: { input: SimInput; settings: SimSettings } | null = null;
    await simOfBuild(g, b, async (input, settings) => {
      captured = { input, settings };
      return simulate(input, settings);
    });
    const cap = captured as unknown as {
      input: SimInput;
      settings: SimSettings;
    };
    const log = simulateLog(cap.input, cap.settings, view);
    expect(log.enemy!.hp).toBe(60_000);
    expect(log.enemy!.killAt).toBeCloseTo(view.kill!.at!, 6);
    expect(logTotal(log)).toBeCloseTo(view.total, 3);
    const ix = indexLog(log);
    expect(enemyHpAt(ix, log.end)).toBeCloseTo(0, 3);
    const ph = log.enemy!.phases[0];
    const zero = log.events.filter(
      (e) => e.k === "hit" && e.t > ph.from + 1 && e.t < ph.to - 1,
    );
    expect(zero.length).toBeGreaterThan(0);
    expect(zero.every((e) => e.k === "hit" && e.dmg === 0)).toBe(true);
  });

  it("a full skill phase stops the hit events (no keyword procs), a low one does not", async () => {
    // ACS12 - Pyroclasm Starter: Burn on hit (procs from the trees)
    const shotgun = (full: boolean) =>
      build((b) => {
        b.weaponId = "13234301";
        applyEnemy(b.target, g.enemies!, {
          ...defaultEnemyState("210111"),
          hp: "200000",
          skillPhases: "1",
          skillSeconds: "10",
          skillFull: full,
        });
      });
    const low = (await simOfBuild(g, shotgun(false)))!;
    const full = (await simOfBuild(g, shotgun(true)))!;
    expect(low.kill!.phases.map((p) => p.skill)).toEqual([true]);
    expect(full.procs).toBeLessThan(low.procs);
  });

  it("older builds give the same simulation (no enemy)", async () => {
    const b = build();
    const a = (await simOfBuild(g, b))!;
    const again = (await simOfBuild(
      g,
      restoreBuild(JSON.parse(JSON.stringify(b))),
    ))!;
    expect(a.kill).toBeUndefined();
    expect(again.dps).toBe(a.dps);
    expect(a.settings.duration).toBe(60);
  });

  it("the optimizer rates the time to kill", async () => {
    const b = build((x) => {
      applyEnemy(x.target, g.enemies!, {
        ...defaultEnemyState("210111"),
        untilKill: false,
      });
    });
    const e = await OptEngine.create(g, b, {
      ...DEFAULT_OPT_SETTINGS,
      mode: "kill",
      axes: {
        hides: false,
        cradle: false,
        calib: false,
        food: false,
        secMod: false,
      },
      pins: { mods: [...MOD_SLOTS], armor: [...ARMOR_SLOTS] },
    });
    const [score] = await e.score([e.currentGenome()], "final");
    const d = await e.detail(e.currentGenome());
    // each fight ends with the kill (also when the build lets it run its duration)
    const sim = (await simOfBuild(
      g,
      build((x) =>
        applyEnemy(x.target, g.enemies!, defaultEnemyState("210111")),
      ),
    ))!;
    expect(d.killAt).toBeCloseTo(sim.kill!.at!, 6);
    expect(score).toBeCloseTo(12_480 / sim.kill!.at!, 3);
    // "Take over" keeps the user's setting of the enemy
    expect(e.cleanBuild(e.currentGenome()).target.enemy!.untilKill).toBe(false);
  });
});
