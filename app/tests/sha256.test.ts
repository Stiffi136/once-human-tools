/**
 * lib/sha256.ts: the pure fallback gives the same digests as `crypto.subtle` (and Node's crypto),
 * and the hash users (icon pack, ids) work without `crypto.subtle` (no secure context).
 */
import nodeCrypto from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makeIconPack, readIconPack } from "../src/lib/icon-pack";
import { newId } from "../src/lib/builds";
import { encodePng } from "../src/lib/icons";
import { sha256Bytes, sha256Hex } from "../src/lib/sha256";

const node = (b: Uint8Array) =>
  nodeCrypto.createHash("sha256").update(b).digest("hex");
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const fill = (n: number, seed: number) => {
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i++) b[i] = (i * seed + (i >> 8)) & 255;
  return b;
};

afterEach(() => vi.unstubAllGlobals());

describe("sha256 fallback", () => {
  const inputs: [string, Uint8Array][] = [
    ["empty", new Uint8Array(0)],
    ["abc", new TextEncoder().encode("abc")],
    ["55 bytes", fill(55, 7)],
    ["56 bytes", fill(56, 7)],
    ["64 bytes", fill(64, 3)],
    ["65 bytes", fill(65, 3)],
    ["1 MB", fill(1 << 20, 13)],
    ["random", new Uint8Array(nodeCrypto.randomBytes(12345))],
  ];
  for (const [name, bytes] of inputs) {
    it(`equals crypto.subtle: ${name}`, async () => {
      const subtle = hex(
        new Uint8Array(
          await crypto.subtle.digest("SHA-256", bytes as BufferSource),
        ),
      );
      expect(hex(sha256Bytes(bytes))).toBe(subtle);
      expect(subtle).toBe(node(bytes));
      expect(await sha256Hex(bytes)).toBe(subtle);
    });
  }
});

describe("without crypto.subtle", () => {
  it("hashes with the fallback", async () => {
    vi.stubGlobal("crypto", {
      getRandomValues: crypto.getRandomValues.bind(crypto),
    });
    expect(globalThis.crypto.subtle).toBeUndefined();
    const b = fill(1000, 5);
    expect(await sha256Hex(b)).toBe(node(b));
  });

  it("exports and reads an icon pack, and makes ids", async () => {
    vi.stubGlobal("crypto", {
      getRandomValues: crypto.getRandomValues.bind(crypto),
    });
    const rgba = new Uint8Array(4 * 4 * 4).map((_, i) => i * 7);
    const png = await encodePng({ w: 4, h: 4, rgba });
    const src = {
      archive: "a.npk",
      path: "icon/x.pvr",
      crc: 1,
      size: 2,
      zsize: 2,
      flags: 0,
      keys: ["icon/x"],
    };
    const out = await makeIconPack({
      meta: { svn: 1, packageType: "t", fingerprint: "f", iconsWanted: 1 },
      icons: [["icon/x", png]],
      sources: [src],
      appBuild: "test",
      extractSchema: 1,
    });
    const pack = await readIconPack(new Uint8Array(Buffer.concat(out.parts)));
    expect(pack.manifest.icons[0].sha256).toBe(node(png));
    const id = newId();
    expect(id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(newId()).not.toBe(id);
  });
});
