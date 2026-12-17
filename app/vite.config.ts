/**
 * Base Vite config. The static build (adapters/static/vite.config.ts) extends it.
 *
 * BASE_PATH: path of the site, e.g. "/once-human-tools/" for GitHub Pages (default "/").
 * SNAPSHOT_DIR: folder of the data snapshot (default "../snapshot", the worktree of the branch
 * data-snapshot); without one the site has no built-in game data (docs/data-snapshot.md).
 */
import fs from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin, type UserConfig } from "vite";
import { qwikVite } from "@builder.io/qwik/optimizer";
import { qwikCity } from "@builder.io/qwik-city/vite";
import { qwikSpeakInline } from "qwik-speak/inline";
import tsconfigPaths from "vite-tsconfig-paths";
import tailwindcss from "@tailwindcss/vite";
import { snapshotFiles } from "./scripts/snapshot/site-files";
import { kbLists } from "./scripts/kb/site-lists-plugin";
import { calcPack } from "./scripts/calc/site-calc-plugin";
import { kbCounts, serviceWorker } from "./scripts/site-plugins";
function basePath(): string {
  let b = process.env.BASE_PATH ?? "/";
  if (!b.startsWith("/")) b = "/" + b;
  if (!b.endsWith("/")) b += "/";
  return b;
}

/**
 * The data snapshot as static files under <base>snapshot/ (client build and dev server). The app
 * learns from __OH_SNAPSHOT__ whether the build has one ("" : no request for the manifest), and from
 * __OH_SNAPSHOT_GAME__ its game version and date (the landing page shows them without a request).
 */
function dataSnapshot(): Plugin {
  const dir = path.resolve(process.env.SNAPSHOT_DIR ?? path.join(__dirname, "../snapshot"));
  const snap = snapshotFiles(dir);
  let outDir = "";
  let ssr = false;
  return {
    name: "oh-data-snapshot",
    config: () => ({
      define: {
        __OH_SNAPSHOT__: JSON.stringify(snap?.id ?? ""),
        __OH_SNAPSHOT_GAME__: JSON.stringify(snap?.svn !== undefined ? { svn: snap.svn, createdAt: snap.createdAt ?? "" } : null),
      },
    }),
    configResolved(c) {
      outDir = path.resolve(c.root, c.build.outDir);
      ssr = !!c.build.ssr;
    },
    configureServer(server) {
      if (!snap) return;
      const base = basePath() + "snapshot/";
      // the file list follows the manifest: a new snapshot needs no restart of the dev server
      let files = new Set(snap.files);
      let stamp = "";
      const current = () => {
        const s = fs.statSync(path.join(dir, "manifest.json"), { throwIfNoEntry: false });
        const now = s ? `${s.mtimeMs}:${s.size}` : "";
        if (now !== stamp) {
          stamp = now;
          files = new Set(snapshotFiles(dir)?.files ?? []);
        }
        return files;
      };
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? "").split("?")[0];
        const file = url.startsWith(base) ? url.slice(base.length) : "";
        if (!file || !current().has(file)) return next();
        const type = file.endsWith(".json")
          ? "application/json"
          : file.endsWith(".png")
            ? "image/png"
            : file.endsWith(".webp")
              ? "image/webp"
              : "application/octet-stream";
        res.setHeader("Content-Type", type);
        res.end(fs.readFileSync(path.join(dir, file)));
      });
    },
    writeBundle() {
      if (ssr) return;
      if (!snap) {
        console.log(`[snapshot] none in ${dir}: the site has no built-in game data`);
        return;
      }
      const to = path.join(outDir, "snapshot");
      fs.rmSync(to, { recursive: true, force: true });
      fs.mkdirSync(to, { recursive: true });
      for (const f of snap.files) {
        fs.mkdirSync(path.dirname(path.join(to, f)), { recursive: true });
        fs.copyFileSync(path.join(dir, f), path.join(to, f));
      }
      console.log(`[snapshot] ${snap.id} (schema ${String(snap.schema)}) from ${dir} -> ${to}`);
    },
  };
}

/**
 * Modules named `*.dev.ts` / `*.dev.tsx` exist only in the dev server (tools such as the export of
 * the icon pack). A build gets a stub instead: every `export const` of the module becomes an empty
 * component, so the real module and its lazy segments are not in the bundle. Render such a
 * component only behind `import.meta.env.DEV`.
 */
function devOnly(): Plugin {
  let build = false;
  return {
    name: "oh-dev-only",
    enforce: "pre",
    configResolved(c) {
      build = c.command === "build";
    },
    load(id) {
      const file = id.split("?")[0];
      if (!build || !/\.dev\.tsx?$/.test(file)) return null;
      const names = [...fs.readFileSync(file, "utf8").matchAll(/^export const (\w+)/gm)].map((m) => m[1]);
      return names.map((n) => `export const ${n} = () => null;`).join("\n") + "\n";
    },
  };
}

export default defineConfig((): UserConfig => {
  return {
    base: basePath(),
    // id of this build: a game update that failed is read again after an app update (lib/app-build.ts)
    define: { __OH_BUILD__: JSON.stringify(Date.now().toString(36)) },
    plugins: [
      // MDX of the knowledge base (src/content/kb): headings keep their ids, no anchor icons
      qwikCity({
        mdxPlugins: {
          remarkGfm: true,
          rehypeSyntaxHighlight: true,
          rehypeAutolinkHeadings: false,
        },
      }),
      qwikVite(),
      qwikSpeakInline({
        supportedLangs: ["en", "de"],
        defaultLang: "en",
        assetsPath: "i18n",
      }),
      tsconfigPaths({ root: "." }),
      tailwindcss(),
      dataSnapshot(),
      // build only: the lists of the knowledge base for the build's snapshot (lib/kb/site-lists.ts)
      kbLists(path.resolve(process.env.SNAPSHOT_DIR ?? path.join(__dirname, "../snapshot"))),
      // build only: the game context of the calculator for the build's snapshot (lib/calc-site.ts)
      calcPack(path.resolve(process.env.SNAPSHOT_DIR ?? path.join(__dirname, "../snapshot"))),
      // build only: the counts of the knowledge base start page; the service worker (after the
      // plugins that write files: it lists the hashed files of the output folder)
      kbCounts(path.resolve(process.env.SNAPSHOT_DIR ?? path.join(__dirname, "../snapshot"))),
      serviceWorker(),
      devOnly(),
    ],
    build: {
      rollupOptions: {
        treeshake: {
          // `cn` comes from @qwik-ui/utils, whose theme helpers import "specificity" (css-tree,
          // 150 kB). Nothing of the app uses them: without side effects they leave the bundle.
          moduleSideEffects: (id) => !/\/node_modules\/(specificity|css-tree|mdn-data|source-map-js)\//.test(id),
        },
      },
    },
    worker: {
      format: "es",
    },
    server: {
      headers: {
        "Cache-Control": "public, max-age=0",
      },
    },
    preview: {
      headers: {
        "Cache-Control": "public, max-age=600",
      },
    },
  };
});
