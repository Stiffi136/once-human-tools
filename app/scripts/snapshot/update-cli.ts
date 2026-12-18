/**
 * npm run snapshot:update [-- --game <folder>] [-- --push] [-- --older-icons]
 *
 * Makes the snapshot again and commits it on the branch data-snapshot (an orphan branch: no game
 * data on main), one commit per game version:
 *
 *  1. the snapshot folder ($SNAPSHOT_DIR, else ../snapshot; may be a symlink to the worktree) is a
 *     worktree of data-snapshot; it is made when it is missing (from the local branch, from origin/data-snapshot, or as a new orphan
 *     branch),
 *  2. `snapshot:build` into it (validation and check of the result; a failure commits nothing),
 *  3. a commit "Snapshot: game version <svn> <package type>" when the content changed,
 *  4. with --push only: `git push origin data-snapshot`.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  APP_DIR,
  buildSnapshot,
  DEFAULT_GAME_DIR,
  DEFAULT_SNAPSHOT_DIR,
  readManifest,
  sizeReport,
  SnapshotBuildError,
} from "./build";
import { isWorktreeOf } from "./worktree";

const BRANCH = "data-snapshot";
const argv = process.argv.slice(2);
const arg = (name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const gameDir = path.resolve(
  arg("--game") ?? process.env.SNAPSHOT_GAME_DIR ?? DEFAULT_GAME_DIR,
);
const dir = path.resolve(process.env.SNAPSHOT_DIR ?? DEFAULT_SNAPSHOT_DIR);
const push = argv.includes("--push");

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const tryGit = (cwd: string, ...args: string[]) => {
  try {
    return git(cwd, ...args);
  } catch {
    return null;
  }
};

function ensureWorktree(): void {
  if (fs.existsSync(dir)) {
    if (!isWorktreeOf(dir, BRANCH)) {
      throw new SnapshotBuildError(
        `${dir} exists but is no worktree of the branch ${BRANCH}`,
      );
    }
    return;
  }
  const repo = git(APP_DIR, "rev-parse", "--show-toplevel");
  if (
    tryGit(repo, "rev-parse", "--verify", "--quiet", `refs/heads/${BRANCH}`)
  ) {
    git(repo, "worktree", "add", dir, BRANCH);
  } else if (
    tryGit(
      repo,
      "rev-parse",
      "--verify",
      "--quiet",
      `refs/remotes/origin/${BRANCH}`,
    )
  ) {
    git(repo, "worktree", "add", "-b", BRANCH, dir, `origin/${BRANCH}`);
  } else {
    // a new orphan branch (git 2.39 has no "worktree add --orphan")
    git(repo, "worktree", "add", "--detach", dir);
    git(dir, "checkout", "--orphan", BRANCH);
    git(dir, "rm", "-rf", "--quiet", ".");
  }
  console.log(`worktree of ${BRANCH} in ${dir}`);
}

try {
  ensureWorktree();
  const before = readManifest(dir);
  const r = await buildSnapshot({
    gameDir,
    outDir: dir,
    log: (l) => console.log(l),
    olderIcons: process.argv.includes("--older-icons"),
  });
  const m = r.manifest;
  console.log(sizeReport(m));
  git(dir, "add", "-A");
  if (git(dir, "status", "--porcelain") === "") {
    console.log(`no change: the snapshot ${m.id} is already committed`);
  } else {
    const appCommit = git(APP_DIR, "rev-parse", "--short", "HEAD");
    const again =
      before?.game.svn === m.game.svn &&
      !!tryGit(dir, "rev-parse", "--verify", "--quiet", "HEAD");
    const title =
      `Snapshot: game version ${m.game.svn ?? "unknown"} ${m.game.packageType ?? ""}`.trimEnd() +
      (again ? ` (rebuilt for app ${appCommit})` : "");
    const body = [
      `Snapshot ${m.id}, schema ${m.schema}, made by app commit ${appCommit}.`,
      `${(m.bytes / 1e6).toFixed(1)} MB in ${m.packs.length} packs, ${m.counts.tables} tables, icons: ${m.counts.icons}${m.icons?.svn ? ` (of game version ${m.icons.svn}, --older-icons)` : ""}.`,
    ].join("\n");
    git(dir, "commit", "--quiet", "-m", title, "-m", body);
    console.log(
      `committed on ${BRANCH}: ${git(dir, "log", "--oneline", "-1")}`,
    );
  }
  if (push) {
    git(dir, "push", "-u", "origin", BRANCH);
    console.log(`pushed ${BRANCH}`);
  } else {
    console.log(`not pushed (use --push)`);
  }
} catch (e) {
  console.error(e instanceof SnapshotBuildError ? e.message : e);
  process.exit(1);
}
