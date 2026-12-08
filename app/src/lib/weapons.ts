/**
 * Ranged weapons from the game tables.
 *
 * Table chain (see docs/research.md):
 *   gun_blueprint_data[blueprint]      -> gun_item_no, prototype_no, corr_forge_lv (craftable tiers),
 *                                        blueprint_template_no (10 = normal blueprint)
 *   equip_data[item]                   -> blueprint_no, art_lv (= tier), gun_no, equip_origin_id
 *   equip_origin_data[origin]          -> gun_preset_attack (damage of this tier)
 *   gun_blueprint_attr_data[(bp, star)]-> crit rate/DMG, weakspot DMG, preset_attack_radio, trait
 *   passive_skill_data[trait]          -> name, buff_id, keyword_status_id, keyword_buff_id
 *   gun_base_params_data[gun_no]       -> fire rate, magazine, reload, range, falloff, pellets pattern
 *   client: bullet_pattern_data        -> pellets per shot (shotguns)
 *   item_data[item]                    -> name, quality
 */
import type { Value } from "./bindict";
import { isCall } from "./bindict";

type Row = Record<string, Value>;
type Table = Record<string, Row>;
export type GetTable = (name: string) => Promise<Value>;

/** Text that the UI translates (lan_translate call) or plain text. */
export type GameText = Value;

export interface WeaponTier {
  tier: number; // 1..5 (art_lv)
  itemId: string;
  attack: number; // damage per bullet/pellet at star 1
}

export interface WeaponStar {
  star: number; // 1..6
  attackRatio: number; // damage multiplier of this star (1.0 .. 1.25)
  critRate: number; // 0.05 = 5 %
  critDmg: number;
  weakspotDmg: number;
  calibrationSlots: number;
}

export interface Falloff {
  fullRange: number; // m: full damage up to this distance
  minRange: number; // m: minimum damage from this distance
  minFactor: number; // damage factor at minRange and beyond
}

export interface Weapon {
  id: string; // blueprint number
  name: GameText;
  kind: GameText; // e.g. "Assault Rifle"
  weaponType: number;
  quality: number; // 1 uncommon, 2 rare, 3 epic, 4 legendary
  gunNo: string;
  tiers: WeaponTier[];
  stars: WeaponStar[];
  rpm: number;
  magazine: number;
  reloadSeconds: number;
  reloadStat: number;
  range: number;
  falloff: Falloff | null;
  pellets: number;
  trait: WeaponTrait | null;
}

/** Weapon trait (passive_skill_data[fixed_skill_code]) and its keyword. */
export interface WeaponTrait {
  code: string;
  name: GameText;
  /** Trait buff (behaviour and description), 0 if unknown. */
  buffId: number;
  /** keyword_status_id: 301 Burn … 312 Shrapnel (= mod genre_lib); 0 = no keyword. */
  keywordStatus: number;
  /** keyword_buff_id, e.g. 110200000 (Burn); 0 = no keyword. */
  keywordBuffId: number;
}

const num = (v: Value | undefined, d = 0): number => (typeof v === "number" ? v : d);
const str = (v: Value | undefined): string => (v === null || v === undefined ? "" : String(v));

/** Plain text of a game text without translation (for sorting and tests). */
export function rawText(v: GameText): string {
  if (isCall(v)) {
    const s = (v.args?.[0] as Value[] | undefined)?.[0];
    return typeof s === "string" ? s.split("_$S@")[0] : "";
  }
  return typeof v === "string" ? v : "";
}

function falloffOf(g: Row): Falloff | null {
  const a = g.dis_damage_value1 as number[] | undefined;
  const b = g.dis_damage_value2 as number[] | undefined;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length < 2 || b.length < 2) return null;
  return { fullRange: a[0], minRange: b[0], minFactor: b[1] };
}

