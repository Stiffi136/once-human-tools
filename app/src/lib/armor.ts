/**
 * Armor from the game tables: parts (6 slots, tiers, stars), sets with their piece bonuses
 * and the effects of legendary single parts. See docs/research.md, section "Armor".
 *
 * Table chain:
 *   equip_blueprint_data[bp]            -> blueprint_template_no (10 = normal), corr_forge_lv (tiers 1..5)
 *   equip_data[item]                    -> blueprint_no, art_lv (= tier), equip_type (slot), suit_id, equip_origin_id
 *   equip_origin_data[origin]           -> base_attr_name_list / base_attr_val_list (HP, pollution resistance,
 *                                          Psi Intensity D4100 ...) of this tier at star 1
 *   equip_blueprint_attr_data[(bp, s)]  -> base_attr_name{i} / base_attr_radio{i} (stat multiplier of star s),
 *                                          fixed_skill_code (legendary effect)
 *   item_data[item]                     -> name, quality, icons
 *   suit_data[suit]                     -> suit_name, affix_need_num_list (1..4 pieces), affix_name_list +
 *                                          affix_val_list (direct attribute), buff_info_list ([buff, level]),
 *                                          affix_suit_value_list (description with the real numbers)
 *   passive_skill_data[code]            -> name, buff_id of a legendary part effect
 *   buff_level_data["(buff, level)"]    -> buff_desc / desc_value (fallback text)
 *   affix_prototype_data[affix]         -> affix_name, attr_id, type (2 = percent of the base value)
 *
 * Effects are evaluated with the BuffEvaluator of buff-effects.ts into the same AttrEffect
 * structure as the mod effects, so the calculator treats them alike.
 */
import type { Value } from "./bindict";
import {
  type AttrEffect,
  type BuffEffect,
  BuffEvaluator,
  type EffectSetting,
  defaultSetting,
  dedupeAlternatives,
  effectValue,
  entryEffect,
} from "./buff-effects";
import type { Scenario } from "./scenario";

export { dedupeAlternatives };
import { countHideFamilies, EMPTY_HIDES, HIDE_STAT_AFFIXES, type HideData, loadHides } from "./hides";
import { type BucketValue, type ModSlot, bucketOf,
  bucketOfBase, formatDesc } from "./mods";
import type { GameText, GetTable } from "./weapons";

type Row = Record<string, Value>;
type Table = Record<string, Row>;

/** The six armor slots in the order of the game's equipment screen. */
export type ArmorSlot = Exclude<ModSlot, "weapon">;
export const ARMOR_SLOTS: ArmorSlot[] = ["helmet", "mask", "top", "gloves", "bottoms", "shoes"];

/** equip_data.equip_type of armor. */
const SLOT_BY_TYPE: Record<number, ArmorSlot> = {
  21: "helmet",
  27: "mask",
  22: "top",
  25: "gloves",
  23: "bottoms",
  24: "shoes",
};

/** Affix of the Psi Intensity base stat (drives status damage). */
export const PSI_INTENSITY = "D4100";
/** Affix of the HP base stat. */
export const HP_AFFIX = "A0200";

/** A base stat of a part (HP, pollution resistance, Psi Intensity ...). */
export interface ArmorStat {
  affix: string; // e.g. "D4100"
  value: number;
}

export interface ArmorTier {
  tier: number; // 1..5
  itemId: string;
  /** Base values at star 1. */
  stats: ArmorStat[];
}

export interface ArmorStarRow {
  star: number; // 1..6
  /** Multiplier of each stat (by affix), 1 if the star does not change it. */
  ratios: Record<string, number>;
}

/** Effect of a legendary single part or of a set bonus, with its evaluated behaviour. */
export interface ArmorEffectInfo {
  /** Description template (game text) and its display values. */
  text: GameText;
  descValues: string[];
  effect: BuffEffect;
}

