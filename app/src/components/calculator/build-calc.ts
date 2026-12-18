/**
 * The numbers of a build: the weapon trait with its keyword, the bonuses of the mods, the
 * armor (with the hides), the cradle, the combat deviation and the manual inputs, and the damage model. The calculator uses it for the build on
 * screen; the comparison uses it for saved builds.
 * No Qwik code here, so the logic can be tested.
 */
import type { AttrCap, BuffEvaluator } from "../../lib/buff-effects";
import {
  DEFAULT_TARGET,
  type Bonuses,
  type BuildData,
  type TargetState,
} from "../../lib/builds";
import {
  cappedInput,
  capsOf,
  computeDamage,
  type DamageInput,
  type DamageResult,
} from "../../lib/damage";
import { gameText, tableByKey, type Translate } from "../../lib/data";
import { activeFormula, type FormulaGraph } from "../../lib/formula";
import {
  keywordBonusesOf,
  keywordOfStatus,
  traitText,
  traitTrigger,
  type KeywordData,
  type KeywordId,
  type KeywordParams,
  type KeywordTrigger,
} from "../../lib/keywords";
import {
  statusStatsOf,
  sumBuckets,
  type BucketTotals,
  type BucketValue,
  type ModelBucket,
} from "../../lib/mods";
import { TARGET_STATUSES, type TargetSpec } from "../../lib/target";
import { targetWith } from "../../lib/deviations";
import type { GetTable, MeleeWeapon, Weapon } from "../../lib/weapons";
import {
  armorResult,
  armorView,
  emptyArmorResult,
  type ArmorContext,
  type ArmorResult,
} from "./armor-view";
import {
  computeCradle,
  cradleNames,
  cradleOn,
  cradleView,
  type CradleContext,
} from "./cradle-view";
import {
  computeDeviation,
  deviationName,
  deviationOn,
  type DeviationContext,
  type DeviationResult,
} from "./deviation-view";
import { slotBonuses, slotCaps, slotView, type ModContext } from "./mod-view";
import {
  autoDistance,
  isAutoDistance,
  isAutoMaxStamina,
  maxStaminaOf,
  scenarioOf,
  traitBuffsOf,
  type Scenario,
  type ScenarioState,
} from "../../lib/scenario";
import type { AttrEffect } from "../../lib/buff-effects";
import type { ArmorData } from "../../lib/armor";
import { activeFood, type FoodData } from "../../lib/food";
import { validTraits, type DeviationData } from "../../lib/deviations";
import {
  calibBonusesOf,
  calibratedWeapon,
  weaponAttackOf,
} from "../../lib/calibration";
import type { CalibrationData } from "../../lib/calibration";
import { calibName, type CalibContext } from "./calibration-view";
import { ammoBonusesOf, withAmmo } from "../../lib/ammo";
import { ammoName, type AmmoContext } from "./ammo-view";
import { computeFood, foodNames, foodOn, type FoodContext } from "./food-view";
import { EMPTY_RICH, richLookup, richView, type RichView } from "./rich-view";
import type { EnemyContext } from "./enemy-view";

/** The keyword of a weapon (plain data, serializable). */
export interface TraitView {
  /** Trait name (translated) and its text with structure and keyword explanations. */
  traitName: string;
  traitText: RichView;
  /** Keyword title of the trait text ("Shrapnel" and its one-line description), if any. */
  feature: { name: string; short: string } | null;
  /** Keyword (null: the trait has no keyword the calculator knows). */
  keyword: KeywordId | null;
  keywordName: string;
  params: KeywordParams | null;
  trigger: KeywordTrigger;
  /** Static bonuses of the trait in the model (no condition, no duration). */
  bonuses: { bucket: ModelBucket; attr: string; value: number; name: string }[];
  /** Names of the trait's other effects (conditional or outside the model). */
  notIncluded: string[];
}

export interface KeywordContext {
  data: KeywordData;
  ev: BuffEvaluator;
  tr: Translate | null;
  /** Table access of the game context (default: the tables in the browser). */
  getTable?: GetTable;
}

