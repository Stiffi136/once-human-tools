/**
 * Read access to the cached game data (table browser, later the calculator).
 */
import { getBlob, getBlobs, getIcons, loadMeta } from "./store";
import { decode, isCall, type Value } from "./bindict";
import { cleanText } from "./text";
import { iconKey, modIconNames, weaponIconNames, type WeaponIconNames } from "./icons";

type Rows = Record<string, Record<string, Value>>;
export type Translate = (text: string) => string;

const tables = new Map<string, Promise<Value>>();
const translators = new Map<string, Promise<Translate | null>>();
const iconUrls = new Map<string, Promise<string | null>>();
let iconQueue: { key: string; resolve: (url: string | null) => void }[] = [];

/** Forget decoded data (after a new extraction). */
export function resetDataCache(): void {
  tables.clear();
  translators.clear();
  iconUrls.clear(); // the object URLs stay valid for images that are already shown
}

/** Decoded table by cache key, e.g. "data/gun_base_params_data" or "client/bullet_pattern_data". */
export function tableByKey(key: string): Promise<Value> {
  let t = tables.get(key);
  if (!t) {
    t = getBlob(key).then((blob) => {
      if (!blob) throw new Error(`table ${key} is not in the cache`);
      return decode(blob);
    });
    tables.set(key, t);
  }
  return t;
}

/** Decoded table game_common/data/<name>, e.g. table("gun_base_params_data"). */
export function table(name: string): Promise<Value> {
  return tableByKey("data/" + name);
}

/** Game text translator for a language ("en", "de"); null if the language was not extracted. */
export function translator(lang: string): Promise<Translate | null> {
  let t = translators.get(lang);
  if (!t) {
    t = (async () => {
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
    translators.set(lang, t);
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
