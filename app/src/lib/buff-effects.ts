/**
 * Evaluation of buffs (mod core effects, sub-attributes) from their logic trees.
 *
 * Data (see docs/research.md, section "Mods"):
 *   buff/buff_data["(buff, 1)"]      -> buff_params (life_time, -1 = permanent; buff_max_stack),
 *                                       logic_tree_data (tree names)
 *   tree/<name>                      -> tree_info.entry_node, tree_info.dynamic_params, node_list;
 *                                       a level variant has base_tree_name + dynamic_node_list
 *   data/buff_level_data["(buff, l)"]-> params {"1": "0.04", ...}: values of the dynamic params
 *
 * The tree of buff B at level L is the tree of buff (B+L)*100 (a level variant) if it exists,
 * otherwise the tree of B. dynamic_params {node: [[field path, i]]} set a node field to
 * params[i + 1] of the level.
 *
 * Only generic node types are evaluated (no table per mod): attribute changes
 * (NodeChangeAttr, NodeChangeAttrInputValue, NodeRelateAttrChange, NodeDistanceDamage,
 * NodeBuffTargetEffect, NodeWeaponEffect) and buffs cast on the holder or the target
 * (NodeCastBuffToTarget). Triggers on the path from the entry node (checkers, events)
 * become conditions. Everything else is reported as text.
 */
import type { Value } from "./bindict";
import { bucketOf, bucketOfBase, isAbsoluteBucket, statusOfBucket, type Bucket } from "./mods";
import { loadBuffSources, type BuffSources } from "./buff-sources";
import { BASE_MAX_STAMINA, MAX_HEIGHT, scenarioSetting, type Scenario } from "./scenario";
import type { GetTable } from "./weapons";

type Obj = Record<string, Value>;

export interface Condition {
  /** Short id, e.g. "hit", "kill", "magazine", "hp", "nearby", "state" (see conditionId). */
  id: string;
  /**
   * Extra number, e.g. the range in m for "nearby", the threshold in % for "hp", "targetHp" and
   * "stamina", the HP lost in % per step for "hpLow", the stamina lost in % per level for
   * "staminaLost", the cap in m for "height".
   */
  value?: number;
  /** OpType of a threshold ("hp", "targetHp", "stamina"): GE 0, LE 1, GREATER 2, LESS 3, EQUAL 4, NE 5. */
  op?: number;
  /** "hpLow": the change per step of lost HP (the effect's value is the cap). */
  step?: number;
  /** "hp", "stamina": an absolute value (points), not a percentage of the maximum. */
  abs?: boolean;
  /** "state": the event of entering the state (enter_state_checker), not "while in it". */
  enter?: boolean;
  /** "distance" (NodeDistanceDamage): the distance in m where the change starts (`value`: max_distance). */
  from?: number;
  /**
   * "distance": metres per step of `step`. "on_air_dist_trigger" (metres in the air, Gravity Tide):
   * seconds per stack lost (the tree's loop), with `value` the metres per stack (min_dist).
   */
  interval?: number;
  /** "distance": the value at `from` (`step` per interval on top, up to the effect's value). */
  base?: number;
  /** "nearby": the count that the tree compares with `op` (missing: the count is used otherwise). */
  count?: number;
  /** "nearby": the comparison must fail (the "False" branch of the check). */
  negate?: boolean;
  /** "nearby": camp_type of the AOI node (8: enemy units; 99: any unit, often with a filter). */
  camp?: number;
  /**
   * "weaponTrait": the buffs of weapon traits that the check asks for (one of them is enough); only
   * the weapons with such a trait give them (`negate`: the buff must be absent).
   */
  traits?: number[];
  /** "buff": the buffs that the check asks for (one of them is enough; `negate`: absent). */
  buffs?: number[];
  /**
   * "targetStatus": the status of the target that the effect's attribute needs ("mark", "burn" …,
   * "all": any); its bucket counts only while the target has it (missing: a check of a tree).
   */
  status?: string;
  /**
   * "selfStatus": a status on the player (debuff_type_checker on the holder, `value` its tag: 301
   * Burn, "When you are affected by Burn …", Drifter Gauntlets); `traits`: the weapon traits whose
   * trees put a buff with that tag on the player (Dual Fury's Burn state), the only sources of items.
   */
  /**
   * "enemyClass": the unit prototypes of unit_prototype_checker (0 player, 1 normal, 2 elite, 3 boss,
   * 5 leader; `negate`: none of them); `self`: the check is on the player, not on the enemy.
   */
  classes?: number[];
  self?: boolean;
  /**
   * "state" (airborne): stacks that the time in the air builds (`linger` stacks per second in the
   * air for each one lost per second on the ground): the effect lasts (1 + linger) × as long.
   */
  linger?: number;
}

/** The buff of a weapon trait (passive_skill_data.buff_id of a fixed_skill_code) → the blueprints that have it. */
export type TraitBuffs = Map<number, string[]>;

export interface AttrEffect {
  attr: string;
  bucket: Bucket;
  /** Fixed part (fraction, 0.05 = 5 %). */
  value: number;
  /** Value per stack (0 = no stacks). */
  perStack: number;
  maxStacks: number;
  /** Seconds; 0 = while the condition holds / permanent. */
  duration: number;
  conditions: Condition[];
  /** "enemy": the buff is cast on the target (debuff). */
  target: "self" | "enemy";
  /** "buff:node" of the change: equal effects of different nodes add up (e.g. +15 % each second). */
  source?: string;
  /**
   * All "buff:node" changes behind the effect when there are several: the steps of a course, the
   * branches of a random choice. The simulation mutes and follows them (default: [source]).
   */
  sources?: string[];
  /**
   * Change of the value over time after the start (delays and loops of the tree), e.g. Weapon
   * Symphony: +25 %, then −2.5 % after 1 s, 2 s, … 6 s. `value` is the start value.
   */
  course?: CourseStep[];
  /** Effects of one buff with the same course: one row in the calculator ("Fire rate, Weapon DMG"). */
  group?: string;
  /**
   * Stack decay of the buff (buff_params): at the end of the duration the buff loses `stacks`
   * stacks (or the share `percent`) and runs again for `every` seconds.
   */
  stackDecay?: { stacks: number; percent: number; every: number };
  /** Internal while evaluating: seconds after the start of the buff (delays, loops). */
  at?: number;
  /**
   * The effect needs a buff that no build can have (see buff-sources.ts): an event buff (Overclock)
   * or a buff of no item. It is text only (bucket "other"), never an assumption.
   */
  unavailable?: { buff: number; event: boolean };
  /**
   * The change is on a turret that the player controls ("Facilities DMG": the buff is cast on
   * NodeGetHolderTurretUid), not on the player: text only, never in the player's damage.
   */
  facility?: boolean;
}

/** One step of a course: `at` seconds after the start the value changes by `delta`. */
export interface CourseStep {
  at: number;
  delta: number;
}

/**
 * A cap on an attribute that a buff sets for as long as it exists (NodeLimitAttr on its entry flow,
 * without a condition): Fortune's Favor "cannot deal Weakspot DMG" is weak_dam_rate at most 0.
 */
export interface AttrCap {
  attr: string;
  value: number;
  priority: number;
}

export type BuffEffect =
  | { kind: "auto"; effects: AttrEffect[]; unresolved: boolean; limits?: AttrCap[] }
  | { kind: "text"; effects: AttrEffect[]; unresolved: boolean; limits?: AttrCap[] };

interface TreeNode {
  effect_params?: { type?: string; params?: Obj };
  event_action?: Record<string, number[]>;
  in_data_pin?: Record<string, Value[]>;
  in_data_args?: Obj;
}

interface Tree {
  entry: number;
  nodes: Record<string, TreeNode>;
}

const num = (v: Value | undefined, d = 0): number => (typeof v === "number" ? v : Number(v ?? d) || d);

/** Value of a "weaponType" condition for melee weapons (ranged weapons use their weapon_type 1..8). */
export const MELEE_WEAPON = 100;

/**
 * Whether an effect holds for a weapon type (weapon_prototype_data.weapon_type): the effect has
 * no weapon conditions, or one of them names this type ("while holding a pistol or an LMG").
 * Unknown weapon (0) or conditions without a type: true (the user decides).
 */
export function weaponTypeOk(e: { conditions: Condition[] }, weaponType: number): boolean {
  const typed = e.conditions.filter((c) => c.id === "weaponType" && !!c.value);
  if (!weaponType || !typed.length) return true;
  return typed.some((c) => c.value === weaponType);
}

/** HP thresholds of the player or the target (attr_percent_comp_checker hp / max_hp, attr_value_checker hp). */
const MAX_HP_ATTRS = new Set(["max_hp", "real_max_hp"]);
/** Shield attributes (sum_field: all shields; field and its kinds; temp_field: a temporary shield). */
const SHIELD_ATTRS = new Set(["sum_field", "field", "field_type_1", "field_type_2", "temp_field"]);
/** Stamina and max stamina (char_property_data sp, max_sp). */
const STAMINA = "sp";
const MAX_STAMINA = "max_sp";

/**
 * Condition id of a checker type (trigger_checker[].type, condition[].type). `onTarget`: the node
 * checks another unit than the holder (its target_id pin: the target of a hit), e.g. Break Bounce
 * "a bullet hits an enemy above 50 % HP".
 */
