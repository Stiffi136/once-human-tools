import { component$, Slot, useSignal, useVisibleTask$ } from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";
import {
  LuAlertTriangle,
  LuInfo,
  LuLightbulb,
  LuFlaskConical,
} from "@qwikest/icons/lucide";
import { inlineTranslate, useSpeakLocale } from "qwik-speak";
import { parseRef } from "../../lib/kb/format";
import type { KbGridView, KbStatView, KbTableView } from "../../lib/kb/resolve";
import { kbEntityPath } from "./paths";
import type { KbKind, KbSource } from "../../lib/kb/types";
import { gameLang } from "../../speak-config";
import { DATA_REF_CLASS } from "../common/semantic-colors";
import { kbResolver } from "./kb-client";
import { kbLabels, type KbLabels } from "./labels";
import { KbPlaceholder, kbStateTitles } from "./kb-states";
import { sourceText } from "./kb-value";

// ---------------------------------------------------------------- views (inline components)

/** Values with their names as a two-column list (the stat block of an entity page). */
export const StatListView = (props: {
  kind: KbKind;
  stats: (KbStatView | null)[];
  fields: string[];
  L: KbLabels;
}) => (
  <dl
    class="grid grid-cols-[minmax(0,1fr)_auto] gap-x-6 text-sm"
    data-kb-stats={props.kind}
  >
    {props.fields.map((f, i) => {
      const s = props.stats[i];
      const vs = s ? props.L.variants(props.kind, s.variant) : "";
      return (
        <div
          key={f}
          class="border-border/60 col-span-2 grid grid-cols-subgrid border-b border-dashed py-1.5 last:border-b-0"
        >
          <dt class="text-muted-foreground">
            {props.L.field(props.kind, f)}
            {vs && (
              <span class="text-muted-foreground/70 ml-1.5 text-xs">{vs}</span>
            )}
          </dt>
          <dd
            class={cn("text-right", s?.source && DATA_REF_CLASS)}
            title={sourceText(s?.source)}
            data-kb-field={f}
          >
            {props.L.shown(s)}
          </dd>
        </div>
      );
    })}
  </dl>
);

