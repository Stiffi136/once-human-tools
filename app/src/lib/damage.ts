/**
 * Damage model: direct weapon hits and the keyword of the weapon trait.
 *
 * Every hit goes through the damage formula of the game (formula.ts: the graph of
 * game_common/data/formula_data/damage_formula, or its built-in copy without the game
 * data). In the buckets of the calculator (docs/research.md, "Damage formula (game data)"):
 *
 *   hit = attack value × (1 + attack-type DMG) × (1 + keyword DMG) × (1 + Elemental DMG)
 *         × (1 + Crit DMG·[crit] + Weakspot DMG·[weakspot]) × (1 + enemy DMG) × falloff
 *         × (1 + final DMG) × (1 + Vulnerability − damage reduction)
 *
 *   weapon bullet:       attack value = Attack × (1 + Attack %), attack type "remote"
 *                        (Weapon DMG), element physics, no keyword
 *   Shrapnel, Bounce:    Attack × base, "remote" (Weapon DMG), keyword DMG, crit (if the
 *                        keyword can crit), weakspot
 *   status (Burn, Power Surge, Frost Vortex, Unstable Bomber): Psi Intensity × base [× stacks],
 *                        "dot" (Status DMG), Elemental DMG, keyword DMG, no weakspot, crit
 *                        only with the keyword's crit enable
 *
 * Crit DMG and Weakspot DMG are additive in one bucket; Vulnerability is its own factor.
 * All rates are fractions (0.25 = 25 %). The target (target.ts) adds its damage reduction,
 * resistances and body part; DMG against a target with a status counts with the share of
 * time that the target has the status (fixed by the target, or estimated from the keyword:
 * 1 − e^(−triggers per second × duration); the simulation sets it at each moment).
 *
 * Triggers per second = shots per second × chance × (1 + trigger chance bonus). DoT stacks
 * and buff uptime are averages over time (see keywordResult).
 *
 *   combat deviation:    Psi Intensity × its attack per point of Psi Intensity, its attack type
 *                        (remote: Weapon DMG, dot: Status DMG, skill) and element, the player's
 *                        bonuses (the hit uses the owner's snapshot), no weakspot (see deviations.ts)
 */
import {
  averageOf,
  damageFormula,
  ELEMENT_TYPE,
  hitOutcomes,
  ATTACK_TYPE,
  type FormulaGraph,
  type HitOutcomes,
  type HitSpec,
  type TargetValues,
} from "./formula";
import type { Element, KeywordId, KeywordParams } from "./keywords";
import type { StatusStat } from "./mods";
import { FAST_GUNNER_ATTACK_PER_STACK } from "./keywords";
import {
  anyStatusShare,
  DUMMY_TARGET,
  STATUS_OF_KEYWORD,
  statusUptime,
  TARGET_STATUSES,
  type ResistElement,
  type TargetSpec,
  type TargetStatus,
} from "./target";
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

/** The own hits of a combat deviation (see deviations.ts DeviationOwnDamage). */
export interface DeviationHitInput {
  /** Attack value of a hit = Psi Intensity (with percent bonuses) × attackPerPsi. */
  attackPerPsi: number;
  /** formula_attack_type (2 remote, 4 dot, 5 skill) and element_type (0 physics, 1 fire, 2 ice, 3 lightning, 6 explode). */
  attackType: number;
  element: number;
  /** Seconds between two hits. */
  interval: number;
  /** Share of the hits on a weakspot (default 0: the deviation's own hits). */
  weakspot?: number;
  /** The attack value itself (an own hit of a tree: Attack × 8), instead of Psi Intensity × attackPerPsi. */
  attack?: number;
  /**
   * keyword_status_id of keyword damage (an own hit of a tree with is_keyword_damage: Cosmic Visitor's
   * Ice Spear, 303 Frost Vortex): the keyword's bonuses count when it is the weapon's keyword.
   */
  keyword?: number;
}

/** Damage of the deviation's hit. */
export interface DeviationHitResult {
  hit: HitOutcomes;
  /** Expected damage of a hit and per second (one hit every `interval` s). */
  average: number;
  dps: number;
  /** Attack value of a hit. */
  attack: number;
}

