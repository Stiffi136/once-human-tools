/**
 * Ammunition of the guns (see docs/research.md, section "Ammunition").
 *
 * A gun has an ammo slot (accessory slot 8, GunSlotType BULLET). Its accessory is fixed (the
 * slot's default, `not_removable`); the player chooses the bullet item that it loads. The bullet's
 * accessory gives affixes (attributes of the gun while it is in hand) and a passive buff.
 *
 * Table chain (game_common/guncore/GunAccessoryHelper.get_use_bullet_item_lst,
 * dcs_extend/component/shoot/SubCompGunAccessoryServer._get_single_accessory_relate_affix):
 *   weapon_accessory_data[gun_no]                     -> accessory_seq_no
 *   gun_accessory_slot_params_data[(seq, 8)]          -> slot_default_accessory_no, accessory_res_map_no
 *   gun_accessory_bullet_params_data[(res, accessory)] -> use_bullet_no (the caliber: "ar_ammo_pack")
 *   gun_accessory_bullet_map_data[use_bullet_no]      -> item_no_lst (the bullets it can load)
 *   gun_accessory_item_to_accessory_map_ex_data[(item, accessory)], else
 *   gun_accessory_item_to_accessory_map_data[item]    -> accessory_no of the bullet
 *   gun_accessory_base_params_data[accessory_no]      -> affix_name
 *   gun_accessory_attr_data[affix_name]               -> affix_list [[affix, value]], passive_buff_id
 *   affix_prototype_data[affix]                       -> attr_id, type (2: a share of the base value)
 *   item_data[item]                                   -> name, quality, icon, short_desc
 *
 * The server adds the affixes of the slot to the gun's attributes (`_add_accessory_affix_imp`,
 * source: the gun's item id) and casts the passive buff (level 1) while the gun is the gun in hand
 * (`on_shoot_gun_add` / `on_shoot_gun_remove`). The Attack affix D0101 is attribute D01 `attack` of
 * type 2 with the effect range "all": a rate change of the player's attribute (source GUN_ACCESSORY, not
 * an equipment source), so it adds up with every other Attack % (attackPct: style, mods, sets, cradle,
 * food); the sum multiplies the weapon's own Attack with its calibration roll (calibration.ts
 * weaponAttackOf). The weapon card instead shows × (1 + bullet) on its DMG. The
 * Psi Intensity affix D4101 (D41 `skill_power`, type 2) adds up with the Psi Intensity % (psiPct).
 */
import type { Value } from "./bindict";
import { ammoSlotOf, caliberItems } from "./ammo-chain";
import { type AttrEffect, type BuffEffect, BuffEvaluator, dedupeAlternatives } from "./buff-effects";
import { bucketOf, bucketOfBase, type Bucket, type BucketValue } from "./mods";
import type { GameText, GetTable, Weapon } from "./weapons";

type Row = Record<string, Value>;
type Table = Record<string, Row>;

const num = (v: Value | undefined, d = 0): number => (typeof v === "number" ? v : Number(v ?? d) || d);
const str = (v: Value | undefined): string => (v === null || v === undefined ? "" : String(v));
const list = (v: Value | undefined): Value[] => (Array.isArray(v) ? (v as Value[]) : []);

/** The tables of the ammunition (the snapshot keeps them: they are literal keys here). */
export const AMMO_TABLES = [
  "data/weapon_accessory_data",
  "data/gun_accessory_slot_params_data",
  "data/gun_accessory_bullet_params_data",
  "data/gun_accessory_bullet_map_data",
  "data/gun_accessory_item_to_accessory_map_data",
  "data/gun_accessory_item_to_accessory_map_ex_data",
  "data/gun_accessory_base_params_data",
  "data/gun_accessory_attr_data",
] as const;

/** One affix of a bullet (an attribute of the gun while it is in hand). */
export interface AmmoAffix {
  /** affix_prototype_data key ("D0101"). */
  affix: string;
  /** Character attribute (char_property_data key: "attack", "skill_power"). */
  attr: string;
  /** Bucket of the damage model ("other": not in the model, e.g. structure attack). */
  bucket: Bucket;
  value: number;
  /** affix_prototype_data affix_name ("Attack Bonus"). */
  name: GameText;
}

