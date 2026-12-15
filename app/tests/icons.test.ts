/**
 * Icons: PVR3/DXT5 decoding, PNG encoding, index search in a synthetic NPK archive.
 * The tests with real icons need gamefiles/oh-icons.tar (a few hundred icons cut out of
 * the game's resource archives) and are skipped without it.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ELEMENT_ICONS,
  ICON_FOLDERS,
  buffIconNames,
  collectIconNames,
  keywordIconNames,
  cropFromMeta,
  decodePvrDxt5,
  encodePng,
  iconKey,
  locateIcons,
  modIconNames,
  unpackIcons,
  weaponIconNames,
  type Image,
} from "../src/lib/icons";
import {
  extract,
  contentFingerprintOf,
  NEEDED_FILES,
  resArchives,
  type InputFile,
} from "../src/lib/extract";
import { readIndex } from "../src/lib/npk";
import { Zstd } from "../src/lib/zstd";
import { makeNpk, readTar, type Item } from "./npk-fixtures";

/** The keys of collectIconNames without the element icons (which it always adds). */
const tableKeys = (keys: Set<string>) =>
  [...keys]
    .filter((k) => !Object.values(ELEMENT_ICONS).map(iconKey).includes(k))
    .sort();

const GF = path.resolve(__dirname, "../../gamefiles");
const TAR = path.join(GF, "oh-icons.tar");
const WASM = path.resolve(__dirname, "../public/zstd.wasm");

/** PVR3 file with DXT5 data (width x height, first mipmap only). */
function pvr(w: number, h: number, blocks: number[][]): Uint8Array {
  const out = new Uint8Array(52 + blocks.length * 16);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x03525650, true);
  dv.setUint32(8, 11, true); // DXT5
  dv.setUint32(24, h, true);
  dv.setUint32(28, w, true);
  blocks.forEach((b, i) => out.set(b, 52 + i * 16));
  return out;
}

/** A DXT5 block: alpha endpoints + 16 3-bit alpha indices, colour endpoints + 16 2-bit indices. */
function block(
  a0: number,
  a1: number,
  ai: number[],
  c0: number,
  c1: number,
  ci: number[],
): number[] {
  let alpha = 0n;
  ai.forEach((v, i) => (alpha |= BigInt(v) << BigInt(3 * i)));
  let col = 0;
  ci.forEach((v, i) => (col |= v << (2 * i)));
  const b = [a0, a1];
  for (let i = 0; i < 6; i++) b.push(Number((alpha >> BigInt(8 * i)) & 255n));
  b.push(c0 & 255, c0 >> 8, c1 & 255, c1 >> 8);
  for (let i = 0; i < 4; i++) b.push((col >>> (8 * i)) & 255);
  return b;
}

const zeros = (n: number) => new Array<number>(n).fill(0);

