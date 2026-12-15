/**
 * Own hits of the logic trees (package B of the partial simulation): NodeAttack as a hit with the
 * damage formula, the hit source "tree" (only checks that ask for its element, status damage or
 * keyword see it; no weapon item), sub-buffs of a keyword with an own hit, missiles, fields of hits,
 * formulas of NodeCustomCalculate and snapshot values. The game-data cases need gamefiles/ (else
 * skipped). See docs/research.md, "Own hits of the trees".
 */
import { beforeAll, describe, expect, it } from "vitest";
import { loadGameContext } from "../src/components/calculator/calc-engine";
import type { GameContext } from "../src/components/calculator/build-calc";
import {
  simOfBuild,
  type SimView,
} from "../src/components/calculator/sim-calc";
import { defaultBuild, type BuildData } from "../src/lib/builds";
import {
  customFormula,
  matchAttack,
  TreeRuntime,
  type AttackInfo,
  type OwnHit,
  type SimNode,
  type SimProgram,
} from "../src/lib/sim-tree";
import { getTable, haveGameData } from "./game-tables";

const hit = (x: Partial<AttackInfo> = {}): AttackInfo => ({
  attacker: "self",
  victim: "enemy",
  weak: false,
  crit: false,
  keyword: 0,
  formula: 4,
  element: 1,
  damage: 100,
  falloff: 1,
  source: "tree",
  // as the simulation sends it: no weapon item
  weaponNo: null,
  ...x,
});

describe("own hits of the trees (no game data)", () => {
  it("customFormula: numbers, variables, brackets and functions; nothing else", () => {
    // QBJ97: the missile chance after t s of fire
    expect(customFormula("8 + 8 * (t * t / (t * t + 30))", { t: 0 })).toBe(8);
    expect(
      customFormula("8 + 8 * (t * t / (t * t + 30))", { t: 1e6 }),
    ).toBeCloseTo(16, 6);
    expect(
      customFormula("skill_power * pve_damage_mult", {
        skill_power: 550,
        pve_damage_mult: 5,
      }),
    ).toBe(2750);
    expect(customFormula("max(a, 2) - -1", { a: 1 })).toBe(3);
    expect(customFormula("a + b", { a: 1 })).toBeUndefined();
    expect(customFormula("a; globalThis.x = 1", { a: 1 })).toBeUndefined();
    expect(customFormula("constructor(1)", {})).toBeUndefined();
  });

  it("the hit source 'tree': only checks for its element, status damage or keyword; no weapon item", () => {
    // a plain "on hit" check (Pyroclasm's Burn on hit, Shrapnel on hit) does not see it
    expect(matchAttack({}, hit())).toBe(false);
    expect(matchAttack({}, hit({ source: undefined }))).toBe(true);
    expect(matchAttack({ element_type: [1] }, hit())).toBe(true);
    expect(matchAttack({ element_type: [3] }, hit())).toBe(false);
    expect(matchAttack({ formula_attack_type: [4] }, hit())).toBe(true);
    expect(matchAttack({ keyword: [303] }, hit({ keyword: 303 }))).toBe(true);
    // the item check and the bullet source check fail
    expect(
      matchAttack(
        { element_type: [1], check_weapon_no: true, weapon_no: [1] },
        hit(),
      ),
    ).toBe(false);
    expect(
      matchAttack(
        { element_type: [1], check_hit_source: true, bullet_hit_source: true },
        hit(),
      ),
    ).toBe(false);
  });

  it("a field of hits on the target every 0.5 s for 3 s and a homing missile; damage on the player does nothing", () => {
    const node = (type: string, x: Partial<SimNode> = {}): SimNode => ({
      type,
      params: {},
      out: {},
      pins: {},
      args: {},
      ...x,
    });
    const holder = ["9", "utility", "holder_uid"];
    const program: SimProgram = {
      attrInit: {},
      buffs: {
        "1:1": {
          key: "1:1",
          id: 1,
          level: 1,
          life: 0,
          maxStack: -1,
          multi: 1,
          degradeStack: 0,
          tags: [],
          keyword: null,
          tree: {
            entry: 0,
            nodes: {
              "0": node("NodeBuffNone", { out: { none_task_out: [1, 4, 6] } }),
              "1": node("NodeSpellFieldMissile", {
                params: {
                  info: {
                    collision_check_interval: 0.5,
                    max_fly_time: 3,
                    collision_check_on_init: true,
                  },
                },
                pins: { follow_target_uid: holder },
                out: { OnMissileHit: [2] },
              }),
              "2": node("NodeAttack", {
                params: { formula_attack_type: 4, element_type: 3, keyword: 0 },
                pins: { target_uid: holder },
                args: { attack_value: 100 },
              }),
              "4": node("NodeMonsterMissile", {
                params: {
                  info: { bullet_speed: 40, max_fly_time: 5, missile_count: 2 },
                },
                pins: { target_uid: holder },
                out: { trigger: [5] },
              }),
              "5": node("NodeAttack", {
                params: {
                  formula_attack_type: 4,
                  element_type: 2,
                  keyword: 303,
                  is_keyword_damage: true,
                },
                pins: { target_uid: holder },
                args: { attack_value: 200 },
              }),
              // on the player (no target pin of the enemy): nothing
              "6": node("NodeAttack", {
                params: { formula_attack_type: 4 },
                pins: { target_uid: ["10", "utility", "caster_uid"] },
                args: { attack_value: 50 },
              }),
              "9": node("NodeGetHolderUid"),
              "10": node("NodeGetCasterID"),
            },
          },
        },
      },
    };
    const timers: { at: number; fn: () => void }[] = [];
    const hits: (OwnHit & { at: number })[] = [];
    let now = 0;
    const rt = new TreeRuntime(program, {
      now: () => now,
      chance: () => false,
      pick: () => 0,
      attr: () => 0,
      property: () => undefined,
      addAmmo: () => {},
      keywordProc: () => {},
      schedule: (at, fn) => timers.push({ at, fn }),
      weaponType: 1,
      distance: 20,
      ownHit: (h) => hits.push({ ...h, at: now }),
    });
    rt.addBuff(program.buffs["1:1"], "enemy", "self", 1, -1);
    while (timers.length) {
      timers.sort((a, b) => a.at - b.at);
      const t = timers.shift()!;
      now = t.at;
      t.fn();
    }
    const field = hits.filter((h) => h.attack === 100);
    expect(field.map((h) => h.at)).toEqual([0, 0.5, 1, 1.5, 2, 2.5]);
    expect(field[0]).toMatchObject({
      formula: 4,
      element: 3,
      keywordDamage: false,
    });
    // two missiles, 20 m at 40 m/s: 0.5 s; keyword damage of Frost Vortex
    const missiles = hits.filter((h) => h.attack === 200);
    expect(missiles.map((h) => h.at)).toEqual([0.5, 0.5]);
    expect(missiles[0]).toMatchObject({ keyword: 303, keywordDamage: true });
    expect(hits.some((h) => h.attack === 50)).toBe(false);
  });
});

