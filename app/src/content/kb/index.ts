/**
 * The texts of the knowledge base: MDX files in this folder, one file per language.
 *
 *   articles/<slug>.<lang>.mdx   a topic article: /kb/articles/<slug>/
 *   <kind>/<slug>.<lang>.mdx     the text of an entity page (frontmatter `entity: weapon:13910401`):
 *                                /kb/<kind>/<slug>/, and /kb/<kind>/?id=<id> shows it too
 *
 * Qwik City compiles the MDX files (frontmatter, GitHub tables); the components (<V>, <Quote> …)
 * come in through the `components` prop (components/kb/mdx.tsx), so the files import nothing.
 * See docs/knowledge-base.md.
 */
import type { JSXOutput } from "@builder.io/qwik";
import { parseRef } from "../../lib/kb/format";
import { isKbKind, type KbKind, type KbRef } from "../../lib/kb/types";

interface MdxModule {
  default: (props: { components?: Record<string, unknown> }) => JSXOutput;
  frontmatter?: Record<string, unknown>;
}

export const KB_LANGS = ["en", "de"] as const;
export type KbLang = (typeof KB_LANGS)[number];

/** "articles" or the kind of the entity the text belongs to. */
export type KbDocKind = "articles" | KbKind;

export interface KbDoc {
  kind: KbDocKind;
  slug: string;
  lang: KbLang;
  title: string;
  /** Short text for lists and the page description. */
  summary: string;
  /** The entity of an entity text (null for articles). */
  entity: KbRef | null;
  tags: string[];
  related: KbRef[];
  /** The source file (for the edit hint and the checks). */
  file: string;
  Content: MdxModule["default"];
}

const modules = import.meta.glob<MdxModule>("./**/*.mdx", { eager: true });

const strList = (v: unknown): string[] =>
  Array.isArray(v)
    ? v.map(String)
    : typeof v === "string" && v
      ? v.split(/[,\s]+/).filter(Boolean)
      : [];

function docOf(path: string, m: MdxModule): KbDoc | null {
  const match = /^\.\/([a-z-]+)\/([a-z0-9-]+)\.(en|de)\.mdx$/.exec(path);
  if (!match) return null;
  const [, kind, slug, lang] = match;
  if (kind !== "articles" && !isKbKind(kind)) return null;
  const fm = m.frontmatter ?? {};
  return {
    kind: kind as KbDocKind,
    slug,
    lang: lang as KbLang,
    title: String(fm.title ?? slug),
    summary: String(fm.summary ?? ""),
    entity: parseRef(typeof fm.entity === "string" ? fm.entity : null),
    tags: strList(fm.tags),
    related: strList(fm.related)
      .map(parseRef)
      .filter((r): r is KbRef => r !== null),
    file: `src/content/kb/${path.slice(2)}`,
    Content: m.default,
  };
}

export const KB_DOCS: KbDoc[] = Object.entries(modules)
  .map(([p, m]) => docOf(p, m))
  .filter((d): d is KbDoc => d !== null)
  .sort((a, b) => a.title.localeCompare(b.title));

const langOf = (lang: string): KbLang => (lang === "de" ? "de" : "en");

/** The text of a page in a language; the English file if the language has none. */
export function findDoc(
  kind: string,
  slug: string,
  lang: string,
): KbDoc | null {
  const l = langOf(lang);
  const all = KB_DOCS.filter((d) => d.kind === kind && d.slug === slug);
  return (
    all.find((d) => d.lang === l) ?? all.find((d) => d.lang === "en") ?? null
  );
}

/** The text of an entity page ("weapon:13910401") in a language, if there is one. */
export function docOfEntity(ref: KbRef, lang: string): KbDoc | null {
  const d = KB_DOCS.find(
    (x) => x.entity?.kind === ref.kind && x.entity.id === ref.id,
  );
  return d ? findDoc(d.kind, d.slug, lang) : null;
}

/** The documents of a language (one per page: the English one if the language has none). */
export function docsOf(lang: string, kind?: KbDocKind): KbDoc[] {
  const seen = new Set<string>();
  const out: KbDoc[] = [];
  for (const d of KB_DOCS) {
    if (kind && d.kind !== kind) continue;
    const key = `${d.kind}/${d.slug}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const doc = findDoc(d.kind, d.slug, lang);
    if (doc) out.push(doc);
  }
  return out.sort((a, b) => a.title.localeCompare(b.title, lang));
}
