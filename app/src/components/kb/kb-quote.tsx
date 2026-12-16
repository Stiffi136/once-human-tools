import { component$, useSignal, useVisibleTask$ } from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";
import { LuQuote } from "@qwikest/icons/lucide";
import { inlineTranslate, useSpeakLocale } from "qwik-speak";
import { parseRef } from "../../lib/kb/format";
import type { KbQuoteView } from "../../lib/kb/resolve";
import { gameLang } from "../../speak-config";
import {
  FALLBACK_NOTE_CLASS,
  GameText,
  englishTextNote,
} from "../calculator/game-text";
import { kbResolver } from "./kb-client";
import { KbMissingBadge, kbStateTitles } from "./kb-states";
import { sourceText } from "./kb-value";

export interface QuoteProps {
  /** A text of an entity: `of="buff:590002400" text="desc"` (texts: docs/knowledge-base.md). */
  of?: string;
  text?: string;
  /** Or a cell of a table: `table="item_data" row="10910401" column="short_desc"`. */
  table?: string;
  row?: string;
  column?: string;
  /** Or a key of the translation tables (the Chinese source text): fragile, last resort. */
  tkey?: string;
  tier?: number;
  star?: number;
  level?: number;
  /** In a line of text: “…” without the box. */
  inline?: boolean;
  /** One bullet per paragraph, as in the game's item panel. */
  bullets?: boolean;
}

type Loaded =
  | KbQuoteView
  | { state: "loading" }
  | { state: "no-data" }
  | { state: "bad-ref" };

/** Where the quote comes from, before the data is read. */
function declaredSource(p: QuoteProps): string {
  if (p.of) return `${p.of} · ${p.text ?? ""}`;
  if (p.table) return [p.table, p.row, p.column].filter(Boolean).join(" · ");
  return p.tkey ? `translate · ${p.tkey}` : "";
}

/**
 * A game text in the language of the page, with the game's highlights (numbers, keywords with
 * their explanation) and its source. `<Quote of="buff:590002400" text="desc" />`.
 */
export const Quote = component$<QuoteProps>((props) => {
  const t = inlineTranslate();
  const titles = kbStateTitles();
  const locale = useSpeakLocale();
  const res = useSignal<Loaded>({ state: "loading" });

  // eslint-disable-next-line qwik/no-use-visible-task -- the game data is in IndexedDB: browser only
  useVisibleTask$(
    async ({ track }) => {
      const p = track(() => ({
        of: props.of,
        text: props.text,
        table: props.table,
        row: props.row,
        column: props.column,
        tkey: props.tkey,
        v: { tier: props.tier, star: props.star, level: props.level },
      }));
      const ref = parseRef(p.of);
      const bad = p.of
        ? !ref || !p.text
        : p.table
          ? !p.row || !p.column
          : !p.tkey;
      if (bad) {
        res.value = { state: "bad-ref" };
        return;
      }
      const r = await kbResolver();
      if (!r) {
        res.value = { state: "no-data" };
        return;
      }
      const lang = gameLang(locale.lang);
      res.value = ref
        ? await r.text(ref, p.text!, p.v, lang)
        : p.table
          ? await r.cell(p.table, p.row!, p.column!, lang)
          : await r.translation(p.tkey!, lang);
    },
    { strategy: "document-ready" },
  );

  const v = res.value;
  const source =
    v.state === "ok" ? sourceText(v.source) : declaredSource(props);
  const missing =
    v.state === "missing-entity" || v.state === "missing-value"
      ? titles.missingEntity
      : v.state === "unknown-field" || v.state === "bad-ref"
        ? titles.error
        : "";

  // the language of the page has no text: the English one with a note
  const english = v.state === "ok" && v.rich.fallback ? englishTextNote() : "";
  if (props.inline)
    return v.state === "ok" ? (
      <>
        <q class="text-foreground italic" title={source} data-kb-quote={source}>
          {v.plain}
        </q>
        {english && (
          <span class={cn(FALLBACK_NOTE_CLASS, "ml-1")} data-game-text-fallback>
            {english}
          </span>
        )}
      </>
    ) : (
      <span
        class={cn(
          "text-muted-foreground cursor-help italic",
          missing && "text-alert",
        )}
        title={missing || titles.noData}
        data-kb-quote-state={v.state}
      >
        “…”
      </span>
    );

  return (
    <figure
      class="bg-background/60 my-4 rounded-md border border-l-2 border-l-amber-500/70 px-4 py-3"
      data-kb-quote={source}
      data-kb-quote-state={v.state}
    >
      {v.state === "ok" ? (
        <GameText
          view={v.rich}
          bullets={props.bullets}
          class="text-sm leading-relaxed"
        />
      ) : v.state === "loading" ? (
        <div
          class="flex flex-col gap-1.5"
          role="status"
          aria-label={titles.loading}
        >
          <span class="bg-muted h-3.5 w-3/4 animate-pulse rounded-sm" />
          <span class="bg-muted h-3.5 w-1/2 animate-pulse rounded-sm" />
        </div>
      ) : (
        <p
          class={cn(
            "text-muted-foreground text-sm italic",
            missing === titles.error && "text-alert",
          )}
        >
          {v.state === "no-data"
            ? t(
                "kb.quote.noData@@Game text from your game data (load the game data to read it).",
              )
            : missing}
          {(v.state === "missing-entity" || v.state === "missing-value") && (
            <KbMissingBadge title={missing} />
          )}
        </p>
      )}
      <figcaption class="text-muted-foreground mt-2 flex items-center gap-1.5 text-[11px]">
        <LuQuote class="size-3 shrink-0" />
        <span>{t("kb.quote.label@@Game text")}</span>
        {props.tkey ? (
          // a translation key is the Chinese source text: the table here, the key as the tooltip
          <span class="cursor-help font-mono opacity-80" title={source}>
            {`${source.split(" · ")[0]} · ${t("kb.quote.key@@text key")}`}
          </span>
        ) : (
          <span class="font-mono opacity-80">{source}</span>
        )}
        {v.state === "ok" && v.origin === "source" && (
          <KbMissingBadge title={titles.missingEntity} />
        )}
      </figcaption>
    </figure>
  );
});
