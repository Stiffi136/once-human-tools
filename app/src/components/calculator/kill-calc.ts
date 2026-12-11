/**
 * The melee weapon as the simulation takes it (rough: Attack of the tier × star, with the build's
 * crit bonuses on the weapon's own values) and the kill of an object with it: an ice cube of the
 * Sticky Ice Crystal (item 30152190, unit 700011, a destructible object) has HP = 2.5 × the
 * player's Psi Intensity. One hit breaks it only if it deals at least that much (see
 * docs/research.md, "Melee kill trigger"). No Qwik code here, so the logic can be tested; the
 * melee panel shows the check on the main thread.
 */
import { DEFAULT_SWING_TIMES, type MeleeState } from "../../lib/builds";
import { computeDamage, type DamageInput } from "../../lib/damage";
import type { SimKill } from "../../lib/simulation";
import type { MeleeWeapon, WeaponStar } from "../../lib/weapons";
import { typedNumber } from "./build-calc";

/** HP of an ice cube per point of the player's Psi Intensity (unit 700011: hp = 2.5 × skill_power). */
export const CUBE_HP_PER_PSI = 2.5;

/** At most this many hits per kill (a weak weapon against a cube of a strong build). */
export const MAX_KILL_SWINGS = 5;

/**
 * The damage input of the melee weapon from the main weapon's input `mi`: its Attack (tier × star ×
 * `rate`), its own crit values with the build's crit bonuses (`mainStar`: the main weapon's own
 * values, taken out of `mi`); Weapon DMG and the fire rate are for guns.
 */
export function meleeInput(
  mel: MeleeWeapon,
  s: Pick<MeleeState, "tier" | "star">,
  mi: DamageInput,
  mainStar: WeaponStar,
  rate: number,
): DamageInput {
  const tier =
    mel.tiers.find((x) => x.tier === s.tier) ?? mel.tiers[mel.tiers.length - 1];
  const star = mel.stars.find((x) => x.star === s.star) ?? mel.stars[0];
  return {
    ...mi,
    attack: tier.attack * star.attackRatio * rate,
    pellets: 1,
    magazine: 1,
    reloadSeconds: 0,
    critRate: star.critRate + (mi.critRate - mainStar.critRate),
    critDmg: star.critDmg + (mi.critDmg - mainStar.critDmg),
    weakspotDmg: star.weakspotDmg,
    weaponDmg: 0,
    falloff: null,
    distance: undefined,
    fireRate: 0,
    magazinePct: 0,
  };
}

/** Whether a kill of a cube needs one hit, and how many it needs (light combo, heavy attack). */
export interface KillCheck {
  /** Psi Intensity of the build (with percent bonuses) and the HP of a cube. */
  psi: number;
  cubeHp: number;
  /** Damage of the first light and of a heavy hit on the cube (no crit). */
  light: number;
  heavy: number;
  lightSwings: number;
  heavySwings: number;
}

/**
 * The hits of the melee weapon on an ice cube (the static values of the build: no buffs of the
 * fight, no crit, no target bonuses or reductions: the cube is not the target).
 */
export function killCheck(
  mel: MeleeWeapon,
  s: Pick<MeleeState, "tier" | "star">,
  mi: DamageInput,
  mainStar: WeaponStar,
): KillCheck {
  const psi = Math.max(0, (mi.psiIntensity ?? 0) * (1 + (mi.psiPct ?? 0)));
  const cubeHp = CUBE_HP_PER_PSI * psi;
  const hit = (rate: number) =>
    computeDamage({
      ...meleeInput(mel, s, mi, mainStar, rate),
      keyword: null,
      deviation: undefined,
      weakspotHitRate: 0,
      critRate: 0,
      target: undefined,
      enemyDmg: 0,
      vulnerability: 0,
    }).normal;
  const swings = (rates: number[]) => {
    let dealt = 0;
    for (let i = 0; i < MAX_KILL_SWINGS; i++) {
      dealt += hit(rates[i % rates.length]);
      if (dealt >= cubeHp - 1e-9) return i + 1;
    }
    return MAX_KILL_SWINGS;
  };
  const combo = mel.comboRates.length ? mel.comboRates : [1];
  return {
    psi,
    cubeHp,
    light: hit(combo[0]),
    heavy: hit(mel.heavyRate),
    lightSwings: swings(combo),
    heavySwings: swings([mel.heavyRate]),
  };
}

/** Seconds of a swing until it hits (the user's value, or the default). */
export function swingTimes(s: Pick<MeleeState, "lightTime" | "heavyTime">): {
  light: number;
  heavy: number;
} {
  const n = (x: string, d: number) => {
    const v = typedNumber(x);
    return x.trim() && Number.isFinite(v) && v > 0 ? Math.min(10, v) : d;
  };
  return {
    light: n(s.lightTime ?? "", DEFAULT_SWING_TIMES.light),
    heavy: n(s.heavyTime ?? "", DEFAULT_SWING_TIMES.heavy),
  };
}

/** The kill of the simulation (SimMeleeArm.kill). */
export function simKillOf(
  check: KillCheck,
  s: Pick<MeleeState, "lightTime" | "heavyTime">,
): SimKill {
  const tm = swingTimes(s);
  return {
    lightTime: tm.light,
    heavyTime: tm.heavy,
    lightSwings: check.lightSwings,
    heavySwings: check.heavySwings,
    lightHit: check.light,
    heavyHit: check.heavy,
  };
}
