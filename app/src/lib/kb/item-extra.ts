/**
 * Extra data of one item page of the knowledge base: where a recipe item is sold or found, what a
 * dish is made of, and what a dish with a random reward gives. Read only for the item whose page is
 * shown (KbKindDef.detail), never for the list.
 *
 * Table chains:
 *   npc_store_data[offer]                -> item_no, coin_type, coin_num, limit_buy_num, tab_id
 *   npc_store_tab_data[shop]             -> tab_keys (the tabs the shop shows), transport_id
 *   world_stone_global_name_data[transport_id] -> id; world_stone_data[id].name (the place)
 *   build_forge_to_item_no_data[formula] -> the recipe item that teaches a formula
 *   forge_formula_map_data               -> ITEM_NO_TO_FORGE_NO_MAP[item] = [formula, method]
 *   forge_data[(formula, method)]        -> cost_item_list (items, or the groups of choices), cost_num_list
 *   forge_choice_material_data[row]      -> identity (group), item_id, item_num, effect_type_list
 *                                           (4008: a buff), effect_params_list (the buff ids)
 *   logic tree of that buff              -> NodeBuffIfTask / NodeBuffRandomTask / NodeEndowReward
 *   gift_input_data_client[(gift, list)] -> common_items, rare_items (the preview of a crate), gift_desc
 *   gift_drop_normal_data_client[pool]   -> item_no_lst, weight_lst, tot_weight (pool = gift × 100 + n)
 */
import type { Value } from "../bindict";
import type { GameText, GetTable } from "../weapons";

type Obj = Record<string, Value>;
type Table = Record<string, Obj>;

const num = (v: Value | undefined, d = 0): number => (typeof v === "number" ? v : Number(v ?? d) || d);
const list = (v: Value | undefined): Value[] => (Array.isArray(v) ? (v as Value[]) : []);

const table = (get: GetTable, key: string): Promise<Table> =>
  get(key).then(
    (t) => (t && typeof t === "object" ? (t as Table) : {}),
    () => ({}) as Table,
  );

/** The kinds of crate that a reward gift can be (named by the developers' note of the gift). */
export const CRATE_KINDS = ["weapon", "armor", "food", "medicine", "ammo"] as const;
export type CrateKind = (typeof CRATE_KINDS)[number];

const CRATE_WORDS: [string, CrateKind][] = [
  ["武器箱", "weapon"],
  ["防具箱", "armor"],
  ["食品箱", "food"],
  ["药品箱", "medicine"],
  ["弹药箱", "ammo"],
];

/** The crate kind named in the note of a gift ("食品箱-据点-T5"), or null. */
export function crateKindOf(note: string): CrateKind | null {
  for (const [w, k] of CRATE_WORDS) if (note.includes(w)) return k;
  return null;
}

/** Kinds of place where a gift appears (from the note of the gift). */
export type FoundKind = "foodStronghold" | "foodIsland" | "beastKing";

/**
 * The place and the tier named in the plain note of a gift ("食品箱-据点-T5": food box, stronghold, tier 5;
 * "海岛-食品箱-T3内陆": island food box; "兽王-野外挖掘-半成品-金-120%": the gold dig of the Beast King), or null
 * for a note of another kind (a variant for a scenario, an event).
 */
export function foundOf(note: string): { kind: FoundKind; tier: number | null } | null {
  let m = /^食品箱-据点-T(\d)$/.exec(note);
  if (m) return { kind: "foodStronghold", tier: Number(m[1]) };
  m = /^海岛-食品箱-T(\d)(内陆|海边)?$/.exec(note);
  if (m) return { kind: "foodIsland", tier: Number(m[1]) };
  if (/^兽王-野外挖掘-半成品-金-\d+%$/.test(note)) return { kind: "beastKing", tier: null };
  return null;
}

/** One offer of an NPC shop. */
export interface ShopOffer {
  offer: string;
  /** Name of the place (a game text), if the shop has a waystone. */
  place: GameText | null;
  shop: string;
  currency: string;
  price: number;
  limit: number;
}

/** One ingredient choice of a recipe. */
export interface RecipeChoice {
  slot: number;
  item: string;
  amount: number;
  /** The choice carries an effect of its own (a text of the game). */
  effect: GameText | null;
}

/** One place where a recipe item drops: the gift, the pool and the chance of the item in that pool. */
export interface FoundIn {
  kind: FoundKind;
  tier: number | null;
  chance: number;
  pool: string;
}

