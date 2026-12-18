/**
 * The data snapshot of the site in the browser (format: snapshot-format.ts, docs/data-snapshot.md).
 * Works in the page and in workers; the tests use SnapshotData with files from the disk.
 *
 * Loading is lazy: the manifest first (small), the index when a key is needed, and a pack only
 * when one of its blobs is read. The files carry a hash in their name and never change (the
 * service worker keeps them; GitHub Pages lets the HTTP cache keep them only 10 minutes); the
 * unpacked packs stay in memory for the page's life. The files are zstd frames: zstd.wasm (the
 * decoder of the extraction) unpacks them, one instance per file, so its memory goes with it.
 * Icons: the icon index on the first icon, then one file per icon and size; the page shows them by
 * URL (`iconUrls`), so only the icons on the screen are loaded.
 */
import { sha256Hex } from "./sha256";
import type { StoredMeta } from "./store";
import { Zstd } from "./zstd";
import {
  checkManifest,
  HASH_DIGITS,
  iconFile,
  iconWebpFile,
  SNAPSHOT_MANIFEST,
  textsKey,
  type IconVariant,
  type SnapshotFile,
  type SnapshotIconIndex,
  type SnapshotIndex,
  type SnapshotManifest,
  type SnapshotSources,
} from "./snapshot-format";

export type SnapshotState =
  /** The site has no snapshot (built without one). */
  | { state: "none" }
  /** A snapshot of another schema (made for an older or newer app): not used. */
  | { state: "incompatible"; schema: number | null; svn: number | null }
  /** The manifest could not be read (network). */
  | { state: "error"; message: string }
  | { state: "ok"; manifest: SnapshotManifest };

/** Bytes of a file of the snapshot folder, as stored (compressed). */
export type ReadFile = (file: string) => Promise<Uint8Array>;

/** Unpack a snapshot file (a zstd frame) of a known unpacked size. */
export type Unpack = (bytes: Uint8Array, rawBytes: number) => Promise<Uint8Array>;

/**
 * Unpack with zstd.wasm: the module is compiled once, each file gets a new instance (the decoder's
 * memory grows to the size of the file and cannot shrink; a new instance lets it go with the file).
 */
export function zstdUnpack(wasm: () => Promise<BufferSource>): Unpack {
  let mod: Promise<WebAssembly.Module> | null = null;
  return async (bytes, rawBytes) => {
    const m = retrying(
      () => mod,
      (p) => (mod = p),
      async () => WebAssembly.compile(await wasm()),
    );
    return (await Zstd.create(await m)).decompress(bytes, rawBytes);
  };
}

/** zstd.wasm of the site (the same file as the extraction's). */
async function siteWasm(): Promise<ArrayBuffer> {
  const base = (typeof import.meta.env === "object" && import.meta.env.BASE_URL) || "/";
  const res = await fetch(new URL(`${base}zstd.wasm`, globalThis.location?.href ?? "http://localhost/").href);
  if (!res.ok) throw new Error(`zstd.wasm: HTTP ${res.status}`);
  return res.arrayBuffer();
}

const siteUnpack = zstdUnpack(siteWasm);

const ICON_READS = 8; // icon files read at the same time

const sha256 = sha256Hex;

/** A user timing of the browser (DevTools, the performance checks); nothing where there is none. */
function measure(name: string, start: number): void {
  try {
    performance.measure(name, { start, end: performance.now() });
  } catch {
    // no user timing (an old engine): not needed
  }
}

/** Read, check and unpack a file; a damaged file throws. */
async function readChecked(read: ReadFile, unpack: Unpack, f: SnapshotFile): Promise<Uint8Array> {
  const raw = await read(f.file);
  if (raw.length !== f.bytes) throw new Error(`snapshot file ${f.file}: ${raw.length} bytes, ${f.bytes} expected`);
  const hash = await sha256(raw);
  if (hash && hash !== f.sha256) throw new Error(`snapshot file ${f.file}: wrong checksum`);
  const t = performance.now();
  const out = await unpack(raw, f.rawBytes);
  measure(`snapshot unpack ${f.file}`, t);
  if (out.length !== f.rawBytes) throw new Error(`snapshot file ${f.file}: ${out.length} bytes unpacked, ${f.rawBytes} expected`);
  return out;
}

interface Entry {
  pack: string;
  off: number;
  len: number;
  /** Content hash (snapshot-format.ts SnapshotIndex). */
  hash: string;
}

/** An icon of the icon index: the PNG's hash and size, the hashes of its WebP files ("": none). */
export interface IconEntry {
  hash: string;
  bytes: number;
  webp: string;
  thumb: string;
}

/** The file of an icon for a variant; a missing variant falls back (thumb, full, png). */
export function iconVariantFile(e: IconEntry, variant: IconVariant): string {
  if (variant === "thumb" && e.thumb) return iconWebpFile(e.thumb);
  if (variant !== "png" && e.webp) return iconWebpFile(e.webp);
  return iconFile(e.hash);
}

