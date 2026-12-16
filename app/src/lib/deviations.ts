/**
 * Combat deviations: the companion that the player takes into a fight (one at a time). The
 * calculator reads what a deviation does to the player's damage: the debuff of its automatic
 * attack on the target (rated by the Skill Rating 1–5), the combat traits that it can have, and
 * its own damage where the logic tree of its attack can be read. See docs/research.md, section
 * "Combat deviations".
 *
 * Table chain:
 *   deviation_combat_config_data[id]       -> the deviations that can fight (56 rows; one per
 *                                             combat config); normal_skill_* (automatic attack:
 *                                             name, text with {0}, {1} … and the formulas
 *                                             normal_skill_val_desc, e.g. "18.9+deviation_degree*6.3"),
 *                                             control_skill_* (the command skill)
 *   deviation_base_data[id]                -> name, deviation_type (3 = combat), pal_icon, unit_id
 *   deviation_combat_skill_data[id]        -> a_skill_behavior_name ("me30_skill01_pve"): the model
 *                                             number "me30" of the deviation's behaviour trees
 *   data/unit_data/base_npc_data[unit_id]  -> combat_unit_no (e.g. 92000600501)
 *   combat_inherit_property_data[unit no]  -> attack of the summon: "2.5*skill_power" (a factor of
 *                                             the player's Psi Intensity); the digits 7–9 of the
 *                                             number are a level (001, 005 … 060)
 *   tree/behavior_sco_me<NN>_*             -> behaviour trees of the deviation: NodeAttack (its own
 *                                             hits: attack value = its attack × a constant) and
 *                                             NodeCastBuffToTarget (debuffs; NodeGetDeviationDegree
 *                                             = the Skill Rating as the level of the change)
 *   deviation_quality_data[id]             -> traits (type 3 "Combat", 7 "Skill"; group = one per
 *                                             mutex group), buff_id -> BuffEvaluator
 *   deviation_type_data[type]              -> name of a trait type
 *
 * The Skill Rating ("deviation_degree", 异能评级) is 1–5. The deviation's level (1–50,
 * deviation_level_data) belongs to the deviation battles ("Deviation: Survive, Capture,
 * Preserve") and does not change the values here.
 *
 * Two ways to fight, chosen by the game scenario (see GameScenario, deviationModeOf):
 *   "skills"  the combat system since December 2025 (all scenarios but "Deviation: Survive, Capture,
 *             Preserve"): the player casts the battle skill and the ultimate; the deviation does not
 *             fight on its own, so its automatic attack, its own hits and the command skill do not count
 *   "summon"  the older system, kept in "Deviation: Survive, Capture, Preserve": the deviation follows
 *             the player and attacks on its own (normal_skill_*, its own hits, control_skill_*)
 *   client/season_template_data[template].deviation_cradle_key 1 -> "skills" (the client's
 *                                             is_battle_2_version); season_script_data[template]
 *                                             .script_mark groups the templates into scenarios
 */
import type { Value } from "./bindict";
import {
  type AttrEffect,
  type BuffEffect,
  type BuffEvaluator,
  type EffectSetting,
  dedupeAlternatives,
  defaultSetting,
  effectValue,
  evalFormula,
} from "./buff-effects";
import type { Scenario } from "./scenario";
import { bucketOf, type BucketValue, type ModelBucket } from "./mods";
import type { SimSkill, SimSkillHits, SkillTiming } from "./simulation";
import type { ResistElement, TargetSpec } from "./target";
import type { GameText, GetTable } from "./weapons";

type Row = Record<string, Value>;
type Table = Record<string, Row>;

const num = (v: Value | undefined, d = 0): number => (typeof v === "number" ? v : Number(v ?? d) || d);
const str = (v: Value | undefined): string => (v === null || v === undefined ? "" : String(v));
const obj = (v: Value | undefined): Row =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {};

/** Skill Ratings of the game (deviation_degree). */
export const DEVIATION_RATINGS = [1, 2, 3, 4, 5];
export const MAX_RATING = 5;
/** Traits a deviation can have at most in the calculator (assumption; one per mutex group). */
export const MAX_TRAITS = 3;
/** Seconds between two hits of the deviation's own attack when the build has no value (assumption). */
export const DEFAULT_HIT_INTERVAL = 2;
/** deviation_base_data.deviation_type of combat deviations. */
export const COMBAT_TYPE = 3;
/** Trait types (deviation_quality_data.type = deviation_type_data key) that the calculator offers. */
export const TRAIT_TYPES = [3, 7];

/** formula_attack_type of the own hits the calculator counts: remote (Weapon DMG), dot (Status DMG), skill. */
export const OWN_ATTACK_TYPES = [2, 4, 5];

/** What a deviation does in a fight. */
export type DeviationRole = "damage" | "buff" | "support";

/** Prefix of the behaviour tree keys in the cache. */
export const BEHAVIOR_PREFIX = "tree/behavior_sco_me";

/** Trees that are not the automatic attack of the companion (deviation battles, skins, events, skills). */
const NOT_AUTO_ATTACK =
  /sco_cs|pvp|devbigskill|devskill|anniv|guide|wild|kol_|_dead|_born|cosplay|test|boss|ghost|teleport|bigskill|nian/;

/**
 * The value of a formula of normal_skill_val_desc ("18.9+deviation_degree*6.3", "5") at a Skill
 * Rating. Numbers, the name deviation_degree, + − * / and brackets; anything else gives NaN.
 */
export function formulaValue(formula: string, rating: number): number {
  const tokens = formula.replace(/\s+/g, "").match(/\d+(?:\.\d+)?|deviation_degree|[-+*/()]|./g) ?? [];
  let i = 0;
  const peek = () => tokens[i];
  const factor = (): number => {
    const t = tokens[i++];
    if (t === undefined) return NaN;
    if (t === "deviation_degree") return rating;
    if (t === "(") {
      const v = expr();
      return tokens[i++] === ")" ? v : NaN;
    }
    if (t === "-") return -factor();
    const n = Number(t);
    return Number.isFinite(n) ? n : NaN;
  };
  const term = (): number => {
    let v = factor();
    while (peek() === "*" || peek() === "/") v = tokens[i++] === "*" ? v * factor() : v / factor();
    return v;
  };
  const expr = (): number => {
    let v = term();
    while (peek() === "+" || peek() === "-") v = tokens[i++] === "+" ? v + term() : v - term();
    return v;
  };
  const v = expr();
  return i === tokens.length ? v : NaN;
}

/** A formula as fixed part and part per rating ("18.9+deviation_degree*6.3" -> 18.9, 6.3); null if not linear. */
export function formulaParts(formula: string): { fixed: number; perRating: number } | null {
  const a = formulaValue(formula, 0);
  const b = formulaValue(formula, 1);
  const c = formulaValue(formula, 2);
  if (![a, b, c].every(Number.isFinite) || Math.abs(c - b - (b - a)) > 1e-9) return null;
  return { fixed: a, perRating: b - a };
}

/** The debuff (or buff) of the automatic attack, from the behaviour trees. */
export interface DeviationSkillEffect {
  attr: string;
  /** "enemy": on the target that the deviation hits; "self": on the player. */
  target: "self" | "enemy";
  /** Value of the attribute at a rating r: fixed + perRating × r (fraction). */
  fixed: number;
  perRating: number;
  /** Seconds the debuff lasts after a hit (buff life time), 0 = while the deviation is there. */
  duration: number;
  /**
   * "tree": the numbers of the logic tree; "text": the tree computes the value with a formula of
   * the deviation battles (pve_rate, NodeCustomCalculate) that the calculator cannot evaluate,
   * the numbers come from the text (normal_skill_val_desc).
   */
  from: "tree" | "text";
  /** The text shows the same numbers (a formula of normal_skill_val_desc). */
  matchesText: boolean;
  buffId: number;
}

/**
 * A skill that the player casts with the deviation (character_active_skill_data, behaviour file
 * game_common/data/behavior/player/<behavior>.pyc, its logic trees). See docs/research.md,
 * "Combat deviations", "Battle skill and ultimate".
 */
export interface DeviationActive {
  kind: "battle" | "ultimate";
  behavior: string;
  name: GameText;
  text: GameText;
  /** Formulas of the text ({0}, {1} …), may use deviation_degree. */
  values: string[];
  /** Name of the kind in the game's key settings (pc_input_map_config: "Deviation Battle Skill"). */
  label: GameText;
  /** Default key of the game ("E", "X"), "" if unknown; the player can change it. */
  defaultKey: string;
  /** Cooldown in s at Activity Rating 5 (base_info.cd; 0 for Deviant Power skills). */
  cd: number;
  /** Uses before the cooldown (base_info.max_reuse_times when can_reuse, else 1). */
  charges: number;
  /** The skill needs Deviant Power (skill_cd_type 3): it is ready when the Deviant Power is full and uses it all. */
  energy: boolean;
  /** Length of the animation (s) and the time from the start in which the player cannot shoot. */
  length: number;
  busy: number;
  /**
   * Hits on one target: count and attack value per point of Psi Intensity by rating (index rating − 1).
   * `start`: seconds from the cast to the start of the tree (EffectCreateLogicTree of the behaviour);
   * `flight`: speed and acceleration of the missiles that carry the hits (NodeMonsterMissile, else
   * NodeSpellFieldMissile; null: no missile); `range`: metres in which the skill finds a target
   * (NodeViewTargetCheckTask; missing: any). Missing in older data: the assumed timing.
   */
  hits: DeviationHits | null;
  /** More groups of hits of the same cast: a summon's arrival and its later attacks (see summonRuns). */
  moreHits: DeviationHits[];
  /**
   * Seconds after the cast at which the weapon comes back with the take-out behaviour (a hold change,
   * StateAction 45: the trees see the weapon switch state; see docs/research.md, "The cast and the weapon
   * switch state"). Missing: the skill does not hide the weapon that way.
   */
  redraw?: number;
  /** Buffs that the skill puts on the player (NodeCastBuffToTarget on the holder). */
  buffIds: number[];
  /** Keyword events of the skill's trees and the second of the cast at which they come. */
  keywordEvents: { id: number; at: number }[];
  /**
   * How the simulation counts the skill: "sim" from the trees, "assumed" with assumptions (`notes`), "text"
   * not at all (`notes` says why).
   */
  status: "sim" | "assumed" | "text";
  /** Keys of the assumptions or of the reasons (see SKILL_NOTES). */
  notes: string[];
  /** Share of the magazine that the cast adds (NodeAddAmmunition, 1 = a full magazine). */
  refill: number;
  /** Effects of the buffs on the player (and their debuffs on the hit target) by rating (index rating − 1). */
  effects: AttrEffect[][];
  /** Seconds of the skill's buff on the player (0: none). */
  duration: number;
  /** The game data has parts that the calculator cannot read (other node types, summons, areas). */
  partial: boolean;
}

/** A debuff that a hit of a skill puts on the target (NodeCastBuffToTarget on the hit unit). */
export interface DeviationSkillDebuff {
  buffId: number;
  /** Its changes by rating (index rating − 1). */
  effects: AttrEffect[][];
  /** Seconds (buff life time). */
  duration: number;
  /** Only while the player has this buff (a buff check of the summon's owner before the cast). */
  ifPlayerBuff?: number;
}

/**
 * A group of hits on one target: count and attack value per point of Psi Intensity by rating (index rating
 * − 1). `start`: seconds from the cast to the start of the tree (EffectCreateLogicTree of the behaviour);
 * `flight`: speed and acceleration of the missiles that carry the hits (NodeMonsterMissile, else
 * NodeSpellFieldMissile; null: no missile); `range`: metres in which the skill finds a target
 * (NodeViewTargetCheckTask, the box of a summon at the player; missing: any). Missing in older data: the
 * assumed timing.
 */
