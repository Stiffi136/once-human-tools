import {
  $,
  component$,
  useComputed$,
  useSignal,
  useVisibleTask$,
  type NoSerialize,
  noSerialize,
} from "@builder.io/qwik";
import { Link } from "@builder.io/qwik-city";
import { cn } from "@qwik-ui/utils";
import { LuFileText, LuSearch } from "@qwikest/icons/lucide";
import { inlineTranslate, useSpeakLocale } from "qwik-speak";
import { docsOf } from "../../content/kb";
import type { KbListView, KbShown } from "../../lib/kb/resolve";
import { isKbKind, type KbKind } from "../../lib/kb/types";
import { gameLang } from "../../speak-config";
import { DATA_REF_CLASS } from "../common/semantic-colors";
import { sourceText } from "./kb-value";
import { Skeleton } from "../ui";
import { kbResolver } from "./kb-client";
import { KbIcon, qualityText } from "./kb-icon";
import { KbPageTitle } from "./kb-layouts";
import { kbLabels } from "./labels";
import { KbLink } from "./kb-link";
import { kbDocPath, kbEntityPath } from "./paths";

/** Rows shown at once; "Show more" adds this many. */
const PAGE = 200;

const fieldClass =
  "border-input bg-background h-8 rounded-md border px-2.5 text-sm focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-hidden";