function checkerCondition(
  c: Obj,
  selfBuff: number,
  onTarget = false,
  traits: TraitBuffs | null = null,
  /** The unit that the check is on: the player or the enemy (null: not known). */
  unit: "self" | "enemy" | null = null,
  /** The buffs with a sub tag (buff_sub_tags) that a build can have, null: not known. */
  tagBuffs: ((tag: number) => number[]) | null = null,
  /** The weapon traits that put a buff with a tag on the player (selfStatusTraits), null: not known. */
  selfStatus: ((tag: number) => number[]) | null = null,
): Condition | null {
  const type = String(c.type ?? "");
  const p = (c.params ?? {}) as Obj;
  switch (type) {
    case "debuff_type_checker":
      // a status on the player (the holder; a check of another unit stays a plain condition)
      if (unit === "self" && !onTarget && p.check_exist !== false && num(p.debuff_type))
        return {
          id: "selfStatus",
          value: num(p.debuff_type),
          ...(selfStatus ? { traits: selfStatus(num(p.debuff_type)) } : {}),
        };
      return { id: type };
    case "attack_checker":
      return { id: "hit" };
    case "attacked_checker":
      return { id: "hurt" };
    case "kill_checker":
      return { id: "kill" };
    case "reload_once_suc_checker":
      return { id: "reload" };
    case "define_property_value_checker":
      return { id: p.check_property === "cur_clip_left" ? "magazine" : "property" };
    case "attr_percent_comp_checker":
      if (p.attribute_l === "hp" && MAX_HP_ATTRS.has(String(p.attribute_r)))
        return { id: onTarget ? "targetHp" : "hp", value: num(p.value), op: num(p.op) };
      if (SHIELD_ATTRS.has(String(p.attribute_l)) && MAX_HP_ATTRS.has(String(p.attribute_r)))
        return { id: onTarget ? "targetShield" : "shield", value: num(p.value), op: num(p.op) };
      // the player's stamina in % of the max (Hide 30341103: "below 50 % of the max")
      if (p.attribute_l === STAMINA && p.attribute_r === MAX_STAMINA && !onTarget)
        return { id: "stamina", value: num(p.value), op: num(p.op) };
      return { id: [p.attr_name, p.attribute, p.attr, p.attribute_l].includes("hp") ? "hp" : "attribute" };
    case "attr_value_checker":
      if (p.attribute === "hp" && !onTarget) return { id: "hp", value: num(p.value), op: num(p.op), abs: true };
      if (SHIELD_ATTRS.has(String(p.attribute)))
        return { id: onTarget ? "targetShield" : "shield", value: num(p.value), op: num(p.op), abs: true };
      // stamina in points (Falcon Set "over 90", hides "at least 120"); "≥ 0" always holds: a
      // trigger on every change of the stamina (Power of Striving), no condition
      if (p.attribute === STAMINA && !onTarget)
        return num(p.op) === 0 && num(p.value) <= 0 ? null : { id: "stamina", value: num(p.value), op: num(p.op), abs: true };
      return { id: [p.attr_name, p.attribute, p.attr, p.attribute_l].includes("hp") ? "hp" : "attribute" };
    case "fight_status_checker":
      // FIGHT_STATUS_IN_FIGHT 1, FIGHT_STATUS_OUT_OF_FIGHT 2 (dcs_extend/const/util_const)
      return num(p.state) ? { id: "combat", value: num(p.state) } : { id: "combat" };
    case "enter_state_checker":
    case "state_checker": {
      // state ids of dcs_extend/const/state_const StateAction (45 weapon switch, 40 falling, ...);
      // "not in state X" is no condition for the calculator
      if (type === "state_checker" && p.in_state === false) return null;
      const state = num(p.state);
      const enter = type === "enter_state_checker" && p.enter_state !== false ? { enter: true } : {};
      return state ? { id: "state", value: state, ...enter } : { id: "state" };
    }
    case "buff_tag_type_checker":
      return { id: "state" };
    case "buff_checker":
    case "change_buff_checker":
    case "buff_stack_checker":
      // a buff that watches its own stacks: bookkeeping, no condition
      if (num(p.buff_id) === selfBuff || type === "buff_stack_checker") return null;
      // the buff of a weapon trait exists only with that weapon (Glide Pants: the bow traits)
      if (type === "buff_checker" && traits?.has(num(p.buff_id)))
        return { id: "weaponTrait", traits: [num(p.buff_id)], ...(p.exist === false ? { negate: true } : {}) };
      // another buff: the build may not be able to have it (see buff-sources.ts)
      if (type === "buff_checker" && num(p.buff_id))
        return { id: "buff", buffs: [num(p.buff_id)], ...(p.exist === false ? { negate: true } : {}) };
      return { id: "buff" };
    case "target_buff_tag_checker":
      return { id: "targetStatus" };
    case "buff_sub_tag_type_checker": {
      // "a buff with sub tag T exists" (101: the states of Fortress Warfare and Fast Gunner): a
      // check of those buffs; a count of several (hide sets) stays as it is
      const list = tagBuffs?.(num(p.check_buff_tag)) ?? [];
      if (!list.length || num(p.check_num) > 1 || num(p.op) !== 0) return { id: type };
      return { id: "buff", buffs: list, ...(p.check_exist === false ? { negate: true } : {}) };
    }
    case "keyword_event_checker":
      return { id: "keyword" };
    case "bb_data_checker":
      return { id: "counter" };
    case "use_item_check":
      return { id: "item" };
    case "field_value_checker":
      // a shield value (field_attr_list) compared with an absolute value; Crescent: "≥ 0" on any change
      return { id: onTarget ? "targetShield" : "shield", value: num(p.value), op: num(p.op), abs: true };
    case "attacker_hit_angle_checker":
      return { id: "behind" };
    case "unit_prototype_checker": {
      // the class of a unit (unit_const: 0 player, 1 normal, 2 elite, 3 boss, 5 leader)
      const classes = (Array.isArray(p.target_type) ? (p.target_type as Value[]) : []).map((x) => num(x));
      if (!classes.length || !unit) return { id: "unit_prototype_checker" };
      return {
        id: "enemyClass",
        classes,
        ...(p.target_negate ? { negate: true } : {}),
        ...(unit === "self" ? { self: true } : {}),
      };
    }
    case "hold_item_check": {
      // the held weapon: hold_type 1 = gun with hold_sub_type = weapon_type (1 pistol … 8 heavy), 2 = melee
      if (p.check_negate) return { id: "weaponType" };
      const kind = num(p.hold_type);
      return { id: "weaponType", value: kind === 1 ? num(p.hold_sub_type) : kind === 2 ? MELEE_WEAPON : 0 };
    }
    default:
      return { id: type || "other" };
  }
}

/**
 * A counter of a buff (Explosive Shrapnel's 110120000: one stack per Shrapnel trigger): a check
 * "exactly n stacks" (`buff_stack_checker` EQUAL, n ≥ 2) of the buff itself whose branch waits for the
 * next hit and then removes the buff (`NodeAttackEvent` → `NodeDispelBuff` of itself). Its effect holds
 * for 1 of n counted events. 0: no such check.
 */
function counterAt(nodes: Record<string, TreeNode>, n: TreeNode): number {
  const c = ((n.effect_params?.params?.condition as Obj[] | undefined) ?? []).find(
    (x) => x.type === "buff_stack_checker",
  );
  const q = (c?.params ?? {}) as Obj;
  if (!c || num(q.op) !== 4 || num(q.value) < 2) return 0;
  const usedUp = (n.event_action?.True ?? []).some((x) => {
    const t = nodes[String(x)];
    if (t?.effect_params?.type !== "NodeAttackEvent") return false;
    return (t.event_action?.trigger ?? []).some((y) => {
      const d = nodes[String(y)]?.effect_params;
      return d?.type === "NodeDispelBuff" && num(d.params?.dispel_type) === 2;
    });
  });
  return usedUp ? num(q.value) : 0;
}

/** Condition of an event or flow node, null for neutral nodes. */
function nodeCondition(
  type: string,
  p: Obj,
  selfBuff: number,
  onTarget = false,
  traits: TraitBuffs | null = null,
  unit: "self" | "enemy" | null = null,
  tagBuffs: ((tag: number) => number[]) | null = null,
  selfStatus: ((tag: number) => number[]) | null = null,
): Condition[] | null {
  switch (type) {
    case "NodeAttackEvent":
      return [{ id: "hit" }];
    case "NodeKillEvent":
      return [{ id: "kill" }];
    case "NodeBeHitEvent":
      return [{ id: "hurt" }];
    case "NodeBeKilledEvent":
      return [{ id: "death" }];
    case "NodeReloadSucEvent":
      return [{ id: "reload" }];
    case "NodeBulletMissEvent":
      // a shot that misses (bullet_miss_checker): Frugal Style
      return [{ id: "miss" }];
    case "NodeKeywordEvent":
      return [{ id: "keyword" }];
    case "NodeAttrChangeTask":
    case "NodeAttrChangeTaskPro":
      return [{ id: p.attr_name === "hp" ? "hp" : "attribute" }];
    case "NodeGetAoiEntity":
      return [{ id: "nearby", value: num(p.aoi_range), camp: num(p.camp_type) }];
    case "NodeChecker":
    case "NodeBuffCheckerTask": {
      const of = (key: string, op: string) => {
        const list = ((p[key] as Obj[] | undefined) ?? [])
          .map((c) => checkerCondition(c, selfBuff, onTarget, traits, unit, tagBuffs, selfStatus))
          .filter((c): c is Condition => !!c);
        // "any of" (op 0) checks of weapon trait buffs or of other buffs: one condition with all of them
        if (num(p[op], 1) !== 0) return list;
        let out = list;
        for (const id of ["weaponTrait", "buff"] as const) {
          const field = id === "weaponTrait" ? "traits" : "buffs";
          const group = out.filter((c) => c.id === id && !c.negate && c[field]?.length);
          if (group.length < 2) continue;
          const merged: Condition = { id, [field]: [...new Set(group.flatMap((c) => c[field] ?? []))] };
          out = [...out.filter((c) => !group.includes(c)), merged];
        }
        return out;
      };
      return [...of("trigger_checker", "trigger_op"), ...of("condition", "condition_op")];
    }
    default:
      return null;
  }
}

function setPath(obj: Obj, path: Value[], value: number): void {
  let o: Value = obj;
  for (let i = 0; i < path.length - 1; i++) {
    if (!o || typeof o !== "object") return;
    o = (o as Record<string, Value>)[String(path[i])];
  }
  if (o && typeof o === "object") (o as Record<string, Value>)[String(path[path.length - 1])] = value;
}

const MISSING = /is not in the (cache|new data)/;

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/**
 * What an evaluator derives from whole tables and many trees (the buffs of each sub tag, the traits
 * that put a status on the player, the buffs a build can have, the trait buffs): the precomputed game
 * context of the calculator keeps them (components/calculator/calc-pack.ts), so that an evaluator on a
 * slice of buff_data and with lazily loaded trees gives the same answers.
 */
export interface EvaluatorPresets {
  traitBuffs: TraitBuffs;
  subTags: Map<number, number[]>;
  selfStatus: Map<number, number[]>;
  sources: (BuffSources & { complete: boolean }) | null;
}

/** Evaluates buffs with one table source; caches trees and results. */
export class BuffEvaluator {
  private buffData: Promise<Record<string, Obj>> | null = null;
  private levelData: Promise<Record<string, Obj>> | null = null;
  private trees = new Map<string, Promise<Obj | null>>();
  private results = new Map<string, Promise<BuffEffect>>();
  /** Reads that failed for another reason than a missing table: results built on them are not kept. */
  private readErrors = 0;

  private traitData: Promise<TraitBuffs> | null = null;
  private subTagData: Promise<Map<number, number[]>> | null = null;

  private selfStatusData: Promise<Map<number, number[]>> | null = null;

  /**
   * The weapon traits whose trees put a buff with a tag on the player (a cast on the holder of a buff
   * outside the keyword families, buff_tag), by tag: Dual Fury (353202000) casts its Burn state
   * 353202100 (tag 301) on the player. No other item of the calculator puts a status on the player.
   */
  selfStatusTraits(): Promise<Map<number, number[]>> {
    this.selfStatusData ??= (async () => {
      const [traits, bd] = await Promise.all([this.traitBuffs(), this.loadBuffData()]);
      const out = new Map<number, number[]>();
      for (const trait of traits.keys()) {
        const tree = await this.treeOf(trait, 1).catch(() => null);
        for (const n of Object.values(tree?.nodes ?? {})) {
          const ep = (n.effect_params ?? {}) as Obj;
          if (ep.type !== "NodeCastBuffToTarget") continue;
          const id = num(((ep.params ?? {}) as Obj).buff_id);
          if (!id || (id >= 110000000 && id < 111000000)) continue;
          // the holder: no target pin, or NodeGetHolderUid
          const pin = ((n.in_data_pin ?? {}) as Obj).target_uid as Value[] | undefined;
          const src = Array.isArray(pin) ? tree!.nodes[String(num(pin[0]))] : null;
          if (src && ((src.effect_params ?? {}) as Obj).type !== "NodeGetHolderUid") continue;
          const tags = ((bd[`(${id}, 1)`]?.buff_params as Obj | undefined)?.buff_tag as Value[] | undefined) ?? [];
          for (const t of Array.isArray(tags) ? tags : []) {
            const l = out.get(num(t)) ?? [];
            if (!l.includes(trait)) l.push(trait);
            out.set(num(t), l);
          }
        }
      }
      return out;
    })();
    return this.selfStatusData;
  }

