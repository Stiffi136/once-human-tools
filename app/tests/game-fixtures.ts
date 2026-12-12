/**
 * Test fixtures with the game files (gamefiles/): game folders that differ from the real one in a
 * known way, for the incremental reading and the diff of the data page.
 *
 *  - baseGame: only script.npk (without the patch archives of Documents/): an "older" game state
 *    with about 170 changed entries compared with the full one;
 *  - changedGame: the real game files with a new Documents/patch.npk: the original patch entries,
 *    the Attack of the Kukri at tier 5 changed from 1,183 to 1,200 (equip_origin_data, one number
 *    patched in place), a logic tree that the app reads replaced by a tree that reaches trees the
 *    snapshot does not hold (the closure), and a new tree.
 */
import fs from "node:fs";
import path from "node:path";
import { decode, Reader, type Value } from "../src/lib/bindict";
import {
  findDicts,
  pickEntries,
  type InputFile,
  type Pick,
} from "../src/lib/extract";
import { bindictBlob } from "../src/lib/marshal";
import { readIndex } from "../src/lib/npk";
import { treesOfBuffs, scanValue, treeKeysOfBuff } from "../src/lib/tree-closure";
import { Zstd } from "../src/lib/zstd";
import { makeNpk, type Item } from "./npk-fixtures";

export const GF = path.resolve(__dirname, "../../gamefiles");
export const WASM = path.resolve(__dirname, "../public/zstd.wasm");
export const KUKRI = "13910401";

const link = (dir: string, rel: string) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.symlinkSync(path.join(GF, rel), path.join(dir, rel));
};

/** A game folder with only script.npk, the executable and the version file. */
export function baseGame(dir: string): string {
  fs.mkdirSync(dir, { recursive: true });
  for (const f of ["script.npk", "ONCE_HUMAN.exe", "package__npk__version__bin"]) link(dir, f);
  return dir;
}

const fileOf = (p: string): InputFile => {
  const b = fs.readFileSync(p);
  return { size: b.length, slice: (s, e) => new Blob([b.subarray(s, e)]) };
};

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

/**
 * Change one number of a bindict blob in place: the read of `from` (a varint or a float32) whose
 * change makes `check` true. A varint keeps its length. Throws when no such read exists.
 */
export function patchNumber(blob: Uint8Array, from: number, to: number, check: (v: Value) => boolean): Uint8Array {
  const proto = Reader.prototype as unknown as { value(t: number): unknown };
  const orig = proto.value;
  const hits: [number, number][] = [];
  proto.value = function (this: { pos: number }, t: number) {
    const at = this.pos;
    const v = orig.call(this, t);
    if ((t === 0x01 || t === 0x12) && v === from) hits.push([at, t]);
    return v;
  } as typeof proto.value;
  try {
    decode(blob);
  } finally {
    proto.value = orig;
  }
  for (const [at, t] of hits) {
    const copy = blob.slice();
    if (t === 0x12) new DataView(copy.buffer, copy.byteOffset).setFloat32(at, to, true);
    else if (varint(from).length === varint(to).length) copy.set(varint(to), at);
    else continue;
    try {
      if (check(decode(copy))) return copy;
    } catch {
      // not this one
    }
  }
  throw new Error(`no read of ${from} changes the value`);
}

async function rawOf(p: Pick): Promise<Uint8Array> {
  return new Uint8Array(await p.file.slice(p.entry.offset, p.entry.offset + p.entry.zsize).arrayBuffer());
}

export interface ChangedGame {
  dir: string;
  /** Path of the replaced tree, the tree whose content it got, and the trees this reaches. */
  replacedTree: string;
  withTree: string;
  reaches: string[];
  addedTree: string;
}

/**
 * The real game files with a new Documents/patch.npk (see the top of the file). `selected`: the
 * keys of a snapshot of the real files (the replaced tree is one of them; the trees it then reaches
 * are not).
 */
