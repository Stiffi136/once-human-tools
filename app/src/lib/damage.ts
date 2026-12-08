/**
 * Damage model: direct weapon hits and the keyword of the weapon trait.
 *
 * Community model (see docs/research.md), not verified against the game code:
 *
 *   hit = attack × (1 + Attack %) × falloff × (1 + Weapon DMG) × (1 + enemy-type DMG)
 *         × (1 + Crit DMG·[crit] + Weakspot DMG·[weakspot] + Vulnerability)
 *
 * Crit DMG and Weakspot DMG are additive in one bucket. All rates are fractions
 * (0.25 = 25 %).
 *
 * Keywords (formulas from the keyword buff descriptions in buff_level_data, see keywords.ts):
 *
 *   Shrapnel, Bounce (weapon DMG):  attack × base × (1 + Weapon DMG) × (1 + enemy DMG)
 *       × (1 + keyword DMG) × (1 + crit·Crit DMG + weakspot·Weakspot DMG + Vulnerability)
 *   status (Burn tick, Power Surge, Frost Vortex tick, Unstable Bomber):
 *       Psi Intensity × base [× stacks] × (1 + Status DMG) × (1 + Elemental DMG)
 *       × (1 + keyword DMG) × (1 + enemy DMG) × (1 + Vulnerability)
 *
 * Triggers per second = shots per second × chance × (1 + trigger chance bonus). DoT stacks
 * and buff uptime are averages over time (see keywordResult).
 */
import type { Element, KeywordParams } from "./keywords";
import { FAST_GUNNER_ATTACK_PER_STACK } from "./keywords";
import type { Falloff } from "./weapons";

/** Bonuses of one keyword (sums of "kw.<id>.<stat>" and "kw.all.<stat>"). */
export interface KeywordBonuses {
  dmg: number;
  chance: number;
  critRate: number;
  critDmg: number;
  weakspotDmg: number;
  base: number;
  stacks: number;
  duration: number;
  frequency: number;
  critEnable: number;
  count: number;
}

export const NO_KEYWORD_BONUSES: KeywordBonuses = {
  dmg: 0,
  chance: 0,
  critRate: 0,
  critDmg: 0,
  weakspotDmg: 0,
  base: 0,
  stacks: 0,
  duration: 0,
  frequency: 0,
  critEnable: 0,
  count: 0,
};

export interface KeywordInput {
  params: KeywordParams;
  bonuses: KeywordBonuses;
  /** Base trigger chance per shot (0..1) before the chance bonus. */
  chance: number;
  /** Whether the trigger chance bonus multiplies the chance. */
  usesChanceBonus: boolean;
}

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
  /** "Attack +x %": multiplies the damage per bullet. */
  attackPct?: number;
  /** Fire rate bonus (fraction). */
  fireRate?: number;
  /** Magazine capacity bonus (fraction of the base magazine). */
  magazinePct?: number;
  /** Psi Intensity (flat) and its percent bonus: the base of status damage. */
  psiIntensity?: number;
  psiPct?: number;
  statusDmg?: number;
  /** Elemental DMG by element. */
  elementalDmg?: Partial<Record<Element, number>>;
  /** Keyword of the weapon trait (null = none). */
  keyword?: KeywordInput | null;
  /**
   * Values of a buff keyword (mark, Fortress Warfare, Fast Gunner) as they are at one moment
   * (the simulation); without it the averages over time are used.
   */
  keywordBuff?: KeywordBuffValues | null;
}

/** What a buff keyword adds to the weapon damage. */
export interface KeywordBuffValues {
  weaponDmg: number;
  vulnerability: number;
  fireRate: number;
  attackPct: number;
}

/** Parts of one keyword hit, to compute a hit with or without crit and weakspot. */
export interface KeywordHitParts {
  /** Damage without the crit / weakspot bucket. */
  base: number;
  /** Crit rate of the keyword (0 if it cannot crit). */
  critRate: number;
  critDmg: number;
  /** Weakspot DMG (0 for status damage: no weakspot). */
  weakspotDmg: number;
  vulnerability: number;
  /** Vulnerability is a separate factor (status damage) instead of a part of the bucket. */
  separateVulnerability: boolean;
}

