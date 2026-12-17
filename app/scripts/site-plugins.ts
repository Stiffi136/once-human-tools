/**
 * Vite plugins of the static site that only act in a build (vite.config.ts):
 *
 * - kbCounts: the counts of the knowledge base start page for the build's snapshot as the constant
 *   __OH_KB_COUNTS__ (src/lib/kb/site-counts.ts).
 * - serviceWorker: <base>sw.js (src/sw/sw.ts, bundled with esbuild) and <base>sw-keep.json (the
 *   hashed files of this build, which the worker keeps in its cache).
 *
 * See docs/development.md, "Service worker and caching". Node only.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { buildSync } from "esbuild";
import type { Plugin } from "vite";
import {
  SW_FILE,
  SW_KEEP_FILE,
  swRoute,
  type SwKeep,
} from "../src/lib/sw-routes";
import { snapshotFiles } from "./snapshot/site-files";

const APP = path.resolve(__dirname, "..");

/**
 * The counts per kind of the knowledge base for the snapshot in `snapshotDir`, made by
 * scripts/kb/site-counts.ts in a child process (it decodes the snapshot, about 3 s). Only in a build:
 * the dev server leaves the constant null and the start page counts in the browser.
 */
export function kbCounts(snapshotDir: string): Plugin {
  return {
    name: "oh-kb-counts",
    config(_, env) {
      let counts: unknown = null;
      if (env.command === "build" && snapshotFiles(snapshotDir)) {
        try {
          const out = execFileSync(
            process.execPath,
            [
              path.join(APP, "node_modules/jiti/lib/jiti-cli.mjs"),
              path.join(APP, "scripts/kb/site-counts.ts"),
              snapshotDir,
            ],
            {
              encoding: "utf8",
              stdio: ["ignore", "pipe", "ignore"],
              maxBuffer: 1 << 20,
            },
          );
          counts = JSON.parse(out);
        } catch (e) {
          const msg = String((e as Error).message).split("\n")[0];
          console.warn(
            `[kb-counts] not made (${msg}): the start page counts in the browser`,
          );
        }
      }
      return { define: { __OH_KB_COUNTS__: JSON.stringify(counts) } };
    },
  };
}

/** Paths of the files below `dir` (relative, with "/"). */
function walk(dir: string, rel = ""): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(path.join(dir, rel), {
    withFileTypes: true,
  })) {
    const p = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...walk(dir, p));
    else out.push(p);
  }
  return out;
}

/**
 * The service worker of the static site: after the client build (the chunks of the languages and
 * the snapshot are written by then) sw.js and sw-keep.json go into the output folder.
 */
export function serviceWorker(): Plugin {
  let outDir = "";
  let base = "/";
  let ssr = false;
  let build = "";
  let isBuild = false;
  return {
    name: "oh-service-worker",
    configResolved(c) {
      outDir = path.resolve(c.root, c.build.outDir);
      base = c.base;
      ssr = !!c.build.ssr;
      isBuild = c.command === "build";
      build = JSON.parse(String(c.define?.__OH_BUILD__ ?? '""')) as string;
    },
    closeBundle() {
      if (!isBuild || ssr) return;
      const files = walk(outDir)
        .filter((f) => swRoute(base + f, base) === "immutable")
        .sort();
      const keep: SwKeep = { build, files };
      fs.writeFileSync(path.join(outDir, SW_KEEP_FILE), JSON.stringify(keep));
      buildSync({
        entryPoints: [path.join(APP, "src/sw/sw.ts")],
        outfile: path.join(outDir, SW_FILE),
        bundle: true,
        format: "iife",
        target: "es2020",
        minify: true,
        define: { __OH_SW_BUILD__: JSON.stringify(build) },
        logLevel: "warning",
      });
      console.log(
        `[sw] ${SW_FILE} (build ${build}), ${files.length} hashed files in ${SW_KEEP_FILE}`,
      );
    },
  };
}
