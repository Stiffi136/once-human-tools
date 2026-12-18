/**
 * The precomputed game context of the calculator ("calc pack"): what the loaders make of the tables
 * (weapons, melee weapons, keywords, mods, armor, cradle, deviations, calibrations, food, enemies,
 * ammunition), the tables that the views and the simulation still read at run time (buff_data and
 * buff_level_data cut to the buffs that the calculator can reach), the derived data of the buff
 * evaluator (the buffs a build can have, …), the game texts of one language that all of this uses,
 * and the logic trees in chunks. With it the calculator page and its workers build the GameContext
 * from about 0.6 MB instead of reading 10 MB of tables and decoding them (about 1.5 s of CPU and
 * 180 MB of memory each).
 *
 * The same function makes it everywhere (`makeCalcPack`): the site build from its snapshot
 * (scripts/calc/site-calc.ts, files next to the snapshot; the trees in chunks: a job loads the chunks
 * of its build's items in one round, `GameContext.prefetch`, and any other chunk when one of its trees
 * is read), the browser for the visitor's own data (kept in
 * IndexedDB, calc-source.ts; the trees then come from the own data). `openCalcPack` gives the same
 * GameContext as `loadGameContext` on the tables (tests/calc-pack.test.ts compares the results of
 * many builds). A table or tree that the pack lacks comes from the data in use (`base`), so a reader
 * that the pack does not know still works (slower).
 *
 * No Qwik code, no DOM, no Node.
 */
import type { Value } from "../../lib/bindict";
import { BuffEvaluator, type EvaluatorPresets } from "../../lib/buff-effects";
import type { Translate } from "../../lib/data";
import { BEHAVIOR_PREFIX } from "../../lib/deviations";
import type { TextOrigin } from "../../lib/game-texts";
import { weaponIconNames, type WeaponIconNames } from "../../lib/icons";
import { modLookups } from "../../lib/mods";
import { decodePlain, encodePlain, functionsLeft } from "../../lib/plain-codec";
import type { GetTable } from "../../lib/weapons";
import type { GameContext } from "./build-calc";
import { ITEM_KINDS } from "./calc-items";
import { gameContextOf, loadCalcData, type CalcData } from "./calc-engine";

/** Version of the format; a kept pack of another version is made again. */
export const CALC_PACK_FORMAT = 1;

type Obj = Record<string, Value>;
type Rows = Record<string, Obj>;
type Json = ReturnType<typeof encodePlain>;

/**
 * Tables that the views and the simulation read at run time, whole (each is small): the names and
 * start values of the attributes, the passive skills, the sets, the blueprints of armor and guns, the
 * affixes and mod entries (ModData's lookups), the keyword tabs of the replay.
 */
export const CALC_WHOLE_TABLES = [
  "data/char_property_data",
  "data/passive_skill_data",
  "data/suit_data",
  "data/equip_blueprint_attr_data",
  "data/gun_blueprint_attr_data",
  "data/affix_prototype_data",
  "data/mod_entry_data",
  "client/effect_keyword_tab_config_data",
];

/** Tables cut to the rows of the buffs that the calculator can reach (keys "(buff, level)"). */
export const CALC_BUFF_TABLES = ["buff/buff_data", "data/buff_level_data"];

/** equip_data: only the rows of the armor parts (the simulation reads their blueprint). */
const EQUIP_TABLE = "data/equip_data";

/**
 * Buffs that the code names (lib/sim-tree.ts, buff-effects.ts, keywords.ts, scenario.ts, deviations.ts,
 * replay-calc.ts …) besides the data: roots of the closure too, and every buff of the keyword families
 * (110000000 … 111999999, the statuses that the code checks by range).
 */
const CODE_BUFFS = [
  320000300, 320000301, 320000600, 320000601, 352401000, 353202000, 353202100,
  384160201, 414000000, 441010902, 550000000, 550000181, 550005808, 560000000,
  580901000, 580901100, 589419000, 589613000, 589720000, 5500104703, 5500105806,
];
const KEYWORD_FAMILIES: [number, number] = [110000000, 112000000];

