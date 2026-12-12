/**
 * Text colours with one meaning each (tokens in global.css, guide: docs/knowledge-base.md "Colours").
 */
import type { RichTone } from "../../lib/rich-text";

/**
 * A value from the game data: <V>, <Stat>, stat tables, list cells (in the KB each with its
 * source as a tooltip: table, row, column) and the effect values of the calculator (calculated
 * from the game data). Turquoise means only this; there is no green variant.
 */
export const DATA_REF_CLASS = "font-medium text-data-ref tabular-nums";

/** Words that a game text marks with a colour, by their tone. Never turquoise, never the accent colour. */
export const GAME_HIGHLIGHT_CLASS: Record<RichTone, string> = {
  highlight: "font-medium text-game-highlight",
  warn: "font-medium text-game-highlight-warn",
  note: "text-game-highlight-note",
};

/**
 * The classes of a marked piece of a game text ("num" or "style" segment): a marked number gets
 * the same colour as marked words. Never `DATA_REF_CLASS`.
 */
export function gameHighlightClass(s: {
  kind: "num" | "style";
  tone?: RichTone;
}): string {
  if (s.kind === "num") return GAME_HIGHLIGHT_CLASS.highlight;
  return s.tone ? GAME_HIGHLIGHT_CLASS[s.tone] : "text-foreground font-medium";
}
