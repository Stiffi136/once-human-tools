/**
 * Logic trees for the combat simulation: a small, event-driven interpreter for the buff
 * trees of the game (weapon traits, mod and armor effects).
 *
 * The trees are graphs of nodes (see docs/research.md, section "Simulation"):
 *   - flow nodes run at once and pass the flow on (NodeBuffNone, NodeBuffIfTask,
 *     NodeBuffCheckerTask, NodeBuffProbabilityTask, NodeBuffRandomTask);
 *   - task nodes register when the flow reaches them and run their outputs later: on an
 *     event (NodeAttackEvent, NodeChecker, NodeReloadSucEvent, NodeCustomEvent, ...) or on
 *     a timer (NodeBuffDelayTask, NodeBuffLoopTask);
 *   - effect nodes change the state (NodeChangeAttr, NodeCastBuffToTarget, NodeDispelBuff,
 *     NodeChangeBuffStack, blackboard nodes, ...);
 *   - utility nodes compute values on demand through the data pins (constants, attributes,
 *     buff stacks, blackboard values, arithmetic, comparisons).
 *
 * Effects belong to the task that triggered them. A task with reset_last_effect removes the
 * effects of its last run before it runs again; a NodeChecker removes them on its reset
 * checkers (or when its condition fails, with auto_reset_trigger). Effects of a buff end
 * with the buff. Semantics come from the editor docs of the node classes
 * (dcs_extend/command/logic_tree); details that the docs leave open are assumptions.
 *
 * No framework code; the program (trees and buff records) is plain JSON, so it can go to a
 * web worker.
 */
import type { Value } from "./bindict";
import type { BuffEvaluator } from "./buff-effects";

type Obj = Record<string, Value>;

/** The player and the target (a training dummy: one enemy, no other units). */
export type Unit = "self" | "enemy";

export interface SimNode {
  type: string;
  params: Obj;
  /** Flow outputs: port -> node ids. */
  out: Record<string, number[]>;
  /** Data pins: name -> [source node, port, field]. */
  pins: Record<string, Value[]>;
  /** Fixed values of data pins without a link. */
  args: Obj;
}

export interface SimTree {
  entry: number;
  nodes: Record<string, SimNode>;
}

/** A buff record with its tree (one buff level). */
export interface SimBuffDef {
  key: string;
  id: number;
  level: number;
  /** Seconds; 0 = permanent. */
  life: number;
  /** buff_max_stack; 0 or less = no stacks (1). */
  maxStack: number;
  /** multi_buff_limit: independent copies. */
  multi: number;
  /** Stacks lost when the life time ends (0 = the buff ends). */
  degradeStack: number;
  /** Share of the stacks lost when the life time ends or on a degrading dispel (degrade_stack_percent, 0..1). */
  degradePercent?: number;
  /** Seconds until the next loss after the first one (degrade_time; 0 = the life time). */
  degradeTime?: number;
  /** buff_tag: keyword status ids (301 Burn, ...). */
  tags: number[];
  tree: SimTree | null;
  /** Keyword buffs (Shrapnel, Burn, ...) are not interpreted: the damage model does them. */
  keyword: string | null;
  /**
   * A sub-buff of a keyword (e.g. 110305000): keyword logic that the simulation does not run, but
   * its branches behind a check of another item's buff (`tree`: only those, see linkedTree).
   */
  keywordSub?: boolean;
  /**
   * A keyword buff: the key of a copy whose tree holds only its branches behind a check of another
   * item's buff (a weapon mod: Shoot Out when Fast Gunner triggers). The simulation adds the copy at
   * each proc of the keyword (see linkedTree).
   */
  linked?: string;
  /** The buffs that the checks of the linked branches ask for (the copy and the keyword's sub-buffs). */
  gates?: number[];
  /**
   * The buff ends on a weapon switch: destroy_condition_list has DestroyCondition.SWITCH_GUN (9)
   * (dcs_extend/component/buff/buff_const; e.g. Reverb of Finale, Shield Breaker).
   */
  switchEnds?: boolean;
}

/** Everything the interpreter needs: plain JSON. */
export interface SimProgram {
  buffs: Record<string, SimBuffDef>;
  /** init_val of the attributes the trees read (char_property_data). */
  attrInit: Record<string, number>;
}

export const buffKey = (id: number, level: number): string => `${id}:${level}`;

const num = (v: Value | undefined, d = 0): number => {
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  const n = Number(v ?? d);
  return Number.isFinite(n) ? n : d;
};

const list = (v: Value | undefined): Value[] => (Array.isArray(v) ? v : []);
const objOf = (v: Value | undefined): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});

// ---------------------------------------------------------------- node classes

/** Flow nodes: they run at once. */
const FLOW = new Set([
  "NodeBuffNone",
  "NodeBuffIfTask",
  "NodeBuffCheckerTask",
  "NodeBuffProbabilityTask",
  "NodeBuffRandomTask",
]);

/** Task nodes: they register and run their outputs on an event or a timer. */
const TASK = new Set([
  "NodeAttackEvent",
  "NodeAttackEventWithCount",
  "NodeAttackEventPro",
  "NodeAttackEmptyEvent",
  "NodeBulletMissEvent",
  "NodeKillEvent",
  "NodeReloadSucEvent",
  "NodeCustomEvent",
  "NodeKeywordEvent",
  "NodeChecker",
  "NodeBuffDelayTask",
  "NodeBuffLoopTask",
]);

/** Effect nodes the interpreter runs. */
const EFFECT = new Set([
  "NodeChangeAttr",
  "NodeChangeAttrInputValue",
  "NodeWeaponEffect",
  "NodeLimitAttr",
  "NodeCastBuffToTarget",
  "NodeDispelBuff",
  "NodeChangeBuffStack",
  "NodeSetBuffStack",
  "NodeExtendBuffTime",
  "NodeBBSaveFloatData",
  "NodeBBSaveIntData",
  "NodeBBSaveIdData",
  "NodeBBChangeIntData",
  "NodeBBChangeFloatData",
  "NodeTriggerCustomEvent",
  "NodeTriggerKeywordEvent",
  "NodeAddAmmunition",
  // Deviant Power of the player (traits: +x; the upkeep of a summon: −x; an ultimate: −9999)
  "NodeBuffDeviationContainment",
  "NodeSetAirDistParam",
  "NodeSetBuffMaxStack",
  // a box that selects the units in an area (no damage itself): the target is in it (one target)
  "NodeAttackBox",
  // an own hit of a tree (RuntimeHost.ownHit; on the player: no damage)
  "NodeAttack",
  // a homing missile to the target ("trigger" when it arrives) and a field of hits on the target
  "NodeMonsterMissile",
  "NodeSpellFieldMissile",
  // a snapshot of a unit's attributes for a later hit (the hit reads the values of its moment)
  "NodeSaveTargetSnapshot",
]);

/** Utility nodes (values through data pins). */
const UTILITY = new Set([
  "NodeConstFloat",
  "NodeConstInt",
  "NodeConstBool",
  "NodeConstStr",
  "NodeGetHolderUid",
  "NodeGetCasterID",
  "NodeGetHoldItemAttr",
  "NodeGetFloatAttr",
  "NodeGetIntAttr",
  "NodeGetTargetFloatAttr",
  "NodeIntToFloat",
  "NodeCast",
  "NodeMathFloor",
  "NodeBBFloatCalculation",
  "NodeBBIntCalculation",
  "NodeCompareInt",
  "NodeCompareFloat",
  "NodeCompareId",
  "NodeGetBuffStack",
  "NodeGetTargetBuffStack",
  "NodeBBLoadFloatData",
  "NodeBBLoadIntData",
  "NodeBBLoadIdData",
  "NodeGetTargetBBFloatData",
  "NodeGetTargetBBIntData",
  "NodeGetTargetBBIdData",
  "NodePackParams",
  "NodeUnpackParams",
  "NodeBreakHitInfo",
  "NodeGetTargetSnapshot",
  "NodeGetSnapshotProperty",
  // a value of a formula of its own (customFormula)
  "NodeCustomCalculate",
  // a length of the difference of two positions: their distance (vecLenDistance)
  "NodeCalcVecLen",
  // a random number for a position (the spot of an explosion): the mean
  "NodeRandomNumber",
]);

/**
 * Nodes without an effect on the damage: pictures, sounds, UI hints, positions, healing,
 * counters of the weapon plaque. They are skipped.
 */
const COSMETIC = new Set([
  "NodeCreateSfx",
  "NodeMaterial",
  "NodeMaterialClient",
  "NodeFrozeMaterial",
  "NodeCreateMount",
  "NodeCreateMountSfx",
  "NodeDelMount",
  "NodeUpdateShootPerf",
  "NodeUpdateShootMerge",
  "NodeUpdateBulletPath",
  "NodeTriggerAimShootHint",
  "NodePlaySoundEvent",
  "NodeAddWeaponPlaqueCount",
  "NodeDebugPrint",
  "NodeMultiTarBendingSfx",
  "NodeMultiTarBendingSfxReset",
  "NodeCreateGuideBendingSfx",
  "NodeGetTargetPos",
  "NodeGetCasterPos",
  "NodeGetDirection",
  "NodeCalDirection",
  "NodeCalculateOffsetPos",
  "NodeCalculateRelativeOffsetPos",
  "NodeRandomPos",
  "NodeConstVector",
  "NodeBBSaveVectorData",
  "NodeBBLoadVectorData",
  "NodeBBVectorCalculation",
  "NodeGetTargetInfo",
  "NodeHeal",
  "NodeShowBuffLifeCountDown",
  "NodeTriggerSkillTips",
  "NodeSwitchSkillTips",
  // physics on the target, defence and UI: no change of the damage dealt
  "NodeExtraVelocity",
  "NodeForcedPull",
  "NodeSpellImmunity",
  "NodeBlockHpDangerEffect",
  // a heat source (temperature of the area) and the freezing of the target (it cannot act)
  "NodeHeatSourceActive",
  "NodeSetupDisability",
]);

/** Sub-buffs of the keywords (1101xxxxx … 1109xxxxx): keyword logic, not interpreted. */
export const isKeywordFamily = (id: number): boolean => id >= 110000000 && id < 111000000;

/** Checkers that are true only at their event (the others describe a state). */
const EVENT_CHECKERS = new Set([
  "attack_checker",
  "attacked_checker",
  "kill_checker",
  "shoot_once_checker",
  "reload_once_suc_checker",
  "attack_empty_checker",
  "change_buff_checker",
  "keyword_event_checker",
  "custom_event_checker",
  "enter_state_checker",
  "switch_gun_checker",
  "on_air_dist_trigger",
  "check_avatar_is_ground",
]);

const SUPPORTED_CHECKERS = new Set([
  ...EVENT_CHECKERS,
  "fight_status_checker",
  "attr_value_checker",
  "attr_percent_comp_checker",
  "define_property_value_checker",
  "buff_checker",
  "attacker_buff_checker",
  "buff_stack_checker",
  "bb_data_checker",
  "unit_prototype_checker",
  "target_buff_tag_checker",
  "buff_tag_type_checker",
  "state_checker",
  "hold_item_check",
  "summer_checker",
  "debuff_type_checker",
]);

/** Checkers that never fire in the simulation (one target that does not die, no states). */
const NEVER = new Set(["kill_checker", "enter_state_checker"]);

/**
 * The weapon switch (StateAction.HOLD_CHANGE in dcs_extend/const/state_const). Without weapon
 * switches in the plan the simulation enters this state once at the start of the fight (the
 * player draws the weapon; assumption) and never leaves it. With switches (`switching`) the
 * player enters it when a switch starts and leaves it when the next weapon is drawn: the state
 * checkers, the "leave" checkers (`enter_state` false) and switch_gun_checker run too.
 */
export const WEAPON_SWITCH_STATE = 45;

/**
 * The reload (StateAction.RELOAD): the player enters it when a reload begins (after the interval
 * of the last shot) and leaves it when the magazine is full again, or when a weapon switch or a
 * refill ends the reload. Enter, leave and state_checker of this state run in every fight.
 */
export const RELOAD_STATE = 18;

/**
 * Shooting (StateAction.SHOOT): the player enters it with the first shot of a gun and stays in it
 * while firing on, until a reload begins or the weapon is switched (continuous fire; an assumption:
 * the game's own end of the state between two shots is not known).
 */
export const SHOOT_STATE = 17;

/** An enter_state_checker that the simulation fires (the weapon switch, the reload, shooting). */
const simulatedState = (p: Obj, switching: boolean): boolean =>
  (num(p.state) === WEAPON_SWITCH_STATE && (p.enter_state !== false || switching)) ||
  num(p.state) === RELOAD_STATE ||
  num(p.state) === SHOOT_STATE;

/** A state that the runtime follows (state_checker): reload and shooting always, the weapon switch in a fight with switches. */
const followedState = (state: number, switching: boolean): boolean =>
  state === RELOAD_STATE || state === SHOOT_STATE || (switching && state === WEAPON_SWITCH_STATE);

/**
 * Does a kill check (`check_args` of NodeKillEvent or kill_checker) accept one of the kills that
 * the fight has (`kills`: the melee kills of an object, see killOf)? No kills: never.
 */
export function killFires(args: Value | undefined, kills: readonly AttackInfo[]): boolean {
  const a = objOf(args);
  return kills.some((k) => matchAttack(a, k));
}

/**
 * An HP check (attr_percent_comp_checker hp / max_hp, attr_value_checker hp): on the player the
 * combat scenario decides it (the player's HP is fixed for the fight, see lib/scenario.ts).
 */
export function hpChecker(c: Obj): boolean {
  const t = String(c.type ?? "");
  const p = objOf(c.params);
  if (t === "attr_percent_comp_checker") return p.attribute_l === "hp" && (p.attribute_r === "max_hp" || p.attribute_r === "real_max_hp");
  return t === "attr_value_checker" && p.attribute === "hp";
}

/**
 * A checker whose outcome the simulation cannot know: it never fires (kill, states) or it is an
 * assumption about the character (stamina, the target's HP). Effects behind it are assumptions of
 * the user (uptime in the calculator), not simulated. A kill check that accepts a kill of the
 * fight (`kills`, see killOf) is simulated; so is an HP check of the player (`onPlayer`: the node
 * checks the player), with the HP of the scenario.
 */
function assumedChecker(
  c: Obj,
  switching: boolean,
  kills: readonly AttackInfo[],
  onPlayer: boolean,
  /**
   * State that the simulation does not decide (see analyzeBuff): a key of the buff's blackboard
   * ("bb:<key>") that only undecided paths write, a buff ("buff:<id>") that only undecided paths
   * of the closure cast or give, a buff of a deviation skill (a buff that no tree of the program
   * casts is decided otherwise: the build does not have it).
   */
  undecided: (key: string) => boolean = () => false,
): boolean {
  const t = String(c.type ?? "");
  const p = objOf(c.params);
  if (t === "bb_data_checker") return undecided("bb:" + String(p.key ?? ""));
  if ((t === "buff_checker" || t === "attacker_buff_checker" || t === "change_buff_checker") && num(p.buff_id))
    if (undecided("buff:" + num(p.buff_id))) return true;
  // a checker the runtime does not know is never true (a heal item, a turret, water, …): an assumption
  if (!SUPPORTED_CHECKERS.has(t)) return true;
  // the weapon in hand: a gun of a type or a melee weapon (other kinds of items: not known)
  if (t === "hold_item_check") return num(p.hold_type) !== 1 && num(p.hold_type) !== 2;
  // a summon of the player: the combat deviation (entity type 4) is known from the build
  if (t === "summer_checker")
    return !list(p.summer_entity_type).length || !list(p.summer_entity_type).every((x) => num(x) === DEVIATION_SUMMON);
  if (t === "define_property_value_checker")
    return !PROPERTIES.has(String(p.check_property)) || undecided("prop:" + String(p.check_property));
  if (t === "kill_checker") return !killFires(p.check_args, kills);
  if (t === "enter_state_checker") return !simulatedState(p, switching);
  if (t === "state_checker") return !!p.in_state && !followedState(num(p.state), switching);
  if (onPlayer && hpChecker(c)) return false;
  return t === "attr_value_checker" || t === "attr_percent_comp_checker";
}

/** A list of checkers with its op (1 = all, else any) depends on an assumption. */
function assumedList(
  cs: Value | undefined,
  op: number,
  switching: boolean,
  kills: readonly AttackInfo[],
  onPlayer: boolean,
  undecided?: (key: string) => boolean,
): boolean {
  const l = list(cs).map((c) => assumedChecker(objOf(c), switching, kills, onPlayer, undecided));
  if (!l.length) return false;
  return op === 1 ? l.some(Boolean) : l.every(Boolean);
}

/**
 * The character in the simulation: full health (or the player's HP of the combat scenario,
 * RuntimeHost.playerHp), stamina, sanity, food and water, no shield, no disease
 * (attr_value_checker, attr_percent_comp_checker). Values in percent of the maximum, or absolute
 * values that are "large" for a full bar. Assumption.
 */
const CHARACTER_PERCENT: Record<string, number> = { hp: 100, sp: 100, san: 100, food: 100, water: 100 };
const CHARACTER_VALUE: Record<string, number> = {
  hp: 1e9,
  sp: 1e9,
  san: 100,
  field: 0,
  sum_field: 0,
  heatstroke_disease: 0,
  hypothermia_disease: 0,
  digestive_disease: 0,
};

