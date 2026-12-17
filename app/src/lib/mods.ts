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
import { ANY_TARGET, classSuffix, speciesSuffix, targetAttr, TARGET_STATUSES, type TargetKind, type TargetStatus } from "./target";
import { cleanText } from "./text";
import type { GameText, GetTable } from "./weapons";

type Row = Record<string, Value>;
type Table = Record<string, Row>;

/**
 * Keywords (weapon traits and their status effects, see keywords.ts). The ids follow the
 * attribute suffixes of the game: shrap, proj, scorch, surge, vortex, blast, mark, armed, draw.
 */
export type KeywordId =
  | "shrapnel"
  | "bounce"
  | "burn"
  | "surge"
  | "vortex"
  | "bomber"
  | "bullseye"
  | "fortress"
  | "fastGunner";

export const KEYWORD_IDS: KeywordId[] = [
  "shrapnel",
  "bounce",
  "burn",
  "surge",
  "vortex",
  "bomber",
  "bullseye",
  "fortress",
  "fastGunner",
];

/**
 * Keyword attributes (fractions unless noted): dmg = keyword DMG bonus, chance = trigger chance
 * bonus (relative to the weapon's chance), critRate / critDmg / weakspotDmg of keyword hits,
 * base = added to the base multiplier (absolute, e.g. 0.12 → 0.15), stacks = max stacks
 * (absolute), duration, frequency (tick rate), critEnable (1 = the keyword can crit),
 * count = triggers per proc (absolute).
 */
export type KeywordStat =
  | "dmg"
  | "chance"
  | "critRate"
  | "critDmg"
  | "weakspotDmg"
  | "base"
  | "stacks"
  | "duration"
  | "frequency"
  | "critEnable"
  | "count";

export const KEYWORD_STATS: KeywordStat[] = [
  "dmg",
  "chance",
  "critRate",
  "critDmg",
  "weakspotDmg",
  "base",
  "stacks",
  "duration",
  "frequency",
  "critEnable",
  "count",
];

/** Keyword bucket, e.g. "kw.burn.dmg"; "kw.all.*" counts for every keyword. */
export type KeywordBucket = `kw.${KeywordId | "all"}.${KeywordStat}`;

/** Buckets that apply to the whole damage model (not to one keyword). */
export type GeneralBucket =
  | "weaponDmg"
  | "critRate"
  | "critDmg"
  | "weakspotDmg"
  | "enemyDmg"
  | "vulnerability"
  /** "Attack +x %" (D0101): multiplies the weapon damage per bullet. */
  | "attackPct"
  | "fireRate"
  | "magazinePct"
  /**
   * Reload Efficiency (weapon_reload_time_reduce, Q24): one sum of all sources; the reload time
   * is divided by (1 + sum), see damage.ts reloadTime.
   */
  | "reloadEff"
  /**
   * Bolt speed (weapon_plug_speed_add_rate, Q22): the bolt pull or pump takes plugTime × (1 − sum);
   * Post-Fire Delay (weapon_shootbackswing_plug_time_reduce, Q23): a shot with a bolt pull after it
   * waits interval × (1 − sum). Only weapons with a bolt pull (see damage.ts shotCycle).
   */
  | "plugSpeed"
  | "postFireReduce"
  /** Psi Intensity, flat (D4100) and percent (D4101): the base of status damage. */
  | "psiIntensity"
  | "psiPct"
  /** Status DMG (E43): all status keywords (Burn, Power Surge, Frost Vortex, Unstable Bomber). */
  | "statusDmg"
  /** Elemental DMG per element (E32 Blaze, E33 Frost, E34 Shock, E38 Blast). */
  | "blazeDmg"
  | "frostDmg"
  | "shockDmg"
  | "blastDmg"
  /** Final DMG (final_dam_add_rate, E98): a factor of its own in the formula. */
  | "finalDmg";

/**
 * DMG against a target with a status (debuff_type_dam_add_rate_<status>, F71–F76; "all":
 * F11, any status). Counts only while the target has the status (see target.ts).
 */
export type StatusBucket = `vs.${TargetStatus | "all"}`;

