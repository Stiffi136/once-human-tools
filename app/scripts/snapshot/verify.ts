/**
 * Reads a written snapshot back with the browser's reader (src/lib/snapshot.ts SnapshotData) and
 * compares it with the extraction it was made from:
 *
 *  - every blob and icon has the same bytes, every icon has its WebP files (the same size, the
 *    small copy within ICON_THUMB_PX),
 *  - every kept game text is the same,
 *  - the calculator's game context (loadGameContext) and every list and entity page of the
 *    knowledge base (English and German) are the same with both.
 *
 * Returns the differences (empty: the snapshot is good). Used by the generator and the tests.
 */
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { loadGameContext } from "../../src/components/calculator/calc-engine";
import { BEHAVIOR_PREFIX } from "../../src/lib/deviations";
import {
  FALLBACK_LANG,
  mergeTexts,
  textLookup,
  translationKeys,
} from "../../src/lib/game-texts";
import { decode } from "../../src/lib/bindict";
import { KbResolver } from "../../src/lib/kb/resolve";
import type { KbDataSource } from "../../src/lib/kb/source";
import { KB_KINDS } from "../../src/lib/kb/types";
import {
  checkManifest,
  ICON_THUMB_PX,
  SNAPSHOT_MANIFEST,
} from "../../src/lib/snapshot-format";
import {
  iconVariantFile,
  SnapshotData,
  zstdUnpack,
} from "../../src/lib/snapshot";
import { blobSource } from "./select";

/** zstd.wasm of the site, as the browser unpacks the snapshot (Node: from public/). */
export const nodeUnpack = zstdUnpack(async () =>
  fs.readFileSync(path.resolve(__dirname, "../../public/zstd.wasm")),
);

/** The snapshot of a folder, read with the browser's code (files from the disk instead of fetch). */
export function openSnapshot(dir: string): SnapshotData {
  const c = checkManifest(
    JSON.parse(fs.readFileSync(path.join(dir, SNAPSHOT_MANIFEST), "utf8")),
  );
  if (!c.ok)
    throw new Error(`${dir}: not a snapshot of this app (${c.reason})`);
  return new SnapshotData(
    c.manifest,
    async (file) => new Uint8Array(fs.readFileSync(path.join(dir, file))),
    undefined,
    nodeUnpack,
  );
}

/**
 * The WebP files of the icons: present, decodable, the full size as large as the PNG, the small
 * copy within ICON_THUMB_PX (and as the PNG when that is not larger). Returns the problems.
 */
export async function verifyIconWebps(
  dir: string,
  snap: SnapshotData,
): Promise<string[]> {
  const problems: string[] = [];
  const index = await snap.iconIndex();
  const size = new Map<string, Promise<{ w: number; h: number } | null>>();
  const dims = (file: string) => {
    let p = size.get(file);
    if (!p) {
      p = sharp(fs.readFileSync(path.join(dir, file)))
        .metadata()
        .then((m) => ({ w: m.width ?? 0, h: m.height ?? 0 }))
        .catch(() => null);
      size.set(file, p);
    }
    return p;
  };
  for (const [key, e] of index) {
    const png = await dims(iconVariantFile(e, "png"));
    const full = await dims(iconVariantFile(e, "full"));
    const thumb = await dims(iconVariantFile(e, "thumb"));
    if (!png || !full || !thumb) {
      problems.push(`${key}: an icon file is missing or broken`);
      continue;
    }
    if (full.w !== png.w || full.h !== png.h)
      problems.push(`${key}: the WebP has another size`);
    // the small copy: its own file only for a larger icon (else the full size stands in)
    const own = iconVariantFile(e, "thumb") !== iconVariantFile(e, "full");
    const want = Math.min(ICON_THUMB_PX, Math.max(png.w, png.h));
    if (own && Math.max(thumb.w, thumb.h) !== want)
      problems.push(
        `${key}: the small copy is ${thumb.w}x${thumb.h}, longest side ${want} expected`,
      );
  }
  return problems;
}

/** All blobs and the text maps of a snapshot, for blobSource. */
export async function snapshotBlobs(snap: SnapshotData): Promise<{
  blobs: Map<string, Uint8Array>;
  texts: Record<string, Map<string, string>>;
}> {
  const keys = await snap.keys();
  const values = await snap.getBlobs(keys);
  const blobs = new Map(keys.map((k, i) => [k, values[i]!]));
  const texts: Record<string, Map<string, string>> = {};
  for (const lang of snap.manifest.langs) {
    const m = await snap.texts(lang);
    if (m) texts[lang] = m;
  }
  return { blobs, texts };
}

