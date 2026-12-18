/**
 * The data snapshot: the source rule (own data or snapshot), the schema check, the pack layout,
 * the files of the site; with the game files (gamefiles/) also the generator: manifest, validation,
 * sources, determinism, icons, and the roundtrip (the browser's reader gives the same values as
 * the extraction). See docs/data-snapshot.md.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { describe, expect, it } from "vitest";
import { extract, NEEDED_FILES } from "../src/lib/extract";
import { decode, isCompactKey, type Value } from "../src/lib/bindict";
import { mergeTexts, textLookup, translationKeys } from "../src/lib/game-texts";
import {
  checkManifest,
  packOf,
  SNAPSHOT_COMPRESSION,
  SNAPSHOT_FORMAT,
  SNAPSHOT_SCHEMA,
  type SnapshotSources,
} from "../src/lib/snapshot-format";
import { SnapshotData, snapshotMeta } from "../src/lib/snapshot";
import { readModule, resolveOpcodes } from "../src/lib/pymodule";
import { KbResolver } from "../src/lib/kb/resolve";
import type { KbDataSource } from "../src/lib/kb/source";
import { chooseSource, choiceFor, newerOf } from "../src/lib/source-choice";
import {
  loadGameContext,
  runCalc,
} from "../src/components/calculator/calc-engine";
import { restoreBuild } from "../src/lib/builds";
import { BEHAVIOR_PREFIX } from "../src/lib/deviations";
import { buildSnapshot } from "../scripts/snapshot/build";
import { BIG_KEY, planPacks, SMALL_PACK } from "../scripts/snapshot/packs";
import { blobSource } from "../scripts/snapshot/select";
import { gameFolder } from "../scripts/snapshot/files";
import { snapshotFiles } from "../scripts/snapshot/site-files";
import {
  nodeUnpack,
  openSnapshot,
  snapshotBlobs,
} from "../scripts/snapshot/verify";
import { iconArchive } from "./npk-fixtures";

const GF = path.resolve(__dirname, "../../gamefiles");
const TAR = path.join(GF, "oh-icons.tar");
const WASM = path.resolve(__dirname, "../public/zstd.wasm");
const haveGame = fs.existsSync(path.join(GF, "script.npk"));

const v = (
  id: string,
  svn: number | null,
  extractedAt = "2025-01-01T00:00:00Z",
) => ({
  id,
  svn,
  extractedAt,
  fingerprint: id,
});

describe("source rule: own data or the snapshot", () => {
  const own = v("own|a", 100, "2025-03-01T00:00:00Z");
  const snapNew = v("snapshot|x", 200, "2025-02-01T00:00:00Z");
  const snapOld = v("snapshot|y", 50, "2025-04-01T00:00:00Z");
  const snapSame = v("snapshot|z", 100, "2025-05-01T00:00:00Z");

  it("uses what exists", () => {
    expect(chooseSource(null, null, null).origin).toBe(null);
    expect(chooseSource(null, snapNew, null)).toMatchObject({
      origin: "snapshot",
      notice: null,
    });
    expect(chooseSource(own, null, null)).toMatchObject({
      origin: "own",
      notice: null,
    });
  });

  it("the newer game version wins; the same version: the own data", () => {
    expect(chooseSource(own, snapNew, null)).toMatchObject({
      origin: "snapshot",
      newer: "snapshot",
      chosen: false,
      notice: "snapshot-newer",
    });
    expect(chooseSource(own, snapOld, null)).toMatchObject({
      origin: "own",
      newer: "own",
      notice: null,
    });
    // a later snapshot of the same game version does not replace the own data
    expect(chooseSource(own, snapSame, null)).toMatchObject({
      origin: "own",
      newer: "same",
      notice: null,
    });
  });

  it("without a game version: the reading time decides", () => {
    expect(
      newerOf(v("o", null, "2025-03-01"), v("s", null, "2025-04-01")),
    ).toBe("snapshot");
    expect(newerOf(v("o", null, "2025-03-01"), v("s", 5, "2025-01-01"))).toBe(
      "own",
    );
    expect(newerOf(v("o", 7, "2025-03-01"), v("s", 7, "2025-03-01"))).toBe(
      "same",
    );
  });

  it("keeps the visitor's choice while both versions stay the same", () => {
    const keepOwn = choiceFor("own", own, snapNew)!;
    expect(chooseSource(own, snapNew, keepOwn)).toMatchObject({
      origin: "own",
      chosen: true,
      notice: "own-older-chosen",
    });
    const site = choiceFor("snapshot", own, snapOld)!;
    expect(chooseSource(own, snapOld, site)).toMatchObject({
      origin: "snapshot",
      chosen: true,
      notice: "snapshot-older-chosen",
    });
    // new own data or a new snapshot: the rule decides again
    expect(chooseSource(v("own|b", 300), snapNew, keepOwn)).toMatchObject({
      origin: "own",
      chosen: false,
    });
    expect(chooseSource(own, v("snapshot|w", 400), keepOwn)).toMatchObject({
      origin: "snapshot",
      chosen: false,
    });
    expect(choiceFor("own", null, snapNew)).toBe(null);
  });

  it("the worker follows the page (pinned origin)", () => {
    expect(chooseSource(own, snapNew, null, "own").origin).toBe("own");
    expect(chooseSource(null, snapNew, null, "snapshot").origin).toBe(
      "snapshot",
    );
  });
});

describe("manifest schema and packs", () => {
  const base = {
    format: SNAPSHOT_FORMAT,
    schema: SNAPSHOT_SCHEMA,
    compression: SNAPSHOT_COMPRESSION,
    id: "x",
    game: { svn: 1 },
    index: {},
    packs: [],
  };

  it("accepts the schema of this app only", () => {
    expect(checkManifest(base).ok).toBe(true);
    expect(checkManifest({ ...base, schema: SNAPSHOT_SCHEMA - 1 })).toEqual({
      ok: false,
      reason: "schema",
      schema: SNAPSHOT_SCHEMA - 1,
      svn: 1,
    });
    expect(
      checkManifest({ ...base, schema: SNAPSHOT_SCHEMA + 1 }),
    ).toMatchObject({ ok: false, reason: "schema" });
    expect(checkManifest({ ...base, format: "other" })).toMatchObject({
      ok: false,
      reason: "format",
    });
    expect(checkManifest(null)).toMatchObject({ ok: false, reason: "format" });
    expect(checkManifest({ ...base, packs: undefined })).toMatchObject({
      ok: false,
      reason: "format",
    });
    // gzip files of an older generator cannot be read
    expect(checkManifest({ ...base, compression: "gzip" })).toMatchObject({
      ok: false,
      reason: "format",
    });
  });

  it("cuts the packs by their readers", () => {
    const sizes = new Map([
      ["data/item_data", BIG_KEY],
      ["data/gun_base_params_data", 100_000],
      ["data/equip_data", 200_000],
      ["data/forge_data", 90_000],
      ["data/tiny_data", 1_000],
      ["tree/buff_1_1", 70_000],
      ["tree/buff_2_1", 70_000],
      ["behavior/player/x", 10_000],
      ["texts/en", 500],
    ]);
    const readers = new Map(
      Object.entries({
        "data/item_data": ["calc", "list:item"],
        "data/gun_base_params_data": ["calc"],
        "data/equip_data": ["calc", "list:weapon"],
        "data/forge_data": ["list:weapon", "calc"],
        "data/tiny_data": ["list:item"],
        "tree/buff_1_1": ["calc"],
      }).map(([k, v]) => [k, new Set(v)]),
    );
    const plan = planPacks(sizes, readers);
    expect(Object.fromEntries(plan)).toEqual({
      // a large key: a pack of its own
      "data/item_data": "item-data",
      // one reader: its name; the same readers (in any order): one pack
      "data/gun_base_params_data": "calc",
      "tree/buff_1_1": "calc",
      "data/equip_data": expect.stringMatching(/^shared-[0-9a-f]{8}$/),
      "data/forge_data": plan.get("data/equip_data"),
      // no reader: by prefix; small packs (below SMALL_PACK) together
      "tree/buff_2_1": "rest-tree",
      "data/tiny_data": "small",
      "behavior/player/x": "small",
      // the texts of a language: always their pack
      "texts/en": "texts-en",
    });
    expect(1_000 + 10_000).toBeLessThan(SMALL_PACK);
    // the same input gives the same packs
    expect([...planPacks(sizes, readers)]).toEqual([...plan]);
  });

  it("groups keys by prefix", () => {
    expect(packOf("data/item_data")).toBe("data");
    expect(packOf("data/unit_data/base_npc_data")).toBe("data");
    expect(packOf("tree/buff_1_1")).toBe("tree");
    expect(packOf("behavior/player/me01_x")).toBe("behavior");
    expect(packOf("module/global_params_data")).toBe("module");
    expect(packOf("pyref/string")).toBe("module");
    expect(packOf("texts/de")).toBe("texts-de");
    expect(() => packOf("icon/icon_x")).toThrow(); // icons are single files (iconFile)
    expect(() => packOf("translate/translate_data_en")).toThrow();
  });
});

describe("files of the site", () => {
  it("a build without a snapshot folder has no snapshot", () => {
    expect(
      snapshotFiles(path.join(os.tmpdir(), "no-such-snapshot-" + Date.now())),
    ).toBe(null);
  });

  it("a folder with a broken or incomplete manifest gives no snapshot", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oh-snap-"));
    fs.writeFileSync(path.join(dir, "manifest.json"), "{");
    expect(snapshotFiles(dir)).toBe(null);
    fs.writeFileSync(
      path.join(dir, "manifest.json"),
      JSON.stringify({
        format: SNAPSHOT_FORMAT,
        id: "x",
        index: { file: "index-0.json.gz" },
        packs: [],
      }),
    );
    expect(snapshotFiles(dir)).toBe(null); // the index file is missing
    fs.writeFileSync(path.join(dir, "index-0.json.gz"), "");
    expect(snapshotFiles(dir)).toEqual({
      id: "x",
      schema: undefined,
      files: ["manifest.json", "index-0.json.gz"],
    });
    fs.rmSync(dir, { recursive: true });
  });
});

/**
 * Timeout of the tests that build a snapshot from the game files or extract all tables (about 50-100 s
 * on a quiet machine, several times that when other agents load it): the default of 120 s is too short.
 */