export interface ArmorPart {
  /** Item number of the first tier: stable id of the part. */
  id: string;
  name: GameText;
  slot: ArmorSlot;
  /** suit_data key, 0 = no set (legendary single part or similar). */
  suit: number;
  quality: number; // 1 common … 4 legendary
  blueprint: string;
  tiers: ArmorTier[];
  stars: ArmorStarRow[];
  /** Icon file names, best first. */
  icons: string[];
  /** Effect of a legendary single part (blueprint attribute `fixed_skill_code`). */
  skill: (ArmorEffectInfo & { code: string; name: GameText }) | null;
  /**
   * Key Gear (key armor): `equip_origin_data.suit_type` 3 (EquipConst.EQUIP_SUIT_GOLDEN_TYPE). The
   * game lets the player wear one piece at a time (see KEY_GEAR_LIMIT).
   */
  key?: boolean;
}

/** equip_origin_data.suit_type of Key Gear (EquipConst: 1 set part, 2 single part, 3 key armor). */
export const KEY_GEAR_SUIT_TYPE = 3;
/**
 * Key Gear worn at a time. The game checks it when a part is equipped
 * (`ArmorListPanel.can_equip_suit_type`, hint TEXT_SPACIAL_EQUIP_HINT: "Only one key armor item can
 * be equipped at the same time"; the help text: "Only one key effect can be active at a time").
 */
export const KEY_GEAR_LIMIT = 1;

export interface ArmorSetBonus extends ArmorEffectInfo {
  /** Pieces needed (1..4); the bonuses of lower counts apply too. */
  pieces: number;
  /** Direct flat attribute (affix + value) of the bonus, e.g. Rustic Set 3 pieces: HP +600. */
  direct: ArmorStat[];
  /** Buff of the bonus (suit_data buff_info_list; 0: none). Missing in hand-made data. */
  buffId?: number;
}

export interface ArmorSet {
  id: number; // suit_data key
  name: GameText;
  icon: string;
  /** Part ids per slot (a set can lack a slot). */
  parts: Partial<Record<ArmorSlot, string>>;
  quality: number;
  bonuses: ArmorSetBonus[];
}

export interface ArmorData {
  parts: ArmorPart[];
  sets: ArmorSet[];
  partById: Map<string, ArmorPart>;
  setById: Map<number, ArmorSet>;
  /** Highest tier / star number found. */
  maxTier: number;
  maxStar: number;
  /** Display name of an affix (affix_prototype_data.affix_name). */
  affixName(affix: string): GameText;
  /** Display name of a character attribute (char_property_data attr_chs_name). */
  attrName(attr: string): GameText;
  /** Affixes that are base stats of parts (HP, resistances, Psi Intensity ...). */
  statAffixes: string[];
  /** Hides for the parts (see hides.ts); empty if their tables are missing. */
  hides?: HideData;
}

const num = (v: Value | undefined, d = 0): number => (typeof v === "number" ? v : Number(v ?? d) || d);
const str = (v: Value | undefined): string => (v === null || v === undefined ? "" : String(v));

/** Fill a description template and clean it (see formatDesc, cleanText). */
export function describe(template: string, values: string[]): string {
  return formatDesc(template, values);
}

