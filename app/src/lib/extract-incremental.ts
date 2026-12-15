/**
 * Incremental reading of the visitor's game files: only what differs from the snapshot of the site
 * is unpacked (docs/data-snapshot.md, "Incremental reading"). Runs in the extraction worker and in
 * Node (tests). The result has the same shape as `extract` and gives the calculator and the
 * knowledge base the same data as a full extraction; it holds the keys of the snapshot (what the app
 * reads) plus every changed or new entry, the logic trees they reach and, after any change, the full
 * translation tables.
 *
 * 1. Read the NPK indexes and pick the winning entry of every wanted path (later archives override
 *    earlier ones, as in `extract`).
 * 2. Compare each winner with the snapshot's source entry of the same path: the same `crc` (checksum
 *    of the unpacked data) and size: "same"; else "changed"; no source entry: "added"; a source entry
 *    without a winner: "removed".
 * 3. Same entries: the blobs come from the snapshot. Changed and added entries are unpacked.
 * 4. The logic trees that changed data reaches (lib/tree-closure.ts, continuing from the buffs the
 *    snapshot reached; only changed entries that the snapshot keeps, i.e. that the app reads, start
 *    the search) are unpacked when the snapshot does not have them.
 * 5. Texts: no change at all: the snapshot's merged texts ("texts/<lang>"); else the translation
 *    tables are unpacked (the snapshot has only the texts it uses).
 * 6. Icons: the located icons whose entries are the same as before come from the own data or the
 *    snapshot (icon-cache.ts: path, crc and size of the .pvr and .pvr.meta entries); the rest is decoded.
 * 7. The enemy catalog (enemies.ts, "derived/enemies"): the snapshot's when none of the keys it was
 *    made of changed, else made again (its tables, trees and body part files unpacked as needed).
 *
 * Anything unexpected gives a fallback reason instead of a result; the worker then extracts fully.
 */
import { sha256Hex } from "./sha256";
import { decode, type Value } from "./bindict";
import {
  checkModules,
  contentFingerprintOf,
  EXE,
  ExtractError,
  EXTRACT_SCHEMA,
  ARCHIVES,
  GAME_LANGS,
  ICON_TABLES,
  metaOf,
  pickEntries,
  readIcons,
  readVersion,
  unpackEntries,
  zstdWithDicts,
  type ExtractOptions,
  type ExtractResult,
  type IncrementalStats,
  type ItemSource,
  type Pick,
} from "./extract";
import type { IconCache } from "./icon-cache";
import { resolveOpcodes } from "./pymodule";
import type { SnapshotData } from "./snapshot";
import { textsKey, type SourceEntry } from "./snapshot-format";
import type { Zstd } from "./zstd";
import { closeTrees, decodeForScan, treesOfBuffs } from "./tree-closure";
import { buildEnemyCatalog, decodeCatalog, encodeCatalog, ENEMY_CATALOG_KEY, ENEMY_PREFIXES } from "./enemies";

const DICT_SIZE = 0x40000;
const LIST_MAX = 200;

export type FallbackReason =
  /** The snapshot was made by another extraction (EXTRACT_SCHEMA) or lacks the languages. */
  | "extract-schema"
  /** The snapshot has no usable sources (an older generator). */
  | "no-sources"
  /** The snapshot files cannot be loaded. */
  | "snapshot-error"
  /** The zstd dictionaries of the executable differ from the snapshot's (another ONCE_HUMAN.exe). */
  | "exe"
  /** The NPK index has no checksum for an entry. */
  | "no-crc";

export type IncrementalOutcome = { ok: true; result: ExtractResult } | { ok: false; reason: FallbackReason; detail: string };

const sha256 = sha256Hex;

const fromSource = (archives: string[], e: SourceEntry): ItemSource => ({
  archive: archives[e[0]],
  path: e[1],
  crc: e[2],
  size: e[3],
  zsize: e[4],
  flags: e[5],
  keys: e[6],
});

