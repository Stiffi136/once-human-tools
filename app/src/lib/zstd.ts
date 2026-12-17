/**
 * zstd decompression with dictionaries, via zstd.wasm
 * (official zstd v1.6.0 decoder, built by wasm/build.sh).
 */

const ZSTD_MAGIC = 0xfd2fb528;

interface ZstdExports {
  memory: WebAssembly.Memory;
  alloc(n: number): number;
  heap_mark(): number;
  heap_reset(mark: number): void;
  malloc_count(): number;
  dctx_create(): number;
  ddict_create(ptr: number, n: number): number;
  decompress(dctx: number, ddict: number, dst: number, dstCap: number, src: number, srcSize: number): number;
}

/** Dictionary id from a zstd frame header: 0 = none, null = not a zstd frame. */
export function frameDictId(src: Uint8Array): number | null {
  if (src.length < 6) return null;
  const magic = (src[0] | (src[1] << 8) | (src[2] << 16) | (src[3] << 24)) >>> 0;
  if (magic !== ZSTD_MAGIC) return null;
  const fhd = src[4];
  const size = [0, 1, 2, 4][fhd & 3];
  const pos = 5 + (fhd & 0x20 ? 0 : 1); // window descriptor unless single segment
  let id = 0;
  for (let i = 0; i < size; i++) id += src[pos + i] * 2 ** (8 * i);
  return id;
}

export class Zstd {
  private readonly dctx: number;
  private readonly dicts = new Map<number, number>(); // id -> ddict pointer
  private mark: number | null = null;
  private mallocs = 0;

  /** A decoder from the bytes of zstd.wasm, or from the compiled module (a new instance, its own memory). */
  static async create(wasm: BufferSource | WebAssembly.Module): Promise<Zstd> {
    if (wasm instanceof WebAssembly.Module) {
      const instance = await WebAssembly.instantiate(wasm, {});
      return new Zstd(instance.exports as unknown as ZstdExports);
    }
    const { instance } = await WebAssembly.instantiate(wasm, {});
    return new Zstd(instance.exports as unknown as ZstdExports);
  }

  private constructor(private readonly x: ZstdExports) {
    this.dctx = x.dctx_create();
  }

  private mem(): Uint8Array {
    return new Uint8Array(this.x.memory.buffer);
  }

  hasDict(id: number): boolean {
    return this.dicts.has(id);
  }

  /**
   * Add a raw zstd dictionary (magic 37 a4 30 ec). Must happen before the first decompress.
   * Returns the dictionary id, or null if the bytes are not a valid dictionary.
   */
  addDict(bytes: Uint8Array): number | null {
    if (this.mark !== null) throw new Error("zstd: addDict after decompress");
    const id = new DataView(bytes.buffer, bytes.byteOffset).getUint32(4, true);
    if (this.dicts.has(id)) return id;
    const p = this.x.alloc(bytes.length);
    this.mem().set(bytes, p);
    const dd = this.x.ddict_create(p, bytes.length);
    if (!dd) return null;
    this.dicts.set(id, dd);
    return id;
  }

  decompress(src: Uint8Array, size: number): Uint8Array {
    const x = this.x;
    if (this.mark === null) {
      this.mark = x.heap_mark();
      this.mallocs = x.malloc_count();
    }
    const id = frameDictId(src);
    if (id === null) throw new Error("zstd: not a zstd frame");
    let dd = 0;
    if (id) {
      dd = this.dicts.get(id) ?? 0;
      if (!dd) throw new Error(`zstd: dictionary 0x${id.toString(16)} not found`);
    }
    const ps = x.alloc(src.length);
    const pd = x.alloc(Math.max(size, 1));
    if (!ps || !pd) throw new Error("zstd: out of memory");
    this.mem().set(src, ps);
    const r = x.decompress(this.dctx, dd, pd, size, ps, src.length);
    const out = r >= 0 ? this.mem().slice(pd, pd + r) : null;
    x.heap_reset(this.mark);
    // decompression itself must not allocate (the bump allocator is reset after each file)
    if (x.malloc_count() - this.mallocs !== 2) throw new Error("zstd: unexpected allocation");
    this.mallocs = x.malloc_count();
    if (!out) throw new Error(`zstd: error ${-r - 1}`);
    if (r !== size) throw new Error(`zstd: size ${r}, expected ${size}`);
    return out;
  }
}
