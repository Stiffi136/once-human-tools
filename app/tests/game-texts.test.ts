/**
 * Game texts: the lookup of a language with the English texts as the fallback (lib/game-texts.ts),
 * the note of a view whose text is the fallback, and the readable names of the enemies' body
 * parts (lib/enemy-parts.ts).
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { richView } from "../src/components/calculator/rich-view";
import { textOrigin } from "../src/lib/data";
import {
  parsePartName,
  partLabel,
  PART_SIDES,
  PART_WORDS,
} from "../src/lib/enemy-parts";
import { textLookup } from "../src/lib/game-texts";
import { KbResolver } from "../src/lib/kb/resolve";
import { nodeSource } from "../scripts/kb/node-source";
import { haveGameData, languageTranslator } from "./game-tables";

const call = (key: string) => ({ __call__: "lan_translate", args: [[key]] });

describe("game texts: the English texts stand in for a missing text", () => {
  const de = new Map([
    ["手枪", "Pistole"],
    ["步枪_$S@TIDS$_a|1", "Gewehr"],
    ["弓", "Bogen"],
    ["……完了？", "… … 完了？"], // a "translation" that was left in Chinese
    ["都是中文", "都是中文"],
  ]);
  const en = new Map([
    ["手枪", "Pistol"],
    ["霰弹枪", "Shotgun"],
    ["弓_$S@TIDS$_b|0", "Bow (exact)"],
    ["……完了？", "Is that it?"],
    ["都是中文", "都是中文"],
    ["只有英文是中文", "只有英文是中文"],
  ]);
  const t = textLookup(de, en);

  it("the language first, then English, then the source text", () => {
    expect([t("手枪"), t.origin("手枪")]).toEqual(["Pistole", "lang"]);
    expect([t("霰弹枪"), t.origin("霰弹枪")]).toEqual(["Shotgun", "fallback"]);
    expect([t("火箭筒"), t.origin("火箭筒")]).toEqual(["火箭筒", "source"]);
    // a key with a context: the exact key, then the text without the context, in the language first
    expect([t("步枪_$S@TIDS$_a|1"), t.origin("步枪_$S@TIDS$_a|1")]).toEqual([
      "Gewehr",
      "lang",
    ]);
    expect([t("手枪_$S@TIDS$_x|0"), t.origin("手枪_$S@TIDS$_x|0")]).toEqual([
      "Pistole",
      "lang",
    ]);
    expect([t("弓_$S@TIDS$_b|0"), t.origin("弓_$S@TIDS$_b|0")]).toEqual([
      "Bogen",
      "lang",
    ]);
    expect([t("霰弹枪_$S@TIDS$_x|0"), t.origin("霰弹枪_$S@TIDS$_x|0")]).toEqual(
      ["Shotgun", "fallback"],
    );
    // no text in any language: the source text without the context
    expect([t("火箭筒_$S@TIDS$_x|0"), t.origin("火箭筒_$S@TIDS$_x|0")]).toEqual(
      ["火箭筒", "source"],
    );
  });

  it("a translation that is still Chinese counts as missing when English has a text", () => {
    expect([t("……完了？"), t.origin("……完了？")]).toEqual([
      "Is that it?",
      "fallback",
    ]);
    // English is Chinese too: the language's own text stays
    expect([t("都是中文"), t.origin("都是中文")]).toEqual(["都是中文", "lang"]);
    expect([t("只有英文是中文"), t.origin("只有英文是中文")]).toEqual([
      "只有英文是中文",
      "source",
    ]);
  });

  it("without a fallback (English itself) the lookup is as before", () => {
    const only = textLookup(de);
    expect([only("霰弹枪"), only.origin("霰弹枪")]).toEqual([
      "霰弹枪",
      "source",
    ]);
    expect([only("……完了？"), only.origin("……完了？")]).toEqual([
      "… … 完了？",
      "lang",
    ]);
    expect(only("手枪_$S@TIDS$_x|0")).toBe("Pistole");
    expect(textLookup(de, null)("霰弹枪_$S@x")).toBe("霰弹枪");
  });

  it("a view of an English stand-in says so", () => {
    expect(textOrigin(call("霰弹枪"), t)).toBe("fallback");
    expect(textOrigin(call("手枪"), t)).toBe("lang");
    expect(textOrigin(call("火箭筒"), t)).toBe("source");
    expect(textOrigin("plain text", t)).toBe("lang");
    expect(textOrigin(call("手枪"), null)).toBe("source");
    // a translator without `origin` (a plain function): its texts are the language's
    expect(textOrigin(call("手枪"), (s) => s)).toBe("lang");
    expect(richView(null, call("霰弹枪"), [], t)).toMatchObject({
      fallback: true,
    });
    expect(richView(null, call("手枪"), [], t).fallback).toBeUndefined();
    expect(richView(null, call("火箭筒"), [], t).fallback).toBeUndefined();
  });
});

describe.skipIf(!haveGameData)("game texts of the game data in German", () => {
  const de = languageTranslator("de");
  const en = languageTranslator("en");
  const r = new KbResolver(nodeSource);

  it("German shows the English text where its own is missing or still Chinese", () => {
    const GF = path.resolve(__dirname, "../../gamefiles/json/translate");
    const textsOf = (lang: string) => {
      const texts = new Map<string, string>();
      const files = fs
        .readdirSync(GF)
        .filter((f) =>
          new RegExp(`^translate_data_${lang}(_v\\d+)?\\.json$`).test(f),
        )
        .sort(
          (x, y) =>
            Number(/_v(\d+)/.exec(x)?.[1] ?? 0) -
            Number(/_v(\d+)/.exec(y)?.[1] ?? 0),
        );
      for (const f of files)
        for (const [k, v] of Object.entries(
          JSON.parse(fs.readFileSync(path.join(GF, f), "utf8")) as Record<
            string,
            string
          >,
        ))
          texts.set(k, v);
      return texts;
    };
    const deTexts = textsOf("de");
    const enTexts = textsOf("en");
    const han = /[\u4e00-\u9fff]/;
    // German entries that the game left in Chinese while English has a text
    const chinese = [...deTexts].filter(
      ([k, v]) => han.test(v) && enTexts.has(k) && !han.test(enTexts.get(k)!),
    );
    expect(chinese.length).toBeGreaterThan(5);
    for (const [k] of chinese) {
      expect(de(k), k).toBe(enTexts.get(k));
      expect(de.origin(k), k).toBe("fallback");
      expect(han.test(de(k)), k).toBe(false);
    }
    // every other key: the German text, as before
    let own = 0;
    for (const [k, v] of deTexts) {
      if (han.test(v)) continue;
      if (own++ > 5000) break;
      expect(de(k)).toBe(v);
      expect(de.origin(k)).toBe("lang");
    }
    // a key that only English has
    const onlyEn = [...enTexts.keys()].filter(
      (k) =>
        !deTexts.has(k) &&
        !deTexts.has(k.split("_$S@")[0]) &&
        !han.test(enTexts.get(k)!),
    );
    for (const k of onlyEn.slice(0, 200))
      expect([de(k), de.origin(k)]).toEqual([enTexts.get(k), "fallback"]);
    expect(en.origin([...enTexts.keys()][0])).toBe("lang");
  });

  it("a quote by a translation key: German, else English with a note, else the key", async () => {
    const q = await r.translation("20分钟内击败回响者", "de");
    expect(q).toMatchObject({ state: "ok", origin: "lang" });
    expect(q.state === "ok" && q.rich.fallback).toBeFalsy();
    const none = await r.translation("这个键不存在于任何翻译表", "de");
    expect(none).toMatchObject({
      state: "ok",
      origin: "source",
      plain: "这个键不存在于任何翻译表",
    });
  });
});

describe("body parts: readable names from the identifiers of the game data", () => {
  const word = (k: string, qualifier: boolean) =>
    qualifier ? k : k.charAt(0).toUpperCase() + k.slice(1);
  const name = (raw: string) => partLabel(raw, word);

  it("reads the words, the side and the number", () => {
    expect(parsePartName("head_m")).toEqual({
      base: "head",
      n: null,
      quals: ["middle"],
    });
    expect(parsePartName("head_l")).toEqual({
      base: "head",
      n: null,
      quals: ["left"],
    });
    expect(parsePartName("left_leg")).toEqual({
      base: "leg",
      n: null,
      quals: ["left"],
    });
    expect(parsePartName("leg_R")).toEqual({
      base: "leg",
      n: null,
      quals: ["right"],
    });
    expect(parsePartName("arms_letf")).toEqual({
      base: "arm",
      n: null,
      quals: ["left"],
    });
    expect(parsePartName("head02")).toEqual({ base: "head", n: 2, quals: [] });
    expect(parsePartName("weak_4")).toEqual({ base: "weak", n: 4, quals: [] });
    expect(parsePartName("left_hand2")).toEqual({
      base: "hand",
      n: 2,
      quals: ["left"],
    });
    expect(parsePartName("shoulderl")).toEqual({
      base: "shoulder",
      n: null,
      quals: ["left"],
    });
    expect(parsePartName("rightarm_weakness")).toEqual({
      base: "arm",
      n: null,
      quals: ["right", "weak"],
    });
    expect(parsePartName("left_shoulder_armor")).toEqual({
      base: "shoulder",
      n: null,
      quals: ["left", "armor"],
    });
    expect(parsePartName("back_weakness")).toEqual({
      base: "weak",
      n: null,
      quals: ["rear"],
    });
    expect(parsePartName("left_hand_back")).toEqual({
      base: "hand",
      n: null,
      quals: ["left", "back"],
    });
    expect(parsePartName("new_body")).toEqual({
      base: "body",
      n: null,
      quals: [],
    });
    expect(parsePartName("ruodian")).toEqual({
      base: "weak",
      n: null,
      quals: [],
    });
    expect(parsePartName("Antlers")).toEqual({
      base: "antlers",
      n: null,
      quals: [],
    });
  });

  it("leaves an identifier with an unknown word as it is", () => {
    for (const raw of [
      "pangzi",
      "gd1",
      "h12",
      "l1",
      "tl",
      "tv_mw_01",
      "tainted_core",
      "jokerface",
      "1lshujia",
      "m",
      "left",
      "",
    ])
      expect(parsePartName(raw), raw).toBeNull();
    expect(name("pangzi")).toBe("pangzi");
    expect(name("tv_mw_01")).toBe("tv_mw_01");
  });

  it("puts the name together with the words of a language", () => {
    expect(name("head_m")).toBe("Head (middle)");
    expect(name("wing")).toBe("Wing");
    expect(name("head2")).toBe("Head 2");
    expect(name("left_hand2")).toBe("Hand 2 (left)");
    expect(name("rightarm_weakness")).toBe("Arm (right, weak)");
    const de: Record<string, string> = {
      head: "Kopf",
      middle: "Mitte",
      left: "links",
      weak: "Schwachstelle",
      arm: "Arm",
      right: "rechts",
    };
    const deName = (raw: string) => partLabel(raw, (k) => de[k] ?? k);
    expect(deName("head_m")).toBe("Kopf (Mitte)");
    expect(deName("head_l")).toBe("Kopf (links)");
    expect(deName("rightarm_weakness")).toBe("Arm (rechts, Schwachstelle)");
  });

  it("every word of the vocabulary has a text in English and German", () => {
    for (const lang of ["en", "de"]) {
      const texts = JSON.parse(
        fs.readFileSync(
          path.resolve(__dirname, `../i18n/${lang}/app.json`),
          "utf8",
        ),
      ).app.part as Record<string, string>;
      for (const k of [...PART_WORDS, ...PART_SIDES])
        expect(texts[k], `${lang} ${k}`).toBeTruthy();
    }
  });
});

describe.skipIf(!haveGameData)("body parts of the game data", () => {
  it("most parts of the enemies get a readable name; the Echo's heads, wing and chest do", async () => {
    const r = new KbResolver(nodeSource);
    const enemies = [...(await r.recordsOf("enemy")).values()] as {
      e: { id: string; parts?: [string, number, number][] };
    }[];
    let all = 0;
    let named = 0;
    for (const x of enemies)
      for (const p of x.e.parts ?? []) {
        all++;
        if (parsePartName(p[0])) named++;
      }
    expect(all).toBeGreaterThan(2000);
    expect(named / all).toBeGreaterThan(0.9);
    const echo = enemies.find((x) => x.e.id === "421111")!;
    expect(echo.e.parts!.map((p) => p[0])).toEqual([
      "head_m",
      "head_l",
      "head_r",
      "body",
      "wing",
      "chest",
    ]);
    expect(echo.e.parts!.every((p) => parsePartName(p[0]))).toBe(true);
    // the page gets the identifier as a UI label "part:<identifier>" (components/kb/labels.ts names it)
    const view = await r.entity({ kind: "enemy", id: "421111" }, "en");
    const parts = view!.grids.find((g) => g.id === "parts")!;
    expect(parts.rows.map((row) => row[0]?.enumKey)).toEqual([
      "part:head_m",
      "part:head_l",
      "part:head_r",
      "part:body",
      "part:wing",
      "part:chest",
    ]);
  });
});