  /** The buffs of each sub tag (buff_params.buff_sub_tags of buff_data). */
  private subTags(): Promise<Map<number, number[]>> {
    this.subTagData ??= this.loadBuffData().then((bd) => {
      const out = new Map<number, number[]>();
      for (const k in bd) {
        const m = /^\((\d+), 1\)$/.exec(k);
        const tags = ((bd[k]?.buff_params as Obj | undefined)?.buff_sub_tags as Value[] | undefined) ?? [];
        if (!m || !Array.isArray(tags)) continue;
        for (const t of tags) out.set(num(t), [...(out.get(num(t)) ?? []), Number(m[1])]);
      }
      return out;
    });
    return this.subTagData;
  }
  private sourceData: Promise<(BuffSources & { complete: boolean }) | null> | null = null;
  private sourceTrees: (() => Promise<string[]>) | null = null;

  constructor(private getTable: GetTable) {}

  /** The derived data of this evaluator (see EvaluatorPresets); reads the whole tables and many trees. */
  async presets(): Promise<EvaluatorPresets> {
    const [traitBuffs, subTags, selfStatus, sources] = await Promise.all([
      this.traitBuffs(),
      this.subTags(),
      this.selfStatusTraits(),
      this.sources(),
    ]);
    return { traitBuffs, subTags, selfStatus, sources };
  }

  /** Use derived data of another evaluator on the same game data (see EvaluatorPresets). */
  usePresets(p: EvaluatorPresets): void {
    this.traitData = Promise.resolve(p.traitBuffs);
    this.subTagData = Promise.resolve(p.subTags);
    this.selfStatusData = Promise.resolve(p.selfStatus);
    this.sourceData = Promise.resolve(p.sources);
    this.sourceTrees = null;
  }

  /**
   * The buffs of the weapon traits and the weapons that have them: fixed_skill_code of
   * gun_blueprint_attr_data (guns and melee weapons, every star) → passive_skill_data.buff_id.
   */
  traitBuffs(): Promise<TraitBuffs> {
    this.traitData ??= (async () => {
      const [bp, skills] = await Promise.all([this.read("data/gun_blueprint_attr_data"), this.read("data/passive_skill_data")]);
      const out: TraitBuffs = new Map();
      const rows = (bp.table ?? {}) as Record<string, Obj>;
      const skillRows = (skills.table ?? {}) as Record<string, Obj>;
      for (const key in rows) {
        const m = /^\((\d+), (\d+)\)$/.exec(key);
        const code = rows[key]?.fixed_skill_code;
        if (!m || typeof code !== "string" || !code) continue;
        const buff = num(skillRows[code]?.buff_id);
        if (!buff) continue;
        const list = out.get(buff) ?? [];
        if (!list.includes(m[1])) list.push(m[1]);
        out.set(buff, list);
      }
      if (!bp.kept || !skills.kept) this.traitData = null; // try again at the next access
      return out;
    })();
    return this.traitData;
  }

  /**
   * Tree keys that give buffs besides the items' tables (the behaviour trees of the deviations: their
   * skills cast buffs). With them, a check of a buff that no source gives turns its effect off ("not
   * available in the build"); without them only event buffs do (the other buffs are not known).
   */
  useSourceTrees(keys: () => Promise<string[]>): void {
    this.sourceTrees = keys;
    this.sourceData = null;
  }

  /** The buffs that a build can have (see buff-sources.ts); null when the tables cannot be read. */
  sources(): Promise<(BuffSources & { complete: boolean }) | null> {
    this.sourceData ??= (async () => {
      try {
        const bd = await this.loadBuffData();
        const extra = this.sourceTrees ? await this.sourceTrees().catch(() => null) : null;
        const s = await loadBuffSources(this.getTable, bd, (name) => this.rawTree(name), extra ?? []);
        return { ...s, complete: extra !== null };
      } catch {
        return null;
      }
    })();
    return this.sourceData;
  }

  /**
   * A table read with retries. A missing table gives null (that answer may be kept); any other
   * failure (database busy or upgrading) is retried and then counted, and gives null for this call only.
   */
  private async read(key: string): Promise<{ table: unknown; kept: boolean }> {
    for (let i = 0; ; i++) {
      try {
        return { table: await this.getTable(key), kept: true };
      } catch (e) {
        if (MISSING.test(String((e as Error)?.message))) return { table: null, kept: true };
        if (i >= 2) {
          this.readErrors++;
          return { table: null, kept: false };
        }
        await new Promise((r) => setTimeout(r, 50 * (i + 1)));
      }
    }
  }

  private kept<T>(map: "buffData" | "levelData", run: () => Promise<{ value: T; kept: boolean }>): Promise<T> {
    const cur = this[map] as Promise<T> | null;
    if (cur) return cur;
    const p = run().then(({ value, kept }) => {
      if (!kept && this[map] === p) this[map] = null; // try again at the next access
      return value;
    });
    (this as unknown as Record<string, unknown>)[map] = p;
    return p;
  }

  private loadBuffData(): Promise<Record<string, Obj>> {
    return this.kept("buffData", async () => {
      const main = await this.read("buff/buff_data");
      if (main.table) return { value: main.table as Record<string, Obj>, kept: true };
      if (!main.kept) return { value: {}, kept: false };
      // older caches: the shards buff_data_0 … buff_data_6
      const out: Record<string, Obj> = {};
      let kept = true;
      for (let i = 0; i < 16; i++) {
        const t = await this.read(`buff/buff_data_${i}`);
        if (!t.kept) kept = false;
        if (!t.table) break;
        Object.assign(out, t.table);
      }
      return { value: out, kept };
    });
  }

  private loadLevelData(): Promise<Record<string, Obj>> {
    return this.kept("levelData", async () => {
      const t = await this.read("data/buff_level_data");
      return { value: (t.table ?? {}) as Record<string, Obj>, kept: t.kept };
    });
  }

  private rawTree(name: string): Promise<Obj | null> {
    let t = this.trees.get(name);
    if (!t) {
      const p: Promise<Obj | null> = this.read("tree/" + name).then(({ table, kept }) => {
        if (!kept && this.trees.get(name) === p) this.trees.delete(name); // try again at the next access
        return table && typeof table === "object" ? (table as Obj) : null;
      });
      t = p;
      this.trees.set(name, t);
    }
    return t;
  }

  /** Buff record (life time, stacks, tree names) and the tree of a buff level. */
  private async resolve(buffId: number, level: number): Promise<{ info: Obj | null; tree: Tree | null }> {
    const bd = await this.loadBuffData();
    // level variant: buff 589720000 level 5 -> buff 58972000500
    const variant = bd[`(${(buffId + level) * 100}, 1)`];
    const info = bd[`(${buffId}, ${level})`] ?? bd[`(${buffId}, 1)`] ?? variant ?? null;
    const names = ((variant ?? info)?.logic_tree_data as string[] | undefined) ?? [];
    if (!names.length) return { info, tree: null };
    let raw = await this.rawTree(names[0]);
    if (!raw) return { info, tree: null };
    let treeInfo = (raw.tree_info ?? {}) as Obj;
    let nodes = clone((raw.node_list ?? {}) as Record<string, TreeNode>);
    if (raw.base_tree_name) {
      const base = await this.rawTree(String(raw.base_tree_name));
      if (!base) return { info, tree: null };
      nodes = { ...clone((base.node_list ?? {}) as Record<string, TreeNode>) };
      const over = clone((raw.dynamic_node_list ?? {}) as Record<string, TreeNode>);
      for (const k in over) nodes[k] = over[k];
      treeInfo = { ...((base.tree_info ?? {}) as Obj), dynamic_params: treeInfo.dynamic_params ?? null };
      raw = base;
    }
    // dynamic params: node field <- params[i + 1] of this level
    const levels = await this.loadLevelData();
    let params: Obj | null = null;
    for (let l = level; l >= 1 && !params; l--) params = (levels[`(${buffId}, ${l})`]?.params ?? null) as Obj | null;
    const dyn = (treeInfo.dynamic_params ?? {}) as Record<string, Value[][]>;
    if (params) {
      for (const k in dyn) {
        const node = nodes[k];
        if (!node) continue;
        for (const [path, i] of dyn[k]) {
          const v = params[String(num(i) + 1)];
          if (v !== undefined && v !== null && Number.isFinite(Number(v))) {
            setPath(node as Obj, path as Value[], Number(v));
          }
        }
      }
    }
    return { info, tree: { entry: num(treeInfo.entry_node), nodes } };
  }

  /** Effects of a buff at a level. */
  evaluate(buffId: number, level: number): Promise<BuffEffect> {
    return this.cached(`${buffId}/${level}`, () => this.collect(buffId, level, [], "self", 0, new Set(), null));
  }

  /**
   * Effects of a buff of a combat deviation at a Skill Rating (deviation_degree 1–5): the rating is
   * the level of `NodeGetDeviationDegree` / `NodeGetDeviationAttr` (type 1) and the value of
   * "deviation_degree" in `NodeCustomCalculate` formulas; the PvE rate of the new combat system
   * (`NodeGetCombat20FloatData`) and the season coefficient count 1 (assumption).
   */
  evaluateDeviation(buffId: number, level: number, degree: number): Promise<BuffEffect> {
    return this.cached(`${buffId}/${level}#d${degree}`, () =>
      this.collect(buffId, level, [], "self", 0, new Set(), null, "self", degree),
    );
  }

  /**
   * Effects that a buff (a weapon mod core effect) has through another buff's tree (the
   * keyword buff): many weapon mod effects are branches of the keyword trees behind a check
   * "buff X exists" (e.g. Shoot Out: Fast Gunner casts 580901100 when 580901000 exists).
   * Values the branch reads from the mod's blackboard (NodeGetTargetBBFloatData) come from
   * the mod buff at its level. `hostHolder`: who holds the keyword buff (the target for
   * status keywords and The Bull's Eye, the player for Fast Gunner and Fortress Warfare).
   */
  evaluateLinked(
    buffId: number,
    level: number,
    hostBuffId: number,
    hostHolder: "self" | "enemy" = "self",
  ): Promise<BuffEffect> {
    return this.cached(`${buffId}/${level}@${hostBuffId}/${hostHolder}`, () =>
      this.collect(
        hostBuffId,
        1,
        // the keyword's buff: without the keyword (another weapon) the branch never runs
        [{ id: "keyword" }, { id: "buff", buffs: [hostBuffId] }],
        hostHolder,
        0,
        new Set(),
        { gate: buffId, bb: { buffId, level } },
        // the player casts the keyword buff (on the target for status keywords)
        "self",
      ),
    );
  }

  /** Resolved logic tree of a buff level (for other readers, e.g. the weapon trait triggers). */
  async treeOf(buffId: number, level = 1): Promise<{ entry: number; nodes: Record<string, Obj> } | null> {
    const { tree } = await this.resolve(buffId, level);
    return tree ? { entry: tree.entry, nodes: tree.nodes as Record<string, Obj> } : null;
  }

  /** Buff record of a buff level (buff_params, logic_tree_data). */
  async infoOf(buffId: number, level = 1): Promise<Obj | null> {
    return (await this.resolve(buffId, level)).info;
  }

