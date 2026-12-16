import { component$, Slot, useSignal, useVisibleTask$ } from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";
import { LuDatabase, LuQuote } from "@qwikest/icons/lucide";
import { inlineTranslate, useSpeakLocale } from "qwik-speak";
import type { KbEntityView } from "../../lib/kb/resolve";
import { isKbKind, type KbKind, type KbVariantKey } from "../../lib/kb/types";
import { gameLang } from "../../speak-config";
import { GameText } from "../calculator/game-text";
import { Skeleton } from "../ui";
import { kbResolver } from "./kb-client";
import { KbEntityRow } from "./kb-entity-link";
import { KbIcon, qualityText } from "./kb-icon";
import { KbCard, KbEntityPage, KbPageTitle } from "./kb-layouts";
import { KbMissingBadge, kbStateTitles } from "./kb-states";
import {
  GridView,
  SourcesView,
  StatTableView,
  StatTilesView,
} from "./kb-stat-table";
import { sourceText } from "./kb-value";
import { kbLabels } from "./labels";
import { kbEntityPath, kbHome, kbListPath } from "./paths";
import { ITEM_QUALITY, MOD_QUALITY, qualityOf } from "../common/quality";

export interface KbEntityProps {
  kind: string;
  id: string;
  /** Title without game data (the title of the MDX text), else the id. */
  fallbackTitle?: string;
  /** The page has an MDX text (the default slot). */
  hasArticle?: boolean;
}

const range = (xs: number[] | undefined): string =>
  !xs || !xs.length
    ? ""
    : xs.length === 1
      ? String(xs[0])
      : `${Math.min(...xs)}–${Math.max(...xs)}`;

/**
 * The automatic page of an entity: header, values, tables, game texts, related entities and
 * sources from the registry; the MDX text of the page (if any) in the default slot.
 */