/** Properties the simulation knows (define_property_value_checker). */
const PROPERTIES = new Set(["cur_clip_left"]);

/** Prototype (target_type) of the enemy: not a player (0) and not 98. Assumption. */
export const ENEMY_PROTOTYPE = 1;

/**
 * Prototype of a destructible object (dcs_extend/const/unit_const DESTRUCTIBLE 4): the ice cube of
 * the Sticky Ice Crystal (unit 700011) that the player breaks with the melee weapon for a kill.
 */
export const DESTRUCTIBLE_PROTOTYPE = 4;

/**
 * The object that a melee hit of the kill cycle hits and destroys (not the target): payloads name it
 * as attacker or victim; casts on it and positions other than the player's are not followed.
 */
export const HIT_OBJECT = "object";

/** Meters between the player and the object of a kill (it lies in melee reach; assumption). */
export const KILL_DISTANCE = 2;

/**
 * The kill of an object with a melee hit (`heavy`: a heavy attack, else a light one): the event
 * that the fight sends, and the kills that the analysis of the trees takes as possible.
 */
export const killOf = (heavy: boolean, damage = 0): AttackInfo => ({
  attacker: "self",
  victim: "enemy",
  victimType: DESTRUCTIBLE_PROTOTYPE,
  weak: false,
  crit: false,
  keyword: 0,
  formula: 1,
  damage,
  falloff: 1,
  melee: heavy ? 2 : 1,
});

/** The hit events (NodeAttackEventPro: the "enhanced" one with the counts of the hits). */
const HIT_TASKS = new Set(["NodeAttackEvent", "NodeAttackEventWithCount", "NodeAttackEventPro"]);

/**
 * The event whose attacker and victim a NodeCompareVector compares: both pins are NodeGetTargetPos
 * of the attacker or the victim of one kind of event (or the hit position of a hit). "kill": a
 * NodeKillEvent (Ferocious Charge: "kill within 10 m"; the object of the melee kill cycle lies at
 * the player's feet, KILL_DISTANCE); "hit": a NodeAttackEvent (Precision Load: "a weakspot of a
 * target beyond 50 m"; the target is at the scenario's distance). Null: other positions, which the
 * simulation does not know.
 */
function distanceNode(tree: SimTree, n: SimNode): "kill" | "hit" | null {
  const kindOf = (pin: string): "kill" | "hit" | null => {
    const l = n.pins[pin];
    if (!Array.isArray(l) || l.length < 2) return null;
    const event = (id: Value, field: Value): "kill" | "hit" | null => {
      const t = tree.nodes[String(num(id))]?.type;
      if (field !== "attacker" && field !== "victim" && field !== "hit_pos") return null;
      if (t === "NodeKillEvent") return field === "hit_pos" ? null : "kill";
      return t && HIT_TASKS.has(t) ? "hit" : null;
    };
    if (l[1] === "trigger") return l.length >= 3 && l[2] === "hit_pos" ? event(l[0], "hit_pos") : null;
    if (l[1] !== "utility") return null;
    const pos = tree.nodes[String(num(l[0]))];
    if (pos?.type !== "NodeGetTargetPos") return null;
    const t = pos.pins.target_id;
    if (!Array.isArray(t) || t.length < 3 || t[1] !== "trigger") return null;
    return event(t[0], t[2]);
  };
  const a = kindOf("data1");
  return a && a === kindOf("data2") ? a : null;
}

/**
 * NodeCalcVecLen of the difference (NodeBBVectorCalculation, subtract) of two positions that
 * distanceNode knows: the hit position or the attacker / victim of a hit, and the holder of the buff
 * (DBSG - Doombringer: "within 8 meters"). The runtime takes the scenario's distance.
 */
function vecLenKnown(tree: SimTree, n: SimNode): boolean {
  const l = n.pins.data1;
  const src = Array.isArray(l) ? tree.nodes[String(num(l[0]))] : undefined;
  if (src?.type !== "NodeBBVectorCalculation" || num(src.params.operation) !== 2) return false;
  const pos = (pin: string): boolean => {
    const x = src.pins[pin];
    if (!Array.isArray(x) || x.length < 3) return false;
    const node = tree.nodes[String(num(x[0]))];
    if (x[1] === "trigger") return x[2] === "hit_pos" && HIT_TASKS.has(node?.type ?? "");
    if (node?.type !== "NodeGetTargetPos") return false;
    const t = node.pins.target_id;
    if (!Array.isArray(t) || t.length < 3) return false;
    const of = tree.nodes[String(num(t[0]))]?.type ?? "";
    return of === "NodeGetHolderUid" || (t[1] === "trigger" && HIT_TASKS.has(of) && (t[2] === "attacker" || t[2] === "victim"));
  };
  return pos("data1") && pos("data2");
}

/**
 * The value of the formula of a NodeCustomCalculate ("8 + 8 * (t * t / (t * t + 30))" of QBJ97: the
 * missile chance after t s of fire): numbers, its variables, + − × ÷, brackets, min, max, abs,
 * floor, ceil, sqrt, pow. Undefined: another formula or an unknown name (never run as code).
 */
export function customFormula(src: string, vars: Record<string, number>): number | undefined {
  const tokens = src.match(/\d+(?:\.\d+)?|[A-Za-z_]\w*|[-+*/(),]/g);
  if (!tokens || tokens.join("") !== src.replace(/\s+/g, "")) return undefined;
  let i = 0;
  const FN: Record<string, (...a: number[]) => number> = {
    min: Math.min,
    max: Math.max,
    abs: Math.abs,
    floor: Math.floor,
    ceil: Math.ceil,
    sqrt: Math.sqrt,
    pow: Math.pow,
  };
  const fail = (): never => {
    throw new Error("formula");
  };
  const atom = (): number => {
    const t = tokens[i++] ?? fail();
    if (t === "-") return -atom();
    if (t === "+") return atom();
    if (t === "(") {
      const v = sum();
      if (tokens[i++] !== ")") fail();
      return v;
    }
    if (/^\d/.test(t)) return Number(t);
    if (tokens[i] === "(" && t in FN) {
      i++;
      const args = [sum()];
      while (tokens[i] === ",") {
        i++;
        args.push(sum());
      }
      if (tokens[i++] !== ")") fail();
      return FN[t](...args);
    }
    return t in vars ? vars[t] : fail();
  };
  const product = (): number => {
    let v = atom();
    while (tokens[i] === "*" || tokens[i] === "/") {
      const op = tokens[i++];
      const r = atom();
      v = op === "*" ? v * r : Math.abs(r) < 1e-12 ? 0 : v / r;
    }
    return v;
  };
  const sum = (): number => {
    let v = product();
    while (tokens[i] === "+" || tokens[i] === "-") {
      const op = tokens[i++];
      const r = product();
      v = op === "+" ? v + r : v - r;
    }
    return v;
  };
  try {
    const v = sum();
    return i === tokens.length && Number.isFinite(v) ? v : undefined;
  } catch {
    return undefined;
  }
}

/** label_camp_rule of a NodeAttackBox (0: the attacker's enemies; the others are not known). */
const boxCamp = (n: SimNode): number =>
  num(objOf(objOf(objOf(objOf(n.params.box_data).attack_group).label_camp)).label_camp_rule);

// ---------------------------------------------------------------- loading

/** Node of a tree from BuffEvaluator.treeOf in a compact form. */
function simNode(raw: Obj): SimNode {
  const ep = objOf(raw.effect_params);
  const out: Record<string, number[]> = {};
  const ea = objOf(raw.event_action);
  for (const k in ea) out[k] = list(ea[k]).map((x) => num(x));
  return {
    type: String(ep.type ?? ""),
    params: objOf(ep.params),
    out,
    pins: objOf(raw.in_data_pin) as Record<string, Value[]>,
    args: objOf(raw.in_data_args),
  };
}

/** DestroyCondition.SWITCH_GUN of dcs_extend/component/buff/buff_const. */
export const DESTROY_ON_SWITCH = 9;

/** Attributes the nodes read, by node type. */
const READS_ATTR = new Set(["NodeGetFloatAttr", "NodeGetIntAttr", "NodeGetTargetFloatAttr", "NodeGetSnapshotProperty"]);

/**
 * The buff that the area of a keyword gives the players inside (Fortress Warfare 110600000: 110600100
 * every 0.5 s, 0.6 s life, tag 305). At a proc of the area the simulation puts it on the player for
 * the keyword's duration (an assumption: the player stays in the area), so the trees' checks of the
 * state hold ("In Fortress Warfare state, Crit Rate +30 %").
 */
export const KEYWORD_AREA_STATE: Partial<Record<string, number>> = { fortress: 110600100 };

/**
 * The tree of a sub-buff of a keyword that an item's tree casts (not the keyword's own logic), when the
 * interpreter can run it as a whole: it deals an own hit (NodeAttack: 110300400, the Shock DMG of R500
 * - Hammerhead Shark on the main target) or changes no value (a picture: 110300100). Null: a sub-buff
 * with changes or casts of its own (the states of a keyword: the damage model has them).
 */
async function ownSubTree(ev: BuffEvaluator, id: number, level: number): Promise<{ entry: number; nodes: Record<string, Obj> } | null> {
  const t = await ev.treeOf(id, level).catch(() => null);
  if (!t) return null;
  const types = Object.values(t.nodes).map((n) => String(objOf(n.effect_params).type ?? ""));
  if (types.includes("NodeAttack")) return t;
  const changes = types.some(
    (x) => CHANGE_NODES.has(x) || x === "NodeCastBuffToTarget" || x === "NodeBuffCreateTrap" || x === "NodeLimitAttr",
  );
  return changes ? null : t;
}

/**
 * The tree of a sub-buff of a keyword that a linked branch casts behind the check of an item's buff
 * (LinkedTree.whole), when it belongs to that item: it checks the item's buff or reads its blackboard
 * (Explosive Shrapnel's counter 110120000: "+boom_rate % of 589613000 at the 20th stack; gone without
 * 589613000"). Null: a state of the keyword itself (the damage model has it).
 */
async function itemSubTree(
  ev: BuffEvaluator,
  id: number,
  level: number,
  gates: ReadonlySet<number>,
): Promise<{ entry: number; nodes: Record<string, Obj> } | null> {
  const t = await ev.treeOf(id, level).catch(() => null);
  if (!t) return null;
  const refers = Object.values(t.nodes).some((n) => {
    const ep = objOf(n.effect_params);
    const p = objOf(ep.params);
    if (String(ep.type ?? "").startsWith("NodeGetTargetBB") && gates.has(num(p.buff_id))) return true;
    return [...list(p.trigger_checker), ...list(p.condition)].some((c) => gates.has(num(objOf(objOf(c).params).buff_id)));
  });
  return refers ? t : null;
}

/** Share of the node types (multiset) that a copy of a keyword buff has in common with it. */
const COPY_SIMILARITY = 0.8;

/**
 * The keyword of a copy of its buff (MG4 - Conflicting Memories casts 110130000, a Shrapnel of its
 * own, every 6 hits): a buff of the keyword's family (1101 … 1109) with the keyword buff's tags and
 * sub-tags whose tree has nearly the same nodes (COPY_SIMILARITY of the node types). A cast of it is
 * a proc of the keyword. Null: no copy (the states and the other sub-buffs of the keyword).
 */
async function keywordCopyOf(ev: BuffEvaluator, id: number, keywordBuffs: Map<number, string>): Promise<string | null> {
  const family = Math.floor(id / 100000);
  const kwId = [...keywordBuffs.keys()].find((k) => Math.floor(k / 100000) === family);
  if (kwId === undefined) return null;
  const [a, b] = await Promise.all([ev.infoOf(id, 1), ev.infoOf(kwId, 1)]);
  const pa = objOf(a?.buff_params);
  const pb = objOf(b?.buff_params);
  const tags = (p: Obj, k: string) => JSON.stringify(list(p[k]).map((x) => num(x)).sort((x, y) => x - y));
  if (!list(pb.buff_tag).length || tags(pa, "buff_tag") !== tags(pb, "buff_tag") || tags(pa, "buff_sub_tags") !== tags(pb, "buff_sub_tags"))
    return null;
  const [ta, tb] = await Promise.all([ev.treeOf(id, 1), ev.treeOf(kwId, 1)]);
  if (!ta || !tb) return null;
  const count = (t: { nodes: Record<string, Obj> }) => {
    const m = new Map<string, number>();
    for (const n of Object.values(t.nodes)) {
      const type = String(objOf(n.effect_params).type ?? "");
      m.set(type, (m.get(type) ?? 0) + 1);
    }
    return m;
  };
  const ca = count(ta);
  const cb = count(tb);
  let both = 0;
  let any = 0;
  for (const k of new Set([...ca.keys(), ...cb.keys()])) {
    both += Math.min(ca.get(k) ?? 0, cb.get(k) ?? 0);
    any += Math.max(ca.get(k) ?? 0, cb.get(k) ?? 0);
  }
  return any > 0 && both / any >= COPY_SIMILARITY ? keywordBuffs.get(kwId)! : null;
}

/**
 * Load the buffs a simulation needs: the roots (weapon trait, mod and armor buffs) and every
 * buff their trees cast, with the trees at their level. Keyword buffs get a record without a
 * tree. `attrInit` gives the init_val of an attribute.
 */
export async function loadSimProgram(
  ev: BuffEvaluator,
  roots: { buffId: number; level: number }[],
  keywordBuffs: Map<number, string>,
  attrInit: (attr: string) => number,
): Promise<SimProgram> {
  const buffs: Record<string, SimBuffDef> = {};
  const attrs: Record<string, number> = {};
  const linkedCache = new Map<string, Promise<LinkedTree | null>>();
  // sub-buffs of the keywords that a linked branch casts behind the check of an item's buff
  // (LinkedTree.whole), with the buffs of those checks
  const wholeSubs = new Map<number, Set<number>>();
  // [buff, level, cast by a tree that the interpreter runs as a whole (no keyword logic)]
  const queue = roots.map((r) => [r.buffId, Math.max(1, r.level), true] as [number, number, boolean]);
  while (queue.length) {
    const [id, level, fromItem] = queue.shift()!;
    const key = buffKey(id, level);
    if (buffs[key] || !id) continue;
    // a keyword buff, or a copy of one (keywordCopyOf)
    const kw = keywordBuffs.get(id) ?? (isKeywordFamily(id) ? await keywordCopyOf(ev, id, keywordBuffs) : null);
    // a sub-buff of a keyword that an item's tree casts and that the interpreter runs as a whole
    // (ownSubTree: an own hit, or nothing that changes a value)
    // (or one that a linked branch casts behind the check of an item's buff: LinkedTree.whole)
    const own =
      !kw && isKeywordFamily(id)
        ? fromItem
          ? await ownSubTree(ev, id, level)
          : wholeSubs.has(id)
            ? await itemSubTree(ev, id, level, wholeSubs.get(id)!)
            : null
        : null;
    const sub = !kw && !own && isKeywordFamily(id);
    const [info, raw] = await Promise.all([ev.infoOf(id, level), own ? own : kw || sub ? null : ev.treeOf(id, level)]);
    const bp = objOf(info?.buff_params);
    let tree: SimTree | null = null;
    // a keyword or one of its sub-buffs: only the branches behind a check of another item's buff
    const linked = kw || sub ? await linkedTree(ev, id, level, linkedCache) : null;
    for (const w of linked?.whole ?? []) {
      const g = wholeSubs.get(w) ?? new Set<number>();
      for (const x of linked!.gates) g.add(x);
      wholeSubs.set(w, g);
    }
    if (sub && linked) tree = linked.tree;
    if (raw || tree) {
      const nodes: Record<string, SimNode> = tree ? tree.nodes : {};
      if (raw) for (const k in raw.nodes) nodes[k] = simNode(raw.nodes[k]);
      tree = { entry: tree ? tree.entry : raw!.entry, nodes };
      for (const k in nodes) {
        const n = nodes[k];
        if (n.type === "NodeCastBuffToTarget") {
          const cast = num(n.params.buff_id);
          const lv = n.params.mapping_buff ? level : num(n.params.buff_lv, 1) || 1;
          // (the casts of a linked branch of a keyword: from the keyword's tree)
          if (cast) queue.push([cast, lv, !kw && !sub]);
        }
        // a trap with a keyword buff (Fortress Warfare area of the Long Axe)
        if (n.type === "NodeBuffCreateTrap" && keywordBuffs.has(num(n.params.buff_id))) {
          queue.push([num(n.params.buff_id), 1, false]);
          // and the state that the area gives the players inside
          const state = KEYWORD_AREA_STATE[keywordBuffs.get(num(n.params.buff_id))!];
          if (state) queue.push([state, 1, false]);
        }
        // the speed in the air (NodeSetAirDistParam) and the time until out of combat (fight checks)
        if (n.type === "NodeSetAirDistParam" && !("run_speed" in attrs)) attrs.run_speed = attrInit("run_speed");
        if (
          list(n.params.trigger_checker).some((c) => objOf(c).type === "fight_status_checker") &&
          !("out_of_fight_time" in attrs)
        )
          attrs.out_of_fight_time = attrInit("out_of_fight_time");
        if (READS_ATTR.has(n.type)) {
          const a = String(n.params.attr_name ?? "");
          if (a && !(a in attrs)) attrs[a] = attrInit(a);
        }
        for (const c of list(n.params.change_attr ?? n.params.attribute_list)) {
          const a = String(objOf(c).attribute ?? "");
          if (a && !(a in attrs)) attrs[a] = attrInit(a);
        }
        // (a change by a value of a pin: its init_val too, for a percent of a keyword's base)
        if (n.type === "NodeChangeAttrInputValue") {
          const a = String(n.params.attribute ?? "");
          if (a && !(a in attrs)) attrs[a] = attrInit(a);
        }
      }
    }
    const life = num(bp.life_time, -1);
    const switchEnds = list(bp.destroy_condition_list).some((x) => num(x) === DESTROY_ON_SWITCH);
    buffs[key] = {
      key,
      id,
      level,
      // (an own sub-buff with life_time 0: an instant buff, a moment; -1 and 0 of the others: permanent)
      life: life > 0 ? life : own && life === 0 ? LINKED_MOMENT : 0,
      maxStack: num(bp.buff_max_stack, -1),
      multi: Math.max(1, num(bp.multi_buff_limit, 1)),
      degradeStack: Math.max(0, num(bp.degrade_stack)),
      ...(num(bp.degrade_stack_percent) > 0 ? { degradePercent: Math.min(1, num(bp.degrade_stack_percent)) } : {}),
      ...(num(bp.degrade_time) > 0 ? { degradeTime: num(bp.degrade_time) } : {}),
      tags: list(bp.buff_tag).map((x) => num(x)),
      tree,
      keyword: kw,
      ...(sub ? { keywordSub: true } : {}),
      ...(switchEnds ? { switchEnds: true } : {}),
      ...(linked ? { gates: linked.gates } : {}),
    };
    if (kw && linked) {
      // the copy that each proc adds: its own instance (multi), as long as the keyword buff's
      // data says (Fast Gunner 110900000: 0, an instant buff: a moment)
      const lk = key + LINKED_SUFFIX;
      buffs[key].linked = lk;
      buffs[lk] = {
        ...buffs[key],
        key: lk,
        life: life > 0 ? life : LINKED_MOMENT,
        multi: 64,
        tags: [],
        tree: linked.tree,
        keyword: null,
        linked: undefined,
      };
      delete buffs[lk].linked;
      for (const n of Object.values(linked.tree.nodes))
        if (n.type === "NodeCastBuffToTarget" && num(n.params.buff_id))
          queue.push([num(n.params.buff_id), n.params.mapping_buff ? level : num(n.params.buff_lv, 1) || 1, false]);
    }
  }
  return { buffs, attrInit: attrs };
}

