/**
 * The icon pack (lib/icon-pack.ts, lib/tar.ts): the export of the browser and its import by the
 * snapshot generator (scripts/snapshot/icon-pack.ts), the icons of the snapshot as single files
 * (lazy loading), and the reuse of unchanged icons (lib/icon-cache.ts). With the game files and
 * gamefiles/oh-icons.tar (icon entries cut out of the resource archives) also: export -> import
 * gives the same bytes, a pack of another game version stops the generator, the generator gives
 * the same snapshot from a pack as from the resource archive, and the incremental reading of a full
 * game folder takes the icons from such a snapshot without decoding them. See docs/data-snapshot.md.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { beforeAll, describe, expect, it } from "vitest";
import {
  EXTRACT_SCHEMA,
  extract,
  NEEDED_FILES,
  type ExtractResult,
  type ItemSource,
} from "../src/lib/extract";
import { extractIncremental } from "../src/lib/extract-incremental";
import { reuseIcons, type IconCache } from "../src/lib/icon-cache";
import {
  checkPng,
  IconPackError,
  iconPackName,
  makeIconPack,
  readIconPack,
  reencodePng,
} from "../src/lib/icon-pack";
import {
  collectIconNames,
  crc32,
  encodePng,
  type IconLocation,
} from "../src/lib/icons";
import { iconFile, type SnapshotManifest } from "../src/lib/snapshot-format";
import { iconVariantFile, SnapshotData } from "../src/lib/snapshot";
import { chooseSource } from "../src/lib/source-choice";
import { tar, untar } from "../src/lib/tar";
import { buildSnapshot, SnapshotBuildError } from "../scripts/snapshot/build";
import { takeIconPack } from "../scripts/snapshot/icon-pack";
import { gameFolder } from "../scripts/snapshot/files";
import { snapshotFiles } from "../scripts/snapshot/site-files";
import { nodeUnpack, openSnapshot } from "../scripts/snapshot/verify";
import { GF, WASM } from "./game-fixtures";
import { iconArchive } from "./npk-fixtures";

const TAR = path.join(GF, "oh-icons.tar");
const haveIcons =
  fs.existsSync(path.join(GF, "script.npk")) && fs.existsSync(TAR);
const enc = new TextEncoder();
const join = (parts: Uint8Array[]) => new Uint8Array(Buffer.concat(parts));
const same = (a: Uint8Array | undefined, b: Uint8Array | undefined) =>
  !!a && !!b && Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;

async function png(w: number, h: number, seed = 1): Promise<Uint8Array> {
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < rgba.length; i++) rgba[i] = (i * seed * 31) & 255;
  return encodePng({ w, h, rgba });
}

/**
 * The same PNG with other deflate bytes (level 1), as the browser's CompressionStream gives: the
 * generator must make the same files from it.
 */
function otherDeflate(png: Uint8Array): Uint8Array {
  const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const parts: Uint8Array[] = [png.subarray(0, 8)];
  for (let p = 8; p < png.length; ) {
    const len = dv.getUint32(p);
    const type = png.subarray(p + 4, p + 8);
    let data = png.subarray(p + 8, p + 8 + len);
    if (String.fromCharCode(...type) === "IDAT")
      data = new Uint8Array(
        zlib.deflateSync(zlib.inflateSync(data), { level: 1 }),
      );
    const chunk = new Uint8Array(12 + data.length);
    const cv = new DataView(chunk.buffer);
    cv.setUint32(0, data.length);
    chunk.set(type, 4);
    chunk.set(data, 8);
    cv.setUint32(8 + data.length, crc32([type, data]));
    parts.push(chunk);
    p += 12 + len;
  }
  return join(parts);
}

const src = (
  archive: string,
  p: string,
  crc: number,
  size: number,
  key: string,
): ItemSource => ({
  archive,
  path: p,
  crc,
  size,
  zsize: size,
  flags: 3,
  keys: [key],
});

