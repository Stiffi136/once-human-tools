/**
 * The snapshot generator (`npm run snapshot:build`): reads the game files with the extraction of
 * the browser (extract.ts, zstd WASM, the module reader), validates the result (validate.ts;
 * critical problems stop it), keeps what the app reads (select.ts), and writes the packs, the
 * index, the sources and the manifest (format: src/lib/snapshot-format.ts). Then it reads the
 * written snapshot back with the browser's reader (snapshot.ts) and compares it with the
 * extraction (verify.ts). The icons come from the resource archives of the game folder or, without
 * them, from an icon pack of the browser (icon-pack.ts). See docs/data-snapshot.md.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import sharp from "sharp";
import {
  EXTRACT_SCHEMA,
  extract,
  GAME_LANGS,
  hash64,
  VERSION_FILE,
  EXE,
  wantedIcons,
  type ExtractMeta,
  type ItemSource,
} from "../../src/lib/extract";
import { sourceSignatures } from "../../src/lib/icon-cache";
import { IconPackError } from "../../src/lib/icon-pack";
import { RES_ARCHIVE } from "../../src/lib/icons";
import { validateExtract } from "../../src/lib/validate";
import type { ValidationReport } from "../../src/lib/versions";
import {
  HASH_DIGITS,
  ICON_THUMB_PX,
  ICON_WEBP_QUALITY,
  iconFile,
  iconWebpFile,
  SNAPSHOT_COMPRESSION,
  SNAPSHOT_FORMAT,
  SNAPSHOT_MANIFEST,
  SNAPSHOT_SCHEMA,
  textsKey,
  type SnapshotFile,
  type SnapshotIconIndex,
  type SnapshotIcons,
  type SnapshotIndex,
  type SnapshotManifest,
  type SnapshotPack,
  type SnapshotSources,
  type SourceEntry,
} from "../../src/lib/snapshot-format";
import { gameFolder, readBytes } from "./files";
import { findIconPacks, IconPackMismatch, takeIconPack } from "./icon-pack";
import { packReaders, planPacks } from "./packs";
import { selectKeys } from "./select";
import { decodeCatalog, ENEMY_CATALOG_KEY } from "../../src/lib/enemies";

/** The keys that the kept derived items (the enemy catalog) were made of. */
function derivedInputs(
  blobs: Map<string, Uint8Array>,
  keys: Set<string>,
): Record<string, string[]> {
  const b = keys.has(ENEMY_CATALOG_KEY)
    ? blobs.get(ENEMY_CATALOG_KEY)
    : undefined;
  const c = b ? decodeCatalog(b) : null;
  return c ? { [ENEMY_CATALOG_KEY]: c.inputs.filter((k) => blobs.has(k)) } : {};
}
import { verifySnapshot } from "./verify";

export const APP_DIR = path.resolve(__dirname, "../..");
export const DEFAULT_GAME_DIR = path.resolve(APP_DIR, "../gamefiles");
/** Default folder of the snapshot: the worktree of the branch data-snapshot (see vite.config.ts). */
export const DEFAULT_SNAPSHOT_DIR = path.resolve(APP_DIR, "../snapshot");
const WASM = path.join(APP_DIR, "public/zstd.wasm");

/** Files that the generator writes (all others in the folder, such as .git, stay); .gz: schema 6 and older. */
const GENERATED =
  /^(manifest\.json|README\.md|[a-z0-9-]+-[0-9a-f]{16}\.(?:bin|json)\.(?:gz|zst))$/;
/** The icon files in the folder icons/. */
const ICONS_DIR = "icons";
const GENERATED_ICON = /^[0-9a-f]{16}\.(?:png|webp)$/;

export class SnapshotBuildError extends Error {}

