/**
 * Readable names of the body parts of enemies.
 *
 * The game data names a body part only with an internal identifier (`body_name` of
 * `unit_triggers/<file>` body_params.body_list: "head_m", "left_leg", "weakness_l", "arms_letf",
 * "ruodian"). It has no display name for it: no table or translation is keyed by `body_name`, the
 * scripts use it only as an id (CompHitBox, combat_utility), and `part_hp_bar_name` (a game text,
 * the name on the HP bar of a part with its own HP) exists for 23 of 1,650 parts only and is not in
 * the enemy catalog of the app. So the name is derived from the identifier: its words (a small
 * vocabulary), a side ("l", "left", "m") and a number. `parsePartName` gives the pieces as word keys;
 * the page puts them together in its language (components/common/body-parts.ts: "Head (middle)",
 * "Kopf (Mitte)") and shows the identifier as a tooltip. An identifier with a word that is not in
 * the vocabulary stays as it is.
 */

/** The words of the vocabulary: what a part is. */
export const PART_WORDS = [
  "head",
  "body",
  "trunk",
  "abdomen",
  "belly",
  "chest",
  "waist",
  "back",
  "arm",
  "leg",
  "hand",
  "palm",
  "shoulder",
  "wing",
  "tail",
  "eye",
  "tongue",
  "tooth",
  "heart",
  "hair",
  "antlers",
  "weak",
  "shield",
  "armor",
  "backpack",
  "bag",
  "equipment",
  "light",
  "tv",
  "balloon",
  "flower",
  "pustule",
  "core",
  "shell",
  "gun",
  "cannon",
  "rocket",
  "hammer",
  "door",
  "mirror",
  "box",
  "glass",
  "ore",
  "metal",
  "fuel",
  "bridge",
  "train",
  "bear",
  "sock",
  "firework",
  "green",
  "yellow",
  "red",
  "orange",
  "blue",
] as const;
export type PartWord = (typeof PART_WORDS)[number];

/** Where a part is: a side or a place. */
export const PART_SIDES = ["left", "right", "middle", "upper", "front", "rear"] as const;
export type PartSide = (typeof PART_SIDES)[number];

/** The pieces of a part name. */
export interface PartName {
  /** What the part is (the first word of the identifier). */
  base: PartWord;
  /** Its number ("head2" → 2), null without one. */
  n: number | null;
  /** More words and the side, in the order of the identifier. */
  quals: (PartWord | PartSide)[];
}

/** Other spellings of the words: plurals, "weakness", the pinyin of some identifiers. */
const WORD_ALIASES: Record<string, PartWord> = {
  arms: "arm",
  legs: "leg",
  weakness: "weak",
  ruodian: "weak", // 弱点
  yanjing: "eye", // 眼睛
  weiba: "tail", // 尾巴
  qiqiu: "balloon", // 气球
  deng: "light", // 灯
  skyblue: "blue",
};
const SIDE_ALIASES: Record<string, PartSide> = {
  left: "left",
  letf: "left", // "arms_letf"
  l: "left",
  right: "right",
  r: "right",
  middle: "middle",
  mid: "middle",
  m: "middle",
  center: "middle",
  c: "middle",
  up: "upper",
  front: "front",
};
/** Words without a meaning for the name ("new_body": the newer hit box of the body). */
const IGNORED = new Set(["new"]);

const WORDS = new Set<string>(PART_WORDS);
const wordOf = (s: string): PartWord | null => (WORDS.has(s) ? (s as PartWord) : (WORD_ALIASES[s] ?? null));

type Token = { word: PartWord } | { side: PartSide } | { n: number };

/** The tokens of one piece between underscores ("head01", "shoulderl", "rightarm"); null: unknown. */
function tokensOf(piece: string): Token[] | null {
  const m = /^(.*?)(\d+)?$/.exec(piece)!;
  const text = m[1];
  const out: Token[] = [];
  if (text) {
    const word = wordOf(text);
    const side = SIDE_ALIASES[text];
    if (word) out.push({ word });
    else if (side) out.push({ side });
    else if (IGNORED.has(text)) {
      // nothing
    } else {
      // two parts without an underscore: a side and a word ("rightarm"), a word and a side letter
      // ("shoulderl", "legl"), two words ("headbox")
      let split: Token[] | null = null;
      for (let i = 1; i < text.length && !split; i++) {
        const a = text.slice(0, i);
        const b = text.slice(i);
        const wa = wordOf(a);
        const wb = wordOf(b);
        if (wa && wb) split = [{ word: wa }, { word: wb }];
        else if (SIDE_ALIASES[a] && a.length > 1 && wb) split = [{ side: SIDE_ALIASES[a] }, { word: wb }];
        else if (wa && SIDE_ALIASES[b] && (b === "l" || b === "r" || b.length > 2)) split = [{ word: wa }, { side: SIDE_ALIASES[b] }];
      }
      if (!split) return null;
      out.push(...split);
    }
  }
  if (m[2]) out.push({ n: Number(m[2]) });
  return out;
}

/**
 * The pieces of a body part identifier: "head_m" → head (middle), "left_leg" → leg (left), "weak_4" →
 * weak 4, "rightarm_weakness" → arm (weak, right). null when a word of the identifier is not in the
 * vocabulary ("pangzi", "gd1", "l1") or when it names no part (only a side).
 */
export function parsePartName(raw: string): PartName | null {
  const tokens: Token[] = [];
  for (const piece of raw.trim().toLowerCase().split(/[_\s-]+/).filter(Boolean)) {
    const t = tokensOf(piece);
    if (!t) return null;
    tokens.push(...t);
  }
  const isWord = (t: Token): t is { word: PartWord } => "word" in t;
  const numbers = tokens.filter((t): t is { n: number } => "n" in t);
  // "back" before another word is a place ("back_weakness": the weak spot at the back)
  let at = tokens.findIndex(isWord);
  if (at >= 0 && (tokens[at] as { word: PartWord }).word === "back" && tokens.filter(isWord).length > 1) {
    tokens[at] = { side: "rear" };
    at = tokens.findIndex(isWord);
  }
  if (at < 0 || numbers.length > 1) return null;
  const base = (tokens[at] as { word: PartWord }).word;
  const quals: (PartWord | PartSide)[] = [];
  tokens.forEach((t, i) => {
    if (i === at) return;
    if ("side" in t) quals.push(t.side);
    else if ("word" in t && t.word !== base) quals.push(t.word);
  });
  return { base, n: numbers[0]?.n ?? null, quals: quals.filter((q, i) => quals.indexOf(q) === i) };
}

/**
 * A part name as text with the words of a language: "Head 2 (weak spot, left)". `word` gives the text
 * of a word key; without a readable name the identifier itself.
 */
export function partLabel(raw: string, word: (key: PartWord | PartSide, qualifier: boolean) => string): string {
  const p = parsePartName(raw);
  if (!p) return raw;
  const quals = p.quals.map((q) => word(q, true));
  return `${word(p.base, false)}${p.n !== null ? ` ${p.n}` : ""}${quals.length ? ` (${quals.join(", ")})` : ""}`;
}
