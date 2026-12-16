/**
 * Knowledge base: references ("weapon:13910401") and the number formats of the values.
 * Same rules as the calculator: a space before "%", "s" and "m"; at most 2 decimals.
 */
import { isKbKind, type KbFacetOption, type KbFieldValue, type KbFormat, type KbRef } from "./types";

/** "weapon:13910401" -> { kind: "weapon", id: "13910401" }; null if the kind is unknown. */
export function parseRef(s: string | undefined | null): KbRef | null {
  if (!s) return null;
  const i = s.indexOf(":");
  if (i <= 0) return null;
  const kind = s.slice(0, i).trim();
  const id = s.slice(i + 1).trim();
  if (!isKbKind(kind) || !id) return null;
  return { kind, id };
}

export const refKey = (r: KbRef): string => `${r.kind}:${r.id}`;

export const KB_FORMATS: KbFormat[] = ["pct", "pct100", "s", "m", "x", "number", "id", "text"];
export const isKbFormat = (s: string): s is KbFormat => (KB_FORMATS as string[]).includes(s);

const formats = new Map<string, Intl.NumberFormat>();
function nf(lang: string, digits: number): Intl.NumberFormat {
  const key = `${lang}|${digits}`;
  let f = formats.get(key);
  if (!f) formats.set(key, (f = new Intl.NumberFormat(lang, { maximumFractionDigits: digits })));
  return f;
}

/** Decimals of a number: whole numbers none, small numbers up to 2. */
const digitsOf = (n: number): number => (Number.isInteger(n) ? 0 : Math.abs(n) >= 100 ? 1 : 2);

/** A number in a format and a language ("en", "de"). */
export function formatNumber(n: number, format: KbFormat, lang: string): string {
  if (!Number.isFinite(n)) return "—";
  const num = (x: number) => nf(lang, digitsOf(Math.round(x * 100) / 100)).format(x);
  switch (format) {
    case "pct":
      return `${num(n * 100)} %`;
    case "pct100":
      return `${num(n)} %`;
    case "s":
      return `${num(n)} s`;
    case "m":
      return `${num(n)} m`;
    case "x":
      return `×${nf(lang, 2).format(n)}`;
    case "id":
      return String(n);
    default:
      return num(n);
  }
}

/** A short stable key of a text (FNV-1a, base 36). */
function hashKey(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/** The source text of a game text (the argument of lan_translate without its text id), "" if none. */
function sourceTextOf(v: unknown): string {
  const s = (v as { args?: unknown[][] } | null)?.args?.[0]?.[0];
  return typeof s === "string" ? s.split("_$S@")[0] : typeof v === "string" ? v : "";
}

/**
 * The option of a filter for a field value. The key does not depend on the language: the number, the
 * last part of a UI label ("slot.helmet" -> "helmet"), a short plain text, else a hash of the game
 * text's source text.
 */
export function facetOptionOf(v: KbFieldValue, order?: number): KbFacetOption | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return { key: String(v), label: v, order: order ?? v };
  if (typeof v === "string") {
    if (v.startsWith("enum:")) return { key: v.slice(v.lastIndexOf(".") + 1).replace(/^enum:/, ""), label: v, order };
    return { key: /^[\w.-]{1,32}$/.test(v) ? v : `s${hashKey(v)}`, label: v, order };
  }
  const raw = sourceTextOf(v.game);
  return raw ? { key: `t${hashKey(raw)}`, label: v, order } : null;
}
