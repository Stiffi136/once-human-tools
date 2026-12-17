/**
 * Where the browser finds the precomputed lists of the knowledge base (lib/kb/list-cache.ts):
 *
 * - the data snapshot of this build in use: the build's file of the list (lib/kb/site-lists.ts), one
 *   small request instead of the tables of the kind and the game texts;
 * - other data (the visitor's own data, another snapshot): the list that the resolver made at an
 *   earlier visit, kept in IndexedDB (kv "kb-list:<kind>:<lang>") with the id of the data version
 *   and of the app build; a new data version or a new build makes it again.
 *
 * The dev server keeps nothing (its code changes without a new build id). Browser only.
 */
import { APP_BUILD } from "../app-build";
import { activeData } from "../data-source";
import { siteSnapshot } from "../snapshot";
import { getKV, setKV } from "../store";
import { encodeListView, KB_LIST_FORMAT, type EncodedListView } from "./list-cache";
import type { KbListView } from "./resolve";
import { SITE_KB_LISTS } from "./site-lists";
import type { KbKind } from "./types";

interface KeptList {
  /** Id of the data version (activeData().stamp, KbSourceInfo.id). */
  data: string;
  build: string;
  list: EncodedListView;
}

const kvKey = (kind: KbKind, lang: string) => `kb-list:${kind}:${lang}`;
const keeps = () => !import.meta.env.DEV;

/** The precomputed list of a kind for the data version `dataId`; null: none (the resolver makes it). */
export async function storedListView(kind: KbKind, lang: string, dataId?: string): Promise<EncodedListView | null> {
  const a = await activeData();
  if (!a.origin || (dataId && a.stamp !== dataId)) return null;
  if (a.origin === "snapshot" && a.snapshot.state === "ok" && SITE_KB_LISTS?.snapshot === a.snapshot.manifest.id) {
    const f = SITE_KB_LISTS.files[`${kind}/${lang}`];
    if (!f) return null;
    const bytes = await siteSnapshot(a.snapshot.manifest).file(f);
    return JSON.parse(new TextDecoder().decode(bytes)) as EncodedListView;
  }
  if (!keeps()) return null;
  const k = await getKV<KeptList>(kvKey(kind, lang)).catch(() => undefined);
  if (!k || k.data !== a.stamp || k.build !== APP_BUILD || k.list?.format !== KB_LIST_FORMAT || k.list.kind !== kind) return null;
  return k.list;
}

/** Keep a list that the resolver made from the data version `dataId`, in an idle moment. */
export function keepListView(view: KbListView, lang: string, dataId?: string): void {
  if (!keeps() || !dataId || typeof indexedDB === "undefined") return;
  const run = async () => {
    const a = await activeData();
    // the build's own lists need no copy; another data version in use by now: not this list
    if (a.stamp !== dataId || (a.origin === "snapshot" && a.snapshot.state === "ok" && SITE_KB_LISTS?.snapshot === a.snapshot.manifest.id))
      return;
    const kept: KeptList = { data: dataId, build: APP_BUILD, list: encodeListView(view) };
    await setKV(kvKey(view.kind, lang), kept);
  };
  const later = (f: () => void) =>
    typeof requestIdleCallback === "function" ? requestIdleCallback(f, { timeout: 5000 }) : setTimeout(f, 1000);
  later(() => void run().catch(() => {}));
}
