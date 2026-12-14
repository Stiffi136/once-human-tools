/**
 * Game text markup as structure. cleanText (text.ts) removes the markup for plain texts;
 * parseRichText keeps what the game shows with style: paragraphs, highlighted numbers,
 * keywords and own terms.
 *
 * Markup (seen in buff_desc of weapon traits, mod effects, armor effects):
 *  - "\n" starts a new paragraph (the game shows one bullet per paragraph); some texts
 *    begin the paragraph with "▪" or a space
 *  - "#[k=b4]40%#l": number or stat highlight (pink in the app); "#[k=b5]…#l": keyword colour
 *    (gold); "#[k=b8]…#l", "#[k=b66]…#l": other highlights (words, numbers, element type; not the
 *    item rarity: its styles are "bb30" red … "bb35" normal, see ChatHelper RARITY_2_COLOR, and no
 *    text of the data uses them. The rarity colours of the app are in quality.ts)
 *  - "#[u]#[k=b5]#E(KEYWORD:{param})Shrapnel#e#l#[/u]": keyword link: gold, underlined, with
 *    an explanation in the game. "{param}" is filled by the game; the keyword is found by its
 *    name here. The tag name is translated ("KEYWORD", "STICHWORT", "SCHLÜSSELWORT" …)
 *  - "#7#+5%#7#", "#12#…#12#": number highlight between two equal marks
 *  - "#c2bfba4…#n": colour (always 6 hex digits, no alpha): 2bfba4 turquoise (numbers and
 *    highlighted words), d1356a red (limits, warnings), c4aa80 sand (side notes), a few others.
 *    A coloured number is a "num" segment (shown like a highlighted word); coloured words are a "style" segment with a tone
 *    (see toneOfColor). The app shows the tones with its own colours, not the game's.
 *  - "[Reverb]" (EN/DE text) or "【残响】": a term the trait defines itself (a status name)
 *  - "#t(武器)", "#p(ui/…)": tags with arguments, dropped; "{1}": value placeholder, filled
 *    from desc_value before parsing (see fillPlaceholders)
 * "＃" (full width) is the same as "#".
 */

/** A piece of text with one style. */
export type RichSegment =
  /** Plain text. */
  | { kind: "text"; text: string }
  /** Highlighted number ("40%", "4"); the app shows it like a highlighted word. */
  | { kind: "num"; text: string }
  /** Keyword: `id` = keyword_status_id (buff_tag_data), null if the name is unknown. */
  | { kind: "kw"; text: string; id: number | null }
  /** Own term of the text, written as "[Reverb]". */
  | { kind: "term"; text: string }
  /**
   * Other highlight. With `tone`: words that the game colours ("#cRRGGBB"); without: a style
   * of the game's fonts (element type, plain highlight), shown as plain emphasis.
   */
  | { kind: "style"; text: string; tone?: RichTone };

/**
 * What a colour of the game text means: "highlight" = marked words (turquoise and every other
 * colour), "warn" = a limit or warning (reds), "note" = a side note (sand, pale warm colours).
 */
export type RichTone = "highlight" | "warn" | "note";

/** One paragraph (= one bullet in the game). */
export type RichParagraph = RichSegment[];

export interface ParseOptions {
  /** Keyword id by its (translated) name; without it keywords have id null. */
  keywordId?: (name: string) => number | null;
}

const TURQUOISE = "2bfba4";

/**
 * The tone of a game colour ("d1356a"), by its hue: reds are warnings, pale warm colours are
 * side notes, all others (turquoise, green, yellow, violet …) are highlights.
 */
export function toneOfColor(hex: string): RichTone {
  const n = parseInt(hex, 16);
  const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255];
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (!d) return "highlight";
  const h =
    60 *
    (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4);
  if (h >= 320 || h < 15) return "warn";
  if (h >= 15 && h < 60 && d / max < 0.4) return "note";
  return "highlight";
}

/** Fill "{1}" … with the display values of the game data ("?" if a value is missing). */
export function fillPlaceholders(template: string, values: string[]): string {
  return template.replace(/\{(\d+)\}/g, (_, i: string) => {
    const v = values[Number(i) - 1];
    if (v === undefined) return "?";
    const n = Number(v);
    if (!Number.isFinite(n) || v.trim() === "") return v;
    return String(Math.round(n * 100) / 100);
  });
}

interface State {
  /** Style number of "#[k=bNN]", 0 = none. */
  k: number;
  /** Inside "#E(…)…#e". */
  kw: boolean;
  /** Colour of "#cRRGGBB", "" = none. */
  color: string;
  /** Number mark "#7#" that is open, 0 = none. */
  mark: number;
}

const ENTITIES: [RegExp, string][] = [
  [/&lt;/g, "<"],
  [/&gt;/g, ">"],
  [/&amp;/g, "&"],
];

/** Text between the tags: entities decoded, white space joined. */
function plain(s: string): string {
  let out = s;
  for (const [re, to] of ENTITIES) out = out.replace(re, to);
  return out.replace(/[\s\u00a0]+/g, " ");
}

function kindOf(s: State, text: string): RichSegment["kind"] {
  if (s.kw) return "kw";
  if (s.mark) return /\d/.test(text) ? "num" : "style";
  if (s.k === 4) return "num";
  if (s.k === 5) return "kw";
  if (s.k) return "style";
  // turquoise is the game's number colour, but it also marks words ("a large ice cube")
  if (s.color) return s.color.toLowerCase() === TURQUOISE && /\d/.test(text) ? "num" : "style";
  return "text";
}

/** The tone of a "style" piece: only a colour code gives one. */
function toneOf(s: State): RichTone | undefined {
  return !s.kw && !s.mark && !s.k && s.color ? toneOfColor(s.color) : undefined;
}

