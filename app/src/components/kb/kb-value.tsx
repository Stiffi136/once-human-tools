import { component$, useSignal, useVisibleTask$ } from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";
import { useSpeakLocale } from "qwik-speak";
import { isKbFormat, parseRef } from "../../lib/kb/format";
import type { KbSource } from "../../lib/kb/types";
import type { KbValueView } from "../../lib/kb/resolve";
import { gameLang } from "../../speak-config";
import { DATA_REF_CLASS } from "../common/semantic-colors";
import { kbResolver } from "./kb-client";
import { kbLabels } from "./labels";
import { KbPlaceholder, kbStateTitles, type KbState } from "./kb-states";

/** "buff_level_data · (590002400, 1) · buff_desc" */
export const sourceText = (s: KbSource | null | undefined): string =>
  s ? [s.table, s.row, s.column].filter(Boolean).join(" · ") : "";

export interface ValueProps {
  /** The entity: "weapon:13910401". */
  of: string;
  /** A field of the registry (docs/knowledge-base.md), e.g. "attack". */
  field: string;
  tier?: number;
  star?: number;
  level?: number;
  /** Another number format than the field's: pct, pct100, s, m, x, number, id, text. */
  format?: string;
}

type Loaded =
  | KbValueView
  | { state: "loading" }
  | { state: "no-data" }
  | { state: "bad-ref" };

/** Reads a value in the browser (null: still loading). */
function useValue(props: ValueProps) {
  const locale = useSpeakLocale();
  const res = useSignal<Loaded>({ state: "loading" });
  // eslint-disable-next-line qwik/no-use-visible-task -- the game data is in IndexedDB: browser only
  useVisibleTask$(
    async ({ track }) => {
      const of = track(() => props.of);
      const field = track(() => props.field);
      const v = track(() => ({
        tier: props.tier,
        star: props.star,
        level: props.level,
      }));
      const format = track(() => props.format);
      const ref = parseRef(of);
      if (!ref || (format && !isKbFormat(format))) {
        res.value = { state: "bad-ref" };
        return;
      }
      const r = await kbResolver();
      if (!r) {
        res.value = { state: "no-data" };
        return;
      }
      res.value = { state: "loading" };
      res.value = await r.value(
        ref,
        field,
        v,
        gameLang(locale.lang),
        format && isKbFormat(format) ? format : undefined,
      );
    },
    { strategy: "document-ready" },
  );
  return res;
}

/** The state and the title of a value that is not shown. */
function stateOf(
  v: Loaded,
  titles: ReturnType<typeof kbStateTitles>,
): { state: KbState; title: string } {
  switch (v.state) {
    case "loading":
      return { state: "loading", title: titles.loading };
    case "no-data":
      return { state: "no-data", title: titles.noData };
    case "missing-entity":
      return { state: "missing", title: titles.missingEntity };
    case "missing-value":
      return { state: "no-data", title: titles.missingValue };
    default:
      return { state: "error", title: titles.error };
  }
}

/**
 * A value of the game data in a line of text: `<V of="weapon:13910401" field="attack" tier={5} />`
 * gives "1,183". The tooltip names the field, the variant and the source.
 */
export const V = component$<ValueProps>((props) => {
  const L = kbLabels();
  const titles = kbStateTitles();
  const res = useValue(props);
  const v = res.value;
  if (v.state !== "ok") {
    const s = stateOf(v, titles);
    return (
      <KbPlaceholder
        state={s.state}
        title={s.title}
        label={s.state === "error" ? `?${props.field}` : undefined}
      />
    );
  }
  const kind = parseRef(props.of)!.kind;
  const vs = L.variants(kind, v.variant);
  const title = [L.field(kind, props.field), vs, sourceText(v.source)]
    .filter(Boolean)
    .join(" · ");
  return (
    <span
      class={cn(DATA_REF_CLASS, "cursor-help")}
      title={title}
      data-kb-value={`${props.of}:${props.field}`}
    >
      {L.shown(v)}
    </span>
  );
});

/**
 * A value with its name as a small card: `<Stat of="weapon:13910401" field="critRate" />`.
 * Several Stats in one paragraph stand in a row.
 */
export const Stat = component$<ValueProps & { label?: string }>((props) => {
  const L = kbLabels();
  const titles = kbStateTitles();
  const res = useValue(props);
  const ref = parseRef(props.of);
  const v = res.value;
  const label =
    props.label ?? (ref ? L.field(ref.kind, props.field) : props.field);
  const vs = v.state === "ok" && ref ? L.variants(ref.kind, v.variant) : "";
  const s = v.state === "ok" ? null : stateOf(v, titles);
  return (
    <span
      class="bg-background/60 mr-2 mb-2 inline-flex min-w-28 flex-col rounded-md border px-3 py-1.5 align-top"
      data-kb-stat={`${props.of}:${props.field}`}
    >
      <span class="text-muted-foreground text-[11px] leading-tight font-medium tracking-wide uppercase">
        {label}
        {vs && <span class="ml-1 normal-case">({vs})</span>}
      </span>
      <span class="text-base leading-snug">
        {v.state === "ok" ? (
          <span class={DATA_REF_CLASS} title={sourceText(v.source)}>
            {L.shown(v)}
          </span>
        ) : (
          <KbPlaceholder state={s!.state} title={s!.title} />
        )}
      </span>
    </span>
  );
});