/** The chances of one tier of the counter: the stack count below `below` (null: all higher). */
export interface CrateTier {
  below: number | null;
  /** Chance of each reward gift (by gift id) in this tier, 0..1. */
  chances: Map<string, number>;
}

/** What a dish with a random reward gives. */
export interface CrateReward {
  buff: string;
  tiers: CrateTier[];
  /** Reward gift ids in order of first appearance, and the kind of each. */
  gifts: { id: string; kind: CrateKind | null }[];
  /** The gifts whose result adds one stack to the counter buff. */
  counterGifts: string[];
  counterBuff: string;
  counterMax: number | null;
  counterDecay: number | null;
  /** Possible items per gift: item, amount (the base list of the gift). */
  loot: Record<string, { item: string; amount: number }[]>;
  /** The number of lists (one per scenario) that the first gift has. */
  lists: number;
}

export interface ItemExtra {
  shops: ShopOffer[];
  /** The recipe item that teaches the formula of this item, or the item that this recipe item teaches. */
  recipeItem: string | null;
  dish: string | null;
  recipe: RecipeChoice[];
  found: FoundIn[];
  reward: CrateReward | null;
}

// ---------------------------------------------------------------- trees

interface TreeNode {
  effect_params?: { type?: string; params?: Obj };
  event_action?: Record<string, number[]>;
  in_data_pin?: Record<string, Value[]>;
}
type Tree = { node_list?: Record<string, TreeNode> };

interface Walk {
  /** The path conditions: the counter must be below `below`, or at least `atLeast`. */
  below: number | null;
  atLeast: number | null;
  /** gift id -> probability; counter gifts. */
  chances: Map<string, number>;
  counter: Set<string>;
}

/**
 * Walks a reward tree: NodeBuffIfTask on a counter stack ("stack < n"), NodeBuffRandomTask (weights
 * of `process_<k>`), NodeEndowReward (the gifts) and NodeCastBuffToTarget (the counter). Null when
 * the tree is not of that shape (no reward gift).
 */
export function rewardTree(tree: Tree | null): { tiers: CrateTier[]; counterGifts: string[]; counterBuff: string | null } | null {
  const nodes = tree?.node_list;
  if (!nodes) return null;
  const node = (id: number | string): TreeNode | undefined => nodes[String(id)];
  const entry = Object.entries(nodes).find(([, n]) => n.effect_params?.type === "NodeBuffNone");
  if (!entry) return null;
  const out: Walk[] = [];
  const counterGifts = new Set<string>();
  let counterBuff: string | null = null;

  // the gifts and the counter casts that one random branch starts
  const leaf = (ids: number[], seen: Set<number> = new Set()): { gifts: string[]; counter: boolean; buff: string | null } => {
    const r = { gifts: [] as string[], counter: false, buff: null as string | null };
    for (const id of ids) {
      if (seen.has(id)) continue;
      seen.add(id);
      const n = node(id);
      const t = n?.effect_params?.type;
      const p = n?.effect_params?.params ?? {};
      if (t === "NodeEndowReward") for (const g of list(p.gid_list)) r.gifts.push(String(g));
      else if (t === "NodeCastBuffToTarget") {
        r.counter = true;
        r.buff = String(num(p.buff_id));
      }
    }
    return r;
  };

  const walk = (id: number, w: { below: number | null; atLeast: number | null }, depth: number): void => {
    if (depth > 20) return;
    const n = node(id);
    const t = n?.effect_params?.type;
    const ev = n?.event_action ?? {};
    if (t === "NodeBuffNone") {
      for (const x of ev.none_task_out ?? []) walk(x, w, depth + 1);
    } else if (t === "NodeBuffIfTask") {
      const pin = n?.in_data_pin?.Condition;
      const cmp = Array.isArray(pin) ? node(num(pin[0] as Value)) : undefined;
      const p = cmp?.effect_params?.params ?? {};
      const d2 = cmp?.in_data_pin?.data2;
      const limit = Array.isArray(d2) ? num(node(num(d2[0] as Value))?.effect_params?.params?.value, NaN) : NaN;
      // operation 3: LESS (OpType of the game scripts)
      if (cmp?.effect_params?.type !== "NodeCompareInt" || num(p.operation) !== 3 || Number.isNaN(limit)) return;
      for (const x of ev.True ?? []) walk(x, { ...w, below: w.below === null ? limit : Math.min(w.below, limit) }, depth + 1);
      for (const x of ev.False ?? []) walk(x, { ...w, atLeast: w.atLeast === null ? limit : Math.max(w.atLeast, limit) }, depth + 1);
    } else if (t === "NodeBuffRandomTask") {
      const dict = (n?.effect_params?.params?.probability_dict ?? {}) as Record<string, number>;
      const sum = Object.values(dict).reduce((a, b) => a + num(b as Value), 0);
      const cur: Walk = { ...w, chances: new Map(), counter: new Set() };
      if (sum > 0)
        for (const [k, weight] of Object.entries(dict)) {
          const r = leaf(ev[`process_${k}`] ?? []);
          for (const g of r.gifts) {
            cur.chances.set(g, (cur.chances.get(g) ?? 0) + num(weight as Value) / sum);
            if (r.counter) counterGifts.add(g);
          }
          if (r.buff) counterBuff = r.buff;
        }
      out.push(cur);
    }
  };
  walk(Number(entry[0]), { below: null, atLeast: null }, 0);
  if (!out.length) return null;
  // the tiers in the order of their limit (the lowest first, "everything higher" last)
  const tiers = out
    .map((o) => ({ below: o.below, chances: o.chances }))
    .sort((a, b) => (a.below ?? Infinity) - (b.below ?? Infinity));
  return { tiers, counterGifts: [...counterGifts], counterBuff };
}

