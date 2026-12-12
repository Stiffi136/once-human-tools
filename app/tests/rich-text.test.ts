import { describe, expect, it } from "vitest";
import {
  traitViewOf,
  type TraitView,
} from "../src/components/calculator/build-calc";
import { richLookup, richView } from "../src/components/calculator/rich-view";
import { BuffEvaluator } from "../src/lib/buff-effects";
import { cleanText } from "../src/lib/text";
import { loadKeywords, type KeywordData } from "../src/lib/keywords";
import {
  fillPlaceholders,
  parseRichText,
  richPlain,
  toneOfColor,
  type RichParagraph,
} from "../src/lib/rich-text";
import { loadWeapons, type Weapon } from "../src/lib/weapons";
import { getTable, haveGameData, languageTranslator } from "./game-tables";

/** Compact form for the expectations: "text", "{num}", "<kw:id>", "[term]" (as is), "~style~", "~tone:coloured words~". */
const show = (p: RichParagraph): string =>
  p
    .map((s) =>
      s.kind === "num"
        ? `{${s.text}}`
        : s.kind === "kw"
          ? `<${s.text}:${s.id}>`
          : s.kind === "style"
            ? `~${s.tone ? s.tone + ":" : ""}${s.text}~`
            : s.text,
    )
    .join("");

const ids: Record<string, number> = {
  Shrapnel: 312,
  Burn: 301,
  Splitter: 312,
  Verbrennung: 301,
};
const opts = { keywordId: (n: string) => ids[n] ?? null };

// SN700 - Finale B.P. (WS15705, buff 354508000): real raw text with its values
const FINALE_EN =
  "When the weapon hits, there is a #[k=b4]{1}%#l probability to trigger #[u]#[k=b5]#E(KEYWORD:{param})Shrapnel#e#l#[/u]; hitting a weakspot always triggers #[u]#[k=b5]#E(KEYWORD:{param})Shrapnel#e#l#[/u]. #[u]#[k=b5]#E(KEYWORD:{param})Shrapnel#e#l#[/u] no longer excludes hit parts.\nAfter triggering #[u]#[k=b5]#E(KEYWORD:{param})Shrapnel#e#l#[/u], gain #[k=b4]{2}#l stack(s) of [Reverb], up to a maximum of #[k=b4]{3}#l stacks. Each stack of [Reverb] increases the hit parts of #[u]#[k=b5]#E(KEYWORD:{param})Shrapnel#e#l#[/u] by 1 and reduces #[k=b4]{4}%#l Recoil; it is removed after reloading or switching weapons.\n Each stack of [Reverb] increases the damage of the last bullet in the magazine by #[k=b4]{5}%#l.\n If the number of [Reverb] stacks is not less than #[k=b4]{6}#l, when the last bullet triggers #[u]#[k=b5]#E(KEYWORD:{param})Shrapnel#e#l#[/u], it will additionally trigger a number of times equal to the [Reverb] stacks.";
const FINALE_DE =
  "Wenn die Waffe trifft, besteht eine Wahrscheinlichkeit von #[k=b4]{1}%#l, #[u]#[k=b5]#E(STICHWORT:{param})Splitter#e#l#[/u] auszulösen; ein Treffer an einer Schwachstelle löst immer #[u]#[k=b5]#E(STICHWORT:{param})Splitter#e#l#[/u] aus.\nNach dem Auslösen von #[u]#[k=b5]#E(STICHWORT:{param})Splitter#e#l#[/u] erhältst du #[k=b4]{2}#l Stapel [Nachhall], bis zu einem Maximum von #[k=b4]{3}#l Stapeln.";
const FINALE_VALUES = ["40", "1", "4", "7", "5", "3"];

// ACS12 - Pyroclasm Starter (WS15205, buff 354204000)
const PYRO_EN =
  "On hit, #[k=b4]{1}%#l chance to apply #[u]#[k=b5]#E(KEYWORD:{param})Burn#e#l#[/u] to the target.\nOn hit, #[k=b4]{2}%#l chance to generate Deviant Particles nearby (picking them up enters Charging state, lasting #[k=b4]60#l seconds).\nWhen reloading, consumes all Charges and replaces ammunition with Dragon's Breath rounds: Deals Blaze Elemental Status DMG equal to #[k=b4]{3}%#l of Attack (Burn DMG bonus applies).\nBlaze DMG #[k=b4]+{4}%#l, gains additional increase when consuming Charges, #[k=b4]+{5}%#l per stack, stackable up to #[k=b4]{6}#l stacks until next reload.";
const PYRO_VALUES = ["27", "20", "95", "20", "8", "4"];