export async function loadArmor(getTable: GetTable, ev: BuffEvaluator = new BuffEvaluator(getTable)): Promise<ArmorData> {
  const [blueprints, equip, origin, bpAttr, items, suits, affixes, charProps, skills, buffLevels] = (await Promise.all(
    [
      "data/equip_blueprint_data",
      "data/equip_data",
      "data/equip_origin_data",
      "data/equip_blueprint_attr_data",
      "data/item_data",
      "data/suit_data",
      "data/affix_prototype_data",
      "data/char_property_data",
      "data/passive_skill_data",
      "data/buff_level_data",
    ].map((n) => getTable(n).catch(() => ({}))),
  )) as Table[];

  const attrById = new Map<string, string>();
  for (const k in charProps) {
    const id = str(charProps[k]?.attr_id);
    if (id) attrById.set(id, k);
  }

  // armor items per blueprint
  const byBlueprint = new Map<string, { id: string; row: Row }[]>();
  for (const id in equip) {
    const r = equip[id];
    if (!SLOT_BY_TYPE[num(r.equip_type)]) continue;
    const bp = str(r.blueprint_no);
    let l = byBlueprint.get(bp);
    if (!l) byBlueprint.set(bp, (l = []));
    l.push({ id, row: r });
  }

  // stars per blueprint: keys like "(22300801, 3)"
  const starsOf = new Map<string, ArmorStarRow[]>();
  const skillOf = new Map<string, { code: string; level: number }>();
  for (const key in bpAttr) {
    const m = /^\((\d+), (\d+)\)$/.exec(key);
    if (!m) continue;
    const r = bpAttr[key];
    const ratios: Record<string, number> = {};
    for (let i = 1; i <= 4; i++) {
      const n = str(r[`base_attr_name${i}`]);
      if (n) ratios[n] = num(r[`base_attr_radio${i}`], 1);
    }
    let l = starsOf.get(m[1]);
    if (!l) starsOf.set(m[1], (l = []));
    l.push({ star: Number(m[2]), ratios });
    const code = str(r.fixed_skill_code);
    if (code && !skillOf.has(m[1])) skillOf.set(m[1], { code, level: num(r.fixed_skill_lv, 1) || 1 });
  }

  /** A direct attribute (affix + value) as the effect structure of entryEffect. */
  const affixAttr = (affix: string, value: number) => {
    const a = affixes[affix];
    const attr = attrById.get(str(a?.attr_id)) ?? affix;
    // affix type 2: percent of the base value (Magazine Capacity +10 %: Q1101), as the mod affixes
    const percentOfBase = num(a?.type) === 2;
    return { attr, bucket: percentOfBase ? bucketOfBase(attr) : bucketOf(attr), value, percentOfBase };
  };

  /** Text template and values of a buff level (fallback description). */
  const buffText = (buffId: number, level: number): { text: GameText; values: string[] } => {
    let r: Row | undefined;
    for (let l = level; l >= 1 && !r; l--) r = buffLevels[`(${buffId}, ${l})`];
    return {
      text: r?.buff_desc ?? "",
      values: Array.isArray(r?.desc_value) ? (r.desc_value as Value[]).map(str) : [],
    };
  };

  const evaluate = async (
    attrs: { attr: string; bucket: ReturnType<typeof bucketOf>; value: number; percentOfBase: boolean }[],
    buffId: number,
    level: number,
  ): Promise<BuffEffect> => {
    const parts: BuffEffect[] = [];
    if (attrs.length) parts.push(await entryEffect(ev, { level, buffId: 0, attrs }));
    if (buffId) parts.push(await ev.evaluate(buffId, level));
    const effects = dedupeAlternatives(parts.flatMap((p) => p.effects));
    const auto = effects.some((e) => e.bucket !== "other" && e.target === "self");
    return { kind: auto ? "auto" : "text", effects, unresolved: parts.some((p) => p.unresolved) };
  };

  // ---- parts: normal blueprints (template 10), one part per (blueprint, suit)
  const parts: ArmorPart[] = [];
  const statAffixes = new Set<string>();
  const pending: Promise<void>[] = [];
  for (const bp in blueprints) {
    const b = blueprints[bp];
    if (num(b.blueprint_template_no) !== 10) continue;
    const list = byBlueprint.get(bp);
    if (!list) continue;
    const forge = Array.isArray(b.corr_forge_lv) ? (b.corr_forge_lv as number[]) : [1, 2, 3, 4, 5];
    const stars = (starsOf.get(bp) ?? []).sort((a, c) => a.star - c.star);
    // Blackstone Heat/Cold and Snowland Rustic share a blueprint with other sets: group by suit
    const bySuit = new Map<number, { id: string; row: Row }[]>();
    for (const x of list) {
      const s = num(x.row.suit_id);
      let l = bySuit.get(s);
      if (!l) bySuit.set(s, (l = []));
      l.push(x);
    }
    for (const [suit, group] of bySuit) {
      const tiers: ArmorTier[] = [];
      let keyGear = false;
      for (const tier of forge) {
        // "Customize" skins have the same stats and a higher item number: take the lowest
        const hit = group
          .filter((x) => num(x.row.art_lv) === tier)
          .sort((a, c) => Number(a.id) - Number(c.id))[0];
        const o = hit && origin[str(hit.row.equip_origin_id)];
        if (!hit || !o) continue;
        const names = Array.isArray(o.base_attr_name_list) ? (o.base_attr_name_list as string[]) : [];
        const vals = Array.isArray(o.base_attr_val_list) ? (o.base_attr_val_list as number[]) : [];
        const stats = names.map((affix, i) => ({ affix, value: num(vals[i]) }));
        for (const s of stats) statAffixes.add(s.affix);
        tiers.push({ tier, itemId: hit.id, stats });
        if (num(o.suit_type) === KEY_GEAR_SUIT_TYPE) keyGear = true;
      }
      if (!tiers.length) continue;
      tiers.sort((a, c) => a.tier - c.tier);
      const first = tiers[0].itemId;
      const item = items[first];
      const slot = SLOT_BY_TYPE[num(group[0].row.equip_type)];
      const sk = skillOf.get(bp);
      const part: ArmorPart = {
        id: first,
        name: item?.name ?? first,
        slot,
        suit,
        quality: num(item?.quality),
        blueprint: bp,
        tiers,
        stars: stars.length ? stars : [{ star: 1, ratios: {} }],
        icons: [str(item?.icon), str(item?.forge_icon), str(item?.icon_female)].filter(Boolean),
        skill: null,
        ...(keyGear ? { key: true } : {}),
      };
      parts.push(part);
      const passive = sk ? skills[sk.code] : undefined;
      if (sk && passive) {
        const buffId = num(passive.buff_id);
        const t = buffText(buffId, sk.level);
        pending.push(
          evaluate([], buffId, sk.level).then((effect) => {
            part.skill = { code: sk.code, name: passive.name ?? sk.code, text: t.text, descValues: t.values, effect };
          }),
        );
      }
    }
  }

  // ---- sets: suits that have parts
  const partsOfSuit = new Map<number, ArmorPart[]>();
  for (const p of parts) {
    if (!p.suit) continue;
    let l = partsOfSuit.get(p.suit);
    if (!l) partsOfSuit.set(p.suit, (l = []));
    l.push(p);
  }
  const sets: ArmorSet[] = [];
  for (const [suit, ps] of partsOfSuit) {
    const s = suits[String(suit)];
    if (!s) continue;
    const need = (s.affix_need_num_list as number[] | undefined) ?? [];
    const texts = (s.affix_suit_value_list as GameText[] | undefined) ?? [];
    const names = (s.affix_name_list as string[] | undefined) ?? [];
    const vals = (s.affix_val_list as number[] | undefined) ?? [];
    const buffs = (s.buff_info_list as number[][] | undefined) ?? [];
    const set: ArmorSet = {
      id: suit,
      name: s.suit_name ?? String(suit),
      icon: str(s.suit_icon),
      parts: {},
      quality: Math.max(...ps.map((p) => p.quality)),
      bonuses: [],
    };
    for (const p of ps) set.parts[p.slot] = p.id;
    need.forEach((pieces, i) => {
      if (!pieces) return;
      const affix = names[i] ?? "";
      const [buffId = 0, level = 1] = buffs[i] ?? [];
      const attrs = affix ? [affixAttr(affix, num(vals[i]))] : [];
      if (!attrs.length && !buffId) return;
      const text = texts[i];
      const fallback = buffId ? buffText(buffId, level || 1) : { text: "", values: [] as string[] };
      // the suit text has the real numbers; without it the buff description is used
      const hasText = rawLength(text) > 1; // some suits have "0" as a placeholder
      const bonus: ArmorSetBonus = {
        pieces,
        direct: affix && !attrs[0].percentOfBase ? [{ affix, value: num(vals[i]) }] : [],
        buffId,
        text: hasText ? text : fallback.text,
        descValues: hasText ? [] : fallback.values,
        effect: { kind: "text", effects: [], unresolved: false },
      };
      set.bonuses.push(bonus);
      pending.push(
        evaluate(attrs, buffId, level || 1).then((effect) => {
          bonus.effect = effect;
        }),
      );
    });
    set.bonuses.sort((a, c) => a.pieces - c.pieces);
    sets.push(set);
  }
  const hides = loadHides(getTable, ev).catch(() => EMPTY_HIDES);
  await Promise.all(pending);

  parts.sort((a, c) => Number(a.id) - Number(c.id));
  sets.sort((a, c) => a.id - c.id);
  return {
    parts,
    sets,
    partById: new Map(parts.map((p) => [p.id, p])),
    setById: new Map(sets.map((s) => [s.id, s])),
    maxTier: Math.max(1, ...parts.flatMap((p) => p.tiers.map((t) => t.tier))),
    maxStar: Math.max(1, ...parts.flatMap((p) => p.stars.map((s) => s.star))),
    affixName: (affix: string) => affixes[affix]?.affix_name ?? affix,
    attrName: (attr: string) => charProps[attr]?.attr_chs_name ?? attr,
    statAffixes: [...statAffixes],
    hides: await hides,
  };
}

