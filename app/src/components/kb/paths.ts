/**
 * Addresses of the knowledge base pages (with the base path and the language):
 *   /kb/                       start page
 *   /kb/<kind>/                list of a kind (/kb/articles/: the articles)
 *   /kb/<kind>/?id=<id>        automatic page of an entity (the data is only in the browser)
 *   /kb/<kind>/<slug>/         an entity page with a text, or an article (kind "articles")
 */
import { docOfEntity, type KbDocKind } from "../../content/kb";
import type { KbKind, KbRef } from "../../lib/kb/types";
import { routes } from "../../site-routes";
import { routePath } from "../../speak-config";

export const kbHome = (lang: string): string => routes.kb(lang);

export const kbListPath = (lang: string, kind: KbDocKind): string =>
  routePath(lang, `/kb/${kind}/`);

export const kbDocPath = (
  lang: string,
  kind: KbDocKind,
  slug: string,
): string => routePath(lang, `/kb/${kind}/${slug}/`);

/** The page of an entity: its text page if it has one, else the automatic page. */
export function kbEntityPath(lang: string, ref: KbRef): string {
  const doc = docOfEntity(ref, lang);
  if (doc) return kbDocPath(lang, doc.kind, doc.slug);
  return `${routePath(lang, `/kb/${ref.kind}/`)}?id=${encodeURIComponent(ref.id)}`;
}

export const kbRefOf = (kind: KbKind, id: string): KbRef => ({ kind, id });
