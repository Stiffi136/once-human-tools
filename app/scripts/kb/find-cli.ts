/**
 * npm run kb:find -- <word> [--kind weapon] [--cells]
 *
 * Finds entities of the knowledge base by name (English or German) or id and prints what an
 * MDX text can use: the reference ("weapon:13910401"), the fields with their values, the texts
 * (<Quote of text>) and the tables. With --cells it also finds the game texts that contain the
 * word in the translation tables and the table cells that use them (<Quote table row column>).
 * Needs gamefiles/json (see docs/development.md, "Python tools").
 */
import fs from "node:fs";
import path from "node:path";
import { KbResolver } from "../../src/lib/kb/resolve";
import { KB_REGISTRY } from "../../src/lib/kb/registry";
import { KB_KINDS, isKbKind, type KbKind } from "../../src/lib/kb/types";
import { haveGameData } from "../../tests/game-tables";
import { nodeSource } from "./node-source";

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  if (i < 0) return null;
  const v = args[i + 1];
  args.splice(i, v && !v.startsWith("--") ? 2 : 1);
  return v ?? "";
};
const kindArg = flag("--kind");
const cells = flag("--cells") !== null;
const limit = Number(flag("--limit") ?? 10) || 10;
const word = args.join(" ").trim();
if (!word) {
  console.log(
    "usage: npm run kb:find -- <word> [--kind <kind>] [--cells] [--limit 10]",
  );
  console.log(`kinds: ${KB_KINDS.join(", ")}`);
  process.exit(1);
}
if (!haveGameData) {
  console.log("kb:find needs gamefiles/json (see docs/development.md, Python tools)");
  process.exit(1);
}
if (kindArg && !isKbKind(kindArg)) {
  console.log(`unknown kind "${kindArg}" (kinds: ${KB_KINDS.join(", ")})`);
  process.exit(1);
}

const r = new KbResolver(nodeSource);
const q = word.toLowerCase();
const kinds: KbKind[] = kindArg ? [kindArg as KbKind] : [...KB_KINDS];
const [en, de] = await Promise.all([
  r.names(kinds, "en"),
  r.names(kinds, "de"),
]);
const deName = new Map(de.map((x) => [`${x.kind}:${x.id}`, x.name]));
const hits = en.filter(
  (x) =>
    x.id === word ||
    x.name.toLowerCase().includes(q) ||
    (deName.get(`${x.kind}:${x.id}`) ?? "").toLowerCase().includes(q),
);
hits.sort(
  (a, b) =>
    Number(b.name.toLowerCase() === q) - Number(a.name.toLowerCase() === q) ||
    a.name.length - b.name.length,
);

console.log(
  `${hits.length} entities for "${word}"${hits.length > limit ? ` (first ${limit}; --limit N for more)` : ""}\n`,
);
for (const h of hits.slice(0, limit)) {
  const ref = { kind: h.kind, id: h.id };
  const def = KB_REGISTRY[h.kind];
  console.log(
    `${h.kind}:${h.id}  ${h.name}  /  ${deName.get(`${h.kind}:${h.id}`) ?? ""}`,
  );
  const fields: string[] = [];
  for (const f of Object.keys(def.fields)) {
    const v = await r.value(ref, f, {}, "en");
    if (v.state === "ok") {
      const vs = Object.entries(v.variant)
        .map(([k, n]) => `${k}=${n}`)
        .join(" ");
      fields.push(`${f}=${v.text}${vs ? ` (${vs})` : ""}`);
    }
  }
  if (fields.length) console.log(`  fields: ${fields.join(" | ")}`);
  const texts: string[] = [];
  for (const t of Object.keys(def.texts ?? {})) {
    const v = await r.text(ref, t, {}, "en");
    if (v.state === "ok")
      texts.push(
        `${t}: "${v.plain.replace(/\n/g, " ").slice(0, 90)}${v.plain.length > 90 ? "…" : ""}"`,
      );
  }
  for (const t of texts) console.log(`  text ${t}`);
  const tables = Object.keys(def.tables ?? {});
  if (tables.length) console.log(`  tables: ${tables.join(", ")}`);
  const e = await r.entity(ref, "en");
  const variants = Object.entries(e?.ranges ?? {})
    .filter(([, xs]) => (xs as number[]).length > 1)
    .map(
      ([k, xs]) =>
        `${k} ${Math.min(...(xs as number[]))}–${Math.max(...(xs as number[]))}`,
    );
  if (variants.length) console.log(`  variants: ${variants.join(", ")}`);
  if (e?.related.length)
    console.log(
      `  related: ${e.related.map((x) => `${x.kind}:${x.id} (${x.name})`).join(", ")}`,
    );
  if (e?.sources.length)
    console.log(
      `  sources: ${e.sources.map((s) => [s.table, s.row].filter(Boolean).join(" ")).join("; ")}`,
    );
  console.log();
}

if (cells) {
  // game texts with the word: the key (Chinese source text) and the table cells that use it
  const dir = path.resolve(__dirname, "../../../gamefiles/json");
  const tr = new Map<string, string>();
  for (const f of fs.readdirSync(path.join(dir, "translate")))
    if (/^translate_data_en(_v\d+)?\.json$/.test(f))
      for (const [k, v] of Object.entries(
        JSON.parse(
          fs.readFileSync(path.join(dir, "translate", f), "utf8"),
        ) as Record<string, string>,
      ))
        tr.set(k, v);
  const keys = [...tr]
    .filter(([, v]) => v.toLowerCase().includes(q))
    .slice(0, limit);
  console.log(
    `${keys.length} game texts contain "${word}" (translate_data_en)\n`,
  );
  const tables = path.join(dir, "game_common/data");
  const files = fs.readdirSync(tables).filter((f) => f.endsWith(".json"));
  for (const [key, text] of keys) {
    console.log(
      `tkey "${key}"\n  en: ${text.replace(/\n/g, " ").slice(0, 120)}`,
    );
    const needle = JSON.stringify(key).slice(1, -1) + "_$S@";
    let found = 0;
    for (const f of files) {
      const raw = fs.readFileSync(path.join(tables, f), "utf8");
      if (!raw.includes(needle)) continue;
      const data = JSON.parse(raw) as Record<string, Record<string, unknown>>;
      for (const [row, cols] of Object.entries(data)) {
        if (!cols || typeof cols !== "object") continue;
        for (const [col, v] of Object.entries(cols))
          if (JSON.stringify(v).includes(needle) && found++ < 5)
            console.log(
              `  <Quote table="${f.slice(0, -5)}" row="${row}" column="${col}" />`,
            );
      }
    }
    if (!found) console.log("  (no cell of game_common/data uses it)");
    console.log();
  }
}
process.exit(0);
