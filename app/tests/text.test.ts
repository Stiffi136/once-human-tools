import { describe, expect, it } from "vitest";
import { cleanText } from "../src/lib/text";
import { formatDesc } from "../src/lib/mods";

describe("cleanText", () => {
  it("removes simple text markup", () => {
    expect(cleanText("#t(武器)SN700")).toBe("SN700");
    expect(cleanText("for #[k=b7]5 minutes#[k].")).toBe("for 5 minutes.");
    expect(cleanText("#ca1e4e5[active]#l")).toBe("[active]");
  });

  it("removes keyword links with their arguments", () => {
    expect(
      cleanText(
        "When triggering #[u]#[k=b5]#E(KEYWORD:{param})Shrapnel#e#l#[/u], triggers #[k=b4]1#l times.",
      ),
    ).toBe("When triggering Shrapnel, triggers 1 times.");
    expect(cleanText("＃E(KEYWORD:{param})Burn＃e")).toBe("Burn");
    expect(cleanText("Obtain #p(ui/tex/icon_1)here#n")).toBe("Obtain here");
  });

  it("removes number highlights, decodes entities and joins lines", () => {
    expect(cleanText("Crit #7#+5%#7#\n for &lt;Burn&gt; &amp; more")).toBe(
      "Crit +5% for <Burn> & more",
    );
  });

  it("keeps plain numbers with a hash", () => {
    expect(cleanText("Photo Spot #3")).toBe("Photo Spot #3");
  });

  it("is used by formatDesc (mods, armor, traits)", () => {
    expect(
      formatDesc(
        "Deals #[k=b5]{1}%#l more to #E(KEYWORD:{param})Burn#e targets.",
        ["12"],
      ),
    ).toBe("Deals 12% more to Burn targets.");
  });
});
