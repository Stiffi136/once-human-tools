/**
 * The precomputed game context of the calculator (components/calculator/calc-pack.ts): the plain
 * codec (lib/plain-codec.ts), and with the game data (gamefiles/, else skipped) the same results
 * from the pack as from the tables: the context parts (names, lists, views), and the numbers,
 * simulation and replay of many builds (tests/calc-exercise.ts: every gun, melee weapon, cradle
 * override and bullet, every third mod, set, deviation, food and blueprint, enemies, full builds), in
 * English and German, with the trees from chunks and nothing read from the tables; and the files
 * that the site build makes from its snapshot (../snapshot, else skipped).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { GameContext } from "../src/components/calculator/build-calc";
import {
  loadGameContext,
  runCalc,
} from "../src/components/calculator/calc-engine";
import {
  makeCalcPack,
  openCalcPack,
  packTranslator,
  type CalcPackFiles,
} from "../src/components/calculator/calc-pack";
import { BEHAVIOR_PREFIX } from "../src/lib/deviations";
import {
  decodePlain,
  encodePlain,
  functionsLeft,
} from "../src/lib/plain-codec";
import { buildItemKeys } from "../src/components/calculator/calc-items";
import { exerciseBuilds } from "./calc-exercise";
import { snapshotCalcPack } from "../scripts/calc/site-calc";
import { blobSource } from "../scripts/snapshot/select";
import {
  nodeUnpack,
  openSnapshot,
  snapshotBlobs,
} from "../scripts/snapshot/verify";
import { textLookup } from "../src/lib/game-texts";
import type { SnapshotFile } from "../src/lib/snapshot-format";
import {
  getTable,
  haveGameData,
  languageTranslator,
  treeKeys,
} from "./game-tables";

const roundtrip = <T>(v: T): T =>
  decodePlain<T>(JSON.parse(JSON.stringify(encodePlain(v))));

describe("plain codec", () => {
  it("keeps maps, sets, undefined, special numbers and tag-like objects", () => {
    const v = {
      m: new Map<unknown, unknown>([
        [1, "a"],
        ["x", { y: [1, 2] }],
      ]),
      s: new Set([3, "b"]),
      u: undefined,
      list: [undefined, NaN, Infinity, -Infinity, -0, 1.5],
      tag: { $m: 1, $r: "x" },
      empty: {},
    };
    const out = roundtrip(v);
    expect(out.m).toEqual(v.m);
    expect(out.s).toEqual(v.s);
    expect("u" in out && out.u === undefined).toBe(true);
    expect(out.list.map((x) => (Object.is(x, -0) ? "-0" : String(x)))).toEqual([
      "undefined",
      "NaN",
      "Infinity",
      "-Infinity",
      "-0",
      "1.5",
    ]);
    expect(out.tag).toEqual({ $m: 1, $r: "x" });
    expect(out.empty).toEqual({});
  });

  it("keeps shared objects shared, also in cycles and as map keys", () => {
    const shared = { a: 1 };
    const cyc: { self?: unknown; list: unknown[] } = { list: [] };
    cyc.self = cyc;
    cyc.list.push(cyc, shared);
    const out = roundtrip({
      x: shared,
      y: [shared],
      m: new Map([[shared, shared]]),
      cyc,
    });
    expect(out.x).toBe(out.y[0]);
    expect([...out.m.keys()][0]).toBe(out.x);
    expect([...out.m.values()][0]).toBe(out.x);
    expect(out.cyc.self).toBe(out.cyc);
    expect(out.cyc.list[0]).toBe(out.cyc);
    expect(out.cyc.list[1]).toBe(out.x);
  });

  it("marks functions and refuses class instances", () => {
    const out = roundtrip({ f: (x: number) => x, deep: [{ g() {} }] });
    expect(functionsLeft(out).sort()).toEqual([".deep[0].g", ".f"]);
    class Thing {}
    expect(() => encodePlain({ t: new Thing() })).toThrow(
      /instance of Thing at \.t/,
    );
  });

  it("the translator of a pack gives the source text for a key it lacks", () => {
    const tr = packTranslator({
      format: 1,
      lang: "de",
      texts: [["a_$S@x", "A"]],
      origins: [["a_$S@x", "fallback"]],
    });
    expect(tr("a_$S@x")).toBe("A");
    expect(tr.origin?.("a_$S@x")).toBe("fallback");
    expect(tr("b_$S@y")).toBe("b");
    expect(tr.origin?.("b_$S@y")).toBe("source");
    expect(tr("constructor")).toBe("constructor");
  });
});

describe.skipIf(!haveGameData)("calc pack with the game data", () => {
  const keys = async (prefix: string) =>
    prefix.startsWith("tree/") ? treeKeys(prefix.slice(5)) : [];
  let files: CalcPackFiles;
  const fallbacks = new Set<string>();
  const chunksRead = new Set<number>();
  const base = (key: string) => {
    fallbacks.add(key);
    return getTable(key);
  };
  const ctl = { checkpoint: () => Promise.resolve(), progress: () => {} };
  // times of a run are no result
  const plain = (v: unknown) =>
    JSON.stringify(v, (k, x: unknown) =>
      k === "ms" ||
      k === "searchMs" ||
      k === "ev" ||
      k === "tr" ||
      k === "getTable"
        ? undefined
        : x instanceof Map
          ? [...x]
          : x instanceof Set
            ? [...x]
            : x,
    );

  it("makes the pack with the trees in chunks", async () => {
    files = await makeCalcPack(
      getTable,
      keys,
      { en: languageTranslator("en"), de: languageTranslator("de") },
      { chunks: true },
    );
    // through JSON, as the files of the site
    files = JSON.parse(JSON.stringify(files)) as CalcPackFiles;
    expect(files.chunks.length).toBeGreaterThan(10);
    expect(files.pack.trees!.names.length).toBe(files.pack.trees!.chunk.length);
    expect(files.texts.en.texts.length).toBeGreaterThan(5000);
  }, 120_000);

  for (const lang of ["en", "de"]) {
    it(`gives the same context and results as the tables (${lang})`, async () => {
      const tr = languageTranslator(lang);
      const full = await loadGameContext(getTable, tr, () =>
        keys(BEHAVIOR_PREFIX),
      );
      const packed: GameContext = openCalcPack(
        files.pack,
        files.texts[lang],
        base,
        async (i) => {
          chunksRead.add(i);
          return files.chunks[i];
        },
      ).context;
      for (const k of Object.keys(full) as (keyof GameContext)[])
        expect(plain(packed[k]), k).toBe(plain(full[k]));
      const builds = exerciseBuilds(full, 3);
      expect(builds.length).toBeGreaterThan(400);
      for (const [i, b] of builds.entries()) {
        const kinds =
          i >= builds.length - 2
            ? (["eval", "replay"] as const)
            : (["eval"] as const);
        for (const kind of kinds) {
          const a = plain(await runCalc(full, { kind, build: b }, ctl));
          const p = plain(await runCalc(packed, { kind, build: b }, ctl));
          expect(p, `${kind} of build ${i} (${b.weaponId})`).toBe(a);
        }
      }
      expect([...fallbacks]).toEqual([]);
      expect(chunksRead.size).toBeGreaterThan(0);
      expect(chunksRead.size).toBeLessThan(files.chunks.length);
    }, 300_000);
  }
});

describe.skipIf(!haveGameData)(
  "calc pack: the trees of a build in one round",
  () => {
    it("prefetch loads every chunk that the build's jobs read", async () => {
      const keys = async (prefix: string) =>
        prefix.startsWith("tree/") ? treeKeys(prefix.slice(5)) : [];
      const files = JSON.parse(
        JSON.stringify(
          await makeCalcPack(
            getTable,
            keys,
            { en: languageTranslator("en") },
            { chunks: true },
          ),
        ),
      ) as CalcPackFiles;
      const ctl = { checkpoint: () => Promise.resolve(), progress: () => {} };
      const probe = openCalcPack(files.pack, files.texts.en, getTable).context;
      const late: string[] = [];
      for (const b of exerciseBuilds(probe, 12)) {
        let running = false;
        const o = openCalcPack(
          files.pack,
          files.texts.en,
          getTable,
          async (i) => {
            if (running)
              late.push(`${buildItemKeys(b, probe).join(",")}: chunk ${i}`);
            return files.chunks[i];
          },
        );
        const g = o.context;
        await g.prefetch!(buildItemKeys(b, g));
        running = true;
        await runCalc(g, { kind: "eval", build: b }, ctl);
      }
      expect(late).toEqual([]);
    }, 300_000);
  },
);

const SNAPSHOT = path.resolve(
  process.env.SNAPSHOT_DIR ?? path.join(__dirname, "../../snapshot"),
);
const haveSnapshot = fs.existsSync(path.join(SNAPSHOT, "manifest.json"));

describe.skipIf(!haveSnapshot)("calc pack files of the site's snapshot", () => {
  it("the files give the game context of the snapshot's tables", async () => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), "oh-calc-pack-"));
    try {
      const site = await snapshotCalcPack(SNAPSHOT, out);
      const snap = openSnapshot(SNAPSHOT);
      expect(site.snapshot).toBe(snap.manifest.id);
      expect(Object.keys(site.texts).sort()).toEqual(
        [...snap.manifest.langs].sort(),
      );
      const files = [site.pack, ...Object.values(site.texts), ...site.trees];
      for (const f of files) {
        expect(f.file).toMatch(
          /^calc-context-(texts-[a-z]+-|trees-)?[0-9a-f]{16}\.json\.zst$/,
        );
        expect(fs.statSync(path.join(out, f.file)).size).toBe(f.bytes);
      }
      // the start of the calculator: the pack and one language, far below the tables (10 MB)
      expect(site.pack.bytes + site.texts.en.bytes).toBeLessThan(1_000_000);
      const read = async <T>(f: SnapshotFile): Promise<T> =>
        JSON.parse(
          new TextDecoder().decode(
            await nodeUnpack(
              new Uint8Array(fs.readFileSync(path.join(out, f.file))),
              f.rawBytes,
            ),
          ),
        ) as T;
      const { blobs, texts } = await snapshotBlobs(snap);
      const src = blobSource(blobs, texts);
      const tr = textLookup(src.textMap("en")!, null);
      const full = await loadGameContext(src.getTable, tr, () =>
        src.keys(BEHAVIOR_PREFIX),
      );
      const fallbacks: string[] = [];
      const packed = openCalcPack(
        await read(site.pack),
        await read(site.texts.en),
        (k) => {
          fallbacks.push(k);
          return src.getTable(k);
        },
        (i) => read(site.trees[i]),
      ).context;
      const ctl = { checkpoint: () => Promise.resolve(), progress: () => {} };
      const builds = exerciseBuilds(full, 40);
      for (const b of builds.slice(-6)) {
        const a = JSON.stringify(
          await runCalc(full, { kind: "eval", build: b }, ctl),
          dropTimes,
        );
        const p = JSON.stringify(
          await runCalc(packed, { kind: "eval", build: b }, ctl),
          dropTimes,
        );
        expect(p).toBe(a);
      }
      expect(fallbacks).toEqual([]);
    } finally {
      fs.rmSync(out, { recursive: true, force: true });
    }
  }, 300_000);
});

function dropTimes(k: string, x: unknown): unknown {
  return k === "ms" || k === "searchMs" ? undefined : x;
}