/** Raw JSON size at which a chunk of trees is closed (about 10–20 kB with zstd). */
const CHUNK_RAW = 192_000;

/** Trees that more items reach go into the common chunks (keyword trees, set master buffs …). */
const COMMON_REACH = 24;

/** The pack without the texts (the same for every language). */
export interface CalcPack {
  format: typeof CALC_PACK_FORMAT;
  /** encodePlain of CalcBody. */
  body: Json;
  /**
   * The chunk of each tree that the calculator can reach ("tree/<name>" → index into the chunk
   * files); absent: the trees come from the data in use.
   */
  trees?: {
    names: string[];
    chunk: number[];
    /** The chunks of the trees that an item reaches, by item key (calc-items.ts). */
    items: Record<string, number[]>;
  };
}

/** The content of a pack. */
interface CalcBody {
  data: CalcData;
  tables: Record<string, Value>;
  presets: EvaluatorPresets;
  /** Icon names of the guns (data.ts weaponIcons). */
  weaponIcons: Record<string, WeaponIconNames>;
}

/** The game texts of one language that the pack uses, as the translator of the data gives them. */
export interface CalcTexts {
  format: typeof CALC_PACK_FORMAT;
  lang: string;
  /** [key, text] */
  texts: [string, string][];
  /** [key, origin] of the texts that do not come from the language itself. */
  origins: [string, TextOrigin][];
}

/** One chunk of trees: [tree name, encodePlain of the tree]. */
export interface CalcTreeChunk {
  format: typeof CALC_PACK_FORMAT;
  trees: [string, Json][];
}

/** Integers anywhere in a value (also numbers written as strings), like lib/buff-sources.ts. */
function ints(v: unknown, out: Set<number>, seen = new Set<object>()): void {
  if (typeof v === "number") {
    if (Number.isInteger(v)) out.add(v);
  } else if (typeof v === "string") {
    if (/^\d{5,}$/.test(v)) out.add(Number(v));
  } else if (v && typeof v === "object") {
    if (seen.has(v)) return;
    seen.add(v);
    if (v instanceof Map)
      for (const [k, x] of v) {
        ints(k, out, seen);
        ints(x, out, seen);
      }
    else if (v instanceof Set) for (const x of v) ints(x, out, seen);
    else if (Array.isArray(v)) for (const x of v) ints(x, out, seen);
    else
      for (const k of Object.keys(v))
        ints((v as Record<string, unknown>)[k], out, seen);
  }
}

/** The keys of the game texts in a value (the first argument of lan_translate). */
function textKeys(
  v: unknown,
  out: Set<string>,
  seen = new Set<object>(),
): void {
  if (!v || typeof v !== "object" || seen.has(v)) return;
  seen.add(v);
  if (v instanceof Map) {
    for (const [k, x] of v) {
      textKeys(k, out, seen);
      textKeys(x, out, seen);
    }
  } else if (v instanceof Set) for (const x of v) textKeys(x, out, seen);
  else if (Array.isArray(v)) for (const x of v) textKeys(x, out, seen);
  else {
    const o = v as Record<string, unknown>;
    if (o.__call__ === "lan_translate" && Array.isArray(o.args)) {
      const s = (o.args[0] as unknown[] | undefined)?.[0];
      if (typeof s === "string") out.add(s);
    }
    for (const k of Object.keys(o)) textKeys(o[k], out, seen);
  }
}

const BUFF_KEY = /^\((\d+), (\d+)\)$/;

/**
 * The buffs and trees that the calculator can reach: the buff ids among the integers of its data
 * and tables, closed over their trees (every integer of a tree, also of its checks, that is a buff;
 * the level variants (buff + level) × 100 and the base trees), like the closure of the snapshot
 * (scripts/snapshot/select.ts).
 */
