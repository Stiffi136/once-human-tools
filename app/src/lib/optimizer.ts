/**
 * Build optimizer: the search for the best mods and armor parts of a build (phase 1) and, each with
 * a switch, the hides, the cradle overrides, the calibrations, the food and the secondary weapon's
 * mod (phase 2). The weapons, the deviation, the target, the bonuses and the simulation settings stay
 * as they are. See docs/research.md, "Build optimizer".
 *
 * This module is the search only, over an abstract space: genes (the 7 mod slots, the 6 armor slots
 * and the genes of the phase 2 axes) with a number of options each, and a scorer that rates a list of genomes at a level
 * ("fast": the average model, "short": a shorter simulation, "sim": the simulation with the fixed
 * plan of the current build, "final": the simulation as the calculator runs it). The scorer runs in
 * workers (components/calculator/opt-client.ts); the tests pass their own.
 *
 * The search is deterministic: fixed orders, ties keep the earlier option, the sample of the rank
 * check comes from a seeded generator. A time limit or a stop only cuts it short.
 * No framework code here.
 */
import { ARMOR_SLOTS, KEY_GEAR_LIMIT, type ArmorSlot } from "./armor";
import { MAX_MOD_LEVEL } from "./builds";
import { MOD_SLOTS, type ModSlot } from "./mods";
import { seededRandom } from "./simulation";

// ---------------------------------------------------------------- settings

/**
 * Burst: the damage of the first magazine; sustained: the DPS of the fight (with reloads); kill: the
 * time to kill the enemy of the build's target (lib/enemies.ts; the score is its HP per second to the
 * kill, a fight that does not kill within 600 s: its DPS).
 */
export type OptMode = "burst" | "sustained" | "kill";

/** Where the items of a category come from: the inventory (with their real values) or the best version of every item. */
export type OptSource = "best" | "inventory";

/**
 * The categories of items that choose their source on their own (`OptSettings.itemSource`):
 *  armor  the armor parts (in the inventory with their hide),
 *  mods   the weapon and armor mods and the mod of the secondary weapon.
 * A new category (the deviation: it will be an item of the inventory too) is added here, in
 * `DEFAULT_OPT_SETTINGS.itemSource` and in the engine's `buildSpace`; the dialog lists
 * `OPT_CATEGORIES`. The calibrations are no category (see `calibFromInventory`).
 */
export type OptCategory = "armor" | "mods";

export const OPT_CATEGORIES: OptCategory[] = ["armor", "mods"];

/** One source for every category. */
export const sourceForAll = (source: OptSource): Record<OptCategory, OptSource> =>
  Object.fromEntries(OPT_CATEGORIES.map((c) => [c, source])) as Record<OptCategory, OptSource>;

/**
 * The axes of phase 2, each with a switch "optimize too" (off: as in the build):
 *  hides   the hide of each armor part (only with armor "best": in the inventory a hide belongs to its part),
 *  cradle  the 8 overrides of the scenario's list (only with the cradle switch on),
 *  calib   the calibration of each gun (blueprints at the roll limit; with every category "inventory": the
 *          calibrations of the inventory's guns of the same weapon, see calibFromInventory),
 *  food    one food and one drink (the Chef: two of each), only items with effects of the damage model,
 *  secMod  the weapon mod of the secondary weapon (it counts only when the plan uses the weapon).
 */
export type OptAxis = "hides" | "cradle" | "calib" | "food" | "secMod";

export const OPT_AXES: OptAxis[] = ["hides", "cradle", "calib", "food", "secMod"];

/** Every axis of phase 2 off: the search of phase 1 (mods and armor parts only). */
export const NO_AXES: Record<OptAxis, boolean> = { hides: false, cradle: false, calib: false, food: false, secMod: false };

export interface OptSettings {
  mode: OptMode;
  /** Burst: what the simulation does before the fight may run (melee, mark, deviation skills); off: cold start. */
  prep: boolean;
  /** Count the cradle of the build (off: rated without it; it is not optimized). */
  cradle: boolean;
  /** Count the assumptions (effects the simulation cannot decide) with their uptime; off: only simulated effects. */
  assumptions: boolean;
  /** Uptime (0..1) of an assumption without an own setting in the build (never 100 % unless chosen). */
  assumedUptime: number;
  /** The source of the items per category (the limits `caps` hold for the categories that are "best"). */
  itemSource: Record<OptCategory, OptSource>;
  /**
   * Limits of the "best" items. `calibRoll`: the position of the calibration rolls in their range
   * (1 = the maximum, 0 = the minimum).
   */
  caps: { modLevel: number; shiny: boolean; armorTier: number; armorStar: number; calibRoll: number };
  /** The axes of phase 2 that the search optimizes too (off: as in the build). */
  axes: Record<OptAxis, boolean>;
  /**
   * Burst: seconds after the last shot of the magazine in which the damage over time that the
   * magazine started still counts (Burn ticks …; no new shots), until the effects end. 0: off.
   */
  burstTail: number;
  /** Slots that keep the item of the current build. */
  pins: { mods: ModSlot[]; armor: ArmorSlot[] };
  /** At least `pieces` parts of the set `set` (suit id), null = no rule. */
  setMin: { set: number; pieces: number } | null;
  /** Time limit in seconds. */
  budget: number;
}

export const OPT_BUDGETS = [10, 20, 30, 45, 60, 120];

export const DEFAULT_OPT_SETTINGS: OptSettings = {
  mode: "sustained",
  prep: true,
  cradle: true,
  assumptions: false,
  assumedUptime: 0.5,
  itemSource: sourceForAll("best"),
  caps: { modLevel: MAX_MOD_LEVEL, shiny: true, armorTier: 5, armorStar: 6, calibRoll: 1 },
  axes: { hides: true, cradle: true, calib: true, food: true, secMod: true },
  burstTail: 10,
  pins: { mods: [], armor: [] },
  setMin: null,
  budget: 30,
};

/** Most seconds of the burst's damage over time after the last shot. */
export const MAX_BURST_TAIL = 60;

const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const clampNum = (x: unknown, min: number, max: number, d: number) =>
  typeof x === "number" && Number.isFinite(x) ? Math.min(max, Math.max(min, x)) : d;

const isSource = (x: unknown): x is OptSource => x === "best" || x === "inventory";

/**
 * The sources of the categories from stored data. An older version stored one switch for all items
 * (`source`, also a string in `itemSource`): its value holds for every category that has no value of
 * its own (a category added later takes it too).
 */
function restoreItemSource(raw: Record<string, unknown>, d: Record<OptCategory, OptSource>) {
  const old = isSource(raw.source) ? raw.source : isSource(raw.itemSource) ? raw.itemSource : null;
  const own = isObject(raw.itemSource) ? raw.itemSource : {};
  const out = { ...d };
  for (const c of OPT_CATEGORIES) {
    const v = own[c];
    out[c] = isSource(v) ? v : (old ?? d[c]);
  }
  return out;
}

/**
 * The calibrations of the guns come from the copies of the gun in the inventory only when every
 * category is "inventory" (the former "Inventory only"); in any other case the blueprints at the
 * roll limit are tried, as in the former "Best possible". Decision: a calibration is a part of a
 * gun's copy (with its tier and stars), no mod or armor part, and it has no switch of its own.
 */
export const calibFromInventory = (itemSource: Record<OptCategory, OptSource>): boolean =>
  OPT_CATEGORIES.every((c) => itemSource[c] === "inventory");

