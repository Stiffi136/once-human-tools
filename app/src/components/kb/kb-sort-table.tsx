import { component$, useSignal } from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";
import {
  LuArrowDown,
  LuArrowUp,
  LuChevronsUpDown,
} from "@qwikest/icons/lucide";
import { inlineTranslate, useSpeakLocale } from "qwik-speak";
import { sortByValue, type KbSortDir } from "../../lib/kb/list";
import { DATA_REF_CLASS } from "../common/semantic-colors";

/** A table needs this many rows before its columns can be sorted. */
export const SORT_MIN_ROWS = 3;

/** The mark of a column head: the direction of the sorting, or "can be sorted" (inline component). */
export const SortMark = (props: { dir: KbSortDir | null }) =>
  props.dir === "asc" ? (
    <LuArrowUp class="text-primary size-3.5 shrink-0" />
  ) : props.dir === "desc" ? (
    <LuArrowDown class="text-primary size-3.5 shrink-0" />
  ) : (
    <LuChevronsUpDown class="size-3.5 shrink-0 opacity-40 group-hover:opacity-100" />
  );

/** `aria-sort` of a column head. */
export const ariaSort = (dir: KbSortDir | null) =>
  dir === "asc" ? "ascending" : dir === "desc" ? "descending" : "none";

/** The button of a column head that sorts (the classes; `right`: a column of numbers). */
export const sortButtonClass = (active: boolean, right: boolean) =>
  cn(
    "group hover:text-foreground focus-visible:ring-ring inline-flex items-center gap-1 rounded-sm font-medium focus-visible:ring-1 focus-visible:outline-hidden",
    right && "flex-row-reverse",
    active && "text-foreground",
  );

export interface KbSortColumn {
  label: string;
  /** A column of numbers: right-aligned, the first click sorts from the highest. */
  numeric?: boolean;
  /** Left-aligned also with numbers (the first column of a list: the grade, the players). */
  left?: boolean;
}

/** A cell as plain data: the shown text, the number to sort by, and how it looks. */
export interface KbSortCell {
  text: string;
  /** The number to sort by (else the text). */
  num?: number | null;
  /** The source of a value from the game data (tooltip). */
  title?: string;
  /** A value from the game data (turquoise; needs `title`, see the colour rules of the guide). */
  data?: boolean;
  muted?: boolean;
  /** `title` explains the text (the identifier behind a readable name): a dotted underline. */
  hint?: boolean;
  /** A link to another page, and its mark for the tests (`data-kb-grid-link`). */
  href?: string;
  link?: string;
}

export interface KbSortTableProps {
  /** `data-kb-table` (a table of a variant) or `data-kb-grid` (a list of an entity). */
  marker: "table" | "grid";
  id: string;
  caption?: string;
  columns: KbSortColumn[];
  rows: KbSortCell[][];
}

/**
 * A table of an entity page (tiers, stars, HP by level, body parts …). A click on a column head
 * sorts by it: first click numbers from the highest and texts from A, second click the other way,
 * third click the order of the game data again. Tables with fewer than three rows are not sortable.
 */
export const KbSortTable = component$<KbSortTableProps>((props) => {
  const t = inlineTranslate();
  const locale = useSpeakLocale();
  const sort = useSignal<{ col: number; dir: KbSortDir } | null>(null);
  const sortable = props.rows.length >= SORT_MIN_ROWS;
  const s = sort.value;
  const rows =
    s && sortable
      ? sortByValue(
          props.rows,
          (r) => {
            const c = r[s.col];
            return !c || c.text === "—" ? null : (c.num ?? c.text);
          },
          s.dir,
          locale.lang,
        )
      : props.rows;
  const sortTitle = t("kb.sort.by@@Sort by this column");
  return (
    <div
      class="overflow-hidden rounded-md border"
      data-kb-table={props.marker === "table" ? props.id : undefined}
      data-kb-grid={props.marker === "grid" ? props.id : undefined}
      data-kb-sort={s ? `${s.col}:${s.dir}` : undefined}
    >
      <table class="w-full text-sm">
        {props.caption && (
          <caption class="bg-muted/40 border-b px-3 py-1.5 text-left text-xs font-semibold">
            {props.caption}
          </caption>
        )}
        <thead class="text-muted-foreground bg-muted/20 text-xs">
          <tr>
            {props.columns.map((c, i) => {
              const dir = s?.col === i ? s.dir : null;
              const numeric = !!c.numeric;
              const right = numeric && !c.left;
              return (
                <th
                  key={i}
                  scope="col"
                  class={cn(
                    "px-3 py-1.5 align-bottom font-medium",
                    right ? "text-right" : "text-left",
                  )}
                  aria-sort={sortable ? ariaSort(dir) : undefined}
                >
                  {sortable ? (
                    <button
                      type="button"
                      class={sortButtonClass(!!dir, right)}
                      title={sortTitle}
                      data-kb-sort-col={i}
                      onClick$={() => {
                        const cur = sort.value;
                        const first: KbSortDir = numeric ? "desc" : "asc";
                        if (cur?.col !== i) sort.value = { col: i, dir: first };
                        else if (cur.dir === first)
                          sort.value = {
                            col: i,
                            dir: first === "asc" ? "desc" : "asc",
                          };
                        else sort.value = null;
                      }}
                    >
                      {c.label}
                      <SortMark dir={dir} />
                    </button>
                  ) : (
                    c.label
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, r) => (
            <tr
              key={row.map((c) => c.text).join("|") + r}
              class="hover:bg-accent/40 border-t transition-colors"
            >
              {row.map((c, i) => (
                <td
                  key={i}
                  class={cn(
                    "px-3 py-1.5",
                    props.columns[i]?.numeric && !props.columns[i]?.left
                      ? "text-right tabular-nums"
                      : "text-left",
                    c.data && DATA_REF_CLASS,
                    c.muted && "text-muted-foreground",
                    c.text === "—" && "opacity-60",
                  )}
                  title={c.title}
                >
                  {c.href ? (
                    <a
                      href={c.href}
                      class="text-primary hover:underline"
                      data-kb-grid-link={c.link}
                    >
                      {c.text}
                    </a>
                  ) : c.hint ? (
                    <span
                      class="cursor-help underline decoration-zinc-600 decoration-dotted underline-offset-4"
                      data-kb-hint={c.title}
                    >
                      {c.text}
                    </span>
                  ) : (
                    c.text
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
});