describe("tar", () => {
  it("writes and reads plain files, also long names", () => {
    const long = "icons/" + "a".repeat(120) + "/" + "b".repeat(90) + ".png";
    const files = [
      { name: "manifest.json", data: enc.encode("{}") },
      { name: long, data: new Uint8Array(1000).fill(7) },
      { name: "empty", data: new Uint8Array(0) },
    ];
    const bytes = tar(files);
    expect(bytes.length % 512).toBe(0);
    const back = untar(bytes);
    expect(back.map((f) => f.name)).toEqual(files.map((f) => f.name));
    back.forEach((f, i) =>
      expect(same(f.data, files[i].data) || files[i].data.length === 0).toBe(
        true,
      ),
    );
    // the same content gives the same bytes (no dates)
    expect(same(tar(files), bytes)).toBe(true);
  });

  it("refuses a damaged header", () => {
    const bytes = tar([{ name: "x", data: enc.encode("hello") }]);
    bytes[10] ^= 1;
    expect(() => untar(bytes)).toThrow(/damaged header/);
  });
});

describe("PNG check", () => {
  it("accepts the PNG of the encoder, refuses damaged ones", async () => {
    const p = await png(30, 20);
    expect(await checkPng(p)).toBe(null);
    const bad = p.slice();
    bad[40] ^= 0xff; // inside IHDR or IDAT: wrong CRC
    expect(await checkPng(bad)).toMatch(/CRC|IHDR/);
    expect(await checkPng(p.slice(0, p.length - 12))).toMatch(/IEND/);
    expect(
      await checkPng(
        enc.encode("not a png at all, but long enough to be read ......"),
      ),
    ).toMatch(/signature/);
    // decode and encode again: the same bytes
    expect(same(await reencodePng(p), p)).toBe(true);
  });
});

