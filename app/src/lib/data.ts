/**
 * Read access to the game data in use (calculator, its worker, knowledge base, table browser):
 * the visitor's own data in IndexedDB or the snapshot of the site, see data-source.ts.
 */
import { activeData, resetActiveData } from "./data-source";
import { decode, isCall, isCompactKey, type Value } from "./bindict";

/** A decoded item: a bindict table, or the JSON of a derived item ("derived/…": the enemy catalog). */
export function decodeItem(key: string, blob: Uint8Array): Value {
  if (key.startsWith("derived/")) return JSON.parse(new TextDecoder().decode(blob)) as Value;
  return decode(blob, { compact: isCompactKey(key) });
}
import { FALLBACK_LANG, mergeTexts, textLookup, translationKeys, type TextOrigin } from "./game-texts";
import { textsKey, type IconVariant } from "./snapshot-format";
import { cleanText } from "./text";
import { iconKey, modIconNames, weaponIconNames, type WeaponIconNames } from "./icons";
import { PyModuleError, REFERENCE_MODULES, readModule, resolveOpcodes, type OpcodeMap } from "./pymodule";

type Rows = Record<string, Record<string, Value>>;
/**
 * The translator of a language: the text of a key. `origin` (the app's translators have it) says
 * where the text comes from: the language, the English fallback, or the source text.
 */
export type Translate = ((text: string) => string) & { origin?(text: string): TextOrigin };

const tables = new Map<string, Promise<Value>>();
const modules = new Map<string, Promise<Record<string, unknown>>>();
let opcodes: Promise<OpcodeMap> | null = null;
const translators = new Map<string, Promise<Translate | null>>();
const iconUrls = new Map<string, Promise<string | null>>();
let iconQueue: { key: string; variant: IconVariant; resolve: (url: string | null) => void }[] = [];

const backend = async () => (await activeData()).backend;
const getBlobs = async (keys: string[]) => (await backend()).getBlobs(keys);
const getBlob = async (key: string) => (await getBlobs([key]))[0];

/** Forget decoded data and decide again which data is in use (after a new extraction, a switch). */
export function resetDataCache(): void {
  resetActiveData();
  tables.clear();
  modules.clear();
  opcodes = null;
  translators.clear();
  iconUrls.clear(); // the object URLs stay valid for images that are already shown
}

/**
 * Decoded table by cache key, e.g. "data/gun_base_params_data" or "client/bullet_pattern_data".
 * Keys "module/<name>" give the global names of a Python data module (see moduleByKey).
 */
export function tableByKey(key: string): Promise<Value> {
  if (key.startsWith("module/")) return moduleByKey(key) as Promise<Value>;
  let t = tables.get(key);
  if (!t) {
    const p: Promise<Value> = getBlob(key).then((blob) => {
      if (!blob) throw new Error(`table ${key} is not in the cache`);
      return decodeItem(key, blob);
    });
    t = keepAnswers(tables, key, p);
  }
  return t;
}

/**
 * Keep the promise of a read in the cache. "Not in the cache" is an answer and stays; any other
 * failure (database busy or upgrading, broken data) is dropped so that the next access tries again.
 */
function keepAnswers<T>(map: Map<string, Promise<T>>, key: string, p: Promise<T>): Promise<T> {
  map.set(key, p);
  p.catch((e: unknown) => {
    if (!/is not in the (cache|new data)/.test(String((e as Error)?.message)) && map.get(key) === p) map.delete(key);
  });
  return p;
}

/** Cache keys of the data in use that start with a prefix (e.g. the deviations' behaviour trees). */
export async function cacheKeys(prefix: string): Promise<string[]> {
  const meta = await (await backend()).meta();
  return (meta?.keys ?? []).filter((k) => k.startsWith(prefix)).sort();
}

/** Decoded table game_common/data/<name>, e.g. table("gun_base_params_data"). */
export function table(name: string): Promise<Value> {
  return tableByKey("data/" + name);
}

/**
 * Opcode mapping of the game's Python modules: derived from the reference modules in the cache,
 * compared with the table of the repository (see pymodule.ts). A difference is reported once
 * on the console and in the status.
 */
export function opcodeMap(): Promise<OpcodeMap> {
  if (!opcodes) {
    const p = (opcodes = (async () => {
      const blobs = await getBlobs(REFERENCE_MODULES.map((r) => "pyref/" + r.key));
      const refs = new Map<string, Uint8Array>();
      REFERENCE_MODULES.forEach((r, i) => {
        const b = blobs[i];
        if (b) refs.set(r.key, b);
      });
      const map = resolveOpcodes(refs);
      if (map.status.problem) console.warn("[pymodule] " + map.status.problem);
      return map;
    })());
    p.catch(() => {
      if (opcodes === p) opcodes = null; // try again at the next access
    });
  }
  return opcodes;
}

/**
 * The global names of a game module that is plain Python code (not a bindict table), as plain
 * values: key "module/<path below game_common/data without .pyc>", e.g. "module/global_params_data"
 * (value: `{data: {<param>: {value: ...}}}`) or "module/formula_data/damage_formula".
 * Throws a PyModuleError if the module is missing or does something other than building data.
 */
export function moduleByKey(name: string): Promise<Record<string, unknown>> {
  const key = name.startsWith("module/") ? name : "module/" + name;
  let m = modules.get(key);
  if (!m) {
    m = keepAnswers(
      modules,
      key,
      (async () => {
        const [pyc, map] = await Promise.all([getBlob(key), opcodeMap()]);
        if (!pyc) throw new PyModuleError(`module ${key} is not in the cache`);
        return readModule(pyc, map.names);
      })(),
    );
  }
  return m;
}