/** A promise that is dropped from its slot when it fails, so the next access tries again. */
function retrying<T>(get: () => Promise<T> | null, set: (p: Promise<T> | null) => void, run: () => Promise<T>): Promise<T> {
  const cur = get();
  if (cur) return cur;
  const p = run();
  set(p);
  p.catch(() => {
    if (get() === p) set(null);
  });
  return p;
}

/** The content of one snapshot: keys, blobs, icons and game texts. */
export class SnapshotData {
  private indexP: Promise<Map<string, Entry>> | null = null;
  private packs = new Map<string, Promise<Uint8Array>>();
  private texts_ = new Map<string, Promise<Map<string, string> | null>>();
  private sourcesP: Promise<SnapshotSources> | null = null;
  private iconIndexP: Promise<Map<string, IconEntry>> | null = null;

  constructor(
    readonly manifest: SnapshotManifest,
    private readonly read: ReadFile,
    /** The URL of a file of the snapshot (the site); absent: icons only as bytes (Node). */
    private readonly urlOf?: (file: string) => string,
    /** Unpacks a file; default: zstd.wasm of the site (Node: scripts/snapshot/verify.ts nodeUnpack). */
    private readonly unpack: Unpack = siteUnpack,
  ) {}

  index(): Promise<Map<string, Entry>> {
    return retrying(
      () => this.indexP,
      (p) => (this.indexP = p),
      async () => {
        const data = JSON.parse(new TextDecoder().decode(await readChecked(this.read, this.unpack, this.manifest.index))) as SnapshotIndex;
        const map = new Map<string, Entry>();
        for (const [pack, list] of Object.entries(data.packs)) {
          for (const [key, off, len, hash] of list) map.set(key, { pack, off, len, hash });
        }
        return map;
      },
    );
  }

  /** The unpacked bytes of a pack. */
  pack(name: string): Promise<Uint8Array> {
    return retrying(
      () => this.packs.get(name) ?? null,
      (p) => (p ? this.packs.set(name, p) : this.packs.delete(name)),
      async () => {
        const f = this.manifest.packs.find((p) => p.name === name);
        if (!f) throw new Error(`the snapshot has no pack ${name}`);
        return readChecked(this.read, this.unpack, f);
      },
    );
  }

  /**
   * A file of the snapshot folder that the manifest does not list (the build's precomputed lists of
   * the knowledge base, lib/kb/site-lists.ts): read, checked and unpacked; not kept.
   */
  file(f: SnapshotFile): Promise<Uint8Array> {
    return readChecked(this.read, this.unpack, f);
  }

  /** The cache keys of the snapshot (without the icons and texts), sorted. */
  async keys(): Promise<string[]> {
    const index = await this.index();
    return [...index.keys()].filter((k) => !k.startsWith("icon/") && !k.startsWith("texts/")).sort();
  }

  /** Blobs by cache key; undefined for keys that are not in the snapshot. */
  async getBlobs(keys: string[]): Promise<(Uint8Array | undefined)[]> {
    const index = await this.index();
    const entries = keys.map((k) => index.get(k));
    const names = [...new Set(entries.filter((e): e is Entry => !!e).map((e) => e.pack))];
    const packs = new Map(await Promise.all(names.map(async (n) => [n, await this.pack(n)] as const)));
    return entries.map((e) => (e ? packs.get(e.pack)!.subarray(e.off, e.off + e.len) : undefined));
  }

  /** The icon index: content hashes and size per icon key (empty without icons). */
  iconIndex(): Promise<Map<string, IconEntry>> {
    return retrying(
      () => this.iconIndexP,
      (p) => (this.iconIndexP = p),
      async () => {
        const f = this.manifest.icons;
        if (!f) return new Map();
        const data = JSON.parse(new TextDecoder().decode(await readChecked(this.read, this.unpack, f.index))) as SnapshotIconIndex;
        return new Map(data.icons.map(([key, hash, bytes, webp, thumb]) => [key, { hash, bytes, webp: webp ?? "", thumb: thumb ?? "" }]));
      },
    );
  }

  /** PNG bytes of icons by key "icon/<name>" (one file each, checked); undefined for icons it does not have. */
  async getIcons(keys: string[]): Promise<(Uint8Array | undefined)[]> {
    const index = await this.iconIndex();
    const out: (Uint8Array | undefined)[] = keys.map(() => undefined);
    let next = 0;
    const worker = async () => {
      for (let i = next++; i < keys.length; i = next++) {
        const e = index.get(keys[i]);
        if (!e) continue;
        const png = await this.read(iconFile(e.hash));
        if (png.length !== e.bytes) throw new Error(`snapshot icon ${keys[i]}: ${png.length} bytes, ${e.bytes} expected`);
        const hash = await sha256(png);
        if (hash && hash.slice(0, HASH_DIGITS) !== e.hash) throw new Error(`snapshot icon ${keys[i]}: wrong checksum`);
        out[i] = png;
      }
    };
    await Promise.all(Array.from({ length: Math.min(ICON_READS, keys.length) }, worker));
    return out;
  }

