/**
 * The logic trees that the app can reach from a set of data: the closure over buff ids. Used by the
 * snapshot generator (which trees the snapshot keeps) and by the incremental reading (which trees a
 * game update makes reachable). Pure functions on decoded values; no DOM, no Node.
 *
 * A number in a kept table or tree that is the id of a buff (or the id of a level variant of it:
 * buff 589720000 level 5 -> 58972000500, see buff-effects.ts) brings the trees of the buff
 * (`logic_tree_data` of buff_data); a string in a tree that names a tree brings that tree. This
 * covers what the simulation reaches at run time (NodeCastBuffToTarget, traps, …).
 */
import { decode, isCompactKey, type Value } from "./bindict";
import { readModule } from "./pymodule";

/** Tables that list all buffs or items: their numbers are no reason to keep a tree. */
export const CATALOGS = new Set(["data/item_data", "buff/buff_data", "data/buff_level_data"]);

/** Integers and strings anywhere in a value (also numbers of 5+ digits in map keys such as "(123, 1)"). */
export function scanValue(v: Value, ints: Set<number>, strs: Set<string>): void {
  if (typeof v === "number") {
    if (Number.isInteger(v)) ints.add(v);
  } else if (typeof v === "string") {
    strs.add(v);
    if (/^\d+$/.test(v)) ints.add(Number(v));
  } else if (Array.isArray(v)) {
    for (const x of v) scanValue(x, ints, strs);
  } else if (v && typeof v === "object") {
    for (const k in v) {
      scanValue(v[k], ints, strs);
      for (const m of k.match(/\d{5,}/g) ?? []) ints.add(Number(m));
    }
  }
}

/** A blob decoded for scanning (modules with the opcode names); null when it cannot be read. */
export function decodeForScan(key: string, blob: Uint8Array, opcodeNames: ReadonlyMap<number, string> | null): Value | null {
  try {
    if (key.startsWith("module/")) return opcodeNames ? (readModule(blob, opcodeNames) as Value) : null;
    // the derived items (the enemy catalog) hold no buff ids that the app runs
    if (key.startsWith("pyref/") || key.startsWith("texts/") || key.startsWith("derived/")) return null;
    return decode(blob, { compact: isCompactKey(key) });
  } catch {
    return null; // known undecodable tables: nothing to scan
  }
}

/** The tree names of every buff id (all levels) in buff_data. */
export function treesOfBuffs(buffData: Record<string, Record<string, Value>>): Map<number, string[]> {
  const out = new Map<number, string[]>();
  for (const rk in buffData) {
    const m = /^\((\d+), \d+\)$/.exec(rk);
    if (!m) continue;
    const list = out.get(Number(m[1])) ?? [];
    for (const n of (buffData[rk]?.logic_tree_data as string[] | undefined) ?? []) if (!list.includes(n)) list.push(n);
    out.set(Number(m[1]), list);
  }
  return out;
}

/** The tree keys of a buff id and its level variants. */
export function treeKeysOfBuff(id: number, trees: Map<number, string[]>): string[] {
  const ids = [id];
  for (let l = 1; l <= 20; l++) ids.push((id + l) * 100);
  return ids.flatMap((x) => (trees.get(x) ?? []).map((n) => "tree/" + n));
}

/**
 * Close a set of keys over the trees. `seeds`: keys whose numbers and strings start the search
 * (catalogs give no numbers); `ids`: buff ids that are reached anyway. `has(key)`: the tree exists
 * in the game data; `read(key)`: its decoded value (null: unreadable). Returns the reached trees and
 * the reached buff ids.
 */
export async function closeTrees(o: {
  seeds: Iterable<string>;
  ids?: Iterable<number>;
  trees: Map<number, string[]>;
  has(key: string): boolean;
  read(key: string): Promise<Value | null> | Value | null;
  /** Trees whose content is known to be scanned already (the incremental reading): kept, not read. */
  skip?(key: string): boolean;
}): Promise<{ trees: Set<string>; buffs: Set<number> }> {
  const queue: string[] = [];
  const buffs = new Set<number>();
  const addBuff = (id: number) => {
    if (buffs.has(id)) return;
    buffs.add(id);
    queue.push(...treeKeysOfBuff(id, o.trees));
  };
  for (const id of o.ids ?? []) addBuff(id);
  for (const k of o.seeds) {
    if (k.startsWith("tree/")) {
      queue.push(k);
      continue;
    }
    if (CATALOGS.has(k)) continue;
    const v = await o.read(k);
    if (v === null) continue;
    const ints = new Set<number>();
    scanValue(v, ints, new Set());
    ints.forEach(addBuff);
  }
  const done = new Set<string>();
  while (queue.length) {
    const k = queue.pop()!;
    if (done.has(k) || !o.has(k)) continue;
    done.add(k);
    if (o.skip?.(k)) continue;
    const v = await o.read(k);
    if (v === null) continue;
    const ints = new Set<number>();
    const strs = new Set<string>();
    scanValue(v, ints, strs);
    ints.forEach(addBuff);
    for (const s of strs) if (o.has("tree/" + s)) queue.push("tree/" + s);
  }
  return { trees: done, buffs };
}
