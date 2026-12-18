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
 * Base stat bonus (HP and Psi Intensity of the part): a hide raises both by a factor that depends
 * on the quality of the hide. The numbers are in the global parameters game_common/data/global_params_data
 * (global-params.ts: a bindict table from game version 2491297, a plain Python module before):
 * craft_make_basic_attribute_hp_bonus_<q> and craft_make_basic_attribute_chaogan_bonus_<q>
 * (q = item_data.quality 1..4; value 0.16 / 0.25 / 0.33 / 0.40). Without the parameters (an old
 * cache, or the module could not be read) HIDE_QUALITY_BONUS_FALLBACK is used and shown as an
 * assumption (`HideData.bonusAssumed`). See docs/research.md, "Hides".
 *
 * The identity 80XY is the group of slot X (1 helmet, 2 top, 3 bottoms, 4 shoes, 5 gloves,
 * 6 mask) for tier Y; the effect of a hide is the same for all tiers of a slot. The slot is
 * read from the crafted items, not from the number.
 */
import type { Value } from "./bindict";
import { type BuffEffect, BuffEvaluator, dedupeAlternatives } from "./buff-effects";
import type { ArmorSlot } from "./armor";
import { ARMOR_SLOT } from "./mods";
import { HIDE_SET_MASTER_BUFF } from "./buff-sources";
import type { GameText, GetTable } from "./weapons";
import { loadGlobalParams, type GlobalParamRows } from "./global-params";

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
  /** Hide family of the effect buff (buff_sub_tags 201..208 = deer, wolf, rabbit, sheep, bear, crocodile, fox, cow); 0 = none. */
  tag?: number;
}

export interface Hide {
  /** item_data key of the hide. */
  id: string;
  name: GameText;
  quality: number;
  /** item_data sub_type: 31 hide or fur, 36 fabric, 42 other item. */
  subType: number;
  /** Bonus on the base HP and Psi Intensity of the part (fraction, see hideStatBonus). */
  statBonus: number;
  icons: string[];
  /** The effect per slot (a hide can lack a slot). */
  effects: Partial<Record<ArmorSlot, HideEffect>>;
}

export interface HideData {
  hides: Hide[];
  byId: Map<string, Hide>;
  /** The stat bonus per quality is the fallback (the game module is missing), not from the game data. */
  bonusAssumed?: boolean;
  /** Set bonuses of the hide families (see HideSet); absent in hand-made data. */
  sets?: HideSet[];
}

export const EMPTY_HIDES: HideData = { hides: [], byId: new Map(), sets: [] };

/** Buff that counts the hides of a character and casts the set buffs (logic tree buff_414000000_1). */
export { HIDE_SET_MASTER_BUFF };

/** A rule of the master buff: `need` hides with the family `tag` cast the buff `buffId`. */
export interface HideSetRule {
  tag: number;
  need: number;
  buffId: number;
  level: number;
}

/** The set bonus of a hide family: the buff that is active with `need` or more hides of the family. */
export interface HideSet extends HideSetRule {
  /** Name of the family ("Rabbit Selectable Material") and of the bonus ("Soaring Leap"). */
  family: GameText;
  name: GameText;
  /** Text with the numbers (buff_desc). */
  text: GameText;
  effect: BuffEffect;
}

/**
 * The rules of the master buff. Its tree has a checker per family on the stacks of the buff sub tag
 * ("buff_sub_tag_type_checker", op 0 = at least `check_num`; op 3 = fewer, which removes the buff)
 * whose trigger casts the set buff (NodeCastBuffToTarget).
 */
export function hideSetRules(tree: unknown): HideSetRule[] {
  type Node = {
    effect_params?: { type?: string; params?: Record<string, unknown> };
    event_action?: Record<string, number[]>;
  };
  const nodes = ((tree as { node_list?: Record<string, Node> } | null)?.node_list ?? {}) as Record<string, Node>;
  const out: HideSetRule[] = [];
  for (const k in nodes) {
    const p = nodes[k].effect_params;
    if (p?.type !== "NodeChecker") continue;
    const checkers = (p.params?.trigger_checker as { type?: string; params?: Record<string, unknown> }[]) ?? [];
    const c = checkers.find((x) => x.type === "buff_sub_tag_type_checker" && Number(x.params?.op) === 0);
    if (!c) continue;
    for (const next of nodes[k].event_action?.trigger ?? []) {
      const n = nodes[String(next)]?.effect_params;
      if (n?.type !== "NodeCastBuffToTarget") continue;
      out.push({
        tag: Number(c.params?.check_buff_tag),
        need: Number(c.params?.check_num),
        buffId: Number(n.params?.buff_id),
        level: Number(n.params?.buff_lv) || 1,
      });
    }
  }
  return out.sort((a, b) => a.tag - b.tag);
}