/** Settings from stored data (localStorage `oh-optimizer-v1`); unknown parts get the defaults. */
export function restoreOptSettings(raw: unknown): OptSettings {
  const d = DEFAULT_OPT_SETTINGS;
  const out: OptSettings = {
    ...d,
    itemSource: { ...d.itemSource },
    caps: { ...d.caps },
    axes: { ...d.axes },
    pins: { mods: [], armor: [] },
    setMin: null,
  };
  if (!isObject(raw)) return out;
  if (raw.mode === "burst" || raw.mode === "sustained" || raw.mode === "kill") out.mode = raw.mode;
  out.itemSource = restoreItemSource(raw, d.itemSource);
  for (const k of ["prep", "cradle", "assumptions"] as const) if (typeof raw[k] === "boolean") out[k] = raw[k] as boolean;
  out.assumedUptime = clampNum(raw.assumedUptime, 0, 1, d.assumedUptime);
  out.budget = Math.round(clampNum(raw.budget, 5, 600, d.budget));
  out.burstTail = clampNum(raw.burstTail, 0, MAX_BURST_TAIL, d.burstTail);
  const c = isObject(raw.caps) ? raw.caps : {};
  out.caps = {
    modLevel: Math.round(clampNum(c.modLevel, 1, MAX_MOD_LEVEL, d.caps.modLevel)),
    shiny: typeof c.shiny === "boolean" ? c.shiny : d.caps.shiny,
    armorTier: Math.round(clampNum(c.armorTier, 1, 5, d.caps.armorTier)),
    armorStar: Math.round(clampNum(c.armorStar, 1, 6, d.caps.armorStar)),
    calibRoll: clampNum(c.calibRoll, 0, 1, d.caps.calibRoll),
  };
  const ax = isObject(raw.axes) ? raw.axes : {};
  for (const k of OPT_AXES) if (typeof ax[k] === "boolean") out.axes[k] = ax[k] as boolean;
  const p = isObject(raw.pins) ? raw.pins : {};
  out.pins = {
    mods: MOD_SLOTS.filter((s) => Array.isArray(p.mods) && p.mods.includes(s)),
    armor: ARMOR_SLOTS.filter((s) => Array.isArray(p.armor) && p.armor.includes(s)),
  };
  const sm = raw.setMin;
  if (isObject(sm) && typeof sm.set === "number" && sm.set > 0)
    out.setMin = { set: sm.set, pieces: Math.round(clampNum(sm.pieces, 1, 6, 4)) };
  return out;
}

// ---------------------------------------------------------------- space

/** Levels of the rating (cheap to exact). */
export type OptLevel = "fast" | "short" | "sim" | "final";

/** What a gene chooses: a mod, an armor part, or (phase 2) a hide, an override, a calibration, a dish, the secondary weapon's mod. */
export type OptGeneKind = "mod" | "armor" | "hide" | "cradle" | "calib" | "food" | "secMod";

export interface OptGene {
  /** "mod:helmet", "armor:top", "hide:mask", "cradle:3", "calib:main", "food:drink:0", "secMod:weapon". */
  key: string;
  kind: OptGeneKind;
  /** The slot: a mod or armor slot, the cradle slot ("3"), the gun ("main", "secondary"), the food place ("food:0", "drink:1"). */
  slot: string;
  /** Number of options. */
  size: number;
  /**
   * Exclusions: genes of one group cannot hold two options with the same key (the same override or
   * buff in two cradle slots, the same dish buff twice, one inventory item in two places). Null: no key.
   */
  group?: string;
  excl?: (string | null)[];
  /** The key of the current build's item (gene value -1). */
  currentExcl?: string | null;
  /** The option that is "nothing" (an empty cradle slot): the greedy fill starts from it. */
  empty?: number;
  /**
   * Hides: the family per option (a family whose set bonus counts with `familyNeed` hides; 0 = none),
   * and the family of the current build's hide.
   */
  families?: number[];
  currentFamily?: number;
  familyNeed?: number;
  /** Armor: the set (suit id, 0 = none) of every option. */
  sets?: number[];
  /** Armor: the set of the current build's part (0 = none or empty). */
  currentSet?: number;
  /** Armor: Key Gear per option (the game lets you wear one piece, KEY_GEAR_LIMIT). */
  keys?: boolean[];
  /** Armor: the current build's part is Key Gear. */
  currentKey?: boolean;
  /** The slot is pinned (its one option is the build's item): never a wildcard. */
  pinned?: boolean;
  /** Armor: the option that is the current build's part itself (same part, tier, star and hide); missing: none. */
  currentOption?: number;
}

/**
 * The genes of a search. A genome holds one option index per gene; -1 = the item of the current
 * build (the start of the search, and the "keep" of the explanation; never a move of the search).
 */
export interface OptSpace {
  genes: OptGene[];
  /** The start: -1 where the current item may stay (best items), else an option. */
  start: number[];
}

export type Genome = number[];

/**
 * A gene value for an empty place (no mod, no part, no hide, override, calibration, dish or drink).
 * The search never sets it; only the wildcard check (findWildcards) rates it.
 */
export const EMPTY_GENE = -2;

export const genomeKey = (g: Genome): string => g.join(",");

/**
 * The key of a genome for the ratings of a space: the slots that are filled from "nothing" (the
 * cradle, `OptGene.empty`) are a set, so a permutation of the same overrides is the same build (one
 * key, one rating); an empty place (EMPTY_GENE) there is the gene's empty option.
 */
export function ratingKey(space: OptSpace): (g: Genome) => string {
  const fillIdx = space.genes.map((g, i) => (g.empty !== undefined ? i : -1)).filter((i) => i >= 0);
  if (fillIdx.length < 2) return genomeKey;
  return (g: Genome): string =>
    `${g.map((v, i) => (fillIdx.includes(i) ? "*" : v)).join(",")}|${fillIdx
      .map((i) => {
        const gene = space.genes[i];
        const v = g[i] === EMPTY_GENE ? gene.empty! : g[i];
        return v === -1 ? `c${i}` : `o${gene.excl?.[v] ?? v}`;
      })
      .sort()
      .join(",")}`;
}

export interface OptScorer {
  /** Scores (higher is better) of the genomes at a level, in the order of the list. */
  score(list: Genome[], level: OptLevel): Promise<number[]>;
}

/** A copy of a genome with option `o` in gene `i`. */
const withGene = (g: Genome, i: number, o: number): Genome => {
  const out = [...g];
  out[i] = o;
  return out;
};

/** The set of a gene's value (-1: the current build's part; EMPTY_GENE: none). */
const setOf = (gene: OptGene, o: number): number =>
  (o === -1 ? gene.currentSet : o >= 0 ? gene.sets?.[o] : 0) ?? 0;

/** Pieces of a set in a genome. */
export function setPieces(space: OptSpace, g: Genome, set: number): number {
  let n = 0;
  space.genes.forEach((gene, i) => {
    if (gene.kind !== "armor") return;
    if (setOf(gene, g[i]) === set) n++;
  });
  return n;
}

/** The option of a gene is Key Gear (-1: the current build's part). */
const isKey = (gene: OptGene, o: number): boolean => (o === -1 ? !!gene.currentKey : o >= 0 && !!gene.keys?.[o]);

/** Key Gear in a genome. */
export const keyCount = (space: OptSpace, g: Genome): number =>
  space.genes.reduce((n, gene, i) => n + (gene.kind === "armor" && isKey(gene, g[i]) ? 1 : 0), 0);

/**
 * The genome keeps the rules of the game and of the user: at most KEY_GEAR_LIMIT pieces of Key Gear
 * (a hard rule of the game) and the set rule (or there is none).
 */
export const meetsSetRule = (space: OptSpace, g: Genome, rule: OptSettings["setMin"]): boolean =>
  keyCount(space, g) <= KEY_GEAR_LIMIT && (!rule || setPieces(space, g, rule.set) >= rule.pieces);

/** The exclusion key of a gene's value (-1: the current build's item). */
const exclOf = (gene: OptGene, o: number): string | null =>
  (o === -1 ? gene.currentExcl : o >= 0 ? gene.excl?.[o] : null) ?? null;