export interface DeviationHits {
  count: number;
  perPsi: number[];
  attackType: number;
  element: number;
  assumed: string[];
  start?: number;
  flight?: { speed: number; acc: number } | null;
  range?: number;
  /** The hits come again every `every` s, `ticks` times (a field that checks again, a summon's loop). */
  every?: number;
  ticks?: number;
  /** A field that moves away from the player along the ground (see SimSkillHits.zone). */
  zone?: { from: number; speed: number; half: number };
  debuffs?: DeviationSkillDebuff[];
  /** The hits come from a summon of the skill (the trees of its AI's behaviours, see summonRuns). */
  summon?: boolean;
}

/** A hit of the deviation's own attack. */
export interface DeviationAttack {
  tree: string;
  /** formula_attack_type (2 remote, 4 dot, 5 skill) and element_type of the hit. */
  attackType: number;
  element: number;
  keyword: number;
  /** Attack value = multiplier × the deviation's attack; 0: the calculator cannot read it. */
  multiplier: number;
  /** Values the calculator assumes in the attack value ("factor" = 1, "stacks" = 0). */
  assumed: string[];
}

export interface CombatDeviation {
  /** deviation_combat_config_data key. */
  id: string;
  name: GameText;
  icons: string[];
  /** Model number of the behaviour trees ("01" for behavior_sco_me01_*), "" if unknown. */
  model: string;
  roles: DeviationRole[];
  normal: { name: GameText; text: GameText; values: string[] };
  control: { name: GameText; text: GameText };
  /**
   * The player's skills with the deviation (since the combat update of December 2025): battle skill
   * and ultimate, with their texts, cooldowns, hits and buffs (see DeviationActive).
   */
  skills: DeviationActive[];
  skill: DeviationSkillEffect[];
  /** The text has rated values (a formula with deviation_degree) that no effect of the trees explains. */
  textOnly: boolean;
  attacks: DeviationAttack[];
  /** Attack of the deviation per point of the player's Psi Intensity, by level (empty: unknown). */
  inherit: { level: number; factor: number }[];
  /** Other combat configs with the same name (variants in other scenarios). */
  variants: string[];
  /** Deviant Power per second (deviation_base_data.containment_recover_base; its use in a fight: assumption). */
  powerRegen: number;
  /** Roles of the battle skill and the ultimate (hits: damage, buffs and debuffs in the model: buff). */
  skillRoles: DeviationRole[];
  /** RaidZone gives it other skills (the *_pvp columns of deviation_combat_skill_data differ). */
  raidZoneSkills: boolean;
}

/** season_script_data.script_mark of some scenarios (game_common/const SeasonScriptMarkType). */
export const SCRIPT_MARK = { manibus: 1000, raidZone: 1004, deviation: 1007 } as const;
/** The game scenario of a build without one: Manibus, the game's first scenario. */
export const DEFAULT_GAME_SCENARIO: number = SCRIPT_MARK.manibus;

/**
 * A scenario of the game: the season templates with the same script mark (scenario variants such as
 * "Manibus (Gravity Abyss)" and novice servers belong to it). Marks whose scenarios have the same
 * name are one scenario (The Way of Winter: 1003 and 1006).
 */
export interface GameScenario {
  /** The lowest script mark. */
  id: number;
  marks: number[];
  /** The name that most of its templates have (season_script_data.script_name). */
  name: GameText;
  templates: number;
  /**
   * The combat system since December 2025: the player casts the deviation's battle skill and ultimate
   * (season_template_data.deviation_cradle_key 1). Else the deviation follows and attacks on its own.
   */
  skills: boolean;
  /** RaidZone and its modes (SeasonScriptMarkType.RUST): the skills of the *_pvp columns. */
  raidZone: boolean;
}

/** How a deviation fights: the player's skills, or at the player's side on its own. */
export type DeviationMode = "skills" | "summon";

