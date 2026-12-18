/**
 * The format of the data snapshot: a fixed version of the game data that the site ships as a
 * fallback (see docs/data-snapshot.md). Shared by the generator (`npm run snapshot:build`, Node)
 * and the browser (snapshot.ts). No DOM, no Node APIs.
 *
 * A snapshot is a folder:
 *
 *   manifest.json             SnapshotManifest (small; the app reads it first)
 *   index-<hash>.json.zst     SnapshotIndex: the keys of every pack with offset, length, content hash
 *   sources-<hash>.json.zst   SnapshotSources: the source entries of the game files (NPK checksums)
 *                             and the keys made from them (for incremental reading and a diff later)
 *   <pack>-<hash>.bin.zst     the blobs of a pack, one after the other (zstd, level 19)
 *   icons-<hash>.json.zst     SnapshotIconIndex: per icon key the content hashes and size
 *   icons/<hash>.webp         one file per icon and size (WebP): what the page shows, loaded only
 *                             when it is shown (a small one for lists, the full size for details)
 *   icons/<hash>.png          the original PNG of an icon (the incremental reading reuses it)
 *
 * The packs are cut by what reads them (scripts/snapshot/packs.ts): a page loads only packs whose
 * keys it reads. The files are zstd frames without a dictionary; the browser unpacks them with
 * zstd.wasm (the decoder of the extraction).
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
 * 7: zstd instead of gzip; packs cut by the pages that read them (not by key prefix); the icons as
 *    WebP in two sizes (the PNG stays for the incremental reading).
 */
export const SNAPSHOT_SCHEMA = 7;

/** Compression of the snapshot files (manifest `compression`). */
export const SNAPSHOT_COMPRESSION = "zstd";

/** The longest side of the small icons (lists, tiles); larger icons get a small copy. */
export const ICON_THUMB_PX = 96;
/** WebP quality of the icons that the page shows. */
export const ICON_WEBP_QUALITY = 85;

export const SNAPSHOT_MANIFEST = "manifest.json";

/** One file of the snapshot. */
export interface SnapshotFile {
  /** File name in the snapshot folder (with the hash of its content). */
  file: string;
  /** SHA-256 of the file (hex). */
  sha256: string;
  /** Size of the file (compressed). */
  bytes: number;
  /** Size after unpacking. */
  rawBytes: number;
}

export interface SnapshotPack extends SnapshotFile {
  /** Pack name (scripts/snapshot/packs.ts: by the readers of its keys, e.g. "calc", "texts-en"). */
  name: string;
  /** Number of blobs in the pack. */
  keys: number;
}

export interface SnapshotManifest {
  format: typeof SNAPSHOT_FORMAT;
  schema: number;
  /** How the files are packed: "zstd" (one zstd frame, no dictionary). */
  compression: typeof SNAPSHOT_COMPRESSION;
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
  /** The icon index (icons-<hash>.json.zst). */
  index: SnapshotFile;
  /** Number of icons, number of PNG files (equal icons share one), bytes of the PNG files. */
  count: number;
  files: number;
  bytes: number;
  /** The WebP files that the page shows: full size and the small copies (ICON_THUMB_PX). */
  webp: { files: number; bytes: number; thumbs: number; thumbBytes: number };
  /** Made from the resource archives or taken from an icon pack of the browser (icon-pack.ts). */
  from: "archives" | "pack";
  /** File name of the icon pack. */
  pack?: string;
  /**
   * Game version of the icons when it is older than the game's: an icon pack of an older version
   * stood in (`--older-icons`, docs/data-snapshot.md section 10). Absent: the same version.
   */
  svn?: number;
}

/**
 * Content of the icon index, sorted by key: per icon key the content hash of the PNG (the file
 * icons/<hash>.png, the first 16 hex digits of its SHA-256), its size, the content hash of the WebP
 * of the full size and the one of the small copy (icons/<hash>.webp; the same as the full one when
 * the icon is not larger than ICON_THUMB_PX). "" for a WebP that the snapshot does not have.
 */
export interface SnapshotIconIndex {
  icons: [key: string, png: string, bytes: number, webp: string, thumb: string][];
}

/** The PNG of an icon in the snapshot folder. */
export const iconFile = (hash: string): string => `icons/${hash}.png`;
/** A WebP of an icon in the snapshot folder. */
export const iconWebpFile = (hash: string): string => `icons/${hash}.webp`;

/**
 * Which file of an icon a page wants: the small copy (lists, tiles), the full size (details), or
 * the original PNG. A missing one falls back to the next: thumb, full, png.
 */
export type IconVariant = "thumb" | "full" | "png";
export const ICON_VARIANTS: readonly IconVariant[] = ["thumb", "full", "png"];

/**
 * Content of the index file: per pack the blobs as [key, offset, length, hash] (offsets after
 * unpacking). `hash`: the first 16 hex digits of the SHA-256 of the blob (contentHash), the same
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

/**
 * The group of a cache key by its prefix; small prefixes share the group "module". The generator
 * names the packs of keys that no page reads by it ("rest-<group>"), and the texts of a language
 * are always the pack "texts-<lang>". Icons are no pack (iconFile).
 */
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
  if (!m.index || !Array.isArray(m.packs) || typeof m.id !== "string" || m.compression !== SNAPSHOT_COMPRESSION) {
    return { ok: false, reason: "format", schema, svn };
  }
  return { ok: true, manifest: m as SnapshotManifest };
}
