import { describe, expect, it } from "vitest";
import {
  computeDamage,
  falloffFactor,
  NO_KEYWORD_BONUSES,
  type DamageInput,
} from "../src/lib/damage";
import type { KeywordParams } from "../src/lib/keywords";

const base: DamageInput = {
  attack: 100,
  pellets: 1,
  rpm: 600,
  magazine: 30,
  reloadSeconds: 2,
  critRate: 0,
  critDmg: 0.5,
  weakspotDmg: 0.6,
  weaponDmg: 0,
  enemyDmg: 0,
  vulnerability: 0,
  weakspotHitRate: 0,
};

describe("computeDamage", () => {
  it("adds crit and weakspot damage in one bucket", () => {
    const r = computeDamage(base);
    expect(r.normal).toBe(100);
    expect(r.crit).toBe(150);
    expect(r.weakspot).toBe(160);
    expect(r.critWeakspot).toBeCloseTo(210); // not 100 × 1.5 × 1.6 = 240
  });

  it("applies Vulnerability as a factor of its own (game formula), not in the crit bucket", () => {
    const r = computeDamage({ ...base, vulnerability: 0.2 });
    expect(r.normal).toBeCloseTo(120);
    expect(r.critWeakspot).toBeCloseTo(100 * 2.1 * 1.2); // the old model: 100 × (1 + 0.5 + 0.6 + 0.2)
    expect(computeDamage({ ...base, vulnerability: 3 }).normal).toBeCloseTo(
      200,
    ); // at most 100 %
    expect(r.formula).toEqual({ source: "builtin", version: 14 });
  });

  it("applies Weapon DMG and enemy DMG as separate multipliers", () => {
    const r = computeDamage({ ...base, weaponDmg: 0.5, enemyDmg: 0.2 });
    expect(r.normal).toBeCloseTo(180);
  });

  it("weights crit rate and weakspot hit rate in the average", () => {
    const r = computeDamage({
      ...base,
      critRate: 0.5,
      critDmg: 1,
      weakspotHitRate: 0.25,
    });
    expect(r.averageHit).toBeCloseTo(100 * (1 + 0.5 * 1 + 0.25 * 0.6));
    expect(computeDamage({ ...base, critRate: 2 }).averageHit).toBeCloseTo(150); // crit rate is capped at 100 %
  });

  it("computes magazine, burst and sustained DPS", () => {
    const r = computeDamage({ ...base, pellets: 2 });
    expect(r.averageShot).toBe(200);
    expect(r.magazineDamage).toBe(6000);
    expect(r.magazineTime).toBeCloseTo(3); // 30 shots at 600 RPM
    expect(r.burstDps).toBeCloseTo(2000);
    expect(r.sustainedDps).toBeCloseTo(6000 / 5);
  });
});

describe("falloffFactor", () => {
  const f = { fullRange: 50, minRange: 100, minFactor: 0.2 };
  it("is 1 up to the full range and minFactor from the min range", () => {
    expect(falloffFactor(f, 10)).toBe(1);
    expect(falloffFactor(f, 50)).toBe(1);
    expect(falloffFactor(f, 75)).toBeCloseTo(0.6);
    expect(falloffFactor(f, 200)).toBe(0.2);
    expect(falloffFactor(null, 200)).toBe(1);
  });
});

const kwParams = (p: Partial<KeywordParams>): KeywordParams => ({
  id: "burn",
  kind: "dot",
  element: "blaze",
  base: 0.12,
  stacks: 5,
  count: 1,
  critEnable: false,
  duration: 6,
  tick: 0.5,
  ...p,
});