/** A bullet item that a caliber can load. */
export interface AmmoItem {
  /** Item number (item_data key). */
  id: string;
  name: GameText;
  icon: string;
  /** item_data quality (0 common … 4 legendary). */
  quality: number;
  /** item_data short_desc ("For Rifles, Light Machine Guns, and SMGs. …"). */
  desc: GameText;
  /**
   * Kind of the bullet: the affix_name of its accessory ("810_ammo_new_lv2" is the AP ammo of every
   * caliber). Another gun keeps the same kind when its caliber has it.
   */
  kind: string;
  affixes: AmmoAffix[];
  /** passive_buff_id of the accessory (0 = none) with its text and effects. */
  buffId: number;
  buffText: GameText;
  descValues: string[];
  effect: BuffEffect;
}

/** The ammunition of the guns. */
export interface AmmoData {
  /** Bullets per caliber (use_bullet_no), best first (see sortAmmo). */
  calibers: Map<string, AmmoItem[]>;
  /** Caliber per gun_no (Weapon.gunNo). */
  gunCaliber: Map<string, string>;
  /** All bullets by item number. */
  byId: Map<string, AmmoItem>;
  /** Display name of a character attribute (char_property_data attr_chs_name). */
  attrName(attr: string): GameText;
}

/** The sum of the affixes in the damage model (Attack % and Psi Intensity % …). */
const modelValue = (a: AmmoItem): number =>
  a.affixes.reduce((s, x) => s + (x.bucket !== "other" ? x.value : 0), 0);

/**
 * Best first: the higher quality, then the higher sum of the affixes in the model, then the order of
 * the game's list (AP before Demolition: the same values, AP also hits shields harder).
 */
function sortAmmo(items: AmmoItem[]): AmmoItem[] {
  return items
    .map((a, i) => ({ a, i }))
    .sort((x, y) => y.a.quality - x.a.quality || modelValue(y.a) - modelValue(x.a) || x.i - y.i)
    .map((x) => x.a);
}

/** A static effect of the passive buff on the player counts (no condition, no duration). */
export const ammoEffectInModel = (e: AttrEffect): boolean =>
  e.bucket !== "other" &&
  e.target === "self" &&
  !e.conditions.length &&
  !e.duration &&
  !e.perStack &&
  !e.unavailable;