/** Length of a game text without translating it (0 = empty). */
function rawLength(v: GameText): number {
  if (typeof v === "string") return v.length;
  const s = v && typeof v === "object" && !Array.isArray(v) ? (v as Row).args : undefined;
  const t = Array.isArray(s) ? (s[0] as Value[] | undefined)?.[0] : undefined;
  return typeof t === "string" ? t.split("_$S@")[0].length : 0;
}

// ---------------------------------------------------------------- calculation

/** One equipped part: id, tier and star as chosen by the user. */
export interface ArmorSelection {
  id: string;
  tier: number;
  star: number;
  /** Hide in the part (item id, see hides.ts), null = none. */
  hide?: string | null;
}

/** Stats of a part at a tier and star: base values times the star multiplier. */
export function partStats(part: ArmorPart, tier: number, star: number): ArmorStat[] {
  const t = part.tiers.find((x) => x.tier === tier) ?? part.tiers[part.tiers.length - 1];
  const s = part.stars.find((x) => x.star === star) ?? part.stars[0];
  return (t?.stats ?? []).map((x) => ({ affix: x.affix, value: x.value * (s?.ratios[x.affix] ?? 1) }));
}

/**
 * Stats of a part with the hide in it: the hide raises the base HP and Psi Intensity by its
 * bonus (value × (1 + bonus)); `hide` is the part of the value that comes from the hide.
 */
