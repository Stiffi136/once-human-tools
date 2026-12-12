import { component$, Slot, useSignal, useVisibleTask$ } from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";
import { useSpeakLocale } from "qwik-speak";
import { parseRef } from "../../lib/kb/format";
import type { KbEntitySummary } from "../../lib/kb/resolve";
import { gameLang } from "../../speak-config";
import { kbResolver } from "./kb-client";
import { KbIcon, qualityText } from "./kb-icon";
import { KbMissingBadge, kbStateTitles } from "./kb-states";
import { KbLink } from "./kb-link";
import { kbEntityPath } from "./paths";

export interface EntityLinkProps {
  /** The entity: "item:30152190". */
  of: string;
  /** Show the icon (default true). */
  icon?: boolean;
}

/**
 * A link to the page of an entity with its icon and its current name from the game data.
 * The children are the fallback text without game data: `<EntityLink of="weapon:13910401">Kukri</EntityLink>`.
 */
export const EntityLink = component$<EntityLinkProps>((props) => {
  const locale = useSpeakLocale();
  const titles = kbStateTitles();
  const sum = useSignal<KbEntitySummary | null>(null);
  const state = useSignal<"loading" | "ok" | "no-data" | "missing" | "bad-ref">(
    "loading",
  );

  // eslint-disable-next-line qwik/no-use-visible-task -- the game data is in IndexedDB: browser only
  useVisibleTask$(
    async ({ track }) => {
      const ref = parseRef(track(() => props.of));
      if (!ref) {
        state.value = "bad-ref";
        return;
      }
      const r = await kbResolver();
      if (!r) {
        state.value = "no-data";
        return;
      }
      const s = await r.summary(ref, gameLang(locale.lang));
      sum.value = s;
      state.value = s ? "ok" : "missing";
    },
    { strategy: "document-ready" },
  );

  const ref = parseRef(props.of);
  if (!ref)
    return (
      <span class="text-alert" title={titles.error}>
        <Slot />
      </span>
    );
  const href = kbEntityPath(locale.lang, ref);
  const s = sum.value;
  return (
    <KbLink
      href={href}
      class={cn(
        "decoration-primary/50 hover:decoration-primary inline-flex items-baseline gap-1 font-medium underline underline-offset-2",
        s ? qualityText(s) : "text-foreground",
      )}
      data-kb-link={props.of}
    >
      {props.icon !== false && s && s.icons.length > 0 && (
        <KbIcon
          keyId={props.of}
          icons={s.icons}
          iconStyle={s.iconStyle}
          size="sm"
          class="self-center"
        />
      )}
      {s ? s.name : <Slot />}
      {state.value === "missing" && (
        <KbMissingBadge title={titles.missingEntity} />
      )}
    </KbLink>
  );
});

/** An entity as a row of a list (inline component: icon, name, kind). */
export const KbEntityRow = (props: {
  summary: KbEntitySummary;
  href: string;
  kindLabel?: string;
}) => (
  <KbLink
    href={String(props.href)}
    class="hover:bg-accent/60 flex items-center gap-2.5 rounded-md px-2 py-1.5 transition-colors"
    data-kb-related={`${props.summary.kind}:${props.summary.id}`}
  >
    <KbIcon
      keyId={`${props.summary.kind}:${props.summary.id}`}
      icons={props.summary.icons}
      iconStyle={props.summary.iconStyle}
      size="md"
    />
    <span class="flex min-w-0 flex-col">
      <span
        class={cn("truncate text-sm font-medium", qualityText(props.summary))}
      >
        {props.summary.name}
      </span>
      {props.kindLabel && (
        <span class="text-muted-foreground text-xs">{props.kindLabel}</span>
      )}
    </span>
  </KbLink>
);