/** No group holds one exclusion key twice (see OptGene.group). */
export function exclusionsOk(space: OptSpace, g: Genome): boolean {
  let seen: Map<string, Set<string>> | null = null;
  for (let i = 0; i < space.genes.length; i++) {
    const gene = space.genes[i];
    if (!gene.group) continue;
    const k = exclOf(gene, g[i]);
    if (k === null) continue;
    seen ??= new Map();
    let s = seen.get(gene.group);
    if (!s) seen.set(gene.group, (s = new Set()));
    if (s.has(k)) return false;
    s.add(k);
  }
  return true;
}

/** The genome keeps every rule: Key Gear, the set rule and the exclusions. */
export const validGenome = (space: OptSpace, g: Genome, rule: OptSettings["setMin"]): boolean =>
  meetsSetRule(space, g, rule) && exclusionsOk(space, g);

/** The hide family of a gene's value (0: none or no hide gene). */
const familyOf = (gene: OptGene, o: number): number =>
  (o === -1 ? gene.currentFamily : o >= 0 ? gene.families?.[o] : 0) ?? 0;

/** Hides of a family in a genome. */
export const familyPieces = (space: OptSpace, g: Genome, family: number): number =>
  space.genes.reduce((n, gene, i) => n + (gene.families && familyOf(gene, g[i]) === family ? 1 : 0), 0);

/**
 * The genome with one piece of Key Gear: the one of gene `keep` (if it is Key Gear), else the first;
 * the others get an option without Key Gear (of the set with the most pieces, else the first). Null
 * when a slot with Key Gear has no other option (a pinned part).
 */
export function fixKeyGear(space: OptSpace, g: Genome, keep = -1): Genome | null {
  if (keyCount(space, g) <= KEY_GEAR_LIMIT) return g;
  const out = [...g];
  const keyGenes = space.genes.map((gene, i) => (gene.kind === "armor" && isKey(gene, out[i]) ? i : -1)).filter((i) => i >= 0);
  const kept = keyGenes.includes(keep) ? [keep] : keyGenes.slice(0, KEY_GEAR_LIMIT);
  // the set with the most pieces among the other slots: a replacement keeps its bonus
  const pieces = new Map<number, number>();
  space.genes.forEach((gene, i) => {
    if (gene.kind !== "armor") return;
    const set = setOf(gene, out[i]);
    if (set) pieces.set(set, (pieces.get(set) ?? 0) + 1);
  });
  const top = [...pieces].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 0;
  for (const i of keyGenes) {
    if (kept.includes(i)) continue;
    const gene = space.genes[i];
    let o = top ? (gene.sets ?? []).findIndex((s, k) => s === top && !isKey(gene, k)) : -1;
    if (o < 0) o = Array.from({ length: gene.size }, (_, k) => k).find((k) => !isKey(gene, k)) ?? -1;
    if (o < 0) return null;
    out[i] = o;
  }
  return out;
}

/**
 * The genome with one piece of Key Gear (fixKeyGear) and the parts of `set` in more slots until the
 * rule holds (in gene order, the first option of the set), or null when the set has too few parts in
 * the free slots.
 */
export function enforceSetRule(space: OptSpace, g0: Genome, rule: OptSettings["setMin"]): Genome | null {
  const g = fixKeyGear(space, g0);
  if (!g) return null;
  if (meetsSetRule(space, g, rule)) return g;
  const out = [...g];
  for (let i = 0; i < space.genes.length && !meetsSetRule(space, out, rule); i++) {
    const gene = space.genes[i];
    const cur = setOf(gene, out[i]);
    if (gene.kind !== "armor" || cur === rule!.set) continue;
    const o = gene.sets?.indexOf(rule!.set) ?? -1;
    if (o >= 0) out[i] = o;
  }
  return meetsSetRule(space, out, rule) ? out : null;
}

// ---------------------------------------------------------------- rank check

/** Spearman rank correlation of two lists (ties get their mean rank); 1 for fewer than 3 values. */
export function spearman(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  if (n < 3) return 1;
  const ranks = (x: number[]) => {
    const idx = x.slice(0, n).map((v, i) => [v, i] as const);
    idx.sort((p, q) => p[0] - q[0]);
    const r = new Array<number>(n);
    for (let i = 0; i < n; ) {
      let j = i;
      while (j + 1 < n && idx[j + 1][0] === idx[i][0]) j++;
      for (let k = i; k <= j; k++) r[idx[k][1]] = (i + j) / 2;
      i = j + 1;
    }
    return r;
  };
  const ra = ranks(a);
  const rb = ranks(b);
  const mean = (n - 1) / 2;
  let sab = 0;
  let saa = 0;
  let sbb = 0;
  for (let i = 0; i < n; i++) {
    sab += (ra[i] - mean) * (rb[i] - mean);
    saa += (ra[i] - mean) ** 2;
    sbb += (rb[i] - mean) ** 2;
  }
  return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : 1;
}

/**
 * Random genomes near the start (1 to `maxChanged` genes changed), from a seeded generator: the sample of the
 * rank check. Builds that break the set rule are repaired or left out.
 */
export function sampleGenomes(
  space: OptSpace,
  n: number,
  rule: OptSettings["setMin"],
  seed = 7,
  maxChanged = 4,
): Genome[] {
  const rnd = seededRandom(seed);
  const free = space.genes.map((g, i) => (g.size > 1 ? i : -1)).filter((i) => i >= 0);
  const out: Genome[] = [];
  const seen = new Set<string>();
  for (let tries = 0; out.length < n && tries < n * 20 && free.length; tries++) {
    const g = [...space.start];
    const m = 1 + Math.floor(rnd() * Math.min(maxChanged, free.length));
    for (let k = 0; k < m; k++) {
      const i = free[Math.floor(rnd() * free.length)];
      g[i] = Math.floor(rnd() * space.genes[i].size);
    }
    const f = enforceSetRule(space, g, rule);
    if (!f || !exclusionsOk(space, f) || seen.has(genomeKey(f))) continue;
    seen.add(genomeKey(f));
    out.push(f);
  }
  return out;
}

/** The rank check: how well the cheap levels order a sample like the simulation. */
export interface RankCheck {
  samples: number;
  /** Spearman's rho against the level "sim": mean and minimum over the genes (null: not measured). */
  fast: number;
  fastMin: number;
  short: number | null;
  shortMin: number | null;
  /** The level the search uses. */
  chosen: OptLevel;
  /** The same per kind of gene (the axes): genes measured, mean and lowest rho. */
  byKind: Partial<Record<OptGeneKind, RankOfKind>>;
  ms: number;
}

export interface RankOfKind {
  genes: number;
  fast: number;
  fastMin: number;
  short: number | null;
  shortMin: number | null;
}

/** Mean rho (over the genes) a cheap level needs to replace the simulation in the search. */
export const RANK_THRESHOLD = 0.95;
/** The lowest rho of a gene that a cheap level may have. */
export const RANK_MIN = 0.8;

// ---------------------------------------------------------------- search

export interface SearchProgress {
  phase: "check" | "seeds" | "search" | "final" | "polish" | "wildcards";
  /** Builds rated so far (all levels). */
  evaluated: number;
  /** Restart (1-based) of the local search, and their number. */
  restart: number;
  restarts: number;
  /** Best score so far at the coarse level (search) or the final level (final, polish). */
  best: number;
  elapsedMs: number;
}

export interface SearchOptions {
  /** The level of the search (see RankCheck); default "fast". */
  coarse?: OptLevel;
  /** Start points of the local search (default 4). */
  restarts?: number;
  /** Builds of the coarse search rated at the final level (default 30). */
  finalists?: number;
  /** Builds in the result (default 5). */
  top?: number;
  setMin?: OptSettings["setMin"];
  /** Time limit (ms of `now`): the search stops there and rates what it has. */
  deadline?: number;
  now?: () => number;
  /** The user stopped the search: rate the best builds so far and end. */
  stop?: () => boolean;
  onProgress?: (p: SearchProgress) => void;
  /** Full passes of the local search per start (default 6; candidate passes in between do not count). */
  passes?: number;
  /** Options per gene in the candidate passes (default CANDIDATES). */
  candidates?: number;
  /** Polish the best build with the final level (default true). */
  polish?: boolean;
  /** Spaces up to this many builds are rated completely at the final level (default BRUTE_FORCE_LIMIT). */
  bruteForce?: number;
}

