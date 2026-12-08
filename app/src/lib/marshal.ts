/**
 * Minimal reader for CPython 3.11 `marshal` data (as in .pyc files after the 16-byte header).
 * Enough to read module code objects and their constants.
 */

const FLAG_REF = 0x80;
const latin1 = new TextDecoder("latin1");
const utf8 = new TextDecoder("utf-8");

export interface CodeObject {
  $: "code";
  consts: unknown[];
  names: string[];
  [key: string]: unknown;
}

export function loads(buf: Uint8Array): unknown {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.length);
  const refs: unknown[] = [];
  let p = 0;
  const u8 = () => buf[p++];
  const i32 = () => {
    const x = v.getInt32(p, true);
    p += 4;
    return x;
  };
  const bytes = (n: number) => {
    const b = buf.subarray(p, p + n);
    p += n;
    return b;
  };

  function obj(): unknown {
    const code = u8();
    const flag = code & FLAG_REF;
    const t = String.fromCharCode(code & 0x7f);
    let idx = -1;
    if (flag) {
      idx = refs.length;
      refs.push(null);
    }
    const keep = <T>(o: T): T => {
      if (flag) refs[idx] = o;
      return o;
    };
    switch (t) {
      case "0":
        return undefined; // NULL (end of dict)
      case "N":
        return keep(null);
      case "F":
        return keep(false);
      case "T":
        return keep(true);
      case "S":
        return keep({ $: "StopIteration" });
      case ".":
        return keep({ $: "Ellipsis" });
      case "i":
        return keep(i32());
      case "l": {
        const n = i32();
        let r = 0;
        for (let i = 0, m = 1; i < Math.abs(n); i++, m *= 32768) {
          r += v.getUint16(p, true) * m;
          p += 2;
        }
        return keep(n < 0 ? -r : r);
      }
      case "g": {
        const x = v.getFloat64(p, true);
        p += 8;
        return keep(x);
      }
      case "y": {
        const re = v.getFloat64(p, true);
        const im = v.getFloat64(p + 8, true);
        p += 16;
        return keep({ $: "complex", re, im });
      }
      case "s":
        return keep(bytes(i32()));
      case "t":
      case "u":
        return keep(utf8.decode(bytes(i32())));
      case "a":
      case "A":
        return keep(latin1.decode(bytes(i32())));
      case "z":
      case "Z":
        return keep(latin1.decode(bytes(u8())));
      case "(":
      case "[":
      case "<":
      case ">": {
        const n = i32();
        const a: unknown[] = keep([]);
        for (let i = 0; i < n; i++) a.push(obj());
        return a;
      }
      case ")": {
        const n = u8();
        const a: unknown[] = keep([]);
        for (let i = 0; i < n; i++) a.push(obj());
        return a;
      }
      case "{": {
        const d = keep(new Map<unknown, unknown>());
        for (;;) {
          const k = obj();
          if (k === undefined) break;
          d.set(k, obj());
        }
        return d;
      }
      case "r":
        return refs[i32()];
      case "c": {
        const co = keep({ $: "code" } as CodeObject);
        co.argcount = i32();
        co.posonlyargcount = i32();
        co.kwonlyargcount = i32();
        co.stacksize = i32();
        co.flags = i32();
        co.code = obj();
        co.consts = obj() as unknown[];
        co.names = obj() as string[];
        co.localsplusnames = obj();
        co.localspluskinds = obj();
        co.filename = obj();
        co.name = obj();
        co.qualname = obj();
        co.firstlineno = i32();
        co.linetable = obj();
        co.exceptiontable = obj();
        return co;
      }
      default:
        throw new Error(`marshal: unknown type ${JSON.stringify(t)} (0x${code.toString(16)}) at ${p - 1}`);
    }
  }
  return obj();
}

/** The bindict blob of a game data module (`data = bindict.bindict(b'...')`), or null. */
export function bindictBlob(pyc: Uint8Array): Uint8Array | null {
  const co = loads(pyc.subarray(16)) as CodeObject | null;
  if (!co || co.$ !== "code" || !co.names.includes("bindict")) return null;
  let best: Uint8Array | null = null;
  for (const c of co.consts) if (c instanceof Uint8Array && (!best || c.length > best.length)) best = c;
  return best;
}
