/**
 * Hides (furs, skins and a few other materials) that the player puts into an armor part when
 * crafting it. The hide gives the part one effect; the effect depends on the slot of the part
 * (mask: damage, helmet: damage reduction, top and bottoms: temperature, shoes: movement,
 * gloves: yield). See docs/research.md, section "Hides".
 *
 * Table chain:
 *   forge_data[(item, method)]          -> item_no (the crafted armor item), cost_item_list: a number
 *                                          8000..8999 is a choice group ("identity"), not an item
 *   equip_data[item_no]                 -> equip_type (slot) and blueprint_no of the crafted part
 *   forge_choice_material_data[row]     -> identity, item_id (the hide), item_num, effect_type_list
 *                                          (4016 = buff, 4002 = durability), effect_params_list
 *                                          ([[buff id]]), effect_desc (title), describe (text with
 *                                          the real numbers), text_label ("DMG ↑"), icon
 *   item_data[item_id]                  -> name, quality, icon, sub_type (31 hide, 36 fabric, 42 item)
 *   buff/buff_data, buff_level_data     -> the effect tree (BuffEvaluator)
 *
 * Base stat bonus (HP and Psi Intensity of the part): the item texts say that a hide raises
 * the HP and the Psi Intensity of the crafted part by its quality ("Basic … fundamental boost",
 * "Lore-quality … Epic-level HP"). No client table has the numbers (checked: forge_choice_
 * material_data, forge_data, equip_data, equip_origin_data, affix_rand_*, global params, the
 * forge and equip helpers). HIDE_QUALITY_BONUS uses the values that players report (see
 * docs/research.md, "Hides"): an assumption, shown as such in the app.
 *
 * The identity 80XY is the group of slot X (1 helmet, 2 top, 3 bottoms, 4 shoes, 5 gloves,
 * 6 mask) for tier Y; the effect of a hide is the same for all tiers of a slot. The slot is
 * read from the crafted items, not from the number.
 */
import type { Value } from "./bindict";
import { type BuffEffect, BuffEvaluator, dedupeAlternatives } from "./buff-effects";
import type { ArmorSlot } from "./armor";
import { ARMOR_SLOT } from "./mods";
import type { GameText, GetTable } from "./weapons";

type Row = Record<string, Value>;
type Table = Record<string, Row>;

/** effect_type_list value of a buff effect. */
const EFFECT_BUFF = 4016;

/** Template of normal armor blueprints (equip_blueprint_data.blueprint_template_no). */
const NORMAL_TEMPLATE = 10;

/** The effect a hide gives an armor part of one slot. */
export interface HideEffect {
  slot: ArmorSlot;
  /** Name of the effect (effect_desc), e.g. "Weapon DMG". */
  title: GameText;
  /** Text with the real numbers (describe), e.g. "Weapon DMG +8% when Stamina is at least 120." */
  text: GameText;
  /** Short label of the game's list ("DMG ↑"). */
  label: GameText;
  /** Buff of the effect (0: no buff, e.g. durability). */
  buffId: number;
  icon: string;
  /** Pieces of the hide one part needs (lowest tier). */
  count: number;
  effect: BuffEffect;
}

export interface Hide {
  /** item_data key of the hide. */
  id: string;
  name: GameText;
  quality: number;
  /** item_data sub_type: 31 hide or fur, 36 fabric, 42 other item. */
  subType: number;
  /** Bonus on the base HP and Psi Intensity of the part (fraction, see hideStatBonus; assumption). */
  statBonus: number;
  icons: string[];
  /** The effect per slot (a hide can lack a slot). */
  effects: Partial<Record<ArmorSlot, HideEffect>>;
}

export interface HideData {
  hides: Hide[];
  byId: Map<string, Hide>;
}

export const EMPTY_HIDES: HideData = { hides: [], byId: new Map() };

/** item_data.sub_type of hides and furs: only these raise HP and Psi Intensity. */
export const HIDE_SUB_TYPE = 31;

/**
 * Bonus on the base HP and Psi Intensity of the part by the quality of the hide (fraction).
 * Assumption: players report Basic +15 %, Epic +30 %, Legendary +40 %; the value of quality 2
 * (Rare) is not reported and is set between (+20 %). Not in the client data.
 */
export const HIDE_QUALITY_BONUS: Record<number, number> = { 1: 0.15, 2: 0.2, 3: 0.3, 4: 0.4 };

/** Affixes the hide bonus raises: base HP (A0200) and Psi Intensity (D4100). */
export const HIDE_STAT_AFFIXES = ["A0200", "D4100"];

/** Bonus (fraction) of a hide on the base HP and Psi Intensity of its part. */
export const hideStatBonus = (h: { quality: number; subType: number }): number =>
  h.subType === HIDE_SUB_TYPE ? (HIDE_QUALITY_BONUS[h.quality] ?? 0) : 0;

