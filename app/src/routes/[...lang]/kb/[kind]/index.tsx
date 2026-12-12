import { component$, useSignal, useVisibleTask$ } from "@builder.io/qwik";
import {
  useLocation,
  type DocumentHead,
  type StaticGenerateHandler,
} from "@builder.io/qwik-city";
import { inlineTranslate, useSpeakLocale } from "qwik-speak";
import { docOfEntity } from "../../../../content/kb";
import { KbEntity } from "../../../../components/kb/kb-entity";
import { KbArticleList, KbList } from "../../../../components/kb/kb-list";
import { KbDocBody } from "../../../../components/kb/mdx";
import { Skeleton } from "../../../../components/ui";
import { KB_KINDS, isKbKind } from "../../../../lib/kb/types";
import { config } from "../../../../speak-config";

/**
 * The list of a kind (/kb/weapon/) and the automatic page of an entity (/kb/weapon/?id=13910401).
 * The game data is only in the browser, so the page reads the id there: one static page per kind.
 */
export default component$(() => {
  const loc = useLocation();
  const locale = useSpeakLocale();
  const kind = loc.params.kind;
  // undefined: not read yet (the static page), null: the list
  const id = useSignal<string | null | undefined>(undefined);

  // eslint-disable-next-line qwik/no-use-visible-task -- the query of a static page exists only in the browser
  useVisibleTask$(
    ({ track }) => {
      const url = track(() => loc.url);
      const w = window.location;
      // first load: the location of the static page has no query; after a navigation loc.url has it
      const params =
        url.search || w.pathname !== url.pathname
          ? url.searchParams
          : new URLSearchParams(w.search);
      id.value = params.get("id");
    },
    { strategy: "document-ready" },
  );

  if (kind === "articles") return <KbArticleList />;
  const shownId = id.value;
  if (shownId === undefined)
    return (
      <div class="flex flex-col gap-4" aria-busy="true">
        <Skeleton class="h-24 w-full rounded-lg" />
        <Skeleton class="h-64 w-full rounded-lg" />
      </div>
    );
  if (shownId && isKbKind(kind)) {
    const doc = docOfEntity({ kind, id: shownId }, locale.lang);
    return (
      <KbEntity
        key={`${kind}:${shownId}`}
        kind={kind}
        id={shownId}
        hasArticle={!!doc}
        fallbackTitle={doc?.title}
      >
        {doc && <KbDocBody doc={doc} />}
      </KbEntity>
    );
  }
  return <KbList key={kind} kind={kind} />;
});

/** One static page per language and kind (and the list of the articles). */
export const onStaticGenerate: StaticGenerateHandler = () => ({
  params: config.supportedLocales.flatMap((locale) =>
    [...KB_KINDS, "articles"].map((kind) => ({
      lang: locale.lang !== config.defaultLocale.lang ? locale.lang : ".",
      kind,
    })),
  ),
});

export const head: DocumentHead = () => {
  const t = inlineTranslate();
  return { title: t("kb.head.title@@Once Human – Knowledge base") };
};
