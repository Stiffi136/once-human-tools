/**
 * Mods (mod system v2, since game version 2.3.1) from the game tables.
 *
 * Table chain (see docs/research.md, section "Mods"):
 *   new_mod_property_data[mod_code]     -> mod_name, apply_range, frame, genre_lib, main_entry_no,
 *                                          is_shiny_mod, shiny_replace_mod_code, shiny_buff_id, icon_path
 *   mod_apply_range_data[apply_range]   -> mod_type (1 weapon, 2 armor), apply_list (item slot)
 *   new_mod_level_data[level]           -> mod_quality (1..5), frame_lv_1..4 (levels of the 4 sub-attributes)
 *   new_mod_frame_lib_data[frame]       -> frame_name, sub_entry_item_no (4 sub-attribute entries)
 *   mod_entry_data["(entry, level)"]    -> name, desc, attr_no_list + attr_value_list (affix codes) or buff_id
 *   buff_level_data["(buff, level)"]    -> buff_name, buff_desc ({n} placeholders), desc_value, params
 *   affix_prototype_data[affix]         -> attr_id; char_property_data[attr] -> attr_id, attr_chs_name
 *
 * The core effect (main entry) level is the mod quality of the mod level: the game's
 * generate_mod_detail_v2 sets entry_level = get_mod_v2_quality_by_total(total_level),
 * which reads new_mod_level_data[total].mod_quality.
 */
import type { Value } from "./bindict";
import { cleanText, type GameText, type GetTable } from "./weapons";

type Row = Record<string, Value>;
type Table = Record<string, Row>;

/** Damage model buckets of the calculator; "other" = attribute the model does not use. */
export type Bucket = "weaponDmg" | "critRate" | "critDmg" | "weakspotDmg" | "enemyDmg" | "vulnerability" | "other";

export const MODEL_BUCKETS: Exclude<Bucket, "other">[] = [
  "weaponDmg",
  "critRate",
  "critDmg",
  "weakspotDmg",
  "enemyDmg",
  "vulnerability",
];

const BUCKET_BY_ATTR: Record<string, Bucket> = {
  attack_type_dam_add_rate_remote: "weaponDmg", // E42 Weapon DMG
  crit_rate: "critRate", // E01
  attack_type_crit_rate_add_rate_remote: "critRate", // E146 weapon crit rate
  crit_dam_rate: "critDmg", // E02
  attack_type_crit_dam_add_rate_remote: "critDmg", // E151 weapon crit DMG
  weak_dam_rate: "weakspotDmg", // E03
};

/**
 * Bucket of a character attribute (char_property_data key). DMG against an enemy class
 * (E99–E102: normal, elite, leader, boss; E54–E61: Deviants, Metas, ...) goes to "enemyDmg".
 */
export function bucketOf(attr: string): Bucket {
  const b = BUCKET_BY_ATTR[attr];
  if (b) return b;
  if (/^unit_prototype_dam_add_rate_/.test(attr) || /^species_dam_add_rate_/.test(attr)) return "enemyDmg";
  // against targets with a status (The Bull's Eye mark, Burn, ...): the same buckets, conditional
  if (/^debuff_type_crit_rate_add_rate_/.test(attr)) return "critRate";
  if (/^debuff_type_crit_dam_add_rate_/.test(attr)) return "critDmg";
  if (/^debuff_type_weak_dam_add_rate_/.test(attr)) return "weakspotDmg";
  return "other";
}

/** Equipment slot of a mod. */
export type ModSlot = "weapon" | "helmet" | "mask" | "top" | "gloves" | "bottoms" | "shoes";
export const MOD_SLOTS: ModSlot[] = ["weapon", "helmet", "mask", "top", "gloves", "bottoms", "shoes"];

/** mod_apply_range_data.apply_list item types of armor (21 helmet … 27 mask). */
const ARMOR_SLOT: Record<number, ModSlot> = { 21: "helmet", 22: "top", 23: "bottoms", 24: "shoes", 25: "gloves", 27: "mask" };

/** One affix of a sub-attribute (direct attribute change). */
export interface ModAttr {
  affix: string; // e.g. "E4200"
  attr: string; // char_property_data key, e.g. "attack_type_dam_add_rate_remote"
  attrId: string; // e.g. "E42"
  bucket: Bucket;
  /** Fraction for rates (0.06 = 6 %); affix type 2 = percent of the base value. */
  value: number;
  percentOfBase: boolean;
}

/** One entry (sub-attribute or core effect) at one level. */
export interface EntryLevel {
  entryNo: number;
  level: number;
  name: GameText;
  /** Description template with {1}, {2} … placeholders (game markup included). */
  desc: GameText;
  /** Display values for the placeholders (already in display units, e.g. "4" for 4 %). */
  descValues: string[];
  /** Direct attribute changes (sub-attributes without a buff). */
  attrs: ModAttr[];
  /** Buff with the behaviour (0 = none); see buff-effects.ts. */
  buffId: number;
  icon: string;
}