describe("PVR3 / DXT5 decoder", () => {
  it("decodes colour and alpha of a synthetic block", () => {
    // red (RGB565 0xf800) and blue (0x001f); alpha 255 / 0 with 6 interpolated steps
    const ci = zeros(16).map((_, i) => i % 4); // pixel i uses colour index i % 4
    const ai = zeros(16).map((_, i) => i % 8); // alpha index 0..7, 0..7
    const img = decodePvrDxt5(
      pvr(4, 4, [block(255, 0, ai, 0xf800, 0x001f, ci)]),
    );
    expect([img.w, img.h]).toEqual([4, 4]);
    const px = (i: number) => [...img.rgba.subarray(i * 4, i * 4 + 4)];
    expect(px(0)).toEqual([255, 0, 0, 255]); // colour 0, alpha 255
    expect(px(1)).toEqual([0, 0, 255, 0]); // colour 1, alpha 0
    expect(px(2)).toEqual([170, 0, 85, 218]); // 2/3 red + 1/3 blue, alpha (6*255)/7
    expect(px(3)).toEqual([85, 0, 170, 182]); // 1/3 red + 2/3 blue, alpha (5*255 + 0)/7
    expect(px(7)[3]).toBe(36); // alpha index 7: (1*255)/7
  });

  it("uses the 6-value alpha mode when a0 <= a1 (index 6 = 0, 7 = 255)", () => {
    const ai = zeros(16).map((_, i) => 6 + (i % 2));
    const img = decodePvrDxt5(pvr(4, 4, [block(0, 255, ai, 0, 0, zeros(16))]));
    expect(img.rgba[3]).toBe(0);
    expect(img.rgba[7]).toBe(255);
  });

  it("handles sizes that are not a multiple of 4", () => {
    const b = block(255, 255, zeros(16), 0xffff, 0xffff, zeros(16));
    const img = decodePvrDxt5(pvr(6, 5, [b, b, b, b])); // 2 x 2 blocks
    expect(img.rgba.length).toBe(6 * 5 * 4);
    expect([...img.rgba.subarray(-4)]).toEqual([255, 255, 255, 255]);
  });

  it("rejects other formats and truncated data", () => {
    const f = pvr(4, 4, [block(255, 0, zeros(16), 0, 0, zeros(16))]);
    expect(() => decodePvrDxt5(f.subarray(0, 60))).toThrow(/truncated/);
    new DataView(f.buffer).setUint32(8, 7, true); // DXT1
    expect(() => decodePvrDxt5(f)).toThrow(/pixel format/);
    expect(() => decodePvrDxt5(new Uint8Array(80))).toThrow(/PVR3/);
  });
});

describe("crop from the .meta file", () => {
  const xml = (ow: number, oh: number, bl: number, bu: number) =>
    `<MetaInfo><Origin Width="${ow}" Height="${oh}" Depth="1"/>` +
    `<Cook CookWidth="${ow + 2}" CookHeight="${oh + 4}" BorderHLeft="${bl}" BorderHRight="1" BorderVUp="${bu}" BorderVBottom="2"/></MetaInfo>`;
  it("cuts the border", () => {
    expect(cropFromMeta(xml(518, 216, 1, 2), 520, 220)).toEqual({
      x: 1,
      y: 2,
      w: 518,
      h: 216,
    });
  });
  it("ignores missing or inconsistent meta data", () => {
    expect(cropFromMeta("", 520, 220)).toBeNull();
    expect(cropFromMeta(xml(518, 216, 1, 2), 100, 100)).toBeNull();
    expect(cropFromMeta(xml(4, 4, 0, 0), 4, 4)).toBeNull();
  });
});

/** Decode a PNG made by encodePng (all five filter types) back to RGBA. */
async function readPng(png: Uint8Array): Promise<Image> {
  expect([...png.subarray(0, 8)]).toEqual([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  ]);
  const dv = new DataView(png.buffer, png.byteOffset);
  const w = dv.getUint32(16);
  const h = dv.getUint32(20);
  expect([...png.subarray(24, 29)]).toEqual([8, 6, 0, 0, 0]);
  const idat: Uint8Array[] = [];
  for (let p = 8; p < png.length; ) {
    const len = dv.getUint32(p);
    const type = String.fromCharCode(...png.subarray(p + 4, p + 8));
    if (type === "IDAT") idat.push(png.subarray(p + 8, p + 8 + len));
    p += 12 + len;
  }
  const ds = new Blob(idat as BlobPart[])
    .stream()
    .pipeThrough(new DecompressionStream("deflate"));
  const raw = new Uint8Array(await new Response(ds).arrayBuffer());
  const stride = w * 4;
  const rgba = new Uint8Array(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    for (let i = 0; i < stride; i++) {
      const x = raw[y * (stride + 1) + 1 + i];
      const a = i >= 4 ? rgba[y * stride + i - 4] : 0;
      const b = y ? rgba[(y - 1) * stride + i] : 0;
      const c = y && i >= 4 ? rgba[(y - 1) * stride + i - 4] : 0;
      const p = a + b - c;
      const pa = Math.abs(p - a);
      const pb = Math.abs(p - b);
      const pc = Math.abs(p - c);
      const pred = [
        0,
        a,
        b,
        (a + b) >> 1,
        pa <= pb && pa <= pc ? a : pb <= pc ? b : c,
      ][f];
      rgba[y * stride + i] = (x + pred) & 255;
    }
  }
  return { w, h, rgba };
}

