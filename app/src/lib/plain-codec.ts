/**
 * A value graph as JSON and back: plain objects, arrays, strings, booleans, null and numbers as JSON
 * does, and what JSON loses: `Map`, `Set`, `undefined`, numbers that are not finite and `-0`, and
 * objects that are reached more than once (the same object again after decoding, also in cycles).
 * Functions become a marker (`{ $f: name }`) that the reader replaces (see `functionsLeft`).
 * The precomputed game context of the calculator uses it (components/calculator/calc-pack.ts).
 * Pure: no DOM, no Node.
 */

/** Tags of the encoded special values; a plain object with one of these keys is escaped. */
const TAGS = ["$m", "$s", "$u", "$n", "$r", "$d", "$f", "$o"] as const;

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

const isPlainObject = (v: object): boolean => {
  const p = Object.getPrototypeOf(v) as object | null;
  return p === Object.prototype || p === null;
};

/**
 * Encode a value. Throws for a class instance (other than Map and Set), a symbol or a bigint:
 * they have no plain form.
 */
export function encodePlain(value: unknown): Json {
  // objects reached more than once get an id at their first place
  const count = new Map<object, number>();
  const visit = (v: unknown) => {
    if (!v || typeof v !== "object") return;
    const n = count.get(v) ?? 0;
    count.set(v, n + 1);
    if (n > 0) return;
    if (v instanceof Map)
      for (const [k, x] of v) {
        visit(k);
        visit(x);
      }
    else if (v instanceof Set) for (const x of v) visit(x);
    else if (Array.isArray(v)) for (const x of v) visit(x);
    else for (const k of Object.keys(v)) visit((v as Record<string, unknown>)[k]);
  };
  visit(value);
  const ids = new Map<object, number>();
  const enc = (v: unknown, path: string): Json => {
    if (v === undefined) return { $u: 1 };
    if (v === null || typeof v === "boolean" || typeof v === "string") return v;
    if (typeof v === "number")
      return Number.isFinite(v) && !Object.is(v, -0) ? v : { $n: String(Object.is(v, -0) ? "-0" : v) };
    if (typeof v === "function") return { $f: path };
    if (typeof v !== "object") throw new Error(`plain codec: a ${typeof v} at ${path}`);
    const seen = ids.get(v);
    if (seen !== undefined) return { $r: seen };
    let id: number | undefined;
    if ((count.get(v) ?? 0) > 1) ids.set(v, (id = ids.size));
    let out: Json;
    if (v instanceof Map) {
      const list: Json[] = [];
      for (const [k, x] of v) list.push([enc(k, `${path}<key>`), enc(x, `${path}<${String(k)}>`)]);
      out = { $m: list };
    } else if (v instanceof Set) {
      const list: Json[] = [];
      for (const x of v) list.push(enc(x, `${path}<set>`));
      out = { $s: list };
    } else if (Array.isArray(v)) out = v.map((x, i) => enc(x, `${path}[${i}]`));
    else {
      if (!isPlainObject(v)) throw new Error(`plain codec: an instance of ${v.constructor?.name ?? "?"} at ${path}`);
      const o: { [key: string]: Json } = {};
      for (const k of Object.keys(v)) o[k] = enc((v as Record<string, unknown>)[k], `${path}.${k}`);
      // a plain object that looks like a tag is kept as it is
      out = TAGS.some((t) => t in o) ? { $o: o } : o;
    }
    return id === undefined ? out : { $d: id, v: out };
  };
  return enc(value, "");
}

/** Decode a value of `encodePlain`. A function marker stays a `{ $f: path }` object. */
export function decodePlain<T = unknown>(json: Json): T {
  const ids: unknown[] = [];
  // the id is taken before the content is decoded, so a cycle finds its object
  const dec = (j: Json, slot?: (v: unknown) => void): unknown => {
    if (j === null || typeof j !== "object") return j;
    if (Array.isArray(j)) {
      const a: unknown[] = new Array(j.length);
      slot?.(a);
      for (let i = 0; i < j.length; i++) a[i] = dec(j[i]);
      return a;
    }
    if ("$d" in j) {
      const id = j.$d as number;
      return dec(j.v, (v) => (ids[id] = v));
    }
    if ("$r" in j) return ids[j.$r as number];
    if ("$u" in j) return undefined;
    if ("$n" in j) return j.$n === "-0" ? -0 : Number(j.$n);
    if ("$f" in j) return { $f: j.$f };
    if ("$m" in j) {
      const m = new Map<unknown, unknown>();
      slot?.(m);
      for (const [k, x] of j.$m as [Json, Json][]) m.set(dec(k), dec(x));
      return m;
    }
    if ("$s" in j) {
      const s = new Set<unknown>();
      slot?.(s);
      for (const x of j.$s as Json[]) s.add(dec(x));
      return s;
    }
    const src = ("$o" in j ? j.$o : j) as { [key: string]: Json };
    const o: Record<string, unknown> = {};
    slot?.(o);
    for (const k of Object.keys(src)) o[k] = dec(src[k]);
    return o;
  };
  return dec(json) as T;
}

/** The paths of the function markers that are still in a decoded value (none: every one was replaced). */
export function functionsLeft(value: unknown): string[] {
  const out: string[] = [];
  const seen = new Set<object>();
  const walk = (v: unknown) => {
    if (!v || typeof v !== "object" || seen.has(v)) return;
    seen.add(v);
    if (v instanceof Map) for (const x of v.values()) walk(x);
    else if (v instanceof Set) for (const x of v) walk(x);
    else if (Array.isArray(v)) for (const x of v) walk(x);
    else if ("$f" in v && Object.keys(v).length === 1) out.push(String((v as { $f: unknown }).$f));
    else for (const k of Object.keys(v)) walk((v as Record<string, unknown>)[k]);
  };
  walk(value);
  return out;
}