describe.skipIf(!haveGameData)(
  "own hits of the trees with the game data",
  () => {
    let g: GameContext;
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
      b.sim.duration = "60";
      patch(b);
      return b;
    };
    const trait = (v: SimView) => v.effects.find((e) => e.source === "trait")!;

    it("MPS7 - Outer Space: a lightning of 500 % Psi Intensity after 12 hits on a target with Power Surge", async () => {
      const v = (await simOfBuild(g, build("13333401")))!;
      expect(trait(v).status).toBe("simulated");
      expect(v.treeHits).toBeGreaterThan(v.hits / 12 - 4);
      expect(v.treeHits).toBeLessThanOrEqual(Math.floor(v.hits / 12));
      // the damage of a lightning grows with Psi Intensity, the weapon's does not
      const twice = (await simOfBuild(
        g,
        build("13333401", (b) => (b.bonuses.psi = "1100")),
      ))!;
      expect(twice.split.tree / twice.treeHits).toBeCloseTo(
        (2 * v.split.tree) / v.treeHits,
        0,
      );
      expect(twice.split.weapon).toBeCloseTo(v.split.weapon, 0);
    });

    it("KVD - Boom! Boom!: an explosion at most every 2 s; Dual Fury's damage on the player is no hit", async () => {
      const v = (await simOfBuild(g, build("13631301")))!;
      expect(trait(v).status).toBe("simulated");
      expect(v.treeHits).toBeGreaterThan(20);
      expect(v.treeHits).toBeLessThanOrEqual(31);
      const d = (await simOfBuild(g, build("13211301")))!;
      expect(d.split.tree).toBe(0);
    });

    it("R500 - Hammerhead Shark: its sub-buff 110300400 (150 % Psi Intensity) on each hit on a target with Power Surge", async () => {
      const v = (await simOfBuild(g, build("13123301")))!;
      expect(v.treeHits).toBeGreaterThan(v.hits * 0.6);
      expect(v.treeHits).toBeLessThanOrEqual(v.hits);
    });

    it("missiles: SOCR - Cosmic Visitor's Ice Spear every 5 hits, QBJ97's missiles at 8 … 16 % of the hits", async () => {
      const c = (await simOfBuild(g, build("13413301")))!;
      expect(Math.abs(c.treeHits - c.hits / 5)).toBeLessThanOrEqual(2);
      const q = (await simOfBuild(g, build("13641201")))!;
      expect(trait(q).status).toBe("simulated");
      expect(q.treeHits).toBeGreaterThanOrEqual(q.hits * 0.08 - 2);
      expect(q.treeHits).toBeLessThanOrEqual(q.hits * 0.16 + 2);
    });

    it("snapshot values: Multi-Bounce follows the Bounce parts of the player (2 at the start)", async () => {
      const MULTI_BOUNCE = "2400014";
      const v = (await simOfBuild(
        g,
        build("13321201", (b) => {
          const s = b.mods.find((x) => x.slot === "weapon")!;
          s.code = MULTI_BOUNCE;
          s.level = 17;
        }),
      ))!;
      const info = v.effectInfo["mod:weapon:core:0"];
      expect(info.mode).toBe("simulated");
      expect(info.stacks).toBe(2);
    });
  },
);