describe("PNG encoder", () => {
  it("round-trips RGBA (transparent pixels lose their colour)", async () => {
    const w = 37;
    const h = 23;
    const rgba = new Uint8Array(w * h * 4);
    for (let i = 0; i < rgba.length; i += 4) {
      const p = i / 4;
      rgba.set(
        [
          (p * 7) & 255,
          (p * 13) & 255,
          (p * 3) & 255,
          p % 5 === 0 ? 0 : (p * 11) & 255,
        ],
        i,
      );
    }
    const back = await readPng(await encodePng({ w, h, rgba }));
    expect([back.w, back.h]).toEqual([w, h]);
    for (let i = 0; i < rgba.length; i += 4) {
      const want =
        rgba[i + 3] === 0 ? [0, 0, 0, 0] : [...rgba.subarray(i, i + 4)];
      expect([...back.rgba.subarray(i, i + 4)]).toEqual(want);
    }
  });
});

describe("icon names", () => {
  it("normalises names to cache keys", () => {
    expect(iconKey("icon_source_sniper_m82.png")).toBe(
      "icon/icon_source_sniper_m82",
    );
    expect(iconKey("UI/Dir/Icon_X.PVR")).toBe("icon/icon_x");
    expect(iconKey("icon/abc")).toBe("icon/abc");
  });

  it("collects the names of weapons and mods", () => {
    const blueprints = {
      "100": { gun_item_no: 1 },
      "101": { gun_item_no: 2 },
      "102": { gun_item_no: 3 },
    };
    const items = {
      "1": { icon: "w1.png", icon_equip: "e1.png", forge_icon: "f1.png" },
      "2": { icon: "w2.png", icon_equip: "" },
      "9": { icon: "other.png" }, // no gun
    };
    const mods = {
      "7": { icon_path: "m.png" },
      "8": { icon_path: "m.png" },
      "9": {},
    };
    expect(weaponIconNames(blueprints, items)["100"]).toEqual({
      icon: "w1.png",
      equip: "e1.png",
      forge: "f1.png",
    });
    expect(modIconNames(mods)).toEqual({ "7": "m.png", "8": "m.png" });
    expect(tableKeys(collectIconNames({ blueprints, items, mods }))).toEqual([
      "icon/e1",
      "icon/f1",
      "icon/m",
      "icon/w1",
      "icon/w2",
    ]);
  });
});

// ---- synthetic NPK (tests/npk-fixtures.ts) ----

const blob = (b: Uint8Array) => new Blob([b as BlobPart]);
const file = (b: Uint8Array) => ({
  size: b.length,
  slice: (s: number, e: number) => blob(b).slice(s, e),
});
const stored = (path: string, data: Uint8Array): Item => ({
  path,
  data,
  size: data.length,
  flags: 0,
});