/**
 * A level variant of a buff id, (B + L) × 100 (buff_data keeps some levels of a buff as their own
 * records: 58090100500 is 580901000 at level 5); null for a plain id.
 */
export function levelVariant(id: number): { id: number; level: number } | null {
  if (id < 1e10 || id % 100 !== 0) return null;
  const x = id / 100;
  const base = Math.floor(x / 1000) * 1000;
  const level = x - base;
  return level >= 1 && level < 100 ? { id: base, level } : null;
}

/** Key suffix of the copy of a keyword buff with its linked branches (SimBuffDef.linked). */
export const LINKED_SUFFIX = "#linked";
/** A copy of a keyword buff with its linked branches (one per proc). */
const isLinkedCopy = (inst: BuffInst): boolean => inst.def.key.endsWith(LINKED_SUFFIX);
/** Life of the copy of a keyword buff without a life time of its own (an instant buff). */
const LINKED_MOMENT = 0.05;

/**
 * The events that a keyword's buff gets from its hits ("hit_blast": the Unstable Bomber explodes,
 * "hit_proj": a Bounce hit, "hit_frost": a Frost Vortex): the simulation sends them at the proc (each
 * Bounce hit), so the branches behind them are linked too (Super Charged, Boomerang Bullet, Cryo Blast).
 */
export const KEYWORD_HIT_EVENTS: Partial<Record<string, string>> = {
  bomber: "hit_blast",
  bounce: "hit_proj",
  vortex: "hit_frost",
  // a Shrapnel proc: its rounds (NodeCreateHitInfoEx "repeat", one per trigger) come from the proc
  shrapnel: "hit_shrap",
};
const HIT_EVENT_NAMES = new Set(Object.values(KEYWORD_HIT_EVENTS));

/** Flow and timer nodes on the way from the entry to a linked branch (no event of the keyword logic). */
const LINK_PATH = new Set([
  "NodeBuffNone",
  "NodeBuffCheckerTask",
  "NodeBuffIfTask",
  "NodeBuffProbabilityTask",
  "NodeBuffRandomTask",
  "NodeBuffDelayTask",
]);

/**
 * The ports of a node on the way to a linked branch (null: none): flow and timers, the hit events of the
 * keyword (KEYWORD_HIT_EVENTS), and the rounds of the Shrapnel hits (NodeCreateHitInfoEx "repeat": once
 * per trigger, before the hits of that trigger; its "hit" port is the keyword's own damage).
 */
const linkPorts = (n: SimNode): string[] | null =>
  LINK_PATH.has(n.type) || (n.type === "NodeCustomEvent" && HIT_EVENT_NAMES.has(String(n.params.custom_event ?? "")))
    ? Object.keys(n.out)
    : n.type === "NodeCreateHitInfoEx"
      ? ["repeat"]
      : null;

/**
 * A NodeCreateHitInfoEx of a linked branch: only its "repeat" port is kept (linkPorts), and the
 * simulation runs it once per trigger of a proc (TreeRuntime.hitRound). With its "hit" or "process"
 * port (the hits themselves, in an item's own tree) it stays a node the runtime does not know.
 */
const roundsOnly = (n: SimNode): boolean =>
  n.type === "NodeCreateHitInfoEx" && !n.out.hit?.length && !n.out.process?.length;

/**
 * The linked branches of a keyword's tree (see linkedTree): the tree, the buffs whose checks open them
 * (`gates`), and the keyword's sub-buffs that they cast behind such a check (`whole`: their trees run
 * as a whole, they belong to the item that opens the branch).
 */
interface LinkedTree {
  tree: SimTree;
  gates: number[];
  whole: number[];
}

/**
 * The branches of a keyword's tree (or of one of its sub-buffs) behind a check that another
 * item's buff exists (`buff_checker` of a buff outside the keyword families: a weapon mod, an
 * armor part, a cradle override), reached from the entry through flow and timer nodes and the hit
 * events of the keyword (KEYWORD_HIT_EVENTS): those nodes, the branches with everything they do (of
 * a check: where it holds), the data nodes they read, and the casts of sub-buffs of the keyword that
 * have such branches themselves. The keyword's own logic (its damage, traps, other events) stays
 * out: the damage model does it. null: no such branch.
 */
async function linkedTree(
  ev: BuffEvaluator,
  id: number,
  level: number,
  cache: Map<string, Promise<LinkedTree | null>>,
  depth = 0,
): Promise<LinkedTree | null> {
  const key = buffKey(id, level);
  let p = cache.get(key);
  if (!p) {
    p = (async () => {
      const raw = depth > 4 ? null : await ev.treeOf(id, level);
      if (!raw) return null;
      const nodes: Record<string, SimNode> = {};
      for (const k in raw.nodes) nodes[k] = simNode(raw.nodes[k]);
      const gates = new Set<number>();
      const whole = new Set<number>();
      // nodes on a path of flow and timer nodes from the entry
      const reach = new Set<number>();
      const stack = [raw.entry];
      while (stack.length) {
        const x = stack.pop()!;
        const n = nodes[String(x)];
        if (!n || reach.has(x)) continue;
        reach.add(x);
        for (const port of linkPorts(n) ?? []) stack.push(...(n.out[port] ?? []));
      }
      // the targets: checks of another item's buff, casts of sub-buffs of the keyword with branches
      const targets = new Set<number>();
      for (const x of reach) {
        const n = nodes[String(x)];
        for (const c of [...list(n.params.trigger_checker), ...list(n.params.condition)]) {
          const o = objOf(c);
          const b = num(objOf(o.params).buff_id);
          if (o.type === "buff_checker" && objOf(o.params).exist !== false && b && !isKeywordFamily(b)) {
            gates.add(b);
            targets.add(x);
          }
        }
        if (n.type === "NodeCastBuffToTarget") {
          const b = num(n.params.buff_id);
          const lv = n.params.mapping_buff ? level : num(n.params.buff_lv, 1) || 1;
          if (b && b !== id && isKeywordFamily(b)) {
            const subLinked = await linkedTree(ev, b, lv, cache, depth + 1);
            if (subLinked) {
              for (const g of subLinked.gates) gates.add(g);
              for (const w of subLinked.whole) whole.add(w);
              targets.add(x);
            }
          }
        }
      }
      if (!targets.size) return null;
      // keep: the targets with everything after them, the nodes of `reach` that lead to a target,
      // and the data nodes that the kept nodes read
      const keep = new Set<number>();
      // (inside: behind another target, the whole branch)
      const inner = new Set<number>();
      const down = [...targets].flatMap((x) => Object.values(nodes[String(x)]?.out ?? {}).flat());
      while (down.length) {
        const y = down.pop()!;
        if (inner.has(y) || !nodes[String(y)]) continue;
        inner.add(y);
        down.push(...Object.values(nodes[String(y)].out).flat());
      }
      const after: [number, boolean][] = [...targets].map((x) => [x, inner.has(x)]);
      while (after.length) {
        const [x, inside] = after.pop()!;
        if (keep.has(x) || !nodes[String(x)]) continue;
        keep.add(x);
        // a target's own outputs; behind a cast of a sub-buff nothing else of the keyword logic; a
        // check of a buff: the branch where it holds (inside a kept branch: every branch)
        const n = nodes[String(x)];
        if (n.type === "NodeCastBuffToTarget" && !inside && isKeywordFamily(num(n.params.buff_id))) continue;
        // a sub-buff of the keyword cast behind the check of another item's buff: that item's mechanic
        // (Explosive Shrapnel's counter 110120000), its tree runs as a whole
        if (n.type === "NodeCastBuffToTarget" && inside && isKeywordFamily(num(n.params.buff_id)) && num(n.params.buff_id) !== id)
          whole.add(num(n.params.buff_id));
        for (const port in n.out)
          if (inside || n.type !== "NodeBuffCheckerTask" || port === "True")
            after.push(...n.out[port].map((y): [number, boolean] => [y, true]));
      }
      const leads = (x: number, seen = new Set<number>()): boolean => {
        if (keep.has(x)) return true;
        if (seen.has(x) || !reach.has(x)) return false;
        seen.add(x);
        const n = nodes[String(x)];
        return (linkPorts(n) ?? []).some((port) => (n.out[port] ?? []).some((y) => leads(y, seen)));
      };
      for (const x of reach) if (!keep.has(x) && leads(x)) keep.add(x);
      const data = (x: number) => {
        const n = nodes[String(x)];
        for (const k in n?.pins ?? {}) {
          const l = n.pins[k];
          if (Array.isArray(l) && l.length >= 2 && l[1] === "utility" && !keep.has(num(l[0]))) {
            keep.add(num(l[0]));
            data(num(l[0]));
          }
        }
      };
      for (const x of [...keep]) data(x);
      const out: Record<string, SimNode> = {};
      for (const x of keep) {
        const n = nodes[String(x)];
        const o: Record<string, number[]> = {};
        for (const port in n.out) o[port] = n.out[port].filter((y) => keep.has(y));
        out[String(x)] = { ...n, out: o };
      }
      if (!out[String(raw.entry)]) return null;
      return {
        tree: { entry: raw.entry, nodes: out },
        gates: [...gates].sort((a, b) => a - b),
        whole: [...whole].sort((a, b) => a - b),
      };
    })();
    cache.set(key, p);
  }
  return p;
}

// ---------------------------------------------------------------- static analysis

/** What a buff's trees need that the simulation does not have. */
export interface TreeSupport {
  /**
   * Node types the interpreter does not run (the root still runs in part: what follows them is an
   * assumption, see `assumed`).
   */
  unsupported: string[];
  /**
   * Events and checks that never hold in the simulation: "kill", "state", "assume", checkers the
   * runtime does not know ("checker:<type>"), properties it does not follow ("property:<name>").
   */
  never: string[];
  /** Keyword buffs the trees cast on a path of supported nodes. */
  castsKeyword: boolean;
  /** Buff keys in the closure (the root and the buffs it casts). */
  buffs: string[];
  /**
   * Attribute changes ("buff:node") that the simulation cannot decide: they are reached only
   * behind a kill, a state (airborne, rolling, ...), an assumed character value (HP, stamina), an
   * unknown checker or a node the runtime cannot do (an unknown node, a value it cannot compute).
   * The calculator counts them with the user's uptime and mutes them in the simulation.
   */
  assumed: string[];
}

/** summer_entity_type of the combat deviation (summer_checker: "while a Deviation is present"). */
export const DEVIATION_SUMMON = 4;

/**
 * Buffs of the combat deviations' skills (55xxxxxxx, e.g. 550000181 Mitsuko's Guidance): their trees
 * do not run in the fight, so a check of them is undecided (an assumption), not "never".
 */
const isDeviationBuff = (id: number): boolean => id >= 550000000 && id < 560000000;

/** The state that checkers read: keys of the buff's blackboard and buffs (see analyzeBuff). */
function stateReads(buffId: number, cs: Value[]): string[] {
  const out: string[] = [];
  for (const c of cs) {
    const o = objOf(c);
    const p = objOf(o.params);
    const t = String(o.type ?? "");
    if (t === "bb_data_checker") out.push(`bb:${buffId}:${String(p.key ?? "")}`);
    else if (t === "define_property_value_checker") out.push(`prop:${String(p.check_property ?? "")}`);
    else if ((t === "buff_checker" || t === "attacker_buff_checker" || t === "change_buff_checker") && num(p.buff_id))
      out.push(`buff:${num(p.buff_id)}`);
  }
  return out;
}

/** Buff ids in the params of a node the runtime does not know (a particle that gives a buff, a trap). */
function buffIdsOf(p: Obj): number[] {
  const out: number[] = [];
  for (const k in p) {
    if (!k.includes("buff")) continue;
    const v = p[k];
    for (const x of Array.isArray(v) ? v : [v]) if (typeof x === "number" && x > 0) out.push(x);
  }
  return out;
}

/**
 * The buffs that the fight of a program never has: no tree of the program casts them, no node the
 * runtime does not know gives them (a particle, a trap: buffIdsOf), and they are neither a keyword's
 * (the keyword logic gives those) nor a buff of a deviation skill (undecided). A check that one of
 * them exists never holds: the branch behind it belongs to another item (Fast Pursuit's branch in the
 * Fast Gunner tree, Magnetic Moment Top's pull in the Power Surge buff of the traits).
 */
const absentCache = new WeakMap<SimProgram, (id: number) => boolean>();
function absentBuffs(program: SimProgram): (id: number) => boolean {
  const cached = absentCache.get(program);
  if (cached) return cached;
  const have = new Set<number>();
  for (const d of Object.values(program.buffs)) {
    have.add(d.id);
    for (const n of Object.values(d.tree?.nodes ?? {}))
      if (!FLOW.has(n.type) && !TASK.has(n.type) && !EFFECT.has(n.type) && !UTILITY.has(n.type) && !COSMETIC.has(n.type))
        for (const b of buffIdsOf(n.params)) have.add(b);
  }
  const f = (id: number) => !!id && !have.has(id) && !isKeywordFamily(id) && !isDeviationBuff(id);
  absentCache.set(program, f);
  return f;
}

/** A check that a buff exists (buff_checker, attacker_buff_checker; change_buff_checker of an added buff). */
function existsCheckOf(c: Value): number {
  const o = objOf(c);
  const p = objOf(o.params);
  const t = String(o.type ?? "");
  if (t === "buff_checker" || t === "attacker_buff_checker") return p.exist === false ? 0 : num(p.buff_id);
  if (t === "change_buff_checker") return p.add_buff ? num(p.buff_id) : 0;
  return 0;
}

/**
 * The outputs of a node that never run because its checks need a buff that the fight never has
 * (`absent`): "True" of a NodeBuffCheckerTask, "*" (every output) of a task or checker whose
 * trigger needs it; "" if none.
 */
function deadPort(n: SimNode, absent: (id: number) => boolean): string {
  const needs = (cs: Value | undefined, op: number): boolean => {
    const l = list(cs).map((c) => existsCheckOf(c));
    if (!l.length) return false;
    return op === 1 ? l.some((b) => absent(b)) : l.every((b) => absent(b));
  };
  if (n.type === "NodeBuffCheckerTask") return needs(n.params.condition, num(n.params.condition_op, 1)) ? "True" : "";
  if (TASK.has(n.type)) return needs(n.params.trigger_checker, num(n.params.trigger_op, 1)) ? "*" : "";
  return "";
}

/** Nodes that write a key of the buff's blackboard, and nodes that read one (analyzeBuff). */
const BB_WRITES = new Set(["NodeBBSaveFloatData", "NodeBBSaveIntData", "NodeBBSaveIdData", "NodeBBChangeIntData", "NodeBBChangeFloatData"]);
const BB_LOADS = new Set(["NodeBBLoadFloatData", "NodeBBLoadIntData", "NodeBBLoadIdData"]);

/** Nodes that change attributes (sources of AttrEffect and AttrRecord). */
const CHANGE_NODES = new Set(["NodeChangeAttr", "NodeChangeAttrInputValue", "NodeWeaponEffect"]);

