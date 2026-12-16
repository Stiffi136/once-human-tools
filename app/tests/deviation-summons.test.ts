/**
 * The skills of the combat deviations beyond Butterfly's Emissary: groups of hits that repeat (a field that
 * checks again, a summon's loop), a field that moves away from the player, debuffs of the hits on the
 * target, the weapon drawn again after a cast (the weapon switch state), Deviant Power from the trees
 * (NodeBuffDeviationContainment); Snow Sprite (Snowsprite) and Voodoo Doll from the game data. See
 * docs/research.md, "Summons of the skills" and "The cast and the weapon switch state".
 */
import { beforeAll, describe, expect, it } from "vitest";
import { loadGameContext } from "../src/components/calculator/calc-engine";
import { type GameContext } from "../src/components/calculator/build-calc";
import { simOfBuild } from "../src/components/calculator/sim-calc";
import {
  defaultBuild,
  defaultDeviationState,
  type BuildData,
} from "../src/lib/builds";
import { computeDamage, type DamageInput } from "../src/lib/damage";
import {
  aiBehaviors,
  summonBehavior,
  summonFolders,
  summonRuns,
  type CombatDeviation,
} from "../src/lib/deviations";
import { wanted } from "../src/lib/extract";
import { emptyTotals } from "../src/lib/mods";
import {
  DEFAULT_SIM_SETTINGS,
  simulate,
  type SimInput,
  type SimSkill,
} from "../src/lib/simulation";
import { getTable, haveGameData, treeKeys } from "./game-tables";

const BASE: DamageInput = {
  attack: 100,
  pellets: 1,
  rpm: 600,
  magazine: 10,
  reloadSeconds: 2,
  critRate: 0,
  critDmg: 0,
  weakspotDmg: 0.5,
  weaponDmg: 0,
  enemyDmg: 0,
  vulnerability: 0,
  weakspotHitRate: 0,
  psiIntensity: 100,
};

const input = (skills: SimSkill[], distance = 20): SimInput => ({
  base: BASE,
  totals: emptyTotals(),
  keywordStatus: 0,
  keywordBuffId: 0,
  trigger: "tree",
  program: { buffs: {}, attrInit: {} },
  roots: [],
  track: [],
  weaponType: 0,
  skills,
  scenario: { playerHp: 100, distance, airborne: 0 },
});

const skill = (x: Partial<SimSkill> = {}): SimSkill => ({
  kind: "ultimate",
  cd: 0,
  charges: 1,
  energy: { max: 100, start: 100, perSecond: 0 },
  busy: 0,
  hits: null,
  refill: 0,
  window: null,
  timing: "ready",
  ...x,
});

const run = (skills: SimSkill[], distance = 20, duration = 60) =>
  simulate(input(skills, distance), { ...DEFAULT_SIM_SETTINGS, duration });

/** One hit of 1 × Psi Intensity as Status DMG (the value of a skill hit of BASE). */
const statusHit = computeDamage({
  ...BASE,
  deviation: { attackPerPsi: 1, attackType: 4, element: 0, interval: 1 },
}).deviation!.average;