export interface Mod {
  code: string;
  name: GameText; // e.g. "Bullet Siphon <Violent>"; split with splitModName()
  slot: ModSlot;
  applyRange: number;
  /** Weapon mod family (genre_lib, 301 Burn … 312 Shrapnel), 0 for most armor mods. */
  genre: number;
  frame: number;
  frameName: GameText;
  icon: string;
  itemNo: number;
  mainEntry: number;
  /** Shiny version of this mod (same mod + shiny_buff_id), null if none. */
  shinyCode: string | null;
  shinyBuffId: number;
}

export interface ModLevel {
  level: number; // 1..17
  quality: number; // 1 common … 5 legendary
  /** Levels of the 4 sub-attributes (0 = locked). */
  subLevels: number[];
}

export interface ModData {
  /** Normal (non-shiny) mods; the shiny version is reached via shinyCode. */
  mods: Mod[];
  levels: ModLevel[];
  maxLevel: number;
  frames: Map<number, { name: GameText; subEntries: number[] }>;
  /** Display name of a character attribute (char_property_data attr_chs_name). */
  attrName(attr: string): GameText;
  entry(entryNo: number, level: number): EntryLevel | null;
  buff(buffId: number, level: number): EntryLevel | null;
}

const num = (v: Value | undefined, d = 0): number => (typeof v === "number" ? v : Number(v ?? d) || d);
const str = (v: Value | undefined): string => (v === null || v === undefined ? "" : String(v));