/** The element name of an element_type of the formula. */
const ELEMENT_OF_TYPE: Record<number, ResistElement> = { 0: "physics", 1: "blaze", 2: "frost", 3: "shock", 6: "blast" };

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
  /** Reload time of the weapon without Reload Efficiency (s); used when `reload` is missing. */
  reloadSeconds: number;
  /** The parts of the reload as the game times them (weapons.ts reloadSpecOf); missing: `reloadSeconds`. */
  reload?: ReloadSpec | null;
  /** Reload Efficiency (weapon_reload_time_reduce, fraction): the reload takes reloadSeconds / (1 + x). */
  reloadEff?: number;
  critRate: number;
  critDmg: number;
  weakspotDmg: number;
  weaponDmg: number;
  /** DMG against the enemy type (normal, elite, boss, ...). */
  enemyDmg: number;
  vulnerability: number;
  /** Share of the hits on a weakspot, 0..1 (of the hits, not of the shots). */
  weakspotHitRate: number;
  /**
   * Share of the shots that hit, 0..1 (missing: 1; the combat scenario's hit rate): a miss deals no
   * damage and triggers no keyword ("on hit").
   */
  hitRate?: number;
  /** Distance to the target in m (with falloff). */
  distance?: number;
  falloff?: Falloff | null;
  /** "Attack +x %": multiplies the damage per bullet. */
  attackPct?: number;
  /** Fire rate bonus (weapon_rpm_add_rate, fraction): it shortens the shot interval, not the bolt pull. */
  fireRate?: number;
  /**
   * The shot cycle of the weapon (weapons.ts shotInterval, plugTime, shotsPerPlug); missing: 60 / rpm
   * between two shots, no bolt pull.
   */
  shotCycle?: ShotCycleSpec | null;
  /** Bolt speed (weapon_plug_speed_add_rate, fraction): the bolt pull takes plugTime × (1 − x). */
  plugSpeed?: number;
  /**
   * Post-Fire Delay reduction (weapon_shootbackswing_plug_time_reduce, fraction): a shot with a bolt
   * pull after it waits interval × (1 − x) before the bolt pull starts.
   */
  postFireReduce?: number;
  /**
   * Animation canceling (the combat scenario): the reaction time δ in s after a shot with a bolt
   * pull, which then starts at once (null / missing: off). See shotCycle.
   */
  cancelDelay?: number | null;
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
  /** Final DMG bonus (final_dam_add_rate, E98): a factor of its own. */
  finalDmg?: number;
  /** The damage formula of the game data (null / missing: the built-in copy). */
  formula?: FormulaGraph | null;
  /** The target (default: a training dummy, target.ts DUMMY_TARGET); the vulnerability is the build's. */
  target?: TargetSpec;
  /** DMG against a target with a status (bucket "vs.<status>"; "all": any status). */
  vsStatus?: Partial<Record<TargetStatus | "all", number>>;
  /**
   * Crit rate, crit DMG and weakspot DMG against a target with a status (buckets
   * "vs.<status>.<stat>"): added to the hit with the status's share of time.
   */
  vsStatusStats?: Partial<Record<TargetStatus | "all", Partial<Record<StatusStat, number>>>>;
  /**
   * Share of time (0..1) that the target has a status from the fight (the simulation: 0 or 1
   * at this moment). Missing: estimated from the weapon's keyword. Statuses of the target
   * itself (TargetSpec.statuses) always count.
   */
  statusUptime?: Partial<Record<TargetStatus, number>>;
  /** The own hits of the combat deviation (null / missing: none). */
  deviation?: DeviationHitInput | null;
  /**
   * Caps on values that effects of the build set (NodeLimitAttr, see capsOf): Fortune's Favor
   * "cannot deal Weakspot DMG" caps the Weakspot DMG at 0, so a weakspot hit deals the damage of a
   * normal hit (keyword weakspot bonuses are their own attribute and stay).
   */
  caps?: Partial<Record<CapField, number>>;
}

/** Values of the damage input that a cap can limit, by attribute. */
export const CAP_FIELDS = {
  weak_dam_rate: "weakspotDmg",
  crit_rate: "critRate",
  crit_dam_rate: "critDmg",
  attack_type_dam_add_rate_remote: "weaponDmg",
} as const;
export type CapField = (typeof CAP_FIELDS)[keyof typeof CAP_FIELDS];

/**
 * The caps of a list of attribute caps (NodeLimitAttr: several caps on one attribute, the highest
 * priority wins, equal priorities: the smaller cap). Attributes without a field of the damage
 * input are left out.
 */
