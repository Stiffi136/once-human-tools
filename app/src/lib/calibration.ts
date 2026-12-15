/**
 * Calibration blueprints of ranged weapons (see docs/research.md, section "Calibrations").
 *
 * Since game version 2.3.1 (January 2026) a calibration blueprint is added when the weapon is
 * crafted: one blueprint per weapon, it cannot be changed later. A blueprint has
 *   - a style (the main effect, a buff, e.g. Rapid Shot Style: Fire Rate +25 %, Attack -15 %),
 *   - an Attack roll ("Weapon DMG Bonus", affix D0102 "current weapon Attack +x %": it multiplies
 *     the weapon's own Attack, see weaponAttackOf),
 *   - one sub-attribute from a pool (Crit Rate, Crit DMG, Elemental DMG or Weakspot DMG).
 *
 * Table chain:
 *   gun_correct_print_data[item]       -> is_valid, correct_style (name), correct_style_id,
 *                                         buff_id [buff, level] (the style), weapon_type_lst,
 *                                         affix_val_range [min, max] (the Attack roll, D0102),
 *                                         affix_ids + affix_ids_weight (the sub-attribute pool),
 *                                         group_id (101 general, 102.. seasonal), season_state
 *   gun_correct_common_terms_data[id]  -> terms[0]: affix_ids (one value for all of them, e.g. the
 *                                         four elements), min_val, max_val; terms[1] is empty
 *   item_data[item]                    -> name, quality (2 rare, 3 epic, 4 legendary), icon
 *   buff_level_data[(buff, level)]     -> buff_desc + desc_value (text of the style)
 *   affix_prototype_data / char_property_data -> attribute and bucket of an affix
 *
 * The game rolls the values with random.uniform(min, max) (GunCoreHelper.generate_correct_term_data,
 * generate_gun_correct_print_info). The calculator offers the range (default: the maximum).
 *
 * gun_blueprint_attr_data.perk_slot_calibration_max (2 … 7 by star) belongs to the removed
 * calibration levels of the gear workbench: no game script reads it any more.
 */
import type { Value } from "./bindict";
import {
  type AttrEffect,
  type BuffEffect,
  BuffEvaluator,
  type EffectSetting,
  dedupeAlternatives,
  defaultSetting,
  effectValue,
} from "./buff-effects";
import { bucketOf, bucketOfBase, type Bucket, type BucketValue } from "./mods";
import { roundHalfEven } from "./damage";
import type { GameText, GetTable, Weapon } from "./weapons";
import type { Scenario } from "./scenario";

type Row = Record<string, Value>;
type Table = Record<string, Row>;

const num = (v: Value | undefined, d = 0): number => (typeof v === "number" ? v : Number(v ?? d) || d);
const str = (v: Value | undefined): string => (v === null || v === undefined ? "" : String(v));

/**
 * Affix of the Attack roll of a blueprint ("Weapon DMG Bonus", game name "current weapon Attack
 * bonus"): `effect_range` 2 (AP_EFFECT_EQUIP), so AffixUtils.add_effect_equip_ability_change turns it
 * into an absolute change: the weapon's own Attack × roll (see weaponAttackOf).
 */
export const CALIB_ATTACK_AFFIX = "D0102";

/** One option of the sub-attribute pool (gun_correct_common_terms_data). */
export interface CalibSub {
  /** Term id ("7004"). */
  id: string;
  /** Affixes that get the value (four for Elemental DMG). */
  affixes: string[];
  /** Attributes and buckets of the affixes (one value for all). */
  attrs: { attr: string; bucket: Bucket }[];
  min: number;
  max: number;
  /** Weight in the pool (affix_ids_weight). */
  weight: number;
  /** Kind for the label: critRate, critDmg, weakspotDmg, elementalDmg, statusDmg or the first bucket. */
  kind: string;
  /** Name of the first affix (affix_prototype_data affix_name). */
  name: GameText;
}

