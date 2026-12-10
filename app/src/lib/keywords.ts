/**
 * Keywords: the status effects and procs of the weapon traits (Shrapnel, Bounce, Burn,
 * Power Surge, Frost Vortex, Unstable Bomber, The Bull's Eye, Fortress Warfare, Fast Gunner).
 *
 * Table chain (see docs/research.md, section "Keywords and status damage"):
 *   gun_blueprint_attr_data[(bp, star)].fixed_skill_code -> passive_skill_data[code]:
 *       buff_id (the trait buff), keyword_buff_id (e.g. 110200000 Burn), keyword_status_id
 *       (301 Burn … 312 Shrapnel; the same numbers as the mod families, genre_lib)
 *   buff_level_data[(keyword buff, 1)]  -> buff_name (keyword name), desc_value
 *   buff/buff_data[(keyword buff, 1)]   -> life_time (duration of Burn, Frost Vortex, mark, ...)
 *   char_property_data[attr].init_val   -> base multipliers and limits, e.g.
 *       dot_dam_base_dam_scorch 0.12 (Burn: 12 % Psi Intensity per tick), tag_buff_layers_scorch 5
 *   trait buff tree                      -> trigger: attack event -> NodeBuffProbabilityTask
 *       (probability %, use_input: × (1 + keyword_proc_chance_add_rate_<kw>)) -> cast keyword buff
 *
 * The base multipliers are attributes: mods change them (bucket "kw.<id>.base").
 */
import type { Value } from "./bindict";
import type { BuffEvaluator } from "./buff-effects";
import type { KeywordBonuses } from "./damage";
import { DAMAGE_FORMULA_MODULE, parseFormula, setActiveFormula, type FormulaGraph } from "./formula";
import { KEYWORD_STATS, keywordBucket, type BucketTotals, type KeywordId } from "./mods";
import type { GameText, GetTable } from "./weapons";

type Row = Record<string, Value>;
type Table = Record<string, Row>;
type Obj = Record<string, Value>;

export type { KeywordId } from "./mods";

/** Element of status damage (attribute element_type_dam_add_rate_<fire|ice|lightning|explode>). */
export type Element = "blaze" | "frost" | "shock" | "blast";

/**
 * hit: extra weapon damage from Attack (Shrapnel, Bounce): Weapon DMG, crit, weakspot, falloff.
 * dot: status damage over time from Psi Intensity (Burn: stacks; Frost Vortex: traps).
 * burst: one status damage hit from Psi Intensity per trigger (Power Surge, Unstable Bomber).
 * buff: no damage of its own, raises other values (mark: vulnerability, Fortress Warfare:
 * Weapon DMG, Fast Gunner: fire rate and Attack per stack).
 */
export type KeywordKind = "hit" | "dot" | "burst" | "buff";

export interface KeywordSpec {
  id: KeywordId;
  /** keyword_status_id of the trait = genre_lib of the mods. */
  status: number;
  /** keyword_buff_id (fallback if no trait names it). */
  buffId: number;
  kind: KeywordKind;
  element: Element | null;
  /** Attribute with the base multiplier (char_property_data key). */
  baseAttr: string;
  /** Attribute with the max stacks (Burn) or the max number of traps (Frost Vortex). */
  stacksAttr?: string;
  critAttr?: string;
  countAttr: string;
  /** Buff whose life time is the duration (Fast Gunner: the stack buff). */
  durationBuff?: number;
  /** Seconds between ticks (tree constant: NodeBuffLoopTask 0.5 s). */
  tick?: number;
}

