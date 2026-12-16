/**
 * Knowledge base lists: sorting, filters, pages and the state of a list in the query of its address
 * (`?q=kukri&type=t1x2y3,t4z5&rarity=4&sort=attack&dir=desc&page=2`). Pure functions on the plain
 * data of `KbResolver.list`; the list component (components/kb/kb-list.tsx), the sortable tables of
 * the entity pages and the tests use them.
 */
import type { KbFacetView, KbListRow, KbListView, KbShown } from "./resolve";

/** Rows of a list page. */
export const KB_PAGE_SIZE = 100;

export type KbSortDir = "asc" | "desc";

/** What a visitor set on a list. */
export interface KbListState {
  /** Search text: every word must be in the name or the id. */
  q: string;
  /** "name", "rarity", "id" or a column of the list (a field id). */
  sort: string;
  dir: KbSortDir;
  /** Chosen option keys per filter id. Several keys of one filter: any of them; several filters: all. */
  filters: Record<string, string[]>;
  /** Page number, from 1. */
  page: number;
}

/** Query keys that are no filter (a filter id must not be one of them). */
export const KB_LIST_PARAMS = ["id", "q", "sort", "dir", "page"] as const;

export const defaultListState = (): KbListState => ({ q: "", sort: "name", dir: "asc", filters: {}, page: 1 });

/** The keys a list can sort by: the name, the rarity (kinds with one), the columns, the id. */
export const sortKeysOf = (view: Pick<KbListView, "columns" | "rarity">): string[] => [
  "name",
  ...(view.rarity ? ["rarity"] : []),
  ...view.columns,
  "id",
];

/** The direction of the first click on a column: numbers from the highest, texts from A. */
export const firstDir = (view: Pick<KbListView, "columns" | "numeric">, key: string): KbSortDir =>
  key === "rarity" || view.numeric[view.columns.indexOf(key)] ? "desc" : "asc";

// ---------------------------------------------------------------- sorting

/** A value to sort by: a number, a text, or nothing (always last). */
export type KbSortValue = number | string | null;

/** The translated text of a shown value (UI labels: `KbLabels.shown`). */
export type KbShownText = (s: KbShown) => string;

/** The sort value of a cell: its number (KbShown.num), else its text. */
export function cellSortValue(c: KbShown | null | undefined, text?: KbShownText): KbSortValue {
  if (!c) return null;
  if (typeof c.num === "number" && !Number.isNaN(c.num)) return c.num;
  const s = text ? text(c) : c.text;
  return s === "" ? null : s;
}

/** An id as a number when it is one ("13910401"), else as text ("crit_rate"). */
const idValue = (id: string): KbSortValue => (/^-?\d+(\.\d+)?$/.test(id) ? Number(id) : id);

/**
 * Compares sort values in ascending order: numbers by size, texts by the collator (digits as numbers:
 * "Tier 2" before "Tier 10"), a number before a text.
 */
export function compareSortValues(a: number | string, b: number | string, collator: Intl.Collator): number {
  if (typeof a === "number") return typeof b === "number" ? a - b : -1;
  return typeof b === "number" ? 1 : collator.compare(a, b);
}

export const sortCollator = (lang: string): Intl.Collator => new Intl.Collator(lang, { numeric: true, sensitivity: "base" });

/**
 * Sorts items by one value each, as a new array. Items without a value are last in both directions;
 * equal items keep their order (also in descending order).
 */
export function sortByValue<T>(items: readonly T[], value: (item: T) => KbSortValue, dir: KbSortDir, lang: string): T[] {
  const collator = sortCollator(lang);
  const keyed = items.map((item, i) => ({ item, i, v: value(item) }));
  // texts: rank the distinct texts once (a list has few distinct types but many rows)
  const texts = [...new Set(keyed.map((k) => k.v).filter((v): v is string => typeof v === "string"))].sort((a, b) =>
    collator.compare(a, b),
  );
  const rank = new Map(texts.map((s, i) => [s, i]));
  const sign = dir === "desc" ? -1 : 1;
  keyed.sort((a, b) => {
    if (a.v === null || b.v === null) return a.v === b.v ? a.i - b.i : a.v === null ? 1 : -1;
    let c: number;
    if (typeof a.v === "number") c = typeof b.v === "number" ? a.v - b.v : -1;
    else c = typeof b.v === "number" ? 1 : rank.get(a.v)! - rank.get(b.v)!;
    return c ? sign * c : a.i - b.i;
  });
  return keyed.map((k) => k.item);
}

