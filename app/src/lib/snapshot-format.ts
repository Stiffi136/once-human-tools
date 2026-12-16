/**
 * The format of the data snapshot: a fixed version of the game data that the site ships as a
 * fallback (see docs/data-snapshot.md). Shared by the generator (`npm run snapshot:build`, Node)
 * and the browser (snapshot.ts). No DOM, no Node APIs.
 *
 * A snapshot is a folder:
 *
 *   manifest.json             SnapshotManifest (small; the app reads it first)
 *   index-<hash>.json.gz      SnapshotIndex: the keys of every pack with offset, length, content hash
 *   sources-<hash>.json.gz    SnapshotSources: the source entries of the game files (NPK checksums)
 *                             and the keys made from them (for incremental reading and a diff later)
 *   <pack>-<hash>.bin.gz      the blobs of a pack, one after the other (gzip)
 *   icons-<hash>.json.gz      SnapshotIconIndex: per icon key the content hash and size
 *   icons/<hash>.png          one file per icon (PNG, not gzipped), loaded only when it is shown
 *
 * The blobs are the same bytes as in IndexedDB (bindict blobs, .pyc bytes of the Python modules,
 * PNG icons), so the loaders read them with the same code. Only the game texts differ: a pack
 * "texts-<lang>" holds one JSON object {text key: text} with the texts that the data of the
 * snapshot uses (the full translation tables are 50 MB).
 */

/** Value of `format` in the manifest. */
export const SNAPSHOT_FORMAT = "once-human-tools/data-snapshot";

/**
 * Version of the snapshot format and of the content that the app expects. An app reads only a
 * snapshot with the same schema; any other one is "incompatible" (no fallback, a notice).
 * Increase it when the pack layout changes, or when the app needs data that an older snapshot
 * does not have (a new table, a new key prefix), and build the snapshot again.
 * 4: the enemy catalog ("derived/enemies", in the pack "data") and the boss icons of the codex.
 * 5: the tables of the ammunition (lib/ammo.ts AMMO_TABLES) and the bullet icons.
 * 6: the behaviours of the deviations' summons ("behavior/sco_me…/…") and the AI map
 *    ("behavior/ai_behavior_map"), in the pack "behavior" (deviations.ts summonRuns).
 */
export const SNAPSHOT_SCHEMA = 6;

export const SNAPSHOT_MANIFEST = "manifest.json";

/** One file of the snapshot. */
export interface SnapshotFile {
  /** File name in the snapshot folder (with the hash of its content). */
  file: string;
  /** SHA-256 of the file (hex). */
  sha256: string;
  /** Size of the file (compressed). */
  bytes: number;
  /** Size after gunzip. */
  rawBytes: number;
}

export interface SnapshotPack extends SnapshotFile {
  /** Pack name (see packOf). */
  name: string;
  /** Number of blobs in the pack. */
  keys: number;
}

export interface SnapshotManifest {
  format: typeof SNAPSHOT_FORMAT;
  schema: number;
  /**
   * EXTRACT_SCHEMA of the extraction that made the blobs (extract.ts). The incremental reading uses
   * a snapshot only when the app extracts the same way; absent in snapshots of older generators.
   */
  extractSchema?: number;
  /** Stable id of the content (hash of the packs and the schema). */
  id: string;
  /** When this content was generated (ISO); kept when the content does not change. */
  createdAt: string;
  /** The game files the snapshot was made from (as in ExtractMeta). */
  game: {
    svn: number | null;
    packageType: string | null;
    fingerprint: string;
  };
  /** Game text languages. */
  langs: string[];
  /** What the snapshot holds. */
  counts: {
    /** bindict tables (all keys except module/, pyref/ and the texts). */
    tables: number;
    modules: number;
    /** Game texts per language. */
    texts: Record<string, number>;
    icons: number;
    /** Icons that the tables reference; 0 when the game folder had no resource archives. */
    iconsWanted: number;
    resArchives: number;
  };
  /** Counts of the full extraction (before the selection). */
  extracted: { tables: number; translations: number; modules: number; bytes: number };
  /** Summary of the validation of the full extraction (no critical problems, or no snapshot). */
  validation: { warnings: string[]; counts: Record<string, number> };
  index: SnapshotFile;
  /** Where the content came from: the NPK entries (incremental reading, diff). */
  sources: SnapshotFile;
  packs: SnapshotPack[];
  /** The icons (absent: the snapshot has none): one file per icon, see SnapshotIconIndex. */
  icons?: SnapshotIcons;
  /** Sum of the files (compressed) and of their content. */
  bytes: number;
  rawBytes: number;
}

