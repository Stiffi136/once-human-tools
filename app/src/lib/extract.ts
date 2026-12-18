/**
 * Extract the game data tables from a Once Human installation.
 * Runs in a worker (browser) or in Node (tests). No DOM access.
 *
 * Output items (key -> bindict blob):
 *   "data/<table>"        game_common/data/<table>.pyc
 *   "client/<table>"      client_data/<table>.pyc (client-side tables, e.g. bullet patterns)
 *   "buff/<table>"        game_common/data/buff/<table>.pyc (buff_data*: life time, stacks, logic tree)
 *   "tree/<name>"         game_common/data/logic_tree/buff_*.pyc (buff behaviour graphs) and
 *                         behavior_sco_me*.pyc (behaviour trees of the deviations, see deviations.ts)
 *                         and behavior_player_me*.pyc (logic trees of the player's deviation skills)
 *                         and behavior_player_throw_*.pyc (the units that thrown items create, units.ts)
 *   "data/unit_data/base_npc_data"  game_common/data/unit_data/base_npc_data.pyc (units: the combat
 *                         unit of a deviation, the prototype of a codex entry)
 *   "data/unit_triggers/<name>"  game_common/data/unit_triggers/<name>.pyc (the body parts of the enemies)
 *   "derived/enemies"     the enemy catalog (JSON, enemies.ts): made from the enemy tables, not a
 *                         file of the game; the snapshot keeps it instead of the 116,000 HP rows
 *   "behavior/player/<name>"  game_common/data/behavior/player/me*.pyc (the player's skills with a
 *                         deviation: cooldown, charges, animation; compact bindict layout, see
 *                         bindict.ts DecodeOptions.compact)
 *   "behavior/sco_me<NN>…/<name>"  game_common/data/behavior/sco_me<NN>…/<name>.pyc (the behaviours of the
 *                         deviations' summons: timeline, cooldown, the trees they start; compact)
 *   "behavior/ai_behavior_map"  game_common/data/behavior/ai_behavior_map.pyc (AI name -> sub AIs and
 *                         behaviours; compact)
 *   "translate/<file>"    translate/<file>.pyc (only the chosen languages)
 *   "module/<name>"       game_common/data/<name>.pyc that is plain Python code, not a bindict
 *                         (global_params_data, ...), and game_common/data/formula_data/*.pyc:
 *                         the .pyc bytes; read with moduleByKey (data.ts, pymodule.ts)
 *   "pyref/<name>"        standard library modules of the game: reference for the opcode
 *                         mapping of the module reader (see pymodule.ts)
 *
 * Besides, the icons of weapons and mods come from the resource archives
 * (res_normal_pack_N.npk): PNG bytes by key "icon/<name>" (see icons.ts).
 */
import { readIndex, type NpkEntry } from "./npk";
import { Zstd } from "./zstd";
import { bindictBlob } from "./marshal";
import { decode, type Value } from "./bindict";
import { readModule, REFERENCE_MODULES, resolveOpcodes } from "./pymodule";
import { reuseIcons, type IconCache } from "./icon-cache";
import { collectIconNames, locateIcons, RES_ARCHIVE, unpackIcons, type IconLocation } from "./icons";
import { catalogItem, ENEMY_CATALOG_KEY } from "./enemies";

/** Later archives override earlier ones (patch overlays). */
export const ARCHIVES = ["script.npk", "Documents/script.npk", "Documents/patch.npk"];
export const EXE = "ONCE_HUMAN.exe";
export const VERSION_FILE = "package__npk__version__bin";
export const NEEDED_FILES = [...ARCHIVES, EXE, VERSION_FILE];
/** Game text languages we keep. */
export const GAME_LANGS = ["en", "de"];

const REF_FILES = new Map(REFERENCE_MODULES.map((r) => [r.file, r.key]));

const DICT_MAGIC = [0x37, 0xa4, 0x30, 0xec];
const DICT_SIZE = 0x40000;
const CHUNK = 8 << 20;

/** A Blob or File (lastModified is optional). */
export interface InputFile {
  size: number;
  lastModified?: number;
  slice(start: number, end: number): Blob;
}
export type GetFile = (relPath: string) => InputFile | null;

