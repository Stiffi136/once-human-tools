/**
 * A minimal tar (ustar) writer and reader: plain files only, no compression, no library. Used by
 * the icon pack (icon-pack.ts) in the browser and in Node. PNG files are compressed already, so
 * the archive is not compressed again.
 *
 * Layout: per file a 512-byte header (name, size in octal, checksum, "ustar" magic), the data,
 * zero bytes up to the next multiple of 512; at the end two zero blocks.
 */

export interface TarFile {
  /** Path in the archive, "/" separators, at most 255 bytes (ustar prefix + name). */
  name: string;
  data: Uint8Array;
}

const BLOCK = 512;
const enc = new TextEncoder();
const dec = new TextDecoder();

function octal(out: Uint8Array, off: number, len: number, value: number): void {
  const s = value.toString(8).padStart(len - 1, "0");
  if (s.length > len - 1) throw new Error(`tar: value ${value} too large`);
  out.set(enc.encode(s), off);
  out[off + len - 1] = 0;
}

/** Split a path into the ustar prefix (155 bytes) and name (100 bytes). */
function splitName(name: string): [string, string] {
  const bytes = enc.encode(name);
  if (bytes.length <= 100) return ["", name];
  for (let i = name.lastIndexOf("/"); i > 0; i = name.lastIndexOf("/", i - 1)) {
    const prefix = name.slice(0, i);
    const rest = name.slice(i + 1);
    if (enc.encode(prefix).length <= 155 && enc.encode(rest).length <= 100) return [prefix, rest];
  }
  throw new Error(`tar: the name ${name} is too long`);
}

function header(name: string, size: number): Uint8Array {
  const h = new Uint8Array(BLOCK);
  const [prefix, short] = splitName(name);
  h.set(enc.encode(short), 0);
  octal(h, 100, 8, 0o644); // mode
  octal(h, 108, 8, 0); // uid
  octal(h, 116, 8, 0); // gid
  octal(h, 124, 12, size);
  octal(h, 136, 12, 0); // mtime: 0, so the same content gives the same bytes
  h.fill(0x20, 148, 156); // checksum field counts as spaces
  h[156] = 0x30; // "0": a regular file
  h.set(enc.encode("ustar\0"), 257);
  h.set(enc.encode("00"), 263);
  h.set(enc.encode(prefix), 345);
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += h[i];
  octal(h, 148, 7, sum);
  h[155] = 0x20;
  return h;
}

/** The parts of a tar archive (headers, data, padding), for a Blob or for joining. */
export function tarParts(files: TarFile[]): Uint8Array[] {
  const parts: Uint8Array[] = [];
  for (const f of files) {
    parts.push(header(f.name, f.data.length), f.data);
    const pad = (BLOCK - (f.data.length % BLOCK)) % BLOCK;
    if (pad) parts.push(new Uint8Array(pad));
  }
  parts.push(new Uint8Array(BLOCK * 2));
  return parts;
}

/** A tar archive as one byte array. */
export function tar(files: TarFile[]): Uint8Array {
  const parts = tarParts(files);
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

const str = (b: Uint8Array, off: number, len: number) => {
  const s = b.subarray(off, off + len);
  const end = s.indexOf(0);
  return dec.decode(end >= 0 ? s.subarray(0, end) : s);
};

/**
 * The regular files of a tar archive (ustar or GNU/pax with plain names). Throws on a damaged
 * header (bad checksum, size beyond the end). The data are views into `bytes`.
 */
export function untar(bytes: Uint8Array): TarFile[] {
  const out: TarFile[] = [];
  let longName = "";
  for (let p = 0; p + BLOCK <= bytes.length; ) {
    const h = bytes.subarray(p, p + BLOCK);
    if (h.every((x) => x === 0)) break; // end of the archive
    let sum = 0;
    for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 0x20 : h[i];
    const stored = parseInt(str(h, 148, 8).trim() || "x", 8);
    if (stored !== sum) throw new Error(`tar: damaged header at byte ${p}`);
    const size = parseInt(str(h, 124, 12).trim() || "0", 8);
    const start = p + BLOCK;
    if (!(size >= 0) || start + size > bytes.length) throw new Error(`tar: the file at byte ${p} is cut off`);
    const data = bytes.subarray(start, start + size);
    const type = String.fromCharCode(h[156] || 0x30);
    p = start + Math.ceil(size / BLOCK) * BLOCK;
    if (type === "L") {
      longName = str(data, 0, data.length);
      continue;
    }
    if (type === "x") {
      longName = /\d+ path=([^\n]*)\n/.exec(dec.decode(data))?.[1] ?? "";
      continue;
    }
    if (type !== "0") {
      longName = "";
      continue; // folders, links and other entries are not used
    }
    const prefix = str(h, 257, 6) === "ustar" ? str(h, 345, 155) : "";
    const short = str(h, 0, 100);
    out.push({ name: longName || (prefix ? `${prefix}/${short}` : short), data });
    longName = "";
  }
  return out;
}
