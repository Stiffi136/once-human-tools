import { component$, useSignal, useVisibleTask$ } from "@builder.io/qwik";
import { Link, useLocation } from "@builder.io/qwik-city";
import { cn } from "@qwik-ui/utils";
import { LuBookOpen, LuFileText } from "@qwikest/icons/lucide";
import { inlineTranslate, useSpeakLocale } from "qwik-speak";
import { docsOf, type KbDocKind } from "../../content/kb";
import type { KbKind } from "../../lib/kb/types";
import { kbResolver } from "./kb-client";
import { kbLabels } from "./labels";
import { kbDocPath, kbHome, kbListPath } from "./paths";

/** The groups of the start page and the navigation. */
export const KB_GROUPS: { id: string; kinds: KbKind[] }[] = [
  {
    id: "equipment",
    kinds: ["weapon", "armor", "set", "mod", "calibration", "ammo"],
  },
  { id: "effects", kinds: ["buff", "food", "hide", "deviation"] },
  { id: "enemies", kinds: ["enemy", "dungeon"] },
  { id: "other", kinds: ["item", "unit"] },
  { id: "rules", kinds: ["attr", "formula", "param"] },
];

function groupNames() {
  const t = inlineTranslate();
  return {
    equipment: t("kb.group.equipment@@Equipment"),
    effects: t("kb.group.effects@@Effects"),
    enemies: t("kb.group.enemies@@Enemies and dungeons"),
    other: t("kb.group.other@@Other"),
    rules: t("kb.group.rules@@Game rules"),
  } as Record<string, string>;
}

/** The start page: the kinds by group (with counts from the game data) and the articles. */
export const KbHome = component$(() => {
  const t = inlineTranslate();
  const L = kbLabels();
  const groups = groupNames();
  const locale = useSpeakLocale();
  const counts = useSignal<Partial<Record<KbKind, number>> | null>(null);

  // eslint-disable-next-line qwik/no-use-visible-task -- the game data is in IndexedDB: browser only
  useVisibleTask$(
    async () => {
      const r = await kbResolver();
      if (r)
        counts.value = await r.counts([
          "weapon",
          "mod",
          "armor",
          "set",
          "buff",
          "item",
          "unit",
          "attr",
          "param",
        ]);
    },
    { strategy: "document-ready" },
  );

  const articles = docsOf(locale.lang, "articles");
  const pages = docsOf(locale.lang).filter((d) => d.kind !== "articles");
  return (
    <div class="flex flex-col gap-4" data-kb-home>
      <div class="bg-card flex items-start gap-4 rounded-lg border p-5">
        <span class="bg-primary/15 text-primary flex size-11 shrink-0 items-center justify-center rounded-full">
          <LuBookOpen class="size-5" />
        </span>
        <div class="flex max-w-3xl flex-col gap-1">
          <h1 class="text-xl font-semibold tracking-tight">
            {t("kb.home.title@@Knowledge base")}
          </h1>
          <p class="text-muted-foreground text-sm text-pretty">
            {t(
              "kb.home.intro@@Every weapon, mod, armor part and buff of the game has a page here, made from your own game data. Articles explain mechanics; their values and quotes also come from the game data, in the language of the page.",
            )}
          </p>
        </div>
      </div>

      {articles.length > 0 && (
        <section class="flex flex-col gap-2">
          <h2 class="border-primary border-l-2 pl-2 text-sm font-semibold">
            {L.kinds.articles}
          </h2>
          <div class="grid grid-cols-3 gap-3">
            {articles.map((d) => (
              <Link
                key={d.slug}
                href={kbDocPath(locale.lang, d.kind, d.slug)}
                class="bg-card hover:border-primary/60 flex flex-col gap-1 rounded-lg border p-4 transition-colors"
                data-kb-home-article={d.slug}
              >
                <span class="flex items-center gap-2 text-sm font-medium">
                  <LuFileText class="text-primary size-4" />
                  {d.title}
                </span>
                {d.summary && (
                  <span class="text-muted-foreground text-xs text-pretty">
                    {d.summary}
                  </span>
                )}
              </Link>
            ))}
          </div>
        </section>
      )}

      {KB_GROUPS.map((g) => (
        <section key={g.id} class="flex flex-col gap-2">
          <h2 class="border-primary border-l-2 pl-2 text-sm font-semibold">
            {groups[g.id]}
          </h2>
          <div class="grid grid-cols-3 gap-3 xl:grid-cols-5">
            {g.kinds.map((k) => (
              <Link
                key={k}
                href={kbListPath(locale.lang, k)}
                class="bg-card hover:border-primary/60 flex flex-col gap-1 rounded-lg border p-4 transition-colors"
                data-kb-home-kind={k}
              >
                <span class="flex items-baseline justify-between gap-2">
                  <span class="text-sm font-medium">{L.kinds[k]}</span>
                  {counts.value?.[k] !== undefined && (
                    <span class="text-muted-foreground text-xs tabular-nums">
                      {counts.value[k]}
                    </span>
                  )}
                </span>
                <span class="text-muted-foreground text-xs text-pretty">
                  {L.kindInfo[k]}
                </span>
              </Link>
            ))}
          </div>
        </section>
      ))}

      {pages.length > 0 && (
        <section class="flex flex-col gap-2">
          <h2 class="border-primary border-l-2 pl-2 text-sm font-semibold">
            {t("kb.home.pagesWithText@@Pages with an article")}
          </h2>
          <div class="flex flex-wrap gap-2">
            {pages.map((d) => (
              <Link
                key={`${d.kind}/${d.slug}`}
                href={kbDocPath(locale.lang, d.kind, d.slug)}
                class="bg-card hover:border-primary/60 rounded-md border px-3 py-1.5 text-sm"
              >
                {d.title}
                <span class="text-muted-foreground ml-1.5 text-xs">
                  {L.kind[d.kind]}
                </span>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
});

/** The navigation of the knowledge base (left column). */
export const KbSidebar = component$(() => {
  const t = inlineTranslate();
  const L = kbLabels();
  const groups = groupNames();
  const locale = useSpeakLocale();
  const loc = useLocation();
  const here = loc.url.pathname;
  const item = (href: string, label: string, active: boolean) => (
    <Link
      key={href}
      href={href}
      class={cn(
        "rounded-sm px-2 py-1 text-sm transition-colors",
        active
          ? "bg-accent text-foreground font-medium"
          : "text-muted-foreground hover:text-foreground",
      )}
      aria-current={active ? "page" : undefined}
    >
      {label}
    </Link>
  );
  const home = kbHome(locale.lang);
  const kindPath = (k: KbDocKind) => kbListPath(locale.lang, k);
  return (
    <nav
      class="flex flex-col gap-3"
      aria-label={t("kb.home.title@@Knowledge base")}
      data-kb-nav
    >
      <div class="flex flex-col">
        {item(home, t("kb.home.title@@Knowledge base"), here === home)}
        {item(
          kindPath("articles"),
          L.kinds.articles,
          here.startsWith(kindPath("articles")),
        )}
      </div>
      {KB_GROUPS.map((g) => (
        <div key={g.id} class="flex flex-col">
          <span class="text-muted-foreground/70 px-2 pb-0.5 text-[11px] font-medium tracking-wide uppercase">
            {groups[g.id]}
          </span>
          {g.kinds.map((k) =>
            item(kindPath(k), L.kinds[k], here.startsWith(kindPath(k))),
          )}
        </div>
      ))}
    </nav>
  );
});
