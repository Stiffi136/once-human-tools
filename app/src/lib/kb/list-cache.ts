/**
 * Precomputed lists of the knowledge base: the complete list of a kind in one language (rows,
 * columns, filters with their options, the sort values in the cells) as one compact JSON value.
 * A list page then needs neither the tables of its kind nor the game texts: the item list shows
 * 34,000 rows from a file of a few hundred kB instead of the item table and the texts (12 MB).
 *
 * The same function makes them everywhere (KbResolver.fullList): the site build from its snapshot
 * (scripts/kb/site-lists.ts, files next to the snapshot), the browser for the visitor's own data
 * (cached in IndexedDB, lib/kb/source-app.ts). `decodeListView(encodeListView(v))` gives the same
 * view as JSON (tests/kb-list-cache.test.ts), and the page filters and sorts it with lib/kb/list.ts.
 * Pure: no DOM, no Node.
 */
import type { KbFacetView, KbListRow, KbListView, KbShown } from "./resolve";
import type { KbKind, KbSource } from "./types";

/** Version of the encoding; a cached list of another version is made again. */
export const KB_LIST_FORMAT = 1;

/**
 * A number of a cell: a finite number as it is, the others as a text ("NaN", "Infinity",
 * "-Infinity"; JSON has no such numbers).
 */
type Num = number | string;

/** One column: per row an index into `strings` (-1: no cell), and what the cells have beside the text. */
interface EncodedColumn {
  text: number[];
  /** Per row: an index into `strings`, -1 without one. Absent: no cell has one. */
  enumKey?: number[];
  /** Per row: the sort number, null without one. Absent: no cell has one. */
  num?: (Num | null)[];
  /** Per row: an index into `sources`, -1: null, -2: no `source` property. */
  source: number[];
}

export interface EncodedListView {
  format: typeof KB_LIST_FORMAT;
  kind: KbKind;
  columns: string[];
  numeric: boolean[];
  rarity: boolean;
  facets: KbFacetView[];
  /** What every row of the kind has. */
  row: Pick<KbListRow, "kind" | "type" | "iconStyle" | "qualityScale">;
  /** The texts of the cells (each once). */
  strings: string[];
  /** The sources of the cells: [table, row, column] (indexes into `strings`, -1: absent). */
  sources: [number, number, number][];
  /** The icon lists of the rows (each once). */
  icons: string[][];
  /** The option keys of the rows per filter (each list once). */
  keys: string[][];
  rows: {
    id: string[];
    name: string[];
    quality: number[];
    /** Per row: an index into `icons`. */
    icons: number[];
    /** Per filter (`facets`), per row: an index into `keys`. */
    facets: number[][];
    /** Per column. */
    cells: EncodedColumn[];
  };
}

const CELL_KEYS = new Set(["text", "enumKey", "source", "num"]);
const SOURCE_KEYS = new Set(["table", "row", "column"]);

/** An index of each distinct value (by a key), in the order of the first use. */
function interner<T>(keyOf: (v: T) => string) {
  const list: T[] = [];
  const index = new Map<string, number>();
  return {
    list,
    of(v: T): number {
      const k = keyOf(v);
      let i = index.get(k);
      if (i === undefined) {
        index.set(k, (i = list.length));
        list.push(v);
      }
      return i;
    },
  };
}

const numOut = (n: number): Num => (Number.isFinite(n) ? n : String(n));
const numIn = (n: Num): number => (typeof n === "number" ? n : Number(n));