// Recurve Bow (WS2010741200): a weapon trait without a keyword; "#l" is followed by "s"
const BOW_EN =
  "When you are crouching and remaining still, get 1 stack of Enhanced Effect every#[k=b4]{1}#ls, Attack #[k=b4]+{2}%#l, Weakspot DMG#[k=b4]+{3}%#l. Effect can stack up to #[k=b4]{4}#l stacks.\nEffect will be canceled when standing up, moving or hitting a target.";

describe("parseRichText: real texts", () => {
  it("Finale B.P.: one paragraph per effect, numbers, keywords with id, own term", () => {
    const p = parseRichText(fillPlaceholders(FINALE_EN, FINALE_VALUES), opts);
    expect(p).toHaveLength(4);
    expect(show(p[0])).toBe(
      "When the weapon hits, there is a {40%} probability to trigger <Shrapnel:312>; hitting a weakspot always triggers <Shrapnel:312>. <Shrapnel:312> no longer excludes hit parts.",
    );
    expect(show(p[1])).toBe(
      "After triggering <Shrapnel:312>, gain {1} stack(s) of [Reverb], up to a maximum of {4} stacks. Each stack of [Reverb] increases the hit parts of <Shrapnel:312> by 1 and reduces {7%} Recoil; it is removed after reloading or switching weapons.",
    );
    // the leading space of the game text is gone
    expect(show(p[2])).toBe(
      "Each stack of [Reverb] increases the damage of the last bullet in the magazine by {5%}.",
    );
    expect(show(p[3])).toBe(
      "If the number of [Reverb] stacks is not less than {3}, when the last bullet triggers <Shrapnel:312>, it will additionally trigger a number of times equal to the [Reverb] stacks.",
    );
  });

  it("marks the own terms as segments of their own", () => {
    const p = parseRichText(fillPlaceholders(FINALE_EN, FINALE_VALUES), opts);
    const terms = p[2].filter((s) => s.kind === "term");
    expect(terms).toEqual([{ kind: "term", text: "[Reverb]" }]);
  });

  it("German text: translated tag name, keyword by its German name", () => {
    const p = parseRichText(fillPlaceholders(FINALE_DE, FINALE_VALUES), opts);
    expect(p).toHaveLength(2);
    expect(show(p[0])).toBe(
      "Wenn die Waffe trifft, besteht eine Wahrscheinlichkeit von {40%}, <Splitter:312> auszulösen; ein Treffer an einer Schwachstelle löst immer <Splitter:312> aus.",
    );
    expect(show(p[1])).toContain("Stapel [Nachhall]");
  });

  it("Pyroclasm Starter: four effects, Burn is a keyword, plain terms are not", () => {
    const p = parseRichText(fillPlaceholders(PYRO_EN, PYRO_VALUES), opts);
    expect(p).toHaveLength(4);
    expect(show(p[0])).toBe(
      "On hit, {27%} chance to apply <Burn:301> to the target.",
    );
    expect(show(p[1])).toContain("lasting {60} seconds");
    expect(show(p[2])).toContain("equal to {95%} of Attack (Burn DMG bonus");
    expect(show(p[3])).toBe(
      "Blaze DMG {+20%}, gains additional increase when consuming Charges, {+8%} per stack, stackable up to {4} stacks until next reload.",
    );
    expect(p[2].some((s) => s.kind === "kw")).toBe(false);
  });

  it("a trait without a keyword: numbers only; '#l' directly before a letter", () => {
    const p = parseRichText(fillPlaceholders(BOW_EN, ["1", "10", "15", "3"]));
    expect(p).toHaveLength(2);
    expect(show(p[0])).toBe(
      "When you are crouching and remaining still, get 1 stack of Enhanced Effect every{1}s, Attack {+10%}, Weakspot DMG{+15%}. Effect can stack up to {3} stacks.",
    );
    expect(p[1].every((s) => s.kind === "text")).toBe(true);
  });

  it("same words as cleanText: the plain text is the same", () => {
    for (const [raw, values] of [
      [FINALE_EN, FINALE_VALUES],
      [PYRO_EN, PYRO_VALUES],
      [BOW_EN, ["1", "10", "15", "3"]],
    ] as [string, string[]][]) {
      const filled = fillPlaceholders(raw, values);
      expect(richPlain(parseRichText(filled)).replace(/\n/g, " ")).toBe(
        cleanText(filled),
      );
    }
  });
});