export interface RankedGenome {
  genome: Genome;
  /** Score at the coarse level (NaN: not rated there). */
  coarse: number;
  final: number;
  /** Other builds with the same score (e.g. the same set pieces in other slots). */
  variants: number;
}

export interface SearchResult {
  ranked: RankedGenome[];
  /** Ratings by level. */
  evaluated: Record<OptLevel, number>;
  /** "done": the search ended by itself; "time": the time limit; "stop": the user. */
  ended: "done" | "time" | "stop";
  /** Rank correlation of the coarse level with the final level over the finalists. */
  finalRho: number | null;
  elapsedMs: number;
}

class StopSearch extends Error {}

/** Sets of the pair moves (the best ones as a whole set in the starts). */
export const PAIR_SETS = 8;

/** Options per gene in the candidate passes of the local search (its best ones in the last full scan). */
export const CANDIDATES = 12;
/** Share of the time limit for the coarse search (the rest: the finalists at the final level, the polish). */
export const COARSE_SHARE = 0.8;
/** Candidate passes in a row before a full pass. */
export const CANDIDATE_PASSES = 4;

/**
 * The search (see docs/research.md "Build optimizer"):
 *  1. starts: the start genome, every set in all its slots, the best 4+2 and 3+3 pairs of sets;
 *  2. local search from the best starts: one gene at a time (every option), then pairs of armor
 *     slots into one set, until nothing improves;
 *  3. the best builds of all that the search rated, at the final level;
 *  4. polish: the best build, each gene with its best options of the coarse level, at the final level.
 */
