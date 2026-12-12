/**
 * NeoX NPK archive index (magic "NXPK"). See docs/data-format.md.
 */

export interface NpkEntry {
  path: string; // with "/" separators
  offset: number;
  zsize: number;
  size: number;
  flags: number; // 0 = stored, 3 = zstd, 10 = zstd with dictionary
  /**
   * Checksum of the unpacked data (not a plain CRC32): the same content has the same value in
   * every archive, other content another one (see docs/data-format.md). Optional: tests build
   * entries without it.
   */
  crc?: number;
  /** Checksum of the stored (compressed) bytes; changes with the compression. */
  zcrc?: number;
}

export type ReadRange = (offset: number, length: number) => Promise<Uint8Array>;

const ascii = (b: Uint8Array) => String.fromCharCode(...b);

/**
 * Read the index of an archive. `accept` (optional) is called with every path;
 * entries it rejects are left out, which saves memory for the big resource
 * archives (millions of entries in total).
 */
export async function readIndex(
  read: ReadRange,
  size: number,
  accept?: (path: string) => boolean,
): Promise<NpkEntry[]> {
  const head = await read(0, 0x18);
  if (ascii(head.subarray(0, 4)) !== "NXPK") throw new Error("not an NPK archive");
  const hv = new DataView(head.buffer, head.byteOffset, head.length);
  const count = hv.getUint32(4, true);
  const idx = hv.getUint32(0x14, true);
  const tail = await read(idx, size - idx);
  const v = new DataView(tail.buffer, tail.byteOffset, tail.length);
  const nx = count * 28;
  if (ascii(tail.subarray(nx, nx + 4)) !== "NXFN") throw new Error("NXFN block not found");
  // all paths are null-terminated UTF-8: decode the block in one go
  const names = new TextDecoder().decode(tail.subarray(nx + 16)).split("\0");
  const entries: NpkEntry[] = [];
  for (let i = 0; i < count; i++) {
    const path = (names[i] ?? "").replaceAll("\\", "/");
    if (accept && !accept(path)) continue;
    const o = i * 28;
    entries.push({
      path,
      offset: v.getUint32(o + 4, true),
      zsize: v.getUint32(o + 8, true),
      size: v.getUint32(o + 12, true),
      flags: v.getUint32(o + 24, true) & 0xffff,
      zcrc: v.getUint32(o + 16, true),
      crc: v.getUint32(o + 20, true),
    });
  }
  return entries;
}
