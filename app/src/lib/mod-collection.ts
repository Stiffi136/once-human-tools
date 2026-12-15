/**
 * The mod collection of the game (backpack, page "Mods" of mod system v2): tabs per slot, groups
 * per core effect, one tile per mod. The quick add view of the inventory shows the mods in this
 * arrangement (components/calculator/mod-quickadd-dialog.tsx).
 *
 * Where the game takes the arrangement from (see docs/research.md, "Mod collection"):
 *   tabs    client/ui_template_panel_tab_data: `equip_mod_v2_ui_gear_all` (tab id % 100 = armor item
 *           type 21 helmet … 27 mask) after the weapon tab; `equip_mod_v2_ui_weapon_genre` (tab id %
 *           1000 = genre_lib 301 Burn … 312 Shrapnel), the sub tabs of the weapon tab
 *   groups  data/new_mod_sort_entries__armor_apply_range[item type].entry_no and
 *           data/new_mod_sort_entries__weapon_genre[genre].entry_no: the main entries (core effects)
 *   tiles   data/new_mod_sort__mod_codes_under_entry[entry].mod_codes: the mods of a core effect
 *           (normal and shiny codes; a tile is the normal mod, shiny is its state)
 *
 * The three sort tables are the mod list in another shape (checked by a test): the entries of a
 * slot or genre ascending, the codes of an entry ascending. Without them (a snapshot of an app that
 * did not read them) the same arrangement is derived from the mods.
 *
 * The game then sorts by the player's state, which is no game data: the groups by an own order of
 * the player (UI setting "PanelModV2SortManage"), the tiles by quality (shiny first), level and code
 * (`gameTileOrder`).
 */
import type { Value } from "./bindict";
import { addInventoryItem, newId, type IdSource, type InventoryItem, type ModItem } from "./builds";
import { ARMOR_SLOT, type Mod, type ModSlot } from "./mods";
import type { GetTable } from "./weapons";

type Row = Record<string, Value>;
type Table = Record<string, Row>;

/** A core effect (main entry) with its mods in tile order (normal codes). */
export interface ModCollectionGroup {
  /** main_entry_no: the key of mod_entry_data (name and big icon of the group). */
  entry: number;
  codes: string[];
}

/** The groups of a tab: one section per armor slot (genre 0), one per keyword for the weapon. */
export interface ModCollectionSection {
  /** genre_lib of the weapon mods (301 Burn … 312 Shrapnel), 0 for an armor slot. */
  genre: number;
  groups: ModCollectionGroup[];
}

export interface ModCollectionTab {
  slot: ModSlot;
  sections: ModCollectionSection[];
}

export interface ModCollection {
  tabs: ModCollectionTab[];
  /** Order tables of the game that were not there (the arrangement of their part is derived). */
  derived: ("tabs" | "armorGroups" | "weaponGroups" | "tiles")[];
}

/** The order tables of the game (all optional). */
export interface ModCollectionTables {
  tabs?: Table;
  armorGroups?: Table;
  weaponGroups?: Table;
  tiles?: Table;
}

const numbers = (v: Value | undefined): number[] =>
  Array.isArray(v) ? (v as Value[]).map(Number).filter((n) => Number.isFinite(n)) : [];

/** The wanted order first, then what it does not name (ascending). */
function ordered(have: number[], wanted: number[] | null): number[] {
  const rest = new Set(have);
  const out: number[] = [];
  for (const n of wanted ?? []) if (rest.delete(n)) out.push(n);
  return [...out, ...[...rest].sort((a, b) => a - b)];
}

/** The collection of the mods (normal mods of `loadMods`) in the arrangement of the game. */
export function buildModCollection(mods: Mod[], tables: ModCollectionTables = {}): ModCollection {
  const derived: ModCollection["derived"] = [];
  const has = (t: Table | undefined): t is Table => !!t && Object.keys(t).length > 0;
  if (!has(tables.tabs)) derived.push("tabs");
  if (!has(tables.armorGroups)) derived.push("armorGroups");
  if (!has(tables.weaponGroups)) derived.push("weaponGroups");
  if (!has(tables.tiles)) derived.push("tiles");

  // the mods by tab ("weapon:<genre>" or the armor slot) and main entry
  const byTab = new Map<string, Map<number, number[]>>();
  for (const m of mods) {
    const tab = m.slot === "weapon" ? `weapon:${m.genre}` : m.slot;
    let groups = byTab.get(tab);
    if (!groups) byTab.set(tab, (groups = new Map()));
    const codes = groups.get(m.mainEntry);
    if (codes) codes.push(Number(m.code));
    else groups.set(m.mainEntry, [Number(m.code)]);
  }

  const section = (tab: string, genre: number, entries: number[] | null): ModCollectionSection | null => {
    const groups = byTab.get(tab);
    if (!groups) return null;
    return {
      genre,
      groups: ordered([...groups.keys()], entries).map((entry) => ({
        entry,
        codes: ordered(groups.get(entry)!, numbers(tables.tiles?.[String(entry)]?.mod_codes)).map(String),
      })),
    };
  };

  const tabList = (key: string): number[] | null =>
    has(tables.tabs) ? numbers(tables.tabs[key]?.tab_id_list) : null;

  const tabs: ModCollectionTab[] = [];
  // the weapon tab: a section per keyword family
  const genres = [...byTab.keys()].filter((k) => k.startsWith("weapon:")).map((k) => Number(k.slice(7)));
  const weapon = ordered(genres, tabList("equip_mod_v2_ui_weapon_genre")?.map((id) => id % 1000) ?? null)
    .map((g) => section(`weapon:${g}`, g, has(tables.weaponGroups) ? numbers(tables.weaponGroups[String(g)]?.entry_no) : null))
    .filter((s): s is ModCollectionSection => !!s);
  if (weapon.length) tabs.push({ slot: "weapon", sections: weapon });
  // the armor tabs, by item type
  const types = Object.keys(ARMOR_SLOT)
    .map(Number)
    .filter((t) => byTab.has(ARMOR_SLOT[t]));
  for (const type of ordered(types, tabList("equip_mod_v2_ui_gear_all")?.map((id) => id % 100) ?? null)) {
    const slot = ARMOR_SLOT[type];
    const s = section(slot, 0, has(tables.armorGroups) ? numbers(tables.armorGroups[String(type)]?.entry_no) : null);
    if (s) tabs.push({ slot, sections: [s] });
  }
  return { tabs, derived };
}

