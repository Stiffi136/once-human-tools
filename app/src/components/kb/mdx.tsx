/**
 * The components of the MDX texts. The files import nothing: the names below are the syntax of
 * the knowledge base (docs/knowledge-base.md).
 */
import { component$, Slot } from "@builder.io/qwik";
import { Link } from "@builder.io/qwik-city";
import { useSpeakLocale } from "qwik-speak";
import type { KbDoc } from "../../content/kb";
import { routePath } from "../../speak-config";
import { EntityLink } from "./kb-entity-link";
import { Quote } from "./kb-quote";
import { Callout, Sources, StatTable } from "./kb-stat-table";
import { Stat, V } from "./kb-value";

/**
 * Links in the text: "/kb/…" and "/data/" become addresses of the page language (with the base
 * path); other addresses open in a new tab.
 */
export const KbA = component$<{ href?: string; id?: string; class?: string }>(
  (props) => {
    const locale = useSpeakLocale();
    const href = props.href ?? "";
    if (href.startsWith("#"))
      return (
        <a href={href} id={props.id} class={props.class}>
          <Slot />
        </a>
      );
    if (href.startsWith("/"))
      return (
        <Link
          href={routePath(locale.lang, href)}
          class="text-primary underline underline-offset-2"
        >
          <Slot />
        </Link>
      );
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        class="text-primary underline underline-offset-2"
      >
        <Slot />
      </a>
    );
  },
);

export const KB_MDX_COMPONENTS = {
  V,
  Stat,
  Quote,
  StatTable,
  EntityLink,
  Callout,
  Sources,
  a: KbA,
};

/** The text of a document (inline component). */
export const KbDocBody = (props: { doc: KbDoc }) => {
  const Content = props.doc.Content;
  return <Content components={KB_MDX_COMPONENTS} />;
};