export const KbEntity = component$<KbEntityProps>((props) => {
  const t = inlineTranslate();
  const L = kbLabels();
  const titles = kbStateTitles();
  const locale = useSpeakLocale();
  const view = useSignal<KbEntityView | null>(null);
  const state = useSignal<"loading" | "ok" | "no-data" | "missing" | "error">(
    "loading",
  );

  // eslint-disable-next-line qwik/no-use-visible-task -- the game data is in IndexedDB: browser only
  useVisibleTask$(
    async ({ track }) => {
      const kind = track(() => props.kind);
      const id = track(() => props.id);
      if (!isKbKind(kind) || !id) {
        state.value = "error";
        return;
      }
      state.value = "loading";
      const r = await kbResolver();
      if (!r) {
        state.value = "no-data";
        return;
      }
      const v = await r.entity({ kind, id }, gameLang(locale.lang));
      view.value = v;
      state.value = v ? "ok" : "missing";
      // the static page of /kb/<kind>/?id= has the title of the list
      if (v) document.title = `${v.name} – Once Human Tools`;
    },
    { strategy: "document-ready" },
  );

  const kind = (isKbKind(props.kind) ? props.kind : "item") as KbKind;
  const v = view.value;
  const st = state.value;
  const name =
    st === "ok" && v
      ? v.name
      : st === "loading" && !props.fallbackTitle
        ? "…"
        : (props.fallbackTitle ?? `${props.kind}:${props.id}`);
  const ranges = v
    ? (["tier", "star", "level"] as KbVariantKey[])
        .filter((k) => (v.ranges[k]?.length ?? 0) > 1)
        .map((k) => {
          const xs = v.ranges[k]!;
          const label = L.variant(kind, k, 0).replace(/0$/, "").trim();
          return `${label} ${range(xs)}`;
        })
        .join(" · ")
    : "";
  const entityKey = `${props.kind}:${props.id}`;
  const typeText = st === "ok" && v?.type ? L.shown(v.type) : "";
  // the rarity as a badge in the game's colour (items: also "common"; mods have none of their own)
  const rarity =
    st === "ok" && v?.qualityScale
      ? {
          quality: v.quality,
          label: L.shown({
            text: String(v.quality),
            enumKey: `quality.${v.qualityScale === "mod" ? v.quality - 1 : v.quality}`,
          }),
          text: qualityText(v),
          dot: qualityOf(
            v.qualityScale === "mod" ? MOD_QUALITY : ITEM_QUALITY,
            v.quality,
          ).dot,
        }
      : null;

  return (
    <KbEntityPage>
      <div
        q:slot="head"
        class="flex items-center gap-4"
        data-kb-entity={entityKey}
        data-kb-state={st}
      >
        {st === "ok" && v ? (
          <KbIcon
            keyId={entityKey}
            icons={v.icons}
            iconStyle={v.iconStyle}
            size="lg"
          />
        ) : (
          <span class="bg-muted/50 flex h-20 w-20 shrink-0 items-center justify-center rounded-md">
            {st === "loading" && <Skeleton class="size-full" />}
          </span>
        )}
        <div class="flex min-w-0 flex-1 flex-col gap-1">
          <KbPageTitle
            kind={L.kind[kind]}
            title={name}
            crumbs={[
              {
                href: kbHome(locale.lang),
                label: t("kb.home.title@@Knowledge base"),
              },
              { href: kbListPath(locale.lang, kind), label: L.kinds[kind] },
            ]}
          />
          <div class="text-muted-foreground flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
            {typeText && (
              <span class="text-foreground text-sm" data-kb-entity-type>
                {typeText}
              </span>
            )}
            {rarity && (
              <span
                class={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-medium",
                  rarity.text,
                )}
                data-kb-entity-rarity={rarity.quality}
              >
                <span class={cn("size-2 rounded-full", rarity.dot)} />
                {rarity.label}
              </span>
            )}
            {ranges && <span>{ranges}</span>}
            <span class="font-mono opacity-80">{entityKey}</span>
            {st === "missing" && (
              <KbMissingBadge title={titles.missingEntity} />
            )}
          </div>
        </div>
      </div>

      <div q:slot="stats" class="flex flex-col gap-4">
        {st === "loading" && <Skeleton class="h-40 w-full rounded-lg" />}
        {st === "no-data" && (
          <div
            class="bg-card flex items-center gap-4 rounded-lg border px-4 py-4"
            data-kb-empty="no-data"
          >
            <span class="bg-primary/10 text-primary flex size-10 shrink-0 items-center justify-center rounded-full">
              <LuDatabase class="size-5" />
            </span>
            <p class="text-muted-foreground flex-1 text-sm text-pretty">
              {t(
                "kb.entity.noData@@The values, tables and game texts of this page come from your own game data. Read it once on the data page.",
              )}
            </p>
          </div>
        )}
        {st === "missing" && (
          <div
            class="bg-card rounded-lg border border-amber-500/40 px-4 py-3 text-sm"
            data-kb-empty="missing"
          >
            {t(
              "kb.entity.missing@@This entity is not in your game data. A game update may have removed or renamed it; the text below can be out of date.",
            )}
          </div>
        )}
        {st === "error" && (
          <div class="bg-card text-alert rounded-lg border px-4 py-3 text-sm">
            {titles.error}
          </div>
        )}
        {st === "ok" && v && v.stats.length > 0 && (
          <KbCard title={t("kb.entity.values@@Values")}>
            <StatTilesView kind={kind} stats={[...v.stats]} L={L} />
          </KbCard>
        )}
        {st === "ok" && v && v.tables.length > 0 && (
          <div
            class={cn(
              "grid items-start gap-4",
              v.tables.length > 1 && "2xl:grid-cols-2",
            )}
          >
            {v.tables.map((x) => (
              <StatTableView
                key={`${entityKey}:${x.id}`}
                kind={kind}
                table={{ ...x }}
                L={L}
              />
            ))}
          </div>
        )}
        {st === "ok" && v && v.grids.length > 0 && (
          <div
            class={cn(
              "grid items-start gap-4",
              v.grids.length > 1 && "xl:grid-cols-2",
            )}
          >
            {v.grids.map((x) => (
              <GridView
                key={`${entityKey}:${x.id}`}
                kind={kind}
                grid={{ ...x, rows: x.rows.map((r) => [...r]) }}
                lang={locale.lang}
                L={L}
              />
            ))}
          </div>
        )}
      </div>

      <div q:slot="text" class="empty:hidden">
        {st === "ok" && v && v.texts.length > 0 && (
          <KbCard title={t("kb.entity.gameTexts@@Game texts")}>
            <div class="flex flex-col gap-4">
              {v.texts.map((x) => (
                <div
                  key={`${entityKey}:${x.id}`}
                  class="border-primary/40 flex flex-col gap-1 border-l-2 pl-3"
                  data-kb-text={x.id}
                >
                  <h3 class="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                    {L.text(kind, x.id)}
                  </h3>
                  <GameText
                    key={`${entityKey}:${x.id}`}
                    view={{
                      paragraphs: [...x.rich.paragraphs],
                      tips: { ...x.rich.tips },
                      fallback: x.rich.fallback,
                    }}
                    bullets={x.rich.paragraphs.length > 1}
                    class="text-sm leading-relaxed"
                  />
                  {x.source && (
                    <p class="text-muted-foreground flex items-center gap-1.5 font-mono text-[11px]">
                      <LuQuote class="size-3 shrink-0" />
                      {sourceText(x.source)}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </KbCard>
        )}
      </div>

      <div q:slot="article" class="empty:hidden">
        {props.hasArticle && (
          <section class="bg-card rounded-lg border px-6 py-5" data-kb-article>
            <div class="kb-prose">
              <Slot />
            </div>
          </section>
        )}
      </div>

      <div q:slot="related" class="empty:hidden">
        {st === "ok" && v && v.related.length > 0 && (
          <KbCard
            title={t("kb.entity.related@@Related")}
            count={v.related.length}
          >
            <div class="-mx-2 -my-1 flex flex-col">
              {v.related.map((x) => (
                <KbEntityRow
                  key={`${x.kind}:${x.id}`}
                  summary={{ ...x }}
                  href={kbEntityPath(locale.lang, { kind: x.kind, id: x.id })}
                  kindLabel={L.kind[x.kind]}
                />
              ))}
            </div>
          </KbCard>
        )}
      </div>

      <div q:slot="sources" class="empty:hidden">
        {st === "ok" && v && (
          <KbCard title={t("kb.sources.title@@Sources")}>
            <SourcesView sources={[...v.sources]} />
          </KbCard>
        )}
      </div>
    </KbEntityPage>
  );
});
