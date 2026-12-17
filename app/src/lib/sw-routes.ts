/**
 * The rules of the service worker (src/sw/sw.ts, docs/development.md "Service worker and caching"):
 * which request of the site it answers how. Pure functions: the worker, the build (the list of the
 * files to keep) and the tests use them.
 *
 * - "immutable": a file with a content hash in its name never changes: from the cache, else from
 *   the network and then cached (cache first). The code chunks of the build (`build/`, `assets/`),
 *   the packs and indexes of the data snapshot (`snapshot/<name>-<hash>.<ext>`) and its icons
 *   (`snapshot/icons/<hash>.<ext>`), whatever the compression or image format.
 * - "network": everything else of the site (the pages, `snapshot/manifest.json`, `q-data.json`, the
 *   favicon, `zstd.wasm`): from the network (the HTTP cache of the browser still applies), and the
 *   last copy from the cache when the network fails (offline).
 * - "bypass": not the service worker's business (another origin, outside the site, the worker's own
 *   files, not a GET).
 */

export type SwRoute = "immutable" | "network" | "bypass";

/** The file of the service worker and the list of the files that a build keeps (next to it). */
export const SW_FILE = "sw.js";
export const SW_KEEP_FILE = "sw-keep.json";

/** Cache names; a new version of the rules uses new names and drops the old caches. */
export const SW_CACHE_IMMUTABLE = "oh-immutable-v1";
export const SW_CACHE_PAGES = "oh-pages-v1";
export const SW_CACHE_PREFIX = "oh-";

/** A content hash in a snapshot file name: 12 to 64 hex digits (today 16). */
const SNAPSHOT_HASHED = /^snapshot\/(?:[^/]+\/)*(?:[\w.-]+-)?[0-9a-f]{12,64}\.[a-z0-9.]+$/;

/**
 * How the service worker answers a request for `path` (the path of the URL, without query) of a
 * site at `base` ("/once-human-tools/", "/"). `method` defaults to GET.
 */
export function swRoute(path: string, base: string, method = "GET"): SwRoute {
  if (method !== "GET" || !path.startsWith(base)) return "bypass";
  const rel = path.slice(base.length);
  if (rel === SW_FILE || rel === SW_KEEP_FILE) return "bypass";
  if (/^(?:build|assets)\/[^?#]+\.[a-z0-9]+$/.test(rel)) return "immutable";
  if (SNAPSHOT_HASHED.test(rel)) return "immutable";
  return "network";
}

/** The cache key of a request: the URL without query and fragment (a page with `?sort=…` is the same file). */
export function swCacheKey(url: string): string {
  const u = new URL(url);
  return u.origin + u.pathname;
}

/**
 * The entries of the cache of immutable files that a build no longer has: `cached` are the URLs
 * in the cache, `keep` the paths of the build's hashed files relative to `base` (sw-keep.json).
 */
export function swStale(cached: readonly string[], keep: readonly string[], base: string): string[] {
  const set = new Set(keep);
  return cached.filter((url) => {
    const path = new URL(url).pathname;
    if (!path.startsWith(base)) return true;
    return !set.has(decodeURIComponent(path.slice(base.length)));
  });
}

/** The content of sw-keep.json. */
export interface SwKeep {
  /** Id of the build (the same as in its sw.js). */
  build: string;
  /** Paths of the hashed files relative to the base. */
  files: string[];
}