export interface ExtractMeta {
  fingerprint: string;
  svn: number | null;
  packageType: string | null;
  langs: string[];
  tables: number;
  translations: number;
  /** Python data modules (key "module/..."): read by moduleByKey. */
  modules: number;
  failed: [string, string][];
  bytes: number;
  /** Resource archives found in the game folder (0: no icons were read). */
  resArchives: number;
  /** Icons that the weapon and mod tables reference, icons stored, their size in bytes. */
  iconsWanted: number;
  icons: number;
  iconBytes: number;
  /** Icons taken from a cache (the same .pvr entries as before: no decoding) and icons decoded. */
  iconsReused?: number;
  iconsDecoded?: number;
  seconds: number;
  extractedAt: string;
  /** "full": every wanted entry was unpacked; "incremental": only what differs from the snapshot. */
  mode?: "full" | "incremental";
  /** Tables in the game files (wanted entries without texts and modules); `tables` counts the stored ones. */
  gameTables?: number;
  /** Incremental reading: what came from the snapshot and what was unpacked (extract-incremental.ts). */
  incremental?: IncrementalStats;
  /** A full reading although the site has a snapshot: why ("asked", "exe", "extract-schema" …). */
  fallback?: string;
}

/** What an incremental reading did (see extract-incremental.ts). */
export interface IncrementalStats {
  /** Id and game version of the snapshot it started from. */
  snapshot: string;
  snapshotSvn: number | null;
  /** Wanted entries of the game files: the same as in the snapshot, changed, new, gone. */
  same: number;
  changed: number;
  added: number;
  removed: number;
  /** Items taken from the snapshot, items unpacked from the game files (with the closure of the trees and the texts). */
  fromSnapshot: number;
  unpacked: number;
  /** Logic trees added because changed data reaches them. */
  closure: number;
  /** Paths of the changed, new and removed entries (the first 200 of each). */
  changedPaths: string[];
  addedPaths: string[];
  removedPaths: string[];
}

/**
 * Where an extracted item came from: the winning entry of the archives (a later archive overrides
 * an earlier one) and the cache keys made from it. The snapshot keeps these, so that a later
 * reading can tell changed entries from the index alone (see docs/data-snapshot.md).
 */
export interface ItemSource {
  /** Archive, relative to the game folder ("script.npk", "Documents/patch.npk", "res_normal_pack_3.npk"). */
  archive: string;
  /** Entry path in the archive ("/" separators). */
  path: string;
  /** NPK index: checksum and size of the unpacked data, size of the stored bytes, compression. */
  crc: number | null;
  size: number;
  zsize: number;
  flags: number;
  /** Cache keys made from the entry; empty when it failed or gave nothing. */
  keys: string[];
}

/** The zstd dictionaries in the executable: offset and dictionary id. */
export interface DictSource {
  offset: number;
  id: number;
}

export interface Progress {
  /** "index": the incremental reading compares the indexes with the snapshot (instead of "exe"). */
  step: "index" | "exe" | "tables" | "icons" | "check" | "save";
  done: number; // 0..1
}

export class ExtractError extends Error {
  constructor(
    readonly code: "missing-npk" | "missing-exe",
    message: string,
  ) {
    super(message);
  }
}

async function readRange(blob: InputFile, off: number, len: number): Promise<Uint8Array> {
  return new Uint8Array(await blob.slice(off, off + len).arrayBuffer());
}

/** Inflate zlib data (the version file). */
async function inflate(bytes: Uint8Array): Promise<Uint8Array> {
  const ds = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate"));
  return new Uint8Array(await new Response(ds).arrayBuffer());
}

/** Offsets of the raw zstd dictionaries embedded in the game executable. */
export async function findDictOffsets(exe: InputFile, onProgress?: (done: number) => void): Promise<number[]> {
  const found: number[] = [];
  for (let off = 0; off < exe.size; off += CHUNK) {
    const buf = await readRange(exe, off, CHUNK + 3);
    for (let i = buf.indexOf(DICT_MAGIC[0]); i >= 0 && i < CHUNK; i = buf.indexOf(DICT_MAGIC[0], i + 1)) {
      if (buf[i + 1] === DICT_MAGIC[1] && buf[i + 2] === DICT_MAGIC[2] && buf[i + 3] === DICT_MAGIC[3]) {
        found.push(off + i);
      }
    }
    onProgress?.(Math.min(1, (off + CHUNK) / exe.size));
  }
  return found.filter((pos) => pos + DICT_SIZE <= exe.size);
}