/**
 * The caps that a buff sets for as long as it exists: NodeLimitAttr nodes on the entry flow
 * without a condition (only NodeBuffNone nodes before them). Caps behind events, checkers or
 * casts are left to the interpreter. Used for effects that are static in the calculator (an
 * armor part with "+150 % Shrapnel DMG" and "at most 1 hit part").
 */
export function staticLimits(program: SimProgram, rootKey: string): AttrLimit[] {
  const tree = program.buffs[rootKey]?.tree;
  if (!tree) return [];
  const out: AttrLimit[] = [];
  const seen = new Set<number>();
  const visit = (id: number) => {
    const n = tree.nodes[String(id)];
    if (!n || seen.has(id)) return;
    seen.add(id);
    if (n.type === "NodeLimitAttr") out.push(...limitsOfNode(n));
    else if (n.type !== "NodeBuffNone") return;
    for (const port in n.out) for (const x of n.out[port]) visit(x);
  };
  visit(tree.entry);
  return out;
}

/**
 * The unit that a pin of a node names (target_id of a check, target_uid of a cast): the holder
 * without a pin or with NodeGetHolderUid, the player for the attacker or caster of an event, else
 * the target (the victim of a hit). Only for the analysis; the interpreter reads the real unit.
 */
function pinUnit(tree: SimTree, n: SimNode, pin: string, holder: Unit): Unit {
  const l = n.pins[pin];
  if (!Array.isArray(l) || !l.length) return holder;
  const src = tree.nodes[String(num(l[0]))]?.type ?? "";
  const field = String(l[l.length - 1]);
  if (src === "NodeGetHolderUid" || src === "NodeGetHolderTurretUid") return holder;
  if (src === "NodeGetCasterID") return "self";
  const victimEvent = src === "NodeBeHitEvent" || src === "NodeBeKilledEvent";
  const isSelf = victimEvent ? field === "target" : field === "attacker" || field === "caster_uid";
  return isSelf ? "self" : "enemy";
}

/** The unit that the checks of a node look at (its target_id pin, else the holder). */
const checksUnit = (tree: SimTree, n: SimNode, holder: Unit): Unit => pinUnit(tree, n, "target_id", holder);
/** The unit that a NodeCastBuffToTarget casts on. */
const castUnit = (tree: SimTree, n: SimNode, holder: Unit): Unit => pinUnit(tree, n, "target_uid", holder);

/**
 * Walk the nodes a buff can reach (flow outputs and data pins), also in the buffs it casts,
 * and list what the interpreter cannot run.
 */
export function analyzeBuff(
  program: SimProgram,
  rootKey: string,
  opts: {
    switching?: boolean;
    kills?: readonly AttackInfo[];
    /** Keyword buffs that the fight procs: their linked branches behind a check of the root run too. */
    procs?: readonly number[];
    /** The target has HP that fall in the fight (an enemy of the game data): its HP checks are simulated. */
    targetHp?: boolean;
  } = {},
): TreeSupport {
  const switching = !!opts.switching;
  const targetHp = !!opts.targetHp;
  // the kills of the fight (the melee kill cycle; none: the target does not die)
  const kills = opts.kills ?? [];
  const rootId = program.buffs[rootKey]?.id ?? 0;
  const absent = absentBuffs(program);
  /**
   * One walk of the trees. `undecided`: keys of state that only undecided paths make: blackboard
   * keys ("bb:<buff>:<key>") and buffs ("buff:<id>"); a check of them, or a value read from them,
   * is an assumption too.
   */
  const walk = (undecided: Set<string>) => {
    const unsupported = new Set<string>();
    const never = new Set<string>();
    const seenBuffs = new Set<string>();
    const visitedBuffs = new Set<string>();
    const simChanges = new Set<string>();
    const assumedChanges = new Set<string>();
    // state written after the start (blackboard keys, buffs cast), and what of it a path that the
    // simulation decides writes
    const writes = new Set<string>();
    const simWrites = new Set<string>();
    let castsKeyword = false;
    // sim: the path so far is one the simulation can decide (no assumed checker on it); onEnemy:
    // the buff is on the target (its holder checks are checks of the target)
    const visitBuff = (key: string, sim: boolean, onEnemy = false) => {
      if (visitedBuffs.has(`${key}/${sim}/${onEnemy}`)) return;
      visitedBuffs.add(`${key}/${sim}/${onEnemy}`);
      seenBuffs.add(key);
      const def = program.buffs[key];
      const tree = def?.tree;
      if (!tree) return;
      const seen = new Set<string>();
      const checkers = (cs: Value | undefined, onPlayer: boolean) => {
        for (const c of list(cs)) {
          const o = objOf(c);
          const t = String(o.type ?? "");
          const p = objOf(o.params);
          // an unknown checker never fires (its paths are assumptions); the root still runs
          if (!SUPPORTED_CHECKERS.has(t)) never.add("checker:" + t);
          else if (t === "enter_state_checker" && simulatedState(p, switching)) continue;
          else if (t === "state_checker" && followedState(num(p.state), switching)) continue;
          else if (t === "kill_checker" && killFires(p.check_args, kills)) continue;
          else if (NEVER.has(t)) never.add(t === "kill_checker" ? "kill" : "state");
          else if (t === "define_property_value_checker" && !PROPERTIES.has(String(p.check_property)))
            never.add("property:" + String(p.check_property));
          else if (t === "state_checker" && p.in_state) never.add("state");
          else if (t === "attr_value_checker" || t === "attr_percent_comp_checker") {
            const a = String(t === "attr_value_checker" ? p.attribute : p.attribute_l);
            if (!(a in (t === "attr_value_checker" ? CHARACTER_VALUE : CHARACTER_PERCENT)))
              unsupported.add(`attribute ${a}`);
            else if (!(onPlayer && hpChecker(o))) never.add("assume");
          }
        }
      };
      /** Visit a data node and its inputs; false: a value the runtime cannot compute. */
      const visitData = (id: number, depth: number): boolean => {
        const n = tree.nodes[String(id)];
        if (!n || depth > 20) return true;
        // a distance of the player to the object of a kill or to the target of a hit (the scenario's)
        const dist = n.type === "NodeCompareVector" ? distanceNode(tree, n) : null;
        const knownDistance = dist === "hit" || (dist === "kill" && kills.length > 0);
        let ok = true;
        if (
          (!UTILITY.has(n.type) && !COSMETIC.has(n.type) && !TASK.has(n.type) && !knownDistance) ||
          (n.type === "NodeCalcVecLen" && !vecLenKnown(tree, n)) ||
          (n.type === "NodeCustomCalculate" &&
            customFormula(
              String(n.params.formula ?? ""),
              Object.fromEntries(Object.keys(objOf(n.params.float_param_dict)).map((k) => [k, 1])),
            ) === undefined)
        ) {
          unsupported.add(n.type);
          ok = false;
        }
        // a value of the blackboard that only an undecided path writes
        if (BB_LOADS.has(n.type) && undecided.has(`bb:${def.id}:${String(n.params.bb_key ?? "")}`)) ok = false;
        // the magazine when only an undecided path adds rounds (Overflow Style: Attack for the extra rounds)
        if (n.type === "NodeGetIntAttr" && undecided.has(`prop:${String(n.params.attr_name ?? "")}`)) ok = false;
        for (const k in n.pins) {
          const l = n.pins[k];
          if (Array.isArray(l) && l.length >= 2 && l[1] === "utility" && !visitData(num(l[0]), depth + 1)) ok = false;
        }
        return ok;
      };
      // entry: on the entry flow of the root (no task before it): a write there is the start value of
      // a key, no change that a check of the key could follow
      // deps: the state ("bb:<buff>:<key>", "buff:<id>") that the checks on the path to the node read:
      // a write behind a check of the same state does not decide it (it needs the state first)
      const visit = (
        id: number,
        supportedPath: boolean,
        simPath: boolean,
        entry = false,
        deps: ReadonlySet<string> = new Set(),
      ) => {
        if (seen.has(`${id}/${simPath}/${entry}`)) return;
        seen.add(`${id}/${simPath}/${entry}`);
        const n = tree.nodes[String(id)];
        if (!n) return;
        let ok = supportedPath;
        if (COSMETIC.has(n.type)) return;
        // the area of a keyword (Fortress Warfare): a proc of the keyword (the host's trapKeyword)
        const trap = n.type === "NodeBuffCreateTrap" && !!program.buffs[buffKey(num(n.params.buff_id), 1)]?.keyword;
        if (trap) castsKeyword ||= ok;
        const knownType =
          FLOW.has(n.type) ||
          TASK.has(n.type) ||
          (EFFECT.has(n.type) &&
            (n.type !== "NodeAttackBox" || boxCamp(n) === 0) &&
            // a field of hits: only one that follows a unit (a position is not known)
            (n.type !== "NodeSpellFieldMissile" || !!n.pins.follow_target_uid)) ||
          trap ||
          roundsOnly(n);
        // what the runtime cannot do on this node: an unknown node, a value it cannot compute, a
        // reset it never sees, a damage type or body part of a hit
        let known = knownType;
        if (!known) {
          unsupported.add(n.type);
          ok = false;
        }
        for (const k in n.pins) {
          const l = n.pins[k];
          if (Array.isArray(l) && l.length >= 2 && l[1] === "utility" && !visitData(num(l[0]), 0)) known = false;
        }
        if (n.type === "NodeWeaponEffect" && (n.params.override_attack_type || list(n.params.trigger_checker).length)) {
          unsupported.add("NodeWeaponEffect (damage type)");
          known = false;
        }
        if (n.params.check_args && list(objOf(n.params.check_args).hit_part).length) {
          unsupported.add("hit part");
          known = false;
        }
        if (list(n.params.reset_checker).some((c) => !SUPPORTED_CHECKERS.has(String(objOf(c).type ?? "")))) known = false;
        if (CHANGE_NODES.has(n.type)) (simPath && known ? simChanges : assumedChanges).add(`${def.id}:${id}`);
        // an unknown node that changes something itself (NodeRelateAttrChange): never simulated
        else if (!knownType) assumedChanges.add(`${def.id}:${id}`);
        if (BB_WRITES.has(n.type) && !entry) {
          const k = `bb:${def.id}:${String(n.params.bb_key ?? "")}`;
          writes.add(k);
          if (simPath && known && !deps.has(k)) simWrites.add(k);
        }
        // buffs: a cast (from the start on, it exists), or a buff that an unknown node gives
        const castId = n.type === "NodeCastBuffToTarget" ? num(n.params.buff_id) : 0;
        const given = castId ? [castId] : knownType ? [] : buffIdsOf(n.params);
        for (const b of given) {
          if (b === rootId || program.buffs[buffKey(b, 1)]?.keyword) continue;
          writes.add(`buff:${b}`);
          if (castId && simPath && known && !deps.has(`buff:${b}`)) simWrites.add(`buff:${b}`);
        }
        // rounds put into the magazine: when only paths that the simulation cannot decide add rounds
        // (Overflow Style: as many as the shots of the last 10 s), the magazine checks are undecided
        if (n.type === "NodeAddAmmunition") {
          writes.add("prop:cur_clip_left");
          if (simPath && known) simWrites.add("prop:cur_clip_left");
        }
        const isUndecided = (key: string) =>
          key.startsWith("bb:")
            ? undecided.has(`bb:${def.id}:${key.slice(3)}`)
            : undecided.has(key) || (key.startsWith("buff:") && isDeviationBuff(Number(key.slice(5))));
        // the outputs of a node with an assumed checker (or a kill event) are assumptions; so are the
        // outputs of a node the runtime cannot do (the root runs in part, as a weapon trait)
        const killOk = n.type !== "NodeKillEvent" || killFires(n.params.check_args, kills);
        // the node checks the player: its holder on the player, no target_id of another unit
        // an HP check of the player (the scenario's HP), or of the target when it is an enemy of the
        // game data (its HP falls in the fight: RuntimeHost.targetHp)
        const onPlayer = checksUnit(tree, n, onEnemy ? "enemy" : "self") === "self" || targetHp;
        const simOut =
          simPath &&
          known &&
          killOk &&
          !assumedList(n.params.trigger_checker, num(n.params.trigger_op, 1), switching, kills, onPlayer, isUndecided) &&
          !assumedList(n.params.condition, num(n.params.condition_op, 1), switching, kills, onPlayer, isUndecided);
        if (!killOk) never.add("kill");
        checkers(n.params.trigger_checker, onPlayer);
        checkers(n.params.condition, onPlayer);
        checkers(n.params.reset_checker, onPlayer);
        if (n.type === "NodeCastBuffToTarget") {
          const sub = num(n.params.buff_id);
          const lv = n.params.mapping_buff ? def.level : num(n.params.buff_lv, 1) || 1;
          const subKey = program.buffs[buffKey(sub, lv)] ? buffKey(sub, lv) : buffKey(sub, 1);
          const subDef = program.buffs[subKey];
          if (subDef?.keyword) castsKeyword ||= ok;
          else if (subDef?.keywordSub && !subDef.tree) unsupported.add(`keyword effect ${sub}`);
          else visitBuff(subKey, simOut, castUnit(tree, n, onEnemy ? "enemy" : "self") === "enemy");
        }
        const entryOut = entry && FLOW.has(n.type);
        const read = stateReads(def.id, [...list(n.params.trigger_checker), ...list(n.params.condition)]);
        const depsOut = read.length ? new Set([...deps, ...read]) : deps;
        // a check that a buff exists which the fight never has (another item's branch): not followed
        const dead = deadPort(n, (b) => b !== rootId && absent(b));
        for (const port in n.out) {
          if (dead === "*" || dead === port) continue;
          for (const x of n.out[port]) visit(x, ok, simOut, entryOut, depsOut);
        }
      };
      visit(tree.entry, true, sim, key === rootKey);
    };
    visitBuff(rootKey, true);
    // the branches of the procced keywords behind a check of the root's buff (a weapon mod)
    for (const d of Object.values(program.buffs))
      if (d.linked && d.gates?.includes(rootId) && opts.procs?.includes(d.id)) visitBuff(d.linked, true);
    return {
      support: {
        unsupported: [...unsupported].sort(),
        never: [...never].sort(),
        assumed: [...assumedChanges].filter((x) => !simChanges.has(x)).sort(),
        castsKeyword,
        buffs: [...seenBuffs],
      },
      writes,
      simWrites,
    };
  };
  // a key of the blackboard is decided when a decided path writes it after the start (its start
  // value alone changes nothing that a check could follow), a buff when a decided path casts it; a
  // write behind a check of the same state does not count. What only undecided paths write (behind a
  // kill, an unknown node, a check of undecided state) is undecided, and so are the checks of it:
  // walk again until no state is new. (A buff that another root casts is not seen here.)
  const undecided = new Set<string>();
  for (let i = 0; ; i++) {
    const r = walk(undecided);
    const add = [...r.writes].filter((x) => !r.simWrites.has(x) && !undecided.has(x));
    if (!add.length || i >= 12) return r.support;
    for (const x of add) undecided.add(x);
  }
}

// ---------------------------------------------------------------- runtime

/** A hit (event "attack") or the kill that a hit made (event "kill"). */
export interface AttackInfo {
  attacker: Unit;
  victim: Unit;
  /**
   * Prototype (target_type) of the unit that was hit, if it is not the target (ENEMY_PROTOTYPE):
   * DESTRUCTIBLE_PROTOTYPE for the object of the melee kill cycle.
   */
  victimType?: number;
  weak: boolean;
  crit: boolean;
  /** keyword_status_id of a keyword hit (312 Shrapnel, ...), 0 for a weapon hit. */
  keyword: number;
  /**
   * element_type of the hit (element_type_data: 0 physics, 1 fire, 2 ice, 3 lightning, 6 explode);
   * missing: physics (bullets, Shrapnel, Bounce, melee).
   */
  element?: number;
  /**
   * A tick of damage over time (Burn, Frost Vortex): it matches only checks that ask for an element,
   * for status damage (formula_attack_type 4) or for its keyword (see matchAttack).
   */
  tick?: boolean;
  /** formula_attack_type: 1 melee, 2 weapon, 4 status. */
  formula: number;
  damage: number;
  falloff: number;
  /** Melee hits: sub_melee_attack_type (melee_type_data: 1 combo, 2 heavy, 3 dash). */
  melee?: number;
  /**
   * The weapon item (equip item number of the tier) of the hit, for `check_weapon_no`: the weapon
   * whose bullet or keyword made it; a deviation skill's hit of Weapon DMG has the weapon in hand
   * (observed in the game, see docs/research.md "Battle skill and ultimate"). null: no weapon (it
   * fails the item check). Missing: a weapon hit whose item is not known (it passes, as before).
   */
  weaponNo?: number | null;
  /**
   * Where the hit comes from (missing: a weapon or a keyword hit, as before). An own hit of a tree
   * ("tree") matches only the checks that ask for it, as a tick; it has no weapon item (`weaponNo`
   * null: the item check and the bullet source check fail). A hit of a deviation skill
   * ("deviation") is never a bullet hit (`bullet_hit_source`); with Weapon DMG it has the weapon in
   * hand (`weaponNo`).
   */
  source?: HitSource;
}

