/**
 * The weapon features of the calculator: the text of a weapon's trait in sections (the keyword
 * title and each paragraph of the trait text), and for each section the effects that the
 * calculator has for it, with how it counts them (feature-modes.ts). See docs/research.md,
 * "Weapon features in the calculator". No Qwik code here, so it can be tested.
 *
 * Rule of the assignment (generic, the same for every weapon):
 *  - the keyword's formula and its own buffs belong to the keyword title (the header section);
 *  - the keyword's trigger belongs to the first paragraph that names the keyword (else the header);
 *  - an effect of the trait belongs to the paragraph whose numbers match its numbers: its value in
 *    percent ("+25%", 3 points; a base multiplier of a keyword as a factor, "+30"), the same number
 *    without the unit (1 point), its duration and its stack limit (1 point each). The effects of
 *    one change node (or one course) go together, with the points of their best member. The
 *    paragraph with the most points takes them, if it has at least 2 and no other paragraph has as
 *    many; on a tie, each effect of the damage model by its own points, then by the words of its
 *    name in the paragraph; a number in percent belongs to one effect (more effects on it: the ones
 *    whose name the paragraph has, else the list);
 *  - every other effect of the mechanic goes to one list under the whole text ("effects of this
 *    mechanic"): no guess;
 *  - a paragraph without an effect says why: the list may hold its effects, the trait has parts
 *    that the simulation cannot run, or the text has no value of the damage model.
 */
import type { AttrEffect } from "../../lib/buff-effects";
import { gameText } from "../../lib/data";
import type { KeywordId } from "../../lib/keywords";
import type { RichParagraph } from "../../lib/rich-text";
import type { AttackInfo, TreeSupport } from "../../lib/sim-tree";
import type { ArmKey } from "../../lib/simulation";
import type { GetTable, Weapon } from "../../lib/weapons";
import type { KeywordContext, TraitView } from "./build-calc";
import { traitSupportOf } from "./sim-calc";
import {
  classifyFeatureEffects,
  featureSources,
  type FeatureEffectClass,
} from "./feature-modes";

/** One effect of a mechanic (plain data, serializable). */
export interface FeatureEffect extends FeatureEffectClass {
  effect: AttrEffect;
  /** Name of the attribute (translated). */
  attrName: string;
}

/** Why a section has no effect row. */
export type SectionEmpty =
  /** Effects of the mechanic are not matched to a section: the list under the text may hold them. */
  | "seeList"
  /** The trait has parts that the simulation cannot run (own damage hits, areas, orbs …). */
  | "notRun"
  /** No value of the damage model: the text describes how the game behaves. */
  | "noValue"
  /** The keyword title of a keyword that the calculator does not know (melee Blunt DMG). */
  | "noKeyword";

export interface FeatureSection {
  /** Keys of the effects (FeatureView.effects). */
  effects: string[];
  /** The row of the keyword's trigger. */
  trigger: boolean;
  /** The rows of the keyword: its formula and its activity in the fight (header). */
  keyword: boolean;
  /** No row: why (null: the section has rows). */
  empty: SectionEmpty | null;
}

/** The mechanics of one weapon of the loadout (plain data, serializable). */
export interface FeatureView {
  arm: ArmKey;
  keyword: KeywordId | null;
  /** keyword_status_id of the keyword (0: none): weapon mods of this family have their core in its tree. */
  keywordStatus: number;
  /** The trait's tree runs in the simulation. */
  treeRuns: boolean;
  /** The trait's tree casts the keyword (the simulation triggers it from the tree). */
  treeTrigger: boolean;
  /** Section of the keyword title (null: the text has no keyword title). */
  header: FeatureSection | null;
  /** One section per paragraph of the trait text (TraitView.traitText.paragraphs). */
  sections: FeatureSection[];
  /** Effects of the mechanic that no section takes (the list under the text). */
  loose: string[];
  effects: Record<string, FeatureEffect>;
  /** Keys of the branches for other items (mods, armor, other weapons' traits) in the trees. */
  items: string[];
  /** Node types of the trait's trees that the simulation cannot run. */
  blocked: string[];
}

/** A number of a paragraph; `pct`: written with "%". */
interface Token {
  n: number;
  pct: boolean;
}

const plain = (p: RichParagraph): string => p.map((s) => s.text).join("");

/** The numbers of a text ("+25%", "0,9 s", "10"). */
export function numbersOf(text: string): Token[] {
  const out: Token[] = [];
  const re = /(\d+(?:[.,]\d+)?)\s*(%)?/g;
  for (const m of text.matchAll(re))
    out.push({ n: Number(m[1].replace(",", ".")), pct: !!m[2] });
  return out;
}

const eq = (a: number, b: number) =>
  Math.abs(a - b) < 1e-6 * Math.max(1, Math.abs(b));

/** The values of an effect in percent (value and value per stack). */
const pctValues = (e: AttrEffect): number[] =>
  [e.value, e.perStack]
    .filter((x) => x !== 0)
    .map((v) => Math.round(Math.abs(v) * 100 * 1e6) / 1e6);