/** Dictionary id of a raw zstd dictionary (after the magic). */
export const dictId = (d: Uint8Array): number => new DataView(d.buffer, d.byteOffset, 8).getUint32(4, true);

/** All raw zstd dictionaries embedded in the game executable. */
export async function findDicts(exe: InputFile, onProgress?: (done: number) => void): Promise<Uint8Array[]> {
  return readDicts(exe, await findDictOffsets(exe, onProgress));
}

async function readDicts(exe: InputFile, found: number[]): Promise<Uint8Array[]> {
  const dicts: Uint8Array[] = [];
  for (const pos of found) {
    if (pos + DICT_SIZE <= exe.size) dicts.push(await readRange(exe, pos, DICT_SIZE));
  }
  return dicts;
}

/** The cache key of an archive path, or null if the app does not keep it. */
export function wanted(path: string, langs: string[]): string | null {
  const ref = REF_FILES.get(path);
  if (ref) return "pyref/" + ref;
  if (
    path.startsWith("game_common/data/formula_data/") &&
    path.endsWith(".pyc") &&
    path.split("/").length === 4 &&
    !path.endsWith("/__init__.pyc")
  ) {
    return "module/formula_data/" + path.slice(30, -4);
  }
  if (path.startsWith("game_common/data/") && path.endsWith(".pyc") && path.split("/").length === 3) {
    return "data/" + path.slice(17, -4);
  }
  if (path.startsWith("client_data/") && path.endsWith(".pyc") && path.split("/").length === 2) {
    return "client/" + path.slice(12, -4);
  }
  if (path.startsWith("game_common/data/buff/") && path.endsWith(".pyc") && path.split("/").length === 4) {
    return "buff/" + path.slice(22, -4);
  }
  if (path.startsWith("game_common/data/logic_tree/buff_") && path.endsWith(".pyc") && path.split("/").length === 4) {
    return "tree/" + path.slice(28, -4);
  }
  // behaviour trees of the deviations (their attacks and debuffs), the logic trees of the player's
  // skills with a deviation (behavior_player_me*: hits, buffs) and the unit table of the deviations
  if (
    (path.startsWith("game_common/data/logic_tree/behavior_sco_me") ||
      path.startsWith("game_common/data/logic_tree/behavior_player_me")) &&
    path.endsWith(".pyc") &&
    path.split("/").length === 4
  ) {
    return "tree/" + path.slice(28, -4);
  }
  // the logic trees of the items that the player throws (behavior_player_throw_*: the units they create)
  if (
    path.startsWith("game_common/data/logic_tree/behavior_player_throw_") &&
    path.endsWith(".pyc") &&
    path.split("/").length === 4
  ) {
    return "tree/" + path.slice(28, -4);
  }
  if (path === "game_common/data/unit_data/base_npc_data.pyc") return "data/unit_data/base_npc_data";
  // the body parts of the enemies (unit_trigger_file of combat_prototype_data): read by the enemy catalog
  if (/^game_common\/data\/unit_triggers\/[^/]+\.pyc$/.test(path) && !path.endsWith("/__init__.pyc"))
    return "data/unit_triggers/" + path.slice(31, -4);
  if (/^game_common\/data\/behavior\/player\/me\d+_[^/]*\.pyc$/.test(path)) return "behavior/player/" + path.slice(33, -4);
  // the behaviours of the deviations' summons (behavior/sco_me*/: timeline, cd, the trees they start) and
  // the AI map (AI name -> its behaviours), see deviations.ts summonRuns
  if (/^game_common\/data\/behavior\/sco_me[^/]*\/[^/]+\.pyc$/.test(path) && !path.endsWith("/__init__.pyc"))
    return "behavior/" + path.slice(26, -4);
  if (path === "game_common/data/behavior/ai_behavior_map.pyc") return "behavior/ai_behavior_map";
  const m = /^translate\/(translate_data_([a-z_]+?)(?:_v\d+)?)\.pyc$/.exec(path);
  if (m && langs.includes(m[2])) return "translate/" + m[1];
  return null;
}

/** The resource archives among the given files (key = path relative to the game folder). */
export function resArchives<T>(files: Record<string, T>): [string, T][] {
  const naturalOrder = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });
  return Object.keys(files)
    .filter((k) => RES_ARCHIVE.test(k))
    .sort(naturalOrder)
    .map((k) => [k, files[k]]);
}