describe("keyword damage", () => {
  it("Burn: Psi Intensity × base × stacks with Status, Elemental and Burn DMG", () => {
    const r = computeDamage({
      ...base, // 600 RPM = 10 shots/s, magazine 30, reload 2 s
      psiIntensity: 1000,
      statusDmg: 0.2,
      elementalDmg: { blaze: 0.1 },
      keyword: {
        params: kwParams({}),
        bonuses: { ...NO_KEYWORD_BONUSES, dmg: 0.3 },
        chance: 0.25,
        usesChanceBonus: true,
      },
    });
    const k = r.keyword!;
    const tick = 1000 * 0.12 * 1.2 * 1.1 * 1.3;
    expect(k.perTick).toBeCloseTo(tick);
    expect(k.procsPerSecond).toBeCloseTo(2.5);
    expect(k.stacks).toBe(5); // 2.5/s × 6 s, capped at 5
    expect(k.perProc).toBeCloseTo(tick * 12); // one stack: 12 ticks in 6 s
    expect(k.burstDps).toBeCloseTo((tick / 0.5) * 5);
    expect(r.totalBurstDps).toBeCloseTo(r.burstDps + k.burstDps);
    // over magazine + reload: 3 s firing of 5 s -> 1.5 procs/s -> still 5 stacks
    expect(k.sustainedDps).toBeCloseTo((tick / 0.5) * 5);
  });

  it("trigger chance bonus, max stacks, frequency and duration bonuses", () => {
    const r = computeDamage({
      ...base,
      rpm: 60, // 1 shot/s
      psiIntensity: 100,
      keyword: {
        params: kwParams({}),
        bonuses: {
          ...NO_KEYWORD_BONUSES,
          chance: 1,
          stacks: 2,
          frequency: 1,
          duration: -0.5,
        },
        chance: 0.25,
        usesChanceBonus: true,
      },
    });
    const k = r.keyword!;
    expect(k.chancePerShot).toBeCloseTo(0.5);
    expect(k.maxStacks).toBe(7);
    expect(k.duration).toBeCloseTo(3);
    expect(k.stacks).toBeCloseTo(1.5); // 0.5/s × 3 s
    expect(k.burstDps).toBeCloseTo((12 / 0.25) * 1.5);
  });

  it("Shrapnel: Attack × base with Weapon DMG and crit", () => {
    const r = computeDamage({
      ...base,
      critRate: 0.5,
      critDmg: 1,
      weaponDmg: 0.5,
      keyword: {
        params: kwParams({
          id: "shrapnel",
          kind: "hit",
          element: null,
          base: 0.6,
          critEnable: true,
          duration: 0,
          tick: 0,
        }),
        bonuses: { ...NO_KEYWORD_BONUSES, dmg: 0.2, critRate: 0.1 },
        chance: 0.3,
        usesChanceBonus: true,
      },
    });
    const k = r.keyword!;
    expect(k.perProc).toBeCloseTo(100 * 0.6 * 1.5 * 1.2 * (1 + 0.6 * 1));
    expect(k.burstDps).toBeCloseTo(3 * k.perProc);
  });

  it("status damage does not crit unless the keyword can crit", () => {
    const params = kwParams({
      id: "bomber",
      kind: "burst",
      element: "blast",
      base: 1.2,
      duration: 0,
      tick: 0,
    });
    const input = { ...base, critRate: 1, critDmg: 1, psiIntensity: 100 };
    const kwIn = {
      params,
      bonuses: NO_KEYWORD_BONUSES,
      chance: 1,
      usesChanceBonus: false,
    };
    expect(
      computeDamage({ ...input, keyword: kwIn }).keyword!.perProc,
    ).toBeCloseTo(120);
    expect(
      computeDamage({
        ...input,
        keyword: { ...kwIn, bonuses: { ...NO_KEYWORD_BONUSES, critEnable: 1 } },
      }).keyword!.perProc,
    ).toBeCloseTo(240);
  });

  it("buff keywords raise the weapon damage: mark and Fast Gunner", () => {
    const mark = computeDamage({
      ...base,
      keyword: {
        params: kwParams({
          id: "bullseye",
          kind: "buff",
          element: null,
          base: 0.08,
          duration: 12,
          stacks: 1,
          tick: 0,
        }),
        bonuses: NO_KEYWORD_BONUSES,
        chance: 1,
        usesChanceBonus: true,
      },
    });
    expect(mark.keyword!.uptime).toBeCloseTo(1);
    expect(mark.normal).toBeCloseTo(108);
    const fg = computeDamage({
      ...base,
      rpm: 60,
      keyword: {
        params: kwParams({
          id: "fastGunner",
          kind: "buff",
          element: null,
          base: 0.01,
          duration: 2,
          stacks: 5,
          tick: 0,
        }),
        bonuses: NO_KEYWORD_BONUSES,
        chance: 1,
        usesChanceBonus: true,
      },
    });
    expect(fg.keyword!.stacks).toBeCloseTo(2); // 1/s × 2 s
    expect(fg.rpm).toBeCloseTo(60 * 1.02);
    expect(fg.normal).toBeCloseTo(102);
  });
});
