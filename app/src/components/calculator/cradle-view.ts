/**
 * Cradle overrides in the calculator: view models with the game texts and evaluated effects,
 * and the bonuses that go into the damage model. The cradle state is in lib/builds.ts.
 * No Qwik code here, so the logic can be tested.
 */
import type { CradleState } from "../../lib/builds";
import {
  type CradleData,
  type CradleEffectInstance,
  cradleBonuses,
  cradleSourceKey,
} from "../../lib/cradle";
import { gameText, type Translate } from "../../lib/data";
import type { KeywordData } from "../../lib/keywords";
import { richPlain } from "../../lib/rich-text";
import { type BucketValue, sumBuckets } from "../../lib/mods";
import { customValue } from "./mod-view";
import {
  richLookup,
  richView,
  type RichLookup,
  type RichView,
} from "./rich-view";

export {
  defaultCradleState,
  restoreCradleState,
  type CradleState,
} from "../../lib/builds";

/** An override in the picker. */
export interface CradleItem {
  id: string;
  name: string;
  /** "ordinary", "season" or "core" (cradle_override_style_data.override_type). */
  styleType: string;
  /** Label of the game ("Season", a faction), may be empty. */
  styleLabel: string;
  icons: string[];
  /** The text without markup (for the list and the search). */
  text: string;
  kind: "auto" | "text";
  search: string;
}

/** Everything the panel needs from the game data (not serializable). */
export interface CradleContext {
  data: CradleData;
  tr: Translate | null;
  items: CradleItem[];
  rich: RichLookup;
}

export function cradleContext(
  data: CradleData,
  tr: Translate | null,
  keywords: KeywordData | null = null,
): CradleContext {
  const rich = richLookup(keywords, tr);
  const items: CradleItem[] = data.overrides.map((o) => {
    const name = gameText(o.name, tr);
    const text = richPlain(
      richView(rich, o.text, o.descValues, tr).paragraphs,
    ).replace(/\s+/g, " ");
    return {
      id: o.id,
      name,
      styleType: o.styleType,
      styleLabel: gameText(o.styleLabel, tr),
      icons: o.icons,
      text,
      kind: o.effect.kind,
      search: `${name} ${text}`.toLowerCase(),
    };
  });
  items.sort(
    (a, b) => a.name.localeCompare(b.name) || Number(a.id) - Number(b.id),
  );
  return { data, tr, items, rich };
}

/** An effect of an override for display, with the name of the attribute. */
export interface CradleEffectView extends CradleEffectInstance {
  attrName: string;
}

export interface CradleSlotView {
  /** Slot index 0..7. */
  index: number;
  id: string;
  /** Buff of the override (for the simulation). */
  buffId: number;
  name: string;
  styleType: string;
  styleLabel: string;
  icons: string[];
  rich: RichView;
  kind: "auto" | "text";
  /** Instances of the effects (empty for a second override with the same buff). */
  effects: CradleEffectView[];
  /** Key of the source ("cradle:5014"): settings and own bonuses. */
  source: string;
  /** The same override or buff is in an earlier slot: this one does not count. */
  duplicate: boolean;
}

export interface CradleView {
  slots: (CradleSlotView | null)[];
  /** Bucket values of the effects (without own bonuses). */
  bonuses: BucketValue[];
}

/** View model of the cradle. `weaponType`: weapon_type of the build's weapon (0 = none). */
export function cradleView(
  ctx: CradleContext,
  state: CradleState,
  weaponType = 0,
): CradleView {
  const calc = cradleBonuses(state.slots, ctx.data, state.effects, weaponType);
  const slots = state.slots.map((id, index): CradleSlotView | null => {
    const o = id ? ctx.data.byId.get(id) : undefined;
    if (!o) return null;
    // the first slot with this override counts
    const first = state.slots.findIndex((x) => x === id) === index;
    const counts = first && calc.active.includes(o.id);
    return {
      index,
      id: o.id,
      buffId: o.buffId,
      name: gameText(o.name, ctx.tr),
      styleType: o.styleType,
      styleLabel: gameText(o.styleLabel, ctx.tr),
      icons: o.icons,
      rich: richView(ctx.rich, o.text, o.descValues, ctx.tr),
      kind: o.effect.kind,
      effects: counts
        ? calc.effects
            .filter((e) => e.overrideId === o.id)
            .map((e) => ({
              ...e,
              setting: { ...e.setting },
              attrName: gameText(ctx.data.attrName(e.effect.attr), ctx.tr),
            }))
        : [],
      source: cradleSourceKey(o.id),
      duplicate: !counts,
    };
  });
  return { slots, bonuses: calc.bonuses };
}

/** Result of the cradle for the damage calculation. */
export interface CradleResult {
  /** Bucket values (fractions) of all effects, the own bonuses included: give them to sumBuckets. */
  bonuses: BucketValue[];
  totals: ReturnType<typeof sumBuckets>;
}

export const emptyCradleResult = (): CradleResult => ({
  bonuses: [],
  totals: sumBuckets([]),
});

/** Bonuses of the effects, plus the own bonuses of the chosen overrides. */
export function cradleResult(
  view: CradleView,
  state: CradleState,
): CradleResult {
  const bonuses = [...view.bonuses];
  const active = new Set(
    view.slots.filter((s) => s && !s.duplicate).map((s) => s!.source),
  );
  for (const key in state.custom) {
    if (!active.has(key)) continue;
    for (const c of state.custom[key])
      bonuses.push({ bucket: c.bucket, attr: "custom", value: customValue(c) });
  }
  return { bonuses, totals: sumBuckets(bonuses) };
}

/** Convenience: view and result of a state. */
export function computeCradle(
  ctx: CradleContext,
  state: CradleState,
  weaponType = 0,
): { view: CradleView; result: CradleResult } {
  const view = cradleView(ctx, state, weaponType);
  return { view, result: cradleResult(view, state) };
}

/** Names of the chosen overrides (for the comparison). */
export const cradleNames = (view: CradleView): string[] =>
  view.slots
    .filter((s): s is CradleSlotView => !!s && !s.duplicate)
    .map((s) => s.name);
