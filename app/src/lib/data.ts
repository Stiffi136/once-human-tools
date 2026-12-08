/**
 * Read access to the cached game data (table browser, later the calculator).
 */
import { getBlob, getBlobs, loadMeta } from "./store";
import { decode, isCall, type Value } from "./bindict";

export type Translate = (text: string) => string;

const tables = new Map<string, Promise<Value>>();
const translators = new Map<string, Promise<Translate | null>>();

/** Forget decoded data (after a new extraction). */
export function resetDataCache(): void {
  tables.clear();
  translators.clear();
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