export function partStatsWithHide(
  part: ArmorPart,
  tier: number,
  star: number,
  hideBonus: number,
): (ArmorStat & { hide: number })[] {
  return partStats(part, tier, star).map((s) => {
    const extra = hideBonus && HIDE_STAT_AFFIXES.includes(s.affix) ? s.value * hideBonus : 0;
    return { affix: s.affix, value: s.value + extra, hide: extra };
  });
}

/** Where an effect comes from. */
export type ArmorSource =
  | { type: "set"; setId: number; pieces: number }
  | { type: "part"; slot: ArmorSlot; partId: string }
  | { type: "hide"; slot: ArmorSlot; hideId: string }
  /** The set bonus of a hide family: `need` or more hides of the family `tag` in the parts. */
  | { type: "hideSet"; tag: number; need: number };

/** An effect of an equipped part or an active set bonus. */
export interface ArmorEffectInstance {
  /** Key of the setting: "set:1007:3:0" (set, pieces, effect index), "part:top:0" or "hide:mask:0". */
  key: string;
  source: ArmorSource;
  effect: AttrEffect;
  setting: EffectSetting;
  /** The damage model uses it (model bucket, on the player). */
  inModel: boolean;
  /** Average value with the setting (fraction); 0 if not in the model. */
  value: number;
}