/** Trait of a weapon: text, keyword values, trigger, own bonuses (null without a trait). */
export async function traitViewOf(
  w: Pick<Weapon, "trait">,
  c: KeywordContext,
  traitName: string,
  getTable: GetTable = c.getTable ?? tableByKey,
): Promise<TraitView | null> {
  if (!w.trait) return null;
  const trait = w.trait;
  const k = keywordOfStatus(c.data, trait.keywordStatus);
  const [trigger, txt] = await Promise.all([
    k && trait.buffId
      ? traitTrigger(c.ev, trait.buffId, k.buffId)
      : Promise.resolve({
          kind: "none" as const,
          chance: 0,
          usesChanceBonus: false,
        }),
    trait.buffId ? traitText(getTable, trait.buffId) : null,
  ]);
  const tx = (v: Parameters<typeof gameText>[0]) => gameText(v, c.tr);
  const lookup = richLookup(c.data, c.tr);
  // the trait's own attribute changes: static ones count, conditional ones are listed
  const own = trait.buffId ? await c.ev.evaluate(trait.buffId, 1) : null;
  const bonuses: TraitView["bonuses"] = [];
  const notIncluded: string[] = [];
  for (const e of own?.effects ?? []) {
    const name = tx(c.data.attrName(e.attr));
    const static_ = !e.conditions.length && !e.duration && e.target === "self";
    if (e.bucket !== "other" && static_)
      bonuses.push({
        bucket: e.bucket,
        attr: e.attr,
        value: e.value + e.perStack * e.maxStacks,
        name,
      });
    else if (e.bucket !== "other" && !notIncluded.includes(name))
      notIncluded.push(name);
  }
  return {
    traitName: traitName || trait.code,
    traitText: txt ? richView(lookup, txt.desc, txt.values, c.tr) : EMPTY_RICH,
    feature: lookup.keyword(trait.keywordStatus),
    keyword: k?.spec.id ?? null,
    keywordName: k ? tx(k.name) : "",
    params: k ? { ...k.params } : null,
    trigger: { ...trigger },
    bonuses,
    notIncluded,
  };
}

/** A typed number: "12,5" and "12.5" are both 12.5; anything else is 0. */
export const typedNumber = (s: string): number =>
  Number.parseFloat(s.replace(",", ".")) || 0;

const pct = (s: string) => typedNumber(s) / 100;

/** The target of a build as numbers (empty body part field: 100 %). */
export function targetSpecOf(t: TargetState = DEFAULT_TARGET): TargetSpec {
  return {
    enemyClass: t.enemyClass,
    species: t.species,
    damageReduction: pct(t.damageReduction),
    resist: {
      physics: pct(t.physicsResist),
      blaze: pct(t.blazeResist),
      frost: pct(t.frostResist),
      shock: pct(t.shockResist),
      blast: pct(t.blastResist),
    },
    weaponResist: pct(t.weaponResist),
    statusResist: pct(t.statusResist),
    critDmgReduction: pct(t.critDmgReduction),
    weakspotDmgReduction: pct(t.weakspotDmgReduction),
    partRate: t.partRate.trim() ? Math.max(0, pct(t.partRate)) : 1,
    statuses: [...t.statuses],
    // added later (an enemy of the game data); absent for older builds: the same numbers
    ...(t.weakPartRate?.trim()
      ? { weakPartRate: Math.max(0, pct(t.weakPartRate)) }
      : {}),
    ...(t.enemy && !t.enemy.weakPart ? { weakspot: false } : {}),
    ...(pct(t.vulnerability ?? "0")
      ? { vulnerability: pct(t.vulnerability) }
      : {}),
    ...(t.immune?.length ? { immune: [...t.immune] } : {}),
  };
}