async function reach(
  getTable: GetTable,
  buffData: Rows,
  roots: Iterable<number>,
): Promise<{
  buffs: Set<number>;
  trees: Map<string, Value>;
  treesOf: (id: number) => string[];
}> {
  const names = new Map<number, string[]>();
  for (const k in buffData) {
    const m = BUFF_KEY.exec(k);
    if (!m) continue;
    const id = Number(m[1]);
    const list = names.get(id) ?? [];
    for (const n of (buffData[k]?.logic_tree_data as string[] | undefined) ??
      [])
      if (!list.includes(n)) list.push(n);
    names.set(id, list);
  }
  const buffs = new Set<number>();
  const trees = new Map<string, Value>();
  const queue: number[] = [];
  const add = (id: number) => {
    if (buffs.has(id) || !names.has(id)) return;
    buffs.add(id);
    queue.push(id);
  };
  const readTree = async (name: string) => {
    if (trees.has(name)) return;
    const t = (await getTable("tree/" + name).catch(() => null)) as Value;
    if (t === null) return;
    trees.set(name, t);
    const found = new Set<number>();
    ints(t, found);
    found.forEach(add);
    const base = (t as Obj).base_tree_name;
    if (base) await readTree(String(base));
  };
  for (const r of roots) add(r);
  while (queue.length) {
    const id = queue.pop()!;
    for (let l = 1; l <= 20; l++) add((id + l) * 100);
    for (const n of names.get(id) ?? []) await readTree(n);
  }
  return { buffs, trees, treesOf: (id) => names.get(id) ?? [] };
}

/** The rows of a "(buff, level)" table for a set of buffs. */
function buffRows(t: Rows, buffs: Set<number>): Rows {
  const out: Rows = {};
  for (const k in t) {
    const m = BUFF_KEY.exec(k);
    if (m && buffs.has(Number(m[1]))) out[k] = t[k];
  }
  return out;
}

/** The root buffs of each item of the data by item key (calc-items.ts; an item's trees go into one chunk where they can). */
function itemRoots(
  d: CalcData,
  tables: Record<string, Value>,
): [string, Set<number>][] {
  const out: [string, Set<number>][] = [];
  const of = (key: string, ...v: unknown[]) => {
    const s = new Set<number>();
    for (const x of v) ints(x, s);
    out.push([key, s]);
  };
  const entries = (tables["data/mod_entry_data"] ?? {}) as Rows;
  const entryRows = (e: number) =>
    Object.keys(entries)
      .filter((k) => k.startsWith(`(${e}, `))
      .map((k) => entries[k]);
  const K = ITEM_KINDS;
  for (const w of d.weapons) of(`${K.weapon}:${w.id}`, w);
  for (const m of d.melee ?? []) of(`${K.weapon}:${m.id}`, m);
  for (const k of d.keywords?.list ?? []) of(`${K.keyword}:${k.spec.id}`, k);
  for (const m of d.mods?.mods ?? [])
    of(
      `${K.mod}:${m.code}`,
      m,
      entryRows(m.mainEntry),
      ...(d.mods?.frames.get(m.frame)?.subEntries ?? []).map(entryRows),
      // the keyword of its genre: a weapon mod's effects run on the keyword's trees
      d.keywords?.byStatus.get(m.genre) ?? null,
    );
  for (const m of d.mods?.mods ?? [])
    if (m.shinyCode)
      of(
        `${K.mod}:${m.shinyCode}`,
        m,
        entryRows(m.mainEntry),
        d.keywords?.byStatus.get(m.genre) ?? null,
      );
  for (const s of d.armor?.sets ?? []) of(`${K.set}:${s.id}`, s);
  for (const p of d.armor?.parts ?? []) of(`${K.part}:${p.id}`, p);
  for (const h of d.armor?.hides?.hides ?? []) of(`${K.hide}:${h.id}`, h);
  for (const s of d.armor?.hides?.sets ?? []) of(`${K.hideSet}:${s.tag}`, s);
  for (const o of d.cradle?.overrides ?? []) of(`${K.cradle}:${o.id}`, o);
  for (const x of d.deviations?.list ?? []) of(`${K.deviation}:${x.id}`, x);
  for (const t of d.deviations?.traits ?? []) of(`${K.trait}:${t.id}`, t);
  for (const p of d.calib?.prints ?? []) of(`${K.print}:${p.id}`, p);
  for (const f of d.food?.items ?? []) of(`${K.food}:${f.id}`, f);
  for (const a of d.ammo?.byId.values() ?? []) of(`${K.bullet}:${a.id}`, a);
  return out;
}

