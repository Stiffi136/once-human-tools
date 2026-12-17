/**
 * Vite plugin of the static site (build only): the precomputed lists of the knowledge base for the
 * build's data snapshot (src/lib/kb/list-cache.ts, site-lists.ts). scripts/kb/site-lists.ts makes them
 * in a child process with the app's own code (about 5 s), so they always fit this build; the plugin
 * sets the constant __OH_KB_LISTS__ and copies the files next to the snapshot
 * (`<base>snapshot/kb-list-<kind>-<lang>-<hash>.json.zst`). Without a snapshot, in the dev server,
 * with `KB_LISTS=off` (to check the other way) or when making them fails: null (the list pages make
 * their lists in the browser and keep them in IndexedDB). See scripts/site-precomputed.ts. Node
 * only; no import of app code (vite.config.ts loads this file).
 */
import type { Plugin } from "vite";
import { sitePrecomputed } from "../site-precomputed";

export function kbLists(snapshotDir: string): Plugin {
  return sitePrecomputed(snapshotDir, {
    name: "kb-lists",
    script: "scripts/kb/site-lists.ts",
    define: "__OH_KB_LISTS__",
    env: "KB_LISTS",
    what: (n) => `${n} lists of the knowledge base`,
    fallback: "the list pages make them in the browser",
  });
}