export async function loadAmmo(getTable: GetTable, ev: BuffEvaluator = new BuffEvaluator(getTable)): Promise<AmmoData> {
  const [weaponAcc, slots, bulletParams, bulletMap, itemAcc, itemAccEx, accBase, accAttr, items, affixes, charProps, buffLevels] =
    (await Promise.all(
      [...AMMO_TABLES, "data/item_data", "data/affix_prototype_data", "data/char_property_data", "data/buff_level_data"].map((n) =>
        getTable(n).catch(() => ({})),
      ),
    )) as Table[];
  const attrById = new Map<string, string>();
  for (const k in charProps) {
    const id = str(charProps[k]?.attr_id);
    if (id) attrById.set(id, k);
  }

  const byKey = new Map<string, AmmoItem>();
  const pending: Promise<void>[] = [];
  /** The bullet `item` in the slot with the accessory `acc` (null: no such item). */
  const bulletOf = (item: string, acc: string): AmmoItem | null => {
    const key = `${item}|${acc}`;
    const known = byKey.get(key);
    if (known) return known;
    const it = items[item];
    if (!it || item === "0") return null;
    const accNo = str(itemAccEx[`(${item}, '${acc}')`]?.accessory_no) || str(itemAcc[item]?.accessory_no);
    const affixName = str(accBase[accNo]?.affix_name);
    const attr = accAttr[affixName];
    const out: AmmoAffix[] = [];
    for (const pair of list(attr?.affix_list)) {
      const [affix, value] = list(pair);
      if (typeof affix !== "string" || !affix) continue; // a text row of the old ammo
      const p = affixes[affix];
      const a = attrById.get(str(p?.attr_id)) ?? affix;
      out.push({
        affix,
        attr: a,
        bucket: num(p?.type) === 2 ? bucketOfBase(a) : bucketOf(a),
        value: num(value),
        name: p?.affix_name ?? affix,
      });
    }
    const buffId = num(attr?.passive_buff_id);
    const r = buffId ? buffLevels[`(${buffId}, 1)`] : undefined;
    const bullet: AmmoItem = {
      id: item,
      name: it.name ?? item,
      icon: str(it.icon),
      quality: num(it.quality),
      desc: it.short_desc ?? "",
      kind: affixName || accNo || item,
      affixes: out,
      buffId,
      buffText: r?.buff_desc ?? "",
      descValues: list(r?.desc_value).map(str),
      effect: { kind: "text", effects: [], unresolved: false },
    };
    if (buffId)
      pending.push(
        ev
          .evaluate(buffId, 1)
          .then((x) => {
            const effects = dedupeAlternatives(x.effects);
            bullet.effect = { kind: effects.some(ammoEffectInModel) ? "auto" : "text", effects, unresolved: x.unresolved };
          })
          .catch(() => undefined),
      );
    byKey.set(key, bullet);
    return bullet;
  };

  const calibers = new Map<string, AmmoItem[]>();
  const gunCaliber = new Map<string, string>();
  const accOf = new Map<string, string>();
  const chain = { weaponAccessories: weaponAcc, accessorySlots: slots, bulletParams, bulletMap };
  for (const gunNo in weaponAcc) {
    const slot = ammoSlotOf(chain, gunNo);
    if (!slot) continue; // melee weapons and other items have no ammo slot
    const { caliber, accessory: acc } = slot;
    // one list per caliber and slot accessory (the same caliber with another accessory: its own key)
    const key = !accOf.has(caliber) || accOf.get(caliber) === acc ? caliber : `${caliber}|${acc}`;
    if (!calibers.has(key)) {
      const found = caliberItems(chain, caliber)
        .map((x) => bulletOf(x, acc))
        .filter((x): x is AmmoItem => !!x);
      calibers.set(key, found);
      accOf.set(key, acc);
    }
    gunCaliber.set(gunNo, key);
  }
  await Promise.all(pending);
  for (const [k, v] of calibers) calibers.set(k, sortAmmo(v));
  const byId = new Map<string, AmmoItem>();
  for (const v of calibers.values()) for (const a of v) if (!byId.has(a.id)) byId.set(a.id, a);
  return { calibers, gunCaliber, byId, attrName: (attr: string) => charProps[attr]?.attr_chs_name ?? attr };
}

/** The bullets that a gun can load, best first (empty: no ammo slot, e.g. a melee weapon). */
export const ammoFor = (data: AmmoData | null | undefined, w: Pick<Weapon, "gunNo"> | null | undefined): AmmoItem[] =>
  (data && w ? data.calibers.get(data.gunCaliber.get(w.gunNo) ?? "") : undefined) ?? [];

// ---------------------------------------------------------------- state

/**
 * The ammunition of a gun in a build (the main weapon: `BuildData.ammo`, the secondary weapon:
 * `loadout.secondary.ammo`). It belongs to the build only (the inventory keeps no ammunition).
 */
export interface AmmoState {
  /** Item number of the bullet, "" = the best bullet of the gun's caliber (the default). */
  item: string;
}

export const defaultAmmoState = (): AmmoState => ({ item: "" });

/** Restore the ammunition (missing in builds of older versions: the best one). */
export function restoreAmmoState(raw: unknown): AmmoState {
  const out = defaultAmmoState();
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const item = (raw as Record<string, unknown>).item;
    if (typeof item === "string") out.item = item;
  }
  return out;
}

/**
 * The bullet of a gun for a state: the chosen one when the caliber has it; a bullet of another
 * caliber (the weapon changed): the same kind, else the best one of at most its quality; "" or an
 * unknown item: the best one. Null: the gun has no ammunition.
 */
