/**
 * Decoder for NeoX `bindict` blobs (Once Human game data).
 * Port of tools/bindict.py; the format is described in docs/data-format.md.
 *
 * Output: maps -> plain objects (keys as strings; tuple keys like Python repr "(1, 2)"),
 * tuples/lists -> arrays, function calls such as lan_translate(...) -> {__call__, args}.
 */

export type Value = null | boolean | number | string | Value[] | { [key: string]: Value };

export interface Call {
  __call__: string;
  args: Value[];
  [key: string]: Value;
}

const utf8 = new TextDecoder("utf-8");

/** A float used as a map key (Python prints 28.0, not 28). */
class PyFloat {
  constructor(readonly x: number) {}
}
type KeyValue = Value | PyFloat | KeyValue[];

function pyFloat(x: number): string {
  if (Number.isInteger(x) && Math.abs(x) < 1e16) return x.toFixed(1);
  return String(x);
}

function pyRepr(v: KeyValue): string {
  if (v instanceof PyFloat) return pyFloat(v.x);
  if (Array.isArray(v)) return v.length === 1 ? `(${pyRepr(v[0])},)` : `(${v.map(pyRepr).join(", ")})`;
  if (typeof v === "string") return `'${v.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`;
  if (v === null) return "None";
  if (v === true) return "True";
  if (v === false) return "False";
  return String(v);
}

function keyString(k: KeyValue): string {
  if (typeof k === "string") return k;
  if (k instanceof PyFloat) return pyFloat(k.x);
  if (typeof k === "number") return String(k);
  if (k === null) return "null";
  if (k === true) return "true";
  if (k === false) return "false";
  return pyRepr(k);
}

/** Round a float32 to the shortest decimal that maps back to the same float32. */
function prettyF32(x: number): number {
  if (!Number.isFinite(x)) return x;
  for (let d = 1; d <= 9; d++) {
    const y = Number(x.toPrecision(d));
    if (Math.fround(y) === x) return y;
  }
  return x;
}

export class UnknownFormat extends Error {}

export interface DecodeOptions {
  /** Keep float32 values exact (as Python does) instead of the shortest decimal. */
  exactFloat32?: boolean;
  /**
   * The layout of the behaviour files (game_common/data/behavior/…, `bindict_build_flag` 2): maps
   * with the flag 0x40 have a hash table (not only the root), and the struct tags 0x86 / 0xc6 carry
   * their mask inline / by reference.
   */
  compact?: boolean;
}

/** Cache keys of blobs in the compact layout (see DecodeOptions.compact). */
export const isCompactKey = (key: string): boolean => key.startsWith("behavior/");

export class Reader {
  readonly strings: string[];
  private readonly b: Uint8Array;
  private readonly v: DataView;
  private readonly base: number;
  private readonly rootOff: number;
  private readonly f32: (x: number) => number;
  private pos = 0;
  private keyMode = false;
  private readonly compact: boolean;

  constructor(blob: Uint8Array, { exactFloat32 = false, compact = false }: DecodeOptions = {}) {
    this.b = blob;
    this.compact = compact;
    this.v = new DataView(blob.buffer, blob.byteOffset, blob.length);
    this.f32 = exactFloat32 ? (x) => x : prettyF32;
    const n = this.v.getUint32(0, true);
    const p = 8 + 4 * n;
    this.strings = new Array(n);
    let start = 0;
    for (let i = 0; i < n; i++) {
      const e = this.v.getUint32(8 + 4 * i, true);
      this.strings[i] = utf8.decode(blob.subarray(p + start, p + e));
      start = e;
    }
    this.base = p + start;
    this.rootOff = this.v.getUint32(this.base, true);
  }

  private varint(): number {
    let r = 0;
    let m = 1;
    let c: number;
    do {
      c = this.b[this.pos++];
      if (c === undefined) throw new RangeError("bindict: read past end");
      r += (c & 0x7f) * m;
      m *= 128;
    } while (c & 0x80);
    return r;
  }

