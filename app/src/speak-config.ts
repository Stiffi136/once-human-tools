import type { SpeakConfig } from "qwik-speak";

/** Base path of the site without the trailing slash, e.g. "/once-human-tools" on GitHub Pages. */
export const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");

export const config: SpeakConfig = {
  defaultLocale: { lang: "en" },
  supportedLocales: [{ lang: "en" }, { lang: "de" }],
  // translations available in the whole app
  assets: [
    "app",
    "home",
    "calc",
    "data",
    "tables",
    "armor",
    "cradle",
    "deviation",
    "calib",
    "food",
    "ammo",
    "datastatus",
    "kb",
    "diff",
    "opt",
    "replay",
    "quickadd",
    // texts of the tools of the dev server (the icon pack): not in the production build
    ...(import.meta.env.DEV ? ["devtools"] : []),
  ],
  // translations with dynamic keys
  runtimeAssets: [],
  basePath: basePath || undefined,
};

/** Game text language for an app locale (keys of translate/translate_data_<lang>). */
export const gameLang = (lang: string): string => (lang === "de" ? "de" : "en");

/**
 * Path of an app route in a language, with the base path: ("de", "/data/") -> "/base/de/data/".
 * (qwik-speak's localizePath does not add the base path to plain routes.)
 * The pages of the site have helpers in site-routes.ts (`routes.calculator(lang)`): use them.
 */
export const routePath = (lang: string, route: string): string =>
  `${basePath}${lang === config.defaultLocale.lang ? "" : `/${lang}`}${route}`;

/**
 * The same page in another language: "/base/de/kb/" -> ("en") "/base/kb/". qwik-speak's
 * localizePath loses the base path after a client-side navigation (its config is serialized without
 * basePath), so the language links use this.
 */
export function langPath(pathname: string, lang: string): string {
  let p =
    basePath && pathname.startsWith(basePath + "/")
      ? pathname.slice(basePath.length)
      : pathname;
  for (const l of config.supportedLocales) {
    if (l.lang === config.defaultLocale.lang) continue;
    if (p === `/${l.lang}` || p.startsWith(`/${l.lang}/`))
      p = p.slice(l.lang.length + 1) || "/";
  }
  return routePath(lang, p);
}