export const STATUS_BUCKETS: StatusBucket[] = [...TARGET_STATUSES, "all" as const].map(
  (s) => `vs.${s}` as StatusBucket,
);

/** Stats of a hit that a status of the target raises (debuff_type_<stat>_add_rate_<status>). */
export type StatusStat = "critRate" | "critDmg" | "weakspotDmg";
export const STATUS_STATS: StatusStat[] = ["critRate", "critDmg", "weakspotDmg"];

/**
 * Crit rate, crit DMG and weakspot DMG against a target with a status
 * (debuff_type_crit_rate_add_rate_<status>, …_crit_dam_…, …_weak_dam_…; "all": any status). Like
 * "vs.<status>" they count only while the target has the status: in the simulation at the moment
 * of each hit, in the average model with the status's share of time.
 */
export type StatusStatBucket = `vs.${TargetStatus | "all"}.${StatusStat}`;

export const STATUS_STAT_BUCKETS: StatusStatBucket[] = [...TARGET_STATUSES, "all" as const].flatMap((s) =>
  STATUS_STATS.map((x) => `vs.${s}.${x}` as StatusStatBucket),
);

/** Status and stat of a status stat bucket ("vs.mark.critRate"), null for other buckets. */
export function parseStatusStatBucket(b: Bucket): { status: TargetStatus | "all"; stat: StatusStat } | null {
  const m = /^vs\.(\w+)\.(critRate|critDmg|weakspotDmg)$/.exec(b);
  return m ? { status: m[1] as TargetStatus | "all", stat: m[2] as StatusStat } : null;
}

/** The status that a bucket depends on ("vs.mark", "vs.mark.critRate" → "mark"), null for others. */
export function statusOfBucket(b: Bucket): TargetStatus | "all" | null {
  return parseStatusBucket(b) ?? parseStatusStatBucket(b)?.status ?? null;
}

/** The values of the status stat buckets (vs.<status>.<stat>) by status and stat; zeros left out. */
export function statusStatsOf(
  value: (b: StatusStatBucket) => number,
): Partial<Record<TargetStatus | "all", Partial<Record<StatusStat, number>>>> {
  const out: Partial<Record<TargetStatus | "all", Partial<Record<StatusStat, number>>>> = {};
  for (const b of STATUS_STAT_BUCKETS) {
    const v = value(b);
    if (!v) continue;
    const { status, stat } = parseStatusStatBucket(b)!;
    (out[status] ??= {})[stat] = v;
  }
  return out;
}

/** Status of a status bucket ("vs.burn" -> "burn"), null for other buckets. */
export function parseStatusBucket(b: Bucket): TargetStatus | "all" | null {
  const m = /^vs\.(\w+)$/.exec(b);
  return m ? (m[1] as TargetStatus | "all") : null;
}

/** Damage model buckets of the calculator; "other" = attribute the model does not use. */
export type Bucket = GeneralBucket | KeywordBucket | StatusBucket | StatusStatBucket | "other";
export type ModelBucket = Exclude<Bucket, "other">;

export const GENERAL_BUCKETS: GeneralBucket[] = [
  "weaponDmg",
  "critRate",
  "critDmg",
  "weakspotDmg",
  "enemyDmg",
  "vulnerability",
  "attackPct",
  "fireRate",
  "magazinePct",
  "reloadEff",
  "plugSpeed",
  "postFireReduce",
  "psiIntensity",
  "psiPct",
  "statusDmg",
  "blazeDmg",
  "frostDmg",
  "shockDmg",
  "blastDmg",
  "finalDmg",
];

export const keywordBucket = (id: KeywordId | "all", stat: KeywordStat): KeywordBucket => `kw.${id}.${stat}`;

/** All model buckets: the general ones, the status buckets, then the keyword buckets. */
export const MODEL_BUCKETS: ModelBucket[] = [
  ...GENERAL_BUCKETS,
  ...STATUS_BUCKETS,
  ...STATUS_STAT_BUCKETS,
  ...([...KEYWORD_IDS, "all"] as const).flatMap((id) => KEYWORD_STATS.map((s) => keywordBucket(id, s))),
];