describe("parseRichText: synthetic cases", () => {
  it("number marks, colours and other highlights", () => {
    expect(show(parseRichText("Crit #7#+5%#7# and #12#10#12# more")[0])).toBe(
      "Crit {+5%} and {10} more",
    );
    expect(
      show(parseRichText("below #c2bfba4{1}#n now, #cd1356a-5#n bad")[0]),
    ).toBe("below {{1}} now, ~warn:-5~ bad");
    // a turquoise number and turquoise words are both highlights (the same colour in the app)
    expect(
      show(parseRichText("#c2bfba4+25%#n for #c2bfba4all allies#n")[0]),
    ).toBe("{+25%} for ~highlight:all allies~");
    expect(
      show(
        parseRichText(
          "Core.#cc4aa80 Can be disassembled.#n #cd1356aOnly in the abyss.#n",
        )[0],
      ),
    ).toBe("Core.~note: Can be disassembled.~ ~warn:Only in the abyss.~");
    expect(
      show(parseRichText("Quality #[k=b57]Perfect#l mod #[k=b8]Core#l")[0]),
    ).toBe("Quality ~Perfect~ mod ~Core~");
    // a mark around a word is a style, not a number
    expect(show(parseRichText("#11#Shrapnel#11# DMG +5%")[0])).toBe(
      "~Shrapnel~ DMG +5%",
    );
  });

  it("keywords: tag name does not matter, full-width markup, unknown names", () => {
    const p = parseRichText(
      "＃[u]＃[k=b5]＃E(KEYWORD:{param})Burn＃e＃l＃[/u] and #[u]#[k=b5]#E(SCHLÜSSELWORT:{param}) Verbrennung #e#l#[/u] and #[k=b5]#E(KEYWORD:{param})Mystery#e#l",
      opts,
    )[0];
    expect(show(p)).toBe("<Burn:301> and <Verbrennung:301> and <Mystery:null>");
  });

  it("without a keyword lookup keywords have no id", () => {
    expect(parseRichText("#[k=b5]#E(KEYWORD:{param})Burn#e#l")[0]).toEqual([
      { kind: "kw", text: "Burn", id: null },
    ]);
  });

  it("paragraphs: bullets, spaces and empty lines are removed", () => {
    const p = parseRichText("▪First \n\n ▪Second\n   \nThird.");
    expect(p.map(show)).toEqual(["First", "Second", "Third."]);
  });

  it("drops tags with arguments, decodes entities, joins white space", () => {
    expect(
      parseRichText("#t(武器)SN700 &lt;A&gt; &amp;  B #p(ui/icon_1)end")
        .map(show)
        .join(),
    ).toBe("SN700 <A> & B end");
  });

  it("a colour or style ends at a line break only by its end tag", () => {
    const p = parseRichText("#[k=b4]one\ntwo#l three");
    expect(p.map(show)).toEqual(["{one}", "{two} three"]);
  });

  it("terms in square brackets and in full-width brackets", () => {
    expect(show(parseRichText("gain [Reverb] and 【残响】 here")[0])).toBe(
      "gain [Reverb] and [残响] here",
    );
    expect(parseRichText("a Photo Spot #3 here")[0]).toEqual([
      { kind: "text", text: "a Photo Spot #3 here" },
    ]);
  });

  it("an empty text has no paragraphs; missing values show '?'", () => {
    expect(parseRichText("")).toEqual([]);
    expect(parseRichText("   \n ")).toEqual([]);
    expect(
      show(parseRichText(fillPlaceholders("#[k=b4]{2}%#l", ["1"]))[0]),
    ).toBe("{?%}");
    expect(fillPlaceholders("{1} {2}", ["0.123", "x"])).toBe("0.12 x");
  });
});

describe("tones of the game colours", () => {
  it("reds warn, pale warm colours are notes, the rest highlights", () => {
    expect(toneOfColor("2bfba4")).toBe("highlight");
    expect(toneOfColor("d1356a")).toBe("warn");
    expect(toneOfColor("b5325e")).toBe("warn");
    expect(toneOfColor("c4aa80")).toBe("note");
    for (const c of [
      "4ad197",
      "b7a2f5",
      "f1d886",
      "f2a64c",
      "9fdcff",
      "ffffff",
    ])
      expect(toneOfColor(c)).toBe("highlight");
  });
});

describe("colour codes have exactly six hex digits", () => {
  const EN =
    "Use to create #c2bfba4a large ice cube#n at the target location or #c2bfba4attach#n to other ice cubes.";
  const DE =
    "Verwenden, um #c2bfba4einen großen Eiswürfel#n am Zielort zu erzeugen oder an anderen Eiswürfeln zu #c2bfba4befestigen#n.";

  it("Sticky Ice Crystal (EN): keeps a, ttach is not cut", () => {
    const [p] = parseRichText(EN);
    expect(show(p)).toBe(
      "Use to create ~highlight:a large ice cube~ at the target location or ~highlight:attach~ to other ice cubes.",
    );
  });

  it("Sticky Ice Crystal (DE): keeps e and b", () => {
    const [p] = parseRichText(DE);
    expect(show(p)).toBe(
      "Verwenden, um ~highlight:einen großen Eiswürfel~ am Zielort zu erzeugen oder an anderen Eiswürfeln zu ~highlight:befestigen~.",
    );
  });

  it("digits after the colour are text (#c2bfba425% = 25%)", () => {
    expect(richPlain(parseRichText("Restore #c2bfba425%#n of HP"))).toBe(
      "Restore 25% of HP",
    );
    expect(cleanText("Restore #c2bfba425%#n of HP")).toBe("Restore 25% of HP");
  });

  it("cleanText agrees", () => {
    expect(cleanText(EN)).toBe(
      "Use to create a large ice cube at the target location or attach to other ice cubes.",
    );
    expect(cleanText(DE)).toContain("einen großen Eiswürfel");
  });
});

