/**
 * A Vite plugin of the static site (build only) for files that a script precomputes from the build's
 * data snapshot with the app's own code: the lists of the knowledge base (scripts/kb/site-lists.ts)
 * and the game context of the calculator (scripts/calc/site-calc.ts). The script runs in a child
 * process, writes its files into a temporary folder and prints a JSON value with `files`; the plugin
 * sets that value as a constant of the build and copies the files next to the snapshot
 * (`<base>snapshot/`). Without a snapshot, in the dev server, with `<env>=off` (to check the other
 * way) or when the script fails: the constant is null (the pages make the data in the browser).
 * Node only; no import of app code (vite.config.ts loads this file).
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Plugin } from "vite";
import { snapshotFiles } from "./snapshot/site-files";

const APP = path.resolve(__dirname, "..");

export interface PrecomputedOptions {
  /** Plugin name and log prefix ("kb-lists"). */
  name: string;
  /** The script, relative to app/: `<script> <snapshot dir> <out dir>`. */
  script: string;
  /** The constant of the build ("__OH_KB_LISTS__"). */
  define: string;
  /** Environment variable that switches it off with "off". */
  env: string;
  /** Log line after copying: what the files are. */
  what: (count: number) => string;
  /** Log line when it fails: what the pages do then. */
  fallback: string;
}

/** The file names in the value that the script printed (every `file` property, at any depth). */
function fileNames(v: unknown, out: string[] = []): string[] {
  if (Array.isArray(v)) for (const x of v) fileNames(x, out);
  else if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (typeof o.file === "string") out.push(o.file);
    for (const k of Object.keys(o)) if (k !== "file") fileNames(o[k], out);
  }
  return out;
}

export function sitePrecomputed(
  snapshotDir: string,
  o: PrecomputedOptions,
): Plugin {
  let tmp = "";
  let value: unknown = null;
  let outDir = "";
  let ssr = false;
  return {
    name: `oh-${o.name}`,
    config(user, env) {
      // the client build only: the server build (static pages) does not load them
      const wanted = process.env[o.env] !== "off";
      if (
        wanted &&
        env.command === "build" &&
        !env.isSsrBuild &&
        !user.build?.ssr &&
        snapshotFiles(snapshotDir)
      ) {
        tmp = fs.mkdtempSync(path.join(os.tmpdir(), `oh-${o.name}-`));
        try {
          const out = execFileSync(
            process.execPath,
            [
              path.join(APP, "node_modules/jiti/lib/jiti-cli.mjs"),
              path.join(APP, o.script),
              snapshotDir,
              tmp,
            ],
            {
              encoding: "utf8",
              stdio: ["ignore", "pipe", "ignore"],
              maxBuffer: 1 << 24,
            },
          );
          value = JSON.parse(out);
        } catch (e) {
          value = null;
          console.warn(
            `[${o.name}] not made (${String((e as Error).message).split("\n")[0]}): ${o.fallback}`,
          );
        }
      }
      return { define: { [o.define]: JSON.stringify(value) } };
    },
    configResolved(c) {
      outDir = path.resolve(c.root, c.build.outDir);
      ssr = !!c.build.ssr;
    },
    // after the snapshot plugin has copied the snapshot (it empties <out>/snapshot first)
    writeBundle: {
      sequential: true,
      order: "post",
      handler() {
        if (ssr || !value || !tmp) return;
        const to = path.join(outDir, "snapshot");
        if (!fs.existsSync(to)) return;
        const files = fileNames(value);
        for (const f of files)
          fs.copyFileSync(path.join(tmp, f), path.join(to, f));
        const bytes = files.reduce(
          (s, f) => s + fs.statSync(path.join(to, f)).size,
          0,
        );
        console.log(
          `[${o.name}] ${o.what(files.length)} (${(bytes / 1e6).toFixed(2)} MB) -> ${to}`,
        );
      },
    },
    closeBundle() {
      if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
      tmp = "";
    },
  };
}