/** The list of a kind from the game data: search (name or id), filter by type and rarity. */
export const KbList = component$<{ kind: string }>((props) => {
  const t = inlineTranslate();
  const L = kbLabels();
  const locale = useSpeakLocale();
  const data = useSignal<NoSerialize<KbListView>>();
  const state = useSignal<"loading" | "ok" | "no-data" | "error">("loading");
  const query = useSignal("");
  const type = useSignal("");
  /** The chosen value of each facet (KbListView.facets), "" = all. */
  const facetSel = useSignal<string[]>([]);
  const shown = useSignal(PAGE);

  // eslint-disable-next-line qwik/no-use-visible-task -- the game data is in IndexedDB: browser only
  useVisibleTask$(
    async ({ track }) => {
      const kind = track(() => props.kind);
      if (!isKbKind(kind)) {
        state.value = "error";
        return;
      }
      state.value = "loading";
      const r = await kbResolver();
      if (!r) {
        state.value = "no-data";
        return;
      }
      data.value = noSerialize(await r.list(kind, gameLang(locale.lang)));
      state.value = "ok";
    },
    { strategy: "document-ready" },
  );

  const kind = (isKbKind(props.kind) ? props.kind : "item") as KbKind;
  const docs = docsOf(locale.lang, kind);

  const filtered = useComputed$(() => {
    const d = data.value;
    if (!d)
      return {
        total: 0,
        rows: [] as KbListView["rows"],
        types: [] as KbShown[],
        facets: [] as KbShown[][],
      };
    const q = query.value.trim().toLowerCase();
    const keyOf = (s: KbShown | null) => (s ? (s.enumKey ?? s.text) : "");
    const types = new Map<string, KbShown>();
    for (const r of d.rows) if (r.type) types.set(keyOf(r.type), r.type);
    const facets = d.facets.map(() => new Map<string, KbShown>());
    for (const r of d.rows)
      r.facets.forEach((f, i) => {
        if (f) facets[i].set(keyOf(f), f);
      });
    const sel = facetSel.value;
    const rows = d.rows.filter(
      (r) =>
        (!q || r.name.toLowerCase().includes(q) || r.id.includes(q)) &&
        (!type.value || keyOf(r.type) === type.value) &&
        d.facets.every((_, i) => !sel[i] || keyOf(r.facets[i]) === sel[i]),
    );
    return {
      total: rows.length,
      rows: rows.slice(0, shown.value),
      types: [...types.values()],
      facets: facets.map((m) => [...m.values()]),
    };
  });

  const onQuery = $((e: Event) => {
    query.value = (e.target as HTMLInputElement).value;
    shown.value = PAGE;
  });
  const onType = $((e: Event) => {
    type.value = (e.target as HTMLSelectElement).value;
    shown.value = PAGE;
  });
  const onFacet = $((i: number, value: string) => {
    const next = [...facetSel.value];
    next[i] = value;
    facetSel.value = next;
    shown.value = PAGE;
  });

  const f = filtered.value;
  const shownCount = f.rows.length;
  const totalCount = f.total;
  const columns = data.value?.columns ?? [];
  return (
    <div class="flex flex-col gap-4" data-kb-list={kind}>
      <div class="bg-card flex items-end gap-4 rounded-lg border p-4">
        <KbPageTitle
          kind={t("kb.list.kicker@@Knowledge base")}
          title={L.kinds[kind]}
          sub={L.kindInfo[kind]}
          class="flex-1"
        />
        {state.value === "ok" && (
          <div class="flex items-center gap-2">
            <label class="relative">
              <span class="sr-only">
                {t("kb.list.search@@Search by name or id")}
              </span>
              <LuSearch class="text-muted-foreground pointer-events-none absolute top-2 left-2.5 size-4" />
              <input
                type="search"
                class={cn(fieldClass, "w-64 pl-8")}
                placeholder={t("kb.list.search@@Search by name or id")}
                value={query.value}
                onInput$={onQuery}
                data-kb-list-search
              />
            </label>
            {f.types.length > 1 && (
              <select
                class={fieldClass}
                onChange$={onType}
                aria-label={t("kb.list.type@@Type")}
              >
                <option value="">{t("kb.list.allTypes@@All types")}</option>
                {f.types
                  .map((x) => ({ key: x.enumKey ?? x.text, label: L.shown(x) }))
                  .sort((a, b) => a.label.localeCompare(b.label))
                  .map((x) => (
                    <option
                      key={x.key}
                      value={x.key}
                      selected={x.key === type.value}
                    >
                      {x.label}
                    </option>
                  ))}
              </select>
            )}
            {(data.value?.facets ?? []).map((facet, i) =>
              (f.facets[i]?.length ?? 0) > 1 ? (
                <select
                  key={facet}
                  class={fieldClass}
                  data-kb-list-facet={facet}
                  aria-label={L.field(kind, facet)}
                  onChange$={(_, el) => onFacet(i, el.value)}
                >
                  <option value="">
                    {`${L.field(kind, facet)}: ${t("kb.list.all@@all")}`}
                  </option>
                  {f.facets[i]
                    .map((x) => ({
                      key: x.enumKey ?? x.text,
                      label: L.shown(x),
                    }))
                    .sort((a, b) => a.label.localeCompare(b.label))
                    .map((x) => (
                      <option
                        key={x.key}
                        value={x.key}
                        selected={x.key === facetSel.value[i]}
                      >
                        {x.label}
                      </option>
                    ))}
                </select>
              ) : null,
            )}
          </div>
        )}
      </div>

      {docs.length > 0 && (
        <div class="bg-card flex flex-wrap items-center gap-2 rounded-lg border px-4 py-2.5 text-sm">
          <span class="text-muted-foreground text-xs">
            {t("kb.list.withText@@With an article:")}
          </span>
          {docs.map((d) => (
            <Link
              key={d.slug}
              href={kbDocPath(locale.lang, d.kind, d.slug)}
              class="bg-muted hover:bg-accent inline-flex items-center gap-1.5 rounded-sm px-2 py-0.5 text-xs"
            >
              <LuFileText class="size-3.5" />
              {d.title}
            </Link>
          ))}
        </div>
      )}

      {state.value === "loading" && (
        <div
          class="flex flex-col gap-2"
          role="status"
          aria-label={t("kb.state.loading@@Reading the game data …")}
        >
          <Skeleton class="h-10 w-full rounded-lg" />
          <Skeleton class="h-64 w-full rounded-lg" />
        </div>
      )}
      {state.value === "no-data" && (
        <p
          class="bg-card text-muted-foreground rounded-lg border px-4 py-6 text-center text-sm"
          data-kb-empty="no-data"
        >
          {t(
            "kb.list.noData@@The list comes from your game data. Load it on the data page (see above).",
          )}
        </p>
      )}
      {state.value === "ok" && (
        <div class="bg-card overflow-hidden rounded-lg border">
          <table class="w-full text-sm">
            <thead class="bg-muted/40 text-muted-foreground text-xs">
              <tr>
                <th class="px-3 py-2 text-left font-medium">
                  {t("kb.list.name@@Name")}
                </th>
                {columns.map((c) => (
                  <th key={c} class="px-3 py-2 text-left font-medium">
                    {L.field(kind, c)}
                  </th>
                ))}
                <th class="px-3 py-2 text-right font-medium">
                  {t("kb.list.id@@Id")}
                </th>
              </tr>
            </thead>
            <tbody>
              {f.rows.map((r) => (
                <tr
                  key={r.id}
                  class="hover:bg-accent/40 border-t"
                  data-kb-row={r.id}
                >
                  <td class="px-3 py-1.5">
                    <KbLink
                      href={kbEntityPath(locale.lang, { kind, id: r.id })}
                      class="flex items-center gap-2.5"
                    >
                      <KbIcon
                        keyId={`${kind}:${r.id}`}
                        icons={r.icons}
                        iconStyle={r.iconStyle}
                        size="md"
                      />
                      <span
                        class={cn(
                          "font-medium hover:underline",
                          qualityText(r),
                        )}
                      >
                        {r.name}
                      </span>
                    </KbLink>
                  </td>
                  {r.cells.map((c, i) => (
                    <td
                      key={i}
                      class={cn(
                        "px-3 py-1.5",
                        c?.source && !c.enumKey && /\d/.test(c.text)
                          ? DATA_REF_CLASS
                          : "",
                      )}
                    >
                      {c?.source && !c.enumKey && /\d/.test(c.text) ? (
                        <span title={sourceText(c.source)}>{L.shown(c)}</span>
                      ) : (
                        L.shown(c)
                      )}
                    </td>
                  ))}
                  <td class="text-muted-foreground px-3 py-1.5 text-right font-mono text-xs">
                    {r.id}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div class="text-muted-foreground flex items-center gap-3 border-t px-4 py-2 text-xs">
            <span data-kb-list-count={f.total}>
              {t("kb.list.count@@{{shown}} of {{total}}", {
                shown: shownCount,
                total: totalCount,
              })}
            </span>
            {f.rows.length < f.total && (
              <button
                type="button"
                class="text-primary hover:underline"
                onClick$={() => (shown.value = shown.value + PAGE)}
              >
                {t("kb.list.more@@Show more")}
              </button>
            )}
          </div>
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
    <div class="flex flex-col gap-4" data-kb-list="articles">
      <div class="bg-card rounded-lg border p-4">
        <KbPageTitle
          kind={t("kb.list.kicker@@Knowledge base")}
          title={L.kinds.articles}
          sub={L.kindInfo.articles}
        />
      </div>
      <div class="grid grid-cols-2 gap-4 xl:grid-cols-3">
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
