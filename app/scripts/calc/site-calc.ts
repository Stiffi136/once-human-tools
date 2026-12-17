/**
 * The precomputed game context of the calculator (src/components/calculator/calc-pack.ts) for a data
 * snapshot folder, made with the browser's code (SnapshotData, makeCalcPack): the pack, the texts per
 * language and the chunks of trees, zstd like the snapshot's packs. The site build runs it on its
 * snapshot (vite.config.ts calcPack, scripts/site-precomputed.ts) and puts the files next to the
 * snapshot; the calculator and its workers then load about 0.6 MB instead of 10 MB of tables. Node
 * only.
 *
 *   jiti scripts/calc/site-calc.ts <snapshot dir> <out dir>   writes the files, prints SiteCalcPack as JSON
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { makeCalcPack } from "../../src/components/calculator/calc-pack";
import type { SiteCalcPack } from "../../src/lib/calc-site";
import { FALLBACK_LANG, textLookup } from "../../src/lib/game-texts";
import type { SnapshotFile } from "../../src/lib/snapshot-format";
import { zstd } from "../snapshot/build";
import { blobSource } from "../snapshot/select";
import { openSnapshot, snapshotBlobs } from "../snapshot/verify";

/** Write the pack of the snapshot in `dir` to `out`; returns the constant of the build. */
export async function snapshotCalcPack(
  dir: string,
  out: string,
  log: (line: string) => void = () => {},
): Promise<SiteCalcPack> {
  const t = Date.now();
  const snap = openSnapshot(dir);
  const { blobs, texts } = await snapshotBlobs(snap);
  const src = blobSource(blobs, texts);
  // like data.ts: the English texts stand in for a text that the language does not have
  const fallback = src.textMap(FALLBACK_LANG);
  const translators = Object.fromEntries(
    snap.manifest.langs.map((lang) => {
      const m = src.textMap(lang);
      return [
        lang,
        m ? textLookup(m, lang === FALLBACK_LANG ? null : fallback) : null,
      ];
    }),
  );
  const made = await makeCalcPack(src.getTable, src.keys, translators, {
    chunks: true,
  });
  fs.mkdirSync(out, { recursive: true });
  const write = (name: string, value: unknown): SnapshotFile => {
    const raw = new TextEncoder().encode(JSON.stringify(value));
    const bytes = zstd(raw);
    const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
    const file = `${name}-${sha256.slice(0, 16)}.json.zst`;
    fs.writeFileSync(path.join(out, file), bytes);
    return { file, sha256, bytes: bytes.length, rawBytes: raw.length };
  };
  const kb = (f: SnapshotFile[]) =>
    `${(f.reduce((s, x) => s + x.bytes, 0) / 1e3).toFixed(0)} kB (${(f.reduce((s, x) => s + x.rawBytes, 0) / 1e6).toFixed(2)} MB unpacked)`;
  const pack = write("calc-context", made.pack);
  log(`pack: ${kb([pack])}`);
  const textFiles: Record<string, SnapshotFile> = {};
  for (const [lang, v] of Object.entries(made.texts)) {
    textFiles[lang] = write(`calc-context-texts-${lang}`, v);
    log(`texts ${lang}: ${v.texts.length} texts, ${kb([textFiles[lang]])}`);
  }
  const trees = made.chunks.map((c) => write("calc-context-trees", c));
  log(
    `trees: ${made.pack.trees?.names.length ?? 0} in ${trees.length} chunks, ${kb(trees)}; ${Date.now() - t} ms`,
  );
  return { snapshot: snap.manifest.id, pack, texts: textFiles, trees };
}

const cli = process.argv[1] && /site-calc\.ts$/.test(process.argv[1]);
if (cli) {
  const [dir, out] = process.argv.slice(2);
  if (!dir || !out) {
    console.error(
      "usage: jiti scripts/calc/site-calc.ts <snapshot dir> <out dir>",
    );
    process.exit(2);
  }
  // the log and console.warn of the loaders go to stderr; stdout is the JSON only
  const made = await snapshotCalcPack(dir, out, (l) => console.error(l));
  process.stdout.write(JSON.stringify(made) + "\n");
}