describe("index search in a synthetic archive", () => {
  const rootDir = "ui\\dynamic_texpack\\";
  const img = pvr(4, 4, [block(255, 255, zeros(16), 0xf800, 0, zeros(16))]);
  const xml = new TextEncoder().encode(
    '<Origin Width="3" Height="2"/><Cook BorderHLeft="1" BorderVUp="1"/>',
  );
  const a = makeNpk([
    stored("some\\other\\file.txt", new Uint8Array(5)),
    stored(rootDir + "all_icon_res\\weapon_icon_v3\\Gun_A.pvr", img),
    stored(rootDir + "all_icon_res\\weapon_icon_v3\\Gun_A.pvr.meta", xml),
    stored(rootDir + "all_icon_res\\weapon_icon_v3\\unwanted.pvr", img),
    stored(
      rootDir + "all_icon_res\\mods_icon_cbt2\\mods_new\\icon_mod_b.pvr",
      img,
    ),
    stored(rootDir + "gun_skin\\gun_skin\\gun_a.pvr", img), // lower priority than weapon_icon_v3
    stored(rootDir + "elsewhere\\gun_a.pvr", img), // not an icon folder
  ]);

  it("lists entries with / separators and applies the filter", async () => {
    const f = file(a);
    const read = async (o: number, l: number) =>
      new Uint8Array(await f.slice(o, o + l).arrayBuffer());
    const all = await readIndex(read, f.size);
    expect(all).toHaveLength(7);
    expect(all[1].path).toBe(
      "ui/dynamic_texpack/all_icon_res/weapon_icon_v3/Gun_A.pvr",
    );
    expect(all[1].zsize).toBe(img.length);
    expect(all[1].flags).toBe(0);
    const some = await readIndex(read, f.size, (p) => p.endsWith(".meta"));
    expect(some.map((e) => e.path)).toEqual([
      "ui/dynamic_texpack/all_icon_res/weapon_icon_v3/Gun_A.pvr.meta",
    ]);
  });

  it("finds wanted icons by folder, ignores the rest, and unpacks to PNG", async () => {
    const b = makeNpk([
      stored(rootDir + "all_icon_res\\weapon_icon_v2\\gun_a.pvr", img),
    ]);
    const failed: [string, string][] = [];
    const found = await locateIcons(
      [
        ["res_normal_pack_1.npk", file(a)],
        ["res_normal_pack_2.npk", file(b)],
        ["res_normal_pack_3.npk", file(new Uint8Array(100))], // broken archive
      ],
      new Set(["icon/gun_a", "icon/icon_mod_b", "icon/missing"]),
      undefined,
      failed,
    );
    expect([...found.keys()].sort()).toEqual(["icon/gun_a", "icon/icon_mod_b"]);
    expect(found.get("icon/gun_a")!.rank).toBe(0); // v3 beats v2 and gun_skin
    expect(found.get("icon/gun_a")!.pvr.archive).toBe(0);
    expect(found.get("icon/gun_a")!.meta).toBeDefined();
    expect(found.get("icon/icon_mod_b")!.meta).toBeUndefined();
    expect(failed.map(([n]) => n)).toEqual(["res_normal_pack_3.npk"]);

    const icons = await unpackIcons(found, null as unknown as Zstd); // stored entries need no zstd
    const gun = await readPng(icons.find(([k]) => k === "icon/gun_a")![1]);
    expect([gun.w, gun.h]).toEqual([3, 2]); // cropped by the meta data
    expect([...gun.rgba.subarray(0, 4)]).toEqual([255, 0, 0, 255]);
    const mod = await readPng(icons.find(([k]) => k === "icon/icon_mod_b")![1]);
    expect([mod.w, mod.h]).toEqual([4, 4]);
  });
});

// ---- real icons ----

