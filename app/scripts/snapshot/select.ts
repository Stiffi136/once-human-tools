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
import {
  closeTrees,
  decodeForScan,
  scanValue,
  treesOfBuffs,
} from "../../src/lib/tree-closure";
import { readModule, resolveOpcodes } from "../../src/lib/pymodule";
import {
  FALLBACK_LANG,
  mergeTexts,
  textLookup,
  type TextLookup,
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

export interface Selection {
  /** Kept cache keys (without the translation tables, which become `texts`). */
  keys: Set<string>;
  /** Game texts per language: {text key: text}. */
  texts: Record<string, Record<string, string>>;
  /** Keys that the trace read, before the closure (for the report). */
  traced: number;
  /** Who reads a kept key (traceReads); absent: no page reads it at once (the simulation may). */
  readers: Map<string, Set<Reader>>;
  /** Texts per language before the selection. */
  allTexts: Record<string, number>;
  /** Buff ids that the closure reached (the incremental reading continues from them). */
  reachedBuffs: number[];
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
        if (key.startsWith("derived/"))
          return JSON.parse(new TextDecoder().decode(b)) as Value;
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

/**
 * The readers of the trace: the calculator ("calc", its loaders, the same in its worker), per kind
 * of the knowledge base its list ("list:<kind>", without the filters that read other kinds), those
 * filters ("pending:<kind>"), its entity pages ("entity:<kind>"), the start page ("counts"), the
 * search ("search") and the placeholders of the KB texts ("articles"). The packs are cut by them
 * (packs.ts).
 */
export type Reader = string;

/**
 * Run what the app reads; returns the keys read, the readers of each key (Reader) and the texts
 * looked up per language. Each reader gets a new resolver, so that it reads every key it needs.
 * A reader of a Python module ("module/…") reads the reference modules ("pyref/…") too (data.ts
 * opcodeMap).
 */
export async function traceReads(
  blobs: Map<string, Uint8Array>,
  langs: string[],
  texts?: Record<string, Map<string, string>>,
): Promise<{
  read: Set<string>;
  readers: Map<string, Set<Reader>>;
  looked: Map<string, Set<string>>;
}> {
  const base = blobSource(blobs, texts);
  const readers = new Map<string, Set<Reader>>();
  const pyrefs = [...blobs.keys()].filter((k) => k.startsWith("pyref/"));
  let reader: Reader = "";
  const mark = (key: string) => {
    let s = readers.get(key);
    if (!s) readers.set(key, (s = new Set()));
    s.add(reader);
  };
  const looked = new Map<string, Set<string>>();
  const getTable: GetTable = (key) => {
    mark(key);
    if (key.startsWith("module/")) pyrefs.forEach(mark);
    return base.getTable(key);
  };
  const translator = async (lang: string) => {
    const map = base.textMap(lang);
    if (!map) return null;
    const seen = looked.get(lang) ?? new Set<string>();
    looked.set(lang, seen);
    // like data.ts: a text that the language does not have comes from the English texts, so the
    // snapshot needs the English text of such a key too
    const other = lang === FALLBACK_LANG ? null : base.textMap(FALLBACK_LANG);
    const seenOther = looked.get(FALLBACK_LANG) ?? new Set<string>();
    if (other) looked.set(FALLBACK_LANG, seenOther);
    const t = textLookup(map, other);
    const translate = ((text: string) => {
      const i = text.indexOf("_$S@");
      for (const s of t.origin(text) === "fallback"
        ? [seen, seenOther]
        : [seen]) {
        s.add(text);
        if (i >= 0) s.add(text.slice(0, i));
      }
      return t(text);
    }) as TextLookup;
    translate.origin = t.origin;
    return translate;
  };
  reader = "calc";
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
  for (const kind of KB_KINDS) {
    // the list page: the list, then (the same resolver) the filters that read other kinds
    const lists = new KbResolver(source);
    const entities = new KbResolver(source);
    for (const lang of langs) {
      reader = `list:${kind}`;
      const view = await lists.list(kind, lang, { defer: true });
      reader = `pending:${kind}`;
      await lists.listPending(view, lang);
      reader = `entity:${kind}`;
      for (const row of view.rows)
        await entities.entity({ kind, id: row.id }, lang);
    }
  }
  reader = "counts";
  await new KbResolver(source).counts(KB_KINDS);
  reader = "search";
  const search = new KbResolver(source);
  for (const lang of langs) await search.names(KB_KINDS, lang);
  reader = "articles";
  await checkData(scanContent(), source);
  return { read: new Set(readers.keys()), readers, looked };
}

/**
 * Files that name tables without reading them: validate.ts lists the tables it checks (and the
 * ones the reader cannot decode); enemies.ts names the tables that the extraction makes the enemy
 * catalog of (the app reads only the catalog, "derived/enemies").
 */
const NOT_READERS = new Set(["validate.ts", "enemies.ts"]);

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

export async function selectKeys(
  items: [string, Uint8Array][],
  langs: string[],
): Promise<Selection> {
  const blobs = new Map(items);
  const { read, readers, looked } = await traceReads(blobs, langs);
  const keys = new Set<string>();
  const keep = (k: string) => {
    if (blobs.has(k) && !k.startsWith("translate/")) keys.add(k);
  };
  read.forEach(keep);
  sourceKeys().forEach(keep);
  for (const k of blobs.keys())
    if (FULL_PREFIXES.some((p) => k.startsWith(p))) keep(k);

  // trees: the closure over buff ids (lib/tree-closure.ts, also used by the incremental reading)
  const refs = new Map(
    [...blobs]
      .filter(([k]) => k.startsWith("pyref/"))
      .map(([k, v]) => [k.slice(6), v] as [string, Uint8Array]),
  );
  const names = resolveOpcodes(refs).names;
  const closure = await closeTrees({
    seeds: [...keys],
    trees: treesOfBuffs(
      decode(blobs.get("buff/buff_data")!) as Record<
        string,
        Record<string, Value>
      >,
    ),
    has: (k) => blobs.has(k),
    read: (k) => decodeForScan(k, blobs.get(k)!, names),
  });
  closure.trees.forEach((k) => keys.add(k));

  // game texts: every string of the kept data, and what the trace looked up
  const strings = new Set<string>();
  for (const k of keys) {
    const v = decodeForScan(k, blobs.get(k)!, names);
    if (v === null) continue;
    const s = new Set<string>();
    scanValue(v, new Set(), s);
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
  return {
    keys,
    texts,
    traced: read.size,
    readers,
    allTexts,
    reachedBuffs: [...closure.buffs].sort((x, y) => x - y),
  };
}