/** A calibration blueprint (a row of gun_correct_print_data with is_valid). */
export interface CalibPrint {
  /** Item number of the blueprint (key of gun_correct_print_data). */
  id: string;
  name: GameText;
  icon: string;
  /** item_data quality: 2 rare, 3 epic, 4 legendary. */
  quality: number;
  /** correct_style_id and its name ("Rapid Shot Style"). */
  styleId: number;
  style: GameText;
  /** group_id: 101 general styles, 102 … seasonal styles. */
  group: number;
  /** season_state 1: a seasonal blueprint. */
  seasonal: boolean;
  weaponTypes: number[];
  buffId: number;
  level: number;
  /** Text of the style (buff_desc) and its values. */
  text: GameText;
  descValues: string[];
  /** Range of the Attack roll (affix D0102), null if the blueprint has none. */
  attack: { min: number; max: number } | null;
  subs: CalibSub[];
  /** Effects of the style buff (only its own changes; see ownEffects). */
  effect: BuffEffect;
}

export interface CalibrationData {
  prints: CalibPrint[];
  byId: Map<string, CalibPrint>;
  /** Display name of a character attribute (char_property_data attr_chs_name). */
  attrName(attr: string): GameText;
}

/** Kind of a sub-attribute from its buckets (the four elements together: Elemental DMG). */
function subKind(attrs: { bucket: Bucket }[]): string {
  const b = attrs.map((a) => a.bucket);
  if (b.length > 1 && b.every((x) => x === "blazeDmg" || x === "frostDmg" || x === "shockDmg" || x === "blastDmg"))
    return "elementalDmg";
  return b[0] ?? "other";
}

/** Buff ids of a style buff and its level variants ((B + L) × 100). */
const isOwnBuff = (source: string | undefined, buffId: number): boolean => {
  const id = Number(String(source ?? "").split(":")[0]);
  return id === buffId || (Math.floor(id / 100) > buffId && Math.floor(id / 100) <= buffId + 99 && id % 100 === 0);
};

/**
 * The style's own changes. A style that casts the keyword (Vanguard: "the next shot triggers its
 * keyword") would bring the keyword's own buffs: the calculator models the keyword itself.
 */
function ownEffects(r: BuffEffect, buffId: number): BuffEffect {
  const effects = dedupeAlternatives(r.effects.filter((e) => [e.source, ...(e.sources ?? [])].some((s) => isOwnBuff(s, buffId))));
  const auto = effects.some((e) => (e.bucket !== "other" || WEAPON_STAT_ATTRS[e.attr]) && e.target === "self");
  return { kind: auto ? "auto" : "text", effects, unresolved: r.unresolved };
}