/**
 * An own hit of a tree (NodeAttack): its attack value (the tree computes it: Psi Intensity × 3,
 * Attack × 8 …), formula_attack_type (1 melee, 2 weapon, 4 status), element_type and keyword; `source`
 * the key of the buff whose tree deals it.
 */
export interface OwnHit {
  attack: number;
  formula: number;
  element: number;
  keyword: number;
  /** is_keyword_damage: the keyword's bonuses count (when it is the weapon's keyword). */
  keywordDamage: boolean;
  source: string;
}

/**
 * Where a hit comes from: "weapon" a bullet or a melee swing, "keyword" a hit of the weapon's keyword,
 * "status" a tick of damage over time, "tree" an own hit of a logic tree (NodeAttack: a trait's
 * explosion, a sub-buff's lightning), "deviation" a hit of the combat deviation or of its skills.
 */
export type HitSource = "weapon" | "keyword" | "status" | "tree" | "deviation";

/** A hit of something that is not the target (the object of a kill). */
const onObject = (ev: AttackInfo): boolean => ev.victimType !== undefined && ev.victimType !== ENEMY_PROTOTYPE;

/** Events of the simulation. */
export type SimEvent =
  | ({ kind: "attack" } & AttackInfo)
  | { kind: "miss" }
  | { kind: "shoot" }
  | { kind: "reload" }
  /** A unit died (on_killed): only the object of the melee kill cycle (the target does not die). */
  | ({ kind: "kill" } & AttackInfo)
  /** The unit enters (or with `enter` false leaves) a state (StateAction id; only the weapon switch). */
  | { kind: "state"; state: number; unit: Unit; enter?: boolean }
  /** The player switches the weapon (on_switch_gun: switch_gun_checker, DestroyCondition.SWITCH_GUN). */
  | { kind: "switch" }
  | { kind: "property"; name: string }
  | { kind: "custom"; name: string; unit: Unit; data: Value }
  | { kind: "keyword"; id: number; unit: Unit }
  /**
   * A buff came (added true), went (false) or changed its stacks (null); `recast`: a cast of a buff
   * that the unit has already (one more stack): it counts as an addition for change_buff_checker.
   */
  | { kind: "buff"; id: number; unit: Unit; added: boolean | null; tags: number[]; recast?: boolean }
  | { kind: "stack"; inst: BuffInst }
  | { kind: "bb"; inst: BuffInst; key: string }
  /** The player enters or leaves combat (on_fight_status_changed, see RuntimeHost.inFight). */
  | { kind: "fight" }
  /** The player moved `min_dist` metres in the air (on_air_dist_trigger, NodeSetAirDistParam). */
  | { kind: "airDist" }
  /** The player lands (on_is_ground_changed: check_avatar_is_ground). */
  | { kind: "ground" };

/** What the interpreter needs from the combat simulation. */
export interface RuntimeHost {
  now(): number;
  /** A trial with probability p (0..1) of a random stream (deterministic or random). */
  chance(stream: string, p: number): boolean;
  /** Index of a weighted choice. */
  pick(stream: string, weights: number[]): number;
  /** Current value of an attribute of a unit (base, build, effects). */
  attr(unit: Unit, attr: string): number;
  /** cur_clip_left and other properties; undefined if unknown. */
  property(name: string): number | undefined;
  addAmmo(n: number, ignoreLimit: boolean): void;
  /**
   * NodeBuffDeviationContainment: Deviant Power for the skills of the combat deviation (a trait's gain, a
   * summon's upkeep); missing: not followed.
   */
  deviationPower?(value: number): void;
  /** A keyword buff was cast: one proc of the keyword. */
  keywordProc(keyword: string, target: Unit, source: string): void;
  schedule(at: number, fn: () => void): void;
  /** weapon_type of the weapon in hand (2 shotgun, 5 sniper rifle, ... for NodeWeaponEffect). */
  readonly weaponType: number;
  /** The weapon in hand is a melee weapon (hold_item_check hold_type 2); missing: a gun. */
  readonly holdsMelee?: boolean;
  /**
   * The fight has weapon switches: the runtime follows the weapon switch state (enter and
   * leave), state_checker of that state and switch_gun_checker (see WEAPON_SWITCH_STATE).
   */
  switching?: boolean;
  /**
   * NodeBuffCreateTrap with a keyword buff (Fortress Warfare of the Long Axe): the host decides
   * whether it is a proc (melee weapons) or not (guns: as before, the chance of the average model).
   */
  trapKeyword?(keyword: string, source: string): void;
  /** An own hit of a tree on the target (NodeAttack): the host deals its damage and sends its hit event. */
  ownHit?(hit: OwnHit): void;
  /** The player's HP in % of the maximum (the combat scenario; missing: 100, full HP). */
  playerHp?: number;
  /** Entity types of the player's summons in the fight (4: the combat deviation of the build); missing: none. */
  summons?: readonly number[];
  /** The target's HP in % of its maximum now (an enemy of the game data; missing: full HP). */
  targetHp?: () => number;
  /**
   * The player is in combat (CompBattleInfoServer: from a hit, for out_of_fight_time 6 s after
   * the last one); missing: always in combat. fight_status_checker reads it (state 1 in combat,
   * 2 out of combat); the host sends a "fight" event when it changes.
   */
  inFight?(): boolean;
  /**
   * Metres the player moves in the air per second (the combat scenario's time in the air × the
   * speed in the air); missing or 0: none. NodeSetAirDistParam sends "airDist" every min_dist m.
   */
  airSpeed?: number;
  /** Distance to the target in m (the combat scenario; missing: not known). */
  distance?: number;
  /**
   * Class of the target (unit prototype) from the target section; missing: not set, the
   * simulation's enemy is normal (ENEMY_PROTOTYPE).
   */
  targetClass?: number;
}

/** One attribute change: flat value and percent of the base (value_type 2, 1.0 = 1 %). */
export interface AttrChange {
  attr: string;
  flat: number;
  pct: number;
}

/** A cap on an attribute (NodeLimitAttr `cost_attr`): the value of `attr` is at most `value`. */
export interface AttrLimit {
  attr: string;
  value: number;
  /** Several caps on one attribute: the highest priority wins, equal priorities: the smaller cap. */
  priority: number;
}

/** The cap that counts for `attr` among `limits` (undefined: none). */
export function limitOf(limits: Iterable<AttrLimit>, attr: string): number | undefined {
  let best: AttrLimit | undefined;
  for (const l of limits) {
    if (l.attr !== attr) continue;
    if (!best || l.priority > best.priority || (l.priority === best.priority && l.value < best.value)) best = l;
  }
  return best?.value;
}

/** The caps of a NodeLimitAttr node. */
const limitsOfNode = (n: SimNode): AttrLimit[] =>
  list(n.params.cost_attr).map((x) => {
    const c = objOf(x);
    return { attr: String(c.attribute ?? ""), value: num(c.value), priority: num(c.priority) };
  });

interface LimitRecord {
  kind: "limit";
  unit: Unit;
  limits: AttrLimit[];
}

interface AttrRecord {
  kind: "attr";
  unit: Unit;
  changes: AttrChange[];
  /** Weapon hits only (NodeWeaponEffect); left = remaining hits. */
  weapon: { left: number } | null;
  source: string;
  /** Stacks behind the change when it was made (the level of a stacked change, else the buff's stacks). */
  stacks: number;
}

/** A live attribute change for the statistics of the effects (see TreeRuntime.records). */
export interface LiveRecord {
  source: string;
  changes: readonly AttrChange[];
  stacks: number;
}

/**
 * Why a live attribute change ended (statistics of the effects): its buff ran out ("expired"), a
 * weapon switch ended it ("switch"), its weapon hits were used up ("used"), or the tree took it
 * away (a node that removes the buff, a replacement: "removed").
 */
export type AttrEnd = "expired" | "switch" | "used" | "removed";

type Effect = AttrRecord | LimitRecord | { kind: "cast"; inst: BuffInst } | { kind: "task"; task: Task };

export class BuffInst {
  alive = true;
  stacks = 1;
  /** Max stack of this instance (NodeSetBuffMaxStack; 0: buff_max_stack of the buff). */
  maxStack = 0;
  expires = Infinity;
  bb = new Map<string, Value>();
  tasks: Task[] = [];
  /** Effects of the entry flow (until the buff ends). */
  effects: Effect[] = [];
  constructor(
    readonly uid: number,
    readonly def: SimBuffDef,
    readonly unit: Unit,
    readonly caster: Unit,
  ) {}
}

interface Task {
  inst: BuffInst;
  id: number;
  node: SimNode;
  effects: Effect[];
  alive: boolean;
  fired: number;
  last: number;
  /** trigger_once: may trigger. */
  armed: boolean;
  /** NodeAttackEventWithCount. */
  counter: number;
  payload: Payload;
}

type Payload = Record<number, Record<string, Value>>;

interface Ctx {
  owner: Task | null;
  payload: Payload;
}

/** OpType of the game: GE, LE, GREATER, LESS, EQUAL, NE. */
export function compare(op: number, a: number, b: number): boolean {
  switch (op) {
    case 0:
      return a >= b - 1e-9;
    case 1:
      return a <= b + 1e-9;
    case 2:
      return a > b + 1e-9;
    case 3:
      return a < b - 1e-9;
    case 4:
      return Math.abs(a - b) < 1e-9;
    case 5:
      return Math.abs(a - b) >= 1e-9;
    default:
      return false;
  }
}

/** CalculateOpType: add, multiply, subtract, divide (a divisor below 0.01 gives 0). */
export function calculate(op: number, a: number, b: number): number {
  switch (op) {
    case 0:
      return a + b;
    case 1:
      return a * b;
    case 2:
      return a - b;
    case 3:
      return Math.abs(b) < 0.01 ? 0 : a / b;
    default:
      return a;
  }
}

/**
 * Does an attack event match the check_args of an attack, kill or hit checker? `targetClass`: the
 * class (unit prototype) of the target, for a hit on it (the target section; default normal).
 */
export function matchAttack(args: Obj, ev: AttackInfo, targetClass: number = ENEMY_PROTOTYPE): boolean {
  const inList = (key: string, v: number) => list(args[key]).some((x) => num(x) === v);
  // a tick of damage over time: only checks that ask for it (an element, status damage, its keyword),
  // not the plain "on hit" checks of weapons and mods (whether the game sends those is not known)
  if (ev.tick || ev.source === "tree") {
    const asks =
      list(args.element_type).length > 0 ||
      (!args.formula_negate && inList("formula_attack_type", ev.formula)) ||
      (!args.keyword_negate && inList("keyword", ev.keyword));
    if (!asks) return false;
  }
  if (list(args.keyword).length && inList("keyword", ev.keyword) === !!args.keyword_negate) return false;
  const formulas = list(args.formula_attack_type);
  if (formulas.length && inList("formula_attack_type", ev.formula) === !!args.formula_negate) return false;
  const types = list(args.attack_type).map((x) => num(x));
  if (types.length) {
    // AttackDamageType: 0 normal, 1 weakspot, 2 crit
    const hit = types.some((x) => (x === 1 && ev.weak) || (x === 2 && ev.crit) || (x === 0 && !ev.weak && !ev.crit));
    if (hit === !!args.attack_negate) return false;
  }
  if (args.crit_attack && !ev.crit) return false;
  if (args.weak_attack && !ev.weak) return false;
  const targets = list(args.target_type);
  if (targets.length && inList("target_type", ev.victimType ?? targetClass) === !!args.target_negate) return false;
  const elements = list(args.element_type);
  if (elements.length && inList("element_type", ev.element ?? 0) === !!args.element_negate) return false;
  if (list(args.hit_part).length) return false;
  if (list(args.unit_species).length && !args.unit_species_negate) return false;
  // the weapon item (check_weapon_no: SN700 - Finale triggers Shrapnel only on hits of its own items)
  // and the source "bullet hit" (bullet_hit_source): never a hit without a weapon, a hit of a tree, a
  // status tick or a deviation (its skills: with the weapon in hand, still no bullet), a melee hit
  if (args.check_weapon_no && list(args.weapon_no).length) {
    if (ev.weaponNo === null || (ev.weaponNo !== undefined && !inList("weapon_no", ev.weaponNo))) return false;
  }
  const bullet =
    ev.weaponNo !== null &&
    !ev.tick &&
    ev.formula !== 1 &&
    ev.source !== "tree" &&
    ev.source !== "status" &&
    ev.source !== "deviation";
  if (args.check_hit_source && args.bullet_hit_source && !bullet) return false;
  // melee attack types (combo, heavy, dash): only melee hits of these types
  const melee = list(args.sub_melee_attack_type);
  if (melee.length && !melee.some((x) => num(x) === ev.melee)) return false;
  return true;
}

/** Limits against loops of events and flows. */
const EMIT_LIMIT = 16;
const RUN_LIMIT = 400;

/**
 * The interpreter: buffs on the player and the target, their tasks and effects. The host
 * (the combat simulation) sends the events and reads the attribute changes.
 */
export class TreeRuntime {
  private uid = 0;
  private units: Record<Unit, BuffInst[]> = { self: [], enemy: [] };
  private tasks: Task[] = [];
  private attrs: Record<Unit, Set<AttrRecord>> = { self: new Set(), enemy: new Set() };
  /** Live caps (NodeLimitAttr) of the player and the target. */
  private limits: Record<Unit, Set<LimitRecord>> = { self: new Set(), enemy: new Set() };
  private emitDepth = 0;
  private runDepth = 0;
  /** Changes when an attribute change starts or ends (the host recomputes its values). */
  version = 0;
  /** Node types and checkers that were reached but not run. */
  readonly missing = new Set<string>();
  /** Casts per buff id (for the statistics). */
  readonly casts = new Map<number, number>();
  /**
   * NodeCreateHitInfoEx of linked branches that wait for the rounds of the current proc (hitRound); null:
   * no proc of a hit keyword runs (beginRounds).
   */
  private rounds: { inst: BuffInst; node: SimNode; ctx: Ctx }[] | null = null;
  /** States the player is in (only with host.switching: the weapon switch). */
  private states = new Set<number>();
  /** Cause for the attribute changes that end in the current removeBuff (see AttrEnd). */
  private endCause: AttrEnd = "removed";
  /** The host follows when an attribute change starts and ends (statistics only; no effect on the fight). */
  onAttr: ((r: LiveRecord, ev: "start" | AttrEnd) => void) | null = null;

  /**
   * `muted`: attribute changes ("buff:node|attribute") that do not count: effects the user switched off,
   * and assumptions that the calculator counts with their uptime instead (see analyzeBuff).
   */
  constructor(
    readonly program: SimProgram,
    readonly host: RuntimeHost,
    readonly muted: ReadonlySet<string> = new Set(),
  ) {}

  // ------------------------------------------------------------ buffs

  /** Buff record of a buff id at a level (or level 1). */
  def(id: number, level = 1): SimBuffDef | null {
    return this.program.buffs[buffKey(id, level)] ?? this.program.buffs[buffKey(id, 1)] ?? null;
  }

  instances(unit: Unit, id: number): BuffInst[] {
    return this.units[unit].filter((b) => b.def.id === id);
  }

  /** Total stacks of a buff on a unit (0 = none). */
  stacks(unit: Unit, id: number): number {
    let n = 0;
    for (const b of this.units[unit]) if (b.def.id === id) n += b.stacks;
    return n;
  }

  /** Total stacks of the buffs with a tag (keyword status id) on a unit. */
  tagStacks(unit: Unit, tag: number): number {
    let n = 0;
    for (const b of this.units[unit]) if (b.def.tags.includes(tag)) n += b.stacks;
    return n;
  }

  /** Add a buff (or stacks of it) to a unit. Returns the instance. */
  addBuff(def: SimBuffDef, unit: Unit, caster: Unit, n = 1, life = def.life, bb?: Map<string, Value>): BuffInst {
    const now = this.host.now();
    const cap = def.maxStack > 0 ? def.maxStack : 1;
    const existing = this.instances(unit, def.id);
    if (def.multi <= 1 && existing.length) {
      const inst = existing[0];
      const before = inst.stacks;
      inst.stacks = Math.min(inst.maxStack > 0 ? inst.maxStack : cap, inst.stacks + Math.max(1, n));
      if (life > 0) this.setExpiry(inst, now + life);
      if (bb) for (const [k, v] of bb) inst.bb.set(k, v);
      if (inst.stacks !== before) {
        this.emit({ kind: "stack", inst });
        this.emit({ kind: "buff", id: def.id, unit, added: null, tags: def.tags, recast: true });
      }
      return inst;
    }
    if (existing.length >= def.multi) this.removeBuff(existing[0]);
    const inst = new BuffInst(++this.uid, def, unit, caster);
    inst.stacks = Math.min(cap, Math.max(1, n));
    if (bb) for (const [k, v] of bb) inst.bb.set(k, v);
    this.units[unit].push(inst);
    if (life > 0) this.setExpiry(inst, now + life);
    if (def.tree) this.run(inst, def.tree.entry, { owner: null, payload: {} });
    if (inst.alive) {
      this.emit({ kind: "buff", id: def.id, unit, added: true, tags: def.tags });
      this.emit({ kind: "stack", inst });
    }
    return inst;
  }

  private setExpiry(inst: BuffInst, at: number) {
    inst.expires = at;
    this.host.schedule(at, () => {
      if (inst.alive && inst.expires === at) this.expire(inst);
    });
  }

