/**
 * The difference between two data versions, as the data page shows it: per kind of the knowledge
 * base the new, changed and removed entities, per changed entity the values of its fields (all
 * fields at the entity's default variant, and the rows of its tables, e.g. every tier) and its game
 * texts, formatted by the KB registry; and the changed game texts. Plain data; runs in a worker
 * (diff.worker.ts) and in Node (tests). Names and texts are in one language.
 */
import type { BlobSource } from "./blob-source";
import { KB_REGISTRY } from "./kb/registry";
import { KbResolver } from "./kb/resolve";
import { KB_KINDS, type KbKind, type KbSource, type KbVariant, type KbVariantKey } from "./kb/types";

/** Version of the result format (cached diffs of another version are made again). */
export const DIFF_VERSION = 1;
/** At most this many changed game texts are listed (all are counted). */
export const TEXT_LIST_MAX = 400;

export interface DiffValue {
  field: string;
  /** The variant of the value (e.g. { tier: 5, star: 1 }); empty for fields without variants. */
  variant: KbVariant;
  /** The formatted values ("1,183", "5 %"), or a UI label key ("enum:permanent"); null: no value. */
  old: string | null;
  new: string | null;
  /** Where the new value (else the old one) comes from: shown as a tooltip. */
  source: KbSource | null;
}

export interface DiffText {
  id: string;
  old: string;
  new: string;
  source: KbSource | null;
}

export interface DiffEntity {
  kind: KbKind;
  id: string;
  /** The name in the new version (the old one for removed entities). */
  name: string;
  /** The old name when it changed. */
  oldName?: string;
  status: "added" | "removed" | "changed";
  values: DiffValue[];
  texts: DiffText[];
}

export interface DiffArea {
  area: KbKind | "texts";
  added: number;
  changed: number;
  removed: number;
}

export interface DiffTextEntry {
  key: string;
  old: string | null;
  new: string | null;
}

export interface DataDiff {
  version: number;
  lang: string;
  areas: DiffArea[];
  entities: DiffEntity[];
  /** Changed game texts (a list of at most TEXT_LIST_MAX). */
  texts: DiffTextEntry[];
  seconds: number;
}

export interface DiffSide {
  source: BlobSource;
  /** The side has only the texts the app uses (the snapshot): its missing keys are no removal. */
  prunedTexts: boolean;
}

export type DiffProgress = (done: number, total: number, area: string) => void;

/** JSON with maps and sets as arrays and without functions (records of the loaders hold maps). */
const plain = (_k: string, v: unknown): unknown =>
  typeof v === "function" ? undefined : v instanceof Map ? [...v.entries()] : v instanceof Set ? [...v] : v;
const json = (x: unknown) => JSON.stringify(x, plain);
const sameJson = (a: unknown, b: unknown) => json(a) === json(b);

/** Does a value contain one of the strings (game text keys)? */
function mentions(v: unknown, keys: Set<string>): boolean {
  if (typeof v === "string") return keys.has(v) || (v.includes("_$S@") && keys.has(v.slice(0, v.indexOf("_$S@"))));
  if (Array.isArray(v)) return v.some((x) => mentions(x, keys));
  if (v instanceof Map) return [...v.values()].some((x) => mentions(x, keys));
  if (v && typeof v === "object") return Object.values(v).some((x) => mentions(x, keys));
  return false;
}

const variantKey = (v: KbVariant) => (["tier", "star", "level"] as const).map((k) => v[k] ?? "").join(",");

/** The values and texts of an entity in one version: by "field|variant" and by text id. */
async function entityFacts(
  r: KbResolver,
  kind: KbKind,
  id: string,
  rowValues: (key: KbVariantKey, rec: unknown) => number[],
  lang: string,
): Promise<{ values: Map<string, DiffValue>; texts: Map<string, DiffText>; name: string } | null> {
  const def = KB_REGISTRY[kind];
  const rec = await r.record({ kind, id });
  if (!rec) return null;
  const ref = { kind, id };
  const values = new Map<string, DiffValue>();
  const add = async (field: string, given: KbVariant) => {
    const v = await r.value(ref, field, given, lang);
    const variant = v.state === "ok" ? v.variant : given;
    const key = `${field}|${variantKey(variant)}`;
    if (values.has(key)) return;
    values.set(key, {
      field,
      variant,
      old: null,
      new: v.state === "ok" ? (v.enumKey ? `enum:${v.enumKey}` : v.text) : null,
      source: v.state === "ok" ? v.source : null,
    });
  };
  for (const field of Object.keys(def.fields)) await add(field, {});
  for (const t of Object.values(def.tables ?? {})) {
    for (const x of rowValues(t.rows, rec)) for (const c of t.columns) await add(c, { [t.rows]: x });
  }
  const texts = new Map<string, DiffText>();
  for (const tid of Object.keys(def.texts ?? {})) {
    const q = await r.text(ref, tid, {}, lang);
    if (q.state === "ok") texts.set(tid, { id: tid, old: "", new: q.plain, source: q.source });
  }
  const summary = await r.summary(ref, lang);
  return { values, texts, name: summary?.name ?? id };
}

