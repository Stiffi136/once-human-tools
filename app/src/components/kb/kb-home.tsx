import { component$, useSignal, useVisibleTask$ } from "@builder.io/qwik";
import { Link, useLocation } from "@builder.io/qwik-city";
import { cn } from "@qwik-ui/utils";
import { LuBookOpen, LuFileText } from "@qwikest/icons/lucide";
import { KbKindIcon } from "./kb-kind-icon";
import { inlineTranslate, useSpeakLocale } from "qwik-speak";
import { docsOf, type KbDocKind } from "../../content/kb";
import type { KbKind } from "../../lib/kb/types";
import { SITE_KB_COUNTS, siteCountsHold } from "../../lib/kb/site-counts";
import type { KbSourceInfo } from "../../lib/kb/source";
import { KB_SOURCE, kbResolver } from "./kb-client";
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

/**
 * The start page: the kinds by group (with counts from the game data) and the articles. The counts
 * of the build's snapshot are a constant of the build (lib/kb/site-counts.ts): with that data in use
 * the page loads no pack of the snapshot.
 */
export const KbHome = component$(() => {
  const t = inlineTranslate();
  const L = kbLabels();
  const groups = groupNames();
  const locale = useSpeakLocale();
  // the counts of the build's snapshot are in the page (no request); other data counts itself
  const counts = useSignal<Partial<Record<KbKind, number>> | null>(
    SITE_KB_COUNTS ? { ...SITE_KB_COUNTS.counts } : null,
  );

  // eslint-disable-next-line qwik/no-use-visible-task -- the game data is in IndexedDB: browser only
  useVisibleTask$(
    async () => {
      let info: KbSourceInfo | null = null;
      try {
        info = await KB_SOURCE.info();
      } catch {
        info = null;
      }
      if (siteCountsHold(SITE_KB_COUNTS, info)) return;
      counts.value = null;
      // another snapshot than the build's (an old page after a new deploy): no numbers rather than
      // megabytes of downloads for them; own data is in IndexedDB (no download)
      if (!info || (info.origin === "snapshot" && SITE_KB_COUNTS)) return;
      const r = await kbResolver();
      if (!r) return;
      // one kind after the other, each in an idle moment: the page stays responsive while the
      // loaders of all kinds run (the lists open faster afterwards)
      const got: Partial<Record<KbKind, number>> = {};
      for (const k of KB_GROUPS.flatMap((g) => g.kinds)) {
        await new Promise<void>((done) =>
          typeof requestIdleCallback === "function"
            ? requestIdleCallback(() => done(), { timeout: 500 })
            : setTimeout(done, 0),
        );
        Object.assign(got, await r.counts([k]));
        counts.value = { ...got };
      }
    },
    { strategy: "document-ready" },
  );

  const articles = docsOf(locale.lang, "articles");
  const pages = docsOf(locale.lang).filter((d) => d.kind !== "articles");
  const fmt = new Intl.NumberFormat(locale.lang);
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
                class="group bg-card hover:border-primary/60 flex flex-col gap-1.5 rounded-lg border p-4 transition-colors"
                data-kb-home-kind={k}
              >
                <span class="flex items-center gap-2">
                  <span class="bg-primary/10 text-primary flex size-7 shrink-0 items-center justify-center rounded-md">
                    <KbKindIcon kind={k} />
                  </span>
                  <span class="min-w-0 flex-1 truncate text-sm font-medium">
                    {L.kinds[k]}
                  </span>
                  {counts.value?.[k] !== undefined && (
                    <span
                      class="bg-muted text-muted-foreground rounded-full px-1.5 py-0.5 text-[11px] leading-none tabular-nums"
                      data-kb-home-count={k}
                    >
                      {fmt.format(counts.value[k] ?? 0)}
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
                class="bg-card hover:border-primary/60 inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm transition-colors"
              >
                <span class="text-primary">
                  <KbKindIcon kind={d.kind} class="size-3.5" />
                </span>
                {d.title}
                <span class="text-muted-foreground text-xs">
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
  const item = (
    href: string,
    label: string,
    active: boolean,
    kind: KbDocKind | "home",
  ) => (
    <Link
      key={href}
      href={href}
      class={cn(
        "group relative flex items-center gap-2 rounded-md px-2 py-1 text-sm transition-colors",
        active
          ? "bg-accent text-foreground font-medium"
          : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
      )}
      aria-current={active ? "page" : undefined}
      data-kb-nav-item={kind}
    >
      {active && (
        <span class="bg-primary absolute top-1.5 bottom-1.5 -left-px w-0.5 rounded-full" />
      )}
      <span
        class={cn(
          "shrink-0",
          active
            ? "text-primary"
            : "text-muted-foreground/70 group-hover:text-foreground",
        )}
      >
        <KbKindIcon kind={kind} />
      </span>
      <span class="truncate">{label}</span>
    </Link>
  );
  const home = kbHome(locale.lang);
  const kindPath = (k: KbDocKind) => kbListPath(locale.lang, k);
  return (
    <nav
      class="bg-card/60 flex flex-col gap-3 rounded-lg border p-2"
      aria-label={t("kb.home.title@@Knowledge base")}
      data-kb-nav
    >
      <div class="flex flex-col gap-px">
        {item(home, t("kb.home.overview@@Overview"), here === home, "home")}
        {item(
          kindPath("articles"),
          L.kinds.articles,
          here.startsWith(kindPath("articles")),
          "articles",
        )}
      </div>
      {KB_GROUPS.map((g) => (
        <div key={g.id} class="flex flex-col gap-px">
          <span class="text-muted-foreground/70 px-2 pb-1 text-[11px] font-medium tracking-wide uppercase">
            {groups[g.id]}
          </span>
          {g.kinds.map((k) =>
            item(kindPath(k), L.kinds[k], here.startsWith(kindPath(k)), k),
          )}
        </div>
      ))}
    </nav>
  );
});
