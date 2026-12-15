/**
 * The reload time as the game times it (the template of the reload speed, swing times, an empty
 * magazine, one round at a time), the magazine size (Python's round) and the effects on the
 * magazine (Magazine Capacity of the set bonuses, the extra rounds of the Renegade Set). The parts
 * with real weapons need gamefiles/. See docs/research.md, "Reload time" and "Magazine".
 */
import { beforeAll, describe, expect, it } from "vitest";
import { loadGameContext } from "../src/components/calculator/calc-engine";
import {
  evaluateBuild,
  type GameContext,
} from "../src/components/calculator/build-calc";
import { simOfBuild } from "../src/components/calculator/sim-calc";
import { defaultBuild, type BuildData } from "../src/lib/builds";
import {
  computeDamage,
  reloadTimeOf,
  roundHalfEven,
  type DamageInput,
  type ReloadSpec,
} from "../src/lib/damage";
import { reloadSpecOf } from "../src/lib/weapons";
import { getTable, haveGameData } from "./game-tables";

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
const FULL: ReloadSpec = {
  loop: 2,
  front: 0,
  back: 0,
  emptyRate: 1,
  perRound: false,
};

describe("the reload time of the parts", () => {
  it("the loop of the template; an empty magazine; one round at a time; the swings", () => {
    expect(reloadTimeOf(FULL, 0, 30)).toBe(2);
    // reload_time_rate_empty 1.15 (AUG, SKS): the loop of an empty magazine is longer
    expect(reloadTimeOf({ ...FULL, emptyRate: 1.15 }, 0, 30)).toBeCloseTo(
      2.3,
      9,
    );
    // one by one: front + a loop per round + back (DP12: 0.4 + 12 × 0.46 + 0.7)
    const pump: ReloadSpec = {
      loop: 0.46,
      front: 0.4,
      back: 0.7,
      emptyRate: 1,
      perRound: true,
    };
    expect(reloadTimeOf(pump, 0, 12)).toBeCloseTo(0.4 + 12 * 0.46 + 0.7, 9);
    expect(reloadTimeOf(pump, 0, 6)).toBeCloseTo(0.4 + 6 * 0.46 + 0.7, 9);
  });

  it("Reload Efficiency x: loop / (1 + x), front swing / (1 + x)², back swing × (1 − x) / (1 + x)", () => {
    const s: ReloadSpec = {
      loop: 2,
      front: 1,
      back: 1,
      emptyRate: 1,
      perRound: false,
    };
    expect(reloadTimeOf(s, 0.25, 1)).toBeCloseTo(
      2 / 1.25 + 1 / 1.25 ** 2 + (1 * 0.75) / 1.25,
      9,
    );
    // a back swing never gets negative (x > 1)
    expect(reloadTimeOf(s, 2, 1)).toBeCloseTo(2 / 3 + 1 / 9, 9);
    // the attribute is rounded to 3 decimals and within −0.9 … 10
    expect(reloadTimeOf(FULL, 0.12345, 1)).toBeCloseTo(2 / 1.123, 9);
    expect(reloadTimeOf(FULL, -5, 1)).toBeCloseTo(2 / 0.1, 9);
  });

  it("the average model uses the parts; without them the time of reloadSeconds", () => {
    const pump: ReloadSpec = {
      loop: 0.5,
      front: 0.5,
      back: 0.5,
      emptyRate: 1,
      perRound: true,
    };
    const r = computeDamage({ ...BASE, reload: pump });
    expect(r.reloadSeconds).toBeCloseTo(0.5 + 10 * 0.5 + 0.5, 9);
    expect(r.reloadBase).toBeCloseTo(r.reloadSeconds, 9);
    // a larger magazine takes longer to load one by one
    const big = computeDamage({ ...BASE, reload: pump, magazinePct: 0.5 });
    expect(big.magazine).toBe(15);
    expect(big.reloadSeconds).toBeCloseTo(0.5 + 15 * 0.5 + 0.5, 9);
    expect(computeDamage(BASE).reloadSeconds).toBe(2);
  });

  it("the template of the table (a·v² + b·v + c); without a template the table's reload_loop_time", () => {
    const templates = {
      reload_sr: {
        reload_loop_time_a: 0.00012,
        reload_loop_time_b: -0.034,
        reload_loop_time_c: 4.85,
      },
    };
    const g = {
      reload_loop_template_no: "reload_sr",
      reload_loop_affix_value: 42,
      reload_loop_time: 3.6,
      clip_reload_mode: 1,
      reload_time_rate_empty: 1,
    };
    expect(reloadSpecOf(g, templates).loop).toBeCloseTo(3.634, 3);
    expect(
      reloadSpecOf({ ...g, reload_loop_template_no: "x" }, templates).loop,
    ).toBe(3.6);
    expect(
      reloadSpecOf({ ...g, clip_reload_mode: 2 }, templates).perRound,
    ).toBe(true);
  });
});