// ---------------------------------------------------------------- loader

/** Looks up a value of a table built once per data source (a GetTable function, one per data state). */
function once<T>(cache: WeakMap<GetTable, Promise<T>>, get: GetTable, make: () => Promise<T>): Promise<T> {
  let p = cache.get(get);
  if (!p) cache.set(get, (p = make()));
  return p;
}

interface ShopIndex {
  /** The offers of an item: [offer id, offer]. */
  offers: Map<string, [string, Obj][]>;
  /** The shops that show a tab: tab id -> [shop id, shop]. */
  shopsOfTab: Map<number, [string, Obj][]>;
  names: Table;
  stones: Table;
}
const shopIndexes = new WeakMap<GetTable, Promise<ShopIndex>>();

/** The shop tables indexed once per data source: a list of thousands of items asks for each item. */
const shopIndex = (get: GetTable): Promise<ShopIndex> =>
  once(shopIndexes, get, async () => {
    const [offers, tabs, names, stones] = await Promise.all([
      table(get, "data/npc_store_data"),
      table(get, "data/npc_store_tab_data"),
      table(get, "data/world_stone_global_name_data"),
      table(get, "data/world_stone_data"),
    ]);
    const byItem = new Map<string, [string, Obj][]>();
    for (const [offer, o] of Object.entries(offers)) {
      const k = String(o.item_no);
      const a = byItem.get(k);
      if (a) a.push([offer, o]);
      else byItem.set(k, [[offer, o]]);
    }
    const shopsOfTab = new Map<number, [string, Obj][]>();
    for (const [shop, s] of Object.entries(tabs))
      for (const t of new Set(list(s.tab_keys).map(Number))) {
        const a = shopsOfTab.get(t);
        if (a) a.push([shop, s]);
        else shopsOfTab.set(t, [[shop, s]]);
      }
    return { offers: byItem, shopsOfTab, names, stones };
  });

async function shopsOf(get: GetTable, id: string): Promise<ShopOffer[]> {
  const ix = await shopIndex(get);
  const mine = ix.offers.get(id);
  if (!mine) return [];
  const out: ShopOffer[] = [];
  for (const [offer, o] of mine) {
    const shops = ix.shopsOfTab.get(num(o.tab_id)) ?? [];
    for (const [shop, s] of shops.length ? shops : [["", {} as Obj] as [string, Obj]]) {
      const stone = ix.stones[String(ix.names[String(s.transport_id ?? "")]?.id ?? "")];
      out.push({
        offer,
        place: stone?.name ?? null,
        shop,
        currency: String(o.coin_type),
        price: num(o.coin_num),
        limit: num(o.limit_buy_num),
      });
    }
  }
  return out.sort((a, b) => Number(a.shop || 1e9) - Number(b.shop || 1e9) || Number(a.offer) - Number(b.offer));
}