  /** Stacks a buff loses when it degrades: the share degrade_stack_percent, else 1 (assumption). */
  private degradeLoss(inst: BuffInst): number {
    const pct = inst.def.degradePercent ?? 0;
    return pct > 0 ? Math.max(1, Math.round(inst.stacks * pct)) : 1;
  }

  private expire(inst: BuffInst) {
    const pct = inst.def.degradePercent ?? 0;
    const d = pct > 0 ? this.degradeLoss(inst) : inst.def.degradeStack;
    if (d > 0 && inst.stacks > d && inst.def.life > 0) {
      // degrade_stack / degrade_stack_percent: lose stacks and run again for degrade_time, else
      // the life time (assumption)
      inst.stacks -= d;
      this.setExpiry(inst, this.host.now() + (inst.def.degradeTime ?? inst.def.life));
      this.emit({ kind: "stack", inst });
      this.emit({ kind: "buff", id: inst.def.id, unit: inst.unit, added: null, tags: inst.def.tags });
      return;
    }
    this.removeBuff(inst, "expired");
  }

  /**
   * A weapon switch: the buffs with DestroyCondition.SWITCH_GUN end. Returns their ids (for
   * the result: what the switch reset).
   */
  endOnSwitch(): number[] {
    const ended: number[] = [];
    for (const unit of ["self", "enemy"] as const)
      for (const b of [...this.units[unit]])
        if (b.alive && b.def.switchEnds) {
          ended.push(b.def.id);
          this.removeBuff(b, "switch");
        }
    return ended;
  }

  /** Buffs on a unit (ids and stacks), for the result of a switch. */
  buffsOn(unit: Unit): { id: number; stacks: number }[] {
    return this.units[unit].map((b) => ({ id: b.def.id, stacks: b.stacks }));
  }

  /** The buffs on a unit as they are now (the log of the replay reads them; see sim-log.ts). */
  buffsOf(unit: Unit): readonly BuffInst[] {
    return this.units[unit];
  }

  removeBuff(inst: BuffInst, cause: AttrEnd = "removed"): void {
    if (!inst.alive) return;
    inst.alive = false;
    const outer = this.endCause;
    this.endCause = cause;
    try {
      for (const t of [...inst.tasks]) this.killTask(t);
      this.clear(inst.effects);
    } finally {
      this.endCause = outer;
    }
    this.units[inst.unit] = this.units[inst.unit].filter((b) => b !== inst);
    this.emit({ kind: "buff", id: inst.def.id, unit: inst.unit, added: false, tags: inst.def.tags });
  }

  private setStacks(inst: BuffInst, n: number) {
    if (!inst.alive) return;
    const cap = inst.maxStack > 0 ? inst.maxStack : inst.def.maxStack > 0 ? inst.def.maxStack : Infinity;
    const v = Math.max(0, Math.min(cap, Math.round(n)));
    if (v === inst.stacks) return;
    // a buff without stacks ends at 0 (assumption)
    if (v <= 0) {
      this.removeBuff(inst);
      return;
    }
    inst.stacks = v;
    this.emit({ kind: "stack", inst });
    this.emit({ kind: "buff", id: inst.def.id, unit: inst.unit, added: null, tags: inst.def.tags });
  }

  // ------------------------------------------------------------ attributes

  /** Live attribute changes of a unit (weapon-only ones only for weapon hits). */
  attrChanges(unit: Unit, weaponHit = true): AttrChange[] {
    const out: AttrChange[] = [];
    for (const r of this.attrs[unit]) if (weaponHit || !r.weapon) out.push(...r.changes);
    return out;
  }

  /** Sum of the live changes of one attribute. */
  attrDelta(unit: Unit, attr: string, weaponHit = false): { flat: number; pct: number } {
    let flat = 0;
    let pct = 0;
    for (const r of this.attrs[unit]) {
      if (r.weapon && !weaponHit) continue;
      for (const c of r.changes) {
        if (c.attr !== attr) continue;
        flat += c.flat;
        pct += c.pct;
      }
    }
    return { flat, pct };
  }

  /** The live caps of a unit (NodeLimitAttr). */
  attrLimits(unit: Unit): AttrLimit[] {
    return [...this.limits[unit]].flatMap((r) => r.limits);
  }

  /** The cap of one attribute of a unit (undefined: none). */
  attrLimit(unit: Unit, attr: string): number | undefined {
    return limitOf(this.attrLimits(unit), attr);
  }

  /** A weapon hit used the weapon-only changes: count them down. */
  consumeWeaponEffects(): void {
    for (const r of [...this.attrs.self]) {
      if (!r.weapon || !Number.isFinite(r.weapon.left)) continue;
      r.weapon.left--;
      if (r.weapon.left <= 0) {
        this.attrs.self.delete(r);
        this.version++;
        this.onAttr?.(r, "used");
      }
    }
  }

  /** The live attribute changes of a unit (for the statistics of the effects). */
  records(unit: Unit): LiveRecord[] {
    return [...this.attrs[unit]];
  }

  /** Sources ("buff:node") of the live attribute changes of the player. */
  attrSources(): string[] {
    return [...this.attrs.self].map((r) => r.source);
  }

  // ------------------------------------------------------------ effects and tasks

  private record(ctx: Ctx, inst: BuffInst, e: Effect) {
    (ctx.owner ? ctx.owner.effects : inst.effects).push(e);
  }

  private clear(effects: Effect[]) {
    const list = effects.splice(0);
    for (const e of list) {
      if (e.kind === "attr") {
        if (this.attrs[e.unit].delete(e)) {
          this.version++;
          this.onAttr?.(e, this.endCause);
        }
      } else if (e.kind === "limit") {
        if (this.limits[e.unit].delete(e)) this.version++;
      } else if (e.kind === "cast") this.removeBuff(e.inst);
      else this.killTask(e.task);
    }
  }

  private killTask(t: Task) {
    if (!t.alive) return;
    t.alive = false;
    this.clear(t.effects);
    t.inst.tasks = t.inst.tasks.filter((x) => x !== t);
    this.tasks = this.tasks.filter((x) => x !== t);
  }

  private addTask(inst: BuffInst, id: number, node: SimNode, ctx: Ctx): Task {
    const t: Task = {
      inst,
      id,
      node,
      effects: [],
      alive: true,
      fired: 0,
      last: -Infinity,
      armed: true,
      counter: 0,
      payload: ctx.payload,
    };
    inst.tasks.push(t);
    this.tasks.push(t);
    this.record(ctx, inst, { kind: "task", task: t });
    return t;
  }

  /** Run the outputs of a task (its effects of the last run end first, if so configured). */
  private trigger(t: Task, port: string, payload?: Record<string, Value>) {
    if (!t.alive || !t.inst.alive) return;
    const p = t.node.params;
    const now = this.host.now();
    const cd = num(p.cd);
    if (cd > 0 && now - t.last < cd - 1e-9) return;
    const max = num(p.max_effect_times);
    if (max > 0 && t.fired >= max) return;
    t.fired++;
    t.last = now;
    if (p.reset_last_effect !== false) this.clear(t.effects);
    const pl = payload ? { ...t.payload, [t.id]: payload } : t.payload;
    this.fire(t.inst, t.node, port, { owner: t, payload: pl });
  }

  private fire(inst: BuffInst, node: SimNode, port: string, ctx: Ctx) {
    for (const id of node.out[port] ?? []) {
      if (!inst.alive) return;
      this.run(inst, id, ctx);
    }
  }

  // ------------------------------------------------------------ values

  /** The player's HP in % (the combat scenario, default full). */
  private playerHp(): number {
    const v = this.host.playerHp;
    return v === undefined || !Number.isFinite(v) ? 100 : Math.max(0, Math.min(100, v));
  }

  /**
   * Metres between two positions of NodeGetTargetPos (or a hit position): the object of a kill lies
   * at the player's feet, the target at the scenario's distance; undefined: not known.
   */
  private distance(a: Value | undefined, b: Value | undefined): number | undefined {
    if (!a || !b) return undefined;
    if (a === b) return 0;
    const pair = new Set([a, b]);
    if (pair.has("self") && pair.has(HIT_OBJECT)) return KILL_DISTANCE;
    const d = this.host.distance;
    if (pair.has("self") && pair.has("enemy") && d !== undefined && Number.isFinite(d)) return Math.max(0, d);
    return undefined;
  }

  private unitOf(v: Value | undefined): Unit | null {
    return v === "self" || v === "enemy" ? v : null;
  }

  /** Value of a data pin of a node (link or fixed value); undefined if it cannot be computed. */
  private val(inst: BuffInst, node: SimNode, pin: string, ctx: Ctx, depth = 0): Value | undefined {
    const link = node.pins[pin];
    if (Array.isArray(link) && link.length >= 3) {
      const src = num(link[0]);
      const port = String(link[1]);
      const field = String(link[2]);
      if (port !== "utility") return ctx.payload[src]?.[field];
      return this.util(inst, src, field, ctx, depth + 1);
    }
    const a = node.args[pin];
    return a === undefined ? undefined : a;
  }

  private numVal(inst: BuffInst, node: SimNode, pin: string, ctx: Ctx, depth = 0): number | undefined {
    const v = this.val(inst, node, pin, ctx, depth);
    return v === undefined || v === null ? undefined : num(v);
  }

  private util(inst: BuffInst, id: number, field: string, ctx: Ctx, depth: number): Value | undefined {
    if (depth > 30) return undefined;
    const n = inst.def.tree?.nodes[String(id)];
    if (!n) return undefined;
    const p = n.params;
    const v = (pin: string) => this.numVal(inst, n, pin, ctx, depth);
    switch (n.type) {
      case "NodeConstFloat":
      case "NodeConstInt":
        return num(p.value);
      case "NodeConstBool":
      case "NodeConstStr":
        return p.value ?? null;
      case "NodeGetHolderUid":
        return inst.unit;
      case "NodeGetCasterID":
        return inst.caster;
      case "NodeGetHoldItemAttr":
        return "weapon";
      case "NodeGetFloatAttr":
      case "NodeGetIntAttr":
      case "NodeGetTargetFloatAttr": {
        const unit =
          n.type === "NodeGetTargetFloatAttr"
            ? (this.unitOf(this.val(inst, n, "target_id", ctx, depth)) ?? inst.unit)
            : inst.unit;
        const name = String(p.attr_name ?? "");
        const prop = unit === "self" ? this.host.property(name) : undefined;
        const raw = prop ?? this.host.attr(unit, name);
        const x = raw * (num(p.percent, 100) / 100);
        return n.type === "NodeGetIntAttr" ? Math.trunc(x) : x;
      }
      case "NodeIntToFloat":
        return v("data");
      case "NodeCast":
        return v("value");
      case "NodeMathFloor": {
        const x = v("data");
        return x === undefined ? undefined : Math.floor(x + 1e-9);
      }
      case "NodeBBFloatCalculation":
      case "NodeBBIntCalculation": {
        const a = v("data1");
        const b = v("data2");
        if (a === undefined || b === undefined) return undefined;
        const r = calculate(num(p.operation), a, b);
        return n.type === "NodeBBIntCalculation" ? Math.trunc(r) : r;
      }
      case "NodeCompareInt":
      case "NodeCompareFloat": {
        const a = v("data1");
        const b = v("data2");
        return a === undefined || b === undefined ? undefined : compare(num(p.operation), a, b);
      }
      case "NodeCompareId":
        return this.val(inst, n, "data1", ctx, depth) === this.val(inst, n, "data2", ctx, depth);
      case "NodeGetBuffStack":
        return inst.alive ? inst.stacks : undefined;
      case "NodeGetTargetBuffStack": {
        const unit = this.unitOf(this.val(inst, n, "target_id", ctx, depth)) ?? inst.unit;
        const s = this.stacks(unit, num(p.buff_id));
        // "if it fails, the following nodes do not take effect"
        return s > 0 ? s : undefined;
      }
      case "NodeBBLoadFloatData":
      case "NodeBBLoadIntData":
        return num(inst.bb.get(String(p.bb_key ?? "")));
      case "NodeBBLoadIdData":
        return inst.bb.get(String(p.bb_key ?? "")) ?? null;
      case "NodeGetTargetInfo":
        // (its other outputs are positions and directions: pictures)
        if (field !== "snapshot") return undefined;
      // falls through: the snapshot of the unit
      case "NodeGetTargetSnapshot": {
        // the attributes of a unit (the values of this moment; NodeSaveTargetSnapshot keeps none)
        const unit = this.unitOf(this.val(inst, n, "target_id", ctx, depth));
        return unit ? { snapshot: unit } : undefined;
      }
      case "NodeGetSnapshotProperty": {
        const unit = this.unitOf(objOf(this.val(inst, n, "snapshot", ctx, depth)).snapshot);
        if (!unit) return undefined;
        const name = String(p.attr_name ?? "");
        return this.host.attr(unit, name) * (num(p.percent, 100) / 100);
      }
      case "NodeBreakHitInfo": {
        // the unit of a hit of NodeAttackBox
        const h = objOf(this.val(inst, n, "hit_info", ctx, depth));
        if (!h.target) return undefined;
        if (field === "target_uid") return h.target;
        if (field === "attacker_uid") return h.attacker ?? "self";
        if (field === "target_pos") return { at: h.target };
        return undefined;
      }
      case "NodeCalcVecLen": {
        // the length of a difference of two positions (vecLenDistance): their distance
        const l = n.pins.data1;
        const src = Array.isArray(l) ? inst.def.tree?.nodes[String(num(l[0]))] : undefined;
        if (src?.type !== "NodeBBVectorCalculation" || num(src.params.operation) !== 2) return undefined;
        const a = objOf(this.val(inst, src, "data1", ctx, depth)).at;
        const b = objOf(this.val(inst, src, "data2", ctx, depth)).at;
        return this.distance(a, b);
      }
      case "NodeRandomNumber":
        return (num(p.min_number) + num(p.max_number)) / 2;
      case "NodeGetTargetPos": {
        // the player, the target and the object of a kill (see distanceNode)
        const u = this.val(inst, n, "target_id", ctx, depth);
        return u === "self" || u === "enemy" || u === HIT_OBJECT ? { at: u } : undefined;
      }
      case "NodeCompareVector": {
        const a = objOf(this.val(inst, n, "data1", ctx, depth)).at;
        const b = objOf(this.val(inst, n, "data2", ctx, depth)).at;
        const d = v("data3");
        const far = this.distance(a, b);
        if (far === undefined || d === undefined) {
          this.missing.add(n.type);
          return undefined;
        }
        return compare(num(p.operation), far, d);
      }
      case "NodeGetTargetBBIntData":
      case "NodeGetTargetBBFloatData": {
        const unit = this.unitOf(this.val(inst, n, "target_id", ctx, depth)) ?? inst.unit;
        const id = num(p.buff_id);
        // a level variant (B + L) × 100 (580901000 at level 5: 58090100500): the buff B at level L;
        // a variant of another level is absent and gives 0 (the trees add the variants up)
        const variant = levelVariant(id);
        if (variant) {
          const v = this.instances(unit, variant.id).find((x) => x.def.level === variant.level);
          return v ? num(v.bb.get(String(p.bb_key ?? ""))) : 0;
        }
        const b = this.instances(unit, id)[0];
        return b ? num(b.bb.get(String(p.bb_key ?? ""))) : undefined;
      }
      case "NodeGetTargetBBIdData": {
        // an id on the blackboard of a buff; "hit_id" of a keyword's buff: the unit the keyword hit
        // (the keyword logic writes it; the simulation's keywords hit the target)
        const id = num(p.buff_id);
        if (this.def(id)?.keyword && p.bb_key === "hit_id") return "enemy";
        const unit = this.unitOf(this.val(inst, n, "target_id", ctx, depth)) ?? inst.unit;
        return this.instances(unit, id)[0]?.bb.get(String(p.bb_key ?? "")) ?? undefined;
      }
      case "NodePackParams": {
        const out: Obj = {};
        for (const k in objOf(p.any_param_dict)) out[k] = this.val(inst, n, "arg_" + k, ctx, depth) ?? null;
        return out;
      }
      case "NodeCustomCalculate": {
        // the formula with its float params; the pin "arg_<name>" (a link or a fixed value) gives <name>
        const vars: Record<string, number> = {};
        for (const k in objOf(p.float_param_dict)) {
          const pin = "arg_" + k;
          const v = n.pins[pin] || n.args[pin] !== undefined ? this.numVal(inst, n, pin, ctx, depth) : num(objOf(p.float_param_dict)[k]);
          if (v === undefined) return undefined;
          vars[k] = v;
        }
        return customFormula(String(p.formula ?? ""), vars);
      }
      case "NodeUnpackParams": {
        const data = objOf(this.val(inst, n, "data", ctx, depth));
        return data[field.replace(/^arg_/, "")] ?? null;
      }
      default:
        if (!COSMETIC.has(n.type)) this.missing.add(n.type);
        return undefined;
    }
  }

  // ------------------------------------------------------------ checkers