describe.skipIf(!fs.existsSync(TAR) || !fs.existsSync(WASM))(
  "real icons (gamefiles/oh-icons.tar)",
  () => {
    const entries = fs.existsSync(TAR)
      ? readTar(TAR)
      : new Map<string, never>();
    const base = "ui/dynamic_texpack/all_icon_res/";
    const m82 = base + "weapon_icon_v2/icon_source_sniper_m82.pvr";
    const mod = base + "mods_icon_cbt2/mods_new/icon_mods_cbt2_bl2.pvr";

    /** An archive that holds the given entries (the data stays zstd-compressed, like in the game). */
    function archiveWith(paths: string[]) {
      const items: Item[] = [];
      for (const p of paths) {
        for (const q of [p, p + ".meta"]) {
          const e = entries.get(q);
          if (e)
            items.push({
              path: q.replaceAll("/", "\\"),
              data: e.data,
              size: e.size,
              flags: e.flags,
            });
        }
      }
      return file(makeNpk(items));
    }

    it("has the weapon and mod icons used below", () => {
      expect(entries.has(m82)).toBe(true);
      expect(entries.has(m82 + ".meta")).toBe(true);
      expect(entries.has(mod)).toBe(true);
      expect(entries.get(m82)!.flags).toBe(3);
    });

    it("decodes the M82 and a mod icon from an archive down to PNG", async () => {
      const zstd = await Zstd.create(fs.readFileSync(WASM));
      const wanted = new Set([
        "icon/icon_source_sniper_m82",
        "icon/icon_mods_cbt2_bl2",
      ]);
      const found = await locateIcons(
        [["res_normal_pack_1.npk", archiveWith([m82, mod])]],
        wanted,
      );
      expect(found.size).toBe(2);
      expect(found.get("icon/icon_source_sniper_m82")!.meta).toBeDefined();
      const failed: [string, string][] = [];
      const icons = new Map(await unpackIcons(found, zstd, undefined, failed));
      expect(failed).toEqual([]);

      // weapon: size from the .meta file (no border), picture with transparent corners
      const weapon = await readPng(icons.get("icon/icon_source_sniper_m82")!);
      const me = entries.get(m82 + ".meta")!;
      const meta = new TextDecoder().decode(zstd.decompress(me.data, me.size));
      const origin = /Origin Width="(\d+)" Height="(\d+)"/.exec(meta)!;
      expect([weapon.w, weapon.h]).toEqual([
        Number(origin[1]),
        Number(origin[2]),
      ]);
      const alpha = (i: Image) =>
        Array.from({ length: i.w * i.h }, (_, p) => i.rgba[p * 4 + 3]);
      const wa = alpha(weapon);
      expect(wa[0]).toBe(0);
      expect(wa.filter((a) => a === 255).length).toBeGreaterThan(
        weapon.w * weapon.h * 0.05,
      );
      expect(wa.filter((a) => a === 0).length).toBeGreaterThan(
        weapon.w * weapon.h * 0.2,
      );

      // mod: white silhouette with alpha
      const m = await readPng(icons.get("icon/icon_mods_cbt2_bl2")!);
      expect(m.w).toBeGreaterThan(50);
      const opaque = alpha(m)
        .map((a, p) => [a, p] as const)
        .filter(([a]) => a === 255);
      expect(opaque.length).toBeGreaterThan(50);
      expect(
        opaque.every(
          ([, p]) =>
            m.rgba[p * 4] > 240 &&
            m.rgba[p * 4 + 1] > 240 &&
            m.rgba[p * 4 + 2] > 240,
        ),
      ).toBe(true);
    });

    it("decodes every icon in the tar", async () => {
      const zstd = await Zstd.create(fs.readFileSync(WASM));
      const paths = [...entries.keys()].filter((k) => k.endsWith(".pvr"));
      const wanted = new Set(paths.map((p) => iconKey(p)));
      const found = await locateIcons(
        [["res_normal_pack_1.npk", archiveWith(paths)]],
        wanted,
      );
      const failed: [string, string][] = [];
      const icons = await unpackIcons(found, zstd, undefined, failed);
      expect(failed).toEqual([]);
      expect(icons.length).toBe(found.size);
      expect(icons.length).toBeGreaterThan(100);
      const bytes = icons.reduce((s, [, b]) => s + b.length, 0);
      console.log(`${icons.length} icons, ${(bytes / 1e6).toFixed(1)} MB PNG`);
    });
  },
);