export async function loadWeapons(getTable: GetTable): Promise<Weapon[]> {
  const [blueprints, equip, origin, bpAttr, gunBase, items, prototypes, skills, patterns] = (await Promise.all(
    [
      "data/gun_blueprint_data",
      "data/equip_data",
      "data/equip_origin_data",
      "data/gun_blueprint_attr_data",
      "data/gun_base_params_data",
      "data/item_data",
      "data/weapon_prototype_data",
      "data/passive_skill_data",
      "client/bullet_pattern_data",
    ].map((n) => getTable(n).catch(() => ({}))),
  )) as Table[];

  // stars per blueprint: keys like "(13531101, 3)"
  const starsOf = new Map<string, WeaponStar[]>();
  const traitOf = new Map<string, string>();
  for (const key in bpAttr) {
    const m = /^\((\d+), (\d+)\)$/.exec(key);
    if (!m) continue;
    const r = bpAttr[key];
    const attrs: Record<string, number> = {};
    for (let i = 1; i <= 4; i++) {
      const n = str(r[`base_attr_name${i}`]);
      if (n) attrs[n] = num(r[`base_attr_val${i}`]);
    }
    let list = starsOf.get(m[1]);
    if (!list) starsOf.set(m[1], (list = []));
    list.push({
      star: Number(m[2]),
      attackRatio: num(r.preset_attack_radio, 1),
      critRate: attrs.E0100 ?? 0,
      critDmg: attrs.E0200 ?? 0,
      weakspotDmg: attrs.E0300 ?? 0,
      calibrationSlots: num(r.perk_slot_calibration_max),
    });
    if (r.fixed_skill_code) traitOf.set(m[1], str(r.fixed_skill_code));
  }

  const weapons: Weapon[] = [];
  for (const bp in blueprints) {
    const b = blueprints[bp];
    // 10 = the normal blueprint; 20/30/40 are variants of the same weapon (events, special modes)
    if (num(b.blueprint_template_no) !== 10) continue;
    const firstItem = str(b.gun_item_no);
    const eq = equip[firstItem];
    const item = items[firstItem];
    if (!eq || !item) continue;
    const gunNo = str(eq.gun_no);
    const g = gunBase[gunNo];
    if (!g) continue; // melee weapons and special items have no gun record

    // tier items have consecutive numbers: the blueprint's item is its first tier
    const firstTier = num(eq.art_lv, 1);
    const forgeTiers = Array.isArray(b.corr_forge_lv) ? (b.corr_forge_lv as number[]) : [firstTier];
    const tiers: WeaponTier[] = [];
    for (const tier of forgeTiers) {
      if (tier < 1 || tier > 5) continue;
      const id = String(Number(firstItem) - firstTier + tier);
      const e = equip[id];
      if (!e || str(e.blueprint_no) !== bp || num(e.art_lv) !== tier) continue;
      const attack = num(origin[str(e.equip_origin_id)]?.gun_preset_attack);
      if (attack) tiers.push({ tier, itemId: id, attack });
    }
    if (!tiers.length) continue;
    tiers.sort((a, c) => a.tier - c.tier);

    const stars = (starsOf.get(bp) ?? []).sort((a, c) => a.star - c.star);
    const pattern = patterns[str(g.bullet_pattern_no)];
    const traitCode = traitOf.get(bp);
    const skill = traitCode ? skills[traitCode] : undefined;
    const trait: WeaponTrait | null = traitCode
      ? {
          code: traitCode,
          name: (skill?.name ?? traitCode) as GameText,
          buffId: num(skill?.buff_id),
          keywordStatus: num(skill?.keyword_status_id),
          keywordBuffId: num(skill?.keyword_buff_id),
        }
      : null;

    weapons.push({
      id: bp,
      name: item.name ?? firstItem,
      kind: g.gun_kind_name ?? "",
      weaponType: num(prototypes[str(b.prototype_no)]?.weapon_type),
      quality: num(item.quality),
      gunNo,
      tiers,
      stars: stars.length
        ? stars
        : [{ star: 1, attackRatio: 1, critRate: 0, critDmg: 0, weakspotDmg: 0, calibrationSlots: 0 }],
      rpm: num(g.weapon_rpm_affix_value) || Math.round(60 / num(g.auto_time_interval, 1)),
      magazine: num(g.weapon_magazine_size_affix_value),
      reloadSeconds: num(g.reload_loop_time),
      reloadStat: num(g.reload_loop_affix_value),
      range: num(g.weapon_range_affix_value),
      falloff: falloffOf(g),
      pellets: Math.max(1, num(pattern?.bullet_num, 1)),
      trait,
    });
  }
  // a few weapons have two normal blueprints: keep the one with more tiers
  const byName = new Map<string, Weapon>();
  for (const w of weapons) {
    const key = rawText(w.name);
    const prev = byName.get(key);
    if (!prev || w.tiers.length > prev.tiers.length || (w.tiers.length === prev.tiers.length && w.id < prev.id)) {
      byName.set(key, w);
    }
  }
  return [...byName.values()];
}

/** Remove the game's text markup, e.g. "#t(武器)SN700" -> "SN700" or "#[k=b7]5 minutes#[k]". */
export function cleanText(s: string): string {
  return s
    .replace(/#t\([^)]*\)/g, "")
    .replace(/#\[[^\]]*\]/g, "")
    .replace(/#c[0-9a-fA-F]{6,8}/g, "")
    .replace(/#[lnr]/g, "")
    .trim();
}