  private checkOne(c: Obj, ev: SimEvent | null, inst: BuffInst, unit: Unit): boolean {
    const type = String(c.type ?? "");
    const p = objOf(c.params);
    const args = objOf(p.check_args);
    switch (type) {
      case "attack_checker":
        return ev?.kind === "attack" && ev.attacker === unit && matchAttack(args, ev, this.host.targetClass);
      case "attacked_checker":
        return ev?.kind === "attack" && ev.victim === unit && !onObject(ev) && matchAttack(args, ev, this.host.targetClass);
      case "kill_checker":
        return ev?.kind === "kill" && ev.attacker === unit && matchAttack(args, ev, this.host.targetClass);
      case "enter_state_checker":
        return (
          ev?.kind === "state" &&
          ev.unit === unit &&
          ev.state === num(p.state) &&
          (p.enter_state !== false) === (ev.enter !== false)
        );
      case "switch_gun_checker":
        return ev?.kind === "switch" && unit === "self";
      case "summer_checker": {
        // a summon of the player (Deviation Master: "while a Deviation is present"): state 1 present, 0 absent
        const has = list(p.summer_entity_type).some((x) => this.host.summons?.includes(num(x)));
        return unit === "self" && has === (num(p.summer_state, 1) !== 0);
      }
      case "hold_item_check": {
        // the weapon in hand: hold_type 1 a gun of weapon_type hold_sub_type (0: any gun), 2 a melee weapon
        const melee = !!this.host.holdsMelee;
        const kind = num(p.hold_type);
        const sub = num(p.hold_sub_type);
        const ok = kind === 2 ? melee : kind === 1 && !melee && (!sub || sub === this.host.weaponType);
        return unit === "self" && ok !== !!p.check_negate;
      }
      case "shoot_once_checker":
        return ev?.kind === "shoot" && unit === "self" && p.is_fire !== false;
      case "reload_once_suc_checker":
        return ev?.kind === "reload" && unit === "self";
      case "attack_empty_checker":
        return ev?.kind === "miss" && unit === "self";
      case "define_property_value_checker": {
        const x = unit === "self" ? this.host.property(String(p.check_property)) : undefined;
        return x !== undefined && compare(num(p.op), x, num(p.value));
      }
      case "buff_checker":
      case "attacker_buff_checker": {
        const has = this.stacks(unit, num(p.buff_id)) > 0;
        return has === (p.exist !== false);
      }
      case "change_buff_checker":
        // a cast of a buff that the unit has (one more stack) adds it again: Shoot Out recomputes
        // its Weapon DMG with the stacks
        return (
          ev?.kind === "buff" &&
          ev.unit === unit &&
          ev.id === num(p.buff_id) &&
          (ev.added === !!p.add_buff || (!!p.add_buff && ev.recast === true))
        );
      case "buff_stack_checker":
        return inst.alive && compare(num(p.op), inst.stacks, num(p.value));
      case "bb_data_checker":
        return compare(num(p.op), num(inst.bb.get(String(p.key ?? ""))), num(p.value));
      case "unit_prototype_checker": {
        const proto = unit === "self" ? 0 : (this.host.targetClass ?? ENEMY_PROTOTYPE);
        return list(p.target_type).some((x) => num(x) === proto) !== !!p.target_negate;
      }
      case "keyword_event_checker":
        return ev?.kind === "keyword" && list(p.keyword_event_list).some((x) => num(x) === ev.id);
      case "custom_event_checker":
        return ev?.kind === "custom" && ev.unit === unit && ev.name === String(p.custom_event_name ?? "");
      case "fight_status_checker": {
        // FIGHT_STATUS_IN_FIGHT 1, FIGHT_STATUS_OUT_OF_FIGHT 2 (dcs_extend/const/util_const)
        const fighting = this.host.inFight ? this.host.inFight() : true;
        return num(p.state) === 2 ? !fighting : fighting;
      }
      case "on_air_dist_trigger":
        return ev?.kind === "airDist";
      case "check_avatar_is_ground":
        return ev?.kind === "ground";
      case "debuff_type_checker": {
        // a status on the unit (the holder, or target_id): its buffs with the tag debuff_type
        // (Drifter Gauntlets: Burn on the player, the Burn state of Dual Fury, tag 301)
        const n = this.tagStacks(unit, num(p.debuff_type));
        return p.check_exist === false ? n === 0 : n > 0 && compare(num(p.op), n, num(p.check_num));
      }
      case "target_buff_tag_checker":
      case "buff_tag_type_checker": {
        const who = type === "target_buff_tag_checker" ? (ev?.kind === "attack" ? ev.victim : "enemy") : unit;
        // the object of a kill has no buffs
        const n = ev?.kind === "attack" && onObject(ev) && type === "target_buff_tag_checker" ? 0 : this.tagStacks(who, num(p.check_buff_tag));
        return p.check_exist === false ? n === 0 : n > 0 && compare(num(p.op), n, num(p.check_num));
      }
      case "state_checker": {
        // no character states in the simulation (aiming, sprinting, ...) except the reload and
        // the weapon switch in a fight with switches
        const inState = unit === "self" && this.states.has(num(p.state));
        return p.in_state ? inState : !inState;
      }
      case "attr_value_checker": {
        let x = CHARACTER_VALUE[String(p.attribute)];
        if (x === undefined) break;
        // the player's HP of the scenario (the target: full HP, an assumption of the analysis)
        if (p.attribute === "hp" && unit === "self") x = (x * this.playerHp()) / 100;
        return compare(num(p.op), x, num(p.value));
      }
      case "attr_percent_comp_checker": {
        let x = CHARACTER_PERCENT[String(p.attribute_l)];
        if (x === undefined) break;
        if (hpChecker(c) && unit === "self") x = this.playerHp();
        else if (hpChecker(c) && unit === "enemy" && this.host.targetHp) x = this.host.targetHp();
        return compare(num(p.op), x, num(p.value));
      }
      default:
        break;
    }
    this.missing.add("checker:" + type);
    return false;
  }

  /** Is the event one that a checker reacts to? */
  private listens(c: Obj, ev: SimEvent, inst: BuffInst): boolean {
    const type = String(c.type ?? "");
    const p = objOf(c.params);
    switch (type) {
      case "attack_checker":
      case "attacked_checker":
        return ev.kind === "attack";
      case "kill_checker":
        return ev.kind === "kill";
      case "shoot_once_checker":
        return ev.kind === "shoot";
      case "reload_once_suc_checker":
        return ev.kind === "reload";
      case "enter_state_checker":
        return ev.kind === "state";
      case "state_checker":
        return ev.kind === "state" && followedState(ev.state, !!this.host.switching);
      case "switch_gun_checker":
        return ev.kind === "switch";
      case "hold_item_check":
        // a switch begins, the next weapon is drawn
        return ev.kind === "switch" || (ev.kind === "state" && ev.state === WEAPON_SWITCH_STATE);
      case "attack_empty_checker":
        return ev.kind === "miss";
      case "define_property_value_checker":
        return ev.kind === "property" && ev.name === String(p.check_property);
      case "buff_checker":
      case "attacker_buff_checker":
      case "change_buff_checker":
        return ev.kind === "buff" && ev.id === num(p.buff_id);
      case "buff_stack_checker":
        return ev.kind === "stack" && ev.inst === inst;
      case "bb_data_checker":
        return ev.kind === "bb" && ev.inst === inst && ev.key === String(p.key ?? "");
      case "keyword_event_checker":
        return ev.kind === "keyword";
      case "custom_event_checker":
        return ev.kind === "custom";
      case "fight_status_checker":
        return ev.kind === "fight";
      case "on_air_dist_trigger":
        return ev.kind === "airDist";
      case "check_avatar_is_ground":
        return ev.kind === "ground";
      case "target_buff_tag_checker":
        return ev.kind === "attack" || (ev.kind === "buff" && ev.tags.includes(num(p.check_buff_tag)));
      case "buff_tag_type_checker":
        return ev.kind === "buff" && ev.tags.includes(num(p.check_buff_tag));
      case "debuff_type_checker":
        return ev.kind === "buff" && ev.tags.includes(num(p.debuff_type));
      default:
        return false;
    }
  }

  /** Several checkers with trigger_op / condition_op: 1 = all (AND), else any (OR). */
  private checkAll(cs: Value[], op: number, ev: SimEvent | null, inst: BuffInst, unit: Unit): boolean {
    if (!cs.length) return true;
    const r = cs.map((c) => this.checkOne(objOf(c), ev, inst, unit));
    return op === 1 ? r.every(Boolean) : r.some(Boolean);
  }

  /**
   * The hit event of a keyword proc (KEYWORD_HIT_EVENTS: "hit_shrap", "hit_proj", …) for the copy of the
   * keyword buff that the proc added (its linked branches), and for the other tasks that listen to it.
   * The copies of earlier procs that still live do not hear it: in the game one keyword buff hears each
   * hit once (Bounce: one instance, refreshed by each proc), so a counter of the hits counts each once.
   */
  emitHit(name: string, copy: BuffInst | undefined): void {
    this.emit({ kind: "custom", name, unit: "self", data: null }, (i) => i === copy || !isLinkedCopy(i));
  }

  // ------------------------------------------------------------ rounds of a keyword proc

  /**
   * One round (trigger) of the current keyword proc: the "repeat" port of each NodeCreateHitInfoEx that
   * the proc's hit event reached in a linked branch (once per trigger, before the hits of that trigger:
   * the editor docs of the node). The simulation calls it before the hits of each trigger.
   */
  hitRound(): void {
    for (const r of this.rounds ?? []) if (r.inst.alive) this.fire(r.inst, r.node, "repeat", r.ctx);
  }

  /** A proc of a hit keyword begins: its hit event may reach a NodeCreateHitInfoEx (see hitRound). */
  beginRounds(): void {
    this.rounds = [];
  }

  /** The proc is over: the nodes wait for no more rounds. */
  endRounds(): void {
    this.rounds = null;
  }

  // ------------------------------------------------------------ events

  /**
   * Send an event to the tasks that listen to it; `only`: to the tasks of these buff instances (see
   * `emitHit`).
   */
  emit(ev: SimEvent, only?: (inst: BuffInst) => boolean): void {
    if (this.emitDepth > EMIT_LIMIT) return; // a loop of events: stop
    if (ev.kind === "state" && ev.unit === "self" && followedState(ev.state, !!this.host.switching)) {
      if (ev.enter === false) this.states.delete(ev.state);
      else this.states.add(ev.state);
    }
    this.emitDepth++;
    try {
      for (const t of [...this.tasks]) {
        if (!t.alive || !t.inst.alive || (only && !only(t.inst))) continue;
        this.onEvent(t, ev);
      }
    } finally {
      this.emitDepth--;
    }
  }

  private onEvent(t: Task, ev: SimEvent) {
    const n = t.node;
    const p = n.params;
    const unit = t.inst.unit;
    switch (n.type) {
      case "NodeAttackEvent":
      case "NodeAttackEventWithCount":
      case "NodeAttackEventPro": {
        if (ev.kind !== "attack" || ev.attacker !== unit) return;
        const args = objOf(p.check_args);
        if (!matchAttack(args, ev, this.host.targetClass)) return;
        if (!this.checkAll(list(p.trigger_checker), 1, ev, t.inst, unit)) return;
        if (n.type === "NodeAttackEventWithCount") {
          const add = ev.weak
            ? num(args.weak_attack_add_cnt, 1)
            : ev.crit
              ? num(args.crit_attack_add_cnt, 1)
              : num(args.normal_attack_add_cnt, 1);
          t.counter += add;
          if (t.counter < num(args.attack_cnt_limit, 1)) return;
          t.counter = 0;
        }
        this.trigger(t, "trigger", {
          damage: ev.damage,
          attacker: ev.attacker,
          victim: onObject(ev) ? HIT_OBJECT : ev.victim,
          // the position of the hit: the victim's
          hit_pos: { at: onObject(ev) ? HIT_OBJECT : ev.victim },
          dis_dam_rate: ev.falloff,
          part_name: ev.weak ? "weak" : "body",
          bone_name: "",
          fire_pos: null,
          pre_buff_effect: null,
          merge_count: 1,
          // NodeAttackEventPro (merge_attack_checker): the counts of the hits of one attack; the
          // simulation sends one attack per shot (the only gun with this node fires one bullet)
          damage_amount: 1,
          crit_attack_cnt: ev.crit ? 1 : 0,
          weak_attack_cnt: ev.weak ? 1 : 0,
          nml_attack_cnt: ev.crit || ev.weak ? 0 : 1,
        });
        return;
      }
      case "NodeAttackEmptyEvent":
      // a shot that misses (bullet_miss_checker: Frugal Style): the shot's "miss" event
      case "NodeBulletMissEvent":
        if (ev.kind === "miss" && unit === "self") this.trigger(t, "trigger", { attacker: "self" });
        return;
      case "NodeKillEvent": {
        // the target does not die: only the object of the melee kill cycle
        if (ev.kind !== "kill" || ev.attacker !== unit) return;
        if (!matchAttack(objOf(p.check_args), ev, this.host.targetClass)) return;
        if (!this.checkAll(list(p.trigger_checker), 1, ev, t.inst, unit)) return;
        this.trigger(t, "trigger", {
          damage: ev.damage,
          attacker: ev.attacker,
          victim: onObject(ev) ? HIT_OBJECT : ev.victim,
          hit_pos: null,
        });
        return;
      }
      case "NodeReloadSucEvent":
        if (ev.kind === "reload" && unit === "self")
          this.trigger(t, "trigger", { cur_clip_left: this.host.property("cur_clip_left") ?? 0 });
        return;
      case "NodeCustomEvent":
        if (ev.kind === "custom" && ev.unit === unit && ev.name === String(p.custom_event ?? ""))
          this.trigger(t, "trigger", { data: ev.data });
        return;
      case "NodeKeywordEvent":
        if (ev.kind === "keyword" && ev.unit === unit && list(p.keyword_event_list).some((x) => num(x) === ev.id))
          this.trigger(t, "trigger", { sender: "enemy", receiver: unit, task_merge_cnt: 1, merge_cnt: 1, data: null });
        return;
      case "NodeChecker":
        this.onChecker(t, ev);
        return;
    }
  }

  private onChecker(t: Task, ev: SimEvent | null) {
    const p = t.node.params;
    const unit = t.inst.unit;
    const trig = list(p.trigger_checker);
    const reset = list(p.reset_checker);
    if (ev && reset.length && reset.some((c) => this.listens(objOf(c), ev, t.inst))) {
      if (this.checkAll(reset, num(p.reset_op, 1), ev, t.inst, unit)) {
        this.clear(t.effects);
        t.armed = true;
      }
    }
    if (ev && !trig.some((c) => this.listens(objOf(c), ev, t.inst))) return;
    const ok = this.checkAll(trig, num(p.trigger_op, 1), ev, t.inst, unit);
    if (ok) {
      if (p.trigger_once !== false && !t.armed) return;
      t.armed = false;
      this.trigger(t, "trigger", {});
    } else if (p.auto_reset_trigger) {
      this.clear(t.effects);
      t.armed = true;
    }
  }

  // ------------------------------------------------------------ nodes