describe("icon pack: make and read", () => {
  const icons: [string, Uint8Array][] = [];
  const sources: ItemSource[] = [];
  beforeAll(async () => {
    icons.push(
      ["icon/a_one", await png(16, 8, 1)],
      ["icon/b_two", await png(8, 8, 2)],
      ["icon/c_old", await png(4, 4, 3)],
    );
    sources.push(
      src(
        "res_normal_pack_3.npk",
        "ui/dynamic_texpack/all_icon_res/weapon_icon_v3/a_one.pvr",
        11,
        100,
        "icon/a_one",
      ),
      src(
        "res_normal_pack_3.npk",
        "ui/dynamic_texpack/all_icon_res/weapon_icon_v3/a_one.pvr.meta",
        12,
        50,
        "icon/a_one",
      ),
      src(
        "res_normal_pack_10.npk",
        "ui/dynamic_texpack/all_icon_res/mods_icon_cbt2/b_two.pvr",
        13,
        80,
        "icon/b_two",
      ),
    );
  });
  const meta = {
    svn: 2464723,
    packageType: "steam",
    fingerprint: "c3:1:x|res:2:3:4",
    iconsWanted: 4,
  };

  it("roundtrip: the same bytes, the entries and the game version", async () => {
    const made = await makeIconPack({
      meta,
      icons,
      sources,
      appBuild: "test",
      extractSchema: EXTRACT_SCHEMA,
    });
    expect(made.name).toBe(iconPackName(2464723));
    expect(made.name).toBe("oh-icons-2464723.tar");
    expect(made.withoutSource).toEqual(["icon/c_old"]); // no source entry: left out
    const pack = await readIconPack(join(made.parts));
    expect(pack.icons.map(([k]) => k)).toEqual(["icon/a_one", "icon/b_two"]);
    for (const [k, b] of pack.icons)
      expect(same(b, icons.find(([x]) => x === k)![1])).toBe(true);
    const m = pack.manifest;
    expect(m.game).toEqual({
      svn: 2464723,
      packageType: "steam",
      fingerprint: "c3:1:x|res:2:3:4",
    });
    expect(m.app.extractSchema).toBe(EXTRACT_SCHEMA);
    expect(m.counts).toMatchObject({ icons: 2, iconsWanted: 4, archives: 2 });
    expect(m.archives).toEqual([
      "res_normal_pack_3.npk",
      "res_normal_pack_10.npk",
    ]);
    const a = m.icons.find((e) => e.key === "icon/a_one")!;
    expect(a.pvr).toMatchObject({
      archive: "res_normal_pack_3.npk",
      crc: 11,
      size: 100,
    });
    expect(a.meta).toMatchObject({ crc: 12, size: 50 });
    expect(a.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(m.icons.find((e) => e.key === "icon/b_two")!.meta).toBe(null);
  });

  it("refuses a damaged or foreign file", async () => {
    const made = await makeIconPack({
      meta,
      icons,
      sources,
      appBuild: "test",
      extractSchema: EXTRACT_SCHEMA,
    });
    const files = untar(join(made.parts));
    const broken = files.map((f) =>
      f.name.endsWith("a_one.png")
        ? { ...f, data: f.data.map((x, i) => (i === 50 ? x ^ 1 : x)) }
        : f,
    );
    await expect(readIconPack(tar(broken))).rejects.toThrow(/wrong SHA-256/);
    await expect(
      readIconPack(tar(files.filter((f) => f.name !== "manifest.json"))),
    ).rejects.toThrow(IconPackError);
    await expect(readIconPack(enc.encode("x".repeat(2000)))).rejects.toThrow(
      IconPackError,
    );
  });

  it("--older-icons: the newest pack of an older game version stands in, never a newer one", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "oh-olderpack-"));
    const write = async (svn: number, only?: string[]) => {
      const made = await makeIconPack({
        meta: { ...meta, svn },
        icons: icons.filter(([k]) => !only || only.includes(k)),
        sources,
        appBuild: "test",
        extractSchema: EXTRACT_SCHEMA,
      });
      const file = path.join(tmp, made.name);
      fs.writeFileSync(file, join(made.parts));
      return file;
    };
    const oldest = await write(2464000, ["icon/a_one"]);
    const older = await write(2464723);
    const newer = await write(2491298);
    const wanted = new Set(["icon/a_one", "icon/b_two", "icon/new_item"]);
    const files = [oldest, older, newer];
    // default: no pack of this version stops the generator, with a hint to the option
    await expect(takeIconPack(files, 2491297, wanted)).rejects.toThrow(
      /no icon pack of game version 2491297.*--older-icons/s,
    );
    const lines: string[] = [];
    const p = await takeIconPack(
      files,
      2491297,
      wanted,
      (l) => lines.push(l),
      true,
    );
    expect(path.basename(p.file)).toBe("oh-icons-2464723.tar");
    expect(p.svn).toBe(2464723);
    expect(p.icons.map(([k]) => k)).toEqual(["icon/a_one", "icon/b_two"]);
    expect(p.missing).toEqual(["icon/new_item"]);
    expect(lines.join("\n")).toMatch(/icons of game version 2464723 stand in/);
    expect(lines.join("\n")).toMatch(
      /left out: oh-icons-2464000\.tar .*oh-icons-2491298\.tar/,
    );
    // a pack of the same version wins; only a newer one: no stand-in
    expect(
      (await takeIconPack(files, 2464723, wanted, () => {}, true)).svn,
    ).toBe(2464723);
    await expect(
      takeIconPack([newer], 2491297, wanted, () => {}, true),
    ).rejects.toThrow(/no icon pack of game version 2491297/);
    fs.rmSync(tmp, { recursive: true, force: true });
  });
});