describe("resource archives and fingerprint", () => {
  it("picks the archives that can hold icons, in natural order", () => {
    const files = {
      "res_normal_pack_10.npk": 1,
      "res_normal_pack_2.npk": 2,
      "res_global-normal_pack_1.npk": 3,
      "res_normal_shadercache_1.npk": 4,
      "res_normal_video_1.npk": 5,
      "script.npk": 6,
      "Documents/res_normal_pack_3.npk": 7,
    };
    expect(resArchives(files).map(([k]) => k)).toEqual([
      "res_global-normal_pack_1.npk",
      "res_normal_pack_2.npk",
      "res_normal_pack_10.npk",
    ]);
  });

  it("changes with the resource archives (count, size, newest time)", () => {
    const picks = new Map();
    const f = (size: number, t: number): [string, InputFile] => [
      "res_normal_pack_1.npk",
      { size, lastModified: t, slice: () => new Blob() },
    ];
    const fp = (res?: [string, InputFile][]) =>
      contentFingerprintOf(picks, null, res);
    const base = fp([f(10, 5)]);
    expect(fp([f(10, 5)])).toBe(base);
    expect(fp([f(11, 5)])).not.toBe(base);
    expect(fp([f(10, 6)])).not.toBe(base);
    expect(fp([f(10, 5), f(1, 1)])).not.toBe(base);
    expect(fp()).not.toBe(base);
  });
});

const haveGame = fs.existsSync(path.join(GF, "script.npk"));
describe.skipIf(!haveGame || !fs.existsSync(TAR) || !fs.existsSync(WASM))(
  "extract with icons",
  () => {
    it("reads the icons that the tables reference", async () => {
      const files = new Map<string, InputFile>();
      for (const rel of NEEDED_FILES) {
        const p = path.join(GF, rel);
        if (!fs.existsSync(p)) continue;
        const b = await fs.openAsBlob(p);
        files.set(rel, {
          size: b.size,
          lastModified: fs.statSync(p).mtimeMs,
          slice: (x, y) => b.slice(x, y),
        });
      }
      const entries = readTar(TAR);
      const items: Item[] = [];
      for (const [p, e] of entries) {
        if (p.endsWith(".pvr") || p.endsWith(".pvr.meta"))
          items.push({
            path: p.replaceAll("/", "\\"),
            data: e.data,
            size: e.size,
            flags: e.flags,
          });
      }
      const res: [string, InputFile][] = [
        ["res_normal_pack_1.npk", { ...file(makeNpk(items)), lastModified: 1 }],
      ];
      const steps = new Set<string>();
      const { meta, icons } = await extract({
        getFile: (p) => files.get(p) ?? null,
        wasm: fs.readFileSync(WASM),
        res,
        onProgress: (p) => steps.add(p.step),
      });
      expect(meta.failed).toEqual([]);
      expect(steps.has("icons")).toBe(true);
      expect(meta.resArchives).toBe(1);
      expect(meta.iconsWanted).toBeGreaterThan(250);
      expect(meta.icons).toBe(icons!.length);
      expect(meta.icons).toBeGreaterThan(200);
      expect(meta.icons).toBeLessThanOrEqual(meta.iconsWanted);
      expect(meta.iconBytes).toBeLessThan(20e6);
      const keys = new Set(icons!.map(([k]) => k));
      expect(keys.has("icon/icon_source_sniper_m82")).toBe(true);
      expect(keys.has("icon/icon_mods_cbt2_bl2")).toBe(true);
      console.log(
        `${meta.icons} of ${meta.iconsWanted} icons, ${(meta.iconBytes / 1e6).toFixed(1)} MB`,
      );
    });

    it("works without resource archives (no icons)", async () => {
      const b = await fs.openAsBlob(path.join(GF, "script.npk"));
      const exe = await fs.openAsBlob(path.join(GF, "ONCE_HUMAN.exe"));
      const all = new Map<string, InputFile>([
        ["script.npk", { size: b.size, slice: (x, y) => b.slice(x, y) }],
        [
          "ONCE_HUMAN.exe",
          { size: exe.size, slice: (x, y) => exe.slice(x, y) },
        ],
      ]);
      const r = await extract({
        getFile: (p) => all.get(p) ?? null,
        wasm: fs.readFileSync(WASM),
      });
      expect(r.icons).toBeNull();
      expect(r.meta.icons).toBe(0);
      expect(r.meta.resArchives).toBe(0);
    });
  },
);

