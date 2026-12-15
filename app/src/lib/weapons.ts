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
 *   gun_reload_formula_template_data[reload_loop_template_no] -> a, b, c of the reload time
 *   client: bullet_pattern_data        -> pellets per shot (shotguns)
 *   item_data[item]                    -> name, quality
 */
import type { Value } from "./bindict";
import { isCall } from "./bindict";
import { reloadTimeOf, type ReloadSpec } from "./damage";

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
  /** Fire rate of the weapon card (weapon_rpm_affix_value = 60 / (shotInterval + plugTime / shotsPerPlug)). */
  rpm: number;
  /**
   * The shot cycle (see damage.ts shotCycle and docs/research.md, "Shot cycle"): seconds between two
   * shots without a bolt pull (the fire mode's *_time_interval), seconds of a bolt pull or pump
   * (plug_time) and the shots per bolt pull (shoot_time_to_trigger_plug; 0: no bolt pull). Missing in
   * hand-made weapons: 60 / rpm, no bolt pull.
   */
  shotInterval?: number;
  plugTime?: number;
  shotsPerPlug?: number;
  magazine: number;
  /**
   * Seconds of a reload of an empty magazine without Reload Efficiency, as the game times it (see
   * reloadSpecOf); the table's reload_loop_time (the weapon card of the game) only without the template.
   */
  reloadSeconds: number;
  reloadStat: number;
  /** The parts of the reload (damage.ts reloadTimeOf); missing in hand-made weapons. */
  reload?: ReloadSpec | null;
  range: number;
  falloff: Falloff | null;
  pellets: number;
  trait: WeaponTrait | null;
  /**
   * Seconds to draw (equip_gun_time) and to put away (unequip_gun_time) the weapon in a switch
   * between weapons (hand_hold_utility: unequip of the old item, then equip of the new one; the
   * independent_* times, 1.2 × longer, are for a draw from empty hands).
   */
  equipTime: number;
  unequipTime: number;
  /** Seconds after a shot before the next action (shoot_back_swing_time), e.g. a switch. */
  recovery: number;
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

/** Stars and trait code per blueprint from gun_blueprint_attr_data (keys like "(13531101, 3)"). */
function readStars(bpAttr: Table): { starsOf: Map<string, WeaponStar[]>; traitOf: Map<string, string> } {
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
  return { starsOf, traitOf };
}

function traitOfCode(code: string | undefined, skills: Table): WeaponTrait | null {
  if (!code) return null;
  const skill = skills[code];
  return {
    code,
    name: (skill?.name ?? code) as GameText,
    buffId: num(skill?.buff_id),
    keywordStatus: num(skill?.keyword_status_id),
    keywordBuffId: num(skill?.keyword_buff_id),
  };
}

const ONE_STAR: WeaponStar = { star: 1, attackRatio: 1, critRate: 0, critDmg: 0, weakspotDmg: 0, calibrationSlots: 0 };

/** Tiers of a blueprint: items gun_item_no + tier - 1 with their damage (gun_preset_attack). */
function readTiers(bp: string, b: Row, equip: Table, origin: Table): WeaponTier[] {
  const firstItem = str(b.gun_item_no);
  const eq = equip[firstItem];
  if (!eq) return [];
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
  return tiers.sort((a, c) => a.tier - c.tier);
}

/**
 * The reload of a gun as the game times it (dcs_extend/component/shoot/SubCompGunParamsServer
 * _update_reload_loop_time): the loop is a·v² + b·v + c of the template
 * (gun_reload_formula_template_data[reload_loop_template_no]) with the reload speed v
 * (weapon_reload_speed = reload_loop_affix_value, SubCompGunAttr). The table's reload_loop_time is
 * what the weapon card of the game shows (GunCoreHelper.get_weapon_other_attr: front + loop + back);
 * it is used only when the template is missing.
 */
/**
 * The seconds between two shots of the default fire mode (default_shoot_mode: 1 single, 2 burst,
 * 3 auto; SubCompGunParamsServer.update_shoot_interval takes the interval of the mode in use).
 */
