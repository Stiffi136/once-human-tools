/**
 * Incremental reading (lib/extract-incremental.ts) and the diff of the data page (lib/data-diff.ts),
 * with the game files (skipped without gamefiles/). The incremental result must give the calculator
 * and the knowledge base the same data as a full extraction: the game context, every list and
 * entity page in English and German, all mods in a simulated build, and three builds. Game states:
 * the real files, only script.npk ("base", an older state), and a changed patch archive (Kukri
 * Attack 1,183 -> 1,200, a replaced tree that reaches trees outside the snapshot, a new tree); see
 * game-fixtures.ts.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { loadGameContext, runCalc } from "../src/components/calculator/calc-engine";
import { blobSource as storeSource, memoryStore } from "../src/lib/blob-source";
import { restoreBuild } from "../src/lib/builds";
import { computeDiff } from "../src/lib/data-diff";
import { BEHAVIOR_PREFIX } from "../src/lib/deviations";
import {
  contentFingerprint,
  EXTRACT_SCHEMA,
  extract,
  type ExtractResult,
  type InputFile,
} from "../src/lib/extract";
import { extractIncremental } from "../src/lib/extract-incremental";
import { textLookup } from "../src/lib/game-texts";
import { loadMods } from "../src/lib/mods";
import { SnapshotData } from "../src/lib/snapshot";
import { validateExtract } from "../src/lib/validate";
import { buildSnapshot } from "../scripts/snapshot/build";
import { gameFolder } from "../scripts/snapshot/files";
import { blobSource } from "../scripts/snapshot/select";
import { appViews, nodeUnpack, openSnapshot, snapshotBlobs } from "../scripts/snapshot/verify";
import { baseGame, changedGame, GF, KUKRI, WASM, type ChangedGame } from "./game-fixtures";

const haveGame = fs.existsSync(path.join(GF, "script.npk"));

// Tests that build snapshots and read all tables again: about 15-90 s each on a quiet machine, several times that when other agents
// load it. The default of 120 s for a test and 10 s for a hook is too short for them.
vi.setConfig({ testTimeout: 600_000, hookTimeout: 600_000 });

describe.skipIf(!haveGame)("incremental reading and diff", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "oh-incremental-"));
  const wasm = fs.readFileSync(WASM);
  const snapFull = path.join(tmp, "snap-full");
  const snapBase = path.join(tmp, "snap-base");
  const baseDir = path.join(tmp, "base");
  let changed: ChangedGame;
  const fullOf = new Map<string, ExtractResult>();
  const viewsOf = new Map<string, Map<string, string>>();

  beforeAll(async () => {
    baseGame(baseDir);
    // olderIcons: right after a game update gamefiles/ holds the icon pack of the previous version
    await buildSnapshot({ gameDir: GF, outDir: snapFull, verify: false, olderIcons: true });
    await buildSnapshot({ gameDir: baseDir, outDir: snapBase, verify: false });
    changed = await changedGame(path.join(tmp, "changed"), new Set(await openSnapshot(snapFull).keys()));
  }, 600_000); // two snapshot builds: 90-170 s under load, the default of 10 s for a hook is far too short

  const full = async (dir: string) => {
    let r = fullOf.get(dir);
    if (!r) {
      const g = await gameFolder(dir);
      r = await extract({ getFile: g.getFile, wasm });
      fullOf.set(dir, r);
    }
    return r;
  };
  const incremental = async (dir: string, snap: SnapshotData) => {
    const g = await gameFolder(dir);
    return extractIncremental({ getFile: g.getFile, wasm, snapshot: snap });
  };
  /** The game texts of a result: the merged maps ("texts/<lang>") when it has them. */
  const textsOf = (items: [string, Uint8Array][]) => {
    const out: Record<string, Map<string, string>> = {};
    for (const [k, b] of items)
      if (k.startsWith("texts/"))
        out[k.slice(6)] = new Map(Object.entries(JSON.parse(new TextDecoder().decode(b)) as Record<string, string>));
    return Object.keys(out).length ? out : undefined;
  };
  const sourceOf = (items: [string, Uint8Array][]) => blobSource(new Map(items), textsOf(items));
  const fullViews = async (dir: string) => {
    let v = viewsOf.get(dir);
    if (!v) viewsOf.set(dir, (v = await appViews(sourceOf((await full(dir)).items), ["en", "de"])));
    return v;
  };

  /** The calculator and the knowledge base see the same data. */
  async function expectSameAsFull(dir: string, items: [string, Uint8Array][]) {
    const a = await fullViews(dir);
    const b = await appViews(sourceOf(items), ["en", "de"]);
    const differ = [...a].filter(([k, v]) => b.get(k) !== v).map(([k]) => k);
    expect(differ.slice(0, 5)).toEqual([]);
    expect(b.size).toBe(a.size);
  }

  /** All mods in a build and three builds: the same simulation results. */
  async function expectSameSimulations(dir: string, items: [string, Uint8Array][]) {
    const A = sourceOf((await full(dir)).items);
    const B = sourceOf(items);
    const ctx = async (src: typeof A) =>
      loadGameContext(src.getTable, textLookup(src.textMap("en")!), () => src.keys(BEHAVIOR_PREFIX));
    const [ga, gb] = [await ctx(A), await ctx(B)];
    const ctl = { checkpoint: () => Promise.resolve(), progress: () => {} };
    const strip = (x: unknown) => JSON.stringify(x, (k, v) => (/^ms$|Ms$/.test(k) ? undefined : v));
    const builds = [
      ...(await loadMods(A.getTable)).mods.map((m) =>
        restoreBuild({ weaponId: "13421201", mods: [{ slot: m.slot, code: m.code, level: 10 }] }),
      ),
      restoreBuild({
        weaponId: "13512301",
        loadout: {
          secondary: { use: true, weaponId: "13521401" },
          melee: { use: true, weaponId: KUKRI },
          plan: { mode: "auto" },
        },
      }),
    ];
    let differ = 0;
    for (const build of builds) {
      const [ra, rb] = await Promise.all([
        runCalc(ga, { kind: "eval", build }, ctl),
        runCalc(gb, { kind: "eval", build }, ctl),
      ]);
      if (strip(ra.eval) !== strip(rb.eval)) differ++;
    }
    expect(builds.length).toBeGreaterThan(800);
    expect(differ).toBe(0);
  }

  it("the same files: everything from the snapshot, nothing unpacked", async () => {
    const r = await incremental(GF, openSnapshot(snapFull));
    if (!r.ok) throw new Error(r.reason);
    const s = r.result.meta.incremental!;
    expect([s.changed, s.added, s.removed, s.unpacked]).toEqual([0, 0, 0, 0]);
    expect(s.fromSnapshot).toBe(r.result.items.length);
    expect(r.result.items.map(([k]) => k)).toEqual(expect.arrayContaining(["texts/en", "texts/de"]));
    expect(r.result.meta.mode).toBe("incremental");
    // the same content fingerprint as a full reading: "current" on the next visit
    expect(r.result.meta.fingerprint).toBe((await full(GF)).meta.fingerprint);
    const report = await validateExtract({
      items: r.result.items,
      failed: r.result.meta.failed,
      gameTables: r.result.meta.gameTables,
      baselineTables: (await full(GF)).meta.gameTables,
    });
    expect(report.critical).toEqual([]);
    await expectSameAsFull(GF, r.result.items);
  });

  it("an update (snapshot of the older state): the changes are unpacked, the result is the full data", async () => {
    const r = await incremental(GF, openSnapshot(snapBase));
    if (!r.ok) throw new Error(r.reason);
    const s = r.result.meta.incremental!;
    expect(s.changed).toBeGreaterThan(100);
    expect(s.added).toBeGreaterThan(0);
    expect(s.fromSnapshot).toBeGreaterThan(5000);
    // every byte that both have is the same as in the full extraction
    const f = new Map((await full(GF)).items);
    for (const [k, b] of r.result.items) expect(Buffer.compare(Buffer.from(b), Buffer.from(f.get(k)!)), k).toBe(0);
    const report = await validateExtract({ items: r.result.items, failed: r.result.meta.failed, gameTables: r.result.meta.gameTables });
    expect(report.critical).toEqual([]);
    await expectSameAsFull(GF, r.result.items);
    await expectSameSimulations(GF, r.result.items);
  });

  it("entries that are gone (the newer snapshot, older own files)", async () => {
    const r = await incremental(baseDir, openSnapshot(snapFull));
    if (!r.ok) throw new Error(r.reason);
    expect(r.result.meta.incremental!.removed).toBeGreaterThan(0);
    await expectSameAsFull(baseDir, r.result.items);
  });

  it("changed entries: the closure brings the trees that the changed data reaches", async () => {
    const r = await incremental(changed.dir, openSnapshot(snapFull));
    if (!r.ok) throw new Error(r.reason);
    const s = r.result.meta.incremental!;
    expect(s.changedPaths).toEqual(
      expect.arrayContaining(["game_common/data/equip_origin_data.pyc", expect.stringContaining("logic_tree/buff_")]),
    );
    expect([s.changed, s.added]).toEqual([2, 1]);
    expect(s.closure).toBeGreaterThan(0);
    const keys = new Set(r.result.items.map(([k]) => k));
    for (const k of changed.reaches) expect(keys.has(k), k).toBe(true);
    await expectSameAsFull(changed.dir, r.result.items);
    await expectSameSimulations(changed.dir, r.result.items);
  });

  it("falls back to the full extraction when something does not fit", async () => {
    const snap = openSnapshot(snapFull);
    const read = async (f: string) => new Uint8Array(fs.readFileSync(path.join(snapFull, f)));
    const other = new SnapshotData({ ...snap.manifest, extractSchema: EXTRACT_SCHEMA - 1 }, read, undefined, nodeUnpack);
    expect(await incremental(GF, other)).toMatchObject({ ok: false, reason: "extract-schema" });
    const exe = new SnapshotData(snap.manifest, read, undefined, nodeUnpack);
    const src = await exe.sources();
    exe.sources = async () => ({ ...src, dicts: src.dicts.map((d) => ({ ...d, sha256: "0".repeat(64) })) });
    expect(await incremental(GF, exe)).toMatchObject({ ok: false, reason: "exe" });
    const old = new SnapshotData(snap.manifest, read, undefined, nodeUnpack);
    old.sources = async () => ({ ...src, reachedBuffs: undefined });
    expect(await incremental(GF, old)).toMatchObject({ ok: false, reason: "no-sources" });
    const broken = new SnapshotData(
      snap.manifest,
      async () => {
        throw new Error("offline");
      },
      undefined,
      nodeUnpack,
    );
    expect(await incremental(GF, broken)).toMatchObject({ ok: false, reason: "snapshot-error" });
  });

  it("the fingerprint follows the content, not the file dates", async () => {
    const g = await gameFolder(GF);
    const fp = await contentFingerprint(g.getFile);
    expect(fp).toBe((await full(GF)).meta.fingerprint);
    expect(fp.startsWith(`c${EXTRACT_SCHEMA}:`)).toBe(true);
    const touched = (rel: string): InputFile | null => {
      const f = g.getFile(rel);
      return f && { size: f.size, lastModified: 1, slice: (a, b) => f.slice(a, b) };
    };
    expect(await contentFingerprint(touched)).toBe(fp);
    expect(await contentFingerprint((await gameFolder(changed.dir)).getFile)).not.toBe(fp);
    expect(await contentFingerprint((await gameFolder(baseDir)).getFile)).not.toBe(fp);
  });

  describe("diff of the data page", () => {
    const sides = async (snapDir: string, dir: string, incrementalOwn = false) => {
      const s = await snapshotBlobs(openSnapshot(snapDir));
      let items = (await full(dir)).items;
      if (incrementalOwn) {
        const r = await incremental(dir, openSnapshot(snapDir));
        if (!r.ok) throw new Error(r.reason);
        items = r.result.items;
      }
      return [
        { source: storeSource(memoryStore(s.blobs, s.texts)), prunedTexts: true },
        { source: storeSource(memoryStore(new Map(items))), prunedTexts: items.some(([k]) => k.startsWith("texts/")) },
      ] as const;
    };

    it("shows the changed value with its name, field, variant and source", async () => {
      const [a, b] = await sides(snapFull, changed.dir, true);
      const d = await computeDiff(a, b, "en");
      expect(d.areas.filter((x) => x.added + x.changed + x.removed)).toEqual([
        { area: "weapon", added: 0, changed: 1, removed: 0 },
      ]);
      const kukri = d.entities.find((e) => e.id === KUKRI)!;
      expect(kukri).toMatchObject({ kind: "weapon", name: "Kukri", status: "changed" });
      expect(kukri.values).toContainEqual({
        field: "attack",
        variant: { tier: 5, star: 1 },
        old: "1,183",
        new: "1,200",
        source: expect.objectContaining({ table: "equip_origin_data", column: "gun_preset_attack" }),
      });
      const de = await computeDiff(a, b, "de");
      expect(de.entities.find((e) => e.id === KUKRI)!.values[0]).toMatchObject({ old: "1.183", new: "1.200" });
    });

    it("no difference between the snapshot and the same own data", async () => {
      const [a, b] = await sides(snapFull, GF, true);
      const d = await computeDiff(a, b, "en");
      expect(d.entities).toEqual([]);
      expect(d.areas.every((x) => x.added + x.changed + x.removed === 0)).toBe(true);
    });

    it("an older and a newer state: entities and game texts, old and new", async () => {
      const [a, b] = await sides(snapBase, GF);
      const d = await computeDiff(a, b, "en");
      const texts = d.areas.find((x) => x.area === "texts")!;
      expect(texts.changed).toBeGreaterThan(0);
      expect(d.texts.length).toBeGreaterThan(0);
      expect(d.texts[0].old).not.toBe(d.texts[0].new);
      expect(d.entities.length).toBeGreaterThan(10);
      const withText = d.entities.find((e) => e.texts.length)!;
      expect(withText.texts[0].old).not.toBe(withText.texts[0].new);
    });
  });
});