export function capsOf(list: readonly { attr: string; value: number; priority: number }[]): Partial<Record<CapField, number>> {
  const best = new Map<string, { value: number; priority: number }>();
  for (const l of list) {
    if (!(l.attr in CAP_FIELDS)) continue;
    const b = best.get(l.attr);
    if (!b || l.priority > b.priority || (l.priority === b.priority && l.value < b.value)) best.set(l.attr, l);
  }
  const out: Partial<Record<CapField, number>> = {};
  for (const [attr, l] of best) out[CAP_FIELDS[attr as keyof typeof CAP_FIELDS]] = l.value;
  return out;
}

/** The input with its caps applied. */
export function cappedInput(i: DamageInput): DamageInput {
  const c = i.caps;
  if (!c) return i;
  const out = { ...i };
  for (const k of Object.keys(c) as CapField[]) {
    const v = c[k];
    if (v !== undefined) out[k] = Math.min(out[k], v);
  }
  return out;
}

/** What a buff keyword adds to the weapon damage. */
export interface KeywordBuffValues {
  weaponDmg: number;
  vulnerability: number;
  fireRate: number;
  attackPct: number;
}

/** One keyword hit or tick in its outcomes (crit / weakspot), see keywordHit. */
export type KeywordHitParts = HitOutcomes;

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
  /** Reload time with the Reload Efficiency (s). */
  reloadSeconds: number;
  /** Reload time without the Reload Efficiency (s; one-by-one: for this magazine). */
  reloadBase: number;
  /** DPS while firing, without reloads. */
  burstDps: number;
  /** DPS over full magazine and reload cycles. */
  sustainedDps: number;
  /** Effective magazine and fire rate (with bonuses). */
  magazine: number;
  /** Mean fire rate in sustained fire (60 / shot.mean), with bonuses and the bolt pull. */
  rpm: number;
  /** The shot cycle with the bonuses (see shotCycle). */
  shot: ShotCycle;
  keyword: KeywordResult | null;
  /** Weapon + keyword + the combat deviation's own hits. */
  totalBurstDps: number;
  totalSustainedDps: number;
  /** The formula used: the graph of the game data or the built-in copy, and its version. */
  formula: { source: "game" | "builtin"; version: number };
  /** Share of time that the target has each status (fixed, from the keyword, or from the fight). */
  statusShare: Partial<Record<TargetStatus, number>>;
  /** DMG against the target's status of a weapon hit, weighted with the shares (fraction). */
  statusBonus: number;
  /** The combat deviation's own hits (null: none). */
  deviation: DeviationHitResult | null;
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/** Bounds of Reload Efficiency (char_property_data weapon_reload_time_reduce: min_val, max_val). */
export const RELOAD_EFF_MIN = -0.9;
export const RELOAD_EFF_MAX = 10;

/**
 * The reload time with Reload Efficiency, as the game computes it
 * (SubCompGunParamsServer._update_reload_loop_time): reload_loop_time_server = (time of the reload
 * speed) / (1 + weapon_reload_time_reduce). All sources change the one attribute, so they add up;
 * the sum stays within the bounds of the attribute. Dev blog 2.3.1: +15 % takes 3.634 s to 3.16 s.
 */
export function reloadTime(seconds: number, eff = 0): number {
  return Math.max(0, seconds) / (1 + reloadEffOf(eff));
}

/**
 * The value of the attribute: within its bounds, rounded to 3 decimals (AffixUtils.adjust_attr_val,
 * the last step of every attribute: a rate is round(x, 3)).
 */
function reloadEffOf(eff: number): number {
  const x = Math.min(RELOAD_EFF_MAX, Math.max(RELOAD_EFF_MIN, eff));
  return Math.round(x * 1000) / 1000;
}

/**
 * The parts of a reload of an empty magazine (gun_base_params_data, see docs/research.md, "Reload
 * time"):
 *   loop   reload_loop_time_server without Reload Efficiency: a·v² + b·v + c of the weapon's template
 *          (gun_reload_formula_template_data) with v = reload_loop_affix_value
 *   front, back   reload_front_swing_time, reload_back_swing_time
 *   emptyRate     reload_time_rate_empty: the loop of an empty magazine is longer (client
 *                 SubCompReloadPlayer._start_reload_normal)
 *   perRound      clip_reload_mode 2 (one by one: shotguns with a pump, grenade launchers): a loop
 *                 per round
 */
export interface ReloadSpec {
  loop: number;
  front: number;
  back: number;
  emptyRate: number;
  perRound: boolean;
}