/** Version of the extraction's output: increase it when `extract` makes other items from the same
 * game files (new key prefix, other blob format). It is part of the fingerprint, so a stored version
 * is read again by a new app, and a snapshot of another extraction is not used for incremental reading.
 * 1: the first app; 2: content fingerprint, texts/<lang> of the incremental reading; 3: the icon
 * sources are stored with the icons (icon pack, icons not decoded again); 4: the enemy catalog
 * ("derived/enemies") and the body part files ("data/unit_triggers/…"); 5: the behaviours of the summons
 * ("behavior/sco_me…/…") and the AI map ("behavior/ai_behavior_map"); 6: other reference modules
 * ("pyref/…", opcode-map.json: most standard library modules are "LPY6" files from game version 2491297)
 * and the enemy catalog with the zigzag ints of bindict (0x11). More icon names (new
 * folders in icons.ts) need no new version: the stored icons stay valid, a new reading adds the rest. */
export const EXTRACT_SCHEMA = 6;

/**
 * The oldest EXTRACT_SCHEMA whose icon packs this app takes: the icons and their sources are the same
 * since 3 (4 added the enemy catalog, no icon). Increase it when the icons or their sources change.
 */
export const ICON_PACK_EXTRACT_MIN = 3;

/** The winning entry of a wanted path: later archives override earlier ones. */
export interface Pick {
  file: InputFile;
  entry: NpkEntry;
  archive: string;
}

/** Read the indexes of the archives and pick the entry of every wanted cache key. */
export async function pickEntries(getFile: GetFile, langs: string[] = GAME_LANGS): Promise<Map<string, Pick>> {
  const pick = new Map<string, Pick>();
  for (const name of ARCHIVES) {
    const f = getFile(name);
    if (!f) continue;
    const entries = await readIndex((o, l) => readRange(f, o, l), f.size);
    for (const e of entries) {
      const key = wanted(e.path, langs);
      if (key && e.size) pick.set(key, { file: f, entry: e, archive: name });
    }
  }
  return pick;
}

/** The version file: its raw bytes and the parsed JSON (svn_no, package_type). */
export async function readVersion(
  getFile: GetFile,
): Promise<{ raw: Uint8Array | null; version: { svn_no?: number; package_type?: string } | null }> {
  const vf = getFile(VERSION_FILE);
  if (!vf) return { raw: null, version: null };
  const raw = await readRange(vf, 0, vf.size);
  try {
    return { raw, version: JSON.parse(new TextDecoder().decode(await inflate(raw))) };
  } catch {
    return { raw, version: null };
  }
}

/** A 64-bit hash (two FNV-1a, hex): stable in the browser and in Node, no crypto needed. */
export function hash64(parts: Iterable<string | Uint8Array>): string {
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ 0x9e3779b9;
  const enc = new TextEncoder();
  for (const p of parts) {
    const bytes = typeof p === "string" ? enc.encode(p + "\n") : p;
    for (let i = 0; i < bytes.length; i++) {
      a = Math.imul(a ^ bytes[i], 0x01000193);
      b = Math.imul(b ^ bytes[i], 0x01000193) ^ (b >>> 13);
    }
  }
  return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0");
}

/**
 * Fingerprint of the content of the game files: the extraction schema, the languages, the version
 * file and, per wanted cache key, the checksum (`crc`) and size of the winning entry of the NPK
 * index. Files that were only copied or touched keep it; any change of a wanted entry changes it.
 * The 500+ resource archives are not read for it: count, total size and newest modification time.
 */
export function contentFingerprintOf(
  picks: Map<string, Pick>,
  versionRaw: Uint8Array | null,
  res: [string, InputFile][] = [],
  langs: string[] = GAME_LANGS,
): string {
  const keys = [...picks.keys()].sort();
  const h = hash64([
    `schema ${EXTRACT_SCHEMA}`,
    `langs ${langs.join(",")}`,
    versionRaw ?? "no version file",
    ...keys.map((k) => {
      const e = picks.get(k)!.entry;
      return `${k}:${e.crc ?? "?"}:${e.size}`;
    }),
  ]);
  const size = res.reduce((s, [, f]) => s + f.size, 0);
  const newest = res.reduce((m, [, f]) => Math.max(m, f.lastModified ?? 0), 0);
  return `c${EXTRACT_SCHEMA}:${keys.length}:${h}|res:${res.length}:${size}:${newest}`;
}

