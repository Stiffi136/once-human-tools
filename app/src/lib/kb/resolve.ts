/**
 * Knowledge base resolver: values, game texts, entity pages, lists and the search index from a
 * data source and the registry, as plain data (serializable, already in the page language).
 * One resolver per data version; it keeps the loaded records.
 */
import { BuffEvaluator } from "../buff-effects";
import { gameText, localize, type Translate } from "../data";
import { loadKeywords } from "../keywords";
import { richLookup, richView, type RichLookup, type RichView } from "../../components/calculator/rich-view";
import type { Value } from "../bindict";
import { formatNumber, refKey } from "./format";
import { KB_REGISTRY } from "./registry";
import type { KbDataSource, KbSourceInfo } from "./source";
import {
  KB_KINDS,
  type AnyKindDef,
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
  | { state: "ok"; rich: RichView; plain: string; source: KbSource | null }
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

export interface KbListRow extends KbEntitySummary {
  cells: (KbShown | null)[];
  /** Values of the facets of the kind (filters of the list). */
  facets: (KbShown | null)[];
}

export interface KbListView {
  kind: KbKind;
  columns: string[];
  /** Fields the list can filter by besides the type (KbKindDef.facets). */
  facets: string[];
  rows: KbListRow[];
}

export interface KbSearchEntry {
  kind: KbKind;
  id: string;
  name: string;
}

const NO_VARIANT: Required<KbVariant> = { tier: 1, star: 1, level: 1 };

/** Placeholders "{0}" … -> "{1}" … (deviation texts count from 0). */
const shiftPlaceholders = (s: string): string => s.replace(/\{(\d+)\}/g, (_, i: string) => `{${Number(i) + 1}}`);

export class KbResolver {
  private readonly ctx: KbLoadContext;
  private readonly records = new Map<KbKind, Promise<Map<string, unknown>>>();
  private readonly translators = new Map<string, Promise<Translate | null>>();
  private readonly lookups = new Map<string, Promise<RichLookup>>();
  private keywords: ReturnType<typeof loadKeywords> | null = null;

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

  async record(ref: KbRef): Promise<unknown | null> {
    return (await this.recordsOf(ref.kind)).get(ref.id) ?? null;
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
    const d = def.defaults?.(r) ?? NO_VARIANT;
    return { tier: given.tier ?? d.tier, star: given.star ?? d.star, level: given.level ?? d.level };
  }

  private shown(v: KbFieldValue, format: KbFormat, lang: string, tr: Translate | null): KbShown | null {
    if (v === null || v === undefined) return null;
    if (typeof v === "number") return { text: formatNumber(v, format, lang) };
    if (typeof v === "string") return v.startsWith("enum:") ? { text: v.slice(5), enumKey: v.slice(5) } : { text: v };
    const t = gameText(v.game as Value, tr);
    return t ? { text: t } : null;
  }

  /** A shown value with the source of its field (as `value` gives it). */
  private withSource(s: KbShown | null, def: AnyKindDef, f: AnyKindDef["fields"][string], r: unknown, at: Required<KbVariant>): KbShown | null {
    return s && { ...s, source: f.source?.(r, at) ?? def.sources(r)[0] ?? null };
  }

  /** The value of a field: `format` overrides the field's format. */
  async value(ref: KbRef, field: string, given: KbVariant, lang: string, format?: KbFormat): Promise<KbValueView> {
    const def = KB_REGISTRY[ref.kind];
    const f = def.fields[field];
    if (!f) return { state: "unknown-field", field };
    const [r, tr] = await Promise.all([this.record(ref), this.translator(lang)]);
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
    if (s === key || !s) return { state: "missing-entity" };
    const rich = await this.rich({ text: s, values: [] }, lang);
    return { state: "ok", rich, plain: plainOf(rich), source: { table: `translate_data_${lang}`, row: key } };
  }

  private async rich(t: KbTextValue, lang: string): Promise<RichView> {
    const [tr, lookup] = await Promise.all([this.translator(lang), this.lookup(lang)]);
    let raw = String(localize(t.text as Value, tr));
    if (t.zeroBased) raw = shiftPlaceholders(raw);
    return richView(lookup, raw, t.values, tr);
  }

  // ---- entities

  private summaryOf(def: AnyKindDef, r: unknown, lang: string, tr: Translate | null): KbEntitySummary {
    return {
      kind: def.kind,
      id: def.id(r),
      name: gameText(def.name(r) as Value, tr) || def.id(r),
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
    const [r, tr] = await Promise.all([this.record(ref), this.translator(lang)]);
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

  /** The list of a kind with the list columns of the registry, sorted by name. */
  async list(kind: KbKind, lang: string): Promise<KbListView> {
    const def = KB_REGISTRY[kind];
    const [records, tr] = await Promise.all([this.recordsOf(kind), this.translator(lang)]);
    const columns = def.list ?? [];
    const facets = def.facets ?? [];
    const rows: KbListRow[] = [];
    for (const r of records.values()) {
      const v = this.variantOf(def, r, {});
      const cell = (c: string) => {
        const f = def.fields[c];
        return f ? this.withSource(this.shown(f.get(r, v), f.formatOf?.(r) ?? f.format, lang, tr), def, f, r, v) : null;
      };
      rows.push({ ...this.summaryOf(def, r, lang, tr), cells: columns.map(cell), facets: facets.map(cell) });
    }
    rows.sort((a, b) => a.name.localeCompare(b.name, lang) || a.id.localeCompare(b.id));
    return { kind, columns, facets, rows };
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

export { refKey };