describe("icon names of hides and cradle overrides", () => {
  it("takes the item icons of hides with an effect and the override icons", () => {
    const keys = collectIconNames({
      items: {
        "30310119": {
          icon: "icon_xgrs_17.png",
          forge_icon: "icon_xgrs_17.png",
        },
        "30320000": { icon: "icon_other.png" },
      },
      hideChoices: {
        "1": { identity: 8064, item_id: 30310119, effect_type_list: [4016] },
        // no effect, or not an armor choice group: no icon
        "2": { identity: 8113, item_id: 30320000, effect_type_list: [] },
        "3": { identity: 194, item_id: 30320000, effect_type_list: [4015] },
      },
      cradle: { "5014": { icon_path: "meme_cbt2_icon_skill_wqzsd.png" } },
    });
    expect(tableKeys(keys)).toEqual([
      "icon/icon_xgrs_17",
      "icon/meme_cbt2_icon_skill_wqzsd",
    ]);
    expect(ICON_FOLDERS).toContain(
      "ui/dynamic_texpack/all_icon_res/cradle_override/80/",
    );
  });
});

describe("icon names of the combat deviations", () => {
  it("takes the pal_icon of the deviations with a combat config", () => {
    const keys = collectIconNames({
      deviations: {
        "99000001": { pal_icon: "containments_cbt2_sco_me01.png" },
        "99000035": { pal_icon: "containments_cbt2_sco_me35.png" },
        // no combat config: no icon
        "99100055": { pal_icon: "containments_cbt2_sco_me55.png" },
      },
      deviationConfigs: { "99000001": {}, "99000035": {} },
    });
    expect(tableKeys(keys)).toEqual([
      "icon/containments_cbt2_sco_me01",
      "icon/containments_cbt2_sco_me35",
    ]);
    expect(ICON_FOLDERS).toContain(
      "ui/dynamic_texpack/contain_system_ui/containment_icon/",
    );
  });
});