/** How each keyword works. Numbers come from the game data at load time (see loadKeywords). */
export const KEYWORD_SPECS: KeywordSpec[] = [
  {
    id: "shrapnel",
    status: 312,
    buffId: 110100000,
    kind: "hit",
    element: null,
    baseAttr: "skill_dam_base_dam_shrap",
    critAttr: "keyword_proc_crit_enable_shrap",
    countAttr: "keyword_proc_time_shrap",
  },
  {
    id: "bounce",
    status: 311,
    buffId: 110700000,
    kind: "hit",
    element: null,
    baseAttr: "skill_dam_base_dam_proj",
    critAttr: "keyword_proc_crit_enable_proj",
    countAttr: "keyword_proc_time_proj",
  },
  {
    id: "burn",
    status: 301,
    buffId: 110200000,
    kind: "dot",
    element: "blaze",
    baseAttr: "dot_dam_base_dam_scorch",
    stacksAttr: "tag_buff_layers_scorch",
    critAttr: "keyword_proc_crit_enable_scorch",
    countAttr: "keyword_proc_time_scorch",
    tick: 0.5,
  },
  {
    id: "surge",
    status: 302,
    buffId: 110300000,
    kind: "burst",
    element: "shock",
    baseAttr: "skill_dam_base_dam_surge",
    critAttr: "keyword_proc_crit_enable_surge",
    countAttr: "keyword_proc_time_surge",
  },
  {
    id: "vortex",
    status: 303,
    buffId: 110400000,
    kind: "dot",
    element: "frost",
    baseAttr: "skill_dam_base_dam_vortex",
    stacksAttr: "keyword_trap_num_vortex",
    critAttr: "keyword_proc_crit_enable_vortex",
    countAttr: "keyword_proc_time_vortex",
    tick: 0.5,
  },
  {
    id: "bomber",
    status: 306,
    buffId: 110800000,
    kind: "burst",
    element: "blast",
    baseAttr: "skill_dam_base_dam_blast",
    critAttr: "keyword_proc_crit_enable_blast",
    countAttr: "keyword_proc_time_blast",
  },
  {
    id: "bullseye",
    status: 304,
    buffId: 110500000,
    kind: "buff",
    element: null,
    baseAttr: "keyword_base_multiplier_mark",
    countAttr: "keyword_proc_time_mark",
  },
  {
    id: "fortress",
    status: 305,
    buffId: 110600000,
    kind: "buff",
    element: null,
    baseAttr: "keyword_base_multiplier_armed",
    countAttr: "keyword_proc_time_armed",
  },
  {
    id: "fastGunner",
    status: 307,
    buffId: 110900000,
    kind: "buff",
    element: null,
    baseAttr: "keyword_base_multiplier_draw",
    stacksAttr: "tag_buff_layers_quick_draw",
    countAttr: "keyword_proc_time_draw",
    durationBuff: 110900100,
  },
];

/** Fast Gunner: Attack +1 % per stack (tree 110900100: NodeChangeAttr attack, extra_value 1.0, value_type 2). */
export const FAST_GUNNER_ATTACK_PER_STACK = 0.01;

/**
 * Who holds the keyword buff: the target for Burn, Power Surge, Unstable Bomber and The
 * Bull's Eye (the trait casts them on the victim), the player for the others (Frost Vortex:
 * its tree casts the mod buffs on the holder, so the holder is the player).
 */
export function keywordHolder(id: KeywordId): "self" | "enemy" {
  return id === "burn" || id === "surge" || id === "bomber" || id === "bullseye" ? "enemy" : "self";
}

/** Host of the weapon mods of a family (genre_lib): the keyword buff and its holder. */
export function modHost(data: KeywordData, genre: number): { buffId: number; holder: "self" | "enemy" } | null {
  const k = data.byStatus.get(genre);
  return k ? { buffId: k.buffId, holder: keywordHolder(k.spec.id) } : null;
}

/** Numbers of a keyword (base values from the game data, before bonuses). */
export interface KeywordParams {
  id: KeywordId;
  kind: KeywordKind;
  element: Element | null;
  /** Base multiplier: of Attack (hit), of Psi Intensity (dot, burst), or the buff value. */
  base: number;
  /** Max stacks (Burn, Fast Gunner) or traps (Frost Vortex); 1 otherwise. */
  stacks: number;
  /** Triggers per proc. */
  count: number;
  critEnable: boolean;
  /** Seconds (Burn, Frost Vortex, mark, Fortress Warfare, Fast Gunner stacks); 0 = instant. */
  duration: number;
  /** Seconds between ticks (dot). */
  tick: number;
  /**
   * Life time of the keyword buff in s (buff_data): how long the target has the status after
   * a proc (Power Surge 3 s, Burn 6 s, mark 12 s). Missing: the duration.
   */
  statusLife?: number;
}

export interface Keyword {
  spec: KeywordSpec;
  buffId: number;
  /** Game name of the keyword (buff_name of the keyword buff), e.g. "Burn". */
  name: GameText;
  params: KeywordParams;
}

/** How a weapon trait triggers its keyword. */
export interface KeywordTrigger {
  /**
   * chance: on hit with a probability; hit: on every hit; special: counters, reloads,
   * crits, cooldowns, ... (the user sets the rate); none: no trigger found in the tree.
   */
  kind: "chance" | "hit" | "special" | "none";
  /** Base chance per shot (0..1); 0 for special/none. */
  chance: number;
  /** The chance grows with keyword_proc_chance_add_rate_<kw> (× (1 + bonus)). */
  usesChanceBonus: boolean;
}

