/**
 * Which extracted keys go into the snapshot: only what the calculator and the knowledge base read.
 *
 * 1. Trace: the calculator's loaders (loadGameContext, the same as its worker), every entity page
 *    and list of the knowledge base in English and German, and every placeholder of the KB texts
 *    (kb:check) run on the full extraction; every key they read is kept.
 * 2. Literal keys in the app source ("data/suit_data", table("item_data")): reads that only happen
 *    in a build or a simulation are kept too.
 * 3. Small prefixes completely: module/ and pyref/ (Python modules, opcode mapping) and behavior/.
 * 4. Logic trees: a closure. The trees that were read, and the trees of every buff whose id is a
 *    number in a kept table (without the catalogs of all buffs and items) or in a kept tree. This
 *    covers the buffs that the simulation reaches at run time (NodeCastBuffToTarget, traps, …).
 * 5. Game texts: the texts of every string in the kept tables and trees, and every text that the
 *    trace looked up (quotes by text key). One map per language.
 */
import fs from "node:fs";
import path from "node:path";
import { decode, isCompactKey, type Value } from "../../src/lib/bindict";
import { readModule, resolveOpcodes } from "../../src/lib/pymodule";
import {
  mergeTexts,
  textLookup,
  translationKeys,
} from "../../src/lib/game-texts";
import { loadGameContext } from "../../src/components/calculator/calc-engine";
import { BEHAVIOR_PREFIX } from "../../src/lib/deviations";
import { KbResolver } from "../../src/lib/kb/resolve";
import type { KbDataSource } from "../../src/lib/kb/source";
import { KB_KINDS } from "../../src/lib/kb/types";
import type { GetTable } from "../../src/lib/weapons";
import { checkData } from "../kb/check";
import { scanContent } from "../kb/scan";

const SRC_DIR = path.resolve(__dirname, "../../src");

/** Prefixes that are kept completely (small, read by name at run time). */
export const FULL_PREFIXES = ["module/", "pyref/", "behavior/"];

/** Tables that list all buffs or items: their numbers are no reason to keep a tree. */
const CATALOGS = new Set([
  "data/item_data",
  "buff/buff_data",
  "data/buff_level_data",
]);

export interface Selection {
  /** Kept cache keys (without the translation tables, which become `texts`). */
  keys: Set<string>;
  /** Game texts per language: {text key: text}. */
  texts: Record<string, Record<string, string>>;
  /** Keys that the trace read, before the closure (for the report). */
  traced: number;
  /** Texts per language before the selection. */
  allTexts: Record<string, number>;
}

/** getTable, keys and translators on a set of blobs, like data.ts (for the trace and the checks). */
export function blobSource(
  blobs: Map<string, Uint8Array>,
  texts?: Record<string, Map<string, string>>,
) {
  const refs = new Map(
    [...blobs]
      .filter(([k]) => k.startsWith("pyref/"))
      .map(([k, v]) => [k.slice(6), v] as [string, Uint8Array]),
  );
  const opcodes = resolveOpcodes(refs);
  const cache = new Map<string, Promise<Value>>();
  const getTable: GetTable = (key) => {
    let t = cache.get(key);
    if (!t) {
      t = (async () => {
        const b = blobs.get(key);
        if (!b) throw new Error(`table ${key} is not in the cache`);
        if (key.startsWith("module/"))
          return readModule(b, opcodes.names) as Value;
        return decode(b, { compact: isCompactKey(key) });
      })();
      cache.set(key, t);
    }
    return t;
  };
  const maps = new Map<string, Map<string, string> | null>();
  const textMap = (lang: string): Map<string, string> | null => {
    if (!maps.has(lang)) {
      if (texts) maps.set(lang, texts[lang] ?? null);
      else {
        const keys = translationKeys(blobs.keys(), lang);
        maps.set(
          lang,
          keys.length
            ? mergeTexts(
                keys.map(
                  (k) => decode(blobs.get(k)!) as Record<string, string>,
                ),
              )
            : null,
        );
      }
    }
    return maps.get(lang)!;
  };
  const keys = async (prefix: string) =>
    [...blobs.keys()].filter((k) => k.startsWith(prefix)).sort();
  return { getTable, keys, textMap };
}

