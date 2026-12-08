import { describe, expect, it } from "vitest";
import {
  computeDamage,
  falloffFactor,
  type DamageInput,
} from "../src/lib/damage";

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