/** Reads the order tables of the game (a missing one is left out) and builds the collection. */
export async function loadModCollection(getTable: GetTable, mods: Mod[]): Promise<ModCollection> {
  const [tabs, armorGroups, weaponGroups, tiles] = (await Promise.all(
    [
      "client/ui_template_panel_tab_data",
      "data/new_mod_sort_entries__armor_apply_range",
      "data/new_mod_sort_entries__weapon_genre",
      "data/new_mod_sort__mod_codes_under_entry",
    ].map((n) => getTable(n).catch(() => undefined)),
  )) as (Table | undefined)[];
  return buildModCollection(mods, { tabs, armorGroups, weaponGroups, tiles });
}

// ---------------------------------------------------------------- the player's mods (inventory)

/** The state of a mod in the inventory: its best copy. */
export interface OwnedMod {
  /** Inventory id of the best copy. */
  id: string;
  level: number;
  shiny: boolean;
  /** Number of inventory entries of this mod (more than 1: other levels or shine). */
  copies: number;
}

const better = (a: ModItem, b: ModItem): boolean => a.level > b.level || (a.level === b.level && a.shiny && !b.shiny);

/**
 * The mods of the inventory by code. The game has one copy of a mod (mod system v2: a level and a
 * shiny state per mod); the inventory can hold several entries of a mod: the one with the highest
 * level counts (shiny first at the same level).
 */
export function ownedMods(list: InventoryItem[]): Map<string, OwnedMod> {
  const best = new Map<string, ModItem>();
  const copies = new Map<string, number>();
  for (const x of list) {
    if (x.kind !== "mod") continue;
    copies.set(x.code, (copies.get(x.code) ?? 0) + 1);
    const b = best.get(x.code);
    if (!b || better(x, b)) best.set(x.code, x);
  }
  const out = new Map<string, OwnedMod>();
  for (const [code, x] of best) out.set(code, { id: x.id, level: x.level, shiny: x.shiny, copies: copies.get(code)! });
  return out;
}

/**
 * Sets the state of a mod in the inventory (null: the player does not have it). The best copy
 * gets the level and the shine and keeps its id and note; other entries of the same mod are
 * removed, so that the mod is there once, as in the game. Other items stay in place.
 */
export function setOwnedMod(
  list: InventoryItem[],
  code: string,
  state: { level: number; shiny: boolean } | null,
  id: IdSource = newId,
): InventoryItem[] {
  const keep = state ? ownedMods(list).get(code) : undefined;
  if (!state || keep) {
    const out: InventoryItem[] = [];
    for (const x of list) {
      if (x.kind !== "mod" || x.code !== code) out.push(x);
      else if (state && x.id === keep!.id) out.push({ ...x, level: state.level, shiny: state.shiny });
    }
    return out.length === list.length && !state ? list : out;
  }
  return addInventoryItem(list, { kind: "mod", code, level: state.level, shiny: state.shiny }, id).list;
}

/** Display quality of a shiny mod (the game's get_mod_v2_quality_by_code; rarity state 7 "twinkle"). */
export const SHINY_QUALITY = 7;

/**
 * The tiles of a group as the game sorts them for a player (EquipModV2ListGenreEntryLine
 * `_hook_sort_mod_codes`: key (−quality, −level, code); a shiny mod has the quality 7 and counts
 * with its shiny code, a mod the player does not have has the level 0): the player's mods first,
 * the best first, then the others in the order of the table.
 */
export function gameTileOrder(
  codes: string[],
  owned: Map<string, OwnedMod>,
  qualityOf: (level: number) => number,
  shinyCodeOf: (code: string) => string | null = () => null,
): string[] {
  const key = (code: string): [number, number, number] => {
    const o = owned.get(code);
    if (!o) return [0, 0, Number(code)];
    return o.shiny
      ? [SHINY_QUALITY, o.level, Number(shinyCodeOf(code) ?? code)]
      : [qualityOf(o.level), o.level, Number(code)];
  };
  return codes
    .map((code, i) => ({ code, i, k: key(code) }))
    .sort((a, b) => b.k[0] - a.k[0] || b.k[1] - a.k[1] || a.k[2] - b.k[2] || a.i - b.i)
    .map((x) => x.code);
}