/** Key prefix of a source ("set:1007:3", "part:top", "hide:mask"): the settings of its effects start with it. */
export const sourceKey = (s: ArmorSource): string =>
  s.type === "set"
    ? `set:${s.setId}:${s.pieces}`
    : s.type === "hideSet"
      ? `hideset:${s.tag}:${s.need}`
      : `${s.type}:${s.slot}`;

export interface ArmorBonuses {
  /** Model bonuses of all active effects (fractions), ready for sumBuckets. */
  bonuses: BucketValue[];
  /** All effects of equipped parts and active set bonuses (also those outside the model). */
  effects: ArmorEffectInstance[];
  /** Pieces worn per set id (only sets with at least one piece). */
  setPieces: Map<number, number>;
  /** Hides worn per hide family (buff sub tag, see hides.ts): only families with at least one hide. */
  hideFamilies: Map<number, number>;
  /** Summed base stats of the parts (with tier and star) plus direct set bonus values, by affix. */
  stats: Record<string, number>;
  /** Psi Intensity of the parts (affix D4100, with the hide bonus): the base of status damage. */
  psiIntensity: number;
  /** HP of the parts (affix A0200, with the hide bonus). */
  hp: number;
  /**
   * Key Gear beyond the first (in slot order): the game lets the player wear one piece, and only one
   * key effect can be active. Their stats count, their key effect does not (older builds).
   */
  inactiveKeys: string[];
  /** The part of the stats that comes from the hides, by affix. */
  hideStats: Record<string, number>;
}

/**
 * An effect that checks the buff of a set bonus that the pieces do not reach: text only, not
 * available in the build (as a check of a buff that no item gives, see buff-sources.ts).
 */
function withoutBonus(e: AttrEffect, missing: Set<number>): AttrEffect {
  const c = e.conditions.find((x) => x.id === "buff" && !x.negate && x.buffs?.length && x.buffs.every((b) => missing.has(b)));
  return c ? { ...e, bucket: "other", unavailable: { buff: c.buffs![0], event: false } } : e;
}

/**
 * Bonuses of the equipped armor: base stats, active set bonuses (by pieces worn per set),
 * the effects of legendary single parts and of the hides in the parts. `settings` holds the switches of the effects by
 * key (missing = on, all stacks, always active).
 */
