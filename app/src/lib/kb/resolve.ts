/**
 * Knowledge base resolver: values, game texts, entity pages, lists and the search index from a
 * data source and the registry, as plain data (serializable, already in the page language).
 * One resolver per data version; it keeps the loaded records.
 */
import { BuffEvaluator } from "../buff-effects";
import { gameText, localize, textOrigin, type Translate } from "../data";
import { FALLBACK_LANG, type TextOrigin } from "../game-texts";
import { loadKeywords } from "../keywords";
import { richLookup, richView, type RichLookup, type RichView } from "../../components/calculator/rich-view";
import type { Value } from "../bindict";
import { facetOptionOf, formatNumber, refKey } from "./format";
import { decodeListView, type EncodedListView } from "./list-cache";
import { KB_REGISTRY } from "./registry";
import type { KbDataSource, KbSourceInfo } from "./source";
import {
  KB_KINDS,
  type AnyKindDef,
  type KbFacetOption,
  type KbFieldValue,
  type KbFormat,
  type KbKind,
  type KbLoadContext,
  type KbRef,
  type KbSource,
  type KbTextValue,
  type KbVariant,
  type KbVariantKey,
} from "./types";

/** A shown value: a formatted text, or a UI label (`enumKey`, see components/kb/labels.ts). */
export interface KbShown {
  text: string;
  enumKey?: string;
  /** Where the value comes from (game table, row, column); the mark for turquoise text. */
  source?: KbSource | null;
  /** The number to sort by: the value itself, or the order of a label (KbFieldDef.sort). */
  num?: number;
}

export type KbValueView =
  | ({ state: "ok"; source: KbSource | null; variant: KbVariant } & KbShown)
  /** the entity is not in this data version (removed or renamed by an update) */
  | { state: "missing-entity" }
  /** the entity has no value for the field (e.g. a melee weapon has no magazine) */
  | { state: "missing-value" }
  /** the field or text is not in the registry: an error of the article (kb:check reports it) */
  | { state: "unknown-field"; field: string };

export type KbQuoteView =
  /**
   * `rich.fallback`: the language has no text, this is the English one. `origin` "source": a
   * translation key that no language has (the text is the key itself, the Chinese source text).
   */
  | { state: "ok"; rich: RichView; plain: string; source: KbSource | null; origin?: TextOrigin }
  | { state: "missing-entity" }
  | { state: "missing-value" }
  | { state: "unknown-field"; field: string };

/** A short view of an entity (links, lists, search). */
export interface KbEntitySummary {
  kind: KbKind;
  id: string;
  name: string;
  type: KbShown | null;
  icons: string[];
  iconStyle: "weapon" | "mod" | "plain";
  quality: number;
  qualityScale: "item" | "mod" | null;
}

export interface KbStatView extends KbShown {
  field: string;
  /** The variant the value is for (the default of the entity, e.g. tier 5, star 1). */
  variant: KbVariant;
}

export interface KbTableView {
  id: string;
  rows: KbVariantKey;
  columns: string[];
  data: { value: number; cells: (KbShown | null)[] }[];
}

/** A cell of a grid: a shown value, or a link to an entity (`ref`: its summary; `text` the fallback). */
export interface KbGridCellView extends KbShown {
  ref?: KbEntitySummary;
}

export interface KbGridView {
  id: string;
  columns: string[];
  rows: (KbGridCellView | null)[][];
}

export interface KbTextView {
  id: string;
  rich: RichView;
  source: KbSource | null;
}

export interface KbEntityView extends KbEntitySummary {
  ranges: Partial<Record<KbVariantKey, number[]>>;
  defaults: KbVariant;
  stats: KbStatView[];
  tables: KbTableView[];
  /** Lists that are no variant table (KbKindDef.grids). */
  grids: KbGridView[];
  texts: KbTextView[];
  related: KbEntitySummary[];
  sources: KbSource[];
}

/** A row of a list. It has no `type` line (null): the columns of the list show the type. */
export interface KbListRow extends KbEntitySummary {
  cells: (KbShown | null)[];
  /** Per filter of the view (KbListView.facets): the keys of the options the row has. */
  facets: string[][];
}