/** Maps and sets as arrays; functions, evaluators and getTable left out. */
function plain(_key: string, v: unknown): unknown {
  if (typeof v === "function") return undefined;
  if (v instanceof Map) return [...v.entries()];
  if (v instanceof Set) return [...v];
  if (v && typeof v === "object" && v.constructor?.name === "BuffEvaluator")
    return undefined;
  return v;
}

function firstDifference(a: string, b: string): string {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return `…${a.slice(Math.max(0, i - 60), i + 60)}… vs …${b.slice(Math.max(0, i - 60), i + 60)}…`;
}

/** What the calculator and the knowledge base make of a data source, as JSON per part. */
export async function appViews(
  src: ReturnType<typeof blobSource>,
  langs: string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const translator = async (lang: string) => {
    const m = src.textMap(lang);
    // like data.ts: the English texts stand in for a text that the language does not have
    return m
      ? textLookup(
          m,
          lang === FALLBACK_LANG ? null : src.textMap(FALLBACK_LANG),
        )
      : null;
  };
  for (const lang of langs) {
    const ctx = await loadGameContext(
      src.getTable,
      await translator(lang),
      () => src.keys(BEHAVIOR_PREFIX),
    );
    for (const [k, v] of Object.entries(ctx))
      out.set(`calc ${lang} ${k}`, JSON.stringify(v, plain) ?? "");
  }
  const source: KbDataSource = {
    info: async () => ({ id: "verify", svn: null, date: "", origin: "own" }),
    getTable: src.getTable,
    keys: src.keys,
    translator,
  };
  const r = new KbResolver(source);
  for (const lang of langs) {
    for (const kind of KB_KINDS) {
      const list = await r.list(kind, lang);
      out.set(`kb ${lang} list ${kind}`, JSON.stringify(list));
      for (const row of list.rows)
        out.set(
          `kb ${lang} ${kind} ${row.id}`,
          JSON.stringify(await r.entity({ kind, id: row.id }, lang)),
        );
    }
  }
  return out;
}

export async function verifySnapshot(
  dir: string,
  items: [string, Uint8Array][],
  icons: [string, Uint8Array][],
  langs: string[],
): Promise<string[]> {
  const problems: string[] = [];
  const snap = openSnapshot(dir);
  const full = new Map([...items, ...icons]);
  const { blobs, texts } = await snapshotBlobs(snap);

  // the bytes
  for (const [k, b] of blobs) {
    const want = full.get(k);
    if (!want) problems.push(`${k}: not in the extraction`);
    else if (Buffer.compare(Buffer.from(b), Buffer.from(want)) !== 0)
      problems.push(`${k}: other bytes`);
  }
  const iconKeys = icons.map(([k]) => k);
  const got = await snap.getIcons(iconKeys);
  iconKeys.forEach((k, i) => {
    if (
      !got[i] ||
      Buffer.compare(Buffer.from(got[i]!), Buffer.from(full.get(k)!)) !== 0
    )
      problems.push(`${k}: icon missing or other bytes`);
  });
  problems.push(...(await verifyIconWebps(dir, snap)));

  // the texts
  const fullBlobs = new Map(items);
  for (const lang of langs) {
    const keys = translationKeys(fullBlobs.keys(), lang);
    if (!keys.length) continue;
    const map = mergeTexts(
      keys.map((k) => decode(fullBlobs.get(k)!) as Record<string, string>),
    );
    const mine = texts[lang];
    if (!mine) {
      problems.push(`texts/${lang}: missing`);
      continue;
    }
    for (const [k, v] of mine)
      if (map.get(k) !== v) problems.push(`texts/${lang} ${k}: other text`);
  }

  // what the app makes of it
  const a = await appViews(blobSource(fullBlobs), langs);
  const b = await appViews(blobSource(blobs, texts), langs);
  for (const [k, v] of a) {
    const w = b.get(k);
    if (w === undefined) problems.push(`${k}: missing with the snapshot`);
    else if (w !== v) problems.push(`${k}: differs: ${firstDifference(v, w)}`);
  }
  return problems;
}