describe("groups of hits in the simulation (synthetic)", () => {
  it("a summon's loop: a hit every second for its life, only within its range", () => {
    const doll = skill({
      hits: {
        count: 1,
        attackPerPsi: 1,
        attackType: 4,
        element: 0,
        delay: 0,
        spacing: 0,
        every: 1,
        ticks: 180,
        range: 20,
      },
    });
    const r = run([doll]);
    // at 0, 1, … 60 s: 61 hits in a fight of 60 s (the rest is after its end)
    expect(r.split.skill / statusHit).toBeGreaterThanOrEqual(60);
    expect(r.split.skill / statusHit).toBeLessThanOrEqual(61 + 1e-9);
    // beyond 20 m: no hit
    expect(run([doll], 25).split.skill).toBe(0);
  });

  it("a field that moves away from the player hits the target only while it passes", () => {
    // Snow Sprite's Frost Zone: from 5 m ahead at 5 m/s, a box of 5 m, a check every 0.5 s, 7 checks
    const zone = (d: number) =>
      run(
        [
          skill({
            kind: "battle",
            energy: null,
            cd: 100,
            hits: {
              count: 1,
              attackPerPsi: 1,
              attackType: 4,
              element: 0,
              delay: 0.35,
              spacing: 0,
              every: 0.5,
              ticks: 7,
              zone: { from: 5, speed: 5, half: 2.5 },
            },
          }),
        ],
        d,
      ).split.skill / statusHit;
    // 20 m: the centre is at 17.5 m and 20 m on the checks at 2.5 s and 3 s
    expect(zone(20)).toBeCloseTo(2, 6);
    // 10 m: 7.5, 10 and 12.5 m
    expect(zone(10)).toBeCloseTo(3, 6);
    // beyond the last centre (20 m) + 2.5 m: none
    expect(zone(30)).toBe(0);
  });

  it("debuffs of the hits: the target takes more damage while they last; `ifBuff` only with the other skill's buff", () => {
    const vuln = { weaponResist: -0.5 };
    const hits = (ifBuff?: number) =>
      skill({
        hits: {
          count: 1,
          attackPerPsi: 0.01,
          attackType: 4,
          element: 0,
          delay: 0,
          spacing: 0,
          every: 1,
          ticks: 100,
          debuffs: [
            { target: vuln, duration: 1, ...(ifBuff ? { ifBuff } : {}) },
          ],
        },
      });
    const plain = run([]).split.weapon;
    // the weapon's damage grows with the debuff (Weapon DMG taken +50 % for the whole fight)
    expect(run([hits()]).split.weapon).toBeGreaterThan(plain * 1.3);
    // only while the player has buff 7 (a battle skill's window with it): none here
    expect(run([hits(7)]).split.weapon).toBeCloseTo(plain, 6);
    const window = skill({
      kind: "battle",
      energy: null,
      cd: 10,
      buffs: [7],
      window: {
        duration: 10,
        buckets: {},
        target: {},
        targetDuration: 0,
        weakspot: 0,
      },
    });
    expect(run([hits(7), window]).split.weapon).toBeGreaterThan(plain * 1.3);
  });

  it("the weapon drawn again after the cast: the hands are busy until it is drawn", () => {
    const a = skill({ kind: "battle", energy: null, cd: 10, busy: 0.46 });
    const shots = run([a]).shots;
    const redrawn = run([{ ...a, redraw: 0.46 }]).shots;
    // 0.46 s + the draw (0.5 s without a weapon value): fewer shots
    expect(redrawn).toBeLessThan(shots);
  });
});

describe("the behaviours of a summon (synthetic)", () => {
  it("the extraction keeps the summons' behaviours and the AI map", () => {
    expect(
      wanted(
        "game_common/data/behavior/sco_me58/me58_bigskill_attack_ice_pve.pyc",
        [],
      ),
    ).toBe("behavior/sco_me58/me58_bigskill_attack_ice_pve");
    expect(
      wanted(
        "game_common/data/behavior/sco_me03_bigskill/me03_bigskill01_change_pve.pyc",
        [],
      ),
    ).toBe("behavior/sco_me03_bigskill/me03_bigskill01_change_pve");
    expect(wanted("game_common/data/behavior/ai_behavior_map.pyc", [])).toBe(
      "behavior/ai_behavior_map",
    );
    expect(
      wanted("game_common/data/behavior/sco_me58/__init__.pyc", []),
    ).toBeNull();
    expect(
      wanted("game_common/data/behavior/a_bear/attack.pyc", []),
    ).toBeNull();
    expect(
      wanted("game_common/data/simple_behavior/sco_me58/born.pyc", []),
    ).toBeNull();
  });

  it("steps, timelines and the start of the trees", () => {
    // two steps: "start" (4 s) then "send" (2.5 s); the tree of effect 3 at 0.25 of "send"
    const b = summonBehavior(
      {
        base_info: { start_step: 12, cd: 3 },
        step_list: {
          12: { timeline: "a", transition: { 0: { 13: { priority: 1 } } } },
          13: { timeline: "b", transition: { 0: {} } },
        },
        timeline_list: {
          b: { length: 2.5, effect_keys: [3, "tag_step_finish"] },
          a: { length: 4, effect_keys: [1, 2] },
        },
        effect_list: {
          1: {
            type: "EffectCreateLogicTreeNPC",
            time_rate: 0.5,
            params: { tree_name: "first" },
          },
          2: { type: "EffectFocusTargetNpc", time_rate: 0 },
          3: {
            type: "EffectCreateLogicTreeNPC",
            time_rate: 0.25,
            params: { tree_name: "second" },
          },
        },
        logic_tree_data: [
          "behavior_sco_x_attack_second",
          "behavior_sco_x_attack_first",
        ],
      },
      "attack",
    );
    expect(b).toEqual({
      name: "attack",
      length: 6.5,
      cd: 3,
      trees: [
        { tree: "behavior_sco_x_attack_first", start: 2 },
        { tree: "behavior_sco_x_attack_second", start: 4.625 },
      ],
    });
  });

  it("the AI's behaviours with its sub AIs, the folders of a summon", () => {
    const map = {
      bt_a: {
        ai_file_list: ["bt_b", "bt_a"],
        behavior_list: ["born", "attack"],
      },
      bt_b: { ai_file_list: [], behavior_list: ["teleport", "born"] },
    };
    expect(aiBehaviors(map, "bt_a")).toEqual(["born", "attack", "teleport"]);
    expect(
      summonFolders({
        anim_graph_path:
          "character/player/backpack_sco/sco_me03/anim_graph/sco_me03_bigskill.animgraph",
        model_path: "character/player/backpack_sco/sco_me03/sco_me03.gim",
      }),
    ).toEqual(["sco_me03_bigskill", "sco_me03"]);
  });
});