/** A table of a variant: one row per tier (or star, level), one column per field. */
export const StatTableView = (props: {
  kind: KbKind;
  table: KbTableView;
  L: KbLabels;
}) => (
  <div class="overflow-hidden rounded-md border" data-kb-table={props.table.id}>
    <table class="w-full text-sm">
      <thead class="bg-muted/40 text-muted-foreground text-xs">
        <tr>
          <th class="px-3 py-1.5 text-left font-medium">
            {props.L.table(props.table.id)}
          </th>
          {props.table.columns.map((c) => (
            <th key={c} class="px-3 py-1.5 text-right font-medium">
              {props.L.field(props.kind, c)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {props.table.data.map((row) => (
          <tr key={row.value} class="border-t">
            <td class="text-muted-foreground px-3 py-1.5">
              {props.L.variant(props.kind, props.table.rows, row.value)}
            </td>
            {row.cells.map((c, i) => (
              <td
                key={i}
                class={cn(
                  "px-3 py-1.5 text-right",
                  c?.source && DATA_REF_CLASS,
                )}
                title={sourceText(c?.source)}
              >
                {props.L.shown(c)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

/**
 * A list of an entity that is no variant table (body parts, phases): one row per item, the columns
 * of the registry; a cell with an entity is a link to its page.
 */
export const GridView = (props: {
  kind: KbKind;
  grid: KbGridView;
  lang: string;
  L: KbLabels;
}) => (
  <div class="overflow-hidden rounded-md border" data-kb-grid={props.grid.id}>
    <table class="w-full text-sm">
      <caption class="bg-muted/40 text-muted-foreground border-b px-3 py-1.5 text-left text-xs font-medium">
        {props.L.table(props.grid.id)}
      </caption>
      <thead class="text-muted-foreground text-xs">
        <tr>
          {props.grid.columns.map((c, i) => (
            <th
              key={c}
              class={cn(
                "px-3 py-1.5 font-medium",
                i === 0 ? "text-left" : "text-right",
              )}
            >
              {props.L.field(props.kind, c)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {props.grid.rows.map((row, r) => (
          <tr key={r} class="border-t">
            {row.map((c, i) => (
              <td
                key={i}
                class={cn(
                  "px-3 py-1.5",
                  i === 0 ? "text-left" : "text-right",
                  c?.source && DATA_REF_CLASS,
                )}
                title={sourceText(c?.source)}
              >
                {c?.ref ? (
                  <a
                    href={kbEntityPath(props.lang, {
                      kind: c.ref.kind,
                      id: c.ref.id,
                    })}
                    class="text-primary hover:underline"
                    data-kb-grid-link={`${c.ref.kind}:${c.ref.id}`}
                  >
                    {c.ref.name}
                  </a>
                ) : (
                  props.L.shown(c)
                )}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

/** The sources of an entity: table, row (and column). */
export const SourcesView = (props: { sources: KbSource[] }) => (
  <ul
    class="flex flex-col gap-1 font-mono text-[11px] leading-relaxed"
    data-kb-sources
  >
    {props.sources.map((s, i) => (
      <li key={i} class="text-muted-foreground break-all">
        {sourceText(s)}
      </li>
    ))}
  </ul>
);

// ---------------------------------------------------------------- MDX components

export interface StatTableProps {
  of: string;
  /** Fields as a list: "attack, critRate, critDmg" (at the variant below, default: the entity's). */
  fields?: string;
  /** Or a table of the registry: "tiers", "stars". */
  table?: string;
  tier?: number;
  star?: number;
  level?: number;
}

type Loaded =
  | { state: "loading" | "no-data" | "missing" | "error" }
  | { state: "fields"; stats: (KbStatView | null)[] }
  | { state: "table"; table: KbTableView }
  | { state: "grid"; grid: KbGridView };

/**
 * A table of values: `<StatTable of="weapon:13910401" fields="attack, critRate" />` or
 * `<StatTable of="weapon:13910401" table="tiers" />`. The same look as the entity pages.
 */
export const StatTable = component$<StatTableProps>((props) => {
  const L = kbLabels();
  const titles = kbStateTitles();
  const locale = useSpeakLocale();
  const res = useSignal<Loaded>({ state: "loading" });
  const fields = (props.fields ?? "")
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  // eslint-disable-next-line qwik/no-use-visible-task -- the game data is in IndexedDB: browser only
  useVisibleTask$(
    async ({ track }) => {
      const p = track(() => ({
        of: props.of,
        fields: props.fields,
        table: props.table,
        v: { tier: props.tier, star: props.star, level: props.level },
      }));
      const ref = parseRef(p.of);
      const list = (p.fields ?? "")
        .split(/[,\s]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (!ref || (!p.table && !list.length)) {
        res.value = { state: "error" };
        return;
      }
      const r = await kbResolver();
      if (!r) {
        res.value = { state: "no-data" };
        return;
      }
      const lang = gameLang(locale.lang);
      if (p.table) {
        const e = await r.entity(ref, lang);
        const t = e?.tables.find((x) => x.id === p.table);
        const g = e?.grids.find((x) => x.id === p.table);
        res.value = !e
          ? { state: "missing" }
          : t
            ? { state: "table", table: t }
            : g
              ? { state: "grid", grid: g }
              : { state: "error" };
        return;
      }
      const values = await Promise.all(
        list.map((f) => r.value(ref, f, p.v, lang)),
      );
      if (values.some((x) => x.state === "unknown-field"))
        res.value = { state: "error" };
      else if (values.every((x) => x.state === "missing-entity"))
        res.value = { state: "missing" };
      else
        res.value = {
          state: "fields",
          stats: values.map((x, i) =>
            x.state === "ok"
              ? {
                  field: list[i],
                  variant: x.variant,
                  text: x.text,
                  enumKey: x.enumKey,
                }
              : null,
          ),
        };
    },
    { strategy: "document-ready" },
  );

  const ref = parseRef(props.of);
  const kind = ref?.kind ?? "weapon";
  const v = res.value;
  return (
    <div class="my-4" data-kb-stat-table={props.of}>
      {v.state === "fields" && (
        <div class="bg-background/60 rounded-md border px-4 py-2">
          <StatListView
            kind={kind}
            stats={[...v.stats]}
            fields={fields}
            L={L}
          />
        </div>
      )}
      {v.state === "table" && (
        <StatTableView kind={kind} table={v.table} L={L} />
      )}
      {v.state === "grid" && (
        <GridView kind={kind} grid={v.grid} lang={locale.lang} L={L} />
      )}
      {v.state !== "fields" && v.state !== "table" && v.state !== "grid" && (
        <div class="bg-background/60 rounded-md border px-4 py-3 text-sm">
          {props.table ? (
            <span class="text-muted-foreground">{L.table(props.table)}: </span>
          ) : (
            <span class="text-muted-foreground">
              {fields.map((f) => L.field(kind, f)).join(", ")}:{" "}
            </span>
          )}
          <KbPlaceholder
            state={v.state}
            title={
              v.state === "loading"
                ? titles.loading
                : v.state === "no-data"
                  ? titles.noData
                  : v.state === "missing"
                    ? titles.missingEntity
                    : titles.error
            }
          />
        </div>
      )}
    </div>
  );
});

export interface CalloutProps {
  /** note (default), tip, warning, assumption (a statement that the game data does not prove). */
  kind?: "note" | "tip" | "warning" | "assumption";
  title?: string;
}

/** A box in the text: `<Callout kind="assumption">…</Callout>`. */
export const Callout = component$<CalloutProps>((props) => {
  const t = inlineTranslate();
  const k = props.kind ?? "note";
  const style = {
    note: "border-sky-500/40 bg-sky-500/10",
    tip: "border-emerald-500/40 bg-emerald-500/10",
    warning: "border-amber-500/40 bg-amber-500/10",
    assumption: "border-violet-500/40 bg-violet-500/10",
  }[k];
  const title =
    props.title ??
    {
      note: t("kb.callout.note@@Note"),
      tip: t("kb.callout.tip@@Tip"),
      warning: t("kb.callout.warning@@Caution"),
      assumption: t("kb.callout.assumption@@Assumption"),
    }[k];
  return (
    <aside
      class={cn("kb-callout my-4 rounded-md border px-4 py-3 text-sm", style)}
      data-kb-callout={k}
    >
      <p class="mb-1 flex items-center gap-1.5 font-medium">
        {k === "note" && <LuInfo class="size-4 text-sky-300" />}
        {k === "tip" && <LuLightbulb class="size-4 text-emerald-300" />}
        {k === "warning" && <LuAlertTriangle class="size-4 text-amber-300" />}
        {k === "assumption" && (
          <LuFlaskConical class="size-4 text-violet-300" />
        )}
        {title}
      </p>
      <div class="[&>p]:my-1">
        <Slot />
      </div>
    </aside>
  );
});

/**
 * The sources of entities from the game data: `<Sources of="weapon:13910401 buff:590002400" />`.
 * Children: more sources as text (e.g. a research note).
 */
export const Sources = component$<{ of?: string }>((props) => {
  const t = inlineTranslate();
  const L = kbLabels();
  const locale = useSpeakLocale();
  const list = useSignal<{ ref: string; name: string; sources: KbSource[] }[]>(
    [],
  );
  const refs = (props.of ?? "").split(/[,\s]+/).filter(Boolean);

  // eslint-disable-next-line qwik/no-use-visible-task -- the game data is in IndexedDB: browser only
  useVisibleTask$(
    async ({ track }) => {
      const all = (track(() => props.of) ?? "").split(/[,\s]+/).filter(Boolean);
      const r = await kbResolver();
      if (!r) return;
      const lang = gameLang(locale.lang);
      const out: { ref: string; name: string; sources: KbSource[] }[] = [];
      for (const s of all) {
        const ref = parseRef(s);
        const e = ref ? await r.entity(ref, lang) : null;
        if (e) out.push({ ref: s, name: e.name, sources: e.sources });
      }
      list.value = out;
    },
    { strategy: "document-ready" },
  );

  return (
    <section
      class="bg-background/60 my-4 rounded-md border px-4 py-3"
      data-kb-sources-block
    >
      <h3 class="text-muted-foreground mb-2 text-xs font-medium tracking-wide uppercase">
        {t("kb.sources.title@@Sources")}
      </h3>
      <ul class="flex flex-col gap-2 text-sm">
        {refs.map((s) => {
          const ref = parseRef(s);
          const hit = list.value.find((x) => x.ref === s);
          return (
            <li key={s}>
              <span class="font-medium">{hit ? hit.name : s}</span>
              {ref && (
                <span class="text-muted-foreground ml-1.5 text-xs">
                  {L.kind[ref.kind]}
                </span>
              )}
              {hit && <SourcesView sources={hit.sources} />}
            </li>
          );
        })}
      </ul>
      <div class="text-muted-foreground mt-1 text-xs [&>p]:my-1">
        <Slot />
      </div>
    </section>
  );
});
