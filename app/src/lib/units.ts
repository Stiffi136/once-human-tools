/**
 * Units that a player's item creates (an ice cube, a bait, a light): their name, HP, life time and
 * the number that can exist at once.
 *
 * Table chain (see docs/research.md, "Melee kill trigger"):
 *   item_behavior_data[item]                -> behavior_name ("throw_iceblock")
 *   tree/behavior_player_<behavior>_<part>  -> node NodeSummon*: summon_data with combat_prototype_no
 *                                              (the unit), combat_unit_no, duration (life time in
 *                                              seconds), max_summon and limit_max_num (the cap)
 *   combat_prototype_data[prototype]        -> name, unit_prototype (4: destructible object)
 *   combat_inherit_property_data[unit_no]   -> max_hp: an expression ("2.5*skill_power": 2.5 × the
 *                                              Psi Intensity of the owner)
 */
import type { Value } from "./bindict";
import type { GameText, GetTable } from "./weapons";

type Row = Record<string, Value>;
type Table = Record<string, Row>;

/** The logic trees of the items that the player throws (cache keys "tree/behavior_player_throw_…"). */
export const THROW_TREE_PREFIX = "tree/behavior_player_throw_";

const num = (v: Value | undefined, d = 0): number => (typeof v === "number" ? v : Number(v ?? d) || d);
const str = (v: Value | undefined): string => (v === null || v === undefined ? "" : String(v));
const obj = (v: Value | undefined): Row => (v && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {});

/** A unit that an item creates. */
export interface SummonedUnit {
  /** combat_prototype_data key ("700011"). */
  id: string;
  name: GameText;
  /** combat_unit_no: the row of combat_inherit_property_data. */
  unitNo: string;
  /** The item that creates it (lowest item number) and its name and icon. */
  itemId: string;
  itemName: GameText;
  icon: string;
  /** Name of the logic tree with the summon node ("behavior_player_throw_iceblock_throw"). */
  tree: string;
  /** HP per point of the owner's Psi Intensity (max_hp "<factor>*skill_power"), null: another HP rule. */
  hpPsiFactor: number | null;
  /** Life time in seconds (0: no limit). */
  lifetime: number;
  /** The most that exist at once (limit_max_num); null: no limit. */
  maxCount: number | null;
}

const HP_RULE = /^\s*(\d+(?:\.\d+)?)\s*\*\s*skill_power\s*$/;

const tableOf = (getTable: GetTable, key: string): Promise<Table> =>
  getTable(key).then(
    (t) => (t && typeof t === "object" ? (t as Table) : {}),
    () => ({}) as Table,
  );

/** The units of the throw trees, one per combat prototype that an item with a name creates. */
export async function loadSummonedUnits(getTable: GetTable, treeKeys: string[]): Promise<SummonedUnit[]> {
  const [behaviors, items, protos, inherit] = await Promise.all([
    tableOf(getTable, "data/item_behavior_data"),
    tableOf(getTable, "data/item_data"),
    tableOf(getTable, "data/combat_prototype_data"),
    tableOf(getTable, "data/combat_inherit_property_data"),
  ]);
  // behavior name -> items (lowest number first)
  const byBehavior = new Map<string, string[]>();
  for (const id of Object.keys(behaviors).sort((a, b) => Number(a) - Number(b))) {
    const b = str(behaviors[id]?.behavior_name);
    if (b) byBehavior.set(b, [...(byBehavior.get(b) ?? []), id]);
  }
  const out = new Map<string, SummonedUnit>();
  for (const key of [...treeKeys].sort()) {
    const tree = key.slice("tree/".length);
    // the behavior of the tree: the longest behavior name that starts the tree name ("throw_bait01", not "throw_bait")
    const rest = tree.replace(/^behavior_player_/, "");
    const behavior = [...byBehavior.keys()]
      .filter((b) => rest.startsWith(b + "_"))
      .sort((a, b) => b.length - a.length)[0];
    const itemId = behavior ? byBehavior.get(behavior)!.find((id) => items[id]?.name) : undefined;
    if (!itemId) continue;
    const nodes = obj(obj(await getTable(key).catch(() => null))?.node_list);
    for (const n of Object.keys(nodes).sort((a, b) => Number(a) - Number(b))) {
      const params = obj(obj(obj(nodes[n]).effect_params).params);
      const sd = obj(params.summon_data);
      const id = str(sd.combat_prototype_no);
      if (!id || !protos[id] || out.has(id)) continue;
      const unitNo = str(sd.combat_unit_no);
      const rule = HP_RULE.exec(str(inherit[unitNo]?.max_hp));
      out.set(id, {
        id,
        name: protos[id].name ?? id,
        unitNo,
        itemId,
        itemName: items[itemId].name ?? itemId,
        icon: str(items[itemId].icon),
        tree,
        hpPsiFactor: rule ? Number(rule[1]) : null,
        lifetime: num(sd.duration),
        maxCount: sd.limit_max_num === true && num(sd.max_summon) > 0 ? num(sd.max_summon) : null,
      });
    }
  }
  return [...out.values()].sort((a, b) => Number(a.id) - Number(b.id));
}
