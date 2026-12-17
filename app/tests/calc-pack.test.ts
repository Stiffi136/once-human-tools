/**
 * The precomputed game context of the calculator (components/calculator/calc-pack.ts): the plain
 * codec (lib/plain-codec.ts), and with the game data (gamefiles/, else skipped) the same results
 * from the pack as from the tables: the context parts (names, lists, views), and the numbers,
 * simulation and replay of many builds (tests/calc-exercise.ts: every gun, melee weapon, cradle
 * override and bullet, every third mod, set, deviation, food and blueprint, enemies, full builds), in
 * English and German, with the trees from chunks and nothing read from the tables.
 */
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
import { exerciseBuilds } from "./calc-exercise";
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