/** The merged texts of a language from the data in use; null if the language was not extracted. */
async function textMap(lang: string): Promise<Map<string, string> | null> {
  const b = await backend();
  // the snapshot has the texts of a language in one map
  if (b.texts) return b.texts(lang);
  const all = (await b.meta())?.keys ?? [];
  // own data read incrementally without a change: the snapshot's merged texts
  if (all.includes(textsKey(lang))) {
    const [blob] = await b.getBlobs([textsKey(lang)]);
    if (!blob) return null;
    return new Map(Object.entries(JSON.parse(new TextDecoder().decode(blob)) as Record<string, string>));
  }
  const keys = translationKeys(all, lang);
  if (!keys.length) return null;
  const blobs = await b.getBlobs(keys);
  return mergeTexts(blobs.filter((x) => !!x).map((x) => decode(x!) as Record<string, string>));
}

/**
 * Game text translator for a language ("en", "de"); null if the language was not extracted. A text
 * that the language does not have comes from the English texts (game-texts.ts textLookup), only
 * then from the source text; `origin` of the translator says which.
 */
export function translator(lang: string): Promise<Translate | null> {
  let t = translators.get(lang);
  if (!t) {
    const p: Promise<Translate | null> = (async () => {
      const [map, fallback] = await Promise.all([
        textMap(lang),
        lang === FALLBACK_LANG ? null : textMap(FALLBACK_LANG).catch(() => null),
      ]);
      return map ? textLookup(map, fallback) : null;
    })();
    t = keepAnswers(translators, lang, p);
  }
  return t;
}

/** Where the text of a game text comes from (see Translate); a plain text is its own. */
export function textOrigin(value: Value, t: Translate | null): TextOrigin {
  if (isCall(value) && value.__call__ === "lan_translate") {
    const s = (value.args?.[0] as Value[] | undefined)?.[0];
    if (typeof s === "string") return t ? (t.origin?.(s) ?? "lang") : "source";
  }
  return "lang";
}

/** Replace lan_translate(...) calls in a decoded value by text (original Chinese without a translator). */
export function localize(value: Value, t: Translate | null): Value {
  if (Array.isArray(value)) return value.map((v) => localize(v, t));
  if (value && typeof value === "object") {
    if (isCall(value) && value.__call__ === "lan_translate") {
      const s = (value.args?.[0] as Value[] | undefined)?.[0];
      if (typeof s === "string") return t ? t(s) : s.split("_$S@")[0];
    }
    const out: { [key: string]: Value } = {};
    for (const k in value) out[k] = localize(value[k], t);
    return out;
  }
  return value;
}

/** Game text for display: translated and without the game markup (see cleanText). */
export function gameText(value: Value, t: Translate | null): string {
  return cleanText(String(localize(value, t)));
}

/**
 * Read the queued icons in one go: one IndexedDB transaction; the snapshot gives the URLs of its
 * icon files (one file per icon, the browser loads only the shown ones and caches them).
 */
async function flushIcons(): Promise<void> {
  const queue = iconQueue;
  iconQueue = [];
  let blobs: (Uint8Array | undefined)[] = [];
  try {
    const b = await backend();
    if (b.iconUrls) {
      const variants = [...new Set(queue.map((q) => q.variant))];
      const lists = await Promise.all(
        variants.map(async (v) => {
          const part = queue.filter((q) => q.variant === v);
          return { part, urls: await b.iconUrls!(part.map((q) => q.key), v) };
        }),
      );
      if (lists.every((l) => l.urls)) {
        for (const { part, urls } of lists) part.forEach((q, i) => q.resolve(urls![i] ?? null));
        return;
      }
    }
    blobs = await b.getIcons(queue.map((q) => q.key));
  } catch {
    // no IndexedDB (private mode ...) or the snapshot cannot be loaded: no icons
  }
  queue.forEach((q, i) => {
    const png = blobs[i];
    q.resolve(png ? URL.createObjectURL(new Blob([png as BlobPart], { type: "image/png" })) : null);
  });
}

/**
 * URL of a game icon of the data in use (an object URL of the PNG in IndexedDB, or the URL of the
 * snapshot's icon file of the asked size: "thumb" for lists and tiles, "full" for details, "png"
 * the original), or null if it is not stored
 * (no resource archives were read, or the game has no such icon). Browser only.
 * `name` is the icon name from the tables, e.g. "icon_source_sniper_m82.png"
 * (directory and extension do not matter). Results are cached; calls in the same tick
 * share one read.
 */
export function iconUrl(name: string, variant: IconVariant = "full"): Promise<string | null> {
  const key = iconKey(name);
  const id = `${variant}|${key}`;
  let p = iconUrls.get(id);
  if (!p) {
    p = new Promise((resolve) => {
      iconQueue.push({ key, variant, resolve });
      if (iconQueue.length === 1) setTimeout(() => void flushIcons(), 0);
    });
    iconUrls.set(id, p);
  }
  return p;
}

/** Icon names of all weapons by blueprint number (`Weapon.id`): picture, HUD silhouette, forge list. */
export async function weaponIcons(): Promise<Record<string, WeaponIconNames>> {
  const [bp, items] = await Promise.all([table("gun_blueprint_data"), table("item_data")]);
  return weaponIconNames(bp as Rows, items as Rows);
}

/** Icon names of all mods by mod code (`new_mod_property_data`); white silhouettes, tint them in the UI. */
export async function modIcons(): Promise<Record<string, string>> {
  return modIconNames((await table("new_mod_property_data")) as Rows);
}