export async function searchBuilds(space: OptSpace, scorer: OptScorer, opts: SearchOptions = {}): Promise<SearchResult> {
  const now = opts.now ?? (() => (typeof performance !== "undefined" ? performance.now() : Date.now()));
  const t0 = now();
  const coarse = opts.coarse ?? "fast";
  const restarts = Math.max(1, opts.restarts ?? 4);
  const rule = opts.setMin ?? null;
  const evaluated: Record<OptLevel, number> = { fast: 0, short: 0, sim: 0, final: 0 };
  let ended: SearchResult["ended"] = "done";
  // the cradle slots are a set: a permutation of the same overrides is the same build (one rating)
  const memoKey = ratingKey(space);
  const memo = new Map<string, { genome: Genome; v: number }>();
  /** Higher score first; of equal ones the build with the fewest changes from the start, then the key. */
  const changes = (g: Genome) => g.reduce((n, v, i) => n + (v !== space.start[i] ? 1 : 0), 0);
  const byRank = (a: { genome: Genome; v: number }, b: { genome: Genome; v: number }) =>
    b.v - a.v ||
    changes(a.genome) - changes(b.genome) ||
    (genomeKey(a.genome) < genomeKey(b.genome) ? -1 : genomeKey(a.genome) > genomeKey(b.genome) ? 1 : 0);
  /** Builds of the same coarse score as a finalist (by its key): its variants. */
  const dups = new Map<string, number>();
  const finals = new Map<string, { genome: Genome; v: number }>();
  let phase: SearchProgress["phase"] = "seeds";
  let restart = 0;
  let best = -Infinity;
  const total = () => evaluated.fast + evaluated.short + evaluated.sim + evaluated.final;
  const report = () =>
    opts.onProgress?.({ phase, evaluated: total(), restart, restarts, best, elapsedMs: now() - t0 });
  // the coarse search ends at COARSE_SHARE of the time limit: the rest is for the finalists
  let limit =
    opts.deadline !== undefined ? t0 + (opts.deadline - t0) * COARSE_SHARE : undefined;
  const out = () => {
    if (opts.stop?.()) {
      ended = "stop";
      return true;
    }
    if (limit !== undefined && now() > limit) {
      ended = "time";
      return true;
    }
    return false;
  };

  /** Coarse scores of genomes (memo); throws StopSearch when the time is up. */
  const rate = async (list: Genome[]): Promise<number[]> => {
    const todo: Genome[] = [];
    const keys = new Set<string>();
    for (const g of list) {
      const k = memoKey(g);
      if (!memo.has(k) && !keys.has(k)) {
        keys.add(k);
        todo.push(g);
      }
    }
    if (todo.length) {
      if (out()) throw new StopSearch();
      const v = await scorer.score(todo, coarse);
      evaluated[coarse] += todo.length;
      todo.forEach((g, i) => memo.set(memoKey(g), { genome: g, v: v[i] }));
      for (const x of v) if (x > best) best = x;
      report();
    }
    return list.map((g) => memo.get(memoKey(g))!.v);
  };
  const rateFinal = async (list: Genome[]): Promise<number[]> => {
    const todo = list.filter((g, i) => !finals.has(memoKey(g)) && list.findIndex((h) => memoKey(h) === memoKey(g)) === i);
    if (todo.length) {
      const v = await scorer.score(todo, "final");
      evaluated.final += todo.length;
      todo.forEach((g, i) => finals.set(memoKey(g), { genome: g, v: v[i] }));
      report();
    }
    return list.map((g) => finals.get(memoKey(g))!.v);
  };
  const better = (v: number, ref: number) => v > ref + Math.abs(ref) * 1e-9;

  const armorGenes = space.genes.map((g, i) => (g.kind === "armor" && g.size > 1 ? i : -1)).filter((i) => i >= 0);
  const optionOf = (i: number, set: number) => space.genes[i].sets?.indexOf(set) ?? -1;
  const sets = [...new Set(armorGenes.flatMap((i) => space.genes[i].sets ?? []))].filter((s) => s > 0).sort((a, b) => a - b);

  // hide families: moves of `familyNeed` hides into one family (phase 2)
  const hideGenes = space.genes.map((g, i) => (g.families && g.size > 1 ? i : -1)).filter((i) => i >= 0);
  const families = [...new Set(hideGenes.flatMap((i) => space.genes[i].families ?? []))]
    .filter((f) => f > 0)
    .sort((a, b) => a - b);
  const familyOption = (i: number, f: number) => space.genes[i].families?.indexOf(f) ?? -1;
  /** Genomes with `need` hides of a family more (every subset of the slots that have one; the first option of the family). */
  const familyMoves = (cur: Genome): Genome[] => {
    const list: Genome[] = [];
    const keys = new Set<string>();
    for (const f of families) {
      const have = hideGenes.filter((i) => familyOption(i, f) >= 0);
      const need = Math.max(1, ...have.map((i) => space.genes[i].familyNeed ?? 4));
      if (have.length < need) continue;
      for (const sub of subsets(have, need)) {
        if (sub.every((i) => familyOf(space.genes[i], cur[i]) === f)) continue;
        const g = [...cur];
        for (const i of sub) if (familyOf(space.genes[i], g[i]) !== f) g[i] = familyOption(i, f);
        const k = memoKey(g);
        if (!keys.has(k)) {
          keys.add(k);
          list.push(g);
        }
      }
    }
    return list;
  };
  // genes that are filled greedily from "nothing" (the cradle slots: 8 of a list, the order does not count)
  const fillGenes = space.genes.map((g, i) => (g.empty !== undefined && g.size > 1 ? i : -1)).filter((i) => i >= 0);
  /** Greedy: the fill genes emptied, then one after the other its best option (the local search swaps later). */
  const greedyFill = async (base: Genome): Promise<Genome> => {
    let cur = [...base];
    for (const i of fillGenes) cur[i] = space.genes[i].empty!;
    if (!validGenome(space, cur, rule)) return base;
    let curV = (await rate([cur]))[0];
    for (const i of fillGenes) {
      const cands: Genome[] = [];
      for (let o = 0; o < space.genes[i].size; o++) {
        if (o === cur[i]) continue;
        const g = withGene(cur, i, o);
        if (validGenome(space, g, rule)) cands.push(g);
      }
      if (!cands.length) continue;
      const v = await rate(cands);
      let bi = -1;
      for (let k = 0; k < v.length; k++) if (better(v[k], bi < 0 ? curV : v[bi])) bi = k;
      if (bi >= 0 && better(v[bi], curV)) {
        cur = cands[bi];
        curV = v[bi];
      }
    }
    return cur;
  };

  const start = enforceSetRule(space, [...space.start], rule);
  if (!start) throw new Error("set-rule");
  if (!exclusionsOk(space, start)) throw new Error("exclusions");
  let pairSets = sets;

  // a small space (pins, a small inventory): every build at the final level, the exact optimum
  const every = allGenomes(space, opts.bruteForce ?? BRUTE_FORCE_LIMIT);
  if (every) {
    phase = "final";
    limit = opts.deadline;
    const ok = every.filter((g) => validGenome(space, g, rule));
    if (!ok.some((g) => memoKey(g) === memoKey(start))) ok.push(start);
    for (let i = 0; i < ok.length; i += 64) {
      if (i > 0 && out()) break;
      await rateFinal(ok.slice(i, i + 64));
    }
    return finish(null);
  }
  try {
    // ---- 1. starts
    phase = "seeds";
    const single = sets.map((s) => {
      const g = [...start];
      for (const i of armorGenes) {
        const o = optionOf(i, s);
        if (o >= 0) g[i] = o;
      }
      return g;
    });
    const singleOk = single.map((g) => enforceSetRule(space, g, rule));
    const sv = await rate([start, ...singleOk.filter((g): g is Genome => !!g)]);
    const bySet = sets
      .map((s, k) => ({ s, v: singleOk[k] ? sv[1 + singleOk.slice(0, k).filter(Boolean).length] : -Infinity }))
      .sort((a, b) => b.v - a.v || a.s - b.s)
      .map((x) => x.s);
    const ranked = bySet.slice(0, 6);
    // the pair moves of the local search: the best sets and the set of the rule
    pairSets = [...new Set([...bySet.slice(0, PAIR_SETS), ...(rule ? [rule.set] : [])])].filter((x) => sets.includes(x));
    const pairs: Genome[] = [];
    for (const a of ranked)
      for (const b of ranked) {
        if (a === b) continue;
        for (const k of [4, 3]) {
          const g = [...start];
          // slots that only `a` has first, then the shared ones, up to k pieces of `a`; `b` fills the rest
          const onlyA = armorGenes.filter((i) => optionOf(i, a) >= 0 && optionOf(i, b) < 0);
          const both = armorGenes.filter((i) => optionOf(i, a) >= 0 && optionOf(i, b) >= 0);
          const forA = [...onlyA, ...both].slice(0, k);
          for (const i of forA) g[i] = optionOf(i, a);
          for (const i of armorGenes) if (!forA.includes(i) && optionOf(i, b) >= 0) g[i] = optionOf(i, b);
          const f = enforceSetRule(space, g, rule);
          if (f) pairs.push(f);
        }
      }
    await rate(pairs);
    // every hide family in all slots that have one
    const familySeeds = families
      .map((f) => {
        const g = [...start];
        for (const i of hideGenes) if (familyOption(i, f) >= 0) g[i] = familyOption(i, f);
        return g;
      })
      .filter((g) => validGenome(space, g, rule));
    await rate(familySeeds);
    const seeds = [start, ...singleOk.filter((g): g is Genome => !!g), ...pairs, ...familySeeds];
    const byScore = (x: Genome, y: Genome) => memo.get(memoKey(y))!.v - memo.get(memoKey(x))!.v;
    // the cradle: greedy from the best seed (it starts the local search, which swaps)
    if (fillGenes.length) {
      const g = await greedyFill([...seeds].sort(byScore)[0]);
      seeds.splice(1, 0, g);
    }
    const starts: Genome[] = [start];
    const sigs = new Set([memoKey(start)]);
    const ordered = [...seeds].sort(byScore);
    // the greedy fill is a start of its own (unless it is the start)
    if (fillGenes.length) ordered.unshift(seeds[1]);
    for (const g of ordered) {
      if (starts.length >= restarts) break;
      if (!sigs.has(memoKey(g))) {
        sigs.add(memoKey(g));
        starts.push(g);
      }
    }

    // ---- 2. local search from each start
    phase = "search";
    const passes = Math.max(1, opts.passes ?? 6);
    const keep = Math.max(1, opts.candidates ?? CANDIDATES);
    for (restart = 1; restart <= starts.length; restart++) {
      let cur = starts[restart - 1];
      let curV = (await rate([cur]))[0];
      // candidate lists: the best options of each gene in its last full scan (null: all options;
      // empty: every option scored the same). A pass over the candidates is cheap; when it finds
      // nothing, a full pass checks the whole neighbourhood again.
      const cand: (number[] | null)[] = space.genes.map(() => null);
      let full = true;
      let fullPasses = 0;
      let candRun = 0;
      for (;;) {
        if (full) fullPasses++;
        let improved = false;
        for (let i = 0; i < space.genes.length; i++) {
          const gene = space.genes[i];
          if (gene.size <= 1 && cur[i] >= 0) continue;
          const list = full || !cand[i] ? null : cand[i]!;
          if (list && !list.length) continue;
          const cands: Genome[] = [];
          const opt: number[] = [];
          for (const o of list ?? Array.from({ length: gene.size }, (_, k) => k)) {
            if (o === cur[i]) continue;
            const g = fixKeyGear(space, withGene(cur, i, o), i);
            if (g && validGenome(space, g, rule)) {
              cands.push(g);
              opt.push(o);
            }
          }
          if (!cands.length) continue;
          const v = await rate(cands);
          if (!list) {
            const flat = v.every((x) => !better(x, curV) && !better(curV, x));
            cand[i] = flat
              ? []
              : opt
                  .map((o, k) => ({ o, v: v[k] }))
                  .sort((x, y) => y.v - x.v || x.o - y.o)
                  .slice(0, keep)
                  .map((x) => x.o);
          }
          let bi = -1;
          for (let k = 0; k < v.length; k++) if (better(v[k], bi < 0 ? curV : v[bi])) bi = k;
          if (bi >= 0 && better(v[bi], curV)) {
            cur = cands[bi];
            curV = v[bi];
            improved = true;
          }
        }
        // pairs of armor slots into one set
        const cands: Genome[] = [];
        for (const s of pairSets)
          for (let x = 0; x < armorGenes.length; x++)
            for (let y = x + 1; y < armorGenes.length; y++) {
              const i = armorGenes[x];
              const j = armorGenes[y];
              const oi = optionOf(i, s);
              const oj = optionOf(j, s);
              if (oi < 0 || oj < 0 || (cur[i] === oi && cur[j] === oj)) continue;
              const g = [...cur];
              g[i] = oi;
              g[j] = oj;
              if (validGenome(space, g, rule)) cands.push(g);
            }
        // hide families: `familyNeed` hides of one family (a single hide gives no set bonus)
        cands.push(...familyMoves(cur).filter((g) => validGenome(space, g, rule)));
        if (cands.length) {
          const v = await rate(cands);
          let bi = -1;
          for (let k = 0; k < v.length; k++) if (better(v[k], bi < 0 ? curV : v[bi])) bi = k;
          if (bi >= 0 && better(v[bi], curV)) {
            cur = cands[bi];
            curV = v[bi];
            improved = true;
          }
        }
        if (full) {
          // a full pass without a better build: a local optimum (or the limit of full passes)
          if (!improved || fullPasses >= passes) break;
          full = false;
          candRun = 0;
        } else if (!improved || ++candRun >= CANDIDATE_PASSES) full = true;
      }
    }
  } catch (e) {
    if (!(e instanceof StopSearch)) throw e;
  }

  // ---- 3. finalists at the final level
  phase = "final";
  const all = [...memo.values()].sort(byRank);
  const nFinal = (ended as SearchResult["ended"]) !== "stop" ? Math.max(1, opts.finalists ?? 30) : Math.max(opts.top ?? 5, 8);
  // builds with the same coarse score differ in parts that do not count (a hide, a mod of a weapon
  // that is not used …): one of them, the one closest to the start, is a finalist, the others its variants
  const finalists: Genome[] = [];
  let last: { v: number; key: string } | null = null;
  for (const x of all) {
    if (last && Math.abs(x.v - last.v) <= Math.abs(last.v) * 1e-9) {
      dups.set(last.key, (dups.get(last.key) ?? 0) + 1);
      continue;
    }
    if (finalists.length >= nFinal) break;
    finalists.push(x.genome);
    last = { v: x.v, key: memoKey(x.genome) };
  }
  if (!finalists.some((g) => memoKey(g) === memoKey(start))) finalists.push(start);
  const fv = await rateFinal(finalists);
  const finalRho =
    finalists.length >= 3 ? spearman(finalists.map((g) => memo.get(memoKey(g))?.v ?? NaN), fv) : null;
  best = Math.max(...fv);

  // ---- 4. polish: the best build, gene by gene, the best coarse options at the final level
  if (opts.polish !== false && ended === "done") {
    phase = "polish";
    limit = opts.deadline;
    let cur = [...finals.values()].sort((a, b) => b.v - a.v)[0].genome;
    let curV = finals.get(memoKey(cur))!.v;
    try {
      for (let pass = 0; pass < 2; pass++) {
        let improved = false;
        for (let i = 0; i < space.genes.length; i++) {
          const gene = space.genes[i];
          if (gene.size <= 1) continue;
          const cands: Genome[] = [];
          for (let o = 0; o < gene.size; o++) {
            if (o === cur[i]) continue;
            const g = fixKeyGear(space, withGene(cur, i, o), i);
            if (g && validGenome(space, g, rule)) cands.push(g);
          }
          if (!cands.length) continue;
          const v = await rate(cands);
          const top = cands
            .map((g, k) => ({ g, v: v[k], k }))
            .sort((a, b) => b.v - a.v || a.k - b.k)
            .slice(0, 3)
            .map((x) => x.g);
          if (out()) throw new StopSearch();
          const tv = await rateFinal(top);
          let bi = -1;
          for (let k = 0; k < tv.length; k++) if (better(tv[k], bi < 0 ? curV : tv[bi])) bi = k;
          if (bi >= 0 && better(tv[bi], curV)) {
            cur = top[bi];
            curV = tv[bi];
            best = curV;
            improved = true;
          }
        }
        if (!improved) break;
      }
    } catch (e) {
      if (!(e instanceof StopSearch)) throw e;
    }
  }

  return finish(finalRho);

  function finish(rho: number | null): SearchResult {
    // builds with the same score are variants of one result (the same set pieces in other slots …)
    const rankedList: RankedGenome[] = [];
    for (const x of [...finals.values()].sort(byRank)) {
      const more = 1 + (dups.get(memoKey(x.genome)) ?? 0);
      const same = rankedList.find((r) => Math.abs(r.final - x.v) <= Math.abs(x.v) * 1e-9);
      if (same) {
        same.variants += more;
        continue;
      }
      if (rankedList.length >= Math.max(1, opts.top ?? 5)) continue;
      rankedList.push({
        genome: x.genome,
        final: x.v,
        coarse: memo.get(memoKey(x.genome))?.v ?? NaN,
        variants: more - 1,
      });
    }
    return { ranked: rankedList, evaluated, ended, finalRho: rho, elapsedMs: now() - t0 };
  }
}