export interface KeywordResult {
  params: KeywordParams;
  /** Chance per shot after the bonus (0..1). */
  chancePerShot: number;
  /** Triggers per second while firing (with the trigger count). */
  procsPerSecond: number;
  /** Damage of one trigger: one hit (Shrapnel, Bounce, Surge, Bomber) or one full DoT. */
  perProc: number;
  /** Damage of one tick (DoT), else = perProc. */
  perTick: number;
  /** Base multiplier with bonus (of Attack, of Psi Intensity, or the buff value). */
  base: number;
  /** Average active stacks (Burn, Fast Gunner) or traps (Frost Vortex) while firing. */
  stacks: number;
  maxStacks: number;
  /** Seconds (with bonus); 0 = instant. */
  duration: number;
  /** Seconds between ticks (DoT, with the frequency bonus); 0 otherwise. */
  tick: number;
  /** Share of time a buff keyword is active while firing (mark, Fortress Warfare). */
  uptime: number;
  /** Values that a buff keyword adds to the weapon damage. */
  buff: { weaponDmg: number; vulnerability: number; fireRate: number; attackPct: number };
  /** Keyword DPS while firing and over magazine + reload cycles. */
  burstDps: number;
  sustainedDps: number;
  /** Parts of one hit / tick (for hits with and without crit, see keywordHit). */
  hit: KeywordHitParts;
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
  /** Effective magazine and fire rate (with bonuses). */
  magazine: number;
  rpm: number;
  keyword: KeywordResult | null;
  /** Weapon + keyword. */
  totalBurstDps: number;
  totalSustainedDps: number;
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
  const magazine = Math.max(1, Math.round(i.magazine * (1 + (i.magazinePct ?? 0))));
  const baseRpm = i.rpm * Math.max(0, 1 + (i.fireRate ?? 0));

  // buff keywords (mark, Fortress Warfare, Fast Gunner) change the weapon values first;
  // their trigger rate uses the fire rate without their own bonus
  const kwPre = i.keyword ? keywordRates(i.keyword, baseRpm) : null;
  const buff =
    i.keywordBuff ??
    (kwPre ? buffEffect(kwPre.k, kwPre.rate) : { weaponDmg: 0, vulnerability: 0, fireRate: 0, attackPct: 0 });

  const rpm = baseRpm * (1 + buff.fireRate);
  const attack = i.attack * (1 + (i.attackPct ?? 0) + buff.attackPct);
  const weaponDmg = i.weaponDmg + buff.weaponDmg;
  const vulnerability = i.vulnerability + buff.vulnerability;
  const base = attack * f * (1 + weaponDmg) * (1 + i.enemyDmg);
  const hit = (crit: boolean, weak: boolean) =>
    base * (1 + (crit ? i.critDmg : 0) + (weak ? i.weakspotDmg : 0) + vulnerability);

  const cr = clamp01(i.critRate);
  const ws = clamp01(i.weakspotHitRate);
  const averageHit = base * (1 + cr * i.critDmg + ws * i.weakspotDmg + vulnerability);
  const averageShot = averageHit * Math.max(1, i.pellets);

  const interval = rpm > 0 ? 60 / rpm : 0;
  const magazineTime = magazine * interval;
  const cycleTime = magazineTime + Math.max(0, i.reloadSeconds);
  const magazineDamage = averageShot * magazine;
  const burstDps = interval > 0 ? averageShot / interval : 0;
  const sustainedDps = cycleTime > 0 ? magazineDamage / cycleTime : 0;
  const firingShare = cycleTime > 0 ? magazineTime / cycleTime : 0;

  const keyword = i.keyword
    ? keywordResult(i, i.keyword, {
        rpm,
        baseRpm,
        firingShare,
        attack,
        falloff: f,
        weaponDmg,
        vulnerability,
        buff,
      })
    : null;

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
    burstDps,
    sustainedDps,
    magazine,
    rpm,
    keyword,
    totalBurstDps: burstDps + (keyword?.burstDps ?? 0),
    totalSustainedDps: sustainedDps + (keyword?.sustainedDps ?? 0),
  };
}

/** Keyword values with bonuses and the trigger rate at a fire rate. */
function keywordRates(kw: KeywordInput, rpm: number) {
  const p = kw.params;
  const b = kw.bonuses;
  const chancePerShot = clamp01(kw.chance * (kw.usesChanceBonus ? 1 + b.chance : 1));
  const count = Math.max(1, Math.round(p.count + b.count));
  const rate = (rpm / 60) * chancePerShot * count;
  const k = {
    p,
    b,
    chancePerShot,
    base: Math.max(0, p.base + b.base),
    maxStacks: Math.max(1, Math.round(p.stacks + b.stacks)),
    duration: Math.max(0, p.duration * (1 + b.duration)),
    tick: p.tick > 0 ? p.tick / Math.max(0.01, 1 + b.frequency) : 0,
    crit: p.critEnable || b.critEnable >= 1,
  };
  return { k, rate };
}

type Rates = ReturnType<typeof keywordRates>["k"];

/** Average share of time a refreshed effect of `duration` s is active at `rate` triggers per s. */
export function uptimeOf(rate: number, duration: number): number {
  return duration > 0 && rate > 0 ? 1 - Math.exp(-rate * duration) : 0;
}

/**
 * Average stacks of an effect whose stacks refresh on each trigger (Burn, Fast Gunner) or
 * of independent copies with their own duration (Frost Vortex traps): about triggers per
 * second × duration, at most the max stacks. An approximation; the game may differ.
 */
