/**
 * The files of a data snapshot folder that go into the site (vite.config.ts copies them to
 * <base>snapshot/). Only the manifest and the files it lists (with the icon files of its icon
 * index: the PNG and the WebP files); nothing else of the folder (.git, README.md). Node only.
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

/**
 * The files of the data snapshot in `dir` (manifest first), or null without a usable one; with the
 * game version (`svn`) and the date of the snapshot, when the manifest has them.
 */
export function snapshotFiles(dir: string): {
  id: string;
  schema: unknown;
  files: string[];
  svn?: number;
  createdAt?: string;
} | null {
  const manifest = path.join(dir, "manifest.json");
  if (!fs.existsSync(manifest)) return null;
  let m: {
    format?: string;
    id?: string;
    schema?: unknown;
    createdAt?: unknown;
    game?: { svn?: unknown };
    index?: { file: string };
    sources?: { file: string };
    packs?: { file: string }[];
    icons?: { index: { file: string } };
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
  if (m.icons) {
    files.push(m.icons.index.file);
    try {
      const raw = fs.readFileSync(path.join(dir, m.icons.index.file));
      const index = JSON.parse(
        (m.icons.index.file.endsWith(".zst")
          ? zlib.zstdDecompressSync(raw)
          : zlib.gunzipSync(raw)
        ).toString("utf8"),
      ) as { icons: [string, string, number, string?, string?][] };
      // the same as iconFile() and iconWebpFile() of snapshot-format.ts (no import: vite.config.ts
      // loads this file)
      for (const hash of new Set(index.icons.map((e) => e[1])))
        files.push(`icons/${hash}.png`);
      const webp = new Set(index.icons.flatMap((e) => [e[3], e[4]]));
      for (const hash of webp) if (hash) files.push(`icons/${hash}.webp`);
    } catch {
      console.warn(
        `[snapshot] ${dir}: the icon index cannot be read: the site has no snapshot`,
      );
      return null;
    }
  }
  const missing = files.filter((f) => !fs.existsSync(path.join(dir, f)));
  if (missing.length) {
    console.warn(
      `[snapshot] ${dir}: files missing (${missing.slice(0, 10).join(", ")}${missing.length > 10 ? " …" : ""}): the site has no snapshot`,
    );
    return null;
  }
  const svn = m.game?.svn;
  return {
    id: m.id,
    schema: m.schema,
    files,
    ...(typeof svn === "number" ? { svn } : {}),
    ...(typeof m.createdAt === "string" ? { createdAt: m.createdAt } : {}),
  };
}