export async function loadMods(getTable: GetTable): Promise<ModData> {
  const [props, ranges, levelRows, frameRows, entries, buffLevels, affixes, charProps] = (await Promise.all(
    [
      "data/new_mod_property_data",
      "data/mod_apply_range_data",
      "data/new_mod_level_data",
      "data/new_mod_frame_lib_data",
      "data/mod_entry_data",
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

  const levels: ModLevel[] = Object.keys(levelRows)
    .map((k) => {
      const r = levelRows[k];
      return {
        level: Number(k),
        quality: num(r.mod_quality, 1),
        subLevels: [1, 2, 3, 4].map((i) => num(r[`frame_lv_${i}`])),
      };
    })
    .filter((l) => l.level > 0)
    .sort((a, b) => a.level - b.level);

  const frames = new Map<number, { name: GameText; subEntries: number[] }>();
  for (const k in frameRows) {
    const r = frameRows[k];
    frames.set(Number(k), {
      name: r.frame_name ?? "",
      subEntries: Array.isArray(r.sub_entry_item_no) ? (r.sub_entry_item_no as number[]) : [],
    });
  }

  const slotOf = (applyRange: number): ModSlot | null => {
    const r = ranges[String(applyRange)];
    if (num(r?.mod_type) === 1) return "weapon";
    const list = Array.isArray(r?.apply_list) ? (r.apply_list as number[]) : [];
    return list.length === 1 ? (ARMOR_SLOT[list[0]] ?? null) : null;
  };

  const mods: Mod[] = [];
  for (const code in props) {
    if (code === "0") continue; // "extra_map_shiny_to_base"
    const p = props[code];
    if (p.is_shiny_mod) continue;
    const applyRange = num(p.apply_range);
    const slot = slotOf(applyRange);
    if (!slot) continue;
    const shiny = str(p.shiny_replace_mod_code);
    const sp = shiny && shiny !== "0" ? props[shiny] : undefined;
    const frame = num(p.frame);
    mods.push({
      code,
      name: p.mod_name ?? code,
      slot,
      applyRange,
      genre: num(p.genre_lib),
      frame,
      frameName: frames.get(frame)?.name ?? "",
      icon: str(p.icon_path),
      itemNo: num(p.item_no),
      mainEntry: num(p.main_entry_no),
      shinyCode: sp ? shiny : null,
      shinyBuffId: sp ? num(sp.shiny_buff_id) : 0,
    });
  }
  mods.sort((a, b) => Number(a.code) - Number(b.code));

  const entry = (entryNo: number, level: number): EntryLevel | null => {
    const r = entries[`(${entryNo}, ${level})`];
    if (!r) return null;
    const affixList = Array.isArray(r.attr_no_list) ? (r.attr_no_list as string[]) : [];
    const values = Array.isArray(r.attr_value_list) ? (r.attr_value_list as number[]) : [];
    const attrs: ModAttr[] = affixList.map((affix, i) => {
      const a = affixes[affix];
      const attrId = str(a?.attr_id);
      const attr = attrById.get(attrId) ?? affix;
      return { affix, attr, attrId, bucket: bucketOf(attr), value: num(values[i]), percentOfBase: num(a?.type) === 2 };
    });
    const buffId = num(r.buff_id);
    const buff = buffId ? buffRow(buffId, level) : null;
    return {
      entryNo,
      level,
      name: r.name ?? "",
      desc: buff && !attrs.length ? buff.desc : (r.desc ?? ""),
      descValues: buff && !attrs.length ? buff.descValues : attrDescValues(attrs),
      attrs,
      buffId,
      icon: str(r.icon_path),
    };
  };

  const buffRow = (buffId: number, level: number): EntryLevel | null => {
    // the buff level of an entry is the entry level; single-level buffs only have level 1
    let r: Row | undefined;
    for (let l = level; l >= 1 && !r; l--) r = buffLevels[`(${buffId}, ${l})`];
    if (!r) return null;
    return {
      entryNo: 0,
      level,
      name: r.buff_name ?? "",
      desc: r.buff_desc ?? "",
      descValues: Array.isArray(r.desc_value) ? (r.desc_value as Value[]).map(str) : [],
      attrs: [],
      buffId,
      icon: str(r.icon_path),
    };
  };

  return {
    mods,
    levels,
    maxLevel: levels.length ? levels[levels.length - 1].level : 1,
    frames,
    attrName: (attr: string) => charProps[attr]?.attr_chs_name ?? attr,
    entry,
    buff: buffRow,
  };
}

/** Display values of direct attributes: rates in percent ("0.144" -> "14.4"). */
function attrDescValues(attrs: ModAttr[]): string[] {
  return attrs.map((a) => String(Math.round(a.value * 1000) / 10));
}

/** Level row of a mod level (clamped to 1..max). */
export function modLevel(data: ModData, level: number): ModLevel {
  return data.levels.find((l) => l.level === level) ?? data.levels[data.levels.length - 1];
}

/** Core effect level (1..5) of a mod level = mod quality of that level. */
export function coreLevelOf(data: ModData, level: number): number {
  return modLevel(data, level)?.quality ?? 1;
}

export interface ModDetails {
  mod: Mod;
  level: number;
  quality: number;
  /** The 4 sub-attributes (null = locked at this level). */
  subs: (EntryLevel | null)[];
  core: EntryLevel | null;
  /** Extra effect of the shiny version, null without shiny. */
  shiny: EntryLevel | null;
}

/** Sub-attributes, core effect and shiny effect of a mod at a mod level (1..17). */
export function modDetails(data: ModData, mod: Mod, level: number, shiny: boolean): ModDetails {
  const lv = modLevel(data, level);
  const frame = data.frames.get(mod.frame);
  const subs = (frame?.subEntries ?? []).map((e, i) => {
    const l = lv?.subLevels[i] ?? 0;
    return l > 0 ? data.entry(e, l) : null;
  });
  const coreLevel = lv?.quality ?? 1;
  return {
    mod,
    level: lv?.level ?? level,
    quality: coreLevel,
    subs,
    core: data.entry(mod.mainEntry, coreLevel),
    shiny: shiny && mod.shinyBuffId ? data.buff(mod.shinyBuffId, 1) : null,
  };
}

/** Split "Bullet Siphon <Violent>" into name and variant (frame) suffix. */
export function splitModName(s: string): { name: string; variant: string } {
  const m = /^(.*?)\s*[<＜]([^<>＜＞]*)[>＞]\s*$/.exec(s);
  return m ? { name: m[1], variant: m[2] } : { name: s, variant: "" };
}

/**
 * Fill a description template: "{1}" -> values[0], remove the game markup ("#7#…#7#",
 * colours, links). Missing values stay as "?".
 */
export function formatDesc(template: string, values: string[]): string {
  const filled = template.replace(/\{(\d+)\}/g, (_, i: string) => fmtValue(values[Number(i) - 1]));
  return cleanText(filled.replace(/#\d+#/g, "")).replace(/\s+/g, " ");
}

function fmtValue(v: string | undefined): string {
  if (v === undefined) return "?";
  const n = Number(v);
  if (!Number.isFinite(n) || v.trim() === "") return v;
  return String(Math.round(n * 100) / 100);
}

export interface BucketValue {
  bucket: Bucket;
  /** Attribute key; DMG bonuses against different enemy classes do not add up. */
  attr: string;
  value: number;
}

const ENEMY_CLASS_ATTR = /^(unit_prototype|species)_dam_add_rate_/;

/**
 * Sum attribute values per model bucket. DMG against enemy classes (normal, elite, boss,
 * Deviants, ...) is summed per class and only the highest class counts: one target
 * belongs to one class. Other "enemyDmg" values (typed in by the user) add to it.
 */
export function sumBuckets(values: BucketValue[]): Record<Exclude<Bucket, "other">, number> {
  const out = Object.fromEntries(MODEL_BUCKETS.map((b) => [b, 0])) as Record<Exclude<Bucket, "other">, number>;
  const enemy = new Map<string, number>();
  for (const v of values) {
    if (v.bucket === "other" || !Number.isFinite(v.value)) continue;
    if (v.bucket === "enemyDmg" && ENEMY_CLASS_ATTR.test(v.attr)) enemy.set(v.attr, (enemy.get(v.attr) ?? 0) + v.value);
    else out[v.bucket] += v.value;
  }
  if (enemy.size) out.enemyDmg += Math.max(...enemy.values());
  return out;
}