/**
 * The time of a reload of an empty magazine with `rounds` rounds and Reload Efficiency x, as the game
 * computes its parts (SubCompGunParamsServer): loop / (1 + x); the front swing × r / (1 + x) and the
 * back swing × r × (1 − x), with r = the loop's share of its time without x (1 / (1 + x)).
 * A full reload: front + loop × reload_time_rate_empty + back; one by one: front + rounds × loop + back.
 */
export function reloadTimeOf(spec: ReloadSpec, eff: number, rounds: number): number {
  const x = reloadEffOf(eff);
  const r = 1 / (1 + x);
  const loop = Math.max(0, spec.loop) * r;
  const front = Math.max(0, spec.front) * r * r;
  const back = Math.max(0, spec.back * r * (1 - x));
  const body = spec.perRound ? Math.max(1, rounds) * loop : loop * (spec.emptyRate || 1);
  return front + body + back;
}

/** Bounds of the attributes of the shot cycle (char_property_data min_val, max_val). */
export const FIRE_RATE_MIN = -0.9;
export const FIRE_RATE_MAX = 5;
export const PLUG_SPEED_MIN = -10;
export const PLUG_SPEED_MAX = 0.999;
export const POST_FIRE_MIN = 0;
export const POST_FIRE_MAX = 0.8;
/** Default reaction time of animation canceling (s; an assumption, see docs/research.md "Shot cycle"). */
export const CANCEL_DELAY = 0.1;

/** The shot cycle of a weapon without bonuses (weapons.ts). */
export interface ShotCycleSpec {
  /** Seconds between two shots (single_time_interval / auto_time_interval of the fire mode). */
  interval: number;
  /** Seconds of a bolt pull or pump (plug_time); 0: none. */
  plugTime: number;
  /** A bolt pull after every n-th shot (shoot_time_to_trigger_plug); 0: none. */
  shotsPerPlug: number;
}

/** The shot cycle with the bonuses. */
export interface ShotCycle {
  /** I: seconds between two shots without a bolt pull (interval / (1 + fire rate)). */
  interval: number;
  /** P: seconds of a bolt pull (plugTime × (1 − bolt speed)); 0: none. */
  plug: number;
  /** n: shots per bolt pull; 0: none. */
  shotsPerPlug: number;
  /** Seconds from a shot to the start of its bolt pull (the fire step: I × (1 − r), or δ when canceled). */
  fire: number;
  /** T: seconds from a shot with a bolt pull to the next shot. */
  plugged: number;
  /** Mean seconds per shot in sustained fire: ((n − 1) × I + T) / n, without a bolt pull I. */
  mean: number;
  /** Animation canceling counted (on, and the weapon has a bolt pull). */
  cancel: boolean;
}

const attrOf = (x: number, lo: number, hi: number) => Math.round(Math.min(hi, Math.max(lo, x)) * 1000) / 1000;

/**
 * The shot cycle as the game times it (docs/research.md, "Shot cycle"):
 *   I = interval / (1 + weapon_rpm_add_rate)                 SubCompGunParamsServer.update_shoot_interval
 *   P = plugTime × (1 − weapon_plug_speed_add_rate)          _update_shoot_plug_time
 *   a shot with a bolt pull: the fire step takes I × (1 − weapon_shootbackswing_plug_time_reduce)
 *   (CompShootBase.on_fire_imp), then the bolt pull; the next shot also waits for I
 *   (CompShootPlayerClient._check_base_condition_valid): T = max(I, I × (1 − r) + P)
 *   animation canceling (`cancelDelay` δ): the rest of the fire step is skipped, T = max(I, δ + P)
 * The fire rate shortens only I. `fireFactor`: a further factor of the fire rate (Fast Gunner).
 */
export function shotCycle(
  spec: ShotCycleSpec,
  b: { fireRate?: number; fireFactor?: number; plugSpeed?: number; postFireReduce?: number; cancelDelay?: number | null } = {},
): ShotCycle {
  const fr = Math.min(FIRE_RATE_MAX, Math.max(FIRE_RATE_MIN, b.fireRate ?? 0));
  const interval = Math.max(0, spec.interval) / (1 + fr) / Math.max(0.01, b.fireFactor ?? 1);
  const n = spec.plugTime > 0 ? Math.max(0, Math.round(spec.shotsPerPlug)) : 0;
  if (!n) return { interval, plug: 0, shotsPerPlug: 0, fire: interval, plugged: interval, mean: interval, cancel: false };
  const plug = spec.plugTime * (1 - attrOf(b.plugSpeed ?? 0, PLUG_SPEED_MIN, PLUG_SPEED_MAX));
  const r = attrOf(b.postFireReduce ?? 0, POST_FIRE_MIN, POST_FIRE_MAX);
  const cancel = b.cancelDelay !== null && b.cancelDelay !== undefined && Number.isFinite(b.cancelDelay);
  const fire = cancel ? Math.max(0, b.cancelDelay!) : interval * (1 - r);
  const plugged = Math.max(interval, fire + plug);
  return { interval, plug, shotsPerPlug: n, fire, plugged, mean: ((n - 1) * interval + plugged) / n, cancel };
}