const num = (v: Value | undefined, d = 0): number => (typeof v === "number" ? v : Number(v ?? d) || d);
const str = (v: Value | undefined): string => (v === null || v === undefined ? "" : String(v));

/** Slot of each choice group (identity) that normal armor parts use, from the crafted items. */
function groupSlots(forge: Table, equip: Table, blueprints: Table, groups: Set<number>): Map<number, ArmorSlot> {
  const votes = new Map<number, Map<ArmorSlot, number>>();
  for (const k in forge) {
    const r = forge[k];
    const cost = r?.cost_item_list;
    if (!Array.isArray(cost)) continue;
    const e = equip[str(r.item_no)];
    const slot = e && (ARMOR_SLOT[num(e.equip_type)] as ArmorSlot | undefined);
    if (!slot) continue;
    if (num(blueprints[str(e.blueprint_no)]?.blueprint_template_no) !== NORMAL_TEMPLATE) continue;
    for (const c of cost) {
      const id = num(c);
      if (!groups.has(id)) continue;
      let m = votes.get(id);
      if (!m) votes.set(id, (m = new Map()));
      m.set(slot, (m.get(slot) ?? 0) + 1);
    }
  }
  const out = new Map<number, ArmorSlot>();
  for (const [id, m] of votes) {
    const best = [...m.entries()].sort((a, b) => b[1] - a[1])[0];
    if (best) out.set(id, best[0]);
  }
  return out;
}

/** All hides with their effect per slot. Empty if the tables are missing. */
export async function loadHides(getTable: GetTable, ev: BuffEvaluator = new BuffEvaluator(getTable)): Promise<HideData> {
  const [choices, forge, equip, blueprints, items] = (await Promise.all(
    [
      "data/forge_choice_material_data",
      "data/forge_data",
      "data/equip_data",
      "data/equip_blueprint_data",
      "data/item_data",
    ].map((n) => getTable(n).catch(() => ({}))),
  )) as Table[];

  // choice groups that have effects (identity -> rows)
  const rowsOf = new Map<number, Row[]>();
  for (const k in choices) {
    const r = choices[k];
    if (!r || typeof r !== "object" || !("identity" in r)) continue; // "extra_info"
    const types = r.effect_type_list;
    if (!Array.isArray(types) || !types.length) continue;
    const id = num(r.identity);
    let l = rowsOf.get(id);
    if (!l) rowsOf.set(id, (l = []));
    l.push(r);
  }
  const slots = groupSlots(forge, equip, blueprints, new Set(rowsOf.keys()));

  const byId = new Map<string, Hide>();
  const pending: Promise<void>[] = [];
  // lowest groups first: the effect is the same for all tiers, the count of the first tier is kept
  for (const group of [...slots.keys()].sort((a, b) => a - b)) {
    const slot = slots.get(group)!;
    for (const r of rowsOf.get(group) ?? []) {
      const itemId = str(r.item_id);
      const item = items[itemId];
      if (!item) continue;
      let hide = byId.get(itemId);
      if (!hide) {
        hide = {
          id: itemId,
          name: item.name ?? itemId,
          quality: num(item.quality),
          subType: num(item.sub_type),
          statBonus: hideStatBonus({ quality: num(item.quality), subType: num(item.sub_type) }),
          icons: [str(item.icon), str(item.forge_icon)].filter(Boolean),
          effects: {},
        };
        byId.set(itemId, hide);
      }
      if (hide.effects[slot]) continue;
      const types = r.effect_type_list as Value[];
      const params = (r.effect_params_list as Value[][] | undefined) ?? [];
      const i = types.findIndex((t) => num(t) === EFFECT_BUFF);
      const buffId = i >= 0 ? num(params[i]?.[0]) : 0;
      const info: HideEffect = {
        slot,
        title: r.effect_desc ?? "",
        text: r.describe ?? "",
        label: r.text_label ?? "",
        buffId,
        icon: str(r.icon),
        count: num(r.item_num, 1),
        effect: { kind: "text", effects: [], unresolved: false },
      };
      hide.effects[slot] = info;
      if (buffId)
        pending.push(
          ev.evaluate(buffId, 1).then((e) => {
            // one effect per start path (e.g. two checkers for the same state): count it once
            const effects = dedupeAlternatives(e.effects);
            const auto = effects.some((x) => x.bucket !== "other" && x.target === "self");
            info.effect = { kind: auto ? "auto" : "text", effects, unresolved: e.unresolved };
          }),
        );
    }
  }
  await Promise.all(pending);
  const hides = [...byId.values()].filter((h) => Object.keys(h.effects).length > 0);
  hides.sort((a, b) => b.quality - a.quality || Number(a.id) - Number(b.id));
  return { hides, byId: new Map(hides.map((h) => [h.id, h])) };
}