export function armorBonuses(
  selection: (ArmorSelection | null | undefined)[],
  data: ArmorData,
  settings: Record<string, EffectSetting> = {},
  /** The combat scenario (an effect it decides counts with its share, see scenario.ts). */
  scenario: Scenario | null = null,
): ArmorBonuses {
  const stats: Record<string, number> = {};
  const hideStats: Record<string, number> = {};
  const effects: ArmorEffectInstance[] = [];
  const setPieces = new Map<number, number>();
  const seenSlots = new Set<ArmorSlot>();
  const hideTags: number[] = [];
  const inactiveKeys: string[] = [];
  let keys = 0;

  const add = (source: ArmorSource, list: AttrEffect[]) => {
    const prefix = sourceKey(source);
    list.forEach((effect, i) => {
      const key = `${prefix}:${i}`;
      const setting = settings[key] ?? defaultSetting(effect);
      const inModel = effect.bucket !== "other" && effect.target === "self";
      effects.push({ key, source, effect, setting, inModel, value: inModel ? effectValue(effect, setting, scenario) : 0 });
    });
  };

  for (const sel of selection) {
    const part = sel && data.partById.get(sel.id);
    // one part per slot
    if (!sel || !part || seenSlots.has(part.slot)) continue;
    seenSlots.add(part.slot);
    const hideItem = sel.hide ? data.hides?.byId.get(sel.hide) : undefined;
    // the hide counts only if it fits the slot (it has an effect for it)
    const hideBonus = hideItem?.effects[part.slot] ? hideItem.statBonus : 0;
    for (const s of partStatsWithHide(part, sel.tier, sel.star, hideBonus)) {
      stats[s.affix] = (stats[s.affix] ?? 0) + s.value;
      if (s.hide) hideStats[s.affix] = (hideStats[s.affix] ?? 0) + s.hide;
    }
    if (part.suit) setPieces.set(part.suit, (setPieces.get(part.suit) ?? 0) + 1);
    // Key Gear: one key effect at a time (the first in slot order)
    const keyOff = !!part.key && ++keys > KEY_GEAR_LIMIT;
    if (keyOff) inactiveKeys.push(part.id);
    if (part.skill && !keyOff) add({ type: "part", slot: part.slot, partId: part.id }, part.skill.effect.effects);
    // the hide in the part: its effect for this slot
    const hide = sel.hide ? data.hides?.byId.get(sel.hide)?.effects[part.slot] : undefined;
    if (hide) {
      add({ type: "hide", slot: part.slot, hideId: sel.hide! }, hide.effect.effects);
      hideTags.push(hide.tag ?? 0);
    }
  }

  // the hide families: enough hides of one family give its set bonus (the game counts them over all parts)
  const hideFamilies = countHideFamilies(hideTags);
  for (const set of data.hides?.sets ?? []) {
    if ((hideFamilies.get(set.tag) ?? 0) >= set.need) add({ type: "hideSet", tag: set.tag, need: set.need }, set.effect.effects);
  }

  const statAffix = new Set(data.statAffixes);
  for (const [setId, count] of setPieces) {
    const set = data.setById.get(setId);
    if (!set) continue;
    // the buffs of the bonuses that the pieces do not reach: a check of them never holds (Gravity
    // Tide Set (3): "+15 % above 8 stacks" checks the buff of the 4-piece bonus)
    const missing = new Set(set.bonuses.filter((b) => b.pieces > count && b.buffId).map((b) => b.buffId!));
    for (const b of set.bonuses) {
      if (b.pieces > count) continue;
      add(
        { type: "set", setId, pieces: b.pieces },
        missing.size ? b.effect.effects.map((e) => withoutBonus(e, missing)) : b.effect.effects,
      );
    }
  }
  // direct set bonus values that are base stats (e.g. Rustic Set: HP +600)
  for (const [setId, count] of setPieces) {
    for (const b of data.setById.get(setId)?.bonuses ?? []) {
      if (b.pieces > count) continue;
      for (const d of b.direct) if (statAffix.has(d.affix)) stats[d.affix] = (stats[d.affix] ?? 0) + d.value;
    }
  }

  const bonuses: BucketValue[] = effects
    .filter((x) => x.inModel)
    .map((x) => ({ bucket: x.effect.bucket, attr: x.effect.attr, value: x.value }));
  return {
    bonuses,
    effects,
    setPieces,
    hideFamilies,
    stats,
    psiIntensity: stats[PSI_INTENSITY] ?? 0,
    hp: stats[HP_AFFIX] ?? 0,
    hideStats,
    inactiveKeys,
  };
}

/** Key Gear among a list of part ids (unknown ids are left out). */
export const keyGearOf = (data: ArmorData, ids: (string | null | undefined)[]): string[] =>
  ids.filter((id): id is string => !!id && !!data.partById.get(id)?.key);