/** The values that go into the damage model: weapon + mods + armor + trait + manual bonuses. */
export interface EffectiveValues {
  /**
   * The player's Attack with the weapon in hand, as the game's attributes show it: the weapon's own
   * Attack × (1 + Σ Attack %) (the game rounds it to an integer). The damage per bullet before the
   * other buckets.
   */
  attack: number;
  weaponDmg: number;
  critRate: number;
  critDmg: number;
  weakspotDmg: number;
  enemyDmg: number;
  vulnerability: number;
  weakspotHitRate: number;
  fireRate: number;
  magazinePct: number;
  /** Psi Intensity with the percent bonuses. */
  psi: number;
  statusDmg: number;
  /** Elemental DMG of the keyword's element (0 without such a keyword). */
  elementalDmg: number;
  /** DMG bonus of the weapon's keyword (0 without a keyword). */
  keywordDmg: number;
  /** Final DMG (E98). */
  finalDmg: number;
  /** DMG against the target's status, weighted with the share of time (weapon hit). */
  vsStatusDmg: number;
  /** DPS of the combat deviation's own hits (average model; 0 without). */
  deviationDps: number;
}

/** The numbers of a build (plain data, serializable). */
export interface BuildNumbers {
  /**
   * The weapon's own Attack: tier × star × (1 + the calibration's Attack roll), without the other
   * Attack % (see lib/calibration.ts weaponAttackOf).
   */
  attack: number;
  tier: number;
  star: number;
  /** Values of the weapon at this star level (fractions). */
  base: { critRate: number; critDmg: number; weakspotDmg: number };
  r: DamageResult;
  /** The user's trigger chance per shot (fraction), null = from the game data. */
  override: number | null;
  /** Psi Intensity used (with percent bonuses). */
  psi: number;
  eff: EffectiveValues;
  /** The input of the damage model and the bucket totals (for the simulation). */
  input: DamageInput;
  totals: BucketTotals;
}

/**
 * The damage of a weapon with the bonuses of the build. `bonusValues`: bucket values of the
 * mods (slotBonuses), the cradle (CradleResult.bonuses) and the deviation (DeviationResult.bonuses);
 * `armor`: result of the armor; `tv`: trait of the weapon; `formula`: the damage formula of the
 * game data (default: the one that loadKeywords found; null: the built-in copy); `deviation`: the
 * deviation's changes of the target and its own hits (null: none).
 */
