/**
 * The game texts (translation tables): which cache keys hold a language, how the files of a
 * language are merged, and the lookup of a text. Pure functions: data.ts (IndexedDB and the
 * snapshot) and the snapshot generator use them.
 */

/** The cache keys of a language, base file first: translate/translate_data_<lang>(_vN), by N. */
export function translationKeys(keys: Iterable<string>, lang: string): string[] {
  const re = new RegExp(`^translate/translate_data_${lang}(?:_v(\\d+))?$`);
  const version = (k: string) => Number(re.exec(k)?.[1] ?? 0);
  return [...keys].filter((k) => re.test(k)).sort((a, b) => version(a) - version(b));
}

/** Merge the decoded files of a language in the order of translationKeys: _vN overrides the base file. */
export function mergeTexts(files: Iterable<Record<string, string>>): Map<string, string> {
  const map = new Map<string, string>();
  for (const data of files) for (const k in data) map.set(k, data[k]);
  return map;
}

/** The language whose texts stand in for a text that the language of the page does not have. */
export const FALLBACK_LANG = "en";

/**
 * Where the text of a key comes from: the language itself, the fallback language (English: the
 * language has no text for the key), or the source text of the game data (Chinese: no language has one).
 */
export type TextOrigin = "lang" | "fallback" | "source";

/** The lookup of a language: the text of a key, and where it comes from. */
export interface TextLookup {
  (text: string): string;
  origin(text: string): TextOrigin;
}

/** A text with Han characters: the source text, or a translation that was left in Chinese. */
const HAN = /[\u4e00-\u9fff]/;

/**
 * The text of a key: the key itself ("text_$S@context") or the part before "_$S@"; a key
 * without a text stays as it is (without the context).
 *
 * `fallback`: the texts of the fallback language (English). A key that the language does not have,
 * or has only in Chinese, gets the fallback's text; only a key that the fallback does not have
 * either shows the source text.
 */
export function textLookup(map: Map<string, string>, fallback?: Map<string, string> | null): TextLookup {
  const find = (m: Map<string, string>, text: string): string | undefined => {
    const hit = m.get(text);
    if (hit !== undefined) return hit;
    const i = text.indexOf("_$S@");
    return i < 0 ? undefined : m.get(text.slice(0, i));
  };
  const resolve = (text: string): [string, TextOrigin] => {
    const own = find(map, text);
    if (own !== undefined && !(fallback && HAN.test(own))) return [own, "lang"];
    const other = fallback ? find(fallback, text) : undefined;
    if (other !== undefined && !HAN.test(other)) return [other, "fallback"];
    // the fallback is no better (it has no text, or a Chinese one too): the language's own text
    if (own !== undefined) return [own, "lang"];
    if (other !== undefined) return [other, "source"];
    const i = text.indexOf("_$S@");
    return [i < 0 ? text : text.slice(0, i), "source"];
  };
  const lookup = ((text: string) => resolve(text)[0]) as TextLookup;
  lookup.origin = (text) => resolve(text)[1];
  return lookup;
}
