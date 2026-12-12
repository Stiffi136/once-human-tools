/**
 * Knowledge base data source for the tests and `npm run kb:check`: the reference JSON in
 * gamefiles/json and the logic trees in gamefiles/scripts_out (see ../game-tables.ts).
 */
import type { KbDataSource } from "../../src/lib/kb/source";
import {
  getTable,
  languageTranslator,
  treeKeys,
} from "../../tests/game-tables";

export const nodeSource: KbDataSource = {
  info: async () => ({ id: "gamefiles", svn: null, date: "", origin: "own" }),
  getTable,
  keys: async (prefix) =>
    prefix.startsWith("tree/") ? treeKeys(prefix.slice(5)) : [],
  translator: async (lang) => languageTranslator(lang),
};
