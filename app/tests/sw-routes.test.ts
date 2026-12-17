/**
 * The rules of the service worker (lib/sw-routes.ts): which request is cache first (a content hash
 * in the name: chunks, snapshot packs and icons in any compression or format), network first (the
 * pages, the snapshot manifest) or not the worker's business; the cache key; which cached files a
 * new build drops.
 */
import { describe, expect, it } from "vitest";
import { swCacheKey, swRoute, swStale } from "../src/lib/sw-routes";

const B = "/once-human-tools/";

describe("service worker: routes", () => {
  it("hashed files are immutable: chunks, snapshot packs and icons", () => {
    for (const f of [
      "build/en/q-naDMFAHy.js",
      "build/de/q--7JiTyZO.js",
      "build/q-bundle-graph-Bx1.json",
      "assets/BVhS4oh--style.css",
      "assets/calc.worker-BhasTO16.js",
      "snapshot/data-f7611067cbb1bb39.bin.gz",
      "snapshot/texts-en-0123456789abcdef.bin.gz",
      "snapshot/index-2efea0ce85e6a2f6.json.gz",
      "snapshot/icons-1b35b77d7cbfc08b.json.gz",
      "snapshot/icons/0123456789abcdef.png",
      // schema 7: zstd, packs cut by page (a hash in the pack name too), WebP icons
      "snapshot/calc-0eff906f41361c23.bin.zst",
      "snapshot/shared-0b0138b2-7647999446b618ef.bin.zst",
      "snapshot/gift-input-data-client-d568c3f4a602e911.bin.zst",
      "snapshot/index-c6b73594fab521cb.json.zst",
      "snapshot/icons-43295c219c8ac99f.json.zst",
      "snapshot/icons/00052cd8bc7c174d.webp",
      // the precomputed lists of the knowledge base (scripts/kb/site-lists-plugin.ts)
      "snapshot/kb-list-weapon-en-0123456789abcdef.json.zst",
      "snapshot/kb-list-item-de-fedcba9876543210.json.zst",
      // the precomputed game context of the calculator (scripts/calc/site-calc-plugin.ts)
      "snapshot/calc-context-fb2747aea1c38da1.json.zst",
      "snapshot/calc-context-texts-de-7ccf5cf2fb50dfa1.json.zst",
      "snapshot/calc-context-trees-b248417c8c76a330.json.zst",
      // other formats: the hash in the name is what counts
      "snapshot/data-2-f7611067cbb1bb39.zst",
      "snapshot/icons/ab/0123456789abcdef0123.avif",
    ])
      expect(swRoute(B + f, B), f).toBe("immutable");
  });

  it("pages and files without a hash: network first", () => {
    for (const f of [
      "",
      "calculator/",
      "de/kb/weapon/",
      "kb/index.html",
      "calculator/q-data.json",
      "snapshot/manifest.json",
      "snapshot/README.md",
      "snapshot/icons/notahash.png",
      "favicon.svg",
      "zstd.wasm",
      "q-manifest.json",
      "404.html",
    ])
      expect(swRoute(B + f, B), f).toBe("network");
  });

  it("leaves the worker's own files, other paths and other methods alone", () => {
    expect(swRoute(B + "sw.js", B)).toBe("bypass");
    expect(swRoute(B + "sw-keep.json", B)).toBe("bypass");
    expect(swRoute("/other-site/build/q-abc.js", B)).toBe("bypass");
    expect(swRoute("/once-human-tools", B)).toBe("bypass");
    expect(swRoute(B + "build/en/q-naDMFAHy.js", B, "POST")).toBe("bypass");
    // a site at the root
    expect(swRoute("/build/en/q-naDMFAHy.js", "/")).toBe("immutable");
    expect(swRoute("/kb/", "/")).toBe("network");
  });

  it("the cache key has no query or fragment", () => {
    expect(
      swCacheKey("https://x.io/once-human-tools/kb/weapon/?rarity=4#top"),
    ).toBe("https://x.io/once-human-tools/kb/weapon/");
  });

  it("a new build drops the hashed files it no longer has", () => {
    const o = "https://x.io";
    const cached = [
      `${o}${B}build/en/q-old.js`,
      `${o}${B}build/en/q-same.js`,
      `${o}${B}snapshot/data-aaaaaaaaaaaaaaaa.bin.gz`,
      `${o}${B}snapshot/icons/bbbbbbbbbbbbbbbb.png`,
      `${o}/elsewhere/q-x.js`,
    ];
    const keep = [
      "build/en/q-same.js",
      "snapshot/icons/bbbbbbbbbbbbbbbb.png",
      "snapshot/data-cccccccccccccccc.bin.gz",
    ];
    expect(swStale(cached, keep, B)).toEqual([
      `${o}${B}build/en/q-old.js`,
      `${o}${B}snapshot/data-aaaaaaaaaaaaaaaa.bin.gz`,
      `${o}/elsewhere/q-x.js`,
    ]);
  });
});
