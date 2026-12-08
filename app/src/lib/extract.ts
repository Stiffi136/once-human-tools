/**
 * Extract the game data tables from a Once Human installation.
 * Runs in a worker (browser) or in Node (tests). No DOM access.
 *
 * Output items (key -> bindict blob):
 *   "data/<table>"        game_common/data/<table>.pyc
 *   "client/<table>"      client_data/<table>.pyc (client-side tables, e.g. bullet patterns)
 *   "buff/<table>"        game_common/data/buff/<table>.pyc (buff_data*: life time, stacks, logic tree)
 *   "tree/<name>"         game_common/data/logic_tree/buff_*.pyc (buff behaviour graphs)
 *   "translate/<file>"    translate/<file>.pyc (only the chosen languages)
 */
import { readIndex, type NpkEntry } from "./npk";
import { Zstd } from "./zstd";
import { bindictBlob } from "./marshal";

/** Later archives override earlier ones (patch overlays). */
export const ARCHIVES = ["script.npk", "Documents/script.npk", "Documents/patch.npk"];
export const EXE = "ONCE_HUMAN.exe";
export const VERSION_FILE = "package__npk__version__bin";
export const NEEDED_FILES = [...ARCHIVES, EXE, VERSION_FILE];
/** Game text languages we keep. */
export const GAME_LANGS = ["en", "de"];

const DICT_MAGIC = [0x37, 0xa4, 0x30, 0xec];
const DICT_SIZE = 0x40000;
const CHUNK = 8 << 20;

/** A Blob or File (lastModified is optional). */
export interface InputFile {
  size: number;
  lastModified?: number;
  slice(start: number, end: number): Blob;
}
export type GetFile = (relPath: string) => InputFile | null;

export interface ExtractMeta {
  fingerprint: string;
  svn: number | null;
  packageType: string | null;
  langs: string[];
  tables: number;
  translations: number;
  failed: [string, string][];
  bytes: number;
  seconds: number;
  extractedAt: string;
}

export interface Progress {
  step: "exe" | "tables" | "save";
  done: number; // 0..1
}

export class ExtractError extends Error {
  constructor(
    readonly code: "missing-npk" | "missing-exe",
    message: string,
  ) {
    super(message);
  }
}

async function readRange(blob: InputFile, off: number, len: number): Promise<Uint8Array> {
  return new Uint8Array(await blob.slice(off, off + len).arrayBuffer());
}

/** Inflate zlib data (the version file). */
async function inflate(bytes: Uint8Array): Promise<Uint8Array> {
  const ds = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate"));
  return new Uint8Array(await new Response(ds).arrayBuffer());
}

/** All raw zstd dictionaries embedded in the game executable. */
export async function findDicts(exe: InputFile, onProgress?: (done: number) => void): Promise<Uint8Array[]> {
  const found: number[] = [];
  for (let off = 0; off < exe.size; off += CHUNK) {
    const buf = await readRange(exe, off, CHUNK + 3);
    for (let i = buf.indexOf(DICT_MAGIC[0]); i >= 0 && i < CHUNK; i = buf.indexOf(DICT_MAGIC[0], i + 1)) {
      if (buf[i + 1] === DICT_MAGIC[1] && buf[i + 2] === DICT_MAGIC[2] && buf[i + 3] === DICT_MAGIC[3]) {
        found.push(off + i);
      }
    }
    onProgress?.(Math.min(1, (off + CHUNK) / exe.size));
  }
  const dicts: Uint8Array[] = [];
  for (const pos of found) {
    if (pos + DICT_SIZE <= exe.size) dicts.push(await readRange(exe, pos, DICT_SIZE));
  }
  return dicts;
}

function wanted(path: string, langs: string[]): string | null {
  if (path.startsWith("game_common/data/") && path.endsWith(".pyc") && path.split("/").length === 3) {
    return "data/" + path.slice(17, -4);
  }
  if (path.startsWith("client_data/") && path.endsWith(".pyc") && path.split("/").length === 2) {
    return "client/" + path.slice(12, -4);
  }
  if (path.startsWith("game_common/data/buff/") && path.endsWith(".pyc") && path.split("/").length === 4) {
    return "buff/" + path.slice(22, -4);
  }
  if (path.startsWith("game_common/data/logic_tree/buff_") && path.endsWith(".pyc") && path.split("/").length === 4) {
    return "tree/" + path.slice(28, -4);
  }
  const m = /^translate\/(translate_data_([a-z_]+?)(?:_v\d+)?)\.pyc$/.exec(path);
  if (m && langs.includes(m[2])) return "translate/" + m[1];
  return null;
}