  /**
   * URLs of the icon files of a variant (the browser loads and caches them; a missing variant falls
   * back, see iconVariantFile); null when the snapshot has no URLs.
   */
  async iconUrls(keys: string[], variant: IconVariant = "full"): Promise<(string | undefined)[] | null> {
    const urlOf = this.urlOf;
    if (!urlOf) return null;
    const index = await this.iconIndex();
    return keys.map((k) => {
      const e = index.get(k);
      return e ? urlOf(iconVariantFile(e, variant)) : undefined;
    });
  }

  /** The game texts of a language; null when the snapshot has none. */
  texts(lang: string): Promise<Map<string, string> | null> {
    return retrying(
      () => this.texts_.get(lang) ?? null,
      (p) => (p ? this.texts_.set(lang, p) : this.texts_.delete(lang)),
      async () => {
        const [blob] = await this.getBlobs([textsKey(lang)]);
        if (!blob) return null;
        const data = JSON.parse(new TextDecoder().decode(blob)) as Record<string, string>;
        return new Map(Object.entries(data));
      },
    );
  }

  /** Where the content came from: the NPK entries with their checksums (incremental reading, diff). */
  sources(): Promise<SnapshotSources> {
    return retrying(
      () => this.sourcesP,
      (p) => (this.sourcesP = p),
      async () => {
        const f = this.manifest.sources;
        if (!f) throw new Error("the snapshot has no sources file");
        return JSON.parse(new TextDecoder().decode(await readChecked(this.read, this.unpack, f))) as SnapshotSources;
      },
    );
  }

  /** The meta data in the shape of a stored version (data page, table browser). */
  async meta(): Promise<StoredMeta> {
    return snapshotMeta(this.manifest, await this.keys());
  }
}

/** A stored version's meta data made from a manifest (`keys`: from the index). */
export function snapshotMeta(m: SnapshotManifest, keys: string[]): StoredMeta {
  return {
    fingerprint: m.game.fingerprint,
    svn: m.game.svn,
    packageType: m.game.packageType,
    langs: m.langs,
    tables: m.counts.tables,
    translations: Object.keys(m.counts.texts).length,
    modules: m.counts.modules,
    failed: [],
    bytes: m.rawBytes - (m.icons?.bytes ?? 0),
    resArchives: m.counts.resArchives,
    iconsWanted: m.counts.iconsWanted,
    icons: m.counts.icons,
    iconBytes: m.icons?.bytes ?? 0,
    seconds: 0,
    extractedAt: m.createdAt,
    keys,
  };
}

// ---- the snapshot of this site (browser)

declare const __OH_SNAPSHOT__: string | undefined;

/** The snapshot folder of the site: <base>/snapshot/ (vite.config.ts copies it there). */
export function snapshotUrl(file = ""): string {
  const base = (typeof import.meta.env === "object" && import.meta.env.BASE_URL) || "/";
  return new URL(`${base}snapshot/${file}`, globalThis.location?.href ?? "http://localhost/").href;
}

let state: Promise<SnapshotState> | null = null;
let data: SnapshotData | null = null;

/** The snapshot of the site (the manifest only); read once per page or worker. */
export function loadSnapshotState(): Promise<SnapshotState> {
  return retrying(
    () => state,
    (p) => (state = p),
    async (): Promise<SnapshotState> => {
      // the build says whether it has a snapshot: no request for the manifest without one
      if (typeof __OH_SNAPSHOT__ === "string" && __OH_SNAPSHOT__ === "") return { state: "none" };
      let res: Response;
      try {
        // the manifest has no hash in its name: ask the server whether it changed
        res = await fetch(snapshotUrl(SNAPSHOT_MANIFEST), { cache: "no-cache" });
      } catch (e) {
        return { state: "error", message: String((e as Error)?.message || e) };
      }
      if (res.status === 404) return { state: "none" };
      if (!res.ok) return { state: "error", message: `HTTP ${res.status}` };
      let json: unknown;
      try {
        json = await res.json();
      } catch {
        return { state: "incompatible", schema: null, svn: null };
      }
      const c = checkManifest(json);
      if (!c.ok) return { state: "incompatible", schema: c.schema, svn: c.svn };
      return { state: "ok", manifest: c.manifest };
    },
  );
}

async function fetchFile(file: string): Promise<Uint8Array> {
  const res = await fetch(snapshotUrl(file));
  if (!res.ok) throw new Error(`snapshot file ${file}: HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

/**
 * A file next to the site's snapshot with a hash in its name (the precomputed files of the build:
 * lib/calc-site.ts), checked and unpacked like the snapshot's files; no manifest needed.
 */
export function siteFile(f: SnapshotFile): Promise<Uint8Array> {
  return readChecked(fetchFile, siteUnpack, f);
}

/** Id of the snapshot that the build copied ("" without one; null outside a build: tests, dev server). */
export const BUILD_SNAPSHOT: string | null = typeof __OH_SNAPSHOT__ === "string" ? __OH_SNAPSHOT__ : null;

/** The content of the site's snapshot (one object per manifest id). */
export function siteSnapshot(manifest: SnapshotManifest): SnapshotData {
  if (data?.manifest.id !== manifest.id) data = new SnapshotData(manifest, fetchFile, snapshotUrl);
  return data;
}
