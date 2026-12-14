/**
 * Food and drinks with a buff (see docs/research.md, section "Food and drinks").
 *
 * Table chain:
 *   item_use_para_data[item]       -> related_func "food", buff_effect_list (buffs of the item)
 *   item_data[item]                -> name, quality, icon
 *   cuisine_common_data[item]      -> cuisine_type (1 food, 2 drink, 3 ingredient)
 *   buff/buff_data[(buff, 1)]      -> buff_params.unique_tag: "2" (buff_unique_tag: 食物-生存类效果,
 *                                     the food effect), "3" (食物-行动类效果, the drink effect);
 *                                     life_time (1800 s = 30 min for most)
 *   buff_level_data[(buff, 1)]     -> buff_name, buff_desc + desc_value
 *   logic trees                    -> effects (BuffEvaluator; the value is base × (1 + effect_rate),
 *                                     NodeGetBuffRate: 0 for a normal dish)
 *
 * Rules (dcs_extend/component/buff/CompBuffMgrBase): `_unique_check` keeps one buff per unique_tag
 * (a new one replaces the old one), so one food effect and one drink effect. For the Chef class
 * (`is_prof_food_hunter`) the check is skipped for food and drinks (cuisine_type 1 and 2, see
 * `_is_food_hunter_buff`); the class text ("Glutton") says: up to two food effects and two drink
 * effects. The same buff twice is one buff (`_get_exist_buff_index`: it is refreshed).
 */
import type { Value } from "./bindict";
import {
  type AttrEffect,
  type BuffEffect,
  BuffEvaluator,
  type EffectSetting,
  dedupeAlternatives,
  defaultSetting,
  effectValue,
} from "./buff-effects";
import type { Scenario } from "./scenario";
import type { CustomBonus } from "./builds";
import { MODEL_BUCKETS, type BucketValue, type ModelBucket } from "./mods";
import type { GameText, GetTable } from "./weapons";

type Row = Record<string, Value>;
type Table = Record<string, Row>;

const num = (v: Value | undefined, d = 0): number => (typeof v === "number" ? v : Number(v ?? d) || d);
const str = (v: Value | undefined): string => (v === null || v === undefined ? "" : String(v));

export type FoodKind = "food" | "drink";

/** unique_tag of the food and the drink effect (buff_unique_tag 2 and 3). */
export const FOOD_TAGS: Record<string, FoodKind> = { "2": "food", "3": "drink" };

/** Effects at the same time: one food and one drink; the Chef class: two of each. */
export const foodLimit = (chef: boolean): number => (chef ? 2 : 1);

/** A dish or drink with a buff (one entry per buff: other items with the same buff in `alsoIn`). */
export interface FoodItem {
  /** Item number (item_data key). */
  id: string;
  name: GameText;
  icon: string;
  quality: number;
  kind: FoodKind;
  buffId: number;
  buffName: GameText;
  text: GameText;
  descValues: string[];
  /** Seconds the buff lasts (life_time; 0 = unknown). */
  duration: number;
  /** Names of other items with the same buff (variants, other recipes). */
  alsoIn: GameText[];
  effect: BuffEffect;
}

export interface FoodData {
  items: FoodItem[];
  byId: Map<string, FoodItem>;
  /** Display name of a character attribute (char_property_data attr_chs_name). */
  attrName(attr: string): GameText;
}

/**
 * The buff's own life time is the time the food lasts: an effect that lasts as long as the buff
 * has no condition of its own (Weapon Pro: Weapon DMG +25 % for 30 min).
 */
function withoutLifeTime(list: AttrEffect[], life: number): AttrEffect[] {
  return list.map((e) => (life > 0 && e.duration === life ? { ...e, duration: 0 } : e));
}