export function computeBuild(
  w: Weapon,
  b: {
    tier: number;
    star: number;
    bonuses: Bonuses;
    target?: TargetState;
    /** The scenario: its distance decides the falloff (an empty distance: `distance`). */
    scenario?: ScenarioState;
    /** Distance to the target in m (the scenario's, resolved; missing: from `scenario`). */
    distance?: number;
  },
  tv: TraitView | null,
  bonusValues: BucketValue[],
  armor: ArmorResult,
  formula: FormulaGraph | null = activeFormula(),
  deviation: Pick<DeviationResult, "target" | "own"> | null = null,
  /** Caps of the effects of the build (NodeLimitAttr: Fortune's Favor caps the Weakspot DMG at 0). */
  caps: readonly AttrCap[] = [],
): BuildNumbers {
  const bonuses = b.bonuses;
  const tierRow =
    w.tiers.find((x) => x.tier === b.tier) ?? w.tiers[w.tiers.length - 1];
  const starRow = w.stars.find((x) => x.star === b.star) ?? w.stars[0];
  // the weapon's own Attack: tier × star × (1 + calibration roll); the other Attack % multiply it
  // as one sum (lib/calibration.ts weaponAttackOf)
  const attack = weaponAttackOf(tierRow.attack * starRow.attackRatio, w);
  // the scenario's distance to the target (see lib/scenario.ts; resolveDistance fills an empty one)
  const distance = b.distance ?? scenarioOf(b.scenario).distance;
  // mods, armor and the weapon's own trait: one sum (DMG vs enemy class and species: only
  // what fits the target)
  const target = targetWith(targetSpecOf(b.target), deviation?.target);
  const m = sumBuckets(
    [
      ...bonusValues,
      ...armor.bonuses,
      ...(tv?.bonuses ?? []),
      // the weapon's calibration (lib/calibration.ts calibratedWeapon): only for this weapon (its
      // Attack roll is in `attack`)
      ...calibBonusesOf(w),
      // the gun's ammunition (lib/ammo.ts ammoWeapon): only for this weapon
      ...ammoBonusesOf(w),
    ],
    target,
  );
  const psiFlat =
    typedNumber(bonuses.psi) + armor.psiIntensity + m.psiIntensity;
  const kp = tv?.params ?? null;
  const override = bonuses.trigger.trim() ? pct(bonuses.trigger) : null;
  let keyword = null;
  let keywordDmg = 0;
  if (kp && tv) {
    const kb = keywordBonusesOf(m, kp.id);
    kb.dmg += pct(bonuses.keywordDmg);
    keywordDmg = kb.dmg;
    keyword = {
      params: kp,
      bonuses: kb,
      chance: override ?? tv.trigger.chance,
      usesChanceBonus:
        tv.trigger.usesChanceBonus ||
        (override !== null && tv.trigger.kind !== "hit"),
    };
  }
  const elem = pct(bonuses.elementalDmg);
  const kwElem = kp?.element;
  const elementalDmg = {
    blaze: m.blazeDmg + (kwElem === "blaze" ? elem : 0),
    frost: m.frostDmg + (kwElem === "frost" ? elem : 0),
    shock: m.shockDmg + (kwElem === "shock" ? elem : 0),
    blast: m.blastDmg + (kwElem === "blast" ? elem : 0),
  };
  const input = {
    attack,
    pellets: w.pellets,
    rpm: w.rpm,
    // the shot cycle (damage.ts shotCycle): the fire rate shortens the interval, the bolt speed
    // and the Post-Fire Delay the bolt pull; animation canceling from the scenario
    shotCycle: w.shotInterval
      ? {
          interval: w.shotInterval,
          plugTime: w.plugTime ?? 0,
          shotsPerPlug: w.shotsPerPlug ?? 0,
        }
      : null,
    plugSpeed: m.plugSpeed,
    postFireReduce: m.postFireReduce,
    cancelDelay: scenarioOf(b.scenario).cancelDelay ?? null,
    magazine: w.magazine,
    reloadSeconds: w.reloadSeconds,
    reload: w.reload ?? null,
    // Reload Efficiency of the build and the weapon's calibration: one sum (damage.ts reloadTime)
    reloadEff: m.reloadEff,
    critRate: starRow.critRate + pct(bonuses.critRate) + m.critRate,
    critDmg: starRow.critDmg + pct(bonuses.critDmg) + m.critDmg,
    weakspotDmg: starRow.weakspotDmg + pct(bonuses.weakspotDmg) + m.weakspotDmg,
    weaponDmg: pct(bonuses.weaponDmg) + m.weaponDmg,
    enemyDmg: pct(bonuses.enemyDmg) + m.enemyDmg,
    vulnerability: pct(bonuses.vulnerability) + m.vulnerability,
    weakspotHitRate: pct(bonuses.weakspotHitRate),
    // the combat scenario's hit rate (a share of the shots; the weakspot share is one of the hits)
    hitRate: scenarioOf(b.scenario).hitRate,
    distance: Number.isFinite(distance) ? distance : undefined,
    falloff: w.falloff,
    attackPct: m.attackPct,
    fireRate: m.fireRate,
    magazinePct: m.magazinePct,
    psiIntensity: psiFlat,
    psiPct: m.psiPct,
    statusDmg: pct(bonuses.statusDmg) + m.statusDmg,
    elementalDmg,
    keyword,
    formula,
    finalDmg: m.finalDmg,
    vsStatus: Object.fromEntries(
      [...TARGET_STATUSES, "all" as const].map((x) => [x, m[`vs.${x}`]]),
    ),
    vsStatusStats: statusStatsOf((x) => m[x]),
    target,
    deviation: deviation?.own
      ? {
          attackPerPsi: deviation.own.attackPerPsi,
          attackType: deviation.own.attackType,
          element: deviation.own.element,
          interval: deviation.own.interval,
        }
      : null,
    ...(caps.length ? { caps: capsOf(caps) } : {}),
  } satisfies DamageInput;
  const r = computeDamage(input);
  const shown = cappedInput(input);
  const psi = psiFlat * (1 + m.psiPct);
  return {
    attack,
    tier: tierRow.tier,
    star: starRow.star,
    base: {
      critRate: starRow.critRate,
      critDmg: starRow.critDmg,
      weakspotDmg: starRow.weakspotDmg,
    },
    r,
    override,
    psi,
    eff: {
      attack: attack * (1 + m.attackPct),
      weaponDmg: shown.weaponDmg,
      critRate: shown.critRate,
      critDmg: shown.critDmg,
      weakspotDmg: shown.weakspotDmg,
      enemyDmg: input.enemyDmg,
      vulnerability: input.vulnerability,
      weakspotHitRate: input.weakspotHitRate,
      fireRate: m.fireRate,
      magazinePct: m.magazinePct,
      psi,
      statusDmg: input.statusDmg,
      elementalDmg: kwElem ? elementalDmg[kwElem] : 0,
      keywordDmg,
      finalDmg: input.finalDmg,
      vsStatusDmg: r.statusBonus,
      deviationDps: r.deviation?.dps ?? 0,
    },
    input,
    totals: m,
  };
}

