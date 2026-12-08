/**
 * NeoX NPK archive index (magic "NXPK"). See docs/data-format.md.
 */

export interface NpkEntry {
  path: string; // with "/" separators
  offset: number;
  zsize: number;
  size: number;
  flags: number; // 0 = stored, 3 = zstd, 10 = zstd with dictionary
}

export type ReadRange = (offset: number, length: number) => Promise<Uint8Array>;

const ascii = (b: Uint8Array) => String.fromCharCode(...b);

export async function readIndex(read: ReadRange, size: number): Promise<NpkEntry[]> {
  const head = await read(0, 0x18);
  if (ascii(head.subarray(0, 4)) !== "NXPK") throw new Error("not an NPK archive");
  const hv = new DataView(head.buffer, head.byteOffset, head.length);
  const count = hv.getUint32(4, true);
  const idx = hv.getUint32(0x14, true);
  const tail = await read(idx, size - idx);
  const v = new DataView(tail.buffer, tail.byteOffset, tail.length);
  const nx = count * 28;
  if (ascii(tail.subarray(nx, nx + 4)) !== "NXFN") throw new Error("NXFN block not found");
  const dec = new TextDecoder();
  let p = nx + 16;
  const entries: NpkEntry[] = new Array(count);
  for (let i = 0; i < count; i++) {
    let e = p;
    while (tail[e] !== 0) e++;
    const path = dec.decode(tail.subarray(p, e)).replaceAll("\\", "/");
    p = e + 1;
    const o = i * 28;
    entries[i] = {
      path,
      offset: v.getUint32(o + 4, true),
      zsize: v.getUint32(o + 8, true),
      size: v.getUint32(o + 12, true),
      flags: v.getUint32(o + 24, true) & 0xffff,
    };
  }
  return entries;
}