export async function loadFood(getTable: GetTable, ev: BuffEvaluator = new BuffEvaluator(getTable)): Promise<FoodData> {
  const [use, items, cuisine, buffLevels, charProps] = (await Promise.all(
    [
      "data/item_use_para_data",
      "data/item_data",
      "data/cuisine_common_data",
      "data/buff_level_data",
      "data/char_property_data",
    ].map((n) => getTable(n).catch(() => ({}))),
  )) as Table[];

  const byBuff = new Map<number, FoodItem>();
  const pending: Promise<void>[] = [];
  const ids = Object.keys(use).sort((a, b) => Number(a) - Number(b));
  // regular dishes first (with a cuisine type), so that they name the entry
  ids.sort((a, b) => Number(!cuisine[a]) - Number(!cuisine[b]));
  for (const id of ids) {
    const u = use[id];
    if (str(u?.related_func) !== "food" || !Array.isArray(u.buff_effect_list)) continue;
    const item = items[id];
    if (!item) continue;
    for (const b of u.buff_effect_list as Value[]) {
      const buffId = num(Array.isArray(b) ? (b as Value[])[0] : b);
      if (!buffId) continue;
      const info = await ev.infoOf(buffId, 1);
      const bp = (info?.buff_params ?? {}) as Row;
      const kind = FOOD_TAGS[str(bp.unique_tag)];
      if (!kind) continue;
      const known = byBuff.get(buffId);
      if (known) {
        known.alsoIn.push(item.name ?? id);
        continue;
      }
      const r = buffLevels[`(${buffId}, 1)`];
      const life = num(bp.life_time);
      const food: FoodItem = {
        id,
        name: item.name ?? id,
        icon: str(item.icon),
        quality: num(item.quality),
        kind,
        buffId,
        buffName: r?.buff_name ?? "",
        text: r?.buff_desc ?? "",
        descValues: Array.isArray(r?.desc_value) ? (r.desc_value as Value[]).map(str) : [],
        duration: life > 0 ? life : 0,
        alsoIn: [],
        effect: { kind: "text", effects: [], unresolved: false },
      };
      byBuff.set(buffId, food);
      pending.push(
        ev.evaluate(buffId, 1).then((x) => {
          const effects = withoutLifeTime(dedupeAlternatives(x.effects), life);
          const auto = effects.some((e) => e.bucket !== "other" && e.target === "self");
          food.effect = { kind: auto ? "auto" : "text", effects, unresolved: x.unresolved };
        }),
      );
    }
  }
  await Promise.all(pending);
  const list = [...byBuff.values()].sort((a, b) => Number(a.id) - Number(b.id));
  return {
    items: list,
    byId: new Map(list.map((x) => [x.id, x])),
    attrName: (attr: string) => charProps[attr]?.attr_chs_name ?? attr,
  };
}

// ---------------------------------------------------------------- state

/** Food and drinks of a build. */
export interface FoodState {
  /** Food counts (the switch "Use food"). Off: the items stay chosen but give no bonus. */
  on: boolean;
  /** The Chef class: two food and two drink effects. */
  chef: boolean;
  /** Item numbers (FoodItem.id) in the order they were eaten (the newest last). */
  items: string[];
  /** Settings per effect key ("food:30110401:0"). Missing = default (on, all stacks, always). */
  effects: Record<string, EffectSetting>;
  /** Own bonuses per source key ("food:30110401"). */
  custom: Record<string, CustomBonus[]>;
}

export const defaultFoodState = (): FoodState => ({ on: true, chef: false, items: [], effects: {}, custom: {} });

const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

/** Restore the food state (missing in builds of older versions: none). At most 4 items, each once. */
export function restoreFoodState(raw: unknown): FoodState {
  const out = defaultFoodState();
  if (!isObject(raw)) return out;
  out.on = raw.on !== false;
  out.chef = raw.chef === true;
  if (Array.isArray(raw.items))
    out.items = [...new Set((raw.items as unknown[]).filter((x): x is string => typeof x === "string" && !!x))].slice(-4);
  if (isObject(raw.effects))
    for (const k in raw.effects) {
      const s = raw.effects[k];
      if (!isObject(s)) continue;
      out.effects[k] = {
        on: s.on !== false,
        stacks: typeof s.stacks === "number" && Number.isFinite(s.stacks) ? s.stacks : 0,
        uptime: typeof s.uptime === "number" && Number.isFinite(s.uptime) ? Math.max(0, Math.min(1, s.uptime)) : 1,
      };
    }
  if (isObject(raw.custom))
    for (const k in raw.custom) {
      const l = raw.custom[k];
      if (!Array.isArray(l)) continue;
      const list = (l as unknown[])
        .filter((c): c is Record<string, unknown> => isObject(c) && MODEL_BUCKETS.includes(c.bucket as ModelBucket))
        .map((c) => ({ bucket: c.bucket as ModelBucket, value: typeof c.value === "string" ? c.value : String(c.value ?? "0") }));
      if (list.length) out.custom[k] = list;
    }
  return out;
}

export const foodSourceKey = (id: string): string => `food:${id}`;

/**
 * The items that count: per kind the newest `foodLimit` (the game replaces the oldest effect),
 * unknown items and a second item with the same buff left out. In the order of the state.
 */
export function activeFood(state: FoodState, data: FoodData): FoodItem[] {
  const limit = foodLimit(state.chef);
  const out: FoodItem[] = [];
  const buffs = new Set<number>();
  const count: Record<FoodKind, number> = { food: 0, drink: 0 };
  for (let i = state.items.length - 1; i >= 0; i--) {
    const f = data.byId.get(state.items[i]);
    if (!f || buffs.has(f.buffId) || count[f.kind] >= limit) continue;
    buffs.add(f.buffId);
    count[f.kind]++;
    out.unshift(f);
  }
  return out;
}