export async function computeDiff(
  oldSide: DiffSide,
  newSide: DiffSide,
  lang: string,
  onProgress: DiffProgress = () => {},
): Promise<DataDiff> {
  const t0 = Date.now();
  const ra = new KbResolver(oldSide.source);
  const rb = new KbResolver(newSide.source);
  const areas: DiffArea[] = [];
  const entities: DiffEntity[] = [];
  let step = 0;
  const total = KB_KINDS.length + 1;
  onProgress(step++, total, "texts");
  // the game texts of the language
  const [ta, tb] = await Promise.all([oldSide.source.textMap(lang), newSide.source.textMap(lang)]);
  const texts: DiffTextEntry[] = [];
  const textArea: DiffArea = { area: "texts", added: 0, changed: 0, removed: 0 };
  /** Keys whose text differs: an entity with the same record shows another text only through them. */
  const textKeys = new Set<string>();
  if (ta && tb) {
    for (const [k, a] of ta) {
      const b = tb.get(k);
      if (b === undefined) {
        if (newSide.prunedTexts) continue;
        textArea.removed++;
        textKeys.add(k);
        if (texts.length < TEXT_LIST_MAX) texts.push({ key: k, old: a, new: null });
      } else if (a !== b) {
        textArea.changed++;
        textKeys.add(k);
        if (texts.length < TEXT_LIST_MAX) texts.push({ key: k, old: a, new: b });
      }
    }
    if (!oldSide.prunedTexts) {
      for (const [k, b] of tb) {
        if (ta.has(k)) continue;
        textArea.added++;
        textKeys.add(k);
        if (texts.length < TEXT_LIST_MAX) texts.push({ key: k, old: null, new: b });
      }
    }
  }

  for (const kind of KB_KINDS) {
    onProgress(step++, total, kind);
    const def = KB_REGISTRY[kind];
    const [ma, mb] = await Promise.all([ra.recordsOf(kind), rb.recordsOf(kind)]);
    const area: DiffArea = { area: kind, added: 0, changed: 0, removed: 0 };
    // the rows of the tables: the values of both versions (a tier that exists in one of them)
    const rowsOf = (id: string) => (key: KbVariantKey) => {
      const vals = new Set<number>();
      for (const m of [ma, mb]) {
        const rec = m.get(id);
        if (rec) for (const t of Object.values(def.tables ?? {})) if (t.rows === key) t.values(rec).forEach((x: number) => vals.add(x));
      }
      return [...vals].sort((x, y) => x - y);
    };
    for (const [id] of mb) {
      if (ma.has(id)) continue;
      const s = await rb.summary({ kind, id }, lang);
      entities.push({ kind, id, name: s?.name ?? id, status: "added", values: [], texts: [] });
      area.added++;
    }
    for (const [id] of ma) {
      if (mb.has(id)) continue;
      const s = await ra.summary({ kind, id }, lang);
      entities.push({ kind, id, name: s?.name ?? id, status: "removed", values: [], texts: [] });
      area.removed++;
    }
    for (const [id, recA] of ma) {
      const recB = mb.get(id);
      if (!recB) continue;
      // the same record and none of its texts changed: the same page
      if (sameJson(recA, recB) && !(textKeys.size && mentions(recA, textKeys))) continue;
      const rows = rowsOf(id);
      const [fa, fb] = await Promise.all([
        entityFacts(ra, kind, id, (k) => rows(k), lang),
        entityFacts(rb, kind, id, (k) => rows(k), lang),
      ]);
      if (!fa || !fb) continue;
      const values: DiffValue[] = [];
      for (const key of new Set([...fa.values.keys(), ...fb.values.keys()])) {
        const a = fa.values.get(key);
        const b = fb.values.get(key);
        if ((a?.new ?? null) === (b?.new ?? null)) continue;
        values.push({
          field: (b ?? a)!.field,
          variant: (b ?? a)!.variant,
          old: a?.new ?? null,
          new: b?.new ?? null,
          source: b?.source ?? a?.source ?? null,
        });
      }
      const texts: DiffText[] = [];
      for (const tid of new Set([...fa.texts.keys(), ...fb.texts.keys()])) {
        const a = fa.texts.get(tid);
        const b = fb.texts.get(tid);
        if ((a?.new ?? "") === (b?.new ?? "")) continue;
        texts.push({ id: tid, old: a?.new ?? "", new: b?.new ?? "", source: b?.source ?? a?.source ?? null });
      }
      if (!values.length && !texts.length && fa.name === fb.name) continue;
      entities.push({
        kind,
        id,
        name: fb.name,
        ...(fa.name !== fb.name ? { oldName: fa.name } : {}),
        status: "changed",
        values,
        texts,
      });
      area.changed++;
    }
    areas.push(area);
  }
  areas.push(textArea);

  onProgress(total, total, "");
  const order = new Map<string, number>(KB_KINDS.map((k, i) => [k, i]));
  const statusOrder = { changed: 0, added: 1, removed: 2 };
  entities.sort(
    (a, b) =>
      order.get(a.kind)! - order.get(b.kind)! ||
      statusOrder[a.status] - statusOrder[b.status] ||
      a.name.localeCompare(b.name, lang) ||
      a.id.localeCompare(b.id),
  );
  return { version: DIFF_VERSION, lang, areas, entities, texts, seconds: (Date.now() - t0) / 1000 };
}
