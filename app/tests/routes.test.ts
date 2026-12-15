/**
 * The pages of the site (src/site-routes.ts): addresses, the redirect of a shared build from the
 * landing page to the calculator, and the rule that the landing page and the layout import no
 * calculator, knowledge base or game data code.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import {
  langOfParam,
  ROUTE,
  routes,
  SHARE_HASH_PREFIX,
  shareRedirect,
  shareRedirectScript,
} from "../src/site-routes";
import { langPath } from "../src/speak-config";

const SRC = join(__dirname, "..", "src");
const ROUTES = join(SRC, "routes", "[...lang]");

describe("site routes", () => {
  it("gives the address of each page per language", () => {
    expect(routes.home("en")).toBe("/");
    expect(routes.home("de")).toBe("/de/");
    expect(routes.calculator("en")).toBe("/calculator/");
    expect(routes.calculator("de")).toBe("/de/calculator/");
    expect(routes.kb("de")).toBe("/de/kb/");
    expect(routes.data("en")).toBe("/data/");
  });

  it("every route has a page file", () => {
    for (const route of Object.values(ROUTE))
      expect(existsSync(join(ROUTES, route, "index.tsx")), route).toBe(true);
  });

  it("the calculator page is the calculator, the start page is the landing page", () => {
    const calc = readFileSync(join(ROUTES, "calculator", "index.tsx"), "utf8");
    expect(calc).toMatch(/<Calculator \/>/);
    const home = readFileSync(join(ROUTES, "index.tsx"), "utf8");
    expect(home).toMatch(/<Landing \/>/);
    expect(home).toMatch(/shareRedirectScript/);
  });

  it("switches the language of a page", () => {
    expect(langPath("/calculator/", "de")).toBe("/de/calculator/");
    expect(langPath("/de/calculator/", "en")).toBe("/calculator/");
    expect(langPath("/de/", "en")).toBe("/");
    expect(langPath("/", "de")).toBe("/de/");
  });

  it("reads the language of the route parameter", () => {
    expect(langOfParam("")).toBe("en");
    expect(langOfParam(".")).toBe("en");
    expect(langOfParam(undefined)).toBe("en");
    expect(langOfParam("de")).toBe("de");
    expect(langOfParam("calculator")).toBe("en");
  });
});

describe("shared build opened at the landing page", () => {
  it("goes to the calculator with the same fragment", () => {
    expect(SHARE_HASH_PREFIX).toBe("#b=");
    expect(shareRedirect("en", "#b=1.AbC-_")).toBe("/calculator/#b=1.AbC-_");
    expect(shareRedirect("de", "#b=1.AbC-_")).toBe("/de/calculator/#b=1.AbC-_");
  });

  it("leaves every other fragment alone", () => {
    for (const hash of [
      "",
      "#",
      "#b=",
      "#early-version",
      "#build=1",
      "#x#b=1.a",
    ])
      expect(shareRedirect("en", hash), hash).toBe(null);
  });

  it("the script of the page head does the same", () => {
    const run = (lang: string, hash: string): string | null => {
      let to: string | null = null;
      const location = { hash, replace: (url: string) => void (to = url) };
      // runs the generated script with a stand-in for `location`
      new Function("location", shareRedirectScript(lang))(location);
      return to;
    };
    for (const lang of ["en", "de"])
      for (const hash of [
        "#b=1.AbC-_",
        "#b=2.x",
        "",
        "#b=",
        "#early-version",
        "#made-with-ai",
      ])
        expect(run(lang, hash), `${lang} ${hash}`).toBe(
          shareRedirect(lang, hash),
        );
  });
});

/** The local modules that `file` imports for its code (no `import type`), transitively. */
function importsOf(file: string, seen = new Set<string>()): Set<string> {
  if (seen.has(file)) return seen;
  seen.add(file);
  const src = readFileSync(file, "utf8");
  for (const m of src.matchAll(
    /^import\s+(?!type\b)[^;]*?from\s+"(\.[^"]+)";|^import\s+"(\.[^"]+)";/gms,
  )) {
    const spec = m[1] ?? m[2];
    const base = join(dirname(file), spec);
    const hit = [
      base,
      `${base}.ts`,
      `${base}.tsx`,
      join(base, "index.ts"),
    ].find((p) => existsSync(p) && /\.(tsx?|css)$/.test(p));
    if (hit && !hit.endsWith(".css")) importsOf(hit, seen);
  }
  return seen;
}

describe("the landing page stays small", () => {
  const files = [
    ...importsOf(join(ROUTES, "index.tsx")),
    ...importsOf(join(SRC, "routes", "layout.tsx")),
  ].map((f) => relative(SRC, f).replaceAll("\\", "/"));

  it("finds the modules of the landing page and the layout", () => {
    expect(files).toContain("components/landing/landing.tsx");
    expect(files).toContain("site-routes.ts");
    expect(files).toContain("lib/snapshot-info.ts");
  });

  it("imports no calculator, knowledge base, game data or snapshot code", () => {
    const heavy = files.filter(
      (f) =>
        /^components\/(calculator|data-panel|kb|replay|table-browser|game-icon|common)\//.test(
          f,
        ) ||
        (f.startsWith("lib/") && f !== "lib/snapshot-info.ts") ||
        f.startsWith("content/"),
    );
    expect(heavy).toEqual([]);
  });
});

describe("footer and landing page texts", () => {
  const read = (lang: string, asset: string) =>
    (
      JSON.parse(
        readFileSync(
          join(__dirname, "..", "i18n", lang, `${asset}.json`),
          "utf8",
        ),
      ) as Record<string, Record<string, unknown>>
    )[asset];
  const flat = (o: Record<string, unknown>, pre = ""): Record<string, string> =>
    Object.assign(
      {},
      ...Object.entries(o).map(([k, v]) =>
        typeof v === "string"
          ? { [pre + k]: v }
          : flat(v as Record<string, unknown>, `${pre}${k}.`),
      ),
    ) as Record<string, string>;

  it("the footer has the notes and links in English and German", () => {
    const en = read("en", "app") as Record<string, string>;
    const de = read("de", "app") as Record<string, string>;
    for (const key of [
      "footer",
      "footerEarlyTitle",
      "footerEarly",
      "footerAiTitle",
      "footerAi",
      "footerLicense",
      "footerRepo",
      "footerChecks",
    ]) {
      expect(en[key], key).toBeTruthy();
      expect(de[key], key).toBeTruthy();
      expect(de[key], key).not.toBe(en[key]);
    }
    expect(en.footerEarlyTitle).toMatch(/Early version/);
    expect(en.footerAiTitle).toMatch(/Made with AI/);
  });

  it("the landing page has every text in both languages", () => {
    const en = flat(read("en", "home"));
    const de = flat(read("de", "home"));
    expect(Object.keys(de).sort()).toEqual(Object.keys(en).sort());
    const same = Object.keys(en).filter((k) => en[k] === de[k]);
    expect(same).toEqual(["calc.replay"]); // "Replay" is the German name too
  });
});
