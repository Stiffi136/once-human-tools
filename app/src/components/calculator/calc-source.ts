/**
 * Where the calculator page and its workers get the game context (calc-pack.ts):
 *
 * - the data snapshot of this build in use: the build's files (lib/calc-site.ts), the pack and the
 *   texts of the language (about 0.6 MB), and a chunk of trees when the simulation asks for one of
 *   its trees;
 * - other data (the visitor's own data, another snapshot): the pack that the browser made at an
 *   earlier visit, kept in IndexedDB (kv "calc-pack:<lang>") with the id of the data version and of
 *   the app build; else it is made from the tables (as before the pack) and kept in an idle moment.
 *   The trees come from the data in use.
 *
 * When the pack cannot be loaded or made, the context comes from the tables as before
 * (`loadGameContext`). The dev server keeps nothing (its code changes without a new build id).
 * Browser only (page and workers).
 */
import { APP_BUILD } from "../../lib/app-build";
import { SITE_CALC_PACK } from "../../lib/calc-site";
import {
  cacheKeys,
  tableByKey,
  translator,
  weaponIcons,
  type Translate,
} from "../../lib/data";
import { activeData } from "../../lib/data-source";
import { BEHAVIOR_PREFIX } from "../../lib/deviations";
import type { WeaponIconNames } from "../../lib/icons";
import { BUILD_SNAPSHOT, siteFile } from "../../lib/snapshot";
import { getKV, setKV } from "../../lib/store";
import type { GetTable } from "../../lib/weapons";
import type { GameContext } from "./build-calc";
import { loadGameContext } from "./calc-engine";
import {
  CALC_PACK_FORMAT,
  makeCalcPack,
  openCalcPack,
  type CalcPack,
  type CalcTexts,
  type CalcTreeChunk,
} from "./calc-pack";

/** The game context of the calculator with its table access, translator and gun icons. */
export interface CalcGame {
  context: GameContext;
  getTable: GetTable;
  tr: Translate | null;
  weaponIcons: () => Promise<Record<string, WeaponIconNames>>;
  /** Where it came from: the build's files, IndexedDB, made now, or the tables (no pack). */
  from: "site" | "kept" | "made" | "tables";
}

interface KeptPack {
  /** Id of the data version (activeData().stamp). */
  data: string;
  build: string;
  format: typeof CALC_PACK_FORMAT;
  /** JSON of CalcPack and of CalcTexts. */
  pack: string;
  texts: string;
}

const kvKey = (lang: string) => `calc-pack:${lang}`;
const keeps = () => !import.meta.env.DEV;
const json = <T>(bytes: Uint8Array): T =>
  JSON.parse(new TextDecoder().decode(bytes)) as T;

/** The build's pack and texts, loading (preloadCalcPack). */
let early: {
  pack: Promise<CalcPack>;
  texts: Map<string, Promise<CalcTexts>>;
} | null = null;

/**
 * Start loading the build's pack (and the texts of `lang`) before the data in use is decided: the
 * files have a hash in their name, and the build's snapshot is the data in use for most visitors,
 * so the pack does not wait for the snapshot's manifest and index. Nothing without the build's pack.
 */
export function preloadCalcPack(lang?: string): void {
  const site = SITE_CALC_PACK;
  if (!site || BUILD_SNAPSHOT !== site.snapshot) return;
  if (!early) {
    const e = (early = {
      pack: siteFile(site.pack).then(json<CalcPack>),
      texts: new Map(),
    });
    e.pack.catch(() => {
      if (early === e) early = null; // the next access tries again
    });
  }
  const t = lang ? site.texts[lang] : undefined;
  if (lang && t && !early.texts.has(lang)) {
    const p = siteFile(t).then(json<CalcTexts>);
    early.texts.set(lang, p);
    p.catch(() => early?.texts.delete(lang));
  }
}

/** The pack of the data in use from the build's files or IndexedDB; null: none. */
async function storedPack(lang: string): Promise<{
  pack: CalcPack;
  texts: CalcTexts;
  chunk?: (i: number) => Promise<CalcTreeChunk>;
  from: "site" | "kept";
} | null> {
  const a = await activeData();
  if (!a.origin) return null;
  const site = SITE_CALC_PACK;
  if (
    a.origin === "snapshot" &&
    a.snapshot.state === "ok" &&
    site?.snapshot === a.snapshot.manifest.id
  ) {
    if (!site.texts[lang]) return null;
    preloadCalcPack(lang);
    const files = early;
    if (!files) return null;
    const [pack, texts] = await Promise.all([
      files.pack,
      files.texts.get(lang)!,
    ]);
    const chunk = (i: number) => {
      const f = site.trees[i];
      return f
        ? siteFile(f).then(json<CalcTreeChunk>)
        : Promise.reject(new Error(`calc pack: no chunk ${i}`));
    };
    return { pack, texts, chunk, from: "site" };
  }
  if (!keeps()) return null;
  const k = await getKV<KeptPack>(kvKey(lang)).catch(() => undefined);
  if (
    !k ||
    k.data !== a.stamp ||
    k.build !== APP_BUILD ||
    k.format !== CALC_PACK_FORMAT
  )
    return null;
  return {
    pack: JSON.parse(k.pack) as CalcPack,
    texts: JSON.parse(k.texts) as CalcTexts,
    from: "kept",
  };
}

/** Keep a pack that the browser made from the data version `dataId`, in an idle moment. */
function keepPack(
  lang: string,
  dataId: string,
  pack: CalcPack,
  texts: CalcTexts,
): void {
  if (!keeps() || typeof indexedDB === "undefined") return;
  const run = async () => {
    if ((await activeData()).stamp !== dataId) return;
    const kept: KeptPack = {
      data: dataId,
      build: APP_BUILD,
      format: CALC_PACK_FORMAT,
      pack: JSON.stringify(pack),
      texts: JSON.stringify(texts),
    };
    await setKV(kvKey(lang), kept);
  };
  const later = (f: () => void) =>
    typeof requestIdleCallback === "function"
      ? requestIdleCallback(f, { timeout: 5000 })
      : setTimeout(f, 1000);
  later(() => void run().catch(() => {}));
}

/**
 * The game context of the data in use for a language. `getTable`: the table access of the caller
 * (the page reports tables that cannot be decoded); what the pack lacks comes from it.
 */
export async function loadCalcGame(
  lang: string,
  getTable: GetTable = tableByKey,
): Promise<CalcGame> {
  const stamp = (await activeData()).stamp;
  try {
    const stored = await storedPack(lang);
    if (stored) {
      const o = openCalcPack(stored.pack, stored.texts, getTable, stored.chunk);
      return {
        ...o,
        weaponIcons: async () => o.weaponIcons,
        from: stored.from,
      };
    }
    const tr = await translator(lang).catch(() => null);
    const made = await makeCalcPack(getTable, cacheKeys, { [lang]: tr });
    keepPack(lang, stamp, made.pack, made.texts[lang]);
    const o = openCalcPack(made.pack, made.texts[lang], getTable);
    return { ...o, weaponIcons: async () => o.weaponIcons, from: "made" };
  } catch (e) {
    console.warn(
      `[calc] the game context without its pack (${String((e as Error)?.message ?? e)})`,
    );
  }
  const tr = await translator(lang).catch(() => null);
  const context = await loadGameContext(getTable, tr, () =>
    cacheKeys(BEHAVIOR_PREFIX),
  );
  return { context, getTable, tr, weaponIcons, from: "tables" };
}
