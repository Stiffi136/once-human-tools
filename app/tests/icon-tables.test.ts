/**
 * Icons of a table that the snapshot does not hold: the incremental reading unpacks the tables of
 * `ICON_TABLES` itself, so their icons are wanted. A synthetic script.npk (stored entries) with a
 * keyword table; the snapshot's side is an empty result map.
 */
import { describe, expect, it } from "vitest";
import { pickEntries, wantedIcons, type InputFile } from "../src/lib/extract";
import { unpackIconTables } from "../src/lib/extract-incremental";
import type { Zstd } from "../src/lib/zstd";
import { makeNpk } from "./npk-fixtures";

// -- a tiny bindict writer: a map of maps with numbers and strings ---------------------------------

const varint = (n: number): number[] => {
  const out: number[] = [];
  do {
    let b = n & 0x7f;
    n = Math.floor(n / 128);
    if (n) b |= 0x80;
    out.push(b);
  } while (n);
  return out;
};
const u32 = (n: number) => [
  n & 255,
  (n >> 8) & 255,
  (n >> 16) & 255,
  (n >>> 24) & 255,
];

/** `{ "8": { buff_tag_id: 301, icon_path: "…" } }` as a bindict blob (root map with hash table). */
function bindict(
  table: Record<string, Record<string, number | string>>,
): Uint8Array {
  const strings: string[] = [];
  const str = (s: string) => {
    let i = strings.indexOf(s);
    if (i < 0) i = strings.push(s) - 1;
    return [0x05, ...varint(i)];
  };
  const typed = (v: number | string) =>
    typeof v === "number" ? [0x01, ...varint(v)] : str(v);
  // body after the root offset (4 bytes): the row nodes, then the root node
  const rows: number[][] = Object.values(table).map((row) => [
    0x06,
    ...varint(Object.keys(row).length),
    ...Object.entries(row).flatMap(([k, v]) => [...str(k), ...typed(v)]),
  ]);
  const keys = Object.keys(table);
  let pos = 4;
  const rowAt = rows.map((r) => {
    const at = pos;
    pos += r.length;
    return at;
  });
  const rootAt = pos;
  // root: tag, count, hash table (8 bytes per entry: hash, offset of the entry), the entries
  const head = 1 + varint(keys.length).length;
  const entries = keys.map((k, i) => [
    0x01,
    ...varint(Number(k)),
    0x0b,
    ...varint(rowAt[i]),
  ]);
  let e = rootAt + head + 8 * keys.length;
  const tableBytes = entries.flatMap((en) => {
    const t = [...u32(0), ...u32(e)];
    e += en.length;
    return t;
  });
  const root = [0x06, ...varint(keys.length), ...tableBytes, ...entries.flat()];
  const body = [...u32(rootAt), ...rows.flat(), ...root];
  const enc = strings.map((s) => [...new TextEncoder().encode(s)]);
  let end = 0;
  const ends = enc.map((b) => (end += b.length));
  return new Uint8Array([
    ...u32(strings.length),
    ...u32(0),
    ...ends.flatMap(u32),
    ...enc.flat(),
    ...body,
  ]);
}

// -- a tiny marshal writer for the module that holds it (`data = bindict.bindict(b'…')`) ----------

const mStr = (s: string) => [
  0x75,
  ...u32(s.length),
  ...new TextEncoder().encode(s),
];
const mBytes = (b: ArrayLike<number>) => [0x73, ...u32(b.length), ...b];
const mTuple = (items: number[][]) => [
  0x28,
  ...u32(items.length),
  ...items.flat(),
];
function pyc(blob: Uint8Array): Uint8Array {
  const code = [
    0x63,
    ...[0, 0, 0, 4, 0].flatMap(u32),
    ...mBytes([]),
    ...mTuple([mBytes(blob)]),
    ...mTuple([mStr("bindict")]),
    ...mTuple([]),
    ...mBytes([]),
    ...mStr("m.py"),
    ...mStr("<module>"),
    ...mStr("<module>"),
    ...u32(1),
    ...mBytes([]),
    ...mBytes([]),
  ];
  return new Uint8Array([...new Array<number>(16).fill(0), ...code]);
}

const KEYWORD_TABLE = {
  "8": {
    buff_tag_id: 301,
    icon_path:
      "ui/dynamic_texpack/control_library_v2/meme_cbt2_tab_icon_burn.png",
  },
  "9": {
    buff_tag_id: 302,
    icon_path:
      "ui/dynamic_texpack/control_library_v2/meme_cbt2_tab_icon_frostvortex.png",
  },
};

describe("tables that name icons but are not in the snapshot", () => {
  const data = pyc(bindict(KEYWORD_TABLE));
  const other = pyc(bindict({ "1": { x: 1 } }));
  const npk = makeNpk([
    {
      path: "client_data\\effect_keyword_tab_config_data.pyc",
      data,
      size: data.length,
      flags: 0,
      crc: 1,
    },
    {
      path: "client_data\\pc_input_map_config.pyc",
      data: other,
      size: other.length,
      flags: 0,
      crc: 2,
    },
  ]);
  const file: InputFile = {
    size: npk.length,
    slice: (s, e) => new Blob([npk.subarray(s, e)]),
  };
  const getFile = (p: string) => (p === "script.npk" ? file : null);
  // stored entries are never decompressed
  const zstd = {} as Zstd;
  const snapshotLike = () =>
    new Map<string, Uint8Array>([["data/item_data", new Uint8Array(0)]]);

  it("the table is unpacked from the game files, and its icons are wanted", async () => {
    const picks = await pickEntries(getFile);
    expect([...picks.keys()].sort()).toEqual([
      "client/effect_keyword_tab_config_data",
      "client/pc_input_map_config",
    ]);
    const have = snapshotLike();
    expect(
      [...wantedIcons((k) => have.get(k))].filter((k) =>
        k.includes("tab_icon"),
      ),
    ).toEqual([]);
    const r = await unpackIconTables(have, picks, zstd);
    expect(r.failed).toEqual([]);
    expect(r.items.map(([k]) => k)).toEqual([
      "client/effect_keyword_tab_config_data",
    ]);
    expect(r.sources.map((s) => s.path)).toEqual([
      "client_data/effect_keyword_tab_config_data.pyc",
    ]);
    for (const [k, b] of r.items) have.set(k, b);
    expect(
      [...wantedIcons((k) => have.get(k))]
        .filter((k) => k.includes("tab_icon"))
        .sort(),
    ).toEqual([
      "icon/meme_cbt2_tab_icon_burn",
      "icon/meme_cbt2_tab_icon_frostvortex",
    ]);
  });

  it("a table that the snapshot holds is not unpacked again", async () => {
    const picks = await pickEntries(getFile);
    const have = snapshotLike();
    have.set("client/effect_keyword_tab_config_data", new Uint8Array(0));
    const r = await unpackIconTables(have, picks, zstd);
    expect(r.items).toEqual([]);
  });

  it("a table that the game files lack is no error", async () => {
    const r = await unpackIconTables(snapshotLike(), new Map(), zstd);
    expect(r).toEqual({ items: [], failed: [], sources: [] });
  });
});
