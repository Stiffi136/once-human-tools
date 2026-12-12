/**
 * Test fixtures: a minimal NPK archive writer and the reader of gamefiles/oh-icons.tar (icon
 * entries cut out of the game's resource archives). Used by the icon and snapshot tests.
 */
import fs from "node:fs";
import { crc32 } from "../src/lib/icons";

export interface Item {
  path: string; // with backslashes, like the game
  data: Uint8Array;
  size: number;
  flags: number;
  /** Checksum of the unpacked data (index field `crc`); 0 when not given. */
  crc?: number;
}

/** A minimal NPK archive: header, data, index (28 bytes per entry), "NXFN" block with the paths. */
export function makeNpk(items: Item[]): Uint8Array {
  const enc = new TextEncoder();
  const names = items.map((i) => enc.encode(i.path + "\0"));
  let pos = 0x20;
  const offsets = items.map((i) => {
    const o = pos;
    pos += i.data.length;
    return o;
  });
  const idx = pos;
  const nameBytes = names.reduce((s, n) => s + n.length, 0);
  const out = new Uint8Array(idx + items.length * 28 + 16 + nameBytes);
  const dv = new DataView(out.buffer);
  out.set(enc.encode("NXPK"));
  dv.setUint32(4, items.length, true);
  dv.setUint32(0x14, idx, true);
  items.forEach((it, i) => {
    out.set(it.data, offsets[i]);
    const o = idx + i * 28;
    dv.setUint32(o + 4, offsets[i], true);
    dv.setUint32(o + 8, it.data.length, true);
    dv.setUint32(o + 12, it.size, true);
    dv.setUint32(o + 20, it.crc ?? 0, true);
    dv.setUint32(o + 24, it.flags | 0x10000, true); // upper bits are not part of the method
  });
  let p = idx + items.length * 28;
  out.set(enc.encode("NXFN"), p);
  p += 16;
  for (const n of names) {
    out.set(n, p);
    p += n.length;
  }
  return out;
}

/** The files of oh-icons.tar by archive path; the entry name is "<path>.f<flags>.s<size>". */
export function readTar(
  file: string,
): Map<string, { data: Uint8Array; flags: number; size: number }> {
  const buf = fs.readFileSync(file);
  const out = new Map<
    string,
    { data: Uint8Array; flags: number; size: number }
  >();
  const str = (o: number, n: number) =>
    buf.toString("utf8", o, o + n).replace(/\0.*$/s, "");
  let longName = "";
  for (let p = 0; p + 512 <= buf.length && buf[p] !== 0; ) {
    const size = parseInt(str(p + 124, 12), 8);
    const data = buf.subarray(p + 512, p + 512 + size);
    const type = String.fromCharCode(buf[p + 156]);
    p += 512 + Math.ceil(size / 512) * 512;
    if (type === "x") {
      // pax header: records "<length> path=<name>\n"
      longName = /\d+ path=([^\n]*)\n/.exec(data.toString("utf8"))?.[1] ?? "";
      continue;
    }
    if (type === "L") {
      longName = data.toString("utf8").replace(/\0.*$/s, "");
      continue;
    }
    const prefix = str(p - 512 - Math.ceil(size / 512) * 512 + 345, 155);
    const short = str(p - 512 - Math.ceil(size / 512) * 512, 100);
    const name = longName || (prefix ? `${prefix}/${short}` : short);
    longName = "";
    const m = /^(.*)\.f(\d+)\.s(\d+)$/.exec(name);
    if (m) out.set(m[1], { data, flags: Number(m[2]), size: Number(m[3]) });
  }
  return out;
}

/**
 * A resource archive (res_normal_pack_N.npk) with all icon entries of oh-icons.tar.
 * `crc`: give every entry a checksum (CRC-32 of its stored bytes; the game's value is unknown but
 * also follows the content), else 0. `replace`: entry path -> path of the entry whose data it gets
 * (a changed icon).
 */
export function iconArchive(
  tar: string,
  {
    crc = false,
    replace,
  }: { crc?: boolean; replace?: Map<string, string> } = {},
): Uint8Array {
  const files = readTar(tar);
  const items: Item[] = [];
  for (const [p, e0] of files) {
    const e = files.get(replace?.get(p) ?? p) ?? e0;
    if (p.endsWith(".pvr") || p.endsWith(".pvr.meta"))
      items.push({
        path: p.replaceAll("/", "\\"),
        data: e.data,
        size: e.size,
        flags: e.flags,
        crc: crc ? crc32([e.data]) : 0,
      });
  }
  return makeNpk(items);
}
