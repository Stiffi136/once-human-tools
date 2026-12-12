import { $ } from "@builder.io/qwik";
import type { LoadTranslationFn, Translation, TranslationFn } from "qwik-speak";

/**
 * Translation files are bundled (static site: no server at runtime). The texts of the dev server's
 * tools (asset "devtools") stay out of the production build.
 */
const translationData = import.meta.env.DEV
  ? import.meta.glob<Translation>("/i18n/**/*.json", { eager: true })
  : import.meta.glob<Translation>(
      ["/i18n/**/*.json", "!/i18n/**/devtools.json"],
      {
        eager: true,
      },
    );

const loadTranslation$: LoadTranslationFn = $((lang: string, asset: string) => {
  const mod = translationData[`/i18n/${lang}/${asset}.json`] as unknown as
    | { default?: Translation }
    | undefined;
  return mod?.default ?? (mod as Translation | undefined) ?? null;
});

export const translationFn: TranslationFn = {
  loadTranslation$,
};
