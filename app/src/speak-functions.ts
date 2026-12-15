import { $ } from "@builder.io/qwik";
import type { LoadTranslationFn, Translation, TranslationFn } from "qwik-speak";

/**
 * Translation files are bundled (static site: no server at runtime). The texts of the dev server's
 * tools (asset "devtools") stay out of the production build.
 *
 * The browser gets none of them in a build: the pages have their texts inline (qwik-speak inline),
 * and qwik-speak calls this function in the browser only for `runtimeAssets` (the app has none).
 * With the data, every page loaded all translations (210 kB) along with the code of this function.
 */
const translationData: Record<string, unknown> = import.meta.env.DEV
  ? import.meta.glob<Translation>("/i18n/**/*.json", { eager: true })
  : import.meta.env.SSR
    ? import.meta.glob<Translation>(
        ["/i18n/**/*.json", "!/i18n/**/devtools.json"],
        {
          eager: true,
        },
      )
    : {};

const loadTranslation$: LoadTranslationFn = $((lang: string, asset: string) => {
  const mod = translationData[`/i18n/${lang}/${asset}.json`] as unknown as
    | { default?: Translation }
    | undefined;
  return mod?.default ?? (mod as Translation | undefined) ?? null;
});

export const translationFn: TranslationFn = {
  loadTranslation$,
};
