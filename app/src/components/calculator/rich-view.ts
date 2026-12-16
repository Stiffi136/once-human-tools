/**
 * Game texts for display with their structure: paragraphs, highlighted numbers, keywords
 * with an explanation (see lib/rich-text.ts). No Qwik code here, so the logic can be tested.
 */
import { gameText, localize, textOrigin, type Translate } from "../../lib/data";
import type { GlossaryEntry, KeywordData } from "../../lib/keywords";
import {
  fillPlaceholders,
  parseRichText,
  richPlain,
  type RichParagraph,
} from "../../lib/rich-text";
import type { GameText } from "../../lib/weapons";

/** A game text ready for display (plain data, serializable). */
export interface RichView {
  paragraphs: RichParagraph[];
  /** Explanation of each keyword that the text uses, by keyword id (keyword_status_id). */
  tips: Record<number, string>;
  /**
   * The game has no text in the language of the page: this is the English text (`GameText` says so
   * below the text). A copy of a view must keep it.
   */
  fallback?: boolean;
}

export const EMPTY_RICH: RichView = { paragraphs: [], tips: {} };

/** Keyword names and explanations in one language. */
export interface RichLookup {
  /** Keyword id by its name in the text (null if unknown). */
  keywordId(name: string): number | null;
  /** Name and one-line description of a keyword (null if unknown). */
  keyword(status: number): { name: string; short: string } | null;
  /** Explanation of a keyword: its buff description, one line per paragraph. */
  tip(status: number): string;
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[\s\u00a0]+/g, " ")
    .trim();

function commonPrefix(a: string, b: string): number {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

/** Names that some translations use for a keyword: "Brand" for Burn (301) in German. */
const ALIASES: Record<string, number> = { brand: 301 };

/**
 * Lookup over the keywords of the game data (null data: no keyword is known). The texts
 * spell some names a little differently ("Stumpfen SDN" and "Stumpfer-SDN"): a name that
 * shares a start of 6 letters with exactly one keyword counts as this keyword.
 */
export function richLookup(
  data: KeywordData | null,
  tr: Translate | null,
): RichLookup {
  const entries: GlossaryEntry[] = data ? [...data.glossary.values()] : [];
  const names = entries.map((e) => ({
    id: e.status,
    name: norm(gameText(e.name, tr)),
  }));
  const byName = new Map<string, number>(names.map((n) => [n.name, n.id]));
  const cache = new Map<string, number | null>();
  const tips = new Map<number, string>();
  return {
    keywordId(name) {
      const key = norm(name);
      let r = cache.get(key);
      if (r === undefined) {
        r = byName.get(key) ?? ALIASES[key] ?? null;
        if (r === null) {
          const close = names.filter((n) => commonPrefix(n.name, key) >= 6);
          if (close.length === 1) r = close[0].id;
        }
        cache.set(key, r);
      }
      return r;
    },
    keyword(status) {
      const e = data?.glossary.get(status);
      return e
        ? { name: gameText(e.name, tr), short: gameText(e.short, tr) }
        : null;
    },
    tip(status) {
      let t = tips.get(status);
      if (t === undefined) {
        const e = data?.glossary.get(status);
        t = e
          ? richPlain(
              parseRichText(
                fillPlaceholders(String(localize(e.desc, tr)), e.descValues),
              ),
            )
          : "";
        tips.set(status, t);
      }
      return t;
    },
  };
}

/** Parse a game text (a template with "{1}" placeholders) for display. */
export function richView(
  lookup: RichLookup | null,
  template: GameText,
  values: string[],
  tr: Translate | null,
): RichView {
  const raw = fillPlaceholders(String(localize(template, tr)), values);
  const paragraphs = parseRichText(raw, {
    keywordId: lookup ? (n) => lookup.keywordId(n) : undefined,
  });
  const tips: Record<number, string> = {};
  if (lookup)
    for (const p of paragraphs)
      for (const s of p)
        if (s.kind === "kw" && s.id !== null && !(s.id in tips)) {
          const t = lookup.tip(s.id);
          if (t) tips[s.id] = t;
        }
  // the language has no text for it: the English one (lib/game-texts.ts), with a note
  return textOrigin(template, tr) === "fallback"
    ? { paragraphs, tips, fallback: true }
    : { paragraphs, tips };
}
