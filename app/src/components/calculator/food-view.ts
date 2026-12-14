/**
 * Food and drinks in the calculator: the list with texts and filters, the view of the active
 * items with their effects, and the bonuses that go into the damage model. The data and the
 * rules are in lib/food.ts, the state in lib/builds.ts (`food`).
 * No Qwik code here, so the logic can be tested.
 */
import type { Scenario } from "../../lib/scenario";
import { gameText, type Translate } from "../../lib/data";
import {
  foodBonuses,
  foodCategories,
  foodLimit,
  foodSourceKey,
  type FoodCategory,
  type FoodData,
  type FoodEffectInstance,
  type FoodKind,
  type FoodState,
} from "../../lib/food";
import type { KeywordData } from "../../lib/keywords";
import { sumBuckets, type BucketValue } from "../../lib/mods";
import { richPlain } from "../../lib/rich-text";
import { customValue } from "./mod-view";
import {
  richLookup,
  richView,
  type RichLookup,
  type RichView,
} from "./rich-view";

/** An item of the list. */
export interface FoodListItem {
  id: string;
  name: string;
  /** Name of the buff ("Weapon Pro"). */
  buffName: string;
  kind: FoodKind;
  quality: number;
  icons: string[];
  /** The text without markup. */
  text: string;
  rich: RichView;
  effectKind: "auto" | "text";
  categories: FoodCategory[];
  /** Seconds the buff lasts (0 = unknown). */
  duration: number;
  /** Other items with the same buff. */
  alsoIn: string[];
  search: string;
}

export interface FoodContext {
  data: FoodData;
  tr: Translate | null;
  rich: RichLookup;
  items: FoodListItem[];
  byId: Map<string, FoodListItem>;
}

export function foodContext(
  data: FoodData,
  tr: Translate | null,
  keywords: KeywordData | null = null,
): FoodContext {
  const rich = richLookup(keywords, tr);
  const items = data.items.map((f): FoodListItem => {
    const name = gameText(f.name, tr);
    const buffName = gameText(f.buffName, tr);
    const view = richView(rich, f.text, f.descValues, tr);
    const text = richPlain(view.paragraphs).replace(/\s+/g, " ");
    const alsoIn = [
      ...new Set(
        f.alsoIn.map((x) => gameText(x, tr)).filter((x) => x && x !== name),
      ),
    ];
    return {
      id: f.id,
      name,
      buffName,
      kind: f.kind,
      quality: f.quality,
      icons: f.icon ? [f.icon] : [],
      text,
      rich: view,
      effectKind: f.effect.kind,
      categories: foodCategories(f),
      duration: f.duration,
      alsoIn,
      search: `${name} ${buffName} ${text} ${alsoIn.join(" ")}`.toLowerCase(),
    };
  });
  // calculated first, then by name
  items.sort(
    (a, b) =>
      Number(a.effectKind !== "auto") - Number(b.effectKind !== "auto") ||
      a.name.localeCompare(b.name),
  );
  return { data, tr, rich, items, byId: new Map(items.map((x) => [x.id, x])) };
}

export interface FoodEffectView extends FoodEffectInstance {
  attrName: string;
}

/** An active item with its effects. */
export interface FoodSlotView {
  id: string;
  buffId: number;
  name: string;
  buffName: string;
  kind: FoodKind;
  quality: number;
  icons: string[];
  rich: RichView;
  effectKind: "auto" | "text";
  duration: number;
  effects: FoodEffectView[];
  /** Key of the source ("food:30110401"): settings and own bonuses. */
  source: string;
}

export interface FoodView {
  /** The active items: food first, then drinks, each in the order they were eaten. */
  slots: FoodSlotView[];
  /** Slots per kind (1, the Chef class 2). */
  limit: number;
  /** Bucket values of the effects (without own bonuses). */
  bonuses: BucketValue[];
}

export function foodView(
  ctx: FoodContext,
  state: FoodState,
  scenario: Scenario | null = null,
): FoodView {
  const calc = foodBonuses({ ...state, on: true }, ctx.data, scenario);
  const slots = calc.active.map((f): FoodSlotView => {
    const item = ctx.byId.get(f.id);
    return {
      id: f.id,
      buffId: f.buffId,
      name: item?.name ?? gameText(f.name, ctx.tr),
      buffName: item?.buffName ?? "",
      kind: f.kind,
      quality: f.quality,
      icons: item?.icons ?? [],
      rich: item?.rich ?? richView(ctx.rich, f.text, f.descValues, ctx.tr),
      effectKind: f.effect.kind,
      duration: f.duration,
      effects: calc.effects
        .filter((e) => e.itemId === f.id)
        .map((e) => ({
          ...e,
          setting: { ...e.setting },
          attrName: gameText(ctx.data.attrName(e.effect.attr), ctx.tr),
        })),
      source: foodSourceKey(f.id),
    };
  });
  slots.sort((a, b) => Number(a.kind === "drink") - Number(b.kind === "drink"));
  return { slots, limit: foodLimit(state.chef), bonuses: calc.bonuses };
}

/** Result of the food for the damage calculation. */
export interface FoodResult {
  /** Bucket values (fractions) of all effects, the own bonuses included. */
  bonuses: BucketValue[];
  totals: ReturnType<typeof sumBuckets>;
}

export const emptyFoodResult = (): FoodResult => ({
  bonuses: [],
  totals: sumBuckets([]),
});

/** Whether the food of a build counts (the switch of the panel; older builds: on). */
export const foodOn = (state: FoodState | undefined): boolean =>
  state?.on !== false;

export function foodResult(view: FoodView, state: FoodState): FoodResult {
  if (!foodOn(state)) return emptyFoodResult();
  const bonuses = [...view.bonuses];
  const active = new Set(view.slots.map((s) => s.source));
  for (const key in state.custom) {
    if (!active.has(key)) continue;
    for (const c of state.custom[key])
      bonuses.push({ bucket: c.bucket, attr: "custom", value: customValue(c) });
  }
  return { bonuses, totals: sumBuckets(bonuses) };
}

/** The food for the calculation: view and result. Off: no item and no bonus. */
export function computeFood(
  ctx: FoodContext,
  state: FoodState | undefined,
  scenario: Scenario | null = null,
): { view: FoodView; result: FoodResult } {
  if (!state || !foodOn(state))
    return {
      view: { slots: [], limit: foodLimit(!!state?.chef), bonuses: [] },
      result: emptyFoodResult(),
    };
  const view = foodView(ctx, state, scenario);
  return { view, result: foodResult(view, state) };
}

/** Names of the active items (for the comparison). */
export const foodNames = (view: FoodView): string[] =>
  view.slots.map((s) => s.name);