export async function loadCalibrations(getTable: GetTable, ev: BuffEvaluator = new BuffEvaluator(getTable)): Promise<CalibrationData> {
  const [prints, terms, items, buffLevels, affixes, charProps] = (await Promise.all(
    [
      "data/gun_correct_print_data",
      "data/gun_correct_common_terms_data",
      "data/item_data",
      "data/buff_level_data",
      "data/affix_prototype_data",
      "data/char_property_data",
    ].map((n) => getTable(n).catch(() => ({}))),
  )) as Table[];
  const attrById = new Map<string, string>();
  for (const k in charProps) {
    const id = str(charProps[k]?.attr_id);
    if (id) attrById.set(id, k);
  }
  const affixAttr = (affix: string) => {
    const a = affixes[affix];
    const attr = attrById.get(str(a?.attr_id)) ?? affix;
    const bucket = num(a?.type) === 2 ? bucketOfBase(attr) : bucketOf(attr);
    return { attr, bucket };
  };

  const out: CalibPrint[] = [];
  const pending: Promise<void>[] = [];
  for (const id in prints) {
    const p = prints[id];
    if (!p || num(p.is_valid) !== 1) continue; // "style_dict", "type_dict" and the old blueprints
    const item = items[id];
    if (!item) continue;
    const buff = Array.isArray(p.buff_id) ? (p.buff_id as Value[]) : [];
    const buffId = num(buff[0]);
    const level = num(buff[1], 1) || 1;
    const range = Array.isArray(p.affix_val_range) ? (p.affix_val_range as Value[]).map((x) => num(x)) : [];
    const weights = Array.isArray(p.affix_ids_weight) ? (p.affix_ids_weight as Value[]).map((x) => num(x)) : [];
    const subs: CalibSub[] = [];
    ((Array.isArray(p.affix_ids) ? p.affix_ids : []) as Value[]).forEach((t, i) => {
      const term = terms[str(t)];
      const first = ((term?.terms as Row[] | undefined) ?? []).find(
        (x) => Array.isArray(x?.affix_ids) && (x.affix_ids as Value[]).length > 0,
      );
      if (!first) return;
      const list = (first.affix_ids as Value[]).map(str);
      const attrs = list.map(affixAttr);
      subs.push({
        id: str(t),
        affixes: list,
        attrs,
        min: num(first.min_val),
        max: num(first.max_val),
        weight: weights[i] ?? 0,
        kind: subKind(attrs),
        name: affixes[list[0]]?.affix_name ?? list[0],
      });
    });
    const r = buffLevels[`(${buffId}, ${level})`] ?? buffLevels[`(${buffId}, 1)`];
    const print: CalibPrint = {
      id,
      name: item.name ?? id,
      icon: str(item.icon),
      quality: num(item.quality),
      styleId: num(p.correct_style_id),
      style: p.correct_style ?? "",
      group: num(p.group_id),
      seasonal: num(p.season_state) === 1,
      weaponTypes: ((Array.isArray(p.weapon_type_lst) ? p.weapon_type_lst : []) as Value[]).map((x) => num(x)),
      buffId,
      level,
      text: r?.buff_desc ?? "",
      descValues: Array.isArray(r?.desc_value) ? (r.desc_value as Value[]).map(str) : [],
      attack: range.length === 2 ? { min: range[0], max: range[1] } : null,
      subs,
      effect: { kind: "text", effects: [], unresolved: false },
    };
    out.push(print);
    if (buffId) pending.push(ev.evaluate(buffId, level).then((x) => void (print.effect = ownEffects(x, buffId))));
  }
  await Promise.all(pending);
  out.sort((a, b) => a.styleId - b.styleId || a.quality - b.quality || Number(a.id) - Number(b.id));
  return {
    prints: out,
    byId: new Map(out.map((x) => [x.id, x])),
    attrName: (attr: string) => charProps[attr]?.attr_chs_name ?? attr,
  };
}

/** Blueprints that fit a weapon type (weapon_prototype_data.weapon_type). */
export const printsFor = (data: CalibrationData, weaponType: number): CalibPrint[] =>
  data.prints.filter((p) => p.weaponTypes.includes(weaponType));

// ---------------------------------------------------------------- state

/**
 * The calibration of a ranged weapon in a build (the main weapon: `BuildData.calib`, the
 * secondary weapon: `loadout.secondary.calib`) and of a weapon in the inventory.
 */
export interface CalibState {
  /** gun_correct_print_data key (the blueprint), "" = no calibration. */
  print: string;
  /** Attack roll (fraction, 0.5 = +50 %), null = the maximum of the blueprint. */
  attack: number | null;
  /** Sub-attribute (term id), "" = none. */
  sub: string;
  /** Value of the sub-attribute (fraction), null = the maximum. */
  subValue: number | null;
  /** Settings of the style's effects by key ("calib:0"). Missing = default (on, all stacks, always). */
  effects: Record<string, EffectSetting>;
}

export const defaultCalibState = (): CalibState => ({ print: "", attack: null, sub: "", subValue: null, effects: {} });

const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const fraction = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);

/** Restore a calibration (missing in builds of older versions: none). */
export function restoreCalibState(raw: unknown): CalibState {
  const out = defaultCalibState();
  if (!isObject(raw)) return out;
  out.print = typeof raw.print === "string" ? raw.print : "";
  out.attack = fraction(raw.attack);
  out.sub = typeof raw.sub === "string" ? raw.sub : "";
  out.subValue = fraction(raw.subValue);
  if (isObject(raw.effects))
    for (const k in raw.effects) {
      const s = raw.effects[k];
      if (!isObject(s)) continue;
      out.effects[k] = {
        on: s.on !== false,
        stacks: typeof s.stacks === "number" && Number.isFinite(s.stacks) ? s.stacks : 0,
        uptime: typeof s.uptime === "number" && Number.isFinite(s.uptime) ? Math.max(0, Math.min(1, s.uptime)) : 1,
      };
    }
  return out;
}

