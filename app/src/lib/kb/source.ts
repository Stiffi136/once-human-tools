/**
 * Knowledge base: where the game data comes from. The pages only use this interface, so the
 * source can change: in the browser the game data in use (source-app.ts: the visitor's own data or
 * the snapshot of the site); the tests and `npm run kb:check` read gamefiles/json.
 */
import type { Translate } from "../data";
import type { GetTable } from "../weapons";
import type { EncodedListView } from "./list-cache";
import type { KbListView } from "./resolve";
import type { KbKind } from "./types";

/** The data version in use. */
export interface KbSourceInfo {
  /** Stable id of the data version (fingerprint and reading time; caches are per id). */
  id: string;
  /** Game version (svn) and reading date, if known. */
  svn: number | null;
  date: string;
  /** "own": the visitor's game data; "snapshot": a fixed data version of the site. */
  origin: "own" | "snapshot";
  /** Content fingerprint of the game files the data was read from, if known. */
  fingerprint?: string;
  /** The manifest id when the data is a snapshot of the site. */
  snapshot?: string;
}

export interface KbDataSource {
  /** The data version in use; null: no game data (the pages show text and structure only). */
  info(): Promise<KbSourceInfo | null>;
  /** A table by cache key ("data/item_data", "buff/buff_data", "module/global_params_data"). */
  getTable: GetTable;
  /** Cache keys with a prefix (e.g. "tree/behavior_sco_me"). */
  keys(prefix: string): Promise<string[]>;
  /** Translator of the game texts of a language ("en", "de"); null: not in the data. */
  translator(lang: string): Promise<Translate | null>;
  /**
   * The precomputed list of a kind in a language (lib/kb/list-cache.ts): the site build's list of its
   * snapshot, or the one kept for this data version; null: the resolver makes it from the tables.
   */
  listView?(kind: KbKind, lang: string, dataId?: string): Promise<EncodedListView | null>;
  /**
   * Keep a complete list that the resolver made from the data version `dataId` (KbSourceInfo.id) for
   * the next visit (source-app.ts: IndexedDB).
   */
  keepListView?(view: KbListView, lang: string, dataId?: string): void;
}