/** The game data that a build needs (parts that are not loaded are null). */
export interface GameContext {
  weapons: Map<string, Weapon>;
  /** Translated names by weapon id. */
  weaponNames: Map<string, string>;
  traitNames: Map<string, string>;
  keywords: KeywordContext | null;
  mods: ModContext | null;
  armor: ArmorContext | null;
  /** Cradle overrides (null: not loaded; older callers leave it out). */
  cradle?: CradleContext | null;
  /** Combat deviations (null / missing: not loaded). */
  deviation?: DeviationContext | null;
  /** Melee weapons by id (missing: a build's melee weapon is not used). */
  melee?: Map<string, MeleeWeapon>;
  /** Translated names of the melee weapons by id. */
  meleeNames?: Map<string, string>;
  /** Table access for the trait texts (default: the tables in the browser). */
  getTable?: GetTable;
  /** Calibration blueprints (null / missing: not loaded; calibrations do not count). */
  calibration?: CalibContext | null;
  /** Food and drinks (null / missing: not loaded). */
  food?: FoodContext | null;
  /** The enemies of the game data (null / missing: not loaded; a target enemy then counts as the dummy). */
  enemies?: EnemyContext | null;
  /** Ammunition of the guns (null / missing: not loaded; no ammunition counts). */
  ammo?: AmmoContext | null;
  /**
   * Load the logic trees of these items (calc-items.ts keys) in one go before they are read (the
   * precomputed game context with its trees in chunks; missing: the trees load when they are read).
   */
  prefetch?: (keys: string[]) => Promise<void>;
}

/** A build with its numbers and the names for display (plain data, serializable). */
export interface BuildEval {
  weaponId: string;
  weaponName: string;
  quality: number;
  pellets: number;
  reloadSeconds: number;
  keywordName: string;
  numbers: BuildNumbers;
  /** Names of the mods, in slot order (empty slots are left out). */
  mods: string[];
  /** Sets with the number of worn pieces, e.g. "Bastille Set (4)"; parts without a set by name. */
  armor: string[];
  /** Names of the chosen cradle overrides (also when the cradle is off). */
  cradle: string[];
  /** The cradle of the build is switched off: its overrides do not count. */
  cradleOff?: boolean;
  /** Name of the combat deviation ("" = none; also when it is off). */
  deviation?: string;
  /** The deviation of the build is switched off: it does not count. */
  deviationOff?: boolean;
  /** Calibration style of the main weapon and of the secondary weapon in use ("" = none). */
  calib?: string;
  calib2?: string;
  /** Ammunition of the main weapon and of the secondary weapon in use ("" = none). */
  ammo?: string;
  ammo2?: string;
  /** Names of the food and drinks (also when the food is off). */
  food?: string[];
  /** The food of the build is switched off: it does not count. */
  foodOff?: boolean;
}