/** Parse a keyword bucket ("kw.burn.dmg"), null for other buckets. */
export function parseKeywordBucket(b: Bucket): { id: KeywordId | "all"; stat: KeywordStat } | null {
  const m = /^kw\.(\w+)\.(\w+)$/.exec(b);
  return m ? { id: m[1] as KeywordId | "all", stat: m[2] as KeywordStat } : null;
}

/** Buckets with absolute values (shown as numbers, not percent). */
export function isAbsoluteBucket(b: Bucket): boolean {
  if (b === "psiIntensity") return true;
  const k = parseKeywordBucket(b);
  return !!k && (k.stat === "stacks" || k.stat === "count" || k.stat === "critEnable");
}

const BUCKET_BY_ATTR: Record<string, Bucket> = {
  attack_type_dam_add_rate_remote: "weaponDmg", // E42 Weapon DMG
  crit_rate: "critRate", // E01
  attack_type_crit_rate_add_rate_remote: "critRate", // E146 weapon crit rate
  crit_dam_rate: "critDmg", // E02
  attack_type_crit_dam_add_rate_remote: "critDmg", // E151 weapon crit DMG
  weak_dam_rate: "weakspotDmg", // E03
  hurt_deepen_rate: "vulnerability", // set by The Bull's Eye on the target
  weapon_rpm_add_rate: "fireRate", // Q09
  weapon_reload_time_reduce: "reloadEff", // Q24 Reload Efficiency
  weapon_plug_speed_add_rate: "plugSpeed", // Q22 bolt speed
  weapon_shootbackswing_plug_time_reduce: "postFireReduce", // Q23 Post-Fire Delay
  skill_power: "psiIntensity", // D41 (flat; percent affixes go to psiPct)
  attack_type_dam_add_rate_dot: "statusDmg", // E43
  element_type_dam_add_rate_fire: "blazeDmg", // E32
  element_type_dam_add_rate_ice: "frostDmg", // E33
  element_type_dam_add_rate_lightning: "shockDmg", // E34
  element_type_dam_add_rate_explode: "blastDmg", // E38
  keyword_trap_num_vortex: "kw.vortex.stacks", // L141 max number of Frost Vortex
  final_dam_add_rate: "finalDmg", // E98
};

/** debuff_type_dam_add_rate_<suffix> → status of the target. */
const STATUS_BY_SUFFIX: Record<string, TargetStatus | "all"> = {
  scorch: "burn",
  surge: "surge",
  vortex: "vortex",
  mark: "mark",
  frozen: "frozen",
  bleeding: "tearer",
  all: "all",
};

/** Attribute suffix → keyword ("all" counts for every keyword). */
const KEYWORD_SUFFIX: Record<string, KeywordId | "all"> = {
  shrap: "shrapnel",
  proj: "bounce",
  scorch: "burn",
  surge: "surge",
  vortex: "vortex",
  blast: "bomber",
  mark: "bullseye",
  armed: "fortress",
  draw: "fastGunner",
  quick_draw: "fastGunner",
  all: "all",
};

/** Attribute prefix → keyword stat. */
const KEYWORD_PREFIX: [RegExp, KeywordStat][] = [
  [/^keyword_proc_dam_add_rate_(\w+)$/, "dmg"],
  [/^keyword_proc_chance_add_rate_(\w+)$/, "chance"],
  [/^keyword_proc_crit_rate_add_rate_(\w+)$/, "critRate"],
  [/^keyword_proc_crit_dam_add_rate_(\w+)$/, "critDmg"],
  [/^keyword_proc_weak_dam_add_rate_(\w+)$/, "weakspotDmg"],
  [/^keyword_proc_crit_enable_(\w+)$/, "critEnable"],
  [/^keyword_proc_time_(\w+)$/, "count"],
  [/^(?:skill_dam_base_dam|dot_dam_base_dam|keyword_base_multiplier)_(\w+)$/, "base"],
  [/^tag_buff_layers_(\w+)$/, "stacks"],
  [/^tag_(?:de)?buff_time_extend_add_rate_(\w+)$/, "duration"],
  [/^dot_dam_frequency_add_rate_(\w+)$/, "frequency"],
];

