/**
 * Knowledge base: where the game data comes from. The pages only use this interface, so the
 * source can change: in the browser the game data in use (source-app.ts: the visitor's own data or
 * the snapshot of the site); the tests and `npm run kb:check` read gamefiles/json.
 */
import type { Translate } from "../data";
import type { GetTable } from "../weapons";

/** The data version in use. */
export interface KbSourceInfo {
  /** Stable id of the data version (fingerprint and reading time; caches are per id). */
  id: string;
  /** Game version (svn) and reading date, if known. */
  svn: number | null;
  date: string;
  /** "own": the visitor's game data; "snapshot": a fixed data version of the site. */
  origin: "own" | "snapshot";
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
}
