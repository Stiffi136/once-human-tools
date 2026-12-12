/**
 * The icon pack: the icons of the own game data as one tar file (`oh-icons-<svn>.tar`), so that
 * the snapshot generator can take the icons without the 15 GB of resource archives
 * (docs/data-snapshot.md, "Icons from the browser"). The data page of the dev server writes it
 * (icon-export.ts); `npm run snapshot:build` reads it (scripts/snapshot/icon-pack.ts).
 * Pure: runs in the browser and in Node (needs `crypto.subtle` and `DecompressionStream`).
 *
 * Content of the tar (not compressed: PNG is compressed already):
 *
 *   manifest.json        IconPackManifest: game version, fingerprint, app, and per icon the
 *                        file, size, SHA-256 and the NPK entries (.pvr, .pvr.meta) it was made of
 *   icons/<name>.png     the PNG bytes, the same as in IndexedDB
 */
import type { ExtractMeta, ItemSource } from "./extract";
import { crc32, encodePng, type Image } from "./icons";
import { tarParts, untar } from "./tar";

export const ICON_PACK_FORMAT = "once-human-tools/icon-pack";
export const ICON_PACK_VERSION = 1;
/** File names of icon packs in the game folder of the generator (not the test archive oh-icons.tar). */
export const ICON_PACK_FILE = /^oh-icons-.+\.tar$/;
const MANIFEST = "manifest.json";

/** One entry of a resource archive, as in its NPK index (crc: checksum of the unpacked data). */
export interface IconEntryRef {
  archive: string;
  path: string;
  crc: number | null;
  size: number;
  zsize: number;
  flags: number;
}

export interface IconPackEntry {
  /** Cache key, "icon/<name>". */
  key: string;
  /** Path in the tar. */
  file: string;
  bytes: number;
  /** SHA-256 of the PNG (hex). */
  sha256: string;
  /** The .pvr entry and the .pvr.meta entry (border size; null when the game has none). */
  pvr: IconEntryRef;
  meta: IconEntryRef | null;
}

export interface IconPackManifest {
  format: typeof ICON_PACK_FORMAT;
  version: number;
  createdAt: string;
  /** The app that read the game files: its build and EXTRACT_SCHEMA. */
  app: { build: string; extractSchema: number };
  /** The game files of the own data: version file and content fingerprint. */
  game: { svn: number | null; packageType: string | null; fingerprint: string };
  counts: { icons: number; iconsWanted: number; archives: number; bytes: number };
  /** Resource archives that the icons come from. */
  archives: string[];
  icons: IconPackEntry[];
}

export class IconPackError extends Error {}

export const iconPackName = (svn: number | null): string => `oh-icons-${svn ?? "unknown"}.tar`;