/**
 * Bucket of a character attribute (char_property_data key). DMG against an enemy class
 * (E99 elite, E100 boss, E101 normal, E102 leader; E54–E61: Metas, Deviants, ...) goes to
 * "enemyDmg"; crit rate / crit DMG against a species (E80–E95) to "critRate" / "critDmg";
 * DMG against a target with a status (F71–F76, F11) to "vs.<status>". These count only
 * against a fitting target (sumBuckets, target.ts countsAgainst); crit rate, crit DMG and weakspot DMG
 * against a status to "vs.<status>.<stat>" (only while the target has it).
 * Keyword attributes (keyword_proc_dam_add_rate_scorch, skill_dam_base_dam_shrap, ...) go to
 * the keyword buckets "kw.<keyword>.<stat>".
 */
export function bucketOf(attr: string): Bucket {
  const b = BUCKET_BY_ATTR[attr];
  if (b) return b;
  if (/^unit_prototype_dam_add_rate_/.test(attr) || /^species_dam_add_rate_/.test(attr)) return "enemyDmg";
  if (/^species_type_crit_rate_add_rate_/.test(attr)) return "critRate";
  if (/^species_type_crit_dam_add_rate_/.test(attr)) return "critDmg";
  const st = /^debuff_type_dam_add_rate_(\w+)$/.exec(attr);
  if (st && STATUS_BY_SUFFIX[st[1]]) return `vs.${STATUS_BY_SUFFIX[st[1]]}`;
  // against targets with a status (The Bull's Eye mark, Burn, ...): only while the target has it
  const ss = /^debuff_type_(crit_rate|crit_dam|weak_dam)_add_rate_(\w+)$/.exec(attr);
  if (ss && STATUS_BY_SUFFIX[ss[2]]) {
    const stat = ss[1] === "crit_rate" ? "critRate" : ss[1] === "crit_dam" ? "critDmg" : "weakspotDmg";
    return `vs.${STATUS_BY_SUFFIX[ss[2]]}.${stat}`;
  }
  for (const [re, stat] of KEYWORD_PREFIX) {
    const m = re.exec(attr);
    const id = m ? KEYWORD_SUFFIX[m[1]] : undefined;
    if (id) return keywordBucket(id, stat);
  }
  return "other";
}

/**
 * Bucket of a value in percent of the base value (affix type 2, attribute changes with
 * value_type 2): "Attack +x %", "Magazine Capacity +x %", "Psi Intensity +x %".
 */
export function bucketOfBase(attr: string): Bucket {
  switch (attr) {
    case "attack":
      return "attackPct";
    case "weapon_magazine_size":
      return "magazinePct";
    case "skill_power":
      return "psiPct";
    default:
      return "other";
  }
}

/** Equipment slot of a mod. */
export type ModSlot = "weapon" | "helmet" | "mask" | "top" | "gloves" | "bottoms" | "shoes";
export const MOD_SLOTS: ModSlot[] = ["weapon", "helmet", "mask", "top", "gloves", "bottoms", "shoes"];

/** mod_apply_range_data.apply_list item types of armor (21 helmet … 27 mask). */
export const ARMOR_SLOT: Record<number, ModSlot> = { 21: "helmet", 22: "top", 23: "bottoms", 24: "shoes", 25: "gloves", 27: "mask" };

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

  return {
    mods,
    levels,
    maxLevel: levels.length ? levels[levels.length - 1].level : 1,
    frames,
    ...modLookups({ entries, buffLevels, affixes, charProps }),
  };
}

/** The tables behind the lookups of ModData (attrName, entry, buff). */
export interface ModLookupTables {
  /** mod_entry_data */
  entries: Table;
  /** buff_level_data (the rows of the mods' buffs are enough) */
  buffLevels: Table;
  /** affix_prototype_data */
  affixes: Table;
  /** char_property_data */
  charProps: Table;
}

/**
 * The lookups of ModData on their tables. The precomputed game context of the calculator keeps the
 * tables (buff_level_data cut to the buffs it reaches) and makes them again with this function.
 */