/** Every subset of `k` elements of a list (in order). */
export function subsets<T>(list: T[], k: number): T[][] {
  const out: T[][] = [];
  const walk = (from: number, cur: T[]) => {
    if (cur.length === k) return void out.push(cur);
    for (let i = from; i <= list.length - (k - cur.length); i++) walk(i + 1, [...cur, list[i]]);
  };
  if (k >= 0 && k <= list.length) walk(0, []);
  return out;
}

/** Spaces with at most this many builds are rated completely at the final level. */
export const BRUTE_FORCE_LIMIT = 256;

/** Every genome of a space, or null when there are more than `limit`. */
export function allGenomes(space: OptSpace, limit: number): Genome[] | null {
  let n = 1;
  for (const g of space.genes) {
    n *= Math.max(1, g.size);
    if (n > limit) return null;
  }
  const out: Genome[] = [];
  const walk = (i: number, cur: Genome) => {
    if (i === space.genes.length) return void out.push(cur);
    for (let o = 0; o < Math.max(1, space.genes[i].size); o++) walk(i + 1, [...cur, o]);
  };
  walk(0, []);
  return out;
}

/**
 * The rank check (see docs/research.md, "Build optimizer"): a quick greedy pass of the average model
 * (one pass over the genes) gives a good build; then, per gene, up to `perGene` of its options in
 * that build (a seeded sample) are rated at "fast", "short" (sustained only) and "sim". The local
 * search picks per gene the best option, so what counts is how well a level orders the options of
 * one slot: Spearman's rho per gene, and its mean and minimum over the genes. A level replaces "sim"
 * in the search when the mean reaches RANK_THRESHOLD and no gene is below RANK_MIN; the search uses
 * the cheapest such level, else "sim" itself.
 */
export async function rankCheck(
  space: OptSpace,
  scorer: OptScorer,
  opts: { mode: OptMode; perGene?: number; setMin?: OptSettings["setMin"]; now?: () => number },
): Promise<RankCheck> {
  const now = opts.now ?? (() => (typeof performance !== "undefined" ? performance.now() : Date.now()));
  const t0 = now();
  const per = opts.perGene ?? 16;
  const rule = opts.setMin ?? null;
  // a greedy pass of the average model
  let greedy = enforceSetRule(space, [...space.start], rule) ?? [...space.start];
  let gv = (await scorer.score([greedy], "fast"))[0];
  const neighbours = (base: Genome, i: number) => {
    const out: Genome[] = [];
    for (let o = 0; o < space.genes[i].size; o++) {
      const g = fixKeyGear(space, withGene(base, i, o), i);
      if (g && validGenome(space, g, rule)) out.push(g);
    }
    return out;
  };
  for (let i = 0; i < space.genes.length; i++) {
    const cands = neighbours(greedy, i);
    if (!cands.length) continue;
    const v = await scorer.score(cands, "fast");
    v.forEach((x, k) => {
      if (x > gv + Math.abs(gv) * 1e-9) {
        gv = x;
        greedy = cands[k];
      }
    });
  }
  // per gene: a sample of its options in the greedy build
  const rnd = seededRandom(7);
  const groups: Genome[][] = [];
  const kinds: OptGeneKind[] = [];
  for (let i = 0; i < space.genes.length; i++) {
    const all = neighbours(greedy, i);
    if (all.length < 3) continue;
    const pick = [...all];
    for (let k = pick.length - 1; k > 0; k--) {
      const j = Math.floor(rnd() * (k + 1));
      [pick[k], pick[j]] = [pick[j], pick[k]];
    }
    groups.push(pick.slice(0, per));
    kinds.push(space.genes[i].kind);
  }
  const sample = groups.flat();
  // nothing to compare (a small space): the simulation itself
  if (!sample.length)
    return { samples: 0, fast: 1, fastMin: 1, short: null, shortMin: null, chosen: "sim", byKind: {}, ms: now() - t0 };
  type Rho = { mean: number; min: number; kinds: Partial<Record<OptGeneKind, number[]>> };
  const rhoOf = (a: number[], b: number[]): Rho => {
    const list: number[] = [];
    const byKind: Rho["kinds"] = {};
    let at = 0;
    groups.forEach((grp, gi) => {
      const x = a.slice(at, at + grp.length);
      const y = b.slice(at, at + grp.length);
      at += grp.length;
      // a gene whose options the simulation does not tell apart says nothing
      if (new Set(y.map((v) => v.toPrecision(9))).size > 1) {
        const r = spearman(x, y);
        list.push(r);
        (byKind[kinds[gi]] ??= []).push(r);
      }
    });
    return list.length
      ? { mean: list.reduce((p, q) => p + q, 0) / list.length, min: Math.min(...list), kinds: byKind }
      : { mean: 1, min: 1, kinds: byKind };
  };
  const [fast, sim] = await Promise.all([scorer.score(sample, "fast"), scorer.score(sample, "sim")]);
  const rf = rhoOf(fast, sim);
  const ok = (r: { mean: number; min: number }) => r.mean >= RANK_THRESHOLD && r.min >= RANK_MIN;
  let rs: Rho | null = null;
  let chosen: OptLevel = ok(rf) ? "fast" : "sim";
  if (chosen !== "fast" && opts.mode === "sustained") {
    const short = await scorer.score(sample, "short");
    rs = rhoOf(short, sim);
    if (ok(rs)) chosen = "short";
  }
  const mean = (x: number[]) => x.reduce((p, q) => p + q, 0) / x.length;
  const byKind: RankCheck["byKind"] = {};
  for (const k of Object.keys(rf.kinds) as OptGeneKind[]) {
    const f = rf.kinds[k]!;
    const sh = rs?.kinds[k];
    byKind[k] = {
      genes: f.length,
      fast: mean(f),
      fastMin: Math.min(...f),
      short: sh?.length ? mean(sh) : null,
      shortMin: sh?.length ? Math.min(...sh) : null,
    };
  }
  return {
    samples: sample.length,
    fast: rf.mean,
    fastMin: rf.min,
    short: rs?.mean ?? null,
    shortMin: rs?.min ?? null,
    chosen,
    byKind,
    ms: now() - t0,
  };
}