export function averageStacks(rate: number, duration: number, max: number): number {
  return Math.min(max, Math.max(0, rate * duration));
}

function buffEffect(k: Rates, rate: number) {
  const out = { weaponDmg: 0, vulnerability: 0, fireRate: 0, attackPct: 0 };
  if (k.p.kind !== "buff") return out;
  const uptime = uptimeOf(rate, k.duration);
  if (k.p.id === "bullseye") out.vulnerability = k.base * uptime;
  else if (k.p.id === "fortress") out.weaponDmg = k.base * uptime;
  else if (k.p.id === "fastGunner") {
    const stacks = averageStacks(rate, k.duration, k.maxStacks);
    out.fireRate = k.base * stacks;
    out.attackPct = FAST_GUNNER_ATTACK_PER_STACK * stacks;
  }
  return out;
}

interface WeaponState {
  rpm: number;
  baseRpm: number;
  firingShare: number;
  attack: number;
  falloff: number;
  weaponDmg: number;
  vulnerability: number;
  buff: KeywordResult["buff"];
}

function keywordResult(i: DamageInput, kw: KeywordInput, w: WeaponState): KeywordResult {
  const { k, rate: preRate } = keywordRates(kw, w.baseRpm);
  // damage keywords trigger at the final fire rate; buffs use the rate without their own bonus
  const rate = k.p.kind === "buff" ? preRate : keywordRates(kw, w.rpm).rate;
  const sustainedRate = rate * w.firingShare;
  const b = k.b;
  const cr = k.crit ? clamp01(i.critRate + b.critRate) : 0;
  const critFactor = (weak: number) => 1 + cr * (i.critDmg + b.critDmg) + weak;

  let perTick = 0;
  const hit: KeywordHitParts = {
    base: 0,
    critRate: cr,
    critDmg: i.critDmg + b.critDmg,
    weakspotDmg: 0,
    vulnerability: w.vulnerability,
    separateVulnerability: false,
  };
  if (k.p.kind === "hit") {
    const ws = clamp01(i.weakspotHitRate) * (i.weakspotDmg + b.weakspotDmg);
    hit.base = w.attack * k.base * w.falloff * (1 + w.weaponDmg) * (1 + i.enemyDmg) * (1 + b.dmg);
    hit.weakspotDmg = i.weakspotDmg + b.weakspotDmg;
    perTick = hit.base * (critFactor(ws) + w.vulnerability);
  } else if (k.p.kind === "dot" || k.p.kind === "burst") {
    const psi = Math.max(0, (i.psiIntensity ?? 0) * (1 + (i.psiPct ?? 0)));
    const elem = k.p.element ? (i.elementalDmg?.[k.p.element] ?? 0) : 0;
    hit.base =
      psi *
      k.base *
      (1 + (i.statusDmg ?? 0)) *
      (1 + elem) *
      (1 + b.dmg) *
      (1 + i.enemyDmg) *
      (1 + w.vulnerability);
    hit.separateVulnerability = true;
    perTick = hit.base * critFactor(0);
  }

  let perProc = perTick;
  let stacks = 0;
  let uptime = 0;
  let burstDps = 0;
  let sustainedDps = 0;
  if (k.p.kind === "dot" && k.tick > 0) {
    const ticks = Math.floor(k.duration / k.tick + 1e-9);
    perProc = perTick * ticks;
    // Burn: stacks on one target; Frost Vortex: traps at the same time (each ticks on its own)
    stacks = averageStacks(rate, k.duration, k.maxStacks);
    burstDps = (perTick / k.tick) * stacks;
    sustainedDps = (perTick / k.tick) * averageStacks(sustainedRate, k.duration, k.maxStacks);
  } else if (k.p.kind === "hit" || k.p.kind === "burst") {
    burstDps = rate * perProc;
    sustainedDps = sustainedRate * perProc;
  } else {
    uptime = uptimeOf(rate, k.duration);
    stacks = k.p.id === "fastGunner" ? averageStacks(rate, k.duration, k.maxStacks) : uptime;
  }

  return {
    params: k.p,
    chancePerShot: k.chancePerShot,
    procsPerSecond: rate,
    perProc,
    perTick,
    base: k.base,
    stacks,
    maxStacks: k.maxStacks,
    duration: k.duration,
    tick: k.tick,
    uptime,
    buff: w.buff,
    burstDps,
    sustainedDps,
    hit,
  };
}

/** Damage of one keyword hit or tick with or without crit and weakspot (see KeywordHitParts). */
export function keywordHit(h: KeywordHitParts, crit: boolean, weak: boolean): number {
  const bucket = 1 + (crit && h.critRate > 0 ? h.critDmg : 0) + (weak ? h.weakspotDmg : 0);
  return h.base * (h.separateVulnerability ? bucket : bucket + h.vulnerability);
}
