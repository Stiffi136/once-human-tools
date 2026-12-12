/**
 * Text colours with one meaning each (tokens in global.css, guide: docs/knowledge-base.md "Colours").
 */
import type { RichTone } from "../../lib/rich-text";

/**
 * A value read from the game data: <V>, <Stat>, stat tables, the numbers of a game text.
 * Turquoise means only this.
 */
export const DATA_REF_CLASS = "font-medium text-data-ref tabular-nums";

/** Words that a game text marks with a colour, by their tone. Never turquoise, never the accent colour. */
export const GAME_HIGHLIGHT_CLASS: Record<RichTone, string> = {
  highlight: "font-medium text-game-highlight",
  warn: "font-medium text-game-highlight-warn",
  note: "text-game-highlight-note",
};