// ---------------------------------------------------------------- wildcards

/**
 * Largest difference (a fraction of the result's score) that counts as "no difference" in the
 * wildcard check. The check rates at the final level (the full simulation with expected values,
 * reproducible), where an option without effect gives the same score to the last digit; 0.1 % lets
 * through what no player can see (a rounding of a stack, an HP bonus that moves a threshold by a
 * hair) and is far below the precision of the model (its assumptions).
 */
export const WILDCARD_TOLERANCE = 0.001;

/** A place of a result where the choice makes no difference. */
export interface WildcardGene {
  /** Index of the gene. */
  gene: number;
  /** "free": any item or none; "set": any part of the set `set` (the set counts, the part's own effects do not). */
  kind: "free" | "set";
  set?: number;
  /**
   * The gene's value in the build to take over: -1 keeps the current build's item, EMPTY_GENE is a
   * placeholder (an empty place), an option is the result's part (a set piece that the build needs).
   */
  value: number;
  /** Largest difference of the options to the result's score (fraction). */
  spread: number;
}

export interface WildcardResult {
  wildcards: WildcardGene[];
  /** The genome to take over: the result with the values of the wildcard genes. */
  genome: Genome;
  /** Its score at the final level. */
  score: number;
  /** Builds rated by the check. */
  rated: number;
  /** The check was cut (time limit or stop): no wildcards. */
  cut: boolean;
}

/** Builds per call of the scorer in the wildcard check (the time limit is checked between them). */
const WILDCARD_CHUNK = 96;
/** Builds of the first call, before the time per build is known (WildcardPace). */
const WILDCARD_FIRST_CHUNK = 24;
/** The fewest builds per call near the time limit (about one per worker). */
const WILDCARD_MIN_CHUNK = 6;

/**
 * Share of the time limit after the search: the wildcard check of the results and the ratings that
 * follow it (the share of each changed slot); the search gets the rest.
 */
export const WILDCARD_SHARE = 0.3;

/**
 * The time limits (ms of `now`) of a run that starts at `start` with a limit of `budget` seconds:
 * the search ends at `search`, the wildcard check of its results at `total`, the limit itself.
 */
export function optimizerDeadlines(start: number, budget: number): { search: number; total: number } {
  const ms = budget * 1000;
  return { search: start + ms * (1 - WILDCARD_SHARE), total: start + ms };
}

/**
 * The time per build of the wildcard check so far (shared by the checks of one run): a call of the
 * scorer that would end after the time limit is made smaller, or not started.
 */
export interface WildcardPace {
  ms: number;
  builds: number;
}

/**
 * The wildcards of a result (see docs/research.md, "Build optimizer: wildcards"): per gene (not the
 * pinned ones) at the final level, with the rules of the search (Key Gear, set rule, exclusions;
 * an option that breaks them is no choice):
 *  1. free: the empty place, the current build's item and every option of the gene give the result's
 *     score within `tolerance` (a fraction of it). Then the item there makes no difference: the
 *     current build's item stays (value -1) when it may (the rules), else a placeholder;
 *  2. set (armor): not free, but every other part of the same set in this slot (and the current
 *     build's part, if it is of that set) gives the same score, and there is such another part
 *     (another part, tier or star; `OptGene.currentOption` is the current part itself): only the
 *     set counts. The current part stays when it is of the set, else the result's part.
 * The wildcards together must keep the score too: while the genome with all of them differs by
 * more than the tolerance, the one with the largest own difference (ties: the later gene) leaves.
 * Each step rates the builds of all genes in one list (the workers share it); a permutation of the
 * cradle slots is one build (ratingKey). A stop or the deadline (ms of `now`) cuts the check: then
 * the result has no wildcards. Deterministic: fixed orders, the scores of the final level.
 */