/** Run what the app reads; returns the keys read and the texts looked up per language. */
export async function traceReads(
  blobs: Map<string, Uint8Array>,
  langs: string[],
  texts?: Record<string, Map<string, string>>,
): Promise<{ read: Set<string>; looked: Map<string, Set<string>> }> {
  const base = blobSource(blobs, texts);
  const read = new Set<string>();
  const looked = new Map<string, Set<string>>();
  const getTable: GetTable = (key) => {
    read.add(key);
    return base.getTable(key);
  };
  const translator = async (lang: string) => {
    const map = base.textMap(lang);
    if (!map) return null;
    const seen = looked.get(lang) ?? new Set<string>();
    looked.set(lang, seen);
    const t = textLookup(map);
    return (text: string) => {
      seen.add(text);
      const i = text.indexOf("_$S@");
      if (i >= 0) seen.add(text.slice(0, i));
      return t(text);
    };
  };
  for (const lang of langs) {
    await loadGameContext(getTable, await translator(lang), () =>
      base.keys(BEHAVIOR_PREFIX),
    );
  }
  const source: KbDataSource = {
    info: async () => ({
      id: "snapshot-trace",
      svn: null,
      date: "",
      origin: "own",
    }),
    getTable,
    keys: base.keys,
    translator,
  };
  const r = new KbResolver(source);
  for (const lang of langs) {
    for (const kind of KB_KINDS) {
      const list = await r.list(kind, lang);
      for (const row of list.rows) await r.entity({ kind, id: row.id }, lang);
    }
    await r.names(KB_KINDS, lang);
  }
  await checkData(scanContent(), source);
  return { read, looked };
}

/**
 * Files that name tables without reading them: validate.ts lists the tables it checks (and the
 * ones the reader cannot decode).
 */
const NOT_READERS = new Set(["validate.ts"]);

/** Cache keys written literally in the app source. */
export function sourceKeys(dir = SRC_DIR): Set<string> {
  const out = new Set<string>();
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.tsx?$/.test(e.name) && !NOT_READERS.has(e.name)) {
        const text = fs.readFileSync(p, "utf8");
        for (const m of text.matchAll(
          /["'`]((?:data|client|buff)\/[A-Za-z0-9_/]*[A-Za-z0-9_])["'`]/g,
        ))
          out.add(m[1]);
        for (const m of text.matchAll(/\btable\(\s*"([a-z0-9_]+)"\s*\)/g))
          out.add("data/" + m[1]);
      }
    }
  };
  walk(dir);
  return out;
}

/** Integers and strings anywhere in a value (also in map keys such as "(123, 1)"). */
function scan(v: Value, ints: Set<number>, strs: Set<string>): void {
  if (typeof v === "number") {
    if (Number.isInteger(v)) ints.add(v);
  } else if (typeof v === "string") {
    strs.add(v);
    if (/^\d+$/.test(v)) ints.add(Number(v));
  } else if (Array.isArray(v)) {
    for (const x of v) scan(x, ints, strs);
  } else if (v && typeof v === "object") {
    for (const k in v) {
      scan(v[k], ints, strs);
      for (const m of k.match(/\d{5,}/g) ?? []) ints.add(Number(m));
    }
  }
}

function decodeAny(
  key: string,
  blob: Uint8Array,
  names: Record<number, string> | null,
): Value | null {
  try {
    if (key.startsWith("module/"))
      return names ? (readModule(blob, names) as Value) : null;
    if (key.startsWith("pyref/")) return null;
    return decode(blob, { compact: isCompactKey(key) });
  } catch {
    return null; // known undecodable tables: nothing to scan
  }
}

