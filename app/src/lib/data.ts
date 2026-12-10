/**
 * Read access to the cached game data (table browser, later the calculator).
 */
import { getBlob, getBlobs, getIcons, loadMeta } from "./store";
import { decode, isCall, isCompactKey, type Value } from "./bindict";
import { cleanText } from "./text";
import { iconKey, modIconNames, weaponIconNames, type WeaponIconNames } from "./icons";
import { PyModuleError, REFERENCE_MODULES, readModule, resolveOpcodes, type OpcodeMap } from "./pymodule";

type Rows = Record<string, Record<string, Value>>;
export type Translate = (text: string) => string;

const tables = new Map<string, Promise<Value>>();
const modules = new Map<string, Promise<Record<string, unknown>>>();
let opcodes: Promise<OpcodeMap> | null = null;
const translators = new Map<string, Promise<Translate | null>>();
const iconUrls = new Map<string, Promise<string | null>>();
let iconQueue: { key: string; resolve: (url: string | null) => void }[] = [];

/** Forget decoded data (after a new extraction). */
export function resetDataCache(): void {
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
      return decode(blob, { compact: isCompactKey(key) });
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

/** Cache keys of the active version that start with a prefix (e.g. the deviations' behaviour trees). */
export async function cacheKeys(prefix: string): Promise<string[]> {
  const meta = await loadMeta();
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

/** Game text translator for a language ("en", "de"); null if the language was not extracted. */
export function translator(lang: string): Promise<Translate | null> {
  let t = translators.get(lang);
  if (!t) {
    const p: Promise<Translate | null> = (async () => {
      const meta = await loadMeta();
      const re = new RegExp(`^translate/translate_data_${lang}(?:_v(\\d+))?$`);
      const version = (k: string) => Number(re.exec(k)?.[1] ?? 0);
      const keys = (meta?.keys ?? []).filter((k) => re.test(k)).sort((a, b) => version(a) - version(b));
      if (!keys.length) return null;
      const map = new Map<string, string>();
      for (const blob of await getBlobs(keys)) {
        if (!blob) continue;
        const data = decode(blob) as Record<string, string>;
        for (const k in data) map.set(k, data[k]); // _vN overrides the base file
      }
      return (text: string) => {
        const hit = map.get(text);
        if (hit !== undefined) return hit;
        const i = text.indexOf("_$S@");
        if (i < 0) return text;
        const s = text.slice(0, i);
        return map.get(s) ?? s;
      };
    })();
    t = keepAnswers(translators, lang, p);
  }
  return t;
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

/** Read the queued icons in one IndexedDB transaction. */
async function flushIcons(): Promise<void> {
  const queue = iconQueue;
  iconQueue = [];
  let blobs: (Uint8Array | undefined)[] = [];
  try {
    blobs = await getIcons(queue.map((q) => q.key));
  } catch {
    // no IndexedDB (private mode ...): no icons
  }
  queue.forEach((q, i) => {
    const png = blobs[i];
    q.resolve(png ? URL.createObjectURL(new Blob([png as BlobPart], { type: "image/png" })) : null);
  });
}

/**
 * Object URL (image/png) of a game icon from the cache, or null if it is not stored
 * (no resource archives were read, or the game has no such icon). Browser only.
 * `name` is the icon name from the tables, e.g. "icon_source_sniper_m82.png"
 * (directory and extension do not matter). Results are cached; calls in the same tick
 * share one IndexedDB transaction.
 */
export function iconUrl(name: string): Promise<string | null> {
  const key = iconKey(name);
  let p = iconUrls.get(key);
  if (!p) {
    p = new Promise((resolve) => {
      iconQueue.push({ key, resolve });
      if (iconQueue.length === 1) setTimeout(() => void flushIcons(), 0);
    });
    iconUrls.set(key, p);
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