/**
 * Cut the trees into chunks: the trees that many items reach into the common chunks, the others in
 * the order of the items (an item's trees together), each chunk about CHUNK_RAW of JSON.
 */
function chunkTrees(
  trees: Map<string, Value>,
  items: Set<number>[],
  treesOf: (id: number) => string[],
  isBuff: (id: number) => boolean,
): { chunks: string[][]; itemChunks: number[][] } {
  // the trees of an item: its buffs' trees, then the trees those reach (depth first)
  const closureOf = (roots: Set<number>): string[] => {
    const order: string[] = [];
    const seenTrees = new Set<string>();
    const seenBuffs = new Set<number>();
    const visitBuff = (id: number) => {
      if (seenBuffs.has(id) || !isBuff(id)) return;
      seenBuffs.add(id);
      for (const n of treesOf(id)) visitTree(n);
      for (let l = 1; l <= 20; l++) visitBuff((id + l) * 100);
    };
    const visitTree = (n: string) => {
      const t = trees.get(n);
      if (seenTrees.has(n) || t === undefined) return;
      seenTrees.add(n);
      order.push(n);
      const base = (t as Obj).base_tree_name;
      if (base) visitTree(String(base));
      const found = new Set<number>();
      ints(t, found);
      found.forEach(visitBuff);
    };
    roots.forEach(visitBuff);
    return order;
  };
  const lists = items.map(closureOf);
  const reachCount = new Map<string, number>();
  for (const l of lists)
    for (const n of l) reachCount.set(n, (reachCount.get(n) ?? 0) + 1);
  const size = (n: string) => JSON.stringify(encodePlain(trees.get(n))).length;
  const chunks: string[][] = [];
  const placed = new Set<string>();
  let cur: string[] = [];
  let curSize = 0;
  const close = () => {
    if (cur.length) chunks.push(cur);
    cur = [];
    curSize = 0;
  };
  const put = (n: string) => {
    if (placed.has(n)) return;
    placed.add(n);
    cur.push(n);
    curSize += size(n);
  };
  // common trees first
  for (const n of [...reachCount.keys()]
    .filter((n) => reachCount.get(n)! >= COMMON_REACH)
    .sort()) {
    put(n);
    if (curSize >= CHUNK_RAW) close();
  }
  close();
  for (const l of lists) {
    for (const n of l) put(n);
    // close at the end of an item: its trees stay together
    if (curSize >= CHUNK_RAW) close();
  }
  // trees that no item reaches (only the closure over the tables)
  for (const n of [...trees.keys()].sort()) {
    put(n);
    if (curSize >= CHUNK_RAW) close();
  }
  close();
  const chunkOf = new Map<string, number>();
  chunks.forEach((c, i) => c.forEach((n) => chunkOf.set(n, i)));
  const itemChunks = lists.map((l) =>
    [...new Set(l.map((n) => chunkOf.get(n)!))].sort((a, b) => a - b),
  );
  return { chunks, itemChunks };
}

/** What makeCalcPack gives: the pack, the texts per language and the chunks of trees (if asked). */
export interface CalcPackFiles {
  pack: CalcPack;
  texts: Record<string, CalcTexts>;
  chunks: CalcTreeChunk[];
}

/**
 * Make the pack from the data in use. `translators`: the translator of each language to keep the
 * texts of; `chunks`: cut the trees into chunks (the site build) instead of reading them from the
 * data in use.
 */
