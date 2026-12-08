import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guards the qwik-speak inline plugin: it only substitutes {{params}} reliably when the params object
 * has plain `key: variable` pairs and the key is a string literal. Shorthand (`{ n }`), expressions
 * and spread leave `{{n}}` in the text (seen in the dev server, mode ssr).
 */

const SRC = join(__dirname, "..", "src");

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sourceFiles(p));
    else if (/\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

interface Call {
  file: string;
  line: number;
  /** first argument source (string literal, or something else) */
  key: string;
  /** source of the second argument, null = none */
  params: string | null;
}

/** Reads a string/template literal starting at `i`; returns its end index (exclusive). */
function skipString(s: string, i: number): number {
  const q = s[i];
  let j = i + 1;
  while (j < s.length && s[j] !== q) j += s[j] === "\\" ? 2 : 1;
  return j + 1;
}

/** Splits the argument list that starts after the "(" at `open` on top-level commas. */
function callArgs(s: string, open: number): string[] {
  const args: string[] = [];
  let depth = 0;
  let start = open + 1;
  for (let i = open + 1; i < s.length; i++) {
    const c = s[i];
    if (c === '"' || c === "'" || c === "`") {
      i = skipString(s, i) - 1;
    } else if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) {
      if (depth === 0) {
        const last = s.slice(start, i).trim();
        if (last) args.push(last);
        return args;
      }
      depth--;
    } else if (c === "," && depth === 0) {
      args.push(s.slice(start, i).trim());
      start = i + 1;
    }
  }
  return args;
}

function translateCalls(): Call[] {
  const calls: Call[] = [];
  for (const file of sourceFiles(SRC)) {
    const s = readFileSync(file, "utf8");
    if (!s.includes("inlineTranslate")) continue; // other `t` helpers are not qwik-speak
    for (const m of s.matchAll(/(?<![\w$.])t\(/g)) {
      const args = callArgs(s, m.index + m[0].length - 1);
      if (args.length === 0) continue;
      calls.push({
        file: file.slice(SRC.length + 1),
        line: s.slice(0, m.index).split("\n").length,
        key: args[0],
        params: args[1] ?? null,
      });
    }
  }
  return calls;
}

/** Entries of an object literal source "{ a: b, c: d }" split on top-level commas. */
function objectEntries(src: string): string[] | null {
  if (!src.startsWith("{") || !src.endsWith("}")) return null;
  return callArgs(src, 0).length === 0 && src === "{}"
    ? []
    : callArgs("(" + src.slice(1, -1) + ")", 0);
}

const calls = translateCalls();
const withText = calls.filter((c) => /^["`][\w.]+@@/.test(c.key));

describe("i18n: t() calls", () => {
  it("finds the t() calls", () => {
    expect(withText.length).toBeGreaterThan(50);
  });

  it("every key is a plain string literal with a default text (no dynamic keys)", () => {
    const bad = calls.filter((c) => !/^"[\w.]+@@[^"]*"$/.test(c.key));
    expect(bad.map((c) => `${c.file}:${c.line} ${c.key.slice(0, 60)}`)).toEqual(
      [],
    );
  });

  it("params are an object literal of `key: variable` pairs", () => {
    const bad: string[] = [];
    for (const c of withText) {
      if (c.params === null) continue;
      const entries = objectEntries(c.params);
      if (!entries) {
        bad.push(
          `${c.file}:${c.line} params are not an object literal: ${c.params}`,
        );
        continue;
      }
      for (const e of entries) {
        if (!/^[A-Za-z_$][\w$]*\s*:\s*[A-Za-z_$][\w$]*$/.test(e))
          bad.push(
            `${c.file}:${c.line} use "key: variable", not: ${e.replace(/\s+/g, " ")}`,
          );
      }
    }
    expect(bad).toEqual([]);
  });

  it("every {{placeholder}} of a default text has a param, and every param is used", () => {
    const bad: string[] = [];
    for (const c of withText) {
      const text = c.key.slice(1, -1).split("@@")[1] ?? "";
      const placeholders = [...text.matchAll(/{{\s?([^{}\s]*)\s?}}/g)].map(
        (m) => m[1],
      );
      const given = (c.params ? (objectEntries(c.params) ?? []) : []).map((e) =>
        e.split(":")[0].trim(),
      );
      for (const p of placeholders)
        if (!given.includes(p))
          bad.push(`${c.file}:${c.line} no param for {{${p}}}`);
      for (const g of given)
        if (!placeholders.includes(g))
          bad.push(`${c.file}:${c.line} unused param ${g}`);
    }
    expect(bad).toEqual([]);
  });
});