export function ammoOf(data: AmmoData | null | undefined, state: AmmoState | undefined, w: Pick<Weapon, "gunNo"> | null | undefined): AmmoItem | null {
  const options = ammoFor(data, w);
  if (!options.length) return null;
  const id = state?.item ?? "";
  if (!id) return options[0];
  const exact = options.find((a) => a.id === id);
  if (exact) return exact;
  const other = data?.byId.get(id);
  if (!other) return options[0];
  return options.find((a) => a.kind === other.kind) ?? options.find((a) => a.quality <= other.quality) ?? options[0];
}

// ---------------------------------------------------------------- calculation

/** An effect of the bullet's passive buff. */
export interface AmmoEffectInstance {
  effect: AttrEffect;
  /** Counted (a static bucket effect on the player); else text only. */
  inModel: boolean;
}

/** The numbers of the ammunition of a gun. */
export interface AmmoResult {
  item: AmmoItem | null;
  /** The bullets of the gun's caliber, best first. */
  options: AmmoItem[];
  /** The item is the best of the caliber (the default). */
  best: boolean;
  /** Bucket values: the affixes and the static effects of the passive buff. */
  bonuses: BucketValue[];
  effects: AmmoEffectInstance[];
}

export function ammoResult(
  data: AmmoData | null | undefined,
  state: AmmoState | undefined,
  w: Pick<Weapon, "gunNo"> | null | undefined,
): AmmoResult {
  const options = ammoFor(data, w);
  const item = ammoOf(data, state, w);
  const out: AmmoResult = { item, options, best: !!item && item === options[0], bonuses: [], effects: [] };
  if (!item) return out;
  for (const a of item.affixes)
    if (a.bucket !== "other") out.bonuses.push({ bucket: a.bucket, attr: `ammo:${a.attr}`, value: a.value });
  for (const effect of item.effect.effects) {
    const inModel = ammoEffectInModel(effect);
    out.effects.push({ effect, inModel });
    if (inModel) out.bonuses.push({ bucket: effect.bucket, attr: effect.attr, value: effect.value });
  }
  return out;
}

/** A gun with its ammunition: the bucket values carried along. */
export type AmmoWeapon = Weapon & {
  /** Bucket values of the bullet (they count only for this gun; computeBuild adds them). */
  ammoBonuses?: BucketValue[];
  /** Item number of the bullet. */
  ammoItem?: string;
};

/** The gun with the bullet of the state (the weapon itself without data or without an ammo slot). */
export function ammoWeapon(w: Weapon, data: AmmoData | null | undefined, state: AmmoState | undefined): Weapon {
  if (!data) return w;
  const r = ammoResult(data, state, w);
  if (!r.item) return w;
  return { ...w, ammoBonuses: r.bonuses, ammoItem: r.item.id } as AmmoWeapon;
}

/** Bucket values of the ammunition of a gun (none for a plain weapon). */
export const ammoBonusesOf = (w: Weapon): BucketValue[] => (w as AmmoWeapon).ammoBonuses ?? [];

/**
 * The game data with the build's ammunition in its guns (the main weapon and the secondary weapon):
 * the evaluation, the simulation and the optimizer read the guns from `weapons`.
 */
export function withAmmo<G extends { weapons: Map<string, Weapon>; ammo?: { data: AmmoData } | null }>(
  g: G,
  b: { weaponId: string | null; ammo?: AmmoState; loadout?: { secondary: { weaponId: string | null; ammo?: AmmoState } } },
): G {
  const data = g.ammo?.data;
  if (!data) return g;
  const weapons = new Map(g.weapons);
  const sec = b.loadout?.secondary;
  // the secondary first: the main weapon wins when both are the same gun
  for (const [id, state] of [
    [sec?.weaponId, sec?.ammo],
    [b.weaponId, b.ammo],
  ] as const) {
    const w = id ? g.weapons.get(id) : undefined;
    if (w) weapons.set(w.id, ammoWeapon(w, data, state));
  }
  return { ...g, weapons };
}
