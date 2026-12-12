/**
 * The snapshot generator (`npm run snapshot:build`): reads the game files with the extraction of
 * the browser (extract.ts, zstd WASM, the module reader), validates the result (validate.ts;
 * critical problems stop it), keeps what the app reads (select.ts), and writes the packs, the
 * index, the sources and the manifest (format: src/lib/snapshot-format.ts). Then it reads the
 * written snapshot back with the browser's reader (snapshot.ts) and compares it with the
 * extraction (verify.ts). See docs/data-snapshot.md.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import {
  EXTRACT_SCHEMA,
  extract,
  GAME_LANGS,
  VERSION_FILE,
  EXE,
  type ExtractMeta,
} from "../../src/lib/extract";
import { validateExtract } from "../../src/lib/validate";
import type { ValidationReport } from "../../src/lib/versions";
import {
  HASH_DIGITS,
  packOf,
  SNAPSHOT_FORMAT,
  SNAPSHOT_MANIFEST,
  SNAPSHOT_SCHEMA,
  textsKey,
  type SnapshotFile,
  type SnapshotIndex,
  type SnapshotManifest,
  type SnapshotPack,
  type SnapshotSources,
  type SourceEntry,
} from "../../src/lib/snapshot-format";
import { gameFolder, readBytes } from "./files";
import { selectKeys } from "./select";
import { verifySnapshot } from "./verify";

export const APP_DIR = path.resolve(__dirname, "../..");
export const DEFAULT_GAME_DIR = path.resolve(APP_DIR, "../gamefiles");
/** Default folder of the snapshot: the worktree of the branch data-snapshot (see vite.config.ts). */
export const DEFAULT_SNAPSHOT_DIR = path.resolve(APP_DIR, "../snapshot");
const WASM = path.join(APP_DIR, "public/zstd.wasm");

/** Files that the generator writes (all others in the folder, such as .git, stay). */
const GENERATED =
  /^(manifest\.json|README\.md|[a-z]+(?:-[a-z]+)?-[0-9a-f]{16}\.(?:bin|json)\.gz)$/;

export class SnapshotBuildError extends Error {}

export interface BuildOptions {
  gameDir?: string;
  outDir?: string;
  langs?: string[];
  log?: (line: string) => void;
  /** Read the snapshot back and compare it with the extraction (default true). */
  verify?: boolean;
}

export interface BuildResult {
  manifest: SnapshotManifest;
  meta: ExtractMeta;
  report: ValidationReport;
  /** The manifest id did not change: the files are the same as before. */
  unchanged: boolean;
  seconds: Record<string, number>;
}

const sha256 = (b: Uint8Array) =>
  crypto.createHash("sha256").update(b).digest("hex");
export const contentHash = (b: Uint8Array) => sha256(b).slice(0, HASH_DIGITS);
const gzip = (b: Uint8Array) => new Uint8Array(zlib.gzipSync(b, { level: 9 }));
const utf8 = (s: string) => new TextEncoder().encode(s);

/** A file of the snapshot: gzip, hash in the name. */
function packFile(
  stem: string,
  raw: Uint8Array,
  ext: "bin" | "json",
): { info: SnapshotFile; bytes: Uint8Array } {
  const bytes = gzip(raw);
  const hash = sha256(bytes);
  return {
    info: {
      file: `${stem}-${hash.slice(0, 16)}.${ext}.gz`,
      sha256: hash,
      bytes: bytes.length,
      rawBytes: raw.length,
    },
    bytes,
  };
}

const byKey = (a: [string, unknown], b: [string, unknown]) =>
  a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;