/** The calibration as it is kept with a weapon of the inventory (without the effect settings). */
export const calibItemOf = (c: CalibState | undefined): Omit<CalibState, "effects"> | undefined =>
  c?.print ? { print: c.print, attack: c.attack, sub: c.sub, subValue: c.subValue } : undefined;

/** Key of a calibration in the inventory key ("" = none). */
export const calibKey = (c: Partial<CalibState> | undefined): string =>
  c?.print ? `${c.print}/${c.attack ?? "max"}/${c.sub ?? ""}/${c.subValue ?? "max"}` : "";

/** Choose a blueprint: the rolls go to their maximum, the sub-attribute to the first option. */
export function choosePrint(state: CalibState, print: CalibPrint | null): void {
  state.print = print?.id ?? "";
  state.attack = null;
  state.sub = print?.subs[0]?.id ?? "";
  state.subValue = null;
  state.effects = {};
}


const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

/**
 * A roll moved to another range at the same relative position (the maximum stays the maximum,
 * the minimum the minimum). Clamping would pile different rolls up at one bound; the position
 * keeps the quality of the roll. null (= maximum) stays null; equal ranges keep the value.
 */
export function carryRoll(
  value: number | null,
  from: { min: number; max: number },
  to: { min: number; max: number },
): number | null {
  if (value === null) return null;
  if (from.min === to.min && from.max === to.max) return clamp(value, to.min, to.max);
  const span = from.max - from.min;
  const pos = span > 0 ? clamp((value - from.min) / span, 0, 1) : 1;
  return Math.round((to.min + pos * (to.max - to.min)) * 1000) / 1000;
}

/**
 * Switch the blueprint and keep the settings that still fit (`from` = the blueprint before):
 *   - Attack roll: same relative position in the new range,
 *   - sub-attribute: the same term, else one of the same kind (e.g. Crit rate of another quality),
 *     with its value at the same relative position; else the first option, at the maximum,
 *   - effect settings: kept for each effect of the new style that has the same attribute and
 *     bucket as the one at the same place in the old style.
 * Without an old blueprint (or none new) this is `choosePrint`.
 */
export function switchPrint(state: CalibState, print: CalibPrint | null, from: CalibPrint | null): void {
  if (!print || !from) return choosePrint(state, print);
  const attack = state.attack !== null && from.attack && print.attack ? carryRoll(state.attack, from.attack, print.attack) : null;
  const oldSub = from.subs.find((s) => s.id === state.sub);
  const newSub = oldSub ? (print.subs.find((s) => s.id === oldSub.id) ?? print.subs.find((s) => s.kind === oldSub.kind)) : undefined;
  const effects: Record<string, EffectSetting> = {};
  print.effect.effects.forEach((e, i) => {
    const o = from.effect.effects[i];
    const key = calibEffectKey(i);
    if (o && o.attr === e.attr && o.bucket === e.bucket && state.effects[key]) effects[key] = state.effects[key];
  });
  state.print = print.id;
  state.attack = attack;
  state.sub = newSub?.id ?? print.subs[0]?.id ?? "";
  state.subValue = oldSub && newSub ? carryRoll(state.subValue, oldSub, newSub) : null;
  state.effects = effects;
}

// ---------------------------------------------------------------- calculation

/**
 * Attributes of a style that change the weapon's own values (no bucket of the damage model):
 *   weapon_range_add_rate, weapon_range  range: the falloff distances × (1 + x) (assumption)
 *   weapon_draw_speed_add_rate / weapon_holster_speed_add_rate: draw / put away time / (1 + x)
 *                               (hand_hold_utility, see "Weapon swap")
 */
export const WEAPON_STAT_ATTRS: Record<string, "range" | "draw" | "holster"> = {
  weapon_range_add_rate: "range",
  weapon_range: "range",
  weapon_draw_speed_add_rate: "draw",
  weapon_holster_speed_add_rate: "holster",
};

/** An effect of the style with its setting. */
export interface CalibEffectInstance {
  /** Key of the setting ("calib:0"). */
  key: string;
  effect: AttrEffect;
  setting: EffectSetting;
  /** Counted: a bucket of the damage model (Reload Efficiency too), or a value of the weapon (range, switch). */
  inModel: boolean;
  /** Average value with the setting; 0 if not counted. */
  value: number;
  /** Index of its value in CalibResult.bonuses (missing: none, e.g. a weapon value). */
  bonusIndex?: number;
}

