/**
 * The service worker of the site (docs/development.md, "Service worker and caching"). Only in a
 * build: vite.config.ts (scripts/site-plugins.ts) bundles this file to <base>sw.js; the pages
 * register it with an inline script of the head (components/router-head), the dev server does not.
 *
 * - Files with a content hash in the name (code chunks, snapshot packs, icons): cache first. They
 *   stay across deploys, so a visit after a new deploy loads only what changed.
 * - Everything else (pages, snapshot/manifest.json, q-data.json …): network first, the last copy
 *   when the network fails. So a page and the snapshot that were loaded once work offline.
 * - Updates: a new deploy has a new sw.js (its build id). It waits until no tab of the site uses
 *   the old one (no skipWaiting: an open page keeps its chunks), then drops the hashed files that
 *   the new build no longer lists (sw-keep.json) and takes the open pages without a worker.
 */
import {
  SW_CACHE_IMMUTABLE,
  SW_CACHE_PAGES,
  SW_CACHE_PREFIX,
  SW_KEEP_FILE,
  swCacheKey,
  swRoute,
  swStale,
  type SwKeep,
} from "../lib/sw-routes";

declare const __OH_SW_BUILD__: string;

const sw = self as unknown as ServiceWorkerGlobalScope;
const BASE = new URL(sw.registration.scope).pathname;

sw.addEventListener("install", () => {
  // nothing to fetch ahead: the files are cached when a page loads them
});

/** Drop the caches of older rules and the hashed files that this build no longer has. */
async function cleanUp(): Promise<void> {
  for (const name of await caches.keys()) {
    if (
      name.startsWith(SW_CACHE_PREFIX) &&
      name !== SW_CACHE_IMMUTABLE &&
      name !== SW_CACHE_PAGES
    )
      await caches.delete(name);
  }
  let keep: SwKeep;
  try {
    const res = await fetch(BASE + SW_KEEP_FILE, { cache: "no-store" });
    if (!res.ok) return;
    keep = (await res.json()) as SwKeep;
  } catch {
    return; // offline: next time
  }
  // a newer deploy is already online: its worker cleans up
  if (keep.build !== __OH_SW_BUILD__ || !Array.isArray(keep.files)) return;
  const cache = await caches.open(SW_CACHE_IMMUTABLE);
  const urls = (await cache.keys()).map((r) => r.url);
  for (const url of swStale(urls, keep.files, BASE)) await cache.delete(url);
}

sw.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      try {
        await cleanUp();
      } catch {
        // a failed clean-up must not stop the worker
      }
      // pages without a worker (the first visit) use this one at once; there is no page of an old
      // worker any more (it waited for them), so no page changes its worker while it runs
      await sw.clients.claim();
    })(),
  );
});

/** A response that may be cached: complete, from this origin, not redirected. */
const cacheable = (res: Response) =>
  res.status === 200 && res.type === "basic" && !res.redirected;

/** Store a copy while the page reads the response (the event lives until the copy is stored). */
function store(
  event: FetchEvent,
  cache: Cache,
  key: string,
  res: Response,
): void {
  if (cacheable(res))
    event.waitUntil(cache.put(key, res.clone()).catch(() => undefined));
}

async function cacheFirst(event: FetchEvent): Promise<Response> {
  const cache = await caches.open(SW_CACHE_IMMUTABLE);
  const key = swCacheKey(event.request.url);
  const hit = await cache.match(key);
  if (hit) return hit;
  const res = await fetch(event.request);
  store(event, cache, key, res);
  return res;
}

async function networkFirst(event: FetchEvent): Promise<Response> {
  const cache = await caches.open(SW_CACHE_PAGES);
  const key = swCacheKey(event.request.url);
  try {
    const res = await fetch(event.request);
    store(event, cache, key, res);
    return res;
  } catch (e) {
    const hit = await cache.match(key);
    if (hit) return hit;
    throw e;
  }
}

sw.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (url.origin !== sw.location.origin) return;
  const route = swRoute(url.pathname, BASE, req.method);
  if (route === "bypass") return;
  event.respondWith(
    route === "immutable" ? cacheFirst(event) : networkFirst(event),
  );
});
