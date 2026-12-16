/**
 * Knowledge base: shared types. No framework code here: the app (components/kb), the tests and
 * `npm run kb:check` use the same types and the same registry (registry.ts).
 */
import type { Value } from "../bindict";
import type { BuffEvaluator } from "../buff-effects";
import type { Translate } from "../data";
import type { GameText, GetTable } from "../weapons";

/** The kinds of entities that have an automatic page. Order: order of the lists and the search. */
export const KB_KINDS = [
  "weapon",
  "mod",
  "armor",
  "set",
  "calibration",
  "ammo",
  "buff",
  "food",
  "hide",
  "deviation",
  "item",
  "unit",
  "enemy",
  "dungeon",
  "attr",
  "formula",
  "param",
] as const;
export type KbKind = (typeof KB_KINDS)[number];

export const isKbKind = (s: string): s is KbKind => (KB_KINDS as readonly string[]).includes(s);

/** A stable reference to an entity: kind and the id of the game data ("weapon:13910401"). */
export interface KbRef {
  kind: KbKind;
  id: string;
}

/** Number format of a value (see format.ts). */
export type KbFormat =
  /** a fraction shown in percent: 0.15 -> "15 %" */
  | "pct"
  /** a number that is already in percent: 15 -> "15 %" */
  | "pct100"
  /** seconds: "10 s" */
  | "s"
  /** metres: "55 m" */
  | "m"
  /** a factor: "×1.25" */
  | "x"
  /** a number with grouping: "1,183" */
  | "number"
  /** an id or a code: no grouping ("13910401") */
  | "id"
  /** plain text (a game text is translated) */
  | "text";

/** Variants of a value: the tier (1–5), the star (1–6) or the level (mods 1–17, buffs). */
export type KbVariantKey = "tier" | "star" | "level";
export type KbVariant = Partial<Record<KbVariantKey, number>>;

/** Where a value or a text comes from: a table (cache key without "data/"), a row and a column. */
export interface KbSource {
  table: string;
  row?: string;
  column?: string;
}

/** What a loader gets: the tables of the data source (cache keys as in lib/data.ts). */
export interface KbLoadContext {
  getTable: GetTable;
  /** Cache keys of the active data version with a prefix (e.g. the deviations' behaviour trees). */
  keys(prefix: string): Promise<string[]>;
  /** One evaluator per data version (shared by the loaders, it caches the logic trees). */
  ev: BuffEvaluator;
}

/**
 * A value of a field: a number (formatted by the field's format), a text, a game text, or a
 * label of the UI ("enum:slot.helmet", "enum:permanent": translated by components/kb/labels.ts).
 */
export type KbFieldValue = number | string | { game: GameText } | null;

export interface KbFieldDef<R> {
  format: KbFormat;
  /** The format of one record, if it differs (e.g. attributes: rates or plain numbers). */
  formatOf?(r: R): KbFormat;
  /** Variants the field depends on (the default of each: KbKindDef.defaults). */
  variants?: KbVariantKey[];
  get(r: R, v: Required<KbVariant>): KbFieldValue;
  source?(r: R, v: Required<KbVariant>): KbSource;
  /**
   * The number that lists and tables sort by when it is not the shown value: the game's order of a
   * label (slots, enemy classes), "permanent" after every duration. Without it: the number itself, or
   * the shown text.
   */
  sort?(r: R, v: Required<KbVariant>): number | null;
}

/** One value of a list filter: a stable key (links keep it), what the list shows, its place among the options. */
export interface KbFacetOption {
  key: string;
  label: KbFieldValue;
  /** Position among the options (the game's order); without it the options are sorted by their label. */
  order?: number;
}

/** The values of a record for a filter: none, one or several (the record matches each of them). */
export type KbFacetGet<R> = (r: R) => KbFacetOption | KbFacetOption[] | null;

/**
 * A filter of the list that is no field (KbKindDef.filters): `get` reads the record; `load` first reads
 * other tables or kinds (once per list) and returns the reader.
 */