/** A keyword for the text display (buff_tag_data with is_keyword = 1). */
export interface GlossaryEntry {
  /** keyword_status_id = key of buff_tag_data (301 Burn … 312 Shrapnel). */
  status: number;
  /** Name (chs_name), e.g. "Shrapnel". */
  name: GameText;
  /** One-line description (simp_desc): "Deals DMG to extra parts of the enemy." */
  short: GameText;
  /** Explanation: buff_desc of the keyword buff (a template) with its display values. */
  desc: GameText;
  descValues: string[];
}

export interface KeywordData {
  list: Keyword[];
  /** All keywords of the game with names and descriptions, by status id. */
  glossary: Map<number, GlossaryEntry>;
  byId: Map<KeywordId, Keyword>;
  /** By keyword_status_id / mod genre_lib (301 … 312). */
  byStatus: Map<number, Keyword>;
  /** Display name of a character attribute (char_property_data attr_chs_name). */
  attrName(attr: string): GameText;
  /** The damage formula of the game data (null: not extracted or not usable). */
  formula: FormulaGraph | null;
}

/**
 * The damage formula graph of the game data (key "module/formula_data/damage_formula"), or
 * null (an extraction without Python modules, or a module the reader cannot run).
 */
export async function loadFormula(getTable: GetTable): Promise<FormulaGraph | null> {
  try {
    return parseFormula((await getTable(DAMAGE_FORMULA_MODULE)) as Record<string, unknown>);
  } catch {
    return null;
  }
}

const num = (v: Value | undefined, d = 0): number => (typeof v === "number" ? v : Number(v ?? d) || d);

/**
 * Keyword data of the game, with the damage formula of the game data; that formula becomes
 * the active one (formula.ts activeFormula).
 */
export async function loadKeywords(getTable: GetTable): Promise<KeywordData> {
  const formulaLoaded = loadFormula(getTable);
  const [charProps, skills, buffLevels, tags] = (await Promise.all(
    ["data/char_property_data", "data/passive_skill_data", "data/buff_level_data", "data/buff_tag_data"].map((n) =>
      getTable(n).catch(() => ({})),
    ),
  )) as Table[];
  const buffData = (await getTable("buff/buff_data").catch(() => ({}))) as Table;

  // keyword buff per status id, as the weapon traits name it
  const buffOf = new Map<number, number>();
  for (const k in skills) {
    const s = skills[k];
    const status = num(s.keyword_status_id);
    if (status && num(s.keyword_buff_id) && !buffOf.has(status)) buffOf.set(status, num(s.keyword_buff_id));
  }
  const init = (attr: string | undefined, d: number) =>
    attr && charProps[attr] ? num(charProps[attr].init_val, d) : d;
  const life = (buff: number) => {
    const bp = buffData[`(${buff}, 1)`]?.buff_params as Obj | undefined;
    const t = num(bp?.life_time, 0);
    return t > 0 ? t : 0;
  };

  const list: Keyword[] = KEYWORD_SPECS.map((spec) => {
    const buffId = buffOf.get(spec.status) ?? spec.buffId;
    const lv = buffLevels[`(${buffId}, 1)`];
    const duration = spec.kind === "hit" || spec.kind === "burst" ? 0 : life(spec.durationBuff ?? buffId);
    return {
      spec,
      buffId,
      name: lv?.buff_name ?? spec.id,
      params: {
        id: spec.id,
        kind: spec.kind,
        element: spec.element,
        base: init(spec.baseAttr, 0),
        stacks: Math.max(1, Math.floor(init(spec.stacksAttr, 1))),
        count: Math.max(1, Math.floor(init(spec.countAttr, 1))),
        critEnable: init(spec.critAttr, 0) >= 1,
        duration,
        tick: spec.tick ?? 0,
        statusLife: life(buffId),
      },
    };
  });
  const glossary = new Map<number, GlossaryEntry>();
  for (const key in tags) {
    const r = tags[key];
    if (!num(r.is_keyword)) continue;
    const lv = buffLevels[`(${num(r.buff)}, 1)`];
    glossary.set(Number(key), {
      status: Number(key),
      name: r.chs_name ?? key,
      short: r.simp_desc ?? "",
      desc: lv?.buff_desc ?? "",
      descValues: Array.isArray(lv?.desc_value) ? (lv.desc_value as Value[]).map((v) => String(v ?? "")) : [],
    });
  }
  return {
    list,
    glossary,
    byId: new Map(list.map((k) => [k.spec.id, k])),
    byStatus: new Map(list.map((k) => [k.spec.status, k])),
    attrName: (attr: string) => charProps[attr]?.attr_chs_name ?? attr,
    formula: await formulaLoaded.then((f) => {
      setActiveFormula(f);
      return f;
    }),
  };
}

/** Keyword of a weapon trait's keyword_status_id (null for traits without a known keyword). */
export function keywordOfStatus(data: KeywordData, status: number | undefined): Keyword | null {
  return (status && data.byStatus.get(status)) || null;
}

