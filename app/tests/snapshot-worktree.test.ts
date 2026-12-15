/** `snapshot:update` accepts the snapshot folder as a symlink to the worktree of data-snapshot. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isWorktreeOf, realPath } from "../scripts/snapshot/worktree";

describe("snapshot worktree check", () => {
  const tmp = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "oh-worktree-")),
  );
  const repo = path.join(tmp, "repo");
  const work = path.join(tmp, "work", "snapshot");
  const link = path.join(repo, "snapshot");
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", args, {
      cwd,
      stdio: "ignore",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "t",
        GIT_AUTHOR_EMAIL: "t@example.com",
        GIT_COMMITTER_NAME: "t",
        GIT_COMMITTER_EMAIL: "t@example.com",
      },
    });

  beforeAll(() => {
    fs.mkdirSync(repo, { recursive: true });
    git(repo, "init", "-q", "-b", "main");
    git(repo, "commit", "-q", "--allow-empty", "-m", "start");
    fs.mkdirSync(path.dirname(work), { recursive: true });
    git(repo, "worktree", "add", "-q", "-b", "data-snapshot", work);
    fs.symlinkSync(path.relative(repo, work), link);
  });
  afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

  it("accepts the worktree itself", () => {
    expect(isWorktreeOf(work, "data-snapshot")).toBe(true);
  });
  it("accepts a symlink to the worktree (git prints the real path)", () => {
    expect(isWorktreeOf(link, "data-snapshot")).toBe(true);
    expect(realPath(link)).toBe(work);
  });
  it("refuses another branch, a sub folder and a folder that is no worktree", () => {
    expect(isWorktreeOf(repo, "data-snapshot")).toBe(false);
    expect(isWorktreeOf(work, "main")).toBe(false);
    fs.mkdirSync(path.join(work, "icons"));
    expect(isWorktreeOf(path.join(work, "icons"), "data-snapshot")).toBe(false);
    const plain = path.join(tmp, "plain");
    fs.mkdirSync(plain);
    expect(isWorktreeOf(plain, "data-snapshot")).toBe(false);
  });
});