export function modLookups(t: ModLookupTables): Pick<ModData, "attrName" | "entry" | "buff"> {
  const { entries, buffLevels, affixes, charProps } = t;
  const attrById = new Map<string, string>();
  for (const k in charProps) {
    const id = str(charProps[k]?.attr_id);
    if (id) attrById.set(id, k);
  }

  const entry = (entryNo: number, level: number): EntryLevel | null => {
    const r = entries[`(${entryNo}, ${level})`];
    if (!r) return null;
    const affixList = Array.isArray(r.attr_no_list) ? (r.attr_no_list as string[]) : [];
    const values = Array.isArray(r.attr_value_list) ? (r.attr_value_list as number[]) : [];
    const attrs: ModAttr[] = affixList.map((affix, i) => {
      const a = affixes[affix];
      const attrId = str(a?.attr_id);
      const attr = attrById.get(attrId) ?? affix;
      const percentOfBase = num(a?.type) === 2;
      const bucket = percentOfBase ? bucketOfBase(attr) : bucketOf(attr);
      return { affix, attr, attrId, bucket, value: num(values[i]), percentOfBase };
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
 * Fill a description template: "{1}" -> values[0], remove the game markup (see cleanText). Missing values stay as "?".
 */
export function formatDesc(template: string, values: string[]): string {
  const filled = template.replace(/\{(\d+)\}/g, (_, i: string) => fmtValue(values[Number(i) - 1]));
  return cleanText(filled);
}

function fmtValue(v: string | undefined): string {
  if (v === undefined) return "?";
  const n = Number(v);
  if (!Number.isFinite(n) || v.trim() === "") return v;
  return String(Math.round(n * 100) / 100);
}

/** Sums per model bucket (fractions; absolute for isAbsoluteBucket). */
export type BucketTotals = Record<ModelBucket, number>;

export const emptyTotals = (): BucketTotals =>
  Object.fromEntries(MODEL_BUCKETS.map((b) => [b, 0])) as BucketTotals;

/** Add totals (e.g. mods + armor + manual bonuses). */
export function addTotals(...list: BucketTotals[]): BucketTotals {
  const out = emptyTotals();
  for (const t of list) for (const b of MODEL_BUCKETS) out[b] += t[b] ?? 0;
  return out;
}

export interface BucketValue {
  bucket: Bucket;
  /** Attribute key; DMG bonuses against different enemy classes do not add up. */
  attr: string;
  value: number;
}

/**
 * Sum attribute values per model bucket for a target. DMG against an enemy class and a
 * species counts when it matches the target (class and species add up, as in the formula);
 * crit bonuses against a species only for that species. With the class or the species not
 * set ("any"), the highest bonus of that family counts; with both not set, the highest bonus
 * of all classes and species counts (the rule of older versions: one target is one class).
 * Other "enemyDmg" values (typed in by the user: "DMG vs this target") add to it.
 */
export function sumBuckets(values: BucketValue[], target: TargetKind = ANY_TARGET): BucketTotals {
  const out = emptyTotals();
  const cls = new Map<string, number>();
  const spc = new Map<string, number>();
  const sp = speciesSuffix(target);
  for (const v of values) {
    if (v.bucket === "other" || !Number.isFinite(v.value)) continue;
    const a = targetAttr(v.attr);
    if (a && v.bucket === "enemyDmg" && (a.family === "class" || a.family === "species")) {
      const m = a.family === "class" ? cls : spc;
      m.set(a.key, (m.get(a.key) ?? 0) + v.value);
    } else if (a?.family === "speciesCrit") {
      if (a.key === sp) out[v.bucket] += v.value;
    } else out[v.bucket] += v.value;
  }
  const max = (m: Map<string, number>) => (m.size ? Math.max(...m.values()) : 0);
  if (target.enemyClass === "any" && target.species === "any") {
    // older versions: one value of all classes and species
    if (cls.size || spc.size) out.enemyDmg += Math.max(...cls.values(), ...spc.values());
  } else {
    const c = classSuffix(target);
    out.enemyDmg += target.enemyClass === "any" ? max(cls) : (cls.get(c!) ?? 0);
    out.enemyDmg += target.species === "any" ? max(spc) : sp ? (spc.get(sp) ?? 0) : 0;
  }
  return out;
}
