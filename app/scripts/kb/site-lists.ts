/**
 * The precomputed lists of the knowledge base (src/lib/kb/list-cache.ts) for a data snapshot folder,
 * made with the browser's code (SnapshotData, KbResolver.fullList): one file per kind and language,
 * zstd like the snapshot's packs. The site build runs it on its snapshot (vite.config.ts kbLists)
 * and puts the files next to the snapshot; the list pages then load one small file instead of the
 * tables and the game texts. Node only.
 *
 *   jiti scripts/kb/site-lists.ts <snapshot dir> <out dir>   writes the files, prints SiteKbLists as JSON
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { encodeListView } from "../../src/lib/kb/list-cache";
import { KbResolver } from "../../src/lib/kb/resolve";
import type { KbDataSource } from "../../src/lib/kb/source";
import type { SiteKbLists } from "../../src/lib/kb/site-lists";
import { KB_KINDS } from "../../src/lib/kb/types";
import { FALLBACK_LANG, textLookup } from "../../src/lib/game-texts";
import { zstd } from "../snapshot/build";
import { blobSource } from "../snapshot/select";
import { openSnapshot, snapshotBlobs } from "../snapshot/verify";

/** Write the lists of the snapshot in `dir` to `out`; returns the constant of the build. */
export async function snapshotKbLists(
  dir: string,
  out: string,
  log: (line: string) => void = () => {},
): Promise<SiteKbLists> {
  const snap = openSnapshot(dir);
  const { blobs, texts } = await snapshotBlobs(snap);
  const src = blobSource(blobs, texts);
  const source: KbDataSource = {
    info: async () => ({
      id: "site-lists",
      svn: null,
      date: "",
      origin: "snapshot",
    }),
    getTable: src.getTable,
    keys: src.keys,
    // like data.ts: the English texts stand in for a text that the language does not have
    translator: async (lang) => {
      const m = src.textMap(lang);
      return m
        ? textLookup(
            m,
            lang === FALLBACK_LANG ? null : src.textMap(FALLBACK_LANG),
          )
        : null;
    },
  };
  const r = new KbResolver(source);
  fs.mkdirSync(out, { recursive: true });
  const files: SiteKbLists["files"] = {};
  for (const lang of snap.manifest.langs) {
    for (const kind of KB_KINDS) {
      const t = Date.now();
      const view = await r.fullList(kind, lang);
      const raw = new TextEncoder().encode(
        JSON.stringify(encodeListView(view)),
      );
      const bytes = zstd(raw);
      const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
      const file = `kb-list-${kind}-${lang}-${sha256.slice(0, 16)}.json.zst`;
      fs.writeFileSync(path.join(out, file), bytes);
      files[`${kind}/${lang}`] = {
        file,
        sha256,
        bytes: bytes.length,
        rawBytes: raw.length,
      };
      log(
        `${kind}/${lang}: ${view.rows.length} rows, ${(bytes.length / 1e3).toFixed(0)} kB (${(raw.length / 1e3).toFixed(0)} kB unpacked), ${Date.now() - t} ms`,
      );
    }
  }
  return { snapshot: snap.manifest.id, files };
}

const cli = process.argv[1] && /site-lists\.ts$/.test(process.argv[1]);
if (cli) {
  const [dir, out] = process.argv.slice(2);
  if (!dir || !out) {
    console.error(
      "usage: jiti scripts/kb/site-lists.ts <snapshot dir> <out dir>",
    );
    process.exit(2);
  }
  // the log and console.warn of the loaders go to stderr; stdout is the JSON only
  const lists = await snapshotKbLists(dir, out, (l) => console.error(l));
  process.stdout.write(JSON.stringify(lists) + "\n");
}