  private cached(
    key: string,
    run: () => Promise<{ effects: AttrEffect[]; unresolved: boolean; limits?: AttrCap[] }>,
  ): Promise<BuffEffect> {
    let r = this.results.get(key);
    if (!r) {
      const errors = this.readErrors;
      const p: Promise<BuffEffect> = run().then(({ effects, unresolved, limits }) => {
        // a read failed while this was evaluated: the answer may be incomplete, do not keep it
        if (this.readErrors !== errors && this.results.get(key) === p) this.results.delete(key);
        const merged = mergeEffects(mergeSameNode(foldCourses(sumRandomShares(effects)))).map(({ at: _at, ...e }) => e);
        const auto = merged.some((e) => e.bucket !== "other" && e.target === "self");
        return { kind: auto ? "auto" : "text", effects: merged, unresolved, ...(limits?.length ? { limits } : {}) };
      });
      r = p;
      this.results.set(key, r);
    }
    return r;
  }

  /** Value a buff saves on its blackboard (NodeBBSaveFloatData bb_key <- constant) at a level. */
  private async bbValue(buffId: number, level: number, key: string): Promise<number | undefined> {
    const { tree } = await this.resolve(buffId, level);
    if (!tree) return undefined;
    for (const id in tree.nodes) {
      const n = tree.nodes[id];
      const type = n.effect_params?.type;
      if ((type !== "NodeBBSaveFloatData" && type !== "NodeBBSaveIntData") || n.effect_params?.params?.bb_key !== key)
        continue;
      const link = n.in_data_pin?.data;
      const src = Array.isArray(link) && link.length ? tree.nodes[String(num(link[0]))] : undefined;
      const t = src?.effect_params?.type;
      if (t === "NodeConstFloat" || t === "NodeConstInt") return num(src?.effect_params?.params?.value);
      const arg = n.in_data_args?.data;
      if (typeof arg === "number") return arg;
    }
    return undefined;
  }

  /**
   * The stack limit that a tree sets when it starts (NodeSetBuffMaxStack): a constant, or a value
   * on the blackboard of another buff (Resonance: the "level" that the mod's buff saves, 5 … 8).
   * 0: none.
   */
  private async setMaxStack(tree: Tree, level: number): Promise<number> {
    for (const id in tree.nodes) {
      const n = tree.nodes[id];
      if (n.effect_params?.type !== "NodeSetBuffMaxStack") continue;
      const link = n.in_data_pin?.data;
      const src = Array.isArray(link) && link.length ? tree.nodes[String(num(link[0]))] : undefined;
      const t = src?.effect_params?.type;
      const q = src?.effect_params?.params ?? {};
      let v: number | undefined;
      if (t === "NodeConstInt" || t === "NodeConstFloat") v = num(q.value);
      else if (t === "NodeGetTargetBBIntData" || t === "NodeGetTargetBBFloatData")
        v = await this.bbValue(num(q.buff_id), level, String(q.bb_key ?? ""));
      if (v !== undefined && v >= 1) return Math.round(v);
    }
    return 0;
  }