/** The content fingerprint of the given files (reads the NPK indexes, about 10 MB). */
export async function contentFingerprint(
  getFile: GetFile,
  res: [string, InputFile][] = [],
  langs: string[] = GAME_LANGS,
): Promise<string> {
  const [picks, { raw }] = await Promise.all([pickEntries(getFile, langs), readVersion(getFile)]);
  return contentFingerprintOf(picks, raw, res, langs);
}

export interface ExtractOptions {
  getFile: GetFile;
  wasm: BufferSource;
  langs?: string[];
  /** Resource archives with the icons (see `resArchives`); none: no icons. */
  res?: [string, InputFile][];
  /** Icons made before (own data, snapshot): an icon with the same entries is not decoded again. */
  iconCaches?: IconCache[];
  onProgress?: (p: Progress) => void;
}

/** What an extraction gives (full or incremental). */
export interface ExtractResult {
  meta: ExtractMeta;
  items: [string, Uint8Array][];
  /** PNG bytes by key "icon/<name>"; null if there were no resource archives. */
  icons: [string, Uint8Array][] | null;
  /** The source of every entry that was read (tables, modules, texts, icons). */
  sources: ItemSource[];
  dicts: DictSource[];
}

/**
 * Read every Python data module once: finds out now (and not when the data is used) if the opcode
 * mapping is wrong or a module does more than build data. Problems go to `failed`.
 */
export function checkModules(items: [string, Uint8Array][], failed: [string, string][]): void {
  const refs = new Map(items.filter(([k]) => k.startsWith("pyref/")).map(([k, v]) => [k.slice(6), v]));
  const map = resolveOpcodes(refs);
  if (map.status.problem) failed.push(["opcode-map", map.status.problem]);
  for (const [key, pyc] of items) {
    if (!key.startsWith("module/")) continue;
    try {
      readModule(pyc, map.names);
    } catch (err) {
      failed.push([key, String((err as Error).message || err)]);
    }
  }
}

export const sourceOf = (archive: string, e: NpkEntry, keys: string[]): ItemSource => ({
  archive,
  path: e.path,
  crc: e.crc ?? null,
  size: e.size,
  zsize: e.zsize,
  flags: e.flags,
  keys,
});

/** The zstd decoder with the dictionaries of the executable. */
export async function zstdWithDicts(
  exe: InputFile,
  wasm: BufferSource,
  onProgress?: (done: number) => void,
  offsets?: number[],
): Promise<{ zstd: Zstd; dicts: DictSource[]; bytes: Uint8Array[] }> {
  const zstd = await Zstd.create(wasm);
  const dictOffsets = offsets ?? (await findDictOffsets(exe, onProgress));
  const bytes = await readDicts(exe, dictOffsets);
  for (const d of bytes) zstd.addDict(d);
  return { zstd, dicts: dictOffsets.map((offset, i) => ({ offset, id: dictId(bytes[i]) })), bytes };
}

/**
 * Read, decompress and unwrap entries; nearby entries of one archive are read in one go.
 * A data module that is no bindict becomes "module/<name>".
 */
