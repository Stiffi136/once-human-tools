/**
 * The files of a data snapshot folder that go into the site (vite.config.ts copies them to
 * <base>snapshot/). Only the manifest and the files it lists; nothing else of the folder (.git,
 * README.md). Node only.
 */
import fs from "node:fs";
import path from "node:path";

/** The files of the data snapshot in `dir` (manifest first), or null without a usable one. */
export function snapshotFiles(
  dir: string,
): { id: string; schema: unknown; files: string[] } | null {
  const manifest = path.join(dir, "manifest.json");
  if (!fs.existsSync(manifest)) return null;
  let m: {
    format?: string;
    id?: string;
    schema?: unknown;
    index?: { file: string };
    sources?: { file: string };
    packs?: { file: string }[];
  };
  try {
    m = JSON.parse(fs.readFileSync(manifest, "utf8"));
  } catch {
    console.warn(
      `[snapshot] ${manifest} cannot be read: the site has no snapshot`,
    );
    return null;
  }
  if (
    m.format !== "once-human-tools/data-snapshot" ||
    !m.id ||
    !m.index ||
    !Array.isArray(m.packs)
  ) {
    console.warn(
      `[snapshot] ${manifest} is not a data snapshot: the site has no snapshot`,
    );
    return null;
  }
  const files = [
    "manifest.json",
    m.index.file,
    ...(m.sources ? [m.sources.file] : []),
    ...m.packs.map((p) => p.file),
  ];
  const missing = files.filter((f) => !fs.existsSync(path.join(dir, f)));
  if (missing.length) {
    console.warn(
      `[snapshot] ${dir}: files missing (${missing.join(", ")}): the site has no snapshot`,
    );
    return null;
  }
  return { id: m.id, schema: m.schema, files };
}