export async function makeCalcPack(
  getTable: GetTable,
  keys: (prefix: string) => Promise<string[]>,
  translators: Record<string, Translate | null>,
  opts: { chunks?: boolean } = {},
): Promise<CalcPackFiles> {
  const behaviors = () => keys(BEHAVIOR_PREFIX);
  const ev = new BuffEvaluator(getTable);
  ev.useSourceTrees(behaviors);
  const data = await loadCalcData(getTable, ev, behaviors);
  const presets = await ev.presets();
  const read = (k: string) =>
    getTable(k).then(
      (t) => t as Value,
      () => undefined,
    );
  const tables: Record<string, Value> = {};
  for (const k of CALC_WHOLE_TABLES) {
    const t = await read(k);
    if (t !== undefined) tables[k] = t;
  }
  // the buffs that the calculator can reach, and their trees
  const buffData = ((await read("buff/buff_data")) ?? {}) as Rows;
  const roots = new Set<number>();
  ints(data, roots);
  ints(tables, roots);
  ints(presets, roots);
  for (const id of CODE_BUFFS) roots.add(id);
  for (const k in buffData) {
    const id = Number(BUFF_KEY.exec(k)?.[1]);
    if (id >= KEYWORD_FAMILIES[0] && id < KEYWORD_FAMILIES[1]) roots.add(id);
  }
  const r = await reach(getTable, buffData, roots);
  for (const k of CALC_BUFF_TABLES) {
    const t = await read(k);
    if (t !== undefined) tables[k] = buffRows(t as Rows, r.buffs);
  }
  const equip = await read(EQUIP_TABLE);
  if (equip !== undefined) {
    const rows: Rows = {};
    for (const p of data.armor?.parts ?? []) {
      const row = (equip as Rows)[p.id];
      if (row) rows[p.id] = row;
    }
    tables[EQUIP_TABLE] = rows;
  }
  const [blueprints, items] = await Promise.all([
    read("data/gun_blueprint_data"),
    read("data/item_data"),
  ]);
  const weaponIcons =
    blueprints !== undefined && items !== undefined
      ? weaponIconNames(blueprints as Rows, items as Rows)
      : {};
  const body: CalcBody = { data, tables, presets, weaponIcons };
  const pack: CalcPack = { format: CALC_PACK_FORMAT, body: encodePlain(body) };
  // the texts: every game text of the data, the tables and the trees
  const used = new Set<string>();
  textKeys(data, used);
  textKeys(tables, used);
  for (const t of r.trees.values()) textKeys(t, used);
  const texts: Record<string, CalcTexts> = {};
  for (const [lang, tr] of Object.entries(translators)) {
    const list: [string, string][] = [];
    const origins: [string, TextOrigin][] = [];
    for (const k of [...used].sort()) {
      list.push([k, tr ? tr(k) : sourceText(k)]);
      const o = tr ? (tr.origin?.(k) ?? "lang") : "source";
      if (o !== "lang") origins.push([k, o]);
    }
    texts[lang] = { format: CALC_PACK_FORMAT, lang, texts: list, origins };
  }
  const chunks: CalcTreeChunk[] = [];
  if (opts.chunks) {
    const items = itemRoots(data, tables);
    const { chunks: lists, itemChunks } = chunkTrees(
      r.trees,
      items.map(([, roots]) => roots),
      r.treesOf,
      (id) => r.buffs.has(id),
    );
    const names: string[] = [];
    const chunk: number[] = [];
    const byItem: Record<string, number[]> = {};
    items.forEach(([key], i) => {
      if (itemChunks[i].length)
        byItem[key] = [...new Set([...(byItem[key] ?? []), ...itemChunks[i]])];
    });
    lists.forEach((l, i) => {
      chunks.push({
        format: CALC_PACK_FORMAT,
        trees: l.map((n) => [n, encodePlain(r.trees.get(n))]),
      });
      for (const n of l) {
        names.push(n);
        chunk.push(i);
      }
    });
    pack.trees = { names, chunk, items: byItem };
  }
  return { pack, texts, chunks };
}

/** The text of a key that no table has: the key without its id (as lib/game-texts.ts). */
function sourceText(key: string): string {
  const i = key.indexOf("_$S@");
  return i < 0 ? key : key.slice(0, i);
}

/** The translator of a pack's texts; a key that it lacks gives the source text, as the full one. */
export function packTranslator(t: CalcTexts): Translate {
  const texts = new Map(t.texts);
  const origins = new Map(t.origins);
  const lookup = ((k: string) => texts.get(k) ?? sourceText(k)) as Translate;
  lookup.origin = (k: string) =>
    origins.get(k) ?? (texts.has(k) ? "lang" : "source");
  return lookup;
}