export async function buildSnapshot({
  gameDir = DEFAULT_GAME_DIR,
  outDir = DEFAULT_SNAPSHOT_DIR,
  langs = GAME_LANGS,
  log = () => {},
  verify = true,
}: BuildOptions = {}): Promise<BuildResult> {
  const seconds: Record<string, number> = {};
  let t = Date.now();
  const lap = (name: string) => {
    seconds[name] = (Date.now() - t) / 1000;
    t = Date.now();
  };

  // 1. extraction, as in the browser
  const game = await gameFolder(gameDir);
  if (!game.files["script.npk"] || !game.files[EXE]) {
    throw new SnapshotBuildError(`${gameDir}: script.npk or ${EXE} not found`);
  }
  const { meta, items, icons, sources, dicts } = await extract({
    getFile: game.getFile,
    res: game.res,
    wasm: fs.readFileSync(WASM),
    langs,
  });
  lap("extract");
  log(
    `extracted ${items.length} items, ${icons?.length ?? 0} icons (${game.res.length} resource archives) in ${seconds.extract} s`,
  );

  // 2. validation: a snapshot that the calculator cannot use is not written
  const report = await validateExtract({
    items,
    failed: meta.failed,
    iconsWanted: meta.iconsWanted,
    icons: meta.icons,
    resArchives: meta.resArchives,
  });
  lap("validate");
  if (report.critical.length) {
    throw new SnapshotBuildError(
      "the game data has critical problems, no snapshot was written:\n" +
        report.critical
          .map(
            (i) =>
              `- [${i.code}] ${i.target ? i.target + ": " : ""}${i.message}`,
          )
          .join("\n"),
    );
  }
  log(`validation: no critical problems, ${report.warnings.length} warnings`);

  // 3. what the app reads
  const sel = await selectKeys(items, langs);
  lap("select");
  log(
    `selected ${sel.keys.size} of ${items.length} keys (${sel.traced} read by the trace)`,
  );

  // 4. packs
  const blobs = new Map(items);
  const groups = new Map<string, [string, Uint8Array][]>();
  const put = (key: string, b: Uint8Array) => {
    const p = packOf(key);
    groups.set(p, [...(groups.get(p) ?? []), [key, b]]);
  };
  for (const k of sel.keys) put(k, blobs.get(k)!);
  for (const lang of Object.keys(sel.texts))
    put(textsKey(lang), utf8(JSON.stringify(sel.texts[lang])));
  for (const [k, b] of icons ?? []) put(k, b);

  const written = new Map<string, Uint8Array>();
  const index: SnapshotIndex = { packs: {} };
  const packs: SnapshotPack[] = [];
  for (const name of [...groups.keys()].sort()) {
    const list = groups.get(name)!.sort(byKey);
    const entries: [string, number, number, string][] = [];
    let off = 0;
    for (const [k, b] of list) {
      entries.push([k, off, b.length, contentHash(b)]);
      off += b.length;
    }
    const raw = new Uint8Array(off);
    off = 0;
    for (const [, b] of list) {
      raw.set(b, off);
      off += b.length;
    }
    const f = packFile(name, raw, "bin");
    written.set(f.info.file, f.bytes);
    index.packs[name] = entries;
    packs.push({ name, keys: list.length, ...f.info });
  }
  const indexFile = packFile("index", utf8(JSON.stringify(index)), "json");
  written.set(indexFile.info.file, indexFile.bytes);

  // 5. sources: NPK checksums and the keys made from each entry (phase 2: incremental reading, diff)
  const archives = [...new Set(sources.map((s) => s.archive))].sort();
  const files: SnapshotSources["files"] = {};
  for (const [rel, f] of Object.entries(game.files)) {
    const small = rel === VERSION_FILE;
    files[rel] = {
      size: f.size,
      ...(small ? { sha256: sha256(await readBytes(f)) } : {}),
    };
  }
  const exe = game.files[EXE]!;
  const srcData: SnapshotSources = {
    files,
    version: { svn: meta.svn, packageType: meta.packageType },
    dicts: await Promise.all(
      dicts.map(async (d) => ({
        ...d,
        sha256: sha256(await readBytes(exe, d.offset, d.offset + 0x40000)),
      })),
    ),
    archives,
    entries: sources
      .map(
        (s): SourceEntry => [
          archives.indexOf(s.archive),
          s.path,
          s.crc,
          s.size,
          s.zsize,
          s.flags,
          s.keys,
        ],
      )
      .sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0)),
    reachedBuffs: sel.reachedBuffs,
    derived: Object.fromEntries(
      Object.keys(sel.texts).map((lang) => [
        textsKey(lang),
        items
          .map(([k]) => k)
          .filter((k) => k.startsWith(`translate/translate_data_${lang}`))
          .sort(),
      ]),
    ),
  };
  const sourcesFile = packFile(
    "sources",
    utf8(JSON.stringify(srcData)),
    "json",
  );
  written.set(sourcesFile.info.file, sourcesFile.bytes);
  lap("pack");

  // 6. manifest: the id is the hash of the content; the date stays when the content is the same
  const id = sha256(
    utf8(
      JSON.stringify([
        SNAPSHOT_SCHEMA,
        EXTRACT_SCHEMA,
        packs.map((p) => p.sha256),
        indexFile.info.sha256,
        sourcesFile.info.sha256,
      ]),
    ),
  ).slice(0, 16);
  const old = readManifest(outDir);
  const unchanged = old?.id === id;
  const tables = [...sel.keys].filter(
    (k) => !/^(module|pyref)\//.test(k),
  ).length;
  const manifest: SnapshotManifest = {
    format: SNAPSHOT_FORMAT,
    schema: SNAPSHOT_SCHEMA,
    extractSchema: EXTRACT_SCHEMA,
    id,
    createdAt: unchanged && old ? old.createdAt : new Date().toISOString(),
    game: {
      svn: meta.svn,
      packageType: meta.packageType,
      fingerprint: meta.fingerprint,
    },
    langs: Object.keys(sel.texts),
    counts: {
      tables,
      modules: [...sel.keys].filter((k) => k.startsWith("module/")).length,
      texts: Object.fromEntries(
        Object.entries(sel.texts).map(([l, m]) => [l, Object.keys(m).length]),
      ),
      icons: icons?.length ?? 0,
      iconsWanted: meta.iconsWanted,
      resArchives: meta.resArchives,
    },
    extracted: {
      tables: meta.tables,
      translations: meta.translations,
      modules: meta.modules,
      bytes: meta.bytes,
    },
    validation: {
      warnings: report.warnings.map(
        (w) => `${w.code}${w.target ? ` ${w.target}` : ""}`,
      ),
      counts: report.counts,
    },
    index: indexFile.info,
    sources: sourcesFile.info,
    packs,
    bytes: [...written.values()].reduce((s, b) => s + b.length, 0),
    rawBytes:
      packs.reduce((s, p) => s + p.rawBytes, 0) +
      indexFile.info.rawBytes +
      sourcesFile.info.rawBytes,
  };

  // 7. write: the old generated files go, other files (.git) stay
  fs.mkdirSync(outDir, { recursive: true });
  for (const f of fs.readdirSync(outDir))
    if (GENERATED.test(f)) fs.rmSync(path.join(outDir, f));
  for (const [f, b] of written) fs.writeFileSync(path.join(outDir, f), b);
  fs.writeFileSync(
    path.join(outDir, SNAPSHOT_MANIFEST),
    JSON.stringify(manifest, null, 2) + "\n",
  );
  fs.writeFileSync(path.join(outDir, "README.md"), readme(manifest));
  lap("write");

  // 8. read it back like the browser and compare with the extraction
  const problems = verify
    ? await verifySnapshot(outDir, items, icons ?? [], langs)
    : [];
  lap("verify");
  if (problems.length) {
    throw new SnapshotBuildError(
      `the snapshot in ${outDir} differs from the extraction:\n` +
        problems
          .slice(0, 30)
          .map((p) => "- " + p)
          .join("\n"),
    );
  }
  if (verify)
    log(
      `verified: the snapshot gives the same data as the extraction (${seconds.verify} s)`,
    );
  return { manifest, meta, report, unchanged, seconds };
}

