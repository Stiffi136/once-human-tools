/**
 * A data source over a set of blobs, independent of the data in use: the snapshot, one slot of
 * IndexedDB, or blobs in memory. The diff of the data page reads two versions at once with it
 * (data.ts only reads the data in use). The same decoding as data.ts: bindict blobs, Python modules
 * with the opcode mapping of the reference modules, game texts from the translation tables or from
 * a merged map ("texts/<lang>", the snapshot and the incremental reading). No DOM.
 */
import { decode, isCompactKey, type Value } from "./bindict";
import { mergeTexts, textLookup, translationKeys } from "./game-texts";
import type { KbDataSource, KbSourceInfo } from "./kb/source";
import { readModule, REFERENCE_MODULES, resolveOpcodes, type OpcodeMap } from "./pymodule";
import { textsKey } from "./snapshot-format";
import type { GetTable } from "./weapons";

/** Blobs of one data version. */
export interface BlobStore {
  /** All cache keys. */
  keys(): Promise<string[]>;
  getBlobs(keys: string[]): Promise<(Uint8Array | undefined)[]>;
  /** The merged game texts of a language, when the store has them as one map (the snapshot). */
  texts?(lang: string): Promise<Map<string, string> | null>;
}

export interface BlobSource extends KbDataSource {
  getTable: GetTable;
  /** The game texts of a language as one map; null: none. */
  textMap(lang: string): Promise<Map<string, string> | null>;
}

/** A store of blobs in memory (tests, the incremental reading). */
export function memoryStore(blobs: Map<string, Uint8Array>, texts?: Record<string, Map<string, string>>): BlobStore {
  return {
    keys: async () => [...blobs.keys()],
    getBlobs: async (keys) => keys.map((k) => blobs.get(k)),
    ...(texts ? { texts: async (lang: string) => texts[lang] ?? null } : {}),
  };
}

/** The texts of a language from a store: its map, a "texts/<lang>" JSON blob, or the translation tables. */
async function storeTexts(store: BlobStore, keys: string[], lang: string): Promise<Map<string, string> | null> {
  if (store.texts) return store.texts(lang);
  if (keys.includes(textsKey(lang))) {
    const [blob] = await store.getBlobs([textsKey(lang)]);
    return blob ? new Map(Object.entries(JSON.parse(new TextDecoder().decode(blob)) as Record<string, string>)) : null;
  }
  const tk = translationKeys(keys, lang);
  if (!tk.length) return null;
  const blobs = await store.getBlobs(tk);
  return mergeTexts(blobs.filter((b): b is Uint8Array => !!b).map((b) => decode(b) as Record<string, string>));
}

export function blobSource(
  store: BlobStore,
  info: KbSourceInfo | null = { id: "blobs", svn: null, date: "", origin: "own" },
): BlobSource {
  let keysP: Promise<string[]> | null = null;
  const allKeys = () => (keysP ??= store.keys());
  let opcodes: Promise<OpcodeMap> | null = null;
  const opcodeMap = () =>
    (opcodes ??= (async () => {
      const blobs = await store.getBlobs(REFERENCE_MODULES.map((r) => "pyref/" + r.key));
      const refs = new Map<string, Uint8Array>();
      REFERENCE_MODULES.forEach((r, i) => {
        const b = blobs[i];
        if (b) refs.set(r.key, b);
      });
      return resolveOpcodes(refs);
    })());
  const tables = new Map<string, Promise<Value>>();
  const getTable: GetTable = (key) => {
    let t = tables.get(key);
    if (!t) {
      t = (async () => {
        const [blob] = await store.getBlobs([key]);
        if (!blob) throw new Error(`table ${key} is not in the cache`);
        if (key.startsWith("module/")) return readModule(blob, (await opcodeMap()).names) as Value;
        if (key.startsWith("derived/")) return JSON.parse(new TextDecoder().decode(blob)) as Value;
        return decode(blob, { compact: isCompactKey(key) });
      })();
      tables.set(key, t);
    }
    return t;
  };
  const maps = new Map<string, Promise<Map<string, string> | null>>();
  const textMap = (lang: string) => {
    let m = maps.get(lang);
    if (!m) maps.set(lang, (m = allKeys().then((keys) => storeTexts(store, keys, lang))));
    return m;
  };
  return {
    info: async () => info,
    getTable,
    keys: async (prefix) => (await allKeys()).filter((k) => k.startsWith(prefix)).sort(),
    translator: async (lang) => {
      const m = await textMap(lang);
      return m ? textLookup(m) : null;
    },
    textMap,
  };
}