/** Gift ids and notes: gift id -> the notes of its lists (one per scenario). */
interface GiftIndex {
  notes: Map<string, string[]>;
  /** gift id -> the keys of its lists in gift_input_data_client, in table order. */
  keys: Map<string, string[]>;
}
const giftIndexes = new WeakMap<GetTable, Promise<GiftIndex>>();

/** The gifts indexed once per data source. */
const giftIndex = (get: GetTable): Promise<GiftIndex> =>
  once(giftIndexes, get, async () => {
    const inp = await table(get, "client/gift_input_data_client");
    const notes = new Map<string, string[]>();
    const keys = new Map<string, string[]>();
    for (const [k, v] of Object.entries(inp)) {
      const g = k.replace(/[()\s]/g, "").split(",")[0];
      const a = notes.get(g) ?? [];
      const note = String(v.gift_desc ?? "");
      if (!a.includes(note)) a.push(note);
      notes.set(g, a);
      const ks = keys.get(g);
      if (ks) ks.push(k);
      else keys.set(g, [k]);
    }
    return { notes, keys };
  });

const giftNotes = async (get: GetTable): Promise<Map<string, string[]>> => (await giftIndex(get)).notes;

const poolIndexes = new WeakMap<GetTable, Promise<Map<string, [string, Obj][]>>>();

/** The drop pools of each item: item id -> [pool id, pool], in table order. */
const poolsOfItem = (get: GetTable): Promise<Map<string, [string, Obj][]>> =>
  once(poolIndexes, get, async () => {
    const out = new Map<string, [string, Obj][]>();
    for (const [pool, p] of Object.entries(await table(get, "client/gift_drop_normal_data_client")))
      for (const item of new Set(list(p.item_no_lst).map(String))) {
        const a = out.get(item);
        if (a) a.push([pool, p]);
        else out.set(item, [[pool, p]]);
      }
    return out;
  });

