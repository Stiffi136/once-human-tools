import { describe, expect, it } from "vitest";
import {
  DATA_REF_CLASS,
  gameHighlightClass,
} from "../src/components/common/semantic-colors";
import { parseRichText } from "../src/lib/rich-text";

describe("game text colours", () => {
  it("never gives a marked piece the turquoise of the data values", () => {
    const text =
      "#c2bfba4+20%#n for #c2bfba4all allies#n, #[k=b4]30%#l, #cd1356a-5#n, #cc4aa80note#n";
    const pieces = parseRichText(text)[0].filter(
      (s) => s.kind === "num" || s.kind === "style",
    );
    expect(pieces.length).toBeGreaterThanOrEqual(5);
    for (const s of pieces) {
      const cls = gameHighlightClass(s as { kind: "num" | "style" });
      expect(cls).not.toContain("text-data-ref");
      expect(cls).not.toBe(DATA_REF_CLASS);
    }
  });

  it("colours a marked number like marked words", () => {
    const [num, , words] = parseRichText(
      "#c2bfba4+20%#n for #c2bfba4all allies#n",
    )[0];
    expect(gameHighlightClass(num as never)).toBe(
      gameHighlightClass(words as never),
    );
    expect(gameHighlightClass(num as never)).toContain("text-game-highlight");
  });
});