/** Fingerprint of the input files: changes after every game update. */
export function fingerprint(getFile: GetFile): string {
  return NEEDED_FILES.map((p) => {
    const f = getFile(p);
    return f ? `${p}:${f.size}:${f.lastModified ?? ""}` : `${p}:-`;
  }).join("|");
}

export interface ExtractOptions {
  getFile: GetFile;
  wasm: BufferSource;
  langs?: string[];
  onProgress?: (p: Progress) => void;
}

export async function extract({
  getFile,
  wasm,
  langs = GAME_LANGS,
  onProgress = () => {},
}: ExtractOptions): Promise<{ meta: ExtractMeta; items: [string, Uint8Array][] }> {
  const t0 = Date.now();
  const exe = getFile(EXE);
  if (!getFile(ARCHIVES[0])) throw new ExtractError("missing-npk", "script.npk not found");
  if (!exe) throw new ExtractError("missing-exe", "ONCE_HUMAN.exe not found");

  // version info
  let version: { svn_no?: number; package_type?: string } | null = null;
  const vf = getFile(VERSION_FILE);
  if (vf) {
    try {
      version = JSON.parse(new TextDecoder().decode(await inflate(await readRange(vf, 0, vf.size))));
    } catch {
      version = null;
    }
  }

  // zstd dictionaries from the exe
  onProgress({ step: "exe", done: 0 });
  const zstd = await Zstd.create(wasm);
  for (const d of await findDicts(exe, (done) => onProgress({ step: "exe", done }))) zstd.addDict(d);

  // indexes; later archives override earlier ones
  const pick = new Map<string, { file: InputFile; entry: NpkEntry; archive: string }>();
  for (const name of ARCHIVES) {
    const f = getFile(name);
    if (!f) continue;
    const entries = await readIndex((o, l) => readRange(f, o, l), f.size);
    for (const e of entries) {
      const key = wanted(e.path, langs);
      if (key && e.size) pick.set(key, { file: f, entry: e, archive: name });
    }
  }

  // read, decompress, unwrap; read nearby entries of one archive in one go
  const jobs = [...pick.entries()].sort((a, b) =>
    a[1].archive === b[1].archive ? a[1].entry.offset - b[1].entry.offset : a[1].archive < b[1].archive ? -1 : 1,
  );
  const items: [string, Uint8Array][] = [];
  const failed: [string, string][] = [];
  let i = 0;
  while (i < jobs.length) {
    const { file, archive, entry: first } = jobs[i][1];
    let j = i;
    let end = first.offset + first.zsize;
    while (
      j + 1 < jobs.length &&
      jobs[j + 1][1].archive === archive &&
      jobs[j + 1][1].entry.offset + jobs[j + 1][1].entry.zsize - first.offset <= CHUNK
    ) {
      j++;
      end = Math.max(end, jobs[j][1].entry.offset + jobs[j][1].entry.zsize);
    }
    const buf = await readRange(file, first.offset, end - first.offset);
    for (let k = i; k <= j; k++) {
      const [key, { entry: e }] = jobs[k];
      try {
        const raw = buf.subarray(e.offset - first.offset, e.offset - first.offset + e.zsize);
        const pyc = e.flags === 0 ? raw : zstd.decompress(raw, e.size);
        const blob = bindictBlob(pyc);
        if (blob) items.push([key, blob.slice()]);
      } catch (err) {
        failed.push([key, String((err as Error).message || err)]);
      }
    }
    i = j + 1;
    onProgress({ step: "tables", done: i / jobs.length });
  }

  const meta: ExtractMeta = {
    fingerprint: fingerprint(getFile),
    svn: version?.svn_no ?? null,
    packageType: version?.package_type ?? null,
    langs,
    tables: items.filter(([k]) => !k.startsWith("translate/")).length,
    translations: items.filter(([k]) => k.startsWith("translate/")).length,
    failed,
    bytes: items.reduce((s, [, b]) => s + b.length, 0),
    seconds: (Date.now() - t0) / 1000,
    extractedAt: new Date().toISOString(),
  };
  return { meta, items };
}
