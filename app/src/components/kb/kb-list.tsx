import {
  $,
  component$,
  useOnDocument,
  useSignal,
  useVisibleTask$,
  type NoSerialize,
  noSerialize,
} from "@builder.io/qwik";
import { Link, useLocation } from "@builder.io/qwik-city";
import { cn } from "@qwik-ui/utils";
import {
  LuCheck,
  LuChevronDown,
  LuChevronLeft,
  LuChevronRight,
  LuDatabase,
  LuFileText,
  LuFilterX,
  LuSearch,
  LuSearchX,
  LuX,
} from "@qwikest/icons/lucide";
import { inlineTranslate, useSpeakLocale } from "qwik-speak";
import { docsOf } from "../../content/kb";
import {
  KB_PAGE_SIZE,
  defaultListState,
  facetCounts,
  filterRows,
  firstDir,
  isFiltered,
  listQuery,
  pageCount,
  pageRows,
  pagerItems,
  parseListQuery,
  sortRows,
  sortedOptions,
  toggleFilter,
  type KbListState,
  type KbSortDir,
} from "../../lib/kb/list";
import type { KbListView, KbShown } from "../../lib/kb/resolve";
import { isKbKind, type KbKind } from "../../lib/kb/types";
import { gameLang } from "../../speak-config";
import { chipClass } from "../common/picker-dialog";
import { ITEM_QUALITY, qualityOf } from "../common/quality";
import { DATA_REF_CLASS } from "../common/semantic-colors";
import { sourceText } from "./kb-value";
import { Skeleton } from "../ui";
import { kbResolver } from "./kb-client";
import { KbIcon, qualityText } from "./kb-icon";
import { KbPageTitle } from "./kb-layouts";
import { kbLabels } from "./labels";
import { KbLink } from "./kb-link";
import { SortMark, ariaSort, sortButtonClass } from "./kb-sort-table";
import { browserQuery, kbDocPath, kbEntityPath } from "./paths";

/** A filter with at most this many options shows them as chips; a longer one opens a list. */
const CHIP_OPTIONS = 7;
/** A list of options with more entries than this has its own search field. */
const OPTION_SEARCH = 12;

/**
 * The columns of the registry are in the order of their importance: a window below 1280 px shows the
 * first three, below 1536 px the first five, a wider one all.
 */
const columnClass = (i: number): string =>
  i >= 5 ? "max-2xl:hidden" : i >= 3 ? "max-xl:hidden" : "";

/** A filter that is read after the list (KbFacetDef.deferred) starts this long after the rows are there. */
const LATE_FILTER_MS = 300;

const fieldClass =
  "border-input bg-background h-8 rounded-md border px-2.5 text-sm focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-hidden";

/** A value from the game data in a list cell: a number with its source (turquoise, see the guide). */
const isDataValue = (c: KbShown | null): boolean =>
  !!c?.source && !c.enumKey && /\d/.test(c.text);

/**
 * The list of a kind from the game data: search (name or id), the filters of the kind, sortable
 * columns and pages. The search, the filters, the sorting and the page are in the query of the
 * address (`?type=…&sort=attack&dir=desc`), so a link or a reload shows the same list.
 */
