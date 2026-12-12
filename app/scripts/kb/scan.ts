/**
 * Reads the MDX files of the knowledge base (src/content/kb) in Node: frontmatter and the
 * placeholders (<V>, <Quote> …) with their attributes and lines. Used by kb:check and the tests.
 */
import fs from "node:fs";
import path from "node:path";
import { createProcessor } from "@mdx-js/mdx";
import { parse as parseYaml } from "yaml";

export const CONTENT_DIR = path.resolve(__dirname, "../../src/content/kb");

/** The components of the MDX texts (components/kb/mdx.tsx). */
export const KB_COMPONENTS = [
  "V",
  "Stat",
  "Quote",
  "StatTable",
  "EntityLink",
  "Callout",
  "Sources",
] as const;
export type KbComponent = (typeof KB_COMPONENTS)[number];

/** Attributes that are part of a placeholder (compared between EN and DE). */
const KEY_ATTRS: Record<string, string[]> = {
  V: ["of", "field", "tier", "star", "level", "format"],
  Stat: ["of", "field", "tier", "star", "level", "format"],
  Quote: [
    "of",
    "text",
    "table",
    "row",
    "column",
    "tkey",
    "tier",
    "star",
    "level",
  ],
  StatTable: ["of", "fields", "table", "tier", "star", "level"],
  EntityLink: ["of"],
  Sources: ["of"],
  Callout: ["kind"],
};

export interface KbElement {
  name: string;
  attrs: Record<string, string>;
  line: number;
}

export interface KbFile {
  /** Path from the app folder: "src/content/kb/weapon/kukri.en.mdx". */
  file: string;
  kind: string;
  slug: string;
  lang: string;
  /** null: the name is not "<slug>.<lang>.mdx" in a kind folder. */
  valid: boolean;
  frontmatter: Record<string, unknown>;
  elements: KbElement[];
  /** The MDX text without the frontmatter, code blocks and inline code (for the prose checks). */
  prose: string;
  /** A parse error of the MDX (the file does not compile). */
  error: string | null;
}

interface Node {
  type: string;
  name?: string | null;
  value?: unknown;
  attributes?: { type: string; name?: string; value?: unknown }[];
  children?: Node[];
  position?: { start: { line: number } };
}

function attrValue(v: unknown): string {
  if (typeof v === "string") return v;
  if (v && typeof v === "object" && "value" in v)
    return String((v as { value: unknown }).value).trim();
  return v === null || v === undefined ? "true" : String(v);
}

/** The running text of an MDX file: code blocks and inline code are blanked, the line numbers stay. */
function proseOf(text: string): string {
  const blank = (m: string) => m.replace(/[^\n]/g, " ");
  return text
    .replace(/^---\r?\n[\s\S]*?\r?\n---/, blank)
    .replace(/^(```|~~~)[\s\S]*?^\1/gm, blank)
    .replace(/`[^`\n]*`/g, blank);
}

/** Parse one MDX text. */
export function scanText(text: string): {
  frontmatter: Record<string, unknown>;
  elements: KbElement[];
  prose: string;
  error: string | null;
} {
  let frontmatter: Record<string, unknown> = {};
  let body = text;
  let offset = 0;
  const fm = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (fm) {
    try {
      frontmatter = (parseYaml(fm[1]) as Record<string, unknown>) ?? {};
    } catch (e) {
      return {
        frontmatter,
        elements: [],
        prose: "",
        error: `frontmatter: ${(e as Error).message}`,
      };
    }
    body = text.slice(fm[0].length);
    offset = fm[0].split("\n").length - 1;
  }
  const elements: KbElement[] = [];
  try {
    const tree = createProcessor({ format: "mdx" }).parse(
      body,
    ) as unknown as Node;
    const walk = (n: Node) => {
      if (
        (n.type === "mdxJsxFlowElement" || n.type === "mdxJsxTextElement") &&
        n.name
      ) {
        const attrs: Record<string, string> = {};
        for (const a of n.attributes ?? [])
          if (a.type === "mdxJsxAttribute" && a.name)
            attrs[a.name] = attrValue(a.value);
        elements.push({
          name: n.name,
          attrs,
          line: (n.position?.start.line ?? 0) + offset,
        });
      }
      for (const c of n.children ?? []) walk(c);
    };
    walk(tree);
  } catch (e) {
    return {
      frontmatter,
      elements,
      prose: proseOf(text),
      error: (e as Error).message,
    };
  }
  return { frontmatter, elements, prose: proseOf(text), error: null };
}

/** All MDX files of the knowledge base. */
export function scanContent(dir = CONTENT_DIR): KbFile[] {
  const out: KbFile[] = [];
  if (!fs.existsSync(dir)) return out;
  for (const kind of fs.readdirSync(dir).sort()) {
    const sub = path.join(dir, kind);
    if (!fs.statSync(sub).isDirectory()) continue;
    for (const name of fs.readdirSync(sub).sort()) {
      if (!name.endsWith(".mdx")) continue;
      const m = /^([a-z0-9-]+)\.(en|de)\.mdx$/.exec(name);
      const text = fs.readFileSync(path.join(sub, name), "utf8");
      out.push({
        file: path.relative(
          path.resolve(dir, "../../.."),
          path.join(sub, name),
        ),
        kind,
        slug: m?.[1] ?? name,
        lang: m?.[2] ?? "",
        valid: !!m,
        ...scanText(text),
      });
    }
  }
  return out;
}

/** The placeholders of a file as sorted signatures ("V of=weapon:13910401 field=attack tier=5"). */
export function signatures(f: Pick<KbFile, "elements">): string[] {
  return f.elements
    .filter((e) => KEY_ATTRS[e.name])
    .map((e) =>
      [
        e.name,
        ...KEY_ATTRS[e.name]
          .filter((a) => a in e.attrs)
          .map((a) => `${a}=${e.attrs[a]}`),
      ].join(" "),
    )
    .sort();
}