export function shotIntervalOf(g: Row): number {
  const mode = num(g.default_shoot_mode, 1);
  const field = mode === 3 ? "auto_time_interval" : mode === 2 ? "burst_time_interval" : "single_time_interval";
  return num(g[field]) || num(g.single_time_interval) || num(g.auto_time_interval);
}

export function reloadSpecOf(g: Row, templates: Table): ReloadSpec {
  const t = templates[str(g.reload_loop_template_no)];
  const v = num(g.reload_loop_affix_value);
  const formula =
    t && v > 0
      ? num(t.reload_loop_time_a) * v * v + num(t.reload_loop_time_b) * v + num(t.reload_loop_time_c)
      : 0;
  return {
    loop: formula > 0 ? formula : num(g.reload_loop_time),
    front: num(g.reload_front_swing_time),
    back: num(g.reload_back_swing_time),
    emptyRate: num(g.reload_time_rate_empty, 1) || 1,
    perRound: num(g.clip_reload_mode, 1) === 2,
  };
}

export async function loadWeapons(getTable: GetTable): Promise<Weapon[]> {
  const [blueprints, equip, origin, bpAttr, gunBase, items, prototypes, skills, patterns, templates] = (await Promise.all(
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
      "data/gun_reload_formula_template_data",
    ].map((n) => getTable(n).catch(() => ({}))),
  )) as Table[];

  const { starsOf, traitOf } = readStars(bpAttr);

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
    const tiers = readTiers(bp, b, equip, origin);
    if (!tiers.length) continue;

    const stars = (starsOf.get(bp) ?? []).sort((a, c) => a.star - c.star);
    const pattern = patterns[str(g.bullet_pattern_no)];
    const trait = traitOfCode(traitOf.get(bp), skills);
    const magazine = num(g.weapon_magazine_size_affix_value);
    const reload = reloadSpecOf(g, templates);
    const shotInterval = shotIntervalOf(g);
    const shotsPerPlug = Math.max(0, Math.round(num(g.shoot_time_to_trigger_plug)));
    const plugTime = shotsPerPlug > 0 ? Math.max(0, num(g.plug_time)) : 0;

    weapons.push({
      id: bp,
      name: item.name ?? firstItem,
      kind: g.gun_kind_name ?? "",
      weaponType: num(prototypes[str(b.prototype_no)]?.weapon_type),
      quality: num(item.quality),
      gunNo,
      tiers,
      stars: stars.length ? stars : [ONE_STAR],
      rpm: num(g.weapon_rpm_affix_value) || Math.round(60 / num(g.auto_time_interval, 1)),
      ...(shotInterval > 0 ? { shotInterval, plugTime, shotsPerPlug: plugTime > 0 ? shotsPerPlug : 0 } : {}),
      magazine,
      reloadSeconds: reloadTimeOf(reload, 0, magazine),
      reloadStat: num(g.reload_loop_affix_value),
      reload,
      range: num(g.weapon_range_affix_value),
      falloff: falloffOf(g),
      pellets: Math.max(1, num(pattern?.bullet_num, 1)),
      trait,
      equipTime: num(g.equip_gun_time, 0.5),
      unequipTime: num(g.unequip_gun_time, 0.2),
      recovery: num(g.shoot_back_swing_time),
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

// ---------------------------------------------------------------- melee weapons

/**
 * A melee weapon (see docs/research.md, "Melee weapons"). Same blueprint tables as the guns
 * (blueprint_template_no 10, weapon_type 9), but no gun_base_params_data record:
 *   equip_origin_data[origin]          -> gun_preset_attack (damage of this tier),
 *                                        melee_attack_speed / melee_attack_range (texts)
 *   close_weapon_data[item]            -> close_weapon_type (index of the skill rates)
 *   melee_skill_rate_index_data[(type, step)] -> skill_rate of the attacks: atk_01 … atk_05
 *                                        (light combo), atk_h (heavy), atk_d (dash)
 *   item_data[item].posture -> equip_posture_data: change_take_out_time / change_take_in_time
 *                                        (draw / put away in a switch)
 */
export interface MeleeWeapon {
  id: string;
  name: GameText;
  /** Prototype name, e.g. "Melee - Heavy Weapon". */
  kind: GameText;
  weaponType: number;
  quality: number;
  tiers: WeaponTier[];
  stars: WeaponStar[];
  trait: WeaponTrait | null;
  /** close_weapon_type (1 … 6). */
  closeType: number;
  /** Damage factor of a heavy attack (atk_h). */
  heavyRate: number;
  /** Damage factors of the light combo (atk_01 …). */
  comboRates: number[];
  /** Attack speed and reach as game texts ("Slow", "Far"). */
  speed: GameText;
  reach: GameText;
  /** Seconds to draw and to put away the weapon in a switch. */
  equipTime: number;
  unequipTime: number;
}

/** Melee weapons (blueprints without a gun record, weapon_type 9). Test items are left out. */
export async function loadMeleeWeapons(getTable: GetTable): Promise<MeleeWeapon[]> {
  const [blueprints, equip, origin, bpAttr, gunBase, items, prototypes, skills, close, rates, postures] =
    (await Promise.all(
      [
        "data/gun_blueprint_data",
        "data/equip_data",
        "data/equip_origin_data",
        "data/gun_blueprint_attr_data",
        "data/gun_base_params_data",
        "data/item_data",
        "data/weapon_prototype_data",
        "data/passive_skill_data",
        "data/close_weapon_data",
        "data/melee_skill_rate_index_data",
        "data/equip_posture_data",
      ].map((n) => getTable(n).catch(() => ({}))),
    )) as Table[];
  const { starsOf, traitOf } = readStars(bpAttr);
  // skill rates by close_weapon_type: "(4, 'atk_h')"
  const rateOf = new Map<number, Record<string, number>>();
  for (const key in rates) {
    const m = /^\((\d+), '([^']+)'\)$/.exec(key);
    if (!m) continue;
    const type = Number(m[1]);
    let r = rateOf.get(type);
    if (!r) rateOf.set(type, (r = {}));
    r[m[2]] = num(rates[key].skill_rate, 1);
  }
  const out: MeleeWeapon[] = [];
  for (const bp in blueprints) {
    const b = blueprints[bp];
    if (num(b.blueprint_template_no) !== 10) continue;
    const proto = prototypes[str(b.prototype_no)];
    if (num(proto?.weapon_type) !== 9) continue;
    const firstItem = str(b.gun_item_no);
    const eq = equip[firstItem];
    const item = items[firstItem];
    if (!eq || !item?.name || gunBase[str(eq.gun_no)]) continue;
    // test items: no craftable tiers, or "测试" (test) in the name
    if (!Array.isArray(b.corr_forge_lv) || rawText(item.name).includes("测试")) continue;
    const tiers = readTiers(bp, b, equip, origin);
    if (!tiers.length) continue;
    const closeType = num(close[firstItem]?.close_weapon_type);
    const r = rateOf.get(closeType) ?? {};
    const combo = Object.keys(r)
      .filter((k) => /^atk_0\d$/.test(k))
      .sort()
      .map((k) => r[k]);
    const posture = postures[str(item.posture)];
    const o = origin[str(eq.equip_origin_id)];
    out.push({
      id: bp,
      name: item.name,
      kind: proto?.prototype_name ?? "",
      weaponType: 9,
      quality: num(item.quality),
      tiers,
      stars: (starsOf.get(bp) ?? []).sort((a, c) => a.star - c.star),
      trait: traitOfCode(traitOf.get(bp), skills),
      closeType,
      heavyRate: r.atk_h ?? 1,
      comboRates: combo.length ? combo : [1],
      speed: o?.melee_attack_speed ?? "",
      reach: o?.melee_attack_range ?? "",
      equipTime: num(posture?.change_take_out_time, 0.5),
      unequipTime: num(posture?.change_take_in_time, 0.3),
    });
    if (!out[out.length - 1].stars.length) out[out.length - 1].stars = [ONE_STAR];
  }
  const byName = new Map<string, MeleeWeapon>();
  for (const w of out) {
    const key = rawText(w.name);
    const prev = byName.get(key);
    if (!prev || w.tiers.length > prev.tiers.length || (w.tiers.length === prev.tiers.length && w.id < prev.id))
      byName.set(key, w);
  }
  return [...byName.values()];
}
