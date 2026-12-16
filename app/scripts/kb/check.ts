/**
 * The checks of `npm run kb:check` (also run by tests/kb-content.test.ts):
 *  - files: name "<slug>.<lang>.mdx", a known kind folder, EN and DE in pairs, the MDX compiles
 *  - frontmatter: title; entity pages: `entity` of the folder's kind; refs in `related`
 *  - EN and DE use the same placeholders (component and key attributes)
 *  - the running text does not mention the calculator, its simulation or the repository docs
 *  - the running text has no magic numbers (4 digits or more) and no internal identifiers
 *    (snake_case such as `buff_599002500`, `final_dam_add_rate`): use <V>, <EntityLink> or a name.
 *    Component attributes and the children of <Sources> are exempt.
 *  - components and attributes are known; with the game data (gamefiles/json): every id, field,
 *    text and quote resolves, in English and in German
 */
import { isKbFormat, parseRef } from "../../src/lib/kb/format";
import { KbResolver } from "../../src/lib/kb/resolve";
import { KB_REGISTRY } from "../../src/lib/kb/registry";
import type { KbDataSource } from "../../src/lib/kb/source";
import { isKbKind, type KbVariant } from "../../src/lib/kb/types";
import { KB_COMPONENTS, signatures, type KbElement, type KbFile } from "./scan";

export interface KbProblem {
  file: string;
  line: number;
  level: "error" | "warning";
  message: string;
}

/** Words of the running text that point to the calculator or to repository docs. */
const STANDALONE =
  /\b(calculators?|rechner\w*|simulat\w*|research notes|recherche-notizen|forschungsnotizen)\b|docs\/research/i;

/**
 * Magic numbers and internal identifiers in the text that a reader sees:
 *  - a number with 4 digits or more, or with a thousands separator ("1183", "1,183", "1.183")
 *  - a snake_case identifier ("buff_599002500", "final_dam_add_rate", "formula_data/damage_formula")
 * ISO dates of community sources ("2025-06-19") are allowed.
 */
const MAGIC_NUMBER =
  /(?<![\w.,])(?:\d{4,}|[1-9]\d{0,2}(?:[,.]\d{3})+)(?![\w]|[,.]\d)/;
const IDENTIFIER = /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/;
/** An ISO date (year-month or year-month-day) of a community source: allowed. */
const ISO_DATE =
  /(?<![\w.,-])(?:19|20)\d{2}-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?(?![\w-])/g;

/** The first magic number or identifier in a text, with the rule it breaks. */
export function magicIn(text: string): string | null {
  // a date of an external source ("2025-06", "2024-09-27") is no game value
  text = text.replace(ISO_DATE, " ");
  const id = IDENTIFIER.exec(text);
  if (id)
    return `"${id[0]}" is an internal identifier. Use an <EntityLink> with a name, or a placeholder; name sources only in <Sources>`;
  const n = MAGIC_NUMBER.exec(text);
  if (n)
    return `"${n[0]}" is a magic number (4 digits or more). Use a placeholder (<V>, <Stat>) or an <EntityLink> with a name`;
  return null;
}

const LANGS = ["en", "de"];
const VARIANTS = ["tier", "star", "level"] as const;

const variantOf = (e: KbElement): KbVariant => {
  const v: KbVariant = {};
  for (const k of VARIANTS) if (k in e.attrs) v[k] = Number(e.attrs[k]);
  return v;
};

const listOf = (s: string | undefined): string[] =>
  (s ?? "").split(/[,\s]+/).filter(Boolean);
const strList = (v: unknown): string[] =>
  Array.isArray(v) ? v.map(String) : typeof v === "string" ? listOf(v) : [];