/** The numbers of a calibration on a weapon. */
export interface CalibResult {
  print: CalibPrint | null;
  /** The blueprint does not fit the weapon type: nothing counts. */
  otherWeapon: boolean;
  /** Attack roll and sub-attribute value used (fractions). */
  attack: number;
  sub: CalibSub | null;
  subValue: number;
  effects: CalibEffectInstance[];
  /**
   * Bucket values: sub-attribute, the style's bucket effects. The Attack roll is no bucket value: it
   * multiplies the weapon's own Attack (`attack`, see weaponAttackOf).
   */
  bonuses: BucketValue[];
  /** Changes of the weapon's values (sums of the rates). */
  stats: { range: number; draw: number; holster: number };
}

export const calibEffectKey = (i: number): string => `calib:${i}`;

/** The numbers of a calibration for a weapon type (0 = unknown: the blueprint counts). */
export function calibResult(
  data: CalibrationData,
  state: CalibState | undefined,
  weaponType = 0,
  /** The combat scenario (the hit rate decides "after a miss": Frugal Style); missing: none. */
  scenario: Scenario | null = null,
): CalibResult {
  const print = state?.print ? (data.byId.get(state.print) ?? null) : null;
  const empty: CalibResult = {
    print,
    otherWeapon: false,
    attack: 0,
    sub: null,
    subValue: 0,
    effects: [],
    bonuses: [],
    stats: { range: 0, draw: 0, holster: 0 },
  };
  if (!print || !state) return empty;
  if (weaponType && !print.weaponTypes.includes(weaponType)) return { ...empty, otherWeapon: true };
  const out = empty;
  if (print.attack) out.attack = clamp(state.attack ?? print.attack.max, print.attack.min, print.attack.max);
  const sub = print.subs.find((s) => s.id === state.sub) ?? null;
  if (sub) {
    out.sub = sub;
    out.subValue = clamp(state.subValue ?? sub.max, sub.min, sub.max);
    for (const a of sub.attrs) out.bonuses.push({ bucket: a.bucket, attr: a.attr, value: out.subValue });
  }
  print.effect.effects.forEach((effect, i) => {
    const key = calibEffectKey(i);
    const setting = state.effects[key] ?? defaultSetting(effect);
    const stat = WEAPON_STAT_ATTRS[effect.attr];
    const inModel = effect.target === "self" && (effect.bucket !== "other" || !!stat);
    const value = inModel ? effectValue(effect, setting, scenario) : 0;
    const inst: CalibEffectInstance = { key, effect, setting, inModel, value };
    out.effects.push(inst);
    if (!inModel || !value) return;
    if (stat) out.stats[stat] += value;
    else {
      inst.bonusIndex = out.bonuses.length;
      out.bonuses.push({ bucket: effect.bucket, attr: effect.attr, value });
    }
  });
  return out;
}

/** A weapon with its calibration: its values changed, the bucket values carried along. */
export type CalibratedWeapon = Weapon & {
  /** Bucket values of the calibration (they count only for this weapon; computeBuild adds them). */
  calibBonuses?: BucketValue[];
  /** The Attack roll (fraction): the weapon's own Attack × (1 + roll), see weaponAttackOf. */
  calibAttack?: number;
  /**
   * The style buff of the calibration and its effects (the simulation runs its tree: Frugal Style
   * after a miss), with the index of each effect's value in calibBonuses.
   */
  calibStyle?: { buffId: number; level: number; name: GameText; effects: CalibEffectInstance[] };
};

/**
 * The weapon with the calibration: falloff distances and switch times changed, the Attack roll in
 * `calibAttack` (a factor of the weapon's own Attack), the bucket values (sub-attribute, style;
 * Reload Efficiency too: it adds up with the build's, see damage.ts reloadTime) in `calibBonuses`.
 * Without a calibration (or for another weapon type): the weapon itself.
 */