  private async collect(
    buffId: number,
    level: number,
    parentConds: Condition[],
    target: "self" | "enemy",
    depth: number,
    seen: Set<number>,
    link: Link | null,
    /** Who cast this buff (NodeGetCasterID); the holder unless known (linked keyword trees). */
    caster: "self" | "enemy" = target,
    /** Skill Rating of a deviation buff (see evaluateDeviation), null: not a deviation buff. */
    degree: number | null = null,
  ): Promise<{ effects: AttrEffect[]; unresolved: boolean; limits?: AttrCap[] }> {
    const effects: AttrEffect[] = [];
    let unresolved = false;
    if (depth > 3 || seen.has(buffId)) return { effects, unresolved };
    seen = new Set(seen).add(buffId);
    const { info, tree } = await this.resolve(buffId, level);
    if (!tree) return { effects, unresolved: true };
    const levels = await this.loadLevelData();
    const traits = await this.traitBuffs();
    // checks of other buffs: which buffs a build can have (read only when the tree checks one)
    const checksBuffs = Object.values(tree.nodes).some((x) => {
      const q = x.effect_params?.params ?? {};
      return [...((q.trigger_checker as Obj[] | undefined) ?? []), ...((q.condition as Obj[] | undefined) ?? [])].some(
        (c) => c.type === "buff_checker" && num((c.params as Obj | undefined)?.buff_id) !== buffId,
      );
    });
    const inherited = parentConds.some((c) => c.id === "buff" && !!c.buffs?.length);
    const checksTags = Object.values(tree.nodes).some((x) =>
      JSON.stringify(x.effect_params?.params ?? {}).includes('"buff_sub_tag_type_checker"'),
    );
    const sources = checksBuffs || inherited || checksTags ? await this.sources() : null;
    // the buffs of each sub tag that a build can have (all of them without the sources); the
    // sub-buffs of an event buff (320000601 of 320000600: the same hundred) neither
    const tagMap = checksTags ? await this.subTags() : null;
    const tagBuffs = tagMap
      ? (tag: number) =>
          (tagMap.get(tag) ?? []).filter(
            (b) => !sources || (sources.buffs.has(b) && !sources.event.has(b - (b % 100))),
          )
      : null;
    /** The buff of a check that no build can have (null: every check can hold). */
    const missingBuff = (conds: Condition[]): { buff: number; event: boolean } | null => {
      if (!sources) return null;
      for (const c of conds) {
        if (c.id !== "buff" || c.negate || !c.buffs?.length) continue;
        if (c.buffs.some((b) => sources.buffs.has(b))) continue;
        const event = c.buffs.every((b) => sources.event.has(b));
        if (event || sources.complete) return { buff: c.buffs[0], event };
      }
      return null;
    };
    // the weapon traits that put a status on the player (read only when the tree checks one)
    const checksSelf = Object.values(tree.nodes).some((x) =>
      JSON.stringify(x.effect_params?.params ?? {}).includes('"debuff_type_checker"'),
    );
    const selfMap = checksSelf ? await this.selfStatusTraits() : null;
    const selfStatus = selfMap ? (tag: number) => selfMap.get(tag) ?? [] : null;
    const airLinger = airStackRatio(tree.nodes);
    const bp = (info?.buff_params ?? {}) as Obj;
    const life = num(bp.life_time, -1);
    const duration = life > 0 ? life : 0;
    const buffStacks = num(bp.buff_max_stack, -1);
    // independent copies of the buff (each with its own duration), e.g. "stacks up to 3 times"
    const copies = num(bp.multi_buff_limit, 1);
    // a limit that the tree sets itself (NodeSetBuffMaxStack) replaces buff_max_stack
    const treeStacks = await this.setMaxStack(tree, level);

    // blackboard values of the linked mod buff, read before the walk (the walk is synchronous)
    const bb = new Map<string, number>();
    if (link) {
      for (const id in tree.nodes) {
        const p = tree.nodes[id].effect_params;
        if (p?.type !== "NodeGetTargetBBFloatData") continue;
        const src = num(p.params?.buff_id);
        const key = String(p.params?.bb_key ?? "");
        const { buffId: b, level: l } = link.bb;
        // the mod's own record or its level variant (B + L) * 100; other level variants are absent
        const own = src === b || src === (b + l) * 100;
        const isVariant = Math.floor(src / 100) > b && Math.floor(src / 100) <= b + 99 && src % 100 === 0;
        if (own) bb.set(id, (await this.bbValue(b, l, key)) ?? NaN);
        else if (isVariant) bb.set(id, 0);
      }
    }

    /** Value of a data pin: fixed part and part per stack of this buff (undefined = unknown). */
    type Sym = { fixed: number; perStack: number };
    const expr = (id: number, guard = 0): Sym | undefined => {
      if (guard > 12) return undefined;
      const n = tree.nodes[String(id)];
      const type = n?.effect_params?.type ?? "";
      const p = n?.effect_params?.params ?? {};
      const pin = (name: string): Sym | undefined => {
        const l = n?.in_data_pin?.[name];
        if (Array.isArray(l) && l.length) return expr(num(l[0]), guard + 1);
        const arg = n?.in_data_args?.[name];
        return typeof arg === "number" ? { fixed: arg, perStack: 0 } : undefined;
      };
      switch (type) {
        case "NodeConstFloat":
        case "NodeConstInt":
          return { fixed: num(p.value), perStack: 0 };
        case "NodeIntToFloat":
          return pin("data");
        case "NodeCast":
          return pin("value");
        case "NodeGetBuffStack":
          return { fixed: 0, perStack: 1 };
        case "NodeGetBuffRate":
          // extra rates of a food buff (effect_rate, time_rate): set by the ingredients of a
          // Creative Cooking dish; a normal dish has none (value × (1 + 0))
          return { fixed: 0, perStack: 0 };
        case "NodeGetDeviationDegree":
          return degree === null ? undefined : { fixed: degree, perStack: 0 };
        case "NodeGetDeviationAttr":
          // attr_type 1 = deviation_degree; 8 = max Deviant Power (100 by default)
          if (degree === null) return undefined;
          return num(p.attr_type) === 1 ? { fixed: degree, perStack: 0 } : num(p.attr_type) === 8 ? { fixed: 100, perStack: 0 } : undefined;
        case "NodeGetCombat20FloatData":
        case "NodeGetSeasonCoefficient":
          return degree === null ? undefined : { fixed: 1, perStack: 0 };
        case "NodeBBLoadFloatData": {
          if (degree === null) return undefined;
          const key = String(p.bb_key ?? "");
          if (key === "deviation_degree") return { fixed: degree, perStack: 0 };
          if (key === "pve_rate" || key === "factor") return { fixed: 1, perStack: 0 };
          // a key that the same tree saves from a value it knows ("5500104704powerlevel" = the Skill Rating of
          // the caster, Voodoo Doll)
          const saveId = Object.keys(tree.nodes).find(
            (k) =>
              tree.nodes[k]?.effect_params?.type === "NodeBBSaveFloatData" &&
              String(tree.nodes[k]?.effect_params?.params?.bb_key ?? "") === key,
          );
          const save = saveId !== undefined ? tree.nodes[saveId] : undefined;
          const from = save?.in_data_pin?.data;
          return Array.isArray(from) && from.length ? expr(num(from[0]), guard + 1) : undefined;
        }
        case "NodeMathFloor": {
          // the floor of a rated value (deviation buffs only)
          if (degree === null) return undefined;
          const v = pin("data");
          return v && !v.perStack ? { fixed: Math.floor(v.fixed + 1e-9), perStack: 0 } : undefined;
        }
        case "NodeCustomCalculate": {
          // a formula of named float parameters ("(deviation_degree+deviation_degree_corr)/10*hurt_deepen_rate")
          if (degree === null) return undefined;
          const vars: Record<string, number> = {};
          for (const k of Object.keys((p.float_param_dict ?? {}) as Obj)) {
            const v = pin(`arg_${k}`);
            if (!v || v.perStack) return undefined;
            vars[k] = v.fixed;
          }
          const x = evalFormula(String(p.formula ?? ""), vars);
          return Number.isFinite(x) ? { fixed: x, perStack: 0 } : undefined;
        }
        case "NodeGetTargetBBFloatData": {
          const v = bb.get(String(id));
          return v === undefined || Number.isNaN(v) ? undefined : { fixed: v, perStack: 0 };
        }
        case "NodeBBFloatCalculation": {
          const a = pin("data1");
          const b = pin("data2");
          if (!a || !b) return undefined;
          switch (num(p.operation)) {
            case 0:
              return { fixed: a.fixed + b.fixed, perStack: a.perStack + b.perStack };
            case 1:
              if (!a.perStack) return { fixed: a.fixed * b.fixed, perStack: a.fixed * b.perStack };
              if (!b.perStack) return { fixed: a.fixed * b.fixed, perStack: a.perStack * b.fixed };
              return undefined;
            case 2:
              return { fixed: a.fixed - b.fixed, perStack: a.perStack - b.perStack };
            case 3:
              return b.fixed && !b.perStack ? { fixed: a.fixed / b.fixed, perStack: a.perStack / b.fixed } : undefined;
            default:
              return undefined;
          }
        }
        default:
          return undefined;
      }
    };
    /** Target of a cast: the holder, the caster, or someone from an event (enemy unless it is us). */
    const castTarget = (n: TreeNode, pin = "target_uid"): "self" | "enemy" => {
      const l = n.in_data_pin?.[pin];
      if (!Array.isArray(l) || !l.length) return target;
      const src = tree.nodes[String(l[0])]?.effect_params?.type ?? "";
      const field = String(l[l.length - 1]);
      if (src === "NodeGetHolderUid") return target;
      if (src === "NodeGetCasterID") return caster;
      const victimEvent = src === "NodeBeHitEvent" || src === "NodeBeKilledEvent";
      const isSelf = victimEvent ? field === "target" : field === "attacker" || field === "caster_uid";
      return isSelf ? target : "enemy";
    };

    // Downstar: the cap of the height difference (NodeLimitAttr on max_dam_add_height, e.g. 5 m)
    let heightCap = 0;
    for (const id in tree.nodes) {
      const ep = tree.nodes[id].effect_params;
      if (ep?.type !== "NodeLimitAttr") continue;
      for (const c of (ep.params?.cost_attr as Obj[] | undefined) ?? [])
        if (c.attribute === "max_dam_add_height" && num(c.value) > 0)
          heightCap = heightCap ? Math.min(heightCap, num(c.value)) : num(c.value);
    }
    const limits: AttrCap[] = [];

    const push = (
      attr: string,
      value: number,
      extra: number,
      maxLevel: number,
      conds: Condition[],
      stacked: boolean,
      percentOfBase = false,
    ) => {
      let bucket = percentOfBase ? bucketOfBase(attr) : bucketOf(attr);
      const high = highlandBucket(attr);
      if (high && !percentOfBase) {
        // Downstar: percent per metre above the target, up to the cap of the height difference
        const cap = heightCap || MAX_HEIGHT;
        bucket = high;
        value = (value / 100) * cap;
        extra = (extra / 100) * cap;
        conds = dedupe([...conds, { id: "height", value: cap }]);
      } else if (percentOfBase) {
        // value_type 2: in percent units (1.0 = +1 %); of the base value for Attack, magazine,
        // Psi Intensity, else a plain rate (Static Shock: duration -50 %)
        if (bucket === "other") bucket = bucketOf(attr);
        value /= 100;
        extra /= 100;
      } else if (bucket !== "other" && !isAbsoluteBucket(bucket) && Math.abs(value) >= 10) {
        // a few rates are stored in percent units (Static Shock: -50 = -50 %)
        value /= 100;
        extra /= 100;
      }
      if (attr === "hurt_deepen_rate" && target !== "enemy") bucket = "other";
      let perStack = stacked || (maxLevel > 1 && extra) ? extra : 0;
      let maxStacks = perStack ? Math.max(1, maxLevel) : 0;
      // the buff's own stack limit caps the level (e.g. max_level 5, buff_max_stack 3)
      if (perStack && buffStacks > 1) maxStacks = maxLevel > 0 ? Math.min(maxLevel, buffStacks) : buffStacks;
      if (perStack && treeStacks) maxStacks = treeStacks;
      let fixed = perStack ? value : value + extra * Math.max(0, Math.min(1, maxLevel));
      if (!fixed && !perStack) return;
      if (!perStack && copies > 1 && depth > 0 && duration > 0) {
        perStack = fixed;
        maxStacks = copies;
        fixed = 0;
      }
      const extraCond = targetCondition(attr);
      // a branch of a random choice counts with its share (the expected value)
      fixed *= curShare;
      perStack *= curShare;
      // stacks of the buff itself that decay at the end of the duration (degrade_stack, see sim-tree)
      const decayStacks = num(bp.degrade_stack);
      const decayPercent = num(bp.degrade_stack_percent);
      const stackDecay =
        perStack && buffStacks > 1 && duration > 0 && (decayStacks > 0 || decayPercent > 0)
          ? {
              stacks: decayStacks,
              percent: decayPercent,
              every: num(bp.degrade_time) > 0 ? num(bp.degrade_time) : duration,
            }
          : undefined;
      // a check of a buff that no build can have: the effect is text only, never an assumption
      const missing = missingBuff(conds);
      if (missing) bucket = "other";
      effects.push({
        ...(missing ? { unavailable: missing } : {}),
        attr,
        bucket,
        value: fixed,
        perStack,
        maxStacks,
        duration,
        conditions: extraCond ? dedupe([...conds, extraCond]) : conds,
        // a vulnerability debuff on the target raises our damage; keyword attributes are
        // attributes of the attacker (the holder of a keyword sub-buff is not always clear)
        target: attr === "hurt_deepen_rate" || (link && bucket.startsWith("kw.")) ? "self" : target,
        // the branches of one random node share a source: their shares add up (see sumRandomShares)
        source: curShare < 1 ? `${buffId}:r${curShareNode}` : `${buffId}:${curNode}`,
        ...(curShare < 1 ? { sources: [`${buffId}:${curNode}`] } : {}),
        ...(stackDecay ? { stackDecay } : {}),
        at: curAt,
      });
    };

    let curNode = 0;
    let curShare = 1;
    let curShareNode = 0;
    let curAt = 0;
    const gate = link?.gate ?? 0;
    const visited = new Set<string>();
    const casts: Promise<void>[] = [];
    // gated: on a path behind the check "gate buff exists" (always true without a gate)
    const walk = (id: number, conds: Condition[], gated: boolean, share = 1, shareNode = 0, at = 0) => {
      const key = `${id}/${gated}`;
      if (visited.has(key)) return;
      visited.add(key);
      const n = tree.nodes[String(id)];
      if (!n) return;
      const type = n.effect_params?.type ?? "";
      const p = n.effect_params?.params ?? {};
      const opensGate = !!gate && refsBuff(p, gate);
      // a check of another unit than the holder (target_id: the target of a hit)
      const onTarget = !!n.in_data_pin?.target_id && castTarget(n, "target_id") !== target;
      // the unit of a check: its target_id pin, else the holder
      const unit = n.in_data_pin?.target_id ? castTarget(n, "target_id") : target;
      let own = nodeCondition(type, p, buffId, onTarget, traits, unit, tagBuffs, selfStatus);
      // "has stacks" of a buff whose stacks the time in the air builds (cradle Tactical Leap)
      if (airLinger && type === "NodeChecker" && hasOwnStacks(p))
        own = [...(own ?? []), { id: "state", value: AIR_STATE, linger: airLinger }];
      if (opensGate && own) own = own.filter((c) => c.id !== "buff");
      // a counter: at exactly n stacks of the buff itself, used up by the next hit (counterAt)
      const count = type === "NodeBuffCheckerTask" ? counterAt(tree.nodes, n) : 0;
      if (count) own = [...(own ?? []), { id: "counter", value: count }];
      const here = own ? dedupe([...conds, ...own]) : conds;

      curNode = id;
      curShare = share;
      curShareNode = shareNode;
      curAt = at;
      if (gated) {
        switch (type) {
          case "NodeChangeAttr": {
            const lvl = n.in_data_pin?.extra_level;
            // the Skill Rating of a deviation buff as the level: a fixed value
            const rated = degree !== null && Array.isArray(lvl) && lvl.length ? expr(num(lvl[0])) : undefined;
            const stacked = !!lvl && !rated;
            // stacks per share of the shield (Crescent: a level per 4 % of max HP as shield)
            const step = stacked && Array.isArray(lvl) && lvl.length ? shieldStep(tree.nodes, num(lvl[0])) : 0;
            // levels per share of lost stamina (Power of Striving: a level per 10 % lost)
            const lost = stacked && !step && Array.isArray(lvl) && lvl.length ? staminaLostStep(tree.nodes, num(lvl[0])) : 0;
            const conds = step
              ? dedupe([...here, { id: "shieldStacks", value: step }])
              : lost
                ? dedupe([...here, { id: "staminaLost", value: lost }])
                : here;
            for (const c of (p.change_attr as Obj[] | undefined) ?? []) {
              push(
                String(c.attribute),
                rated ? num(c.value) + num(c.extra_value) * (rated.fixed + rated.perStack) : num(c.value),
                rated ? 0 : num(c.extra_value),
                rated ? 0 : num(p.max_level),
                conds,
                stacked,
                num(c.value_type) === 2,
              );
            }
            break;
          }
          case "NodeBuffTargetEffect":
          case "NodeWeaponEffect": {
            const extra =
              type === "NodeWeaponEffect"
                ? [{ id: "weaponType" }]
                : ((p.trigger_checker as Obj[] | undefined) ?? [])
                    .map((c) => checkerCondition(c, buffId))
                    .filter((c): c is Condition => !!c);
            for (const c of (p.attribute_list as Obj[] | undefined) ?? []) {
              push(
                String(c.attribute),
                num(c.value),
                num(c.extra_value),
                num(p.max_level),
                dedupe([...here, ...extra]),
                false,
                // value_type 2: percent of the base value (Frugal Style: Attack +9 %)
                num(c.value_type) === 2,
              );
            }
            break;
          }
          case "NodeChangeAttrInputValue": {
            const l = n.in_data_pin?.value;
            const v: Sym | undefined =
              Array.isArray(l) && l.length
                ? expr(num(l[0]))
                : typeof n.in_data_args?.value === "number"
                  ? { fixed: n.in_data_args.value, perStack: 0 }
                  : undefined;
            if (!v) unresolved = true;
            else if (v.perStack) push(String(p.attribute), v.fixed, v.perStack, 0, here, true, num(p.value_type) === 2);
            else push(String(p.attribute), v.fixed, 0, 0, here, false, num(p.value_type) === 2);
            break;
          }
          case "NodeRelateAttrChange": {
            // grows with another attribute (e.g. lower HP), up to tar_value_restriction; for HP
            // (src_check_type 3: the lost share) tar_standard_value per src_standard_value % lost
            const src = String(p.src_attr ?? "");
            const max = num(p.tar_value_restriction);
            const lost = src === "hp" && num(p.src_check_type) === 3 && num(p.src_standard_value) > 0;
            const cond: Condition = lost
              ? { id: "hpLow", value: num(p.src_standard_value), step: num(p.tar_standard_value) }
              : { id: src === "hp" ? "hpLow" : "scaling" };
            // the source is a value that this buff gives itself without a condition (Viper Mask: its
            // own Unstable Bomber range +50 % → +25 % coefficient): that value, as a static effect
            // (more range from other items is not counted: a limit)
            const own = !here.length && src !== "hp" ? ownStaticValue(tree.nodes, src) : 0;
            if (own > 0 && num(p.src_standard_value) > 0) {
              const steps = Math.floor(own / num(p.src_standard_value) + 1e-9);
              push(String(p.tar_attr), Math.min(max, steps * num(p.tar_standard_value)), 0, 0, here, false);
              break;
            }
            push(String(p.tar_attr), max, 0, 0, dedupe([...here, cond]), false);
            break;
          }
          case "NodeLimitAttr": {
            // a cap of the entry flow (no condition): it holds as long as the buff
            if (!here.length && depth === 0 && !link)
              for (const c of (p.cost_attr as Obj[] | undefined) ?? [])
                limits.push({ attr: String(c.attribute), value: num(c.value), priority: num(c.priority) });
            break;
          }
          case "NodeDistanceDamage": {
            // changes with the distance to the target: value + increase per interval m beyond
            // distance (while the threshold op holds), up to max_distance; the effect's value is
            // the one at max_distance, the scenario's distance gives its share (distanceShare)
            const steps = num(p.interval) > 0 ? Math.floor((num(p.max_distance) - num(p.distance)) / num(p.interval) + 1e-9) : 0;
            const v = num(p.value) + num(p.increase) * Math.max(0, steps);
            const cond: Condition = {
              id: "distance",
              value: num(p.max_distance),
              from: num(p.distance),
              op: num(p.op),
              step: num(p.increase),
              interval: num(p.interval),
              base: num(p.value),
            };
            push(String(p.attribute), v, 0, 0, dedupe([...here, cond]), false);
            break;
          }
        }
      }
      if (type === "NodeCastBuffToTarget") {
        const sub = num(p.buff_id);
        // the sub-buff runs at the level of this buff if it has data for it (mapping_buff,
        // or per-level values like Quick Toss), otherwise at the given buff_lv
        const given = num(p.buff_lv, 1) || 1;
        const lv = p.mapping_buff || levels[`(${sub}, ${level})`] ? level : given;
        // a cast on the turret that the player controls (Turret Enhancement: "Facilities DMG"): its
        // changes are the turret's, text only (the turret's own unit; the holder for the walk)
        const tl = n.in_data_pin?.target_uid;
        const onTurret =
          Array.isArray(tl) && !!tl.length && tree.nodes[String(tl[0])]?.effect_params?.type === "NodeGetHolderTurretUid";
        const t = onTurret ? target : castTarget(n);
        // caster of the sub-buff: the caster_uid pin, else this buff's holder
        const cl = n.in_data_pin?.caster_uid;
        const csrc = Array.isArray(cl) && cl.length ? (tree.nodes[String(cl[0])]?.effect_params?.type ?? "") : "";
        const subCaster = csrc === "NodeGetCasterID" ? caster : target;
        // behind the gate: everything the sub-buff does; before it: only sub-buffs of the
        // same keyword family can hold the gate (110800001 of 110800000)
        const sameFamily = Math.floor(sub / 100000) === Math.floor(buffId / 100000);
        if (gated || sameFamily) {
          const subLink = gated ? (link ? { gate: 0, bb: link.bb } : null) : link;
          casts.push(
            this.collect(sub, lv, here, t, depth + 1, seen, subLink, subCaster, degree).then(async (r) => {
              // a mapped level without data: fall back to the given level
              if (!r.effects.length && r.unresolved && lv !== given) {
                r = await this.collect(sub, given, here, t, depth + 1, seen, subLink, subCaster, degree);
              }
              effects.push(
                ...r.effects
                  .map((e): AttrEffect => (onTurret ? { ...e, bucket: "other", facility: true } : e))
                  .map((e) =>
                  share < 1
                    ? {
                        ...e,
                        value: e.value * share,
                        perStack: e.perStack * share,
                        source: `${buffId}:r${shareNode}`,
                        sources: e.sources ?? (e.source ? [e.source] : []),
                        at: (e.at ?? 0) + at,
                      }
                    : { ...e, at: (e.at ?? 0) + at },
                ),
              );
              if (r.unresolved && gated) unresolved = true;
            }),
          );
        }
      }
      const nextGated = gated || opensGate;
      const branchShare = randomShares(type, p);
      // time of the outputs: a delay runs them later, a loop first after its interval
      const later = at + delayOf(type, n);
      // a check of the count of "enemies within n m": the branch says whether it holds
      const aoi = type === "NodeBuffIfTask" ? aoiCountCheck(tree.nodes, n) : null;
      // an HP check of a unit (hp / max_hp compared with a share): the player's or the target's HP
      const hpCheck = type === "NodeBuffIfTask" ? hpCompare(tree.nodes, n, castTarget, target) : null;
      // the "False" branch of a check of buffs or of a unit's class: the check does not hold
      const negatable = type === "NodeBuffCheckerTask" ? (own ?? []).filter((c) => c.id === "buff" || c.id === "enemyClass") : [];
      for (const out in n.event_action ?? {}) {
        // a gate check only opens its "True" branch
        const g = opensGate && out === "False" ? gated : nextGated;
        const s = branchShare?.[out];
        let branch =
          aoi && (out === "True" || out === "False")
            ? here.map((c) =>
                c.id === "nearby" && c.value === aoi.range && c.count === undefined
                  ? { ...c, op: aoi.op, count: aoi.count, negate: out === "False" }
                  : c,
              )
            : here;
        if (hpCheck && (out === "True" || out === "False"))
          branch = dedupe([...branch, out === "True" ? hpCheck : { ...hpCheck, op: invertOp(hpCheck.op!) }]);
        if (out === "False" && negatable.length === 1)
          branch = branch.map((c) => (c === negatable[0] ? { ...c, negate: !c.negate } : c));
        for (const next of n.event_action![out] ?? [])
          walk(next, branch, g, s === undefined ? share : share * s, s === undefined ? shareNode : id, later);
      }
    };

    walk(tree.entry, parentConds, !gate);
    await Promise.all(casts);
    // metres in the air (Gravity Tide Set): a stack every min_dist metres, one lost every loop
    // interval of a degrading dispel; the scenario computes the mean stacks from them (airDistStacks)
    const air = airDistParams(tree.nodes);
    if (air)
      for (let i = 0; i < effects.length; i++)
        if (effects[i].conditions.some((c) => c.id === "on_air_dist_trigger" && c.value === undefined))
          effects[i] = {
            ...effects[i],
            conditions: effects[i].conditions.map((c) =>
              c.id === "on_air_dist_trigger" && c.value === undefined ? { ...c, value: air.metres, interval: air.lossEvery } : c,
            ),
          };
    return { effects, unresolved, limits };
  }
}