describe("icon pack with buff, keyword and element icons", () => {
  it("roundtrip: the generator takes the wanted ones and reports the missing ones", async () => {
    const R = "ui/dynamic_texpack/";
    const list: [string, string, number][] = [
      ["icon/debuff_fire", "hud_main_ui/buff_hud_icon/debuff_fire", 4],
      [
        "icon/sub_icon_defense_blue",
        "all_icon_res/sub_icon/sub_icon_defense_blue",
        5,
      ],
      [
        "icon/meme_cbt2_tab_icon_burn",
        "control_library_v2/meme_cbt2_tab_icon_burn",
        6,
      ],
      ["icon/common_v4_icon_fire_1", "card_new_ui_v2/common_v4_icon_fire_1", 7],
      ["icon/buff_old_unused", "hud_main_ui/buff_ui/buff_old_unused", 8],
    ];
    const icons: [string, Uint8Array][] = [];
    const sources: ItemSource[] = [];
    for (const [key, p, seed] of list) {
      icons.push([key, otherDeflate(await png(8, 8, seed))]);
      sources.push(
        src("res_normal_pack_331.npk", `${R}${p}.pvr`, seed, 100 + seed, key),
      );
      sources.push(
        src("res_normal_pack_331.npk", `${R}${p}.pvr.meta`, seed * 10, 50, key),
      );
    }
    const wanted = collectIconNames({
      buffLevels: {
        "(110200000, 1)": {
          buff_template_id: 110200000,
          icon_path: "debuff_fire.png",
        },
        "(5000, 1)": {
          buff_template_id: 5000,
          icon_path: "sub_icon_defense_blue",
        },
        "(6000, 1)": {
          buff_template_id: 6000,
          icon_path: "buff_not_in_pack.png",
        },
      },
      keywordTabs: {
        "8": {
          buff_tag_id: 301,
          icon_path: `${R}control_library_v2/meme_cbt2_tab_icon_burn.png`,
        },
      },
    });
    const made = await makeIconPack({
      meta: {
        svn: 2464723,
        packageType: "steam",
        fingerprint: "c4:1:x|res:1:2:3",
        iconsWanted: wanted.size,
      },
      icons,
      sources,
      appBuild: "test",
      extractSchema: EXTRACT_SCHEMA,
    });
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "oh-buffpack-"));
    const file = path.join(tmp, made.name);
    fs.writeFileSync(file, join(made.parts));
    const p = await takeIconPack([file], 2464723, wanted);
    expect(p.icons.map(([k]) => k)).toEqual([
      "icon/common_v4_icon_fire_1",
      "icon/debuff_fire",
      "icon/meme_cbt2_tab_icon_burn",
      "icon/sub_icon_defense_blue",
    ]);
    // the generator's PNG files are the Node encoding of the same pixels
    for (const [k, b] of p.icons) {
      const orig = icons.find(([x]) => x === k)![1];
      expect(await checkPng(b)).toBe(null);
      expect(same(b, await reencodePng(orig))).toBe(true);
    }
    expect(p.missing.sort()).toEqual([
      "icon/buff_not_in_pack",
      "icon/common_v4_icon_explosion_1",
      "icon/common_v4_icon_ice_1",
      "icon/common_v4_icon_radiation_1",
    ]);
    expect(p.unused).toBe(1);
    const fire = p.sources.filter((x) => x.keys.includes("icon/debuff_fire"));
    expect(fire.map((x) => x.path).sort()).toEqual([
      `${R}hud_main_ui/buff_hud_icon/debuff_fire.pvr`,
      `${R}hud_main_ui/buff_hud_icon/debuff_fire.pvr.meta`,
    ]);
    fs.rmSync(tmp, { recursive: true, force: true });
  });
});