export async function unpackEntries(
  picks: [string, Pick][],
  zstd: Zstd,
  onDone: (done: number) => void = () => {},
): Promise<{ items: [string, Uint8Array][]; failed: [string, string][]; sources: ItemSource[] }> {
  const jobs = [...picks].sort((a, b) =>
    a[1].archive === b[1].archive ? a[1].entry.offset - b[1].entry.offset : a[1].archive < b[1].archive ? -1 : 1,
  );
  const items: [string, Uint8Array][] = [];
  const failed: [string, string][] = [];
  const sources: ItemSource[] = [];
  let i = 0;
  while (i < jobs.length) {
    const { file, archive, entry: first } = jobs[i][1];
    let j = i;
    let end = first.offset + first.zsize;
    while (
      j + 1 < jobs.length &&
      jobs[j + 1][1].archive === archive &&
      jobs[j + 1][1].entry.offset + jobs[j + 1][1].entry.zsize - first.offset <= CHUNK
    ) {
      j++;
      end = Math.max(end, jobs[j][1].entry.offset + jobs[j][1].entry.zsize);
    }
    const buf = await readRange(file, first.offset, end - first.offset);
    for (let k = i; k <= j; k++) {
      const [key, { entry: e, archive: from }] = jobs[k];
      const src = sourceOf(from, e, []);
      sources.push(src);
      try {
        const raw = buf.subarray(e.offset - first.offset, e.offset - first.offset + e.zsize);
        const pyc = e.flags === 0 ? raw : zstd.decompress(raw, e.size);
        if (key.startsWith("module/") || key.startsWith("pyref/")) {
          items.push([key, pyc.slice()]);
          src.keys.push(key);
          continue;
        }
        const blob = bindictBlob(pyc);
        if (blob) {
          items.push([key, blob.slice()]);
          src.keys.push(key);
        } else if (key.startsWith("data/") && !key.endsWith("/__init__")) {
          items.push(["module/" + key.slice(5), pyc.slice()]);
          src.keys.push("module/" + key.slice(5));
        }
      } catch (err) {
        failed.push([key, String((err as Error).message || err)]);
      }
    }
    i = j + 1;
    onDone(i / jobs.length);
  }
  return { items, failed, sources };
}

/**
 * Add the enemy catalog (enemies.ts) made from the extracted tables: a compact item that the app
 * reads instead of the enemy tables. A failure is a warning of the validation (`failed`).
 */
export async function addEnemyCatalog(items: [string, Uint8Array][], failed: [string, string][]): Promise<void> {
  const map = new Map(items);
  try {
    const item = await catalogItem((k) => map.get(k));
    if (item) items.push(item);
  } catch (err) {
    failed.push([ENEMY_CATALOG_KEY, String((err as Error).message || err)]);
  }
}

/** The tables whose rows name icons, by the field of `collectIconNames` (cache keys). */
export const ICON_TABLES = {
  blueprints: "data/gun_blueprint_data",
  items: "data/item_data",
  mods: "data/new_mod_property_data",
  modEntries: "data/mod_entry_data",
  armorBlueprints: "data/equip_blueprint_data",
  hideChoices: "data/forge_choice_material_data",
  cradle: "data/cradle_override_entry_data",
  deviations: "data/deviation_base_data",
  deviationConfigs: "data/deviation_combat_config_data",
  calibPrints: "data/gun_correct_print_data",
  itemUse: "data/item_use_para_data",
  buffLevels: "data/buff_level_data",
  keywordTabs: "client/effect_keyword_tab_config_data",
  enemyBook: "data/book_collect_model_unit_2_no_data",
  // ammunition: the guns' calibers and their bullets (icons.ts ammoIconNames)
  equip: "data/equip_data",
  weaponAccessories: "data/weapon_accessory_data",
  accessorySlots: "data/gun_accessory_slot_params_data",
  bulletParams: "data/gun_accessory_bullet_params_data",
  bulletMap: "data/gun_accessory_bullet_map_data",
} as const;

/** The icon names that the tables reference (weapons, mods, armor, hides, cradle, deviations, buffs, keywords …). */
export function wantedIcons(get: (key: string) => Uint8Array | undefined): Set<string> {
  const table = (key: string) => {
    const blob = get(key);
    try {
      return blob ? (decode(blob) as Record<string, Record<string, Value>>) : undefined;
    } catch {
      return undefined;
    }
  };
  return collectIconNames(
    Object.fromEntries(Object.entries(ICON_TABLES).map(([field, key]) => [field, table(key)])),
  );
}

/** The sources of located icons (.pvr and .pvr.meta entries) with the keys that were made. */
export function iconSources(
  found: Map<string, IconLocation>,
  res: [string, InputFile][],
  made: Set<string>,
): ItemSource[] {
  const out: ItemSource[] = [];
  for (const [key, loc] of found) {
    for (const s of [loc.pvr, loc.meta]) {
      if (s) out.push(sourceOf(res[s.archive][0], s.entry, made.has(key) ? [key] : []));
    }
  }
  return out;
}