/**
 * The automatic distance of a build (its scenario's distance is empty): the farthest distance at
 * which the main weapon and the secondary weapon in use deal full damage, after their calibration
 * (lib/scenario.ts autoDistance).
 */
export function buildAutoDistance(
  g: {
    weapons: Map<string, Weapon>;
    calibration?: { data: CalibrationData } | null;
  },
  b: Pick<BuildData, "weaponId" | "calib" | "loadout">,
): number {
  const calib = g.calibration?.data;
  const guns: Weapon["falloff"][] = [];
  const w0 = b.weaponId ? g.weapons.get(b.weaponId) : undefined;
  if (w0) guns.push(calibratedWeapon(w0, calib, b.calib).falloff);
  const s = b.loadout?.secondary;
  const s0 = s?.use && s.weaponId ? g.weapons.get(s.weaponId) : undefined;
  if (s && s0) guns.push(calibratedWeapon(s0, calib, s.calib).falloff);
  return autoDistance(guns);
}

/** The build with the distance of its scenario set (an empty one: the automatic distance). */
export function resolveDistance<B extends BuildData>(
  g: {
    weapons: Map<string, Weapon>;
    calibration?: { data: CalibrationData } | null;
  },
  b: B,
): B {
  if (!isAutoDistance(b.scenario)) return b;
  return {
    ...b,
    scenario: { ...b.scenario, distance: String(buildAutoDistance(g, b)) },
  };
}

/** The parts of the game data that the automatic max stamina reads. */
export interface StaminaSources {
  armor?: { data: ArmorData } | null;
  food?: { data: FoodData } | null;
  deviation?: { data: DeviationData } | null;
}

/**
 * The automatic max stamina of a build (its scenario's max stamina is empty): the base (100) and
 * the Max Stamina bonuses without a condition of the hides in its parts, its food (when on) and
 * the traits of its deviation (when on): lib/scenario.ts maxStaminaOf. The absolute stamina checks
 * ("Stamina at least 120") compare the scenario's stamina share of it.
 */
export function buildMaxStamina(
  g: StaminaSources,
  b: Pick<BuildData, "armor" | "food" | "deviation">,
): number {
  const list: AttrEffect[] = [];
  const hides = g.armor?.data.hides;
  if (hides)
    for (const s of b.armor.slots) {
      if (!s.id || !s.hide) continue;
      const e = hides.byId.get(s.hide)?.effects[s.slot];
      if (e) list.push(...e.effect.effects);
    }
  if (g.food && b.food && foodOn(b.food))
    for (const f of activeFood(b.food, g.food.data))
      list.push(...f.effect.effects);
  const dev = g.deviation?.data;
  if (dev && b.deviation && deviationOn(b.deviation))
    for (const id of validTraits(dev, b.deviation.id, b.deviation.traits))
      list.push(...(dev.traitById.get(id)?.effect.effects ?? []));
  return maxStaminaOf(list);
}

/**
 * The build with the automatic values of its scenario set: the distance (an empty one: the
 * full-damage range of the guns) and the max stamina (an empty one: buildMaxStamina).
 */
export function resolveScenario<B extends BuildData>(
  g: {
    weapons: Map<string, Weapon>;
    calibration?: { data: CalibrationData } | null;
  } & StaminaSources,
  b: B,
): B {
  const d = resolveDistance(g, b);
  if (!isAutoMaxStamina(d.scenario)) return d;
  return {
    ...d,
    scenario: { ...d.scenario, maxStamina: String(buildMaxStamina(g, d)) },
  };
}

/** The scenario of a build as numbers, with the automatic distance and max stamina. */
export function buildScenario(
  g: {
    weapons: Map<string, Weapon>;
    calibration?: { data: CalibrationData } | null;
  } & StaminaSources,
  b: BuildData,
): Scenario {
  const w = b.weaponId ? g.weapons.get(b.weaponId) : undefined;
  return scenarioOf(
    b.scenario,
    buildAutoDistance(g, b),
    w ? traitBuffsOf(w) : undefined,
    buildMaxStamina(g, b),
    b.target?.enemyClass,
  );
}

