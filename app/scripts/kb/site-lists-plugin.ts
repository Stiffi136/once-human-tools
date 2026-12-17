/**
 * Vite plugin of the static site (build only): the precomputed lists of the knowledge base for the
 * build's data snapshot (src/lib/kb/list-cache.ts, site-lists.ts). scripts/kb/site-lists.ts makes them
 * in a child process with the app's own code (about 5 s), so they always fit this build; the plugin
 * sets the constant __OH_KB_LISTS__ and copies the files next to the snapshot
 * (`<base>snapshot/kb-list-<kind>-<lang>-<hash>.json.zst`). Without a snapshot, in the dev server,
 * with `KB_LISTS=off` (to check the other way) or when making them fails: null (the list pages make
 * their lists in the browser and keep them in IndexedDB). Node only; no import of app code
 * (vite.config.ts loads this file).
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Plugin } from "vite";
import { snapshotFiles } from "../snapshot/site-files";

const APP = path.resolve(__dirname, "../..");

export function kbLists(snapshotDir: string): Plugin {
  let tmp = "";
  let lists: { files: Record<string, { file: string }> } | null = null;
  let outDir = "";
  let ssr = false;
  return {
    name: "oh-kb-lists",
    config(user, env) {
      // the client build only: the server build (static pages) does not load lists
      const wanted = process.env.KB_LISTS !== "off";
      if (
        wanted &&
        env.command === "build" &&
        !env.isSsrBuild &&
        !user.build?.ssr &&
        snapshotFiles(snapshotDir)
      ) {
        tmp = fs.mkdtempSync(path.join(os.tmpdir(), "oh-kb-lists-"));
        try {
          const out = execFileSync(
            process.execPath,
            [
              path.join(APP, "node_modules/jiti/lib/jiti-cli.mjs"),
              path.join(APP, "scripts/kb/site-lists.ts"),
              snapshotDir,
              tmp,
            ],
            {
              encoding: "utf8",
              stdio: ["ignore", "pipe", "ignore"],
              maxBuffer: 1 << 22,
            },
          );
          lists = JSON.parse(out);
        } catch (e) {
          lists = null;
          console.warn(
            `[kb-lists] not made (${String((e as Error).message).split("\n")[0]}): the list pages make them in the browser`,
          );
        }
      }
      return { define: { __OH_KB_LISTS__: JSON.stringify(lists) } };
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
        if (ssr || !lists || !tmp) return;
        const to = path.join(outDir, "snapshot");
        if (!fs.existsSync(to)) return;
        const files = Object.values(lists.files).map((f) => f.file);
        for (const f of files)
          fs.copyFileSync(path.join(tmp, f), path.join(to, f));
        const bytes = files.reduce(
          (s, f) => s + fs.statSync(path.join(to, f)).size,
          0,
        );
        console.log(
          `[kb-lists] ${files.length} lists of the knowledge base (${(bytes / 1e6).toFixed(2)} MB) -> ${to}`,
        );
      },
    },
    closeBundle() {
      if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
      tmp = "";
    },
  };
}
