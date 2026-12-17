/**
 * The entity counts per kind of the knowledge base start page, made from a data snapshot folder
 * with the browser's code (SnapshotData, KbResolver). The build puts them into the page as a
 * constant (vite.config.ts, src/lib/kb/site-counts.ts), so the start page loads no snapshot pack
 * for its numbers. Node only.
 *
 *   jiti scripts/kb/site-counts.ts <snapshot dir>   prints the counts as JSON
 */
import { KbResolver } from "../../src/lib/kb/resolve";
import type { KbDataSource } from "../../src/lib/kb/source";
import { KB_KINDS } from "../../src/lib/kb/types";
import type { SiteKbCounts } from "../../src/lib/kb/site-counts";
import { blobSource } from "../snapshot/select";
import { openSnapshot, snapshotBlobs } from "../snapshot/verify";

/** The counts of the knowledge base for the snapshot in `dir` (every kind). */
export async function snapshotKbCounts(dir: string): Promise<SiteKbCounts> {
  const snap = openSnapshot(dir);
  const { blobs, texts } = await snapshotBlobs(snap);
  const src = blobSource(blobs, texts);
  // the counts do not depend on the language: no translator
  const source: KbDataSource = {
    info: async () => ({
      id: "site-counts",
      svn: null,
      date: "",
      origin: "snapshot",
    }),
    getTable: src.getTable,
    keys: src.keys,
    translator: async () => null,
  };
  const counts = await new KbResolver(source).counts(KB_KINDS);
  return {
    snapshot: snap.manifest.id,
    fingerprint: snap.manifest.game.fingerprint,
    counts,
  };
}

const cli = process.argv[1] && /site-counts\.ts$/.test(process.argv[1]);
if (cli) {
  const dir = process.argv[2];
  if (!dir) {
    console.error("usage: jiti scripts/kb/site-counts.ts <snapshot dir>");
    process.exit(2);
  }
  // console.warn of the loaders goes to stderr; stdout is the JSON only
  process.stdout.write(JSON.stringify(await snapshotKbCounts(dir)) + "\n");
}