/** Drop an item with its settings and own bonuses. */
export function removeFood(state: FoodState, id: string): void {
  state.items = state.items.filter((x) => x !== id);
  const prefix = foodSourceKey(id);
  for (const k of Object.keys(state.effects)) if (k.startsWith(prefix + ":")) delete state.effects[k];
  delete state.custom[prefix];
}

/**
 * Eat a dish or a drink: it is added as the newest item. "same": it (or its buff) is already
 * active (nothing changes); "replaced": the slots of its kind were full, the oldest one is removed
 * (as in the game); "added". Items that do not count any more are removed from the state.
 */
export function eatFood(state: FoodState, data: FoodData, id: string): "added" | "replaced" | "same" | "unknown" {
  const f = data.byId.get(id);
  if (!f) return "unknown";
  const active = activeFood(state, data);
  if (active.some((x) => x.buffId === f.buffId)) return "same";
  const sameKind = active.filter((x) => x.kind === f.kind);
  let result: "added" | "replaced" = "added";
  if (sameKind.length >= foodLimit(state.chef)) {
    removeFood(state, sameKind[0].id);
    result = "replaced";
  }
  // keep only what counts, then the new item
  const keep = new Set(activeFood(state, data).map((x) => x.id));
  for (const x of [...state.items]) if (!keep.has(x)) removeFood(state, x);
  state.items = [...state.items, id];
  return result;
}

/** The Chef class off: keep only what one food and one drink slot hold (the newest). */
export function setChef(state: FoodState, data: FoodData, chef: boolean): void {
  state.chef = chef;
  const keep = new Set(activeFood(state, data).map((x) => x.id));
  for (const x of [...state.items]) if (!keep.has(x) && data.byId.has(x)) removeFood(state, x);
}

// ---------------------------------------------------------------- calculation

/** An effect of an active item. */
export interface FoodEffectInstance {
  /** Key of the setting: "food:30110401:0". */
  key: string;
  itemId: string;
  effect: AttrEffect;
  setting: EffectSetting;
  /** The damage model uses it (model bucket, on the player). */
  inModel: boolean;
  /** Average value with the setting; 0 if not in the model. */
  value: number;
}

export interface FoodBonuses {
  active: FoodItem[];
  effects: FoodEffectInstance[];
  /** Bucket values of the effects (without own bonuses). */
  bonuses: BucketValue[];
}

/** Bonuses of the food of a build (switch off: none). */
export function foodBonuses(state: FoodState, data: FoodData, scenario: Scenario | null = null): FoodBonuses {
  if (state.on === false) return { active: [], effects: [], bonuses: [] };
  const active = activeFood(state, data);
  const effects: FoodEffectInstance[] = [];
  for (const f of active)
    f.effect.effects.forEach((effect, i) => {
      const key = `${foodSourceKey(f.id)}:${i}`;
      const setting = state.effects[key] ?? defaultSetting(effect);
      const inModel = effect.bucket !== "other" && effect.target === "self";
      effects.push({ key, itemId: f.id, effect, setting, inModel, value: inModel ? effectValue(effect, setting, scenario) : 0 });
    });
  const bonuses = effects.filter((x) => x.inModel).map((x) => ({ bucket: x.effect.bucket, attr: x.effect.attr, value: x.value }));
  return { active, effects, bonuses };
}

/** Kinds of effect for the filter of the list. */
export type FoodCategory = "damage" | "crit" | "status" | "defense" | "other";

const DAMAGE = new Set(["weaponDmg", "enemyDmg", "finalDmg", "vulnerability", "attackPct", "fireRate", "magazinePct"]);
const CRIT = new Set(["critRate", "critDmg", "weakspotDmg"]);
const STATUS = new Set(["statusDmg", "blazeDmg", "frostDmg", "shockDmg", "blastDmg", "psiIntensity", "psiPct"]);
const DEFENSE = /(^|_)(hp|max_hp|ignore_dam|resist|shield|sp|max_sp|treated)/;

/** Categories of an item (from its effects; an item without a known effect: "other"). */
export function foodCategories(f: FoodItem): FoodCategory[] {
  const out = new Set<FoodCategory>();
  for (const e of f.effect.effects) {
    const b = e.bucket;
    if (DAMAGE.has(b) || b.startsWith("vs.")) out.add("damage");
    else if (CRIT.has(b)) out.add("crit");
    else if (STATUS.has(b) || b.startsWith("kw.")) out.add("status");
    else if (DEFENSE.test(e.attr)) out.add("defense");
  }
  if (!out.size) out.add("other");
  return [...out];
}
