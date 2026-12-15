/**
 * The check of the snapshot folder for `snapshot:update`: it must be (the top of) a git worktree of
 * the branch data-snapshot. Paths are compared by their real location: `git rev-parse
 * --show-toplevel` prints the real path, but the folder may be a symlink (a worktree outside the
 * repository, linked as `snapshot/`).
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const tryGit = (cwd: string, ...args: string[]) => {
  try {
    return execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
};

/** The real path of `p` (symlinks resolved), or the normalized path when it does not exist. */
export function realPath(p: string): string {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

/** True when `dir` (a symlink is followed) is the top folder of a worktree with `branch` checked out. */
export function isWorktreeOf(dir: string, branch: string): boolean {
  const current = tryGit(dir, "rev-parse", "--abbrev-ref", "HEAD");
  const top = tryGit(dir, "rev-parse", "--show-toplevel");
  return current === branch && top !== null && realPath(top) === realPath(dir);
}
