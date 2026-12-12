/**
 * Knowledge base data source: the visitor's own game data in IndexedDB, the same cache as the
 * calculator (read on the data page). Browser only.
 */
import { cacheKeys, tableByKey, translator } from "../data";
import { loadVersions } from "../store";
import type { KbDataSource, KbSourceInfo } from "./source";

let info: Promise<KbSourceInfo | null> | null = null;

export const indexedDbSource: KbDataSource = {
  info() {
    if (!info) {
      const p = (info = loadVersions().then((v) => {
        const meta = v.active;
        if (!meta) return null;
        return {
          id: `${meta.fingerprint}|${meta.extractedAt}`,
          svn: meta.svn ?? null,
          date: meta.extractedAt,
          origin: "own" as const,
        };
      }));
      p.catch(() => {
        if (info === p) info = null; // try again at the next access
      });
    }
    return info;
  },
  getTable: (key) => tableByKey(key),
  keys: (prefix) => cacheKeys(prefix),
  translator: (lang) => translator(lang),
};