export async function selectKeys(
  items: [string, Uint8Array][],
  langs: string[],
): Promise<Selection> {
  const blobs = new Map(items);
  const { read, looked } = await traceReads(blobs, langs);
  const keys = new Set<string>();
  const keep = (k: string) => {
    if (blobs.has(k) && !k.startsWith("translate/")) keys.add(k);
  };
  read.forEach(keep);
  sourceKeys().forEach(keep);
  for (const k of blobs.keys())
    if (FULL_PREFIXES.some((p) => k.startsWith(p))) keep(k);

  // trees: the closure over buff ids
  const buffData = decode(blobs.get("buff/buff_data")!) as Record<
    string,
    Record<string, Value>
  >;
  const treesOf = new Map<number, string[]>();
  for (const rk in buffData) {
    const m = /^\((\d+), \d+\)$/.exec(rk);
    if (!m) continue;
    const list = treesOf.get(Number(m[1])) ?? [];
    for (const n of (buffData[rk]?.logic_tree_data as string[] | undefined) ??
      [])
      if (!list.includes(n)) list.push(n);
    treesOf.set(Number(m[1]), list);
  }
  const queue: string[] = [...keys].filter((k) => k.startsWith("tree/"));
  const seenIds = new Set<number>();
  const addBuff = (id: number) => {
    if (seenIds.has(id)) return;
    seenIds.add(id);
    // a buff id and its level variants: buff 589720000 level 5 -> 58972000500 (buff-effects.ts)
    const ids = [id];
    for (let l = 1; l <= 20; l++) ids.push((id + l) * 100);
    for (const x of ids)
      for (const n of treesOf.get(x) ?? []) queue.push("tree/" + n);
  };
  const refs = new Map(
    [...blobs]
      .filter(([k]) => k.startsWith("pyref/"))
      .map(([k, v]) => [k.slice(6), v] as [string, Uint8Array]),
  );
  const names = resolveOpcodes(refs).names;
  for (const k of [...keys]) {
    if (k.startsWith("tree/") || CATALOGS.has(k)) continue;
    const ints = new Set<number>();
    const v = decodeAny(k, blobs.get(k)!, names);
    if (v !== null) scan(v, ints, new Set());
    ints.forEach(addBuff);
  }
  const done = new Set<string>();
  while (queue.length) {
    const k = queue.pop()!;
    if (done.has(k) || !blobs.has(k)) continue;
    done.add(k);
    keys.add(k);
    const ints = new Set<number>();
    const strs = new Set<string>();
    const v = decodeAny(k, blobs.get(k)!, names);
    if (v !== null) scan(v, ints, strs);
    ints.forEach(addBuff);
    for (const s of strs) if (blobs.has("tree/" + s)) queue.push("tree/" + s);
  }

  // game texts: every string of the kept data, and what the trace looked up
  const strings = new Set<string>();
  for (const k of keys) {
    const v = decodeAny(k, blobs.get(k)!, names);
    if (v === null) continue;
    const s = new Set<string>();
    scan(v, new Set(), s);
    for (const x of s) {
      strings.add(x);
      const i = x.indexOf("_$S@");
      if (i >= 0) strings.add(x.slice(0, i));
    }
  }
  const texts: Record<string, Record<string, string>> = {};
  const allTexts: Record<string, number> = {};
  for (const lang of langs) {
    const tk = translationKeys(blobs.keys(), lang);
    if (!tk.length) continue;
    const map = mergeTexts(
      tk.map((k) => decode(blobs.get(k)!) as Record<string, string>),
    );
    allTexts[lang] = map.size;
    const want = looked.get(lang) ?? new Set<string>();
    const out: Record<string, string> = {};
    for (const [k, v] of [...map].sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    )) {
      if (strings.has(k) || want.has(k)) out[k] = v;
    }
    texts[lang] = out;
  }
  return { keys, texts, traced: read.size, allTexts };
}
