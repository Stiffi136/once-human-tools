/**
 * Which buffs a build can have. A tree that checks another buff ("buff X exists", buff_checker)
 * holds only when something gives X. The calculator's items give their own buffs and every buff
 * their trees cast: mods (core effects, sub-attributes, shiny effects), armor sets and the effects
 * of single parts, hides and the hide set master buff, cradle overrides, food, deviation traits and
 * skills, calibrations, the weapon traits and their keywords. X outside this set can never exist in
 * a build: it comes from an event (an Overclock entry of mod_entry_data that no mod has, e.g.
 * 320000300 "Overclock: Power Surge") or from no item at all (gun accessories, monsters …).
 * See docs/research.md, "Checks of other buffs".
 *
 * Pure functions on decoded tables; no framework code.
 */
import type { Value } from "./bindict";
import { KEYWORD_SPECS } from "./keywords";
import { loadMods } from "./mods";
import type { GetTable } from "./weapons";

type Obj = Record<string, Value>;

/** Buff that counts the hides of a character and casts the set buffs (logic tree buff_414000000_1). */
export const HIDE_SET_MASTER_BUFF = 414000000;

/**
 * Tables of the items whose buff ids are sources (every number in them that is a buff id): set
 * bonuses, hide effects, cradle overrides, food and drinks, deviation traits and skills, calibration
 * blueprints. mod_entry_data is not one of them: it also has the event entries (Overclock); the
 * mods' entries come from loadMods. passive_skill_data only through the codes of armor and weapon
 * blueprints (it also has the skills of gun accessories and pets).
 */
export const SOURCE_TABLES = [
  "data/suit_data",
  "data/forge_choice_material_data",
  "data/cradle_override_entry_data",
  "data/item_use_para_data",
  "data/cuisine_common_data",
  "data/deviation_quality_data",
  "data/deviation_combat_skill_data",
  "data/deviation_combat_config_data",
  "data/gun_correct_print_data",
];

/** Blueprint tables whose fixed_skill_code names a passive skill (armor parts, guns and melee weapons). */
const SKILL_TABLES = ["data/equip_blueprint_attr_data", "data/gun_blueprint_attr_data"];

/** Event tables: a buff of theirs that the items do not give is an event buff. */
const EVENT_TABLES = ["data/mod_entry_data"];

export interface BuffSources {
  /** Buffs that a build can have (the items' buffs and what their trees cast). */
  buffs: ReadonlySet<number>;
  /** Buffs of the event tables that no item gives (Overclock entries). */
  event: ReadonlySet<number>;
}

/** Integers anywhere in a value (also numbers written as strings: hide effect params). */
function ints(v: Value | undefined, out: number[]): void {
  if (typeof v === "number") {
    if (Number.isInteger(v)) out.push(v);
  } else if (typeof v === "string") {
    if (/^\d{5,}$/.test(v)) out.push(Number(v));
  } else if (Array.isArray(v)) {
    for (const x of v) ints(x, out);
  } else if (v && typeof v === "object") {
    for (const k in v) ints((v as Obj)[k], out);
  }
}

/**
 * Buff ids that a tree gives: the buff ids among the numbers in the params of its nodes (casts,
 * traps, mounts such as the Frost Vortex's 384160201), except the checker nodes (a check names a
 * buff, it does not give it).
 */
export function treeBuffs(tree: Obj | null, isBuff: (id: number) => boolean): number[] {
  const out: number[] = [];
  const nodes = (tree?.node_list ?? {}) as Record<string, Obj>;
  const scan = (v: Value | undefined) => {
    if (typeof v === "number" || (typeof v === "string" && /^\d{5,}$/.test(v))) {
      const n = Number(v);
      if (Number.isInteger(n) && isBuff(n)) out.push(n);
    } else if (Array.isArray(v)) {
      for (const x of v) scan(x);
    } else if (v && typeof v === "object") {
      for (const k in v) scan((v as Obj)[k]);
    }
  };
  for (const id in nodes) {
    const ep = (nodes[id]?.effect_params ?? {}) as Obj;
    if (/Checker/.test(String(ep.type ?? ""))) continue;
    scan(ep.params);
  }
  for (const id in (tree?.dynamic_node_list ?? {}) as Record<string, Obj>) {
    const ep = (((tree!.dynamic_node_list as Obj)[id] as Obj)?.effect_params ?? {}) as Obj;
    if (/Checker/.test(String(ep.type ?? ""))) continue;
    scan(ep.params);
  }
  return out;
}