export async function findWildcards(
  space: OptSpace,
  scorer: OptScorer,
  genome: Genome,
  score: number,
  opts: {
    setMin?: OptSettings["setMin"];
    tolerance?: number;
    stop?: () => boolean;
    deadline?: number;
    now?: () => number;
    /** The time per build of the checks before (one object per run); default: this check's own. */
    pace?: WildcardPace;
  } = {},
): Promise<WildcardResult> {
  const rule = opts.setMin ?? null;
  const tol = (opts.tolerance ?? WILDCARD_TOLERANCE) * Math.abs(score);
  const now = opts.now ?? (() => (typeof performance !== "undefined" ? performance.now() : Date.now()));
  const keyOf = ratingKey(space);
  const memo = new Map<string, number>([[keyOf(genome), score]]);
  let rated = 0;
  const pace = opts.pace ?? { ms: 0, builds: 0 };
  const cut = () => !!opts.stop?.() || (opts.deadline !== undefined && now() > opts.deadline);
  const none = (): WildcardResult => ({ wildcards: [], genome: [...genome], score, rated, cut: true });
  class Cut extends Error {}
  /** Rates the builds that have no score yet, in chunks; throws Cut at the time limit. */
  const rate = async (list: Genome[]): Promise<void> => {
    const todo: Genome[] = [];
    const keys = new Set<string>();
    for (const g of list) {
      const k = keyOf(g);
      if (!memo.has(k) && !keys.has(k)) {
        keys.add(k);
        todo.push(g);
      }
    }
    for (let k = 0; k < todo.length; ) {
      if (cut()) throw new Cut();
      let size = pace.builds ? WILDCARD_CHUNK : WILDCARD_FIRST_CHUNK;
      if (opts.deadline !== undefined && pace.builds > 0) {
        // only what ends before the time limit
        const fit = Math.floor((opts.deadline - now()) / (pace.ms / pace.builds));
        if (fit < Math.min(WILDCARD_MIN_CHUNK, todo.length - k)) throw new Cut();
        size = Math.min(size, Math.max(fit, WILDCARD_MIN_CHUNK));
      }
      const part = todo.slice(k, k + size);
      const t = now();
      const v = await scorer.score(part, "final");
      pace.ms += Math.max(0, now() - t);
      pace.builds += part.length;
      rated += part.length;
      k += part.length;
      part.forEach((g, i) => memo.set(keyOf(g), v[i]));
    }
  };
  const dev = (g: Genome) => Math.abs(memo.get(keyOf(g))! - score);
  const within = (g: Genome | null | undefined) => !!g && dev(g) <= tol;
  /** The result with value `o` in gene `i`, or null when it breaks a rule (or is the result). */
  const alt = (i: number, o: number): Genome | null => {
    if (o === genome[i]) return null;
    const g = withGene(genome, i, o);
    return validGenome(space, g, rule) ? g : null;
  };
  const options = (i: number, pick: (o: number) => boolean = () => true): Genome[] => {
    const out: Genome[] = [];
    for (let o = 0; o < space.genes[i].size; o++) {
      const g = pick(o) ? alt(i, o) : null;
      if (g) out.push(g);
    }
    return out;
  };
  const spreadOf = (list: Genome[]) => list.reduce((m, g) => Math.max(m, dev(g)), 0);
  try {
    const genes = space.genes.map((g, i) => (g.pinned ? -1 : i)).filter((i) => i >= 0);
    // 1. every gene: the empty place and the current build's item
    const empty = new Map(genes.map((i) => [i, alt(i, EMPTY_GENE)]));
    const keep = new Map(genes.map((i) => [i, alt(i, -1)]));
    await rate(genes.flatMap((i) => [empty.get(i), keep.get(i)]).filter((g): g is Genome => !!g));
    // the current build's item: the result itself, or it must keep the score when it may stay
    const keepOk = (i: number) => genome[i] === -1 || within(keep.get(i));
    const keepBad = (i: number) => genome[i] !== -1 && !!keep.get(i) && !within(keep.get(i));
    const free = genes.filter((i) => within(empty.get(i)) && !keepBad(i));
    // 2. free: every option of these genes (one list)
    const freeLists = new Map(free.map((i) => [i, options(i)]));
    await rate([...freeLists.values()].flat());
    const found: WildcardGene[] = [];
    const isFree = new Set<number>();
    for (const i of free) {
      const list = freeLists.get(i)!;
      if (!list.every(within)) continue;
      isFree.add(i);
      const kp = keep.get(i);
      found.push({
        gene: i,
        kind: "free",
        value: keepOk(i) ? -1 : EMPTY_GENE,
        spread: Math.max(spreadOf(list), dev(empty.get(i)!), kp ? dev(kp) : 0),
      });
    }
    // 3. armor that is not free: any part of the same set
    const setOf_ = (i: number) => setOf(space.genes[i], genome[i]);
    const setGenes = genes.filter((i) => space.genes[i].kind === "armor" && !isFree.has(i) && setOf_(i) > 0);
    // the item of a value: the current build's part and its own option are one item
    const itemOf = (i: number, v: number) => (v === -1 ? (space.genes[i].currentOption ?? -1) : v);
    const setLists = new Map(
      setGenes.map((i) => {
        const gene = space.genes[i];
        const own = itemOf(i, genome[i]);
        const list = options(i, (o) => gene.sets?.[o] === setOf_(i) && o !== own);
        const kp = keep.get(i);
        // the current part, if it is of the set (and may stay)
        const curOfSet = genome[i] !== -1 && (gene.currentSet ?? 0) === setOf_(i) && !!kp;
        if (curOfSet && itemOf(i, -1) !== own) list.push(kp!);
        return [i, { list, curOfSet }] as const;
      }),
    );
    await rate([...setLists.values()].flatMap((x) => x.list));
    for (const i of setGenes) {
      const { list, curOfSet } = setLists.get(i)!;
      // another part of the set (or another tier or star) must be there: else it is no choice
      if (!list.length || !list.every(within)) continue;
      found.push({
        gene: i,
        kind: "set",
        set: setOf_(i),
        value: curOfSet || genome[i] === -1 ? -1 : genome[i],
        spread: spreadOf(list),
      });
    }
    found.sort((a, b) => a.gene - b.gene);
    // 4. together: the genome to take over must keep the score
    const take = (list: WildcardGene[]) => {
      const g = [...genome];
      for (const w of list) g[w.gene] = w.value;
      return g;
    };
    let list = found;
    for (;;) {
      const g = take(list);
      const ok = validGenome(space, g, rule);
      if (ok) await rate([g]);
      if (ok && within(g)) {
        const base = Math.max(Math.abs(score), 1e-12);
        return {
          wildcards: list.map((w) => ({ ...w, spread: w.spread / base })),
          genome: g,
          score: memo.get(keyOf(g))!,
          rated,
          cut: false,
        };
      }
      if (!list.length) return { ...none(), cut: false };
      // the one with the largest own difference leaves (ties: the later gene)
      let worst = 0;
      for (let k = 1; k < list.length; k++) if (list[k].spread >= list[worst].spread) worst = k;
      list = list.filter((_, k) => k !== worst);
    }
  } catch (e) {
    if (e instanceof Cut) return none();
    throw e;
  }
}

// ---------------------------------------------------------------- a run

export interface OptimizeRun {
  rank: RankCheck;
  search: SearchResult;
  /** The wildcard check of each result of the search (same order). */
  wilds: WildcardResult[];
}

/**
 * A run of the optimizer within its time limit (`budget` seconds from `start`, ms of `now`): the
 * rank check, the search until the share of the search (optimizerDeadlines), then the wildcard
 * check of the results, the best one first, until the limit less the time of the caller's ratings
 * after the run (`followUp`); a result whose check is cut has no wildcards (WildcardResult.cut).
 */
export async function optimize(
  space: OptSpace,
  scorer: OptScorer,
  opts: {
    mode: OptMode;
    setMin?: OptSettings["setMin"];
    budget: number;
    start: number;
    now?: () => number;
    stop?: () => boolean;
    onProgress?: (p: SearchProgress) => void;
    /**
     * Builds that the caller rates at the final level after the run (the share of each changed
     * slot of the results): the wildcard check ends early enough for them.
     */
    followUp?: (search: SearchResult) => number;
  },
): Promise<OptimizeRun> {
  const now = opts.now ?? (() => (typeof performance !== "undefined" ? performance.now() : Date.now()));
  // the time per build at the final level: measured from the search's finalists on, so that the
  // first call of the wildcard check already fits the time that is left
  const pace: WildcardPace = { ms: 0, builds: 0 };
  const timed: OptScorer = {
    score: async (list, level) => {
      if (level !== "final") return scorer.score(list, level);
      const t = now();
      const v = await scorer.score(list, level);
      pace.ms += Math.max(0, now() - t);
      pace.builds += list.length;
      return v;
    },
  };
  const rank = await rankCheck(space, scorer, { mode: opts.mode, setMin: opts.setMin, now });
  const limits = optimizerDeadlines(opts.start, opts.budget);
  let evaluated = 0;
  const search = await searchBuilds(space, timed, {
    coarse: rank.chosen,
    setMin: opts.setMin,
    deadline: limits.search,
    now,
    stop: opts.stop,
    onProgress: (x) => {
      evaluated = x.evaluated + rank.samples * 2;
      opts.onProgress?.({ ...x, evaluated });
    },
  });
  // the ratings after the run, at the pace of the final level so far
  const later = opts.followUp?.(search) ?? 0;
  const perBuild = pace.builds ? pace.ms / pace.builds : 0;
  const wildEnd = limits.total - later * perBuild;
  // each check rates its lists at once (the workers share them); the pace carries over
  const wilds: WildcardResult[] = [];
  for (const [k, x] of search.ranked.entries()) {
    opts.onProgress?.({
      phase: "wildcards",
      evaluated,
      restart: k,
      restarts: search.ranked.length,
      best: search.ranked[0]?.final ?? 0,
      elapsedMs: now() - opts.start,
    });
    wilds.push(
      await findWildcards(space, scorer, x.genome, x.final, {
        setMin: opts.setMin,
        stop: opts.stop,
        deadline: wildEnd,
        now,
        pace,
      }),
    );
  }
  return { rank, search, wilds };
}