/** The meta data of an extraction result. */
export function metaOf(
  items: [string, Uint8Array][],
  icons: [string, Uint8Array][] | null,
  o: {
    fingerprint: string;
    version: { svn_no?: number; package_type?: string } | null;
    langs: string[];
    failed: [string, string][];
    res: number;
    iconsWanted: number;
    t0: number;
  },
): ExtractMeta {
  return {
    fingerprint: o.fingerprint,
    svn: o.version?.svn_no ?? null,
    packageType: o.version?.package_type ?? null,
    langs: o.langs,
    tables: items.filter(([k]) => !/^(translate|texts|module|pyref|derived)\//.test(k)).length,
    translations: items.filter(([k]) => k.startsWith("translate/") || k.startsWith("texts/")).length,
    modules: items.filter(([k]) => k.startsWith("module/")).length,
    failed: o.failed,
    bytes: items.reduce((s, [, b]) => s + b.length, 0),
    resArchives: o.res,
    iconsWanted: o.iconsWanted,
    icons: icons?.length ?? 0,
    iconBytes: icons?.reduce((s, [, b]) => s + b.length, 0) ?? 0,
    seconds: (Date.now() - o.t0) / 1000,
    extractedAt: new Date().toISOString(),
  };
}

/**
 * Locate, reuse and decode the icons that the tables reference (weapons, mods, armor, hides,
 * cradle overrides, combat deviations …). Progress: 0..0.8 reading the indexes, then decoding.
 */
export async function readIcons(
  items: Map<string, Uint8Array> | ((key: string) => Uint8Array | undefined),
  res: [string, InputFile][],
  zstd: Zstd,
  caches: IconCache[],
  onProgress: (done: number) => void,
): Promise<{
  icons: [string, Uint8Array][];
  wanted: number;
  reused: number;
  decoded: number;
  failed: [string, string][];
  sources: ItemSource[];
}> {
  const get = typeof items === "function" ? items : (k: string) => items.get(k);
  const want = wantedIcons(get);
  onProgress(0);
  const failed: [string, string][] = [];
  const found = await locateIcons(res, want, (d) => onProgress(d * 0.8), failed);
  const { reused, rest } = await reuseIcons(found, caches);
  const made = await unpackIcons(rest, zstd, (d) => onProgress(0.8 + d * 0.2), failed);
  const icons = [...reused, ...made];
  return {
    icons,
    wanted: want.size,
    reused: reused.length,
    decoded: made.length,
    failed,
    sources: iconSources(found, res, new Set(icons.map(([k]) => k))),
  };
}

export async function extract({
  getFile,
  wasm,
  langs = GAME_LANGS,
  res = [],
  iconCaches = [],
  onProgress = () => {},
}: ExtractOptions): Promise<ExtractResult> {
  const t0 = Date.now();
  const exe = getFile(EXE);
  if (!getFile(ARCHIVES[0])) throw new ExtractError("missing-npk", "script.npk not found");
  if (!exe) throw new ExtractError("missing-exe", "ONCE_HUMAN.exe not found");

  const { raw: versionRaw, version } = await readVersion(getFile);

  // zstd dictionaries from the exe
  onProgress({ step: "exe", done: 0 });
  const { zstd, dicts } = await zstdWithDicts(exe, wasm, (done) => onProgress({ step: "exe", done }));

  // indexes; later archives override earlier ones
  const pick = await pickEntries(getFile, langs);
  const { items, failed, sources } = await unpackEntries([...pick], zstd, (done) =>
    onProgress({ step: "tables", done }),
  );
  checkModules(items, failed);
  await addEnemyCatalog(items, failed);

  // icons of weapons, mods, armor, hides, cradle overrides and combat deviations
  let icons: [string, Uint8Array][] | null = null;
  let iconsWanted = 0;
  let iconStats = {};
  if (res.length) {
    const r = await readIcons(new Map(items), res, zstd, iconCaches, (done) => onProgress({ step: "icons", done }));
    icons = r.icons;
    iconsWanted = r.wanted;
    iconStats = { iconsReused: r.reused, iconsDecoded: r.decoded };
    failed.push(...r.failed);
    sources.push(...r.sources);
  }

  const meta: ExtractMeta = {
    ...metaOf(items, icons, {
      fingerprint: contentFingerprintOf(pick, versionRaw, res, langs),
      version,
      langs,
      failed,
      res: res.length,
      iconsWanted,
      t0,
    }),
    ...iconStats,
    mode: "full",
    gameTables: [...pick.keys()].filter((k) => !/^(translate|module|pyref)\//.test(k)).length,
  };
  return { meta, items, icons, sources, dicts };
}
