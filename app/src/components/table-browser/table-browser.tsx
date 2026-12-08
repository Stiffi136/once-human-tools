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
import { localize, table, translator } from "../../lib/data";
import type { StoredMeta } from "../../lib/store";
import { gameLang } from "../../speak-config";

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
        .filter((k) => k.startsWith("data/"))
        .map((k) => k.slice(5))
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
          table(name),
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
    return (
      <section class="card">
        <h2>{t("tables.heading@@Tables")}</h2>
        <div class="row">
          <input
            type="search"
            placeholder={t("tables.search@@Search a table, e.g. gun_base")}
            autoComplete="off"
            bind:value={filter}
          />
          <label class="check">
            <input type="checkbox" bind:checked={original} />
            {t("tables.original@@Original game texts (Chinese)")}
          </label>
        </div>
        <ul class="table-list">
          {names.value.slice(0, LIST_MAX).map((n) => (
            <li
              key={n}
              class={{ sel: n === selected.value }}
              onClick$={() => select(n)}
            >
              {n}
            </li>
          ))}
          {names.value.length > LIST_MAX && (
            <li class="sub">
              {t("tables.more@@… {{n}} more, refine the search", {
                n: names.value.length - LIST_MAX,
              })}
            </li>
          )}
        </ul>

        {selected.value && (
          <div class="table-view">
            <div class="row">
              <h3>{selected.value}</h3>
              <input
                type="search"
                placeholder={t("tables.filter@@Filter by key or text")}
                autoComplete="off"
                bind:value={keyFilter}
              />
            </div>
            {loading.value && (
              <p class="sub">{t("tables.loading@@Loading …")}</p>
            )}
            {error.value && <p class="err">{error.value}</p>}
            {v && !loading.value && (
              <>
                <p class="sub">
                  {t("tables.entries@@{{n}} entries", { n: fn(v.total) })}
                  {keyFilter.value.trim() && (
                    <>, {t("tables.hits@@{{n}} matches", { n: fn(v.hits) })}</>
                  )}
                  {v.hits > SHOW_MAX && (
                    <>
                      ,{" "}
                      {t("tables.firstShown@@the first {{n}} are shown", {
                        n: SHOW_MAX,
                      })}
                    </>
                  )}
                </p>
                <pre>{v.json}</pre>
              </>
            )}
          </div>
        )}
      </section>
    );
  },
);