/** Checks that need no game data. */
export function checkStructure(files: KbFile[]): KbProblem[] {
  const out: KbProblem[] = [];
  const err = (f: KbFile, line: number, message: string) =>
    out.push({ file: f.file, line, level: "error", message });
  const bySlug = new Map<string, KbFile[]>();
  for (const f of files) {
    if (!f.valid) {
      err(
        f,
        1,
        `file name must be "<slug>.<lang>.mdx" (slug: a-z, 0-9, "-"; lang: en or de)`,
      );
      continue;
    }
    if (f.kind !== "articles" && !isKbKind(f.kind))
      err(
        f,
        1,
        `unknown folder "${f.kind}": use "articles" or a kind (${Object.keys(KB_REGISTRY).join(", ")})`,
      );
    if (f.error) err(f, 1, `MDX does not parse: ${f.error}`);
    const key = `${f.kind}/${f.slug}`;
    bySlug.set(key, [...(bySlug.get(key) ?? []), f]);
    const fm = f.frontmatter;
    if (!fm.title) err(f, 1, "frontmatter: `title` is missing");
    if (!fm.summary)
      out.push({
        file: f.file,
        line: 1,
        level: "warning",
        message: "frontmatter: `summary` is missing",
      });
    const entity = typeof fm.entity === "string" ? parseRef(fm.entity) : null;
    if (f.kind === "articles" && fm.entity)
      err(
        f,
        1,
        "frontmatter: an article has no `entity` (put the text into the kind folder)",
      );
    if (f.kind !== "articles") {
      if (!entity)
        err(
          f,
          1,
          'frontmatter: `entity: <kind>:<id>` is missing or wrong (e.g. "weapon:13910401")',
        );
      else if (entity.kind !== f.kind)
        err(
          f,
          1,
          `frontmatter: entity kind "${entity.kind}" is not the folder "${f.kind}"`,
        );
    }
    for (const r of strList(fm.related))
      if (!parseRef(r))
        err(f, 1, `frontmatter: related "${r}" is not "<kind>:<id>"`);
    for (const e of f.elements) checkElement(f, e, out);
    for (const t of f.texts)
      t.text.split("\n").forEach((text, i) => {
        const m = magicIn(text);
        if (m) err(f, t.line + i, m);
      });
    f.prose.split("\n").forEach((text, i) => {
      const m = STANDALONE.exec(text);
      if (m)
        err(
          f,
          i + 1,
          `"${m[0]}": the KB stands alone. MUST NOT refer to the calculator, its assumptions or simulation, or to repository docs (research notes)`,
        );
    });
  }
  // pairs and the same placeholders
  for (const [key, list] of bySlug) {
    const langs = list.map((f) => f.lang);
    for (const l of LANGS)
      if (!langs.includes(l))
        err(
          list[0],
          1,
          `"${key}" has no ${l === "de" ? "German" : "English"} file (${key.split("/")[1]}.${l}.mdx)`,
        );
    const en = list.find((f) => f.lang === "en");
    const de = list.find((f) => f.lang === "de");
    if (en && de) {
      const a = signatures(en);
      const b = signatures(de);
      const onlyEn = a.filter(
        (s) =>
          !b.includes(s) ||
          a.filter((x) => x === s).length > b.filter((x) => x === s).length,
      );
      const onlyDe = b.filter(
        (s) =>
          !a.includes(s) ||
          b.filter((x) => x === s).length > a.filter((x) => x === s).length,
      );
      for (const s of [...new Set(onlyEn)])
        err(
          de,
          1,
          `placeholder of the English file is missing or different here: ${s}`,
        );
      for (const s of [...new Set(onlyDe)])
        err(
          en,
          1,
          `placeholder of the German file is missing or different here: ${s}`,
        );
      if (
        String(en.frontmatter.entity ?? "") !==
        String(de.frontmatter.entity ?? "")
      )
        err(de, 1, "frontmatter: `entity` differs from the English file");
      if (
        strList(en.frontmatter.related).sort().join() !==
        strList(de.frontmatter.related).sort().join()
      )
        err(de, 1, "frontmatter: `related` differs from the English file");
    }
  }
  return out;
}

/** Known components and attributes, references and fields of the registry. */
function checkElement(f: KbFile, e: KbElement, out: KbProblem[]): void {
  const err = (message: string) =>
    out.push({
      file: f.file,
      line: e.line,
      level: "error",
      message: `<${e.name}>: ${message}`,
    });
  if (!/^[A-Z]/.test(e.name)) return; // html elements
  if (!(KB_COMPONENTS as readonly string[]).includes(e.name)) {
    err(`unknown component (known: ${KB_COMPONENTS.join(", ")})`);
    return;
  }
  const a = e.attrs;
  for (const k of VARIANTS)
    if (k in a && !/^\d+$/.test(a[k]))
      err(`${k}={${a[k]}} must be a whole number`);
  const ref = a.of ? parseRef(a.of) : null;
  if (a.of !== undefined && e.name !== "Sources" && !ref)
    err(`of="${a.of}" is not "<kind>:<id>"`);
  const def = ref ? KB_REGISTRY[ref.kind] : null;
  switch (e.name) {
    case "V":
    case "Stat":
      if (!a.of) err("`of` is missing");
      if (!a.field) err("`field` is missing");
      else if (def && !def.fields[a.field])
        err(
          `kind "${ref!.kind}" has no field "${a.field}" (fields: ${Object.keys(def.fields).join(", ")})`,
        );
      if (a.format && !isKbFormat(a.format))
        err(`unknown format "${a.format}"`);
      if (def && a.field && def.fields[a.field])
        for (const k of VARIANTS)
          if (k in a && !(def.fields[a.field].variants ?? []).includes(k))
            out.push({
              file: f.file,
              line: e.line,
              level: "warning",
              message: `<${e.name}>: field "${a.field}" does not depend on ${k}`,
            });
      break;
    case "Quote": {
      const modes = [
        a.of !== undefined,
        a.table !== undefined,
        a.tkey !== undefined,
      ].filter(Boolean).length;
      if (modes !== 1)
        err(
          "give exactly one of `of`+`text`, `table`+`row`+`column` or `tkey`",
        );
      if (a.of !== undefined && !a.text) err("`text` is missing");
      if (def && a.text && !def.texts?.[a.text])
        err(
          `kind "${ref!.kind}" has no text "${a.text}" (texts: ${Object.keys(def.texts ?? {}).join(", ") || "none"})`,
        );
      if (a.table !== undefined && (!a.row || !a.column))
        err("`row` and `column` are needed with `table`");
      if (a.tkey !== undefined)
        out.push({
          file: f.file,
          line: e.line,
          level: "warning",
          message:
            "<Quote tkey>: translation keys change with game updates; prefer `of`+`text` or `table`",
        });
      break;
    }
    case "StatTable":
      if (!a.of) err("`of` is missing");
      if (!a.fields && !a.table) err("give `fields` or `table`");
      if (def && a.table && !def.tables?.[a.table] && !def.grids?.[a.table])
        err(
          `kind "${ref!.kind}" has no table "${a.table}" (tables: ${Object.keys(def.tables ?? {}).join(", ") || "none"})`,
        );
      if (def)
        for (const fl of listOf(a.fields))
          if (!def.fields[fl]) err(`kind "${ref!.kind}" has no field "${fl}"`);
      break;
    case "EntityLink":
      if (!a.of) err("`of` is missing");
      break;
    case "Sources":
      for (const r of listOf(a.of))
        if (!parseRef(r)) err(`"${r}" is not "<kind>:<id>"`);
      break;
    case "Callout":
      if (a.kind && !["note", "tip", "warning", "assumption"].includes(a.kind))
        err(`unknown kind "${a.kind}" (note, tip, warning, assumption)`);
      break;
  }
}

