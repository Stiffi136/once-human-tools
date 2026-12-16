import { component$ } from "@builder.io/qwik";
import { inlineTranslate } from "qwik-speak";
import { findDoc } from "../../content/kb";
import { refKey } from "../../lib/kb/format";
import { EntityLink } from "./kb-entity-link";
import { KbArticlePage, KbCard, KbPageTitle } from "./kb-layouts";
import { kbLabels } from "./labels";
import { KbDocBody } from "./mdx";
import { kbHome, kbListPath } from "./paths";

/**
 * An article: title, tags, the MDX text, the related entities of the frontmatter. Props are
 * plain strings (a document holds its MDX function, which cannot be serialized).
 */
export const KbArticle = component$<{
  kind: string;
  slug: string;
  lang: string;
}>((props) => {
  const t = inlineTranslate();
  const L = kbLabels();
  const d = findDoc(props.kind, props.slug, props.lang);
  if (!d) return null;
  return (
    <KbArticlePage>
      <div q:slot="head" class="flex flex-col gap-2" data-kb-article={d.slug}>
        <KbPageTitle
          kind={L.kind.articles}
          title={d.title}
          sub={d.summary || undefined}
          crumbs={[
            {
              href: kbHome(props.lang),
              label: t("kb.home.title@@Knowledge base"),
            },
            {
              href: kbListPath(props.lang, "articles"),
              label: L.kinds.articles,
            },
          ]}
        />
        {d.tags.length > 0 && (
          <div class="flex flex-wrap gap-1.5">
            {d.tags.map((tag) => (
              <span
                key={tag}
                class="bg-muted text-muted-foreground rounded-sm px-1.5 py-0.5 text-xs"
              >
                {tag}
              </span>
            ))}
          </div>
        )}
      </div>
      <KbDocBody doc={d} />
      <div q:slot="aside" class="flex flex-col gap-4">
        {d.related.length > 0 && (
          <KbCard title={t("kb.entity.related@@Related")}>
            <ul class="flex flex-col gap-1.5 text-sm">
              {d.related.map((r) => (
                <li key={refKey(r)}>
                  <EntityLink of={refKey(r)}>{refKey(r)}</EntityLink>
                  <span class="text-muted-foreground ml-1.5 text-xs">
                    {L.kind[r.kind]}
                  </span>
                </li>
              ))}
            </ul>
          </KbCard>
        )}
        <p class="text-muted-foreground px-1 font-mono text-[11px] break-all">
          {d.file}
        </p>
      </div>
    </KbArticlePage>
  );
});
