/**
 * The game files of a folder for the extraction in Node (the same InputFile shape as the browser's
 * File objects): the needed files and the resource archives (res_*_pack_N.npk) at the top level.
 */
import fs from "node:fs";
import path from "node:path";
import {
  NEEDED_FILES,
  resArchives,
  type InputFile,
} from "../../src/lib/extract";
import { RES_ARCHIVE } from "../../src/lib/icons";

export interface GameFolder {
  dir: string;
  files: Record<string, InputFile>;
  getFile: (rel: string) => InputFile | null;
  res: [string, InputFile][];
}

export async function gameFolder(dir: string): Promise<GameFolder> {
  const files: Record<string, InputFile> = {};
  const add = async (rel: string) => {
    const p = path.join(dir, rel);
    if (!fs.existsSync(p)) return;
    const blob = await fs.openAsBlob(p);
    files[rel] = {
      size: blob.size,
      lastModified: fs.statSync(p).mtimeMs,
      slice: (a, b) => blob.slice(a, b),
    };
  };
  for (const rel of NEEDED_FILES) await add(rel);
  for (const name of fs.existsSync(dir) ? fs.readdirSync(dir) : [])
    if (RES_ARCHIVE.test(name)) await add(name);
  return {
    dir,
    files,
    getFile: (rel) => files[rel] ?? null,
    res: resArchives(files),
  };
}

/** Bytes of a range of a file. */
export async function readBytes(
  f: InputFile,
  start = 0,
  end = f.size,
): Promise<Uint8Array> {
  return new Uint8Array(await f.slice(start, end).arrayBuffer());
}