const HEAVY = 600_000;

describe.skipIf(!haveGame)("snapshot of the game files", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "oh-snapshot-"));
  let built: Awaited<ReturnType<typeof buildSnapshot>>;

  it(
    "builds, validates and checks itself",
    async () => {
      // olderIcons: right after a game update gamefiles/ holds the icon pack of the previous version
      built = await buildSnapshot({
        gameDir: GF,
        outDir: out,
        olderIcons: true,
      });
      expect(built.report.critical).toEqual([]);
      expect(built.unchanged).toBe(false);
    },
    HEAVY,
  );

  it("writes a manifest that matches its files", async () => {
    const m = JSON.parse(
      fs.readFileSync(path.join(out, "manifest.json"), "utf8"),
    );
    expect(checkManifest(m).ok).toBe(true);
    expect(m.schema).toBe(SNAPSHOT_SCHEMA);
    expect(m.game.svn).toBe(built.meta.svn);
    expect(m.game.svn).toBeGreaterThan(0);
    // the content of the game files; the icons by their entries instead of the resource archives
    expect(m.game.fingerprint.split("|")[0]).toBe(
      built.meta.fingerprint.split("|")[0],
    );
    // the icon count follows what the folder offers (none, an icon package or resource archives)
    expect(m.game.fingerprint).toMatch(
      new RegExp(`\\|icons:${m.counts.icons}:[0-9a-f]{16}$`),
    );
    expect(m.counts.icons).toBeGreaterThanOrEqual(0);
    expect(Number.isNaN(Date.parse(m.createdAt))).toBe(false);
    expect(m.langs).toEqual(["en", "de"]);
    let total = 0;
    for (const f of [
      m.index,
      m.sources,
      ...m.packs,
      ...(m.icons ? [m.icons.index] : []),
    ]) {
      const bytes = fs.readFileSync(path.join(out, f.file));
      expect(bytes.length).toBe(f.bytes);
      expect(crypto.createHash("sha256").update(bytes).digest("hex")).toBe(
        f.sha256,
      );
      expect(f.file).toContain(f.sha256.slice(0, 16));
      expect(f.file).toMatch(/\.zst$/);
      expect(zlib.zstdDecompressSync(bytes).length).toBe(f.rawBytes);
      expect((await nodeUnpack(new Uint8Array(bytes), f.rawBytes)).length).toBe(
        f.rawBytes,
      );
      total += f.bytes;
    }
    // the icon files (PNG and WebP) are counted by the manifest
    const iconBytes = m.icons
      ? m.icons.bytes + m.icons.webp.bytes + m.icons.webp.thumbBytes
      : 0;
    total += iconBytes;
    expect(m.bytes).toBe(total);
    // far smaller than the extraction (about 160 MB): only what the app reads
    expect(m.bytes - iconBytes).toBeLessThan(20e6);
    const names = m.packs.map((p: { name: string }) => p.name);
    expect(names).toEqual(
      expect.arrayContaining(["calc", "item-data", "texts-en", "texts-de"]),
    );
    for (const n of names) expect(n).toMatch(/^[a-z0-9-]+$/);
    expect(snapshotFiles(out)?.files).toHaveLength(
      m.packs.length +
        3 +
        (m.icons
          ? m.icons.files + m.icons.webp.files + m.icons.webp.thumbs + 1
          : 0),
    );
  });

  it("gives the same values as the extraction (roundtrip with the browser's reader)", async () => {
    const game = await gameFolder(GF);
    const { items } = await extract({
      getFile: game.getFile,
      wasm: fs.readFileSync(WASM),
    });
    const full = new Map(items);
    const snap = openSnapshot(out);
    for (const key of [
      "data/gun_base_params_data",
      "data/item_data",
      "buff/buff_data",
      "data/global_params_data",
      "module/formula_data/damage_formula",
      "pyref/" + [...full.keys()].find((k) => k.startsWith("pyref/"))!.slice(6),
      [...full.keys()].find((k) => k.startsWith("tree/behavior_sco_me"))!,
      [...full.keys()].find((k) => k.startsWith("behavior/player/"))!,
    ]) {
      const [b] = await snap.getBlobs([key]);
      expect(b, key).toBeDefined();
      expect(
        Buffer.compare(Buffer.from(b!), Buffer.from(full.get(key)!)),
        key,
      ).toBe(0);
    }
    expect((await snap.getBlobs(["data/no_such_table"]))[0]).toBeUndefined();
    // the texts of the weapons: the same in both languages
    const bp = decode(full.get("data/item_data")!) as Record<
      string,
      Record<string, { args?: string[][] }>
    >;
    const names = Object.values(bp)
      .map((r) => r.name?.args?.[0]?.[0])
      .filter((s): s is string => typeof s === "string")
      .slice(0, 300);
    expect(names.length).toBe(300);
    for (const lang of ["en", "de"]) {
      const map = mergeTexts(
        translationKeys(full.keys(), lang).map(
          (k) => decode(full.get(k)!) as Record<string, string>,
        ),
      );
      const a = textLookup(map);
      const b = textLookup((await snap.texts(lang))!);
      for (const n of names) expect(b(n), n).toBe(a(n));
    }
    // the meta data for the data page
    const meta = snapshotMeta(snap.manifest, await snap.keys());
    expect(meta.svn).toBe(snap.manifest.game.svn);
    expect(meta.keys).toContain("data/gun_base_params_data");
    expect(
      meta.keys.some((k) => k.startsWith("texts/") || k.startsWith("icon/")),
    ).toBe(false);
  });

  it("keeps the sources for an incremental reading (NPK checksums, keys, content hashes)", async () => {
    const snap = openSnapshot(out);
    const raw = zlib.zstdDecompressSync(
      fs.readFileSync(path.join(out, snap.manifest.sources.file)),
    );
    const src = JSON.parse(new TextDecoder().decode(raw)) as SnapshotSources;
    expect(src.archives).toEqual(expect.arrayContaining(["script.npk"]));
    expect(src.version.svn).toBe(snap.manifest.game.svn);
    expect(src.files["package__npk__version__bin"].sha256).toMatch(
      /^[0-9a-f]{64}$/,
    );
    expect(src.dicts.length).toBeGreaterThan(0);
    const gun = src.entries.find(
      (e) => e[1] === "game_common/data/gun_base_params_data.pyc",
    )!;
    expect(gun[2]).toEqual(expect.any(Number)); // crc of the NPK index
    expect(gun[6]).toEqual(["data/gun_base_params_data"]);
    expect(src.derived["texts/en"]).toContain("translate/translate_data_en");
    // every snapshot key (except the merged texts and the derived items) comes from one source entry
    const fromSources = new Set([
      ...src.entries.flatMap((e) => e[6]),
      ...Object.keys(src.derived),
    ]);
    // the enemy catalog names the keys it was made of
    expect(src.derived["derived/enemies"]).toContain(
      "data/combat_prototype_data",
    );
    for (const k of await snap.keys()) expect(fromSources.has(k), k).toBe(true);
    // content hashes in the index
    const index = await snap.index();
    const e = index.get("data/gun_base_params_data")!;
    const [b] = await snap.getBlobs(["data/gun_base_params_data"]);
    expect(e.hash).toBe(
      crypto.createHash("sha256").update(b!).digest("hex").slice(0, 16),
    );
  });

  it("simulates builds with the same result (the logic trees that the simulation reaches)", async () => {
    const game = await gameFolder(GF);
    const { items } = await extract({
      getFile: game.getFile,
      wasm: fs.readFileSync(WASM),
    });
    const { blobs, texts } = await snapshotBlobs(openSnapshot(out));
    const ARMOR = {
      slots: [
        { slot: "helmet", id: "21001201", tier: 5, star: 1 },
        { slot: "mask", id: "26001201", tier: 5, star: 1 },
        { slot: "top", id: "22001201", tier: 5, star: 1 },
        { slot: "gloves", id: "25001201", tier: 5, star: 1 },
        { slot: "bottoms", id: "23000701", tier: 5, star: 1 },
      ],
    };
    const builds = [
      restoreBuild({
        weaponId: "13421201",
        bonuses: { weakspotHitRate: "30" },
      }),
      restoreBuild({
        weaponId: "13512301",
        loadout: {
          secondary: { use: true, weaponId: "13521401" },
          melee: { use: true, weaponId: "13931301" },
          plan: { mode: "auto" },
        },
      }),
      restoreBuild({
        weaponId: "13234301",
        mods: [{ slot: "weapon", code: "2400314", level: 17 }],
        armor: ARMOR,
      }),
    ];
    const ctl = { checkpoint: () => Promise.resolve(), progress: () => {} };
    const results = async (src: ReturnType<typeof blobSource>) => {
      const tr = src.textMap("en");
      const g = await loadGameContext(
        src.getTable,
        tr ? textLookup(tr) : null,
        () => src.keys(BEHAVIOR_PREFIX),
      );
      const out: string[] = [];
      // without the times ("ms", "searchMs": how long a simulation took)
      for (const b of builds)
        out.push(
          JSON.stringify(
            (await runCalc(g, { kind: "eval", build: b }, ctl)).eval,
            (k, x) => (/^ms$|Ms$/.test(k) ? undefined : x),
          ),
        );
      return out;
    };
    const a = await results(blobSource(new Map(items)));
    const b = await results(blobSource(blobs, texts));
    expect(a.every((x) => x.length > 1000)).toBe(true);
    // a short message instead of three long JSON texts
    expect(
      b.map((x, i) => (x === a[i] ? "same" : `build ${i} differs`)),
    ).toEqual(builds.map(() => "same"));
  });

  it("a page loads only the packs whose keys it reads", async () => {
    const m = openSnapshot(out).manifest;
    const fileOf = new Map(m.packs.map((p) => [p.file, p.name]));
    /** A page on a new reader: the packs it loads, the keys it reads, the unpacked bytes it did not need. */
    const page = async (
      run: (src: KbDataSource, snap: SnapshotData) => Promise<unknown>,
    ) => {
      const loaded = new Set<string>();
      const snap = new SnapshotData(
        m,
        async (f) => {
          if (fileOf.has(f)) loaded.add(fileOf.get(f)!);
          return new Uint8Array(fs.readFileSync(path.join(out, f)));
        },
        undefined,
        nodeUnpack,
      );
      const read = new Set<string>();
      let names: Promise<ReadonlyMap<number, string>> | null = null;
      const opcodes = () =>
        (names ??= (async () => {
          const keys = (await snap.keys()).filter((k) =>
            k.startsWith("pyref/"),
          );
          keys.forEach((k) => read.add(k));
          const blobs = await snap.getBlobs(keys);
          return resolveOpcodes(
            new Map(keys.map((k, i) => [k.slice(6), blobs[i]!])),
          ).names;
        })());
      const getTable = async (key: string): Promise<Value> => {
        read.add(key);
        const [b] = await snap.getBlobs([key]);
        if (!b) throw new Error(`table ${key} is not in the cache`);
        if (key.startsWith("module/"))
          return readModule(b, await opcodes()) as Value;
        if (key.startsWith("derived/"))
          return JSON.parse(new TextDecoder().decode(b)) as Value;
        return decode(b, { compact: isCompactKey(key) });
      };
      const src: KbDataSource = {
        info: async () => ({
          id: "t",
          svn: null,
          date: "",
          origin: "snapshot",
        }),
        getTable,
        keys: async (prefix) =>
          (await snap.keys()).filter((k) => k.startsWith(prefix)),
        translator: async (lang) => {
          read.add(`texts/${lang}`);
          const t = await snap.texts(lang);
          return t ? textLookup(t) : null;
        },
      };
      await run(src, snap);
      const index = await snap.index();
      // keys of the loaded packs that the page did not read, outside the pack "small"
      const unused: string[] = [];
      for (const [k, e] of index)
        if (loaded.has(e.pack) && !read.has(k) && e.pack !== "small")
          unused.push(k);
      return { loaded: [...loaded].sort(), unused };
    };
    const calc = await page(async (src) =>
      loadGameContext(src.getTable, await src.translator("en"), () =>
        src.keys(BEHAVIOR_PREFIX),
      ),
    );
    const weapons = await page((src) =>
      new KbResolver(src).list("weapon", "en", { defer: true }),
    );
    const items = await page((src) =>
      new KbResolver(src).list("item", "en", { defer: true }),
    );
    const mods = await page((src) =>
      new KbResolver(src).list("mod", "en", { defer: true }),
    );
    const data = await page((_src, snap) => snap.meta());
    // the data page: only the index
    expect(data.loaded).toEqual([]);
    // no texts of another language, nothing that only the simulation or another page reads; only
    // the small pack holds keys that a page does not need
    for (const p of [calc, weapons, items, mods]) {
      expect(p.loaded).not.toContain("texts-de");
      expect(p.loaded.some((n) => n.startsWith("rest-"))).toBe(false);
      expect(p.unused).toEqual([]);
    }
    const small = m.packs.find((p) => p.name === "small");
    expect(small?.rawBytes ?? 0).toBeLessThan(5 * SMALL_PACK);
    expect(calc.loaded).not.toContain("gift-input-data-client");
    expect(items.loaded).toContain("item-data");
    expect(mods.loaded).not.toContain("item-data");
    expect(weapons.loaded).not.toContain("calc");
    expect(items.loaded).not.toContain("calc");
  });

  it(
    "makes the same files again from the same game files",
    async () => {
      const before = fs.readFileSync(path.join(out, "manifest.json"), "utf8");
      const again = await buildSnapshot({
        gameDir: GF,
        outDir: out,
        verify: false,
        olderIcons: true,
      });
      expect(again.unchanged).toBe(true);
      expect(fs.readFileSync(path.join(out, "manifest.json"), "utf8")).toBe(
        before,
      );
      fs.rmSync(out, { recursive: true });
    },
    HEAVY,
  );

  it.skipIf(!fs.existsSync(TAR))(
    "takes the icons along when the folder has resource archives",
    async () => {
      const game = fs.mkdtempSync(path.join(os.tmpdir(), "oh-game-"));
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oh-snapshot-icons-"));
      fs.mkdirSync(path.join(game, "Documents"));
      for (const rel of NEEDED_FILES)
        fs.symlinkSync(path.join(GF, rel), path.join(game, rel));
      fs.writeFileSync(
        path.join(game, "res_normal_pack_1.npk"),
        iconArchive(TAR),
      );
      const r = await buildSnapshot({ gameDir: game, outDir: dir });
      expect(r.manifest.counts.icons).toBeGreaterThan(200);
      expect(r.manifest.counts.resArchives).toBe(1);
      const snap = openSnapshot(dir);
      const [png] = await snap.getIcons(["icon/icon_source_sniper_m82"]);
      expect([...png!.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
      const meta = snapshotMeta(snap.manifest, await snap.keys());
      expect(meta.icons).toBe(r.manifest.counts.icons);
      expect(meta.iconBytes).toBeGreaterThan(0);
      // icon sources: the .pvr entries of the resource archive
      const src = JSON.parse(
        zlib
          .zstdDecompressSync(
            fs.readFileSync(path.join(dir, snap.manifest.sources.file)),
          )
          .toString("utf8"),
      ) as SnapshotSources;
      expect(
        src.entries.some(
          (e) =>
            src.archives[e[0]] === "res_normal_pack_1.npk" &&
            e[6][0] === "icon/icon_source_sniper_m82",
        ),
      ).toBe(true);
      fs.rmSync(game, { recursive: true });
      fs.rmSync(dir, { recursive: true });
    },
    HEAVY,
  );
});