export function calibratedWeapon(
  w: Weapon,
  data: CalibrationData | null | undefined,
  state: CalibState | undefined,
  /** The combat scenario of the build (see calibResult). */
  scenario: Scenario | null = null,
): CalibratedWeapon {
  if (!data || !state?.print) return w;
  const r = calibResult(data, state, w.weaponType, scenario);
  if (!r.print || r.otherWeapon) return w;
  const s = r.stats;
  const div = (x: number, rate: number) => (rate > -1 ? x / (1 + rate) : x);
  return {
    ...w,
    falloff: w.falloff
      ? { ...w.falloff, fullRange: w.falloff.fullRange * (1 + s.range), minRange: w.falloff.minRange * (1 + s.range) }
      : null,
    equipTime: div(w.equipTime, s.draw),
    unequipTime: div(w.unequipTime, s.holster),
    calibBonuses: r.bonuses,
    ...(r.attack ? { calibAttack: r.attack } : {}),
    ...(r.print.buffId
      ? { calibStyle: { buffId: r.print.buffId, level: r.print.level || 1, name: r.print.style, effects: r.effects } }
      : {}),
  };
}

/** Bucket values of a calibrated weapon (none for a plain weapon). */
export const calibBonusesOf = (w: Weapon): BucketValue[] => (w as CalibratedWeapon).calibBonuses ?? [];

/** The Attack roll of a calibrated weapon (0 for a plain weapon). */
export const calibAttackOf = (w: Weapon): number => (w as CalibratedWeapon).calibAttack ?? 0;

/**
 * The weapon's own Attack (docs/research.md, "Calibrations", "Attack: two levels"): the absolute
 * Attack of the gun core × (1 + the calibration's Attack roll),
 *   base × (1 + roll),  base = gun_preset_attack (tier) × preset_attack_radio (star).
 * The roll (D0102, effect range "equip") becomes an absolute change of the same source; every
 * other Attack % (bullet, style, mods, sets, cradle, food, traits) is a rate change of the player's
 * attribute: Attack = round(base × (1 + roll) × (1 + Σ Attack %)) (CompPropertyFormula
 * _calc_attr_by_base_formula, AffixUtils.adjust_attr_val).
 */
export const weaponAttackOf = (base: number, w: Weapon): number => base * (1 + calibAttackOf(w));

// ---------------------------------------------------------------- weapon card

/**
 * The base values of the weapon card in the game for a weapon, tier, star and bullet (see
 * docs/research.md, "Calibrations", "The weapon card"). The card (ItemDataTools, VM_GUN_FORMULAS:
 * `item_base_attr_data` and `item_base_blueprint_attr_data`) shows the item's own values:
 *   DMG          = base × (1 + roll) × (1 + Attack % of the loaded bullet), as "{:.0f}"
 *                  (base = gun_preset_attack × preset_attack_radio; the style's Attack is a buff,
 *                  mods, armor and sets are no part of the item);
 *   Crit Rate, Crit DMG, Weakspot DMG = the blueprint's value of the star + the sub-attribute,
 *                  as "{:.1%}" ("{:.0%}" for whole percents);
 *   Elemental DMG (one row for the four elements) = the sub-attribute alone.
 * The rolls have 3 decimals (round(uniform(min, max), 3)), like the sliders.
 */
export interface CardBase {
  /** Attack of the tier and star (gun_preset_attack × preset_attack_radio). */
  attack: number;
  /** Attack % of the loaded bullet (affix D0101; 0.15 for AP Ammo, 0 for Copper Ammo). */
  ammoAttack: number;
  critRate: number;
  critDmg: number;
  weakspotDmg: number;
}

/** The card's base values of a weapon at a tier and star (the build's fallbacks: last tier, first star). */
export function cardBaseOf(
  w: Pick<Weapon, "tiers" | "stars">,
  tier: number,
  star: number,
  ammoAttack = 0,
): CardBase | null {
  const t = w.tiers.find((x) => x.tier === tier) ?? w.tiers[w.tiers.length - 1];
  const s = w.stars.find((x) => x.star === star) ?? w.stars[0];
  if (!t || !s || !(t.attack > 0)) return null;
  return {
    attack: t.attack * (s.attackRatio || 1),
    ammoAttack,
    critRate: s.critRate,
    critDmg: s.critDmg,
    weakspotDmg: s.weakspotDmg,
  };
}

