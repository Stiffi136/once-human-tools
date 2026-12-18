/**
 * Format tests with synthetic data (no game files needed).
 */
import { describe, expect, it } from "vitest";
import { decode } from "../src/lib/bindict";
import { frameDictId } from "../src/lib/zstd";
import { filesFromInput } from "../src/lib/folder";

function u32(n: number): number[] {
  return [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff];
}
function f32(x: number): number[] {
  return [...new Uint8Array(new Float32Array([x]).buffer)];
}

/** A bindict blob: strings + body (the body starts with the u32 root offset). */
function blob(strings: string[], body: number[]): Uint8Array {
  const enc = new TextEncoder();
  const bytes = strings.map((s) => enc.encode(s));
  const ends: number[] = [];
  let end = 0;
  for (const b of bytes) ends.push((end += b.length));
  return new Uint8Array([
    ...u32(strings.length),
    ...u32(0),
    ...ends.flatMap(u32),
    ...bytes.flatMap((b) => [...b]),
    ...body,
  ]);
}

describe("bindict", () => {
  it("decodes structs with optional fields, typed tuples and the root map", () => {
    const body = [
      ...u32(30), // 0: root offset
      0x02,
      0x01,
      0x00,
      0x05,
      0x01,
      0x12, // 4: struct def: 2 slots, 1 optional: name (str), x (f32)
      0x96,
      0x04,
      0x01,
      0x02,
      ...f32(1.5), // 10: {name: "hello", x: 1.5}
      0x96,
      0x04,
      0x00,
      ...f32(2), // 18: {x: 2}
      0x27,
      0x11,
      0x02,
      0x03,
      0x05, // 25: tuple of negative ints, zigzag (3 -> -2, 5 -> -3)
      0x76,
      0x01,
      0x0b,
      0x03, // 30: root map, int keys, reference values, 3 entries
      ...u32(0),
      ...u32(58),
      ...u32(0),
      ...u32(60),
      ...u32(0),
      ...u32(62), // hash table
      0x01,
      0x0a, // 58: 1 -> @10
      0x02,
      0x12, // 60: 2 -> @18
      0xac,
      0x02,
      0x19, // 62: 300 -> @25
    ];
    expect(decode(blob(["name", "x", "hello"], body))).toEqual({
      "1": { name: "hello", x: 1.5 },
      "2": { x: 2 },
      "300": [-2, -3],
    });
  });

  it("reads 0x11 as a zigzag int (global_params_data: -25 is stored as 49)", () => {
    // root map with int keys and 0x11 values: 1 -> 49 (-25), 2 -> 1 (-1), 3 -> 10801 (-5401)
    const body = [
      ...u32(4),
      0x36,
      0x01,
      0x11,
      0x03,
      ...u32(0),
      ...u32(32),
      ...u32(0),
      ...u32(34),
      ...u32(0),
      ...u32(36),
      0x01,
      0x31, // 32: 1 -> 49
      0x02,
      0x01, // 34: 2 -> 1
      0x03,
      0xb1,
      0x54, // 36: 3 -> 10801
    ];
    expect(decode(blob([], body))).toEqual({ "1": -25, "2": -1, "3": -5401 });
  });

  it("decodes mixed maps, None references, bool and None values", () => {
    const body = [
      ...u32(4),
      0x46,
      0x02, // 4: root map, mixed key and value types, 2 entries
      ...u32(0),
      ...u32(22),
      ...u32(0),
      ...u32(26), // 6: hash table
      0x05,
      0x00,
      0x03,
      0x01, // 22: "a" -> True
      0x05,
      0x01,
      0x0b,
      0x00, // 26: "b" -> None (reference 0)
    ];
    expect(decode(blob(["a", "b"], body))).toEqual({ a: true, b: null });
  });
});

describe("zstd frame header", () => {
  it("reads the dictionary id", () => {
    // magic, descriptor 0x63 (single segment, 2-byte size, 4-byte dict id), dict id 0x6a4ac76b
    expect(
      frameDictId(
        new Uint8Array([
          0x28, 0xb5, 0x2f, 0xfd, 0x63, 0x6b, 0xc7, 0x4a, 0x6a, 0, 0,
        ]),
      ),
    ).toBe(0x6a4ac76b);
    expect(
      frameDictId(new Uint8Array([0x28, 0xb5, 0x2f, 0xfd, 0x60, 0, 0, 0])),
    ).toBe(0);
    expect(frameDictId(new Uint8Array([1, 2, 3, 4, 5, 6]))).toBeNull();
  });
});

describe("folder input", () => {
  it("maps the files of a chosen folder to game paths", () => {
    const f = (p: string) => ({ webkitRelativePath: p }) as File;
    const files = filesFromInput([
      f("Once Human/script.npk"),
      f("Once Human/Documents/script.npk"),
      f("Once Human/Documents/res/other.png"),
      f("Once Human/ONCE_HUMAN.exe"),
    ]);
    expect(Object.keys(files).sort()).toEqual([
      "Documents/script.npk",
      "ONCE_HUMAN.exe",
      "script.npk",
    ]);
  });
});