export const KbList = component$<{ kind: string }>((props) => {
  const t = inlineTranslate();
  const L = kbLabels();
  const locale = useSpeakLocale();
  const loc = useLocation();
  const data = useSignal<NoSerialize<KbListView>>();
  const status = useSignal<"loading" | "ok" | "no-data" | "error">("loading");
  /** What the visitor set (lib/kb/list.ts); read from the address when the data is there. */
  const st = useSignal<KbListState>(defaultListState());
  /** The filter whose list of options is open ("": none) and the search in it. */
  const openFacet = useSignal("");
  const optionSearch = useSignal("");

  // eslint-disable-next-line qwik/no-use-visible-task -- the game data is in IndexedDB: browser only
  useVisibleTask$(
    async ({ track }) => {
      const kind = track(() => props.kind);
      const url = track(() => loc.url);
      if (!isKbKind(kind)) {
        status.value = "error";
        return;
      }
      if (!data.value) status.value = "loading";
      const r = await kbResolver();
      if (!r) {
        status.value = "no-data";
        return;
      }
      const lang = gameLang(locale.lang);
      const query = browserQuery(url);
      let view =
        data.value?.kind === kind
          ? data.value
          : await r.list(kind, lang, { defer: true });
      data.value = noSerialize(view);
      st.value = parseListQuery(query, view);
      status.value = "ok";
      // a filter that reads other kinds comes after the list: its choice of the address applies then
      // (what the visitor did in between stays)
      if (view.pending?.length) {
        const late = view.pending;
        // the loaders of the filter must not hold back the rows and their icons: wait until the
        // table is on the page, then a moment (the icons load), then for an idle moment
        for (let i = 0; i < 40; i++) {
          if (document.querySelector("[data-kb-list-table]")) break;
          await new Promise((next) => setTimeout(next, 25));
        }
        await new Promise((next) => setTimeout(next, LATE_FILTER_MS));
        await new Promise<void>((done) =>
          typeof requestIdleCallback === "function"
            ? requestIdleCallback(() => done(), { timeout: 1000 })
            : setTimeout(done, 50),
        );
        view = await r.listPending(view, lang);
        if (data.value?.kind !== kind) return;
        const filters = { ...st.value.filters };
        const asked = parseListQuery(query, view).filters;
        for (const id of late) if (asked[id]) filters[id] = asked[id];
        data.value = noSerialize(view);
        st.value = { ...st.value, filters };
      }
    },
    { strategy: "document-ready" },
  );

  // the state goes into the address (no new history entry), shortly after the last change
  // eslint-disable-next-line qwik/no-use-visible-task -- writes window.history
  useVisibleTask$(({ track, cleanup }) => {
    const state = track(() => st.value);
    const ok = track(() => status.value) === "ok";
    const view = data.value;
    const path = loc.url.pathname;
    if (!ok || !view) return;
    const timer = setTimeout(() => {
      const w = window.location;
      // not while Qwik City still shows the address of another page
      if (w.pathname !== path) return;
      const next =
        w.pathname +
        listQuery(state, view, new URLSearchParams(w.search)) +
        w.hash;
      if (next !== w.pathname + w.search + w.hash)
        history.replaceState(history.state, "", next);
    }, 150);
    cleanup(() => clearTimeout(timer));
  });

  // a click outside an open list of options, or Escape, closes it
  useOnDocument(
    "click",
    $((e) => {
      if (!openFacet.value) return;
      const el = e.target as Element | null;
      if (!el?.closest?.("[data-kb-facet-menu]")) openFacet.value = "";
    }),
  );
  useOnDocument(
    "keydown",
    $((e) => {
      if ((e as KeyboardEvent).key === "Escape") openFacet.value = "";
    }),
  );

  const onSearch = $((_: Event, el: HTMLInputElement) => {
    st.value = { ...st.value, q: el.value, page: 1 };
  });
  const toggle = $((facet: string, key: string) => {
    st.value = toggleFilter(st.value, facet, key);
  });
  const clearFacet = $((facet: string) => {
    const filters = { ...st.value.filters };
    delete filters[facet];
    st.value = { ...st.value, filters, page: 1 };
  });
  const reset = $(() => {
    st.value = { ...st.value, q: "", filters: {}, page: 1 };
    openFacet.value = "";
  });
  /** A click on a column head: `first` is the direction of a first click (numbers: from the highest). */
  const sortBy = $((key: string, first: KbSortDir) => {
    const s = st.value;
    const dir: KbSortDir =
      s.sort === key ? (s.dir === "asc" ? "desc" : "asc") : first;
    st.value = { ...s, sort: key, dir, page: 1 };
  });
  const goPage = $((page: number) => {
    st.value = { ...st.value, page };
    document
      .querySelector("[data-kb-list-table]")
      ?.scrollIntoView({ block: "start" });
  });
  const openMenu = $((facet: string) => {
    openFacet.value = openFacet.value === facet ? "" : facet;
    optionSearch.value = "";
  });

  const kind = (isKbKind(props.kind) ? props.kind : "item") as KbKind;
  const docs = docsOf(locale.lang, kind);
  const lang = locale.lang;
  const view = status.value === "ok" ? data.value : undefined;
  const s = st.value;

  // ---- the rows of the page (filter, sort, page) and the options of the filters with their counts
  const matched = view ? filterRows(view, s) : [];
  const total = matched.length;
  const pages = pageCount(total);
  const page = Math.min(s.page, pages);
  const rows = view
    ? pageRows(sortRows(view, matched, s.sort, s.dir, lang, L.shown), page)
    : [];
  const counts = view ? facetCounts(view, s) : {};
  const all = view?.rows.length ?? 0;
  const from = total ? (page - 1) * KB_PAGE_SIZE + 1 : 0;
  const to = Math.min(total, page * KB_PAGE_SIZE);
  // counts as texts in the number format of the page ("34,582", "34.582")
  const nf = new Intl.NumberFormat(lang);
  const allText = nf.format(all);
  const totalText = nf.format(total);
  const fromText = nf.format(from);
  const toText = nf.format(to);
  const filtered = isFiltered(s);
  const facetName = (id: string) => L.field(kind, id);
  const facets = (view?.facets ?? []).map((f) => ({
    id: f.id,
    name: facetName(f.id),
    chosen: s.filters[f.id] ?? [],
    options: sortedOptions(f, lang, L.shown).map((o) => ({
      key: o.key,
      label: L.shown(o.label),
      count: counts[f.id]?.[o.key] ?? 0,
      // the dot of a rarity
      dot:
        f.id === "rarity"
          ? qualityOf(ITEM_QUALITY, Number(o.key)).dot
          : undefined,
    })),
  }));
  const chips = facets.flatMap((f) =>
    f.chosen.map((key) => ({
      facet: f.id,
      key,
      text: `${f.name}: ${f.options.find((o) => o.key === key)?.label ?? key}`,
    })),
  );
  const dirOf = (key: string): KbSortDir | null =>
    s.sort === key ? s.dir : null;
  const columns = view?.columns ?? [];
  const nameLabel = t("kb.list.name@@Name");
  const idLabel = t("kb.list.id@@Id");
  const sortTitle = t("kb.sort.by@@Sort by this column");
  const allLabel = t("kb.list.all@@all");

  /** The head of a column that sorts (inline: the parent renders it with the current state). */
  const head = (
    key: string,
    label: string,
    right: boolean,
    first: KbSortDir,
    cls?: string,
  ) => (
    <th
      key={key}
      scope="col"
      class={cn(
        "bg-card sticky top-0 z-10 px-3 py-2 font-medium whitespace-nowrap shadow-[inset_0_-1px_0_var(--color-border)]",
        right ? "text-right" : "text-left",
        cls,
      )}
      aria-sort={ariaSort(dirOf(key))}
    >
      <button
        type="button"
        class={sortButtonClass(!!dirOf(key), right)}
        title={sortTitle}
        data-kb-sort={key}
        data-kb-sort-dir={dirOf(key) ?? undefined}
        onClick$={() => sortBy(key, first)}
      >
        {label}
        <SortMark dir={dirOf(key)} />
      </button>
    </th>
  );

  return (
    <div
      class="flex flex-col gap-3"
      data-kb-list={kind}
      data-kb-state={status.value}
    >
      <div class="bg-card rounded-lg border">
        <div class="flex items-end gap-4 p-4">
          <KbPageTitle
            kind={t("kb.list.kicker@@Knowledge base")}
            title={L.kinds[kind]}
            sub={L.kindInfo[kind]}
            class="flex-1"
          />
          {view && (
            <label class="relative">
              <span class="sr-only">
                {t("kb.list.search@@Search by name or id")}
              </span>
              <LuSearch class="text-muted-foreground pointer-events-none absolute top-2 left-2.5 size-4" />
              <input
                type="search"
                class={cn(fieldClass, "w-72 pl-8")}
                placeholder={t("kb.list.search@@Search by name or id")}
                value={s.q}
                onInput$={onSearch}
                data-kb-list-search
              />
            </label>
          )}
        </div>

        {view && facets.length > 0 && (
          <div
            class="flex flex-wrap items-center gap-x-4 gap-y-2 border-t px-4 py-2.5"
            data-kb-list-filters
          >
            {facets.map((f) => {
              const menuId = f.id;
              return f.options.length <= CHIP_OPTIONS ? (
                // a few options: chips (several can be on)
                <div
                  key={f.id}
                  class="flex flex-wrap items-center gap-1.5"
                  role="group"
                  aria-label={f.name}
                  data-kb-facet={f.id}
                >
                  <span class="text-muted-foreground text-xs">{f.name}</span>
                  {f.options.map((o) => {
                    const on = f.chosen.includes(o.key);
                    const fid = f.id;
                    const key = o.key;
                    const count = o.count;
                    const countText = nf.format(o.count);
                    return (
                      <button
                        key={o.key}
                        type="button"
                        class={cn(chipClass(on), !on && !count && "opacity-50")}
                        aria-pressed={on}
                        title={t("kb.list.optionCount@@{{count}} entries", {
                          count: countText,
                        })}
                        data-kb-facet-option={o.key}
                        onClick$={() => toggle(fid, key)}
                      >
                        {o.dot && (
                          <span class={cn("size-2 rounded-full", o.dot)} />
                        )}
                        {o.label}
                      </button>
                    );
                  })}
                </div>
              ) : (
                // many options: a button that opens the list
                <div
                  key={menuId}
                  class="relative"
                  data-kb-facet={f.id}
                  data-kb-facet-menu
                >
                  <button
                    type="button"
                    class={cn(
                      "focus-visible:ring-ring inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-xs transition-colors focus-visible:ring-1 focus-visible:outline-hidden",
                      f.chosen.length
                        ? "border-primary bg-primary/15 text-foreground"
                        : "text-muted-foreground hover:bg-accent hover:text-foreground",
                    )}
                    aria-haspopup="listbox"
                    aria-expanded={openFacet.value === f.id}
                    data-kb-facet-button
                    onClick$={() => openMenu(menuId)}
                  >
                    {f.name}
                    {f.chosen.length > 0 && (
                      <span class="bg-primary text-primary-foreground rounded-full px-1.5 text-[10px] leading-4 font-semibold tabular-nums">
                        {f.chosen.length}
                      </span>
                    )}
                    <LuChevronDown class="size-3.5 opacity-70" />
                  </button>
                  {openFacet.value === f.id && (
                    <div
                      class="bg-popover absolute top-8 left-0 z-30 flex max-h-96 w-72 flex-col rounded-md border shadow-lg"
                      data-kb-facet-options
                    >
                      {f.options.length > OPTION_SEARCH && (
                        <div class="border-b p-2">
                          <input
                            type="search"
                            class={cn(fieldClass, "h-7 w-full text-xs")}
                            placeholder={t(
                              "kb.list.optionSearch@@Search the options",
                            )}
                            aria-label={t(
                              "kb.list.optionSearch@@Search the options",
                            )}
                            value={optionSearch.value}
                            onInput$={(_, el) =>
                              (optionSearch.value = el.value)
                            }
                          />
                        </div>
                      )}
                      <ul
                        class="scroll-thin min-h-0 flex-1 overflow-y-auto py-1"
                        role="listbox"
                        aria-multiselectable="true"
                        aria-label={f.name}
                      >
                        {f.options
                          .filter((o) =>
                            o.label
                              .toLowerCase()
                              .includes(
                                optionSearch.value.trim().toLowerCase(),
                              ),
                          )
                          .map((o) => {
                            const on = f.chosen.includes(o.key);
                            const fid = f.id;
                            const key = o.key;
                            return (
                              <li key={o.key} role="none">
                                <button
                                  type="button"
                                  role="option"
                                  aria-selected={on}
                                  class={cn(
                                    "hover:bg-accent flex w-full items-center gap-2 px-2.5 py-1 text-left text-sm",
                                    !on && !o.count && "text-muted-foreground",
                                  )}
                                  data-kb-facet-option={o.key}
                                  onClick$={() => toggle(fid, key)}
                                >
                                  <span
                                    class={cn(
                                      "flex size-4 shrink-0 items-center justify-center rounded-[3px] border",
                                      on
                                        ? "border-primary bg-primary text-primary-foreground"
                                        : "border-input",
                                    )}
                                  >
                                    {on && <LuCheck class="size-3" />}
                                  </span>
                                  <span class="min-w-0 flex-1 truncate">
                                    {o.label}
                                  </span>
                                  <span
                                    class="text-muted-foreground text-xs tabular-nums"
                                    data-kb-facet-count={o.count}
                                  >
                                    {nf.format(o.count)}
                                  </span>
                                </button>
                              </li>
                            );
                          })}
                      </ul>
                      {f.chosen.length > 0 && (
                        <button
                          type="button"
                          class="text-primary border-t px-2.5 py-1.5 text-left text-xs hover:underline"
                          onClick$={() => clearFacet(menuId)}
                        >
                          {`${f.name}: ${allLabel}`}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {view && (
          <div
            class="flex min-h-10 flex-wrap items-center gap-2 border-t px-4 py-1.5 text-xs"
            data-kb-list-active
          >
            <span
              class="text-muted-foreground tabular-nums"
              data-kb-list-count={total}
              data-kb-list-total={all}
            >
              {filtered
                ? t("kb.list.hits@@{{hits}} of {{total}} entries", {
                    hits: totalText,
                    total: allText,
                  })
                : t("kb.list.entries@@{{total}} entries", { total: allText })}
            </span>
            {s.q.trim() && (
              <button
                type="button"
                class={chipClass(true)}
                title={t("kb.list.removeFilter@@Remove this filter")}
                data-kb-chip="q"
                onClick$={() => (st.value = { ...st.value, q: "", page: 1 })}
              >
                {`${t("kb.list.searchChip@@Search")}: ${s.q.trim()}`}
                <LuX class="size-3" />
              </button>
            )}
            {chips.map((c) => {
              const fid = c.facet;
              const key = c.key;
              return (
                <button
                  key={`${c.facet}:${c.key}`}
                  type="button"
                  class={chipClass(true)}
                  title={t("kb.list.removeFilter@@Remove this filter")}
                  data-kb-chip={`${c.facet}:${c.key}`}
                  onClick$={() => toggle(fid, key)}
                >
                  {c.text}
                  <LuX class="size-3" />
                </button>
              );
            })}
            {filtered && (
              <button
                type="button"
                class="text-primary inline-flex items-center gap-1 hover:underline"
                data-kb-list-reset
                onClick$={reset}
              >
                <LuFilterX class="size-3.5" />
                {t("kb.list.reset@@Reset filters")}
              </button>
            )}
          </div>
        )}
      </div>

      {docs.length > 0 && (
        <div class="bg-card flex flex-wrap items-center gap-2 rounded-lg border px-4 py-2 text-sm">
          <span class="text-muted-foreground text-xs">
            {t("kb.list.withText@@With an article:")}
          </span>
          {docs.map((d) => (
            <Link
              key={d.slug}
              href={kbDocPath(locale.lang, d.kind, d.slug)}
              class="bg-muted hover:bg-accent inline-flex items-center gap-1.5 rounded-sm px-2 py-0.5 text-xs"
            >
              <LuFileText class="text-primary size-3.5" />
              {d.title}
            </Link>
          ))}
        </div>
      )}

      {status.value === "loading" && (
        <div
          class="bg-card flex flex-col rounded-lg border"
          role="status"
          aria-label={t("kb.state.loading@@Reading the game data …")}
        >
          {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
            <div
              key={i}
              class="flex items-center gap-3 border-b px-3 py-2 last:border-b-0"
            >
              <Skeleton class="size-8 rounded-md" />
              <Skeleton class="h-4 w-56 rounded-sm" />
              <Skeleton class="ml-auto h-4 w-24 rounded-sm" />
            </div>
          ))}
        </div>
      )}
      {status.value === "no-data" && (
        <div
          class="bg-card flex flex-col items-center gap-2 rounded-lg border px-4 py-10 text-center"
          data-kb-empty="no-data"
        >
          <span class="bg-primary/10 text-primary flex size-10 items-center justify-center rounded-full">
            <LuDatabase class="size-5" />
          </span>
          <p class="text-muted-foreground max-w-md text-sm text-pretty">
            {t(
              "kb.list.noData@@The list comes from your game data. Load it on the data page (see above).",
            )}
          </p>
        </div>
      )}
      {view && (
        <div
          class="bg-card overflow-clip rounded-lg border"
          data-kb-list-table
          data-kb-list-sort={`${s.sort}:${s.dir}`}
          data-kb-list-page={page}
        >
          <table class="w-full text-sm">
            <thead class="text-muted-foreground text-xs">
              <tr>
                {head("name", nameLabel, false, "asc")}
                {view.rarity &&
                  head("rarity", facetName("rarity"), false, "desc")}
                {columns.map((c, i) =>
                  head(
                    c,
                    L.field(kind, c),
                    !!view.numeric[i],
                    firstDir(view, c),
                    columnClass(i),
                  ),
                )}
                {head("id", idLabel, true, "asc", "w-px")}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={r.id}
                  class="hover:bg-accent/40 border-t transition-colors"
                  data-kb-row={r.id}
                  data-kb-quality={view.rarity ? r.quality : undefined}
                >
                  <td class="px-3 py-1">
                    <KbLink
                      href={kbEntityPath(locale.lang, { kind, id: r.id })}
                      class="group flex min-w-0 items-center gap-2.5"
                    >
                      <KbIcon
                        keyId={`${kind}:${r.id}`}
                        icons={r.icons}
                        iconStyle={r.iconStyle}
                        size="md"
                      />
                      <span
                        class={cn(
                          "font-medium group-hover:underline",
                          qualityText(r),
                        )}
                      >
                        {r.name}
                      </span>
                    </KbLink>
                  </td>
                  {view.rarity && (
                    <td
                      class="text-muted-foreground px-3 py-1 whitespace-nowrap"
                      data-kb-cell="rarity"
                    >
                      <span class="inline-flex items-center gap-1.5">
                        <span
                          class={cn(
                            "size-2 rounded-full",
                            qualityOf(ITEM_QUALITY, r.quality).dot,
                          )}
                        />
                        {L.shown({
                          text: String(r.quality),
                          enumKey: `quality.${r.quality}`,
                        })}
                      </span>
                    </td>
                  )}
                  {r.cells.map((c, i) => (
                    <td
                      key={i}
                      class={cn(
                        "px-3 py-1",
                        view.numeric[i]
                          ? "text-right whitespace-nowrap tabular-nums"
                          : "max-w-72 truncate",
                        isDataValue(c) ? DATA_REF_CLASS : "",
                        !c && "text-muted-foreground/60",
                        columnClass(i),
                      )}
                      data-kb-cell={columns[i]}
                    >
                      {isDataValue(c) ? (
                        <span title={sourceText(c?.source)}>{L.shown(c)}</span>
                      ) : (
                        L.shown(c)
                      )}
                    </td>
                  ))}
                  <td class="text-muted-foreground px-3 py-1 text-right font-mono text-xs">
                    {r.id}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {total === 0 && (
            <div
              class="flex flex-col items-center gap-2 border-t px-4 py-10 text-center"
              data-kb-empty="no-match"
            >
              <span class="bg-muted text-muted-foreground flex size-10 items-center justify-center rounded-full">
                <LuSearchX class="size-5" />
              </span>
              <p class="text-sm font-medium">
                {t(
                  "kb.list.noMatch@@No entry matches the search and the filters.",
                )}
              </p>
              <button
                type="button"
                class="text-primary text-sm hover:underline"
                onClick$={reset}
              >
                {t("kb.list.reset@@Reset filters")}
              </button>
            </div>
          )}
          {total > 0 && (
            <div class="text-muted-foreground flex items-center gap-3 border-t px-4 py-2 text-xs">
              <span class="tabular-nums" data-kb-list-range={`${from}-${to}`}>
                {t("kb.list.range@@{{from}}–{{to}} of {{total}}", {
                  from: fromText,
                  to: toText,
                  total: totalText,
                })}
              </span>
              {pages > 1 && (
                <nav
                  class="ml-auto flex items-center gap-1"
                  aria-label={t("kb.list.pages@@Pages")}
                  data-kb-list-pager
                >
                  <button
                    type="button"
                    class="hover:bg-accent hover:text-foreground flex size-7 items-center justify-center rounded-md border disabled:pointer-events-none disabled:opacity-40"
                    disabled={page <= 1}
                    aria-label={t("kb.list.prev@@Previous page")}
                    data-kb-page="prev"
                    onClick$={() => goPage(page - 1)}
                  >
                    <LuChevronLeft class="size-4" />
                  </button>
                  {pagerItems(page, pages).map((p, i) =>
                    p === 0 ? (
                      <span key={`gap${i}`} class="px-1">
                        …
                      </span>
                    ) : (
                      <button
                        key={p}
                        type="button"
                        class={cn(
                          "flex h-7 min-w-7 items-center justify-center rounded-md border px-1.5 tabular-nums",
                          p === page
                            ? "border-primary bg-primary/15 text-foreground font-medium"
                            : "hover:bg-accent hover:text-foreground",
                        )}
                        aria-current={p === page ? "page" : undefined}
                        data-kb-page={p}
                        onClick$={() => goPage(p)}
                      >
                        {p}
                      </button>
                    ),
                  )}
                  <button
                    type="button"
                    class="hover:bg-accent hover:text-foreground flex size-7 items-center justify-center rounded-md border disabled:pointer-events-none disabled:opacity-40"
                    disabled={page >= pages}
                    aria-label={t("kb.list.next@@Next page")}
                    data-kb-page="next"
                    onClick$={() => goPage(page + 1)}
                  >
                    <LuChevronRight class="size-4" />
                  </button>
                </nav>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
});

/** The list of the articles (static: from the MDX files). */
export const KbArticleList = component$(() => {
  const t = inlineTranslate();
  const L = kbLabels();
  const locale = useSpeakLocale();
  const docs = docsOf(locale.lang, "articles");
  return (
    <div class="flex flex-col gap-3" data-kb-list="articles">
      <div class="bg-card rounded-lg border p-4">
        <KbPageTitle
          kind={t("kb.list.kicker@@Knowledge base")}
          title={L.kinds.articles}
          sub={L.kindInfo.articles}
        />
      </div>
      <div class="grid grid-cols-2 gap-3 xl:grid-cols-3">
        {docs.map((d) => (
          <Link
            key={d.slug}
            href={kbDocPath(locale.lang, d.kind, d.slug)}
            class="bg-card hover:border-primary/60 flex flex-col gap-1 rounded-lg border p-4 transition-colors"
          >
            <span class="flex items-center gap-2 font-medium">
              <LuFileText class="text-primary size-4" />
              {d.title}
            </span>
            {d.summary && (
              <span class="text-muted-foreground text-sm text-pretty">
                {d.summary}
              </span>
            )}
          </Link>
        ))}
      </div>
    </div>
  );
});