/** State on a path from the trait's entry node to the keyword cast. */
interface PathState {
  hit: boolean;
  chance: number;
  usesInput: boolean;
  special: boolean;
}

/** Nodes that only pass on the flow (no condition). */
const NEUTRAL = new Set(["NodeBuffNone", "NodeCastBuffToTarget", "NodeBuffProbabilityTask", "NodeAttackEvent"]);

/**
 * Trigger of a weapon trait: walk the trait buff tree (and buffs it casts) from the entry
 * node to the cast of the keyword buff. "On hit → NodeBuffProbabilityTask p % → cast" is a
 * chance per shot (multi_bullet_one_attack: one check per shot); paths through counters,
 * checks, delays or crit-only events are "special". The lowest chance of the plain paths
 * counts (a second, higher chance is usually for weakspot hits).
 */
export async function traitTrigger(ev: BuffEvaluator, traitBuffId: number, keywordBuffId: number): Promise<KeywordTrigger> {
  const found: PathState[] = [];
  const visitTree = async (buff: number, state: PathState, depth: number, seen: Set<number>) => {
    if (depth > 2 || seen.has(buff)) return;
    seen = new Set(seen).add(buff);
    const tree = await ev.treeOf(buff, 1);
    if (!tree) return;
    const subs: [number, PathState][] = [];
    // visited per node and path state: the trees are graphs with shared nodes
    const visited = new Set<string>();
    const walk = (id: number, s: PathState) => {
      const key = `${id}/${s.hit}/${s.chance}/${s.usesInput}/${s.special}`;
      if (visited.has(key)) return;
      visited.add(key);
      const n = tree.nodes[String(id)] as Obj | undefined;
      if (!n) return;
      const ep = (n.effect_params ?? {}) as Obj;
      const type = String(ep.type ?? "");
      const p = (ep.params ?? {}) as Obj;
      let next = s;
      if (type === "NodeAttackEvent") {
        const args = (p.check_args ?? {}) as Obj;
        next = { ...s, hit: true, special: s.special || !!args.crit_attack };
      } else if (type === "NodeBuffProbabilityTask") {
        next = { ...s, chance: s.chance * (num(p.probability) / 100), usesInput: s.usesInput || !!p.use_input };
      } else if (type === "NodeCastBuffToTarget") {
        const sub = num(p.buff_id);
        if (sub === keywordBuffId) {
          found.push(s);
          return;
        }
        subs.push([sub, { ...s, special: true }]);
      } else if (!NEUTRAL.has(type) && n.event_action) {
        // any other flow node on the path: checker, counter, delay, if, ...
        next = { ...s, special: true };
      }
      const outs = (n.event_action ?? {}) as Record<string, Value[]>;
      for (const out in outs) for (const x of outs[out] ?? []) walk(num(x), next);
    };
    walk(tree.entry, state);
    for (const [sub, s] of subs) await visitTree(sub, s, depth + 1, seen);
  };
  await visitTree(traitBuffId, { hit: false, chance: 1, usesInput: false, special: false }, 0, new Set());

  const plain = found.filter((s) => s.hit && !s.special);
  if (plain.length) {
    const best = plain.reduce((a, b) => (b.chance < a.chance ? b : a));
    return {
      kind: best.chance < 1 ? "chance" : "hit",
      chance: best.chance,
      usesChanceBonus: best.usesInput,
    };
  }
  if (found.length) return { kind: "special", chance: 0, usesChanceBonus: found.some((s) => s.usesInput) };
  return { kind: "none", chance: 0, usesChanceBonus: false };
}

/** Bonuses of a keyword from bucket totals: "kw.<id>.<stat>" plus "kw.all.<stat>". */
export function keywordBonusesOf(totals: BucketTotals, id: KeywordId): KeywordBonuses {
  const out = {} as KeywordBonuses;
  for (const stat of KEYWORD_STATS) {
    out[stat] = (totals[keywordBucket(id, stat)] ?? 0) + (totals[keywordBucket("all", stat)] ?? 0);
  }
  return out;
}

/** Description of a weapon trait: buff_desc of the trait buff with its display values. */
export async function traitText(
  getTable: GetTable,
  traitBuffId: number,
): Promise<{ desc: GameText; values: string[] } | null> {
  const levels = (await getTable("data/buff_level_data").catch(() => ({}))) as Table;
  const r = levels[`(${traitBuffId}, 1)`];
  if (!r) return null;
  const values = Array.isArray(r.desc_value) ? (r.desc_value as Value[]).map((v) => String(v ?? "")) : [];
  return { desc: r.buff_desc ?? "", values };
}