/** The value of a row for a sort key (see sortKeysOf). */
export function rowSortValue(view: Pick<KbListView, "columns">, row: KbListRow, key: string, text?: KbShownText): KbSortValue {
  if (key === "name") return row.name;
  if (key === "id") return idValue(row.id);
  if (key === "rarity") return row.qualityScale ? row.quality : null;
  const i = view.columns.indexOf(key);
  return i < 0 ? null : cellSortValue(row.cells[i], text);
}

/**
 * The rows in the wanted order (a new array). The rows of a view are in the order of their names
 * (KbResolver.list), so the name needs no comparison; equal values keep that order.
 */
export function sortRows(
  view: Pick<KbListView, "columns">,
  rows: readonly KbListRow[],
  sort: string,
  dir: KbSortDir,
  lang: string,
  text?: KbShownText,
): KbListRow[] {
  if (sort === "name") return dir === "desc" ? [...rows].reverse() : [...rows];
  return sortByValue(rows, (r) => rowSortValue(view, r, sort, text), dir, lang);
}

// ---------------------------------------------------------------- filters

const words = (q: string): string[] => q.toLowerCase().split(/\s+/).filter(Boolean);

/** Every word of the search is in the name or the id (case-insensitive). */
export function matchesSearch(row: Pick<KbListRow, "name" | "id">, q: string | string[]): boolean {
  const ws = typeof q === "string" ? words(q) : q;
  if (!ws.length) return true;
  const name = row.name.toLowerCase();
  const id = row.id.toLowerCase();
  return ws.every((w) => name.includes(w) || id.includes(w));
}

/** The row has one of the chosen options of the filter at position `i` (nothing chosen: every row). */
const matchesFacet = (row: KbListRow, i: number, chosen: string[] | undefined): boolean =>
  !chosen?.length || row.facets[i].some((k) => chosen.includes(k));

/**
 * The rows that match the search and the filters. `skip`: a filter id that is not applied (for the
 * counts of its own options).
 */
export function filterRows(view: Pick<KbListView, "facets" | "rows">, state: Pick<KbListState, "q" | "filters">, skip?: string): KbListRow[] {
  const ws = words(state.q);
  const active = view.facets
    .map((f, i) => ({ i, chosen: f.id === skip ? undefined : state.filters[f.id] }))
    .filter((x) => x.chosen?.length);
  if (!ws.length && !active.length) return view.rows;
  return view.rows.filter((r) => matchesSearch(r, ws) && active.every((x) => matchesFacet(r, x.i, x.chosen)));
}

/**
 * Per filter and option: the rows that would match with this option (the search and the other filters
 * applied, the filter's own choice not): the number next to an option.
 */
export function facetCounts(view: Pick<KbListView, "facets" | "rows">, state: Pick<KbListState, "q" | "filters">): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  const others = (id: string) => view.facets.some((f) => f.id !== id && state.filters[f.id]?.length);
  // nothing narrows the list: the counts of the view
  if (!state.q.trim() && !view.facets.some((f) => state.filters[f.id]?.length)) {
    for (const f of view.facets) out[f.id] = Object.fromEntries(f.options.map((o) => [o.key, o.count]));
    return out;
  }
  // the rows of a filter without a choice of the other filters are the same for all of them
  let shared: KbListRow[] | null = null;
  view.facets.forEach((f, i) => {
    const rows = others(f.id) ? filterRows(view, state, f.id) : (shared ??= filterRows(view, { q: state.q, filters: {} }));
    const counts: Record<string, number> = {};
    for (const o of f.options) counts[o.key] = 0;
    for (const r of rows) for (const k of r.facets[i]) counts[k] = (counts[k] ?? 0) + 1;
    out[f.id] = counts;
  });
  return out;
}