/**
 * The tables of `ICON_TABLES` that are neither in `have` nor from the snapshot, unpacked from the
 * game files. A snapshot keeps only the keys the app read when it was made; without this step an
 * incremental reading would not know the icons of a table that the app reads since then.
 */
export async function unpackIconTables(
  have: Map<string, Uint8Array>,
  picks: Map<string, Pick>,
  zstd: Zstd,
): ReturnType<typeof unpackEntries> {
  const missing = Object.values(ICON_TABLES)
    .filter((k) => !have.has(k) && picks.has(k))
    .map((k): [string, Pick] => [k, picks.get(k)!]);
  return unpackEntries(missing, zstd);
}

export async function extractIncremental({
  getFile,
  wasm,
  langs = GAME_LANGS,
  res = [],
  iconCaches = [],
  onProgress = () => {},
  snapshot,
}: ExtractOptions & { snapshot: SnapshotData }): Promise<IncrementalOutcome> {
  const t0 = Date.now();
  const exe = getFile(EXE);
  if (!getFile(ARCHIVES[0])) throw new ExtractError("missing-npk", "script.npk not found");
  if (!exe) throw new ExtractError("missing-exe", "ONCE_HUMAN.exe not found");
  const fail = (reason: FallbackReason, detail: string): IncrementalOutcome => ({ ok: false, reason, detail });
  const m = snapshot.manifest;
  if (m.extractSchema !== EXTRACT_SCHEMA) {
    return fail("extract-schema", `snapshot extraction ${m.extractSchema ?? "?"}, app ${EXTRACT_SCHEMA}`);
  }
  if (!langs.every((l) => m.langs.includes(l))) return fail("extract-schema", `snapshot languages ${m.langs.join(",")}`);

  // 1. indexes and the snapshot's sources
  onProgress({ step: "index", done: 0 });
  let sources;
  let index;
  try {
    [sources, index] = await Promise.all([snapshot.sources(), snapshot.index()]);
  } catch (e) {
    return fail("snapshot-error", String((e as Error)?.message || e));
  }
  if (!sources.reachedBuffs) return fail("no-sources", "the snapshot has no closure of the trees");
  const [picks, { raw: versionRaw, version }] = await Promise.all([pickEntries(getFile, langs), readVersion(getFile)]);
  onProgress({ step: "index", done: 0.5 });

  // the dictionaries: the same executable as the snapshot's
  if (!sources.dicts.length) return fail("exe", "the snapshot names no dictionaries");
  for (const d of sources.dicts) {
    if (d.offset + DICT_SIZE > exe.size) return fail("exe", "ONCE_HUMAN.exe is shorter than before");
    const hash = await sha256(new Uint8Array(await exe.slice(d.offset, d.offset + DICT_SIZE).arrayBuffer()));
    if (hash === null) return fail("exe", "no SHA-256 in this browser (not a secure context)");
    if (hash !== d.sha256) return fail("exe", `the dictionary at ${d.offset} differs`);
  }

  // 2. compare the winners with the snapshot's sources
  const npk = new Set(ARCHIVES);
  const byPath = new Map<string, SourceEntry>();
  for (const e of sources.entries) if (npk.has(sources.archives[e[0]])) byPath.set(e[1], e);
  const same: [string, Pick, SourceEntry][] = [];
  const changed: [string, Pick][] = [];
  const added: [string, Pick][] = [];
  const winners = new Set<string>();
  for (const [key, p] of picks) {
    winners.add(p.entry.path);
    const src = byPath.get(p.entry.path);
    if (!src) added.push([key, p]);
    else if (p.entry.crc === undefined || src[2] === null) return fail("no-crc", p.entry.path);
    else if (src[2] === p.entry.crc && src[3] === p.entry.size) same.push([key, p, src]);
    else changed.push([key, p]);
  }
  const removed = [...byPath.keys()].filter((path) => !winners.has(path));
  const anyChange = changed.length + added.length + removed.length > 0;
  onProgress({ step: "index", done: 1 });

  // 3. same entries from the snapshot, changed and added ones unpacked
  const result = new Map<string, Uint8Array>();
  const origin = new Map<string, "snapshot" | "unpacked">();
  const itemSources: ItemSource[] = [];
  const takeKeys = same.flatMap(([, , src]) => src[6].filter((k) => index.has(k)));
  const taken = await snapshot.getBlobs(takeKeys);
  takeKeys.forEach((k, i) => {
    result.set(k, taken[i]!.slice());
    origin.set(k, "snapshot");
  });
  for (const [, , src] of same) if (src[6].some((k) => index.has(k))) itemSources.push(fromSource(sources.archives, src));

  const isText = (k: string) => k.startsWith("translate/");
  const toUnpack = [...changed, ...added].filter(([k]) => !isText(k));
  if (anyChange) toUnpack.push(...[...picks].filter(([k]) => isText(k)));
  const { zstd } = await zstdWithDicts(exe, wasm, undefined, sources.dicts.map((d) => d.offset));
  const unpacked = await unpackEntries(toUnpack, zstd, (done) => onProgress({ step: "tables", done: done * 0.8 }));
  const failed = unpacked.failed;
  itemSources.push(...unpacked.sources);
  for (const [k, b] of unpacked.items) {
    result.set(k, b);
    origin.set(k, "unpacked");
  }
  // the tables that name icons: also the ones the snapshot does not hold (a snapshot made before the
  // app read them, e.g. the keyword table), or their icons would not be wanted
  if (res.length) {
    const more = await unpackIconTables(result, picks, zstd);
    failed.push(...more.failed);
    itemSources.push(...more.sources);
    for (const [k, b] of more.items) {
      result.set(k, b);
      origin.set(k, "unpacked");
    }
  }

  // 4. the trees that changed data reaches
  const opcodeNames = resolveOpcodes(
    new Map([...result].filter(([k]) => k.startsWith("pyref/")).map(([k, v]) => [k.slice(6), v] as [string, Uint8Array])),
  ).names;
  const buffBlob = result.get("buff/buff_data");
  let closure = 0;
  if (buffBlob && anyChange) {
    const extra = new Map<string, Uint8Array>();
    const closed = await closeTrees({
      // what the app reads (the snapshot's keys) and changed: other changed tables are kept, but
      // they are no reason to keep a tree, as in the generator
      seeds: changed.map(([k]) => k).filter((k) => index.has(k) && result.has(k)),
      ids: sources.reachedBuffs,
      trees: treesOfBuffs(decode(buffBlob) as Record<string, Record<string, Value>>),
      has: (k) => picks.has(k),
      // a tree from the snapshot was scanned when the snapshot was made
      skip: (k) => origin.get(k) === "snapshot",
      read: async (k) => {
        let blob = result.get(k);
        if (!blob) {
          const got = await unpackEntries([[k, picks.get(k)!]], zstd);
          failed.push(...got.failed);
          itemSources.push(...got.sources);
          blob = got.items.find(([x]) => x === k)?.[1];
          if (!blob) return null;
          extra.set(k, blob);
        }
        return decodeForScan(k, blob, opcodeNames);
      },
    });
    for (const [k, b] of extra) {
      if (!closed.trees.has(k)) continue;
      result.set(k, b);
      origin.set(k, "unpacked");
      closure++;
    }
  }
  onProgress({ step: "tables", done: 0.9 });

  // 7. the enemy catalog: the snapshot's, or made again when a key it was made of changed
  {
    const removedKeys = new Set(removed.flatMap((path) => byPath.get(path)?.[6] ?? []));
    const touched = new Set([...changed, ...added].map(([k]) => k));
    let catalog: Uint8Array | null = null;
    if (index.has(ENEMY_CATALOG_KEY)) {
      const [blob] = await snapshot.getBlobs([ENEMY_CATALOG_KEY]);
      const c = blob ? decodeCatalog(blob) : null;
      const stale =
        !c ||
        c.inputs.some((k) => touched.has(k) || removedKeys.has(k)) ||
        [...touched].some((k) => ENEMY_PREFIXES.some((p) => k.startsWith(p)));
      if (c && !stale) catalog = blob!.slice();
    }
    if (catalog) {
      result.set(ENEMY_CATALOG_KEY, catalog);
      origin.set(ENEMY_CATALOG_KEY, "snapshot");
    } else {
      try {
        const c = await buildEnemyCatalog(async (k) => {
          let blob = result.get(k);
          if (!blob && picks.has(k)) {
            const got = await unpackEntries([[k, picks.get(k)!]], zstd);
            failed.push(...got.failed);
            itemSources.push(...got.sources);
            blob = got.items.find(([x]) => x === k)?.[1];
            if (blob) {
              result.set(k, blob);
              origin.set(k, "unpacked");
            }
          }
          return blob ? decode(blob) : null;
        });
        result.set(ENEMY_CATALOG_KEY, encodeCatalog(c));
        origin.set(ENEMY_CATALOG_KEY, "unpacked");
      } catch (err) {
        failed.push([ENEMY_CATALOG_KEY, String((err as Error).message || err)]);
      }
    }
  }

  // 5. texts: unchanged game files keep the snapshot's merged texts
  if (!anyChange) {
    const keys = langs.map(textsKey);
    const blobs = await snapshot.getBlobs(keys);
    keys.forEach((k, i) => {
      if (blobs[i]) {
        result.set(k, blobs[i]!.slice());
        origin.set(k, "snapshot");
      }
    });
  }
  const items = [...result];
  checkModules(items, failed);
  onProgress({ step: "tables", done: 1 });

  // 6. icons: the ones with the same entries as before come from the own data or the snapshot
  let icons: [string, Uint8Array][] | null = null;
  let iconsWanted = 0;
  let iconStats = {};
  if (res.length) {
    const snapshotCache: IconCache = {
      sources: sources.entries.filter((e) => e[6].some((k) => k.startsWith("icon/"))).map((e) => fromSource(sources.archives, e)),
      get: (keys) => snapshot.getIcons(keys),
    };
    const r = await readIcons(result, res, zstd, [...iconCaches, snapshotCache], (done) => onProgress({ step: "icons", done }));
    icons = r.icons;
    iconsWanted = r.wanted;
    iconStats = { iconsReused: r.reused, iconsDecoded: r.decoded };
    failed.push(...r.failed);
    itemSources.push(...r.sources);
  }

  const list = (xs: string[]) => xs.slice(0, LIST_MAX);
  const stats: IncrementalStats = {
    snapshot: m.id,
    snapshotSvn: m.game.svn,
    same: same.length,
    changed: changed.length,
    added: added.length,
    removed: removed.length,
    fromSnapshot: [...origin.values()].filter((o) => o === "snapshot").length,
    unpacked: [...origin.values()].filter((o) => o === "unpacked").length,
    closure,
    changedPaths: list(changed.map(([, p]) => p.entry.path).sort()),
    addedPaths: list(added.map(([, p]) => p.entry.path).sort()),
    removedPaths: list(removed.sort()),
  };
  const meta = {
    ...metaOf(items, icons, {
      fingerprint: contentFingerprintOf(picks, versionRaw, res, langs),
      version,
      langs,
      failed,
      res: res.length,
      iconsWanted,
      t0,
    }),
    ...iconStats,
    mode: "incremental" as const,
    gameTables: [...picks.keys()].filter((k) => !/^(translate|module|pyref)\//.test(k)).length,
    incremental: stats,
  };
  return { ok: true, result: { meta, items, icons, sources: itemSources, dicts: sources.dicts.map(({ offset, id }) => ({ offset, id })) } };
}