/**
 * Seconds from the first shot of a magazine of `rounds` rounds to the start of its reload: a bolt pull
 * after every n-th shot, but not after the last one (SubCompGunRuntimeParamsBase
 * ._update_shoot_num_to_trigger_plug: only with rounds left); after the last shot the interval I.
 */
export function magazineSeconds(c: ShotCycle, rounds: number): number {
  const m = Math.max(0, Math.round(rounds));
  const plugs = c.shotsPerPlug > 0 && m > 0 ? Math.floor((m - 1) / c.shotsPerPlug) : 0;
  return m * c.interval + plugs * (c.plugged - c.interval);
}

/** The shot cycle of a damage input (missing: 60 / rpm, no bolt pull). */
export function shotSpecOf(i: Pick<DamageInput, "rpm" | "shotCycle">): ShotCycleSpec {
  return i.shotCycle && i.shotCycle.interval > 0
    ? i.shotCycle
    : { interval: i.rpm > 0 ? 60 / i.rpm : 0, plugTime: 0, shotsPerPlug: 0 };
}

/**
 * Python's round() of a positive number: halves go to the even neighbour (12.5 → 12, 13.5 → 14).
 * The game rounds absolute attributes so (AffixUtils.adjust_attr_val: int(round(x))).
 */
export function roundHalfEven(x: number): number {
  const f = Math.floor(x);
  const d = x - f;
  if (d > 0.5) return f + 1;
  if (d < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

/** Damage factor at a distance: 1 up to fullRange, linear down to minFactor at minRange. */
export function falloffFactor(falloff: Falloff | null | undefined, distance: number | undefined): number {
  if (!falloff || distance === undefined || distance <= falloff.fullRange) return 1;
  if (distance >= falloff.minRange) return falloff.minFactor;
  const t = (distance - falloff.fullRange) / (falloff.minRange - falloff.fullRange);
  return 1 - t * (1 - falloff.minFactor);
}

export function computeDamage(input: DamageInput): DamageResult {
  const c0 = cappedInput(input);
  // a target without a weak part (an enemy of the game data): no hit is a weakspot hit
  const capped = c0.target?.weakspot === false && c0.weakspotHitRate ? { ...c0, weakspotHitRate: 0 } : c0;
  // misses: no damage, no keyword trigger (the keywords trigger on a hit)
  const hitRate = clamp01(capped.hitRate ?? 1);
  const i =
    capped.keyword && hitRate < 1
      ? { ...capped, keyword: { ...capped.keyword, chance: capped.keyword.chance * hitRate } }
      : capped;
  const f = falloffFactor(i.falloff, i.distance);
  // the attribute: base × (1 + Magazine %), within 1 … 9999, int(round()) with Python's round
  // (CompPropertyFormula._calc_attr_by_base_formula, AffixUtils.adjust_attr_val)
  const magazine = Math.min(9999, Math.max(1, roundHalfEven(i.magazine * (1 + (i.magazinePct ?? 0)))));
  const spec = shotSpecOf(i);
  const cycleOf = (fireFactor: number) =>
    shotCycle(spec, {
      fireRate: i.fireRate,
      fireFactor,
      plugSpeed: i.plugSpeed,
      postFireReduce: i.postFireReduce,
      cancelDelay: i.cancelDelay,
    });
  const rpmOf = (c: ShotCycle) => (c.mean > 0 ? 60 / c.mean : 0);
  const baseRpm = rpmOf(cycleOf(1));

  // buff keywords (mark, Fortress Warfare, Fast Gunner) change the weapon values first;
  // their trigger rate uses the fire rate without their own bonus
  const kwPre = i.keyword ? keywordRates(i.keyword, baseRpm) : null;
  const buff =
    i.keywordBuff ??
    (kwPre ? buffEffect(kwPre.k, kwPre.rate) : { weaponDmg: 0, vulnerability: 0, fireRate: 0, attackPct: 0 });

  const shot = cycleOf(1 + buff.fireRate);
  const rpm = rpmOf(shot);
  const attack = i.attack * (1 + (i.attackPct ?? 0) + buff.attackPct);
  const weaponDmg = i.weaponDmg + buff.weaponDmg;
  const vulnerability = i.vulnerability + buff.vulnerability;
  const formula = damageFormula(i.formula);
  const target: TargetSpec = i.target ?? DUMMY_TARGET;
  const shares = statusShares(i, target, baseRpm, rpm);
  const hb = hitBase(i, target, vulnerability, shares);
  // a bullet: attack type "remote" (Weapon DMG), physical, no keyword
  const o = hitOutcomes(formula, {
    ...hb("physics", "remote", true),
    attack,
    attackType: ATTACK_TYPE.remote,
    element: ELEMENT_TYPE.physics,
    falloff: f,
    typeDmg: weaponDmg,
  });

  const ws = clamp01(i.weakspotHitRate);
  const averageHit = averageOf(o, ws);
  const averageShot = averageHit * Math.max(1, i.pellets);

  // the mean seconds per shot in sustained fire; the magazine: no bolt pull after its last shot
  const interval = shot.mean;
  const magazineTime = magazineSeconds(shot, magazine);
  const reloadSeconds = i.reload
    ? reloadTimeOf(i.reload, i.reloadEff ?? 0, magazine)
    : reloadTime(i.reloadSeconds, i.reloadEff);
  const reloadBase = i.reload ? reloadTimeOf(i.reload, 0, magazine) : Math.max(0, i.reloadSeconds);
  const cycleTime = magazineTime + reloadSeconds;
  // the damage per shot fired (averageShot is per shot that hits)
  const magazineDamage = averageShot * hitRate * magazine;
  const burstDps = interval > 0 ? (averageShot * hitRate) / interval : 0;
  const sustainedDps = cycleTime > 0 ? magazineDamage / cycleTime : 0;
  // the keyword's triggers per cycle: one chance per shot of the magazine (at the mean fire rate)
  const firingShare = cycleTime > 0 ? Math.min(1, (magazine * interval) / cycleTime) : 0;

  const keyword = i.keyword
    ? keywordResult(i, i.keyword, {
        rpm,
        baseRpm,
        firingShare,
        attack,
        falloff: f,
        weaponDmg,
        buff,
        formula,
        hb,
      })
    : null;

  const bullet = hb("physics", "remote", true);
  const deviation = i.deviation ? deviationHit(i, i.deviation, formula, hb, weaponDmg) : null;
  return {
    falloffFactor: f,
    normal: o.normal,
    crit: o.crit,
    weakspot: o.weakspot,
    critWeakspot: o.critWeakspot,
    averageHit,
    averageShot,
    magazineDamage,
    magazineTime,
    cycleTime,
    reloadSeconds,
    reloadBase,
    burstDps,
    sustainedDps,
    magazine,
    rpm,
    shot,
    keyword,
    // the combat deviation hits on its own rhythm: the same DPS while firing and over cycles
    totalBurstDps: burstDps + (keyword?.burstDps ?? 0) + (deviation?.dps ?? 0),
    totalSustainedDps: sustainedDps + (keyword?.sustainedDps ?? 0) + (deviation?.dps ?? 0),
    formula: { source: formula.source, version: formula.version },
    statusShare: shares,
    statusBonus: (bullet.statusDmg ?? 0) + (bullet.statusAllDmg ?? 0),
    deviation,
  };
}

/**
 * A hit of the combat deviation: the attack value from the player's Psi Intensity, the player's
 * bonuses of its attack type and element (the game takes the owner's snapshot as the attacker),
 * no body part and no weakspot (assumption). Skill hits (type 5) get no attack-type bonus and no
 * attack-type resistance (the calculator has no bucket for them).
 */
function deviationHit(
  i: DamageInput,
  d: DeviationHitInput,
  formula: ReturnType<typeof damageFormula>,
  hb: HitBaseOf,
  weaponDmg: number,
): DeviationHitResult | null {
  const psi = Math.max(0, (i.psiIntensity ?? 0) * (1 + (i.psiPct ?? 0)));
  const attack = d.attack ?? psi * Math.max(0, d.attackPerPsi);
  if (!(attack > 0)) return null;
  const element = ELEMENT_OF_TYPE[d.element] ?? "physics";
  const dot = d.attackType === ATTACK_TYPE.dot;
  const remote = d.attackType === ATTACK_TYPE.remote;
  const base = hb(element, dot ? "dot" : "remote", false);
  // keyword damage of the weapon's keyword: its bonuses (DMG, crit), as the keyword's own hits
  const kw = d.keyword && i.keyword && KEYWORD_STATUS[i.keyword.params.id] === d.keyword ? keywordRates(i.keyword, 0).k : null;
  const spec: HitSpec = {
    ...base,
    ...(kw
      ? {
          keyword: d.keyword,
          keywordDmg: kw.b.dmg,
          keywordCritEnable: kw.crit,
          keywordCritRate: kw.b.critRate,
          keywordCritDmg: kw.b.critDmg,
          keywordWeakspotDmg: kw.b.weakspotDmg,
        }
      : {}),
    attack,
    attackType: d.attackType,
    element: ELEMENT_TYPE[element],
    typeDmg: dot ? (i.statusDmg ?? 0) : remote ? weaponDmg : 0,
    elementDmg: element === "physics" ? 0 : (i.elementalDmg?.[element as Element] ?? 0),
    target: dot || remote ? base.target : { ...base.target, attackTypeResist: 0 },
  };
  const hit = hitOutcomes(formula, spec);
  const average = averageOf(hit, d.weakspot ?? 0);
  return { hit, average, dps: d.interval > 0 ? average / d.interval : 0, attack };
}

/**
 * Share of time that the target has each status: 1 for the target's own statuses, the
 * fight's value (simulation), or for the status of the weapon's keyword the uptime
 * 1 − e^(−triggers per second while firing × duration of the status).
 */
function statusShares(
  i: DamageInput,
  target: TargetSpec,
  baseRpm: number,
  rpm: number,
): Partial<Record<TargetStatus, number>> {
  const out: Partial<Record<TargetStatus, number>> = {};
  const kw = i.keyword;
  const own = kw ? STATUS_OF_KEYWORD[kw.params.id] : undefined;
  for (const s of TARGET_STATUSES) {
    let v = 0;
    if (target.statuses.includes(s)) v = 1;
    else if (i.statusUptime?.[s] !== undefined) v = clamp01(i.statusUptime[s] ?? 0);
    else if (kw && own === s) {
      const { k, rate } = keywordRates(kw, kw.params.kind === "buff" ? baseRpm : rpm);
      v = statusUptime(rate, k.duration > 0 ? k.duration : (kw.params.statusLife ?? 0));
    }
    if (v > 0) out[s] = v;
  }
  return out;
}

/** Resistance of the target for an element. */
const resistOf = (t: TargetSpec, e: ResistElement) => t.resist[e] ?? 0;

/**
 * The values of a hit that do not depend on the kind of hit, for an element and an attack
 * type. `partHit`: the hit lands on a body part (bullets, Shrapnel, Bounce; status damage
 * not). `ownStatus`: the status that the hit itself belongs to (a Burn tick: the target burns).
 */
function hitBase(i: DamageInput, target: TargetSpec, vulnerability: number, shares: Partial<Record<TargetStatus, number>>) {
  return (element: ResistElement, type: "remote" | "dot", partHit: boolean, ownStatus?: TargetStatus): HitSpec => {
    const sh = ownStatus ? { ...shares, [ownStatus]: 1 } : shares;
    const vs = i.vsStatus ?? {};
    let statusDmg = 0;
    for (const s of TARGET_STATUSES) statusDmg += (sh[s] ?? 0) * (vs[s] ?? 0);
    // crit rate, crit DMG and weakspot DMG against a status: with its share (any status: "all")
    const ss = i.vsStatusStats ?? {};
    const anyShare = anyStatusShare(sh);
    const statusStat = (x: StatusStat) =>
      TARGET_STATUSES.reduce((a, s) => a + (sh[s] ?? 0) * (ss[s]?.[x] ?? 0), 0) + anyShare * (ss.all?.[x] ?? 0);
    const im = target.immune;
    const tv: TargetValues = {
      vulnerability: vulnerability + (target.vulnerability ?? 0),
      damageReduction: target.damageReduction,
      elementResist: resistOf(target, element),
      attackTypeResist: type === "dot" ? target.statusResist : target.weaponResist,
      critDmgReduction: target.critDmgReduction,
      weakspotDmgReduction: target.weakspotDmgReduction,
      partRate: partHit ? target.partRate : 1,
      // an enemy's weak part (its own factor) and its immunities
      ...(partHit && target.weakPartRate !== undefined ? { weakPartRate: target.weakPartRate } : {}),
      ...(im?.length &&
      (im.includes("all") || im.includes(element) || im.includes(type === "dot" ? "status" : "weapon"))
        ? { immune: true }
        : {}),
    };
    return {
      attack: 0,
      attackType: ATTACK_TYPE.remote,
      element: ELEMENT_TYPE.physics,
      keyword: 0,
      falloff: 1,
      typeDmg: 0,
      elementDmg: 0,
      critRate: i.critRate + statusStat("critRate"),
      critDmg: i.critDmg + statusStat("critDmg"),
      weakspotDmg: i.weakspotDmg + statusStat("weakspotDmg"),
      enemyDmg: i.enemyDmg,
      statusDmg,
      statusAllDmg: anyStatusShare(sh) * (vs.all ?? 0),
      finalDmg: i.finalDmg ?? 0,
      keywordDmg: 0,
      keywordCritEnable: false,
      keywordCritRate: 0,
      keywordCritDmg: 0,
      keywordWeakspotDmg: 0,
      target: tv,
    };
  };
}

type HitBaseOf = ReturnType<typeof hitBase>;

/** keyword_status_id of the damage keywords (keyword_type of the formula). */
const KEYWORD_STATUS: Partial<Record<KeywordId, number>> = {
  shrapnel: 312,
  bounce: 311,
  burn: 301,
  surge: 302,
  vortex: 303,
  bomber: 306,
};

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
  buff: KeywordResult["buff"];
  formula: ReturnType<typeof damageFormula>;
  hb: HitBaseOf;
}

function keywordResult(i: DamageInput, kw: KeywordInput, w: WeaponState): KeywordResult {
  const { k, rate: preRate } = keywordRates(kw, w.baseRpm);
  // damage keywords trigger at the final fire rate; buffs use the rate without their own bonus
  const rate = k.p.kind === "buff" ? preRate : keywordRates(kw, w.rpm).rate;
  const sustainedRate = rate * w.firingShare;
  const b = k.b;
  const status = STATUS_OF_KEYWORD[k.p.id];
  const kwExtra = {
    keyword: KEYWORD_STATUS[k.p.id] ?? 0,
    keywordDmg: b.dmg,
    keywordCritEnable: k.crit,
    keywordCritRate: b.critRate,
    keywordCritDmg: b.critDmg,
    keywordWeakspotDmg: b.weakspotDmg,
  };
  let perTick = 0;
  let hit: KeywordHitParts = { normal: 0, crit: 0, weakspot: 0, critWeakspot: 0, critRate: 0 };
  if (k.p.kind === "hit") {
    // Shrapnel, Bounce: weapon damage (attack type "remote") with the keyword's bonuses
    hit = hitOutcomes(w.formula, {
      ...w.hb("physics", "remote", true),
      ...kwExtra,
      attack: w.attack * k.base,
      attackType: ATTACK_TYPE.remote,
      falloff: w.falloff,
      typeDmg: w.weaponDmg,
    });
    perTick = averageOf(hit, i.weakspotHitRate);
  } else if (k.p.kind === "dot" || k.p.kind === "burst") {
    // status damage (attack type "dot"): Psi Intensity × base, its element, no weakspot
    const psi = Math.max(0, (i.psiIntensity ?? 0) * (1 + (i.psiPct ?? 0)));
    const elem = k.p.element ? (i.elementalDmg?.[k.p.element] ?? 0) : 0;
    // a tick of Burn / Frost Vortex: the target has the status
    hit = hitOutcomes(w.formula, {
      ...w.hb(k.p.element ?? "physics", "dot", false, k.p.kind === "dot" ? status : undefined),
      ...kwExtra,
      attack: psi * k.base,
      attackType: ATTACK_TYPE.dot,
      element: k.p.element ? ELEMENT_TYPE[k.p.element] : ELEMENT_TYPE.physics,
      typeDmg: i.statusDmg ?? 0,
      elementDmg: elem,
    });
    perTick = averageOf(hit, 0);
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
  const c = crit && h.critRate > 0;
  return c ? (weak ? h.critWeakspot : h.crit) : weak ? h.weakspot : h.normal;
}