async function foundOfItem(get: GetTable, id: string): Promise<FoundIn[]> {
  const hits = (await poolsOfItem(get)).get(id) ?? [];
  if (!hits.length) return [];
  const notes = await giftNotes(get);
  const out: FoundIn[] = [];
  const seen = new Set<string>();
  for (const [pool, p] of hits) {
    const items = list(p.item_no_lst).map(String);
    const weights = list(p.weight_lst).map((x) => num(x));
    const total = num(p.tot_weight) || weights.reduce((a, b) => a + b, 0);
    const chance = total > 0 ? weights[items.indexOf(id)] / total : 0;
    for (const note of notes.get(String(Math.floor(Number(pool) / 100))) ?? []) {
      const f = foundOf(note);
      if (!f) continue;
      const key = `${f.kind}/${f.tier}/${chance}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ ...f, chance, pool });
    }
  }
  const order: FoundKind[] = ["foodStronghold", "foodIsland", "beastKing"];
  return out.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || (a.tier ?? 0) - (b.tier ?? 0) || a.pool.localeCompare(b.pool));
}

/** The reward of the dish that a formula makes, from the choice that carries a random reward buff. */
async function rewardOf(get: GetTable, buffs: string[]): Promise<CrateReward | null> {
  for (const buff of buffs) {
    const tree = (await get(`tree/buff_${buff}_1`).catch(() => null)) as Tree | null;
    const r = rewardTree(tree);
    if (!r) continue;
    const { notes, keys: giftKeys } = await giftIndex(get);
    const inp = await table(get, "client/gift_input_data_client");
    const gifts: { id: string; kind: CrateKind | null }[] = [];
    const loot: Record<string, { item: string; amount: number }[]> = {};
    for (const t of r.tiers)
      for (const g of t.chances.keys()) {
        if (gifts.some((x) => x.id === g)) continue;
        gifts.push({ id: g, kind: crateKindOf((notes.get(g) ?? [])[0] ?? "") });
        const keys = giftKeys.get(g) ?? [];
        const base = keys.find((k) => k.endsWith(", 2000)")) ?? keys.find((k) => k.endsWith(", 0)")) ?? keys[0];
        const seen = new Set<string>();
        loot[g] = [];
        for (const row of [...list(inp[base]?.common_items), ...list(inp[base]?.rare_items)]) {
          const [item, amount] = list(row as Value).map((x) => num(x));
          const key = `${item}/${amount}`;
          if (!item || seen.has(key)) continue;
          seen.add(key);
          loot[g].push({ item: String(item), amount });
        }
      }
    const counter = r.counterBuff ?? "";
    const level = (await table(get, "buff/buff_data"))[`(${counter}, 1)`];
    const counterTree = counter ? ((await get(`tree/buff_${counter}_1`).catch(() => null)) as Tree | null) : null;
    const loop = Object.values(counterTree?.node_list ?? {}).find((n) => n.effect_params?.type === "NodeBuffLoopTask");
    const decay = num(loop?.effect_params?.params?.loop_time, 0);
    const lists = (giftKeys.get(gifts[0]?.id ?? "") ?? []).length;
    return {
      buff,
      tiers: r.tiers,
      gifts,
      counterGifts: r.counterGifts,
      counterBuff: counter,
      counterMax: level ? num((level.buff_params as Obj | undefined)?.buff_max_stack, 0) || null : null,
      counterDecay: decay > 0 ? decay : null,
      loot,
      lists,
    };
  }
  return null;
}

interface RecipeIndex {
  build: Table;
  formulaMap: Table;
  forge: Table;
  /** The first formula that a recipe item teaches: item id -> formula. */
  taught: Map<string, string>;
  /** The choices of each ingredient slot (identity): identity -> rows with an item. */
  choicesOf: Map<number, Obj[]>;
}
const recipeIndexes = new WeakMap<GetTable, Promise<RecipeIndex>>();

const recipeIndex = (get: GetTable): Promise<RecipeIndex> =>
  once(recipeIndexes, get, async () => {
    const [build, formulaMap, forge, choices] = await Promise.all([
      table(get, "data/build_forge_to_item_no_data"),
      table(get, "client/forge_formula_map_data"),
      table(get, "data/forge_data"),
      table(get, "data/forge_choice_material_data"),
    ]);
    const taught = new Map<string, string>();
    for (const f of Object.keys(build)) if (!taught.has(String(build[f]))) taught.set(String(build[f]), f);
    const choicesOf = new Map<number, Obj[]>();
    for (const o of Object.values(choices)) {
      if (o.item_id === undefined) continue;
      const k = num(o.identity);
      const a = choicesOf.get(k);
      if (a) a.push(o);
      else choicesOf.set(k, [o]);
    }
    return { build, formulaMap, forge, taught, choicesOf };
  });

/** All extra data of an item; null when it has none of it. */
export async function loadItemExtra(get: GetTable, id: string): Promise<ItemExtra | null> {
  const [shops, { build, formulaMap, forge, taught: taughtOf, choicesOf }] = await Promise.all([shopsOf(get, id), recipeIndex(get)]);
  const map = (formulaMap.ITEM_NO_TO_FORGE_NO_MAP ?? {}) as unknown as Record<string, Value>;
  // the formula that this item teaches (a recipe item), or the formula that makes it
  const taught = taughtOf.get(id) ?? null;
  const made = map[id];
  const formula = taught ?? (Array.isArray(made) ? String(made[0]) : made !== undefined ? String(made) : null);
  const row = formula
    ? Array.isArray(made) && !taught
      ? (forge[`(${made[0]}, ${made[1]})`] ?? forge[formula])
      : forge[formula]
    : undefined;
  const dish = taught && row ? String(row.item_no) : null;
  const recipeItem = !taught && formula && build[formula] !== undefined ? String(build[formula]) : null;

  const recipe: RecipeChoice[] = [];
  const buffs: string[] = [];
  if (row && !taught) {
    const cost = list(row.cost_item_list).map(Number);
    cost.forEach((c, i) => {
      const options = choicesOf.get(c) ?? [];
      if (!options.length) {
        recipe.push({ slot: i + 1, item: String(c), amount: num(list(row.cost_num_list)[i], 1), effect: null });
        return;
      }
      for (const o of options) {
        const types = list(o.effect_type_list).map(Number);
        const params = list(o.effect_params_list);
        types.forEach((ty, j) => {
          if (ty === 4008) for (const b of list(params[j])) buffs.push(String(b));
        });
        recipe.push({ slot: i + 1, item: String(o.item_id), amount: num(o.item_num, 1), effect: (o.effect_desc as GameText) ?? null });
      }
    });
  }
  const found = taught ? await foundOfItem(get, id) : [];
  const reward = buffs.length ? await rewardOf(get, buffs) : null;
  if (!shops.length && !recipe.length && !found.length && !reward && !dish) return null;
  return { shops, recipeItem, dish, recipe, found, reward };
}