describe("icon cache: unchanged entries are not decoded again", () => {
  const entry = (p: string, crc: number, size: number) => ({
    path: p,
    offset: 0,
    zsize: size,
    size,
    flags: 3,
    crc,
  });
  const loc = (p: string, crc: number, metaCrc?: number): IconLocation => ({
    pvr: {
      file: { size: 0, slice: () => new Blob() },
      entry: entry(p + ".pvr", crc, 10),
      archive: 0,
    },
    meta:
      metaCrc === undefined
        ? undefined
        : {
            file: { size: 0, slice: () => new Blob() },
            entry: entry(p + ".pvr.meta", metaCrc, 5),
            archive: 0,
          },
    rank: 0,
  });
  it("takes an icon only when the .pvr and .pvr.meta entries are the same", async () => {
    const found = new Map([
      ["icon/a", loc("x/a", 1, 2)],
      ["icon/b", loc("x/b", 3, 4)], // changed .pvr.meta
      ["icon/c", loc("x/c", 5)], // not in the cache
      ["icon/d", loc("x/d", 7)], // in the cache without a .pvr.meta, here too
    ]);
    const asked: string[][] = [];
    const cache: IconCache = {
      sources: [
        src("res_normal_pack_9.npk", "x/a.pvr", 1, 10, "icon/a"),
        src("res_normal_pack_9.npk", "x/a.pvr.meta", 2, 5, "icon/a"),
        src("res_normal_pack_9.npk", "x/b.pvr", 3, 10, "icon/b"),
        src("res_normal_pack_9.npk", "x/b.pvr.meta", 99, 5, "icon/b"),
        src("res_normal_pack_1.npk", "x/d.pvr", 7, 10, "icon/d"), // another archive: the content counts
      ],
      get: async (keys) => {
        asked.push(keys);
        return keys.map((k) => enc.encode(k));
      },
    };
    const { reused, rest } = await reuseIcons(found, [cache]);
    expect(reused.map(([k]) => k).sort()).toEqual(["icon/a", "icon/d"]);
    expect([...rest.keys()].sort()).toEqual(["icon/b", "icon/c"]);
    expect(asked).toEqual([["icon/a", "icon/d"]]);
    // a cache that fails is skipped
    const failing: IconCache = {
      ...cache,
      get: () => Promise.reject(new Error("offline")),
    };
    expect((await reuseIcons(found, [failing])).rest.size).toBe(4);
  });
});