export async function changedGame(dir: string, selected: Set<string>): Promise<ChangedGame> {
  fs.mkdirSync(path.join(dir, "Documents"), { recursive: true });
  for (const f of ["script.npk", "ONCE_HUMAN.exe", "package__npk__version__bin", "Documents/script.npk"]) link(dir, f);
  const getFile = (rel: string) => (fs.existsSync(path.join(GF, rel)) ? fileOf(path.join(GF, rel)) : null);
  const picks = await pickEntries(getFile);
  const zstd = await Zstd.create(fs.readFileSync(WASM));
  for (const d of await findDicts(getFile("ONCE_HUMAN.exe")!)) zstd.addDict(d);
  const unpack = async (p: Pick) => {
    const raw = await rawOf(p);
    return p.entry.flags === 0 ? raw : zstd.decompress(raw, p.entry.size);
  };
  const table = async (key: string) => decode(bindictBlob(await unpack(picks.get(key)!))!) as Record<string, Record<string, Value>>;

  // the Kukri's Attack at tier 5: 1,183 -> 1,200 (equip_origin_data)
  const bp = await table("data/gun_blueprint_data");
  const equip = await table("data/equip_data");
  const item = Number(bp[KUKRI].gun_item_no) + 4;
  const origin = String(equip[String(item)].equip_origin_id);
  const op = picks.get("data/equip_origin_data")!;
  const pyc = await unpack(op);
  const blob = bindictBlob(pyc)!;
  const at = blob.byteOffset - pyc.byteOffset;
  const patched = patchNumber(blob, 1183, 1200, (v) => (v as Record<string, Record<string, Value>>)[origin]?.gun_preset_attack === 1200);
  const newPyc = pyc.slice();
  newPyc.set(patched, at);

  // a tree that the app reads gets the content of a tree that reaches trees outside the selection
  const buffs = await table("buff/buff_data");
  const trees = treesOfBuffs(buffs);
  let replacedTree = "";
  let withTree = "";
  let reaches: string[] = [];
  for (const [key, p] of picks) {
    if (!key.startsWith("tree/buff_") || selected.has(key)) continue;
    const ints = new Set<number>();
    scanValue(decode(bindictBlob(await unpack(p))!), ints, new Set());
    const out = [...ints].flatMap((i) => treeKeysOfBuff(i, trees)).filter((k) => picks.has(k) && !selected.has(k) && k !== key);
    if (out.length) {
      withTree = key;
      reaches = out;
      break;
    }
  }
  replacedTree = [...selected].find((k) => k.startsWith("tree/buff_") && picks.has(k))!;
  const tp = picks.get(withTree)!;
  const addedTree = "game_common/data/logic_tree/buff_999999991_1.pyc";

  const patchFile = path.join(GF, "Documents/patch.npk");
  const pf = fileOf(patchFile);
  const items: Item[] = [];
  for (const e of await readIndex(async (o, l) => new Uint8Array(await pf.slice(o, o + l).arrayBuffer()), pf.size)) {
    const data = new Uint8Array(await pf.slice(e.offset, e.offset + e.zsize).arrayBuffer());
    items.push({ path: e.path.replaceAll("/", "\\"), data, size: e.size, flags: e.flags, crc: e.crc });
  }
  const withRaw = await rawOf(tp);
  items.push(
    { path: op.entry.path.replaceAll("/", "\\"), data: newPyc, size: newPyc.length, flags: 0, crc: (op.entry.crc! ^ 0x5a5a5a5a) >>> 0 },
    { path: picks.get(replacedTree)!.entry.path.replaceAll("/", "\\"), data: withRaw, size: tp.entry.size, flags: tp.entry.flags, crc: tp.entry.crc },
    { path: addedTree.replaceAll("/", "\\"), data: withRaw, size: tp.entry.size, flags: tp.entry.flags, crc: tp.entry.crc },
  );
  fs.writeFileSync(path.join(dir, "Documents/patch.npk"), makeNpk(items));
  return { dir, replacedTree, withTree, reaches, addedTree };
}
