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
import { bucketOf, type Bucket } from "./mods";
import type { GetTable } from "./weapons";

type Obj = Record<string, Value>;

export interface Condition {
  /** Short id, e.g. "hit", "kill", "magazine", "hp", "nearby", "state" (see conditionId). */
  id: string;
  /** Extra number, e.g. the range in m for "nearby". */
  value?: number;
}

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
}

export type BuffEffect =
  | { kind: "auto"; effects: AttrEffect[]; unresolved: boolean }
  | { kind: "text"; effects: AttrEffect[]; unresolved: boolean };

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

/** Condition id of a checker type (trigger_checker[].type, condition[].type). */
function checkerCondition(c: Obj, selfBuff: number): Condition | null {
  const type = String(c.type ?? "");
  const p = (c.params ?? {}) as Obj;
  switch (type) {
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
    case "attr_value_checker":
      return { id: [p.attr_name, p.attribute, p.attr, p.attribute_l].includes("hp") ? "hp" : "attribute" };
    case "fight_status_checker":
      return { id: "combat" };
    case "enter_state_checker":
    case "state_checker":
    case "buff_tag_type_checker":
      return { id: "state" };
    case "buff_checker":
    case "change_buff_checker":
    case "buff_stack_checker":
      // a buff that watches its own stacks: bookkeeping, no condition
      return num(p.buff_id) === selfBuff || type === "buff_stack_checker" ? null : { id: "buff" };
    case "target_buff_tag_checker":
      return { id: "targetStatus" };
    case "keyword_event_checker":
      return { id: "keyword" };
    case "bb_data_checker":
      return { id: "counter" };
    case "use_item_check":
      return { id: "item" };
    case "field_value_checker":
      return { id: "shield" };
    case "attacker_hit_angle_checker":
      return { id: "behind" };
    default:
      return { id: type || "other" };
  }
}

