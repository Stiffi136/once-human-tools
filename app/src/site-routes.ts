/**
 * The pages of the site and their addresses. Use these helpers for every internal link, so a page
 * can move without a search through the code.
 *
 *   /             landing page          (German: /de/)
 *   /calculator/  damage calculator     (/de/calculator/)
 *   /kb/…         knowledge base        (/de/kb/…; its sub-pages: components/kb/paths.ts)
 *   /data/        game data             (/de/data/)
 *
 * All addresses have the base path of the site (BASE_PATH) and end with "/".
 */
import { config, routePath } from "./speak-config";

/** The route of each page without language and base path. */
export const ROUTE = {
  home: "/",
  calculator: "/calculator/",
  kb: "/kb/",
  data: "/data/",
} as const;

/** The address of a page in a language: `routes.calculator("de")` -> "/base/de/calculator/". */
export const routes = {
  home: (lang: string): string => routePath(lang, ROUTE.home),
  calculator: (lang: string): string => routePath(lang, ROUTE.calculator),
  kb: (lang: string): string => routePath(lang, ROUTE.kb),
  data: (lang: string): string => routePath(lang, ROUTE.data),
};

/** The language of the route parameter `lang` ("" or "." is the default language). */
export const langOfParam = (param: string | undefined): string =>
  config.supportedLocales.find((l) => l.lang === param)?.lang ??
  config.defaultLocale.lang;

/**
 * Start of the address fragment of a shared build ("#b=<version>.<payload>"). The calculator reads
 * it; the first links had the address of the landing page, where the calculator was before.
 */
export const SHARE_HASH_PREFIX = "#b=";

/**
 * Where a visit of the landing page with the fragment `hash` goes instead: a shared build goes to
 * the calculator with the same fragment; null for every other fragment (the visitor stays).
 */
export function shareRedirect(lang: string, hash: string): string | null {
  return hash.startsWith(SHARE_HASH_PREFIX) &&
    hash.length > SHARE_HASH_PREFIX.length
    ? routes.calculator(lang) + hash
    : null;
}

/**
 * `shareRedirect` as a script for the head of the landing page: it runs before the page is shown
 * and needs no other code of the app. `location.replace` keeps the landing page out of the history.
 */
export function shareRedirectScript(lang: string): string {
  const prefix = JSON.stringify(SHARE_HASH_PREFIX);
  const target = JSON.stringify(routes.calculator(lang));
  return `(function(){var h=location.hash;if(h.indexOf(${prefix})===0&&h.length>${String(SHARE_HASH_PREFIX.length)})location.replace(${target}+h)})()`;
}

/** The repository of the project and its pages that the site links. */
export const REPO_URL = "https://github.com/Stiffi136/once-human-tools";
export const LICENSE_URL = `${REPO_URL}/blob/main/LICENSE`;
/** The list of numbers that only the game can confirm. */
export const CHECKS_URL = `${REPO_URL}/blob/main/docs/in-game-checks.md`;