/** Everything of a stored build, from the game data. Null without a weapon (or an unknown one). */
export async function evaluateBuild(
  g: GameContext,
  build: BuildData,
): Promise<BuildEval | null> {
  // the build's ammunition in its guns (lib/ammo.ts)
  g = withAmmo(g, build);
  const b = resolveScenario(g, build);
  const w0 = b.weaponId ? g.weapons.get(b.weaponId) : undefined;
  if (!w0) return null;
  const w = calibratedWeapon(
    w0,
    g.calibration?.data,
    b.calib,
    scenarioOf(b.scenario),
  );
  const tv = g.keywords
    ? await traitViewOf(w, g.keywords, g.traitNames.get(w.id) ?? "", g.getTable)
    : null;
  const mods = g.mods;
  const views = mods
    ? await Promise.all(b.mods.map((s) => slotView(mods, s)))
    : [];
  // the main weapon in hand (its trait decides checks of weapon trait buffs)
  const sc = scenarioOf(
    b.scenario,
    undefined,
    traitBuffsOf(w),
    undefined,
    b.target?.enemyClass,
  );
  const av = g.armor ? armorView(g.armor, b.armor, sc) : null;
  const armor = av ? armorResult(av, b.armor) : emptyArmorResult();
  const cradle = g.cradle
    ? computeCradle(g.cradle, b.cradle, w.weaponType, sc)
    : null;
  const cradleOff = !cradleOn(b.cradle);
  const dev = g.deviation
    ? computeDeviation(g.deviation, b.deviation, sc)
    : null;
  const food = g.food ? computeFood(g.food, b.food, sc) : null;
  const numbers = computeBuild(
    w,
    b,
    tv,
    [
      ...slotBonuses(views, b.mods, sc),
      ...(cradle?.result.bonuses ?? []),
      ...(dev?.result.bonuses ?? []),
      ...(food?.result.bonuses ?? []),
    ],
    armor,
    g.keywords ? g.keywords.data.formula : activeFormula(),
    dev?.result ?? null,
    slotCaps(views, b.mods),
  );
  const armorNames: string[] = [];
  if (av) {
    for (const s of av.sets) armorNames.push(`${s.name} (${s.count})`);
    for (const p of av.parts) if (p && !p.setName) armorNames.push(p.name);
  }
  return {
    weaponId: w.id,
    weaponName: g.weaponNames.get(w.id) ?? w.id,
    quality: w.quality,
    pellets: w.pellets,
    reloadSeconds: w.reloadSeconds,
    keywordName: tv?.keyword ? tv.keywordName : "",
    numbers,
    mods: views
      .filter((v): v is NonNullable<typeof v> => !!v)
      .map((v) => (v.shiny ? `${v.name} ✦` : v.name)),
    armor: armorNames,
    // off: the names of the chosen overrides, so that the comparison can show what is switched off
    cradle: !g.cradle
      ? []
      : cradleNames(
          cradleOff
            ? cradleView(g.cradle, b.cradle, w.weaponType)
            : cradle!.view,
        ),
    cradleOff,
    deviation: g.deviation ? deviationName(g.deviation, b.deviation) : "",
    deviationOff: !!b.deviation?.id && !deviationOn(b.deviation),
    calib: calibName(g.calibration, b.calib),
    calib2:
      b.loadout?.secondary.use && b.loadout.secondary.weaponId
        ? calibName(g.calibration, b.loadout.secondary.calib)
        : "",
    ammo: ammoName(g.ammo, b.ammo, w),
    ammo2:
      b.loadout?.secondary.use && b.loadout.secondary.weaponId
        ? ammoName(
            g.ammo,
            b.loadout.secondary.ammo,
            g.weapons.get(b.loadout.secondary.weaponId),
          )
        : "",
    // off: the names of the chosen items, so that the comparison can show what is switched off
    food: g.food
      ? foodNames(computeFood(g.food, { ...b.food, on: true }).view)
      : [],
    foodOff: !!b.food?.items.length && !foodOn(b.food),
  };
}