/** Split a plain text into text and "[term]" segments. */
function withTerms(text: string): RichSegment[] {
  const out: RichSegment[] = [];
  const re = /\[([^[\]]+)\]|【([^【】]+)】/g;
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) out.push({ kind: "text", text: text.slice(last, m.index) });
    out.push({ kind: "term", text: `[${(m[1] ?? m[2]).trim()}]` });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ kind: "text", text: text.slice(last) });
  return out;
}

const SINGLE = new Set([..."lnreEpbBsSzFgiQODR"]);

/**
 * Parse a game text (placeholders already filled) into paragraphs of segments.
 * Empty paragraphs are dropped; a paragraph has no leading or trailing white space and no
 * "▪". Unknown markup is dropped like cleanText does.
 */
export function parseRichText(raw: string, opts: ParseOptions = {}): RichParagraph[] {
  const paragraphs: RichParagraph[] = [];
  let cur: { kind: RichSegment["kind"]; text: string; tone?: RichTone }[] = [];
  const state: State = { k: 0, kw: false, color: "", mark: 0 };
  let buf = "";

  const flush = () => {
    if (!buf) return;
    const text = plain(buf);
    buf = "";
    if (!text) return;
    const kind = kindOf(state, text);
    const tone = kind === "style" ? toneOf(state) : undefined;
    cur.push(tone ? { kind, text, tone } : { kind, text });
  };
  const endParagraph = () => {
    flush();
    const segs: RichSegment[] = [];
    for (const c of cur) {
      if (c.kind === "text") segs.push(...withTerms(c.text));
      else if (c.kind === "kw") {
        const text = c.text.trim();
        const lead = /^\s/.test(c.text) ? " " : "";
        const trail = text && /\s$/.test(c.text) ? " " : "";
        if (lead) segs.push({ kind: "text", text: lead });
        segs.push({ kind: "kw", text, id: opts.keywordId?.(text) ?? null });
        if (trail) segs.push({ kind: "text", text: trail });
      } else if (c.kind === "style" && c.tone) segs.push({ kind: "style", text: c.text, tone: c.tone });
      else segs.push({ kind: c.kind, text: c.text } as RichSegment);
    }
    cur = [];
    state.mark = 0; // a number mark does not go over a line break
    // merge neighbours of the same style, trim the ends
    const merged: RichSegment[] = [];
    for (const s of segs) {
      const p = merged[merged.length - 1];
      if (
        p &&
        p.kind === s.kind &&
        (s.kind !== "kw" || (p as { id: number | null }).id === (s as { id: number | null }).id) &&
        (s.kind !== "style" || (p as { tone?: RichTone }).tone === s.tone) &&
        s.kind !== "term"
      ) {
        p.text += s.text;
      } else merged.push({ ...s });
    }
    if (merged.length) {
      // some texts have a line that starts with ". " (a stray full stop of the game text)
      merged[0].text = merged[0].text.replace(/^[\s▪•]+/, "");
      if (merged.length > 1 || merged[0].text.length > 2)
        merged[0].text = merged[0].text.replace(/^[.。]\s*/, "");
      const last = merged[merged.length - 1];
      last.text = last.text.replace(/\s+$/, "");
    }
    for (const s of merged) if (s.kind === "text") s.text = s.text.replace(/ {2,}/g, " ");
    const kept = merged.filter((s) => s.text !== "");
    if (kept.length) paragraphs.push(kept);
  };

  const s = raw;
  for (let i = 0; i < s.length; ) {
    const ch = s[i];
    if (ch === "\n") {
      endParagraph();
      i++;
      continue;
    }
    if (ch !== "#" && ch !== "＃") {
      buf += ch;
      i++;
      continue;
    }
    const rest = s.slice(i + 1);
    let m: RegExpExecArray | null;
    if ((m = /^\[([^\]]*)\]/.exec(rest))) {
      // style tag: k=bNN / k (end), u, /u, s=.., c=..
      const tag = m[1];
      if (tag === "k" || tag.startsWith("k=")) {
        flush();
        const n = /^k=b?(\d+)/.exec(tag);
        state.k = n ? Number(n[1]) : 0;
      }
      i += 1 + m[0].length;
    } else if ((m = /^E\([^)]*\)/.exec(rest))) {
      flush();
      state.kw = true;
      i += 1 + m[0].length;
    } else if ((m = /^[tpP]\([^)]*\)/.exec(rest))) {
      i += 1 + m[0].length;
    } else if ((m = /^c([0-9a-fA-F]{6})/.exec(rest))) {
      flush();
      state.color = m[1];
      i += 1 + m[0].length;
    } else if ((m = /^(\d+)[#＃]/.exec(rest))) {
      flush();
      const n = Number(m[1]);
      state.mark = state.mark === n ? 0 : n;
      i += 1 + m[0].length;
    } else if (rest[0] && SINGLE.has(rest[0])) {
      flush();
      const c = rest[0];
      if (c === "e") state.kw = false;
      else if (c === "l") {
        state.k = 0;
        state.kw = false; // some texts have "#E(…)#l" without "#e"
        state.color = "";
      } else if (c === "n") state.color = "";
      i += 2;
    } else {
      buf += ch; // a plain "#", e.g. "Photo Spot #3"
      i++;
    }
  }
  endParagraph();
  return paragraphs;
}

/** All text of the paragraphs without style (for search and tests). */
export function richPlain(paragraphs: RichParagraph[]): string {
  return paragraphs.map((p) => p.map((s) => s.text).join("")).join("\n");
}

/** A game text with its values filled in, parsed. */
export function richText(template: string, values: string[], opts: ParseOptions = {}): RichParagraph[] {
  return parseRichText(fillPlaceholders(template, values), opts);
}
