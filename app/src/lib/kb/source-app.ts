/**
 * Knowledge base data source: the game data in use, the same as the calculator's (the visitor's
 * own data in IndexedDB or the snapshot of the site, see lib/data-source.ts). Browser only.
 */
import { cacheKeys, tableByKey, translator } from "../data";
import { activeData } from "../data-source";
import { keepListView, storedListView } from "./list-store";
import type { KbDataSource } from "./source";

export const appDataSource: KbDataSource = {
  // activeData decides once and again after a reset (new data read, other source chosen)
  info: () =>
    activeData().then((a) =>
      a.meta && a.origin
        ? {
            id: a.stamp,
            svn: a.meta.svn ?? null,
            date: a.meta.extractedAt,
            origin: a.origin,
            fingerprint: a.meta.fingerprint,
            ...(a.origin === "snapshot" && a.snapshot.state === "ok" ? { snapshot: a.snapshot.manifest.id } : {}),
          }
        : null,
    ),
  getTable: (key) => tableByKey(key),
  keys: (prefix) => cacheKeys(prefix),
  translator: (lang) => translator(lang),
  listView: (kind, lang, dataId) => storedListView(kind, lang, dataId),
  keepListView: (view, lang, dataId) => keepListView(view, lang, dataId),
};