async function sha256(bytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new IconPackError("no crypto.subtle (not a secure context)");
  const d = new Uint8Array(await subtle.digest("SHA-256", bytes as BufferSource));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const isIconKey = (k: string) => k.startsWith("icon/");
const ref = (s: ItemSource): IconEntryRef => ({
  archive: s.archive,
  path: s.path,
  crc: s.crc,
  size: s.size,
  zsize: s.zsize,
  flags: s.flags,
});

/** The .pvr and .pvr.meta source of every icon key in a list of sources (extract.ts iconSources). */
export function iconSourcesByKey(sources: ItemSource[]): Map<string, { pvr: ItemSource; meta: ItemSource | null }> {
  const pvr = new Map<string, ItemSource>();
  const meta = new Map<string, ItemSource>();
  for (const s of sources) {
    const p = s.path.toLowerCase();
    for (const k of s.keys) {
      if (!isIconKey(k)) continue;
      if (p.endsWith(".pvr.meta")) meta.set(k, s);
      else if (p.endsWith(".pvr")) pvr.set(k, s);
    }
  }
  const out = new Map<string, { pvr: ItemSource; meta: ItemSource | null }>();
  for (const [k, s] of pvr) out.set(k, { pvr: s, meta: meta.get(k) ?? null });
  return out;
}

/** The sources of the icons of a pack, in the shape of the extraction (for the snapshot's sources). */
export function packSources(m: IconPackManifest): ItemSource[] {
  const out: ItemSource[] = [];
  for (const e of m.icons) {
    out.push({ ...e.pvr, keys: [e.key] });
    if (e.meta) out.push({ ...e.meta, keys: [e.key] });
  }
  return out;
}

/** Tar path of an icon: icons/<name>.png (the key is lower case and has no "/" after "icon/"). */
const fileOf = (key: string) => `icons/${key.slice(5).replace(/[^a-z0-9_.-]/g, "_")}.png`;

export interface IconPackInput {
  meta: Pick<ExtractMeta, "svn" | "packageType" | "fingerprint" | "iconsWanted">;
  /** PNG bytes by key "icon/<name>". */
  icons: [string, Uint8Array][];
  /** The sources of the extraction (only the icon entries are used). */
  sources: ItemSource[];
  appBuild: string;
  extractSchema: number;
  createdAt?: string;
}

/**
 * Make an icon pack. Icons without a source entry (stored by an older app) are left out and
 * counted in `withoutSource`.
 */
export async function makeIconPack(input: IconPackInput): Promise<{
  name: string;
  parts: Uint8Array[];
  manifest: IconPackManifest;
  withoutSource: string[];
}> {
  const bySource = iconSourcesByKey(input.sources);
  const icons = [...input.icons].filter(([k]) => isIconKey(k)).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const entries: IconPackEntry[] = [];
  const files: { name: string; data: Uint8Array }[] = [];
  const withoutSource: string[] = [];
  const used = new Set<string>();
  for (const [key, png] of icons) {
    const src = bySource.get(key);
    if (!src) {
      withoutSource.push(key);
      continue;
    }
    let file = fileOf(key);
    for (let i = 2; used.has(file); i++) file = fileOf(key).replace(/\.png$/, `-${i}.png`);
    used.add(file);
    entries.push({
      key,
      file,
      bytes: png.length,
      sha256: await sha256(png),
      pvr: ref(src.pvr),
      meta: src.meta ? ref(src.meta) : null,
    });
    files.push({ name: file, data: png });
  }
  const archives = [...new Set(entries.flatMap((e) => [e.pvr.archive, ...(e.meta ? [e.meta.archive] : [])]))].sort((a, b) =>
    a.localeCompare(b, "en", { numeric: true }),
  );
  const manifest: IconPackManifest = {
    format: ICON_PACK_FORMAT,
    version: ICON_PACK_VERSION,
    createdAt: input.createdAt ?? new Date().toISOString(),
    app: { build: input.appBuild, extractSchema: input.extractSchema },
    game: { svn: input.meta.svn, packageType: input.meta.packageType, fingerprint: input.meta.fingerprint },
    counts: {
      icons: entries.length,
      iconsWanted: input.meta.iconsWanted,
      archives: archives.length,
      bytes: entries.reduce((s, e) => s + e.bytes, 0),
    },
    archives,
    icons: entries,
  };
  const json = new TextEncoder().encode(JSON.stringify(manifest, null, 1) + "\n");
  return {
    name: iconPackName(input.meta.svn),
    parts: tarParts([{ name: MANIFEST, data: json }, ...files]),
    manifest,
    withoutSource,
  };
}

/**
 * Decode a PNG of the app's encoder (icons.ts encodePng: 8-bit RGBA, not interlaced) to RGBA.
 * Checks the signature, every chunk (length, CRC), IHDR, IDAT, IEND, the size of the image data
 * and the row filters. Throws with the problem.
 */
export async function decodePng(png: Uint8Array): Promise<Image> {
  const SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (png.length < 8 + 25 + 12 || SIG.some((b, i) => png[i] !== b)) throw new Error("no PNG signature");
  const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let p = 8;
  let w = 0;
  let h = 0;
  const idat: Uint8Array[] = [];
  let end = false;
  for (let first = true; p < png.length && !end; first = false) {
    if (p + 12 > png.length) throw new Error("a chunk is cut off");
    const len = dv.getUint32(p);
    if (p + 12 + len > png.length) throw new Error("a chunk is cut off");
    const type = String.fromCharCode(...png.subarray(p + 4, p + 8));
    const data = png.subarray(p + 8, p + 8 + len);
    if (crc32([png.subarray(p + 4, p + 8), data]) !== dv.getUint32(p + 8 + len)) throw new Error(`wrong CRC in chunk ${type}`);
    if (first && type !== "IHDR") throw new Error("IHDR is not the first chunk");
    if (type === "IHDR") {
      if (len !== 13) throw new Error("IHDR has a wrong length");
      w = dv.getUint32(p + 8);
      h = dv.getUint32(p + 12);
      if (!w || !h || w * h > 1 << 24) throw new Error("IHDR has a wrong size");
      // depth 8, colour type 6 (RGBA), deflate, filter method 0, no interlace: what encodePng writes
      if (data[8] !== 8 || data[9] !== 6 || data[10] || data[11] || data[12]) throw new Error("not an 8-bit RGBA PNG of the app");
    } else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") end = true;
    p += 12 + len;
  }
  if (!end) throw new Error("no IEND chunk");
  if (p !== png.length) throw new Error("bytes after IEND");
  if (!idat.length) throw new Error("no IDAT chunk");
  let raw: Uint8Array;
  try {
    const ds = new Blob(idat as BlobPart[]).stream().pipeThrough(new DecompressionStream("deflate"));
    raw = new Uint8Array(await new Response(ds).arrayBuffer());
  } catch {
    throw new Error("the image data cannot be inflated");
  }
  const stride = w * 4;
  if (raw.length !== h * (stride + 1)) throw new Error("the image data has a wrong size");
  const rgba = new Uint8Array(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const o = y * stride;
    for (let i = 0; i < stride; i++) {
      const a = i >= 4 ? rgba[o + i - 4] : 0;
      const b = y ? rgba[o - stride + i] : 0;
      const c = y && i >= 4 ? rgba[o - stride + i - 4] : 0;
      let v: number;
      if (f === 0) v = 0;
      else if (f === 1) v = a;
      else if (f === 2) v = b;
      else if (f === 3) v = (a + b) >> 1;
      else if (f === 4) {
        const q = a + b - c;
        const pa = Math.abs(q - a);
        const pb = Math.abs(q - b);
        const pc = Math.abs(q - c);
        v = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else throw new Error(`unknown row filter ${f}`);
      rgba[o + i] = (row[i] + v) & 255;
    }
  }
  return { w, h, rgba };
}

/** Is this a valid PNG of the app's encoder? Returns the problem, or null (see decodePng). */
export async function checkPng(png: Uint8Array): Promise<string | null> {
  try {
    await decodePng(png);
    return null;
  } catch (e) {
    return String((e as Error).message || e);
  }
}

/**
 * The PNG as the encoder of this platform writes it: decode, encode again (icons.ts encodePng).
 * The browser's deflate (CompressionStream) and Node's give other bytes for the same pixels; the
 * generator uses this so that an icon pack and the resource archives give the same files.
 */
export async function reencodePng(png: Uint8Array): Promise<Uint8Array> {
  return encodePng(await decodePng(png));
}

export interface IconPack {
  manifest: IconPackManifest;
  /** PNG bytes by key, sorted by key. */
  icons: [string, Uint8Array][];
}

/** Read and check an icon pack: the manifest, every file (size, SHA-256, valid PNG). Throws IconPackError. */
export async function readIconPack(bytes: Uint8Array): Promise<IconPack> {
  let files;
  try {
    files = untar(bytes);
  } catch (e) {
    throw new IconPackError(`not a tar file: ${(e as Error).message}`);
  }
  const byName = new Map(files.map((f) => [f.name, f.data]));
  const mBytes = byName.get(MANIFEST);
  if (!mBytes) throw new IconPackError("no manifest.json: not an icon pack of this app");
  let manifest: IconPackManifest;
  try {
    manifest = JSON.parse(new TextDecoder().decode(mBytes)) as IconPackManifest;
  } catch {
    throw new IconPackError("manifest.json cannot be read");
  }
  if (manifest?.format !== ICON_PACK_FORMAT) throw new IconPackError("not an icon pack of this app (format)");
  if (manifest.version !== ICON_PACK_VERSION) {
    throw new IconPackError(`icon pack version ${manifest.version}, this app reads version ${ICON_PACK_VERSION}`);
  }
  if (!Array.isArray(manifest.icons)) throw new IconPackError("manifest.json has no icon list");
  const problems: string[] = [];
  const icons: [string, Uint8Array][] = [];
  const keys = new Set<string>();
  for (const e of manifest.icons) {
    const data = byName.get(e.file);
    if (!isIconKey(e.key) || keys.has(e.key)) problems.push(`${e.key}: not a unique icon key`);
    else if (!e.pvr || typeof e.pvr.path !== "string" || typeof e.pvr.archive !== "string")
      problems.push(`${e.key}: no source entry`);
    else if (!data) problems.push(`${e.key}: ${e.file} is missing`);
    else if (data.length !== e.bytes) problems.push(`${e.key}: ${data.length} bytes, ${e.bytes} expected`);
    else if ((await sha256(data)) !== e.sha256) problems.push(`${e.key}: wrong SHA-256`);
    else {
      const bad = await checkPng(data);
      if (bad) problems.push(`${e.key}: not a valid PNG (${bad})`);
      else icons.push([e.key, data]);
    }
    keys.add(e.key);
  }
  if (problems.length) {
    throw new IconPackError(
      `the icon pack is damaged (${problems.length} problems):\n` + problems.slice(0, 20).map((p) => "- " + p).join("\n"),
    );
  }
  icons.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return { manifest, icons };
}