/** A filter of a list: its id (a field, a filter of the kind, or "rarity") and its options. */
export interface KbFacetView {
  id: string;
  /** `count`: the rows of the list that have the option. */
  options: { key: string; label: KbShown; order?: number; count: number }[];
}

export interface KbListView {
  kind: KbKind;
  columns: string[];
  /** Per column: its values are numbers (right-aligned; the first click sorts from the highest). */
  numeric: boolean[];
  /** The kind has a rarity (a column and a sort key "rarity"). */
  rarity: boolean;
  /** The filters of the list (KbKindDef.facets) that have something to choose. */
  facets: KbFacetView[];
  /** The rows in the order of their names. */
  rows: KbListRow[];
  /** Filters that are still to be read (`KbResolver.list` with `defer`; `listPending` adds them). */
  pending?: string[];
}

export interface KbSearchEntry {
  kind: KbKind;
  id: string;
  name: string;
}

const NO_VARIANT: Required<KbVariant> = Object.freeze({ tier: 1, star: 1, level: 1 });
/** "No variant given" of the lists (one object: a kind without defaults then needs no new one per row). */
const NO_GIVEN: KbVariant = Object.freeze({});

type FacetRead = (r: unknown, v: Required<KbVariant>) => KbFacetOption | KbFacetOption[] | null;
/** A reader of a filter. `stable`: it returns the same option object for the same option (found by identity). */
interface FacetReader {
  read: FacetRead;
  stable?: boolean;
}

/** Private parts of a list row: its record, and its icons and cells once they were read. */
const ROW_RECORD = Symbol("record");
const ROW_ICONS = Symbol("icons");
const ROW_CELLS = Symbol("cells");

/** Records that decide whether a list column holds numbers. */
const NUMERIC_SAMPLE = 2000;

/** A filter needs a choice (two options) and groups (at most one option per two rows). */
const keepFacet = (options: number, rows: number): boolean => options >= 2 && options <= Math.max(2, rows / 2);

/**
 * A text that `cleanText` (lib/text.ts) would change: the game's markup ("#", "＃"), an HTML entity,
 * or white space other than single spaces inside the text.
 */
