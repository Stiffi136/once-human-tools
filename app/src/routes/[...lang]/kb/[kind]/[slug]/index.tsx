import { component$ } from "@builder.io/qwik";
import {
  useLocation,
  type DocumentHead,
  type StaticGenerateHandler,
} from "@builder.io/qwik-city";
import { inlineTranslate, useSpeakLocale } from "qwik-speak";
import { KB_DOCS, findDoc } from "../../../../../content/kb";
import { KbArticle } from "../../../../../components/kb/kb-article";
import { KbEntity } from "../../../../../components/kb/kb-entity";
import { KbDocBody } from "../../../../../components/kb/mdx";
import { config } from "../../../../../speak-config";

/** A page with an MDX text: an article (/kb/articles/<slug>/) or an entity page (/kb/weapon/kukri/). */
export default component$(() => {
  const t = inlineTranslate();
  const loc = useLocation();
  const locale = useSpeakLocale();
  const doc = findDoc(loc.params.kind, loc.params.slug, locale.lang);
  if (!doc)
    return (
      <p class="text-muted-foreground">
        {t("kb.notFound@@This page does not exist.")}
      </p>
    );
  const key = `${doc.kind}/${doc.slug}/${doc.lang}`;
  if (!doc.entity)
    return (
      <KbArticle
        key={key}
        kind={String(doc.kind)}
        slug={String(doc.slug)}
        lang={String(doc.lang)}
      />
    );
  return (
    <KbEntity
      key={key}
      kind={String(doc.entity.kind)}
      id={String(doc.entity.id)}
      fallbackTitle={String(doc.title)}
      hasArticle
    >
      <KbDocBody doc={doc} />
    </KbEntity>
  );
});

/** One static page per text and language (a language without its own file shows the English one). */
export const onStaticGenerate: StaticGenerateHandler = () => {
  const pages = new Set(KB_DOCS.map((d) => `${d.kind}/${d.slug}`));
  return {
    params: config.supportedLocales.flatMap((locale) =>
      [...pages].map((p) => {
        const [kind, slug] = p.split("/");
        return {
          lang: locale.lang !== config.defaultLocale.lang ? locale.lang : ".",
          kind,
          slug,
        };
      }),
    ),
  };
};

export const head: DocumentHead = ({ params }) => {
  const doc = findDoc(params.kind, params.slug, params.lang || "en");
  return {
    title: doc ? `${doc.title} – Once Human Tools` : "Once Human Tools",
    meta: doc?.summary ? [{ name: "description", content: doc.summary }] : [],
  };
};