/** Words of a name with 4 letters or more (lower case), for a tie. */
const wordsOf = (name: string): string[] =>
  name
    .toLowerCase()
    .split(/[^\p{L}']+/u)
    .filter((w) => w.length >= 4);

/** Points of a paragraph for an effect (see the rule at the top). */
export function matchScore(e: AttrEffect, tokens: Token[]): number {
  let score = 0;
  // a base multiplier of a keyword is written as a factor ("DMG Factor +30"), the rest in percent
  const factor = e.bucket.endsWith(".base");
  for (const v of [e.value, e.perStack].filter((x) => x !== 0).map(Math.abs)) {
    const pv = Math.round(v * 100 * 1e6) / 1e6;
    const pct = tokens.some((t) => t.pct && eq(t.n, pv));
    const bare = tokens.some((t) => !t.pct && eq(t.n, pv));
    if (factor ? bare : pct) score += 3;
    else if (factor ? pct : false) score += 2;
    else if (bare || tokens.some((t) => !t.pct && eq(t.n, v))) score += 1;
  }
  if (e.duration > 0 && tokens.some((t) => !t.pct && eq(t.n, e.duration)))
    score += 1;
  if (
    e.perStack !== 0 &&
    e.maxStacks > 1 &&
    tokens.some((t) => !t.pct && eq(t.n, e.maxStacks))
  )
    score += 1;
  return score;
}

/** Does the paragraph name the keyword (its link, or its name in the text)? */
function namesKeyword(p: RichParagraph, status: number, name: string): boolean {
  if (p.some((s) => s.kind === "kw" && s.id === status)) return true;
  return !!name && plain(p).toLowerCase().includes(name.toLowerCase());
}

/** The inputs of a weapon's features (plain data). */
export interface FeatureInput {
  arm: ArmKey;
  traitBuff: number;
  paragraphs: RichParagraph[];
  /** The text has a keyword title (TraitView.feature). */
  hasTitle: boolean;
  keyword: KeywordId | null;
  /** keyword_status_id of the keyword (0: none) and its name in the text's language. */
  keywordStatus: number;
  keywordName: string;
  /** BuffEvaluator.evaluate of the trait buff. */
  effects: AttrEffect[];
  attrName: (attr: string) => string;
  /** Analysis of the trait's tree in the program of the fight (null: no tree that runs). */
  support: TreeSupport | null;
}

/** The weapon features of one weapon: sections, their effects and the list of the rest. */
export function featureViewOf(x: FeatureInput): FeatureView {
  const classes = classifyFeatureEffects(x.effects, x.traitBuff, x.support);
  const effects: Record<string, FeatureEffect> = {};
  classes.forEach((c, i) => {
    effects[c.key] = {
      ...c,
      effect: x.effects[i],
      attrName: x.attrName(x.effects[i].attr),
    };
  });
  const tokens = x.paragraphs.map((p) => numbersOf(plain(p)));
  const sections: FeatureSection[] = x.paragraphs.map(() => ({
    effects: [],
    trigger: false,
    keyword: false,
    empty: null,
  }));
  const header: FeatureSection | null =
    x.hasTitle || x.keyword
      ? { effects: [], trigger: false, keyword: !!x.keyword, empty: null }
      : null;
  const loose: string[] = [];
  const items: string[] = [];

  // the keyword's trigger: the first paragraph that names the keyword
  if (x.keyword) {
    const at = x.paragraphs.findIndex((p) =>
      namesKeyword(p, x.keywordStatus, x.keywordName),
    );
    if (at >= 0) sections[at].trigger = true;
    else if (header) header.trigger = true;
  }

  // the trait's effects: groups of one change node (or one course) vote together
  const groups = new Map<string, FeatureEffect[]>();
  for (const c of classes) {
    const f = effects[c.key];
    if (c.origin === "item") {
      items.push(c.key);
      continue;
    }
    if (c.origin === "keyword") {
      if (header) header.effects.push(c.key);
      else loose.push(c.key);
      continue;
    }
    const g = f.effect.group ?? featureSources(f.effect)[0] ?? c.key;
    groups.set(g, [...(groups.get(g) ?? []), f]);
  }
  const texts = x.paragraphs.map((p) => plain(p).toLowerCase());
  /** The paragraph with the most points (at least 2, alone; a tie: the most words of the name). */
  const bestOf = (scores: number[], name: string): number => {
    const best = Math.max(0, ...scores);
    if (best < 2) return -1;
    const top = scores.flatMap((s, i) => (s === best ? [i] : []));
    if (top.length === 1) return top[0];
    const words = wordsOf(name);
    const overlap = top.map(
      (i) => words.filter((w) => texts[i].includes(w)).length,
    );
    const most = Math.max(...overlap);
    return most > 0 && overlap.filter((o) => o === most).length === 1
      ? top[overlap.indexOf(most)]
      : -1;
  };
  /** Paragraph of each placed effect (key → index). */
  const placed = new Map<string, number>();
  for (const list of groups.values()) {
    const each = list.map((f) => tokens.map((t) => matchScore(f.effect, t)));
    // the group's points in a paragraph: those of its best member there
    const sum = tokens.map((_, i) => Math.max(0, ...each.map((s) => s[i])));
    const best = Math.max(0, ...sum);
    const top = sum.filter((s) => s === best).length;
    if (best >= 2 && top === 1) {
      for (const f of list) placed.set(f.key, sum.indexOf(best));
      continue;
    }
    // the members disagree: an effect of the damage model by its own numbers; text only: the list
    list.forEach((f, j) => {
      const at = f.mode === "text" ? -1 : bestOf(each[j], f.attrName);
      if (at >= 0) placed.set(f.key, at);
    });
  }
  // a number of the text belongs to one effect: more effects on one value in percent than the
  // paragraph has of it keep the ones whose name the paragraph has, the rest go to the list
  for (let i = 0; i < x.paragraphs.length; i++) {
    const here = [...placed]
      .filter(([, at]) => at === i)
      .map(([k]) => effects[k]);
    const byValue = new Map<number, FeatureEffect[]>();
    for (const f of here)
      for (const v of pctValues(f.effect))
        if (tokens[i].some((t) => t.pct && eq(t.n, v)))
          byValue.set(v, [...(byValue.get(v) ?? []), f]);
    for (const [v, list] of byValue) {
      const have = tokens[i].filter((t) => t.pct && eq(t.n, v)).length;
      // one group (a node) with several attributes of one value counts once
      const nodes = new Set(
        list.map((f) => f.effect.group ?? featureSources(f.effect)[0]),
      );
      if (nodes.size <= have) continue;
      const score = (f: FeatureEffect) =>
        wordsOf(f.attrName).filter((w) => texts[i].includes(w)).length;
      const ranked = [...list].sort((a, b) => score(b) - score(a));
      const keep = new Set<FeatureEffect>();
      // keep only clear winners
      for (let k = 0; k < have && k < ranked.length; k++)
        if (score(ranked[k]) > (ranked[have] ? score(ranked[have]) : -1))
          keep.add(ranked[k]);
      for (const f of list) if (!keep.has(f)) placed.delete(f.key);
    }
  }
  for (const c of classes) {
    if (c.origin !== "trait") continue;
    const at = placed.get(c.key);
    if (at === undefined) loose.push(c.key);
    else sections[at].effects.push(c.key);
  }

  const blocked = x.support?.unsupported ?? [];
  const fill = (s: FeatureSection, title: boolean) => {
    if (s.effects.length || s.trigger || s.keyword) return;
    s.empty = title
      ? "noKeyword"
      : loose.length
        ? "seeList"
        : blocked.length
          ? "notRun"
          : "noValue";
  };
  if (header) fill(header, true);
  for (const s of sections) fill(s, false);
  return {
    arm: x.arm,
    keyword: x.keyword,
    keywordStatus: x.keywordStatus,
    treeRuns: !!x.support,
    treeTrigger: !!x.support?.castsKeyword,
    header,
    sections,
    loose,
    effects,
    items,
    blocked: [...blocked],
  };
}

/**
 * The weapon features of a weapon of the loadout (null without a trait buff). `switching`: the fight
 * has weapon switches (a secondary or melee weapon); `kills`: the kills of the melee kill switch.
 * The same analysis of the trait's tree as the simulation plan (sim-calc.ts traitSupportOf, with the
 * keyword buff of a gun as a proc).
 */
export async function loadFeatureView(
  c: KeywordContext,
  w: Pick<Weapon, "trait">,
  tv: TraitView,
  arm: ArmKey,
  opts: { switching?: boolean; kills?: AttackInfo[]; getTable?: GetTable } = {},
): Promise<FeatureView | null> {
  const buff = w.trait?.buffId;
  if (!buff) return null;
  const [own, support] = await Promise.all([
    c.ev.evaluate(buff, 1),
    traitSupportOf(
      { keywords: c, getTable: opts.getTable ?? c.getTable },
      buff,
      {
        switching: opts.switching,
        kills: opts.kills,
        // a gun's plan procs its keyword (its branches behind checks of the trait run then)
        procs:
          arm !== "melee" && w.trait?.keywordBuffId
            ? [w.trait.keywordBuffId]
            : [],
      },
    ),
  ]);
  const k = tv.keyword ? c.data.byId.get(tv.keyword) : undefined;
  return featureViewOf({
    arm,
    traitBuff: buff,
    paragraphs: tv.traitText.paragraphs,
    hasTitle: !!tv.feature,
    keyword: tv.keyword,
    keywordStatus: k?.spec.status ?? 0,
    keywordName: tv.keywordName,
    effects: own.effects,
    attrName: (a) => gameText(c.data.attrName(a), c.tr),
    support,
  });
}