/** Condition of an event or flow node, null for neutral nodes. */
function nodeCondition(type: string, p: Obj, selfBuff: number): Condition[] | null {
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
    case "NodeKeywordEvent":
      return [{ id: "keyword" }];
    case "NodeAttrChangeTask":
    case "NodeAttrChangeTaskPro":
      return [{ id: p.attr_name === "hp" ? "hp" : "attribute" }];
    case "NodeGetAoiEntity":
      return [{ id: "nearby", value: num(p.aoi_range) }];
    case "NodeChecker":
    case "NodeBuffCheckerTask": {
      const list = [
        ...((p.trigger_checker as Obj[] | undefined) ?? []),
        ...((p.condition as Obj[] | undefined) ?? []),
      ];
      return list.map((c) => checkerCondition(c, selfBuff)).filter((c): c is Condition => !!c);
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

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** Evaluates buffs with one table source; caches trees and results. */
export class BuffEvaluator {
  private buffData: Promise<Record<string, Obj>>;
  private levelData: Promise<Record<string, Obj>>;
  private trees = new Map<string, Promise<Obj | null>>();
  private results = new Map<string, Promise<BuffEffect>>();

  constructor(private getTable: GetTable) {
    this.buffData = getTable("buff/buff_data").then(
      (t) => t as Record<string, Obj>,
      async () => {
        // older caches: the shards buff_data_0 … buff_data_6
        const out: Record<string, Obj> = {};
        for (let i = 0; i < 16; i++) {
          const t = (await getTable(`buff/buff_data_${i}`).catch(() => null)) as Record<string, Obj> | null;
          if (!t) break;
          Object.assign(out, t);
        }
        return out;
      },
    );
    this.levelData = getTable("data/buff_level_data").then(
      (t) => t as Record<string, Obj>,
      () => ({}),
    );
  }

  private rawTree(name: string): Promise<Obj | null> {
    let t = this.trees.get(name);
    if (!t) {
      t = this.getTable("tree/" + name).then(
        (v) => (v && typeof v === "object" ? (v as Obj) : null),
        () => null,
      );
      this.trees.set(name, t);
    }
    return t;
  }

  /** Buff record (life time, stacks, tree names) and the tree of a buff level. */
  private async resolve(buffId: number, level: number): Promise<{ info: Obj | null; tree: Tree | null }> {
    const bd = await this.buffData;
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
    const levels = await this.levelData;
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
    const key = `${buffId}/${level}`;
    let r = this.results.get(key);
    if (!r) {
      r = this.collect(buffId, level, [], "self", 0, new Set()).then(({ effects, unresolved }) => {
        const merged = mergeEffects(effects);
        const auto = merged.some((e) => e.bucket !== "other" && e.target === "self");
        return { kind: auto ? "auto" : "text", effects: merged, unresolved };
      });
      this.results.set(key, r);
    }
    return r;
  }

  private async collect(
    buffId: number,
    level: number,
    parentConds: Condition[],
    target: "self" | "enemy",
    depth: number,
    seen: Set<number>,
  ): Promise<{ effects: AttrEffect[]; unresolved: boolean }> {
    const effects: AttrEffect[] = [];
    let unresolved = false;
    if (depth > 3 || seen.has(buffId)) return { effects, unresolved };
    seen = new Set(seen).add(buffId);
    const { info, tree } = await this.resolve(buffId, level);
    if (!tree) return { effects, unresolved: true };
    const levels = await this.levelData;
    const bp = (info?.buff_params ?? {}) as Obj;
    const life = num(bp.life_time, -1);
    const duration = life > 0 ? life : 0;
    const buffStacks = num(bp.buff_max_stack, -1);
    // independent copies of the buff (each with its own duration), e.g. "stacks up to 3 times"
    const copies = num(bp.multi_buff_limit, 1);

    const data = (id: number): number | undefined => {
      const n = tree.nodes[String(id)];
      const type = n?.effect_params?.type ?? "";
      const p = n?.effect_params?.params ?? {};
      if (type === "NodeConstFloat" || type === "NodeConstInt") return num(p.value);
      if (type === "NodeIntToFloat" || type === "NodeCast") return input(n, type === "NodeCast" ? "value" : "data");
      return undefined;
    };
    const input = (n: TreeNode | undefined, pin: string): number | undefined => {
      const link = n?.in_data_pin?.[pin];
      if (Array.isArray(link) && link.length) return data(num(link[0]));
      const arg = n?.in_data_args?.[pin];
      return typeof arg === "number" ? arg : undefined;
    };
    /** Target of a cast: the holder (self) or someone from an event (enemy unless it is us). */
    const castTarget = (n: TreeNode): "self" | "enemy" => {
      const link = n.in_data_pin?.target_uid;
      if (!Array.isArray(link) || !link.length) return target;
      const src = tree.nodes[String(link[0])]?.effect_params?.type ?? "";
      const field = String(link[link.length - 1]);
      if (src === "NodeGetHolderUid" || src === "NodeGetCasterID" || src === "NodeGetHolderTurretUid") return target;
      const victimEvent = src === "NodeBeHitEvent" || src === "NodeBeKilledEvent";
      const isSelf = victimEvent ? field === "target" : field === "attacker" || field === "caster_uid";
      return isSelf ? target : "enemy";
    };

    const push = (attr: string, value: number, extra: number, maxLevel: number, conds: Condition[], stacked: boolean) => {
      let perStack = stacked || (maxLevel > 1 && extra) ? extra : 0;
      let maxStacks = perStack ? Math.max(1, maxLevel) : 0;
      // the buff's own stack limit caps the level (e.g. max_level 5, buff_max_stack 3)
      if (perStack && buffStacks > 1) maxStacks = maxLevel > 0 ? Math.min(maxLevel, buffStacks) : buffStacks;
      let fixed = perStack ? value : value + extra * Math.max(0, Math.min(1, maxLevel));
      if (!fixed && !perStack) return;
      if (!perStack && copies > 1 && depth > 0 && duration > 0) {
        perStack = fixed;
        maxStacks = copies;
        fixed = 0;
      }
      const extraCond = targetCondition(attr);
      effects.push({
        attr,
        bucket: bucketOf(attr),
        value: fixed,
        perStack,
        maxStacks,
        duration,
        conditions: extraCond ? dedupe([...conds, extraCond]) : conds,
        target,
      });
    };

    const visited = new Set<string>();
    const casts: Promise<void>[] = [];
    const walk = (id: number, conds: Condition[]) => {
      const key = String(id);
      if (visited.has(key)) return;
      visited.add(key);
      const n = tree.nodes[key];
      if (!n) return;
      const type = n.effect_params?.type ?? "";
      const p = n.effect_params?.params ?? {};
      const own = nodeCondition(type, p, buffId);
      const here = own ? dedupe([...conds, ...own]) : conds;

      switch (type) {
        case "NodeChangeAttr": {
          const stacked = !!n.in_data_pin?.extra_level;
          for (const c of (p.change_attr as Obj[] | undefined) ?? []) {
            push(String(c.attribute), num(c.value), num(c.extra_value), num(p.max_level), here, stacked);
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
            );
          }
          break;
        }
        case "NodeChangeAttrInputValue": {
          const v = input(n, "value");
          if (v === undefined) unresolved = true;
          else push(String(p.attribute), v, 0, 0, here, false);
          break;
        }
        case "NodeRelateAttrChange": {
          // grows with another attribute (e.g. lower HP), up to tar_value_restriction
          const src = String(p.src_attr ?? "");
          const max = num(p.tar_value_restriction);
          push(String(p.tar_attr), max, 0, 0, dedupe([...here, { id: src === "hp" ? "hpLow" : "scaling" }]), false);
          break;
        }
        case "NodeDistanceDamage": {
          // changes with the distance: value + increase per interval m between distance and max_distance
          const steps =
            num(p.interval) > 0 ? (num(p.max_distance) - num(p.distance)) / num(p.interval) : 0;
          const v = num(p.value) + num(p.increase) * Math.max(0, steps);
          push(String(p.attribute), v, 0, 0, dedupe([...here, { id: "distance", value: num(p.max_distance) }]), false);
          break;
        }
        case "NodeCastBuffToTarget": {
          const sub = num(p.buff_id);
          // the sub-buff runs at the level of this buff if it has data for it (mapping_buff,
          // or per-level values like Quick Toss), otherwise at the given buff_lv
          const given = num(p.buff_lv, 1) || 1;
          const lv = p.mapping_buff || levels[`(${sub}, ${level})`] ? level : given;
          const t = castTarget(n);
          casts.push(
            this.collect(sub, lv, here, t, depth + 1, seen).then(async (r) => {
              // a mapped level without data: fall back to the given level
              if (!r.effects.length && r.unresolved && lv !== given) {
                r = await this.collect(sub, given, here, t, depth + 1, seen);
              }
              effects.push(...r.effects);
              if (r.unresolved) unresolved = true;
            }),
          );
          break;
        }
      }
      for (const out in n.event_action ?? {}) {
        for (const next of n.event_action![out] ?? []) walk(next, here);
      }
    };

    walk(tree.entry, parentConds);
    await Promise.all(casts);
    return { effects, unresolved };
  }
}

/** Attributes that only count against targets with a status (e.g. debuff_type_crit_rate_add_rate_mark). */
function targetCondition(attr: string): Condition | null {
  return /^debuff_type_/.test(attr) ? { id: "targetStatus" } : null;
}

function dedupe(conds: Condition[]): Condition[] {
  const seen = new Set<string>();
  return conds.filter((c) => {
    const k = c.id + "/" + (c.value ?? "");
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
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
  return { on: true, stacks: e.maxStacks, uptime: 1 };
}

/** Average value of an effect with its setting. */
export function effectValue(e: AttrEffect, s: EffectSetting): number {
  if (!s.on) return 0;
  const stacks = Math.max(0, Math.min(e.maxStacks, Math.round(s.stacks)));
  const uptime = Math.max(0, Math.min(1, s.uptime));
  return (e.value + e.perStack * stacks) * uptime;
}

/** Effects that the calculator can use: model bucket and on the player. */
export function modelEffects(effect: BuffEffect): AttrEffect[] {
  return effect.effects.filter((e) => e.bucket !== "other" && e.target === "self");
}

/** Minimal shape of a mod entry (see mods.ts EntryLevel). */
interface EntryLike {
  level: number;
  buffId: number;
  attrs: { attr: string; bucket: Bucket; value: number; percentOfBase: boolean }[];
}

/** Effects of a mod entry: its direct attributes (static) or its buff. */
export function entryEffect(ev: BuffEvaluator, entry: EntryLike): Promise<BuffEffect> {
  if (entry.attrs.length) {
    const effects: AttrEffect[] = entry.attrs.map((a) => ({
      attr: a.attr,
      // "percent of the base value" (e.g. magazine +12 %) is not a damage bucket
      bucket: a.percentOfBase ? "other" : a.bucket,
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
