/**
 * Calibration blueprints of ranged weapons (see docs/research.md, section "Calibrations").
 *
 * Since game version 2.3.1 (January 2026) a calibration blueprint is added when the weapon is
 * crafted: one blueprint per weapon, it cannot be changed later. A blueprint has
 *   - a style (the main effect, a buff, e.g. Rapid Shot Style: Fire Rate +25 %, Attack -15 %),
 *   - an Attack roll ("Weapon DMG Bonus", affix D0102: Attack +x % of the base value),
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
import type { GameText, GetTable, Weapon } from "./weapons";
import type { Scenario } from "./scenario";

type Row = Record<string, Value>;
type Table = Record<string, Row>;

const num = (v: Value | undefined, d = 0): number => (typeof v === "number" ? v : Number(v ?? d) || d);
const str = (v: Value | undefined): string => (v === null || v === undefined ? "" : String(v));

/** Affix of the Attack roll of a blueprint ("Weapon DMG Bonus": Attack +x % of the base value). */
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
  /** Bucket values: Attack roll, sub-attribute, the style's bucket effects. */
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
  if (print.attack) {
    out.attack = clamp(state.attack ?? print.attack.max, print.attack.min, print.attack.max);
    out.bonuses.push({ bucket: "attackPct", attr: "calib:attack", value: out.attack });
  }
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
  /**
   * The style buff of the calibration and its effects (the simulation runs its tree: Frugal Style
   * after a miss), with the index of each effect's value in calibBonuses.
   */
  calibStyle?: { buffId: number; level: number; name: GameText; effects: CalibEffectInstance[] };
};

/**
 * The weapon with the calibration: falloff distances and switch times changed, the bucket values
 * (Attack roll, sub-attribute, style; Reload Efficiency too: it adds up with the build's, see
 * damage.ts reloadTime) in `calibBonuses`. Without a calibration (or for another weapon type): the
 * weapon itself.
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
    ...(r.print.buffId
      ? { calibStyle: { buffId: r.print.buffId, level: r.print.level || 1, name: r.print.style, effects: r.effects } }
      : {}),
  };
}

/** Bucket values of a calibrated weapon (none for a plain weapon). */
export const calibBonusesOf = (w: Weapon): BucketValue[] => (w as CalibratedWeapon).calibBonuses ?? [];
