/**
 * The caliber of a gun and the bullets it can load: the table chain of the ammo slot
 * (game_common/guncore/GunAccessoryHelper.get_use_bullet_item_lst). Pure and without other
 * imports, so that the icon names (icons.ts) and the ammunition (ammo.ts) share it.
 */
import type { Value } from "./bindict";

type Table = Record<string, Record<string, Value>>;

/** Accessory slot of the ammunition (GunSlotType BULLET). */
export const AMMO_SLOT = 8;

export interface AmmoChainTables {
  /** weapon_accessory_data: gun_no -> accessory_seq_no. */
  weaponAccessories?: Table;
  /** gun_accessory_slot_params_data: (seq, slot) -> slot_default_accessory_no, accessory_res_map_no. */
  accessorySlots?: Table;
  /** gun_accessory_bullet_params_data: (res, accessory) -> use_bullet_no. */
  bulletParams?: Table;
  /** gun_accessory_bullet_map_data: use_bullet_no -> item_no_lst. */
  bulletMap?: Table;
}

const str = (v: Value | undefined): string => (v === null || v === undefined ? "" : String(v));

/** The ammo slot of a gun: its fixed accessory and its caliber (use_bullet_no); null: none. */
export function ammoSlotOf(t: AmmoChainTables, gunNo: string): { accessory: string; caliber: string } | null {
  const seq = str(t.weaponAccessories?.[gunNo]?.accessory_seq_no);
  const slot = seq ? t.accessorySlots?.[`(${seq}, ${AMMO_SLOT})`] : undefined;
  const accessory = str(slot?.slot_default_accessory_no);
  if (!accessory) return null; // melee weapons and other items have no ammo slot
  const res = str(slot?.accessory_res_map_no) || gunNo;
  const caliber = str(t.bulletParams?.[`(${res}, '${accessory}')`]?.use_bullet_no);
  return caliber ? { accessory, caliber } : null;
}

/** The bullet items of a caliber in the game's order (item numbers, 0 left out). */
export function caliberItems(t: AmmoChainTables, caliber: string): string[] {
  const list = t.bulletMap?.[caliber]?.item_no_lst;
  return (Array.isArray(list) ? (list as Value[]) : []).map(str).filter((x) => x && x !== "0");
}