describe("icon names of the buffs, keywords and elements", () => {
  const buffLevels = {
    "(110200000, 1)": {
      buff_template_id: 110200000,
      icon_path: "debuff_fire.png",
    },
    "(110200001, 1)": {
      buff_template_id: 110200001,
      icon_path: "debuff_fire.png",
    },
    "(470000400, 1)": {
      buff_template_id: 470000400,
      icon_path: "tacticalsquad_icon_survival_v1.png",
    },
    "(470000400, 2)": {
      buff_template_id: 470000400,
      icon_path: "tacticalsquad_icon_survival_v2.png",
    },
    // a name without an extension (3 rows of the game)
    "(5000, 1)": { buff_template_id: 5000, icon_path: "sub_icon_defense_blue" },
    "(110300000, 1)": { buff_template_id: 110300000, icon_path: "" },
  };
  const keywordTabs = {
    "8": {
      buff_tag_id: 301,
      icon_path:
        "ui/dynamic_texpack/control_library_v2/meme_cbt2_tab_icon_burn.png",
    },
    "2": {
      buff_tag_id: 302,
      icon_path:
        "ui/dynamic_texpack/control_library_v2/meme_cbt2_tab_icon_powersurges.png",
    },
  };

  it("takes the icon of every buff level, the keyword tabs and the element icons", () => {
    expect(buffIconNames(buffLevels).sort()).toEqual([
      "debuff_fire.png",
      "sub_icon_defense_blue",
      "tacticalsquad_icon_survival_v1.png",
      "tacticalsquad_icon_survival_v2.png",
    ]);
    expect(keywordIconNames(keywordTabs)).toEqual({
      301: "ui/dynamic_texpack/control_library_v2/meme_cbt2_tab_icon_burn.png",
      302: "ui/dynamic_texpack/control_library_v2/meme_cbt2_tab_icon_powersurges.png",
    });
    const keys = collectIconNames({ buffLevels, keywordTabs });
    expect([...keys].sort()).toEqual([
      "icon/common_v4_icon_explosion_1",
      "icon/common_v4_icon_fire_1",
      "icon/common_v4_icon_ice_1",
      "icon/common_v4_icon_radiation_1",
      "icon/debuff_fire",
      "icon/meme_cbt2_tab_icon_burn",
      "icon/meme_cbt2_tab_icon_powersurges",
      "icon/sub_icon_defense_blue",
      "icon/tacticalsquad_icon_survival_v1",
      "icon/tacticalsquad_icon_survival_v2",
    ]);
    // the element icons are there without any table
    expect(collectIconNames({}).size).toBe(4);
  });

  it("finds them in the buff, keyword and element folders, after the older folders", async () => {
    const img = pvr(4, 4, [block(255, 255, zeros(16), 0x07e0, 0, zeros(16))]);
    const R = "ui\\dynamic_texpack\\";
    const a = makeNpk([
      stored(R + "hud_main_ui\\buff_hud_icon\\debuff_fire.pvr", img),
      stored(R + "all_icon_res\\sub_icon\\sub_icon_defense_blue.pvr", img),
      stored(
        R +
          "hive_ui_v3\\tactics_squad_skill\\tacticalsquad_icon_survival_v1.pvr",
        img,
      ),
      stored(
        R + "hud_main_ui\\buff_tower_sky\\tower_sky_boss\\buff_boss_01.pvr",
        img,
      ),
      stored(R + "control_library_v2\\meme_cbt2_tab_icon_burn.pvr", img),
      stored(R + "card_new_ui_v2\\common_v4_icon_fire_1.pvr", img),
      // the same name in a weapon folder wins over the buff folder
      stored(R + "all_icon_res\\weapon_icon_v3\\buff_both.pvr", img),
      stored(R + "hud_main_ui\\buff_ui\\buff_both.pvr", img),
      // not an icon folder (the effects' copy of the keyword icons)
      stored(
        "ui\\texpack\\fx_vx_pc\\fx_common\\keyword\\meme_cbt2_tab_icon_burn.pvr",
        img,
      ),
    ]);
    const found = await locateIcons(
      [["res_normal_pack_331.npk", file(a)]],
      new Set([
        "icon/debuff_fire",
        "icon/sub_icon_defense_blue",
        "icon/tacticalsquad_icon_survival_v1",
        "icon/buff_boss_01",
        "icon/meme_cbt2_tab_icon_burn",
        "icon/common_v4_icon_fire_1",
        "icon/buff_both",
      ]),
    );
    expect(found.size).toBe(7);
    expect(found.get("icon/meme_cbt2_tab_icon_burn")!.pvr.entry.path).toBe(
      "ui/dynamic_texpack/control_library_v2/meme_cbt2_tab_icon_burn.pvr",
    );
    expect(found.get("icon/buff_both")!.pvr.entry.path).toContain(
      "weapon_icon_v3",
    );
    const old = ICON_FOLDERS.indexOf(
      "ui/dynamic_texpack/all_icon_res/drawing_icon/",
    );
    expect(found.get("icon/debuff_fire")!.rank).toBeGreaterThan(old);
    const icons = await unpackIcons(found, null as unknown as Zstd);
    expect(icons).toHaveLength(7);
    const png = await readPng(
      icons.find(([k]) => k === "icon/debuff_fire")![1],
    );
    expect([png.w, png.h]).toEqual([4, 4]);
  });
});
