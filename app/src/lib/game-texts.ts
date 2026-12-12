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

/**
 * The text of a key: the key itself ("text_$S@context") or the part before "_$S@"; a key
 * without a text stays as it is (without the context).
 */
export function textLookup(map: Map<string, string>): (text: string) => string {
  return (text: string) => {
    const hit = map.get(text);
    if (hit !== undefined) return hit;
    const i = text.indexOf("_$S@");
    if (i < 0) return text;
    const s = text.slice(0, i);
    return map.get(s) ?? s;
  };
}
