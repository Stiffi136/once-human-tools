import { $ } from "@builder.io/qwik";
import type { LoadTranslationFn, Translation, TranslationFn } from "qwik-speak";

/**
 * Translation files are bundled (static site: no server at runtime).
 */
const translationData = import.meta.glob<Translation>("/i18n/**/*.json", {
  eager: true,
});

const loadTranslation$: LoadTranslationFn = $((lang: string, asset: string) => {
  const mod = translationData[`/i18n/${lang}/${asset}.json`] as unknown as
    | { default?: Translation }
    | undefined;
  return mod?.default ?? (mod as Translation | undefined) ?? null;
});

export const translationFn: TranslationFn = {
  loadTranslation$,
};