describe("the magazine size", () => {
  it("Python's round: halves to the even neighbour", () => {
    expect(
      [0.5, 1.5, 2.5, 12.5, 13.5, 37.5, 5.4, 5.6].map(roundHalfEven),
    ).toEqual([0, 2, 2, 12, 14, 38, 5, 6]);
    // 10 × 1.25 = 12.5 → 12 (Math.round: 13); 8 × 1.1 = 8.8 → 9
    expect(computeDamage({ ...BASE, magazinePct: 0.25 }).magazine).toBe(12);
    expect(
      computeDamage({ ...BASE, magazine: 8, magazinePct: 0.1 }).magazine,
    ).toBe(9);
    expect(computeDamage({ ...BASE, magazinePct: -5 }).magazine).toBe(1);
  });
});

describe.skipIf(!haveGameData)(
  "reload and magazine of real weapons and items",
  () => {
    let g: GameContext;
    beforeAll(async () => {
      g = await loadGameContext(getTable, null, async () => []);
    });
    const PIONEER = "13421201"; // KAM - Pioneer: magazine 40
    const build = (
      weapon: string,
      patch: (b: BuildData) => void = () => {},
      weakspot = "30",
    ) => {
      const b = defaultBuild();
      b.weaponId = weapon;
      b.bonuses.weakspotHitRate = weakspot;
      patch(b);
      return b;
    };
    const wear = (setId: number, pieces: number) => (b: BuildData) => {
      const set = g.armor!.data.setById.get(setId)!;
      for (const [slot, id] of Object.entries(set.parts).slice(0, pieces))
        b.armor.slots.find((x) => x.slot === slot)!.id = id!;
    };

    it("the weapons: the template, an empty magazine, one round at a time", () => {
      const byName = (id: string) => g.weapons.get(id)!;
      // SN700 - Finale: 3.682 s (the table: 3.6 s)
      expect(byName("13512301").reloadSeconds).toBeCloseTo(3.682, 9);
      // DP12 (pump, one by one, 12 rounds): 0.4 + 12 × 0.4601 + 0.7 (the table: 0.54 s, one loop)
      const dp12 = [...g.weapons.values()].find((w) => w.gunNo === "10220011")!;
      expect(dp12.reload!.perRound).toBe(true);
      expect(dp12.reloadSeconds).toBeCloseTo(
        0.4 + 12 * dp12.reload!.loop + 0.7,
        9,
      );
      expect(dp12.reloadSeconds).toBeGreaterThan(6);
      // AUG: reload_time_rate_empty 1.15
      const aug = [...g.weapons.values()].find(
        (w) => w.reload?.emptyRate === 1.15,
      )!;
      expect(aug.reloadSeconds).toBeCloseTo(aug.reload!.loop * 1.15, 9);
      // every gun has a reload
      for (const w of g.weapons.values())
        expect(w.reloadSeconds).toBeGreaterThan(0);
    });

    it("Magazine Capacity of a set bonus counts: Lonewolf Set (1) +10 %, 40 → 44 rounds", async () => {
      const plain = (await evaluateBuild(g, build(PIONEER)))!;
      const lone = (await evaluateBuild(g, build(PIONEER, wear(1007, 1))))!;
      expect(plain.numbers.r.magazine).toBe(40);
      expect(lone.numbers.input.magazinePct).toBeCloseTo(0.1, 9);
      expect(lone.numbers.r.magazine).toBe(44);
      const s0 = (await simOfBuild(g, build(PIONEER)))!;
      const s1 = (await simOfBuild(g, build(PIONEER, wear(1007, 1))))!;
      expect(s1.shots).toBeGreaterThan(s0.shots);
    }, 60_000);

    it("Renegade Set (4): extra rounds after a reload, 0.6 % per 1 % weakspot hits of the last magazine", async () => {
      const shots = async (pieces: number, weakspot: string) =>
        (await simOfBuild(g, build(PIONEER, wear(1008, pieces), weakspot)))!;
      const three = await shots(3, "30");
      const four = await shots(4, "30");
      expect(four.shots).toBeGreaterThan(three.shots);
      // the bonus runs for its rounds: simulated, not an average
      expect(four.effects.find((x) => x.name.endsWith("(4)"))?.status).toBe(
        "simulated",
      );
      // no weakspot hits: no extra rounds
      expect((await shots(4, "0")).shots).toBe((await shots(3, "0")).shots);
      // every hit on a weakspot: the cap of 30 % (12 rounds of 40) after each reload: 40, then 52 per
      // magazine (the fight ends during the last one)
      const all = await shots(4, "100");
      expect(all.shots).toBeGreaterThanOrEqual(40 + 52 * all.reloads);
      expect(all.shots).toBeLessThan(40 + 52 * (all.reloads + 1));
      const allThree = await shots(3, "100");
      expect(allThree.shots).toBeLessThan(40 * (allThree.reloads + 1) + 1);
    }, 60_000);
  },
);