/**
 * The value of a NodeCustomCalculate formula: numbers, the named parameters, + − * / and brackets;
 * anything else gives NaN.
 */
export function evalFormula(formula: string, vars: Record<string, number>): number {
  const tokens = formula.replace(/\s+/g, "").match(/\d+(?:\.\d+)?|[A-Za-z_]\w*|[-+*/()]|./g) ?? [];
  let i = 0;
  const peek = () => tokens[i];
  const factor = (): number => {
    const t = tokens[i++];
    if (t === undefined) return NaN;
    if (t === "(") {
      const v = expr();
      return tokens[i++] === ")" ? v : NaN;
    }
    if (t === "-") return -factor();
    if (/^[A-Za-z_]/.test(t)) return t in vars ? vars[t] : NaN;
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

/**
 * The level pin of a change that counts the shield in steps of the max HP: floor(sum_field / (max_hp
 * × p %)) (NodeMathFloor of a division of NodeGetFloatAttr sum_field by NodeGetFloatAttr max_hp with
 * `percent` p). Returns p (the % of max HP per level), 0 for other pins.
 */
function shieldStep(nodes: Record<string, TreeNode>, id: number): number {
  const node = (i: unknown) => nodes[String(num(i as Value))];
  const pinOf = (n: TreeNode | undefined, name: string) => {
    const l = n?.in_data_pin?.[name];
    return Array.isArray(l) && l.length ? node(l[0]) : undefined;
  };
  const floor = node(id);
  if (floor?.effect_params?.type !== "NodeMathFloor") return 0;
  const div = pinOf(floor, "data");
  if (div?.effect_params?.type !== "NodeBBFloatCalculation" || num(div.effect_params.params?.operation) !== 3) return 0;
  const a = pinOf(div, "data1")?.effect_params;
  const b = pinOf(div, "data2")?.effect_params;
  if (a?.type !== "NodeGetFloatAttr" || !SHIELD_ATTRS.has(String(a.params?.attr_name))) return 0;
  if (b?.type !== "NodeGetFloatAttr" || !MAX_HP_ATTRS.has(String(b.params?.attr_name))) return 0;
  const shieldPct = num(a.params?.percent, 100);
  const hpPct = num(b.params?.percent, 100);
  return shieldPct > 0 ? (hpPct * 100) / shieldPct : 0;
}

/**
 * The level of a change per share of lost stamina: a chain of NodeBBFloatCalculation, NodeConstFloat
 * and NodeMathFloor over NodeGetFloatAttr sp and max_sp (Power of Striving 589419000:
 * floor(10 − sp / max_sp × 10)). Evaluated at 0, 50 and 100 % stamina: a level that falls
 * linearly with the stamina, 0 at full stamina, gives the stamina lost in % per level (10); 0 for
 * any other chain.
 */
function staminaLostStep(nodes: Record<string, TreeNode>, id: number): number {
  let reads = false;
  const at = (ratio: number) => {
    const ev = (i: number, guard = 0): number => {
      const n = nodes[String(i)];
      if (!n || guard > 12) return NaN;
      const type = n.effect_params?.type ?? "";
      const p = n.effect_params?.params ?? {};
      const pin = (name: string) => {
        const l = n.in_data_pin?.[name];
        if (Array.isArray(l) && l.length) return ev(num(l[0]), guard + 1);
        const arg = n.in_data_args?.[name];
        return typeof arg === "number" ? arg : NaN;
      };
      switch (type) {
        case "NodeConstFloat":
        case "NodeConstInt":
          return num(p.value);
        case "NodeIntToFloat":
          return pin("data");
        case "NodeMathFloor":
          return Math.floor(pin("data") + 1e-9);
        case "NodeGetFloatAttr": {
          const share = num(p.percent, 100) / 100;
          if (p.attr_name === STAMINA) {
            reads = true;
            return ratio * BASE_MAX_STAMINA * share;
          }
          return p.attr_name === MAX_STAMINA ? BASE_MAX_STAMINA * share : NaN;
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
              return b ? a / b : NaN;
            default:
              return NaN;
          }
        }
        default:
          return NaN;
      }
    };
    return ev(id);
  };
  const full = at(1);
  const half = at(0.5);
  const none = at(0);
  if (!reads || ![full, half, none].every(Number.isFinite) || full !== 0 || none <= 0) return 0;
  if (Math.abs(half - none / 2) > 1) return 0;
  return 100 / none;
}

/** Gate of a linked evaluation: the mod buff and the source of blackboard values. */
interface Link {
  /** Collect only behind a check that this buff exists (0 = everything). */
  gate: number;
  bb: { buffId: number; level: number };
}

/** A checker node that tests "buff exists" for this buff id. */
function refsBuff(p: Obj, buffId: number): boolean {
  const list = [...((p.trigger_checker as Obj[] | undefined) ?? []), ...((p.condition as Obj[] | undefined) ?? [])];
  return list.some((c) => {
    const q = (c.params ?? {}) as Obj;
    return c.type === "buff_checker" && num(q.buff_id) === buffId && q.exist !== false;
  });
}

/**
 * Bucket of a "highland" attribute of the Downstar sub-attributes (more DMG against enemies standing
 * lower, per metre of height): Weapon DMG, Status DMG, Elemental DMG, Crit DMG. Null for others.
 */
export function highlandBucket(attr: string): Bucket | null {
  if (attr === "highland_crit_dam_rate") return "critDmg";
  const m = /^(attack_type|element_type)_highland_dam_add_rate_(\w+)$/.exec(attr);
  if (!m) return null;
  const b = bucketOf(`${m[1]}_dam_add_rate_${m[2]}`);
  return b === "other" ? null : b;
}

/**
 * Attributes that only count against targets with a status (e.g. debuff_type_crit_rate_add_rate_mark):
 * the status of their bucket ("vs.mark.critRate"), which gates them in the damage model.
 */
function targetCondition(attr: string): Condition | null {
  if (!/^debuff_type_/.test(attr)) return null;
  const status = statusOfBucket(bucketOf(attr));
  return status ? { id: "targetStatus", status } : { id: "targetStatus" };
}

/** A key of a condition with its numbers ("hp/90/3": HP below 90 %). */
export const conditionKey = (c: Condition): string =>
  `${c.id}/${c.value ?? ""}${c.op !== undefined ? `/${c.op}` : ""}${c.step !== undefined ? `/s${c.step}` : ""}${c.abs ? "/abs" : ""}${c.enter ? "/enter" : ""}` +
  `${c.from !== undefined ? `/f${c.from}` : ""}${c.interval !== undefined ? `/i${c.interval}` : ""}${c.base !== undefined ? `/b${c.base}` : ""}` +
  `${c.count !== undefined ? `/c${c.count}` : ""}${c.negate ? "/not" : ""}${c.camp !== undefined ? `/u${c.camp}` : ""}` +
  `${c.traits ? `/t${c.traits.join(",")}` : ""}${c.buffs ? `/b${c.buffs.join(",")}` : ""}` +
  `${c.classes ? `/p${c.classes.join(",")}` : ""}${c.self ? "/self" : ""}${c.status ? `/s${c.status}` : ""}` +
  `${c.linger ? `/l${c.linger}` : ""}`;

/** Falling (StateAction 40): one of the airborne states, for conditions that stand for all of them. */
const AIR_STATE = 40;
const AIR_STATE_IDS = new Set([2, 29, 40, 83, 95, 110, 111]);

/** A NodeChecker whose trigger is "the buff has stacks" (buff_stack_checker > 0 or ≥ 1). */
function hasOwnStacks(p: Obj): boolean {
  const list = (p.trigger_checker as Obj[] | undefined) ?? [];
  return (
    list.length > 0 &&
    list.every((c) => {
      const q = (c.params ?? {}) as Obj;
      return c.type === "buff_stack_checker" && ((num(q.op) === 2 && num(q.value) === 0) || (num(q.op) === 0 && num(q.value) === 1));
    })
  );
}

/**
 * Stacks that the time in the air builds: a loop behind "in an airborne state" adds stacks
 * (NodeChangeBuffStack operation 0), a loop behind "not in it" removes them (operation 2):
 * cradle Tactical Leap, +3 per second in the air, −1 per second on the ground. Returns gained /
 * lost per second (3), 0 for other trees.
 */
/**
 * The metres per stack (NodeSetAirDistParam min_dist) and the seconds per lost stack (a loop that
 * degrades the stack buff: NodeBuffLoopTask → … → NodeDispelBuff with degrade) of a tree; null without
 * the node. A tree without such a loop: 0 (no loss).
 */
function airDistParams(nodes: Record<string, TreeNode>): { metres: number; lossEvery: number } | null {
  const set = Object.values(nodes).find((n) => n.effect_params?.type === "NodeSetAirDistParam");
  if (!set || set.effect_params?.params?.is_open === false) return null;
  const metres = num(set.effect_params?.params?.min_dist, 5);
  let lossEvery = 0;
  for (const n of Object.values(nodes)) {
    if (n.effect_params?.type !== "NodeBuffLoopTask") continue;
    const seen = new Set<number>();
    const stack = [...(n.event_action?.loop_trigger ?? [])];
    while (stack.length) {
      const x = stack.pop()!;
      if (seen.has(x)) continue;
      seen.add(x);
      const m = nodes[String(x)];
      if (m?.effect_params?.type === "NodeDispelBuff" && m.effect_params.params?.degrade) {
        lossEvery = num(n.effect_params.params?.loop_time, 0);
        break;
      }
      for (const port in m?.event_action ?? {}) stack.push(...(m!.event_action![port] ?? []));
    }
    if (lossEvery) break;
  }
  return metres > 0 ? { metres, lossEvery } : null;
}

function airStackRatio(nodes: Record<string, TreeNode>): number {
  const rate = (inAir: boolean, op: number): number => {
    for (const id in nodes) {
      const n = nodes[id];
      if (n.effect_params?.type !== "NodeChecker") continue;
      const list = ((n.effect_params.params?.trigger_checker as Obj[] | undefined) ?? []).map((c) => [c.type, (c.params ?? {}) as Obj] as const);
      // the airborne states (and "has stacks" for the loss)
      const states = list.filter(([t]) => t === "state_checker");
      if (
        !states.length ||
        !states.every(([, q]) => AIR_STATE_IDS.has(num(q.state)) && (q.in_state !== false) === inAir) ||
        !list.every(([t]) => t === "state_checker" || t === "buff_stack_checker")
      )
        continue;
      for (const l of n.event_action?.trigger ?? []) {
        const loop = nodes[String(l)];
        if (loop?.effect_params?.type !== "NodeBuffLoopTask") continue;
        const every = num(loop.effect_params.params?.loop_time, 1) || 1;
        for (const c of loop.event_action?.loop_trigger ?? []) {
          const ch = nodes[String(c)];
          if (ch?.effect_params?.type !== "NodeChangeBuffStack" || num(ch.effect_params.params?.operation) !== op) continue;
          const v = ch.in_data_pin?.data;
          const src = Array.isArray(v) && v.length ? nodes[String(v[0])]?.effect_params : undefined;
          const amount =
            src?.type === "NodeConstInt" || src?.type === "NodeConstFloat" ? num(src.params?.value) : num(ch.in_data_args?.data, 1);
          return amount / every;
        }
      }
    }
    return 0;
  };
  const gain = rate(true, 0);
  const loss = rate(false, 2);
  return gain > 0 && loss > 0 ? gain / loss : 0;
}

/** The opposite comparison (OpType: GE 0, LE 1, GREATER 2, LESS 3, EQUAL 4, NE 5). */
export function invertOp(op: number): number {
  return [3, 2, 1, 0, 5, 4][op] ?? op;
}

/**
 * A NodeBuffIfTask whose condition compares a unit's HP share with a number (NodeCompareFloat of
 * hp / max_hp: 320000301 "a boss below 30 % HP"): the player's HP ("hp") or the target's
 * ("targetHp") in %, with the operation of the "True" branch. Null for other checks.
 */
function hpCompare(
  nodes: Record<string, TreeNode>,
  n: TreeNode,
  castTarget: (n: TreeNode, pin?: string) => "self" | "enemy",
  holder: "self" | "enemy",
): Condition | null {
  const node = (l: Value[] | undefined) => (Array.isArray(l) && l.length ? nodes[String(l[0])] : undefined);
  const cmp = node(n.in_data_pin?.Condition);
  if (cmp?.effect_params?.type !== "NodeCompareFloat") return null;
  const div = node(cmp.in_data_pin?.data1);
  if (div?.effect_params?.type !== "NodeBBFloatCalculation" || num(div.effect_params.params?.operation) !== 3) return null;
  const a = node(div.in_data_pin?.data1);
  const b = node(div.in_data_pin?.data2);
  const attrOf = (x: TreeNode | undefined) =>
    x?.effect_params?.type === "NodeGetFloatAttr" || x?.effect_params?.type === "NodeGetTargetFloatAttr"
      ? String(x.effect_params.params?.attr_name ?? "")
      : "";
  if (attrOf(a) !== "hp" || !MAX_HP_ATTRS.has(attrOf(b))) return null;
  let value: number | undefined;
  const d2 = node(cmp.in_data_pin?.data2)?.effect_params;
  if (d2?.type === "NodeConstFloat" || d2?.type === "NodeConstInt") value = num(d2.params?.value);
  else if (typeof cmp.in_data_args?.data2 === "number") value = cmp.in_data_args.data2;
  if (value === undefined) return null;
  const unit = a!.effect_params!.type === "NodeGetTargetFloatAttr" && a!.in_data_pin?.target_id ? castTarget(a!, "target_id") : holder;
  const op = num(cmp.effect_params.params?.operation);
  return unit === "enemy" ? { id: "targetHp", op, value: value * 100 } : { id: "hp", op, value: value * 100 };
}

/**
 * A NodeBuffIfTask whose condition compares the entity count of a NodeGetAoiEntity with a number
 * (NodeCompareInt: Head-on Conflict "count > 0", Secluded Strike "count ≥ 1" on the False branch):
 * the range of the AOI node, the operation and the number. Null for other checks.
 */
function aoiCountCheck(
  nodes: Record<string, TreeNode>,
  n: TreeNode,
): { range: number; op: number; count: number } | null {
  const pin = n.in_data_pin?.Condition;
  if (!Array.isArray(pin) || !pin.length) return null;
  const cmp = nodes[String(pin[0])];
  if (cmp?.effect_params?.type !== "NodeCompareInt") return null;
  const d1 = cmp.in_data_pin?.data1;
  if (!Array.isArray(d1) || d1.length < 3 || d1[2] !== "entity_count") return null;
  const aoi = nodes[String(d1[0])];
  if (aoi?.effect_params?.type !== "NodeGetAoiEntity") return null;
  let count: number | undefined;
  const d2 = cmp.in_data_pin?.data2;
  if (Array.isArray(d2) && d2.length) {
    const c = nodes[String(d2[0])]?.effect_params;
    if (c?.type === "NodeConstInt" || c?.type === "NodeConstFloat") count = num(c.params?.value);
  } else if (typeof cmp.in_data_args?.data2 === "number") count = cmp.in_data_args.data2;
  if (count === undefined) return null;
  return { range: num(aoi.effect_params.params?.aoi_range), op: num(cmp.effect_params.params?.operation), count };
}

function dedupe(conds: Condition[]): Condition[] {
  const seen = new Set<string>();
  return conds.filter((c) => {
    const k = conditionKey(c);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/**
 * Share of each branch of a random choice: NodeBuffRandomTask picks process_k with the weight
 * probability_dict[k]; NodeBuffRandomSelectTask picks random_num of the random_nodes_dict
 * branches with equal chance. Null for other nodes.
 */
function randomShares(type: string, p: Obj): Record<string, number> | null {
  if (type === "NodeBuffRandomTask") {
    const dict = (p.probability_dict ?? {}) as Obj;
    const total = Object.values(dict).reduce<number>((s, v) => s + Math.max(0, num(v)), 0);
    if (!total) return null;
    const out: Record<string, number> = {};
    for (const k in dict) out[`process_${k}`] = Math.max(0, num(dict[k])) / total;
    return out;
  }
  if (type === "NodeBuffRandomSelectTask") {
    const keys = Object.keys((p.random_nodes_dict ?? {}) as Obj);
    if (!keys.length) return null;
    const share = Math.min(1, Math.max(1, num(p.random_num, 1)) / keys.length);
    const out: Record<string, number> = {};
    for (const k of keys) out[`process_${k}`] = share;
    return out;
  }
  return null;
}

/**
 * Add up the branches of a random choice that change the same attribute in the same way
 * (Golden Wool: Weapon DMG 0 %, 2 % … 12 % at random every second = 6 % on average).
 */
function sumRandomShares(list: AttrEffect[]): AttrEffect[] {
  const out: AttrEffect[] = [];
  const byKey = new Map<string, AttrEffect>();
  for (const e of list) {
    if (!/:r\d+$/.test(e.source ?? "")) {
      out.push(e);
      continue;
    }
    const key = JSON.stringify({ ...e, value: 0, perStack: e.perStack ? 1 : 0, sources: null });
    const prev = byKey.get(key);
    if (prev) {
      prev.value += e.value;
      prev.perStack += e.perStack;
      prev.sources = [...new Set([...(prev.sources ?? []), ...(e.sources ?? [])])];
    } else {
      const copy = { ...e };
      byKey.set(key, copy);
      out.push(copy);
    }
  }
  return out;
}

/** Seconds until a node runs its outputs: the delay of NodeBuffDelayTask, the first loop of NodeBuffLoopTask. */
function delayOf(type: string, n: TreeNode): number {
  const p = n.effect_params?.params ?? {};
  if (type === "NodeBuffDelayTask") {
    const arg = n.in_data_args?.delay_time;
    return Math.max(0, typeof arg === "number" ? arg : num(p.delay_time, 0.1));
  }
  if (type === "NodeBuffLoopTask" && !p.start_trigger) {
    const arg = n.in_data_args?.loop_time;
    return Math.max(0, typeof arg === "number" ? arg : num(p.loop_time, 0.5));
  }
  return 0;
}

const buffOf = (source: string | undefined): string => (source ?? "").split(":")[0];

/**
 * Fold the steps of a course into one effect: changes of the same attribute by the same buff,
 * with the same conditions, that come later (delays, loops) and work against the start value
 * (Weapon Symphony: Fire Rate +10 %, then −1 % after each second for 6 s; Healing Fortification:
 * +10 % and −10 % after 10 s). Effects of one buff with the same step times get one group.
 */
export function foldCourses(list: AttrEffect[]): AttrEffect[] {
  const groups = new Map<string, AttrEffect[]>();
  const keyOf = (e: AttrEffect) =>
    JSON.stringify([e.attr, e.bucket, e.target, e.maxStacks, e.duration, e.conditions, buffOf(e.source)]);
  for (const e of list) {
    if (e.perStack) continue;
    const k = keyOf(e);
    groups.set(k, [...(groups.get(k) ?? []), e]);
  }
  const drop = new Set<AttrEffect>();
  const out = new Map<AttrEffect, AttrEffect>();
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    const start = Math.min(...g.map((e) => e.at ?? 0));
    const first = g.filter((e) => (e.at ?? 0) === start);
    const steps = g.filter((e) => (e.at ?? 0) > start);
    if (first.length !== 1 || !steps.length) continue;
    const base = first[0];
    // only changes against the start value: a decay or an end
    if (!base.value || steps.some((s) => Math.sign(s.value) !== -Math.sign(base.value))) continue;
    steps.sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
    const course = steps.map((s) => ({ at: Math.round(((s.at ?? 0) - start) * 1000) / 1000, delta: s.value }));
    const sources = [base, ...steps].flatMap((e) => e.sources ?? (e.source ? [e.source] : []));
    out.set(base, { ...base, course, sources });
    for (const s of steps) drop.add(s);
  }
  const folded = list.filter((e) => !drop.has(e)).map((e) => out.get(e) ?? e);
  // one group per buff and step times
  for (const e of folded) {
    if (e.course) e.group = `${buffOf(e.source)}@${e.course.map((s) => s.at).join(",")}`;
  }
  return folded;
}

/**
 * The same change node reached on several paths (Cryo Catalyst: after a keyword proc and while
 * a buff exists): one effect, the path with the fewest conditions.
 */
function mergeSameNode(list: AttrEffect[]): AttrEffect[] {
  const out = new Map<string, AttrEffect>();
  const rest: AttrEffect[] = [];
  for (const e of list) {
    if (!e.source || /:r\d+$/.test(e.source)) {
      rest.push(e);
      continue;
    }
    const key = JSON.stringify([e.source, e.attr, e.value, e.perStack, e.maxStacks, e.duration, e.target, e.course ?? null]);
    const prev = out.get(key);
    if (!prev || e.conditions.length < prev.conditions.length) out.set(key, e);
  }
  // keep the order of the list
  const keep = new Set([...out.values(), ...rest]);
  return list.filter((e) => keep.has(e));
}

/** Drop exact duplicates (the same sub-buff cast from two places with the same trigger). */
function mergeEffects(list: AttrEffect[]): AttrEffect[] {
  const out = new Map<string, AttrEffect>();
  for (const e of list) out.set(JSON.stringify(e), e);
  return [...out.values()];
}

/** Settings of one effect in the calculator. */
export interface EffectSetting {
  on: boolean;
  /** Active stacks (0..maxStacks). */
  stacks: number;
  /** Share of the time the effect is active, 0..1. */
  uptime: number;
}

/** Default: on, all stacks, always active. */
export function defaultSetting(e: AttrEffect): EffectSetting {
  return { on: true, stacks: e.maxStacks, uptime: targetHpShare(e) ?? counterShare(e) ?? 1 };
}

/**
 * The default uptime of an effect that a counter gives (condition "counter" with n: 1 of n counted
 * events, Explosive Shrapnel 1 of 20 Shrapnel triggers): 1 / n. Null without such a counter.
 */
export function counterShare(e: Pick<AttrEffect, "conditions">): number | null {
  const c = e.conditions.find((x) => x.id === "counter" && (x.value ?? 0) >= 2);
  return c ? 1 / c.value! : null;
}

/**
 * The default uptime of an effect with a threshold of the target's HP: the share of the HP range in
 * which it holds, as if the target lost its HP evenly ("below 30 %": 0.3, "above 80 %": 0.2; two
 * thresholds: the overlap). The target's HP is no quantity of the scenario (the training dummy does
 * not die): an assumption with this start value. Null without such a threshold.
 */
export function targetHpShare(e: Pick<AttrEffect, "conditions">): number | null {
  let lo = 0;
  let hi = 100;
  let any = false;
  for (const c of e.conditions) {
    if (c.id !== "targetHp" || c.op === undefined || c.value === undefined) continue;
    any = true;
    const v = Math.max(0, Math.min(100, c.value));
    if (c.op === 0 || c.op === 2) lo = Math.max(lo, v);
    else if (c.op === 1 || c.op === 3) hi = Math.min(hi, v);
  }
  return any ? Math.max(0, hi - lo) / 100 : null;
}

/**
 * Average value of an effect with its setting; with a combat scenario (see scenario.ts) an effect
 * whose conditions the scenario decides counts with the scenario's share instead of its uptime.
 */
export function effectValue(e: AttrEffect, setting: EffectSetting, sc?: Scenario | null): number {
  const s = scenarioSetting(e, setting, sc);
  if (!s.on) return 0;
  const stacks = Math.max(0, Math.min(e.maxStacks, Math.round(s.stacks)));
  const uptime = Math.max(0, Math.min(1, s.uptime));
  return (e.value + e.perStack * stacks) * uptime;
}

/** Effects that the calculator can use: model bucket and on the player. */
export function modelEffects(effect: BuffEffect): AttrEffect[] {
  return effect.effects.filter((e) => e.bucket !== "other" && e.target === "self");
}

/**
 * What a tree changes of an attribute without a condition (NodeChangeAttr of plain values that a
 * NodeBuffNone starts), 0 if nothing.
 */
function ownStaticValue(nodes: Record<string, TreeNode>, attr: string): number {
  let sum = 0;
  for (const id in nodes) {
    const ep = nodes[id].effect_params;
    if (ep?.type !== "NodeChangeAttr") continue;
    const entry = Object.values(nodes).some(
      (n) => n.effect_params?.type === "NodeBuffNone" && Object.values(n.event_action ?? {}).some((l) => l.includes(Number(id))),
    );
    if (!entry || nodes[id].in_data_pin?.extra_level) continue;
    for (const c of (ep.params?.change_attr as Obj[] | undefined) ?? [])
      if (c.attribute === attr && num(c.value_type, 1) === 1) sum += num(c.value);
  }
  return sum;
}

/** Minimal shape of a mod entry (see mods.ts EntryLevel). */
interface EntryLike {
  level: number;
  buffId: number;
  attrs: { attr: string; bucket: Bucket; value: number; percentOfBase: boolean }[];
}

/**
 * Effects of a mod entry: its direct attributes (static) or its buff. `hostBuffId` (a keyword
 * buff, for weapon mod core effects) adds the branches of the keyword tree that check for the
 * entry's buff (see BuffEvaluator.evaluateLinked).
 */
export async function entryEffect(
  ev: BuffEvaluator,
  entry: EntryLike,
  host?: { buffId: number; holder: "self" | "enemy" } | null,
): Promise<BuffEffect> {
  const own = await entryEffectOwn(ev, entry);
  if (!host?.buffId || !entry.buffId || entry.attrs.length) return own;
  const linked = await ev.evaluateLinked(entry.buffId, entry.level, host.buffId, host.holder);
  if (!linked.effects.length) return own;
  const effects = mergeEffects([...own.effects, ...linked.effects]);
  const auto = effects.some((e) => e.bucket !== "other" && e.target === "self");
  return {
    kind: auto ? "auto" : "text",
    effects,
    unresolved: own.unresolved || linked.unresolved,
    ...(own.limits ? { limits: own.limits } : {}),
  };
}

function entryEffectOwn(ev: BuffEvaluator, entry: EntryLike): Promise<BuffEffect> {
  if (entry.attrs.length) {
    const effects: AttrEffect[] = entry.attrs.map((a) => ({
      attr: a.attr,
      // "percent of the base value" (Attack, magazine, Psi Intensity +x %) has its own bucket
      bucket: a.bucket,
      value: a.value,
      perStack: 0,
      maxStacks: 0,
      duration: 0,
      conditions: [],
      target: "self",
    }));
    const auto = effects.some((e) => e.bucket !== "other");
    return Promise.resolve({ kind: auto ? "auto" : "text", effects, unresolved: false });
  }
  if (entry.buffId) return ev.evaluate(entry.buffId, entry.level);
  return Promise.resolve({ kind: "text", effects: [], unresolved: false });
}

/**
 * Conditions that only say how a buff is started (event triggers). The evaluator reports one effect
 * per start path (e.g. "after a reload" and "after using a syringe" for the same Bastille buff);
 * these are alternatives for the same value, not additive.
 */
const TRIGGER_IDS = new Set([
  "hit",
  "kill",
  "hurt",
  "death",
  "reload",
  "keyword",
  "item",
  "counter",
  "buff",
  "use_heal_item_pre_effect_check",
  "scene_checker",
  "skill_checker",
  "on_air_dist_trigger",
]);

const OBSCURE_IDS = new Set(["use_heal_item_pre_effect_check", "scene_checker", "skill_checker", "on_air_dist_trigger"]);

/** Merge effects with the same numbers and the same non-trigger conditions: they are alternative start paths. */
export function dedupeAlternatives(list: AttrEffect[]): AttrEffect[] {
  const out = new Map<string, AttrEffect>();
  for (const e of list) {
    const rest = e.conditions
      .filter((c) => !TRIGGER_IDS.has(c.id))
      .map(conditionKey)
      .sort();
    const key = [e.attr, e.value, e.perStack, e.maxStacks, e.duration, e.target, ...rest].join("|");
    const prev = out.get(key);
    // keep the most general path: fewest conditions, then ids that have a readable label
    const score = (x: AttrEffect) => x.conditions.length * 10 + x.conditions.filter((c) => OBSCURE_IDS.has(c.id)).length;
    if (!prev || score(e) < score(prev)) out.set(key, e);
  }
  return [...out.values()];
}
