/**
 * Vite plugin of the static site (build only): the precomputed game context of the calculator for the
 * build's data snapshot (src/components/calculator/calc-pack.ts, src/lib/calc-site.ts).
 * scripts/calc/site-calc.ts makes it in a child process with the app's own code (about 10 s), so it
 * always fits this build; the plugin sets the constant __OH_CALC_PACK__ and copies the files next to
 * the snapshot (`<base>snapshot/calc-context-<hash>.json.zst`, `calc-context-texts-<lang>-<hash>.json.zst`,
 * `calc-context-trees-<hash>.json.zst`). Without a snapshot, in the dev server, with `CALC_PACK=off` (to check
 * the other way) or when making it fails: null (the calculator makes it in the browser). See
 * scripts/site-precomputed.ts. Node only; no import of app code (vite.config.ts loads this file).
 */
import type { Plugin } from "vite";
import { sitePrecomputed } from "../site-precomputed";

export function calcPack(snapshotDir: string): Plugin {
  return sitePrecomputed(snapshotDir, {
    name: "calc-pack",
    script: "scripts/calc/site-calc.ts",
    define: "__OH_CALC_PACK__",
    env: "CALC_PACK",
    what: (n) => `${n} files of the calculator's game context`,
    fallback: "the calculator makes it in the browser",
  });
}