/** Attack % of a bullet as the card counts it (its Attack affixes; Psi Intensity is not on the card). */
export const cardAmmoAttack = (item: { affixes: { attr: string; bucket: Bucket; value: number }[] } | null | undefined): number =>
  (item?.affixes ?? []).reduce((s, a) => s + (a.attr === "attack" && a.bucket === "attackPct" ? a.value : 0), 0);

/** The DMG that the card shows for an Attack roll (Python's "{:.0f}": a half to the even integer). */
export const cardDamage = (base: CardBase, roll: number): number =>
  roundHalfEven(base.attack * (1 + roll) * (1 + base.ammoAttack));

/**
 * A roll found from a card value:
 *   ok       a roll in the range gives the card value (value: the middle of the rolls that give it),
 *   below / above  the card needs a roll outside the range (value: the bound; wrong tier, star or bullet?),
 *   inexact  no roll of 0.001 gives the card value (value: the nearest roll).
 */
export interface CardRoll {
  value: number;
  status: "ok" | "below" | "above" | "inexact";
  /** The rolls (3 decimals) that give the card value, without the range; lo = hi: one roll. */
  lo: number;
  hi: number;
}

const k3 = (x: number) => Math.round(x * 1000);

/** The Attack roll from the DMG of the card (null: no base value). */
export function rollFromCard(card: number, base: CardBase | null, range: { min: number; max: number }): CardRoll | null {
  if (!base || !Number.isFinite(card) || card <= 0) return null;
  const a = base.attack * (1 + base.ammoAttack);
  if (!(a > 0)) return null;
  const from = Math.floor(((card - 0.5) / a - 1) * 1000) - 1;
  const to = Math.ceil(((card + 0.5) / a - 1) * 1000) + 1;
  const hits: number[] = [];
  for (let k = from; k <= to; k++) if (cardDamage(base, k / 1000) === card) hits.push(k);
  const mn = k3(range.min);
  const mx = k3(range.max);
  if (!hits.length) {
    const k = k3(card / a - 1);
    if (k < mn) return { value: range.min, status: "below", lo: k / 1000, hi: k / 1000 };
    if (k > mx) return { value: range.max, status: "above", lo: k / 1000, hi: k / 1000 };
    return { value: k / 1000, status: "inexact", lo: k / 1000, hi: k / 1000 };
  }
  const lo = hits[0];
  const hi = hits[hits.length - 1];
  if (hi < mn) return { value: range.min, status: "below", lo: lo / 1000, hi: hi / 1000 };
  if (lo > mx) return { value: range.max, status: "above", lo: lo / 1000, hi: hi / 1000 };
  const a1 = Math.max(lo, mn);
  const b1 = Math.min(hi, mx);
  return { value: Math.round((a1 + b1) / 2) / 1000, status: "ok", lo: lo / 1000, hi: hi / 1000 };
}

/**
 * The card's base value under a sub-attribute (the star's Crit Rate, Crit DMG, Weakspot DMG; 0 for
 * Elemental DMG, which has no base). null: a kind that the card does not show.
 */
export function cardSubBase(kind: string, base: CardBase | null): number | null {
  if (!base) return null;
  switch (kind) {
    case "critRate":
      return base.critRate;
    case "critDmg":
      return base.critDmg;
    case "weakspotDmg":
      return base.weakspotDmg;
    case "elementalDmg":
      return 0;
    default:
      return null;
  }
}

/** The card value of a sub-attribute (fraction: 0.233 = 23.3 %), null: not on the card. */
export function cardSubValue(kind: string, base: CardBase | null, value: number): number | null {
  const b = cardSubBase(kind, base);
  return b === null ? null : Math.round((b + value) * 1000) / 1000;
}

/** A sub-attribute value from the card (fraction, the card's total with the base). */
export interface CardSub {
  value: number;
  status: "ok" | "below" | "above";
  /** The value without the range. */
  raw: number;
}

export function subFromCard(card: number, kind: string, base: CardBase | null, range: { min: number; max: number }): CardSub | null {
  const b = cardSubBase(kind, base);
  if (b === null || !Number.isFinite(card)) return null;
  const raw = k3(card - b) / 1000;
  if (raw < range.min - 1e-9) return { value: range.min, status: "below", raw };
  if (raw > range.max + 1e-9) return { value: range.max, status: "above", raw };
  return { value: raw, status: "ok", raw };
}