/** Checks against the game data: every reference resolves in English and German. */
export async function checkData(
  files: KbFile[],
  source: KbDataSource,
): Promise<KbProblem[]> {
  const out: KbProblem[] = [];
  const r = new KbResolver(source);
  const state = (s: string) =>
    s === "missing-entity"
      ? "id not in the game data"
      : s === "missing-value"
        ? "no value in the game data"
        : s;
  for (const f of files) {
    if (!f.valid || (f.lang !== "en" && f.lang !== "de")) continue;
    const lang = f.lang;
    const err = (line: number, message: string) =>
      out.push({ file: f.file, line, level: "error", message });
    const warn = (line: number, message: string) =>
      out.push({ file: f.file, line, level: "warning", message });
    const exists = async (s: string, line: number, what: string) => {
      const ref = parseRef(s);
      if (ref && !(await r.record(ref)))
        err(line, `${what} ${s}: id not in the game data`);
    };
    if (typeof f.frontmatter.entity === "string")
      await exists(f.frontmatter.entity, 1, "frontmatter entity");
    for (const x of strList(f.frontmatter.related))
      await exists(x, 1, "frontmatter related");
    for (const e of f.elements) {
      const a = e.attrs;
      const ref = a.of ? parseRef(a.of) : null;
      const tag = `<${e.name}${a.of ? ` of="${a.of}"` : ""}>`;
      if ((e.name === "V" || e.name === "Stat") && ref && a.field) {
        const v = await r.value(
          ref,
          a.field,
          variantOf(e),
          lang,
          a.format && isKbFormat(a.format) ? a.format : undefined,
        );
        if (v.state !== "ok" && v.state !== "unknown-field")
          err(e.line, `${tag} field "${a.field}": ${state(v.state)}`);
      } else if (e.name === "Quote") {
        const q =
          ref && a.text
            ? await r.text(ref, a.text, variantOf(e), lang)
            : a.table && a.row && a.column
              ? await r.cell(a.table, a.row, a.column, lang)
              : a.tkey
                ? await r.translation(a.tkey, lang)
                : null;
        if (q && q.state !== "ok" && q.state !== "unknown-field")
          err(
            e.line,
            `${tag} ${a.text ?? [a.table, a.row, a.column].filter(Boolean).join(" ") ?? a.tkey}: ${state(q.state)}`,
          );
        else if (q && q.state === "ok" && q.origin === "source")
          err(
            e.line,
            `${tag} ${a.tkey ?? ""}: the key is in no translation table of the game data`,
          );
        else if (q && q.state === "ok" && /[\u4e00-\u9fff]/.test(q.plain))
          err(
            e.line,
            `${tag}: the game text has no ${lang === "de" ? "German or English" : "English"} translation`,
          );
        else if (q && q.state === "ok" && q.rich.fallback)
          warn(
            e.line,
            `${tag}: the game has no German text, the page shows the English one with a note`,
          );
      } else if (e.name === "StatTable" && ref) {
        if (!(await r.record(ref)))
          err(e.line, `${tag}: id not in the game data`);
        else if (a.fields)
          for (const fl of listOf(a.fields)) {
            const v = await r.value(ref, fl, variantOf(e), lang);
            if (v.state !== "ok" && v.state !== "unknown-field")
              err(e.line, `${tag} field "${fl}": ${state(v.state)}`);
          }
      } else if (e.name === "EntityLink" && a.of)
        await exists(a.of, e.line, tag);
      else if (e.name === "Sources")
        for (const x of listOf(a.of)) await exists(x, e.line, "<Sources>");
    }
  }
  return out;
}

/** "file:line  ERROR  message", sorted. */
export function formatProblems(list: KbProblem[]): string {
  return list
    .slice()
    .sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)
    .map((p) => `${p.file}:${p.line}  ${p.level.toUpperCase()}  ${p.message}`)
    .join("\n");
}