describe.skipIf(!haveGameData)(
  "the trees of a summon from its AI (game data)",
  () => {
    const summonData = async (tree: string) => {
      const t = (await getTable(`tree/${tree}`)) as unknown as {
        node_list: Record<
          string,
          { effect_params: { type: string; params: Record<string, never> } }
        >;
      };
      return Object.values(t.node_list).find(
        (n) => n.effect_params.type === "NodeTaskSummon",
      )!.effect_params.params.summon_data as unknown as Record<string, string>;
    };

    it("Snow Sprite: the arrival at 0.327 × 1.5 s, the orb from the end of the arrival (1.5 s) every {4} s", async () => {
      const data = await summonData("behavior_player_me58_bigskill01_pve_up");
      expect(data.ai_file).toBe("bt_sco_me58_snow_bigskill_pve");
      const { runs, partial } = await summonRuns(getTable, data, [
        "",
        "",
        "",
        "",
        "5",
      ]);
      expect(partial).toBe(false);
      expect(runs).toHaveLength(2);
      expect(runs[0]).toEqual({
        tree: "behavior_sco_me58_me58_bigskill_attack_ice_pve_born",
        start: 0.327 * 1.5,
      });
      // the throw tree at 0 of the first step ("start", 4 s), not of "send"
      expect(runs[1]).toEqual({
        tree: "behavior_sco_me58_me58_bigskill_attack_bigice_pve_throw",
        start: 1.5,
        every: 5,
        partial: true,
      });
    });

    it("Voodoo Doll: one behaviour, its tree at once", async () => {
      const data = await summonData("behavior_player_me47_bigskill01_pve_up");
      expect(await summonRuns(getTable, data, [])).toEqual({
        runs: [{ tree: "behavior_sco_me47_born_bigskil_pve_attach", start: 0 }],
        partial: false,
      });
    });

    it("summons without a plan of their AI: no trees, the skill is partial", async () => {
      const keys = treeKeys("behavior_player_me").filter((k) =>
        /me03_bigskill01_pve_up|me59_bigskill01_attack/.test(k),
      );
      expect(keys).toHaveLength(2);
      for (const k of keys)
        expect(
          await summonRuns(getTable, await summonData(k.slice(5)), []),
        ).toEqual({ runs: [], partial: true });
    });
  },
);