  /** Read a value of type t at this.pos. */
  private value(t: number): KeyValue {
    switch (t) {
      case 0x01:
        return this.varint();
      case 0x11: {
        // a signed int in zigzag encoding (0x11 holds only odd numbers: negative values):
        // v = 2|n| - 1 for n < 0. Checked against global_params_data, a Python module up to game
        // version 2464723 and a bindict table from 2491297: -25 is stored as 49 (docs/data-format.md)
        // the parity from the first byte: a varint beyond 2^53 (64-bit hashes) has lost its low bit
        const odd = (this.b[this.pos] ?? 0) & 1;
        const v = this.varint();
        return odd ? -(v + 1) / 2 : v / 2;
      }
      case 0x03:
        return this.b[this.pos++] !== 0;
      case 0x04:
        return null;
      case 0x05: {
        const i = this.varint();
        if (i >= this.strings.length) throw new RangeError("bindict: string index");
        return this.strings[i];
      }
      case 0x0b: {
        const off = this.varint();
        if (!off) return null;
        const save = this.pos;
        const r = this.node(off, false);
        this.pos = save;
        return r;
      }
      case 0x12: {
        const x = this.f32(this.v.getFloat32(this.pos, true));
        this.pos += 4;
        return this.keyMode ? new PyFloat(x) : x;
      }
      case 0x22: {
        const x = this.v.getFloat64(this.pos, true);
        this.pos += 8;
        return this.keyMode ? new PyFloat(x) : x;
      }
      default:
        throw new UnknownFormat(`bindict: value type 0x${t.toString(16)} at ${this.pos}`);
    }
  }

  private typed(): KeyValue {
    return this.value(this.b[this.pos++]);
  }

  private structDef(off: number): { nopt: number; fields: [string, number][] } {
    const save = this.pos;
    this.pos = this.base + off;
    const n = this.varint();
    const nopt = this.varint();
    const fields: [string, number][] = new Array(n);
    for (let i = 0; i < n; i++) {
      const name = this.strings[this.varint()];
      fields[i] = [name, this.b[this.pos++]];
    }
    this.pos = save;
    return { nopt, fields };
  }

  private node(off: number, root: boolean): Value {
    this.pos = this.base + off;
    const tag = this.b[this.pos++];
    if (tag === 0x07 || tag === 0x08 || tag === 0x0c) {
      const n = this.varint();
      const items = new Array<Value>(n);
      for (let i = 0; i < n; i++) items[i] = this.typed() as Value;
      return tag === 0x0c ? ({ __call__: items[0] as string, args: items.slice(1) } as Call) : items;
    }
    if (tag === 0x27 || tag === 0x28) {
      const t = this.b[this.pos++];
      const n = this.varint();
      const items = new Array<Value>(n);
      for (let i = 0; i < n; i++) items[i] = this.value(t) as Value;
      return items;
    }
    if (tag === 0x86 || tag === 0x96 || tag === 0xd6 || (this.compact && tag === 0xc6)) {
      // struct instance. 0x96: mask inline, 0xd6: mask by reference, 0x86: mandatory slots only;
      // compact layout: 0x86 mask inline, 0xc6 mask by reference
      const { nopt, fields } = this.structDef(this.varint());
      const nb = (nopt + 7) >> 3;
      const inline = tag === 0x96 || (this.compact && tag === 0x86);
      const byRef = tag === 0xd6 || (this.compact && tag === 0xc6);
      let maskAt = -1; // absolute position of the mask bytes
      if (nopt && inline) {
        maskAt = this.pos;
        this.pos += nb;
      } else if (nopt && byRef) {
        maskAt = this.base + this.varint();
      }
      const out: { [key: string]: Value } = {};
      for (let i = 0; i < fields.length; i++) {
        if (i < nopt) {
          if (tag === 0x86 && !this.compact) continue;
          if (maskAt >= 0 && !((this.b[maskAt + (i >> 3)] >> (i & 7)) & 1)) continue;
        }
        out[fields[i][0]] = this.value(fields[i][1]) as Value;
      }
      return out;
    }
    if ((tag & 0x0f) === 0x06 && !(tag & 0x80)) {
      // map; 0x10: one key type, 0x20: one value type; only the root has a hash table
      let kt = -1;
      let vt = -1;
      if (tag & 0x10) kt = this.b[this.pos++];
      if (tag & 0x20) vt = this.b[this.pos++];
      const n = this.varint();
      const out: { [key: string]: Value } = {};
      const tablePos = this.pos;
      for (let i = 0; i < n; i++) {
        if (root || (this.compact && tag & 0x40))
          this.pos = this.base + this.v.getUint32(tablePos + 8 * i + 4, true);
        // keys keep their float type (Python dict keys like 28.0 or (1.6, 10.0))
        const km = this.keyMode;
        this.keyMode = true;
        const k = kt < 0 ? this.typed() : this.value(kt);
        this.keyMode = km;
        out[keyString(k)] = (vt < 0 ? this.typed() : this.value(vt)) as Value;
      }
      return out;
    }
    throw new UnknownFormat(`bindict: node tag 0x${tag.toString(16)} at offset ${off}`);
  }

  root(): Value {
    return this.node(this.rootOff, true);
  }
}

export function decode(blob: Uint8Array, opts?: DecodeOptions): Value {
  return new Reader(blob, opts).root();
}

export function isCall(v: unknown): v is Call {
  return !!v && typeof v === "object" && "__call__" in v;
}
