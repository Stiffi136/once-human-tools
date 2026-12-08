/**
 * Damage model for direct weapon hits (physical damage).
 *
 * Community model (see docs/research.md), not verified against the game code:
 *
 *   hit = attack × falloff × (1 + Weapon DMG) × (1 + enemy-type DMG)
 *         × (1 + Crit DMG·[crit] + Weakspot DMG·[weakspot] + Vulnerability)
 *
 * Crit DMG and Weakspot DMG are additive in one bucket. All rates are fractions
 * (0.25 = 25 %).
 */
import type { Falloff } from "./weapons";

export interface DamageInput {
  /** Damage per bullet (per pellet for shotguns), after tier and star. */
  attack: number;
  pellets: number;
  rpm: number;
  magazine: number;
  reloadSeconds: number;
  critRate: number;
  critDmg: number;
  weakspotDmg: number;
  weaponDmg: number;
  /** DMG against the enemy type (normal, elite, boss, ...). */
  enemyDmg: number;
  vulnerability: number;
  /** Share of hits on a weakspot, 0..1. */
  weakspotHitRate: number;
  /** Distance to the target in m (with falloff). */
  distance?: number;
  falloff?: Falloff | null;
}

export interface DamageResult {
  falloffFactor: number;
  /** Damage of one bullet (pellet). */
  normal: number;
  crit: number;
  weakspot: number;
  critWeakspot: number;
  /** Expected damage of one bullet with crit rate and weakspot hit rate. */
  averageHit: number;
  /** Expected damage of one shot (all pellets). */
  averageShot: number;
  magazineDamage: number;
  /** Seconds to empty the magazine. */
  magazineTime: number;
  /** Magazine + reload. */
  cycleTime: number;
  /** DPS while firing, without reloads. */
  burstDps: number;
  /** DPS over full magazine and reload cycles. */
  sustainedDps: number;
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/** Damage factor at a distance: 1 up to fullRange, linear down to minFactor at minRange. */
export function falloffFactor(falloff: Falloff | null | undefined, distance: number | undefined): number {
  if (!falloff || distance === undefined || distance <= falloff.fullRange) return 1;
  if (distance >= falloff.minRange) return falloff.minFactor;
  const t = (distance - falloff.fullRange) / (falloff.minRange - falloff.fullRange);
  return 1 - t * (1 - falloff.minFactor);
}

export function computeDamage(i: DamageInput): DamageResult {
  const f = falloffFactor(i.falloff, i.distance);
  const base = i.attack * f * (1 + i.weaponDmg) * (1 + i.enemyDmg);
  const hit = (crit: boolean, weak: boolean) =>
    base * (1 + (crit ? i.critDmg : 0) + (weak ? i.weakspotDmg : 0) + i.vulnerability);

  const cr = clamp01(i.critRate);
  const ws = clamp01(i.weakspotHitRate);
  const averageHit = base * (1 + cr * i.critDmg + ws * i.weakspotDmg + i.vulnerability);
  const averageShot = averageHit * Math.max(1, i.pellets);

  const interval = i.rpm > 0 ? 60 / i.rpm : 0;
  const magazine = Math.max(1, i.magazine);
  const magazineTime = magazine * interval;
  const cycleTime = magazineTime + Math.max(0, i.reloadSeconds);
  const magazineDamage = averageShot * magazine;

  return {
    falloffFactor: f,
    normal: hit(false, false),
    crit: hit(true, false),
    weakspot: hit(false, true),
    critWeakspot: hit(true, true),
    averageHit,
    averageShot,
    magazineDamage,
    magazineTime,
    cycleTime,
    burstDps: interval > 0 ? averageShot / interval : 0,
    sustainedDps: cycleTime > 0 ? magazineDamage / cycleTime : 0,
  };
}