/** An opened pack: the game context, its table access and the icon names of the guns. */
export interface OpenCalcPack {
  context: GameContext;
  getTable: GetTable;
  /** The translator of the texts (null without texts). */
  tr: Translate | null;
  weaponIcons: Record<string, WeaponIconNames>;
}

/**
 * The GameContext of a pack. `base` reads what the pack lacks from the data in use; `chunk` loads a
 * chunk of trees (the pack has `trees`).
 */
export function openCalcPack(
  pack: CalcPack,
  texts: CalcTexts | null,
  base: GetTable,
  chunk?: (index: number) => Promise<CalcTreeChunk>,
): OpenCalcPack {
  if (pack.format !== CALC_PACK_FORMAT)
    throw new Error(
      `calc pack: format ${String(pack.format)}, ${CALC_PACK_FORMAT} expected`,
    );
  const body = decodePlain<CalcBody>(pack.body);
  const { data, tables } = body;
  const treeChunk = new Map<string, number>();
  if (pack.trees && chunk)
    pack.trees.names.forEach((n, i) => treeChunk.set(n, pack.trees!.chunk[i]));
  const chunks = new Map<number, Promise<Map<string, Value>>>();
  const loadChunk = (i: number) => {
    let p = chunks.get(i);
    if (!p) {
      p = chunk!(i).then(
        (c) => new Map(c.trees.map(([n, t]) => [n, decodePlain<Value>(t)])),
      );
      chunks.set(i, p);
      p.catch(() => chunks.delete(i)); // the next access tries again
    }
    return p;
  };
  const resolved = new Map<string, Promise<Value>>();
  for (const k of Object.keys(tables))
    resolved.set(k, Promise.resolve(tables[k]));
  const getTable: GetTable = (key) => {
    const hit = resolved.get(key);
    if (hit) return hit;
    const i = key.startsWith("tree/") ? treeChunk.get(key.slice(5)) : undefined;
    if (i !== undefined)
      return loadChunk(i).then((m) => m.get(key.slice(5)) ?? base(key));
    return base(key);
  };
  reviveFunctions(data, tables);
  const ev = new BuffEvaluator(getTable);
  ev.usePresets(body.presets);
  const tr = texts ? packTranslator(texts) : null;
  const context = gameContextOf(data, ev, tr, getTable);
  const items = pack.trees?.items;
  if (items && chunk)
    context.prefetch = async (keys) => {
      const want = new Set<number>();
      for (const k of keys) for (const i of items[k] ?? []) want.add(i);
      await Promise.all([...want].map((i) => loadChunk(i).catch(() => null)));
    };
  return {
    context,
    getTable,
    tr,
    weaponIcons: body.weaponIcons,
  };
}

/** The functions of the data again (the loaders make them on their tables; the pack keeps the tables). */
function reviveFunctions(d: CalcData, tables: Record<string, Value>): void {
  const charProps = (tables["data/char_property_data"] ?? {}) as Rows;
  const affixes = (tables["data/affix_prototype_data"] ?? {}) as Rows;
  // the same as the loaders: char_property_data attr_chs_name, else the attribute
  const attrName = (attr: string) => charProps[attr]?.attr_chs_name ?? attr;
  if (d.keywords) d.keywords.attrName = attrName;
  if (d.mods)
    Object.assign(
      d.mods,
      modLookups({
        entries: (tables["data/mod_entry_data"] ?? {}) as Rows,
        buffLevels: (tables["data/buff_level_data"] ?? {}) as Rows,
        affixes,
        charProps,
      }),
    );
  if (d.armor) {
    d.armor.attrName = attrName;
    d.armor.affixName = (affix: string) => affixes[affix]?.affix_name ?? affix;
  }
  for (const x of [d.cradle, d.deviations, d.calib, d.food, d.ammo])
    if (x) x.attrName = attrName;
  const left = functionsLeft(d);
  if (left.length)
    throw new Error(
      `calc pack: functions not made again: ${left.slice(0, 5).join(", ")}`,
    );
}