export interface BuildOptions {
  gameDir?: string;
  outDir?: string;
  langs?: string[];
  log?: (line: string) => void;
  /** Read the snapshot back and compare it with the extraction (default true). */
  verify?: boolean;
  /**
   * Without an icon pack of this game version: take the newest pack of an older version
   * (`--older-icons`; takeIconPack). Default false: the generator stops.
   */
  olderIcons?: boolean;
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
/** zstd level 19 without a dictionary (one frame with the content size; the browser: zstd.wasm). */
export const zstd = (b: Uint8Array) =>
  new Uint8Array(
    zlib.zstdCompressSync(b, {
      params: { [zlib.constants.ZSTD_c_compressionLevel]: 19 },
    }),
  );
const utf8 = (s: string) => new TextEncoder().encode(s);

/** A file of the snapshot: zstd, hash in the name. */
function packFile(
  stem: string,
  raw: Uint8Array,
  ext: "bin" | "json",
): { info: SnapshotFile; bytes: Uint8Array } {
  const bytes = zstd(raw);
  const hash = sha256(bytes);
  return {
    info: {
      file: `${stem}-${hash.slice(0, 16)}.${ext}.zst`,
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
  olderIcons = false,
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
  const extracted = await extract({
    getFile: game.getFile,
    res: game.res,
    wasm: fs.readFileSync(WASM),
    langs,
  });
  const { items, dicts } = extracted;
  let { meta, icons, sources } = extracted;
  lap("extract");
  log(
    `extracted ${items.length} items, ${icons?.length ?? 0} icons (${game.res.length} resource archives) in ${seconds.extract} s`,
  );

  // 1b. without resource archives: the icons of an icon pack of the browser
  const packFiles = findIconPacks(gameDir);
  let iconFrom: SnapshotIcons["from"] = "archives";
  let packName: string | undefined;
  let packSvn: number | null = null;
  if (game.res.length && packFiles.length) {
    log(
      `resource archives found: the icon pack ${packFiles.map((f) => path.basename(f)).join(", ")} is not used`,
    );
  } else if (packFiles.length) {
    const blobsByKey = new Map(items);
    const wanted = wantedIcons((k) => blobsByKey.get(k));
    let p;
    try {
      p = await takeIconPack(packFiles, meta.svn, wanted, log, olderIcons);
    } catch (e) {
      if (e instanceof IconPackMismatch || e instanceof IconPackError)
        throw new SnapshotBuildError(`icon pack: ${e.message}`);
      throw e;
    }
    icons = p.icons;
    sources = [...sources, ...p.sources];
    iconFrom = "pack";
    packName = path.basename(p.file);
    packSvn = p.svn;
    meta = {
      ...meta,
      iconsWanted: wanted.size,
      icons: icons.length,
      iconBytes: icons.reduce((s, [, b]) => s + b.length, 0),
      resArchives: p.pack.manifest.archives.length,
    };
    log(
      `icons from ${packName}: ${icons.length} of ${wanted.size} wanted icons (${p.unused} other icons of the pack left out)`,
    );
    if (p.missing.length)
      log(
        `${p.missing.length} wanted icons are not in the pack (the game lacks them, or the pack is older): ${p.missing.slice(0, 20).join(", ")}${p.missing.length > 20 ? " …" : ""}`,
      );
  }
  lap("icons");
  // icon entries that gave no icon are no source of the snapshot
  sources = sources.filter(
    (s) => !(RES_ARCHIVE.test(s.archive) && !s.keys.length),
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

  // 4. packs: cut by the pages that read the keys (packs.ts)
  const blobs = new Map(items);
  const kept = new Map<string, Uint8Array>();
  for (const k of sel.keys) kept.set(k, blobs.get(k)!);
  for (const lang of Object.keys(sel.texts))
    kept.set(textsKey(lang), utf8(JSON.stringify(sel.texts[lang])));
  const plan = planPacks(
    new Map([...kept].map(([k, b]) => [k, b.length])),
    sel.readers,
  );
  const groups = new Map<string, [string, Uint8Array][]>();
  for (const [k, b] of kept) {
    const p = plan.get(k)!;
    groups.set(p, [...(groups.get(p) ?? []), [k, b]]);
  }
  const readersOf = packReaders(plan, sel.readers);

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
    const who = name.startsWith("texts-")
      ? ["the translator of its language"]
      : [...(readersOf.get(name) ?? [])].sort();
    log(
      `pack ${name}: ${list.length} keys, ${(f.info.bytes / 1e6).toFixed(2)} MB (${(off / 1e6).toFixed(2)} MB unpacked), read by ${who.length ? who.join(" ") : "no page at once"}`,
    );
  }
  const indexFile = packFile("index", utf8(JSON.stringify(index)), "json");
  written.set(indexFile.info.file, indexFile.bytes);
  lap("pack");

  // 4b. icons: one file per icon (PNG, not packed), named by the content hash, and its WebP files
  // (full size and a small copy) that the page shows; the icon index
  let iconsInfo: SnapshotIcons | undefined;
  if (icons?.length) {
    const files = new Map<string, Uint8Array>();
    const rows: [string, string, number][] = [];
    for (const [k, b] of [...icons].sort(byKey)) {
      const hash = contentHash(b);
      const old = files.get(hash);
      if (old && Buffer.compare(Buffer.from(old), Buffer.from(b)) !== 0)
        throw new SnapshotBuildError(`two icons with the content hash ${hash}`);
      files.set(hash, b);
      rows.push([k, hash, b.length]);
    }
    const webp = await iconWebps(files);
    const iconIndex: SnapshotIconIndex = {
      icons: rows.map(([k, hash, bytes]) => {
        const w = webp.get(hash)!;
        return [k, hash, bytes, w.full, w.thumb];
      }),
    };
    for (const [hash, b] of files) written.set(iconFile(hash), b);
    const webpFiles = new Map<string, Uint8Array>();
    const fulls = new Set<string>();
    const thumbs = new Set<string>();
    for (const w of webp.values()) {
      for (const [h, b] of w.files) webpFiles.set(h, b);
      if (w.full) fulls.add(w.full);
      if (w.thumb && w.thumb !== w.full) thumbs.add(w.thumb);
    }
    for (const [h, b] of webpFiles) written.set(iconWebpFile(h), b);
    const sum = (hashes: Set<string>) =>
      [...hashes].reduce((s, h) => s + webpFiles.get(h)!.length, 0);
    const f = packFile("icons", utf8(JSON.stringify(iconIndex)), "json");
    written.set(f.info.file, f.bytes);
    iconsInfo = {
      index: f.info,
      count: iconIndex.icons.length,
      files: files.size,
      bytes: [...files.values()].reduce((s, b) => s + b.length, 0),
      webp: {
        files: fulls.size,
        bytes: sum(fulls),
        thumbs: thumbs.size,
        thumbBytes: sum(thumbs),
      },
      from: iconFrom,
      ...(packName ? { pack: packName } : {}),
      ...(packSvn !== null && packSvn !== meta.svn ? { svn: packSvn } : {}),
    };
    lap("webp");
    log(
      `icons: ${files.size} PNG files ${(iconsInfo.bytes / 1e6).toFixed(2)} MB, WebP ${fulls.size} files ${(iconsInfo.webp.bytes / 1e6).toFixed(2)} MB, small copies ${thumbs.size} files ${(iconsInfo.webp.thumbBytes / 1e6).toFixed(2)} MB (${seconds.webp} s)`,
    );
  }

  // 5. sources: NPK checksums and the keys made from each entry (phase 2: incremental reading, diff)
  const archives = [...new Set(sources.map((s) => s.archive))].sort();
  const files: SnapshotSources["files"] = {};
  // the resource archives are not listed: the icon entries name theirs (the same with an icon pack)
  for (const [rel, f] of Object.entries(game.files)) {
    if (RES_ARCHIVE.test(rel)) continue;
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
    derived: {
      ...Object.fromEntries(
        Object.keys(sel.texts).map((lang) => [
          textsKey(lang),
          items
            .map(([k]) => k)
            .filter((k) => k.startsWith(`translate/translate_data_${lang}`))
            .sort(),
        ]),
      ),
      // the enemy catalog: the keys it was made of (the incremental reading compares them)
      ...derivedInputs(blobs, sel.keys),
    },
  };
  const sourcesFile = packFile(
    "sources",
    utf8(JSON.stringify(srcData)),
    "json",
  );
  written.set(sourcesFile.info.file, sourcesFile.bytes);
  lap("sources");

  // 6. manifest: the id is the hash of the content; the date stays when the content is the same
  const id = sha256(
    utf8(
      JSON.stringify([
        SNAPSHOT_SCHEMA,
        EXTRACT_SCHEMA,
        packs.map((p) => p.sha256),
        indexFile.info.sha256,
        sourcesFile.info.sha256,
        iconsInfo?.index.sha256 ?? null,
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
    compression: SNAPSHOT_COMPRESSION,
    extractSchema: EXTRACT_SCHEMA,
    id,
    createdAt: unchanged && old ? old.createdAt : new Date().toISOString(),
    game: {
      svn: meta.svn,
      packageType: meta.packageType,
      fingerprint: snapshotFingerprint(meta.fingerprint, sources),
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
      resArchives: iconArchives(sources).length,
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
    ...(iconsInfo ? { icons: iconsInfo } : {}),
    bytes: [...written.values()].reduce((s, b) => s + b.length, 0),
    rawBytes:
      packs.reduce((s, p) => s + p.rawBytes, 0) +
      indexFile.info.rawBytes +
      sourcesFile.info.rawBytes +
      (iconsInfo
        ? iconsInfo.index.rawBytes +
          iconsInfo.bytes +
          iconsInfo.webp.bytes +
          iconsInfo.webp.thumbBytes
        : 0),
  };

  // 7. write: the old generated files go, other files (.git) stay
  fs.mkdirSync(outDir, { recursive: true });
  for (const f of fs.readdirSync(outDir))
    if (GENERATED.test(f)) fs.rmSync(path.join(outDir, f));
  const iconDir = path.join(outDir, ICONS_DIR);
  if (fs.existsSync(iconDir)) {
    for (const f of fs.readdirSync(iconDir))
      if (GENERATED_ICON.test(f)) fs.rmSync(path.join(iconDir, f));
    if (!fs.readdirSync(iconDir).length) fs.rmdirSync(iconDir);
  }
  if (iconsInfo) fs.mkdirSync(iconDir, { recursive: true });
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

/**
 * The WebP files of the icons (per PNG content hash): the full size and a copy that fits into
 * ICON_THUMB_PX (only for larger icons; else the full one). A WebP that is not smaller than the
 * file it replaces is left out (""): the page takes the next one (snapshot.ts iconVariantFile).
 * The files are named by their own content hash.
 */
export async function iconWebps(
  pngs: Map<string, Uint8Array>,
): Promise<
  Map<string, { full: string; thumb: string; files: [string, Uint8Array][] }>
> {
  const out = new Map<
    string,
    { full: string; thumb: string; files: [string, Uint8Array][] }
  >();
  const opts = { quality: ICON_WEBP_QUALITY, alphaQuality: 90, effort: 6 };
  const list = [...pngs];
  let next = 0;
  const work = async () => {
    for (let i = next++; i < list.length; i = next++) {
      const [hash, png] = list[i];
      const img = sharp(png);
      const { width = 0, height = 0 } = await img.metadata();
      const files: [string, Uint8Array][] = [];
      const full = new Uint8Array(await img.clone().webp(opts).toBuffer());
      let fullHash = "";
      if (full.length < png.length) {
        fullHash = contentHash(full);
        files.push([fullHash, full]);
      }
      let thumbHash = fullHash;
      if (Math.max(width, height) > ICON_THUMB_PX) {
        const thumb = new Uint8Array(
          await img
            .clone()
            .resize(ICON_THUMB_PX, ICON_THUMB_PX, { fit: "inside" })
            .webp(opts)
            .toBuffer(),
        );
        if (thumb.length < (fullHash ? full.length : png.length)) {
          thumbHash = contentHash(thumb);
          files.push([thumbHash, thumb]);
        }
      }
      out.set(hash, { full: fullHash, thumb: thumbHash, files });
    }
  };
  await Promise.all(Array.from({ length: 4 }, work));
  return out;
}

/** The resource archives that the icons come from (sorted). */
export function iconArchives(sources: ItemSource[]): string[] {
  const names = sources
    .filter((s) => s.keys.some((k) => k.startsWith("icon/")))
    .map((s) => s.archive);
  return [...new Set(names)].sort((a, b) =>
    a.localeCompare(b, "en", { numeric: true }),
  );
}

/**
 * The fingerprint of the snapshot: the content fingerprint of the game files (extract.ts) without
 * the part of the resource archives (their number, size and date), and instead the icons by their
 * entries (path, crc, size). So the icons of an icon pack and of the resource archives give the
 * same fingerprint, and it is not bound to the archives that were at hand.
 */
export function snapshotFingerprint(
  fingerprint: string,
  sources: ItemSource[],
): string {
  const sigs = [...sourceSignatures(sources)]
    .map(([k, s]) => `${k}=${s}`)
    .sort();
  return `${fingerprint.replace(/\|res:.*$/, "")}|icons:${sigs.length}:${hash64(sigs)}`;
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
    ...(m.icons
      ? [
          `${"icons".padEnd(10)} ${String(m.icons.count).padStart(6)} keys ${mb(m.icons.bytes + m.icons.index.bytes)} (${m.icons.files} PNG files, from ${m.icons.pack ?? "the resource archives"}${m.icons.svn ? `, icons of game version ${m.icons.svn}` : ""})`,
          `${"icons webp".padEnd(10)} ${String(m.icons.webp.files).padStart(6)} files ${mb(m.icons.webp.bytes)}, small copies ${m.icons.webp.thumbs} files ${mb(m.icons.webp.thumbBytes)}`,
        ]
      : []),
    `${"total".padEnd(10)} ${"".padStart(11)} ${mb(m.bytes)} (${mb(m.rawBytes)} unpacked)`,
  ];
  return rows.join("\n");
}

function readme(m: SnapshotManifest): string {
  return `# Once Human Tools: data snapshot

Generated by \`npm run snapshot:build\` (app/scripts/snapshot) of the main branch. Do not edit.
Game version ${m.game.svn ?? "?"} (${m.game.packageType ?? "?"}), schema ${m.schema}, id ${m.id}, made ${m.createdAt}.
${m.icons?.svn ? `The icons are those of game version ${m.icons.svn} (an older icon pack stood in).\n` : ""}How it is made, used and updated: docs/data-snapshot.md on the main branch.
`;
}