describe.skipIf(!haveGameData)(
  "Snow Sprite and Voodoo Doll (game data)",
  () => {
    let g: GameContext;
    let snow: CombatDeviation;
    let doll: CombatDeviation;
    beforeAll(async () => {
      g = await loadGameContext(getTable, null, async () => []);
      snow = g.deviation!.data.byId.get("99000058")!;
      doll = g.deviation!.data.byId.get("99000047")!;
    }, 120_000);
    const FINALE = "13512301";
    const build = (
      dev: string,
      battle: boolean,
      ult: boolean,
      distance = "20",
      rating = 5,
    ) => {
      const b: BuildData = defaultBuild();
      b.weaponId = FINALE;
      b.bonuses.weakspotHitRate = "30";
      b.bonuses.psi = "500";
      b.scenario.distance = distance;
      b.deviation = { ...defaultDeviationState(), id: dev, on: true, rating };
      b.deviation.effects["deviation:own"] = {
        on: false,
        stacks: 0,
        uptime: 1,
      };
      b.deviation.skills.battle = { use: battle, timing: "ready" };
      b.deviation.skills.ultimate = { use: ult, timing: "ready" };
      return b;
    };

    it("Snow Sprite: Frost Zone (battle skill) and Fairy Summon (ultimate) from the trees", () => {
      const [battle, ult] = snow.skills;
      expect(battle).toMatchObject({
        behavior: "me58_skill01_pve",
        cd: 15,
        energy: false,
        status: "assumed",
      });
      // 120 % Psi Intensity, Frost Status DMG, a check every 0.5 s for 3.5 s, the field from 5 m ahead at 5 m/s
      expect(battle.hits).toMatchObject({
        count: 1,
        attackType: 4,
        element: 2,
        every: 0.5,
        ticks: 7,
      });
      expect(battle.hits!.perPsi[4]).toBeCloseTo(1.2, 9);
      expect(battle.hits!.zone).toEqual({ from: 5, speed: 5, half: 2.5 });
      expect(battle.hits!.start).toBeCloseTo(0.35, 9);
      // the hidden weapon comes back with the take-out behaviour at the end of the behaviour (1 s)
      expect(battle.redraw).toBeCloseTo(1, 9);
      // the slow (move_speed −(18 + 6 × rating) %) is no change of the damage
      expect(battle.hits!.debuffs![0].effects[4][0]).toMatchObject({
        attr: "move_speed_add_rate",
      });
      expect(ult).toMatchObject({
        behavior: "me58_bigskill01_pve",
        energy: true,
        status: "assumed",
      });
      expect(ult.notes).toEqual(
        expect.arrayContaining([
          "summonTrees",
          "summonLife",
          "aiRhythm",
          "range",
        ]),
      );
      // the arrival: (rating + 5) / 10 × 2000 % within 5 m; the ice orb: (rating + 5) / 10 × 1500 % every 5 s
      expect(ult.hits!.perPsi[4]).toBeCloseTo(20, 9);
      expect(ult.hits!.perPsi[0]).toBeCloseTo(12, 9);
      expect(ult.hits!.range).toBe(5);
      const orb = ult.moreHits[0];
      expect(orb.perPsi[4]).toBeCloseTo(15, 9);
      expect(orb).toMatchObject({
        every: 5,
        summon: true,
        flight: { speed: 8, acc: 0 },
      });
      // the ball waits 5 s as a field, after the behaviour of the arrival (1.5 s) and the summon's tree
      expect(orb.start).toBeCloseTo(0.446 + 1.5 + 5, 6);
      // Status Vulnerability (18 + 6 × rating) % for 10 s on every hit
      for (const h of [ult.hits!, orb]) {
        const d = h.debuffs![0];
        expect(d).toMatchObject({ buffId: 5500105802, duration: 10 });
        expect(d.effects[4][0].attr).toBe("attack_type_ignore_dam_rate_dot");
        expect(d.effects[4][0].value).toBeCloseTo(-0.48, 9);
        expect(d.effects[0][0].value).toBeCloseTo(-0.24, 9);
      }
    });

    it("Voodoo Doll: Cursed Haven (battle skill) and Life-Stealing Light (ultimate) from the trees", () => {
      const [battle, ult] = doll.skills;
      expect(battle).toMatchObject({
        behavior: "me47_skill01_pve",
        cd: 10,
        energy: false,
        status: "sim",
        duration: 10,
      });
      expect(battle.buffIds).toEqual(
        expect.arrayContaining([5500104701, 5500104702]),
      );
      const at = (attr: string) =>
        battle.effects[4].find((e) => e.attr === attr)!;
      expect(at("attack_type_dam_add_rate_remote").value).toBeCloseTo(0.18, 9);
      expect(at("attack_type_dam_add_rate_dot").value).toBeCloseTo(0.18, 9);
      expect(ult).toMatchObject({
        behavior: "me47_bigskill01_pve",
        energy: true,
        status: "assumed",
      });
      // the doll (180 s): every 1 s an area of 20 m, (rating + 5) / 10 × 250 % Psi Intensity as Status DMG
      expect(ult.hits).toMatchObject({
        count: 1,
        attackType: 4,
        every: 1,
        ticks: 180,
        range: 20,
        summon: true,
      });
      expect(ult.hits!.perPsi[4]).toBeCloseTo(2.5, 9);
      expect(ult.hits!.perPsi[0]).toBeCloseTo(1.5, 9);
      // on each hit: Weapon, Status and Melee Vulnerability (30 + 6 × rating) % for 1 s (renewed every second);
      // the battle skill's 18 % only while the player has it
      const [vuln, linked] = ult.hits!.debuffs!;
      expect(vuln).toMatchObject({ buffId: 5500104704, duration: 1 });
      const v = (r: number, attr: string) =>
        vuln.effects[r - 1].find((e) => e.attr === attr)!.value;
      expect(v(5, "attack_type_ignore_dam_rate_remote")).toBeCloseTo(-0.6, 9);
      expect(v(1, "attack_type_ignore_dam_rate_dot")).toBeCloseTo(-0.36, 9);
      expect(linked).toMatchObject({
        buffId: 5500104702,
        ifPlayerBuff: 5500104702,
        duration: 10,
      });
    });

    it("Snow Sprite in the fight: 2 zone hits per cast at 20 m, the orb every 5 s with the vulnerability", async () => {
      const zone = (await simOfBuild(g, build("99000058", true, false, "20")))!;
      const casts = zone.casts.filter((c) => c.kind === "battle").length;
      expect(casts).toBeGreaterThanOrEqual(3);
      const none = (await simOfBuild(
        g,
        build("99000058", false, false, "20"),
      ))!;
      const ult = (await simOfBuild(g, build("99000058", false, true, "20")))!;
      // at 20 m the arrival (5 m) misses; the orbs (1500 % each) and the Status Vulnerability raise the damage
      expect(ult.split.skill).toBeGreaterThan(0);
      expect(ult.dps).toBeGreaterThan(none.dps * 1.5);
      const near = (await simOfBuild(g, build("99000058", false, true, "5")))!;
      expect(near.split.skill).toBeGreaterThan(ult.split.skill);
    }, 120_000);

    it("Voodoo Doll in the fight: a hit every second and Weapon Vulnerability (60 %) at rating 5", async () => {
      const none = (await simOfBuild(g, build("99000047", false, false)))!;
      const ult = (await simOfBuild(g, build("99000047", false, true)))!;
      expect(ult.casts.filter((c) => c.kind === "ultimate").length).toBe(1);
      expect(ult.split.skill).toBeGreaterThan(0);
      // the gun's damage: × 1.6 while the doll is out (the whole fight from the cast at 0 s)
      expect(ult.split.weapon / none.split.weapon).toBeGreaterThan(1.45);
      // beyond its area (20 m): neither hits nor the vulnerability
      const far = (await simOfBuild(g, build("99000047", false, true, "25")))!;
      expect(far.split.skill).toBe(0);
      expect(far.split.weapon / none.split.weapon).toBeLessThan(1.1);
    }, 120_000);

    it("Deviant Power from a trait's tree (NodeBuffDeviationContainment): Energy Reflux's +25 per skill cast", async () => {
      // trait 700001 (buff 384020100): a keyword event of a skill cast (2001010 of Butterfly Swarm, sent at
      // the start of its tree) gives 25 Deviant Power. No regeneration and an empty bar at the start: only
      // the trait fills the bar for the ultimate (4 casts of the battle skill: 100)
      const b = (traits: string[]) => {
        const x = build("99000001", true, true, "20");
        x.deviation.power = "0";
        x.deviation.powerFull = false;
        x.deviation.traits = traits;
        return x;
      };
      const without = (await simOfBuild(g, b([])))!;
      expect(without.casts.filter((c) => c.kind === "ultimate")).toEqual([]);
      const withTrait = (await simOfBuild(g, b(["700001"])))!;
      const ult = withTrait.casts.filter((c) => c.kind === "ultimate");
      expect(ult.length).toBe(1);
      // after the 4th battle skill (at 45 s and later)
      expect(ult[0].at).toBeGreaterThanOrEqual(45);
    }, 120_000);
  },
);