export function readManifest(dir: string): SnapshotManifest | null {
  try {
    return JSON.parse(
      fs.readFileSync(path.join(dir, SNAPSHOT_MANIFEST), "utf8"),
    ) as SnapshotManifest;
  } catch {
    return null;
  }
}

/** Size table for the console: total and per pack. */
export function sizeReport(m: SnapshotManifest): string {
  const mb = (n: number) => (n / 1e6).toFixed(2).padStart(7) + " MB";
  const rows = [
    ...m.packs.map(
      (p) =>
        `${p.name.padEnd(10)} ${String(p.keys).padStart(6)} keys ${mb(p.bytes)} (${mb(p.rawBytes)} unpacked)`,
    ),
    `${"index".padEnd(10)} ${"".padStart(11)} ${mb(m.index.bytes)} (${mb(m.index.rawBytes)} unpacked)`,
    `${"sources".padEnd(10)} ${"".padStart(11)} ${mb(m.sources.bytes)} (${mb(m.sources.rawBytes)} unpacked)`,
    `${"total".padEnd(10)} ${"".padStart(11)} ${mb(m.bytes)} (${mb(m.rawBytes)} unpacked)`,
  ];
  return rows.join("\n");
}

function readme(m: SnapshotManifest): string {
  return `# Once Human Tools: data snapshot

Generated by \`npm run snapshot:build\` (app/scripts/snapshot) of the main branch. Do not edit.
Game version ${m.game.svn ?? "?"} (${m.game.packageType ?? "?"}), schema ${m.schema}, id ${m.id}, made ${m.createdAt}.
How it is made, used and updated: docs/data-snapshot.md on the main branch.
`;
}