export const hasMarkup = (s: string): boolean => /[#＃&]|[^\S ]| {2}|^ | $/.test(s);

/** Placeholders "{0}" … -> "{1}" … (deviation texts count from 0). */
const shiftPlaceholders = (s: string): string => s.replace(/\{(\d+)\}/g, (_, i: string) => `{${Number(i) + 1}}`);

export class KbResolver {
  private readonly ctx: KbLoadContext;
  private readonly records = new Map<KbKind, Promise<Map<string, unknown>>>();
  private readonly details = new Map<string, Promise<unknown>>();
  private readonly translators = new Map<string, Promise<Translate | null>>();
  private readonly lookups = new Map<string, Promise<RichLookup>>();
  private keywords: ReturnType<typeof loadKeywords> | null = null;
  /** Shown game texts by translator and source text: a list has few distinct types but many rows. */
  private readonly shownTexts = new WeakMap<Translate, Map<string, string>>();
  /** The precomputed lists of the source by kind and language (KbDataSource.listView). */
  private readonly lists = new Map<string, Promise<EncodedListView | null>>();

  constructor(
    readonly source: KbDataSource,
    readonly info: KbSourceInfo | null = null,
  ) {
    this.ctx = {
      getTable: source.getTable,
      keys: (p) => source.keys(p),
      ev: new BuffEvaluator(source.getTable),
    };
  }

  /** All records of a kind by id (loaded once). A loader that fails gives an empty kind. */
  recordsOf(kind: KbKind): Promise<Map<string, unknown>> {
    let p = this.records.get(kind);
    if (!p) {
      const def = KB_REGISTRY[kind];
      p = def.load(this.ctx).then(
        (list: unknown[]) => new Map(list.map((r) => [def.id(r), r])),
        (e: unknown) => {
          console.warn(`[kb] ${kind}: ${String((e as Error)?.message ?? e)}`);
          return new Map<string, unknown>();
        },
      );
      this.records.set(kind, p);
    }
    return p;
  }

  /**
   * One record. `full`: with the detail of its kind (KbKindDef.detail: extra tables that only the page of
   * this entity needs); links and lists use the plain record.
   */
  async record(ref: KbRef, full = false): Promise<unknown | null> {
    const r = (await this.recordsOf(ref.kind)).get(ref.id) ?? null;
    const def = KB_REGISTRY[ref.kind];
    if (!r || !full || !def.detail) return r;
    const key = `${ref.kind}:${ref.id}`;
    let p = this.details.get(key);
    if (!p) {
      p = def.detail(r, this.ctx).catch((e: unknown) => {
        console.warn(`[kb] ${key}: ${String((e as Error)?.message ?? e)}`);
        return r;
      });
      this.details.set(key, p);
    }
    return p;
  }

  translator(lang: string): Promise<Translate | null> {
    let p = this.translators.get(lang);
    if (!p) {
      p = this.source.translator(lang).catch(() => null);
      this.translators.set(lang, p);
    }
    return p;
  }

  /** Keyword names and explanations for the game texts (tooltips); without keywords: none. */
  private lookup(lang: string): Promise<RichLookup> {
    let p = this.lookups.get(lang);
    if (!p) {
      if (!this.keywords) this.keywords = loadKeywords(this.source.getTable);
      const kw = this.keywords.catch(() => null);
      p = Promise.all([kw, this.translator(lang)]).then(([k, tr]) => richLookup(k, tr));
      this.lookups.set(lang, p);
    }
    return p;
  }

  // ---- single values

  private variantOf(def: AnyKindDef, r: unknown, given: KbVariant): Required<KbVariant> {
    if (!def.defaults && given === NO_GIVEN) return NO_VARIANT;
    const d = def.defaults?.(r) ?? NO_VARIANT;
    return { tier: given.tier ?? d.tier, star: given.star ?? d.star, level: given.level ?? d.level };
  }

  /**
   * A game text for display (data.ts gameText). A list has thousands of rows: a type is translated once
   * per source text, and a name without markup skips the clean-up.
   */
  private gameText(v: Value, tr: Translate | null, once = true): string {
    const key = (v as { args?: unknown[][] } | null)?.args?.[0]?.[0];
    if (!tr || typeof key !== "string") return gameText(v, tr);
    if (!once) {
      const raw = tr(key);
      return hasMarkup(raw) ? gameText(v, tr) : raw;
    }
    let cache = this.shownTexts.get(tr);
    if (!cache) this.shownTexts.set(tr, (cache = new Map()));
    let s = cache.get(key);
    if (s === undefined) {
      const raw = tr(key);
      cache.set(key, (s = hasMarkup(raw) ? gameText(v, tr) : raw));
    }
    return s;
  }

  private shown(v: KbFieldValue, format: KbFormat, lang: string, tr: Translate | null): KbShown | null {
    if (v === null || v === undefined) return null;
    if (typeof v === "number") return { text: formatNumber(v, format, lang), num: v };
    if (typeof v === "string") return v.startsWith("enum:") ? { text: v.slice(5), enumKey: v.slice(5) } : { text: v };
    const t = this.gameText(v.game as Value, tr);
    return t ? { text: t } : null;
  }

  /** A shown value with the source of its field (as `value` gives it) and its sort number. */
  private withSource(s: KbShown | null, def: AnyKindDef, f: AnyKindDef["fields"][string], r: unknown, at: Required<KbVariant>): KbShown | null {
    if (!s) return null;
    const out: KbShown = { ...s, source: f.source?.(r, at) ?? def.sources(r)[0] ?? null };
    const n = f.sort?.(r, at);
    if (typeof n === "number") out.num = n;
    return out;
  }

  /** The value of a field: `format` overrides the field's format. */
  async value(ref: KbRef, field: string, given: KbVariant, lang: string, format?: KbFormat): Promise<KbValueView> {
    const def = KB_REGISTRY[ref.kind];
    const f = def.fields[field];
    if (!f) return { state: "unknown-field", field };
    const [r, tr] = await Promise.all([this.record(ref, true), this.translator(lang)]);
    if (!r) return { state: "missing-entity" };
    const v = this.variantOf(def, r, given);
    const s = this.shown(f.get(r, v), format ?? f.formatOf?.(r) ?? f.format, lang, tr);
    if (!s) return { state: "missing-value" };
    const variant: KbVariant = {};
    for (const k of f.variants ?? []) variant[k as KbVariantKey] = v[k as KbVariantKey];
    return { state: "ok", ...s, variant, source: f.source?.(r, v) ?? def.sources(r)[0] ?? null };
  }

  /** A game text of an entity, with its values, parsed for display. */
  async text(ref: KbRef, id: string, given: KbVariant, lang: string): Promise<KbQuoteView> {
    const def = KB_REGISTRY[ref.kind];
    const td = def.texts?.[id];
    if (!td) return { state: "unknown-field", field: id };
    const r = await this.record(ref);
    if (!r) return { state: "missing-entity" };
    const v = this.variantOf(def, r, given);
    const t = td.get(r, v);
    if (!t) return { state: "missing-value" };
    const rich = await this.rich(t, lang);
    if (!rich.paragraphs.length) return { state: "missing-value" };
    return { state: "ok", rich, plain: plainOf(rich), source: td.source?.(r, v) ?? null };
  }

  /**
   * A game text from a table cell: `table` is a cache key without "data/" ("item_data",
   * "buff/buff_data"), `row` the row key, `column` the column with the game text. A row with
   * `desc_value` (buff_level_data) fills the "{1}" placeholders.
   */
  async cell(table: string, row: string, column: string, lang: string): Promise<KbQuoteView> {
    const key = table.includes("/") ? table : `data/${table}`;
    const t = (await this.source.getTable(key).catch(() => null)) as Record<string, Record<string, Value>> | null;
    const r = t?.[row];
    if (!r) return { state: "missing-entity" };
    const v = r[column];
    if (v === undefined || v === null || v === "") return { state: "missing-value" };
    const values = Array.isArray(r.desc_value) ? r.desc_value.map((x) => String(x ?? "")) : [];
    const rich = await this.rich({ text: v, values }, lang);
    if (!rich.paragraphs.length) return { state: "missing-value" };
    return { state: "ok", rich, plain: plainOf(rich), source: { table, row, column } };
  }

  /** A text of the translation tables by its key (the Chinese source text): fragile, see the guide. */
  async translation(key: string, lang: string): Promise<KbQuoteView> {
    const tr = await this.translator(lang);
    if (!tr) return { state: "missing-entity" };
    const s = tr(key);
    if (!s) return { state: "missing-entity" };
    // the language has no text for the key: the English one (with a note), else the key itself
    const origin: TextOrigin = tr.origin?.(key) ?? (s === key ? "source" : "lang");
    const rich = await this.rich({ text: s, values: [] }, lang);
    if (origin === "fallback") rich.fallback = true;
    const table = `translate_data_${origin === "fallback" ? FALLBACK_LANG : lang}`;
    return { state: "ok", rich, plain: plainOf(rich), source: { table, row: key }, origin };
  }

  private async rich(t: KbTextValue, lang: string): Promise<RichView> {
    const [tr, lookup] = await Promise.all([this.translator(lang), this.lookup(lang)]);
    let raw = String(localize(t.text as Value, tr));
    if (t.zeroBased) raw = shiftPlaceholders(raw);
    const view = richView(lookup, raw, t.values, tr);
    // the language has no text for it: the English one, with a note (lib/game-texts.ts)
    if (textOrigin(t.text as Value, tr) === "fallback") view.fallback = true;
    return view;
  }

  // ---- entities

  private summaryOf(def: AnyKindDef, r: unknown, lang: string, tr: Translate | null): KbEntitySummary {
    const id = def.id(r);
    return {
      kind: def.kind,
      id,
      // names are unique: not kept in the cache of the game texts
      name: this.gameText(def.name(r) as Value, tr, false) || id,
      type: def.type ? this.shown(def.type(r), "text", lang, tr) : null,
      icons: def.icons?.(r) ?? [],
      iconStyle: def.iconStyle ?? "plain",
      quality: def.quality?.(r) ?? 0,
      qualityScale: def.qualityScale ?? null,
    };
  }

  async summary(ref: KbRef, lang: string): Promise<KbEntitySummary | null> {
    const [r, tr] = await Promise.all([this.record(ref), this.translator(lang)]);
    return r ? this.summaryOf(KB_REGISTRY[ref.kind], r, lang, tr) : null;
  }

  /** Everything the automatic page of an entity shows; null if it is not in the data. */
  async entity(ref: KbRef, lang: string): Promise<KbEntityView | null> {
    const def = KB_REGISTRY[ref.kind];
    const [r, tr] = await Promise.all([this.record(ref, true), this.translator(lang)]);
    if (!r) return null;
    const v = this.variantOf(def, r, {});
    const field = (id: string, at: Required<KbVariant>): KbShown | null => {
      const f = def.fields[id];
      return f ? this.withSource(this.shown(f.get(r, at), f.formatOf?.(r) ?? f.format, lang, tr), def, f, r, at) : null;
    };
    const stats: KbStatView[] = [];
    for (const id of def.main) {
      const s = field(id, v);
      if (!s) continue;
      const variant: KbVariant = {};
      for (const k of def.fields[id].variants ?? []) variant[k as KbVariantKey] = v[k as KbVariantKey];
      stats.push({ field: id, variant, ...s });
    }
    const tables: KbTableView[] = [];
    for (const [id, t] of Object.entries(def.tables ?? {})) {
      const values = t.values(r);
      if (values.length < 2) continue; // one tier or one star: the stats show it
      tables.push({
        id,
        rows: t.rows,
        columns: t.columns,
        data: values.map((x: number) => ({ value: x, cells: t.columns.map((c: string) => field(c, { ...v, [t.rows]: x })) })),
      });
    }
    const grids: KbGridView[] = [];
    for (const [id, g] of Object.entries(def.grids ?? {})) {
      const rows: (KbGridCellView | null)[][] = [];
      for (const row of g.rows(r)) {
        const cells: (KbGridCellView | null)[] = [];
        for (const c of row) {
          const s = this.shown(c.value, c.format ?? "text", lang, tr);
          const ref = c.ref ? await this.summary(c.ref, lang) : null;
          cells.push(ref ? { text: ref.name, ref } : s && { ...s, source: c.source ?? null });
        }
        rows.push(cells);
      }
      if (rows.length) grids.push({ id, columns: [...g.columns], rows });
    }
    const texts: KbTextView[] = [];
    for (const [id, td] of Object.entries(def.texts ?? {})) {
      const t = td.get(r, v);
      if (!t) continue;
      const rich = await this.rich(t, lang);
      if (rich.paragraphs.length) texts.push({ id, rich, source: td.source?.(r, v) ?? null });
    }
    const related: KbEntitySummary[] = [];
    for (const x of def.related?.(r) ?? []) {
      const s = await this.summary(x, lang);
      if (s) related.push(s);
    }
    return {
      ...this.summaryOf(def, r, lang, tr),
      ranges: def.ranges?.(r) ?? {},
      defaults: def.defaults ? v : {},
      stats,
      tables,
      grids,
      texts,
      related,
      sources: def.sources(r),
    };
  }

  /** The ids of the filters of a kind, in their order (the rarity last when the registry does not place it). */
  private facetIds(def: AnyKindDef): string[] {
    const ids = [...(def.facets ?? [])];
    if (def.quality && !ids.includes("rarity")) ids.push("rarity");
    return ids;
  }

  /** The reader of a filter: the rarity, a filter of the kind (maybe with other tables), or a field. */
  private async facetReader(def: AnyKindDef, id: string): Promise<FacetReader> {
    const filter = def.filters?.[id];
    const f = def.fields[id];
    if (filter) {
      if (!filter.load) return { read: filter.get ?? (() => null) };
      const read = await filter.load(this.ctx).catch((e: unknown): FacetRead => {
        console.warn(`[kb] ${def.kind}, filter ${id}: ${String((e as Error)?.message ?? e)}`);
        return () => null;
      });
      return { read };
    }
    if (id === "rarity") {
      const quality = def.quality;
      if (!quality) return { read: () => null };
      // one option object per rarity (a list has thousands of rows)
      const made = new Map<number, KbFacetOption>();
      return {
        stable: true,
        read: (r) => {
          const q = quality(r);
          let o = made.get(q);
          if (!o) made.set(q, (o = { key: String(q), label: `enum:quality.${q}`, order: q }));
          return o;
        },
      };
    }
    if (f && !f.sort && f.format === "text") {
      // one option object per game text (by its source text) or plain value: no hash per row
      const made = new Map<string | number, KbFacetOption | null>();
      return {
        stable: true,
        read: (r, v) => {
          const value = f.get(r, v);
          if (value === null) return null;
          const key = typeof value === "object" ? ((value.game as { args?: unknown[][] } | null)?.args?.[0]?.[0] as string | undefined) : value;
          if (typeof key !== "string" && typeof key !== "number") return facetOptionOf(value);
          let o = made.get(key);
          if (o === undefined) made.set(key, (o = facetOptionOf(value)));
          return o;
        },
      };
    }
    if (f) return { read: (r, v) => facetOptionOf(f.get(r, v), f.sort?.(r, v) ?? undefined) };
    return { read: () => null };
  }

  /**
   * Reads one filter for all rows: the option keys per row and the options. Options with the same
   * shown text are one option (the game has types with two source texts for one name).
   */
  private readFacet(
    reader: FacetReader,
    def: AnyKindDef,
    records: unknown[],
    lang: string,
    tr: Translate | null,
  ): { keys: string[][]; options: KbFacetView["options"] } {
    const options = new Map<string, KbFacetView["options"][number]>();
    // rows with one option share its array of keys (never changed in place)
    const single = new Map<string, string[]>();
    const none: string[] = [];
    const optionOf = (o: KbFacetOption): KbFacetView["options"][number] | null => {
      let have = options.get(o.key);
      if (!have) {
        const label = this.shown(o.label, "number", lang, tr);
        if (!label) return null;
        options.set(o.key, (have = { key: o.key, label: { text: label.text, enumKey: label.enumKey }, order: o.order, count: 0 }));
        single.set(o.key, [o.key]);
      }
      return have;
    };
    // a stable reader: the option and its array of keys by the identity of the option object
    const known = reader.stable ? new Map<KbFacetOption, { have: KbFacetView["options"][number]; keys: string[] } | null>() : null;
    const { read } = reader;
    const keys = records.map((r) => {
      const got = read(r, this.variantOf(def, r, NO_GIVEN));
      if (!got) return none;
      if (!Array.isArray(got)) {
        if (known) {
          let k = known.get(got);
          if (k === undefined) {
            const have = optionOf(got);
            known.set(got, (k = have && { have, keys: single.get(got.key)! }));
          }
          if (!k) return none;
          k.have.count++;
          return k.keys;
        }
        const have = optionOf(got);
        if (!have) return none;
        have.count++;
        return single.get(got.key)!;
      }
      const out: string[] = [];
      for (const o of got) {
        const have = optionOf(o);
        if (have && !out.includes(o.key)) {
          out.push(o.key);
          have.count++;
        }
      }
      return out;
    });
    // same text: the smallest key stands for all of them
    const byLabel = new Map<string, string>();
    for (const o of [...options.values()].sort((x, y) => (x.key < y.key ? -1 : 1))) {
      const label = `${o.label.enumKey ?? ""}|${o.label.text}`;
      if (!byLabel.has(label)) byLabel.set(label, o.key);
    }
    const same = new Map<string, string>();
    for (const o of options.values()) {
      const first = byLabel.get(`${o.label.enumKey ?? ""}|${o.label.text}`)!;
      if (first !== o.key) same.set(o.key, first);
    }
    if (same.size) {
      for (const o of options.values()) o.count = 0;
      for (const k of same.keys()) options.delete(k);
      for (let i = 0; i < keys.length; i++) {
        if (keys[i].some((k) => same.has(k))) keys[i] = [...new Set(keys[i].map((k) => same.get(k) ?? k))];
        for (const k of keys[i]) options.get(k)!.count++;
      }
    }
    // an order that does not depend on the order of the records (the page sorts the options by their text)
    const sorted = [...options.values()].sort((x, y) => (x.order ?? Infinity) - (y.order ?? Infinity) || (x.key < y.key ? -1 : x.key > y.key ? 1 : 0));
    return { keys, options: sorted };
  }

  /**
   * The list of a kind: the list columns of the registry and the filters of the kind with the options
   * that its records have. The rows are sorted by name.
   *
   * `defer`: the filters that the registry marks as `deferred` (they read other kinds) are left out
   * and named in `pending`; `listPending` adds them. The page shows the list first.
   */
  async list(kind: KbKind, lang: string, opt: { defer?: boolean } = {}): Promise<KbListView> {
    // a precomputed list of the source: complete at once (no tables, no game texts)
    const pre = await this.precomputed(kind, lang);
    if (pre) return decodeListView(pre);
    const view = await this.makeList(kind, lang, opt);
    if (!view.pending) this.source.keepListView?.(view, lang, this.info?.id);
    return view;
  }

  /**
   * The complete list of a kind (all filters), the same as the list page shows after `listPending`:
   * what the site build and the cache of own data keep (lib/kb/list-cache.ts). Always made from the
   * tables.
   */
  async fullList(kind: KbKind, lang: string): Promise<KbListView> {
    const view = await this.makeList(kind, lang, { defer: true });
    return view.pending?.length ? this.readPending(view, lang) : view;
  }

  private precomputed(kind: KbKind, lang: string): Promise<EncodedListView | null> {
    const key = `${kind}|${lang}`;
    let p = this.lists.get(key);
    if (!p) {
      p = this.source.listView ? this.source.listView(kind, lang, this.info?.id).catch(() => null) : Promise.resolve(null);
      this.lists.set(key, p);
    }
    return p;
  }

  private async makeList(kind: KbKind, lang: string, opt: { defer?: boolean }): Promise<KbListView> {
    const def = KB_REGISTRY[kind];
    const [byId, tr] = await Promise.all([this.recordsOf(kind), this.translator(lang)]);
    const records = [...byId.values()];
    const columns = def.list ?? [];
    const all = this.facetIds(def);
    const pending = opt.defer ? all.filter((id) => def.filters?.[id]?.deferred) : [];
    const ids = all.filter((id) => !pending.includes(id));
    const read: { keys: string[][]; options: KbFacetView["options"] }[] = [];
    for (const id of ids) read.push(this.readFacet(await this.facetReader(def, id), def, records, lang, tr));
    // a filter needs a choice (two options) and groups (at most one option per two rows)
    const keep = read.map((x) => keepFacet(x.options.length, records.length));
    // per column: values that are numbers, and values that are texts (a UI label such as "permanent" is neither)
    const numbers = columns.map(() => 0);
    const texts = columns.map(() => 0);
    const fields = columns.map((c: string) => def.fields[c] as AnyKindDef["fields"][string] | undefined);
    const kept = read.filter((_, i) => keep[i]);
    // A list page shows 100 of up to 34,000 rows: a row holds its name, its rarity and its filter keys;
    // what the kind gives to every row is on the prototype, and the icons and the cells are made when
    // they are read (a row that is shown or sorted by a column). As JSON a row is plain data.
    const resolver = this;
    class Row implements KbListRow {
      declare readonly kind: KbKind;
      declare readonly type: null;
      declare readonly iconStyle: KbEntitySummary["iconStyle"];
      declare readonly qualityScale: KbEntitySummary["qualityScale"];
      private [ROW_ICONS]?: string[];
      private [ROW_CELLS]?: (KbShown | null)[];
      private readonly [ROW_RECORD]: unknown;
      constructor(
        readonly id: string,
        readonly name: string,
        readonly quality: number,
        public facets: string[][],
        record: unknown,
      ) {
        this[ROW_RECORD] = record;
      }
      get icons(): string[] {
        return (this[ROW_ICONS] ??= def.icons?.(this[ROW_RECORD]) ?? []);
      }
      get cells(): (KbShown | null)[] {
        const r = this[ROW_RECORD];
        return (this[ROW_CELLS] ??= fields.map((f) => {
          if (!f) return null;
          const v = resolver.variantOf(def, r, NO_GIVEN);
          return resolver.withSource(resolver.shown(f.get(r, v), f.formatOf?.(r) ?? f.format, lang, tr), def, f, r, v);
        }));
      }
      toJSON(): KbListRow {
        const { kind, id, name, type, icons, iconStyle, quality, qualityScale, cells, facets } = this;
        return { kind, id, name, type, icons, iconStyle, quality, qualityScale, cells, facets };
      }
    }
    Object.assign(Row.prototype, { kind: def.kind, type: null, iconStyle: def.iconStyle ?? "plain", qualityScale: def.qualityScale ?? null });
    const rows: KbListRow[] = records.map((r, n) => {
      const v = this.variantOf(def, r, NO_GIVEN);
      // what a column holds: the first records decide (a list has up to 34,000)
      if (n < NUMERIC_SAMPLE)
        fields.forEach((f, i) => {
          const raw = f?.get(r, v) ?? null;
          if (typeof raw === "number") numbers[i]++;
          else if (raw !== null && !(typeof raw === "string" && raw.startsWith("enum:"))) texts[i]++;
        });
      const id = def.id(r);
      // names are unique: not kept in the cache of the game texts
      const name = this.gameText(def.name(r) as Value, tr, false) || id;
      return new Row(id, name, def.quality?.(r) ?? 0, kept.length === 1 ? [kept[0].keys[n]] : kept.map((x) => x.keys[n]), r);
    });
    const collator = new Intl.Collator(lang);
    rows.sort((a, b) => collator.compare(a.name, b.name) || a.id.localeCompare(b.id));
    const view: KbListView = {
      kind,
      columns,
      numeric: columns.map((_: string, i: number) => numbers[i] > 0 && texts[i] === 0),
      rarity: !!def.quality,
      facets: ids.map((id, i) => ({ id, options: read[i].options })).filter((_, i) => keep[i]),
      rows,
    };
    if (pending.length) view.pending = pending;
    return view;
  }

  /**
   * The view with the filters that `list` left out (`pending`): a new view with the same rows (each
   * row gets the keys of the new filters), the filters in the order of the registry.
   */
  async listPending(view: KbListView, lang: string): Promise<KbListView> {
    if (!view.pending?.length) return view;
    const full = await this.readPending(view, lang);
    this.source.keepListView?.(full, lang, this.info?.id);
    return full;
  }

  private async readPending(view: KbListView, lang: string): Promise<KbListView> {
    const def = KB_REGISTRY[view.kind];
    const [byId, tr] = await Promise.all([this.recordsOf(view.kind), this.translator(lang)]);
    const records = view.rows.map((row) => byId.get(row.id));
    const order = this.facetIds(def);
    // per filter id: the options and the keys per row (old filters: from the rows)
    const got = new Map<string, { keys: string[][]; options: KbFacetView["options"] }>();
    view.facets.forEach((f, i) => got.set(f.id, { options: f.options, keys: view.rows.map((row) => row.facets[i]) }));
    for (const id of view.pending ?? []) {
      const x = this.readFacet(await this.facetReader(def, id), def, records, lang, tr);
      if (keepFacet(x.options.length, records.length)) got.set(id, x);
    }
    const ids = order.filter((id) => got.has(id));
    view.rows.forEach((row, n) => (row.facets = ids.map((id) => got.get(id)!.keys[n])));
    return {
      kind: view.kind,
      columns: view.columns,
      numeric: view.numeric,
      rarity: view.rarity,
      facets: ids.map((id) => ({ id, options: got.get(id)!.options })),
      rows: view.rows,
    };
  }

  /** Names of all entities of some kinds (the search). */
  async names(kinds: readonly KbKind[], lang: string): Promise<KbSearchEntry[]> {
    const tr = await this.translator(lang);
    const out: KbSearchEntry[] = [];
    for (const kind of kinds) {
      const def = KB_REGISTRY[kind];
      for (const r of (await this.recordsOf(kind)).values())
        out.push({ kind, id: def.id(r), name: gameText(def.name(r) as Value, tr) || def.id(r) });
    }
    return out;
  }

  /** Number of entities per kind (the start page). */
  async counts(kinds: readonly KbKind[] = KB_KINDS): Promise<Partial<Record<KbKind, number>>> {
    const out: Partial<Record<KbKind, number>> = {};
    for (const k of kinds) out[k] = (await this.recordsOf(k)).size;
    return out;
  }
}

const plainOf = (r: RichView): string => r.paragraphs.map((p) => p.map((s) => s.text).join("")).join("\n");

export { facetOptionOf, refKey };
