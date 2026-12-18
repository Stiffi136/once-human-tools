/**
 * npm run snapshot:build [-- --game <folder>] [-- --out <folder>] [-- --older-icons]
 *
 * Makes the data snapshot from the game files (default: ../gamefiles) in the snapshot folder
 * (default: $SNAPSHOT_DIR, else ../snapshot, the worktree of the branch data-snapshot).
 * Exit code 1 when the game data has critical problems or the check of the snapshot fails.
 */
import path from "node:path";
import {
  buildSnapshot,
  DEFAULT_GAME_DIR,
  DEFAULT_SNAPSHOT_DIR,
  sizeReport,
  SnapshotBuildError,
} from "./build";

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const gameDir = path.resolve(
  arg("--game") ?? process.env.SNAPSHOT_GAME_DIR ?? DEFAULT_GAME_DIR,
);
const outDir = path.resolve(
  arg("--out") ?? process.env.SNAPSHOT_DIR ?? DEFAULT_SNAPSHOT_DIR,
);

try {
  const r = await buildSnapshot({
    gameDir,
    outDir,
    log: (l) => console.log(l),
    olderIcons: process.argv.includes("--older-icons"),
  });
  const m = r.manifest;
  console.log(
    `\nsnapshot ${m.id} (schema ${m.schema}) of game version ${m.game.svn ?? "?"} ${m.game.packageType ?? ""} in ${outDir}`,
  );
  console.log(r.unchanged ? "content unchanged" : "new content");
  console.log(sizeReport(m));
  console.log(`times: ${JSON.stringify(r.seconds)}`);
} catch (e) {
  console.error(e instanceof SnapshotBuildError ? e.message : e);
  process.exit(1);
}
