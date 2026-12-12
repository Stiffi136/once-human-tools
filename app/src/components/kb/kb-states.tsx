import { component$, useSignal, useVisibleTask$ } from "@builder.io/qwik";
import { Link } from "@builder.io/qwik-city";
import { cn } from "@qwik-ui/utils";
import { LuDatabase } from "@qwikest/icons/lucide";
import { inlineTranslate, useFormatDate, useSpeakLocale } from "qwik-speak";
import type { KbSourceInfo } from "../../lib/kb/source";
import { routePath } from "../../speak-config";
import { buttonVariants } from "../ui";
import { KB_SOURCE } from "./kb-client";

/**
 * The states of a value or a text that is not shown (all components use the same marks):
 *   loading   the game data is being read
 *   no-data   this browser has no game data (text and structure stay readable)
 *   missing   the entity or the value is not in this data version (changed by an update?)
 *   error     the article names a field, a kind or a reference that does not exist (kb:check)
 */
export type KbState = "loading" | "no-data" | "missing" | "error";

/** A placeholder for a value in a line of text (inline component). */
export const KbPlaceholder = (props: {
  state: KbState;
  title: string;
  label?: string;
}) => {
  if (props.state === "loading")
    return (
      <span
        class="bg-muted inline-block h-3.5 w-8 animate-pulse rounded-sm align-middle"
        role="status"
        aria-label={props.title}
        data-kb-state="loading"
      />
    );
  return (
    <span
      title={props.title}
      data-kb-state={props.state}
      class={cn(
        "cursor-help tabular-nums underline decoration-dotted underline-offset-2",
        props.state === "error"
          ? "text-alert decoration-alert"
          : "text-muted-foreground decoration-zinc-500",
      )}
    >
      {props.label ?? "—"}
      {props.state === "missing" && <KbMissingBadge title={props.title} />}
    </span>
  );
};

/** A small badge: not in this data version. */
export const KbMissingBadge = (props: { title: string }) => {
  const t = inlineTranslate();
  return (
    <span
      title={props.title}
      class="ml-1 inline-block rounded-sm border border-amber-500/40 bg-amber-500/10 px-1 align-middle text-[10px] leading-4 font-medium text-amber-300 no-underline"
    >
      {t("kb.state.missingBadge@@not in your data")}
    </span>
  );
};

/** The texts of the states (titles of the placeholders). */
export function kbStateTitles() {
  const t = inlineTranslate();
  return {
    loading: t("kb.state.loading@@Reading the game data …"),
    noData: t(
      "kb.state.noData@@Read your game data on the data page to see this value.",
    ),
    missingEntity: t(
      "kb.state.missingEntity@@Not in your game data: a game update may have removed or changed it.",
    ),
    missingValue: t("kb.state.missingValue@@Your game data has no value here."),
    error: t(
      "kb.state.error@@Wrong reference in the article (run npm run kb:check).",
    ),
  };
}

/**
 * The data in use, above the knowledge base pages: a call to read the game data when this
 * browser has none, else a quiet line with the game version.
 */
export const KbDataBanner = component$(() => {
  const t = inlineTranslate();
  const fd = useFormatDate();
  const locale = useSpeakLocale();
  const dataPath = routePath(locale.lang, "/data/");
  const info = useSignal<KbSourceInfo | null | undefined>(undefined);

  // eslint-disable-next-line qwik/no-use-visible-task -- IndexedDB: browser only
  useVisibleTask$(
    async () => {
      try {
        info.value = await KB_SOURCE.info();
      } catch {
        info.value = null;
      }
    },
    { strategy: "document-ready" },
  );

  const i = info.value;
  if (i === undefined) return <div class="h-0" aria-hidden="true" />;
  if (i === null)
    return (
      <div
        role="status"
        data-kb-banner="no-data"
        class="flex items-center gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-sm text-amber-100"
      >
        <LuDatabase class="size-4 shrink-0 text-amber-300" />
        <p class="flex-1 text-pretty">
          {t(
            "kb.banner.noData@@The values and game texts come from your own game data. Without it you see the text and the structure; values show as —.",
          )}
        </p>
        <Link
          href={dataPath}
          class={cn(
            buttonVariants({ size: "sm" }),
            "h-7 shrink-0 gap-1.5 px-3 text-xs",
          )}
        >
          <LuDatabase class="size-3.5" />
          {t("kb.banner.load@@Load game data")}
        </Link>
      </div>
    );
  const svn = i.svn ?? "?";
  const date = i.date ? fd(i.date, { dateStyle: "medium" }) : "";
  // the snapshot of the site or the visitor's own data (lib/data-source.ts)
  const fromSite = i.origin === "snapshot";
  return (
    <p
      class="text-muted-foreground text-xs"
      data-kb-banner="data"
      data-origin={i.origin}
    >
      {fromSite
        ? t(
            "kb.banner.dataSite@@Values from the game data of this site: version {{svn}} from {{date}}. Read your own game data on the data page to get newer values.",
            {
              svn: svn,
              date: date,
            },
          )
        : t(
            "kb.banner.data@@Values from your game data: version {{svn}}, read on {{date}}.",
            {
              svn: svn,
              date: date,
            },
          )}
    </p>
  );
});