export interface SnapshotIcons {
  /** The icon index (icons-<hash>.json.gz). */
  index: SnapshotFile;
  /** Number of icons, number of files (equal icons share one), bytes of the files. */
  count: number;
  files: number;
  bytes: number;
  /** Made from the resource archives or taken from an icon pack of the browser (icon-pack.ts). */
  from: "archives" | "pack";
  /** File name of the icon pack. */
  pack?: string;
}

/**
 * Content of the icon index: per icon key the content hash (the file icons/<hash>.png, the first
 * 16 hex digits of the SHA-256 of the PNG) and its size, sorted by key.
 */
export interface SnapshotIconIndex {
  icons: [string, string, number][];
}

/** The file of an icon in the snapshot folder. */
export const iconFile = (hash: string): string => `icons/${hash}.png`;

/**
 * Content of the index file: per pack the blobs as [key, offset, length, hash] (offsets after
 * gunzip). `hash`: the first 16 hex digits of the SHA-256 of the blob (contentHash), the same
 * bytes as in IndexedDB, so own data can be compared with the snapshot key by key.
 */
export interface SnapshotIndex {
  packs: Record<string, [string, number, number, string][]>;
}

/** Length of the content hashes (hex digits of the SHA-256). */
export const HASH_DIGITS = 16;

/**
 * One source entry: [archive (index into `archives`), path, crc, size, zsize, flags, keys].
 * `crc`, `size`, `zsize`, `flags` are the fields of the NPK index (crc: checksum of the unpacked
 * data; the same content gives the same value). `keys`: the cache keys of the extraction made
 * from the entry (translation tables: "translate/…", in the snapshot part of "texts/<lang>").
 */
export type SourceEntry = [number, string, number | null, number, number, number, string[]];

/** Content of the sources file. */
export interface SnapshotSources {
  /** Input files: size, SHA-256 of the small ones, number of entries of the archives. */
  files: Record<string, { size: number; sha256?: string; entries?: number }>;
  /** package__npk__version__bin, unpacked. */
  version: { svn: number | null; packageType: string | null };
  /** The zstd dictionaries in ONCE_HUMAN.exe: offset, dictionary id, SHA-256 of the 256 KiB. */
  dicts: { offset: number; id: number; sha256: string }[];
  /** Archive names of `entries`. */
  archives: string[];
  /** Every entry that was read: tables, modules, translations, icons (.pvr and .pvr.meta). */
  entries: SourceEntry[];
  /** Snapshot keys that are made from several extraction keys ("texts/en" from the translate/ files). */
  derived: Record<string, string[]>;
  /**
   * Buff ids that the closure of the trees reached (lib/tree-closure.ts): the incremental reading
   * adds the new trees of these buffs when a game update gives them other trees. Absent in older
   * snapshots (then the incremental reading is not used).
   */
  reachedBuffs?: number[];
}

/** Key of the game texts of a language in pack "texts-<lang>". */
export const textsKey = (lang: string): string => `texts/${lang}`;

/** The pack of a cache key: by its prefix; small prefixes share the pack "module". Icons are no pack (iconFile). */
export function packOf(key: string): string {
  const prefix = key.slice(0, key.indexOf("/"));
  switch (prefix) {
    case "data":
    // items the extraction makes from several tables (the enemy catalog, JSON): small, with the data
    case "derived":
      return "data";
    case "client":
    case "buff":
    case "tree":
    case "behavior":
      return prefix;
    case "module":
    case "pyref":
      return "module";
    case "texts":
      return "texts-" + key.slice(6);
    default:
      throw new Error(`no snapshot pack for the key ${key}`);
  }
}

export type ManifestCheck =
  | { ok: true; manifest: SnapshotManifest }
  /** "format": not a snapshot manifest; "schema": another schema (older or newer app). */
  | { ok: false; reason: "format" | "schema"; schema: number | null; svn: number | null };

/** Is this a snapshot manifest that this app can read? */
export function checkManifest(x: unknown): ManifestCheck {
  const m = x as Partial<SnapshotManifest> | null;
  if (!m || typeof m !== "object" || m.format !== SNAPSHOT_FORMAT) {
    return { ok: false, reason: "format", schema: null, svn: null };
  }
  const schema = typeof m.schema === "number" ? m.schema : null;
  const svn = typeof m.game?.svn === "number" ? m.game.svn : null;
  if (schema !== SNAPSHOT_SCHEMA) return { ok: false, reason: "schema", schema, svn };
  if (!m.index || !Array.isArray(m.packs) || typeof m.id !== "string") {
    return { ok: false, reason: "format", schema, svn };
  }
  return { ok: true, manifest: m as SnapshotManifest };
}