/**
 * The buffs a build can have: the roots of the items, closed over the trees (see treeBuffs).
 * `buffData`: buff_data (logic_tree_data per "(buff, level)"); `readTree`: a tree by name (null:
 * missing). Reads about 2,500 trees (svn 2464723).
 */
export async function loadBuffSources(
  getTable: GetTable,
  buffData: Record<string, Obj>,
  readTree: (name: string) => Promise<Obj | null>,
  /** Tree keys ("tree/<name>") that give buffs too: the behaviour trees of the deviations. */
  extraTrees: readonly string[] = [],
): Promise<BuffSources> {
  const treesOf = new Map<number, string[]>();
  for (const k in buffData) {
    const m = /^\((\d+), \d+\)$/.exec(k);
    if (!m) continue;
    const id = Number(m[1]);
    const list = treesOf.get(id) ?? [];
    for (const n of (buffData[k]?.logic_tree_data as string[] | undefined) ?? []) if (!list.includes(n)) list.push(n);
    treesOf.set(id, list);
  }
  const all = new Set<number>();
  for (const k in buffData) {
    const m = /^\((\d+), \d+\)$/.exec(k);
    if (m) all.add(Number(m[1]));
  }
  const isBuff = (id: number) => all.has(id);
  const read = (key: string) => getTable(key).then((t) => t as Obj, () => ({}) as Obj);

  const roots: number[] = [];
  // the tables of the items
  for (const t of await Promise.all(SOURCE_TABLES.map(read))) ints(t, roots);
  // passive skills of armor parts and weapons (their buff and keyword buff)
  const skills = await read("data/passive_skill_data");
  const codes = new Set<string>();
  for (const t of await Promise.all(SKILL_TABLES.map(read)))
    for (const k in t) {
      const c = (t[k] as Obj | undefined)?.fixed_skill_code;
      if (typeof c === "string" && c) codes.add(c);
    }
  for (const c of codes) ints(skills[c], roots);
  // mods: core effects and sub-attributes at every level, shiny effects
  try {
    const mods = await loadMods(getTable);
    const entries = new Set<number>();
    for (const m of mods.mods) {
      entries.add(m.mainEntry);
      for (const e of mods.frames.get(m.frame)?.subEntries ?? []) entries.add(e);
      if (m.shinyBuffId) roots.push(m.shinyBuffId);
    }
    for (const e of entries)
      for (let l = 1; l <= 20; l++) {
        const x = mods.entry(e, l);
        if (x?.buffId) roots.push(x.buffId);
      }
  } catch {
    // no mods: their buffs are no sources
  }
  // keywords and the hide sets
  for (const k of KEYWORD_SPECS) roots.push(k.buffId, ...(k.durationBuff ? [k.durationBuff] : []));
  roots.push(HIDE_SET_MASTER_BUFF);
  // the deviations' skills: what their behaviour trees cast
  for (const key of extraTrees) roots.push(...treeBuffs(await readTree(key.replace(/^tree\//, "")), (id) => all.has(id)));

  // closure over the trees of the buffs (and their level variants)
  const buffs = new Set<number>();
  const queue: number[] = [];
  const add = (id: number) => {
    if (buffs.has(id) || !isBuff(id)) return;
    buffs.add(id);
    queue.push(id);
  };
  roots.forEach(add);
  const seenTrees = new Set<string>();
  while (queue.length) {
    const id = queue.pop()!;
    const names: string[] = [];
    for (const x of [id, ...Array.from({ length: 20 }, (_, l) => (id + l + 1) * 100)])
      for (const n of treesOf.get(x) ?? []) if (!seenTrees.has(n)) names.push(n);
    for (const n of names) {
      seenTrees.add(n);
      const t = await readTree(n);
      for (const b of treeBuffs(t, isBuff)) add(b);
      if (t?.base_tree_name && !seenTrees.has(String(t.base_tree_name))) {
        seenTrees.add(String(t.base_tree_name));
        for (const b of treeBuffs(await readTree(String(t.base_tree_name)), isBuff)) add(b);
      }
    }
  }
  // event buffs: in an event table, given by no item
  const event = new Set<number>();
  for (const t of await Promise.all(EVENT_TABLES.map(read))) {
    const list: number[] = [];
    ints(t, list);
    for (const x of list) if (isBuff(x) && !buffs.has(x)) event.add(x);
  }
  return { buffs, event };
}