/** Hides per family tag over the effects of the parts: `tags` = the family of each worn hide (0 = none). */
export function countHideFamilies(tags: number[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const t of tags) if (t > 0) out.set(t, (out.get(t) ?? 0) + 1);
  return out;
}

/** item_data.sub_type of hides and furs: only these raise HP and Psi Intensity. */
export const HIDE_SUB_TYPE = 31;

/**
 * Fallback only (the global parameters are not in the cache): the bonus that players reported
 * before the numbers were read from the game data (Basic +15 %, Epic +30 %, Legendary +40 %;
 * Rare guessed). The game has 16 / 25 / 33 / 40 %.
 */
export const HIDE_QUALITY_BONUS_FALLBACK: Record<number, number> = { 1: 0.15, 2: 0.2, 3: 0.3, 4: 0.4 };

/** Affixes the hide bonus raises: base HP (A0200) and Psi Intensity (D4100). */
export const HIDE_STAT_AFFIXES = ["A0200", "D4100"];

/** Global parameters (game_common/data/global_params_data) with the hide bonus per quality. */
const PARAM_HP = /^craft_make_basic_attribute_hp_bonus_(\d+)$/;
const PARAM_PSI = /^craft_make_basic_attribute_chaogan_bonus_(\d+)$/;

/**
 * Bonus per quality from the global parameters (`{<param>: {value}}`, loadGlobalParams), or null
 * if the parameters are not there. HP and Psi Intensity have separate parameters; the app uses
 * one factor for both, so a quality where they differ takes the HP value and is listed in
 * `split` (they are equal in the game data; a test checks it).
 */
export function hideBonusFromParams(
  data: GlobalParamRows | null | undefined,
): { bonus: Record<number, number>; split: number[] } | null {
  if (!data || typeof data !== "object") return null;
  const hp: Record<number, number> = {};
  const psi: Record<number, number> = {};
  for (const k in data) {
    const value = data[k]?.value;
    if (typeof value !== "number") continue;
    const h = PARAM_HP.exec(k);
    if (h) hp[Number(h[1])] = value;
    const p = PARAM_PSI.exec(k);
    if (p) psi[Number(p[1])] = value;
  }
  const qualities = Object.keys(hp).map(Number);
  if (!qualities.length) return null;
  const split = qualities.filter((q) => psi[q] !== undefined && psi[q] !== hp[q]);
  return { bonus: hp, split };
}

/** Bonus (fraction) of a hide on the base HP and Psi Intensity of its part; `bonus`: per quality. */
export const hideStatBonus = (
  h: { quality: number; subType: number },
  bonus: Record<number, number> = HIDE_QUALITY_BONUS_FALLBACK,
): number => (h.subType === HIDE_SUB_TYPE ? (bonus[h.quality] ?? 0) : 0);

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
  const [[choices, forge, equip, blueprints, items, masterTree, buffLevels, subTags], params] = await Promise.all([
    Promise.all(
      [
      "data/forge_choice_material_data",
      "data/forge_data",
      "data/equip_data",
      "data/equip_blueprint_data",
      "data/item_data",
      `tree/buff_${HIDE_SET_MASTER_BUFF}_1`,
      "data/buff_level_data",
      "data/buff_sub_tag_data",
      ].map((n) => getTable(n).catch(() => ({}))),
    ) as Promise<Table[]>,
    loadGlobalParams(getTable),
  ]);
  const rules = hideSetRules(masterTree);
  const ruleTags = new Set(rules.map((r) => r.tag));
  // the hide bonus from the game data; the fallback (assumption) only if the module is missing
  const fromGame = hideBonusFromParams(params?.rows);
  const bonus = fromGame?.bonus ?? HIDE_QUALITY_BONUS_FALLBACK;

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
          statBonus: hideStatBonus({ quality: num(item.quality), subType: num(item.sub_type) }, bonus),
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
          Promise.all([ev.evaluate(buffId, 1), ev.infoOf(buffId, 1)]).then(([e, buff]) => {
            const tags = ((buff?.buff_params as { buff_sub_tags?: number[] } | undefined)?.buff_sub_tags ?? []) as number[];
            info.tag = tags.find((t) => ruleTags.has(Number(t))) ?? 0;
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
  const sets = await Promise.all(
    rules.map(async (r): Promise<HideSet> => {
      const level = buffLevels[`(${r.buffId}, ${r.level})`] ?? buffLevels[`(${r.buffId}, 1)`];
      return {
        ...r,
        family: (subTags[String(r.tag)]?.tag_name ?? "") as GameText,
        name: (level?.buff_name ?? "") as GameText,
        text: (level?.buff_desc ?? "") as GameText,
        effect: await ev.evaluate(r.buffId, r.level).then((e) => ({ ...e, effects: dedupeAlternatives(e.effects) })),
      };
    }),
  );
  return { hides, byId: new Map(hides.map((h) => [h.id, h])), bonusAssumed: !fromGame, sets };
}

