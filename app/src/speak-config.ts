import type { SpeakConfig } from "qwik-speak";

/** Base path of the site without the trailing slash, e.g. "/once-human-tools" on GitHub Pages. */
export const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");

export const config: SpeakConfig = {
  defaultLocale: { lang: "en" },
  supportedLocales: [{ lang: "en" }, { lang: "de" }],
  // translations available in the whole app
  assets: ["app", "data", "tables"],
  // translations with dynamic keys
  runtimeAssets: [],
  basePath: basePath || undefined,
};

/** Game text language for an app locale (keys of translate/translate_data_<lang>). */
export const gameLang = (lang: string): string => (lang === "de" ? "de" : "en");