export interface KbFacetDef<R> {
  get?: KbFacetGet<R>;
  load?(ctx: KbLoadContext): Promise<KbFacetGet<R>>;
  /** `load` reads other kinds (slow): the page shows the list first and adds this filter when it is read. */
  deferred?: boolean;
}

/** A game text of an entity: a template with "{1}" placeholders and its values. */
export interface KbTextValue {
  text: GameText;
  values: string[];
  /** The placeholders start at "{0}" (deviation texts), not at "{1}". */
  zeroBased?: boolean;
}

export interface KbTextDef<R> {
  variants?: KbVariantKey[];
  get(r: R, v: Required<KbVariant>): KbTextValue | null;
  source?(r: R, v: Required<KbVariant>): KbSource;
}

/** A table of an entity: rows of a variant (e.g. the tiers) with field columns. */
export interface KbTableDef<R> {
  /** The variant of the rows. */
  rows: KbVariantKey;
  /** Field ids of the columns. */
  columns: string[];
  /** The values of the variant (e.g. the tiers that exist). */
  values(r: R): number[];
}

/** A cell of a grid: a value with its format, or a link to an entity (`ref`; `value` is the fallback text). */
export interface KbGridCell {
  value: KbFieldValue;
  format?: KbFormat;
  ref?: KbRef;
  source?: KbSource;
}

/**
 * A list of an entity that is no variant table (the body parts of an enemy, its phases): rows of
 * cells under named columns (the names: components/kb/labels.ts, grid columns).
 */
export interface KbGridDef<R> {
  columns: string[];
  rows(r: R): KbGridCell[][];
}

/** One kind of entity: how its records are loaded and what they show. */
export interface KbKindDef<R> {
  kind: KbKind;
  /** All records of the kind (language independent: names are game texts). */
  load(ctx: KbLoadContext): Promise<R[]>;
  id(r: R): string;
  name(r: R): GameText;
  /** A second line, e.g. the weapon type ("Assault Rifle"); also the filter of the list. */
  type?(r: R): KbFieldValue;
  /** Icon file names, best first. */
  icons?(r: R): string[];
  /** How icons are drawn: weapon pictures need a light frame, mod icons are white silhouettes. */
  iconStyle?: "weapon" | "mod" | "plain";
  /** Rarity number and its scale ("item": 1 fine … 4 legendary; "mod": 1 common … 5 legendary). */
  quality?(r: R): number;
  qualityScale?: "item" | "mod";
  /** Default variants (e.g. the highest tier); a field's variant that is not given takes this. */
  defaults?(r: R): Required<KbVariant>;
  /** Ranges of the variants (shown as "Tier 1–5"). */
  ranges?(r: R): Partial<Record<KbVariantKey, number[]>>;
  fields: Record<string, KbFieldDef<R>>;
  texts?: Record<string, KbTextDef<R>>;
  tables?: Record<string, KbTableDef<R>>;
  /**
   * Reads more data for the page of one entity (tables that the list does not need) and returns the
   * record with it. Used for the entity page and its values, not for lists and links.
   */
  detail?(r: R, ctx: KbLoadContext): Promise<R>;
  /** Lists of the page that are no variant table (`<StatTable table>` shows them too). */
  grids?: Record<string, KbGridDef<R>>;
  /**
   * The filters of the list, in their order: field ids, ids of `filters`, or "rarity" (the rarity of
   * `quality`; added at the end when it is not named). The list shows a filter that has two or more
   * values and at most one value per two records.
   */
  facets?: string[];
  /** Filters that are no field: derived values (has a weak spot), values of other tables or kinds. */
  filters?: Record<string, KbFacetDef<R>>;
  /** Fields of the stat block of the automatic page. */
  main: string[];
  /**
   * Fields of the list columns (each sortable), the most important first: a narrow window shows only
   * the first ones (components/kb/kb-list.tsx).
   */
  list?: string[];
  /** Entities this one refers to (its trait buff, its set …). */
  related?(r: R): KbRef[];
  /** The rows of the game data the entity comes from. */
  sources(r: R): KbSource[];
}

/** Any kind definition (the record type is private to the registry). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyKindDef = KbKindDef<any>;

export type { GameText, Value, Translate };