/** The list as a compact plain value (JSON). Throws for a row or cell with fields it does not know. */
export function encodeListView(view: KbListView): EncodedListView {
  if (view.pending?.length) throw new Error(`kb list ${view.kind}: filters still to be read (${view.pending.join(", ")})`);
  const strings = interner<string>((s) => s);
  const sources = interner<[number, number, number]>((s) => s.join(","));
  const icons = interner<string[]>((a) => JSON.stringify(a));
  const keys = interner<string[]>((a) => JSON.stringify(a));
  const first = view.rows[0];
  const row: EncodedListView["row"] = first
    ? { kind: first.kind, type: first.type, iconStyle: first.iconStyle, qualityScale: first.qualityScale }
    : { kind: view.kind, type: null, iconStyle: "plain", qualityScale: null };
  const cells: EncodedColumn[] = view.columns.map(() => ({ text: [], source: [] }));
  const rows: EncodedListView["rows"] = { id: [], name: [], quality: [], icons: [], facets: view.facets.map(() => []), cells };
  view.rows.forEach((r, n) => {
    if (r.kind !== row.kind || r.type !== row.type || r.iconStyle !== row.iconStyle || r.qualityScale !== row.qualityScale)
      throw new Error(`kb list ${view.kind}: row ${r.id} differs from the others in kind, type, icon style or rarity scale`);
    rows.id.push(r.id);
    rows.name.push(r.name);
    rows.quality.push(r.quality);
    rows.icons.push(icons.of(r.icons));
    if (r.facets.length !== view.facets.length) throw new Error(`kb list ${view.kind}: row ${r.id} has ${r.facets.length} filters`);
    r.facets.forEach((k, i) => rows.facets[i].push(keys.of(k)));
    const rc = r.cells;
    cells.forEach((col, i) => {
      const c: KbShown | null = rc[i] ?? null;
      // enumKey and num: the array of a column is made at its first value (the rows before: none)
      const enumKey = c?.enumKey;
      if (enumKey !== undefined) (col.enumKey ??= new Array<number>(n).fill(-1)).push(strings.of(enumKey));
      else col.enumKey?.push(-1);
      const num = c?.num;
      if (num !== undefined) (col.num ??= new Array<Num | null>(n).fill(null)).push(numOut(num));
      else col.num?.push(null);
      if (!c) {
        col.text.push(-1);
        col.source.push(-2);
        return;
      }
      for (const k of Object.keys(c))
        if (!CELL_KEYS.has(k) && (c as unknown as Record<string, unknown>)[k] !== undefined)
          throw new Error(`kb list ${view.kind}: a cell with the field ${k}`);
      col.text.push(strings.of(c.text));
      if (c.source === undefined) col.source.push(-2);
      else if (c.source === null) col.source.push(-1);
      else {
        const s: KbSource = c.source;
        for (const k of Object.keys(s))
          if (!SOURCE_KEYS.has(k) && (s as unknown as Record<string, unknown>)[k] !== undefined)
            throw new Error(`kb list ${view.kind}: a source with the field ${k}`);
        const opt = (v: string | undefined) => (v === undefined ? -1 : strings.of(v));
        col.source.push(sources.of([strings.of(s.table), opt(s.row), opt(s.column)]));
      }
    });
  });
  return {
    format: KB_LIST_FORMAT,
    kind: view.kind,
    columns: [...view.columns],
    numeric: [...view.numeric],
    rarity: view.rarity,
    facets: view.facets,
    row,
    strings: strings.list,
    sources: sources.list,
    icons: icons.list,
    keys: keys.list,
    rows,
  };
}

const ROW = Symbol("row");
const CELLS = Symbol("cells");

/**
 * The list view of an encoded list. The rows make their cells when they are read (a page shows 100
 * of 34,000 rows; sorting by a column reads that column), as the rows of KbResolver.list do.
 */
export function decodeListView(e: EncodedListView): KbListView {
  if (e.format !== KB_LIST_FORMAT) throw new Error(`kb list ${e.kind}: format ${String(e.format)}, ${KB_LIST_FORMAT} expected`);
  const { strings, rows: R } = e;
  const sources: KbSource[] = e.sources.map(([t, r, c]) => {
    const s: KbSource = { table: strings[t] };
    if (r >= 0) s.row = strings[r];
    if (c >= 0) s.column = strings[c];
    return s;
  });
  const cellOf = (col: EncodedColumn, n: number): KbShown | null => {
    const t = col.text[n];
    if (t < 0) return null;
    const c: KbShown = { text: strings[t] };
    const k = col.enumKey?.[n] ?? -1;
    if (k >= 0) c.enumKey = strings[k];
    const s = col.source[n];
    if (s !== -2) c.source = s === -1 ? null : { ...sources[s] };
    const num = col.num?.[n];
    if (num !== undefined && num !== null) c.num = numIn(num);
    return c;
  };
  class Row implements KbListRow {
    declare readonly kind: KbListRow["kind"];
    declare readonly type: KbListRow["type"];
    declare readonly iconStyle: KbListRow["iconStyle"];
    declare readonly qualityScale: KbListRow["qualityScale"];
    private readonly [ROW]: number;
    private [CELLS]?: (KbShown | null)[];
    constructor(
      readonly id: string,
      readonly name: string,
      readonly quality: number,
      readonly icons: string[],
      public facets: string[][],
      n: number,
    ) {
      this[ROW] = n;
    }
    get cells(): (KbShown | null)[] {
      return (this[CELLS] ??= R.cells.map((col) => cellOf(col, this[ROW])));
    }
    toJSON(): KbListRow {
      const { kind, id, name, type, icons, iconStyle, quality, qualityScale, cells, facets } = this;
      return { kind, id, name, type, icons, iconStyle, quality, qualityScale, cells, facets };
    }
  }
  Object.assign(Row.prototype, e.row);
  const rows: KbListRow[] = R.id.map(
    (id, n) => new Row(id, R.name[n], R.quality[n], e.icons[R.icons[n]], R.facets.map((f) => e.keys[f[n]]), n),
  );
  return { kind: e.kind, columns: e.columns, numeric: e.numeric, rarity: e.rarity, facets: e.facets, rows };
}
