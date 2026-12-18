/**
 * The global parameters of the game (game_common/data/global_params_data): name -> { value }.
 *
 * Up to game version 2464723 the file was a plain Python module (no bindict; cache key
 * "module/global_params_data", read by pymodule.ts, the parameters under `data`). From game
 * version 2491297 it is a bindict table (cache key "data/global_params_data", the parameters are
 * the rows). Both are read: the table first, then the module.
 */
import type { GetTable } from "./weapons";

export const GLOBAL_PARAMS_TABLE = "data/global_params_data";
export const GLOBAL_PARAMS_MODULE = "module/global_params_data";

export type GlobalParamRows = Record<string, { value?: unknown } | undefined>;

export interface GlobalParams {
  /** The cache key the parameters came from (GLOBAL_PARAMS_TABLE or GLOBAL_PARAMS_MODULE). */
  key: string;
  rows: GlobalParamRows;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

/** The parameters of the table or the module (null: neither has them). */
export async function loadGlobalParams(getTable: GetTable): Promise<GlobalParams | null> {
  const table = await getTable(GLOBAL_PARAMS_TABLE).catch(() => null);
  if (isObject(table) && Object.keys(table).length) return { key: GLOBAL_PARAMS_TABLE, rows: table as GlobalParamRows };
  const mod = await getTable(GLOBAL_PARAMS_MODULE).catch(() => null);
  const data = isObject(mod) ? mod.data : undefined;
  if (isObject(data)) return { key: GLOBAL_PARAMS_MODULE, rows: data as GlobalParamRows };
  return null;
}