/** The options of a filter in their order: by `order` (the game's order), then by the shown text. */
export function sortedOptions(facet: KbFacetView, lang: string, text?: KbShownText): KbFacetView["options"] {
  const collator = sortCollator(lang);
  const label = (o: KbFacetView["options"][number]) => (text ? text(o.label) : o.label.text);
  return [...facet.options].sort(
    (a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || collator.compare(label(a), label(b)) || a.key.localeCompare(b.key),
  );
}

/** Something is set that narrows the list (the search or a filter). */
export const isFiltered = (state: Pick<KbListState, "q" | "filters">): boolean =>
  state.q.trim() !== "" || Object.values(state.filters).some((v) => v.length > 0);

/** The state with an option of a filter switched on or off (back on page 1). */
export function toggleFilter(state: KbListState, facet: string, key: string): KbListState {
  const have = state.filters[facet] ?? [];
  const next = have.includes(key) ? have.filter((k) => k !== key) : [...have, key];
  const filters = { ...state.filters };
  if (next.length) filters[facet] = next;
  else delete filters[facet];
  return { ...state, filters, page: 1 };
}

/** The state after a click on a column head: a new column in its first direction, the same column turned. */
export function toggleSort(view: Pick<KbListView, "columns" | "numeric">, state: KbListState, key: string): KbListState {
  const dir: KbSortDir = state.sort === key ? (state.dir === "asc" ? "desc" : "asc") : firstDir(view, key);
  return { ...state, sort: key, dir, page: 1 };
}

// ---------------------------------------------------------------- pages

export const pageCount = (total: number, size = KB_PAGE_SIZE): number => Math.max(1, Math.ceil(total / size));

/** The rows of a page (a page past the end gives the last one). */
export function pageRows<T>(rows: readonly T[], page: number, size = KB_PAGE_SIZE): T[] {
  const p = Math.min(Math.max(1, page), pageCount(rows.length, size));
  return rows.slice((p - 1) * size, p * size);
}

/** The page numbers of a pager: the first, the last, the ones around the current page; 0 marks a gap. */
export function pagerItems(page: number, pages: number, around = 1): number[] {
  const want = new Set<number>([1, pages]);
  for (let p = page - around; p <= page + around; p++) if (p >= 1 && p <= pages) want.add(p);
  // a gap of one page is the page itself
  for (const p of [...want]) {
    if (want.has(p + 2) && !want.has(p + 1)) want.add(p + 1);
  }
  const out: number[] = [];
  let last = 0;
  for (const p of [...want].sort((a, b) => a - b)) {
    if (p - last > 1) out.push(0);
    out.push(p);
    last = p;
  }
  return out;
}

// ---------------------------------------------------------------- the state in the address

/**
 * Reads the state of a list from the query of its address. What the list does not have (a sort key,
 * a filter, an option) is left out, so an old link still opens the list.
 */
export function parseListQuery(search: string | URLSearchParams, view: Pick<KbListView, "columns" | "numeric" | "rarity" | "facets">): KbListState {
  const p = typeof search === "string" ? new URLSearchParams(search) : search;
  const st = defaultListState();
  st.q = (p.get("q") ?? "").trim();
  const sort = p.get("sort") ?? "";
  if (sortKeysOf(view).includes(sort)) {
    st.sort = sort;
    const dir = p.get("dir");
    st.dir = dir === "asc" || dir === "desc" ? dir : firstDir(view, sort);
  } else if (p.get("dir") === "desc") st.dir = "desc";
  for (const f of view.facets) {
    const have = new Set(f.options.map((o) => o.key));
    const chosen = p
      .getAll(f.id)
      .flatMap((v) => v.split(","))
      .filter((k, i, all) => have.has(k) && all.indexOf(k) === i);
    if (chosen.length) st.filters[f.id] = chosen;
  }
  const page = Number(p.get("page"));
  if (Number.isInteger(page) && page > 1) st.page = page;
  return st;
}

const enc = (s: string): string => encodeURIComponent(s).replace(/%2C/gi, ",");

/**
 * The query of a list state ("" or "?…"): the search, the filters in the order of the view, the
 * sorting (not the default: by name, ascending), the page (not the first). `keep`: other parameters
 * of the address that stay (not the ones of the list).
 */
export function listQuery(state: KbListState, view: Pick<KbListView, "facets">, keep?: URLSearchParams): string {
  const parts: string[] = [];
  if (keep) {
    const mine = new Set<string>([...KB_LIST_PARAMS, ...view.facets.map((f) => f.id)]);
    keep.forEach((v, k) => {
      if (!mine.has(k)) parts.push(`${enc(k)}=${enc(v)}`);
    });
  }
  if (state.q.trim()) parts.push(`q=${enc(state.q.trim())}`);
  for (const f of view.facets) {
    const chosen = state.filters[f.id];
    if (chosen?.length) parts.push(`${enc(f.id)}=${chosen.map(enc).join(",")}`);
  }
  if (state.sort !== "name" || state.dir !== "asc") parts.push(`sort=${enc(state.sort)}`, `dir=${state.dir}`);
  if (state.page > 1) parts.push(`page=${state.page}`);
  return parts.length ? `?${parts.join("&")}` : "";
}