/** The game scenarios of the season templates, by script mark (see GameScenario). */
export function gameScenarios(templates: Table, scripts: Table): GameScenario[] {
  type Group = { mark: number; names: Map<string, { name: GameText; n: number }>; n: number; skills: number };
  const groups = new Map<number, Group>();
  for (const k in scripts) {
    const mark = num(scripts[k]?.script_mark);
    const raw = rawText(scripts[k]?.script_name);
    if (!mark || !raw) continue;
    let g = groups.get(mark);
    if (!g) groups.set(mark, (g = { mark, names: new Map(), n: 0, skills: 0 }));
    g.n++;
    if (num(templates[k]?.deviation_cradle_key) === 1) g.skills++;
    const x = g.names.get(raw);
    if (x) x.n++;
    else g.names.set(raw, { name: scripts[k].script_name as GameText, n: 1 });
  }
  const byName = new Map<string, GameScenario>();
  for (const g of [...groups.values()].sort((a, b) => a.mark - b.mark)) {
    // the most frequent name; equal counts: one without a variant in brackets ("Manibus (Novice)"),
    // then the longer one ("Manibus Complete Edition")
    const variant = (x: string) => Number(/[(（]/.test(x));
    const [raw, best] = [...g.names].sort(
      (a, b) => b[1].n - a[1].n || variant(a[0]) - variant(b[0]) || b[0].length - a[0].length,
    )[0];
    const skills = g.skills * 2 > g.n;
    const old = byName.get(raw);
    if (old && old.skills === skills) {
      old.marks.push(g.mark);
      old.templates += g.n;
      continue;
    }
    byName.set(old ? `${raw}#${g.mark}` : raw, {
      id: g.mark,
      marks: [g.mark],
      name: best.name,
      templates: g.n,
      skills,
      raidZone: g.mark === SCRIPT_MARK.raidZone,
    });
  }
  return [...byName.values()].sort((a, b) => a.id - b.id);
}

/** The game scenario of a script mark (missing or unknown: the default), null without scenarios. */
export function gameScenarioOf(data: Pick<DeviationData, "scenarios">, game?: number | null): GameScenario | null {
  const list = data.scenarios ?? [];
  const id = game ?? DEFAULT_GAME_SCENARIO;
  return list.find((s) => s.marks.includes(id)) ?? list.find((s) => s.marks.includes(DEFAULT_GAME_SCENARIO)) ?? null;
}

/**
 * How a deviation fights in a game scenario. Like the game (deviation_utility
 * is_deviation_combat_2_0): the skills need a row of deviation_combat_skill_data; without one the
 * deviation fights at the player's side. Without scenario tables: "summon" only in "Deviation:
 * Survive, Capture, Preserve".
 */
export function deviationModeOf(
  data: Pick<DeviationData, "scenarios">,
  d: Pick<CombatDeviation, "skills">,
  game?: number | null,
): DeviationMode {
  if (!d.skills.length) return "summon";
  const s = gameScenarioOf(data, game);
  if (!s) return (game ?? DEFAULT_GAME_SCENARIO) === SCRIPT_MARK.deviation ? "summon" : "skills";
  return s.skills ? "skills" : "summon";
}

export interface DeviationTrait {
  /** deviation_quality_data key. */
  id: string;
  name: GameText;
  text: GameText;
  /** deviation_type_data key (3 Combat, 7 Skill) and its name. */
  type: number;
  typeName: GameText;
  quality: number;
  /** Mutex group: a deviation has at most one trait of a group. */
  group: number;
  buffId: number;
  effect: BuffEffect;
  /** Only for this deviation (a trait with the deviation's name, "Lonewolf's Whisper - Lunar Oracle"), null: any. */
  only: string | null;
  /** Its tree gives or takes Deviant Power (NodeBuffDeviationContainment): it runs in the simulation. */
  power?: boolean;
}

export interface DeviationData {
  list: CombatDeviation[];
  byId: Map<string, CombatDeviation>;
  traits: DeviationTrait[];
  traitById: Map<string, DeviationTrait>;
  /** Levels of the attack table (combat_inherit_property_data), ascending. */
  levels: number[];
  /** The game scenarios (by script mark; empty without the season tables). */
  scenarios: GameScenario[];
  attrName(attr: string): GameText;
}

/** The untranslated text of a game text (the key of a lan_translate call without its id). */
function rawText(v: Value | undefined): string {
  if (typeof v === "string") return v;
  const s = obj(v).args;
  const t = Array.isArray(s) ? (s[0] as Value[] | undefined)?.[0] : undefined;
  return typeof t === "string" ? t.split("_$S@")[0] : "";
}

type Node = {
  effect_params?: { type?: string; params?: Row };
  event_action?: Record<string, Value[]>;
  in_data_pin?: Record<string, Value[]>;
  in_data_args?: Row;
};
type Nodes = Record<string, Node>;

const nodesOf = (tree: Value | null | undefined): Nodes => obj(obj(tree).node_list) as unknown as Nodes;

/** Seconds from the cast to the start of a skill's tree (`behavior_player_<behaviour>_<tree_name>`): EffectCreateLogicTree. */
function treeStart(marks: Row[], behavior: string, tree: string, length: number): number {
  const e = marks.find(
    (x) => x.type === "EffectCreateLogicTree" && tree === `behavior_player_${behavior}_${str(obj(x.params).tree_name)}`,
  );
  return e ? num(e.time_rate) * length : 0;
}

/** Metres in which a skill's target search (NodeViewTargetCheckTask) finds a target; {} without one. */
function targetRange(nodes: Nodes): { range?: number } {
  let range = 0;
  for (const n of Object.values(nodes)) {
    if (typeOf(n) !== "NodeViewTargetCheckTask") continue;
    const args = obj(paramsOf(n).filter_view_args).view_args_list;
    for (const a of Array.isArray(args) ? args : []) range = Math.max(range, num(obj(a).target_distance));
  }
  return range > 0 ? { range } : {};
}

/** Slower missiles (m/s) are fields that stay, not missiles to the target. */
const MIN_MISSILE_SPEED = 1;

/**
 * Speed and acceleration of the missiles that fly to the target: a NodeMonsterMissile that sends its
 * "trigger" (it carries the hit to the target), else a NodeSpellFieldMissile that does not start at another
 * missile. null: none (the hits come at once).
 */
function missileFlight(nodes: Nodes): { speed: number; acc: number } | null {
  const all = Object.values(nodes);
  const monster = all.find((n) => typeOf(n) === "NodeMonsterMissile" && (n.event_action?.trigger ?? []).length > 0);
  const field = all.find((n) => typeOf(n) === "NodeSpellFieldMissile" && !n.in_data_pin?.init_pos);
  const info = obj(paramsOf(monster ?? field).info);
  const speed = num(info.bullet_speed);
  // a field that stays where it is (Invincible Sun: 0.01 m/s) is no missile to the target
  return speed >= MIN_MISSILE_SPEED ? { speed, acc: monster ? Math.max(0, num(info.bullet_acc)) : 0 } : null;
}
const typeOf = (n: Node | undefined): string => n?.effect_params?.type ?? "";
const paramsOf = (n: Node | undefined): Row => n?.effect_params?.params ?? {};
const pinSource = (nodes: Nodes, n: Node | undefined, pin: string): Node | undefined => {
  const l = n?.in_data_pin?.[pin];
  return Array.isArray(l) && l.length ? nodes[String(num(l[0]))] : undefined;
};

/** A value of a data pin: fixed part and part per Skill Rating; "formula" for a battle formula, null: unknown. */
type Sym = { fixed: number; perRating: number } | "formula" | null;

function symOf(nodes: Nodes, n: Node | undefined, guard = 0): Sym {
  if (!n || guard > 12) return null;
  const t = typeOf(n);
  const p = paramsOf(n);
  const pin = (name: string): Sym => {
    const src = pinSource(nodes, n, name);
    if (src) return symOf(nodes, src, guard + 1);
    const arg = n.in_data_args?.[name];
    return typeof arg === "number" ? { fixed: arg, perRating: 0 } : null;
  };
  switch (t) {
    case "NodeConstFloat":
    case "NodeConstInt":
      return { fixed: num(p.value), perRating: 0 };
    case "NodeGetDeviationDegree":
      return { fixed: 0, perRating: 1 };
    case "NodeGetDeviationAttr":
      // attr_type 1 = DeviationAttrType.deviation_degree
      return num(p.attr_type) === 1 ? { fixed: 0, perRating: 1 } : null;
    case "NodeIntToFloat":
      return pin("data");
    case "NodeCast":
      return pin("value");
    case "NodeCustomCalculate":
      return /deviation_degree/.test(str(p.formula)) ? "formula" : null;
    case "NodeBBFloatCalculation": {
      const a = pin("data1");
      const b = pin("data2");
      if (a === "formula" || b === "formula") return "formula";
      if (!a || !b) return null;
      switch (num(p.operation)) {
        case 0:
          return { fixed: a.fixed + b.fixed, perRating: a.perRating + b.perRating };
        case 1:
          if (!a.perRating) return { fixed: a.fixed * b.fixed, perRating: a.fixed * b.perRating };
          if (!b.perRating) return { fixed: a.fixed * b.fixed, perRating: a.perRating * b.fixed };
          return null;
        case 2:
          return { fixed: a.fixed - b.fixed, perRating: a.perRating - b.perRating };
        case 3:
          return b.fixed && !b.perRating ? { fixed: a.fixed / b.fixed, perRating: a.perRating / b.fixed } : null;
        default:
          return null;
      }
    }
    default:
      return null;
  }
}

/**
 * A constant leaf of an attack value. Blackboard values ("factor", set by the AI) count 1 and buff
 * stacks 0: they are listed as assumptions. null: another node.
 */
function constLeaf(nodes: Nodes, n: Node, assumed: Set<string>, guard: number): number | null {
  const p = paramsOf(n);
  switch (typeOf(n)) {
    case "NodeConstFloat":
    case "NodeConstInt":
      return num(p.value);
    case "NodeIntToFloat":
    case "NodeCast": {
      const src = pinSource(nodes, n, typeOf(n) === "NodeCast" ? "value" : "data");
      return src && guard < 12 ? constLeaf(nodes, src, assumed, guard + 1) : null;
    }
    case "NodeGetBuffStack":
    case "NodeGetTargetBuffStack":
    case "NodeGetTargetBuffTagStack":
      assumed.add("stacks");
      return 0;
    case "NodeBBLoadFloatData":
      assumed.add(str(p.bb_key) || "blackboard");
      return 1;
    default:
      return null;
  }
}

/**
 * Attack value of a hit as a multiple of the deviation's own attack (NodeGetTargetFloatAttr or
 * NodeGetSnapshotProperty "attack" of the holder): the expression must hold the attack exactly
 * once as a factor. Returns 0 if it cannot be read (other forms, battle formulas).
 */
function attackValueOf(nodes: Nodes, n: Node, assumed: Set<string>): number {
  const src = pinSource(nodes, n, "attack_value");
  if (!src) return 0;
  // walk: a product of constants and one "attack" leaf
  let hasAttack = false;
  const walk = (x: Node | undefined, guard = 0): number | null => {
    if (!x || guard > 12) return null;
    const t = typeOf(x);
    const p = paramsOf(x);
    const pin = (name: string): number | null => {
      const s = pinSource(nodes, x, name);
      if (s) return walk(s, guard + 1);
      const arg = x.in_data_args?.[name];
      return typeof arg === "number" ? arg : null;
    };
    if (t === "NodeGetTargetFloatAttr" || t === "NodeGetFloatAttr" || t === "NodeGetSnapshotProperty") {
      if (p.attr_name !== "attack" || hasAttack) return null;
      hasAttack = true;
      return 1;
    }
    if (t === "NodeBBFloatCalculation") {
      const before = hasAttack;
      const a = pin("data1");
      const afterA = hasAttack;
      const b = pin("data2");
      if (a === null || b === null) return null;
      const op = num(p.operation);
      const aHas = afterA && !before;
      const bHas = hasAttack && !afterA;
      if (op === 1) return a * b;
      if (op === 3) return !bHas && b ? a / b : null;
      // a sum or difference: only of constants (a factor like 1 + 0.05 × stacks)
      if (aHas || bHas) return null;
      return op === 0 ? a + b : op === 2 ? a - b : null;
    }
    return constLeaf(nodes, x, assumed, guard);
  };
  const v = walk(src);
  return v !== null && hasAttack && Number.isFinite(v) && v > 0 ? v : 0;
}

/** Model number of a deviation: from the behaviour name of its combat skill, else from the icon. */
function modelOf(skill: Row | undefined, base: Row): string {
  const m = /^me(\d+)/.exec(str(skill?.a_skill_behavior_name)) ?? /sco_me(\d+)/.exec(str(base.pal_icon));
  return m ? m[1] : "";
}

/** Who gets a buff cast in a behaviour tree: the hit target, the owner (player), else the deviation. */
function castTarget(nodes: Nodes, n: Node): "self" | "enemy" | "deviation" {
  const src = pinSource(nodes, n, "target_uid");
  const l = n.in_data_pin?.target_uid;
  const field = Array.isArray(l) ? str(l[l.length - 1]) : "";
  const t = typeOf(src);
  if (t === "NodeGetSummonOwnerID" || field === "owner_uid") return "self";
  if (t === "NodeGetHolderUid") return "deviation";
  if (field === "target_uid" || field === "victim" || field === "target") return "enemy";
  return "deviation";
}

export interface FoundEffect {
  attr: string;
  target: "self" | "enemy";
  sym: Exclude<Sym, null>;
  duration: number;
  buffId: number;
}

/**
 * Rated effects of the buffs that a behaviour tree casts (and the buffs these cast): changes whose
 * level is the Skill Rating. Changes on the deviation itself are left out; buffs that the deviation
 * holds are followed (they cast the debuff on the hit target, and some of them attack: `held`).
 */
async function ratedEffects(
  ev: BuffEvaluator,
  tree: Nodes,
  seen: Set<string>,
  held: { name: string; nodes: Nodes }[],
): Promise<FoundEffect[]> {
  const out: FoundEffect[] = [];
  const visit = async (buffId: number, target: "self" | "enemy" | "deviation", depth: number) => {
    // the same buff can be cast on the hit target in one tree and on the summon's owner in another
    const key = `${buffId}/${target}`;
    if (!buffId || seen.has(key) || depth > 2) return;
    seen.add(key);
    const [t, info] = await Promise.all([ev.treeOf(buffId, 1), ev.infoOf(buffId, 1)]);
    if (!t) return;
    const nodes = t.nodes as unknown as Nodes;
    if (target === "deviation") held.push({ name: `buff_${buffId}`, nodes });
    const life = num(obj(obj(info).buff_params).life_time, -1);
    const duration = life > 0 ? life : 0;
    for (const id in nodes) {
      const n = nodes[id];
      const type = typeOf(n);
      const p = paramsOf(n);
      if (type === "NodeCastBuffToTarget") {
        const sub = castTarget(nodes, n);
        // a buff of the deviation that casts on its holder keeps the holder
        await visit(num(p.buff_id), sub === "deviation" ? target : sub, depth + 1);
        continue;
      }
      if (target === "deviation") continue;
      if (type === "NodeChangeAttr") {
        const lvl = symOf(nodes, pinSource(nodes, n, "extra_level"));
        if (!lvl || lvl === "formula" || !lvl.perRating) continue;
        for (const c of (p.change_attr as Row[] | undefined) ?? []) {
          // value + extra_value × level; the level is the rating (perRating 1)
          const fixed = num(c.value) + num(c.extra_value) * lvl.fixed;
          const perRating = num(c.extra_value) * lvl.perRating;
          out.push({ attr: str(c.attribute), target, sym: { fixed, perRating }, duration, buffId });
        }
      } else if (type === "NodeChangeAttrInputValue") {
        const v = symOf(nodes, pinSource(nodes, n, "value"));
        if (v === "formula" || (v && v.perRating))
          out.push({ attr: str(p.attribute), target, sym: v, duration, buffId });
      }
    }
  };
  for (const id in tree) {
    const n = tree[id];
    if (typeOf(n) !== "NodeCastBuffToTarget") continue;
    await visit(num(paramsOf(n).buff_id), castTarget(tree, n), 0);
  }
  return out;
}

/** Percent formula of the text that has these numbers (fraction: 0.189 + 0.063 r <-> "18.9+deviation_degree*6.3"). */
const sameNumbers = (a: { fixed: number; perRating: number }, f: { fixed: number; perRating: number }) =>
  Math.abs(Math.abs(a.fixed) * 100 - f.fixed) < 1e-6 && Math.abs(Math.abs(a.perRating) * 100 - f.perRating) < 1e-6;

/** Attributes on the target that make the player's hits stronger when they fall (resistances). */
const REDUCTIONS = /^(ignore_dam_rate|ignore_weak_dam_rate|ignore_crit_dam_rate|element_type_ignore_dam_rate_\w+|attack_type_ignore_dam_rate_\w+)$/;

/**
 * The skill effects of a deviation from its trees, checked against the formulas of its text. A
 * reduction (resistance) counts only on the target (a summoned object casts it on its owner, the
 * deviation, too). When a change of the trees has the numbers of the text, changes with other
 * numbers are left out: they belong to other modes (Pyro Dino: "_pve" trees with Status DMG
 * reduction −18 % − 6 % × rating for 10 s, text and the other trees: Blaze DMG +14.7 % + 4.9 % × rating).
 */
export function skillEffects(found: FoundEffect[], values: string[]): { skill: DeviationSkillEffect[]; textOnly: boolean } {
  const rated = values.map(formulaParts).filter((f): f is NonNullable<typeof f> => !!f && f.perRating !== 0);
  const list = found.filter((f) => !(f.target === "self" && REDUCTIONS.test(f.attr)));
  const out: DeviationSkillEffect[] = [];
  const seen = new Set<string>();
  const used = new Set<number>();
  for (const f of list) {
    const key = `${f.attr}|${f.target}`;
    if (seen.has(key)) continue;
    if (f.sym === "formula") {
      // the battle formula: the numbers of the text, if it has exactly one rated formula
      if (rated.length !== 1) continue;
      const sign = REDUCTIONS.test(f.attr) ? -1 : 1;
      seen.add(key);
      out.push({
        attr: f.attr,
        target: f.target,
        fixed: (sign * rated[0].fixed) / 100,
        perRating: (sign * rated[0].perRating) / 100,
        duration: f.duration,
        from: "text",
        matchesText: true,
        buffId: f.buffId,
      });
      continue;
    }
    seen.add(key);
    const sym = f.sym;
    const i = rated.findIndex((r) => sameNumbers(sym, r));
    if (i >= 0) used.add(i);
    out.push({
      attr: f.attr,
      target: f.target,
      fixed: sym.fixed,
      perRating: sym.perRating,
      duration: f.duration,
      from: "tree",
      matchesText: i >= 0,
      buffId: f.buffId,
    });
  }
  // the trees' own numbers when they match the text, else the text's numbers, else what the trees have
  const treeMatch = out.filter((x) => x.from === "tree" && x.matchesText);
  const fromText = out.filter((x) => x.from === "text");
  const skill = treeMatch.length ? treeMatch : fromText.length ? fromText : out;
  const covered = skill.some((x) => x.from === "text") ? 1 : Math.min(used.size, rated.length);
  return { skill, textOnly: rated.length > covered };
}

/** The default key of an input row ("VK_E" -> "E"). */
const keyName = (vk: string) => vk.replace(/^VK_/, "").replace(/^NUM(\d)$/, "$1");

/**
 * Value of a data pin for a hit of a player skill, per point of Psi Intensity: `skill_power` of the
 * player counts 1, the season coefficient and the PvE rate 1 (assumptions), deviation_degree the rating.
 * `psi` tells whether the value grows with Psi Intensity.
 */
function skillValue(
  nodes: Nodes,
  n: Node | undefined,
  rating: number,
  psi: { used: boolean; scale?: number; pve?: boolean },
  guard = 0,
): number {
  if (!n || guard > 14) return NaN;
  const p = paramsOf(n);
  const pin = (name: string): number => {
    const src = pinSource(nodes, n, name);
    if (src) return skillValue(nodes, src, rating, psi, guard + 1);
    const arg = n.in_data_args?.[name];
    return typeof arg === "number" ? arg : NaN;
  };
  switch (typeOf(n)) {
    case "NodeConstFloat":
    case "NodeConstInt":
      return num(p.value);
    case "NodeIntToFloat":
      return pin("data");
    case "NodeCast":
      return pin("value");
    case "NodeGetSnapshotProperty":
    case "NodeGetTargetFloatAttr":
    case "NodeGetFloatAttr":
      if (p.attr_name !== "skill_power") return NaN;
      psi.used = true;
      // `percent` of the attribute (Voodoo Doll's area: 250 % of Psi Intensity)
      return (psi.scale ?? 1) * (p.percent === undefined ? 1 : num(p.percent) / 100);
    case "NodeGetDeviationAttr":
      return num(p.attr_type) === 1 ? rating : NaN;
    case "NodeGetDeviationDegree":
      return rating;
    case "NodeGetSeasonCoefficient":
      return 1;
    case "NodeGetCombat20FloatData":
      // the rate of the combat system (pve_rate): not in the tables, 1 (assumption)
      psi.pve = true;
      return 1;
    case "NodeBBLoadFloatData": {
      const key = str(p.bb_key);
      if (key === "deviation_degree") return rating;
      if (key === "factor") return 1;
      if (key === "pve_rate") {
        psi.pve = true;
        return 1;
      }
      // a key that the same tree saves (NodeBBSaveFloatData): the value it saves ("powerlevel" = the rating)
      const save = Object.values(nodes).find((x) => typeOf(x) === "NodeBBSaveFloatData" && str(paramsOf(x).bb_key) === key);
      if (!save) return NaN;
      const src = pinSource(nodes, save, "data");
      if (src) return skillValue(nodes, src, rating, psi, guard + 1);
      const arg = save.in_data_args?.data;
      return typeof arg === "number" ? arg : NaN;
    }
    case "NodeBBFloatCalculation": {
      const a = pin("data1");
      const b = pin("data2");
      switch (num(p.operation)) {
        case 0:
          return a + b;
        case 1:
          return a * b;
        case 2:
          return a - b;
        case 3:
          return a / b;
        default:
          return NaN;
      }
    }
    case "NodeCustomCalculate": {
      const vars: Record<string, number> = {};
      for (const k of Object.keys(obj(p.float_param_dict))) vars[k] = pin(`arg_${k}`);
      return evalFormula(str(p.formula), vars);
    }
    default:
      return NaN;
  }
}

/** The node whose event list starts node `id`: its id and the list (the siblings of the node). */
function triggerOf(nodes: Nodes, id: number): { owner: Node; ownerId: number; list: number[] } | null {
  for (const [k, n] of Object.entries(nodes))
    for (const l of Object.values(n.event_action ?? {}))
      if (Array.isArray(l) && l.some((x) => num(x) === id)) return { owner: n, ownerId: Number(k), list: l.map((x) => num(x)) };
  return null;
}

/** The node behind a data pin and its type. */
const pinType = (nodes: Nodes, n: Node | undefined, pin: string): string => typeOf(pinSource(nodes, n, pin));

/**
 * Rhythm and place of a NodeAttack: the field or box that starts it (NodeSpellFieldMissile with
 * multi_hit_target checks every collision_check_interval s for max_fly_time s; a TerrainFollow / linear
 * field moves away from the player; a NodeAttackBox around the holder has a range; a loop repeats it),
 * the missile that carries it (NodeMonsterMissile "trigger", after a field that waits: OnMissileFinish).
 * `life`: seconds the holder lives (a summon), for a loop without an end.
 */
function rhythmOf(nodes: Nodes, attackId: number, life: number): Partial<DeviationHits> & { wait?: number } {
  const out: Partial<DeviationHits> & { wait?: number } = {};
  const t = triggerOf(nodes, attackId);
  if (!t) return out;
  const type = typeOf(t.owner);
  const p = paramsOf(t.owner);
  if (type === "NodeSpellFieldMissile") {
    const info = obj(p.info);
    const every = num(info.collision_check_interval);
    const lifeF = num(info.max_fly_time);
    if (info.multi_hit_target === true && every > 0 && lifeF > every) {
      out.every = every;
      out.ticks = Math.round(lifeF / every);
      const speed = num(info.bullet_speed);
      const size = obj(info.collision_check_box).size;
      if (speed >= MIN_MISSILE_SPEED && Array.isArray(size)) {
        const off = pinSource(nodes, t.owner, "init_pos");
        out.zone = {
          from: typeOf(off) === "NodeCalculateOffsetPos" ? num(paramsOf(off).offset_length) : 0,
          speed,
          half: num(size[0]) / 2,
        };
      }
    }
  } else if (type === "NodeAttackBox") {
    const box = obj(p.box_data);
    const centre = pinSource(nodes, t.owner, "center_pos");
    if (typeOf(centre) === "NodeGetTargetPos" && pinType(nodes, centre, "target_id") === "NodeGetHolderUid") {
      // a box around the holder (a summon at the player): the target must be within its size
      const scale = Array.isArray(box.scale) ? num(box.scale[0]) : 0;
      const far = num(obj(obj(box.simple_check).distance_data).max_distance);
      const r = scale > 0 && far > 0 ? Math.min(scale, far) : scale || far;
      if (r > 0) out.range = r;
    } else if (typeOf(centre) === "NodeMonsterMissile") {
      // the box at the missile's arrival: the missile flies from the holder to the target
      const info = obj(paramsOf(centre).info);
      out.flight = { speed: num(info.bullet_speed), acc: Math.max(0, num(info.bullet_acc)) };
      const field = pinSource(nodes, centre, "init_pos");
      if (typeOf(field) === "NodeSpellFieldMissile") out.wait = num(obj(paramsOf(field).info).max_fly_time);
    }
    // a loop that opens the box again
    const loop = triggerOf(nodes, t.ownerId);
    const lt = typeOf(loop?.owner);
    if (loop && (lt === "NodeBuffLoopTask" || lt === "NodeLoopTask")) {
      const lp = paramsOf(loop.owner);
      const every = num(lp.loop_time);
      const total = num(lp.total_time);
      const span = total > 0 ? total : life;
      if (every > 0 && span > 0) {
        out.every = every;
        out.ticks = Math.max(1, Math.floor(span / every) + (total > 0 && lp.start_trigger === true ? 1 : 0));
      }
    }
  }
  return out;
}

/**
 * The debuffs of a NodeAttack on the hit unit: the NodeCastBuffToTarget next to it (same event list) whose
 * target is the unit of the hit, and those behind a buff check of the player (the summon's owner) next to it.
 */
function debuffCastsOf(nodes: Nodes, attackId: number): { buffId: number; ifPlayerBuff?: number }[] {
  const t = triggerOf(nodes, attackId);
  if (!t) return [];
  const out: { buffId: number; ifPlayerBuff?: number }[] = [];
  const onHit = (n: Node | undefined) =>
    typeOf(n) === "NodeCastBuffToTarget" && pinType(nodes, n, "target_uid") === "NodeBreakHitInfo" ? num(paramsOf(n).buff_id) : 0;
  for (const id of t.list) {
    const n = nodes[String(id)];
    const b = onHit(n);
    if (b) out.push({ buffId: b });
    const type = typeOf(n);
    if ((type === "NodeBuffCheckerTask" || type === "NodeCheckerTask") && pinType(nodes, n, "target_id") === "NodeGetSummonOwnerID") {
      const conds = Array.isArray(paramsOf(n).condition) ? (paramsOf(n).condition as Value[]) : [];
      const check = conds.map(obj).find((c) => c.type === "buff_checker" && obj(c.params).exist !== false);
      if (!check) continue;
      for (const x of n.event_action?.True ?? []) {
        const cb = onHit(nodes[String(num(x))]);
        if (cb) out.push({ buffId: cb, ifPlayerBuff: num(obj(check.params).buff_id) });
      }
    }
  }
  return out;
}

/** The debuffs of the hits with their changes by rating (only the changes of the buff itself). */
async function skillDebuffs(ev: BuffEvaluator, casts: { buffId: number; ifPlayerBuff?: number }[]): Promise<DeviationSkillDebuff[]> {
  const out: DeviationSkillDebuff[] = [];
  for (const c of casts) {
    const info = await ev.infoOf(c.buffId, 1);
    const life = num(obj(obj(info).buff_params).life_time, -1);
    const effects: AttrEffect[][] = [];
    for (const r of DEVIATION_RATINGS) {
      const e = await ev.evaluateDeviation(c.buffId, 1, r);
      effects.push(
        e.effects
          .filter((x) => !x.source || x.source.startsWith(`${c.buffId}:`))
          .map((x) => ({ ...x, target: "enemy" as const, duration: life > 0 ? life : x.duration })),
      );
    }
    out.push({ buffId: c.buffId, effects, duration: life > 0 ? life : 0, ...(c.ifPlayerBuff ? { ifPlayerBuff: c.ifPlayerBuff } : {}) });
  }
  return out;
}

/**
 * The hits of a tree: the NodeAttacks with the attack value of the first (Psi Intensity × a constant at a
 * rating), their rhythm (rhythmOf) and their debuffs. null: no hit whose value the calculator can read.
 */
async function treeHits(ev: BuffEvaluator, nodes: Nodes, life: number): Promise<{ hits: DeviationHits | null; unread: boolean }> {
  const ids = Object.keys(nodes).filter((k) => /^Node(Durative)?Attack$/.test(typeOf(nodes[k])));
  if (!ids.length) return { hits: null, unread: false };
  const firstId = Number(ids[0]);
  const first = nodes[ids[0]];
  const valuePin = (n: Node | undefined) => {
    const l = n?.in_data_pin?.attack_value;
    return Array.isArray(l) && l.length ? num(l[0]) : -1;
  };
  // several hits of one cast: NodeAttacks with the same value, each carried by its own missile or field
  // (Butterfly Swarm: 5 missiles, 5 fields, 5 attacks); other NodeAttacks are branches (an element that
  // cycles, another path): one hit, the rest is not read
  const carried = (k: string) => /Missile$/.test(typeOf(triggerOf(nodes, Number(k))?.owner));
  const same = ids.filter((k) => valuePin(nodes[k]) === valuePin(first) && carried(k));
  const attacks = carried(ids[0]) && same.length > 1 ? same.length : 1;
  const others = ids.length > attacks;
  const src = pinSource(nodes, first, "attack_value");
  // per point of Psi Intensity: the slope (a flat part of a formula, "pvp_rate × pvp_damage", drops out)
  const psi = { used: false, pve: false, scale: 1 };
  const perPsi = DEVIATION_RATINGS.map((r) => {
    psi.scale = 1;
    const one = skillValue(nodes, src, r, psi);
    psi.scale = 2;
    const two = skillValue(nodes, src, r, psi);
    return Math.round((two - one) * 1e9) / 1e9;
  });
  if (!psi.used || !perPsi.every((x) => Number.isFinite(x) && x > 0)) return { hits: null, unread: true };
  const unread = others;
  const { wait, ...rhythm } = rhythmOf(nodes, firstId, life);
  const debuffs = await skillDebuffs(ev, debuffCastsOf(nodes, firstId));
  return {
    hits: {
      count: attacks,
      perPsi,
      attackType: num(paramsOf(first).formula_attack_type),
      element: num(paramsOf(first).element_type),
      assumed: psi.pve ? ["factor", "pve_rate"] : ["factor"],
      ...rhythm,
      ...(wait ? { start: wait } : {}),
      ...(debuffs.length ? { debuffs } : {}),
    },
    unread,
  };
}

/**
 * The server AI's choice of a summon's behaviours (an assumption: the AI trees bt_sco_* are only on the
 * server). Per AI (`summon_data.ai_file`), the behaviours of its list in `ai_behavior_map` that the
 * calculator runs, in order: without `after` once when the summon appears; with `after` from the end of
 * that behaviour on (the length of its steps). `everyValue`: index of skill_value_desc with the seconds
 * between two casts (the AI decides the rhythm; the skill text says it), else the behaviour's `cd` when
 * it has one. `partial`: the summon does more than these behaviours show (not counted). The trees, their
 * starts, the hits, the range and the life come from the game files (summonRuns). See docs/research.md,
 * "Summons of the skills".
 */
export const SUMMON_AI: Record<string, { behavior: string; after?: string; everyValue?: number; partial?: boolean }[]> = {
  // Voodoo Doll: born_bigskil_pve attaches the doll to the player and casts buff 5500104703 on it (its loop
  // of hits: every 1 s an area of 20 m, 5 targets)
  bt_sco_me47_curse_bigskill_pve: [{ behavior: "born_bigskil_pve" }],
  // Snow Sprite: me58_bigskill_attack_ice_pve when it appears, then me58_bigskill_attack_bigice_pve every
  // {4} = 5 s (a field that waits 5 s, then an ice orb to the target). The Ice Crystals ({6} every 3 s,
  // NodeBuffSummon of buff 5500105806, which no behaviour of the AI casts; each costs 4.5 Deviant Power,
  // buff 550005808) are not counted
  bt_sco_me58_snow_bigskill_pve: [
    { behavior: "me58_bigskill_attack_ice_pve" },
    { behavior: "me58_bigskill_attack_bigice_pve", after: "me58_bigskill_attack_ice_pve", everyValue: 4, partial: true },
  ],
};

/** The cache key of the AI map: AI name -> sub AIs (`ai_file_list`) and behaviours (`behavior_list`). */
export const AI_BEHAVIOR_MAP_KEY = "behavior/ai_behavior_map";

/** A behaviour of a summon (behavior/<folder>/<name>): its length (all steps) and cooldown, its trees. */
export interface SummonBehavior {
  name: string;
  length: number;
  cd: number;
  /** The logic trees that the behaviour starts (EffectCreateLogicTreeNPC), with the seconds of their start. */
  trees: { tree: string; start: number }[];
}

/**
 * Read a summon's behaviour. Its steps run from `base_info.start_step` along their transitions, each step
 * plays its timeline; an effect belongs to the timeline whose `effect_keys` name it and comes at its
 * `time_rate` × the timeline's length after the start of that step.
 */
export function summonBehavior(b: Row, name: string): SummonBehavior {
  const timelines = obj(b.timeline_list);
  const steps = obj(b.step_list);
  const offsets = new Map<string, number>();
  let at = 0;
  const seen = new Set<string>();
  for (let sid = str(obj(b.base_info).start_step); sid && steps[sid] !== undefined && !seen.has(sid); ) {
    seen.add(sid);
    const step = obj(steps[sid]);
    const tl = str(step.timeline);
    if (!offsets.has(tl)) offsets.set(tl, at);
    at += num(obj(timelines[tl]).length);
    sid = Object.keys(obj(Object.values(obj(step.transition))[0]))[0] ?? "";
  }
  // a behaviour without steps: its first timeline
  const first = Object.keys(timelines)[0];
  if (!offsets.size && first) {
    offsets.set(first, 0);
    at = num(obj(timelines[first]).length);
  }
  const timelineOf = (key: string) =>
    Object.keys(timelines).find((t) => {
      const keys = obj(timelines[t]).effect_keys;
      return Array.isArray(keys) && keys.some((k) => String(k) === key);
    }) ?? first;
  const names = Array.isArray(b.logic_tree_data) ? (b.logic_tree_data as Value[]).map(str) : [];
  const trees: { tree: string; start: number }[] = [];
  for (const [key, v] of Object.entries(obj(b.effect_list))) {
    const e = obj(v);
    if (e.type !== "EffectCreateLogicTreeNPC" && e.type !== "EffectCreateLogicTree") continue;
    const tree = names.find((t) => t.endsWith(`_${name}_${str(obj(e.params).tree_name)}`));
    if (!tree) continue;
    const tl = timelineOf(key);
    trees.push({ tree, start: (offsets.get(tl ?? "") ?? 0) + num(e.time_rate) * num(obj(timelines[tl ?? ""]).length) });
  }
  trees.sort((x, y) => x.start - y.start || names.indexOf(x.tree) - names.indexOf(y.tree));
  return { name, length: at, cd: num(obj(b.base_info).cd), trees };
}

/** The behaviours that an AI can use: its own list and those of its sub AIs (ai_behavior_map). */
export function aiBehaviors(map: Row, ai: string, seen = new Set<string>()): string[] {
  if (seen.has(ai)) return [];
  seen.add(ai);
  const entry = obj(map[ai]);
  const own = Array.isArray(entry.behavior_list) ? (entry.behavior_list as Value[]).map(str) : [];
  const subs = Array.isArray(entry.ai_file_list) ? (entry.ai_file_list as Value[]).map(str) : [];
  return [...new Set([...own, ...subs.flatMap((s) => aiBehaviors(map, s, seen))])];
}

/**
 * The folders of a summon's behaviours (game_common/data/behavior/<folder>/): the name of its animation
 * graph (`anim_graph_path`, e.g. sco_me03_bigskill), else of its model (`model_path`).
 */
export function summonFolders(data: Row): string[] {
  const base = (p: Value | undefined, ext: RegExp) => str(p).split("/").pop()!.replace(ext, "");
  return [...new Set([base(data.anim_graph_path, /\.animgraph$/), base(data.model_path, /\.gim$/)].filter(Boolean))];
}

/** One tree of a summon that the calculator runs: the start from the summon (s) and the rhythm. */
export interface SummonRun {
  tree: string;
  start: number;
  every?: number;
  partial?: boolean;
}

/**
 * The trees that a skill's summon runs (NodeTaskSummon's `summon_data`): its AI's behaviours
 * (ai_behavior_map, behavior/<folder>/<name>) in the order of SUMMON_AI. `partial`: the AI is not in
 * SUMMON_AI, a behaviour is missing, or another behaviour of the AI has hits (NodeAttack) that are not run.
 */
export async function summonRuns(
  getTable: GetTable,
  data: Row,
  values: string[],
): Promise<{ runs: SummonRun[]; partial: boolean }> {
  const ai = str(data.ai_file);
  const plan = SUMMON_AI[ai];
  const map = obj((await getTable(AI_BEHAVIOR_MAP_KEY).catch(() => null)) as Value);
  if (!plan || map[ai] === undefined) return { runs: [], partial: true };
  const list = aiBehaviors(map, ai);
  const folders = summonFolders(data);
  const read = async (name: string): Promise<SummonBehavior | null> => {
    for (const f of folders) {
      const b = (await getTable(`behavior/${f}/${name}`).catch(() => null)) as Value;
      if (b) return summonBehavior(obj(b), name);
    }
    return null;
  };
  let partial = false;
  const behaviors = new Map<string, SummonBehavior>();
  for (const name of list) {
    const b = await read(name);
    if (b) behaviors.set(name, b);
  }
  // when each planned behaviour starts (s from the summon)
  const begin = new Map<string, number>();
  const runs: SummonRun[] = [];
  for (const step of plan) {
    const b = behaviors.get(step.behavior);
    const after = step.after === undefined ? 0 : begin.has(step.after) ? begin.get(step.after)! + behaviors.get(step.after)!.length : NaN;
    if (!b || !Number.isFinite(after)) {
      partial = true;
      continue;
    }
    begin.set(b.name, after);
    const text = step.everyValue !== undefined ? Number(values[step.everyValue]) : NaN;
    const every = Number.isFinite(text) && text > 0 ? text : b.cd > 0 ? b.cd : undefined;
    for (const t of b.trees)
      runs.push({ tree: t.tree, start: after + t.start, ...(every ? { every } : {}), ...(step.partial ? { partial: true } : {}) });
  }
  // a behaviour of the AI with hits that the plan does not run
  const planned = new Set(plan.map((p) => p.behavior));
  for (const [name, b] of behaviors) {
    if (planned.has(name)) continue;
    for (const t of b.trees) {
      const nodes = nodesOf((await getTable(`tree/${t.tree}`).catch(() => null)) as Value);
      if (Object.values(nodes).some((n) => typeOf(n) === "NodeAttack" || typeOf(n) === "NodeDurativeAttack")) partial = true;
    }
  }
  return { runs, partial };
}

/** Longest life of a summon in the simulation (s): a summon of 2222 s lasts the whole fight. */
const SUMMON_LIFE_CAP = 3600;


/** The hits of a summon's tree; a tree that casts a buff on the summon itself: the hits of the buff's tree. */
async function summonHits(getTable: GetTable, ev: BuffEvaluator, tree: string, life: number): Promise<DeviationHits[]> {
  const nodes = nodesOf((await getTable(`tree/${tree}`).catch(() => null)) as Value);
  const own = await treeHits(ev, nodes, life);
  if (own.hits) return [own.hits];
  const out: DeviationHits[] = [];
  for (const n of Object.values(nodes)) {
    if (typeOf(n) !== "NodeCastBuffToTarget" || pinType(nodes, n, "target_uid") !== "NodeGetHolderUid") continue;
    const bt = await ev.treeOf(num(paramsOf(n).buff_id), 1);
    if (!bt) continue;
    const h = await treeHits(ev, bt.nodes as unknown as Nodes, life);
    if (h.hits) out.push(h.hits);
  }
  return out;
}

/** Attributes of moving and of defence (not in the damage model). */
const MOVE_ATTRS = /^(move_speed|walk_speed|run_speed|sprint_speed|jump_height|switch_immune_falling)/;
const DEFENCE_ATTRS = /^(ignore_dam_rate|max_hp|hp|shield|heal|damage_reduce)/;

/**
 * Why a skill is only text (keys of SKILL_NOTES): a summon without known trees, only movement or defence,
 * areas and fields without a hit the calculator reads, or no effect on the damage at all.
 */
function textReasons(skill: DeviationActive, nodeTypes: Set<string>): string[] {
  const attrs = skill.effects[4] ?? [];
  if (nodeTypes.has("NodeTaskSummon") || nodeTypes.has("NodeSummon")) return ["summon"];
  if (attrs.length && attrs.every((e) => MOVE_ATTRS.test(e.attr))) return ["movement"];
  if (
    nodeTypes.has("NodeAddShield") ||
    nodeTypes.has("NodeActiveShield") ||
    nodeTypes.has("NodeHeal") ||
    (attrs.length > 0 && attrs.every((e) => DEFENCE_ATTRS.test(e.attr) || MOVE_ATTRS.test(e.attr) || e.bucket === "other"))
  )
    return ["defence"];
  if (skill.partial || nodeTypes.has("NodeAttackBox") || nodeTypes.has("NodeDurativeAttackBox")) return ["area"];
  return ["noEffect"];
}

/** The battle skill and the ultimate of a deviation. */
async function activeSkills(
  getTable: GetTable,
  ev: BuffEvaluator,
  id: string,
  skillRow: Row | undefined,
  active: Table,
  inputs: { battle: Row | null; ultimate: Row | null },
): Promise<DeviationActive[]> {
  const out: DeviationActive[] = [];
  for (const [kind, field] of [
    ["battle", "a_skill_behavior_name"],
    ["ultimate", "b_skill_behavior_name"],
  ] as const) {
    const behavior = str(skillRow?.[field]);
    if (!behavior) continue;
    const rows = Object.values(active).filter((r) => str(r?.behavior_name) === behavior);
    const row = rows.find((r) => num(r?.combat_skill_id) === Number(id)) ?? rows[0];
    if (!row) continue;
    const input = inputs[kind];
    const b = obj((await getTable(`behavior/player/${behavior}`).catch(() => null)) as Value);
    const info = obj(b.base_info);
    const timeline = obj(Object.values(obj(b.timeline_list))[0]);
    const length = num(timeline.length);
    // the hands are hidden or shooting is disabled from the start until the last "visible" / "enable"
    let busy = 0;
    let blocked = false;
    // the weapon comes back with the take-out behaviour (CmdSetHandHoldVisible → show_hand_with_behavior →
    // take_out_hide_slot_with_behavior: a hold change "take_out", action_type 45) when it was hidden and a
    // "visible" effect with use_take_out_behavior (default true) shows it again; a hide with it and `reset`
    // shows it that way at the end of the behaviour (EffectHandHoldVisible._reset)
    let hidden = false;
    let hideTakeOut = false;
    let redraw: number | undefined;
    const marks = Object.values(obj(b.effect_list))
      .map((e) => obj(e))
      .sort((x, y) => num(x.time_rate) - num(y.time_rate));
    for (const e of marks) {
      const prm = obj(e.params);
      if (e.type === "EffectShootDisable" || e.type === "EffectHandHoldVisible") {
        const off = e.type === "EffectShootDisable" ? prm.disable === true : prm.visible === false;
        if (off) blocked = true;
        else if (blocked) busy = Math.max(busy, num(e.time_rate) * length);
      }
      if (e.type === "EffectHandHoldVisible") {
        const takeOut = prm.use_take_out_behavior !== false;
        if (prm.visible === false) {
          hidden = true;
          if (takeOut && prm.reset !== false) hideTakeOut = true;
        } else if (hidden && takeOut && redraw === undefined) redraw = num(e.time_rate) * length;
      }
    }
    if (redraw === undefined && hideTakeOut) redraw = length;
    if (blocked && !busy) busy = length;
    const cdType = num(row.skill_cd_type);
    const values = Array.isArray(row.skill_value_desc) ? (row.skill_value_desc as Value[]).map(str) : [];
    const skill: DeviationActive = {
      kind,
      behavior,
      name: row.skill_name ?? "",
      text: row.skill_desc ?? "",
      values,
      label: input?.attr_detail ?? "",
      defaultKey: input ? keyName(str(input.normal_key)) : "",
      cd: num(info.cd),
      charges: info.can_reuse === true ? Math.max(1, num(info.max_reuse_times, 1)) : 1,
      energy: cdType === 3,
      length,
      busy,
      hits: null,
      moreHits: [],
      ...(redraw !== undefined ? { redraw } : {}),
      buffIds: [],
      keywordEvents: [],
      refill: 0,
      effects: DEVIATION_RATINGS.map(() => []),
      duration: 0,
      partial: false,
      status: "text",
      notes: [],
    };
    const notes = new Set<string>();
    const nodeTypes = new Set<string>();
    // the logic trees of the skill: hits on a target, buffs on the player, a summon
    const trees = Array.isArray(b.logic_tree_data) ? (b.logic_tree_data as Value[]).map(str) : [];
    const buffs = new Set<number>();
    for (const name of trees) {
      const nodes = nodesOf((await getTable(`tree/${name}`).catch(() => null)) as Value);
      const start = treeStart(marks, behavior, name, length);
      for (const nid in nodes) {
        const n = nodes[nid];
        const t = typeOf(n);
        nodeTypes.add(t);
        if (t === "NodeCastBuffToTarget") {
          const target = castTarget(nodes, n);
          if (target === "self" || target === "deviation") buffs.add(num(paramsOf(n).buff_id));
          // a debuff of a hit: with the hits (treeHits); others are not read
          else if (pinType(nodes, n, "target_uid") !== "NodeBreakHitInfo") skill.partial = true;
        } else if (t === "NodeAddAmmunition") {
          skill.refill = Math.max(skill.refill, num(paramsOf(n).value_type) === 2 ? num(paramsOf(n).value) / 100 : 0);
        } else if (t === "NodeTriggerKeywordEvent") {
          skill.keywordEvents.push({ id: num(paramsOf(n).keyword_event_id), at: start });
        } else if (t === "NodeTaskSummon") {
          // a summon: the trees of its AI's behaviours (summonRuns), its life from summon_data
          const data = obj(paramsOf(n).summon_data);
          const { runs, partial } = await summonRuns(getTable, data, values);
          if (partial) skill.partial = true;
          const life = Math.min(SUMMON_LIFE_CAP, num(data.duration) > 0 ? num(data.duration) : SUMMON_LIFE_CAP);
          let found = false;
          for (const run of runs) {
            if (run.partial) skill.partial = true;
            const every = run.every ?? NaN;
            const groups = await summonHits(getTable, ev, run.tree, life - run.start);
            for (const g of groups) {
              found = true;
              const h: DeviationHits = { ...g, start: start + run.start + (g.start ?? 0), summon: true };
              if (h.assumed.includes("pve_rate")) notes.add("pveRate");
              if (Number.isFinite(every) && every > 0 && !g.every) {
                h.every = every;
                h.ticks = Math.max(1, Math.floor((life - run.start) / every));
                notes.add("aiRhythm");
              }
              if (skill.hits) skill.moreHits.push(h);
              else skill.hits = h;
            }
          }
          if (found) {
            notes.add("summonTrees");
            notes.add("summonLife");
          } else skill.partial = true;
          if (found && skill.moreHits.concat(skill.hits ? [skill.hits] : []).some((x) => x.range)) notes.add("range");
        } else if (/Summon|Trap|Field|Box/.test(t) && !/Missile/.test(t)) skill.partial = true;
      }
      const th = await treeHits(ev, nodes, 0);
      if (th.unread) skill.partial = true;
      if (th.hits) {
        const h: DeviationHits = {
          ...th.hits,
          start: start + (th.hits.start ?? 0),
          flight: th.hits.flight ?? missileFlight(nodes),
          ...targetRange(nodes),
        };
        if (h.zone) notes.add("zone");
        if (h.assumed.includes("pve_rate")) notes.add("pveRate");
        if (skill.hits) skill.moreHits.unshift(skill.hits);
        skill.hits = h;
      }
    }
    // buffs on the player: "owner" of the summon in a player tree is the holder, the player
    for (const buffId of buffs) {
      if (!buffId) continue;
      skill.buffIds.push(buffId);
      const [infoB, tree] = await Promise.all([ev.infoOf(buffId, 1), ev.treeOf(buffId, 1)]);
      const life = num(obj(obj(infoB).buff_params).life_time, -1);
      if (life > 0) skill.duration = Math.max(skill.duration, life);
      for (const nid in tree?.nodes ?? {}) {
        const n = (tree!.nodes as unknown as Nodes)[nid];
        if (typeOf(n) === "NodeAddAmmunition" && num(paramsOf(n).value_type) === 2)
          skill.refill = Math.max(skill.refill, num(paramsOf(n).value) / 100);
      }
      for (const [i, r] of DEVIATION_RATINGS.entries()) {
        const e = await ev.evaluateDeviation(buffId, 1, r);
        if (e.unresolved) skill.partial = true;
        skill.effects[i].push(...e.effects);
      }
    }
    if (skill.redraw !== undefined) notes.add("redraw");
    const groups = [...(skill.hits ? [skill.hits] : []), ...skill.moreHits];
    const counts =
      groups.length > 0 ||
      skill.refill > 0 ||
      skill.effects.some((l) => l.some((e) => inModel(e) || e.attr === "non_weak_convert_to_weak_rate"));
    const assumed = [...notes].filter((x) => x !== "redraw");
    skill.status = !counts ? "text" : assumed.length ? "assumed" : "sim";
    skill.notes = counts ? [...notes] : textReasons(skill, nodeTypes);
    out.push(skill);
  }
  return out;
}

/** The attack factor (× Psi Intensity) per level of a combat unit (combat_inherit_property_data). */
function inheritOf(table: Table, unitNo: string): { level: number; factor: number }[] {
  if (unitNo.length < 9) return [];
  const prefix = unitNo.slice(0, 6);
  const out: { level: number; factor: number }[] = [];
  for (const k in table) {
    if (k.length !== unitNo.length || !k.startsWith(prefix)) continue;
    const m = /^\s*(\d+(?:\.\d+)?)\s*\*\s*skill_power\s*$/.exec(str(table[k].attack));
    if (!m) continue;
    out.push({ level: Number(k.slice(6, 9)), factor: Number(m[1]) });
  }
  return out.sort((a, b) => a.level - b.level);
}

/**
 * Load the combat deviations and their traits. `treeKeys`: the cache keys of the behaviour trees
 * ("tree/behavior_sco_me01_attack_attack", …); without them the deviations have no tree effects.
 */
export async function loadDeviations(
  getTable: GetTable,
  ev: BuffEvaluator,
  treeKeys: string[] = [],
): Promise<DeviationData> {
  const [configs, bases, skills, qualities, types, inherit, npcs, charProps, active, inputMap, templates, scripts] = (await Promise.all(
    [
      "data/deviation_combat_config_data",
      "data/deviation_base_data",
      "data/deviation_combat_skill_data",
      "data/deviation_quality_data",
      "data/deviation_type_data",
      "data/combat_inherit_property_data",
      "data/unit_data/base_npc_data",
      "data/char_property_data",
      "data/character_active_skill_data",
      "client/pc_input_map_config",
      "client/season_template_data",
      "data/season_script_data",
    ].map((n) => getTable(n).catch(() => ({}))),
  )) as Table[];
  // the rows of the key settings for the deviation's battle skill and ultimate (异常物战技, 异常物绝招)
  const inputRow = (raw: string) => Object.values(inputMap).find((r) => rawText(r?.attr_detail) === raw) ?? null;
  const inputs = { battle: inputRow("异常物战技"), ultimate: inputRow("异常物绝招") };

  // one deviation per name: the lowest config id of the 990… range first, the others are variants:
  // 999… are the items found in the world (the same skills; older texts of the automatic attack),
  // 991… copies without battle skill and ultimate that no item or scenario list names (research.md)
  const ids = Object.keys(configs)
    .filter((k) => num(bases[k]?.deviation_type) === COMBAT_TYPE && configs[k]?.normal_skill_desc !== undefined)
    .sort((a, b) => Number(!a.startsWith("990")) - Number(!b.startsWith("990")) || Number(a) - Number(b));
  const byName = new Map<string, string[]>();
  for (const k of ids) {
    const n = rawText(bases[k].name) || k;
    byName.set(n, [...(byName.get(n) ?? []), k]);
  }

  const levels = new Set<number>();
  const list: CombatDeviation[] = [];
  for (const [, group] of byName) {
    const id = group[0];
    const c = configs[id];
    const b = bases[id];
    const model = modelOf(skills[id], b);
    const values = Array.isArray(c.normal_skill_val_desc) ? (c.normal_skill_val_desc as Value[]).map(str) : [];
    // behaviour trees of the automatic attack
    const trees = model
      ? treeKeys.filter((k) => k.startsWith(`${BEHAVIOR_PREFIX}${model}_`) && !NOT_AUTO_ATTACK.test(k)).sort()
      : [];
    const found: FoundEffect[] = [];
    const attacks: DeviationAttack[] = [];
    const seen = new Set<string>();
    const hits = new Set<string>();
    for (const key of trees) {
      const tree = await getTable(key).catch(() => null);
      if (!tree) continue;
      const nodes = nodesOf(tree);
      const held: { name: string; nodes: Nodes }[] = [];
      found.push(...(await ratedEffects(ev, nodes, seen, held)));
      for (const src of [{ name: key.slice(5), nodes }, ...held]) {
        for (const nid in src.nodes) {
          const n = src.nodes[nid];
          const t = typeOf(n);
          if (t !== "NodeAttack" && t !== "NodeDurativeAttack") continue;
          const p = paramsOf(n);
          const assumed = new Set<string>();
          const multiplier = attackValueOf(src.nodes, n, assumed);
          const sig = `${num(p.formula_attack_type)}/${num(p.element_type)}/${multiplier}`;
          if (hits.has(sig)) continue; // the same hit in two branches or trees
          hits.add(sig);
          attacks.push({
            tree: src.name,
            attackType: num(p.formula_attack_type),
            element: num(p.element_type),
            keyword: num(p.keyword),
            multiplier,
            assumed: [...assumed].sort(),
          });
        }
      }
    }
    const { skill, textOnly } = skillEffects(found, values);
    // battle skill (a_skill) and ultimate (b_skill) of the player with this deviation
    const playerSkills = await activeSkills(getTable, ev, id, skills[id], active, inputs);
    const unitNo = str(obj(npcs[str(b.unit_id)]).combat_unit_no);
    const inh = inheritOf(inherit, unitNo);
    for (const x of inh) levels.add(x.level);
    const roles: DeviationRole[] = [];
    if (attacks.length) roles.push("damage");
    if (skill.length) roles.push("buff");
    if (!roles.length) roles.push("support");
    const skillRoles: DeviationRole[] = [];
    if (playerSkills.some((x) => x.hits)) skillRoles.push("damage");
    if (playerSkills.some((x) => x.effects.some((l) => l.some((e) => inModel(e) || e.attr === "non_weak_convert_to_weak_rate"))))
      skillRoles.push("buff");
    if (!skillRoles.length) skillRoles.push("support");
    const sk = obj(skills[id]);
    const raidZoneSkills = (["a_skill_behavior_name", "b_skill_behavior_name"] as const).some(
      (f) => sk[`${f}_pvp`] !== undefined && str(sk[`${f}_pvp`]) !== str(sk[f]),
    );
    list.push({
      id,
      name: b.name ?? id,
      icons: [str(b.pal_icon)].filter(Boolean),
      model,
      roles,
      normal: { name: c.normal_skill_name ?? "", text: c.normal_skill_desc ?? "", values },
      control: { name: c.control_skill_name ?? "", text: c.control_skill_desc ?? "" },
      skills: playerSkills,
      skill,
      textOnly,
      attacks,
      inherit: inh,
      variants: group.slice(1),
      powerRegen: num(b.containment_recover_base),
      skillRoles,
      raidZoneSkills,
    });
  }
  list.sort((a, b) => Number(a.id) - Number(b.id));

  // traits of the types "Combat" and "Skill" with a buff
  const names = list.map((d) => ({ id: d.id, raw: rawText(d.name) }));
  const traits: DeviationTrait[] = [];
  const pending: Promise<void>[] = [];
  for (const k in qualities) {
    const q = qualities[k];
    const type = num(q?.type);
    const buffId = num(q?.buff_id);
    if (!TRAIT_TYPES.includes(type) || !buffId) continue;
    const name = q.quality_name ?? k;
    // "Lonewolf's Whisper - Lunar Oracle": only for that deviation; the exclusive skills 385MM0xxx
    // ("(Exclusive)" in the text) belong to the model MM (Butterfly's Emissary 01, Pyro Dino 30)
    const raw = rawText(name);
    const exclusive = /^385(\d\d)0\d{3}$/.exec(String(buffId));
    const owner = exclusive
      ? list.find((d) => d.model === exclusive[1])
      : names.find((d) => d.raw && raw.startsWith(d.raw) && raw.length > d.raw.length);
    const t: DeviationTrait = {
      id: k,
      name,
      text: q.effect_str_format ?? q.effect_name ?? "",
      type,
      typeName: types[String(type)]?.type_name ?? "",
      quality: num(q.quality),
      group: num(q.group),
      buffId,
      effect: { kind: "text", effects: [], unresolved: false },
      only: owner?.id ?? null,
    };
    traits.push(t);
    pending.push(
      ev.treeOf(buffId, 1).then((tree) => {
        if (Object.values(tree?.nodes ?? {}).some((n) => (n as Node).effect_params?.type === "NodeBuffDeviationContainment"))
          t.power = true;
      }),
    );
    pending.push(
      ev.evaluate(buffId, 1).then((r) => {
        // "the deviation is summoned" holds while it fights at the player's side (the switch of the build)
        const effects = dedupeAlternatives(
          r.effects.map((e) => ({ ...e, conditions: e.conditions.filter((c) => c.id !== "summer_checker") })),
        );
        const auto = effects.some((e) => inModel(e));
        t.effect = { kind: auto ? "auto" : "text", effects, unresolved: r.unresolved };
      }),
    );
  }
  await Promise.all(pending);
  traits.sort((a, b) => a.type - b.type || Number(a.id) - Number(b.id));
  return {
    list,
    byId: new Map(list.map((d) => [d.id, d])),
    traits,
    traitById: new Map(traits.map((t) => [t.id, t])),
    levels: [...levels].sort((a, b) => a - b),
    scenarios: gameScenarios(templates, scripts),
    attrName: (attr: string) => charProps[attr]?.attr_chs_name ?? attr,
  };
}

// ---------------------------------------------------------------- calculation

/** Numbers of the target that a deviation changes (added to the target of the build). */
export type TargetDeltaKey =
  | "damageReduction"
  | ResistElement
  | "weaponResist"
  | "statusResist"
  | "critDmgReduction"
  | "weakspotDmgReduction";

export type TargetDelta = Partial<Record<TargetDeltaKey, number>>;

const ENEMY_ATTR: Record<string, TargetDeltaKey> = {
  ignore_dam_rate: "damageReduction",
  element_type_ignore_dam_rate_physics: "physics",
  element_type_ignore_dam_rate_fire: "blaze",
  element_type_ignore_dam_rate_ice: "frost",
  element_type_ignore_dam_rate_lightning: "shock",
  element_type_ignore_dam_rate_explode: "blast",
  attack_type_ignore_dam_rate_remote: "weaponResist",
  attack_type_ignore_dam_rate_dot: "statusResist",
  ignore_crit_dam_rate: "critDmgReduction",
  ignore_weak_dam_rate: "weakspotDmgReduction",
};

/** The target number that an attribute on the enemy changes (null: not in the damage model). */
export const targetKeyOf = (attr: string): TargetDeltaKey | null => ENEMY_ATTR[attr] ?? null;

/** An effect counts in the damage model: a bucket on the player, or a number of the target. */
export function inModel(e: Pick<AttrEffect, "attr" | "bucket" | "target">): boolean {
  if (e.target === "enemy") return !!targetKeyOf(e.attr) || e.bucket === "vulnerability";
  return e.bucket !== "other";
}

/** The target of a build with the changes of the deviation. */
export function targetWith(t: TargetSpec, d: TargetDelta | null | undefined): TargetSpec {
  if (!d) return t;
  const g = (k: TargetDeltaKey) => d[k] ?? 0;
  return {
    ...t,
    damageReduction: t.damageReduction + g("damageReduction"),
    resist: {
      physics: t.resist.physics + g("physics"),
      blaze: t.resist.blaze + g("blaze"),
      frost: t.resist.frost + g("frost"),
      shock: t.resist.shock + g("shock"),
      blast: t.resist.blast + g("blast"),
    },
    weaponResist: t.weaponResist + g("weaponResist"),
    statusResist: t.statusResist + g("statusResist"),
    critDmgReduction: t.critDmgReduction + g("critDmgReduction"),
    weakspotDmgReduction: t.weakspotDmgReduction + g("weakspotDmgReduction"),
  };
}

/** Key prefix of the settings and own bonuses of a deviation ("deviation"). */
export const DEVIATION_SOURCE = "deviation";
export const skillKey = (i: number): string => `${DEVIATION_SOURCE}:skill:${i}`;
/** Setting of the own hits: on / off and the share of the fight in which the deviation attacks. */
export const OWN_KEY = `${DEVIATION_SOURCE}:own`;
export const traitSourceKey = (id: string): string => `${DEVIATION_SOURCE}:trait:${id}`;

/** The skill effect at a rating as an effect of the calculator (a debuff with a duration: conditional). */
export function skillAttrEffect(s: DeviationSkillEffect, rating: number, i: number): AttrEffect {
  const enemy = s.target === "enemy";
  const vuln = s.attr === "hurt_deepen_rate";
  return {
    attr: s.attr,
    bucket: vuln ? "vulnerability" : enemy ? "other" : bucketOf(s.attr),
    value: s.fixed + s.perRating * rating,
    perStack: 0,
    maxStacks: 0,
    duration: s.duration,
    conditions: enemy ? [{ id: "deviationHit" }] : [],
    target: vuln ? "self" : s.target,
    source: `${s.buffId}:skill${i}`,
  };
}

/** A chosen deviation's own hits: attack per point of Psi Intensity and the kind of hit. */
export interface DeviationOwnDamage {
  /** Attack value of a hit = Psi Intensity × attackPerPsi. */
  attackPerPsi: number;
  attackType: number;
  element: number;
  /** Seconds between two hits (assumption of the user). */
  interval: number;
  /** Assumed values of the attack value ("factor", "stacks"). */
  assumed: string[];
  /** Tree of the hit (for display). */
  tree: string;
}

/** An effect of the chosen deviation (its skill or a trait). */
export interface DeviationEffectInstance {
  key: string;
  /** "skill" or the trait id. */
  owner: string;
  effect: AttrEffect;
  setting: EffectSetting;
  inModel: boolean;
  /** The number of the target it changes, null for a bucket on the player. */
  targetKey: TargetDeltaKey | null;
  /** Average value with the setting (fraction); 0 if not in the model. */
  value: number;
}

/** What the deviation settings of a build need (see builds.ts DeviationState). */
export interface DeviationChoice {
  id: string | null;
  rating: number;
  level: number;
  traits: string[];
  /** Seconds between own hits, as typed ("" = default). */
  interval: string;
  effects: Record<string, EffectSetting>;
  /** Activity Rating 1–5 (balance_degree): the cooldowns of the skills. Missing: 5. */
  activity?: number;
  /** Use of the battle skill and the ultimate (missing: not used). */
  skills?: Partial<Record<DeviationActive["kind"], { use: boolean; timing: SkillTiming | "auto" }>>;
  /** Deviant Power per second, as typed ("" = the deviation's value). */
  power?: string;
  /** The fight starts with full Deviant Power (missing: yes). */
  powerFull?: boolean;
}

export interface DeviationBonuses {
  deviation: CombatDeviation | null;
  effects: DeviationEffectInstance[];
  /** Bucket values on the player (without own bonuses). */
  bonuses: BucketValue[];
  /** Changes of the target's numbers (resistances; negative = more damage). */
  target: TargetDelta;
  own: DeviationOwnDamage | null;
  /** Traits that count (known, allowed for the deviation, one per group, at most MAX_TRAITS). */
  traits: string[];
  /** The skills that the player casts in the simulation (switched on and known). */
  skills: SimSkill[];
  /** How the deviation fights in the scenario's game scenario. */
  mode: DeviationMode;
}

/** The attack factor of a level: the row of the highest level up to it (the lowest row below all). */
export function inheritFactor(d: CombatDeviation, level: number): number {
  let f = d.inherit[0]?.factor ?? 0;
  for (const x of d.inherit) if (x.level <= level) f = x.factor;
  return f;
}

/** Traits that count for a deviation, in the order of the list. */
export function validTraits(data: DeviationData, id: string | null, list: string[]): string[] {
  const out: string[] = [];
  const groups = new Set<number>();
  for (const t of list) {
    const tr = data.traitById.get(t);
    if (!tr || (tr.only && tr.only !== id) || groups.has(tr.group) || out.length >= MAX_TRAITS) continue;
    groups.add(tr.group);
    out.push(t);
  }
  return out;
}

/** Bonuses of a chosen deviation. Settings by effect key (missing = on, always). */
export function deviationBonuses(data: DeviationData, c: DeviationChoice, scenario: Scenario | null = null): DeviationBonuses {
  const d = c.id ? (data.byId.get(c.id) ?? null) : null;
  const empty: DeviationBonuses = { deviation: d, effects: [], bonuses: [], target: {}, own: null, traits: [], skills: [], mode: "skills" };
  if (!d) return empty;
  // the automatic attack, its debuff and the own hits only where the deviation fights on its own;
  // the battle skill and the ultimate only where the player casts them
  const mode = deviationModeOf(data, d, scenario?.game);
  const rating = Math.min(MAX_RATING, Math.max(1, Math.round(c.rating) || MAX_RATING));
  const effects: DeviationEffectInstance[] = [];
  const add = (key: string, owner: string, effect: AttrEffect) => {
    const setting = c.effects[key] ?? defaultSetting(effect);
    const model = inModel(effect);
    const targetKey = effect.target === "enemy" ? targetKeyOf(effect.attr) : null;
    effects.push({ key, owner, effect, setting, inModel: model, targetKey, value: model ? effectValue(effect, setting, scenario) : 0 });
  };
  if (mode === "summon") d.skill.forEach((s, i) => add(skillKey(i), "skill", skillAttrEffect(s, rating, i)));
  const traits = validTraits(data, d.id, c.traits);
  for (const id of traits) {
    const t = data.traitById.get(id)!;
    t.effect.effects.forEach((e, i) => add(`${traitSourceKey(id)}:${i}`, id, e));
  }
  const bonuses: BucketValue[] = [];
  const target: TargetDelta = {};
  for (const x of effects) {
    if (!x.inModel) continue;
    if (x.targetKey) target[x.targetKey] = (target[x.targetKey] ?? 0) + x.value;
    else bonuses.push({ bucket: x.effect.bucket, attr: x.effect.attr, value: x.value });
  }
  const attack = d.attacks.find((a) => a.multiplier > 0 && OWN_ATTACK_TYPES.includes(a.attackType));
  const factor = inheritFactor(d, c.level);
  const typed = Number.parseFloat(c.interval.replace(",", "."));
  const interval = Number.isFinite(typed) && typed > 0 ? Math.max(0.1, typed) : DEFAULT_HIT_INTERVAL;
  // the own hits: off, or attacking only part of the fight (fewer hits: a longer interval)
  const ownSet = c.effects[OWN_KEY];
  const share = ownSet ? (ownSet.on ? Math.min(1, Math.max(0, ownSet.uptime)) : 0) : 1;
  const own =
    mode === "summon" && attack && factor > 0 && share > 0
      ? {
          attackPerPsi: attack.multiplier * factor,
          attackType: attack.attackType,
          element: attack.element,
          interval: interval / share,
          assumed: attack.assumed,
          tree: attack.tree,
        }
      : null;
  return { deviation: d, effects, bonuses, target, own, traits, skills: mode === "skills" ? simSkillsOf(d, c, rating) : [], mode };
}

/** Activity Rating of the game (balance_degree 1–5) and the cooldown factor of the scripts. */
export const DEVIATION_ACTIVITY = [1, 2, 3, 4, 5];
/**
 * Cooldown factor of an Activity Rating: `_calc_cd_time_factor` = balance_degree / 10 + 0.5
 * (dcs_extend/common/deviation_utility, DeviationCalculator); the cooldown of a skill is
 * cd / factor (CompBehavior.get_cd). Activity 5: × 1, activity 1: × 1.67. Skills that need Deviant
 * Power have no cooldown (the factor does not apply to them, CompSkillMgr._merged_extra_cd).
 */
export const cooldownFactor = (activity: number): number =>
  Math.min(5, Math.max(1, Math.round(activity) || 5)) / 10 + 0.5;

/** Seconds of the first hit of a skill after the cast and between its hits (assumptions for data without a timing). */
export const SKILL_HIT_DELAY = 0.5;
/**
 * Keyword procs that the hits of one cast can cause on one target at most, by behaviour, counted for the
 * hits that are not weakspot hits (all hits deal damage and are events; a proc beyond the limit does not
 * happen). OBSERVED in the game, not found in the scripts (docs/research.md, "Stacking";
 * docs/in-game-checks.md): the body hits of Butterfly Swarm (`me01_skill01`, 5 butterflies per target) never
 * triggered the Shrapnel of SN700 - Finale (a cast with 1 head hit and 4 body hits: exactly 1 Reverb stack,
 * several casts; 4 head hits: 4 stacks), so 0 for them. A behaviour that is not listed has no limit.
 */
export const OBSERVED_SKILL_PROCS: Record<string, number> = { me01_skill01: 0 };
export const SKILL_HIT_SPACING = 0.1;

/** A group of hits of a skill as the simulation runs it, at a rating. */
function simHitsOf(a: DeviationActive, h: DeviationHits, rating: number): SimSkillHits {
  const r = Math.min(5, Math.max(1, rating)) - 1;
  const debuffs = (h.debuffs ?? [])
    .map((d) => {
      const target: TargetDelta = {};
      for (const e of d.effects[r] ?? []) {
        const k = targetKeyOf(e.attr);
        if (k) target[k] = (target[k] ?? 0) + effectValue(e, defaultSetting(e));
      }
      return { target, duration: d.duration, ...(d.ifPlayerBuff ? { ifBuff: d.ifPlayerBuff } : {}) };
    })
    .filter((d) => Object.keys(d.target).length > 0 && d.duration > 0);
  return {
    count: h.count,
    attackPerPsi: h.perPsi[r],
    attackType: h.attackType,
    element: h.element,
    ...(OBSERVED_SKILL_PROCS[a.behavior] !== undefined && !h.summon ? { procs: OBSERVED_SKILL_PROCS[a.behavior] } : {}),
    // the tree's start and the missiles' flight (data): the missiles start together and fly alike, so their
    // hits come at the same moment (no spread the data do not give); older data: the assumed timing
    ...(h.start !== undefined
      ? {
          delay: h.start,
          spacing: 0,
          ...(h.flight ? { flight: h.flight } : {}),
          ...(h.range ? { range: h.range } : {}),
        }
      : { delay: SKILL_HIT_DELAY, spacing: SKILL_HIT_SPACING }),
    ...(h.every && h.ticks && h.ticks > 1 ? { every: h.every, ticks: h.ticks } : {}),
    ...(h.zone ? { zone: h.zone } : {}),
    ...(debuffs.length ? { debuffs } : {}),
  };
}

/** A skill as the simulation runs it: cooldown with the Activity Rating, hits, buff window at the rating. */
export function simSkillOf(
  a: DeviationActive,
  rating: number,
  activity: number,
  timing: SkillTiming | "auto",
  power: { perSecond: number; full: boolean },
): SimSkill {
  const effects = a.effects[Math.min(5, Math.max(1, rating)) - 1] ?? [];
  const buckets: Partial<Record<ModelBucket, number>> = {};
  const target: TargetDelta = {};
  let weakspot = 0;
  let duration = a.duration;
  let targetDuration = 0;
  for (const e of effects) {
    const v = effectValue(e, defaultSetting(e));
    if (e.attr === "non_weak_convert_to_weak_rate") {
      // percent units: 100 = every hit on a weakspot
      weakspot = Math.max(weakspot, Math.min(1, Math.max(0, e.value / 100)));
      duration = Math.max(duration, e.duration);
      continue;
    }
    if (e.target === "enemy") {
      const k = targetKeyOf(e.attr);
      if (k) {
        target[k] = (target[k] ?? 0) + v;
        targetDuration = Math.max(targetDuration, e.duration);
      } else if (e.bucket === "vulnerability") buckets.vulnerability = (buckets.vulnerability ?? 0) + v;
      continue;
    }
    if (e.bucket === "other") continue;
    buckets[e.bucket] = (buckets[e.bucket] ?? 0) + v;
    duration = Math.max(duration, e.duration);
  }
  const hasWindow = weakspot > 0 || Object.keys(buckets).length > 0 || Object.keys(target).length > 0;
  return {
    kind: a.kind,
    cd: a.energy ? 0 : a.cd / cooldownFactor(activity),
    charges: a.charges,
    energy: a.energy ? { max: 100, start: power.full ? 100 : 0, perSecond: power.perSecond } : null,
    busy: a.busy,
    ...(a.redraw !== undefined ? { redraw: a.redraw } : {}),
    ...(a.buffIds?.length ? { buffs: a.buffIds } : {}),
    ...(a.keywordEvents?.length ? { keywordEvents: a.keywordEvents } : {}),
    hits: a.hits ? simHitsOf(a, a.hits, rating) : null,
    ...(a.moreHits?.length ? { more: a.moreHits.map((h) => simHitsOf(a, h, rating)) } : {}),
    refill: a.refill,
    window: hasWindow
      ? { duration, buckets, target, targetDuration, weakspot }
      : null,
    timing,
  };
}

/** The skills of a chosen deviation that the player uses. */
export function simSkillsOf(d: CombatDeviation, c: DeviationChoice, rating: number): SimSkill[] {
  const typed = Number.parseFloat((c.power ?? "").replace(",", "."));
  const perSecond = Number.isFinite(typed) && typed >= 0 ? typed : d.powerRegen;
  const out: SimSkill[] = [];
  for (const a of d.skills) {
    const set = c.skills?.[a.kind];
    if (!set?.use) continue;
    out.push(simSkillOf(a, rating, c.activity ?? 5, set.timing, { perSecond, full: c.powerFull !== false }));
  }
  return out;
}