describe("richLookup (no game data)", () => {
  it("without keywords nothing is known", () => {
    const l = richLookup(null, null);
    expect(l.keywordId("Burn")).toBeNull();
    expect(l.keyword(301)).toBeNull();
    expect(l.tip(301)).toBe("");
  });
});

describe.skipIf(!haveGameData)("weapon traits from the game data", () => {
  let weapons: Map<string, Weapon>;
  let kw: KeywordData;
  const ev = new BuffEvaluator(getTable);

  it("loads the data", async () => {
    weapons = new Map((await loadWeapons(getTable)).map((w) => [w.id, w]));
    kw = await loadKeywords(getTable);
    expect(kw.glossary.size).toBeGreaterThanOrEqual(10);
  });

  const view = async (id: string, lang: string): Promise<TraitView> => {
    const tr = languageTranslator(lang);
    const v = await traitViewOf(
      weapons.get(id) as Weapon,
      { data: kw, ev, tr },
      "",
      getTable,
    );
    if (!v) throw new Error("no trait");
    return v;
  };

  it("Finale B.P. (EN): keyword title, short description, four bullets, tooltips", async () => {
    const v = await view("13512301", "en");
    expect(v.feature).toEqual({
      name: "Shrapnel",
      short: "Deals DMG to extra parts of the enemy.",
    });
    const p = v.traitText.paragraphs;
    expect(p).toHaveLength(4);
    expect(show(p[0])).toBe(
      "When the weapon hits, there is a {40%} probability to trigger <Shrapnel:312>; hitting a weakspot always triggers <Shrapnel:312>. <Shrapnel:312> no longer excludes hit parts.",
    );
    expect(show(p[3])).toContain("not less than {3}");
    expect(Object.keys(v.traitText.tips)).toEqual(["312"]);
    expect(v.traitText.tips[312]).toContain("Weapon DMG");
    expect(v.traitText.tips[312]).toContain("60%");
  });

  it("Finale B.P. (DE): the German texts, the keyword is found by its German name", async () => {
    const v = await view("13512301", "de");
    expect(v.feature?.name).toBe("Splitter");
    const p = v.traitText.paragraphs;
    expect(p).toHaveLength(4);
    expect(show(p[0])).toContain("<Splitter:312>");
    expect(show(p[1])).toContain("{1} Stapel [Nachhall]");
    expect(v.traitText.tips[312]).toContain("Waffen-SDN");
  });

  it("Pyroclasm Starter (EN, DE): Burn", async () => {
    const en = await view("13234301", "en");
    expect(en.feature?.name).toBe("Burn");
    expect(en.traitText.paragraphs).toHaveLength(4);
    expect(show(en.traitText.paragraphs[0])).toBe(
      "On hit, {27%} chance to apply <Burn:301> to the target.",
    );
    const de = await view("13234301", "de");
    expect(de.feature?.name).toBe("Verbrennung");
    expect(show(de.traitText.paragraphs[0])).toContain("<Verbrennung:301>");
    expect(de.traitText.paragraphs).toHaveLength(4);
  });

  it("a weapon without a keyword: no title, numbers are marked", async () => {
    const v = await view("13741201", "en");
    expect(v.feature).toBeNull();
    expect(v.traitText.tips).toEqual({});
    expect(v.traitText.paragraphs).toHaveLength(2);
    expect(v.traitText.paragraphs[0].some((s) => s.kind === "num")).toBe(true);
  });

  it("every keyword in every weapon trait text is found, in both languages", async () => {
    for (const lang of ["en", "de"]) {
      const tr = languageTranslator(lang);
      const lookup = richLookup(kw, tr);
      const unknown = new Set<string>();
      for (const w of weapons.values()) {
        const t = w.trait?.buffId
          ? await getTable("data/buff_level_data").then((x) => {
              const r = (x as Record<string, Record<string, unknown>>)[
                `(${w.trait?.buffId}, 1)`
              ];
              return r
                ? { desc: r.buff_desc, values: r.desc_value as string[] }
                : null;
            })
          : null;
        if (!t) continue;
        const rv = richView(lookup, t.desc as never, t.values ?? [], tr);
        for (const p of rv.paragraphs)
          for (const s of p)
            if (s.kind === "kw" && s.id === null) unknown.add(s.text);
      }
      expect([...unknown]).toEqual([]);
    }
  });
});
