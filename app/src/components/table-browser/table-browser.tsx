import {
  $,
  component$,
  noSerialize,
  useComputed$,
  useSignal,
  useTask$,
  type NoSerialize,
  type Signal,
} from "@builder.io/qwik";
import { isServer } from "@builder.io/qwik/build";
import { inlineTranslate, useFormatNumber, useSpeakLocale } from "qwik-speak";
import type { Value } from "../../lib/bindict";
import { localize, tableByKey, translator } from "../../lib/data";
import type { StoredMeta } from "../../lib/store";
import { gameLang } from "../../speak-config";
import { cn } from "@qwik-ui/utils";
import { LuListFilter, LuSearch, LuTable2 } from "@qwikest/icons/lucide";
import { EmptyState } from "../common/empty-state";
import { Section } from "../common/section";
import { Checkbox, Skeleton } from "../ui";

const LIST_MAX = 300;
const SHOW_MAX = 100;

export const TableBrowser = component$<{ meta: Signal<StoredMeta | null> }>(
  ({ meta }) => {
    const t = inlineTranslate();
    const fn = useFormatNumber();
    const locale = useSpeakLocale();

    const filter = useSignal("");
    const keyFilter = useSignal("");
    const original = useSignal(false); // show the original (Chinese) game texts
    const selected = useSignal<string | null>(null);
    const data = useSignal<NoSerialize<{ value: Value }>>();
    const loading = useSignal(false);
    const error = useSignal("");

    const names = useComputed$(() => {
      const q = filter.value.trim().toLowerCase();
      return (meta.value?.keys ?? [])
        .filter((k) => k.startsWith("data/") || k.startsWith("client/"))
        .map((k) => (k.startsWith("data/") ? k.slice(5) : k))
        .filter((n) => !q || n.includes(q))
        .sort();
    });

    // load the selected table (again when the game text language changes)
    useTask$(async ({ track }) => {
      const name = track(() => selected.value);
      const orig = track(() => original.value);
      track(() => meta.value?.extractedAt);
      if (isServer || !name) return;
      loading.value = true;
      error.value = "";
      try {
        const [raw, tr] = await Promise.all([
          tableByKey(name.startsWith("client/") ? name : "data/" + name),
          orig ? null : translator(gameLang(locale.lang)),
        ]);
        data.value = noSerialize({ value: localize(raw, tr) });
      } catch (e) {
        data.value = undefined;
        error.value = String((e as Error).message);
      } finally {
        loading.value = false;
      }
    });

    const view = useComputed$(() => {
      const d = data.value?.value;
      if (d === undefined) return null;
      const q = keyFilter.value.trim().toLowerCase();
      const isMap = d !== null && typeof d === "object" && !Array.isArray(d);
      const entries: [string, Value][] = isMap
        ? Object.entries(d)
        : [["(value)", d]];
      const hits = q
        ? entries.filter(
            ([k, v]) =>
              k.toLowerCase().includes(q) ||
              JSON.stringify(v).toLowerCase().includes(q),
          )
        : entries;
      return {
        total: entries.length,
        hits: hits.length,
        json: JSON.stringify(
          Object.fromEntries(hits.slice(0, SHOW_MAX)),
          null,
          1,
        ),
      };
    });

    const select = $((name: string) => {
      selected.value = name;
    });

    const v = view.value;
    const total = (meta.value?.keys ?? []).filter(
      (k) => k.startsWith("data/") || k.startsWith("client/"),
    ).length;
    const shown = fn(names.value.length);
    const all = fn(total);
    const moreCount = names.value.length - LIST_MAX;
    const totalEntries = fn(v?.total ?? 0);
    const hitCount = fn(v?.hits ?? 0);
    const paneHeight = "h-[calc(100vh-9rem)] min-h-[28rem]";
    const searchClass =
      "border-input bg-background placeholder:text-muted-foreground focus-visible:ring-ring h-8 w-full rounded-md border pr-3 pl-8 text-sm focus-visible:ring-1 focus-visible:outline-hidden";
    return (
      <Section
        title={t("tables.heading@@Tables")}
        hint={t(
          "tables.hint@@All tables of the game data, as the game stores them. Choose a table on the left; filter its entries by key or text.",
        )}
        contentClass="p-0"
      >
        <label
          q:slot="actions"
          class="text-muted-foreground flex cursor-pointer items-center gap-2 text-xs"
        >
          <Checkbox id="orig-texts" bind:checked={original} />
          {t("tables.original@@Original game texts (Chinese)")}
        </label>
        <div class={cn("grid grid-cols-[20rem_minmax(0,1fr)]", paneHeight)}>
          {/* table list */}
          <div class="flex min-h-0 flex-col border-r">
            <div class="flex flex-col gap-1.5 border-b p-3">
              <div class="relative">
                <LuSearch class="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
                <input
                  type="search"
                  class={searchClass}
                  placeholder={t(
                    "tables.search@@Search a table, e.g. gun_base",
                  )}
                  autoComplete="off"
                  spellcheck={false}
                  bind:value={filter}
                />
              </div>
              <span class="text-muted-foreground text-xs tabular-nums">
                {t("tables.count@@{{n}} of {{m}} tables", { n: shown, m: all })}
              </span>
            </div>
            <ul class="scroll-thin min-h-0 flex-1 overflow-y-auto py-1 text-[13px]">
              {names.value.slice(0, LIST_MAX).map((n) => (
                <li key={n}>
                  <button
                    type="button"
                    class={cn(
                      "hover:bg-accent focus-visible:bg-accent block w-full px-3 py-1 text-left break-all focus-visible:outline-hidden",
                      n === selected.value &&
                        "bg-primary/10 text-primary font-medium",
                    )}
                    onClick$={() => select(n)}
                  >
                    {n}
                  </button>
                </li>
              ))}
              {names.value.length > LIST_MAX && (
                <li class="text-muted-foreground px-3 py-1.5 text-xs">
                  {t("tables.more@@… {{n}} more, refine the search", {
                    n: moreCount,
                  })}
                </li>
              )}
              {!names.value.length && (
                <li class="text-muted-foreground px-3 py-3 text-xs">
                  {t("tables.none@@No table with this name.")}
                </li>
              )}
            </ul>
          </div>

          {/* selected table */}
          {!selected.value ? (
            <EmptyState
              class="m-auto"
              title={t("tables.emptyTitle@@Choose a table")}
              text={t(
                "tables.emptyText@@The list on the left has every table of the game data. Examples: gun_blueprint_data (weapons), new_mod_property_data (mods), suit_data (armor sets).",
              )}
            >
              <span q:slot="icon">
                <LuTable2 />
              </span>
            </EmptyState>
          ) : (
            <div class="flex min-h-0 min-w-0 flex-col">
              <div class="flex items-center gap-3 border-b p-3">
                <div class="flex min-w-0 flex-col">
                  <h3 class="truncate text-sm font-semibold">
                    {selected.value}
                  </h3>
                  <span class="text-muted-foreground text-xs tabular-nums">
                    {loading.value && t("tables.loading@@Loading …")}
                    {v && !loading.value && (
                      <>
                        {t("tables.entries@@{{n}} entries", {
                          n: totalEntries,
                        })}
                        {keyFilter.value.trim() && (
                          <>
                            , {t("tables.hits@@{{n}} matches", { n: hitCount })}
                          </>
                        )}
                        {v.hits > SHOW_MAX && (
                          <>
                            ,{" "}
                            {t("tables.firstShown@@the first {{n}} are shown", {
                              n: SHOW_MAX,
                            })}
                          </>
                        )}
                      </>
                    )}
                  </span>
                </div>
                <div class="relative ml-auto w-72 shrink-0">
                  <LuListFilter class="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
                  <input
                    type="search"
                    class={searchClass}
                    placeholder={t("tables.filter@@Filter by key or text")}
                    autoComplete="off"
                    spellcheck={false}
                    bind:value={keyFilter}
                  />
                </div>
              </div>
              {error.value && (
                <p class="text-alert p-3 text-sm">{error.value}</p>
              )}
              {v && !loading.value && (
                <pre class="scroll-thin bg-background min-h-0 flex-1 overflow-auto rounded-br-lg p-3 text-xs leading-relaxed break-words whitespace-pre-wrap">
                  {v.json}
                </pre>
              )}
              {loading.value && (
                <div class="flex flex-col gap-2 p-3" aria-busy="true">
                  <Skeleton class="h-4 w-2/3" />
                  <Skeleton class="h-4 w-1/2" />
                  <Skeleton class="h-4 w-3/5" />
                </div>
              )}
            </div>
          )}
        </div>
      </Section>
    );
  },
);