  private run(inst: BuffInst, id: number, ctx: Ctx): void {
    if (!inst.alive || this.runDepth > RUN_LIMIT) return;
    const n = inst.def.tree?.nodes[String(id)];
    if (!n) return;
    const p = n.params;
    const now = this.host.now();
    const stream = `${inst.def.key}#${id}`;
    this.runDepth++;
    try {
      switch (n.type) {
        // flow
        case "NodeBuffNone":
          this.fire(inst, n, "none_task_out", ctx);
          return;
        case "NodeBuffIfTask":
          this.fire(inst, n, this.val(inst, n, "Condition", ctx) ? "True" : "False", ctx);
          return;
        case "NodeBuffCheckerTask": {
          const unit = this.unitOf(this.val(inst, n, "target_id", ctx)) ?? inst.unit;
          const ok = this.checkAll(list(p.condition), num(p.condition_op, 1), null, inst, unit);
          this.fire(inst, n, ok ? "True" : "False", ctx);
          return;
        }
        case "NodeBuffProbabilityTask": {
          const base = p.use_input
            ? (this.numVal(inst, n, "input_rate", ctx) ?? 1) * num(p.input_factor, 100)
            : num(p.probability);
          if (this.host.chance(stream, Math.max(0, Math.min(1, base / 100)))) this.fire(inst, n, "process", ctx);
          return;
        }
        case "NodeBuffRandomTask": {
          const dict = objOf(p.probability_dict);
          const keys = Object.keys(dict);
          if (!keys.length) return;
          const i = this.host.pick(
            stream,
            keys.map((k) => num(dict[k])),
          );
          this.fire(inst, n, `process_${keys[i]}`, ctx);
          return;
        }

        // tasks
        case "NodeAttackEvent":
        case "NodeAttackEventWithCount":
        case "NodeAttackEventPro":
        case "NodeAttackEmptyEvent":
        case "NodeBulletMissEvent":
        case "NodeKillEvent":
        case "NodeReloadSucEvent":
        case "NodeCustomEvent":
        case "NodeKeywordEvent":
          this.addTask(inst, id, n, ctx);
          return;
        case "NodeCreateHitInfoEx":
          // the rounds of a Shrapnel proc in a linked branch: the simulation runs "repeat" once per
          // trigger, before the hits of that trigger (hitRound); the hits are the damage model's
          // (once per proc: the hit event of a proc can reach several copies of the keyword buff, and a
          // trait's own NodeTriggerCustomEvent after the proc is no new proc)
          if (!roundsOnly(n)) this.missing.add(n.type);
          else if (this.rounds && !this.rounds.some((r) => r.node === n)) this.rounds.push({ inst, node: n, ctx });
          return;
        case "NodeChecker": {
          const t = this.addTask(inst, id, n, ctx);
          // a checker of states only: check at once
          const trig = list(p.trigger_checker);
          if (trig.length && trig.every((c) => !EVENT_CHECKERS.has(String(objOf(c).type)))) this.onChecker(t, null);
          return;
        }
        case "NodeBuffDelayTask": {
          const t = this.addTask(inst, id, n, ctx);
          const d = this.numVal(inst, n, "delay_time", ctx) ?? num(p.delay_time, 0.1);
          this.host.schedule(now + Math.max(0, d), () => this.trigger(t, "time_trigger"));
          return;
        }
        case "NodeBuffLoopTask": {
          const t = this.addTask(inst, id, n, ctx);
          const every = Math.max(0.05, this.numVal(inst, n, "loop_time", ctx) ?? num(p.loop_time, 0.5));
          const max = num(p.loop_max_times);
          let count = 0;
          const tick = () => {
            if (!t.alive || !t.inst.alive) return;
            count++;
            this.trigger(t, "loop_trigger");
            if (!max || count < max) this.host.schedule(this.host.now() + every, tick);
          };
          if (p.start_trigger) tick();
          else this.host.schedule(now + every, tick);
          return;
        }

        // effects
        case "NodeChangeAttr":
        case "NodeWeaponEffect": {
          let level = 0;
          if (n.pins.extra_level || n.args.extra_level !== undefined) {
            const l = this.numVal(inst, n, "extra_level", ctx);
            if (l === undefined) return; // the value could not be read: no effect
            level = Math.max(0, l);
          }
          const maxLevel = num(p.max_level);
          if (maxLevel > 0) level = Math.min(level, maxLevel);
          const items = list(n.type === "NodeChangeAttr" ? p.change_attr : p.attribute_list);
          const changes: AttrChange[] = items.map((x) => {
            const c = objOf(x);
            const amount = num(c.value) + num(c.extra_value) * level;
            return num(c.value_type, 1) === 2
              ? { attr: String(c.attribute), flat: 0, pct: amount }
              : { attr: String(c.attribute), flat: amount, pct: 0 };
          });
          let weapon: AttrRecord["weapon"] = null;
          if (n.type === "NodeWeaponEffect") {
            if (p.override_attack_type || list(p.trigger_checker).length) {
              this.missing.add("NodeWeaponEffect (damage type)");
              return;
            }
            const times = objOf(p.weapon_max_times);
            const left = num(times[String(this.host.weaponType)] ?? times["0"], -1);
            const pct = num(p.times_type, 1) === 2;
            weapon = {
              left:
                left < 0
                  ? Infinity
                  : pct
                    ? Math.max(1, Math.ceil(((this.host.property("magazine") ?? 1) * left) / 100))
                    : left,
            };
          }
          const stacked = !!n.pins.extra_level || n.args.extra_level !== undefined;
          this.addAttr(ctx, inst, id, changes, weapon, stacked ? level : inst.stacks);
          return;
        }
        case "NodeLimitAttr": {
          const rec: LimitRecord = { kind: "limit", unit: inst.unit, limits: limitsOfNode(n) };
          if (!rec.limits.length) return;
          this.limits[inst.unit].add(rec);
          this.version++;
          this.record(ctx, inst, rec);
          return;
        }
        case "NodeChangeAttrInputValue": {
          const v = this.numVal(inst, n, "value", ctx);
          if (v === undefined) return;
          const attr = String(p.attribute ?? "");
          const change =
            num(p.value_type, 1) === 2 ? { attr, flat: 0, pct: v } : { attr, flat: v, pct: 0 };
          this.addAttr(ctx, inst, id, [change], null, inst.stacks);
          return;
        }
        case "NodeCastBuffToTarget": {
          const to = this.val(inst, n, "target_uid", ctx);
          // a cast on the object of a kill: it is gone
          if (to === HIT_OBJECT) return;
          const target = this.unitOf(to) ?? inst.unit;
          const caster = this.unitOf(this.val(inst, n, "caster_uid", ctx)) ?? inst.unit;
          const bid = this.numVal(inst, n, "buff_id", ctx) ?? num(p.buff_id);
          const level = p.mapping_buff ? inst.def.level : num(p.buff_lv, 1) || 1;
          const def = this.def(bid, level);
          this.casts.set(bid, (this.casts.get(bid) ?? 0) + 1);
          if (!def) {
            this.missing.add(`buff ${bid}`);
            return;
          }
          if (def.keyword) this.host.keywordProc(def.keyword, target, inst.def.key);
          const stacks = this.numVal(inst, n, "buff_stack", ctx);
          if ((n.pins.buff_stack || n.args.buff_stack !== undefined) && stacks === undefined) return;
          const life = this.numVal(inst, n, "buff_life_time", ctx) ?? def.life;
          const bb = new Map<string, Value>();
          for (const k of ["int_param_dict", "float_param_dict", "bool_param_dict", "str_param_dict"])
            for (const [key, v] of Object.entries(objOf(p[k]))) bb.set(key, v);
          for (const pin in n.pins)
            if (pin.startsWith("arg_")) bb.set(pin.slice(4), this.val(inst, n, pin, ctx) ?? null);
          const created = this.addBuff(def, target, caster, stacks ?? 1, life, bb);
          if (p.reset) this.record(ctx, inst, { kind: "cast", inst: created });
          return;
        }
        case "NodeSetAirDistParam": {
          // every min_dist metres in the air: "airDist", then a landing ("ground"): the fight has
          // no phases in the air (the scenario has a share of time), so a counter of the metres
          // of one stay in the air never grows beyond one step (assumption, the low side)
          const speed = this.host.airSpeed ?? 0;
          const dist = num(p.min_dist, 5);
          if (p.is_open === false || !(speed > 0) || !(dist > 0)) return;
          const every = dist / speed;
          const tick = () => {
            if (!inst.alive) return;
            this.emit({ kind: "airDist" });
            this.emit({ kind: "ground" });
            this.host.schedule(this.host.now() + every, tick);
          };
          this.host.schedule(now + every, tick);
          return;
        }
        case "NodeDispelBuff": {
          const target = this.unitOf(this.val(inst, n, "target_uid", ctx)) ?? inst.unit;
          const type = num(p.dispel_type);
          let victims: BuffInst[] = [];
          if (type === 2) victims = [inst];
          else if (type === 0) {
            const ids = list(p.dispel_id_list).map((x) => num(x));
            const extra = this.numVal(inst, n, "dispel_id", ctx);
            if (extra) ids.push(extra);
            victims = this.units[target].filter((b) => ids.includes(b.def.id));
          } else {
            this.missing.add("NodeDispelBuff (by tag)");
            return;
          }
          for (const b of victims) {
            if (p.degrade) this.setStacks(b, b.stacks - this.degradeLoss(b));
            else this.removeBuff(b);
          }
          return;
        }
        case "NodeSetBuffMaxStack": {
          // the max stack of this instance (Resonance: the level that the mod's buff keeps on its blackboard)
          const d = this.numVal(inst, n, "data", ctx);
          if (d === undefined || d < 1) return;
          inst.maxStack = Math.round(d);
          if (inst.stacks > inst.maxStack) this.setStacks(inst, inst.maxStack);
          return;
        }
        case "NodeChangeBuffStack":
        case "NodeSetBuffStack": {
          const d = this.numVal(inst, n, "data", ctx);
          if (d === undefined) return;
          this.setStacks(inst, n.type === "NodeSetBuffStack" ? d : calculate(num(p.operation), inst.stacks, d));
          return;
        }
        case "NodeExtendBuffTime": {
          const target = this.unitOf(this.val(inst, n, "target_uid", ctx)) ?? inst.unit;
          const ids = list(p.buff_id_list).map((x) => num(x));
          const time = this.numVal(inst, n, "extend_time", ctx) ?? num(p.extend_time);
          const pct = this.numVal(inst, n, "extend_percent", ctx) ?? num(p.extend_percent);
          for (const b of this.units[target]) {
            if (!ids.includes(b.def.id) || !Number.isFinite(b.expires)) continue;
            const at = num(p.extend_type) === 1 ? now + time : b.expires + time + (b.def.life * pct) / 100;
            if (at <= now) this.removeBuff(b);
            else this.setExpiry(b, at);
          }
          return;
        }
        case "NodeBBSaveFloatData":
        case "NodeBBSaveIntData":
        case "NodeBBSaveIdData":
        case "NodeBBChangeIntData":
        case "NodeBBChangeFloatData": {
          const key = String(p.bb_key ?? "");
          const data = this.val(inst, n, "data", ctx);
          if (data === undefined) return;
          let v: Value = data;
          if (n.type === "NodeBBChangeIntData" || n.type === "NodeBBChangeFloatData") {
            v = calculate(num(p.operation), num(inst.bb.get(key)), num(data));
            if (n.type === "NodeBBChangeIntData") v = Math.trunc(v);
          } else if (n.type === "NodeBBSaveIntData") v = Math.trunc(num(data));
          inst.bb.set(key, v);
          this.emit({ kind: "bb", inst, key });
          return;
        }
        case "NodeTriggerCustomEvent": {
          const name = String(this.val(inst, n, "input_custom_event", ctx) ?? p.custom_event ?? "");
          const to = this.val(inst, n, "entity_id_or_list", ctx);
          const units = (Array.isArray(to) ? to : [to]).map((x) => this.unitOf(x)).filter((x): x is Unit => !!x);
          const data = this.val(inst, n, "data", ctx) ?? null;
          // a trait's own hit event of its keyword (Pioneer: "hit_shrap" after the cast of Shrapnel) is the
          // event of the proc that its cast made (emitHit): the copies of the keyword buff do not hear it again
          const hit = HIT_EVENT_NAMES.has(name);
          for (const u of units)
            this.emit({ kind: "custom", name, unit: u, data }, hit ? (i) => !isLinkedCopy(i) : undefined);
          return;
        }
        case "NodeTriggerKeywordEvent": {
          const to = this.unitOf(this.val(inst, n, "receiver", ctx)) ?? inst.unit;
          this.emit({ kind: "keyword", id: num(p.keyword_event_id), unit: to });
          return;
        }
        case "NodeBuffDeviationContainment": {
          // the player's Deviant Power (修改玩家异常物收容度): the host adds it to the bar of the ultimate
          this.host.deviationPower?.(this.numVal(inst, n, "containment_val", ctx) ?? num(p.containment_val));
          return;
        }
        case "NodeAddAmmunition": {
          // type true: into the magazine; false: the ammunition in the bag (unlimited here)
          if (!p.type) return;
          const v = this.numVal(inst, n, "value", ctx) ?? num(p.value);
          if (num(p.value_type, 1) !== 1) {
            this.missing.add("NodeAddAmmunition (percent)");
            return;
          }
          // rounds for the other gun (NodeGetHoldItemAttr hand_hold_type 1: MG4 - Wrath of Hades loads
          // the secondary weapon when Fast Gunner triggers): not the magazine of the gun in hand
          const gun = n.pins.gun_id;
          const from = Array.isArray(gun) && gun.length >= 2 ? inst.def.tree?.nodes[String(num(gun[0]))] : undefined;
          if (from?.type === "NodeGetHoldItemAttr" && num(from.params.hand_hold_type) !== 0) {
            this.missing.add("NodeAddAmmunition (other gun)");
            return;
          }
          this.host.addAmmo(v, !!p.ignore_magazine_limit);
          return;
        }
        case "NodeAttackBox": {
          // the units in the box: one target, which is in it when the box is on the target (a hit
          // position, the target's position) or on the player within the box's size (the scenario's
          // distance); "process" for each unit, "hit" once with the list, "miss" without one
          const center = objOf(this.val(inst, n, "center_pos", ctx)).at;
          const box = objOf(p.box_data);
          if (boxCamp(n) !== 0) {
            this.missing.add(n.type);
            return;
          }
          const size = Math.max(num(n.args.specify_box_size), ...list(box.scale).map((x) => num(x)));
          const far = center === "self" ? this.distance("self", "enemy") : undefined;
          const inside = center === "enemy" || (far !== undefined && far <= size);
          if (!inside) {
            this.fire(inst, n, "miss", ctx);
            return;
          }
          const attacker = this.unitOf(this.val(inst, n, "specify_attacker_uid", ctx)) ?? "self";
          const hit = { hit_info: { target: "enemy", attacker }, len_hit_list: 1 };
          const pl = { ...ctx.payload, [id]: hit };
          this.fire(inst, n, "process", { ...ctx, payload: pl });
          this.fire(inst, n, "hit", { ...ctx, payload: pl });
          return;
        }
        case "NodeSaveTargetSnapshot":
          // the values of a later hit are those of its moment (NodeGetTargetSnapshot)
          return;
        case "NodeMonsterMissile": {
          // a homing missile (Cosmic Visitor's Ice Spear, the missiles of QBJ97): it arrives at the
          // target after its flight (the scenario's distance at bullet_speed, at most max_fly_time) and
          // hits it ("trigger" at the target's position); an assumption: it never misses
          const info = objOf(p.info);
          this.fire(inst, n, "init", ctx);
          if (this.unitOf(this.val(inst, n, "target_uid", ctx)) !== "enemy") return;
          const speed = num(info.bullet_speed);
          const far = this.distance("self", "enemy") ?? 0;
          const flight = Math.min(num(info.max_fly_time, 5), speed > 0 ? far / speed : 0);
          const count = Math.max(1, num(info.missile_count, 1));
          const pl = { ...ctx.payload, [id]: { trigger_pos: { at: "enemy" }, target_uid: "enemy" } };
          const at = this.host.now() + flight;
          for (let i = 0; i < count; i++) this.host.schedule(at, () => this.fire(inst, n, "trigger", { ...ctx, payload: pl }));
          return;
        }
        case "NodeSpellFieldMissile": {
          // a field that hits the units in its box every collision_check_interval s for max_fly_time s
          // (Critical Pulse: "75 % Psi Intensity every 0.5 s for 3 s"): the target is in it when the
          // field follows it or lies at it; "OnMissileHit" at each check, "OnMissileFinish" at the end
          const info = objOf(p.info);
          this.fire(inst, n, "OnMissileInit", ctx);
          const follow = this.unitOf(this.val(inst, n, "follow_target_uid", ctx));
          const at0 = objOf(this.val(inst, n, "init_pos", ctx)).at;
          if (follow !== "enemy" && at0 !== "enemy") {
            if (follow !== "self" && at0 !== "self") this.missing.add(n.type);
            return;
          }
          const every = Math.max(0.05, num(info.collision_check_interval, 0.5));
          const life = Math.max(0, num(info.max_fly_time));
          const most = num(objOf(info.collision_param).max_apply_count);
          const pl = { ...ctx.payload, [id]: { missile_hit_info: { target: "enemy", attacker: "self" } } };
          const start = this.host.now();
          let hits = 0;
          for (let t = info.collision_check_on_init === false ? every : 0; t < life - 1e-9; t += every) {
            this.host.schedule(start + t, () => {
              if (most > 0 && hits >= most) return;
              hits++;
              this.fire(inst, n, "OnMissileHit", { ...ctx, payload: pl });
            });
          }
          this.host.schedule(start + life, () => this.fire(inst, n, "OnMissileFinish", ctx));
          return;
        }
        case "NodeAttack": {
          // an own hit of the tree on the target (an explosion, a lightning, a spear: RuntimeHost.ownHit);
          // damage on the player (Dual Fury: "continuously losing HP, non-lethal") or on the object of a
          // kill does nothing: the player's HP is fixed for the fight (lib/scenario.ts)
          const target = this.val(inst, n, "target_uid", ctx);
          if (target !== "enemy") {
            if (target !== "self" && target !== HIT_OBJECT) this.missing.add(n.type);
            return;
          }
          const attack = this.numVal(inst, n, "attack_value", ctx);
          if (attack === undefined || !this.host.ownHit) {
            this.missing.add(n.type);
            return;
          }
          if (attack > 0)
            this.host.ownHit({
              attack,
              formula: num(p.formula_attack_type),
              element: num(p.element_type),
              keyword: num(p.keyword),
              keywordDamage: !!p.is_keyword_damage,
              source: inst.def.key,
            });
          return;
        }
        case "NodeBuffCreateTrap": {
          // a trap with a keyword buff (Fortress Warfare area): a proc if the host takes it
          const def = this.def(num(p.buff_id));
          if (def?.keyword && this.host.trapKeyword) {
            this.casts.set(def.id, (this.casts.get(def.id) ?? 0) + 1);
            this.host.trapKeyword(def.keyword, inst.def.key);
          } else this.missing.add(n.type);
          return;
        }
        default:
          if (!COSMETIC.has(n.type)) this.missing.add(n.type);
          return;
      }
    } finally {
      this.runDepth--;
    }
  }

  private addAttr(
    ctx: Ctx,
    inst: BuffInst,
    id: number,
    changes: AttrChange[],
    weapon: AttrRecord["weapon"],
    stacks: number,
  ) {
    const source = `${inst.def.id}:${id}`;
    const live = changes.filter((c) => (c.flat || c.pct) && !this.muted.has(`${source}|${c.attr}`));
    if (!live.length) return;
    const rec: AttrRecord = { kind: "attr", unit: inst.unit, changes: live, weapon, source, stacks };
    this.attrs[inst.unit].add(rec);
    this.version++;
    this.onAttr?.(rec, "start");
    this.record(ctx, inst, rec);
  }
}