describe.skipIf(!haveIcons)("icon pack with the game files", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "oh-iconpack-"));
  const wasm = fs.readFileSync(WASM);
  const gameRes = path.join(tmp, "game-res"); // the game files and a resource archive
  const gamePack = path.join(tmp, "game-pack"); // the game files and an icon pack, no resource archive
  const snapRes = path.join(tmp, "snap-res");
  const snapPack = path.join(tmp, "snap-pack");
  let full: ExtractResult;
  /** The icons of `full` with other deflate bytes (the browser's encoder). */
  let browserIcons: [string, Uint8Array][];
  let packBytes: Uint8Array;
  let packName = "";
  const times: Record<string, number> = {};

  const gameDir = (dir: string, res?: Uint8Array) => {
    fs.mkdirSync(path.join(dir, "Documents"), { recursive: true });
    for (const rel of NEEDED_FILES)
      fs.symlinkSync(path.join(GF, rel), path.join(dir, rel));
    if (res) fs.writeFileSync(path.join(dir, "res_normal_pack_1.npk"), res);
    return dir;
  };

  beforeAll(async () => {
    gameDir(gameRes, iconArchive(TAR, { crc: true }));
    const g = await gameFolder(gameRes);
    let t = Date.now();
    full = await extract({ getFile: g.getFile, res: g.res, wasm });
    times.full = (Date.now() - t) / 1000;
    // the export of the data page: the icons and sources of the own data (made by the browser)
    browserIcons = full.icons!.map(([k, b]) => [k, otherDeflate(b)]);
    t = Date.now();
    const made = await makeIconPack({
      meta: full.meta,
      icons: browserIcons,
      sources: full.sources,
      appBuild: "test",
      extractSchema: EXTRACT_SCHEMA,
    });
    times.export = (Date.now() - t) / 1000;
    packName = made.name;
    packBytes = join(made.parts);
    gameDir(gamePack);
    fs.writeFileSync(path.join(gamePack, packName), packBytes);
    await buildSnapshot({ gameDir: gameRes, outDir: snapRes, verify: false });
    await buildSnapshot({ gameDir: gamePack, outDir: snapPack, verify: true });
  }, 600_000);

  it("export -> import: the same PNG bytes and the NPK entries of every icon", async () => {
    expect(full.icons!.length).toBeGreaterThan(200);
    const pack = await readIconPack(packBytes);
    expect(pack.icons.length).toBe(full.icons!.length);
    const byKey = new Map(browserIcons);
    for (const [k, b] of pack.icons)
      expect(same(b, byKey.get(k)), k).toBe(true);
    // other bytes than Node's encoder, the same pixels
    expect(same(browserIcons[0][1], full.icons![0][1])).toBe(false);
    expect(same(await reencodePng(browserIcons[0][1]), full.icons![0][1])).toBe(
      true,
    );
    expect(pack.manifest.game.svn).toBe(full.meta.svn);
    expect(pack.manifest.archives).toEqual(["res_normal_pack_1.npk"]);
    const e = pack.manifest.icons.find(
      (x) => x.key === "icon/icon_source_sniper_m82",
    )!;
    expect(e.pvr.path).toMatch(/icon_source_sniper_m82\.pvr$/i);
    expect(e.pvr.crc).toBeGreaterThan(0);
  });

  it("the generator gives the same snapshot from the pack as from the resource archive", async () => {
    const a = openSnapshot(snapRes).manifest;
    const b = openSnapshot(snapPack).manifest;
    expect(a.icons?.from).toBe("archives");
    expect(b.icons).toMatchObject({ from: "pack", pack: packName });
    expect(b.id).toBe(a.id);
    expect(b.game).toEqual(a.game);
    expect(b.counts).toEqual(a.counts);
    expect(b.counts.icons).toBe(full.icons!.length);
    expect(b.counts.resArchives).toBe(1);
    // the fingerprint names the icons by their entries, not the archives that were at hand
    expect(b.game.fingerprint).toMatch(/\|icons:\d+:[0-9a-f]{16}$/);
    const filesA = snapshotFiles(snapRes)!.files;
    expect(snapshotFiles(snapPack)!.files).toEqual(filesA);
    for (const f of filesA) {
      if (f === "manifest.json") continue;
      expect(
        same(
          fs.readFileSync(path.join(snapRes, f)),
          fs.readFileSync(path.join(snapPack, f)),
        ),
        f,
      ).toBe(true);
    }
  });

  it("the icons of the snapshot load one by one: the index first, then only the asked files", async () => {
    const m = openSnapshot(snapPack).manifest;
    const reads: string[] = [];
    const snap = new SnapshotData(
      m,
      async (f) => {
        reads.push(f);
        return new Uint8Array(fs.readFileSync(path.join(snapPack, f)));
      },
      (f) => `https://example.org/snapshot/${f}`,
      nodeUnpack,
    );
    await snap.meta(); // the data page: the index, no icons
    expect(reads.some((f) => f.startsWith("icons"))).toBe(false);
    const keys = full.icons!.slice(0, 50).map(([k]) => k);
    const urls = await snap.iconUrls(keys);
    expect(reads.filter((f) => f.startsWith("icons/"))).toEqual([]); // URLs only: the browser loads them
    expect(reads.filter((f) => f.startsWith("icons-"))).toHaveLength(1);
    const index = await snap.iconIndex();
    // the page shows the WebP files: the full size by default, the small copy for lists
    const e0 = index.get(keys[0])!;
    expect(e0.webp).toMatch(/^[0-9a-f]{16}$/);
    expect(urls![0]).toBe(`https://example.org/snapshot/icons/${e0.webp}.webp`);
    const thumbs = await snap.iconUrls(keys, "thumb");
    const pngs = await snap.iconUrls(keys, "png");
    keys.forEach((k, i) => {
      const e = index.get(k)!;
      expect(thumbs![i]).toBe(
        `https://example.org/snapshot/${iconVariantFile(e, "thumb")}`,
      );
      expect(pngs![i]).toBe(`https://example.org/snapshot/${iconFile(e.hash)}`);
    });
    // larger icons have a small copy of their own
    expect(keys.some((k) => index.get(k)!.thumb !== index.get(k)!.webp)).toBe(
      true,
    );
    // a missing variant falls back: thumb -> full -> png
    const bare = { ...e0, webp: "", thumb: "" };
    expect(iconVariantFile(bare, "thumb")).toBe(iconFile(e0.hash));
    expect(iconVariantFile({ ...e0, thumb: "" }, "thumb")).toBe(
      `icons/${e0.webp}.webp`,
    );
    expect(await snap.iconUrls(["icon/not_there"])).toEqual([undefined]);
    const got = await snap.getIcons(keys.slice(0, 3));
    expect(reads.filter((f) => f.startsWith("icons/"))).toHaveLength(3);
    const byKey = new Map(full.icons!);
    got.forEach((b, i) => expect(same(b, byKey.get(keys[i]))).toBe(true));
    // no pack holds icons any more
    expect(m.packs.map((p) => p.name)).not.toContain("icon");
    expect(m.icons!.files).toBeLessThanOrEqual(m.icons!.count);
  });

  it("a pack of another game version stops the generator", async () => {
    const dir = gameDir(path.join(tmp, "game-other"));
    const other = await makeIconPack({
      meta: { ...full.meta, svn: (full.meta.svn ?? 0) + 1 },
      icons: full.icons!,
      sources: full.sources,
      appBuild: "test",
      extractSchema: EXTRACT_SCHEMA,
    });
    fs.writeFileSync(path.join(dir, other.name), join(other.parts));
    const out = path.join(tmp, "snap-other");
    await expect(
      buildSnapshot({ gameDir: dir, outDir: out, verify: false }),
    ).rejects.toThrow(
      new RegExp(`no icon pack of game version ${full.meta.svn}`),
    );
    await expect(
      buildSnapshot({ gameDir: dir, outDir: out, verify: false }),
    ).rejects.toBeInstanceOf(SnapshotBuildError);
    expect(fs.existsSync(path.join(out, "manifest.json"))).toBe(false);
  });

  it("a damaged pack stops it; resource archives win over a pack; missing icons are only reported", async () => {
    // damaged
    const dir = gameDir(path.join(tmp, "game-damaged"));
    const files = untar(packBytes).map((f, i) =>
      i === 3 ? { ...f, data: f.data.slice(0, 40) } : f,
    );
    fs.writeFileSync(path.join(dir, packName), tar(files));
    await expect(
      buildSnapshot({
        gameDir: dir,
        outDir: path.join(tmp, "snap-damaged"),
        verify: false,
      }),
    ).rejects.toThrow(/icon pack: .*damaged/s);
    // resource archive and a pack of another version: the archive is used, the pack is not read
    const both = gameDir(
      path.join(tmp, "game-both"),
      fs.readFileSync(path.join(gameRes, "res_normal_pack_1.npk")),
    );
    fs.writeFileSync(
      path.join(both, "oh-icons-1.tar"),
      enc.encode("not even a tar"),
    );
    const lines: string[] = [];
    const r = await buildSnapshot({
      gameDir: both,
      outDir: path.join(tmp, "snap-both"),
      verify: false,
      log: (l) => lines.push(l),
    });
    expect(r.manifest.icons?.from).toBe("archives");
    expect(r.manifest.id).toBe(openSnapshot(snapRes).manifest.id);
    expect(lines.join("\n")).toMatch(/icon pack oh-icons-1\.tar is not used/);
    // a pack without some icons
    const fewer = gameDir(path.join(tmp, "game-fewer"));
    const part = await makeIconPack({
      meta: full.meta,
      icons: full.icons!.slice(10),
      sources: full.sources,
      appBuild: "test",
      extractSchema: EXTRACT_SCHEMA,
    });
    fs.writeFileSync(path.join(fewer, part.name), join(part.parts));
    const log2: string[] = [];
    const r2 = await buildSnapshot({
      gameDir: fewer,
      outDir: path.join(tmp, "snap-fewer"),
      verify: false,
      log: (l) => log2.push(l),
    });
    expect(r2.manifest.counts.icons).toBe(full.icons!.length - 10);
    expect(log2.join("\n")).toMatch(/wanted icons are not in the pack/);
  }, 300_000);

  it("a full game folder reads the snapshot of the pack incrementally, without decoding its icons", async () => {
    const snap = openSnapshot(snapPack);
    const g = await gameFolder(gameRes);
    let t = Date.now();
    const r = await extractIncremental({
      getFile: g.getFile,
      res: g.res,
      wasm,
      snapshot: snap,
    });
    times.incremental = (Date.now() - t) / 1000;
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const res = r.result;
    expect(res.meta.mode).toBe("incremental");
    expect(res.meta.incremental).toMatchObject({
      changed: 0,
      added: 0,
      removed: 0,
    });
    expect(res.meta.iconsDecoded).toBe(0);
    expect(res.meta.iconsReused).toBe(full.icons!.length);
    const byKey = new Map(full.icons!);
    expect(res.icons!.length).toBe(full.icons!.length);
    for (const [k, b] of res.icons!)
      expect(same(b, byKey.get(k)), k).toBe(true);
    // the same game version as the snapshot: "same", the own data is used
    const m = snap.manifest as SnapshotManifest;
    const d = chooseSource(
      {
        id: "own|x",
        svn: res.meta.svn,
        extractedAt: res.meta.extractedAt,
        fingerprint: res.meta.fingerprint,
      },
      {
        id: `snapshot|${m.id}`,
        svn: m.game.svn,
        extractedAt: m.createdAt,
        fingerprint: m.game.fingerprint,
      },
      null,
    );
    expect(d).toMatchObject({ newer: "same", origin: "own" });
    // the same reading without the resource archive: no icons (the time without icons)
    t = Date.now();
    const r2 = await extractIncremental({
      getFile: g.getFile,
      wasm,
      snapshot: snap,
    });
    times.incrementalNoIcons = (Date.now() - t) / 1000;
    expect(r2.ok && r2.result.icons).toBe(null);
  }, 300_000);

  it("a changed icon is decoded again, the others come from the own data", async () => {
    // one icon gets the .pvr data of another one (other crc and size)
    const pack = await readIconPack(packBytes);
    const [a, b] = pack.manifest.icons
      .filter(
        (e) =>
          e.key.includes("weapon") || e.pvr.path.includes("weapon_icon_v3"),
      )
      .slice(0, 2);
    const dir = gameDir(
      path.join(tmp, "game-changed"),
      iconArchive(TAR, {
        crc: true,
        replace: new Map([[a.pvr.path, b.pvr.path]]),
      }),
    );
    const g = await gameFolder(dir);
    const own: IconCache = {
      sources: full.sources,
      get: async (keys) => {
        const m = new Map(full.icons!);
        return keys.map((k) => m.get(k));
      },
    };
    let t = Date.now();
    const r = await extract({
      getFile: g.getFile,
      res: g.res,
      wasm,
      iconCaches: [own],
    });
    times.reuse = (Date.now() - t) / 1000;
    expect(r.meta.iconsDecoded).toBe(1);
    expect(r.meta.iconsReused).toBe(full.icons!.length - 1);
    t = Date.now();
    const plain = await extract({ getFile: g.getFile, res: g.res, wasm });
    times.decodeAll = (Date.now() - t) / 1000;
    expect(plain.meta.iconsDecoded).toBe(full.icons!.length);
    const want = new Map(plain.icons!);
    for (const [k, png] of r.icons!)
      expect(same(png, want.get(k)), k).toBe(true);
    expect(same(want.get(a.key), new Map(full.icons!).get(a.key))).toBe(false);
    console.log(`[icon-pack] times (s): ${JSON.stringify(times)}`);
    fs.rmSync(tmp, { recursive: true, force: true });
  }, 300_000);
});
